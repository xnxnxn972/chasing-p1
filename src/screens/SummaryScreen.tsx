import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import type { GameState, RedFlagRecord } from '../game/types';
import {
  careerScore,
  careerTitle,
  careerVerdict,
  computeTotals,
  scorePercentile
} from '../game/careerVerdict';
import { formatMoney } from '../game/contractEngine';
import { CareerTable } from '../components/CareerTable';
import { AchievementBadge } from '../components/StepCard';
import { BrandLockup, RuleBar, TAGLINE } from '../components/Brand';
import { canShareImages, prepareShareCard, shareCareerCard, shareDataFor } from '../components/shareCard';
import { trackExtra, trackPromptEligible, trackShare } from '../game/telemetry';
import { player } from '../game/playerStore';
import { ambitionOutcome, nextAmbition } from '../game/unfinishedBusiness';
import { challengeOutcome, promptArm, shouldInviteChallenge } from '../game/challenge';
import { SummaryBoard } from '../components/WeeklyBoard';
import { buildRecap, recapArm, recapEligible } from '../game/recap';
import type { RecapWatch } from '../components/recap/RecapPlayer';
import { createRecapAudioContext } from '../components/recap/recapContext';

// Loaded on the click: only half of players see the button, and fewer press it.
const RecapPlayer = lazy(() => import('../components/recap/RecapPlayer').then((m) => ({ default: m.RecapPlayer })));

export function SummaryScreen({
  state,
  onRestart,
  previousBest = 0,
  careerIndex = 1
}: {
  state: GameState;
  onRestart: () => void;
  /** Best score of the careers played BEFORE this one, this visit. */
  previousBest?: number;
  careerIndex?: number;
}) {
  const [sharing, setSharing] = useState(false);
  /**
   * The finished PNG, drawn while the player is still reading the page.
   * navigator.share() must be called while the click is still "live"; awaiting
   * a ~1s canvas render inside the handler spent that activation and silently
   * turned a third of Android shares into file downloads.
   */
  const prepared = useRef<{ file: File; renderMs: number } | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const canShare = useMemo(() => canShareImages(), []);
  // Counts presses within one career, so a cancel-then-retry is visible.
  const shareAttempts = useRef(0);
  const totals = useMemo(() => computeTotals(state), [state]);
  const score = careerScore(state, totals);
  const title = careerTitle(state, totals);
  const verdict = careerVerdict(state, totals);
  const percentile = scorePercentile(score);
  // What the last career asked of this one, and what this one leaves behind.
  const carried = ambitionOutcome(state, totals);
  const next = nextAmbition(state, totals);
  // A challenge someone sent, and whether this career answered it.
  const challenge = challengeOutcome(state.challengeScore, score);
  // Whether this is the moment worth interrupting someone to share, and, while
  // the prompt test runs, whether this browser is in the half that sees it.
  const eligible = shouldInviteChallenge({ score, careerIndex, previousBest });
  const arm = useMemo(() => promptArm(player().id), []);
  const invite = eligible && arm === 'show';

  // Record that the prompt was actually put in front of this player, so its
  // effect can be measured against unprompted careers in the same build.
  useEffect(() => {
    let live = true;
    prepareShareCard(shareDataFor(state)).then(
      (ready) => {
        if (live) prepared.current = ready;
      },
      () => {
        /* the button falls back to rendering on demand */
      }
    );
    return () => {
      live = false;
    };
    // Drawn once per finished career; the data cannot change after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (eligible) trackPromptEligible(score, arm);
  }, [eligible, score, arm]);

  // THE RECAP TEST: half of browsers get "Watch my career highlights" on a
  // finished career that reached F1. Both halves log recap_arm when the career
  // qualifies, so the halves can be compared. See src/game/recap.ts.
  const recapOk = useMemo(() => recapEligible(state), [state]);
  const recapGroup = useMemo(() => recapArm(player().id), []);
  const recapModel = useMemo(() => (recapOk ? buildRecap(state, careerIndex) : null), [recapOk, state, careerIndex]);
  const [recapOpen, setRecapOpen] = useState(false);
  const recapAc = useRef<AudioContext | null>(null);
  const recapOpens = useRef(0);
  const recapBest = useRef(0);
  useEffect(() => {
    if (recapOk) trackExtra('recap_arm', recapGroup);
  }, [recapOk, recapGroup]);
  const openRecap = () => {
    // Created inside the click, or Safari keeps the sound suspended.
    recapAc.current = createRecapAudioContext();
    recapOpens.current += 1;
    trackExtra('recap_clicked', true);
    trackExtra('recap_opens', recapOpens.current);
    setRecapOpen(true);
  };
  const closeRecap = (w: RecapWatch) => {
    recapBest.current = Math.max(recapBest.current, w.watchedS);
    trackExtra('recap_watch_s', recapBest.current);
    if (w.completed) trackExtra('recap_completed', true);
    trackExtra('recap_sound', w.sound);
    trackExtra('recap_load_ms', w.loadMs);
    setRecapOpen(false);
  };

  const f1Seasons = state.history.filter((h) => h.series === 'F1' && !h.reserveYear);
  const teamPath: string[] = [];
  for (const s of f1Seasons) if (teamPath[teamPath.length - 1] !== s.teamName) teamPath.push(s.teamName);
  const peakOverall = state.history.reduce((max, h) => Math.max(max, h.driverOverallEnd), 0);
  const peakValue = state.history.reduce((max, h) => Math.max(max, h.salary), 0);
  const firstYear = state.history[0]?.year ?? state.year;
  const lastYear = state.history[state.history.length - 1]?.year ?? state.year;

  return (
    <div className="app">
      {recapOpen && recapModel ? (
        <Suspense fallback={<div className="recap-overlay"><div className="recap-loading">Loading your highlights…</div></div>}>
          <RecapPlayer model={recapModel} ac={recapAc.current} onClose={closeRecap} onEvent={trackExtra} />
        </Suspense>
      ) : null}
      <RuleBar left="Chasing P1" right="Career summary" accent />


      <div className="stack">


        <div className="share-card">
          <BrandLockup size="md" />
          <h1 className="summary-title" style={{ fontSize: 'clamp(32px, 6vw, 56px)' }}>
            {title}
          </h1>
          <h2 style={{ fontSize: 24 }}>
            {state.player.name} {state.player.flag} #{state.player.number}
          </h2>
          <div className="summary-sub">
            {firstYear}–{lastYear} · Retired at {state.player.retiredAge ?? state.player.age} · Peak
            OVR {peakOverall}
          </div>
          {totals.titles > 0 ? (
            <div style={{ fontSize: 26, marginTop: 10 }}>
              {'🏆'.repeat(Math.min(totals.titles, 8))}
              <div className="eyebrow" style={{ marginTop: 4 }}>
                {totals.titles}× World Champion
              </div>
            </div>
          ) : null}
          <div className="teams-path">{teamPath.join(' → ') || 'Never reached Formula 1'}</div>
          <div className="big-stats" style={{ marginTop: 18 }}>
            <Stat value={totals.f1Wins} label="Wins" />
            <Stat value={totals.f1Podiums} label="Podiums" />
            <Stat value={totals.f1Poles} label="Poles" />
            <Stat value={peakOverall} label="Peak OVR" />
          </div>
          <div className="score-row">
            <span className="score">{score.toLocaleString()}</span>
            <span className="percentile">{percentile}</span>
          </div>

          <div className="actions" style={{ marginTop: 18 }}>
            <button
              className="btn btn-primary"
              disabled={sharing}
              onClick={async () => {
                setSharing(true);
                setShareNote(null);
                shareAttempts.current += 1;
                const trace = await shareCareerCard(shareDataFor(state), prepared.current ?? undefined);
                trackShare(trace.result);
                // Why a share went the way it did. See ShareTrace for what
                // each field separates; `attempts` catches the player who
                // cancels and immediately tries again, which reads as a
                // failed sheet rather than a changed mind.
                trackExtra('share_path', trace.path);
                trackExtra('share_render_ms', trace.renderMs);
                trackExtra('share_preready', prepared.current !== null);
                trackExtra('share_sheet_ms', trace.sheetMs);
                trackExtra('share_attempts', shareAttempts.current);
                setSharing(false);
                if (trace.result === 'downloaded') setShareNote('Image saved');
                else if (trace.result === 'failed') setShareNote('Could not create the image');
              }}
            >
              {sharing ? 'Preparing…' : canShare ? 'Share career' : 'Save career image'}
            </button>
            <button className="btn" onClick={onRestart}>
              Play again
            </button>
            {shareNote ? <span className="share-note">{shareNote}</span> : null}
          </div>
          {/* Below Share / Play again, not above: above, it pushed both buttons
              off a phone screen in the half that sees it, which would have
              tested the button's position as much as the recap. */}
          {recapModel && recapGroup === 'show' ? (
            <button className="btn recap-btn" onClick={openRecap}>
              <span aria-hidden="true">▶</span> Watch my career highlights
            </button>
          ) : null}
          {/* Below the buttons, not above: with trophies on a phone, the invite
              pushed the share button it was pointing at off the screen. */}
          {invite && (
            <div className="share-invite">
              <span className="label">Your best yet</span>
              <p>
                Career {careerIndex}, and better than anything you have managed today
                {previousBest > 0 ? ` — ${previousBest.toLocaleString()} was your last best.` : '.'}{' '}
                Send it to someone and see if they can beat {score.toLocaleString()}.
              </p>
            </div>
          )}

          {/* THE REASON TO PRESS IT, not a second button.
              "Challenge yourself" and "Play again" started the same career and
              differed only in wording, so one of them had to go. The ambition
              works better as the sentence attached to the action than as a
              panel underneath asking the player to look somewhere else. */}
          {next ? (
            <p className="next-challenge">
              <span className="label">Unfinished business</span>
              But this time, challenge yourself to {next.label.charAt(0).toLowerCase() + next.label.slice(1)}.
            </p>
          ) : (
            <p className="next-challenge">
              <span className="label">Nothing left to prove</span>
              You have done everything this sport can ask of a driver. Start again and see whether
              it was you or the car.
            </p>
          )}

          {/* Directly under the ambition: the other reason to play again is
              somebody else's number, and this is where it is shown. */}
          <SummaryBoard
            name={state.player.name}
            nationality={state.player.nationality}
            score={score}
            titles={totals.titles}
            careerTitle={title}
          />

          {/* The career is over; this is the only thing on the page that points
              forward. It sits directly under the buttons for that reason. */}
          <section className="panel panel-pad">
          <p className="verdict">{verdict}</p>
          </section>

          <Thread log={state.redFlagLog ?? []} />

          <div className="unfinished">
            {challenge && (
              <div className={`ambition-result${challenge.beaten ? ' is-met' : ''}`}>
                <span className="label">
                  {challenge.beaten ? 'Challenge beaten' : 'Challenge not beaten'}
                </span>
                <p>
                  {challenge.beaten
                    ? `You were set ${challenge.target.toLocaleString()} to beat. You finished ${challenge.margin.toLocaleString()} clear of it.`
                    : `You were set ${challenge.target.toLocaleString()} to beat and came up ${challenge.margin.toLocaleString()} short.`}
                </p>
              </div>
            )}
            {/* Only when the ambition was MET. A missed one hands back the same
                ambition, so "Ambition missed — you never won the championship"
                sat directly above "challenge yourself to win the World
                Championship" and said it twice. The teaser carries the failure
                by implication; this panel is the reward for clearing it. */}
            {carried?.met && (
              <div className="ambition-result is-met">
                <span className="label">Ambition met</span>
                <p>{carried.ambition.done}</p>
              </div>
            )}
          </div>
        </div>

        <section className="panel panel-pad">
          <div className="eyebrow" style={{ marginBottom: 10 }}>
            Career totals
          </div>
          <div className="big-stats">
            <Stat value={formatMoney(state.player.careerEarnings)} label="Career earnings" />
            <Stat value={formatMoney(peakValue)} label="Peak salary" />
            <Stat value={teamPath.length} label="F1 teams" />
            <Stat value={totals.juniorTitles} label="Junior titles" />
            <Stat value={state.history.length} label="Seasons raced" />
          </div>
        </section>

        {state.achievements.length > 0 ? (
          <section className="panel panel-pad">
            <div className="eyebrow" style={{ marginBottom: 10 }}>
              Achievements ({state.achievements.length})
            </div>
            <div className="achievements">
              {state.achievements.map((a) => (
                <AchievementBadge key={a.id} achievement={a} />
              ))}
            </div>
          </section>
        ) : null}

        <CareerTable state={state} title="Full timeline" />

        <div className="actions">
          <button className="btn btn-primary" onClick={onRestart}>
            Play again
          </button>
        </div>

        <div className="page-foot">
          <RuleBar left="Chasing P1" right={TAGLINE} accent />
        </div>
      </div>
    </div>
  );
}

/**
 * The thread, drawn once, here, and nowhere else.
 *
 * Red flags set consequences the player is told nothing about at the time —
 * no meter, no hint, no acknowledgement when they choose. That only works
 * if the collection is unmistakable when it finally lands, which is why the
 * second beat names the first choice outright and the line between them
 * says how long it sat there unseen.
 *
 * A career that drew one red flag, or two that never connected, still gets
 * its beats; it just has no line drawn between them, because there was no
 * thread to draw. Nothing is invented to fill the gap.
 */
function Thread({ log }: { log: RedFlagRecord[] }) {
  const beats = log.filter((r) => r.line);
  if (beats.length === 0) return null;

  const closer = beats[beats.length - 1];
  const collected =
    closer.collects !== undefined && log[closer.collects]?.line ? log[closer.collects] : null;
  const gap = collected ? closer.year - collected.year : 0;
  // At one red flag a career there is no earlier beat to name, so the road
  // not taken is the one from this moment rather than from a previous one.
  const fork = collected?.fork ?? closer.fork;

  return (
    <section className="panel panel-pad">
      <div className="thread-label">The thread</div>
      {beats.map((beat, i) => (
        <div key={`${beat.year}-${beat.title}`}>
          {i > 0 && collected && beat === closer ? (
            <div className="thread-link">
              <div className="thread-rail" />
              <div className="thread-gap">
                {gap > 0
                  ? `${gap} ${gap === 1 ? 'year' : 'years'} you heard nothing about it`
                  : 'and it came back the same season'}
              </div>
            </div>
          ) : null}
          <div className="thread-beat">
            <div className="thread-year">{beat.year}</div>
            <div>
              <div className="thread-name">{beat.title}</div>
              <div className="thread-line">{beat.line}</div>
            </div>
          </div>
        </div>
      ))}
      {closer.aftermath ? <p className="thread-aftermath">{closer.aftermath}</p> : null}
      {/* The road not taken, named and never resolved: enough to want another
          career, not enough to flatten the one just finished. */}
      {fork ? <p className="thread-fork">{fork}</p> : null}
    </section>
  );
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="big-stat">
      <b>{typeof value === 'number' ? value.toLocaleString() : value}</b>
      <span>{label}</span>
    </div>
  );
}
