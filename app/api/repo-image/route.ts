import { NextRequest, NextResponse } from 'next/server';

const VALID_SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type');
  const owner = searchParams.get('owner') || '';
  const repo = searchParams.get('repo') || '';

  if (!VALID_SEGMENT.test(owner)) {
    return NextResponse.json({ error: 'Invalid owner' }, { status: 400 });
  }

  let targetUrl = '';
  if (type === 'owner') {
    targetUrl = `https://github.com/${owner}.png`;
  } else if (type === 'card' && VALID_SEGMENT.test(repo)) {
    targetUrl = `https://opengraph.githubassets.com/1/${owner}/${repo}`;
  } else {
    return NextResponse.json({ error: 'Invalid image request' }, { status: 400 });
  }

  try {
    const res = await fetch(targetUrl, {
      headers: { 'User-Agent': 'RepoReel-Studio' },
    });
    if (!res.ok) {
      return NextResponse.json({ error: 'Upstream image failed' }, { status: res.status });
    }
    const contentType = res.headers.get('content-type') || 'image/png';
    const arrayBuffer = await res.arrayBuffer();
    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Image proxy error' }, { status: 500 });
  }
}
