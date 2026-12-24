(() => {
  const game = window.VoxelCraft || (window.VoxelCraft = {});
  const voidY = () => (game.MIN_Y ?? 0) - 5;
  const MAX_DROPS = 128, DESPAWN_AGE = 300, PICKUP_DELAY = 0.4;
  const PICKUP_RADIUS = 1.6, MAGNET_RADIUS = 2.8, MERGE_RADIUS = 1.25, GRAVITY = 18;
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const distance = (drop, x, y, z) => Math.hypot(drop.x - x, drop.y - y, drop.z - z);

  class DropManager {
    constructor(world, saved = []) {
      this.world = world;
      this.drops = [];
      this.nextId = 1;
      if (!Array.isArray(saved)) return;
      for (const entry of saved) {
        if (!entry || entry.age >= DESPAWN_AGE || entry.y < voidY()) continue;
        const { itemId, count, durability, x, y, z, age } = entry;
        this.spawn(itemId, count, x, y, z, { durability, age, vx: 0, vy: 0, vz: 0 });
      }
    }

    spawn(itemId, count, x, y, z, opts = {}) {
      const validId = (Number.isSafeInteger(itemId) && itemId > 0) ||
        (typeof itemId === 'string' && itemId.trim().length > 0);
      if (!validId || !Number.isSafeInteger(count) || count <= 0 || ![x, y, z].every(Number.isFinite)) return null;
      const drop = {
        id: this.nextId++, itemId, count, x, y, z,
        durability: Number.isFinite(opts.durability) && opts.durability >= 0 ? opts.durability : null,
        vx: Number.isFinite(opts.vx) ? opts.vx : Math.random() * 2 - 1,
        vy: finite(opts.vy, 3.5),
        vz: Number.isFinite(opts.vz) ? opts.vz : Math.random() * 2 - 1,
        age: Math.max(0, finite(opts.age, 0)),
        pickupDelay: Math.max(0, finite(opts.pickupDelay, PICKUP_DELAY)),
        bobPhase: Math.random() * Math.PI * 2
      };
      if (this.drops.length >= MAX_DROPS) {
        const oldest = this.drops.reduce((a, b) => a.age >= b.age ? a : b);
        this.drops.splice(this.drops.indexOf(oldest), 1);
      }
      this.drops.push(drop);
      return drop;
    }

    withinReach(d, [x, y, z], radius) {
      const range = distance(d, x, y + 0.9, z);
      if (range > radius) return false;
      const steps = Math.max(2, Math.ceil((range + 0.2) * 8));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        if (this.world.isSolid(Math.floor(d.x + t * (x - d.x)),
          Math.floor(d.y + 0.2 + t * (y + 0.7 - d.y)), Math.floor(d.z + t * (z - d.z)))) return false;
      }
      return true;
    }

    move(d, dt, playerPos) {
      const world = this.world;
      // Unloaded chunks act as solid walls for players, not floors for resting loot.
      if (world.chunkAt && !world.chunkAt(game.chunkCoord(d.x),game.chunkCoord(d.z))) return;
      const water = world.getBlock(Math.floor(d.x), Math.floor(d.y), Math.floor(d.z)) === game.WATER;
      if (water) d.vy += (1.2 - d.vy) * (1 - Math.exp(-6 * dt));
      else d.vy = Math.max(-30, d.vy - GRAVITY * dt);

      let dx = d.vx * dt, dy = d.vy * dt, dz = d.vz * dt;
      if (playerPos && this.withinReach(d, playerPos, MAGNET_RADIUS)) {
        const x = playerPos[0], y = playerPos[1] + 0.9, z = playerPos[2];
        const pull = 1 - Math.exp(-8 * dt);
        dx += (x - d.x) * pull;
        dy += (y - d.y) * pull;
        dz += (z - d.z) * pull;
      }

      const y = Math.floor(d.y);
      if (world.isSolid(Math.floor(d.x + dx), y, Math.floor(d.z))) d.vx = 0;
      else d.x += dx;
      if (world.isSolid(Math.floor(d.x), y, Math.floor(d.z + dz))) d.vz = 0;
      else d.z += dz;

      const probe = Math.floor(d.y + dy + (dy > 0 ? 0.15 : -0.15));
      if (!world.isSolid(Math.floor(d.x), probe, Math.floor(d.z))) {
        d.y += dy;
      } else {
        d.vy = 0;
        if (dy <= 0) {
          d.y = probe + 1.15;
          const friction = Math.exp(-9 * dt);
          d.vx *= friction;
          d.vz *= friction;
        }
      }
    }

    update(playerPos, dt, onPickup) {
      dt = Math.max(0, finite(dt, 0));
      const drops = this.drops;
      for (let i = drops.length - 1; i >= 0; i--) {
        const d = drops[i];
        d.age += dt;
        if (d.age >= DESPAWN_AGE || d.y < voidY() || d.count <= 0) {
          drops.splice(i, 1);
          continue;
        }
        // Bound travel per step so a long frame cannot skip a one-block floor.
        const steps = Math.ceil(dt * 60);
        for (let step = 0; step < steps && d.y >= voidY(); step++) {
          const active = step * dt / steps >= d.pickupDelay;
          this.move(d, dt / steps, active ? playerPos : null);
        }
        d.pickupDelay = Math.max(0, d.pickupDelay - dt);
        if (d.y < voidY()) drops.splice(i, 1);
      }

      for (let i = 0; i < drops.length; i++) {
        const d = drops[i];
        if (d.durability == null) {
          const limit = game.getItemDef?.(d.itemId)?.maxStack || 64;
          for (let j = drops.length - 1; j > i; j--) {
            const other = drops[j];
            if (other.itemId !== d.itemId || other.durability != null || d.count + other.count > limit) continue;
            if (distance(d, other.x, other.y, other.z) > MERGE_RADIUS) continue;
            d.count += other.count;
            d.pickupDelay = Math.max(d.pickupDelay, other.pickupDelay);
            drops.splice(j, 1);
          }
        }
        if (!playerPos || !onPickup || d.pickupDelay > 0 ||
            !this.withinReach(d, playerPos, PICKUP_RADIUS)) continue;
        const remaining = onPickup(d);
        if (remaining === true || remaining === 0) drops.splice(i--, 1);
        else if (Number.isSafeInteger(remaining) && remaining > 0) d.count = Math.min(d.count, remaining);
      }
    }

    exportDrops() {
      return this.drops.map(({ itemId, count, durability, x, y, z, age }) =>
        ({ itemId, count, durability, x, y, z, age }));
    }
  }

  game.DropManager = DropManager;
})();
