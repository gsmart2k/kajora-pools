// One ticket per share. It works for any item, and fills in as people buy.

export const LOOKS = ["red", "mango", "white", "green"] as const;
export type Look = (typeof LOOKS)[number];

/** Each pool keeps the same signboard colour everywhere, whatever is being sold. */
export const lookOf = (poolId: number): Look => LOOKS[poolId % LOOKS.length];

export interface Holding {
  shares: number;
  /** Shown on the ticket when there's room. Empty for someone we can't name. */
  name: string;
  mine: boolean;
}

/** Keeps the tickets chunky: one row up to 5, then two, three and more. */
function columnsFor(shares: number): number {
  if (shares <= 5) return shares;
  if (shares <= 12) return Math.ceil(shares / 2);
  if (shares <= 24) return Math.ceil(shares / 3);
  return 10;
}

interface Props {
  shares: number;
  holdings: Holding[];
  label: string;
  /** Names need big tickets, so the market's small version leaves them off. */
  named?: boolean;
}

export function Shares({ shares, holdings, label, named = false }: Props) {
  const columns = columnsFor(shares);
  const tickets = holdings.flatMap((holding) => Array<Holding>(holding.shares).fill(holding));
  const showNames = named && columns <= 6;
  return (
    <div
      role="img"
      aria-label={label}
      className={`shares ${named ? "big" : ""}`}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: shares }, (_, i) => {
        const holding = tickets[i];
        return (
          <span key={i} className={`share ${holding ? (holding.mine ? "mine" : "taken") : ""}`}>
            {showNames && holding?.name}
          </span>
        );
      })}
    </div>
  );
}
