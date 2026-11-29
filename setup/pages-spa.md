# Setup prompt: Pages SPA delivery (`mogra.yml@v0.3.0-pages-spa`)

For products that ship one or more static single-page apps (`stacks/<stack>/`) to GitHub Pages, like [TodoMVC-Plus](https://github.com/rajeevkannav/TodoMVC-Plus).

**How to use:** open your product's repository in Claude Code (or another coding agent), then paste everything inside the box below. The agent asks you a few questions, writes the config, applies the repository settings after you confirm them, and walks you through the tokens. You type tokens only into GitHub or your own terminal, never into the chat.

---

````text
Set up ProductionLine (mogra) in this repository, using the Pages SPA delivery at release v0.3.0.
ProductionLine is an issue-driven software factory: each GitHub Issue becomes a branch, a PR that
GitHub verifies independently, an auto-merge and a GitHub Pages deploy. The control plane is the
public repo rajeevkannav/ProductionLine. This repo will call its reusable workflow
.github/workflows/mogra.yml at tag v0.3.0-pages-spa, which runs only: intake -> build ->
verify-node-spa -> deploy.

Work through the steps in order. Keep me informed with one short line per step. Ask before anything
that changes GitHub (settings, labels, pushes, PRs, issues), and never overwrite an existing file
without showing me the difference first.

## Rules for secrets
- Never ask me to paste a token, key or password into this chat, and never print one.
- For each secret, give me the exact command to run in my own terminal (gh secret set reads it
  hidden), or the GitHub settings page. Then check that it exists with `gh secret list`.

## 1. Check the basics (no questions yet)
- `gh auth status` works, and this folder is a git repo with a GitHub remote. Work out OWNER/REPO
  and the default branch from `gh repo view --json nameWithOwner,defaultBranchRef`.
- I must be the repository owner or an admin (mogra only acts on issues the owner opens).
- Note any files that already exist among: .github/workflows/mogra.yml, .mogra.yaml,
  .github/ISSUE_TEMPLATE/, .github/dependabot.yml, SECURITY.md, .gitignore.
- If something is missing, tell me how to fix it and stop.

## 2. Ask me, in one message (offer the defaults so I can just say "defaults")
1. Product name (default: the repo name).
2. Which stacks to offer (default: all five): react19-ts-vite, vue3-ts-vite, svelte5-ts-vite,
   angular-ts, solid-ts-vite. Each is built under stacks/<stack>/ and published at
   https://<owner>.github.io/<repo>/<stack>/.
3. Where builds run:
   a. Local, on my machine with my Claude subscription (default). GitHub still verifies, merges and
      deploys; no AI key is stored on GitHub. -> runtime.build: local, harness: claude-code, model: sonnet
   b. Cloud, Gemini free tier. -> harness: gemini-cli, model: gemini-3.1-flash-lite (needs GEMINI_API_KEY)
   c. Cloud, Claude API. -> harness: claude-code (needs ANTHROPIC_API_KEY)
   d. Cloud, OpenAI Codex. -> harness: codex (needs OPENAI_API_KEY)
4. Human approval before each build (label mogra:approved)? (default: no)
5. Custom domain for Pages? (default: none)

## 3. Get the templates from the release
`git clone --depth 1 --branch v0.3.0-pages-spa https://github.com/rajeevkannav/ProductionLine.git "$TMPDIR/mogra-v0.3.0-pages-spa"`
Use templates/spoke/ from that clone. Do not take anything from the main branch.

## 4. Write the files
- .github/workflows/mogra.yml: copy templates/spoke/.github/workflows/mogra.yml unchanged. It must
  call `rajeevkannav/ProductionLine/.github/workflows/mogra.yml@v0.3.0-pages-spa` with
  `control_plane_ref: "v0.3.0-pages-spa"`. Pass only the secrets that file already lists.
- .mogra.yaml (new):
  ```yaml
  # ProductionLine (mogra) spoke config. Protected: automated PRs may not change this file.
  version: 1
  runtime:
    build: <local|cloud>
    harness: <from question 3>
    model: <from question 3>
  human_in_the_loop:
    enabled: <from question 4>
  outcome:
    blueprint: <product name, kebab-case>
    mode: greenfield-stack
  deployment:
    target: github-pages
    # custom_domain: <from question 5, only if given>
  ```
- .github/ISSUE_TEMPLATE/: copy todomvc.yml; rename the form to the product name, and keep only the
  chosen stacks in the stack dropdown.
- .github/dependabot.yml and SECURITY.md: copy if missing (put my contact details in SECURITY.md
  only if I give them; otherwise point to private vulnerability reporting).
- .gitignore: add any template lines that are missing; keep mine.
- If a custom domain was given, write it to public/CNAME.
- Validate: `node "$TMPDIR/mogra-v0.3.0-pages-spa/src/cli.mjs" validate` must pass if Node 22+ is
  available; otherwise check the YAML parses.

## 5. Repository settings (show me the list, apply after I say yes)
```sh
R=OWNER/REPO
gh api -X PUT repos/$R/actions/permissions/workflow -f default_workflow_permissions=write -F can_approve_pull_request_reviews=true
gh api -X PATCH repos/$R -F allow_auto_merge=true -F delete_branch_on_merge=true
gh api -X POST repos/$R/pages -f build_type=workflow   # if Pages already exists: gh api -X PUT repos/$R/pages -f build_type=workflow
gh api -X PUT repos/$R/private-vulnerability-reporting
```
Labels (create if missing, `gh label create <name> --force`): mogra:run, mogra:approved,
mogra:built, mogra:epic, mogra:queued, mogra:next, mogra:regenerate.

## 6. Tokens (I do this part; you tell me exactly what to do and then check)
- MOGRA_BOT_TOKEN (always): a fine-grained personal access token from
  https://github.com/settings/personal-access-tokens/new . Repository access: only this repo (an
  existing mogra token works too if I add this repo to its list). Permissions: Contents, Issues and
  Pull requests: Read and write. Then I run: `gh secret set MOGRA_BOT_TOKEN -R OWNER/REPO`
  (it is needed so merges and chained issues trigger the next workflow runs).
- Only for the build option I chose: GEMINI_API_KEY (https://aistudio.google.com/apikey),
  ANTHROPIC_API_KEY or OPENAI_API_KEY, set the same way. Local builds need none.
- Confirm with `gh secret list -R OWNER/REPO` and tell me what is still missing.

## 7. Land it
The workflow only runs from the default branch. Ask me: open a PR (default) or push straight to the
default branch. Commit message: "chore: set up ProductionLine (mogra) v0.3.0-pages-spa".

## 8. Finish
- Show a short checklist of what is done and anything still open.
- If I chose local builds, tell me how to build an issue:
  `git clone https://github.com/rajeevkannav/ProductionLine.git && cd ProductionLine && git checkout v0.3.0-pages-spa`
  then `node src/local-runner.mjs build --repo OWNER/REPO --issue <N>` (needs Node 22+ and the
  `claude` CLI signed in). The PR it opens is labelled mogra:built, which starts verification.
- Offer to open the first issue from the issue template, e.g. "Build <product> (<first stack>)".
- To upgrade later: change the tag in both places in .github/workflows/mogra.yml to the new
  vX.Y.Z-pages-spa.
  Pushing that change needs a GitHub login allowed to edit workflows (the `workflow` scope; `gh auth
  refresh -s workflow`, or push from a `gh repo clone`). With local builds, run
  `node src/local-runner.mjs refresh --repo OWNER/REPO` afterwards so open PRs verify on the new tag.
````
