// Your private record of the game and your read on the two bots.
import { HANDSHAKE, type PersonaId } from "../../../shared/engine";
import { seatName, settlement, neighbours, type TableView } from "../game/types";
import { PERSONAS } from "./art";

export type Guesses = Record<number, PersonaId | undefined>;

interface NotebookProps {
  view: TableView;
  guesses: Guesses;
  onGuess(seat: number, persona: PersonaId): void;
}

export function Notebook({ view, guesses, onGuess }: NotebookProps) {
  const { left, right } = neighbours(view);
  const ids = Object.keys(PERSONAS).map(Number) as PersonaId[];

  return (
    <aside className="notebook" aria-label="Your private notebook">
      <h2>Your notebook</h2>
      {view.ledger.length === 0 ? (
        <p className="notebook-empty">Nothing yet. What the others send you is written here.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Round</th>
              <th scope="col" className="tone-left">
                {seatName(view, left)}
              </th>
              <th scope="col" className="tone-right">
                {seatName(view, right)}
              </th>
              <th scope="col">Score</th>
            </tr>
          </thead>
          <tbody>
            {view.ledger.map((record) => {
              const parts = settlement(view.ledger, record);
              return (
                <tr key={record.round}>
                  <th scope="row">{record.round}</th>
                  <td className={parts?.shakeLeft ? "is-shake" : ""}>
                    {record.mine?.left ?? "?"} / {record.from.left}
                  </td>
                  <td className={parts?.shakeRight ? "is-shake" : ""}>
                    {record.mine?.right ?? "?"} / {record.from.right}
                  </td>
                  <td>{record.total}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {view.ledger.length > 0 && <p className="notebook-key">Each pair reads: you sent / you got.</p>}

      {view.solo && (
        <>
          <h2>Who are they?</h2>
          {[left, right].map((seat) => (
            <fieldset key={seat} className="guess">
              <legend>{seatName(view, seat)} is</legend>
              {ids.map((id) => (
                <label key={id}>
                  <input type="radio" name={`guess-${seat}`} checked={guesses[seat] === id} onChange={() => onGuess(seat, id)} />
                  <span>{PERSONAS[id].name.replace("The ", "")}</span>
                </label>
              ))}
            </fieldset>
          ))}
          <dl className="field-guide">
            {ids.map((id) => (
              <div key={id}>
                <dt>{PERSONAS[id].name}</dt>
                <dd>{PERSONAS[id].tell}</dd>
              </div>
            ))}
          </dl>
          <p className="notebook-key">Two bots can share a personality.</p>
        </>
      )}
      <p className="notebook-key">Handshake bonus by round: {HANDSHAKE.join(", ")}.</p>
    </aside>
  );
}
