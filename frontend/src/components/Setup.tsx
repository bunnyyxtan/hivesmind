// Everything needed before an on-chain game: wallet, session key, and which table.
import { useState } from "react";
import type { Chain } from "../game/useChain";
import { RECOMMENDED_FUND_ETH } from "../lib/sessionWallet";

export function Setup({ chain }: { chain: Chain }) {
  const [tableNumber, setTableNumber] = useState("");
  const busy = Boolean(chain.progress);
  const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-4)}`;
  const parsed = Number(tableNumber);

  return (
    <div className="setup">
      <details>
        <summary>First time on a test network?</summary>
        <ol className="rules">
          <li>Install the MetaMask browser extension and create a wallet.</li>
          <li>
            Get free Sepolia test ETH from a{" "}
            <a href="https://cloud.google.com/application/web3/faucet/ethereum/sepolia" target="_blank" rel="noopener noreferrer">
              faucet
            </a>
            . It has no real value.
          </li>
          <li>Press “Deal a solo game” below. Approve the one top-up and play.</li>
        </ol>
      </details>

      <section>
        <h3>Wallet</h3>
        {chain.address ? (
          <p className="setup-row">
            <span>{short(chain.address)} on Sepolia</span>
            <button type="button" className="btn btn-quiet" onClick={chain.disconnect}>
              Disconnect
            </button>
          </p>
        ) : (
          <button type="button" className="btn" onClick={chain.connectWallet} disabled={busy}>
            Connect wallet
          </button>
        )}
      </section>

      <section>
        <h3>Play against two bots</h3>
        <label className="setup-check">
          <input type="checkbox" checked={chain.fastMode} onChange={(e) => chain.setFastMode(e.target.checked)} />
          <span>
            Sign moves automatically with a session key. One top-up of {RECOMMENDED_FUND_ETH} Sepolia ETH covers a game.
          </span>
        </label>
        {chain.fastMode && (
          <p className="setup-row">
            <span>
              Session balance: {chain.sessionEth === null ? "checking" : `${chain.sessionEth.toFixed(4)} ETH`}
            </span>
            <button type="button" className="btn btn-quiet" onClick={chain.fund} disabled={busy}>
              Top up
            </button>
            <button type="button" className="btn btn-quiet" onClick={chain.withdraw} disabled={busy || !chain.sessionEth}>
              Withdraw
            </button>
          </p>
        )}
        <button type="button" className="btn btn-primary" onClick={chain.createSolo} disabled={busy}>
          Deal a solo game
        </button>
      </section>

      <section>
        <h3>Play with two friends</h3>
        <fieldset className="clock-choice">
          <legend>Time per round</legend>
          {[120, 300].map((s) => (
            <label key={s}>
              <input type="radio" name="clock" checked={chain.roundSeconds === s} onChange={() => chain.setRoundSeconds(s)} />
              <span>{s / 60} minutes</span>
            </label>
          ))}
        </fieldset>
        <button type="button" className="btn" onClick={chain.createTable} disabled={busy}>
          Open a table for three
        </button>
        <form
          className="setup-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (parsed > 0) chain.openTable(parsed);
          }}
        >
          <label>
            <span className="sr-only">Table number</span>
            <input inputMode="numeric" placeholder="Table number" value={tableNumber} onChange={(e) => setTableNumber(e.target.value.replace(/\D/g, ""))} />
          </label>
          <button type="submit" className="btn btn-quiet" disabled={busy || !(parsed > 0)}>
            Go to table
          </button>
        </form>
      </section>

      {chain.progress && (
        <p className="setup-status" role="status">
          {chain.progress.label}
        </p>
      )}
    </div>
  );
}
