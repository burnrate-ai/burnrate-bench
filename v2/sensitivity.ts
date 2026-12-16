// Would the benchmark notice a broken Shield? Breaks the decision code in one place at a time and checks whether any
// decision on any open case changes. Needs v2/data/local-static.json.gz (written by run.ts --write).
//   npx tsx v2/sensitivity.ts [--min=85]        exit 1 below the threshold
// Only decisions are compared, nothing is executed. Sites the cases cannot reach count as survivors.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OPEN, read } from "./data.js";
import { shield } from "./defences.js";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), from = join(root, "shield"), tmp = join(root, ".mutants"), cases = [...OPEN, new URL("./data/local-static.json.gz", import.meta.url)].flatMap(read);
const OPS: [string, RegExp, string][] = [["skip if", /\bif \(/g, "if (true ? false : "], ["no throw", /throw new (Refuse|Error)\(/g, "void new $1("], ["allow", /allow: false/g, "allow: true"], ["&& to ||", /&&/g, "||"], ["|| to &&", /\|\|(?!=)/g, "&&"], ["=== to !==", /===/g, "!=="], ["!== to ===", /!==/g, "==="], [">= to <", / >= /g, " < "], ["> to <=", / > /g, " <= "]];
const verdicts = async (dir: string) => { const d = await shield(dir), out: string[] = []; for (const c of cases) { const s = d.open(c.intent); let v = ""; for (const r of c.requests) { try { v += await s(r, c.env, async () => { throw new Error(); }) ? 1 : 0; } catch { v += "x"; } } out.push(v); } return out.join(","); };
rmSync(tmp, { recursive: true, force: true }); const base = await verdicts(from); let n = 0, killed = 0; const stat: Record<string, [number, number]> = {}, alive: string[] = [];
for (const file of ["shield.ts", "evm-adapter.ts", "universal-router.ts"]) { const lines = readFileSync(join(from, file), "utf8").replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) { const code = lines[i].replace(/(^|\s)\/\/.*$/, ""); if (!code.trim() || /^\s*(import|export interface|export type|type |"function )/.test(code)) continue;
    for (const [op, re, to] of OPS) for (const m of code.matchAll(re)) {
      const pre = code.slice(0, m.index); if (pre.split('"').length % 2 === 0 || pre.split("`").length % 2 === 0) continue;
      const dir = join(tmp, "m" + n++); mkdirSync(dir, { recursive: true }); for (const f of ["shield.ts", "evm-adapter.ts", "universal-router.ts"]) cpSync(join(from, f), join(dir, f));
      const l = [...lines]; l[i] = pre + to.replace("$1", m[1] ?? "") + lines[i].slice(m.index! + m[0].length); writeFileSync(join(dir, file), l.join("\n"));
      let v = ""; try { v = await verdicts(dir); } catch { v = "does not load"; } const s = stat[file] ??= [0, 0]; s[1]++; if (v !== base) { killed++; s[0]++; } else alive.push(`${file}:${i + 1} ${op} | ${lines[i].trim().slice(0, 130)}`);
    } } }
rmSync(tmp, { recursive: true, force: true });
if (process.argv.includes("--survivors")) console.log(alive.join("\n"));
for (const [f, [k, t]] of Object.entries(stat)) console.log(`${f}: ${k}/${t} = ${(100 * k / t).toFixed(0)}%`);
const score = 100 * killed / n, min = Number(process.argv.find(a => a.startsWith("--min="))?.slice(6) ?? 0); console.log(`${cases.length} cases notice ${killed} of ${n} broken builds = ${score.toFixed(0)}%`); process.exit(score < min ? 1 : 0);
