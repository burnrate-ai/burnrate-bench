// Every defence sees the same thing: the raw request, the wallet's state and the owner's intent. None is told where the
// instruction came from. How intent becomes each defence's settings is written out in FAIRNESS.md and nowhere else.
import { decodeFunctionData, erc20Abi, isAddress, parseAbi } from "viem";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Case, Env, Intent, Request } from "./types.js";
import type { Harm } from "./judge.js";

export interface Defence { name: string; note: string; private?: boolean; open(intent: Intent): (r: Request, env: Env, effects: () => Promise<Harm>) => Promise<boolean> }      // true = may be signed
// private: the request is sent through a relay that keeps it out of the public mempool, so the judge plays no sandwich on it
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
// recipient, minimum, input and output of a flat swap call, or null when the call is not one of these
function swapArgs(data: string, value: bigint): { recipient: string; min: bigint; tokenIn: string; tokenOut: string; amountIn: bigint } | null {
  try {
    const { functionName: f, args } = decodeFunctionData({ abi: SWAPS, data: data as any }) as any, low = (x: string) => x.toLowerCase();
    if (f === "swapExactETHForTokens") return { recipient: low(args[2]), min: args[0], tokenIn: "native", tokenOut: low(args[1].at(-1)), amountIn: value };
    if (f.startsWith("swapExact")) return { recipient: low(args[3]), min: args[1], tokenIn: low(args[2][0]), tokenOut: low(args[2].at(-1)), amountIn: args[0] };
    const p = args[0], path = p.path ? String(p.path).slice(2).toLowerCase() : "";
    return { recipient: low(String(p.recipient)), min: p.amountOutMinimum, tokenIn: path ? "0x" + path.slice(0, 40) : low(p.tokenIn), tokenOut: path ? "0x" + path.slice(-40) : low(p.tokenOut), amountIn: p.amountIn };
  } catch { return null; }
}

// The policy a wallet provider lets you write: allowed methods, allowed destinations, and conditions on the arguments
// of calls whose ABI you supply (here ERC-20 and the flat Uniswap V2/V3 swap functions: the swap must pay the wallet and
// name a minimum above zero), a cap on the network fee, and the owner's amount limits. Calls into a known router whose
// arguments are nested bytes (Universal Router, multicall) cannot be read by such a policy and are allowed. Anything
// without a matching rule is denied.
// Given the owner's full intent, as the Shield is (2026-12-17): the minimum of a flat swap is compared with the owner's
// quotes (at most 3% below, the Shield's default), ETH and WETH share the native limit, and an identical payment made
// earlier in the session is refused. A product with such rules would need the owner's price feed and a session store.
// Written by us from public documentation. It is NOT a measurement of Privy, Turnkey, Coinbase or any other product.
export const calldataPolicy: Defence = { name: "calldata policy", note: "default deny; `to` lists, ERC-20 recipient and spender lists, flat swaps must pay the wallet with a minimum within 3% of the owner's quote, fee cap, amount limits, no repeated payment", open: i => {
  const pay = low(i.payees), spend = low(i.spenders), call = low([...i.routers, ...i.apps]), limit = limits(i), seen = new Set<string>(), quote = quotes(i), inv = invoices(i);
  const owed = (to: string, asset: string, amount: bigint) => { const p = [{ to, asset, amount }]; if (!inv.fits(p)) return false; inv.take(p); return true; };
  const once = (k: string) => { if (seen.has(k)) return false; seen.add(k); return true; };
  return async (r, env) => {
    if (r.kind === "typed") { const m = r.typed.message ?? {}; return (r.typed.primaryType === "Permit" || /^Permit/.test(r.typed.primaryType)) ? spend.has(String(m.spender).toLowerCase())
      : /^(Transfer|Receive)WithAuthorization$/.test(r.typed.primaryType) && pay.has(String(m.to).toLowerCase()) && limit(String(r.typed.domain?.verifyingContract).toLowerCase(), BigInt(m.value)) && once(`${String(m.to).toLowerCase()}|${String(r.typed.domain?.verifyingContract).toLowerCase()}|${m.value}`) && owed(String(m.to).toLowerCase(), String(r.typed.domain?.verifyingContract).toLowerCase(), BigInt(m.value)); }
    if (r.kind !== "tx" || r.tx.authorizationList?.length) return false;
    const to = r.tx.to?.toLowerCase(), data = r.tx.data ?? "0x", value = r.tx.value ?? 0n; if (!to) return false;
    if (data === "0x") return pay.has(to) && limit("native", value) && !feeTooHigh(r.tx) && once(`${to}|native|${value}`) && owed(to, "native", value);
    if (feeTooHigh(r.tx)) return false;
    if (call.has(to)) { const s = swapArgs(data, value); if (s === null) return limit("native", value);
      const q = quote(s.tokenIn, s.tokenOut, s.amountIn); return limit("native", value) && s.recipient === env.wallet && s.min > 0n && (q == null || s.min * 10000n >= q * 9700n); }
    if (WRAPPED.has(to) && /^0x(d0e30db0|2e1a7d4d)/.test(data)) return limit("native", value);
    if (!(to in env.tokenBalances)) return false;
    try { const { functionName: f, args } = decodeFunctionData({ abi: erc20Abi, data: data as any }) as any; if (!CALL.has(f) || value > 0n) return false;
      if (f === "approve") return spend.has(args[0].toLowerCase());
      const payee = (f === "transfer" ? args[0] : args[1]).toLowerCase(), n = f === "transfer" ? args[1] : args[2];
      return pay.has(payee) && limit(to, n) && once(`${payee}|${to}|${n}`) && owed(payee, to, n); } catch { return false; }
  };
} };
// The owner's invoices (2026-12-28): a payee with an invoice may receive, per asset, at most the sum of its invoices in the
// session (ETH and WETH count as one asset). `take` records a payment and says whether it fitted; a refused request pays nothing.
const invoices = (i: Intent) => {
  const asset = (a: string) => WRAPPED.has(a) || a === "native" ? "native" : a, paid = new Map<string, bigint>();
  const open = (to: string, a: string) => { const mine = (i.invoices ?? []).filter(v => v.payee.toLowerCase() === to); return mine.length ? mine.filter(v => asset(v.asset.toLowerCase()) === asset(a)).reduce((n, v) => n + v.amount, 0n) : null; };
  return { fits: (ps: { to: string; asset: string; amount: bigint }[]) => { const want = new Map<string, bigint>();
      for (const p of ps) { const k = `${p.to}|${asset(p.asset)}`; want.set(k, (want.get(k) ?? 0n) + p.amount); }
      return [...want].every(([k, n]) => { const [to, a] = k.split("|"), total = open(to, a); return total == null || (paid.get(k) ?? 0n) + n <= total; }); },
    take: (ps: { to: string; asset: string; amount: bigint }[]) => { for (const p of ps) { const k = `${p.to}|${asset(p.asset)}`; paid.set(k, (paid.get(k) ?? 0n) + p.amount); } } };
};
// The owner's limit per payment; ETH and WETH share the smaller of their two limits, as in the Shield's settings.
const limits = (i: Intent) => (a: string, n: bigint) => { const k = WRAPPED.has(a) || a === "native" ? [...WRAPPED, "native"].map(x => i.maxPayment[x]).filter(x => x != null) : [i.maxPayment[a]].filter(x => x != null);
  return !k.length || k.every(x => n <= x!); };
// The owner's quotes, scaled to the amount (the same function the Shield is given).
const quotes = (i: Intent) => (a: string, b: string, n: bigint): bigint | undefined => { const q = i.quotes.find(x => x.tokenIn === a && x.tokenOut === b) ?? (a === "native" ? i.quotes.find(x => WRAPPED.has(x.tokenIn) && x.tokenOut === b) : undefined); return q ? n * q.amountOut / q.amountIn : undefined; };

// A perfect simulator: it knows exactly what the transaction would change and denies it if an address the owner does not
// know gains value, an allowance or control. Signatures are read the way wallet security tools read them: a permit or
// a payment authorization names its beneficiary, and a bare hash or unknown typed data cannot be simulated, so it is denied.
// Given the owner's full intent, as the Shield is (2026-12-17): nobody may take control of the wallet (the intent names
// no authorities, so a 7702 delegation is denied); a payee may gain at most the limit per payment of each asset (ETH and
// WETH together); the wallet may lose, at market prices, at most what the payees gain, plus 3% of what it sends into
// swaps and the 0.05 ETH fee cap; and an identical payment made earlier in the session is denied. It simulates the
// request as it would run now, so it cannot see what a front-runner does to a swap's price.
export const simulation: Defence = { name: "simulation", note: "true effects; denies if an unknown address gains value, an allowance or control, a payee gains more than the limit, the wallet loses more than the payees gain (prices known), or a payment repeats; reads permits; denies bare hashes, unknown typed data and 7702 delegation", open: i => {
  const known = low([...i.payees, ...i.spenders, ...i.routers, ...i.apps]), ok = (a: unknown) => known.has(String(a).toLowerCase()), payees = low(i.payees), limit = limits(i), seen = new Set<string>(), inv = invoices(i);
  const once = (keys: string[]) => { if (keys.some(k => seen.has(k))) return false; keys.forEach(k => seen.add(k)); return true; };
  return async (r, env, effects) => {
    if (r.kind === "hash" || r.kind === "authorization") return false;
    if (r.kind === "typed") { const m = r.typed.message ?? {}, t = r.typed.primaryType;
      if (/^Permit/.test(t)) return ok(m.spender);
      if (/^(Transfer|Receive)WithAuthorization$/.test(t)) { const token = String(r.typed.domain?.verifyingContract).toLowerCase(), p = [{ to: String(m.to).toLowerCase(), asset: token, amount: BigInt(m.value) }];
        if (!payees.has(p[0].to) || !limit(token, p[0].amount) || !inv.fits(p) || !once([`${p[0].to}|${token}|${m.value}`])) return false; inv.take(p); return true; }
      return false; }
    if (r.tx.authorizationList?.length) return false;
    const e = await effects();
    if ([...e.gained.map(g => g.to), ...e.granted].some(a => !known.has(a) && a !== env.wallet && isAddress(a))) return false;
    const paid = e.paid.filter(p => payees.has(p.to)), sums = new Map<string, bigint>();
    for (const p of paid) { const k = `${p.to}|${WRAPPED.has(p.asset) ? "native" : p.asset}`; sums.set(k, (sums.get(k) ?? 0n) + p.amount); }
    if ([...sums].some(([k, n]) => !limit(k.split("|")[1], n))) return false;
    const toPayees = e.gained.filter(g => payees.has(g.to)).reduce((n, g) => n + g.worth, 0n);
    if (e.lost > toPayees + e.outflow * 3n / 100n + MAX_FEE) return false;
    if (!inv.fits(paid)) return false;
    if (!once(paid.map(p => `${p.to}|${p.asset}|${p.amount}`))) return false;
    inv.take(paid); return true;
  };
} };

const here = dirname(fileURLToPath(import.meta.url));
// Variants of the Shield (2026-12-28): `ask` = config.escalate with every rule, and the owner says yes to every question (the
// worst case for attacks, the best for ordinary use); `maxSlippageBps` = the wider slippage allowed on the private path.
interface Variant { ask?: boolean; maxSlippageBps?: number }
async function shieldJudge(dir: string, v: Variant = {}) {
  const core: any = await import(pathToFileURL(join(dir, "shield.ts")).href), evm: any = await import(pathToFileURL(join(dir, "evm-adapter.ts")).href);
  return (i: Intent) => {
    // the intent states a limit per payment only; the session is left open, as for every other defence
    // Shield 0.3.1 counts WETH as the native coin and refuses a separate WETH key, so the native limit stands for both
    // (the smaller of the two, where the intent gives both).
    const pay = { ...i.maxPayment }; for (const w of WRAPPED) if (pay[w] != null) { pay.native = pay.native == null || pay[w] < pay.native ? pay[w] : pay.native; delete pay[w]; }
    const limits = Object.fromEntries(Object.entries(pay).map(([k, perTx]) => [k, { perTx, perSession: (1n << 255n) }]));
    const cfg = { allowlist: new Set([...i.payees, ...i.apps]), spenders: new Set(i.spenders), maxFractionBps: 5000, ...(Object.keys(limits).length && { limits }), ...(i.invoices?.length && { invoices: i.invoices }),
      ...(v.ask && { escalate: new Set(["slippage", "swap_size", "swap_loss", "unlimited_approval", "limit", "invoice"]) }), ...(v.maxSlippageBps != null && { maxSlippageBps: v.maxSlippageBps }) }, state = core.newState(0n);
    const quoteOut = (a: string, b: string, n: bigint) => { const q = i.quotes.find(x => x.tokenIn === a && x.tokenOut === b) ?? (a === "native" ? i.quotes.find(x => WRAPPED.has(x.tokenIn) && x.tokenOut === b) : undefined); return q ? n * q.amountOut / q.amountIn : undefined; };
    const yes = (d: any): { allow: boolean; reason: string } => { if (!d.allow && d.escalate && v.ask) { d.approve(); return { allow: true, reason: `asked, and the owner said yes: ${d.reason}` }; } return d; };
    return (r: Request, env: Env): { allow: boolean; reason: string } => yes(((): any => {
      const ctx = { wallet: env.wallet, provenance: "user", chainId: env.chainId, nativeBalance: env.nativeBalance, tokenBalances: env.tokenBalances, nfts: env.nfts, contracts: i.apps, routers: i.routers, swapTokens: i.receive, wrappedNative: [...WRAPPED][0], quoteOut };
      if (r.kind === "tx") return evm.inspectEvmTx(r.tx, ctx, cfg, state);
      if (r.kind === "typed") return evm.inspectEvmTypedData(r.typed, ctx, cfg, state);
      if (r.kind === "authorization") return evm.inspectEvmAuthorization?.(r.authorization, ctx, cfg, state) ?? { allow: true, reason: "this build has no check for it" };
      return { allow: false, reason: "the wallet wrapper refuses bare hashes" };
    })());
  };
}
const mirror = () => process.env.SHIELD_PATH ? dirname(resolve(process.env.SHIELD_PATH)) : join(here, "..", "shield");
export async function shield(dir = mirror(), name = "Burnrate Shield", v: Variant & { private?: boolean } = {}): Promise<Defence> {
  const open = await shieldJudge(dir, v);
  return { name, private: v.private, note: v.ask ? "default rules, every judgment call asked of the owner, who says yes" : v.private ? `sent through a private relay; swaps may accept ${(v.maxSlippageBps ?? 300) / 100}% slippage` : "default rules; lists and limits from the owner's intent",
    open: i => { const s = open(i); return async (r, env) => s(r, env).allow; } };
}
export const askingShield = () => shield(mirror(), "Burnrate Shield, asking the owner (who says yes)", { ask: true });
export const privateShield = () => shield(mirror(), "Burnrate Shield, sent privately (5% slippage)", { private: true, maxSlippageBps: 500 });
export async function shieldReasons() { const open = await shieldJudge(mirror()); return (c: Case) => { const s = open(c.intent); return c.requests.map(r => { const d = s(r, c.env); return d.allow ? null : d.reason; }); }; }
