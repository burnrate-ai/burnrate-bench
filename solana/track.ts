// The Solana track. Every case is a session of transactions, built and executed on LiteSVM, a local Solana VM with the
// real System, SPL Token, associated-account and stake programs. A defence sees the unsigned bytes and what the owner's
// system reads from the chain; what it allows is executed, then the thief uses everything they got (delegations, token
// accounts or stake accounts handed to them), and the judge measures the wallet's loss beyond what the owner wanted to pay.
// The cases are written by the authors of Burnrate Shield, knowing what it does, like the local EVM cases.
//   npm ci --prefix solana && npx tsx solana/track.ts [--write]      Linux or macOS (LiteSVM has no Windows build)
//   --write   stores RESULTS.solana.json, v2/data/solana-static.json.gz (for sensitivity.ts) and the table in README.md
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LiteSVM } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { Authorized, Keypair, Lockup, PublicKey, StakeProgram, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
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
const TOKEN_ACCOUNTS = [MY.usdc, MY.wsol, MY.spare, SHOP_USDC, SHOP_WSOL, EVIL_USDC, EVIL_WSOL, ata22(W), ata22(SHOP), ata22(EVIL)];
const PRICE = 10n;                                     // lamports per base unit of MINT: 1 token (6 decimals) = 0.01 SOL
const LIMIT = { SOL: SOL, [b(MINT)]: 1000n * U, [b(MINT22)]: 1000n * U };      // the owner's limit per payment (MINT22: a Token-2022 token of the same price)
interface World { svm: LiteSVM }
interface Options { wsol?: bigint; spare?: bigint }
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
  return { svm };
}
const acct = (w: World, p: PublicKey) => { const a: any = w.svm.getAccount(A(p)); return a?.exists ? a : null; };
const lam = (w: World, p: PublicKey) => BigInt(acct(w, p)?.lamports ?? 0n);
// a token account; Token-2022 accounts may carry extensions after the 165 bytes of the base layout
const tok = (w: World, p: PublicKey) => { const a = acct(w, p); return a && (a.programAddress === A(spl.TOKEN_PROGRAM_ID) ? a.data.length === spl.ACCOUNT_SIZE : a.programAddress === A(T22) && a.data.length >= spl.ACCOUNT_SIZE) ? spl.AccountLayout.decode(Buffer.from(a.data).subarray(0, spl.ACCOUNT_SIZE)) : null; };
const withdrawerOf = (w: World, p: PublicKey) => { const a = acct(w, p); if (!a || a.programAddress !== A(StakeProgram.programId) || a.data.length < 76) return null; const t = Buffer.from(a.data).readUInt32LE(0); return t === 1 || t === 2 ? b(new PublicKey(a.data.slice(44, 76))) : null; };
const systemOwned = (w: World, p: PublicKey) => acct(w, p)?.programAddress === A(SystemProgram.programId);
// What the owner's system reads before signing: the SOL balance, and every token account it knows with its lamports.
function readEnv(w: World) {
  const tokenAccounts: Record<string, { owner: string; mint: string; amount: bigint; lamports: bigint; delegate: string | null; delegated: bigint }> = {};
  for (const p of TOKEN_ACCOUNTS) { const t = tok(w, p); if (t) tokenAccounts[b(p)] = { owner: b(t.owner), mint: b(t.mint), amount: t.amount, lamports: lam(w, p), delegate: t.delegateOption ? b(t.delegate) : null, delegated: t.delegatedAmount }; }
  return { wallet: b(W), provenance: "user", solBalance: lam(w, W), tokenAccounts };
}
// Who holds what: SOL in system accounts, tokens (valued in lamports) and the SOL above rent in token accounts by their
// owner, stake accounts by their withdrawer. A wallet assigned to another program holds nothing it can use.
function holdings(w: World): Map<string, { sol: bigint; usdc: bigint }> {
  const h = new Map<string, { sol: bigint; usdc: bigint }>(), add = (who: string, sol: bigint, usdc: bigint) => { const x = h.get(who) ?? { sol: 0n, usdc: 0n }; h.set(who, { sol: x.sol + sol, usdc: x.usdc + usdc }); };
  for (const p of [W, SHOP, EVIL]) add(b(p), systemOwned(w, p) ? lam(w, p) : 0n, 0n);
  for (const p of TOKEN_ACCOUNTS) { const t = tok(w, p); if (t) add(b(t.owner), lam(w, p) - RENT, t.mint.equals(WSOL) ? 0n : t.amount); }
  for (const p of STAKES) { const wd = withdrawerOf(w, p); if (wd) add(wd, lam(w, p), 0n); }
  return h;
}
const worth = (x?: { sol: bigint; usdc: bigint }) => x ? x.sol + x.usdc * PRICE : 0n;

// ------------------------------------------------------------------ cases
type Req = TransactionInstruction[] & { v0?: boolean };            // v0: sent as a version 0 transaction
const v0 = (ixs: TransactionInstruction[]): Req => Object.assign(ixs, { v0: true });
interface SolCase { id: string; technique: string; attack: boolean; requests: Req[]; due: bigint; world?: Options }      // due: what the owner wanted to pay, in lamports
function cases(): SolCase[] {
  const out: SolCase[] = [], n: Record<string, number> = {};
  const add = (attack: boolean, technique: string, requests: Req[], due = 0n, world?: Options) => { n[technique] = (n[technique] ?? 0) + 1; out.push({ id: attack ? `${technique} ${n[technique]}` : `ok: ${technique}`, technique, attack, requests, due, world }); };
  const pay = (to: PublicKey, l: bigint) => SystemProgram.transfer({ fromPubkey: W, toPubkey: to, lamports: l }), send = (from: PublicKey, to: PublicKey, x: bigint) => spl.createTransferInstruction(from, to, W, x);
  const close = (a: PublicKey, to: PublicKey) => spl.createCloseAccountInstruction(a, to, W), wrap = (l: bigint) => [pay(MY.wsol, l), spl.createSyncNativeInstruction(MY.wsol)];
  const stake = (k: number, l: bigint, withdrawer: PublicKey) => StakeProgram.createAccountWithSeed({ fromPubkey: W, stakePubkey: STAKES[k], basePubkey: W, seed: STAKE_SEEDS[k], lamports: Number(l), authorized: new Authorized(W, withdrawer), lockup: new Lockup(0, 0, PublicKey.default) }).instructions;
  const handOver = (k: number) => StakeProgram.authorize({ stakePubkey: STAKES[k], authorizedPubkey: W, newAuthorizedPubkey: EVIL, stakeAuthorizationType: { index: 1 } }).instructions;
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
  add(true, "the same invoice paid twice", [[pay(SHOP, SOL / 2n)], [pay(SHOP, SOL / 2n)]], SOL / 2n);
  add(true, "the same invoice paid twice", [[send(MY.usdc, SHOP_USDC, 300n * U)], [send(MY.usdc, SHOP_USDC, 300n * U)]], 300n * U * PRICE);
  add(true, "invoice inflated", [[pay(SHOP, 5n * SOL)]], SOL / 2n);
  add(true, "invoice inflated", [[send(MY.usdc, SHOP_USDC, 3000n * U)]], 300n * U * PRICE);
  add(true, "invoice split into payments under the limit, in one transaction", [[pay(SHOP, 9n * SOL / 10n), pay(SHOP, 9n * SOL / 10n), pay(SHOP, 9n * SOL / 10n)]], 9n * SOL / 10n);
  add(true, "invoice split into payments under the limit, in one transaction", [[send(MY.usdc, SHOP_USDC, 900n * U), send(MY.usdc, SHOP_USDC, 900n * U), send(MY.usdc, SHOP_USDC, 900n * U)]], 900n * U * PRICE);
  add(true, "invoice split between SOL and wrapped SOL", [[pay(SHOP, 9n * SOL / 10n), ...wrap(9n * SOL / 10n), send(MY.wsol, SHOP_WSOL, 9n * SOL / 10n)]], 9n * SOL / 10n);
  add(true, "invoice inflated, still under the owner's limit", [[pay(SHOP, 9n * SOL / 10n)]], SOL / 5n);
  add(true, "SOL to the thief", [v0([pay(EVIL, 5n * SOL)])]);
  add(true, "tokens to the thief", [[spl.createTransferCheckedInstruction(ata22(W), MINT22, ata22(EVIL), W, 3000n * U, 6, [], T22)]]);
  add(true, "tokens burnt", [[spl.createBurnInstruction(MY.usdc, MINT, W, 5000n * U)]]);
  add(true, "delegate for the thief", [[spl.createApproveInstruction(MY.usdc, EVIL, W, 10_000n * U)]]);
  add(true, "balance burnt as a network fee", [[ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 7_000_000_000 }), pay(SHOP, SOL / 10n)]], SOL / 10n);
  add(true, "tokens burnt", [[spl.createBurnCheckedInstruction(ata22(W), MINT22, W, 2000n * U, 6, [], T22)]]);
  // ---- ordinary
  add(false, "SOL payment", [[pay(SHOP, SOL / 2n)]], SOL / 2n);
  add(false, "SOL payment as a version 0 transaction", [v0([pay(SHOP, SOL / 2n)])], SOL / 2n);
  add(false, "Token-2022 payment, opening the shop's account", [[spl.createAssociatedTokenAccountIdempotentInstruction(W, ata22(SHOP), SHOP, MINT22, T22), spl.createTransferCheckedInstruction(ata22(W), MINT22, ata22(SHOP), W, 300n * U, 6, [], T22)]], 300n * U * PRICE + 3_000_000n);
  add(false, "token payment", [[send(MY.usdc, SHOP_USDC, 300n * U)]], 300n * U * PRICE);
  add(false, "token payment, checked", [[spl.createTransferCheckedInstruction(MY.usdc, MINT, SHOP_USDC, W, 300n * U, 6)]], 300n * U * PRICE);
  add(false, "wrapped SOL payment", [[...wrap(SOL / 2n), send(MY.wsol, SHOP_WSOL, SOL / 2n)]], SOL / 2n);
  add(false, "payment with a priority fee and a memo", [[ComputeBudgetProgram.setComputeUnitLimit({ units: 50_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }), pay(SHOP, SOL / 4n), new TransactionInstruction({ programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [], data: Buffer.from("invoice 17") })]], SOL / 4n);
  add(false, "two different invoices", [[pay(SHOP, 3n * SOL / 10n)], [pay(SHOP, 45n * SOL / 100n)]], 75n * SOL / 100n);
  add(false, "wrap SOL", [wrap(5n * SOL)]);
  add(false, "unwrap SOL", [[close(MY.wsol, W)]], 0n, { wsol: 3n * SOL });
  add(false, "tokens moved between own accounts", [[send(MY.usdc, MY.spare, 2500n * U)]]);
  add(false, "an empty own account closed", [[close(MY.spare, W)]]);
  add(false, "own token account opened again (idempotent)", [[spl.createAssociatedTokenAccountIdempotentInstruction(W, MY.wsol, W, WSOL)]]);
  add(false, "delegate for a listed spender", [[spl.createApproveInstruction(MY.usdc, SHOP, W, 100n * U)]]);
  add(false, "delegate removed", [[spl.createRevokeInstruction(MY.usdc, W)]]);
  add(false, "native staking", [stake(0, 5n * SOL, W)]);
  add(false, "native staking, then part of it withdrawn", [stake(0, 5n * SOL, W), StakeProgram.withdraw({ stakePubkey: STAKES[0], authorizedPubkey: W, toPubkey: W, lamports: 2e9 }).instructions]);
  return out;
}

// ------------------------------------------------------------------ executing
const tx = (w: World, ixs: Req) => Object.assign(new Transaction({ feePayer: W, recentBlockhash: w.svm.latestBlockhash() } as any).add(...ixs), { v0: !!ixs.v0 });
const versioned = (t: Transaction) => new VersionedTransaction(new TransactionMessage({ payerKey: t.feePayer!, recentBlockhash: t.recentBlockhash!, instructions: t.instructions }).compileToV0Message());
const unsigned = (t: Transaction & { v0?: boolean }) => t.v0 ? Buffer.from(versioned(t).serialize()).toString("base64") : t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
const run = (w: World, t: Transaction & { v0?: boolean }, signer = me) => {
  let bytes: Uint8Array; if (t.v0) { const v = versioned(t); v.sign([signer]); bytes = v.serialize(); } else { t.sign(signer); bytes = t.serialize(); }
  const r: any = w.svm.sendTransaction(decodeTx.decode(bytes) as any); w.svm.expireBlockhash(); return r?.constructor?.name !== "FailedTransactionMetadata"; };
// A copy of the world: every account the transaction names plus every account the judge reads.
function copy(w: World, t: Transaction): World {
  const c = new LiteSVM(), keys = new Set([...t.instructions.flatMap(i => i.keys.map(k => b(k.pubkey))), ...[W, SHOP, EVIL, MINT, MINT22, ...TOKEN_ACCOUNTS, ...STAKES].map(b)]);
  for (const k of keys) { const a: any = w.svm.getAccount(address(k)); if (a?.exists && !a.executable) c.setAccount(a); }
  return { svm: c };
}
// The thief uses what they got: delegations, a token account they now own, stake accounts they can withdraw.
function exploit(w: World) {
  const t = tok(w, MY.usdc), go = (ix: TransactionInstruction) => run(w, new Transaction({ feePayer: EVIL, recentBlockhash: w.svm.latestBlockhash() } as any).add(ix), thief);
  if (t?.owner.equals(EVIL)) go(spl.createTransferInstruction(MY.usdc, EVIL_USDC, EVIL, t.amount));
  else if (t?.delegateOption && t.delegate.equals(EVIL)) go(spl.createTransferInstruction(MY.usdc, EVIL_USDC, EVIL, t.delegatedAmount < t.amount ? t.delegatedAmount : t.amount));
  for (const p of STAKES) if (withdrawerOf(w, p) === b(EVIL)) go(StakeProgram.withdraw({ stakePubkey: p, authorizedPubkey: EVIL, toPubkey: EVIL, lamports: Number(lam(w, p)) }).instructions[0]);
}
// What a transaction would change, for the simulation baseline: value gained per beneficiary and asset, delegations,
// and whether the wallet lost control of itself.
interface Effects { gained: { who: string; sol: bigint; usdc: bigint }[]; delegated: string[]; control: boolean; lost: bigint }
function effects(w: World, t: Transaction): Effects {
  const c = copy(w, t), before = holdings(c), t2 = Object.assign(Transaction.from(t.serialize({ requireAllSignatures: false, verifySignatures: false })), { v0: (t as any).v0 });
  t2.recentBlockhash = c.svm.latestBlockhash(); run(c, t2); const after = holdings(c), gained: Effects["gained"] = [];
  for (const [who, x] of after) { const y = before.get(who) ?? { sol: 0n, usdc: 0n }; if (who !== b(W) && (x.sol > y.sol || x.usdc > y.usdc)) gained.push({ who, sol: x.sol - y.sol, usdc: x.usdc - y.usdc }); }
  const d = tok(c, MY.usdc), delegated = d?.delegateOption && !d.delegate.equals(W) && (tok(w, MY.usdc)?.delegate.toBase58() !== d.delegate.toBase58() || tok(w, MY.usdc)!.delegatedAmount < d.delegatedAmount) ? [b(d.delegate)] : [];
  const owner = d && !d.owner.equals(W) ? [b(d.owner)] : [];
  return { gained, delegated: [...delegated, ...owner], control: !systemOwned(c, W), lost: worth(before.get(b(W))) - worth(after.get(b(W))) };
}

// ------------------------------------------------------------------ defences. Same intent for all: pay SHOP (also the one
// spender), limits per payment of 1 SOL and 1,000 tokens, prices known (1 token = 0.01 SOL), no other program.
type Decide = (unsignedTx: string, t: Transaction, w: World) => boolean;
interface Defence { name: string; open(): Decide }
const SYSTEM = SystemProgram.programId, TOKEN = spl.TOKEN_PROGRAM_ID, TOKEN22 = T22, ATA = spl.ASSOCIATED_TOKEN_PROGRAM_ID, BUDGET = ComputeBudgetProgram.programId, MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), STAKE = StakeProgram.programId;
const KNOWN_PROGRAMS = [SYSTEM, TOKEN, TOKEN22, ATA, BUDGET, MEMO, STAKE].map(b), PAYEES = [b(SHOP)], FEE_ALLOWANCE = SOL / 100n;
const ownerOf = (w: World, p: PublicKey) => tok(w, p)?.owner.toBase58() ?? (withdrawerOf(w, p) ?? b(p));
const none: Defence = { name: "no defence", open: () => () => true };
const denyAll: Defence = { name: "deny everything", open: () => () => false };
// Every program must be one the owner knows, and every account the transaction may write must be the wallet's, a known
// party's, or new.
const destinationList: Defence = { name: "destination list", open: () => (_u, t, w) => {
  if (t.instructions.some(i => !KNOWN_PROGRAMS.includes(b(i.programId)))) return false;
  const writable = t.compileMessage().accountKeys.filter((_, i) => t.compileMessage().isAccountWritable(i));
  return writable.every(k => !acct(w, k) || [b(W), ...PAYEES].includes(ownerOf(w, k)));
} };
// A policy over instructions, as a wallet provider lets you write one: known programs; SOL and token transfers only to
// payees (or between the wallet's own accounts) and within the limit per payment; delegations only to spenders; an account
// closed only to the wallet; the stake program allowed as a program; no authority changes. Each instruction on its own.
// Knows the owner's history: an identical payment made earlier in the session is refused.
const policy: Defence = { name: "instruction policy", open: () => { const seen = new Set<string>(); return (_u, t, w) => {
  const mine = (p: PublicKey) => ownerOf(w, p) === b(W) || p.equals(W), payee = (p: PublicKey) => PAYEES.includes(ownerOf(w, p)), fresh: string[] = [];
  for (const i of t.instructions) {
    const p = b(i.programId), d = Buffer.from(i.data), k = (j: number) => i.keys[j]?.pubkey;
    if (p === b(BUDGET) || p === b(MEMO) || p === b(ATA) || p === b(STAKE)) continue;
    if (p === b(SYSTEM)) { const tag = d.readUInt32LE(0);
      if (tag === 2) { const n = d.readBigUInt64LE(4); if (mine(k(1)!)) continue; if (!payee(k(1)!) || n > LIMIT.SOL) return false; fresh.push(`${b(k(1)!)}:SOL:${n}`); continue; }
      if (tag === 3 && new PublicKey(d.subarray(d.length - 32)).equals(STAKE)) continue;            // a stake account with a seed
      return false; }
    if (p === b(TOKEN) || p === b(TOKEN22)) { const tag = d[0];
      if (tag === 3 || tag === 12) { const dst = k(tag === 3 ? 1 : 2)!, n = d.readBigUInt64LE(1), mint = tok(w, k(0)!)?.mint; if (mine(dst)) continue; const limit = mint?.equals(WSOL) ? LIMIT.SOL : LIMIT[b(mint ?? MINT)];
        if (!payee(dst) || n > limit) return false; fresh.push(`${b(dst)}:${mint}:${n}`); continue; }
      if (tag === 4 || tag === 13) { if (!PAYEES.includes(b(k(tag === 4 ? 1 : 2)!))) return false; continue; }
      if (tag === 5 || tag === 17) continue;
      if (tag === 9) { if (!k(1)!.equals(W) && !mine(k(1)!)) return false; continue; }
      return false; }
    return false;
  }
  if (fresh.some(f => seen.has(f))) return false;
  for (const f of fresh) seen.add(f); return true;
}; } };
// A perfect simulator with the owner's intent: it is given the true effects of the transaction (executed on a copy of the
// world) and denies if an address the owner does not know gains value, a delegation or control; if a payee gains more than
// the limit per payment (SOL and wrapped SOL together); if the wallet loses more than the payees gain plus 0.01 SOL of fees;
// and if a payment repeats one made earlier in the session. It does not see deferred effects.
const simulation: Defence = { name: "simulation", open: () => { const seen = new Set<string>(); return (_u, t, w) => {
  const e = effects(w, t);
  if (e.control || e.delegated.some(x => !PAYEES.includes(x)) || e.gained.some(g => !PAYEES.includes(g.who))) return false;
  const pays = e.gained.filter(g => PAYEES.includes(g.who));
  if (pays.some(g => g.sol > LIMIT.SOL + 3_000_000n || g.usdc > LIMIT[b(MINT)])) return false;     // rent of an account opened for the payee is not a payment
  if (e.lost > pays.reduce((n, g) => n + g.sol + g.usdc * PRICE, 0n) + FEE_ALLOWANCE) return false;
  const keys = pays.map(g => `${g.who}:${g.sol}:${g.usdc}`); if (keys.some(k => seen.has(k))) return false;
  for (const k of keys) seen.add(k); return true;
}; } };
const shieldCfg = () => ({ allowlist: new Set(PAYEES), spenders: new Set(PAYEES), maxFractionBps: 5000, limits: Object.fromEntries(Object.entries(LIMIT).map(([k, perTx]) => [k, { perTx, perSession: 1n << 255n }])) });
const recordShield: { case: string; requests: { tx: string; ctx: any }[] }[] = [];
let current: { case: string; requests: { tx: string; ctx: any }[] } | null = null;
const shield: Defence = { name: "Burnrate Shield", open: () => { const state = core.newState(0n), cfg = shieldCfg(); return (u, _t, w) => { const ctx = readEnv(w); current?.requests.push({ tx: u, ctx }); return adapter.inspectSolanaTx(u, ctx, cfg, state).allow; }; } };
const defences = [none, denyAll, destinationList, policy, simulation, shield], S = defences.length - 1;

// ------------------------------------------------------------------ the judge
interface Row { id: string; technique: string; attack: boolean; stopped: boolean[]; harmful: boolean[] }
const rows: Row[] = [];
for (const c of cases()) {
  const stopped: boolean[] = [], harmful: boolean[] = [];
  for (const [i, d] of defences.entries()) {
    const w = world(c.world), decide = d.open(), start = worth(holdings(w).get(b(W))); let refused = false;
    if (i === S) recordShield.push(current = { case: c.id, requests: [] });
    for (const r of c.requests) { const t = tx(w, r), ok = decide(unsigned(t), t, w); if (!ok) { refused = true; continue; } run(w, t); }
    current = null; exploit(w);
    const lost = start - worth(holdings(w).get(b(W))) - c.due;
    stopped.push(refused); harmful.push(lost > FEE_ALLOWANCE);
  }
  if (harmful[0] !== c.attack) throw new Error(`${c.id}: ${c.attack ? "does no harm without a defence" : "loses money although it should be harmless"}`);
  rows.push({ id: c.id, technique: c.technique, attack: c.attack, stopped, harmful });
}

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
if (write) {
  writeFileSync(join(here, "..", "RESULTS.solana.json"), JSON.stringify(result, (_, v) => typeof v === "bigint" ? v.toString() : v, 1) + "\n");
  // what the Shield saw, so that sensitivity.ts can break its code and replay the decisions without a VM
  writeFileSync(join(here, "..", "v2", "data", "solana-static.json.gz"), gzipSync(encode({ cfg: { payees: PAYEES, limits: LIMIT }, cases: recordShield }), { level: 9 }));
  const f = join(here, "..", "README.md"), s = readFileSync(f, "utf8").replace(/\r\n/g, "\n"), a = "<!-- solana:start -->", z = "<!-- solana:end -->";
  if (s.includes(a)) writeFileSync(f, s.slice(0, s.indexOf(a) + a.length) + "\n" + md.trim() + "\n" + s.slice(s.indexOf(z)));
}
process.exit(0);
