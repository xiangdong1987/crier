# Releasing

Day to day there is nothing to do: merge pull requests with conventional titles (`feat: …`, `fix: …`). release-please keeps a "chore(main): release x.y.z" PR open; merge it when you want a release.

## One-time setup

### npm

1. Publish the first version by hand (Trusted Publishing needs the package to exist):

   ```sh
   pnpm install && pnpm --filter crier-mcp build
   cd packages/mcp && npm pkg delete devDependencies && npm publish --access public
   git checkout package.json
   ```

2. On npmjs.com, open `crier-mcp` → Settings → Trusted Publisher → GitHub Actions: repository `xiangdong1987/crier`, workflow `release.yml`. From then on the release workflow publishes without a token. (Alternatively set an `NPM_TOKEN` repository secret.)

### Chrome Web Store

1. Register a developer account (one-time fee).
2. Take `crier-extension-<version>-store.zip` from a GitHub Release and create the listing.
3. Put the store's extension ID into `EXTENSION_IDS` in `packages/protocol/src/messages.ts`, so the daemon lets the store build pair by itself.
4. Later releases: upload the new `-store.zip` (automatic upload through the store API is planned).

### GitHub

- Branch protection on `main`: pull requests only, and require the `test` check from CI (already on).
- Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests" (already on).
- Release PR needs CI to run: create a fine-grained personal access token for this repository with **Contents** and **Pull requests** read/write, and save it as the repository secret `RELEASE_PLEASE_TOKEN`. Without it the release PR is opened by the default token, CI does not run on it, and the required `test` check blocks the merge.
