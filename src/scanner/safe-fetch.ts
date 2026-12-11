// Guarded fetch for caller-supplied URLs: http(s) only, no private/loopback/link-local/metadata targets
// (checked after DNS resolution, on every redirect hop), with a timeout and a response size cap.
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fdaa::", 16], ["ff00::", 8], ["64:ff9b::", 96], ["2002::", 16],
] as const) blocked.addSubnet(net, bits, "ipv6");

export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (!v) return true;
  if (v === 6) {
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); // IPv4-mapped
    if (m) return isBlockedIp(m[1]);
    const h = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
    if (h) { const a = parseInt(h[1], 16), b = parseInt(h[2], 16); return isBlockedIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`); }
  }
  return blocked.check(ip, v === 4 ? "ipv4" : "ipv6");
}

export type Resolver = (host: string) => Promise<string[]>;
const defaultResolve: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

/** Throws if the URL is not a public http(s) target. */
export async function assertPublicUrl(raw: string, resolve: Resolver = defaultResolve): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("that is not a valid URL"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("only http and https URLs are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) throw new Error("that address is not allowed");
  const ips = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (!ips.length) throw new Error("that host did not resolve");
  if (ips.some(isBlockedIp)) throw new Error("that address is not allowed");
  return u;
}

async function readCapped(res: Response, max: number): Promise<string> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max) { await res.body?.cancel().catch(() => {}); throw new Error("that page is too large");}
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel().catch(() => {}); throw new Error("that page is too large"); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** GET a public URL as text. Follows redirects by hand so every hop is re-checked. */
export async function safeGetText(
  raw: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number; f?: typeof fetch; resolve?: Resolver } = {},
): Promise<{ ok: boolean; status: number; text: string }> {
  const f = opts.f ?? fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 15_000);
  let url = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = await assertPublicUrl(url, opts.resolve);
    const res = await f(u.href, { headers: opts.headers, signal, redirect: "manual" });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel().catch(() => {});
      url = new URL(res.headers.get("location")!, u).href;
      continue;
    }
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return { ok: false, status: res.status, text: "" }; }
    return { ok: true, status: res.status, text: await readCapped(res, opts.maxBytes ?? MAX_BYTES) };
  }
  throw new Error("too many redirects");
}
