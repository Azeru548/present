'use client';
import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { getUserData, getUserDataWithRetry } from '@/lib/auth';

const AuthContext = createContext(null);

// profileState:
//   loading    – auth resolved, profile fetch in flight
//   ready      – signed in with a role
//   missing    – signed in, but no profile document / no role on it
//   error      – signed in, profile read failed for a transient reason
//   anonymous  – signed out
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [userData, setUserData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [profileState, setProfileState] = useState('loading');

  useEffect(() => {
    // Face models are loaded on demand by the face flows (enrollment and
    // check-in). Never pull several MB of weights for a signed-out visitor.
    if (!auth) {
      setLoading(false);
      setProfileState('anonymous');
      return undefined;
    }

    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setLoading(true);
      try {
        if (!firebaseUser) {
          setUser(null);
          setRole(null);
          setUserData(null);
          setProfileState('anonymous');
          return;
        }
        setUser(firebaseUser);
        setProfileState('loading');

        // getUserDataWithRetry throws on a read failure; distinguish that from
        // a profile that genuinely does not exist so the UI can offer recovery
        // instead of spinning forever.
        let data;
        try {
          data = await getUserDataWithRetry(firebaseUser.uid);
        } catch {
          try {
            data = await getUserData(firebaseUser.uid);
          } catch {
            setProfileState('error');
            return;
          }
        }

        if (data?.role) {
          setUserData(data);
          setRole(data.role);
          setProfileState('ready');
        } else {
          setUserData(data || null);
          setRole(null);
          setProfileState('missing');
        }
      } finally {
        setLoading(false);
      }
    });
    return unsub;
  }, []);

  const refreshUserData = useCallback(async () => {
    if (!auth?.currentUser) return null;
    try {
      const d = await getUserDataWithRetry(auth.currentUser.uid);
      setUserData(d);
      setRole(d?.role || null);
      setProfileState(d?.role ? 'ready' : 'missing');
      return d;
    } catch {
      setProfileState('error');
      return null;
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, role, userData, loading, profileState, refreshUserData }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
