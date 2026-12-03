import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, DM_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-display',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'RepoReel — SendCMS Video Studio',
  description:
    'Vertical 1080x1920 GitHub repository showcase video for DashingMZA/sendcms with Gemini TTS English narration, grounded facts, and export.',
  openGraph: {
    title: 'RepoReel — SendCMS Video Studio',
    description:
      'Vertical 1080x1920 GitHub repository showcase video for DashingMZA/sendcms with Gemini TTS English narration, grounded facts, and export.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RepoReel — SendCMS Video Studio',
    description:
      'Vertical 1080x1920 GitHub repository showcase video for DashingMZA/sendcms with Gemini TTS English narration, grounded facts, and export.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
    >
      <body
        className="bg-[#0B0F17] text-slate-100 antialiased selection:bg-teal-400/30 selection:text-teal-100"
        style={{ fontFamily: 'var(--font-sans), sans-serif' }}
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
