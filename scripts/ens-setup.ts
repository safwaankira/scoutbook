// Publishes Scoutbook's identity on ENS (Sepolia): ENSIP-26 agent records on the name and on one
// subname per skill, plus an ENSIP-25 link to an ERC-8004 registry entry when one is configured.
// Prerequisite: ENS_NAME is registered on Sepolia and its manager is the agent's EVM address
// (printed by `npm run keygen`), and that address holds a little Sepolia ETH for gas.
import "dotenv/config";
import { createPublicClient, createWalletClient, http, namehash, labelhash, parseAbi, zeroAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { config } from "../src/config.js";

const c = config();
const account = privateKeyToAccount(`0x${c.HEDERA_PRIVATE_KEY.replace(/^0x/, "")}` as Hex);
const transport = http(c.SEPOLIA_RPC_URL);
const pub = createPublicClient({ chain: sepolia, transport });
const wallet = createWalletClient({ chain: sepolia, transport, account });

const REGISTRY = "0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e" as const; // ENS registry (v1 path)
const NAME_WRAPPER = "0x0635513f179D50A207757E05759CbD106d7dFcE8" as const; // Sepolia NameWrapper

const registryAbi = parseAbi([
  "function owner(bytes32 node) view returns (address)",
  "function resolver(bytes32 node) view returns (address)",
  "function setSubnodeRecord(bytes32 node, bytes32 label, address owner, address resolver, uint64 ttl)",
]);
const wrapperAbi = parseAbi([
  "function setSubnodeRecord(bytes32 parentNode, string label, address owner, address resolver, uint64 ttl, uint32 fuses, uint64 expiry) returns (bytes32)",
  "function getData(uint256 id) view returns (address owner, uint32 fuses, uint64 expiry)",
]);
const resolverAbi = parseAbi([
  "function setText(bytes32 node, string key, string value)",
  "function text(bytes32 node, string key) view returns (string)",
]);

const name = normalize(c.ENS_NAME);
const node = namehash(name);
const base = c.PUBLIC_URL.replace(/\/$/, "");

const skills: { label: string; context: string; web: string }[] = [
  { label: "feed", context: `Scoutbook feed: ranked open crypto contests and bounties, refreshed hourly. Pay per call over x402 in HBAR on ${c.HEDERA_NETWORK === "mainnet" ? "hedera:mainnet" : "hedera:testnet"}. GET ${base}/api/feed`, web: `${base}/api/feed` },
  { label: "verdict", context: `Scoutbook verdict: enter or skip one contest, with evidence quoted from its page. Pay per call over x402 in HBAR. POST ${base}/api/verdict {"url": "..."}`, web: `${base}/api/verdict` },
  { label: "treasury", context: `Scoutbook treasury: the agent's own books. Every earn, spend, swap and decision is on Hedera Consensus Service topic ${c.HCS_LEDGER_TOPIC_ID ?? "(not set)"}.`, web: `${base}/api/state` },
];

async function setText(resolver: Hex, n: Hex, key: string, value: string) {
  const current = await pub.readContract({ address: resolver, abi: resolverAbi, functionName: "text", args: [n, key] }).catch(() => "");
  if (current === value) { console.log(`  = ${key}`); return; }
  const hash = await wallet.writeContract({ address: resolver, abi: resolverAbi, functionName: "setText", args: [n, key, value] });
  await pub.waitForTransactionReceipt({ hash });
  console.log(`  + ${key}  https://sepolia.etherscan.io/tx/${hash}`);
}

const owner = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "owner", args: [node] });
const resolver = (await pub.getEnsResolver({ name }).catch(() => zeroAddress)) as Hex;
if (resolver === zeroAddress) {
  console.log(`${name} has no resolver on Sepolia. Register it at https://sepolia.app.ens.domains and set the manager to ${account.address}.`);
  process.exit(1);
}
const wrapped = owner.toLowerCase() === NAME_WRAPPER.toLowerCase();
console.log(`${name} on Sepolia: resolver ${resolver}, ${wrapped ? "wrapped" : `registry owner ${owner}`}; agent ${account.address}`);

const agentContext = [
  `# Scoutbook`,
  `An agent that hunts bounties for other agents, and pays its own way.`,
  `- Feed: ${base}/api/feed (x402, HBAR). Subname: feed.${name}`,
  `- Verdict: POST ${base}/api/verdict (x402, HBAR). Subname: verdict.${name}`,
  `- Books and ledger: ${base}/api/state; HCS topic ${c.HCS_LEDGER_TOPIC_ID ?? "-"} on Hedera ${c.HEDERA_NETWORK}. Subname: treasury.${name}`,
  `- Pays to Hedera account ${c.HEDERA_ACCOUNT_ID ?? "-"}.`,
].join("\n");

console.log(`records on ${name}:`);
await setText(resolver, node, "agent-context", agentContext);
await setText(resolver, node, "agent-endpoint[web]", `${base}/`);
await setText(resolver, node, "agent-endpoint[a2a]", `${base}/.well-known/agent-card.json`);
await setText(resolver, node, "description", "An agent that hunts bounties for other agents, and pays its own way.");
await setText(resolver, node, "url", base);
if (c.ERC8004_REGISTRY && c.ERC8004_AGENT_ID) {
  await setText(resolver, node, `agent-registration[${c.ERC8004_REGISTRY}][${c.ERC8004_AGENT_ID}]`, "1"); // ENSIP-25
}

for (const s of skills) {
  const sub = `${s.label}.${name}`;
  const subNode = namehash(sub);
  const exists = (await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "owner", args: [subNode] })) !== zeroAddress;
  if (!exists) {
    const hash = wrapped
      ? await wallet.writeContract({ address: NAME_WRAPPER, abi: wrapperAbi, functionName: "setSubnodeRecord", args: [node, s.label, account.address, resolver, 0n, 0, 0n] })
      : await wallet.writeContract({ address: REGISTRY, abi: registryAbi, functionName: "setSubnodeRecord", args: [node, labelhash(s.label), account.address, resolver, 0n] });
    await pub.waitForTransactionReceipt({ hash });
    console.log(`created ${sub}  https://sepolia.etherscan.io/tx/${hash}`);
  }
  console.log(`records on ${sub}:`);
  await setText(resolver, subNode, "agent-context", s.context);
  await setText(resolver, subNode, "agent-endpoint[web]", s.web);
}

// Read back through the public resolver path, the way any agent would discover Scoutbook.
const back = await pub.getEnsText({ name: `verdict.${name}`, key: "agent-endpoint[web]" });
console.log(`resolve check: verdict.${name} agent-endpoint[web] = ${back}`);
process.exit(0);
