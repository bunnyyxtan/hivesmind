// On-chain tables: the encrypt, send, confirm, decrypt and reveal flow.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createWalletClient, custom, formatEther, type WalletClient } from "viem";
import { sepolia } from "viem/chains";
import { useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";
import { clampMove, type Move, type Triple } from "../../../shared/engine";
import { decryptPublicHandles, decryptUserHandles, encryptMove, getZamaSDK, warmEncryption } from "../lib/fhe";
import { ensureSepoliaChain, getEthereumProvider } from "../lib/network";
import {
  fundSessionWallet,
  getSessionAccount,
  getSessionBalanceWei,
  getSessionWalletClient,
  MIN_PLAY_BALANCE_WEI,
  withdrawSessionWallet,
} from "../lib/sessionWallet";
import { playReveal, playSeal } from "../lib/sound";
import { GAME_ADDRESS, sepoliaPublicClient } from "../lib/wagmi";
import {
  SEAT_GAS,
  createdGameId,
  errorText,
  loadNotebook,
  readGame,
  readMyHandles,
  readResult,
  readRevealHandles,
  saveNotebook,
  send,
  type ChainGame,
  type Notebook,
} from "./chain";
import type { Phase, Progress, Result, TableController, TableView } from "./types";

const POLL_MS = 4000;
// 0 is a number nobody has opened, 5 a cancelled table.
const PHASES: Record<number, Phase> = {
  0: "closed",
  1: "lobby",
  2: "choosing",
  3: "revealing",
  4: "done",
  5: "closed",
};

export interface ChainOptions {
  onNotice(message: string, hash?: string): void;
  onNoWallet(): void;
}

export function useChain({ onNotice, onNoWallet }: ChainOptions) {
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const { data: walletClient } = useWalletClient();
  const session = useMemo(() => getSessionAccount(), []);

  const [fastMode, setFastMode] = useState(true);
  const [roundSeconds, setRoundSeconds] = useState(300);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [gameId, setGameId] = useState<number | null>(null);
  const [game, setGame] = useState<ChainGame | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [notebook, setNotebook] = useState<Notebook>({ moves: {}, records: [] });
  const [progress, setProgress] = useState<Progress | null>(null);

  // One wallet action at a time; refs so the poller sees it without re-subscribing.
  const busy = useRef(false);
  const decrypting = useRef(false);
  const autoRevealed = useRef<number | null>(null);
  const decryptFailures = useRef(0);

  const seatOf = (account?: string) =>
    account ? (game?.players.findIndex((p) => p.toLowerCase() === account.toLowerCase()) ?? -1) : -1;
  const sessionSeat = seatOf(session.address);
  const usingSession = Boolean(game?.solo) && sessionSeat >= 0;
  const myAddress = usingSession ? session.address : address;
  const mySeat = usingSession ? sessionSeat : seatOf(address);
  const myClient: WalletClient | undefined = usingSession ? getSessionWalletClient() : walletClient;

  const refreshBalance = useCallback(async () => {
    try {
      setBalance(await getSessionBalanceWei(sepoliaPublicClient));
    } catch {
      // transient RPC error: keep the last known balance
    }
  }, []);

  useEffect(() => {
    void refreshBalance();
  }, [refreshBalance]);

  /** Runs one wallet action with progress and error reporting. */
  const run = useCallback(
    async (fallback: string, action: () => Promise<void>) => {
      if (busy.current) return;
      busy.current = true;
      try {
        await action();
      } catch (error) {
        onNotice(errorText(error, fallback));
      } finally {
        busy.current = false;
        setProgress(null);
        void refreshBalance();
      }
    },
    [onNotice, refreshBalance],
  );

  const step = (s: Progress["step"], label: string, hash?: string) => setProgress({ step: s, label, hash });
  const sent = (label: string) => (hash: `0x${string}`) => step("confirm", label, hash);

  /** Connects the browser wallet on Sepolia. Returns null if the player has no wallet or declines. */
  const mainWallet = async (): Promise<WalletClient | null> => {
    if (walletClient && chainId === sepolia.id) return walletClient;
    const provider = getEthereumProvider();
    if (!provider) {
      onNoWallet();
      return null;
    }
    await provider.request({ method: "eth_requestAccounts" });
    if (!(await ensureSepoliaChain((message) => onNotice(message)))) return null;
    const [account] = (await provider.request({ method: "eth_accounts" })) as `0x${string}`[];
    if (!account) return null;
    if (!isConnected && connectors[0]) connect({ connector: connectors[0] });
    return createWalletClient({ account, chain: sepolia, transport: custom(provider) });
  };

  const fund = async () => {
    const main = await mainWallet();
    if (!main) return false;
    step("send", "Approve the one-time top-up in your wallet");
    await fundSessionWallet(main, sepoliaPublicClient);
    return true;
  };

  const openTable = useCallback((id: number) => {
    decryptFailures.current = 0;
    setResult(null);
    setGame(null);
    setNotebook({ moves: {}, records: [] });
    setGameId(id);
  }, []);

  const createSolo = () =>
    run("Could not open the table.", async () => {
      let client: WalletClient;
      if (fastMode) {
        if ((await getSessionBalanceWei(sepoliaPublicClient)) < MIN_PLAY_BALANCE_WEI && !(await fund())) return;
        client = getSessionWalletClient();
      } else {
        const main = await mainWallet();
        if (!main) return;
        client = main;
      }
      step("encrypt", "Starting encryption in your browser");
      const sdk = await getZamaSDK(sepoliaPublicClient, client);
      if (client.account) warmEncryption(sdk, GAME_ADDRESS, client.account.address);
      step("send", "Dealing two bots with secret personalities");
      const receipt = await send(
        client,
        { functionName: "createSoloGame", args: [roundSeconds] },
        sent("Waiting for Sepolia"),
      );
      openTable(await createdGameId(receipt));
    });

  const createTable = () =>
    run("Could not open the table.", async () => {
      const main = await mainWallet();
      if (!main) return;
      step("send", "Opening a table for three");
      const receipt = await send(
        main,
        { functionName: "createGame", args: [roundSeconds] },
        sent("Waiting for Sepolia"),
      );
      openTable(await createdGameId(receipt));
    });

  const join = (id: number) =>
    run("Could not join that table.", async () => {
      const main = await mainWallet();
      if (!main) return;
      step("send", `Taking a seat at table ${id}`);
      await send(
        main,
        { functionName: "joinGame", args: [BigInt(id)] },
        sent("Waiting for Sepolia"),
        SEAT_GAS.join,
      );
      if (id !== gameId) openTable(id);
      setGame(await readGame(id));
    });

  const revealWith = async (id: number, client: WalletClient) => {
    step("decrypt", "Decrypting the final reveal");
    const sdk = await getZamaSDK(sepoliaPublicClient, client);
    const proof = await decryptPublicHandles(sdk, [...(await readRevealHandles(id))]);
    step("send", "Verifying the reveal on chain");
    await send(
      client,
      { functionName: "finalize", args: [BigInt(id), proof.abiEncodedClearValues, proof.decryptionProof] },
      sent("Confirming the reveal"),
    );
    setGame(await readGame(id));
  };

  const finalize = () =>
    run("The reveal did not go through. Try again.", async () => {
      const client = myClient ?? (await mainWallet());
      if (client && gameId) await revealWith(gameId, client);
    });

  const seal = (move: Move) =>
    run("Your move was not sent.", async () => {
      if (!gameId || !game || !myClient?.account || !myAddress) return;
      const { left, right } = clampMove(move.left, move.right);
      playSeal();
      step("encrypt", "Encrypting your chips in this browser");
      const sdk = await getZamaSDK(sepoliaPublicClient, myClient);
      const enc = await encryptMove(sdk, left, right, GAME_ADDRESS, myAddress);

      step("send", "Sending the sealed move");
      await send(
        myClient,
        { functionName: "submitMove", args: [BigInt(gameId), enc.encLeft, enc.encRight, enc.inputProof] },
        sent("The contract is computing on ciphertext"),
        game.solo ? undefined : SEAT_GAS.move,
      );
      // Only a move that landed is written down. Decryption waits for this action to finish, so it will be there.
      const book = loadNotebook(gameId, myAddress);
      const next = { ...book, moves: { ...book.moves, [game.round + 1]: { left, right } } };
      saveNotebook(gameId, myAddress, next);
      setNotebook(next);
      setGame(await readGame(gameId));
    });

  const forceRound = () =>
    run("The round could not be forced yet.", async () => {
      if (!gameId || !myClient) return;
      step("send", "Closing the round");
      await send(myClient, { functionName: "forceResolve", args: [BigInt(gameId)] }, sent("Waiting for Sepolia"));
      setGame(await readGame(gameId));
    });

  // Poll the open table.
  useEffect(() => {
    if (!gameId) return;
    let live = true;
    const poll = async () => {
      try {
        const next = await readGame(gameId);
        if (live) setGame(next);
        if (next.phase === 4) {
          const final = await readResult(gameId, next.solo);
          if (live) setResult(final);
        }
      } catch {
        // transient RPC error: the next tick retries
      }
    };
    void poll();
    const timer = window.setInterval(poll, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [gameId]);

  useEffect(() => {
    if (gameId && myAddress) setNotebook(loadNotebook(gameId, myAddress));
  }, [gameId, myAddress]);

  // Whenever a round has settled that the notebook lacks, decrypt it. Works for every seat, not only the last to seal.
  const settled = game ? (game.phase >= 3 ? 5 : game.round) : 0;
  const missing = settled > 0 && mySeat >= 0 && !notebook.records.some((r) => r.round === settled);
  useEffect(() => {
    if (!missing || !gameId || !myAddress || !myClient || decrypting.current || progress) return;
    if (decryptFailures.current >= 3) return; // a declined signature must not prompt forever
    decrypting.current = true;
    step("decrypt", "Decrypting what reached you");
    void (async () => {
      try {
        const sdk = await getZamaSDK(sepoliaPublicClient, myClient);
        const handles = await readMyHandles(gameId, myAddress);
        const [total, left, right] = (await decryptUserHandles(sdk, [...handles], GAME_ADDRESS)).map(Number);
        const book = loadNotebook(gameId, myAddress);
        const record = { round: settled, mine: book.moves[settled] ?? null, from: { left, right }, total };
        const records = [...book.records.filter((r) => r.round !== settled), record].sort((a, b) => a.round - b.round);
        const next = { ...book, records };
        saveNotebook(gameId, myAddress, next);
        setNotebook(next);
        decryptFailures.current = 0;
        playReveal();
      } catch (error) {
        decryptFailures.current += 1;
        const hint = decryptFailures.current >= 3 ? "Reload the page to try again." : "Retrying.";
        onNotice(`${errorText(error, "Could not decrypt your tally.")} ${hint}`);
        await new Promise((resolve) => window.setTimeout(resolve, POLL_MS * 2));
      }
      decrypting.current = false;
      setProgress(null);
    })();
    // myClient is rebuilt every render in session mode; the other inputs decide when to run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, settled, gameId, myAddress, progress, game]);

  // A solo table turns its own cards over once, after the last tally is in.
  useEffect(() => {
    if (!game?.solo || game.phase !== 3 || missing || progress || !gameId || mySeat < 0) return;
    if (autoRevealed.current === gameId) return;
    autoRevealed.current = gameId;
    void finalize();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, missing, progress, gameId, mySeat]);

  const phase: Phase = !game ? "lobby" : (PHASES[game.phase] ?? "lobby");
  const sealedByMe = mySeat >= 0 && Boolean(game && game.submittedMask & (1 << mySeat));
  const view: TableView = {
    mode: "chain",
    phase: phase === "done" && !result ? "revealing" : phase === "choosing" && sealedByMe ? "waiting" : phase,
    round: Math.min(game?.round ?? 0, 4),
    mySeat,
    solo: game?.solo ?? false,
    joined: game?.joined ?? 0,
    sealed: [0, 1, 2].map((i) => Boolean(game && game.submittedMask & (1 << i))) as Triple<boolean>,
    ledger: notebook.records,
    result,
    deadline: game?.phase === 2 ? game.deadline : null,
    gameId,
    players: game?.players ?? [],
  };

  const table: TableController = {
    view,
    progress,
    seal,
    playAgain: () => void createSolo(),
    forceRound: () => void forceRound(),
    finalize: () => void finalize(),
    join: gameId ? () => void join(gameId) : undefined,
  };

  return {
    table,
    gameId,
    progress,
    address: isConnected ? address : undefined,
    fastMode,
    setFastMode,
    roundSeconds,
    setRoundSeconds,
    sessionAddress: session.address,
    sessionEth: balance === null ? null : Number(formatEther(balance)),
    connectWallet: () =>
      void run("Could not connect the wallet.", async () => {
        await mainWallet();
      }),
    disconnect: () => disconnect(),
    fund: () =>
      void run("The top-up failed.", async () => {
        if (await fund()) onNotice("Session wallet topped up.");
      }),
    withdraw: () =>
      void run("Withdrawal failed.", async () => {
        const target = address ?? (await mainWallet())?.account?.address;
        if (!target) return;
        step("send", "Returning leftover ETH to your wallet");
        const { hash, amountEth } = await withdrawSessionWallet(target, sepoliaPublicClient);
        onNotice(`Returned ${Number(amountEth).toFixed(5)} ETH to your wallet.`, hash);
      }),
    createSolo: () => void createSolo(),
    createTable: () => void createTable(),
    join: (id: number) => void join(id),
    openTable,
    closeTable: () => setGameId(null),
  };
}

export type Chain = ReturnType<typeof useChain>;
