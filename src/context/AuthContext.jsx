import { useEffect, useState } from 'react';
import { DEMO_PROFILES } from '../data/demoData.js';
import { getBackendConnectionStatus, isSupabaseConfigured, supabase } from '../lib/supabase.js';
import { AuthContext } from './authContextValue.js';

const DEMO_USER_STORAGE_KEY = 'civicloop_demo_user_id';

function readInitialDemoProfile() {
  if (isSupabaseConfigured) return null;
  const savedId = localStorage.getItem(DEMO_USER_STORAGE_KEY);
  return DEMO_PROFILES.find((p) => p.id === savedId) || null;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(readInitialDemoProfile);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [authError, setAuthError] = useState(null);
  const backendStatus = getBackendConnectionStatus();

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return undefined;

    let active = true;

    supabase.auth
      .getSession()
      .then(async ({ data, error }) => {
        if (error) throw error;
        if (!active) return;
        setSession(data.session);
        if (data.session?.user) {
          const { data: prof, error: pErr } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', data.session.user.id)
            .single();
          if (pErr) throw pErr;
          if (active) setProfile(prof);
        }
      })
      .catch((err) => {
        if (active) setAuthError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        const { data: prof } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', nextSession.user.id)
          .single();
        setProfile(prof || null);
      } else {
        setProfile(null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signInWithPassword({ email, password }) {
    setAuthError(null);
    if (!isSupabaseConfigured || !supabase) {
      throw new Error(
        'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env, or use the Simulated Demo Sandbox.'
      );
    }
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);

    const { data: prof, error: pErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .single();
    if (pErr) throw new Error(pErr.message);

    setSession(data.session);
    setProfile(prof);
    return prof;
  }

  async function registerCitizen({ fullName, email, phone, password }) {
    setAuthError(null);
    if (!isSupabaseConfigured || !supabase) {
      throw new Error(
        'Supabase is not configured. Citizen registration requires a connected Supabase project.'
      );
    }
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          phone,
        },
      },
    });
    if (error) throw new Error(error.message);
    return data;
  }

  function signInDemoUser(demoProfileId) {
    if (isSupabaseConfigured) {
      throw new Error('Demo persona switching is disabled when connected to live Supabase.');
    }
    const found = DEMO_PROFILES.find((p) => p.id === demoProfileId);
    if (!found) throw new Error('Demo persona not found.');
    localStorage.setItem(DEMO_USER_STORAGE_KEY, found.id);
    setProfile(found);
    return found;
  }

  async function signOut() {
    setAuthError(null);
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut();
      setSession(null);
      setProfile(null);
      return;
    }
    localStorage.removeItem(DEMO_USER_STORAGE_KEY);
    setProfile(null);
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading,
        authError,
        backendStatus,
        isDemoMode: !isSupabaseConfigured,
        signInWithPassword,
        registerCitizen,
        signInDemoUser,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
