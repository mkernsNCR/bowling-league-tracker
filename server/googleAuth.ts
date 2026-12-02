import { GoogleAccountConflict, type MemStorage } from './storage';
export { GoogleAccountConflict } from './storage';

interface GoogleProfile {
  id: string;
  displayName?: string;
  emails?: { value: string }[];
}


// Linking requires proof of ownership of both accounts: the current session
// and the Google OAuth response. An email-shaped username is not that proof.
export async function resolveGoogleUser(
  storage: MemStorage,
  profile: GoogleProfile,
  authenticatedUserId?: number,
) {
  if (authenticatedUserId !== undefined) {
    return storage.linkGoogleAccount(authenticatedUserId, profile.id);
  }
  const existing = await storage.getUserByGoogleId(profile.id);
  if (existing) return existing;

  const email = profile.emails?.[0]?.value;
  if (email && await storage.getUserByUsername(email)) {
    throw new GoogleAccountConflict('Sign in to your existing account before linking Google');
  }
  return storage.createUserWithGoogle(
    profile.id,
    profile.displayName?.trim() || email?.trim() || `user_${profile.id}`,
  );
}
