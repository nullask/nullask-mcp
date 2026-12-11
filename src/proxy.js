import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { decoys, readRecent } from "nullask-decoys";
import { report } from "nullask-leak";
import { mask, unmask } from "nullask-mask";
import { bySymbol, fromUnits, quote, readMirror, tokens, toUnits } from "nullask-mirror";

// What the public RPC can see: these methods, the mirror and the group. Each other request goes on the private route.
const open = new Set(["eth_blockNumber", "eth_chainId", "eth_gasPrice", "eth_maxPriorityFeePerGas", "eth_feeHistory", "eth_getBlockByNumber", "eth_getBlockByHash", "eth_blobBaseFee", "eth_syncing", "net_version", "web3_clientVersion"]);
const quoter = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e", router = "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D"; // Uniswap V3 QuoterV2 and V2 Router on Ethereum
// The numbers are the places of the values in the data, in words of 32 bytes.
const calls = [
  { name: "quoteExactInputSingle", to: quoter, selector: "c6a5026a", words: 5, amount: 2 },
  { name: "getAmountsOut", to: router, selector: "d06ca61f", words: 5, amount: 0, path: 1 },
];
const fees = [500n, 3000n, 10000n];
const pick = (a) => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length];
const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const symbolAt = (w) => tokens.find((t) => word(t.address) === w)?.symbol;

/** The price request in a call: `{ name, sell, buy, amount, fee, path }`, or null. */
export function readQuote({ method, params }) {
  const tx = params?.[0], data = tx?.data ?? tx?.input;
  if (method !== "eth_call" || typeof data !== "string") return null;
  const call = calls.find((c) => c.selector === data.slice(2, 10).toLowerCase());
  const w = data.slice(10).toLowerCase().match(/[0-9a-f]{64}/g) ?? [];
  if (!call || w.length < call.words || tx.to?.toLowerCase() !== call.to.toLowerCase()) return null; // a different exchange has the same selector
  const at = call.path === undefined ? 0 : Number(BigInt("0x" + w[call.path])) / 32 + 1;
  const length = call.path === undefined ? 2 : Number(BigInt("0x" + (w[at - 1] ?? "0")));
  const path = w.slice(at, at + length).map(symbolAt);
  if (length < 2 || path.length < length || path.includes(undefined) || path[0] === path.at(-1)) return null;
  return { name: call.name, sell: path[0], buy: path.at(-1), units: BigInt("0x" + w[call.amount]), amount: fromUnits(BigInt("0x" + w[call.amount]), bySymbol(path[0]).decimals), path, fee: call.path === undefined ? BigInt("0x" + w[3]) : null, limit: call.path === undefined && BigInt("0x" + w[4]) > 0n };
}

/** The answer to a Uniswap V2 quote from the mirror, or null. No request goes out. */
export function localAnswer(q, mirror) {
  if (!mirror || q.name !== "getAmountsOut" || q.path.length > 3) return null;
  const input = q.units, last = quote(mirror, q.sell, q.buy, input);
  if (!last || last.route.join() !== q.path.join()) return null;
  const middle = q.path.length === 3 ? [quote(mirror, q.sell, "ETH", input).out] : [];
  return "0x" + [32n, BigInt(q.path.length), input, ...middle, last.out].map(word).join("");
}

const quoteCall = ({ sell, buy, amount, units = toUnits(Number(amount).toFixed(18), bySymbol(sell).decimals) }, fee) => ({
  method: "eth_call",
  params: [{ to: quoter, data: "0xc6a5026a" + [bySymbol(sell).address, bySymbol(buy).address, units, fee, 0n].map(word).join("") }, "latest"],
});

/** Masks each text that a person or an agent wrote in a chat request. It leaves the names of models, tools and roles. */
export function maskChat(body) {
  const spots = [], gap = "\n␞\n";
  const walk = (node, key, set) => {
    if (typeof node === "string") { if (/^(content|text|arguments|system|instructions|input|output|prompt)$/.test(key)) spots.push([node, set]); }
    else if (Array.isArray(node)) node.forEach((x, i) => walk(x, key, (v) => (node[i] = v)));
    else if (node && typeof node === "object") for (const k of Object.keys(node)) walk(node[k], k, (v) => (node[k] = v));
  };
  const copy = structuredClone(body);
  for (const k of ["messages", "system", "instructions", "input", "prompt"]) if (k in copy) walk(copy[k], k, (v) => (copy[k] = v));
  const { masked, key } = mask(spots.map(([s]) => s).join(gap)), parts = masked.split(gap);
  if (spots.length && parts.length !== spots.length) throw new Error("Nullask cannot mask this text.");
  spots.forEach(([, set], i) => set(parts[i]));
  return { body: copy, key };
}

/**
 * Starts the proxy on this device. rpc = the public RPC. hidden = the private route. ai = the base URL of a chat API.
 * Each `every` seconds, `group` price requests go to the public RPC. A real request takes the place of a decoy.
 */
export async function startProxy({ rpc, hidden, ai, port = 8599, every = 12, group = 8, firewall = true, log, say = () => {} }) {
  const stats = { public: 0, private: 0, local: 0, grouped: 0, blocked: 0, masked: 0, alarms: [] };
  const name = (url) => new URL(url).host; // a URL can have an API key in it
  let mirror = null, recent = [], read = 0, last = { sell: "USDC", buy: "ETH", amount: "10000" }, queue = [];

  const post = async (url, { method, params = [] }) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(8_000) });
    const j = await r.json().catch(() => null);
    if (!j || (j.result === undefined && !j.error)) throw new Error(`${name(url)} did not reply. Status ${r.status}.`);
    return j.error ? { error: j.error } : { result: j.result };
  };
  const send = (route, call) => {
    stats[route]++;
    if (log) appendFileSync(log, JSON.stringify({ route, method: call.method, params: call.params ?? [] }) + "\n");
    return post(route === "public" ? rpc : hidden, call);
  };

  const [a, b] = await Promise.all([rpc, hidden].map((url) => post(url, { method: "eth_chainId" })));
  if (!a.result || a.result !== b.result) throw new Error(`The two routes must use the same chain. ${name(rpc)} uses ${Number(a.result)}, and ${name(hidden)} uses ${Number(b.result)}.`);
  const ethereum = Number(a.result) === 1; // the mirror and the decoys know Ethereum tokens

  // The same pattern in each period, with or without a real request.
  const tick = async () => {
    const real = queue.splice(0, group), reads = [readMirror(rpc).then((m) => { mirror = m; read = Date.now(); }, () => {}), readRecent(rpc).then((r) => { recent = r; }, () => {})];
    if (real.length) last = { sell: real[0].q.sell, buy: real[0].q.buy, amount: real[0].q.amount };
    stats.public += 3; // the pools, and the block and the swaps of readRecent
    let fakes = [];
    try { const g = decoys(last, group - real.length, mirror, recent); fakes = g.list.filter((_, i) => i !== g.at); }
    catch (e) { for (const { done } of real) done({ error: { code: -32000, message: `Nullask cannot hide this price request. ${e.message}` } }); throw e; }
    const jobs = [...real.map(({ q, done }) => [quoteCall(q, q.fee), done]), ...fakes.map((r) => [quoteCall(r, pick(fees)), () => {}])];
    for (let i = jobs.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [jobs[i], jobs[j]] = [jobs[j], jobs[i]]; }
    stats.grouped += real.length;
    await Promise.all([...reads, ...jobs.map(([call, done]) => send("public", call).then(done, (e) => done({ error: { code: -32000, message: e.message } })))]);
  };

  const answer = async (call) => {
    if (typeof call?.method !== "string") return { error: { code: -32600, message: "This is not a JSON-RPC call." } };
    const q = readQuote(call), latest = [undefined, "latest", "pending"].includes(call.params?.[1]);
    if (q && ethereum && latest) {
      const result = Date.now() - read < every * 3000 ? localAnswer(q, mirror) : null;
      if (result) { stats.local++; return { result }; }
      if (q.name === "quoteExactInputSingle" && fees.includes(q.fee) && !q.limit && Number(q.amount) >= 1e-6 && Number(q.amount) <= 1e20) return new Promise((done) => queue.push({ q, done }));
    }
    const finds = report(JSON.stringify({ ...call, params: call.params ?? [] })).finds, side = finds.find((f) => f.kind === "side")?.value;
    if (side === "quote" && firewall) {
      stats.blocked++;
      say(`Blocked a price request. Nullask cannot hide it: ${finds.filter((f) => f.kind !== "side").map((f) => f.value).join(", ")}.`);
      return { error: { code: -32000, message: "Nullask blocked this price request, because it cannot hide it." } };
    }
    if (side === "swap" && call.method !== "eth_sendRawTransaction") {
      const alarm = `Your agent shows a full trade to ${name(hidden)} before you sign: ${finds.filter((f) => ["amount", "token"].includes(f.kind)).map((f) => f.value).join(", ")}.`;
      stats.alarms = [...stats.alarms, { time: new Date().toISOString(), text: alarm }].slice(-20);
      say(`ALARM. ${alarm}`);
    }
    return send(open.has(call.method) && !finds.length ? "public" : "private", call);
  };

  const chat = async (req, res, text) => {
    if (!ai) return reply(res, 404, { error: "Start nullask-proxy with --ai to use this." });
    const raw = JSON.parse(text);
    if (raw.stream) return reply(res, 400, { error: "Set stream to false. Nullask must read the full reply to put the real values back." });
    const { body, key } = maskChat(raw);
    const headers = Object.fromEntries(["authorization", "x-api-key", "anthropic-version", "content-type"].flatMap((h) => (req.headers[h] ? [[h, req.headers[h]]] : [])));
    const r = await fetch(ai.replace(/\/(v1\/?)?$/, "") + req.url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(300_000) });
    const j = await r.json().catch(() => ({ error: "The AI did not reply with JSON." }));
    stats.masked++;
    say(`Masked ${key.length} values before the prompt went to ${name(ai)}.`);
    reply(res, r.status, JSON.parse(JSON.stringify(j), (_, v) => (typeof v === "string" ? unmask(v, key) : v)));
  };

  const reply = (res, status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
  const server = createServer(async (req, res) => {
    try {
      // A website must not use the proxy: refuse a name that is not this device, and each web page.
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (!["127.0.0.1", "localhost"].includes(host) || /^https?:/.test(req.headers.origin ?? "")) return reply(res, 403, { error: "Use this proxy from your device only." });
      if (req.method === "GET") return reply(res, 200, { ...stats, waiting: queue.length, block: mirror?.block ?? null, routes: { public: name(rpc), private: name(hidden), ai: ai ? name(ai) : null } });
      const chunks = [];
      let size = 0;
      for await (const c of req) { if ((size += c.length) > 4e6) return reply(res, 413, { error: "The request is too large." }); chunks.push(c); }
      const text = Buffer.concat(chunks).toString("utf8");
      if (req.url.startsWith("/v1/")) return await chat(req, res, text);
      const body = JSON.parse(text);
      const one = async (c) => ({ jsonrpc: "2.0", id: c?.id ?? null, ...(await answer(c).catch((e) => ({ error: { code: -32000, message: e.message } }))) });
      reply(res, 200, Array.isArray(body) ? await Promise.all(body.slice(0, 100).map(one)) : await one(body));
    } catch (e) { if (!res.headersSent) reply(res, e instanceof SyntaxError ? 400 : 502, { error: e.message }); }
  });
  await new Promise((ok, no) => server.once("error", no).listen(port, "127.0.0.1", ok));
  let timer;
  if (ethereum) { await tick(); timer = setInterval(() => tick().catch(() => {}), every * 1000); }
  return { url: `http://127.0.0.1:${server.address().port}`, stats, ethereum, close: () => { clearInterval(timer); server.close(); server.closeAllConnections(); } };
}
