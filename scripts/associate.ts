// Associates USDC with the agent's account so it can hold the treasury runway (mainnet: costs ~$0.05).
import { config, hashscan } from "../src/config.js";
import { agentClient, agentKey, associateUsdc } from "../src/hedera.js";

const c = config();
const tx = await associateUsdc(agentClient(c), c.HEDERA_ACCOUNT_ID!, c.HEDERA_NETWORK, agentKey(c)).catch((e) => {
  if (String(e).includes("TOKEN_ALREADY_ASSOCIATED")) { console.log("USDC already associated"); process.exit(0); }
  throw e;
});
console.log(`USDC associated: ${hashscan(c.HEDERA_NETWORK, "transaction", tx)}`);
process.exit(0);
