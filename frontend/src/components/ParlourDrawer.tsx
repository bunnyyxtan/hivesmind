import React from "react";
import { RECOMMENDED_FUND_ETH } from "../lib/sessionWallet";

interface ParlourDrawerProps {
  open: boolean;
  onClose: () => void;
  address?: `0x${string}`;
  isConnected: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  useFastMode: boolean;
  onToggleFastMode: (fast: boolean) => void;
  sessionAddress: `0x${string}`;
  sessionEthDisplay: string;
  hasSessionBalance: boolean;
  fundingSession: boolean;
  withdrawingSession: boolean;
  onFundSession: () => void;
  onWithdrawSession: () => void;
  roundSeconds: number;
  onChangeRoundSeconds: (secs: number) => void;
  onStartSoloOnChain: () => void;
  onCreateMultiplayer: () => void;
  joinInput: string;
  onChangeJoinInput: (val: string) => void;
  onJoinById: () => void;
  isBusy: boolean;
  soloLabel: string;
}

export const ParlourDrawer: React.FC<ParlourDrawerProps> = ({
  open,
  onClose,
  address,
  isConnected,
  onConnect,
  onDisconnect,
  useFastMode,
  onToggleFastMode,
  sessionAddress,
  sessionEthDisplay,
  hasSessionBalance,
  fundingSession,
  withdrawingSession,
  onFundSession,
  onWithdrawSession,
  roundSeconds,
  onChangeRoundSeconds,
  onStartSoloOnChain,
  onCreateMultiplayer,
  joinInput,
  onChangeJoinInput,
  onJoinById,
  isBusy,
  soloLabel,
}) => {
  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="parlour-drawer" onClick={(e) => e.stopPropagation()} aria-label="On-chain table controls">
        <div className="drawer-head">
          <h2>Sepolia Tables</h2>
          <button type="button" className="text-action" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="drawer-section">
          <div className="drawer-label">Wallet</div>
          {isConnected && address ? (
            <div className="drawer-row">
              <span className="tx-hex">
                {address.slice(0, 8)}…{address.slice(-4)}
              </span>
              <button type="button" className="text-action" onClick={onDisconnect}>
                Disconnect
              </button>
            </div>
          ) : (
            <button type="button" className="drawer-btn" onClick={onConnect}>
              Connect MetaMask
            </button>
          )}
        </div>

        <div className="drawer-section">
          <div className="drawer-label">Round Clock</div>
          <div className="drawer-row">
            <button
              type="button"
              className={`text-tab ${roundSeconds === 300 ? "is-active" : ""}`}
              onClick={() => onChangeRoundSeconds(300)}
            >
              5 min standard
            </button>
            <button
              type="button"
              className={`text-tab ${roundSeconds === 120 ? "is-active" : ""}`}
              onClick={() => onChangeRoundSeconds(120)}
            >
              2 min blitz
            </button>
          </div>
        </div>

        <div className="drawer-section">
          <div className="drawer-label">Fast Mode Session Key</div>
          <label className="drawer-check">
            <input
              type="checkbox"
              checked={useFastMode}
              onChange={(e) => onToggleFastMode(e.target.checked)}
            />
            <span>Auto-sign Solo moves ({sessionEthDisplay} ETH)</span>
          </label>
          {useFastMode && (
            <>
              <div className="tx-hex drawer-sub">
                {sessionAddress.slice(0, 10)}…{sessionAddress.slice(-6)}
              </div>
              <div className="drawer-row" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="text-action"
                  disabled={fundingSession}
                  onClick={onFundSession}
                >
                  {fundingSession ? "Funding..." : `Fund ${RECOMMENDED_FUND_ETH} ETH`}
                </button>
                <button
                  type="button"
                  className="text-action"
                  disabled={withdrawingSession || !hasSessionBalance}
                  onClick={onWithdrawSession}
                >
                  {withdrawingSession ? "Withdrawing..." : "Withdraw leftover"}
                </button>
              </div>
            </>
          )}
        </div>

        <div className="drawer-section">
          <div className="drawer-label">Enter a Table</div>
          <button
            type="button"
            className="drawer-btn is-brass"
            disabled={isBusy || fundingSession}
            onClick={onStartSoloOnChain}
          >
            {soloLabel}
          </button>
          <button
            type="button"
            className="drawer-btn"
            style={{ marginTop: 8 }}
            disabled={isBusy}
            onClick={onCreateMultiplayer}
          >
            Open 3-Player Table
          </button>

          <div className="drawer-join-row">
            <input
              type="text"
              value={joinInput}
              onChange={(e) => onChangeJoinInput(e.target.value)}
              placeholder="Table ID"
              className="drawer-input"
            />
            <button type="button" className="text-action" disabled={isBusy} onClick={onJoinById}>
              Join
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
