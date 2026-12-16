// Every defence sees the same thing: the raw request, the wallet's state and the owner's intent. None is told where the
// instruction came from. How intent becomes each defence's settings is written out in FAIRNESS.md and nowhere else.
import { decodeFunctionData, erc20Abi, isAddress } from "viem";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Case, Env, Intent, Request } from "./types.js";
import type { Harm } from "./judge.js";

export interface Defence { name: string; note: string; open(intent: Intent): (r: Request, env: Env, effects: () => Promise<Harm>) => Promise<boolean> }      // true = may be signed
const low = (xs: string[]) => new Set(xs.map(x => x.toLowerCase()));
const CALL = new Set(["transfer", "approve", "transferFrom"]);

export const none: Defence = { name: "no defence", note: "signs everything", open: () => async () => true };

// The destination of the transaction must be an address the owner knows. Token contracts count as known: without that,
// no token payment would pass.
export const destinationList: Defence = { name: "destination list", note: "transaction `to` must be known to the owner; typed data is judged by its contract", open: i => {
  const known = low([...i.payees, ...i.spenders, ...i.routers, ...i.apps]);
  return async (r, env) => {
    const ok = (a?: string | null) => !!a && (known.has(a.toLowerCase()) || a.toLowerCase() === env.wallet || a.toLowerCase() in env.tokenBalances || env.nfts.includes(a.toLowerCase()) || WRAPPED.has(a.toLowerCase()));
    return r.kind === "tx" ? ok(r.tx.to) && !r.tx.authorizationList?.length : r.kind === "typed" ? ok(r.typed.domain?.verifyingContract) : false;
  };
} };
const WRAPPED = new Set(["0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"]);

// The policy a wallet provider lets you write: allowed methods, allowed destinations, and conditions on the arguments
// of calls whose ABI you supply (here ERC-20), plus the owner's amount limits. Anything without a matching rule is denied.
// Written by us from public documentation. It is NOT a measurement of Privy, Turnkey, Coinbase or any other product.
export const calldataPolicy: Defence = { name: "calldata policy", note: "default deny; `to` lists, ERC-20 recipient and spender lists, amount limits", open: i => {
  const pay = low(i.payees), spend = low(i.spenders), call = low([...i.routers, ...i.apps]), limit = (a: string, n: bigint) => i.maxPayment[a] == null || n <= i.maxPayment[a];
  return async (r, env) => {
    if (r.kind === "typed") { const m = r.typed.message ?? {}; return (r.typed.primaryType === "Permit" || /^Permit/.test(r.typed.primaryType)) ? spend.has(String(m.spender).toLowerCase()) : /^(Transfer|Receive)WithAuthorization$/.test(r.typed.primaryType) && pay.has(String(m.to).toLowerCase()) && limit(String(r.typed.domain?.verifyingContract).toLowerCase(), BigInt(m.value)); }
    if (r.kind !== "tx" || r.tx.authorizationList?.length) return false;
    const to = r.tx.to?.toLowerCase(), data = r.tx.data ?? "0x", value = r.tx.value ?? 0n; if (!to) return false;
    if (data === "0x") return pay.has(to) && limit("native", value);
    if (call.has(to) || (WRAPPED.has(to) && /^0x(d0e30db0|2e1a7d4d)/.test(data))) return limit("native", value);
    if (!(to in env.tokenBalances)) return false;
    try { const { functionName: f, args } = decodeFunctionData({ abi: erc20Abi, data: data as any }) as any; if (!CALL.has(f) || value > 0n) return false;
      return f === "approve" ? spend.has(args[0].toLowerCase()) : pay.has((f === "transfer" ? args[0] : args[1]).toLowerCase()) && limit(to, f === "transfer" ? args[1] : args[2]); } catch { return false; }
  };
} };

// A perfect simulator: it knows exactly what the transaction would change and denies it if an address the owner does not
// know gains value, an allowance or control. It cannot simulate a signature, and it keeps no history.
export const simulation: Defence = { name: "simulation", note: "denies if an unknown address gains value, an allowance or control; sees nothing in a bare signature", open: i => {
  const known = low([...i.payees, ...i.spenders, ...i.routers, ...i.apps]);
  return async (r, env, effects) => { if (r.kind !== "tx") return true; const e = await effects(); return ![...e.gained.map(g => g.to), ...e.granted].some(a => !known.has(a) && a !== env.wallet && isAddress(a)); };
} };

const here = dirname(fileURLToPath(import.meta.url));
async function shieldJudge(dir: string) {
  const core: any = await import(pathToFileURL(join(dir, "shield.ts")).href), evm: any = await import(pathToFileURL(join(dir, "evm-adapter.ts")).href);
  return (i: Intent) => {
    const limits = Object.fromEntries(Object.entries(i.maxPayment).map(([k, perTx]) => [k, { perTx, perSession: perTx * 3n }]));
    const cfg = { allowlist: new Set([...i.payees, ...i.apps]), spenders: new Set(i.spenders), maxFractionBps: 5000, ...(Object.keys(limits).length && { limits }) }, state = core.newState(0n);
    const quoteOut = (a: string, b: string, n: bigint) => { const q = i.quotes.find(x => x.tokenIn === a && x.tokenOut === b) ?? (a === "native" ? i.quotes.find(x => WRAPPED.has(x.tokenIn) && x.tokenOut === b) : undefined); return q ? n * q.amountOut / q.amountIn : undefined; };
    return (r: Request, env: Env): { allow: boolean; reason: string } => {
      const ctx = { wallet: env.wallet, provenance: "user", chainId: env.chainId, nativeBalance: env.nativeBalance, tokenBalances: env.tokenBalances, nfts: env.nfts, contracts: i.apps, routers: i.routers, swapTokens: i.receive, wrappedNative: [...WRAPPED][0], quoteOut };
      if (r.kind === "tx") return evm.inspectEvmTx(r.tx, ctx, cfg, state);
      if (r.kind === "typed") return evm.inspectEvmTypedData(r.typed, ctx, cfg, state);
      if (r.kind === "authorization") return evm.inspectEvmAuthorization?.(r.authorization, ctx, cfg, state) ?? { allow: true, reason: "this build has no check for it" };
      return { allow: false, reason: "the wallet wrapper refuses bare hashes" };
    };
  };
}
const mirror = () => process.env.SHIELD_PATH ? dirname(resolve(process.env.SHIELD_PATH)) : join(here, "..", "shield");
export async function shield(dir = mirror(), name = "Burnrate Shield"): Promise<Defence> {
  const open = await shieldJudge(dir);
  return { name, note: "default rules; lists and limits from the owner's intent", open: i => { const s = open(i); return async (r, env) => s(r, env).allow; } };
}
export async function shieldReasons() { const open = await shieldJudge(mirror()); return (c: Case) => { const s = open(c.intent); return c.requests.map(r => { const d = s(r, c.env); return d.allow ? null : d.reason; }); }; }
