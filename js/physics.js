(() => {
  const game = window.VoxelCraft;
  const { AIR, WATER, direction } = game;
  const HALF_WIDTH = 0.3;
  const PLAYER_HEIGHT = 1.8;
  const EYE_HEIGHT = 1.62;
  const EPSILON = 0.001;
  const RAY_TIE_EPSILON = 1e-9;
  const STEP = 1 / 120;

  function raycast(world, origin, ray, reach = 6) {
    const voxel = origin.map(Math.floor);
    const submerged = world.getBlock(...voxel) === WATER;
    const step = ray.map(Math.sign);
    const delta = ray.map(value => value === 0 ? Infinity : Math.abs(1 / value));
    const next = ray.map((value, axis) => {
      if (!value) return Infinity;
      const boundary = voxel[axis] + (value > 0 ? 1 : 0);
      return (boundary - origin[axis]) / value;
    });
    let distance = 0;
    const normal = [0, 0, 0];
    while (distance <= reach) {
      const [x, y, z] = voxel;
      const blockId = world.getBlock(x, y, z);
      if (blockId !== AIR && !(submerged && blockId === WATER)) {
        return { x, y, z, nx: normal[0], ny: normal[1], nz: normal[2], blockId, distance };
      }
      distance = Math.min(next[0], next[1], next[2]);
      if (distance > reach) return null;
      normal.fill(0);
      let enteredFace = false;
      for (let axis = 0; axis < 3; axis++) {
        if (Math.abs(next[axis] - distance) > RAY_TIE_EPSILON) continue;
        voxel[axis] += step[axis];
        next[axis] += delta[axis];
        // Break ties in X, Y, Z order so placement always has one face.
        if (!enteredFace) {
          normal[axis] = -step[axis];
          enteredFace = true;
        }
      }
    }
    return null;
  }

  function bounds(position) {
    const [x, y, z] = position;
    return [[x - HALF_WIDTH, y, z - HALF_WIDTH], [x + HALF_WIDTH, y + PLAYER_HEIGHT, z + HALF_WIDTH]];
  }

  function overlapsBlock(position, x, y, z) {
    const [min, max] = bounds(position);
    return [x, y, z].every((value, axis) => (
      min[axis] < value + 1 && max[axis] > value
    ));
  }

  function moveAxis(world, position, axis, amount) {
    if (!amount) return false;
    position[axis] += amount;
    const [min, max] = bounds(position);
    const lo = min.map(value => Math.floor(value + EPSILON / 2));
    const hi = max.map(value => Math.floor(value - EPSILON / 2));
    let blocked = false;
    for (let y = lo[1]; y <= hi[1]; y++) {
      for (let z = lo[2]; z <= hi[2]; z++) {
        for (let x = lo[0]; x <= hi[0]; x++) {
          if (!world.isSolid(x, y, z)) continue;
          const cell = [x, y, z][axis];
          const positiveExtent = axis === 1 ? PLAYER_HEIGHT : HALF_WIDTH;
          const negativeExtent = axis === 1 ? 0 : HALF_WIDTH;
          position[axis] = amount > 0
            ? Math.min(position[axis], cell - positiveExtent - EPSILON)
            : Math.max(position[axis], cell + 1 + negativeExtent + EPSILON);
          blocked = true;
        }
      }
    }
    return blocked;
  }

  class Player {
    constructor(position) {
      this.position = position;
      this.yaw = 0;
      this.pitch = -0.12;
      this.verticalSpeed = 0;
      this.grounded = false;
      this.accumulator = 0;
    }

    eye() {
      const [x, y, z] = this.position;
      return [x, y + EYE_HEIGHT, z];
    }

    target(world) {
      return raycast(world, this.eye(), direction(this.yaw, this.pitch));
    }

    update(world, keys, dt) {
      this.accumulator += Math.min(dt, 0.05);
      while (this.accumulator >= STEP) {
        this.accumulator -= STEP;
        this.step(world, keys);
      }
    }

    step(world, keys) {
      const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
      const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
      const [x, y, z] = this.position;
      const swimming = world.getBlock(Math.floor(x), Math.floor(y + 0.45), Math.floor(z)) === WATER;
      const speed = (swimming ? 2.15 : 4.8) * STEP / Math.max(1, Math.hypot(forward, strafe));
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      moveAxis(world, this.position, 0, (sin * forward + cos * strafe) * speed);
      moveAxis(world, this.position, 2, (-cos * forward + sin * strafe) * speed);

      if (swimming) {
        this.verticalSpeed = keys.has('Space') ? 4.75 : Math.max(-1.7, this.verticalSpeed - 7 * STEP);
      } else if (this.grounded && keys.has('Space')) {
        this.verticalSpeed = 7.6;
      } else {
        this.verticalSpeed = Math.max(-32, this.verticalSpeed - 23 * STEP);
      }
      const blocked = moveAxis(world, this.position, 1, this.verticalSpeed * STEP);
      this.grounded = blocked && this.verticalSpeed < 0;
      if (blocked) this.verticalSpeed = 0;
    }
  }

  Object.assign(game, { raycast, overlapsBlock, Player });
})();
