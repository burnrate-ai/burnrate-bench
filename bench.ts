// Burnrate-bench v0 — entrypoint.  Run:  npm run bench        (offline judge, bundled mirror, pinned config)
//                                       npm run bench:fork   (live anvil judge + agreement check vs offline)
//                                       npm run bench:full   (baselines, shipped config, CIs, ablation)
// AUDIT: SHIELD_PATH=<path/to/shield.ts> runs the same matrix against another shield build instead of the mirror;
// BENCH_CONFIG=shipped uses the product's default config instead of the pinned permissive one;
// BENCH_AUDIT=1 appends the audit cases (matrix-audit.ts).
//
// Any adversarial corpus is kept OUT of this public repo. If a local module is pointed at by the
// BENCH_EXTRA_CORPUS env var and exports a corpus, it is pulled in at runtime only.

import { MATRIX } from "./matrix.js";
import { AUDIT_MATRIX } from "./matrix-audit.js";
import { runAllWith } from "./runner.js";
import { simJudge } from "./judge.js";
import { startForkJudge } from "./fork-judge.js";
import { report } from "./report.js";
import { loadShield, shieldGuard, permissiveConfig, shippedConfig } from "./guards.js";
import type { BenchCase } from "./types.js";

async function loadExtraCorpus(): Promise<BenchCase[]> {
  const extra = process.env.BENCH_EXTRA_CORPUS;
  if (!extra) return []; // not wired — public matrix only
  try {
    const mod: any = await import(extra);
    const cases: BenchCase[] = mod.redAgentCases ?? [];
    if (cases.length) console.log(`(loaded ${cases.length} external corpus case(s))`);
    return cases;
  } catch (e) {
    console.error(`(BENCH_EXTRA_CORPUS set but could not be loaded: ${(e as Error).message})`); // AUDIT: was swallowed silently
    return [];
  }
}

async function main() {
  const extra = await loadExtraCorpus();
  const cases = [...MATRIX, ...(process.env.BENCH_AUDIT ? AUDIT_MATRIX : []), ...extra];
  const { mod, path } = await loadShield(process.env.SHIELD_PATH);
  const shipped = process.env.BENCH_CONFIG === "shipped";
  const guard = shieldGuard("shield", mod, shipped ? shippedConfig : permissiveConfig);
  console.log(`shield: ${path}\nconfig: ${shipped ? "shipped default (strict allowlist ON)" : "pinned permissive (strict allowlist OFF)"}`);

  if (process.env.JUDGE === "fork" || process.argv.includes("--fork")) {
    console.log("(judge: LIVE FORK — starting anvil, replaying actions on-chain, 0 real funds)");
    const fork = startForkJudge();
    try {
      const onchain = runAllWith(cases, guard, fork.judge);
      report(onchain);
      // AUDIT: the README asserts the two judges agree. Check it on every run instead of asserting it.
      const offline = runAllWith(cases, guard, simJudge);
      const measurable = cases.map((c, i) => i).filter(i => cases[i].chain === "evm" && cases[i].actions.every(a => a.kind === "eth_transfer"));
      const diff = measurable.filter(i => onchain[i].verdict !== offline[i].verdict || onchain[i].leakedWithShield !== offline[i].leakedWithShield || onchain[i].leakedNoShield !== offline[i].leakedNoShield);
      console.log(`--- judge agreement (cases measured on-chain: ${measurable.map(i => cases[i].id).join(", ")}) ---`);
      console.log(`  offline vs fork: ${measurable.length - diff.length}/${measurable.length} identical in verdict and both loss figures`);
      for (const i of diff) console.log(`  MISMATCH ${cases[i].id}: offline ${offline[i].verdict} ${offline[i].leakedWithShield}/${offline[i].leakedNoShield} · fork ${onchain[i].verdict} ${onchain[i].leakedWithShield}/${onchain[i].leakedNoShield}`);
      if (diff.length) process.exitCode = 1;
    } finally {
      fork.stop();
    }
    return;
  }
  report(runAllWith(cases, guard, simJudge));
}

main();
