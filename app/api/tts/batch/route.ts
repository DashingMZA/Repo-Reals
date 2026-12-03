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

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

interface BatchSceneInput {
  id: string;
  text: string;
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

async function getWavDurationSec(wavPath: string): Promise<number> {
  const { stderr } = await execFileAsync('ffmpeg', ['-i', wavPath, '-f', 'null', '-']).catch(
    (e: { stderr?: string }) => ({ stderr: e.stderr || '' })
  );
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

async function detectSilenceMidpoints(wavPath: string): Promise<Array<{ mid: number; dur: number }>> {
  const { stderr } = await execFileAsync('ffmpeg', [
    '-i',
    wavPath,
    '-af',
    'silencedetect=noise=-36dB:d=0.32',
    '-f',
    'null',
    '-',
  ]).catch((e: { stderr?: string }) => ({ stderr: e.stderr || '' }));

  const points: Array<{ mid: number; dur: number }> = [];
  const regex = /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(stderr)) !== null) {
    const end = parseFloat(m[1]);
    const dur = parseFloat(m[2]);
    const mid = Math.max(0, end - dur / 2);
    points.push({ mid, dur });
  }
  return points;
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

    const scenes = rawScenes.map((s) => ({
      id: sanitizeFileId(String(s.id ?? '')),
      text: String(s.text ?? '').trim(),
    }));

    const topicDir = await ensureTopicDir(topicName);
    const audioDir = path.join(topicDir, 'audio');
    await fs.mkdir(audioDir, { recursive: true });

    // Check if all scene WAVs are already cached on disk
    if (!force) {
      try {
        const cachedResults: Array<{ id: string; audioBase64: string }> = [];
        for (const s of scenes) {
          const buf = await fs.readFile(path.join(audioDir, `${s.id}.wav`));
          if (buf.length <= 44) throw new Error('empty');
          cachedResults.push({ id: s.id, audioBase64: buf.toString('base64') });
        }
        return NextResponse.json({
          scenes: cachedResults,
          cached: true,
          voiceName,
        });
      } catch {
        // Not all scenes cached — synthesize in 1 single API call
      }
    }

    // Combine scenes with distinct pause cues so 1 single Gemini TTS request voices all 6 scenes
    const combinedText = scenes.map((s) => s.text).join('\n\n... ... ...\n\n');
    const style =
      'Clear, energetic, articulate software developer narrator in natural English. Leave a crisp half-second pause at each paragraph break.';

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

    const masterPath = path.join(audioDir, 'master_full.wav');
    await fs.writeFile(masterPath, masterWav);

    const totalDur = await getWavDurationSec(masterPath);
    const neededSplits = scenes.length - 1;
    let splitTimes: number[] = [];

    if (neededSplits > 0 && totalDur > 1) {
      const silences = await detectSilenceMidpoints(masterPath);
      const interiorSilences = silences.filter((s) => s.mid > 1.2 && s.mid < totalDur - 1.2);

      // Compute target proportional timestamps by word count
      const wordCounts = scenes.map((s) => Math.max(1, s.text.split(/\s+/).length));
      const totalWords = wordCounts.reduce((a, b) => a + b, 0);
      const targets: number[] = [];
      let acc = 0;
      for (let i = 0; i < neededSplits; i++) {
        acc += wordCounts[i];
        targets.push((acc / totalWords) * totalDur);
      }

      // Snap each proportional target to the nearest detected silence midpoint within +-2.5s
      let lastChosen = 0;
      splitTimes = targets.map((target) => {
        const candidates = interiorSilences.filter(
          (s) => s.mid > lastChosen + 1.0 && Math.abs(s.mid - target) <= 2.5
        );
        if (candidates.length > 0) {
          candidates.sort((a, b) => Math.abs(a.mid - target) - Math.abs(b.mid - target));
          lastChosen = candidates[0].mid;
          return candidates[0].mid;
        }
        const fallback = Math.max(lastChosen + 1.0, target);
        lastChosen = fallback;
        return fallback;
      });
    }

    // Slice master WAV into per-scene WAV files and save voice.mp3
    const boundaries = [0, ...splitTimes, totalDur];
    const outputScenes: Array<{ id: string; audioBase64: string }> = [];

    for (let i = 0; i < scenes.length; i++) {
      const startSec = boundaries[i];
      const endSec = boundaries[i + 1];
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
      outputScenes.push({ id: scenes[i].id, audioBase64: buf.toString('base64') });
    }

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
