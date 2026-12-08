import { SEPOLIA_RPC } from "./wagmi";

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_HEX = "0xaa36a7";

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export function getEthereumProvider(): Eip1193Provider | null {
  if (typeof window === "undefined") return null;
  const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  return eth ?? null;
}

export async function readWalletChainId(): Promise<number | null> {
  const eth = getEthereumProvider();
  if (!eth) return null;
  try {
    const hex = (await eth.request({ method: "eth_chainId" })) as string;
    const parsed = parseInt(hex, 16);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function ensureSepoliaChain(onToast: (msg: string, tone: "info" | "error") => void): Promise<boolean> {
  const eth = getEthereumProvider();
  if (!eth) {
    onToast("No browser wallet detected. Install MetaMask or try Practice mode.", "error");
    return false;
  }

  const current = await readWalletChainId();
  if (current === SEPOLIA_CHAIN_ID) return true;

  onToast("Wrong network — requesting switch to Ethereum Sepolia (11155111)...", "info");
  try {
    await eth.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: SEPOLIA_HEX }],
    });
  } catch (err) {
    const code = (err as { code?: number })?.code;
    if (code === 4902 || code === -32603) {
      try {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: SEPOLIA_HEX,
              chainName: "Sepolia",
              nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
              rpcUrls: [SEPOLIA_RPC],
              blockExplorerUrls: ["https://sepolia.etherscan.io"],
            },
          ],
        });
      } catch (addErr) {
        onToast(
          addErr instanceof Error
            ? `Could not add Sepolia: ${addErr.message}`
            : "Could not add Sepolia network in MetaMask.",
          "error",
        );
        return false;
      }
    } else {
      onToast(
        err instanceof Error
          ? `Switch to Sepolia cancelled: ${err.message}`
          : "Please switch your wallet to Ethereum Sepolia (11155111).",
        "error",
      );
      return false;
    }
  }

  const after = await readWalletChainId();
  if (after === SEPOLIA_CHAIN_ID) {
    onToast("Switched to Ethereum Sepolia ✓", "info");
    return true;
  }
  onToast("Wallet is still not on Sepolia (11155111). Please switch manually.", "error");
  return false;
}
