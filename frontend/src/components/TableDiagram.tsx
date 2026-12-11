// The table seen from above. Dotted lines are chips travelling under it.
import { motion } from "motion/react";
import type { ReactNode } from "react";
import type { Move } from "../../../shared/engine";

export interface SeatMark {
  name: string;
  sealed: boolean;
}

interface TableDiagramProps {
  left: SeatMark;
  right: SeatMark;
  youSealed: boolean;
  /** Your split, drawn as it is being chosen. Null when there is nothing to trace. */
  move: Move | null;
  children?: ReactNode;
}

const PASSES = {
  left: "M180 236C132 222 80 168 68 84",
  right: "M180 236C228 222 280 168 292 84",
} as const;

function Seat({ x, y, name, sealed, tone }: SeatMark & { x: number; y: number; tone: "left" | "right" | "you" }) {
  return (
    <g className={`diagram-seat tone-${tone}`}>
      <circle cx={x} cy={y} r="24" />
      <text x={x} y={y + 6} className="diagram-initial">
        {name.slice(0, 1)}
      </text>
      {tone !== "you" && (
        <text x={x} y={y - 36} className="diagram-name">
          {name}
        </text>
      )}
      {sealed && (
        <g className="diagram-seal">
          <title>{name} has sealed a move</title>
          <rect x={x + 12} y={y + 10} width="30" height="20" rx="2" />
          <path d={`M${x + 12} ${y + 10}l15 11 15-11`} />
        </g>
      )}
    </g>
  );
}

export function TableDiagram({ left, right, youSealed, move, children }: TableDiagramProps) {
  const pass = (side: "left" | "right") => {
    const amount = move?.[side] ?? 0;
    if (amount === 0) return null;
    const x = side === "left" ? 86 : 274;
    return (
      <g className={`diagram-pass tone-${side}`}>
        <motion.path
          d={PASSES[side]}
          strokeWidth={2 + amount * 0.5}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
        />
        <circle cx={x} cy={178} r="14" />
        <text x={x} y={183}>
          {amount}
        </text>
      </g>
    );
  };

  return (
    <figure className="diagram">
      <svg viewBox="0 0 360 272" role="img" aria-label={`Table with you, ${left.name} and ${right.name}`}>
        <ellipse cx="180" cy="144" rx="166" ry="102" className="diagram-rim" />
        <ellipse cx="180" cy="144" rx="150" ry="88" className="diagram-stitch" />
        {pass("left")}
        {pass("right")}
        <Seat x={68} y={60} name={left.name} sealed={left.sealed} tone="left" />
        <Seat x={292} y={60} name={right.name} sealed={right.sealed} tone="right" />
        <Seat x={180} y={244} name="You" sealed={youSealed} tone="you" />
      </svg>
      <figcaption>{children}</figcaption>
    </figure>
  );
}
