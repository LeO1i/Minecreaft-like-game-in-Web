const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../js/math.js');
require('../js/world.js');
require('../js/drops.js');
require('../js/weather.js');

const game = window.VoxelCraft;
const { DropManager, WeatherSystem, WEATHER_TYPES } = game;
const ground = { isSolid: (x, y) => y === 0, getBlock: () => game.AIR };
const still = { vx: 0, vy: 0, vz: 0 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('spawn applies defaults, respects explicit zeroes and evicts the oldest at capacity', () => {
  const m = new DropManager(ground);
  const first = m.spawn(game.STONE, 2, 1, 2, 3);
  assert.equal(first.id, 1);
  assert.equal(first.vy, 3.5);
  assert.equal(first.pickupDelay, 0.4);
  assert.ok(Math.abs(first.vx) <= 1 && Math.abs(first.vz) <= 1 && Number.isFinite(first.bobPhase));
  const oldest = m.spawn('axe', 1, 0, 2, 0, { ...still, age: 10, pickupDelay: 0, durability: 0 });
  assert.equal(oldest.vy, 0);
  assert.equal(oldest.pickupDelay, 0);
  assert.equal(oldest.durability, 0);
  for (let i = 0; i < 127; i++) m.spawn(1, 1, i, 2, 0);
  assert.equal(m.drops.length, 128);
  assert.ok(!m.drops.includes(oldest));
  assert.equal(m.drops.at(-1).id, 129);
});

test('gravity, one-block floor collision and ground friction survive long frames', () => {
  const m = new DropManager(ground);
  const d = m.spawn(1, 1, 0, 6, 0, { ...still, vx: 1 });
  m.update(null, 0.1);
  close(d.vy, -1.8);
  assert.ok(d.y < 6);
  m.update(null, 1);
  close(d.y, 1.15);
  assert.equal(d.vy, 0);
  assert.ok(d.vx < 0.2);
});

test('horizontal collisions block each axis independently and water lifts drops', () => {
  const m = new DropManager({ isSolid: (x, y, z) => x >= 1 || z < 0, getBlock: () => game.WATER });
  const d = m.spawn(1, 1, 0.99, 2, 0.01, { vx: 2, vy: 0, vz: -2 });
  m.update(null, 0.2);
  assert.equal(d.vx, 0);
  assert.equal(d.vz, 0);
  assert.ok(d.y > 2 && d.vy <= 1.2);
});

test('merges only matching, nearby, undamaged stacks within item and fallback limits', t => {
  game.getItemDef = id => id === 1 ? { maxStack: 8 } : undefined;
  t.after(() => { delete game.getItemDef; });
  const m = new DropManager(ground);
  const add = (id, n, x = 0, durability) => m.spawn(id, n, x, 2, 0, { ...still, durability });
  add(1, 4); add(1, 4, 1.25); add(1, 5); add(1, 1, 0, 0);
  add(2, 32); add(2, 32); add(2, 33);
  add(3, 2); add(3, 2, 1.26);
  m.update(null, 0);
  assert.deepEqual(m.drops.map(d => d.count), [8, 5, 1, 64, 33, 2, 2]);
});

test('magnet waits for delay, attracts within range and honors all pickup results', () => {
  const m = new DropManager(ground);
  const player = [0, 1, 0];
  const d = m.spawn(1, 6, 2.4, 1.15, 0, still);
  const far = m.spawn(2, 1, 3, 1.15, 0, still);
  m.update(player, 0.3, assert.fail);
  assert.equal(d.x, 2.4);
  m.update(player, 0.15, () => false);
  assert.ok(d.x < 2.4);
  assert.equal(far.x, 3);
  m.update(player, 0.1, drop => { assert.equal(drop, d); return 2; });
  assert.equal(d.count, 2);
  m.update(player, 0, () => false);
  assert.equal(d.count, 2);
  m.update(player, 0, () => true);
  assert.deepEqual(m.drops, [far]);
  far.x = 0;
  m.update(player, 0, () => 0);
  assert.equal(m.drops.length, 0);
});

test('a wall blocks attraction and pickup until removed', () => {
  const m = new DropManager({ ...ground, isSolid: (x,y) => x === 1 || y === 0 });
  const d = m.spawn(1, 1, 2.2, 1.15, 0, { ...still, pickupDelay: 0 });
  const player = [0.9, 1, 0];
  m.update(player, 0.1, assert.fail);
  close(d.x, 2.2);
  close(d.y, 1.15);
  m.world = ground;
  m.update(player, 0, () => true);
  assert.equal(m.drops.length, 0);
});

test('a single frame covering the delay does not pull the drop early', () => {
  const m = new DropManager(ground);
  const d = m.spawn(1, 1, 2.4, 1.15, 0, still);
  m.update([0, 1, 0], 0.4, assert.fail);
  assert.equal(d.x, 2.4);
  assert.equal(d.pickupDelay, 0);
});

test('pickup near the player is delayed and measures from torso height', () => {
  const m = new DropManager(ground);
  m.spawn(1, 1, 0, 1.15, 0, still);
  m.update([0, 1, 0], 0.2, assert.fail);
  m.update([0, 1, 0], 0.2, () => true);
  assert.equal(m.drops.length, 0);
  m.spawn(2, 1, 0, 2.8, 0, { ...still, pickupDelay: 0 });
  m.update([0, 1, 0], 0, () => true);
  assert.equal(m.drops.length, 0);
});

test('expires by age, empty count and falling below the void', () => {
  const m = new DropManager(ground);
  m.spawn(1, 1, 0, 2, 0, { age: 299 });
  m.spawn(2, 1, 0, 2, 0).count = 0;
  m.spawn(3, 1, 0, (game.MIN_Y??0)-4, 0, still);
  m.update(null, 1);
  assert.deepEqual(m.drops, []);
});

test('save round trip omits transient fields and rejects invalid records', () => {
  const record = { itemId: 'axe', count: 1, durability: 7, x: 1, y: 2, z: 3, age: 42 };
  const m = new DropManager(ground, [null, {}, { ...record, count: -1 }, { ...record, itemId: '' },
    { ...record, x: Infinity }, { ...record, age: 300 }, { ...record, y: (game.MIN_Y??0)-6 }, record]);
  assert.deepEqual(m.exportDrops(), [record]);
  const copy = new DropManager(ground, JSON.parse(JSON.stringify(m.exportDrops())));
  assert.deepEqual(copy.exportDrops(), [record]);
  assert.equal(copy.drops[0].vy, 0);
  assert.deepEqual(new DropManager(ground, null).drops, []);
});

test('weather cycles manually, smooths to each target and restores only valid state', () => {
  assert.deepEqual(WEATHER_TYPES, { CLEAR: 'clear', RAIN: 'rain', THUNDER: 'thunder' });
  const w = new WeatherSystem({ type: 'fog', timer: -1, intensity: NaN });
  assert.equal(w.type, 'clear');
  assert.ok(w.timer >= 60 && w.timer <= 180);
  w.cycleWeather();
  assert.equal(w.type, 'rain');
  w.update(1);
  close(w.intensity, 0.35);
  w.update(2);
  close(w.intensity, 0.7);
  w.cycleWeather();
  assert.equal(w.type, 'thunder');
  w.update(1);
  assert.equal(w.intensity, 1);
  w.cycleWeather();
  assert.equal(w.type, 'clear');
  w.update(4);
  assert.equal(w.intensity, 0);
  w.setWeather('rain', 22);
  w.update(1);
  assert.deepEqual(w.exportState(), { type: 'rain', timer: 21, intensity: 0.35 });
  assert.deepEqual(new WeatherSystem(w.exportState()).exportState(), w.exportState());
});

test('natural transitions use injected randomness for both probability and duration', () => {
  for (const [type, roll, expected] of [
    ['clear', 0.649, 'rain'], ['clear', 0.65, 'thunder'], ['rain', 0.699, 'clear'],
    ['rain', 0.7, 'thunder'], ['thunder', 0.699, 'clear'], ['thunder', 0.7, 'rain']
  ]) {
    const w = new WeatherSystem({ type, timer: 1 });
    const values = [roll, 0.25];
    w.update(1, () => values.shift());
    assert.equal(w.type, expected);
    assert.equal(w.timer, 90);
  }
});

test('storms darken sky, shorten fog distances and flash only above half intensity', () => {
  const w = new WeatherSystem({ type: 'thunder', lightningTimer: 0 });
  const clear = w.getAtmosphere();
  assert.deepEqual(clear.sky, [0.67, 0.82, 0.89]);
  assert.equal(w.update(1).lightningTriggered, false);
  w.intensity = 1;
  const storm = w.getAtmosphere();
  assert.ok(storm.sky.every((v, i) => v < clear.sky[i]));
  assert.ok(storm.fogNear < clear.fogNear && storm.fogFar < clear.fogFar && storm.lightScale < clear.lightScale);
  assert.equal(w.update(0.1, () => 0.5).lightningTriggered, true);
  const flash = w.getAtmosphere();
  assert.equal(flash.lightningFlash, 1);
  assert.ok(flash.lightScale > storm.lightScale && flash.sky[0] > storm.sky[0]);
  assert.equal(w.update(0.1).lightningTriggered, false);
  close(w.lightningFlash, 0.72);
  w.update(1);
  assert.equal(w.lightningFlash, 0);
});

test('rain stays above a roof and continues in exposed columns', () => {
  const w = new WeatherSystem({ intensity: 1 });
  const args = [[0, 10, 0], 100, 5, 8, 0];
  const exposed = w.getParticles(...args).filter(p => p.x >= 0 || p.y >= 11);
  assert.ok(exposed.length > 0 && exposed.length < 100);
  assert.deepEqual(w.getParticles(...args, { isSolid: (x,y) => x < 0 && y === 10 }), exposed);
  assert.deepEqual(w.getParticles(...args, { isSolid: (_,y) => y === game.MAX_Y }), []);
});

test('rain streaks are deterministic, bounded, falling and reused across frames', () => {
  const w = new WeatherSystem({ intensity: 0.05 });
  const eye = [12, 23, -9];
  assert.deepEqual(w.getParticles(eye), []);
  w.intensity = 0.7;
  const rain = w.getParticles(eye, 100, 5, 8);
  assert.equal(rain.length, 70);
  assert.ok(rain.every(p => Math.hypot(p.x - 12, p.z + 9) <= 5 && Math.abs(p.y - 23) <= 4 && p.length > 0));
  const snapshot = rain.map(p => ({ ...p }));
  const first = rain[0];
  const later = w.getParticles(eye, 100, 5, 8, 0.01);
  assert.equal(first, later[0]);
  assert.ok(first.y < snapshot[0].y);
  assert.deepEqual(w.getParticles(eye, 100, 5, 8), snapshot);
  w.intensity = 0;
  assert.deepEqual(w.getParticles(eye), []);
});
