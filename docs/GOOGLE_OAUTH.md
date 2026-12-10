# Google sign-in for AYNQORA

AYNQORA uses `supabase.auth.signInWithOAuth({ provider: 'google' })`. Google is enabled in the AYNQORA Supabase Auth project; the owner confirmed a successful login from the deployed application on December 9, 2026. These steps are retained for team onboarding, future rotation of OAuth credentials, and troubleshooting.

1. Open the [Google Cloud Console](https://console.cloud.google.com/apis/credentials) with an account controlling AYNQORA. If necessary, create a project and set up the OAuth consent/branding screen for your app. For external testing, add authorized testers when Google's OAuth publication status requires it.
2. Create a **Web application** OAuth 2.0 client. Authorized JavaScript origins: `https://aynqora.vercel.app`. Authorized redirect URI: **`https://miekgftdsorknihtrnoa.supabase.co/auth/v1/callback`**. Do **not** point the provider's redirect URI directly to a hash route.
3. Open [Supabase Auth Providers](https://supabase.com/dashboard/project/miekgftdsorknihtrnoa/auth/providers) and enable **Google**. Enter the Google OAuth Client ID and **Client Secret there only**. Do not paste the secret into GitHub or a public client.
4. Check [Supabase Auth URL Configuration](https://supabase.com/dashboard/project/miekgftdsorknihtrnoa/auth/url-configuration): Site URL `https://aynqora.vercel.app`; allow redirect `https://aynqora.vercel.app/**`.
5. In a clean/incognito browser visit `https://aynqora.vercel.app/#/login`, choose **Continuar con Google**, complete Google's account choice, confirm that the browser returns to AYNQORA and that `#/app/overview` opens with a verified Supabase user. Sign out and check the private route blocks unauthenticated access.

Google sign-in shares the same Supabase `auth.users` namespace and the existing PostgreSQL RLS policies as email/password sign-in. Never grant financial privileges based solely on user-editable metadata such as email display names, avatars, or browser localStorage.

**Operational constraints:** Unapproved OAuth consent screens may block accounts other than approved testers; API credentials alone do not automatically satisfy Google's verification requirements. This does not affect email/password login.
