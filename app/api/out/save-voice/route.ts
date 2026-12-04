import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import {
  ensureTopicDir,
  execFileAsync,
  sanitizeFileId,
  sanitizeTopicName,
} from '@/lib/out-storage';

interface SceneAudioPayload {
  id: string;
  audioBase64: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const topicName = sanitizeTopicName(String(body?.topicName ?? ''));
    const scenes: SceneAudioPayload[] = Array.isArray(body?.scenes) ? body.scenes : [];
    if (scenes.length === 0 || scenes.length > 8) {
      return NextResponse.json({ error: 'Invalid scenes list.' }, { status: 400 });
    }

    const topicDir = await ensureTopicDir(topicName);
    const audioDir = path.join(topicDir, 'audio');
    await fs.mkdir(audioDir, { recursive: true });

    const wavPaths: string[] = [];
    for (const scene of scenes) {
      const id = sanitizeFileId(String(scene.id ?? ''));
      const b64 = String(scene.audioBase64 ?? '');
      if (!b64) continue;
      const wavPath = path.join(audioDir, `${id}.wav`);
      await fs.writeFile(wavPath, Buffer.from(b64, 'base64'));
      wavPaths.push(wavPath);
    }

    if (wavPaths.length === 0) {
      return NextResponse.json({ error: 'No WAV payloads provided.' }, { status: 400 });
    }

    const concatListPath = path.join(audioDir, 'concat_list.txt');
    const listContent = wavPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
    await fs.writeFile(concatListPath, listContent, 'utf8');

    const mp3Path = path.join(topicDir, 'voice.mp3');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatListPath,
      '-c:a',
      'libmp3lame',
      '-q:a',
      '2',
      mp3Path,
    ]);
    await fs.unlink(concatListPath).catch(() => undefined);

    const stat = await fs.stat(mp3Path);
    return NextResponse.json({
      ok: true,
      relativePath: `out/repo-research/${topicName}/voice.mp3`,
      sizeBytes: stat.size,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save voice.mp3';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
