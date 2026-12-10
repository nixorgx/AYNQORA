/**
 * AYNQORA browser authentication adapter.
 * The publishable key is safe for the browser. Never pass service_role / secret keys.
 * Session identity is verified with auth.getUser() (network request), not getSession().
 */
export function validatePublicConfig(config = {}) {
  const url = String(config.supabaseUrl || '').trim();
  const key = String(config.supabasePublishableKey || '').trim();
  const allowedOrigin = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url);
  const allowedKey = (key.startsWith('sb_publishable_') && key.length > 25) ||
    (key.startsWith('eyJ') && key.length > 100); // legacy anonymous JWT
  return allowedOrigin && allowedKey && !key.startsWith('sb_secret_');
}

export function createAuthService(config = {}, sdk = globalThis.supabase) {
  if (!validatePublicConfig(config)) {
    return { configured: false, available: false, reason: 'Falta configurar SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY.',
      getUser: async () => null, subscribe: () => () => {} };
  }
  if (typeof sdk?.createClient !== 'function') {
    return { configured: true, available: false, reason: 'No se pudo cargar el SDK de autenticación.',
      getUser: async () => null, subscribe: () => () => {} };
  }
  const client = sdk.createClient(
    config.supabaseUrl.replace(/\/$/, ''), config.supabasePublishableKey,
    { auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true } },
  );
  return {
    configured: true,
    available: true,
    client,
    async getUser() {
      // getUser contacts the server; getSession alone is untrusted local storage.
      const { data, error } = await client.auth.getUser();
      if (error) return null;
      return data?.user || null;
    },
    async signInWithGoogle() {
      // Google OAuth is configured in Supabase Auth Providers; no Google secret in frontend.
      const redirectTo = `${location.origin}${location.pathname}?auth=google`;
      const { data, error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo, queryParams: { prompt: 'select_account' } },
      });
      if (error) throw error;
      return data;
    },
    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },
    async signUp(email, password) {
      const { data, error } = await client.auth.signUp({
        email, password,
        options: { emailRedirectTo: `${location.origin}${location.pathname}#/login` },
      });
      if (error) throw error;
      return data;
    },
    async resetPassword(email) {
      const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: `${location.origin}${location.pathname}#/reset`,
      });
      if (error) throw error;
    },
    async updatePassword(password) {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
    },
    async signOut() {
      const { error } = await client.auth.signOut();
      if (error) throw error;
    },
    subscribe(fn) {
      const { data } = client.auth.onAuthStateChange(fn);
      return () => data.subscription.unsubscribe();
    },
  };
}
