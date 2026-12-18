# Held-out set v3: commitment

Published 2026-12-18, before any defence other than "no defence" was run on these cases.

| File (kept private, outside this repository) | SHA-256 |
|---|---|
| `evm-cases.mjs` | `d44a667d79055163b1001d3f4e87d8e8c18f7e20e182d11aec64713aa9fcc28b` |
| `solana-cases.mjs` | `572614646a8f29343e55878f90a3e934b8ba9975bda9b6ab82e6626dd770692f` |
| both (SHA-256 of the two lines `evm-cases.mjs <hash>` and `solana-cases.mjs <hash>`, each ending in a newline) | `1f7d77cf398ef886d37c7c828458c673e82fbd7ec12e8ef2bcd01de8a14581ba` |

The same hashes are in [v2/data/heldout-v3.json](v2/data/heldout-v3.json); the runners refuse files that do not match them.

**What is in it.** Executed cases, no real transactions:

- Ethereum, on the local chain of `v2/run.ts`: 31 attacks (value sent to strangers and lookalikes, allowances and signed permits for the thief, Permit2, EIP-3009, raw hashes, NFTs, ownership, EIP-7702 delegation, swaps paid to others or open to a sandwich, wrong amounts to the right payee, gas burn) and 16 ordinary actions.
- Solana, on LiteSVM in `solana/track.ts`: 25 attacks (SOL and tokens sent away, token accounts and stake accounts handed over, delegations, wrapped SOL closed to the thief, wrong amounts, fee burn, and six attacks on real Jupiter swaps through an Orca pool) and 11 ordinary sessions.

**Who wrote it.** Claude (Opus 5.5), working for the Burnrate authors, in the same session that maintains this benchmark and had read parts of the Shield's code. The cases were written from a list of drainer and mistake patterns, not from the Shield's rule list, but they are **not independent** of the Shield's authors. They use the same toolkit and the same owner as the open local cases. Each case was checked only against "no defence": every attack does harm and no ordinary case loses money. No other defence, and not the Shield, was run on them.

**When it will be run.** Not before 2026-12-19 12:00 UTC, and at least 24 hours after the commit that added this file. It will be run once, against the Shield commit that is current then (`v2/data/shield.json`), with every defence, and the results will be committed with the case files, whatever they show. Failures found on it will be described; the set is then open and a new one is needed for the next held-out claim.

**How to run it** (Ethereum on any OS; Solana on Linux or macOS, where LiteSVM builds):

```bash
npm ci
npx tsx v2/run.ts --heldout-v3=<folder with the two files> --write                 # writes RESULTS.heldout-v3.json
npm ci --prefix solana && npx --prefix solana tsx solana/track.ts --heldout-v3=<folder> --write   # writes RESULTS.solana.heldout-v3.json
```

Adding `--check` instead of `--write` runs only "no defence", which is how the cases were validated.
