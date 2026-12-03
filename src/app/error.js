'use client';
import { useEffect } from 'react';

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    // Surface the failure for local debugging without shipping it anywhere.
    console.error(error);
  }, [error]);

  return (
    <div className="container">
      <div className="card animate-pop" style={{ maxWidth: 520, margin: '40px auto' }}>
        <h1 className="page-title">Something went wrong</h1>
        <p style={{ color: 'var(--ink-2)', marginBottom: 20 }}>
          This page hit an unexpected error. Your data is safe — try again, and if
          it keeps happening, reload the app.
        </p>
        <button className="btn-primary" style={{ width: '100%' }} onClick={() => reset()}>
          Try again
        </button>
      </div>
    </div>
  );
}
