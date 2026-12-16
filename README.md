# Crier

Crier is a Chrome (MV3) side-panel extension for people who publish marketing posts by hand. It lists drafts from a backend you configure, and a "Go post" button opens the right compose page (X, Reddit, Xiaohongshu) and fills in the draft. You review and click send yourself. Crier then detects the published URL and reports it back to your backend.

## What it will never do

- It never clicks send, post or publish. A human always does that.
- It only touches tabs that it opened itself.
- It never stores your platform passwords. It does not read or handle platform logins at all.

## Supported platforms

| Platform | What Crier does |
| --- | --- |
| X | Fills the compose box; detects the published link automatically |
| Reddit | Fills title and body; detects the published link automatically |
| Xiaohongshu | Fills title and body; you paste the link back manually |
| V2EX / Hacker News | Copies the text to the clipboard and opens the submit page |

## Install locally

```sh
pnpm install
pnpm build
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select `.output/chrome-mv3`.

## Settings

Open the extension options page and fill in:

- **API base URL**: your backend, e.g. `https://your-backend.example.com`. The bundled source talks to `<base>/api/marketing`.
- **Dashboard URL**: where you log in to the backend's web dashboard (defaults to the API base URL).
- **Product**: which product's drafts to list.
- **Poll minutes**: how often the background worker checks for new drafts (1 to 60).

Host permissions for your backend and dashboard are requested when you save, so the extension ships with no broad access by default.

Login token: after you grant access to the dashboard origin, Crier registers a small content script there. When you are logged in to the dashboard in a normal tab, the script reads the dashboard's stored login token and hands it to the extension, which then uses it as a Bearer token for API calls. Crier never asks for your password. If the token is rejected, the badge shows an auth error until you log in to the dashboard again.

## Writing your own TaskSource

Crier is backend-agnostic. A backend is an implementation of the `TaskSource` interface in [`packages/extension/src/core/source.ts`](packages/extension/src/core/source.ts). A complete example adapter lives in [`packages/extension/src/sources/marketing-board/`](packages/extension/src/sources/marketing-board/).

```ts
interface TaskSource {
  listTasks(): Promise<Task[]>
  markOpened(id: string): Promise<void>
  reject(id: string, reason?: string): Promise<void>
  editText(id: string, body: string, title?: string | null): Promise<void>
  reportLink(id: string, url: string): Promise<void>
}
```

- `listTasks`: return the drafts to show (see `Task` in `packages/extension/src/core/task.ts`).
- `markOpened`: called when the user clicks "Go post".
- `reject`: the user discards a draft, optionally with a reason.
- `editText`: the user edited the text in the panel; persist the new body and optional title.
- `reportLink`: the published URL was detected (or pasted); record it.

Errors are signalled with three classes exported from the same file:

- `AuthError`: credentials missing or rejected; the UI prompts for login.
- `RejectedError`: the backend refused the request (for example the task is no longer valid).
- `NetworkError`: the backend could not be reached; the call is retried later.

## Development

```sh
pnpm test   # vitest, then the repository hygiene check
pnpm dev    # run WXT in dev mode with a reloading browser
```

## License

MIT. See [LICENSE](LICENSE).
