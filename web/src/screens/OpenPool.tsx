import { useState, type FormEvent } from "react";
import { useApp } from "../lib/app-state";
import { money, toUnits } from "../lib/format";
import { go } from "../lib/route";
import { Button, Stepper } from "../ui/parts";

const DAY = 86_400;
const isAddress = (value: string) => /^G[A-Z2-7]{55}$/.test(value.trim());

export function OpenPool() {
  const { me, call, config, setAskToSignIn, refresh } = useApp();
  const [what, setWhat] = useState("");
  const [where, setWhere] = useState("");
  const [price, setPrice] = useState("");
  const [shares, setShares] = useState(4);
  const [days, setDays] = useState(3);
  const [selling, setSelling] = useState(true);
  const [seller, setSeller] = useState("");
  const [arbiter, setArbiter] = useState("");
  const [tried, setTried] = useState(false);

  const units = toUnits(price);
  const title = [what, where].map((part) => part.trim().replace(/,/g, "")).filter(Boolean).join(", ");
  const problems = {
    what: !what.trim() ? "Say what you're splitting." : new TextEncoder().encode(title).length > 80 ? "That's too long." : "",
    price: units === null ? "Enter a price like 25 or 17.50." : "",
    seller: !selling && !isAddress(seller) ? "Paste the seller's address. It starts with G." : "",
    arbiter: arbiter && !isAddress(arbiter) ? "That isn't an address. It starts with G." : "",
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    if (!me) return setAskToSignIn(true);
    const done = await call("Opening your split", "open", {
      creator: me.address,
      terms: {
        title,
        seller: selling ? me.address : seller.trim(),
        arbiter: arbiter.trim() || config.demoArbiter,
        price: String(units),
        shares,
        fund_by: String(Math.floor(Date.now() / 1000) + days * DAY),
        ready_secs: String(3 * DAY),
        pickup_secs: String(2 * DAY),
        ruling_secs: String(3 * DAY),
      },
    });
    if (!done) return;
    const mine = (await refresh()).find((pool) => pool.creator === me.address && pool.title === title);
    go(mine ? `/pool/${mine.id}` : "/");
  };

  return (
    <div className="open-page">
      <a className="back" href="#/">
        Back to market
      </a>
      <h1 className="sign">Start a split</h1>
      <form onSubmit={submit} noValidate>
        <Field label="What are you splitting?" problem={tried && problems.what}>
          <input value={what} onChange={(e) => setWhat(e.target.value)} placeholder="Half a cow" maxLength={60} />
        </Field>
        <Field label="Where do people collect it?">
          <input value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Mile 12 market" maxLength={60} />
        </Field>
        <Field label="Price of one share, in dollars" problem={tried && problems.price}>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="25" />
        </Field>
        <Stepper label="Shares" value={shares} min={2} max={50} onChange={setShares} />
        <Choice<number> legend="How long to fill it?" value={days} onChange={setDays} options={[[1, "1 day"], [3, "3 days"], [7, "7 days"]]} />
        <Choice<boolean>
          legend="Who's selling?"
          value={selling}
          onChange={setSelling}
          options={[[true, "I am"], [false, "Someone else"]]}
        />
        {!selling && (
          <Field label="Seller's Kajora address" problem={tried && problems.seller}>
            <input value={seller} onChange={(e) => setSeller(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
        )}
        <details>
          <summary>Choose your own arbiter</summary>
          <Field label="Arbiter's address. Leave empty to use the demo arbiter." problem={tried && problems.arbiter}>
            <input value={arbiter} onChange={(e) => setArbiter(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
        </details>
        <Button type="submit">
          Open it{units !== null && ` for ${money(units * BigInt(shares))}`}
        </Button>
        <p>The terms can't change once it's open. The seller gets 3 days to deliver, and buyers get 2 to collect.</p>
      </form>
    </div>
  );
}

function Field({ label, problem, children }: { label: string; problem?: string | false; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {problem && (
        <span className="field-problem" role="alert">
          {problem}
        </span>
      )}
    </label>
  );
}

function Choice<T extends number | boolean>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: [T, string][];
  onChange(value: T): void;
}) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map(([option, label]) => (
        <label key={label}>
          <input type="radio" name={legend} checked={option === value} onChange={() => onChange(option)} />
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  );
}
