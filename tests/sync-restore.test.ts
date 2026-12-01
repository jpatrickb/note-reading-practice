import { describe, expect, it } from 'vitest';
import { type Profile, decodeProfile, encodeProfile } from '../src/core/codec';
import { type KeyValueStore, loadProfile, saveProfile, stateKey } from '../src/core/storage';
import { CORE_MODES } from '../src/core/modes';
import { BACKUP_KEY, SYNC_KEY, backupProfile } from '../src/core/syncClient';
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
const SYNC_ON = JSON.stringify({ code: 'plum-tiger-river-kite-42', lastSyncedAt: NOW });
/** Hooks like the app's: sync off forgets the code; `log` says what was called. */
const hooks = (s: KeyValueStore, log: string[] = [], into: { p?: Profile } = {}) => ({
  syncOff: () => {
    log.push('sync-off');
    s.removeItem(SYNC_KEY);
  },
  syncReload: () => void log.push('sync-reload'),
  commit: (p: Profile) => {
    log.push('commit');
    into.p = p;
  },
});
/** A device that has `p` saved, a backup of `backupOf`, and sync on. */
function device(p: Profile, backupOf: Profile, syncOn = true): Mem {
  const s = new Mem();
  saveProfile(s, p);
  backupProfile(s, backupOf, NOW - 1000);
  if (syncOn) s.setItem(SYNC_KEY, SYNC_ON);
  return s;
}
const dump = (s: Mem) => JSON.stringify([...s.map.entries()].sort());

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

  it('restores, keeps the current progress as the new backup, turns sync off, and can be undone', () => {
    const s = device(empty, played);
    const log: string[] = [];
    const out: { p?: Profile } = {};
    const r = restoreBackup(s, empty, NOW, BUILD, hooks(s, log, out));
    expect(r).toMatchObject({ kind: 'restored', syncWasOn: true });
    expect(log).toEqual(['sync-off', 'commit']);
    expect(s.getItem(SYNC_KEY)).toBeNull();
    expect(code(loadProfile(s))).toBe(code(played));
    const undo = restoreBackup(s, out.p!, NOW, BUILD, hooks(s, [], out));
    expect(undo).toMatchObject({ kind: 'restored', syncWasOn: false });
    expect(code(loadProfile(s))).toBe(code(empty));
  });

  it('a game the backup does not mention goes back to not started, and undo brings it back', () => {
    const s = device(played, { ...empty, name: played.name }, false);
    const out: { p?: Profile } = {};
    restoreBackup(s, played, NOW, BUILD, hooks(s, [], out));
    expect(code(loadProfile(s))).toBe(code({ ...empty, name: played.name }));
    restoreBackup(s, out.p!, NOW, BUILD, hooks(s, [], out));
    expect(code(loadProfile(s))).toBe(code(played));
  });

  it('fails closed on corrupt, empty, wrong-shaped and oversized backups, and keeps them', () => {
    const raws = ['not json', '[]', 'null', '{"at":1}', '{"at":1,"progress":""}', '{"at":1,"progress":"@@@@"}', JSON.stringify({ at: NOW, progress: 'x'.repeat(MAX_BACKUP_CHARS) })];
    for (const raw of raws) {
      const s = new Mem();
      s.map.set(BACKUP_KEY, raw);
      const log: string[] = [];
      expect(restoreBackup(s, played, NOW, BUILD, hooks(s, log)).kind).toBe('unreadable');
      expect(log).toEqual([]);
      expect(s.map.get(BACKUP_KEY)).toBe(raw);
      expect(restoreOffer(s, played, NOW, BUILD)?.kind).toBe('problem');
    }
    const big = new Mem();
    big.map.set(BACKUP_KEY, 'y'.repeat(MAX_BACKUP_CHARS + 1));
    expect(readBackup(big, NOW, BUILD)).toEqual({ ok: false, reason: 'big' });
  });

  it('a failed write at ANY single step rolls everything back (progress, backup, sync on/off) and commits nothing', () => {
    // Count the writes of a clean run, then fail each one in turn (and the case where every later write also fails).
    const clean = device(empty, played);
    let writes = 0;
    const count = clean.setItem;
    clean.setItem = (k, v) => {
      writes++;
      count(k, v);
    };
    restoreBackup(clean, empty, NOW, BUILD, hooks(clean));
    expect(writes).toBeGreaterThanOrEqual(2);
    for (let n = 1; n <= writes; n++) {
      for (const sticky of [false, true]) {
        const s = device(empty, played);
        const before = dump(s);
        let i = 0;
        let failed = false;
        const real = s.setItem;
        s.setItem = (k, v) => {
          i++;
          if (i === n || (sticky && failed)) {
            failed = true;
            throw new DOMException('full', 'QuotaExceededError');
          }
          real(k, v);
        };
        const log: string[] = [];
        const r = restoreBackup(s, empty, NOW, BUILD, hooks(s, log));
        expect(log, `write ${n} sticky=${sticky}`).not.toContain('commit');
        if (r.kind === 'stuck') {
          expect(sticky).toBe(true);
        } else {
          expect(r.kind, `write ${n}`).toBe('failed');
          expect(dump(s), `write ${n} sticky=${sticky}`).toBe(before);
        }
        expect(log).toContain('sync-reload');
      }
    }
  });

  it('a failure midway through a multi-key save leaves no mix', () => {
    const s = device(empty, played);
    const before = dump(s);
    // Fail the second progress key written (the first one went through).
    const names = CORE_MODES.map((m) => stateKey(m.engine));
    let stateWrites = 0;
    const real = s.setItem;
    s.setItem = (k, v) => {
      if (names.includes(k) && ++stateWrites === 2) throw new DOMException('full', 'QuotaExceededError');
      real(k, v);
    };
    expect(restoreBackup(s, empty, NOW, BUILD, hooks(s)).kind).toBe('failed');
    expect(stateWrites).toBeGreaterThanOrEqual(2);
    expect(dump(s)).toBe(before);
    expect(s.getItem(SYNC_KEY)).toBe(SYNC_ON);
  });

  it('a write that does not read back (silently dropped) is a failure and is rolled back', () => {
    const s = device(empty, played);
    const before = dump(s);
    const real = s.setItem;
    const names = CORE_MODES.map((m) => stateKey(m.engine));
    s.setItem = (k, v) => {
      if (names.includes(k) && v !== s.getItem(k)) return; // the browser says OK but keeps nothing
      real(k, v);
    };
    // Make the dropped write matter: the restored progress differs from what is stored.
    expect(restoreBackup(s, empty, NOW, BUILD, hooks(s)).kind).toBe('failed');
    expect(dump(s)).toBe(before);
  });

  it('if even the rollback cannot write, it says stuck, keeps the in-memory progress and never commits', () => {
    const s = device(empty, played);
    const real = s.setItem;
    let n = 0;
    s.setItem = (k, v) => {
      if (++n >= 2) throw new DOMException('full', 'QuotaExceededError');
      real(k, v);
    };
    const log: string[] = [];
    expect(restoreBackup(s, empty, NOW, BUILD, hooks(s, log)).kind).toBe('stuck');
    expect(log).not.toContain('commit');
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

describe('a restore replaces on purpose (#154)', () => {
  it('writes a new profile generation, so a tab holding the replaced progress cannot merge it back', () => {
    const s = device(played, empty, false);
    const out = restoreBackup(s, played, NOW, BUILD, { ...hooks(s), newId: () => 'restored-1' });
    expect(out.kind).toBe('restored');
    expect(s.map.get('nrp:v1:gen')).toBe('restored-1');
  });

  it('a failed restore puts the old generation (or none) back', () => {
    const s = device(played, empty, false);
    s.map.set('nrp:v1:gen', 'before');
    const set = s.setItem;
    s.setItem = (k, v) => {
      if (k === 'nrp:v1:gen') throw new DOMException('full', 'QuotaExceededError');
      set(k, v);
    };
    expect(restoreBackup(s, played, NOW, BUILD, { ...hooks(s), newId: () => 'x' }).kind).toBe('failed');
    expect(s.map.get('nrp:v1:gen')).toBe('before');
  });
});

describe('a restore keeps unusable stored text aside (#154)', () => {
  it('newer-version text in a progress key is copied aside before the restore writes over it', () => {
    const s = device(played, empty, false);
    const key = stateKey(CORE_MODES.find((m) => m.id === 'letters')!.engine);
    s.map.set(key, '{"version":2,"from":"tomorrow"}');
    expect(restoreBackup(s, played, NOW, BUILD, { ...hooks(s), newId: () => 'r' }).kind).toBe('restored');
    expect(s.map.get(`${key}:unreadable`)).toBe('{"version":2,"from":"tomorrow"}');
  });

  it('with no room for that copy nothing is restored', () => {
    const s = device(played, empty, false);
    const key = stateKey(CORE_MODES.find((m) => m.id === 'letters')!.engine);
    s.map.set(key, '{"version":2}');
    const before = dump(s);
    const set = s.setItem;
    s.setItem = (k, v) => {
      if (k.includes(':unreadable')) throw new DOMException('full', 'QuotaExceededError'); // the restore would fit, the copy does not
      set(k, v);
    };
    expect(restoreBackup(s, played, NOW, BUILD, { ...hooks(s), newId: () => 'r' }).kind).toBe('failed');
    s.setItem = set;
    expect(dump(s)).toBe(before);
  });
});
