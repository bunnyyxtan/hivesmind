// Reads, writes and local storage for on-chain tables.
import {
  BaseError,
  parseEventLogs,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type WalletClient,
} from "viem";
import { sepolia } from "viem/chains";
import { ROUNDS, type Move, type PersonaId, type Triple } from "../../../shared/engine";
import { UNDER_THE_TABLE_ABI } from "../lib/abi";
import { GAME_ADDRESS, sepoliaPublicClient } from "../lib/wagmi";
import type { Result, RoundRecord } from "./types";

export interface ChainGame {
  players: readonly `0x${string}`[];
  solo: boolean;
  joined: number;
  phase: number; // 1 lobby, 2 playing, 3 revealing, 4 done, 5 cancelled
  round: number;
  submittedMask: number;
  deadline: number;
}

const contract = { address: GAME_ADDRESS, abi: UNDER_THE_TABLE_ABI } as const;

export async function readGame(id: number): Promise<ChainGame> {
  const raw = (await sepoliaPublicClient.readContract({
    ...contract,
    functionName: "getGame",
    args: [BigInt(id)],
  })) as unknown as Omit<ChainGame, "deadline"> & { deadline: bigint };
  return {
    players: raw.players,
    solo: raw.solo,
    joined: Number(raw.joined),
    phase: Number(raw.phase),
    round: Number(raw.round),
    submittedMask: Number(raw.submittedMask),
    deadline: Number(raw.deadline),
  };
}

export async function readResult(id: number, solo: boolean): Promise<Result> {
  const raw = (await sepoliaPublicClient.readContract({
    ...contract,
    functionName: "getResult",
    args: [BigInt(id)],
  })) as unknown as {
    totals: readonly number[];
    toLeft: readonly number[];
    toRight: readonly number[];
    botPersonas: readonly number[];
    winnersMask: number;
  };
  const move = (round: number, seat: number): Move => ({
    left: Number(raw.toLeft[round * 3 + seat]),
    right: Number(raw.toRight[round * 3 + seat]),
  });
  return {
    totals: raw.totals.map(Number) as Triple<number>,
    moves: Array.from({ length: ROUNDS }, (_, r) => [move(r, 0), move(r, 1), move(r, 2)] as Triple<Move>),
    personas: solo ? [Number(raw.botPersonas[0]) as PersonaId, Number(raw.botPersonas[1]) as PersonaId] : null,
    winnersMask: Number(raw.winnersMask),
  };
}

// Derived from the ABI, so a wrong name or argument list fails the type check.
type WriteName = ContractFunctionName<typeof UNDER_THE_TABLE_ABI, "nonpayable">;
type Write = {
  [N in WriteName]: { functionName: N; args: ContractFunctionArgs<typeof UNDER_THE_TABLE_ABI, "nonpayable", N> };
}[WriteName];

// At a table of three, the last player's join or move does far more work than the others'. A wallet that
// estimates gas before the others land under-prices it and the transaction runs out, so the limit is fixed.
// Measured on Sepolia: third join 2.3M (first two 0.14M), last move of a round 3.8M (others 0.8M).
export const SEAT_GAS = { join: 3_500_000n, move: 8_000_000n } as const;

/** Sends a contract call and waits for it to succeed. */
export async function send(client: WalletClient, call: Write, onSent: (hash: `0x${string}`) => void, gas?: bigint) {
  const hash = await client.writeContract({
    ...contract,
    ...call,
    account: client.account!,
    chain: sepolia,
    gas,
  } as Parameters<WalletClient["writeContract"]>[0]);
  onSent(hash);
  const receipt = await sepoliaPublicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The transaction reverted on Sepolia.");
  return receipt;
}

export async function createdGameId(receipt: Awaited<ReturnType<typeof send>>): Promise<number> {
  const [log] = parseEventLogs({ abi: UNDER_THE_TABLE_ABI, eventName: "GameCreated", logs: receipt.logs });
  const id = (log?.args as { id?: bigint } | undefined)?.id;
  if (id === undefined) throw new Error("The table was created but its number could not be read.");
  return Number(id);
}

export async function readMyHandles(id: number, account: `0x${string}`) {
  return (await sepoliaPublicClient.readContract({
    ...contract,
    functionName: "myHandles",
    args: [BigInt(id)],
    account,
  })) as [`0x${string}`, `0x${string}`, `0x${string}`];
}

export async function readRevealHandles(id: number) {
  return (await sepoliaPublicClient.readContract({
    ...contract,
    functionName: "revealHandles",
    args: [BigInt(id)],
  })) as readonly `0x${string}`[];
}

// ---------------------------------------------------------------- private notebook, kept in this browser

export interface Notebook {
  moves: Record<number, Move>;
  records: RoundRecord[];
}

const key = (id: number, account: string) => `utt:v2:${GAME_ADDRESS}:${id}:${account.toLowerCase()}`;

export function loadNotebook(id: number, account: string): Notebook {
  try {
    const raw = localStorage.getItem(key(id, account));
    if (raw) return JSON.parse(raw) as Notebook;
  } catch {
    // unreadable storage: start an empty notebook
  }
  return { moves: {}, records: [] };
}

export function saveNotebook(id: number, account: string, notebook: Notebook): void {
  try {
    localStorage.setItem(key(id, account), JSON.stringify(notebook));
  } catch {
    // storage full or blocked: the notebook lasts for this visit only
  }
}

export function errorText(error: unknown, fallback: string): string {
  if (error instanceof BaseError) return error.shortMessage;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
