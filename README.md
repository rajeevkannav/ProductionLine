<div align="center">

# ProductionLine (`mogra`)

**Turn GitHub Issues into verified, deployed software. One pipeline per product, set up with one prompt.**

[![CI](https://github.com/rajeevkannav/ProductionLine/actions/workflows/mogra-ci.yml/badge.svg)](https://github.com/rajeevkannav/ProductionLine/actions/workflows/mogra-ci.yml)
[![CodeQL](https://github.com/rajeevkannav/ProductionLine/actions/workflows/codeql.yml/badge.svg)](https://github.com/rajeevkannav/ProductionLine/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/rajeevkannav/ProductionLine?label=release)](https://github.com/rajeevkannav/ProductionLine/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](package.json)
[![Showcase](https://img.shields.io/badge/showcase-TodoMVC--Plus-6e40c9)](https://github.com/rajeevkannav/TodoMVC-Plus)

*Open a GitHub Issue on any onboarded repository → **Intake & Stack Tagging → Discovery & Spec → Isolated Build → Independent Verification (tests, WCAG 2.2 AA reflow, SAST) → Gitleaks & SBOM → Auto-Merge → Deploy (GitHub Pages, Railway + Neon, Render, or mobile artifacts)**.*

**Set up a product with one prompt:** [Pages SPA](setup/pages-spa.md) · [Rails](setup/rails.md) · [Wiki](https://github.com/rajeevkannav/ProductionLine/wiki)

</div>

---

## About

ProductionLine (codename `mogra`) is a control plane that turns GitHub Issues into shipped, verified software. You keep your product in its own repository (a *spoke*); the spoke calls one reusable workflow from this repository, and from then on every issue you open goes through the same line: route the issue to a stack, build the change (in the cloud with a model of your choice, or on your machine with Claude Code), verify it in a separate job that the builder cannot influence, merge it, deploy it, and start the next issue in the plan.

Each kind of product gets its own **delivery**: a pipeline with only the jobs that product needs. Every spoke calls the same file, `mogra.yml`, and the release tag picks the delivery, so a static web app never shows Rails or mobile jobs, and upgrading means changing one tag.

| Delivery | Tag | Pipeline | Setup prompt | Reference product |
| :--- | :--- | :--- | :--- | :--- |
| **Pages SPA**: one app per framework under `stacks/<stack>/`, published together on GitHub Pages with a showcase portal | `mogra.yml@v0.3.0-pages-spa` | intake → build → `verify-node-spa` → deploy | [setup/pages-spa.md](setup/pages-spa.md) | [TodoMVC-Plus](https://github.com/rajeevkannav/TodoMVC-Plus) |
| **Rails**: one Rails 8 app grown issue by issue, on Railway + Neon or Render | `mogra.yml@v0.3.0-rails` | intake → build → `verify-rails-pg` → deploy | [setup/rails.md](setup/rails.md) | [JumpStart_Pro_Plus](https://github.com/rajeevkannav/JumpStart_Pro_Plus) |
| **Rails + Hotwire Native**: the above plus Android and iOS clients | `mogra.yml@v0.3.0-rails-native` | adds `verify-android-apk`, `verify-ios-xcode` | [setup/rails.md](setup/rails.md) (answer *yes* to mobile) | |

---

## Why ProductionLine (`mogra`)?

- **One-Prompt Onboarding:** Paste a [setup prompt](setup/) into Claude Code in your product's repository. It asks a few questions, writes the ~25-line workflow caller and `.mogra.yaml`, applies the repository settings and labels after you confirm, and walks you through the tokens without them ever entering the chat.
- **Only the Jobs You Need:** One pipeline per delivery, pinned by release tag (`mogra.yml@v0.3.0-pages-spa`, `@v0.3.0-rails`), so each product's Actions graph holds only its own jobs and upgrades are a one-tag change.
- **No Grading Your Own Homework:** Builder, Verifier, Security Auditor, and PR Curator run as isolated roles ([`agents/README.md`](agents/README.md)). Builders cannot weaken tests or modify `.github/workflows/` or `.mogra.yaml`.
- **Pluggable Models & Harnesses:** Run **Gemini CLI** (Free Tier `gemini-3.1-flash-lite` ready), **Google Antigravity SDK**, **Claude Code**, **OpenAI Codex**, **Goose**, **OpenHands**, or **Aider**—with per-agent model overrides ([`harnesses/README.md`](harnesses/README.md)).
- **Accessibility & Modern Web Built In:** Enforces WCAG 2.2 AA+, `320px` / 400% zoom zero-overflow reflow, Container Queries, `:has()`, `OKLCH`, `light-dark()`, View Transitions, local-first IndexedDB + `BroadcastChannel`, and `@axe-core/playwright` gates ([`skills/README.md`](skills/README.md)).
- **Security & Supply-Chain First:** Only issues from people with write access start a build (anyone can open an issue on a public repo), products pin a release tag instead of following `main`, least-privilege `permissions: {}` per job, env-bound inputs (zero shell injection), protected CI boundaries, Gitleaks secret scanning, `npm audit`, CycloneDX SBOMs, CodeQL, and Dependabot.
- **One Look Across Frameworks (v0.2.0):** All five TodoMVC+ stacks share one UI contract (same DOM skeleton, class names and QuantumBlack tokens), enforced by the builder's static gate; stacks not yet on it get a shared fallback theme at deploy.
- **Beyond SPAs (v0.2.0):** Grow a full-stack **Rails 8 + PostgreSQL + Hotwire** app one issue at a time (`incremental-feature` mode) with Minitest, RuboCop, **Brakeman**, and `bundler-audit` gates, deploy it to **Railway + Neon** (no credit card) or **Render**, and build **Hotwire Native** Android (`.apk`) and iOS clients from the same repo.

---

## End-to-End Factory Loop

```mermaid
flowchart LR
    I["GitHub Issue Opened\n(Spoke Repo, by a collaborator)"] -->|"issues: opened / labeled"| IN["1. Intake & Stack Router\nStamps Stack Label & Metadata"]
    IN -->|"HITL Off (Default)"| DS["2. Discovery, Spec & Build\nPluggable Harness + Skills"]
    IN -->|"HITL On + Missing mogra:approved"| WAIT["Wait for mogra:approved"]
    L["Local build\n(Claude Code on your machine)"] -->|"PR labelled mogra:built"| V
    DS -->|"Opens PR"| V["3. Independent Verify & Security\nThe delivery's job(s): node-spa / rails-pg / android-apk / ios-xcode\nProtected Paths + Gitleaks + Tests + SAST\n320px Reflow + SBOM"]
    V -->|"All Gates Green"| M["4. Auto-Merge & Deploy\nGitHub Pages / Railway or Render (/up check) / mobile artifacts"]
    M -->|"Optional"| DR["5. Cross-Repo Dispatch\nrepository_dispatch"]
```

---

## Quickstart: Onboard a Product with One Prompt

1. Open your product's repository in Claude Code (or another coding agent) with the GitHub CLI (`gh`) signed in.
2. Paste the setup prompt for your delivery: [**Pages SPA**](setup/pages-spa.md) or [**Rails**](setup/rails.md) (which also covers Rails + Hotwire Native).
3. Answer its questions (or say "defaults"), approve the settings it lists, and set the tokens it asks for in GitHub or your own terminal.
4. Open an issue. `mogra` handles everything from stack tagging through live deployment.

Each prompt pins the release it ships with, so following it always produces a setup that matches that tag. Prefer to do it by hand? Follow [`templates/spoke/README.md`](templates/spoke/README.md) (Pages SPA) or [`templates/spoke-rails/README.md`](templates/spoke-rails/README.md) (Rails on Railway + Neon, no credit card; Render is also supported).

### Local builds with Claude Code (`runtime.build: local`)

Build on your own machine with your Claude subscription; GitHub still verifies, merges, deploys and chains, and no AI key is stored on GitHub. The setup prompts offer this as the default. From a ProductionLine checkout at your delivery's tag:

```sh
node src/local-runner.mjs build --repo <owner>/<repo> --issue 17   # build one issue
node src/local-runner.mjs next  --repo <owner>/<repo>              # build the issue the chain marked mogra:next
node src/local-runner.mjs refresh --repo <owner>/<repo>            # re-verify open mogra:built PRs after a pipeline upgrade
```

The runner finds the `claude` CLI on your PATH or, on macOS, inside the Claude desktop app; set `MOGRA_CLAUDE_BIN` to use another one.

What the runner does:

- Takes only issues opened by the repository owner, one build per issue at a time, in a separate worktree under `~/.mogra/`.
- Runs the issue's allow-listed Generators, then lets Claude Code edit the app and run the tests.
- Reverts anything outside mogra's rules: protected paths, generated app code, paths outside the issue's Files list, and Gemfile changes other than added gems. A TodoMVC+ stack may only change `stacks/<stack>/`.
- Runs the same checks as the cloud builder (for Rails against a throwaway PostgreSQL), then pushes one commit and opens a PR labelled `mogra:built`, which starts verification on GitHub.
- Warns when this checkout's version differs from the tag the product pins (the build would follow different rules from the GitHub verify job), and when a Claude pass goes over its turn limit.
- If a build fails, including on a Claude usage limit, nothing is pushed and the issue gets `mogra:next` back, so `next` retries it.

How to write issues that build well (size, Files lists, what not to ask for): [Writing Issues](https://github.com/rajeevkannav/ProductionLine/wiki/Writing-Issues).

### Pin a release and upgrade

Every spoke calls the same reusable workflow, `mogra.yml`, at a tag that names the release and the delivery (see the [delivery table](#about)):

```yaml
    uses: rajeevkannav/ProductionLine/.github/workflows/mogra.yml@v0.3.0-pages-spa
    with:
      control_plane_repo: "rajeevkannav/ProductionLine"
      control_plane_ref: "v0.3.0-pages-spa"
```

Move the `uses:` tag and `control_plane_ref` together. Pass only the secrets the delivery declares (see the templates). The pipelines are built from the job fragments in [`pipelines/`](pipelines/) by `node scripts/build-pipelines.mjs`; maintainers cut a release with `node scripts/build-pipelines.mjs --release vX.Y.Z` and push the tags it prints. `mogra-sdlc.yml@main` still runs every job for spokes not yet moved to a tag, and is deprecated.

See [`CHANGELOG.md`](CHANGELOG.md) and [Releases](https://github.com/rajeevkannav/ProductionLine/releases) for what each version changes.

### Sub-issue chains

Large features run more reliably as small issues. Create a parent issue labelled `mogra:epic` (mogra never builds it) and add the steps as GitHub **sub-issues** in order, each labelled `mogra:queued` so opening them does not start a run. Start the first one with the `mogra:run` label. Each time a sub-issue is verified, merged and deployed, `mogra` starts the parent's next open sub-issue; after the last one it closes the parent. Parents can themselves be sub-issues of a roadmap epic: when a milestone closes, `mogra` moves on to the next milestone's first open sub-issue, and pauses (with a comment) at a milestone that has no sub-issues yet. The chain only moves on after the deploy is verified live (on Railway, `/up` returns 200 for the merged commit). A failed run stops the chain: fix and re-run that sub-issue with `mogra:run`, and the chain continues. Chaining uses `MOGRA_BOT_TOKEN` (events from `github.token` do not trigger workflows).

### Secrets

| Secret | When | Purpose |
| :--- | :--- | :--- |
| `MOGRA_BOT_TOKEN` | Always | Fine-grained PAT whose **Repository access includes the spoke repo**, with Contents, Issues, Pull requests: Read and write. The same token can be stored in several spokes if its access list covers each one. |
| `GEMINI_API_KEY` | Cloud builds, default harness | Or `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` for `claude-code` / `codex`. Local builds need none. |
| `RAILS_MASTER_KEY` | Rails stack | 32-hex key (`openssl rand -hex 16`). `mogra` encrypts the new app's `config/credentials.yml.enc` with it during `rails new`; set the same value on the host. Never committed. |
| `RAILWAY_APP_URL` | `railway` target, optional | Public Railway URL; `mogra` polls `/up` after merge. |
| `RENDER_DEPLOY_HOOK_URL`, `RENDER_APP_URL` | `render` target, optional | Trigger the deploy after merge and poll `/up`. |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD` | `rails-native`, signed Android release only | Not needed for debug `.apk`. |

---

## Dedicated Documentation

| Area | Guide | Covers |
| :--- | :--- | :--- |
| **Agents & SDLC Loop** | [agents/README.md](agents/README.md) | Eight single-purpose SDLC agents (incl. `rails-fullstack-builder`, `mobile-native-builder`), write boundaries, and Mermaid sequence diagram. |
| **Models & Harnesses** | [harnesses/README.md](harnesses/README.md) | `gemini-cli`, `antigravity`, `claude-code`, `codex`, `goose`, `openhands`, `aider`, and Free-Tier/Paid routing. |
| **Capabilities & Skills** | [skills/README.md](skills/README.md) | Thirteen modular `SKILL.md` contracts (`wcag-reflow-a11y`, `ultra-modern-web-css`, `security-hardening`, `rails-multi-tenant-security`, `railway-neon-free-tier-ops`, `render-free-tier-ops`, `hotwire-native-mobile`, etc.). |
| **Setup Prompts** | [setup/pages-spa.md](setup/pages-spa.md) · [setup/rails.md](setup/rails.md) | Paste-in prompts per delivery that configure a product repository end to end. |
| **Wiki (per-delivery guides)** | [Wiki](https://github.com/rajeevkannav/ProductionLine/wiki) · source in [docs/wiki/](docs/wiki/) | Pages SPA and Rails guides, how the line works, releases and upgrades, troubleshooting. |
| **Showcase Spoke (`TodoMVC+`)** | [templates/spoke/README.md](templates/spoke/README.md) | Live 5-stack showcase setup (`React 19`, `Vue 3.5`, `Svelte 5`, `Angular`, `Solid`). |
| **Rails Spoke (Railway + Neon)** | [templates/spoke-rails/README.md](templates/spoke-rails/README.md) | Feature-per-issue Rails 8 app on Railway + Neon (or Render) with Hotwire Native clients (reference: [`JumpStart_Pro_Plus`](https://github.com/rajeevkannav/JumpStart_Pro_Plus)). |
| **Contributing & Security** | [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) | Local checks, adding skills/harnesses, and vulnerability reporting. |

---

## Conventions Over Configuration

Zero-config defaults live in [`src/conventions.mjs`](src/conventions.mjs). Spoke repositories omit `.mogra.yaml` unless overriding defaults:

| Concern | Convention Default | Override Key |
| :--- | :--- | :--- |
| **Harness & Model** | `gemini-cli` / `gemini-3.1-flash-lite` | `runtime.harness`, `runtime.model`, `agents.<name>` |
| **Human-in-the-Loop** | `false` (autonomous end-to-end) | `human_in_the_loop.enabled` |
| **Supported Stacks** | `react19-ts-vite`, `vue3-ts-vite`, `svelte5-ts-vite`, `angular-ts`, `solid-ts-vite`, `rails8-pg-hotwire`, `android-hotwire-native`, `ios-hotwire-native` | `outcome.stack` |
| **Delivery Mode** | `greenfield-stack` (`incremental-feature` for existing repos) | `outcome.mode`, `outcome.capabilities` |
| **Verification Gates** | Protected paths, Gitleaks, unit + Playwright `320px` reflow + `axe-core`, SBOM, Evidence Ledger; Rails adds Minitest, RuboCop, Brakeman, `bundler-audit` | `gates.*` |
| **Deployment** | GitHub Pages (`VITE_BASE_PATH` auto-resolved; custom domain ready); also `railway`, `render` and `mobile-release` | `deployment.*` |

---

## Local Verification & Contributing

```sh
npm run check
```

Runs schema/config validation (`node src/cli.mjs validate`), unit tests (`node --test tests/*.test.mjs`), a check that `mogra-sdlc.yml` matches its fragments, and shell syntax checks (`bash -n scripts/run-agent.sh`).

**Releasing:** bump `version` in `package.json` together with the tags in `templates/` and `setup/`, merge to `main`, then run `node scripts/build-pipelines.mjs --release vX.Y.Z` and push the tags it prints (one per delivery). Licensed under the [MIT License](LICENSE).
