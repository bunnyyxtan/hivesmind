// Chips, the redaction bar and the personality field guide. The rules below are public: they are in the contract.
import { KINGMAKER, LOYALIST, MIRROR, type PersonaId } from "../../../shared/engine";

export const PERSONAS: Record<PersonaId, { name: string; tell: string }> = {
  [LOYALIST]: {
    name: "The Loyalist",
    tell: "Opens with the other bot. Then gives 7 or 8 to whoever sent it more, and 1 to the other. A tie stays with the bot. Never keeps everything.",
  },
  [KINGMAKER]: {
    name: "The Kingmaker",
    tell: "Opens with the other bot. Then gives 4 or 5 to whoever has the lower score, and 3 to the other. Keeps all ten in round 5.",
  },
  [MIRROR]: {
    name: "The Mirror",
    tell: "Opens by courting you. Then sends back what it got plus two, at most 5 a side. Keeps all ten in round 5.",
  },
};

/** Which side of the table a seat is on, seen from yours. */
export type SeatTone = "you" | "left" | "right";

/** A value only its owner can read, struck out like a redacted line. */
export function Redacted({ label }: { label: string }) {
  return (
    <span className="redacted" title={label}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function Chips({ count, tone }: { count: number; tone: SeatTone }) {
  return (
    <span className="chips" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i key={i} className={`chip tone-${tone}`} />
      ))}
    </span>
  );
}
