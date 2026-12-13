import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  auth,
  googleProvider,
  resolveFirebaseUserRole,
} from '../firebase';
import type {
  AuthSessionUser,
} from '../types/sportident';

export interface StoredAuthSession {
  token: string;
  user: AuthSessionUser;
}

const SESSION_STORAGE_KEY = 'passersi_auth_session_v1';
const GOOGLE_REDIRECT_PENDING_KEY = 'passersi_google_redirect_pending_v1';

type AuthListener = (session: StoredAuthSession | null) => void;
const listeners = new Set<AuthListener>();

export interface GoogleRedirectError {
  code: string;
  error: string;
}

export type GoogleRedirectResult =
  | { status: 'none' | 'success' | 'authenticated-user' }
  | ({ status: 'error' } & GoogleRedirectError);

function logGoogleRedirectDiagnostic(
  stage: string,
  details: Record<string, boolean | string>
): void {
  console.info('[Google redirect diagnostic]', { stage, ...details });
}

function getGoogleAuthErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  const message = err instanceof Error ? err.message : String(err ?? '');
  return message.match(/auth\/[a-z0-9-]+/i)?.[0].toLowerCase() || '';
}

function isGoogleDisallowedUserAgent(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const details = err as {
    code?: unknown;
    message?: unknown;
    customData?: { _tokenResponse?: { error?: unknown; error_description?: unknown } };
  };
  const text = [
    details.code,
    details.message,
    details.customData?._tokenResponse?.error,
    details.customData?._tokenResponse?.error_description,
  ].filter((value): value is string => typeof value === 'string').join(' ');
  return /disallowed[_\s-]*user[_\s-]*agent/i.test(text);
}

export function getGoogleAuthErrorMessage(err: unknown, fallback: string): string {
  if (isGoogleDisallowedUserAgent(err)) {
    return 'Google har blockerat inloggningen eftersom webbläsaren inte är tillåten för OAuth. Använd en vanlig webbläsare. Vi försöker inte kringgå Googles begränsning.';
  }

  switch (getGoogleAuthErrorCode(err)) {
    case 'auth/unauthorized-domain':
      return 'Den här webbadressen är inte godkänd för Firebase-inloggning. Be administratören kontrollera Firebase Authorized domains.';
    case 'auth/operation-not-supported-in-this-environment':
      return 'Google-omdirigering stöds inte i den här webbläsarmiljön. Öppna PasserSI i en vanlig webbläsare.';
    case 'auth/network-request-failed':
      return 'Nätverksfel under Google-inloggningen. Kontrollera anslutningen och försök igen.';
    case 'auth/web-storage-unsupported':
      return 'Webbläsaren blockerar den lagring som krävs för säker inloggning. Öppna PasserSI i en vanlig webbläsare.';
    case 'auth/redirect-result-missing':
      return 'Google-inloggningen återkom utan ett verifierbart resultat. Starta om inloggningen.';
    case 'auth/popup-blocked':
      return 'Webbläsaren blockerade inloggningsfönstret. Prova knappen ”Fortsätt med Google i samma flik”.';
    default:
      return err instanceof Error && err.message ? err.message : fallback;
  }
}

function redirectError(err: unknown): GoogleRedirectResult {
  const code = getGoogleAuthErrorCode(err) || 'auth/redirect-failed';
  return {
    status: 'error',
    code,
    error: getGoogleAuthErrorMessage(err, 'Google-inloggningen misslyckades.'),
  };
}

function clearPendingGoogleRedirect(): void {
  if (typeof window !== 'undefined') {
    window.sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
  }
}

export function hasPendingGoogleRedirect(): boolean {
  if (typeof window === 'undefined') return false;
  return window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === 'true';
}

export function apiWebSocketUrl(path: string): string {
  const url = new URL(path, window.location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

export function getStoredAuthSession(): StoredAuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuthSession;
    if (!parsed?.token || !parsed?.user) return null;
    if (parsed.user.expiresAt && Date.parse(parsed.user.expiresAt) < Date.now()) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    if (parsed.user.authMethod !== 'GOOGLE') {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setStoredAuthSession(session: StoredAuthSession | null): void {
  if (typeof window === 'undefined') return;
  if (session) {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } else {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  }
  listeners.forEach((cb) => cb(session));
}

export function subscribeAuthSession(cb: AuthListener): () => void {
  listeners.add(cb);
  cb(getStoredAuthSession());
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Wrapper around fetch for Secretariat `/api/*` endpoints that automatically
 * attaches the active session token if available.
 */
export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const session = getStoredAuthSession();
  const headers = new Headers(init.headers || {});
  let token = session?.token;
  if (auth.currentUser) {
    try {
      token = await auth.currentUser.getIdToken();
      if (session && session.token !== token) {
        session.token = token;
        try {
          localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
        } catch {
          // ignore storage error
        }
      }
    } catch {
      // Keep existing token
    }
  }
  if (token) {
    headers.set('x-passersi-token', token);
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    ...init,
    headers,
  });
}

function logNonJsonApiResponse(response: Response, body: string): void {
  console.error('API returned a non-JSON response:', {
    url: response.url,
    status: response.status,
    contentType: response.headers.get('content-type'),
    body,
  });
}

function getJsonErrorMessage(body: string, fallbackMessage: string): string {
  try {
    const payload = JSON.parse(body) as { error?: unknown; message?: unknown };
    if (typeof payload.error === 'string' && payload.error.trim()) return payload.error;
    if (typeof payload.message === 'string' && payload.message.trim()) return payload.message;
  } catch {
    // Non-JSON response bodies are logged separately.
  }
  return fallbackMessage;
}

/**
 * Reads JSON API responses consistently and prevents HTML/plain-text platform
 * error pages from surfacing as JSON.parse exceptions in the UI.
 */
export async function readApiResponseJson<T>(
  response: Response,
  fallbackMessage: string,
  includeHttpStatus = false
): Promise<T> {
  const body = await response.text();
  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.toLowerCase().includes('application/json');

  if (!response.ok) {
    if (!isJson) logNonJsonApiResponse(response, body);
    const message = isJson
      ? getJsonErrorMessage(body, fallbackMessage)
      : fallbackMessage;
    throw new Error(
      includeHttpStatus && !message.startsWith(`HTTP ${response.status}:`)
        ? `HTTP ${response.status}: ${message}`
        : message
    );
  }

  if (!isJson) {
    logNonJsonApiResponse(response, body);
    throw new Error(fallbackMessage);
  }

  try {
    return JSON.parse(body) as T;
  } catch {
    logNonJsonApiResponse(response, body);
    throw new Error(fallbackMessage);
  }
}

export async function ensureApiResponseOk(
  response: Response,
  fallbackMessage: string
): Promise<void> {
  if (response.ok) return;
  const body = await response.text();
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    logNonJsonApiResponse(response, body);
    throw new Error(fallbackMessage);
  }
  throw new Error(getJsonErrorMessage(body, fallbackMessage));
}

/**
 * Client-side session verification. Does NOT call /api/auth/...
 */
export async function verifyStoredSessionOnline(): Promise<StoredAuthSession | null> {
  return getStoredAuthSession();
}

export async function createGoogleAuthSession(user: User): Promise<StoredAuthSession | null> {
  const token = await user.getIdToken();
  const role = await resolveFirebaseUserRole(user);
  if (!role) return null;

  const isOfficial = role.kind === 'OFFICIAL';
  return {
    token,
    user: {
      sessionKind: isOfficial ? 'OFFICIAL' : 'ADMIN',
      uid: user.uid,
      displayName: user.displayName || user.email || 'Administratör',
      email: user.email,
      adminTier: role.adminTier,
      officialRole: role.officialRole || 'ALL',
      lockedEventId: null,
      lockedEventName: null,
      authMethod: 'GOOGLE',
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
    },
  };
}

/**
 * Client-side Firebase Google sign-in using signInWithPopup & GoogleAuthProvider.
 * Zero requests to /api/auth/...
 */
export async function loginWithGoogleClient(): Promise<
  { ok: true; session: StoredAuthSession } | { ok: false; error: string; code?: string }
> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    const session = await createGoogleAuthSession(credential.user);
    if (!session) {
      await signOut(auth);
      return {
        ok: false,
        error: 'Kontot saknar en tilldelad roll för LIVE-Appen. Be en administratör bjuda in dig under Klubbadmin & Behörighet.',
      };
    }
    setStoredAuthSession(session);
    return { ok: true, session };
  } catch (err: unknown) {
    return {
      ok: false,
      error: getGoogleAuthErrorMessage(err, 'Google-inloggning misslyckades.'),
      code: getGoogleAuthErrorCode(err),
    };
  }
}

export async function loginWithGoogleRedirect(): Promise<
  { ok: true } | { ok: false; error: string; code: string }
> {
  try {
    if (typeof window === 'undefined') {
      throw Object.assign(new Error('Redirect login requires a browser window.'), {
        code: 'auth/operation-not-supported-in-this-environment',
      });
    }
    window.sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, 'true');
    logGoogleRedirectDiagnostic('redirect-started', { pendingMarkerStored: true });
    await signInWithRedirect(auth, googleProvider);
    return { ok: true };
  } catch (err: unknown) {
    try {
      clearPendingGoogleRedirect();
    } catch {
      return {
        ok: false,
        error: `${getGoogleAuthErrorMessage(err, 'Google-inloggningen misslyckades.')} Redirectstatusen kunde inte rensas från webbläsaren.`,
        code: getGoogleAuthErrorCode(err) || 'auth/web-storage-unsupported',
      };
    }
    return {
      ok: false,
      error: getGoogleAuthErrorMessage(err, 'Google-inloggningen misslyckades.'),
      code: getGoogleAuthErrorCode(err),
    };
  }
}

let redirectResultPromise: Promise<GoogleRedirectResult> | null = null;

export function completeGoogleRedirectLogin(): Promise<GoogleRedirectResult> {
  if (redirectResultPromise) return redirectResultPromise;

  const resultPromise = readGoogleRedirectResult();
  redirectResultPromise = resultPromise;
  void resultPromise.then(
    () => {
      if (redirectResultPromise === resultPromise) redirectResultPromise = null;
    },
    () => {
      if (redirectResultPromise === resultPromise) redirectResultPromise = null;
    }
  );
  return resultPromise;
}

async function readGoogleRedirectResult(): Promise<GoogleRedirectResult> {
  if (typeof window === 'undefined') return { status: 'none' };

  let redirectWasPending = false;
  try {
    redirectWasPending =
      window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === 'true';
    if (redirectWasPending) {
      logGoogleRedirectDiagnostic('return-handler-started', { pendingMarkerFound: true });
    }
  } catch (err: unknown) {
    logGoogleRedirectDiagnostic('pending-marker-read-failed', {
      errorCode: getGoogleAuthErrorCode(err) || 'storage-unavailable',
    });
    return {
      status: 'error',
      code: 'auth/web-storage-unsupported',
      error: getGoogleAuthErrorMessage(
        err,
        'Webbläsaren kunde inte läsa redirectstatusen. Öppna PasserSI i en vanlig webbläsare.'
      ),
    };
  }

  let redirectResult: Awaited<ReturnType<typeof getRedirectResult>>;
  try {
    redirectResult = await getRedirectResult(auth);
    await auth.authStateReady();
  } catch (err: unknown) {
    let hasFirebaseUser = Boolean(auth.currentUser);
    try {
      await auth.authStateReady();
      hasFirebaseUser = Boolean(auth.currentUser);
    } catch (authStateError: unknown) {
      logGoogleRedirectDiagnostic('auth-state-initialization-failed', {
        errorCode: getGoogleAuthErrorCode(authStateError) || 'unknown',
      });
    }

    if (redirectWasPending) {
      logGoogleRedirectDiagnostic('redirect-callback-failed', {
        errorCode: getGoogleAuthErrorCode(err) || 'unknown',
        firebaseUserPresent: hasFirebaseUser,
      });
    }
    try {
      clearPendingGoogleRedirect();
    } catch {
      logGoogleRedirectDiagnostic('pending-marker-cleanup-failed', {
        firebaseUserPresent: hasFirebaseUser,
      });
      if (hasFirebaseUser) return { status: 'authenticated-user' };
      return {
        status: 'error',
        code: getGoogleAuthErrorCode(err) || 'auth/web-storage-unsupported',
        error: `${getGoogleAuthErrorMessage(err, 'Google-inloggningen misslyckades.')} Redirectstatusen kunde inte rensas från webbläsaren.`,
      };
    }
    if (hasFirebaseUser) return { status: 'authenticated-user' };
    return redirectError(err);
  }

  const hasFirebaseUser = Boolean(auth.currentUser);
  if (redirectWasPending) {
    logGoogleRedirectDiagnostic('firebase-restore-complete', {
      redirectResultPresent: Boolean(redirectResult),
      firebaseUserPresent: hasFirebaseUser,
    });
  }
  try {
    clearPendingGoogleRedirect();
  } catch {
    logGoogleRedirectDiagnostic('pending-marker-cleanup-failed', {
      firebaseUserPresent: hasFirebaseUser,
    });
    if (!redirectResult && hasFirebaseUser) return { status: 'authenticated-user' };
    if (redirectResult) return { status: 'success' };
    return {
      status: 'error',
      code: 'auth/web-storage-unsupported',
      error: 'Redirectstatusen kunde inte rensas från webbläsaren. Öppna PasserSI i en vanlig webbläsare.',
    };
  }

  if (redirectResult) return { status: 'success' };
  if (hasFirebaseUser) return { status: 'authenticated-user' };
  if (redirectWasPending) {
    return redirectError(Object.assign(new Error('Redirect result missing.'), {
      code: 'auth/redirect-result-missing',
    }));
  }
  return { status: 'none' };
}

export async function logoutSecretariatSession(): Promise<void> {
  setStoredAuthSession(null);
  try {
    await signOut(auth);
  } catch {
    // Ignore offline signOut errors
  }
}
