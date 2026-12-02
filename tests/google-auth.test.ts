import { describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { MemStorage } from '../server/storage';
import { GoogleAccountConflict, resolveGoogleUser } from '../server/googleAuth';
import { insertLeagueSchema } from '../shared/schema';

describe('Google accounts', () => {
  it('links an authenticated account without losing its password or leagues', async () => {
    const storage = new MemStorage();
    const local = await storage.createUser('alex@example.com', 'secret');
    const league = await storage.createLeague({
      ...insertLeagueSchema.parse({
        name: 'League', teamSize: 4, gamesPerSession: 3, totalWeeks: 10,
        handicapBasis: 200, handicapPercentage: 80, maxHandicap: 50,
        useHandicap: true, pointsPerWin: 2, pointsPerTie: 1,
        pointsPerLoss: 0, bonusPointsForSeries: false,
      }), userId: local.id,
    });
    const linked = await resolveGoogleUser(storage, {
      id: 'google-1', emails: [{ value: local.username }],
    }, local.id);
    expect(linked.id).toBe(local.id);
    expect(linked.createdAt).toEqual(local.createdAt);
    expect(await bcrypt.compare('secret', linked.password!)).toBe(true);
    expect(await storage.getUserByUsername(local.username)).toEqual(linked);
    expect(await storage.getUserByGoogleId('google-1')).toEqual(linked);
    expect(await storage.getLeaguesByUser(linked.id)).toEqual([league]);
    expect(await resolveGoogleUser(storage, { id: 'google-1' })).toEqual(linked);
    expect(await resolveGoogleUser(storage, { id: 'google-1' }, local.id)).toEqual(linked);
  });

  it('does not link an email-shaped username without an authenticated session', async () => {
    const storage = new MemStorage();
    const local = await storage.createUser('alex@example.com', 'secret');
    await expect(resolveGoogleUser(storage, {
      id: 'google-1', emails: [{ value: local.username }],
    })).rejects.toBeInstanceOf(GoogleAccountConflict);
    expect(await storage.getUserByUsername(local.username)).toEqual(local);
    expect(await storage.getUserByGoogleId('google-1')).toBeUndefined();
  });

  it('disambiguates display names without changing local login or other Google users', async () => {
    const storage = new MemStorage();
    const local = await storage.createUser('Alex', 'secret');
    const first = await resolveGoogleUser(storage, { id: 'google-1', displayName: 'Alex' });
    const second = await resolveGoogleUser(storage, { id: 'google-2', displayName: 'Alex' });
    expect(new Set([local.username, first.username, second.username]).size).toBe(3);
    expect(await storage.getUserByUsername('Alex')).toEqual(local);
    expect(await bcrypt.compare('secret', (await storage.getUserByUsername('Alex'))!.password!)).toBe(true);
    expect(await resolveGoogleUser(storage, { id: 'google-1', displayName: 'Changed' })).toEqual(first);
  });

  it('keeps repeated concurrent Google sign-ins on one identity', async () => {
    const storage = new MemStorage();
    const users = await Promise.all(Array.from({ length: 4 }, () =>
      resolveGoogleUser(storage, { id: 'same-id', displayName: 'Alex' })));
    expect(new Set(users.map(user => user.id)).size).toBe(1);
  });

  it('refuses to move a linked Google identity or replace another linked identity', async () => {
    const storage = new MemStorage();
    const first = await storage.createUser('First', 'secret');
    const second = await storage.createUser('Second', 'secret');
    await resolveGoogleUser(storage, { id: 'google-1' }, first.id);
    await expect(resolveGoogleUser(storage, { id: 'google-1' }, second.id)).rejects.toBeInstanceOf(GoogleAccountConflict);
    await expect(resolveGoogleUser(storage, { id: 'google-2' }, first.id)).rejects.toBeInstanceOf(GoogleAccountConflict);
    expect((await storage.getUserByGoogleId('google-1'))!.id).toBe(first.id);
    expect((await storage.getUser(second.id))!.googleId).toBeNull();
  });

  it('does not let local registration overwrite a Google username', async () => {
    const storage = new MemStorage();
    const google = await resolveGoogleUser(storage, { id: 'google-1', displayName: 'Alex' });
    await expect(storage.createUser('Alex', 'secret')).rejects.toThrow('Username already taken');
    expect(await storage.getUserByUsername('Alex')).toEqual(google);
  });

  it('allows only one concurrent local registration for a username', async () => {
    const storage = new MemStorage();
    const results = await Promise.allSettled([
      storage.createUser('Alex', 'first'), storage.createUser('Alex', 'second'),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  });

  it('reports missing linking sessions accurately and propagates unexpected storage errors', async () => {
    const storage = new MemStorage();
    await expect(resolveGoogleUser(storage, { id: 'google' }, 999)).rejects.toThrow('Sign in again');
    const user = await storage.createUser('Alex', 'secret');
    storage.linkGoogleAccount = async () => { throw new Error('Storage unavailable'); };
    await expect(resolveGoogleUser(storage, { id: 'google' }, user.id)).rejects.toThrow('Storage unavailable');
  });
});
