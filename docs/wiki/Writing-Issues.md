# Writing Issues

Each issue becomes one focused change that an agent builds and an independent job verifies. Issues written this way build in one pass.

## Size

- **About 20 files per issue.** A mechanical change across 50+ files (moving every view's text into locale files, renaming across the app) runs long and is harder to review. Split it by area: for example "layout, sign-in and settings" first, then "accounts, billing, staff and emails".
- **One outcome per issue.** If the acceptance criteria describe two features, open two issues and chain them as sub-issues of a milestone epic.

## Structure

Use the issue form. The sections that matter most:

- **Outcome**: start with a short *Context* paragraph naming the models, concerns, routes and conventions already on `main` that the change must use. The agent reads the code too, but naming them keeps it from inventing parallel ones.
- **Files** (optional): a list of paths or globs the change may touch. Anything else is reverted. Use it for documentation-only or narrowly scoped work.
- **Acceptance Criteria**: behaviour the tests can check (responses, redirects, records, emails, visible text), plus the security rules that apply (who gets a 404, what needs sudo, what must never be shown).

## What the line will not do

- **Edit existing Gemfile lines.** The Gemfile is append-only: new gems are kept, but a version pin or option change on an existing gem is reverted. `Gemfile.lock` already pins versions; protect fragile integrations with a test that fails when the library changes instead.
- **Change `.github/` or `.mogra.yaml`.** Those are owner-only; change them in a hand-written PR.
- **Commit secrets.** Tests use generated passwords and tokens; the secret scan fails the PR otherwise.

## Documenting your product

Your product's README and wiki are about the product: what it does, how to run and deploy it, its architecture, testing and security. Credit the line in one line and a Credits section, for example:

> Built and verified, issue by issue, by [ProductionLine (`mogra`)](https://github.com/rajeevkannav/ProductionLine).

Leave out how the line works (pipeline jobs, branch names, labels, verification gates, models); that belongs here, in ProductionLine's own docs, and it changes from release to release.

## Production checks to plan for

- **Email**: until the product has an HTTP email API, production mail uses `:test` and every email is dropped. The verify job warns about it; plan the email issue before inviting users.
- **One JavaScript lockfile**: keep the one your Dockerfile uses.
