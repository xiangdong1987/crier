# Chrome Web Store listing

Everything to paste into the Chrome Web Store developer dashboard. Package: `pnpm --filter crier-extension zip:store` → `packages/extension/.output-store/crier-extension-<version>-store.zip` (also attached to every GitHub Release). Images: `docs/store/`.

## Store listing

**Name:** Crier

**Summary** (max 132 characters):

> Your local AI drafts posts, you press send. Fills X, Reddit and Xiaohongshu compose boxes. Right-click an X post for an AI reply.

**Category:** Productivity (alternative: Social & Communication)

**Language:** English (add Chinese (Simplified) with the localized text below)

**Description:**

```
Crier is a local outbox for posts your AI writes.

Your AI client (Claude Code, Codex or Cursor) drafts posts and sends them to Crier on your own computer. Crier shows them in a side panel. Click "Go post" and it opens the right compose page on X, Reddit or Xiaohongshu with the draft filled in. You read it, edit it if you like, and press send yourself. When the post is up, Crier records its link so your AI knows what was published.

Right-click reply on X: right-click any post, choose "Crier: AI reply to this post", and a few seconds later the reply box is filled with a reply written by the AI on your machine. You still press send.

Xiaohongshu: images your AI attaches are uploaded for you; without images Crier makes a text cover.

What Crier never does
• It never posts by itself. Every post is sent by you.
• It has no server, account or analytics. It talks only to the Crier program on your own computer (127.0.0.1).
• It needs no API keys.

Setup (one command, needs Node 20+)
1. Install this extension.
2. Run: npx -y crier-mcp setup
It registers Crier with your AI clients, starts it at login on macOS, and the extension connects by itself.

Open source (MIT): https://github.com/xiangdong1987/crier
```

**Chinese (Simplified) summary:**

> 本地 AI 写帖子，你自己点发送。自动填好 X、Reddit、小红书的发帖框；在 X 上右键任意帖子，让 AI 帮你写回复。

**Chinese (Simplified) description:**

```
Crier 是给 AI 写的帖子用的「本地发件箱」。

你的 AI 客户端（Claude Code、Codex 或 Cursor）起草帖子，发到你电脑上的 Crier。Crier 在侧边栏列出草稿，点「去发」就打开对应的 X、Reddit 或小红书发帖页并填好内容。你看一眼、改一改，自己点发送。发出后 Crier 会记下链接，AI 也能知道发了什么。

X 右键回复：在任意帖子上右键，选「Crier：AI 回复这条」，几秒后回复框就填好了，由你本机的 AI 写。发送键还是你自己按。

小红书：AI 附带的图片会自动上传；没有图片时自动用文字配图做封面。

Crier 不会做的事
• 不会替你发帖，每一条都是你自己点的发送。
• 没有服务器、账号或统计，只跟你本机（127.0.0.1）上的 Crier 程序通信。
• 不需要任何 API Key。

安装（一条命令，需要 Node 20+）
1. 安装本插件。
2. 运行：npx -y crier-mcp setup

开源（MIT）：https://github.com/xiangdong1987/crier
```

**Images** (in `docs/store/`):
- Store icon 128×128 (artwork 96×96 with 16 px transparent padding, as the store asks): `store-icon-128.png`
- Screenshots 1280×800: `screenshot-1-outbox.jpg`, `screenshot-2-right-click.jpg`
- Small promo tile 440×280: `promo-small.jpg`

**Links:** Homepage `https://github.com/xiangdong1987/crier` · Support `https://github.com/xiangdong1987/crier/issues`

## Privacy practices tab

**Single purpose:**

> Fill posts drafted by the user's own local AI into the compose pages of X, Reddit and Xiaohongshu so the user can review and send them, and record the link of what was posted.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Keeps the pairing key for the user's local Crier program, the list of drafts and which drafts were already shown. |
| `sidePanel` | The side panel lists the drafts and is where the user opens, edits or skips them. |
| `alarms` | Reconnects to the local Crier program every 30 seconds when it was not running. |
| `notifications` | Tells the user when a new draft arrives, and shows a message when a page cannot. |
| `contextMenus` | Adds "Crier: AI reply to this post" to the right-click menu on X. |
| Host `x.com`, `twitter.com`, `www.reddit.com`, `creator.xiaohongshu.com` | Fills the draft into the compose box the user opened and detects the link of the post after the user sends it. |
| Host `www.v2ex.com`, `news.ycombinator.com` | These sites cannot be filled automatically; Crier copies the draft and shows a hint on the page. |
| Host `127.0.0.1` (ws, http) | Talks to the Crier program on the user's own computer, which holds the drafts. Nothing leaves the machine. |

**Remote code:** No, I am not using remote code.

**Data usage:** tick **Website content** only (post text read when filling, detecting the posted link, or drafting a right-click reply; processed on the user's computer). Then tick all three certifications (not sold, not used for unrelated purposes, not used for creditworthiness).

**Privacy policy URL:** `https://github.com/xiangdong1987/crier/blob/main/PRIVACY.md`

## After approval

The [listing](https://chromewebstore.google.com/detail/crier/miifppmoalhfofecegddgdjmgcfllcna) is live. Its ID (`miifppmoalhfofecegddgdjmgcfllcna`) is in `EXTENSION_IDS` in `packages/protocol/src/messages.ts`, so the store build pairs by itself. The ID does not change when a new version is uploaded.
