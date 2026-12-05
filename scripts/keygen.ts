// Creates the agent's own ECDSA key in .env and prints only its public EVM address.
import "dotenv/config";
import { PrivateKey } from "@hashgraph/sdk";
import { setEnv } from "./env.js";

if (process.env.HEDERA_PRIVATE_KEY) {
  const k = PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY.replace(/^0x/, ""));
  console.log(`key already exists. EVM address: 0x${k.publicKey.toEvmAddress()}`);
} else {
  const k = PrivateKey.generateECDSA();
  setEnv("HEDERA_PRIVATE_KEY", k.toStringRaw());
  console.log(`new agent key saved to .env\nEVM address: 0x${k.publicKey.toEvmAddress()}\nSend HBAR to this address to create the agent's Hedera account, then run: npm run account:check`);
}
