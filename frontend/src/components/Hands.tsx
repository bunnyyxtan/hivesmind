// Under the table: split your ten chips and seal them.
import { motion } from "motion/react";
import { CHIPS, HANDSHAKE, type Move } from "../../../shared/engine";
import { playChipTick } from "../lib/sound";

interface HandsProps {
  move: Move;
  onChange(move: Move): void;
  onSeal(): void;
  round: number;
  leftName: string;
  rightName: string;
  disabled: boolean;
}

export function Hands({ move, onChange, onSeal, round, leftName, rightName, disabled }: HandsProps) {
  const kept = CHIPS - move.left - move.right;
  const rate = HANDSHAKE[round];

  const nudge = (side: "left" | "right", delta: number) => {
    const next = { ...move, [side]: move[side] + delta };
    if (next[side] < 0 || next.left + next.right > CHIPS) return;
    playChipTick();
    onChange(next);
  };

  const rail = [
    ...Array<string>(move.left).fill("left"),
    ...Array<string>(kept).fill("you"),
    ...Array<string>(move.right).fill("right"),
  ];

  const side = (key: "left" | "right", name: string) => (
    <div className={`hand tone-${key}`}>
      <span className="hand-name">To {name}</span>
      <div className="stepper">
        <button type="button" onClick={() => nudge(key, -1)} disabled={disabled || move[key] === 0} aria-label={`One chip fewer to ${name}`}>
          −
        </button>
        <output aria-live="polite">{move[key]}</output>
        <button type="button" onClick={() => nudge(key, 1)} disabled={disabled || kept === 0} aria-label={`One chip more to ${name}`}>
          +
        </button>
      </div>
      <span className="hand-note">
        {move[key] === 0 ? "No handshake" : `Up to +${rate * move[key]} each if matched`}
      </span>
    </div>
  );

  return (
    <div className="hands">
      <div className="rail" role="img" aria-label={`${move.left} to ${leftName}, ${kept} kept, ${move.right} to ${rightName}`}>
        {rail.map((owner, i) => (
          <motion.i key={i} layout className={`chip tone-${owner}`} transition={{ duration: 0.18, ease: "easeOut" }} />
        ))}
      </div>
      <div className="hands-row">
        {side("left", leftName)}
        <div className="hand tone-you">
          <span className="hand-name">You keep</span>
          <output className="kept">{kept}</output>
          <span className="hand-note">1 point each</span>
        </div>
        {side("right", rightName)}
      </div>
      <button type="button" className="btn btn-primary seal" onClick={onSeal} disabled={disabled}>
        Seal and pass
      </button>
    </div>
  );
}
