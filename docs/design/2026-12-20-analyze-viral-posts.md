# Learn from viral posts

Status: approved 2026-12-20.

## Why

The owner wants more reach on X. Other people's viral posts show what works there: the hook, the
structure, the length, the tone. Crier should take apart posts the owner picks, write what it learned
into the notes folder, and have every post it writes afterwards follow those patterns.

## What the owner does

- On X, right-click a post and choose **"Learn from this post"**, or
- in the side panel, paste a post link into **"Learn from a post"**. The extension opens the link in a
  background tab, reads the post and closes the tab.

Either way a toast or panel message says where the note went, such as "Saved to notes: 拆解/2026-12-20-spacex-21343639.md".

## What happens

1. The extension reads the post: text, author, link, X's "translated from" label, and the counts X
   shows (the action bar's `role="group"` `aria-label`, e.g. "479 replies, 1801 reposts, 14143 likes,
   … 1636540 views").
2. It sends `analyze_post` to the daemon (feature `analyze_post`). The daemon answers `draft_accepted`
   and later `draft_done` with `note` (the note's path inside the folder) or `error`.
3. The daemon asks the local AI, with no tools, to take the post apart: hook, structure, length, tone,
   why it spread (given the counts), and what is reusable. The AI's answer is saved as a new note in
   `拆解/` (vault.json `analyses`; default `analyses/`), never overwriting.
4. A second AI call merges the new lessons into `发帖模式.md` (vault.json `patterns`; default `patterns.md`): keep what is
   there, add new patterns, mark conflicts. The previous version is first copied to
   `拆解/_previous-发帖模式.md`.
5. The post prompt (new posts and polish) reads `发帖模式.md` like the facts file and follows the
   patterns where they fit the notes. Replies do not use it.

Without a notes folder the daemon refuses with "set a notes folder first: crier-mcp vault <dir>".

## Non-goals

- No image analysis (text and counts only).
- No automatic search for viral posts: the owner picks them.
- The AI never posts, replies or likes.

## Approaches considered

- Entry: right-click only (cheapest, reuses the reply reader) or link only (what the owner asked for).
  Chosen: both; the link path opens a background tab and reuses the same reader.
- Lessons: merged automatically into one patterns file (chosen) or curated by hand.

## Left to the builder

Prompt wording, note frontmatter, the patterns file's starting shape, timeouts.
