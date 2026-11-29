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

**Pages shows a stack as "No issue yet"**
The portal links a stack to an issue only when that issue is labelled `stack:<id>` (intake adds it) or names the stack. Open the issue through the issue form.
