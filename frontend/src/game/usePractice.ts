import { useCallback, useEffect, useRef, useState } from "react";
import { botMove, resolveRound, ROUNDS, type Move, type PersonaId, type Triple } from "../../../shared/engine";
import type { RoundRecord, TableController, TableView } from "./types";

const NO_MOVE: Move = { left: 0, right: 0 };
const THINK_MS = 900;

interface State {
  personas: [PersonaId, PersonaId];
  round: number;
  totals: Triple<number>;
  inflows: Triple<Move>;
  moves: Triple<Move>[];
  ledger: RoundRecord[];
}

const randomInt = (n: number) => Math.floor(Math.random() * n);

const fresh = (): State => ({
  personas: [randomInt(3) as PersonaId, randomInt(3) as PersonaId],
  round: 0,
  totals: [0, 0, 0],
  inflows: [NO_MOVE, NO_MOVE, NO_MOVE],
  moves: [],
  ledger: [],
});

function play(state: State, mine: Move): State {
  const { personas, round, totals, inflows } = state;
  const moves: Triple<Move> = [
    mine,
    botMove(personas[0], 1, round, inflows[1], totals, randomInt(2)),
    botMove(personas[1], 2, round, inflows[2], totals, randomInt(2)),
  ];
  const outcome = resolveRound(moves, round);
  const nextTotals: Triple<number> = [
    totals[0] + outcome.gains[0],
    totals[1] + outcome.gains[1],
    totals[2] + outcome.gains[2],
  ];
  return {
    personas,
    round: round + 1,
    totals: nextTotals,
    inflows: outcome.inflows,
    moves: [...state.moves, moves],
    ledger: [...state.ledger, { round: round + 1, mine, from: outcome.inflows[0], total: nextTotals[0] }],
  };
}

/** The solo table, played entirely in the browser with the same rules as the contract. */
export function usePractice(): TableController {
  const [state, setState] = useState(fresh);
  const [sealed, setSealed] = useState(false);
  const timer = useRef<number>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const seal = useCallback(
    (move: Move) => {
      if (sealed || state.round >= ROUNDS) return;
      setSealed(true);
      timer.current = window.setTimeout(() => {
        setState((s) => play(s, move));
        setSealed(false);
      }, THINK_MS);
    },
    [sealed, state.round],
  );

  const playAgain = useCallback(() => {
    window.clearTimeout(timer.current);
    setSealed(false);
    setState(fresh());
  }, []);

  const done = state.round >= ROUNDS;
  const best = Math.max(...state.totals);
  const view: TableView = {
    mode: "practice",
    phase: done ? "done" : sealed ? "waiting" : "choosing",
    round: Math.min(state.round, ROUNDS - 1),
    mySeat: 0,
    solo: true,
    joined: 3,
    sealed: [sealed, sealed, sealed],
    ledger: state.ledger,
    result: done
      ? {
          totals: state.totals,
          moves: state.moves,
          personas: state.personas,
          winnersMask: state.totals.reduce((mask, t, i) => (t === best ? mask | (1 << i) : mask), 0),
        }
      : null,
    deadline: null,
    gameId: null,
    players: [],
  };

  return { view, progress: null, seal, playAgain };
}
