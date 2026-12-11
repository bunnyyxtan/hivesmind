// "How to play": four short steps with a worked example, then a guided first game.
import { useState, type ReactNode } from "react";
import type { Move } from "../../../shared/engine";
import { Chips, Redacted } from "./art";
import { TableDiagram } from "./TableDiagram";

interface TutorialProps {
  onStart(): void;
}

function Scene({ move, caption }: { move: Move; caption: string }) {
  return (
    <TableDiagram
      left={{ name: "Vesper", sealed: false }}
      right={{ name: "Marlow", sealed: false }}
      youSealed={false}
      move={move}
    >
      <span>{caption}</span>
    </TableDiagram>
  );
}

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: "Split ten chips",
    body: (
      <>
        <Scene move={{ left: 3, right: 2 }} caption="you keep 5" />
        <p>
          You sit with two others. Every round you get ten chips: send some to the left, some to the right, and keep the
          rest. A chip you keep is 1 point. A chip someone sends you is 1 point.
        </p>
      </>
    ),
  },
  {
    title: "A handshake pays you both",
    body: (
      <>
        <div className="example">
          <p>
            <strong>You send Vesper 4</strong>
            <Chips count={4} tone="you" />
          </p>
          <p>
            <strong>Vesper sends you 3</strong>
            <Chips count={3} tone="left" />
          </p>
          <p className="example-result">3 chips match. Round 1 pays 2 a chip, so you both get 6 extra points.</p>
        </div>
        <p>
          Only the smaller gift counts. If they send nothing, your 4 chips just make them richer. The bonus grows to 3
          and then 4 in the later rounds.
        </p>
      </>
    ),
  },
  {
    title: "Nobody sees your hand",
    body: (
      <>
        <p className="example-hidden">
          Vesper's score <Redacted label="Hidden" />
        </p>
        <p>
          You decide at the same time as the others. Afterwards you learn only what reached you. Scores stay hidden until
          the end, even on the blockchain, because your move is encrypted before it leaves your browser.
        </p>
      </>
    ),
  },
  {
    title: "Win the table",
    body: (
      <>
        <p>
          After five rounds every hand is turned face up and the highest score wins. Vesper and Marlow are bots, each
          with a secret personality. Watch what they send you, work out who they are, and decide when to stop being
          generous.
        </p>
        <details>
          <summary>All the rules</summary>
          <ul className="rules">
            <li>Handshake bonus by round: 2, 2, 3, 3, 4 points per matched chip, paid to both.</li>
            <li>You can never send more than ten chips in total.</li>
            <li>At a human table, a player who misses the clock gives 5 left and 5 right.</li>
            <li>The final reveal is verified by the contract.</li>
          </ul>
        </details>
      </>
    ),
  },
];

export function Tutorial({ onStart }: TutorialProps) {
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;

  return (
    <div className="tutorial">
      <p className="note">
        Step {step + 1} of {STEPS.length}
      </p>
      <h3 aria-live="polite">{STEPS[step].title}</h3>
      {STEPS[step].body}
      <div className="tutorial-actions">
        <button type="button" className="btn btn-quiet" onClick={() => setStep(step - 1)} disabled={step === 0}>
          Back
        </button>
        {!last && (
          <button type="button" className="btn btn-quiet" onClick={onStart}>
            Skip
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={last ? onStart : () => setStep(step + 1)}>
          {last ? "Play a guided game" : "Next"}
        </button>
      </div>
    </div>
  );
}
