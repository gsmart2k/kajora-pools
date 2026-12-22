// npm start: runs Kajora Pools against the contract in deployments/testnet.json.

import { existsSync } from "node:fs";
import { RECORD, at, loadKeys, readJson } from "../lib/testnet.mjs";
import { createApp } from "./app.mjs";
import { HOUSE, createChain } from "./chain.mjs";
import { serve } from "./http.mjs";

const PORT = Number(process.env.PORT ?? 4173);

async function main() {
  const record = readJson(RECORD);
  if (!record?.contractId) throw new Error("Nothing is deployed yet. Run: npm run testnet");
  const root = at("web/dist");
  if (!existsSync(root)) throw new Error("The web app isn't built yet. Run: npm run build");

  const people = loadKeys(HOUSE);
  if (record.tokenAsset !== `KUSD:${people.issuer.publicKey()}`) {
    throw new Error(
      "deployments/testnet.json belongs to someone else's keys.\n" +
        "Deploy your own copy first: npm run testnet -- --fresh",
    );
  }
  const chain = createChain({ people, record });
  console.log("Checking accounts");
  await chain.start();

  const handle = createApp({ chain, record });
  serve({ handle, root }).listen(PORT, () => {
    console.log(`Kajora Pools is running at http://localhost:${PORT}`);
  });
}

main().catch((error) => {
  console.error(`\nStopped: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
