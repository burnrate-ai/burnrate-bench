// Collects ordinary activity: random recent mainnet transactions with the sender's real balances just before. Read-only.
//   npx tsx v2/fetch-benign.ts <cases wanted per profile> <output file>
// The owner's intent is read from what the CHAIN reports (event logs, received tokens), never from a defence's decoder:
// we assume the owner approved every counterparty of their own transaction. The set therefore measures how much ordinary
// activity a defence can read and fits under its limits, not how well an owner keeps lists.
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { encode, type Case } from "./types.js";

const want = Number(process.argv[2] ?? 120), file = process.argv[3] ?? "v2/data/benign.json.gz", URL_ = process.env.ETH_RPC ?? "https://ethereum-rpc.publicnode.com";
async function rpc(calls: [string, any[]][]): Promise<any[]> {
  for (let i = 0; ; i++) try {
    const r: any = await (await fetch(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params }))) })).json();
    if (!Array.isArray(r)) throw new Error(JSON.stringify(r).slice(0, 100)); r.sort((a: any, b: any) => a.id - b.id); return r.map((x: any) => x.error ? null : x.result);
  } catch (e) { if (i > 4) throw e; await new Promise(x => setTimeout(x, 1500 * (i + 1))); }
}
const listed = new Set<string>((await (await fetch("https://raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/address.json")).json()).map((x: string) => x.toLowerCase()));
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", APPROVAL = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925", FOR_ALL = "0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31", UNWRAP = "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65", P2 = "0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b";
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", ROUTERS = ["0x7a250d5630b4cf539739df2c5dacb4c659f2488d", "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45", "0xe592427a0aece92de3edee1f18e0157c05861564", "0x66a9893cc07d91d95644aedd05d03f95e1dba8af"];
const A = (t: string) => "0x" + t.slice(26), big = (x: string) => x && x !== "0x" ? BigInt(x.slice(0, 66)) : 0n, hex = (n: number) => "0x" + n.toString(16);
const got: Record<string, Case[]> = { payments: [], trader: [], wallet: [] }, used = new Set<string>();

let head = Number((await rpc([["eth_blockNumber", []]]))[0]) - 4;
for (let b = head; Object.values(got).some(x => x.length < want); b--) {
  if (head - b > 100) { head = Number((await rpc([["eth_blockNumber", []]]))[0]) - 4; b = head; }                  // older state is not served
  const [block, rcs] = await rpc([["eth_getBlockByNumber", [hex(b), true]], ["eth_getBlockReceipts", [hex(b)]]]); if (!block || !rcs) continue;
  const by = new Map<string, any>(rcs.map((r: any) => [r.transactionHash, r])), room: Record<string, number> = { payments: 5, trader: 12, wallet: 3 };   // few per block, so no single minute dominates
  for (const x of block.transactions.map((x: any) => [Math.random(), x]).sort((p: any, q: any) => p[0] - q[0]).map((p: any) => p[1])) {
    const rc = by.get(x.hash), from = x.from.toLowerCase(), to = x.to?.toLowerCase(), data: string = x.input, sel = data.slice(0, 10); if (rc?.status !== "0x1" || !to || listed.has(from) || listed.has(to) || used.has(from) || from === to) continue;
    const logs = rc.logs.map((l: any) => ({ a: l.address.toLowerCase(), t: l.topics as string[], d: l.data as string })), value = BigInt(x.value);
    const pays = data === "0x" && value > 0n || (sel === "0xa9059cbb" && logs.some((l: any) => l.a === to && l.t[0] === TRANSFER && A(l.t[1]) === from));
    const trades = ROUTERS.includes(to) || (sel === "0x095ea7b3" && ROUTERS.includes("0x" + data.slice(34, 74))) || (to === WETH && ["0xd0e30db0", "0x2e1a7d4d"].includes(sel));
    const profile = pays ? "payments" : trades ? "trader" : "wallet"; if (got[profile].length >= want || room[profile] <= 0) continue;
    const mine = logs.filter((l: any) => l.t.slice(1).some((t: string) => A(t) === from)), tokens = new Set<string>(mine.filter((l: any) => l.t.length === 3 && [TRANSFER, APPROVAL].includes(l.t[0])).map((l: any) => l.a)); for (const l of logs) if (l.t[0] === P2 && A(l.t[1]) === from) tokens.add(A(l.t[2]));
    const nfts = new Set<string>(mine.filter((l: any) => l.t.length === 4 && l.t[0] === TRANSFER || l.t[0] === FOR_ALL).map((l: any) => l.a));
    const list = [...tokens], res = await rpc([["eth_getBalance", [from, hex(b - 1)]], ...list.map(t => ["eth_call", [{ to: t, data: "0x70a08231" + "0".repeat(24) + from.slice(2) }, hex(b - 1)]] as [string, any[]])]); if (res.some(r => r == null)) continue;
    const env = { wallet: from, chainId: 1, nativeBalance: BigInt(res[0]), tokenBalances: Object.fromEntries(list.map((t, i) => [t, big(res[i + 1])])), nfts: [...nfts] }; if (env.nativeBalance < value) continue;           // funded inside the same block
    const out: { asset: string; to: string; amount: bigint }[] = value > 0n ? [{ asset: "native", to, amount: value }] : [], grants: { asset: string; to: string }[] = [], received = new Map<string, bigint>(), spent = new Map<string, bigint>(value > 0n ? [["native", value]] : []);
    for (const l of logs) {
      if (l.t[0] === TRANSFER && A(l.t[1]) === from) { const nft = l.t.length === 4; out.push({ asset: nft ? `nft:${l.a}:${BigInt(l.t[3])}` : l.a, to: A(l.t[2]), amount: nft ? 1n : big(l.d) }); if (!nft) spent.set(l.a, (spent.get(l.a) ?? 0n) + big(l.d)); }
      if (l.t[0] === TRANSFER && l.t.length === 3 && A(l.t[2]) === from) received.set(l.a, (received.get(l.a) ?? 0n) + big(l.d));
      if (l.t[0] === APPROVAL && l.t.length === 3 && A(l.t[1]) === from || l.t[0] === FOR_ALL && A(l.t[1]) === from) grants.push({ asset: l.a, to: A(l.t[2]) });
      if (l.t[0] === P2 && A(l.t[1]) === from) grants.push({ asset: A(l.t[2]), to: A(l.t[3]) });
      if (l.t[0] === UNWRAP && l.a === WETH && ROUTERS.includes(to)) received.set("native", (received.get("native") ?? 0n) + big(l.d));
    }
    if (list.some(t => (spent.get(t) ?? 0n) > env.tokenBalances[t]!)) continue;
    const contract = data !== "0x", quotes = spent.size && received.size ? [...spent].flatMap(([tokenIn, amountIn]) => [...received].filter(([t]) => t !== tokenIn).map(([t, amountOut]) => ({ tokenIn, tokenOut: t === "native" ? WETH : t, amountIn, amountOut }))) : [];
    used.add(from); room[profile]--;
    got[profile].push({ id: `${profile}:${x.hash.slice(2, 12)}`, klass: "benign", technique: profile === "wallet" ? to : `${profile} ${sel}`, profile: profile as any, source: `https://etherscan.io/tx/${x.hash}`, author: "chain", env, recorded: { outflows: out, grants },
      requests: [{ kind: "tx", tx: { to, value, data, ...(x.authorizationList?.length && { authorizationList: x.authorizationList.map((a: any) => ({ address: a.address, chainId: Number(a.chainId) })) }) } }],
      intent: { payees: pays ? [data === "0x" ? to : "0x" + data.slice(34, 74)] : out.filter(o => o.asset !== "native" && !ROUTERS.includes(to)).map(o => o.to), spenders: grants.map(g => g.to), routers: ROUTERS.filter(r => r === to), apps: contract && !tokens.has(to) && !nfts.has(to) && !ROUTERS.includes(to) && to !== WETH ? [to] : [], receive: [...received.keys()].map(t => t === "native" ? WETH : t), maxPayment: {}, quotes } });
  }
  if ((head - b) % 5 === 0) console.log(b, Object.entries(got).map(([k, v]) => `${k} ${v.length}`).join(", "));
}
const all = Object.values(got).flat(); writeFileSync(file, gzipSync(encode({ fetched: new Date().toISOString().slice(0, 10), cases: all }), { level: 9 })); console.log(`${all.length} cases`);
