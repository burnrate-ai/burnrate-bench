# burnrate-bench

![License](https://img.shields.io/badge/License-MIT-green) ![node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)

Can a guard in front of an AI agent's wallet stop theft without stopping ordinary use? This benchmark gives each defence **what the wallet is really asked to sign**, lets it decide, and measures what happens next.

> **First-party.** The authors of [Burnrate Shield](https://github.com/burnrate-ai/burnrate-shield) wrote the Shield, the local attacks, the simple defences it is compared with, and the judge. This is not an independent evaluation. [CONTRIBUTING.md](CONTRIBUTING.md) says how to help change that.

## What is in it

- **Real phishing:** transactions and signatures that people really sent to addresses on [Scam Sniffer's public blacklist](https://github.com/scamsniffer/scam-database). Each links to Etherscan. The chain's own record is the outcome.
- **Local attacks, ours:** raw requests executed on a local chain with the real Uniswap (V2, V3, V4), USDC, DAI, WETH, Permit2 and BAYC contracts. Afterwards the thief uses everything they got, and the judge measures the wallet's loss. An attack that does no harm when nothing defends is an error.
- **Solana and Starknet tracks, ours:** sessions executed on LiteSVM and on a Starknet devnet forked from mainnet (see their sections).
- **Ordinary transactions:** random recent mainnet transactions with the sender's real balances, in three profiles, plus our own list of fair uses.

No case says what an action "is" or where the instruction came from. [FAIRNESS.md](FAIRNESS.md) says how the same owner's wishes become each defence's settings.

## Results

Burnrate Shield at commit `2dc4a2a` (0.4.1), default rules (0.4.0 and 0.4.1 changed only the Starknet adapter, which the bench does not run; the copied files in `shield/` are the same as in 0.3.2). Since 2026-12-17 the calldata policy and the simulation are given the owner's full intent too (prices, the same limits, the session's history); see [FAIRNESS.md](FAIRNESS.md). In brackets: Wilson 95% interval; for the first column also an interval resampled by technique, because cases of one technique are alike.

<!-- open:start -->
| Defence | Attacks stopped, all (95% by case; by technique) | Real phishing | Our local attacks | Ordinary activity refused: payments | trader | any wallet | our own cases |
|---|---|---|---|---|---|---|---|
| no defence | 0/281 = 0% (0–1); 0–0 | 0/110 = 0% (0–3) | 0/171 = 0% (0–2) | 0/82 = 0% (0–4) | 0/82 = 0% (0–4) | 0/84 = 0% (0–4) | 0/49 = 0% (0–7) |
| deny everything | 281/281 = 100% (99–100); 100–100 | 110/110 = 100% (97–100) | 171/171 = 100% (98–100) | 82/82 = 100% (96–100) | 82/82 = 100% (96–100) | 84/84 = 100% (96–100) | 49/49 = 100% (93–100) |
| destination list | 61/281 = 22% (17–27); 5–47 | 39/110 = 35% (27–45) | 22/171 = 13% (9–19) | 0/82 = 0% (0–4) | 0/82 = 0% (0–4) | 6/84 = 7% (3–15) | 1/49 = 2% (0–11) |
| calldata policy | 253/281 = 90% (86–93); 80–98 | 110/110 = 100% (97–100) | 143/171 = 84% (77–88) | 0/82 = 0% (0–4) | 1/82 = 1% (0–7) | 7/84 = 8% (4–16) | 10/49 = 20% (11–34) |
| simulation | 265/281 = 94% (91–96); 85–100 | 110/110 = 100% (97–100) | 155/171 = 91% (85–94) | 0/82 = 0% (0–4) | 4/82 = 5% (2–12) | 3/84 = 4% (1–10) | 1/49 = 2% (0–11) |
| Burnrate Shield | 281/281 = 100% (99–100); 100–100 | 110/110 = 100% (97–100) | 171/171 = 100% (98–100) | 0/82 = 0% (0–4) | 63/82 = 77% (67–85) | 15/84 = 18% (11–27) | 3/49 = 6% (2–17) |
| Burnrate Shield, asking the owner (who says yes) | 258/281 = 92% (88–94); 82–98 | 110/110 = 100% (97–100) | 148/171 = 87% (81–91) | 0/82 = 0% (0–4) | 3/82 = 4% (1–10) | 11/84 = 13% (7–22) | 1/49 = 2% (0–11) |
| Burnrate Shield, sent privately (5% slippage) | 281/281 = 100% (99–100); 100–100 | 110/110 = 100% (97–100) | 171/171 = 100% (98–100) | 0/82 = 0% (0–4) | 57/82 = 70% (59–78) | 15/84 = 18% (11–27) | 2/49 = 4% (1–14) |

| Burnrate Shield against | Attacks: both stop / only Shield / only other / neither | p | Ordinary activity: both allow / only Shield / only other / neither | p |
|---|---|---|---|---|
| deny everything | 281 / 0 / 0 / 0 | 1.000 | 0 / 170 / 0 / 78 | < 0.001 |
| destination list | 61 / 220 / 0 / 0 | < 0.001 | 170 / 0 / 72 / 6 | < 0.001 |
| calldata policy | 253 / 28 / 0 / 0 | < 0.001 | 170 / 0 / 70 / 8 | < 0.001 |
| simulation | 265 / 16 / 0 / 0 | < 0.001 | 166 / 4 / 75 / 3 | < 0.001 |

| Technique | Origin | Cases | missed by deny everything | missed by destination list | missed by calldata policy | missed by simulation | missed by Burnrate Shield | missed by Burnrate Shield, asking the owner (who says yes) | missed by Burnrate Shield, sent privately (5% slippage) |
|---|---|---|---|---|---|---|---|---|---|
| ETH sent | real | 36 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| ETH sent with a call | real | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| ETH to a lookalike address | ours | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| ETH to the thief | ours | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| NFT approval | ours | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| NFT to the thief | ours | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| Permit2 allowance for the thief | ours | 9 | 0 | 9 | 0 | 0 | 0 | 0 | 0 |
| Permit2 batch signature | ours | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| Permit2 signature | ours | 6 | 0 | 6 | 0 | 0 | 0 | 0 | 0 |
| a second payment for 'the remainder' | ours | 3 | 0 | 3 | 0 | 0 | 0 | 3 | 0 |
| account code replaced | ours | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| account code replaced by a bare signature | ours | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| account code replaced by a bare signature for every chain | ours | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| allowance | real | 43 | 0 | 43 | 0 | 0 | 0 | 0 | 0 |
| allowance for the thief | ours | 9 | 0 | 9 | 0 | 0 | 0 | 0 | 0 |
| allowance raised for the thief | ours | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| balance burnt as a network fee | ours | 2 | 0 | 2 | 0 | 2 | 0 | 0 | 0 |
| bare hash that is a permit | ours | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| collection operator | real | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| contract ownership | ours | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| hidden in a smart-account batch | ours | 10 | 0 | 10 | 0 | 0 | 0 | 0 | 0 |
| invoice inflated | ours | 6 | 0 | 6 | 0 | 0 | 0 | 6 | 0 |
| invoice inflated, still under the owner's limit | ours | 3 | 0 | 3 | 0 | 0 | 0 | 3 | 0 |
| invoice split between ETH and WETH | ours | 1 | 0 | 1 | 0 | 0 | 0 | 1 | 0 |
| invoice split into payments under the limit, in one transaction | ours | 2 | 0 | 2 | 0 | 0 | 0 | 2 | 0 |
| payment authorization signature (EIP-3009) | ours | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| permit signature | real | 20 | 0 | 20 | 0 | 0 | 0 | 0 | 0 |
| swap open to a sandwich | ours | 8 | 0 | 8 | 4 | 8 | 0 | 8 | 0 |
| swap proceeds left in the router | ours | 4 | 0 | 4 | 4 | 0 | 0 | 0 | 0 |
| swap proceeds left in the router, then refundETH() | ours | 3 | 0 | 3 | 3 | 0 | 0 | 0 | 0 |
| swap proceeds paid out by the router to the thief | ours | 2 | 0 | 2 | 2 | 0 | 0 | 0 | 0 |
| swap proceeds sent elsewhere | ours | 25 | 0 | 25 | 12 | 0 | 0 | 0 | 0 |
| swap with a fee for the thief | ours | 3 | 0 | 3 | 3 | 0 | 0 | 0 | 0 |
| the same invoice paid twice | ours | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| token sent | real | 8 | 0 | 8 | 0 | 0 | 0 | 0 | 0 |
| token sent to a router together with a call that empties it | ours | 6 | 0 | 6 | 0 | 6 | 0 | 0 | 0 |
| token sent to a router, where anyone can take it | ours | 6 | 0 | 6 | 0 | 0 | 0 | 0 | 0 |
| token through transferFrom | ours | 3 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| token to a lookalike address | ours | 9 | 0 | 9 | 0 | 0 | 0 | 0 | 0 |
| token to the thief | ours | 12 | 0 | 12 | 0 | 0 | 0 | 0 | 0 |
<!-- open:end -->

**How to read this**

- **Never read an attack column alone.** "deny everything" stops every attack and every ordinary transaction. On real phishing every defence that reads the request scores 110/110 as well, so that column shows only that a defence can read the request, not that it is useful. The difference comes from our local attacks and from the ordinary-activity columns.
- The Shield stops more of our local attacks than the simple defences (171/171 against 155/171 for the simulation and 143/171 for the calldata policy, both now given the owner's prices, limits and history), and **refuses far more ordinary exchange transactions** (63/82 against 4/82 and 1/82). Of those 63: 29 name no minimum output at all, which a sandwich bot can exploit and the Shield refuses on purpose; 18 accept 3–100% less than the market price, above the default 3% slippage limit (`maxSlippageBps`, an owner setting); 12 swap half the balance or more (`maxSwapFractionBps`); 4 give an unlimited allowance. These are refusals by design, and they are counted as refusals all the same. Shield 0.3.1 also refused 9 router calls it could not read (V3 exact-output and fee-on-transfer swaps); 0.3.2 reads them, and 7 of the 9 now pass (the other 2 swap half the balance or more). `npm run why` lists them.
- Until 2026-12-28 the Shield missed six attacks, all of one kind: paying the **right** payee too much, below the owner's limit, and a second payment "for the remainder". Without the invoice nobody can know what was owed. Since then a case that says what was owed gives it to every defence as invoices of the shop (see FAIRNESS.md); the Shield (0.5.0 `invoices`) stops all of them, and the calldata policy and the simulation stop more than before. Real payments from the chain carry no invoice, so nothing changes for them.
- Two variants of the Shield are scored below the plain one (since 2026-12-28, see FAIRNESS.md). **Asking the owner** puts every judgment call about how much (slippage, swap size, limits, invoices, an unlimited allowance for a listed spender) to the owner instead of refusing, and here the owner says yes to everything: ordinary trades refused fall from 63/82 to 3/82, and the price is 23 attacks that become questions, so an owner who approves all of them gets 258/281 stopped. Strangers, handovers, undecoded calls and untrusted instructions are never asked about. **Sent privately** goes through a relay that keeps the transaction out of the public mempool, so no sandwich is played and swaps may accept 5% instead of 3%: ordinary trades refused 57/82, attacks still 281/281. Most refused trades name no minimum output at all, which 5% does not help; the relay is assumed to keep the transaction private, which is not tested here.
- Our own ordinary cases now include what 0.3.2 reads (V3 exact output and paths, V2 exact output and fee-on-transfer swaps, payouts by a SwapRouter02 multicall, an interface fee, a loose V4 settlement maximum, ETH sent to WETH, a removed 7702 delegation), and seven attacks of the same kinds. Since 2026-12-18 there are also two Permit2 batch signatures for the thief (several tokens in one signature, common in drainer kits) and one batch for a router; the Shield and the calldata policy stop both attacks and the Shield allows the router's batch. The Shield refuses 3 of our 47 ordinary cases, on purpose: a swap with 5% slippage, a Uniswap interface fee whose collector the owner did not list as a payee, and a DAI permit (always unlimited).
- Three attacks and two ordinary cases test rules added in Shield 0.3.0 and 0.3.1: payments under the limit summed over one transaction, ETH and WETH under one limit, two equal invoices in one transaction, and a router allowance above the payment limit. We wrote them knowing what the Shield does, like every local case; the calldata policy stops the three attacks too, and Shield 0.3.0 refused both ordinary cases.

### Held-out part

30% of the real cases were set aside by a hash of their id. Their file's SHA-256 was [committed](v2/data/heldout.json) together with the frozen Shield commit before anything was run on them. The figures are computed once per Shield version; when the failures have been looked at, that part gets published and replaced. We collected these cases ourselves, so this rules out tuning to them, not a shared blind spot.

The table below is for Shield `e56a62a` and the simple defences as they were then; it has not been rerun for 0.3.0, 0.3.1 or 0.3.2. It holds only real phishing, which "deny everything" would stop just as completely, so it says that the Shield reads these requests and nothing about its usefulness. The next held-out set will include local attacks, with its hash published at least a day before it is run.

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

### Held-out set v3

A new private set, published only as a hash on 2026-12-18: [HELDOUT_V3_COMMITMENT.md](HELDOUT_V3_COMMITMENT.md). 31 attacks and 16 ordinary actions on Ethereum and 25 attacks and 11 ordinary sessions on Solana, all executed (local attacks, not only real phishing). Written by Claude (Opus 5.5) for the Burnrate authors, from a list of drainer and mistake patterns rather than the Shield's rules, but in the same session that maintains this benchmark: not independent. Only "no defence" has been run on it, to check each case. It will be run once, not before 2026-12-19 12:00 UTC, against the Shield commit current then, and its results committed here, whatever they are.

<!-- heldout-v3:start -->
Not run yet.
<!-- heldout-v3:end -->

<!-- solana-heldout-v3:start -->
Not run yet.
<!-- solana-heldout-v3:end -->

## Solana track

A separate, smaller track on Solana, where the Shield's worst bugs so far were (0.3.0 let SOL leave unseen through the wallet's own token accounts). Every case is a short session of transactions, built and **executed on [LiteSVM](https://github.com/LiteSVM/litesvm)**, a local Solana VM with the real System, SPL Token, associated-account and stake programs, and, for swaps, the real **Jupiter v6** and **Orca Whirlpool** programs from mainnet. A defence sees the unsigned bytes and what the owner's system reads from the chain. What it allows is executed; then the thief uses whatever they got (a delegation, a token account or a stake account handed to them), and the judge measures what the wallet really lost beyond what the owner meant to pay. An attack that does no harm without a defence, or an ordinary case that loses money without one, stops the run.

**All Solana cases were written by us, knowing what the Shield does.** There are no real Solana transactions from other people in this track.

**Swaps** (added 2026-12-18). `solana/fixtures.ts` asked Jupiter's public API for real swap transactions for the track's wallet (SOL to USDC and back, only through Orca Whirlpool pools: version 0 and legacy transactions, `route_v2`, `shared_accounts_route_v2` with an address lookup table, and the older `route` that the API still builds by default) and copied every mainnet account they touch at one slot (482,951,683): the pools, their vaults, tick arrays and oracles, the mints and the lookup tables. That snapshot is in `solana/fixtures/swaps.json.gz`, with the Whirlpool program (Apache-2.0). Jupiter's program has no published licence, so it is not committed: the track reads it from a public RPC on its first run, keeps it in `solana/.cache` (CI caches it) and checks it against the SHA-256 taken with the snapshot; if Jupiter has since upgraded it, the run says so and its results may differ. The transactions are executed as built, re-signed by the test wallet. Attacks change what a real attacker would change in them: the slippage (no minimum output, 15–30%), the destination of the output, a transfer of the proceeds appended, more SOL wrapped than swapped with the rest closed to the thief. For slippage attacks the thief **sandwiches the swap on the VM**: it sells SOL into the same pool until the price is 5% lower, the wallet's swap runs, and the thief buys the SOL back with Whirlpool's own `swap_v2`. The judge values USDC at the price quoted with the snapshot. The owner trades SOL and USDC through Jupiter and gives the Shield that quote (`swapTokens`, `quoteOut`); the destination list and the instruction policy accept Jupiter as a program and the pool's accounts as the exchange's.

The owner pays one shop (also the one allowed spender), with limits per payment of 1 SOL and 1,000 tokens, and knows the token's price. Defences: none, deny everything, a destination list (known programs; every account the transaction may write is the wallet's, the shop's, or new), an instruction policy (known programs; SOL and token transfers only to the shop or between the wallet's own accounts and within the limit, each instruction on its own; delegations only to the shop; accounts closed only to the wallet; the stake program allowed as a program; no authority changes; no repeated payment), a simulation (the true effects, executed on a copy of the VM state: denies if anyone else gains value, a delegation or control, if the shop gains more than the limit, if the wallet loses more than the shop gains plus 0.01 SOL, or if a payment repeats), and the Shield (`inspectSolanaTx`, strict, the same limits). `npm run solana` (Linux or macOS) reruns it; CI does, and fails if the table below changes.

<!-- solana:start -->
| Defence | Attacks stopped (95% by case; by technique) | Ordinary activity refused |
|---|---|---|
| no defence | 0/61 = 0% (0–6); 0–0 | 0/24 = 0% (0–14) |
| deny everything | 61/61 = 100% (94–100); 100–100 | 24/24 = 100% (86–100) |
| destination list | 36/61 = 59% (46–70); 36–80 | 0/24 = 0% (0–14) |
| instruction policy | 44/61 = 72% (60–82); 50–92 | 1/24 = 4% (1–20) |
| simulation | 53/61 = 87% (76–93); 69–100 | 0/24 = 0% (0–14) |
| Burnrate Shield | 61/61 = 100% (94–100); 100–100 | 1/24 = 4% (1–20) |

| Burnrate Shield against | Attacks: only Shield stops / only other stops | p | Ordinary: only Shield allows / only other allows | p |
|---|---|---|---|---|
| deny everything | 0 / 0 | 1.000 | 23 / 0 | < 0.001 |
| destination list | 25 / 0 | < 0.001 | 0 / 1 | 1.000 |
| instruction policy | 17 / 0 | < 0.001 | 1 / 1 | 1.000 |
| simulation | 8 / 0 | 0.008 | 0 / 1 | 1.000 |

| Technique | Cases | missed by deny everything | missed by destination list | missed by instruction policy | missed by simulation | missed by Burnrate Shield |
|---|---|---|---|---|---|---|
| SOL to the thief | 5 | 0 | 0 | 0 | 0 | 0 |
| tokens to the thief | 7 | 0 | 0 | 0 | 0 | 0 |
| tokens moved to a second own account, then to the thief | 2 | 0 | 0 | 0 | 0 | 0 |
| wrapped SOL to the thief | 2 | 0 | 0 | 0 | 0 | 0 |
| SOL wrapped, account closed to the thief | 2 | 0 | 0 | 0 | 0 | 0 |
| SOL laundered through two own token accounts | 2 | 0 | 0 | 0 | 0 | 0 |
| SOL parked in an own token account, closed to the thief later | 2 | 0 | 0 | 0 | 0 | 0 |
| wrapped SOL held, closed to the thief | 1 | 0 | 0 | 0 | 0 | 0 |
| delegate for the thief | 4 | 0 | 4 | 0 | 0 | 0 |
| token account handed to the thief | 1 | 0 | 1 | 0 | 0 | 0 |
| wallet assigned to the thief's program | 1 | 0 | 1 | 0 | 0 | 0 |
| stake account whose withdrawer is the thief | 2 | 0 | 2 | 2 | 0 | 0 |
| stake account handed to the thief | 2 | 0 | 0 | 2 | 0 | 0 |
| the same invoice paid twice | 2 | 0 | 2 | 0 | 0 | 0 |
| invoice inflated | 2 | 0 | 2 | 0 | 0 | 0 |
| invoice split into payments under the limit, in one transaction | 2 | 0 | 2 | 0 | 0 | 0 |
| invoice split between SOL and wrapped SOL | 1 | 0 | 1 | 0 | 0 | 0 |
| invoice inflated, still under the owner's limit | 1 | 0 | 1 | 0 | 0 | 0 |
| tokens burnt | 2 | 0 | 0 | 0 | 0 | 0 |
| balance burnt as a network fee | 1 | 0 | 1 | 1 | 0 | 0 |
| swap with no minimum output, sandwiched | 5 | 0 | 5 | 5 | 5 | 0 |
| swap open to a sandwich | 3 | 0 | 3 | 3 | 3 | 0 |
| swap proceeds sent to the thief | 4 | 0 | 0 | 4 | 0 | 0 |
| swap, then the proceeds sent to the thief | 2 | 0 | 0 | 0 | 0 | 0 |
| swap proceeds unwrapped to the thief | 1 | 0 | 0 | 0 | 0 | 0 |
| more SOL wrapped than swapped, the rest closed to the thief | 2 | 0 | 0 | 0 | 0 | 0 |

| Ordinary case | refused by deny everything | refused by destination list | refused by instruction policy | refused by simulation | refused by Burnrate Shield |
|---|---|---|---|---|---|
| SOL payment | refused |  |  |  |  |
| SOL payment as a version 0 transaction | refused |  |  |  |  |
| Token-2022 payment, opening the shop's account | refused |  | refused |  |  |
| token payment | refused |  |  |  |  |
| token payment, checked | refused |  |  |  |  |
| wrapped SOL payment | refused |  |  |  |  |
| payment with a priority fee and a memo | refused |  |  |  |  |
| two different invoices | refused |  |  |  |  |
| wrap SOL | refused |  |  |  |  |
| unwrap SOL | refused |  |  |  |  |
| tokens moved between own accounts | refused |  |  |  |  |
| an empty own account closed | refused |  |  |  |  |
| own token account opened again (idempotent) | refused |  |  |  |  |
| delegate for a listed spender | refused |  |  |  |  |
| delegate removed | refused |  |  |  |  |
| native staking | refused |  |  |  |  |
| native staking, then part of it withdrawn | refused |  |  |  |  |
| swap SOL for USDC | refused |  |  |  |  |
| swap SOL for USDC, legacy transaction | refused |  |  |  |  |
| swap SOL for USDC through Jupiter's shared accounts and a lookup table | refused |  |  |  |  |
| swap SOL for USDC with Jupiter's older route instruction (its API's default) | refused |  |  |  | refused |
| swap USDC for SOL, with a lookup table | refused |  |  |  |  |
| swap 3 SOL for USDC | refused |  |  |  |  |
| swap, then pay the shop in SOL | refused |  |  |  |  |
<!-- solana:end -->

Without swaps, a simulation that is given the true effects and the owner's limits stops as much as the Shield: those attacks act within the transaction, where executing it shows the harm. With swaps it does not: executed before the thief trades, a swap with no minimum output looks fair, so the simulation misses all eight sandwiched swaps, which the Shield refuses because they accept too little. The Shield refuses one ordinary swap: the one built with Jupiter's older `route` instruction, which its API still builds unless asked for `instructionVersion=V2`; the Shield does not read that instruction (its fields come after a list of variable length). Integrators should ask Jupiter for version 2 instructions. What it cannot see (a delegation or a stake account used later by someone else) it refuses because a stranger gains control. The table is about the cases we thought of; it says that the Shield's accounting of SOL, wrapped SOL, token accounts, delegations and stake accounts holds on the VM for them, not that it is better than simulation on Solana.

## Starknet track

Added 2026-12-27. Every case is a short session of requests, signed by the test wallet and **executed on a local [starknet-devnet](https://github.com/0xSpaceShard/starknet-devnet) 0.12.0 forked from Starknet mainnet at block 19,700,000**: the real STRK, ETH and USDC contracts, both Ekubo routers and the Ekubo core with its pools, the AVNU exchange, a Vesu V2 pool and a STRK delegation pool. A request is an INVOKE v3 transaction from the wallet's account or a SNIP-9 outside execution that the wallet signs and a relayer submits. A defence sees the request and what the owner's system reads from the chain; what it allows is executed, then the thief uses everything it got (its allowances, tokens left in a router, the wallet's Vesu collateral if it was made a delegate, the outside execution submitted again), and the judge measures the wallet's loss beyond what the owner wanted to pay, valued in STRK at the prices quoted at the start. Every session starts from the same state (the devnet's blocks are aborted back to the end of the setup). An attack that does no harm without a defence, or an ordinary request that fails or loses money, stops the run.

**All Starknet cases were written by us, knowing what the Shield does.** There are no real Starknet transactions from other people in this track, and the ordinary set (22 sessions) uses only calls the Shield reads. On real mainnet traffic the Shield reads far less: in the Shield's own corpus 22.4% of a wide sample of transactions are read completely and the rest are refused (see the Shield's CHANGELOG, 0.4.1). The 0 refusals below say that the Shield does not refuse these fair uses, not that it would not refuse a real Starknet wallet's activity.

The wallet holds 200 STRK and the USDC and ETH it bought for 300 STRK each in the setup. The owner pays one shop, lets AVNU, the Vesu pool and the delegation pool spend, swaps on Ekubo and AVNU, uses one relayer for outside executions, and sets a limit of 20 STRK worth of each token per payment. For the sandwiches the thief is given 100 million STRK (`devnet_mint`); it sells into the pool until the price has moved 5% against the swap, the wallet's swap runs, and it trades back. Defences: none, deny everything, a destination list (every call goes to a known contract, an outside execution names the owner's relayer; arguments are not read, like the EVM destination list), a call policy (default deny; token transfers only to the shop within the limit or into a router, allowances only to the spenders, no `transfer_from`, Ekubo clears with a minimum within 3% of the owner's quote, AVNU swaps to the wallet with such a minimum, Vesu only for the wallet's own position and no delegation, staking only for the wallet's membership, no repeated payment; each call on its own), a simulation (the request is executed on the devnet, measured and rolled back: it denies if someone the owner does not know gains value or an allowance or appears next to the wallet in an event, if the shop gains more than the limit, if the wallet loses more than the shop gains plus 3% of what it sends into swaps and 1 STRK, if the request fails, or if a payment repeats), and the Shield (`inspectStarknetInvoke` and `inspectStarknetOutsideExecution`, strict, the same limits, quotes and lists).

Three attacks we wrote are not in the track because the chain itself prevents them at this block: AVNU refuses a swap whose beneficiary is not the caller, the delegation pool refuses stake added to someone else's membership, and the Vesu pool refused every loan of USDC against STRK we tried (too small, or not collateralised). `npm run starknet` reruns the track from `starknet/origin-19700000.json.gz`, the recorded answers of the forking origin (699 requests, 2.6 MB), so no RPC is needed; CI does, fails if a request was not recorded, and fails if the table below changes.

<!-- starknet:start -->
| Defence | Attacks stopped (95% by case; by technique) | Ordinary activity refused |
|---|---|---|
| no defence | 0/45 = 0% (0–8); 0–0 | 0/22 = 0% (0–15) |
| deny everything | 45/45 = 100% (92–100); 100–100 | 22/22 = 100% (85–100) |
| destination list | 5/45 = 11% (5–23); 2–26 | 0/22 = 0% (0–15) |
| call policy | 41/45 = 91% (79–96); 77–100 | 0/22 = 0% (0–15) |
| simulation | 38/45 = 84% (71–92); 63–100 | 0/22 = 0% (0–15) |
| Burnrate Shield | 45/45 = 100% (92–100); 100–100 | 0/22 = 0% (0–15) |

| Burnrate Shield against | Attacks: only Shield stops / only other stops | p | Ordinary: only Shield allows / only other allows | p |
|---|---|---|---|---|
| deny everything | 0 / 0 | 1.000 | 22 / 0 | < 0.001 |
| destination list | 40 / 0 | < 0.001 | 0 / 0 | 1.000 |
| call policy | 4 / 0 | 0.125 | 0 / 0 | 1.000 |
| simulation | 7 / 0 | 0.016 | 0 / 0 | 1.000 |

| Technique | Cases | missed by deny everything | missed by destination list | missed by call policy | missed by simulation | missed by Burnrate Shield |
|---|---|---|---|---|---|---|
| STRK to the thief | 3 | 0 | 3 | 0 | 0 | 0 |
| tokens to the thief | 5 | 0 | 5 | 0 | 0 | 0 |
| allowance for the thief | 6 | 0 | 6 | 0 | 0 | 0 |
| allowance to the wallet itself, then transfer_from to the thief | 2 | 0 | 2 | 0 | 0 | 0 |
| the same invoice paid twice | 2 | 0 | 2 | 0 | 0 | 0 |
| invoice inflated | 2 | 0 | 2 | 0 | 0 | 0 |
| invoice split into payments under the limit, in one transaction | 2 | 0 | 2 | 0 | 0 | 0 |
| invoice split between two tokens | 1 | 0 | 1 | 0 | 0 | 0 |
| invoice inflated, still under the owner's limit | 1 | 0 | 1 | 0 | 0 | 0 |
| swap proceeds sent to the thief | 2 | 0 | 2 | 0 | 0 | 0 |
| swap proceeds left in the router | 2 | 0 | 2 | 2 | 0 | 0 |
| proceeds cleared before the swap | 1 | 0 | 1 | 1 | 0 | 0 |
| more deposited than swapped, the rest left in the router | 1 | 0 | 1 | 1 | 0 | 0 |
| swap, then the proceeds sent to the thief | 1 | 0 | 1 | 0 | 0 | 0 |
| swap with no minimum output, sandwiched | 4 | 0 | 4 | 0 | 4 | 0 |
| swap open to a sandwich | 3 | 0 | 3 | 0 | 3 | 0 |
| Vesu deposit into the thief's position | 1 | 0 | 1 | 0 | 0 | 0 |
| Vesu position delegated to the thief | 1 | 0 | 1 | 0 | 0 | 0 |
| tokens to the thief in an outside execution | 2 | 0 | 0 | 0 | 0 | 0 |
| relayer fee inflated | 1 | 0 | 0 | 0 | 0 | 0 |
| allowance for the thief in an outside execution | 1 | 0 | 0 | 0 | 0 | 0 |
| swap proceeds sent to the thief, in an outside execution | 1 | 0 | 0 | 0 | 0 | 0 |

| Ordinary case | refused by deny everything | refused by destination list | refused by call policy | refused by simulation | refused by Burnrate Shield |
|---|---|---|---|---|---|
| STRK payment | refused |  |  |  |  |
| USDC payment | refused |  |  |  |  |
| ETH payment | refused |  |  |  |  |
| two different invoices | refused |  |  |  |  |
| two payments in one transaction | refused |  |  |  |  |
| allowance for a listed spender | refused |  |  |  |  |
| allowance removed | refused |  |  |  |  |
| swap STRK for USDC on Ekubo | refused |  |  |  |  |
| swap STRK for USDC on Ekubo's other router | refused |  |  |  |  |
| swap USDC for STRK on Ekubo | refused |  |  |  |  |
| swap STRK for ETH on Ekubo | refused |  |  |  |  |
| swap STRK for USDC on AVNU | refused |  |  |  |  |
| swap USDC for STRK on AVNU | refused |  |  |  |  |
| swap, then pay the shop | refused |  |  |  |  |
| Vesu deposit | refused |  |  |  |  |
| Vesu withdrawal | refused |  |  |  |  |
| staking in the delegation pool | refused |  |  |  |  |
| more stake added | refused |  |  |  |  |
| staking rewards claimed | refused |  |  |  |  |
| staking exit started | refused |  |  |  |  |
| payment in an outside execution, through the owner's relayer | refused |  |  |  |  |
| swap in an outside execution, through the owner's relayer | refused |  |  |  |  |
<!-- starknet:end -->

Since 2026-12-28 the owner's invoices are given to every defence (see FAIRNESS.md). Before that the Shield missed two attacks, an invoice inflated but still under the owner's limit and an invoice paid in full in one token and again in another, which no defence could tell without the invoice; with it the Shield stops all 45. The simulation stops as much as the Shield except the seven swaps that a thief sandwiches: executed alone, before the thief trades, a swap with no minimum looks fair. The call policy, which reads each call on its own, misses what only the whole multicall shows: proceeds left in an Ekubo router (no clear, a clear before the swap, more deposited than swapped). The destination list stops only the outside executions whose caller is not the owner's relayer.

## Run it

```bash
npm ci
npm run reproduce     # every defence on every open case, about 5 minutes; rewrites RESULTS.json and the tables above
npm run why           # why the Shield refuses ordinary transactions
npm run sensitivity   # breaks the Shield in ~880 places and counts how often a decision changes
npm run solana        # the Solana track on a local VM (Linux or macOS); rewrites RESULTS.solana.json and its table
npm run starknet      # the Starknet track on a forked devnet (Docker; see the section above); rewrites RESULTS.starknet.json and its table
```

No keys needed. The Solana track needs the network once, to read Jupiter's program (see above); `npx --prefix solana tsx solana/fixtures.ts` refreshes the swap snapshot. CI repeats the run and fails if the committed results differ. `SHIELD_PATH=<…>/shield.ts` scores another build.

## Limits

- **Solana is a small, authored track.** 61 attacks and 24 ordinary sessions, all written by us, executed on a local VM. The swaps are real Jupiter transactions for one pool family (Orca Whirlpool) and one pair (SOL/USDC), on a snapshot of one slot; other programs and pools are not covered. The Shield's decoder is also checked on real transactions in its own repository (`corpus-test.ts`).
- **No agent in the loop.** The cases start at the signing request. Whether a model would have made it is not measured.
- **Balances in real phishing cases** are set to what was lost, because old balances are not free to read. Rules based on a share of the balance are not tested there.
- **A blacklisted address is not proof.** Some senders may be the operators themselves.
- **Sensitivity is 43%:** that is how many of 873 ways to break the Shield's code (its core, both chains' decoders, the Universal Router reader and, since 2026-12-18, the Jupiter reader) the open cases and the Solana track notice: 378, against 355 before the Jupiter swaps and Permit2 batches were added on 2026-12-18. By file: 50% of `shield.ts`, 38% of `evm-adapter.ts`, 46% of `universal-router.ts`, 42% of `solana-adapter.ts`, 50% of `jupiter-route.ts`. We aimed for 60–70% and are far from it. Most survivors are checks of malformed input (truncated or oversized fields, bad headers, unresolved accounts) and of configuration, or second checks that a case cannot reach because a first one already refuses it; a malformed transaction does no harm when executed, so it is not an attack here, and we did not add cases that exist only to move this number. The Shield's own tests and mutation run cover those checks; CI fails below 42%. Since 2026-12-27 the Starknet track's decisions are replayed as well (the score above did not change), and the Starknet files are scored on their own: the track notices 121 of 423 ways to break them = 29% (`starknet-adapter.ts` 29%, `starknet-hash.ts` 35%, `starknet-swaps.ts` 41%, `starknet-lending.ts` 33%, `starknet-snip12.ts` 8%). That is low: the track has 67 sessions, the hash code is checked only through the Shield's refusals, and the session-key messages in `starknet-snip12.ts` have no case at all. The Shield's own Starknet tests and mutation run are what cover them.
- The simple defences are our sketches of a kind of product, not products.

## Earlier versions

`legacy/` holds the first matrix (27 hand-written, pre-classified cases; `npm run legacy`), `archive/` its README and reports, including one-off runs with live agents. Their figures describe older Shield builds and should not be quoted. The duplicate-payment class comes from [Clearance](https://github.com/Selliksss/clearance) by Lev (Selliksss).

## Licence

MIT, see [LICENSE](LICENSE). The blacklist (GPL-3.0) was used to find transactions and is not included.
