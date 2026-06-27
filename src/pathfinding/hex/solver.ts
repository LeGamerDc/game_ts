import { type HexWalkableMap, type PathGrid } from './local-map';

const fullDirSet = (1 << 6) - 1;
const emptyDirSet = 0;
const noDir = 0xff;

const enum NodeStatus {
  New,
  Open,
  Close,
}

interface GPos {
  x: number;
  y: number;
}

interface GNode {
  pos: GPos;
  fPos: GPos;
  dir: number;
  cost: number;
  total: number;
  heapIndex: number;
  status: NodeStatus;
}

interface OpenNode {
  x: number;
  y: number;
  dir: number;
  cost: number;
}

export class WorkSpace {
  private map?: HexWalkableMap;
  private readonly pool: NodePool;
  private readonly heap: NodeHeap;
  private endX = 0;
  private endY = 0;

  constructor(size: number) {
    this.pool = new NodePool(size);
    this.heap = new NodeHeap();
  }

  reset(map: HexWalkableMap): void {
    this.map = map;
  }

  solve(sx: number, sy: number, ex: number, ey: number): PathGrid[] | undefined {
    const map = this.requireMap();
    if (!map.available(sx, sy) || !map.available(ex, ey)) {
      return undefined;
    }

    this.pool.clear();
    this.heap.clear();
    this.endX = ex;
    this.endY = ey;
    this.putInOpenSet(sx, sy, noDir, sx, sy, 0);

    for (;;) {
      const cur = this.getOutOpenSet();
      if (cur === undefined) {
        break;
      }
      if (cur.x === ex && cur.y === ey) {
        return this.path(sx, sy);
      }

      const set = this.naturalDir(cur.dir) | this.forceDir(cur.x, cur.y, cur.dir);
      iterDirs(set, (nd) => !this.jump(cur.x, cur.y, cur.x, cur.y, nd, cur.cost));
    }

    return undefined;
  }

  private requireMap(): HexWalkableMap {
    if (this.map === undefined) {
      throw new Error('WorkSpace.reset must be called before solve');
    }
    return this.map;
  }

  private jump(x: number, y: number, fx: number, fy: number, d: number, c: number): boolean {
    const map = this.requireMap();
    for (;;) {
      const next = move(x, y, d);
      x = next.x;
      y = next.y;
      if (!map.available(x, y)) {
        return false;
      }
      if (x === this.endX && y === this.endY) {
        this.putInOpenSet(x, y, d, fx, fy, c);
        return true;
      }
      if (this.forceDir(x, y, d) > 0) {
        this.putInOpenSet(x, y, d, fx, fy, c);
        return false;
      }
      if (spread(d)) {
        if (
          this.jump(x, y, fx, fy, (d + 1) % 6, c) ||
          this.jump(x, y, fx, fy, (d + 5) % 6, c)
        ) {
          return true;
        }
      }
    }
  }

  private getOutOpenSet(): OpenNode | undefined {
    if (this.heap.empty()) {
      return undefined;
    }
    const node = this.heap.pop();
    node.status = NodeStatus.Close;
    return {
      x: node.pos.x,
      y: node.pos.y,
      dir: node.dir,
      cost: node.cost,
    };
  }

  private putInOpenSet(x: number, y: number, d: number, fx: number, fy: number, c: number): void {
    const node = this.pool.getNode(x, y);
    if (node === undefined) {
      return;
    }

    const cost = c + hexDistance(x, y, fx, fy);
    switch (node.status) {
      case NodeStatus.New:
        node.fPos.x = fx;
        node.fPos.y = fy;
        node.dir = d;
        node.cost = cost;
        node.total = cost + hexDistance(x, y, this.endX, this.endY);
        node.status = NodeStatus.Open;
        this.heap.push(node);
        break;
      case NodeStatus.Open:
        if (cost < node.cost) {
          node.fPos.x = fx;
          node.fPos.y = fy;
          node.dir = d;
          node.cost = cost;
          node.total = cost + hexDistance(x, y, this.endX, this.endY);
          this.heap.fix(node);
        }
        break;
      case NodeStatus.Close:
        break;
    }
  }

  private naturalDir(curDir: number): number {
    if (curDir === noDir) {
      return fullDirSet;
    }
    let set = dirAdd(emptyDirSet, curDir);
    if (spread(curDir)) {
      set = dirAdd(set, (curDir + 1) % 6);
      set = dirAdd(set, (curDir + 5) % 6);
    }
    return set;
  }

  private forceDir(x: number, y: number, curDir: number): number {
    if (curDir === noDir || spread(curDir)) {
      return emptyDirSet;
    }
    let set = emptyDirSet;
    if (!this.walkable(x, y, curDir, 2)) {
      set = dirAdd(set, (curDir + 1) % 6);
    }
    if (!this.walkable(x, y, curDir, 4)) {
      set = dirAdd(set, (curDir + 5) % 6);
    }
    return set;
  }

  private walkable(x: number, y: number, curDir: number, nextDir: number): boolean {
    const next = move(x, y, (curDir + nextDir) % 6);
    return this.requireMap().available(next.x, next.y);
  }

  private path(sx: number, sy: number): PathGrid[] | undefined {
    const path: PathGrid[] = [];
    let x = this.endX;
    let y = this.endY;

    while (!(x === sx && y === sy)) {
      path.push({ x, y });
      const node = this.pool.findNode(x, y);
      if (node === undefined) {
        return undefined;
      }
      const fx = node.fPos.x;
      const fy = node.fPos.y;
      const mid = midPoint(x, y, fx, fy);
      if (mid !== undefined) {
        path.push(mid);
      }
      x = fx;
      y = fy;
    }

    path.push({ x: sx, y: sy });
    path.reverse();
    return path;
  }
}

export function move(x: number, y: number, d: number): PathGrid {
  let nx = x;
  let ny = y;
  switch (d) {
    case 0:
      nx++;
      break;
    case 3:
      nx--;
      break;
    case 1:
    case 5:
      nx += y & 1;
      break;
    case 2:
    case 4:
      nx -= 1 - (y & 1);
      break;
  }
  switch (d) {
    case 1:
    case 2:
      ny--;
      break;
    case 4:
    case 5:
      ny++;
      break;
  }
  return { x: nx, y: ny };
}

export function hexDistance(x: number, y: number, fx: number, fy: number): number {
  const { q, r } = offsetToAxial(x, y);
  const { q: fq, r: fr } = offsetToAxial(fx, fy);
  return (abs(q - fq) + abs(r - fr) + abs(q + r - fq - fr)) / 2;
}

export function offsetToAxial(x: number, y: number): { q: number; r: number } {
  return {
    q: x - (y - (y & 1)) / 2,
    r: y,
  };
}

export function axialToOffset(q: number, r: number): PathGrid {
  return {
    x: q + (r - (r & 1)) / 2,
    y: r,
  };
}

export function midPoint(x: number, y: number, fx: number, fy: number): PathGrid | undefined {
  const { q, r } = offsetToAxial(x, y);
  const { q: fq, r: fr } = offsetToAxial(fx, fy);
  const s = -q - r;
  const fs = -fq - fr;
  const dq = q - fq;
  const dr = r - fr;
  const ds = s - fs;

  if (dq === 0 || dr === 0 || ds === 0) {
    return undefined;
  }

  let mq: number;
  let mr: number;
  let ms: number;
  if (dr > 0 && dq > 0) {
    mq = fq + dq;
    ms = fs - dq;
    mr = -mq - ms;
  } else if (dr > 0 && ds > 0) {
    mr = fr + dr;
    mq = fq - dr;
    ms = -mq - mr;
  } else if (dr > 0) {
    mq = fq + dq;
    mr = fr - dq;
    ms = -mq - mr;
  } else if (dq < 0) {
    mr = fr + dr;
    ms = fs - dr;
    mq = -mr - ms;
  } else if (ds < 0) {
    ms = fs + ds;
    mq = fq - ds;
    mr = -mq - ms;
  } else {
    ms = fs + ds;
    mr = fr - ds;
    mq = -mr - ms;
  }

  return axialToOffset(mq, mr);
}

function spread(d: number): boolean {
  return d % 2 === 0;
}

function dirAdd(set: number, d: number): number {
  return set | (1 << d);
}

function iterDirs(set: number, f: (d: number) => boolean): void {
  for (let d = 0; d < 6; d++) {
    if ((set & (1 << d)) !== 0 && !f(d)) {
      return;
    }
  }
}

function abs(x: number): number {
  return x < 0 ? -x : x;
}

function posKey(x: number, y: number): string {
  return `${x},${y}`;
}

class NodePool {
  private readonly maxNodes: number;
  private readonly nodes: GNode[] = [];
  private readonly index = new Map<string, GNode>();
  private nodeCount = 0;

  constructor(maxNodes: number) {
    if (!Number.isInteger(maxNodes) || maxNodes < 0) {
      throw new RangeError(`NodePool: expected non-negative integer size, got ${maxNodes}`);
    }
    this.maxNodes = maxNodes;
  }

  clear(): void {
    this.index.clear();
    this.nodeCount = 0;
  }

  getNode(x: number, y: number): GNode | undefined {
    const key = posKey(x, y);
    const existing = this.index.get(key);
    if (existing !== undefined) {
      return existing;
    }
    if (this.nodeCount >= this.maxNodes) {
      return undefined;
    }

    let node = this.nodes[this.nodeCount];
    if (node === undefined) {
      node = {
        pos: { x, y },
        fPos: { x: 0, y: 0 },
        dir: 0,
        cost: 0,
        total: 0,
        heapIndex: -1,
        status: NodeStatus.New,
      };
      this.nodes[this.nodeCount] = node;
    } else {
      node.pos.x = x;
      node.pos.y = y;
      node.fPos.x = 0;
      node.fPos.y = 0;
      node.dir = 0;
      node.cost = 0;
      node.total = 0;
      node.heapIndex = -1;
      node.status = NodeStatus.New;
    }

    this.index.set(key, node);
    this.nodeCount++;
    return node;
  }

  findNode(x: number, y: number): GNode | undefined {
    return this.index.get(posKey(x, y));
  }
}

class NodeHeap {
  private readonly nodes: GNode[] = [];

  empty(): boolean {
    return this.nodes.length === 0;
  }

  clear(): void {
    for (const node of this.nodes) {
      node.heapIndex = -1;
    }
    this.nodes.length = 0;
  }

  push(x: GNode): void {
    this.nodes.push(x);
    let i = this.nodes.length - 1;
    while (i > 0) {
      const p = Math.trunc((i - 1) / 2);
      const y = this.nodes[p];
      if (compareNode(x, y) >= 0) {
        break;
      }
      this.nodes[i] = y;
      y.heapIndex = i;
      i = p;
    }
    this.nodes[i] = x;
    x.heapIndex = i;
  }

  pop(): GNode {
    const n = this.nodes.length;
    const ret = this.nodes[0];
    const x = this.nodes[n - 1];
    this.nodes.length = n - 1;

    if (n - 1 > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= this.nodes.length) {
          break;
        }
        const r = l + 1;
        let m = l;
        let y = this.nodes[l];
        if (r < this.nodes.length) {
          const z = this.nodes[r];
          if (compareNode(z, y) < 0) {
            m = r;
            y = z;
          }
        }
        if (compareNode(x, y) <= 0) {
          break;
        }
        this.nodes[i] = y;
        y.heapIndex = i;
        i = m;
      }
      this.nodes[i] = x;
      x.heapIndex = i;
    }

    ret.heapIndex = -1;
    return ret;
  }

  fix(x: GNode): void {
    let i = x.heapIndex;
    const n = this.nodes.length;
    if (i > 0 && compareNode(x, this.nodes[Math.trunc((i - 1) / 2)]) < 0) {
      while (i > 0) {
        const p = Math.trunc((i - 1) / 2);
        const y = this.nodes[p];
        if (compareNode(x, y) >= 0) {
          break;
        }
        this.nodes[i] = y;
        y.heapIndex = i;
        i = p;
      }
      this.nodes[i] = x;
      x.heapIndex = i;
      return;
    }

    for (;;) {
      const l = 2 * i + 1;
      if (l >= n) {
        break;
      }
      const r = l + 1;
      let m = l;
      let y = this.nodes[l];
      if (r < n) {
        const z = this.nodes[r];
        if (compareNode(z, y) < 0) {
          m = r;
          y = z;
        }
      }
      if (compareNode(x, y) <= 0) {
        break;
      }
      this.nodes[i] = y;
      y.heapIndex = i;
      i = m;
    }
    this.nodes[i] = x;
    x.heapIndex = i;
  }
}

function compareNode(a: GNode, b: GNode): number {
  return a.total - b.total;
}
