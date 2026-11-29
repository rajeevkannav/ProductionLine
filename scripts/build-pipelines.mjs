#!/usr/bin/env node
/**
 * Builds mogra's reusable delivery pipelines from the job fragments in pipelines/.
 *
 * Every product calls the same file, `.github/workflows/mogra.yml`, and the tag picks its delivery:
 *
 *   uses: rajeevkannav/ProductionLine/.github/workflows/mogra.yml@v0.2.1-pages-spa   (TodoMVC+)
 *   uses: rajeevkannav/ProductionLine/.github/workflows/mogra.yml@v0.2.1-rails       (JumpStart)
 *
 * Each tag points at a release commit whose mogra.yml holds only that delivery's jobs, so a Pages SPA
 * never shows Rails, Android or iOS jobs. main keeps the fragments plus the old all-jobs
 * mogra-sdlc.yml for spokes that have not moved to a tag yet.
 *
 * Fragments mark delivery-specific lines with `# @if <tag>[,<tag>...]` ... `# @endif`; `{{name}}`
 * placeholders are filled per delivery.
 *
 *   node scripts/build-pipelines.mjs                  write .github/workflows/mogra-sdlc.yml
 *   node scripts/build-pipelines.mjs --check          exit 1 if mogra-sdlc.yml is out of date
 *   node scripts/build-pipelines.mjs --release v0.2.1 create local tags v0.2.1-<delivery> (push them yourself)
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const VERIFY_PROFILES = ['node-spa', 'rails-pg', 'android-apk', 'ios-xcode'];
// mobile-release and none merge the verified PR without a deploy step.
export const DEPLOY_TARGETS = ['github-pages', 'render', 'railway', 'mobile-release', 'none'];
const HOSTED_TARGETS = ['render', 'railway'];
const DEPLOY_TAG = { 'github-pages': 'pages', render: 'render', railway: 'railway' };
const DEPLOY_STEP = { 'github-pages': 'deployment', render: 'render_deploy', railway: 'railway_deploy' };

/** One pipeline per kind of delivery; a release tags each as `<version>-<id>`. */
export const DELIVERIES = [
  {
    id: 'pages-spa',
    file: 'mogra.yml',
    name: 'ProductionLine (mogra) · Pages SPA delivery',
    verify: ['node-spa'],
    deploy: ['github-pages'],
  },
  {
    id: 'rails',
    file: 'mogra.yml',
    name: 'ProductionLine (mogra) · Rails delivery',
    verify: ['rails-pg'],
    deploy: ['railway', 'render'],
  },
  {
    // Rails plus Hotwire Native clients; move a Rails product here when it starts its Android/iOS issues.
    id: 'rails-native',
    file: 'mogra.yml',
    name: 'ProductionLine (mogra) · Rails + Hotwire Native delivery',
    verify: ['rails-pg', 'android-apk', 'ios-xcode'],
    deploy: ['railway', 'render', 'mobile-release'],
  },
];

/** Kept on main so spokes still calling mogra-sdlc.yml keep working; it carries every job. */
export const LEGACY_PIPELINE = {
  id: 'all',
  file: 'mogra-sdlc.yml',
  name: 'ProductionLine (mogra) Autonomous SDLC (all deliveries, deprecated)',
  verify: VERIFY_PROFILES,
  deploy: DEPLOY_TARGETS,
};

/** Keep lines inside `# @if a,b` blocks only when one of the tags is active. Blocks do not nest. */
export function applyConditionals(text, tags) {
  const out = [];
  let keep = true;
  let open = false;
  for (const line of text.split('\n')) {
    const ifMatch = line.match(/^\s*# @if (\S+)\s*$/);
    if (ifMatch) {
      if (open) throw new Error(`nested # @if: ${line.trim()}`);
      open = true;
      keep = ifMatch[1].split(',').some((t) => tags.has(t));
      continue;
    }
    if (/^\s*# @endif\s*$/.test(line)) {
      if (!open) throw new Error('# @endif without # @if');
      open = false;
      keep = true;
      continue;
    }
    if (keep) out.push(line);
  }
  if (open) throw new Error('unclosed # @if');
  return out.join('\n');
}

function expr(parts) {
  return parts.length ? `\${{ ${parts.join(' || ')} }}` : "''";
}

function placeholders(def) {
  const verifyJobs = def.verify.map((p) => `verify-${p}`);
  const hosted = def.deploy.filter((t) => HOSTED_TARGETS.includes(t));
  const hasPages = def.deploy.includes('github-pages');

  const gate = [
    "needs.intake.outputs.hitl_enabled == 'false'",
    "needs.discover-spec-build.outputs.pr_number != ''",
    // Security-sensitive changes wait for a mogra:approved label (jobs/approval.yml).
    "needs.approval.result == 'success'",
    "needs.approval.outputs.hold != 'true'",
  ];
  if (verifyJobs.length === 1) {
    gate.push(`needs.${verifyJobs[0]}.result == 'success'`);
  } else {
    for (const job of verifyJobs) gate.push(`(needs.${job}.result == 'success' || needs.${job}.result == 'skipped')`);
    gate.push(`(${verifyJobs.map((job) => `needs.${job}.result == 'success'`).join(' || ')})`);
  }
  const ifLines = [];
  // repository_dispatch (mogra.trigger) republishes the Pages portal without a new build.
  if (hasPages) ifLines.push("      (always() && github.event_name == 'repository_dispatch') ||");
  ifLines.push(`      (always() &&\n       ${gate.join(' &&\n       ')})`);

  // Pages may not deploy from a pull_request run (refs/pull/N/merge): that run has no environment and
  // hands the Pages deploy to a repository_dispatch run on main.
  const pagesEnv = "(github.event_name != 'pull_request' && 'github-pages' || '')";
  let environment;
  if (!hosted.length && hasPages) environment = `\${{ ${pagesEnv.slice(1, -1)} }}`;
  else if (!hasPages) environment = '${{ needs.intake.outputs.deploy_target }}';
  else environment = `\${{ contains(fromJSON('${JSON.stringify(hosted)}'), needs.intake.outputs.deploy_target) && needs.intake.outputs.deploy_target || ${pagesEnv} }}`;

  return {
    name: def.name,
    delivery: def.id,
    verify_profiles: def.verify.join(','),
    deploy_targets: def.deploy.join(','),
    deploy_needs: `[${['intake', 'discover-spec-build', ...verifyJobs, 'approval'].join(', ')}]`,
    deploy_if: ifLines.join('\n'),
    deploy_environment: environment,
    deploy_url: expr(
      def.deploy.filter((t) => DEPLOY_STEP[t]).map((t) => `steps.${DEPLOY_STEP[t]}.outputs.${t === 'github-pages' ? 'page_url' : 'app_url'}`),
    ),
    page_url: hasPages ? '${{ steps.deployment.outputs.page_url }}' : "''",
    hosted_status: expr(hosted.map((t) => `steps.${DEPLOY_STEP[t]}.outputs.status`)),
    settings_summary: hosted.length ? '${{ steps.config_probe.outputs.summary }}' : "''",
    chain_health_gate: def.deploy.includes('railway')
      ? " &&\n          (needs.intake.outputs.deploy_target != 'railway' || steps.railway_deploy.outputs.healthy == 'true')"
      : '',
  };
}

export function renderPipeline(def, fragmentsDir = join(ROOT, 'pipelines')) {
  for (const p of def.verify) if (!VERIFY_PROFILES.includes(p)) throw new Error(`${def.file}: unknown verify profile ${p}`);
  for (const t of def.deploy) if (!DEPLOY_TARGETS.includes(t)) throw new Error(`${def.file}: unknown deploy target ${t}`);
  const tags = new Set([...def.verify, ...def.deploy.map((t) => DEPLOY_TAG[t]).filter(Boolean)]);
  const parts = [
    'header.yml',
    'jobs/intake.yml',
    'jobs/discover-spec-build.yml',
    ...def.verify.map((p) => `jobs/verify-${p}.yml`),
    'jobs/approval.yml',
    'jobs/deploy.yml',
  ].map((f) => applyConditionals(readFileSync(join(fragmentsDir, f), 'utf8').replace(/\n+$/, ''), tags));
  const values = placeholders(def);
  // `${{ ... }}` is GitHub expression syntax; generator placeholders are bare `{{name}}`.
  const text = parts.join('\n\n').replace(/(?<!\$)\{\{([a-z_]+)\}\}/g, (m, key) => {
    if (!(key in values)) throw new Error(`${def.file}: unknown placeholder ${m}`);
    return values[key];
  });
  return `${text}\n`;
}

function git(args, opts = {}) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts }).trim();
}

/**
 * For each delivery, commit HEAD's tree with .github/workflows/mogra.yml set to that delivery's pipeline
 * (a commit on no branch) and tag it `<version>-<id>`. Uses a throwaway index, so the working tree,
 * the real index and every branch stay untouched. Returns the tags created.
 */
export function releaseDeliveries(version, { deliveries = DELIVERIES } = {}) {
  if (!/^v\d+\.\d+\.\d+$/.test(version)) throw new Error(`release version must look like v1.2.3, got ${version}`);
  const pkgVersion = `v${JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version}`;
  if (version !== pkgVersion) throw new Error(`release ${version} must match package.json (${pkgVersion}): templates and setup/ prompts name that tag`);
  const head = git(['rev-parse', 'HEAD']);
  const tmpIndex = join(mkdtempSync(join(tmpdir(), 'mogra-release-')), 'index');
  const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
  const tags = [];
  for (const def of deliveries) {
    const tag = `${version}-${def.id}`;
    if (git(['tag', '-l', tag])) throw new Error(`tag ${tag} already exists`);
    git(['read-tree', head], { env });
    const blob = git(['hash-object', '-w', '--stdin'], { input: renderPipeline(def) });
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},.github/workflows/${def.file}`], { env });
    const tree = git(['write-tree'], { env });
    const commit = git(['commit-tree', tree, '-p', head, '-m', `release: ${tag} (${def.name})`]);
    git(['tag', '-a', tag, commit, '-m', `${def.name}, ${version}`]);
    tags.push(tag);
  }
  return tags;
}

function main() {
  const releaseAt = process.argv.indexOf('--release');
  if (releaseAt !== -1) {
    const tags = releaseDeliveries(process.argv[releaseAt + 1]);
    console.log(`[build-pipelines] created ${tags.join(', ')}; push with: git push origin ${tags.join(' ')}`);
    return;
  }
  const check = process.argv.includes('--check');
  const def = LEGACY_PIPELINE;
  const target = join(ROOT, '.github/workflows', def.file);
  const next = renderPipeline(def);
  let current = '';
  try {
    current = readFileSync(target, 'utf8');
  } catch {}
  if (current === next) return;
  if (check) {
    console.error(`[build-pipelines] ${def.file} is out of date; run node scripts/build-pipelines.mjs`);
    process.exit(1);
  }
  writeFileSync(target, next);
  console.log(`[build-pipelines] wrote .github/workflows/${def.file}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
