import { CHIPS, HANDSHAKE, leftOf, rightOf, type Move, type PersonaId, type Triple } from "../../../shared/engine";

export type Phase = "lobby" | "choosing" | "waiting" | "revealing" | "done" | "closed";

/** What one seat privately knows about one settled round. */
export interface RoundRecord {
  round: number; // 1..5
  /** Null when this browser never saw the move (another device, or a forced round). */
  mine: Move | null;
  /** Chips received from the left and right neighbour. */
  from: Move;
  /** Running score after this round. */
  total: number;
}

export interface Result {
  totals: Triple<number>;
  /** moves[round][seat] */
  moves: Triple<Move>[];
  /** Personalities of seats 1 and 2. Null at a human table. */
  personas: [PersonaId, PersonaId] | null;
  winnersMask: number;
}

export interface TableView {
  mode: "practice" | "chain";
  phase: Phase;
  round: number; // 0..4, the round being played
  /** -1 when watching a table you are not seated at. */
  mySeat: number;
  solo: boolean;
  joined: number;
  sealed: Triple<boolean>;
  ledger: RoundRecord[];
  result: Result | null;
  /** Unix seconds after which the round can be forced; null off chain. */
  deadline: number | null;
  gameId: number | null;
  players: readonly string[];
}

export type Step = "encrypt" | "send" | "confirm" | "decrypt";

export interface Progress {
  step: Step;
  label: string;
  hash?: string;
}

export interface TableController {
  view: TableView;
  progress: Progress | null;
  seal(move: Move): void;
  playAgain(): void;
  forceRound?(): void;
  finalize?(): void;
  join?(): void;
}

const BOT_NAMES = ["You", "Vesper", "Marlow"] as const;

export function seatName(view: TableView, seat: number): string {
  if (seat === view.mySeat) return "You";
  if (view.solo) return BOT_NAMES[seat];
  const address = view.players[seat];
  if (!address || /^0x0{40}$/i.test(address)) return "Empty seat";
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export interface Settlement {
  gain: number;
  kept: number;
  received: number;
  shakeLeft: number;
  shakeRight: number;
  bonus: number;
}

/** Breaks a settled round into the parts of its score, using only what the seat knows. */
export function settlement(ledger: RoundRecord[], record: RoundRecord): Settlement | null {
  const { mine, from, round, total } = record;
  const previous = round === 1 ? 0 : ledger.find((r) => r.round === round - 1)?.total;
  if (!mine || previous === undefined) return null;
  const shakeLeft = Math.min(mine.left, from.left);
  const shakeRight = Math.min(mine.right, from.right);
  return {
    gain: total - previous,
    kept: CHIPS - mine.left - mine.right,
    received: from.left + from.right,
    shakeLeft,
    shakeRight,
    bonus: HANDSHAKE[round - 1] * (shakeLeft + shakeRight),
  };
}

export function neighbours(view: TableView) {
  const me = Math.max(view.mySeat, 0);
  return { me, left: leftOf(me), right: rightOf(me) };
}
