// Keeps the deployed contract awake on testnet.
//
//   npm run extend            make sure it lasts at least 21 more days
//   npm run extend -- 14      the same, for 14 days
//
// Testnet only keeps contract data for about a week by default, and charges a
// lot of test XLM to keep it longer. Each run pays from a fresh faucet account.

import { Contract, Keypair, Operation, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { RECORD, ensureFunded, readJson, server, submit } from "../lib/testnet.mjs";

const LEDGERS_PER_DAY = 17_280;

async function main() {
  const days = Number(process.argv[2] ?? 21);
  if (!(days >= 1 && days <= 170)) throw new Error("Days must be between 1 and 170");
  const record = readJson(RECORD);
  if (!record?.contractId) throw new Error("Nothing is deployed yet. Run: npm run testnet");

  const code = xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: new xdr.Hash(Buffer.from(record.wasmHash, "hex")) }),
  );
  const keys = [
    ["Kajora Pools", new Contract(record.contractId).getFootprint()],
    ["test dollar", new Contract(record.token).getFootprint()],
    ["contract code", code],
  ];
  const { latestLedger, entries } = await server.getLedgerEntries(...keys.map(([, key]) => key));
  if (entries.length < keys.length) {
    throw new Error("Part of the contract is already archived. Run: npm run testnet -- --fresh");
  }
  const left = Math.min(...entries.map((entry) => entry.liveUntilLedgerSeq - latestLedger));
  console.log(`The contract has about ${(left / LEDGERS_PER_DAY).toFixed(1)} days left`);

  const extendTo = Math.round(days * LEDGERS_PER_DAY);
  if (left >= extendTo) {
    console.log("That is already long enough");
    return;
  }
  const payer = Keypair.random();
  await ensureFunded("a payer for the storage fee", payer);
  const hash = await submit(payer, [Operation.extendFootprintTtl({ extendTo })], {
    soroban: true,
    sorobanData: new SorobanDataBuilder().setReadOnly(keys.map(([, key]) => key)).build(),
  });
  console.log(`Extended to ${days} days from now: ${hash}`);
}

main().catch((error) => {
  console.error(`\nStopped: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
