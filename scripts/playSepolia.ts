import { ethers, deployments, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

async function withRetry<T>(label: string, fn: () => Promise<T>, tries = 6): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      console.log(`  [${label}] attempt ${i + 1}/${tries} failed: ${msg.slice(0, 120)}`);
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  throw lastErr;
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const dep = await deployments.get("UnderTheTable");
  const addr = dep.address;
  const game = await ethers.getContractAt("UnderTheTable", addr);

  console.log("UnderTheTable:", addr);
  console.log("Main wallet:", deployer.address);
  const startBal = await ethers.provider.getBalance(deployer.address);
  console.log("Main balance:", ethers.formatEther(startBal), "ETH");

  // Fast Mode: create ephemeral session wallet and fund it once
  const sessionWallet = ethers.Wallet.createRandom(ethers.provider);
  console.log("\n[Fast Mode] Session wallet:", sessionWallet.address);
  const fundTx = await deployer.sendTransaction({
    to: sessionWallet.address,
    value: ethers.parseEther("0.022"),
  });
  const fundRc = await fundTx.wait();
  console.log(`Fund Session TX: ${fundTx.hash} | gasUsed: ${fundRc?.gasUsed}`);

  const sessionGame = game.connect(sessionWallet);
  await fhevm.initializeCLIApi();

  // 1. createSoloGame
  const createTx = await sessionGame.createSoloGame(300);
  const createRc = await createTx.wait();
  const createdEvt = createRc?.logs
    .map((l) => {
      try {
        return game.interface.parseLog(l);
      } catch {
        return null;
      }
    })
    .find((p) => p?.name === "GameCreated");
  const gameId = Number(createdEvt?.args?.id ?? (await game.nextGameId()) - 1n);
  console.log(`createSoloGame(#${gameId}) TX: ${createTx.hash} | gasUsed: ${createRc?.gasUsed}`);

  // 2. Play 5 rounds (vary moves to trigger bot reciprocity)
  const moves: [number, number][] = [
    [5, 3],
    [7, 1],
    [6, 2],
    [4, 4],
    [0, 0], // Keep all 10 in Round 5!
  ];

  for (let r = 0; r < 5; r++) {
    const [toLeft, toRight] = moves[r];
    const input = fhevm.createEncryptedInput(addr, sessionWallet.address);
    input.add8(toLeft);
    input.add8(toRight);
    const enc = await withRetry(`encrypt R${r + 1}`, () => input.encrypt());

    const tx = await withRetry(`submitMove R${r + 1}`, () =>
      sessionGame.submitMove(gameId, enc.handles[0], enc.handles[1], enc.inputProof),
    );
    const rc = await tx.wait();
    console.log(`submitMove R${r + 1} (${toLeft},${toRight}) TX: ${tx.hash} | gasUsed: ${rc?.gasUsed}`);

    if (r < 4) {
      const [totalH, leftH, rightH] = await sessionGame.myHandles(gameId);
      const total = await withRetry(`decrypt total R${r + 1}`, () =>
        fhevm.userDecryptEuint(FhevmType.euint16, totalH, addr, sessionWallet),
      );
      const fromL = await withRetry(`decrypt left R${r + 1}`, () =>
        fhevm.userDecryptEuint(FhevmType.euint8, leftH, addr, sessionWallet),
      );
      const fromR = await withRetry(`decrypt right R${r + 1}`, () =>
        fhevm.userDecryptEuint(FhevmType.euint8, rightH, addr, sessionWallet),
      );
      console.log(`  -> Private ledger R${r + 1}: total=${total}, fromBotA=${fromL}, fromBotB=${fromR}`);
    }
  }

  // 3. 7-handle public decrypt + finalize
  const handles = await game.revealHandles(gameId);
  console.log(`\nrevealHandles count: ${handles.length}`);
  const pubRes = await withRetry("publicDecrypt 7 handles", () => fhevm.publicDecrypt([...handles]));
  const finTx = await withRetry("finalize", () =>
    sessionGame.finalize(gameId, pubRes.abiEncodedClearValues, pubRes.decryptionProof),
  );
  const finRc = await finTx.wait();
  console.log(`finalize TX: ${finTx.hash} | gasUsed: ${finRc?.gasUsed}`);

  const result = await game.getResult(gameId);
  console.log("\nFinal Totals:", result.totals.map(Number));
  console.log("Bot Personalities (0=Generous,1=Grudger,2=Snake):", result.botPersonas.map(Number));
  console.log("Winners Mask:", Number(result.winnersMask));

  // 4. Sweep leftover ETH back to main wallet
  const remBal = await ethers.provider.getBalance(sessionWallet.address);
  const feeData = await ethers.provider.getFeeData();
  const gasPrice = feeData.maxFeePerGas ?? ethers.parseUnits("2", "gwei");
  const sweepCost = 21000n * gasPrice;
  if (remBal > sweepCost) {
    const sweepTx = await sessionWallet.sendTransaction({
      to: deployer.address,
      value: remBal - sweepCost,
      gasLimit: 21000n,
      maxFeePerGas: gasPrice,
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ?? gasPrice,
    });
    await sweepTx.wait();
    console.log(`Sweep leftover TX: ${sweepTx.hash} (${ethers.formatEther(remBal - sweepCost)} ETH returned)`);
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
