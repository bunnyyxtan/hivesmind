import React from "react";
import { SEAT_COLORS } from "../lib/seats";
import { PERSONA_META, buildResultsStory, type PersonaId } from "../lib/bots";

interface BetrayalChartProps {
  totals: number[];
  toLeft: number[];
  toRight: number[];
  winnersMask: number;
  botPersonas?: [number, number];
  solo: boolean;
  seatNames: [string, string, string];
}

export const BetrayalChart: React.FC<BetrayalChartProps> = ({
  totals,
  toLeft,
  toRight,
  winnersMask,
  botPersonas,
  solo,
  seatNames,
}) => {
  const maxScore = Math.max(1, ...totals);
  const story = buildResultsStory(toLeft, toRight, botPersonas, solo, seatNames);

  // Compute awards
  const totalGivenBySeat = [0, 1, 2].map((s) =>
    [0, 1, 2, 3, 4].reduce((sum, r) => sum + toLeft[r * 3 + s] + toRight[r * 3 + s], 0)
  );
  const mostGenerousSeat = totalGivenBySeat.indexOf(Math.max(...totalGivenBySeat));

  const totalKeptBySeat = [0, 1, 2].map((s) => 50 - totalGivenBySeat[s]);
  const biggestHoarderSeat = totalKeptBySeat.indexOf(Math.max(...totalKeptBySeat));

  // Biggest Round 5 drop vs R1-4 avg
  let biggestBetrayalSeat = 0;
  let biggestDrop = -999;
  for (let s = 0; s < 3; s++) {
    const avg14 =
      [0, 1, 2, 3].reduce((sum, r) => sum + toLeft[r * 3 + s] + toRight[r * 3 + s], 0) / 4;
    const r5 = toLeft[4 * 3 + s] + toRight[4 * 3 + s];
    if (avg14 - r5 > biggestDrop) {
      biggestDrop = avg14 - r5;
      biggestBetrayalSeat = s;
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Story Callout */}
      <div
        className="card"
        style={{
          padding: "16px 20px",
          borderColor: "rgba(229, 184, 91, 0.4)",
          background: "linear-gradient(135deg, rgba(229,184,91,0.08), rgba(20,17,16,0.95))",
        }}
      >
        <div className="eyebrow" style={{ marginBottom: 4 }}>
          The Table Story
        </div>
        <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)" }}>{story}</div>
      </div>

      {/* Final Standings + Bot Personalities */}
      <div className="card" style={{ padding: "18px 20px" }}>
        <div className="eyebrow" style={{ marginBottom: 12 }}>
          Final Standings
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {[0, 1, 2].map((seat) => {
            const isWinner = (winnersMask & (1 << seat)) !== 0;
            const pct = Math.round((totals[seat] / maxScore) * 100);
            const color = SEAT_COLORS[seat];
            const personaInfo =
              solo && seat > 0 && botPersonas
                ? PERSONA_META[(botPersonas[seat - 1] % 3) as PersonaId]
                : null;

            return (
              <div key={seat}>
                <div className="flex-between" style={{ marginBottom: 4, gap: 8, flexWrap: "wrap" }}>
                  <div className="flex-row" style={{ gap: 8, alignItems: "center" }}>
                    <span style={{ fontWeight: 700, color, fontSize: 15 }}>
                      {seatNames[seat]} {seat === 0 ? "(You)" : ""}
                    </span>
                    {isWinner && (
                      <span
                        className="badge"
                        style={{
                          background: "rgba(229, 184, 91, 0.18)",
                          borderColor: "var(--gold)",
                          color: "var(--gold)",
                          fontWeight: 700,
                        }}
                      >
                        🏆 Winner
                      </span>
                    )}
                    {personaInfo && (
                      <span className="badge" style={{ fontSize: 12 }}>
                        {personaInfo.name}
                      </span>
                    )}
                  </div>
                  <span className="mono" style={{ fontWeight: 700, fontSize: 16, color }}>
                    {totals[seat]} pts
                  </span>
                </div>
                <div
                  style={{
                    height: 10,
                    borderRadius: 999,
                    background: "rgba(255,255,255,0.06)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: "100%",
                      background: color,
                      borderRadius: 999,
                      transition: "width 0.5s ease",
                    }}
                  />
                </div>
                {personaInfo && (
                  <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 4 }}>
                    {personaInfo.desc}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Round-by-round Who-Gave-Whom Table */}
      <div className="card" style={{ padding: "18px 20px", overflowX: "auto" }}>
        <div className="eyebrow" style={{ marginBottom: 10 }}>
          Who Gave Whom (All 5 Rounds Revealed)
        </div>
        <table className="splits-table">
          <thead>
            <tr>
              <th>Round</th>
              <th style={{ color: SEAT_COLORS[0] }}>{seatNames[0]} (L / R / Kept)</th>
              <th style={{ color: SEAT_COLORS[1] }}>{seatNames[1]} (L / R / Kept)</th>
              <th style={{ color: SEAT_COLORS[2] }}>{seatNames[2]} (L / R / Kept)</th>
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2, 3, 4].map((r) => (
              <tr key={r}>
                <td className="mono" style={{ fontWeight: 700 }}>
                  R{r + 1} {r === 4 ? "🔥3×" : "2×"}
                </td>
                {[0, 1, 2].map((s) => {
                  const l = toLeft[r * 3 + s];
                  const ri = toRight[r * 3 + s];
                  const k = 10 - l - ri;
                  const lName = seatNames[(s + 1) % 3];
                  const rName = seatNames[(s + 2) % 3];
                  return (
                    <td key={s} className="mono" style={{ fontSize: 13 }}>
                      <span title={`To ${lName}`}>{l}→{lName}</span>{" "}
                      <span style={{ color: "var(--text-muted)" }}>/</span>{" "}
                      <span title={`To ${rName}`}>{ri}→{rName}</span>{" "}
                      <span style={{ color: "var(--text-muted)" }}>(kept {k})</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Awards */}
      <div className="grid-3" style={{ gap: 12 }}>
        <div className="card" style={{ padding: "14px 16px" }}>
          <div className="eyebrow">Most Generous</div>
          <div style={{ fontWeight: 700, color: SEAT_COLORS[mostGenerousSeat], marginTop: 4 }}>
            {seatNames[mostGenerousSeat]} ({totalGivenBySeat[mostGenerousSeat]} given)
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 4 }}>
            Gave away the most chips across all 5 rounds.
          </div>
        </div>
        <div className="card" style={{ padding: "14px 16px" }}>
          <div className="eyebrow">Round 5 Knife</div>
          <div style={{ fontWeight: 700, color: SEAT_COLORS[biggestBetrayalSeat], marginTop: 4 }}>
            {seatNames[biggestBetrayalSeat]}
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 4 }}>
            Sharpest drop in chips given during the 3× Round 5 finale.
          </div>
        </div>
        <div className="card" style={{ padding: "14px 16px" }}>
          <div className="eyebrow">Vault Keeper</div>
          <div style={{ fontWeight: 700, color: SEAT_COLORS[biggestHoarderSeat], marginTop: 4 }}>
            {seatNames[biggestHoarderSeat]} ({totalKeptBySeat[biggestHoarderSeat]} kept)
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 4 }}>
            Kept the most chips for guaranteed 1× points.
          </div>
        </div>
      </div>
    </div>
  );
};
