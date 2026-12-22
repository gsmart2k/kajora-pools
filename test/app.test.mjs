import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import {
  Asset,
  Keypair,
  Networks,
  Operation,
  Account,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { createApp } from "../server/app.mjs";
import { sponsorable } from "../server/chain.mjs";
import { callOperation, isExactCall } from "../shared/calls.mjs";
import { canRefund, phaseOf } from "../shared/pools.mjs";
import { createFakeChain } from "./fake-chain.mjs";

const read = (xdr) => TransactionBuilder.fromXdr(xdr, Networks.TESTNET);

function world() {
  const chain = createFakeChain();
  const handle = createApp({ chain, record: {} });
  const ask = async (path, body) => {
    const response = await handle(
      new Request(`http://test${path}`, {
        method: body ? "POST" : "GET",
        body: body && JSON.stringify(body),
      }),
    );
    return { status: response.status, ...(await response.json()) };
  };
  const pools = async () => (await ask("/api/pools?fresh")).pools;
  /** Waits for the background restock that follows the first look at the market. */
  const stocked = async () => {
    for (let i = 0; i < 100; i++) {
      const answer = await ask("/api/pools?fresh");
      if (!answer.stocking && answer.pools.length > 0) return answer.pools;
      await new Promise((done) => setTimeout(done, 5));
    }
    throw new Error("The market never filled up");
  };
  const newUser = async () => {
    const key = Keypair.random();
    const address = key.publicKey();
    const act = async (method, args) => {
      const { xdr, error } = await ask("/api/prepare", { address, method, args });
      if (error) return { error };
      const tx = read(xdr);
      tx.sign(key);
      return ask("/api/sponsor", { xdr: tx.toXdr() });
    };
    const { xdr } = await ask("/api/welcome", { address });
    const tx = read(xdr);
    tx.sign(key);
    assert.equal((await ask("/api/sponsor", { xdr: tx.toXdr() })).status, 200);
    return { key, address, act };
  };
  const balance = async (address) => (await ask(`/api/balance?address=${address}`)).balance;
  return { chain, ask, pools, stocked, newUser, balance };
}

const newCode = () => {
  const code = randomBytes(32);
  return { code: code.toString("hex"), code_hash: createHash("sha256").update(code).digest("hex") };
};

test("one visitor can play a whole demo pool", async () => {
  const w = world();
  const cow = (await w.stocked()).find((pool) => pool.title.startsWith("Half a cow"));
  assert.equal(cow.sold, 4);
  assert.equal(cow.demo, true);

  const me = await w.newUser();
  assert.equal(await w.balance(me.address), "2000000000");
  const { code, code_hash } = newCode();
  const join = { pool_id: cow.id, buyer: me.address, shares: 2, code_hash };
  assert.equal((await me.act("join", join)).status, 200);
  assert.equal(await w.balance(me.address), "1500000000");

  assert.equal((await w.ask("/api/demo", { poolId: cow.id, action: "fill" })).ok, true);
  assert.equal((await w.ask("/api/demo", { poolId: cow.id, action: "ready" })).ok, true);

  const wrong = await w.ask("/api/redeem", { poolId: cow.id, buyer: me.address, code: "00".repeat(32) });
  assert.match(wrong.error, /code isn't right/);
  const paid = await w.ask("/api/redeem", { poolId: cow.id, buyer: me.address, code });
  assert.equal(paid.status, 200);
  assert.equal(await w.balance(w.chain.address("seller")), "500000000");
  const again = await w.ask("/api/redeem", { poolId: cow.id, buyer: me.address, code });
  assert.match(again.error, /already been settled/);
});

test("a dispute can be ruled on", async () => {
  const w = world();
  const [pool] = (await w.stocked()).filter((each) => each.title.startsWith("Basket"));
  const me = await w.newUser();
  await me.act("join", { pool_id: pool.id, buyer: me.address, shares: 1, ...pick(newCode()) });
  await w.ask("/api/demo", { poolId: pool.id, action: "ready" });
  assert.equal((await me.act("dispute", { pool_id: pool.id, buyer: me.address })).status, 200);
  assert.equal((await w.ask("/api/demo", { poolId: pool.id, action: "rule" })).ok, true);
  assert.equal(await w.balance(me.address), String(2_000_000_000 - 60_000_000 + 42_000_000));
});

test("the market is stocked with three demo pools, once", async () => {
  const w = world();
  const before = await w.stocked();
  assert.equal(before.length, 3);
  assert.equal((await w.stocked()).length, 3);
});

test("demo helpers refuse pools that belong to real people", async () => {
  const w = world();
  const me = await w.newUser();
  const terms = {
    title: "My yams",
    seller: me.address,
    arbiter: w.chain.address("arbiter"),
    price: "10000000",
    shares: 2,
    fund_by: String(Math.floor(Date.now() / 1000) + 9999),
    ready_secs: "999",
    pickup_secs: "999",
    ruling_secs: "999",
  };
  assert.equal((await me.act("open", { creator: me.address, terms })).status, 200);
  const mine = (await w.pools()).find((pool) => pool.title === "My yams");
  assert.equal(mine.demo, false);
  const answer = await w.ask("/api/demo", { poolId: mine.id, action: "fill" });
  assert.equal(answer.status, 403);
});

test("a short network failure doesn't empty the market", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const chain = createFakeChain();
  const handle = createApp({ chain, record: {} });
  const look = () => handle(new Request("http://test/api/pools"));
  await look();
  chain.readPools = async () => {
    throw new Error("preflight queue full; retry later");
  };
  t.mock.timers.tick(10_000);
  assert.equal((await look()).status, 200);
  t.mock.timers.tick(200_000);
  assert.equal((await look()).status, 500);
});

test("bad requests get a clear answer", async () => {
  const w = world();
  assert.equal((await w.ask("/api/nothing")).status, 404);
  assert.equal((await w.ask("/api/welcome", { address: "nope" })).status, 400);
  const { address } = await w.newUser();
  for (const method of ["redeem", "upgrade", "__proto__", "constructor"]) {
    assert.equal((await w.ask("/api/prepare", { address, method, args: {} })).status, 400);
  }
});

const CONTRACT = "CAXHBYJQN2FAK2SWIHA5ILVVUSVNTF74BIAX2FMBRACEUJTZN3UPOP2D";
const OTHER = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function signed(key, operations) {
  const builder = new TransactionBuilder(new Account(key.publicKey(), "1"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  });
  for (const operation of operations) builder.addOperation(operation);
  const tx = builder.setTimeout(30).build();
  tx.sign(key);
  return read(tx.toXdr());
}

test("the sponsor only pays for Kajora Pools actions", () => {
  const key = Keypair.random();
  const leave = (contractId) =>
    callOperation(contractId, "leave", { pool_id: 1, buyer: key.publicKey() });
  const send = Operation.payment({ destination: key.publicKey(), asset: Asset.native(), amount: "1" });

  assert.equal(sponsorable(signed(key, [leave(CONTRACT)]), CONTRACT), true);
  assert.equal(sponsorable(signed(key, [leave(OTHER)]), CONTRACT), false);
  assert.equal(sponsorable(signed(key, [send]), CONTRACT), false);
  assert.equal(sponsorable(signed(key, [send, leave(CONTRACT)]), CONTRACT), false);
});

test("the browser notices when it is asked to sign something else", () => {
  const key = Keypair.random();
  const args = { pool_id: 1, buyer: key.publicKey(), shares: 2, code_hash: "ab".repeat(32) };
  const wanted = { source: key.publicKey(), contractId: CONTRACT, method: "join", args };
  const tx = (contractId, method, given) => signed(key, [callOperation(contractId, method, given)]);

  assert.equal(isExactCall(tx(CONTRACT, "join", args), wanted), true);
  assert.equal(isExactCall(tx(CONTRACT, "join", { ...args, shares: 3 }), wanted), false);
  assert.equal(isExactCall(tx(CONTRACT, "join", { ...args, code_hash: "cd".repeat(32) }), wanted), false);
  assert.equal(isExactCall(tx(OTHER, "join", args), wanted), false);
  assert.equal(isExactCall(tx(CONTRACT, "leave", args), wanted), false);
  assert.equal(isExactCall(tx(CONTRACT, "join", args), { ...wanted, source: Keypair.random().publicKey() }), false);
});

test("phases match the contract's inclusive deadlines", () => {
  const pool = {
    fundBy: 100, readySecs: 10, pickupSecs: 10, rulingSecs: 10,
    filledAt: null, readyAt: null, cancelled: false,
  };
  assert.equal(phaseOf(pool, 100), "open");
  assert.equal(phaseOf(pool, 101), "failed");
  assert.equal(phaseOf({ ...pool, filledAt: 50 }, 60), "filled");
  assert.equal(phaseOf({ ...pool, filledAt: 50 }, 61), "defaulted");
  const ready = { ...pool, filledAt: 50, readyAt: 55 };
  assert.equal(phaseOf(ready, 65), "ready");
  assert.equal(phaseOf(ready, 66), "closing");
  assert.equal(canRefund(ready, { state: "disputed" }, 75), false);
  assert.equal(canRefund(ready, { state: "disputed" }, 76), true);
  assert.equal(canRefund(ready, { state: "locked" }, 76), false);
  assert.equal(phaseOf({ ...ready, cancelled: true }, 60), "cancelled");
});

const pick = ({ code_hash }) => ({ code_hash });
