# OrcQuest Scenario Editor

## Overview

This project is a standalone browser-based quest editor for **OrcQuest Warpath**. It combines a map-building board, path painting tools, quest-writing tools, hostile setup, JSON save/load, and PDF export in a single offline-friendly editor.

The editor is designed to be used locally with image assets stored in `images/` and excluded from version control.

Current features include:

- header-based quest title entry
- a full-screen `Quest Information` modal for writing quest text
- support for one main objective plus multiple secondary and optional objectives
- a grid-based map editor with drag, drop, rotate, flip, remove, and collision-aware placement
- double-sided map tiles with a flip control and optional one-per-physical-tile placement limits
- path and point-of-interest painting directly on the board
- dynamic board resizing and map compaction
- a bottom asset dock with search, category filters, asset name labels, and a `Recent` category
- reserve, patrol, and named character setup
- autosave with up to 30 steps of undo/redo that survive a page reload
- JSON save/load
- PDF export

## Using The Editor

### Before You Start

Make sure the project contains:

- `orcquest_editor.html`
- `styles/`
- `scripts/`
- `vendor/`
- a local `images/` folder containing your OrcQuest assets

Then open `orcquest_editor.html` in a browser.

### Header Controls

The header contains the main project controls:

- `Quest Title`
  Sets the quest name. This field is linked to the title field inside the `Quest Information` modal.
- `Quest Information`
  Opens the large writing modal for quest text and objective setup.
- `New`
  Clears the current quest after confirmation.
- `Load JSON`
  Reopens a previously saved quest.
- `Save JSON`
  Saves the current quest as JSON. A quest title is required before saving.
- `Generate PDF`
  Exports the current quest as a PDF.
- `User Manual`
  Opens the in-editor usage guide.
- `Light Mode` / `Dark Mode`
  Switches the editor theme.

### Writing Quest Information

Click `Quest Information` to open the writing modal.

Inside that modal you can edit:

- quest title
- main objective heading
- main objective details
- introduction
- special rules
- additional secondary objectives
- additional optional objectives

Objective tools:

- `Add Secondary Objective`
  Adds another secondary objective block.
- `Add Optional Objective`
  Adds an optional objective block.
- `Remove`
  Deletes an added secondary or optional objective block.

All text editors support basic rich text formatting through Quill.

### Building The Map

Use the center panel to assemble the board.

Map behavior:

- drag assets from the bottom dock onto the grid
- drag placed items to move them
- right-click placed items to rotate them
- use the selected item controls to remove them
- map tiles always stay underneath other pieces
- map tiles also stay underneath painted paths

Collision behavior:

- map tiles cannot overlap other map tiles
- non-tile pieces cannot overlap other non-tile pieces
- if a drop or move is blocked, the editor tries to place the item in the nearest valid grid position instead

### Using The Asset Dock

The bottom dock contains the local asset browser.

Tools in the dock:

- search box
- category filter buttons
- optional `Recent` filter once you have placed assets
- asset trays by category

Current asset categories include:

- `Map Tiles`
- `Doors & Walls`
- `Enemies`
- `Entrance & Patrol Arrows`
- `Furniture`
- `Heroes`
- `Misc`

`Map Tile Numbers` are not shown in the dock because they are intended for output support rather than direct placement.

### Path Editing

Use the map toolbar above the grid to paint patrol paths and points of interest.

Available path colors:

- blue
- yellow
- red
- green
- clear

How to paint:

1. choose a path color
2. enable `Edit paths`
3. click and drag across the grid

Use `clear` to erase painted cells.

### Zoom And Grid Tools

The map toolbar also contains zoom and grid controls.

Zoom:

- use the slider to zoom in or out
- the read-only percentage label shows the current zoom level
- the editor auto-fits the map to about `95%` of the available horizontal space on initial load, but never below `100%`

Grid:

- edit the X and Y values to set board size
- click `Resize Grid` to apply the new size
- if shrinking the board would cut off map content, the editor warns you first
- if possible, the resize prompt offers `Compact Map Then Resize`

`Compact Map` shifts all placed elements and painted paths as far up and left as possible while preserving their relative layout.

### Reserves, Patrols And Named Enemies

The right panel is laid out like the Quest Book.

- **Reserves**: the side panel shows the green reserve box read-only; click it or **Edit reserves** to open the Reserve Editor window, which has a searchable tray of enemy tokens beside a large reserve box. Drop an enemy to add it; dropping the same enemy again raises its count, or type the count. Add extra main reserves (e.g. "Outdoor Main Reserve") or secondary reserves with a spawn-zone letter. A count turns red when it exceeds the physical copies in the box (from the component data).
- **Patrols**: the side panel shows a read-only preview; click it or **Edit patrols** to open the Patrol Editor window. Each patrol has a black header bar (colour, maximum number of patrols) and three pennants: the formation at the Yellow, Orange and Red alert levels. Drag tokens from the window's tray into slots, drag between slots to move or swap, hold Ctrl while dropping to copy, drag a token off to remove it.
- **Named Enemies**: create any number of custom enemy cards. The editor shows a live preview of the card (attacks with dice and range, defense, reaction, abilities, activation die with yellow/orange/red behaviours, health and its colour, movement, loot, badass points, an optional relic card, and special rules written as `Name: description`, one per line).

### Saving And Reloading

Use **Save** to save your work as a .json file and **Open…** to reopen it later.

The saved JSON includes:

- quest title and objective metadata
- quest text sections
- additional objectives
- board size
- painted path grid
- placed map elements
- reserve and patrol data
- named character data

If the quest title is blank when saving JSON, the editor shows a centered toast warning and does not create a generic filename.

### PDF Export

`Quest Book PDF` lays the quest out as Quest Book pages in a preview window:

- briefing page: chapter running head, quest title, introduction with drop cap, reserve box, patrol bars, main / secondary / optional objectives
- map page: the map, the map-tile plates used (sized by tile), named enemy cards, the component list (every door, furniture piece and token on the map, counted), and the special rules (including each named enemy's rules)
- long quests continue onto extra pages automatically

Click `Print / Save as PDF`, then pick **Save as PDF**, paper **Letter**, margins **None**, with background graphics on. Set the running heads with the Chapter and Quest label fields in Quest Information.

### Project Structure

- `orcquest_editor.html`
  Main HTML entry point.
- `styles/editor.css`
  Layout and visual styling.
- `scripts/app.js`
  Main editor logic.
- `scripts/generate_asset_manifest.ps1`
  Generates the asset manifest from local images, enriched with expansion/limit data.
- `scripts/asset-manifest.js`
  Generated asset data consumed by the editor.
- `scripts/extract_component_data.py`
  Extracts the game component list from the Excel workbook in `notes/`.
- `scripts/asset_expansion_overrides.json`
  Hand-maintained image-to-component map (canonical names, expansions, limits, renames).
- `scripts/rename_assets.py`
  Applies the renames to `images/` reversibly, logging to `data/asset_rename_log.json`.
- `data/`
  Generated component data (`orcquest_components.json`, `manifest_enrichment.json`) and the rename log.
- `vendor/`
  Offline third-party dependencies.
- `images/`
  Local game assets, ignored by Git.

### Asset Manifest

The toolbox is generated from `scripts/asset-manifest.js`, which is created by scanning the local `images/` folders with `scripts/generate_asset_manifest.ps1`.

When assets change, regenerate the manifest with:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\generate_asset_manifest.ps1
```

Each asset is tagged with its `expansion`, canonical `limit` (physical copies in the game), and a `limitGroup` (assets that share one physical pool). These come from the game component list: `scripts/extract_component_data.py` reads the Excel workbook in `notes/` into `data/`, and the manifest generator applies that plus the hand-maintained `scripts/asset_expansion_overrides.json`. Tiles are tagged automatically by code; objects and named enemies are tagged (and their placeholder art renamed) through the overrides map. To rename placeholder art to canonical names:

```powershell
python scripts\rename_assets.py            # apply (reversible; writes data\asset_rename_log.json)
python scripts\rename_assets.py --revert   # undo
```

### Expected Asset Folders

The editor currently expects these image folders:

- `doorswalls`
- `enemies`
- `entrancepatrolarrows`
- `furniture`
- `heroes`
- `maptiles`
- `maptilenumbers`
- `misc`

### Grid Footprints

Each asset gets a logical board footprint:

- `maptiles` and `maptilenumbers` use their real image dimensions converted into 30px grid cells
- most other categories treat `120x120` source pixels as `1x1` board space

Examples:

- `300x300` map tile -> `10x10`
- `300x150` map tile -> `10x5`
- `120x120` token -> `1x1`
- `120x225` piece -> `1x2`
- `120x334` wall -> `1x3`

Those footprint values are used for placement, movement, rotation, collision, save/load, and export support.

### Offline Dependencies

The editor uses vendored local copies of:

- jQuery
- jQuery UI
- Quill
- Metal Mania and Noticia Text fonts (SIL Open Font License, `vendor/fonts`)
- html2canvas / html2pdf.js (no longer loaded; the Quest Book export prints real DOM pages instead)

### Current Limitations

- the Quest Book PDF goes through the browser's print dialog (choose Save as PDF, Letter, margins None); a one-click download is not possible from `file://` because Chrome taints canvases that contain local images
- hero art and some monster enemies are not yet matched to their canonical characters, so they carry no expansion/limit data

## Sample Quests

`samples/` holds three complete example quests built from Core Box tiles, in the style of the Quest Book. Open one with `Load JSON`:

- `01_millbrook_ablaze.json`: outdoor farmstead raid, one blue patrol, spawn zone A, named enemy Old Maggot
- `02_the_bell_of_ashford_keep.json`: castle interior, blue and yellow patrols with two bells, named enemy Harlan Vane
- `03_the_stumpwood_shrine.json`: forest crossroads with outbuildings, split outdoor/indoor reserves, named enemy Sister Ysolde

Each one prints on two pages with `Quest Book PDF`.

## Autosave And Undo

The editor continuously autosaves the current quest to browser `localStorage` and keeps up to 30 steps of history.

- `Undo` / `Redo` header buttons, or `Ctrl+Z` / `Ctrl+Y` (`Ctrl+Shift+Z` also redoes)
- when typing in a text field, `Ctrl+Z` performs normal text undo instead
- reopening the editor restores your previous session, with the remaining undo steps intact
- history is stored in the browser only; it is not written into the exported `.json` file, so shared quest files stay small

## Map Tile Sides And Limits

Map tiles are double-sided (for example `01A` and `01B` are the two faces of the same physical tile).

- hover or select a placed tile to reveal its controls, then use the flip button (or press `F`) to switch to the other side while keeping its position and rotation
- enable `Enforce tile limits` in the map toolbar to allow each physical tile to be placed only once; already-used tiles are dimmed in the picker and blocked from being placed again
- the toggle is remembered between sessions

## Component Limits And Expansion Filter

The asset dock and map toolbar expose the physical component data pulled from the game's component list:

- the `Expansion` dropdown above the asset trays filters the dock to a single expansion (`Corebox`, `Death Crypt`, etc.), or shows all
- `Enforce component limits` in the map toolbar caps each component to the number of physical copies in the game (for example six Barrels, twelve Simple Doors); a component's open/closed faces or multiple art copies share one pool. Once a pool is used up, those assets are dimmed in the dock and blocked from being placed
- component limits also cover map tiles: because `01A` and `01B` are the two faces of one physical tile, placing either side makes both unavailable (each physical tile is limited to a single placement)
- like tile limits, the toggle is remembered between sessions
- these limits come from `data/orcquest_components.json`; see the technical notes for how the component data feeds the manifest

### Version Control

- local assets are ignored in `.gitignore`
- source code, vendor files, and generated manifest files can be tracked in Git
- copyrighted images should remain local unless you have permission to distribute them
