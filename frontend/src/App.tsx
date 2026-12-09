import { useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, custom, formatEther, parseEventLogs, type WalletClient } from "viem";
import { sepolia } from "viem/chains";
import { useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";
import { BetrayalChart } from "./components/BetrayalChart";
import { ChipTray } from "./components/ChipTray";
import { FeltTable } from "./components/FeltTable";
import { HowItWorksModal } from "./components/HowItWorksModal";
import { NoWalletModal } from "./components/NoWalletModal";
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
import { isMuted, playRevealFanfare, setMuted } from "./lib/sound";
import { GAME_ADDRESS, sepoliaPublicClient } from "./lib/wagmi";

const ETHERSCAN_BASE = "https://sepolia.etherscan.io";
const GITHUB_REPO = "https://github.com/bunnyyxtan/under-the-table";

type TxStage = 0 | 1 | 2 | 3 | 4; // 0=idle, 1=encrypting, 2=sending, 3=confirming, 4=resolved

interface LedgerEntry {
  round: number; // 1..5
  total: number;
  fromLeft: number;
  fromRight: number;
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

  // Move inputs (Keep/Give)
  const [toLeft, setToLeft] = useState(4);
  const [toRight, setToRight] = useState(4);

  // Fast Mode vs MetaMask per-move
  const [useFastMode, setUseFastMode] = useState(true);
  const [sessionBalWei, setSessionBalWei] = useState<bigint | null>(null);
  const [fundingSession, setFundingSession] = useState(false);
  const [withdrawingSession, setWithdrawingSession] = useState(false);
  const [fhePreparing, setFhePreparing] = useState(false);
  const sessionAccount = useMemo(() => getSessionAccount(), []);

  // On-chain game state
  const [gameId, setGameId] = useState<number | null>(null);
  const [joinInput, setJoinInput] = useState("");
  const [roundSeconds, setRoundSeconds] = useState(300);
  const [onChainGame, setOnChainGame] = useState<OnChainGame | null>(null);
  const [onChainResult, setOnChainResult] = useState<OnChainResult | null>(null);
  const [onChainLedger, setOnChainLedger] = useState<LedgerEntry[]>([]);

  // UI state
  const [txStage, setTxStage] = useState<TxStage>(0);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [showInlineRules, setShowInlineRules] = useState(false);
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
    setStatusBanner(null);
    setMode("home");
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

  // Pre-warm FHE SDK when Fast Mode or On-Chain is active so first move/play never races
  useEffect(() => {
    const client = useFastMode ? getSessionWalletClient() : walletClient;
    const addr = client?.account?.address;
    if (!client || !addr) return;
    if (!useFastMode && mode !== "onchain") return;
    if (isZamaSDKReady(addr)) return;

    let cancelled = false;
    setFhePreparing(true);
    getZamaSDK(sepoliaPublicClient, client)
      .catch(() => {
        // non-fatal pre-warm failure; move submission will retry
      })
      .finally(() => {
        if (!cancelled) setFhePreparing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [useFastMode, mode, walletClient]);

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
      const ok = await ensureSepoliaChain((msg) => showToast(msg));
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

  // Ensure a main wallet client immediately even if wagmi hooks haven't hydrated yet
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
        showToast("Wallet is locked or has no active account. Unlock MetaMask and try again.");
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
        showToast("MetaMask request already pending. Open your wallet extension to unlock/approve.");
      } else if (e?.code === 4001) {
        showToast("Wallet request rejected.");
      } else {
        showToast(e?.message ?? "Could not connect wallet.");
      }
      return null;
    }
  };

  // Poll on-chain game state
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
      setStatusBanner("Confirm funding in MetaMask (~0.025 Sepolia ETH)...");
      const hash = await fundSessionWallet(main.client, sepoliaPublicClient, RECOMMENDED_FUND_ETH);
      setTxHash(hash);
      setTxStage(4);
      await refreshSessionBalance();
      showToast("Session wallet funded! Solo moves now sign automatically.", hash);
      setStatusBanner("Session wallet funded.");
      return true;
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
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

  // Start Solo on-chain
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
        setStatusBanner("Preparing encryption...");
        await getZamaSDK(sepoliaPublicClient, client);
        setFhePreparing(false);
      }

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
      setStatusBanner("Confirming Solo Table on Sepolia...");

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
      setToLeft(4);
      setToRight(4);
      setMode("onchain");
      setStatusBanner(`Table #${createdId} ready — make your Round 1 move.`);
      await fetchOnChainState(createdId);
    } catch (e: any) {
      setFhePreparing(false);
      setTxStage(0);
      setStatusBanner(null);
      showToast(e?.shortMessage ?? e?.message ?? "Failed to create solo game.");
    }
  };

  // Start 3-player table
  const handleCreateMultiplayer = async () => {
    if (isTxBusy) return;
    const main = await ensureMainWalletClient();
    if (!main) return;
    try {
      setTxStage(2);
      setStatusBanner("Opening 3-Player Table on Sepolia...");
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
      setStatusBanner("Confirming 3-Player Table on Sepolia...");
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
      setMode("onchain");
      setStatusBanner(`Table #${createdId} opened!`);
      await fetchOnChainState(createdId);
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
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
      setStatusBanner(`Joining Table #${parsed}...`);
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
      setStatusBanner(`Confirming join for Table #${parsed}...`);
      await sepoliaPublicClient.waitForTransactionReceipt({ hash });
      setTxStage(4);
      setGameId(parsed);
      setOnChainResult(null);
      setOnChainLedger(loadStoredLedger(parsed));
      setMode("onchain");
      setStatusBanner(`Joined Table #${parsed}!`);
      await fetchOnChainState(parsed);
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
      showToast(e?.shortMessage ?? e?.message ?? "Could not join table.");
    }
  };

  // Submit encrypted move on-chain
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
      setTxStage(1);
      setStatusBanner(
        isZamaSDKReady(caller) ? "Encrypting your split in browser..." : "Preparing encryption & sealing move...",
      );
      const sdk = await getZamaSDK(sepoliaPublicClient, client);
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
      await sepoliaPublicClient.waitForTransactionReceipt({ hash });

      // Immediately advance stepper to 4 (Resolved) once receipt is mined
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

      setStatusBanner(`Round ${resolvedRound} resolved! Decrypting your private ledger...`);
      await decryptMyPrivateOnChain(gameId, resolvedRound, client);
      setToLeft(4);
      setToRight(4);

      if (newPhase === 3) {
        await handleFinalizeOnChain(gameId, client);
      } else {
        setStatusBanner(`Round ${resolvedRound} resolved — private ledger updated.`);
      }
    } catch (e: any) {
      setTxStage(0);
      setStatusBanner(null);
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
      setStatusBanner("Fetching KMS proof for 7 packed handles...");
      const handles = (await sepoliaPublicClient.readContract({
        address: GAME_ADDRESS,
        abi: UNDER_THE_TABLE_ABI,
        functionName: "revealHandles",
        args: [BigInt(id)],
      })) as readonly `0x${string}`[];

      const sdk = await getZamaSDK(sepoliaPublicClient, client);
      const pub = await decryptPublicHandles(sdk, [...handles]);

      setTxStage(2);
      setStatusBanner("Sending final reveal verification...");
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
      setStatusBanner("Confirming final reveal on Sepolia...");
      await sepoliaPublicClient.waitForTransactionReceipt({ hash });

      setTxStage(4);
      setStatusBanner("Final reveal verified on-chain!");
      await fetchOnChainState(id);
      await refreshSessionBalance();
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

  const sessionEthDisplay = sessionBalWei !== null ? Number(formatEther(sessionBalWei)).toFixed(4) : "...";

  const deltaText = (cur: number, prev: number | null) => {
    if (prev === null) return "";
    if (cur > prev) return ` (↑ from ${prev})`;
    if (cur < prev) return ` (↓ from ${prev})`;
    return ` (= same as ${prev})`;
  };

  const soloButtonLabel = (() => {
    if (fundingSession) return "Funding session wallet...";
    if (fhePreparing || txStage === 1) return "Preparing encryption...";
    if (txStage === 2) return "Sending Solo Table tx...";
    if (txStage === 3) return "Confirming on Sepolia...";
    return useFastMode ? "⚡ Play Solo On-Chain (Fast Mode)" : "Play Solo On-Chain (MetaMask)";
  })();

  const renderTxProgressCard = () => {
    if (txStage === 0 && !statusBanner) return null;
    return (
      <div className="card" style={{ padding: "14px 18px" }}>
        <div className="flex-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <span style={{ fontWeight: 600, color: "var(--gold)" }}>{statusBanner ?? "Processing..."}</span>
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
          <div className={`tx-step ${txStage === 1 ? "active" : txStage > 1 ? "done" : ""}`}>1. Encrypting</div>
          <div className={`tx-step ${txStage === 2 ? "active" : txStage > 2 ? "done" : ""}`}>2. Sending</div>
          <div className={`tx-step ${txStage === 3 ? "active" : txStage > 3 ? "done" : ""}`}>3. Confirming (~12s)</div>
          <div className={`tx-step ${txStage === 4 ? "done" : ""}`}>4. Resolved</div>
        </div>
      </div>
    );
  };

  const renderPrivateLedger = (entries: LedgerEntry[], totalNow: number, leftName: string, rightName: string) => {
    return (
      <div className="card" style={{ padding: "16px 20px" }}>
        <div className="flex-between" style={{ flexWrap: "wrap", gap: 10 }}>
          <div>
            <div className="eyebrow">🔒 Your Private Encrypted Ledger</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: "var(--gold)", marginTop: 2 }}>
              🔒 Your total so far: <span className="mono">{totalNow}</span>{" "}
              <span style={{ fontSize: 13, fontWeight: 400, color: "var(--text-secondary)" }}>
                (only you can see this)
              </span>
            </div>
          </div>
        </div>
        {entries.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
            {[...entries].reverse().map((entry, idx, arr) => {
              const prevEntry = arr[idx + 1] ?? null;
              return (
                <div key={entry.round} className="flex-row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <span className="badge">
                    🔒 Round {entry.round}: {leftName} gave you <strong>{entry.fromLeft}</strong>
                    {deltaText(entry.fromLeft, prevEntry ? prevEntry.fromLeft : null)}
                  </span>
                  <span className="badge">
                    🔒 Round {entry.round}: {rightName} gave you <strong>{entry.fromRight}</strong>
                    {deltaText(entry.fromRight, prevEntry ? prevEntry.fromRight : null)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const latestOnChainTotal =
    onChainLedger.length > 0 ? onChainLedger[onChainLedger.length - 1].total : 0;

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Topbar */}
      <header className="topbar">
        <div className="topbar-inner" style={{ maxWidth: 1200, margin: "0 auto", width: "100%" }}>
          <div className="flex-row" style={{ gap: 10, cursor: "pointer" }} onClick={goHome}>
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
            maxWidth: 380,
            boxShadow: "0 12px 32px rgba(0,0,0,0.65)",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div>{toast.message}</div>
          {toast.txHash && (
            <a
              href={`${ETHERSCAN_BASE}/tx/${toast.txHash}`}
              target="_blank"
              rel="noreferrer"
              className="mono"
              style={{ fontSize: 13, color: "var(--gold)" }}
            >
              View TX {toast.txHash.slice(0, 10)}… ↗
            </a>
          )}
        </div>
      )}

      {/* Main Content */}
      <main
        className="main-content"
        style={{ maxWidth: 1200, width: "100%", margin: "0 auto", flex: 1, paddingTop: 24, paddingBottom: 40 }}
      >
        {mode === "home" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 22, alignItems: "center" }}>
            <div style={{ textAlign: "center", maxWidth: 720, marginTop: 10 }}>
              <h1 style={{ fontSize: "clamp(2rem, 5vw, 3.25rem)", margin: "0 0 10px" }}>
                Keep, Give, or Betray in Secret.
              </h1>
              <p style={{ fontSize: 16, color: "var(--text-secondary)", margin: "0 0 20px" }}>
                3 seats, 5 rounds. Keep chips for <strong>1×</strong>, or give to neighbours for{" "}
                <strong>2×</strong> (and <strong style={{ color: "var(--crimson)" }}>3× in Round 5</strong>). Your
                split is FHE-encrypted—nobody sees who backed whom until the final reveal.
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
                <button type="button" className="btn-ghost" onClick={() => setShowInlineRules((v) => !v)}>
                  {showInlineRules ? "Hide rules ▲" : "How to play ▼"}
                </button>
              </div>
            </div>

            {showInlineRules && (
              <div className="card" style={{ maxWidth: 760, width: "100%", padding: "18px 22px" }}>
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  Quick Rules
                </div>
                <ul
                  style={{
                    margin: 0,
                    paddingLeft: 18,
                    color: "var(--text-secondary)",
                    fontSize: 15,
                    lineHeight: 1.6,
                  }}
                >
                  <li>
                    Each round you start with <strong>10 chips</strong>. Split them between Left, Right, and Kept.
                  </li>
                  <li>
                    <strong>Kept chips = 1×</strong>. <strong>Given chips = 2×</strong> in Rounds 1–4, and{" "}
                    <strong>3×</strong> in Round 5!
                  </li>
                  <li>
                    Bots have hidden FHE personalities: <strong>Generous</strong>, <strong>Grudger</strong>, or{" "}
                    <strong>Snake</strong> (betrays in Round 5).
                  </li>
                  <li>
                    After each round, you privately decrypt only your own running total and what each neighbour gave you.
                  </li>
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
                  disabled={isTxBusy || fundingSession}
                  onClick={handleStartSoloOnChain}
                >
                  {soloButtonLabel}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ width: "100%", padding: "12px 16px", fontWeight: 600 }}
                  disabled={isTxBusy}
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
                <button type="button" className="btn-ghost" disabled={isTxBusy} onClick={handleJoinById}>
                  Join Table
                </button>
              </div>

              {renderTxProgressCard()}
            </div>
          </div>
        )}

        {/* PRACTICE MODE */}
        {mode === "practice" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div className="flex-between" style={{ flexWrap: "wrap", gap: 10 }}>
              <div className="flex-row" style={{ gap: 10, flexWrap: "wrap" }}>
                <button type="button" className="btn-ghost" onClick={goHome}>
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

            {renderPrivateLedger(practice.logs, practice.totals[0], "Bot A", "Bot B")}

            {practice.phase === 2 && (
              <>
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
                  {practiceBusy ? (statusBanner ?? "Sealing Move...") : `🔒 Seal Round ${practice.round + 1} Move`}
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
                  <button type="button" className="btn-ghost" onClick={goHome}>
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
                <button type="button" className="btn-ghost" onClick={goHome}>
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
                  disabled={withdrawingSession || !sessionBalWei || sessionBalWei === 0n}
                  onClick={handleWithdrawSession}
                >
                  {withdrawingSession ? "Withdrawing..." : "Withdraw leftover to my wallet"}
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

                {renderTxProgressCard()}

                {onChainGame.phase >= 2 &&
                  renderPrivateLedger(
                    onChainLedger,
                    latestOnChainTotal,
                    seatNames[(mySeat + 1) % 3],
                    seatNames[(mySeat + 2) % 3],
                  )}

                {onChainGame.phase === 2 && (
                  <>
                    <ChipTray
                      toLeft={toLeft}
                      toRight={toRight}
                      onChange={(l, r) => {
                        setToLeft(l);
                        setToRight(r);
                      }}
                      leftLabel={seatNames[(mySeat + 1) % 3]}
                      rightLabel={seatNames[(mySeat + 2) % 3]}
                      disabled={isTxBusy || (onChainGame.submittedMask & (1 << mySeat)) !== 0}
                      round={onChainGame.round}
                    />

                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: "100%", padding: "14px", fontSize: 17, fontWeight: 700 }}
                      disabled={isTxBusy || (onChainGame.submittedMask & (1 << mySeat)) !== 0}
                      onClick={handleSubmitOnChainMove}
                    >
                      {(onChainGame.submittedMask & (1 << mySeat)) !== 0
                        ? "Waiting for other players..."
                        : isTxBusy
                          ? (statusBanner ?? "Processing move...")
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
                      disabled={isTxBusy}
                      onClick={() => handleFinalizeOnChain(gameId)}
                    >
                      {isTxBusy ? (statusBanner ?? "Finalizing...") : "Reveal 7 Packed Handles & Verify On-Chain"}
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
        <div>This project is not audited, endorsed or operated by Zama. Use at your own risk.</div>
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
