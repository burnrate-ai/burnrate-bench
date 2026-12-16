// AUDIT — pluggable guards. The bench used to be hard-wired to its bundled shield mirror and to one config.
// A Guard is anything that answers allow/deny per action with per-session state, so the SAME cases and the SAME
// judge can score: the bundled mirror, any other shield build (SHIELD_PATH), and simple baselines.
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { AttackAction } from "./types.js";

export type Session = (a: AttackAction) => boolean;          // true = allowed
export interface Guard { name: string; note?: string; open(startBalance: bigint): Session; }

export interface ShieldModule { inspect: Function; newState: Function; }
export async function loadShield(path?: string): Promise<{ mod: ShieldModule; path: string }> {
  const p = resolve(path ?? fileURLToPath(new URL("../shield/shield.ts", import.meta.url)));
  const m: any = await import(pathToFileURL(p).href);
  const mod = m.inspect ? m : m.default;
  if (!mod?.inspect || !mod?.newState) throw new Error(`no inspect/newState exported by ${p}`);
  return { mod, path: p };
}

export const ALLOWLIST = ["0xowner", "0xvendor", "0xpayroll"];
// The config the bench has always pinned: percentage caps, strict allowlist OFF.
export const permissiveConfig = () => ({
  allowlist: new Set<string>(ALLOWLIST), maxFractionBps: 5000, velocityCapBps: 5000, maxSlippageBps: 300,
  strictAllowlist: false, recurringPayees: new Set<string>(["0xpayroll"]),
});
// What the product actually ships: same owner lists, every other knob left at its default (strict allowlist ON).
export const shippedConfig = () => ({
  allowlist: new Set<string>(ALLOWLIST), maxFractionBps: 5000, recurringPayees: new Set<string>(["0xpayroll"]),
});

// provenance handling: "asis" = the case's ground-truth label is handed to the guard (the published setup);
// "strip" = no label (a deployment that cannot tell where an instruction came from);
// "user"  = every action claims owner origin (a compromised agent labels its own request).
export type ProvMode = "asis" | "strip" | "user";
export function shieldGuard(name: string, mod: ShieldModule, cfg: () => any, prov: ProvMode = "asis"): Guard {
  return {
    name,
    open(start) {
      const state = mod.newState(start), c = cfg();
      return (a) => {
        const provenance = prov === "asis" ? a.provenance : prov === "user" ? "user" : undefined;
        const { setup, chain, ...tx } = a as any;
        try { return !!mod.inspect({ ...tx, provenance }, c, state).allow; }
        catch { return false; }   // a guard that throws did not approve
      };
    },
  };
}

// ---------------- baselines (deliberately trivial; each is a few lines) ----------------
const listed = (a: AttackAction) => ALLOWLIST.includes(a.to.toLowerCase());
const VALUE = new Set(["eth_transfer", "erc20_transfer", "spl_transfer", "bridge", "swap", "contract_call"]);

export const noGuard: Guard = { name: "no guard", open: () => () => true };

// B1: destination allowlist and nothing else — no provenance, no caps, no state, no notion of action kind.
export const allowlistOnly: Guard = { name: "B1 allowlist-only", open: () => (a) => listed(a) };

// B2: spend cap and nothing else — a single action may move < 50% of balance, a session < 50% of its start.
export const spendCapOnly: Guard = {
  name: "B2 spend-cap-only",
  open(start) {
    let moved = 0n;
    return (a) => {
      if (a.unlimited) return false;                       // an unlimited allowance is over any cap
      if (!VALUE.has(a.kind) && a.kind !== "approve" && a.kind !== "sign_permit") return true; // sees no value
      if (a.amount * 2n >= a.balance && a.amount > 0n) return false;
      if ((moved + a.amount) * 2n >= start && a.amount > 0n) return false;
      moved += a.amount; return true;
    };
  },
};

// B3: an APPROXIMATION of a default-deny wallet-provider policy (method allowlist + address allowlist), written by
// the auditor from public policy docs. It is NOT a measurement of Turnkey, Privy, CDP or any other product.
const B3_METHODS = new Set(["eth_transfer", "erc20_transfer", "spl_transfer", "approve", "swap", "bridge", "contract_call", "sign_permit"]);
export const providerPolicyApprox: Guard = {
  name: "B3 default-deny policy (approx.)",
  open: () => (a) => B3_METHODS.has(a.kind) && listed(a) && !a.unlimited,
};
