# VoxelCraft

VoxelCraft is a small first-person voxel sandbox. Explore seeded hills, trees, and water, then break and place blocks from a seven-slot hotbar. Terrain streams in as you move, and your world state (block edits, player position/look direction, selected hotbar slot, and active seed) persists automatically in browser `localStorage`.

## Run

Open `index.html` in a desktop browser with WebGL and click **Click to play** to capture the mouse. You can also serve the folder with `python -m http.server 8000` and visit `http://localhost:8000/`. Add `?seed=your-world` to the URL to generate different terrain.

## Controls

| Input | Action |
| --- | --- |
| Mouse | Look |
| W / A / S / D | Move |
| Space | Jump or swim up |
| Left click | Break the targeted block |
| Right click | Place the selected block on the targeted face |
| 1–7 or mouse wheel | Select a block |
| Esc | Pause and release the mouse |

## Source

| File | Role |
| --- | --- |
| `js/math.js` | Grid coordinates, camera matrices, frustum |
| `js/world.js` | Block definitions, seeded terrain, chunk streaming data, session edits |
| `js/renderer.js` | Procedural pixel textures, chunk meshes, WebGL rendering |
| `js/physics.js` | Fixed-step movement, collisions, voxel raycasting |
| `js/storage.js` | Versioned `localStorage` persistence, snapshot sanitization, game state machine |
| `js/main.js` | Pointer Lock, hotbar, chunk scheduling, auto-save/reset/seed UI, game loop |
