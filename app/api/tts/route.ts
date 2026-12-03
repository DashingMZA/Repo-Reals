import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { ttsAi } from '@/lib/gemini';
import { ensureTopicDir, getTopicDir, sanitizeFileId } from '@/lib/out-storage';

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota');
}

async function generateWithModel(
  model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts',
  text: string,
  style: string,
  voiceName: string
): Promise<string> {
  const response = await ttsAi.models.generateContent({
    model,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text,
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
  return base64Audio;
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
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const requestedVoice = typeof body?.voiceName === 'string' ? body.voiceName : 'Kore';
    const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';
    const topicName = typeof body?.topicName === 'string' ? body.topicName.trim() : '';
    const sceneId = typeof body?.sceneId === 'string' ? body.sceneId.trim() : '';
    const force = Boolean(body?.force);
    const style =
      typeof body?.style === 'string' && body.style.trim()
        ? body.style.trim()
        : 'Clear, energetic, articulate software developer narrator in natural English';

    if (!text || text.length > 2000) {
      return NextResponse.json(
        { error: 'Invalid narration text. Must be 1 to 2000 characters.' },
        { status: 400 }
      );
    }

    // Serve disk-cached WAV if already synthesized and not forced
    if (!force && topicName && sceneId) {
      try {
        const safeId = sanitizeFileId(sceneId);
        const cachedPath = path.join(getTopicDir(topicName), 'audio', `${safeId}.wav`);
        const cachedBuf = await fs.readFile(cachedPath);
        if (cachedBuf.length > 44) {
          return NextResponse.json({
            audioBase64: cachedBuf.toString('base64'),
            mimeType: 'audio/wav',
            voiceName,
            cached: true,
          });
        }
      } catch {
        // Cache miss — proceed to Gemini TTS
      }
    }

    let base64Audio = '';
    let modelUsed: string = 'gemini-3.8-flash-lite-tts';

    try {
      base64Audio = await generateWithModel('gemini-3.8-flash-lite-tts', text, style, voiceName);
    } catch (primaryErr) {
      if (!isQuotaError(primaryErr)) {
        throw primaryErr;
      }
      // Try secondary TTS model quota before surfacing 429
      try {
        modelUsed = 'gemini-3.8-flash-tts';
        base64Audio = await generateWithModel('gemini-3.8-flash-tts', text, style, voiceName);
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

    if (topicName && sceneId) {
      const topicDir = await ensureTopicDir(topicName);
      const safeSceneId = sanitizeFileId(sceneId);
      const audioDir = path.join(topicDir, 'audio');
      await fs.mkdir(audioDir, { recursive: true });
      await fs.writeFile(
        path.join(audioDir, `${safeSceneId}.wav`),
        Buffer.from(base64Audio, 'base64')
      );
    }

    return NextResponse.json({
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      voiceName,
      modelUsed,
      cached: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'TTS generation failed';
    console.warn('[api/tts] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
