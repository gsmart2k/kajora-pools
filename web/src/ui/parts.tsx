import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useApp } from "../lib/app-state";
import { money, shortAddress } from "../lib/format";
import { createPasskey, openDeviceAccount, openPasskey } from "../lib/wallet";

export function Button({
  look = "main",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "main" | "line" | "text" }) {
  const { busy } = useApp();
  return <button type="button" {...rest} className={`button ${look}`} disabled={rest.disabled || !!busy} />;
}

export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
}) {
  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <button type="button" aria-label="One less" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output className="sign" aria-live="polite">
        {value}
      </output>
      <button type="button" aria-label="One more" disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

export function Address({ value, midSentence }: { value: string; midSentence?: boolean }) {
  const { nameOf } = useApp();
  const name = nameOf(value) ?? shortAddress(value);
  return <span title={value}>{midSentence && name === "You" ? "you" : name}</span>;
}

/** Progress and problems, always in the same place. */
export function Notice() {
  const { busy, error, clearError } = useApp();
  if (busy) {
    return (
      <div className="notice" role="status">
        <span className="spinner" aria-hidden="true" />
        {busy}
      </div>
    );
  }
  if (!error) return null;
  return (
    <div className="notice problem" role="alert">
      <span>{error}</span>
      <button type="button" onClick={clearError}>
        Close
      </button>
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} className="sheet" aria-label={title} onClose={onClose}>
      <h2 className="sign">{title}</h2>
      {children}
      <button type="button" className="button text" onClick={() => dialog.current?.close()}>
        Not now
      </button>
    </dialog>
  );
}

export function SignIn() {
  const { signIn, askToSignIn, setAskToSignIn, busy, error } = useApp();
  if (!askToSignIn) return null;
  return (
    <Sheet title="No password. No fees." onClose={() => setAskToSignIn(false)}>
      <p>Your fingerprint or face is your account. We'll start you with $200 in test dollars.</p>
      <Button onClick={() => signIn(createPasskey)}>Create a passkey</Button>
      <Button look="line" onClick={() => signIn(openPasskey)}>
        I already have one
      </Button>
      <Button look="line" onClick={() => signIn(openDeviceAccount)}>
        Try without a passkey
      </Button>
      <p className="small" role="status">
        {busy ?? error ?? "This runs on Stellar testnet. The dollars aren't real."}
      </p>
    </Sheet>
  );
}

export function AccountBar() {
  const { me, balance, setAskToSignIn, signOut } = useApp();
  if (!me) {
    return (
      <button type="button" className="bar-button" onClick={() => setAskToSignIn(true)}>
        Sign in
      </button>
    );
  }
  return (
    <details className="account">
      <summary className="bar-button">{balance === null ? "Account" : money(balance)}</summary>
      <div className="account-menu">
        <p className="small">Your address. Give it to someone opening a pool where you're the seller.</p>
        <code>{me.address}</code>
        <button type="button" className="button line" onClick={() => navigator.clipboard.writeText(me.address)}>
          Copy address
        </button>
        <button type="button" className="button text" onClick={signOut}>
          Sign out
        </button>
      </div>
    </details>
  );
}

const STRIPES = Array.from({ length: 10 }, (_, i) => i);
export function Awning() {
  return (
    <svg className="awning" aria-hidden="true" viewBox="0 0 390 58" preserveAspectRatio="none">
      {STRIPES.map((i) => (
        <path key={i} d={`M${i * 39} 0h39v38a19.5 19.5 0 0 1-39 0z`} className={i % 2 ? "plain-stripe" : "dyed"} />
      ))}
    </svg>
  );
}
