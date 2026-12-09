interface NoWalletModalProps {
  open: boolean;
  onClose: () => void;
  onTryPractice: () => void;
}

export function NoWalletModal({ open, onClose, onTryPractice }: NoWalletModalProps) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="sheet-modal" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>MetaMask Required on Sepolia</h2>
          <button type="button" className="text-action" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="sheet-copy">
          On-chain tables encrypt your moves in the browser and verify them on Ethereum Sepolia. No browser wallet was
          detected—install MetaMask to sit at an on-chain table, or take a seat at the practice table immediately.
        </p>
        <div className="drawer-row" style={{ marginTop: 16 }}>
          <a
            className="drawer-btn is-brass"
            style={{ textDecoration: "none", textAlign: "center" }}
            href="https://metamask.io/download/"
            target="_blank"
            rel="noreferrer"
          >
            Install MetaMask
          </a>
          <button
            type="button"
            className="drawer-btn"
            onClick={() => {
              onClose();
              onTryPractice();
            }}
          >
            Sit at Practice Table
          </button>
        </div>
      </div>
    </div>
  );
}
