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
| `make_decoys` | Hides one price request in a group of 2 to 64 | Reads the pools |
| `mirror_quote` | Calculates a swap price on your device | Reads the pools |

The two tools with network read the same nine Uniswap V2 pools on Ethereum each time. Set `NULLASK_RPC` to use your own RPC.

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
