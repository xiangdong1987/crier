# Vault memory: a notes folder the local AI reads, and the outbox writes to

Status: approved 2026-12-19

## Why

The local AI that drafts replies and posts knows nothing about the owner. Asked to "find the Token Town link",
the post writer opened 22 guessed URLs and hit the 90 s timeout. Nothing that was posted is kept anywhere the
owner can build on. The owner keeps notes in a Markdown vault (Obsidian) and wants it to be the AI's memory:
read before drafting, and filled with what was posted.

## Goals

- Before every AI draft (right-click reply, side-panel post, AI polish) the prompt carries the owner's voice
  and facts from one notes folder.
- Every task that reaches `posted` (auto-detected, link typed, or marked done) becomes one Markdown note in that folder.
- The AI never searches for or guesses a link or fact it does not have; it leaves a `[placeholder]`.

## Non-goals and anti-goals

- No Obsidian plugin or API: plain files only, so any Markdown folder works.
- The AI gets no file tools. The daemon reads the two files and inlines them; nothing outside the folder is read.
- Nothing about one user's vault is hard-coded: path and file names are configuration.
- Without a configured folder, behaviour is exactly as before (except the no-guessing rule).

## Design

Config: `~/.crier/vault.json` `{ "dir": "/abs/path", "voice": "voice.md", "facts": "facts.md", "posted": "posted" }`.
Only `dir` is required; the others default as shown and are relative to `dir`. `crier-mcp vault <dir>` writes it,
`crier-mcp vault` prints it, `crier-mcp vault --off` removes it. The daemon reads it on every use (no restart).

Read: the voice file replaces `~/.crier/voice.md` when present (falls back to it otherwise). The facts file goes into
the prompt in its own `<facts>` block, described as true facts about the owner to use instead of searching.
Frontmatter is stripped; each file is capped at 8,000 characters.

Write: when a task transitions to `posted`, the daemon writes `<posted>/<YYYY-MM-DD>-<channel>-<kind>-<id8>.md`
with frontmatter (task id, channel, kind, agent, posted time, url, source url) and the posted text, the source
summary, and the polish points. A write failure is logged and never fails the posted ack. An existing file is not overwritten.

Polish points: `edit` gets an optional `points` (the points behind an AI-polished body that the human saved).
The daemon keeps them per task in `~/.crier/points.json` until the task ends.

## Rulings (builder's calls)

- Feature flag: none needed for reading/writing (daemon-only). `edit.points` is optional; an older daemon rejects
  unknown keys? No: zod objects strip unknown keys, so an older daemon simply drops them.
- Cap of 8,000 characters per file keeps prompts small and fast.
