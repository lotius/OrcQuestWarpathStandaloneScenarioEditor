# OrcQuest Scenario Editor

This project is a standalone browser-based scenario editor for **OrcQuest Warpath**.

It is designed to help build custom scenarios by combining:

- scenario text and objectives
- a drag-and-drop map editor
- patrol path markup
- hostiles and named character setup
- JSON save/load
- PDF export

The editor is intended to run locally and offline. Third-party JavaScript and CSS dependencies are vendored into the project, and copyrighted game image assets are expected to live in a local `images/` folder that is ignored by Git.

## Project Structure

- [orcquest_editor.html](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/orcquest_editor.html)
  Main entry point for the editor.
- [styles/editor.css](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/styles/editor.css)
  Main styling for layout, toolbox, panels, grid, and theme.
- [scripts/app.js](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/scripts/app.js)
  Main application logic.
- [scripts/generate_asset_manifest.ps1](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/scripts/generate_asset_manifest.ps1)
  Builds the asset manifest from local image folders.
- [scripts/asset-manifest.js](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/scripts/asset-manifest.js)
  Generated file used by the editor to populate the toolbox.
- [vendor/](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/vendor)
  Local copies of third-party libraries used by the editor.
- [images/](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/images)
  Local game assets. This folder is ignored by Git.

## What The Editor Does

The editor currently supports:

- entering a scenario title
- writing introduction, main objective, secondary objective, and special rules with rich text formatting
- placing map tiles and board pieces onto a grid-aligned board
- rotating placed pieces with right-click
- deleting placed pieces
- painting colored path cells on the map
- setting up a main reserve
- setting up up to 3 patrol groups
- optionally defining a named character
- saving the scenario as JSON
- loading a scenario from JSON
- generating a PDF export

## Image Categories

The editor currently expects local assets in the following folders under `images/`:

- `doorswalls`
- `enemies`
- `entrancepatrolarrows`
- `furniture`
- `heroes`
- `maptiles`
- `maptilenumbers`
- `misc`

Images are not included as they are copyrighted material from Monolith Games.

### Category Notes

- `maptiles`
  Used in the toolbox as large board tiles.
- `maptilenumbers`
  Not shown in the toolbox. Intended for PDF/output support so players can identify which physical map tiles to pull from the box.
- `heroes`
  Includes both green and blue variants based on your current asset naming.
- all other categories
  Shown in the toolbox as placeable board pieces.

## How Asset Sizing Works

Asset sizing is generated automatically from the image files.

The manifest generator converts image dimensions into logical board footprints:

- map tiles use actual pixel size in 30px grid units
- most pieces use a normalized scale where `120x120` source pixels is treated as `1x1` board space

Examples:

- `300x300` map tile -> `10x10` cells
- `300x150` map tile -> `10x5` cells
- `120x120` token -> `1x1` cell
- `120x225` piece -> `1x2` cells
- `120x334` wall -> `1x3` cells

This logic is defined in [generate_asset_manifest.ps1](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/scripts/generate_asset_manifest.ps1).

## How To Use The Editor

1. Open [orcquest_editor.html](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/orcquest_editor.html) in your browser.
2. Enter the scenario title and text sections on the left.
3. In the center panel, drag map tiles and pieces from the toolbox onto the board.
4. Use right-click on a placed element to rotate it by 90 degrees.
5. Use the delete button on a selected element to remove it.
6. Enable `Edit paths` to paint colored path cells on the map.
7. Use the right panel to add reserve units, patrols, and an optional named character.
8. Use `Save JSON` to save your work.
9. Use `Load JSON` to reopen a previously saved scenario.
10. Use `Download PDF` to export the scenario.

## Rebuilding The Asset Manifest

Whenever image files are added, removed, or renamed, regenerate the toolbox manifest:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\generate_asset_manifest.ps1
```

This updates [asset-manifest.js](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/scripts/asset-manifest.js), which the editor reads on load.

## Save Format

The JSON save format contains:

- scenario metadata
- rich-text sections
- painted grid data
- placed map elements
- reserve and patrol setup
- named character data

Placed map elements also carry asset metadata such as category, asset id, and label so the editor can later support richer exports and reporting.

## Current Limitations

- The hostile and patrol pickers in the right panel still rely on manual prompts rather than using the local image library.
- PDF output is still basic and does not yet fully generate the map tile requirement summary described in the current design.
- Zoom and grid snapping need more refinement, especially for drag/drop precision.
- The expansion-based filtering idea has not been implemented yet.

## Recommended Workflow

When updating assets:

1. Add or rename images inside the local `images/` folders.
2. Regenerate the asset manifest.
3. Open the editor and confirm toolbox categories and footprints look correct.
4. Save a scenario JSON snapshot before making major map-editor changes.

## Version Control Notes

- Image assets are ignored in [.gitignore](/c:/Users/hader/OneDrive/Games/Board%20Games/OrcQuest%20Warpath/StandaloneEditor/.gitignore).
- Source code, vendored libraries, and generated manifest files can be tracked in Git.
- If this project is pushed to GitHub, copyrighted image assets should remain local unless you have permission to distribute them.
