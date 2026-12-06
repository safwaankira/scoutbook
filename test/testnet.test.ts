import { describe, expect, it } from "vitest";
import { stripPrefix, testnetEnv } from "../src/testnet.js";

describe("testnet copy", () => {
  const base = { PUBLIC_URL: "https://x.fly.dev", DB_PATH: "/data/scoutbook.db", HEDERA_NETWORK: "mainnet", HEDERA_ACCOUNT_ID: "0.0.1", SELLERS: "a|GET|u|1", INFERENCE_URL: "https://r" };
  it("is off without a testnet account", () => expect(testnetEnv(base)).toBeNull());
  it("gets its own account, topic, db and URL, and never buys", () => {
    const e = testnetEnv({ ...base, TESTNET_HEDERA_ACCOUNT_ID: "0.0.9", TESTNET_HEDERA_PRIVATE_KEY: "k", TESTNET_HCS_LEDGER_TOPIC_ID: "0.0.10" })!;
    expect(e).toMatchObject({ HEDERA_NETWORK: "testnet", HEDERA_ACCOUNT_ID: "0.0.9", HCS_LEDGER_TOPIC_ID: "0.0.10", PUBLIC_URL: "https://x.fly.dev/testnet", DB_PATH: "/data/scoutbook-testnet.db", SELLERS: "", INFERENCE_URL: "", ENS_NAME: "" });
  });
  it("routes /testnet/... to the testnet app with the prefix removed", () => {
    expect(new URL(stripPrefix(new Request("https://x/testnet/api/feed?a=1"))!.url).pathname).toBe("/api/feed");
    expect(new URL(stripPrefix(new Request("https://x/testnet"))!.url).pathname).toBe("/");
    expect(stripPrefix(new Request("https://x/api/feed"))).toBeNull();
    expect(stripPrefix(new Request("https://x/testnetx"))).toBeNull();
  });
});
