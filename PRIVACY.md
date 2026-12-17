# Crier privacy policy

Last updated: 2026-12-17

Crier is a Chrome extension plus a small program that runs on your own computer (`crier-mcp`). It has no server of its own, no account, and no analytics.

## What Crier handles

- **Drafts** that your own AI client (for example Claude Code, Codex or Cursor) sends to the local `crier-mcp` program: the text, title, community or source link of a post you may publish.
- **Page content you choose**: when you open a draft, Crier fills it into the compose box of X, Reddit or Xiaohongshu; after you post, it reads the page to find the link of your new post. When you right-click a post on X and choose "AI reply", Crier reads that post's link, author and text.
- **Images** your AI attached to a Xiaohongshu draft.

## Where it goes

- Everything stays on your computer. The extension talks only to `crier-mcp` on `127.0.0.1` (your own machine). Drafts and results are stored in `~/.crier` and in the extension's local storage.
- Crier never posts by itself and never sends anything to its developers or to any third party.
- **Right-click AI reply**: the post's text is given to the AI command on your computer that you set up (by default `claude -p`, your own Claude Code). That tool may send it to its AI provider under that provider's terms, exactly as if you had pasted the post into it yourself.

## What Crier does not do

- It does not sell or share data, does not use it for advertising, and does not collect browsing history, passwords or payment information.
- It does not read pages other than the posting sites it fills in, and only does so for the task you opened or the post you right-clicked.

## Deleting your data

Remove the extension to delete its local storage. Run `npx -y crier-mcp uninstall` and delete `~/.crier` to remove everything else.

## Contact

Open an issue at https://github.com/xiangdong1987/crier/issues.
