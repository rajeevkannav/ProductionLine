# How the Line Works

## The pipeline

Every delivery runs the same four stages; only the verify jobs differ.

| Job | What it does | Notes |
| :--- | :--- | :--- |
| `intake` | Reads the issue (or the locally built PR's `mogra/issue-<N>-<stack>` branch), routes it to a stack, labels it `stack:<id>` + `mogra:active`. | Fails with a clear error if the stack or deploy target belongs to a different delivery. Skips `mogra:epic` issues and newly opened `mogra:queued` ones. Only issues written by someone with write access (owner, member, collaborator) start it. |
| `discover-spec-build` | Cloud builds: runs the configured harness on branch `mogra/issue-<N>-<stack>` and opens the PR. | With `runtime.build: local` it only picks up the PR you built locally. |
| `verify-<profile>` | Checks out the PR in a fresh runner and runs the gates the builder cannot touch. | `node-spa`, `rails-pg`, `android-apk`, `ios-xcode` |
| `deploy` | Squash-merges, deploys, comments the result on the issue, starts the next chained issue. | Pages, Railway, Render or mobile artifacts |

Builders may never change `.github/workflows/` or `.mogra.yaml`; the verify job fails the PR if they do.

## Labels

| Label | Meaning |
| :--- | :--- |
| `mogra:run` | Start (or re-run) a build for this issue. |
| `mogra:approved` | Approval when `human_in_the_loop.enabled: true`. |
| `mogra:built` | Set by the local runner on its PR; starts verification on GitHub. |
| `mogra:epic` | A parent issue; never built itself. |
| `mogra:queued` | A sub-issue waiting for its turn in a chain. |
| `mogra:next` | Local mode: the chain marked this issue as next; `local-runner next` builds it. |
| `mogra:regenerate` | With `mogra:run`: rebuild an already merged greenfield stack from scratch. |

## Local vs cloud builds

- **Local** (`runtime.build: local`, harness `claude-code`): you run `node src/local-runner.mjs build --repo OWNER/REPO --issue N` (or `next`) from a ProductionLine checkout at your delivery's tag. Claude Code edits the app in a separate worktree, the runner applies mogra's rules and checks, pushes one commit and opens a PR labelled `mogra:built`. GitHub verifies, merges and deploys. No AI key is stored on GitHub.
- **Cloud**: the `discover-spec-build` job runs the harness on a GitHub runner with `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`.

## Sub-issue chains

Create a parent issue labelled `mogra:epic` and add the steps as GitHub sub-issues, each labelled `mogra:queued`. Label the first `mogra:run`. After each verified deploy, mogra starts the next open sub-issue (or, in local mode, labels it `mogra:next`) and closes finished parents. Parents can nest (roadmap → milestone → issue). A failed run stops the chain; fix and re-run that issue with `mogra:run`. Chaining needs `MOGRA_BOT_TOKEN`, because events made with `github.token` do not trigger workflows.
