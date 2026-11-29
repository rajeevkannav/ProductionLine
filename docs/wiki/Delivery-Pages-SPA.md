# Delivery: Pages SPA

**Tag:** `mogra.yml@v0.4.0-pages-spa` · **Pipeline:** intake → build → `verify-node-spa` → deploy · **Reference:** [TodoMVC-Plus](https://github.com/rajeevkannav/TodoMVC-Plus)

For products made of one or more static single-page apps. Each stack lives in `stacks/<stack>/` and is published at `https://<owner>.github.io/<repo>/<stack>/`, with a generated portal at the site root.

## Stacks

| Stack | Toolchain |
| :--- | :--- |
| `react19-ts-vite` | React 19 + TypeScript + Vite + Tailwind CSS v4 + ARIA/Radix |
| `vue3-ts-vite` | Vue 3.5 + TypeScript + Vite + Reka UI |
| `svelte5-ts-vite` | Svelte 5 (Runes) + TypeScript + Vite + Melt UI |
| `angular-ts` | Angular 19+ Standalone Signals + Angular CDK/ARIA |
| `solid-ts-vite` | SolidJS + TypeScript + Vite + Kobalte ARIA |

All stacks share one UI contract (same DOM skeleton, class names and design tokens), enforced by the builder's static gate.

## Setup

Paste [setup/pages-spa.md](https://github.com/rajeevkannav/ProductionLine/blob/main/setup/pages-spa.md) into Claude Code in the product repository. By hand, the same steps are in [templates/spoke/README.md](https://github.com/rajeevkannav/ProductionLine/blob/main/templates/spoke/README.md). In short:

1. `.github/workflows/mogra.yml` from `templates/spoke/` (pins the tag), plus `.mogra.yaml` with `outcome.mode: greenfield-stack` and `deployment.target: github-pages`.
2. Settings: workflow permissions read/write and allowed to create PRs, auto-merge on, Pages source **GitHub Actions**.
3. Secrets: `MOGRA_BOT_TOKEN`; plus `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` only for cloud builds.

## What `verify-node-spa` checks

Protected paths, Gitleaks, `npm install`, typecheck, lint, unit tests, Playwright e2e (including 320px reflow and axe-core WCAG 2.2 AA), production build, `npm audit --omit=dev --audit-level=high`, and a CycloneDX SBOM artifact.

## Deploy

After merge, `deploy` builds every `stacks/*` with its sub-path base, links the shared theme, generates the portal (stack cards with each stack's latest issue, PR, CI time and token use) and publishes to Pages. `repository_dispatch` (`mogra.trigger`) republishes without a new build.

## Typical issues

- New stack: open the issue form, pick the stack. The issue is retitled and labelled `stack:<id>`.
- Change an existing stack: open an issue for that stack; mogra works on the existing code (`mogra:regenerate` with `mogra:run` rebuilds it from scratch instead).
