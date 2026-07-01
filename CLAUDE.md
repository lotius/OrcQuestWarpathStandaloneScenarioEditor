# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A standalone, offline browser-based quest/scenario editor for the tabletop game **OrcQuest Warpath**. It is a single static HTML page with vanilla JS — there is **no build step, no package manager, no test suite, and no server**. Everything runs client-side from the filesystem.

## Current status (pick-up point)

Last worked on: wiring the physical game's component data (from the Excel workbook in `notes/`) into the editor. **Everything below is uncommitted** — `CLAUDE.md`, `data/`, `notes/`, and the new `scripts/{extract_component_data.py,rename_assets.py,asset_expansion_overrides.json}` are untracked; `app.js`, `asset-manifest.js`, `generate_asset_manifest.ps1`, the HTML, CSS, and README are modified. Nothing has been verified in a live browser yet — validation so far is `node --check` + data checks only.

**Done:**
- Excel → JSON extractor (`extract_component_data.py`) producing `data/orcquest_components.json` (full catalog w/ counts) and `data/manifest_enrichment.json` (tile lookup).
- Manifest enrichment: every asset now carries `expansion` / `canonicalName` / `limit` / `limitGroup`, via `scripts/asset_expansion_overrides.json` (tiles auto by code; objects + named enemies by hand-map). Manifest gained a top-level `expansions` array.
- Renamed 60 placeholder image files to canonical names via the reversible `rename_assets.py` (log at `data/asset_rename_log.json`); deduped the entrance/patrol arrows (dropped opaque `.jpg`, kept transparent `.png`, renamed to `bluePathEntrance` etc.).
- All 41 hero images now carry `limit: 1` — each hero is one miniature, and its base + color-variant art are grouped as two faces of one token (24 `hero_*` groups). Still no canonical identity/expansion for heroes.
- New UI: dock **expansion filter** dropdown; **Enforce component limits** toggle (caps each component to its physical count; shares pools via `limitGroup`, incl. tile flip-sides `01A`/`01B`). Dock now displays `canonicalName` when present.
- Bugfix: loading a JSON / removing elements now refreshes limit greying when *component* limits are on (previously gated on tile limits only).

**Pending / next candidates:**
- **NEXT: hero renames.** The user is going to rename the hero image files in `images/heroes/` from their generic placeholder names (`orc1`, `idk`, `shaman`, `wtf02`, …) to the actual in-game hero names so they can be matched to canonical heroes. When resuming: after the files are renamed, the `heroes/*` keys in `scripts/asset_expansion_overrides.json` (currently keyed by the old generic basenames, limit-only) must be re-keyed to the new basenames, then add `canonicalName`/`expansion` per the now-identifiable names, and regenerate the manifest (PS1). The base+color-variant pairing (`limitGroup`) still holds — two faces of one token, `limit 1`.
- Ambiguous monster enemies (non-named art) are likewise still unmatched — no canonical identity.
- Hostile/patrol pickers are still `prompt()`-based (README limitation) — a visual asset picker was scoped but not built.
- PDF export still lacks the tile-/component-requirement summary — the new `limit` data now makes this feasible.
- Consider committing the work (no commits made this session).

## Running & developing

- **Run the editor:** open `orcquest_editor.html` directly in a browser. There is nothing to build or serve.
- **Requirements to load:** `orcquest_editor.html`, `styles/`, `scripts/`, `vendor/`, and a local `images/` folder holding the OrcQuest art assets. `images/` is gitignored and must be supplied locally.
- **Regenerate the asset manifest** (required whenever files in `images/` are added, removed, or renamed):
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\generate_asset_manifest.ps1
  ```
  This runs on Windows PowerShell (uses `System.Drawing` to read image dimensions) and overwrites `scripts/asset-manifest.js`. Do not hand-edit that generated file.
- **Regenerate the game component dataset** (from the reference workbook in `notes/`):
  ```bash
  python scripts/extract_component_data.py
  ```
  Parses `notes/OrcQuest_-_Full_Component_List_-_English.xlsx` (an OpenXML zip, read with the stdlib only — no pandas/openpyxl) and writes two files: `data/orcquest_components.json` (the authoritative catalog of the physical game's cards, character sheets, tokens, miniatures, map tiles, and misc components — each tagged by expansion, with physical counts) and `data/manifest_enrichment.json` (a compact lookup the manifest generator consumes). Do not hand-edit either generated file.

### Component data pipeline (Excel → manifest enrichment)

The physical game's true component list lives in the Excel workbook under `notes/`; the editor's toolbox is driven by whatever art actually exists in `images/`. These are bridged so the manifest can carry canonical metadata (expansion, canonical name, physical limits):

```
notes/*.xlsx ──python extract_component_data.py──▶ data/orcquest_components.json   (full catalog, with counts)
                                                └▶ data/manifest_enrichment.json  (tile→expansion/size + expansion order)
                                                                                   │
scripts/asset_expansion_overrides.json (hand-maintained: renames + assetId→expansion/canonicalName/limit/limitGroup)
        │                                                                          │
        ├─python rename_assets.py──▶ renames images/* to canonical basenames (reversible; logs data/asset_rename_log.json)
        │                                                                          │
images/* ──generate_asset_manifest.ps1 (reads both lookups)──▶ scripts/asset-manifest.js  (enriched)
```

- **Tiles enrich losslessly**: artwork is code-named `01A`/`01B`… exactly like the Excel tile faces, so the PS1 tags each tile's `expansion`/`limit`/`limitGroup` by face code from `manifest_enrichment.json`.
- **Objects + named enemies**: doors/walls, furniture, entrance/patrol arrows, misc, and the obviously-named human enemies are matched to their canonical component (and physical count) via `scripts/asset_expansion_overrides.json`, which also drives the file renames. Extend that file (not the generated manifest) as more art is identified.
- **Heroes + ambiguous enemy art are intentionally untouched**: their placeholder art can't be positively mapped to a specific canonical character, so they carry no canonical metadata rather than a wrong guess.
- The manifest is still **image-driven**: components with no image are simply absent (we do not manufacture art-less placeholder entries). Unlisted assets get `null` metadata.
- **Renames are reversible**: `python scripts/rename_assets.py` applies the `renames` map (extension-preserving, never clobbers, idempotent) and writes `data/asset_rename_log.json`; `--revert` undoes it, `--dry-run` previews. Re-run `generate_asset_manifest.ps1` afterward. Because `images/` is gitignored, that log is the only record of a rename batch.

## Architecture

Three source files carry the whole app; the rest is vendored libraries and generated data.

- **`orcquest_editor.html`** — the entire DOM. All interactive elements are referenced by fixed `id`s from `app.js` (e.g. `#mapElements`, `#pathGrid`, `#toolbox`, `#scenarioTitle`). Modals (Quest Information, Manual, Resize Confirm) live here pre-rendered and are toggled via a `.hidden` class. New UI = add markup here + wire it in `app.js`.
- **`scripts/app.js`** (~2400 lines) — all editor logic. Plain functions operating on **module-level mutable globals** (`gridCols`, `gridRows`, `cellSize`, `selectedElement`, `dragState`, `historyState`, `enforceTileLimits`, etc.). No framework, no modules, no classes — everything hangs off jQuery and these globals. Bootstrapping happens in a single `$(...)` ready block at the bottom that wires every event handler and calls `newScenario()` → `setupChangeTracking()` → `restoreAutosaveIfPresent()`.
- **`scripts/asset-manifest.js`** — generated; assigns `window.ORCQUEST_ASSETS = { categories, expansions, assets }`, consumed by `app.js` as `assetManifest`. Each asset carries `id` (`"category/basename"`), `src`, `type` (`tile`|`piece`), `gridCols`/`gridRows` footprint, `includeInToolbox`, and the Excel-derived `expansion` / `canonicalName` / `limit` / `limitGroup` (any may be `null`). `expansions` is the canonical expansion order for the dock's expansion filter.
- **`styles/editor.css`** — all styling; theme is driven by `<body data-theme="dark|light">`.
- **`vendor/`** — offline copies of jQuery, jQuery UI (draggable), Quill (rich text), html2canvas, and html2pdf. Loaded via `<script>` tags in the HTML; there is no bundler.

### The grid & footprint model

The board is a grid of **30px cells** (`cellSize = 30`), default `40 × 35` (`DEFAULT_GRID_COLS`/`ROWS`). Every asset has an integer cell footprint computed at manifest-generation time (`Get-GridFootprint` in the PS1):
- `maptiles`/`maptilenumbers`: `round(pixelDimension / 30)` per axis.
- everything else: `round(pixelDimension / 120)` (120 source px = one cell).

Footprints drive placement, dragging, rotation, and collision. Two collision domains are enforced separately: **tiles cannot overlap tiles**, **pieces cannot overlap pieces** (`hasTileCollision` / `hasPieceCollision`), and tiles always render beneath pieces and beneath painted paths (z-order via layered containers `#mapElements` over `#pathGrid` inside `#mapOuter`). Blocked drops snap to the nearest valid cell via `findNearestValidPlacement`. `compactMapContents` shifts all elements and paths up-and-left preserving relative layout.

### State, autosave & history

- **Scenario data model:** `collectScenarioData()` / `loadScenarioData()` are the canonical serialize/deserialize pair. The scenario object shape is `{ meta, objectives, board, text, grid, mapElements, hostiles, namedCharacter }`. This same shape is used for JSON export (`Save JSON`) and for autosave — keep the two functions in sync when adding any persisted field.
- **Autosave:** the full scenario is continuously mirrored to `localStorage` under `AUTOSAVE_STORAGE_KEY` (`"orcquest.autosave.v1"`) and restored on load. The `Enforce tile limits` toggle persists separately (`TILE_LIMITS_STORAGE_KEY`).
- **Undo/redo:** in-memory ring in `historyState`, `HISTORY_LIMIT = 30`, committed on a `COMMIT_DEBOUNCE_MS = 400` debounce via `scheduleCommit`. History is **not** written into exported JSON. `Ctrl+Z`/`Ctrl+Y` map to undo/redo except when focus is in a text-entry field (`isTextEntryTarget`), where native text undo wins.

### Notable domain rules

- **Double-sided tiles:** tiles like `01A`/`01B` are two faces of one physical tile. `getPhysicalTileKey` / `getFlipSiblingAsset` implement flipping (`flipMapElement`, `F` key) and the optional one-placement-per-physical-tile limit.
- **Placement limits (two toggles):** *Enforce tile limits* caps each physical tile to one placement (`usedTileKeysCache`, keyed by tile number). *Enforce component limits* caps every component — tiles included — to its physical count from the manifest: assets sharing a `limitGroup` draw from one pool of size `limit` (`usedComponentCountsCache`, `getUsedComponentCounts`/`isComponentAtLimit`). Groups span a door's open/closed faces, multiple copies of one enemy, and a tile's two faces (`01A`/`01B` → `tile01`, `limit 1`), so component limits enforce tile flip-sides too. Both toggles are persisted, dim exhausted assets in the dock (`.tile-used`), and block the drop; `refreshTileLimitState()` recomputes **both** caches. The dock label prefers `canonicalName` over the filename label; it also has an **expansion filter** (`toolboxState.activeExpansion`, `populateExpansionFilter`).
- **Rich text:** the intro/objective/special-rules editors are Quill instances tracked in the `editors` map and addressed by editor id; get/set via `getEditorHtml`/`setEditorHtml`.
- **Objectives:** one main objective plus a dynamic list of secondary/optional blocks cloned from the `#additionalObjectiveTemplate` `<template>`; collected by `collectAdditionalObjectives`.
- **PDF export:** `generateScenarioPdf` (async) snapshots the map with html2canvas and builds a document via html2pdf. Per the README, the tile-requirement/quantity summary is still planned and not fully implemented.

## Conventions

- Match the existing style: vanilla ES functions + jQuery, module-level globals, no new dependencies or build tooling unless explicitly requested (the offline/no-build constraint is intentional).
- When adding a persisted feature, update **all three** touch points: `collectScenarioData`, `loadScenarioData`, and (if it needs a fresh state) `newScenario`.
- Assets are never referenced by ad-hoc paths — go through the manifest (`findAssetById`, `getAssetsForCategory`).

## Version control

`images/` (copyrighted game art) is gitignored and stays local. Source, `vendor/`, and the generated `asset-manifest.js` are tracked.
