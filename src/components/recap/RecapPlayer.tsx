import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecapModel } from '../../game/recap';
import { ensureFonts } from '../shareCard';
import { H, W, drawRecap, timeline } from './recapScenes';
import { RecapAudio } from './recapAudio';

export interface RecapWatch {
  /** Furthest point reached, in seconds. */
  watchedS: number;
  completed: boolean;
  /** Whether sound was actually playing (autoplay can be refused). */
  sound: boolean;
  loadMs: number;
}

/**
 * Full-screen career recap. Plays once from the click that opened it; at the
 * end it offers Watch again / Close. `ac` must have been created inside that
 * click (Safari), or be null to play silently.
 */
export function RecapPlayer({
  model,
  ac,
  onClose
}: {
  model: RecapModel;
  ac: AudioContext | null;
  onClose: (w: RecapWatch) => void;
}) {
  const tl = useMemo(() => timeline(model), [model]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<RecapAudio | null>(null);
  const clock = useRef({ t: 0, playing: false, last: 0, max: 0, done: false });
  const stats = useRef({ loadMs: 0, sound: false });
  const [phase, setPhase] = useState<'loading' | 'playing' | 'ended'>('loading');
  const [muted, setMuted] = useState(false);

  const play = (from: number) => {
    const ck = clock.current;
    ck.t = from; ck.playing = true; ck.last = performance.now();
    setPhase('playing');
    if (audio.current) {
      audio.current.start(from, tl);
      stats.current.sound = stats.current.sound || audio.current.running;
    }
  };

  const close = () => {
    audio.current?.close();
    onClose({ watchedS: Math.round(clock.current.max * 10) / 10, completed: clock.current.done, sound: stats.current.sound, loadMs: stats.current.loadMs });
  };

  useEffect(() => {
    let alive = true;
    const t0 = performance.now();
    if (ac) audio.current = new RecapAudio(ac);
    const clips = tl.cues.map((q) => q.clip);
    const ready = Promise.all([ensureFonts().catch(() => undefined), audio.current?.load(clips)]);
    const timeout = new Promise((r) => setTimeout(r, 5000));
    Promise.race([ready, timeout]).then(() => {
      if (!alive) return;
      stats.current.loadMs = Math.round(performance.now() - t0);
      play(0);
    });

    const el = canvas.current!;
    const ctx = el.getContext('2d')!;
    const size = () => {
      const k = Math.min(1, (el.clientWidth * (window.devicePixelRatio || 1)) / W) || 0.5;
      el.width = Math.round(W * k); el.height = Math.round(H * k);
      ctx.setTransform(k, 0, 0, k, 0, 0);
    };
    size();
    window.addEventListener('resize', size);

    let raf = 0;
    const frame = (now: number) => {
      const ck = clock.current;
      if (ck.playing) {
        const a = audio.current?.clock();
        ck.t = a ?? ck.t + Math.min(0.1, (now - ck.last) / 1000);
        ck.max = Math.max(ck.max, ck.t);
        if (ck.t >= tl.T) {
          ck.t = tl.T; ck.playing = false; ck.done = true;
          window.setTimeout(() => audio.current?.stop(), 1200);
          setPhase('ended');
        }
      }
      ck.last = now;
      drawRecap(ctx, model, tl, ck.t, true);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', size);
      window.removeEventListener('keydown', onKey);
      // Stop, but do not close: the AudioContext belongs to the click that
      // opened the recap, and React may mount this twice in development.
      audio.current?.stop();
    };
    // Built once per opening; the model cannot change while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="recap-overlay" role="dialog" aria-modal="true" aria-label="Career highlights">
      <div className="recap-frame">
        <canvas ref={canvas} className="recap-canvas" aria-label="Your career highlights clip" />
        {phase === 'loading' && <div className="recap-loading">Loading your highlights…</div>}
        {phase === 'ended' && (
          <div className="recap-end">
            <button className="btn btn-primary" onClick={() => play(0)}>Watch again</button>
            <button className="btn" onClick={close}>Close</button>
          </div>
        )}
      </div>
      <div className="recap-controls">
        {ac ? (
          <button
            className="btn recap-mute"
            aria-pressed={muted}
            onClick={() => {
              const m = !muted;
              setMuted(m);
              if (audio.current) {
                audio.current.music = !m; audio.current.voice = !m;
                if (clock.current.playing) audio.current.start(clock.current.t, tl);
              }
            }}
          >
            {muted ? 'Sound off' : 'Sound on'}
          </button>
        ) : null}
        <button className="btn recap-close" onClick={close} aria-label="Close highlights">Close ✕</button>
      </div>
    </div>
  );
}
