import passport from 'passport';
import './authSession';
import { Strategy as LocalStrategy } from 'passport-local';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import bcrypt from 'bcryptjs';
import type { User } from '../db/schema';
import { storage } from './storage';
import { GoogleAccountConflict, resolveGoogleUser } from './googleAuth';
import type { Request, Response, NextFunction } from 'express';

// Load env vars
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_CALLBACK_URL = process.env.GOOGLE_CALLBACK_URL || `http://localhost:${parseInt(process.env.PORT || '5000', 10)}/api/auth/google/callback`;

// Extend Express User to include our User fields
declare global {
  namespace Express {
    interface User {
      id: number;
      username: string;
      password: string | null;
      googleId: string | null;
      createdAt: Date;
    }
  }
}

// Serialize user to session
passport.serializeUser((user: any, done) => {
  done(null, user.id);
});

// Deserialize user from session
passport.deserializeUser(async (id: number, done) => {
  try {
    const user = await storage.getUser(id);
    done(null, user);
  } catch (err) {
    done(err, null);
  }
});

// Configure Local Strategy
passport.use(
  new LocalStrategy(
    {
      usernameField: 'username',
      passwordField: 'password',
    },
    async (username, password, done) => {
      try {
        const user = await storage.getUserByUsername(username);
        if (!user) {
          return done(null, false, { message: 'Invalid username or password' });
        }
        
        // Use bcrypt to compare passwords
        if (!user.password) {
          return done(null, false, { message: 'Please sign in with Google' });
        }
        const isValid = await bcrypt.compare(password, user.password);
        if (!isValid) {
          return done(null, false, { message: 'Invalid username or password' });
        }
        
        return done(null, user);
      } catch (err) {
        return done(err);
      }
    }
  )
);

// Configure Google OAuth2 Strategy
if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
        callbackURL: GOOGLE_CALLBACK_URL,
        passReqToCallback: true,
        state: true,
      },
      async (req, accessToken, refreshToken, profile, done) => {
        try {
          const linkUserId = req.session.pendingGoogleLinkUserId;
          delete req.session.pendingGoogleLinkUserId;
          if (linkUserId !== undefined && req.user?.id !== linkUserId) {
            throw new GoogleAccountConflict('Sign in again before linking Google');
          }
          const user = await resolveGoogleUser(storage, profile, linkUserId);
          return done(null, user);
        } catch (err) {
          if (err instanceof GoogleAccountConflict) {
            req.session.googleAuthError = err.message;
            return done(null, false, { message: err.message });
          }
          return done(err);
        }
      }
    )
  );
}

// Auth middleware
export function isAuthenticated(req: Request, res: Response, next: NextFunction) {
  if (req.isAuthenticated()) {
    return next();
  }
  res.status(401).json({ error: 'Unauthorized' });
}

// Optional auth - continues whether authenticated or not
export function optionalAuth(req: Request, res: Response, next: NextFunction) {
  if (req.isAuthenticated()) {
    return next();
  }
  // Continue without user
  return next();
}

export { passport };
