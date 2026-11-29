#!/usr/bin/env node
/**
 * Approval gate: verified PRs merge on their own, except changes to security-sensitive code
 * (sign-in, sessions, permissions, impersonation, payments, webhooks, secrets, CSP), which wait
 * until someone with write access labels the PR `mogra:approved` after its latest commit.
 *
 *   node src/approval-gate.mjs --repo owner/name --pr 42 [--config-dir dir] [--control-plane dir]
 *
 * Writes `hold=true|false` to $GITHUB_OUTPUT. On hold it labels the PR mogra:needs-approval and
 * comments once per commit with the sensitive files.
 *
 * Products configure it in .mogra.yaml:
 *   gates:
 *     approval_for_sensitive_changes: false   # turn the gate off
 *   approval:
 *     sensitive_paths: ["app/payments/**"]    # replaces the default rules below
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';

export const APPROVED_LABEL = 'mogra:approved';
export const NEEDS_APPROVAL_LABEL = 'mogra:needs-approval';
const WRITE_PERMISSIONS = new Set(['admin', 'maintain', 'write']);

/** Path segments (file or directory names) that mark security-sensitive code, case-insensitive. */
export const DEFAULT_SENSITIVE_KEYWORDS = Object.freeze([
  'authenticat', 'authoriz', 'session', 'password', 'two_factor', 'otp', 'oauth', 'omniauth', 'sudo',
  'impersonat', 'permission', 'role', 'staff', 'admin', 'api_token', 'token',
  'payment', 'billing', 'checkout', 'stripe', 'webhook', 'subscription',
  'credential', 'secret', 'encrypt', 'content_security_policy', 'cors',
]);

/** Exact files that change how the app is secured or deployed. */
export const DEFAULT_SENSITIVE_PATHS = Object.freeze([
  'config/environments/production.rb',
  'config/initializers/filter_parameter_logging.rb',
  'config/credentials.yml.enc',
  'config/credentials/**',
  'Dockerfile',
  'railway.toml',
  'render.yaml',
]);

/** Tests, docs and fixtures describe sensitive code but don't change it. */
const NEVER_SENSITIVE = /^(test|tests|spec|e2e|docs|doc)\/|\.md$/i;

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const pattern = escaped.replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '(?:.*/)?');
  return new RegExp(`^${pattern.replace(/\(\?:\.\*\/\)\?$/, '.*')}$`);
}

/** The rules for a product: its own `approval.sensitive_paths`, or the defaults. */
export function sensitiveRules(config = {}) {
  const custom = config.approval?.sensitive_paths;
  if (Array.isArray(custom)) return { keywords: [], globs: custom.map(String) };
  return { keywords: [...DEFAULT_SENSITIVE_KEYWORDS], globs: [...DEFAULT_SENSITIVE_PATHS] };
}

/** The changed files that need approval under `rules`. */
export function sensitiveFiles(files = [], rules = sensitiveRules()) {
  const patterns = rules.globs.map(globToRegExp);
  return files.filter((file) => {
    const path = String(file).replace(/^\/+/, '');
    if (NEVER_SENSITIVE.test(path)) return false;
    if (patterns.some((re) => re.test(path))) return true;
    // Match keywords at the start of a word in any file or directory name (`roles_controller.rb`,
    // `account_authorization.rb`), so `otp` does not match `footprint`.
    const lower = path.toLowerCase();
    const words = lower.split(/[^a-z0-9]+/).filter(Boolean);
    return rules.keywords.some((k) => (k.includes('_') ? lower.includes(k) : words.some((w) => w.startsWith(k))));
  });
}

/**
 * Decide whether to hold the merge.
 * @param approval { labeledAt, actorPermission, headCommittedAt } for the latest mogra:approved label, or null
 */
export function evaluateApproval({ sensitive = [], enabled = true, approval = null }) {
  if (!enabled || sensitive.length === 0) return { hold: false, reason: enabled ? 'no sensitive changes' : 'gate turned off' };
  if (!approval) return { hold: true, reason: 'not approved' };
  if (!WRITE_PERMISSIONS.has(approval.actorPermission)) return { hold: true, reason: `labelled by someone without write access (${approval.actorPermission ?? 'none'})` };
  if (new Date(approval.labeledAt) < new Date(approval.headCommittedAt)) return { hold: true, reason: 'approved before the latest commit' };
  return { hold: false, reason: 'approved' };
}

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function latestApproval(repo, pr, headCommittedAt) {
  const events = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/issues/${pr}/timeline?per_page=100`])).flat();
  const labeled = events.filter((e) => e.event === 'labeled' && e.label?.name === APPROVED_LABEL);
  const unlabeled = events.filter((e) => e.event === 'unlabeled' && e.label?.name === APPROVED_LABEL);
  const last = labeled.at(-1);
  if (!last) return null;
  if (unlabeled.some((e) => new Date(e.created_at) > new Date(last.created_at))) return null;
  let actorPermission = null;
  try {
    actorPermission = gh(['api', `repos/${repo}/collaborators/${last.actor.login}/permission`, '--jq', '.permission']);
  } catch {
    actorPermission = 'none';
  }
  return { labeledAt: last.created_at, actorPermission, actor: last.actor.login, headCommittedAt };
}

async function main() {
  const args = Object.fromEntries(
    process.argv.slice(2).reduce((acc, cur, i, arr) => (cur.startsWith('--') ? [...acc, [cur.slice(2), arr[i + 1]]] : acc), []),
  );
  const { repo, pr } = args;
  if (!repo || !pr) throw new Error('Usage: approval-gate.mjs --repo owner/name --pr N [--config-dir dir] [--control-plane dir]');
  const config = loadConfig({ controlPlaneDir: args['control-plane'] ?? process.cwd(), spokeDir: args['config-dir'] ?? null });
  const enabled = config.gates?.approval_for_sensitive_changes !== false;
  const view = JSON.parse(gh(['pr', 'view', pr, '-R', repo, '--json', 'files,commits,headRefOid']));
  const files = (view.files ?? []).map((f) => f.path);
  const sensitive = sensitiveFiles(files, sensitiveRules(config));
  const headCommittedAt = view.commits?.at(-1)?.committedDate ?? new Date().toISOString();
  const approval = enabled && sensitive.length ? latestApproval(repo, pr, headCommittedAt) : null;
  const decision = evaluateApproval({ sensitive, enabled, approval });

  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `hold=${decision.hold}\n`);
  console.log(`[mogra] approval gate: ${decision.hold ? 'HOLD' : 'pass'} (${decision.reason}); sensitive files: ${sensitive.length}`);

  if (decision.hold) {
    gh(['label', 'create', NEEDS_APPROVAL_LABEL, '-R', repo, '--color', 'd93f0b', '--description', 'Verified, but touches security-sensitive code: waiting for mogra:approved', '--force']);
    gh(['label', 'create', APPROVED_LABEL, '-R', repo, '--color', '0e8a16', '--force']);
    gh(['pr', 'edit', pr, '-R', repo, '--add-label', NEEDS_APPROVAL_LABEL]);
    const marker = `<!-- mogra:approval:${view.headRefOid} -->`;
    const comments = gh(['api', '--paginate', `repos/${repo}/issues/${pr}/comments`, '--jq', '.[].body']);
    if (!comments.includes(marker)) {
      const list = sensitive.slice(0, 40).map((f) => `- \`${f}\``).join('\n');
      const more = sensitive.length > 40 ? `\n- …and ${sensitive.length - 40} more` : '';
      gh(['pr', 'comment', pr, '-R', repo, '--body',
        `${marker}\nProductionLine (\`mogra\`) verified this PR, but it changes security-sensitive code, so it will not merge on its own (${decision.reason}).\n\n${list}${more}\n\nReview the diff, then add the \`${APPROVED_LABEL}\` label (you need write access). That re-runs verification and merges it. A new commit needs a new approval.`]);
    }
  } else if (sensitive.length) {
    try {
      gh(['pr', 'edit', pr, '-R', repo, '--remove-label', NEEDS_APPROVAL_LABEL]);
    } catch {
      /* not labelled */
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[mogra] approval gate failed: ${err.message}`);
    process.exit(1);
  });
}
