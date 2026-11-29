# Delivery: Rails

**Tag:** `mogra.yml@v0.5.0-rails` · **Pipeline:** intake → build → `verify-rails-pg` → deploy · **Reference:** [JumpStart_Pro_Plus](https://github.com/rajeevkannav/JumpStart_Pro_Plus)

For one Rails 8 app (`rails8-pg-hotwire`: PostgreSQL, Hotwire, Tailwind CSS v4, Solid Queue/Cache/Cable on Postgres, no Redis) grown one issue at a time (`outcome.mode: incremental-feature`). The app lives at the repository root.

## Setup

Paste [setup/rails.md](https://github.com/rajeevkannav/ProductionLine/blob/main/setup/rails.md) into Claude Code in the product repository (an empty repository is fine). By hand: [templates/spoke-rails/README.md](https://github.com/rajeevkannav/ProductionLine/blob/main/templates/spoke-rails/README.md).

| Secret | Needed |
| :--- | :--- |
| `MOGRA_BOT_TOKEN` | Always. Fine-grained PAT whose repository access includes this repo; Contents, Issues, Pull requests: read and write. |
| `RAILS_MASTER_KEY` | Always. `openssl rand -hex 16`; mogra encrypts credentials with it during `rails new`. Set the same value on the host. |
| `RAILWAY_APP_URL` | Railway, recommended: mogra checks `/up` after each merge and only then chains the next issue. |
| `MOGRA_PROBE_TOKEN` | Optional: the same random value as a GitHub secret and a host variable. After each deploy mogra asks `/up/config` which settings are missing and lists their names in the issue comment (see *Settings check* below). |
| `RENDER_DEPLOY_HOOK_URL`, `RENDER_APP_URL` | Render target only. |
| `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | Cloud builds only. |

## First issue: the walking skeleton

Open a Feature issue with Target Stack `rails8-pg-hotwire` asking for the skeleton (Postgres, Solid Queue/Cache/Cable, Tailwind, `/up`). mogra runs `rails new` itself, switches production to one `DATABASE_URL`, and writes `railway.toml` (or `render.yaml`). The model only adds the issue's features.

Issues can steer the builder with a **Generators** section (allow-listed `rails generate` commands) and a **Files** section (the only paths the model may change).

## Hosting

**Railway + Neon (no credit card):** after the skeleton merges, create a Neon project (direct connection string, pooling off), deploy the repo on Railway, set `DATABASE_URL`, `RAILS_MASTER_KEY` and `PORT=80`, generate a domain, and save it as `RAILWAY_APP_URL`. When Railway's free credit runs out the service stops; nothing is billed. Avoid always-on pollers (`SOLID_QUEUE_IN_PUMA`), which keep the service and Neon awake.

**Render:** `deployment.target: render`; create the service from `render.yaml`, set `RAILS_MASTER_KEY`, and add `RENDER_DEPLOY_HOOK_URL` / `RENDER_APP_URL` secrets. Render asks for a card.

## What `verify-rails-pg` checks

Protected paths, Gitleaks, a Postgres 16 service, Minitest, RuboCop, Brakeman, bundler-audit, a production boot smoke check, Playwright tests, a UI review (screenshots signed out and in, 320px reflow) summarised on the PR, and CycloneDX SBOMs.

## Mobile clients (`rails-native`)

The `rails` pipeline has no mobile jobs. When the product starts its Android/iOS clients:

1. In `.github/workflows/mogra.yml`, change both tags to `v0.5.0-rails-native`.
2. Pass the four `ANDROID_*` secrets (only needed for signed release APKs; debug APKs need none).
3. Android issues build locally like Rails ones (`local-runner next`): Claude works only in `clients/android/`. With a JDK and the Android SDK installed, the runner also runs Gradle locally; otherwise GitHub runs it. Each verified Android PR publishes `<repo>-android-debug-apk` on its Actions run.
4. Open issues labelled `android` / `ios` (or titled `feat(android): …`). They build under `clients/android` (`verify-android-apk`, Ubuntu, debug `.apk` artifact) and `clients/ios` (`verify-ios-xcode`, macOS, Simulator build). A signed `.ipa` needs an Apple Developer account.

## Deploy checks

After a merge, mogra waits for the host, then confirms the release:

- **Which commit is live.** Send `X-App-Revision: <commit SHA>` on every response. Apps bootstrapped by mogra v0.5.0+ do it in `config/initializers/app_revision.rb`; for older apps add:
  ```ruby
  revision = ENV["RAILWAY_GIT_COMMIT_SHA"].presence || ENV["RENDER_GIT_COMMIT"].presence
  Rails.application.config.action_dispatch.default_headers["X-App-Revision"] = revision if revision
  ```
- **Settings check** (optional). With `MOGRA_PROBE_TOKEN` set on GitHub and the host, mogra calls `GET /up/config` with the header `X-Mogra-Probe: <token>` and lists the missing setting names in the issue comment. The app's endpoint must:
  - compare the header with `ENV["MOGRA_PROBE_TOKEN"]` in constant time (`ActiveSupport::SecurityUtils.secure_compare`) and answer **404** when either is blank or they differ;
  - answer `200` with `{"missing": [...], "optional_missing": [...]}`: names of environment variables only, never values, prefixes or lengths. `missing` is what the app needs to work properly; `optional_missing` is what keeps a feature off;
  - skip sessions, CSRF and caching, and be rate limited.

  Values never leave the host. A 404 in the comment means the endpoint isn't built yet or the token differs between GitHub and the host.
