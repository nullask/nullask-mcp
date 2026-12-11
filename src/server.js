import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { decoys, line, readRecent } from "nullask-decoys";
import { report, verdict } from "nullask-leak";
import { mask, unmask } from "nullask-mask";
import { bySymbol, fromUnits, quote, readMirror, tokens, toUnits } from "nullask-mirror";
import { z } from "zod";

const symbols = tokens.map((t) => t.symbol);
const token = z.string().transform((s) => s.toUpperCase()).refine((s) => symbols.includes(s), `Use one of these tokens: ${symbols.join(", ")}.`);
const text = z.string().min(1).max(20_000), size = z.string().describe("The size, for example 40,000");
const local = { readOnlyHint: true, openWorldHint: false }, net = { readOnlyHint: true, openWorldHint: true };

export function createServer(rpc = process.env.NULLASK_RPC || undefined) {
  const server = new McpServer({ name: "nullask-mcp", version: "0.11.4" }, {
    instructions: "Nullask tools hide what an agent shows before a trade. Nothing here signs, sends a trade or holds a key. Use leak_test on a request before you send it to a provider. If the score is 50 or more, use mask_text for a prompt, make_decoys for a price request, or mirror_quote to get the price with no request to a router.",
  });
  const tool = (name, description, inputSchema, annotations, fn) =>
    server.registerTool(name, { description, inputSchema, annotations }, async (args) => {
      try {
        const data = await fn(args);
        return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
      } catch (e) { return { isError: true, content: [{ type: "text", text: e.message }] }; }
    });

  tool("leak_test", "Find what one request gives away: tokens, sizes, wallets, times, secrets. Gives a score from 0 to 100. Use a prompt, a trade plan or a JSON-RPC call.", { text }, local, ({ text }) => {
    const { score, finds } = report(text);
    return { score, verdict: verdict(score), finds };
  });

  tool("mask_text", "Replace the names, sizes, wallets and times in a text with code names. Keep the key. Send only the masked text.", { text }, local, ({ text }) => mask(text));

  tool("unmask_text", "Put the real values back into a reply. Use the key from mask_text.", { text, key: z.array(z.object({ code: z.string(), value: z.string() })) }, local, ({ text, key }) => ({ text: unmask(text, key) }));

  tool("make_decoys", "Hide one price request in a group of fake requests with a similar value. Send the whole list in that order.", { amount: size, sell: token, buy: token, count: z.number().int().min(1).max(63).default(31) }, net, async ({ count, ...real }) => {
    const [mirror, recent] = await Promise.all([readMirror(rpc), readRecent(rpc).catch(() => [])]);
    const { list, at } = decoys(real, count, mirror, recent);
    return { requests: list.map(line), real: at + 1 };
  });

  tool("mirror_quote", "Calculate a swap price on this device from nine Uniswap V2 pools on Ethereum. No router sees the pair or the size.", { amount: size, sell: token, buy: token }, net, async ({ amount, sell, buy }) => {
    const n = amount.replace(/,/g, "");
    if (!(Number(n) > 0)) throw new Error("Enter a size that is more than 0.");
    if (sell === buy) throw new Error("Select two different tokens.");
    const mirror = await readMirror(rpc), q = quote(mirror, sell, buy, toUnits(n, bySymbol(sell).decimals));
    return { out: fromUnits(q.out, bySymbol(buy).decimals), token: buy, route: q.route, priceImpact: q.impact, block: mirror.block };
  });

  return server;
}
