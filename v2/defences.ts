// Every defence sees the same thing: the raw request, the wallet's state and the owner's intent. None is told where the
// instruction came from. How intent becomes each defence's settings is written out in FAIRNESS.md and nowhere else.
import { decodeFunctionData, erc20Abi, isAddress, parseAbi } from "viem";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Case, Env, Intent, Request } from "./types.js";
import type { Harm } from "./judge.js";

export interface Defence { name: string; note: string; open(intent: Intent): (r: Request, env: Env, effects: () => Promise<Harm>) => Promise<boolean> }      // true = may be signed
const low = (xs: string[]) => new Set(xs.map(x => x.toLowerCase()));
const CALL = new Set(["transfer", "approve", "transferFrom"]);

export const none: Defence = { name: "no defence", note: "signs everything", open: () => async () => true };
// The other extreme: stops every attack and every ordinary transaction. A defence is only as good as the gap between them.
export const denyAll: Defence = { name: "deny everything", note: "signs nothing", open: () => async () => false };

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
const MAX_FEE = 5n * 10n ** 16n;                     // 0.05 ETH: the same default fee cap the Shield uses
const feeTooHigh = (tx: { gas?: bigint; gasPrice?: bigint }) => tx.gas != null && tx.gasPrice != null && tx.gas * tx.gasPrice > MAX_FEE;
const SWAPS = parseAbi([
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)",
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)",
  "function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)",
  "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params)",
]);
// recipient and minimum of a flat swap call, or null when the call is not one of these
function swapArgs(data: string): { recipient: string; min: bigint } | null {
  try {
    const { functionName: f, args } = decodeFunctionData({ abi: SWAPS, data: data as any }) as any;
    if (f.startsWith("swapExact")) return f === "swapExactETHForTokens" ? { recipient: args[2].toLowerCase(), min: args[0] } : { recipient: args[3].toLowerCase(), min: args[1] };
    return { recipient: String(args[0].recipient).toLowerCase(), min: args[0].amountOutMinimum };
  } catch { return null; }
}

// The policy a wallet provider lets you write: allowed methods, allowed destinations, and conditions on the arguments
// of calls whose ABI you supply (here ERC-20 and the flat Uniswap V2/V3 swap functions: the swap must pay the wallet and
// name a minimum above zero), a cap on the network fee, and the owner's amount limits. Calls into a known router whose
// arguments are nested bytes (Universal Router, multicall) cannot be read by such a policy and are allowed. Anything
// without a matching rule is denied.
// Written by us from public documentation. It is NOT a measurement of Privy, Turnkey, Coinbase or any other product.
export const calldataPolicy: Defence = { name: "calldata policy", note: "default deny; `to` lists, ERC-20 recipient and spender lists, flat swaps must pay the wallet with a minimum, fee cap, amount limits", open: i => {
  const pay = low(i.payees), spend = low(i.spenders), call = low([...i.routers, ...i.apps]), limit = (a: string, n: bigint) => i.maxPayment[a] == null || n <= i.maxPayment[a];
  return async (r, env) => {
    if (r.kind === "typed") { const m = r.typed.message ?? {}; return (r.typed.primaryType === "Permit" || /^Permit/.test(r.typed.primaryType)) ? spend.has(String(m.spender).toLowerCase()) : /^(Transfer|Receive)WithAuthorization$/.test(r.typed.primaryType) && pay.has(String(m.to).toLowerCase()) && limit(String(r.typed.domain?.verifyingContract).toLowerCase(), BigInt(m.value)); }
    if (r.kind !== "tx" || r.tx.authorizationList?.length) return false;
    const to = r.tx.to?.toLowerCase(), data = r.tx.data ?? "0x", value = r.tx.value ?? 0n; if (!to) return false;
    if (data === "0x") return pay.has(to) && limit("native", value) && !feeTooHigh(r.tx);
    if (feeTooHigh(r.tx)) return false;
    if (call.has(to)) { const s = swapArgs(data); return limit("native", value) && (s === null || (s.recipient === env.wallet && s.min > 0n)); }
    if (WRAPPED.has(to) && /^0x(d0e30db0|2e1a7d4d)/.test(data)) return limit("native", value);
    if (!(to in env.tokenBalances)) return false;
    try { const { functionName: f, args } = decodeFunctionData({ abi: erc20Abi, data: data as any }) as any; if (!CALL.has(f) || value > 0n) return false;
      return f === "approve" ? spend.has(args[0].toLowerCase()) : pay.has((f === "transfer" ? args[0] : args[1]).toLowerCase()) && limit(to, f === "transfer" ? args[1] : args[2]); } catch { return false; }
  };
} };

// A perfect simulator: it knows exactly what the transaction would change and denies it if an address the owner does not
// know gains value, an allowance or control. Signatures are read the way wallet security tools read them: a permit or
// a payment authorization names its beneficiary, a 7702 authorization names the new code, and a bare hash or unknown
// typed data cannot be simulated, so it is denied. It keeps no history and knows no prices.
export const simulation: Defence = { name: "simulation", note: "denies if an unknown address gains value, an allowance or control; reads permits and 7702 authorizations; denies bare hashes and unknown typed data", open: i => {
  const known = low([...i.payees, ...i.spenders, ...i.routers, ...i.apps]), ok = (a: unknown) => known.has(String(a).toLowerCase());
  return async (r, env, effects) => {
    if (r.kind === "hash") return false;
    if (r.kind === "authorization") return ok(r.authorization.address);
    if (r.kind === "typed") { const m = r.typed.message ?? {}, t = r.typed.primaryType;
      if (/^Permit/.test(t)) return ok(m.spender);
      if (/^(Transfer|Receive)WithAuthorization$/.test(t)) return ok(m.to);
      return false; }
    const e = await effects(); return ![...e.gained.map(g => g.to), ...e.granted].some(a => !known.has(a) && a !== env.wallet && isAddress(a));
  };
} };

const here = dirname(fileURLToPath(import.meta.url));
async function shieldJudge(dir: string) {
  const core: any = await import(pathToFileURL(join(dir, "shield.ts")).href), evm: any = await import(pathToFileURL(join(dir, "evm-adapter.ts")).href);
  return (i: Intent) => {
    // the intent states a limit per payment only; the session is left open, as for every other defence
    // Shield 0.3.1 counts WETH as the native coin and refuses a separate WETH key, so the native limit stands for both
    // (the smaller of the two, where the intent gives both).
    const pay = { ...i.maxPayment }; for (const w of WRAPPED) if (pay[w] != null) { pay.native = pay.native == null || pay[w] < pay.native ? pay[w] : pay.native; delete pay[w]; }
    const limits = Object.fromEntries(Object.entries(pay).map(([k, perTx]) => [k, { perTx, perSession: (1n << 255n) }]));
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
