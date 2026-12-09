export type PersonaId = 0 | 1 | 2;

export const PERSONA_META: Record<PersonaId, { name: string; badge: string; desc: string }> = {
  0: {
    name: "THE GENEROUS",
    badge: "The Generous",
    desc: "Splits the pot freely and tips whoever backed them last.",
  },
  1: {
    name: "THE GRUDGER",
    badge: "The Grudger",
    desc: "Pays back allies; cuts off anyone who stiffed them.",
  },
  2: {
    name: "THE SNAKE",
    badge: "The Snake",
    desc: "Smiles through four rounds, pockets everything in the fifth.",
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
  const noise = Math.floor(Math.random() * 2);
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
    const r5GivenBy1 = toRight[4 * 3 + 1];
    const r5GivenBy2 = toLeft[4 * 3 + 2];
    if (r5GivenBy1 === 0 && r5GivenBy2 === 0) {
      return `Both ${seatNames[1]} and ${seatNames[2]} kept everything in the fifth round.`;
    }
    const bestAlly = r5GivenBy1 >= r5GivenBy2 ? seatNames[1] : seatNames[2];
    const bestAmt = Math.max(r5GivenBy1, r5GivenBy2);
    return `${bestAlly} slipped you ${bestAmt} chips when the stakes tripled.`;
  }

  const youToA = [0, 1, 2, 3, 4].reduce((s, r) => s + toLeft[r * 3 + 0], 0);
  const youToB = [0, 1, 2, 3, 4].reduce((s, r) => s + toRight[r * 3 + 0], 0);
  const trustedSeat = youToA >= youToB ? 1 : 2;
  const trustedName = seatNames[trustedSeat];
  const trustedPersona = botPersonas[trustedSeat - 1];
  const r5Back = trustedSeat === 1 ? toRight[4 * 3 + 1] : toLeft[4 * 3 + 2];

  if (trustedPersona === 2 && r5Back === 0) {
    return `You trusted ${trustedName}. The Snake kept everything in round five.`;
  }
  if (trustedPersona === 1 && r5Back === 0) {
    return `You leaned toward ${trustedName}, who cut you off after receiving nothing.`;
  }
  const snakeIdx = botPersonas.findIndex((p) => p === 2);
  if (snakeIdx !== -1) {
    const snakeName = seatNames[snakeIdx + 1];
    return `${snakeName} played warm for four rounds, then pocketed all ten in the fifth.`;
  }
  return `You backed ${trustedName} with ${youToA >= youToB ? youToA : youToB} chips, and ${trustedName} returned ${r5Back} in round five.`;
}
