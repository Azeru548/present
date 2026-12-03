'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { logout } from '@/lib/auth';
import { dashboardPath } from '@/lib/routes';
import { friendlyError } from '@/lib/errors';
import Loading from '@/components/Loading';
import Icon from '@/components/Icon';

export default function AccountRecovery() {
  const { user, role, loading, profileState, refreshUserData } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    if (role) router.replace(dashboardPath(role));
  }, [loading, user, role, router]);

  if (loading) return <Loading text="Checking your account..." />;

  async function handleRetry() {
    setBusy(true);
    setMessage('');
    try {
      const data = await refreshUserData();
      if (data?.role) {
        router.replace(dashboardPath(data.role));
        return;
      }
      setMessage(
        'We still could not find a profile for this account. If you just signed up, sign out and register again.'
      );
    } catch (err) {
      setMessage(friendlyError(err, 'Could not reach the server. Check your connection.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    try {
      await logout();
    } catch {
      // Even if sign-out fails, a hard navigation avoids leaving a half-broken
      // session on screen.
    }
    window.location.assign('/login');
  }

  const failedRead = profileState === 'error';

  return (
    <div className="container">
      <div className="card animate-pop" style={{ maxWidth: 520, margin: '40px auto' }}>
        <div className="auth-icon" aria-hidden="true">
          <Icon name={failedRead ? 'refresh' : 'userCheck'} size={22} />
        </div>
        <h1 className="page-title" style={{ textAlign: 'center' }}>
          {failedRead ? 'We could not load your profile' : 'Your profile is incomplete'}
        </h1>
        <p style={{ color: 'var(--ink-2)', textAlign: 'center', marginBottom: 20 }}>
          {failedRead
            ? 'Your account is signed in, but the profile lookup failed. This is usually a temporary connection problem.'
            : 'This account is signed in but has no role yet, so dashboards cannot open. This can happen if sign-up was interrupted after the account was created.'}
        </p>

        {message && <p className="error">{message}</p>}

        <button
          className="btn-primary"
          style={{ width: '100%' }}
          onClick={handleRetry}
          disabled={busy}
        >
          <Icon name="refresh" size={16} />
          {busy ? 'Checking...' : 'Try again'}
        </button>

        <button
          className="btn-ghost"
          style={{ width: '100%', marginTop: 12 }}
          onClick={handleSignOut}
        >
          <Icon name="logout" size={16} />
          Sign out and start over
        </button>

        {user?.email && (
          <p className="auth-footer">Signed in as {user.email}</p>
        )}
      </div>
    </div>
  );
}
