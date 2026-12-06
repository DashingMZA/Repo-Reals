import { RepoFact, RepoVideoProject } from './video-types';

export type CaptionFontWeight = '500' | '600' | '700' | '800' | '900';

export interface CaptionStyleConfig {
  fontSize: number;
  color: string; // 'auto' or hex like '#FFFFFF'
  fontWeight: CaptionFontWeight;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyleConfig = {
  fontSize: 37,
  color: 'auto',
  fontWeight: '800',
};

export const CAPTION_WEIGHT_OPTIONS: Array<{ value: CaptionFontWeight; label: string }> = [
  { value: '500', label: 'Medium (500)' },
  { value: '600', label: 'SemiBold (600)' },
  { value: '700', label: 'Bold (700)' },
  { value: '800', label: 'ExtraBold (800)' },
  { value: '900', label: 'Black (900)' },
];

export const CAPTION_COLOR_PRESETS: Array<{ id: string; label: string; swatch: string }> = [
  { id: 'auto', label: 'Theme', swatch: 'linear-gradient(135deg, #54F0CA, #38BDF8)' },
  { id: '#FFFFFF', label: 'White', swatch: '#FFFFFF' },
  { id: '#54F0CA', label: 'Mint', swatch: '#54F0CA' },
  { id: '#FDE047', label: 'Gold', swatch: '#FDE047' },
  { id: '#38BDF8', label: 'Sky', swatch: '#38BDF8' },
  { id: '#F472B6', label: 'Pink', swatch: '#F472B6' },
];

/**
 * Splits text into balanced, readable on-screen caption chunks (<= maxChars each)
 * separated by `|`, keeping punctuation clauses intact where possible.
 */
export function formatTextIntoCaptionChunks(text: string, maxChars = 42): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';

  // First break along strong punctuation boundaries
  const rawClauses = normalized
    .split(/(?<=[.!?|;:])\s+|(?<=,)\s+/)
    .map((s) => s.replace(/^\|+|\|+$/g, '').trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const clause of rawClauses) {
    if (clause.length <= maxChars) {
      chunks.push(clause);
      continue;
    }

    const words = clause.split(' ');
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) chunks.push(current);
        current = word.length > maxChars ? word.slice(0, maxChars) : word;
      }
    }
    if (current) chunks.push(current);
  }

  // Merge tiny trailing fragments (< 14 chars) with previous chunk if still <= maxChars
  const balanced: string[] = [];
  for (const chunk of chunks) {
    const prev = balanced[balanced.length - 1];
    if (prev && chunk.length < 14 && prev.length + 1 + chunk.length <= maxChars) {
      balanced[balanced.length - 1] = `${prev} ${chunk}`;
    } else {
      balanced.push(chunk);
    }
  }

  return balanced.join(' | ');
}

function scoreFactForScene(fact: RepoFact, sceneIndex: number): number {
  const hay = `${fact.fact} ${fact.detail} ${fact.source}`.toLowerCase();
  const buckets: RegExp[] = [
    /identity|repo|purpose|overview|hook|problem|what|form|core/,
    /workflow|pain|before|after|spam|email|inbox|security|problem|feature/,
    /star|fork|language|stack|framework|database|orm|build|runtime|license/,
    /command|install|setup|clone|start|dev|embed|script|config|docker|env|port/,
    /feature|admin|ai|mcp|auth|api|export|dashboard|tool|support|highlight/,
    /license|demo|homepage|url|github|open source|link|try|community/,
  ];
  const regex = buckets[sceneIndex] ?? buckets[0];
  let score = 0;
  const matches = hay.match(new RegExp(regex.source, 'g'));
  if (matches) score += matches.length * 3;
  if (fact.detail.length > 10 && fact.detail.length < 140) score += 1;
  return score;
}

/**
 * Formats grounded repository facts for a specific scene into styled, concise
 * `|`-delimited caption overlays ready for synced display across frames.
 */
export function formatGroundedFactsForScene(
  project: RepoVideoProject,
  sceneIndex: number
): string {
  const facts = project.facts || [];
  if (facts.length === 0) {
    const fallbackNarration = project.scenes[sceneIndex]?.narration ?? '';
    return formatTextIntoCaptionChunks(fallbackNarration, 42);
  }

  // Pick top 2–3 most relevant grounded facts for this scene, ensuring every fact gets used across the 6 scenes
  const scored = facts
    .map((f, idx) => ({
      fact: f,
      idx,
      score: scoreFactForScene(f, sceneIndex) + ((idx % project.scenes.length) === sceneIndex ? 4 : 0),
    }))
    .sort((a, b) => b.score - a.score);

  const selected = scored.slice(0, Math.min(3, scored.length)).map((item) => {
    const label = item.fact.fact.replace(/:$/, '').trim();
    const detail = item.fact.detail.replace(/\s+/g, ' ').trim();
    if (!detail) return label;
    if (detail.toLowerCase().startsWith(label.toLowerCase())) {
      return detail;
    }
    return `${label}: ${detail}`;
  });

  if (sceneIndex === 0 && project.hookQuestion) {
    selected.unshift(project.hookQuestion);
  } else if (sceneIndex === 5) {
    selected.push(`Star ${project.meta.fullName} on GitHub`);
  }

  return formatTextIntoCaptionChunks(selected.join('. '), 42);
}

/**
 * Applies auto-formatted grounded facts overlays across all 6 scenes of the project.
 */
export function applyAutoFactCaptionsToProject(project: RepoVideoProject): RepoVideoProject {
  return {
    ...project,
    scenes: project.scenes.map((scene, idx) => {
      const formatted = formatGroundedFactsForScene(project, idx);
      const nextCount = formatted.split('|').map((c) => c.trim()).filter(Boolean).length;
      const prevCount = scene.captionTimings?.length ?? 0;
      return {
        ...scene,
        caption: formatted,
        captionTimings: prevCount === nextCount ? scene.captionTimings : undefined,
      };
    }),
  };
}
