/**
 * TESTING: `?finish=<seed>` plays a whole career automatically and lands on
 * the summary screen, so end-of-career features can be checked without
 * clicking through 15 seasons. Works on localhost, or on the live site in a
 * browser marked with ?dev=1 (which logs nothing). Loaded only on demand.
 *
 * `?finish=champ` keeps picking the best car on offer (title careers);
 * any other value picks offers by seed (all sorts of careers).
 */
import { chooseDecisionOption, chooseOffer, continueStep, createCareer } from './game/careerEngine';
import type { GameState } from './game/types';

export function finishedCareer(seed: string): GameState {
  const greedy = seed.startsWith('champ');
  for (let k = 0; k < 40; k++) {
    let s = createCareer({ name: 'Dev Driver', number: 27, nationality: 'GB', style: 'speed', seed: `${seed}-${k}` } as Parameters<typeof createCareer>[0]);
    let guard = 0;
    while (!s.finished && guard++ < 400) {
      const p = s.pending;
      if (!p) s = continueStep(s);
      else if (p.kind === 'decision') s = chooseDecisionOption(s, p.options[(guard + k) % p.options.length].id);
      else if (p.kind === 'redflag') s = chooseDecisionOption(s, p.decision.options[0].id);
      else if (p.kind === 'offers') {
        const o = greedy ? [...p.offers].sort((a, b) => b.carStars - a.carStars)[0] : p.offers[(guard + k) % p.offers.length];
        s = chooseOffer(s, o.id);
      } else s = continueStep(s);
    }
    if (s.history.some((h) => h.series === 'F1' && !h.reserveYear)) return s;
  }
  throw new Error('no F1 career found for seed ' + seed);
}
