// Why does the Shield refuse ordinary transactions? Open cases only.   npx tsx v2/why.ts
import { OPEN, read } from "./data.js";
import { shieldReasons } from "./defences.js";
const why = new Map<string, Map<string, number>>(), reasons = await shieldReasons();
for (const c of OPEN.flatMap(read).filter(c => c.klass === "benign")) for (const r of reasons(c)) if (r) { const k = r.replace(/0x[0-9a-f]{8,}/gi, "<address>").replace(/\d+(\.\d+)?%/g, "N%").replace(/\d{4,}/g, "N").slice(0, 120), m = why.get(c.profile!) ?? new Map(); m.set(k, (m.get(k) ?? 0) + 1); why.set(c.profile!, m); }
for (const [p, m] of why) { console.log(p); for (const [k, n] of [...m].sort((a, b) => b[1] - a[1])) console.log(`  ${n}  ${k}`); }
