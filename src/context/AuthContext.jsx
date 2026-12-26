// src/context/AuthContext.jsx
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [auth, setAuth] = useState({ session: null, profile: null, loading: true, error: '' });
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [profileAttempt, setProfileAttempt] = useState(0);
  const { session, profile, error } = auth;
  const pending = profile?.role === 'driver' && profile.driver_approved !== true;
  const retry = useCallback(() => {
    if (session) setProfileAttempt(value => value + 1);
    else setSessionAttempt(value => value + 1);
  }, [session]);

  useEffect(() => {
    let active = true;
    let receivedEvent = false;
    function applySession(session) {
      if (!active) return;
      setAuth(previous => {
        if (session && previous.session === session) return previous;
        const profile = session && previous.profile?.id === session.user.id ? previous.profile : null;
        return { session, profile, loading: Boolean(session && !profile), error: '' };
      });
    }

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session && event !== 'SIGNED_OUT') return;
      receivedEvent = true;
      applySession(session);
    });
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) throw error;
      if (!receivedEvent) applySession(data.session);
    }).catch(error => {
      if (!active || receivedEvent) return;
      console.error('Falha ao recuperar a sessão', error);
      setAuth(previous => ({ ...previous, loading: false, error: 'Não foi possível recuperar a sessão. Verifique sua conexão.' }));
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [sessionAttempt]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const userId = session.user.id;
    async function loadProfile() {
      try {
        const { data, error } = await supabase.from('profiles')
          .select('id, role, name, driver_approved').eq('id', userId).single();
        if (error && error.code !== 'PGRST116') throw error;
        if (!active) return;
        const valid = data?.id === userId && ['admin', 'driver'].includes(data.role);
        setAuth(current => current.session !== session ? current : {
          ...current, profile: valid ? data : null, loading: false,
          error: valid ? '' : 'Conta sem perfil de acesso. Fale com o administrador.'
        });
      } catch (error) {
        if (!active) return;
        console.error('Falha ao consultar o perfil', error);
        setAuth(current => current.session !== session ? current : {
          ...current, loading: false, error: 'Não foi possível atualizar o perfil. Verifique sua conexão.'
        });
      }
    }
    loadProfile();
    return () => { active = false; };
  }, [session, profileAttempt]);

  useEffect(() => {
    if (!pending && !error) return;
    const interval = window.setInterval(retry, 15000);
    window.addEventListener('online', retry);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', retry);
    };
  }, [pending, error, retry]);

  useEffect(() => {
    if (!pending) return;
    const channel = supabase.channel(`approval:${session.user.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${session.user.id}` }, retry)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [pending, session, retry]);

  async function signOut() {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch (error) {
      console.error('Falha ao encerrar sessão', error);
      setAuth(current => ({ ...current, error: 'Não foi possível sair. Verifique sua conexão.' }));
    }
  }

  return (
    <AuthContext.Provider value={{ ...auth, pending, retry, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
