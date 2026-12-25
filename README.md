# Crier

Crier lets your local AI draft marketing posts and hand them to you for posting. The AI pushes tasks through an MCP server; you review each one in a Chrome side panel, click "Go post", and send it yourself. Crier then reports the posted link and the final text back to the AI.

## What it never does

- It never clicks send, post or publish. A human always does that.
- It only touches tabs that it opened itself.
- It never stores your platform passwords. It does not read or handle platform logins at all.
- The background daemon listens on 127.0.0.1 only. Nothing leaves your machine except what you post yourself.

## How it works

```
 your AI client  <--stdio-->  crier-mcp  <--WebSocket-->  daemon  <--WebSocket-->  Chrome extension
 (Claude Code,               (MCP server,   /agent        (127.0.0.1,    /ext        (side panel; you
  Codex, Cursor)              6 tools)                     task outbox)               review and post)
```

- `crier-mcp` is the MCP server your AI client launches. On start it finds the local daemon or starts one in the background.
- The daemon is long-lived. It keeps the task outbox in `~/.crier` and talks to one paired extension.
- The extension shows pending tasks, opens the right compose page, fills in the draft, and detects the posted link where it can.

## Install

1. **Install the extension.** From the [Chrome Web Store](https://chromewebstore.google.com/detail/crier/miifppmoalhfofecegddgdjmgcfllcna), or download `crier-extension-<version>-dev.zip` from the [latest release](https://github.com/xiangdong1987/crier/releases/latest), unzip it, open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and select the unzipped folder.
2. **Run one command** (needs Node 20+):

   ```sh
   npx -y crier-mcp setup
   ```

   It copies Crier to `~/.crier/app`, registers it with Claude Code, Codex and Cursor (whichever you have), starts it at login on macOS, and checks that the extension connects. The extension pairs by itself; there is no code to type.

Upgrade: `npx -y crier-mcp@latest setup`. Remove: `npx -y crier-mcp uninstall` (your task history in `~/.crier` is kept).

### From source

```sh
pnpm install
pnpm build
```

Load `packages/extension/.output/chrome-mv3` unpacked as above, then run `node packages/mcp/dist/cli.js setup`. The development build's ID is fixed (`hffkcogcdjkdefihffnankihckimdpil`) because its manifest carries a pinned key; the Chrome Web Store build (`pnpm --filter crier-extension zip:store`) has no key and gets its ID from the store.

## Pair the extension

Nothing to do in most cases: once your AI client has started `crier-mcp` (see below), the extension asks the local daemon for a pairing code over `http://127.0.0.1` and pairs by itself. The daemon hands codes only to the Crier extension ID, only for requests addressed to `127.0.0.1`, and never while a paired extension is connected. After you press Disconnect in the settings, Crier does not pair by itself again until you pair by hand.

To pair by hand:

```sh
npx -y crier-mcp pair
```

The command prints a 6-digit code that is valid for 10 minutes and works once. Open the Crier side panel, choose Pair, and enter the code. Other commands: `unpair`, `status`, `daemon` (run the daemon in the foreground).

## Connect your AI

`setup` does this for you. To do it by hand instead:

Claude Code:

```sh
claude mcp add crier -s user -- npx -y crier-mcp
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.crier]
command = "npx"
args = ["-y", "crier-mcp"]
```

Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "crier": { "command": "npx", "args": ["-y", "crier-mcp"] }
  }
}
```

## Right-click reply (X)

On x.com, right-click a post and choose **Crier: AI reply to this post**. The daemon asks your local AI for a reply, stores it as a normal reply task, and opens the reply box filled in. You check it and press send yourself; the posted link is recorded as usual.

- The default command is `claude -p` with no tools (`--tools ""`), no saved session, no MCP servers and no settings hooks, so text in the post cannot make the AI do anything on your machine. It uses your Claude Code login.
- To use another AI, set `CRIER_REPLY_CMD` for the daemon to a JSON array, for example `["codex","exec","-"]`. The prompt is written to stdin and the reply is read from stdout. Generation times out after 60 seconds.
- Write your voice in `~/.crier/voice.md`: who you are, what you make, the tone, the language, and when it is fine to mention your product. Without it replies are short, helpful, not promotional, in the language of the post.
- Up to 2 replies are drafted at a time, and only one per post.

## Notes folder (memory)

Point Crier at a folder of Markdown notes, such as a folder in your Obsidian vault, and it becomes the AI's memory:

```bash
npx -y crier-mcp vault "/path/to/vault/Crier"
```

- **Read:** before every reply, post or AI polish, the daemon puts `voice.md` (who you are and how you write; it replaces `~/.crier/voice.md`) and `facts.md` (your links, product names, numbers) into the prompt. The AI uses those facts. When a link or fact is missing, it leaves a `[placeholder]` and does not go looking for it. Posts and AI polish also follow `patterns.md` (see below).
- **Write:** each task that ends up posted becomes one note in `posted/`. The note holds the text, where it was posted, what it replied to, and the AI polish points you used.
- **Learn:** on x.com, right-click a post that spread well and choose **Crier: learn from this post**, or paste its link into **Learn from a post** in the side panel. Your local AI takes it apart (hook, structure, length, tone, why it spread, reusable patterns) into a note in `analyses/`, then merges what it learned into `patterns.md`, keeping what is already there and marking conflicts. The previous `patterns.md` is kept as `analyses/_previous-patterns.md`. The AI only analyzes; it never replies or posts.
- File names can be changed in `~/.crier/vault.json` (`voice`, `facts`, `posted`, `analyses`, `patterns`). The AI gets no file access: the daemon reads only those files and writes only to `posted/`, `analyses/` and `patterns.md`. Use `crier-mcp vault` to see the current folder and `crier-mcp vault --off` to stop.

## Write a post in X's compose box

- On x.com, jot notes and paste screenshots in the post box, right-click inside it and choose **Crier: AI write this post**. Your local AI reads the notes, screenshots and links and replaces the notes with the post; you check it and press Post yourself.

## Tools

| Tool | What it does |
| --- | --- |
| `crier_push_tasks` | Push 1 to 20 draft posts. Returns one result per task: `{ok:true,id,duplicate}` or `{ok:false,reason}` |
| `crier_list_tasks` | List tasks, by default the unfinished ones (pending and opened) |
| `crier_get_results` | Get results changed after an optional `since` time |
| `crier_cancel_task` | Withdraw a task that is still pending or opened |
| `crier_render_cover` | Render a 1080x1440 Xiaohongshu cover locally with headless Chrome (layout `headline` or `steps`) and return its path for `images`. Needs Chrome, Chromium or Edge; set `CRIER_CHROME` to point at one |
| `crier_status` | Check whether the extension is paired and connected, and how many tasks are pending |

### Task fields

| Field | Required | Notes |
| --- | --- | --- |
| `channel` | always | `x`, `reddit`, `xiaohongshu`, `v2ex` or `hn` |
| `kind` | always | `reply` or `original` |
| `body` | always | Text to post, up to 10,000 characters |
| `title` | Reddit, Xiaohongshu, V2EX originals | Up to 300 characters |
| `community` | Reddit originals | Subreddit name; a leading `r/` is stripped |
| `sourceUrl` | replies | http(s) URL of the post being replied to |
| `sourceSummary` | no | Short summary shown to the human |
| `reason` | no | Why this is worth posting, shown to the human |
| `expiresAt` | no | ISO 8601 time; default 48 hours for replies, 7 days for originals |
| `externalId` | no | Your own id; pushing it again returns the existing task |

A task that fails these checks is rejected on its own with a reason; the rest of the batch still goes through.

### Result fields

`status`, `postedUrl`, `postedAt`, `finalBody` and `finalTitle` (the text actually posted, if the human edited it), `skipReason`, plus `id`, `externalId` and `updatedAt`.

### Task lifecycle

```
pending --> opened --> posted
   |           |
   |           +--> skipped
   +--> skipped
pending | opened --> expired | cancelled
```

Finished tasks are kept for 30 days and then cleaned up.

## Security model

- Pairing: `pair` creates a one-time code (10 minutes). The extension redeems it from its own origin and receives a 32-byte random key. The daemon stores only a SHA-256 hash of the key. Pairing again replaces the previous extension; only one extension is paired at a time.
- Extension connections (`/ext`): once paired, the WebSocket `Origin` must equal `chrome-extension://<paired extension id>` and the first message must carry the key; before pairing, a valid one-time code is required. Anything else is closed.
- AI connections (`/agent`): require `Authorization: Bearer <local token>` and are refused if the request has an `Origin` header. The token lives in `~/.crier/daemon.json` with file mode 600. Browsers always send `Origin` on WebSocket connections and cannot set `Authorization`, so no web page can reach the daemon.
- The daemon binds 127.0.0.1 only. Default port is 47621; if it is busy, the next 9 ports are tried, and the extension tries the same ones.

## Data files

Everything lives in `~/.crier` (directory mode 700):

| File | Content |
| --- | --- |
| `daemon.json` | port, pid, protocol version, local token (mode 600) |
| `pairing.json` | paired extension id and key hash (mode 600) |
| `tasks.json` | the task outbox |
| `daemon.log` | daemon log |

Set `CRIER_HOME` to use another directory. `CRIER_PORT` changes the base port and is meant for tests and development only (1024 to 65525).

## Limitations

- macOS and Linux only.
- Not published on npm or the Chrome Web Store yet; run it from a checkout.
- Two `crier-mcp` builds with different protocol versions sharing one `~/.crier` will replace each other's daemon.
- Xiaohongshu post links cannot be detected automatically; you enter the link in the side panel.
- V2EX and Hacker News: Crier copies only the body and opens the submit page; type or paste the title yourself, then send.

## Development

```sh
pnpm test        # package tests, end-to-end smoke test, hygiene check
pnpm dev         # extension dev build with reload
node scripts/e2e-smoke.mjs
```

The smoke test starts a real `crier-mcp` and daemon in a temporary `CRIER_HOME`, plays the extension with a WebSocket client, and walks one task from push to posted result. It cleans up after itself.

## Releasing

Versions come from commit messages (`feat:` → minor, `fix:` → patch while below 1.0). [release-please](https://github.com/googleapis/release-please) keeps a release PR open on `main` with the next version and changelog; merging it tags `vX.Y.Z`, creates the GitHub Release, publishes `crier-mcp` to npm (with provenance) and attaches the extension zips (`-dev` to load unpacked, `-store` for the Chrome Web Store). See [RELEASING.md](RELEASING.md) for the one-time setup.

## Sponsor / Donate

Crier is free and open source. If it is useful to you, consider supporting the project:

- **[Buy Me a Coffee](https://buymeacoffee.com/xiangdong14)**: one-time or monthly support
- **Alipay (支付宝)**: scan the code

  <img src="docs/alipay.jpg" width="180" alt="Alipay donation QR code" />

## License

MIT
