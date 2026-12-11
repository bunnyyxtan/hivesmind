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

/** The Hivesmind peeker: someone looking sideways over the table edge. Same drawing as public/favicon.svg. */
export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 100 80" aria-hidden="true">
      <path d="M14 66V46C14 20 30 8 50 8s36 12 36 38v20Z" fill="var(--ink)" />
      <ellipse cx="37" cy="40" rx="10" ry="12" fill="var(--paper)" />
      <ellipse cx="63" cy="40" rx="10" ry="12" fill="var(--paper)" />
      <circle cx="42" cy="43" r="5" fill="var(--ink)" />
      <circle cx="68" cy="43" r="5" fill="var(--ink)" />
      <rect y="64" width="100" height="10" rx="2" fill="var(--red)" />
      <circle cx="22" cy="64" r="8" fill="var(--ink)" />
      <circle cx="78" cy="64" r="8" fill="var(--ink)" />
    </svg>
  );
}
