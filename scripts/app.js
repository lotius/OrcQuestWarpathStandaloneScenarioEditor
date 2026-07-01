const DEFAULT_VISIBILITY = "private";
const editors = {};
const assetManifest = window.ORCQUEST_ASSETS || { categories: [], assets: [] };

const DEFAULT_GRID_COLS = 40;
const DEFAULT_GRID_ROWS = 35;
const PATROL_COLORS = ["Blue", "Yellow", "Red"];

// Only directional assets may be rotated. Round tokens (enemies, heroes) and
// misc pieces stay fixed.
const ROTATABLE_CATEGORIES = new Set([
  "maptiles",
  "doorswalls",
  "furniture",
  "entrancepatrolarrows"
]);

let gridCols = DEFAULT_GRID_COLS;
let gridRows = DEFAULT_GRID_ROWS;
let cellSize = 30;
let currentPathColor = "blue";
let isPainting = false;
let currentZoom = 1;
let selectedElement = null;

const dragState = {
  el: null,
  origLeft: 0,
  origTop: 0,
  grabOffsetLeft: 0,
  grabOffsetTop: 0
};

const toolboxState = {
  activeCategories: [],
  activeExpansion: "",
  searchTerm: "",
  recentAssetIds: []
};

let pendingResizeRequest = null;
let toastTimeoutId = null;
let additionalObjectiveCounter = 0;

let enforceTileLimits = false;
let usedTileKeysCache = new Set();

let enforceComponentLimits = false;
let usedComponentCountsCache = {};

const HISTORY_LIMIT = 30;
const COMMIT_DEBOUNCE_MS = 400;
const AUTOSAVE_STORAGE_KEY = "orcquest.autosave.v1";
const TILE_LIMITS_STORAGE_KEY = "orcquest.enforceTileLimits.v1";
const COMPONENT_LIMITS_STORAGE_KEY = "orcquest.enforceComponentLimits.v1";

const historyState = {
  stack: [],
  index: -1,
  suspended: true,
  commitTimer: null
};

function setZoomPercent(percent) {
  const clampedPercent = Math.max(50, Math.min(200, Math.round(percent)));
  currentZoom = clampedPercent / 100;
  $("#zoomRange").val(clampedPercent);
  $("#zoomValueLabel").text(clampedPercent + "%");
  $("#mapOuter").css("transform", "scale(" + currentZoom + ")");
}

function fitInitialZoomToWorkspace() {
  const zoomWrapper = document.getElementById("mapZoomWrapper");
  if (!zoomWrapper) {
    setZoomPercent(100);
    return;
  }

  const availableWidth = zoomWrapper.clientWidth;
  const mapWidth = gridCols * cellSize;

  if (!availableWidth || !mapWidth) {
    setZoomPercent(100);
    return;
  }

  const fittedPercent = (availableWidth * 0.95 / mapWidth) * 100;
  setZoomPercent(Math.max(100, fittedPercent));
}

function updateThemeButton() {
  const theme = document.body.getAttribute("data-theme");
  const btn = document.getElementById("themeToggle");
  btn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
}

function openManual() {
  $("#manualModal").removeClass("hidden").attr("aria-hidden", "false");
}

function closeManual() {
  $("#manualModal").addClass("hidden").attr("aria-hidden", "true");
}

function openQuestInfo() {
  $("#questInfoModal").removeClass("hidden").attr("aria-hidden", "false");
}

function closeQuestInfo() {
  $("#questInfoModal").addClass("hidden").attr("aria-hidden", "true");
}

function openResizeConfirm() {
  $("#resizeConfirmModal").removeClass("hidden").attr("aria-hidden", "false");
}

function closeResizeConfirm() {
  $("#resizeConfirmModal").addClass("hidden").attr("aria-hidden", "true");
}

function showToast(message, duration = 4000) {
  const $toast = $("#toast");
  $toast.text(message).removeClass("hidden");

  if (toastTimeoutId) {
    clearTimeout(toastTimeoutId);
  }

  toastTimeoutId = window.setTimeout(() => {
    $toast.addClass("hidden");
    toastTimeoutId = null;
  }, duration);
}

function toggleTheme() {
  const current = document.body.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  document.body.setAttribute("data-theme", next);
  updateThemeButton();
}

/* ----------------------------------------------------------------------------
 * Undo / redo history + autosave
 *
 * The board state lives in the DOM, so each history entry is a full JSON
 * snapshot produced by collectScenarioData(). Snapshots are deduped by string
 * equality, which lets us trigger commits liberally (DOM observers, input
 * events, Quill changes) without creating spurious undo steps. The whole stack
 * is mirrored to localStorage so a refresh restores both the content and the
 * remaining undo steps.
 * ------------------------------------------------------------------------- */

function snapshotScenario() {
  return JSON.stringify(collectScenarioData());
}

function updateHistoryButtons() {
  $("#btnUndo").prop("disabled", historyState.index <= 0);
  $("#btnRedo").prop("disabled", historyState.index >= historyState.stack.length - 1);
}

function persistAutosave() {
  try {
    window.localStorage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify({
      schemaVersion: 1,
      savedAt: Date.now(),
      index: historyState.index,
      stack: historyState.stack
    }));
  } catch (error) {
    // localStorage may be full or unavailable (private mode); fail quietly.
  }
}

function commitHistory() {
  if (historyState.suspended) {
    return;
  }

  const snap = snapshotScenario();
  if (historyState.stack[historyState.index] === snap) {
    return;
  }

  historyState.stack = historyState.stack.slice(0, historyState.index + 1);
  historyState.stack.push(snap);

  if (historyState.stack.length > HISTORY_LIMIT) {
    historyState.stack.shift();
  }

  historyState.index = historyState.stack.length - 1;
  persistAutosave();
  updateHistoryButtons();
}

function scheduleCommit() {
  if (historyState.suspended) {
    return;
  }

  if (historyState.commitTimer) {
    clearTimeout(historyState.commitTimer);
  }

  historyState.commitTimer = window.setTimeout(() => {
    historyState.commitTimer = null;
    commitHistory();
  }, COMMIT_DEBOUNCE_MS);
}

function flushPendingCommit() {
  if (historyState.commitTimer) {
    clearTimeout(historyState.commitTimer);
    historyState.commitTimer = null;
    commitHistory();
  }
}

function applyHistorySnapshot(snap) {
  historyState.suspended = true;
  try {
    loadScenarioData(JSON.parse(snap));
  } catch (error) {
    console.error("Failed to restore history snapshot", error);
  }

  // Clear the guard on a macrotask so all MutationObserver microtasks from the
  // rebuild have already been ignored.
  window.setTimeout(() => {
    historyState.suspended = false;
    refreshTileLimitState();
    updateHistoryButtons();
  }, 0);
}

function undoHistory() {
  flushPendingCommit();
  if (historyState.index <= 0) {
    return;
  }

  historyState.index -= 1;
  applyHistorySnapshot(historyState.stack[historyState.index]);
  persistAutosave();
  updateHistoryButtons();
  showToast("Undo", 1500);
}

function redoHistory() {
  if (historyState.index >= historyState.stack.length - 1) {
    return;
  }

  historyState.index += 1;
  applyHistorySnapshot(historyState.stack[historyState.index]);
  persistAutosave();
  updateHistoryButtons();
  showToast("Redo", 1500);
}

function seedHistory() {
  historyState.stack = [snapshotScenario()];
  historyState.index = 0;
  historyState.suspended = false;
  persistAutosave();
  updateHistoryButtons();
}

function restoreAutosaveIfPresent() {
  let saved = null;
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (raw) {
      saved = JSON.parse(raw);
    }
  } catch (error) {
    saved = null;
  }

  if (!saved || !Array.isArray(saved.stack) || !saved.stack.length) {
    seedHistory();
    return;
  }

  historyState.stack = saved.stack.slice(-HISTORY_LIMIT);
  const fallbackIndex = historyState.stack.length - 1;
  const savedIndex = Number.isInteger(saved.index) ? saved.index : fallbackIndex;
  historyState.index = Math.min(Math.max(0, savedIndex), fallbackIndex);

  applyHistorySnapshot(historyState.stack[historyState.index]);
  updateHistoryButtons();
  showToast("Restored your previous session. Use Undo to step back.", 6000);
}

function isTextEntryTarget(target) {
  return !!$(target).closest('input, textarea, select, [contenteditable="true"], .ql-editor').length;
}

function setupChangeTracking() {
  const mapObserverConfig = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "style", "class", "src", "alt",
      "data-rotation", "data-grid-cols", "data-grid-rows",
      "data-asset-id", "data-label"
    ]
  };

  const structureObserverConfig = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"]
  };

  const observer = new MutationObserver(() => scheduleCommit());

  ["mapElements", "pathGrid"].forEach((id) => {
    const node = document.getElementById(id);
    if (node) {
      observer.observe(node, mapObserverConfig);
    }
  });

  ["mainReserve", "patrolsContainer", "additionalObjectivesContainer"].forEach((id) => {
    const node = document.getElementById(id);
    if (node) {
      observer.observe(node, structureObserverConfig);
    }
  });

  // MutationObserver does not see typed input/select values, so track those too.
  $(document).on(
    "input change",
    "#scenarioTitle, #scenarioTitleModal, #mainObjectiveTitle, #rightPanel input, #rightPanel select, #additionalObjectivesContainer input",
    scheduleCommit
  );
}

/* ----------------------------------------------------------------------------
 * Physical map-tile identity, flipping, and placement limits
 *
 * Map tiles are double-sided: 01A and 01B are the same physical tile, so are
 * any rotated graphic variants (e.g. 12B_90). The physical identity is the
 * leading number. When "Enforce tile limits" is on, each number can be on the
 * board only once, and already-used tiles are dimmed in the picker.
 * ------------------------------------------------------------------------- */

function getPhysicalTileKey(assetId) {
  const match = /^maptiles\/(\d+)[A-Z]/i.exec(assetId || "");
  return match ? match[1] : null;
}

function getFlipSiblingAsset(assetId) {
  const match = /^maptiles\/(\d+)([A-Za-z])(.*)$/.exec(assetId || "");
  if (!match) {
    return null;
  }

  const number = match[1];
  const side = match[2].toUpperCase();
  const suffix = match[3] || "";
  const otherSide = side === "A" ? "B" : "A";

  const candidates = [
    "maptiles/" + number + otherSide + suffix,
    "maptiles/" + number + otherSide
  ];

  for (const candidateId of candidates) {
    const asset = findAssetById(candidateId);
    if (asset) {
      return asset;
    }
  }

  return null;
}

function getUsedPhysicalTileKeys(excludeEl) {
  const used = new Set();

  $("#mapElements .map-element").each(function () {
    if (excludeEl && this === excludeEl) {
      return;
    }

    const key = getPhysicalTileKey($(this).attr("data-asset-id"));
    if (key) {
      used.add(key);
    }
  });

  return used;
}

/* Component (piece) placement limits -------------------------------------------
 * Non-tile assets carry a `limit` (physical copies in the game) and a
 * `limitGroup` (assets that share one physical pool, e.g. a door's open/closed
 * faces or multiple copies of one enemy) from the Excel-derived manifest. When
 * "Enforce component limits" is on, once a group's placed count hits its limit
 * the remaining copies are dimmed in the dock and blocked from being dropped.
 * ---------------------------------------------------------------------------- */

function getAssetLimitGroup(assetId) {
  const asset = findAssetById(assetId);
  if (!asset || asset.limit == null || !asset.limitGroup) {
    return null;
  }
  return { group: asset.limitGroup, limit: asset.limit };
}

function getUsedComponentCounts(excludeEl) {
  const counts = {};
  $("#mapElements .map-element").each(function () {
    if (excludeEl && this === excludeEl) {
      return;
    }
    const info = getAssetLimitGroup($(this).attr("data-asset-id"));
    if (info) {
      counts[info.group] = (counts[info.group] || 0) + 1;
    }
  });
  return counts;
}

function isComponentAtLimit(assetId, counts) {
  const info = getAssetLimitGroup(assetId);
  if (!info) {
    return false;
  }
  const used = (counts || usedComponentCountsCache)[info.group] || 0;
  return used >= info.limit;
}

// Recompute both limit caches and re-render the dock. Named for tiles
// historically; it now refreshes component limits too.
function refreshTileLimitState() {
  usedTileKeysCache = enforceTileLimits ? getUsedPhysicalTileKeys() : new Set();
  usedComponentCountsCache = enforceComponentLimits ? getUsedComponentCounts() : {};
  refreshToolbox();
}

function flipMapElement($el) {
  if ($el.attr("data-type") !== "tile") {
    return;
  }

  const sibling = getFlipSiblingAsset($el.attr("data-asset-id"));
  if (!sibling) {
    showToast("No flip side is available for this tile.", 2500);
    return;
  }

  const $img = $el.find("img").first();
  $img.attr("src", sibling.src);
  $img.attr("alt", sibling.label);
  $img.attr("title", sibling.label);

  $el.attr("data-asset-id", sibling.id);
  $el.attr("data-label", sibling.label);
  $el.attr("data-category", sibling.category);

  // Same physical tile, so footprint and rotation are preserved as-is.
  updateElementImageTransform($el);
}

function initEditor(id) {
  const toolbarOptions = [
    ["bold", "italic", "underline"],
    [{ list: "ordered" }, { list: "bullet" }],
    ["link"],
    ["clean"]
  ];

  editors[id] = new Quill("#" + id, {
    theme: "snow",
    modules: { toolbar: toolbarOptions }
  });

  editors[id].on("text-change", function (delta, oldDelta, source) {
    if (source === "user") {
      scheduleCommit();
    }
  });
}

function getEditorHtml(id) {
  return editors[id] ? editors[id].root.innerHTML : "";
}

function setEditorHtml(id, html) {
  if (editors[id]) {
    editors[id].root.innerHTML = html || "";
  }
}

function setScenarioTitle(title) {
  $("#scenarioTitle, #scenarioTitleModal").val(title || "");
}

function getAdditionalObjectiveEditorId(index) {
  return "additionalObjectiveEditor_" + index;
}

function createAdditionalObjectiveBlock(data = {}) {
  additionalObjectiveCounter += 1;
  const editorId = getAdditionalObjectiveEditorId(additionalObjectiveCounter);
  const $template = $($("#additionalObjectiveTemplate").html().trim());
  const kind = data.kind === "optional" ? "optional" : "secondary";
  const kindLabel = kind === "optional" ? "Optional Objective" : "Secondary Objective";

  $template.attr("data-kind", kind);
  $template.attr("data-editor-id", editorId);
  $template.find(".additional-objective-label").text(kindLabel);
  $template.find(".additional-objective-title").val(data.title || "");
  $template.find(".additional-objective-editor").attr("id", editorId);
  $template.find(".additional-objective-details-label").text(kindLabel + " Details");

  $template.find(".remove-additional-objective").on("click", function () {
    delete editors[editorId];
    $template.remove();
    syncLegacySecondaryObjectiveFields();
  });

  $("#additionalObjectivesContainer").append($template);
  initEditor(editorId);
  setEditorHtml(editorId, data.content || "");
  syncLegacySecondaryObjectiveFields();
}

function collectAdditionalObjectives() {
  const objectives = [];

  $("#additionalObjectivesContainer .additional-objective-block").each(function () {
    const $block = $(this);
    const editorId = $block.attr("data-editor-id");
    objectives.push({
      kind: $block.attr("data-kind") || "secondary",
      title: $block.find(".additional-objective-title").val() || "",
      content: getEditorHtml(editorId)
    });
  });

  return objectives;
}

function loadAdditionalObjectives(list, legacyScenario = null) {
  $("#additionalObjectivesContainer").empty();

  Object.keys(editors).forEach((editorId) => {
    if (editorId.startsWith("additionalObjectiveEditor_")) {
      delete editors[editorId];
    }
  });

  additionalObjectiveCounter = 0;

  if (Array.isArray(list) && list.length) {
    list.forEach((item) => createAdditionalObjectiveBlock(item));
    return;
  }

  const legacyTitle = legacyScenario?.meta?.secondaryObjectiveTitle || "";
  const legacyContent = legacyScenario?.text?.secondaryObjective || "";
  if (legacyTitle || legacyContent) {
    createAdditionalObjectiveBlock({
      kind: "secondary",
      title: legacyTitle,
      content: legacyContent
    });
  }
}

function syncLegacySecondaryObjectiveFields() {
  const firstSecondary = collectAdditionalObjectives().find((objective) => objective.kind === "secondary") || null;
  $("#secondaryObjectiveTitle").val(firstSecondary?.title || "");
}

function getToolboxCategories() {
  return assetManifest.categories
    .filter((category) => category.includeInToolbox)
    .sort((a, b) => a.order - b.order);
}

function findAssetById(assetId) {
  return assetManifest.assets.find((asset) => asset.id === assetId) || null;
}

function getAssetsForCategory(categoryKey) {
  return assetManifest.assets
    .filter((asset) => asset.category === categoryKey && asset.includeInToolbox)
    .sort((a, b) => {
      if (categoryKey === "maptiles") {
        return a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: "base" });
      }

      return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
    });
}

function resetToolboxFilters() {
  toolboxState.activeCategories = [];
  toolboxState.activeExpansion = "";
  toolboxState.searchTerm = "";
}

function populateExpansionFilter() {
  const $select = $("#toolboxExpansionFilter");
  if (!$select.length) {
    return;
  }

  const expansions = Array.isArray(assetManifest.expansions) ? assetManifest.expansions : [];
  // Only offer expansions that actually have at least one toolbox asset tagged.
  const present = expansions.filter((exp) =>
    assetManifest.assets.some((asset) => asset.includeInToolbox && asset.expansion === exp)
  );

  $select.empty();
  $select.append('<option value="">All expansions</option>');
  present.forEach((exp) => {
    $select.append($('<option></option>').attr("value", exp).text(exp));
  });
  $select.val(toolboxState.activeExpansion);
}

function isAllCategoriesSelected() {
  return toolboxState.activeCategories.length === 0;
}

function hasRecentAssets() {
  return toolboxState.recentAssetIds.some((assetId) => {
    const asset = findAssetById(assetId);
    return asset && asset.includeInToolbox;
  });
}

function isRecentCategorySelected() {
  return toolboxState.activeCategories.includes("recent");
}

function assetMatchesSearchTerm(asset) {
  if (!toolboxState.searchTerm) {
    return true;
  }

  const needle = toolboxState.searchTerm.toLowerCase();
  return (
    asset.label.toLowerCase().includes(needle) ||
    asset.filename.toLowerCase().includes(needle) ||
    asset.categoryLabel.toLowerCase().includes(needle)
  );
}

function assetMatchesToolboxFilters(asset) {
  if (!isAllCategoriesSelected() && !toolboxState.activeCategories.includes(asset.category)) {
    return false;
  }

  if (toolboxState.activeExpansion && asset.expansion !== toolboxState.activeExpansion) {
    return false;
  }

  return assetMatchesSearchTerm(asset);
}

function createToolElement(asset) {
  const $tool = $('<div class="tool-element"></div>');
  if (asset.type === "tile") {
    $tool.addClass("tile-tool");
  }

  // Prefer the canonical component name (e.g. "Simple Door (Closed)") over the
  // filename-derived label for anything the manifest could match.
  const displayName = asset.canonicalName || asset.label;

  $tool.attr("title", displayName + " (" + asset.gridCols + "x" + asset.gridRows + ")");
  $tool.attr("data-type", asset.type);
  $tool.attr("data-width", asset.width);
  $tool.attr("data-height", asset.height);
  $tool.attr("data-grid-cols", asset.gridCols);
  $tool.attr("data-grid-rows", asset.gridRows);
  $tool.attr("data-asset-id", asset.id);
  $tool.attr("data-category", asset.category);
  $tool.attr("data-label", displayName);

  const $thumb = $('<div class="tool-thumb"></div>');
  const $img = $("<img>");
  $img.attr("src", asset.src);
  $img.attr("alt", displayName);
  $thumb.append($img);
  $tool.append($thumb);

  const $label = $('<div class="tool-label"></div>').text(displayName);
  $tool.append($label);

  if (enforceTileLimits && asset.type === "tile") {
    const key = getPhysicalTileKey(asset.id);
    if (key && usedTileKeysCache.has(key)) {
      $tool.addClass("tile-used");
      $tool.attr("title", displayName + " - already placed (tile limit on)");
    }
  }

  // Component limits also cover tiles: a tile face shares its physical-tile
  // limitGroup with its flip side, so placing 01A marks 01B unavailable too.
  if (enforceComponentLimits && isComponentAtLimit(asset.id, usedComponentCountsCache)) {
    $tool.addClass("tile-used");
    const msg = asset.type === "tile"
      ? displayName + " - this tile or its flip side is already placed"
      : displayName + " - limit reached (" + asset.limit + ")";
    $tool.attr("title", msg);
  }

  return $tool;
}

function renderToolboxFilters() {
  const $filterBar = $("#toolboxFilterBar");
  $filterBar.empty();

  const filters = [{ key: "all", label: "All" }];

  if (hasRecentAssets()) {
    filters.push({ key: "recent", label: "Recent" });
  }

  filters.push(
    ...getToolboxCategories().map((category) => ({ key: category.key, label: category.label }))
  );

  filters.forEach((filter) => {
    const $button = $('<button type="button" class="toolbox-filter-btn"></button>');
    $button.attr("data-filter", filter.key);
    $button.text(filter.label);
    if (
      (filter.key === "all" && isAllCategoriesSelected()) ||
      (filter.key !== "all" && toolboxState.activeCategories.includes(filter.key))
    ) {
      $button.addClass("active");
    }
    $filterBar.append($button);
  });
}

function renderRecentSection($toolbox) {
  if (!isRecentCategorySelected()) {
    return 0;
  }

  const recentAssets = toolboxState.recentAssetIds
    .map((assetId) => findAssetById(assetId))
    .filter((asset) => asset && asset.includeInToolbox && assetMatchesSearchTerm(asset))
    .slice(0, 12);

  if (!recentAssets.length) {
    return 0;
  }

  const $section = $('<section class="toolbox-section"></section>');
  const $header = $('<div class="toolbox-section-header"></div>');
  const $title = $('<div class="toolbox-section-title"></div>').text("Recent");
  const $count = $('<div class="toolbox-section-count"></div>').text(recentAssets.length + " assets");
  const $grid = $('<div class="toolbox-grid"></div>');

  recentAssets.forEach((asset) => {
    $grid.append(createToolElement(asset));
  });

  $header.append($title, $count);
  $section.append($header, $grid);
  $toolbox.append($section);
  return 1;
}

function renderToolboxSections() {
  const $toolbox = $("#toolbox");
  $toolbox.empty();
  let renderedSections = renderRecentSection($toolbox);

  getToolboxCategories().forEach((category) => {
    const assets = getAssetsForCategory(category.key).filter(assetMatchesToolboxFilters);
    if (!assets.length) {
      return;
    }

    const $section = $('<section class="toolbox-section"></section>');
    const $header = $('<div class="toolbox-section-header"></div>');
    const $title = $('<div class="toolbox-section-title"></div>').text(category.label);
    const $count = $('<div class="toolbox-section-count"></div>').text(assets.length + " assets");
    const $grid = $('<div class="toolbox-grid"></div>');

    assets.forEach((asset) => {
      $grid.append(createToolElement(asset));
    });

    $header.append($title, $count);
    $section.append($header, $grid);
    $toolbox.append($section);
    renderedSections += 1;
  });

  if (!renderedSections) {
    $toolbox.append(
      $('<div class="toolbox-empty"></div>').text("No assets match the current search and filter.")
    );
  }
}

function renderToolbox() {
  usedTileKeysCache = enforceTileLimits ? getUsedPhysicalTileKeys() : new Set();
  usedComponentCountsCache = enforceComponentLimits ? getUsedComponentCounts() : {};
  renderToolboxFilters();
  renderToolboxSections();
}

function addRecentAsset(assetId) {
  if (!assetId) {
    return;
  }

  toolboxState.recentAssetIds = [
    assetId,
    ...toolboxState.recentAssetIds.filter((existingId) => existingId !== assetId)
  ].slice(0, 12);
}

function refreshToolbox() {
  renderToolbox();
  initToolboxDraggable();
}

function initToolboxDraggable() {
  $(".tool-element:not(.tile-used)").draggable({
    helper: "clone",
    appendTo: "body",
    zIndex: 10000
  });
}

function updateGridSizeInputs() {
  $("#gridColsInput").val(gridCols);
  $("#gridRowsInput").val(gridRows);
  updateResizeGridButtonState();
}

function normalizeGridDimension(value, fallback) {
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed < 1) {
    return fallback;
  }

  return parsed;
}

function getRequestedGridSize() {
  return {
    cols: normalizeGridDimension($("#gridColsInput").val(), gridCols),
    rows: normalizeGridDimension($("#gridRowsInput").val(), gridRows)
  };
}

function updateResizeGridButtonState() {
  const requested = getRequestedGridSize();
  $("#btnApplyGridSize").toggleClass("pending", requested.cols !== gridCols || requested.rows !== gridRows);
}

function applyCellSize() {
  $("#mapOuter").css({
    width: gridCols * cellSize + "px",
    height: gridRows * cellSize + "px"
  });

  $("#pathGrid").css({
    gridTemplateColumns: "repeat(" + gridCols + "," + cellSize + "px)",
    gridTemplateRows: "repeat(" + gridRows + "," + cellSize + "px)"
  });
}

function getEventClientPoint(event, fallback = null) {
  const sourceEvent = event?.originalEvent || event;
  const clientX = sourceEvent?.clientX;
  const clientY = sourceEvent?.clientY;

  if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
    return { x: clientX, y: clientY };
  }

  if (fallback) {
    return fallback;
  }

  return null;
}

function getMapPointFromClient(clientX, clientY) {
  const mapOuter = document.getElementById("mapOuter");
  if (!mapOuter) {
    return { left: 0, top: 0 };
  }

  const rect = mapOuter.getBoundingClientRect();
  return {
    left: (clientX - rect.left) / currentZoom,
    top: (clientY - rect.top) / currentZoom
  };
}

function getMapPointFromEvent(event, fallback = null) {
  const clientPoint = getEventClientPoint(event, fallback);
  if (!clientPoint) {
    return { left: 0, top: 0 };
  }

  return getMapPointFromClient(clientPoint.x, clientPoint.y);
}

function getMapElementPosition($el) {
  const element = $el?.[0];
  if (!element) {
    return { left: 0, top: 0 };
  }

  const inlineLeft = parseFloat(element.style.left);
  const inlineTop = parseFloat(element.style.top);

  return {
    left: Number.isFinite(inlineLeft) ? inlineLeft : 0,
    top: Number.isFinite(inlineTop) ? inlineTop : 0
  };
}

function buildGrid() {
  const grid = $("#pathGrid");
  grid.empty();
  applyCellSize();

  for (let row = 0; row < gridRows; row += 1) {
    for (let col = 0; col < gridCols; col += 1) {
      const cell = $('<div class="pathCell"></div>');
      cell.attr("data-row", row);
      cell.attr("data-col", col);
      grid.append(cell);
    }
  }
}

function setCellColor($cell, color) {
  $cell.removeClass("path-blue path-yellow path-green path-red");
  if (color !== "clear") {
    $cell.addClass("path-" + color);
  }
}

function getGridState() {
  const result = [];

  for (let row = 0; row < gridRows; row += 1) {
    const gridRow = [];

    for (let col = 0; col < gridCols; col += 1) {
      const cell = $('.pathCell[data-row="' + row + '"][data-col="' + col + '"]');
      if (cell.hasClass("path-blue")) gridRow.push("blue");
      else if (cell.hasClass("path-yellow")) gridRow.push("yellow");
      else if (cell.hasClass("path-green")) gridRow.push("green");
      else if (cell.hasClass("path-red")) gridRow.push("red");
      else gridRow.push(null);
    }

    result.push(gridRow);
  }

  return result;
}

function loadGridState(gridState) {
  for (let row = 0; row < gridRows; row += 1) {
    for (let col = 0; col < gridCols; col += 1) {
      const cell = $('.pathCell[data-row="' + row + '"][data-col="' + col + '"]');
      setCellColor(cell, "clear");

      if (!gridState || !gridState[row]) {
        continue;
      }

      const color = gridState[row][col];
      if (color) {
        setCellColor(cell, color);
      }
    }
  }
}

function setPathEditMode(on) {
  $("#pathGrid").css("pointer-events", on ? "auto" : "none");
}

function buildTrimmedGridState(sourceGridState, nextCols, nextRows, colOffset = 0, rowOffset = 0) {
  const result = [];

  for (let row = 0; row < nextRows; row += 1) {
    const sourceRow = row + rowOffset;
    const nextRow = [];

    for (let col = 0; col < nextCols; col += 1) {
      const sourceCol = col + colOffset;
      nextRow.push(sourceGridState?.[sourceRow]?.[sourceCol] || null);
    }

    result.push(nextRow);
  }

  return result;
}

function removeOutOfBoundsElements(nextCols, nextRows) {
  let removedSelection = false;

  $(".map-element").each(function () {
    const $el = $(this);
    const pos = getMapElementPosition($el);
    const { cols, rows } = getElementGridSize($el);
    const startCol = Math.round(pos.left / cellSize);
    const startRow = Math.round(pos.top / cellSize);

    if (startCol + cols > nextCols || startRow + rows > nextRows) {
      if (selectedElement && selectedElement[0] === $el[0]) {
        removedSelection = true;
      }
      $el.remove();
    }
  });

  if (removedSelection) {
    clearSelection();
  }
}

function resizeGrid(nextCols, nextRows) {
  const targetCols = normalizeGridDimension(nextCols, gridCols);
  const targetRows = normalizeGridDimension(nextRows, gridRows);
  const currentGridState = getGridState();

  gridCols = targetCols;
  gridRows = targetRows;
  updateGridSizeInputs();
  buildGrid();
  loadGridState(buildTrimmedGridState(currentGridState, gridCols, gridRows));
  removeOutOfBoundsElements(gridCols, gridRows);
}

function compactMapContents() {
  const currentGridState = getGridState();
  let minCol = Number.POSITIVE_INFINITY;
  let minRow = Number.POSITIVE_INFINITY;

  $(".map-element").each(function () {
    const pos = getMapElementPosition($(this));
    minCol = Math.min(minCol, Math.round(pos.left / cellSize));
    minRow = Math.min(minRow, Math.round(pos.top / cellSize));
  });

  for (let row = 0; row < gridRows; row += 1) {
    for (let col = 0; col < gridCols; col += 1) {
      if (currentGridState[row]?.[col]) {
        minCol = Math.min(minCol, col);
        minRow = Math.min(minRow, row);
      }
    }
  }

  if (!Number.isFinite(minCol) || !Number.isFinite(minRow) || (minCol === 0 && minRow === 0)) {
    return;
  }

  $(".map-element").each(function () {
    const $el = $(this);
    const pos = getMapElementPosition($el);
    $el.css({
      left: Math.max(0, pos.left - (minCol * cellSize)) + "px",
      top: Math.max(0, pos.top - (minRow * cellSize)) + "px"
    });
  });

  loadGridState(buildTrimmedGridState(currentGridState, gridCols, gridRows, minCol, minRow));
}

function getMapOccupancyBounds() {
  const currentGridState = getGridState();
  let minCol = Number.POSITIVE_INFINITY;
  let minRow = Number.POSITIVE_INFINITY;
  let maxColExclusive = 0;
  let maxRowExclusive = 0;
  let hasAny = false;

  $(".map-element").each(function () {
    const $el = $(this);
    const pos = getMapElementPosition($el);
    const { cols, rows } = getElementGridSize($el);
    const startCol = Math.round(pos.left / cellSize);
    const startRow = Math.round(pos.top / cellSize);
    minCol = Math.min(minCol, startCol);
    minRow = Math.min(minRow, startRow);
    maxColExclusive = Math.max(maxColExclusive, startCol + cols);
    maxRowExclusive = Math.max(maxRowExclusive, startRow + rows);
    hasAny = true;
  });

  for (let row = 0; row < gridRows; row += 1) {
    for (let col = 0; col < gridCols; col += 1) {
      if (!currentGridState[row]?.[col]) {
        continue;
      }

      minCol = Math.min(minCol, col);
      minRow = Math.min(minRow, row);
      maxColExclusive = Math.max(maxColExclusive, col + 1);
      maxRowExclusive = Math.max(maxRowExclusive, row + 1);
      hasAny = true;
    }
  }

  if (!hasAny) {
    return null;
  }

  return {
    minCol,
    minRow,
    maxColExclusive,
    maxRowExclusive
  };
}

function analyzeGridResizeImpact(nextCols, nextRows) {
  const bounds = getMapOccupancyBounds();
  if (!bounds) {
    return {
      hasContent: false,
      wouldDeleteNow: false,
      compactPossible: false,
      compactAvoidsDeletion: false,
      wouldDeleteAfterCompact: false
    };
  }

  const wouldDeleteNow =
    bounds.maxColExclusive > nextCols ||
    bounds.maxRowExclusive > nextRows;

  const compactPossible = bounds.minCol > 0 || bounds.minRow > 0;
  const compactedMaxColExclusive = bounds.maxColExclusive - bounds.minCol;
  const compactedMaxRowExclusive = bounds.maxRowExclusive - bounds.minRow;
  const wouldDeleteAfterCompact =
    compactedMaxColExclusive > nextCols ||
    compactedMaxRowExclusive > nextRows;

  return {
    hasContent: true,
    wouldDeleteNow,
    compactPossible,
    compactAvoidsDeletion: compactPossible && wouldDeleteNow && !wouldDeleteAfterCompact,
    wouldDeleteAfterCompact
  };
}

function promptForGridResize(nextCols, nextRows) {
  const targetCols = normalizeGridDimension(nextCols, gridCols);
  const targetRows = normalizeGridDimension(nextRows, gridRows);

  if (targetCols === gridCols && targetRows === gridRows) {
    updateResizeGridButtonState();
    return;
  }

  const impact = analyzeGridResizeImpact(targetCols, targetRows);
  if (!impact.wouldDeleteNow) {
    resizeGrid(targetCols, targetRows);
    return;
  }

  pendingResizeRequest = {
    cols: targetCols,
    rows: targetRows
  };

  let message = "Resizing the grid to " + targetCols + " x " + targetRows + " will cut off existing map content.";
  if (impact.compactAvoidsDeletion) {
    message += " Compact Map can move everything toward 0,0 and avoid deleting any current paths or map elements.";
  } else if (impact.compactPossible) {
    message += " Compact Map can shift the layout toward 0,0, but some map content will still be deleted if you continue.";
  } else {
    message += " Continuing will delete any paths and map elements outside the new grid bounds.";
  }

  $("#resizeConfirmMessage").text(message);
  $("#btnResizeCompactFirst").toggleClass("hidden", !impact.compactAvoidsDeletion);
  openResizeConfirm();
}

function cancelGridResizePrompt() {
  pendingResizeRequest = null;
  updateGridSizeInputs();
  closeResizeConfirm();
}

function selectElement($el) {
  if (selectedElement && selectedElement[0] !== $el[0]) {
    selectedElement.removeClass("selected");
  }

  selectedElement = $el;
  $el.addClass("selected");
}

function clearSelection() {
  if (!selectedElement) {
    return;
  }

  selectedElement.removeClass("selected");
  selectedElement = null;
}

function getElementGridSize($el) {
  const explicitCols = parseInt($el.attr("data-grid-cols") || "0", 10);
  const explicitRows = parseInt($el.attr("data-grid-rows") || "0", 10);

  if (explicitCols > 0 && explicitRows > 0) {
    return {
      cols: explicitCols,
      rows: explicitRows
    };
  }

  const elWidth = $el.outerWidth();
  const elHeight = $el.outerHeight();

  return {
    cols: Math.max(1, Math.round(elWidth / cellSize)),
    rows: Math.max(1, Math.round(elHeight / cellSize))
  };
}

function getElementCellsAt($el, left, top) {
  const type = $el.attr("data-type");
  const { cols, rows } = getElementGridSize($el);
  const startCol = Math.round(left / cellSize);
  const startRow = Math.round(top / cellSize);
  const cells = [];

  for (let row = startRow; row < startRow + rows; row += 1) {
    for (let col = startCol; col < startCol + cols; col += 1) {
      cells.push({ row, col });
    }
  }

  return { type, cells };
}

function getElementBoundsAt($el, left, top) {
  const { cols, rows } = getElementGridSize($el);
  const startCol = Math.round(left / cellSize);
  const startRow = Math.round(top / cellSize);

  return {
    type: $el.attr("data-type"),
    startCol,
    startRow,
    endCol: startCol + cols,
    endRow: startRow + rows
  };
}

function boundsOverlap(a, b) {
  return (
    a.startCol < b.endCol &&
    a.endCol > b.startCol &&
    a.startRow < b.endRow &&
    a.endRow > b.startRow
  );
}

function hasPlacementCollision($el, left, top) {
  return hasTileCollision($el, left, top) || hasPieceCollision($el, left, top);
}

function findNearestValidPlacement($el, targetCol, targetRow) {
  const { cols, rows } = getElementGridSize($el);
  const maxCol = gridCols - cols;
  const maxRow = gridRows - rows;

  const clampedTargetCol = Math.max(0, Math.min(targetCol, maxCol));
  const clampedTargetRow = Math.max(0, Math.min(targetRow, maxRow));
  const candidates = [];

  for (let row = 0; row <= maxRow; row += 1) {
    for (let col = 0; col <= maxCol; col += 1) {
      const dx = col - clampedTargetCol;
      const dy = row - clampedTargetRow;
      candidates.push({
        col,
        row,
        distance: (dx * dx) + (dy * dy)
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.distance !== b.distance) {
      return a.distance - b.distance;
    }

    const aManhattan = Math.abs(a.col - clampedTargetCol) + Math.abs(a.row - clampedTargetRow);
    const bManhattan = Math.abs(b.col - clampedTargetCol) + Math.abs(b.row - clampedTargetRow);
    if (aManhattan !== bManhattan) {
      return aManhattan - bManhattan;
    }

    if (a.row !== b.row) {
      return a.row - b.row;
    }

    return a.col - b.col;
  });

  for (const candidate of candidates) {
    const left = candidate.col * cellSize;
    const top = candidate.row * cellSize;
    if (!hasPlacementCollision($el, left, top)) {
      return {
        col: candidate.col,
        row: candidate.row,
        left,
        top
      };
    }
  }

  return null;
}

function hasTileCollision($moving, left, top) {
  const movingBounds = getElementBoundsAt($moving, left, top);
  if (movingBounds.type !== "tile") {
    return false;
  }

  let collided = false;

  $(".map-element").each(function () {
    const $other = $(this);
    if (this === $moving[0]) {
      return;
    }

    if ($other.attr("data-type") !== "tile") {
      return;
    }

    const pos = getMapElementPosition($other);
    const otherBounds = getElementBoundsAt($other, pos.left, pos.top);
    if (boundsOverlap(movingBounds, otherBounds)) {
      collided = true;
      return false;
    }
  });

  return collided;
}

function hasPieceCollision($moving, left, top) {
  const movingBounds = getElementBoundsAt($moving, left, top);
  if (movingBounds.type === "tile") {
    return false;
  }

  let collided = false;

  $(".map-element").each(function () {
    const $other = $(this);
    if (this === $moving[0]) {
      return;
    }

    if ($other.attr("data-type") === "tile") {
      return;
    }

    const pos = getMapElementPosition($other);
    const otherBounds = getElementBoundsAt($other, pos.left, pos.top);
    if (boundsOverlap(movingBounds, otherBounds)) {
      collided = true;
      return false;
    }
  });

  return collided;
}

function finalizeDragPosition() {
  const $el = dragState.el;
  if (!$el) {
    return;
  }

  const pos = getMapElementPosition($el);
  if (hasPlacementCollision($el, pos.left, pos.top)) {
    const targetCol = Math.round(pos.left / cellSize);
    const targetRow = Math.round(pos.top / cellSize);
    const fallback = findNearestValidPlacement($el, targetCol, targetRow);

    if (fallback) {
      $el.css({
        left: fallback.left + "px",
        top: fallback.top + "px"
      });
      return;
    }

    $el.css({
      left: dragState.origLeft + "px",
      top: dragState.origTop + "px"
    });
  }
}

function updateElementSizeClass($el) {
  const { cols, rows } = getElementGridSize($el);
  $el.toggleClass("small-element", cols <= 1 && rows <= 1);
}

function applyElementFootprint($el, cols, rows) {
  $el.attr("data-grid-cols", cols);
  $el.attr("data-grid-rows", rows);
  $el.css({
    width: cols * cellSize + "px",
    height: rows * cellSize + "px"
  });
  updateElementSizeClass($el);
}

function updateElementImageTransform($el) {
  const $img = $el.find("img").first();
  const rotation = parseInt($el.attr("data-rotation") || "0", 10);
  const { cols, rows } = getElementGridSize($el);

  const boxWidth = cols * cellSize;
  const boxHeight = rows * cellSize;
  const imageWidth = rotation % 180 === 0 ? boxWidth : boxHeight;
  const imageHeight = rotation % 180 === 0 ? boxHeight : boxWidth;

  $img.css({
    width: imageWidth + "px",
    height: imageHeight + "px",
    transform: "translate(-50%, -50%) rotate(" + rotation + "deg)"
  });
}

function isRotatableElement($el) {
  const category = $el.attr("data-category");
  if (category) {
    return ROTATABLE_CATEGORIES.has(category);
  }

  // Legacy elements saved without a category: fall back to tile type.
  return $el.attr("data-type") === "tile";
}

function rotateMapElement($el) {
  if (!isRotatableElement($el)) {
    return;
  }

  const currentRotation = parseInt($el.attr("data-rotation") || "0", 10);
  const nextRotation = (currentRotation + 90) % 360;
  const pos = getMapElementPosition($el);
  const currentSize = getElementGridSize($el);

  let nextCols = currentSize.cols;
  let nextRows = currentSize.rows;

  if (nextRotation % 180 !== currentRotation % 180) {
    nextCols = currentSize.rows;
    nextRows = currentSize.cols;
  }

  const maxCol = gridCols - nextCols;
  const maxRow = gridRows - nextRows;
  const snappedCol = Math.round(pos.left / cellSize);
  const snappedRow = Math.round(pos.top / cellSize);
  const nextLeft = Math.max(0, Math.min(snappedCol, maxCol)) * cellSize;
  const nextTop = Math.max(0, Math.min(snappedRow, maxRow)) * cellSize;

  const prevState = {
    rotation: currentRotation,
    cols: currentSize.cols,
    rows: currentSize.rows,
    left: pos.left,
    top: pos.top
  };

  applyElementFootprint($el, nextCols, nextRows);
  $el.attr("data-rotation", nextRotation);
  updateElementImageTransform($el);
  $el.css({
    left: nextLeft + "px",
    top: nextTop + "px"
  });

  if (hasPlacementCollision($el, nextLeft, nextTop)) {
    applyElementFootprint($el, prevState.cols, prevState.rows);
    $el.attr("data-rotation", prevState.rotation);
    updateElementImageTransform($el);
    $el.css({
      left: prevState.left + "px",
      top: prevState.top + "px"
    });
  }
}

function attachCustomDrag($el) {
  $el.on("mousedown", function (event) {
    if (event.button !== 0) {
      return;
    }

    if ($(event.target).closest(".map-element-controls").length) {
      return;
    }

    selectElement($el);

    dragState.el = $el;

    const pos = getMapElementPosition($el);
    dragState.origLeft = pos.left;
    dragState.origTop = pos.top;
    const pointer = getMapPointFromEvent(event);
    dragState.grabOffsetLeft = pointer.left - pos.left;
    dragState.grabOffsetTop = pointer.top - pos.top;

    event.preventDefault();
  });

  $el.on("contextmenu", function (event) {
    event.preventDefault();
    selectElement($el);
    rotateMapElement($el);
  });
}

$(document).on("mousemove", function (event) {
  if (!dragState.el) {
    return;
  }

  const $el = dragState.el;
  const pointer = getMapPointFromEvent(event);
  const { cols, rows } = getElementGridSize($el);

  let col = Math.round((pointer.left - dragState.grabOffsetLeft) / cellSize);
  let row = Math.round((pointer.top - dragState.grabOffsetTop) / cellSize);

  const maxCol = gridCols - cols;
  const maxRow = gridRows - rows;

  col = Math.max(0, Math.min(col, maxCol));
  row = Math.max(0, Math.min(row, maxRow));

  $el.css({
    left: col * cellSize + "px",
    top: row * cellSize + "px"
  });
});

$(document).on("mouseup", function () {
  if (dragState.el) {
    finalizeDragPosition();
    dragState.el = null;
  }

  isPainting = false;
});

function makeMapElement(type, imgSrc, left, top, width, height, rotation, metadata = {}) {
  const $el = $('<div class="map-element"></div>');
  $el.attr("data-type", type);
  $el.attr("data-rotation", rotation || 0);
  $el.addClass(type === "tile" ? "tile-element" : "piece-element");
  if (metadata.gridCols) {
    $el.attr("data-grid-cols", metadata.gridCols);
  }
  if (metadata.gridRows) {
    $el.attr("data-grid-rows", metadata.gridRows);
  }
  if (metadata.assetId) {
    $el.attr("data-asset-id", metadata.assetId);
  }
  if (metadata.category) {
    $el.attr("data-category", metadata.category);
  }
  if (metadata.label) {
    $el.attr("data-label", metadata.label);
  }
  $el.css({
    left: left + "px",
    top: top + "px",
    width: (width || cellSize) + "px",
    height: (height || cellSize) + "px"
  });

  const $img = $("<img>");
  $img.attr("src", imgSrc);
  if (metadata.label) {
    $img.attr("alt", metadata.label);
    $img.attr("title", metadata.label);
  }

  $el.append($img);

  const $controls = $('<div class="map-element-controls"></div>');

  if (type === "tile" && getFlipSiblingAsset(metadata.assetId)) {
    const $flipButton = $('<span class="map-ctrl-btn" title="Flip to other side (F)">&#8646;</span>');
    $flipButton.on("click", function (event) {
      event.stopPropagation();
      flipMapElement($el);
    });
    $controls.append($flipButton);
  }

  const $deleteButton = $('<span class="map-ctrl-btn" title="Delete (Del)">X</span>');
  $controls.append($deleteButton);
  $el.append($controls);

  $deleteButton.on("click", function (event) {
    event.stopPropagation();

    if (selectedElement && selectedElement[0] === $el[0]) {
      clearSelection();
    }

    $el.remove();

    if (enforceTileLimits || enforceComponentLimits) {
      refreshTileLimitState();
    }
  });

  attachCustomDrag($el);
  $("#mapElements").append($el);
  updateElementImageTransform($el);
  updateElementSizeClass($el);
  return $el;
}

function collectMapElements() {
  const result = [];

  $(".map-element").each(function () {
    const $el = $(this);
    const $img = $el.find("img").first();
    const pos = getMapElementPosition($el);

    result.push({
      assetId: $el.attr("data-asset-id") || null,
      category: $el.attr("data-category") || null,
      label: $el.attr("data-label") || null,
      gridCols: parseInt($el.attr("data-grid-cols") || "0", 10) || null,
      gridRows: parseInt($el.attr("data-grid-rows") || "0", 10) || null,
      type: $el.attr("data-type"),
      left: pos.left,
      top: pos.top,
      imgSrc: $img.attr("src"),
      width: parseFloat($el.css("width")) || null,
      height: parseFloat($el.css("height")) || null,
      rotation: parseInt($el.attr("data-rotation") || "0", 10)
    });
  });

  return result;
}

function loadMapElements(list) {
  $("#mapElements").empty();
  clearSelection();

  if (!Array.isArray(list)) {
    return;
  }

  list.forEach((element) => {
    makeMapElement(
      element.type || "tile",
      element.imgSrc,
      element.left || 0,
        element.top || 0,
        element.width || null,
        element.height || null,
        element.rotation || 0,
        {
          assetId: element.assetId || null,
          category: element.category || null,
          label: element.label || null,
          gridCols: element.gridCols || null,
          gridRows: element.gridRows || null
        }
      );
  });
}

function makeReserveItem(hostile) {
  const $item = $('<div class="reserve-item"></div>');
  const $img = $("<img>");
  $img.attr("src", hostile.imgSrc || "hostile_placeholder.png");

  const $qty = $('<input type="number" min="1" class="small-input">');
  $qty.val(hostile.qty || 1);

  const $remove = $('<button class="remove-btn">X</button>');
  $remove.on("click", () => $item.remove());

  $item.append($img);
  $item.append($('<span style="font-size:11px;color:#ddd;">x</span>'));
  $item.append($qty);
  $item.append($remove);
  $item.data("hostileData", hostile);
  return $item;
}

function collectMainReserve() {
  const result = [];

  $("#mainReserve .reserve-item").each(function () {
    const $item = $(this);
    const data = $item.data("hostileData") || {};
    const qty = parseInt($item.find('input[type="number"]').val() || "1", 10);

    result.push({
      imgSrc: data.imgSrc || $item.find("img").attr("src"),
      qty
    });
  });

  return result;
}

function loadMainReserve(list) {
  $("#mainReserve").empty();
  if (!Array.isArray(list)) {
    return;
  }

  list.forEach((hostile) => {
    $("#mainReserve").append(makeReserveItem(hostile));
  });
}

function makePatrolBlock(patrolData, index) {
  const $block = $('<div class="patrol-block"></div>');
  const colorName = PATROL_COLORS[index] || "Patrol " + (index + 1);
  const $header = $('<div class="patrol-header"></div>');
  const $title = $("<span>" + colorName + " patrol</span>");
  const $maxSelect = $("<select></select>");

  for (let i = 1; i <= 5; i += 1) {
    $maxSelect.append('<option value="' + i + '">' + i + "</option>");
  }

  $maxSelect.val(patrolData.maxNbr || 1);

  const $remove = $('<button class="remove-btn">Del</button>');
  $remove.on("click", () => {
    $block.remove();
    renumberPatrols();
  });

  $header.append($title);
  $header.append($("<span>Max: </span>"));
  $header.append($maxSelect);
  $header.append($remove);

  const $cols = $('<div class="flex-row"></div>');

  for (let i = 0; i < 3; i += 1) {
    const $col = $('<div style="flex:1;min-width:80px;"></div>');
    const $colTitle = $('<div style="font-size:11px;margin-bottom:2px;">Col ' + (i + 1) + "</div>");
    const $hostilesList = $('<div class="patrol-hostiles"></div>');
    const $addBtn = $('<button style="font-size:11px;margin-top:2px;">Add</button>');

    $addBtn.on("click", function () {
      const url = prompt("Hostile image URL:");
      if (!url) {
        return;
      }

      const $hostile = $('<div class="patrol-hostile"></div>');
      const $img = $("<img>");
      $img.attr("src", url);

      const $removeHostile = $('<button class="remove-btn">X</button>');
      $removeHostile.on("click", () => $hostile.remove());
      $hostile.append($img, $removeHostile);
      $hostilesList.append($hostile);
    });

    const srcList = patrolData["col" + i] || [];
    srcList.forEach((src) => {
      const $hostile = $('<div class="patrol-hostile"></div>');
      const $img = $("<img>");
      $img.attr("src", src);

      const $removeHostile = $('<button class="remove-btn">X</button>');
      $removeHostile.on("click", () => $hostile.remove());
      $hostile.append($img, $removeHostile);
      $hostilesList.append($hostile);
    });

    $col.append($colTitle, $hostilesList, $addBtn);
    $cols.append($col);
  }

  $block.append($header, $cols);
  $block.data("patrolIndex", index);
  return $block;
}

function renumberPatrols() {
  $("#patrolsContainer .patrol-block").each(function (idx) {
    const $block = $(this);
    const colorName = PATROL_COLORS[idx] || "Patrol " + (idx + 1);
    $block.data("patrolIndex", idx);
    $block.find(".patrol-header span").first().text(colorName + " patrol");
  });
}

function collectPatrols() {
  const result = [];

  $("#patrolsContainer .patrol-block").each(function () {
    const $block = $(this);
    const $maxSelect = $block.find("select").first();
    const patrolObj = {
      maxNbr: parseInt($maxSelect.val() || "1", 10),
      col0: [],
      col1: [],
      col2: []
    };

    $block.find(".patrol-hostiles").each(function (colIdx) {
      const colList = patrolObj["col" + colIdx];
      $(this).find("img").each(function () {
        colList.push($(this).attr("src"));
      });
    });

    result.push(patrolObj);
  });

  return result;
}

function loadPatrols(list) {
  $("#patrolsContainer").empty();
  if (!Array.isArray(list)) {
    return;
  }

  list.forEach((patrol, idx) => {
    $("#patrolsContainer").append(makePatrolBlock(patrol, idx));
  });
}

function getNamedCharData() {
  if (!$("#useNamedChar").prop("checked")) {
    return null;
  }

  return {
    name: $("#charName").val() || "",
    hp: parseInt($("#charHP").val() || "0", 10),
    move: parseInt($("#charMove").val() || "0", 10),
    defenseDice: parseInt($("#charDefenseDice").val() || "0", 10),
    attackDice: parseInt($("#charAttackDice").val() || "0", 10),
    range: parseInt($("#charRange").val() || "0", 10),
    badass: parseInt($("#charBadass").val() || "0", 10),
    loot: parseInt($("#charLoot").val() || "0", 10)
  };
}

function loadNamedCharData(data) {
  if (!data) {
    $("#useNamedChar").prop("checked", false);
    $("#namedCharArea").addClass("hidden");
    return;
  }

  $("#useNamedChar").prop("checked", true);
  $("#namedCharArea").removeClass("hidden");
  $("#charName").val(data.name || "");
  $("#charHP").val(data.hp || 0);
  $("#charMove").val(data.move || 0);
  $("#charDefenseDice").val(data.defenseDice || 0);
  $("#charAttackDice").val(data.attackDice || 0);
  $("#charRange").val(data.range || 0);
  $("#charBadass").val(data.badass || 0);
  $("#charLoot").val(data.loot || 0);
}

function collectScenarioData() {
  const additionalObjectives = collectAdditionalObjectives();
  const firstSecondary = additionalObjectives.find((objective) => objective.kind === "secondary") || null;
  return {
    meta: {
      title: $("#scenarioTitle").val() || "",
      visibility: DEFAULT_VISIBILITY,
      mainObjectiveTitle: $("#mainObjectiveTitle").val() || "",
      secondaryObjectiveTitle: firstSecondary?.title || ""
    },
    objectives: {
      additional: additionalObjectives
    },
    board: {
      cols: gridCols,
      rows: gridRows
    },
    text: {
      intro: getEditorHtml("introEditor"),
      mainObjective: getEditorHtml("mainObjectiveEditor"),
      secondaryObjective: firstSecondary?.content || "",
      specialRules: getEditorHtml("specialRulesEditor")
    },
    grid: getGridState(),
    mapElements: collectMapElements(),
    hostiles: {
      mainReserve: collectMainReserve(),
      patrols: collectPatrols()
    },
    namedCharacter: getNamedCharData()
  };
}

function loadScenarioData(scenario) {
  if (!scenario) {
    return;
  }

  gridCols = normalizeGridDimension(scenario.board?.cols, DEFAULT_GRID_COLS);
  gridRows = normalizeGridDimension(scenario.board?.rows, DEFAULT_GRID_ROWS);
  updateGridSizeInputs();
  buildGrid();
  setScenarioTitle(scenario.meta?.title || "");
  $("#mainObjectiveTitle").val(scenario.meta?.mainObjectiveTitle || "");
  setEditorHtml("introEditor", scenario.text?.intro || "");
  setEditorHtml("mainObjectiveEditor", scenario.text?.mainObjective || "");
  setEditorHtml("specialRulesEditor", scenario.text?.specialRules || "");
  loadAdditionalObjectives(scenario.objectives?.additional || [], scenario);
  loadGridState(scenario.grid || null);
  loadMapElements(scenario.mapElements || []);
  loadMainReserve(scenario.hostiles?.mainReserve || []);
  loadPatrols(scenario.hostiles?.patrols || []);
  loadNamedCharData(scenario.namedCharacter || null);
}

function newScenario() {
  resetToolboxFilters();
  $("#toolboxSearch").val("");
  refreshToolbox();
  gridCols = DEFAULT_GRID_COLS;
  gridRows = DEFAULT_GRID_ROWS;
  updateGridSizeInputs();
  buildGrid();
  setScenarioTitle("");
  $("#mainObjectiveTitle").val("");
  setEditorHtml("introEditor", "");
  setEditorHtml("mainObjectiveEditor", "");
  setEditorHtml("specialRulesEditor", "");
  loadAdditionalObjectives([], null);
  loadGridState(null);
  $("#mapElements").empty();
  $("#mainReserve").empty();
  $("#patrolsContainer").empty();
  loadNamedCharData(null);
  clearSelection();
}

function downloadObjectAsJson(exportObj, exportName) {
  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(exportObj, null, 2));
  const link = document.createElement("a");
  link.href = dataStr;
  link.download = exportName + ".json";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function handleLoadJson(file) {
  const reader = new FileReader();
  reader.onload = function (event) {
    try {
      const data = JSON.parse(event.target.result);
      loadScenarioData(data);
      if (enforceTileLimits || enforceComponentLimits) {
        refreshTileLimitState();
      }
      commitHistory();
    } catch (error) {
      alert("Failed to parse JSON: " + error);
    }
  };
  reader.readAsText(file);
}

async function generateScenarioPdf() {
  const scenario = collectScenarioData();
  const mapEl = document.getElementById("mapOuter");
  const pdfContainer = $("#pdfContainer");
  pdfContainer.empty();
  $("#loadingOverlay").css("display", "flex");

  $("body").addClass("pdf-export");

  try {
    const canvas = await html2canvas(mapEl, {
      useCORS: true,
      allowTaint: false,
      backgroundColor: null
    });

    const mapDataUrl = canvas.toDataURL("image/png");
    const $content = $('<div style="font-family:Arial,sans-serif;font-size:11px;color:#000;padding:10px;"></div>');
    const title = scenario.meta.title || "OrcQuest Scenario";
    $content.append('<h1 style="font-size:18px;margin-bottom:4px;">' + title + "</h1>");
    $content.append('<div style="font-size:11px;margin-bottom:10px;">Visibility: ' + scenario.meta.visibility + "</div>");

    const $mapImg = $("<img>");
    $mapImg.attr("src", mapDataUrl);
    $mapImg.css({
      width: "100%",
      maxWidth: "700px",
      border: "1px solid #333",
      marginBottom: "10px"
    });
    $content.append($mapImg);

    function addSection(titleText, html) {
      if (!html) {
        return;
      }

      $content.append('<h2 style="font-size:13px;margin:5px 0;">' + titleText + "</h2>");
      const $div = $('<div style="margin-bottom:6px;"></div>');
      $div.html(html);
      $content.append($div);
    }

    function buildObjectiveSectionTitle(baseLabel, titleText) {
      return titleText ? baseLabel + " - " + titleText : baseLabel;
    }

    addSection("Introduction", scenario.text.intro);
    addSection(buildObjectiveSectionTitle("Main Objective", scenario.meta.mainObjectiveTitle || ""), scenario.text.mainObjective);
    (scenario.objectives?.additional || []).forEach((objective) => {
      const kindLabel = objective.kind === "optional" ? "Optional Objective" : "Secondary Objective";
      addSection(buildObjectiveSectionTitle(kindLabel, objective.title || ""), objective.content);
    });
    if ((!scenario.objectives?.additional || !scenario.objectives.additional.length) &&
      (scenario.meta.secondaryObjectiveTitle || scenario.text.secondaryObjective)) {
      addSection(
        buildObjectiveSectionTitle("Secondary Objective", scenario.meta.secondaryObjectiveTitle || ""),
        scenario.text.secondaryObjective
      );
    }
    addSection("Special Rules", scenario.text.specialRules);

    if (scenario.hostiles.mainReserve?.length) {
      let html = "<ul>";
      scenario.hostiles.mainReserve.forEach((reserve) => {
        html += "<li>" + (reserve.qty || 1) + " x " + (reserve.imgSrc || "") + "</li>";
      });
      html += "</ul>";
      addSection("Main Reserve", html);
    }

    if (scenario.hostiles.patrols?.length) {
      let html = "";

      scenario.hostiles.patrols.forEach((patrol, idx) => {
        const colorName = PATROL_COLORS[idx] || "Patrol " + (idx + 1);
        html += "<strong>" + colorName + " (Max " + (patrol.maxNbr || 1) + ")</strong><br>";

        function renderCol(name, list) {
          if (!list || !list.length) {
            return;
          }

          html += "&nbsp;&nbsp;Col " + name + ":<br><ul>";
          list.forEach((src) => {
            html += "<li>" + src + "</li>";
          });
          html += "</ul>";
        }

        renderCol("1", patrol.col0);
        renderCol("2", patrol.col1);
        renderCol("3", patrol.col2);
        html += "<br>";
      });

      addSection("Patrols", html);
    }

    if (scenario.namedCharacter) {
      const character = scenario.namedCharacter;
      let html = "<ul>";
      html += "<li>Name: " + (character.name || "") + "</li>";
      html += "<li>HP: " + character.hp + "</li>";
      html += "<li>Move: " + character.move + "</li>";
      html += "<li>Defense dice: " + character.defenseDice + "</li>";
      html += "<li>Attack dice: " + character.attackDice + "</li>";
      html += "<li>Range: " + character.range + "</li>";
      html += "<li>Badass rewards: " + character.badass + "</li>";
      html += "<li>Loot cards: " + character.loot + "</li>";
      html += "</ul>";
      addSection("Named Character", html);
    }

    pdfContainer.append($content);

    const options = {
      margin: 10,
      filename: (scenario.meta.title || "orcquest_scenario") + ".pdf",
      image: { type: "jpeg", quality: 0.95 },
      html2canvas: { scale: 2 },
      jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }
    };

    await html2pdf().from($content[0]).set(options).save();
  } catch (error) {
    console.error(error);
    alert("Error generating PDF: " + error);
  } finally {
    $("body").removeClass("pdf-export");
    $("#loadingOverlay").hide();
  }
}

$(function () {
  updateThemeButton();
  $("#themeToggle").on("click", toggleTheme);

  initEditor("introEditor");
  initEditor("mainObjectiveEditor");
  initEditor("specialRulesEditor");

  refreshToolbox();
  buildGrid();

  $("#toolboxSearch").on("input", function () {
    toolboxState.searchTerm = ($(this).val() || "").trim();
    refreshToolbox();
  });

  $("#toolboxFilterBar").on("click", ".toolbox-filter-btn", function () {
    const filterKey = $(this).attr("data-filter") || "all";

    if (filterKey === "all") {
      toolboxState.activeCategories = [];
      refreshToolbox();
      return;
    }

    if (isAllCategoriesSelected()) {
      toolboxState.activeCategories = [filterKey];
      refreshToolbox();
      return;
    }

    if (toolboxState.activeCategories.includes(filterKey)) {
      toolboxState.activeCategories = toolboxState.activeCategories.filter((key) => key !== filterKey);
    } else {
      toolboxState.activeCategories = [...toolboxState.activeCategories, filterKey];
    }

    refreshToolbox();
  });

  $("#btnOpenManual").on("click", openManual);
  $("#btnCloseManual").on("click", closeManual);
  $("#btnOpenQuestInfo").on("click", openQuestInfo);
  $("#btnCloseQuestInfo").on("click", closeQuestInfo);
  $("#btnAddSecondaryObjective").on("click", function () {
    createAdditionalObjectiveBlock({ kind: "secondary" });
  });
  $("#btnAddOptionalObjective").on("click", function () {
    createAdditionalObjectiveBlock({ kind: "optional" });
  });

  $("#manualModal").on("click", function (event) {
    if (event.target.id === "manualModal") {
      closeManual();
    }
  });

  $("#questInfoModal").on("click", function (event) {
    if (event.target.id === "questInfoModal") {
      closeQuestInfo();
    }
  });

  $("#scenarioTitle, #scenarioTitleModal").on("input", function () {
    const value = $(this).val() || "";
    const otherSelector = this.id === "scenarioTitle" ? "#scenarioTitleModal" : "#scenarioTitle";
    $(otherSelector).val(value);
  });

  $("#additionalObjectivesContainer").on("input", ".additional-objective-title", function () {
    syncLegacySecondaryObjectiveFields();
  });

  $("#pathGrid")
    .on("mousedown", ".pathCell", function () {
      if (!$("#editPathsToggle").prop("checked")) {
        return;
      }

      isPainting = true;
      setCellColor($(this), currentPathColor);
    })
    .on("mouseover", ".pathCell", function () {
      if (!$("#editPathsToggle").prop("checked") || !isPainting) {
        return;
      }

      setCellColor($(this), currentPathColor);
    });

  $(document).on("mouseup mouseleave", function () {
    isPainting = false;
  });

  $(".color-btn").on("click", function () {
    currentPathColor = $(this).data("path");
  });

  $("#editPathsToggle").on("change", function () {
    setPathEditMode($(this).prop("checked"));
  });

  $("#zoomRange").on("input", function () {
    const val = parseInt(this.value, 10) || 100;
    setZoomPercent(val);
  });

  $("#gridColsInput, #gridRowsInput").on("input", function () {
    updateResizeGridButtonState();
  });

  $("#btnApplyGridSize").on("click", function () {
    const requested = getRequestedGridSize();
    promptForGridResize(requested.cols, requested.rows);
  });

  $("#gridColsInput, #gridRowsInput").on("keydown", function (event) {
    if (event.key === "Enter") {
      $("#btnApplyGridSize").trigger("click");
    }
  });

  $("#btnCompactMap").on("click", function () {
    compactMapContents();
  });

  $("#btnResizeContinue").on("click", function () {
    if (!pendingResizeRequest) {
      closeResizeConfirm();
      return;
    }

    resizeGrid(pendingResizeRequest.cols, pendingResizeRequest.rows);
    pendingResizeRequest = null;
    closeResizeConfirm();
  });

  $("#btnResizeCompactFirst").on("click", function () {
    if (!pendingResizeRequest) {
      closeResizeConfirm();
      return;
    }

    compactMapContents();
    resizeGrid(pendingResizeRequest.cols, pendingResizeRequest.rows);
    pendingResizeRequest = null;
    closeResizeConfirm();
  });

  $("#btnResizeCancel, #btnCloseResizeConfirm").on("click", cancelGridResizePrompt);

  $("#resizeConfirmModal").on("click", function (event) {
    if (event.target.id === "resizeConfirmModal") {
      cancelGridResizePrompt();
    }
  });

  $("#mapOuter").droppable({
    accept: ".tool-element",
    drop: function (event, ui) {
      const type = ui.draggable.data("type") || "tile";
      const img = ui.draggable.find("img").attr("src");
      const assetId = ui.draggable.data("assetId") || null;
      const category = ui.draggable.data("category") || null;
      const label = ui.draggable.data("label") || ui.draggable.find("img").attr("alt") || null;
      const assetGridCols = parseInt(ui.draggable.data("gridCols") || "0", 10) || null;
      const assetGridRows = parseInt(ui.draggable.data("gridRows") || "0", 10) || null;

      if (enforceTileLimits && type === "tile") {
        const tileKey = getPhysicalTileKey(assetId);
        if (tileKey && getUsedPhysicalTileKeys().has(tileKey)) {
          showToast("Tile " + tileKey + " is already placed (tile limit on).", 3000);
          return;
        }
      }

      if (enforceComponentLimits && isComponentAtLimit(assetId, getUsedComponentCounts())) {
        const asset = findAssetById(assetId);
        const name = (asset && (asset.canonicalName || asset.label)) || label || "This component";
        const msg = type === "tile"
          ? "This tile or its flip side is already placed (component limits on)."
          : name + " limit reached (" + (asset ? asset.limit : "") + " available).";
        showToast(msg, 3000);
        return;
      }

      const helperOffset = ui.helper?.offset() || ui.offset || { left: 0, top: 0 };
      const fallbackClientPoint = {
        x: helperOffset.left + (ui.helper?.outerWidth() || 0) / 2 - window.pageXOffset,
        y: helperOffset.top + (ui.helper?.outerHeight() || 0) / 2 - window.pageYOffset
      };
      const dropPoint = getMapPointFromEvent(event, fallbackClientPoint);

      const width = parseInt(ui.draggable.data("width") || cellSize, 10);
      const height = parseInt(ui.draggable.data("height") || cellSize, 10);

      let col = Math.round(dropPoint.left / cellSize);
      let row = Math.round(dropPoint.top / cellSize);

      const cols = assetGridCols || Math.max(1, Math.round(width / cellSize));
      const rows = assetGridRows || Math.max(1, Math.round(height / cellSize));

      const maxCol = gridCols - cols;
      const maxRow = gridRows - rows;

      col = Math.max(0, Math.min(col, maxCol));
      row = Math.max(0, Math.min(row, maxRow));

      const left = col * cellSize;
      const top = row * cellSize;

      const $new = makeMapElement(type, img, left, top, width, height, 0, {
        assetId,
        category,
        label,
        gridCols: cols,
        gridRows: rows
      });

      let placement = { left, top };
      if (hasPlacementCollision($new, left, top)) {
        const fallback = findNearestValidPlacement($new, col, row);
        if (!fallback) {
          alert("That space is already occupied.");
          $new.remove();
          return;
        }

        placement = fallback;
        $new.css({
          left: placement.left + "px",
          top: placement.top + "px"
        });
      }

      selectElement($new);
      addRecentAsset(assetId);
      refreshToolbox();
    }
  });

  $("#mapZoomWrapper, #mapOuter").on("click", function (event) {
    if (event.target.id === "mapOuter" || event.target.id === "mapZoomWrapper") {
      clearSelection();
    }
  });

  $(document).on("keydown", function (event) {
    const key = (event.key || "").toLowerCase();
    const ctrl = event.ctrlKey || event.metaKey;

    if (ctrl && key === "z" && !event.shiftKey) {
      if (isTextEntryTarget(event.target)) {
        return;
      }
      event.preventDefault();
      undoHistory();
      return;
    }

    if (ctrl && (key === "y" || (key === "z" && event.shiftKey))) {
      if (isTextEntryTarget(event.target)) {
        return;
      }
      event.preventDefault();
      redoHistory();
      return;
    }

    if (event.key === "Escape") {
      closeQuestInfo();
      closeManual();
      if (!$("#resizeConfirmModal").hasClass("hidden")) {
        cancelGridResizePrompt();
      }
      clearSelection();
      return;
    }

    if (isTextEntryTarget(event.target)) {
      return;
    }

    if ((event.key === "Delete" || event.key === "Backspace") && selectedElement) {
      event.preventDefault();
      const $removed = selectedElement;
      clearSelection();
      $removed.remove();
      if (enforceTileLimits || enforceComponentLimits) {
        refreshTileLimitState();
      }
      return;
    }

    if (key === "f" && selectedElement) {
      event.preventDefault();
      flipMapElement(selectedElement);
      return;
    }

    if (key === "r" && selectedElement) {
      event.preventDefault();
      rotateMapElement(selectedElement);
    }
  });

  $("#btnAddMainReserve").on("click", function () {
    const url = prompt("Hostile image URL (or leave blank for placeholder):");
    const hostile = { imgSrc: url || "hostile_placeholder.png", qty: 1 };
    $("#mainReserve").append(makeReserveItem(hostile));
  });

  $("#btnAddPatrol").on("click", function () {
    const count = $("#patrolsContainer .patrol-block").length;
    if (count >= 3) {
      alert("Maximum of 3 patrols.");
      return;
    }

    const data = { maxNbr: 1, col0: [], col1: [], col2: [] };
    $("#patrolsContainer").append(makePatrolBlock(data, count));
  });

  $("#useNamedChar").on("change", function () {
    $("#namedCharArea").toggleClass("hidden", !$(this).prop("checked"));
  });

  $("#btnNew").on("click", function () {
    if (!confirm("Clear current scenario?")) {
      return;
    }

    newScenario();
    if (enforceTileLimits || enforceComponentLimits) {
      refreshTileLimitState();
    }
    commitHistory();
  });

  $("#btnUndo").on("click", undoHistory);
  $("#btnRedo").on("click", redoHistory);

  $("#enforceTileLimitsToggle").on("change", function () {
    enforceTileLimits = $(this).prop("checked");
    try {
      window.localStorage.setItem(TILE_LIMITS_STORAGE_KEY, enforceTileLimits ? "1" : "0");
    } catch (error) {
      // ignore storage failures
    }
    refreshTileLimitState();
  });

  $("#enforceComponentLimitsToggle").on("change", function () {
    enforceComponentLimits = $(this).prop("checked");
    try {
      window.localStorage.setItem(COMPONENT_LIMITS_STORAGE_KEY, enforceComponentLimits ? "1" : "0");
    } catch (error) {
      // ignore storage failures
    }
    refreshTileLimitState();
  });

  $("#toolboxExpansionFilter").on("change", function () {
    toolboxState.activeExpansion = $(this).val() || "";
    refreshToolbox();
  });

  $("#btnSaveJson").on("click", function () {
    const scenario = collectScenarioData();
    const rawTitle = (scenario.meta.title || "").trim();
    if (!rawTitle) {
      showToast("Set a scenario title before saving JSON.");
      $("#scenarioTitle").trigger("focus");
      return;
    }

    const name = rawTitle;
    downloadObjectAsJson(scenario, name.replace(/\s+/g, "_").toLowerCase());
  });

  $("#loadJsonInput").on("change", function () {
    const file = this.files[0];
    if (!file) {
      return;
    }

    handleLoadJson(file);
    $(this).val("");
  });

  $("#btnDownloadPdf").on("click", generateScenarioPdf);

  try {
    enforceTileLimits = window.localStorage.getItem(TILE_LIMITS_STORAGE_KEY) === "1";
  } catch (error) {
    enforceTileLimits = false;
  }
  $("#enforceTileLimitsToggle").prop("checked", enforceTileLimits);

  try {
    enforceComponentLimits = window.localStorage.getItem(COMPONENT_LIMITS_STORAGE_KEY) === "1";
  } catch (error) {
    enforceComponentLimits = false;
  }
  $("#enforceComponentLimitsToggle").prop("checked", enforceComponentLimits);

  populateExpansionFilter();

  updateGridSizeInputs();
  applyCellSize();
  newScenario();
  setupChangeTracking();
  restoreAutosaveIfPresent();
  refreshTileLimitState();
  window.requestAnimationFrame(fitInitialZoomToWorkspace);
});
