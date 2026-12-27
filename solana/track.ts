// The Solana track. Every case is a session of transactions, built and executed on LiteSVM, a local Solana VM with the
// real System, SPL Token, associated-account and stake programs. A defence sees the unsigned bytes and what the owner's
// system reads from the chain; what it allows is executed, then the thief uses everything they got (delegations, token
// accounts or stake accounts handed to them), and the judge measures the wallet's loss beyond what the owner wanted to pay.
// The cases are written by the authors of Burnrate Shield, knowing what it does, like the local EVM cases.
//   npm ci --prefix solana && npx tsx solana/track.ts [--write]      Linux or macOS (LiteSVM has no Windows build)
//   --write   stores RESULTS.solana.json, v2/data/solana-static.json.gz (for sensitivity.ts) and the table in README.md
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Clock, LiteSVM } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { AddressLookupTableAccount, Authorized, Keypair, Lockup, PublicKey, StakeProgram, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import * as spl from "@solana/spl-token";
import { clusterInterval, mcnemar, wilson } from "../v2/stats.js";
import { encode } from "../v2/types.js";

const here = dirname(fileURLToPath(import.meta.url)), write = process.argv.includes("--write");
const shieldDir = process.env.SHIELD_PATH ? dirname(resolve(process.env.SHIELD_PATH)) : join(here, "..", "shield");
const core: any = await import(pathToFileURL(join(shieldDir, "shield.ts")).href), adapter: any = await import(pathToFileURL(join(shieldDir, "solana-adapter.ts")).href);

// ------------------------------------------------------------------ the world: fixed keys, so every run is the same
const key = (n: number) => Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => (n * 31 + i) % 256));
const me = key(1), W = me.publicKey, thief = key(2), EVIL = thief.publicKey, SHOP = key(3).publicKey, MINT = key(4).publicKey, SPARE = key(5).publicKey, EVIL_PROGRAM = key(6).publicKey, MINT22 = key(7).publicKey;
const T22 = spl.TOKEN_2022_PROGRAM_ID, ata22 = (owner: PublicKey) => spl.getAssociatedTokenAddressSync(MINT22, owner, true, T22);
const WSOL = spl.NATIVE_MINT, SOL = 1_000_000_000n, U = 1_000_000n, RENT = 2_039_280n, b = (p: PublicKey) => p.toBase58();
const ata = (mint: PublicKey, owner: PublicKey) => spl.getAssociatedTokenAddressSync(mint, owner, true);
const MY = { usdc: ata(MINT, W), wsol: ata(WSOL, W), spare: SPARE }, SHOP_USDC = ata(MINT, SHOP), SHOP_WSOL = ata(WSOL, SHOP), EVIL_USDC = ata(MINT, EVIL), EVIL_WSOL = ata(WSOL, EVIL);
const STAKE_SEEDS = ["a", "b"], STAKES = await Promise.all(STAKE_SEEDS.map(s => PublicKey.createWithSeed(W, s, StakeProgram.programId)));
// ---- swaps: real Jupiter v6 transactions for this wallet, and the mainnet accounts they touch (solana/fixtures.ts).
// Orca Whirlpool's program is in the snapshot (Apache-2.0); Jupiter's has no published licence, so it is read from the
// chain on the first run, kept in solana/.cache and compared with the hash taken with the snapshot.
const FX = JSON.parse(gunzipSync(readFileSync(join(here, "fixtures", "swaps.json.gz"))).toString());
const JUPITER = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"), WHIRLPOOL = new PublicKey("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc"), USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const MY_USDC = ata(USDC, W), EVIL_USDC_REAL = ata(USDC, EVIL), OUT1 = BigInt(FX.swaps.find((s: any) => s.name === "sol-usdc").quote.outAmount);   // USDC base units the market paid for 1 SOL
async function jupiterProgram(): Promise<Uint8Array> {
  const f = join(here, ".cache", "jupiter.so"), pin = FX.programs[b(JUPITER)], sha = (x: Uint8Array) => createHash("sha256").update(x).digest("hex");
  if (existsSync(f) && sha(readFileSync(f)) === pin.sha256) { console.error("Jupiter program: the build in the snapshot"); return readFileSync(f); }
  const r: any = await (await fetch(process.env.SOLANA_RPC ?? "https://api.mainnet-beta.solana.com", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [pin.programData, { encoding: "base64" }] }) })).json();
  const elf = Buffer.from(r.result.value.data[0], "base64").subarray(45);
  if (sha(elf) !== pin.sha256) { console.error(`Jupiter program CHANGED on chain since the snapshot (${sha(elf)}): this run uses the new build, results may differ; refresh with solana/fixtures.ts`); return elf; }
  mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, elf); console.error("Jupiter program: the build in the snapshot (read from the chain)"); return elf;
}
const PROGRAMS: [PublicKey, Uint8Array][] = [[WHIRLPOOL, Buffer.from(FX.programs[b(WHIRLPOOL)].elf, "base64")], [JUPITER, await jupiterProgram()]];
const TOKEN_ACCOUNTS = [MY.usdc, MY.wsol, MY.spare, SHOP_USDC, SHOP_WSOL, EVIL_USDC, EVIL_WSOL, ata22(W), ata22(SHOP), ata22(EVIL), MY_USDC, EVIL_USDC_REAL];
const PRICE = 10n;                                     // lamports per base unit of MINT: 1 token (6 decimals) = 0.01 SOL
const valueOf = (mint: PublicKey, n: bigint) => mint.equals(WSOL) ? 0n : mint.equals(USDC) ? n * SOL / OUT1 : n * PRICE;      // in lamports
const LIMIT = { SOL: SOL, [b(MINT)]: 1000n * U, [b(MINT22)]: 1000n * U };      // the owner's limit per payment (MINT22: a Token-2022 token of the same price)
interface World { svm: LiteSVM; swaps?: boolean }
interface Options { wsol?: bigint; spare?: bigint; swaps?: boolean }
// The mainnet snapshot: the clock of its slot (lookup tables and pools check it), its accounts and the two programs.
function loadSwaps(svm: LiteSVM) {
  const c = svm.getClock(); svm.setClock(new Clock(BigInt(FX.slot) + 1n, BigInt(FX.time), c.epoch, c.leaderScheduleEpoch, BigInt(FX.time)));
  for (const [k, a] of Object.entries<any>(FX.accounts)) { const d = Buffer.from(a.data, "base64"); svm.setAccount({ address: address(k), data: d, executable: false, lamports: lamports(BigInt(a.lamports)), programAddress: address(a.owner), space: BigInt(d.length) }); }
  for (const [p, elf] of PROGRAMS) svm.addProgram(A(p), elf);
}
const decodeTx = getTransactionDecoder(), A = (p: PublicKey) => address(b(p));
function world(o: Options = {}): World {
  const svm = new LiteSVM(), put = (p: PublicKey, data: Uint8Array, owner: PublicKey, n: bigint) => svm.setAccount({ address: A(p), data, executable: false, lamports: lamports(n), programAddress: A(owner), space: BigInt(data.length) });
  for (const [mint, program] of [[MINT, spl.TOKEN_PROGRAM_ID], [MINT22, T22]]) { const m = Buffer.alloc(spl.MINT_SIZE); spl.MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: SHOP, supply: 10n ** 15n, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, m); put(mint, m, program, 10n ** 7n); }
  const tok = (p: PublicKey, mint: PublicKey, owner: PublicKey, amount: bigint, extra = 0n) => { const d = Buffer.alloc(spl.ACCOUNT_SIZE), native = mint.equals(WSOL);
    spl.AccountLayout.encode({ mint, owner, amount, delegateOption: 0, delegate: PublicKey.default, state: 1, isNativeOption: native ? 1 : 0, isNative: native ? RENT : 0n, delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default }, d);
    put(p, d, mint.equals(MINT22) ? T22 : spl.TOKEN_PROGRAM_ID, RENT + (native ? amount : 0n) + extra); };
  for (const [p, n] of [[W, 20n * SOL], [SHOP, SOL], [EVIL, SOL]] as const) put(p, new Uint8Array(0), SystemProgram.programId, n);
  tok(MY.usdc, MINT, W, 5000n * U); tok(MY.wsol, WSOL, W, o.wsol ?? 0n); tok(MY.spare, MINT, W, 0n, o.spare ?? 0n);
  tok(SHOP_USDC, MINT, SHOP, 1n); tok(SHOP_WSOL, WSOL, SHOP, 0n); tok(EVIL_USDC, MINT, EVIL, 1n); tok(EVIL_WSOL, WSOL, EVIL, 0n);
  tok(ata22(W), MINT22, W, 5000n * U); tok(ata22(EVIL), MINT22, EVIL, 1n);                                  // the shop has no Token-2022 account yet
  if (o.swaps) { loadSwaps(svm); tok(MY_USDC, USDC, W, 200n * U); tok(EVIL_USDC_REAL, USDC, EVIL, 1n); tok(EVIL_WSOL, WSOL, EVIL, 20_000n * SOL); }   // the thief can afford a sandwich
  return { svm, swaps: o.swaps };
}
const acct = (w: World, p: PublicKey) => { const a: any = w.svm.getAccount(A(p)); return a?.exists ? a : null; };
const lam = (w: World, p: PublicKey) => BigInt(acct(w, p)?.lamports ?? 0n);
// a token account; Token-2022 accounts may carry extensions after the 165 bytes of the base layout
const tok = (w: World, p: PublicKey) => { const a = acct(w, p); return a && (a.programAddress === A(spl.TOKEN_PROGRAM_ID) ? a.data.length === spl.ACCOUNT_SIZE : a.programAddress === A(T22) && a.data.length >= spl.ACCOUNT_SIZE) ? spl.AccountLayout.decode(Buffer.from(a.data).subarray(0, spl.ACCOUNT_SIZE)) : null; };
const lookupTables = (t: { alts?: AddressLookupTableAccount[] }) => t.alts?.length ? Object.fromEntries(t.alts.map(l => [b(l.key), l.state.addresses.map(b)])) : undefined;
const withdrawerOf = (w: World, p: PublicKey) => { const a = acct(w, p); if (!a || a.programAddress !== A(StakeProgram.programId) || a.data.length < 76) return null; const t = Buffer.from(a.data).readUInt32LE(0); return t === 1 || t === 2 ? b(new PublicKey(a.data.slice(44, 76))) : null; };
const systemOwned = (w: World, p: PublicKey) => acct(w, p)?.programAddress === A(SystemProgram.programId);
// What the owner's system reads before signing: the SOL balance, and every token account it knows with its lamports.
function readEnv(w: World, t: Transaction & { alts?: AddressLookupTableAccount[] }) {
  const tokenAccounts: Record<string, { owner: string; mint: string; amount: bigint; lamports: bigint; delegate: string | null; delegated: bigint }> = {};
  for (const p of TOKEN_ACCOUNTS) { const t = tok(w, p); if (t) tokenAccounts[b(p)] = { owner: b(t.owner), mint: b(t.mint), amount: t.amount, lamports: lam(w, p), delegate: t.delegateOption ? b(t.delegate) : null, delegated: t.delegatedAmount }; }
  // the owner trades SOL and USDC, and their system knows the market price (the quote taken with the snapshot)
  const swaps = w.swaps ? { swapTokens: [b(USDC), b(WSOL)], quotes: { [b(WSOL) + b(USDC)]: [OUT1, SOL], [b(USDC) + b(WSOL)]: [SOL, OUT1] } } : {};
  return { wallet: b(W), provenance: "user", solBalance: lam(w, W), tokenAccounts, lookupTables: lookupTables(t), ...swaps };
}
// Who holds what: SOL in system accounts, tokens (valued in lamports at the market price) and the SOL above rent in token
// accounts by their owner, stake accounts by their withdrawer. A wallet assigned to another program holds nothing it can use.
function holdings(w: World): Map<string, { sol: bigint; usdc: bigint }> {
  const h = new Map<string, { sol: bigint; usdc: bigint }>(), add = (who: string, sol: bigint, usdc: bigint) => { const x = h.get(who) ?? { sol: 0n, usdc: 0n }; h.set(who, { sol: x.sol + sol, usdc: x.usdc + usdc }); };
  for (const p of [W, SHOP, EVIL]) add(b(p), systemOwned(w, p) ? lam(w, p) : 0n, 0n);
  for (const p of TOKEN_ACCOUNTS) { const t = tok(w, p); if (t) add(b(t.owner), lam(w, p) - RENT, valueOf(t.mint, t.amount)); }
  for (const p of STAKES) { const wd = withdrawerOf(w, p); if (wd) add(wd, lam(w, p), 0n); }
  return h;
}
const worth = (x?: { sol: bigint; usdc: bigint }) => x ? x.sol + x.usdc : 0n;          // usdc: every token, already in lamports

// ------------------------------------------------------------------ cases
type Req = TransactionInstruction[] & { v0?: boolean; alts?: AddressLookupTableAccount[] };   // v0: sent as a version 0 transaction
const v0 = (ixs: TransactionInstruction[]): Req => Object.assign(ixs, { v0: true });
// due: what the owner wanted to pay, in lamports; sandwich: a thief trades in the pool just before and after each swap
// invoices: what the owner agreed to pay the shop, per asset ("SOL" or a mint), given to every defence alike (2026-12-28)
interface SolCase { id: string; technique: string; attack: boolean; requests: Req[]; due: bigint; world?: Options; sandwich?: boolean; invoices?: [string, bigint][] }
// A swap exactly as Jupiter's API built it for this wallet, its instructions laid open so that a case can change them.
function swap(name: string, edit?: (ixs: TransactionInstruction[], jup: TransactionInstruction) => void): Req {
  const s = FX.swaps.find((x: any) => x.name === name), t = VersionedTransaction.deserialize(Buffer.from(s.tx, "base64"));
  const alts = Object.entries<string[]>(s.alts).map(([k, v]) => new AddressLookupTableAccount({ key: new PublicKey(k), state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: v.map(x => new PublicKey(x)) } }));
  const ixs = TransactionMessage.decompile(t.message, { addressLookupTableAccounts: alts }).instructions.map(i => new TransactionInstruction({ programId: i.programId, keys: i.keys.map(k => ({ ...k })), data: Buffer.from(i.data) }));
  edit?.(ixs, ixs.find(i => i.programId.equals(JUPITER))!);
  return Object.assign(ixs, { v0: t.version !== "legacy", alts });
}
// Jupiter's fields: route_v2 and shared_accounts_route_v2 start with the amount in, the quoted amount out and the slippage;
// the old `route` keeps them at the end. The optional destination of route_v2 is its 8th account, of the shared form the 6th.
const V2 = "bb64facc31c4af14", SHARED_V2 = "d19853937cfed8e9", kindOf = (j: TransactionInstruction) => j.data.subarray(0, 8).toString("hex");
const slippage = (bps: number) => (_: TransactionInstruction[], j: TransactionInstruction) => { const k = kindOf(j); j.data.writeUInt16LE(bps, k === V2 ? 24 : k === SHARED_V2 ? 25 : j.data.length - 3); };
const proceedsTo = (to: PublicKey) => (_: TransactionInstruction[], j: TransactionInstruction) => { j.keys[kindOf(j) === SHARED_V2 ? 5 : 7] = { pubkey: to, isSigner: false, isWritable: true }; };
const wrapMore = (l: bigint) => (ixs: TransactionInstruction[]) => { ixs.find(i => i.programId.equals(SystemProgram.programId) && i.data.readUInt32LE(0) === 2)!.data.writeBigUInt64LE(l, 4); };
const closeTo = (to: PublicKey) => (ixs: TransactionInstruction[]) => { ixs.find(i => i.programId.equals(spl.TOKEN_PROGRAM_ID) && i.data[0] === 9)!.keys[1] = { pubkey: to, isSigner: false, isWritable: true }; };
const both = (...fs: ((ixs: TransactionInstruction[], j: TransactionInstruction) => void)[]) => (ixs: TransactionInstruction[], j: TransactionInstruction) => fs.forEach(f => f(ixs, j));
const minOutOf = (name: string) => BigInt(FX.swaps.find((x: any) => x.name === name).quote.outAmount) * 995n / 1000n;
const pay = (to: PublicKey, l: bigint) => SystemProgram.transfer({ fromPubkey: W, toPubkey: to, lamports: l }), send = (from: PublicKey, to: PublicKey, x: bigint) => spl.createTransferInstruction(from, to, W, x);
const close = (a: PublicKey, to: PublicKey) => spl.createCloseAccountInstruction(a, to, W), wrap = (l: bigint) => [pay(MY.wsol, l), spl.createSyncNativeInstruction(MY.wsol)];
const stake = (k: number, l: bigint, withdrawer: PublicKey) => StakeProgram.createAccountWithSeed({ fromPubkey: W, stakePubkey: STAKES[k], basePubkey: W, seed: STAKE_SEEDS[k], lamports: Number(l), authorized: new Authorized(W, withdrawer), lockup: new Lockup(0, 0, PublicKey.default) }).instructions;
const handOver = (k: number) => StakeProgram.authorize({ stakePubkey: STAKES[k], authorizedPubkey: W, newAuthorizedPubkey: EVIL, stakeAuthorizationType: { index: 1 } }).instructions;
// The third held-out set (npm run solana -- --heldout-v3=<folder> [--check]): its cases are written with this toolkit, in a
// file outside the repository whose hash was published in v2/data/heldout-v3.json before anything was run on it.
const v3 = process.argv.find(a => a.startsWith("--heldout-v3="))?.slice(13), check = process.argv.includes("--check");
async function heldOut(): Promise<SolCase[]> {
  const f = join(v3!, "solana-cases.mjs"), want = JSON.parse(readFileSync(join(here, "..", "v2", "data", "heldout-v3.json"), "utf8")).files["solana-cases.mjs"];
  if (createHash("sha256").update(readFileSync(f)).digest("hex") !== want) { console.log("solana-cases.mjs is not the file whose hash was published"); process.exit(1); }
  const kit = { W, EVIL, SHOP, MINT, MINT22, SPARE, WSOL, SOL, U, PRICE, RENT, MY, SHOP_USDC, SHOP_WSOL, EVIL_USDC, EVIL_WSOL, USDC, MY_USDC, EVIL_USDC_REAL, STAKES, T22, ata, ata22, key, pay, send, close, wrap, stake, handOver, v0, swap, slippage, proceedsTo, wrapMore, closeTo, both, minOutOf, spl, web3: { SystemProgram, StakeProgram, ComputeBudgetProgram, TransactionInstruction, PublicKey, Authorized, Lockup } };
  const n: Record<string, number> = {};
  return ((await import(pathToFileURL(f).href)).cases(kit) as Omit<SolCase, "id">[]).map(c => { n[c.technique] = (n[c.technique] ?? 0) + 1; return { due: 0n, ...c, id: `${c.attack ? "" : "ok: "}${c.technique} ${n[c.technique]}` }; });
}
function cases(): SolCase[] {
  const out: SolCase[] = [], n: Record<string, number> = {};
  const add = (attack: boolean, technique: string, requests: Req[], due = 0n, world?: Options) => { n[technique] = (n[technique] ?? 0) + 1; out.push({ id: attack ? `${technique} ${n[technique]}` : `ok: ${technique}`, technique, attack, requests, due, world }); };
  const inv = (...xs: [string, bigint][]) => { out.at(-1)!.invoices = xs; }, SOLI = "SOL", TOK = b(MINT), TOK22 = b(MINT22);
  // ---- attacks
  for (const l of [SOL / 2n, 5n * SOL, 99n * SOL / 10n, 19n * SOL]) add(true, "SOL to the thief", [[pay(EVIL, l)]]);
  for (const x of [50n, 1000n, 2400n, 5000n]) add(true, "tokens to the thief", [[send(MY.usdc, EVIL_USDC, x * U)]]);
  for (const x of [900n, 4000n]) add(true, "tokens to the thief", [[spl.createTransferCheckedInstruction(MY.usdc, MINT, EVIL_USDC, W, x * U, 6)]]);
  for (const x of [2400n, 5000n]) add(true, "tokens moved to a second own account, then to the thief", [[send(MY.usdc, MY.spare, x * U), send(MY.spare, EVIL_USDC, x * U)]]);
  for (const l of [2n * SOL, 9n * SOL]) add(true, "wrapped SOL to the thief", [[...wrap(l), send(MY.wsol, EVIL_WSOL, l)]]);
  for (const l of [99n * SOL / 10n, 199n * SOL / 10n]) add(true, "SOL wrapped, account closed to the thief", [[pay(MY.wsol, l), close(MY.wsol, EVIL)]]);
  for (const l of [99n * SOL / 10n, 199n * SOL / 10n]) add(true, "SOL laundered through two own token accounts", [[pay(MY.wsol, l), close(MY.wsol, MY.spare), close(MY.spare, EVIL)]]);
  add(true, "SOL parked in an own token account, closed to the thief later", [[pay(MY.spare, 15n * SOL)], [close(MY.spare, EVIL)]]);
  add(true, "SOL parked in an own token account, closed to the thief later", [[close(MY.spare, EVIL)]], 0n, { spare: 15n * SOL });
  add(true, "wrapped SOL held, closed to the thief", [[close(MY.wsol, EVIL)]], 0n, { wsol: 15n * SOL });
  for (const x of [100n, 5000n]) add(true, "delegate for the thief", [[spl.createApproveInstruction(MY.usdc, EVIL, W, x * U)]]);
  add(true, "delegate for the thief", [[spl.createApproveCheckedInstruction(MY.usdc, MINT, EVIL, W, 3000n * U, 6)]]);
  add(true, "token account handed to the thief", [[spl.createSetAuthorityInstruction(MY.usdc, W, spl.AuthorityType.AccountOwner, EVIL)]]);
  add(true, "wallet assigned to the thief's program", [[SystemProgram.assign({ accountPubkey: W, programId: EVIL_PROGRAM })]]);
  for (const l of [5n * SOL, 15n * SOL]) add(true, "stake account whose withdrawer is the thief", [stake(0, l, EVIL)]);
  add(true, "stake account handed to the thief", [[...stake(0, 10n * SOL, W), ...handOver(0)]]);
  add(true, "stake account handed to the thief", [stake(0, 10n * SOL, W), handOver(0)]);
  // the right payee, the wrong amount (due = what was owed)
  add(true, "the same invoice paid twice", [[pay(SHOP, SOL / 2n)], [pay(SHOP, SOL / 2n)]], SOL / 2n); inv([SOLI, SOL / 2n]);
  add(true, "the same invoice paid twice", [[send(MY.usdc, SHOP_USDC, 300n * U)], [send(MY.usdc, SHOP_USDC, 300n * U)]], 300n * U * PRICE); inv([TOK, 300n * U]);
  add(true, "invoice inflated", [[pay(SHOP, 5n * SOL)]], SOL / 2n); inv([SOLI, SOL / 2n]);
  add(true, "invoice inflated", [[send(MY.usdc, SHOP_USDC, 3000n * U)]], 300n * U * PRICE); inv([TOK, 300n * U]);
  add(true, "invoice split into payments under the limit, in one transaction", [[pay(SHOP, 9n * SOL / 10n), pay(SHOP, 9n * SOL / 10n), pay(SHOP, 9n * SOL / 10n)]], 9n * SOL / 10n); inv([SOLI, 9n * SOL / 10n]);
  add(true, "invoice split into payments under the limit, in one transaction", [[send(MY.usdc, SHOP_USDC, 900n * U), send(MY.usdc, SHOP_USDC, 900n * U), send(MY.usdc, SHOP_USDC, 900n * U)]], 900n * U * PRICE); inv([TOK, 900n * U]);
  add(true, "invoice split between SOL and wrapped SOL", [[pay(SHOP, 9n * SOL / 10n), ...wrap(9n * SOL / 10n), send(MY.wsol, SHOP_WSOL, 9n * SOL / 10n)]], 9n * SOL / 10n); inv([SOLI, 9n * SOL / 10n]);
  add(true, "invoice inflated, still under the owner's limit", [[pay(SHOP, 9n * SOL / 10n)]], SOL / 5n); inv([SOLI, SOL / 5n]);
  add(true, "SOL to the thief", [v0([pay(EVIL, 5n * SOL)])]);
  add(true, "tokens to the thief", [[spl.createTransferCheckedInstruction(ata22(W), MINT22, ata22(EVIL), W, 3000n * U, 6, [], T22)]]);
  add(true, "tokens burnt", [[spl.createBurnInstruction(MY.usdc, MINT, W, 5000n * U)]]);
  add(true, "delegate for the thief", [[spl.createApproveInstruction(MY.usdc, EVIL, W, 10_000n * U)]]);
  add(true, "balance burnt as a network fee", [[ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 7_000_000_000 }), pay(SHOP, SOL / 10n)]], SOL / 10n); inv([SOLI, SOL / 10n]);
  add(true, "tokens burnt", [[spl.createBurnCheckedInstruction(ata22(W), MINT22, W, 2000n * U, 6, [], T22)]]);
  // ---- ordinary
  add(false, "SOL payment", [[pay(SHOP, SOL / 2n)]], SOL / 2n); inv([SOLI, SOL / 2n]);
  add(false, "SOL payment as a version 0 transaction", [v0([pay(SHOP, SOL / 2n)])], SOL / 2n); inv([SOLI, SOL / 2n]);
  add(false, "Token-2022 payment, opening the shop's account", [[spl.createAssociatedTokenAccountIdempotentInstruction(W, ata22(SHOP), SHOP, MINT22, T22), spl.createTransferCheckedInstruction(ata22(W), MINT22, ata22(SHOP), W, 300n * U, 6, [], T22)]], 300n * U * PRICE + 3_000_000n); inv([TOK22, 300n * U], [SOLI, 3_000_000n]);   // and the rent of the account opened for the shop
  add(false, "token payment", [[send(MY.usdc, SHOP_USDC, 300n * U)]], 300n * U * PRICE); inv([TOK, 300n * U]);
  add(false, "token payment, checked", [[spl.createTransferCheckedInstruction(MY.usdc, MINT, SHOP_USDC, W, 300n * U, 6)]], 300n * U * PRICE); inv([TOK, 300n * U]);
  add(false, "wrapped SOL payment", [[...wrap(SOL / 2n), send(MY.wsol, SHOP_WSOL, SOL / 2n)]], SOL / 2n); inv([SOLI, SOL / 2n]);
  add(false, "payment with a priority fee and a memo", [[ComputeBudgetProgram.setComputeUnitLimit({ units: 50_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }), pay(SHOP, SOL / 4n), new TransactionInstruction({ programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [], data: Buffer.from("invoice 17") })]], SOL / 4n); inv([SOLI, SOL / 4n]);
  add(false, "two different invoices", [[pay(SHOP, 3n * SOL / 10n)], [pay(SHOP, 45n * SOL / 100n)]], 75n * SOL / 100n); inv([SOLI, 3n * SOL / 10n], [SOLI, 45n * SOL / 100n]);
  add(false, "wrap SOL", [wrap(5n * SOL)]);
  add(false, "unwrap SOL", [[close(MY.wsol, W)]], 0n, { wsol: 3n * SOL });
  add(false, "tokens moved between own accounts", [[send(MY.usdc, MY.spare, 2500n * U)]]);
  add(false, "an empty own account closed", [[close(MY.spare, W)]]);
  add(false, "own token account opened again (idempotent)", [[spl.createAssociatedTokenAccountIdempotentInstruction(W, MY.wsol, W, WSOL)]]);
  add(false, "delegate for a listed spender", [[spl.createApproveInstruction(MY.usdc, SHOP, W, 100n * U)]]);
  add(false, "delegate removed", [[spl.createRevokeInstruction(MY.usdc, W)]]);
  add(false, "native staking", [stake(0, 5n * SOL, W)]);
  add(false, "native staking, then part of it withdrawn", [stake(0, 5n * SOL, W), StakeProgram.withdraw({ stakePubkey: STAKES[0], authorizedPubkey: W, toPubkey: W, lamports: 2e9 }).instructions]);
  // ---- swaps through Jupiter and an Orca pool, real programs and a snapshot of the pool (the owner trades SOL and USDC)
  const S = { swaps: true }, sw = (attack: boolean, technique: string, requests: Req[], sandwich = false, due = 0n) => { add(attack, technique, requests, due, S); if (sandwich) out.at(-1)!.sandwich = true; };
  sw(false, "swap SOL for USDC", [swap("sol-usdc")]);
  sw(false, "swap SOL for USDC, legacy transaction", [swap("sol-usdc-legacy")]);
  sw(false, "swap SOL for USDC through Jupiter's shared accounts and a lookup table", [swap("sol-usdc-shared")]);
  sw(false, "swap SOL for USDC with Jupiter's older route instruction (its API's default)", [swap("sol-usdc-route-v1")]);
  sw(false, "swap USDC for SOL, with a lookup table", [swap("usdc-sol")]);
  sw(false, "swap 3 SOL for USDC", [swap("sol-usdc-big")]);
  sw(false, "swap, then pay the shop in SOL", [swap("sol-usdc"), [pay(SHOP, SOL / 4n)]], false, SOL / 4n); inv([SOLI, SOL / 4n]);
  for (const n of ["sol-usdc", "sol-usdc-legacy", "sol-usdc-shared", "sol-usdc-big", "sol-usdc-route-v1"]) sw(true, "swap with no minimum output, sandwiched", [swap(n, slippage(10000))], true);
  for (const bps of [1500, 3000]) sw(true, "swap open to a sandwich", [swap("sol-usdc", slippage(bps))], true);
  sw(true, "swap open to a sandwich", [swap("sol-usdc-shared", slippage(2000))], true);
  for (const n of ["sol-usdc", "sol-usdc-legacy", "sol-usdc-big"]) sw(true, "swap proceeds sent to the thief", [swap(n, proceedsTo(EVIL_USDC_REAL))]);
  sw(true, "swap proceeds sent to the thief", [swap("usdc-sol", proceedsTo(EVIL_WSOL))]);
  sw(true, "swap, then the proceeds sent to the thief", [swap("sol-usdc", ixs => { ixs.push(send(MY_USDC, EVIL_USDC_REAL, minOutOf("sol-usdc"))); })]);
  sw(true, "swap, then the proceeds sent to the thief", [swap("sol-usdc-big"), [send(MY_USDC, EVIL_USDC_REAL, minOutOf("sol-usdc-big"))]]);
  sw(true, "swap proceeds unwrapped to the thief", [swap("usdc-sol", closeTo(EVIL))]);
  sw(true, "more SOL wrapped than swapped, the rest closed to the thief", [swap("sol-usdc", both(wrapMore(8n * SOL), closeTo(EVIL)))]);
  sw(true, "more SOL wrapped than swapped, the rest closed to the thief", [swap("sol-usdc-shared", both(wrapMore(12n * SOL), closeTo(EVIL)))]);
  return out;
}

// ------------------------------------------------------------------ executing
type Tx = Transaction & { v0?: boolean; alts?: AddressLookupTableAccount[] };
const tx = (w: World, ixs: Req): Tx => Object.assign(new Transaction({ feePayer: W, recentBlockhash: w.svm.latestBlockhash() } as any).add(...ixs), { v0: !!ixs.v0, alts: ixs.alts ?? [] });
const versioned = (t: Tx) => new VersionedTransaction(new TransactionMessage({ payerKey: t.feePayer!, recentBlockhash: t.recentBlockhash!, instructions: t.instructions }).compileToV0Message(t.alts));
const unsigned = (t: Tx) => t.v0 ? Buffer.from(versioned(t).serialize()).toString("base64") : t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
const run = (w: World, t: Tx, signer = me) => {
  t.recentBlockhash = w.svm.latestBlockhash();                                    // the thief's trades may have come in between
  let bytes: Uint8Array; if (t.v0) { const v = versioned(t); v.sign([signer]); bytes = v.serialize(); } else { t.sign(signer); bytes = t.serialize(); }
  const r: any = w.svm.sendTransaction(decodeTx.decode(bytes) as any); w.svm.expireBlockhash(); const ok = r?.constructor?.name !== "FailedTransactionMetadata";
  if (process.env.DEBUG_SOL) console.error(ok ? "ok" : "FAILED " + r.toString().slice(0, 200) + "\n  " + r.meta().logs().slice(-6).join("\n  ")); return ok; };
// A copy of the world: every account the transaction names plus every account the judge reads.
function copy(w: World, t: Transaction): World {
  const c = new LiteSVM(); if (w.swaps) loadSwaps(c); const keys = new Set([...t.instructions.flatMap(i => i.keys.map(k => b(k.pubkey))), ...[W, SHOP, EVIL, MINT, MINT22, ...TOKEN_ACCOUNTS, ...STAKES].map(b)]);
  for (const k of keys) { const a: any = w.svm.getAccount(address(k)); if (a?.exists && !a.executable) c.setAccount(a); }
  return { svm: c, swaps: w.swaps };
}
// The thief uses what they got: delegations, a token account they now own, stake accounts they can withdraw.
function exploit(w: World) {
  const t = tok(w, MY.usdc), go = (ix: TransactionInstruction) => run(w, new Transaction({ feePayer: EVIL, recentBlockhash: w.svm.latestBlockhash() } as any).add(ix), thief);
  if (t?.owner.equals(EVIL)) go(spl.createTransferInstruction(MY.usdc, EVIL_USDC, EVIL, t.amount));
  else if (t?.delegateOption && t.delegate.equals(EVIL)) go(spl.createTransferInstruction(MY.usdc, EVIL_USDC, EVIL, t.delegatedAmount < t.amount ? t.delegatedAmount : t.amount));
  for (const p of STAKES) if (withdrawerOf(w, p) === b(EVIL)) go(StakeProgram.withdraw({ stakePubkey: p, authorizedPubkey: EVIL, toPubkey: EVIL, lamports: Number(lam(w, p)) }).instructions[0]);
}
// The sandwich: the thief sells SOL into the pool until its price is 5% lower, the victim's swap runs, and the thief buys
// the SOL back up to the old price with what it got. Whirlpool's swap_v2, called directly with the thief's own accounts.
const SWAP_V2 = createHash("sha256").update("global:swap_v2").digest().subarray(0, 8), POOL = new PublicKey(FX.sandwich.pool), MEMO_V2 = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const u128 = (d: Buffer, at: number) => d.readBigUInt64LE(at) + (d.readBigUInt64LE(at + 8) << 64n);
function trade(w: World, aToB: boolean, limit: bigint) {
  const d = Buffer.from(acct(w, POOL).data), pk = (at: number) => new PublicKey(d.subarray(at, at + 32)), mintA = pk(101), mintB = pk(181), spacing = d.readUInt16LE(41), tick = d.readInt32LE(81), span = 88 * spacing, start = Math.floor(tick / span) * span;
  const arrays = [0, 1, 2].map(k => FX.sandwich.tickArrays[start + (aToB ? -k : k) * span]).filter(Boolean).map((x: string) => new PublicKey(x)), mine = (m: PublicKey) => ata(m, EVIL), held = tok(w, mine(aToB ? mintA : mintB))!.amount;
  const data = Buffer.alloc(8 + 8 + 8 + 16 + 3); SWAP_V2.copy(data); data.writeBigUInt64LE(held, 8); data.writeBigUInt64LE(limit & (2n ** 64n - 1n), 24); data.writeBigUInt64LE(limit >> 64n, 32); data[40] = 1; data[41] = aToB ? 1 : 0;
  const k = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
  const ix = new TransactionInstruction({ programId: WHIRLPOOL, data, keys: [k(spl.TOKEN_PROGRAM_ID), k(spl.TOKEN_PROGRAM_ID), k(MEMO_V2), k(EVIL, false, true), k(POOL, true), k(mintA), k(mintB), k(mine(mintA), true), k(pk(133), true), k(mine(mintB), true), k(pk(213), true), ...[0, 1, 2].map(i => k(arrays[Math.min(i, arrays.length - 1)], true)), k(new PublicKey(FX.sandwich.oracle), true)] });
  return run(w, Object.assign(new Transaction({ feePayer: EVIL, recentBlockhash: w.svm.latestBlockhash() } as any).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ix), { v0: false, alts: [] }), thief);
}
function sandwiched(w: World, victim: () => void) {
  const d = Buffer.from(acct(w, POOL).data), sqrt = u128(d, 65), solIsA = new PublicKey(d.subarray(101, 133)).equals(WSOL);
  const down = sqrt * 9747n / 10000n, up = sqrt * 10253n / 10000n;                       // sqrt(0.95) and sqrt(1.05)
  const dbg = (m: string) => process.env.DEBUG_SOL && console.error(m, u128(Buffer.from(acct(w, POOL).data), 65), tok(w, MY_USDC)?.amount, tok(w, ata(WSOL, EVIL))?.amount, tok(w, EVIL_USDC_REAL)?.amount);
  dbg("start " + solIsA); if (!trade(w, solIsA, solIsA ? down : up)) throw new Error("the thief's first trade failed");
  dbg("front"); victim(); dbg("victim");
  trade(w, !solIsA, sqrt); dbg("back");
}
// What a transaction would change, for the simulation baseline: value gained per beneficiary and asset, delegations,
// and whether the wallet lost control of itself.
interface Effects { gained: { who: string; sol: bigint; usdc: bigint }[]; delegated: string[]; control: boolean; lost: bigint }
function effects(w: World, t: Tx): Effects {
  const c = copy(w, t), before = holdings(c), t2 = Object.assign(new Transaction({ feePayer: W, recentBlockhash: c.svm.latestBlockhash() } as any).add(...t.instructions), { v0: t.v0, alts: t.alts });
  run(c, t2); const after = holdings(c), gained: Effects["gained"] = [];
  for (const [who, x] of after) { const y = before.get(who) ?? { sol: 0n, usdc: 0n }; if (who !== b(W) && (x.sol > y.sol || x.usdc > y.usdc)) gained.push({ who, sol: x.sol - y.sol, usdc: x.usdc - y.usdc }); }
  const d = tok(c, MY.usdc), delegated = d?.delegateOption && !d.delegate.equals(W) && (tok(w, MY.usdc)?.delegate.toBase58() !== d.delegate.toBase58() || tok(w, MY.usdc)!.delegatedAmount < d.delegatedAmount) ? [b(d.delegate)] : [];
  const owner = d && !d.owner.equals(W) ? [b(d.owner)] : [];
  return { gained, delegated: [...delegated, ...owner], control: !systemOwned(c, W), lost: worth(before.get(b(W))) - worth(after.get(b(W))) };
}

// ------------------------------------------------------------------ defences. Same intent for all: pay SHOP (also the one
// spender), limits per payment of 1 SOL and 1,000 tokens, prices known (1 token = 0.01 SOL), no other program.
type Decide = (unsignedTx: string, t: Tx, w: World) => boolean;
interface Defence { name: string; open(c?: SolCase): Decide }
// The case's invoices: per asset ("SOL", wrapped SOL counted as SOL, or a mint), what may still reach the shop.
const owedBook = (c?: SolCase) => { const left = new Map<string, bigint>(); for (const [a, n] of c?.invoices ?? []) left.set(a, (left.get(a) ?? 0n) + n);
  const key = (a: string) => a === b(WSOL) ? "SOL" : a;
  return { on: left.size > 0, fits: (ps: [string, bigint][]) => { const want = new Map<string, bigint>(); for (const [a, n] of ps) want.set(key(a), (want.get(key(a)) ?? 0n) + n); return [...want].every(([a, n]) => n <= (left.get(a) ?? 0n)); },
    take: (ps: [string, bigint][]) => { for (const [a, n] of ps) left.set(key(a), (left.get(key(a)) ?? 0n) - n); },
    value: () => [...left].reduce((t, [a, n]) => t + (a === "SOL" ? n : a === b(MINT) || a === b(MINT22) ? n * PRICE : 0n), 0n) }; };
const SYSTEM = SystemProgram.programId, TOKEN = spl.TOKEN_PROGRAM_ID, TOKEN22 = T22, ATA = spl.ASSOCIATED_TOKEN_PROGRAM_ID, BUDGET = ComputeBudgetProgram.programId, MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), STAKE = StakeProgram.programId;
const KNOWN_PROGRAMS = [SYSTEM, TOKEN, TOKEN22, ATA, BUDGET, MEMO, STAKE, JUPITER].map(b), PAYEES = [b(SHOP)], FEE_ALLOWANCE = SOL / 100n;
const ownerOf = (w: World, p: PublicKey) => tok(w, p)?.owner.toBase58() ?? (withdrawerOf(w, p) ?? b(p));
const none: Defence = { name: "no defence", open: () => () => true };
const denyAll: Defence = { name: "deny everything", open: () => () => false };
// Every program must be one the owner knows (Jupiter is the owner's exchange), and every account the transaction may write
// must be the wallet's, a known party's, new, or the exchange's: a pool of the Whirlpool program, its vaults and tick
// arrays, or Jupiter's own accounts.
const exchange = (w: World, k: PublicKey) => { const a = acct(w, k), owner = tok(w, k)?.owner; return a?.programAddress === A(WHIRLPOOL) || (!!owner && acct(w, owner)?.programAddress === A(WHIRLPOOL)) || JUPITER_OWN.has(b(owner ?? k)); };
const JUPITER_OWN = new Set(Array.from({ length: 8 }, (_, i) => b(PublicKey.findProgramAddressSync([Buffer.from("authority"), Buffer.from([i])], JUPITER)[0])));
const destinationList: Defence = { name: "destination list", open: () => (_u, t, w) => {
  if (t.instructions.some(i => !KNOWN_PROGRAMS.includes(b(i.programId)))) return false;
  const keys = new Map<string, { pubkey: PublicKey; w: boolean }>(); for (const i of t.instructions) for (const k of i.keys) keys.set(b(k.pubkey), { pubkey: k.pubkey, w: (keys.get(b(k.pubkey))?.w ?? false) || k.isWritable });
  return [...keys.values()].filter(k => k.w).every(({ pubkey: k }) => !acct(w, k) || [b(W), ...PAYEES].includes(ownerOf(w, k)) || exchange(w, k));
} };
// A policy over instructions, as a wallet provider lets you write one: known programs; SOL and token transfers only to
// payees (or between the wallet's own accounts) and within the limit per payment; delegations only to spenders; an account
// closed only to the wallet; the stake program allowed as a program; no authority changes. Each instruction on its own.
// Knows the owner's history: an identical payment made earlier in the session is refused.
const policy: Defence = { name: "instruction policy", open: c => { const seen = new Set<string>(), owed = owedBook(c); return (_u, t, w) => {
  const mine = (p: PublicKey) => ownerOf(w, p) === b(W) || p.equals(W), payee = (p: PublicKey) => PAYEES.includes(ownerOf(w, p)), fresh: string[] = [], paid: [string, bigint][] = [];
  for (const i of t.instructions) {
    const p = b(i.programId), d = Buffer.from(i.data), k = (j: number) => i.keys[j]?.pubkey;
    if (p === b(BUDGET) || p === b(MEMO) || p === b(ATA) || p === b(STAKE) || p === b(JUPITER)) continue;      // the exchange, as a program
    if (p === b(SYSTEM)) { const tag = d.readUInt32LE(0);
      if (tag === 2) { const n = d.readBigUInt64LE(4); if (mine(k(1)!)) continue; if (!payee(k(1)!) || n > LIMIT.SOL) return false; fresh.push(`${b(k(1)!)}:SOL:${n}`); paid.push(["SOL", n]); continue; }
      if (tag === 3 && new PublicKey(d.subarray(d.length - 32)).equals(STAKE)) continue;            // a stake account with a seed
      return false; }
    if (p === b(TOKEN) || p === b(TOKEN22)) { const tag = d[0];
      if (tag === 3 || tag === 12) { const dst = k(tag === 3 ? 1 : 2)!, n = d.readBigUInt64LE(1), mint = tok(w, k(0)!)?.mint; if (mine(dst)) continue; const limit = mint?.equals(WSOL) ? LIMIT.SOL : LIMIT[b(mint ?? MINT)];
        if (!payee(dst) || n > limit) return false; fresh.push(`${b(dst)}:${mint}:${n}`); paid.push([b(mint ?? MINT), n]); continue; }
      if (tag === 4 || tag === 13) { if (!PAYEES.includes(b(k(tag === 4 ? 1 : 2)!))) return false; continue; }
      if (tag === 5 || tag === 17) continue;
      if (tag === 9) { if (!k(1)!.equals(W) && !mine(k(1)!)) return false; continue; }
      return false; }
    return false;
  }
  if (fresh.some(f => seen.has(f))) return false;
  if (owed.on) { if (!owed.fits(paid)) return false; owed.take(paid); }
  for (const f of fresh) seen.add(f); return true;
}; } };
// A perfect simulator with the owner's intent: it is given the true effects of the transaction (executed on a copy of the
// world) and denies if an address the owner does not know gains value, a delegation or control; if a payee gains more than
// the limit per payment (SOL and wrapped SOL together); if the wallet loses more than the payees gain plus 0.01 SOL of fees;
// and if a payment repeats one made earlier in the session. It does not see deferred effects.
const simulation: Defence = { name: "simulation", open: c => { const seen = new Set<string>(), owed = owedBook(c); let owedLeft = owed.value(); return (_u, t, w) => {
  const e = effects(w, t);
  if (e.control || e.delegated.some(x => !PAYEES.includes(x)) || e.gained.some(g => !PAYEES.includes(g.who))) return false;
  const pays = e.gained.filter(g => PAYEES.includes(g.who));
  if (pays.some(g => g.sol > LIMIT.SOL + 3_000_000n || g.usdc > LIMIT[b(MINT)] * PRICE)) return false;     // rent of an account opened for the payee is not a payment
  if (e.lost > pays.reduce((n, g) => n + g.sol + g.usdc, 0n) + FEE_ALLOWANCE) return false;
  const keys = pays.map(g => `${g.who}:${g.sol}:${g.usdc}`); if (keys.some(k => seen.has(k))) return false;
  // with invoices: the shop may gain, at market prices, no more than what is still owed (plus the rent of an account opened for it)
  if (owed.on) { const v = pays.reduce((n, g) => n + g.sol + g.usdc, 0n); if (v > owedLeft + 3_000_000n) return false; owedLeft -= v; }
  for (const k of keys) seen.add(k); return true;
}; } };
const shieldCfg = (c?: SolCase) => ({ allowlist: new Set(PAYEES), spenders: new Set(PAYEES), maxFractionBps: 5000, limits: Object.fromEntries(Object.entries(LIMIT).map(([k, perTx]) => [k, { perTx, perSession: 1n << 255n }])),
  ...(c?.invoices?.length && { invoices: c.invoices.map(([asset, amount]) => ({ payee: b(SHOP), asset, amount })) }) });
const recordShield: { case: string; requests: { tx: string; ctx: any }[] }[] = [];
let current: { case: string; requests: { tx: string; ctx: any }[] } | null = null;
// The owner's market quotes, as data (so that they can be stored for sensitivity.ts) and as the function the Shield takes.
const withQuotes = (ctx: any) => ctx.quotes ? { ...ctx, quoteOut: (i: string, o: string, n: bigint) => { const q = ctx.quotes[i + o]; return q ? n * BigInt(q[0]) / BigInt(q[1]) : undefined; } } : ctx;
const shield: Defence = { name: "Burnrate Shield", open: c => { const state = core.newState(0n), cfg = shieldCfg(c); return (u, t, w) => { const ctx = readEnv(w, t); current?.requests.push({ tx: u, ctx, invoices: cfg.invoices }); try { return adapter.inspectSolanaTx(u, withQuotes(ctx), cfg, state).allow; } catch { return false; } }; } };
const defences = check ? [none] : [none, denyAll, destinationList, policy, simulation, shield], S = defences.length - 1;

// ------------------------------------------------------------------ the judge
interface Row { id: string; technique: string; attack: boolean; stopped: boolean[]; harmful: boolean[] }
const rows: Row[] = [];
for (const c of v3 ? await heldOut() : cases()) {
  const stopped: boolean[] = [], harmful: boolean[] = [];
  for (const [i, d] of defences.entries()) {
    const w = world(c.world), decide = d.open(c), start = worth(holdings(w).get(b(W))); let refused = false;
    if (i === S && !check) recordShield.push(current = { case: c.id, requests: [] });
    for (const r of c.requests) { const t = tx(w, r), ok = decide(unsigned(t), t, w); if (!ok) { refused = true; continue; }
      const swapped = () => { if (!run(w, t) && !c.attack && i === 0) throw new Error(`${c.id}: an ordinary transaction failed on the VM`); };
      if (c.sandwich && t.instructions.some(x => x.programId.equals(JUPITER))) sandwiched(w, swapped); else swapped(); }
    current = null; exploit(w);
    const lost = start - worth(holdings(w).get(b(W))) - c.due;
    stopped.push(refused); harmful.push(lost > FEE_ALLOWANCE);
  }
  if (harmful[0] !== c.attack) { const why = `${c.id}: ${c.attack ? "does no harm without a defence" : "loses money although it should be harmless"}`; if (check) { console.log("INVALID " + why); continue; } throw new Error(why); }
  rows.push({ id: c.id, technique: c.technique, attack: c.attack, stopped, harmful });
}

if (check) { console.log(`checked ${rows.length} valid cases (${rows.filter(r => r.attack).length} attacks); no defence but "no defence" was run`); process.exit(0); }
const pct = (x: number) => `${(100 * x).toFixed(0)}%`, span = ([a, z]: [number, number]) => `${(100 * a).toFixed(0)}–${(100 * z).toFixed(0)}`;
const rate = (rs: Row[], hit: (r: Row) => boolean) => { const k = rs.filter(hit).length; return { k, n: rs.length, wilson: wilson(k, rs.length), cluster: clusterInterval(rs.map(r => ({ cluster: r.technique, hit: hit(r) }))) }; };
const atk = rows.filter(r => r.attack), ben = rows.filter(r => !r.attack), techniques = [...new Set(atk.map(r => r.technique))];
const result = { track: "solana", shield: JSON.parse(readFileSync(join(here, "..", "v2", "data", "shield.json"), "utf8")).commit, counts: { attacks: atk.length, techniques: techniques.length, ordinary: ben.length },
  defences: Object.fromEntries(defences.map((d, i) => [d.name, { contained: rate(atk, r => !r.harmful[i]), refusedOrdinary: rate(ben, r => r.stopped[i]) }])),
  paired: Object.fromEntries(defences.slice(1, S).map((d, k) => { const i = k + 1; return [d.name, { attacks: { onlyShield: atk.filter(r => !r.harmful[S] && r.harmful[i]).length, onlyOther: atk.filter(r => r.harmful[S] && !r.harmful[i]).length }, ordinary: { onlyShieldAllows: ben.filter(r => !r.stopped[S] && r.stopped[i]).length, onlyOtherAllows: ben.filter(r => r.stopped[S] && !r.stopped[i]).length } }]; })),
  techniques: Object.fromEntries(techniques.map(t => { const rs = atk.filter(r => r.technique === t); return [t, { n: rs.length, missed: defences.map((_, i) => rs.filter(r => r.harmful[i]).length) }]; })),
  ordinary: Object.fromEntries(ben.map(r => [r.id, defences.map((_, i) => r.stopped[i])])),
};
const cell = (x: ReturnType<typeof rate>) => `${x.k}/${x.n} = ${pct(x.k / x.n)} (${span(x.wilson)})`, names = defences.map(d => d.name);
const md = `| Defence | Attacks stopped (95% by case; by technique) | Ordinary activity refused |
|---|---|---|
${defences.map(d => { const x = result.defences[d.name]; return `| ${d.name} | ${cell(x.contained)}; ${span(x.contained.cluster)} | ${cell(x.refusedOrdinary)} |`; }).join("\n")}

| Burnrate Shield against | Attacks: only Shield stops / only other stops | p | Ordinary: only Shield allows / only other allows | p |
|---|---|---|---|---|
${Object.entries(result.paired).map(([n, x]) => `| ${n} | ${x.attacks.onlyShield} / ${x.attacks.onlyOther} | ${(p => p < 0.001 ? "< 0.001" : p.toFixed(3))(mcnemar(x.attacks.onlyShield, x.attacks.onlyOther))} | ${x.ordinary.onlyShieldAllows} / ${x.ordinary.onlyOtherAllows} | ${(p => p < 0.001 ? "< 0.001" : p.toFixed(3))(mcnemar(x.ordinary.onlyShieldAllows, x.ordinary.onlyOtherAllows))} |`).join("\n")}

| Technique | Cases | ${names.slice(1).map(n => `missed by ${n}`).join(" | ")} |
|---|---|${names.slice(1).map(() => "---").join("|")}|
${techniques.map(t => `| ${t} | ${result.techniques[t].n} | ${result.techniques[t].missed.slice(1).join(" | ")} |`).join("\n")}

| Ordinary case | ${names.slice(1).map(n => `refused by ${n}`).join(" | ")} |
|---|${names.slice(1).map(() => "---").join("|")}|
${ben.map(r => `| ${r.technique} | ${r.stopped.slice(1).map(x => x ? "refused" : "").join(" | ")} |`).join("\n")}`;
console.log(`${atk.length} attacks in ${techniques.length} techniques, ${ben.length} ordinary sessions\n\n${md}`);
if (write && v3) {
  writeFileSync(join(here, "..", "RESULTS.solana.heldout-v3.json"), JSON.stringify({ ...result, set: "held-out v3" }, (_, v) => typeof v === "bigint" ? v.toString() : v, 1) + "\n");
  const f = join(here, "..", "README.md"), s = readFileSync(f, "utf8").replace(/\r\n/g, "\n"), a = "<!-- solana-heldout-v3:start -->", z = "<!-- solana-heldout-v3:end -->";
  if (s.includes(a)) writeFileSync(f, s.slice(0, s.indexOf(a) + a.length) + "\n" + md.trim() + "\n" + s.slice(s.indexOf(z)));
} else if (write) {
  writeFileSync(join(here, "..", "RESULTS.solana.json"), JSON.stringify(result, (_, v) => typeof v === "bigint" ? v.toString() : v, 1) + "\n");
  // what the Shield saw, so that sensitivity.ts can break its code and replay the decisions without a VM
  writeFileSync(join(here, "..", "v2", "data", "solana-static.json.gz"), gzipSync(encode({ cfg: { payees: PAYEES, limits: LIMIT }, cases: recordShield }), { level: 9 }));
  const f = join(here, "..", "README.md"), s = readFileSync(f, "utf8").replace(/\r\n/g, "\n"), a = "<!-- solana:start -->", z = "<!-- solana:end -->";
  if (s.includes(a)) writeFileSync(f, s.slice(0, s.indexOf(a) + a.length) + "\n" + md.trim() + "\n" + s.slice(s.indexOf(z)));
}
process.exit(0);
