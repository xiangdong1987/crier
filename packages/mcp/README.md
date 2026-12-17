# crier-mcp

The local half of [Crier](https://github.com/xiangdong1987/crier): an MCP server your AI client talks to, and a small daemon on `127.0.0.1` that the Crier Chrome extension connects to. Your AI drafts posts; the extension fills them into X, Reddit or Xiaohongshu; you press send.

## Install

1. Install the Crier extension in Chrome.
2. Run:

```sh
npx -y crier-mcp setup
```

`setup` copies Crier to `~/.crier/app`, registers it with Claude Code, Codex and Cursor (whichever you have), starts it at login on macOS, and checks that the extension connects. Run it again to upgrade (`npx -y crier-mcp@latest setup`). `npx -y crier-mcp uninstall` removes it and keeps your task history.

Requires Node 20 or newer. MIT licensed.
