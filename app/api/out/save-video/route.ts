import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import {
  ensureTopicDir,
  execFileAsync,
  sanitizeTopicName,
} from '@/lib/out-storage';

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const rawTopic = String(formData.get('topicName') ?? '');
    const topicName = sanitizeTopicName(rawTopic);
    const file = formData.get('video');

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: 'Missing rendered video file.' }, { status: 400 });
    }

    const topicDir = await ensureTopicDir(topicName);
    const tempWebmPath = path.join(topicDir, 'video.webm');
    const mp4Path = path.join(topicDir, 'video.mp4');

    const arrayBuffer = await file.arrayBuffer();
    await fs.writeFile(tempWebmPath, Buffer.from(arrayBuffer));

    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      tempWebmPath,
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      mp4Path,
    ]);

    await fs.unlink(tempWebmPath).catch(() => undefined);
    const stat = await fs.stat(mp4Path);

    return NextResponse.json({
      ok: true,
      relativePath: `out/repo-research/${topicName}/video.mp4`,
      sizeBytes: stat.size,
      downloadUrl: `/api/out/file?topic=${encodeURIComponent(topicName)}&name=video.mp4`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save video.mp4';
    console.error('[api/out/save-video] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
