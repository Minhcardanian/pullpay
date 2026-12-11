export const ADA = 1_000_000n;

export function ada(lovelace: bigint): string {
  const whole = lovelace / ADA;
  const frac = (lovelace % ADA).toString().padStart(6, "0").replace(/0+$/, "");
  return `₳ ${whole}${frac ? `.${frac}` : ""}`;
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

export const date = (ms: number) => new Date(ms).toLocaleString();

export const short = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-6)}`;
