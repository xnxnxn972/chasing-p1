import type { RecapModel, RecapSeason } from '../../game/recap';
import { VOICE } from '../../data/recapVoice';
import { BODY } from '../shareCard';

/**
 * The career recap, drawn on a 1080x1920 canvas frame by frame from a single
 * clock. Five scenes; each stretches to fit its commentary clip, so the voice
 * always lands on its own picture.
 */
export const W = 1080;
export const H = 1920;
const INK = '#05070a', LIME = '#c8ff00', TEXT = '#f3f6f8', DIM = '#8b95a2', FAINT = '#5b6472', LINE = '#232a33';
const D = '"Barlow Condensed","Arial Narrow",sans-serif';
const B = 'Inter,system-ui,sans-serif';
const M = '"JetBrains Mono",ui-monospace,monospace';

export type SceneKey = 'hook' | 'turn' | 'peak' | 'verdict' | 'cta';
export interface Scene { k: SceneKey; a: number; b: number }
export interface Cue { t: number; clip: string; text: string; len: number }
export interface Timeline { scenes: Scene[]; cues: Cue[]; T: number; edges: { h: number; t: number; p: number; v: number } }

const speech = (k: string | null) => (k && VOICE[k] ? VOICE[k].end - VOICE[k].start : 1.6);

export function timeline(m: RecapModel): Timeline {
  const [hk, tk, pk, vk, ck] = m.clips;
  const h = Math.max(3.2, 1.75 + speech(hk) + 0.35);
  const t = h + Math.max(3.2, 0.3 + speech(tk) + 1.0);
  const p = t + Math.max(3.4, 0.3 + speech(pk) + 0.9);
  const v = p + Math.max(3.0, 0.4 + speech(vk) + 0.7);
  const T = v + Math.max(2.3, 0.3 + speech(ck) + 0.6);
  const at = [1.75, h + 0.3, t + 0.3, p + 0.4, v + 0.3];
  const cues: Cue[] = [];
  m.clips.forEach((k, i) => { if (k) cues.push({ t: at[i], clip: k, text: VOICE[k].line, len: speech(k) }); });
  const e = [0, h, t, p, v, T];
  const keys: SceneKey[] = ['hook', 'turn', 'peak', 'verdict', 'cta'];
  return { scenes: keys.map((k, i) => ({ k, a: e[i], b: e[i + 1] })), cues, T, edges: { h, t, p, v } };
}

const cl = (x: number) => Math.max(0, Math.min(1, x));
const eo = (x: number) => 1 - (1 - cl(x)) ** 3;
const ei = (x: number) => cl(x) ** 2;
const pop = (x: number) => { x = cl(x); const s = 1.7; return 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2; };

export function drawRecap(c: CanvasRenderingContext2D, m: RecapModel, tl: Timeline, t: number, captions: boolean) {
  const font = (px: number, w = 700, fam = D, it = '') => { c.font = `${it} ${w} ${px}px ${fam}`; };
  const txt = (s: string, x: number, y: number, col = TEXT, al: CanvasTextAlign = 'left') => { c.fillStyle = col; c.textAlign = al; c.fillText(s, x, y); };
  const fit = (s: string, max: number, start: number, w = 700, fam = D, it = '') => { let z = start; font(z, w, fam, it); while (z > 24 && c.measureText(s).width > max) { z -= 4; font(z, w, fam, it); } return z; };
  const wrap = (s: string, max: number) => { const out: string[] = []; let line = ''; for (const w of s.split(' ')) { const n = line ? line + ' ' + w : w; if (line && c.measureText(n).width > max) { out.push(line); line = w; } else line = n; } if (line) out.push(line); return out; };
  const rr = (x: number, y: number, w: number, h: number, r: number) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
  const circle = (x: number, y: number, r: number) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); };
  const shade = (hex: string, k: number) => { const n = parseInt(hex.replace('#', ''), 16); const f = (v: number) => Math.round(v * (1 - k)); return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`; };

  const wheel = (x: number, y: number, r: number, a: number, col: string) => {
    c.fillStyle = '#101215'; circle(x, y, r); c.fill();
    c.fillStyle = '#2a2f36'; circle(x, y, r * 0.62); c.fill();
    c.strokeStyle = col; c.lineWidth = 6; circle(x, y, r * 0.62); c.stroke();
    c.strokeStyle = '#6b7482'; c.lineWidth = 5;
    for (let k = 0; k < 5; k++) { const q = a + k * Math.PI * 0.4; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(q) * r * 0.55, y + Math.sin(q) * r * 0.55); c.stroke(); }
    c.fillStyle = col; circle(x, y, r * 0.15); c.fill();
  };
  const car = (x: number, y: number, s: number, col: string, spin = 0) => {
    const dk = shade(col, 0.45), blk = '#0b0d10';
    c.save(); c.translate(x, y); c.scale(s, s);
    c.fillStyle = 'rgba(0,0,0,.5)'; c.beginPath(); c.ellipse(20, 6, 400, 18, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = blk; c.fillRect(-312, -36, 660, 13); c.fillRect(-338, -200, 16, 150);
    c.fillStyle = col; c.fillRect(-365, -214, 100, 22);
    c.fillStyle = dk; c.fillRect(-362, -188, 92, 12);
    c.fillStyle = col; c.beginPath();
    c.moveTo(-312, -36); c.lineTo(-306, -98); c.lineTo(-190, -128); c.lineTo(-72, -150); c.lineTo(-26, -152); c.lineTo(10, -118);
    c.lineTo(120, -100); c.lineTo(300, -74); c.lineTo(374, -52); c.lineTo(374, -40); c.closePath(); c.fill();
    c.fillStyle = dk; c.beginPath(); c.moveTo(-302, -95); c.lineTo(-190, -126); c.lineTo(-72, -148); c.lineTo(-72, -132); c.lineTo(-302, -80); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(-170, -40); c.quadraticCurveTo(-170, -98, -110, -100); c.lineTo(60, -98); c.quadraticCurveTo(92, -70, 82, -42); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = 5; c.beginPath(); c.moveTo(-292, -62); c.lineTo(362, -47); c.stroke();
    font(60, 700, D, 'italic'); txt(String(m.num), -45, -54, '#ffffff', 'center');
    c.fillStyle = '#f3f6f8'; circle(-4, -150, 23); c.fill();
    c.fillStyle = LIME; c.fillRect(-27, -157, 46, 9);
    c.strokeStyle = blk; c.lineWidth = 11; c.beginPath(); c.moveTo(-44, -150); c.quadraticCurveTo(20, -186, 82, -112); c.stroke();
    c.fillStyle = blk; c.fillRect(298, -32, 98, 11); c.fillRect(386, -58, 11, 48);
    c.fillStyle = col; c.fillRect(308, -21, 86, 10);
    wheel(-236, -58, 58, spin, col); wheel(246, -52, 52, spin, col);
    c.restore();
  };
  const streaks = (x: number, y: number, len: number) => {
    c.save(); c.strokeStyle = 'rgba(243,246,248,.5)'; c.lineWidth = 4;
    for (let i = 0; i < 7; i++) { const yy = y - 20 - i * 26, l = len * (0.5 + ((i * 37) % 10) / 20); c.beginPath(); c.moveTo(x - l, yy); c.lineTo(x, yy); c.stroke(); }
    c.restore();
  };
  const label = (s: string) => { font(38, 700, M); txt(s, 90, 300, FAINT); };
  /** The championship trophy, drawn with its base centred on (x, y). */
  const trophy = (x: number, y: number, scale: number, numbered: boolean) => {
    c.save(); c.translate(x, y); c.scale(scale, scale);
    c.fillStyle = LIME; c.strokeStyle = LIME; c.lineWidth = 14;
    c.beginPath(); c.moveTo(-80, -180); c.lineTo(80, -180); c.quadraticCurveTo(80, -60, 0, -50); c.quadraticCurveTo(-80, -60, -80, -180); c.fill();
    c.beginPath(); c.arc(-80, -135, 34, Math.PI * 0.5, Math.PI * 1.5); c.stroke();
    c.beginPath(); c.arc(80, -135, 34, -Math.PI * 0.5, Math.PI * 0.5); c.stroke();
    c.fillRect(-12, -55, 24, 40); c.fillRect(-55, -18, 110, 18);
    if (numbered) { font(54, 700, D, 'italic'); txt('1', 0, -100, INK, 'center'); }
    c.restore();
  };

  // ---- background ----
  c.fillStyle = INK; c.fillRect(0, 0, W, H);
  const g = c.createRadialGradient(W / 2, -200, 0, W / 2, -200, 1100);
  g.addColorStop(0, 'rgba(200,255,0,0.16)'); g.addColorStop(1, 'rgba(200,255,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, W, 1000);
  c.strokeStyle = 'rgba(255,255,255,0.045)'; c.lineWidth = 3;
  for (let i = 0; i < 16; i++) {
    const y = 200 + (i * 211) % (H - 260), span = W + 700;
    const x = ((i * 389 - t * 700 * (1 + (i % 3) * 0.5)) % span + span) % span - 350;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + 220 + (i % 4) * 70, y); c.stroke();
  }

  const first = m.seasons[0];
  const scenes: Record<SceneKey, (lt: number) => void> = {
    hook(lt) {
      if (lt < 2.0) {
        c.save(); c.globalAlpha *= 1 - cl((lt - 1.68) / 0.3);
        for (let i = 0; i < 5; i++) {
          const cx = W / 2 + (i - 2) * 176, y0 = 430;
          rr(cx - 70, y0, 140, 270, 26); c.fillStyle = '#15181d'; c.fill();
          const on = lt >= 0.15 + 0.28 * i && lt < 1.7;
          for (const yy of [y0 + 72, y0 + 196]) {
            c.save(); if (on) { c.shadowColor = '#ff2a2a'; c.shadowBlur = 50; }
            c.fillStyle = on ? '#ff2a2a' : '#2a0d10'; circle(cx, yy, 48); c.fill(); c.restore();
          }
        }
        c.restore();
      }
      const pass = (lt - 1.72) / 0.75;
      if (pass > 0 && pass < 1) { const x = -480 + (W + 960) * pass; streaks(x - 380, 1500, 520); car(x, 1520, 1.0, first.colour, lt * 40); }
      m.hook.forEach((line, i) => {
        const p = (lt - 1.8 - i * 0.42) / 0.3;
        if (p <= 0) return;
        const z = fit(line, W - 150, 220, 700, D, 'italic');
        c.save(); c.globalAlpha *= cl(p); c.translate(W / 2, 900 + i * 230); const s = 1.35 - 0.35 * eo(p); c.scale(s, s);
        font(z, 700, D, 'italic'); txt(line, 0, 0, i ? LIME : TEXT, 'center'); c.restore();
      });
    },
    turn(lt) {
      const tn = m.turn;
      label('TURNING POINT');
      c.save(); c.beginPath(); c.rect(0, 560, 90 + 900 * eo((lt - 0.1) / 0.5), 260); c.clip();
      font(250, 700, D, 'italic'); txt(String(tn.year), 82, 790, LIME); c.restore();
      font(118, 700, D);
      const lines = wrap(tn.big, 900);
      lines.forEach((line, i) => {
        const p = (lt - 0.35 - i * 0.18) / 0.3;
        if (p <= 0) return;
        c.save(); c.globalAlpha *= cl(p); font(118, 700, D); txt(line, 90, 990 + i * 122 + (1 - eo(p)) * 50); c.restore();
      });
      const q = (lt - 1.1) / 0.35;
      if (q > 0) { c.save(); c.globalAlpha *= cl(q); font(50, 500, B); txt(tn.small, 90, 990 + lines.length * 122 + 40, DIM); c.restore(); }
      const gy = 1610;
      c.fillStyle = LINE; c.fillRect(0, gy + 8, W, 4);
      const out = ei((lt - 0.3) / 0.8), inn = eo((lt - 1.1) / 1.0);
      if (tn.from && out < 1) { const x = W / 2 + out * (W + 300); if (out > 0) streaks(x - 300, gy - 10, 300 * out); car(x, gy, 0.72, tn.from.colour, lt * 30 * (0.2 + out)); }
      if (!tn.from || lt > 1.1) car(-400 + (W / 2 + 400) * (tn.from ? inn : eo(lt / 1.0)), gy, 0.72, tn.to.colour, lt * 30 * (1 - inn));
    },
    peak(lt) {
      label('F1 YEARS');
      const n = Math.round(m.counter.n * eo(lt / 2.6));
      font(330, 700, D, 'italic'); txt(String(n), 84, 690, LIME);
      const nw = c.measureText(String(n)).width;
      font(76, 700, D); txt(m.counter.label, 84 + nw + 30, 690);
      const s = m.seasons, k = s.length, gap = k > 20 ? 4 : 10, bw = (900 - (k - 1) * gap) / k, baseY = 1240, maxH = 420;
      s.forEach((x, i) => {
        const p = (lt - 0.2 - i * (2.2 / k)) / 0.35;
        if (p <= 0) return;
        const h = Math.max(24, ((21 - Math.min(x.pos, 20)) / 20) * maxH) * eo(p);
        c.fillStyle = x.pos === 1 ? LIME : x.colour;
        rr(90 + i * (bw + gap), baseY - h, bw, h, Math.min(10, bw / 3)); c.fill();
        // A title season gets the trophy on top, popping in once its bar is up.
        if (x.pos === 1) {
          const tp = pop((p - 1) / 0.9);
          const sc = Math.max(0.1, Math.min(0.3, (bw * 0.95) / 228));
          if (tp > 0) trophy(90 + i * (bw + gap) + bw / 2, baseY - h - 10, sc * tp, false);
        }
      });
      let a = 0;
      while (a < k) {
        let e = a; while (e + 1 < k && s[e + 1].teamId === s[a].teamId) e++;
        if (lt - 0.2 - a * (2.2 / k) > 0) {
          const x0 = 90 + a * (bw + gap), x1 = 90 + e * (bw + gap) + bw;
          c.fillStyle = s[a].colour; c.fillRect(x0, baseY + 20, x1 - x0, 8);
          if (x1 - x0 > 60) { const nm = x1 - x0 > 150 ? s[a].teamName.toUpperCase() : s[a].teamName.slice(0, 3).toUpperCase(); fit(nm, x1 - x0 + 10, 40); txt(nm, (x0 + x1) / 2, baseY + 76, TEXT, 'center'); }
        }
        a = e + 1;
      }
      const pr = cl((lt - 0.2) / 2.4), idx = Math.min(k - 1, Math.floor(pr * k)), cx = 230 + pr * 620;
      if (pr > 0) { if (pr < 1) streaks(cx - 150, 1440, 180); car(cx, 1460, 0.4, s[idx].colour, lt * 45); }
      const q = eo((lt - 0.4) / 2.6);
      ['WINS', 'PODIUMS', 'POLES'].forEach((lab, i) => {
        font(104, 700, D, 'italic'); txt(String(Math.round(m.stats[i] * q)), 90 + i * 310, 1590);
        font(32, 700, M); txt(lab, 90 + i * 310, 1630, DIM);
      });
    },
    verdict(lt) {
      if (m.titles === 0) {
        c.save(); c.strokeStyle = 'rgba(139,149,162,.28)'; c.lineWidth = 3;
        for (let i = 0; i < 90; i++) { const x = (i * 97) % (W + 200) - 100 + ((lt * 260) % 200), y = ((i * 211) + lt * 1400) % (H + 200) - 100; c.beginPath(); c.moveTo(x, y); c.lineTo(x - 16, y + 60); c.stroke(); }
        c.restore();
      } else if (lt > 0.1) {
        const cols = [LIME, '#ffffff', m.lastColour];
        for (let i = 0; i < 70; i++) {
          const y = -60 - ((i * 53) % 700) + (lt - 0.1) * (260 + ((i * 29) % 220));
          if (y < -40 || y > H) continue;
          c.save(); c.translate(((i * 137) % W) + Math.sin(lt * 2 + i) * 40, y); c.rotate(lt * (2 + (i % 3)) + i);
          c.fillStyle = cols[i % 3]; c.fillRect(-8, -13, 16, 26); c.restore();
        }
        trophy(W / 2, 520, 1.1 * pop((lt - 0.05) / 0.45), true);
      }
      font(38, 700, M); txt('CAREER TITLE', W / 2, 600, FAINT, 'center');
      const p = (lt - 0.1) / 0.45;
      if (p > 0) {
        const z = fit(m.title, 940, 250, 700, D, 'italic');
        c.save(); c.globalAlpha *= cl(p * 2); c.translate(W / 2, 830); c.rotate(-0.04); const sc = 1.9 - 0.9 * eo(p); c.scale(sc, sc);
        font(z, 700, D, 'italic'); txt(m.title, 0, 0, LIME, 'center'); c.restore();
      }
      if (lt > 0.5) {
        font(190, 700, D); txt(Math.round(m.score * eo((lt - 0.5) / 1.4)).toLocaleString('en-US'), W / 2, 1130, TEXT, 'center');
        font(34, 700, M); txt('CAREER SCORE', W / 2, 1190, DIM, 'center');
      }
      const q = (lt - 1.5) / 0.4;
      if (q > 0) {
        c.save(); c.globalAlpha *= cl(q);
        fit(m.pct, 940, 54, 600, B); txt(m.pct, W / 2, 1320, LIME, 'center');
        font(44, 500, B); txt(`Debut at ${m.debut}  ·  Retired at ${m.retired}  ·  Career #${m.careerIndex}`, W / 2, 1430, DIM, 'center');
        c.restore();
      }
    },
    cta(lt) {
      (m.titles > 0 ? ['Can anyone', 'beat that?'] : ['Reckon anyone', "could've done better?"]).forEach((line, i) => {
        const p = (lt - 0.1 - i * 0.3) / 0.35;
        if (p <= 0) return;
        c.save(); c.globalAlpha *= cl(p); font(fit(line, 920, 160, 700, D, 'italic'), 700, D, 'italic');
        txt(line, W / 2, 700 + i * 170 + (1 - eo(p)) * 40, i ? LIME : TEXT, 'center'); c.restore();
      });
      const q = (lt - 0.8) / 0.35;
      if (q > 0) {
        const s = pop(q) * (1 + 0.015 * Math.sin(lt * 6));
        c.save(); c.translate(W / 2, 1080); c.scale(s, s);
        rr(-390, -85, 780, 170, 85); c.fillStyle = LIME; c.fill();
        font(76, 700, D); txt('playchasingp1.com', 0, 26, INK, 'center'); c.restore();
        c.save(); c.globalAlpha *= cl(q); font(44, 500, B); txt('Free  ·  No sign-up  ·  A few minutes a career', W / 2, 1250, DIM, 'center'); c.restore();
      }
      if (lt > 0.2) { const d = eo((lt - 0.2) / 1.0); c.fillStyle = LINE; c.fillRect(0, 1588, W, 4); car(-400 + (W / 2 + 430) * d, 1580, 0.85, m.lastColour, lt * 30 * (1 - d)); }
    }
  };

  // ---- scenes, with a little shake on the three big hits ----
  let amp = 0;
  for (const k of [1.72, tl.edges.t, tl.edges.p]) if (t >= k) amp += Math.max(0, 1 - (t - k) / 0.35) * 16;
  c.save(); c.translate(Math.sin(t * 90) * amp, Math.cos(t * 73) * amp);
  tl.scenes.forEach((s, i) => {
    const last = i === tl.scenes.length - 1;
    if (t < s.a || (t > s.b && !last)) return;
    const a = Math.min(i === 0 ? 1 : cl((t - s.a) / 0.3), last ? 1 : cl((s.b - t) / 0.3));
    if (a <= 0) return;
    c.save(); c.globalAlpha = a; scenes[s.k](t - s.a); c.restore();
  });
  c.restore();

  // ---- broadcast name banner ----
  const hp = eo((t - 1.8) / 0.4);
  if (hp > 0) {
    c.save(); c.globalAlpha *= hp; c.translate((1 - hp) * -80, 0);
    const name = m.name.toUpperCase();
    const nz = fit(name, 560, 44);
    const nw = c.measureText(name).width;
    rr(56, 70, 210 + nw + 90, 96, 14); c.fillStyle = 'rgba(13,17,23,.92)'; c.fill();
    c.fillStyle = m.lastColour; c.fillRect(56, 70, 12, 96);
    c.font = `44px ${BODY}`; txt(m.flag, 92, 134, TEXT);
    font(nz); txt(name, 170, 134);
    rr(170 + nw + 20, 92, 90, 52, 10); c.fillStyle = LIME; c.fill();
    font(40, 700, M); txt(String(m.num), 170 + nw + 65, 133, INK, 'center');
    c.restore();
  }
  font(40, 700, D, 'italic');
  const p1w = c.measureText('P1').width;
  txt('P1', W - 64, 134, LIME, 'right'); txt('CHASING ', W - 64 - p1w, 134, DIM, 'right');

  // ---- captions, each word lit as it is spoken ----
  if (captions) {
    const cue = [...tl.cues].reverse().find((q) => t >= q.t);
    if (cue && t <= cue.t + cue.len + 0.5) {
      const a = Math.min(cl((t - cue.t) / 0.15), cl((cue.t + cue.len + 0.5 - t) / 0.25));
      font(50, 700, B);
      const lines = wrap(cue.text, 880), lh = 64, y0 = 1700, nw = cue.text.split(' ').length;
      c.save(); c.globalAlpha *= a;
      rr(70, y0, 940, lines.length * lh + 44, 22); c.fillStyle = 'rgba(5,7,10,.82)'; c.fill();
      const said = Math.floor(cl((t - cue.t) / cue.len) * nw) + 1;
      let wi = 0;
      lines.forEach((ln, li) => {
        let x = W / 2 - c.measureText(ln).width / 2;
        for (const w of ln.split(' ')) { c.fillStyle = wi < said ? TEXT : FAINT; c.textAlign = 'left'; c.fillText(w, x, y0 + 64 + li * lh); x += c.measureText(w + ' ').width; wi++; }
      });
      c.restore();
    }
  }

  // ---- checkered wipes between scenes ----
  for (let i = 1; i < tl.scenes.length; i++) {
    const p = (t - (tl.scenes[i].a - 0.28)) / 0.56;
    if (p <= 0 || p >= 1) continue;
    const sq = 70;
    c.save(); c.translate(-700 + (W + 1400) * p, H / 2); c.transform(1, 0, -0.35, 1, 0, 0);
    for (let r = 0; r < 42; r++) for (let q = 0; q < 8; q++) { c.fillStyle = (r + q) % 2 === 0 ? '#f3f6f8' : '#05070a'; c.fillRect(-280 + q * sq, -H / 2 - 500 + r * sq, sq, sq); }
    c.restore();
  }

  c.fillStyle = LINE; c.fillRect(72, H - 70, W - 144, 8);
  c.fillStyle = LIME; c.fillRect(72, H - 70, (W - 144) * cl(t / tl.T), 8);
}

export type { RecapSeason };
