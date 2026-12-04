export type SfxName = 'mallet' | 'pop' | 'tick' | 'ding' | 'chime';

export type VoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export interface RepoFact {
  fact: string;
  detail: string;
  source: string;
}

export interface RepoFeature {
  title: string;
  detail: string;
  tag: string;
}

export interface CaptionTiming {
  startSec: number;
  endSec: number;
}

export interface SceneScript {
  id: string;
  index: number;
  label: string;
  title: string;
  narration: string;
  caption: string;
  captionTimings?: CaptionTiming[];
  reveals: [number, SfxName][];
  defaultDurationSec: number;
}

export interface RepoMeta {
  fullName: string;
  owner: string;
  repo: string;
  topicName: string;
  description: string;
  stars: number;
  forks: number;
  language: string | null;
  license: string | null;
  pushedAt: string;
  archived: boolean;
  homepage: string | null;
  fetchedDate: string;
  ownerImageUrl: string;
  cardImageUrl: string;
}

export interface RepoVideoProject {
  meta: RepoMeta;
  warnings: string[];
  hookQuestion: string;
  painBefore: {
    title: string;
    points: string[];
  };
  painAfter: {
    title: string;
    points: string[];
  };
  techStack: { layer: string; tech: string }[];
  setupCommands: string[];
  embedSnippet: string[];
  features: RepoFeature[];
  facts: RepoFact[];
  scenes: SceneScript[];
  ctaSubtext: string;
}
