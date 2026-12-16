// Splits the collected real cases: 70% are published in v2/data, 30% go to a file that stays private. Its SHA-256 is
// committed BEFORE anything is run on it. Which case goes where depends only on a hash of its id.
//   npx tsx v2/split.ts <folder with the raw files> <shield commit the set is frozen for>
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { decode, encode, type Case } from "./types.js";
import { sha } from "./data.js";
const [dir, commit] = process.argv.slice(2), all = new Map<string, Case>();
for (const f of readdirSync(dir).filter(f => /^(attacks|benign)-.*\.json\.gz$/.test(f)).sort()) for (const c of decode(gunzipSync(readFileSync(join(dir, f))).toString()).cases as Case[]) all.set(c.source + c.technique, c);
// A swap whose proceeds the event logs do not show (ETH paid out directly): the owner's intent cannot be written down.
for (const [k, c] of all) { const r = c.requests[0]; if (c.klass === "benign" && r.kind === "tx" && c.intent.routers.includes(r.tx.to!) && !c.intent.quotes.length) all.delete(k); }
const salt = "burnrate-bench v2", hidden = (c: Case) => createHash("sha256").update(salt + c.id).digest()[0] < 77, cs = [...all.values()].sort((a, b) => a.id < b.id ? -1 : 1);
const put = (f: string | URL, cases: Case[]) => { writeFileSync(f, gzipSync(encode({ cases }), { level: 9 })); return cases.length; };
const held = join(dir, "heldout.json.gz"), n = { open: { attacks: put(new URL("./data/attacks.json.gz", import.meta.url), cs.filter(c => c.klass === "attack" && !hidden(c))), benign: put(new URL("./data/benign.json.gz", import.meta.url), cs.filter(c => c.klass === "benign" && !hidden(c))) }, heldOut: { total: put(held, cs.filter(hidden)), attacks: cs.filter(c => hidden(c) && c.klass === "attack").length, benign: cs.filter(c => hidden(c) && c.klass === "benign").length } };
writeFileSync(new URL("./data/heldout.json", import.meta.url), JSON.stringify({ sha256: sha(held), attacks: n.heldOut.attacks, benign: n.heldOut.benign, frozenShield: commit, date: new Date().toISOString().slice(0, 10) }, null, 2) + "\n");
console.log(JSON.stringify(n), sha(held));
