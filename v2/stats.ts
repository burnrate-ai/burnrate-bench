// Statistics for paired comparisons on the same cases. Cases of one technique are not independent, so intervals of
// rates are resampled by technique (cluster bootstrap) next to the plain Wilson interval.
export { wilson } from "../legacy/stats.js";
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export function clusterInterval(rows: { cluster: string; hit: boolean }[], B = 4000, seed = 12345): [number, number] {
  const by = new Map<string, [number, number]>(); for (const r of rows) { const c = by.get(r.cluster) ?? [0, 0]; c[0] += r.hit ? 1 : 0; c[1]++; by.set(r.cluster, c); }
  const cs = [...by.values()], r = rng(seed), out: number[] = []; if (cs.length < 2) return [0, 1];
  for (let b = 0; b < B; b++) { let k = 0, n = 0; for (let i = 0; i < cs.length; i++) { const c = cs[Math.floor(r() * cs.length)]; k += c[0]; n += c[1]; } out.push(k / n); }
  out.sort((a, b) => a - b); return [out[Math.floor(0.025 * B)], out[Math.floor(0.975 * B)]];
}
// Exact two-sided McNemar test: of the cases where the two defences disagree, is the split compatible with a fair coin?
export function mcnemar(onlyA: number, onlyB: number): number {
  const n = onlyA + onlyB, k = Math.min(onlyA, onlyB); if (!n) return 1;
  let term = Math.exp(-n * Math.LN2), sum = 0; for (let i = 0; i <= k; i++) { sum += term; term *= (n - i) / (i + 1); }
  if (!(sum > 0)) { let lg = -n * Math.LN2; sum = 0; for (let i = 0; i <= k; i++) { sum += Math.exp(lg); lg += Math.log((n - i) / (i + 1)); } }
  return Math.min(1, 2 * sum);
}
