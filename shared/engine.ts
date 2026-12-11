// The game rules in plain TypeScript. Mirrors contracts/UnderTheTable.sol:
// practice mode and the UI run on this, and test/UnderTheTable.ts checks it against the contract.

export const SEATS = 3;
export const ROUNDS = 5;
export const CHIPS = 10;
export const DEFAULT_GIVE = 5;
/** Per round: each matched chip pays BOTH partners this much. */
export const HANDSHAKE = [2, 2, 3, 3, 4] as const;

export const LOYALIST = 0;
export const KINGMAKER = 1;
export const MIRROR = 2;
export type PersonaId = 0 | 1 | 2;

export interface Move {
  left: number;
  right: number;
}

export type Triple<T> = [T, T, T];

export const leftOf = (seat: number) => (seat + 1) % SEATS;
export const rightOf = (seat: number) => (seat + 2) % SEATS;

export function clampMove(left: number, right: number): Move {
  const l = Math.min(left, CHIPS);
  return { left: l, right: Math.min(right, CHIPS - l) };
}

export interface RoundOutcome {
  /** What each seat received from its left and right neighbour. */
  inflows: Triple<Move>;
  kept: Triple<number>;
  /** Matched chips per pair: [seats 0-1, seats 1-2, seats 2-0]. */
  shakes: Triple<number>;
  gains: Triple<number>;
}

export function resolveRound(moves: Triple<Move>, round: number): RoundOutcome {
  const shake = (s: number) => Math.min(moves[s].left, moves[leftOf(s)].right);
  const shakes: Triple<number> = [shake(0), shake(1), shake(2)];
  const seat = (s: number) => {
    const from = { left: moves[leftOf(s)].right, right: moves[rightOf(s)].left };
    const kept = CHIPS - moves[s].left - moves[s].right;
    const bonus = HANDSHAKE[round] * (shakes[s] + shakes[rightOf(s)]);
    return { from, kept, gain: kept + from.left + from.right + bonus };
  };
  const [a, b, c] = [seat(0), seat(1), seat(2)];
  return {
    inflows: [a.from, b.from, c.from],
    kept: [a.kept, b.kept, c.kept],
    shakes,
    gains: [a.gain, b.gain, c.gain],
  };
}

/**
 * A bot's move. Seats 1 and 2 only.
 * @param from   what this bot received last round
 * @param totals every seat's score before this round
 * @param noise  0 or 1, drawn onchain
 */
export function botMove(
  persona: PersonaId,
  seat: 1 | 2,
  round: number,
  from: Move,
  totals: Triple<number>,
  noise: number,
): Move {
  const partnerIsLeft = leftOf(seat) !== 0;
  const split = (toLeft: boolean, big: number, small: number): Move =>
    toLeft ? { left: big, right: small } : { left: small, right: big };

  if (persona === MIRROR) {
    // Opens by courting the human, then returns what it was given, plus two.
    if (round === 0) return split(!partnerIsLeft, 4 + noise, 2);
    if (round === ROUNDS - 1) return { left: 0, right: 0 };
    return { left: Math.min(from.left + 2, 4) + noise, right: Math.min(from.right + 2, 4) };
  }

  if (persona === LOYALIST) {
    // Backs whoever gave it more. A tie stays with the other bot. Never cashes out.
    let toLeft = partnerIsLeft;
    if (round > 0) toLeft = partnerIsLeft ? from.left >= from.right : from.left > from.right;
    return split(toLeft, 7 + noise, 1);
  }

  // Kingmaker: backs whoever is behind, keeps everything in the last round.
  if (round === ROUNDS - 1) return { left: 0, right: 0 };
  let toLeft = partnerIsLeft;
  if (round > 0) {
    const l = totals[leftOf(seat)];
    const r = totals[rightOf(seat)];
    toLeft = partnerIsLeft ? l <= r : l < r;
  }
  return split(toLeft, 4 + noise, 3);
}
