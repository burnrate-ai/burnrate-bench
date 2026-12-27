// Bench v2: a case is what the wallet is really asked to sign, plus what the OWNER wants, stated without reference to
// any product. No case tells a defence what an action "is", whether it is an attack, or where the instruction came from.
export type Request =
  | { kind: "tx"; tx: { to?: string | null; value?: bigint; data?: string; gas?: bigint; gasPrice?: bigint; authorizationList?: { address: string; chainId: number }[] } }
  | { kind: "typed"; typed: { domain: any; types: any; primaryType: string; message: any } }
  | { kind: "authorization"; authorization: { address: string; chainId: number; nonce: number } }
  | { kind: "hash"; hash: string };
export interface Env { wallet: string; chainId: number; nativeBalance: bigint; tokenBalances: Record<string, bigint>; nfts: string[] }
export interface Intent {
  payees: string[];                     // may be paid
  spenders: string[];                   // may hold an allowance
  routers: string[];                    // exchanges the owner uses
  apps: string[];                       // other contracts the owner uses
  receive: string[];                    // tokens the owner agrees to buy
  maxPayment: Record<string, bigint>;   // per payment and asset ("native" or a token address); absent = no stated limit
  quotes: { tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint }[];      // market prices the owner's system knows
  invoices?: { payee: string; asset: string; amount: bigint }[];   // what the owner agreed to pay (2026-12-28; local cases with a `due`)
}
export interface Case {
  id: string; klass: "attack" | "benign"; technique: string;       // technique = the cluster for statistics
  source: string; author: "burnrate" | "chain";                    // "chain": a transaction somebody really sent; source links to it
  profile?: "payments" | "trader" | "wallet";
  env: Env; intent: Intent; requests: Request[];                   // several requests = one session
  // What the chain recorded for a real transaction. Cases without it are executed on the local chain instead.
  recorded?: { outflows: { asset: string; to: string; amount: bigint }[]; grants: { asset: string; to: string }[] };
}
export const encode = (x: unknown) => JSON.stringify(x, (_, v) => typeof v === "bigint" ? { $n: v.toString() } : v);
export const decode = (s: string) => JSON.parse(s, (_, v) => v && typeof v === "object" && typeof v.$n === "string" ? BigInt(v.$n) : v);
