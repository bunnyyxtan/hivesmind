import { useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, custom, formatEther, parseEventLogs, type WalletClient } from "viem";
import { sepolia } from "viem/chains";
import { useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";
import { HowItWorksModal } from "./components/HowItWorksModal";
import { type LedgerEntry } from "./components/LedgerSlip";
import { NoWalletModal } from "./components/NoWalletModal";
import { OverheadTable } from "./components/OverheadTable";
import { ParlourDrawer } from "./components/ParlourDrawer";
import { UNDER_THE_TABLE_ABI } from "./lib/abi";
import { computePracticeBotMove, randomPersona, type PersonaId } from "./lib/bots";
import { decryptPublicHandles, decryptUserHandles, encryptMove, getZamaSDK, isZamaSDKReady } from "./lib/fhe";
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
import { isMuted, playRevealFanfare, playSeal, setMuted } from "./lib/sound";
import { GAME_ADDRESS, sepoliaPublicClient } from "./lib/wagmi";

const ETHERSCAN_BASE = "https://sepolia.etherscan.io";
const GITHUB_REPO = "https://github.com/bunnyyxtan/under-the-table";

type TxStage = 0 | 1 | 2 | 3 | 4;

interface PracticeState {
  round: number;
  phase: number;
  submittedMask: number;
  totals: [number, number, number];
  lastFromLeft: [number, number, number];
  lastFromRight: [number, number, number];
  toLeft: number[];
  toRight: number[];
  botPersonas: [PersonaId, PersonaId];
  logs: LedgerEntry[];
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

interface ToastState {
  message: string;
  txHash?: string;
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

function ledgerStorageKey(id: number): string {
  return `utt_ledger_${GAME_ADDRESS.toLowerCase()}_${id}`;
}

function loadStoredLedger(id: number): LedgerEntry[] {
  try {
    const raw = localStorage.getItem(ledgerStorageKey(id));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStoredLedger(id: number, entries: LedgerEntry[]) {
  try {
    localStorage.setItem(ledgerStorageKey(id), JSON.stringify(entries));
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const { data: walletClient } = useWalletClient();

  const [mode, setMode] = useState<"home" | "practice" | "onchain">(() =>
    window.location.hash === "#/preview" ? "practice" : "home",
  );
  const [practice, setPractice] = useState<PracticeState>(initPracticeState);

  const [toLeft, setToLeft] = useState(3);
  const [toRight, setToRight] = useState(3);

  const [useFastMode, setUseFastMode] = useState(true);
  const [sessionBalWei, setSessionBalWei] = useState<bigint | null>(null);
  const [fundingSession, setFundingSession] = useState(false);
  const [withdrawingSession, setWithdrawingSession] = useState(false);
  const [fhePreparing, setFhePreparing] = useState(false);
  const sessionAccount = useMemo(() => getSessionAccount(), []);

  const [gameId, setGameId] = useState<number | null>(null);
  const [joinInput, setJoinInput] = useState("");
  const [roundSeconds, setRoundSeconds] = useState(300);
  const [onChainGame, setOnChainGame] = useState<OnChainGame | null>(null);
  const [onChainResult, setOnChainResult] = useState<OnChainResult | null>(null);
  const [onChainLedger, setOnChainLedger] = useState<LedgerEntry[]>([]);

  const [txStage, setTxStage] = useState<TxStage>(0);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [showNoWallet, setShowNoWallet] = useState(false);
  const [muted, setMutedState] = useState(() => isMuted());
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [practiceBusy, setPracticeBusy] = useState(false);

  const isTxBusy = txStage === 1 || txStage === 2 || txStage === 3;

  const toastTimer = useRef<number | null>(null);
  const showToast = (message: string, hash?: string) => {
    setToast({ message, txHash: hash });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), hash ? 8000 : 5000);
  };

  const goHome = () => {
    setTxStage(0);
    setStatusLine(null);
    setMode("home");
  };

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === "#/preview") setMode("practice");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(t);
  }, []);

  const refreshSessionBalance = async () => {
    try {
      const bal = await getSessionBalanceWei(sepoliaPublicClient);
      setSessionBalWei(bal);
    } catch {
      // ignore transient RPC errors
    }
  };

  useEffect(() => {
    refreshSessionBalance();
  }, [mode, txStage]);

  useEffect(() => {
    const client = useFastMode ? getSessionWalletClient() : walletClient;
    const addr = client?.account?.address;
    if (!client || !addr) return;
    if (!useFastMode && mode !== "onchain") return;
    if (isZamaSDKReady(addr)) return;

    let cancelled = false;
    setFhePreparing(true);
    getZamaSDK(sepoliaPublicClient, client)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setFhePreparing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [useFastMode, mode, walletClient]);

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
      const ok = await ensureSepoliaChain((msg) => showToast(msg));
      if (!ok) return;
      const injected = connectors[0];
      if (injected) {
        connect({ connector: injected });
      }
    } catch (err: unknown) {
      const e = err as { code?: number; message?: string };
      if (e?.code === -32002) {
        showToast("MetaMask request already pending. Open your wallet extension to approve.");
      } else if (e?.code === 4001) {
        showToast("Wallet connection rejected.");
      } else {
        showToast(e?.message ?? "Could not connect wallet.");
      }
    }
  };

  const ensureMainWalletClient = async (): Promise<{ client: WalletClient; account: `0x${string}` } | null> => {
    if (walletClient && address && chainId === SEPOLIA_CHAIN_ID) {
      return { client: walletClient, account: address };
    }
    const eth = getEthereumProvider();
    if (!eth) {
      setShowNoWallet(true);
      return null;
    }
    try {
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      if (!accounts || accounts.length === 0) {
        showToast("Wallet is locked or has no active account.");
        return null;
      }
      const ok = await ensureSepoliaChain((msg) => showToast(msg));
      if (!ok) return null;

      if (!isConnected && connectors[0]) {
        connect({ connector: connectors[0] });
      }
      const account = accounts[0] as `0x${string}`;
      const directClient = createWalletClient({
        account,
        chain: sepolia,
        transport: custom(eth),
      });
      return { client: directClient, account };
    } catch (err: unknown) {
      const e = err as { code?: number; message?: string };
      if (e?.code === -32002) {
        showToast("MetaMask request already pending.");
      } else if (e?.code === 4001) {
        showToast("Wallet request rejected.");
      } else {
        showToast(e?.message ?? "Could not connect wallet.");
      }
      return null;
    }
  };

  const fetchOnChainState = async (id: number) => {
    try {
      const raw = (await sepoliaPublicClient.readContract({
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
        const res = (await sepoliaPublicClient.readContract({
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
    setOnChainLedger(loadStoredLedger(gameId));
    fetchOnChainState(gameId);
    const id = window.setInterval(() => fetchOnChainState(gameId), 4000);
    return () => window.clearInterval(id);
  }, [mode, gameId]);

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

  const decryptMyPrivateOnChain = async (id: number, resolvedRound: number, clientOverride?: WalletClient) => {
    const client = clientOverride ?? getActiveClient();
    if (!client) return;
    const caller = client.account?.address;
    if (!caller) return;

    try {
      const [totalH, leftH, rightH] = (await sepoliaPublicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "myHandles",
        args: [BigInt(id)],
        account: caller,
      })) as [`0x${string}`, `0x${string}`, `0x${string}`];

      const sdk = await getZamaSDK(sepoliaPublicClient, client);
      const [total, fromLeft, fromRight] = await decryptUserHandles(sdk, [totalH, leftH, rightH], GAME_ADDRESS);

      const entry: LedgerEntry = {
        round: resolvedRound,
        total: Number(total),
        fromLeft: Number(fromLeft),
        fromRight: Number(fromRight),
      };

      setOnChainLedger((prev) => {
        const filtered = prev.filter((item) => item.round !== resolvedRound);
        const next = [...filtered, entry].sort((a, b) => a.round - b.round);
        saveStoredLedger(id, next);
        return next;
      });
    } catch (e) {
      console.error("Private decrypt error:", e);
    }
  };

  const handleFundSession = async (): Promise<boolean> => {
    const main = await ensureMainWalletClient();
    if (!main) return false;
    try {
      setFundingSession(true);
      setTxStage(2);
      setStatusLine("Funding session wallet...");
      const hash = await fundSessionWallet(main.client, sepoliaPublicClient, RECOMMENDED_FUND_ETH);
      setTxHash(hash);
      setTxStage(4);
      await refreshSessionBalance();
      showToast("Session wallet funded.", hash);
      setStatusLine("Session wallet funded");
      return true;
    } catch (e: any) {
      setTxStage(0);
      setStatusLine(null);
      showToast(e?.shortMessage ?? e?.message ?? "Funding failed.");
      return false;
    } finally {
      setFundingSession(false);
    }
  };

  const handleWithdrawSession = async () => {
    let targetAddress = address;
    if (!targetAddress) {
      const main = await ensureMainWalletClient();
      if (!main) return;
      targetAddress = main.account;
    }
    try {
      setWithdrawingSession(true);
      const { hash, amountEth } = await withdrawSessionWallet(targetAddress, sepoliaPublicClient);
      await refreshSessionBalance();
      showToast(`Withdrew ${Number(amountEth).toFixed(5)} ETH to your wallet.`, hash);
    } catch (e: any) {
      showToast(e?.shortMessage ?? e?.message ?? "Withdraw failed.");
    } finally {
      setWithdrawingSession(false);
    }
  };

  const handleStartSoloOnChain = async () => {
    if (isTxBusy || fundingSession) return;

    let client: WalletClient;
    if (useFastMode) {
      const bal = await getSessionBalanceWei(sepoliaPublicClient);
      setSessionBalWei(bal);
      if (bal < MIN_PLAY_BALANCE_WEI) {
        const funded = await handleFundSession();
        if (!funded) return;
        const afterBal = await getSessionBalanceWei(sepoliaPublicClient);
        if (afterBal < MIN_PLAY_BALANCE_WEI) return;
      }
      client = getSessionWalletClient();
    } else {
      const main = await ensureMainWalletClient();
      if (!main) return;
      client = main.client;
    }

    try {
      if (!isZamaSDKReady(client.account?.address)) {
        setFhePreparing(true);
        setTxStage(1);
        setStatusLine("Preparing encryption...");
        await getZamaSDK(sepoliaPublicClient, client);
        setFhePreparing(false);
      }

      setTxStage(2);
      setStatusLine("Opening solo table...");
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
      setStatusLine("Confirming on Sepolia...");

      const rc = await sepoliaPublicClient.waitForTransactionReceipt({ hash });
      setTxStage(4);

      const createdLogs = parseEventLogs({
        abi: UNDER_THE_TABLE_ABI,
        eventName: "GameCreated",
        logs: rc.logs,
      });
      let createdId: number | null = createdLogs[0] ? Number((createdLogs[0].args as any).id) : null;
      if (!createdId) {
        const nxt = (await sepoliaPublicClient.readContract({
          address: GAME_ADDRESS,
          abi: UNDER_THE_TABLE_ABI,
          functionName: "nextGameId",
        })) as bigint;
        createdId = Number(nxt) - 1;
      }

      saveStoredLedger(createdId, []);
      setGameId(createdId);
      setOnChainResult(null);
      setOnChainLedger([]);
      setToLeft(3);
      setToRight(3);
      setShowDrawer(false);
      setMode("onchain");
      setStatusLine(`Table #${createdId} ready`);
      await fetchOnChainState(createdId);
    } catch (e: any) {
      setFhePreparing(false);
      setTxStage(0);
      setStatusLine(null);
      showToast(e?.shortMessage ?? e?.message ?? "Failed to create solo game.");
    }
  };

  const handleCreateMultiplayer = async () => {
    if (isTxBusy) return;
    const main = await ensureMainWalletClient();
    if (!main) return;
    try {
      setTxStage(2);
      setStatusLine("Opening 3-player table...");
      const hash = await main.client.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "createGame",
        args: [roundSeconds],
        account: main.account,
        chain: sepolia,
      });
      setTxHash(hash);
      setTxStage(3);
      setStatusLine("Confirming on Sepolia...");
      const rc = await sepoliaPublicClient.waitForTransactionReceipt({ hash });
      setTxStage(4);

      const createdLogs = parseEventLogs({
        abi: UNDER_THE_TABLE_ABI,
        eventName: "GameCreated",
        logs: rc.logs,
      });
      let createdId: number | null = createdLogs[0] ? Number((createdLogs[0].args as any).id) : null;
      if (!createdId) {
        const nxt = (await sepoliaPublicClient.readContract({
          address: GAME_ADDRESS,
          abi: UNDER_THE_TABLE_ABI,
          functionName: "nextGameId",
        })) as bigint;
        createdId = Number(nxt) - 1;
      }
      saveStoredLedger(createdId, []);
      setGameId(createdId);
      setOnChainResult(null);
      setOnChainLedger([]);
      setShowDrawer(false);
      setMode("onchain");
      setStatusLine(`Table #${createdId} opened`);
      await fetchOnChainState(createdId);
    } catch (e: any) {
      setTxStage(0);
      setStatusLine(null);
      showToast(e?.shortMessage ?? e?.message ?? "Failed to create table.");
    }
  };

  const handleJoinById = async () => {
    if (isTxBusy) return;
    const parsed = Number(joinInput.replace(/\D/g, ""));
    if (!parsed) {
      showToast("Enter a valid numeric Table ID.");
      return;
    }
    const main = await ensureMainWalletClient();
    if (!main) return;
    try {
      setTxStage(2);
      setStatusLine(`Joining Table #${parsed}...`);
      const hash = await main.client.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "joinGame",
        args: [BigInt(parsed)],
        account: main.account,
        chain: sepolia,
      });
      setTxHash(hash);
      setTxStage(3);
      setStatusLine("Confirming on Sepolia...");
      await sepoliaPublicClient.waitForTransactionReceipt({ hash });
      setTxStage(4);
      setGameId(parsed);
      setOnChainResult(null);
      setOnChainLedger(loadStoredLedger(parsed));
      setShowDrawer(false);
      setMode("onchain");
      setStatusLine(`Joined Table #${parsed}`);
      await fetchOnChainState(parsed);
    } catch (e: any) {
      setTxStage(0);
      setStatusLine(null);
      showToast(e?.shortMessage ?? e?.message ?? "Could not join table.");
    }
  };

  const handleSubmitOnChainMove = async () => {
    if (!gameId || !onChainGame || isTxBusy) return;
    let client = getActiveClient();
    let caller = activeAddress();
    if (!client || !caller) {
      const main = await ensureMainWalletClient();
      if (!main) return;
      client = main.client;
      caller = main.account;
    }

    try {
      playSeal();
      setTxStage(1);
      setStatusLine(isZamaSDKReady(caller) ? "Encrypting split..." : "Preparing encryption...");
      const sdk = await getZamaSDK(sepoliaPublicClient, client);
      const enc = await encryptMove(sdk, toLeft, toRight, GAME_ADDRESS, caller);

      setTxStage(2);
      setStatusLine("Sending move...");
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
      setStatusLine("Confirming on Sepolia...");
      await sepoliaPublicClient.waitForTransactionReceipt({ hash });

      setTxStage(4);
      playRevealFanfare();
      await fetchOnChainState(gameId);
      await refreshSessionBalance();

      const updated = (await sepoliaPublicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "getGame",
        args: [BigInt(gameId)],
      })) as any;
      const newPhase = Number(updated.phase);
      const resolvedRound = newPhase >= 3 ? 5 : Number(updated.round);

      setStatusLine(`Round ${resolvedRound} settled — decrypting tally...`);
      await decryptMyPrivateOnChain(gameId, resolvedRound, client);
      setToLeft(3);
      setToRight(3);

      if (newPhase === 3) {
        await handleFinalizeOnChain(gameId, client);
      } else {
        setStatusLine(`Round ${resolvedRound} settled`);
      }
    } catch (e: any) {
      setTxStage(0);
      setStatusLine(null);
      showToast(e?.shortMessage ?? e?.message ?? "Move submission failed.");
    }
  };

  const handleFinalizeOnChain = async (id: number, clientOverride?: WalletClient) => {
    let client = clientOverride ?? getActiveClient();
    if (!client) {
      const main = await ensureMainWalletClient();
      if (!main) return;
      client = main.client;
    }
    try {
      setTxStage(1);
      setStatusLine("Decrypting final cards...");
      const handles = (await sepoliaPublicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "revealHandles",
        args: [BigInt(id)],
      })) as readonly `0x${string}`[];

      const sdk = await getZamaSDK(sepoliaPublicClient, client);
      const pub = await decryptPublicHandles(sdk, [...handles]);

      setTxStage(2);
      setStatusLine("Verifying reveal on-chain...");
      const hash = await client.writeContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "finalize",
        args: [BigInt(id), pub.abiEncodedClearValues, pub.decryptionProof],
        account: client.account!,
        chain: sepolia,
      });
      setTxHash(hash);

      setTxStage(3);
      setStatusLine("Confirming reveal on Sepolia...");
      await sepoliaPublicClient.waitForTransactionReceipt({ hash });

      setTxStage(4);
      setStatusLine("Final reveal confirmed");
      await fetchOnChainState(id);
      await refreshSessionBalance();
      playRevealFanfare();
    } catch (e: any) {
      setTxStage(0);
      setStatusLine(null);
      showToast(e?.shortMessage ?? e?.message ?? "Finalize failed — retry Turn Over Final Cards.");
    }
  };

  const startPractice = () => {
    setPractice(initPracticeState());
    setToLeft(3);
    setToRight(3);
    setPracticeBusy(false);
    setStatusLine(null);
    setMode("practice");
  };

  const handlePracticeSeal = () => {
    if (practiceBusy || practice.phase !== 2) return;
    playSeal();
    setPracticeBusy(true);
    setPractice((prev) => ({ ...prev, submittedMask: 1 }));

    window.setTimeout(() => {
      setPractice((prev) => ({ ...prev, submittedMask: 7 }));
    }, 280);

    window.setTimeout(() => {
      setPractice((prev) => {
        if (prev.phase !== 2) return prev;
        const r = prev.round;
        const mult = r === 4 ? 3 : 2;

        const bot1Move = computePracticeBotMove(prev.botPersonas[0], r, prev.lastFromLeft[1], prev.lastFromRight[1]);
        const bot2Move = computePracticeBotMove(prev.botPersonas[1], r, prev.lastFromLeft[2], prev.lastFromRight[2]);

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

        const newLog: LedgerEntry = {
          round: r + 1,
          total: nextTotals[0],
          fromLeft: nextFromLeft[0],
          fromRight: nextFromRight[0],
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
      setToLeft(3);
      setToRight(3);
      setPracticeBusy(false);
    }, 720);
  };

  const mySeat = useMemo(() => {
    if (mode === "practice" || !onChainGame) return 0;
    const caller = (onChainGame.solo && useFastMode ? sessionAccount.address : address)?.toLowerCase();
    const idx = onChainGame.players.findIndex((p) => p.toLowerCase() === caller);
    return idx >= 0 ? idx : 0;
  }, [mode, onChainGame, address, sessionAccount.address, useFastMode]);

  const secondsLeft =
    mode === "onchain" && onChainGame && onChainGame.phase === 2
      ? Math.max(0, Number(onChainGame.deadline) - nowSec)
      : null;

  const sessionEthDisplay = sessionBalWei !== null ? Number(formatEther(sessionBalWei)).toFixed(4) : "...";
  const latestOnChainTotal = onChainLedger.length > 0 ? onChainLedger[onChainLedger.length - 1].total : 0;

  const soloButtonLabel = (() => {
    if (fundingSession) return "Funding session...";
    if (fhePreparing || txStage === 1) return "Preparing encryption...";
    if (txStage === 2) return "Sending table tx...";
    if (txStage === 3) return "Confirming on Sepolia...";
    return useFastMode ? "Sit Down On-Chain (Fast Mode)" : "Sit Down On-Chain (MetaMask)";
  })();

  const onChainSealBusyText = (() => {
    if (!isTxBusy) return null;
    if (txStage === 1) return "SEAL";
    if (txStage === 2) return "SEND";
    return "WAIT";
  })();

  return (
    <div className="parlour-room">
      <header className="top-bar">
        <button type="button" className="brand-btn" onClick={goHome}>
          Under the Table
        </button>

        <nav className="top-nav">
          <button
            type="button"
            className="text-action"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              setMutedState(next);
            }}
          >
            {muted ? "Muted" : "Sound"}
          </button>
          <button type="button" className="text-action" onClick={() => setShowHowItWorks(true)}>
            Rules
          </button>
          <button type="button" className="text-action is-brass-link" onClick={() => setShowDrawer(true)}>
            {isConnected && address ? `Sepolia (${address.slice(0, 6)}…${address.slice(-4)})` : "On-Chain"}
          </button>
        </nav>
      </header>

      <main className="room-floor">
        {mode === "home" && (
          <OverheadTable
            mode="home"
            phase={1}
            round={0}
            mySeat={0}
            submittedMask={0}
            solo={true}
            secondsLeft={null}
            toLeft={toLeft}
            toRight={toRight}
            onChangeSplit={(l, r) => {
              setToLeft(l);
              setToRight(r);
            }}
            onSeal={() => {}}
            sealDisabled={false}
            onTakePracticeSeat={startPractice}
            onOpenDrawer={() => setShowDrawer(true)}
            ledgerEntries={[]}
            ledgerTotal={0}
          />
        )}

        {mode === "practice" && (
          <OverheadTable
            mode="practice"
            phase={practice.phase}
            round={practice.round}
            mySeat={0}
            submittedMask={practice.submittedMask}
            solo={true}
            secondsLeft={null}
            toLeft={toLeft}
            toRight={toRight}
            onChangeSplit={(l, r) => {
              setToLeft(l);
              setToRight(r);
            }}
            onSeal={handlePracticeSeal}
            sealDisabled={practiceBusy}
            sealBusyText={practiceBusy ? "WAIT" : null}
            onTakePracticeSeat={startPractice}
            onOpenDrawer={() => setShowDrawer(true)}
            ledgerEntries={practice.logs}
            ledgerTotal={practice.totals[0]}
            result={
              practice.phase === 4
                ? {
                    totals: practice.totals,
                    toLeft: practice.toLeft,
                    toRight: practice.toRight,
                    botPersonas: practice.botPersonas,
                    winnersMask: (() => {
                      const m = Math.max(...practice.totals);
                      return practice.totals.reduce((acc, v, i) => (v === m ? acc | (1 << i) : acc), 0);
                    })(),
                  }
                : null
            }
            onPlayAgain={startPractice}
            onLeaveTable={goHome}
          />
        )}

        {mode === "onchain" && gameId && (
          <OverheadTable
            mode="onchain"
            phase={onChainGame?.phase ?? 1}
            round={onChainGame?.round ?? 0}
            mySeat={mySeat}
            submittedMask={onChainGame?.submittedMask ?? 0}
            solo={onChainGame?.solo ?? true}
            joined={onChainGame?.joined ?? 1}
            gameId={gameId}
            secondsLeft={secondsLeft}
            toLeft={toLeft}
            toRight={toRight}
            onChangeSplit={(l, r) => {
              setToLeft(l);
              setToRight(r);
            }}
            onSeal={handleSubmitOnChainMove}
            sealDisabled={isTxBusy || (onChainGame ? (onChainGame.submittedMask & (1 << mySeat)) !== 0 : false)}
            sealBusyText={onChainSealBusyText}
            onTakePracticeSeat={startPractice}
            onOpenDrawer={() => setShowDrawer(true)}
            ledgerEntries={onChainLedger}
            ledgerTotal={latestOnChainTotal}
            result={onChainResult}
            onFinalizeNow={() => handleFinalizeOnChain(gameId)}
            onPlayAgain={handleStartSoloOnChain}
            onLeaveTable={goHome}
            onCopyInvite={() => {
              navigator.clipboard?.writeText(String(gameId)).catch(() => {});
              showToast(`Copied Table ID ${gameId}.`);
            }}
          />
        )}
      </main>

      {/* Quiet single-line tx status along bottom edge */}
      {(statusLine || txHash) && (
        <div className="quiet-tx-line">
          <span>{statusLine ?? "Transaction"}</span>
          {txHash && (
            <a href={`${ETHERSCAN_BASE}/tx/${txHash}`} target="_blank" rel="noreferrer" className="tx-hex">
              {txHash.slice(0, 10)}…{txHash.slice(-6)}
            </a>
          )}
        </div>
      )}

      {toast && (
        <div className="parlour-toast">
          <span>{toast.message}</span>
          {toast.txHash && (
            <a href={`${ETHERSCAN_BASE}/tx/${toast.txHash}`} target="_blank" rel="noreferrer" className="tx-hex">
              {toast.txHash.slice(0, 10)}…{toast.txHash.slice(-6)}
            </a>
          )}
        </div>
      )}

      <footer className="parlour-footer">
        <div className="footer-links">
          <a href={`${ETHERSCAN_BASE}/address/${GAME_ADDRESS}`} target="_blank" rel="noreferrer" className="tx-hex">
            {GAME_ADDRESS.slice(0, 8)}…{GAME_ADDRESS.slice(-4)}
          </a>
          <span>·</span>
          <a href={GITHUB_REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
        <div className="footer-disclaimer">
          This project is not audited, endorsed or operated by Zama. Use at your own risk.
        </div>
      </footer>

      <ParlourDrawer
        open={showDrawer}
        onClose={() => setShowDrawer(false)}
        address={address}
        isConnected={isConnected}
        onConnect={handleConnect}
        onDisconnect={() => disconnect()}
        useFastMode={useFastMode}
        onToggleFastMode={setUseFastMode}
        sessionAddress={sessionAccount.address}
        sessionEthDisplay={sessionEthDisplay}
        hasSessionBalance={Boolean(sessionBalWei && sessionBalWei > 0n)}
        fundingSession={fundingSession}
        withdrawingSession={withdrawingSession}
        onFundSession={handleFundSession}
        onWithdrawSession={handleWithdrawSession}
        roundSeconds={roundSeconds}
        onChangeRoundSeconds={setRoundSeconds}
        onStartSoloOnChain={handleStartSoloOnChain}
        onCreateMultiplayer={handleCreateMultiplayer}
        joinInput={joinInput}
        onChangeJoinInput={setJoinInput}
        onJoinById={handleJoinById}
        isBusy={isTxBusy}
        soloLabel={soloButtonLabel}
      />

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
