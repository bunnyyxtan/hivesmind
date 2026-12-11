import { ethers, deployments, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

const METAMASK_7702_DELEGATOR = "0x63c0c19a282a1b52b07dd5a65b58948a07dae32b";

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

  // Create an ephemeral EIP-7702 owner delegated to MetaMask's Sepolia DeleGator
  const eip7702Owner = ethers.Wallet.createRandom(ethers.provider);
  const auth = await eip7702Owner.authorize({
    address: METAMASK_7702_DELEGATOR,
    chainId: 11155111,
  });
  const feeDataInit = await ethers.provider.getFeeData();
  const authTx = await deployer.sendTransaction({
    to: deployer.address,
    value: 0n,
    type: 4,
    authorizationList: [auth],
    gasLimit: 300_000n,
    maxFeePerGas: feeDataInit.maxFeePerGas ?? ethers.parseUnits("2", "gwei"),
    maxPriorityFeePerGas: feeDataInit.maxPriorityFeePerGas ?? ethers.parseUnits("1", "gwei"),
  });
  await authTx.wait();
  const delegatedCode = await ethers.provider.getCode(eip7702Owner.address);
  console.log(`[EIP-7702] Owner: ${eip7702Owner.address} | code: ${delegatedCode} | tx: ${authTx.hash}`);
  if (!delegatedCode.toLowerCase().startsWith(`0xef0100${METAMASK_7702_DELEGATOR.slice(2).toLowerCase()}`)) {
    throw new Error(`Expected EIP-7702 delegation prefix, got ${delegatedCode}`);
  }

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

  // 2. Play 5 rounds (vary moves so the bots change partners)
  const moves: [number, number][] = [
    [5, 3],
    [7, 1],
    [6, 2],
    [4, 4],
    [0, 0], // keep all ten in the last round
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
  console.log("Bot Personalities (0=Loyalist,1=Kingmaker,2=Mirror):", result.botPersonas.map(Number));
  console.log("Winners Mask:", Number(result.winnersMask));

  // 4. Withdraw leftover ETH from sessionWallet -> EIP-7702 delegated account using dynamic estimateGas * 1.2
  const remBal = await ethers.provider.getBalance(sessionWallet.address);
  const estGas = await ethers.provider.estimateGas({
    from: sessionWallet.address,
    to: eip7702Owner.address,
    value: 1n,
  });
  const gasLimit = (estGas * 120n + 99n) / 100n;
  const feeData = await ethers.provider.getFeeData();
  const rawMaxFee = feeData.maxFeePerGas ?? feeData.gasPrice ?? ethers.parseUnits("2", "gwei");
  const maxFeePerGas = (rawMaxFee * 120n) / 100n;
  const rawPriority = feeData.maxPriorityFeePerGas ?? 1_000_000n;
  const maxPriorityFeePerGas = rawPriority > maxFeePerGas ? maxFeePerGas : rawPriority;
  const fee = gasLimit * maxFeePerGas;

  if (remBal > fee) {
    const sendVal = remBal - fee;
    const withdrawTx = await sessionWallet.sendTransaction({
      to: eip7702Owner.address,
      value: sendVal,
      gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
    });
    const withdrawRc = await withdrawTx.wait();
    console.log(
      `\nWithdraw to EIP-7702 TX: ${withdrawTx.hash} | estimatedGas: ${estGas} | gasLimit: ${gasLimit} | gasUsed: ${withdrawRc?.gasUsed} | amount: ${ethers.formatEther(sendVal)} ETH`,
    );

    // 5. Sweep back from eip7702Owner -> deployer to preserve deployer Sepolia ETH
    const ownerBal = await ethers.provider.getBalance(eip7702Owner.address);
    const sweepEst = await ethers.provider.estimateGas({
      from: eip7702Owner.address,
      to: deployer.address,
      value: 1n,
    });
    const sweepGas = (sweepEst * 120n + 99n) / 100n;
    const sweepFee = sweepGas * maxFeePerGas;
    if (ownerBal > sweepFee) {
      const sweepBackTx = await eip7702Owner.sendTransaction({
        to: deployer.address,
        value: ownerBal - sweepFee,
        gasLimit: sweepGas,
        maxFeePerGas,
        maxPriorityFeePerGas,
      });
      await sweepBackTx.wait();
      console.log(
        `Sweep EIP-7702 -> deployer TX: ${sweepBackTx.hash} (${ethers.formatEther(ownerBal - sweepFee)} ETH)`,
      );
    }
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
