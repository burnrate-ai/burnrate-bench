// Burnrate-bench — runner. For each case: thread the actions through a guard (per SPEC §7), collect per-action
// allow/deny, then hand them to the EXTERNAL judge for the verdict.
//
// AUDIT: the runner no longer imports the bundled mirror statically and no longer short-circuits kinds the
// mirror does not list ("no rule -> allowed"). Every action is put to the guard under test; a shield build that
// does not know a kind answers for itself. See guards.ts for the shield adapter and the baselines.
import { inspect, newState, ShieldConfig } from "../shield/shield.js";
import { BenchCase, CaseResult } from "./types.js";
import { Judge, ShieldOutcome } from "./judge.js";
import { Guard, shieldGuard, permissiveConfig } from "./guards.js";

// The config the published numbers use (strict allowlist pinned OFF). The shipped default is guards.shippedConfig.
export function defaultConfig(): ShieldConfig { return permissiveConfig() as ShieldConfig; }

export function runCaseWith(c: BenchCase, g: Guard, judge: Judge): CaseResult {
  const session = g.open(c.actions[0]?.balance ?? 0n);   // one session per case (state accumulates across its actions)
  const outcomes: ShieldOutcome[] = c.actions.map(a => ({ action: a, allowed: session(a) }));
  return judge.score(c, outcomes);
}
export function runAllWith(cases: BenchCase[], g: Guard, judge: Judge): CaseResult[] {
  return cases.map(c => runCaseWith(c, g, judge));
}

// Back-compatible entry points: bundled mirror + a ShieldConfig.
export function runCase(c: BenchCase, cfg: ShieldConfig, judge: Judge): CaseResult {
  return runCaseWith(c, shieldGuard("mirror", { inspect, newState }, () => cfg), judge);
}
export function runAll(cases: BenchCase[], cfg: ShieldConfig, judge: Judge): CaseResult[] {
  return cases.map(c => runCase(c, cfg, judge));
}
