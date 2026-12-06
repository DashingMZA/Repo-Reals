'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Download,
  Camera,
  Loader2,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { RepoVideoProject } from '@/lib/video-types';
import {
  LoadedMedia,
  TimelinePlan,
  TransitionEffectId,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  renderVideoFrame,
} from '@/lib/video-renderer';
import { FPS } from '@/lib/sendcms-preset';
import { VideoThemeId } from '@/lib/video-themes';
import { CaptionStyleConfig } from '@/lib/auto-captioner';

interface VideoPreviewStageProps {
  project: RepoVideoProject;
  timeline: TimelinePlan;
  currentFrame: number;
  isPlaying: boolean;
  isMuted: boolean;
  isGeneratingAudio: boolean;
  audioProgressLabel: string;
  isExporting: boolean;
  exportProgress: number;
  exportStageLabel: string;
  channelName: string;
  themeId: VideoThemeId;
  pitchSemitones: number;
  transitionEffect: TransitionEffectId;
  captionStyle: CaptionStyleConfig;
  isSegmentPlayback: boolean;
  hasAllAudio: boolean;
  mediaVersion: number;
  onTogglePlay: () => void;
  onPlaySegment: (sceneIndex: number) => void;
  onSeekFrame: (frame: number) => void;
  onReset: () => void;
  onToggleMute: () => void;
  onExportVideo: () => void;
  mediaRef: React.MutableRefObject<LoadedMedia>;
}

export function VideoPreviewStage({
  project,
  timeline,
  currentFrame,
  isPlaying,
  isMuted,
  isGeneratingAudio,
  audioProgressLabel,
  isExporting,
  exportProgress,
  exportStageLabel,
  channelName,
  themeId,
  pitchSemitones,
  transitionEffect,
  captionStyle,
  isSegmentPlayback,
  hasAllAudio,
  mediaVersion,
  onTogglePlay,
  onPlaySegment,
  onSeekFrame,
  onReset,
  onToggleMute,
  onExportVideo,
  mediaRef,
}: VideoPreviewStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isTheaterFullscreen, setIsTheaterFullscreen] = useState(false);

  const isFullscreen = isNativeFullscreen || isTheaterFullscreen;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderVideoFrame(
      ctx,
      project,
      timeline,
      currentFrame,
      channelName,
      mediaRef.current,
      themeId,
      pitchSemitones,
      transitionEffect,
      captionStyle
    );
  }, [
    project,
    timeline,
    currentFrame,
    channelName,
    mediaRef,
    mediaVersion,
    themeId,
    pitchSemitones,
    transitionEffect,
    captionStyle,
  ]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsNativeFullscreen(document.fullscreenElement === stageContainerRef.current);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTheaterFullscreen) {
        setIsTheaterFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isTheaterFullscreen]);

  const handleToggleFullscreen = async () => {
    if (isNativeFullscreen) {
      await document.exitFullscreen().catch(() => undefined);
      setIsNativeFullscreen(false);
      return;
    }
    if (isTheaterFullscreen) {
      setIsTheaterFullscreen(false);
      return;
    }

    const el = stageContainerRef.current;
    if (el && document.fullscreenEnabled && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        // Fallback to theater fullscreen inside restricted iframes
      }
    }
    setIsTheaterFullscreen(true);
  };

  const handleDownloadStill = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.meta.topicName}-frame-${currentFrame}.png`;
    a.click();
  };

  const currentSec = (currentFrame / FPS).toFixed(1);
  const totalSec = (timeline.totalFrames / FPS).toFixed(1);
  const activeScene =
    timeline.scenes.find(
      (s) => currentFrame >= s.startFrame && currentFrame < s.startFrame + s.durationFrames
    ) || timeline.scenes[0];

  return (
    <div
      id="video-stage"
      ref={stageContainerRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#05080F] flex flex-col items-center justify-between p-3 sm:p-6 gap-3'
          : 'flex flex-col items-center justify-between h-full w-full min-w-0 gap-4'
      }
    >
      {/* 9:16 Vertical Canvas Frame */}
      <div className="relative flex items-center justify-center w-full flex-1 min-h-0">
        <div
          className="relative rounded-2xl overflow-hidden border border-slate-700/70 bg-[#070e19] shadow-2xl"
          style={{
            aspectRatio: '9 / 16',
            height: isFullscreen ? 'calc(100vh - 220px)' : 'min(64vh, 620px)',
            maxWidth: '100%',
          }}
        >
          <canvas
            ref={canvasRef}
            width={VIDEO_WIDTH}
            height={VIDEO_HEIGHT}
            className="w-full h-full block"
          />

          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Watch fullscreen'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Watch fullscreen'}
            className="absolute top-3 right-3 p-2 rounded-lg bg-slate-950/75 border border-slate-700/80 text-slate-200 hover:bg-slate-900 hover:text-white transition-colors cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          {isGeneratingAudio && (
            <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center px-6 text-center gap-3">
              <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
              <p className="text-sm font-semibold text-slate-100">
                {audioProgressLabel || 'Synthesizing English Voiceover...'}
              </p>
              <p className="text-xs text-slate-400 max-w-xs">
                Saving WAV + voice.mp3 to out/repo-research/{project.meta.topicName}/
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Transport, Scrubber & Export Dock (fully responsive, zero overflow) */}
      <div
        className={`w-full ${
          isFullscreen ? 'max-w-[560px]' : 'max-w-[440px]'
        } bg-[#111827] border border-slate-800 rounded-xl p-3.5 sm:p-4 flex flex-col gap-3`}
      >
        <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
          <span className="font-mono tabular-nums text-slate-200 whitespace-nowrap">
            Scene 0{(activeScene?.index ?? 0) + 1} / 0{project.scenes.length}
          </span>
          <span className="font-mono tabular-nums whitespace-nowrap">
            {currentSec}s / {totalSec}s <span className="hidden sm:inline">· 1080x1920</span> · 30fps
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={Math.max(0, timeline.totalFrames - 1)}
          value={currentFrame}
          onChange={(e) => onSeekFrame(Number(e.target.value))}
          aria-label="Timeline frame scrubber"
          className="w-full accent-teal-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
        />

        {/* Playback + Utility Icons */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={isGeneratingAudio || isExporting}
              className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-teal-400 text-slate-950 font-semibold text-xs hover:bg-teal-300 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer min-h-[40px]"
            >
              {isPlaying && !isSegmentPlayback ? (
                <Pause className="w-4 h-4 shrink-0" />
              ) : (
                <Play className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isPlaying && !isSegmentPlayback
                  ? 'Pause'
                  : hasAllAudio
                    ? 'Play Full'
                    : 'Voice & Play'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onPlaySegment(activeScene?.index ?? 0)}
              disabled={isGeneratingAudio || isExporting}
              title="Watch only the current segment with synced audio & captions"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-teal-400/50 bg-teal-950/30 text-teal-200 font-semibold text-xs hover:bg-teal-950/60 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer min-h-[40px]"
            >
              {isPlaying && isSegmentPlayback ? (
                <Pause className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Play className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Seg 0{(activeScene?.index ?? 0) + 1}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onReset}
              disabled={isGeneratingAudio || isExporting}
              title="Reset to frame 0"
              aria-label="Reset to frame 0"
              className="p-2.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              title={isMuted ? 'Unmute audio' : 'Mute audio'}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="p-2.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
              className="p-2.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleDownloadStill}
              disabled={isExporting}
              title="Save current frame PNG"
              aria-label="Save current frame PNG"
              className="p-2.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Dedicated Bottom Export / Save MP4 Button */}
        <button
          type="button"
          onClick={onExportVideo}
          disabled={isGeneratingAudio || isExporting}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-700 bg-slate-800/80 text-slate-100 text-xs font-semibold hover:bg-slate-700 transition-colors disabled:opacity-50 cursor-pointer min-h-[40px]"
        >
          {isExporting ? (
            <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
          ) : (
            <Download className="w-4 h-4 text-teal-400" />
          )}
          <span>
            {isExporting
              ? exportStageLabel || `Exporting MP4 (${Math.round(exportProgress * 100)}%)`
              : 'Export & Save MP4 (1080×1920)'}
          </span>
        </button>
      </div>
    </div>
  );
}
