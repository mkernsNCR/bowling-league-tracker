import type { Express } from 'express';
import type { Server } from 'http';
import passport from 'passport';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { storage } from './storage';
import type { User } from '../db/schema';
import './auth'; // Load global type augmentations

// Check if Google OAuth is configured
function isGoogleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export async function registerAuthRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  const express = await import('express');
  const router = express.default.Router();

  // POST /api/auth/register
  router.post('/register', async (req, res) => {
    try {
      const { username, password } = req.body;
      
      if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
      }

      if (username.length < 3) {
        return res.status(400).json({ error: 'Username must be at least 3 characters' });
      }

      if (password.length < 4) {
        return res.status(400).json({ error: 'Password must be at least 4 characters' });
      }

      // Check if user already exists
      const existingUser = await storage.getUserByUsername(username);
      if (existingUser) {
        return res.status(400).json({ error: 'Username already taken' });
      }

      // Create new user
      const user = await storage.createUser(username, password);
      
      // Log in the user
      req.login(user, (err) => {
        if (err) {
          return res.status(500).json({ error: 'Failed to login after registration' });
        }
        return res.status(201).json({ 
          id: user.id, 
          username: user.username 
        });
      });
    } catch (error) {
      console.error('Registration error:', error);
      res.status(500).json({ error: 'Failed to register user' });
    }
  });

  // POST /api/auth/login
  router.post('/login', (req, res, next) => {
    passport.authenticate('local', (err: any, user: any, info: any) => {
      if (err) {
        return res.status(500).json({ error: 'Authentication error' });
      }
      if (!user) {
        return res.status(401).json({ error: info?.message || 'Invalid credentials' });
      }
      req.login(user, (loginErr) => {
        if (loginErr) {
          return res.status(500).json({ error: 'Login failed' });
        }
        return res.json({ 
          id: user.id, 
          username: user.username 
        });
      });
    })(req, res, next);
  });

  // POST /api/auth/logout
  router.post('/logout', (req, res) => {
    req.logout((err) => {
      if (err) {
        return res.status(500).json({ error: 'Logout failed' });
      }
      res.json({ success: true });
    });
  });

  // GET /api/auth/me
  router.get('/me', (req, res) => {
    if (req.isAuthenticated()) {
      return res.json({ 
        id: req.user?.id, 
        username: req.user?.username 
      });
    }
    res.status(401).json({ error: 'Not authenticated' });
  });

  // GET /api/auth/google - Initiates OAuth flow (redirects to Google)
  router.get('/google', (req, res, next) => {
    if (!isGoogleConfigured()) {
      return res.status(501).json({ error: 'Google OAuth is not configured' });
    }
    delete req.session.pendingGoogleLinkUserId;
    if (req.isAuthenticated()) {
      const token = randomBytes(32).toString('hex');
      req.session.googleLinkToken = token;
      return res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Link Google account</title><body>
        <h1>Link Google to your current account</h1>
        <p>Your Google account will gain access to your leagues. Confirm your current password to continue, or sign out to use a different account.</p>
        <form method="post" action="/api/auth/google/link">
          <input type="hidden" name="token" value="${token}">
          <label>Current password <input type="password" name="password" autocomplete="current-password" required></label>
          <button type="submit">Link Google account</button>
        </form><a href="/">Cancel</a></body></html>`);
    }
    passport.authenticate('google', {
      scope: ['profile', 'email'],
    })(req, res, next);
  });

  // Explicit linking requires a session token and the current local password.
  router.post('/google/link', async (req, res, next) => {
    if (!isGoogleConfigured()) return res.status(501).json({ error: 'Google OAuth is not configured' });
    const token = req.session.googleLinkToken;
    delete req.session.googleLinkToken;
    if (!req.isAuthenticated() || !token || req.body.token !== token) {
      return res.status(403).send('Open Google linking again to confirm your account.');
    }
    try {
      const user = await storage.getUser(req.user!.id);
      if (!user?.password || typeof req.body.password !== 'string' ||
          !await bcrypt.compare(req.body.password, user.password)) {
        return res.status(403).send('Your current password is required to link Google.');
      }
      req.session.pendingGoogleLinkUserId = user.id;
      passport.authenticate('google', { scope: ['profile', 'email'] })(req, res, next);
    } catch (error) {
      next(error);
    }
  });

  // GET /api/auth/google/callback - Handles OAuth callback
  router.get('/google/callback', (req, res, next) => {
    if (!isGoogleConfigured()) {
      return res.status(501).json({ error: 'Google OAuth is not configured' });
    }
    passport.authenticate('google', {
      successRedirect: '/api/auth/google/success',
      failureRedirect: '/api/auth/google/failure',
    })(req, res, next);
  });

  // GET /api/auth/google/success - OAuth success page (for redirect)
  router.get('/google/success', (req, res) => {
    if (req.isAuthenticated()) {
      res.redirect(`${(process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '')}/`);
    } else {
      res.redirect(`${(process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '')}/login`);
    }
  });

  // GET /api/auth/google/failure - OAuth failure page (for redirect)
  router.get('/google/failure', (req, res) => {
    delete req.session.pendingGoogleLinkUserId;
    const message = req.session.googleAuthError;
    delete req.session.googleAuthError;
    const error = message ? encodeURIComponent(message) : 'google_auth_failed';
    res.redirect(`${(process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '')}/login?error=${error}`);
  });

  // Mount auth routes
  app.use('/api/auth', router);

  return httpServer;
}
