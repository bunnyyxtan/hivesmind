import { ZamaSDK, indexedDBStorage, sepolia as zamaSepolia, type EncryptedValue } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import type { PublicClient, WalletClient } from "viem";

let sdkInstance: ZamaSDK | null = null;
let sdkAddress: string | null = null;
let sdkPromise: Promise<ZamaSDK> | null = null;

export function isZamaSDKReady(userAddress?: string): boolean {
  if (!sdkInstance) return false;
  if (!userAddress) return true;
  return sdkAddress === userAddress.toLowerCase();
}

export async function getZamaSDK(publicClient: PublicClient, walletClient: WalletClient): Promise<ZamaSDK> {
  const addr = walletClient.account?.address?.toLowerCase() ?? "";
  if (sdkInstance && sdkAddress === addr) return sdkInstance;
  if (sdkPromise && sdkAddress === addr) return sdkPromise;

  sdkAddress = addr;
  sdkPromise = (async () => {
    try {
      const config = createConfig({
        chains: [zamaSepolia],
        publicClient,
        walletClient,
        relayers: { [zamaSepolia.id]: web() },
        storage: indexedDBStorage,
      });
      const instance = new ZamaSDK(config);
      sdkInstance = instance;
      return instance;
    } catch (err) {
      sdkAddress = null;
      throw err;
    } finally {
      sdkPromise = null;
    }
  })();

  return sdkPromise;
}

export async function withRelayerRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

/** Loads the keys and the worker ahead of the first move, so round 1 is not the slow one. Failure is harmless. */
export function warmEncryption(sdk: ZamaSDK, contractAddress: `0x${string}`, userAddress: `0x${string}`): void {
  void sdk.encrypt({ values: [{ value: 0n, type: "euint8" }], contractAddress, userAddress }).catch(() => {});
}

export async function encryptMove(
  sdk: ZamaSDK,
  toLeft: number,
  toRight: number,
  contractAddress: `0x${string}`,
  userAddress: `0x${string}`,
): Promise<{ encLeft: `0x${string}`; encRight: `0x${string}`; inputProof: `0x${string}` }> {
  const res = await withRelayerRetry(() =>
    sdk.encrypt({
      values: [
        { value: BigInt(toLeft), type: "euint8" },
        { value: BigInt(toRight), type: "euint8" },
      ],
      contractAddress,
      userAddress,
    }),
  );
  return {
    encLeft: res.encryptedValues[0] as `0x${string}`,
    encRight: res.encryptedValues[1] as `0x${string}`,
    inputProof: res.inputProof as `0x${string}`,
  };
}

export async function decryptUserHandles(
  sdk: ZamaSDK,
  handles: EncryptedValue[],
  contractAddress: `0x${string}`,
): Promise<bigint[]> {
  const res = await withRelayerRetry(() =>
    sdk.decryption.decryptValues(handles.map((encryptedValue) => ({ encryptedValue, contractAddress }))),
  );
  return handles.map((h) => BigInt(res[h] ?? 0));
}

export async function decryptPublicHandles(
  sdk: ZamaSDK,
  handles: EncryptedValue[],
): Promise<{
  abiEncodedClearValues: `0x${string}`;
  decryptionProof: `0x${string}`;
  clearValues: Record<string, unknown>;
}> {
  const res = await withRelayerRetry(() => sdk.decryption.decryptPublicValues(handles));
  return {
    abiEncodedClearValues: res.abiEncodedClearValues as `0x${string}`,
    decryptionProof: res.decryptionProof as `0x${string}`,
    clearValues: res.clearValues as Record<string, unknown>,
  };
}
