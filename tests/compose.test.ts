import { describe, expect, it } from 'vitest';
import {
  deleteSlot, listSlots,
  MAX_BARS, MAX_SAVED, SAVE_KEY, addNote, deleteNote, deleteSaved, fromTune, layout, loadSaved, masteredPitches, newComposition,
  nudgeNote, parseShare, saveComposition, setNoteBeats, shareFragment, toTune,
} from '../src/core/compose';
import { newStudent } from '../src/core/engine';
import { validateTune } from '../src/core/tune';

function nameWith(ids: readonly string[]) {
  const s = newStudent();
  for (const id of ids) Object.assign(s.items[`name:${id}`]!, { unlocked: true, best: 1, n: 6, c: 6 });
  return s;
}
const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const open = new Set(['C4', 'D4', 'E4', 'G4']);
const build = (...notes: [string, number][]) => {
  let c = newComposition('treble');
  for (const [p, b] of notes) {
    const r = addNote(c, p, b, open);
    if (!r.ok) throw new Error(r.reason);
    c = r.comp;
  }
  return c;
};

describe('palette gating from Name It', () => {
  it('lists silver and gold notes per clef; learning notes stay closed', () => {
    const name = nameWith(['treble:E4', 'treble:G4', 'bass:D3']);
    Object.assign(name.items['name:treble:F4']!, { unlocked: true, best: 0 });
    expect([...masteredPitches(name, 'treble')].sort()).toEqual(['E4', 'G4']);
    expect([...masteredPitches(name, 'bass')]).toEqual(['D3']);
    expect(masteredPitches(undefined, 'treble').size).toBe(0);
  });
  it('refuses an unmastered note with a friendly hint', () => {
    const r = addNote(newComposition('treble'), 'A4', 1, open);
    expect(r).toEqual({ ok: false, reason: 'Learn A in Name It to use it here.' });
  });
});

describe('editing', () => {
  it('adds, changes length, nudges and deletes', () => {
    const c = build(['C4', 1], ['E4', 1]);
    expect(c.notes).toHaveLength(2);
    const r = setNoteBeats(c, 0, 2);
    expect(r.ok && r.comp.notes[0]!.beats).toBe(2);
    const up = nudgeNote(c, 0, 1, open);
    expect(up.ok && up.comp.notes[0]!.pitch).toBe('D4');
    expect(nudgeNote(build(['G4', 1]), 0, 1, open).ok).toBe(false);
    const del = deleteNote(c, 0);
    expect(del.ok && del.comp.notes.map((n) => n.pitch)).toEqual(['E4']);
    expect(deleteNote(c, 5).ok).toBe(false);
    expect(setNoteBeats(newComposition('treble'), 0, 1).ok).toBe(false);
  });
  it('stops at 8 bars', () => {
    let c = newComposition('treble');
    for (let i = 0; i < MAX_BARS; i++) {
      const r = addNote(c, 'C4', 4, open);
      expect(r.ok).toBe(true);
      if (r.ok) c = r.comp;
    }
    expect(addNote(c, 'C4', 1, open).ok).toBe(false);
  });
  it('splits a note that crosses a bar line into tied pieces and the tune validates', () => {
    const c = build(['C4', 1], ['D4', 1], ['E4', 1], ['G4', 2]);
    const { pieces, bars } = layout(c);
    expect(pieces.map((p) => [p.pitch, p.beats, !!p.tie])).toEqual([['C4', 1, false], ['D4', 1, false], ['E4', 1, false], ['G4', 1, true], ['G4', 1, false]]);
    expect(bars).toEqual([3]);
    const t = toTune(c)!;
    expect(validateTune(t)).toEqual([]);
    expect(t.notes.at(-1)).toMatchObject({ pitch: 'R' });
    expect(fromTune(t)!.notes).toEqual(c.notes);
  });
  it('works in 3/4 and with a whole note', () => {
    const c = { ...build(['C4', 4]), meter: [3, 4] as const };
    expect(validateTune(toTune(c)!)).toEqual([]);
    expect(fromTune(toTune(c)!)!.notes).toEqual([{ pitch: 'C4', beats: 4 }]);
  });
  it('empty has no tune', () => expect(toTune(newComposition('bass'))).toBeNull());
});

describe('saving', () => {
  it('round-trips and replaces the one being edited', () => {
    const store = mem();
    const a = saveComposition(store, build(['C4', 1], ['E4', 2]));
    expect(a.ok && a.id).toBe('t1');
    expect(loadSaved(store)).toHaveLength(1);
    const b = saveComposition(store, build(['D4', 4]), 't1');
    expect(b.ok && b.saved).toHaveLength(1);
    expect(loadSaved(store)[0]!.text).toContain('D4w');
    expect(deleteSaved(store, 't1')).toEqual([]);
  });
  it('two tabs saving new tunes into one store keep both (each save re-reads the stored list, #154)', () => {
    const store = mem();
    const first = saveComposition(store, build(['C4', 1]));
    const second = saveComposition(store, build(['E4', 1])); // the other tab, which never saw the first
    expect(first.ok && first.id).toBe('t1');
    expect(second.ok && second.id).toBe('t2');
    expect(loadSaved(store).map((t) => t.id)).toEqual(['t1', 't2']);
  });
  it('caps the number of saved tunes', () => {
    const store = mem();
    for (let i = 0; i < MAX_SAVED; i++) expect(saveComposition(store, build(['C4', 4])).ok).toBe(true);
    expect(saveComposition(store, build(['C4', 4])).ok).toBe(false);
  });
  it('fails closed on corrupted storage and keeps a copy before overwriting', () => {
    const bads = ['{not json', '{"a":1}', '"x"', '[1,null,{"id":"t1"},{"id":"../x","text":"treble 4/4 80 C4w"},{"id":"t2","text":"treble 4/4 80 Z9q"}]'];
    for (const bad of bads) {
      const store = mem();
      store.setItem(SAVE_KEY, bad);
      expect(loadSaved(store)).toEqual([]);
    }
    const store = mem();
    store.setItem(SAVE_KEY, '{garbage');
    expect(saveComposition(store, build(['C4', 4])).ok).toBe(true);
    expect(store.m.get(`${SAVE_KEY}:backup`)).toBe('{garbage');
    const throwing = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(loadSaved(throwing)).toEqual([]);
    expect(saveComposition(throwing, build(['C4', 4])).ok).toBe(false);
  });
  it('never destroys unreadable or future-format entries when saving or deleting', () => {
    const store = mem();
    const future = { id: 't2', text: 'treble 4/4 80 C4w', v: 2, extra: [1] };
    const junk = { id: 't9', text: 'nonsense' };
    const raw = [{ id: 't1', text: 'treble 4/4 80 C4w' }, future, 7, junk];
    store.setItem(SAVE_KEY, JSON.stringify(raw));
    const r = saveComposition(store, build(['D4', 4]));
    expect(r.ok && r.id).toBe('t3'); // skips ids that unreadable entries hold
    const after = JSON.parse(store.m.get(SAVE_KEY)!);
    expect(after.slice(0, 4)).toEqual(raw);
    expect(after).toHaveLength(5);
    expect(store.m.get(`${SAVE_KEY}:backup`)).toBe(JSON.stringify(raw));
    // replacing and deleting a readable tune leave the others untouched
    saveComposition(store, build(['E4', 4]), 't1');
    deleteSaved(store, 't3');
    const end = JSON.parse(store.m.get(SAVE_KEY)!);
    expect(end).toHaveLength(4);
    expect(end.slice(1)).toEqual(raw.slice(1));
    // deleting an unreadable entry's id does nothing
    deleteSaved(store, 't9');
    expect(JSON.parse(store.m.get(SAVE_KEY)!)).toEqual(end);
  });
  it('refuses to save when unreadable entries fill the slots, and keeps all of them', () => {
    const store = mem();
    const raw = Array.from({ length: MAX_SAVED + 2 }, (_, i) => ({ id: `x${i}`, text: 'bad' }));
    store.setItem(SAVE_KEY, JSON.stringify(raw));
    const r = saveComposition(store, build(['C4', 4]));
    expect(r).toEqual({ ok: false, reason: `You have ${raw.length} tunes; delete one to save.` });
    expect(JSON.parse(store.m.get(SAVE_KEY)!)).toEqual(raw);
    expect(loadSaved(store)).toEqual([]);
  });
  it('lists unreadable entries as slots a kid can delete, freeing room to save', () => {
    const store = mem();
    const raw = [
      ...Array.from({ length: MAX_SAVED - 1 }, (_, i) => ({ id: `x${i}`, text: 'future format' })),
      { id: 't1', text: 'treble 4/4 80 C4w' },
    ];
    store.setItem(SAVE_KEY, JSON.stringify(raw));
    expect(saveComposition(store, build(['D4', 4])).ok).toBe(false);
    const slots = listSlots(store);
    expect(slots.filter((s) => s.tune === null)).toHaveLength(MAX_SAVED - 1);
    expect(slots[MAX_SAVED - 1]!.tune!.id).toBe('t1');
    deleteSlot(store, 0);
    expect(JSON.parse(store.m.get(SAVE_KEY)!)).toEqual(raw.slice(1));
    expect(store.m.get(`${SAVE_KEY}:backup`)).toBe(JSON.stringify(raw));
    expect(saveComposition(store, build(['D4', 4])).ok).toBe(true);
    deleteSlot(store, 99);
    expect(listSlots(store)).toHaveLength(MAX_SAVED);
  });
  it('keeps good tunes next to bad ones', () => {
    const store = mem();
    store.setItem(SAVE_KEY, JSON.stringify([{ id: 't1', text: 'treble 4/4 80 C4w' }, { id: 't2', text: 'garbage' }]));
    expect(loadSaved(store).map((s) => s.id)).toEqual(['t1']);
  });
});

describe('share link', () => {
  it('round-trips a tune through the fragment', () => {
    const t = toTune(build(['C4', 1], ['D4', 1], ['E4', 2], ['G4', 4]))!;
    const frag = shareFragment(t);
    expect(frag.startsWith('#tune=')).toBe(true);
    expect(frag).not.toMatch(/[ |]/);
    const back = parseShare(frag)!;
    expect(back.notes).toEqual(t.notes);
    expect(back.clef).toBe('treble');
    expect(back.bpm).toBe(t.bpm);
  });
  it('rejects anything that is not a valid tune', () => {
    for (const bad of ['', '#tune=', '#tune=garbage', '#tune=treble_4/4_80_Z9q', '#tune=treble_4/4_80_C4q', '#tune=%E0%A4%A', `#tune=${'C4w_'.repeat(1000)}`, '#other=1']) {
      expect(parseShare(bad), bad).toBeNull();
    }
  });
});

describe('playback with the accompaniment', () => {
  it('autoChords covers any composition (both meters, odd lengths) and the events build without errors', async () => {
    const { autoChords, tuneEvents, tuneBeats } = await import('../src/core/tune');
    for (const meter of [[4, 4], [3, 4]] as const) {
      for (const notes of [[['C4', 1]], [['C4', 1], ['E4', 2], ['G4', 4]], [['G4', 4], ['E4', 4], ['C4', 4]]] as [string, number][][]) {
        const t = toTune({ ...build(...notes), meter })!;
        const chords = autoChords(t);
        expect(chords.reduce((a, c) => a + c.beats, 0), `${meter} ${JSON.stringify(notes)}`).toBeCloseTo(tuneBeats(t));
        const ev = tuneEvents({ ...t, chords }, { accompaniment: true });
        expect(ev.errors).toEqual([]);
        expect(ev.events.some((e) => e.voice === 'chord')).toBe(true);
      }
    }
  });
});

describe('eighth notes (#128)', () => {
  it('are a choice, and fill a bar in pairs', () => {
    const c = build(['C4', 0.5], ['D4', 0.5], ['E4', 1], ['G4', 2]);
    const { pieces, bars } = layout(c);
    expect(pieces.map((p) => p.beats)).toEqual([0.5, 0.5, 1, 2]);
    expect(bars).toEqual([3]);
    expect(validateTune(toTune(c)!)).toEqual([]);
  });
  it('a note crossing the bar line splits into tied pieces; a dotted quarter only where it starts on a beat', () => {
    // E4 eighth ends at beat 2.5; a half note there has 1.5 beats left, but 2.5 is off the beat: quarter + eighth
    const c = build(['C4', 1], ['D4', 1], ['E4', 0.5], ['G4', 2]);
    expect(layout(c).pieces.map((p) => [p.beats, !!p.tie])).toEqual([[1, false], [1, false], [0.5, false], [1, true], [0.5, true], [0.5, false]]);
    // starting on beat 3 with an eighth after: a whole note has 2 beats left in the bar
    const d = build(['C4', 1], ['D4', 1], ['E4', 1], ['G4', 0.5], ['C4', 0.5], ['D4', 2]);
    expect(layout(d).pieces.map((p) => p.beats)).toEqual([1, 1, 1, 0.5, 0.5, 2]);
    // a dotted quarter where 1.5 beats are left and the piece starts on a beat
    const e = build(['C4', 1], ['D4', 1], ['E4', 4]);
    expect(layout(e).pieces.map((p) => [p.beats, !!p.tie])).toEqual([[1, false], [1, false], [2, true], [2, false]]);
    expect(validateTune(toTune(c)!)).toEqual([]);
  });
  it('three beats are a dotted half, never a half tied to a quarter', () => {
    // whole note on beat 2 of 4/4: dotted half, then a quarter in the next bar
    expect(layout(build(['C4', 1], ['D4', 4])).pieces.map((p) => [p.beats, !!p.tie])).toEqual([[1, false], [3, true], [1, false]]);
    // whole note on beat 4: a quarter tied to a dotted half
    const c = build(['C4', 2], ['D4', 1], ['E4', 4]);
    expect(layout(c).pieces.map((p) => [p.beats, !!p.tie])).toEqual([[2, false], [1, false], [1, true], [3, false]]);
    // a full 3/4 bar
    const t = { ...build(['C4', 4]), meter: [3, 4] as [number, number] };
    expect(layout(t).pieces.map((p) => [p.beats, !!p.tie])).toEqual([[3, true], [1, false]]);
  });
  it('the dotted half is also used for the trailing rest', () => {
    expect(toTune(build(['C4', 1]))!.notes.slice(1)).toEqual([{ pitch: 'R', beats: 3 }]);
  });
  it('saved tunes written with a half tied to a quarter open as before and play the same', async () => {
    const { parseTune, tuneEvents } = await import('../src/core/tune');
    const old = parseTune('old', 'treble 4/4 84 C4q D4h~ D4q~ | D4q Rh.');
    const comp = fromTune(old)!;
    expect(comp.notes.map((n) => n.beats)).toEqual([1, 4]);
    const again = toTune(comp)!;
    const sounds = (t: typeof old) => tuneEvents(t, { accompaniment: false }).events.map((e) => [e.midi, e.beat, e.beats]);
    expect(sounds(again)).toEqual(sounds(old));
    // the re-saved text uses a dotted half where the old one tied a half to a quarter
    expect(again.notes.map((n) => [n.pitch, n.beats])).toEqual([['C4', 1], ['D4', 3], ['D4', 1], ['R', 3]]);
  });
  it('the last bar is filled with rests, including an eighth rest', () => {
    const t = toTune(build(['C4', 1], ['D4', 1], ['E4', 1], ['G4', 0.5]))!;
    expect(t.notes.slice(-1)[0]).toEqual({ pitch: 'R', beats: 0.5 });
    expect(validateTune(t)).toEqual([]);
  });
  it('a saved tune with eighths opens again for editing', () => {
    const c = build(['C4', 0.5], ['D4', 0.5], ['E4', 1], ['G4', 2]);
    expect(fromTune(toTune(c)!)).toEqual(c);
    expect(setNoteBeats(c, 2, 0.5).ok).toBe(true);
  });
});
