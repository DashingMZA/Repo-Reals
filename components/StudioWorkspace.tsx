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
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Search,
  Star,
  Terminal,
  Volume2,
} from 'lucide-react';
import { FPS, SENDCMS_PROJECT } from '@/lib/sendcms-preset';
import { RepoVideoProject, VoiceName } from '@/lib/video-types';
import {
  LoadedMedia,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  computeTimeline,
  renderVideoFrame,
} from '@/lib/video-renderer';
import { decodeWavBase64, scheduleSfxAtTime } from '@/lib/audio-engine';
import { VideoPreviewStage } from './VideoPreviewStage';

type WorkspaceTab = 'preview' | 'script' | 'facts' | 'setup';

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
  const [playbackEpoch, setPlaybackEpoch] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  // Export state
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStageLabel, setExportStageLabel] = useState('');
  const [exportMessage, setExportMessage] = useState<string | null>(null);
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
            scenes: prev.scenes.map((s) =>
              Array.isArray(savedCaptionTimings[s.id])
                ? { ...s, captionTimings: savedCaptionTimings[s.id] }
                : s
            ),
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
    () => computeTimeline(project, sceneAudioDurations),
    [project, sceneAudioDurations]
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

  const stopActiveAudio = useCallback(() => {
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
  }, []);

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
    async (startFrame: number, activeTimeline = timeline) => {
      stopActiveAudio();
      if (isMuted) {
        playAudioCtxAnchorRef.current = null;
        return;
      }

      const ctx = await ensureAudioContextReady();
      const now = ctx.currentTime + 0.05;
      playAudioCtxAnchorRef.current = { audioStartSec: now, startFrame };

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(1, now);
      masterGain.connect(ctx.destination);
      activeNodesRef.current.push(masterGain);

      // Schedule each scene's voice right after its transition-in completes (voiceOffsetFrames)
      for (const st of activeTimeline.scenes) {
        const buffer = audioBuffersRef.current[st.index];
        if (!buffer) continue;
        const voiceStartFrame = st.startFrame + st.voiceOffsetFrames;
        const voiceEndFrame = voiceStartFrame + st.speechFrames;
        if (voiceEndFrame <= startFrame) continue;

        const offsetSec = Math.max(0, (startFrame - voiceStartFrame) / FPS);
        const delaySec = Math.max(0, (voiceStartFrame - startFrame) / FPS);
        if (offsetSec < buffer.duration) {
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.connect(masterGain);
          src.start(now + delaySec, offsetSec);
          activeNodesRef.current.push(src);
        }
      }

      // Schedule SFX cues
      for (const cue of activeTimeline.sfxCues) {
        if (cue.frame < startFrame) continue;
        const delaySec = (cue.frame - startFrame) / FPS;
        scheduleSfxAtTime(ctx, masterGain, cue.sound, now + delaySec, cue.gain);
      }
    },
    [ensureAudioContextReady, isMuted, stopActiveAudio, timeline]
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

      let nextFrame: number;
      if (anchor && ctx && ctx.state === 'running') {
        const elapsedSec = Math.max(0, ctx.currentTime - anchor.audioStartSec);
        nextFrame = Math.floor(anchor.startFrame + elapsedSec * FPS);
      } else {
        const elapsedSec = (nowMs - playStartTimeRef.current) / 1000;
        nextFrame = Math.floor(playStartFrameRef.current + elapsedSec * FPS);
      }

      if (nextFrame >= totalFrames - 1) {
        setCurrentFrame(totalFrames - 1);
        setIsPlaying(false);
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
      playAudioCtxAnchorRef.current = null;
      stopActiveAudio();
      return;
    }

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
        updatedTimeline = computeTimeline(project, durMap);
      }
    }

    await schedulePlaybackFromFrame(startFrom, updatedTimeline);
    setPlaybackEpoch((e) => e + 1);
    setIsPlaying(true);
  };

  const handleSeekFrame = (frame: number) => {
    setCurrentFrame(frame);
    if (isPlaying) {
      void schedulePlaybackFromFrame(frame).then(() => {
        setPlaybackEpoch((e) => e + 1);
      });
    }
  };

  const handleReset = () => {
    setIsPlaying(false);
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
      void ensureAudioContextReady().then((ctx) => {
        const now = ctx.currentTime + 0.05;
        playAudioCtxAnchorRef.current = { audioStartSec: now, startFrame: currentFrame };
        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(1, now);
        masterGain.connect(ctx.destination);
        activeNodesRef.current.push(masterGain);

        for (const st of timeline.scenes) {
          const buffer = audioBuffersRef.current[st.index];
          if (!buffer) continue;
          const voiceStartFrame = st.startFrame + st.voiceOffsetFrames;
          const voiceEndFrame = voiceStartFrame + st.speechFrames;
          if (voiceEndFrame <= currentFrame) continue;
          const offsetSec = Math.max(0, (currentFrame - voiceStartFrame) / FPS);
          const delaySec = Math.max(0, (voiceStartFrame - currentFrame) / FPS);
          if (offsetSec < buffer.duration) {
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(masterGain);
            src.start(now + delaySec, offsetSec);
            activeNodesRef.current.push(src);
          }
        }
        for (const cue of timeline.sfxCues) {
          if (cue.frame < currentFrame) continue;
          scheduleSfxAtTime(ctx, masterGain, cue.sound, now + (cue.frame - currentFrame) / FPS, cue.gain);
        }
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

  const handleExportVideo = async () => {
    if (isExporting) return;
    setIsPlaying(false);
    playAudioCtxAnchorRef.current = null;
    stopActiveAudio();
    setExportMessage(null);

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
        activeTimeline = computeTimeline(activeProject, durMap);
      }
      // If TTS returned quota error, continue exporting visual + SFX video instead of blocking
    }

    if (typeof MediaRecorder === 'undefined') {
      setTtsError('MediaRecorder video export is not supported in this browser.');
      return;
    }

    setIsExporting(true);
    setExportProgress(0);
    setExportStageLabel('');

    try {
      const offscreen = document.createElement('canvas');
      offscreen.width = VIDEO_WIDTH;
      offscreen.height = VIDEO_HEIGHT;
      const ctx = offscreen.getContext('2d');
      if (!ctx) throw new Error('Could not initialize 2D export context');

      // Pre-render frame 0 before starting MediaRecorder capture stream
      renderVideoFrame(ctx, activeProject, activeTimeline, 0, channelName, mediaRef.current);

      const audioCtx = await ensureAudioContextReady();
      const dest = audioCtx.createMediaStreamDestination();

      const canvasStream = offscreen.captureStream(FPS);
      const combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);

      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType =
        mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

      const recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 2_500_000,
      });

      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const recordingDone = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType }));
        };
      });

      // Wait until MediaRecorder is actively capturing before anchoring audio/video clocks
      await new Promise<void>((resolve) => {
        recorder.onstart = () => resolve();
        recorder.start(250);
      });

      const totalExportSec = activeTimeline.totalFrames / FPS;
      const startAudioTime = audioCtx.currentTime + 0.14;

      for (const st of activeTimeline.scenes) {
        const buffer = audioBuffersRef.current[st.index];
        if (!buffer) continue;
        const src = audioCtx.createBufferSource();
        src.buffer = buffer;
        src.connect(dest);
        src.start(startAudioTime + (st.startFrame + st.voiceOffsetFrames) / FPS);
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

      await new Promise<void>((resolve) => {
        const step = () => {
          // Lock video frame progression strictly to AudioContext hardware sample clock
          const elapsedSec = Math.max(0, audioCtx.currentTime - startAudioTime);
          const frame = Math.min(
            activeTimeline.totalFrames - 1,
            Math.floor(elapsedSec * FPS)
          );
          renderVideoFrame(
            ctx,
            activeProject,
            activeTimeline,
            frame,
            channelName,
            mediaRef.current
          );
          setExportProgress(Math.min(1, elapsedSec / Math.max(0.1, totalExportSec)));

          if (elapsedSec >= totalExportSec) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });

      recorder.stop();
      const blob = await recordingDone;

      const CHUNK_SIZE = 2 * 1024 * 1024;
      const totalChunks = Math.max(1, Math.ceil(blob.size / CHUNK_SIZE));
      const uploadId = `${Date.now()}`;
      type SaveVideoResponse = {
        ok?: boolean;
        downloadUrl?: string;
        relativePath?: string;
        sizeBytes?: number;
        error?: string;
      };
      let saveData: SaveVideoResponse | null = null;
      let serverSaveFailedReason = '';

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const start = chunkIndex * CHUNK_SIZE;
        const end = Math.min(blob.size, start + CHUNK_SIZE);
        const chunkBlob = blob.slice(start, end, mimeType);

        setExportStageLabel(
          chunkIndex < totalChunks - 1
            ? `Uploading video chunk ${chunkIndex + 1} of ${totalChunks}...`
            : `Transcoding & saving out/repo-research/${project.meta.topicName}/video.mp4...`
        );

        const formData = new FormData();
        formData.append('topicName', project.meta.topicName);
        formData.append('chunkIndex', String(chunkIndex));
        formData.append('totalChunks', String(totalChunks));
        formData.append('uploadId', uploadId);
        formData.append('video', chunkBlob, `${project.meta.topicName}.webm`);

        const saveRes = await fetch('/api/out/save-video', {
          method: 'POST',
          body: formData,
        });
        const rawText = await saveRes.text();
        let parsed: SaveVideoResponse | null = null;
        try {
          parsed = JSON.parse(rawText) as SaveVideoResponse;
        } catch {
          serverSaveFailedReason = `Server returned HTTP ${saveRes.status}`;
          break;
        }

        if (!saveRes.ok) {
          serverSaveFailedReason = parsed?.error || `Server returned HTTP ${saveRes.status}`;
          break;
        }
        saveData = parsed;
      }

      if (saveData?.ok && saveData.downloadUrl) {
        const a = document.createElement('a');
        a.href = saveData.downloadUrl;
        a.download = `${project.meta.topicName}-video.mp4`;
        a.click();
        await refreshOutFiles(project.meta.topicName);
        setExportMessage(
          `Saved ${saveData.relativePath} (${((saveData.sizeBytes ?? 0) / (1024 * 1024)).toFixed(1)} MB)`
        );
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${project.meta.topicName}-1080x1920.webm`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setExportMessage(
          `Downloaded ${project.meta.topicName}-1080x1920.webm (${serverSaveFailedReason || 'server MP4 save skipped'})`
        );
      }
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Video export failed');
    } finally {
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

                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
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
                          <label className="text-xs text-slate-400 flex items-center justify-between">
                            <span>Subtitle Chunks (`|` split)</span>
                            <span
                              className={`font-mono tabular-nums ${
                                maxChunkLen > 45 ? 'text-amber-400' : 'text-slate-400'
                              }`}
                            >
                              max {maxChunkLen}/45 chars
                            </span>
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
            hasAllAudio={hasAllAudio}
            mediaVersion={mediaTick}
            onTogglePlay={handleTogglePlay}
            onSeekFrame={handleSeekFrame}
            onReset={handleReset}
            onToggleMute={handleToggleMute}
            onExportVideo={handleExportVideo}
            mediaRef={mediaRef}
          />
        </aside>
      </main>
    </div>
  );
}
