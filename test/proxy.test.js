import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { bySymbol, pools, quote, toUnits } from "nullask-mirror";
import { localAnswer, maskChat, readQuote, startProxy } from "../src/proxy.js";

const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const [ETH, USDC, LINK] = ["ETH", "USDC", "LINK"].map((s) => bySymbol(s).address);
const v3 = (sell, buy, amount, fee = 3000) => ({ jsonrpc: "2.0", id: 7, method: "eth_call", params: [{ to: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e", data: "0xc6a5026a" + [sell, buy, amount, fee, 0].map(word).join("") }, "latest"] });
const v2 = (amount, ...path) => ({ jsonrpc: "2.0", id: 7, method: "eth_call", params: [{ to: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D", data: "0xd06ca61f" + [amount, 64, path.length, ...path].map(word).join("") }, "latest"] });

// A provider on this device. It keeps each request that it gets.
async function provider(chain = "0x1") {
  const seen = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const c of req) text += c;
    const body = JSON.parse(text);
    seen.push({ url: req.url, ...body });
    res.setHeader("content-type", "application/json");
    if (req.url.startsWith("/v1/")) return res.end(JSON.stringify({ choices: [{ message: { content: `Sell ${body.messages[0].content.match(/AMOUNT_1 TOKEN_A/)?.[0]}.` } }] }));
    res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: body.method === "eth_chainId" ? chain : "0x2a" }));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  after(() => { server.close(); server.closeAllConnections(); });
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}
const ask = async (url, body, headers = {}) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
async function proxy(options = {}, chain) {
  const [open, hidden] = [await provider(chain), await provider(chain)], lines = [];
  const p = await startProxy({ rpc: open.url, hidden: hidden.url, ai: hidden.url, port: 0, every: 1, group: 4, say: (l) => lines.push(l), ...options });
  after(() => p.close());
  return { ...p, open, hidden, lines };
}

test("readQuote reads the price requests that it knows", () => {
  assert.deepEqual(readQuote(v3(ETH, USDC, 10n ** 18n)), { name: "quoteExactInputSingle", sell: "ETH", buy: "USDC", units: 10n ** 18n, amount: "1", fee: 3000n, path: ["ETH", "USDC"], limit: false });
  assert.deepEqual(readQuote(v2(5000000n, USDC, ETH, LINK)).path, ["USDC", "ETH", "LINK"]);
  assert.equal(readQuote(v2(1n, USDC, "0x0000000000000000000000000000000000000001")), null);
  assert.equal(readQuote({ method: "eth_call", params: [{ data: "0x" }] }), null);
  const other = v2(1n, USDC, ETH);
  other.params[0].to = "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F"; // a different exchange
  assert.equal(readQuote(other), null);
});

test("localAnswer is the answer of getAmountsOut", () => {
  const E = 10n ** 18n, mirror = { block: 1, reserves: pools.map((p) => [1000n * 10n ** BigInt(bySymbol(p.symbol).decimals), 5n * E].map(String)) }; // 1,000 tokens and 5 ETH in each pool
  const direct = quote(mirror, "USDC", "LINK", toUnits("10", 6));
  const q = readQuote(v2(toUnits("10", 6), USDC, ETH, LINK)), out = localAnswer(q, mirror);
  assert.equal(out.length, 2 + 64 * 5);
  assert.equal(BigInt("0x" + out.slice(-64)), direct.out);
  assert.equal(localAnswer(readQuote(v2(1n, ETH, USDC, ETH)) ?? { name: "none" }, mirror), null);
});

test("the public RPC gets the group, with the real request in it", async () => {
  const p = await proxy(), n = () => p.open.seen.filter((c) => c.params?.[0]?.data?.startsWith("0xc6a5026a")).length;
  assert.equal(n(), 4); // the group goes out with no real request
  const r = await ask(p.url, v3(ETH, USDC, 10n ** 18n));
  assert.deepEqual(r.body, { jsonrpc: "2.0", id: 7, result: "0x2a" });
  assert.equal(n() % 4, 0); // a real request does not change the count
  assert.ok(!p.hidden.seen.some((c) => c.method === "eth_call"));
  assert.ok(p.open.seen.every((c) => c.id === 1)); // the public RPC does not see the id of the agent
});

test("wallet reads, sent trades and unknown calls go on the private route", async () => {
  const p = await proxy();
  for (const c of [["eth_getBalance", [ETH, "latest"]], ["eth_sendRawTransaction", ["0x02"]], ["eth_getTransactionCount", [ETH, "latest"]], ["eth_call", [{ to: USDC, data: "0x70a08231" + word(ETH) }, "latest"]]]) await ask(p.url, { jsonrpc: "2.0", id: 1, method: c[0], params: c[1] });
  await ask(p.url, { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] });
  assert.deepEqual(p.hidden.seen.map((c) => c.method), ["eth_chainId", "eth_getBalance", "eth_sendRawTransaction", "eth_getTransactionCount", "eth_call"]);
  assert.ok(p.open.seen.some((c) => c.method === "eth_blockNumber"));
  assert.ok(!JSON.stringify(p.open.seen).includes("70a08231"));
});

test("the firewall blocks a price request that has no cover", async () => {
  const p = await proxy(), bad = { ...v3(ETH, USDC, 10n ** 18n) };
  bad.params = [bad.params[0], "0x10"]; // an old block: no decoy looks like it
  assert.match((await ask(p.url, bad)).body.error.message, /blocked/);
  assert.ok(![...p.open.seen, ...p.hidden.seen].some((c) => c.params?.[1] === "0x10"));
  const loose = await proxy({ firewall: false });
  assert.equal((await ask(loose.url, bad)).body.result, "0x2a");
  assert.ok(loose.hidden.seen.some((c) => c.params?.[1] === "0x10"));
});

test("a full trade before the signature makes an alarm", async () => {
  const p = await proxy(), data = "0x38ed1739" + [4n * 10n ** 10n, 0, 160, ETH, 1900000000, 2, USDC, ETH].map(word).join("");
  await ask(p.url, { jsonrpc: "2.0", id: 1, method: "eth_estimateGas", params: [{ from: ETH, to: USDC, data }] });
  assert.equal(p.stats.alarms.length, 1);
  assert.match(p.lines.at(-1), /ALARM.*40,000/);
});

test("a chain with no decoys blocks the price requests and passes the rest", async () => {
  const p = await proxy({}, "0x1863d");
  assert.ok(!p.ethereum);
  assert.match((await ask(p.url, v3(ETH, USDC, 1n))).body.error.message, /blocked/);
  assert.equal((await ask(p.url, { method: "eth_blockNumber", id: 3 })).body.result, "0x2a");
});

test("two routes on different chains do not start", async () => {
  const [a, b] = [await provider("0x1"), await provider("0x2")];
  await assert.rejects(startProxy({ rpc: a.url, hidden: b.url, port: 0 }), /same chain/);
});

test("a prompt goes out with code names and the reply comes back with real ones", async () => {
  const p = await proxy(), r = await ask(`${p.url}/v1/chat/completions`, { model: "m-1", messages: [{ role: "user", content: "Sell 40,000 USDC for ETH." }] });
  const out = p.hidden.seen.find((c) => c.url === "/v1/chat/completions");
  assert.deepEqual([out.model, out.messages[0]], ["m-1", { role: "user", content: "Sell AMOUNT_1 TOKEN_A for TOKEN_B." }]);
  assert.equal(r.body.choices[0].message.content, "Sell 40,000 USDC.");
  assert.equal((await ask(`${p.url}/v1/chat/completions`, { stream: true, messages: [] })).status, 400);
});

test("maskChat uses one key for all the messages and keeps the structure", () => {
  const { body, key } = maskChat({ model: "x", tools: [{ name: "swap_eth" }], system: "Trade USDC.", messages: [{ role: "user", content: [{ type: "text", text: "Buy ETH with USDC" }] }, { role: "assistant", tool_calls: [{ function: { name: "swap", arguments: '{"sell":"USDC"}' } }] }] });
  assert.ok(!JSON.stringify([body.system, body.messages]).includes("USDC"));
  assert.equal(body.tools[0].name, "swap_eth");
  assert.equal(body.messages[0].content[0].type, "text");
  assert.equal(new Set(key.map((k) => k.value)).size, key.length);
});

test("a website cannot use the proxy", async () => {
  const p = await proxy();
  assert.equal((await ask(p.url, { method: "eth_blockNumber" }, { origin: "https://example.com" })).status, 403);
  assert.equal((await ask(p.url, "{")).status, 200);
  const bad = await fetch(p.url, { method: "POST", body: "{" });
  assert.equal(bad.status, 400);
});

test("the log has each request that goes out, with its route", async () => {
  const log = join(tmpdir(), `nullask-${process.pid}-${Date.now()}.jsonl`), p = await proxy({ log });
  await ask(p.url, { method: "eth_getBalance", id: 1, params: [ETH, "latest"] });
  const lines = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual([...new Set(lines.map((l) => l.route))].sort(), ["private", "public"]);
  assert.equal(lines.filter((l) => l.route === "private").length, 1);
});
