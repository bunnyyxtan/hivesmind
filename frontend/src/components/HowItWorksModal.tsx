import React from "react";

interface HowItWorksModalProps {
  open: boolean;
  onClose: () => void;
}

export const HowItWorksModal: React.FC<HowItWorksModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div className="flex-between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 22 }}>How Under the Table Works</h2>
          <button type="button" className="btn-ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, fontSize: 15, color: "var(--text-secondary)" }}>
          <div>
            <strong style={{ color: "var(--gold)" }}>1. Keep or Give (10 Chips / Round):</strong>{" "}
            Each round you choose how many chips to give to your left neighbour and right neighbour. Any chips you keep score <strong>1×</strong>. Chips received from neighbours score <strong>2×</strong> in Rounds 1–4, and <strong>3×</strong> in Round 5!
          </div>
          <div>
            <strong style={{ color: "var(--gold)" }}>2. Why FHE Is Essential:</strong>{" "}
            Your split is encrypted in your browser before going on-chain. Nobody—not even block explorers—can see who backed you or who stiffed you while the game is live.
          </div>
          <div>
            <strong style={{ color: "var(--gold)" }}>3. Private Per-Neighbour Ledger:</strong>{" "}
            After each round, you decrypt only your own running total and what each neighbour sent you last round—so you can reward allies or punish freeloaders.
          </div>
          <div>
            <strong style={{ color: "var(--gold)" }}>4. Secret Bot Personalities (Solo Mode):</strong>{" "}
            Each bot is randomly assigned a hidden FHE personality at game start: <strong>Generous</strong>, <strong>Grudger</strong>, or <strong>Snake</strong> (smiles in R1–4, betrays in Round 5!).
          </div>
          <div>
            <strong style={{ color: "var(--gold)" }}>5. The Final Reveal:</strong>{" "}
            After Round 5, 7 packed FHE handles are publicly decrypted and verified on-chain via KMS proof, exposing every move and bot personality.
          </div>
        </div>
      </div>
    </div>
  );
};
