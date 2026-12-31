const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../js/particles.js');
const { createVertexWriter, ParticleSystem, CloudLayer } = window.VoxelCraft;

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} should be near ${expected}`);
}

function checkQuads(data, count) {
  assert.ok(data.length > 0);
  assert.equal(data.length % 24, 0);
  if (count !== undefined) assert.equal(data.length, count * 24);
  assert.ok(data.every(Number.isFinite));
}

function render(system, writer = [], yaw = 0, pitch = 0) {
  system.buildVertices(yaw, pitch, { writer, colorToTile: () => 7, atlasSize: 64 });
  return writer.view ? writer.view() : writer;
}

const particle = { x: 1, y: 2, z: 3, life: 2, size: 2, color: '#123456' };

test('healing sparks follow the beam and glowing breath streams from the mouth',()=>{
  const system=new ParticleSystem();
  system.emitDragonHeal(1,8,3,11,3,3);
  assert.ok(system.count>=2 && system.count<=3);
  for (const p of system.pool.slice(0,system.count)) {
    assert.ok(p.emissive && p.vx>0 && p.vy<0 && p.x>=1 && p.x<=11);
    close(p.y,8-(p.x-1)/2);close(p.z,3);
  }
  system.clear();system.emitDragonBreath(4,5,6,0,0,-1);
  assert.ok(system.count>=4 && system.count<=5);
  for (const p of system.pool.slice(0,system.count)) {
    assert.deepEqual([p.x,p.y,p.z],[4,5,6]);assert.ok(p.emissive && p.vz<0);
  }
  checkQuads(render(system));
});

test('writer grows from tiny capacities, preserves vertices and reuses storage after reset', () => {
  for (const capacity of [0, 1, 6, 8, 4096]) {
    const writer = createVertexWriter(capacity);
    assert.equal(writer.length, 0);
    writer.push(1, 2, 3, 4, 5, 6);
    writer.push(7, 8, 9, 10, 11, 12);
    assert.equal(writer.length, 12);
    const view = writer.view();
    assert.deepEqual(view, new Float32Array([1,2,3,4,5,6,7,8,9,10,11,12]));
    writer.reset();
    assert.equal(writer.length, 0);
    assert.equal(writer.view().length, 0);
    writer.push(-1, 0, 1, 2, 3, 4);
    assert.equal(writer.view().buffer, view.buffer);
    assert.equal(view[0], -1);
    assert.equal(writer.view().length, 6);
  }
});

test('pool caps bursts, cycles through slots and clears for reuse', () => {
  const system = new ParticleSystem(2);
  const slots = system.pool.slice();
  for (let x = 0; x < 5; x++) system.spawn({ ...particle, x });
  assert.equal(system.count, 2);
  assert.deepEqual(system.pool.map(p => p.x), [4, 3]);
  system.clear();
  assert.equal(system.count, 0);
  assert.deepEqual(render(system), []);
  system.emitTorch(0, 0, 0);
  assert.equal(system.pool[0], slots[0]);
  const defaults = new ParticleSystem();
  defaults.emitBlockBreak(0, 0, 0, '#ffffff', 500);
  assert.equal(defaults.count, 400);
});

test('gravity and swap removal advance each survivor exactly once', () => {
  const system = new ParticleSystem(3);
  system.spawn({ ...particle, life: .25 });
  system.spawn({ ...particle, life: .1 });
  system.spawn({ ...particle, vx: 4, vy: 5, vz: -2 });
  const survivor = system.pool[2];
  system.update(.25);
  assert.equal(system.count, 1);
  assert.equal(system.pool[0], survivor);
  assert.equal(survivor.age, .25);
  assert.equal(survivor.vy, 1.5);
  assert.equal(survivor.x, 2);
  assert.equal(survivor.z, 2.5);
  system.update(1.75);
  assert.equal(system.count, 0);
});

test('block crumbs stay inside the broken block at spawn and use the chosen color', () => {
  const system = new ParticleSystem();
  system.emitBlockBreak(-3, 2, 8);
  assert.equal(system.count, 12);
  for (const p of system.pool.slice(0, 12)) {
    assert.ok(p.x >= -3 && p.x <= -2 && p.y >= 2 && p.y <= 3 && p.z >= 8 && p.z <= 9);
    assert.equal(p.color, '#9c8c78');
    assert.equal(p.gravity, 14);
  }
  system.emitBlockBreak(0, 0, 0, '#abcdef', 2);
  assert.equal(system.pool[13].color, '#abcdef');
  checkQuads(render(system), 14);
});

test('explosion mixes glowing embers and ordinary smoke', () => {
  const system = new ParticleSystem();
  system.emitExplosion(1, 2, 3);
  const data = render(system, createVertexWriter());
  checkQuads(data, 28);
  const shades = new Set(data.filter((_, i) => i % 6 === 5));
  assert.deepEqual(shades, new Set([Math.fround(-1.08), Math.fround(.95)]));
});

test('portal, torch and teleport particles glow and expire; torch rises', () => {
  const system = new ParticleSystem();
  system.emitPortal(0, 0, 0);
  assert.equal(system.count, 4);
  assert.ok(system.pool.slice(0, 4).every(p => p.gravity === -.6));
  system.emitTorch(1, 2, 3);
  const torch = system.pool[4];
  assert.deepEqual([torch.x, torch.y, torch.z, torch.gravity], [1.5, 2.65, 3.5, -1.2]);
  system.emitTeleport(1, 2, 3);
  system.update(.1);
  assert.ok(torch.y > 2.65 && torch.vy > .4);
  const data = render(system);
  checkQuads(data, 19);
  assert.ok(data.every((n, i) => i % 6 !== 5 || n === -1.08));
  system.update(5);
  assert.equal(system.count, 0);
});

test('projectile trails distinguish white wind, orange embers and dragon magic', () => {
  const system = new ParticleSystem();
  for (const kind of [undefined, 'fireball', 'ghast_fireball', 'dragon_fireball']) {
    system.emitArrowTrail(1, 2, 3, kind);
  }
  const colors = [];
  const writer = [];
  system.buildVertices(0, 0, { writer, colorToTile: color => colors.push(color) });
  checkQuads(writer, 4);
  assert.deepEqual(colors, ['#ffffff', '#ff8525', '#ff8525', '#ff65ed']);
  assert.deepEqual(writer.filter((_, i) => i % 24 === 5), [.95, -1.08, -1.08, -1.08]);
});

test('billboards face the pitched camera, sample tile centers and shrink with age', () => {
  const system = new ParticleSystem();
  system.spawn({ ...particle, gravity: 0 });
  const fresh = render(system);
  assert.equal(fresh[6] - fresh[0], 2);
  system.update(1);
  const yaw = .7, pitch = -.4;
  const data = render(system, createVertexWriter(1), yaw, pitch);
  checkQuads(data, 1);
  for (let i = 0; i < 24; i += 6) {
    const x = data[i]-1, y = data[i+1]-2, z = data[i+2]-3;
    close(x*Math.sin(yaw)*Math.cos(pitch) + y*Math.sin(pitch) - z*Math.cos(yaw)*Math.cos(pitch), 0);
    close(Math.hypot(x, y, z), .75*Math.SQRT2);
    close(data[i+3], 7.5/64);
    close(data[i+4], 1-.5/64);
    close(data[i+5], .95);
  }
});

test('seeded cloud mask covers about 32% of cells in clusters', () => {
  const a = new CloudLayer(), b = new CloudLayer(), other = new CloudLayer(42);
  let count = 0, neighbors = 0, differs = false;
  for (let x = -100; x < 100; x++) {
    for (let z = -100; z < 100; z++) {
      const cell = a.isCloudCell(x, z);
      assert.equal(typeof cell, 'boolean');
      assert.equal(cell, b.isCloudCell(x, z));
      if (cell !== other.isCloudCell(x, z)) differs = true;
      if (cell) {
        count++;
        if (a.isCloudCell(x+1, z)) neighbors++;
      }
    }
  }
  assert.ok(differs);
  assert.ok(count / 40000 > .28 && count / 40000 < .36);
  assert.ok(neighbors / count > .6);
});

test('cloud geometry drifts along +X and stays at a fixed altitude', () => {
  const layer = new CloudLayer();
  const eye = [6, 60, -6];
  const before = [], writer = createVertexWriter();
  layer.buildVertices(eye, 0, { writer: before, whiteTile: 5 });
  layer.buildVertices(eye, 2, { writer, whiteTile: 5 });
  const after = writer.view();
  checkQuads(before);
  checkQuads(after, before.length / 24);
  for (let i = 0; i < before.length; i++) close(after[i], before[i] + (i%6 === 0 ? 2.2 : 0));
  for (let i = 0; i < before.length; i += 6) {
    assert.ok([192, 195.2].includes(before[i+1]));
    close(before[i+3], 5.5/256);
    close(before[i+4], 1-.5/256);
    assert.ok([1, .86, .76].includes(before[i+5]));
  }
});

test('two adjacent cloud cells span 24 blocks and omit their shared wall', () => {
  const layer = new CloudLayer();
  layer.isCloudCell = (x, z) => z === 0 && x >= 0;
  const writer = [];
  layer.buildVertices([0, 0, 0], 0, { writer, whiteTile: 1, radius: 1 });
  checkQuads(writer, 10);
  const xs = writer.filter((_, i) => i%6 === 0);
  assert.deepEqual(new Set(xs), new Set([0, 12, 24]));
  const shades = writer.filter((_, i) => i%24 === 5);
  assert.equal(shades.filter(s => s === .86).length, 6);
  assert.equal(shades.filter(s => s === 1).length, 2);
  assert.equal(shades.filter(s => s === .76).length, 2);
});
