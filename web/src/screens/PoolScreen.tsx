import { useState } from "react";
import { canRefund, deadlineOf, phaseOf } from "../../../shared/pools.mjs";
import { useApp } from "../lib/app-state";
import { api } from "../lib/api";
import { money, plural, splitTitle, when } from "../lib/format";
import { go } from "../lib/route";
import type { Member, Pool } from "../lib/types";
import { sha256Hex } from "../lib/wallet";
import { AccountBar, Address, Awning, Button, Stepper } from "../ui/parts";
import { Shares, lookOf, type Holding as ShareHolding } from "../ui/Shares";

const MEMBER_STATE: Record<Member["state"], string> = {
  locked: "Money locked",
  disputed: "Frozen, with the arbiter",
  paid: "Collected",
  refunded: "Refunded",
  resolved: "Settled by the arbiter",
};
const DEADLINE: Record<string, string> = {
  open: "Closes",
  filled: "Seller has until",
  ready: "Collect by",
};

export function PoolScreen({ pool }: { pool: Pool }) {
  const { now, me, nameOf } = useApp();
  const [wanted, setWanted] = useState(1);
  const [name, place] = splitTitle(pool.title);
  const phase = phaseOf(pool, now);
  const deadline = deadlineOf(pool, now);
  const own = pool.members.find((member) => member.buyer === me?.address);
  const left = pool.shares - pool.sold;
  const choosing = phase === "open" && !own && me?.address !== pool.seller && me?.address !== pool.arbiter;
  const picked = choosing ? Math.min(wanted, left) : 0;
  const holdings: ShareHolding[] = pool.members.map(({ buyer, shares }) => ({
    shares,
    name: nameOf(buyer) ?? "",
    mine: buyer === me?.address,
  }));
  if (picked > 0) holdings.push({ shares: picked, name: "You", mine: true });

  return (
    <div className={`pool ${lookOf(pool.id)}`}>
      <Awning />
      <section className="pool-art">
        <div className="bar">
          <a href="#/">Back to market</a>
          <AccountBar />
        </div>
        <h1 className="sign" style={{ "--letters": Math.max(8, longestWord(name)) } as React.CSSProperties}>
          {name}
        </h1>
        <p>
          {place && `${place}. `}Sold by <Address value={pool.seller} midSentence />.
        </p>
        <Shares
          named
          shares={pool.shares}
          holdings={holdings}
          label={`${pool.sold} of ${plural(pool.shares, "share")} taken`}
        />
        <div className="tally">
          <span>
            <span className="sign">
              {pool.sold + picked}/{pool.shares}
            </span>{" "}
            {picked > 0 ? "with yours" : "taken"}
          </span>
          <span>{money(pool.price)} each</span>
        </div>
      </section>
      <main className="counter">
        {deadline !== null && (
          <p className="deadline">
            {DEADLINE[phase]} {when(deadline, now)}
          </p>
        )}
        {choosing ? (
          <Join pool={pool} shares={picked} max={left} onPick={setWanted} />
        ) : own ? (
          <Holding pool={pool} member={own} phase={phase} />
        ) : (
          <Outcome phase={phase} />
        )}
        {me?.address === pool.seller && <SellerDesk pool={pool} phase={phase} />}
        {me?.address === pool.arbiter && <ArbiterDesk pool={pool} />}
        {pool.demo && own && <DemoHelp pool={pool} phase={phase} />}
        <People pool={pool} />
      </main>
    </div>
  );
}

const longestWord = (name: string) =>
  name.length <= 11 ? name.length : Math.max(...name.split(" ").map((word) => word.length), 9);

function Join({ pool, shares, max, onPick }: { pool: Pool; shares: number; max: number; onPick(n: number): void }) {
  const { me, call, config, unlock, setAskToSignIn, run } = useApp();
  const total = BigInt(pool.price) * BigInt(shares);
  const lock = async () => {
    if (!me) return setAskToSignIn(true);
    const codeHash = await run("Unlocking your account", async () =>
      sha256Hex(await (await unlock()).codeFor(config.contractId, pool.id)),
    );
    if (!codeHash) return;
    await call(`Locking ${money(total)}`, "join", {
      pool_id: pool.id,
      buyer: me.address,
      shares,
      code_hash: codeHash,
    });
  };
  return (
    <>
      <Stepper label="Your shares" value={shares} min={1} max={max} onChange={onPick} />
      <Button onClick={lock}>Lock {money(total)}</Button>
      <p>If it doesn't fill in time, you get it all back.</p>
    </>
  );
}

function Holding({ pool, member, phase }: { pool: Pool; member: Member; phase: string }) {
  const { call, now, nameOf } = useApp();
  const args = { pool_id: pool.id, buyer: member.buyer };
  const amount = money(member.amount);
  const seller = nameOf(pool.seller) ?? "The seller";

  if (canRefund(pool, member, now)) {
    return (
      <>
        <p className="sign say">{phase === "closing" ? "No ruling came" : "The deal is off"}</p>
        <Button onClick={() => call(`Returning ${amount}`, "refund", args)}>Take back {amount}</Button>
      </>
    );
  }
  switch (member.state) {
    case "paid":
      return <p className="sign say">{phase === "closing" ? "Settled. The seller is paid." : "Collected. Enjoy."}</p>;
    case "refunded":
      return <p className="sign say">You got {amount} back</p>;
    case "resolved":
      return <p className="sign say">The arbiter has settled this</p>;
    case "disputed":
      return (
        <>
          <p className="sign say">Your {amount} is frozen</p>
          <p>The arbiter decides who gets it. If they never do, it comes back to you.</p>
        </>
      );
  }
  if (phase === "open") {
    return (
      <>
        <p className="sign say">You're in for {plural(member.shares, "share")}</p>
        <Button look="line" onClick={() => navigator.clipboard.writeText(location.href)}>
          Copy the link to share
        </Button>
        <Button look="text" onClick={() => call(`Returning ${amount}`, "leave", args)}>
          Leave and take {amount} back
        </Button>
      </>
    );
  }
  if (phase === "filled") {
    return (
      <>
        <p className="sign say">It's full</p>
        <p>{seller} is getting it. If they miss the deadline, you can take your {amount} back.</p>
        <Button look="line" onClick={() => go(`/ticket/${pool.id}`)}>
          See your ticket
        </Button>
      </>
    );
  }
  if (phase === "ready") {
    return (
      <>
        <p className="sign say">It's ready</p>
        <Button onClick={() => go(`/ticket/${pool.id}`)}>Open your ticket</Button>
      </>
    );
  }
  return (
    <>
      <p className="sign say">Pickup has closed</p>
      <p>You didn't collect or report a problem, so the seller can now claim your {amount}.</p>
    </>
  );
}

const OUTCOMES: Record<string, string> = {
  open: "Shares are still on sale",
  failed: "This one didn't fill",
  filled: "Sold out",
  defaulted: "The seller missed the deadline",
  ready: "Being collected",
  closing: "Pickup is over",
  cancelled: "This one was called off",
};
const Outcome = ({ phase }: { phase: string }) => <p className="sign say">{OUTCOMES[phase]}</p>;

function SellerDesk({ pool, phase }: { pool: Pool; phase: string }) {
  const { call, me } = useApp();
  const unclaimed = phase === "closing" ? pool.members.filter((member) => member.state === "locked") : [];
  const unsettled = pool.members.some((member) => member.state === "locked" || member.state === "disputed");
  const canCancel = phase === "open" || (["filled", "ready", "closing"].includes(phase) && unsettled);
  return (
    <section className="desk">
      <h2>You're the seller</h2>
      {phase === "filled" && (
        <Button onClick={() => call("Telling your buyers", "mark_ready", { pool_id: pool.id })}>
          The goods are ready
        </Button>
      )}
      {phase === "ready" && <p>Scan each buyer's ticket with your phone camera. You're paid on the spot.</p>}
      {unclaimed.map((member) => (
        <Button
          key={member.buyer}
          look="line"
          onClick={() =>
            call(`Claiming ${money(member.amount)}`, "claim_no_show", { pool_id: pool.id, buyer: member.buyer })
          }
        >
          Claim {money(member.amount)} from <Address value={member.buyer} />, who didn't come
        </Button>
      ))}
      {canCancel && (
        <Button
          look="text"
          onClick={() => call("Calling it off", "cancel", { pool_id: pool.id, caller: me?.address })}
        >
          Call it off and refund everyone
        </Button>
      )}
    </section>
  );
}

function ArbiterDesk({ pool }: { pool: Pool }) {
  const { call, now } = useApp();
  const phase = phaseOf(pool, now);
  const frozen = pool.members.filter(
    (member) => member.state === "disputed" && !canRefund(pool, member, now),
  );
  if (frozen.length === 0 || !["ready", "closing"].includes(phase)) {
    return (
      <section className="desk">
        <h2>You're the arbiter</h2>
        <p>Nothing needs a decision.</p>
      </section>
    );
  }
  return (
    <section className="desk">
      <h2>You're the arbiter</h2>
      {frozen.map((member) => (
        <fieldset key={member.buyer}>
          <legend>
            <Address value={member.buyer} /> froze {money(member.amount)}. How much goes back to them?
          </legend>
          {[100, 50, 0].map((percent) => (
            <Button
              key={percent}
              look="line"
              onClick={() =>
                call("Settling it", "resolve", {
                  pool_id: pool.id,
                  buyer: member.buyer,
                  buyer_bps: percent * 100,
                })
              }
            >
              {percent === 100 ? "All of it" : percent === 0 ? "None" : "Half"}
            </Button>
          ))}
        </fieldset>
      ))}
    </section>
  );
}

const DEMO = {
  open: ["fill", "Have Chidi buy the rest", "Chidi is buying the rest"],
  filled: ["ready", "Have Musa bring the goods", "Musa is bringing the goods"],
  disputed: ["rule", "Have the arbiter rule", "The arbiter is deciding"],
} as const;

/** House accounts play the other people, so one visitor can see the whole thing. */
function DemoHelp({ pool, phase }: { pool: Pool; phase: string }) {
  const { run, refresh, me, now } = useApp();
  const own = pool.members.find((member) => member.buyer === me?.address);
  const frozen = own?.state === "disputed" && !canRefund(pool, own, now);
  const step = frozen ? DEMO.disputed : phase === "open" || phase === "filled" ? DEMO[phase] : null;
  if (!step) return null;
  const [action, label, message] = step;
  return (
    <section className="desk demo">
      <h2>Demo</h2>
      <p>Testing alone? Our demo accounts can play the others.</p>
      <Button
        look="line"
        onClick={() =>
          run(message, async () => {
            await api.demo(pool.id, action);
            await refresh();
          })
        }
      >
        {label}
      </Button>
    </section>
  );
}

function People({ pool }: { pool: Pool }) {
  const { config } = useApp();
  return (
    <section className="people">
      <h2>Who's in</h2>
      {pool.members.length === 0 && <p>Nobody yet. Be the first.</p>}
      <ul>
        {pool.members.map((member) => (
          <li key={member.buyer}>
            <span>
              <Address value={member.buyer} />, {plural(member.shares, "share")}
            </span>
            <span>{MEMBER_STATE[member.state]}</span>
          </li>
        ))}
      </ul>
      <p>
        Disputes go to <Address value={pool.arbiter} midSentence />.{" "}
        <a href={config.explorer} target="_blank" rel="noreferrer">
          See the contract on Stellar
        </a>
      </p>
    </section>
  );
}
