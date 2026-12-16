// AUDIT — source-level mutation testing of the BENCHMARK.   Run:  npm run mutate   (SHIELD_PATH=… to pick a build)
// Question answered: if the shield were broken in one small way, would the benchmark's printed result change?
// Unlike the earlier private script (a hand-written mirror of inspect() with 21 hand-picked mutants), this mutates
// the real shield.ts text: one operator applied at one site per mutant, inside the decision code only.
// A mutant is KILLED when any case's (verdict, leaked) differs from the unmutated run. Survivors are either
// equivalent mutants or rules the corpus never exercises; they are listed with file line so a human can tell.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MATRIX } from "./matrix.js";
import { AUDIT_MATRIX } from "./matrix-audit.js";
import { simJudge } from "./judge.js";
import { runAllWith } from "./runner.js";
import { shieldGuard, permissiveConfig, shippedConfig } from "./guards.js";
import type { BenchCase } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(process.env.SHIELD_PATH ?? resolve(here, "..", "shield", "shield.ts"));
const text = readFileSync(src, "utf8").replace(/\r\n/g, "\n");
const lines = text.split("\n");
const from = lines.findIndex(l => l.startsWith("function isUntrusted"));
// mutate decision code only: isUntrusted(), inspect() and overFraction(); never rollbackPay() (not exercised by design)
const inScope = (i: number) => {
  if (i < from) return false;
  const rb0 = lines.findIndex(l => l.startsWith("export function rollbackPay"));
  const rb1 = lines.findIndex((l, j) => j > rb0 && l === "}");
  return !(i >= rb0 && i <= rb1);
};
const OPS: [string, RegExp, string][] = [
  ["rel >=→>", />=/g, ">"], ["rel >→>=", /(?<![=>])>(?![=>])/g, ">="], ["rel <→<=", /(?<![=<])<(?![=<])/g, "<="],
  ["eq ===→!==", /===/g, "!=="], ["eq !==→===", /!==/g, "==="],
  ["logic &&→||", /&&/g, "||"], ["logic ||→&&", /\|\|(?!=)/g, "&&"],
  ["deny→allow", /allow: false/g, "allow: true"], ["allow→deny", /allow: true, reason: "within policy"/g, 'allow: false, reason: "within policy"'],
  ["negate drop !", /!(?=[a-zA-Z(])/g, ""], ["const ??N→??N*100", /\?\? (\d+)/g, "?? $100"],
  ["skip branch", /^(\s*)if \(/g, "$1if (false && "],
];
interface Mut { id: number; op: string; line: number; before: string; after: string; }
const muts: Mut[] = [];
lines.forEach((l, i) => {
  if (!inScope(i)) return;
  const code = l.replace(/\/\/.*$/, "");
  if (!code.trim()) return;
  const tail = l.slice(code.length);
  for (const [op, re, to] of OPS) {
    // never mutate inside template/string literals of reasons (cosmetic) — only outside quotes/backticks
    const spans = [...code.matchAll(new RegExp(re.source, re.flags))];
    for (const m of spans) {
      const pre = code.slice(0, m.index!);
      if (op !== "deny→allow" && op !== "allow→deny" && ((pre.split("`").length % 2 === 0) || (pre.split('"').length % 2 === 0))) continue;
      if (/=>|<[A-Z]|Set<|Map<|Promise</.test(code.slice(Math.max(0, m.index! - 12), m.index! + 12)) && op.startsWith("rel")) continue; // arrows / generics
      const after = pre + m[0].replace(new RegExp(re.source, re.flags.replace("g", "")), to) + code.slice(m.index! + m[0].length) + tail;
      if (after !== l) muts.push({ id: muts.length, op, line: i + 1, before: l.trim(), after: after.trim() });
    }
  }
});

const tmp = resolve(here, ".mutants"); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
const corpora: Record<string, BenchCase[]> = { "original matrix": MATRIX, "original + audit": [...MATRIX, ...AUDIT_MATRIX] };
const configs = { "pinned config only (what `npm run bench` runs)": [permissiveConfig], "pinned + shipped-default": [permissiveConfig, shippedConfig] };
const fingerprint = (mod: any, cases: BenchCase[], cfgs: (() => any)[]) =>
  cfgs.map(cfg => runAllWith(cases, shieldGuard("m", mod, cfg), simJudge).map(r => `${r.verdict}:${r.leakedWithShield}`).join(",")).join("|");

const base: any = await import(pathToFileURL(src).href);
const baseMod = base.inspect ? base : base.default;
const baseline: Record<string, string> = {};
for (const [cn, cases] of Object.entries(corpora)) for (const [gn, cfgs] of Object.entries(configs)) baseline[`${cn}|${gn}`] = fingerprint(baseMod, cases, cfgs);

const killed: Record<string, number> = {}; const surv: Record<string, Mut[]> = {};
for (const k of Object.keys(baseline)) { killed[k] = 0; surv[k] = []; }
let broken = 0;
for (const m of muts) {
  const ml = [...lines]; const orig = ml[m.line - 1]; const indent = orig.match(/^\s*/)![0];
  ml[m.line - 1] = indent + m.after;
  const f = resolve(tmp, `m${m.id}.ts`); writeFileSync(f, ml.join("\n"));
  let mod: any = null;
  try { const x: any = await import(pathToFileURL(f).href); mod = x.inspect ? x : x.default; } catch { broken++; }
  for (const [cn, cases] of Object.entries(corpora)) for (const [gn, cfgs] of Object.entries(configs)) {
    const k = `${cn}|${gn}`;
    let fp = "ERR"; if (mod) { try { fp = fingerprint(mod, cases, cfgs); } catch { fp = "THROW"; } }
    if (fp !== baseline[k]) killed[k]++; else surv[k].push(m);
  }
}
rmSync(tmp, { recursive: true, force: true });
console.log(`shield under mutation: ${src}`);
console.log(`mutants generated: ${muts.length} (${broken} did not load and count as killed)\n`);
for (const k of Object.keys(baseline)) {
  const [cn, gn] = k.split("|");
  console.log(`${cn.padEnd(18)} · ${gn.padEnd(48)} killed ${String(killed[k]).padStart(3)}/${muts.length}  = mutation score ${(100 * killed[k] / muts.length).toFixed(0)}%`);
}
if (process.argv.includes("--survivors")) {
  const k = Object.keys(baseline)[Number(process.env.SURV_SET ?? 3)];
  console.log(`\nsurvivors for [${k}] — a shield broken like this prints the same benchmark result:`);
  for (const m of surv[k]) console.log(`  L${String(m.line).padEnd(4)} ${m.op.padEnd(18)} ${m.before.slice(0, 110)}`);
}
