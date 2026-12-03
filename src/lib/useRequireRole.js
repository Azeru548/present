'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { dashboardPath, loginPath } from '@/lib/routes';

export function useRequireRole(requiredRole) {
  const auth = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (auth.loading) return;
    if (!auth.user) {
      router.replace(loginPath(requiredRole));
      return;
    }
    // Signed in but the profile could not be resolved: send the user somewhere
    // that can explain the problem and retry, instead of hanging on a spinner.
    if (auth.profileState === 'missing' || auth.profileState === 'error') {
      router.replace('/account-recovery');
      return;
    }
    if (auth.role && auth.role !== requiredRole) {
      router.replace(dashboardPath(auth.role));
    }
  }, [auth.loading, auth.user, auth.role, auth.profileState, requiredRole, router]);

  return {
    ...auth,
    ready: !auth.loading && !!auth.user && auth.role === requiredRole,
  };
}
