# Firebase redirect authentication on Vercel

The web app is served from `https://sekretariatet.vercel.app`. Firebase redirect authentication is configured to use that same host as its `authDomain`, with Vercel proxying `/__/auth/*` to the Firebase project's `firebaseapp.com` auth helper. This avoids relying on cross-origin helper storage in browsers that restrict it.

## Required manual Firebase and Google settings

In the Firebase project used by PasserSI:

1. In **Authentication → Settings → Authorized domains**, add `sekretariatet.vercel.app`.
2. Keep the existing Firebase `firebaseapp.com` domain authorized during the transition.
3. In **Authentication → Sign-in method → Google**, confirm Google sign-in remains enabled.

In the Google Cloud project associated with that Firebase Google provider, update the OAuth 2.0 **Web application** client:

- Add this **Authorized redirect URI**:
  `https://sekretariatet.vercel.app/__/auth/handler`
- Add this **Authorized JavaScript origin**:
  `https://sekretariatet.vercel.app`
- Keep the existing Firebase `firebaseapp.com` callback/origin during the transition if other deployed builds may still use it.

Do not change the provider, Firebase project, Firebase user accounts, or role assignments. Changing `authDomain` and proxying the helper does not migrate Firebase users or change their UIDs.

## Vercel and Preview considerations

The `/__/auth/:path*` external rewrite must remain before the SPA fallback and must forward requests without a browser-visible redirect. Browser and Vercel CDN caching are disabled for this auth-helper path.

Vercel Preview deployments use deployment-specific hostnames. A Preview build using a different hostname is not same-origin with the configured `sekretariatet.vercel.app` auth domain. For Preview testing, use a stable authorized alias with matching proxy/configuration or a separate environment-specific Firebase config and OAuth redirect registration.

After the manual console settings are complete, verify the auth helper route and test redirect and popup sign-in in the supported browsers. Google may still reject OAuth in a particular browser; this configuration does not bypass Google's browser restrictions.
