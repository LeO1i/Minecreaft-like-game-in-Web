# VoxelCraft

VoxelCraft is a first-person survival sandbox. Each seeded world is 112 blocks tall, with water at level 36. Explore Plains, Forest, Desert, Snowy Peaks, Taiga and Swamp. Three-dimensional cave systems cut through ore bands down to lava pools and unbreakable bedrock.

A day lasts ten minutes of play. Watch for mobs at night and under cover. Skeletons shoot arrows, zombies chase you, and both burn in direct sunlight. Spiders in bright daylight leave you alone unless provoked. Animals travel in groups and flee when attacked. Hold an apple to lure nearby animals, or bread for all except chickens.

Walk near drops to pick them up. Solid walls block pickup. Uncollected drops disappear after five minutes. The hotbar describes the selected item. Hover over an item in the inventory, crafting grid, furnace, output or armor slots to see its use and stats, including remaining durability.

Use the inventory’s 2×2 grid for simple recipes. Place a crafting table for a 3×3 grid, or put an ingredient above fuel in a furnace to smelt ore or cook food. Pickaxes, axes, shovels and swords wear out with use. Watch the durability bar under each tool.

Use a stone pickaxe or better for copper and lapis, and iron or better for redstone and emerald. Smelt copper ore into ingots. Gold tools mine quickly but wear out after 32 uses and harvest at wood tier.

Craft helmets, chestplates, leggings and boots at a crafting table using copper, iron, gold or diamonds. Move each piece to its armor slot or right-click while holding it to equip or swap. Shields show protection. Armor wears down from hits, falls and lava, and stays equipped on respawn. Drowning and starvation bypass it.

Water flows seven blocks and lava flows three. Break a source to drain its streams. Two neighboring water sources can replenish a gap. Water cools lava into obsidian or cobblestone; falling lava hitting water makes stone.

Watch your hearts, hunger and air bubbles. Sprinting uses energy faster. Eat to recover hunger, keep sprinting and regenerate health. Starvation, lava, long falls and drowning cause damage. Water cushions falls. **Respawn** returns you to the world spawn with full health.

Weather cycles through clear skies, rain and thunderstorms. Storms reduce visibility and produce lightning flashes. A solid roof keeps rain out.

## Run

Serve the folder with `python -m http.server 8000` and visit `http://localhost:8000/` in a desktop browser with WebGL. Click **Click to play** to capture the mouse. Add `?seed=your-world` to the URL to generate different terrain.

The menu shows the storage engine. **SQLite** uses bundled sql.js 1.17.0 and IndexedDB to autosave edits, fluid levels, position, view, health, hotbar, play time and animals per seed. Existing local saves migrate on first load. Opening `index.html` directly can restrict WebAssembly or IndexedDB; **Local** uses localStorage and **Off** means progress lasts only for this session. Storage is specific to the browser and origin.

Inventory, hunger, dropped items and weather also persist per seed. If another tab saves or resets your world, reload before continuing to play.

The GitHub ZIP and clone include all block and item PNGs in `assets/textures/`. Extract the whole folder to keep the paths intact. The bundled pixel art uses Minecraft 1.20 filenames. Official Minecraft textures are not bundled. To use your own pack, set `window.VoxelCraft.textureCdnBase` to its base URL (including the trailing slash) before `js/textures.js` loads. Each remote request falls back to the bundled art on error or after four seconds. Procedural icons remain visible if the browser blocks image access.

**Settings** in the pause menu control render distance (3–6 chunks, default 5), mouse sensitivity (0.5–2×, default 1×), field of view (60–100°, default 75°) and the world information bar (on by default). Preferences apply across seeds and persist in `voxelcraft.settings.v1` when local storage is available.

Run the full suite, including the bundled SQLite engine:

```sh
node --test tests/regressions.cjs tests/world-biomes.test.cjs tests/items-crafting.test.cjs tests/combat-hunger.test.cjs tests/drops-weather.test.cjs tests/textures.test.cjs tests/player-interactions.test.cjs
```

## Controls

| Input | Action |
| --- | --- |
| Mouse | Look |
| W / A / S / D | Move |
| Space | Jump or swim up |
| Left Shift | Hold while moving to sprint |
| Left click | Hold to mine a block, or click to attack a nearby creature |
| Right click | Use a crafting table or furnace, eat held food, or place a block |
| 1–9 or mouse wheel | Select a hotbar slot |
| E | Open or close inventory and crafting. Click to lift a stack, merge or swap. Drag a stack to move it or add one ingredient to a grid cell. Click the output to collect it. |
| Right-click in inventory | Pick up half a stack, or place one carried item. Hold and drag to place one per slot or grid cell. Closing returns unused items to inventory and drops overflow nearby. |
| Q | Drop one item from the selected stack |
| T | Cycle through clear skies, rain and thunderstorms |
| F3 | Toggle biome, time of day and X/Y/Z coordinates |
| Esc | Close inventory or toggle pause. In the menu, Esc first cancels a confirmation or leaves a focused input. |

Clicking outside the pause menu also resumes play. If the browser temporarily blocks mouse capture, click the world when prompted. Play stays paused until the mouse is captured.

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
