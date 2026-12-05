// TESTNET ONLY: pays the running server's /api/feed once from a second test wallet, to prove the x402 path end to end.
// Payments from our own wallets are never counted as outside revenue in the README.
import "dotenv/config";
import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

if (process.env.HEDERA_NETWORK === "mainnet") { console.log("pay-test is testnet only"); process.exit(1); }
const id = process.env.TEST_BUYER_ACCOUNT_ID, key = process.env.TEST_BUYER_PRIVATE_KEY;
if (!id || !key) { console.log("set TEST_BUYER_ACCOUNT_ID and TEST_BUYER_PRIVATE_KEY (a second testnet account) in .env"); process.exit(1); }
const signer = createClientHederaSigner(id, PrivateKey.fromStringECDSA(key.replace(/^0x/, "")), { network: "hedera:testnet" });
const client = x402Client.fromConfig({ schemes: [{ network: "hedera:*", client: new ExactHederaScheme(signer) }], spendControls: { maxAmountPerPayment: false, allowedAssets: [{ network: "hedera:testnet", asset: "0.0.0", maxAmountPerPayment: "100000000" }] } });
const pay = wrapFetchWithPayment(fetch, client);
const url = `${process.env.PUBLIC_URL ?? "http://localhost:8787"}/api/feed`;
const r = await pay(url);
console.log(r.status, r.headers.get("payment-response") ? "settled" : "no settlement header", (await r.text()).slice(0, 300));
process.exit(0);
