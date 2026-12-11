export const ADA = 1_000_000n;

export function ada(lovelace: bigint): string {
  const sign = lovelace < 0n ? "-" : "";
  const abs = lovelace < 0n ? -lovelace : lovelace;
  const whole = (abs / ADA).toLocaleString("en-US");
  const frac = (abs % ADA).toString().padStart(6, "0").replace(/0+$/, "").slice(0, 2);
  return `${sign}₳ ${whole}${frac ? `.${frac}` : ""}`;
}

/** `toLovelace`, or 0n for input that is not a positive amount. */
export function parseLovelace(adaText: string): bigint {
  const value = Number(adaText);
  return Number.isFinite(value) && value > 0 ? BigInt(Math.round(value * 1e6)) : 0n;
}

export function toLovelace(adaText: string): bigint {
  const value = Number(adaText);
  if (!Number.isFinite(value) || value <= 0) throw new Error("Enter a positive ADA amount");
  return BigInt(Math.round(value * 1e6));
}

const UNITS: [number, string][] = [
  [86_400_000, "day"],
  [3_600_000, "hour"],
  [60_000, "minute"],
  [1000, "second"],
];

export function duration(ms: number): string {
  if (ms === 0) return "none";
  for (const [size, name] of UNITS) {
    if (ms % size === 0) {
      const n = ms / size;
      return `${n} ${name}${n === 1 ? "" : "s"}`;
    }
  }
  return `${ms} ms`;
}

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const date = (ms: number) => DATE.format(new Date(ms));

export const short = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-6)}`;
