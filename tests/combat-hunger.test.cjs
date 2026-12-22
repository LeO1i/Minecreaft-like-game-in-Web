const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../js/math.js');
require('../js/world.js');
require('../js/items.js');
require('../js/physics.js');
require('../js/combat.js');
require('../js/entities.js');
require('../js/hunger.js');
const game = globalThis.VoxelCraft;
const { Combat: C, Hunger: H } = game;

function withItems(t, defs) {
  const original = game.getItemDef;
  game.getItemDef = id => defs[id];
  t.after(() => { game.getItemDef = original; });
}

function attack(options = {}) {
  return C.resolveAttack({ attacker: { grounded: true }, attackerPos: [2, 1, 1],
    targetPos: [5, 20, -3], ...options });
}

test('bare hands and unknown stacks work without items', () => {
  assert.deepEqual(C.getWeaponStats({ id: 9 }), {
    damage: 2, cooldown: 0.4, knockback: 6.5, isTool: false
  });
  const hit = attack();
  assert.equal(hit.damage, 2);
  assert.equal(hit.consumeDurability, false);
  assert.equal(hit.critical, false);
});

test('weapon stats resolve at attack time, including tool overrides', t => {
  withItems(t, {
    1: { tool: { type: 'sword', damage: 8 } },
    2: { tool: { kind: 'axe' } },
    3: { tool: { type: 'pickaxe', knockback: 3 } },
    4: { food: {} }
  });
  const sword = attack({ heldStack: { id: 1 }, cooldownRemaining: 0.25 });
  assert.equal(sword.damage, 4);
  assert.equal(sword.cooldown, 0.5);
  assert.equal(sword.consumeDurability, true);
  assert.equal(C.getWeaponStats({ id: 2 }).cooldown, 0.8);
  assert.ok(C.getWeaponStats({ id: 2 }).damage > 2);
  assert.equal(C.getWeaponStats({ id: 3 }).cooldown, 0.45);
  assert.equal(attack({ heldStack: { id: 3 }, targetPos: [3, 1, 1] }).knockback[0], 3);
  assert.equal(C.getWeaponStats({ id: 4 }).isTool, false);
});

test('charge clamps at 20% and 100%; only falling strikes multiply charged damage', () => {
  assert.equal(attack({ cooldownRemaining: 2 }).damage, 0.4);
  assert.equal(attack({ cooldownRemaining: -1 }).damage, 2);
  assert.equal(C.isCriticalHit({ grounded: true, verticalSpeed: -3 }), false);
  assert.equal(C.isCriticalHit({ grounded: false, verticalSpeed: -0.5 }), false);
  const hit = attack({ attacker: { grounded: false, verticalSpeed: -1 }, cooldownRemaining: 0.2 });
  assert.equal(hit.critical, true);
  assert.equal(hit.damage, 1.5);
});

test('knockback normalizes horizontally and handles overlapping positions', () => {
  const [x, y, z] = attack().knockback;
  assert.ok(Math.abs(x - 3.9) < 1e-10 && Math.abs(z + 5.2) < 1e-10);
  assert.equal(y, 4.2);
  assert.deepEqual(attack({ targetPos: [2, 9, 1] }).knockback, [0, 4.2, 0]);
});

test('all seven species drop the expected stack at both ends of the range', () => {
  for (const [species, id, max] of [
    ['cow', 121, 3], ['pig', 123, 3], ['chicken', 125, 1], ['sheep', 105, 2],
    ['zombie', 127, 2], ['skeleton', 106, 2], ['spider', 107, 2]
  ]) {
    assert.deepEqual(C.getMobDrops(species, () => 0), [{ id, count: 1 }]);
    assert.deepEqual(C.getMobDrops(species, () => 0.999), [{ id, count: max }]);
  }
  assert.deepEqual(C.getMobDrops('cow', () => 0.5), [{ id: 121, count: 2 }]);
  assert.deepEqual(C.getMobDrops('unknown'), []);
});

const zombie = Object.freeze({ species: 'zombie', x: 0, y: 0, z: 0, yaw: 1 });
test('aggro respects distance, yaw convention, passive species and death', () => {
  const idle = { chasing: false, yaw: 1, hit: false, damage: 0, knockback: [0, 0, 0], cause: null };
  assert.deepEqual(C.computeHostileAction(zombie, [17, 0, 0], 1), idle);
  assert.deepEqual(C.computeHostileAction({ ...zombie, species: 'pig' }, [1, 0, 0], 1), idle);
  assert.deepEqual(C.computeHostileAction({ ...zombie, hp: 0 }, [1, 0, 0], 1), idle);
  const chase = C.computeHostileAction(zombie, [16, 0, 0], 1);
  assert.equal(chase.chasing, true);
  assert.equal(chase.yaw, Math.PI / 2);
  assert.equal(chase.hit, false);
  assert.equal(C.computeHostileAction(zombie, [0, 4, -1], 1).hit, false);
});

test('melee pauses pursuit, checks remaining cooldown without mutation and uses species stats', () => {
  const mob = Object.freeze({ ...zombie, attackCooldown: C.MOB_SPECS.zombie.attackCooldown });
  const waiting = C.computeHostileAction(mob, [0, 0, -1], 1);
  assert.equal(waiting.chasing, false);
  assert.equal(waiting.damage, 0);
  assert.deepEqual(C.computeHostileAction(mob, [0, 0, -1], 1.1), {
    chasing: false, yaw: 0, hit: true, damage: 3, knockback: [0, 4.2, -6.5], cause: 'Slain by a zombie'
  });
  assert.equal(C.computeHostileAction({ ...zombie, species: 'spider' }, [1, 0, 0], 0).damage, 2);
  assert.equal(C.computeHostileAction({ ...zombie, species: 'skeleton' }, [2.4, 0, 0], 0).hit, true);
});

test('daylight wraps smoothly through morning, day, sunset and night', () => {
  assert.equal(C.DAY_LENGTH, 600);
  assert.deepEqual([0, 120, 225, 375, 600].map(C.getTimeOfDayLabel),
    ['Morning', 'Day', 'Sunset', 'Night', 'Morning']);
  assert.ok(C.getDaylightFactor(0) >= .85);
  assert.ok(C.getDaylightFactor(375) < .2);
  for (let s = 0; s < 600; s++) {
    const f = C.getDaylightFactor(s);
    assert.ok(f >= 0 && f <= 1 && Math.abs(f - C.getDaylightFactor(s + 1)) < .006);
    assert.equal(f, C.getDaylightFactor(s + 600));
  }
});

const ground = (x, y, z) => y <= 5 ? game.GRASS : game.AIR;
function arena(getBlock = ground) {
  const world = { getBlock, chunkAt: () => true,
    isSolid: (x, y, z) => game.blocks[getBlock(x, y, z)].solid };
  const m = new game.EntityManager(world);
  m.timer = 100;
  return m;
}

test('only night or cover permits hostile spawns; biome filters the species', () => {
  const pos = [0, 6, 0], m = arena();
  assert.equal(m.populate(pos, true, .45), undefined);
  assert.ok(m.populate(pos, true, .44));
  const cave = arena((x, y, z) => y === 10 ? game.STONE : ground(x, y, z));
  assert.equal(cave.populate(pos, true, 1).y, 6);
  m.world.biomeAt = () => 'desert';
  assert.equal(m.populate(pos), undefined);
  assert.ok(['spider', 'skeleton'].includes(m.populate(pos, true, 0).species));
  m.world.biomeAt = () => ({ name: 'tundra' });
  assert.equal(m.populate(pos).species, 'sheep');
});

for (const type of ['zombie', 'skeleton']) {
  test(`${type} takes periodic sun damage only when exposed and dry`, () => {
    for (const condition of ['day', 'night', 'roof', 'water']) {
      const m = arena((x, y, z) => {
        if (condition === 'roof' && y === 12) return game.STONE;
        if (condition === 'water' && y === 6) return game.WATER;
        return ground(x, y, z);
      });
      const e = m.spawn(type, .5, 6, .5), hp = e.hp;
      const pos = [8, 6, 0];
      for (let i = 0; i < 24; i++) m.update(pos, .05, null, null, { playSeconds: condition === 'night' ? 375 : 0 });
      assert.equal(e.burning, condition === 'day', condition);
      assert.equal(e.hp, condition === 'day' ? hp - 2 : hp, condition);
      if (condition === 'water') assert.ok(e.y > 6 && e.y < 7 && e.vy === 0);
      m.update(pos, .05, null, null, { daylight: 0 });
      assert.equal(e.burning, false);
    }
  });
}

test('skeleton strafes, shoots with gravity, and knocks back only on an unobstructed hit', () => {
  for (const wall of [true, false]) {
    const m = arena((x, y, z) => wall && x === 4 ? game.STONE : ground(x, y, z));
    const e = m.spawn('skeleton', .5, 6, .5), p = new game.Player([8.5, 6, .5]);
    const hits = [];
    const hurt = p.hurt.bind(p);
    p.hurt = (damage, cause) => { hits.push([damage, cause]); return hurt(damage, cause); };
    const advance = dt => m.update(p.position, dt, p, null, { daylight: 0 });
    advance(.05);
    assert.ok(e.z > .5);
    assert.equal(m.projectiles.length, 1);
    const arrow = m.projectiles[0], vy = arrow.vy;
    assert.equal(arrow.owner, e.id);
    advance(.1);
    assert.ok(arrow.vy < vy && arrow.age > 0);
    assert.equal(p.hp, 20);
    advance(.45);
    assert.equal(m.projectiles.length, 0);
    assert.deepEqual(hits, wall ? [] : [[3, 'Shot by a skeleton']]);
    assert.equal(p.hp, wall ? 20 : 17);
    if (!wall) assert.ok(p.vx > 0 && p.verticalSpeed > 0);
  }
  const m = arena(), p = new game.Player([3, 6, .5]);
  const e = m.spawn('skeleton', .5, 6, .5);
  m.update(p.position, .05, p);
  assert.ok(e.x < .5 && p.hp === 20);
});

test('a diagonal arrow clips a voxel corner between two clear endpoints', () => {
  for (const block of [game.STONE, game.WATER]) {
    const m = arena((x,y,z) => x === 1 && y === 7 && z === 0 ? block : ground(x,y,z));
    // Cross x=1 just before z=1, ending in (1,7,1) within a single substep.
    m.projectiles.push({x:.96,y:7.5,z:.95,vx:10,vy:0,vz:10,age:0,damage:3});
    m.updateProjectiles([4,6,4], .01);
    assert.equal(m.projectiles.length, block === game.STONE ? 0 : 1);
  }
});

test('a skeleton arrow applies equipped armor defense and wears each piece once', () => {
  const m = arena(), p = new game.Player([8.5,6,.5]);
  p.armor[0] = game.createStack(game.ITEMS.IRON_HELMET,1,1);
  p.armor[1] = game.createStack(game.ITEMS.IRON_CHESTPLATE,1,20);
  m.spawn('skeleton',.5,6,.5);
  m.update(p.position,.05,p,null,{daylight:0});
  m.updateProjectiles(p.position,.55,p);
  assert.equal(p.hp, 17.96);
  assert.equal(p.armor[0], null);
  assert.equal(p.armor[1].durability, 19);
});

test('spiders are neutral in sun until hit, leap in darkness, and climb tall walls', () => {
  const p = new game.Player([4, 6, .5]), m = arena();
  const spider = m.spawn('spider', .5, 6, .5);
  m.update(p.position, .05, p);
  assert.equal(spider.moving, false);
  assert.ok(m.attack([3, 6.4, .5], [-1, 0, 0]));
  m.update(p.position, .05, p);
  assert.ok(spider.provoked > 0 && spider.moving);
  for (const roof of [true, false]) {
    const dark = arena((x, y, z) => roof && y === 11 ? game.STONE : ground(x, y, z));
    const e = dark.spawn('spider', .5, 6, .5);
    dark.update(p.position, .05, p, null, { daylight: roof ? 1 : 0 });
    assert.ok(e.vx > 0 && e.x > .5);
    assert.equal(e.vy, 6.2);
  }
  const wall = arena((x, y, z) => x === 1 && y < 10 ? game.STONE : ground(x, y, z));
  const climber = wall.spawn('spider', .75, 6, .5);
  for (let i = 0; i < 5; i++) wall.update(p.position, .05, p, null, { daylight: 0 });
  assert.equal(climber.vy, 3.2);
  assert.ok(climber.y > 6.7);
});

test('herd mates steer together and panic spreads only to nearby animals of the same species', () => {
  const m = arena(), cow = m.spawn('cow', .5, 6, .5);
  const near = m.spawn('cow', 5, 6, .5, { moving: true, decision: 2, yaw: 0 });
  const far = m.spawn('cow', 9, 6, .5), pig = m.spawn('pig', 1.5, 6, .5);
  m.update([0, 6, 3], .05);
  assert.ok(near.x < 5);
  assert.ok(m.attack([.5, 6.5, 3], [0, 0, -1]));
  assert.ok(cow.flee > 0 && near.flee > 0);
  assert.equal(far.flee, 0);
  assert.equal(pig.flee, 0);
});

test('animals follow appropriate food and stop within reach', () => {
  for (const type of ['cow', 'pig', 'sheep', 'chicken']) {
    const m = arena(), e = m.spawn(type, .5, 6, .5, { decision: 2 });
    const follow = heldItemId => m.update([6, 6, .5], .05, null, null, { heldItemId });
    follow(game.ITEMS.BREAD);
    assert.equal(e.x > .5, type !== 'chicken');
    for (let i = 0; i < 60; i++) follow(game.ITEMS.APPLE);
    assert.ok(6 - e.x > 2 && 6 - e.x <= 2.2 && !e.moving);
  }
});

test('food tempts animals across shallow water but never into two-block-deep water', () => {
  for (const type of ['cow','pig','sheep','chicken']) {
    for (const depth of [1,2]) {
      const m = arena((x,y,z) => x>=2 && y<=5 && y>5-depth ? game.WATER : ground(x,y,z));
      const e = m.spawn(type,.5,6,.5);
      for (let i=0;i<60;i++) m.update([6,6,.5],.05,null,null,{heldItemId:game.ITEMS.APPLE});
      assert.ok(e.x>1, type);
      assert.equal(e.x<2, depth===2, `${type}, depth ${depth}`);
    }
  }
});

test('food and pursuit cannot lead mobs into lava or excessive drops; walls trigger steering', () => {
  for (const type of ['pig', 'zombie']) {
    for (const hazard of ['lava', 'cliff', 'wall']) {
      const m = arena((x, y, z) => {
        if (x >= 1) {
          if (hazard === 'lava' && y === 6) return game.LAVA;
          if (hazard === 'cliff') return y <= (type === 'pig' ? 1 : 0) ? game.STONE : game.AIR;
          if (hazard === 'wall') return game.STONE;
        }
        return ground(x, y, z);
      });
      const p = new game.Player([6, 6, .5]), e = m.spawn(type, .5, 6, .5);
      for (let i = 0; i < 30; i++) m.update(p.position, .05, p, null, { daylight: 0, heldItemId: game.ITEMS.APPLE });
      assert.ok(e.x < 1 && e.y === 6 && e.hp === game.species[type].hp, `${type}: ${hazard}`);
      assert.notEqual(e.z, .5);
    }
  }
});

test('state defaults and saved values are sanitized', () => {
  assert.deepEqual(H.createState(), { hunger: 20, saturation: 5, exhaustion: 0, regenTimer: 0, starveTimer: 0 });
  assert.deepEqual(H.createState({ hunger: 3, saturation: 99, exhaustion: -1, regenTimer: NaN, starveTimer: Infinity }),
    { hunger: 3, saturation: 3, exhaustion: 0, regenTimer: 0, starveTimer: 0 });
  assert.equal(H.createState({ hunger: -5 }).hunger, 0);
  assert.equal(H.createState({ hunger: 25 }).hunger, 20);
});

test('exhaustion drains fractional saturation first, carries excess and stops at zero', () => {
  const s = H.createState({ hunger: 3, saturation: 1.5 });
  H.addExhaustion(s, 8);
  assert.equal(s.saturation, 0);
  assert.equal(s.hunger, 3);
  H.addExhaustion(s, 9);
  assert.equal(s.hunger, 1);
  assert.equal(s.exhaustion, 1);
  H.addExhaustion(s, 40);
  assert.equal(s.hunger, 0);
  assert.equal(s.exhaustion, 1);
});

test('sprinting requires more than six hunger', () => {
  assert.equal(H.canSprint(H.createState({ hunger: 6 })), false);
  assert.equal(H.canSprint(H.createState({ hunger: 7 })), true);
});

test('food validates inputs, resolves ids and caps both resources', t => {
  const s = H.createState({ hunger: 8 });
  for (const bad of [null, 1, {}, { hunger: 2, saturation: -1 }, { hunger: NaN, saturation: 1 }]) {
    assert.equal(H.eat(s, bad), false);
  }
  assert.equal(H.eat(s, { hunger: 2, saturation: 10 }), true);
  assert.equal(s.saturation, 10);
  withItems(t, { 1: { food: { hunger: 12, saturation: 1 } } });
  assert.equal(H.eat(s, 1), true);
  assert.equal(s.hunger, 20);
  assert.equal(s.saturation, 11);
  assert.equal(H.eat(s, 1), false);
});

function tick(state, dt, options = {}) {
  return H.tick(state, { dt, hp: 10, maxHp: 20, ...options });
}

test('movement applies one rate plus jump exhaustion', () => {
  for (const [flags, expected] of [[{}, 0], [{ moving: true }, 0.02],
    [{ moving: true, swimming: true }, 0.1], [{ moving: true, sprinting: true, jumped: true }, 0.5]]) {
    const s = H.createState();
    tick(s, 2, flags);
    assert.equal(s.exhaustion, expected);
  }
});

test('regeneration carries time, charges exhaustion and stops below 18 hunger', () => {
  const s = H.createState({ hunger: 18, saturation: 0 });
  assert.equal(tick(s, 2).heal, 0);
  assert.deepEqual(tick(s, 5), { heal: 2, damage: 0, cause: null });
  assert.equal(s.regenTimer, 1);
  assert.equal(s.exhaustion, 3);
  assert.equal(tick(s, 10).heal, 1);
  assert.equal(s.hunger, 17);
  assert.equal(s.regenTimer, 0);
});

test('healing caps at max HP and never revives a dead player', () => {
  const s = H.createState();
  assert.equal(tick(s, 9, { hp: 19 }).heal, 1);
  assert.equal(tick(s, 9, { hp: 20 }).heal, 0);
  assert.equal(tick(s, 9, { hp: 0 }).heal, 0);
  assert.equal(s.exhaustion, 1.5);
});

test('starvation is lethal, capped at current HP and interrupted by food', () => {
  const s = H.createState({ hunger: 0 });
  assert.deepEqual(tick(s, 3), { heal: 0, damage: 0, cause: null });
  assert.deepEqual(tick(s, 6), { heal: 0, damage: 2, cause: 'Starved to death' });
  assert.equal(s.starveTimer, 1);
  assert.equal(tick(s, 8, { hp: 1 }).damage, 1);
  assert.equal(tick(s, 4, { hp: 0 }).damage, 0);
  tick(s, 3);
  H.eat(s, { hunger: 1, saturation: 0 });
  assert.equal(tick(s, 2).damage, 0);
  assert.equal(s.starveTimer, 0);
});
