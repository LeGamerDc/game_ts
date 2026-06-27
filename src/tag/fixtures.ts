// 测试夹具（对应 Go tag 测试里的 setupDB / tagWith / bigDB）。非 *.test.ts，不会被 vitest 收集。
import { build, type DB, type Key } from './db';
import { Tag } from './tag';

/**
 * 构建大多数测试使用的层级：
 *   a ─ a.b ─ a.b.c
 *            ╰ a.b.d
 *   x ─ x.y
 *   z
 */
export function setupDB(): {
  db: DB;
  a: Key;
  ab: Key;
  abc: Key;
  abd: Key;
  x: Key;
  xy: Key;
  z: Key;
} {
  const db = build(['a.b.c', 'a.b.d', 'x.y', 'z']);
  const mustLookup = (s: string): Key => {
    const id = db.lookup(s);
    if (id === undefined) throw new Error(`tag ${s} should exist`);
    return id;
  };
  return {
    db,
    a: mustLookup('a'),
    ab: mustLookup('a.b'),
    abc: mustLookup('a.b.c'),
    abd: mustLookup('a.b.d'),
    x: mustLookup('x'),
    xy: mustLookup('x.y'),
    z: mustLookup('z'),
  };
}

export function tagWith(db: DB, ...ids: Key[]): Tag {
  const tg = new Tag();
  for (const id of ids) {
    tg.addTag(db, id);
  }
  return tg;
}

/** 构建 6×6×6 三层森林，返回 db 和全部 id（叶子 + 祖先）。 */
export function bigDB(): { db: DB; keys: Key[] } {
  const tags: string[] = [];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 6; k++) {
        tags.push(`r${i}.s${j}.t${k}`);
      }
    }
  }
  const db = build(tags);
  const keys: Key[] = [];
  const add = (s: string): void => {
    const id = db.lookup(s);
    if (id === undefined) throw new Error(s);
    keys.push(id);
  };
  for (let i = 0; i < 6; i++) {
    add(`r${i}`);
    for (let j = 0; j < 6; j++) {
      add(`r${i}.s${j}`);
      for (let k = 0; k < 6; k++) {
        add(`r${i}.s${j}.t${k}`);
      }
    }
  }
  return { db, keys };
}

/** 确定性 LCG，供 fuzz 测试复现。 */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}
