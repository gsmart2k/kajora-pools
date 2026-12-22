// The HTTP API, as a plain Request -> Response function.
//
// The server never holds a user's key or money. It prepares transactions, pays
// their network fees and reads the chain. The browser checks and signs.

import { StrKey } from "@stellar/stellar-sdk";
import { isUserCall } from "../shared/calls.mjs";
import { createDemo } from "./demo.mjs";
import { UserError } from "./errors.mjs";

const BOARD_FRESH_MS = 4000;
/** How long the last good view may stand in while testnet is having trouble. */
const BOARD_STALE_MS = 120_000;
const RESTOCK_EVERY_MS = 60_000;
const MAX_BODY = 200_000;
const LIMITS = { "/api/welcome": 20, default: 120 }; // per visitor per minute

export function createApp({ chain, record }) {
  const demo = createDemo(chain);
  let board = { at: 0, pools: [], loading: null };
  let restock = { at: 0, running: null };
  const visits = new Map();

  const loadPools = async ({ fresh = false } = {}) => {
    if (!fresh && Date.now() - board.at < BOARD_FRESH_MS) return board.pools;
    // Many viewers share one read; a fresh read waits for a new one.
    if (fresh) await board.loading?.catch(() => {});
    board.loading ??= chain
      .readPools()
      .then((pools) => {
        board = { at: Date.now(), pools, loading: null };
        return pools;
      })
      .catch((error) => {
        board.loading = null;
        if (fresh || Date.now() - board.at > BOARD_STALE_MS) throw error;
        console.warn("Showing the last good view:", error?.message);
        return board.pools;
      });
    return board.loading;
  };

  const keepStocked = (pools) => {
    if (restock.running || Date.now() - restock.at < RESTOCK_EVERY_MS) return;
    restock.running = demo
      .restock(pools)
      .then((added) => added > 0 && loadPools({ fresh: true }))
      .catch((error) => console.error("Could not restock the demo pools:", error))
      .finally(() => (restock = { at: Date.now(), running: null }));
  };

  const findPool = async (id) => {
    const pool = (await loadPools({ fresh: true })).find((each) => each.id === id);
    if (!pool) throw new UserError("That pool doesn't exist.", 404);
    return pool;
  };

  const routes = {
    "GET /api/config": async () => ({
      contractId: chain.contractId,
      explorer: record.explorer,
      dollarIssuer: chain.address("issuer"),
      demoSeller: chain.address("seller"),
      demoArbiter: chain.address("arbiter"),
      names: demo.names(),
    }),
    "GET /api/pools": async (_, url) => {
      const pools = await loadPools({ fresh: url.searchParams.has("fresh") });
      keepStocked(pools);
      return {
        now: Math.floor(Date.now() / 1000),
        stocking: restock.running !== null,
        pools: pools.map((pool) => ({ ...pool, demo: demo.isDemo(pool) })),
      };
    },
    "GET /api/balance": async (_, url) => ({
      balance: await chain.balance(accountOf(url.searchParams.get("address"))),
    }),
    "POST /api/welcome": async ({ address }) => ({ xdr: await chain.welcome(accountOf(address)) }),
    "POST /api/prepare": async ({ address, method, args }) => {
      if (!isUserCall(method)) throw new UserError("Unknown action.");
      return { xdr: await chain.prepare(accountOf(address), method, args) };
    },
    "POST /api/sponsor": async ({ xdr }) => ({ hash: await chain.sponsor(String(xdr)) }),
    // Handing over a code needs no signature: it can only ever pay the seller.
    "POST /api/redeem": async ({ poolId, buyer, code }) => ({
      hash: await chain.house("sponsor", "redeem", {
        pool_id: poolId,
        buyer: accountOf(buyer),
        code,
      }),
    }),
    "POST /api/demo": async ({ poolId, action }) => {
      await demo.act(await findPool(poolId), action);
      return { ok: true };
    },
  };

  const checkRate = (visitor, path) => {
    const minute = Math.floor(Date.now() / 60_000);
    if (visits.minute !== minute) {
      visits.clear();
      visits.minute = minute;
    }
    const key = `${visitor} ${path}`;
    const count = (visits.get(key) ?? 0) + 1;
    visits.set(key, count);
    if (count > (LIMITS[path] ?? LIMITS.default)) {
      throw new UserError("That's a lot of requests. Give it a minute.", 429);
    }
  };

  return async function handle(request, { visitor = "local" } = {}) {
    const url = new URL(request.url);
    try {
      const route = routes[`${request.method} ${url.pathname}`];
      if (!route) throw new UserError("Not found.", 404);
      checkRate(visitor, url.pathname);
      const body = request.method === "POST" ? await readBody(request) : null;
      return json(await route(body, url));
    } catch (error) {
      if (error instanceof UserError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: "Something went wrong on our side. Try again." }, 500);
    }
  };
}

function accountOf(value) {
  if (!StrKey.isValidEd25519PublicKey(value ?? "")) throw new UserError("That isn't a valid account.");
  return value;
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new UserError("That's too much data.", 413);
  try {
    const body = JSON.parse(text);
    if (body && typeof body === "object") return body;
  } catch {
    // falls through to the same answer
  }
  throw new UserError("That request wasn't readable.");
}

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
