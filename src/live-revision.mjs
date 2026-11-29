#!/usr/bin/env node
/**
 * Confirm which commit a deployed app is running.
 *
 * A host's "deployed" status can lag or never settle, and a healthy health check cannot tell the old
 * release from the new one. Products that expose their running commit in a response header on the
 * health path (`X-App-Revision`, e.g. from RAILWAY_GIT_COMMIT_SHA) let mogra compare it with the merge
 * commit:
 *
 *   node src/live-revision.mjs --url https://app.example.com/up --sha <merge sha> [--attempts 12] [--delay-ms 15000]
 *
 * Prints one line, `<state> <revision>`:
 *   match      the app runs the merge commit
 *   mismatch   the app answers but runs another commit (after every retry)
 *   no-header  the app answers 2xx without an X-App-Revision header (commit cannot be confirmed)
 *   down       no 2xx answer after every retry
 * The revision is printed only when it looks like a commit SHA (it comes from the network).
 */
import { pathToFileURL } from 'node:url';

export const REVISION_HEADER = 'x-app-revision';

/** A header value that looks like a git SHA (7–40 hex characters), lowercased; anything else is null. */
export function cleanRevision(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(v) ? v : null;
}

/** True when two SHAs name the same commit (either may be abbreviated, at least 7 characters). */
export function sameCommit(a, b) {
  const x = cleanRevision(a);
  const y = cleanRevision(b);
  if (!x || !y) return false;
  return x.length <= y.length ? y.startsWith(x) : x.startsWith(y);
}

export async function checkLiveRevision({ url, sha, attempts = 12, delayMs = 15000, fetchImpl = globalThis.fetch, timeoutMs = 30000 }) {
  let last = { state: 'down', revision: null };
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) {
        const raw = res.headers.get(REVISION_HEADER);
        if (raw == null) return { state: 'no-header', revision: null };
        const revision = cleanRevision(raw);
        if (revision && sameCommit(revision, sha)) return { state: 'match', revision };
        // The host may still be switching over to the new release: keep asking.
        last = { state: 'mismatch', revision };
      } else if (last.state !== 'mismatch') {
        last = { state: 'down', revision: null };
      }
    } catch {
      if (last.state !== 'mismatch') last = { state: 'down', revision: null };
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return last;
}

async function main() {
  const args = Object.fromEntries(
    process.argv.slice(2).reduce((acc, cur, i, arr) => (cur.startsWith('--') ? [...acc, [cur.slice(2), arr[i + 1]]] : acc), []),
  );
  if (!args.url || !args.sha) throw new Error('Usage: live-revision.mjs --url <health URL> --sha <commit>');
  const { state, revision } = await checkLiveRevision({
    url: args.url,
    sha: args.sha,
    attempts: Number(args.attempts) || 12,
    delayMs: Number(args['delay-ms']) || 15000,
  });
  console.log(`${state} ${revision ?? '-'}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[mogra] live revision check failed: ${err.message}`);
    console.log('down -');
  });
}
