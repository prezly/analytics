# Prezly Analytics

This is a monorepo for analytics packages used by Prezly products, based on [analytics-next] by Segment. All of the packages are builded on top of the native Segment API, and provide plug-and-play solutions to use them in your websites or applications that rely on Prezly Analytics.

See individual package READMEs for more information:

- [@prezly/analytics-nextjs](./packages/analytics-nextjs#readme)

## Development

The repository uses [pnpm](https://pnpm.io) workspaces. The pnpm version is pinned in the `packageManager` field of `package.json`, and the Node version in `.nvmrc`. Node 22.13 or later is required.

```Shell
nvm use
corepack enable
pnpm install
```

Common commands, run from the repository root:

- `pnpm build` builds `@prezly/analytics-nextjs`.
- `pnpm lint` runs ESLint.
- `pnpm typecheck` type checks the package sources.
- `pnpm test` runs the Jest tests.
- `pnpm check` runs lint, type check and tests.

CI installs with `pnpm install --frozen-lockfile`. Commit `pnpm-lock.yaml` whenever dependencies change.

## Publishing releases

Releases use the manually dispatched [Publish Analytics workflow](https://github.com/prezly/analytics/actions/workflows/publish.yml).
Local publishing through Lerna is retired. Keep account 2FA enabled: CI authenticates with npm trusted publishing (OIDC), without a personal npm token or an interactive OTP.

### One-time setup

1. Create the GitHub environment **`npm`** in `prezly/analytics`. Restrict deployment branches to **`main`**, and configure required reviewers if available. The workflow also restricts execution to that branch.
2. Merge `.github/workflows/publish.yml` through a reviewed PR before configuring npm. The workflow uses GitHub-hosted runners, Node 24, npm 11.15.0 (OIDC requires at least 11.5.1), and `id-token: write`. The publishing job has only `contents: read`. A separate follow-up job has `contents: write` to create the release Git tag and GitHub Release using GitHub's built-in workflow token, after publishing and verification succeed. That job checks out the same commit and runs the tag and release helpers without installing dependencies or running builds or tests. No `NPM_TOKEN` or `NODE_AUTH_TOKEN` secret is required.
3. On npm, open `@prezly/analytics-nextjs` Settings → Trusted Publisher → GitHub Actions. Use organization **`prezly`**, repository **`analytics`**, workflow filename **`publish.yml`** (filename only), and environment **`npm`**. Enable **Allow npm publish**. Leave **Allow npm dist-tag** disabled; this workflow sets the tag when publishing and does not retag existing versions.
4. Preserve unrelated existing trusted publishers. Create the connection close to the approved first release: npm currently requires the first successful publish within two days, otherwise the connection expires and must be recreated.

See [npm trusted publishing documentation](https://docs.npmjs.com/trusted-publishers/).

### Prepare reviewed versions

Bump the version in a PR. Run `pnpm exec lerna version <version> --no-git-tag-version --no-push`, which updates `lerna.json` and `packages/analytics-nextjs/package.json` and regenerates `packages/analytics-nextjs/src/version.ts`. Commit all three files. The workflow fails if they disagree, or if the build changes any committed file.
Include release notes in the PR. Do not use local release scripts to commit, tag, push or publish versions.
Versions are never changed by CI. A new release needs an unpublished committed version. `latest` rejects prerelease versions; use `next` for reviewed prereleases. Both channels publish only from `main`.

The package publishes `build/` and the non-test sources in `src/` (used by the source maps), plus `README.md`, `LICENSE` and `package.json`. The legacy `preview` dist-tag on npm (`3.0.0-alpha.4`) is not managed by this workflow.

### Validate and publish

1. Merge the reviewed version and workflow changes into `main`.
2. Open Actions → Publish Analytics → Run workflow. Select `main`, choose `latest` or `next`, and leave **dry_run=true**.
3. Inspect all checks, the job summary, and the `npm-release-<commit>-<attempt>` artifact. The release job checks that `lerna.json`, `package.json` and `src/version.ts` agree, builds with the frozen lockfile, runs lint, type checks and tests, packs using `pnpm pack`, checks the packed manifest and entry points, and installs the tarball in a fresh consumer directory with CommonJS and ESM smoke tests. It rejects source changes made by build scripts.
4. A dry run validates the tarball and reports an existing version without overwriting it. It runs `npm publish --dry-run` only for an unpublished version, because npm rejects existing versions even in dry-run mode. **Dry runs do not prove OIDC publishing authentication works.** If the version already exists with different contents or a different channel tag, a real release will stop before publishing. Prepare a reviewed version bump first.
5. Obtain explicit release approval for the commit, version and channel. Dispatch again with **dry_run=false** and the same channel, checking that the `main` commit is the one approved. Approve the environment deployment if required. The real run repeats all checks and publishes the validated tarball using `npm publish`.
6. The workflow verifies registry integrity and tags, then installs the exact published version in a fresh directory and checks CommonJS and ESM imports. Check this step before announcing success. After registry verification succeeds, the workflow creates an annotated Git tag matching the version (for example, `v4.3.2`) at the workflow commit. It then creates a GitHub Release with generated release notes: `latest` marks it as the latest release, while `next` marks it as a prerelease. Dry runs create neither Git tags nor GitHub Releases.

One repository-wide concurrency group serializes both channels and retries, with `cancel-in-progress: false`. Do not cancel an active publish or run a separate publisher alongside it. GitHub may replace older pending runs; select the intended commit before dispatching again.

### Recovery

A publish may succeed even if the workflow later fails during registry or consumer verification.

npm scans a new version before serving it, usually for a few minutes. The publish step waits up to 20 minutes for the registry to serve the published version. If that wait times out, the version is published: wait until `npm view @prezly/analytics-nextjs@<version>` shows it, then rerun.

1. Read the failing run's summary and retain its artifact, commit SHA and channel. Inspect registry versions before retrying; a network failure does not mean publishing failed.
2. Fix the npm trusted publisher mapping or environment setup if authentication failed. The connection must exactly match this repository, `publish.yml`, and `npm`. Do not add a personal token as a workaround.
3. Rerun **all jobs of the same workflow run**, keeping its original commit and channel. A previously published version is skipped only when the selected dist-tag matches and the registry tarball has the same contents as the rebuilt tarball: every file byte for byte, ignoring only the key order inside the dependency sections of `package.json`. The registry verification step also checks a skipped version.
4. If rebuilt contents differ, stop. Do not unpublish, overwrite, or bypass the comparison. Compare the retained artifact with the rebuild to diagnose the difference. Prepare a new reviewed version bump and release it normally.
5. Before publishing, the workflow checks that the release Git tag is absent or points to the same commit. It never moves an existing Git tag. If tag or GitHub Release creation fails after npm publication, fix the GitHub permission, tag-rule or API issue and rerun all jobs of the same run: the identical npm package is skipped and Git tag and release creation are retried. Existing release titles and notes are preserved; only the release flags are updated. An existing Git tag pointing elsewhere must be investigated before retrying.

A different existing dist-tag also stops recovery. Retagging or promoting an existing `next` version needs a separately approved process and is not performed by this workflow.

For local checks after building, use `node .github/scripts/release.mjs pack latest` and `node .github/scripts/release.mjs dry-run latest`. These use no publishing credentials. Real publication is guarded to run only in the manual `main` GitHub workflow. Artifacts are written to ignored `.release/`; npm installs use a temporary directory outside the workspace. Run `node --test .github/scripts/release-checks.mjs .github/scripts/release-tag-checks.mjs .github/scripts/github-release-checks.mjs` to test release safeguards without contacting npm or publishing.

----

Brought to you by [Prezly](https://www.prezly.com/?utm_source=github&utm_campaign=@prezly/analytics).

[analytics-next]: https://github.com/segmentio/analytics-next
