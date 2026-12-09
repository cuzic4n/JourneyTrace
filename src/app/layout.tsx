import type { Metadata, Viewport } from 'next';
import { getThemeInitScript } from '@/lib/theme';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';
import './globals.css';

export const metadata: Metadata = {
  title: 'JourneyTrace — AIC Journey Replay & Debugger',
  description:
    'Visual AIC authentication journey replay, log correlation, and AI-assisted troubleshooting console.',
};

export const viewport: Viewport = {
  colorScheme: 'light dark',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { siteTheme } = await getSiteThemeSettings();

  return (
    <html lang="en" data-site-theme={siteTheme} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: getThemeInitScript() }} />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
