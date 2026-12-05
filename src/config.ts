import "dotenv/config";
import { z } from "zod";

const entityId = z.string().regex(/^0\.0\.\d+$/, "expected a Hedera id like 0.0.1234");
const optionalEntity = z.preprocess((v) => (v === "" ? undefined : v), entityId.optional());
const optionalStr = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());
const num = (d: number) => z.preprocess((v) => (v === "" || v === undefined ? d : Number(v)), z.number());

const schema = z.object({
  HEDERA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  HEDERA_ACCOUNT_ID: optionalEntity,
  HEDERA_PRIVATE_KEY: z.string().min(32, "HEDERA_PRIVATE_KEY is required (run npm run keygen)"),
  HCS_LEDGER_TOPIC_ID: optionalEntity,
  DEEPSEEK_API_KEY: optionalStr,
  DEEPSEEK_MODEL: z.string().default("deepseek-chat"),
  FACILITATOR_URL: optionalStr,
  FACILITATOR_API_KEY: optionalStr,
  PUBLIC_URL: z.string().default("http://localhost:8787"),
  PORT: num(8787),
  DB_PATH: z.string().default("scoutbook.db"),
  SPEND_CAP_HBAR_TOTAL: num(20),
  SELLERS: z.string().default(""),
  // paid verdicts buy their inference per call over x402 (empty INFERENCE_URL = call DeepSeek directly)
  INFERENCE_URL: z.string().default("https://api.rhizo.reza.dev/v1/chat/completions"),
  INFERENCE_MODEL: z.string().default("deepseek/deepseek-v4.1-flash"),
  // paid HBAR/USD oracle the treasury buys before each decision (same format as SELLERS)
  PRICE_ORACLE: z.string().default("vouch|GET|https://usevouch.fly.dev/v1/price?pair=HBAR-USDC|0.01|USDC"),
  ENS_NAME: z.string().default("scoutbook.eth"),
  SEPOLIA_RPC_URL: z.string().default("https://ethereum-sepolia-rpc.publicnode.com"),
  ERC8004_REGISTRY: optionalStr,
  ERC8004_AGENT_ID: optionalStr,
  SCAN_EVERY_MIN: num(60),
  TREASURY_EVERY_MIN: num(240),
  GITHUB_TOKEN: optionalStr,
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`bad config: ${msg}`);
  }
  return parsed.data;
}

let cached: Config | undefined;
export function config(): Config {
  cached ??= loadConfig(process.env);
  return cached;
}

/** CAIP-2 id used by x402 for the configured network. */
export const caip2 = (c: Config) => (c.HEDERA_NETWORK === "mainnet" ? "hedera:mainnet" : "hedera:testnet");

/** Public facilitator used when FACILITATOR_URL is not set. */
export function facilitatorUrl(c: Config): string {
  if (c.FACILITATOR_URL) return c.FACILITATOR_URL;
  return c.HEDERA_NETWORK === "mainnet" ? "https://api.blocky402.com" : "https://api.testnet.blocky402.com";
}

export const mirrorBase = (net: "testnet" | "mainnet") =>
  net === "mainnet" ? "https://mainnet.mirrornode.hedera.com" : "https://testnet.mirrornode.hedera.com";

export const hashscan = (net: "testnet" | "mainnet", kind: "transaction" | "topic" | "account", id: string) =>
  `https://hashscan.io/${net}/${kind}/${id}`;

/** USDC on Hedera (Circle-issued HTS token, 6 decimals). */
export const USDC = { mainnet: "0.0.456858", testnet: "0.0.429274", decimals: 6 } as const;
