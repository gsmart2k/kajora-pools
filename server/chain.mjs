// The server's view of Stellar testnet. `app.mjs` only uses the methods returned
// here, so tests can swap in a stand-in.

import { createHash } from "node:crypto";
import {
  Account,
  Address,
  Asset,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import {
  PASSPHRASE,
  UNIT,
  ensureFunded,
  isMissingAccount,
  retry,
  send,
  server,
  staleSequence,
  steady,
  submit,
} from "../lib/testnet.mjs";
import { callOperation, isUserCall, readCall } from "../shared/calls.mjs";
import { toMember, toPool } from "../shared/pools.mjs";
import { UserError, explainSimulation } from "./errors.mjs";

const INCLUSION_FEE = "10000";
/** The most the sponsor pays for one user action, in stroops (150 test XLM). */
const MAX_SPONSORED_FEE = 1_500_000_000n;
const WELCOME_DOLLARS = "200";
const RECENT_POOLS = 40;
const KEYS_PER_READ = 150;

export const HOUSE = ["sponsor", "issuer", "seller", "arbiter", "ada", "bola", "chidi"];

export function createChain({ people, record }) {
  const { contractId } = record;
  const contractAddress = new Address(contractId).toScAddress();
  const dollar = new Asset("KUSD", people.issuer.publicKey());
  const issuedWelcomes = new Set();

  // One account can only have one transaction in flight, so queue per signer.
  const queues = new Map();
  const inTurn = (name, work) => {
    const next = (queues.get(name) ?? Promise.resolve()).then(work, work);
    queues.set(name, next.catch(() => {}));
    return next;
  };

  const dataKey = (...parts) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: contractAddress,
        key: xdr.ScVal.scvVec(parts),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
  const symbol = (name) => nativeToScVal(name, { type: "symbol" });
  const u32 = (value) => nativeToScVal(value, { type: "u32" });

  /** Reads many contract entries at once, keyed by the ledger key's XDR. */
  async function readEntries(keys) {
    const found = new Map();
    for (let i = 0; i < keys.length; i += KEYS_PER_READ) {
      const page = keys.slice(i, i + KEYS_PER_READ);
      const { entries } = await steady(() => server.getLedgerEntries(...page));
      for (const entry of entries) {
        found.set(entry.key.toXdr("base64"), scValToNative(entry.val.value.val));
      }
    }
    return (key) => found.get(key.toXdr("base64"));
  }

  async function simulateCall(source, method, args) {
    const tx = new TransactionBuilder(source, { fee: INCLUSION_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(callOperation(contractId, method, args))
      .setTimeout(300)
      .build();
    const simulation = await steady(() => server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(simulation)) throw explainSimulation(simulation.error);
    return { tx, simulation };
  }

  const sponsorBump = (inner) => {
    const bump = TransactionBuilder.buildFeeBumpTransaction(
      people.sponsor,
      INCLUSION_FEE,
      inner,
      PASSPHRASE,
    );
    if (BigInt(bump.fee) > MAX_SPONSORED_FEE) {
      throw new UserError("Testnet is too expensive for that right now. Try again later.", 503);
    }
    bump.sign(people.sponsor);
    return bump;
  };

  async function poolCount() {
    // Only a simulation, so the account's real sequence number doesn't matter.
    const account = new Account(people.sponsor.publicKey(), "0");
    const { simulation } = await simulateCall(account, "pool_count", {});
    return Number(scValToNative(simulation.result.retval));
  }

  return {
    contractId,
    address: (name) => people[name].publicKey(),

    /** Makes sure every house account exists. */
    async start() {
      for (const name of HOUSE) await ensureFunded(name, people[name]);
      for (const name of ["seller", "ada", "bola", "chidi"]) {
        const line = await server
          .getTrustline(people[name].publicKey(), dollar)
          .catch(() => null);
        if (!line) await submit(people[name], [Operation.changeTrust({ asset: dollar })]);
      }
    },

    /** The most recent pools with everyone in them, newest first. */
    async readPools() {
      const count = await poolCount();
      const ids = Array.from({ length: Math.min(count, RECENT_POOLS) }, (_, i) => count - 1 - i);
      const poolKey = (id) => dataKey(symbol("Pool"), u32(id));
      const membersKey = (id) => dataKey(symbol("Members"), u32(id));
      const positionKey = (id, buyer) =>
        dataKey(symbol("Position"), u32(id), new Address(buyer).toScVal());

      const base = await readEntries(ids.flatMap((id) => [poolKey(id), membersKey(id)]));
      // Pools untouched for about a week are archived by testnet and drop out here.
      const live = ids.filter((id) => base(poolKey(id)));
      const buyers = (id) => base(membersKey(id)) ?? [];
      const positions = await readEntries(
        live.flatMap((id) => buyers(id).map((buyer) => positionKey(id, buyer))),
      );
      return live.map((id) => {
        const members = buyers(id)
          .map((buyer) => [buyer, positions(positionKey(id, buyer))])
          .filter(([, position]) => position)
          .map(([buyer, position]) => toMember(buyer, position));
        return toPool(id, base(poolKey(id)), members);
      });
    },

    async balance(address) {
      const line = await server.getTrustline(address, dollar).catch(() => null);
      return line ? String(line.balance) : null;
    },

    /**
     * Creates a new user's account and returns the one transaction they must
     * sign to accept test dollars, or null if they are already set up.
     */
    async welcome(address) {
      try {
        await steady(() => server.getAccount(address), { attempts: 2 });
      } catch (error) {
        if (!isMissingAccount(error)) throw error;
        await inTurn("sponsor", () =>
          submit(people.sponsor, [
            Operation.createAccount({ destination: address, startingBalance: "5" }),
          ]),
        );
      }
      const account = await retry(() => server.getAccount(address));
      if (await server.getTrustline(address, dollar).catch(() => null)) return null;

      const tx = new TransactionBuilder(account, {
        fee: INCLUSION_FEE,
        networkPassphrase: PASSPHRASE,
      })
        .addOperation(Operation.changeTrust({ asset: dollar }))
        .addOperation(
          Operation.payment({
            source: people.issuer.publicKey(),
            destination: address,
            asset: dollar,
            amount: WELCOME_DOLLARS,
          }),
        )
        .setTimeout(300)
        .build();
      issuedWelcomes.add(hashOf(tx));
      tx.sign(people.issuer);
      return tx.toXdr();
    },

    /** Builds a user's contract call, ready for them to check and sign. */
    async prepare(address, method, args) {
      const account = await steady(() => server.getAccount(address)).catch((error) => {
        throw isMissingAccount(error) ? new UserError("Sign in first.", 401) : error;
      });
      const { tx, simulation } = await simulateCall(account, method, args);
      return rpc.assembleTransaction(tx, simulation).build().toXdr();
    },

    /** Pays the network fee for a signed user transaction and sends it. */
    async sponsor(signedXdr) {
      let inner;
      try {
        inner = TransactionBuilder.fromXdr(signedXdr, PASSPHRASE);
      } catch {
        throw new UserError("That isn't a valid transaction.");
      }
      if (!sponsorable(inner, contractId, issuedWelcomes)) {
        throw new UserError("Only Kajora Pools actions are paid for here.", 403);
      }
      return send(sponsorBump(inner)).catch((error) => {
        console.error(error);
        throw staleSequence(error)
          ? new UserError("Your last action is still settling. Try again in a few seconds.", 409)
          : new UserError("The network didn't accept that. Nothing was taken. Try again.", 502);
      });
    },

    /** A contract call made and paid for by one of the house accounts. */
    house(name, method, args) {
      return inTurn(name, async () => {
        const account = await steady(() => server.getAccount(people[name].publicKey()));
        await simulateCall(account, method, args); // plain-language errors
        return submit(people[name], [callOperation(contractId, method, args)], { soroban: true });
      });
    },

    async giveDollars(name, amount) {
      await inTurn("issuer", () =>
        submit(people.issuer, [
          Operation.payment({
            destination: people[name].publicKey(),
            asset: dollar,
            amount: (Number(amount) / Number(UNIT)).toFixed(7),
          }),
        ]),
      );
    },

    /** House buyers derive their codes, so nothing extra has to be stored. */
    houseCode: (name, poolId) =>
      createHash("sha256")
        .update(`${people[name].secret()}:${contractId}:${poolId}`)
        .digest("hex"),
  };
}

const hashOf = (tx) => Buffer.from(tx.hash()).toString("hex");

/**
 * Decides whether the sponsor pays. It must be a signed, unmodified user call to
 * our contract, or a welcome transaction this server built itself.
 */
export function sponsorable(inner, contractId, issuedWelcomes = new Set()) {
  if (inner.innerTransaction || inner.signatures.length === 0) return false;
  if (issuedWelcomes.has(hashOf(inner))) return true;
  const call = readCall(inner);
  return (
    call !== null &&
    call.contractXdr === new Address(contractId).toScAddress().toXdr("base64") &&
    isUserCall(call.method) &&
    call.selfSigned
  );
}
