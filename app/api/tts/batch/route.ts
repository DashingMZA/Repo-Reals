import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { ttsAi } from '@/lib/gemini';
import {
  ensureTopicDir,
  execFileAsync,
  sanitizeFileId,
  sanitizeTopicName,
} from '@/lib/out-storage';
import {
  alignMasterWavToScenes,
  alignSingleWavCaptions,
  getWavDurationSec,
} from '@/lib/audio-align';
import { CaptionTiming } from '@/lib/video-types';

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

interface BatchSceneInput {
  id: string;
  text: string;
  caption?: string;
}

function splitCaptionChunks(caption: string, fallbackNarration: string): string[] {
  const source = (caption || fallbackNarration).trim();
  const chunks = source
    .split('|')
    .map((c) => c.trim())
    .filter(Boolean);
  return chunks.length > 0 ? chunks : [source];
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota');
}

async function generateBatchWav(
  model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts',
  combinedText: string,
  style: string,
  voiceName: string
): Promise<Buffer> {
  const response = await ttsAi.models.generateContent({
    model,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: combinedText,
            speechMetadata: { style },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error(`${model} returned an empty audio payload.`);
  }
  return Buffer.from(base64Audio, 'base64');
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY is not configured in environment secrets.' },
        { status: 500 }
      );
    }

    const body = await req.json();
    const topicName = sanitizeTopicName(String(body?.topicName ?? ''));
    const requestedVoice = typeof body?.voiceName === 'string' ? body.voiceName : 'Kore';
    const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';
    const force = Boolean(body?.force);
    const rawScenes: BatchSceneInput[] = Array.isArray(body?.scenes) ? body.scenes : [];

    if (rawScenes.length === 0 || rawScenes.length > 8) {
      return NextResponse.json({ error: 'Invalid scenes list.' }, { status: 400 });
    }

    const scenes = rawScenes.map((s) => {
      const id = sanitizeFileId(String(s.id ?? ''));
      const text = String(s.text ?? '').trim();
      const captionChunks = splitCaptionChunks(String(s.caption ?? ''), text);
      return { id, text, captionChunks };
    });

    const topicDir = await ensureTopicDir(topicName);
    const audioDir = path.join(topicDir, 'audio');
    await fs.mkdir(audioDir, { recursive: true });
    const masterPath = path.join(audioDir, 'master_full.wav');
    const timingsPath = path.join(audioDir, 'timings.json');

    // Check if all scene WAVs are already cached on disk
    if (!force) {
      try {
        let savedTimings: Record<string, CaptionTiming[]> | null = null;
        try {
          const rawTimings = await fs.readFile(timingsPath, 'utf8');
          const parsed = JSON.parse(rawTimings) as Record<string, CaptionTiming[]>;
          if (
            scenes.every(
              (s) =>
                Array.isArray(parsed[s.id]) && parsed[s.id].length === s.captionChunks.length
            )
          ) {
            savedTimings = parsed;
          }
        } catch {
          savedTimings = null;
        }

        // If timings.json wasn't computed yet, align from existing master_full.wav (no extra TTS call!)
        if (!savedTimings) {
          const masterStat = await fs.stat(masterPath).catch(() => null);
          if (masterStat && masterStat.size > 44) {
            const masterBuf = await fs.readFile(masterPath);
            const totalDur = await getWavDurationSec(masterPath);
            if (totalDur > 1) {
              const aligned = await alignMasterWavToScenes(
                masterBuf,
                masterPath,
                scenes.map((s) => ({
                  id: s.id,
                  narration: s.text,
                  captionChunks: s.captionChunks,
                })),
                totalDur
              );
              for (let i = 0; i < scenes.length; i++) {
                const range = aligned.sceneRangesSec[i];
                await execFileAsync('ffmpeg', [
                  '-y',
                  '-ss',
                  range.startSec.toFixed(3),
                  '-to',
                  range.endSec.toFixed(3),
                  '-i',
                  masterPath,
                  '-c:a',
                  'pcm_s16le',
                  path.join(audioDir, `${scenes[i].id}.wav`),
                ]);
              }
              savedTimings = aligned.captionTimingsByScene;
              await fs.writeFile(timingsPath, JSON.stringify(savedTimings, null, 2), 'utf8');
            }
          }
        }

        const cachedResults: Array<{
          id: string;
          audioBase64: string;
          captionTimings?: CaptionTiming[];
        }> = [];
        for (const s of scenes) {
          const wavPath = path.join(audioDir, `${s.id}.wav`);
          const buf = await fs.readFile(wavPath);
          if (buf.length <= 44) throw new Error('empty');
          if (!savedTimings) {
            savedTimings = savedTimings || {};
            savedTimings[s.id] = await alignSingleWavCaptions(
              buf,
              wavPath,
              s.text,
              s.captionChunks
            );
          }
          cachedResults.push({
            id: s.id,
            audioBase64: buf.toString('base64'),
            captionTimings: savedTimings?.[s.id],
          });
        }
        if (savedTimings) {
          await fs.writeFile(timingsPath, JSON.stringify(savedTimings, null, 2), 'utf8');
        }
        return NextResponse.json({
          scenes: cachedResults,
          captionTimingsByScene: savedTimings ?? {},
          cached: true,
          voiceName,
        });
      } catch {
        // Not all scenes cached — synthesize in 1 single API call
      }
    }

    // Combine scenes with clean pause cues so 1 single Gemini TTS request voices all 6 scenes
    const combinedText = scenes.map((s) => s.text).join('\n\n...\n\n');
    const style =
      'Clear, energetic, articulate software developer narrator in natural English. Leave a crisp 0.7-second silent pause between each paragraph.';

    let masterWav: Buffer;
    let modelUsed = 'gemini-3.8-flash-lite-tts';

    try {
      masterWav = await generateBatchWav('gemini-3.8-flash-lite-tts', combinedText, style, voiceName);
    } catch (primaryErr) {
      if (!isQuotaError(primaryErr)) {
        throw primaryErr;
      }
      try {
        modelUsed = 'gemini-3.8-flash-tts';
        masterWav = await generateBatchWav('gemini-3.8-flash-tts', combinedText, style, voiceName);
      } catch (fallbackErr) {
        if (isQuotaError(fallbackErr)) {
          return NextResponse.json(
            {
              code: 'QUOTA_EXCEEDED',
              error:
                'Gemini TTS Free Tier daily quota reached. Select a billing-enabled API key in Settings > Secrets to increase your quota, or preview the video with SFX.',
            },
            { status: 429 }
          );
        }
        throw fallbackErr;
      }
    }

    await fs.writeFile(masterPath, masterWav);
    const totalDur = await getWavDurationSec(masterPath);

    // Align exact spoken scene boundaries + per-chunk caption timings using audio + silence snapping
    const aligned = await alignMasterWavToScenes(
      masterWav,
      masterPath,
      scenes.map((s) => ({
        id: s.id,
        narration: s.text,
        captionChunks: s.captionChunks,
      })),
      totalDur
    );

    const ranges = aligned.sceneRangesSec;
    const outputScenes: Array<{
      id: string;
      audioBase64: string;
      captionTimings: CaptionTiming[];
    }> = [];

    for (let i = 0; i < scenes.length; i++) {
      const startSec = ranges[i].startSec;
      const endSec = ranges[i].endSec;
      const scenePath = path.join(audioDir, `${scenes[i].id}.wav`);
      await execFileAsync('ffmpeg', [
        '-y',
        '-ss',
        startSec.toFixed(3),
        '-to',
        endSec.toFixed(3),
        '-i',
        masterPath,
        '-c:a',
        'pcm_s16le',
        scenePath,
      ]);
      const buf = await fs.readFile(scenePath);
      outputScenes.push({
        id: scenes[i].id,
        audioBase64: buf.toString('base64'),
        captionTimings: aligned.captionTimingsByScene[scenes[i].id] || [],
      });
    }

    await fs.writeFile(
      timingsPath,
      JSON.stringify(aligned.captionTimingsByScene, null, 2),
      'utf8'
    );

    const mp3Path = path.join(topicDir, 'voice.mp3');
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      masterPath,
      '-c:a',
      'libmp3lame',
      '-q:a',
      '2',
      mp3Path,
    ]);

    return NextResponse.json({
      scenes: outputScenes,
      captionTimingsByScene: aligned.captionTimingsByScene,
      cached: false,
      modelUsed,
      voiceName,
      mp3Saved: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Batch TTS generation failed';
    console.warn('[api/tts/batch] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
