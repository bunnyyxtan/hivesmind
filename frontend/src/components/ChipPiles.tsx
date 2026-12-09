import React, { useState } from "react";
import { playChipTick } from "../lib/sound";

type PileId = "left" | "keep" | "right";

interface ChipPilesProps {
  toLeft: number;
  toRight: number;
  onChange: (toLeft: number, toRight: number) => void;
  leftSymbol: string;
  rightSymbol: string;
  leftLabel: string;
  rightLabel: string;
  disabled?: boolean;
  round: number;
}

export const ChipPiles: React.FC<ChipPilesProps> = ({
  toLeft,
  toRight,
  onChange,
  leftSymbol,
  rightSymbol,
  leftLabel,
  rightLabel,
  disabled,
  round,
}) => {
  const [dragFrom, setDragFrom] = useState<PileId | null>(null);
  const [dragOver, setDragOver] = useState<PileId | null>(null);

  const kept = Math.max(0, 10 - toLeft - toRight);
  const mult = round === 4 ? 3 : 2;

  const transferOne = (from: PileId, to: PileId) => {
    if (disabled || from === to) return;
    let nextL = toLeft;
    let nextR = toRight;

    if (from === "left") {
      if (nextL <= 0) return;
      nextL -= 1;
      if (to === "right") nextR += 1;
    } else if (from === "right") {
      if (nextR <= 0) return;
      nextR -= 1;
      if (to === "left") nextL += 1;
    } else if (from === "keep") {
      if (kept <= 0) return;
      if (to === "left") nextL += 1;
      if (to === "right") nextR += 1;
    }

    if (nextL >= 0 && nextR >= 0 && nextL + nextR <= 10) {
      playChipTick();
      onChange(nextL, nextR);
    }
  };

  const handleZoneTap = (target: PileId) => {
    if (disabled) return;
    if (target === "left") {
      if (kept > 0) transferOne("keep", "left");
      else if (toRight > 0) transferOne("right", "left");
    } else if (target === "right") {
      if (kept > 0) transferOne("keep", "right");
      else if (toLeft > 0) transferOne("left", "right");
    } else {
      if (toLeft >= toRight && toLeft > 0) transferOne("left", "keep");
      else if (toRight > 0) transferOne("right", "keep");
    }
  };

  const renderStack = (count: number, pile: PileId, variant: "brass" | "bone") => {
    return (
      <div className="chip-stack-well" aria-hidden="true">
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className={`poker-chip-disc ${variant}`}
            style={{
              bottom: `${idx * 5}px`,
              zIndex: idx + 1,
            }}
          >
            <div className="poker-chip-inner" />
          </div>
        ))}
        {count === 0 && <span className="pile-empty-mark">—</span>}
        {count > 0 && !disabled && (
          <div
            className="pile-drag-handle"
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              setDragFrom(pile);
              e.dataTransfer.setData("text/plain", pile);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragEnd={() => {
              setDragFrom(null);
              setDragOver(null);
            }}
            title="Drag a chip to another pile"
          />
        )}
      </div>
    );
  };

  const zoneProps = (pile: PileId) => ({
    onDragOver: (e: React.DragEvent) => {
      if (disabled) return;
      e.preventDefault();
      if (dragOver !== pile) setDragOver(pile);
    },
    onDragLeave: () => {
      if (dragOver === pile) setDragOver(null);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const source = (dragFrom || e.dataTransfer.getData("text/plain")) as PileId;
      setDragFrom(null);
      setDragOver(null);
      if (source === "left" || source === "keep" || source === "right") {
        transferOne(source, pile);
      }
    },
  });

  return (
    <div className="chip-piles-row" role="group" aria-label="Allocate your 10 chips">
      {/* Left pile: Bot A */}
      <div
        className={`betting-circle ${dragOver === "left" ? "drag-target" : ""}`}
        {...zoneProps("left")}
      >
        <button
          type="button"
          className="pile-tap-surface"
          disabled={disabled}
          onClick={() => handleZoneTap("left")}
          aria-label={`Add chip to ${leftLabel}`}
        >
          {renderStack(toLeft, "left", "bone")}
          <div className="pile-caption">
            <span className="pile-suit">{leftSymbol}</span> {leftLabel}
          </div>
          <div className="pile-count">{toLeft}</div>
          <div className="pile-worth">worth {toLeft * mult}</div>
        </button>
        <div className="pile-steppers">
          <button
            type="button"
            className="step-btn"
            disabled={disabled || toLeft <= 0}
            onClick={() => transferOne("left", "keep")}
            aria-label={`Remove chip from ${leftLabel}`}
          >
            −
          </button>
          <button
            type="button"
            className="step-btn"
            disabled={disabled || (kept <= 0 && toRight <= 0)}
            onClick={() => handleZoneTap("left")}
            aria-label={`Give chip to ${leftLabel}`}
          >
            +
          </button>
        </div>
      </div>

      {/* Center pile: Keep */}
      <div
        className={`betting-circle is-keep ${dragOver === "keep" ? "drag-target" : ""}`}
        {...zoneProps("keep")}
      >
        <button
          type="button"
          className="pile-tap-surface"
          disabled={disabled}
          onClick={() => handleZoneTap("keep")}
          aria-label="Pull chip back to keep"
        >
          {renderStack(kept, "keep", "brass")}
          <div className="pile-caption is-brass">Keep</div>
          <div className="pile-count is-brass">{kept}</div>
          <div className="pile-worth">worth {kept}</div>
        </button>
      </div>

      {/* Right pile: Bot B */}
      <div
        className={`betting-circle ${dragOver === "right" ? "drag-target" : ""}`}
        {...zoneProps("right")}
      >
        <button
          type="button"
          className="pile-tap-surface"
          disabled={disabled}
          onClick={() => handleZoneTap("right")}
          aria-label={`Add chip to ${rightLabel}`}
        >
          {renderStack(toRight, "right", "bone")}
          <div className="pile-caption">
            <span className="pile-suit">{rightSymbol}</span> {rightLabel}
          </div>
          <div className="pile-count">{toRight}</div>
          <div className="pile-worth">worth {toRight * mult}</div>
        </button>
        <div className="pile-steppers">
          <button
            type="button"
            className="step-btn"
            disabled={disabled || toRight <= 0}
            onClick={() => transferOne("right", "keep")}
            aria-label={`Remove chip from ${rightLabel}`}
          >
            −
          </button>
          <button
            type="button"
            className="step-btn"
            disabled={disabled || (kept <= 0 && toLeft <= 0)}
            onClick={() => handleZoneTap("right")}
            aria-label={`Give chip to ${rightLabel}`}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
};
