import type { GameState, SeasonResult } from './types';
import { careerScore, careerTitle, computeTotals, scorePercentile } from './careerVerdict';
import { F1_TEAMS } from '../data/f1Teams';
import { VOICE } from '../data/recapVoice';
import { isDevBrowser } from './telemetry';

/**
 * THE CAREER RECAP A/B TEST (from 2026-12-16).
 *
 * Half of browsers get a "Watch my career highlights" button on the summary
 * of a finished career that reached F1: a ~16 s vertical clip with Terry's
 * commentary, original music and the career's own numbers. The question is
 * whether anyone presses it, and whether watching it changes sharing and
 * replaying. Read it with `npm run recapab`.
 *
 * The split is per BROWSER (stable across careers), salted so it is
 * independent of the challenge-prompt split. Both halves log `recap_arm` on
 * every qualifying career, so the halves can be compared directly.
 *
 * `?recap=show` or `?recap=hide` forces a half for testing: on localhost, or on
 * the live site in a browser marked with ?dev=1 (which logs nothing).
 */
export type RecapArm = 'show' | 'hide';

const RECAP_TEST_SALT = 'recap-ab-1:';

export function recapArm(playerId: string): RecapArm {
  try {
    if (/^(localhost|127\.|\[?::1)/.test(location.hostname) || isDevBrowser()) {
      const forced = new URLSearchParams(location.search).get('recap');
      if (forced === 'show' || forced === 'hide') return forced;
    }
  } catch {
    /* no location outside a browser */
  }
  let h = 0;
  for (const c of RECAP_TEST_SALT + playerId) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
  return h % 2 === 0 ? 'show' : 'hide';
}

/** The recap is built around F1 seasons, so only careers that got there qualify. */
export function recapEligible(state: GameState): boolean {
  return state.history.some((h) => h.series === 'F1' && !h.reserveYear);
}

export interface RecapSeason {
  teamId: string;
  teamName: string;
  colour: string;
  pos: number;
  year: number;
  age: number;
}

export interface RecapModel {
  name: string;
  flag: string;
  num: number;
  careerIndex: number;
  seasons: RecapSeason[];
  titles: number;
  stats: [number, number, number];
  hook: [string, string];
  turn: { year: number; big: string; small: string; from: RecapSeason | null; to: RecapSeason };
  counter: { n: number; label: string };
  title: string;
  score: number;
  pct: string;
  debut: number;
  retired: number;
  lastColour: string;
  /** Clip keys in scene order: hook, turn, peak, verdict, cta. Missing clips are null. */
  clips: [string | null, string | null, string | null, string | null, string | null];
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const clip = (k: string) => (VOICE[k] ? k : null);

function season(h: SeasonResult): RecapSeason {
  const team = (F1_TEAMS as Record<string, { colour: string } | undefined>)[h.teamId];
  return { teamId: h.teamId, teamName: h.teamName, colour: team?.colour ?? '#8892a4', pos: h.championshipPosition, year: h.year, age: h.age };
}

/**
 * The move that mattered: of every change of F1 team, the one whose stint
 * went best (titles first, then average finishing position). A career that
 * never moved gets its F1 debut instead.
 */
function turningPoint(s: RecapSeason[]): RecapModel['turn'] {
  const stints: { from: RecapSeason | null; to: RecapSeason; seasons: RecapSeason[] }[] = [];
  s.forEach((x, i) => {
    if (i === 0 || x.teamId !== s[i - 1].teamId) stints.push({ from: i ? s[i - 1] : null, to: x, seasons: [x] });
    else stints[stints.length - 1].seasons.push(x);
  });
  const value = (st: (typeof stints)[number]) =>
    st.seasons.filter((x) => x.pos === 1).length * 100 + st.seasons.reduce((a, x) => a + (21 - x.pos), 0) / st.seasons.length;
  const moves = stints.filter((st) => st.from);
  if (!moves.length) {
    const d = stints[0];
    return {
      year: d.to.year,
      big: `F1 debut with ${d.to.teamName}.`,
      small: stints.length === 1 && s.length > 1 ? 'And you never left.' : `Age ${d.to.age}.`,
      from: null,
      to: d.to
    };
  }
  const best = moves.reduce((a, b) => (value(b) > value(a) ? b : a));
  const won = best.seasons.filter((x) => x.pos === 1).length;
  return {
    year: best.to.year,
    big: `You left ${best.from!.teamName} for ${best.to.teamName}.`,
    small: won ? `${plural(won, 'title')} followed.` : `Age ${best.to.age}.`,
    from: best.from,
    to: best.to
  };
}

export function buildRecap(state: GameState, careerIndex: number): RecapModel {
  const totals = computeTotals(state);
  const seasons = state.history.filter((h) => h.series === 'F1' && !h.reserveYear).map(season);
  const titles = seasons.filter((x) => x.pos === 1).length;
  const titleTeams = [...new Set(seasons.filter((x) => x.pos === 1).map((x) => x.teamName))];
  const firstTitle = seasons.find((x) => x.pos === 1);
  const podiums = totals.f1Podiums;

  const hook: [string, string] =
    titles >= 2
      ? [`${titles} world titles.`, titleTeams.length === 1 ? `All with ${titleTeams[0]}.` : `With ${titleTeams.length} teams.`]
      : titles === 1
        ? ['World champion.', `With ${firstTitle!.teamName}.`]
        : podiums > 0
          ? ['So close.', `${plural(podiums, 'podium')}. No title.`]
          : ['What a ride.', `${plural(seasons.length, 'season')} in F1.`];

  const turn = turningPoint(seasons);
  const title = careerTitle(state, totals);
  const score = careerScore(state, totals);
  const slug = (id: string) => id.replace(/-/g, '_');

  return {
    name: state.player.name,
    flag: state.player.flag,
    num: state.player.number,
    careerIndex,
    seasons,
    titles,
    stats: [totals.f1Wins, podiums, totals.f1Poles],
    hook,
    turn,
    counter:
      titles > 0
        ? { n: titles, label: titles === 1 ? 'WORLD TITLE' : 'WORLD TITLES' }
        : podiums > 0
          ? { n: podiums, label: podiums === 1 ? 'PODIUM' : 'PODIUMS' }
          : { n: seasons.length, label: 'F1 SEASONS' },
    title,
    score,
    pct: scorePercentile(score),
    debut: seasons[0].age,
    retired: state.player.retiredAge ?? state.player.age,
    lastColour: seasons[seasons.length - 1].colour,
    clips: [
      clip(
        titles >= 2 && titles <= 15
          ? 'hook_titles_' + String(titles).padStart(2, '0')
          : titles >= 1
            ? 'hook_champion'
            : podiums > 0
              ? 'hook_so_close'
              : 'hook_what_a_ride'
      ),
      clip('turn_moved_' + slug(turn.to.teamId)),
      clip(
        titles >= 3
          ? 'peak_title_after_title'
          : titles >= 1
            ? 'peak_champion_' + slug(firstTitle!.teamId)
            : podiums >= 5
              ? 'peak_podiums'
              : 'peak_fighting'
      ),
      clip('verdict_' + title.replace(/^THE /, '').toLowerCase().replace(/[ -]/g, '_')),
      clip(titles > 0 ? 'cta_winner' : 'cta_close')
    ]
  };
}
