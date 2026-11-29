#!/usr/bin/env node
/**
 * Ask a deployed app which settings (environment variables) it is missing, by name only.
 *
 * Contract for products: `GET /up/config` with the header `X-Mogra-Probe: <MOGRA_PROBE_TOKEN>`
 * (compared in constant time) answers 200 with JSON
 *
 *   { "missing": ["RESEND_API_KEY"], "optional_missing": ["STRIPE_PRICE_PRO_YEARLY"] }
 *
 * `missing` lists settings the app needs to work properly; `optional_missing` lists settings whose
 * features stay off until they are set. Without the right token (or when the token is not set on
 * the host) the endpoint answers 404. Values never leave the host: the line sees names only, and the
 * token is shared between the product's GitHub secrets and its host's variables.
 *
 *   MOGRA_PROBE_TOKEN=… node src/config-probe.mjs --url https://app.example.com
 *
 * Writes `summary=<one line>` and `missing=<count>` to $GITHUB_OUTPUT (and prints the summary).
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PROBE_PATH = '/up/config';
export const PROBE_HEADER = 'X-Mogra-Probe';
const NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_NAMES = 50;

/** Only well-formed variable names survive (the response is untrusted network input). */
export function cleanNames(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((n) => typeof n === 'string' && NAME.test(n)))].slice(0, MAX_NAMES);
}

/** The token travels only over HTTPS (or to a local test server). */
export function safeProbeUrl(base) {
  let url;
  try {
    url = new URL(PROBE_PATH, `${String(base).replace(/\/+$/, '')}/`);
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.href : null;
}

export async function probeConfig({ base, token, attempts = 3, delayMs = 10000, fetchImpl = globalThis.fetch, timeoutMs = 20000 }) {
  if (!token) return { state: 'no-token' };
  const url = safeProbeUrl(base);
  if (!url) return { state: 'insecure-url' };
  let state = 'error';
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetchImpl(url, {
        headers: { [PROBE_HEADER]: token, Accept: 'application/json' },
        redirect: 'error', // never forward the token to another host
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) return { state: 'not-set-up' };
      if (res.ok) {
        const body = await res.json().catch(() => null);
        if (body && typeof body === 'object') {
          return { state: 'ok', missing: cleanNames(body.missing), optionalMissing: cleanNames(body.optional_missing) };
        }
        state = 'bad-response';
      }
    } catch {
      state = 'error';
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { state };
}

/** One line for the deploy comment ('' when there is nothing to say). */
export function summarize(result) {
  switch (result.state) {
    case 'ok': {
      const parts = [];
      if (result.missing.length) parts.push(`⚠️ Missing settings: ${result.missing.map((n) => `\`${n}\``).join(', ')}`);
      if (result.optionalMissing.length) parts.push(`Features off until set: ${result.optionalMissing.map((n) => `\`${n}\``).join(', ')}`);
      return parts.length ? parts.join('. ') : 'All settings present.';
    }
    case 'not-set-up':
      return `Settings check: ${PROBE_PATH} answered 404 (not built yet, or MOGRA_PROBE_TOKEN differs between GitHub and the host).`;
    case 'insecure-url':
      return 'Settings check skipped: the app URL is not HTTPS.';
    case 'no-token':
      return '';
    default:
      return `Settings check: ${PROBE_PATH} did not answer.`;
  }
}

async function main() {
  const args = Object.fromEntries(
    process.argv.slice(2).reduce((acc, cur, i, arr) => (cur.startsWith('--') ? [...acc, [cur.slice(2), arr[i + 1]]] : acc), []),
  );
  if (!args.url) throw new Error('Usage: MOGRA_PROBE_TOKEN=… config-probe.mjs --url <app URL>');
  const result = await probeConfig({ base: args.url, token: process.env.MOGRA_PROBE_TOKEN ?? '' });
  const summary = summarize(result);
  const missing = result.state === 'ok' ? result.missing.length : 0;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `summary=${summary}\nmissing=${missing}\n`);
  if (summary) console.log(`[mogra] ${summary}`);
  if (missing) console.log(`::warning::The live app is missing ${missing} setting(s): ${result.missing.join(', ')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[mogra] settings check failed: ${err.message}`);
  });
}
