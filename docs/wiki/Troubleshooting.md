# Troubleshooting

**`Stack <id> needs the <profile> verify job, which the <delivery> pipeline does not include`**
The spoke is pinned to the wrong delivery (for example an `android` issue on `-rails`). Switch the tag to the delivery that has that job, such as `-rails-native`.

**`Invalid secret, <NAME> is not defined in the referenced workflow`**
The spoke passes a secret its delivery does not declare. Remove that line from the `secrets:` block.

**`HTTP 403: Resource not accessible by personal access token` during intake**
`MOGRA_BOT_TOKEN` cannot write Issues here: add this repository to the token's *Repository access* list, with Contents, Issues and Pull requests set to read and write.

**The next chained issue never starts**
Chaining needs `MOGRA_BOT_TOKEN` (events from `github.token` do not trigger workflows). On Railway it also waits for `/up` to return 200 for the merged commit; set `RAILWAY_APP_URL`.

**`SECURITY VIOLATION: Automated PR attempted to modify protected CI or factory config files`**
The PR changed `.github/workflows/` or `.mogra.yaml`. Those are owner-only; make that change in a separate, hand-written PR.

**Local runner: issue is locked**
Another `local-runner build|next` is already working on that issue. Locks left by a stopped process are taken over automatically.

**Local runner: `Claude usage limit reached`**
Claude Code stopped on your plan's usage limit. Nothing was pushed and the issue is labelled `mogra:next` again: run `next` once the limit resets.

**Local runner: `Gemfile is append-only: kept the existing line for <gem>`**
Claude edited an existing gem line (usually a version pin); mogra keeps the Gemfile append-only and restored the old line. `Gemfile.lock` already pins versions. Don't write issues that ask to change existing gem lines.

**Local runner: `used N turns, over the --max-turns limit`**
The issue was too big for one pass. It may still pass, but split issues like it into pieces of about 20 files (see [[Writing Issues|Writing-Issues]]).

**Local runner: `This runner is ProductionLine X, but the product's workflow pins vY`**
Your checkout and the product's pinned tag differ, so the build follows different rules from the GitHub verify job. Check out the pinned tag, or upgrade the product.

**`refusing to allow an OAuth App to create or update workflow` when pushing a tag change**
Your GitHub login lacks the `workflow` scope. Run `gh auth refresh -s workflow`, or push from a `gh repo clone`.

**Railway: `Railway's GitHub deployment still reads 'in_progress' after 15 minutes, but … is live and healthy`**
Railway sometimes never finishes its GitHub deployment status. mogra falls back to the app's health check and moves the chain on; check the Railway dashboard if the release looks old.

**Warning: `More than one JavaScript lockfile`**
Keep the lockfile your Dockerfile and `bin/` scripts use (for example `yarn.lock`) and delete the others, so local, CI and production install the same packages.

**Warning: `Production mail uses delivery_method :test`**
No email leaves the app (confirmations, password resets, invitations). Fine for a first deploy; add an HTTP email API (for example Resend) before real users sign up.

**A verified PR is labelled `mogra:needs-approval` and didn't merge**
It changes security-sensitive code (the PR comment lists the files). Review the diff and add the `mogra:approved` label; verification runs again and the PR merges. An approval from before the latest commit, or from someone without write access, doesn't count. To change what counts as sensitive, see [[Writing Issues|Writing-Issues]].

**Deploy comment: `still runs <sha> after 3 minutes`**
The app answered with an older `X-App-Revision`: the new release didn't go live (a failed build or boot on the host, or the host is still switching over). Check the host's deploy logs; the chain waits until a deploy is confirmed.

**Notice: `Add an X-App-Revision header`**
The app can't say which commit it runs, so the line trusts the health check alone. New Rails apps send it from `config/initializers/app_revision.rb`; for an existing app, set `config.action_dispatch.default_headers["X-App-Revision"]` from `RAILWAY_GIT_COMMIT_SHA` (or `RENDER_GIT_COMMIT`).

**Deploy comment: `Settings check: /up/config answered 404`**
The app has no `/up/config` endpoint yet, or `MOGRA_PROBE_TOKEN` differs between the GitHub secret and the host variable (the endpoint can't say which, by design). See *Deploy checks* in [[Delivery: Rails|Delivery-Rails]].

**Deploy comment: `Missing settings: …`**
The live app reports those environment variables as unset: set them on the host (Railway → Variables). `Features off until set` lists optional ones.

**Pages shows a stack as "No issue yet"**
The portal links a stack to an issue only when that issue is labelled `stack:<id>` (intake adds it) or names the stack. Open the issue through the issue form.
