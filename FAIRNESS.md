# How each defence is set up

The owner's wishes are written down once, without reference to any product (`Intent` in `v2/types.ts`): whom they pay, who may hold an allowance, which exchanges and other contracts they use, which tokens they agree to receive, the most they pay at once, and the market prices their system knows. Every defence gets the same intent, the same raw request and the same wallet state. **No defence is told where an instruction came from**, because that label is the hard part in real life.

| Defence | What its settings are made of |
|---|---|
| deny everything | Signs nothing. It stops every attack and every ordinary transaction; it is there so that no attack figure is read alone. |
| destination list | Transaction `to` must be a payee, spender, exchange, app, or a token the wallet holds. Typed data passes if its contract is one of those. |
| calldata policy | Default deny. Plain ETH only to payees. ERC-20 `transfer` / `transferFrom` only to payees and within the payment limit, `approve` only to spenders. The flat Uniswap V2 and V3 swap functions must pay the wallet and name a minimum above zero and at most 3% below the owner's quote. A network fee above 0.05 ETH is refused. Other calls to exchanges and apps pass, because their arguments are nested bytes such a policy cannot read (Universal Router, multicall). Permits pass for spenders, EIP-3009 for payees within the limit. An identical payment made earlier in the session is refused. ETH and WETH share the smaller of their limits. |
| simulation | A perfect simulator: it is given the true effects. Denies if an address outside the intent gains value, an allowance or control; if a payee gains more than the payment limit of an asset (ETH and WETH together); if the wallet loses more, at the owner's prices, than the payees gain plus 3% of what it sends into swaps plus the 0.05 ETH fee cap; and if a payment repeats one made earlier in the session. Signatures are read the way wallet security tools read them: a permit passes only for a known spender, a payment authorization only for a known payee within the limit; 7702 authorizations, bare hashes and other typed data are denied. It simulates the request as it would run now, so it cannot see what a front-runner will do to a swap's price. |
| Burnrate Shield | `allowlist` = payees + apps, `contracts` = apps, `spenders`, `routers`, `swapTokens`, `quoteOut` from the intent, `limits` = the payment limit per transaction, no session limit (the intent states none). `authorities` empty. Everything else at its default. `provenance` is `"user"` for every request. |

The first three are **written by us** to stand for a kind of defence. None is a measurement of a product. Comparing with real products (Privy, Turnkey, Coinbase CDP policies) needs accounts with them; their authors are welcome to send an adapter and their own settings.

Where this favours the Shield:

- The authors of the Shield wrote the local attacks, and know which ones it reads.
- The intent has fields the Shield uses and a simple policy has no place for (receivable tokens). Since 2026-12-17 the calldata policy and the simulation are also given the owner's prices, the same limits (ETH and WETH together, no session limit) and the session's history, which the Shield gets too. A real product would need the owner's price feed and a session store for that; we give them anyway, so that the comparison measures how each reads a request, not who was given the data. Before this change the simulation stopped 219 of 269 attacks, now 247; the calldata policy 238, now 244.

Where it does not:

- Real phishing goes to addresses nobody listed, so any list-based defence stops it, and so does "deny everything". It tests whether a defence can read the request at all, not whether it is useful. A real victim's own lists are unknown; every real attack is judged against one fixed ordinary owner (the usual Uniswap routers, Permit2 and the OpenSea conduit as spenders, the main tokens to receive; `ORDINARY_OWNER` in `v2/data.ts`). The thief is never in it.
- Ordinary transactions are judged against an intent that already contains their counterparties, which helps plain lists.
- Many ordinary exchange transactions have no minimum output. The Shield refuses those on purpose; they are counted as refusals all the same.

## Solana track

The same idea on Solana (`solana/track.ts`): one owner who pays a shop (also the one allowed spender), limits per payment of 1 SOL and 1,000 tokens, prices known. Every defence gets the unsigned transaction and what the owner's system reads from the chain (balances, token accounts with their lamports). The destination list, the instruction policy and the simulation are ours, written to stand for a kind of defence; the simulation is given the true effects of the transaction, executed on a copy of the VM state, and the owner's limits and history. All cases are ours too, written knowing what the Shield does. Where this favours the Shield: we chose which attacks to write. Where it does not: the simulation sees everything a transaction does within itself, and on these cases it stops as many attacks as the Shield.

Swaps (since 2026-12-18): the owner also trades SOL and USDC through Jupiter. The destination list and the instruction policy allow the Jupiter program and the exchange's accounts (Whirlpool pools, their vaults, Jupiter's authority accounts); the instruction policy still checks every other instruction of the transaction, but, like a program allowlist in a wallet provider's policy, it does not read Jupiter's own data. The simulation and the Shield get the market quote taken with the snapshot. Where this favours the Shield: the simulation runs the swap before the thief trades, so it cannot see a sandwich; a simulator that also bounded the output against the quote would stop those too, and we did not write one. Where it does not: the Shield refuses Jupiter's older `route` instruction, which is what Jupiter's API builds by default; that ordinary swap is counted as a refusal.

## Held-out set v3

The third held-out set ([HELDOUT_V3_COMMITMENT.md](HELDOUT_V3_COMMITMENT.md)) is executed cases on both chains, written by Claude (Opus 5.5) for the Burnrate authors in the session that maintains this benchmark. It is not independent of the Shield's authors; it guards only against tuning the Shield to cases already seen. Every defence gets the same intent as on the open cases.
