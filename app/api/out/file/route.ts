import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { getTopicDir, sanitizeFileId, sanitizeTopicName } from '@/lib/out-storage';

const ALLOWED_FILES: Record<string, string> = {
  'voice.mp3': 'audio/mpeg',
  'video.mp4': 'video/mp4',
  'facts.md': 'text/markdown; charset=utf-8',
  'meta.json': 'application/json; charset=utf-8',
  'README.md': 'text/markdown; charset=utf-8',
  'project.json': 'application/json; charset=utf-8',
};

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const topicName = sanitizeTopicName(searchParams.get('topic') ?? '');
    const fileName = searchParams.get('name');
    const topicDir = getTopicDir(topicName);

    if (!fileName) {
      const entries: Array<{ name: string; exists: boolean; sizeBytes: number }> = [];
      for (const name of Object.keys(ALLOWED_FILES)) {
        try {
          const stat = await fs.stat(path.join(topicDir, name));
          entries.push({ name, exists: true, sizeBytes: stat.size });
        } catch {
          entries.push({ name, exists: false, sizeBytes: 0 });
        }
      }

      let cachedScenes: string[] = [];
      try {
        const audioFiles = await fs.readdir(path.join(topicDir, 'audio'));
        cachedScenes = audioFiles
          .filter((f) => f.endsWith('.wav') && f !== 'master_full.wav')
          .map((f) => f.replace(/\.wav$/, ''));
      } catch {
        cachedScenes = [];
      }

      return NextResponse.json({
        topicName,
        directory: `out/repo-research/${topicName}`,
        files: entries,
        cachedScenes,
      });
    }

    // Allow fetching cached per-scene WAVs from out/repo-research/<TopicName>/audio/<sceneId>.wav
    if (fileName.startsWith('audio/') && fileName.endsWith('.wav')) {
      const rawId = fileName.slice('audio/'.length, -'.wav'.length);
      const safeId = sanitizeFileId(rawId);
      const wavData = await fs.readFile(path.join(topicDir, 'audio', `${safeId}.wav`));
      return new NextResponse(wavData, {
        status: 200,
        headers: {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'no-store',
        },
      });
    }

    const mime = ALLOWED_FILES[fileName];
    if (!mime) {
      return NextResponse.json({ error: 'File not allowed' }, { status: 400 });
    }

    const targetPath = path.join(topicDir, fileName);
    const data = await fs.readFile(targetPath);

    return new NextResponse(data, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Disposition': `attachment; filename="${topicName}-${fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
}
