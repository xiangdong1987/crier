# Side-panel X composer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An X icon in the side panel opens a "Write an X post" dialog: paste screenshots and a direction, AI polish, edit or rewrite, then "Post on X" opens X's compose page with the text and the original screenshots already in. The human presses Post.

**Architecture:** The dialog (Vue, side panel) re-encodes AI copies of the images and asks the background (`compose:draft`) to draft through the existing `conn.draftPost`; a small background module resolves that request on the matching `draft_done`. "Post on X" (`compose:open`) has the background open `https://x.com/compose/post` and send the content script `crier:composeLoad` with the text and the original images, which it fills and attaches through the composer's file input.

**Tech Stack:** Vue 3 + @vue/test-utils (side panel), WXT MV3 background/content scripts, vitest + jsdom.

**Spec:** `docs/design/2026-12-18-x-compose-ai.md` — its "Addendum: the side-panel composer" section. Builds on branch `feat/x-compose-ai` (right-click composer already built and reviewed).

## Global Constraints

- The human always presses Post; nothing here clicks X's Post button.
- No daemon or protocol change: drafting goes through `conn.draftPost({ id, notes, images })` and `draft_done`.
- AI copies: at most 4 images, JPEG ≤ `POST_IMAGE_MAX_B64` via the existing `fitImage` (import constants from `@crier/protocol/limits` in anything that ships in a content script).
- Images attached on X are the original files (png / jpeg / webp). GIF and video are refused in the dialog.
- Drafts from the panel get the same 100 s pending expiry as the right-click (`no answer from the local AI`).
- Copy (en / zh), verbatim:
  - `composeOpenDialog` (X icon title): `Write an X post` / `写 X 帖子`
  - `composeTitle`: `Write an X post` / `写 X 帖子`
  - `composeAddImages`: `Paste, drop or add screenshots (up to 4)` / `粘贴、拖入或添加截图（最多 4 张）`
  - `composeNotesPlaceholder`: `What is the post about? A few words or links` / `大概想发什么？几句话或链接`
  - `composePolish`: `AI polish` / `AI 润色`
  - `composeRewrite`: `Rewrite` / `重写`
  - `composeResult`: `Your post (you can edit it)` / `润色结果（可直接改）`
  - `composePostOnX`: `Post on X` / `去 X 发`
  - `composeImageType`: `Only PNG, JPEG or WebP images` / `只支持 PNG、JPEG 或 WebP 图片`
  - `composeOpenedX`: `Opened X with your post. Check it, then press Post.` / `已在 X 打开并填好，检查后自己点发帖`
  - `composeCopiedX`: `Opened X; your post is on the clipboard, paste it there` / `已打开 X，帖子已复制，请粘贴`
  - Errors reuse `composeEmpty`, `composeUpdate`, `composeFailed` (`{msg}`).
- Work on branch `feat/x-compose-ai`; never commit to `main`; never push.

## Review Focus

1. Pasting a non-image or a GIF → `composeImageType` shown, nothing added (Task 3 test `refuses gif and non-images`).
2. Closing the panel or the dialog while drafting → the late result is ignored, no error (Task 2 test `a draft nobody waits for is dropped`).
3. X's composer not ready in time on the new tab → clipboard fallback, the dialog says `composeCopiedX` (Task 2 test `falls back to copy`).
4. Offline or old daemon → message inside the dialog, polish button usable again (Task 3 tests).
5. Rewrite sends the same notes and images again and replaces the result (Task 3 test `rewrite`).

---

### Task 1: Shared image encoder and file attaching (content side)

**Files:**
- Create: `packages/extension/src/core/imageEncode.ts`
- Modify: `packages/extension/src/entrypoints/platforms.content.ts` (use the shared encoder; handle `crier:composeLoad`)
- Modify: `packages/extension/src/content/composer.ts` (+ test)

**Interfaces:**
- Produces:
  - `encodeForAi(blob: Blob, doc?: Document): Promise<string | null>` — the existing `encodeImage` body (createImageBitmap → white canvas → `fitImage` → `bitmap.close()`), taking a Blob; `platforms.content.ts` keeps `encodeImage(url)` as `fetch(url).blob()` + `encodeForAi`.
  - `attachFiles(root: Element, files: File[], makeList?: (files: File[]) => FileList): boolean` in `composer.ts` — finds `input[type="file"]` in `root`, sets `input.files = makeList(files)` (default: a `DataTransfer`), dispatches `change` (bubbles); false when there is no input or `files` is empty.
  - `waitForComposer(doc: Document, timeoutMs: number): Promise<{ box: HTMLElement; root: Element } | null>` — polls (every 250 ms) for a textarea inside `[role="dialog"]` that `findComposer` accepts, else any `findComposer`-accepted textarea; null on timeout.
  - Content message `{ type: 'crier:composeLoad', text: string, images: { name: string; type: string; data: string }[] }` (base64 originals) → `true` (filled and attached) | `'copied'` (composer never appeared or fill failed; text copied) | `false`.

- [ ] **Step 1: Write the failing tests** in `composer.test.ts`:
  - `attachFiles sets the files and fires change` — fixture root with `input[type=file]`; `makeList` fake returns a marker object; assert `input.files` is that marker (define via `Object.defineProperty` if jsdom refuses assignment) and one `change` event fired.
  - `attachFiles returns false without an input or files`.
  - `waitForComposer finds the dialog composer` — add the dialog textarea after 300 ms (fake timers); resolves with it, preferring the one in `[role=dialog]` over the home box.
  - `waitForComposer gives up` — resolves null after the timeout.
- [ ] **Step 2: Run** `pnpm --filter ./packages/extension exec vitest run src/content/composer.test.ts` — FAIL.
- [ ] **Step 3: Implement** the three functions, move the encoder to `core/imageEncode.ts`, and wire `crier:composeLoad` in `platforms.content.ts` (x.com only): `waitForComposer(document, 15_000)` → `fillComposer` → decode images to `File`s (`new File([bytes], name, { type })`) → `attachFiles`; on any failure copy the text and answer `'copied'`.
- [ ] **Step 4: Run** the same — PASS; `pnpm --filter ./packages/extension build` and note `platforms.js` size (must stay under 35 kB).
- [ ] **Step 5: Commit** `feat(extension): load a post with images into X's compose page`

### Task 2: Background `compose:draft` and `compose:open`

**Files:**
- Create: `packages/extension/src/background/panelCompose.ts` (+ test)
- Modify: `packages/extension/src/background/messages.ts` (two message types, extension-page only), `packages/extension/src/entrypoints/background.ts` (wiring; `onDraftDone` also feeds this module)

**Interfaces:**
- Consumes: `conn.draftPost`, `conn.supports`, `conn.state`, `FEATURE_DRAFT_POST`, `DraftDone`.
- Produces: `createPanelCompose(d: PanelComposeDeps)` returning
  - `draft(req: { notes: string; images: string[] }): Promise<{ ok: true; body: string } | { ok: false; error: 'empty' | 'update' | string }>`
  - `onDone(m: DraftDone): void`
  - `open(req: { text: string; images: { name: string; type: string; data: string }[] }): Promise<{ ok: true; filled: true } | { ok: true; filled: false } | { ok: false; error: string }>`
  ```ts
  interface PanelComposeDeps {
    connected(): boolean; supports(f: string): boolean
    draftPost(req: { id: string; notes: string; images: string[] }): Promise<{ ok: true } | { ok: false; error: string }>
    openTab(url: string): Promise<number | undefined>
    load(tabId: number, req: { text: string; images: { name: string; type: string; data: string }[] }): Promise<true | 'copied' | false>
    setTimer(fn: () => void, ms: number): () => void
    newId(): string
  }
  ```
  `draft`: empty notes and no images → `{ok:false,error:'empty'}`; connected without the feature → `'update'`; otherwise `draftPost`, then resolve on the matching `draft_done` (`ok && body` → `{ok:true, body}`; else the error), or after 100_000 ms with `no answer from the local AI`. `open`: `openTab('https://x.com/compose/post')`, then `load` (retry `load` every 500 ms for up to 10 s while it rejects — the content script may not be injected yet); `true` → `filled: true`, `'copied'` → `filled: false`, else `{ ok:false, error:'could not open X' }`.
  Messages: `{ type: 'compose:draft', notes, images }` and `{ type: 'compose:open', text, images }` in `Msg`, both in `EXTENSION_PAGE_ONLY`.

- [ ] **Step 1: Write the failing tests** (`panelCompose.test.ts`): `draft resolves with the body`; `draft maps refusal and failure`; `empty` and `update` cases (no `draftPost` call); `a draft that never answers times out`; `a draft nobody waits for is dropped` (a `draft_done` with an unknown id is ignored, no throw); `open fills X`; `open retries until the page answers`; `falls back to copy` (`load` → `'copied'` → `filled:false`); in `messages.test.ts`: both types refused from a content-script sender.
- [ ] **Step 2: Run** `pnpm --filter ./packages/extension exec vitest run src/background` — FAIL.
- [ ] **Step 3: Implement** and wire (`load` → `browser.tabs.sendMessage(tabId, { type: 'crier:composeLoad', ...req })`).
- [ ] **Step 4: Run** same — PASS.
- [ ] **Step 5: Commit** `feat(extension): background drafts and opens posts for the side panel`

### Task 3: Side-panel X icon and dialog

**Files:**
- Create: `packages/extension/src/sidepanel/ComposeDialog.vue`, `packages/extension/src/sidepanel/ComposeDialog.test.ts`
- Modify: `packages/extension/src/sidepanel/App.vue` (X icon button in the top bar, shown when set up; opens the dialog), `sidepanel/icons.ts` (X glyph), `sidepanel/styles.css`, `i18n/en.ts`, `i18n/zh.ts`

**Interfaces:**
- Consumes: `send({ type: 'compose:draft', notes, images })`, `send({ type: 'compose:open', text, images })` from Task 2; `encodeForAi` from Task 1 (injected as a prop or module mock so tests need no canvas).
- Produces: `<ComposeDialog @close>`. State: `images: { file: File; url: string }[]` (object URLs revoked on remove/close), `notes`, `result`, `busy`, `error`, `info`.

Behavior: paste (`paste` event on the dialog), drop, or a file picker (`accept="image/png,image/jpeg,image/webp"`) add images up to 4; others → `composeImageType`. Each thumbnail has a remove ×. **AI polish** (disabled while busy, shows the glowing-style spinner): encode AI copies with `encodeForAi` (skipped ones are dropped), `compose:draft`; on `{ok:true}` show the editable result textarea plus **Rewrite** and **Post on X**; `error:'empty'` → `composeEmpty`, `'update'` → `composeUpdate`, other → `composeFailed`. **Rewrite** repeats with the same notes and images and replaces the result. **Post on X**: originals as `{ name, type, data: base64 }`, `compose:open` with the (edited) result text; `filled:true` → `composeOpenedX` then clear and close after 1.5 s; `filled:false` → `composeCopiedX` (keep the dialog); error → `composeFailed`.

- [ ] **Step 1: Write the failing tests** (`ComposeDialog.test.ts`, mock `./api` like `App.test.ts`, mock the encoder to return `'QQ=='`): `adds pasted images, at most 4`; `refuses gif and non-images`; `polish sends notes and AI copies and shows the result`; `rewrite sends again and replaces the result`; `shows update and offline errors and lets you retry`; `post on X sends the edited text and original images`; `copied fallback keeps the dialog open`. In `App.test.ts`: `X icon opens the dialog` (not shown while setup is needed).
- [ ] **Step 2: Run** `pnpm --filter ./packages/extension exec vitest run src/sidepanel` — FAIL.
- [ ] **Step 3: Implement**, matching the side panel's existing styles (dark brand look, existing button classes); the dialog is an overlay inside the panel.
- [ ] **Step 4: Run** `pnpm test` at the root — PASS (typecheck, all packages, smoke, hygiene).
- [ ] **Step 5: Commit** `feat(extension): write an X post from the side panel`

### Task 4: Live check and docs

- [ ] **Step 1:** `pnpm --filter ./packages/extension build`; the owner reloads the extension.
- [ ] **Step 2:** The owner opens the side panel → X icon → pastes two screenshots and a line → AI polish → edits a word → Post on X. Expected: X compose opens with the text and both screenshots; Post enabled. Never press Post on the owner's behalf. Also try Rewrite, and the right-click entry once more.
- [ ] **Step 3:** README: mention the side-panel X composer next to the right-click one; `pnpm test`; commit `docs: side-panel X composer`.
