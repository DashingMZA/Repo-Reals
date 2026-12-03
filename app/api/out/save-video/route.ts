import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import {
  ensureTopicDir,
  execFileAsync,
  sanitizeFileId,
  sanitizeTopicName,
} from '@/lib/out-storage';

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const rawTopic = String(formData.get('topicName') ?? '');
    const topicName = sanitizeTopicName(rawTopic);
    const file = formData.get('video');

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: 'Missing rendered video chunk.' }, { status: 400 });
    }

    const chunkIndex = Number(formData.get('chunkIndex') ?? 0);
    const totalChunks = Number(formData.get('totalChunks') ?? 1);
    const uploadId = sanitizeFileId(String(formData.get('uploadId') ?? 'single'));

    if (
      !Number.isInteger(chunkIndex) ||
      !Number.isInteger(totalChunks) ||
      totalChunks < 1 ||
      totalChunks > 200 ||
      chunkIndex < 0 ||
      chunkIndex >= totalChunks
    ) {
      return NextResponse.json({ error: 'Invalid chunk metadata.' }, { status: 400 });
    }

    const topicDir = await ensureTopicDir(topicName);
    const tempWebmPath = path.join(topicDir, `video-${uploadId}.webm`);
    const mp4Path = path.join(topicDir, 'video.mp4');

    const chunkBuf = Buffer.from(await file.arrayBuffer());
    if (chunkIndex === 0) {
      await fs.writeFile(tempWebmPath, chunkBuf);
    } else {
      await fs.appendFile(tempWebmPath, chunkBuf);
    }

    // If more chunks remain, acknowledge this chunk without transcoding yet
    if (chunkIndex < totalChunks - 1) {
      return NextResponse.json({
        ok: true,
        chunkReceived: chunkIndex,
        totalChunks,
        complete: false,
      });
    }

    // Final chunk received — transcode assembled WebM to H.264/AAC MP4
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      tempWebmPath,
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-movflags',
      '+faststart',
      mp4Path,
    ]);

    await fs.unlink(tempWebmPath).catch(() => undefined);
    const stat = await fs.stat(mp4Path);

    return NextResponse.json({
      ok: true,
      complete: true,
      relativePath: `out/repo-research/${topicName}/video.mp4`,
      sizeBytes: stat.size,
      downloadUrl: `/api/out/file?topic=${encodeURIComponent(topicName)}&name=video.mp4`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save video.mp4';
    console.warn('[api/out/save-video] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
