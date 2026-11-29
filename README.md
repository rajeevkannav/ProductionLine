<div align="center">

# ProductionLine (`mogra`)

**A software factory on GitHub: issues go in, verified and deployed software comes out.**

[![CI](https://github.com/rajeevkannav/ProductionLine/actions/workflows/mogra-ci.yml/badge.svg)](https://github.com/rajeevkannav/ProductionLine/actions/workflows/mogra-ci.yml)
[![CodeQL](https://github.com/rajeevkannav/ProductionLine/actions/workflows/codeql.yml/badge.svg)](https://github.com/rajeevkannav/ProductionLine/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/rajeevkannav/ProductionLine?label=release)](https://github.com/rajeevkannav/ProductionLine/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](package.json)

**Set up a product with one prompt:** [Pages SPA](setup/pages-spa.md) · [Rails](setup/rails.md) · [Wiki](https://github.com/rajeevkannav/ProductionLine/wiki)

<img src="docs/assets/production-line.svg" alt="An issue moves through intake, context, harness, guardrails, checks with repair rounds, independent verification and deploy; then the next sub-issue starts." width="100%">

</div>

---

## What it is

ProductionLine (codename `mogra`) is a control plane for building software with coding agents, safely and repeatably. Your product lives in its own repository; that repository calls one reusable workflow from here. From then on, every issue goes through the same line:

1. **Intake** decides which stack the issue belongs to and whether it may run at all.
2. **Context** assembles what the agent needs: the issue, the stack's conventions and the skills its role calls for.
3. **A harness** runs the model of your choice (in the cloud, or Claude Code on your machine) inside guardrails that undo anything it may not touch.
4. **Local checks and repair rounds** run the product's own tests and linters until they pass.
5. **An independent verify job**, which the builder cannot influence, re-runs every gate from a clean checkout.
6. **Merge, deploy and a health check**, then **the next issue** in the plan starts.

The agent writes the code; the factory decides what it sees, what it may change, and whether the result ships.

---

## The factory

```mermaid
flowchart TB
    subgraph PRODUCT["Product repository (spoke)"]
        ISSUE["Issue form<br/>Context · Outcome · Files · Acceptance"]
        CALLER["Workflow caller pinned to a release tag<br/>plus .mogra.yaml"]
    end

    subgraph PLANE["ProductionLine"]
        INTAKE["Intake & router<br/>write-access check · stack · delivery"]
        CTX["Context assembly<br/>conventions · skills by role · generators"]
        subgraph BUILD["Build (one of)"]
            CLOUD["Cloud builder<br/>GitHub runner · Gemini or other harness"]
            LOCAL["Local runner<br/>your machine · Claude Code subscription"]
        end
        GUARD["Guardrails & repair rounds<br/>checkpoint → revert off-limits → tests → fix"]
        VERIFY["Independent verify job<br/>node-spa · rails-pg · android-apk · ios-xcode"]
        APPROVE{"Sensitive code?"}
        WAIT["Waits for your review<br/>mogra:needs-approval"]
        DEPLOY["Merge & deploy<br/>Pages · Railway + Neon · Render · APK/IPA"]
        CHAIN["Sub-issue chain<br/>next issue · close finished milestones"]
    end

    ISSUE --> CALLER --> INTAKE --> CTX
    CTX --> CLOUD & LOCAL
    CLOUD & LOCAL --> GUARD
    GUARD -->|"pull request"| VERIFY
    VERIFY -->|"all gates green"| APPROVE
    APPROVE -->|"no, or mogra:approved"| DEPLOY
    APPROVE -->|"yes, until mogra:approved"| WAIT
    DEPLOY -->|"new commit is live"| CHAIN
    CHAIN -->|"next issue"| ISSUE
```

| Component | What it does | Where |
| :--- | :--- | :--- |
| **Intake & router** | Accepts issues only from people with write access, resolves the stack from the issue form or labels, refuses stacks the product's delivery can't verify, and stamps run metadata on the issue. | [`src/issue-router.mjs`](src/issue-router.mjs), [`pipelines/jobs/intake.yml`](pipelines/jobs/intake.yml) |
| **Conventions** | Zero-config defaults for stacks, harnesses, gates and deploy targets; a product overrides only what it needs in `.mogra.yaml`. | [`src/conventions.mjs`](src/conventions.mjs), [`schemas/`](schemas/) |
| **Agents** | Single-purpose roles (discovery, triage, builders, verifier, security auditor, PR curator), each with its own skills and write boundary. | [`agents/`](agents/) |
| **Skills** | Small `SKILL.md` contracts injected into the prompt by role and by product capability. | [`skills/`](skills/) |
| **Harnesses** | Adapters that run a model's CLI or API with the assembled prompt. | [`src/harness-runner.mjs`](src/harness-runner.mjs), [`harnesses/`](harnesses/) |
| **Builders** | Greenfield (one app per stack) and incremental (grow one app issue by issue), each with checkpoints, guardrails and repair rounds. | [`src/free-tier-builder.mjs`](src/free-tier-builder.mjs), [`src/incremental-builder.mjs`](src/incremental-builder.mjs), [`src/claude-provider.mjs`](src/claude-provider.mjs) |
| **Local runner** | Builds an issue on your machine with your Claude subscription, then hands the PR to GitHub. | [`src/local-runner.mjs`](src/local-runner.mjs) |
| **Verify jobs** | One per kind of product: Node SPA, Rails + PostgreSQL, Android, iOS. | [`pipelines/jobs/`](pipelines/jobs/) |
| **Approval gate** | Holds verified PRs that change security-sensitive code until someone with write access approves them. | [`src/approval-gate.mjs`](src/approval-gate.mjs), [`pipelines/jobs/approval.yml`](pipelines/jobs/approval.yml) |
| **Deploy & chain** | GitHub Pages, Railway + Neon, Render or mobile artifacts, a check that the new commit is live, then the next sub-issue of the milestone. | [`pipelines/jobs/deploy.yml`](pipelines/jobs/deploy.yml), [`src/live-revision.mjs`](src/live-revision.mjs), [`src/sub-issue-chain.mjs`](src/sub-issue-chain.mjs) |
| **Evidence** | A ledger of the exact commands, exit codes and metrics behind every claim on the PR, plus per-build cost and turn telemetry. | [`src/evidence.mjs`](src/evidence.mjs) |
| **Deliveries** | Each kind of product gets a pipeline with only its jobs, generated from shared fragments and released as a tag. | [`pipelines/`](pipelines/), [`scripts/build-pipelines.mjs`](scripts/build-pipelines.mjs) |

---

## Harnesses and models

The harness is swappable per factory, per product and per agent; the guardrails and the verify job stay the same whichever model writes the code.

| Harness | How it runs | Status |
| :--- | :--- | :--- |
| **`claude-code`** | Claude Code edits the working tree and runs the tests itself. Locally it uses your Claude subscription, so no AI key is stored on GitHub. | Builds production products end to end (local builds) |
| **`gemini-cli`** / Gemini API | Returns whole files that the builder filters and writes; free-tier models with fallback and backoff. | Builds production products end to end (cloud builds) |
| `antigravity`, `codex`, `goose`, `openhands`, `aider` | Registered adapters with their CLI, default model and key. | Available; not yet used for a full product |

Pick one in `.mogra.yaml` (`runtime.harness`, `runtime.model`) or per agent (`agents.<name>.harness`). Details: [`harnesses/README.md`](harnesses/README.md).

---

## Context engineering

Agents do their best work when they're told exactly what exists, what to build and how it will be judged. Every build prompt is assembled from layers, each owned by a different part of the factory:

| Layer | Source | Why it matters |
| :--- | :--- | :--- |
| **The issue** | Issue form: *Context*, *Outcome*, *Files*, *Acceptance Criteria* | Names the models, concerns and routes already on `main`, so the agent extends them instead of inventing parallel ones. A *Files* list fences the change. |
| **Conventions** | The stack profile and product config | Runtime, layout, test commands and the deploy target, so the agent never guesses the toolchain. |
| **Skills** | `skills/*/SKILL.md`, chosen by the agent's role ([`agents/registry.yaml`](agents/registry.yaml)) plus the product's capabilities | Reusable rules such as tenant scoping, sudo mode, WCAG 2.2 AA and 320px reflow, free-tier hosting and UI systems, written once and applied to every product. |
| **Generators** | Allow-listed `bin/rails generate …` lines in the issue | The factory runs them first and locks the generated files, so the agent builds around conventional code instead of rewriting it. |
| **Working rules** | The harness's instructions | What it may run, what it may never change (CI, factory config, existing Gemfile lines), how to write tests, and the exact checks that will run after it finishes. |
| **Feedback** | A condensed failure summary per repair round | Only the failing tests and offenses, not the whole log; style offenses are auto-fixed without spending a model round. |

How to write issues that build in one pass (size, *Files*, what not to ask for): [Writing Issues](https://github.com/rajeevkannav/ProductionLine/wiki/Writing-Issues).

---

## Guardrails and independent verification

**While building**, the builder checkpoints the tree before every model pass and reverts afterwards:

- Protected paths: `.github/`, `.mogra.yaml`, `.bundle/`, the Solid migrations.
- Files that generators created.
- Paths outside the issue's *Files* list.
- Gemfile changes other than added gems.

Tools are allow-listed: the agent can run the app's test and build commands, but cannot push, commit, reset or fetch from the web.

**After building**, a separate job checks out the PR and runs the gates for that kind of product. The builder has no way to influence it.

| Gate | Pages SPA | Rails | Android / iOS |
| :--- | :---: | :---: | :---: |
| Protected-path check (fails on CI or factory config changes) | ✓ | ✓ | ✓ |
| Unit / integration tests from a fresh database | ✓ | ✓ (Minitest) | ✓ (Gradle / Xcode) |
| Lint and static analysis | ✓ | ✓ (RuboCop, Brakeman) | ✓ (Android lint) |
| Dependency audit | ✓ (`npm audit`) | ✓ (`bundler-audit`, `yarn audit`) | |
| Secret scan (Gitleaks) | ✓ | ✓ | ✓ |
| Production smoke check (boots production config, no 5xx, assets served, mail configured) | | ✓ | |
| Playwright accessibility and 320px reflow tests (axe, WCAG 2.2 AA) | ✓ | ✓ (when the product has a suite) | |
| UI review: screenshots signed out and in, 320px reflow on every route | | ✓ | |
| SBOM (CycloneDX) | ✓ | ✓ | |

Only when every gate is green does the PR merge, and changes to security-sensitive code (sign-in, permissions, impersonation, payments, webhooks, secrets, deploy config) also wait for your `mogra:approved` label. After the deploy, the line asks the app which commit it runs (`X-App-Revision` on the health path) before the chain moves on.

---

## Security

A coding agent with write access is a powerful tool and an attractive target. The factory treats issue text as untrusted input and the agent as untrusted output.

| Risk | Control |
| :--- | :--- |
| Anyone can open an issue on a public repo, and its text becomes a prompt | Only `OWNER`, `MEMBER` or `COLLABORATOR` issues start the line; the local runner builds only the repository owner's issues. |
| The agent weakens the checks that judge it | Verification runs in a separate job from a clean checkout; changes to `.github/` or `.mogra.yaml` fail the PR outright. |
| The agent touches code outside its task | Checkpoint-and-revert guardrails, the issue's *Files* allow-list, locked generator output, append-only Gemfile. |
| A verified but risky change ships unreviewed | Changes to sign-in, permissions, impersonation, payments, webhooks, secrets or deploy config wait for a `mogra:approved` label from someone with write access, given after the latest commit. |
| Secrets leak into code, logs or chat | Gitleaks on every PR; tests use generated credentials; setup prompts never ask for a token in chat; generated keys are written to files you control and deleted after you save them. |
| Workflow injection and over-broad tokens | `permissions: {}` by default and per-job grants; issue fields reach shell steps only through `env`; a fine-grained bot token scoped to the product's repositories. |
| A deploy is live but a feature is silently off | After each deploy the line asks the app's token-protected `/up/config` which settings are missing; the app answers with names only, so no production value leaves the host. |
| A factory change breaks every product at once | Products pin a release tag (`mogra.yml@v0.5.0-rails`) instead of following `main`; upgrading is one deliberate change. |
| Supply chain | CodeQL and Dependabot on this repository; dependency audits and SBOMs on every product PR; AI keys stay off GitHub with local builds. |

The rules every product issue should carry are in the [Security Baseline](https://github.com/rajeevkannav/ProductionLine/wiki/Security-Baseline). Report vulnerabilities privately: [SECURITY.md](SECURITY.md).

---

## Ease of use

**Onboard a product with one prompt.**
1. Open the product's repository in Claude Code (or another coding agent) with `gh` signed in.
2. Paste the setup prompt for your delivery: [Pages SPA](setup/pages-spa.md) or [Rails](setup/rails.md) (also covers Hotwire Native).
3. Answer a few questions. The prompt writes the workflow caller and `.mogra.yaml`, and applies repository settings and labels once you confirm.
4. It walks you through the tokens. You type them only into GitHub, your host or your own terminal.

**Each product gets only the jobs it needs.** Every product calls the same `mogra.yml`, and the release tag picks the pipeline:

| Delivery | Tag | Pipeline |
| :--- | :--- | :--- |
| **Pages SPA**: one app per framework, published together on GitHub Pages | `mogra.yml@v0.5.0-pages-spa` | intake → build → `verify-node-spa` → deploy |
| **Rails**: one Rails 8 app grown issue by issue, on Railway + Neon or Render | `mogra.yml@v0.5.0-rails` | intake → build → `verify-rails-pg` → deploy |
| **Rails + Hotwire Native**: the above plus Android and iOS clients | `mogra.yml@v0.5.0-rails-native` | adds `verify-android-apk`, `verify-ios-xcode` |

**Build on your machine with your Claude subscription.** GitHub still verifies, merges, deploys and chains:

```sh
node src/local-runner.mjs build   --repo <owner>/<repo> --issue 17   # build one issue
node src/local-runner.mjs next    --repo <owner>/<repo>              # build the issue the chain marked mogra:next
node src/local-runner.mjs refresh --repo <owner>/<repo>              # re-verify open PRs after a pipeline upgrade
```

The runner finds the `claude` CLI on its own. It warns when your checkout's version differs from the product's pinned tag. If a build fails, nothing is pushed and the issue goes back to the chain.

**Plan big work as a chain.** Make a milestone an issue labelled `mogra:epic`, and add its steps as sub-issues labelled `mogra:queued`. Start the first one with `mogra:run`. Each verified deploy starts the next sub-issue, finished milestones close, and the roadmap moves to the next milestone.

**Upgrade by changing one tag.** Move the `uses:` tag and `control_plane_ref` together; see [Releases and Upgrades](https://github.com/rajeevkannav/ProductionLine/wiki/Releases-and-Upgrades) and the [CHANGELOG](CHANGELOG.md).

---

## Proven on

Two reference products validate the line end to end. Their own repositories document the products themselves.

- [**TodoMVC+**](https://github.com/rajeevkannav/TodoMVC-Plus): one app in five frontend frameworks with one UI contract, built in the cloud on free-tier models and published together on GitHub Pages.
- [**JumpStart Pro Plus**](https://github.com/rajeevkannav/JumpStart_Pro_Plus): a multi-tenant Rails 8 SaaS starter grown issue by issue through nine milestones. It covers auth with 2FA, teams, Stripe billing, an API, staff tools with audited impersonation, i18n and WCAG checks, plus an Android client. It's live on Railway + Neon and was built locally with Claude Code.

---

## Documentation

| Topic | Where |
| :--- | :--- |
| Per-delivery guides, how the line works, writing issues, upgrades, troubleshooting | [Wiki](https://github.com/rajeevkannav/ProductionLine/wiki) (source in [`docs/wiki/`](docs/wiki/)) |
| Agents and their write boundaries | [`agents/README.md`](agents/README.md) |
| Harnesses and models | [`harnesses/README.md`](harnesses/README.md) |
| Skills catalog | [`skills/README.md`](skills/README.md) |
| Setting up by hand | [`templates/spoke/README.md`](templates/spoke/README.md) (Pages SPA), [`templates/spoke-rails/README.md`](templates/spoke-rails/README.md) (Rails) |
| Contributing, security | [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) |

## Contributing

```sh
npm run check
```

This validates the config schema, runs the unit tests, checks that the generated pipelines match their fragments, and syntax-checks the shell scripts. To cut a release, bump `version` in `package.json` together with the tags in `templates/` and `setup/`, merge to `main`, then run `node scripts/build-pipelines.mjs --release vX.Y.Z` and push the tags it prints.

Licensed under the [MIT License](LICENSE).
