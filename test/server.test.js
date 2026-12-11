import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

const [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "test", version: "0" });
await Promise.all([createServer("http://127.0.0.1:9").connect(a), client.connect(b)]); // no server listens on port 9
const call = (name, args) => client.callTool({ name, arguments: args });

test("the server has five read-only tools", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name), ["leak_test", "mask_text", "unmask_text", "make_decoys", "mirror_quote"]);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint));
});

test("leak_test gives the score", async () => assert.equal((await call("leak_test", { text: "Buy 12 ETH with USDC" })).structuredContent.score, 65));

test("mask_text and unmask_text go both ways", async () => {
  const text = "Sell 40,000 USDC for ETH.", { masked, key } = (await call("mask_text", { text })).structuredContent;
  assert.equal(masked, "Sell AMOUNT_1 TOKEN_A for TOKEN_B.");
  assert.equal((await call("unmask_text", { text: masked, key })).structuredContent.text, text);
});

test("a network error is an error, not a price", async () => {
  assert.ok((await call("mirror_quote", { amount: "1", sell: "ETH", buy: "USDC" })).isError);
  assert.ok((await call("make_decoys", { amount: "1", sell: "ETH", buy: "USDC" })).isError);
});

test("an unknown token is an error", async () => assert.ok((await call("mirror_quote", { amount: "1", sell: "ETH", buy: "NOPE" })).isError));
