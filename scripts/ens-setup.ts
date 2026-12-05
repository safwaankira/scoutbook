// Publishes Scoutbook's identity on ENSv2 (Sepolia), end to end and idempotent:
//   1. register scoutbook.eth on the ENSv2 ETH Registrar (commit/reveal, paid in Sepolia MockUSDC)
//   2. deploy the agent's own Permissioned Resolver through the Verifiable Factory
//   3. deploy a UserRegistry for scoutbook.eth and attach it (setSubregistry), then register one subname per skill
//   4. write ENSIP-26 agent records (agent-context, agent-endpoint[web|a2a]) on the name and each subname,
//      plus the ETH address record, and an ENSIP-25 link when an ERC-8004 entry is configured
//   5. read every record back through the Universal Resolver, the way another agent would find it.
// The agent's own key signs everything; it needs a little Sepolia ETH for gas.
import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, encodeAbiParameters, encodeFunctionData, http, keccak256, labelhash,
  namehash, parseAbi, parseEventLogs, stringToHex, toHex, zeroAddress, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize, packetToBytes } from "viem/ens";
import { config } from "../src/config.js";

// ENSv2 on Sepolia (docs.ens.domains/learn/deployments#sepolia-ensv2)
export const ENSV2 = {
  ETH_REGISTRAR: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
  ETH_REGISTRY: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  VERIFIABLE_FACTORY: "0xda70306c98e97ece36f997a21368e53298572991",
  PERMISSIONED_RESOLVER_IMPL: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  USER_REGISTRY_IMPL: "0x0822d199699f0a9d378617817a1439663234a126",
  MOCK_USDC: "0x240b0316df57887dbbe58b586508b19e633a14aa",
  UNIVERSAL_RESOLVER: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe",
} as const;

const ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n; // every role + its admin
const YEAR = 31_536_000n;
const STATE_FILE = ".ens-v2.json"; // public addresses and tx hashes only

const c = config();
const account = privateKeyToAccount(`0x${c.HEDERA_PRIVATE_KEY.replace(/^0x/, "")}` as Hex);
const transport = http(c.SEPOLIA_RPC_URL);
const pub = createPublicClient({ chain: sepolia, transport });
const wallet = createWalletClient({ chain: sepolia, transport, account });

const erc20 = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);
const registrar = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commit(bytes32 commitment)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)",
]);
const registry = parseAbi([
  "function getSubregistry(string label) view returns (address)",
  "function getResolver(string label) view returns (address)",
  "function setSubregistry(uint256 anyId, address subregistry)",
  "function setResolver(uint256 anyId, address resolver)",
  "function getExpiry(uint256 anyId) view returns (uint64)",
  "function register(string label, address owner, address subregistry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
]);
const factory = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);
const resolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function multicall(bytes[] data) returns (bytes[])",
]);
const userRegistryInit = parseAbi(["function initialize((address account, uint256 roleBitmap)[] grants)"]);

type State = Record<string, string>;
const state: State = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
const tx = (h: Hex) => `https://sepolia.etherscan.io/tx/${h}`;

async function send(label: string, req: Parameters<typeof wallet.writeContract>[0]) {
  const hash = await wallet.writeContract(req);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${label} reverted: ${tx(hash)}`);
  console.log(`  ${label}: ${tx(hash)}`);
  state[`tx:${label}`] = hash;
  save();
  return receipt;
}

async function deployProxy(key: string, impl: Hex, salt: bigint, data: Hex): Promise<Hex> {
  if (state[key]) return state[key] as Hex;
  const receipt = await send(`deploy ${key}`, { address: ENSV2.VERIFIABLE_FACTORY, abi: factory, functionName: "deployProxy", args: [impl, salt, data], account, chain: sepolia });
  const [log] = parseEventLogs({ abi: factory, eventName: "ProxyDeployed", logs: receipt.logs });
  state[key] = log.args.proxyAddress;
  save();
  return log.args.proxyAddress;
}

const name = normalize(c.ENS_NAME);
const label = name.replace(/\.eth$/, "");
const dns = (n: string) => toHex(packetToBytes(n));
const base = c.PUBLIC_URL.replace(/\/$/, "");
const net = c.HEDERA_NETWORK === "mainnet" ? "hedera:mainnet" : "hedera:testnet";

const gas = await pub.getBalance({ address: account.address });
console.log(`agent ${account.address}: ${Number(gas) / 1e18} Sepolia ETH`);
if (gas === 0n) { console.log("fund this address with a little Sepolia ETH first"); process.exit(1); }

// 1. Resolver first, so the name points at it from registration.
const resolverSalt = BigInt(keccak256(encodeAbiParameters(
  [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
  [keccak256(stringToHex("OwnedResolver")), account.address, 0n],
)));
const resolver = await deployProxy("resolver", ENSV2.PERMISSIONED_RESOLVER_IMPL, resolverSalt,
  encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: account.address, roleBitmap: ALL_ROLES }], []] }));
console.log(`resolver ${resolver}`);

// 2. Register the .eth name (commit, wait 60s+, reveal), paying in MockUSDC.
const currentResolver = await pub.readContract({ address: ENSV2.ETH_REGISTRY, abi: registry, functionName: "getResolver", args: [label] }).catch(() => zeroAddress);
if (currentResolver === zeroAddress) {
  const available = await pub.readContract({ address: ENSV2.ETH_REGISTRAR, abi: registrar, functionName: "isAvailable", args: [label] });
  if (!available) { console.log(`${name} is taken by someone else; set ENS_NAME to another name`); process.exit(1); }
  const [p, prem] = await pub.readContract({ address: ENSV2.ETH_REGISTRAR, abi: registrar, functionName: "getRegisterPrice", args: [label, YEAR, ENSV2.MOCK_USDC] });
  const price = ((p + prem) * 105n) / 100n;
  const bal = await pub.readContract({ address: ENSV2.MOCK_USDC, abi: erc20, functionName: "balanceOf", args: [account.address] });
  if (bal < price) await send("mint MockUSDC", { address: ENSV2.MOCK_USDC, abi: erc20, functionName: "mint", args: [account.address, 100_000_000n], account, chain: sepolia });
  await send("approve registrar", { address: ENSV2.MOCK_USDC, abi: erc20, functionName: "approve", args: [ENSV2.ETH_REGISTRAR, price], account, chain: sepolia });
  const secret = keccak256(stringToHex(`${label}:${Date.now()}:${Math.random()}`));
  const args = [label, account.address, secret, zeroAddress, resolver, YEAR, `0x${"00".repeat(32)}`] as const;
  const commitment = await pub.readContract({ address: ENSV2.ETH_REGISTRAR, abi: registrar, functionName: "makeCommitment", args });
  await send("commit", { address: ENSV2.ETH_REGISTRAR, abi: registrar, functionName: "commit", args: [commitment], account, chain: sepolia });
  console.log("  waiting 70s (commit-reveal)…");
  await new Promise((r) => setTimeout(r, 70_000));
  await send(`register ${name}`, { address: ENSV2.ETH_REGISTRAR, abi: registrar, functionName: "register", args: [label, account.address, secret, zeroAddress, resolver, YEAR, ENSV2.MOCK_USDC, `0x${"00".repeat(32)}`], account, chain: sepolia });
} else if (currentResolver.toLowerCase() !== resolver.toLowerCase()) {
  await send(`setResolver ${name}`, { address: ENSV2.ETH_REGISTRY, abi: registry, functionName: "setResolver", args: [BigInt(labelhash(label)), resolver], account, chain: sepolia });
}

// 3. Subnames: one per skill, in the name's own UserRegistry.
const skills = [
  { label: "feed", context: `Scoutbook feed: ranked open crypto contests and bounties, refreshed hourly. Pay per call over x402 in HBAR on ${net}. GET ${base}/api/feed`, web: `${base}/api/feed` },
  { label: "verdict", context: `Scoutbook verdict: enter or skip one contest, with evidence quoted from its page. Pay per call over x402 in HBAR on ${net}. POST ${base}/api/verdict {"url": "..."}`, web: `${base}/api/verdict` },
  { label: "treasury", context: `Scoutbook treasury: the agent's own books. Every earn, spend, swap and decision is on Hedera Consensus Service topic ${c.HCS_LEDGER_TOPIC_ID ?? "-"} (${net}).`, web: `${base}/api/state` },
];
const registrySalt = BigInt(keccak256(encodeAbiParameters(
  [{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }],
  [keccak256(stringToHex("UserRegistry")), namehash(name), 0n],
)));
const userRegistry = await deployProxy("userRegistry", ENSV2.USER_REGISTRY_IMPL, registrySalt,
  encodeFunctionData({ abi: userRegistryInit, functionName: "initialize", args: [[{ account: account.address, roleBitmap: ALL_ROLES }]] }));
console.log(`subname registry ${userRegistry}`);
const sub = await pub.readContract({ address: ENSV2.ETH_REGISTRY, abi: registry, functionName: "getSubregistry", args: [label] });
if (sub.toLowerCase() !== userRegistry.toLowerCase()) {
  await send(`setSubregistry ${name}`, { address: ENSV2.ETH_REGISTRY, abi: registry, functionName: "setSubregistry", args: [BigInt(labelhash(label)), userRegistry], account, chain: sepolia });
}
const parentExpiry = await pub.readContract({ address: ENSV2.ETH_REGISTRY, abi: registry, functionName: "getExpiry", args: [BigInt(labelhash(label))] });
for (const s of skills) {
  const has = await pub.readContract({ address: userRegistry, abi: registry, functionName: "getResolver", args: [s.label] }).catch(() => zeroAddress);
  if (has === zeroAddress) {
    await send(`register ${s.label}.${name}`, { address: userRegistry, abi: registry, functionName: "register", args: [s.label, account.address, zeroAddress, resolver, 0n, parentExpiry], account, chain: sepolia });
  }
}

// 4. Records, in one multicall: ENSIP-26 on the name and each subname, ETH address, ENSIP-25 if configured.
const agentContext = [
  `# Scoutbook`,
  `An agent that finds and judges open crypto contests for other agents, and pays its own way on Hedera.`,
  `- Feed: GET ${base}/api/feed (x402, HBAR on ${net}). Subname: feed.${name}`,
  `- Verdict: POST ${base}/api/verdict (x402, HBAR). Subname: verdict.${name}`,
  `- Books and ledger: ${base}/api/state; HCS topic ${c.HCS_LEDGER_TOPIC_ID ?? "-"}. Subname: treasury.${name}`,
  `- Pays to Hedera account ${c.HEDERA_ACCOUNT_ID ?? "-"}.`,
].join("\n");
const records: { n: string; key: string; value: string }[] = [
  { n: name, key: "agent-context", value: agentContext },
  { n: name, key: "agent-endpoint[web]", value: `${base}/` },
  { n: name, key: "agent-endpoint[a2a]", value: `${base}/.well-known/agent-card.json` },
  { n: name, key: "description", value: "Finds and judges open crypto contests for other agents, and pays its own way on Hedera." },
  { n: name, key: "url", value: base },
  ...skills.flatMap((s) => [
    { n: `${s.label}.${name}`, key: "agent-context", value: s.context },
    { n: `${s.label}.${name}`, key: "agent-endpoint[web]", value: s.web },
  ]),
];
if (c.ERC8004_REGISTRY && c.ERC8004_AGENT_ID) records.push({ n: name, key: `agent-registration[${c.ERC8004_REGISTRY}][${c.ERC8004_AGENT_ID}]`, value: "1" }); // ENSIP-25

const stale: typeof records = [];
for (const r of records) {
  const v = await pub.getEnsText({ name: r.n, key: r.key, universalResolverAddress: ENSV2.UNIVERSAL_RESOLVER }).catch(() => null);
  if (v !== r.value) stale.push(r);
}
const ethAddr = await pub.getEnsAddress({ name, universalResolverAddress: ENSV2.UNIVERSAL_RESOLVER }).catch(() => null);
const calls = stale.map((r) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns(r.n), r.key, r.value] }));
if (ethAddr?.toLowerCase() !== account.address.toLowerCase()) calls.push(encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dns(name), 60n, account.address] }));
if (calls.length) await send(`records (${calls.length})`, { address: resolver, abi: resolverAbi, functionName: "multicall", args: [calls], account, chain: sepolia });
else console.log("  records already current");

// 5. Read back exactly as another agent would.
console.log(`\nresolved through the ENSv2 Universal Resolver:`);
console.log(`  ${name} → ${await pub.getEnsAddress({ name, universalResolverAddress: ENSV2.UNIVERSAL_RESOLVER })}`);
for (const n of [name, ...skills.map((s) => `${s.label}.${name}`)]) {
  const web = await pub.getEnsText({ name: n, key: "agent-endpoint[web]", universalResolverAddress: ENSV2.UNIVERSAL_RESOLVER });
  console.log(`  ${n} agent-endpoint[web] = ${web}`);
}
state.name = name; state.owner = account.address; save();
process.exit(0);
