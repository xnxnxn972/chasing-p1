// THE CAREER RECAP A/B TEST — read-out.
//
//   npm run recapab
//
// From 2026-12-16, half of browsers get "Watch my career highlights" under
// Share / Play again on a finished career that reached F1 (see
// src/game/recap.ts). Both halves log meta.recap_arm on every such career, so
// only careers carrying that key are counted, and nothing from before the test
// can leak in.
//
// Needs supabase-expose-meta.sql applied (cp_sessions_admin returns `meta`).
// Reads the admin token from .cp1-token (gitignored; the repo is public).
//
// What it answers, per half:
//   clicked      share of qualifying careers where the button was pressed
//   watched      how far people got, and how many reached the end
//   shared/sent  the share sheet opened / the share completed, per career
//   played on    another career followed in the same sitting
//   careers per browser, and came back on a later day, from first exposure
// Clickers vs non-clickers inside the "show" half is reported too, but it is
// NOT the test: people who click are keener to begin with.

import { readFileSync } from 'node:fs';
import { automationVisitIds, isBotReferrer } from './exclusions.mjs';

const root = new URL('../', import.meta.url);
const src = readFileSync(new URL('src/game/telemetry.ts', root), 'utf8');
const url = src.match(/SUPABASE_URL = '([^']+)'/)[1];
const key = src.match(/SUPABASE_ANON_KEY =\s*'([^']+)'/)[1];
let token;
try {
  token = readFileSync(new URL('.cp1-token', root), 'utf8').replace(/^﻿/, '').trim().replace(/^[<"']+|[>"']+$/g, '');
} catch {
  console.error('No .cp1-token. Fetch it with: select token from public.cp_admin where id = 1;');
  process.exitCode = 1;
}

const START = '2026-12-16';

if (token) {
  const H = { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key };
  let before = null;
  let rows = [];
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
    if (before < START) break;
  }
  if (rows.length && !('meta' in rows[0])) {
    console.error('cp_sessions_admin does not return `meta` yet. Run supabase-expose-meta.sql in the Supabase SQL editor first.');
    process.exit(1);
  }
  rows = rows.filter((r) => r.created_at >= START && r.seed && !isBotReferrer(r.referrer));
  const auto = automationVisitIds(rows);
  rows = rows.filter((r) => !auto.has(r.visit_id));
  const m = (r) => r.meta || {};

  // Next career in the same sitting, for "played on".
  const byVisit = new Map();
  for (const r of rows) (byVisit.get(r.visit_id) || byVisit.set(r.visit_id, []).get(r.visit_id)).push(r);
  for (const xs of byVisit.values()) {
    xs.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    xs.forEach((r, i) => (r.next = xs[i + 1] || null));
  }

  const settled = new Date(Date.now() - 2 * 3600e3).toISOString();
  const q = rows.filter((r) => r.finished && (m(r).recap_arm === 'show' || m(r).recap_arm === 'hide'));
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '-');
  const sent = (r) => ['shared', 'copied', 'link_copied'].includes(r.share_result);

  // A browser's arm, and when it first qualified.
  const firstSeen = new Map();
  for (const r of q) {
    const id = r.player_id;
    if (!id) continue;
    const f = firstSeen.get(id);
    if (!f || r.created_at < f.at) firstSeen.set(id, { at: r.created_at, arm: m(r).recap_arm });
  }
  const dayAfter = new Date(Date.now() - 24 * 3600e3).toISOString();

  const arm = (name) => {
    const xs = q.filter((r) => m(r).recap_arm === name);
    const ids = [...firstSeen].filter(([, f]) => f.arm === name);
    const settledXs = xs.filter((r) => r.created_at < settled);
    const careersAfter = ids.map(([id, f]) => rows.filter((r) => r.player_id === id && r.created_at >= f.at).length);
    const old = ids.filter(([, f]) => f.at < dayAfter);
    const back = old.filter(([id, f]) => rows.some((r) => r.player_id === id && r.created_at.slice(0, 10) > f.at.slice(0, 10)));
    return {
      careers: xs.length,
      browsers: ids.length,
      // Any share: the career card, or (saw-button half) the video.
      shared: pct(xs.filter((r) => r.shared || m(r).recap_share).length, xs.length),
      sent: pct(xs.filter((r) => sent(r) || m(r).recap_share === 'shared').length, xs.length),
      on: pct(settledXs.filter((r) => r.next).length, settledXs.length),
      perBrowser: careersAfter.length ? (careersAfter.reduce((a, b) => a + b, 0) / careersAfter.length).toFixed(2) : '-',
      back: old.length ? `${pct(back.length, old.length)} (of ${old.length})` : '-'
    };
  };
  const show = arm('show');
  const hide = arm('hide');

  console.log(`Career recap A/B test, from ${START} (${q.length} qualifying finished careers)\n`);
  console.log('                  careers  browsers  shared   sent     played on  careers/browser  back next day');
  for (const [label, a] of [['saw button', show], ['no button', hide]]) {
    console.log(`  ${label.padEnd(14)} ${String(a.careers).padStart(8)} ${String(a.browsers).padStart(9)}  ${a.shared.padEnd(8)} ${a.sent.padEnd(8)} ${a.on.padEnd(10)} ${a.perBrowser.padStart(15)}  ${a.back}`);
  }

  const s = q.filter((r) => m(r).recap_arm === 'show');
  const clicked = s.filter((r) => m(r).recap_clicked);
  const watch = clicked.map((r) => Number(m(r).recap_watch_s) || 0).sort((a, b) => a - b);
  const med = watch.length ? watch[Math.floor(watch.length / 2)] : 0;
  console.log(`\nThe button (saw-button half only)`);
  console.log(`  clicked           ${clicked.length} of ${s.length} careers (${pct(clicked.length, s.length)}), by ${new Set(clicked.map((r) => r.player_id)).size} browsers`);
  console.log(`  watched           median ${med}s; reached the end ${pct(clicked.filter((r) => m(r).recap_completed).length, clicked.length)}; opened again ${pct(clicked.filter((r) => (m(r).recap_opens || 0) > 1).length, clicked.length)}`);
  console.log(`  sound playing     ${pct(clicked.filter((r) => m(r).recap_sound).length, clicked.length)}`);
  // From the second build of the day: the clip is recorded while it plays and
  // can be shared as a video from the end screen.
  const vid = clicked.filter((r) => m(r).recap_video === 'mp4' || m(r).recap_video === 'webm');
  const vshare = clicked.filter((r) => m(r).recap_share);
  // From 2026-12-17 (recap_rec): how each recording ended, so a missing video
  // reads as cut short by the viewer, empty, failed, or never finished.
  // Older careers have no recap_rec and are counted as "not traced".
  const rec = (v) => clicked.filter((r) => m(r).recap_rec === v).length;
  const traced = clicked.filter((r) => m(r).recap_rec).length;
  console.log(`  recording ended   done ${rec('done')}, closed at the end before the file was ready ${rec('cut_at_end')}, closed mid-clip ${rec('cut')}, empty ${rec('empty')}, failed ${rec('failed')}, never finished ${rec('started')}  (${clicked.length - traced} not traced)`);
  console.log(`  video recorded    ${pct(vid.length, clicked.length)} (mp4 ${vid.filter((r) => m(r).recap_video === 'mp4').length}, webm ${vid.filter((r) => m(r).recap_video === 'webm').length}, unsupported ${clicked.filter((r) => m(r).recap_video === 'unsupported').length})`);
  console.log(`  video shared      ${vshare.filter((r) => m(r).recap_share === 'shared').length} sent, ${vshare.filter((r) => m(r).recap_share === 'downloaded').length} saved, ${vshare.filter((r) => m(r).recap_share === 'cancelled').length} cancelled  (of ${clicked.length} who watched)`);
  const nc = s.filter((r) => !m(r).recap_clicked);
  console.log(`  clickers shared   ${pct(clicked.filter((r) => r.shared).length, clicked.length)} vs non-clickers ${pct(nc.filter((r) => r.shared).length, nc.length)}  (self-selected, not the test)`);

  const n = Math.min(show.careers, hide.careers);
  console.log(
    n < 300
      ? `\nToo early to call: ${n} qualifying careers in the smaller half. The click rate reads early; share and replay differences need several hundred careers per half, and a 1-point share gap needs thousands.`
      : '\nEnough to read the click rate and large differences. A share gap under ~2 points is still within noise at this size.'
  );
}
