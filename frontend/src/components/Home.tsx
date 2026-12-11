// The first screen: what the game is, shown on the table it is played on.
import { TableDiagram } from "./TableDiagram";

const SAMPLE = { left: 6, right: 2 };

interface HomeProps {
  onLearn(): void;
  onPractice(): void;
  onChain(): void;
}

export function Home({ onLearn, onPractice, onChain }: HomeProps) {
  return (
    <div className="home">
      <section className="hero">
        <div className="hero-copy">
          <h1>
            Hivesmind <span>Under the Table</span>
          </h1>
          <p>
            Three minds, one table, no peeking. Three players, ten chips each, five rounds. Pass chips in secret. A
            handshake pays only if both of you reach, and nobody can see the other hand.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-primary" onClick={onLearn}>
              Learn to play
            </button>
            <button type="button" className="btn" onClick={onPractice}>
              Practice game
            </button>
            <button type="button" className="btn" onClick={onChain}>
              Play encrypted on Sepolia
            </button>
          </div>
        </div>

        <TableDiagram
          left={{ name: "Vesper", sealed: true }}
          right={{ name: "Marlow", sealed: false }}
          youSealed={false}
          move={SAMPLE}
        >
          <strong>×4</strong>
          <span>handshake in the last round</span>
        </TableDiagram>
      </section>

      <section className="how" aria-labelledby="how-title">
        <h2 id="how-title">How a round works</h2>
        <ol>
          <li>
            <h3>Split ten chips</h3>
            <p>Send some left, some right, keep the rest. Every chip you keep or receive is a point.</p>
          </li>
          <li>
            <h3>Hope they reach back</h3>
            <p>
              Matched gifts pay both partners again, 2 to 4 points a chip. An unmatched gift just makes the other player
              richer.
            </p>
          </li>
          <li>
            <h3>Read the table</h3>
            <p>You only learn what reached you. Work out who the others are, then decide when to stop being loyal.</p>
          </li>
        </ol>
      </section>

      <section className="why" aria-labelledby="why-title">
        <h2 id="why-title">Why this needs encryption</h2>
        <p>
          On a public chain every gift and score is visible, so betrayal is seen coming. Here moves are encrypted in
          your browser, the contract scores them without ever decrypting, and the bots decide on ciphertext too. Each
          player can read only their own tally until the last round, when the whole game is revealed with a proof the
          contract checks.
        </p>
      </section>
    </div>
  );
}
