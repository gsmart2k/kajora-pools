import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "./api";
import { callContract, setUpAccount } from "./actions";
import type { Config, Pool } from "./types";
import { openDeviceAccount, openPasskey, session, type Session, type Wallet } from "./wallet";

const REFRESH_MS = 5000;

interface AppState {
  config: Config;
  pools: Pool[] | null;
  now: number;
  stocking: boolean;
  /** Who is signed in. They may still need to unlock before signing. */
  me: Session | null;
  balance: string | null;
  busy: string | null;
  error: string | null;
  clearError(): void;
  nameOf(address: string): string | null;
  signIn(open: () => Promise<Wallet>): Promise<void>;
  signOut(): void;
  /** Asks a signed-out visitor to sign in. */
  askToSignIn: boolean;
  setAskToSignIn(ask: boolean): void;
  unlock(): Promise<Wallet>;
  /** Runs one action with a progress message. Returns undefined if it failed. */
  run<T>(message: string, work: () => Promise<T>): Promise<T | undefined>;
  call(message: string, method: string, args: Record<string, unknown>): Promise<boolean>;
  refresh(): Promise<Pool[]>;
}

const Context = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(Context);
  if (!state) throw new Error("useApp needs AppProvider");
  return state;
}

const messageOf = (error: unknown) => {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "The passkey prompt was closed. Nothing happened.";
  }
  return error instanceof Error && error.message ? error.message : "Something went wrong. Try again.";
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [board, setBoard] = useState<{ pools: Pool[]; now: number; stocking: boolean } | null>(null);
  const [me, setMe] = useState<Session | null>(() => session.load());
  const [balance, setBalance] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askToSignIn, setAskToSignIn] = useState(false);
  const wallet = useRef<Wallet | null>(null);
  const address = me?.address ?? null;

  const load = useCallback(
    async (fresh: boolean) => {
      const [answer, funds] = await Promise.all([
        api.pools(fresh),
        address ? api.balance(address) : null,
      ]);
      setBoard(answer);
      setBalance(funds?.balance ?? null);
      return answer.pools;
    },
    [address],
  );

  useEffect(() => {
    api.config().then(setConfig, (problem) => setError(messageOf(problem)));
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      clearTimeout(timer);
      await load(false).catch(() => {}); // the next tick tries again
      if (!stopped && !document.hidden) timer = setTimeout(tick, REFRESH_MS);
    };
    // A background tab loads once, then rests until someone looks at it.
    const onShow = () => {
      if (!document.hidden) tick();
    };
    tick();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [load]);

  const run = useCallback(async <T,>(message: string, work: () => Promise<T>) => {
    setBusy(message);
    setError(null);
    try {
      return await work();
    } catch (problem) {
      setError(messageOf(problem));
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);

  const refresh = useCallback(() => load(true), [load]);

  const signOut = useCallback(() => {
    wallet.current = null;
    session.clear();
    setMe(null);
    setBalance(null);
  }, []);

  const value = useMemo<AppState | null>(() => {
    if (!config) return null;

    const unlock = async () => {
      if (wallet.current) return wallet.current;
      if (!me) throw new Error("Sign in first.");
      const opened = await (me.kind === "passkey" ? openPasskey() : openDeviceAccount());
      if (opened.address !== me.address) {
        throw new Error("That's a different passkey. Pick the one you signed in with.");
      }
      return (wallet.current = opened);
    };

    return {
      config,
      pools: board?.pools ?? null,
      now: board?.now ?? Math.floor(Date.now() / 1000),
      stocking: board?.stocking ?? false,
      me,
      balance,
      busy,
      error,
      clearError: () => setError(null),
      nameOf: (who) => (who === me?.address ? "You" : (config.names[who] ?? null)),
      askToSignIn,
      setAskToSignIn,
      signOut,
      unlock,
      run,
      refresh,
      async signIn(open) {
        await run("Setting up your account", async () => {
          const opened = await open();
          await setUpAccount(opened, config);
          wallet.current = opened;
          session.save(opened);
          setMe({ kind: opened.kind, address: opened.address });
          setAskToSignIn(false);
        });
      },
      async call(message, method, args) {
        const done = await run(message, async () => {
          await callContract(await unlock(), config, method, args);
          await refresh();
          return true;
        });
        return done ?? false;
      },
    };
  }, [config, board, me, balance, busy, error, askToSignIn, run, refresh, signOut]);

  if (!value) {
    return (
      <main className="splash">
        <p className="sign">{error ? "Can't open the market" : "Opening the market"}</p>
        {error && <p>{error}</p>}
      </main>
    );
  }
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
