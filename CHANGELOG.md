# Changelog

All notable changes to **ProductionLine (`mogra`)** are documented in this file.

## [Unreleased]

## [0.5.0] - 2026-11-29

### Use this release

Same callers with `v0.5.0-<delivery>` tags. Rails products may pass a new optional secret, `MOGRA_PROBE_TOKEN` (add `MOGRA_PROBE_TOKEN: ${{ secrets.MOGRA_PROBE_TOKEN }}` to the caller's `secrets:`); without it nothing changes.

### Added
- **Settings check after deploy** (#19): with `MOGRA_PROBE_TOKEN` set as a GitHub secret and as a host variable, the deploy job asks the live app `GET /up/config` (header `X-Mogra-Probe`) which settings are missing and adds their **names** to the issue comment ("Missing settings: …", "Features off until set: …"). Values never leave the host: Railway's API can only read variables with their values, so the app reports names itself instead. The token goes only to HTTPS URLs and never follows redirects; names in the answer are filtered to well-formed variable names. The step never fails a deploy. The app-side contract is in the wiki (*Delivery: Rails → Deploy checks*), the Railway/Render skills and the Security Baseline; the Rails setup prompt shows how to create the token without displaying it.

## [0.4.0] - 2026-11-29

### Use this release

Same callers with `v0.4.0-<delivery>` tags; no secrets changed. **Behaviour change:** verified PRs that touch security-sensitive code now wait for a `mogra:approved` label instead of merging on their own (turn off with `gates.approval_for_sensitive_changes: false`). Rails apps should send `X-App-Revision` on `/up` so deploys can be confirmed by commit.

### Added
- **Approval gate for security-sensitive changes** (#18): a new `approval` job between verify and deploy. When a PR changes sign-in, sessions, permissions, roles, staff or impersonation code, payments, billing or webhooks, tokens, secrets, encryption, CSP or deploy config, it is labelled `mogra:needs-approval`, gets one comment per commit listing the files, and merges only after someone with write access adds `mogra:approved` after the latest commit (that label re-runs verification and the merge). Rules are keyword- and path-based (`src/approval-gate.mjs`), tests and docs never count, and a product can replace them with `approval.sensitive_paths` or turn the gate off. The local runner warns when a build touches such files and drops a stale `mogra:approved` when it pushes new commits.
- **Confirm the deployed commit** (#23): after a Railway deploy, `src/live-revision.mjs` reads `X-App-Revision` on the health path and compares it with the merge commit (retrying ~3 minutes while the host switches over). A mismatch no longer counts as deployed, so the chain waits. Without the header the line falls back to the health check and adds a notice. New Rails apps send the header from `config/initializers/app_revision.rb`; the Railway and Render skills say how.
- **Security Baseline** wiki page (#24): the access, sensitive-action, secrets, browser, data and dependency rules to copy into issues' acceptance criteria, marking which ones the line enforces itself. The Rails issue form starts with the core ones.

### Changed
- A `mogra:approved` label on a locally built PR starts the pipeline, like `mogra:built`. **Pages SPA products must update their caller's `if:`** (as in `templates/spoke/.github/workflows/mogra.yml`) when moving to v0.4.0, or a held PR can't be approved; Rails callers already pass every PR event.
- The Railway deploy step was restructured around the live revision check; the v0.3.0 fallback (a healthy app counts as deployed when Railway's status never settles) still applies when the app has no `X-App-Revision` header.

## [0.3.0] - 2026-11-29

Lessons from building JumpStart Pro Plus M7–M9 (impersonation, ops, i18n, accessibility, docs) end to end.

### Use this release

Same callers with `v0.3.0-<delivery>` tags (pages-spa, rails, rails-native); no secrets changed. Check out `v0.3.0` for local builds, then run `node src/local-runner.mjs refresh --repo OWNER/REPO` so open `mogra:built` PRs verify on the new tag.

### Added
- `local-runner refresh`: brings every open `mogra:built` PR up to date with `main` and relabels it, so PRs built before a pipeline upgrade verify on the new tag (this was a manual `gh pr update-branch` + relabel).
- The local runner finds the `claude` CLI on PATH or, on macOS, the newest copy inside the Claude desktop app; `MOGRA_CLAUDE_BIN` is now optional.
- The local runner warns when its version differs from the tag the product's workflow pins (the build would follow different rules from the GitHub verify job).
- Wiki page **Writing Issues**: issue size (~20 files), Files lists, what the line won't do, and how products should credit ProductionLine without documenting its internals.
- Verify (Rails) warns when a product carries more than one JavaScript lockfile; the production smoke check warns when production mail uses `delivery_method :test` (every email is dropped).

### Changed
- A failed local build (tests, a crash or a Claude usage limit) gives the issue its `mogra:next` label back and drops `mogra:active`, so `next` retries it. A usage limit is reported as such (builder exit code 75) instead of a bare "Command failed".
- `next` retries for ~30 seconds when no issue shows as `mogra:next` yet (a label added moments earlier can lag in GitHub's issue list).
- Each Claude pass reports its turns against the limit and warns when it goes over (`MOGRA_CLAUDE_MAX_TURNS`, default 80).
- Claude is told that the Gemfile is append-only (edits to existing gem lines are reverted), and the runner names any gem line it restored. Before, an issue asking for a version pin looped through every repair round.
- Setup prompts and the upgrade guide say that pushing a tag change needs the `workflow` scope.

### Fixed
- Railway deploys whose GitHub deployment status never leaves `in_progress` stalled the chain and left milestone epics open, although the release was live. After 15 minutes the deploy job now falls back to the app's health check and, when healthy, moves the chain on with a warning.

## [0.2.5] - 2026-11-29

### Fixed
- The Rails UI review failed PRs for "horizontal overflow at 320px" on non-HTML routes such as `/sitemap.xml`: the browser shows XML as a raw document tree, whose width says nothing about the app's layout. The reflow check now measures HTML responses only (`text/html`, `application/xhtml+xml`); other routes are still visited, screenshotted and checked for 5xx, and show "not HTML" in the PR summary. Found by JumpStart's sitemap (#121).

## [0.2.4] - 2026-11-29

### Fixed
- `verify-android-apk`'s "Read the project's Gradle version" step failed when the project has no `gradle-wrapper.properties`: under `bash -e`, `VERSION=$( [ -f … ] && … )` exits 1 instead of falling back to the default Gradle (8.11.1). A test now runs the step under `bash -e` with and without the file. Found by JumpStart's first Android build.


## [0.2.3] - 2026-11-29

### Fixed
- `verify-android-apk` failed before Gradle ran on GitHub's `ubuntu-26.04` runners: `android-actions/setup-android` installs the removed `tools` package by default. It now asks only for `platform-tools` (the image already ships the SDK; Gradle fetches the platform the project needs). Found by JumpStart's first Android build.


## [0.2.2] - 2026-11-29

### Added
- **Local Android builds.** `local-runner build|next` now takes `android-hotwire-native` issues: Claude Code works only in `clients/android/` with Android-specific rules (Kotlin, Gradle Kotlin DSL, Hotwire Native, JVM unit tests, clean lint). With a JDK and an Android SDK, the runner runs the same `gradle test lint assembleDebug` as GitHub; without them it checks the project files and the secret scan, and Gradle runs in the `verify-android-apk` job.

### Fixed
- `verify-android-apk` no longer needs a committed Gradle wrapper jar (a binary builders can't write): without it, the job sets up Gradle at the version `gradle-wrapper.properties` names and runs `gradle`. The debug APK artifact is named after the product (`<repo>-android-debug-apk`) instead of `jumpstart-android-debug-apk`.
- Android checks looked for Gradle files at the repository root instead of `clients/android/`.


## [0.2.1] - 2026-11-29

### Added
- **One-prompt setup per delivery:** [`setup/pages-spa.md`](setup/pages-spa.md) and [`setup/rails.md`](setup/rails.md). Paste one into Claude Code in a product repository: it asks a few questions, writes the workflow caller and `.mogra.yaml` from the release tag, applies settings and labels after confirmation, and guides token setup without tokens entering the chat.
- **`rails-native` delivery** (`mogra.yml@v0.2.1-rails-native`): Rails plus `verify-android-apk` and `verify-ios-xcode`, for when a Rails product starts its Hotwire Native clients.
- **Wiki** with per-delivery guides, how the line works, releases and upgrades, and troubleshooting; source in [`docs/wiki/`](docs/wiki/).
- README **About** section with the delivery table.

### Changed
- **One pipeline per kind of delivery, same file name, picked by the tag.** Every spoke calls `.github/workflows/mogra.yml`; a release tags it once per delivery: `@v0.2.1-pages-spa` runs intake → build → `verify-node-spa` → Pages deploy, and `@v0.2.1-rails` runs intake → build → `verify-rails-pg` → Railway/Render deploy. A product's Actions graph, secrets and permissions now hold only what its delivery needs: no skipped Rails, Android or iOS jobs on TodoMVC+. Intake fails with a clear error if a spoke's stack or deploy target needs a different delivery.
- The pipelines are built from shared job fragments in `pipelines/` by `scripts/build-pipelines.mjs`; `--release vX.Y.Z` creates the per-delivery tags (on commits off every branch). `mogra-sdlc.yml` stays on `main`, generated from the same fragments with every job, for spokes not yet moved to a delivery tag; it is deprecated.
- Spoke templates pin `mogra.yml@v0.2.1-pages-spa` and `mogra.yml@v0.2.1-rails` (with matching `control_plane_ref`) and pass only the secrets their delivery declares.

### Security
- Only issues written by someone with write access (`OWNER`, `MEMBER`, `COLLABORATOR`) start the line. Before, anyone could open an issue on a public spoke; with cloud builds its text became the builder's prompt, and the result was verified, auto-merged and deployed. The local runner already required the owner.

### Fixed
- Pages portal linked stacks to the wrong PRs and CI times: `#3` matched `(#30)` and `#2` matched `(#29)`. Issues, PRs and runs are now linked by the exact `mogra/issue-<N>-<stack>` branch, and each card shows the stack's latest issue.
- Pages portal printed `[object Object]` for every stack description since stack profiles became objects in v0.2.0.
- Pages portal showed every stack the control plane supports (including Rails and Hotwire Native) with made-up issue numbers; it now shows only the stacks the product has on disk or in its issues, and "No issue yet" instead of an invented number.
- The local secret scan no longer fails when a build deletes a tracked file (e.g. `src/style.css` → `src/styles.css`): deleted paths still listed by `git ls-files` are skipped before `rsync` copies the files to scan. This cost Vue's TodoMVC+ build a repair round.
- Local builds take a per-issue lock (`~/.mogra/locks/<owner>__<repo>-<issue>.lock`), so a second `local-runner build|next` for the same issue fails fast instead of resetting the worktree under the first; locks left by a stopped process are taken over. `next` also claims its issue (removes `mogra:next`) before cloning, so a second `next` started meanwhile no longer picks the same issue.
- Locally built PRs on a GitHub Pages spoke now deploy. A `pull_request` run deploys from `refs/pull/N/merge`, which the `github-pages` environment rejects, so the whole deploy job (merge included) was refused. The PR run now merges without an environment and starts a `repository_dispatch` run on `main` (with the issue in its payload) that builds and deploys Pages, comments on the issue and advances the sub-issue chain.

## [0.2.0] - 2026-11-28

### Added
- Three new stacks: `rails8-pg-hotwire` (Rails 8 + PostgreSQL + Solid Stack + Hotwire + Tailwind CSS v4), `android-hotwire-native` (`clients/android`), and `ios-hotwire-native` (`clients/ios`). Each stack profile now declares `runtime`, `layout`, `verifyProfile`, and `defaultAgent`.
- `outcome.mode: incremental-feature` delivery mode (alongside the default `greenfield-stack`) and `outcome.capabilities` for loading extra skills into a spoke's agents.
- `src/incremental-builder.mjs`: repo-context-aware patch builder with protected-path deletes and stack-specific verify/repair loops (Minitest + RuboCop + Brakeman, Gradle `test lint assembleDebug`, `swift test`).
- Agents `rails-fullstack-builder` and `mobile-native-builder`; skills `rails-multi-tenant-security`, `quantumblack-rails-ui`, `render-free-tier-ops`, and `hotwire-native-mobile`.
- `deployment.target: render | mobile-release` with `deployment.render.{region,health_path,service_name}`; Render deploy hook + `/up` health polling in the deploy job.
- Per-profile verify jobs in `mogra-sdlc.yml`: `verify-node-spa`, `verify-rails-pg` (Postgres service, Brakeman, bundle-audit, CycloneDX Ruby SBOM), `verify-android-apk` (debug APK artifact), `verify-ios-xcode` (macOS runner).
- Issue routing from `android`/`ios` (`mobile:*`) labels and `feat(android)`/`feat(ios)` title prefixes; `plan-agent --stack` picks the stack's default agent.
- `deployment.target: railway` (Railway free plan + Neon free Postgres, no credit card, never billable): `deployment.railway.{health_path,service_name}`, `RAILWAY_APP_URL` health polling in the deploy job, `railway.toml` written by the Rails bootstrap (Dockerfile build, `/up` health check, sleep when idle), and the `railway-neon-free-tier-ops` skill.
- Rails issues can list allowlisted generators under `### Generators` (`authentication`, `model`, `migration`, `controller`, `mailer`, `job`, `channel`, `stimulus`; arguments validated, no shell). mogra runs them before the model, drops generated migrations for tables that already exist, and treats the application files a generator creates as read-only for that run (model edits to them are ignored; generated tests stay editable), so the model builds around known-good code. The spoke-rails feature template gains a Generators field. The route check fails only on missing controllers; missing actions (404) are warnings.
- Sub-issue chains: parent issues labelled `mogra:epic` are never built, sub-issues labelled `mogra:queued` wait when opened, and after a sub-issue merges and deploys the deploy job (`src/sub-issue-chain.mjs`) starts the next open leaf issue in the roadmap -> milestone -> issue tree, closing finished milestone epics and pausing at a milestone without sub-issues.
- Cross-stack UI contract for TodoMVC+: every generated stack renders the same DOM skeleton (`main.todoapp`, `.todo-item`, `.todo-filters`, …) styled from one `src/styles.css` with shared QuantumBlack light tokens and an opt-in `data-theme="dark"`. The builder prompt carries the contract and `collectStaticIssues` enforces it, and also rejects placeholder stubs (Undo wired to `alert()`, no-op Export/Import, token tests).
- `mogra:regenerate` label (with `mogra:run`): rebuilds an existing TodoMVC+ stack from scratch on a fresh branch; the label is cleared once the PR opens.
- Shared fallback theme for TodoMVC+ on Pages: the deploy links a framework-neutral light theme (`src/themes/todomvc-qb-light.css`, via `src/pages-theme.mjs`) into each built stack not yet on the UI contract, so the showcase looks consistent while stacks are brought over. It replaces the React-only theme that overwrote `react19-ts-vite`'s `src/index.css`, and never edits stack source.
- `templates/spoke-rails/`: Rails 8 spoke template (`.mogra.yaml`, workflow caller, CodeQL, Dependabot, issue templates), defaulting to Railway + Neon, with a setup guide covering secrets, repo settings, Neon/Railway, and mobile clients.

### Changed
- `rails-fullstack-builder` no longer always loads `render-free-tier-ops`; the host skill comes from `outcome.capabilities`. The deploy job's health path is read from the active target (`deployment.<target>.health_path`).
- `verify-and-security` split into the per-profile verify jobs; `deploy-pages` replaced by a unified `deploy` job.
- Incremental-feature issues keep their original title (no `[stack]` suffix); metadata table adds a Delivery / Deploy row when non-default.
- `config.validateConfig` rejects unknown `outcome.mode` and `deployment.target`; `mergeConfig` no longer deep-merges into arrays.
- `yaml-lite` parses block sequences under nested keys (e.g. `outcome.capabilities:` followed by `- item`).
- `run-agent.sh` resolves the working directory from the stack layout (`repo-root`, `subpath`, `stacks/<id>`) and routes incremental runs to the incremental builder.

### Fixed
- Empty `rails8-pg-hotwire` repos are bootstrapped deterministically with `rails new` (`scripts/bootstrap-rails.sh`: PostgreSQL, esbuild, Tailwind, no Kamal/CI files) before the builder agent runs, instead of the model hand-writing framework files.
- Bootstrapped Rails apps encrypt `config/credentials.yml.enc` with the spoke's `RAILS_MASTER_KEY` secret instead of a key generated (and lost) on the runner. The key is passed only to the bootstrap, deleted from the working tree afterwards, and never committed; the bootstrap fails fast when the secret is missing or malformed.
- Rails builder checks and `verify-rails-pg` now fail when `bin/rails` / `config/application.rb` are missing or Minitest reports 0 runs (previously `rails test` outside an app printed `rails new` help and passed). The builder also runs bundler-audit, and yarn-based apps are audited for high-severity advisories.
- Rails changes are rejected (builder loop and `verify-rails-pg`) when a route points at a missing controller or action (`scripts/rails-route-check.rb`), and the builder rejects behaviour changes (controllers, models, jobs, mailers, `lib/`, routes) that come without test changes; view, style and helper changes are covered by the smoke check and UI review instead. Model `Gemfile` edits can only add gems: existing gems and the `gem "rails"` pin are kept even when the model returns a truncated `Gemfile`.
- The Rails builder auto-corrects RuboCop offenses (`rubocop -A`) before checking, instead of spending model repair rounds on style, and allows 6 repair rounds by default (`MOGRA_REPAIR_ROUNDS`).
- Production smoke check (`scripts/rails-production-smoke.rb`, builder loop and `verify-rails-pg`): boots the production configuration, fails when production mail would use SMTP to localhost, and requests every parameterless GET route, failing on any 5xx. Tests only exercise the test environment, so this catches production-only errors (sign-up returned 500 because confirmation mail tried SMTP on localhost:25).
- Issues can limit the model to listed paths under `### Files` (paths or globs; `*` within a folder, `**` across folders); writes and deletes elsewhere are ignored. Keeps small fixes from rewriting working code.
- UI review in `verify-rails-pg` (`scripts/ui-review.mjs`): boots the production app behind a local HTTPS proxy, screenshots every page at 1280px and 320px signed out and signed in (throwaway review account), fails on horizontal overflow at 320px, uploads a `ui-review` artifact, and comments a summary table on the PR. The production smoke check now also fails when the home page's stylesheet or scripts are not served (an env-gated `public_file_server` left the live app unstyled).
- `mckinsey-light-rails-ui` skill: light-only, McKinsey-inspired editorial UI for Rails views (no brand assets); UI skills are now chosen per spoke via `outcome.capabilities`.
- Quality-first free tier for incremental builds: rotate across the stronger Flash models (separate free quotas) and wait out rate limits (30/60/120 s) instead of falling back to Flash-Lite, which repeatedly broke working code; a clear 'quota exhausted, re-run after the reset' error when all are limited. `MOGRA_ALLOW_LITE=1` restores the Lite fallback. Prompts forbid tests on CSS classes or element counts.
- Local builds (`runtime.build: local`): `src/local-runner.mjs build|next` builds an issue on your machine with Claude Code (`src/claude-provider.mjs`: checkpoint, revert disallowed changes, append-only Gemfile, same checks), pushes one commit and opens a PR labelled `mogra:built`; GitHub verifies it (no AI key needed), merges, deploys, and the chain labels the next issue `mogra:next`. Only owner-opened issues and same-repo owner PRs are processed. Works for `rails8-pg-hotwire` incremental features and for the TodoMVC+ Node stacks, where Claude may change only `stacks/<stack>/` and mogra runs the TodoMVC+ static gate (UI contract, no stubs) and the `verify-node-spa` checks locally (install, typecheck, lint, unit tests, Playwright e2e unless `MOGRA_SKIP_E2E=1`, build, `npm audit`, Gitleaks).
- Model output can no longer overwrite lockfiles (`Gemfile.lock`, `yarn.lock`, `package-lock.json`), `db/schema.rb`, or the bootstrap's Solid migration.
- Repair prompts keep the error message: library backtrace frames are dropped and long output keeps head and tail (previously only the last 5,500 characters, which cut off the exception). The Rails check unfreezes the bundle so gems the model adds to the `Gemfile` update `Gemfile.lock`, keeps the existing `gem "rails"` pin, ignores model writes to `.bundle/`, and recreates the test database from the migrations each round (re-dumping `db/schema.rb`, so it cannot drift from the migrations production runs), and prompts note that Minitest 6 has no `stub`/`minitest/mock`.
- Rails spokes deploying to Render or Railway + Neon are bootstrapped for a single `DATABASE_URL` (`scripts/rails-single-db.rb`): Solid Cache/Queue/Cable tables move into a regular migration on the primary database instead of three extra databases the free plan lacks.
- Generated `bin/*` and `*.sh` files are written executable, and `verify-rails-pg` fails before merge if `render.yaml` exists but `bin/render-build.sh` is not executable.
- Ruby version comes from the spoke's `.ruby-version` (else latest 3.4) instead of a pinned 3.4.5 that ubuntu-26.04 runners lack.
- Issue titles already in Conventional Commit form are used as-is for the commit and PR title (no `feat(<stack>): feat(core): ...`).

## [0.1.0] - 2026-11-25

### Added
- Convention-first configuration engine (`mogra.yaml`, `schemas/mogra.schema.json`, `src/conventions.mjs`, `src/config.mjs`).
- GitHub Issue stack router (`src/issue-router.mjs`) supporting `react19-ts-vite`, `vue3-ts-vite`, `svelte5-ts-vite`, `angular-ts`, and `solid-ts-vite`.
- Six SDLC agents (`agents/registry.yaml`) and seven modular `SKILL.md` capability packs covering WCAG 2.2 AA+ `320px` reflow, modern CSS, local-first resilience, OWASP security hardening, Playwright + `axe-core` verification, and evidence-first reporting.
- Pluggable multi-harness runner (`scripts/run-agent.sh`) supporting `gemini-cli` (Free Tier Flash-Lite ready), `antigravity`, `claude-code`, `codex`, `goose`, `openhands`, and `aider`.
- Reusable GitHub Actions workflows (`mogra-sdlc.yml`, `mogra-dispatch.yml`) with least-privilege permissions, protected-path enforcement, Gitleaks CLI secret scanning, CycloneDX SBOM generation, auto-merge, and GitHub Pages deployment.
- Dedicated documentation (`README.md`, `agents/README.md`, `harnesses/README.md`, `skills/README.md`, `templates/spoke/README.md`) with Mermaid architecture and loop diagrams.

[Unreleased]: https://github.com/rajeevkannav/ProductionLine/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/rajeevkannav/ProductionLine/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/rajeevkannav/ProductionLine/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/rajeevkannav/ProductionLine/releases/tag/v0.1.0
