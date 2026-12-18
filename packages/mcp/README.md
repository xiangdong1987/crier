# crier-mcp

The local half of [Crier](https://github.com/xiangdong1987/crier): an MCP server your AI client talks to, and a small daemon on `127.0.0.1` that the Crier Chrome extension connects to. Your AI drafts posts; the extension fills them into X, Reddit or Xiaohongshu; you press send.

## Install

1. Install the Crier extension in Chrome.
2. Run:

```sh
npx -y crier-mcp setup
```

`setup` copies Crier to `~/.crier/app`, registers it with Claude Code, Codex and Cursor (whichever you have), starts it at login on macOS, and checks that the extension connects. Run it again to upgrade (`npx -y crier-mcp@latest setup`). `npx -y crier-mcp uninstall` removes it and keeps your task history.

## AI commands

- `CRIER_REPLY_CMD` (right-click replies) and `CRIER_POST_CMD` (right-click "AI write this post" in X's compose box) override the AI command the daemon runs. Each is a JSON array of strings; the default is `claude -p`.
- `CRIER_POST_CMD` receives one stream-json user message on stdin (screenshots plus the prompt) and must print stream-json, ending with a `result` event. The default allows only the WebFetch tool.
- The AI may open links in your notes with WebFetch, so the fetched pages can see what the AI asks for.

Requires Node 20 or newer. MIT licensed.
