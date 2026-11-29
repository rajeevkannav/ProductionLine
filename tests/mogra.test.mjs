import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.mjs';
import { SUPPORTED_STACKS } from '../src/conventions.mjs';
import { formatEvidenceLedger } from '../src/evidence.mjs';
import { collectStaticIssues, CROSS_STACK_UI, writeGeneratedFiles, writeRunMetrics } from '../src/free-tier-builder.mjs';
import { resolveAgentPlan } from '../src/harness-runner.mjs';
import { buildIssueUpdate, resolveIssueStack } from '../src/issue-router.mjs';
import { countMinitestRuns, mergeGemfile, missingTestChanges, parseGenerators, summarizeFailure, withoutLockfiles } from '../src/incremental-builder.mjs';
import { generateShowcasePortal, matchStackArtifacts, parseMograBranch, productStacks } from '../src/pages-portal.mjs';
import { applyConditionals, DELIVERIES, LEGACY_PIPELINE, renderPipeline } from '../scripts/build-pipelines.mjs';
import { applyTheme, injectThemeLink, THEME_SOURCE } from '../src/pages-theme.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const delivery = (id) => renderPipeline(DELIVERIES.find((d) => d.id === id));
const PAGES_PIPELINE = delivery('pages-spa');
const RAILS_PIPELINE = delivery('rails');

test('loads convention-first defaults with HITL disabled, security gates on, and 8 supported stacks', () => {
  const cfg = loadConfig({ controlPlaneDir: ROOT });
  assert.equal(cfg.human_in_the_loop.enabled, false);
  assert.equal(cfg.runtime.harness, 'gemini-cli');
  assert.equal(cfg.outcome.stack, 'react19-ts-vite');
  assert.equal(cfg.outcome.mode, 'greenfield-stack');
  assert.equal(cfg.deployment.target, 'github-pages');
  assert.equal(cfg.gates.protected_paths_enforced, true);
  assert.equal(cfg.gates.secret_scan_required, true);
  assert.deepEqual(
    Object.keys(SUPPORTED_STACKS),
    [
      'react19-ts-vite',
      'vue3-ts-vite',
      'svelte5-ts-vite',
      'angular-ts',
      'solid-ts-vite',
      'rails8-pg-hotwire',
      'android-hotwire-native',
      'ios-hotwire-native',
    ],
  );
});

test('spoke repo overrides only requested fields while keeping conventions', () => {
  const spoke = mkdtempSync(join(tmpdir(), 'mogra-spoke-'));
  try {
    writeFileSync(
      join(spoke, '.mogra.yaml'),
      [
        'runtime:',
        '  harness: codex',
        '  model: gpt-5-codex',
        'agents:',
        '  qa-reflow-verifier:',
        '    harness: claude-code',
        '    model: claude-sonnet-4-5',
      ].join('\n'),
    );
    const cfg = loadConfig({ controlPlaneDir: ROOT, spokeDir: spoke });
    assert.equal(cfg.runtime.harness, 'codex');
    assert.equal(cfg.outcome.stack, 'react19-ts-vite');
    const verifier = resolveAgentPlan({ agentName: 'qa-reflow-verifier', config: cfg, controlPlaneDir: ROOT });
    assert.equal(verifier.harness, 'claude-code');
    assert.equal(verifier.model, 'claude-sonnet-4-5');
    assert.ok(verifier.skills.includes('playwright-a11y-reflow-gate'));
  } finally {
    rmSync(spoke, { recursive: true, force: true });
  }
});

test('rejects invalid stack names during config validation', () => {
  const spoke = mkdtempSync(join(tmpdir(), 'mogra-bad-'));
  try {
    writeFileSync(join(spoke, '.mogra.yaml'), 'outcome:\n  stack: unknown-stack\n');
    assert.throws(() => loadConfig({ controlPlaneDir: ROOT, spokeDir: spoke }), /Unsupported outcome\.stack/);
  } finally {
    rmSync(spoke, { recursive: true, force: true });
  }
});

test('issue router resolves all TodoMVC+ stacks and updates issue metadata idempotently', () => {
  const cfg = loadConfig({ controlPlaneDir: ROOT });
  const frontendStacks = ['react19-ts-vite', 'vue3-ts-vite', 'svelte5-ts-vite', 'angular-ts', 'solid-ts-vite'];
  for (const stackId of frontendStacks) {
    const resolved = resolveIssueStack({
      body: `### TodoMVC+ Stack\n\n${stackId}\n\n### Goal\nBuild TodoMVC+`,
      defaultStack: cfg.outcome.stack,
    });
    assert.equal(resolved, stackId);
  }

  const first = buildIssueUpdate({
    title: 'Build TodoMVC+',
    body: '### TodoMVC+ Stack\n\nangular-ts',
    labels: ['enhancement'],
    config: cfg,
  });
  assert.equal(first.title, 'Build TodoMVC+ [angular-ts]');
  assert.deepEqual(first.labels.sort(), ['enhancement', 'mogra:active', 'stack:angular-ts']);

  const second = buildIssueUpdate({
    title: first.title,
    body: first.body,
    labels: first.labels,
    config: cfg,
  });
  assert.equal(second.title, first.title);
  assert.equal(second.body, first.body);
});

test('evidence ledger preserves factual pass/fail/not-run states', () => {
  const md = formatEvidenceLedger({
    stack: 'react19-ts-vite',
    harness: 'antigravity',
    model: 'gemini-3.1-flash-lite',
    checks: [
      { name: '320px Reflow', passed: true, command: 'npx playwright test', detail: 'scrollWidth 320 <= 320' },
      { name: 'SBOM', passed: null, command: '', detail: 'Pending' },
    ],
  });
  assert.match(md, /\| 320px Reflow \| PASS \|/);
  assert.match(md, /\| SBOM \| NOT RUN \|/);
});

test('free-tier builder blocks path traversal and protected workflow paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mogra-gen-'));
  try {
    const written = writeGeneratedFiles(dir, { 'src/App.tsx': 'export default function App() {}' });
    assert.deepEqual(written, ['src/App.tsx']);
    assert.throws(() => writeGeneratedFiles(dir, { '../evil.js': 'bad' }), /path traversal/);
    assert.throws(() => writeGeneratedFiles(dir, { '.github/workflows/ci.yml': 'bad' }), /forbidden generated path/);

    const metrics = writeRunMetrics(dir, [
      { phase: 'initial-build', model: 'gemini-3-flash-preview', promptTokenCount: 4000, candidatesTokenCount: 6500, thoughtsTokenCount: 200, totalTokenCount: 10700, elapsedMs: 12000 },
      { phase: 'repair-1', model: 'gemini-3.1-flash-lite', promptTokenCount: 1500, candidatesTokenCount: 800, thoughtsTokenCount: 0, totalTokenCount: 2300, elapsedMs: 3200 },
    ]);
    assert.equal(metrics.totals.calls, 2);
    assert.equal(metrics.totals.totalTokens, 13000);
    assert.ok(existsSync(join(dir, '.mogra-metrics.json')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('showcase portal renders QuantumBlack UI, GitHub timeline, measured & pre-telemetry token economics, and degrades offline', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'mogra-portal-'));
  try {
    const stacksDir = join(tmp, 'stacks');
    mkdirSync(join(stacksDir, 'react19-ts-vite'), { recursive: true });
    writeFileSync(join(stacksDir, 'react19-ts-vite', 'package.json'), '{"name":"react"}');
    mkdirSync(join(stacksDir, 'vue3-ts-vite'), { recursive: true });
    writeFileSync(join(stacksDir, 'vue3-ts-vite', 'package.json'), '{"name":"vue"}');
    writeFileSync(
      join(stacksDir, 'vue3-ts-vite', '.mogra-metrics.json'),
      JSON.stringify({
        schemaVersion: 1,
        provider: 'google-ai-studio-free-tier',
        costUsd: 0,
        totals: { calls: 1, promptTokens: 5120, candidatesTokens: 7400, thoughtsTokens: 100, totalTokens: 12620, elapsedMs: 14500 },
        calls: [{ phase: 'initial-build', model: 'gemini-3-flash-preview' }],
      }),
    );

    const mockFetch = async (url) => {
      if (url.includes('/issues?')) {
        return {
          ok: true,
          json: async () => [
            { number: 1, title: 'Build <script>alert(1)</script> [react19-ts-vite]', state: 'closed', created_at: '2026-11-26T00:00:00Z', closed_at: '2026-11-26T00:04:00Z', html_url: 'https://github.com/o/r/issues/1', labels: [{ name: 'stack:react19-ts-vite' }], body: '' },
            { number: 2, title: 'Build Vue [vue3-ts-vite]', state: 'closed', created_at: '2026-11-27T01:00:00Z', closed_at: '2026-11-27T01:03:00Z', html_url: 'https://github.com/o/r/issues/2', labels: [{ name: 'stack:vue3-ts-vite' }], body: '' },
          ],
        };
      }
      if (url.includes('/pulls?')) {
        return { ok: true, json: async () => [{ number: 19, title: 'feat: #1', state: 'closed', merged_at: '2026-11-26T00:04:00Z', html_url: 'https://github.com/o/r/pull/19', head: { ref: 'mogra/issue-1-react19-ts-vite' } }] };
      }
      if (url.includes('/runs?')) {
        return { ok: true, json: async () => ({ workflow_runs: [{ id: 100, run_number: 18, display_title: 'Issue #1', event: 'issues', status: 'completed', conclusion: 'success', run_started_at: '2026-11-26T00:00:00Z', updated_at: '2026-11-26T00:03:45Z', html_url: 'https://github.com/o/r/actions/runs/100' }] }) };
      }
      return { ok: true, json: async () => ({ jobs: [{ name: 'intake', conclusion: 'success', started_at: '2026-11-26T00:00:00Z', completed_at: '2026-11-26T00:00:09Z' }] }) };
    };

    const outFile = join(tmp, 'pages-dist', 'index.html');
    const result = await generateShowcasePortal({
      repo: 'rajeevkannav/TodoMVC-Plus',
      rootBase: '/TodoMVC-Plus/',
      stacksDir,
      builtStacks: ['react19-ts-vite', 'vue3-ts-vite'],
      controlPlaneDir: ROOT,
      outFile,
      fetchImpl: mockFetch,
    });

    const html = readFileSync(outFile, 'utf8');
    assert.equal(result.telemetry.apiLive, true);
    assert.match(html, /href="\/TodoMVC-Plus\/react19-ts-vite\/"/);
    assert.match(html, /12,620/);
    assert.match(html, /Pre-telemetry run/);
    assert.match(html, /QuantumBlack Design System/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.ok(result.skills.length >= 7);

    const offline = await generateShowcasePortal({
      repo: 'rajeevkannav/TodoMVC-Plus',
      rootBase: '/TodoMVC-Plus/',
      stacksDir,
      builtStacks: ['react19-ts-vite'],
      controlPlaneDir: ROOT,
      outFile: join(tmp, 'offline.html'),
      fetchImpl: async () => { throw new Error('network disabled'); },
    });
    assert.equal(offline.telemetry.apiLive, false);
    assert.match(offline.html, /LOCAL REPOSITORY SNAPSHOT/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('shared TodoMVC+ theme is light-only, unlayered and framework-neutral', () => {
  const css = readFileSync(THEME_SOURCE, 'utf8');
  assert.match(css, /color-scheme:\s*light;/);
  assert.doesNotMatch(css, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(css, /^\s*@(import|layer)\b/m,'unlayered rules must beat each stack\'s own layered styles');
  assert.match(css, /overflow-wrap:\s*anywhere;/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /forced-colors/);
});

test('pages theme links the shared stylesheet into every built stack once', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'mogra-theme-'));
  try {
    for (const stack of ['react19-ts-vite', 'angular-ts']) {
      mkdirSync(join(tmp, stack));
      writeFileSync(join(tmp, stack, 'index.html'), '<html><head><title>x</title></head><body></body></html>');
    }
    const { href, themed } = applyTheme({ pagesDir: tmp, rootBase: '/TodoMVC-Plus', stacks: ['react19-ts-vite', 'angular-ts', 'vue3-ts-vite'] });
    assert.deepEqual(themed, ['react19-ts-vite', 'angular-ts'], 'stacks without a build are skipped');
    assert.match(href, /^\/TodoMVC-Plus\/_mogra\/todomvc-theme\.css\?v=[0-9a-f]{10}$/);
    assert.equal(readFileSync(join(tmp, '_mogra', 'todomvc-theme.css'), 'utf8'), readFileSync(THEME_SOURCE, 'utf8'));
    const html = readFileSync(join(tmp, 'angular-ts', 'index.html'), 'utf8');
    assert.ok(html.includes(`<link rel="stylesheet" href="${href}" data-mogra-theme>\n</head>`), html);
    applyTheme({ pagesDir: tmp, rootBase: '/TodoMVC-Plus/', stacks: ['angular-ts'] });
    assert.equal(readFileSync(join(tmp, 'angular-ts', 'index.html'), 'utf8').match(/data-mogra-theme/g).length, 1);
    assert.throws(() => applyTheme({ pagesDir: tmp, stacks: ['../etc'] }), /Invalid stack name/);
    // A stack on the cross-stack UI contract keeps its own styles.css (and dark mode).
    mkdirSync(join(tmp, 'vue3-ts-vite', 'assets'), { recursive: true });
    writeFileSync(join(tmp, 'vue3-ts-vite', 'index.html'), '<html><head></head><body></body></html>');
    writeFileSync(join(tmp, 'vue3-ts-vite', 'assets', 'index-abc.js'), 'h("main",{class:"todoapp","aria-labelledby":"app-title"})');
    const contract = applyTheme({ pagesDir: tmp, rootBase: '/', stacks: ['vue3-ts-vite'] });
    assert.deepEqual(contract.skipped, ['vue3-ts-vite']);
    assert.doesNotMatch(readFileSync(join(tmp, 'vue3-ts-vite', 'index.html'), 'utf8'), /data-mogra-theme/);
    assert.throws(() => injectThemeLink('<html><body></body></html>', '/x.css'), /no <\/head>/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const workflow = PAGES_PIPELINE;
  assert.match(workflow, /src\/pages-theme\.mjs/);
  assert.doesNotMatch(workflow, /react19-qb-light/);
});

test('supports Rails 8 + Render + Hotwire Native mobile incremental-feature spoke configuration', () => {
  const spoke = mkdtempSync(join(tmpdir(), 'mogra-jumpstart-'));
  try {
    writeFileSync(
      join(spoke, '.mogra.yaml'),
      [
        'version: 1',
        'outcome:',
        '  blueprint: jumpstart-pro-plus',
        '  mode: incremental-feature',
        '  stack: rails8-pg-hotwire',
        '  capabilities:',
        '    - rails-multi-tenant-security',
        '    - quantumblack-rails-ui',
        '    - render-free-tier-ops',
        'deployment:',
        '  target: render',
        '  render:',
        '    region: oregon',
        '    health_path: /up',
      ].join('\n'),
    );
    const cfg = loadConfig({ controlPlaneDir: ROOT, spokeDir: spoke });
    assert.equal(cfg.outcome.blueprint, 'jumpstart-pro-plus');
    assert.equal(cfg.outcome.mode, 'incremental-feature');
    assert.equal(cfg.outcome.stack, 'rails8-pg-hotwire');
    assert.equal(cfg.deployment.target, 'render');
    assert.equal(cfg.deployment.render.region, 'oregon');
    assert.deepEqual(cfg.outcome.capabilities, [
      'rails-multi-tenant-security',
      'quantumblack-rails-ui',
      'render-free-tier-ops',
    ]);

    const railsPlan = resolveAgentPlan({ config: cfg, controlPlaneDir: ROOT });
    assert.equal(railsPlan.agent, 'rails-fullstack-builder');
    assert.equal(railsPlan.stackProfile.layout, 'repo-root');
    assert.equal(railsPlan.stackProfile.verifyProfile, 'rails-pg');
    assert.ok(railsPlan.skills.includes('rails-multi-tenant-security'));
    assert.ok(railsPlan.skillPaths.some((p) => p.endsWith('render-free-tier-ops/SKILL.md')));

    const androidIssue = buildIssueUpdate({
      title: 'feat(android): scaffold Hotwire Native app',
      body: 'Build Android client',
      labels: ['enhancement'],
      config: cfg,
    });
    assert.equal(androidIssue.stack, 'android-hotwire-native');
    assert.equal(androidIssue.title, 'feat(android): scaffold Hotwire Native app');
    assert.equal(androidIssue.stackProfile.subpath, 'clients/android');
    assert.equal(androidIssue.deliveryMode, 'incremental-feature');
    assert.equal(androidIssue.deployTarget, 'render');
  } finally {
    rmSync(spoke, { recursive: true, force: true });
  }
});

test('incremental builder rejects empty test runs and model-written lockfiles', () => {
  assert.equal(countMinitestRuns('Finished in 0.1s.\n3 runs, 7 assertions, 0 failures, 0 errors, 0 skips'), 3);
  assert.equal(countMinitestRuns('1 run, 1 assertion, 0 failures'), 1);
  assert.equal(countMinitestRuns('0 runs, 0 assertions, 0 failures'), 0);
  assert.equal(countMinitestRuns('Usage:\n  rails new APP_PATH [options]'), 0);

  const kept = withoutLockfiles({
    Gemfile: 'source "https://rubygems.org"',
    'Gemfile.lock': 'GEM',
    'yarn.lock': '#',
    'clients/android/package-lock.json': '{}',
    'app/models/user.rb': 'class User; end',
    'db/schema.rb': 'ActiveRecord::Schema',
    '.bundle/config': 'BUNDLE_FROZEN: "false"',
    'db/migrate/20250101000000_create_solid_tables.rb': 'class CreateSolidTables',
    'db/migrate/20260101000000_create_accounts.rb': 'class CreateAccounts',
  });
  assert.deepEqual(Object.keys(kept).sort(), [
    'Gemfile',
    'app/models/user.rb',
    'db/migrate/20260101000000_create_accounts.rb',
  ]);
});

test('failure summaries keep the error message and drop gem backtraces', () => {
  const frames = Array.from({ length: 400 }, (_, i) => `\tfrom /opt/ruby/lib/ruby/gems/3.4.0/gems/minitest-6.1.0/lib/minitest.rb:${i}:in 'x'`);
  const raw = ["test/foo_test.rb:2:in 'require': cannot load such file -- minitest/mock (LoadError)", ...frames, 'Command failed: bundle exec rails test'].join('\n');
  const out = summarizeFailure(raw);
  assert.match(out, /cannot load such file -- minitest\/mock/);
  assert.match(out, /Command failed: bundle exec rails test/);
  assert.ok(out.split('\n').filter((l) => l.includes('/gems/')).length <= 3);
  const long = summarizeFailure(`HEAD-ERROR\n${'x'.repeat(20000)}\nTAIL`, 1000);
  assert.ok(long.length < 1100);
  assert.match(long, /^HEAD-ERROR/);
  assert.match(long, /TAIL$/);
});

test('generated scripts are written executable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mogra-exec-'));
  try {
    writeGeneratedFiles(dir, {
      'bin/render-build.sh': '#!/usr/bin/env bash\nset -o errexit\n',
      'app/models/user.rb': 'class User; end\n',
    });
    assert.equal(statSync(join(dir, 'bin/render-build.sh')).mode & 0o111, 0o111);
    assert.equal(statSync(join(dir, 'app/models/user.rb')).mode & 0o111, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('supports the Railway + Neon deploy target with its host skill and no Render skill', () => {
  const spoke = mkdtempSync(join(tmpdir(), 'mogra-railway-'));
  try {
    writeFileSync(
      join(spoke, '.mogra.yaml'),
      [
        'version: 1',
        'outcome:',
        '  mode: incremental-feature',
        '  stack: rails8-pg-hotwire',
        '  capabilities:',
        '    - railway-neon-free-tier-ops',
        'deployment:',
        '  target: railway',
        '  railway:',
        '    service_name: jumpstart-pro-plus',
      ].join('\n'),
    );
    const cfg = loadConfig({ controlPlaneDir: ROOT, spokeDir: spoke });
    assert.equal(cfg.deployment.target, 'railway');
    assert.equal(cfg.deployment.railway.health_path, '/up');
    assert.equal(cfg.deployment.railway.service_name, 'jumpstart-pro-plus');

    const plan = resolveAgentPlan({ config: cfg, controlPlaneDir: ROOT });
    assert.ok(plan.skillPaths.some((p) => p.endsWith('railway-neon-free-tier-ops/SKILL.md')));
    assert.ok(!plan.skills.includes('render-free-tier-ops'));

    const issue = buildIssueUpdate({ title: 'feat: add accounts', body: '', labels: [], config: cfg });
    assert.equal(issue.deployTarget, 'railway');

    const bootstrap = readFileSync(join(ROOT, 'scripts/bootstrap-rails.sh'), 'utf8');
    assert.match(bootstrap, /DEPLOY_TARGET" = "railway"/);
    assert.match(bootstrap, /sleepApplication = true/);
  } finally {
    rmSync(spoke, { recursive: true, force: true });
  }
});

test('Rails bootstrap encrypts credentials with the spoke RAILS_MASTER_KEY and never keeps it', () => {
  const bootstrap = readFileSync(join(ROOT, 'scripts/bootstrap-rails.sh'), 'utf8');
  assert.match(bootstrap, /RAILS_MASTER_KEY secret is required/);
  assert.match(bootstrap, /\^\[0-9a-f\]\{32\}\$/);
  assert.ok(bootstrap.indexOf('> config/master.key') < bootstrap.indexOf('rails new .'));
  assert.match(bootstrap, /rm -f config\/master\.key/);

  const workflow = RAILS_PIPELINE;
  assert.match(workflow, /RAILS_MASTER_KEY:\n\s+required: false/);
  assert.match(workflow, /unset MOGRA_RAILS_MASTER_KEY/);
  assert.ok(workflow.indexOf('unset MOGRA_RAILS_MASTER_KEY') < workflow.indexOf('run-agent.sh spoke'));
  assert.match(workflow, /rm -f config\/master\.key config\/credentials\/\*\.key/);
});

test('model Gemfile edits can only add gems, never drop gems or re-pin Rails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mogra-gemfile-'));
  try {
    writeFileSync(join(dir, 'Gemfile'), 'source "https://rubygems.org"\ngem "rails", "~> 8.1.4"\ngem "pg"\ngem "puma"\n');
    const out = mergeGemfile({ Gemfile: 'gem "rails", "~> 8.0.0"\ngem "bcrypt", "~> 3.1.7"\n', 'app/a.rb': 'x' }, dir);
    assert.match(out.Gemfile, /gem "rails", "~> 8\.1\.4"/);
    assert.doesNotMatch(out.Gemfile, /8\.0\.0/);
    assert.match(out.Gemfile, /gem "puma"/);
    assert.match(out.Gemfile, /gem "bcrypt", "~> 3\.1\.7"/);
    assert.equal(out['app/a.rb'], 'x');
    const unchanged = mergeGemfile({ Gemfile: 'gem "pg"\n' }, dir);
    assert.equal(unchanged.Gemfile, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('application changes without test changes are rejected', () => {
  assert.equal(missingTestChanges(['app/models/user.rb', 'config/routes.rb']), true);
  assert.equal(missingTestChanges(['app/models/user.rb', 'test/models/user_test.rb']), false);
  assert.equal(missingTestChanges(['Gemfile', 'README.md']), false);
  assert.equal(missingTestChanges(['app/views/sessions/new.html.erb', 'config/environments/production.rb']), false);
  assert.equal(missingTestChanges(['app/assets/stylesheets/application.tailwind.css', 'app/helpers/application_helper.rb']), false);
});

test('Rails route check script ships with the control plane', () => {
  const script = readFileSync(join(ROOT, 'scripts/rails-route-check.rb'), 'utf8');
  assert.match(script, /constantize/);
  assert.match(script, /template_exists\?/);
  assert.match(readFileSync(join(ROOT, 'src/incremental-builder.mjs'), 'utf8'), /rails runner/);
});

test('issue Generators section is parsed against an allowlist', () => {
  const spec = '### Outcome\nx\n\n### Generators\n\n```text\nbin/rails generate authentication --force\n- `rails g model Project name:string! account:references`\n```\n\n## Skills\nignored';
  assert.deepEqual(parseGenerators(spec), [
    ['authentication', '--force'],
    ['model', 'Project', 'name:string!', 'account:references'],
  ]);
  assert.deepEqual(parseGenerators('### Generators\n\n_No response_\n\n### Notes'), []);
  assert.deepEqual(parseGenerators('### Outcome\nno generators'), []);
  assert.throws(() => parseGenerators('### Generators\nbin/rails generate scaffold Post'), /not allowed/);
  assert.throws(() => parseGenerators('### Generators\nbin/rails generate model Post; rm -rf /'), /not allowed/);
  assert.throws(() => parseGenerators('### Generators\nbin/rails db:drop'), /unsupported line/);
});

test('model edits to generator-created files are ignored', async () => {
  const { withoutLockedFiles } = await import('../src/incremental-builder.mjs');
  const out = withoutLockedFiles(
    { 'app/controllers/sessions_controller.rb': 'x', 'app/controllers/registrations_controller.rb': 'y' },
    new Set(['app/controllers/sessions_controller.rb']),
  );
  assert.deepEqual(Object.keys(out), ['app/controllers/registrations_controller.rb']);
});

test('sub-issue chains: queued and epic issues are skipped, and the deploy job runs the chain', () => {
  const workflow = RAILS_PIPELINE;
  assert.match(workflow, /!contains\(github\.event\.issue\.labels\.\*\.name, 'mogra:epic'\)/);
  assert.match(workflow, /github\.event\.action == 'opened' && contains\(github\.event\.issue\.labels\.\*\.name, 'mogra:queued'\)/);
  assert.match(workflow, /node \.mogra-control-plane\/src\/sub-issue-chain\.mjs --repo "\$REPO" --issue "\$ISSUE_NUMBER"/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ secrets\.MOGRA_BOT_TOKEN \}\}\n\s+REPO: \$\{\{ github\.repository \}\}\n\s+ISSUE_NUMBER/);
});

test('sub-issue chain walks roadmap -> milestone -> issue, closing finished milestones', async () => {
  const { planNext } = await import('../src/sub-issue-chain.mjs');
  const epic = [{ name: 'mogra:epic' }];
  const issues = {
    1: { number: 1, state: 'open', labels: epic }, // roadmap
    14: { number: 14, state: 'open', labels: epic, parent: 1 }, // M1
    20: { number: 20, state: 'open', labels: epic, parent: 1 }, // M2
    21: { number: 21, state: 'open', labels: epic, parent: 1 }, // M3 (no sub-issues yet)
    13: { number: 13, state: 'open', labels: [], parent: 14 },
    15: { number: 15, state: 'open', labels: [], parent: 14 },
    30: { number: 30, state: 'open', labels: [], parent: 20 },
  };
  const api = {
    parent: async (n) => (issues[n]?.parent ? issues[issues[n].parent] : null),
    subIssues: async (n) => Object.values(issues).filter((i) => i.parent === n).sort((a, b) => a.number - b.number),
  };
  // Within a milestone: next sibling.
  assert.deepEqual(await planNext(13, api), { close: [], next: issues[15], paused: null });
  // Last issue of M1: close M1 and descend into M2's first sub-issue.
  issues[13].state = 'closed';
  assert.deepEqual(await planNext(15, api), { close: [{ number: 14, after: 15 }], next: issues[30], paused: null });
  // Last issue of M2: close M2 and pause at M3 (an epic without sub-issues).
  issues[14].state = 'closed';
  issues[15].state = 'closed';
  assert.deepEqual(await planNext(30, api), { close: [{ number: 20, after: 30 }], next: null, paused: issues[21] });
  // An issue without a parent chains nothing.
  assert.deepEqual(await planNext(99, api), { close: [], next: null, paused: null });
});

test('Rails production smoke check runs in the builder and the verify job', () => {
  const script = readFileSync(join(ROOT, 'scripts/rails-production-smoke.rb'), 'utf8');
  assert.match(script, /delivery_method == :smtp/);
  assert.match(script, /status\.to_i >= 500/);
  assert.match(readFileSync(join(ROOT, 'src/incremental-builder.mjs'), 'utf8'), /rails-production-smoke\.rb/);
  assert.match(RAILS_PIPELINE, /RAILS_ENV=production SECRET_KEY_BASE_DUMMY=1 RAILS_LOG_LEVEL=fatal bundle exec rails runner \.\.\/control-plane\/scripts\/rails-production-smoke\.rb/);
});

test('issue Files section limits which paths the model may change', async () => {
  const { parseAllowedFiles, withinAllowedFiles } = await import('../src/incremental-builder.mjs');
  const globs = parseAllowedFiles('### Files\n\n```text\nconfig/environments/production.rb\napp/views/*/new.html.erb\ntest/**\n```\n\n## Skills');
  assert.deepEqual(globs, ['config/environments/production.rb', 'app/views/*/new.html.erb', 'test/**']);
  const kept = withinAllowedFiles(
    {
      'config/environments/production.rb': 'a',
      'app/views/registrations/new.html.erb': 'b',
      'app/views/registrations/edit.html.erb': 'c',
      'app/controllers/concerns/authentication.rb': 'd',
      'test/integration/sign_up_test.rb': 'e',
    },
    globs,
  );
  assert.deepEqual(Object.keys(kept).sort(), ['app/views/registrations/new.html.erb', 'config/environments/production.rb', 'test/integration/sign_up_test.rb']);
  assert.equal(parseAllowedFiles('### Outcome\nno restriction'), null);
  assert.deepEqual(Object.keys(withinAllowedFiles({ 'a.rb': 1 }, null)), ['a.rb']);
});

test('verify job reviews the UI: screenshots signed out and in, 320px reflow, PR summary', () => {
  const workflow = RAILS_PIPELINE;
  assert.match(workflow, /name: UI review \(screenshots signed out and in, 320px reflow\)/);
  assert.match(workflow, /scripts\/ui-review\.mjs --upstream http:\/\/127\.0\.0\.1:3999/);
  assert.match(workflow, /name: ui-review/);
  const script = readFileSync(join(ROOT, 'scripts/ui-review.mjs'), 'utf8');
  assert.match(script, /mobile-320/);
  assert.match(script, /x-forwarded-proto/);
  const smoke = readFileSync(join(ROOT, 'scripts/rails-production-smoke.rb'), 'utf8');
  assert.match(smoke, /references no \/assets\/\*\.css stylesheet/);
});

test('UI review measures 320px reflow on HTML pages only (not sitemap.xml, robots.txt or JSON)', async () => {
  const { isHtmlResponse } = await import('../scripts/ui-review.mjs');
  assert.equal(isHtmlResponse('text/html; charset=utf-8'), true);
  assert.equal(isHtmlResponse('application/xhtml+xml'), true);
  assert.equal(isHtmlResponse('application/xml; charset=utf-8'), false);
  assert.equal(isHtmlResponse('text/xml'), false);
  assert.equal(isHtmlResponse('text/plain'), false);
  assert.equal(isHtmlResponse('application/json'), false);
  assert.equal(isHtmlResponse(undefined), false);
});

test('local build mode: config, chain, workflow and Claude guards', async () => {
  const spoke = mkdtempSync(join(tmpdir(), 'mogra-local-'));
  try {
    writeFileSync(join(spoke, '.mogra.yaml'), ['version: 1', 'runtime:', '  build: local', '  harness: claude-code', '  model: sonnet', 'outcome:', '  stack: rails8-pg-hotwire', '  mode: incremental-feature'].join('\n'));
    const cfg = loadConfig({ controlPlaneDir: ROOT, spokeDir: spoke });
    assert.equal(cfg.runtime.build, 'local');
    assert.equal(loadConfig({ controlPlaneDir: ROOT }).runtime.build, 'cloud');
    writeFileSync(join(spoke, '.mogra.yaml'), ['version: 1', 'runtime:', '  build: laptop'].join('\n'));
    assert.throws(() => loadConfig({ controlPlaneDir: ROOT, spokeDir: spoke }), /runtime\.build/);
  } finally {
    rmSync(spoke, { recursive: true, force: true });
  }

  for (const workflow of [PAGES_PIPELINE, RAILS_PIPELINE]) {
  assert.match(workflow, /github\.event\.label\.name == 'mogra:built'/);
  assert.match(workflow, /github\.event\.pull_request\.user\.login == github\.repository_owner/);
  assert.match(workflow, /needs\.intake\.outputs\.build_mode != 'local'/);
  assert.match(workflow, /--mode "\$BUILD_MODE"/);
  }
  {
    const workflow = PAGES_PIPELINE;
  // Locally built PRs cannot deploy Pages from refs/pull/N/merge: merge, then hand the deploy to main.
  assert.match(workflow, /github\.event_name != 'pull_request' && 'github-pages' \|\| ''/);
  assert.match(workflow, /event_type: "mogra\.trigger", client_payload: \{issue_number: \$issue/);
  assert.match(workflow, /!\(github\.event_name == 'pull_request' && needs\.intake\.outputs\.deploy_target == 'github-pages'\)/);
  assert.match(workflow, /ISSUE_NUMBER: \$\{\{ needs\.intake\.outputs\.issue_number \|\| github\.event\.client_payload\.issue_number \}\}/);
  assert.equal((workflow.match(/github\.event_name != 'pull_request' && \(needs\.intake\.outputs\.deploy_target == 'github-pages'/g) ?? []).length, 5);
  }

  const { isAllowedChange, appendOnlyGemfile } = await import('../src/claude-provider.mjs');
  const rules = { locked: new Set(['app/controllers/sessions_controller.rb']), allowedFiles: ['app/views/**'], matchesAllowed: (p) => p.startsWith('app/views/') };
  assert.equal(isAllowedChange('.github/workflows/mogra.yml', rules), false);
  assert.equal(isAllowedChange('.mogra.yaml', rules), false);
  assert.equal(isAllowedChange('app/controllers/sessions_controller.rb', rules), false);
  assert.equal(isAllowedChange('app/models/user.rb', rules), false);
  assert.equal(isAllowedChange('app/views/pages/home.html.erb', rules), true);
  assert.equal(isAllowedChange('Gemfile.lock', rules), true);
  const merged = appendOnlyGemfile('gem "rails", "~> 8.1"\ngem "pg"\n', 'gem "rails", "~> 8.0"\ngem "bcrypt"\n');
  assert.match(merged, /gem "rails", "~> 8\.1"/);
  assert.match(merged, /gem "pg"/);
  assert.match(merged, /gem "bcrypt"/);

  const { changeTitle } = await import('../src/local-runner.mjs');
  assert.equal(changeTitle('feat(security): add sudo mode', 17, 'rails8-pg-hotwire'), 'feat(security): add sudo mode (#17)');
  assert.equal(changeTitle('Add sudo mode', 17, 'rails8-pg-hotwire'), 'feat(rails8-pg-hotwire): Add sudo mode (#17)');
});

test('local secret scan skips tracked files deleted in the working tree', async (t) => {
  const { GITLEAKS_SCAN } = await import('../src/incremental-builder.mjs');
  const { execSync } = await import('node:child_process');
  try {
    execSync('command -v gitleaks', { stdio: 'ignore' });
  } catch {
    t.skip('gitleaks not installed');
    return;
  }
  const repo = mkdtempSync(join(tmpdir(), 'mogra-scan-'));
  try {
    const sh = (cmd) => execSync(cmd, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
    writeFileSync(join(repo, 'keep.txt'), 'hello\n');
    writeFileSync(join(repo, 'style.css'), 'body {}\n');
    sh('git init -q && git add . && git -c user.name=t -c user.email=t@t commit -qm init');
    rmSync(join(repo, 'style.css')); // deleted but still in the index, as after a model removes a file
    writeFileSync(join(repo, 'styles.css'), 'main {}\n');
    sh(GITLEAKS_SCAN); // throws on a non-zero exit (rsync used to fail on style.css)
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('local build lock: one build per issue, stale locks are taken over', async () => {
  const { acquireLock, lockPath } = await import('../src/local-runner.mjs');
  assert.match(lockPath('owner/repo', 26), /\.mogra\/locks\/owner__repo-26\.lock$/);
  const tmp = mkdtempSync(join(tmpdir(), 'mogra-lock-'));
  const path = join(tmp, 'nested', 'issue.lock');
  try {
    const release = acquireLock(path, 'owner/repo#26');
    assert.equal(readFileSync(path, 'utf8').trim(), String(process.pid));
    // Held by a live process (the parent of this test run): a second build fails fast.
    writeFileSync(path, `${process.ppid}\n`);
    assert.throws(() => acquireLock(path, 'owner/repo#26'), /owner\/repo#26 is already being built by process \d+/);
    release(); // not ours any more: must not delete another build's lock
    assert.ok(existsSync(path));
    // Held by a process that is gone: taken over.
    writeFileSync(path, '999999\n');
    const again = acquireLock(path);
    assert.equal(readFileSync(path, 'utf8').trim(), String(process.pid));
    again();
    assert.ok(!existsSync(path));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('local build mode: TodoMVC+ Node stacks stay inside stacks/<stack>/ and run the verify checks', async () => {
  const { localBuildKind } = await import('../src/local-runner.mjs');
  assert.equal(localBuildKind('rails8-pg-hotwire', 'incremental-feature'), 'rails');
  assert.equal(localBuildKind('rails8-pg-hotwire', 'greenfield-stack'), null);
  for (const stack of ['react19-ts-vite', 'vue3-ts-vite', 'svelte5-ts-vite', 'angular-ts', 'solid-ts-vite']) {
    assert.equal(localBuildKind(stack, 'greenfield-stack'), 'node');
  }
  assert.equal(localBuildKind('ios-hotwire-native', 'incremental-feature'), null);

  const { stackScope, nodeCheckCommands } = await import('../src/incremental-builder.mjs');
  assert.equal(stackScope('vue3-ts-vite'), 'stacks/vue3-ts-vite/');
  assert.equal(stackScope('rails8-pg-hotwire'), '');
  const pkg = { scripts: { typecheck: 'tsc', test: 'vitest run', 'test:e2e': 'playwright test', build: 'vite build' } };
  const cmds = nodeCheckCommands(pkg, {});
  for (const cmd of ['npm run typecheck', 'npm test', 'npm run test:e2e', 'npm run build', 'npm audit --omit=dev --audit-level=high']) assert.ok(cmds.includes(cmd), cmd);
  assert.ok(!cmds.includes('npm run lint'), 'missing scripts are skipped');
  assert.ok(cmds.indexOf('npm run test:e2e') < cmds.indexOf('npm run build'));
  assert.ok(!nodeCheckCommands(pkg, { MOGRA_SKIP_E2E: '1' }).includes('npm run test:e2e'));
  assert.ok(cmds.some((c) => c.includes('gitleaks detect')));

  const { isAllowedChange, claudeInstructions } = await import('../src/claude-provider.mjs');
  const scoped = { scope: 'stacks/vue3-ts-vite/' };
  assert.equal(isAllowedChange('stacks/vue3-ts-vite/src/App.vue', scoped), true);
  assert.equal(isAllowedChange('stacks/vue3-ts-vite/package-lock.json', scoped), true);
  assert.equal(isAllowedChange('stacks/react19-ts-vite/src/App.tsx', scoped), false);
  assert.equal(isAllowedChange('README.md', scoped), false);
  assert.equal(isAllowedChange('.github/workflows/mogra.yml', scoped), false);
  const text = claudeInstructions({ stack: 'vue3-ts-vite', scope: 'stacks/vue3-ts-vite/' });
  assert.match(text, /npm test/);
  assert.match(text, /cross-stack UI contract/);
  assert.doesNotMatch(text, /Minitest|bin\/rails/);
  const { crossStackUiPromptSection } = await import('../src/free-tier-builder.mjs');
  assert.match(crossStackUiPromptSection(), /class="todoapp"/);
});

function writeCompliantStack(dir) {
  const files = {
    'package.json': JSON.stringify({ name: 'stack', devDependencies: { vite: '^7.0.0', vitest: '^3.0.0' } }),
    'vitest.config.ts': 'export default { test: { environment: "jsdom", exclude: ["e2e/**"] } };',
    'vite.config.ts': 'export default { base: process.env.VITE_BASE_PATH || "/" };',
    'playwright.config.ts': 'export default { webServer: { command: "npm run dev -- --host 127.0.0.1 --port 4173", url: "http://127.0.0.1:4173" } };',
    'e2e/todomvc.spec.ts': [
      'import AxeBuilder from "@axe-core/playwright";',
      'test("a11y", async ({ page }) => { await new AxeBuilder({ page }).analyze(); });',
      'test("reflow", async ({ page }) => { await page.setViewportSize({ width: 320, height: 640 }); });',
      'test("crud", async ({ page }) => {});',
      'test("persistence", async ({ page }) => { await page.reload(); });',
    ].join('\n'),
    'src/app.test.ts': ['add', 'toggle', 'edit', 'filter', 'undo'].map((name) => `it('${name}', () => {});`).join('\n'),
    'src/features.ts': [
      'const db = indexedDB.open("todos", 1); const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("todos") : null;',
      'window.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {} if (e.key === "Escape") {} });',
      'export const exportTodos = () => URL.createObjectURL(new Blob(["[]"], { type: "application/json" }));',
      'export const importTodos = async (file: File) => JSON.parse(await file.text());',
      'document.documentElement.setAttribute("data-theme", "dark");',
    ].join('\n'),
    'src/main.ts': "import './styles.css';\nimport { mount } from './app';",
    'src/app.ts': [
      'const store = { undo() {}, filter: "active" as "all" | "active" | "completed" }; localStorage.getItem("todos");',
      `export const markup = \`<main class="todoapp">${CROSS_STACK_UI.requiredClasses.map((c) => `<div class="${c}"></div>`).join('')}</main>\`;`,
    ].join('\n'),
    'src/styles.css': [
      `:root {\n  color-scheme: light;\n${Object.entries(CROSS_STACK_UI.lightTokens).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`,
      `:root[data-theme="dark"] {\n  color-scheme: dark;\n${Object.entries(CROSS_STACK_UI.darkTokens).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`,
      '.todoapp { max-width: var(--qb-content-width); }',
    ].join('\n'),
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
}

test('cross-stack UI contract: compliant stack passes static checks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mogra-ui-'));
  try {
    writeCompliantStack(dir);
    assert.deepEqual(collectStaticIssues(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cross-stack UI contract: flags skeleton, token, theme, Tailwind, and scoped-style drift', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mogra-ui-'));
  const issuesAfter = (mutate) => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeCompliantStack(dir);
    mutate();
    return collectStaticIssues(dir).join('\n');
  };
  try {
    const appPath = join(dir, 'src/app.ts');
    assert.match(
      issuesAfter(() => writeFileSync(appPath, readFileSync(appPath, 'utf8').replace(/todo-filters/g, 'filters').replace(/"todo-list"/, '"todos"'))),
      /missing class name\(s\) `todo-list`, `todo-filters`/,
    );

    const cssPath = join(dir, 'src/styles.css');
    assert.match(
      issuesAfter(() => writeFileSync(cssPath, readFileSync(cssPath, 'utf8').replace(/--qb-accent:/g, '--brand:'))),
      /missing shared design token\(s\) --qb-accent\b/,
    );
    assert.match(
      issuesAfter(() => writeFileSync(cssPath, `${readFileSync(cssPath, 'utf8')}\n@media (prefers-color-scheme: dark) { :root { --qb-canvas: #000; } }`)),
      /MUST NOT auto-switch themes/,
    );
    assert.match(issuesAfter(() => rmSync(cssPath)), /Missing required global stylesheet `src\/styles\.css`/);
    assert.match(issuesAfter(() => writeFileSync(join(dir, 'src/main.ts'), "import { mount } from './app';")), /is never loaded/);
    assert.match(
      issuesAfter(() => writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { tailwindcss: '^4.0.0', '@tailwindcss/vite': '^4.0.0' } }))),
      /remove tailwindcss, @tailwindcss\/vite/,
    );
    assert.match(
      issuesAfter(() => writeFileSync(join(dir, 'src/Item.svelte'), '<li class="todo-item"></li>\n<style>li { color: red; }</style>')),
      /Component-scoped <style> block in src\/Item\.svelte/,
    );
    assert.match(
      issuesAfter(() => writeFileSync(join(dir, 'src/app.component.ts'), "@Component({ selector: 'app-root', styleUrl: './app.component.css' }) export class AppComponent {}")),
      /Angular component styles in src\/app\.component\.ts/,
    );
    // Angular may load the stylesheet through angular.json instead of an entry import.
    assert.doesNotMatch(
      issuesAfter(() => {
        writeFileSync(join(dir, 'src/main.ts'), "import { mount } from './app';");
        writeFileSync(join(dir, 'angular.json'), JSON.stringify({ projects: { app: { architect: { build: { options: { styles: ['src/styles.css'] } } } } } }));
      }),
      /is never loaded/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cross-stack UI light tokens match the shared TodoMVC+ deploy theme', () => {
  const css = readFileSync(THEME_SOURCE, 'utf8');
  const pairs = {
    '--qb-canvas': '--qb-canvas',
    '--qb-surface': '--qb-surface',
    '--qb-elevated': '--qb-elevated',
    '--qb-text': '--qb-text',
    '--qb-text-secondary': '--qb-text-secondary',
    '--qb-text-muted': '--qb-text-muted',
    '--qb-teal': '--qb-accent',
    '--qb-teal-hover': '--qb-accent-hover',
    '--qb-sky': '--qb-focus',
  };
  for (const [react19Token, sharedToken] of Object.entries(pairs)) {
    const value = css.match(new RegExp(`${react19Token}:\\s*([^;]+);`))?.[1];
    assert.equal(CROSS_STACK_UI.lightTokens[sharedToken], value, `${sharedToken} should equal react19 ${react19Token}`);
  }
});

test('completeness gate rejects placeholder TodoMVC+ stubs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mogra-stub-'));
  try {
    writeCompliantStack(dir);
    rmSync(join(dir, 'src/features.ts'));
    writeFileSync(join(dir, 'src/app.test.ts'), "it('renders the title', () => {});");
    writeFileSync(join(dir, 'e2e/todomvc.spec.ts'), 'import AxeBuilder from "@axe-core/playwright";\ntest("a11y", async ({ page }) => { await page.setViewportSize({ width: 320, height: 600 }); await new AxeBuilder({ page }).analyze(); });');
    writeFileSync(join(dir, 'src/toolbar.tsx'), 'export const Toolbar = () => (<><button onClick={() => alert("Undo")}>Undo</button><button onClick={() => {}}>Export</button></>);');
    const issues = collectStaticIssues(dir).join('\n');
    assert.match(issues, /stub detected/);
    for (const feature of ['IndexedDB', 'BroadcastChannel', 'Ctrl/Cmd\\+Z', 'Escape', 'JSON Export', 'JSON Import', 'data-theme']) {
      assert.match(issues, new RegExp(feature));
    }
    assert.match(issues, /remove `alert\(\)`/);
    assert.match(issues, /empty `\(\) => \{\}` click handler/);
    assert.match(issues, /Unit tests too shallow \(1 test case/);
    assert.match(issues, /E2E suite too shallow \(1 test/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each delivery pipeline carries only its own jobs, steps, secrets and permissions', () => {
  const jobsOf = (yml) => [...yml.matchAll(/^  ([a-z-]+):$/gm)].map((m) => m[1]);
  assert.deepEqual(jobsOf(PAGES_PIPELINE), ['intake', 'discover-spec-build', 'verify-node-spa', 'approval', 'deploy']);
  assert.deepEqual(jobsOf(RAILS_PIPELINE), ['intake', 'discover-spec-build', 'verify-rails-pg', 'approval', 'deploy']);
  for (const id of ['pages-spa', 'rails']) assert.equal(DELIVERIES.find((d) => d.id === id).file, 'mogra.yml');

  assert.doesNotMatch(PAGES_PIPELINE, /RAILS_MASTER_KEY|RAILWAY_APP_URL|ANDROID_|setup-ruby|railway_deploy|render_deploy|deployments: read/);
  assert.match(PAGES_PIPELINE, /name: \$\{\{ github\.event_name != 'pull_request' && 'github-pages' \|\| '' \}\}/);
  assert.match(PAGES_PIPELINE, /needs: \[intake, discover-spec-build, verify-node-spa, approval\]/);
  assert.doesNotMatch(RAILS_PIPELINE, /ANDROID_|upload-pages-artifact|pages: write|id-token: write|pages-portal\.mjs/);
  assert.match(RAILS_PIPELINE, /needs: \[intake, discover-spec-build, verify-rails-pg, approval\]/);
  // A spoke pinned to the wrong delivery fails loudly at intake instead of skipping verification.
  assert.match(PAGES_PIPELINE, /case ",node-spa," in/);
  assert.match(RAILS_PIPELINE, /case ",railway,render," in/);
  assert.doesNotMatch(PAGES_PIPELINE + RAILS_PIPELINE, /(?<!\$)\{\{[a-z_]+\}\}|# @(if|endif)/);

  // main keeps the all-jobs pipeline for spokes not yet on a delivery tag, regenerated from the same fragments.
  assert.equal(readFileSync(join(ROOT, '.github/workflows/mogra-sdlc.yml'), 'utf8'), renderPipeline(LEGACY_PIPELINE));
  assert.deepEqual(jobsOf(renderPipeline(LEGACY_PIPELINE)).length, 8);

  assert.equal(applyConditionals('a\n  # @if x,y\nb\n  # @endif\nc', new Set(['y'])), 'a\nb\nc');
  assert.equal(applyConditionals('a\n# @if x\nb\n# @endif', new Set()), 'a');
  assert.throws(() => applyConditionals('# @if x\nb', new Set()), /unclosed/);
});

test('spoke templates pin mogra.yml to a delivery tag and pass only the secrets it declares', () => {
  for (const [template, id] of [['spoke', 'pages-spa'], ['spoke-rails', 'rails']]) {
    const caller = readFileSync(join(ROOT, 'templates', template, '.github/workflows/mogra.yml'), 'utf8');
    const ref = caller.match(/workflows\/mogra\.yml@(v\d+\.\d+\.\d+-([a-z-]+))/);
    assert.ok(ref, `${template} must call mogra.yml@<version>-<delivery>`);
    assert.equal(ref[2], id);
    assert.match(caller, new RegExp(`control_plane_ref: "${ref[1]}"`));
    const declared = new Set([...delivery(id).matchAll(/^      ([A-Z_]+):\n        required: false/gm)].map((m) => m[1]));
    for (const [, name] of caller.matchAll(/^      ([A-Z_]+): \$\{\{ secrets\./gm)) assert.ok(declared.has(name), `${template} passes undeclared secret ${name}`);
  }
});

test('portal links each stack to its own latest issue, PR and run by branch name', () => {
  assert.deepEqual(parseMograBranch('mogra/issue-30-solid-ts-vite'), { issue: 30, stack: 'solid-ts-vite' });
  assert.equal(parseMograBranch('main'), null);
  const issue = (number, stackId) => ({ number, stackId, state: 'closed' });
  const pr = (number, issueNum, stack) => ({ number, title: `feat(${stack}): x (#${issueNum})`, headRef: `mogra/issue-${issueNum}-${stack}`, mergedAt: '2026-11-28T00:00:00Z', createdAt: `2026-11-28T00:00:${String(number).padStart(2, '0')}Z` });
  const run = (id, branch, mins) => ({ id, headBranch: branch, conclusion: 'success', displayTitle: '', createdAt: '2026-11-28T01:00:00Z', startedAt: '2026-11-28T01:00:00Z', updatedAt: `2026-11-28T01:0${mins}:00Z` });
  const issues = [issue(3, 'svelte5-ts-vite'), issue(28, 'svelte5-ts-vite'), issue(30, 'solid-ts-vite'), issue(2, 'vue3-ts-vite'), issue(27, 'vue3-ts-vite')];
  const pulls = [pr(35, 30, 'solid-ts-vite'), pr(34, 29, 'angular-ts'), pr(33, 28, 'svelte5-ts-vite'), pr(32, 27, 'vue3-ts-vite'), pr(21, 3, 'svelte5-ts-vite')];
  const runs = [run(115, 'mogra/issue-30-solid-ts-vite', 2), run(107, 'mogra/issue-28-svelte5-ts-vite', 1), run(103, 'mogra/issue-27-vue3-ts-vite', 3)];
  // "#3" must not pick the PR for "#30", nor "#2" the one for "#29".
  const svelte = matchStackArtifacts('svelte5-ts-vite', issues, pulls, runs, {});
  assert.deepEqual([svelte.issue.number, svelte.pr.number, svelte.run.id, svelte.durationMs], [28, 33, 107, 60000]);
  const vue = matchStackArtifacts('vue3-ts-vite', issues, pulls, runs, {});
  assert.deepEqual([vue.issue.number, vue.pr.number, vue.run.id], [27, 32, 103]);
  const none = matchStackArtifacts('react19-ts-vite', issues, pulls, runs, {});
  assert.deepEqual([none.issue, none.pr, none.run], [null, null, null]);
  // Only this product's stacks get cards: no Rails or Hotwire Native cards on TodoMVC+.
  assert.deepEqual(productStacks({ 'react19-ts-vite': {} }, issues), ['react19-ts-vite', 'vue3-ts-vite', 'svelte5-ts-vite', 'solid-ts-vite']);
});

test('setup prompts and templates name the release tag of this package version', () => {
  const version = `v${JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version}`;
  const ids = DELIVERIES.map((d) => d.id);
  assert.deepEqual(ids, ['pages-spa', 'rails', 'rails-native']);
  for (const file of ['setup/pages-spa.md', 'setup/rails.md', 'templates/spoke/.github/workflows/mogra.yml', 'templates/spoke-rails/.github/workflows/mogra.yml']) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    for (const [, tag] of text.matchAll(/\b(v\d+\.\d+\.\d+)(?:-[a-z-]+)?\b/g)) assert.equal(tag, version, `${file} names ${tag}`);
    for (const [, id] of text.matchAll(/mogra\.yml@v\d+\.\d+\.\d+-([a-z-]+)/g)) assert.ok(ids.includes(id), `${file} names unknown delivery ${id}`);
  }
  // A pasted prompt must never collect secrets in chat.
  for (const file of ['setup/pages-spa.md', 'setup/rails.md']) assert.match(readFileSync(join(ROOT, file), 'utf8'), /Never ask me to paste a token/);
});

test('only issues from people with write access start the line', () => {
  for (const workflow of [PAGES_PIPELINE, RAILS_PIPELINE, renderPipeline(LEGACY_PIPELINE)]) {
    const intakeIf = workflow.slice(workflow.indexOf('  intake:'), workflow.indexOf('    runs-on:', workflow.indexOf('  intake:')));
    assert.match(intakeIf, /contains\(fromJSON\('\["OWNER","MEMBER","COLLABORATOR"\]'\), github\.event\.issue\.author_association\)/);
    assert.match(intakeIf, /github\.event\.pull_request\.user\.login == github\.repository_owner/);
  }
});

test('local builds take the Android client: clients/android scope, Android rules, GitHub runs Gradle without an SDK', async () => {
  const { localBuildKind } = await import('../src/local-runner.mjs');
  const { stackScope, androidGradleCommand, canRunAndroidGradle, ANDROID_APP_MARKERS } = await import('../src/incremental-builder.mjs');
  const { claudeInstructions, isAllowedChange } = await import('../src/claude-provider.mjs');
  assert.equal(localBuildKind('android-hotwire-native', 'incremental-feature'), 'android');
  assert.equal(localBuildKind('ios-hotwire-native', 'incremental-feature'), null);
  assert.equal(stackScope('android-hotwire-native'), 'clients/android/');
  assert.equal(stackScope('react19-ts-vite'), 'stacks/react19-ts-vite/');
  assert.equal(stackScope('rails8-pg-hotwire'), '');
  assert.ok(ANDROID_APP_MARKERS.includes('app/src/main/AndroidManifest.xml'));
  assert.equal(canRunAndroidGradle({}), false);

  const dir = mkdtempSync(join(tmpdir(), 'mogra-android-'));
  try {
    assert.match(androidGradleCommand(dir), /^gradle --no-daemon test lint assembleDebug$/);
    writeFileSync(join(dir, 'gradlew'), '#!/bin/sh\n');
    assert.match(androidGradleCommand(dir), /^gradle /, 'a gradlew without its jar cannot run');
    mkdirSync(join(dir, 'gradle', 'wrapper'), { recursive: true });
    writeFileSync(join(dir, 'gradle', 'wrapper', 'gradle-wrapper.jar'), '');
    assert.match(androidGradleCommand(dir), /\.\/gradlew --no-daemon test lint assembleDebug/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const offline = claudeInstructions({ stack: 'android-hotwire-native', scope: 'clients/android/' });
  assert.match(offline, /Hotwire Native/);
  assert.match(offline, /no Android SDK/);
  assert.match(offline, /gradle-wrapper\.properties only/);
  assert.doesNotMatch(offline, /TodoMVC|package\.json/);
  assert.match(claudeInstructions({ stack: 'android-hotwire-native', scope: 'clients/android/', gradleLocally: true }), /mogra runs that Gradle command here/);

  const rules = { scope: 'clients/android/' };
  assert.equal(isAllowedChange('clients/android/app/build.gradle.kts', rules), true);
  assert.equal(isAllowedChange('app/models/user.rb', rules), false);
  assert.equal(isAllowedChange('.github/workflows/mogra.yml', rules), false);
});

test('the Android verify job runs without a committed wrapper jar and names the APK after the product', () => {
  const native = renderPipeline(DELIVERIES.find((d) => d.id === 'rails-native'));
  assert.match(native, /gradle\/actions\/setup-gradle@v4/);
  // setup-android's default package list includes `tools`, which no longer exists on ubuntu-26.04 runners.
  assert.match(native, /android-actions\/setup-android@v3\n\s+with:\n\s+packages: platform-tools/);
  assert.match(native, /hashFiles\('spoke\/clients\/android\/gradle\/wrapper\/gradle-wrapper\.jar'\) == ''/);
  assert.match(native, /gradle --no-daemon test lint assembleDebug/);
  assert.match(native, /name: \$\{\{ github\.event\.repository\.name \}\}-android-debug-apk/);
  assert.doesNotMatch(native, /jumpstart-android-debug-apk/);
});

test('the Android Gradle version step runs under bash -e with and without gradle-wrapper.properties', () => {
  const native = renderPipeline(DELIVERIES.find((d) => d.id === 'rails-native'));
  const step = native.match(/- name: Read the project's Gradle version\n[\s\S]*?        run: \|\n([\s\S]*?)\n\n/);
  assert.ok(step, 'step found');
  const script = step[1].replace(/^ {10}/gm, '');
  const dir = mkdtempSync(join(tmpdir(), 'mogra-gradle-step-'));
  try {
    const run = () => {
      const out = join(dir, 'out');
      writeFileSync(out, '');
      execFileSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: out } });
      return readFileSync(out, 'utf8').trim();
    };
    assert.equal(run(), 'version=8.11.1', 'no properties file: default');
    const wrapper = join(dir, 'spoke/clients/android/gradle/wrapper');
    mkdirSync(wrapper, { recursive: true });
    writeFileSync(join(wrapper, 'gradle-wrapper.properties'), 'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-bin.zip\n');
    assert.equal(run(), 'version=8.10.2', 'reads the project version');
    writeFileSync(join(wrapper, 'gradle-wrapper.properties'), 'distributionBase=GRADLE_USER_HOME\n');
    assert.equal(run(), 'version=8.11.1', 'no distributionUrl: default');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('learnings v0.3: Claude binary lookup prefers MOGRA_CLAUDE_BIN, then PATH, then the newest desktop-app copy', async () => {
  const { findClaudeBin } = await import('../src/claude-provider.mjs');
  const home = '/Users/me';
  const root = join(home, 'Library', 'Application Support', 'Claude', 'claude-code');
  const older = join(root, '2.1.300', 'aaa', 'claude.app', 'Contents', 'MacOS', 'claude');
  const newer = join(root, '2.1.330', 'bbb', 'claude.app', 'Contents', 'MacOS', 'claude');
  const tree = { [root]: ['2.1.300', '2.1.330'], [join(root, '2.1.300')]: ['aaa'], [join(root, '2.1.330')]: ['bbb'] };
  const opts = (env, files) => ({ env, home, platform: 'darwin', exists: (p) => files.includes(p), list: (d) => tree[d] ?? [], mtime: (p) => (p === newer ? 2 : 1) });
  assert.equal(findClaudeBin(opts({ MOGRA_CLAUDE_BIN: '/opt/claude', PATH: '/bin' }, [])), '/opt/claude');
  assert.equal(findClaudeBin(opts({ PATH: '/usr/local/bin:/bin' }, ['/bin/claude', older, newer])), '/bin/claude');
  assert.equal(findClaudeBin(opts({ PATH: '/bin' }, [older, newer])), newer);
  assert.equal(findClaudeBin({ ...opts({ PATH: '/bin' }, [older, newer]), platform: 'linux' }), 'claude');
});

test('learnings v0.3: usage-limit notices are recognised, ordinary failures are not', async () => {
  const { usageLimitNotice } = await import('../src/claude-provider.mjs');
  assert.equal(usageLimitNotice('{"type":"result","is_error":true,"result":"Claude AI usage limit reached|1764417600"}'), 'Claude AI usage limit reached|1764417600');
  assert.match(usageLimitNotice("You've hit your limit · resets 3pm (Europe/London)"), /hit your limit · resets 3pm/);
  assert.equal(usageLimitNotice('3 failures, 0 errors'), null);
  assert.equal(usageLimitNotice(undefined), null);
});

test('learnings v0.3: edits to existing Gemfile lines are detected (the append-only merge drops them) and Claude is told', async () => {
  const { droppedGemEdits, appendOnlyGemfile, claudeInstructions } = await import('../src/claude-provider.mjs');
  const before = 'gem "rails", "~> 8.1"\ngem "solid_cable"\n';
  const after = 'gem "rails", "~> 8.1"\ngem "solid_cable", "~> 4.1.0"\ngem "simplecov", require: false\n';
  assert.deepEqual(droppedGemEdits(before, after), ['solid_cable']);
  assert.doesNotMatch(appendOnlyGemfile(before, after), /solid_cable", "~> 4\.1\.0"/);
  assert.match(appendOnlyGemfile(before, after), /gem "simplecov", require: false/);
  assert.deepEqual(droppedGemEdits(before, `${before}gem "rotp"\n`), []);
  assert.match(claudeInstructions({ stack: 'rails8-pg-hotwire' }), /Gemfile is append-only[\s\S]*Never edit or pin an existing gem/);
});

test('learnings v0.3: the runner warns when its version differs from the product pin, and next retries briefly', async () => {
  const { pinnedPipelineVersion, versionMismatchWarning, nextIssue } = await import('../src/local-runner.mjs');
  const caller = '    uses: rajeevkannav/ProductionLine/.github/workflows/mogra.yml@v0.2.5-rails-native\n';
  assert.equal(pinnedPipelineVersion(caller), '0.2.5');
  assert.equal(pinnedPipelineVersion('uses: rajeevkannav/ProductionLine/.github/workflows/mogra-sdlc.yml@main'), null);
  assert.equal(versionMismatchWarning('0.2.5', '0.2.5'), null);
  assert.equal(versionMismatchWarning('0.3.0', null), null);
  assert.match(versionMismatchWarning('0.3.0', '0.2.5'), /pins v0\.2\.5/);
  let calls = 0;
  assert.equal(await nextIssue('o/r', { attempts: 3, delayMs: 1, list: () => (++calls === 3 ? '42' : '') }), 42);
  assert.equal(await nextIssue('o/r', { attempts: 2, delayMs: 1, list: () => '' }), null);
});

test('Railway deploy confirms the live commit via X-App-Revision, and falls back to health without the header', () => {
  const rails = delivery('rails');
  assert.match(rails, /node \.mogra-control-plane\/src\/live-revision\.mjs --url "\$\{RAILWAY_APP_URL%\/\}\$\{HEALTH_PATH\}" --sha "\$SHA"/);
  const cases = rails.slice(rails.indexOf('case "$LIVE" in'));
  assert.match(cases, /match\)\n\s+echo "healthy=true"/);
  assert.match(cases, /mismatch\)\n(?:(?!healthy=true)[\s\S])*?;;/);
  assert.match(cases, /no-header\)[\s\S]*?echo "healthy=true"[\s\S]*?X-App-Revision/);
  // The script is checked out before the Railway step runs.
  assert.ok(rails.indexOf('path: .mogra-control-plane') < rails.indexOf('live-revision.mjs'));
});

test('learnings v0.3: the lockfile check runs under bash -e with zero, one and two lockfiles', () => {
  const rails = delivery('rails');
  const block = rails.match(/( {10}LOCKS=""\n[\s\S]*?\n {10}fi\n)/);
  assert.ok(block, 'lockfile check found');
  const script = block[1].replace(/^ {10}/gm, '');
  const dir = mkdtempSync(join(tmpdir(), 'mogra-locks-'));
  try {
    const run = () => execFileSync('bash', ['-eo', 'pipefail', '-c', script], { cwd: dir, encoding: 'utf8' });
    assert.equal(run(), '');
    writeFileSync(join(dir, 'yarn.lock'), '');
    assert.equal(run(), '');
    writeFileSync(join(dir, 'package-lock.json'), '{}');
    assert.match(run(), /::warning::More than one JavaScript lockfile \(yarn\.lock package-lock\.json\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('learnings v0.3: the production smoke check warns when mail is dropped by delivery_method :test', () => {
  const smoke = readFileSync(join(ROOT, 'scripts/rails-production-smoke.rb'), 'utf8');
  assert.match(smoke, /delivery_method == :test[\s\S]*::warning::Production mail uses delivery_method :test/);
});

test('v0.4: live revision check matches the merge commit, retries a stale release, and treats junk headers as unknown', async () => {
  const { checkLiveRevision, cleanRevision, sameCommit } = await import('../src/live-revision.mjs');
  const sha = 'abcdef1234567890abcdef1234567890abcdef12';
  const reply = (status, revision) => ({ ok: status < 300, status, headers: new Headers(revision === undefined ? {} : { 'X-App-Revision': revision }) });
  const seq = (...replies) => { let i = 0; return async () => { const r = replies[Math.min(i, replies.length - 1)]; i += 1; if (r instanceof Error) throw r; return r; }; };
  const run = (fetchImpl, attempts = 3) => checkLiveRevision({ url: 'https://x/up', sha, attempts, delayMs: 1, fetchImpl });

  assert.deepEqual(await run(seq(reply(200, 'abcdef1'))), { state: 'match', revision: 'abcdef1' });
  assert.deepEqual(await run(seq(reply(200, '1111111'), reply(200, sha))), { state: 'match', revision: sha });
  assert.deepEqual(await run(seq(reply(200, '1111111'))), { state: 'mismatch', revision: '1111111' });
  assert.deepEqual(await run(seq(reply(200, undefined))), { state: 'no-header', revision: null });
  assert.deepEqual(await run(seq(new Error('ECONNREFUSED'), reply(503, undefined))), { state: 'down', revision: null });
  assert.deepEqual(await run(seq(reply(200, '$(rm -rf /)'))), { state: 'mismatch', revision: null });
  assert.equal(cleanRevision('ABCDEF1'), 'abcdef1');
  assert.equal(cleanRevision('main'), null);
  assert.equal(sameCommit('abcdef1', sha), true);
  assert.equal(sameCommit('abcdef2', sha), false);
});

test('v0.4: approval gate flags security-sensitive files only, and honours product overrides', async () => {
  const { sensitiveFiles, sensitiveRules } = await import('../src/approval-gate.mjs');
  const files = [
    'app/controllers/staff/impersonations_controller.rb',
    'app/controllers/stripe_webhooks_controller.rb',
    'app/controllers/concerns/account_authorization.rb',
    'config/initializers/active_record_encryption.rb',
    'app/models/two_factor.rb',
    'Dockerfile',
    'app/views/pages/home.html.erb',
    'app/models/footprint.rb',
    'config/locales/en.yml',
    'test/controllers/sessions_controller_test.rb',
    'docs/wiki/Billing.md',
  ];
  assert.deepEqual(sensitiveFiles(files), files.slice(0, 6));
  assert.deepEqual(sensitiveFiles(files, sensitiveRules({ approval: { sensitive_paths: ['app/views/**'] } })), ['app/views/pages/home.html.erb']);
  assert.deepEqual(sensitiveFiles(files, sensitiveRules({ approval: { sensitive_paths: [] } })), []);
});

test('v0.4: approval needs a mogra:approved label by someone with write access, after the latest commit', async () => {
  const { evaluateApproval } = await import('../src/approval-gate.mjs');
  const sensitive = ['app/models/session.rb'];
  const commit = '2026-11-29T10:00:00Z';
  assert.equal(evaluateApproval({ sensitive: [] }).hold, false);
  assert.equal(evaluateApproval({ sensitive, enabled: false }).hold, false);
  assert.equal(evaluateApproval({ sensitive, approval: null }).hold, true);
  assert.equal(evaluateApproval({ sensitive, approval: { labeledAt: '2026-11-29T11:00:00Z', actorPermission: 'triage', headCommittedAt: commit } }).hold, true);
  assert.equal(evaluateApproval({ sensitive, approval: { labeledAt: '2026-11-29T09:00:00Z', actorPermission: 'admin', headCommittedAt: commit } }).hold, true);
  assert.equal(evaluateApproval({ sensitive, approval: { labeledAt: '2026-11-29T11:00:00Z', actorPermission: 'write', headCommittedAt: commit } }).hold, false);
});

test('v0.4: deploy waits for the approval job, and a mogra:approved label re-runs a locally built PR', () => {
  for (const id of ['pages-spa', 'rails', 'rails-native']) {
    const yml = delivery(id);
    assert.match(yml, /needs\.approval\.result == 'success' &&\n\s+needs\.approval\.outputs\.hold != 'true'/);
    assert.match(yml, /node control-plane\/src\/approval-gate\.mjs --repo "\$REPO" --pr "\$PR_NUMBER"/);
    assert.match(yml, /github\.event\.label\.name == 'mogra:built' \|\| github\.event\.label\.name == 'mogra:approved'/);
    // The approval job never sees secrets beyond the bot token.
    const job = yml.slice(yml.indexOf('\n  approval:'), yml.indexOf('\n  deploy:'));
    assert.doesNotMatch(job, /RAILS_MASTER_KEY|API_KEY|ANDROID_/);
  }
});

test('v0.4: both caller templates let a mogra:approved PR label through to the pipeline', () => {
  const pages = readFileSync(join(ROOT, 'templates/spoke/.github/workflows/mogra.yml'), 'utf8');
  assert.match(pages, /github\.event_name == 'pull_request' && \(github\.event\.label\.name == 'mogra:built' \|\| github\.event\.label\.name == 'mogra:approved'\)/);
  const rails = readFileSync(join(ROOT, 'templates/spoke-rails/.github/workflows/mogra.yml'), 'utf8');
  assert.match(rails, /github\.event_name != 'issues' \|\|/);
});

test('v0.5: settings probe sends the token only over HTTPS, keeps only well-formed names, and reports each state', async () => {
  const { probeConfig, summarize, cleanNames, safeProbeUrl } = await import('../src/config-probe.mjs');
  assert.equal(safeProbeUrl('https://app.example.com/'), 'https://app.example.com/up/config');
  assert.equal(safeProbeUrl('http://app.example.com'), null);
  assert.equal(safeProbeUrl('http://localhost:3000'), 'http://localhost:3000/up/config');
  assert.deepEqual(cleanNames(['RESEND_API_KEY', 'sk_live_abc123', 'A', '$(id)', 42, 'RESEND_API_KEY']), ['RESEND_API_KEY']);

  let seen;
  const reply = (status, body) => async (url, opts) => { seen = { url, opts }; return { ok: status < 300, status, json: async () => body }; };
  const ok = await probeConfig({ base: 'https://app.example.com', token: 't0k3n', attempts: 1, fetchImpl: reply(200, { missing: ['RESEND_API_KEY'], optional_missing: ['STRIPE_PRICE_PRO_YEARLY'], values: { RESEND_API_KEY: 're_secret' } }) });
  assert.deepEqual(ok, { state: 'ok', missing: ['RESEND_API_KEY'], optionalMissing: ['STRIPE_PRICE_PRO_YEARLY'] });
  assert.equal(seen.opts.headers['X-Mogra-Probe'], 't0k3n');
  assert.equal(seen.opts.redirect, 'error');
  const line = summarize(ok);
  assert.match(line, /Missing settings: `RESEND_API_KEY`\. Features off until set: `STRIPE_PRICE_PRO_YEARLY`/);
  assert.doesNotMatch(line, /re_secret|t0k3n/);

  assert.equal((await probeConfig({ base: 'https://a.example', token: 't', attempts: 1, fetchImpl: reply(404) })).state, 'not-set-up');
  assert.equal((await probeConfig({ base: 'https://a.example', token: '', attempts: 1, fetchImpl: reply(200, {}) })).state, 'no-token');
  assert.equal((await probeConfig({ base: 'http://a.example', token: 't', attempts: 1, fetchImpl: reply(200, {}) })).state, 'insecure-url');
  assert.equal((await probeConfig({ base: 'https://a.example', token: 't', attempts: 2, delayMs: 1, fetchImpl: async () => { throw new Error('ECONNRESET'); } })).state, 'error');
  assert.equal(summarize({ state: 'ok', missing: [], optionalMissing: [] }), 'All settings present.');
  assert.equal(summarize({ state: 'no-token' }), '');
});

test('v0.5: the settings probe runs only in hosted deliveries, after deploy, and feeds the deploy comment', () => {
  const rails = delivery('rails');
  assert.match(rails, /MOGRA_PROBE_TOKEN:\n\s+required: false/);
  assert.match(rails, /id: config_probe[\s\S]*?continue-on-error: true[\s\S]*?node \.mogra-control-plane\/src\/config-probe\.mjs --url "\$APP_URL"/);
  assert.ok(rails.indexOf('id: railway_deploy') < rails.indexOf('id: config_probe'));
  assert.match(rails, /SETTINGS: \$\{\{ steps\.config_probe\.outputs\.summary \}\}/);
  assert.match(rails, /\[ -z "\$SETTINGS" \] \|\| BODY="\$\(printf '%s\\n\\n%s' "\$BODY" "\$SETTINGS"\)"/);
  assert.doesNotMatch(delivery('pages-spa'), /MOGRA_PROBE_TOKEN|config_probe/);
  const caller = readFileSync(join(ROOT, 'templates/spoke-rails/.github/workflows/mogra.yml'), 'utf8');
  assert.match(caller, /MOGRA_PROBE_TOKEN: \$\{\{ secrets\.MOGRA_PROBE_TOKEN \}\}/);
});
