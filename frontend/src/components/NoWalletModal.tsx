import { ExternalLink, Sparkles, Wallet } from "lucide-react";

interface NoWalletModalProps {
  open: boolean;
  onClose: () => void;
  onTryPractice: () => void;
}

export function NoWalletModal({ open, onClose, onTryPractice }: NoWalletModalProps) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="space-between" style={{ marginBottom: 14 }}>
          <div className="row">
            <Wallet size={20} style={{ color: "var(--accent-gold)" }} />
            <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 400, fontSize: "1.6rem" }}>
              You need MetaMask on Sepolia
            </h2>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <p style={{ color: "var(--ink-2)", fontSize: "0.95rem", lineHeight: 1.55, margin: "0 0 20px" }}>
          On-chain tables encrypt your moves in the browser and verify them on Ethereum Sepolia. No browser wallet was
          detected—install MetaMask to play on-chain, or jump straight into the off-chain practice table right now.
        </p>

        <div style={{ display: "grid", gap: 10 }}>
          <a
            className="btn btn-primary"
            style={{ textDecoration: "none", width: "100%" }}
            href="https://metamask.io/download/"
            target="_blank"
            rel="noreferrer"
          >
            Install MetaMask <ExternalLink size={15} />
          </a>

          <button
            className="btn btn-secondary"
            style={{ width: "100%" }}
            onClick={() => {
              onClose();
              onTryPractice();
            }}
          >
            <Sparkles size={15} /> Try practice instead
          </button>
        </div>
      </div>
    </div>
  );
}
