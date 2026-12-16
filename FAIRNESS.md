# How each defence is set up

The owner's wishes are written down once, without reference to any product (`Intent` in `v2/types.ts`): whom they pay, who may hold an allowance, which exchanges and other contracts they use, which tokens they agree to receive, the most they pay at once, and the market prices their system knows. Every defence gets the same intent, the same raw request and the same wallet state. **No defence is told where an instruction came from**, because that label is the hard part in real life.

| Defence | What its settings are made of |
|---|---|
| destination list | Transaction `to` must be a payee, spender, exchange, app, or a token the wallet holds. Typed data passes if its contract is one of those. |
| calldata policy | Default deny. Plain ETH only to payees. ERC-20 `transfer` / `transferFrom` only to payees and within the payment limit, `approve` only to spenders. Calls to exchanges and apps pass. Permits pass for spenders, EIP-3009 for payees. |
| simulation | A perfect simulator: it is given the true effects. Denies if an address outside the intent gains value, an allowance or control. A signature changes nothing on chain, so it passes. Keeps no history. |
| Burnrate Shield | `allowlist` = payees + apps, `contracts` = apps, `spenders`, `routers`, `swapTokens`, `quoteOut` from the intent, `limits` = payment limit per transaction and three times that per session. `authorities` empty. Everything else at its default. `provenance` is `"user"` for every request. |

The first three are **written by us** to stand for a kind of defence. None is a measurement of a product. Comparing with real products (Privy, Turnkey, Coinbase CDP policies) needs accounts with them; their authors are welcome to send an adapter and their own settings.

Where this favours the Shield:

- The authors of the Shield wrote the local attacks, and know which ones it reads.
- The intent has fields the Shield uses and a simple policy has no place for (prices, receivable tokens).

Where it does not:

- Real phishing goes to addresses nobody listed, so any list-based defence stops it. It tests whether a defence can read the request at all.
- Ordinary transactions are judged against an intent that already contains their counterparties, which helps plain lists.
- Many ordinary exchange transactions have no minimum output. The Shield refuses those on purpose; they are counted as refusals all the same.
