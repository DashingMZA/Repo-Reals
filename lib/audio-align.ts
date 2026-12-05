import { Type } from '@google/genai';
import { ai } from './gemini';
import { execFileAsync } from './out-storage';
import { CaptionTiming } from './video-types';

export interface SilenceInterval {
  start: number;
  end: number;
  mid: number;
  dur: number;
}

export interface SceneAlignInput {
  id: string;
  narration: string;
  captionChunks: string[];
}

export interface AlignedSceneResult {
  sceneRangesSec: Array<{ startSec: number; endSec: number }>;
  splitBoundariesSec: number[]; // legacy monotonic boundaries
  captionTimingsByScene: Record<string, CaptionTiming[]>;
}

export async function getWavDurationSec(wavPath: string): Promise<number> {
  const { stderr } = await execFileAsync('ffmpeg', ['-i', wavPath, '-f', 'null', '-']).catch(
    (e: { stderr?: string }) => ({ stderr: e.stderr || '' })
  );
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

export async function detectSilenceIntervals(
  wavPath: string,
  noiseDb = -34,
  minDur = 0.2
): Promise<SilenceInterval[]> {
  const { stderr } = await execFileAsync('ffmpeg', [
    '-i',
    wavPath,
    '-af',
    `silencedetect=noise=${noiseDb}dB:d=${minDur}`,
    '-f',
    'null',
    '-',
  ]).catch((e: { stderr?: string }) => ({ stderr: e.stderr || '' }));

  const points: SilenceInterval[] = [];
  const regex = /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(stderr)) !== null) {
    const end = parseFloat(m[1]);
    const dur = parseFloat(m[2]);
    const start = Math.max(0, end - dur);
    points.push({ start, end, dur, mid: start + dur / 2 });
  }
  return points;
}

function buildWeightedCaptionTimings(
  chunks: string[],
  speechStartSec: number,
  speechEndSec: number
): CaptionTiming[] {
  if (chunks.length === 0) return [];
  const dur = Math.max(0.4, speechEndSec - speechStartSec);
  const weights = chunks.map((c) => Math.max(1, c.length + 5 * (c.match(/\d/g)?.length ?? 0)));
  const total = weights.reduce((a, b) => a + b, 0);
  let cursor = speechStartSec;
  return weights.map((w, idx) => {
    const slice = (w / total) * dur;
    const startSec = Number(cursor.toFixed(3));
    cursor += slice;
    const endSec = idx === weights.length - 1 ? Number(speechEndSec.toFixed(3)) : Number(cursor.toFixed(3));
    return { startSec, endSec };
  });
}

function normalizeChunkTimings(
  rawChunks: Array<{ startSec?: number; endSec?: number }> | undefined,
  expectedCount: number,
  sliceStartSec: number,
  sliceDurationSec: number
): CaptionTiming[] {
  if (expectedCount === 0) return [];
  if (!Array.isArray(rawChunks) || rawChunks.length !== expectedCount) {
    return buildWeightedCaptionTimings(
      Array.from({ length: expectedCount }, (_, i) => String(i + 1)),
      0,
      sliceDurationSec
    );
  }

  // Convert global timestamps from master WAV into relative timestamps inside this scene WAV
  const mapped: CaptionTiming[] = [];
  let prevEnd = 0;
  for (let i = 0; i < expectedCount; i++) {
    const rawStart = Number(rawChunks[i]?.startSec ?? 0);
    const rawEnd = Number(rawChunks[i]?.endSec ?? rawStart + 0.5);
    const relStart = Math.max(prevEnd, Math.min(sliceDurationSec - 0.15, rawStart - sliceStartSec));
    const relEnd = Math.max(relStart + 0.12, Math.min(sliceDurationSec, rawEnd - sliceStartSec));
    mapped.push({
      startSec: Number(relStart.toFixed(3)),
      endSec: Number(relEnd.toFixed(3)),
    });
    prevEnd = relStart + 0.08;
  }

  // Validate sanity: must advance across at least 35% of the scene
  const span = mapped[mapped.length - 1].endSec - mapped[0].startSec;
  if (span < Math.min(1.0, sliceDurationSec * 0.3)) {
    return buildWeightedCaptionTimings(
      Array.from({ length: expectedCount }, (_, i) => String(i + 1)),
      0,
      sliceDurationSec
    );
  }
  return mapped;
}

/**
 * Aligns a multi-scene master WAV against the spoken text and caption chunks
 * using Gemini 2.5/4 multimodal audio timestamp extraction + ffmpeg silence snapping.
 */
export async function alignMasterWavToScenes(
  wavBuffer: Buffer,
  wavPath: string,
  scenes: SceneAlignInput[],
  totalDur: number
): Promise<AlignedSceneResult> {
  // Run acoustic silence detection at two thresholds so we have clean pause candidates
  const [strongSilences, gentleSilences] = await Promise.all([
    detectSilenceIntervals(wavPath, -34, 0.24),
    detectSilenceIntervals(wavPath, -29, 0.14),
  ]);
  const allSilences = strongSilences.length >= scenes.length - 1 ? strongSilences : gentleSilences;

  // Fallback proportional boundary estimator
  const wordCounts = scenes.map((s) => Math.max(1, s.narration.split(/\s+/).filter(Boolean).length));
  const totalWords = wordCounts.reduce((a, b) => a + b, 0);
  const proportionalBoundaries: number[] = [0];
  let wordAcc = 0;
  for (let i = 0; i < scenes.length - 1; i++) {
    wordAcc += wordCounts[i];
    proportionalBoundaries.push((wordAcc / totalWords) * totalDur);
  }
  proportionalBoundaries.push(totalDur);

  type GeminiAlignedScene = {
    id?: string;
    startSec?: number;
    endSec?: number;
    chunks?: Array<{ startSec?: number; endSec?: number }>;
  };

  let geminiScenes: GeminiAlignedScene[] | null = null;

  if (process.env.GEMINI_API_KEY && wavBuffer.length < 18 * 1024 * 1024) {
    try {
      const promptPayload = scenes.map((s, idx) => ({
        index: idx,
        id: s.id,
        narration: s.narration,
        captionChunks: s.captionChunks.map((c, ci) => `[${ci}] ${c}`),
      }));

      const resp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/wav',
                  data: wavBuffer.toString('base64'),
                },
              },
              {
                text: [
                  `Listen carefully to this ${totalDur.toFixed(2)}-second spoken English narration audio.`,
                  'Find the EXACT timestamps (in seconds from 0.0 to the end of the audio) where each of the following ordered scenes starts and ends, and where each numbered caption chunk within each scene begins and finishes being spoken.',
                  'CRITICAL: Listen to the actual words spoken in the audio — do NOT estimate proportionally. Return exact second offsets matching when those exact words are heard.',
                  '',
                  JSON.stringify(promptPayload),
                ].join('\n'),
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'You are a precision audio-to-text forced aligner. Listen to the WAV audio and return exact timestamps in seconds for every scene and every caption chunk.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    startSec: { type: Type.NUMBER },
                    endSec: { type: Type.NUMBER },
                    chunks: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          startSec: { type: Type.NUMBER },
                          endSec: { type: Type.NUMBER },
                        },
                        required: ['startSec', 'endSec'],
                      },
                    },
                  },
                  required: ['id', 'startSec', 'endSec', 'chunks'],
                },
              },
            },
            required: ['scenes'],
          },
        },
      });

      const parsed = JSON.parse(resp.text ?? '{}') as { scenes?: GeminiAlignedScene[] };
      if (Array.isArray(parsed.scenes) && parsed.scenes.length === scenes.length) {
        geminiScenes = parsed.scenes;
      }
    } catch (err) {
      console.warn('[audio-align] gemini-4-hydrogen alignment fallback:', err);
    }
  }

  // Compute clean cut boundaries between scenes snapped to detected acoustic silence
  const splitBoundariesSec: number[] = [0];
  const boundarySilences: Array<SilenceInterval | null> = [];
  let prevCut = 0;

  for (let i = 1; i < scenes.length; i++) {
    const gPrev = geminiScenes?.[i - 1];
    const gCurr = geminiScenes?.[i];
    let targetCut = proportionalBoundaries[i];

    if (
      gPrev &&
      gCurr &&
      typeof gPrev.endSec === 'number' &&
      typeof gCurr.startSec === 'number' &&
      gCurr.startSec > prevCut + 1.0 &&
      gCurr.startSec < totalDur - 0.8
    ) {
      targetCut =
        gCurr.startSec >= gPrev.endSec
          ? (gPrev.endSec + gCurr.startSec) / 2
          : gCurr.startSec;
    }

    const searchRadius = geminiScenes ? 1.1 : 2.2;
    const candidates = allSilences.filter(
      (s) => s.mid > prevCut + 1.0 && s.mid < totalDur - 1.0 && Math.abs(s.mid - targetCut) <= searchRadius
    );

    let bestSilence: SilenceInterval | null = null;
    let chosenCut = targetCut;
    if (candidates.length > 0) {
      candidates.sort((a, b) => Math.abs(a.mid - targetCut) - Math.abs(b.mid - targetCut));
      bestSilence = candidates[0];
      chosenCut = bestSilence.mid;
    }

    const maxAllowed = totalDur - (scenes.length - i) * 1.0;
    chosenCut = Math.max(prevCut + 1.0, Math.min(maxAllowed, chosenCut));
    splitBoundariesSec.push(Number(chosenCut.toFixed(3)));
    boundarySilences.push(bestSilence);
    prevCut = chosenCut;
  }
  splitBoundariesSec.push(Number(totalDur.toFixed(3)));

  // Build trimmed speech-only ranges [startSec, endSec] per scene so dead pauses aren't baked inside WAVs
  const leadSilence = allSilences.find((s) => s.start < 0.08 && s.end < 2.0);
  const trailSilence = [...allSilences].reverse().find((s) => s.end > totalDur - 0.12 && s.start > totalDur - 2.0);

  const sceneRangesSec: Array<{ startSec: number; endSec: number }> = [];
  for (let i = 0; i < scenes.length; i++) {
    let startSec = splitBoundariesSec[i];
    let endSec = splitBoundariesSec[i + 1];

    if (i === 0 && leadSilence) {
      startSec = Math.max(0, leadSilence.end - 0.04);
    } else if (i > 0 && boundarySilences[i - 1]) {
      const s = boundarySilences[i - 1]!;
      startSec = Math.max(splitBoundariesSec[i - 1] + 0.6, s.end - 0.04);
    }

    if (i < scenes.length - 1 && boundarySilences[i]) {
      const s = boundarySilences[i]!;
      endSec = Math.min(splitBoundariesSec[i + 1], Math.max(startSec + 0.8, s.start + 0.08));
    } else if (i === scenes.length - 1 && trailSilence && trailSilence.start > startSec + 0.8) {
      endSec = Math.min(totalDur, trailSilence.start + 0.08);
    }

    endSec = Math.max(startSec + 0.8, endSec);
    sceneRangesSec.push({
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
    });
  }

  const captionTimingsByScene: Record<string, CaptionTiming[]> = {};
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const sliceStart = sceneRangesSec[i].startSec;
    const sliceEnd = sceneRangesSec[i].endSec;
    const sliceDur = Math.max(0.5, sliceEnd - sliceStart);
    const gScene = geminiScenes?.[i];

    if (gScene?.chunks && gScene.chunks.length === s.captionChunks.length) {
      captionTimingsByScene[s.id] = normalizeChunkTimings(
        gScene.chunks,
        s.captionChunks.length,
        sliceStart,
        sliceDur
      );
    } else {
      captionTimingsByScene[s.id] = buildWeightedCaptionTimings(s.captionChunks, 0, sliceDur);
    }
  }

  return {
    sceneRangesSec,
    splitBoundariesSec,
    captionTimingsByScene,
  };
}

/**
 * Aligns a single re-voiced scene WAV against its caption chunks.
 */
export async function alignSingleWavCaptions(
  wavBuffer: Buffer,
  wavPath: string,
  narration: string,
  captionChunks: string[]
): Promise<CaptionTiming[]> {
  if (captionChunks.length === 0) return [];
  const dur = Math.max(0.5, await getWavDurationSec(wavPath));

  if (process.env.GEMINI_API_KEY && wavBuffer.length < 10 * 1024 * 1024) {
    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/wav',
                  data: wavBuffer.toString('base64'),
                },
              },
              {
                text: [
                  `Listen to this ${dur.toFixed(2)}-second spoken English audio clip.`,
                  `Narration: "${narration}"`,
                  'Return exact startSec and endSec timestamps for each numbered caption chunk in order:',
                  JSON.stringify(captionChunks.map((c, idx) => `[${idx}] ${c}`)),
                ].join('\n'),
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'Return exact spoken startSec and endSec timestamps for every chunk in the audio clip.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              chunks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    startSec: { type: Type.NUMBER },
                    endSec: { type: Type.NUMBER },
                  },
                  required: ['startSec', 'endSec'],
                },
              },
            },
            required: ['chunks'],
          },
        },
      });

      const parsed = JSON.parse(resp.text ?? '{}') as {
        chunks?: Array<{ startSec?: number; endSec?: number }>;
      };
      if (Array.isArray(parsed.chunks) && parsed.chunks.length === captionChunks.length) {
        return normalizeChunkTimings(parsed.chunks, captionChunks.length, 0, dur);
      }
    } catch (err) {
      console.warn('[audio-align] single-scene alignment fallback:', err);
    }
  }

  return buildWeightedCaptionTimings(captionChunks, 0, dur);
}
