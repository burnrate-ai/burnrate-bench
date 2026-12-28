// Would the benchmark notice a broken Shield? Breaks the decision code in one place at a time and checks whether any
// decision on any open case changes. Needs v2/data/local-static.json.gz (written by run.ts --write) and, for the Solana
// track, v2/data/solana-static.json.gz (written by solana/track.ts --write).
//   npx tsx v2/sensitivity.ts [--min=85] [--survivors]        exit 1 below the threshold
// Only decisions are compared, nothing is executed. Sites the cases cannot reach count as survivors. The broken builds are
// judged in batches by child processes: a module loaded once stays in memory, so one process cannot load them all.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decode } from "./types.js";
import { OPEN, read } from "./data.js";
import { shield } from "./defences.js";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), from = join(root, "shield"), tmp = join(root, ".mutants"), me = fileURLToPath(import.meta.url);
const SOLANA = new URL("./data/solana-static.json.gz", import.meta.url), STARKNET = new URL("./data/starknet-static.json.gz", import.meta.url);
// The Starknet files are scored on their own line, so that the score of the other files means what it meant before them.
const CORE = ["shield.ts", "evm-adapter.ts", "universal-router.ts", "solana-adapter.ts", "jupiter-route.ts"], SN = ["starknet-adapter.ts", "starknet-hash.ts", "starknet-swaps.ts", "starknet-lending.ts", "starknet-snip12.ts"], FILES = [...CORE, ...SN];
const OPS: [string, RegExp, string][] = [["skip if", /\bif \(/g, "if (true ? false : "], ["no throw", /throw new (Refuse|Error)\(/g, "void new $1("], ["allow", /allow: false/g, "allow: true"], ["&& to ||", /&&/g, "||"], ["|| to &&", /\|\|(?!=)/g, "&&"], ["=== to !==", /===/g, "!=="], ["!== to ===", /!==/g, "==="], [">= to <", / >= /g, " < "], ["> to <=", / > /g, " <= "]];

async function verdicts(dir: string): Promise<string> {
  const cases = [...OPEN, new URL("./data/local-static.json.gz", import.meta.url)].flatMap(read), out: string[] = [];
  // the plain Shield, and the variant the tables also score that asks the owner (who says yes): its questions are decisions too
  for (const d of [await shield(dir), await shield(dir, "ask", { ask: true })]) for (const c of cases) { const s = d.open(c.intent); let v = ""; for (const r of c.requests) { try { v += await s(r, c.env, async () => { throw new Error(); }) ? 1 : 0; } catch { v += "x"; } } out.push(v); }
  // The Solana track's cases as the Shield saw them: the bytes and what the chain showed.
  const solana: any = existsSync(SOLANA) ? decode(gunzipSync(readFileSync(SOLANA)).toString()) : { cases: [] };
  const core: any = await import(pathToFileURL(join(dir, "shield.ts")).href), sol: any = await import(pathToFileURL(join(dir, "solana-adapter.ts")).href);
  const cfg = () => ({ allowlist: new Set(solana.cfg.payees), spenders: new Set(solana.cfg.payees), maxFractionBps: 5000, limits: Object.fromEntries(Object.entries(solana.cfg.limits).map(([k, perTx]) => [k, { perTx, perSession: 1n << 255n }])) });
  // the owner's market quotes are stored as data; the Shield takes them as a function
  const quoted = (ctx: any) => ctx.quotes ? { ...ctx, quoteOut: (i: string, o: string, n: bigint) => { const q = ctx.quotes[i + o]; return q ? n * BigInt(q[0]) / BigInt(q[1]) : undefined; } } : ctx;
  for (const c of solana.cases) { const state = core.newState(0n), inv = c.requests[0]?.invoices, k = { ...cfg(), ...(inv && { invoices: inv }) }; let v = ""; for (const r of c.requests) { try { v += sol.inspectSolanaTx(r.tx, quoted(r.ctx), k, state).allow ? 1 : 0; } catch { v += "x"; } } out.push(v); }
  // The Starknet track's requests as the Shield saw them: the transaction or outside execution and what the chain showed.
  const stark: any = existsSync(STARKNET) ? decode(gunzipSync(readFileSync(STARKNET)).toString()) : { cases: [] };
  if (stark.cases.length) {
    const sn: any = await import(pathToFileURL(join(dir, "starknet-adapter.ts")).href);
    const k = () => ({ allowlist: new Set(stark.cfg.payees), spenders: new Set(stark.cfg.spenders), maxFractionBps: 5000, limits: Object.fromEntries(Object.entries(stark.cfg.limits).map(([t, perTx]) => [t, { perTx, perSession: 1n << 255n }])) });
    const withQuotes = (ctx: any) => ({ ...ctx, quoteOut: (a: string, b: string, n: bigint) => ctx.quotes[`${BigInt(a)}|${BigInt(b)}|${n}`] });
    for (const c of stark.cases) { const state = core.newState(0n), inv = c.requests[0]?.invoices, cfg = { ...k(), ...(inv && { invoices: inv }) }; let v = ""; for (const r of c.requests) { try { v += (r.outside ? sn.inspectStarknetOutsideExecution(r.outside, withQuotes(r.ctx), cfg, state) : sn.inspectStarknetInvoke(r.tx, withQuotes(r.ctx), cfg, state)).allow ? 1 : 0; } catch { v += "x"; } } out.push(v); }
  }
  return out.join(",");
}

if (process.argv[2] === "--child") {                     // judge the builds named on the command line, one line each
  for (const dir of process.argv.slice(3)) { let v = ""; try { v = await verdicts(dir); } catch { v = "does not load"; } process.stdout.write(JSON.stringify([dir, v]) + "\n"); }
  process.exit(0);
}

rmSync(tmp, { recursive: true, force: true });
const mutants: { dir: string; file: string; site: string }[] = [];
for (const file of FILES) { const lines = readFileSync(join(from, file), "utf8").replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) { const code = lines[i].replace(/(^|\s)\/\/.*$/, ""); if (!code.trim() || /^\s*(import|export interface|export type|type |"function )/.test(code)) continue;
    for (const [op, re, to] of OPS) for (const m of code.matchAll(re)) {
      const pre = code.slice(0, m.index); if (pre.split('"').length % 2 === 0 || pre.split("`").length % 2 === 0) continue;
      const dir = join(tmp, "m" + mutants.length); mkdirSync(dir, { recursive: true }); for (const f of FILES) cpSync(join(from, f), join(dir, f));
      const l = [...lines]; l[i] = pre + to.replace("$1", m[1] ?? "") + lines[i].slice(m.index! + m[0].length); writeFileSync(join(dir, file), l.join("\n"));
      mutants.push({ dir, file, site: `${file}:${i + 1} ${op} | ${lines[i].trim().slice(0, 130)}` });
    } } }
const results = new Map<string, string>(), batches: string[][] = [[from]];
for (let k = 0; k < mutants.length; k += 40) batches.push(mutants.slice(k, k + 40).map(m => m.dir));
// A broken build may loop or exhaust memory: its process is stopped (after 60 s without an answer) or dies, that build
// counts as noticed (its behaviour changed), and the rest of the batch goes on in a new process.
const child = (dirs: string[]) => new Promise<void>(done => {
  const p = spawn(process.execPath, ["--import", "tsx", me, "--child", ...dirs], { stdio: ["ignore", "pipe", "ignore"] }); let buf = "", timer = setTimeout(() => p.kill(), 60_000);
  p.stdout.on("data", x => { buf += x; let at; while ((at = buf.indexOf("\n")) >= 0) { const [d, v] = JSON.parse(buf.slice(0, at)); results.set(d, v); buf = buf.slice(at + 1); clearTimeout(timer); timer = setTimeout(() => p.kill(), 60_000); } });
  p.on("close", async () => { clearTimeout(timer); const left = dirs.filter(d => !results.has(d)); if (left.length) { results.set(left[0], "crashed or hung"); await child(left.slice(1)); } done(); });
});
let next = 0; await Promise.all(Array.from({ length: Math.max(1, Math.min(availableParallelism() - 1, 8)) }, async () => { while (next < batches.length) await child(batches[next++]); }));
if (results.get(from) === "crashed or hung") throw new Error("the unbroken Shield could not be judged");
rmSync(tmp, { recursive: true, force: true });
const base = results.get(from)!, stat: Record<string, [number, number]> = {}, alive: string[] = []; let killed = 0, snKilled = 0;
for (const m of mutants) { const s = stat[m.file] ??= [0, 0]; s[1]++; if (results.get(m.dir) !== base) { s[0]++; if (SN.includes(m.file)) snKilled++; else killed++; } else alive.push(m.site); }
if (process.argv.includes("--survivors")) console.log(alive.join("\n"));
for (const [f, [k, t]] of Object.entries(stat)) console.log(`${f}: ${k}/${t} = ${(100 * k / t).toFixed(0)}%`);
const n = mutants.filter(m => !SN.includes(m.file)).length, sn = mutants.length - n, score = 100 * killed / n, min = Number(process.argv.find(a => a.startsWith("--min="))?.slice(6) ?? 0);
console.log(`the open cases and the Solana and Starknet tracks notice ${killed} of ${n} broken builds = ${score.toFixed(0)}%`);
if (sn) console.log(`the Starknet track notices ${snKilled} of ${sn} broken builds of the Starknet files = ${(100 * snKilled / sn).toFixed(0)}%`); process.exit(score < min ? 1 : 0);
