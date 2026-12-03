'use client';

import React, { useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Download,
  Camera,
  Loader2,
} from 'lucide-react';
import { RepoVideoProject } from '@/lib/video-types';
import {
  LoadedMedia,
  TimelinePlan,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  renderVideoFrame,
} from '@/lib/video-renderer';
import { FPS } from '@/lib/sendcms-preset';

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
  channelName: string;
  hasAllAudio: boolean;
  onTogglePlay: () => void;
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
  channelName,
  hasAllAudio,
  onTogglePlay,
  onSeekFrame,
  onReset,
  onToggleMute,
  onExportVideo,
  mediaRef,
}: VideoPreviewStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderVideoFrame(ctx, project, timeline, currentFrame, channelName, mediaRef.current);
  }, [project, timeline, currentFrame, channelName, mediaRef]);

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
    <div className="flex flex-col items-center justify-between h-full w-full gap-4">
      {/* 9:16 Vertical Canvas Frame */}
      <div className="relative flex items-center justify-center w-full flex-1 min-h-0">
        <div
          className="relative rounded-2xl overflow-hidden border border-slate-700/70 bg-[#070e19] shadow-2xl"
          style={{
            aspectRatio: '9 / 16',
            height: 'min(68vh, 660px)',
            maxWidth: '100%',
          }}
        >
          <canvas
            ref={canvasRef}
            width={VIDEO_WIDTH}
            height={VIDEO_HEIGHT}
            className="w-full h-full block"
          />

          {(isGeneratingAudio || isExporting) && (
            <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center px-6 text-center gap-3">
              <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
              <p className="text-sm font-semibold text-slate-100">
                {isExporting
                  ? `Rendering 1080x1920 Video (${Math.round(exportProgress * 100)}%)`
                  : audioProgressLabel || 'Synthesizing English Voiceover...'}
              </p>
              <p className="text-xs text-slate-400 max-w-xs">
                {isExporting
                  ? 'Mixing 30fps frames with Gemini TTS narration and Web Audio SFX.'
                  : 'Generating 24kHz WAV narration per scene via Gemini TTS.'}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Transport & Scrubber Bar */}
      <div className="w-full max-w-[440px] bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="font-mono tabular-nums text-slate-200">
            Scene 0{(activeScene?.index ?? 0) + 1} / 0{project.scenes.length}
          </span>
          <span className="font-mono tabular-nums">
            {currentSec}s / {totalSec}s · 1080x1920 · 30fps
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

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={isGeneratingAudio || isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-400 text-slate-950 font-semibold text-xs hover:bg-teal-300 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {isPlaying ? 'Pause' : hasAllAudio ? 'Play Video' : 'Generate Voice & Play'}
            </button>

            <button
              type="button"
              onClick={onReset}
              disabled={isGeneratingAudio || isExporting}
              title="Reset to frame 0"
              aria-label="Reset to frame 0"
              className="p-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              title={isMuted ? 'Unmute audio' : 'Mute audio'}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="p-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadStill}
              disabled={isExporting}
              title="Save current frame PNG"
              aria-label="Save current frame PNG"
              className="p-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onExportVideo}
              disabled={isGeneratingAudio || isExporting}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800/70 text-slate-100 text-xs font-medium hover:bg-slate-700 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Save WebM
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
