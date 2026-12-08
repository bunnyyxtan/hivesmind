import { createConfig, http } from "wagmi";
import { sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";

export const SEPOLIA_RPC = import.meta.env.VITE_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";

export const GAME_ADDRESS = (import.meta.env.VITE_GAME_ADDRESS ||
  "0x0000000000000000000000000000000000000000") as `0x${string}`;

export const STAKED_ADDRESS = (import.meta.env.VITE_STAKED_ADDRESS ||
  "0x0000000000000000000000000000000000000000") as `0x${string}`;

export const CUSDT_ADDRESS = (import.meta.env.VITE_CUSDT_ADDRESS ||
  "0x4E7B06D78965594eB5EF5414c357ca21E1554491") as `0x${string}`;

export const USDT_ADDRESS = (import.meta.env.VITE_USDT_ADDRESS ||
  "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0") as `0x${string}`;

export const wagmiConfig = createConfig({
  chains: [sepolia],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http(SEPOLIA_RPC),
  },
});
