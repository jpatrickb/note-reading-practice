import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfile, encodeProfile } from '../src/core/codec';
import { type KeyValueStore, loadProfile } from '../src/core/storage';
import { BACKUP_KEY, backupProfile } from '../src/core/syncClient';
import { MAX_BACKUP_CHARS, describeBackupTime, readBackup, restoreBackup, restoreOffer } from '../src/core/syncRestore';
import { ago } from '../src/core/syncManager';
import { GOLDEN_CODES } from './fixtures/codes';

class Mem implements KeyValueStore {
  map = new Map<string, string>();
  full = false;
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => {
    if (this.full) throw new DOMException('full', 'QuotaExceededError');
    this.map.set(k, v);
  };
  removeItem = (k: string) => void this.map.delete(k);
}

const g = GOLDEN_CODES.v3Played!;
const NOW = g.decodeAt;
const BUILD = NOW - 30 * 86_400_000;
const played = decodeProfile(g.code, NOW);
const empty = loadProfile(new Mem());
const code = (p: Profile) => encodeProfile(p, NOW);
const hooks = (log: string[], into: { p?: Profile } = {}) => ({
  beforeApply: () => void log.push('sync-off'),
  apply: (p: Profile) => {
    log.push('apply');
    into.p = p;
  },
});

describe('restoring the pre-sync backup', () => {
  it('offers nothing when there is no backup or it equals the current progress', () => {
    const s = new Mem();
    expect(restoreOffer(s, played, NOW, BUILD)).toBeNull();
    backupProfile(s, played, NOW);
    expect(restoreOffer(s, played, NOW, BUILD)).toBeNull();
  });

  it('offers the backup when it differs, with its date', () => {
    const s = new Mem();
    backupProfile(s, played, NOW - 5 * 3_600_000);
    const offer = restoreOffer(s, empty, NOW, BUILD);
    expect(offer?.kind).toBe('offer');
    if (offer?.kind === 'offer') expect(offer.backup.at).toBe(NOW - 5 * 3_600_000);
  });

  it('restores, keeps the current progress as the new backup, and can be undone', () => {
    const s = new Mem();
    backupProfile(s, played, NOW - 1000);
    const log: string[] = [];
    const out: { p?: Profile } = {};
    expect(restoreBackup(s, empty, NOW, BUILD, hooks(log, out)).kind).toBe('restored');
    expect(log).toEqual(['sync-off', 'apply']);
    expect(code(out.p!)).toBe(code(played));
    const undo = restoreBackup(s, out.p!, NOW, BUILD, hooks([], out));
    expect(undo.kind).toBe('restored');
    expect(code(out.p!)).toBe(code(empty));
  });

  it('a game the backup does not mention goes back to not started, and undo brings it back', () => {
    const s = new Mem();
    backupProfile(s, { ...empty, name: played.name }, NOW);
    const out: { p?: Profile } = {};
    restoreBackup(s, played, NOW, BUILD, hooks([], out));
    expect(code(out.p!)).toBe(code({ ...empty, name: played.name }));
    restoreBackup(s, out.p!, NOW, BUILD, hooks([], out));
    expect(code(out.p!)).toBe(code(played));
  });

  it('fails closed on corrupt, empty, wrong-shaped and oversized backups, and keeps them', () => {
    const raws = ['not json', '[]', 'null', '{"at":1}', '{"at":1,"progress":""}', '{"at":1,"progress":"@@@@"}', JSON.stringify({ at: NOW, progress: 'x'.repeat(MAX_BACKUP_CHARS) })];
    for (const raw of raws) {
      const s = new Mem();
      s.map.set(BACKUP_KEY, raw);
      const log: string[] = [];
      expect(restoreBackup(s, played, NOW, BUILD, hooks(log)).kind).toBe('unreadable');
      expect(log).toEqual([]);
      expect(s.map.get(BACKUP_KEY)).toBe(raw);
      expect(restoreOffer(s, played, NOW, BUILD)?.kind).toBe('problem');
    }
    const big = new Mem();
    big.map.set(BACKUP_KEY, 'y'.repeat(MAX_BACKUP_CHARS + 1));
    expect(readBackup(big, NOW, BUILD)).toEqual({ ok: false, reason: 'big' });
  });

  it('does nothing if the current progress cannot be kept as the new backup', () => {
    const s = new Mem();
    backupProfile(s, played, NOW);
    const before = s.map.get(BACKUP_KEY);
    s.full = true;
    const log: string[] = [];
    expect(restoreBackup(s, empty, NOW, BUILD, hooks(log)).kind).toBe('nospace');
    expect(log).toEqual([]);
    expect(s.map.get(BACKUP_KEY)).toBe(before);
  });

  it('puts the old backup back if applying fails', () => {
    const s = new Mem();
    backupProfile(s, played, NOW);
    const before = s.map.get(BACKUP_KEY);
    const r = restoreBackup(s, empty, NOW, BUILD, {
      beforeApply: () => {},
      apply: () => {
        throw new Error('disk');
      },
    });
    expect(r.kind).toBe('unreadable');
    expect(s.map.get(BACKUP_KEY)).toBe(before);
  });

  it('a doubtful date is not shown as fact but the progress still restores', () => {
    for (const at of [NOW + 400 * 86_400_000, 5, 'yesterday', NaN, undefined]) {
      const s = new Mem();
      s.map.set(BACKUP_KEY, JSON.stringify({ at, progress: code(played) }));
      const b = readBackup(s, NOW, BUILD);
      expect(b.ok && b.at).toBeNull();
      expect(restoreOffer(s, empty, NOW, BUILD)?.kind).toBe('offer');
    }
    expect(describeBackupTime(null, NOW, ago)).toContain('unclear');
    expect(describeBackupTime(NOW - 2 * 86_400_000, NOW, ago)).toContain('2 days ago');
  });
});
