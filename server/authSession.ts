import 'express-session';

declare module 'express-session' {
  interface SessionData {
    googleLinkToken?: string;
    pendingGoogleLinkUserId?: number;
    googleAuthError?: string;
  }
}
