export function assertIndex(i: number, length: number, where: string): void {
  if (!Number.isInteger(i) || i < 0 || i >= length) {
    throw new RangeError(`${where}: index ${i} out of bounds for length ${length}`);
  }
}

export function assertNotEmpty(length: number, where: string): void {
  if (length <= 0) {
    throw new RangeError(`${where}: empty container`);
  }
}
