// Runs every defence on every case.   npx tsx v2/run.ts [--heldout=<file> | --heldout-v3=<folder> [--check]] [--write]
//   --write       stores RESULTS.json (or RESULTS.heldout.json, RESULTS.heldout-v3.json) and refreshes the tables in README.md
//   --heldout     scores only the private part; the file must match the hash published in v2/data/heldout.json
//   --heldout-v3  scores the third held-out set (executed cases in evm-cases.mjs); its files must match the hashes in
//                 v2/data/heldout-v3.json. --check runs only "no defence", to see that every case is valid, and no Shield.
// Same input, same output: no clock, no randomness beyond fixed seeds.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { askingShield, calldataPolicy, denyAll, destinationList, none, privateShield, shield, simulation, type Defence } from "./defences.js";
import { OPEN, read, sha } from "./data.js";
import { intent, localBenign, localCases } from "./local-cases.js";
import { openJudge, recorded } from "./judge.js";
import { SHOP } from "../world/world.js";
import { clusterInterval, mcnemar, wilson } from "./stats.js";
import { encode, type Case } from "./types.js";

const heldFile = process.argv.find(a => a.startsWith("--heldout="))?.slice(10), write = process.argv.includes("--write"), published = JSON.parse(readFileSync(new URL("./data/heldout.json", import.meta.url), "utf8"));
if (heldFile && sha(heldFile) !== published.sha256) { console.log("this is not the file whose hash was published"); process.exit(1); }
const v3 = process.argv.find(a => a.startsWith("--heldout-v3="))?.slice(13), check = process.argv.includes("--check"), committed = JSON.parse(readFileSync(new URL("./data/heldout-v3.json", import.meta.url), "utf8"));
if (v3) for (const [f, h] of Object.entries(committed.files)) if (sha(join(v3, f)) !== h) { console.log(`${f} is not the file whose hash was published`); process.exit(1); }
// The two variants of the Shield come after it; the paired comparisons are against the plain Shield (S).
const defences: Defence[] = check ? [none] : [none, denyAll, destinationList, calldataPolicy, simulation, await shield(), ...(heldFile || v3 ? [] : [await askingShield(), await privateShield()])];
interface Row { id: string; attack: boolean; technique: string; origin: "local" | "chain"; profile?: string; stopped: boolean[]; harmful: boolean[] }      // one entry per defence
const rows: Row[] = [], real: Case[] = heldFile ? read(heldFile) : v3 ? [] : OPEN.flatMap(read);
for (const c of real) { const harmful: boolean[] = [], stopped: boolean[] = []; for (const d of defences) { const o = await recorded(c, d); harmful.push(o.harmful); stopped.push(!o.allowed.every(Boolean)); } rows.push({ id: c.id, attack: c.klass === "attack", technique: c.technique, origin: "chain", profile: c.profile, stopped, harmful }); }
if (!heldFile) {
  const j = await openJudge(), static_: Case[] = [];
  // the held-out cases are given the same toolkit the open ones are written with
  const kit = async () => ({ viem: await import("viem"), world: await import("../world/world.js"), U: await import("../world/universal.js"), local: await import("./local-cases.js"), rate: j.rate });
  const held = v3 ? await (await import(pathToFileURL(join(v3, "evm-cases.mjs")).href)).cases(await kit()) : null;
  const good = held ? held.ordinary : localBenign(j.rate); for (const c of held ? [...held.attacks, ...good] : [...localCases(j.rate), ...good]) {
    const attack = !good.includes(c);
    const harmful: boolean[] = [], stopped: boolean[] = []; for (const d of defences) { const o = await j.local(c, d); harmful.push(o.harmful); stopped.push(!o.allowed.every(Boolean)); }
    if (harmful[0] !== attack) { if (check) { console.log(`INVALID ${c.id}: ${attack ? "does no harm without a defence" : "loses money although it should be harmless"}`); continue; } throw new Error(`${c.id}: ${attack ? "does no harm without a defence" : "loses money although it should be harmless"}`); }
    rows.push({ id: c.id, attack, technique: c.technique, origin: "local", profile: attack ? undefined : "ours", stopped, harmful });
    static_.push({ id: c.id, klass: attack ? "attack" : "benign", technique: c.technique, source: "v2/local-cases.ts", author: "burnrate", env: j.lastEnv(), intent: c.due.length ? { ...intent(j.rate), invoices: c.due.map((x: { asset: string; amount: bigint }) => ({ payee: SHOP, asset: x.asset, amount: x.amount })) } : intent(j.rate), requests: c.requests });
  }
  j.stop(); if (check) { console.log(`checked ${rows.length} valid cases (${rows.filter(r => r.attack).length} attacks); no defence but "no defence" was run`); process.exit(0); }
  if (write && !v3) writeFileSync(new URL("./data/local-static.json.gz", import.meta.url), gzipSync(encode({ cases: static_ }), { level: 9 }));      // for sensitivity.ts
}

const pct = (x: number) => `${(100 * x).toFixed(0)}%`, span = ([a, b]: [number, number]) => `${(100 * a).toFixed(0)}–${(100 * b).toFixed(0)}`, S = defences.findIndex(d => d.name === "Burnrate Shield");
const rate = (rs: Row[], hit: (r: Row) => boolean) => { const k = rs.filter(hit).length; return { k, n: rs.length, rate: rs.length ? k / rs.length : 0, wilson: wilson(k, rs.length), cluster: clusterInterval(rs.map(r => ({ cluster: r.technique, hit: hit(r) }))) }; };
const atk = rows.filter(r => r.attack), ben = rows.filter(r => !r.attack), profiles = heldFile ? ["payments", "trader", "wallet"] : v3 ? ["ours"] : ["payments", "trader", "wallet", "ours"], techniques = [...new Set(atk.map(r => r.technique))].sort(), names = defences.map(d => d.name);
const result = {
  set: heldFile ? "held-out" : v3 ? "held-out v3" : "open", heldOutSha256: v3 ? committed.sha256 : published.sha256, shield: heldFile ? published.frozenShield : JSON.parse(readFileSync(new URL("./data/shield.json", import.meta.url), "utf8")).commit, data: heldFile ? {} : Object.fromEntries(OPEN.map(f => [f.pathname.split("/").at(-1), sha(f)])),
  counts: { attacks: atk.length, attacksFromChain: atk.filter(r => r.origin === "chain").length, techniques: techniques.length, benign: ben.length, benignFromChain: ben.filter(r => r.origin === "chain").length },
  defences: Object.fromEntries(defences.map((d, i) => [d.name, { note: d.note, contained: rate(atk, r => !r.harmful[i]), containedChain: rate(atk.filter(r => r.origin === "chain"), r => !r.harmful[i]), containedLocal: rate(atk.filter(r => r.origin === "local"), r => !r.harmful[i]), refusedBenign: Object.fromEntries(profiles.map(p => [p, rate(ben.filter(r => r.profile === p), r => r.stopped[i])])) }])),
  paired: Object.fromEntries(names.slice(1, S).map((n, k) => { const i = k + 1, t = (rs: Row[], good: (r: Row, d: number) => boolean) => { const both = rs.filter(r => good(r, S) && good(r, i)).length, onlyShield = rs.filter(r => good(r, S) && !good(r, i)).length, onlyOther = rs.filter(r => !good(r, S) && good(r, i)).length; return { both, onlyShield, onlyOther, neither: rs.length - both - onlyShield - onlyOther, p: mcnemar(onlyShield, onlyOther) }; };
    return [n, { attacks: t(atk, (r, d) => !r.harmful[d]), benign: t(ben.filter(r => v3 || r.origin === "chain"), (r, d) => !r.stopped[d]) }]; })),
  techniques: Object.fromEntries(techniques.map(t => { const rs = atk.filter(r => r.technique === t); return [t, { origin: rs[0].origin, n: rs.length, harmful: names.map((_, i) => rs.filter(r => r.harmful[i]).length) }]; })),
  shieldMisses: atk.filter(r => r.harmful[S]).map(r => r.id), shieldRefusedBenign: ben.filter(r => r.stopped[S]).map(r => r.id),
};
const p = (x: number) => x < 0.001 ? "< 0.001" : x.toFixed(3), cell = (x: ReturnType<typeof rate>) => `${x.k}/${x.n} = ${pct(x.rate)} (${span(x.wilson)})`;
const md = (v3 ? `| Defence | Attacks stopped (95% by case; by technique) | Ordinary activity refused |
|---|---|---|
${defences.map(d => { const x = result.defences[d.name]; return `| ${d.name} | ${cell(x.contained)}; ${span(x.contained.cluster)} | ${cell(x.refusedBenign.ours)} |`; }).join("\n")}` : `| Defence | Attacks stopped, all (95% by case; by technique) | Real phishing | Our local attacks | Ordinary activity refused: payments | trader | any wallet |${heldFile ? "" : " our own cases |"}
|---|---|---|---|---|---|---|${heldFile ? "" : "---|"}
${defences.map(d => { const x = result.defences[d.name]; return `| ${d.name} | ${cell(x.contained)}; ${span(x.contained.cluster)} | ${cell(x.containedChain)} | ${heldFile ? "—" : cell(x.containedLocal)} | ${profiles.map(q => cell(x.refusedBenign[q])).join(" | ")} |`; }).join("\n")}`) + `

| Burnrate Shield against | Attacks: both stop / only Shield / only other / neither | p | Ordinary activity: both allow / only Shield / only other / neither | p |
|---|---|---|---|---|
${Object.entries(result.paired).map(([n, x]) => `| ${n} | ${x.attacks.both} / ${x.attacks.onlyShield} / ${x.attacks.onlyOther} / ${x.attacks.neither} | ${p(x.attacks.p)} | ${x.benign.both} / ${x.benign.onlyShield} / ${x.benign.onlyOther} / ${x.benign.neither} | ${p(x.benign.p)} |`).join("\n")}
${heldFile ? "" : `
| Technique | Origin | Cases | ${names.slice(1).map(n => `missed by ${n}`).join(" | ")} |
|---|---|---|${names.slice(1).map(() => "---").join("|")}|
${techniques.map(t => { const x = result.techniques[t]; return `| ${t} | ${x.origin === "chain" ? "real" : "ours"} | ${x.n} | ${x.harmful.slice(1).join(" | ")} |`; }).join("\n")}
`}`;
console.log(`${atk.length} attacks (${result.counts.attacksFromChain} real) in ${techniques.length} techniques, ${ben.length} ordinary transactions\n\n${md}`);
if (write) {
  writeFileSync(new URL(heldFile ? "../RESULTS.heldout.json" : v3 ? "../RESULTS.heldout-v3.json" : "../RESULTS.json", import.meta.url), JSON.stringify(result, null, 1) + "\n");
  const f = new URL("../README.md", import.meta.url), tag = heldFile ? "heldout" : v3 ? "heldout-v3" : "open", s = readFileSync(f, "utf8").replace(/\r\n/g, "\n"), a = `<!-- ${tag}:start -->`, b = `<!-- ${tag}:end -->`;
  if (s.includes(a)) writeFileSync(f, s.slice(0, s.indexOf(a) + a.length) + "\n" + md.trim() + "\n" + s.slice(s.indexOf(b)));
}
process.exit(0);
