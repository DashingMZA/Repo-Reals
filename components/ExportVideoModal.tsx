'use client';

import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Download, X } from 'lucide-react';
import { FPS } from '@/lib/sendcms-preset';
import { VIDEO_HEIGHT, VIDEO_WIDTH } from '@/lib/video-renderer';

export type ExportModalState =
  | { status: 'closed' }
  | {
      status: 'rendering';
      currentFrame: number;
      totalFrames: number;
      percent: number;
      stageText: string;
    }
  | {
      status: 'complete';
      videoUrl: string;
      downloadUrl: string;
      fileName: string;
      codecLabel: string;
      sizeBytes: number;
      savedOutPath: string | null;
    };

interface ExportVideoModalProps {
  state: ExportModalState;
  onCancelRender: () => void;
  onCloseComplete: () => void;
}

export function ExportVideoModal({
  state,
  onCancelRender,
  onCloseComplete,
}: ExportVideoModalProps) {
  const isOpen = state.status !== 'closed';

  const handleDownloadClick = () => {
    if (state.status !== 'complete') return;
    const a = document.createElement('a');
    a.href = state.downloadUrl;
    a.download = state.fileName;
    a.click();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="export-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          {state.status === 'rendering' && (
            <motion.div
              key="export-rendering-card"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="w-full max-w-[460px] bg-[#0F172A] border border-slate-700/80 rounded-2xl p-6 shadow-2xl flex flex-col gap-4"
            >
              <h2
                className="text-lg font-bold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Rendering {VIDEO_WIDTH}×{VIDEO_HEIGHT} Video
              </h2>

              <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#00D2E6] transition-[width] duration-150 ease-out"
                  style={{ width: `${Math.min(100, Math.max(0, state.percent))}%` }}
                />
              </div>

              <div className="flex items-center justify-between gap-3 text-xs text-slate-300 font-mono tabular-nums">
                <span className="truncate">
                  {state.stageText ||
                    `Rendering frame ${state.currentFrame} of ${state.totalFrames} (${VIDEO_WIDTH}×${VIDEO_HEIGHT})...`}
                </span>
                <span className="text-slate-100 font-semibold shrink-0">{state.percent}%</span>
              </div>

              <button
                type="button"
                onClick={onCancelRender}
                className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700/70 text-slate-100 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel Render
              </button>
            </motion.div>
          )}

          {state.status === 'complete' && (
            <motion.div
              key="export-complete-card"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="w-full max-w-[500px] bg-[#0F172A] border border-slate-700/80 rounded-2xl p-5 sm:p-6 shadow-2xl flex flex-col gap-4 max-h-[92vh]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1 min-w-0">
                  <h2
                    className="text-lg font-bold text-white tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Video Export Complete
                  </h2>
                  <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                    {VIDEO_WIDTH}×{VIDEO_HEIGHT} · {FPS}fps · {state.codecLabel} ·{' '}
                    {(state.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onCloseComplete}
                  aria-label="Close export modal"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center justify-center w-full min-h-0 flex-1">
                <video
                  src={state.videoUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="rounded-xl border border-slate-700/80 bg-black shadow-xl max-h-[54vh] w-auto aspect-[9/16]"
                />
              </div>

              {state.savedOutPath && (
                <p className="text-[11px] font-mono text-teal-300/90 text-center truncate">
                  Saved to {state.savedOutPath}
                </p>
              )}

              <button
                type="button"
                onClick={handleDownloadClick}
                className="w-full py-3.5 px-4 rounded-xl bg-[#00D2E6] hover:bg-[#1de2f5] text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg"
              >
                <Download className="w-4 h-4 stroke-[2.5]" />
                <span>Download .MP4 Video</span>
              </button>
            </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
