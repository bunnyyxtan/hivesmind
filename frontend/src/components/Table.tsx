// One table: masked guests above, your hands below. Practice and on-chain both render through this.
import { useEffect, useState } from "react";
import { HANDSHAKE, ROUNDS, type Move, type PersonaId } from "../../../shared/engine";
import { neighbours, seatName, settlement, type TableController } from "../game/types";
import { Redacted } from "./art";
import CountUp from "./reactbits/CountUp";
import { Finale } from "./Finale";
import { Hands } from "./Hands";
import { Notebook, type Guesses } from "./Notebook";
import { RoundMoment } from "./RoundMoment";
import { TableDiagram } from "./TableDiagram";

const STEPS = [
  ["encrypt", "Encrypt"],
  ["send", "Send"],
  ["confirm", "Compute"],
  ["decrypt", "Decrypt"],
] as const;

const START: Move = { left: 3, right: 3 };

/** One tip per round of the guided game, indexed by rounds already settled. */
const TIPS = [
  "Use the − and + buttons to split your chips. You don't know these two yet, so try 3 each, then press Seal and pass.",
  "Did one send you only 1? That's a Loyalist: it moves to whoever gives it most. Give it 5 and the other 4. If neither did, stay at 3 each.",
  "Hold the same split: switching every round loses a Loyalist. Then tick who you think they are.",
  "Handshakes pay 3 a chip now. Keep holding your split.",
  "Last round. A bot that opened with 3 or more keeps everything now, so give it nothing.",
];

interface TableProps {
  table: TableController;
  onLeave(): void;
  coach?: boolean;
  onDismissCoach?(): void;
}

export function Table({ table, onLeave, coach, onDismissCoach }: TableProps) {
  const { view, progress } = table;
  const { me, left, right } = neighbours(view);
  const [move, setMove] = useState<Move>(START);
  const [guesses, setGuesses] = useState<Guesses>({});
  const [seen, setSeen] = useState(0);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const latest = view.ledger.at(-1);
  const showMoment = latest !== undefined && latest.round > seen;
  const seated = view.mySeat >= 0;

  useEffect(() => {
    if (view.deadline === null) return;
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [view.deadline]);

  // A new deal wipes the notes.
  useEffect(() => {
    if (view.ledger.length === 0) {
      setSeen(0);
      setGuesses({});
      setMove(START);
    }
  }, [view.ledger.length, view.gameId]);

  const secondsLeft = view.deadline === null ? null : Math.max(0, view.deadline - now);
  const clock =
    secondsLeft === null ? null : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;

  if (view.phase === "done" && view.result && !showMoment) {
    return (
      <Finale
        view={view}
        result={view.result}
        guesses={guesses}
        onPlayAgain={() => {
          setSeen(0);
          setGuesses({});
          table.playAgain();
        }}
        onLeave={onLeave}
      />
    );
  }

  const status = () => {
    if (progress) return null;
    if (view.phase === "closed") return "This table does not exist or was cancelled";
    if (view.phase === "lobby")
      return view.gameId && view.joined ? `Table ${view.gameId}: ${3 - view.joined} seats open` : "Setting the table";
    if (view.phase === "revealing") return "Five rounds done. Turn the cards over.";
    if (view.phase === "waiting") return view.solo ? "The others are deciding" : "Sealed. Waiting for the others.";
    if (view.phase === "choosing") return seated ? "Choose where your chips go" : "You are watching this table";
    return "";
  };

  const inviteLink = `${window.location.origin}/?table=${view.gameId}`;
  const stepIndex = STEPS.findIndex(([id]) => id === progress?.step);

  return (
    <div className="table-screen">
      <section className="stage">
        <ol className="rounds" aria-label="Rounds and handshake bonus">
          {Array.from({ length: ROUNDS }, (_, r) => (
            <li
              key={r}
              className={r === view.round ? "is-now" : r < view.round ? "is-done" : ""}
              aria-current={r === view.round ? "step" : undefined}
            >
              Round {r + 1}
              <span>handshake ×{HANDSHAKE[r]}</span>
            </li>
          ))}
        </ol>

        {coach && view.phase !== "done" && (
          <div className="coach" role="status">
            <p>{TIPS[view.ledger.length]}</p>
            <button type="button" className="btn btn-quiet" onClick={onDismissCoach}>
              Hide tips
            </button>
          </div>
        )}

        <p className="status" aria-live="polite">
          {status()}
        </p>

        <TableDiagram
          left={{ name: seatName(view, left), sealed: view.sealed[left] }}
          right={{ name: seatName(view, right), sealed: view.sealed[right] }}
          youSealed={view.sealed[me]}
          move={seated && view.phase === "choosing" ? move : null}
        >
          <strong>×{HANDSHAKE[view.round]}</strong>
          <span>handshake this round</span>
        </TableDiagram>

        <div className="table-notes">
          {view.mode === "practice" && !coach && (
            <p className="note">Practice table: same rules as on chain, nothing is sent</p>
          )}
          {clock && !view.solo && (
            <p className="note">{secondsLeft === 0 ? "Time is up" : `${clock} left in this round`}</p>
          )}

          {progress && (
            <div className="progress" role="status">
              <ol>
                {STEPS.map(([id, label], i) => (
                  <li key={id} className={i === stepIndex ? "is-now" : ""}>
                    {label}
                  </li>
                ))}
              </ol>
              <p>{progress.label}</p>
              {progress.hash && (
                <a href={`https://sepolia.etherscan.io/tx/${progress.hash}`} target="_blank" rel="noreferrer">
                  View the transaction
                </a>
              )}
            </div>
          )}

          <div className="table-actions">
            {view.phase === "lobby" && view.gameId !== null && (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void navigator.clipboard?.writeText(inviteLink).then(() => setCopied(true))}
                >
                  {copied ? "Link copied" : "Copy invite link"}
                </button>
                {!seated && table.join && (
                  <button type="button" className="btn btn-primary" onClick={table.join} disabled={Boolean(progress)}>
                    Take a seat
                  </button>
                )}
              </>
            )}
            {view.phase === "revealing" && table.finalize && !progress && (
              <button type="button" className="btn btn-primary" onClick={table.finalize}>
                Reveal every hand
              </button>
            )}
            {secondsLeft === 0 && table.forceRound && !view.solo && !progress && (
              <button type="button" className="btn" onClick={table.forceRound}>
                Close the round (absent seats give 5 and 5)
              </button>
            )}
          </div>
        </div>

        <div className="below">
          <dl className="scores">
            <div>
              <dt>{seatName(view, left)}</dt>
              <dd>
                <Redacted label="Encrypted until the reveal" />
              </dd>
            </div>
            <div>
              <dt>Your score</dt>
              <dd>
                <CountUp to={latest?.total ?? 0} duration={0.8} />
              </dd>
            </div>
            <div>
              <dt>{seatName(view, right)}</dt>
              <dd>
                <Redacted label="Encrypted until the reveal" />
              </dd>
            </div>
          </dl>
          {seated && view.phase === "choosing" && (
            <Hands
              move={move}
              onChange={setMove}
              onSeal={() => table.seal(move)}
              round={view.round}
              leftName={seatName(view, left)}
              rightName={seatName(view, right)}
              disabled={Boolean(progress) || showMoment}
            />
          )}
        </div>
      </section>

      <Notebook
        view={view}
        guesses={guesses}
        onGuess={(seat: number, id: PersonaId) => setGuesses((g) => ({ ...g, [seat]: id }))}
      />

      {showMoment && (
        <RoundMoment
          record={latest}
          parts={settlement(view.ledger, latest)}
          leftName={seatName(view, left)}
          rightName={seatName(view, right)}
          onClose={() => setSeen(latest.round)}
        />
      )}
    </div>
  );
}
