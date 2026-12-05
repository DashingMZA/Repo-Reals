import { TimelinePlan } from './video-renderer';
import { FPS } from './sendcms-preset';

export type BuiltinMusicId = 'ambient-tech' | 'lofi-chill' | 'cyber-synth';
export type MusicTrackId = 'none' | BuiltinMusicId | 'custom';

export interface MusicTrackPreset {
  id: BuiltinMusicId;
  title: string;
  vibe: string;
  bpm: number;
  durationSec: number;
}

export const BUILTIN_MUSIC_TRACKS: MusicTrackPreset[] = [
  {
    id: 'ambient-tech',
    title: 'Clean Tech Pulse',
    vibe: 'Warm pad & soft plucks',
    bpm: 96,
    durationSec: 10.0,
  },
  {
    id: 'lofi-chill',
    title: 'Lo-Fi Focus',
    vibe: 'Mellow keys & soft groove',
    bpm: 80,
    durationSec: 12.0,
  },
  {
    id: 'cyber-synth',
    title: 'Neon Synthwave',
    vibe: 'Driving bass & shimmer',
    bpm: 100,
    durationSec: 9.6,
  },
];

const builtinBufferCache = new Map<BuiltinMusicId, AudioBuffer>();

function createSoftNoiseBuffer(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function schedulePadChord(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freqs: number[],
  startSec: number,
  durSec: number,
  gainLevel: number,
  waveform: OscillatorType = 'triangle',
  cutoffHz = 1100
) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoffHz, startSec);
  filter.Q.setValueAtTime(0.7, startSec);

  const env = ctx.createGain();
  const fade = Math.min(0.28, durSec * 0.25);
  env.gain.setValueAtTime(0.0001, startSec);
  env.gain.linearRampToValueAtTime(gainLevel, startSec + fade);
  env.gain.setValueAtTime(gainLevel, Math.max(startSec + fade, startSec + durSec - fade));
  env.gain.linearRampToValueAtTime(0.0001, startSec + durSec);

  filter.connect(env);
  env.connect(dest);

  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx === 0 ? 'sine' : waveform;
    osc.frequency.setValueAtTime(f, startSec);
    if (idx > 0) {
      osc.detune.setValueAtTime(idx % 2 === 0 ? 4 : -4, startSec);
    }
    osc.connect(filter);
    osc.start(startSec);
    osc.stop(startSec + durSec + 0.02);
  });
}

function schedulePluck(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  freq: number,
  startSec: number,
  durSec: number,
  gainLevel: number,
  type: OscillatorType = 'sine',
  cutoffHz = 2400
) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, startSec);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoffHz, startSec);
  filter.frequency.exponentialRampToValueAtTime(Math.max(320, cutoffHz * 0.25), startSec + durSec);

  env.gain.setValueAtTime(0.0001, startSec);
  env.gain.linearRampToValueAtTime(gainLevel, startSec + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);

  osc.connect(filter);
  filter.connect(env);
  env.connect(dest);

  osc.start(startSec);
  osc.stop(startSec + durSec + 0.02);
}

function scheduleSoftKick(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  startSec: number,
  gainLevel: number
) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(118, startSec);
  osc.frequency.exponentialRampToValueAtTime(46, startSec + 0.11);

  env.gain.setValueAtTime(0.0001, startSec);
  env.gain.linearRampToValueAtTime(gainLevel, startSec + 0.006);
  env.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.16);

  osc.connect(env);
  env.connect(dest);
  osc.start(startSec);
  osc.stop(startSec + 0.18);
}

function scheduleBrushHat(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuf: AudioBuffer,
  startSec: number,
  gainLevel: number,
  centerHz = 5200
) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(centerHz, startSec);
  filter.Q.setValueAtTime(1.4, startSec);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, startSec);
  env.gain.linearRampToValueAtTime(gainLevel, startSec + 0.005);
  env.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.065);

  src.connect(filter);
  filter.connect(env);
  env.connect(dest);
  src.start(startSec);
  src.stop(startSec + 0.075);
}

export async function getBuiltinMusicBuffer(trackId: BuiltinMusicId): Promise<AudioBuffer> {
  const cached = builtinBufferCache.get(trackId);
  if (cached) return cached;

  const preset = BUILTIN_MUSIC_TRACKS.find((t) => t.id === trackId) || BUILTIN_MUSIC_TRACKS[0];
  const sampleRate = 48000;
  const totalSamples = Math.round(preset.durationSec * sampleRate);
  const ctx = new OfflineAudioContext(2, totalSamples, sampleRate);

  const master = ctx.createGain();
  // Master loop trim + tiny edge fade to prevent loop boundary clicks
  master.gain.setValueAtTime(0.001, 0);
  master.gain.linearRampToValueAtTime(0.75, 0.03);
  master.gain.setValueAtTime(0.75, preset.durationSec - 0.03);
  master.gain.linearRampToValueAtTime(0.001, preset.durationSec);
  master.connect(ctx.destination);

  const noiseBuf = createSoftNoiseBuffer(ctx, 0.09);

  if (trackId === 'ambient-tech') {
    const beat = 60 / preset.bpm; // 0.625s
    const bar = beat * 4; // 2.5s
    const chords = [
      [220.0, 261.63, 329.63, 493.88], // Am9
      [174.61, 220.0, 261.63, 392.0], // Fmaj9
      [130.81, 196.0, 246.94, 329.63], // Cmaj7
      [196.0, 246.94, 293.66, 392.0], // G6
    ];
    const arpPattern = [0, 2, 3, 1, 2, 3, 1, 2];

    chords.forEach((chord, barIdx) => {
      const barStart = barIdx * bar;
      schedulePadChord(ctx, master, chord, barStart, bar - 0.04, 0.18, 'triangle', 1050);

      for (let step = 0; step < 8; step++) {
        const t = barStart + step * (beat / 2);
        const note = chord[arpPattern[step] % chord.length] * 2;
        schedulePluck(ctx, master, note, t, 0.34, 0.09, 'sine', 2200);
      }

      for (let b = 0; b < 4; b++) {
        const bt = barStart + b * beat;
        if (b === 0 || b === 2) {
          scheduleSoftKick(ctx, master, bt, 0.24);
        }
        scheduleBrushHat(ctx, master, noiseBuf, bt + beat * 0.5, 0.045, 5800);
      }
    });
  } else if (trackId === 'lofi-chill') {
    const beat = 60 / preset.bpm; // 0.75s
    const bar = beat * 4; // 3.0s
    const chords = [
      [146.83, 220.0, 261.63, 329.63], // Dm9
      [196.0, 246.94, 293.66, 349.23], // G7
      [130.81, 196.0, 246.94, 329.63], // Cmaj9
      [220.0, 261.63, 329.63, 392.0], // Am7
    ];

    chords.forEach((chord, barIdx) => {
      const barStart = barIdx * bar;
      // Rhodes-like warm chord hits on beat 1 and syncopated 2.5
      schedulePadChord(ctx, master, chord, barStart, beat * 2.2, 0.21, 'sine', 950);
      schedulePadChord(ctx, master, chord, barStart + beat * 2.5, beat * 1.4, 0.16, 'sine', 850);

      // Mellow sub-bass root notes
      schedulePluck(ctx, master, chord[0] * 0.5, barStart, beat * 1.8, 0.22, 'sine', 420);
      schedulePluck(ctx, master, chord[0] * 0.5, barStart + beat * 2.5, beat * 1.2, 0.16, 'sine', 380);

      // Gentle lofi drum groove
      scheduleSoftKick(ctx, master, barStart, 0.26);
      scheduleSoftKick(ctx, master, barStart + beat * 2.5, 0.2);
      scheduleBrushHat(ctx, master, noiseBuf, barStart + beat, 0.08, 3600);
      scheduleBrushHat(ctx, master, noiseBuf, barStart + beat * 3, 0.08, 3600);
      for (let eighth = 0; eighth < 8; eighth++) {
        scheduleBrushHat(ctx, master, noiseBuf, barStart + eighth * (beat * 0.5), 0.025, 6200);
      }
    });
  } else {
    // cyber-synth
    const beat = 60 / preset.bpm; // 0.6s
    const bar = beat * 4; // 2.4s
    const chords = [
      [110.0, 220.0, 261.63, 329.63], // Am
      [87.31, 174.61, 220.0, 261.63], // F
      [130.81, 196.0, 261.63, 329.63], // C
      [98.0, 196.0, 246.94, 293.66], // G
    ];

    chords.forEach((chord, barIdx) => {
      const barStart = barIdx * bar;
      schedulePadChord(ctx, master, chord.slice(1), barStart, bar - 0.03, 0.15, 'sawtooth', 980);

      // Driving 8th-note synth bass
      for (let step = 0; step < 8; step++) {
        const t = barStart + step * (beat / 2);
        const bassFreq = step % 4 === 3 ? chord[0] * 2 : chord[0];
        schedulePluck(ctx, master, bassFreq, t, beat * 0.42, 0.18, 'sawtooth', 850);
      }

      // Shimmer top notes
      [0, 1.5, 2.5, 3.25].forEach((beatOffset, i) => {
        const note = chord[(i + 1) % chord.length] * 2;
        schedulePluck(ctx, master, note, barStart + beatOffset * beat, 0.28, 0.075, 'triangle', 2600);
      });

      for (let b = 0; b < 4; b++) {
        scheduleSoftKick(ctx, master, barStart + b * beat, 0.26);
        scheduleBrushHat(ctx, master, noiseBuf, barStart + b * beat + beat * 0.5, 0.055, 6400);
      }
    });
  }

  const rendered = await ctx.startRendering();
  builtinBufferCache.set(trackId, rendered);
  return rendered;
}

/**
 * Schedules background music gain automation: gentle intro fade-in, optional ducking during
 * voiceover windows, and smooth outro fade-out at the end of the timeline.
 */
export function applyMusicDuckingEnvelope(
  gainParam: AudioParam,
  baseVolume: number,
  duckDuringSpeech: boolean,
  timeline: TimelinePlan,
  audioBuffers: Record<number, AudioBuffer>,
  ctxStartSec: number,
  startFrame: number
): void {
  const safeVol = Math.max(0.0001, Math.min(1, baseVolume));
  const duckedVol = Math.max(0.0001, safeVol * 0.62);
  const totalSec = timeline.totalFrames / FPS;
  const elapsedAtStartSec = startFrame / FPS;
  const remainingSec = Math.max(0.05, totalSec - elapsedAtStartSec);

  gainParam.setValueAtTime(0.0001, ctxStartSec);
  gainParam.linearRampToValueAtTime(safeVol, ctxStartSec + Math.min(0.18, remainingSec * 0.25));

  if (duckDuringSpeech) {
    for (const st of timeline.scenes) {
      if (!audioBuffers[st.index]) continue;
      const vStartFrame = st.startFrame + st.voiceOffsetFrames;
      const vEndFrame = vStartFrame + st.speechFrames;
      if (vEndFrame <= startFrame) continue;

      const relStart = Math.max(0, (vStartFrame - startFrame) / FPS);
      const relEnd = Math.max(relStart + 0.05, (vEndFrame - startFrame) / FPS);

      gainParam.setTargetAtTime(duckedVol, ctxStartSec + relStart, 0.08);
      if (relEnd < remainingSec - 0.35) {
        gainParam.setTargetAtTime(safeVol, ctxStartSec + relEnd, 0.14);
      }
    }
  }

  // Smooth fade-out on the last 1.0s of the video
  const fadeOutDur = Math.min(1.0, remainingSec * 0.3);
  const fadeOutAt = ctxStartSec + Math.max(0.05, remainingSec - fadeOutDur);
  gainParam.setValueAtTime(duckDuringSpeech ? duckedVol : safeVol, fadeOutAt);
  gainParam.linearRampToValueAtTime(0.0001, ctxStartSec + remainingSec);
}
