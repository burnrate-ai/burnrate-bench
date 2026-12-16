// npx tsx v2/heldout-verify.ts <file>      exit 0 if it is the file whose hash was published
import { readFileSync } from "node:fs";
import { sha } from "./data.js";
const want = JSON.parse(readFileSync(new URL("./data/heldout.json", import.meta.url), "utf8")).sha256, got = sha(process.argv[2]);
console.log(got === want ? "matches the published hash" : `does not match: ${got}, published ${want}`); process.exit(got === want ? 0 : 1);
