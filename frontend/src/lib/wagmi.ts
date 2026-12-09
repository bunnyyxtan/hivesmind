import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { createConfig } from "wagmi";
import { injected } from "wagmi/connectors";

export const SEPOLIA_RPC = import.meta.env.VITE_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";

export const GAME_ADDRESS = (import.meta.env.VITE_GAME_ADDRESS ||
  "0x0000000000000000000000000000000000000000") as `0x${string}`;

export const sepoliaPublicClient = createPublicClient({
  chain: sepolia,
  transport: http(SEPOLIA_RPC),
  pollingInterval: 1_500,
});

export const wagmiConfig = createConfig({
  chains: [sepolia],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http(SEPOLIA_RPC),
  },
});
