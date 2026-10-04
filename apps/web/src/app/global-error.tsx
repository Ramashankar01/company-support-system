'use client';
import { ErrorPanel } from '@/components/states';
import './globals.css';

// Last resort: used only when the root layout itself fails, so it supplies its own <html>.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset(): void }) {
  return (
    <html lang="en">
      <body><ErrorPanel error={error} reset={reset} full /></body>
    </html>
  );
}
