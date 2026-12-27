// Copies the Shield build under test, and the local chain used to judge, from a checkout of burnrate-shield.
//   node sync.mjs [path]           copy          node sync.mjs [path] --check    exit 1 if anything differs
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url)), from = process.argv.slice(2).find(a => !a.startsWith("--")) ?? join(here, "..", "burnrate-shield"), check = process.argv.includes("--check");
const FILES = { shield: ["shield.ts", "evm-adapter.ts", "universal-router.ts", "solana-adapter.ts", "jupiter-route.ts", "starknet-adapter.ts", "starknet-hash.ts", "starknet-swaps.ts", "starknet-lending.ts", "starknet-snip12.ts"], world: ["fork/world.ts", "fork/universal.ts", "fork/world-state.json.gz", "fork/package.json", "fork/package-lock.json"], starknet: ["starknet-devnet/origin.ts"] };
const same = (a, b, text) => existsSync(b) && (text ? readFileSync(a, "utf8").replace(/\r\n/g, "\n") === readFileSync(b, "utf8").replace(/\r\n/g, "\n") : readFileSync(a).equals(readFileSync(b)));
let bad = 0;
for (const [dir, files] of Object.entries(FILES)) for (const f of files) {
  const a = join(from, f), b = join(here, dir, f.replace(/^(fork|starknet-devnet)\//, ""));
  if (check) { if (!same(a, b, !f.endsWith(".gz"))) { bad++; console.log(`differs: ${dir}/${f}`); } } else { mkdirSync(join(here, dir), { recursive: true }); cpSync(a, b); }
}
console.log(check ? `${bad} files differ from ${from}` : `copied from ${from}`); process.exit(bad ? 1 : 0);
