import { describe, it, expect } from 'vitest';
import { build, DB, InvalidKey, type Key } from './db';
import { setupDB } from './fixtures';

describe('DB.build', () => {
  it('auto-creates ancestors', () => {
    const db = build(['a.b.c']);
    const abc = db.lookup('a.b.c')!;
    const ab = db.lookup('a.b')!;
    const a = db.lookup('a')!;
    expect(db.parent(abc)).toBe(ab);
    expect(db.parent(ab)).toBe(a);
    expect(db.parent(a)).toBe(InvalidKey);
    expect(db.string(ab)).toBe('a.b');
  });

  it('is case-insensitive, stores normalized', () => {
    const db = build(['A.B.C']);
    const id1 = db.lookup('a.b.c')!;
    const id2 = db.lookup('A.B.C')!;
    expect(id1).toBe(id2);
    expect(db.string(id1)).toBe('a.b.c');
  });

  it('rejects malformed tags', () => {
    for (const bad of ['', '.', 'a.', '.a', 'a..b', 'a.b.', '..', 'a...b']) {
      expect(() => build([bad]), bad).toThrow();
    }
  });

  it('rejects more than 65535 tags', () => {
    const gen = function* (): Generator<string> {
      for (let i = 0; i < (1 << 16) + 1; i++) {
        yield `t${i}`;
      }
    };
    expect(() => build(gen())).toThrow();
  });

  it('reuses shared prefixes', () => {
    const db = build(['a.b.c', 'a.b.d']);
    const ab = db.lookup('a.b')!;
    const abc = db.lookup('a.b.c')!;
    const abd = db.lookup('a.b.d')!;
    expect(db.parent(abc)).toBe(ab);
    expect(db.parent(abd)).toBe(ab);
  });

  it('assigns stable ids regardless of input order', () => {
    const db1 = build(['a.b', 'x', 'a.c']);
    const db2 = build(['x', 'a.c', 'a.b']);
    for (const s of ['a', 'a.b', 'a.c', 'x']) {
      expect(db1.lookup(s)).toBe(db2.lookup(s));
    }
  });

  it('parent id is always smaller than child', () => {
    const { db, ab, abc, abd, xy } = setupDB();
    for (const child of [ab, abc, abd, xy] as Key[]) {
      expect(db.parent(child)).toBeLessThan(child);
    }
  });
});

describe('DB queries', () => {
  it('isAncestor (ancestor-or-self)', () => {
    const { db, a, ab, abc, abd, x } = setupDB();
    expect(db.isAncestor(a, abc)).toBe(true);
    expect(db.isAncestor(ab, abc)).toBe(true);
    expect(db.isAncestor(a, a)).toBe(true); // 含自身
    expect(db.isAncestor(abc, a)).toBe(false);
    expect(db.isAncestor(abc, abd)).toBe(false); // 兄弟
    expect(db.isAncestor(x, abc)).toBe(false); // 独立根
    expect(db.isAncestor(InvalidKey, abc)).toBe(false);
  });

  it('lookup unknown', () => {
    const { db } = setupDB();
    expect(db.lookup('does.not.exist')).toBeUndefined();
  });

  it('invalid key accessors', () => {
    const { db } = setupDB();
    expect(db.parent(InvalidKey)).toBe(InvalidKey);
    expect(db.string(InvalidKey)).toBe('_');
    expect(db.string(9999)).toBe('_');
    expect(db.valid(InvalidKey)).toBe(false);
    expect(db.valid(9999)).toBe(false);
  });

  it('valid rejects negative / fractional / NaN keys (TS Key=number guard)', () => {
    const { db } = setupDB();
    expect(db.valid(-1)).toBe(false);
    expect(db.valid(1.5)).toBe(false);
    expect(db.valid(NaN)).toBe(false);
    expect(db.valid(Infinity)).toBe(false);
    expect(db.parent(-1)).toBe(InvalidKey);
    expect(db.string(-1)).toBe('_');
  });

  it('build rejects a bare string (would otherwise iterate chars)', () => {
    expect(() => build('a.b.c' as unknown as Iterable<string>)).toThrow();
  });
});
