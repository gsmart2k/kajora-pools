import { useState } from "react";
import { useApp } from "../lib/app-state";
import { api } from "../lib/api";
import { money, plural, splitTitle } from "../lib/format";
import type { Pool } from "../lib/types";
import { Address, Button } from "../ui/parts";

/** What the seller's phone opens after scanning a ticket. No sign-in needed. */
export function Redeem({ pool, buyer, code }: { pool: Pool; buyer: string; code: string }) {
  const { run, refresh } = useApp();
  const [paid, setPaid] = useState(false);
  const member = pool.members.find((each) => each.buyer === buyer);
  const [name] = splitTitle(pool.title);

  if (!member) return <Plain title="This buyer isn't in the pool" />;
  const amount = money(member.amount);
  if (paid) return <Plain title={`${amount} paid`} text="Hand it over. You're done." />;
  if (member.state !== "locked" && member.state !== "disputed") {
    return <Plain title="Already settled" text="This ticket has been used." />;
  }
  const take = async () => {
    const done = await run(`Taking ${amount}`, async () => {
      await api.redeem(pool.id, buyer, code);
      await refresh();
      return true;
    });
    if (done) setPaid(true);
  };
  return (
    <Plain
      title={`${plural(member.shares, "share")} of ${name}`}
      text={
        <>
          Give <Address value={buyer} midSentence /> their goods, then take the payment. {amount} goes straight to{" "}
          <Address value={pool.seller} midSentence />.
        </>
      }
    >
      <Button onClick={take}>Take {amount}</Button>
    </Plain>
  );
}

export function Plain({
  title,
  text,
  children,
}: {
  title: string;
  text?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <main className="plain">
      <h1 className="sign">{title}</h1>
      {text && <p>{text}</p>}
      {children}
      <a href="#/">Go to the market</a>
    </main>
  );
}
