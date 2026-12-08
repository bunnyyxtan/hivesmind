import React from "react";
import { SEAT_COLORS } from "../lib/seats";

interface ChipTrayProps {
  toLeft: number;
  toRight: number;
  onChange: (toLeft: number, toRight: number) => void;
  leftLabel: string;
  rightLabel: string;
  disabled?: boolean;
  round: number;
}

export const ChipTray: React.FC<ChipTrayProps> = ({
  toLeft,
  toRight,
  onChange,
  leftLabel,
  rightLabel,
  disabled,
  round,
}) => {
  const kept = Math.max(0, 10 - toLeft - toRight);
  const mult = round === 4 ? 3 : 2;

  const handleLeftChange = (val: number) => {
    const nextL = Math.max(0, Math.min(10, val));
    const nextR = Math.min(toRight, 10 - nextL);
    onChange(nextL, nextR);
  };

  const handleRightChange = (val: number) => {
    const nextR = Math.max(0, Math.min(10, val));
    const nextL = Math.min(toLeft, 10 - nextR);
    onChange(nextL, nextR);
  };

  return (
    <div className="card" style={{ padding: "18px 20px" }}>
      <div className="split-summary-row" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow" style={{ marginBottom: 2 }}>
            Your 10 Chips — Round {round + 1} ({mult}× Give Multiplier)
          </div>
          <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>
            Kept chips score <strong>1×</strong> for you. Given chips score{" "}
            <strong style={{ color: round === 4 ? "var(--crimson)" : "var(--gold)" }}>
              {mult}×
            </strong>{" "}
            for the receiver.
          </div>
        </div>
        <div
          className="badge"
          style={{
            background: "rgba(229, 184, 91, 0.12)",
            borderColor: "rgba(229, 184, 91, 0.35)",
            color: "var(--gold)",
            fontSize: 14,
            padding: "6px 12px",
          }}
        >
          🔒 Kept: <strong className="mono">{kept}</strong> ({kept} pts)
        </div>
      </div>

      <div className="grid-2" style={{ gap: 16 }}>
        {/* Left neighbour slider */}
        <div
          style={{
            background: "rgba(255,255,255,0.02)",
            border: "1px solid rgba(52, 211, 153, 0.25)",
            borderRadius: 10,
            padding: "12px 14px",
          }}
        >
          <div className="flex-between" style={{ marginBottom: 8 }}>
            <span style={{ fontWeight: 600, color: SEAT_COLORS[1], fontSize: 15 }}>
              Give to {leftLabel}
            </span>
            <span className="mono" style={{ fontSize: 16, fontWeight: 700, color: SEAT_COLORS[1] }}>
              {toLeft} <span style={{ fontSize: 12, color: "var(--text-muted)" }}>({toLeft * mult} pts to them)</span>
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={10}
            value={toLeft}
            disabled={disabled}
            onChange={(e) => handleLeftChange(Number(e.target.value))}
            className="slider-input"
            aria-label={`Give to ${leftLabel}`}
            style={{ width: "100%", accentColor: SEAT_COLORS[1] }}
          />
        </div>

        {/* Right neighbour slider */}
        <div
          style={{
            background: "rgba(255,255,255,0.02)",
            border: "1px solid rgba(251, 113, 133, 0.25)",
            borderRadius: 10,
            padding: "12px 14px",
          }}
        >
          <div className="flex-between" style={{ marginBottom: 8 }}>
            <span style={{ fontWeight: 600, color: SEAT_COLORS[2], fontSize: 15 }}>
              Give to {rightLabel}
            </span>
            <span className="mono" style={{ fontSize: 16, fontWeight: 700, color: SEAT_COLORS[2] }}>
              {toRight} <span style={{ fontSize: 12, color: "var(--text-muted)" }}>({toRight * mult} pts to them)</span>
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={10}
            value={toRight}
            disabled={disabled}
            onChange={(e) => handleRightChange(Number(e.target.value))}
            className="slider-input"
            aria-label={`Give to ${rightLabel}`}
            style={{ width: "100%", accentColor: SEAT_COLORS[2] }}
          />
        </div>
      </div>

      {/* Quick presets */}
      <div className="flex-row" style={{ gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 12, padding: "5px 10px" }}
          disabled={disabled}
          onClick={() => onChange(4, 4)}
        >
          Generous (4 / 4 / Keep 2)
        </button>
        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 12, padding: "5px 10px" }}
          disabled={disabled}
          onClick={() => onChange(5, 5)}
        >
          Give All (5 / 5 / Keep 0)
        </button>
        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 12, padding: "5px 10px" }}
          disabled={disabled}
          onClick={() => onChange(6, 2)}
        >
          Back {leftLabel} (6 / 2)
        </button>
        <button
          type="button"
          className="btn-ghost"
          style={{ fontSize: 12, padding: "5px 10px" }}
          disabled={disabled}
          onClick={() => onChange(0, 0)}
        >
          Betray (0 / 0 / Keep 10)
        </button>
      </div>
    </div>
  );
};
