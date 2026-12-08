import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { UnderTheTableHarness } from "../types";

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
    // Bob (seat 1, right of Alice? Wait: seat 0 left=1, right=2) receives 8 from Alice (2x=16) + kept 10 = 26
    // Carol (seat 2, right of Alice) receives 2 from Alice (2x=4) + kept 10 = 14
    const aNums = await decryptMyNumbers(game, addr, 1, alice);
    const bNums = await decryptMyNumbers(game, addr, 1, bob);
    const cNums = await decryptMyNumbers(game, addr, 1, carol);
    expect(aNums.total).to.equal(0);
    expect(bNums.total).to.equal(26);
    expect(bNums.fromRight).to.equal(8); // Alice is seat 0 = right neighbour of seat 1
    expect(cNums.total).to.equal(14);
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

  it("8. Scoring: Kept scores 1x and Received scores 2x in Rounds 1-4", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    // Alice: (2, 3) -> kept 5 (1x=5)
    // Bob: (4, 1) -> kept 5, gives 1 to Alice (right of Bob? Bob left=2, right=0)
    // Carol: (6, 2) -> kept 2, gives 6 to Alice (Carol left=0, right=1)
    await submitEncryptedMove(game, addr, 1, alice, 2, 3);
    await submitEncryptedMove(game, addr, 1, bob, 4, 1);
    await submitEncryptedMove(game, addr, 1, carol, 6, 2);

    const aNums = await decryptMyNumbers(game, addr, 1, alice);
    // Alice kept 5, received 1 from Bob (left) + 6 from Carol (right) = 7 * 2 = 14 -> total 19
    expect(aNums.fromLeft).to.equal(1);
    expect(aNums.fromRight).to.equal(6);
    expect(aNums.total).to.equal(19);
  });

  it("9. Round 5 3x Twist: Received chips score 3x in Round 5", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    // Rounds 1-4: everyone keeps all 10 (0, 0) -> 10 per round = 40 each
    for (let r = 0; r < 4; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 0, 0);
      await submitEncryptedMove(game, addr, 1, bob, 0, 0);
      await submitEncryptedMove(game, addr, 1, carol, 0, 0);
    }

    // Round 5: Bob gives (0, 10) -> 10 to Alice, Carol gives (10, 0) -> 10 to Alice, Alice keeps 10 (0, 0)
    await submitEncryptedMove(game, addr, 1, alice, 0, 0);
    await submitEncryptedMove(game, addr, 1, bob, 0, 10);
    await submitEncryptedMove(game, addr, 1, carol, 10, 0);

    const res = await finalizeGame(game, 1);
    // Alice: 40 + 10 (kept R5) + 20 * 3 = 110
    expect(Number(res.totals[0])).to.equal(110);
    expect(Number(res.totals[1])).to.equal(40);
    expect(Number(res.totals[2])).to.equal(40);
    expect(Number(res.winnersMask)).to.equal(1);
  });

  it("10. uint16 totals: scores exceeding 255 do not overflow", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createGame(60);
    await game.connect(bob).joinGame(1);
    await game.connect(carol).joinGame(1);

    // Every round: Alice keeps all 10 (0,0), Bob gives 10 to Alice (0,10), Carol gives 10 to Alice (10,0)
    // Alice score: R1-4 = 4*(10 + 40) = 200; R5 = 10 + 60 = 70 => 270 (> 255!)
    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 0, 0);
      await submitEncryptedMove(game, addr, 1, bob, 0, 10);
      await submitEncryptedMove(game, addr, 1, carol, 10, 0);
    }

    const res = await finalizeGame(game, 1);
    expect(Number(res.totals[0])).to.equal(270);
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

    // Bob and Carol defaulted to (5, 5) -> Alice received 5 + 5 = 10 * 2 = 20 + 10 kept = 30
    const aNums = await decryptMyNumbers(game, addr, 1, alice);
    expect(aNums.total).to.equal(30);
    expect(aNums.fromLeft).to.equal(5);
    expect(aNums.fromRight).to.equal(5);
  });

  it("13. Solo Bot Personality - Generous (0): gives generously and favours higher giver", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createSoloGame(120);
    await game.setBotPersonasForTest(1, 0, 0); // Both bots Generous

    // R1: Alice gives (8, 0) -> Bot 1 gets 8, Bot 2 gets 0
    await submitEncryptedMove(game, addr, 1, alice, 8, 0);
    // R2-R5: Alice keeps giving (8, 0)
    for (let r = 1; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 8, 0);
    }

    const res = await finalizeGame(game, 1);
    expect(Number(res.botPersonas[0])).to.equal(0);
    expect(Number(res.botPersonas[1])).to.equal(0);
    // In R2 (index 1*3+1 = 4), Bot 1 received 8 from Alice (right) vs 0/3/4 from Bot 2 (left)
    // Generous Bot 1 should give >= 5 to Alice (its right) in R2
    const bot1ToAliceR2 = Number(res.toRight[1 * 3 + 1]);
    expect(bot1ToAliceR2).to.be.greaterThanOrEqual(5);
  });

  it("14. Solo Bot Personality - Grudger (1): punishes 0-chip neighbour with 0, rewards >0", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createSoloGame(120);
    await game.setBotPersonasForTest(1, 1, 1); // Both bots Grudger

    // R1: Alice gives 8 to Bot 1 (left), 0 to Bot 2 (right)
    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 8, 0);
    }

    const res = await finalizeGame(game, 1);
    expect(Number(res.botPersonas[0])).to.equal(1);
    expect(Number(res.botPersonas[1])).to.equal(1);

    // In R2..R5, Bot 2 (seat 2) received 0 from Alice (its left) every round -> Grudger Bot 2 must give 0 to Alice!
    for (let r = 1; r < 5; r++) {
      expect(Number(res.toLeft[r * 3 + 2])).to.equal(0);
      // Meanwhile Bot 1 (seat 1) received 8 from Alice (its right) -> Grudger Bot 1 gives >= 3 to Alice!
      expect(Number(res.toRight[r * 3 + 1])).to.be.greaterThanOrEqual(3);
    }
  });

  it("15. Solo Bot Personality - Snake (2): generous in R1-R4, betrays with (0, 0) in R5", async function () {
    const { game, addr } = await deployHarness();
    await game.connect(alice).createSoloGame(120);
    await game.setBotPersonasForTest(1, 2, 2); // Both bots Snake

    for (let r = 0; r < 5; r++) {
      await submitEncryptedMove(game, addr, 1, alice, 5, 5);
    }

    const res = await finalizeGame(game, 1);
    expect(Number(res.botPersonas[0])).to.equal(2);
    expect(Number(res.botPersonas[1])).to.equal(2);

    // R1..R4: Snakes give >= 4 to each neighbour
    expect(Number(res.toLeft[0 * 3 + 1])).to.equal(5);
    expect(Number(res.toRight[0 * 3 + 1])).to.equal(4);
    // R5 (round 4): Snakes betray and give (0, 0)!
    expect(Number(res.toLeft[4 * 3 + 1])).to.equal(0);
    expect(Number(res.toRight[4 * 3 + 1])).to.equal(0);
    expect(Number(res.toLeft[4 * 3 + 2])).to.equal(0);
    expect(Number(res.toRight[4 * 3 + 2])).to.equal(0);
  });

  it("16. Solo full game with random FHE bot personalities completes 5 rounds and 7-handle finalize", async function () {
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

  it("17. Tie handling: identical scores share winnersMask bits", async function () {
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

  it("18. finalize reverts in wrong phase (Playing or Done)", async function () {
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
