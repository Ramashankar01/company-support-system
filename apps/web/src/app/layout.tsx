import type { ReactNode } from 'react';
import type { Viewport } from 'next';
import '@fontsource-variable/inter';
import { AuthProvider } from '@/components/auth';
import { UiProvider } from '@/components/ui';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import './globals.css';

export const metadata = { title: 'Support Platform', description: 'Customer support and ticketing' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, colorScheme: 'light dark' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} /></head>
      <body>
        <AuthProvider><UiProvider>{children}</UiProvider></AuthProvider>
      </body>
    </html>
  );
}
