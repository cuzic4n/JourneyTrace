import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'PingOne AIC Journey Replay & AI Debugger',
  description:
    'Visual PingOne Advanced Identity Cloud authentication journey replay, log correlation, and AI-assisted troubleshooting console.',
};

export const viewport: Viewport = {
  colorScheme: 'light dark',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
