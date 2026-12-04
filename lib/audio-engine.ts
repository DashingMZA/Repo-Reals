import { SfxName } from './video-types';

export interface SfxCue {
  frame: number;
  sound: SfxName;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function decodeWavBase64(
  ctx: BaseAudioContext,
  base64: string
): Promise<AudioBuffer> {
  const bytes = decodeBase64ToBytes(base64);
  const copy = bytes.slice().buffer;
  return await ctx.decodeAudioData(copy);
}

/**
 * Synthesizes clean procedural UI/video SFX matching the repo-to-video skill cues:
 * mallet (scene transition), pop (card reveal), tick (list/code item), ding (highlight), chime (outro CTA).
 */
export function scheduleSfxAtTime(
  ctx: BaseAudioContext,
  destination: AudioNode,
  sound: SfxName,
  whenSec: number,
  gainMultiplier = 1
): void {
  const start = Math.max(0, whenSec);
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.14 * gainMultiplier, start);
  master.connect(destination);

  if (sound === 'mallet') {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(392, start); // G4
    osc.frequency.exponentialRampToValueAtTime(293.66, start + 0.14);
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.55, start + 0.008);
    env.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(start + 0.24);
  } else if (sound === 'pop') {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, start);
    osc.frequency.exponentialRampToValueAtTime(680, start + 0.065);
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.45, start + 0.006);
    env.gain.exponentialRampToValueAtTime(0.001, start + 0.09);
    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(start + 0.1);
  } else if (sound === 'tick') {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1150, start);
    osc.frequency.exponentialRampToValueAtTime(750, start + 0.03);
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.28, start + 0.003);
    env.gain.exponentialRampToValueAtTime(0.001, start + 0.045);
    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(start + 0.055);
  } else if (sound === 'ding') {
    [880, 1318.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(idx === 0 ? 0.35 : 0.18, start + 0.008);
      env.gain.exponentialRampToValueAtTime(0.001, start + 0.38);
      osc.connect(env);
      env.connect(master);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  } else if (sound === 'chime') {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      const t = start + idx * 0.055;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.26, t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(env);
      env.connect(master);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }
}

/**
 * Deduplicates cues closer than 0.4s and attenuates repeated identical sounds,
 * matching SfxTrack behavior in the repo-to-video skill.
 */
export function filterSfxCues(cues: SfxCue[], fps = 30): Array<SfxCue & { gain: number }> {
  const sorted = [...cues].sort((a, b) => a.frame - b.frame);
  const minGapFrames = Math.round(fps * 0.4);
  const result: Array<SfxCue & { gain: number }> = [];
  let lastFrame = -999;
  let lastSound: SfxName | null = null;

  for (const cue of sorted) {
    if (cue.frame - lastFrame < minGapFrames) {
      continue;
    }
    const gain = cue.sound === lastSound ? 0.55 : 1;
    result.push({ ...cue, gain });
    lastFrame = cue.frame;
    lastSound = cue.sound;
  }
  return result;
}
