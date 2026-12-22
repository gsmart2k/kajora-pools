<img src="web/public/logo.svg" alt="Kajora logo: a K cut into three tickets" width="140">

# Kajora Pools

Strangers split one bulk purchase, and nobody has to hold the money.

**Try it: [kajora-pools.onrender.com](https://kajora-pools.onrender.com)** (free hosting, so
the first visit can take about a minute to wake up)

**Watch it: [50-second video](https://youtu.be/sqYh-ez2kIY)**

Open **Half a cow**, lock a share, then use the **Demo** buttons to have the others play
their part. It takes about a minute and needs no wallet, no XLM and no real money.

Half a cow costs less per kilo than two kilos of beef, but buying it means
finding other buyers and trusting one of them with everyone's cash. Kajora Pools
puts that cash in a Soroban contract on Stellar instead.

Built for Stellar Hacks: Full Orbit (December 2026).

## How a pool works

1. **Open.** Anyone opens a pool: item, seller, arbiter, share price, number of
   shares and deadlines. None of it can change afterwards.
2. **Join.** Buyers lock payment for their shares. They can leave with a full
   refund until the pool fills.
3. **Ready.** Once every share is sold, the seller gets the goods and marks them
   ready, which starts the pickup window.
4. **Collect.** Each buyer shows a secret pickup code at handover. The code pays
   the seller for that buyer's shares only, so a no-show never blocks the rest.

| If this happens | The money goes to |
| --- | --- |
| The pool does not fill in time | Buyers |
| The pool is cancelled | Buyers who have not been settled yet |
| The seller misses the ready deadline | Buyers who have not collected |
| A buyer hands over their code | Seller |
| A buyer neither collects nor disputes in the pickup window | Seller |
| A buyer disputes in the pickup window | Split decided by the arbiter |
| The arbiter does not rule in time | The buyer who disputed |

## Status

- **Live on Stellar testnet:**
  [`CAXHBYJQN2FAK2SWIHA5ILVVUSVNTF74BIAX2FMBRACEUJTZN3UPOP2D`](https://stellar.expert/explorer/testnet/contract/CAXHBYJQN2FAK2SWIHA5ILVVUSVNTF74BIAX2FMBRACEUJTZN3UPOP2D)
- **Working:** the contract, the web app with passkey sign-in and sponsored fees, and
  their tests. Two pools were also played by script; every transaction hash is in
  `deployments/testnet.json`.
- **Demo stand-ins:** Musa, Ada, Bola, Chidi and the demo arbiter are house accounts
  run by the server, so one person can try a whole pool. They use the same public
  contract calls as everyone else, and only act in Musa's pools.
- **Not real money:** pools settle in KUSD, a test dollar issued by this project.
- **Not audited.**

## How to run

The live link above is the quickest way. To run your own copy you need Node 22.12 or
later, and nothing else.

```sh
npm install
npm run testnet -- --fresh   # deploys your own copy to testnet, about 4 minutes
npm start                    # http://localhost:4173
```

The deploy step gives your copy its own throwaway keys, because the keys behind the
deployment above are not in this repository. It uses free testnet XLM.

Then, in the app: open **Half a cow**, lock a share, and use the **Demo** buttons to
have the others play their part. Your ticket appears once the goods are ready.

To look around with no network at all, run the app against an in-memory chain:

```sh
npm run build && node test/fake-server.mjs   # http://localhost:4174
```

Run the tests:

```sh
npm test      # server, signing checks and deadlines
cargo test    # contract (Rust 1.91 or later)
```

Rebuild the contract (needs the
[Stellar CLI](https://developers.stellar.org/docs/tools/cli)):

```sh
rustup target add wasm32v1-none
stellar contract build --out-dir wasm
```

A different Rust build can produce a different wasm hash from the committed file.

## How the app is built

| Folder | What it does |
| --- | --- |
| `contracts/kajora-pools` | The Soroban contract and its tests |
| `web` | React app. Holds the user's key, checks and signs every transaction |
| `server` | Prepares transactions, pays network fees, reads the chain, runs the demo accounts |
| `shared` | Contract encoding and pool rules used by both sides |
| `scripts`, `lib` | Deployment, the scripted demo and testnet plumbing |

- **Passkey accounts.** The account key and every pickup code are derived from a secret
  the passkey itself produces (WebAuthn PRF). It is never stored or sent, and a synced
  passkey opens the same account on another device. Browsers without PRF can use a
  throwaway account kept on the device.
- **The browser doesn't trust the server.** The server builds each transaction, but the
  browser decodes it and refuses to sign unless the contract, method and every argument
  match what the user chose.
- **The server can't spend anyone's money.** It wraps the signed transaction in a fee
  bump and pays the fee, and only for Kajora Pools calls.
- **Any phone is a scanner.** A ticket's QR is a link, so a seller scans it with the
  normal camera and needs no account. The code sits after the `#`, so it isn't sent when
  the page loads.

## Design notes

- **Codes are 32 random bytes, not a PIN.** Only the code's SHA-256 is public. A
  six-digit PIN could be guessed from its hash in moments, and the seller could
  then collect without delivering. The app shows the code as a QR.
- **A leaked code cannot be stolen for cash.** `redeem` only ever pays the seller,
  so buyers should reveal the code only once they have the goods.
- **No payout loops.** Each position settles in its own call, so one account that
  cannot receive funds cannot freeze a pool.
- **No admin, fee or upgrade path.** The settlement token is fixed at deployment,
  so nobody can open a pool in a fake token.
- **No prepaid storage rent.** Entries keep the network's default lifetime, so a
  buyer never pays to store a pool for months. An archived entry is restored by the
  next call that needs it, so funds stay reachable.
- **Deadlines take effect on their own.** The stage is worked out from the ledger
  clock every time.

## Known limits

- The arbiter is trusted to rule fairly. Buyers can see who it is before joining,
  but the contract cannot tell whether the arbiter and seller are colluding.
- A seller can mark goods ready when they are not. Buyers are protected only if
  they dispute within the pickup window.
- Testnet archives data nobody touches for about a week. `npm run extend` keeps the
  contract awake for longer.
- If the arbiter never rules, the disputing buyer is refunded in full, even if the
  dispute was unfair. Sellers should choose an arbiter who will respond.
- A buyer who loses their code can still collect if the seller agrees to wait for
  the pickup window to close and be paid as a no-show.
- A pool has at most 50 shares, and each window lasts 1 minute to 30 days.

## Tests

`cargo test` runs 25 contract tests: every path in the table above, early and late calls
at the exact deadline, missing signatures, and a randomized run of 3,000 calls that checks
after each one that the contract holds exactly what it owes.

`npm test` runs 9 tests of the server and the shared code, including which transactions the
sponsor refuses to pay for and which ones the browser refuses to sign.

## License

MIT
