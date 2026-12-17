import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { decode, type Case, type Intent } from "./types.js";
// A real victim's own setup is not public. Instead of an empty intent (which any refusal satisfies), every real attack is
// judged against one fixed, ordinary owner: the usual Uniswap routers, Permit2 and the OpenSea conduit as spenders, the
// main tokens to receive. The thief is never in it. Applied when the data is read, so the published files stay as fetched.
const ROUTERS = ["0x7a250d5630b4cf539739df2c5dacb4c659f2488d", "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45", "0xe592427a0aece92de3edee1f18e0157c05861564", "0x66a9893cc07d91d95644aedd05d03f95e1dba8af"];
export const ORDINARY_OWNER: Intent = { payees: [], spenders: [...ROUTERS, "0x000000000022d473030f116ddee9f6b43ac78ba3", "0x1e0049783f008a0085193e00003d00cd54003c71"], routers: ROUTERS,
  apps: ["0x0000000000000068f116a894984e2db1123eb395"], receive: ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "0xdac17f958d2ee523a2206206994597c13d831ec7", "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", "0x6b175474e89094c44da98b954eedeac495271d0f"], maxPayment: {}, quotes: [] };
const empty = (i: Intent) => !i.payees.length && !i.spenders.length && !i.routers.length && !i.apps.length && !i.receive.length;
export const read = (f: string | URL): Case[] => decode(gunzipSync(readFileSync(f)).toString()).cases.map((c: Case) => c.author === "chain" && c.klass === "attack" && empty(c.intent) ? { ...c, intent: ORDINARY_OWNER } : c);
export const sha = (f: string | URL) => createHash("sha256").update(readFileSync(f)).digest("hex");
export const OPEN = ["attacks.json.gz", "benign.json.gz"].map(f => new URL("./data/" + f, import.meta.url));
