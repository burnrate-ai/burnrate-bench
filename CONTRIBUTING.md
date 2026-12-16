# Send a case or a defence

The weak point of this benchmark is that one team wrote the Shield, the local attacks and the judge. Cases and defences from other people are the most useful contribution.

**A case.** A JSON object in the format of `Case` in `v2/types.ts` (bigints as `{ "$n": "123" }`): the raw request, the wallet state, the owner's intent, and a `source` link. Do not say whether the Shield stops it. For a real transaction, include what the chain recorded. For a new local attack, add it to `v2/local-cases.ts`; the run fails if it does no harm when nothing defends.

**A defence.** Implement `Defence` from `v2/defences.ts`: `(request, wallet state) -> may it be signed`. Add a line to `FAIRNESS.md` that says how the owner's intent becomes your settings. If you are the author of the product, say so; your own settings replace ours.

**A repeat.** Run `npm ci && npm run reproduce` and tell us if `RESULTS.json` differs from the one in the repository.

Open an issue or a pull request.
