// THE CHALLENGE PROMPT A/B TEST — read-out.
//
//   npm run promptab
//
// From build 0.1.0+2026-11-26, half of browsers stop seeing the "Your best
// yet… send it to someone" invite. Both halves are logged when a career
// qualifies: prompt_score > 0 marks a qualifying career, and prompt_shown says
// which half it was in (true = saw it). See promptArm() in src/game/challenge.ts.
//
// The question: does the prompt win more shares than the replays it costs?
// For each half it reports, among qualifying FINISHED careers:
//   shared      the share sheet was opened
//   sent        the share completed (shared or link copied)
//   played on   another career followed in the same sitting
//
// Reads the admin token from .cp1-token (gitignored; the repo is public).

import { readFileSync } from 'node:fs';
import { automationVisitIds, isBotReferrer } from './exclusions.mjs';

const TEST_BUILD = '0.1.0+2026-11-26';
const root = new URL('../', import.meta.url);
const src = readFileSync(new URL('src/game/telemetry.ts', root), 'utf8');
const url = src.match(/SUPABASE_URL = '([^']+)'/)[1];
const key = src.match(/SUPABASE_ANON_KEY =\s*'([^']+)'/)[1];
let token;
try {
  token = readFileSync(new URL('.cp1-token', root), 'utf8').trim();
} catch {
  console.error('No .cp1-token. Fetch it with: select token from public.cp_admin where id = 1;');
  process.exitCode = 1;
}

if (token) {
  const H = { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key };
  let before = null;
  let rows = [];
  // Page back only as far as the test needs; PostgREST caps each page at 1000.
  for (;;) {
    const res = await fetch(url + '/rest/v1/rpc/cp_sessions_admin', {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ p_token: token, p_limit: 1000, p_before: before })
    });
    const page = await res.json();
    if (!Array.isArray(page) || !page.length) break;
    rows.push(...page);
    before = page[page.length - 1].created_at;
    if (before < '2026-11-25') break;
  }
  rows = rows.filter((r) => (r.app_version || '') >= TEST_BUILD && r.seed && !isBotReferrer(r.referrer));
  const auto = automationVisitIds(rows);
  rows = rows.filter((r) => !auto.has(r.visit_id));

  // "Played on" needs the next career in the same sitting.
  const byVisit = new Map();
  for (const r of rows) (byVisit.get(r.visit_id) || byVisit.set(r.visit_id, []).get(r.visit_id)).push(r);
  for (const xs of byVisit.values()) {
    xs.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    xs.forEach((r, i) => (r.next = xs[i + 1] || null));
  }

  // A career still being played cannot have been followed yet.
  const settled = new Date(Date.now() - 2 * 3600e3).toISOString();
  const q = rows.filter((r) => r.prompt_score > 0 && r.finished && r.created_at < settled);
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '-');
  const arm = (shown) => {
    const xs = q.filter((r) => !!r.prompt_shown === shown);
    const shared = xs.filter((r) => r.shared).length;
    const sent = xs.filter((r) => r.share_result === 'shared' || r.share_result === 'copied').length;
    const on = xs.filter((r) => r.next).length;
    return { careers: xs.length, browsers: new Set(xs.map((r) => r.player_id)).size, shared, sent, on, pctShared: pct(shared, xs.length), pctSent: pct(sent, xs.length), pctOn: pct(on, xs.length) };
  };
  const show = arm(true);
  const hide = arm(false);
  console.log(`Prompt A/B test, build ${TEST_BUILD} onward (${rows.length} careers in the window)\n`);
  console.log('                 qualifying  browsers   shared      sent        played on');
  for (const [label, a] of [['saw prompt', show], ['no prompt', hide]]) {
    console.log(`  ${label.padEnd(14)} ${String(a.careers).padStart(10)} ${String(a.browsers).padStart(9)}   ${a.pctShared.padEnd(11)} ${a.pctSent.padEnd(11)} ${a.pctOn}`);
  }
  const n = Math.min(show.careers, hide.careers);
  console.log(
    n < 60
      ? `\nToo early to call: ${n} qualifying careers in the smaller half. Aim for ~60 per half before reading a difference.`
      : '\nEnough to read. A gap in "played on" under ~10 points is still within noise at this size.'
  );
}
