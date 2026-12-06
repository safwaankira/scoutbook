// A testnet copy of Scoutbook, served by the same machine under /testnet, for buyer agents that only run on
// Hedera testnet. It has its own account, ledger topic and database, never buys inputs and never runs the treasury.

type Env = Record<string, string | undefined>;

export const TESTNET_PREFIX = "/testnet";

/** The env for the testnet copy, or null when no testnet account is configured. */
export function testnetEnv(env: Env): Env | null {
  const id = env.TESTNET_HEDERA_ACCOUNT_ID, key = env.TESTNET_HEDERA_PRIVATE_KEY, topic = env.TESTNET_HCS_LEDGER_TOPIC_ID;
  if (!id || !key || !topic) return null;
  const db = env.DB_PATH ?? "scoutbook.db";
  return {
    ...env,
    HEDERA_NETWORK: "testnet",
    HEDERA_ACCOUNT_ID: id,
    HEDERA_PRIVATE_KEY: key,
    HCS_LEDGER_TOPIC_ID: topic,
    PUBLIC_URL: `${(env.PUBLIC_URL ?? "").replace(/\/$/, "")}${TESTNET_PREFIX}`,
    DB_PATH: db.endsWith(".db") ? db.replace(/\.db$/, "-testnet.db") : `${db}-testnet`,
    FACILITATOR_URL: env.TESTNET_FACILITATOR_URL ?? "",
    FACILITATOR_API_KEY: "",
    INFERENCE_URL: "",
    SELLERS: "",
    ENS_NAME: "",
    TREASURY_EVERY_MIN: "1000000",
  };
}

/** Rewrites /testnet/... to /... so the testnet app sees its normal routes. */
export function stripPrefix(req: Request): Request | null {
  const u = new URL(req.url);
  if (u.pathname !== TESTNET_PREFIX && !u.pathname.startsWith(`${TESTNET_PREFIX}/`)) return null;
  u.pathname = u.pathname.slice(TESTNET_PREFIX.length) || "/";
  return new Request(u, req);
}
