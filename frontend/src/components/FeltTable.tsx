import React from "react";
import { SEAT_COLORS, formatCountdown } from "../lib/seats";
import { PERSONA_META, type PersonaId } from "../lib/bots";

interface FeltTableProps {
  round: number;
  mySeat: number;
  submittedMask: number;
  seatNames: [string, string, string];
  solo: boolean;
  secondsLeft: number | null;
  phase: number; // 2=Playing, 3=Revealing, 4=Done
  myStatusText?: string;
  botPersonas?: [number, number];
  isPractice?: boolean;
}

export const FeltTable: React.FC<FeltTableProps> = ({
  round,
  mySeat,
  submittedMask,
  seatNames,
  solo,
  secondsLeft,
  phase,
  myStatusText,
  botPersonas,
  isPractice,
}) => {
  const mult = round === 4 ? 3 : 2;
  const urgent = secondsLeft !== null && secondsLeft <= 30 && phase === 2;

  const renderSeat = (seatIdx: number, positionClass: string) => {
    const isMe = seatIdx === mySeat;
    const isSubmitted = (submittedMask & (1 << seatIdx)) !== 0;
    const color = SEAT_COLORS[seatIdx] ?? "#E5B85B";

    let statusLabel = "Thinking...";
    if (isMe) {
      statusLabel = myStatusText ?? (isSubmitted ? "Sealed ✓" : "Your move");
    } else if (isSubmitted) {
      statusLabel = "Sealed ✓";
    }

    const personaBadge =
      solo && seatIdx > 0
        ? phase === 4 && botPersonas
          ? PERSONA_META[(botPersonas[seatIdx - 1] % 3) as PersonaId]?.name
          : "🔒 Secret Persona"
        : null;

    return (
      <div
        key={seatIdx}
        className={`felt-seat ${positionClass}`}
        style={{
          borderColor: isSubmitted ? color : "rgba(255,255,255,0.12)",
          boxShadow: isSubmitted ? `0 0 18px ${color}25` : "none",
        }}
      >
        <div className="flex-between" style={{ gap: 8 }}>
          <span style={{ fontWeight: 700, color, fontSize: 15 }}>
            {seatNames[seatIdx]} {isMe ? "(You)" : ""}
          </span>
          <span
            className="badge"
            style={{
              fontSize: 12,
              background: isSubmitted ? `${color}22` : "rgba(255,255,255,0.06)",
              borderColor: isSubmitted ? `${color}55` : "rgba(255,255,255,0.12)",
              color: isSubmitted ? color : "var(--text-secondary)",
            }}
          >
            {statusLabel}
          </span>
        </div>
        {personaBadge && (
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
            {personaBadge}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="felt-ring-wrapper">
      <div className="felt-top-seats">
        {renderSeat(1, "seat-left")}
        {renderSeat(2, "seat-right")}
      </div>

      <div className="felt-center">
        <div className="eyebrow" style={{ marginBottom: 4 }}>
          {phase === 4 ? "Final Reveal" : `Round ${Math.min(5, round + 1)} of 5`}
        </div>
        <div
          className="badge"
          style={{
            marginBottom: 8,
            background: round === 4 ? "rgba(225, 29, 72, 0.16)" : "rgba(229, 184, 91, 0.12)",
            borderColor: round === 4 ? "rgba(225, 29, 72, 0.45)" : "rgba(229, 184, 91, 0.35)",
            color: round === 4 ? "#FB7185" : "var(--gold)",
            fontWeight: 700,
          }}
        >
          {round === 4 ? "🔥 Round 5 Twist: Given chips score 3×!" : `Given chips score ${mult}× • Kept = 1×`}
        </div>
        <div style={{ fontSize: 13, color: "var(--text-secondary)", maxWidth: 340, margin: "0 auto" }}>
          🔒 Most points after 5 rounds wins. You only see what YOU receive.
        </div>
        {secondsLeft !== null && phase === 2 && (
          <div
            className="mono"
            style={{
              marginTop: 8,
              fontSize: 14,
              fontWeight: 700,
              color: urgent ? "#FB7185" : "var(--text-secondary)",
            }}
          >
            ⏱ {formatCountdown(secondsLeft)} {isPractice ? "(local)" : ""}
          </div>
        )}
      </div>

      <div className="felt-bottom-seat">{renderSeat(0, "seat-bottom")}</div>
    </div>
  );
};
