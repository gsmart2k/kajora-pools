import { phaseOf } from "../../../shared/pools.mjs";
import { useApp } from "../lib/app-state";
import { money, plural, splitTitle } from "../lib/format";
import type { Member, Pool } from "../lib/types";
import { Logo } from "../ui/Logo";
import { AccountBar } from "../ui/parts";
import { Shares, lookOf } from "../ui/Shares";

const UNSETTLED = new Set<Member["state"]>(["locked", "disputed"]);
const STATUS: Record<string, string> = {
  failed: "Didn't fill",
  filled: "Full, seller is getting it",
  defaulted: "Seller missed the deadline",
  ready: "Ready to collect",
  closing: "Pickup is over",
  cancelled: "Called off",
};

export function Market() {
  const { pools, me, now, stocking } = useApp();
  const involved = (pool: Pool) =>
    me !== null &&
    (pool.seller === me.address ||
      pool.arbiter === me.address ||
      pool.members.some((member) => member.buyer === me.address && UNSETTLED.has(member.state)));
  const isOpen = (pool: Pool) => phaseOf(pool, now) === "open";

  const board = pools?.filter((pool) => isOpen(pool) || involved(pool)) ?? [];
  // Yours first, then what's on sale. Demo pools lead, so a newcomer has one that can be finished alone.
  const rank = (pool: Pool) => (involved(pool) ? 4 : 0) + (isOpen(pool) ? 2 : 0) + (pool.demo ? 1 : 0);
  board.sort((a, b) => rank(b) - rank(a));
  const past = pools?.filter((pool) => !board.includes(pool)).slice(0, 6) ?? [];

  return (
    <div className="market">
      <header className="market-head">
        <div className="bar">
          <span className="brand">
            <Logo />
            Kajora
          </span>
          <AccountBar />
        </div>
        <h1 className="sign">
          Buy big.
          <br />
          Split it.
        </h1>
        <p>Share a bulk buy with strangers. Your money stays locked until you collect.</p>
        <a className="sign start" href="#/open">
          Start your own split
        </a>
      </header>
      <main className="board">
        {board.map((pool) => (
          <Board key={pool.id} pool={pool} mine={me?.address ?? null} now={now} />
        ))}
        {(pools === null || (board.length === 0 && stocking)) && <p className="board-empty">Setting out the stalls…</p>}
        {pools !== null && board.length === 0 && !stocking && (
          <p className="board-empty">Nothing on sale right now. Start the first split.</p>
        )}
        {past.length > 0 && (
          <section className="past">
            <h2>Finished</h2>
            {past.map((pool) => (
              <a key={pool.id} href={`#/pool/${pool.id}`}>
                <span>{splitTitle(pool.title)[0]}</span>
                <span>{STATUS[phaseOf(pool, now)]}</span>
              </a>
            ))}
          </section>
        )}
      </main>
    </div>
  );
}

function Board({ pool, mine, now }: { pool: Pool; mine: string | null; now: number }) {
  const phase = phaseOf(pool, now);
  const [name] = splitTitle(pool.title);
  const longest = Math.max(...name.split(/\s+/).map((word) => word.length));
  const own = pool.members.find((member) => member.buyer === mine)?.shares ?? 0;
  const left = pool.shares - pool.sold;
  return (
    <a href={`#/pool/${pool.id}`} className={`stall ${lookOf(pool.id)}`}>
      <span className="stall-words">
        <span className="sign" style={{ "--longest": longest } as React.CSSProperties}>
          {name}
        </span>
        <span>
          {phase === "open" ? `${money(pool.price)} a share, ${left} left` : STATUS[phase]}
          {own > 0 && `. You have ${own}.`}
        </span>
      </span>
      <Shares
        shares={pool.shares}
        holdings={pool.members.map(({ buyer, shares }) => ({ shares, name: "", mine: buyer === mine }))}
        label={`${pool.sold} of ${plural(pool.shares, "share")} taken`}
      />
    </a>
  );
}
