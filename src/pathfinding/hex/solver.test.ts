import { describe, expect, it } from 'vitest';
import {
  LocalHexMap,
  WorkSpace,
  axialToOffset,
  hexDistance,
  midPoint,
  move,
  offsetToAxial,
  type PathGrid,
} from './index';

describe('hex coordinates', () => {
  it('round-trips offset and axial coordinates', () => {
    for (let x = -20; x <= 20; x++) {
      for (let y = -20; y <= 20; y++) {
        const axial = offsetToAxial(x, y);
        expect(axialToOffset(axial.q, axial.r)).toEqual({ x, y });
      }
    }
  });

  it('moves in the same even-r offset directions as the Go implementation', () => {
    expect([0, 1, 2, 3, 4, 5].map((d) => move(3, 4, d))).toEqual([
      { x: 4, y: 4 },
      { x: 3, y: 3 },
      { x: 2, y: 3 },
      { x: 2, y: 4 },
      { x: 2, y: 5 },
      { x: 3, y: 5 },
    ]);
    expect([0, 1, 2, 3, 4, 5].map((d) => move(3, 5, d))).toEqual([
      { x: 4, y: 5 },
      { x: 4, y: 4 },
      { x: 3, y: 4 },
      { x: 2, y: 5 },
      { x: 3, y: 6 },
      { x: 4, y: 6 },
    ]);
  });

  it('computes hex distance and optional midpoints', () => {
    expect(hexDistance(0, 0, 5, 0)).toBe(5);
    expect(hexDistance(0, 0, 0, 5)).toBe(5);
    expect(hexDistance(0, 0, 3, 3)).toBe(5);
    expect(midPoint(5, 0, 0, 0)).toBeUndefined();
    expect(midPoint(3, 4, 0, 1)).toEqual({ x: 1, y: 1 });
  });

  it('returns valid two-segment midpoints across all cube-difference regions', () => {
    const cases: Array<[PathGrid, PathGrid]> = [
      [axialToOffset(1, 1), axialToOffset(0, 0)],
      [axialToOffset(-2, 1), axialToOffset(0, 0)],
      [axialToOffset(-1, 2), axialToOffset(0, 0)],
      [axialToOffset(2, 2), axialToOffset(3, 3)],
      [axialToOffset(5, 2), axialToOffset(3, 3)],
      [axialToOffset(4, 1), axialToOffset(3, 3)],
    ];

    for (const [end, from] of cases) {
      assertTwoSegmentMidPoint(from, end);
      assertTwoSegmentMidPoint(end, from);
    }
  });
});

describe('LocalHexMap', () => {
  it('stores blocked cells in 16x16 blocks and treats out-of-bounds as unavailable', () => {
    const map = LocalHexMap.fromBlockCount(2, 1);
    expect(map.width).toBe(32);
    expect(map.height).toBe(16);
    expect(map.available(31, 15)).toBe(true);
    expect(map.available(32, 15)).toBe(false);
    expect(map.available(-1, 0)).toBe(false);

    map.set(17, 3);
    expect(map.available(17, 3)).toBe(false);
    map.clearCell(17, 3);
    expect(map.available(17, 3)).toBe(true);
  });
});

describe('WorkSpace hex pathfinding', () => {
  it('finds a compressed straight path on an empty map', () => {
    const map = new LocalHexMap(16, 16);
    const ws = new WorkSpace(64);
    ws.reset(map);

    const path = expectPath(ws.solve(0, 8, 10, 8));
    expect(path).toEqual([
      { x: 0, y: 8 },
      { x: 10, y: 8 },
    ]);
    expect(pathCost(map, path)).toBe(10);
  });

  it('finds paths across 16x16 block boundaries', () => {
    const map = new LocalHexMap(40, 32);
    const ws = new WorkSpace(128);
    ws.reset(map);

    const path = expectPath(ws.solve(0, 20, 35, 20));
    expect(path).toEqual([
      { x: 0, y: 20 },
      { x: 35, y: 20 },
    ]);
    expect(pathCost(map, path)).toBe(35);
  });

  it('finds an optimal path around obstacles and can be reused', () => {
    const map = new LocalHexMap(16, 16);
    for (let x = 3; x <= 7; x++) {
      map.set(x, 8);
    }
    const ws = new WorkSpace(128);
    ws.reset(map);

    const path = expectPath(ws.solve(0, 8, 12, 8));
    assertPathEndpoints(path, { x: 0, y: 8 }, { x: 12, y: 8 });
    expect(pathCost(map, path)).toBe(shortestDistance(map, { x: 0, y: 8 }, { x: 12, y: 8 }));

    const second = expectPath(ws.solve(2, 2, 2, 10));
    assertPathEndpoints(second, { x: 2, y: 2 }, { x: 2, y: 10 });
    expect(pathCost(map, second)).toBe(shortestDistance(map, { x: 2, y: 2 }, { x: 2, y: 10 }));
  });

  it('returns a one-cell path when start equals end', () => {
    const map = new LocalHexMap(16, 16);
    const ws = new WorkSpace(4);
    ws.reset(map);

    expect(ws.solve(5, 5, 5, 5)).toEqual([{ x: 5, y: 5 }]);
  });

  it('returns undefined for blocked endpoints, no-path maps, and exhausted node pools', () => {
    const map = new LocalHexMap(16, 16);
    map.set(10, 8);
    const ws = new WorkSpace(64);
    ws.reset(map);
    expect(ws.solve(0, 8, 10, 8)).toBeUndefined();

    map.clearCell(10, 8);
    for (let y = 0; y < 16; y++) {
      map.set(5, y);
    }
    expect(ws.solve(0, 8, 10, 8)).toBeUndefined();

    const tiny = new WorkSpace(1);
    tiny.reset(new LocalHexMap(16, 16));
    expect(tiny.solve(0, 8, 3, 8)).toBeUndefined();
  });

  it('throws when solve is called before reset', () => {
    const ws = new WorkSpace(4);
    expect(() => ws.solve(0, 0, 1, 0)).toThrow('reset');
  });

  it('matches BFS shortest distances on deterministic random maps', () => {
    const rand = lcg(123456789);

    for (let caseNo = 0; caseNo < 100; caseNo++) {
      const map = new LocalHexMap(16, 16);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          if (rand() < 0.18) {
            map.set(x, y);
          }
        }
      }

      const start = { x: Math.trunc(rand() * 16), y: Math.trunc(rand() * 16) };
      const end = { x: Math.trunc(rand() * 16), y: Math.trunc(rand() * 16) };
      map.clearCell(start.x, start.y);
      map.clearCell(end.x, end.y);

      const ws = new WorkSpace(512);
      ws.reset(map);
      const expected = shortestDistance(map, start, end);
      const path = ws.solve(start.x, start.y, end.x, end.y);
      const actual = path === undefined ? undefined : pathCost(map, path);
      expect({ caseNo, actual }).toEqual({ caseNo, actual: expected });
    }
  });
});

function expectPath(path: PathGrid[] | undefined): PathGrid[] {
  expect(path).toBeDefined();
  return path!;
}

function assertPathEndpoints(path: PathGrid[], start: PathGrid, end: PathGrid): void {
  expect(path[0]).toEqual(start);
  expect(path[path.length - 1]).toEqual(end);
}

function assertTwoSegmentMidPoint(from: PathGrid, end: PathGrid): void {
  const mid = midPoint(end.x, end.y, from.x, from.y);
  expect(mid).toBeDefined();
  expect(straightDirection(from, mid!)).not.toBeUndefined();
  expect(straightDirection(mid!, end)).not.toBeUndefined();
  const cost = hexDistance(from.x, from.y, mid!.x, mid!.y) + hexDistance(mid!.x, mid!.y, end.x, end.y);
  expect(cost).toBe(hexDistance(from.x, from.y, end.x, end.y));
}

function pathCost(map: LocalHexMap, path: PathGrid[]): number {
  let cost = 0;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];
    const dir = straightDirection(from, to);
    expect(dir).not.toBeUndefined();

    let cur = from;
    while (cur.x !== to.x || cur.y !== to.y) {
      cur = move(cur.x, cur.y, dir!);
      expect(map.available(cur.x, cur.y)).toBe(true);
      cost++;
    }
  }
  return cost;
}

function straightDirection(from: PathGrid, to: PathGrid): number | undefined {
  for (let d = 0; d < 6; d++) {
    let cur = from;
    const max = hexDistance(from.x, from.y, to.x, to.y);
    for (let step = 0; step < max; step++) {
      cur = move(cur.x, cur.y, d);
      if (cur.x === to.x && cur.y === to.y) {
        return d;
      }
    }
  }
  return undefined;
}

function shortestDistance(map: LocalHexMap, start: PathGrid, end: PathGrid): number | undefined {
  if (!map.available(start.x, start.y) || !map.available(end.x, end.y)) {
    return undefined;
  }
  const queue: PathGrid[] = [start];
  const dist = new Map<string, number>([[key(start), 0]]);

  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const curDist = dist.get(key(cur))!;
    if (cur.x === end.x && cur.y === end.y) {
      return curDist;
    }
    for (let d = 0; d < 6; d++) {
      const next = move(cur.x, cur.y, d);
      const k = key(next);
      if (!map.available(next.x, next.y) || dist.has(k)) {
        continue;
      }
      dist.set(k, curDist + 1);
      queue.push(next);
    }
  }

  return undefined;
}

function key(p: PathGrid): string {
  return `${p.x},${p.y}`;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}
