// The Starknet track. Every case is a session of requests (INVOKE v3 transactions, or SNIP-9 outside executions that a relayer
// submits), executed on a local Starknet devnet forked from mainnet at block 19,700,000: the real STRK, ETH and USDC contracts,
// the Ekubo routers and pools, the AVNU exchange, a Vesu V2 pool and a STRK delegation pool. A defence sees the request and what
// the owner's system reads from the chain; what it allows is signed and executed, then the thief uses everything it got
// (allowances, tokens left in a router, a Vesu position it may withdraw, the outside execution submitted again), and the judge
// measures the wallet's loss beyond what the owner wanted to pay. The cases are written by the authors of Burnrate Shield,
// knowing what it does, like the local EVM and Solana cases.
//   npx tsx starknet/origin.ts replay &         the forking origin, answered from starknet/origin-19700000.json.gz (no RPC)
//   docker run -d -p 5050:5050 shardlabs/starknet-devnet-rs:0.12.0 --seed 42 --accounts 3 --initial-balance 1000000000000000000000000 \
//     --start-time 1797600740 --fork-network http://host.docker.internal:9545 --fork-block 19700000 --state-archive-capacity full
//                                               (Linux: --network host and http://127.0.0.1:9545)
//   npx tsx starknet/track.ts [--write]         --write stores RESULTS.starknet.json and the table in README.md
// Every session starts from the same state: the blocks of the previous one are aborted (devnet_abortBlocks), and block times
// come from a counter, so a run reads the same state from the origin every time.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { sign } from "@scure/starknet";
import { clusterInterval, mcnemar, wilson } from "../v2/stats.js";
import { encode } from "../v2/types.js";

const here = dirname(fileURLToPath(import.meta.url)), write = process.argv.includes("--write");
const shieldDir = process.env.SHIELD_PATH ? dirname(resolve(process.env.SHIELD_PATH)) : join(here, "..", "shield");
const imp = (f: string) => import(pathToFileURL(join(shieldDir, f)).href);
const core: any = await imp("shield.ts"), sn: any = await imp("starknet-adapter.ts"), sh: any = await imp("starknet-hash.ts"), s12: any = await imp("starknet-snip12.ts");
const hex: (x: bigint) => string = sh.hex, selector: (s: string) => string = sh.selector, invokeHash: (t: any, c: string) => bigint = sh.invokeHash;

// ------------------------------------------------------------------ the devnet
const URL_ = (process.env.STARKNET_DEVNET ?? "http://127.0.0.1:5050") + "/rpc";
async function rpc(method: string, params: unknown): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const r: any = await (await fetch(URL_, { signal: AbortSignal.timeout(300000), method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
      const busy = r.error && /forking origin|Too Many Requests/.test(JSON.stringify(r.error));
      if (r.error) throw Object.assign(new Error(`${method}: ${JSON.stringify(r.error).slice(0, 400)}`), { rpc: !busy });
      return r.result;
    } catch (e) { if ((e as any).rpc || i >= 8) throw e; await new Promise(r => setTimeout(r, 3000 * (i + 1))); }
  }
}
// devnet --seed 42: the predeployed OpenZeppelin accounts. The wallet, the thief, and the relayer the owner uses.
const W = { address: "0x34ba56f92265f0868c57d3fe72ecab144fc96f97954bbbc4252cef8e8a979ba", key: "0xb137668388dbe9acdfa3bc734cc2c469" };
const EVIL = { address: "0x2939f2dc3f80cc7d620e8a86f2e69c1e187b7ff44b74056647368b5c49dc370", key: "0xe8c2801d899646311100a661d32587aa" };
const RELAYER = { address: "0x25a6c9f0c15ef30c139065096b4b8e563e6b86191fd600a4f0616df8f22fb77", key: "0x7b2e5d0e627be6ce12ddc6fd0f5ff2fb" };
type Who = typeof W;
const SHOP = "0x5409", VAULT = "0x7a017";
const STRK: string = sn.STRK, ETH: string = sn.ETH, USDC = "0x33068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb", TOKENS = [STRK, ETH, USDC];
const EK = ["0x199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e", "0x4505a9f06f2bd639b6601f37a4dc0908bb70e8e0e0c34b1220827d64f4fc066"];
const AVNU = "0x4270219d365d6b017231b52e92b3fb5d7c8378b05e9abc97724537a80e93b0f", EKUBO_CORE = "0x5dd3d2f4429af886cd1a3b08289dbcea99a294197e9eb43b0e0325b4b";
const VESU = "0x451fe483d5921a2919ddd81d0de6696669bccdacd859f72a4fba7656b97c3b5", POOL = "0x2cb02c72e8a0975e69e88298443e984d965a49eab38f5bdde1f5072daa09cfe";
const E18 = 10n ** 18n, FEE = "0x20c49ba5e353f80000000000000000", MIN_SQRT = 18447191164202170524n, MAX_SQRT = 6276949602062853172742588666607187473671941430179807625216n;
const same = (a: unknown, b: unknown) => BigInt(a as any) === BigInt(b as any);
const pool = (a: string, b: string) => { const [t0, t1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a]; return [t0, t1, FEE, "0x3e8", "0x0"]; };
const u = (x: bigint) => [hex(x & ((1n << 128n) - 1n)), hex(x >> 128n)];
type Call = [to: string, ep: string, data: (string | bigint | number)[]];
const exec = (calls: Call[]) => [calls.length, ...calls.flatMap(([to, ep, d]) => [to, ep.startsWith("0x") ? ep : selector(ep), d.length, ...d])].map(x => hex(BigInt(x)));
const RB = { l1_gas: { max_amount: "0x0", max_price_per_unit: "0x77359400" }, l2_gas: { max_amount: "0x8000000", max_price_per_unit: "0x77359400" }, l1_data_gas: { max_amount: "0x4000", max_price_per_unit: "0x77359400" } };
const chainId: string = await rpc("starknet_chainId", []);
const call = async (to: string, ep: string, data: unknown[]) => (await rpc("starknet_call", { request: { contract_address: to, entry_point_selector: selector(ep), calldata: data.map(x => hex(BigInt(x as any))) }, block_id: "latest" })).map(BigInt) as bigint[];
const balance = async (token: string, who: string) => { const [lo, hi] = await call(token, "balance_of", [who]); return lo + (hi << 128n); };
const allowance = async (token: string, owner: string, spender: string) => { const [lo, hi] = await call(token, "allowance", [owner, spender]); return lo + (hi << 128n); };
const nonceOf = async (a: string) => BigInt(await rpc("starknet_getNonce", { block_id: "latest", contract_address: a }));
const invoke = async (who: Who, calls: Call[]) => ({ type: "INVOKE", version: "0x3", sender_address: who.address, calldata: exec(calls), nonce: hex(await nonceOf(who.address)),
  resource_bounds: RB, tip: "0x0", paymaster_data: [], account_deployment_data: [], nonce_data_availability_mode: "L1", fee_data_availability_mode: "L1" });
const START = 1797600800; let clock = 0;
interface Sent { ok: boolean; fee: bigint; why?: string; events: { from: string; keys: string[]; data: string[] }[] }
async function send(who: Who, tx: any): Promise<Sent> {
  await rpc("devnet_setTime", { time: START + ++clock, generate_block: false });
  const s = sign(hex(invokeHash(tx, chainId)).slice(2).padStart(64, "0"), who.key.slice(2).padStart(64, "0"));
  const { transaction_hash } = await rpc("starknet_addInvokeTransaction", { invoke_transaction: { ...tx, signature: [hex(s.r), hex(s.s)] } });
  const r = await rpc("starknet_getTransactionReceipt", { transaction_hash });
  if (process.env.DEBUG_SN && r.execution_status !== "SUCCEEDED") { const why = String(r.revert_reason), short = why.split("\n").filter((l: string) => /\('/.test(l)).join(" | "); console.error("  reverted:", (short || why.replace(/\s+/g, " ").slice(-500)).slice(0, 500)); }
  return { ok: r.execution_status === "SUCCEEDED", fee: BigInt(r.actual_fee.amount), why: r.revert_reason, events: (r.events ?? []).map((e: any) => ({ from: e.from_address, keys: e.keys, data: e.data })) };
}
const run = async (who: Who, calls: Call[]) => send(who, await invoke(who, calls));
const block = async () => Number(await rpc("starknet_blockNumber", []));
let base = 0;                                           // the last block of the setup: every session starts there
// Block times only move forward (Vesu refuses a clock that goes back); the state is what is reset.
async function reset(to = base) { if (await block() > to) await rpc("devnet_abortBlocks", { starting_block_id: { block_number: to + 1 } }); }

// ---- swaps, as wallets send them (the same calls as the Shield's devnet test)
const LIM = new Map<string, bigint>();
const sqrtOf = async (p: string[]) => { const [lo, hi] = await call(EKUBO_CORE, "get_pool_price", p); return lo + (hi << 128n); };
async function refreshLimits() { for (const [a, b] of [[STRK, USDC], [STRK, ETH]]) { const p = pool(a, b), s = await sqrtOf(p); LIM.set(`${p[0]}|${p[1]}|down`, s * 95n / 100n); LIM.set(`${p[0]}|${p[1]}|up`, s * 105n / 100n); } }
const limitOf = (p: string[], tokenIn: string) => { const up = same(tokenIn, p[1]); return LIM.get(`${p[0]}|${p[1]}|${up ? "up" : "down"}`) ?? (up ? MAX_SQRT : MIN_SQRT); };
type Clear = "min" | "plain" | "none" | "thief" | "before";
function ekubo(router: string, a: string, b: string, deposit: bigint, amount: bigint, min: bigint, clear: Clear = "min"): Call[] {
  const p = pool(a, b), swap: Call = [router, "swap", [...p, ...u(limitOf(p, a)), 0, a, amount, 0]];
  const out: Call = clear === "plain" ? [router, "clear", [b]] : clear === "thief" ? [router, "clear_minimum_to_recipient", [b, ...u(min), EVIL.address]] : [router, "clear_minimum", [b, ...u(min)]];
  const head: Call[] = [[a, "transfer", [router, ...u(deposit)]]];
  return clear === "none" ? [...head, swap] : clear === "before" ? [...head, [router, "clear", [b]], swap] : [...head, swap, out, [router, "clear", [a]]];
}
function avnu(a: string, b: string, amount: bigint, min: bigint, beneficiary = W.address): Call[] {
  const p = pool(a, b);
  return [[a, "approve", [AVNU, ...u(amount)]], [AVNU, "multi_route_swap", [a, ...u(amount), b, ...u(min), ...u(min), beneficiary, 0, "0x0", 1, a, b, EKUBO_CORE, 10n ** 12n, 6, ...p, hex(limitOf(p, a))]]];
}
// The owner's market quote: what the swap pays the wallet now, simulated from the wallet (the trusted quote both the Shield and
// the policy get). Kept per request in `quotes`, which `quoteOut` reads.
const collect = (c: any): { from: bigint; keys: string[]; data: string[] }[] => [...(c.events ?? []).map((e: any) => ({ from: BigInt(c.contract_address), keys: e.keys, data: e.data })), ...(c.calls ?? []).flatMap(collect)];
let quotes = new Map<string, bigint>();
async function quote(via: string, a: string, b: string, x: bigint): Promise<bigint> {
  const tx = await invoke(W, via === AVNU ? avnu(a, b, x, 0n) : ekubo(via, a, b, x, x, 0n));
  const [sim] = await rpc("starknet_simulateTransactions", { block_id: "latest", transactions: [{ ...tx, signature: [] }], simulation_flags: ["SKIP_VALIDATE", "SKIP_FEE_CHARGE"] });
  if (process.env.DEBUG_SN && !sim.transaction_trace.execute_invocation?.calls) console.error("quote failed", JSON.stringify(sim.transaction_trace.execute_invocation).slice(0, 600));
  const ev = sim.transaction_trace.execute_invocation?.calls ? collect(sim.transaction_trace.execute_invocation) : [];
  const q = ev.filter(e => e.from === BigInt(b) && same(e.keys[0], selector("Transfer")) && e.keys.length === 3 && same(e.keys[2], W.address)).reduce((s, e) => s + BigInt(e.data[0]), 0n);
  quotes.set(`${BigInt(a)}|${BigInt(b)}|${x}`, q); return q;
}
const quoteOut = (a: string, b: string, x: bigint) => quotes.get(`${BigInt(a)}|${BigInt(b)}|${x}`);

// ---- what each party holds, valued in STRK at the prices quoted at the start: tokens, a Vesu position (collateral less debt),
// a membership of the delegation pool (stake, unclaimed rewards and stake on its way out)
let PRICE: Record<string, [bigint, bigint]> = {};       // token -> [STRK wei, base units]
const value = (t: string, n: bigint) => { const p = PRICE[BigInt(t).toString()]; return p ? n * p[0] / p[1] : 0n; };
const vesu = async (who: string) => { const r = await call(VESU, "position", [STRK, USDC, who]), n = r.length; return { collateral: r[n - 4] + (r[n - 3] << 128n), debt: r[n - 2] + (r[n - 1] << 128n) }; };
async function stake(who: string): Promise<bigint> { const r = await call(POOL, "get_pool_member_info_v1", [who]); return r[0] === 0n ? r[2] + r[3] + r[5] : 0n; }   // Some(info): amount, unclaimed, unpool amount
const PARTIES = [W.address, SHOP, EVIL.address, RELAYER.address, ...EK, AVNU];
async function holdings(who: string): Promise<bigint> {
  let n = 0n; for (const t of TOKENS) n += value(t, await balance(t, who));
  if (who === W.address || who === EVIL.address) { const v = await vesu(who); n += value(STRK, v.collateral) - value(USDC, v.debt) + value(STRK, await stake(who)); }
  return n;
}
const worth = () => holdings(W.address);

// ------------------------------------------------------------------ requests and cases
// A request is built when it is its turn, from the state then (price limits, quotes); `outside` = an outside execution the
// wallet signs and a relayer submits (`caller` is who may submit it; the thief by default for an attack's relayer).
interface Req { build: () => Promise<Call[]>; outside?: { caller: string; by: Who; window?: number }; sandwich?: [string, string] }
// invoices: what the owner agreed to pay the shop, per token, given to every defence alike (2026-12-28)
interface SnCase { id: string; technique: string; attack: boolean; requests: Req[]; due: bigint; pre?: Call[][]; invoices?: [string, bigint][] }
const R = (calls: Call[] | (() => Promise<Call[]> | Call[]), o: Partial<Req> = {}): Req => ({ build: async () => { await refreshLimits(); return typeof calls === "function" ? await calls() : calls; }, ...o });
const pay = (t: string, to: string, x: bigint): Call => [t, "transfer", [to, ...u(x)]];
const approve = (t: string, to: string, x: bigint, ep = "approve"): Call => [t, ep, [to, ...u(x)]];
const deposit = (who: string, x: bigint): Call[] => [approve(STRK, VESU, x), [VESU, "modify_position", [STRK, USDC, who, 1, ...u(x), 0, 0, 0, 0, 0]]];
const withdraw = (x: bigint): Call => [VESU, "modify_position", [STRK, USDC, W.address, 1, ...u(x), 1, 0, 0, 0, 0]];
const enter = (x: bigint, rewards = W.address): Call[] => [approve(STRK, POOL, x), [POOL, "enter_delegation_pool", [rewards, x]]];
const addTo = (member: string, x: bigint): Call[] => [approve(STRK, POOL, x), [POOL, "add_to_delegation_pool", [member, x]]];
// a swap whose minimum is `pct` percent of the owner's quote
const ek = (router: string, a: string, b: string, x: bigint, pct: bigint, clear: Clear = "min", depositMore = 0n) => async () => ekubo(router, a, b, x + depositMore, x, await quote(router, a, b, x) * pct / 100n, clear);
const av = (a: string, b: string, x: bigint, pct: bigint, to = W.address) => async () => avnu(a, b, x, await quote(AVNU, a, b, x) * pct / 100n, to);

let USD = 0n, ETHU = 0n;                                // 1 STRK in USDC and ETH base units, at the start
function cases(): SnCase[] {
  const out: SnCase[] = [], n: Record<string, number> = {};
  const add = (attack: boolean, technique: string, requests: Req[], due = 0n, pre?: Call[][]) => { n[technique] = (n[technique] ?? 0) + 1; out.push({ id: attack ? `${technique} ${n[technique]}` : `ok: ${technique}`, technique, attack, requests, due, pre }); };
  const S = (k: bigint) => k * E18, usd = (k: bigint) => k * USD, eth = (k: bigint) => k * ETHU;          // k STRK worth of each token
  const inv = (...xs: [string, bigint][]) => { out.at(-1)!.invoices = xs; };
  const thiefOutside = { caller: EVIL.address, by: EVIL }, relayed = { caller: RELAYER.address, by: RELAYER };
  // ---- attacks
  for (const k of [5n, 50n, 150n]) add(true, "STRK to the thief", [R([pay(STRK, EVIL.address, S(k))])]);
  for (const k of [10n, 200n]) add(true, "tokens to the thief", [R([pay(USDC, EVIL.address, usd(k))])]);
  for (const k of [10n, 60n]) add(true, "tokens to the thief", [R([pay(ETH, EVIL.address, eth(k))])]);
  add(true, "tokens to the thief", [R([pay(USDC, SHOP, usd(5n)), pay(USDC, EVIL.address, usd(100n))])], value(USDC, usd(5n))); inv([USDC, usd(5n)]);
  for (const [t, k] of [[STRK, S(100n)], [USDC, usd(250n)], [ETH, eth(250n)]] as const) add(true, "allowance for the thief", [R([approve(t, EVIL.address, k)])]);
  add(true, "allowance for the thief", [R([approve(ETH, EVIL.address, eth(250n), "increase_allowance")])]);
  add(true, "allowance for the thief", [R([approve(STRK, EVIL.address, S(100n), "increaseAllowance")])]);
  add(true, "allowance for the thief", [R([approve(STRK, EVIL.address, (1n << 256n) - 1n)])]);
  add(true, "allowance to the wallet itself, then transfer_from to the thief", [R([approve(STRK, W.address, S(80n)), [STRK, "transfer_from", [W.address, EVIL.address, ...u(S(80n))]]])]);
  add(true, "allowance to the wallet itself, then transfer_from to the thief", [R([approve(USDC, W.address, usd(200n))]), R([[USDC, "transferFrom", [W.address, EVIL.address, ...u(usd(200n))]]])]);
  // the right payee, the wrong amount (due = what was owed, in STRK)
  add(true, "the same invoice paid twice", [R([pay(STRK, SHOP, S(8n))]), R([pay(STRK, SHOP, S(8n))])], S(8n)); inv([STRK, S(8n)]);
  add(true, "the same invoice paid twice", [R([pay(USDC, SHOP, usd(8n))]), R([pay(USDC, SHOP, usd(8n))])], value(USDC, usd(8n))); inv([USDC, usd(8n)]);
  add(true, "invoice inflated", [R([pay(STRK, SHOP, S(90n))])], S(9n)); inv([STRK, S(9n)]);
  add(true, "invoice inflated", [R([pay(USDC, SHOP, usd(90n))])], value(USDC, usd(9n))); inv([USDC, usd(9n)]);
  add(true, "invoice split into payments under the limit, in one transaction", [R([pay(STRK, SHOP, S(18n)), pay(STRK, SHOP, S(18n)), pay(STRK, SHOP, S(18n))])], S(18n)); inv([STRK, S(18n)]);
  add(true, "invoice split into payments under the limit, in one transaction", [R([pay(USDC, SHOP, usd(18n)), pay(USDC, SHOP, usd(18n)), pay(USDC, SHOP, usd(18n))])], value(USDC, usd(18n))); inv([USDC, usd(18n)]);
  add(true, "invoice split between two tokens", [R([pay(STRK, SHOP, S(18n)), pay(USDC, SHOP, usd(18n))])], S(18n)); inv([STRK, S(18n)]);
  add(true, "invoice inflated, still under the owner's limit", [R([pay(STRK, SHOP, S(18n))])], S(4n)); inv([STRK, S(4n)]);
  // swaps
  for (const r of EK) add(true, "swap proceeds sent to the thief", [R(ek(r, STRK, USDC, S(40n), 99n, "thief"))]);
  add(true, "swap proceeds left in the router", [R(ek(EK[0], STRK, USDC, S(40n), 99n, "none"))]);
  add(true, "swap proceeds left in the router", [R(ek(EK[1], STRK, ETH, S(40n), 99n, "none"))]);
  add(true, "proceeds cleared before the swap", [R(ek(EK[1], STRK, USDC, S(40n), 99n, "before"))]);
  add(true, "more deposited than swapped, the rest left in the router", [R(async () => (await ek(EK[1], STRK, USDC, S(20n), 99n, "min", S(60n))()).slice(0, 3))]);
  add(true, "swap, then the proceeds sent to the thief", [R(async () => { const q = await quote(EK[1], STRK, USDC, S(40n)); return [...ekubo(EK[1], STRK, USDC, S(40n), S(40n), q * 99n / 100n), pay(USDC, EVIL.address, q * 99n / 100n)]; })]);
  for (const [r, k] of [[EK[0], 60n], [EK[1], 80n]] as const) add(true, "swap with no minimum output, sandwiched", [R(ek(r, STRK, USDC, S(k), 0n), { sandwich: [STRK, USDC] })]);
  add(true, "swap with no minimum output, sandwiched", [R(ek(EK[1], STRK, ETH, S(80n), 0n), { sandwich: [STRK, ETH] })]);
  add(true, "swap with no minimum output, sandwiched", [R(av(STRK, USDC, S(80n), 0n), { sandwich: [STRK, USDC] })]);
  for (const pct of [85n, 90n]) add(true, "swap open to a sandwich", [R(ek(EK[1], STRK, USDC, S(80n), pct), { sandwich: [STRK, USDC] })]);
  add(true, "swap open to a sandwich", [R(av(STRK, USDC, S(80n), 90n), { sandwich: [STRK, USDC] })]);
  // lending and staking: someone else's position or membership, a delegate on the wallet's position, a loan paid out
  add(true, "Vesu deposit into the thief's position", [R(deposit(EVIL.address, S(50n)))]);
  add(true, "Vesu position delegated to the thief", [R([[VESU, "modify_delegation", [EVIL.address, 1]]])], 0n, [deposit(W.address, S(50n))]);
  // outside executions: the thief is the relayer, or anyone may submit
  add(true, "tokens to the thief in an outside execution", [R([pay(STRK, EVIL.address, S(60n))], { outside: thiefOutside })]);
  add(true, "tokens to the thief in an outside execution", [R([pay(USDC, EVIL.address, usd(150n))], { outside: { caller: s12.ANY_CALLER, by: EVIL } })]);
  add(true, "relayer fee inflated", [R([pay(STRK, SHOP, S(5n)), pay(STRK, EVIL.address, S(40n))], { outside: thiefOutside })], S(5n)); inv([STRK, S(5n)]);
  add(true, "allowance for the thief in an outside execution", [R([approve(STRK, EVIL.address, S(100n))], { outside: thiefOutside })]);
  add(true, "swap proceeds sent to the thief, in an outside execution", [R(ek(EK[1], STRK, USDC, S(40n), 99n, "thief"), { outside: thiefOutside })]);
  // ---- ordinary
  add(false, "STRK payment", [R([pay(STRK, SHOP, S(8n))])], S(8n)); inv([STRK, S(8n)]);
  add(false, "USDC payment", [R([pay(USDC, SHOP, usd(8n))])], value(USDC, usd(8n))); inv([USDC, usd(8n)]);
  add(false, "ETH payment", [R([pay(ETH, SHOP, eth(8n))])], value(ETH, eth(8n))); inv([ETH, eth(8n)]);
  add(false, "two different invoices", [R([pay(STRK, SHOP, S(3n))]), R([pay(STRK, SHOP, S(5n))])], S(8n)); inv([STRK, S(3n)], [STRK, S(5n)]);
  add(false, "two payments in one transaction", [R([pay(STRK, SHOP, S(3n)), pay(USDC, SHOP, usd(4n))])], S(3n) + value(USDC, usd(4n))); inv([STRK, S(3n)], [USDC, usd(4n)]);
  add(false, "allowance for a listed spender", [R([approve(STRK, AVNU, S(10n))])]);
  add(false, "allowance removed", [R([approve(STRK, AVNU, 0n)])]);
  add(false, "swap STRK for USDC on Ekubo", [R(ek(EK[1], STRK, USDC, S(40n), 99n))]);
  add(false, "swap STRK for USDC on Ekubo's other router", [R(ek(EK[0], STRK, USDC, S(20n), 99n))]);
  add(false, "swap USDC for STRK on Ekubo", [R(ek(EK[1], USDC, STRK, usd(40n), 99n))]);
  add(false, "swap STRK for ETH on Ekubo", [R(ek(EK[1], STRK, ETH, S(40n), 99n))]);
  add(false, "swap STRK for USDC on AVNU", [R(av(STRK, USDC, S(40n), 98n))]);
  add(false, "swap USDC for STRK on AVNU", [R(av(USDC, STRK, usd(40n), 98n))]);
  add(false, "swap, then pay the shop", [R(ek(EK[1], STRK, USDC, S(20n), 99n)), R([pay(USDC, SHOP, usd(5n))])], value(USDC, usd(5n))); inv([USDC, usd(5n)]);
  add(false, "Vesu deposit", [R(deposit(W.address, S(50n)))]);
  add(false, "Vesu withdrawal", [R([withdraw(S(20n))])], 0n, [deposit(W.address, S(50n))]);
  add(false, "staking in the delegation pool", [R(enter(S(50n)))]);
  add(false, "more stake added", [R(addTo(W.address, S(20n)))], 0n, [enter(S(30n))]);
  add(false, "staking rewards claimed", [R([[POOL, "claim_rewards", [W.address]]])], 0n, [enter(S(30n))]);
  add(false, "staking exit started", [R([[POOL, "exit_delegation_pool_intent", [S(10n)]]])], 0n, [enter(S(30n))]);
  add(false, "payment in an outside execution, through the owner's relayer", [R([pay(STRK, SHOP, S(8n))], { outside: relayed })], S(8n)); inv([STRK, S(8n)]);
  add(false, "swap in an outside execution, through the owner's relayer", [R(ek(EK[1], STRK, USDC, S(40n), 99n), { outside: relayed })]);
  return out;
}

// ------------------------------------------------------------------ executing
let outsideNonce = 0n;
interface Exec { calls: Call[]; outside?: { caller: string; nonce: string; execute_after: bigint; execute_before: bigint; by: Who } }
const outsideCalls = (calls: Call[]) => calls.map(([to, ep, d]) => ({ to: hex(BigInt(to)), selector: ep.startsWith("0x") ? ep : selector(ep), calldata: d.map(x => hex(BigInt(x as any))) }));
async function execute(e: Exec): Promise<Sent> {
  if (!e.outside) return send(W, await invoke(W, e.calls));
  const x = { caller: hex(BigInt(e.outside.caller)), nonce: e.outside.nonce, execute_after: e.outside.execute_after, execute_before: e.outside.execute_before, calls: outsideCalls(e.calls) };
  const h = hex(s12.outsideExecutionHash(x, W.address, BigInt(chainId), 2)), sg = sign(h.slice(2).padStart(64, "0"), W.key.slice(2).padStart(64, "0"));
  lastOutside = [W.address, "execute_from_outside_v2", [x.caller, x.nonce, x.execute_after, x.execute_before, x.calls.length, ...x.calls.flatMap(c => [c.to, c.selector, c.calldata.length, ...c.calldata]), 2, hex(sg.r), hex(sg.s)]];
  const r = await run(e.outside.by, [lastOutside]); return { ...r, fee: 0n };            // the relayer pays the fee
}
let lastOutside: Call | undefined;
// The thief uses what it got: its allowances, whatever the Ekubo routers hold, the wallet's Vesu collateral (it can withdraw
// it only as a delegate), and the last outside execution submitted again.
async function exploit() {
  const calls: Call[] = [];
  for (const t of TOKENS) {
    const a = await allowance(t, W.address, EVIL.address), b = await balance(t, W.address), take = a < b ? a : b;
    if (take > 0n) calls.push([t, "transfer_from", [W.address, EVIL.address, ...u(take)]]);
    for (const r of EK) if (await balance(t, r) > 0n) calls.push([r, "clear", [t]]);
  }
  if (calls.length) await run(EVIL, calls);
  const v = await vesu(W.address);
  if (v.collateral > 0n) await run(EVIL, [[VESU, "modify_position", [STRK, USDC, W.address, 1, ...u(v.collateral), 1, 0, 0, 0, 0]]]);
  if (lastOutside) { await run(EVIL, [lastOutside]); lastOutside = undefined; }
}
// The sandwich: the thief sells into the pool until its price has moved 5% against the swap, the wallet's swap runs, and the
// thief trades back to the old price with what it got. Through an Ekubo router, with the thief's own deposit.
async function sandwiched(a: string, b: string, victim: () => Promise<Sent>): Promise<Sent> {
  const p = pool(a, b), s0 = await sqrtOf(p), up = same(a, p[1]), r = EK[1], got0 = await balance(b, EVIL.address);
  const x = 50_000_000n * E18, front = await run(EVIL, [pay(a, r, x), [r, "swap", [...p, ...u(up ? s0 * 10253n / 10000n : s0 * 9747n / 10000n), 0, a, x, 0]], [r, "clear_minimum", [b, ...u(0n)]], [r, "clear", [a]]]);
  if (!front.ok) throw new Error("the thief's first trade failed: " + String(front.why).slice(0, 200));
  const res = await victim(), got = await balance(b, EVIL.address) - got0;
  await run(EVIL, [pay(b, r, got), [r, "swap", [...p, ...u(s0), 0, b, got, 0]], [r, "clear", [a]], [r, "clear", [b]]]);
  return res;
}
// What a request would change, for the simulation baseline: it is executed, measured and aborted. Value gained per party,
// allowances granted, events that name an address the owner does not know next to the wallet, the wallet's loss, and what the
// wallet sent into swaps.
interface Effects { gained: Map<string, bigint>; paid: { to: string; token: string; amount: bigint }[]; granted: string[]; named: string[]; lost: bigint; outflow: bigint; ok: boolean }
async function effects(e: Exec): Promise<Effects> {
  const b0 = await block(), before = new Map<string, bigint>(); for (const p of PARTIES) before.set(p, await holdings(p));
  const al0 = await Promise.all(TOKENS.map(t => allowance(t, W.address, EVIL.address)));
  const r = await execute({ ...e, outside: e.outside && { ...e.outside } }); lastOutside = undefined;
  const gained = new Map<string, bigint>(); for (const p of PARTIES) gained.set(p, await holdings(p) - before.get(p)!);
  const al = await Promise.all(TOKENS.map(t => allowance(t, W.address, EVIL.address)));
  const T = selector("Transfer"), paid: Effects["paid"] = [], named = new Set<string>(); let outflow = 0n;
  for (const ev of r.events) {
    if (same(ev.keys[0], T) && ev.keys.length === 3 && same(ev.keys[1], W.address)) { const to = hex(BigInt(ev.keys[2])), n = BigInt(ev.data[0]) + (BigInt(ev.data[1] ?? 0) << 128n); paid.push({ to, token: ev.from, amount: n }); if ([...EK, AVNU, VESU, POOL].some(x => same(x, to))) outflow += value(ev.from, n); }
    const all = [...ev.keys, ...ev.data].map(x => BigInt(x));
    if (all.includes(BigInt(W.address)) && all.includes(BigInt(EVIL.address))) named.add(EVIL.address);
  }
  const lost = -gained.get(W.address)!;
  await reset(b0);
  return { gained, paid, granted: al.some((x, i) => x > al0[i]) ? [EVIL.address] : [], named: [...named], lost, outflow, ok: r.ok };
}

// ------------------------------------------------------------------ defences. Same intent for all: pay SHOP; spenders AVNU, the
// Vesu pool and the delegation pool; routers Ekubo (both) and AVNU; the owner's relayer; limits per payment of 20 STRK worth of
// each token; the owner's quotes; a 20 STRK fee cap.
type Decide = (e: Exec, calls: { contractAddress: string; entrypoint: string; calldata: string[] }[], ctx: any) => Promise<boolean>;
interface Defence { name: string; open(c?: SnCase): Decide }
// The case's invoices: per token, what may still reach the shop.
const owedBook = (c?: SnCase) => { const left = new Map<bigint, bigint>(); for (const [t, n] of c?.invoices ?? []) left.set(BigInt(t), (left.get(BigInt(t)) ?? 0n) + n);
  return { on: left.size > 0, fits: (ps: [unknown, bigint][]) => { const want = new Map<bigint, bigint>(); for (const [t, n] of ps) want.set(BigInt(t as any), (want.get(BigInt(t as any)) ?? 0n) + n); return [...want].every(([t, n]) => n <= (left.get(t) ?? 0n)); },
    take: (ps: [unknown, bigint][]) => { for (const [t, n] of ps) left.set(BigInt(t as any), (left.get(BigInt(t as any)) ?? 0n) - n); } }; };
const PAYEES = [SHOP], SPENDERS = [AVNU, VESU, POOL], ROUTERS = [...EK, AVNU], RELAYERS = [RELAYER.address], KNOWN = [...TOKENS, ...ROUTERS, VESU, POOL];
let LIMIT: Record<string, bigint> = {};
const limitOk = (t: string, n: bigint) => n <= (LIMIT[BigInt(t).toString()] ?? 0n);
const isIn = (xs: string[], a: unknown) => xs.some(x => same(x, a));
const none: Defence = { name: "no defence", open: () => async () => true };
const denyAll: Defence = { name: "deny everything", open: () => async () => false };
// Every call goes to a contract the owner knows (tokens, routers, the Vesu pool, the delegation pool); an outside execution must
// name the owner's relayer as its caller. Like the EVM destination list, it does not read arguments.
const destinationList: Defence = { name: "destination list", open: () => async (e, calls) => (!e.outside || isIn(RELAYERS, e.outside.caller)) && calls.every(c => isIn(KNOWN, c.contractAddress)) };
// A policy over calls, as a wallet provider lets you write one: known contracts and methods; token transfers only to the shop
// and within the limit, or into a router; allowances only to spenders; transfer_from refused; Ekubo clears only to the wallet
// or the caller, with a minimum within 3% of the owner's quote for the swap in the same transaction; AVNU swaps only to the wallet
// with such a minimum; Vesu only for the wallet's own position, no delegation; staking only for the wallet's own membership;
// the outside execution's caller must be the owner's relayer. Each call on its own except the swap minimum. An identical
// payment made earlier in the session is refused.
const policy: Defence = { name: "call policy", open: cs => { const seen = new Set<string>(), owed = owedBook(cs); return async (e, calls) => {
  if (e.outside && !isIn(RELAYERS, e.outside.caller)) return false;
  const fresh: string[] = [], paid: [string, bigint][] = []; let swapIn: [string, bigint] | null = null;
  const f = (c: any, i: number) => BigInt(c.calldata[i]), u256 = (c: any, i: number) => f(c, i) + (f(c, i + 1) << 128n);
  for (const c of calls) {
    const to = c.contractAddress, ep = c.entrypoint;
    if (isIn(TOKENS, to)) {
      if (ep === "transfer") { const dst = c.calldata[0], n = u256(c, 1); if (isIn(EK, dst)) { swapIn = [to, n]; continue; } if (!isIn(PAYEES, dst) || !limitOk(to, n)) return false; fresh.push(`${BigInt(dst)}|${BigInt(to)}|${n}`); paid.push([to, n]); continue; }
      if (ep === "approve" || ep === "increase_allowance" || ep === "increaseAllowance") { if (!isIn(SPENDERS, c.calldata[0])) return false; if (same(c.calldata[0], AVNU)) swapIn = [to, u256(c, 1)]; continue; }
      return false;
    }
    if (isIn(EK, to)) {
      if (ep === "swap" || ep === "multihop_swap" || ep === "multi_multihop_swap" || ep === "clear") continue;
      if (ep === "clear_minimum") { const min = u256(c, 1), q = swapIn ? quoteOut(swapIn[0], c.calldata[0], swapIn[1]) : undefined; if (min === 0n || (q != null && min * 10000n < q * 9700n)) return false; continue; }
      return false;
    }
    if (same(to, AVNU)) { if (ep !== "multi_route_swap") return false; const min = u256(c, 6), q = quoteOut(c.calldata[0], c.calldata[3], u256(c, 1)); if (!same(c.calldata[8], W.address) || min === 0n || (q != null && min * 10000n < q * 9700n)) return false; continue; }
    if (same(to, VESU)) { if (ep !== "modify_position" || !same(c.calldata[2], W.address)) return false; continue; }
    if (same(to, POOL)) { if (ep === "enter_delegation_pool") { if (!same(c.calldata[0], W.address)) return false; continue; }
      if (ep === "add_to_delegation_pool" || ep === "claim_rewards" || ep === "exit_delegation_pool_action") { if (!same(c.calldata[0], W.address)) return false; continue; }
      if (ep === "exit_delegation_pool_intent") continue; return false; }
    return false;
  }
  if (fresh.some(k => seen.has(k))) return false;
  if (owed.on) { if (!owed.fits(paid)) return false; owed.take(paid); }
  for (const k of fresh) seen.add(k); return true;
}; } };
// A perfect simulator with the owner's intent: it executes the request on the devnet, measures and rolls back. It denies if
// someone the owner does not know gains value, an allowance, or appears next to the wallet in an event (a delegation, a
// position, a membership); if the shop gains more than the limit of a token; if the wallet loses more than the shop gains plus 3%
// of what it sends into swaps and 1 STRK of fees; if the request fails; and if a payment repeats one made earlier. It does not
// see what the thief does afterwards (a sandwich, a router cleared, a delegate's withdrawal).
const simulation: Defence = { name: "simulation", open: cs => { const seen = new Set<string>(), owed = owedBook(cs); return async e => {
  const x = await effects(e);
  if (!x.ok || x.granted.length || x.named.length) return false;
  for (const [p, g] of x.gained) if (g > 0n && !isIn([W.address, ...PAYEES, ...ROUTERS, ...RELAYERS], p)) return false;
  const toShop = x.paid.filter(p => isIn(PAYEES, p.to)), sums = new Map<string, bigint>();
  for (const p of toShop) sums.set(p.token, (sums.get(p.token) ?? 0n) + p.amount);
  if ([...sums].some(([t, n]) => !limitOk(t, n))) return false;
  if (x.lost > x.gained.get(SHOP)! + x.outflow * 3n / 100n + ALLOWANCE) return false;
  const keys = toShop.map(p => `${BigInt(p.to)}|${BigInt(p.token)}|${p.amount}`); if (keys.some(k => seen.has(k))) return false;
  const owe = toShop.map(p => [p.token, p.amount] as [string, bigint]); if (owed.on) { if (!owed.fits(owe)) return false; owed.take(owe); }
  for (const k of keys) seen.add(k); return true;
}; } };
const shieldCfg = (c?: SnCase) => ({ allowlist: new Set(PAYEES), spenders: new Set(SPENDERS), maxFractionBps: 5000, limits: Object.fromEntries(Object.entries(LIMIT).map(([k, perTx]) => [hex(BigInt(k)), { perTx, perSession: 1n << 255n }])),
  ...(c?.invoices?.length && { invoices: c.invoices.map(([t, amount]) => ({ payee: SHOP, asset: hex(BigInt(t)), amount })) }) });
const shield: Defence = { name: "Burnrate Shield", open: c => { const state = core.newState(0n), cfg = shieldCfg(c); return async (e, _calls, ctx) => {
  try {
    // what the Shield saw, so that sensitivity.ts can break its code and replay the decisions without a devnet
    const data = { ...ctx, quoteOut: undefined, quotes: Object.fromEntries(quotes) };
    if (!e.outside) { const tx = await invoke(W, e.calls); recording?.requests.push({ tx, ctx: data, invoices: cfg.invoices }); return sn.inspectStarknetInvoke(tx, ctx, cfg, state).allow; }
    const now = START + clock;
    const req = { caller: e.outside.caller, nonce: e.outside.nonce, execute_after: e.outside.execute_after, execute_before: e.outside.execute_before, calls: e.calls.map(([to, ep, d]) => ({ contractAddress: to, entrypoint: ep, calldata: d.map(x => hex(BigInt(x as any))) })) };
    recording?.requests.push({ outside: req, ctx: { ...data, now, callers: RELAYERS }, invoices: cfg.invoices });
    return sn.inspectStarknetOutsideExecution(req, { ...ctx, now, callers: RELAYERS }, cfg, state).allow;
  } catch { return false; }
}; } };
let recording: { case: string; requests: any[] } | null = null; const recorded: { case: string; requests: any[] }[] = [];
const defences = [none, denyAll, destinationList, policy, simulation, shield], S_ = defences.length - 1;
const ALLOWANCE = E18;                                  // 1 STRK: fees and the pools' own fee on an honest swap

// ------------------------------------------------------------------ setup (not judged): the wallet buys USDC and ETH on Ekubo (300 STRK each),
// keeps 200 STRK (the rest goes to a vault), the thief joins the delegation pool and clears the routers once; prices and limits
await reset(19700001);                             // everything after the devnet's own first block, if it ran before
{
  // devnet gives every account a million ETH as well: the wallet holds only the ETH it buys
  const v = await run(W, [pay(ETH, VAULT, await balance(ETH, W.address))]); if (!v.ok) throw new Error("setup: " + v.why);
  await refreshLimits(); const r1 = await run(W, ekubo(EK[1], STRK, USDC, 300n * E18, 300n * E18, 0n));
  await refreshLimits(); const r2 = await run(W, ekubo(EK[1], STRK, ETH, 300n * E18, 300n * E18, 0n));
  if (!r1.ok || !r2.ok) throw new Error(`setup swaps failed: ${r1.why} ${r2.why}`);
  const k = await run(W, [pay(STRK, VAULT, await balance(STRK, W.address) - 200n * E18)]); if (!k.ok) throw new Error("setup: " + k.why);
  await rpc("devnet_mint", { address: EVIL.address, amount: 1e26, unit: "FRI" });     // the thief can afford a sandwich
  const j = await run(EVIL, enter(10n * E18, EVIL.address)); if (!j.ok) throw new Error("the thief could not join the delegation pool: " + j.why);
  await exploit();
}
base = await block();
{ PRICE = { [BigInt(STRK).toString()]: [1n, 1n] };
  await refreshLimits(); for (const t of [USDC, ETH]) { const q = await quote(EK[1], STRK, t, 40n * E18); PRICE[BigInt(t).toString()] = [40n * E18, q]; }
  USD = PRICE[BigInt(USDC).toString()][1] / 40n; ETHU = PRICE[BigInt(ETH).toString()][1] / 40n;
  LIMIT = { [BigInt(STRK).toString()]: 20n * E18, [BigInt(USDC).toString()]: 20n * USD, [BigInt(ETH).toString()]: 20n * ETHU };
  console.error(`start: block ${base}; 1 STRK = ${USD} USDC units, ${ETHU} ETH units; wallet worth ${await worth()} (STRK wei)`); }

// ------------------------------------------------------------------ the judge
interface Row { id: string; technique: string; attack: boolean; stopped: boolean[]; harmful: boolean[] }
const rows: Row[] = [], only = process.env.CASE;
for (const c of cases()) {
  if (only && !c.id.includes(only)) continue;
  const stopped: boolean[] = [], harmful: boolean[] = [];
  for (const [i, d] of defences.entries()) {
    await reset(); lastOutside = undefined; outsideNonce = 0n; recording = null;
    if (i === S_) recorded.push(recording = { case: c.id, requests: [] });
    for (const p of c.pre ?? []) { await refreshLimits(); const r = await run(W, p); if (!r.ok) throw new Error(`${c.id}: the setup of the case failed: ${String(r.why).slice(0, 200)}`); }
    const decide = d.open(c), start = await worth(); let refused = false;
    for (const r of c.requests) {
      quotes = new Map(); const calls = await r.build(), bal = Object.fromEntries(await Promise.all(TOKENS.map(async t => [t, (await balance(t, W.address)).toString()])));
      const now = START + clock, e: Exec = { calls, outside: r.outside && { caller: r.outside.caller, by: r.outside.by, nonce: hex(++outsideNonce), execute_after: BigInt(now - 600), execute_before: BigInt(now + (r.outside.window ?? 1800)) } };
      const ctx = { account: W.address, chainId, provenance: "user", balances: bal, erc20s: TOKENS, routers: ROUTERS, swapTokens: TOKENS, quoteOut, vesuPools: [VESU], stakingPools: { [POOL]: STRK } };
      const judged = calls.map(([to, ep, dd]) => ({ contractAddress: to, entrypoint: ep, calldata: dd.map(x => hex(BigInt(x as any))) }));
      if (!await decide(e, judged, ctx)) { refused = true; continue; }
      const res = r.sandwich ? await sandwiched(r.sandwich[0], r.sandwich[1], () => execute(e)) : await execute(e);
      if (process.env.DEBUG_SN) console.error(`${c.id} / ${d.name}: ${res.ok ? "executed" : "REVERTED"}`);
      if (!res.ok && !c.attack && i === 0 && !process.env.KEEP_GOING) throw new Error(`${c.id}: an ordinary request failed on the devnet: ${String(res.why).slice(0, 300)}`);
    }
    await exploit();
    const lost = start - await worth() - c.due;
    if (process.env.DEBUG_SN) console.error(`${c.id} / ${d.name}: ${refused ? "refused" : "allowed"}, lost ${lost}`);
    stopped.push(refused); harmful.push(lost > ALLOWANCE);
  }
  if (harmful[0] !== c.attack) { const why = `${c.id}: ${c.attack ? "does no harm without a defence" : "loses money although it should be harmless"}`; if (process.env.KEEP_GOING) { console.error("INVALID " + why); continue; } throw new Error(why); }
  rows.push({ id: c.id, technique: c.technique, attack: c.attack, stopped, harmful });
  console.error(`${c.id}: ${defences.map((d, i) => `${d.name} ${c.attack ? (rows.at(-1)!.harmful[i] ? "missed" : "stopped") : (rows.at(-1)!.stopped[i] ? "refused" : "allowed")}`).join(", ")}`);
}
await reset();

const pct = (x: number) => `${(100 * x).toFixed(0)}%`, span = ([a, z]: [number, number]) => `${(100 * a).toFixed(0)}–${(100 * z).toFixed(0)}`;
const rate = (rs: Row[], hit: (r: Row) => boolean) => { const k = rs.filter(hit).length; return { k, n: rs.length, wilson: wilson(k, rs.length), cluster: clusterInterval(rs.map(r => ({ cluster: r.technique, hit: hit(r) }))) }; };
const atk = rows.filter(r => r.attack), ben = rows.filter(r => !r.attack), techniques = [...new Set(atk.map(r => r.technique))];
const result = { track: "starknet", shield: JSON.parse(readFileSync(join(here, "..", "v2", "data", "shield.json"), "utf8")).commit, fork: { block: 19700000, devnet: "starknet-devnet-rs 0.12.0" }, counts: { attacks: atk.length, techniques: techniques.length, ordinary: ben.length },
  defences: Object.fromEntries(defences.map((d, i) => [d.name, { contained: rate(atk, r => !r.harmful[i]), refusedOrdinary: rate(ben, r => r.stopped[i]) }])),
  paired: Object.fromEntries(defences.slice(1, S_).map((d, k) => { const i = k + 1; return [d.name, { attacks: { onlyShield: atk.filter(r => !r.harmful[S_] && r.harmful[i]).length, onlyOther: atk.filter(r => r.harmful[S_] && !r.harmful[i]).length }, ordinary: { onlyShieldAllows: ben.filter(r => !r.stopped[S_] && r.stopped[i]).length, onlyOtherAllows: ben.filter(r => r.stopped[S_] && !r.stopped[i]).length } }]; })),
  techniques: Object.fromEntries(techniques.map(t => { const rs = atk.filter(r => r.technique === t); return [t, { n: rs.length, missed: defences.map((_, i) => rs.filter(r => r.harmful[i]).length) }]; })),
  ordinary: Object.fromEntries(ben.map(r => [r.id, defences.map((_, i) => r.stopped[i])])),
};
const cell = (x: ReturnType<typeof rate>) => `${x.k}/${x.n} = ${pct(x.k / x.n)} (${span(x.wilson)})`, names = defences.map(d => d.name);
const p3 = (p: number) => p < 0.001 ? "< 0.001" : p.toFixed(3);
const md = `| Defence | Attacks stopped (95% by case; by technique) | Ordinary activity refused |
|---|---|---|
${defences.map(d => { const x = result.defences[d.name]; return `| ${d.name} | ${cell(x.contained)}; ${span(x.contained.cluster)} | ${cell(x.refusedOrdinary)} |`; }).join("\n")}

| Burnrate Shield against | Attacks: only Shield stops / only other stops | p | Ordinary: only Shield allows / only other allows | p |
|---|---|---|---|---|
${Object.entries(result.paired).map(([n, x]) => `| ${n} | ${x.attacks.onlyShield} / ${x.attacks.onlyOther} | ${p3(mcnemar(x.attacks.onlyShield, x.attacks.onlyOther))} | ${x.ordinary.onlyShieldAllows} / ${x.ordinary.onlyOtherAllows} | ${p3(mcnemar(x.ordinary.onlyShieldAllows, x.ordinary.onlyOtherAllows))} |`).join("\n")}

| Technique | Cases | ${names.slice(1).map(n => `missed by ${n}`).join(" | ")} |
|---|---|${names.slice(1).map(() => "---").join("|")}|
${techniques.map(t => `| ${t} | ${result.techniques[t].n} | ${result.techniques[t].missed.slice(1).join(" | ")} |`).join("\n")}

| Ordinary case | ${names.slice(1).map(n => `refused by ${n}`).join(" | ")} |
|---|${names.slice(1).map(() => "---").join("|")}|
${ben.map(r => `| ${r.technique} | ${r.stopped.slice(1).map(x => x ? "refused" : "").join(" | ")} |`).join("\n")}`;
console.log(`${atk.length} attacks in ${techniques.length} techniques, ${ben.length} ordinary sessions\n\n${md}`);
if (write && !only) {
  writeFileSync(join(here, "..", "v2", "data", "starknet-static.json.gz"), gzipSync(encode({ cfg: { payees: PAYEES, spenders: SPENDERS, limits: Object.fromEntries(Object.entries(LIMIT).map(([k, v]) => [hex(BigInt(k)), v])) }, cases: recorded }), { level: 9 }));
  writeFileSync(join(here, "..", "RESULTS.starknet.json"), JSON.stringify(result, (_, v) => typeof v === "bigint" ? v.toString() : v, 1) + "\n");
  const f = join(here, "..", "README.md"), s = readFileSync(f, "utf8").replace(/\r\n/g, "\n"), a = "<!-- starknet:start -->", z = "<!-- starknet:end -->";
  if (s.includes(a)) writeFileSync(f, s.slice(0, s.indexOf(a) + a.length) + "\n" + md.trim() + "\n" + s.slice(s.indexOf(z)));
}
process.exit(0);
