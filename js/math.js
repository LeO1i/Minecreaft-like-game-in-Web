(() => {
  const game = window.VoxelCraft = {};
  const CHUNK_SIZE = 16;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const chunkCoord = n => Math.floor(n / CHUNK_SIZE);
  const localCoord = n => ((n % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;

  function direction(yaw, pitch) {
    const horizontal = Math.cos(pitch);
    return [Math.sin(yaw) * horizontal, Math.sin(pitch), -Math.cos(yaw) * horizontal];
  }

  // Column-major matrices for WebGL. The eye looks down -Z at yaw and pitch zero.
  function perspective(fov, aspect, near, far) {
    const scale = 1 / Math.tan(fov / 2);
    const depth = 1 / (near - far);
    return new Float32Array([
      scale / aspect, 0, 0, 0, 0, scale, 0, 0,
      0, 0, (far + near) * depth, -1, 0, 0, 2 * far * near * depth, 0
    ]);
  }

  function view(eye, yaw, pitch) {
    const [fx, fy, fz] = direction(yaw, pitch);
    const rx = Math.cos(yaw);
    const rz = Math.sin(yaw);
    const ux = -rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy;
    const [x, y, z] = eye;
    return new Float32Array([
      rx, ux, -fx, 0, 0, uy, -fy, 0, rz, uz, -fz, 0,
      -rx * x - rz * z, -ux * x - uy * y - uz * z, fx * x + fy * y + fz * z, 1
    ]);
  }

  function multiply(a, b) {
    const result = new Float32Array(16);
    for (let column = 0; column < 16; column += 4) {
      for (let row = 0; row < 4; row++) {
        result[column + row] = a[row] * b[column] + a[4 + row] * b[column + 1]
          + a[8 + row] * b[column + 2] + a[12 + row] * b[column + 3];
      }
    }
    return result;
  }

  function frustum(matrix) {
    const planes = [];
    for (let axis = 0; axis < 3; axis++) {
      for (const sign of [-1, 1]) {
        planes.push([0, 4, 8, 12].map(i => matrix[i + 3] + sign * matrix[i + axis]));
      }
    }
    return planes;
  }

  function intersects(planes, min, max) {
    return planes.every(([x, y, z, w]) => (
      x * (x >= 0 ? max[0] : min[0])
      + y * (y >= 0 ? max[1] : min[1])
      + z * (z >= 0 ? max[2] : min[2]) + w >= 0
    ));
  }

  Object.assign(game, { CHUNK_SIZE, clamp, chunkCoord, localCoord, direction, perspective,
    view, multiply, frustum, intersects });
})();
