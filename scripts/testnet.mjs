// Deploys Kajora Pools to Stellar testnet and plays two real pools on it.
//
//   npm run testnet            deploy once, then run the demo (reuses the deployment)
//   npm run testnet -- --fresh deploy a new copy first
//
// Testnet only: the passphrase is hard-coded, and the keys it creates hold
// nothing of value. The settlement token is a test dollar (KUSD) issued here,
// not real USDC.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Asset, Operation, contract } from "@stellar/stellar-sdk";
import {
  EXPLORER,
  PASSPHRASE,
  RECORD,
  UNIT,
  WASM,
  at,
  clientOptions,
  ensureFunded,
  loadKeys,
  readJson,
  retry,
  sleep,
  staleSequence,
  submit,
} from "../lib/testnet.mjs";

const PRICE = 25n * UNIT;
const PEOPLE = ["issuer", "deployer", "seller", "arbiter", "ada", "bola", "chidi"];
const money = (units) => `$${(Number(units) / Number(UNIT)).toFixed(2)}`;

async function deploy(people, record) {
  console.log("\nDeploying");
  const asset = new Asset("KUSD", people.issuer.publicKey());
  const token = asset.contractId(PASSPHRASE);
  const save = (fields) => {
    Object.assign(record, fields);
    mkdirSync(at("deployments"), { recursive: true });
    writeFileSync(RECORD, JSON.stringify(record, null, 2) + "\n");
  };

  if (record.token !== token) {
    const hash = await submit(
      people.issuer,
      [Operation.createStellarAssetContract({ asset })],
      { soroban: true },
    );
    save({ network: "testnet", token, tokenAsset: `KUSD:${people.issuer.publicKey()}`, tokenTx: hash });
  }
  console.log(`  test dollar  ${token}`);

  const wasm = readFileSync(WASM);
  const wasmHash = createHash("sha256").update(wasm).digest("hex");
  if (record.wasmHash !== wasmHash) {
    const uploadTx = await submit(people.deployer, [Operation.uploadContractWasm({ wasm })], {
      soroban: true,
    });
    save({ wasmHash, uploadTx });
  }
  const { contractId: _, ...options } = clientOptions(people.deployer);
  const pending = await retry(() =>
    contract.Client.deploy({ token }, { ...options, wasmHash, format: "hex" }),
  );
  const sent = await pending.signAndSend();
  const contractId = sent.result.options.contractId;
  save({
    contractId,
    deployTx: sent.sendTransactionResponse.hash,
    deployedAt: new Date().toISOString(),
    explorer: `${EXPLORER}/contract/${contractId}`,
  });
  console.log(`  Kajora Pools ${contractId}`);
}

/** Gives everyone who touches the token a trustline, and buyers some of it. */
async function handOutTestDollars(people) {
  const asset = new Asset("KUSD", people.issuer.publicKey());
  for (const name of ["seller", "ada", "bola", "chidi"]) {
    await submit(people[name], [Operation.changeTrust({ asset })]);
  }
  await submit(
    people.issuer,
    ["ada", "bola", "chidi"].map((name) =>
      Operation.payment({ destination: people[name].publicKey(), asset, amount: "200" }),
    ),
  );
}

async function demo(people, record) {
  const spec = contract.Spec.fromWasm(readFileSync(WASM));
  const steps = [];
  const address = (name) => people[name].publicKey();

  /** Calls the contract as `who`, signs, waits, and logs the transaction. */
  const act = async (who, label, method, args) => {
    const client = new contract.Client(spec, clientOptions(people[who], record.contractId));
    const sent = await retry(async () => {
      const pending = await retry(async () => {
        const simulated = await client[method](args);
        if (simulated.result.isErr()) {
          throw new Error(`${label}: ${JSON.stringify(simulated.result.unwrapErr())}`);
        }
        return simulated;
      });
      return pending.signAndSend();
    }, staleSequence);
    const { hash } = sent.sendTransactionResponse;
    steps.push({ step: label, tx: hash });
    console.log(`  ${label}\n    ${EXPLORER}/tx/${hash}`);
    return sent.result.unwrap();
  };
  const look = async (method, args) => {
    const client = new contract.Client(spec, clientOptions(people.deployer, record.contractId));
    return retry(async () => (await client[method](args)).result.unwrap());
  };

  const newCode = () => {
    const code = randomBytes(32);
    return { code, hash: createHash("sha256").update(code).digest() };
  };
  const terms = (title, shares, fundSecs) => ({
    title,
    seller: address("seller"),
    arbiter: address("arbiter"),
    price: PRICE,
    shares,
    fund_by: BigInt(Math.floor(Date.now() / 1000) + fundSecs),
    ready_secs: 86_400n,
    pickup_secs: 86_400n,
    ruling_secs: 86_400n,
  });
  const expectState = async (pool_id, who, state) => {
    await retry(async () => {
      const position = await look("position", { pool_id, buyer: address(who) });
      if (Number(position.state) !== state) {
        throw new Error(`${who} should be in state ${state}, found ${position.state}`);
      }
    });
  };

  console.log("\nPool 1: half a cow, four shares, three buyers");
  const codes = { ada: newCode(), bola: newCode(), chidi: newCode() };
  const cow = await act("ada", "Ada opens the pool", "open", {
    creator: address("ada"),
    terms: terms("Half a cow, Mile 12 market", 4, 3600),
  });
  for (const [who, shares] of [["ada", 2], ["bola", 1], ["chidi", 1]]) {
    await act(who, `${who} locks ${money(PRICE * BigInt(shares))} for ${shares} share(s)`, "join", {
      pool_id: cow,
      buyer: address(who),
      shares,
      code_hash: codes[who].hash,
    });
  }
  await act("seller", "Seller marks the meat ready", "mark_ready", { pool_id: cow });
  for (const who of ["ada", "bola"]) {
    await act("seller", `Seller redeems ${who}'s code and is paid`, "redeem", {
      pool_id: cow,
      buyer: address(who),
      code: codes[who].code,
    });
    await expectState(cow, who, 2);
  }
  await act("chidi", "Chidi disputes his share", "dispute", {
    pool_id: cow,
    buyer: address("chidi"),
  });
  await act("arbiter", "Arbiter splits it 70/30 in Chidi's favour", "resolve", {
    pool_id: cow,
    buyer: address("chidi"),
    buyer_bps: 7000,
  });
  await expectState(cow, "chidi", 4);

  console.log("\nPool 2: a bag of rice that never fills");
  const rice = await act("bola", "Bola opens a pool with a two-minute deadline", "open", {
    creator: address("bola"),
    terms: terms("50kg bag of rice", 5, 120),
  });
  await act("bola", "Bola locks $25.00", "join", {
    pool_id: rice,
    buyer: address("bola"),
    shares: 1,
    code_hash: newCode().hash,
  });
  process.stdout.write("  waiting for the deadline to pass");
  for (let tries = 0; ; tries++) {
    const { phase } = await look("pool", { pool_id: rice });
    if (Number(phase) === 1) break;
    if (tries > 40) throw new Error("The pool deadline did not pass in time");
    process.stdout.write(".");
    await sleep(5000);
  }
  console.log();
  await act("bola", "Bola takes the money back", "refund", {
    pool_id: rice,
    buyer: address("bola"),
  });
  await expectState(rice, "bola", 3);

  record.demo = { ranAt: new Date().toISOString(), pools: [cow, rice], steps };
  writeFileSync(RECORD, JSON.stringify(record, null, 2) + "\n");
}

async function main() {
  const fresh = process.argv.includes("--fresh");
  const people = loadKeys(PEOPLE);
  console.log("Accounts");
  for (const name of PEOPLE) await ensureFunded(name, people[name]);

  const record = (!fresh && readJson(RECORD)) || {};
  if (record.contractId) console.log(`\nUsing the existing deployment ${record.contractId}`);
  else await deploy(people, record);

  await handOutTestDollars(people);
  await demo(people, record);
  console.log(`\nAll steps confirmed on testnet.\n${EXPLORER}/contract/${record.contractId}`);
}

main().catch((error) => {
  console.error(`\nStopped: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
