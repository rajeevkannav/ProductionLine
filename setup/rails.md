# Setup prompt: Rails delivery (`mogra.yml@v0.5.0-rails`, or `@v0.5.0-rails-native` with mobile clients)

For products that grow one Rails 8 + PostgreSQL + Hotwire app feature by feature, deployed to Railway + Neon (no credit card) or Render, like [JumpStart_Pro_Plus](https://github.com/rajeevkannav/JumpStart_Pro_Plus). Choose mobile clients during setup to use the `rails-native` tag, which adds the Android and iOS (Hotwire Native) verify jobs.

**How to use:** open your product's repository (an empty one is fine) in Claude Code (or another coding agent), then paste everything inside the box below. The agent asks you a few questions, writes the config, applies the repository settings after you confirm them, and walks you through the tokens and hosting. You type tokens only into GitHub, Railway/Render or your own terminal, never into the chat.

---

````text
Set up ProductionLine (mogra) in this repository, using the Rails delivery at release v0.5.0.
ProductionLine is an issue-driven software factory: each GitHub Issue becomes a focused change on a
branch, a PR that GitHub verifies independently (Minitest, RuboCop, Brakeman, bundler-audit,
Playwright, a 320px reflow UI review, Gitleaks, SBOM), an auto-merge and a deploy. The control plane is the
public repo rajeevkannav/ProductionLine. This repo will call its reusable workflow
.github/workflows/mogra.yml at a release tag:
- v0.5.0-rails: intake -> build -> verify-rails-pg -> deploy
- v0.5.0-rails-native: the same plus verify-android-apk and verify-ios-xcode (only if I want
  Hotwire Native mobile clients)

Work through the steps in order. Keep me informed with one short line per step. Ask before anything
that changes GitHub or a hosting provider (settings, labels, pushes, PRs, issues), and never
overwrite an existing file without showing me the difference first.

## Rules for secrets
- Never ask me to paste a token, key or password into this chat, and never print one.
- For each secret, give me the exact command to run in my own terminal (gh secret set reads it
  hidden), or the settings page. Then check that it exists with `gh secret list`.
- The one value you may generate yourself is RAILS_MASTER_KEY (step 6). Write it only to a file
  outside the repository with mode 600, and never echo it.

## 1. Check the basics (no questions yet)
- `gh auth status` works, and this folder is a git repo with a GitHub remote. Work out OWNER/REPO
  and the default branch from `gh repo view --json nameWithOwner,defaultBranchRef`.
- I must be the repository owner or an admin (mogra only acts on issues the owner opens).
- Note whether a Rails app already exists (config/application.rb). mogra runs `rails new` itself on
  the first issue, so an empty repository is the normal start. If an app exists, tell me that mogra
  will add features to it and ask whether to continue.
- Note any files that already exist among: .github/workflows/mogra.yml, .github/workflows/codeql.yml,
  .mogra.yaml, .github/ISSUE_TEMPLATE/, .github/dependabot.yml, SECURITY.md, .gitignore.
- If something is missing, tell me how to fix it and stop.

## 2. Ask me, in one message (offer the defaults so I can just say "defaults")
1. Product name (default: the repo name).
2. Hosting: Railway + Neon Postgres, no credit card needed (default), or Render (asks for a card).
3. Service name on the host (default: the repo name, lowercase, dashes).
4. Hotwire Native Android/iOS clients? (default: no, add later). Yes -> tag v0.5.0-rails-native.
5. Where builds run:
   a. Local, on my machine with my Claude subscription (default). GitHub still verifies, merges and
      deploys; no AI key is stored on GitHub. -> runtime.build: local, harness: claude-code, model: sonnet
   b. Cloud, Gemini free tier. -> harness: gemini-cli, model: gemini-3.1-flash-lite (needs GEMINI_API_KEY)
   c. Cloud, Claude API. -> harness: claude-code (needs ANTHROPIC_API_KEY)
   d. Cloud, OpenAI Codex. -> harness: codex (needs OPENAI_API_KEY)
6. Human approval before each build (label mogra:approved)? (default: no)
Below, TAG means v0.5.0-rails or v0.5.0-rails-native from question 4.

## 3. Get the templates from the release
`git clone --depth 1 --branch TAG https://github.com/rajeevkannav/ProductionLine.git "$TMPDIR/mogra-TAG"`
Use templates/spoke-rails/ from that clone. Do not take anything from the main branch.

## 4. Write the files
- .github/workflows/mogra.yml: copy templates/spoke-rails/.github/workflows/mogra.yml.
  - For v0.5.0-rails keep it unchanged.
  - For v0.5.0-rails-native change both `@v0.5.0-rails` and `control_plane_ref: "v0.5.0-rails"` to
    v0.5.0-rails-native, and add these four lines under `secrets:`:
    ANDROID_KEYSTORE_BASE64, ANDROID_KEY_ALIAS, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_PASSWORD,
    each as `NAME: ${{ secrets.NAME }}`.
  - Never pass a secret the called workflow does not declare: GitHub rejects the run.
- .mogra.yaml: start from templates/spoke-rails/.mogra.yaml and set:
  - runtime: build (local|cloud), harness and model from question 5
  - human_in_the_loop.enabled from question 6
  - outcome.blueprint: product name in kebab-case; keep stack rails8-pg-hotwire, mode
    incremental-feature and the capabilities list, but for Render swap
    railway-neon-free-tier-ops for render-free-tier-ops
  - deployment.target railway or render, with the matching block (health_path /up, service_name)
- .github/workflows/codeql.yml, .github/ISSUE_TEMPLATE/ (feature.yml, bug.yml),
  .github/dependabot.yml, SECURITY.md: copy if missing. Put my contact details in SECURITY.md only
  if I give them; otherwise point to private vulnerability reporting.
- .gitignore: add any template lines that are missing; keep mine.
- Validate: `node "$TMPDIR/mogra-TAG/src/cli.mjs" validate` must pass if Node 22+ is available;
  otherwise check the YAML parses.

## 5. Repository settings (show me the list, apply after I say yes)
```sh
R=OWNER/REPO
gh api -X PUT repos/$R/actions/permissions/workflow -f default_workflow_permissions=write -F can_approve_pull_request_reviews=true
gh api -X PATCH repos/$R -F allow_auto_merge=true -F delete_branch_on_merge=true
gh api -X PUT repos/$R/private-vulnerability-reporting
```
Labels (create if missing, `gh label create <name> --force`): mogra:run, mogra:approved,
mogra:built, mogra:epic, mogra:queued, mogra:next, mogra:regenerate.

## 6. Tokens (I do this part; you tell me exactly what to do and then check)
- MOGRA_BOT_TOKEN (always): a fine-grained personal access token from
  https://github.com/settings/personal-access-tokens/new . Repository access: only this repo (an
  existing mogra token works too if I add this repo to its list). Permissions: Contents, Issues and
  Pull requests: Read and write. Then I run: `gh secret set MOGRA_BOT_TOKEN -R OWNER/REPO`.
  An "HTTP 403: Resource not accessible by personal access token" later means this repo is not in
  the token's list.
- RAILS_MASTER_KEY (always): you generate it and store it, without showing it:
  ```sh
  mkdir -p ~/.mogra/keys && umask 077
  openssl rand -hex 16 > ~/.mogra/keys/REPO.master.key
  gh secret set RAILS_MASTER_KEY -R OWNER/REPO < ~/.mogra/keys/REPO.master.key
  ```
  Tell me where the file is: I must save it in my password manager, set the same value on the host
  in step 8, and then delete the file.
- Only for the build option I chose: GEMINI_API_KEY (https://aistudio.google.com/apikey),
  ANTHROPIC_API_KEY or OPENAI_API_KEY, set the same way. Local builds need none.
- MOGRA_PROBE_TOKEN (optional, recommended once the app has settings like Stripe or email keys):
  lets the line ask the live app which settings are missing, by name only. You generate it and set
  the same value in GitHub and on the host, without showing it:
  ```sh
  mkdir -p ~/.mogra/keys && umask 077
  openssl rand -hex 32 > ~/.mogra/keys/REPO.probe.token
  gh secret set MOGRA_PROBE_TOKEN -R OWNER/REPO < ~/.mogra/keys/REPO.probe.token
  ```
  Then add it as the host variable MOGRA_PROBE_TOKEN in step 8 (copy it from the file with
  `pbcopy < ~/.mogra/keys/REPO.probe.token` on macOS) and delete the file. The app needs a
  `/up/config` endpoint for it (see the ProductionLine wiki, Delivery: Rails).
- Mobile (rails-native) only, and only for signed release APKs: the four ANDROID_* secrets.
  Debug APKs are built and published on every verified Android PR without them.
  Debug APKs need none, so these can wait.
- Confirm with `gh secret list -R OWNER/REPO` and tell me what is still missing.

## 7. Land it and start the app
The workflow only runs from the default branch. Ask me: open a PR (default) or push straight to the
default branch. Commit message: "chore: set up ProductionLine (mogra) TAG".
Then offer to open the first issue from the Feature template: Target Stack rails8-pg-hotwire,
asking for the walking skeleton (Rails 8, Postgres, Solid Queue/Cache/Cable, Tailwind, /up).
mogra runs `rails new`, switches production to one DATABASE_URL and writes the host config.

## 8. Hosting (after the skeleton PR is merged; I click, you guide)
Railway + Neon:
1. Neon (sign up with GitHub, no card): new project in a US region; copy the direct connection
   string (connection pooling off; it includes sslmode=require).
2. Railway (sign up with GitHub, no card): New Project -> Deploy from GitHub repo -> this repo. It
   reads railway.toml and builds the Dockerfile.
3. Service Variables: DATABASE_URL = the Neon string, RAILS_MASTER_KEY = the saved key, PORT = 80.
4. Settings -> Networking -> Generate Domain (port 80). Then I run
   `gh secret set RAILWAY_APP_URL -R OWNER/REPO` with that URL, so mogra checks /up after each merge
   and only then starts the next chained issue.
Render: create the service from the repo's render.yaml Blueprint, set RAILS_MASTER_KEY there, and
set RENDER_DEPLOY_HOOK_URL and RENDER_APP_URL as repo secrets.
Free-tier notes: Railway stops (never bills) when the free credit runs out; services sleep when idle;
avoid always-on pollers such as SOLID_QUEUE_IN_PUMA.

## 9. Finish
- Show a short checklist of what is done and anything still open.
- If I chose local builds, tell me how to build an issue:
  `git clone https://github.com/rajeevkannav/ProductionLine.git && cd ProductionLine && git checkout TAG`
  then `node src/local-runner.mjs build --repo OWNER/REPO --issue <N>`, or
  `node src/local-runner.mjs next --repo OWNER/REPO` for the issue the chain marked mogra:next
  (needs Node 22+ and the `claude` CLI signed in). The PR it opens is labelled mogra:built, which
  starts verification.
- Explain sub-issue chains in two lines: a parent issue labelled mogra:epic with sub-issues labelled
  mogra:queued; start the first with mogra:run, and mogra moves on after each verified deploy.
- To upgrade later: change the tag in both places in .github/workflows/mogra.yml. To add mobile
  clients later, switch to vX.Y.Z-rails-native and add the four ANDROID_* lines.
  Pushing that change needs a GitHub login allowed to edit workflows (the `workflow` scope; `gh auth
  refresh -s workflow`, or push from a `gh repo clone`). With local builds, run
  `node src/local-runner.mjs refresh --repo OWNER/REPO` afterwards so open PRs verify on the new tag.
````
