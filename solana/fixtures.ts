// Builds solana/fixtures/swaps.json.gz: real Jupiter v6 swap transactions for the track's wallet, and a copy of every
// mainnet account they touch (pools, vaults, tick arrays, oracles, mints, lookup tables, the Orca Whirlpool program),
// read from a public RPC. Run it only to refresh the snapshot; the track itself never touches the network, except to
// fetch the Jupiter program, which is not committed (see README, "Solana track").
//   npx --prefix solana tsx solana/fixtures.ts            needs network: lite-api.jup.ag and a mainnet RPC
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";

const here = dirname(fileURLToPath(import.meta.url)), RPC = process.env.SOLANA_RPC ?? "https://api.mainnet-beta.solana.com", JUP_API = "https://lite-api.jup.ag/swap/v1";
const key = (n: number) => Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => (n * 31 + i) % 256));
const W = key(1).publicKey.toBase58();
export const SOL_MINT = "So11111111111111111111111111111111111111112", USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", WHIRLPOOL = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const UPGRADEABLE = "BPFLoaderUpgradeab1e11111111111111111111111", BUILTIN = new Set(["11111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "ComputeBudget111111111111111111111111111111", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo", "AddressLookupTab1e1111111111111111111111111"]);

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function rpc(method: string, params: unknown[]): Promise<any> {
  for (let i = 0; i < 6; i++) { const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).catch(() => null);
    if (r?.ok) { const j: any = await r.json(); if (j.result !== undefined) return j.result; } await sleep(1500 * (i + 1)); }
  throw new Error(`${method} failed`);
}
async function jup(path: string, body?: unknown): Promise<any> {
  for (let i = 0; i < 5; i++) { const r = await fetch(JUP_API + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}).catch(() => null);
    if (r?.ok) { const j: any = await r.json(); if (!j.error) return j; console.error(j.error); } await sleep(2000 * (i + 1)); }
  throw new Error(`Jupiter ${path} failed`);
}

// The swaps the wallet asks for. Only Orca Whirlpool pools, so that one open-source program does the trading.
const SWAPS: { name: string; mintIn: string; mintOut: string; amount: bigint; v2: boolean; legacy?: boolean; shared?: boolean }[] = [
  { name: "sol-usdc", mintIn: SOL_MINT, mintOut: USDC, amount: 1_000_000_000n, v2: true },
  { name: "sol-usdc-legacy", mintIn: SOL_MINT, mintOut: USDC, amount: 1_000_000_000n, v2: true, legacy: true },
  { name: "sol-usdc-shared", mintIn: SOL_MINT, mintOut: USDC, amount: 1_000_000_000n, v2: true, shared: true },
  { name: "sol-usdc-route-v1", mintIn: SOL_MINT, mintOut: USDC, amount: 1_000_000_000n, v2: false },
  { name: "usdc-sol", mintIn: USDC, mintOut: SOL_MINT, amount: 40_000_000n, v2: true },
  { name: "sol-usdc-big", mintIn: SOL_MINT, mintOut: USDC, amount: 3_000_000_000n, v2: true },
];

const out: any = { built: new Date().toISOString(), rpc: RPC.replace(/\?.*$/, ""), api: JUP_API, wallet: W, swaps: [], accounts: {}, programs: {} };
const want = new Set<string>();
for (const s of SWAPS) {
  const q = await jup(`/quote?inputMint=${s.mintIn}&outputMint=${s.mintOut}&amount=${s.amount}&slippageBps=50&onlyDirectRoutes=true&dexes=Whirlpool${s.v2 ? "&instructionVersion=V2" : ""}${s.legacy ? "&asLegacyTransaction=true" : ""}`);
  const r = await jup("/swap", { quoteResponse: q, userPublicKey: W, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: false, useSharedAccounts: !!s.shared, asLegacyTransaction: !!s.legacy, prioritizationFeeLamports: 0 });
  const t = VersionedTransaction.deserialize(Buffer.from(r.swapTransaction, "base64")), alts: Record<string, string[]> = {};
  for (const l of t.message.addressTableLookups) { const a = await rpc("getAccountInfo", [l.accountKey.toBase58(), { encoding: "base64" }]); const d = Buffer.from(a.value.data[0], "base64");
    alts[l.accountKey.toBase58()] = Array.from({ length: (d.length - 56) / 32 }, (_, i) => new PublicKey(d.subarray(56 + 32 * i, 88 + 32 * i)).toBase58()); want.add(l.accountKey.toBase58()); for (const i of [...l.writableIndexes, ...l.readonlyIndexes]) want.add(alts[l.accountKey.toBase58()][i]); }
  for (const k of t.message.staticAccountKeys) want.add(k.toBase58());
  out.swaps.push({ ...s, amount: s.amount.toString(), quote: { inAmount: q.inAmount, outAmount: q.outAmount, pools: q.routePlan.map((p: any) => p.swapInfo.ammKey) }, tx: r.swapTransaction, alts });
  console.log(s.name, q.outAmount, q.routePlan.map((p: any) => p.swapInfo.ammKey).join(","), Object.keys(alts).length ? "lookup tables: " + Object.keys(alts).join(",") : "");
}
// The sandwich: the tick arrays around the price of the first swap's pool, three on each side, and its oracle.
const pool = out.swaps[0].quote.pools[0], pda = (seeds: (string | Buffer)[]) => PublicKey.findProgramAddressSync(seeds.map(s => typeof s === "string" ? Buffer.from(s) : s), new PublicKey(WHIRLPOOL))[0].toBase58();
const pd = Buffer.from((await rpc("getAccountInfo", [pool, { encoding: "base64" }])).value.data[0], "base64"), spacing = pd.readUInt16LE(41), tick = pd.readInt32LE(81), span = 88 * spacing, start = Math.floor(tick / span) * span;
const P = new PublicKey(pool).toBuffer();
out.sandwich = { pool, tickArrays: Object.fromEntries([-3, -2, -1, 0, 1, 2, 3].map(k => [start + k * span, pda(["tick_array", P, String(start + k * span)])])), oracle: pda(["oracle", P]) };
for (const k of [pool, ...Object.values(out.sandwich.tickArrays) as string[], out.sandwich.oracle]) want.add(k);
want.add(SOL_MINT); want.add(USDC);
for (const k of [W, ...BUILTIN]) want.delete(k);
// every account in one consistent read, as far as the RPC allows (100 per call)
const keys = [...want].filter(k => !k.startsWith("Sysvar")).sort();
let slot = 0;
for (let i = 0; i < keys.length; i += 100) { const r = await rpc("getMultipleAccounts", [keys.slice(i, i + 100), { encoding: "base64" }]); slot = Math.max(slot, r.context.slot);
  for (const [j, a] of r.value.entries()) { if (!a) continue; const k = keys[i + j];
    if (a.executable) { if (a.owner !== UPGRADEABLE) throw new Error(`${k}: a program of another loader`); out.programs[k] = null; continue; }
    out.accounts[k] = { owner: a.owner, lamports: String(a.lamports), data: a.data[0] }; } }
out.slot = slot; out.time = (await rpc("getBlockTime", [slot]).catch(() => null)) ?? Math.floor(Date.now() / 1000);
for (const p of Object.keys(out.programs)) {
  const acc = Buffer.from((await rpc("getAccountInfo", [p, { encoding: "base64" }])).value.data[0], "base64"), data = new PublicKey(acc.subarray(4, 36)).toBase58();
  const elf = Buffer.from((await rpc("getAccountInfo", [data, { encoding: "base64" }])).value.data[0], "base64").subarray(45), sha256 = createHash("sha256").update(elf).digest("hex");
  // Orca Whirlpool is open source (Apache-2.0) and committed; Jupiter's program has no public licence: only its hash is kept.
  out.programs[p] = p === WHIRLPOOL ? { sha256, elf: elf.toString("base64"), licence: "Apache-2.0, https://github.com/orca-so/whirlpools" } : { sha256, programData: data, licence: "none published; fetched from the chain when the track runs" };
  console.log("program", p, elf.length, "bytes", sha256);
}
mkdirSync(join(here, "fixtures"), { recursive: true });
writeFileSync(join(here, "fixtures", "swaps.json.gz"), gzipSync(JSON.stringify(out), { level: 9 }));
console.log(`slot ${slot}: ${Object.keys(out.accounts).length} accounts, ${Object.keys(out.programs).length} programs`);
