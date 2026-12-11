// What happened under the table this round, and why you scored what you did.
import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { HANDSHAKE, ROUNDS } from "../../../shared/engine";
import { playHandshake } from "../lib/sound";
import type { RoundRecord, Settlement } from "../game/types";
import { Chips, type SeatTone } from "./art";

interface RoundMomentProps {
  record: RoundRecord;
  parts: Settlement | null;
  leftName: string;
  rightName: string;
  onClose(): void;
}

export function RoundMoment({ record, parts, leftName, rightName, onClose }: RoundMomentProps) {
  const next = useRef<HTMLButtonElement>(null);
  const rate = HANDSHAKE[record.round - 1];

  useEffect(() => {
    next.current?.focus();
    if (parts && parts.bonus > 0) playHandshake();
  }, [parts]);

  const exchange = (tone: SeatTone, name: string, gave: number | null, got: number, matched: number) => (
    <div className={`exchange tone-${tone}`}>
      <h3>{name}</h3>
      <motion.div className="stream" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 }}>
        <span>Sent you {got}</span>
        <Chips count={got} tone={tone} />
      </motion.div>
      <motion.div className="stream" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}>
        <span>{gave === null ? "Your gift is not on this device" : `You sent ${gave}`}</span>
        {gave !== null && <Chips count={gave} tone={tone} />}
      </motion.div>
      {gave !== null && (
        <motion.p
          className={matched > 0 ? "verdict is-shake" : "verdict"}
          initial={{ opacity: 0, scale: 1.2 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.6, duration: 0.18, ease: "easeOut" }}
        >
          {matched > 0 ? `Handshake on ${matched}: +${matched * rate}` : "No handshake"}
        </motion.p>
      )}
    </div>
  );

  return (
    <div className="moment" role="dialog" aria-modal="true" aria-labelledby="moment-title">
      <motion.div className="moment-card" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        <h2 id="moment-title">Round {record.round} settled</h2>
        <div className="exchanges">
          {exchange("left", leftName, record.mine?.left ?? null, record.from.left, parts?.shakeLeft ?? 0)}
          {exchange("right", rightName, record.mine?.right ?? null, record.from.right, parts?.shakeRight ?? 0)}
        </div>
        <motion.div className="tally" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.8 }}>
          {parts && (
            <dl>
              <div>
                <dt>Kept</dt>
                <dd>{parts.kept}</dd>
              </div>
              <div>
                <dt>Received</dt>
                <dd>{parts.received}</dd>
              </div>
              <div>
                <dt>Handshakes</dt>
                <dd>{parts.bonus}</dd>
              </div>
              <div className="tally-sum">
                <dt>This round</dt>
                <dd>+{parts.gain}</dd>
              </div>
            </dl>
          )}
          <p>
            Your total is <strong>{record.total}</strong>. Only you can read it.
          </p>
        </motion.div>
        <button ref={next} type="button" className="btn btn-primary" onClick={onClose}>
          {record.round === ROUNDS ? "To the reveal" : "Next round"}
        </button>
      </motion.div>
    </div>
  );
}
