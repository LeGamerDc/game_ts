export const HEX_GRID_BLOCK_SIZE = 16;

export interface PathGrid {
  x: number;
  y: number;
}

export interface HexWalkableMap {
  available(x: number, y: number): boolean;
}

export class HexGridBlock {
  readonly bits: Uint16Array;

  constructor(bits?: ArrayLike<number>) {
    this.bits = new Uint16Array(HEX_GRID_BLOCK_SIZE);
    if (bits !== undefined) {
      const n = Math.min(bits.length, HEX_GRID_BLOCK_SIZE);
      for (let i = 0; i < n; i++) {
        this.bits[i] = bits[i] & 0xffff;
      }
    }
  }

  isBlocked(ix: number, iy: number): boolean {
    return (this.bits[iy] & (1 << ix)) !== 0;
  }

  setBlocked(ix: number, iy: number, blocked = true): void {
    const mask = 1 << ix;
    if (blocked) {
      this.bits[iy] |= mask;
    } else {
      this.bits[iy] &= ~mask;
    }
  }

  clear(): void {
    this.bits.fill(0);
  }

  clone(): HexGridBlock {
    return new HexGridBlock(this.bits);
  }
}

export class LocalHexMap implements HexWalkableMap {
  readonly width: number;
  readonly height: number;

  private readonly blocksX: number;
  private readonly blocksY: number;
  private readonly blocks: HexGridBlock[][];

  constructor(width: number, height: number) {
    assertPositiveInteger(width, 'LocalHexMap.width');
    assertPositiveInteger(height, 'LocalHexMap.height');

    this.width = width;
    this.height = height;
    this.blocksX = Math.ceil(width / HEX_GRID_BLOCK_SIZE);
    this.blocksY = Math.ceil(height / HEX_GRID_BLOCK_SIZE);
    this.blocks = Array.from({ length: this.blocksX }, () =>
      Array.from({ length: this.blocksY }, () => new HexGridBlock()),
    );
  }

  static fromBlockCount(nx: number, ny: number): LocalHexMap {
    assertPositiveInteger(nx, 'LocalHexMap.fromBlockCount.nx');
    assertPositiveInteger(ny, 'LocalHexMap.fromBlockCount.ny');
    return new LocalHexMap(nx * HEX_GRID_BLOCK_SIZE, ny * HEX_GRID_BLOCK_SIZE);
  }

  getBlock(nx: number, ny: number): HexGridBlock {
    this.assertBlockInBounds(nx, ny, 'LocalHexMap.getBlock');
    return this.blocks[nx][ny];
  }

  setBlock(nx: number, ny: number, block: HexGridBlock): void {
    this.assertBlockInBounds(nx, ny, 'LocalHexMap.setBlock');
    this.blocks[nx][ny] = block;
  }

  available(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) {
      return false;
    }
    const nx = Math.trunc(x / HEX_GRID_BLOCK_SIZE);
    const ny = Math.trunc(y / HEX_GRID_BLOCK_SIZE);
    const ix = x % HEX_GRID_BLOCK_SIZE;
    const iy = y % HEX_GRID_BLOCK_SIZE;
    return !this.blocks[nx][ny].isBlocked(ix, iy);
  }

  setBlocked(x: number, y: number, blocked = true): void {
    if (!this.inBounds(x, y)) {
      return;
    }
    const nx = Math.trunc(x / HEX_GRID_BLOCK_SIZE);
    const ny = Math.trunc(y / HEX_GRID_BLOCK_SIZE);
    const ix = x % HEX_GRID_BLOCK_SIZE;
    const iy = y % HEX_GRID_BLOCK_SIZE;
    this.blocks[nx][ny].setBlocked(ix, iy, blocked);
  }

  set(x: number, y: number): void {
    this.setBlocked(x, y, true);
  }

  clearCell(x: number, y: number): void {
    this.setBlocked(x, y, false);
  }

  private inBounds(x: number, y: number): boolean {
    return (
      Number.isInteger(x) &&
      Number.isInteger(y) &&
      x >= 0 &&
      y >= 0 &&
      x < this.width &&
      y < this.height
    );
  }

  private assertBlockInBounds(nx: number, ny: number, where: string): void {
    if (
      !Number.isInteger(nx) ||
      !Number.isInteger(ny) ||
      nx < 0 ||
      ny < 0 ||
      nx >= this.blocksX ||
      ny >= this.blocksY
    ) {
      throw new RangeError(`${where}: block (${nx}, ${ny}) out of bounds`);
    }
  }
}

function assertPositiveInteger(value: number, where: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${where}: expected a positive integer, got ${value}`);
  }
}
