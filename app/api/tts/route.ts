import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { ttsAi } from '@/lib/gemini';
import { ensureTopicDir, sanitizeFileId } from '@/lib/out-storage';

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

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

    const response = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text,
              speechMetadata: {
                style,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      return NextResponse.json(
        { error: 'Gemini TTS returned an empty audio payload.' },
        { status: 502 }
      );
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

    // Unary Gemini 3.8 TTS returns a complete 24kHz mono 16-bit WAV file (with RIFF header)
    return NextResponse.json({
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      voiceName,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'TTS generation failed';
    console.error('[api/tts] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
