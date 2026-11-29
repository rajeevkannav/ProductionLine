# Security Baseline

The rules every product issue should meet. Copy the ones that apply into an issue's **Acceptance Criteria**; the Rails issue form already starts with the core ones. Each rule names what to test, because a rule without a test is a wish.

The line enforces some of these on its own (marked **line**). The rest are product behaviour, and the issue has to ask for them.

## Access

- [ ] **Not found, not forbidden.** Anything a user may not see returns 404 for signed-out visitors and for signed-in users without access, for existing and missing records alike. *Test both.*
- [ ] **Tenant isolation.** Nothing belonging to one account or user is reachable from another, through pages, the API, background jobs or emails. *Test with two accounts.*
- [ ] **Scoped queries.** Records are loaded through the current account or user (`Current.account.projects.find`), never an unscoped `Model.find(params[:id])`.
- [ ] **Roles at the controller.** Each action that changes data declares the role it needs; the default is the least privileged.
- [ ] **Staff are not users.** Staff-only pages check a staff flag that no form or param can set, and return 404 to everyone else.

## Sensitive actions

- [ ] **Re-authenticate first.** Changing a password, email, two-factor settings, API tokens, billing, ownership, or deleting an account needs a recent password check (sudo mode).
- [ ] **Rate limits.** Sign-in, sign-up, password reset, two-factor, token creation and invitation endpoints are rate limited. *Test the limit.*
- [ ] **Impersonation is bounded.** Staff impersonation needs sudo, expires, shows a banner on every page, can't reach sudo-protected actions, and is written to an audit log.
- [ ] **Audit trail.** Staff actions (impersonation, job retries, configuration, announcements) append to a log that cannot be edited or deleted.
- [ ] **Line:** changes to code like this wait for a `mogra:approved` label before merging ([[Writing Issues|Writing-Issues]]).

## Secrets and tokens

- [ ] **Show once, store a digest.** API tokens and recovery codes are shown once and stored only as digests; lookups compare in constant time.
- [ ] **Revoke, don't delete.** Revoked or expired tokens stop working immediately; revoking keeps the record for the audit trail.
- [ ] **Never displayed.** Pages, logs, emails and error messages never show password digests, OTP secrets, token digests, session ids or environment values. *Test that the response body does not contain them.*
- [ ] **Filtered logs.** New secret-bearing params are added to `filter_parameter_logging`.
- [ ] **Line:** Gitleaks fails any PR with a secret, and tests must generate passwords and tokens at run time.

## Input, output and the browser

- [ ] **No raw HTML from users.** Escape by default; no `html_safe`/`raw`/`innerHTML`/`v-html` on user input.
- [ ] **CSRF on every state change**, including JSON endpoints used by the app's own pages.
- [ ] **Content Security Policy** stays enabled; new third-party scripts are added to it explicitly.
- [ ] **Webhooks are verified.** Incoming webhooks check the provider's signature, reject replays, and are idempotent.
- [ ] **Redirects stay home.** Redirects to a `return_to` or `next` param only go to the app's own paths.

## Data

- [ ] **Encrypt what would hurt.** OTP secrets and third-party tokens use encrypted attributes.
- [ ] **Delete means gone.** Account deletion signs the user out everywhere and schedules personal data for removal; billing records required by law are kept.
- [ ] **Retention.** Anything kept "for a while" has a job that removes it, with a test.

## Dependencies and deploys

- [ ] **Line:** Brakeman, bundler-audit / `npm audit`, CodeQL and an SBOM run on every PR.
- [ ] **One lockfile**, so CI and production install the same packages.
- [ ] **Patched libraries have a guard test** that fails when the patched internals change.
- [ ] **Production config is checked:** mail delivery works (not `:test` at launch), `force_ssl` is on, `/up` sends `X-App-Revision` so the line can confirm which release is live, and `/up/config` reports missing setting names (never values) to a token-holding caller only.
