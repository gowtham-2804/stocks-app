/**
 * StockPilot AI — soak runner.
 *
 * Runs the full test suite and the UI audit N times in a row (catching flaky
 * tests / state leaks), then bursts the API under concurrency and checks that
 * nothing returns 5xx. Exits non-zero if anything fails.
 *
 *   node scripts/soak.js [runs=30]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from '../server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const RUNS = Math.max(1, Number(process.argv[2]) || 30);

const TEST_FILES = fs
  .readdirSync(path.join(root, 'test'))
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => `test/${f}`);

function run(cmd, args, cwd = root) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, NODE_ENV: 'test' } });
    let out = '';
    let err = '';
    const started = Date.now();
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('close', (code) => resolve({ code, out, err, ms: Date.now() - started }));
  });
}

const summary = { runs: RUNS, testFails: 0, auditFails: 0, testTimes: [], auditTimes: [], burst: null };
let firstFailures = [];

/**
 * Pull the failing TAP blocks (`not ok` + the lines under them) out of a test
 * run, falling back to the tail. This is what ends up in the `::error::`
 * annotation, and annotations are the only CI output readable through the API.
 */
function failureDetail(output) {
  const lines = String(output || '').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*not ok /.test(lines[i])) continue;
    const block = [lines[i].trim()];
    for (let j = i + 1; j < lines.length && j < i + 16; j += 1) {
      const l = lines[j];
      if (/^\s*(not ok|ok|# Subtest|# tests|# pass|# fail)/.test(l)) break;
      if (l.trim()) block.push(l.trim());
    }
    blocks.push(block.join(' | '));
  }
  if (blocks.length) return blocks.join('\n').slice(0, 4000);
  return lines.slice(-25).join('\n');
}

for (let i = 1; i <= RUNS; i += 1) {
  // Force the TAP reporter: Node 22 defaults to TAP but Node 24 defaults to
  // the spec reporter ("ℹ tests 134"), which the parsing below would miss.
  const tests = await run(process.execPath, ['--test', '--test-reporter=tap', ...TEST_FILES]);
  summary.testTimes.push(tests.ms);
  let testsOk = tests.code === 0 && /# fail 0/.test(tests.out);
  const m = tests.out.match(/# tests (\d+)/);
  const count = m ? Number(m[1]) : null;
  if (i === 1) {
    summary.testCount = count;
  } else if (count != null && summary.testCount != null && count !== summary.testCount) {
    // Every pass must run the same number of tests — a smaller count means
    // tests were silently dropped (e.g. an early exit), which would be a
    // false green in CI.
    testsOk = false;
    firstFailures.push(`tests run ${i}: ran ${count} tests, expected ${summary.testCount} (suite dropped tests)`);
  }
  if (!testsOk) {
    summary.testFails += 1;
    if (firstFailures.length < 2) firstFailures.push(`tests run ${i}: exit ${tests.code}\n${failureDetail(tests.out + tests.err)}`);
  }

  const audit = await run(process.execPath, ['scripts/audit.js']);
  summary.auditTimes.push(audit.ms);
  const auditOk = audit.code === 0 && /\d+\/\d+ steps passed · 0 error/.test(audit.out);
  if (!auditOk) {
    summary.auditFails += 1;
    if (firstFailures.length < 4) firstFailures.push(`audit run ${i}: exit ${audit.code}\n${failureDetail(audit.out + audit.err)}`);
  }

  if (i % 5 === 0 || i === 1) {
    console.log(`  run ${String(i).padStart(2)}/${RUNS} — tests ${testsOk ? 'ok' : 'FAIL'} (${(tests.ms / 1000).toFixed(1)}s) · audit ${auditOk ? 'ok' : 'FAIL'} (${(audit.ms / 1000).toFixed(1)}s)`);
  }
}

/* ------------------------------------------------------------------ */
/* API concurrency burst                                               */
/* ------------------------------------------------------------------ */

const ENDPOINTS = [
  ['/api/health', 200],
  ['/api/quote/AAPL?range=1y', 200],
  ['/api/quote/RELIANCE.NS', 200],
  ['/api/quote/BP.L', 200],
  ['/api/quote/BTC-USD', 200],
  ['/api/quotes?symbols=AAPL,MSFT,NVDA,TCS.NS,RELIANCE.NS,BP.L,BTC-USD', 200],
  ['/api/search?q=tata', 200],
  ['/api/news/AAPL', 200],
  ['/api/crypto/markets', 200],
  ['/api/crypto/history/bitcoin?days=30', 200],
  ['/api/reference', 200],
  ['/api/nope', 404],
  ['/api/quote/..%2F..%2Fetc', 400],
  ['/', 200],
  ['/js/app.js', 200],
  ['/css/styles.css', 200],
  ['/sw.js', 200],
  ['/manifest.webmanifest', 200],
];

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

/* Static asset sanity: every href/src in index.html + manifest icons resolve. */
const staticIssues = [];
{
  const html = await (await fetch(base + '/')).text();
  const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((r) => !/^(https?:|data:|#)/.test(r));
  for (const ref of refs) {
    try {
      const res = await fetch(base + ref);
      if (res.status !== 200) staticIssues.push(`${ref} → ${res.status}`);
    } catch (err) {
      staticIssues.push(`${ref} → ${err.message}`);
    }
  }
  const manifest = await (await fetch(base + '/manifest.webmanifest')).json();
  for (const icon of manifest.icons || []) {
    try {
      const res = await fetch(base + icon.src);
      if (res.status !== 200) staticIssues.push(`${icon.src} → ${res.status}`);
    } catch (err) {
      staticIssues.push(`${icon.src} → ${err.message}`);
    }
  }
}

const rssBefore = process.memoryUsage().rss;

const TOTAL = 340;
const CONCURRENCY = 24;
const latencies = [];
let expectedFailures = [];
let serverErrors = [];

async function worker(next) {
  while (true) {
    const index = next();
    if (index >= TOTAL) return;
    const [route, expected] = ENDPOINTS[index % ENDPOINTS.length];
    const started = Date.now();
    try {
      const res = await fetch(base + route);
      latencies.push(Date.now() - started);
      if (res.status !== expected) expectedFailures.push(`${route} → ${res.status} (expected ${expected})`);
      if (res.status >= 500) serverErrors.push(`${route} → ${res.status}`);
      await res.text(); // drain
    } catch (err) {
      expectedFailures.push(`${route} → ${err.message}`);
    }
  }
}

let cursor = 0;
const next = () => cursor++;
const burstStart = Date.now();
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(next)));
const rssAfter = process.memoryUsage().rss;
latencies.sort((a, b) => a - b);
const pct = (p) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))];

summary.burst = {
  total: TOTAL,
  concurrency: CONCURRENCY,
  wallMs: Date.now() - burstStart,
  p50: pct(50),
  p95: pct(95),
  max: latencies[latencies.length - 1],
  expectedFailures: [...new Set(expectedFailures)].slice(0, 5),
  serverErrors: [...new Set(serverErrors)].slice(0, 5),
  rssDeltaMb: Math.round(((rssAfter - rssBefore) / 1024 / 1024) * 10) / 10,
};
summary.staticIssues = staticIssues;

await new Promise((resolve) => server.close(resolve));

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

const avg = (arr) => Math.round(arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length));
const lines = [];
lines.push('================ SOAK REPORT ================');
lines.push(`runs                : ${RUNS}`);
lines.push(`test suite          : ${RUNS - summary.testFails}/${RUNS} clean (avg ${avg(summary.testTimes)} ms, ${summary.testCount ?? '?'} tests)`);
lines.push(`ui audit            : ${RUNS - summary.auditFails}/${RUNS} clean (avg ${avg(summary.auditTimes)} ms)`);
lines.push(`static assets       : ${staticIssues.length ? staticIssues.length + ' broken refs' : 'all index.html refs + manifest icons return 200'}`);
lines.push(`api burst           : ${TOTAL} requests @ ${CONCURRENCY} concurrent — ${summary.burst.expectedFailures.length ? summary.burst.expectedFailures.length + ' unexpected status' : 'all statuses correct'}, ${summary.burst.serverErrors.length} 5xx`);
lines.push(`api latency         : p50 ${summary.burst.p50} ms · p95 ${summary.burst.p95} ms · max ${summary.burst.max} ms (${summary.burst.wallMs} ms wall)`);
lines.push(`server memory       : RSS delta over burst ${summary.burst.rssDeltaMb} MB`);

if (firstFailures.length) {
  lines.push('', 'Failures captured:');
  for (const f of firstFailures) lines.push(`---\n${f}`);
  // `::error::` workflow commands become check-run annotations, the one CI log
  // channel that stays readable through the API when a job fails.
  for (const f of firstFailures) {
    lines.push(`::error::soak failure — ${String(f).replace(/\s+/g, ' ').slice(0, 1500)}`);
  }
}
if (summary.burst.expectedFailures.length) lines.push('\nUnexpected statuses:\n  ' + summary.burst.expectedFailures.join('\n  '));
if (summary.burst.serverErrors.length) lines.push('\n5xx responses:\n  ' + summary.burst.serverErrors.join('\n  '));
if (staticIssues.length) lines.push('\nBroken static refs:\n  ' + staticIssues.join('\n  '));

const ok = summary.testFails === 0 && summary.auditFails === 0 && summary.burst.expectedFailures.length === 0 && summary.burst.serverErrors.length === 0 && staticIssues.length === 0 && summary.burst.rssDeltaMb < 200;
lines.push(ok ? '\nSOAK PASSED ✅' : '\nSOAK FAILED ❌');

const report = `\n${lines.join('\n')}\n`;
process.stdout.write(report);

// Mirror the report into the GitHub Actions step summary so a CI failure is
// readable from the check-run (raw job logs are not always reachable via the API).
if (process.env.GITHUB_STEP_SUMMARY) {
  try {
    const md = [`### Soak (${RUNS}x)`, '', ...lines.map((l) => l ? `- \`${l.replace(/`/g, '\'')}\`` : ''), ''].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  } catch { /* best effort */ }
}

process.exit(ok ? 0 : 1);
