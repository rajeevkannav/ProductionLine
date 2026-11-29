/**
 * Claude Code provider for the incremental builder.
 *
 * Unlike the Gemini provider (the model returns whole files as JSON and mogra filters them before
 * writing), Claude Code edits the working tree directly and can run the tests itself. mogra keeps
 * its guarantees by checkpointing the tree before every Claude pass and reverting what Claude was
 * not allowed to change afterwards (protected paths, generator-created app code, paths outside the
 * issue's Files list, the Solid migration, .bundle/), and by keeping the Gemfile append-only.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const PROTECTED = [/^\.github\//, /^\.mogra\.yaml$/, /^\.git\//, /^\.bundle\//, /^db\/migrate\/\d+_create_solid_tables\.rb$/];
const GEM_LINE = /^[ \t]*gem[ \t]+["']([^"']+)["'].*$/gm;

const ALLOWED_TOOLS = [
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'Bash(bin/rails:*)',
  'Bash(bundle:*)',
  'Bash(yarn:*)',
  'Bash(npm run:*)',
  'Bash(npm install:*)',
  'Bash(npm test:*)',
  'Bash(npx vitest:*)',
  'Bash(npx tsc:*)',
  'Bash(npx playwright:*)',
  'Bash(npx @tailwindcss/cli:*)',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(ls:*)',
];
const DISALLOWED_TOOLS = ['Bash(git push:*)', 'Bash(git commit:*)', 'Bash(git reset:*)', 'Bash(git checkout:*)', 'WebFetch', 'WebSearch'];

function git(workdir, args, opts = {}) {
  return execFileSync('git', args, { cwd: workdir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

/** Commit the current tree so the next Claude pass can be compared (and partly reverted) against it. */
export function checkpoint(workdir, label) {
  git(workdir, ['add', '-A']);
  try {
    git(workdir, ['-c', 'user.name=mogra', '-c', 'user.email=mogra@localhost', 'commit', '-q', '--no-verify', '--allow-empty', '-m', `mogra checkpoint: ${label}`]);
  } catch {
    /* nothing to commit */
  }
  return git(workdir, ['rev-parse', 'HEAD']).trim();
}

/** Paths changed since `ref` (modified, added, deleted, untracked). */
export function changedSince(workdir, ref) {
  const tracked = git(workdir, ['diff', '--name-only', ref]).split('\n').filter(Boolean);
  const untracked = git(workdir, ['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
  return [...new Set([...tracked, ...untracked])];
}

/** Decide whether Claude may change `path` this run. */
export function isAllowedChange(path, { locked = new Set(), allowedFiles = null, matchesAllowed = () => true, scope = null } = {}) {
  if (PROTECTED.some((re) => re.test(path))) return false;
  // A stack that lives in a subfolder (stacks/<stack>/) may only change that folder.
  if (scope && !path.startsWith(scope)) return false;
  if (locked.has(path)) return false;
  if (allowedFiles && !matchesAllowed(path)) {
    // Files the tools regenerate (lockfiles, schema, build output) follow from allowed edits.
    return /(^|\/)(Gemfile\.lock|yarn\.lock|package-lock\.json)$/.test(path) || path === 'db/schema.rb';
  }
  return true;
}

/** Keep the Gemfile append-only: the previous Gemfile plus any newly declared gems. */
/**
 * Gems whose existing Gemfile line Claude changed (a version pin, options, a group move). The
 * append-only merge keeps the previous line, so these edits are dropped; mogra reports them.
 */
export function droppedGemEdits(previous, next) {
  const before = new Map([...previous.matchAll(GEM_LINE)].map((m) => [m[1], m[0].trim()]));
  const changed = [...next.matchAll(GEM_LINE)].filter((m) => before.has(m[1]) && before.get(m[1]) !== m[0].trim()).map((m) => m[1]);
  return [...new Set(changed)];
}

export function appendOnlyGemfile(previous, next) {
  const existing = new Set([...previous.matchAll(GEM_LINE)].map((m) => m[1]));
  const added = [...next.matchAll(GEM_LINE)].filter((m) => !existing.has(m[1])).map((m) => m[0].trim());
  return added.length ? `${previous.replace(/\s*$/, '')}\n\n# Added by mogra\n${[...new Set(added)].join('\n')}\n` : previous;
}

/** Revert every change since `ref` that Claude was not allowed to make; returns the kept paths. */
export function enforceGuards(workdir, ref, rules) {
  const kept = [];
  for (const path of changedSince(workdir, ref)) {
    if (!isAllowedChange(path, rules)) {
      let existed = true;
      try {
        git(workdir, ['cat-file', '-e', `${ref}:${path}`]);
      } catch {
        existed = false;
      }
      if (existed) git(workdir, ['checkout', ref, '--', path]);
      else rmSync(join(workdir, path), { force: true, recursive: true });
      console.log(`[mogra-claude] Reverted ${path} (not allowed in this issue).`);
      continue;
    }
    kept.push(path);
  }
  if (kept.includes('Gemfile') && existsSync(join(workdir, 'Gemfile'))) {
    const previous = git(workdir, ['show', `${ref}:Gemfile`]);
    const proposed = readFileSync(join(workdir, 'Gemfile'), 'utf8');
    const dropped = droppedGemEdits(previous, proposed);
    if (dropped.length) {
      console.log(`[mogra-claude] Gemfile is append-only: kept the existing line for ${dropped.join(', ')} (edits to existing gems are reverted).`);
    }
    const merged = appendOnlyGemfile(previous, proposed);
    writeFileSync(join(workdir, 'Gemfile'), merged);
  }
  return kept;
}

/**
 * The Claude Code CLI to run: MOGRA_CLAUDE_BIN, else `claude` on PATH, else the newest copy bundled
 * with the Claude desktop app on macOS (~/Library/Application Support/Claude/claude-code/<version>/
 * <build>/claude.app/Contents/MacOS/claude). Falls back to `claude` so the error names the command.
 */
export function findClaudeBin({ env = process.env, home = homedir(), platform = process.platform, exists = existsSync, list = safeList, mtime = safeMtime } = {}) {
  if (env.MOGRA_CLAUDE_BIN) return env.MOGRA_CLAUDE_BIN;
  for (const dir of String(env.PATH ?? '').split(delimiter).filter(Boolean)) {
    if (exists(join(dir, 'claude'))) return join(dir, 'claude');
  }
  if (platform === 'darwin') {
    const root = join(home, 'Library', 'Application Support', 'Claude', 'claude-code');
    const found = list(root).flatMap((version) =>
      list(join(root, version)).map((build) => join(root, version, build, 'claude.app', 'Contents', 'MacOS', 'claude')),
    ).filter((path) => exists(path));
    if (found.length) return found.sort((a, b) => mtime(b) - mtime(a))[0];
  }
  return 'claude';
}

function safeList(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function safeMtime(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

let cachedClaudeBin;
function claudeBin() {
  cachedClaudeBin ??= findClaudeBin();
  return cachedClaudeBin;
}

/** The usage-limit notice in Claude Code's output (e.g. "Claude usage limit reached… resets 3pm"), or null. */
export function usageLimitNotice(text) {
  const match = String(text ?? '').match(/[^\n".{}]*(usage limit|limit reached|rate limit|hit your limit|out of (?:extra )?usage)[^\n"{}]*/i);
  return match ? match[0].trim().slice(0, 300) : null;
}

export const DEFAULT_MAX_TURNS = 80;

/** Run one headless Claude Code pass in `workdir`; returns { result, costUsd, usage }. */
export function runClaude({ workdir, cwd = workdir, prompt, model = 'sonnet', phase = 'build', telemetry = [] }) {
  const started = Date.now();
  const maxTurns = Number(process.env.MOGRA_CLAUDE_MAX_TURNS) || DEFAULT_MAX_TURNS;
  let raw;
  try {
    raw = execFileSync(
    claudeBin(),
    [
      '-p',
      '--model', model,
      '--output-format', 'json',
      '--permission-mode', 'acceptEdits',
      '--max-turns', String(maxTurns),
      '--allowedTools', ALLOWED_TOOLS.join(','),
      '--disallowedTools', DISALLOWED_TOOLS.join(','),
    ],
    {
      cwd,
      input: prompt,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'inherit'],
      timeout: Number(process.env.MOGRA_CLAUDE_TIMEOUT_MS) || 45 * 60_000,
      maxBuffer: 50 * 1024 * 1024,
      env: { ...process.env, CI: 'true' },
    },
  );
  } catch (err) {
    // Claude Code exits non-zero on a usage limit; its JSON (or text) is on stdout, not in err.message.
    const notice = usageLimitNotice(`${err.stdout ?? ''}\n${err.stderr ?? ''}`);
    if (notice) throw new Error(`Claude usage limit reached during ${phase}: ${notice}. Nothing was pushed; run the build again after the limit resets.`);
    throw err;
  }
  let parsed = {};
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = { result: raw };
  }
  if (parsed.is_error) {
    const notice = usageLimitNotice(parsed.result);
    if (notice) throw new Error(`Claude usage limit reached during ${phase}: ${notice}. Nothing was pushed; run the build again after the limit resets.`);
    throw new Error(`Claude Code ${phase} failed: ${String(parsed.result ?? '').slice(0, 500)}`);
  }
  telemetry.push({
    phase,
    timestamp: new Date().toISOString(),
    provider: 'claude-code',
    model,
    costUsd: parsed.total_cost_usd ?? 0,
    turns: parsed.num_turns ?? 0,
    inputTokens: parsed.usage?.input_tokens ?? 0,
    outputTokens: parsed.usage?.output_tokens ?? 0,
    cacheReadTokens: parsed.usage?.cache_read_input_tokens ?? 0,
    elapsedMs: Date.now() - started,
  });
  console.log(`[mogra-claude] ${phase}: ${parsed.num_turns ?? '?'} turns (limit ${maxTurns}).`);
  if ((parsed.num_turns ?? 0) > maxTurns) {
    console.log(`[mogra-claude] Warning: ${phase} used ${parsed.num_turns} turns, over the --max-turns limit of ${maxTurns}. Split issues this large (aim for ~20 files each).`);
  }
  return parsed;
}

/** Instructions appended to the issue prompt for Claude Code (it edits files instead of returning JSON). */
export function claudeInstructions({ stack, generators = [], locked = new Set(), allowedFiles = null, scope = null, gradleLocally = false }) {
  if (scope && stack === 'android-hotwire-native') return androidInstructions({ allowedFiles, scope, gradleLocally });
  if (scope) return nodeStackInstructions({ stack, allowedFiles, scope });
  return [
    '',
    '## How to work (mogra, Claude Code)',
    `- Stack: ${stack}. This is an existing app: extend it cleanly and keep every existing feature and passing test.`,
    '- Edit files in this directory directly. Run `bin/rails test` yourself and iterate until it passes. Do not commit, push or switch branches; mogra does that.',
    ...(generators.length
      ? [`- mogra already ran: ${generators.map((g) => `bin/rails generate ${g.join(' ')}`).join('; ')}. Generated app files are read-only (changes are reverted): ${[...locked].join(', ') || 'none'}. Build around them; tests must match their behaviour.`]
      : []),
    ...(allowedFiles ? [`- Only change these paths (anything else is reverted): ${allowedFiles.join(', ')}.`] : []),
    '- Never change .github/, .mogra.yaml, .bundle/, db/migrate/*_create_solid_tables.rb, the `gem "rails"` line or config.load_defaults. Add gems by adding lines to the Gemfile (existing gems stay).',
    '- The Gemfile is append-only: new `gem` lines are kept, but any change to an existing gem line (a version pin, options, a group move) is reverted after you finish. Never edit or pin an existing gem, and never write a test that depends on doing so; the lockfile already pins versions.',
    '- Minitest 6 has no `stub` / `minitest/mock`: use `define_singleton_method` (restored in `ensure`) or dependency injection.',
    '- Test behaviour (responses, redirects, records, emails, visible text), never CSS class names or element counts.',
    '- Never hard-code password-like strings in tests (the Gitleaks secret scan fails the PR): use one helper such as `def test_password = "x" * 16` or `SecureRandom.alphanumeric(16)`.',
    '- After you finish, mogra independently runs: a fresh database built from migrations, `bin/rails test`, RuboCop, Brakeman, bundler-audit, a route check (every route has a controller), a Gitleaks secret scan, and a production smoke check (production config boots, CSS/JS served, no 5xx, no SMTP to localhost). Make sure these will pass.',
  ].join('\n');
}

/** Instructions for the Hotwire Native Android client that lives in `scope` (clients/android/). */
function androidInstructions({ allowedFiles, scope, gradleLocally }) {
  return [
    '',
    '## How to work (mogra, Claude Code)',
    `- Stack: android-hotwire-native. You are in its folder (${scope}): a Kotlin Android app built with Hotwire Native (dev.hotwire:core and dev.hotwire:navigation-fragments from Maven Central) that wraps the web app. If the folder is empty, create the project.`,
    `- Only files under ${scope} may change; anything outside it is reverted. Do not commit, push or switch branches; mogra does that.`,
    ...(allowedFiles ? [`- Only change these paths (anything else is reverted): ${allowedFiles.join(', ')}.`] : []),
    '- Gradle Kotlin DSL only: settings.gradle.kts, build.gradle.kts, app/build.gradle.kts, gradle/libs.versions.toml, gradle.properties. Pin plugin and library versions that exist on Maven Central / Google Maven; use JDK 17 and a compileSdk/targetSdk the Android Gradle Plugin version supports.',
    '- Do not add a Gradle wrapper jar (gradle/wrapper/gradle-wrapper.jar is binary). Write gradle/wrapper/gradle-wrapper.properties only; the verify job runs `gradle` when the jar is missing.',
    '- The app must build with `gradle test lint assembleDebug`: add JVM unit tests (app/src/test/) for any logic (URL building, path rules), and keep lint clean (lint errors fail the build; do not disable checks wholesale).',
    '- Never hard-code secrets, tokens or passwords. The web app URL comes from a BuildConfig field with a sensible default.',
    gradleLocally
      ? '- After you finish, mogra runs that Gradle command here, then a Gitleaks secret scan. Make sure they pass.'
      : '- This machine has no Android SDK: you cannot run Gradle here, so write code carefully against the pinned versions. mogra checks the project files exist and runs a Gitleaks secret scan; GitHub then runs Gradle (unit tests, lint, assembleDebug) and publishes the debug APK.',
  ].join('\n');
}

/** Instructions for a Node single-page stack that lives in `scope` (stacks/<stack>/). */
function nodeStackInstructions({ stack, allowedFiles, scope }) {
  return [
    '',
    '## How to work (mogra, Claude Code)',
    `- Stack: ${stack}. You are in its folder (${scope}); it is an existing app: change what the issue asks and keep every existing feature and passing test.`,
    '- Edit files here directly. Run `npm install`, `npm test` and `npm run build` yourself and iterate until they pass. Do not commit, push or switch branches; mogra does that.',
    `- Only files under ${scope} may change; anything outside it is reverted.`,
    ...(allowedFiles ? [`- Only change these paths (anything else is reverted): ${allowedFiles.join(', ')}.`] : []),
    '- Keep package.json scripts (typecheck, lint, test, build, test:e2e) and vite base `process.env.VITE_BASE_PATH`. Do not add dependencies unless the issue needs them.',
    '- No `innerHTML` / `v-html` / `{@html}` / `bypassSecurityTrust*` / `eval`. Never hard-code password-like strings.',
    '- Update unit tests (src/**/*.test.*) and e2e/todomvc.spec.ts when behaviour or accessible names change. Query by role and accessible name, not CSS classes.',
    '- The app must meet the TodoMVC+ cross-stack UI contract below (same DOM skeleton, class names and src/styles.css tokens as every other stack) and be complete: no placeholder handlers (alert(), empty onClick), real IndexedDB persistence, Undo/Redo, Export/Import and the theme toggle.',
    '- After you finish, mogra independently runs: the TodoMVC+ static gate (contract classes and tokens, completeness), npm install, typecheck, lint, unit tests, Playwright e2e (320/768/1280px reflow + axe-core), build, `npm audit --omit=dev --audit-level=high`, and a Gitleaks secret scan. Make sure these will pass.',
  ].join('\n');
}

/** Persist Claude telemetry next to the Gemini format so the portal and PR curator can read it. */
export function writeClaudeMetrics(workdir, telemetry) {
  if (!telemetry.length) return null;
  const totals = telemetry.reduce(
    (acc, c) => ({
      calls: acc.calls + 1,
      turns: acc.turns + c.turns,
      inputTokens: acc.inputTokens + c.inputTokens,
      outputTokens: acc.outputTokens + c.outputTokens,
      costUsdEquivalent: acc.costUsdEquivalent + c.costUsd,
      elapsedMs: acc.elapsedMs + c.elapsedMs,
    }),
    { calls: 0, turns: 0, inputTokens: 0, outputTokens: 0, costUsdEquivalent: 0, elapsedMs: 0 },
  );
  const metrics = { schemaVersion: 1, provider: 'claude-code-local', generatedAt: new Date().toISOString(), totals, calls: telemetry };
  writeFileSync(join(workdir, '.mogra-metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`, 'utf8');
  return metrics;
}
