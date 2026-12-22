import { useEffect, useState } from "react";
import { encode } from "uqr";
import { deadlineOf, phaseOf } from "../../../shared/pools.mjs";
import { BullHead, kindOf } from "../art/Goods";
import { useApp } from "../lib/app-state";
import { api } from "../lib/api";
import { money, plural, splitTitle, when } from "../lib/format";
import { go, redeemLink } from "../lib/route";
import type { Member, Pool } from "../lib/types";
import { Address, Button } from "../ui/parts";

export function Ticket({ pool, member }: { pool: Pool; member: Member }) {
  const { now, nameOf, run, unlock, config, call, refresh } = useApp();
  const [code, setCode] = useState<string | null>(null);
  const [name, place] = splitTitle(pool.title);
  const phase = phaseOf(pool, now);
  const deadline = deadlineOf(pool, now);
  const seller = nameOf(pool.seller) ?? "the seller";
  const amount = money(member.amount);
  const collected = member.state === "paid";
  const usable = member.state === "locked" && (phase === "ready" || phase === "filled");

  // Leaving the ticket hides the code again.
  useEffect(() => () => setCode(null), [pool.id]);

  const reveal = async () => {
    const secret = await run("Unlocking your code", async () =>
      (await unlock()).codeFor(config.contractId, pool.id),
    );
    if (secret) setCode(secret);
  };
  // The pool page explains what happens to frozen money, so go there next.
  const freeze = async () => {
    const args = { pool_id: pool.id, buyer: member.buyer };
    if (await call(`Freezing your ${amount}`, "dispute", args)) go(`/pool/${pool.id}`);
  };
  const letDemoSellerScan = () =>
    run(`${seller} is scanning`, async () => {
      await api.redeem(pool.id, member.buyer, code!);
      await refresh();
    });

  return (
    <div className="ticket-page">
      <a className="back" href={`#/pool/${pool.id}`}>
        Back to pool
      </a>
      <main className="ticket">
        <div className="ticket-top">
          <h1 className="sign" style={{ "--letters": Math.max(9, Math.min(name.length, 14)) } as React.CSSProperties}>
            {name}
          </h1>
          <div className="ticket-facts">
            <div>
              <strong>
                {plural(member.shares, "share")}, {amount}
              </strong>
              <span>
                <Address value={pool.seller} />
                {place && `, ${place}`}
              </span>
              {deadline !== null && phase === "ready" && <span>Collect by {when(deadline, now)}</span>}
            </div>
            {kindOf(pool.title) === "cow" && <BullHead />}
          </div>
        </div>
        <div className={`stub ${collected ? "torn" : ""}`}>
          {collected ? (
            <p className="sign">Collected</p>
          ) : code && usable ? (
            <>
              <Qr text={redeemLink(pool.id, member.buyer, code)} />
              {pool.demo ? (
                <Button look="line" onClick={letDemoSellerScan}>
                  Let {seller} scan it
                </Button>
              ) : (
                <p>Ask {seller} to scan this with their phone camera.</p>
              )}
            </>
          ) : usable ? (
            <>
              <div>
                <p className="sign">Hold it first</p>
                <p>Your code pays {seller} the moment it's scanned. Check your share before you show it.</p>
              </div>
              <Button onClick={reveal}>I have it, show code</Button>
            </>
          ) : (
            <p className="sign">{member.state === "disputed" ? "Frozen" : "This ticket can't be used"}</p>
          )}
        </div>
      </main>
      <footer className="ticket-foot">
        {collected ? (
          <p className="sign">{seller} is paid. Enjoy.</p>
        ) : usable && phase === "ready" ? (
          <>
            <p>Missing, or not what you paid for?</p>
            <Button
              look="text"
              onClick={freeze}
            >
              Freeze my {amount} and call the arbiter
            </Button>
          </>
        ) : usable ? (
          <p>{seller} hasn't said it's ready yet. Don't show your code before you have it.</p>
        ) : null}
      </footer>
    </div>
  );
}

function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: "L", border: 2 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
    .join("");
  return (
    <svg className="qr" role="img" aria-label="Your pickup code" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <path d={path} />
    </svg>
  );
}
