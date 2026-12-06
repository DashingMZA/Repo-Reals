import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { FPS } from './sendcms-preset';
import { RepoVideoProject } from './video-types';
import {
  LoadedMedia,
  TimelinePlan,
  TransitionEffectId,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  renderVideoFrame,
} from './video-renderer';
import { scheduleSfxAtTime } from './audio-engine';
import { applyMusicDuckingEnvelope } from './music-engine';
import { VideoThemeId } from './video-themes';
import { CaptionStyleConfig, DEFAULT_CAPTION_STYLE } from './auto-captioner';

export interface ExportProgressInfo {
  currentFrame: number;
  totalFrames: number;
  percent: number;
  stageText: string;
}

export interface WebCodecsExportResult {
  blob: Blob;
  codecLabel: string;
}

const AVC_CANDIDATES = [
  'avc1.4d002a', // Main Profile Level 4.2 (1080x1920@30fps)
  'avc1.64002a', // High Profile Level 4.2
  'avc1.42E02A', // Baseline Level 4.2
  'avc1.42002a',
];

export async function findSupportedVideoConfig(): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    return null;
  }
  for (const codec of AVC_CANDIDATES) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: VIDEO_WIDTH,
        height: VIDEO_HEIGHT,
        bitrate: 8_000_000,
        framerate: FPS,
        avc: { format: 'avc' },
      });
      if (support.supported) {
        return {
          codec,
          width: VIDEO_WIDTH,
          height: VIDEO_HEIGHT,
          bitrate: 8_000_000,
          framerate: FPS,
          avc: { format: 'avc' },
        };
      }
    } catch {
      // try next profile
    }
  }
  return null;
}

async function renderMixedOfflineAudio(
  timeline: TimelinePlan,
  audioBuffers: Record<number, AudioBuffer>,
  pitchSemitones = 0,
  voiceVolume = 1,
  musicBuffer: AudioBuffer | null = null,
  musicVolume = 0.22,
  duckMusic = true,
  sampleRate = 48000
): Promise<AudioBuffer> {
  const durationSec = Math.max(0.5, timeline.totalFrames / FPS);
  const totalSamples = Math.ceil(durationSec * sampleRate);
  const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);

  const masterGain = offlineCtx.createGain();
  masterGain.gain.setValueAtTime(1, 0);
  masterGain.connect(offlineCtx.destination);

  const voiceGain = offlineCtx.createGain();
  voiceGain.gain.setValueAtTime(Math.max(0, Math.min(1.5, voiceVolume)), 0);
  voiceGain.connect(masterGain);

  for (const st of timeline.scenes) {
    const buffer = audioBuffers[st.index];
    if (!buffer) continue;
    const src = offlineCtx.createBufferSource();
    src.buffer = buffer;
    if (pitchSemitones !== 0) {
      src.detune.value = pitchSemitones * 100;
    }
    src.connect(voiceGain);
    src.start((st.startFrame + st.voiceOffsetFrames) / FPS);
  }

  if (musicBuffer && musicVolume > 0.001) {
    const musicSrc = offlineCtx.createBufferSource();
    musicSrc.buffer = musicBuffer;
    musicSrc.loop = true;

    const musicGain = offlineCtx.createGain();
    applyMusicDuckingEnvelope(
      musicGain.gain,
      musicVolume,
      duckMusic,
      timeline,
      audioBuffers,
      0,
      0
    );

    musicSrc.connect(musicGain);
    musicGain.connect(masterGain);
    musicSrc.start(0);
    musicSrc.stop(durationSec + 0.05);
  }

  for (const cue of timeline.sfxCues) {
    scheduleSfxAtTime(offlineCtx, masterGain, cue.sound, cue.frame / FPS, cue.gain);
  }

  return await offlineCtx.startRendering();
}

export async function exportVideoWithWebCodecs(params: {
  project: RepoVideoProject;
  timeline: TimelinePlan;
  audioBuffers: Record<number, AudioBuffer>;
  channelName: string;
  media: LoadedMedia;
  themeId?: VideoThemeId;
  pitchSemitones?: number;
  transitionEffect?: TransitionEffectId;
  captionStyle?: CaptionStyleConfig;
  voiceVolume?: number;
  musicBuffer?: AudioBuffer | null;
  musicVolume?: number;
  duckMusic?: boolean;
  signal: AbortSignal;
  onProgress: (info: ExportProgressInfo) => void;
}): Promise<WebCodecsExportResult> {
  const {
    project,
    timeline,
    audioBuffers,
    channelName,
    media,
    themeId = 'teal',
    pitchSemitones = 0,
    transitionEffect = 'fade',
    captionStyle = DEFAULT_CAPTION_STYLE,
    voiceVolume = 1,
    musicBuffer = null,
    musicVolume = 0.22,
    duckMusic = true,
    signal,
    onProgress,
  } = params;

  const videoConfig = await findSupportedVideoConfig();
  if (!videoConfig) {
    throw new Error('WEBCODECS_UNSUPPORTED');
  }

  const audioSupport = await AudioEncoder.isConfigSupported({
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 192_000,
  }).catch(() => ({ supported: false }));

  if (!audioSupport.supported) {
    throw new Error('WEBCODECS_UNSUPPORTED');
  }

  const totalFrames = Math.max(1, timeline.totalFrames);

  onProgress({
    currentFrame: 0,
    totalFrames,
    percent: 1,
    stageText: 'Mixing studio audio track (48kHz)...',
  });

  const mixedAudio = await renderMixedOfflineAudio(
    timeline,
    audioBuffers,
    pitchSemitones,
    voiceVolume,
    musicBuffer,
    musicVolume,
    duckMusic,
    48000
  );
  if (signal.aborted) {
    throw new DOMException('Render cancelled', 'AbortError');
  }

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width: VIDEO_WIDTH,
      height: VIDEO_HEIGHT,
    },
    audio: {
      codec: 'aac',
      sampleRate: 48000,
      numberOfChannels: 2,
    },
    fastStart: 'in-memory',
  });

  let fatalEncoderError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      fatalEncoderError = err instanceof Error ? err : new Error(String(err));
    },
  });
  videoEncoder.configure(videoConfig);

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => {
      fatalEncoderError = err instanceof Error ? err : new Error(String(err));
    },
  });
  audioEncoder.configure({
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 192_000,
  });

  // Encode mixed stereo PCM into AAC frames deterministically
  const left = mixedAudio.getChannelData(0);
  const right = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : left;
  const totalSamples = mixedAudio.length;
  const CHUNK_SAMPLES = 4096;

  for (let offset = 0; offset < totalSamples; offset += CHUNK_SAMPLES) {
    if (fatalEncoderError) throw fatalEncoderError;
    const count = Math.min(CHUNK_SAMPLES, totalSamples - offset);
    const planar = new Float32Array(count * 2);
    planar.set(left.subarray(offset, offset + count), 0);
    planar.set(right.subarray(offset, offset + count), count);

    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: 48000,
      numberOfFrames: count,
      numberOfChannels: 2,
      timestamp: Math.round((offset / 48000) * 1_000_000),
      data: planar,
    });
    audioEncoder.encode(audioData);
    audioData.close();
  }

  // Render every frame deterministically onto an offscreen 1080x1920 canvas
  const offscreen = document.createElement('canvas');
  offscreen.width = VIDEO_WIDTH;
  offscreen.height = VIDEO_HEIGHT;
  const ctx = offscreen.getContext('2d');
  if (!ctx) {
    videoEncoder.close();
    audioEncoder.close();
    throw new Error('Could not initialize 2D render context.');
  }

  const frameDurationUs = Math.round(1_000_000 / FPS);

  try {
    for (let frame = 0; frame < totalFrames; frame++) {
      if (signal.aborted) {
        throw new DOMException('Render cancelled', 'AbortError');
      }
      if (fatalEncoderError) throw fatalEncoderError;

      renderVideoFrame(
        ctx,
        project,
        timeline,
        frame,
        channelName,
        media,
        themeId,
        pitchSemitones,
        transitionEffect,
        captionStyle
      );

      const videoFrame = new VideoFrame(offscreen, {
        timestamp: Math.round((frame * 1_000_000) / FPS),
        duration: frameDurationUs,
      });
      videoEncoder.encode(videoFrame, { keyFrame: frame % 60 === 0 });
      videoFrame.close();

      while (videoEncoder.encodeQueueSize > 8) {
        if (signal.aborted) {
          throw new DOMException('Render cancelled', 'AbortError');
        }
        await new Promise((r) => setTimeout(r, 8));
      }

      if (frame % 4 === 0 || frame === totalFrames - 1) {
        const percent = Math.min(96, Math.max(1, Math.round(((frame + 1) / totalFrames) * 96)));
        onProgress({
          currentFrame: frame + 1,
          totalFrames,
          percent,
          stageText: `Rendering frame ${frame + 1} of ${totalFrames} (${VIDEO_WIDTH}×${VIDEO_HEIGHT})...`,
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    onProgress({
      currentFrame: totalFrames,
      totalFrames,
      percent: 98,
      stageText: 'Finalizing MP4 container...',
    });

    await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
    if (fatalEncoderError) throw fatalEncoderError;
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close();
    if (audioEncoder.state !== 'closed') audioEncoder.close();
  }

  muxer.finalize();
  const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });

  return {
    blob,
    codecLabel: `WebCodecs MP4 (${videoConfig.codec})`,
  };
}
