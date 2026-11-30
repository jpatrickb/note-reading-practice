import { describe, expect, it } from 'vitest';
import { codeFromHash, syncCodeFromHash, syncLink, syncQr } from '../src/core/progress-qr';
import { SYNC_CODE_WORDS, generateSyncCode, normalizeSyncCode, spokenSyncCode } from '../src/core/syncCode';
import { isSyncCode } from '../src/core/syncProtocol';
import { SYNC_WORDS } from '../src/core/syncWords';
import { seededRng } from './helpers';

const seededBytes = (seed: number) => {
  const rng = seededRng(seed);
  return (n: number) => Uint8Array.from({ length: n }, () => Math.floor(rng() * 256));
};

/** Words nobody wants in a child's code (not exhaustive: a guard against the obvious, plus the list rules in syncWords.ts). */
const UNWANTED = ['ass', 'bad', 'dead', 'die', 'kill', 'hate', 'fat', 'ugly', 'dumb', 'stupid', 'sex', 'nude', 'drug', 'gun', 'bomb', 'beer', 'wine', 'damn', 'hell', 'crap', 'poo', 'pee', 'butt', 'bum', 'gay', 'slut', 'devil', 'ghost', 'witch', 'skull', 'blood'];

describe('the word list', () => {
  it('has exactly 512 words, so nine random bits pick one with no bias', () => {
    expect(SYNC_WORDS).toHaveLength(512);
  });

  it('holds lowercase words of 3 to 8 letters, each once, in order', () => {
    for (const w of SYNC_WORDS) expect(w, w).toMatch(/^[a-z]{3,8}$/);
    expect(new Set(SYNC_WORDS).size).toBe(SYNC_WORDS.length);
    expect([...SYNC_WORDS].sort()).toEqual([...SYNC_WORDS]);
  });

  it('has no unwanted words', () => {
    for (const bad of UNWANTED) expect(SYNC_WORDS, bad).not.toContain(bad);
  });

  it('has no two words that are one letter apart, and none that starts another (no fire next to firefly)', () => {
    const oneApart = (a: string, b: string) => {
      if (Math.abs(a.length - b.length) > 1) return false;
      let i = 0;
      let j = 0;
      let d = 0;
      while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
          i++;
          j++;
        } else if (++d > 1) return false;
        else if (a.length > b.length) i++;
        else if (a.length < b.length) j++;
        else {
          i++;
          j++;
        }
      }
      return d + (a.length - i) + (b.length - j) <= 1;
    };
    for (let x = 0; x < SYNC_WORDS.length; x++) {
      for (let y = x + 1; y < SYNC_WORDS.length; y++) {
        const [a, b] = [SYNC_WORDS[x]!, SYNC_WORDS[y]!];
        expect(oneApart(a, b) || b.startsWith(a) || a.startsWith(b), `${a} / ${b}`).toBe(false);
      }
    }
  });

  it('has no word that sounds like another English word (a small denylist, not every homophone)', () => {
    const HOMOPHONES = 'bear bare beach beech dew due reed read plum plumb whale wail rose rows bread bred moose mousse thyme time lyre liar berry bury bee be sundae sunday hare hair deer dear pear pair sail sale blue blew leek leak beet beat toad towed sea see sun son night knight right write ate eight flour flower cell sell steel steal tail tale mail male meet meat pail pale plain plane rain reign road rode sew sow soar sore stair stare tea tee toe tow vain vein wait weight weak week wood would yoke yolk heel heal hole whole lead led mane main none nun oar or peace piece peak peek pole poll ring wring sole soul sweet suite sight site cite sum some tide tied whine wine wrap rap maize maze cymbal symbol nose knows ball bawl brake break cent scent root route dough doe mist missed dye die guessed guest key quay'.split(' ');
    for (const w of HOMOPHONES) expect(SYNC_WORDS, w).not.toContain(w);
  });

  it('never uses a note name as a word on its own', () => {
    for (const w of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) expect(SYNC_WORDS).not.toContain(w);
  });
});

describe('generateSyncCode', () => {
  it('makes four words and two digits, in the shape the server accepts', () => {
    expect(SYNC_CODE_WORDS).toBe(4);
    for (let seed = 1; seed <= 200; seed++) {
      const code = generateSyncCode(seededBytes(seed));
      expect(isSyncCode(code), code).toBe(true);
      const parts = code.split('-');
      expect(parts).toHaveLength(5);
      for (const w of parts.slice(0, 4)) expect(SYNC_WORDS).toContain(w);
      expect(parts[4]).toMatch(/^\d\d$/);
    }
  });

  it('can make three and five words too (the server takes 3 to 5)', () => {
    expect(generateSyncCode(seededBytes(1), 3).split('-')).toHaveLength(4);
    expect(isSyncCode(generateSyncCode(seededBytes(1), 5))).toBe(true);
  });

  it('uses every word and every number about equally (no bias)', () => {
    const rnd = seededBytes(99);
    const seen = new Map<string, number>();
    const digits = new Map<string, number>();
    const N = 6000;
    for (let i = 0; i < N; i++) {
      const parts = generateSyncCode(rnd, 3).split('-');
      for (const w of parts.slice(0, 3)) seen.set(w, (seen.get(w) ?? 0) + 1);
      digits.set(parts[3]!, (digits.get(parts[3]!) ?? 0) + 1);
    }
    expect(seen.size).toBe(SYNC_WORDS.length);
    const expectWord = (N * 3) / SYNC_WORDS.length; // about 35 each
    for (const n of seen.values()) expect(n).toBeGreaterThan(expectWord * 0.3);
    for (const n of seen.values()) expect(n).toBeLessThan(expectWord * 2.2);
    expect(digits.size).toBe(100);
  });

  it('draws from the random source it is given, and never repeats a code for different bytes', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) seen.add(generateSyncCode(seededBytes(seed)));
    expect(seen.size).toBe(300);
  });

  it('uses the secure random source by default', () => {
    expect(isSyncCode(generateSyncCode())).toBe(true);
  });
});

describe('normalizeSyncCode', () => {
  const code = 'plum-tiger-river-kite-42';

  it.each([
    [code],
    ['  PLUM-Tiger-river-KITE-42 '],
    ['plum tiger river kite 42'],
    ['plum  tiger\triver\nkite 42'],
    ['plum_tiger_river_kite_42'],
    ['plum.tiger.river.kite.42'],
    ['plum–tiger—river‐kite−42'],
    ['plum-tiger-river-kite-42-'],
    ['#sync=plum-tiger-river-kite-42'],
    ['sync=plum-tiger-river-kite-42'],
  ])('reads %j as a code', (text) => expect(normalizeSyncCode(text)).toBe(code));

  it.each(['', 'plum-tiger-42', 'plum tiger river kite', 'plum-tiger-river-kite-4', 'plum-tiger-river-kite-421', 'plum-tiger-river-kite-ab', 'plum tiger river kite five 42 more words and more', 'TGVhc3Q='])('does not read %j', (text) => {
    expect(normalizeSyncCode(text)).toBeNull();
  });

  it('accepts three and five words and words that are not in the list (a later build may have a longer list)', () => {
    expect(normalizeSyncCode('plum tiger river 07')).toBe('plum-tiger-river-07');
    expect(normalizeSyncCode('plum tiger river kite moon 07')).toBe('plum-tiger-river-kite-moon-07');
    expect(normalizeSyncCode('zzyzx-tiger-river-kite-07')).toBe('zzyzx-tiger-river-kite-07');
  });

  it('turns a generated code into itself', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const c = generateSyncCode(seededBytes(seed));
      expect(normalizeSyncCode(c)).toBe(c);
      expect(normalizeSyncCode(spokenSyncCode(c).toUpperCase())).toBe(c);
    }
  });
});

describe('sync links and the QR code', () => {
  const code = 'plum-tiger-river-kite-42';

  it('reads the code from #sync= (and nothing else)', () => {
    expect(syncCodeFromHash(`#sync=${code}`)).toBe(code);
    expect(syncCodeFromHash(`#SYNC=${code.toUpperCase()}`)).toBe(code);
    expect(syncCodeFromHash('#sync=plum%20tiger%20river%20kite%2042')).toBe(code);
    expect(syncCodeFromHash('#sync=nonsense')).toBeNull();
    expect(syncCodeFromHash('#sync=')).toBeNull();
    expect(syncCodeFromHash('#import32=ABC')).toBeNull();
    expect(syncCodeFromHash('')).toBeNull();
    expect(syncCodeFromHash('#sync=%E0%A4%A')).toBeNull(); // bad escape
  });

  it('leaves #import32= alone: a sync link is not a progress code and the other way round', () => {
    expect(codeFromHash(`#sync=${code}`)).toBeNull();
    expect(codeFromHash('#import32=ABCDEFG')).not.toBeNull();
    expect(syncCodeFromHash('#import32=ABCDEFG')).toBeNull();
  });

  it('puts the code after #sync= in the link and makes a small QR code', () => {
    expect(syncLink('https://notepractice.example/app/', code)).toBe(`https://notepractice.example/app/#sync=${code}`);
    const qr = syncQr('https://notepractice.jpatrickbeal.com/', code);
    const version = (qr.getModuleCount() - 17) / 4;
    expect(version).toBeLessThanOrEqual(6); // a picture that scans from across a table, whatever the progress
  });
});
