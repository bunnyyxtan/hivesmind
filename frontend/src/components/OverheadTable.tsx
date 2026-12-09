import React, { useEffect, useState } from "react";
import { buildResultsStory, PERSONA_META, type PersonaId } from "../lib/bots";
import { formatCountdown, SUIT_A, SUIT_B } from "../lib/seats";
import { ChipPiles } from "./ChipPiles";
import { LedgerSlip, type LedgerEntry } from "./LedgerSlip";

interface OverheadTableProps {
  mode: "home" | "practice" | "onchain";
  phase: number; // 1=Lobby, 2=Playing, 3=Revealing, 4=Done
  round: number; // 0..4
  mySeat: number;
  submittedMask: number;
  solo: boolean;
  joined?: number;
  gameId?: number | null;
  secondsLeft: number | null;
  toLeft: number;
  toRight: number;
  onChangeSplit: (l: number, r: number) => void;
  onSeal: () => void;
  sealDisabled: boolean;
  sealBusyText?: string | null;
  onTakePracticeSeat: () => void;
  onOpenDrawer: () => void;
  ledgerEntries: LedgerEntry[];
  ledgerTotal: number;
  result?: {
    totals: number[];
    toLeft: number[];
    toRight: number[];
    botPersonas: [number, number];
    winnersMask: number;
  } | null;
  onFinalizeNow?: () => void;
  onPlayAgain?: () => void;
  onLeaveTable?: () => void;
  onCopyInvite?: () => void;
}

export const OverheadTable: React.FC<OverheadTableProps> = ({
  mode,
  phase,
  round,
  mySeat,
  submittedMask,
  solo,
  joined = 3,
  gameId,
  secondsLeft,
  toLeft,
  toRight,
  onChangeSplit,
  onSeal,
  sealDisabled,
  sealBusyText,
  onTakePracticeSeat,
  onOpenDrawer,
  ledgerEntries,
  ledgerTotal,
  result,
  onFinalizeNow,
  onPlayAgain,
  onLeaveTable,
  onCopyInvite,
}) => {
  // 0..4 = animating/inspecting round 1..5 flip, 5 = summary all-revealed state
  const [revealStep, setRevealStep] = useState<number>(5);

  useEffect(() => {
    if (phase !== 4 || !result) {
      setRevealStep(0);
      return;
    }
    setRevealStep(0);
    const timers: number[] = [];
    for (let step = 1; step <= 5; step++) {
      timers.push(window.setTimeout(() => setRevealStep(step), step * 520));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [phase, result]);

  const leftSeat = (mySeat + 1) % 3;
  const rightSeat = (mySeat + 2) % 3;

  const labelForSeat = (seatIdx: number): string => {
    if (seatIdx === mySeat) return "YOU";
    if (solo) return seatIdx === 1 ? "Bot A" : "Bot B";
    return `Seat ${seatIdx}`;
  };

  const suitForSeat = (seatIdx: number): string => {
    if (seatIdx === mySeat) return "";
    return seatIdx === leftSeat ? SUIT_A : SUIT_B;
  };

  const isRoundFive = mode !== "home" && ((phase === 2 && round === 4) || (phase === 4 && revealStep === 4));
  const mult = round === 4 ? 3 : 2;
  const iHaveSealed = (submittedMask & (1 << mySeat)) !== 0;

  // Render face-down wax-sealed envelope or flipped reveal card on the felt
  const renderTableCard = (seatIdx: number, posClass: string) => {
    const isSealed = (submittedMask & (1 << seatIdx)) !== 0;
    if (phase === 2 || phase === 3) {
      if (!isSealed) return null;
      return (
        <div className={`felt-envelope ${posClass}`} key={`env-${seatIdx}`}>
          <div className="envelope-flap" />
          <div className="wax-seal-disc" />
        </div>
      );
    }

    if (phase === 4 && result) {
      const inspectR = revealStep < 5 ? revealStep : 4;
      const flipped = revealStep >= 0;
      const gaveL = result.toLeft[inspectR * 3 + seatIdx];
      const gaveR = result.toRight[inspectR * 3 + seatIdx];
      const kept = 10 - gaveL - gaveR;
      const lTarget = suitForSeat((seatIdx + 1) % 3) || "You";
      const rTarget = suitForSeat((seatIdx + 2) % 3) || "You";

      return (
        <div className={`reveal-card-slot ${posClass}`} key={`rev-${seatIdx}`}>
          <div className={`flip-card ${flipped ? "is-flipped" : ""}`}>
            <div className="flip-face flip-back">
              <div className="wax-seal-disc" />
            </div>
            <div className="flip-face flip-front">
              <div className="flip-round-tag">R{inspectR + 1}</div>
              <div className="flip-splits">
                <span>
                  {gaveL}→{lTarget}
                </span>
                <span>
                  {gaveR}→{rTarget}
                </span>
              </div>
              <div className="flip-kept">kept {kept}</div>
            </div>
          </div>
          {revealStep < 5 && (gaveL > 0 || gaveR > 0) && (
            <div className={`slide-chip-dot ${posClass}`} aria-hidden="true" />
          )}
        </div>
      );
    }

    return null;
  };

  // Render carved seat plaque on the wooden rim
  const renderSeatPlaque = (seatIdx: number, posClass: string) => {
    const isMe = seatIdx === mySeat;
    const suit = suitForSeat(seatIdx);
    const isWinner = phase === 4 && result ? (result.winnersMask & (1 << seatIdx)) !== 0 : false;
    const score = phase === 4 && result ? result.totals[seatIdx] : null;
    const persona =
      phase === 4 && result && solo && seatIdx > 0
        ? PERSONA_META[(result.botPersonas[seatIdx - 1] % 3) as PersonaId]
        : null;

    return (
      <div
        className={`wood-seat ${posClass} ${isMe ? "is-you" : ""} ${isWinner ? "is-winner" : ""}`}
        key={`seat-${seatIdx}`}
      >
        <div className="seat-header-line">
          {suit && <span className="seat-suit">{suit}</span>}
          <span className="seat-name">{labelForSeat(seatIdx)}</span>
        </div>

        {score !== null && (
          <div className="carved-score-row">
            <span className="carved-score">{score}</span>
            {isWinner && <span className="carved-winner">WINNER</span>}
          </div>
        )}

        {persona && (
          <div className="persona-card-turned">
            <div className="persona-title">{persona.name}</div>
            <div className="persona-flavour">{persona.desc}</div>
          </div>
        )}
      </div>
    );
  };

  const seatNames: [string, string, string] = solo
    ? ["You", `${SUIT_A} Bot A`, `${SUIT_B} Bot B`]
    : ["Seat 0", "Seat 1", "Seat 2"];

  // Plaques computation for phase 4
  const renderEndPlaques = () => {
    if (phase !== 4 || !result) return null;
    const totalsGiven = [0, 1, 2].map((s) =>
      [0, 1, 2, 3, 4].reduce((sum, r) => sum + result.toLeft[r * 3 + s] + result.toRight[r * 3 + s], 0),
    );
    const mostGenerous = totalsGiven.indexOf(Math.max(...totalsGiven));
    const totalKept = [0, 1, 2].map((s) => 50 - totalsGiven[s]);
    const hoarder = totalKept.indexOf(Math.max(...totalKept));

    let knifeSeat = 0;
    let maxDrop = -999;
    for (let s = 0; s < 3; s++) {
      const avg14 = [0, 1, 2, 3].reduce((sum, r) => sum + result.toLeft[r * 3 + s] + result.toRight[r * 3 + s], 0) / 4;
      const r5 = result.toLeft[4 * 3 + s] + result.toRight[4 * 3 + s];
      if (avg14 - r5 > maxDrop) {
        maxDrop = avg14 - r5;
        knifeSeat = s;
      }
    }

    const story = buildResultsStory(result.toLeft, result.toRight, result.botPersonas, solo, seatNames);

    return (
      <div className="reveal-below-table">
        <p className="table-story-line">{story}</p>

        <div className="plaques-row">
          <div className="engraved-plaque">
            <div className="plaque-title">Most Generous</div>
            <div className="plaque-winner">
              {labelForSeat(mostGenerous)} · {totalsGiven[mostGenerous]} given
            </div>
          </div>
          <div className="engraved-plaque">
            <div className="plaque-title">Fifth-Round Knife</div>
            <div className="plaque-winner">{labelForSeat(knifeSeat)}</div>
          </div>
          <div className="engraved-plaque">
            <div className="plaque-title">The Hoarder</div>
            <div className="plaque-winner">
              {labelForSeat(hoarder)} · {totalKept[hoarder]} kept
            </div>
          </div>
        </div>

        <div className="ledger-table-wrap">
          <table className="felt-ledger-table">
            <thead>
              <tr>
                <th>Round</th>
                <th>{labelForSeat(0)}</th>
                <th>{labelForSeat(1)}</th>
                <th>{labelForSeat(2)}</th>
              </tr>
            </thead>
            <tbody>
              {[0, 1, 2, 3, 4].map((r) => (
                <tr key={r}>
                  <td>
                    R{r + 1} ({r === 4 ? "3×" : "2×"})
                  </td>
                  {[0, 1, 2].map((s) => {
                    const l = result.toLeft[r * 3 + s];
                    const ri = result.toRight[r * 3 + s];
                    const k = 10 - l - ri;
                    return (
                      <td key={s}>
                        {l} / {ri} <span className="muted-ink">(kept {k})</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="reveal-actions">
          {onPlayAgain && (
            <button type="button" className="brass-link-btn" onClick={onPlayAgain}>
              Deal Again
            </button>
          )}
          {onLeaveTable && (
            <button type="button" className="text-action" onClick={onLeaveTable}>
              Leave Table
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="table-stage">
      <div className={`parlour-table ${isRoundFive ? "is-round-five" : ""}`}>
        <div className="table-felt">
          {/* Top two opponent seats */}
          <div className="seats-top-row">
            {mode !== "home" ? renderSeatPlaque(leftSeat, "pos-left") : <div className="wood-seat pos-left"><span className="seat-suit">{SUIT_A}</span></div>}
            {mode !== "home" ? renderSeatPlaque(rightSeat, "pos-right") : <div className="wood-seat pos-right"><span className="seat-suit">{SUIT_B}</span></div>}
          </div>

          {/* Center felt engraving + envelopes/flip cards */}
          <div className="felt-center-area">
            {mode === "home" && (
              <div className="empty-table-prompt">
                <h1 className="sit-down-title">Sit down.</h1>
                <p className="felt-chalk-sub">Ten chips. Five rounds. Kept scores 1×; given scores 2× (3× in round five).</p>
              </div>
            )}

            {mode !== "home" && phase === 1 && (
              <div className="felt-chalk-block">
                <div className="felt-round-chalk">Table #{gameId}</div>
                <div className="felt-chalk-sub">Waiting for {Math.max(0, 3 - joined)} more seat(s) to sit.</div>
                {onCopyInvite && (
                  <button type="button" className="text-action" style={{ marginTop: 10 }} onClick={onCopyInvite}>
                    Copy invite link
                  </button>
                )}
              </div>
            )}

            {mode !== "home" && (phase === 2 || phase === 3) && (
              <>
                <div className="felt-chalk-block">
                  {mode === "practice" && <div className="felt-practice-note">Practice table · simulated off-chain</div>}
                  <div className="felt-round-chalk">
                    {round === 4 ? "Round 5 — Threefold Stakes" : `Round ${round + 1} of 5`}
                  </div>
                  <div className="felt-chalk-sub">
                    Kept scores 1× · Given scores {mult}×
                    {secondsLeft !== null && ` · ${formatCountdown(secondsLeft)}`}
                  </div>
                </div>

                <div className="envelopes-layer">
                  {renderTableCard(leftSeat, "env-left")}
                  {renderTableCard(rightSeat, "env-right")}
                  {renderTableCard(mySeat, "env-bottom")}
                </div>
              </>
            )}

            {mode !== "home" && phase === 4 && result && (
              <>
                <div className="felt-chalk-block">
                  <div className="felt-round-chalk">
                    {revealStep < 5 ? `Revealing Round ${revealStep + 1} of 5` : "The Table Stands Revealed"}
                  </div>
                  <div className="reveal-round-tabs">
                    {[0, 1, 2, 3, 4].map((idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`text-tab ${revealStep === idx ? "is-active" : ""}`}
                        onClick={() => setRevealStep(idx)}
                      >
                        R{idx + 1}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`text-tab ${revealStep === 5 ? "is-active" : ""}`}
                      onClick={() => setRevealStep(5)}
                    >
                      All
                    </button>
                  </div>
                </div>
                <div className="envelopes-layer is-reveal">
                  {renderTableCard(leftSeat, "env-left")}
                  {renderTableCard(rightSeat, "env-right")}
                  {renderTableCard(mySeat, "env-bottom")}
                </div>
              </>
            )}

            {mode !== "home" && phase === 3 && onFinalizeNow && (
              <div style={{ marginTop: 16 }}>
                <button type="button" className="brass-link-btn" onClick={onFinalizeNow}>
                  Turn Over Final Cards
                </button>
              </div>
            )}
          </div>

          {/* Lower felt: ChipPiles when it's your move */}
          {mode !== "home" && phase === 2 && !iHaveSealed && (
            <div className="lower-baize-controls">
              <ChipPiles
                toLeft={toLeft}
                toRight={toRight}
                onChange={onChangeSplit}
                leftSymbol={SUIT_A}
                rightSymbol={SUIT_B}
                leftLabel={labelForSeat(leftSeat)}
                rightLabel={labelForSeat(rightSeat)}
                disabled={sealDisabled}
                round={round}
              />
            </div>
          )}

          {/* Bottom seat + Stamp / Take Seat */}
          <div className="bottom-seat-row">
            {mode === "home" ? (
              <div className="home-seat-dock">
                <button type="button" className="take-seat-btn" onClick={onTakePracticeSeat}>
                  Take Seat
                </button>
                <button type="button" className="text-action" onClick={onOpenDrawer}>
                  Or open on-chain table / wallet
                </button>
              </div>
            ) : (
              <div className="active-bottom-dock">
                {renderSeatPlaque(mySeat, "pos-bottom")}
                {phase === 2 && !iHaveSealed && (
                  <button
                    type="button"
                    className={`brass-stamp-btn ${sealDisabled ? "is-busy" : ""}`}
                    disabled={sealDisabled}
                    onClick={onSeal}
                    title="Seal your encrypted split"
                  >
                    <span className="stamp-ring">
                      <span className="stamp-text">{sealBusyText ?? "SEAL"}</span>
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Handwritten private ledger slip next to your seat */}
      {mode !== "home" && phase >= 2 && (
        <div className="ledger-dock">
          <LedgerSlip
            entries={ledgerEntries}
            totalNow={ledgerTotal}
            leftName={labelForSeat(leftSeat)}
            rightName={labelForSeat(rightSeat)}
          />
        </div>
      )}

      {/* Reveal story, engraved plaques & 5-round summary */}
      {renderEndPlaques()}
    </div>
  );
};
