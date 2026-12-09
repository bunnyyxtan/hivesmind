import { createWalletClient, formatEther, http, parseEther, type PublicClient, type WalletClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_RPC } from "./wagmi";

const STORAGE_KEY = "utt_fast_session_pk_v3";
export const RECOMMENDED_FUND_ETH = "0.025";
export const MIN_PLAY_BALANCE_WEI = parseEther("0.005");

export function getOrCreateSessionPrivateKey(): `0x${string}` {
  const existing = localStorage.getItem(STORAGE_KEY);
  if (existing && existing.startsWith("0x") && existing.length === 66) {
    return existing as `0x${string}`;
  }
  const pk = generatePrivateKey();
  localStorage.setItem(STORAGE_KEY, pk);
  return pk;
}

export function getSessionAccount() {
  const pk = getOrCreateSessionPrivateKey();
  return privateKeyToAccount(pk);
}

export function getSessionWalletClient(): WalletClient {
  const account = getSessionAccount();
  return createWalletClient({
    account,
    chain: sepolia,
    transport: http(SEPOLIA_RPC),
  });
}

export async function getSessionBalanceWei(publicClient: PublicClient): Promise<bigint> {
  const account = getSessionAccount();
  return publicClient.getBalance({ address: account.address });
}

export async function fundSessionWallet(
  mainWalletClient: WalletClient,
  publicClient: PublicClient,
  amountEth = RECOMMENDED_FUND_ETH,
): Promise<`0x${string}`> {
  const sessionAccount = getSessionAccount();
  const [from] = await mainWalletClient.getAddresses();
  const hash = await mainWalletClient.sendTransaction({
    account: from,
    chain: sepolia,
    to: sessionAccount.address,
    value: parseEther(amountEth),
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function withdrawSessionWallet(
  toAddress: `0x${string}`,
  publicClient: PublicClient,
): Promise<{ hash: `0x${string}`; amountEth: string }> {
  const sessionClient = getSessionWalletClient();
  const account = getSessionAccount();
  const bal = await publicClient.getBalance({ address: account.address });
  if (bal === 0n) {
    throw new Error("Session balance is 0 ETH.");
  }

  const estimated = await publicClient.estimateGas({
    account: account.address,
    to: toAddress,
    value: 1n,
  });
  const gas = (estimated * 120n + 99n) / 100n;

  const fees = await publicClient.estimateFeesPerGas().catch(() => null);
  const rawMaxFee = fees?.maxFeePerGas ?? (await publicClient.getGasPrice());
  const maxFeePerGas = (rawMaxFee * 120n) / 100n;
  const rawPriority = fees?.maxPriorityFeePerGas ?? 1_000_000n;
  const maxPriorityFeePerGas = rawPriority > maxFeePerGas ? maxFeePerGas : rawPriority;

  const fee = gas * maxFeePerGas;
  if (bal <= fee) {
    throw new Error("Session balance is too low to cover gas.");
  }

  const sendVal = bal - fee;
  const hash = await sessionClient.sendTransaction({
    account,
    chain: sepolia,
    to: toAddress,
    value: sendVal,
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas,
  });
  const rc = await publicClient.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") {
    throw new Error("Withdraw transaction reverted on-chain.");
  }
  return { hash, amountEth: formatEther(sendVal) };
}
