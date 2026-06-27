import { describe, it, expect } from 'vitest';
import { type Key } from './db';
import { Tag } from './tag';
import {
  Expr,
  ExprOp,
  Query,
  allTags,
  anyTags,
  noTags,
  allTagsExact,
  anyTagsExact,
  noTagsExact,
  and,
  or,
  nor,
  newQuery,
  newQueryExpr,
} from './query';
import { setupDB, tagWith, bigDB, lcg } from './fixtures';

function matchesNothing(q: Query): void {
  const { db, abc, x, z } = setupDB();
  expect(new Tag().match(q)).toBe(false);
  expect(tagWith(db, abc).match(q)).toBe(false);
  expect(tagWith(db, x).match(q)).toBe(false);
  expect(tagWith(db, z).match(q)).toBe(false);
  expect(tagWith(db, abc, x, z).match(q)).toBe(false);
}

describe('newQuery convenience (all/none/some)', () => {
  it('empty query matches everything', () => {
    const { db, abc, z } = setupDB();
    const q = newQuery(db, [], [], []);
    expect(q.root.op).toBe(ExprOp.True);
    expect(tagWith(db, abc, z).match(q)).toBe(true);
    expect(new Tag().match(q)).toBe(true);
  });

  it('nil DB is an error', () => {
    expect(() => newQuery(null as unknown as never, [], [], [])).toThrow();
  });

  it('omitted / null clauses match everything (Go nil-slice parity)', () => {
    const { db, abc } = setupDB();
    expect(newQuery(db).root.op).toBe(ExprOp.True);
    expect(newQuery(db, null, null, null).root.op).toBe(ExprOp.True);
    expect(tagWith(db, abc).match(newQuery(db))).toBe(true);
  });

  it('explicit false query matches nothing (Go zero-value Query equivalent)', () => {
    const q = new Query(new Expr(ExprOp.False));
    expect(q.root.op).toBe(ExprOp.False);
    matchesNothing(q);
  });

  it('all / none / some combined', () => {
    const { db, ab, abc, abd, x, z } = setupDB();
    const q = newQuery(db, [ab], [z], [x, abd]);
    expect(tagWith(db, abc, x).match(q)).toBe(true);
    expect(tagWith(db, abd).match(q)).toBe(true);
    expect(tagWith(db, abc).match(q)).toBe(false); // some 不满足
    expect(tagWith(db, abc, x, z).match(q)).toBe(false); // none 违反
    expect(tagWith(db, x).match(q)).toBe(false); // all 不满足
  });

  it('all uses hierarchy', () => {
    const { db, a, ab, abc } = setupDB();
    const q = newQuery(db, [ab], [], []);
    expect(tagWith(db, abc).match(q)).toBe(true);
    expect(tagWith(db, ab).match(q)).toBe(true);
    expect(tagWith(db, a).match(q)).toBe(false);
  });

  it('none uses hierarchy', () => {
    const { db, a, ab, abc, z } = setupDB();
    const q = newQuery(db, [], [a], []);
    expect(tagWith(db, abc).match(q)).toBe(false);
    expect(tagWith(db, z).match(q)).toBe(true);
    const q2 = newQuery(db, [], [ab], []);
    expect(tagWith(db, a).match(q2)).toBe(true);
  });

  it('empty some clause is omitted (not AnyTags([]) == false)', () => {
    const { db, ab, abc } = setupDB();
    const q = newQuery(db, [ab], [], []);
    expect(tagWith(db, abc).match(q)).toBe(true);
  });
});

describe('impossible queries never match (no construction error)', () => {
  it('all=[a.b.c] none=[a] is a contradiction', () => {
    const { db, a, abc } = setupDB();
    const q = newQuery(db, [abc], [a], []);
    matchesNothing(q);
  });

  it('same tag in all and none', () => {
    const { db, a } = setupDB();
    const q = newQuery(db, [a], [a], []);
    matchesNothing(q);
  });

  it('invalid key in all matches nothing', () => {
    const { db } = setupDB();
    const q = newQuery(db, [9999], [], []);
    matchesNothing(q);
  });

  it('invalid key in none is harmless', () => {
    const { db, abc } = setupDB();
    const q = newQuery(db, [], [9999], []);
    expect(tagWith(db, abc).match(q)).toBe(true);
  });
});

describe('leaf normalization', () => {
  it('all keeps most specific', () => {
    const { db, a, ab, abc } = setupDB();
    const q = newQueryExpr(db, allTags(a, ab, abc));
    expect(q.root.op).toBe(ExprOp.AllTags);
    expect(q.root.tags).toEqual([abc]);
    expect(tagWith(db, abc).match(q)).toBe(true);
    expect(tagWith(db, ab).match(q)).toBe(false);
  });

  it('none keeps broadest', () => {
    const { db, a, ab, abc } = setupDB();
    const q = newQueryExpr(db, noTags(abc, ab, a));
    expect(q.root.op).toBe(ExprOp.NoTags);
    expect(q.root.tags).toEqual([a]);
  });

  it('some keeps broadest', () => {
    const { db, a, ab, abc } = setupDB();
    const q = newQueryExpr(db, anyTags(abc, ab, a));
    expect(q.root.op).toBe(ExprOp.AnyTags);
    expect(q.root.tags).toEqual([a]);
  });

  it('dedups', () => {
    const { db, abc } = setupDB();
    const q = newQueryExpr(db, allTags(abc, abc, abc));
    expect(q.root.tags).toEqual([abc]);
  });

  it('does not mutate caller slice', () => {
    const { db, a, ab, abc } = setupDB();
    const all: Key[] = [abc, ab, a];
    const cp = all.slice();
    newQuery(db, all, [], []);
    expect(all).toEqual(cp);
  });
});

describe('constant folding', () => {
  it('empty leaf folding', () => {
    const { db } = setupDB();
    expect(newQueryExpr(db, allTags()).root.op).toBe(ExprOp.True);
    expect(newQueryExpr(db, noTags()).root.op).toBe(ExprOp.True);
    expect(newQueryExpr(db, anyTags()).root.op).toBe(ExprOp.False);
  });

  it('And folds a false child to false', () => {
    const { db, abc } = setupDB();
    const q = newQueryExpr(db, and(allTags(abc), anyTags() /* false */));
    expect(q.root.op).toBe(ExprOp.False);
    matchesNothing(q);
  });

  it('Or folds a true child to true', () => {
    const { db, abc } = setupDB();
    const q = newQueryExpr(db, or(allTags(abc), allTags() /* true */));
    expect(q.root.op).toBe(ExprOp.True);
    expect(new Tag().match(q)).toBe(true);
  });

  it('single-child And unwraps', () => {
    const { db, abc } = setupDB();
    const q = newQueryExpr(db, and(allTags(abc)));
    expect(q.root.op).toBe(ExprOp.AllTags);
  });
});

describe('nested expression trees', () => {
  it('Or of Ands', () => {
    const { db, abc, abd, x, z } = setupDB();
    const q = newQueryExpr(db, or(and(allTags(abc), allTags(x)), and(allTags(abd), allTags(z))));
    expect(tagWith(db, abc, x).match(q)).toBe(true);
    expect(tagWith(db, abd, z).match(q)).toBe(true);
    expect(tagWith(db, abc, z).match(q)).toBe(false);
    expect(tagWith(db, abd, x).match(q)).toBe(false);
    expect(tagWith(db, abc).match(q)).toBe(false);
  });

  it('Nor', () => {
    const { db, abc, x, z } = setupDB();
    const q = newQueryExpr(db, nor(allTags(abc), allTags(x)));
    expect(tagWith(db, z).match(q)).toBe(true);
    expect(new Tag().match(q)).toBe(true);
    expect(tagWith(db, abc).match(q)).toBe(false);
    expect(tagWith(db, x).match(q)).toBe(false);
  });

  it('single-child Nor stays a negation', () => {
    const { db, abc, z } = setupDB();
    const q = newQueryExpr(db, nor(allTags(abc)));
    expect(q.root.op).toBe(ExprOp.Nor);
    expect(tagWith(db, z).match(q)).toBe(true);
    expect(tagWith(db, abc).match(q)).toBe(false);
  });

  it('deeply nested', () => {
    const { db, a, abc, abd, x, xy, z } = setupDB();
    const q = newQueryExpr(db, and(allTags(a), or(allTags(x), allTags(z)), nor(allTags(abd))));
    expect(tagWith(db, abc, xy).match(q)).toBe(true);
    expect(tagWith(db, abc, z).match(q)).toBe(true);
    expect(tagWith(db, abc).match(q)).toBe(false);
    expect(tagWith(db, abd, x).match(q)).toBe(false);
    expect(tagWith(db, x).match(q)).toBe(false);
  });
});

describe('exact leaves', () => {
  it('exact ignores hierarchy', () => {
    const { db, a, abc } = setupDB();
    const q = newQueryExpr(db, allTagsExact(a));
    expect(tagWith(db, a).match(q)).toBe(true);
    expect(tagWith(db, abc).match(q)).toBe(false);
  });

  it('exact does not collapse', () => {
    const { db, a, ab, abc } = setupDB();
    const q = newQueryExpr(db, allTagsExact(a, ab));
    expect(q.root.op).toBe(ExprOp.AllTagsExact);
    expect(q.root.tags).toEqual([a, ab]);
    expect(tagWith(db, a, ab).match(q)).toBe(true);
    expect(tagWith(db, abc).match(q)).toBe(false);
    expect(tagWith(db, a).match(q)).toBe(false);
  });

  it('noTagsExact', () => {
    const { db, a, abc } = setupDB();
    const q = newQueryExpr(db, noTagsExact(a));
    expect(tagWith(db, abc).match(q)).toBe(true);
    expect(tagWith(db, a).match(q)).toBe(false);
  });

  it('anyTagsExact', () => {
    const { db, a, ab, abc } = setupDB();
    const q = newQueryExpr(db, anyTagsExact(a, ab));
    expect(tagWith(db, a).match(q)).toBe(true);
    expect(tagWith(db, ab).match(q)).toBe(true);
    expect(tagWith(db, abc).match(q)).toBe(false);
  });
});

describe('normalization preserves semantics (fuzz)', () => {
  it('normalized Match agrees with raw eval over random trees', () => {
    const { db, keys } = bigDB();
    const rng = lcg(7);

    const gen = (depth: number): Expr => {
      if (depth <= 0 || rng() % 3 === 0) {
        const n = (rng() % 3) + 1;
        const ts: Key[] = [];
        for (let i = 0; i < n; i++) ts.push(keys[rng() % keys.length]);
        switch (rng() % 6) {
          case 0:
            return allTags(...ts);
          case 1:
            return anyTags(...ts);
          case 2:
            return noTags(...ts);
          case 3:
            return allTagsExact(...ts);
          case 4:
            return anyTagsExact(...ts);
          default:
            return noTagsExact(...ts);
        }
      }
      const kn = (rng() % 3) + 1;
      const kids: Expr[] = [];
      for (let i = 0; i < kn; i++) kids.push(gen(depth - 1));
      switch (rng() % 3) {
        case 0:
          return and(...kids);
        case 1:
          return or(...kids);
        default:
          return nor(...kids);
      }
    };

    for (let trial = 0; trial < 400; trial++) {
      const e = gen(3);
      const q = newQueryExpr(db, e);
      const tg = new Tag();
      const adds = rng() % 6;
      for (let i = 0; i < adds; i++) tg.addTag(db, keys[rng() % keys.length]);

      // 用未规范化的原始树构造 Query 来求"原义"，对照规范化后的结果。
      const want = tg.match(new Query(e));
      const got = tg.match(q);
      expect(got, `trial ${trial}`).toBe(want);
    }
  });
});
