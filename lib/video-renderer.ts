import { CaptionTiming, RepoVideoProject } from './video-types';
import {
  FPS,
  OUTRO_HOLD_FRAMES,
  TRANSITION_FRAMES,
  VOICE_TAIL_FRAMES,
} from './sendcms-preset';
import { filterSfxCues, SfxCue } from './audio-engine';
import { VideoTheme, VideoThemeId, getVideoTheme } from './video-themes';
import { CaptionStyleConfig, DEFAULT_CAPTION_STYLE } from './auto-captioner';

export type TransitionEffectId = 'fade' | 'slide' | 'zoom' | 'dissolve';

export const VIDEO_TRANSITIONS: Array<{
  id: TransitionEffectId;
  label: string;
  description: string;
}> = [
  { id: 'fade', label: 'Fade', description: 'Clean opacity fade' },
  { id: 'slide', label: 'Slide', description: 'Crisp horizontal push' },
  { id: 'zoom', label: 'Zoom', description: 'Dynamic scale cut' },
  { id: 'dissolve', label: 'Dissolve', description: 'Smooth cross-blend' },
];

export function getPitchRate(pitchSemitones = 0): number {
  return Math.pow(2, pitchSemitones / 12);
}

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
  sceneAudioDurationsSec: Record<number, number>,
  pitchSemitones = 0
): TimelinePlan {
  const lastIndex = project.scenes.length - 1;
  const pitchRate = getPitchRate(pitchSemitones);
  let cursor = 0;
  const scenes: SceneTiming[] = [];
  const rawCues: SfxCue[] = [];

  for (let i = 0; i < project.scenes.length; i++) {
    const scene = project.scenes[i];
    const audioSec = (sceneAudioDurationsSec[i] ?? scene.defaultDurationSec) / pitchRate;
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
  captionTimings?: CaptionTiming[],
  pitchSemitones = 0
): string {
  const chunks = caption.split('|').map((c) => c.trim()).filter(Boolean);
  if (chunks.length === 0) return '';

  if (captionTimings && captionTimings.length === chunks.length) {
    const localSec = (localFrame / FPS) * getPitchRate(pitchSemitones);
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

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function renderSceneShellContent(
  ctx: CanvasRenderingContext2D,
  project: RepoVideoProject,
  sceneTiming: SceneTiming,
  localFrame: number,
  media: LoadedMedia,
  theme: VideoTheme,
  pitchSemitones: number,
  sceneAlpha: number,
  translateX = 0,
  scale = 1,
  captionStyle: CaptionStyleConfig = DEFAULT_CAPTION_STYLE
): void {
  if (sceneAlpha <= 0.002) return;

  const scene = project.scenes[sceneTiming.index];

  ctx.save();
  ctx.globalAlpha = sceneAlpha;
  if (translateX !== 0 || scale !== 1) {
    ctx.translate(VIDEO_WIDTH / 2 + translateX, VIDEO_HEIGHT / 2);
    ctx.scale(scale, scale);
    ctx.translate(-VIDEO_WIDTH / 2, -VIDEO_HEIGHT / 2);
  }

  const contentLeft = 88;
  const contentWidth = VIDEO_WIDTH - 176; // 904px
  const contentTop = 276;

  // Scene Label (top-left of content area)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = theme.accent;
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
      ctx.strokeStyle = theme.avatarBorder;
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      roundRectPath(ctx, contentLeft, y, avatarSize, avatarSize, 24);
      ctx.fillStyle = theme.avatarFallbackBg;
      ctx.fill();
    }

    ctx.fillStyle = theme.textMuted;
    ctx.font = '600 30px "JetBrains Mono", monospace';
    ctx.fillText(project.meta.owner, contentLeft + avatarSize + 28, y + 18);
    ctx.fillStyle = theme.textSecondary;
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
    ctx.fillStyle = theme.textPrimary;
    ctx.fillText(repoTitle, contentLeft, y);
    y += titleSize + 44;

    // Hook Question Card
    roundRectPath(ctx, contentLeft, y, contentWidth, 380, 28);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    ctx.strokeStyle = theme.cardHighlightBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = theme.accent;
    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('THE BOTTLENECK', contentLeft + 40, y + 38);

    ctx.fillStyle = theme.textPrimary;
    ctx.font = '800 50px "Plus Jakarta Sans", sans-serif';
    drawWrappedText(ctx, project.hookQuestion, contentLeft + 40, y + 96, contentWidth - 80, 64, 4);

    y += 420;

    // Quick value banner
    roundRectPath(ctx, contentLeft, y, contentWidth, 230, 24);
    ctx.fillStyle = theme.cardSecondaryBg;
    ctx.fill();
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = theme.textSecondary;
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
    ctx.fillStyle = theme.textPrimary;
    ctx.font = '800 62px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, contentLeft, y, contentWidth, 74, 2) + 42;

    // Card 1: Before
    const p1 = spring(localFrame, revealFrame(0));
    ctx.save();
    ctx.globalAlpha = sceneAlpha * p1;
    ctx.translate(0, (1 - p1) * 32);

    roundRectPath(ctx, contentLeft, y, contentWidth, 390, 28);
    ctx.fillStyle = theme.painBeforeBg;
    ctx.fill();
    ctx.strokeStyle = theme.painBeforeBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = theme.painBeforeTitle;
    ctx.font = '800 36px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`✕  ${project.painBefore.title}`, contentLeft + 38, y + 36);

    ctx.fillStyle = theme.painBeforeText;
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
    ctx.fillStyle = theme.painAfterBg;
    ctx.fill();
    ctx.strokeStyle = theme.painAfterBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = theme.painAfterTitle;
    ctx.font = '800 36px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`✓  ${project.painAfter.title}`, contentLeft + 38, y + 36);

    ctx.fillStyle = theme.painAfterText;
    ctx.font = '600 36px "DM Sans", sans-serif';
    project.painAfter.points.slice(0, 3).forEach((pt, idx) => {
      ctx.fillText(`•  ${pt}`, contentLeft + 38, y + 114 + idx * 82);
    });
    ctx.restore();
  } else if (sceneTiming.index === 2) {
    // SCENE 3: INTRO + REPO CARD + STACK
    let y = contentTop + 56;
    ctx.fillStyle = theme.textPrimary;
    ctx.font = '800 58px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, project.meta.fullName, contentLeft, y, contentWidth, 70, 1) + 18;

    // Stars + Language + License row
    ctx.fillStyle = theme.textMuted;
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
      ctx.fillStyle = theme.cardBg;
      ctx.fillRect(contentLeft, y, contentWidth, cardH);
      ctx.fillStyle = theme.textPrimary;
      ctx.font = '700 40px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(project.meta.fullName, contentLeft + 40, y + 60);
    }
    ctx.restore();

    roundRectPath(ctx, contentLeft, y, contentWidth, cardH, 24);
    ctx.strokeStyle = theme.cardHighlightBorder;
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
      ctx.fillStyle = theme.cardBg;
      ctx.fill();
      ctx.strokeStyle = theme.cardBorder;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = theme.accent;
      ctx.font = '700 24px "JetBrains Mono", monospace';
      ctx.fillText(item.layer.toUpperCase(), cx + 26, cy + 28);

      ctx.fillStyle = theme.textPrimary;
      ctx.font = '700 32px "DM Sans", sans-serif';
      drawWrappedText(ctx, item.tech, cx + 26, cy + 72, cellW - 52, 38, 2);
    });
    ctx.restore();
  } else if (sceneTiming.index === 3) {
    // SCENE 4: TECHNICAL SETUP & EMBED
    let y = contentTop + 56;
    ctx.fillStyle = theme.textPrimary;
    ctx.font = '800 58px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, contentLeft, y, contentWidth, 70, 2) + 34;

    // Terminal box (monospace >= 38px, <= 36 chars per line)
    const pTerm = spring(localFrame, revealFrame(0));
    const termH = 490;
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pTerm;
    ctx.translate(0, (1 - pTerm) * 26);

    roundRectPath(ctx, contentLeft, y, contentWidth, termH, 24);
    ctx.fillStyle = theme.termBg;
    ctx.fill();
    ctx.strokeStyle = theme.termBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Terminal header bar
    ctx.fillStyle = theme.termHeaderBg;
    roundRectPath(ctx, contentLeft, y, contentWidth, 62, 24);
    ctx.fill();
    ctx.fillStyle = theme.termHeaderText;
    ctx.font = '600 24px "JetBrains Mono", monospace';
    ctx.fillText('QUICK START · SELF-HOST', contentLeft + 30, y + 20);

    // Commands
    project.setupCommands.slice(0, 5).forEach((cmd, idx) => {
      const cmdProgress = spring(localFrame, revealFrame(0) + idx * 8, 12);
      ctx.save();
      ctx.globalAlpha = sceneAlpha * pTerm * cmdProgress;
      ctx.fillStyle = theme.termPrompt;
      ctx.font = '700 38px "JetBrains Mono", monospace';
      ctx.fillText('$', contentLeft + 34, y + 98 + idx * 72);
      ctx.fillStyle = theme.termText;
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
    ctx.fillStyle = theme.embedBg;
    ctx.fill();
    ctx.strokeStyle = theme.embedBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = theme.embedTitle;
    ctx.font = '700 26px "JetBrains Mono", monospace';
    ctx.fillText('EMBED ON ANY WEBSITE', contentLeft + 34, y + 30);

    ctx.fillStyle = theme.embedText;
    ctx.font = '500 28px "JetBrains Mono", monospace';
    project.embedSnippet.slice(0, 4).forEach((line, idx) => {
      ctx.fillText(line, contentLeft + 34, y + 96 + idx * 62);
    });
    ctx.restore();
  } else if (sceneTiming.index === 4) {
    // SCENE 5: KEY FEATURES (3 cards)
    let y = contentTop + 56;
    ctx.fillStyle = theme.textPrimary;
    ctx.font = '800 58px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, contentLeft, y, contentWidth, 70, 2) + 38;

    project.features.slice(0, 3).forEach((feat, idx) => {
      const pFeat = spring(localFrame, revealFrame(idx + 1));
      const cardH = 278;
      ctx.save();
      ctx.globalAlpha = sceneAlpha * pFeat;
      ctx.translate(0, (1 - pFeat) * 28);

      roundRectPath(ctx, contentLeft, y, contentWidth, cardH, 24);
      ctx.fillStyle = theme.cardBg;
      ctx.fill();
      ctx.strokeStyle = idx === 1 ? theme.cardHighlightBorder : theme.cardBorder;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = theme.accent;
      ctx.font = '700 26px "JetBrains Mono", monospace';
      ctx.fillText(`0${idx + 1} · ${feat.tag.toUpperCase()}`, contentLeft + 36, y + 32);

      ctx.fillStyle = theme.textPrimary;
      ctx.font = '800 40px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(feat.title, contentLeft + 36, y + 80);

      ctx.fillStyle = theme.textSecondary;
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
      ctx.strokeStyle = theme.avatarBorder;
      ctx.lineWidth = 3;
      ctx.stroke();
      y += sz + 44;
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = theme.textPrimary;
    ctx.font = '800 66px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, scene.title, VIDEO_WIDTH / 2, y, contentWidth, 78, 2) + 46;

    const pCta = spring(localFrame, revealFrame(1));
    ctx.save();
    ctx.globalAlpha = sceneAlpha * pCta;
    ctx.translate(0, (1 - pCta) * 24);

    // GitHub URL Box (single line, auto-fit)
    roundRectPath(ctx, contentLeft, y, contentWidth, 220, 28);
    ctx.fillStyle = theme.ctaBoxBg;
    ctx.fill();
    ctx.strokeStyle = theme.ctaBoxBorder;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = theme.accent;
    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('STAR ON GITHUB', VIDEO_WIDTH / 2, y + 40);

    const ghUrl = `github.com/${project.meta.fullName}`;
    let urlSize = 44;
    ctx.font = `700 ${urlSize}px "JetBrains Mono", monospace`;
    while (ctx.measureText(ghUrl).width > contentWidth - 64 && urlSize > 26) {
      urlSize -= 2;
      ctx.font = `700 ${urlSize}px "JetBrains Mono", monospace`;
    }
    ctx.fillStyle = theme.ctaUrlText;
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
    ctx.fillStyle = theme.textSecondary;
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
    ctx.fillStyle = theme.textMuted;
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
    scene.captionTimings,
    pitchSemitones
  );
  if (activeChunk) {
    ctx.save();
    const weight = captionStyle.fontWeight || '800';
    let subFontSize = Math.max(24, Math.min(48, Math.round(captionStyle.fontSize || 37)));
    ctx.font = `${weight} ${subFontSize}px "Plus Jakarta Sans", sans-serif`;

    const maxSingleWidth = VIDEO_WIDTH - 150;
    let lines = wrapTextLines(ctx, activeChunk, maxSingleWidth);
    while (lines.length > 2 && subFontSize > 24) {
      subFontSize -= 2;
      ctx.font = `${weight} ${subFontSize}px "Plus Jakarta Sans", sans-serif`;
      lines = wrapTextLines(ctx, activeChunk, maxSingleWidth);
    }
    lines = lines.slice(0, 2);

    const maxLineW = Math.max(
      120,
      ...lines.map((line) => ctx.measureText(line).width)
    );
    const lineHeight = Math.round(subFontSize * 1.24);
    const pillW = Math.min(VIDEO_WIDTH - 80, maxLineW + 64);
    const pillH = Math.max(76, lines.length * lineHeight + 36);
    const pillX = (VIDEO_WIDTH - pillW) / 2;
    const pillY = Math.round(1564 - pillH / 2);

    roundRectPath(ctx, pillX, pillY, pillW, pillH, Math.min(60, pillH / 2));
    ctx.fillStyle = theme.subtitleBg;
    ctx.fill();
    ctx.strokeStyle = theme.subtitleBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    const textColor =
      captionStyle.color && captionStyle.color !== 'auto'
        ? captionStyle.color
        : theme.subtitleText;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const firstLineY = pillY + pillH / 2 - ((lines.length - 1) * lineHeight) / 2 + 1;
    lines.forEach((line, idx) => {
      ctx.fillText(line, VIDEO_WIDTH / 2, firstLineY + idx * lineHeight);
    });
    ctx.restore();
  }

  // 6. Scene counter "01 / 06" at bottom: 215 (y = 1920 - 215 - 24 = 1681), right: 90
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.font = '700 24px "JetBrains Mono", monospace';
  ctx.fillStyle = theme.counterText;
  ctx.fillText(
    `0${sceneTiming.index + 1} / 0${project.scenes.length}`,
    VIDEO_WIDTH - 90,
    VIDEO_HEIGHT - 215
  );

  ctx.restore(); // end SceneShell transform & alpha
}

export function renderVideoFrame(
  ctx: CanvasRenderingContext2D,
  project: RepoVideoProject,
  timeline: TimelinePlan,
  globalFrame: number,
  channelName: string,
  media: LoadedMedia,
  themeId: VideoThemeId = 'teal',
  pitchSemitones = 0,
  transitionEffect: TransitionEffectId = 'fade',
  captionStyle: CaptionStyleConfig = DEFAULT_CAPTION_STYLE
): void {
  const theme = getVideoTheme(themeId);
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

  const localFrame = safeFrame - sceneTiming.startFrame;

  // 1. Background & theme radial depth
  ctx.save();
  ctx.fillStyle = theme.bgColor;
  ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

  const topGlow = ctx.createRadialGradient(540, 220, 40, 540, 220, 820);
  topGlow.addColorStop(0, theme.topGlow[0]);
  topGlow.addColorStop(0.55, theme.topGlow[1]);
  topGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

  const bottomGlow = ctx.createRadialGradient(540, 1620, 40, 540, 1620, 720);
  bottomGlow.addColorStop(0, theme.bottomGlow);
  bottomGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

  // Subtle architectural grid lines (omitted on soft theme)
  if (theme.gridColor) {
    ctx.strokeStyle = theme.gridColor;
    ctx.lineWidth = 1;
    for (let gx = 88; gx <= VIDEO_WIDTH - 88; gx += 150) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, VIDEO_HEIGHT);
      ctx.stroke();
    }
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
  ctx.fillStyle = theme.badgeBg;
  ctx.fill();
  ctx.strokeStyle = theme.badgeBorder;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = theme.badgeText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeLabel, VIDEO_WIDTH / 2, badgeY + badgeH / 2 + 1);

  // 3. SceneShell Transition (aligned strictly outside spoken audio windows)
  const isFirstScene = sceneTiming.index === 0;
  const isLastScene = sceneTiming.index === project.scenes.length - 1;
  const inRaw = isFirstScene ? 1 : clamp(localFrame / TRANSITION_FRAMES);
  const outRaw = isLastScene
    ? 1
    : clamp((sceneTiming.durationFrames - localFrame) / TRANSITION_FRAMES);

  if (transitionEffect === 'dissolve') {
    const inExitWindow = !isLastScene && localFrame >= sceneTiming.durationFrames - TRANSITION_FRAMES;
    const inEnterWindow = !isFirstScene && localFrame < TRANSITION_FRAMES;

    if (inExitWindow) {
      // Smooth cross-dissolve first half: outgoing 1 -> 0.5, incoming 0 -> 0.5
      const u = ((localFrame - (sceneTiming.durationFrames - TRANSITION_FRAMES)) / TRANSITION_FRAMES) * 0.5;
      const nextTiming = timeline.scenes[sceneTiming.index + 1];
      renderSceneShellContent(
        ctx,
        project,
        sceneTiming,
        localFrame,
        media,
        theme,
        pitchSemitones,
        clamp(1 - u),
        0,
        1,
        captionStyle
      );
      if (nextTiming) {
        renderSceneShellContent(
          ctx,
          project,
          nextTiming,
          0,
          media,
          theme,
          pitchSemitones,
          clamp(u),
          0,
          1,
          captionStyle
        );
      }
    } else if (inEnterWindow) {
      // Smooth cross-dissolve second half: outgoing 0.5 -> 0, incoming 0.5 -> 1
      const u = 0.5 + (localFrame / TRANSITION_FRAMES) * 0.5;
      const prevTiming = timeline.scenes[sceneTiming.index - 1];
      if (prevTiming) {
        renderSceneShellContent(
          ctx,
          project,
          prevTiming,
          prevTiming.durationFrames,
          media,
          theme,
          pitchSemitones,
          clamp(1 - u),
          0,
          1,
          captionStyle
        );
      }
      renderSceneShellContent(
        ctx,
        project,
        sceneTiming,
        localFrame,
        media,
        theme,
        pitchSemitones,
        clamp(u),
        0,
        1,
        captionStyle
      );
    } else {
      renderSceneShellContent(
        ctx,
        project,
        sceneTiming,
        localFrame,
        media,
        theme,
        pitchSemitones,
        1,
        0,
        1,
        captionStyle
      );
    }
  } else if (transitionEffect === 'slide') {
    const easedIn = easeOutCubic(inRaw);
    const easedOut = easeOutCubic(1 - outRaw);
    const translateX =
      inRaw < 1
        ? (1 - easedIn) * 420
        : outRaw < 1
          ? -easedOut * 420
          : 0;
    const alpha = clamp(
      Math.min(
        inRaw < 1 ? 0.12 + 0.88 * easedIn : 1,
        outRaw < 1 ? 0.12 + 0.88 * (1 - easedOut) : 1
      )
    );
    renderSceneShellContent(
      ctx,
      project,
      sceneTiming,
      localFrame,
      media,
      theme,
      pitchSemitones,
      alpha,
      translateX,
      1,
      captionStyle
    );
  } else if (transitionEffect === 'zoom') {
    const easedIn = easeOutCubic(inRaw);
    const easedOut = easeOutCubic(1 - outRaw);
    const scale =
      inRaw < 1
        ? 0.86 + 0.14 * easedIn
        : outRaw < 1
          ? 1 + 0.14 * easedOut
          : 1;
    const alpha = clamp(Math.min(inRaw, outRaw));
    renderSceneShellContent(
      ctx,
      project,
      sceneTiming,
      localFrame,
      media,
      theme,
      pitchSemitones,
      alpha,
      0,
      scale,
      captionStyle
    );
  } else {
    // 'fade' (default)
    const sceneAlpha = clamp(Math.min(inRaw, outRaw));
    renderSceneShellContent(
      ctx,
      project,
      sceneTiming,
      localFrame,
      media,
      theme,
      pitchSemitones,
      sceneAlpha,
      0,
      1,
      captionStyle
    );
  }

  // 7. Global Progress Bar at bottom: 190 (y = 1730)
  const progY = VIDEO_HEIGHT - 190;
  const progX = 88;
  const progW = VIDEO_WIDTH - 176;
  roundRectPath(ctx, progX, progY, progW, 8, 999);
  ctx.fillStyle = theme.progTrack;
  ctx.fill();

  const ratio = clamp(safeFrame / Math.max(1, timeline.totalFrames - 1));
  roundRectPath(ctx, progX, progY, Math.max(8, progW * ratio), 8, 999);
  ctx.fillStyle = theme.progFill;
  ctx.fill();

  ctx.restore();
}
