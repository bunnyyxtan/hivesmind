import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "./components/Dialog";
import { Home } from "./components/Home";
import { Setup } from "./components/Setup";
import { Table } from "./components/Table";
import { useChain } from "./game/useChain";
import { usePractice } from "./game/usePractice";
import { isMuted, setMuted } from "./lib/sound";
import { GAME_ADDRESS } from "./lib/wagmi";

const REPO = "https://github.com/bunnyyxtan/under-the-table";

type Screen = "home" | "practice" | "chain";
type Overlay = "setup" | "rules" | "wallet" | null;

const invitedTable = Number(new URLSearchParams(window.location.search).get("table")) || null;

export function App() {
  const [screen, setScreen] = useState<Screen>(invitedTable ? "chain" : "home");
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [notice, setNotice] = useState<{ message: string; hash?: string } | null>(null);
  const [muted, setMutedState] = useState(isMuted);
  const noticeTimer = useRef<number>(undefined);

  const onNotice = useCallback((message: string, hash?: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice({ message, hash });
    noticeTimer.current = window.setTimeout(() => setNotice(null), 7000);
  }, []);
  const onNoWallet = useCallback(() => setOverlay("wallet"), []);

  const chain = useChain({ onNotice, onNoWallet });
  const practice = usePractice();
  const { openTable, gameId } = chain;

  // Invite links open the table they name.
  useEffect(() => {
    if (invitedTable) openTable(invitedTable);
  }, [openTable]);

  // A table opened from setup brings the player to it.
  useEffect(() => {
    if (!gameId) return;
    setScreen("chain");
    setOverlay(null);
    // Keeps the table across a refresh, and makes the address bar the invite link.
    window.history.replaceState(null, "", `?table=${gameId}`);
  }, [gameId]);

  const close = (which: Overlay) => () => setOverlay((current) => (current === which ? null : current));

  const goHome = () => {
    chain.closeTable();
    window.history.replaceState(null, "", window.location.pathname);
    setScreen("home");
  };

  const startPractice = () => {
    practice.playAgain();
    setOverlay(null);
    setScreen("practice");
  };

  const toggleSound = () => {
    setMuted(!muted);
    setMutedState(!muted);
  };

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" className="brand" onClick={goHome}>
          Under the Table
        </button>
        <nav>
          <button type="button" className="btn btn-quiet" aria-pressed={!muted} onClick={toggleSound}>
            {muted ? "Sound off" : "Sound on"}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setOverlay("rules")}>
            Rules
          </button>
          <button type="button" className="btn" onClick={() => setOverlay("setup")}>
            {chain.address ? `${chain.address.slice(0, 6)}…${chain.address.slice(-4)}` : "Play on Sepolia"}
          </button>
        </nav>
      </header>

      <main>
        {screen === "home" && <Home onPractice={startPractice} onChain={() => setOverlay("setup")} />}
        {screen === "practice" && <Table table={practice} onLeave={goHome} />}
        {screen === "chain" && gameId !== null && <Table key={gameId} table={chain.table} onLeave={goHome} />}
      </main>

      <footer className="footer">
        <span>This project is not audited, endorsed or operated by Zama. Use at your own risk.</span>
        <a href={`https://sepolia.etherscan.io/address/${GAME_ADDRESS}`} target="_blank" rel="noopener noreferrer">
          Contract
        </a>
        <a href={REPO} target="_blank" rel="noopener noreferrer">
          Source
        </a>
      </footer>

      {notice && (
        <div className="notice" role="alert">
          <span>{notice.message}</span>
          {notice.hash && (
            <a href={`https://sepolia.etherscan.io/tx/${notice.hash}`} target="_blank" rel="noopener noreferrer">
              View transaction
            </a>
          )}
        </div>
      )}

      <Dialog open={overlay === "setup"} title="Play on Sepolia" onClose={close("setup")} side>
        <Setup chain={chain} />
      </Dialog>

      <Dialog open={overlay === "rules"} title="House rules" onClose={close("rules")}>
        <ul className="rules">
          <li>Every round each seat has ten chips: send some left, some right, keep the rest.</li>
          <li>A chip you keep is 1 point. A chip you receive is 1 point.</li>
          <li>
            Handshake: take the smaller of what you sent a neighbour and what they sent you. Both of you score it again,
            times 2, 2, 3, 3 and 4 over the five rounds.
          </li>
          <li>On chain your move is encrypted. You can read only your own score and what reached you.</li>
          <li>After round five every hand and score is revealed and verified. Highest score takes the table.</li>
          <li>A player who misses the clock gives 5 left and 5 right.</li>
        </ul>
      </Dialog>

      <Dialog open={overlay === "wallet"} title="No wallet found" onClose={close("wallet")}>
        <p>Encrypted tables need a browser wallet on Sepolia. The practice table needs nothing.</p>
        <div className="hero-actions">
          <a className="btn" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">
            Install MetaMask
          </a>
          <button type="button" className="btn btn-primary" onClick={startPractice}>
            Play a practice game
          </button>
        </div>
      </Dialog>
    </div>
  );
}

export default App;
