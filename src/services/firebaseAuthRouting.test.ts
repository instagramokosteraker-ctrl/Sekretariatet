import { describe, expect, it } from 'vitest';
import firebaseConfig from '../../firebase-applet-config.json';
import vercelConfig from '../../vercel.json';

describe('Firebase auth helper routing', () => {
  it('uses the Vercel app domain as Firebase authDomain', () => {
    expect(firebaseConfig.authDomain).toBe('sekretariatet.vercel.app');
  });

  it('proxies Firebase auth helper requests before the SPA fallback', () => {
    const authRewriteIndex = vercelConfig.rewrites.findIndex(
      (rewrite) => rewrite.source === '/__/auth/:path*'
    );
    const spaFallbackIndex = vercelConfig.rewrites.findIndex(
      (rewrite) => rewrite.source === '/((?!api(?:/|$)).*)'
    );

    expect(authRewriteIndex).toBeGreaterThanOrEqual(0);
    expect(vercelConfig.rewrites[authRewriteIndex].destination).toBe(
      'https://ai-studio-applet-webapp-72c01.firebaseapp.com/__/auth/:path*'
    );
    expect(authRewriteIndex).toBeLessThan(spaFallbackIndex);
    expect(vercelConfig.headers).toContainEqual({
      source: '/__/auth/:path*',
      headers: [
        { key: 'Cache-Control', value: 'no-store' },
        { key: 'Vercel-CDN-Cache-Control', value: 'no-store' },
      ],
    });
  });

  it('preserves API rewrites and the SPA fallback', () => {
    expect(vercelConfig.rewrites.slice(1, 3)).toEqual([
      {
        source: '/api/eventor/import-event',
        destination: '/api',
      },
      {
        source: '/api/:path((?!eventor(?:/|$)).*)',
        destination: '/api',
      },
    ]);
    expect(vercelConfig.rewrites.at(-1)).toEqual({
      source: '/((?!api(?:/|$)).*)',
      destination: '/',
    });
  });
});
