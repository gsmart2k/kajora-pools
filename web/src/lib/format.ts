const UNIT = 10_000_000n;

/** Token units to "$25" or "$17.50". */
export function money(units: string | bigint): string {
  const cents = (BigInt(units) * 100n) / UNIT;
  const rest = cents % 100n;
  return `$${(cents / 100n).toLocaleString("en-US")}${rest ? `.${rest.toString().padStart(2, "0")}` : ""}`;
}

/** "25" or "17.50" to token units, or null if it isn't a sensible price. */
export function toUnits(input: string): bigint | null {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const units = BigInt(match[1]) * UNIT + BigInt((match[2] ?? "").padEnd(2, "0")) * (UNIT / 100n);
  return units > 0n ? units : null;
}

const DAY = 86_400;

/** "Thu, 6pm" within a week, "in 3 hours" within a day. */
export function when(unix: number, now: number): string {
  const left = unix - now;
  if (left <= 0) return "now";
  if (left < 3600) return `in ${Math.max(1, Math.round(left / 60))} min`;
  if (left < DAY) return `in ${Math.round(left / 3600)} hours`;
  const date = new Date(unix * 1000);
  const time = date.toLocaleTimeString("en-US", { hour: "numeric" }).replace(/\s/g, "").toLowerCase();
  const day =
    left < 7 * DAY
      ? date.toLocaleDateString("en-US", { weekday: "short" })
      : date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${day}, ${time}`;
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** "Half a cow, Mile 12 market" -> ["Half a cow", "Mile 12 market"] */
export function splitTitle(title: string): [string, string] {
  const comma = title.indexOf(",");
  return comma < 0 ? [title, ""] : [title.slice(0, comma).trim(), title.slice(comma + 1).trim()];
}
