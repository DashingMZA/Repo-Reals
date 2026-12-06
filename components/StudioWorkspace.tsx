'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  Code2,
  ExternalLink,
  FileText,
  Film,
  GitFork,
  Layers,
  Loader2,
  Mic,
  Music,
  Palette,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Terminal,
  Type,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { FPS, SENDCMS_PROJECT } from '@/lib/sendcms-preset';
import { RepoVideoProject, VoiceName } from '@/lib/video-types';
import {
  LoadedMedia,
  TransitionEffectId,
  VIDEO_HEIGHT,
  VIDEO_TRANSITIONS,
  VIDEO_WIDTH,
  computeTimeline,
  getActiveCaptionChunk,
  getPitchRate,
  renderVideoFrame,
} from '@/lib/video-renderer';
import { VIDEO_THEME_LIST, VideoThemeId } from '@/lib/video-themes';
import {
  CAPTION_COLOR_PRESETS,
  CAPTION_WEIGHT_OPTIONS,
  CaptionFontWeight,
  CaptionStyleConfig,
  DEFAULT_CAPTION_STYLE,
  applyAutoFactCaptionsToProject,
  formatGroundedFactsForScene,
} from '@/lib/auto-captioner';
import { decodeWavBase64, scheduleSfxAtTime } from '@/lib/audio-engine';
import {
  BUILTIN_MUSIC_TRACKS,
  MusicTrackId,
  applyMusicDuckingEnvelope,
  getBuiltinMusicBuffer,
} from '@/lib/music-engine';
import { exportVideoWithWebCodecs } from '@/lib/mp4-exporter';
import { ExportModalState, ExportVideoModal } from './ExportVideoModal';
import { VideoPreviewStage } from './VideoPreviewStage';

type WorkspaceTab = 'preview' | 'script' | 'facts' | 'setup';

const AUTOSAVE_STORAGE_KEY = 'reporeel.studio.autosave.v1';
const AUTOSAVE_INTERVAL_MS = 30_000;

interface StudioAutosavePayload {
  version: 1;
  savedAt: number;
  repoInput: string;
  project: RepoVideoProject;
  channelName: string;
  voiceName: VoiceName;
  pitchSemitones: number;
  themeId: VideoThemeId;
  transitionEffect: TransitionEffectId;
  musicTrackId: MusicTrackId;
  voiceVolume: number;
  musicVolume: number;
  duckMusic: boolean;
  captionStyle: CaptionStyleConfig;
}

const VOICES: Array<{ id: VoiceName; tone: string }> = [
  { id: 'Kore', tone: 'Balanced' },
  { id: 'Puck', tone: 'Upbeat' },
  { id: 'Charon', tone: 'Deep' },
  { id: 'Fenrir', tone: 'Crisp' },
  { id: 'Zephyr', tone: 'Warm' },
];

export function StudioWorkspace() {
  const [project, setProject] = useState<RepoVideoProject>(SENDCMS_PROJECT);
  const [repoInput, setRepoInput] = useState('https://github.com/DashingMZA/sendcms');
  const [isLoadingRepo, setIsLoadingRepo] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('script');
  const [channelName, setChannelName] = useState('SENDCMS REEL');
  const [voiceName, setVoiceName] = useState<VoiceName>('Kore');
  const [pitchSemitones, setPitchSemitones] = useState<number>(0);
  const [themeId, setThemeId] = useState<VideoThemeId>('teal');
  const [transitionEffect, setTransitionEffect] = useState<TransitionEffectId>('fade');
  const [captionStyle, setCaptionStyle] = useState<CaptionStyleConfig>(DEFAULT_CAPTION_STYLE);

  // Background music & volume balance state
  const [musicTrackId, setMusicTrackId] = useState<MusicTrackId>('none');
  const [customMusicMeta, setCustomMusicMeta] = useState<{
    name: string;
    durationSec: number;
  } | null>(null);
  const [isLoadingMusic, setIsLoadingMusic] = useState(false);
  const [isAuditioningMusic, setIsAuditioningMusic] = useState(false);
  const [voiceVolume, setVoiceVolume] = useState<number>(1);
  const [musicVolume, setMusicVolume] = useState<number>(0.22);
  const [duckMusic, setDuckMusic] = useState<boolean>(true);
  const musicBufferRef = useRef<AudioBuffer | null>(null);
  const customMusicBufferRef = useRef<AudioBuffer | null>(null);
  const musicFileInputRef = useRef<HTMLInputElement | null>(null);
  const auditionNodesRef = useRef<{ src: AudioBufferSourceNode; gain: GainNode } | null>(null);
  const voiceGainNodeRef = useRef<GainNode | null>(null);
  const musicGainNodeRef = useRef<GainNode | null>(null);

  // Audio cache per scene index
  const [sceneAudioBase64, setSceneAudioBase64] = useState<Record<number, string>>({});
  const [sceneAudioDurations, setSceneAudioDurations] = useState<Record<number, number>>({});
  const audioBuffersRef = useRef<Record<number, AudioBuffer>>({});
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeNodesRef = useRef<AudioNode[]>([]);

  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [audioProgressLabel, setAudioProgressLabel] = useState('');
  const [ttsError, setTtsError] = useState<string | null>(null);

  // Playback state
  const [currentFrame, setCurrentFrame] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [segmentRange, setSegmentRange] = useState<{
    sceneIndex: number;
    endFrame: number;
  } | null>(null);
  const segmentRangeRef = useRef<{ sceneIndex: number; endFrame: number } | null>(null);
  const [playbackEpoch, setPlaybackEpoch] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  // Export state
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStageLabel, setExportStageLabel] = useState('');
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exportModal, setExportModal] = useState<ExportModalState>({ status: 'closed' });
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportObjectUrlRef = useRef<string | null>(null);
  const [savedOutFiles, setSavedOutFiles] = useState<
    Array<{ name: string; exists: boolean; sizeBytes: number }>
  >([]);

  // Loaded media for Canvas renderer
  const mediaRef = useRef<LoadedMedia>({ ownerImg: null, cardImg: null });
  const [mediaTick, setMediaTick] = useState(0);

  const refreshOutFiles = useCallback(async (topicName: string) => {
    try {
      const res = await fetch(`/api/out/file?topic=${encodeURIComponent(topicName)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.files)) {
        setSavedOutFiles(data.files);
      }
    } catch {
      // ignore non-fatal listing error
    }
  }, []);

  useEffect(() => {
    segmentRangeRef.current = segmentRange;
  }, [segmentRange]);

  // Restore auto-saved studio state once on mount (prevents data loss on accidental refresh)
  const hasRestoredAutosaveRef = useRef(false);
  useEffect(() => {
    if (hasRestoredAutosaveRef.current) return;
    hasRestoredAutosaveRef.current = true;
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(AUTOSAVE_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<StudioAutosavePayload>;
        if (
          parsed.version !== 1 ||
          !parsed.project?.meta?.topicName ||
          !Array.isArray(parsed.project.scenes) ||
          parsed.project.scenes.length === 0
        ) {
          return;
        }
        setProject(parsed.project);
        if (typeof parsed.repoInput === 'string' && parsed.repoInput.trim()) {
          setRepoInput(parsed.repoInput);
        }
        if (typeof parsed.channelName === 'string') setChannelName(parsed.channelName);
        if (parsed.voiceName) setVoiceName(parsed.voiceName);
        if (typeof parsed.pitchSemitones === 'number') setPitchSemitones(parsed.pitchSemitones);
        if (parsed.themeId) setThemeId(parsed.themeId);
        if (parsed.transitionEffect) setTransitionEffect(parsed.transitionEffect);
        if (parsed.musicTrackId && parsed.musicTrackId !== 'custom') {
          setMusicTrackId(parsed.musicTrackId);
        }
        if (typeof parsed.voiceVolume === 'number') setVoiceVolume(parsed.voiceVolume);
        if (typeof parsed.musicVolume === 'number') setMusicVolume(parsed.musicVolume);
        if (typeof parsed.duckMusic === 'boolean') setDuckMusic(parsed.duckMusic);
        if (parsed.captionStyle && typeof parsed.captionStyle.fontSize === 'number') {
          setCaptionStyle({
            fontSize: parsed.captionStyle.fontSize,
            color: parsed.captionStyle.color || 'auto',
            fontWeight: parsed.captionStyle.fontWeight || '800',
          });
        }
      } catch {
        // ignore corrupted localStorage snapshot
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const autosaveSnapshotRef = useRef<StudioAutosavePayload | null>(null);
  useEffect(() => {
    autosaveSnapshotRef.current = {
      version: 1,
      savedAt: Date.now(),
      repoInput,
      project,
      channelName,
      voiceName,
      pitchSemitones,
      themeId,
      transitionEffect,
      musicTrackId: musicTrackId === 'custom' ? 'none' : musicTrackId,
      voiceVolume,
      musicVolume,
      duckMusic,
      captionStyle,
    };
  }, [
    repoInput,
    project,
    channelName,
    voiceName,
    pitchSemitones,
    themeId,
    transitionEffect,
    musicTrackId,
    voiceVolume,
    musicVolume,
    duckMusic,
    captionStyle,
  ]);

  // Persist studio state to localStorage every 30 seconds (and on pagehide)
  useEffect(() => {
    const persistSnapshot = () => {
      const payload = autosaveSnapshotRef.current;
      if (!payload) return;
      try {
        window.localStorage.setItem(
          AUTOSAVE_STORAGE_KEY,
          JSON.stringify({ ...payload, savedAt: Date.now() })
        );
      } catch {
        // ignore storage quota errors
      }
    };

    const intervalId = window.setInterval(persistSnapshot, AUTOSAVE_INTERVAL_MS);
    window.addEventListener('pagehide', persistSnapshot);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('pagehide', persistSnapshot);
    };
  }, []);

  const scenesRef = useRef(project.scenes);
  useEffect(() => {
    scenesRef.current = project.scenes;
  }, [project.scenes]);

  useEffect(() => {
    let cancelled = false;
    const currentScenes = scenesRef.current;
    fetch(`/api/out/file?topic=${encodeURIComponent(project.meta.topicName)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then(async (data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.files)) {
          setSavedOutFiles(data.files);
        }
        const savedCaptionTimings =
          data.captionTimings && typeof data.captionTimings === 'object'
            ? (data.captionTimings as Record<string, Array<{ startSec: number; endSec: number }>>)
            : null;
        if (savedCaptionTimings) {
          setProject((prev) => ({
            ...prev,
            scenes: prev.scenes.map((s) => {
              const timings = savedCaptionTimings[s.id];
              const chunkCount = s.caption.split('|').map((c) => c.trim()).filter(Boolean).length;
              return Array.isArray(timings) && timings.length === chunkCount
                ? { ...s, captionTimings: timings }
                : s;
            }),
          }));
        }

        const cachedIds: string[] = Array.isArray(data.cachedScenes) ? data.cachedScenes : [];
        if (cachedIds.length === 0) return;

        const offlineCtx = new OfflineAudioContext(1, 1, 24000);
        const loadedBase64: Record<number, string> = {};
        const loadedDurations: Record<number, number> = {};
        const loadedBuffers: Record<number, AudioBuffer> = {};

        for (let i = 0; i < currentScenes.length; i++) {
          const s = currentScenes[i];
          if (!cachedIds.includes(s.id)) continue;
          try {
            const wavRes = await fetch(
              `/api/out/file?topic=${encodeURIComponent(project.meta.topicName)}&name=${encodeURIComponent(`audio/${s.id}.wav`)}`
            );
            if (!wavRes.ok) continue;
            const arrBuf = await wavRes.arrayBuffer();
            const bytes = new Uint8Array(arrBuf);
            let bin = '';
            for (let b = 0; b < bytes.length; b++) bin += String.fromCharCode(bytes[b]);
            const b64 = btoa(bin);
            const decoded = await offlineCtx.decodeAudioData(arrBuf.slice(0));
            loadedBase64[i] = b64;
            loadedDurations[i] = decoded.duration;
            loadedBuffers[i] = decoded;
          } catch {
            // ignore corrupted cached wav
          }
        }

        if (!cancelled && Object.keys(loadedBuffers).length > 0) {
          audioBuffersRef.current = { ...audioBuffersRef.current, ...loadedBuffers };
          setSceneAudioBase64((prev) => ({ ...loadedBase64, ...prev }));
          setSceneAudioDurations((prev) => ({ ...loadedDurations, ...prev }));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [project.meta.topicName]);

  useEffect(() => {
    const ownerImg = new Image();
    ownerImg.crossOrigin = 'anonymous';
    ownerImg.onload = () => setMediaTick((t) => t + 1);
    ownerImg.onerror = () => {
      if (!ownerImg.src.includes('/api/repo-image')) {
        ownerImg.src = `/api/repo-image?type=owner&owner=${encodeURIComponent(project.meta.owner)}`;
      }
    };
    ownerImg.src = project.meta.ownerImageUrl;

    const cardImg = new Image();
    cardImg.crossOrigin = 'anonymous';
    cardImg.onload = () => setMediaTick((t) => t + 1);
    cardImg.onerror = () => {
      if (!cardImg.src.includes('/api/repo-image')) {
        cardImg.src = `/api/repo-image?type=card&owner=${encodeURIComponent(project.meta.owner)}&repo=${encodeURIComponent(project.meta.repo)}`;
      }
    };
    cardImg.src = project.meta.cardImageUrl;

    mediaRef.current = { ownerImg, cardImg };
  }, [project.meta.ownerImageUrl, project.meta.cardImageUrl, project.meta.owner, project.meta.repo]);

  const timeline = useMemo(
    () => computeTimeline(project, sceneAudioDurations, pitchSemitones),
    [project, sceneAudioDurations, pitchSemitones]
  );

  const hasAllAudio = useMemo(
    () => project.scenes.every((_, idx) => Boolean(sceneAudioBase64[idx])),
    [project.scenes, sceneAudioBase64]
  );

  const totalWords = useMemo(
    () =>
      project.scenes.reduce(
        (sum, s) => sum + s.narration.trim().split(/\s+/).filter(Boolean).length,
        0
      ),
    [project.scenes]
  );

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
    }
    return audioCtxRef.current;
  }, []);

  const ensureAudioContextReady = useCallback(async () => {
    const ctx = ensureAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    return ctx;
  }, [ensureAudioContext]);

  const stopMusicAudition = useCallback(() => {
    const active = auditionNodesRef.current;
    if (active) {
      try {
        active.src.stop();
        active.src.disconnect();
        active.gain.disconnect();
      } catch {
        // already stopped
      }
      auditionNodesRef.current = null;
    }
    setIsAuditioningMusic(false);
  }, []);

  const resolveMusicBuffer = useCallback(
    async (targetId: MusicTrackId = musicTrackId): Promise<AudioBuffer | null> => {
      if (targetId === 'none') return null;
      if (targetId === 'custom') return customMusicBufferRef.current;
      const buf = await getBuiltinMusicBuffer(targetId);
      musicBufferRef.current = buf;
      return buf;
    },
    [musicTrackId]
  );

  const stopActiveAudio = useCallback(() => {
    stopMusicAudition();
    voiceGainNodeRef.current = null;
    musicGainNodeRef.current = null;
    for (const node of activeNodesRef.current) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // already stopped
      }
    }
    activeNodesRef.current = [];
  }, [stopMusicAudition]);

  useEffect(() => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (voiceGainNodeRef.current) {
      voiceGainNodeRef.current.gain.setTargetAtTime(
        Math.max(0, Math.min(1.5, voiceVolume)),
        ctx.currentTime,
        0.04
      );
    }
    if (musicGainNodeRef.current) {
      const targetMusic = duckMusic ? musicVolume * 0.72 : musicVolume;
      musicGainNodeRef.current.gain.setTargetAtTime(
        Math.max(0.0001, Math.min(1, targetMusic)),
        ctx.currentTime,
        0.05
      );
    }
    if (auditionNodesRef.current) {
      auditionNodesRef.current.gain.gain.setTargetAtTime(
        Math.max(0.0001, Math.min(1, musicVolume)),
        ctx.currentTime,
        0.04
      );
    }
  }, [voiceVolume, musicVolume, duckMusic]);

  const synthesizeScenes = useCallback(
    async (
      indices: number[],
      overrideVoice?: VoiceName,
      force = false
    ): Promise<{
      buffers: Record<number, AudioBuffer>;
      timingsBySceneId: Record<string, Array<{ startSec: number; endSec: number }>>;
    } | null> => {
      const targetVoice = overrideVoice ?? voiceName;
      const ctx = ensureAudioContext();
      setIsGeneratingAudio(true);
      setTtsError(null);

      const newBase64: Record<number, string> = { ...sceneAudioBase64 };
      const newDurations: Record<number, number> = { ...sceneAudioDurations };
      const buffers: Record<number, AudioBuffer> = { ...audioBuffersRef.current };
      const timingsBySceneId: Record<string, Array<{ startSec: number; endSec: number }>> = {};

      try {
        // Use 1 single batch TTS call when synthesizing multiple scenes to save API quota (6x fewer requests)
        if (indices.length > 1 && indices.length === project.scenes.length) {
          setAudioProgressLabel('Synthesizing & aligning 6-scene English voiceover...');
          const res = await fetch('/api/tts/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topicName: project.meta.topicName,
              voiceName: targetVoice,
              force,
              scenes: project.scenes.map((s) => ({
                id: s.id,
                text: s.narration,
                caption: s.caption,
              })),
            }),
          });
          const data = await res.json();
          if (!res.ok || !Array.isArray(data.scenes)) {
            throw new Error(data.error || 'Batch TTS synthesis failed');
          }

          for (let i = 0; i < project.scenes.length; i++) {
            const scene = project.scenes[i];
            const match = data.scenes.find(
              (item: {
                id: string;
                audioBase64: string;
                captionTimings?: Array<{ startSec: number; endSec: number }>;
              }) => item.id === scene.id
            );
            if (!match?.audioBase64) continue;
            const decoded = await decodeWavBase64(ctx, match.audioBase64);
            newBase64[i] = match.audioBase64;
            newDurations[i] = decoded.duration;
            buffers[i] = decoded;
            if (Array.isArray(match.captionTimings)) {
              timingsBySceneId[scene.id] = match.captionTimings;
            }
          }

          if (Object.keys(timingsBySceneId).length > 0) {
            setProject((prev) => ({
              ...prev,
              scenes: prev.scenes.map((s) =>
                timingsBySceneId[s.id] ? { ...s, captionTimings: timingsBySceneId[s.id] } : s
              ),
            }));
          }

          audioBuffersRef.current = buffers;
          setSceneAudioBase64(newBase64);
          setSceneAudioDurations(newDurations);
          await refreshOutFiles(project.meta.topicName);
          return { buffers, timingsBySceneId };
        }

        for (let step = 0; step < indices.length; step++) {
          const idx = indices[step];
          const scene = project.scenes[idx];
          if (!scene) continue;
          setAudioProgressLabel(`Synthesizing & aligning scene ${step + 1} of ${indices.length} (${scene.label})...`);

          const res = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: scene.narration,
              caption: scene.caption,
              voiceName: targetVoice,
              topicName: project.meta.topicName,
              sceneId: scene.id,
              force,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.audioBase64) {
            throw new Error(data.error || `Failed to synthesize scene ${idx + 1}`);
          }

          const decoded = await decodeWavBase64(ctx, data.audioBase64);
          newBase64[idx] = data.audioBase64;
          newDurations[idx] = decoded.duration;
          buffers[idx] = decoded;
          if (Array.isArray(data.captionTimings)) {
            timingsBySceneId[scene.id] = data.captionTimings;
          }
        }

        if (Object.keys(timingsBySceneId).length > 0) {
          setProject((prev) => ({
            ...prev,
            scenes: prev.scenes.map((s) =>
              timingsBySceneId[s.id] ? { ...s, captionTimings: timingsBySceneId[s.id] } : s
            ),
          }));
        }

        audioBuffersRef.current = buffers;
        setSceneAudioBase64(newBase64);
        setSceneAudioDurations(newDurations);

        const allReady = project.scenes.every((_, i) => Boolean(newBase64[i]));
        if (allReady) {
          setAudioProgressLabel(`Saving voice.mp3 to out/repo-research/${project.meta.topicName}/...`);
          const saveRes = await fetch('/api/out/save-voice', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topicName: project.meta.topicName,
              scenes: project.scenes.map((s, i) => ({
                id: s.id,
                audioBase64: newBase64[i],
              })),
            }),
          });
          if (saveRes.ok) {
            await refreshOutFiles(project.meta.topicName);
          }
        }

        return { buffers, timingsBySceneId };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Voice synthesis failed';
        setTtsError(msg);
        return null;
      } finally {
        setIsGeneratingAudio(false);
        setAudioProgressLabel('');
      }
    },
    [
      ensureAudioContext,
      project.meta.topicName,
      project.scenes,
      refreshOutFiles,
      sceneAudioBase64,
      sceneAudioDurations,
      voiceName,
    ]
  );

  // Schedule audio + drive animation frames synced directly to AudioContext clock
  const playStartTimeRef = useRef<number>(0);
  const playStartFrameRef = useRef<number>(0);
  const playAudioCtxAnchorRef = useRef<{ audioStartSec: number; startFrame: number } | null>(null);
  const totalFramesRef = useRef<number>(timeline.totalFrames);
  useEffect(() => {
    totalFramesRef.current = timeline.totalFrames;
  }, [timeline.totalFrames]);

  const schedulePlaybackFromFrame = useCallback(
    async (startFrame: number, activeTimeline = timeline, stopAtFrame?: number) => {
      stopActiveAudio();
      if (isMuted) {
        playAudioCtxAnchorRef.current = null;
        return;
      }

      const activeMusicBuf = await resolveMusicBuffer().catch(() => null);
      const ctx = await ensureAudioContextReady();
      const now = ctx.currentTime + 0.05;
      playAudioCtxAnchorRef.current = { audioStartSec: now, startFrame };

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(1, now);
      masterGain.connect(ctx.destination);
      activeNodesRef.current.push(masterGain);

      const voiceGain = ctx.createGain();
      voiceGain.gain.setValueAtTime(Math.max(0, Math.min(1.5, voiceVolume)), now);
      voiceGain.connect(masterGain);
      voiceGainNodeRef.current = voiceGain;
      activeNodesRef.current.push(voiceGain);

      const pitchRate = getPitchRate(pitchSemitones);
      const maxFrame = typeof stopAtFrame === 'number' ? stopAtFrame : activeTimeline.totalFrames - 1;

      // Schedule each scene's voice right after its transition-in completes (voiceOffsetFrames)
      for (const st of activeTimeline.scenes) {
        const buffer = audioBuffersRef.current[st.index];
        if (!buffer) continue;
        const voiceStartFrame = st.startFrame + st.voiceOffsetFrames;
        const voiceEndFrame = voiceStartFrame + st.speechFrames;
        if (voiceEndFrame <= startFrame || voiceStartFrame > maxFrame) continue;

        const offsetSec = Math.max(0, (startFrame - voiceStartFrame) / FPS) * pitchRate;
        const delaySec = Math.max(0, (voiceStartFrame - startFrame) / FPS);
        if (offsetSec < buffer.duration) {
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          if (pitchSemitones !== 0) {
            src.detune.value = pitchSemitones * 100;
          }
          src.connect(voiceGain);
          src.start(now + delaySec, offsetSec);
          if (typeof stopAtFrame === 'number') {
            const boundStopSec = Math.max(0.05, (maxFrame - startFrame) / FPS + 0.05);
            src.stop(now + boundStopSec);
          }
          activeNodesRef.current.push(src);
        }
      }

      // Schedule looped background music with optional speech ducking
      if (activeMusicBuf && musicVolume > 0.001) {
        const musicSrc = ctx.createBufferSource();
        musicSrc.buffer = activeMusicBuf;
        musicSrc.loop = true;

        const musicGain = ctx.createGain();
        applyMusicDuckingEnvelope(
          musicGain.gain,
          musicVolume,
          duckMusic,
          activeTimeline,
          audioBuffersRef.current,
          now,
          startFrame
        );

        musicSrc.connect(musicGain);
        musicGain.connect(masterGain);
        const musicOffsetSec = (startFrame / FPS) % Math.max(0.1, activeMusicBuf.duration);
        musicSrc.start(now, musicOffsetSec);
        if (typeof stopAtFrame === 'number') {
          const boundStopSec = Math.max(0.08, (maxFrame - startFrame) / FPS);
          musicGain.gain.setTargetAtTime(0.0001, now + Math.max(0, boundStopSec - 0.2), 0.06);
          musicSrc.stop(now + boundStopSec + 0.04);
        }
        musicGainNodeRef.current = musicGain;
        activeNodesRef.current.push(musicSrc, musicGain);
      }

      // Schedule SFX cues
      for (const cue of activeTimeline.sfxCues) {
        if (cue.frame < startFrame || cue.frame > maxFrame) continue;
        const delaySec = (cue.frame - startFrame) / FPS;
        scheduleSfxAtTime(ctx, masterGain, cue.sound, now + delaySec, cue.gain);
      }
    },
    [
      duckMusic,
      ensureAudioContextReady,
      isMuted,
      musicVolume,
      pitchSemitones,
      resolveMusicBuffer,
      stopActiveAudio,
      timeline,
      voiceVolume,
    ]
  );

  useEffect(() => {
    if (!isPlaying) return;
    playStartTimeRef.current = performance.now();
    playStartFrameRef.current = currentFrame;

    let rafId = 0;
    const tick = (nowMs: number) => {
      const anchor = playAudioCtxAnchorRef.current;
      const ctx = audioCtxRef.current;
      const totalFrames = totalFramesRef.current;
      const activeSeg = segmentRangeRef.current;
      const stopAtFrame = activeSeg
        ? Math.min(totalFrames - 1, activeSeg.endFrame)
        : totalFrames - 1;

      let nextFrame: number;
      if (anchor && ctx && ctx.state === 'running') {
        const elapsedSec = Math.max(0, ctx.currentTime - anchor.audioStartSec);
        nextFrame = Math.floor(anchor.startFrame + elapsedSec * FPS);
      } else {
        const elapsedSec = (nowMs - playStartTimeRef.current) / 1000;
        nextFrame = Math.floor(playStartFrameRef.current + elapsedSec * FPS);
      }

      if (nextFrame >= stopAtFrame) {
        setCurrentFrame(stopAtFrame);
        setIsPlaying(false);
        setSegmentRange(null);
        segmentRangeRef.current = null;
        playAudioCtxAnchorRef.current = null;
        stopActiveAudio();
        return;
      }

      setCurrentFrame(nextFrame);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackEpoch, stopActiveAudio]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTogglePlay = async () => {
    if (isPlaying) {
      setIsPlaying(false);
      setSegmentRange(null);
      segmentRangeRef.current = null;
      playAudioCtxAnchorRef.current = null;
      stopActiveAudio();
      return;
    }

    setSegmentRange(null);
    segmentRangeRef.current = null;
    const startFrom = currentFrame >= timeline.totalFrames - 2 ? 0 : currentFrame;
    if (startFrom !== currentFrame) {
      setCurrentFrame(startFrom);
    }

    const missing = project.scenes
      .map((_, i) => i)
      .filter((i) => !audioBuffersRef.current[i]);

    let updatedTimeline = timeline;
    if (missing.length > 0 && !ttsError) {
      const synthResult = await synthesizeScenes(missing);
      if (synthResult) {
        const durMap: Record<number, number> = { ...sceneAudioDurations };
        for (const [k, buf] of Object.entries(synthResult.buffers)) {
          durMap[Number(k)] = buf.duration;
        }
        updatedTimeline = computeTimeline(project, durMap, pitchSemitones);
      }
    }

    await schedulePlaybackFromFrame(startFrom, updatedTimeline);
    setPlaybackEpoch((e) => e + 1);
    setIsPlaying(true);
  };

  const handlePlaySegment = async (sceneIndex: number) => {
    if (isPlaying && segmentRangeRef.current?.sceneIndex === sceneIndex) {
      setIsPlaying(false);
      setSegmentRange(null);
      segmentRangeRef.current = null;
      playAudioCtxAnchorRef.current = null;
      stopActiveAudio();
      return;
    }

    setIsPlaying(false);
    playAudioCtxAnchorRef.current = null;
    stopActiveAudio();

    let updatedTimeline = timeline;
    if (!audioBuffersRef.current[sceneIndex] && !ttsError) {
      const synthResult = await synthesizeScenes([sceneIndex]);
      if (synthResult) {
        const durMap: Record<number, number> = { ...sceneAudioDurations };
        for (const [k, buf] of Object.entries(synthResult.buffers)) {
          durMap[Number(k)] = buf.duration;
        }
        updatedTimeline = computeTimeline(project, durMap, pitchSemitones);
      }
    }

    const targetSt = updatedTimeline.scenes[sceneIndex] || updatedTimeline.scenes[0];
    if (!targetSt) return;

    const segStart = targetSt.startFrame;
    const segEnd = targetSt.startFrame + targetSt.durationFrames - 1;
    const nextSeg = { sceneIndex, endFrame: segEnd };
    setSegmentRange(nextSeg);
    segmentRangeRef.current = nextSeg;
    setCurrentFrame(segStart);

    await schedulePlaybackFromFrame(segStart, updatedTimeline, segEnd);
    setPlaybackEpoch((e) => e + 1);
    setIsPlaying(true);
  };

  const handleSeekFrame = (frame: number) => {
    setSegmentRange(null);
    segmentRangeRef.current = null;
    setCurrentFrame(frame);
    if (isPlaying) {
      void schedulePlaybackFromFrame(frame).then(() => {
        setPlaybackEpoch((e) => e + 1);
      });
    }
  };

  const handleReset = () => {
    setIsPlaying(false);
    setSegmentRange(null);
    segmentRangeRef.current = null;
    playAudioCtxAnchorRef.current = null;
    stopActiveAudio();
    setCurrentFrame(0);
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (nextMuted) {
      playAudioCtxAnchorRef.current = null;
      stopActiveAudio();
    } else if (isPlaying) {
      void schedulePlaybackFromFrame(
        currentFrame,
        timeline,
        segmentRangeRef.current?.endFrame
      ).then(() => {
        setPlaybackEpoch((e) => e + 1);
      });
    }
  };

  const handleVoiceChange = (nextVoice: VoiceName) => {
    setVoiceName(nextVoice);
    setIsPlaying(false);
    playAudioCtxAnchorRef.current = null;
    stopActiveAudio();
    setSceneAudioBase64({});
    setSceneAudioDurations({});
    audioBuffersRef.current = {};
  };

  const handlePitchChange = (nextPitch: number) => {
    const clamped = Math.max(-4, Math.min(4, Math.round(nextPitch * 2) / 2));
    if (isPlaying) {
      setIsPlaying(false);
      playAudioCtxAnchorRef.current = null;
      stopActiveAudio();
    }
    setPitchSemitones(clamped);
    const nextTimeline = computeTimeline(project, sceneAudioDurations, clamped);
    setCurrentFrame((prev) => Math.min(prev, Math.max(0, nextTimeline.totalFrames - 1)));
  };

  const handleSelectMusicTrack = async (nextId: MusicTrackId) => {
    stopMusicAudition();
    setTtsError(null);
    setMusicTrackId(nextId);

    if (nextId !== 'none' && nextId !== 'custom') {
      setIsLoadingMusic(true);
      try {
        await getBuiltinMusicBuffer(nextId);
      } catch (err) {
        setTtsError(err instanceof Error ? err.message : 'Failed to prepare music track');
      } finally {
        setIsLoadingMusic(false);
      }
    }

    if (isPlaying) {
      await schedulePlaybackFromFrame(currentFrame);
      setPlaybackEpoch((e) => e + 1);
    }
  };

  const handleUploadMusicFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    stopMusicAudition();
    setIsLoadingMusic(true);
    setTtsError(null);
    try {
      const ctx = ensureAudioContext();
      const arrBuf = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
      customMusicBufferRef.current = decoded;
      setCustomMusicMeta({
        name: file.name,
        durationSec: decoded.duration,
      });
      setMusicTrackId('custom');
      if (isPlaying) {
        await schedulePlaybackFromFrame(currentFrame);
        setPlaybackEpoch((e) => e + 1);
      }
    } catch {
      setTtsError('Could not decode audio file. Please upload a valid MP3, WAV, OGG, or M4A track.');
    } finally {
      setIsLoadingMusic(false);
    }
  };

  const handleRemoveCustomMusic = () => {
    stopMusicAudition();
    customMusicBufferRef.current = null;
    setCustomMusicMeta(null);
    if (musicTrackId === 'custom') {
      setMusicTrackId('none');
      if (isPlaying) {
        void schedulePlaybackFromFrame(currentFrame).then(() => {
          setPlaybackEpoch((e) => e + 1);
        });
      }
    }
  };

  const handleToggleAuditionMusic = async () => {
    if (isAuditioningMusic) {
      stopMusicAudition();
      return;
    }
    if (musicTrackId === 'none') return;
    if (isPlaying) {
      setIsPlaying(false);
      playAudioCtxAnchorRef.current = null;
      stopActiveAudio();
    }

    setIsLoadingMusic(true);
    try {
      const buf = await resolveMusicBuffer();
      if (!buf) return;
      const ctx = await ensureAudioContextReady();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(Math.max(0.05, musicVolume), ctx.currentTime);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(ctx.currentTime + 0.02);
      auditionNodesRef.current = { src, gain };
      setIsAuditioningMusic(true);
    } catch {
      setTtsError('Could not play background music preview.');
    } finally {
      setIsLoadingMusic(false);
    }
  };

  const handleUpdateSceneField = (
    idx: number,
    field: 'narration' | 'caption',
    value: string
  ) => {
    setProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s, i) =>
        i === idx ? { ...s, [field]: value, captionTimings: undefined } : s
      ),
    }));
    if (field === 'narration') {
      // Clear cached audio for modified scene
      setSceneAudioBase64((prev) => {
        const copy = { ...prev };
        delete copy[idx];
        return copy;
      });
      delete audioBuffersRef.current[idx];
    }
  };

  const handleLoadRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoInput.trim()) return;
    setIsPlaying(false);
    stopActiveAudio();
    setIsLoadingRepo(true);
    setRepoError(null);
    setExportMessage(null);

    try {
      const res = await fetch('/api/repo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: repoInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.project) {
        throw new Error(data.error || 'Could not load repository');
      }

      setProject(data.project);
      setChannelName(`${data.project.meta.repo.toUpperCase()} REEL`);
      setSceneAudioBase64({});
      setSceneAudioDurations({});
      audioBuffersRef.current = {};
      setCurrentFrame(0);
      await refreshOutFiles(data.project.meta.topicName);
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Failed to load repository');
    } finally {
      setIsLoadingRepo(false);
    }
  };

  const handlePlayVisualOnly = async () => {
    const startFrom = currentFrame >= timeline.totalFrames - 2 ? 0 : currentFrame;
    if (startFrom !== currentFrame) {
      setCurrentFrame(startFrom);
    }
    await schedulePlaybackFromFrame(startFrom, timeline);
    setPlaybackEpoch((e) => e + 1);
    setIsPlaying(true);
  };

  const handleCancelRender = useCallback(() => {
    exportAbortRef.current?.abort();
  }, []);

  const handleCloseExportModal = useCallback(() => {
    if (exportObjectUrlRef.current) {
      URL.revokeObjectURL(exportObjectUrlRef.current);
      exportObjectUrlRef.current = null;
    }
    setExportModal({ status: 'closed' });
  }, []);

  const handleExportVideo = async () => {
    if (isExporting) return;
    setIsPlaying(false);
    playAudioCtxAnchorRef.current = null;
    stopActiveAudio();
    setExportMessage(null);
    if (exportObjectUrlRef.current) {
      URL.revokeObjectURL(exportObjectUrlRef.current);
      exportObjectUrlRef.current = null;
    }

    const missing = project.scenes
      .map((_, i) => i)
      .filter((i) => !audioBuffersRef.current[i]);

    let activeProject = project;
    let activeTimeline = timeline;
    if (missing.length > 0 && !ttsError) {
      const synthResult = await synthesizeScenes(missing);
      if (synthResult) {
        const durMap: Record<number, number> = { ...sceneAudioDurations };
        for (const [k, buf] of Object.entries(synthResult.buffers)) {
          durMap[Number(k)] = buf.duration;
        }
        activeProject = {
          ...project,
          scenes: project.scenes.map((s) =>
            synthResult.timingsBySceneId[s.id]
              ? { ...s, captionTimings: synthResult.timingsBySceneId[s.id] }
              : s
          ),
        };
        activeTimeline = computeTimeline(activeProject, durMap, pitchSemitones);
      }
      // If TTS returned quota error, continue exporting visual + SFX video instead of blocking
    }

    const abortController = new AbortController();
    exportAbortRef.current = abortController;
    const totalFrames = Math.max(1, activeTimeline.totalFrames);

    setIsExporting(true);
    setExportProgress(0);
    setExportStageLabel('');
    setExportModal({
      status: 'rendering',
      currentFrame: 0,
      totalFrames,
      percent: 1,
      stageText: `Preparing ${VIDEO_WIDTH}×${VIDEO_HEIGHT} render...`,
    });

    type SaveVideoResponse = {
      ok?: boolean;
      downloadUrl?: string;
      relativePath?: string;
      sizeBytes?: number;
      error?: string;
    };

    const uploadChunksToServer = async (
      uploadBlob: Blob,
      format: 'mp4' | 'webm'
    ): Promise<SaveVideoResponse | null> => {
      const CHUNK_SIZE = 2 * 1024 * 1024;
      const totalChunks = Math.max(1, Math.ceil(uploadBlob.size / CHUNK_SIZE));
      const uploadId = `${Date.now()}`;
      let saveData: SaveVideoResponse | null = null;

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        if (abortController.signal.aborted) {
          throw new DOMException('Render cancelled', 'AbortError');
        }
        const start = chunkIndex * CHUNK_SIZE;
        const end = Math.min(uploadBlob.size, start + CHUNK_SIZE);
        const chunkBlob = uploadBlob.slice(
          start,
          end,
          format === 'mp4' ? 'video/mp4' : 'video/webm'
        );

        const pct = 96 + Math.round(((chunkIndex + 1) / totalChunks) * 3);
        const stageText =
          chunkIndex < totalChunks - 1
            ? `Saving video chunk ${chunkIndex + 1} of ${totalChunks} to out/...`
            : `Finalizing out/repo-research/${activeProject.meta.topicName}/video.mp4...`;
        setExportStageLabel(stageText);
        setExportModal({
          status: 'rendering',
          currentFrame: totalFrames,
          totalFrames,
          percent: Math.min(99, pct),
          stageText,
        });

        const formData = new FormData();
        formData.append('topicName', activeProject.meta.topicName);
        formData.append('chunkIndex', String(chunkIndex));
        formData.append('totalChunks', String(totalChunks));
        formData.append('uploadId', uploadId);
        formData.append('format', format);
        formData.append(
          'video',
          chunkBlob,
          `${activeProject.meta.topicName}.${format}`
        );

        const saveRes = await fetch('/api/out/save-video', {
          method: 'POST',
          body: formData,
          signal: abortController.signal,
        });
        const rawText = await saveRes.text();
        try {
          const parsed = JSON.parse(rawText) as SaveVideoResponse;
          if (!saveRes.ok) {
            return { ok: false, error: parsed?.error || `HTTP ${saveRes.status}` };
          }
          saveData = parsed;
        } catch {
          return { ok: false, error: `HTTP ${saveRes.status}` };
        }
      }
      return saveData;
    };

    try {
      const activeMusicBuf = await resolveMusicBuffer().catch(() => null);
      let mp4Blob: Blob | null = null;
      let codecLabel = 'WebCodecs MP4 (avc1.4d002a)';

      try {
        const result = await exportVideoWithWebCodecs({
          project: activeProject,
          timeline: activeTimeline,
          audioBuffers: audioBuffersRef.current,
          channelName,
          media: mediaRef.current,
          themeId,
          pitchSemitones,
          transitionEffect,
          captionStyle,
          voiceVolume,
          musicBuffer: activeMusicBuf,
          musicVolume,
          duckMusic,
          signal: abortController.signal,
          onProgress: (info) => {
            setExportProgress(info.percent / 100);
            setExportStageLabel(info.stageText);
            setExportModal({
              status: 'rendering',
              currentFrame: info.currentFrame,
              totalFrames: info.totalFrames,
              percent: info.percent,
              stageText: info.stageText,
            });
          },
        });
        mp4Blob = result.blob;
        codecLabel = result.codecLabel;
      } catch (wcErr) {
        if (wcErr instanceof DOMException && wcErr.name === 'AbortError') {
          throw wcErr;
        }
        const wcMsg = wcErr instanceof Error ? wcErr.message : '';
        if (wcMsg !== 'WEBCODECS_UNSUPPORTED') {
          console.warn('[export] WebCodecs fallback to HD MediaRecorder+FFmpeg:', wcMsg);
        }

        if (typeof MediaRecorder === 'undefined') {
          throw new Error('Video export requires WebCodecs or MediaRecorder in this browser.');
        }

        // Fallback: HD 8 Mbps WebM capture + server FFmpeg CRF 18 libx264 MP4 encode
        const offscreen = document.createElement('canvas');
        offscreen.width = VIDEO_WIDTH;
        offscreen.height = VIDEO_HEIGHT;
        const ctx = offscreen.getContext('2d');
        if (!ctx) throw new Error('Could not initialize 2D export context');
        renderVideoFrame(
          ctx,
          activeProject,
          activeTimeline,
          0,
          channelName,
          mediaRef.current,
          themeId,
          pitchSemitones,
          transitionEffect,
          captionStyle
        );

        const audioCtx = await ensureAudioContextReady();
        const dest = audioCtx.createMediaStreamDestination();
        const canvasStream = offscreen.captureStream(FPS);
        const combinedStream = new MediaStream([
          ...canvasStream.getVideoTracks(),
          ...dest.stream.getAudioTracks(),
        ]);
        const mimeType =
          ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
            MediaRecorder.isTypeSupported(m)
          ) || 'video/webm';

        const recorder = new MediaRecorder(combinedStream, {
          mimeType,
          videoBitsPerSecond: 8_000_000,
        });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        const recordingDone = new Promise<Blob>((resolve) => {
          recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
        });
        await new Promise<void>((resolve) => {
          recorder.onstart = () => resolve();
          recorder.start(250);
        });

        const totalExportSec = activeTimeline.totalFrames / FPS;
        const startAudioTime = audioCtx.currentTime + 0.14;
        const fallbackVoiceGain = audioCtx.createGain();
        fallbackVoiceGain.gain.setValueAtTime(
          Math.max(0, Math.min(1.5, voiceVolume)),
          startAudioTime
        );
        fallbackVoiceGain.connect(dest);

        for (const st of activeTimeline.scenes) {
          const buffer = audioBuffersRef.current[st.index];
          if (!buffer) continue;
          const src = audioCtx.createBufferSource();
          src.buffer = buffer;
          if (pitchSemitones !== 0) {
            src.detune.value = pitchSemitones * 100;
          }
          src.connect(fallbackVoiceGain);
          src.start(startAudioTime + (st.startFrame + st.voiceOffsetFrames) / FPS);
        }

        if (activeMusicBuf && musicVolume > 0.001) {
          const musicSrc = audioCtx.createBufferSource();
          musicSrc.buffer = activeMusicBuf;
          musicSrc.loop = true;
          const fallbackMusicGain = audioCtx.createGain();
          applyMusicDuckingEnvelope(
            fallbackMusicGain.gain,
            musicVolume,
            duckMusic,
            activeTimeline,
            audioBuffersRef.current,
            startAudioTime,
            0
          );
          musicSrc.connect(fallbackMusicGain);
          fallbackMusicGain.connect(dest);
          musicSrc.start(startAudioTime);
          musicSrc.stop(startAudioTime + totalExportSec + 0.05);
        }
        for (const cue of activeTimeline.sfxCues) {
          scheduleSfxAtTime(
            audioCtx,
            dest,
            cue.sound,
            startAudioTime + cue.frame / FPS,
            cue.gain
          );
        }

        await new Promise<void>((resolve, reject) => {
          const step = () => {
            if (abortController.signal.aborted) {
              recorder.stop();
              reject(new DOMException('Render cancelled', 'AbortError'));
              return;
            }
            const elapsedSec = Math.max(0, audioCtx.currentTime - startAudioTime);
            const frame = Math.min(totalFrames - 1, Math.floor(elapsedSec * FPS));
            renderVideoFrame(
              ctx,
              activeProject,
              activeTimeline,
              frame,
              channelName,
              mediaRef.current,
              themeId,
              pitchSemitones,
              transitionEffect,
              captionStyle
            );
            const pct = Math.min(95, Math.max(1, Math.round(((frame + 1) / totalFrames) * 95)));
            const stageText = `Rendering frame ${frame + 1} of ${totalFrames} (${VIDEO_WIDTH}×${VIDEO_HEIGHT})...`;
            setExportProgress(pct / 100);
            setExportModal({
              status: 'rendering',
              currentFrame: frame + 1,
              totalFrames,
              percent: pct,
              stageText,
            });
            if (elapsedSec >= totalExportSec) {
              resolve();
              return;
            }
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });

        recorder.stop();
        const webmBlob = await recordingDone;
        codecLabel = 'FFmpeg H.264 MP4 (CRF 18)';
        const transcodeData = await uploadChunksToServer(webmBlob, 'webm');
        if (transcodeData?.ok && transcodeData.downloadUrl) {
          const mp4Res = await fetch(transcodeData.downloadUrl, {
            signal: abortController.signal,
          });
          if (mp4Res.ok) {
            mp4Blob = await mp4Res.blob();
          }
          await refreshOutFiles(activeProject.meta.topicName);
          const previewUrl = mp4Blob ? URL.createObjectURL(mp4Blob) : transcodeData.downloadUrl;
          if (mp4Blob) exportObjectUrlRef.current = previewUrl;
          setExportModal({
            status: 'complete',
            videoUrl: previewUrl,
            downloadUrl: transcodeData.downloadUrl,
            fileName: `${activeProject.meta.topicName}-1080x1920.mp4`,
            codecLabel,
            sizeBytes: transcodeData.sizeBytes ?? mp4Blob?.size ?? webmBlob.size,
            savedOutPath: transcodeData.relativePath ?? null,
          });
          setExportMessage(
            `Saved ${transcodeData.relativePath} (${((transcodeData.sizeBytes ?? 0) / (1024 * 1024)).toFixed(1)} MB)`
          );
          return;
        }
        throw new Error(transcodeData?.error || 'Server FFmpeg MP4 transcode failed.');
      }

      // Save high-def WebCodecs MP4 into out/repo-research/<TopicName>/video.mp4
      const saveData = await uploadChunksToServer(mp4Blob, 'mp4').catch(() => null);
      if (saveData?.ok) {
        await refreshOutFiles(activeProject.meta.topicName);
      }

      const objectUrl = URL.createObjectURL(mp4Blob);
      exportObjectUrlRef.current = objectUrl;

      setExportProgress(1);
      setExportModal({
        status: 'complete',
        videoUrl: objectUrl,
        downloadUrl: objectUrl,
        fileName: `${activeProject.meta.topicName}-1080x1920.mp4`,
        codecLabel,
        sizeBytes: mp4Blob.size,
        savedOutPath: saveData?.ok ? (saveData.relativePath ?? null) : null,
      });

      if (saveData?.ok) {
        setExportMessage(
          `Rendered & saved ${saveData.relativePath} (${(mp4Blob.size / (1024 * 1024)).toFixed(1)} MB)`
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportModal({ status: 'closed' });
      } else {
        setExportModal({ status: 'closed' });
        setRepoError(err instanceof Error ? err.message : 'Video export failed');
      }
    } finally {
      exportAbortRef.current = null;
      setIsExporting(false);
      setExportProgress(0);
      setExportStageLabel('');
    }
  };

  const navItems: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'script', label: 'Script & Voice' },
    { id: 'facts', label: 'Facts Sheet' },
    { id: 'setup', label: 'Tech Setup' },
    { id: 'preview', label: 'Stage Focus' },
  ];

  return (
    <div className="min-h-screen w-full overflow-x-hidden flex flex-col bg-[#0B0F17] text-slate-100">
      {/* Top Bar Contract: 3 zones separated by gap-4/gap-8 */}
      <header className="border-b border-slate-800/80 bg-[#0D131F]/90 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Brand Wordmark */}
        <a
          href="#top"
          className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          RepoReel
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer border-b-2 ${
                activeTab === item.id
                  ? 'text-teal-300 border-teal-400'
                  : 'text-slate-400 border-transparent hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Compact GitHub link / mobile video jump */}
        <div className="flex items-center gap-3 shrink-0">
          <a
            href="#video-stage"
            className="md:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-teal-400 rounded-lg whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            Video
          </a>
          <a
            href={`https://github.com/${project.meta.fullName}`}
            target="_blank"
            rel="noreferrer"
            className="hidden md:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 border border-slate-700 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            GitHub
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </header>

      {/* Main Split Studio */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Mobile Tabs (always accessible above workbench/stage on < md) */}
        <div className="md:hidden w-full grid grid-cols-2 gap-1.5 p-1.5 bg-[#111827] border border-slate-800 rounded-xl">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-2 text-xs font-medium rounded-lg text-center transition-colors cursor-pointer ${
                activeTab === item.id
                  ? 'bg-slate-800 text-teal-300 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Left / Main Workbench */}
        <section
          className={`${
            activeTab === 'preview' ? 'hidden lg:flex lg:col-span-5' : 'lg:col-span-7'
          } min-w-0 w-full flex flex-col gap-5 sm:gap-6`}
        >
          {/* GitHub Repo Input Bar */}
          <form
            onSubmit={handleLoadRepo}
            className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder="https://github.com/owner/repo"
                aria-label="GitHub repository URL"
                className="w-full pl-10 pr-3 py-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70"
              />
            </div>
            <button
              type="submit"
              disabled={isLoadingRepo}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isLoadingRepo ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              {isLoadingRepo ? 'Fetching Repo...' : 'Load Repo'}
            </button>
          </form>

          {/* Repository Summary Strip (Zero-pill clean unboxed metadata) */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <h1
                className="text-2xl font-bold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
              >
                {project.meta.fullName}
              </h1>
              <a
                href={`https://github.com/${project.meta.fullName}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-mono text-teal-300 hover:text-teal-200 whitespace-nowrap shrink-0"
              >
                github.com/{project.meta.fullName}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">{project.meta.description}</p>

            {/* Unboxed metadata with typographic separators */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono tabular-nums pt-1 border-t border-slate-800/80">
              <span className="inline-flex items-center gap-1 text-slate-200">
                <Star className="w-3.5 h-3.5 text-amber-400" />
                {project.meta.stars} stars
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <GitFork className="w-3.5 h-3.5" />
                {project.meta.forks} forks
              </span>
              {project.meta.language && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{project.meta.language}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{project.meta.license ? `${project.meta.license} License` : 'No License'}</span>
              <span aria-hidden="true">·</span>
              <span>{totalWords} spoken words</span>
              <span aria-hidden="true">·</span>
              <span>{(timeline.totalFrames / FPS).toFixed(1)}s total</span>
            </div>

            {project.warnings.length > 0 && (
              <div className="mt-1 p-3 rounded-lg bg-amber-950/30 border border-amber-700/40 text-xs text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>{project.warnings.join(' ')}</div>
              </div>
            )}

            {/* Saved output directory status (unboxed typographic links) */}
            <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="font-mono text-slate-400 break-all">
                out/repo-research/{project.meta.topicName}/
              </span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                {savedOutFiles
                  .filter((f) => ['facts.md', 'meta.json', 'README.md', 'voice.mp3', 'video.mp4'].includes(f.name))
                  .map((f) =>
                    f.exists ? (
                      <a
                        key={f.name}
                        href={`/api/out/file?topic=${encodeURIComponent(project.meta.topicName)}&name=${encodeURIComponent(f.name)}`}
                        className="text-teal-300 hover:text-teal-200 underline underline-offset-2"
                      >
                        {f.name}
                      </a>
                    ) : (
                      <span key={f.name} className="text-slate-600">
                        {f.name}
                      </span>
                    )
                  )}
              </div>
            </div>
          </div>

          {/* Error / Success Alerts */}
          {(repoError || ttsError || exportMessage) && (
            <div
              className={`rounded-xl px-4 py-3 text-xs border flex flex-wrap items-center justify-between gap-3 ${
                repoError || ttsError
                  ? 'bg-rose-950/40 border-rose-800/60 text-rose-200'
                  : 'bg-teal-950/40 border-teal-800/60 text-teal-200'
              }`}
            >
              <span className="flex-1 min-w-[220px]">{repoError || ttsError || exportMessage}</span>
              <div className="flex items-center gap-3 shrink-0">
                {ttsError && (
                  <button
                    type="button"
                    onClick={handlePlayVisualOnly}
                    className="px-2.5 py-1 rounded-md bg-teal-400 text-slate-950 font-semibold hover:bg-teal-300 transition-colors cursor-pointer"
                  >
                    Play Visual + SFX
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRepoError(null);
                    setTtsError(null);
                    setExportMessage(null);
                  }}
                  className="text-xs underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* TAB: Script & Voice */}
          {activeTab !== 'facts' && activeTab !== 'setup' && (
            <motion.div
              key="script-tab"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="flex flex-col gap-5"
            >
              {/* Voice & Channel Bar */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col gap-4 min-w-0">
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-slate-400">
                      Gemini TTS English Voice
                    </span>
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
                      {VOICES.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => handleVoiceChange(v.id)}
                          className={`px-3 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer text-center ${
                            voiceName === v.id
                              ? 'bg-teal-400 text-slate-950 font-semibold'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          {v.id} · {v.tone}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* TTS Pitch Slider */}
                  <div className="flex flex-col gap-2 pt-2 border-t border-slate-800/80">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="tts-pitch-slider"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-teal-400" />
                        <span>AI Voice Pitch</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs tabular-nums text-teal-300">
                          {pitchSemitones > 0
                            ? `+${pitchSemitones.toFixed(1)} st`
                            : pitchSemitones < 0
                              ? `${pitchSemitones.toFixed(1)} st`
                              : '0.0 st (Natural)'}
                        </span>
                        {pitchSemitones !== 0 && (
                          <button
                            type="button"
                            onClick={() => handlePitchChange(0)}
                            title="Reset pitch to natural"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-300 cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    <input
                      id="tts-pitch-slider"
                      type="range"
                      min={-4}
                      max={4}
                      step={0.5}
                      value={pitchSemitones}
                      onChange={(e) => handlePitchChange(Number(e.target.value))}
                      className="w-full accent-teal-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                    />

                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                      <span>-4.0 Deeper</span>
                      <span>0.0 Default</span>
                      <span>+4.0 Higher</span>
                    </div>
                  </div>

                  {/* Style Theme Switcher */}
                  <div className="flex flex-col gap-2 pt-2 border-t border-slate-800/80">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
                        <Palette className="w-3.5 h-3.5 text-teal-400" />
                        <span>Style Theme</span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {VIDEO_THEME_LIST.find((t) => t.id === themeId)?.tagline}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {VIDEO_THEME_LIST.map((themeOption) => {
                        const isSelected = themeId === themeOption.id;
                        return (
                          <button
                            key={themeOption.id}
                            type="button"
                            onClick={() => setThemeId(themeOption.id)}
                            aria-pressed={isSelected}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-slate-800 border-teal-400 text-white'
                                : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                            }`}
                          >
                            <span className="flex items-center -space-x-1 shrink-0" aria-hidden="true">
                              {themeOption.swatches.map((hex, idx) => (
                                <span
                                  key={idx}
                                  className="w-3 h-3 rounded-full border border-slate-900/80"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </span>
                            <span className="text-xs font-semibold truncate">
                              {themeOption.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Scene Transition Effect Menu */}
                  <div className="flex flex-col gap-2 pt-2 border-t border-slate-800/80">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
                        <Layers className="w-3.5 h-3.5 text-teal-400" />
                        <span>Scene Transition</span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {VIDEO_TRANSITIONS.find((tr) => tr.id === transitionEffect)?.description}
                      </span>
                    </div>

                    <div
                      role="radiogroup"
                      aria-label="Scene transition effect"
                      className="grid grid-cols-2 sm:grid-cols-4 gap-2"
                    >
                      {VIDEO_TRANSITIONS.map((tr) => {
                        const isSelected = transitionEffect === tr.id;
                        return (
                          <button
                            key={tr.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() => setTransitionEffect(tr.id)}
                            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-slate-800 border-teal-400 text-white'
                                : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                            }`}
                          >
                            <div className="text-xs font-semibold truncate">{tr.label}</div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {tr.description}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Background Music & Volume Balance */}
                  <div className="flex flex-col gap-3 pt-2 border-t border-slate-800/80">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
                        <Music className="w-3.5 h-3.5 text-teal-400" />
                        <span>Background Music</span>
                      </span>

                      <div className="flex items-center gap-2">
                        {musicTrackId !== 'none' && (
                          <button
                            type="button"
                            onClick={handleToggleAuditionMusic}
                            disabled={isLoadingMusic}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-700 bg-[#0B0F17] text-[11px] font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isAuditioningMusic ? (
                              <>
                                <Square className="w-3 h-3 text-rose-400" />
                                <span>Stop Track</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3 h-3 text-teal-400" />
                                <span>Preview Music</span>
                              </>
                            )}
                          </button>
                        )}

                        <input
                          ref={musicFileInputRef}
                          type="file"
                          accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac"
                          onChange={handleUploadMusicFile}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => musicFileInputRef.current?.click()}
                          disabled={isLoadingMusic || isExporting}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isLoadingMusic ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Upload className="w-3 h-3 text-teal-400" />
                          )}
                          <span>{customMusicMeta ? 'Change File' : 'Upload Audio'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSelectMusicTrack('none')}
                        aria-pressed={musicTrackId === 'none'}
                        className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                          musicTrackId === 'none'
                            ? 'bg-slate-800 border-teal-400 text-white'
                            : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                        }`}
                      >
                        <div className="text-xs font-semibold truncate">No Music</div>
                        <div className="text-[11px] text-slate-400 truncate">Voice + SFX only</div>
                      </button>

                      {BUILTIN_MUSIC_TRACKS.map((track) => {
                        const isSelected = musicTrackId === track.id;
                        return (
                          <button
                            key={track.id}
                            type="button"
                            onClick={() => void handleSelectMusicTrack(track.id)}
                            aria-pressed={isSelected}
                            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-slate-800 border-teal-400 text-white'
                                : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                            }`}
                          >
                            <div className="text-xs font-semibold truncate">{track.title}</div>
                            <div className="text-[11px] text-slate-400 truncate">{track.vibe}</div>
                          </button>
                        );
                      })}
                    </div>

                    {customMusicMeta && (
                      <div
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                          musicTrackId === 'custom'
                            ? 'bg-slate-800 border-teal-400 text-white'
                            : 'bg-[#0B0F17] border-slate-800 text-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void handleSelectMusicTrack('custom')}
                          className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                        >
                          <Music className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                          <span className="font-semibold truncate">{customMusicMeta.name}</span>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {customMusicMeta.durationSec.toFixed(1)}s loop
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRemoveCustomMusic}
                          title="Remove uploaded track"
                          aria-label="Remove uploaded track"
                          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700 transition-colors cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Voiceover & Background Music Volume Balance */}
                    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-300">
                          Voice &amp; Music Volume Balance
                        </span>
                        <div className="flex items-center gap-1.5">
                          {[
                            { label: 'Voice Focus', voice: 1, music: 0.15 },
                            { label: 'Balanced', voice: 1, music: 0.3 },
                            { label: 'Music Up', voice: 0.85, music: 0.55 },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setVoiceVolume(preset.voice);
                                setMusicVolume(preset.music);
                              }}
                              className="px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-[11px] font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="voice-volume-slider" className="text-slate-400">
                              Voiceover Level
                            </label>
                            <span className="font-mono tabular-nums text-teal-300">
                              {Math.round(voiceVolume * 100)}%
                            </span>
                          </div>
                          <input
                            id="voice-volume-slider"
                            type="range"
                            min={0}
                            max={150}
                            step={5}
                            value={Math.round(voiceVolume * 100)}
                            onChange={(e) => setVoiceVolume(Number(e.target.value) / 100)}
                            className="w-full accent-teal-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                          />
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="music-volume-slider" className="text-slate-400">
                              Music Level
                            </label>
                            <span
                              className={`font-mono tabular-nums ${
                                musicTrackId === 'none' ? 'text-slate-500' : 'text-teal-300'
                              }`}
                            >
                              {Math.round(musicVolume * 100)}%
                            </span>
                          </div>
                          <input
                            id="music-volume-slider"
                            type="range"
                            min={0}
                            max={100}
                            step={2}
                            value={Math.round(musicVolume * 100)}
                            onChange={(e) => setMusicVolume(Number(e.target.value) / 100)}
                            className="w-full accent-teal-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                          />
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={duckMusic}
                          onChange={(e) => setDuckMusic(e.target.checked)}
                          className="rounded border-slate-700 bg-slate-900 accent-teal-400 cursor-pointer"
                        />
                        <span>Auto-duck music volume while AI voiceover speaks</span>
                      </label>
                    </div>
                  </div>

                  {/* Auto-Captioning Engine & Overlay Font Settings */}
                  <div className="flex flex-col gap-3 pt-2 border-t border-slate-800/80">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
                        <Type className="w-3.5 h-3.5 text-teal-400" />
                        <span>Auto-Captioning Engine &amp; Font Style</span>
                      </span>

                      <button
                        type="button"
                        onClick={() => setProject((prev) => applyAutoFactCaptionsToProject(prev))}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-teal-300 transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Auto-Format Grounded Facts</span>
                      </button>
                    </div>

                    <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 flex flex-col gap-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="caption-font-size" className="text-slate-400">
                              Overlay Font Size
                            </label>
                            <span className="font-mono tabular-nums text-teal-300">
                              {captionStyle.fontSize}px
                            </span>
                          </div>
                          <input
                            id="caption-font-size"
                            type="range"
                            min={26}
                            max={48}
                            step={1}
                            value={captionStyle.fontSize}
                            onChange={(e) =>
                              setCaptionStyle((prev) => ({
                                ...prev,
                                fontSize: Number(e.target.value),
                              }))
                            }
                            className="w-full accent-teal-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                          />
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="caption-font-weight" className="text-xs text-slate-400">
                            Overlay Font Weight
                          </label>
                          <select
                            id="caption-font-weight"
                            value={captionStyle.fontWeight}
                            onChange={(e) =>
                              setCaptionStyle((prev) => ({
                                ...prev,
                                fontWeight: e.target.value as CaptionFontWeight,
                              }))
                            }
                            className="w-full px-2.5 py-1.5 bg-[#111827] border border-slate-700 rounded-md text-xs text-slate-100 focus:outline-none focus:border-teal-400/70 cursor-pointer"
                          >
                            {CAPTION_WEIGHT_OPTIONS.map((w) => (
                              <option key={w.value} value={w.value}>
                                {w.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
                        <span className="text-xs text-slate-400">Overlay Text Color</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {CAPTION_COLOR_PRESETS.map((preset) => {
                            const isSelected = captionStyle.color === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() =>
                                  setCaptionStyle((prev) => ({ ...prev, color: preset.id }))
                                }
                                title={preset.label}
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-slate-800 border-teal-400 text-white'
                                    : 'bg-[#111827] border-slate-800 text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                <span
                                  className="w-3 h-3 rounded-full border border-slate-700 shrink-0"
                                  style={{ background: preset.swatch }}
                                />
                                <span>{preset.label}</span>
                              </button>
                            );
                          })}
                          <label
                            title="Custom hex color"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-800 bg-[#111827] text-[11px] text-slate-300 cursor-pointer hover:border-slate-700"
                          >
                            <input
                              type="color"
                              aria-label="Custom caption color"
                              value={
                                captionStyle.color === 'auto' ? '#F8FAFC' : captionStyle.color
                              }
                              onChange={(e) =>
                                setCaptionStyle((prev) => ({ ...prev, color: e.target.value }))
                              }
                              className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer"
                            />
                            <span>Custom</span>
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-2 border-t border-slate-800/80">
                    <div className="flex flex-col gap-1 flex-1 sm:max-w-[200px]">
                      <label
                        htmlFor="channel-badge-input"
                        className="text-xs font-medium text-slate-400"
                      >
                        Top Badge Label
                      </label>
                      <input
                        id="channel-badge-input"
                        type="text"
                        value={channelName}
                        onChange={(e) => setChannelName(e.target.value)}
                        className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs font-mono text-slate-100 focus:outline-none focus:border-teal-400/70"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => synthesizeScenes([0, 1, 2, 3, 4, 5], undefined, hasAllAudio)}
                      disabled={isGeneratingAudio || isExporting}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isGeneratingAudio ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Mic className="w-3.5 h-3.5 text-teal-400" />
                      )}
                      {hasAllAudio ? 'Regenerate All TTS' : 'Synthesize All 6 Scenes'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Dedicated Current Segment Preview Player */}
              {(() => {
                const segTiming =
                  timeline.scenes.find(
                    (s) => currentFrame >= s.startFrame && currentFrame < s.startFrame + s.durationFrames
                  ) || timeline.scenes[0];
                const segScene = project.scenes[segTiming.index];
                const segLocalFrame = Math.max(0, currentFrame - segTiming.startFrame);
                const segVoiceFrame = Math.max(0, segLocalFrame - segTiming.voiceOffsetFrames);
                const segCaptionChunk = getActiveCaptionChunk(
                  segScene.caption,
                  segVoiceFrame,
                  segTiming.speechFrames,
                  segScene.captionTimings,
                  pitchSemitones
                );
                const isThisSegPlaying =
                  isPlaying && segmentRange?.sceneIndex === segTiming.index;

                return (
                  <div className="bg-[#111827] border border-teal-400/35 rounded-xl p-4 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-white truncate">
                          Segment Preview Player · 0{segTiming.index + 1} {segScene.label}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-slate-400 shrink-0">
                          {(segLocalFrame / FPS).toFixed(1)}s /{' '}
                          {(segTiming.durationFrames / FPS).toFixed(1)}s
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        {project.scenes.map((s, sIdx) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleSeekFrame(timeline.scenes[sIdx].startFrame)}
                            className={`px-2 py-1 rounded text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                              segTiming.index === sIdx
                                ? 'bg-teal-400 text-slate-950'
                                : 'bg-[#0B0F17] text-slate-400 hover:text-white border border-slate-800'
                            }`}
                          >
                            0{sIdx + 1}
                          </button>
                        ))}
                      </div>
                    </div>

                    <input
                      type="range"
                      min={segTiming.startFrame}
                      max={Math.max(
                        segTiming.startFrame,
                        segTiming.startFrame + segTiming.durationFrames - 1
                      )}
                      value={Math.min(
                        segTiming.startFrame + segTiming.durationFrames - 1,
                        Math.max(segTiming.startFrame, currentFrame)
                      )}
                      onChange={(e) => handleSeekFrame(Number(e.target.value))}
                      aria-label="Current segment timeline scrubber"
                      className="w-full accent-teal-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-center min-h-[42px]">
                        <span
                          className="text-center leading-snug"
                          style={{
                            fontSize: `${Math.max(12, Math.round(captionStyle.fontSize * 0.42))}px`,
                            fontWeight: Number(captionStyle.fontWeight),
                            color:
                              captionStyle.color === 'auto' ? '#F8FAFC' : captionStyle.color,
                          }}
                        >
                          {segCaptionChunk || segScene.title}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handlePlaySegment(segTiming.index)}
                        disabled={isGeneratingAudio || isExporting}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-400 text-slate-950 text-xs font-semibold hover:bg-teal-300 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isThisSegPlaying ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isThisSegPlaying ? 'Pause Segment' : 'Preview Segment'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* 6 Scene Cards */}
              <div className="flex flex-col gap-3">
                {project.scenes.map((scene, idx) => {
                  const st = timeline.scenes[idx];
                  const isCurrent =
                    currentFrame >= st.startFrame &&
                    currentFrame < st.startFrame + st.durationFrames;
                  const hasAudio = Boolean(sceneAudioBase64[idx]);
                  const captionChunks = scene.caption
                    .split('|')
                    .map((c) => c.trim())
                    .filter(Boolean);
                  const maxChunkLen = Math.max(0, ...captionChunks.map((c) => c.length));

                  return (
                    <div
                      key={scene.id}
                      className={`bg-[#111827] border rounded-xl p-4 transition-colors ${
                        isCurrent ? 'border-teal-400/60' : 'border-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
                        <button
                          type="button"
                          onClick={() => handleSeekFrame(st.startFrame)}
                          className="text-left flex items-center gap-2.5 cursor-pointer group"
                        >
                          <span className="font-mono text-xs text-teal-400 tabular-nums">
                            0{idx + 1}
                          </span>
                          <span className="text-sm font-semibold text-white group-hover:text-teal-300 transition-colors">
                            {scene.label} — {scene.title}
                          </span>
                        </button>

                        <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-400">
                          <span>{(st.durationFrames / FPS).toFixed(1)}s</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {hasAudio ? (
                              <span className="inline-flex items-center gap-1 text-teal-300">
                                <Check className="w-3.5 h-3.5" />
                                WAV Ready
                              </span>
                            ) : (
                              <span>Est. timing</span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handlePlaySegment(idx)}
                            disabled={isGeneratingAudio || isExporting}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-teal-400/40 bg-teal-950/30 text-teal-200 hover:bg-teal-950/60 transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            {isPlaying && segmentRange?.sceneIndex === idx ? (
                              <Pause className="w-3 h-3" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )}
                            <span>
                              {isPlaying && segmentRange?.sceneIndex === idx ? 'Pause' : 'Preview'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => synthesizeScenes([idx], undefined, hasAudio)}
                            disabled={isGeneratingAudio}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <Volume2 className="w-3 h-3" />
                            {hasAudio ? 'Re-voice' : 'Voice'}
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3">
                        <div className="flex flex-col gap-1.5">
                          <label className="text-xs text-slate-400">
                            English Narration ({scene.narration.trim().split(/\s+/).length} words)
                          </label>
                          <textarea
                            rows={3}
                            value={scene.narration}
                            onChange={(e) =>
                              handleUpdateSceneField(idx, 'narration', e.target.value)
                            }
                            className="w-full p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-200 leading-relaxed focus:outline-none focus:border-teal-400/70"
                          />
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <label className="text-xs text-slate-400 flex items-center justify-between gap-2">
                            <span>Subtitle Chunks (`|` split)</span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateSceneField(
                                    idx,
                                    'caption',
                                    formatGroundedFactsForScene(project, idx)
                                  )
                                }
                                className="inline-flex items-center gap-1 text-[11px] text-teal-300 hover:text-teal-200 cursor-pointer"
                              >
                                <Sparkles className="w-3 h-3" />
                                <span>From Facts</span>
                              </button>
                              <span
                                className={`font-mono tabular-nums ${
                                  maxChunkLen > 45 ? 'text-amber-400' : 'text-slate-400'
                                }`}
                              >
                                max {maxChunkLen}/45
                              </span>
                            </div>
                          </label>
                          <textarea
                            rows={3}
                            value={scene.caption}
                            onChange={(e) =>
                              handleUpdateSceneField(idx, 'caption', e.target.value)
                            }
                            className="w-full p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-teal-400/70"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}

          {/* TAB: Grounded Facts Sheet */}
          {activeTab === 'facts' && (
            <motion.div
              key="facts-tab"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-teal-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Grounded Repository Facts ({project.facts.length} verified rows)
                  </h2>
                </div>
                <span className="text-xs font-mono text-slate-400">
                  Fetched {project.meta.fetchedDate}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400">
                      <th className="py-3 px-5 font-medium">Fact</th>
                      <th className="py-3 px-5 font-medium">Verified Detail</th>
                      <th className="py-3 px-5 font-medium text-right">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs">
                    {project.facts.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 px-5 font-semibold text-slate-100 whitespace-nowrap">
                          {row.fact}
                        </td>
                        <td className="py-3 px-5 text-slate-300 leading-relaxed">{row.detail}</td>
                        <td className="py-3 px-5 text-right font-mono text-teal-300 whitespace-nowrap">
                          {row.source}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </motion.div>
          )}

          {/* TAB: Technical Setup & Features */}
          {activeTab === 'setup' && (
            <motion.div
              key="setup-tab"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="flex flex-col gap-5"
            >
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-teal-400" />
                    <h2 className="text-sm font-semibold text-white">
                      Self-Hosting Quick Start Commands
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSeekFrame(timeline.scenes[3]?.startFrame ?? 0)}
                    className="inline-flex items-center gap-1.5 text-xs text-teal-300 hover:text-teal-200 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Jump to Scene 04
                  </button>
                </div>

                <pre className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-200 overflow-x-auto leading-6">
                  {project.setupCommands.map((cmd) => `$ ${cmd}`).join('\n')}
                </pre>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-sky-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Site Embed Snippet & Architecture
                  </h2>
                </div>

                <pre className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono text-sky-200 overflow-x-auto leading-6">
                  {project.embedSnippet.join('\n')}
                </pre>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {project.techStack.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-between gap-3"
                    >
                      <span className="text-xs font-mono text-slate-400">{item.layer}</span>
                      <span className="text-xs font-semibold text-slate-100 text-right">
                        {item.tech}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Film className="w-4 h-4 text-teal-400" />
                    <h2 className="text-sm font-semibold text-white">
                      Highlighted Features in Scene 05
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSeekFrame(timeline.scenes[4]?.startFrame ?? 0)}
                    className="inline-flex items-center gap-1.5 text-xs text-teal-300 hover:text-teal-200 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Jump to Scene 05
                  </button>
                </div>

                <div className="divide-y divide-slate-800">
                  {project.features.map((feat, idx) => (
                    <div key={idx} className="py-3 first:pt-1 last:pb-1 flex flex-col gap-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-teal-400">0{idx + 1}</span>
                        <span className="font-semibold text-white">{feat.title}</span>
                        <span aria-hidden="true" className="text-slate-500">
                          ·
                        </span>
                        <span className="text-slate-400">{feat.tag}</span>
                      </div>
                      <p className="text-xs text-slate-300">{feat.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}
        </section>

        {/* Right Sticky 9:16 Stage */}
        <aside
          className={`${
            activeTab === 'preview' ? 'lg:col-span-7' : 'lg:col-span-5'
          } min-w-0 w-full lg:sticky lg:top-6 flex flex-col items-center`}
        >
          <VideoPreviewStage
            project={project}
            timeline={timeline}
            currentFrame={currentFrame}
            isPlaying={isPlaying}
            isMuted={isMuted}
            isGeneratingAudio={isGeneratingAudio}
            audioProgressLabel={audioProgressLabel}
            isExporting={isExporting}
            exportProgress={exportProgress}
            exportStageLabel={exportStageLabel}
            channelName={channelName}
            themeId={themeId}
            pitchSemitones={pitchSemitones}
            transitionEffect={transitionEffect}
            captionStyle={captionStyle}
            isSegmentPlayback={Boolean(segmentRange)}
            hasAllAudio={hasAllAudio}
            mediaVersion={mediaTick}
            onTogglePlay={handleTogglePlay}
            onPlaySegment={handlePlaySegment}
            onSeekFrame={handleSeekFrame}
            onReset={handleReset}
            onToggleMute={handleToggleMute}
            onExportVideo={handleExportVideo}
            mediaRef={mediaRef}
          />
        </aside>
      </main>

      <ExportVideoModal
        state={exportModal}
        onCancelRender={handleCancelRender}
        onCloseComplete={handleCloseExportModal}
      />
    </div>
  );
}
