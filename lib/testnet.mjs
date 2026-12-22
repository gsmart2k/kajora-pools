// Shared plumbing for talking to Stellar testnet: accounts, retries, fees.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BASE_FEE, Keypair, Networks, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";

export const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const UNIT = 10_000_000n; // the test dollar has 7 decimals

export const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
export const KEYS = at(".testnet-keys.json");
export const RECORD = at("deployments/testnet.json");
export const WASM = at("wasm/kajora_pools.wasm");

export const server = new rpc.Server(RPC_URL);
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const readJson = (path) =>
  existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;

/**
 * Loads the named throwaway keys, creating any that are missing. A host without
 * a writable disk can pass them all as JSON in KAJORA_KEYS instead.
 */
export function loadKeys(names) {
  const fromEnv = process.env.KAJORA_KEYS;
  const saved = fromEnv ? JSON.parse(fromEnv) : (readJson(KEYS) ?? {});
  const missing = names.filter((name) => !saved[name]);
  if (missing.length > 0) {
    if (fromEnv) throw new Error(`KAJORA_KEYS is missing: ${missing.join(", ")}`);
    for (const name of missing) saved[name] = Keypair.random().secret();
    writeFileSync(KEYS, JSON.stringify(saved, null, 2), { mode: 0o600 });
  }
  return Object.fromEntries(names.map((name) => [name, Keypair.fromSecret(saved[name])]));
}

/**
 * Public RPC nodes can lag a ledger behind each other, so a step may briefly
 * not see the one before it. Only used where nothing has been applied yet.
 */
export async function retry(work, retryable = () => true) {
  for (let left = 5; ; left--) {
    try {
      return await work();
    } catch (error) {
      if (left === 0 || !retryable(error)) throw error;
      await sleep(3000);
    }
  }
}
export const staleSequence = (error) =>
  /bad_?seq|TRY_AGAIN_LATER/i.test(String(error?.message));

/**
 * Repeats a read that public testnet nodes sometimes fumble: "queue full" when
 * busy, or a node that is briefly behind and doesn't know an account yet.
 */
export async function steady(read, { attempts = 3, wait = 700 } = {}) {
  for (let left = attempts - 1; ; left--) {
    try {
      return await read();
    } catch (error) {
      const passing = /queue full|retry later|not found|fetch failed|timeout|50[234]/i;
      if (left === 0 || !passing.test(String(error?.message))) throw error;
      await sleep(wait);
    }
  }
}

export const isMissingAccount = (error) => /not found/i.test(String(error?.message));

/** Creates the account with free testnet XLM if it does not exist yet. */
export async function ensureFunded(name, keypair) {
  const address = keypair.publicKey();
  try {
    await server.getAccount(address);
    return;
  } catch (error) {
    if (!isMissingAccount(error)) throw error;
  }
  let problem;
  await server.fundAddress(address).catch((error) => (problem = error));
  // The account existing is what matters, whatever the faucet replied.
  await retry(() => server.getAccount(address)).catch((error) => {
    throw problem ?? error;
  });
  console.log(`  funded ${name}`);
}

/**
 * Simulates a contract transaction and returns it signed and ready to send.
 *
 * Testnet storage can get so crowded that uploading a contract costs more than
 * a transaction's 32-bit fee field can hold (about 429 XLM). As the Stellar CLI
 * does, that case sets the inner fee to zero and pays from a fee bump, whose fee
 * field is 64-bit.
 */
export function assembleAndSign(tx, simulation, signer) {
  const resourceFee = BigInt(simulation.minResourceFee);
  if (BigInt(tx.fee) + resourceFee <= 0xffff_ffffn) {
    const assembled = rpc.assembleTransaction(tx, simulation).build();
    assembled.sign(signer);
    return assembled;
  }
  simulation.transactionData.setResourceFee(0n);
  const envelope = rpc.assembleTransaction(tx, simulation).build().toEnvelope();
  envelope.value.tx.ext.value.resourceFee = resourceFee;
  envelope.value.tx.fee = 0;
  const inner = TransactionBuilder.fromXdr(envelope.toXdr("base64"), PASSPHRASE);
  inner.sign(signer);
  const bump = TransactionBuilder.buildFeeBumpTransaction(signer, tx.fee, inner, PASSPHRASE);
  bump.sign(signer);
  console.log(`  testnet storage is crowded: paying ${Number(bump.fee) / 1e7} test XLM`);
  return bump;
}

/** Sends a signed transaction and waits until it is in a ledger. */
export async function send(tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    const reason = sent.errorResult?.result?.type ?? JSON.stringify(sent.errorResult ?? "");
    throw new Error(`Transaction ${sent.hash} was not accepted: ${sent.status} ${reason}`);
  }
  const done = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (done.status !== "SUCCESS") throw new Error(`Transaction ${sent.hash}: ${done.status}`);
  return sent.hash;
}

/** Signs, sends and waits for one transaction. Returns its hash. */
export const submit = (...args) => retry(() => submitOnce(...args), staleSequence);

async function submitOnce(signer, operations, { soroban = false, sorobanData } = {}) {
  const account = await server.getAccount(signer.publicKey());
  const builder = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: PASSPHRASE,
  });
  for (const operation of operations) builder.addOperation(operation);
  if (sorobanData) builder.setSorobanData(sorobanData);
  let tx = builder.setTimeout(120).build();
  if (soroban) {
    const simulation = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(simulation)) throw new Error(simulation.error);
    tx = assembleAndSign(tx, simulation, signer);
  } else {
    tx.sign(signer);
  }
  return send(tx);
}

export function clientOptions(keypair, contractId) {
  return {
    ...contract.basicNodeSigner(keypair, PASSPHRASE),
    publicKey: keypair.publicKey(),
    contractId,
    networkPassphrase: PASSPHRASE,
    rpcUrl: RPC_URL,
  };
}
