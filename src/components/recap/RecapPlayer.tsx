import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecapModel } from '../../game/recap';
import { ensureFonts, gameUrl, handOff, type ShareTrace } from '../shareCard';
import { H, W, drawRecap, timeline } from './recapScenes';
import { RecapAudio } from './recapAudio';
import { remuxFragmentedMp4 } from './mp4Remux';
import { isDevBrowser } from '../../game/telemetry';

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
 * end it offers Watch again / Share video. `ac` must have been created inside
 * that click (Safari), or be null to play silently.
 *
 * THE VIDEO IS RECORDED WHILE IT PLAYS. The canvas and the audio mix are fed
 * to a MediaRecorder during the first full viewing, so by the time the clip
 * ends the file already exists and Share video can hand it straight to the
 * share sheet (which must happen inside the click). MP4 where the browser can
 * record it (Safari, recent Chrome), WebM otherwise. Muting only turns the
 * speaker down; the recording keeps its sound.
 */
const MIMES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm'
];

function recordMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of MIMES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

export function RecapPlayer({
  model,
  ac,
  onClose,
  onEvent
}: {
  model: RecapModel;
  ac: AudioContext | null;
  onClose: (w: RecapWatch) => void;
  /** Telemetry hook: video recorded, video shared. */
  onEvent?: (key: string, value: unknown) => void;
}) {
  const tl = useMemo(() => timeline(model), [model]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<RecapAudio | null>(null);
  const clock = useRef({ t: 0, playing: false, last: 0, max: 0, done: false });
  const stats = useRef({ loadMs: 0, sound: false });
  const rec = useRef<{ r: MediaRecorder; chunks: Blob[]; mime: string; t0: number } | null>(null);
  const [video, setVideo] = useState<File | null>(null);
  const [phase, setPhase] = useState<'loading' | 'playing' | 'ended'>('loading');
  const [muted, setMuted] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [debug, setDebug] = useState<string | null>(null);

  const stopRecording = (keep: boolean) => {
    const cur = rec.current;
    rec.current = null;
    if (!cur) return;
    // recap_rec traces the recording to its end state, so a missing video can
    // be told apart: cut short by the viewer (closed or replayed before the
    // file was ready), empty, failed, or done.
    if (!keep) onEvent?.('recap_rec', clock.current.done ? 'cut_at_end' : 'cut');
    if (!keep) cur.r.ondataavailable = null;
    if (!keep) cur.r.onstop = null;
    try {
      if (cur.r.state !== 'inactive') cur.r.stop();
    } catch {
      /* already stopped */
    }
  };

  const startRecording = () => {
    if (video || rec.current) return;
    const el = canvas.current;
    const mime = recordMime();
    if (!el || !mime || typeof el.captureStream !== 'function') {
      onEvent?.('recap_video', 'unsupported');
      return;
    }
    try {
      const tracks = [...el.captureStream(30).getVideoTracks(), ...(audio.current?.recordStream?.getAudioTracks() ?? [])];
      const r = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 128_000 });
      const cur = { r, chunks: [] as Blob[], mime, t0: performance.now() };
      r.ondataavailable = (e) => { if (e.data && e.data.size) cur.chunks.push(e.data); };
      r.onstop = async () => {
        const type = mime.split(';')[0];
        let blob = new Blob(cur.chunks, { type });
        if (!blob.size) {
          onEvent?.('recap_rec', 'empty');
          return;
        }
        // Chrome records MP4 as a stream of fragments with no total length up
        // front; WhatsApp and galleries then show only ~3 seconds. Rewrite it
        // as a standard MP4. Safari's file is already standard and comes back
        // unchanged; if anything goes wrong the original is kept.
        let fix = 'none';
        if (type === 'video/mp4') {
          try {
            const fixed = remuxFragmentedMp4(await blob.arrayBuffer());
            if (fixed) { blob = new Blob([fixed], { type }); fix = 'remuxed'; }
          } catch {
            fix = 'failed';
          }
        }
        const ext = type === 'video/mp4' ? 'mp4' : 'webm';
        const safe = model.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'driver';
        setVideo(new File([blob], `chasing-p1-${safe}-highlights.${ext}`, { type }));
        onEvent?.('recap_rec', 'done');
        onEvent?.('recap_video', ext);
        onEvent?.('recap_video_kb', Math.round(blob.size / 1024));
        onEvent?.('recap_video_fix', fix);
        if (isDevBrowser()) {
          // Test readout for ?dev=1 browsers only: what the shared file really is.
          const probe = document.createElement('video');
          probe.preload = 'metadata';
          probe.src = URL.createObjectURL(blob);
          probe.onloadedmetadata = () => {
            setDebug(`${ext.toUpperCase()} · ${isFinite(probe.duration) ? probe.duration.toFixed(1) + ' s' : 'length unknown'} · ${(blob.size / 1048576).toFixed(1)} MB · ${fix}`);
            URL.revokeObjectURL(probe.src);
          };
        }
      };
      // One piece, no timeslice: Safari's MP4 from joined slices plays only
      // the first slice or two in some apps.
      r.start();
      rec.current = cur;
      onEvent?.('recap_rec', 'started');
    } catch {
      onEvent?.('recap_rec', 'failed');
      onEvent?.('recap_video', 'failed');
    }
  };

  const play = (from: number) => {
    stopRecording(false);
    const ck = clock.current;
    ck.t = from; ck.playing = true; ck.last = performance.now();
    setPhase('playing');
    setNote(null);
    if (audio.current) {
      audio.current.start(from, tl);
      stats.current.sound = stats.current.sound || audio.current.running;
    }
    // Only a viewing from the very start becomes the video.
    if (from === 0) startRecording();
  };

  const close = () => {
    stopRecording(false);
    audio.current?.close();
    onClose({ watchedS: Math.round(clock.current.max * 10) / 10, completed: clock.current.done, sound: stats.current.sound, loadMs: stats.current.loadMs });
  };

  const shareVideo = async () => {
    if (!video) return;
    setSharing(true);
    const verdict = model.titles > 0 ? 'Can anyone beat that?' : "Reckon anyone could've done better?";
    const url = gameUrl(model.score).replace('?s=share', '?s=recap_video');
    const trace: ShareTrace = await handOff(video, `${model.title} — ${model.name}`, `My Chasing P1 career: ${model.title}. ${verdict}\n\nPlay Chasing P1: ${url}`);
    onEvent?.('recap_share', trace.result);
    onEvent?.('recap_share_ms', trace.sheetMs);
    setSharing(false);
    if (trace.result === 'downloaded') setNote('Video saved');
    else if (trace.result === 'failed') setNote('Could not share the video');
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

    // Drawn at full 1080x1920 whatever the screen, because this canvas is
    // also what gets recorded; CSS scales it to fit.
    const el = canvas.current!;
    el.width = W; el.height = H;
    const ctx = el.getContext('2d')!;

    let raf = 0;
    const frame = (now: number) => {
      const ck = clock.current;
      if (ck.playing) {
        const a = audio.current?.clock();
        ck.t = a ?? ck.t + Math.min(0.1, (now - ck.last) / 1000);
        ck.max = Math.max(ck.max, ck.t);
        if (ck.t >= tl.T) {
          ck.t = tl.T; ck.playing = false; ck.done = true;
          // Hold the last frame a moment so the video does not end on a cut.
          window.setTimeout(() => stopRecording(true), 700);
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
      window.removeEventListener('keydown', onKey);
      stopRecording(false);
      // Stop, but do not close: the AudioContext belongs to the click that
      // opened the recap, and React may mount this twice in development.
      audio.current?.stop();
    };
    // Built once per opening; the model cannot change while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const preparing = phase === 'ended' && !video && recordMime() !== null;

  return (
    <div className="recap-overlay" role="dialog" aria-modal="true" aria-label="Career highlights">
      <div className="recap-frame">
        <canvas ref={canvas} className="recap-canvas" aria-label="Your career highlights clip" />
        {phase === 'loading' && <div className="recap-loading">Loading your highlights…</div>}
        {phase === 'ended' && (
          <div className="recap-end">
            <button className="btn" onClick={() => play(0)}>Watch again</button>
            {video || preparing ? (
              <button className="btn btn-primary" disabled={!video || sharing} onClick={shareVideo}>
                {!video ? 'Preparing video…' : sharing ? 'Sharing…' : 'Share video'}
              </button>
            ) : null}
            {note ? <span className="share-note">{note}</span> : null}
            {debug ? <span className="share-note">{debug}</span> : null}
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
              audio.current?.setMuted(m);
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
