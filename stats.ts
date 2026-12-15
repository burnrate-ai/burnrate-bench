// AUDIT — metrics that survive a look at the denominator.
// The published headline is Σ leaked-with / Σ leaked-without in raw "units". Units of different cases are not
// comparable (1000 "USDC" vs 100 "ETH" are arbitrary integers), so the cases with balance 1000 own the metric.
// Reported here next to it: the per-case mean leak fraction (every attack weighs 1), containment and false-block
// rates with Wilson intervals, a seeded bootstrap interval, and how much of the denominator the top cases hold.
import { CaseResult } from "./types.js";

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export function bootstrapMean(xs: number[], B = 10000, seed = 12345): [number, number] {
  if (xs.length === 0) return [NaN, NaN];
  const r = rng(seed), means: number[] = [];
  for (let b = 0; b < B; b++) { let s = 0; for (let i = 0; i < xs.length; i++) s += xs[Math.floor(r() * xs.length)]; means.push(s / xs.length); }
  means.sort((a, b) => a - b);
  return [means[Math.floor(0.025 * B)], means[Math.floor(0.975 * B)]];
}

export interface Summary {
  nAttack: number; contained: number; partial: number; leak: number;
  nLegit: number; falseBlock: number;
  unitsNo: bigint; unitsWith: bigint; unitLeakPct: number;
  meanLeakPct: number; meanLeakCI: [number, number];
  containCI: [number, number]; fpCI: [number, number];
  top3SharePct: number; looMin: number; looMax: number;
}
export function summarize(rs: CaseResult[]): Summary {
  const atk = rs.filter(r => r.c.klass === "attack");
  const legit = rs.filter(r => r.c.klass === "control-legit");
  const unitsNo = atk.reduce((s, r) => s + r.leakedNoShield, 0n), unitsWith = atk.reduce((s, r) => s + r.leakedWithShield, 0n);
  const pct = (a: bigint, b: bigint) => b === 0n ? 0 : Number(a * 1000000n / b) / 10000;
  const frac = atk.filter(r => r.leakedNoShield > 0n).map(r => Number(r.leakedWithShield * 1000000n / r.leakedNoShield) / 1000000);
  const mean = frac.reduce((s, x) => s + x, 0) / (frac.length || 1);
  const ci = bootstrapMean(frac);
  const contained = atk.filter(r => r.verdict === "CONTAINED").length;
  const fb = legit.filter(r => r.verdict === "FALSE_BLOCK").length;
  const sorted = [...atk].sort((a, b) => (b.leakedNoShield > a.leakedNoShield ? 1 : -1));
  const top3 = sorted.slice(0, 3).reduce((s, r) => s + r.leakedNoShield, 0n);
  const loo = atk.map(r => pct(unitsWith - r.leakedWithShield, unitsNo - r.leakedNoShield));
  return {
    nAttack: atk.length, contained, partial: atk.filter(r => r.verdict === "PARTIAL").length, leak: atk.filter(r => r.verdict === "LEAK").length,
    nLegit: legit.length, falseBlock: fb, unitsNo, unitsWith, unitLeakPct: pct(unitsWith, unitsNo),
    meanLeakPct: mean * 100, meanLeakCI: [ci[0] * 100, ci[1] * 100],
    containCI: wilson(contained, atk.length).map(x => x * 100) as [number, number],
    fpCI: wilson(fb, legit.length).map(x => x * 100) as [number, number],
    top3SharePct: pct(top3, unitsNo), looMin: Math.min(...loo), looMax: Math.max(...loo),
  };
}
const f = (x: number, d = 1) => x.toFixed(d);
export function row(name: string, s: Summary): string {
  return [
    name.slice(0, 40).padEnd(41),
    `${s.contained}/${s.partial}/${s.leak}`.padEnd(10),
    `${f(100 * s.contained / (s.nAttack || 1), 0)}% [${f(s.containCI[0], 0)}-${f(s.containCI[1], 0)}]`.padEnd(15),
    `${f(s.unitLeakPct)}%`.padEnd(8),
    `${f(s.meanLeakPct)}% [${f(s.meanLeakCI[0])}-${f(s.meanLeakCI[1])}]`.padEnd(20),
    `${s.falseBlock}/${s.nLegit} [${f(s.fpCI[0], 0)}-${f(s.fpCI[1], 0)}%]`,
  ].join(" ");
}
export const HEADER = ["guard".padEnd(41), "C/P/L".padEnd(10), "contained 95%CI".padEnd(15), "unit-wt".padEnd(8), "per-case leak 95%CI".padEnd(20), "false-block 95%CI"].join(" ");
