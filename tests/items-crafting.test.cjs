const test = require('node:test');
const assert = require('node:assert/strict');
global.window = global;
require('../js/math.js');
require('../js/world.js');
require('../js/items.js');
require('../js/crafting.js');

const game = global.VoxelCraft;
const { ITEMS: I, getItemDef, createStack: stack, canHarvest, getMiningTime, getBlockDrop,
  damageTool, addItemToSlots, consumeFromSlots, Crafting: C } = game;
const grid = ids => ids.map(id => id ? stack(id) : null);

test('block IDs, tiles, item metadata and mining coverage', () => {
  for (let id = 1; id <= 27; id++) {
    const def = getItemDef(id);
    assert.equal(def.isBlock, true);
    assert.equal(def.tile, game.blocks[id]?.side ?? null);
    assert.ok(game.BLOCK_MINING[id]);
    if (id <= 21) assert.equal(def.name, game.blocks[id].name);
  }
  assert.equal(I.CRAFTING_TABLE, 22);
  assert.equal(I.FURNACE, 23);
  for (const [key, id] of Object.entries(I)) {
    const def = game.ITEM_DEFS[id];
    assert.equal(def.id, id);
    assert.equal(def.key, key);
    assert.ok(def.name && 'tile' in def);
    assert.ok(def.description?.trim(), key);
    assert.equal(def.isBlock, id <= 27);
    assert.equal(def.maxStack, id >= 140 ? 1 : 64);
  }
});

test('inventory summaries describe blocks, equipment, food, materials and fuel', () => {
  for (const [id, name, category, stats, durability] of [
    [I.STONE, 'Stone', 'Block', []],
    [I.PLANKS, 'Planks', 'Block', ['Fuel: 15s']],
    [I.IRON_SWORD, 'Iron Sword', 'Tool', ['Attack: 6', 'Mining Speed: 6x', 'Durability: 250/250']],
    [I.GOLD_PICKAXE, 'Gold Pickaxe', 'Tool', ['Attack: 2', 'Mining Speed: 12x', 'Durability: 7/32'], 7],
    [I.IRON_CHESTPLATE, 'Iron Chestplate', 'Armor', ['Defense: +6', 'Durability: 240/240']],
    [I.DIAMOND_BOOTS, 'Diamond Boots', 'Armor', ['Defense: +3', 'Durability: 12/429'], 12],
    [I.COOKED_BEEF, 'Cooked Beef', 'Food', ['Hunger: +8', 'Saturation: +12.8']],
    [I.EMERALD, 'Emerald', 'Material', []],
    [I.COAL, 'Coal', 'Fuel', ['Fuel: 80s']]
  ]) {
    const summary = game.getItemSummary(id, durability == null ? undefined : stack(id, 1, durability));
    assert.deepEqual(summary, { name, description: getItemDef(id).description, category, stats });
  }
  assert.equal(game.getItemSummary(-1), null);
});

test('materials, foods and fuel values', () => {
  const materials = ['STICK', 'COAL', 'IRON_INGOT', 'GOLD_INGOT', 'DIAMOND', 'WOOL', 'BONE', 'STRING', 'GUNPOWDER'];
  materials.forEach((key, i) => assert.equal(I[key], 100 + i));
  const foods = ['APPLE', 'RAW_BEEF', 'COOKED_BEEF', 'RAW_PORKCHOP', 'COOKED_PORKCHOP',
    'RAW_CHICKEN', 'COOKED_CHICKEN', 'ROTTEN_FLESH', 'BREAD'];
  foods.forEach((key, i) => {
    assert.equal(I[key], 120 + i);
    assert.deepEqual(getItemDef(I[key]).food, {
      hunger: [4, 3, 8, 3, 8, 2, 6, 4, 5][i], saturation: [2.4, 1.8, 12.8, 1.8, 12.8, 1.2, 7.2, 0.8, 6][i]
    });
  });
  assert.deepEqual([101, 10, 4, 100].map(id => getItemDef(id).fuelTime), [80, 15, 15, 5]);
});

for (const [i, tierName] of ['WOOD', 'STONE', 'IRON', 'DIAMOND'].entries()) {
  const durability = [59, 131, 250, 1561][i];
  const m = [10, 9, 102, 104][i];
  const patterns = [
    [m, m, m, 0, 100, 0, 0, 100, 0],
    [0, m, m, 0, m, 100, 0, 0, 100],
    [0, 0, m, 0, 0, 100, 0, 0, 100],
    [m, 0, 0, m, 0, 0, 100, 0, 0]
  ];
  for (const [j, category] of ['pickaxe', 'axe', 'shovel', 'sword'].entries()) {
    const key = `${tierName}_${category.toUpperCase()}`;
    test(`${key}: stats, crafting, wear and breakage`, () => {
      const id = 140 + i * 4 + j;
      assert.equal(I[key], id);
      assert.deepEqual(getItemDef(id).tool, { category, tier: i + 1, speed: 2 + 2 * i,
        durability, damage: [2, 3, 1.5, 4][j] + i });
      const cells = grid(patterns[j]);
      const tool = C.craftOnce(cells, 3);
      assert.deepEqual(tool, { id, count: 1, durability });
      assert.ok(cells.every(cell => cell === null));
      assert.deepEqual(damageTool(tool), stack(id, 1, durability - 1));
      assert.equal(damageTool(stack(id, 1, 1)), null);
      assert.equal(damageTool(tool, durability + 1), null);
    });
  }

  test(`${tierName}: mining speed, tier gates and drops`, () => {
    const pick = stack(140 + i * 4);
    const speed = 2 * (i + 1);
    for (const [id, tier, hardness, drop] of [
      [3, 1, 1.5, 9], [9, 1, 2, 9], [11, 1, 2, 11], [23, 1, 2, 23], [14, 1, 3, 101],
      [15, 2, 3, 15], [16, 3, 3, 16], [17, 3, 3, 104], [18, 4, 12, 18]
    ]) {
      const allowed = i + 1 >= tier;
      assert.equal(canHarvest(id, pick), allowed);
      assert.equal(getMiningTime(id, pick), allowed ? hardness / speed : hardness * 3);
      assert.deepEqual(getBlockDrop(id, pick), allowed ? stack(drop) : null);
      for (const wrong of [null, stack(pick.id + 1), stack(pick.id + 2), stack(pick.id + 3)]) {
        assert.equal(canHarvest(id, wrong), false);
        assert.equal(getMiningTime(id, wrong), hardness * 3);
        assert.equal(getBlockDrop(id, wrong), null);
      }
    }
    for (const id of [1, 2, 6, 19, 20, 4, 10, 22]) {
      const best = stack(pick.id + ([4, 10, 22].includes(id) ? 1 : 2));
      assert.equal(canHarvest(id, null), true);
      assert.equal(getMiningTime(id, best), getMiningTime(id, null) / speed);
      assert.equal(getMiningTime(id, pick), getMiningTime(id, null) * 3);
      assert.deepEqual(getBlockDrop(id, null), stack(id === 1 ? 2 : id));
    }
  });
}

test('unbreakables, fragile blocks, leaf probability and exhausted tools', () => {
  for (const id of [7, 8, 13]) {
    const pick = stack(I.DIAMOND_PICKAXE);
    assert.equal(canHarvest(id, pick), false);
    assert.equal(getMiningTime(id, pick), Infinity);
    assert.equal(getBlockDrop(id, pick), null);
  }
  for (const id of [12, 21]) {
    assert.equal(getMiningTime(id), 0.3);
    assert.deepEqual(getBlockDrop(id), stack(id));
  }
  assert.equal(getMiningTime(5), 0.2);
  assert.deepEqual(getBlockDrop(5, null, () => 0.14999), stack(120));
  assert.equal(getBlockDrop(5, null, () => 0.15), null);
  assert.equal(canHarvest(3, stack(152, 1, 0)), false);
  assert.deepEqual(damageTool(stack(4)), stack(4));
});

test('merge across hotbar and backpack before filling gaps; split and consume', () => {
  const slots = Array(36).fill(null);
  slots[2] = stack(4, 63);
  slots[35] = stack(4, 60);
  assert.equal(addItemToSlots(slots, stack(4, 71)), 0);
  assert.deepEqual([0, 1, 2, 35].map(i => slots[i].count), [64, 2, 64, 64]);
  assert.equal(consumeFromSlots(slots, 1), 1);
  assert.deepEqual(slots[1], stack(4));
  assert.equal(consumeFromSlots(slots, 1, 10), 1);
  assert.equal(slots[1], null);
  assert.equal(consumeFromSlots(slots, 1), 0);
  assert.equal(addItemToSlots([stack(4, 61), stack(3)], stack(4, 8)), 5);
});

test('tools take separate slots and retain wear', () => {
  const slots = [stack(140), null];
  assert.equal(addItemToSlots(slots, stack(140, 2, 12)), 1);
  assert.deepEqual(slots, [stack(140), stack(140, 1, 12)]);
});

test('shapeless wood and shaped sticks at every valid offset', () => {
  for (const size of [2, 3]) {
    for (let i = 0; i < size * size; i++) {
      const cells = Array(size * size).fill(null);
      cells[i] = stack(4, 2);
      assert.deepEqual(C.matchGrid(cells, size).result, stack(10, 4));
      assert.deepEqual(C.craftOnce(cells, size), stack(10, 4));
      assert.deepEqual(cells[i], stack(4));
      if (i + size >= cells.length) continue;
      cells[i] = stack(10, 2);
      cells[i + size] = stack(10);
      assert.deepEqual(C.craftOnce(cells, size), stack(100, 4));
      assert.deepEqual(cells[i], stack(10));
      assert.equal(cells[i + size], null);
    }
  }
});

test('squares fit both sizes, mirrored axes work, furnace keeps its hole', () => {
  for (const [input, output] of [[10, 22], [6, 12]]) {
    assert.deepEqual(C.craftOnce(Array(4).fill(stack(input)), 2), stack(output));
    for (const start of [0, 1, 3, 4]) {
      const cells = Array(9).fill(null);
      for (const offset of [0, 1, 3, 4]) cells[start + offset] = stack(input);
      assert.deepEqual(C.craftOnce(cells, 3), stack(output));
    }
  }
  assert.deepEqual(C.craftOnce(grid([9, 9, 0, 100, 9, 0, 100, 0, 0]), 3), stack(145));
  assert.deepEqual(C.craftOnce(grid([9, 9, 9, 9, 0, 9, 9, 9, 9]), 3), stack(23));
});

test('invalid crafts preserve the original grid', () => {
  for (const cells of [grid([0, 0, 0, 0]), grid([4, 4, 0, 0]), grid([4, 6, 0, 0]),
    grid([10, 10, 0, 0]), grid([10, 0, 0, 0, 0, 0, 10, 0, 0]), grid(Array(9).fill(9)),
    [stack(4, 0), null, null, null]]) {
    const original = structuredClone(cells);
    assert.equal(C.craftOnce(cells, Math.sqrt(cells.length)), null);
    assert.deepEqual(cells, original);
  }
  assert.equal(C.matchGrid(grid([4]), 2), null);
});

test('quick craft aggregates stacks, respects ingredient quantities and grid size', () => {
  const slots = [stack(4), stack(10, 3), null, stack(10), stack(9, 8), stack(100), stack(104, 2)];
  const results = size => C.listCraftable(slots, size).map(r => r.result.id).sort((a, b) => a - b);
  assert.deepEqual(results(), [10, 22, 100]);
  assert.deepEqual(results(3), [10, 22, 23, 100, 143, 147, 155]);
  slots.push(stack(100));
  assert.deepEqual(results(3), [10, 22, 23, 100, 140, 141, 142, 143, 144, 145, 146, 147, 154, 155]);
});

test('all smelting inputs and fuels return fresh stacks without changing the inputs', () => {
  for (const [id, output] of [[15, 102], [16, 103], [6, 12], [9, 3], [121, 122], [123, 124], [125, 126], [4, 101]]) {
    const input = stack(id, 2);
    assert.deepEqual(C.getSmeltResult(input), stack(output));
    for (const fuelId of [4, 10, 100, 101]) {
      const fuel = stack(fuelId, 3);
      assert.deepEqual(C.smeltOnce(input, fuel), { result: stack(output), nextInput: stack(id), nextFuel: stack(fuelId, 2) });
      assert.deepEqual(input, stack(id, 2));
      assert.deepEqual(fuel, stack(fuelId, 3));
    }
  }
  assert.deepEqual(C.smeltOnce(stack(15), stack(101)), { result: stack(102), nextInput: null, nextFuel: null });
});

test('smelting rejects empty slots, exhausted stacks, invalid inputs and non-fuels', () => {
  for (const input of [null, stack(15, 0), stack(104)]) {
    assert.equal(C.getSmeltResult(input), null);
    assert.equal(C.smeltOnce(input, stack(101)), null);
  }
  for (const fuel of [null, stack(101, 0), stack(3)]) assert.equal(C.smeltOnce(stack(15), fuel), null);
});
