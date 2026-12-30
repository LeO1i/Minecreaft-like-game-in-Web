const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/combat.js');
require('../js/hunger.js');
const game = globalThis.VoxelCraft;
const { Combat: C, Hunger: H } = game;

function withItems(t, defs) {
  game.getItemDef = id => defs[id];
  t.after(() => { delete game.getItemDef; });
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

test('all species drop the expected stacks at both ends of the range', () => {
  for (const [species, id, max] of [
    ['cow', 121, 3], ['pig', 123, 3], ['chicken', 125, 1], ['sheep', 105, 2],
    ['zombie', 127, 2], ['creeper', 108, 2], ['spider', 107, 2]
  ]) {
    assert.deepEqual(C.getMobDrops(species, () => 0), [{ id, count: 1 }]);
    assert.deepEqual(C.getMobDrops(species, () => 0.999), [{ id, count: max }]);
  }
  assert.deepEqual(C.getMobDrops('skeleton', () => 0), [{ id: 106, count: 1 }]);
  assert.deepEqual(C.getMobDrops('skeleton', () => .999), [{ id: 106, count: 2 }, { id: 180, count: 2 }]);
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

test('only zombies and skeletons burn in sunlight',()=>{
  for (const [name,spec] of Object.entries(C.MOB_SPECS))
    assert.equal(spec.burnsInSunlight,['zombie','skeleton'].includes(name));
});

test('movement applies one rate plus jump exhaustion', () => {
  for (const [flags, expected] of [[{}, 0], [{ moving: true }, 0], [{swimming:true},0], [{jumped:true},.05],
    [{ moving: true, swimming: true }, 0.1], [{ moving: true, sprinting: true, jumped: true }, 0.5]]) {
    const s = H.createState();
    tick(s, 2, flags);
    assert.equal(s.exhaustion, expected);
  }
});

test('regeneration carries time, charges exhaustion and stops below 18 hunger', () => {
  const s = H.createState({ hunger: 18, saturation: 0 });
  assert.equal(tick(s, 2).heal, 0);
  assert.equal(H.REGEN_INTERVAL,4);
  assert.equal(H.REGEN_EXHAUSTION,1);
  assert.deepEqual(tick(s, 7), { heal: 2, damage: 0, cause: null });
  assert.equal(s.regenTimer, 1);
  assert.equal(s.exhaustion, 2);
  assert.equal(tick(s, 10).heal, 2);
  assert.equal(s.hunger, 17);
  assert.equal(s.regenTimer, 0);
});

test('healing caps at max HP and never revives a dead player', () => {
  const s = H.createState();
  assert.equal(tick(s, 9, { hp: 19 }).heal, 1);
  assert.equal(tick(s, 9, { hp: 20 }).heal, 0);
  assert.equal(tick(s, 9, { hp: 0 }).heal, 0);
  assert.equal(s.exhaustion, 1);
  assert.equal(tick(s,4,{hp:19.75}).heal,.25);
  assert.equal(s.exhaustion,1.25);
  const full=H.createState();
  for (let i=0;i<2;i++) assert.equal(tick(full,40).heal,10);
  assert.equal(full.saturation,0);
  assert.equal(full.hunger,20);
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
