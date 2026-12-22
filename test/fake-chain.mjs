// An in-memory stand-in for testnet, with the same methods as server/chain.mjs.
// Transactions are real Stellar transactions, signed and checked as usual. Only
// the ledger is pretend, and it follows the rules in contracts/kajora-pools.

import { createHash } from "node:crypto";
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  scValToNative,
} from "@stellar/stellar-sdk";
import { sponsorable, HOUSE } from "../server/chain.mjs";
import { UserError, explainSimulation } from "../server/errors.mjs";
import { callOperation, readCall, spec } from "../shared/calls.mjs";
import { PHASE, canRefund, phaseOf } from "../shared/pools.mjs";

const CONTRACT = "CAXHBYJQN2FAK2SWIHA5ILVVUSVNTF74BIAX2FMBRACEUJTZN3UPOP2D";
const FEE = "10000";
const fail = (number) => {
  throw explainSimulation(`Error(Contract, #${number})`);
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function createFakeChain({ delay = 0 } = {}) {
  const people = Object.fromEntries(HOUSE.map((name) => [name, Keypair.random()]));
  const dollar = new Asset("KUSD", people.issuer.publicKey());
  const balances = new Map();
  const accounts = new Set(HOUSE.map((name) => people[name].publicKey()));
  const welcomes = new Set();
  const pools = [];
  const clock = { offset: 0 };
  const now = () => Math.floor(Date.now() / 1000) + clock.offset;
  const add = (who, amount) => {
    const next = (balances.get(who) ?? 0n) + amount;
    if (next < 0n) throw new UserError("You don't have enough test dollars for that.");
    balances.set(who, next);
  };

  const poolOf = (id) => pools[id] ?? fail(1);
  const inPhase = (pool, ...phases) => phases.includes(phaseOf(pool, now())) || fail(3);
  const memberOf = (pool, buyer) => pool.members.find((each) => each.buyer === buyer) ?? fail(2);
  const signedBy = (signer, expected) => signer === expected || fail(15);
  const settle = (pool, member, state, toBuyer) => {
    member.state = state;
    add(member.buyer, toBuyer);
    add(pool.seller, BigInt(member.amount) - toBuyer);
  };

  const contract = {
    open({ creator, terms: t }, signer) {
      signedBy(signer, creator);
      if (t.seller === t.arbiter) fail(9);
      pools.push({
        id: pools.length,
        title: t.title,
        creator,
        seller: t.seller,
        arbiter: t.arbiter,
        price: String(t.price),
        shares: t.shares,
        sold: 0,
        fundBy: Number(t.fund_by),
        readySecs: Number(t.ready_secs),
        pickupSecs: Number(t.pickup_secs),
        rulingSecs: Number(t.ruling_secs),
        filledAt: null,
        readyAt: null,
        cancelled: false,
        members: [],
      });
    },
    join({ pool_id, buyer, shares, code_hash }, signer) {
      signedBy(signer, buyer);
      const pool = poolOf(pool_id);
      inPhase(pool, PHASE.open);
      if (buyer === pool.seller || buyer === pool.arbiter) fail(9);
      if (shares < 1 || shares > pool.shares - pool.sold) fail(5);
      if (pool.members.some((each) => each.buyer === buyer)) fail(10);
      const amount = BigInt(pool.price) * BigInt(shares);
      add(buyer, -amount);
      const codeHash = Buffer.from(code_hash).toString("hex");
      pool.members.push({ buyer, shares, amount: String(amount), codeHash, state: "locked" });
      pool.sold += shares;
      if (pool.sold === pool.shares) pool.filledAt = now();
    },
    leave({ pool_id, buyer }, signer) {
      signedBy(signer, buyer);
      const pool = poolOf(pool_id);
      inPhase(pool, PHASE.open);
      const member = memberOf(pool, buyer);
      pool.members.splice(pool.members.indexOf(member), 1);
      pool.sold -= member.shares;
      add(buyer, BigInt(member.amount));
    },
    mark_ready({ pool_id }, signer) {
      const pool = poolOf(pool_id);
      signedBy(signer, pool.seller);
      inPhase(pool, PHASE.filled);
      pool.readyAt = now();
    },
    redeem({ pool_id, buyer, code }) {
      const pool = poolOf(pool_id);
      const member = memberOf(pool, buyer);
      if (!["locked", "disputed"].includes(member.state)) fail(11);
      inPhase(pool, PHASE.filled, PHASE.ready, PHASE.closing);
      if (sha256(code) !== member.codeHash) fail(12);
      settle(pool, member, "paid", 0n);
    },
    dispute({ pool_id, buyer }, signer) {
      signedBy(signer, buyer);
      const pool = poolOf(pool_id);
      const member = memberOf(pool, buyer);
      if (member.state !== "locked") fail(11);
      inPhase(pool, PHASE.ready);
      member.state = "disputed";
    },
    resolve({ pool_id, buyer, buyer_bps }, signer) {
      const pool = poolOf(pool_id);
      signedBy(signer, pool.arbiter);
      const member = memberOf(pool, buyer);
      if (member.state !== "disputed") fail(14);
      settle(pool, member, "resolved", (BigInt(member.amount) * BigInt(buyer_bps)) / 10_000n);
    },
    refund({ pool_id, buyer }) {
      const pool = poolOf(pool_id);
      const member = memberOf(pool, buyer);
      if (!canRefund(pool, member, now())) fail(3);
      settle(pool, member, "refunded", BigInt(member.amount));
    },
    claim_no_show({ pool_id, buyer }) {
      const pool = poolOf(pool_id);
      const member = memberOf(pool, buyer);
      if (member.state !== "locked") fail(11);
      inPhase(pool, PHASE.closing);
      settle(pool, member, "paid", 0n);
    },
    cancel({ pool_id, caller }, signer) {
      signedBy(signer, caller);
      const pool = poolOf(pool_id);
      if (caller === pool.seller) inPhase(pool, "open", "filled", "ready", "closing");
      else if (caller === pool.creator) inPhase(pool, PHASE.open);
      else fail(15);
      pool.cancelled = true;
    },
  };

  const execute = (operation, signer) => {
    const { func } = operation;
    const { functionName, args } = func.invokeContract;
    const method = new TextDecoder().decode(functionName.bytes);
    const inputs = spec.getFunc(method).inputs.map((input) => String(input.name));
    const values = args.map(scValToNative);
    contract[method](Object.fromEntries(inputs.map((name, i) => [name, values[i]])), signer);
  };
  const build = (source, operations) => {
    const builder = new TransactionBuilder(new Account(source, "1"), {
      fee: FEE,
      networkPassphrase: Networks.TESTNET,
    });
    for (const operation of operations) builder.addOperation(operation);
    return builder.setTimeout(300).build();
  };
  const reread = (tx) => TransactionBuilder.fromXdr(tx.toXdr(), Networks.TESTNET);
  const pause = () => new Promise((done) => setTimeout(done, delay));

  return {
    contractId: CONTRACT,
    clock,
    address: (name) => people[name].publicKey(),
    async readPools() {
      return structuredClone(pools).reverse();
    },
    async balance(address) {
      return balances.has(address) ? String(balances.get(address)) : null;
    },
    async welcome(address) {
      await pause();
      accounts.add(address);
      if (balances.has(address)) return null;
      const tx = build(address, [
        Operation.changeTrust({ asset: dollar }),
        Operation.payment({
          source: people.issuer.publicKey(),
          destination: address,
          asset: dollar,
          amount: "200",
        }),
      ]);
      welcomes.add(Buffer.from(tx.hash()).toString("hex"));
      tx.sign(people.issuer);
      return tx.toXdr();
    },
    async prepare(address, method, args) {
      await pause();
      if (!accounts.has(address)) throw new UserError("Sign in first.", 401);
      return build(address, [callOperation(CONTRACT, method, args)]).toXdr();
    },
    async sponsor(signedXdr) {
      await pause();
      const tx = TransactionBuilder.fromXdr(signedXdr, Networks.TESTNET);
      if (!sponsorable(tx, CONTRACT, welcomes)) {
        throw new UserError("Only Kajora Pools actions are paid for here.", 403);
      }
      const signer = Keypair.fromPublicKey(tx.source);
      if (!tx.signatures.some((each) => signer.verify(tx.hash(), signatureBytes(each)))) {
        throw new UserError("Bad signature", 502);
      }
      if (readCall(tx)) execute(tx.operations[0], tx.source);
      else add(tx.source, 2_000_000_000n);
      return Buffer.from(tx.hash()).toString("hex");
    },
    async house(name, method, args) {
      await pause();
      const source = people[name].publicKey();
      execute(reread(build(source, [callOperation(CONTRACT, method, args)])).operations[0], source);
      return "0".repeat(64);
    },
    async giveDollars(name, amount) {
      add(people[name].publicKey(), BigInt(amount));
    },
    houseCode: (name, poolId) => sha256(`${name}:${poolId}`),
  };
}

const signatureBytes = ({ signature }) => signature.value ?? signature;
