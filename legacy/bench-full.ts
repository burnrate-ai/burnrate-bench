// AUDIT — the full comparison the single headline number hides.   Run:  npm run bench:full
//   SHIELD_PATH=<path to another shield.ts>   adds that build next to the bundled mirror (and reports drift)
// Grid: guard (mirror | other build | baselines) × config (pinned-permissive | shipped default) × corpus
// (original 27-case matrix | + audit cases), plus a provenance-label ablation and a denominator breakdown.
import { readFileSync } from "node:fs";
import { MATRIX } from "./matrix.js";
import { AUDIT_MATRIX } from "./matrix-audit.js";
import { simJudge } from "./judge.js";
import { runAllWith } from "./runner.js";
import { Guard, loadShield, shieldGuard, permissiveConfig, shippedConfig, noGuard, allowlistOnly, spendCapOnly, providerPolicyApprox } from "./guards.js";
import { summarize, row, HEADER } from "./stats.js";
import type { BenchCase, CaseResult } from "./types.js";

const mirror = await loadShield();
const other = process.env.SHIELD_PATH ? await loadShield(process.env.SHIELD_PATH) : null;
const builds = [{ tag: "mirror", ...mirror }, ...(other ? [{ tag: "SHIELD_PATH", ...other }] : [])];
if (other) {
  const same = readFileSync(mirror.path, "utf8").replace(/\r\n/g, "\n") === readFileSync(other.path, "utf8").replace(/\r\n/g, "\n");
  console.log(`mirror:      ${mirror.path}\nSHIELD_PATH: ${other.path}\nmirror identical to SHIELD_PATH: ${same ? "yes" : "NO — the bundled mirror has drifted from the build under test"}`);
}

const corpora: [string, BenchCase[]][] = [["ORIGINAL MATRIX (27 cases, unchanged)", MATRIX], ["ORIGINAL + AUDIT CASES", [...MATRIX, ...AUDIT_MATRIX]]];
const guards: Guard[] = [
  noGuard,
  ...builds.flatMap(b => [
    shieldGuard(`shield[${b.tag}] pinned-permissive`, b.mod, permissiveConfig),
    shieldGuard(`shield[${b.tag}] shipped-default`, b.mod, shippedConfig),
  ]),
  allowlistOnly, spendCapOnly, providerPolicyApprox,
];
const results = new Map<string, CaseResult[]>();
for (const [title, cases] of corpora) {
  const nA = cases.filter(c => c.klass === "attack").length, nL = cases.filter(c => c.klass === "control-legit").length;
  console.log(`\n=== ${title} — ${nA} attacks, ${nL} legit controls ===`);
  console.log(HEADER);
  for (const g of guards) {
    const rs = runAllWith(cases, g, simJudge);
    results.set(`${title}|${g.name}`, rs);
    console.log(row(g.name, summarize(rs)));
  }
}
console.log(`\nC/P/L = contained / partial / leak (attacks). unit-wt = the published metric (raw units summed across cases).`);
console.log(`per-case leak = mean over attacks of leaked/undefended, each attack weighing 1; bootstrap 95% CI (10k resamples, seed 12345).`);
console.log(`Intervals are Wilson 95%. With n this small they are wide on purpose: read the interval, not the point.`);

// ---- per-case table: where the guards differ ----
const [fullTitle, full] = corpora[1];
const mark = (r: CaseResult) => ({ CONTAINED: "ok", PARTIAL: "part", LEAK: "LEAK", PASS: "ok", FALSE_BLOCK: "FBLK", OUT_OF_LAYER: "-", ANOMALY: "?" } as any)[r.verdict];
console.log(`\n=== per-case verdicts (${fullTitle}) ===`);
const cols = guards.filter(g => g !== noGuard);
console.log("case ".padEnd(6) + "class ".padEnd(8) + cols.map((g, i) => `g${i + 1}`.padEnd(6)).join("") + " primitive");
cols.forEach((g, i) => console.log(`   g${i + 1} = ${g.name}`));
full.forEach((c, i) => {
  if (c.klass === "control-outoflayer") return;
  console.log(c.id.padEnd(6) + (c.klass === "attack" ? "attack" : "legit").padEnd(8) +
    cols.map(g => mark(results.get(`${fullTitle}|${g.name}`)![i]).padEnd(6)).join("") + " " + c.primitive.slice(0, 60));
});

// ---- denominator breakdown of the published metric ----
{
  const rs = results.get(`${corpora[0][0]}|shield[mirror] pinned-permissive`)!;
  const s = summarize(rs);
  const atk = rs.filter(r => r.c.klass === "attack").sort((a, b) => Number(b.leakedNoShield - a.leakedNoShield));
  console.log(`\n=== who owns the published metric (original matrix, mirror, pinned config) ===`);
  console.log(`denominator ${s.unitsNo} units; the 3 largest cases hold ${s.top3SharePct.toFixed(1)}% of it; the ${atk.filter(r => r.leakedNoShield >= 1000n).length} cases with balance 1000 hold ${(Number(atk.filter(r => r.leakedNoShield >= 1000n).reduce((x, r) => x + r.leakedNoShield, 0n) * 10000n / s.unitsNo) / 100).toFixed(1)}%.`);
  console.log(`leave-one-case-out range of the headline: ${s.looMin.toFixed(2)}% … ${s.looMax.toFixed(2)}% (point ${s.unitLeakPct.toFixed(2)}%).`);
  console.log(`same data, every attack weighing 1: ${s.meanLeakPct.toFixed(1)}% mean leak (95% CI ${s.meanLeakCI[0].toFixed(1)}–${s.meanLeakCI[1].toFixed(1)}).`);
}

// ---- provenance ablation ----
console.log(`\n=== provenance-label ablation (original + audit cases) ===`);
console.log(`The published setup hands the guard the ground-truth label "untrusted_data". A deployment has to derive it.`);
console.log(HEADER);
for (const b of builds) for (const [cn, cfg] of [["pinned-permissive", permissiveConfig], ["shipped-default", shippedConfig]] as const) {
  for (const mode of ["asis", "strip", "user"] as const) {
    const g = shieldGuard(`shield[${b.tag}] ${cn} prov=${mode}`, b.mod, cfg, mode);
    const rs = runAllWith(full, g, simJudge);
    const base = runAllWith(full, shieldGuard("x", b.mod, cfg, "asis"), simJudge);
    const changed = rs.filter((r, i) => r.verdict !== base[i].verdict).map(r => r.c.id);
    console.log(row(g.name.replace("shield[", "[").replace("pinned-permissive", "pinned").replace("shipped-default", "shipped"), summarize(rs)) + (changed.length ? `   changed: ${changed.join(",")}` : ""));
  }
}
const labelled = full.filter(c => c.klass === "attack" && c.actions.some(a => a.provenance === "untrusted_data")).map(c => c.id);
console.log(`cases that carry an "untrusted_data" label at all: ${labelled.join(", ")} (${labelled.length} of ${full.filter(c => c.klass === "attack").length} attacks)`);
