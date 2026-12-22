// Lets one person try a whole pool alone. House accounts play the other people,
// but only in pools the house seller opened, and always through the same public
// contract calls everyone else uses.

import { createHash } from "node:crypto";
import { PHASE, phaseOf } from "../shared/pools.mjs";
import { UserError } from "./errors.mjs";

const DAY = 86_400;
const dollars = (amount) => String(amount * 10_000_000);

// The market lists the newest first, so the cow is opened last.
const DEMO_POOLS = [
  { title: "Basket of tomatoes, Mile 12 market", price: 6, shares: 6, taken: { ada: 3, bola: 2 } },
  { title: "50kg of rice, Daleko market", price: 12, shares: 5, taken: { ada: 2, bola: 1 } },
  { title: "Half a cow, Mile 12 market", price: 25, shares: 8, taken: { ada: 2, bola: 2 } },
];
const hashOf = (code) => createHash("sha256").update(Buffer.from(code, "hex")).digest("hex");
const now = () => Math.floor(Date.now() / 1000);

export function createDemo(chain) {
  const isDemo = (pool) =>
    pool.seller === chain.address("seller") && pool.arbiter === chain.address("arbiter");

  const join = async (name, pool, shares) => {
    await chain.giveDollars(name, BigInt(pool.price) * BigInt(shares));
    await chain.house(name, "join", {
      pool_id: pool.id,
      buyer: chain.address(name),
      shares,
      code_hash: hashOf(chain.houseCode(name, pool.id)),
    });
  };

  const actions = {
    /** Chidi buys whatever is left, so the pool fills. */
    async fill(pool) {
      if (phaseOf(pool, now()) !== PHASE.open) throw new UserError("This pool isn't open.");
      await join("chidi", pool, pool.shares - pool.sold);
    },
    /** Musa brings the goods. */
    async ready(pool) {
      await chain.house("seller", "mark_ready", { pool_id: pool.id });
    },
    /** The house arbiter gives the buyer 70% of each frozen share. */
    async rule(pool) {
      const frozen = pool.members.filter((member) => member.state === "disputed");
      if (frozen.length === 0) throw new UserError("There's no dispute to settle here.");
      for (const { buyer } of frozen) {
        await chain.house("arbiter", "resolve", { pool_id: pool.id, buyer, buyer_bps: 7000 });
      }
    },
  };

  return {
    names: () => ({
      [chain.address("seller")]: "Musa",
      [chain.address("arbiter")]: "the demo arbiter",
      [chain.address("ada")]: "Ada",
      [chain.address("bola")]: "Bola",
      [chain.address("chidi")]: "Chidi",
    }),
    isDemo,

    async act(pool, action) {
      if (!isDemo(pool)) throw new UserError("Demo helpers only work in Musa's pools.", 403);
      if (!Object.hasOwn(actions, action)) throw new UserError("Unknown demo action.");
      await actions[action](pool);
    },

    /** Opens any demo pool that doesn't currently have an open copy. */
    async restock(pools) {
      const missing = DEMO_POOLS.filter(
        ({ title }) =>
          !pools.some(
            (pool) => isDemo(pool) && pool.title === title && phaseOf(pool, now()) === PHASE.open,
          ),
      );
      for (const { title, price, shares, taken } of missing) {
        const seller = chain.address("seller");
        await chain.house("seller", "open", {
          creator: seller,
          terms: {
            title,
            seller,
            arbiter: chain.address("arbiter"),
            price: dollars(price),
            shares,
            fund_by: String(now() + 7 * DAY),
            ready_secs: String(2 * DAY),
            pickup_secs: String(2 * DAY),
            ruling_secs: String(3 * DAY),
          },
        });
        const opened = (await chain.readPools()).find(
          (pool) => isDemo(pool) && pool.title === title && pool.sold === 0,
        );
        if (!opened) continue;
        for (const [name, count] of Object.entries(taken)) await join(name, opened, count);
      }
      return missing.length;
    },
  };
}
