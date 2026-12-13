import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';

const mocks = vi.hoisted(() => ({
  auth: {
    currentUser: null as unknown,
    authStateReady: vi.fn(),
  },
  getRedirectResult: vi.fn(),
  resolveFirebaseUserRole: vi.fn(),
  signInWithPopup: vi.fn(),
  signInWithRedirect: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  getRedirectResult: mocks.getRedirectResult,
  signInWithPopup: mocks.signInWithPopup,
  signInWithRedirect: mocks.signInWithRedirect,
  signOut: mocks.signOut,
}));

vi.mock('../firebase', () => ({
  auth: mocks.auth,
  googleProvider: { providerId: 'google.com' },
  resolveFirebaseUserRole: mocks.resolveFirebaseUserRole,
}));

import {
  completeGoogleRedirectLogin,
  createGoogleAuthSession,
  getGoogleAuthErrorMessage,
  loginWithGoogleClient,
  loginWithGoogleRedirect,
} from './authClient';

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    removeItem: vi.fn((key: string) => values.delete(key)),
    clear: vi.fn(() => values.clear()),
  };
}

const sessionStorage = createStorage();
const localStorage = createStorage();

function createUser(uid = 'firebase-uid'): User {
  return Object.assign(Object.create(null), {
    uid,
    displayName: 'Functionary',
    email: 'official@example.test',
    getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
  }) as User;
}

describe('Google authentication flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    mocks.auth.currentUser = null;
    mocks.auth.authStateReady.mockResolvedValue(undefined);
    vi.stubGlobal('window', { sessionStorage, localStorage });
    vi.stubGlobal('localStorage', localStorage);
  });

  it('keeps popup login and resolves the existing Firebase user role', async () => {
    const user = createUser();
    mocks.signInWithPopup.mockResolvedValue({ user });
    mocks.resolveFirebaseUserRole.mockResolvedValue({
      kind: 'OFFICIAL',
      adminTier: null,
      officialRole: 'READOUT',
    });

    const result = await loginWithGoogleClient();

    expect(mocks.signInWithPopup).toHaveBeenCalledOnce();
    expect(mocks.resolveFirebaseUserRole).toHaveBeenCalledWith(user);
    expect(result).toMatchObject({
      ok: true,
      session: {
        user: {
          uid: 'firebase-uid',
          sessionKind: 'OFFICIAL',
          officialRole: 'READOUT',
          authMethod: 'GOOGLE',
        },
      },
    });
  });

  it('starts redirect login after marking this tab as pending', async () => {
    mocks.signInWithRedirect.mockImplementation(async () => {
      expect(sessionStorage.getItem('passersi_google_redirect_pending_v1')).toBe('true');
    });

    await expect(loginWithGoogleRedirect()).resolves.toEqual({ ok: true });

    expect(mocks.signInWithRedirect).toHaveBeenCalledOnce();
  });

  it('handles a successful redirect result and clears the pending marker', async () => {
    sessionStorage.setItem('passersi_google_redirect_pending_v1', 'true');
    mocks.getRedirectResult.mockResolvedValue({ user: createUser() });
    mocks.auth.authStateReady.mockImplementation(async () => {
      expect(sessionStorage.getItem('passersi_google_redirect_pending_v1')).toBe('true');
    });

    await expect(completeGoogleRedirectLogin()).resolves.toEqual({ status: 'success' });

    expect(sessionStorage.getItem('passersi_google_redirect_pending_v1')).toBeNull();
    expect(mocks.resolveFirebaseUserRole).not.toHaveBeenCalled();
  });

  it('accepts a restored Firebase user when the redirect result is null', async () => {
    sessionStorage.setItem('passersi_google_redirect_pending_v1', 'true');
    mocks.getRedirectResult.mockResolvedValue(null);
    mocks.auth.currentUser = createUser('restored-uid');

    await expect(completeGoogleRedirectLogin()).resolves.toEqual({
      status: 'authenticated-user',
    });

    expect(sessionStorage.getItem('passersi_google_redirect_pending_v1')).toBeNull();
    expect(mocks.auth.authStateReady).toHaveBeenCalledOnce();
  });

  it('keeps a restored Firebase user when redirect-result recovery throws', async () => {
    sessionStorage.setItem('passersi_google_redirect_pending_v1', 'true');
    mocks.getRedirectResult.mockRejectedValue({ code: 'auth/network-request-failed' });
    mocks.auth.currentUser = createUser('restored-after-error-uid');

    await expect(completeGoogleRedirectLogin()).resolves.toEqual({
      status: 'authenticated-user',
    });

    expect(sessionStorage.getItem('passersi_google_redirect_pending_v1')).toBeNull();
  });

  it('treats a normal page load without a pending redirect as no redirect result', async () => {
    mocks.getRedirectResult.mockResolvedValue(null);

    await expect(completeGoogleRedirectLogin()).resolves.toEqual({ status: 'none' });
  });

  it('reports a missing redirect result when a redirect was pending', async () => {
    sessionStorage.setItem('passersi_google_redirect_pending_v1', 'true');
    mocks.getRedirectResult.mockResolvedValue(null);

    await expect(completeGoogleRedirectLogin()).resolves.toMatchObject({
      status: 'error',
      code: 'auth/redirect-result-missing',
    });
  });

  it('reports redirect failures and explains Google user-agent blocks', async () => {
    mocks.signInWithRedirect.mockRejectedValue({
      code: 'auth/operation-not-supported-in-this-environment',
    });
    await expect(loginWithGoogleRedirect()).resolves.toMatchObject({
      ok: false,
      code: 'auth/operation-not-supported-in-this-environment',
    });

    mocks.getRedirectResult.mockRejectedValue({
      code: 'auth/operation-not-allowed',
      customData: {
        _tokenResponse: { error: 'disallowed_useragent' },
      },
    });
    await expect(completeGoogleRedirectLogin()).resolves.toMatchObject({
      status: 'error',
      error: expect.stringContaining('Google har blockerat'),
    });

    expect(
      getGoogleAuthErrorMessage(
        { code: 'auth/unauthorized-domain' },
        'fallback'
      )
    ).toContain('Authorized domains');
    expect(
      getGoogleAuthErrorMessage(
        { code: 'auth/network-request-failed' },
        'fallback'
      )
    ).toContain('Nätverksfel');
  });

  it('reuses the existing role resolver when building the authenticated session', async () => {
    const user = createUser('same-existing-uid');
    mocks.resolveFirebaseUserRole.mockResolvedValue({
      kind: 'ADMIN',
      adminTier: 'RACE_ADMIN',
      officialRole: null,
    });

    const session = await createGoogleAuthSession(user);

    expect(mocks.resolveFirebaseUserRole).toHaveBeenCalledWith(user);
    expect(session?.user.uid).toBe('same-existing-uid');
    expect(session?.user.adminTier).toBe('RACE_ADMIN');
  });
});
