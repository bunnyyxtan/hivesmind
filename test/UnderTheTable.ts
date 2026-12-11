import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { UnderTheTableHarness } from "../types";
import { botMove, resolveRound, type Move, type PersonaId, type Triple } from "../shared/engine";

describe("UnderTheTable", function () {
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let dave: HardhatEthersSigner;

  before(async function () {
    if (!fhevm.isMock) {
      this.skip();
    }
    [alice, bob, carol, dave] = await ethers.getSigners();
  });

  async function deployHarness() {
    const factory = await ethers.getContractFactory("UnderTheTableHarness");
    const game = await factory.deploy();
    const addr = await game.getAddress();
    return { game, addr };
  }

  async function encryptMove(addr: string, signer: HardhatEthersSigner, toLeft: number, toRight: number) {
    const input = fhevm.createEncryptedInput(addr, signer.address);
    input.add8(toLeft);
    input.add8(toRight);
    return input.encrypt();
  }

  async function submitEncryptedMove(
    game: UnderTheTableHarness,
    addr: string,
    gameId: number,
    signer: HardhatEthersSigner,
    toLeft: number,
    toRight: number,
  ) {
    const enc = await encryptMove(addr, signer, toLeft, toRight);
    return game.connect(signer).submitMove(gameId, enc.handles[0], enc.handles[1], enc.inputProof);
  }

  async function decryptMyNumbers(
    game: UnderTheTableHarness,
    addr: string,
    gameId: number,
    signer: HardhatEthersSigner,
  ) {
    const [totalH, fromLeftH, fromRightH] = await game.connect(signer).myHandles(gameId);
    const total = await fhevm.userDecryptEuint(FhevmType.euint16, totalH, addr, signer);
    const fromLeft = await fhevm.userDecryptEuint(FhevmType.euint8, fromLeftH, addr, signer);
    const fromRight = await fhevm.userDecryptEuint(FhevmType.euint8, fromRightH, addr, signer);
    return { total: Number(total), fromLeft: Number(fromLeft), fromRight: Number(fromRight) };
  }

  async function finalizeGame(game: UnderTheTableHarness, gameId: number) {
    const handles = await game.revealHandles(gameId);
    expect(handles.length).to.equal(7);
    const res = await fhevm.publicDecrypt([...handles]);
    await game.finalize(gameId, res.abiEncodedClearValues, res.decryptionProof);
    return game.getResult(gameId);
  }

  it("1. Lobby: creates a 3-player game and starts when seat 2 joins", async function () {
    const { game } = await deployHarness();
    await expect(game.connect(alice).createGame(120)).to.emit(game, "GameCreated");
    let g = await game.getGame(1);
    expect(g.phase).to.equal(1); // Lobby
    expect(g.joined).to.equal(1);

    await game.connect(bob).joinGame(1);
    g = await game.getGame(1);
    expect(g.phase).to.equal(1);
    expect(g.joined).to.equal(2);

    await expect(game.connect(carol).joinGame(1)).to.emit(game, "Started");
    g = await game.getGame(1);
    expect(g.phase).to.equal(2); // Playing
    expect(g.joined).to.equal(3);
  });

  it("2. Lobby: rejects invalid roundSeconds (<30 or >7 days)", async function () {
    const { game } = await deployHarness();
    await expect(game.connect(alice).createGame(29)).to.be.revertedWithCustomError(game, "BadRoundSeconds");
    await expect(game.connect(alice).createGame(7 * 86400 + 1)).to.be.revertedWithCustomError(game, "BadRoundSeconds");
  });

  it("3. Lobby: rejects double-join from the same player", async function () {
    const { game } = await deployHarness();
    await game.connect(alice).createGame(60);
    await expect(game.connect(alice).joinGame(1)).to.be.revertedWithCustomError(game, "AlreadyJoined");
  });

  it("4. Lobby: only creator can cancel in Lobby", async function () {
    const { game } = await deployHarness();
    await game.connect(alice).createGame(60);
    await expect(game.connect(bob).cancelGame(1)).to.be.revertedWithCustomError(game, "NotCreator");
    await expect(game.connect(alice).cancelGame(1)).to.emit(game, "Cancelled");
    const g = await game.getGame(1);
    expect(g.phase).to.equal(5); // Cancelled
  });

  it("5. Rejects non-player submitMove and double submitMove in the same round", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    const encDave = await encryptMove(addr, dave, 2, 2);
    await expect(
      game.connect(dave).submitMove(1, encDave.handles[0], encDave.handles[1], encDave.inputProof),
    ).to.be.revertedWithCustomError(game, "NotPlayer");

    await submitEncryptedMove(game, addr, 1, alice, 3, 4);
    const encAlice2 = await encryptMove(addr, alice, 1, 1);
    await expect(
      game.connect(alice).submitMove(1, encAlice2.handles[0], encAlice2.handles[1], encAlice2.inputProof),
    ).to.be.revertedWithCustomError(game, "AlreadySubmitted");
  });

  it("6. Keep/Give clamping: toLeft=8, toRight=7 clamps toLeft=8, toRight=2, kept=0", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    // Alice tries (8, 7) -> clamped to (8, 2), kept=0
    // Bob gives (0, 0) -> kept=10
    // Carol gives (0, 0) -> kept=10
    await submitEncryptedMove(game, addr, 1, alice, 8, 7);
    await submitEncryptedMove(game, addr, 1, bob, 0, 0);
    await submitEncryptedMove(game, addr, 1, carol, 0, 0);

    // Alice receives 0, kept 0 -> 0
    // Bob (seat 1, Alice's left) keeps 10 and receives 8 = 18
    // Carol (seat 2, Alice's right) keeps 10 and receives 2 = 12. Nobody gave back, so no handshakes.
    const aNums = await decryptMyNumbers(game, addr, 1, alice);
    const bNums = await decryptMyNumbers(game, addr, 1, bob);
    const cNums = await decryptMyNumbers(game, addr, 1, carol);
    expect(aNums.total).to.equal(0);
    expect(bNums.total).to.equal(18);
    expect(bNums.fromRight).to.equal(8); // Alice is seat 0 = right neighbour of seat 1
    expect(cNums.total).to.equal(12);
    expect(cNums.fromLeft).to.equal(2); // Alice is seat 0 = left neighbour of seat 2
  });

  it("7. Clamping overflow on toLeft > 10: toLeft=15, toRight=5 clamps to (10, 0)", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    await submitEncryptedMove(game, addr, 1, alice, 15, 5);
    await submitEncryptedMove(game, addr, 1, bob, 0, 0);
    await submitEncryptedMove(game, addr, 1, carol, 0, 0);

    const bNums = await decryptMyNumbers(game, addr, 1, bob);
    const cNums = await decryptMyNumbers(game, addr, 1, carol);
    expect(bNums.fromRight).to.equal(10);
    expect(cNums.fromLeft).to.equal(0);
  });

  it("8. Scoring: kept + received + handshake bonus on matched chips", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    await submitEncryptedMove(game, addr, 1, alice, 2, 3);
    await submitEncryptedMove(game, addr, 1, bob, 4, 1);
    await submitEncryptedMove(game, addr, 1, carol, 6, 2);

    // Alice keeps 5, receives 1 (Bob) + 6 (Carol). Matched: min(2,1)=1 with Bob, min(3,6)=3 with Carol.
    // 5 + 7 + 2 * (1 + 3) = 20
    const aNums = await decryptMyNumbers(game, addr, 1, alice);
    expect(aNums.fromLeft).to.equal(1);
    expect(aNums.fromRight).to.equal(6);
    expect(aNums.total).to.equal(20);
  });

  it("9. Handshake bonus rises over the game: 2, 2, 3, 3, 4", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 5, 5);
      await submitEncryptedMove(game, addr, 1, bob, 5, 5);
      await submitEncryptedMove(game, addr, 1, carol, 5, 5);
    }

    // Each seat: 10 received per round (50) + 10 matched chips * (2+2+3+3+4) = 190
    const res = await finalizeGame(game, 1);
    expect(res.totals.map(Number)).to.deep.equal([190, 190, 190]);
    expect(Number(res.winnersMask)).to.equal(0x07);
  });

  it("10. A sole winner gets the only winnersMask bit", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 0, 0);
      await submitEncryptedMove(game, addr, 1, bob, 0, 10);
      await submitEncryptedMove(game, addr, 1, carol, 10, 0);
    }

    const res = await finalizeGame(game, 1);
    expect(res.totals.map(Number)).to.deep.equal([150, 0, 0]);
    expect(Number(res.winnersMask)).to.equal(1);
  });

  it("11. ACL privacy: players cannot decrypt another seat's private handles", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    await submitEncryptedMove(game, addr, 1, alice, 4, 4);
    await submitEncryptedMove(game, addr, 1, bob, 2, 3);
    await submitEncryptedMove(game, addr, 1, carol, 5, 1);

    const [bobTotalH] = await game.connect(bob).myHandles(1);
    let failed = false;
    try {
      await fhevm.userDecryptEuint(FhevmType.euint16, bobTotalH, addr, alice);
    } catch {
      failed = true;
    }
    expect(failed).to.equal(true);
  });

  it("12. forceResolve: reverts before deadline, resolves after deadline with default (5, 5)", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    await submitEncryptedMove(game, addr, 1, alice, 0, 0);

    await expect(game.connect(alice).forceResolve(1)).to.be.revertedWithCustomError(game, "TooEarly");

    await time.increase(61);
    await expect(game.connect(alice).forceResolve(1)).to.emit(game, "RoundResolved");

    // Bob and Carol defaulted to (5, 5) -> Alice keeps 10 and receives 5 + 5 = 20
    const aNums = await decryptMyNumbers(game, addr, 1, alice);
    expect(aNums.total).to.equal(20);
    expect(aNums.fromLeft).to.equal(5);
    expect(aNums.fromRight).to.equal(5);
  });

  // Parity: the contract's bots and scoring must equal shared/engine.ts, which drives practice mode.
  const PLANS: Move[][] = [
    // courts the left bot, then switches, then cashes out
    [
      { left: 8, right: 0 },
      { left: 8, right: 1 },
      { left: 0, right: 8 },
      { left: 2, right: 8 },
      { left: 0, right: 0 },
    ],
    // gives little, then everything
    [
      { left: 0, right: 1 },
      { left: 1, right: 0 },
      { left: 5, right: 5 },
      { left: 10, right: 0 },
      { left: 4, right: 4 },
    ],
  ];

  for (const [p1, p2] of [0, 1, 2].flatMap((a) => [0, 1, 2].map((b) => [a, b] as [PersonaId, PersonaId]))) {
    it(`13. Parity with engine.ts: personas ${p1} and ${p2}`, async function () {
      const { game, addr } = await deployHarness();
      await game.connect(alice).createSoloGame(300);
      await game.setBotPersonasForTest(1, p1, p2);
      const plan = PLANS[(p1 + p2) % PLANS.length];
      for (const move of plan) await submitEncryptedMove(game, addr, 1, alice, move.left, move.right);

      const res = await finalizeGame(game, 1);
      expect(res.botPersonas.map(Number)).to.deep.equal([p1, p2]);

      const totals: Triple<number> = [0, 0, 0];
      let from: Triple<Move> = [
        { left: 0, right: 0 },
        { left: 0, right: 0 },
        { left: 0, right: 0 },
      ];
      for (let r = 0; r < 5; r++) {
        const at = (s: number): Move => ({
          left: Number(res.toLeft[r * 3 + s]),
          right: Number(res.toRight[r * 3 + s]),
        });
        const moves: Triple<Move> = [at(0), at(1), at(2)];
        for (const [seat, persona] of [
          [1, p1],
          [2, p2],
        ] as const) {
          const allowed = [0, 1].map((noise) => botMove(persona, seat, r, from[seat], totals, noise));
          expect(allowed, `round ${r + 1} seat ${seat}`).to.deep.include(moves[seat]);
        }
        const out = resolveRound(moves, r);
        out.gains.forEach((gain, s) => (totals[s] += gain));
        from = out.inflows;
      }
      expect(res.totals.map(Number)).to.deep.equal(totals);
    });
  }

  it("14. Solo full game with random FHE bot personalities completes 5 rounds and 7-handle finalize", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createSoloGame(300);

    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 4, 4);
      if (r < 4) {
        const my = await decryptMyNumbers(game, addr, 1, alice);
        expect(my.total).to.be.greaterThan(0);
      }
    }

    const g = await game.getGame(1);
    expect(g.phase).to.equal(3); // Revealing

    const res = await finalizeGame(game, 1);
    const gDone = await game.getGame(1);
    expect(gDone.phase).to.equal(4); // Done
    expect(Number(res.botPersonas[0])).to.be.lessThan(3);
    expect(Number(res.botPersonas[1])).to.be.lessThan(3);
    expect(Number(res.winnersMask)).to.be.greaterThan(0);
  });

  it("15. Tie handling: identical scores share winnersMask bits", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    // Everyone gives (5, 5) all 5 rounds -> identical totals
    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 5, 5);
      await submitEncryptedMove(game, addr, 1, bob, 5, 5);
      await submitEncryptedMove(game, addr, 1, carol, 5, 5);
    }

    const res = await finalizeGame(game, 1);
    expect(Number(res.totals[0])).to.equal(Number(res.totals[1]));
    expect(Number(res.totals[1])).to.equal(Number(res.totals[2]));
    expect(Number(res.winnersMask)).to.equal(0x07);
  });

  it("16. finalize reverts in wrong phase (Playing or Done)", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createSoloGame(60);
    await expect(game.finalize(1, "0x", "0x")).to.be.revertedWithCustomError(game, "WrongPhase");

    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 3, 3);
    }
    const handles = await game.revealHandles(1);
    const res = await fhevm.publicDecrypt([...handles]);
    await game.finalize(1, res.abiEncodedClearValues, res.decryptionProof);
    await expect(game.finalize(1, res.abiEncodedClearValues, res.decryptionProof)).to.be.revertedWithCustomError(
      game,
      "WrongPhase",
    );
  });
});
