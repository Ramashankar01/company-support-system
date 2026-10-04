import Link from 'next/link';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="center">
      <div className="card" style={{ maxWidth: 480, textAlign: 'center' }}>
        <h1>Page not found</h1>
        <p className="muted" style={{ margin: '8px 0 20px' }}>The address may be mistyped, or the page may have moved.</p>
        <Link href="/" className="btn primary">Go to the start page</Link>
      </div>
    </main>
  );
}
