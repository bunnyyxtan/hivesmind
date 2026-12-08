import { useEffect, useMemo, useRef, useState } from "react";
import { formatEther, parseEventLogs } from "viem";
import { sepolia } from "viem/chains";
import { useAccount, useConnect, useDisconnect, usePublicClient, useWalletClient } from "wagmi";
import { BetrayalChart } from "./components/BetrayalChart";
import { ChipTray } from "./components/ChipTray";
import { FeltTable } from "./components/FeltTable";
import { HowItWorksModal } from "./components/HowItWorksModal";
import { NoWalletModal } from "./components/NoWalletModal";
import { UNDER_THE_TABLE_ABI } from "./lib/abi";
import { computePracticeBotMove, randomPersona, type PersonaId } from "./lib/bots";
import { decryptPublicHandles, decryptUserHandles, encryptMove, getZamaSDK } from "./lib/fhe";
import { ensureSepoliaChain, getEthereumProvider, SEPOLIA_CHAIN_ID } from "./lib/network";
import {
  fundSessionWallet,
  getSessionAccount,
  getSessionBalanceWei,
  getSessionWalletClient,
  MIN_PLAY_BALANCE_WEI,
  RECOMMENDED_FUND_ETH,
  withdrawSessionWallet,
} from "./lib/sessionWallet";
import { isMuted, playRevealFanfare, setMuted } from "./lib/sound";
import { GAME_ADDRESS } from "./lib/wagmi";

const ETHERSCAN_BASE = "https://sepolia.etherscan.io";
const GITHUB_REPO = "https://github.com/bunnyyxtan/under-the-table";

type TxStage = 0 | 1 | 2 | 3 | 4; // 0=idle, 1=encrypting, 2=sending, 3=confirming, 4=resolved

interface PracticeRoundLog {
  round: number;
  kept: number;
  fromLeft: number;
  fromRight: number;
  gain: number;
  totalAfter: number;
}

interface PracticeState {
  round: number; // 0..4
  phase: number; // 2=Playing, 3=Revealing, 4=Done
  submittedMask: number;
  totals: [number, number, number];
  lastFromLeft: [number, number, number];
  lastFromRight: [number, number, number];
  toLeft: number[]; // length 15
  toRight: number[]; // length 15
  botPersonas: [PersonaId, PersonaId];
  logs: PracticeRoundLog[];
}

interface OnChainGame {
  players: [`0x${string}`, `0x${string}`, `0x${string}`];
  creator: `0x${string}`;
  solo: boolean;
  joined: number;
  phase: number;
  round: number;
  submittedMask: number;
  roundSeconds: number;
  deadline: bigint;
}

interface OnChainResult {
  totals: number[];
  toLeft: number[];
  toRight: number[];
  botPersonas: [number, number];
  winnersMask: number;
}

function initPracticeState(): PracticeState {
  return {
    round: 0,
    phase: 2,
    submittedMask: 0,
    totals: [0, 0, 0],
    lastFromLeft: [0, 0, 0],
    lastFromRight: [0, 0, 0],
    toLeft: Array(15).fill(0),
    toRight: Array(15).fill(0),
    botPersonas: [randomPersona(), randomPersona()],
    logs: [],
  };
}

export function App() {
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const publicClient = usePublicClient();
  const { data: walletClient } = useWalletClient();

  const [mode, setMode] = useState<"home" | "practice" | "onchain">(() =>
    window.location.hash === "#/preview" ? "practice" : "home"
  );
  const [practice, setPractice] = useState<PracticeState>(initPracticeState);

  // Move inputs (Keep/Give)
  const [toLeft, setToLeft] = useState(4);
  const [toRight, setToRight] = useState(4);

  // Fast Mode vs MetaMask per-move
  const [useFastMode, setUseFastMode] = useState(true);
  const [sessionBalWei, setSessionBalWei] = useState<bigint | null>(null);
  const [fundingSession, setFundingSession] = useState(false);
  const [withdrawingSession, setWithdrawingSession] = useState(false);
  const sessionAccount = useMemo(() => getSessionAccount(), []);

  // On-chain game state
  const [gameId, setGameId] = useState<number | null>(null);
  const [joinInput, setJoinInput] = useState("");
  const [roundSeconds, setRoundSeconds] = useState(300);
  const [onChainGame, setOnChainGame] = useState<OnChainGame | null>(null);
  const [onChainResult, setOnChainResult] = useState<OnChainResult | null>(null);
  const [myPrivate, setMyPrivate] = useState<{
    total: number;
    fromLeft: number;
    fromRight: number;
    prevFromLeft: number | null;
    prevFromRight: number | null;
  } | null>(null);

  // UI state
  const [txStage, setTxStage] = useState<TxStage>(0);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [showInlineRules, setShowInlineRules] = useState(false);
  const [showNoWallet, setShowNoWallet] = useState(false);
  const [muted, setMutedState] = useState(() => isMuted());
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [practiceBusy, setPracticeBusy] = useState(false);

  const toastTimer = useRef<number | null>(null);
  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 5000);
  };

  // Sync hash for #/preview
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === "#/preview") setMode("practice");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // 1s clock for countdown
  useEffect(() => {
    const t = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Poll session wallet balance
  const refreshSessionBalance = async () => {
    if (!publicClient) return;
    try {
      const bal = await getSessionBalanceWei(publicClient);
      setSessionBalWei(bal);
    } catch {
      // ignore transient RPC errors
    }
  };

  useEffect(() => {
    refreshSessionBalance();
  }, [publicClient, mode, txStage]);

  // Connect wallet with locked/no-account handling
  const handleConnect = async () => {
    const eth = getEthereumProvider();
    if (!eth) {
      setShowNoWallet(true);
      return;
    }
    try {
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      if (!accounts || accounts.length === 0) {
        showToast("Wallet is locked or has no active account. Unlock MetaMask and try again.");
        return;
      }
      const ok = await ensureSepoliaChain(showToast);
      if (!ok) return;
      const injected = connectors[0];
      if (injected) {
        connect({ connector: injected });
      }
    } catch (err: unknown) {
      const e = err as { code?: number; message?: string };
      if (e?.code === -32002) {
        showToast("MetaMask request already pending. Open your wallet extension to unlock/approve.");
      } else if (e?.code === 4001) {
        showToast("Wallet connection rejected.");
      } else {
        showToast(e?.message ?? "Could not connect wallet. Check if your wallet is locked.");
      }
    }
  };

  // Poll on-chain game state
  const fetchOnChainState = async (id: number) => {
    if (!publicClient) return;
    try {
      const raw = (await publicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "getGame",
        args: [BigInt(id)],
      })) as any;

      const g: OnChainGame = {
        players: raw.players,
        creator: raw.creator,
        solo: raw.solo,
        joined: Number(raw.joined),
        phase: Number(raw.phase),
        round: Number(raw.round),
        submittedMask: Number(raw.submittedMask),
        roundSeconds: Number(raw.roundSeconds),
        deadline: BigInt(raw.deadline),
      };
      setOnChainGame(g);

      if (g.phase === 4) {
        const res = (await publicClient.readContract({
          address: GAME_ADDRESS,
          abi: UNDER_THE_TABLE_ABI,
          functionName: "getResult",
          args: [BigInt(id)],
        })) as any;
        setOnChainResult({
          totals: Array.from(res.totals).map(Number),
          toLeft: Array.from(res.toLeft).map(Number),
          toRight: Array.from(res.toRight).map(Number),
          botPersonas: [Number(res.botPersonas[0]), Number(res.botPersonas[1])],
          winnersMask: Number(res.winnersMask),
        });
      }
    } catch (err) {
      console.error("poll error:", err);
    }
  };

  useEffect(() => {
    if (mode !== "onchain" || !gameId) return;
    fetchOnChainState(gameId);
    const id = window.setInterval(() => fetchOnChainState(gameId), 4000);
    return () => window.clearInterval(id);
  }, [mode, gameId, publicClient]);

  // Active signer helper (Fast Mode session wallet vs MetaMask)
  const getActiveClient = () => {
    if (onChainGame?.solo && useFastMode) {
      return getSessionWalletClient();
    }
    return walletClient;
  };

  const activeAddress = (): `0x${string}` | undefined => {
    if (onChainGame?.solo && useFastMode) return sessionAccount.address;
    return address;
  };

  const decryptMyPrivateOnChain = async (id: number, clientOverride?: any) => {
    if (!publicClient) return;
    const client = clientOverride ?? getActiveClient();
    if (!client) return;
    const caller = client.account?.address;
    if (!caller) return;

    try {
      const [totalH, leftH, rightH] = (await publicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "myHandles",
        args: [BigInt(id)],
        account: caller,
      })) as [`0x${string}`, `0x${string}`, `0x${string}`];

      const sdk = await getZamaSDK(publicClient, client);
      const [total, fromLeft, fromRight] = await decryptUserHandles(
        sdk,
        [totalH, leftH, rightH],
        GAME_ADDRESS
      );
      setMyPrivate((prev) => ({
        total: Number(total),
        fromLeft: Number(fromLeft),
        fromRight: Number(fromRight),
        prevFromLeft: prev ? prev.fromLeft : null,
        prevFromRight: prev ? prev.fromRight : null,
      }));
    } catch (e) {
      console.error("Private decrypt error:", e);
    }
  };

  const handleFundSession = async () => {
    if (!walletClient || !publicClient) {
      await handleConnect();
      return;
    }
    const ok = await ensureSepoliaChain(showToast);
    if (!ok) return;
    try {
      setFundingSession(true);
      setStatusBanner("Confirm funding in MetaMask (~0.025 Sepolia ETH)...");
      const hash = await fundSessionWallet(walletClient, publicClient, RECOMMENDED_FUND_ETH);
      setTxHash(hash);
      await refreshSessionBalance();
      showToast("Session wallet funded! Solo moves now sign automatically.");
      setStatusBanner(null);
    } catch (e: any) {
      showToast(e?.shortMessage ?? e?.message ?? "Funding failed.");
      setStatusBanner(null);
    } finally {
      setFundingSession(false);
    }
  };

  const handleWithdrawSession = async () => {
    if (!address || !publicClient) {
      showToast("Connect your main MetaMask wallet first to withdraw.");
      return;
    }
    try {
      setWithdrawingSession(true);
      const { amountEth } = await withdrawSessionWallet(address, publicClient);
      await refreshSessionBalance();
      showToast(`Withdrew ${Number(amountEth).toFixed(5)} ETH back to your wallet.`);
    } catch (e: any) {
      showToast(e?.shortMessage ?? e?.message ?? "Withdraw failed.");
    } finally {
      setWithdrawingSession(false);
    }
  };

  // Start Solo on-chain
  const handleStartSoloOnChain = async () => {
    if (!publicClient) return;
    if (useFastMode) {
      const bal = await getSessionBalanceWei(publicClient);
      setSessionBalWei(bal);
      if (bal < MIN_PLAY_BALANCE_WEI) {
        await handleFundSession();
        const afterBal = await getSessionBalanceWei(publicClient);
        if (afterBal < MIN_PLAY_BALANCE_WEI) return;
      }
    } else {
      if (!isConnected || !walletClient) {
        await handleConnect();
        return;
      }
      if (chainId !== SEPOLIA_CHAIN_ID) {
        const ok = await ensureSepoliaChain(showToast);
        if (!ok) return;
      }
    }

    const client = useFastMode ? getSessionWalletClient() : walletClient;
    if (!client) return;

    try {
      setTxStage(2);
      setStatusBanner("Creating Solo Table on Sepolia...");
      const hash = await client.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "createSoloGame",
        args: [roundSeconds],
        account: client.account!,
        chain: sepolia,
      });
      setTxHash(hash);
      setTxStage(3);
      const rc = await publicClient.waitForTransactionReceipt({ hash });
      const createdLogs = parseEventLogs({
        abi: UNDER_THE_TABLE_ABI,
        eventName: "GameCreated",
        logs: rc.logs,
      });
      let createdId: number | null = createdLogs[0] ? Number((createdLogs[0].args as any).id) : null;
      if (!createdId) {
        const nxt = (await publicClient.readContract({
          address: GAME_ADDRESS,
          abi: UNDER_THE_TABLE_ABI,
          functionName: "nextGameId",
        })) as bigint;
        createdId = Number(nxt) - 1;
      }

      setGameId(createdId);
      setOnChainResult(null);
      setMyPrivate({ total: 0, fromLeft: 0, fromRight: 0, prevFromLeft: null, prevFromRight: null });
      setToLeft(4);
      setToRight(4);
      setMode("onchain");
      setTxStage(4);
      setStatusBanner(`Table #${createdId} ready!`);
      await fetchOnChainState(createdId);
      window.setTimeout(() => {
        setTxStage(0);
        setStatusBanner(null);
      }, 1500);
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
      showToast(e?.shortMessage ?? e?.message ?? "Failed to create solo game.");
    }
  };

  // Start 3-player table
  const handleCreateMultiplayer = async () => {
    if (!isConnected || !walletClient || !publicClient) {
      await handleConnect();
      return;
    }
    const ok = await ensureSepoliaChain(showToast);
    if (!ok) return;
    try {
      setTxStage(2);
      setStatusBanner("Opening 3-Player Table on Sepolia...");
      const hash = await walletClient.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "createGame",
        args: [roundSeconds],
      });
      setTxHash(hash);
      setTxStage(3);
      const rc = await publicClient.waitForTransactionReceipt({ hash });
      const createdLogs = parseEventLogs({
        abi: UNDER_THE_TABLE_ABI,
        eventName: "GameCreated",
        logs: rc.logs,
      });
      let createdId: number | null = createdLogs[0] ? Number((createdLogs[0].args as any).id) : null;
      if (!createdId) {
        const nxt = (await publicClient.readContract({
          address: GAME_ADDRESS,
          abi: UNDER_THE_TABLE_ABI,
          functionName: "nextGameId",
        })) as bigint;
        createdId = Number(nxt) - 1;
      }
      setGameId(createdId);
      setOnChainResult(null);
      setMyPrivate(null);
      setMode("onchain");
      setTxStage(4);
      setStatusBanner(null);
      await fetchOnChainState(createdId);
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
      showToast(e?.shortMessage ?? e?.message ?? "Failed to create table.");
    }
  };

  const handleJoinById = async () => {
    const parsed = Number(joinInput.replace(/\D/g, ""));
    if (!parsed) {
      showToast("Enter a valid numeric Table ID.");
      return;
    }
    if (!isConnected || !walletClient || !publicClient) {
      await handleConnect();
      return;
    }
    const ok = await ensureSepoliaChain(showToast);
    if (!ok) return;
    try {
      setTxStage(2);
      setStatusBanner(`Joining Table #${parsed}...`);
      const hash = await walletClient.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "joinGame",
        args: [BigInt(parsed)],
      });
      setTxHash(hash);
      setTxStage(3);
      await publicClient.waitForTransactionReceipt({ hash });
      setGameId(parsed);
      setOnChainResult(null);
      setMyPrivate(null);
      setMode("onchain");
      setTxStage(4);
      setStatusBanner(null);
      await fetchOnChainState(parsed);
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
      showToast(e?.shortMessage ?? e?.message ?? "Could not join table.");
    }
  };

  // Submit encrypted move on-chain
  const handleSubmitOnChainMove = async () => {
    if (!gameId || !onChainGame || !publicClient) return;
    const client = getActiveClient();
    const caller = activeAddress();
    if (!client || !caller) {
      await handleConnect();
      return;
    }

    try {
      setTxStage(1);
      setStatusBanner("Encrypting your split in browser...");
      const sdk = await getZamaSDK(publicClient, client);
      const enc = await encryptMove(sdk, toLeft, toRight, GAME_ADDRESS, caller);

      setTxStage(2);
      setStatusBanner("Sending encrypted move to Sepolia...");
      const hash = await client.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "submitMove",
        args: [BigInt(gameId), enc.encLeft, enc.encRight, enc.inputProof],
        account: client.account!,
        chain: sepolia,
      });
      setTxHash(hash);

      setTxStage(3);
      setStatusBanner("Confirming on Sepolia (~12s)...");
      await publicClient.waitForTransactionReceipt({ hash });

      setTxStage(4);
      playRevealFanfare();
      await fetchOnChainState(gameId);
      await refreshSessionBalance();

      const updated = (await publicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "getGame",
        args: [BigInt(gameId)],
      })) as any;
      const newPhase = Number(updated.phase);

      if (newPhase === 2) {
        setStatusBanner("Round resolved! Decrypting your private ledger...");
        await decryptMyPrivateOnChain(gameId, client);
        setToLeft(4);
        setToRight(4);
        setStatusBanner(null);
        setTxStage(0);
      } else if (newPhase === 3) {
        setStatusBanner("Round 5 complete! Decrypting 7 packed handles via KMS...");
        await handleFinalizeOnChain(gameId, client);
      }
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
      showToast(e?.shortMessage ?? e?.message ?? "Move submission failed.");
    }
  };

  const handleFinalizeOnChain = async (id: number, clientOverride?: any) => {
    if (!publicClient) return;
    const client = clientOverride ?? getActiveClient();
    if (!client) return;
    try {
      setStatusBanner("Fetching KMS proof for 7 packed handles...");
      const handles = (await publicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "revealHandles",
        args: [BigInt(id)],
      })) as readonly `0x${string}`[];

      const sdk = await getZamaSDK(publicClient, client);
      const pub = await decryptPublicHandles(sdk, [...handles]);

      setStatusBanner("Verifying FHE.checkSignatures on-chain...");
      const hash = await client.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "finalize",
        args: [BigInt(id), pub.abiEncodedClearValues, pub.decryptionProof],
        account: client.account!,
        chain: sepolia,
      });
      setTxHash(hash);
      await publicClient.waitForTransactionReceipt({ hash });
      await fetchOnChainState(id);
      await refreshSessionBalance();
      setTxStage(0);
      setStatusBanner(null);
      playRevealFanfare();
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
      showToast(e?.shortMessage ?? e?.message ?? "Finalize failed — you can retry Reveal.");
    }
  };

  // Practice mode (off-chain, zero R5 stuck bug)
  const startPractice = () => {
    setPractice(initPracticeState());
    setToLeft(4);
    setToRight(4);
    setPracticeBusy(false);
    setStatusBanner(null);
    setMode("practice");
  };

  const handlePracticeSeal = () => {
    if (practiceBusy || practice.phase !== 2) return;
    const curRound = practice.round;
    setPracticeBusy(true);
    setStatusBanner(curRound === 4 ? "Sealing Round 5..." : "Sealing Move...");

    window.setTimeout(() => {
      setPractice((prev) => {
        if (prev.phase !== 2) return prev;
        const r = prev.round;
        const mult = r === 4 ? 3 : 2;

        const bot1Move = computePracticeBotMove(
          prev.botPersonas[0],
          r,
          prev.lastFromLeft[1],
          prev.lastFromRight[1]
        );
        const bot2Move = computePracticeBotMove(
          prev.botPersonas[1],
          r,
          prev.lastFromLeft[2],
          prev.lastFromRight[2]
        );

        const lArr = [toLeft, bot1Move.toLeft, bot2Move.toLeft];
        const rArr = [toRight, bot1Move.toRight, bot2Move.toRight];

        const nextTotals: [number, number, number] = [...prev.totals] as [number, number, number];
        const nextFromLeft: [number, number, number] = [0, 0, 0];
        const nextFromRight: [number, number, number] = [0, 0, 0];
        const nextToLeft = [...prev.toLeft];
        const nextToRight = [...prev.toRight];

        for (let j = 0; j < 3; j++) {
          const leftSeat = (j + 1) % 3;
          const rightSeat = (j + 2) % 3;
          const fromL = rArr[leftSeat];
          const fromR = lArr[rightSeat];
          const kept = 10 - lArr[j] - rArr[j];
          const gain = kept + (fromL + fromR) * mult;

          nextTotals[j] += gain;
          nextFromLeft[j] = fromL;
          nextFromRight[j] = fromR;
          nextToLeft[r * 3 + j] = lArr[j];
          nextToRight[r * 3 + j] = rArr[j];
        }

        const myGain = nextTotals[0] - prev.totals[0];
        const newLog: PracticeRoundLog = {
          round: r + 1,
          kept: 10 - toLeft - toRight,
          fromLeft: nextFromLeft[0],
          fromRight: nextFromRight[0],
          gain: myGain,
          totalAfter: nextTotals[0],
        };

        const isLast = r === 4;
        return {
          ...prev,
          round: isLast ? 4 : r + 1,
          phase: isLast ? 4 : 2,
          submittedMask: 0,
          totals: nextTotals,
          lastFromLeft: nextFromLeft,
          lastFromRight: nextFromRight,
          toLeft: nextToLeft,
          toRight: nextToRight,
          logs: [...prev.logs, newLog],
        };
      });

      playRevealFanfare();
      setToLeft(4);
      setToRight(4);
      setPracticeBusy(false);
      setStatusBanner(null);
    }, 650);
  };

  // Derived values for display
  const mySeat = useMemo(() => {
    if (mode === "practice" || !onChainGame) return 0;
    const caller = (onChainGame.solo && useFastMode ? sessionAccount.address : address)?.toLowerCase();
    const idx = onChainGame.players.findIndex((p) => p.toLowerCase() === caller);
    return idx >= 0 ? idx : 0;
  }, [mode, onChainGame, address, sessionAccount.address, useFastMode]);

  const seatNames: [string, string, string] = useMemo(() => {
    if (mode === "practice" || onChainGame?.solo) {
      return ["You", "Bot A", "Bot B"];
    }
    return ["Seat 0", "Seat 1", "Seat 2"];
  }, [mode, onChainGame?.solo]);

  const secondsLeft =
    mode === "onchain" && onChainGame && onChainGame.phase === 2
      ? Math.max(0, Number(onChainGame.deadline) - nowSec)
      : null;

  const sessionEthDisplay =
    sessionBalWei !== null ? Number(formatEther(sessionBalWei)).toFixed(4) : "...";

  const deltaText = (cur: number, prev: number | null) => {
    if (prev === null) return "";
    if (cur > prev) return ` (↑ from ${prev})`;
    if (cur < prev) return ` (↓ from ${prev})`;
    return ` (= same as ${prev})`;
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Topbar */}
      <header className="topbar">
        <div className="topbar-inner" style={{ maxWidth: 1200, margin: "0 auto", width: "100%" }}>
          <div className="flex-row" style={{ gap: 10, cursor: "pointer" }} onClick={() => setMode("home")}>
            <span className="brand-title" style={{ fontSize: 20, fontWeight: 700, color: "var(--gold)" }}>
              Under the Table
            </span>
            <span className="badge" style={{ fontSize: 11 }}>
              SEPOLIA FHE
            </span>
          </div>

          <div className="flex-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                setMutedState(next);
              }}
              title="Toggle sound"
            >
              {muted ? "🔇" : "🔊"}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setShowHowItWorks(true)}>
              How it works
            </button>
            {isConnected && address ? (
              <button type="button" className="btn-ghost mono" onClick={() => disconnect()}>
                {address.slice(0, 6)}…{address.slice(-4)}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={handleConnect}>
                Connect Wallet
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: 20,
            right: 20,
            zIndex: 60,
            background: "#1f1916",
            border: "1px solid var(--gold)",
            color: "var(--text-primary)",
            padding: "12px 16px",
            borderRadius: 12,
            maxWidth: 360,
            boxShadow: "0 12px 32px rgba(0,0,0,0.65)",
          }}
        >
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main className="main-content" style={{ maxWidth: 1200, width: "100%", margin: "0 auto", flex: 1, paddingTop: 24, paddingBottom: 40 }}>
        {mode === "home" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 22, alignItems: "center" }}>
            <div style={{ textAlign: "center", maxWidth: 720, marginTop: 10 }}>
              <h1 style={{ fontSize: "clamp(2rem, 5vw, 3.25rem)", margin: "0 0 10px" }}>
                Keep, Give, or Betray in Secret.
              </h1>
              <p style={{ fontSize: 16, color: "var(--text-secondary)", margin: "0 0 20px" }}>
                3 seats, 5 rounds. Keep chips for <strong>1×</strong>, or give to neighbours for{" "}
                <strong>2×</strong> (and <strong style={{ color: "var(--crimson)" }}>3× in Round 5</strong>).
                Your split is FHE-encrypted—nobody sees who backed whom until the final reveal.
              </p>

              {/* One big primary CTA */}
              <div className="flex-row" style={{ justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ fontSize: 18, padding: "14px 34px", fontWeight: 700 }}
                  onClick={startPractice}
                >
                  ▶ Play now
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setShowInlineRules((v) => !v)}
                >
                  {showInlineRules ? "Hide rules ▲" : "How to play ▼"}
                </button>
              </div>
            </div>

            {showInlineRules && (
              <div className="card" style={{ maxWidth: 760, width: "100%", padding: "18px 22px" }}>
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  Quick Rules
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, color: "var(--text-secondary)", fontSize: 15, lineHeight: 1.6 }}>
                  <li>Each round you start with <strong>10 chips</strong>. Split them between Left, Right, and Kept.</li>
                  <li><strong>Kept chips = 1×</strong>. <strong>Given chips = 2×</strong> in Rounds 1–4, and <strong>3×</strong> in Round 5!</li>
                  <li>Bots have hidden FHE personalities: <strong>Generous</strong>, <strong>Grudger</strong>, or <strong>Snake</strong> (betrays in Round 5).</li>
                  <li>After each round, you privately decrypt only your own running total and what each neighbour gave you.</li>
                </ul>
              </div>
            )}

            {/* On-chain Play Card */}
            <div className="card" style={{ maxWidth: 760, width: "100%", padding: "22px" }}>
              <div className="flex-between" style={{ marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
                <div>
                  <div className="eyebrow">Play On-Chain (Sepolia FHE)</div>
                  <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>
                    Real encrypted transactions verified by Zama FHEVM & KMS.
                  </div>
                </div>
                <div className="flex-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className={roundSeconds === 300 ? "btn btn-primary" : "btn-ghost"}
                    style={{ fontSize: 13, padding: "6px 10px" }}
                    onClick={() => setRoundSeconds(300)}
                  >
                    5 min (Default)
                  </button>
                  <button
                    type="button"
                    className={roundSeconds === 120 ? "btn btn-primary" : "btn-ghost"}
                    style={{ fontSize: 13, padding: "6px 10px" }}
                    onClick={() => setRoundSeconds(120)}
                    title="Fast wallets only"
                  >
                    2m Blitz
                  </button>
                </div>
              </div>

              {/* Fast Mode Panel */}
              <div
                style={{
                  background: "rgba(229, 184, 91, 0.06)",
                  border: "1px solid rgba(229, 184, 91, 0.25)",
                  borderRadius: 12,
                  padding: "12px 14px",
                  marginBottom: 16,
                }}
              >
                <div className="flex-between" style={{ flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: "var(--gold)" }}>
                      ⚡ Fast Mode (Recommended for Solo)
                    </div>
                    <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                      Fund an in-browser session wallet once (~0.025 Sepolia ETH). Zero MetaMask popups per round!
                    </div>
                  </div>
                  <label className="flex-row" style={{ fontSize: 13, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={!useFastMode}
                      onChange={(e) => setUseFastMode(!e.target.checked)}
                    />
                    Use MetaMask for every move
                  </label>
                </div>

                {useFastMode && (
                  <div className="flex-between" style={{ marginTop: 10, flexWrap: "wrap", gap: 8 }}>
                    <div className="mono" style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                      Session: {sessionAccount.address.slice(0, 8)}…{sessionAccount.address.slice(-4)} •{" "}
                      <strong style={{ color: "var(--text-primary)" }}>{sessionEthDisplay} ETH</strong>
                    </div>
                    <div className="flex-row" style={{ gap: 8 }}>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ fontSize: 13 }}
                        disabled={fundingSession}
                        onClick={handleFundSession}
                      >
                        {fundingSession ? "Funding..." : `Fund ${RECOMMENDED_FUND_ETH} ETH`}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ fontSize: 13 }}
                        disabled={withdrawingSession || !sessionBalWei || sessionBalWei === 0n}
                        onClick={handleWithdrawSession}
                      >
                        {withdrawingSession ? "Withdrawing..." : "Withdraw leftover to my wallet"}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid-2" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%", padding: "12px 16px", fontWeight: 700 }}
                  disabled={txStage > 0}
                  onClick={handleStartSoloOnChain}
                >
                  {useFastMode ? "⚡ Play Solo On-Chain (Fast Mode)" : "Play Solo On-Chain (MetaMask)"}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ width: "100%", padding: "12px 16px", fontWeight: 600 }}
                  disabled={txStage > 0}
                  onClick={handleCreateMultiplayer}
                >
                  Open 3-Player Table
                </button>
              </div>

              <div className="flex-row" style={{ gap: 8 }}>
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="Enter Table ID (e.g. 1)"
                  style={{
                    flex: 1,
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(0,0,0,0.35)",
                    border: "1px solid rgba(255,255,255,0.16)",
                    color: "var(--text-primary)",
                  }}
                />
                <button type="button" className="btn-ghost" onClick={handleJoinById}>
                  Join Table
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PRACTICE MODE */}
        {mode === "practice" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div className="flex-between" style={{ flexWrap: "wrap", gap: 10 }}>
              <div className="flex-row" style={{ gap: 10, flexWrap: "wrap" }}>
                <button type="button" className="btn-ghost" onClick={() => setMode("home")}>
                  ← Back
                </button>
                <span
                  className="badge"
                  style={{
                    background: "rgba(229, 184, 91, 0.14)",
                    borderColor: "rgba(229, 184, 91, 0.4)",
                    color: "var(--gold)",
                    fontWeight: 600,
                  }}
                >
                  Simulated off-chain, no FHE
                </span>
              </div>
              <button type="button" className="btn-ghost" onClick={startPractice}>
                ↻ New Practice Game
              </button>
            </div>

            <FeltTable
              round={practice.round}
              mySeat={0}
              submittedMask={practiceBusy ? 1 : practice.submittedMask}
              seatNames={seatNames}
              solo={true}
              secondsLeft={null}
              phase={practice.phase}
              myStatusText={practiceBusy ? "Sealing..." : practice.phase === 4 ? "Revealed" : "Your move"}
              botPersonas={practice.botPersonas}
              isPractice={true}
            />

            {practice.phase === 2 && (
              <>
                {/* Private Encrypted Ledger */}
                <div className="card" style={{ padding: "16px 20px" }}>
                  <div className="flex-between" style={{ flexWrap: "wrap", gap: 10 }}>
                    <div>
                      <div className="eyebrow">🔒 Your Private Ledger</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "var(--gold)", marginTop: 2 }}>
                        🔒 Your total so far: <span className="mono">{practice.totals[0]}</span>{" "}
                        <span style={{ fontSize: 13, fontWeight: 400, color: "var(--text-secondary)" }}>
                          (only you can see this)
                        </span>
                      </div>
                    </div>
                    {practice.logs.length > 0 && (
                      <div className="flex-row" style={{ gap: 10, flexWrap: "wrap" }}>
                        <span className="badge">
                          🔒 Bot A gave you <strong>{practice.lastFromLeft[0]}</strong>
                          {deltaText(
                            practice.lastFromLeft[0],
                            practice.logs.length > 1 ? practice.logs[practice.logs.length - 2].fromLeft : null
                          )}
                        </span>
                        <span className="badge">
                          🔒 Bot B gave you <strong>{practice.lastFromRight[0]}</strong>
                          {deltaText(
                            practice.lastFromRight[0],
                            practice.logs.length > 1 ? practice.logs[practice.logs.length - 2].fromRight : null
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <ChipTray
                  toLeft={toLeft}
                  toRight={toRight}
                  onChange={(l, r) => {
                    setToLeft(l);
                    setToRight(r);
                  }}
                  leftLabel="Bot A"
                  rightLabel="Bot B"
                  disabled={practiceBusy}
                  round={practice.round}
                />

                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%", padding: "14px", fontSize: 17, fontWeight: 700 }}
                  disabled={practiceBusy}
                  onClick={handlePracticeSeal}
                >
                  {practiceBusy
                    ? statusBanner ?? "Sealing Move..."
                    : `🔒 Seal Round ${practice.round + 1} Move`}
                </button>
              </>
            )}

            {practice.phase === 4 && (
              <>
                <BetrayalChart
                  totals={practice.totals}
                  toLeft={practice.toLeft}
                  toRight={practice.toRight}
                  winnersMask={(() => {
                    const m = Math.max(...practice.totals);
                    return practice.totals.reduce((acc, v, i) => (v === m ? acc | (1 << i) : acc), 0);
                  })()}
                  botPersonas={practice.botPersonas}
                  solo={true}
                  seatNames={seatNames}
                />
                <div className="flex-row" style={{ gap: 12, justifyContent: "center" }}>
                  <button type="button" className="btn btn-primary" onClick={startPractice}>
                    Play Practice Again
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => setMode("home")}>
                    Play Real FHE On-Chain →
                  </button>
                </div>
              </>
            )}

            {/* What happens on-chain panel */}
            <div className="card" style={{ padding: "14px 18px" }}>
              <div className="eyebrow" style={{ marginBottom: 4 }}>
                What Happens On-Chain (Sepolia FHEVM)
              </div>
              <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>
                In real games, your <code>(toLeft, toRight)</code> values are encrypted in-browser via{" "}
                <code>@zama-fhe/sdk</code> and evaluated homomorphically by{" "}
                <a
                  href={`${ETHERSCAN_BASE}/address/${GAME_ADDRESS}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: "var(--gold)" }}
                >
                  UnderTheTable ({GAME_ADDRESS.slice(0, 8)}…{GAME_ADDRESS.slice(-4)})
                </a>
                . Bot personalities stay encrypted until all 7 packed handles are verified by{" "}
                <code>FHE.checkSignatures</code> after Round 5.
              </div>
            </div>
          </div>
        )}

        {/* ON-CHAIN MODE */}
        {mode === "onchain" && gameId && (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div className="flex-between" style={{ flexWrap: "wrap", gap: 10 }}>
              <div className="flex-row" style={{ gap: 10 }}>
                <button type="button" className="btn-ghost" onClick={() => setMode("home")}>
                  ← Lobby
                </button>
                <span className="badge mono">Table #{gameId}</span>
                {onChainGame?.solo && useFastMode && (
                  <span className="badge" style={{ color: "var(--gold)" }}>
                    ⚡ Fast Mode ({sessionEthDisplay} ETH)
                  </span>
                )}
              </div>
              {onChainGame?.solo && useFastMode && (
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ fontSize: 13 }}
                  disabled={withdrawingSession}
                  onClick={handleWithdrawSession}
                >
                  Withdraw leftover to my wallet
                </button>
              )}
            </div>

            {!onChainGame ? (
              <div className="card" style={{ padding: 24, textAlign: "center" }}>
                Loading table #{gameId} from Sepolia...
              </div>
            ) : (
              <>
                {onChainGame.phase === 1 && (
                  <div className="card" style={{ padding: 22 }}>
                    <div className="eyebrow">Waiting for Players ({onChainGame.joined} / 3 joined)</div>
                    <p style={{ color: "var(--text-secondary)", marginTop: 6 }}>
                      Share Table ID <strong className="mono">{gameId}</strong> with 2 other players on Sepolia.
                    </p>
                  </div>
                )}

                {onChainGame.phase >= 2 && (
                  <FeltTable
                    round={onChainGame.round}
                    mySeat={mySeat}
                    submittedMask={onChainGame.submittedMask}
                    seatNames={seatNames}
                    solo={onChainGame.solo}
                    secondsLeft={secondsLeft}
                    phase={onChainGame.phase}
                    botPersonas={onChainResult?.botPersonas}
                  />
                )}

                {/* 4-stage tx progress bar */}
                {(txStage > 0 || statusBanner) && (
                  <div className="card" style={{ padding: "14px 18px" }}>
                    <div className="flex-between" style={{ flexWrap: "wrap", gap: 8 }}>
                      <span style={{ fontWeight: 600, color: "var(--gold)" }}>
                        {statusBanner ?? "Processing..."}
                      </span>
                      {txHash && (
                        <a
                          href={`${ETHERSCAN_BASE}/tx/${txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="mono"
                          style={{ fontSize: 13, color: "var(--gold)" }}
                        >
                          View TX {txHash.slice(0, 10)}… ↗
                        </a>
                      )}
                    </div>
                    <div className="tx-progress-bar">
                      <div className={`tx-step ${txStage === 1 ? "active" : txStage > 1 ? "done" : ""}`}>
                        1. Encrypting
                      </div>
                      <div className={`tx-step ${txStage === 2 ? "active" : txStage > 2 ? "done" : ""}`}>
                        2. Sending
                      </div>
                      <div className={`tx-step ${txStage === 3 ? "active" : txStage > 3 ? "done" : ""}`}>
                        3. Confirming (~12s)
                      </div>
                      <div className={`tx-step ${txStage === 4 ? "done" : ""}`}>
                        4. Resolved
                      </div>
                    </div>
                  </div>
                )}

                {onChainGame.phase === 2 && (
                  <>
                    <div className="card" style={{ padding: "16px 20px" }}>
                      <div className="flex-between" style={{ flexWrap: "wrap", gap: 10 }}>
                        <div>
                          <div className="eyebrow">🔒 Your Private Encrypted Ledger</div>
                          <div style={{ fontSize: 18, fontWeight: 700, color: "var(--gold)", marginTop: 2 }}>
                            🔒 Your total so far:{" "}
                            <span className="mono">{myPrivate ? myPrivate.total : "0"}</span>{" "}
                            <span style={{ fontSize: 13, fontWeight: 400, color: "var(--text-secondary)" }}>
                              (only you can see this)
                            </span>
                          </div>
                        </div>
                        {myPrivate && onChainGame.round > 0 && (
                          <div className="flex-row" style={{ gap: 10, flexWrap: "wrap" }}>
                            <span className="badge">
                              🔒 {seatNames[(mySeat + 1) % 3]} gave you <strong>{myPrivate.fromLeft}</strong>
                              {deltaText(myPrivate.fromLeft, myPrivate.prevFromLeft)}
                            </span>
                            <span className="badge">
                              🔒 {seatNames[(mySeat + 2) % 3]} gave you <strong>{myPrivate.fromRight}</strong>
                              {deltaText(myPrivate.fromRight, myPrivate.prevFromRight)}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <ChipTray
                      toLeft={toLeft}
                      toRight={toRight}
                      onChange={(l, r) => {
                        setToLeft(l);
                        setToRight(r);
                      }}
                      leftLabel={seatNames[(mySeat + 1) % 3]}
                      rightLabel={seatNames[(mySeat + 2) % 3]}
                      disabled={txStage > 0 || (onChainGame.submittedMask & (1 << mySeat)) !== 0}
                      round={onChainGame.round}
                    />

                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: "100%", padding: "14px", fontSize: 17, fontWeight: 700 }}
                      disabled={txStage > 0 || (onChainGame.submittedMask & (1 << mySeat)) !== 0}
                      onClick={handleSubmitOnChainMove}
                    >
                      {(onChainGame.submittedMask & (1 << mySeat)) !== 0
                        ? "Waiting for other players..."
                        : `🔒 Encrypt & Seal Round ${onChainGame.round + 1} Move`}
                    </button>
                  </>
                )}

                {onChainGame.phase === 3 && (
                  <div className="card" style={{ padding: 24, textAlign: "center" }}>
                    <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 10 }}>
                      Round 5 Complete — Ready for Final Reveal
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={txStage > 0}
                      onClick={() => handleFinalizeOnChain(gameId)}
                    >
                      Reveal 7 Packed Handles & Verify On-Chain
                    </button>
                  </div>
                )}

                {onChainGame.phase === 4 && onChainResult && (
                  <BetrayalChart
                    totals={onChainResult.totals}
                    toLeft={onChainResult.toLeft}
                    toRight={onChainResult.toRight}
                    winnersMask={onChainResult.winnersMask}
                    botPersonas={onChainResult.botPersonas}
                    solo={onChainGame.solo}
                    seatNames={seatNames}
                  />
                )}
              </>
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer
        style={{
          borderTop: "1px solid rgba(255,255,255,0.08)",
          padding: "16px 20px",
          textAlign: "center",
          fontSize: 13,
          color: "var(--text-muted)",
        }}
      >
        <div className="flex-row" style={{ justifyContent: "center", gap: 14, flexWrap: "wrap", marginBottom: 6 }}>
          <a
            href={`${ETHERSCAN_BASE}/address/${GAME_ADDRESS}`}
            target="_blank"
            rel="noreferrer"
            style={{ color: "var(--gold)" }}
          >
            Contract: {GAME_ADDRESS.slice(0, 8)}…{GAME_ADDRESS.slice(-4)} (Etherscan)
          </a>
          <span>•</span>
          <a href={GITHUB_REPO} target="_blank" rel="noreferrer" style={{ color: "var(--gold)" }}>
            GitHub Repository
          </a>
        </div>
        <div>Confidential multi-party game protocol powered by Zama FHEVM on Ethereum Sepolia.</div>
      </footer>

      <HowItWorksModal open={showHowItWorks} onClose={() => setShowHowItWorks(false)} />
      <NoWalletModal
        open={showNoWallet}
        onClose={() => setShowNoWallet(false)}
        onTryPractice={() => {
          setShowNoWallet(false);
          startPractice();
        }}
      />
    </div>
  );
}

export default App;
