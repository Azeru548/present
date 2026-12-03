import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="container">
      <div className="card animate-pop" style={{ maxWidth: 520, margin: '40px auto', textAlign: 'center' }}>
        <h1 className="page-title">Page not found</h1>
        <p style={{ color: 'var(--ink-2)', marginBottom: 20 }}>
          That link does not point anywhere in Present.
        </p>
        <Link href="/" className="btn-primary">
          Back to home
        </Link>
      </div>
    </div>
  );
}
