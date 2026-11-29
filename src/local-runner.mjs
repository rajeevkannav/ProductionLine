#!/usr/bin/env node
/**
 * mogra local runner: build one GitHub issue on this machine with Claude Code, then hand the PR to
 * GitHub, where the independent verify job, auto-merge, deploy and sub-issue chain run as usual.
 *
 *   node src/local-runner.mjs build --repo owner/name --issue 17 [--model sonnet] [--keep]
 *   node src/local-runner.mjs next  --repo owner/name            # build the issue marked mogra:next
 *   node src/local-runner.mjs refresh --repo owner/name          # re-verify open mogra:built PRs (after a pipeline upgrade)
 *
 * Supports rails8-pg-hotwire incremental features, the TodoMVC+ Node stacks (stacks/<stack>/) and the
 * Hotwire Native Android client (clients/android/; Gradle runs here only with a JDK + Android SDK, else on GitHub).
 *
 * Needs: `gh` (signed in), the `claude` CLI signed in to your subscription (found on PATH, in the Claude
 * desktop app on macOS, or set MOGRA_CLAUDE_BIN),
 * and Node; Rails builds also need Ruby + Bundler and PostgreSQL binaries (initdb/pg_ctl). Nothing on this machine listens
 * to GitHub: you start each build, and only issues opened by the repository owner are built.
 */
import { execFileSync, execSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.mjs';
import { SUPPORTED_STACKS } from './conventions.mjs';
import { resolveAgentPlan } from './harness-runner.mjs';
import { APPROVED_LABEL, sensitiveFiles, sensitiveRules } from './approval-gate.mjs';
import { buildIssueUpdate } from './issue-router.mjs';

const CONTROL_PLANE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const BUILT_LABEL = 'mogra:built';
export const NEXT_LABEL = 'mogra:next';
const RUNNER_VERSION = JSON.parse(readFileSync(join(CONTROL_PLANE, 'package.json'), 'utf8')).version;

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const log = (msg) => console.log(`[mogra-local] ${msg}`);

/** The ProductionLine version a product's workflow pins (`mogra.yml@v0.2.5-rails` → `0.2.5`), or null. */
export function pinnedPipelineVersion(workflowText) {
  const match = String(workflowText ?? '').match(/ProductionLine\/\.github\/workflows\/[\w.-]+\.ya?ml@v(\d+\.\d+\.\d+)/);
  return match ? match[1] : null;
}

/** A warning when this checkout's version differs from the one the product's GitHub verify job runs. */
export function versionMismatchWarning(runnerVersion, pinned) {
  if (!pinned || pinned === runnerVersion) return null;
  return `This runner is ProductionLine ${runnerVersion}, but the product's workflow pins v${pinned}: the build follows ${runnerVersion}'s rules while GitHub verifies with v${pinned}. Check out v${pinned}, or move the product to v${runnerVersion}.`;
}

/** Conventional-commit title used by the cloud build too. */
export function changeTitle(issueTitle, issueNumber, stack) {
  return /^[a-z]+(\([^)]+\))?!?: /.test(issueTitle) ? `${issueTitle} (#${issueNumber})` : `feat(${stack}): ${issueTitle} (#${issueNumber})`;
}

/** Which stacks a local build can take: Rails incremental features, any Node stack, or the Android client. */
export function localBuildKind(stack, deliveryMode) {
  if (stack === 'rails8-pg-hotwire' && deliveryMode === 'incremental-feature') return 'rails';
  if (SUPPORTED_STACKS[stack]?.runtime === 'node') return 'node';
  if (SUPPORTED_STACKS[stack]?.runtime === 'java-android') return 'android';
  return null;
}

/** Same composition as scripts/run-agent.sh: task header, issue, skills, rules. */
export function composePrompt({ issueNumber, stack, plan, issueTitle, issueBody }) {
  const skills = plan.skillPaths
    .filter((p) => existsSync(p))
    .map((p) => readFileSync(p, 'utf8').replace(/^---[\s\S]*?---\s*/, ''))
    .join('\n');
  return [
    `# ProductionLine (mogra) Task — Issue #${issueNumber} (${stack})`,
    `Goal: ${plan.goal}`,
    `Delivery Mode: ${plan.deliveryMode}`,
    '',
    `Title: ${issueTitle}`,
    '',
    issueBody,
    '',
    '## Skills',
    skills,
    '## Rules',
    '- Implement the requested GitHub Issue incrementally without breaking existing features.',
    '- Include complete tests (Minitest for Rails).',
    '- Never edit .github/workflows/ or .mogra.yaml.',
  ].join('\n');
}

function ensureClone(repo) {
  const dir = join(homedir(), '.mogra', 'spokes', repo.replace('/', '__'));
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dirname(dir), { recursive: true });
    log(`Cloning ${repo} into ${dir}`);
    sh('gh', ['repo', 'clone', repo, dir]);
  }
  sh('git', ['-C', dir, 'fetch', '--prune', 'origin']);
  return dir;
}

function startPostgres() {
  const root = mkdtempSync(join(tmpdir(), 'mogra-pg-'));
  const data = join(root, 'data');
  const port = 56000 + Math.floor(Math.random() * 1000);
  sh('initdb', ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C']);
  sh('pg_ctl', ['-D', data, '-o', `-p ${port} -k '' -c listen_addresses=127.0.0.1`, '-l', join(root, 'pg.log'), '-w', 'start']);
  return {
    url: `postgres://postgres@127.0.0.1:${port}/mogra_test`,
    stop: () => {
      try {
        sh('pg_ctl', ['-D', data, '-m', 'fast', 'stop']);
      } catch {
        /* already stopped */
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Rails' JS/CSS build calls `yarn`; provide a shim when Yarn 1 isn't installed. */
function yarnShimDir() {
  try {
    sh('yarn', ['--version']);
    return null;
  } catch {
    const dir = mkdtempSync(join(tmpdir(), 'mogra-bin-'));
    const shim = join(dir, 'yarn');
    writeFileSync(shim, '#!/bin/sh\nexec npx --yes yarn@1.22.22 "$@"\n');
    chmodSync(shim, 0o755);
    return dir;
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/**
 * Take an exclusive lock file for one build. A second build of the same issue fails fast instead of
 * resetting the shared worktree under the first one. A lock left by a process that no longer runs
 * (crash, Ctrl+C) is taken over. Returns a function that releases the lock.
 */
export function acquireLock(path, what = 'this issue') {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, `${process.pid}\n`, { flag: 'wx' });
      return () => {
        try {
          if (Number(readFileSync(path, 'utf8')) === process.pid) rmSync(path, { force: true });
        } catch {
          /* already gone */
        }
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const holder = Number(readFileSync(path, 'utf8'));
      if (holder && holder !== process.pid && pidAlive(holder)) {
        throw new Error(`${what} is already being built by process ${holder}; wait for it to finish (or stop it) before starting another build.`);
      }
      rmSync(path, { force: true }); // stale: its process is gone
    }
  }
  throw new Error(`Could not take the build lock ${path}.`);
}

export function lockPath(repo, issue) {
  return join(homedir(), '.mogra', 'locks', `${repo.replace('/', '__')}-${issue}.lock`);
}

export async function build({ repo, issue, model, keep = false }) {
  const release = acquireLock(lockPath(repo, issue), `${repo}#${issue}`);
  const state = { claimed: false };
  try {
    return await buildLocked({ repo, issue, model, keep, state });
  } catch (err) {
    // A failed build (tests, a usage limit, a crash) leaves nothing pushed: give the issue back to the chain.
    if (state.claimed) {
      try {
        sh('gh', ['issue', 'edit', String(issue), '-R', repo, '--add-label', NEXT_LABEL, '--remove-label', 'mogra:active']);
        const limited = err.status === 75 || /usage limit/i.test(err.message);
        log(`#${issue} is labelled ${NEXT_LABEL} again: run \`next\` to retry${limited ? ' after your Claude usage limit resets' : ''}.`);
      } catch {
        log(`Could not relabel #${issue}; add ${NEXT_LABEL} to it by hand before retrying.`);
      }
    }
    throw err;
  } finally {
    release();
  }
}

async function buildLocked({ repo, issue, model, keep, state = {} }) {
  const owner = repo.split('/')[0];
  const data = JSON.parse(sh('gh', ['issue', 'view', String(issue), '-R', repo, '--json', 'title,body,labels,author,state']));
  if (data.state !== 'OPEN') throw new Error(`#${issue} is ${data.state.toLowerCase()}`);
  if (data.author?.login !== owner) {
    throw new Error(`#${issue} was opened by ${data.author?.login}, not ${owner}; local builds only run issues the repository owner opened.`);
  }
  const labels = (data.labels ?? []).map((l) => l.name);
  if (labels.includes('mogra:epic')) throw new Error(`#${issue} is a milestone epic; build its sub-issues instead.`);
  // Claim the issue before the (slow) clone so a `next` started meanwhile moves on instead of picking it again.
  if (labels.includes(NEXT_LABEL)) {
    sh('gh', ['issue', 'edit', String(issue), '-R', repo, '--remove-label', NEXT_LABEL]);
    state.claimed = true;
  }

  const clone = ensureClone(repo);
  const workflow = join(clone, '.github', 'workflows', 'mogra.yml');
  const mismatch = versionMismatchWarning(RUNNER_VERSION, pinnedPipelineVersion(existsSync(workflow) ? readFileSync(workflow, 'utf8') : ''));
  if (mismatch) log(`Warning: ${mismatch}`);
  const config = loadConfig({ controlPlaneDir: CONTROL_PLANE, spokeDir: clone });
  const routed = buildIssueUpdate({ title: data.title, body: data.body ?? '', labels, config });
  const stack = routed.stack;
  const kind = localBuildKind(stack, routed.deliveryMode);
  if (!kind) {
    throw new Error(`Local builds support rails8-pg-hotwire incremental features, Node stacks and android-hotwire-native (got ${stack} / ${routed.deliveryMode}).`);
  }
  const plan = resolveAgentPlan({ config, controlPlaneDir: CONTROL_PLANE, stackOverride: stack });
  const effectiveModel = model ?? (plan.harness === 'claude-code' ? plan.model : 'sonnet');

  const branch = `mogra/issue-${issue}-${stack}`;
  const worktree = join(homedir(), '.mogra', 'worktrees', `${repo.replace('/', '__')}-${issue}`);
  if (existsSync(worktree)) {
    try {
      sh('git', ['-C', clone, 'worktree', 'remove', '--force', worktree]);
    } catch {
      rmSync(worktree, { recursive: true, force: true });
    }
  }
  sh('git', ['-C', clone, 'worktree', 'prune']);
  const remoteBranch = sh('git', ['-C', clone, 'ls-remote', '--heads', 'origin', branch]);
  const startPoint = remoteBranch ? `origin/${branch}` : 'origin/main';
  sh('git', ['-C', clone, 'worktree', 'add', '-B', branch, worktree, startPoint]);
  if (remoteBranch) {
    // An existing issue branch may predate config or control-plane changes on main: bring it up to date.
    sh('git', ['-C', worktree, '-c', 'user.name=mogra', '-c', 'user.email=mogra@localhost', 'merge', '--no-edit', '-q', 'origin/main']);
  }
  const startCommit = sh('git', ['-C', worktree, 'rev-parse', 'HEAD']);
  log(`Building #${issue} "${data.title}" in ${worktree} (${startPoint}, Claude model ${effectiveModel})`);

  for (const [name, color, description] of [
    [NEXT_LABEL, 'fbca04', 'Next issue for a local mogra build (node src/local-runner.mjs next)'],
    [BUILT_LABEL, '0e8a16', 'Built locally by mogra; GitHub verifies, merges and deploys'],
    [`stack:${stack}`, '5319e7', ''],
    ['mogra:active', '0075ca', ''],
  ]) {
    sh('gh', ['label', 'create', name, '-R', repo, '--color', color, ...(description ? ['--description', description] : []), '--force']);
  }
  sh('gh', ['issue', 'edit', String(issue), '-R', repo, '--add-label', `stack:${stack},mogra:active`]);

  const promptFile = join(worktree, '..', `mogra-prompt-${issue}.md`);
  writeFileSync(promptFile, composePrompt({ issueNumber: issue, stack, plan, issueTitle: data.title, issueBody: data.body ?? '' }));

  const pg = kind === 'rails' ? startPostgres() : null;
  const shim = kind === 'rails' ? yarnShimDir() : null;
  const env = {
    ...process.env,
    ...(pg ? { DATABASE_URL: pg.url } : {}),
    PATH: shim ? `${shim}:${process.env.PATH}` : process.env.PATH,
  };
  let ok = false;
  try {
    if (kind === 'node') {
      // The builder installs, tests and builds inside stacks/<stack>/; Claude may only change that folder.
      mkdirSync(join(worktree, 'stacks', stack), { recursive: true });
    } else if (kind === 'android') {
      // Claude may only change clients/android/; it creates the project there on the first issue.
      mkdirSync(join(worktree, SUPPORTED_STACKS[stack].subpath), { recursive: true });
    } else if (!existsSync(join(worktree, 'config', 'application.rb'))) {
      execFileSync('bash', [join(CONTROL_PLANE, 'scripts', 'bootstrap-rails.sh'), '.', repo.split('/')[1], routed.deployTarget], {
        cwd: worktree,
        env,
        stdio: 'inherit',
      });
    }
    if (kind === 'rails') {
      execSync('bundle config set --local deployment false && bundle install --quiet', { cwd: worktree, env, stdio: 'inherit' });
      if (existsSync(join(worktree, 'package.json'))) execSync('yarn install --silent', { cwd: worktree, env, stdio: 'inherit' });
    }

    execFileSync(
      process.execPath,
      [join(CONTROL_PLANE, 'src', 'incremental-builder.mjs'), '--workdir', worktree, '--stack', stack, '--provider', 'claude-code', '--model', effectiveModel, '--prompt-file', promptFile],
      { cwd: worktree, env, stdio: 'inherit' },
    );
    ok = true;

    // Squash mogra's checkpoints into one commit, like the cloud build.
    sh('git', ['-C', worktree, 'reset', '--soft', startCommit]);
    const buildOutput = kind === 'node'
      ? ['node_modules', 'dist', 'playwright-report', 'test-results', 'sbom.cdx.json'].map((p) => join('stacks', stack, p))
      : kind === 'android'
        ? ['.gradle', 'build', 'app/build', 'local.properties', '.kotlin'].map((p) => join(SUPPORTED_STACKS[stack].subpath, p))
        : ['vendor/bundle', '.bundle', 'node_modules', 'public/assets', 'config/master.key'];
    for (const p of buildOutput) rmSync(join(worktree, p), { recursive: true, force: true });
    sh('git', ['-C', worktree, 'add', '-A']);
    const title = changeTitle(data.title, issue, stack);
    sh('git', ['-C', worktree, 'commit', '-q', '-m', `${title}\n\nBuilt locally by ProductionLine (mogra) with Claude Code (${effectiveModel}).`]);
    sh('git', ['-C', worktree, 'push', '-q', '--force-with-lease', '-u', 'origin', branch]);

    let pr = sh('gh', ['pr', 'list', '-R', repo, '--head', branch, '--json', 'number', '--jq', '.[0].number // empty']);
    if (!pr) {
      const url = sh('gh', ['pr', 'create', '-R', repo, '--base', 'main', '--head', branch, '--title', title, '--body', `Closes #${issue}\n\nBuilt locally by ProductionLine (\`mogra\`) with Claude Code (\`${effectiveModel}\`); GitHub runs the independent verification, merge and deploy.`]);
      pr = url.split('/').pop();
    }
    // (Re)apply the label so the verify workflow runs for this push. An approval given for an earlier
    // commit does not carry over (the approval gate also checks this).
    for (const label of [BUILT_LABEL, APPROVED_LABEL]) {
      try {
        sh('gh', ['pr', 'edit', pr, '-R', repo, '--remove-label', label]);
      } catch {
        /* not labelled */
      }
    }
    sh('gh', ['pr', 'edit', pr, '-R', repo, '--add-label', BUILT_LABEL]);
    log(`PR #${pr} pushed and labelled ${BUILT_LABEL}: GitHub now verifies, merges, deploys and marks the next issue.`);
    const changed = sh('git', ['-C', worktree, 'diff', '--name-only', 'origin/main...HEAD']).split('\n').filter(Boolean);
    const sensitive = config.gates?.approval_for_sensitive_changes === false ? [] : sensitiveFiles(changed, sensitiveRules(config));
    if (sensitive.length) {
      log(`This change touches security-sensitive code (${sensitive.slice(0, 5).join(', ')}${sensitive.length > 5 ? ', …' : ''}): after verification it waits for you to review it and add the ${APPROVED_LABEL} label.`);
    }
    return { pr: Number(pr), branch };
  } finally {
    pg?.stop();
    if (shim) rmSync(shim, { recursive: true, force: true });
    if (ok && !keep) {
      try {
        sh('git', ['-C', clone, 'worktree', 'remove', '--force', worktree]);
      } catch {
        /* leave it */
      }
    } else if (!ok) {
      log(`Build failed; the worktree is kept for inspection: ${worktree}`);
    }
  }
}

/** The open issue labelled mogra:next (set by the chain after a verified deploy), if any. */
export async function nextIssue(repo, { attempts = 5, delayMs = 6000, list = listNext } = {}) {
  // A label added a moment ago can take a few seconds to show in GitHub's issue list: retry briefly.
  for (let i = 0; i < attempts; i += 1) {
    const n = list(repo);
    if (n) return Number(n);
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return null;
}

function listNext(repo) {
  return sh('gh', ['issue', 'list', '-R', repo, '--label', NEXT_LABEL, '--state', 'open', '--json', 'number', '--jq', '.[0].number // empty']);
}

/**
 * Re-verify every open PR labelled mogra:built, e.g. after the product moved to a new pipeline tag:
 * bring each branch up to date with main (so its merge ref runs the new workflow) and relabel it.
 */
export function refreshBuiltPrs(repo) {
  const prs = sh('gh', ['pr', 'list', '-R', repo, '--label', BUILT_LABEL, '--state', 'open', '--json', 'number', '--jq', '.[].number']).split('\n').filter(Boolean);
  if (!prs.length) return log(`No open ${BUILT_LABEL} PRs in ${repo}.`);
  for (const pr of prs) {
    try {
      sh('gh', ['pr', 'update-branch', pr, '-R', repo]);
    } catch {
      /* already up to date */
    }
    sh('gh', ['pr', 'edit', pr, '-R', repo, '--remove-label', BUILT_LABEL]);
    sh('gh', ['pr', 'edit', pr, '-R', repo, '--add-label', BUILT_LABEL]);
    log(`PR #${pr} updated from main and relabelled ${BUILT_LABEL}: GitHub verifies it again.`);
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = Object.fromEntries(
    rest.reduce((acc, cur, i, arr) => (cur.startsWith('--') ? [...acc, [cur.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']] : acc), []),
  );
  if (!flags.repo) throw new Error('--repo owner/name is required');
  if (command === 'build') {
    if (!flags.issue) throw new Error('--issue <number> is required');
    await build({ repo: flags.repo, issue: Number(flags.issue), model: flags.model, keep: flags.keep === 'true' });
  } else if (command === 'next') {
    const issue = await nextIssue(flags.repo);
    if (!issue) return log(`No open issue labelled ${NEXT_LABEL} in ${flags.repo}.`);
    await build({ repo: flags.repo, issue, model: flags.model, keep: flags.keep === 'true' });
  } else if (command === 'refresh') {
    refreshBuiltPrs(flags.repo);
  } else {
    throw new Error('Usage: node src/local-runner.mjs <build --issue N | next | refresh> --repo owner/name [--model sonnet] [--keep]');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(`[mogra-local] ${err.message}`);
    process.exit(1);
  });
}
