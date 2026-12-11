import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "./components/Dialog";
import { Mark } from "./components/art";
import { Home } from "./components/Home";
import { Setup } from "./components/Setup";
import { Table } from "./components/Table";
import { Tutorial } from "./components/Tutorial";
import { useChain } from "./game/useChain";
import { usePractice } from "./game/usePractice";
import { isMuted, setMuted } from "./lib/sound";
import { GAME_ADDRESS } from "./lib/wagmi";

const REPO = "https://github.com/bunnyyxtan/under-the-table";

type Screen = "home" | "practice" | "chain";
type Overlay = "setup" | "learn" | "wallet" | null;

const query = new URLSearchParams(window.location.search);
const invitedTable = Number(query.get("table")) || null;

// hivesmind.xyz is the front door and play.hivesmind.xyz is the table. Any other address does both.
const LANDING_URL = "https://hivesmind.xyz/";
const PLAY_URL = "https://play.hivesmind.xyz/";
const isLanding = window.location.hostname === "hivesmind.xyz";
const isPlay = window.location.hostname.startsWith("play.");
/** What the front door asked for: "practice", "guided" or "chain". */
const entry = query.get("go");
const sendToPlay = (go: string) => window.location.assign(`${PLAY_URL}?go=${go}`);

export function App() {
  const [screen, setScreen] = useState<Screen>(() => {
    if (invitedTable) return "chain";
    return isPlay && entry !== "chain" ? "practice" : "home";
  });
  const [overlay, setOverlay] = useState<Overlay>(entry === "chain" ? "setup" : null);
  const [notice, setNotice] = useState<{ message: string; hash?: string } | null>(null);
  const [muted, setMutedState] = useState(isMuted);
  const [guided, setGuided] = useState(entry === "guided");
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
    if (!invitedTable) return;
    if (isLanding) window.location.replace(`${PLAY_URL}${window.location.search}`);
    else openTable(invitedTable);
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
    if (isPlay) {
      window.location.assign(LANDING_URL);
      return;
    }
    chain.closeTable();
    window.history.replaceState(null, "", window.location.pathname);
    setScreen("home");
  };

  const openSetup = () => (isLanding ? sendToPlay("chain") : setOverlay("setup"));

  const startPractice = (withTips = false) => {
    if (isLanding) {
      sendToPlay(withTips ? "guided" : "practice");
      return;
    }
    setGuided(withTips);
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
          <Mark />
          Hivesmind
          <span>Under the Table</span>
        </button>
        <nav>
          <button type="button" className="btn btn-quiet" aria-pressed={!muted} onClick={toggleSound}>
            {muted ? "Sound off" : "Sound on"}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setOverlay("learn")}>
            How to play
          </button>
          <button type="button" className="btn" onClick={openSetup}>
            {chain.address ? (
              `${chain.address.slice(0, 6)}…${chain.address.slice(-4)}`
            ) : (
              <span>
                Play<span className="wide-only"> on Sepolia</span>
              </span>
            )}
          </button>
        </nav>
      </header>

      <main>
        {screen === "home" && (
          <Home onLearn={() => setOverlay("learn")} onPractice={() => startPractice()} onChain={openSetup} />
        )}
        {screen === "practice" && (
          <Table table={practice} onLeave={goHome} coach={guided} onDismissCoach={() => setGuided(false)} />
        )}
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

      <Dialog open={overlay === "learn"} title="How to play" onClose={close("learn")}>
        {overlay === "learn" && <Tutorial onStart={() => startPractice(true)} />}
      </Dialog>

      <Dialog open={overlay === "wallet"} title="No wallet found" onClose={close("wallet")}>
        <p>Encrypted tables need a browser wallet on Sepolia. The practice table needs nothing.</p>
        <div className="hero-actions">
          <a className="btn" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">
            Install MetaMask
          </a>
          <button type="button" className="btn btn-primary" onClick={() => startPractice()}>
            Play a practice game
          </button>
        </div>
      </Dialog>
    </div>
  );
}

export default App;
