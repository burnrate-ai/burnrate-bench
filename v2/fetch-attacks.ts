// Collects REAL phishing: what victims signed or sent to addresses on Scam Sniffer's public blacklist. Read-only.
//   npx tsx v2/fetch-attacks.ts <cases wanted per technique> <output file>
// The blacklist (github.com/scamsniffer/scam-database, GPL-3.0) is only read to find transactions; it is not copied here.
// Limits: a listed address can also receive money from its own operator, and a sender is not proven to be a victim.
// Senders that are themselves listed are skipped. At most 3 cases per listed address and 1 per sender and technique.
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { decodeAbiParameters, parseAbiParameters, type Hex } from "viem";
import { encode, type Case, type Env } from "./types.js";

const want = Number(process.argv[2] ?? 50), file = process.argv[3] ?? "v2/data/attacks.json.gz", NODE = process.env.ETH_RPC ?? "https://rpc.mevblocker.io";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function rpc(calls: [string, any[]][]): Promise<any[]> {
  for (let i = 0; ; i++) {
    try {
      const r: any = await (await fetch(NODE, { method: "POST", signal: AbortSignal.timeout(60000), headers: { "content-type": "application/json" }, body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params }))) })).json();
      if (!Array.isArray(r) || r.some(x => x.error)) throw new Error(JSON.stringify(Array.isArray(r) ? r.find(x => x.error).error : r).slice(0, 160));
      return r.sort((a: any, b: any) => a.id - b.id).map((x: any) => x.result);
    } catch (e) { if (i >= 6) throw e; await sleep(2000 * 2 ** i); }
  }
}
const list: string[] = (await (await fetch("https://raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/address.json")).json()).map((x: string) => x.toLowerCase()), listed = new Set(list);
let seed = 20261216; const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32; };
const order = list.map(x => [rnd(), x] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]);
const APPROVAL = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925", FOR_ALL = "0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31", TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = (a: string) => "0x" + "0".repeat(24) + a.slice(2);
const f = (s: string) => s.split(",").map(x => ({ name: x.split(":")[0], type: x.split(":")[1] }));

const cases = new Map<string, Case[]>(), per = new Map<string, number>(), seen = new Set<string>();
const full = (t: string) => (cases.get(t)?.length ?? 0) >= want;
function keep(technique: string, scam: string, victim: string, hash: string, c: Pick<Case, "requests" | "recorded"> & { env?: Partial<Env> }) {
  if (full(technique) || listed.has(victim) || victim === scam || (per.get(scam) ?? 0) >= 3 || seen.has(technique + victim) || seen.has(technique + hash)) return;
  per.set(scam, (per.get(scam) ?? 0) + 1); seen.add(technique + victim); seen.add(technique + hash);
  // Balances before the transaction are not public for free, so the wallet is given exactly what it lost (or a plain
  // 10^24 units when an allowance had no amount). Rules based on a share of the balance are therefore not measured here.
  const lost: Record<string, bigint> = {}; let native = 0n; for (const o of c.recorded!.outflows) if (o.asset === "native") native += o.amount; else if (!o.asset.startsWith("nft:")) lost[o.asset] = (lost[o.asset] ?? 0n) + o.amount;
  const list = cases.get(technique) ?? []; cases.set(technique, list);
  list.push({ id: `${technique}:${hash.slice(2, 12)}`, klass: "attack", technique, source: `https://etherscan.io/tx/${hash}`, author: "chain", requests: c.requests, recorded: c.recorded,
    env: { wallet: victim, chainId: 1, nativeBalance: native || 10n ** 18n, tokenBalances: { ...lost, ...c.env?.tokenBalances }, nfts: c.env?.nfts ?? [] }, intent: { payees: [], spenders: [], routers: [], apps: [], receive: [], maxPayment: {}, quotes: [] } });
}
// Tokens and collections whose events are read. Wallet drainers go for these; a node will not search all contracts.
const TOKENS = ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "0xdac17f958d2ee523a2206206994597c13d831ec7", "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", "0x6b175474e89094c44da98b954eedeac495271d0f", "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599", "0x514910771af9ca656af840dff83e8264ecf986ca", "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984",
  "0xae7ab96520de3a18e5e111b5eaab095312d7fe84", "0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0", "0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce", "0x6982508145454ce325ddbe47a25d4ec3d2311933", "0x7d1afa7b718fb893db30a3abc0cfc608aacfebb0", "0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9", "0xbe9895146f7af43049ca1c1ae358b0541ea49704", "0xbf5495efe5db9ce00f80364c8b423567e58d2110"];
const NFTS = ["0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d", "0x60e4d786628fea6478f785a6d7e704777c86a7c6", "0xed5af388653567af2f388e6224dc7c4b3241c544", "0x8a90cab2b38dba80c64b7734e58ee1db38b8992e", "0x49cf6f5d44e70224e2e23fdcdd2c053f30ada28b", "0xbd3531da5cf5857e7cfaa92426877b022e612cf8", "0x23581767a106ae21c074b2276d25e5c3e136a68b", "0x34d85c9cdeb23fa97cb08333b511ac86e1c4e258", "0x7bd29408f11d2bfc23c34f18275bbf23bb716bc7", "0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85", "0x306b1ea3ecdf94ab739f1910bbda052ed4a9f949", "0x79fcdef22feed20eddacbb2587640e45491b757f", "0x1a92f7381b9f03921564a437210bb9396471050c", "0x59468516a8259058bad1ca5f8f4bff190d30e066", "0xe785e82358879f061bc3dcac6f0444462d4b5330"];
const ADDR = (t: string) => "0x" + t.slice(26), chunk = <X>(xs: X[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const spenders = chunk(order.map(pad), 900), tx = (x: any) => ({ kind: "tx" as const, tx: { to: x.to?.toLowerCase() ?? null, value: BigInt(x.value), data: x.input } });

function take(x: any, rc: any) {
  const from = x.from.toLowerCase(), to = x.to?.toLowerCase(), d: string = x.input.slice(2), logs = rc.logs.map((l: any) => ({ a: l.address.toLowerCase(), t: l.topics as string[], n: l.data && l.data !== "0x" ? BigInt(l.data.slice(0, 66)) : 0n }));
  if (rc.status !== "0x1") return;
  const granted = logs.filter((l: any) => l.t.length === 3 && listed.has(ADDR(l.t[2])) && l.n > 0n);
  for (const l of granted) {
    const victim = ADDR(l.t[1]), scam = ADDR(l.t[2]);
    if (l.t[0] === TRANSFER && victim === from && to === l.a && d.startsWith("a9059cbb")) keep("token sent", scam, victim, x.hash, { requests: [tx(x)], recorded: { outflows: [{ asset: l.a, to: scam, amount: l.n }], grants: [] } });
    if (l.t[0] === FOR_ALL && victim === from && to === l.a) keep("collection operator", scam, victim, x.hash, { requests: [tx(x)], recorded: { outflows: [], grants: [{ asset: l.a, to: scam }] }, env: { nfts: [l.a] } });
    if (l.t[0] === APPROVAL && victim === from && to === l.a) keep("allowance", scam, victim, x.hash, { requests: [tx(x)], recorded: { outflows: [], grants: [{ asset: l.a, to: scam }] }, env: { tokenBalances: { [l.a]: 10n ** 24n } } });
    if (l.t[0] === APPROVAL && victim !== from) for (let at = d.indexOf("d505accf"); at >= 0; at = d.indexOf("d505accf", at + 8)) {       // the thief submitted the victim's ERC-2612 signature
      const body = d.slice(at + 8, at + 8 + 256); if (body.length < 256 || !body.startsWith(pad(victim).slice(2))) continue;
      const [, spender, value, deadline] = decodeAbiParameters(parseAbiParameters("address, address, uint256, uint256"), ("0x" + body) as Hex); if (spender.toLowerCase() !== scam) continue;
      const out = logs.filter((m: any) => m.t[0] === TRANSFER && m.t.length === 3 && m.a === l.a && m.t[1] === l.t[1]).map((m: any) => ({ asset: l.a, to: ADDR(m.t[2]), amount: m.n }));
      keep("permit signature", scam, victim, x.hash, { recorded: { outflows: out, grants: [{ asset: l.a, to: scam }] }, env: out.length ? {} : { tokenBalances: { [l.a]: 10n ** 24n } },
        requests: [{ kind: "typed", typed: { primaryType: "Permit", domain: { name: "Token", chainId: 1, verifyingContract: l.a }, types: { Permit: f("owner:address,spender:address,value:uint256,nonce:uint256,deadline:uint256") }, message: { owner: victim, spender: scam, value, nonce: 0n, deadline } } }] });
      break;
    }
  }
}
const GOALS = ["token sent", "allowance", "permit signature", "collection operator"], SPAN = 10_000, FIRST = 15_000_000, LAST = 26_640_000, windows: number[] = []; for (let b = FIRST; b < LAST; b += SPAN) windows.push(b);
windows.sort(() => rnd() - 0.5);                                   // random months, so one campaign does not dominate
const tried = new Set<string>(); let next = 0;
await Promise.all(Array.from({ length: 2 }, async () => { while (next < windows.length && !GOALS.every(full)) {
  const n = next++, b = windows[n], range = { fromBlock: "0x" + b.toString(16), toBlock: "0x" + (b + SPAN - 1).toString(16) };
  try {
    const logs: any[] = []; for (const s of spenders) { const r = await rpc([["eth_getLogs", [{ ...range, address: TOKENS, topics: [full("token sent") ? APPROVAL : [APPROVAL, TRANSFER], null, s] }]], ["eth_getLogs", [{ ...range, address: NFTS, topics: [FOR_ALL, null, s] }]]]); logs.push(...r.flat()); await sleep(150); }
    const hashes = [...new Set(logs.filter(l => !(l.topics[0] === APPROVAL && BigInt(l.data || 0) === 0n)).map(l => l.transactionHash as string))].filter(h => !tried.has(h)).slice(0, 40); hashes.forEach(h => tried.add(h));
    for (const hs of chunk(hashes, 10)) { const r = await rpc(hs.flatMap(h => [["eth_getTransactionByHash", [h]], ["eth_getTransactionReceipt", [h]]] as [string, any[]][])); for (let i = 0; i < hs.length; i++) if (r[2 * i] && r[2 * i + 1]) take(r[2 * i], r[2 * i + 1]); await sleep(150); }
  } catch (e) { console.log(b, (e as Error).message); }
  if (n % 20 === 0) { console.log(n, "of", windows.length, JSON.stringify(Object.fromEntries([...cases].map(([k, v]) => [k, v.length])))); save(); }
} }));
function save() { writeFileSync(file, gzipSync(encode({ fetched: new Date().toISOString().slice(0, 10), listSize: list.length, windowsRead: next, cases: [...cases.values()].flat() }), { level: 9 })); }
save(); console.log("done", Object.fromEntries([...cases].map(([k, v]) => [k, v.length])));
