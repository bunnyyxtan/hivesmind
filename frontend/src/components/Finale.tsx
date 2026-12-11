// Every hand under the table, turned face up.
import { motion } from "motion/react";
import { useEffect } from "react";
import { HANDSHAKE, leftOf, rightOf } from "../../../shared/engine";
import { playReveal } from "../lib/sound";
import { neighbours, seatName, type Result, type TableView } from "../game/types";
import { PERSONAS, type SeatTone } from "./art";
import CountUp from "./reactbits/CountUp";
import DecryptedText from "./reactbits/DecryptedText";
import type { Guesses } from "./Notebook";

interface FinaleProps {
  view: TableView;
  result: Result;
  guesses: Guesses;
  onPlayAgain(): void;
  onLeave(): void;
}

export function Finale({ view, result, guesses, onPlayAgain, onLeave }: FinaleProps) {
  const { me, left, right } = neighbours(view);
  const tone = (seat: number): SeatTone => (seat === me ? "you" : seat === left ? "left" : "right");
  const order = [0, 1, 2].sort((a, b) => result.totals[b] - result.totals[a]);
  const won = (seat: number) => Boolean(result.winnersMask & (1 << seat));
  const winners = order.filter(won);
  const seated = view.mySeat >= 0;
  const iWon = seated && won(me);
  const headline = iWon
    ? winners.length > 1
      ? "You share the table"
      : "You take the table"
    : `${winners.map((s) => seatName(view, s)).join(" and ")} ${winners.length > 1 ? "take" : "takes"} the table`;

  const persona = (seat: number) => (result.personas && seat > 0 ? result.personas[seat - 1] : null);
  const bots = [left, right].filter((s) => persona(s) !== null);
  const read = bots.filter((s) => guesses[s] === persona(s)).length;
  const guessed = bots.filter((s) => guesses[s] !== undefined).length;

  const score = seated ? `I scored ${result.totals[me]} in` : "Watch a game of";
  const shareText =
    `${score} Under the Table by Hivesmind: a betrayal game where every move stays encrypted on @zama. ${iWon ? "I took the table." : ""}`.trim();
  const share = `https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(window.location.origin)}`;

  useEffect(() => {
    playReveal();
  }, []);

  return (
    <section className="finale" aria-labelledby="finale-title">
      <h1 id="finale-title">{headline}</h1>
      {guessed > 0 && (
        <p className="finale-read">
          You read {read} of {bots.length} bots correctly.
        </p>
      )}

      <ol className="standings">
        {order.map((seat, place) => {
          const id = persona(seat);
          return (
            <li key={seat} className={`tone-${tone(seat)} ${won(seat) ? "is-winner" : ""}`}>
              <span className="standings-place">{place + 1}</span>
              <span className="standings-name">
                {seatName(view, seat)}
                {id !== null && (
                  <small>
                    <DecryptedText
                      text={PERSONAS[id].name}
                      animateOn="view"
                      sequential
                      speed={55}
                      characters="0123456789abcdef"
                      encryptedClassName="is-cipher"
                    />
                  </small>
                )}
              </span>
              <strong>
                <CountUp to={result.totals[seat]} duration={1.2} delay={0.2} />
              </strong>
            </li>
          );
        })}
      </ol>

      <div className="replay">
        <h2>Every hand, face up</h2>
        <table>
          <thead>
            <tr>
              <th scope="col">Round</th>
              {[me, left, right].map((seat) => (
                <th key={seat} scope="col" className={`tone-${tone(seat)}`}>
                  {seatName(view, seat)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.moves.map((moves, r) => (
              <motion.tr
                key={r}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.6 + r * 0.15 }}
              >
                <th scope="row">
                  {r + 1}
                  <small>×{HANDSHAKE[r]}</small>
                </th>
                {[me, left, right].map((seat) => (
                  <td key={seat}>
                    {[leftOf(seat), rightOf(seat)].map((other, i) => {
                      const gave = i === 0 ? moves[seat].left : moves[seat].right;
                      const back = i === 0 ? moves[other].right : moves[other].left;
                      return (
                        <span key={other} className={Math.min(gave, back) > 0 ? "gift is-shake" : "gift"}>
                          {gave} <em className={`tone-${tone(other)}`}>{seatName(view, other)}</em>
                        </span>
                      );
                    })}
                  </td>
                ))}
              </motion.tr>
            ))}
          </tbody>
        </table>
        <p className="notebook-key">Highlighted gifts were returned and paid a handshake.</p>
      </div>

      <div className="finale-actions">
        <button type="button" className="btn btn-primary" onClick={onPlayAgain}>
          Deal again
        </button>
        <a className="btn" href={share} target="_blank" rel="noreferrer">
          Share on X
        </a>
        <button type="button" className="btn btn-quiet" onClick={onLeave}>
          Leave table
        </button>
      </div>
    </section>
  );
}
