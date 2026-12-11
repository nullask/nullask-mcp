#!/usr/bin/env node
import { parseArgs } from "node:util";
import { startProxy } from "./proxy.js";

const help = `nullask-proxy: one URL between your agent and its providers.

  --rpc URL       The public RPC. It sees neutral requests and decoys.
  --private URL   The private route. It sees your wallet reads and your signed trades.
  --ai URL        A chat API. Nullask masks each prompt before it goes out.
  --every 12      Seconds between two groups of price requests.
  --group 8       Price requests in one group, 2 to 32.
  --log FILE      Write each request that goes out to a file.
  --no-firewall   Send a price request that Nullask cannot hide on the private route.
  --port 8599     The port on this device.`;

try {
  const { values: v } = parseArgs({ options: { rpc: { type: "string", default: "https://ethereum-rpc.publicnode.com" }, private: { type: "string", default: "https://rpc.mevblocker.io" }, ai: { type: "string" }, every: { type: "string", default: "12" }, group: { type: "string", default: "8" }, log: { type: "string" }, "no-firewall": { type: "boolean" }, port: { type: "string", default: "8599" }, help: { type: "boolean", short: "h" } } });
  if (v.help) { console.log(help); process.exit(0); }
  const every = Number(v.every), group = Number(v.group);
  if (!(every >= 1 && every <= 3600) || !(group >= 2 && group <= 32)) throw new Error("Use --every 1 to 3600 and --group 2 to 32.");
  const p = await startProxy({ rpc: v.rpc, hidden: v.private, ai: v.ai, every, group, log: v.log, firewall: !v["no-firewall"], port: Number(v.port), say: (line) => console.log(`${new Date().toISOString().slice(11, 19)}  ${line}`) });
  console.log(`Use this RPC URL in your agent: ${p.url}`);
  if (v.ai) console.log(`Use this AI URL in your agent:  ${p.url}/v1`);
  console.log(`Public RPC:    ${new URL(v.rpc).host}\nPrivate route: ${new URL(v.private).host}`);
  console.log(p.ethereum ? `Price requests: ${group} each ${every} seconds, real or not.` : "This chain is not Ethereum. Nullask blocks the price requests that it cannot hide.");
} catch (e) { console.error(e.message); process.exit(1); }
