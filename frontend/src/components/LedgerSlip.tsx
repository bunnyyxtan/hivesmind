import React from "react";

export interface LedgerEntry {
  round: number;
  total: number;
  fromLeft: number;
  fromRight: number;
}

interface LedgerSlipProps {
  entries: LedgerEntry[];
  totalNow: number;
  leftName: string;
  rightName: string;
}

export const LedgerSlip: React.FC<LedgerSlipProps> = ({
  entries,
  totalNow,
  leftName,
  rightName,
}) => {
  return (
    <aside className="ledger-slip" aria-label="Your private tally">
      <div className="ledger-slip-head">
        <span className="ledger-slip-title">Private tally</span>
        <span className="ledger-slip-total">{totalNow}</span>
      </div>
      <div className="ledger-slip-sub">Only you can read this note.</div>
      {entries.length === 0 ? (
        <div className="ledger-slip-empty">No rounds settled yet.</div>
      ) : (
        <ul className="ledger-slip-lines">
          {entries.map((entry) => (
            <li key={entry.round}>
              Round {entry.round}: {leftName} slipped you <strong>{entry.fromLeft}</strong>, {rightName} slipped you{" "}
              <strong>{entry.fromRight}</strong>.
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
};
