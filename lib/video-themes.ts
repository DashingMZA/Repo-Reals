export type VideoThemeId = 'teal' | 'minimalist' | 'cyberpunk' | 'soft';

export interface VideoTheme {
  id: VideoThemeId;
  label: string;
  tagline: string;
  swatches: [string, string, string];
  bgColor: string;
  topGlow: [string, string];
  bottomGlow: string;
  gridColor: string | null;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  accent: string;
  accentSecondary: string;
  avatarFallbackBg: string;
  avatarBorder: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  cardBg: string;
  cardSecondaryBg: string;
  cardBorder: string;
  cardHighlightBorder: string;
  painBeforeBg: string;
  painBeforeBorder: string;
  painBeforeTitle: string;
  painBeforeText: string;
  painAfterBg: string;
  painAfterBorder: string;
  painAfterTitle: string;
  painAfterText: string;
  termBg: string;
  termHeaderBg: string;
  termHeaderText: string;
  termBorder: string;
  termPrompt: string;
  termText: string;
  embedBg: string;
  embedBorder: string;
  embedTitle: string;
  embedText: string;
  ctaBoxBg: string;
  ctaBoxBorder: string;
  ctaUrlText: string;
  subtitleBg: string;
  subtitleBorder: string;
  subtitleText: string;
  counterText: string;
  progTrack: string;
  progFill: string;
}

export const VIDEO_THEMES: Record<VideoThemeId, VideoTheme> = {
  teal: {
    id: 'teal',
    label: 'Midnight Teal',
    tagline: 'Deep navy & studio cyan',
    swatches: ['#070E19', '#54F0CA', '#38BDF8'],
    bgColor: '#070E19',
    topGlow: ['rgba(34, 211, 238, 0.14)', 'rgba(15, 32, 58, 0.25)'],
    bottomGlow: 'rgba(84, 240, 202, 0.09)',
    gridColor: 'rgba(148, 163, 184, 0.045)',
    badgeBg: 'rgba(15, 29, 48, 0.92)',
    badgeBorder: 'rgba(84, 240, 202, 0.4)',
    badgeText: '#E2F8F3',
    accent: '#54F0CA',
    accentSecondary: '#38BDF8',
    avatarFallbackBg: '#112238',
    avatarBorder: 'rgba(84, 240, 202, 0.55)',
    textPrimary: '#FFFFFF',
    textSecondary: '#E2E8F0',
    textMuted: '#94A3B8',
    cardBg: 'rgba(13, 27, 46, 0.92)',
    cardSecondaryBg: 'rgba(15, 36, 56, 0.78)',
    cardBorder: 'rgba(148, 163, 184, 0.24)',
    cardHighlightBorder: 'rgba(84, 240, 202, 0.55)',
    painBeforeBg: 'rgba(36, 17, 29, 0.85)',
    painBeforeBorder: 'rgba(248, 113, 113, 0.4)',
    painBeforeTitle: '#FCA5A5',
    painBeforeText: '#E2E8F0',
    painAfterBg: 'rgba(11, 37, 42, 0.9)',
    painAfterBorder: 'rgba(84, 240, 202, 0.55)',
    painAfterTitle: '#54F0CA',
    painAfterText: '#F8FAFC',
    termBg: '#0B1320',
    termHeaderBg: 'rgba(30, 41, 59, 0.8)',
    termHeaderText: '#94A3B8',
    termBorder: 'rgba(84, 240, 202, 0.4)',
    termPrompt: '#54F0CA',
    termText: '#F8FAFC',
    embedBg: 'rgba(13, 27, 46, 0.92)',
    embedBorder: 'rgba(56, 189, 248, 0.45)',
    embedTitle: '#38BDF8',
    embedText: '#E2E8F0',
    ctaBoxBg: 'rgba(11, 37, 42, 0.92)',
    ctaBoxBorder: 'rgba(84, 240, 202, 0.6)',
    ctaUrlText: '#FFFFFF',
    subtitleBg: '#091925',
    subtitleBorder: 'rgba(84, 240, 202, 0.38)',
    subtitleText: '#F8FAFC',
    counterText: 'rgba(148, 163, 184, 0.85)',
    progTrack: 'rgba(148, 163, 184, 0.2)',
    progFill: '#54F0CA',
  },
  minimalist: {
    id: 'minimalist',
    label: 'Minimalist',
    tagline: 'Crisp Swiss daylight',
    swatches: ['#F8FAFC', '#0F172A', '#0284C7'],
    bgColor: '#F8FAFC',
    topGlow: ['rgba(14, 165, 233, 0.06)', 'rgba(226, 232, 240, 0.2)'],
    bottomGlow: 'rgba(15, 23, 42, 0.03)',
    gridColor: 'rgba(15, 23, 42, 0.045)',
    badgeBg: '#FFFFFF',
    badgeBorder: '#CBD5E1',
    badgeText: '#0F172A',
    accent: '#0284C7',
    accentSecondary: '#0F172A',
    avatarFallbackBg: '#E2E8F0',
    avatarBorder: '#94A3B8',
    textPrimary: '#0F172A',
    textSecondary: '#334155',
    textMuted: '#64748B',
    cardBg: '#FFFFFF',
    cardSecondaryBg: '#F1F5F9',
    cardBorder: '#CBD5E1',
    cardHighlightBorder: '#0284C7',
    painBeforeBg: '#FEF2F2',
    painBeforeBorder: '#FECACA',
    painBeforeTitle: '#B91C1C',
    painBeforeText: '#450A0A',
    painAfterBg: '#F0F9FF',
    painAfterBorder: '#BAE6FD',
    painAfterTitle: '#0369A1',
    painAfterText: '#0F172A',
    termBg: '#0F172A',
    termHeaderBg: '#1E293B',
    termHeaderText: '#94A3B8',
    termBorder: '#334155',
    termPrompt: '#38BDF8',
    termText: '#F8FAFC',
    embedBg: '#FFFFFF',
    embedBorder: '#CBD5E1',
    embedTitle: '#0284C7',
    embedText: '#1E293B',
    ctaBoxBg: '#0F172A',
    ctaBoxBorder: '#0284C7',
    ctaUrlText: '#FFFFFF',
    subtitleBg: '#0F172A',
    subtitleBorder: '#334155',
    subtitleText: '#FFFFFF',
    counterText: '#64748B',
    progTrack: '#CBD5E1',
    progFill: '#0284C7',
  },
  cyberpunk: {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    tagline: 'Neon magenta & cyber cyan',
    swatches: ['#060312', '#00F0FF', '#F43F98'],
    bgColor: '#060312',
    topGlow: ['rgba(0, 240, 255, 0.16)', 'rgba(91, 33, 182, 0.26)'],
    bottomGlow: 'rgba(244, 63, 152, 0.16)',
    gridColor: 'rgba(0, 240, 255, 0.08)',
    badgeBg: 'rgba(14, 7, 36, 0.94)',
    badgeBorder: 'rgba(244, 63, 152, 0.72)',
    badgeText: '#F0FDFF',
    accent: '#00F0FF',
    accentSecondary: '#F43F98',
    avatarFallbackBg: '#170B33',
    avatarBorder: '#00F0FF',
    textPrimary: '#FFFFFF',
    textSecondary: '#E2E8F0',
    textMuted: '#A5B4FC',
    cardBg: 'rgba(13, 8, 34, 0.94)',
    cardSecondaryBg: 'rgba(24, 12, 52, 0.85)',
    cardBorder: 'rgba(0, 240, 255, 0.32)',
    cardHighlightBorder: 'rgba(244, 63, 152, 0.75)',
    painBeforeBg: 'rgba(46, 10, 38, 0.9)',
    painBeforeBorder: 'rgba(244, 63, 152, 0.65)',
    painBeforeTitle: '#FF7AC6',
    painBeforeText: '#FCE7F3',
    painAfterBg: 'rgba(8, 28, 46, 0.92)',
    painAfterBorder: 'rgba(0, 240, 255, 0.7)',
    painAfterTitle: '#00F0FF',
    painAfterText: '#F0FDFF',
    termBg: '#09041C',
    termHeaderBg: 'rgba(30, 14, 68, 0.9)',
    termHeaderText: '#C4B5FD',
    termBorder: 'rgba(0, 240, 255, 0.55)',
    termPrompt: '#F43F98',
    termText: '#ECFEFF',
    embedBg: 'rgba(13, 8, 34, 0.94)',
    embedBorder: 'rgba(244, 63, 152, 0.55)',
    embedTitle: '#F43F98',
    embedText: '#E0F2FE',
    ctaBoxBg: 'rgba(14, 8, 40, 0.96)',
    ctaBoxBorder: '#00F0FF',
    ctaUrlText: '#FFFFFF',
    subtitleBg: 'rgba(10, 5, 28, 0.96)',
    subtitleBorder: '#F43F98',
    subtitleText: '#FFFFFF',
    counterText: 'rgba(0, 240, 255, 0.85)',
    progTrack: 'rgba(165, 180, 252, 0.2)',
    progFill: '#F43F98',
  },
  soft: {
    id: 'soft',
    label: 'Soft',
    tagline: 'Warm cream & sage',
    swatches: ['#FBF7F0', '#0D9488', '#E11D48'],
    bgColor: '#FBF7F0',
    topGlow: ['rgba(251, 191, 36, 0.14)', 'rgba(245, 236, 222, 0.35)'],
    bottomGlow: 'rgba(13, 148, 136, 0.1)',
    gridColor: null,
    badgeBg: '#FFFFFF',
    badgeBorder: '#D6CEC2',
    badgeText: '#292524',
    accent: '#0F766E',
    accentSecondary: '#D97706',
    avatarFallbackBg: '#E7E0D6',
    avatarBorder: '#0F766E',
    textPrimary: '#1C1917',
    textSecondary: '#44403C',
    textMuted: '#78716C',
    cardBg: '#FFFFFF',
    cardSecondaryBg: '#F5EFE6',
    cardBorder: '#E7E0D6',
    cardHighlightBorder: '#0F766E',
    painBeforeBg: '#FFF1F2',
    painBeforeBorder: '#FECDD3',
    painBeforeTitle: '#BE123C',
    painBeforeText: '#4C0519',
    painAfterBg: '#F0FDFA',
    painAfterBorder: '#99F6E4',
    painAfterTitle: '#0F766E',
    painAfterText: '#134E4A',
    termBg: '#1C1917',
    termHeaderBg: '#292524',
    termHeaderText: '#A8A29E',
    termBorder: '#44403C',
    termPrompt: '#2DD4BF',
    termText: '#FAF7F2',
    embedBg: '#FFFFFF',
    embedBorder: '#E7E0D6',
    embedTitle: '#B45309',
    embedText: '#292524',
    ctaBoxBg: '#F0FDFA',
    ctaBoxBorder: '#0F766E',
    ctaUrlText: '#1C1917',
    subtitleBg: '#292524',
    subtitleBorder: '#57534E',
    subtitleText: '#FAF7F2',
    counterText: '#78716C',
    progTrack: '#E7E0D6',
    progFill: '#0F766E',
  },
};

export const VIDEO_THEME_LIST: VideoTheme[] = [
  VIDEO_THEMES.teal,
  VIDEO_THEMES.minimalist,
  VIDEO_THEMES.cyberpunk,
  VIDEO_THEMES.soft,
];

export function getVideoTheme(id?: VideoThemeId): VideoTheme {
  return (id && VIDEO_THEMES[id]) || VIDEO_THEMES.teal;
}
