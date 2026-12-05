import { CaptionTiming, RepoVideoProject } from './video-types';
import {
  FPS,
  OUTRO_HOLD_FRAMES,
  TRANSITION_FRAMES,
  VOICE_TAIL_FRAMES,
} from './sendcms-preset';
import { filterSfxCues, SfxCue } from './audio-engine';

export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;

export interface SceneTiming {
  index: number;
  startFrame: number;
  voiceOffsetFrames: number;
  durationFrames: number;
  speechFrames: number;
}

export interface TimelinePlan {
  scenes: SceneTiming[];
  totalFrames: number;
  sfxCues: Array<SfxCue & { gain: number }>;
}

export interface LoadedMedia {
  ownerImg: HTMLImageElement | null;
  cardImg: HTMLImageElement | null;
}

export function computeTimeline(
  project: RepoVideoProject,
  sceneAudioDurationsSec: Record<number, number>
): TimelinePlan {
  const lastIndex = project.scenes.length - 1;
  let cursor = 0;
  const scenes: SceneTiming[] = [];
  const rawCues: SfxCue[] = [];

  for (let i = 0; i < project.scenes.length; i++) {
    const scene = project.scenes[i];
    const audioSec = sceneAudioDurationsSec[i] ?? scene.defaultDurationSec;
    const voiceOffsetFrames = i === 0 ? 3 : TRANSITION_FRAMES;
    const speechFrames = Math.max(60, Math.ceil(audioSec * FPS));
    const fadeOutFrames = i === lastIndex ? OUTRO_HOLD_FRAMES : TRANSITION_FRAMES;
    const durationFrames =
      voiceOffsetFrames + speechFrames + VOICE_TAIL_FRAMES + fadeOutFrames;

    const start = cursor;
    scenes.push({
      index: i,
      startFrame: start,
      voiceOffsetFrames,
      durationFrames,
      speechFrames,
    });

    for (const [share, sound] of scene.reveals) {
      rawCues.push({
        frame: start + voiceOffsetFrames + Math.round(speechFrames * share),
        sound,
      });
    }

    cursor += durationFrames;
  }

  return {
    scenes,
    totalFrames: cursor,
    sfxCues: filterSfxCues(rawCues, FPS),
  };
}

function clamp(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, v));
}

function interpolate(
  frame: number,
  inputRange: [number, number],
  outputRange: [number, number]
): number {
  const [inMin, inMax] = inputRange;
  const [outMin, outMax] = outputRange;
  const t = clamp((frame - inMin) / Math.max(0.0001, inMax - inMin));
  return outMin + t * (outMax - outMin);
}

/** Smooth spring-like curve matching Remotion spring({ damping: 14, stiffness: 120 }) */
function spring(frame: number, delay = 0, duration = 16): number {
  const t = clamp((frame - delay) / duration);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return 1 - Math.pow(1 - t, 3) * Math.cos(t * Math.PI * 1.15);
}

function speechWeight(chunk: string): number {
  return chunk.length + 5 * (chunk.match(/\d/g)?.length ?? 0);
}

export function getActiveCaptionChunk(
  caption: string,
  localFrame: number,
  speechFrames: number,
  captionTimings?: CaptionTiming[]
): string {
  const chunks = caption.split('|').map((c) => c.trim()).filter(Boolean);
  if (chunks.length === 0) return '';

  if (captionTimings && captionTimings.length === chunks.length) {
    const localSec = localFrame / FPS;
    for (let i = 0; i < chunks.length; i++) {
      const nextStart = i + 1 < chunks.length ? captionTimings[i + 1].startSec : Infinity;
      if (localSec < nextStart) {
        return chunks[i];
      }
    }
    return chunks[chunks.length - 1];
  }

  const total = chunks.reduce((sum, c) => sum + speechWeight(c), 0);
  const position = (localFrame / Math.max(1, speechFrames)) * total;
  let elapsed = 0;
  for (const chunk of chunks) {
    elapsed += speechWeight(chunk);
    if (position < elapsed) return chunk;
  }
  return chunks[chunks.length - 1];
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 6
): number {
  const lines = wrapTextLines(ctx, text, maxWidth).slice(0, maxLines);
  lines.forEach((line, idx) => {
    ctx.fillText(line, x, y + idx * lineHeight);
  });
  return y + lines.length * lineHeight;
}

export function renderVideoFrame(
  ctx: CanvasRenderingContext2D,
  project: RepoVideoProject,
  timeline: TimelinePlan,
  globalFrame: number,
  channelName: string,
  media: LoadedMedia
): void {
  const safeFrame = clamp(globalFrame, 0, Math.max(0, timeline.totalFrames - 1));

  // Find active scene
  let sceneTiming = timeline.scenes[0];
  for (const s of timeline.scenes) {
    if (safeFrame >= s.startFrame && safeFrame < s.startFrame + s.durationFrames) {
      sceneTiming = s;
      break;
    }
    if (safeFrame >= s.startFrame) {
      sceneTiming = s;
    }
  }

  const scene = project.scenes[sceneTiming.index];
  const localFrame = safeFrame - sceneTiming.startFrame;

  // 1. Background (#070e19 + subtle teal/blue radial depth)
  ctx.save();
  ctx.fillStyle = '#070e19';
  ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

  const topGlow = ctx.createRadialGradient(540, 220, 40, 540, 220, 820);
  topGlow.addColorStop(0, 'rgba(34, 211, 238, 0.14)');
  topGlow.addColorStop(0.55, 'rgba(15, 32, 58, 0.25)');
  topGlow.addColorStop(1, 'rgba(7, 14, 25, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

  const bottomGlow = ctx.createRadialGradient(540, 1620, 40, 540, 1620, 720);
  bottomGlow.addColorStop(0, 'rgba(84, 240, 202, 0.09)');
  bottomGlow.addColorStop(1, 'rgba(7, 14, 25, 0)');
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

  // Subtle architectural grid lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)';
  ctx.lineWidth = 1;
  for (let gx = 88; gx <= VIDEO_WIDTH - 88; gx += 150) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, VIDEO_HEIGHT);
    ctx.stroke();
  }

  // 2. BrandHeader at top: 150 (outside Scene transition)
  ctx.font = '700 30px "Plus Jakarta Sans", sans-serif';
  const badgeLabel = `⚡ ${channelName.toUpperCase()}`;
  const badgeTextW = ctx.measureText(badgeLabel).width;
  const badgeW = badgeTextW + 52;
  const badgeH = 58;
  const badgeX = (VIDEO_WIDTH - badgeW) / 2;
  const badgeY = 128;

  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 999);
  ctx.fillStyle = 'rgba(15, 29, 48, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(84, 240, 202, 0.4)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#E2F8F3';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeLabel, VIDEO_WIDTH / 2, badgeY + badgeH / 2 + 1);

  // 3. SceneShell opacity (fade in before voice starts; fade out only after voice + tail finishes)
  const isLastScene = sceneTiming.index === project.scenes.length - 1;
  const fadeOut = isLastScene
    ? 1
    : interpolate(
        localFrame,
        [sceneTiming.durationFrames - TRANSITION_FRAMES, sceneTiming.durationFrames],
        [1, 0]
      );
  const fadeIn =
    sceneTiming.index === 0
      ? 1
      : interpolate(localFrame, [0, TRANSITION_FRAMES], [0, 1]);
  const sceneAlpha = clamp(Math.min(fadeIn, fadeOut));

  ctx.save();
  ctx.globalAlpha = sceneAlpha;

  const contentLeft = 88;
  const contentWidth = VIDEO_WIDTH - 176; // 904px
  const contentTop = 276;

  // Scene Label (top-left of content area)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = '#54F0CA';
  ctx.fillText(scene.label.toUpperCase(), contentLeft, contentTop);

  const revealFrame = (itemIdx: number): number => {
    const entry = scene.reveals[itemIdx];
    if (!entry) return 0;
    return sceneTiming.voiceOffsetFrames + Math.round(sceneTiming.speechFrames * entry[0]);
  };

  // 4. Scene-Specific Content
  if (sceneTiming.index === 0) {
    // SCENE 1: HOOK (complete at frame 0!)
    let y = contentTop + 68;

    // Owner avatar + repo identity row
    const avatarSize = 112;
    if (media.ownerImg && media.ownerImg.complete && media.ownerImg.naturalWidth > 0) {
      ctx.save();
      roundRectPath(ctx, contentLeft, y, avatarSize, avatarSize, 24);
      ctx.clip();
      ctx.drawImage(media.ownerImg, contentLeft, y, avatarSize, avatarSize);
      ctx.restore();
      roundRectPath(ctx, contentLeft, y, avatarSize, avatarSize, 24);
      ctx.strokeStyle = 'rgba(84, 240, 202, 0.55)';
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      roundRectPath(ctx, contentLeft, y, avatarSize, avatarSize, 24);
      ctx.fillStyle = '#112238';
      ctx.fill();
    }

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 30px "JetBrains Mono", monospace';
    ctx.fillText(project.meta.owner, contentLeft + avatarSize + 28, y + 18);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 32px "DM Sans", sans-serif';
    ctx.fillText(
      `${project.meta.language || 'Open Source'} · ${project.meta.license || 'Repo'}`,
      contentLeft + avatarSize + 28,
      y + 62
    );

    y += avatarSize + 52;

    // Giant Repo Name (single line auto-fit <= 904px)
    const repoTitle = project.meta.fullName;
    let titleSize = 76;
    ctx.font = `800 ${titleSize}px "Plus Jakarta Sans", sans-serif`;
    while (ctx.measureText(repoTitle).width > contentWidth && titleSize > 42) {
      titleSize -= 2;
      ctx.font = `800 ${titleSize}px "Plus Jakarta Sans", sans-serif`;
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(repoTitle, contentLeft, y);
    y += titleSize + 44;

    // Hook Question Card
    roundRectPath(ctx, contentLeft, y, contentWidth, 380, 28);
    ctx.fillStyle = 'rgba(13, 27, 46, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84, 240, 202, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#54F0CA';
    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('THE BOTTLENECK', contentLeft + 40, y + 38);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 50px "Plus Jakarta Sans", sans-serif';
    drawWrappedText(ctx, project.hookQuestion, contentLeft + 40, y + 96, contentWidth - 80, 64, 4);

    y += 420;

    // Quick value banner
    roundRectPath(ctx, contentLeft, y, contentWidth, 230, 24);
    ctx.fillStyle = 'rgba(15, 36, 56, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 34px "DM Sans", sans-serif';
    drawWrappedText(
      ctx,
      project.meta.description,
      contentLeft + 38,
      y + 36,
      contentWidth - 76,
      48,
      3
    );
  } else if (sceneTiming.index === 1) {
    // SCENE 2: PAIN (Before / After comparison cards)
    let y = contentTop + 58;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 62px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, contentLeft, y, contentWidth, 74, 2) + 42;

    // Card 1: Before
    const p1 = spring(localFrame, revealFrame(0));
    ctx.save();
    ctx.globalAlpha = sceneAlpha * p1;
    ctx.translate(0, (1 - p1) * 32);

    roundRectPath(ctx, contentLeft, y, contentWidth, 390, 28);
    ctx.fillStyle = 'rgba(36, 17, 29, 0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.4)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#FCA5A5';
    ctx.font = '800 36px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`✕  ${project.painBefore.title}`, contentLeft + 38, y + 36);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '500 36px "DM Sans", sans-serif';
    project.painBefore.points.slice(0, 3).forEach((pt, idx) => {
      ctx.fillText(`•  ${pt}`, contentLeft + 38, y + 114 + idx * 82);
    });
    ctx.restore();

    y += 426;

    // Card 2: After
    const p2 = spring(localFrame, revealFrame(1));
    ctx.save();
    ctx.globalAlpha = sceneAlpha * p2;
    ctx.translate(0, (1 - p2) * 32);

    roundRectPath(ctx, contentLeft, y, contentWidth, 390, 28);
    ctx.fillStyle = 'rgba(11, 37, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84, 240, 202, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#54F0CA';
    ctx.font = '800 36px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`✓  ${project.painAfter.title}`, contentLeft + 38, y + 36);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 36px "DM Sans", sans-serif';
    project.painAfter.points.slice(0, 3).forEach((pt, idx) => {
      ctx.fillText(`•  ${pt}`, contentLeft + 38, y + 114 + idx * 82);
    });
    ctx.restore();
  } else if (sceneTiming.index === 2) {
    // SCENE 3: INTRO + REPO CARD + STACK
    let y = contentTop + 56;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 58px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, project.meta.fullName, contentLeft, y, contentWidth, 70, 1) + 18;

    // Stars + Language + License row
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 30px "JetBrains Mono", monospace';
    const metaRow = `★ ${project.meta.stars} stars (${project.meta.fetchedDate}) · ${project.meta.language || 'TS'} · ${project.meta.license || 'MIT'}`;
    ctx.fillText(metaRow, contentLeft, y);
    y += 58;

    // Repo OG Card frame with subtle zoom/scroll
    const pCard = spring(localFrame, revealFrame(0));
    const cardH = 472;
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pCard;
    roundRectPath(ctx, contentLeft, y, contentWidth, cardH, 24);
    ctx.clip();

    if (media.cardImg && media.cardImg.complete && media.cardImg.naturalWidth > 0) {
      const scale = 1 + interpolate(localFrame, [0, sceneTiming.durationFrames], [0, 0.05]);
      const drawW = contentWidth * scale;
      const drawH = (media.cardImg.naturalHeight / media.cardImg.naturalWidth) * drawW;
      const dx = contentLeft - (drawW - contentWidth) / 2;
      const dy = y - (drawH - cardH) / 2;
      ctx.drawImage(media.cardImg, dx, dy, drawW, drawH);
    } else {
      ctx.fillStyle = '#0F1F36';
      ctx.fillRect(contentLeft, y, contentWidth, cardH);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '700 40px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(project.meta.fullName, contentLeft + 40, y + 60);
    }
    ctx.restore();

    roundRectPath(ctx, contentLeft, y, contentWidth, cardH, 24);
    ctx.strokeStyle = 'rgba(84, 240, 202, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    y += cardH + 34;

    // Tech stack 2x2 grid
    const pStack = spring(localFrame, revealFrame(1));
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pStack;
    ctx.translate(0, (1 - pStack) * 24);
    const cellW = (contentWidth - 24) / 2;
    const cellH = 162;

    project.techStack.slice(0, 4).forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = contentLeft + col * (cellW + 24);
      const cy = y + row * (cellH + 20);

      roundRectPath(ctx, cx, cy, cellW, cellH, 20);
      ctx.fillStyle = 'rgba(13, 27, 46, 0.9)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#54F0CA';
      ctx.font = '700 24px "JetBrains Mono", monospace';
      ctx.fillText(item.layer.toUpperCase(), cx + 26, cy + 28);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 32px "DM Sans", sans-serif';
      drawWrappedText(ctx, item.tech, cx + 26, cy + 72, cellW - 52, 38, 2);
    });
    ctx.restore();
  } else if (sceneTiming.index === 3) {
    // SCENE 4: TECHNICAL SETUP & EMBED
    let y = contentTop + 56;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 58px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, contentLeft, y, contentWidth, 70, 2) + 34;

    // Terminal box (monospace >= 38px, <= 36 chars per line)
    const pTerm = spring(localFrame, revealFrame(0));
    const termH = 490;
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pTerm;
    ctx.translate(0, (1 - pTerm) * 26);

    roundRectPath(ctx, contentLeft, y, contentWidth, termH, 24);
    ctx.fillStyle = '#0B1320';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84, 240, 202, 0.4)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Terminal header bar
    ctx.fillStyle = 'rgba(30, 41, 59, 0.8)';
    roundRectPath(ctx, contentLeft, y, contentWidth, 62, 24);
    ctx.fill();
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 24px "JetBrains Mono", monospace';
    ctx.fillText('QUICK START · SELF-HOST', contentLeft + 30, y + 20);

    // Commands
    project.setupCommands.slice(0, 5).forEach((cmd, idx) => {
      const cmdProgress = spring(localFrame, revealFrame(0) + idx * 8, 12);
      ctx.save();
      ctx.globalAlpha = sceneAlpha * pTerm * cmdProgress;
      ctx.fillStyle = '#54F0CA';
      ctx.font = '700 38px "JetBrains Mono", monospace';
      ctx.fillText('$', contentLeft + 34, y + 98 + idx * 72);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(cmd.slice(0, 34), contentLeft + 74, y + 98 + idx * 72);
      ctx.restore();
    });
    ctx.restore();

    y += termH + 34;

    // HTML Embed Snippet box
    const pEmbed = spring(localFrame, revealFrame(2));
    const embedH = 380;
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pEmbed;
    ctx.translate(0, (1 - pEmbed) * 26);

    roundRectPath(ctx, contentLeft, y, contentWidth, embedH, 24);
    ctx.fillStyle = 'rgba(13, 27, 46, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#38BDF8';
    ctx.font = '700 26px "JetBrains Mono", monospace';
    ctx.fillText('EMBED ON ANY WEBSITE', contentLeft + 34, y + 30);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '500 28px "JetBrains Mono", monospace';
    project.embedSnippet.slice(0, 4).forEach((line, idx) => {
      ctx.fillText(line, contentLeft + 34, y + 96 + idx * 62);
    });
    ctx.restore();
  } else if (sceneTiming.index === 4) {
    // SCENE 5: KEY FEATURES (3 cards)
    let y = contentTop + 56;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 58px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, contentLeft, y, contentWidth, 70, 2) + 38;

    project.features.slice(0, 3).forEach((feat, idx) => {
      const pFeat = spring(localFrame, revealFrame(idx + 1));
      const cardH = 278;
      ctx.save();
      ctx.globalAlpha = sceneAlpha * pFeat;
      ctx.translate(0, (1 - pFeat) * 28);

      roundRectPath(ctx, contentLeft, y, contentWidth, cardH, 24);
      ctx.fillStyle = 'rgba(13, 27, 46, 0.92)';
      ctx.fill();
      ctx.strokeStyle = idx === 1 ? 'rgba(84, 240, 202, 0.55)' : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#54F0CA';
      ctx.font = '700 26px "JetBrains Mono", monospace';
      ctx.fillText(`0${idx + 1} · ${feat.tag.toUpperCase()}`, contentLeft + 36, y + 32);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 40px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(feat.title, contentLeft + 36, y + 80);

      ctx.fillStyle = '#CBD5E1';
      ctx.font = '500 32px "DM Sans", sans-serif';
      drawWrappedText(ctx, feat.detail, contentLeft + 36, y + 144, contentWidth - 72, 44, 2);

      ctx.restore();
      y += cardH + 28;
    });
  } else {
    // SCENE 6: OUTRO & CTA
    let y = contentTop + 72;

    if (media.ownerImg && media.ownerImg.complete && media.ownerImg.naturalWidth > 0) {
      const sz = 148;
      const ax = (VIDEO_WIDTH - sz) / 2;
      ctx.save();
      roundRectPath(ctx, ax, y, sz, sz, 36);
      ctx.clip();
      ctx.drawImage(media.ownerImg, ax, y, sz, sz);
      ctx.restore();
      roundRectPath(ctx, ax, y, sz, sz, 36);
      ctx.strokeStyle = 'rgba(84, 240, 202, 0.65)';
      ctx.lineWidth = 3;
      ctx.stroke();
      y += sz + 44;
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 66px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, VIDEO_WIDTH / 2, y, contentWidth, 78, 2) + 46;

    const pCta = spring(localFrame, revealFrame(1));
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pCta;
    ctx.translate(0, (1 - pCta) * 24);

    // GitHub URL Box (single line, auto-fit)
    roundRectPath(ctx, contentLeft, y, contentWidth, 220, 28);
    ctx.fillStyle = 'rgba(11, 37, 42, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84, 240, 202, 0.6)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#54F0CA';
    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('STAR ON GITHUB', VIDEO_WIDTH / 2, y + 40);

    const ghUrl = `github.com/${project.meta.fullName}`;
    let urlSize = 44;
    ctx.font = `700 ${urlSize}px "JetBrains Mono", monospace`;
    while (ctx.measureText(ghUrl).width > contentWidth - 64 && urlSize > 26) {
      urlSize -= 2;
      ctx.font = `700 ${urlSize}px "JetBrains Mono", monospace`;
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(ghUrl, VIDEO_WIDTH / 2, y + 104);
    ctx.restore();

    y += 260;

    // Live demo / license info (auto-fit & wrap cleanly within contentWidth)
    const pSub = spring(localFrame, revealFrame(2));
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pSub;
    const rawSubtext = (project.ctaSubtext || '').replace(/^https?:\/\//, '').trim();
    const demoLine =
      rawSubtext.includes(' ') && rawSubtext.length > 42
        ? rawSubtext
        : `Live Demo: ${rawSubtext}`;
    ctx.fillStyle = '#CBD5E1';
    let demoFontSize = 34;
    ctx.font = `600 ${demoFontSize}px "DM Sans", sans-serif`;
    while (ctx.measureText(demoLine).width > contentWidth - 40 && demoFontSize > 26) {
      demoFontSize -= 2;
      ctx.font = `600 ${demoFontSize}px "DM Sans", sans-serif`;
    }
    const demoBottomY = drawWrappedText(
      ctx,
      demoLine,
      VIDEO_WIDTH / 2,
      y,
      contentWidth - 40,
      demoFontSize + 12,
      2
    );

    const licenseLine = `${project.meta.license ? `${project.meta.license} Open Source` : 'Verify license before use'} · ${project.meta.language || 'Web'}`;
    ctx.fillStyle = '#94A3B8';
    let licFontSize = 28;
    ctx.font = `500 ${licFontSize}px "JetBrains Mono", monospace`;
    while (ctx.measureText(licenseLine).width > contentWidth - 40 && licFontSize > 22) {
      licFontSize -= 2;
      ctx.font = `500 ${licFontSize}px "JetBrains Mono", monospace`;
    }
    ctx.fillText(licenseLine, VIDEO_WIDTH / 2, demoBottomY + 14);
    ctx.restore();
  }

  // 5. SubtitleBox synced relative to voiceOffsetFrames (when scene voice actually starts)
  const voiceLocalFrame = Math.max(0, localFrame - sceneTiming.voiceOffsetFrames);
  const activeChunk = getActiveCaptionChunk(
    scene.caption,
    voiceLocalFrame,
    sceneTiming.speechFrames,
    scene.captionTimings
  );
  if (activeChunk) {
    ctx.save();
    ctx.font = '800 37px "Plus Jakarta Sans", sans-serif';
    let subFontSize = 37;
    while (ctx.measureText(activeChunk).width > VIDEO_WIDTH - 160 && subFontSize > 26) {
      subFontSize -= 1;
      ctx.font = `800 ${subFontSize}px "Plus Jakarta Sans", sans-serif`;
    }
    const textW = ctx.measureText(activeChunk).width;
    const pillW = textW + 64;
    const pillH = 88;
    const pillX = (VIDEO_WIDTH - pillW) / 2;
    const pillY = 1520;

    roundRectPath(ctx, pillX, pillY, pillW, pillH, 60);
    ctx.fillStyle = '#091925';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84, 240, 202, 0.38)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(activeChunk, VIDEO_WIDTH / 2, pillY + pillH / 2 + 1);
    ctx.restore();
  }

  // 6. Scene counter "01 / 06" at bottom: 215 (y = 1920 - 215 - 24 = 1681), right: 90
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.font = '700 24px "JetBrains Mono", monospace';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.fillText(
    `0${sceneTiming.index + 1} / 0${project.scenes.length}`,
    VIDEO_WIDTH - 90,
    VIDEO_HEIGHT - 215
  );

  ctx.restore(); // end SceneShell alpha

  // 7. Global Progress Bar at bottom: 190 (y = 1730)
  const progY = VIDEO_HEIGHT - 190;
  const progX = 88;
  const progW = VIDEO_WIDTH - 176;
  roundRectPath(ctx, progX, progY, progW, 8, 999);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.fill();

  const ratio = clamp(safeFrame / Math.max(1, timeline.totalFrames - 1));
  roundRectPath(ctx, progX, progY, Math.max(8, progW * ratio), 8, 999);
  ctx.fillStyle = '#54F0CA';
  ctx.fill();

  ctx.restore();
}
