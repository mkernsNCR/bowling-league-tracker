import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer } from 'node:http';
import { registerAuthRoutes } from '../server/authRoutes';
import passport from 'passport';
import { storage } from '../server/storage';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('Google OAuth redirects', () => {
  it.each([
    ['', '/', '/login', '/login?error=google_auth_failed'],
    ['https://bowling.example/', 'https://bowling.example/', 'https://bowling.example/login', 'https://bowling.example/login?error=google_auth_failed'],
  ])('uses the configured frontend or same origin (%s)', async (base, success, login, failure) => {
    vi.stubEnv('FRONTEND_URL', base);
    const app = express();
    await registerAuthRoutes(createServer(), app);
    const router = app._router.stack.find((layer: any) => layer.name === 'router').handle;
    const invoke = (path: string, authenticated: boolean) => {
      const route = router.stack.find((layer: any) => layer.route?.path === path).route;
      const redirect = vi.fn();
      route.stack[0].handle({ isAuthenticated: () => authenticated, session: {} }, { redirect });
      return redirect.mock.calls[0][0];
    };
    expect(invoke('/google/success', true)).toBe(success);
    expect(invoke('/google/success', false)).toBe(login);
    expect(invoke('/google/failure', false)).toBe(failure);
  });
});

describe('explicit Google linking', () => {
  async function routes() {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret');
    const app = express();
    await registerAuthRoutes(createServer(), app);
    const router = app._router.stack.find((layer: any) => layer.name === 'router').handle;
    return (path: string) => router.stack.find((layer: any) => layer.route?.path === path).route.stack[0].handle;
  }

  it('shows confirmation instead of silently linking a signed-in user', async () => {
    const route = await routes();
    const authenticate = vi.spyOn(passport, 'authenticate');
    const session: any = {};
    const send = vi.fn();
    route('/google')({ isAuthenticated: () => true, session }, { type: () => ({ send }) });
    expect(session.googleLinkToken).toMatch(/^[a-f0-9]{64}$/);
    expect(session.pendingGoogleLinkUserId).toBeUndefined();
    expect(send.mock.calls[0][0]).toContain('Current password');
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('requires both the session token and current password before starting OAuth', async () => {
    const route = await routes();
    const user = await storage.createUser('link-confirmation-test', 'secret');
    const middleware = vi.fn();
    const authenticate = vi.spyOn(passport, 'authenticate').mockReturnValue(middleware);
    for (const [token, password, expected] of [
      ['wrong-token', 'secret', 403], ['session-token', 'wrong-password', 403],
      ['session-token', 'secret', undefined],
    ] as const) {
      const session: any = { googleLinkToken: 'session-token' };
      const status = vi.fn().mockReturnValue({ send: vi.fn() });
      const next = vi.fn();
      await route('/google/link')({
        isAuthenticated: () => true, user, session, body: { token, password },
      }, { status }, next);
      expect(next).not.toHaveBeenCalled();
      expect(session.googleLinkToken).toBeUndefined();
      if (expected) {
        expect(status).toHaveBeenCalledWith(expected);
        expect(session.pendingGoogleLinkUserId).toBeUndefined();
      } else {
        expect(session.pendingGoogleLinkUserId).toBe(user.id);
        expect(authenticate).toHaveBeenCalledWith('google', { scope: ['profile', 'email'] });
        expect(middleware).toHaveBeenCalled();
      }
    }
  });
});
