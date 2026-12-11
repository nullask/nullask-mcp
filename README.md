# nullask-mcp

[![ci](https://github.com/nullask/nullask-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/nullask/nullask-mcp/actions/workflows/ci.yml)

Give your AI agent the habit of looking before it asks.

nullask-mcp is an MCP server with the Nullask tools. It needs no account and no API key. It does not sign and it does not send a trade.

## Install

Add this to the MCP settings of your agent:

```json
{
  "mcpServers": {
    "nullask": {
      "command": "npx",
      "args": ["-y", "github:nullask/nullask-mcp"]
    }
  }
}
```

In Claude Code:

```sh
claude mcp add nullask -- npx -y github:nullask/nullask-mcp
```

## Tools

| Tool | What it does | Network |
|---|---|---|
| `leak_test` | Finds what a request gives away, with a score from 0 to 100 | None |
| `mask_text` | Replaces real values with code names | None |
| `unmask_text` | Puts the real values back | None |
| `make_decoys` | Hides one price request in a group of 2 to 64 | Reads the pools and the last swaps |
| `mirror_quote` | Calculates a swap price on your device | Reads the pools |

The two tools with network read the same nine Uniswap V2 pools on Ethereum each time. Set `NULLASK_RPC` to use your own RPC.

## nullask-proxy

Keep your agent code. Change its RPC URL.

```sh
npx -y -p github:nullask/nullask-mcp nullask-proxy
```

```text
Use this RPC URL in your agent: http://127.0.0.1:8599
Public RPC:    ethereum-rpc.publicnode.com
Private route: rpc.mevblocker.io
Price requests: 8 each 12 seconds, real or not.
```

The proxy runs on your device. It does these things with each request:

| Request | What the proxy does |
|---|---|
| A Uniswap V2 price | It calculates the price on your device. No request goes out. |
| A Uniswap V3 price | It waits for the next group. Each 12 seconds, 8 price requests go to the public RPC. A real request takes the place of a decoy, so the count does not change. |
| A price that it cannot hide | It blocks the request. |
| A wallet read or a signed trade | It sends the request on the private route only. |
| A full trade before you sign | It sends the request on the private route and shows an alarm. |
| A prompt to an AI | It replaces the real values with code names. It puts them back in the reply. Add `--ai` and the URL of the AI. |
| Other chain data | It sends the request to the public RPC. |

Add `--log traffic.jsonl` to keep the traffic. Then get the [Leak Score](https://github.com/nullask/nullask-leak#the-leak-score) of your agent. Open `http://127.0.0.1:8599` to see the counts and the alarms. Add `--help` to see all the options.

### Limits of the proxy

- The decoys and the local price are for Ethereum. On a different chain, the proxy blocks price requests and splits the routes.
- The proxy can hide the prices of ten tokens. It blocks the others.
- Both providers see your IP address. Use a VPN to hide it.
- The private route sees your wallet and your signed trade. The default route keeps a trade out of the public mempool, but you must trust it.
- A group of 8 is not a proof of privacy. An attacker that knows the market can remove some decoys.
- The proxy hides the prompt text that has a known token, size, wallet or time. It leaves other words.

## Limits


- The model that runs your agent sees the text that you type. `mask_text` helps before the agent sends that text to a different provider.
- The server tells the agent to test a request first. The agent can ignore that.
- For the limits of each tool, read its repo.

## Nullask

Nullask makes privacy tools for AI agents. [Try them in the app](https://dapp.nullask.com) or [read the docs](https://docs.nullask.com).

| Repo | What it does |
|---|---|
| [nullask-leak](https://github.com/nullask/nullask-leak) | Finds what a request gives away |
| [nullask-mask](https://github.com/nullask/nullask-mask) | Replaces real names with code names |
| [nullask-decoys](https://github.com/nullask/nullask-decoys) | Hides one request in a group |
| [nullask-mirror](https://github.com/nullask/nullask-mirror) | Calculates a swap price on your device |
| [nullask-mcp](https://github.com/nullask/nullask-mcp) | Gives all the tools to an AI agent |

Apache-2.0
