export const SEAT_COLORS = ["#E5B85B", "#34D399", "#FB7185"] as const;
export const SEAT_COLOR_NAMES = ["Gold", "Emerald", "Rose"] as const;

export function formatCountdown(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
}
