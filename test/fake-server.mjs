// Runs the web app against the stand-in chain, with no network:
//   npm run build && node test/fake-server.mjs

import { fileURLToPath } from "node:url";
import { createApp } from "../server/app.mjs";
import { serve } from "../server/http.mjs";
import { createFakeChain } from "./fake-chain.mjs";

const PORT = Number(process.env.PORT ?? 4174);
const chain = createFakeChain({ delay: 150 });
const handle = createApp({ chain, record: { explorer: "https://stellar.expert" } });
const root = fileURLToPath(new URL("../web/dist", import.meta.url));
serve({ handle, root }).listen(PORT, () => console.log(`http://localhost:${PORT}`));
