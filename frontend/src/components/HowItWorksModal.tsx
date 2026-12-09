import React from "react";

interface HowItWorksModalProps {
  open: boolean;
  onClose: () => void;
}

export const HowItWorksModal: React.FC<HowItWorksModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="sheet-modal" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>House Rules</h2>
          <button type="button" className="text-action" onClick={onClose}>
            Close
          </button>
        </div>
        <ol className="rules-list">
          <li>
            <strong>Ten chips per round.</strong> Divide them into three piles: chips slipped to the left seat, chips
            slipped to the right seat, and chips kept for yourself.
          </li>
          <li>
            <strong>Keep 1×, Give 2× (3× in Round 5).</strong> Kept chips score face value. Every chip received from a
            neighbour doubles—and triples in the fifth and final round.
          </li>
          <li>
            <strong>Hidden commitments.</strong> On-chain, your split is FHE-encrypted before leaving the browser. Only
            your own tally slip updates between rounds.
          </li>
          <li>
            <strong>Three archetypes at the solo table.</strong> Your companions draw secret roles at the start:
            <em> The Generous</em>, <em>The Grudger</em>, or <em>The Snake</em>.
          </li>
          <li>
            <strong>The final turn.</strong> After round five, all envelopes flip face-up and the scores are carved into
            each seat.
          </li>
        </ol>
      </div>
    </div>
  );
};
