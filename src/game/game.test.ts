import { describe, expect, it } from 'vitest';
import { LocalHexMap } from '../pathfinding/hex';
import { Game } from './game';
import type { AttackNtf, CastNtf, CreateNtf, GameNtf, MoveNtf } from './notification';

class Recorder implements GameNtf {
  readonly creates: CreateNtf[] = [];
  readonly moves: MoveNtf[] = [];
  readonly attacks: AttackNtf[] = [];
  readonly casts: CastNtf[] = [];

  onCreate(ntf: CreateNtf): void {
    this.creates.push(ntf);
  }

  onMove(ntf: MoveNtf): void {
    this.moves.push(ntf);
  }

  onAttack(ntf: AttackNtf): void {
    this.attacks.push(ntf);
  }

  onCast(ntf: CastNtf): void {
    this.casts.push(ntf);
  }
}

describe('Game lifecycle', () => {
  it('starts at tick(0) and emits initial creates in input order', () => {
    const ntf = new Recorder();
    const units = [
      { id: 2, configId: 20, campId: 1, tile: { x: 2, y: 3 } },
      { id: 1, configId: 10, campId: 2, tile: { x: 5, y: 4 } },
    ];
    const config = { battleId: 7 };
    const game = new Game({ map: new LocalHexMap(8, 8), config, units, ntf });

    expect(game.started()).toBe(false);
    expect(ntf.creates).toEqual([]);
    expect(game.config).toBe(config);

    game.tick(0);

    expect(game.started()).toBe(true);
    expect(ntf.creates.map((event) => event.unit.id)).toEqual([2, 1]);
    expect(ntf.creates.every((event) => event.now === 0)).toBe(true);
    expect(game.unit(1)).toEqual(units[1]);
    expect(game.units()).toHaveLength(2);

    game.tick(16.5);
    game.tick(16.5);
    expect(game.now()).toBe(16.5);
    expect(ntf.creates).toHaveLength(2);
  });

  it('copies initial unit values away from caller-owned data', () => {
    const ntf = new Recorder();
    const tile = { x: 1, y: 1 };
    const units = [{ id: 1, configId: 10, campId: 1, tile }];
    const game = new Game({ map: new LocalHexMap(4, 4), config: {}, units, ntf });

    tile.x = 3;
    units[0].configId = 99;
    game.tick(0);

    expect(ntf.creates[0].unit).toEqual({ id: 1, configId: 10, campId: 1, tile: { x: 1, y: 1 } });
  });

  it('requires a zero first tick and monotonic finite time', () => {
    const game = new Game({ map: new LocalHexMap(4, 4), config: {}, units: [], ntf: new Recorder() });

    expect(() => game.tick(1)).toThrow('first tick must be 0');
    game.tick(0);
    game.tick(10);
    expect(() => game.tick(9)).toThrow('cannot move backwards');
    expect(() => game.tick(Number.NaN)).toThrow('finite non-negative');
  });
});

describe('Game initial units', () => {
  it('rejects duplicate ids, duplicate tiles, and unavailable tiles', () => {
    const map = new LocalHexMap(4, 4);
    const ntf = new Recorder();
    const a = { id: 1, configId: 10, campId: 1, tile: { x: 1, y: 1 } };

    expect(() => new Game({ map, config: {}, units: [a, { ...a, tile: { x: 2, y: 1 } }], ntf })).toThrow(
      'duplicate unit id',
    );
    expect(() => new Game({ map, config: {}, units: [a, { ...a, id: 2 }], ntf })).toThrow(
      'duplicate initial tile',
    );

    map.setBlocked(3, 3);
    expect(
      () =>
        new Game({
          map,
          config: {},
          units: [{ id: 3, configId: 10, campId: 1, tile: { x: 3, y: 3 } }],
          ntf,
        }),
    ).toThrow('unavailable tile');
  });
});
