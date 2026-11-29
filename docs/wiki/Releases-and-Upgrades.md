# Releases and Upgrades

## Tags

Each release `vX.Y.Z` is tagged once per delivery: `vX.Y.Z-pages-spa`, `vX.Y.Z-rails`, `vX.Y.Z-rails-native`. Each tag points at a release commit whose `.github/workflows/mogra.yml` holds only that delivery's jobs; the rest of the tree (templates, setup prompts, scripts) is identical to the release. Plain `vX.Y.Z` tags mark the release on `main`.

`main` also keeps `mogra-sdlc.yml`, the older pipeline with every job, for spokes that still call `mogra-sdlc.yml@main`. It is deprecated: its graph shows skipped jobs from other deliveries, and `@main` picks up every change as soon as it merges.

## Upgrading a product

Change the tag in both places in the spoke's `.github/workflows/mogra.yml`:

```yaml
    uses: rajeevkannav/ProductionLine/.github/workflows/mogra.yml@v0.5.0-pages-spa
    with:
      control_plane_ref: "v0.5.0-pages-spa"
```

Read the [CHANGELOG](https://github.com/rajeevkannav/ProductionLine/blob/main/CHANGELOG.md) first. If the new release adds or removes secrets, update the `secrets:` block to match: GitHub rejects a call that passes a secret the workflow does not declare.

Pushing that change needs a GitHub login that may edit workflows. A token without the `workflow` scope is refused with *refusing to allow an OAuth App to create or update workflow*; run `gh auth refresh -s workflow`, or push from a `gh repo clone`.

With local builds, run `node src/local-runner.mjs refresh --repo OWNER/REPO` from a checkout of the new release after the upgrade merges: it brings every open `mogra:built` PR up to date with `main` and relabels it, so each one verifies on the new tag instead of the one it was built against.

Moving from `mogra-sdlc.yml@main`: switch to your delivery's tag, and drop secrets the delivery does not use (for example the `ANDROID_*` secrets on `rails`).

## Cutting a release (maintainers)

1. Bump `version` in `package.json` and the tags in `templates/*/.github/workflows/mogra.yml` and `setup/*.md`; update the CHANGELOG. `npm run check` must pass (tests check that templates and prompts name the package version).
2. Merge to `main`, tag `vX.Y.Z` and publish the GitHub release.
3. On `main`: `node scripts/build-pipelines.mjs --release vX.Y.Z`, then push the tags it prints.

The delivery pipelines are built from the job fragments in `pipelines/`; delivery-specific lines are wrapped in `# @if <tag>` … `# @endif`.
