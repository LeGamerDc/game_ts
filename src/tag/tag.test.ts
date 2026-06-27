import { describe, it, expect } from 'vitest';
import { InvalidKey, type Key } from './db';
import { Tag } from './tag';
import { setupDB, bigDB, lcg } from './fixtures';

describe('Tag closure / exact semantics', () => {
  it('hasTag follows ancestor closure', () => {
    const { db, a, ab, abc } = setupDB();
    const tg = new Tag();
    tg.addTag(db, abc);
    expect(tg.hasTag(abc)).toBe(true);
    expect(tg.hasTag(ab)).toBe(true);
    expect(tg.hasTag(a)).toBe(true);
  });

  it('hasTag does not imply children', () => {
    const { db, a, ab } = setupDB();
    const tg = new Tag();
    tg.addTag(db, a);
    expect(tg.hasTag(a)).toBe(true);
    expect(tg.hasTag(ab)).toBe(false);
  });

  it('hasTagExact ignores hierarchy', () => {
    const { db, a, ab, abc } = setupDB();
    const tg = new Tag();
    tg.addTag(db, abc);
    expect(tg.hasTagExact(abc)).toBe(true);
    expect(tg.hasTagExact(ab)).toBe(false);
    expect(tg.hasTagExact(a)).toBe(false);
  });
});

describe('Tag reference counting', () => {
  it('a tag survives until the last grantor is removed', () => {
    const { db, ab } = setupDB();
    const tg = new Tag();
    tg.addTag(db, ab);
    tg.addTag(db, ab); // 授予两次
    tg.removeTag(db, ab); // 还剩一个授予者
    expect(tg.hasTag(ab)).toBe(true);
    expect(tg.hasTagExact(ab)).toBe(true);
    tg.removeTag(db, ab); // 最后一个授予者移除
    expect(tg.hasTag(ab)).toBe(false);
    expect(tg.hasTagExact(ab)).toBe(false);
  });

  it('removing an absent tag is a no-op (no negative counts)', () => {
    const { db, a } = setupDB();
    const tg = new Tag();
    tg.removeTag(db, a);
    expect(tg.hasTag(a)).toBe(false);
    tg.addTag(db, a);
    tg.removeTag(db, a);
    tg.removeTag(db, a); // 多删一次
    expect(tg.hasTag(a)).toBe(false);
  });

  it('adding an invalid key is ignored', () => {
    const { db } = setupDB();
    const tg = new Tag();
    tg.addTag(db, InvalidKey);
    tg.addTag(db, 9999);
    expect(tg.hasTag(InvalidKey)).toBe(false);
    expect(tg.hasTagExact(InvalidKey)).toBe(false);
    expect(tg.hasTag(9999)).toBe(false);
  });
});

describe('Tag incremental closure maintenance', () => {
  it('shared ancestors survive sibling removal', () => {
    const { db, a, ab, abc, abd } = setupDB();
    const tg = new Tag();
    tg.addTag(db, abc);
    tg.addTag(db, abd);

    tg.removeTag(db, abc);
    expect(tg.hasTag(abc)).toBe(false);
    expect(tg.hasTag(abd)).toBe(true);
    expect(tg.hasTag(ab)).toBe(true); // 被 abd 保留
    expect(tg.hasTag(a)).toBe(true);

    tg.removeTag(db, abd);
    expect(tg.hasTag(abd)).toBe(false);
    expect(tg.hasTag(ab)).toBe(false);
    expect(tg.hasTag(a)).toBe(false);
  });

  it('incremental closure/exact match brute-force recompute (fuzz)', () => {
    const { db, keys } = bigDB();
    const rng = lcg(1);
    const tg = new Tag();
    const ref = new Map<Key, number>(); // 显式 tag -> 授予计数

    for (let step = 0; step < 1500; step++) {
      const k = keys[rng() % keys.length];
      if (rng() % 2 === 0) {
        tg.addTag(db, k);
        ref.set(k, (ref.get(k) ?? 0) + 1);
      } else {
        tg.removeTag(db, k);
        const c = ref.get(k) ?? 0;
        if (c > 0) {
          if (c === 1) ref.delete(k);
          else ref.set(k, c - 1);
        }
      }

      // 从 ref 重算期望的闭包存在性（每个节点是否有不同的显式后代或自身）。
      const wantClosure = new Set<Key>();
      for (const e of ref.keys()) {
        for (let anc = e; anc !== InvalidKey; anc = db.parent(anc)) {
          wantClosure.add(anc);
        }
      }

      for (const q of keys) {
        expect(tg.hasTag(q), `step ${step} closure(${db.string(q)})`).toBe(wantClosure.has(q));
        expect(tg.hasTagExact(q), `step ${step} exact(${db.string(q)})`).toBe((ref.get(q) ?? 0) > 0);
      }
    }
  });
});
