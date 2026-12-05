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
    const topicName = sanitizeTopicName(String(formData.get('topicName') ?? ''));
    const uploadId = sanitizeFileId(String(formData.get('uploadId') ?? 'default'));
    const chunkIndex = Math.max(0, Number(formData.get('chunkIndex') ?? 0));
    const totalChunks = Math.max(1, Number(formData.get('totalChunks') ?? 1));
    const format = String(formData.get('format') ?? 'webm').toLowerCase();
    const file = formData.get('video');

    if (!(file instanceof Blob)) {
      return NextResponse.json({ error: 'Missing video upload payload.' }, { status: 400 });
    }

    const topicDir = await ensureTopicDir(topicName);
    const tmpDir = path.join(topicDir, `.upload_${uploadId}`);
    await fs.mkdir(tmpDir, { recursive: true });

    const chunkBuf = Buffer.from(await file.arrayBuffer());
    const chunkPath = path.join(tmpDir, `chunk_${String(chunkIndex).padStart(4, '0')}`);
    await fs.writeFile(chunkPath, chunkBuf);

    if (chunkIndex < totalChunks - 1) {
      return NextResponse.json({ ok: true, chunkIndex, partial: true });
    }

    const chunks: Buffer[] = [];
    for (let i = 0; i < totalChunks; i++) {
      const part = await fs.readFile(path.join(tmpDir, `chunk_${String(i).padStart(4, '0')}`));
      chunks.push(part);
    }

    const isMp4Input = format === 'mp4' || (file instanceof File && file.name.toLowerCase().endsWith('.mp4'));
    const mp4Path = path.join(topicDir, 'video.mp4');

    if (isMp4Input) {
      const mergedMp4Path = path.join(tmpDir, 'merged.mp4');
      await fs.writeFile(mergedMp4Path, Buffer.concat(chunks));
      try {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i',
          mergedMp4Path,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          mp4Path,
        ]);
      } catch {
        await fs.copyFile(mergedMp4Path, mp4Path);
      }
    } else {
      const mergedWebmPath = path.join(tmpDir, 'merged.webm');
      await fs.writeFile(mergedWebmPath, Buffer.concat(chunks));
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        mergedWebmPath,
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-r',
        '30',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        mp4Path,
      ]);
    }

    const stat = await fs.stat(mp4Path);
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);

    return NextResponse.json({
      ok: true,
      relativePath: `out/repo-research/${topicName}/video.mp4`,
      downloadUrl: `/api/out/file?topic=${encodeURIComponent(topicName)}&name=video.mp4`,
      sizeBytes: stat.size,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save video.mp4';
    console.error('[api/out/save-video] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
