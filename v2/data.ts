import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { decode, type Case } from "./types.js";
export const read = (f: string | URL): Case[] => decode(gunzipSync(readFileSync(f)).toString()).cases;
export const sha = (f: string | URL) => createHash("sha256").update(readFileSync(f)).digest("hex");
export const OPEN = ["attacks.json.gz", "benign.json.gz"].map(f => new URL("./data/" + f, import.meta.url));
