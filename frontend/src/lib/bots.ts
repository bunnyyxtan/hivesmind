export type PersonaId = 0 | 1 | 2;

export const PERSONA_META: Record<PersonaId, { name: string; badge: string; desc: string }> = {
  0: {
    name: "Generous",
    badge: "Generous",
    desc: "Shares freely with both neighbours and tips extra to whoever backed them last round.",
  },
  1: {
    name: "Grudger",
    badge: "Grudger",
    desc: "Rewards allies who send chips, but immediately cuts off anyone who sends 0.",
  },
  2: {
    name: "Snake",
    badge: "Snake",
    desc: "Plays warm and generous in Rounds 1–4 to bait trust, then keeps all 10 chips in Round 5.",
  },
};

export function randomPersona(): PersonaId {
  return Math.floor(Math.random() * 3) as PersonaId;
}

export function computePracticeBotMove(
  persona: PersonaId,
  round: number,
  lastFromLeft: number,
  lastFromRight: number,
): { toLeft: number; toRight: number } {
  const noise = Math.floor(Math.random() * 2); // 0 or 1
  if (round === 0) {
    if (persona === 0) return { toLeft: 4 + noise, toRight: 4 };
    if (persona === 1) return { toLeft: 3 + noise, toRight: 3 };
    return { toLeft: 5, toRight: 4 };
  }

  const leftHigher = lastFromLeft > lastFromRight;
  const rightHigher = lastFromRight > lastFromLeft;

  if (persona === 0) {
    const toLeft = leftHigher ? 5 + noise : rightHigher ? 3 : 4 + noise;
    const toRight = rightHigher ? 5 + noise : leftHigher ? 3 : 4;
    return { toLeft, toRight };
  }

  if (persona === 1) {
    const toLeft = lastFromLeft > 0 ? (leftHigher ? 4 + noise : 3) : 0;
    const toRight = lastFromRight > 0 ? (rightHigher ? 4 + noise : 3) : 0;
    return { toLeft, toRight };
  }

  // Snake: betrays in Round 5 (round === 4)
  if (round === 4) return { toLeft: 0, toRight: 0 };
  const toLeft = leftHigher ? 5 + noise : 4;
  const toRight = rightHigher ? 5 + noise : 4;
  return { toLeft, toRight };
}

export function buildResultsStory(
  toLeft: number[],
  toRight: number[],
  botPersonas: [number, number] | undefined,
  solo: boolean,
  seatNames: [string, string, string],
): string {
  if (!solo || !botPersonas) {
    // Multiplayer story: highlight biggest Round 5 swing or betrayal
    const r5GivenBy1 = toRight[4 * 3 + 1]; // seat 1 -> seat 0
    const r5GivenBy2 = toLeft[4 * 3 + 2]; // seat 2 -> seat 0
    if (r5GivenBy1 === 0 && r5GivenBy2 === 0) {
      return `Both ${seatNames[1]} and ${seatNames[2]} kept their chips in Round 5's 3x twist.`;
    }
    const bestAlly = r5GivenBy1 >= r5GivenBy2 ? seatNames[1] : seatNames[2];
    const bestAmt = Math.max(r5GivenBy1, r5GivenBy2);
    return `${bestAlly} backed you with ${bestAmt} chips in the 3x Round 5 finale.`;
  }

  // Solo story: check if a Snake betrayed in R5, or who you trusted most
  const youToA = [0, 1, 2, 3, 4].reduce((s, r) => s + toLeft[r * 3 + 0], 0);
  const youToB = [0, 1, 2, 3, 4].reduce((s, r) => s + toRight[r * 3 + 0], 0);
  const trustedSeat = youToA >= youToB ? 1 : 2;
  const trustedName = seatNames[trustedSeat];
  const trustedPersona = botPersonas[trustedSeat - 1];
  const r5Back = trustedSeat === 1 ? toRight[4 * 3 + 1] : toLeft[4 * 3 + 2];

  if (trustedPersona === 2 && r5Back === 0) {
    return `You trusted ${trustedName}. It was a Snake and betrayed you in Round 5 (0 chips).`;
  }
  if (trustedPersona === 1 && r5Back === 0) {
    return `You leaned toward ${trustedName}, a Grudger who cut you off after getting 0 earlier.`;
  }
  const snakeIdx = botPersonas.findIndex((p) => p === 2);
  if (snakeIdx !== -1) {
    const snakeName = seatNames[snakeIdx + 1];
    return `${snakeName} was a Snake in disguise—smiling through Rounds 1–4, then keeping all 10 chips in Round 5.`;
  }
  return `You backed ${trustedName} (${youToA >= youToB ? youToA : youToB} chips total), and ${trustedName} returned ${r5Back} chips in Round 5.`;
}
