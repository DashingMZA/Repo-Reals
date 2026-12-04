import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { getTopicDir, sanitizeFileId, sanitizeTopicName } from '@/lib/out-storage';

const TOP_LEVEL_FILES = new Set([
  'facts.md',
  'meta.json',
  'README.md',
  'project.json',
  'voice.mp3',
  'video.mp4',
  'owner.png',
  'card.png',
]);

const CONTENT_TYPES: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.wav': 'audio/wav',
};

export async function GET(req: NextRequest) {
  try {
    const topicParam = req.nextUrl.searchParams.get('topic') ?? '';
    const nameParam = req.nextUrl.searchParams.get('name');
    const topicName = sanitizeTopicName(topicParam);
    const topicDir = getTopicDir(topicName);

    if (!nameParam) {
      const files = await Promise.all(
        ['facts.md', 'meta.json', 'README.md', 'voice.mp3', 'video.mp4'].map(async (name) => {
          try {
            const stat = await fs.stat(path.join(topicDir, name));
            return { name, exists: stat.isFile() && stat.size > 0, sizeBytes: stat.size };
          } catch {
            return { name, exists: false, sizeBytes: 0 };
          }
        })
      );

      let cachedScenes: string[] = [];
      const audioDir = path.join(topicDir, 'audio');
      try {
        const entries = await fs.readdir(audioDir);
        cachedScenes = entries
          .filter((e) => e.endsWith('.wav') && e !== 'master_full.wav')
          .map((e) => e.replace(/\.wav$/, ''));
      } catch {
        cachedScenes = [];
      }

      let captionTimings: Record<string, Array<{ startSec: number; endSec: number }>> | null = null;
      try {
        const raw = await fs.readFile(path.join(audioDir, 'timings.json'), 'utf8');
        captionTimings = JSON.parse(raw) as Record<
          string,
          Array<{ startSec: number; endSec: number }>
        >;
      } catch {
        captionTimings = null;
      }

      return NextResponse.json({
        topicName,
        files,
        cachedScenes,
        captionTimings,
      });
    }

    const cleanName = nameParam.trim();
    let targetPath = '';

    if (cleanName === 'audio/timings.json') {
      targetPath = path.join(topicDir, 'audio', 'timings.json');
    } else if (cleanName.startsWith('audio/') && cleanName.endsWith('.wav')) {
      const sceneId = sanitizeFileId(cleanName.slice('audio/'.length, -'.wav'.length));
      targetPath = path.join(topicDir, 'audio', `${sceneId}.wav`);
    } else if (TOP_LEVEL_FILES.has(cleanName)) {
      targetPath = path.join(topicDir, cleanName);
    } else {
      return NextResponse.json({ error: 'Invalid file name.' }, { status: 400 });
    }

    const resolved = path.resolve(targetPath);
    if (!resolved.startsWith(topicDir + path.sep)) {
      return NextResponse.json({ error: 'Invalid file path.' }, { status: 400 });
    }

    const buf = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const contentType = CONTENT_TYPES[ext] || 'application/octet-stream';

    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        ...(ext === '.mp4' || ext === '.mp3'
          ? { 'Content-Disposition': `attachment; filename="${topicName}-${path.basename(resolved)}"` }
          : {}),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'File lookup failed';
    const status = message.includes('ENOENT') ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
