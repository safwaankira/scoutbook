import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const key = "a".repeat(64);
describe("config", () => {
  it("applies defaults", () => expect(loadConfig({ HEDERA_PRIVATE_KEY: key })).toMatchObject({ HEDERA_NETWORK: "testnet", PORT: 8787, SPEND_CAP_HBAR_TOTAL: 20 }));
  it("rejects a bad account id", () => expect(() => loadConfig({ HEDERA_PRIVATE_KEY: key, HEDERA_ACCOUNT_ID: "abc" })).toThrow(/HEDERA_ACCOUNT_ID/));
  it("requires the key", () => expect(() => loadConfig({})).toThrow(/HEDERA_PRIVATE_KEY/));
  it("treats empty strings as unset", () => expect(loadConfig({ HEDERA_PRIVATE_KEY: key, HEDERA_ACCOUNT_ID: "" }).HEDERA_ACCOUNT_ID).toBeUndefined());
});
