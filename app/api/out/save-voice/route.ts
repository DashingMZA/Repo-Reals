import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import {
  ensureTopicDir,
  execFileAsync,
  sanitizeFileId,
  sanitizeTopicName,
} from '@/lib/out-storage';

interface SceneVoiceInput {
  id: string;
  audioBase64?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const topicName = sanitizeTopicName(String(body?.topicName ?? ''));
    const scenes: SceneVoiceInput[] = Array.isArray(body?.scenes) ? body.scenes : [];

    if (scenes.length === 0) {
      return NextResponse.json({ error: 'No scenes supplied.' }, { status: 400 });
    }

    const topicDir = await ensureTopicDir(topicName);
    const audioDir = path.join(topicDir, 'audio');
    await fs.mkdir(audioDir, { recursive: true });

    const wavPaths: string[] = [];
    for (const s of scenes) {
      const safeId = sanitizeFileId(String(s.id ?? ''));
      const wavPath = path.join(audioDir, `${safeId}.wav`);
      if (typeof s.audioBase64 === 'string' && s.audioBase64.length > 0) {
        await fs.writeFile(wavPath, Buffer.from(s.audioBase64, 'base64'));
      }
      await fs.access(wavPath);
      wavPaths.push(wavPath);
    }

    const mp3Path = path.join(topicDir, 'voice.mp3');
    const inputArgs = wavPaths.flatMap((p) => ['-i', p]);
    const filterInputs = wavPaths.map((_, idx) => `[${idx}:a]`).join('');
    const filterComplex = `${filterInputs}concat=n=${wavPaths.length}:v=0:a=1[outa]`;

    await execFileAsync('ffmpeg', [
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterComplex,
      '-map',
      '[outa]',
      '-c:a',
      'libmp3lame',
      '-q:a',
      '2',
      mp3Path,
    ]);

    const stat = await fs.stat(mp3Path);

    return NextResponse.json({
      ok: true,
      relativePath: `out/repo-research/${topicName}/voice.mp3`,
      sizeBytes: stat.size,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save voice.mp3';
    console.error('[api/out/save-voice] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
