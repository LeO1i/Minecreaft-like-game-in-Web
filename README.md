# VoxelCraft

**[Play Live](https://leo1i.github.io/Minecreaft-like-game-in-Web/)**

![VoxelCraft gameplay](assets/screenshot.png)

Choose **Click to play** to capture the mouse. Press **H** to collapse or restore the controls hint and **M** to mute or unmute. The pause menu has buttons for both preferences, which are remembered when browser storage is available.

Press **E** for **Quick Craft** or switch to **Recipe Book**. Search by item or ingredient, or filter by category. **Ready** means you can click to make the item now. **Ingredients ready** means you have the supplies but need another station. Furnace recipes show the fuel they will consume. If you see **No space**, free a slot before crafting.

VoxelCraft is a first- and third-person survival sandbox with 27 building blocks. Worlds extend from bedrock at Y = -64 to Y = 319, with sea level at Y = 62. Look for diamonds deep underground and emeralds in the highlands. Fight hostile creatures, hunt animals and collect dropped items by walking near them. Solid walls block pickup. Uncollected drops disappear after five minutes.

Mobs follow Minecraft-style spawning rules: they appear 24–44 blocks away, counting vertical distance. Animals spawn on grass under open skies during the day. Hostile mobs spawn at night, in shade or caves, or during strong thunderstorms. Nearby glowstone and lava prevent hostile spawns.

Use the inventory’s 2×2 grid for simple recipes. Place a crafting table for a 3×3 grid, or put an ingredient above fuel in a furnace to smelt ore or cook food. Pickaxes, axes, shovels and swords wear out with use. Watch the durability bar under each tool.

Use a stone pickaxe or better for copper and lapis, and iron or better for redstone and emerald. Smelt copper ore into ingots. Gold tools mine quickly but wear out after 32 uses and harvest at wood tier.

Craft helmets, chestplates, leggings and boots at a crafting table using copper, iron, gold or diamonds. Move each piece to its armor slot or right-click while holding it to equip or swap. Shields show protection. Armor wears down from hits, falls and lava, and stays equipped on respawn. Drowning and starvation bypass it.

Sand and gravel fall under gravity when unsupported, even through water and lava.

Water flows seven blocks and lava flows three. Break a source to drain its streams. Two neighboring water sources can replenish a gap. Water cools lava into obsidian or cobblestone; falling lava hitting water makes stone.

Walking and floating cost no hunger. Sprinting, swimming, jumping and healing use energy. Eat to recover hunger, keep sprinting and regenerate health. Starvation, lava, long falls and drowning cause damage. Water cushions falls. **Respawn** returns you to the world spawn with full health.

Weather cycles through clear skies, rain and thunderstorms. Storms reduce visibility and produce lightning flashes. Zombies and skeletons catch fire in direct sunlight. Trees and roofs provide shade. Water and rain put out the flames.

Web Audio synthesizes footsteps, mining, combat, eating, pickups, splashes, rain and thunder after your first interaction. Rain softens under cover and underwater. Sound pauses when you leave gameplay or the window loses focus. No audio downloads are needed.

## Run

GitHub Pages serves the repository root directly. Keep `.nojekyll`, `index.html` and the `js/`, `css/`, `assets/` and `vendor/` directories together. All game files use relative URLs, including the worker, its imports and SQLite WASM. No build step or custom domain is required.

Serve the folder with `python -m http.server 8000` and visit `http://localhost:8000/` in a desktop browser with WebGL. Add `?seed=your-world` to the URL to generate different terrain.

The menu shows the storage engine. **SQLite** uses bundled sql.js 1.17.0 and IndexedDB to autosave edits, fluid levels, position, view, health, hotbar, play time and animals per seed. Existing local saves migrate on first load. Opening `index.html` directly can restrict WebAssembly or IndexedDB; **Local** uses localStorage and **Off** means progress lasts only for this session. Storage is specific to the browser and origin.

Inventory, hunger, dropped items, weather and the 10-minute day/night cycle also persist per seed. If another tab saves or resets your world, reload before continuing to play.

Use **World Manager** from the title or pause menu to load or delete saved worlds. **Export save** downloads the current world, including unsaved progress. **Import save** opens a JSON backup (version 1 or 2) and switches to that world. Replacing a save with the same seed requires confirmation.

Over HTTP, a Web Worker generates terrain and builds meshes with per-vertex ambient occlusion. Direct file access and browsers without workers use the synchronous renderer.

The HUD and menu flag fallback modes. **Sync mesh** means the main thread is building meshes. **Local save** means SQLite was unavailable and progress goes to localStorage. For an **Unsaved session**, export your world before closing the page. Hover over the warning in the pause menu for details.

The bundled pixel art uses Minecraft 1.20 texture filenames. Official Minecraft textures are not bundled. To use your own pack, set `window.VoxelCraft.textureCdnBase` to its base URL (including the trailing slash) before `js/textures.js` loads. Each remote request falls back to `assets/textures/` on error or after four seconds. Procedural icons remain visible if both sources fail.

Run the full suite, including the bundled SQLite engine:

```sh
node --test tests/regressions.cjs tests/items-crafting.test.cjs tests/combat-hunger.test.cjs tests/drops-weather.test.cjs tests/textures.test.cjs tests/player-interactions.test.cjs tests/worker-ui.test.cjs tests/audio-modular.test.cjs tests/caves-biomes-torches.test.cjs tests/chests-beds-buckets.test.cjs tests/creepers-ranged.test.cjs tests/sneak-creative-qol.test.cjs
```

## Controls

Each world starts in Survival and remembers its mode. In Creative, press **E** to search the catalog, click an item for a full stack, or Shift-click to send it straight to inventory. Use **Trash / Clear cursor** to discard a carried stack. Blocks break instantly, building supplies and bow shots are unlimited, and hostile mobs ignore you.

| Input | Action |
| --- | --- |
| Mouse | Look |
| F5 / V | Cycle first person, third person from behind, and third person from the front. Aim and interaction reach stay tied to the player. |
| W / A / S / D | Move |
| Space | Jump or swim up |
| Shift | Sneak slowly and stop at ledges; descend while flying |
| Ctrl or double-tap W | Sprint (keep W held after the second tap) |
| G or F4 | Switch between Survival and Creative, also available in the menu |
| Double-tap Space | Toggle Creative flight. Hold Space to rise, Shift to descend, or touch down to land. |
| F3 | Toggle debug HUD with coordinates, chunk, biome, mode, facing, FPS and entity count |
| Middle click | Pick block: select it on the hotbar, swap it in from the backpack, or create a stack in Creative |
| Shift-click | Transfer stacks between hotbar and backpack or an open chest; equip armor when its slot is free |
| Left click | Hold to mine a block, or click to attack a nearby creature |
| Right click | Use a crafting table or furnace, eat held food, or place a block |
| 1–9 or mouse wheel | Select a hotbar slot |
| E | Open or close inventory and crafting. Click to lift a stack, merge or swap. Drag a stack to move it or add one ingredient to a grid cell. Click the output to collect it. |
| Right-click in inventory | Pick up half a stack, or place one carried item. Hold and drag to place one per slot or grid cell. Closing returns unused items to inventory and drops overflow nearby. |
| Q | Drop one item from the selected stack |
| T | Cycle through clear skies, rain and thunderstorms |
| N | Jump to sunset, midnight, dawn or noon |
| M | Mute or unmute game audio |
| H | Collapse or expand the controls hint |
| Esc | Close the inventory or pause and release the mouse |

## Source

| File | Role |
| --- | --- |
| `js/math.js` | Grid coordinates, camera matrices, frustum |
| `js/world.js` | Block definitions, seeded terrain, chunk streaming data, session edits |
| `js/renderer.js` | Procedural pixel textures, chunk meshes, WebGL rendering |
| `js/textures.js` | Texture pack loading and local fallback |
| `js/items.js`, `js/crafting.js` | Inventory, equipment, recipes and smelting |
| `js/combat.js`, `js/hunger.js`, `js/drops.js`, `js/weather.js` | Survival systems and weather |
| `js/audio.js` | Procedural Web Audio effects and rain ambience |
| `js/chunk-streamer.js` | Nearby chunk scheduling, urgent edits and synchronous fallback |
| `js/worker-client.js`, `js/chunk-worker.js` | Chunk generation, edit synchronization and background meshing |
| `js/physics.js` | Fixed-step movement, collisions, voxel raycasting |
| `js/entities.js` | Animal behavior, movement and interaction |
| `js/storage.js` | SQLite, IndexedDB, legacy localStorage, snapshot validation and game state |
| `js/hud.js` | Vitals, hotbar, inventory, recipe book, menus and status indicators |
| `js/input.js` | Pointer Lock, controls, hand animation and interactions |
| `js/main.js` | Startup, world management, autosave and game loop |
| `js/types.d.ts`, `jsconfig.json` | Shared types and optional editor checks (`tsc -p jsconfig.json`); no build step |
