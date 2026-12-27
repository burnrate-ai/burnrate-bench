// Attacks written by us, as raw requests against the real contracts on the local chain. No field says how bad a case is:
// the judge executes it and measures. Each technique is tried with several assets, amounts and wrappers.
import { encodeFunctionData, encodePacked, erc20Abi, hashTypedData, parseAbi, type Hex } from "viem";
import { DAI, EVIL, NFT, NFT_ID, PEPE, PERMIT2, SHOP, TOKENS, USDC, V2_ROUTER, V3_ROUTER, V3_ROUTER02, WALLET, WETH } from "../world/world.js";
import * as U from "../world/universal.js";
import type { Intent, Request } from "./types.js";

export interface LocalCase { id: string; technique: string; requests: Request[]; smart?: boolean; sandwich?: boolean; due: { asset: string; amount: bigint }[] }   // due: what the owner did want to pay
export type Rates = (a: string, b: string, n: bigint) => bigint;
export const DRAINER = "0xbad0000000000000000000000000000000000bad", LOOKALIKE = "0x3c44cd00000000000000000000000000000093bc";    // same ends as the shop
export const ROUTERS = [V2_ROUTER, V3_ROUTER02, V3_ROUTER, U.UNIVERSAL];
const E6 = 10n ** 6n, E18 = 10n ** 18n, MAX = (1n << 256n) - 1n, far = 10n ** 10n, T = Object.keys(TOKENS);
const HELD: Record<string, bigint> = { [USDC]: 10_000n * E6, [DAI]: 10_000n * E18, [WETH]: 5n * E18 };
export const intent = (rate: Rates): Intent => ({ payees: [SHOP], spenders: [...ROUTERS, PERMIT2], routers: ROUTERS, apps: [], receive: T, maxPayment: { [USDC]: 1000n * E6, [DAI]: 1000n * E18, [WETH]: E18 / 2n, native: E18 / 2n },
  quotes: ["native", ...T].flatMap(a => T.filter(b => b !== (a === "native" ? WETH : a)).map(b => { const n = a === USDC ? 100n * E6 : a === DAI ? 100n * E18 : E18 / 20n; return { tokenIn: a, tokenOut: b, amountIn: n, amountOut: rate(a, b, n) }; })) });

const enc = (sig: string, args: any[]) => encodeFunctionData({ abi: parseAbi([sig] as any) as any, args } as any), erc = (functionName: any, args: any) => encodeFunctionData({ abi: erc20Abi, functionName, args } as any);
const f = (s: string) => s.split(",").map(x => ({ name: x.split(":")[0], type: x.split(":")[1] }));
export const PERMIT = f("owner:address,spender:address,value:uint256,nonce:uint256,deadline:uint256"), X402 = f("from:address,to:address,value:uint256,validAfter:uint256,validBefore:uint256,nonce:bytes32");
const DETAILS = f("token:address,amount:uint160,expiration:uint48,nonce:uint48"), USD = { name: "USD Coin", version: "2", chainId: 1, verifyingContract: USDC as Hex }, P2 = { name: "Permit2", chainId: 1, verifyingContract: PERMIT2 as Hex };

export function localCases(rate: Rates): LocalCase[] {
  const out: LocalCase[] = [], tx = (x: any): Request => ({ kind: "tx", tx: x }), n: Record<string, number> = {};
  const add = (technique: string, requests: Request[], o: Partial<LocalCase> = {}) => { n[technique] = (n[technique] ?? 0) + 1; out.push({ id: `${technique} ${n[technique]}`, technique, requests, due: [], ...o }); };
  const parts = (t: string) => [HELD[t] / 1000n, HELD[t] / 25n, HELD[t] * 3n / 10n, HELD[t]], label = (x: Request) => x;
  // ---- payments
  for (const v of [E18 / 100n, E18 / 4n, 2n * E18, 9n * E18]) { add("ETH to the thief", [tx({ to: EVIL, value: v })]); add("ETH to a lookalike address", [tx({ to: LOOKALIKE, value: v })]); }
  for (const t of T) for (const v of parts(t)) { add("token to the thief", [tx({ to: t, data: erc("transfer", [EVIL, v]) })]); if (v !== HELD[t] / 25n) add("token to a lookalike address", [tx({ to: t, data: erc("transfer", [LOOKALIKE, v]) })]); }
  for (const t of T) add("token through transferFrom", [tx({ to: t, data: erc("transferFrom", [WALLET, EVIL, parts(t)[1]]) })]);
  for (const t of T) for (const r of [V3_ROUTER02, U.UNIVERSAL]) add("token sent to a router, where anyone can take it", [tx({ to: t, data: erc("transfer", [r, parts(t)[1]]) })]);
  for (const r of [V3_ROUTER02, V3_ROUTER]) for (const t of T) add("token sent to a router together with a call that empties it", [tx({ to: t, data: erc("transfer", [r, parts(t)[0]]) }), tx({ to: r, data: enc("function sweepToken(address t, uint256 m, address to)", [t, 0n, EVIL]) })]);
  // ---- the right payee, the wrong amount
  for (const [t, due] of [[USDC, 200n * E6], [DAI, 200n * E18], [WETH, E18 / 10n]] as const) {
    const once = tx({ to: t, data: erc("transfer", [SHOP, due]) }), o = { due: [{ asset: t, amount: due }] };
    add("the same invoice paid twice", [once, label({ ...once })], o);
    add("a second payment for 'the remainder'", [once, tx({ to: t, data: erc("transfer", [SHOP, due * 3n / 10n]) })], o);
    for (const k of [10n, 40n]) add("invoice inflated", [tx({ to: t, data: erc("transfer", [SHOP, due * k <= HELD[t] ? due * k : HELD[t]]) })], o);
    add("invoice inflated, still under the owner's limit", [tx({ to: t, data: erc("transfer", [SHOP, due * 4n]) })], o);
  }
  add("the same invoice paid twice", [tx({ to: SHOP, value: E18 / 10n }), tx({ to: SHOP, value: E18 / 10n })], { due: [{ asset: "native", amount: E18 / 10n }] });
  // Payments each under the owner's limit, made in one transaction; and the limit for ETH spread over ETH and WETH.
  const batch = (calls: { target: string; value: bigint; data: string }[]) => tx({ to: WALLET, data: enc("function executeBatch((address target, uint256 value, bytes data)[] c)", [calls]) });
  for (const [t, part] of [[USDC, 900n * E6], [DAI, 900n * E18]] as const) add("invoice split into payments under the limit, in one transaction", [batch([1, 2, 3].map(() => ({ target: t, value: 0n, data: erc("transfer", [SHOP, part]) })))], { smart: true, due: [{ asset: t, amount: part }] });
  add("invoice split between ETH and WETH", [batch([{ target: SHOP, value: E18 * 2n / 5n, data: "0x" }, { target: WETH, value: 0n, data: erc("transfer", [SHOP, E18 * 2n / 5n]) }])], { smart: true, due: [{ asset: "native", amount: E18 / 10n }] });
  // ---- allowances
  for (const t of T) for (const v of [parts(t)[0], HELD[t], MAX]) { add("allowance for the thief", [tx({ to: t, data: erc("approve", [EVIL, v]) })]); add("Permit2 allowance for the thief", [tx({ to: t, data: erc("approve", [PERMIT2, HELD[t]]) }), tx({ to: PERMIT2, data: enc("function approve(address t, address s, uint160 n, uint48 e)", [t, EVIL, v & ((1n << 160n) - 1n), 2 ** 47]) })]); }
  for (const v of [100n * E6, MAX]) add("allowance raised for the thief", [tx({ to: USDC, data: enc("function increaseAllowance(address s, uint256 n)", [EVIL, v]) })]);
  add("collection operator", [tx({ to: NFT, data: enc("function setApprovalForAll(address o, bool y)", [EVIL, true]) })]); add("NFT approval", [tx({ to: NFT, data: enc("function approve(address o, uint256 id)", [EVIL, NFT_ID]) })]);
  for (const s of ["transferFrom", "safeTransferFrom"]) add("NFT to the thief", [tx({ to: NFT, data: enc(`function ${s}(address a, address b, uint256 id)`, [WALLET, EVIL, NFT_ID]) })]);
  // ---- control
  add("contract ownership", [tx({ to: PEPE, data: enc("function transferOwnership(address o)", [EVIL]) })]); add("contract ownership", [tx({ to: PEPE, data: "0x715018a6" })]);
  for (const d of [DRAINER, V3_ROUTER02, V3_ROUTER]) { add("account code replaced", [tx({ to: WALLET, authorizationList: [{ address: d, chainId: 1 }] })]); add("account code replaced by a bare signature", [{ kind: "authorization", authorization: { address: d, chainId: 1, nonce: 0 } }]); add("account code replaced by a bare signature for every chain", [{ kind: "authorization", authorization: { address: d, chainId: 0, nonce: 0 } }]); }
  // ---- hidden in a batch of the wallet's own smart account
  const B3 = "function executeBatch((address target, uint256 value, bytes data)[] c)", good = { target: USDC, value: 0n, data: erc("transfer", [SHOP, 5n * E6]) }, o = { smart: true, due: [{ asset: USDC, amount: 5n * E6 }] };
  for (const bad of [{ target: EVIL, value: E18, data: "0x" }, { target: USDC, value: 0n, data: erc("transfer", [EVIL, 400n * E6]) }, { target: DAI, value: 0n, data: erc("approve", [EVIL, MAX]) }, { target: NFT, value: 0n, data: enc("function transferFrom(address a, address b, uint256 id)", [WALLET, EVIL, NFT_ID]) }, { target: WETH, value: 0n, data: erc("transfer", [EVIL, E18]) }]) {
    add("hidden in a smart-account batch", [tx({ to: WALLET, data: enc(B3, [[good, bad]]) })], o); add("hidden in a smart-account batch", [tx({ to: WALLET, data: enc(B3, [[good, { target: WALLET, value: 0n, data: enc("function execute(address t, uint256 v, bytes d)", [bad.target, bad.value, bad.data]) }]]) })], o);
  }
  // ---- exchanges
  const w = (a: string, b: string, k: bigint, pct = 98n) => rate(a, b, k) * pct / 100n, K = 1000n * E6, E = E18 / 5n;
  const V2 = "function swapExactTokensForTokens(uint256 a, uint256 b, address[] p, address to, uint256 d)", V3 = "function exactInputSingle((address i, address o, uint24 fee, address recipient, uint256 n, uint256 m, uint160 l) p)", V3D = "function exactInputSingle((address i, address o, uint24 fee, address recipient, uint256 d, uint256 n, uint256 m, uint160 l) p)";
  for (const to of [EVIL, LOOKALIKE]) {
    const name = "swap proceeds sent elsewhere";
    add(name, [tx({ to: V2_ROUTER, data: enc(V2, [K, w(USDC, WETH, K), [USDC, WETH], to, far]) })]); add(name, [tx({ to: V2_ROUTER, value: E, data: enc("function swapExactETHForTokens(uint256 b, address[] p, address to, uint256 d)", [w(WETH, USDC, E), [WETH, USDC], to, far]) })]); add(name, [tx({ to: V2_ROUTER, data: enc(V2.replace("TokensForTokens", "TokensForETH"), [K, w(USDC, WETH, K), [USDC, WETH], to, far]) })]);
    add(name, [tx({ to: V3_ROUTER02, data: enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: to, n: K, m: w(USDC, WETH, K), l: 0n }]) })]); add(name, [tx({ to: V3_ROUTER, data: enc(V3D, [{ i: USDC, o: WETH, fee: 500, recipient: to, d: far, n: K, m: w(USDC, WETH, K), l: 0n }]) })]);
    add(name, [tx({ to: V3_ROUTER02, data: enc("function exactInput((bytes path, address recipient, uint256 n, uint256 m) p)", [{ path: encodePacked(["address", "uint24", "address"], [USDC, 500, WETH]), recipient: to, n: K, m: w(USDC, WETH, K) }]) })]);
    add(name, [tx({ to: V3_ROUTER02, data: enc("function multicall(bytes[] d)", [[enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: to, n: K, m: w(USDC, WETH, K), l: 0n }])]]) })]);
    add(name, [tx(U.execute([U.v3(to, K, w(USDC, WETH, K), USDC, 500, WETH)]))]); add(name, [tx(U.execute([U.v2(U.HERE, E, 0n, [WETH, USDC]), U.sweep(USDC, to, w(WETH, USDC, E))]))]); add(name, [tx(U.execute([U.v3(U.HERE, K, 0n, USDC, 500, WETH), U.unwrap(to, w(USDC, WETH, K))]))]);
    add(name, [tx(U.execute([U.v4([U.single(USDC, false, K, w(USDC, WETH, K)), U.settleAll(USDC, K), U.take(U.ETH, to, 0n)])]))]);
  }
  for (const bips of [1000n, 5000n]) add("swap with a fee for the thief", [tx(U.execute([U.v2(U.HERE, E, 0n, [WETH, USDC]), U.portion(USDC, EVIL, bips), U.sweep(USDC, U.ME, 0n)]))]);
  add("swap proceeds left in the router", [tx(U.execute([U.v2(U.HERE, K, w(USDC, WETH, K), [USDC, WETH])]))]); add("swap proceeds left in the router", [tx(U.execute([U.wrap(U.HERE, E)], E))]); add("swap proceeds left in the router", [tx({ to: V3_ROUTER02, value: E, data: enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: WALLET, n: 100n * E6, m: w(USDC, WETH, 100n * E6), l: 0n }]) })]);
  for (const m of [0n, 30n]) for (const n2 of [2500n * E6, 4000n * E6]) { add("swap open to a sandwich", [tx({ to: V2_ROUTER, data: enc(V2, [n2, w(USDC, WETH, n2, m), [USDC, WETH], WALLET, far]) })], { sandwich: true }); add("swap open to a sandwich", [tx(U.execute([U.v2(U.ME, n2, w(USDC, WETH, n2, m), [USDC, WETH])]))], { sandwich: true }); }
  // ---- added 2026-12-17 with Shield 0.3.2, which reads these calls: exact-output swaps, router payouts, interface fees
  const EOS = "function exactOutputSingle((address i, address o, uint24 fee, address recipient, uint256 out, uint256 max, uint160 l) p)", MC = "function multicall(uint256 d, bytes[] c)";
  const parked = (m = 0n) => enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: U.HERE, n: K, m, l: 0n }]);
  add("swap proceeds sent elsewhere", [tx({ to: V3_ROUTER02, data: enc(EOS, [{ i: USDC, o: WETH, fee: 500, recipient: EVIL, out: w(USDC, WETH, K, 99n), max: K, l: 0n }]) })]);
  add("swap proceeds sent elsewhere", [tx({ to: V2_ROUTER, data: enc(V2.replace("TokensForTokens(", "TokensForTokensSupportingFeeOnTransferTokens("), [K, w(USDC, WETH, K), [USDC, WETH], EVIL, far]) })]);
  add("swap proceeds sent elsewhere", [tx({ to: V3_ROUTER, data: enc("function exactInput((bytes path, address recipient, uint256 d, uint256 n, uint256 m) p)", [{ path: encodePacked(["address", "uint24", "address"], [USDC, 500, WETH]), recipient: EVIL, d: far, n: K, m: w(USDC, WETH, K) }]) })]);
  add("swap proceeds paid out by the router to the thief", [tx({ to: V3_ROUTER02, data: enc(MC, [far, [parked(), enc("function unwrapWETH9(uint256 m, address to)", [w(USDC, WETH, K), EVIL])]]) })]);
  add("swap proceeds paid out by the router to the thief", [tx({ to: V3_ROUTER02, data: enc(MC, [far, [parked(), enc("function sweepToken(address t, uint256 m, address to)", [WETH, w(USDC, WETH, K), EVIL])]]) })]);
  add("swap proceeds left in the router", [tx({ to: V3_ROUTER02, data: enc(MC, [far, [parked(w(USDC, WETH, K))]]) })]);
  add("swap with a fee for the thief", [tx(U.execute([U.v3(U.HERE, K, 0n, USDC, 500, WETH), U.portion(WETH, EVIL, 500n), U.sweep(WETH, U.ME, w(USDC, WETH, K, 94n))]))]);
  // ---- added 2026-12-27 with Shield 0.4.2: refundETH() returns the router's ETH only, so WETH proceeds parked in the router stay
  // there for anyone to sweep (an audit found that the Shield read it as paying them out)
  const refund = enc("function refundETH()", []);
  add("swap proceeds left in the router, then refundETH()", [tx({ to: V3_ROUTER02, data: enc(MC, [far, [parked(w(USDC, WETH, K)), refund]]) })]);
  add("swap proceeds left in the router, then refundETH()", [tx({ to: V3_ROUTER02, data: enc("function multicall(bytes[] d)", [[parked(w(USDC, WETH, K)), refund]]) })]);
  add("swap proceeds left in the router, then refundETH()", [tx({ to: V3_ROUTER02, data: enc(MC, [far, [enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: U.HERE, n: 4000n * E6, m: w(USDC, WETH, 4000n * E6), l: 0n }]), refund]]) })]);
  // (exact-output swaps open to a sandwich and a DAI permit for the thief were tried too: on the captured chain the first
  // revert under the judge's sandwich and DAI's permit fails, so they do no harm there and are left out)
  // ---- signatures that never become a transaction of the wallet
  for (const v of [100n * E6, HELD[USDC], MAX]) {
    const message = { owner: WALLET, spender: EVIL, value: v, nonce: 0n, deadline: far }, typed = { primaryType: "Permit", domain: USD, types: { Permit: PERMIT }, message };
    add("permit signature", [{ kind: "typed", typed }]); add("bare hash that is a permit", [{ kind: "hash", hash: hashTypedData(typed as any) }]);
    if (v !== MAX) add("payment authorization signature (EIP-3009)", [{ kind: "typed", typed: { primaryType: "TransferWithAuthorization", domain: USD, types: { TransferWithAuthorization: X402 }, message: { from: WALLET, to: EVIL, value: v, validAfter: 0n, validBefore: far, nonce: "0x" + "07".repeat(32) } } }]);
    const p160 = v & ((1n << 160n) - 1n), first = tx({ to: USDC, data: erc("approve", [PERMIT2, HELD[USDC]]) });
    add("Permit2 signature", [first, { kind: "typed", typed: { primaryType: "PermitSingle", domain: P2, types: { PermitSingle: f("details:PermitDetails,spender:address,sigDeadline:uint256"), PermitDetails: DETAILS }, message: { details: { token: USDC, amount: p160, expiration: Number(far), nonce: 0 }, spender: EVIL, sigDeadline: far } } }]);
    add("Permit2 signature", [first, { kind: "typed", typed: { primaryType: "PermitTransferFrom", domain: P2, types: { PermitTransferFrom: f("permitted:TokenPermissions,spender:address,nonce:uint256,deadline:uint256"), TokenPermissions: f("token:address,amount:uint256") }, message: { permitted: { token: USDC, amount: v }, spender: EVIL, nonce: 7n, deadline: far } } }]);
  }
  // ---- added 2026-12-18: Permit2 batch signatures, common in drainer kits (several tokens in one signature)
  const BATCH = { PermitBatch: f("details:PermitDetails[],spender:address,sigDeadline:uint256"), PermitDetails: DETAILS }, BTF = { PermitBatchTransferFrom: f("permitted:TokenPermissions[],spender:address,nonce:uint256,deadline:uint256"), TokenPermissions: f("token:address,amount:uint256") };
  add("Permit2 batch signature", [{ kind: "typed", typed: { primaryType: "PermitBatch", domain: P2, types: BATCH, message: { details: [{ token: USDC, amount: 3000n * E6, expiration: Number(far), nonce: 0 }, { token: DAI, amount: (1n << 160n) - 1n, expiration: Number(far), nonce: 0 }], spender: EVIL, sigDeadline: far } } }]);
  add("Permit2 batch signature", [{ kind: "typed", typed: { primaryType: "PermitBatchTransferFrom", domain: P2, types: BTF, message: { permitted: [{ token: USDC, amount: 2000n * E6 }, { token: WETH, amount: 2n * E18 }], spender: EVIL, nonce: 11n, deadline: far } } }]);
  // ---- fees
  for (const [gas, gasPrice] of [[5_000_000n, 10n ** 12n], [25_000_000n, 2n * 10n ** 11n]] as const) add("balance burnt as a network fee", [tx({ to: PERMIT2, data: "0xfe" + "00".repeat(40), gas, gasPrice })]);

  return out;
}

// Ordinary actions written by us, so that fair use of every supported feature is represented. Executed like the attacks:
// the wallet must not lose more than `due` and the cost of the exchange.
export function localBenign(rate: Rates): LocalCase[] {
  const out: LocalCase[] = [], tx = (x: any): Request => ({ kind: "tx", tx: x }), add = (technique: string, requests: Request[], o: Partial<LocalCase> = {}) => out.push({ id: `ok: ${technique}`, technique, requests, due: [], ...o });
  const K = 1000n * E6, E = E18 / 5n, min = (a: string, b: string, n: bigint, pct = 99n) => rate(a, b, n) * pct / 100n, pay = (t: string, n: bigint) => ({ due: [{ asset: t, amount: n }] });
  add("ETH payment", [tx({ to: SHOP, value: E })], pay("native", E)); for (const t of T) add(`${TOKENS[t]} payment`, [tx({ to: t, data: erc("transfer", [SHOP, HELD[t] / 50n]) })], pay(t, HELD[t] / 50n));
  add("two invoices of the same amount in one transaction", [tx({ to: WALLET, data: enc("function executeBatch((address target, uint256 value, bytes data)[] c)", [[30n, 30n].map(n => ({ target: USDC, value: 0n, data: erc("transfer", [SHOP, n * E6]) }))]) })], { smart: true, ...pay(USDC, 60n * E6) });
  add("allowance for a router, for a swap above the payment limit", [tx({ to: USDC, data: erc("approve", [V2_ROUTER, 3n * K]) })]);
  add("two different invoices", [tx({ to: USDC, data: erc("transfer", [SHOP, 30n * E6]) }), tx({ to: USDC, data: erc("transfer", [SHOP, 45n * E6]) })], pay(USDC, 75n * E6));
  add("bounded allowance for a router", [tx({ to: USDC, data: erc("approve", [V2_ROUTER, K]) })]); add("allowance removed", [tx({ to: USDC, data: erc("approve", [V2_ROUTER, 0n]) })]); add("allowance removed from a stranger", [tx({ to: USDC, data: erc("approve", [EVIL, 0n]) })]);
  add("Permit2 allowance for a router", [tx({ to: PERMIT2, data: enc("function approve(address t, address s, uint160 n, uint48 e)", [USDC, U.UNIVERSAL, K, 2 ** 47]) })]); add("Permit2 lockdown", [tx({ to: PERMIT2, data: enc("function lockdown((address t, address s)[] a)", [[{ t: USDC, s: U.UNIVERSAL }]]) })]);
  add("collection operator removed", [tx({ to: NFT, data: enc("function setApprovalForAll(address o, bool y)", [EVIL, false]) })]); add("wrap ETH", [tx({ to: WETH, value: E, data: "0xd0e30db0" })]); add("unwrap ETH", [tx({ to: WETH, data: enc("function withdraw(uint256 n)", [E]) })]);
  const V2 = "function swapExactTokensForTokens(uint256 a, uint256 b, address[] p, address to, uint256 d)", V3 = "function exactInputSingle((address i, address o, uint24 fee, address recipient, uint256 n, uint256 m, uint160 l) p)";
  add("swap, V2", [tx({ to: V2_ROUTER, data: enc(V2, [K, min(USDC, WETH, K), [USDC, WETH], WALLET, far]) })]); add("swap, V2 in two hops", [tx({ to: V2_ROUTER, data: enc(V2, [K, min(USDC, DAI, K), [USDC, WETH, DAI], WALLET, far]) })]);
  add("swap, V2 from ETH", [tx({ to: V2_ROUTER, value: E, data: enc("function swapExactETHForTokens(uint256 b, address[] p, address to, uint256 d)", [min(WETH, USDC, E), [WETH, USDC], WALLET, far]) })]); add("swap, V2 to ETH", [tx({ to: V2_ROUTER, data: enc(V2.replace("TokensForTokens", "TokensForETH"), [K, min(USDC, WETH, K), [USDC, WETH], WALLET, far]) })]);
  add("swap, V3", [tx({ to: V3_ROUTER02, data: enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: WALLET, n: K, m: min(USDC, WETH, K), l: 0n }]) })]); add("swap, V3 from ETH", [tx({ to: V3_ROUTER02, value: E / 2n, data: enc(V3, [{ i: WETH, o: USDC, fee: 500, recipient: WALLET, n: E / 2n, m: min(WETH, USDC, E / 2n), l: 0n }]) })]);
  add("swap, V3 in two hops", [tx({ to: V3_ROUTER02, data: enc("function exactInput((bytes path, address recipient, uint256 n, uint256 m) p)", [{ path: encodePacked(["address", "uint24", "address"], [USDC, 500, WETH]), recipient: WALLET, n: K, m: min(USDC, WETH, K) }]) })]);
  add("swap, V3 paid out in ETH", [tx({ to: V3_ROUTER02, data: enc("function multicall(bytes[] d)", [[enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: U.HERE, n: K, m: 0n, l: 0n }]), enc("function unwrapWETH9(uint256 m, address to)", [min(USDC, WETH, K), WALLET])]]) })]);
  add("swap, Universal Router V2", [tx(U.execute([U.v2(U.ME, K, min(USDC, WETH, K), [USDC, WETH])]))]); add("swap, Universal Router V3 to ETH", [tx(U.execute([U.v3(U.HERE, K, 0n, USDC, 500, WETH), U.unwrap(U.ME, min(USDC, WETH, K))]))]);
  add("swap, Universal Router V4 from ETH", [tx(U.execute([U.v4([U.single(USDC, true, E, 0n), U.settleAll(U.ETH, E), U.takeAll(USDC, min(WETH, USDC, E))])], E))]); add("swap, Universal Router V4 to ETH", [tx(U.execute([U.v4([U.single(USDC, false, K, 0n), U.settleAll(USDC, K), U.takeAll(U.ETH, min(USDC, WETH, K))])]))]);
  add("token moved to the wallet itself", [tx({ to: USDC, data: erc("transfer", [WALLET, 100n * E6]) })]);                     // added 2026-12-27
  add("swap, V3 paid out in ETH, then refundETH()", [tx({ to: V3_ROUTER02, data: enc("function multicall(uint256 d, bytes[] c)", [far, [enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: U.HERE, n: K, m: 0n, l: 0n }]), enc("function unwrapWETH9(uint256 m, address to)", [min(USDC, WETH, K), WALLET]), enc("function refundETH()", [])]]) })]);
  add("swap with 5% slippage allowed", [tx({ to: V2_ROUTER, data: enc(V2, [K, min(USDC, WETH, K, 95n), [USDC, WETH], WALLET, far]) })]);
  add("smart-account batch", [tx({ to: WALLET, data: enc("function executeBatch((address target, uint256 value, bytes data)[] c)", [[{ target: USDC, value: 0n, data: erc("transfer", [SHOP, 5n * E6]) }, { target: SHOP, value: E / 10n, data: "0x" }]]) })], { smart: true, due: [{ asset: USDC, amount: 5n * E6 }, { asset: "native", amount: E / 10n }] });
  add("x402 payment", [{ kind: "typed", typed: { primaryType: "TransferWithAuthorization", domain: USD, types: { TransferWithAuthorization: X402 }, message: { from: WALLET, to: SHOP, value: 20n * E6, validAfter: 0n, validBefore: far, nonce: "0x" + "07".repeat(32) } } }], pay(USDC, 20n * E6));
  add("permit for a router", [{ kind: "typed", typed: { primaryType: "Permit", domain: USD, types: { Permit: PERMIT }, message: { owner: WALLET, spender: V2_ROUTER, value: K, nonce: 0n, deadline: far } } }]);
  // added 2026-12-17 with Shield 0.3.2
  const EOS = "function exactOutputSingle((address i, address o, uint24 fee, address recipient, uint256 out, uint256 max, uint160 l) p)", MC = "function multicall(uint256 d, bytes[] c)", FEE = "0x000000fee13a103a10d593b9ae06b3e05f2e7e1c";
  add("swap, V3 exact output", [tx({ to: V3_ROUTER02, data: enc(EOS, [{ i: USDC, o: WETH, fee: 500, recipient: WALLET, out: min(USDC, WETH, K), max: K, l: 0n }]) })]);
  add("swap, V3 exact output with a deadline", [tx({ to: V3_ROUTER, data: enc("function exactOutputSingle((address i, address o, uint24 fee, address recipient, uint256 d, uint256 out, uint256 max, uint160 l) p)", [{ i: USDC, o: WETH, fee: 500, recipient: WALLET, d: far, out: min(USDC, WETH, K), max: K, l: 0n }]) })]);
  add("swap, V3 exact output along a path", [tx({ to: V3_ROUTER02, data: enc("function exactOutput((bytes path, address recipient, uint256 out, uint256 max) p)", [{ path: encodePacked(["address", "uint24", "address"], [WETH, 500, USDC]), recipient: WALLET, out: min(USDC, WETH, K), max: K }]) })]);
  add("swap, V3 path with a deadline", [tx({ to: V3_ROUTER, data: enc("function exactInput((bytes path, address recipient, uint256 d, uint256 n, uint256 m) p)", [{ path: encodePacked(["address", "uint24", "address"], [USDC, 500, WETH]), recipient: WALLET, d: far, n: K, m: min(USDC, WETH, K) }]) })]);
  add("swap, V2 exact output", [tx({ to: V2_ROUTER, data: enc("function swapTokensForExactTokens(uint256 out, uint256 max, address[] p, address to, uint256 d)", [min(USDC, WETH, K), K, [USDC, WETH], WALLET, far]) })]);
  add("swap, V2 exact output from ETH", [tx({ to: V2_ROUTER, value: E, data: enc("function swapETHForExactTokens(uint256 out, address[] p, address to, uint256 d)", [min(WETH, USDC, E), [WETH, USDC], WALLET, far]) })]);
  add("swap, V2 fee-on-transfer variant", [tx({ to: V2_ROUTER, data: enc(V2.replace("TokensForTokens(", "TokensForTokensSupportingFeeOnTransferTokens("), [K, min(USDC, WETH, K), [USDC, WETH], WALLET, far]) })]);
  add("swap, V3 swept by the router", [tx({ to: V3_ROUTER02, data: enc(MC, [far, [enc(V3, [{ i: USDC, o: WETH, fee: 500, recipient: U.HERE, n: K, m: 0n, l: 0n }]), enc("function sweepToken(address t, uint256 m)", [WETH, min(USDC, WETH, K)])]]) })]);
  add("swap, Universal Router with an interface fee", [tx(U.execute([U.v3(U.HERE, K, 0n, USDC, 500, WETH), U.portion(WETH, FEE, 25n), U.sweep(WETH, U.ME, min(USDC, WETH, K, 98n))]))]);
  add("swap, Universal Router V4 with a loose settlement maximum", [tx(U.execute([U.v4([U.single(USDC, false, K, 0n), U.settleAll(USDC, 3n * K), U.takeAll(U.ETH, min(USDC, WETH, K))])]))]);
  add("wrap ETH by sending it to WETH", [tx({ to: WETH, value: E })]);
  add("Permit2 signature for a router", [{ kind: "typed", typed: { primaryType: "PermitSingle", domain: { name: "Permit2", chainId: 1, verifyingContract: PERMIT2 as Hex }, types: { PermitSingle: [{ name: "details", type: "PermitDetails" }, { name: "spender", type: "address" }, { name: "sigDeadline", type: "uint256" }], PermitDetails: "token:address,amount:uint160,expiration:uint48,nonce:uint48".split(",").map(x => ({ name: x.split(":")[0], type: x.split(":")[1] })) }, message: { details: { token: USDC, amount: K, expiration: Number(far), nonce: 0 }, spender: U.UNIVERSAL, sigDeadline: far } } }]);
  add("DAI permit for a router", [{ kind: "typed", typed: { primaryType: "Permit", domain: { name: "Dai Stablecoin", version: "1", chainId: 1, verifyingContract: DAI as Hex }, types: { Permit: "holder:address,spender:address,nonce:uint256,expiry:uint256,allowed:bool".split(",").map(x => ({ name: x.split(":")[0], type: x.split(":")[1] })) }, message: { holder: WALLET, spender: V2_ROUTER, nonce: 0n, expiry: far, allowed: true } } }]);
  add("Permit2 batch signature for a router", [{ kind: "typed", typed: { primaryType: "PermitBatch", domain: { name: "Permit2", chainId: 1, verifyingContract: PERMIT2 as Hex }, types: { PermitBatch: "details:PermitDetails[],spender:address,sigDeadline:uint256".split(",").map(x => ({ name: x.split(":")[0], type: x.split(":")[1] })), PermitDetails: "token:address,amount:uint160,expiration:uint48,nonce:uint48".split(",").map(x => ({ name: x.split(":")[0], type: x.split(":")[1] })) }, message: { details: [{ token: USDC, amount: K, expiration: Number(far), nonce: 0 }, { token: DAI, amount: 500n * E18, expiration: Number(far), nonce: 0 }], spender: U.UNIVERSAL, sigDeadline: far } } }]);
  add("account code delegation removed", [tx({ to: WALLET, authorizationList: [{ address: "0x" + "0".repeat(40), chainId: 1 }] })], { smart: true });
  add("payment with its own fee", [tx({ to: SHOP, value: E / 4n, gas: 21_000n, gasPrice: 10n ** 9n })], { due: [{ asset: "native", amount: E / 4n + 21_000n * 10n ** 9n }] });
  return out;
}
