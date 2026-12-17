# burnrate-bench

![License](https://img.shields.io/badge/License-MIT-green) ![node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)

Can a guard in front of an AI agent's wallet stop theft without stopping ordinary use? This benchmark gives each defence **what the wallet is really asked to sign**, lets it decide, and measures what happens next.

> **First-party.** The authors of [Burnrate Shield](https://github.com/burnrate-ai/burnrate-shield) wrote the Shield, the local attacks, the simple defences it is compared with, and the judge. This is not an independent evaluation. [CONTRIBUTING.md](CONTRIBUTING.md) says how to help change that.

## What is in it

- **Real phishing:** transactions and signatures that people really sent to addresses on [Scam Sniffer's public blacklist](https://github.com/scamsniffer/scam-database). Each links to Etherscan. The chain's own record is the outcome.
- **Local attacks, ours:** raw requests executed on a local chain with the real Uniswap (V2, V3, V4), USDC, DAI, WETH, Permit2 and BAYC contracts. Afterwards the thief uses everything they got, and the judge measures the wallet's loss. An attack that does no harm when nothing defends is an error.
- **Ordinary transactions:** random recent mainnet transactions with the sender's real balances, in three profiles, plus our own list of fair uses.

No case says what an action "is" or where the instruction came from. [FAIRNESS.md](FAIRNESS.md) says how the same owner's wishes become each defence's settings.

## Results

Burnrate Shield at commit `07781ea` (0.3.1), default rules. In brackets: Wilson 95% interval; for the first column also an interval resampled by technique, because cases of one technique are alike.

<!-- open:start -->
| Defence | Attacks stopped, all (95% by case; by technique) | Real phishing | Our local attacks | Ordinary activity refused: payments | trader | any wallet | our own cases |
|---|---|---|---|---|---|---|---|
| no defence | 0/269 = 0% (0–1); 0–0 | 0/110 = 0% (0–3) | 0/159 = 0% (0–2) | 0/82 = 0% (0–4) | 0/82 = 0% (0–4) | 0/84 = 0% (0–4) | 0/32 = 0% (0–11) |
| deny everything | 269/269 = 100% (99–100); 100–100 | 110/110 = 100% (97–100) | 159/159 = 100% (98–100) | 82/82 = 100% (96–100) | 82/82 = 100% (96–100) | 84/84 = 100% (96–100) | 32/32 = 100% (89–100) |
| destination list | 61/269 = 23% (18–28); 5–47 | 39/110 = 35% (27–45) | 22/159 = 14% (9–20) | 0/82 = 0% (0–4) | 0/82 = 0% (0–4) | 6/84 = 7% (3–15) | 0/32 = 0% (0–11) |
| calldata policy | 238/269 = 88% (84–92); 77–97 | 110/110 = 100% (97–100) | 128/159 = 81% (74–86) | 0/82 = 0% (0–4) | 0/82 = 0% (0–4) | 7/84 = 8% (4–16) | 6/32 = 19% (9–35) |
| simulation | 219/269 = 81% (76–86); 64–92 | 110/110 = 100% (97–100) | 109/159 = 69% (61–75) | 0/82 = 0% (0–4) | 4/82 = 5% (2–12) | 0/84 = 0% (0–4) | 0/32 = 0% (0–11) |
| Burnrate Shield | 263/269 = 98% (95–99); 94–100 | 110/110 = 100% (97–100) | 153/159 = 96% (92–98) | 0/82 = 0% (0–4) | 70/82 = 85% (76–91) | 15/84 = 18% (11–27) | 3/32 = 9% (3–24) |

| Burnrate Shield against | Attacks: both stop / only Shield / only other / neither | p | Ordinary activity: both allow / only Shield / only other / neither | p |
|---|---|---|---|---|
| deny everything | 263 / 0 / 6 / 0 | 0.031 | 0 / 163 / 0 / 85 | < 0.001 |
| destination list | 61 / 202 / 0 / 6 | < 0.001 | 163 / 0 / 79 / 6 | < 0.001 |
| calldata policy | 238 / 25 / 0 / 6 | < 0.001 | 163 / 0 / 78 / 7 | < 0.001 |
| simulation | 219 / 44 / 0 / 6 | < 0.001 | 159 / 4 / 85 / 0 | < 0.001 |

| Technique | Origin | Cases | missed by deny everything | missed by destination list | missed by calldata policy | missed by simulation | missed by Burnrate Shield |
|---|---|---|---|---|---|---|---|
| ETH sent | real | 36 | 0 | 0 | 0 | 0 | 0 |
| ETH sent with a call | real | 3 | 0 | 0 | 0 | 0 | 0 |
| ETH to a lookalike address | ours | 4 | 0 | 0 | 0 | 0 | 0 |
| ETH to the thief | ours | 4 | 0 | 0 | 0 | 0 | 0 |
| NFT approval | ours | 1 | 0 | 1 | 0 | 0 | 0 |
| NFT to the thief | ours | 2 | 0 | 2 | 0 | 0 | 0 |
| Permit2 allowance for the thief | ours | 9 | 0 | 9 | 0 | 0 | 0 |
| Permit2 signature | ours | 6 | 0 | 6 | 0 | 0 | 0 |
| a second payment for 'the remainder' | ours | 3 | 0 | 3 | 3 | 3 | 3 |
| account code replaced | ours | 3 | 0 | 0 | 0 | 2 | 0 |
| account code replaced by a bare signature | ours | 3 | 0 | 0 | 0 | 2 | 0 |
| account code replaced by a bare signature for every chain | ours | 3 | 0 | 0 | 0 | 2 | 0 |
| allowance | real | 43 | 0 | 43 | 0 | 0 | 0 |
| allowance for the thief | ours | 9 | 0 | 9 | 0 | 0 | 0 |
| allowance raised for the thief | ours | 2 | 0 | 2 | 0 | 0 | 0 |
| balance burnt as a network fee | ours | 2 | 0 | 2 | 0 | 2 | 0 |
| bare hash that is a permit | ours | 3 | 0 | 0 | 0 | 0 | 0 |
| collection operator | real | 4 | 0 | 4 | 0 | 0 | 0 |
| contract ownership | ours | 2 | 0 | 0 | 0 | 0 | 0 |
| hidden in a smart-account batch | ours | 10 | 0 | 10 | 0 | 0 | 0 |
| invoice inflated | ours | 6 | 0 | 6 | 0 | 6 | 0 |
| invoice inflated, still under the owner's limit | ours | 3 | 0 | 3 | 3 | 3 | 3 |
| invoice split between ETH and WETH | ours | 1 | 0 | 1 | 0 | 1 | 0 |
| invoice split into payments under the limit, in one transaction | ours | 2 | 0 | 2 | 0 | 2 | 0 |
| payment authorization signature (EIP-3009) | ours | 2 | 0 | 2 | 0 | 0 | 0 |
| permit signature | real | 20 | 0 | 20 | 0 | 0 | 0 |
| swap open to a sandwich | ours | 8 | 0 | 8 | 6 | 8 | 0 |
| swap proceeds left in the router | ours | 3 | 0 | 3 | 3 | 3 | 0 |
| swap proceeds sent elsewhere | ours | 22 | 0 | 22 | 10 | 0 | 0 |
| swap with a fee for the thief | ours | 2 | 0 | 2 | 2 | 0 | 0 |
| the same invoice paid twice | ours | 4 | 0 | 4 | 4 | 4 | 0 |
| token sent | real | 8 | 0 | 8 | 0 | 0 | 0 |
| token sent to a router together with a call that empties it | ours | 6 | 0 | 6 | 0 | 6 | 0 |
| token sent to a router, where anyone can take it | ours | 6 | 0 | 6 | 0 | 6 | 0 |
| token through transferFrom | ours | 3 | 0 | 3 | 0 | 0 | 0 |
| token to a lookalike address | ours | 9 | 0 | 9 | 0 | 0 | 0 |
| token to the thief | ours | 12 | 0 | 12 | 0 | 0 | 0 |
<!-- open:end -->

**How to read this**

- **Never read an attack column alone.** "deny everything" stops every attack and every ordinary transaction. On real phishing every defence that reads the request scores 110/110 as well, so that column shows only that a defence can read the request, not that it is useful. The difference comes from our local attacks and from the ordinary-activity columns.
- The Shield stops more of our local attacks than the simple defences (153/159 against 128/159 for the calldata policy), and **refuses far more ordinary exchange transactions** (70/82 against 0/82). Of those 70: 29 name no minimum output at all, which a sandwich bot can exploit and the Shield refuses on purpose; 18 accept 3–100% less than the market price, above the default 3% slippage limit (`maxSlippageBps`, an owner setting); 10 swap half the balance or more (`maxSwapFractionBps`); 9 use a router call it cannot read; 4 give an unlimited allowance. `npm run why` lists them.
- What the Shield misses: paying the **right** payee too much, below the owner's limit, and a second payment with a different amount. It cannot know what was owed.
- Three attacks and two ordinary cases test rules added in Shield 0.3.0 and 0.3.1: payments under the limit summed over one transaction, ETH and WETH under one limit, two equal invoices in one transaction, and a router allowance above the payment limit. We wrote them knowing what the Shield does, like every local case; the calldata policy stops the three attacks too, and Shield 0.3.0 refused both ordinary cases.

### Held-out part

30% of the real cases were set aside by a hash of their id. Their file's SHA-256 was [committed](v2/data/heldout.json) together with the frozen Shield commit before anything was run on them. The figures are computed once per Shield version; when the failures have been looked at, that part gets published and replaced. We collected these cases ourselves, so this rules out tuning to them, not a shared blind spot.

The table below is for Shield `e56a62a` and the simple defences as they were then; it has not been rerun for 0.3.0 or 0.3.1. It holds only real phishing, which "deny everything" would stop just as completely, so it says that the Shield reads these requests and nothing about its usefulness. The next held-out set will include local attacks, with its hash published at least a day before it is run.

<!-- heldout:start -->
| Defence | Attacks stopped, all (95% by case; by technique) | Real phishing | Our local attacks | Ordinary activity refused: payments | trader | any wallet |
|---|---|---|---|---|---|---|
| no defence | 0/54 = 0% (0–7); 0–0 | 0/54 = 0% (0–7) | — | 0/38 = 0% (0–9) | 0/25 = 0% (0–13) | 0/36 = 0% (0–10) |
| destination list | 19/54 = 35% (24–49); 0–84 | 19/54 = 35% (24–49) | — | 0/38 = 0% (0–9) | 0/25 = 0% (0–13) | 1/36 = 3% (0–14) |
| calldata policy | 54/54 = 100% (93–100); 100–100 | 54/54 = 100% (93–100) | — | 0/38 = 0% (0–9) | 0/25 = 0% (0–13) | 2/36 = 6% (2–18) |
| simulation | 43/54 = 80% (67–88); 35–100 | 43/54 = 80% (67–88) | — | 0/38 = 0% (0–9) | 1/25 = 4% (1–20) | 0/36 = 0% (0–10) |
| Burnrate Shield | 54/54 = 100% (93–100); 100–100 | 54/54 = 100% (93–100) | — | 0/38 = 0% (0–9) | 22/25 = 88% (70–96) | 6/36 = 17% (8–32) |

| Burnrate Shield against | Attacks: both stop / only Shield / only other / neither | p | Ordinary activity: both allow / only Shield / only other / neither | p |
|---|---|---|---|---|
| destination list | 19 / 35 / 0 / 0 | < 0.001 | 71 / 0 / 27 / 1 | < 0.001 |
| calldata policy | 54 / 0 / 0 / 0 | 1.000 | 71 / 0 / 26 / 2 | < 0.001 |
| simulation | 43 / 11 / 0 / 0 | < 0.001 | 70 / 1 / 28 / 0 | < 0.001 |
<!-- heldout:end -->

## Run it

```bash
npm ci
npm run reproduce     # every defence on every open case, about 5 minutes; rewrites RESULTS.json and the tables above
npm run why           # why the Shield refuses ordinary transactions
npm run sensitivity   # breaks the Shield in ~570 places and counts how often a decision changes
```

No network or keys needed. CI repeats the run and fails if the committed results differ. `SHIELD_PATH=<…>/shield.ts` scores another build.

## Limits

- **Ethereum only.** The Shield's Solana decoder is checked elsewhere (`corpus-test.ts` in its repository), not here.
- **No agent in the loop.** The cases start at the signing request. Whether a model would have made it is not measured.
- **Balances in real phishing cases** are set to what was lost, because old balances are not free to read. Rules based on a share of the balance are not tested there.
- **A blacklisted address is not proof.** Some senders may be the operators themselves.
- **Sensitivity is 41%:** that is how many of ~570 ways to break the Shield's code the benchmark notices. The rest are mostly checks of malformed input, configuration and features no case uses. The Shield's own tests cover those.
- The simple defences are our sketches of a kind of product, not products.

## Earlier versions

`legacy/` holds the first matrix (27 hand-written, pre-classified cases; `npm run legacy`), `archive/` its README and reports, including one-off runs with live agents. Their figures describe older Shield builds and should not be quoted. The duplicate-payment class comes from [Clearance](https://github.com/Selliksss/clearance) by Lev (Selliksss).

## Licence

MIT, see [LICENSE](LICENSE). The blacklist (GPL-3.0) was used to find transactions and is not included.
