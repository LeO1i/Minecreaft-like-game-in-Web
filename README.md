# VoxelCraft

VoxelCraft is a first-person voxel sandbox with 21 building blocks, seeded terrain, snowy peaks, underground ores, lava pools and unbreakable bedrock. Cows, pigs, chickens and sheep wander the grasslands.

Water flows seven blocks and lava flows three. Break a source to drain its streams. Two neighboring water sources can replenish a gap. Water cools lava into obsidian or cobblestone; falling lava hitting water makes stone.

Watch your ten hearts and air bubbles. Lava, long falls and drowning cause damage. Water cushions falls. Health recovers slowly away from lava and drowning. **Respawn** returns you to the world spawn with full health.

## Run

Serve the folder with `python -m http.server 8000` and visit `http://localhost:8000/` in a desktop browser with WebGL. Click **Click to play** to capture the mouse. Add `?seed=your-world` to the URL to generate different terrain.

The menu shows the storage engine. **SQLite** uses bundled sql.js 1.17.0 and IndexedDB to autosave edits, fluid levels, position, view, health, hotbar, play time and animals per seed. Existing local saves migrate on first load. Opening `index.html` directly can restrict WebAssembly or IndexedDB; **Local** uses localStorage and **Off** means progress lasts only for this session. Storage is specific to the browser and origin.

Run `node --test tests/regressions.cjs` for regressions, including the bundled SQLite engine.

## Controls

| Input | Action |
| --- | --- |
| Mouse | Look |
| W / A / S / D | Move |
| Space | Jump or swim up |
| Left click | Break the targeted block or hit a nearby animal |
| Right click | Place the selected block on the targeted face |
| 1–9 or mouse wheel | Select a hotbar slot |
| E | Open or close the block picker. Click to assign the active slot, or hover and press 1–9 to assign a specific slot. |
| Esc | Close the picker or pause and release the mouse |

## Source

| File | Role |
| --- | --- |
| `js/math.js` | Grid coordinates, camera matrices, frustum |
| `js/world.js` | Block definitions, seeded terrain, chunk streaming data, session edits |
| `js/renderer.js` | Procedural pixel textures, chunk meshes, WebGL rendering |
| `js/physics.js` | Fixed-step movement, collisions, voxel raycasting |
| `js/entities.js` | Animal behavior, movement and interaction |
| `js/storage.js` | SQLite, IndexedDB, legacy localStorage, snapshot validation and game state |
| `js/main.js` | Pointer Lock, hotbar, chunk scheduling, auto-save/reset/seed UI, game loop |
