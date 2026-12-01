/* ============================================================================
 * Hostiles: reserves + patrols, laid out like the Quest Book.
 *
 * State is model-driven (hostileState) and re-rendered on change; the DOM is
 * never the source of truth. Every mutation goes through commitHostiles(),
 * which re-renders and schedules an undo/autosave commit (app.js).
 *
 * Drag & drop (jQuery UI):
 *   sources  - the enemy trays in the reserve / patrol editor modals, and any
 *              token already placed in a reserve or patrol slot (moves it)
 *   targets  - .patrol-slot (set / swap), .reserve-drop (add / merge qty)
 *   Hold Ctrl while dropping to copy instead of move. Dropping a placed token
 *   anywhere that is not a target removes it.
 *
 * The render*Html builders are shared with the PDF export (quest-pdf.js) so
 * the editor and the printed page look the same; `editable: false` strips the
 * controls and empty slots.
 * ========================================================================= */

const PATROL_COLOR_OPTIONS = [
  { key: "blue", label: "Blue Patrol" },
  { key: "yellow", label: "Yellow Patrol" },
  { key: "red", label: "Red Patrol" },
  { key: "green", label: "Green Patrol" }
];
const ALERT_LEVELS = ["yellow", "orange", "red"];
const PATROL_COLS = 2;
const PATROL_MAX_ROWS = 4;
const MAX_PATROLS = 4;
const RESERVE_ZONE_LETTERS = "ABCDEFGH";

const hostileState = {
  reserves: [],
  patrols: []
};

let hostileDragHandled = false;

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ---- token helpers -------------------------------------------------------- */

function makeTokenRef(assetId, fallbackSrc) {
  const asset = assetId ? findAssetById(assetId) : null;
  return {
    assetId: assetId || null,
    src: (asset && asset.src) || fallbackSrc || null
  };
}

function findAssetIdBySrc(src) {
  if (!src) {
    return null;
  }
  const asset = assetManifest.assets.find((a) => a.src === src);
  return asset ? asset.id : null;
}

function getTokenName(token) {
  if (!token) {
    return "";
  }
  const asset = token.assetId ? findAssetById(token.assetId) : null;
  if (asset) {
    return asset.canonicalName || asset.label;
  }
  return (token.src || "").split("/").pop().replace(/\.[^.]+$/, "");
}

function tokenImgHtml(token, extraClass) {
  const name = escapeHtml(getTokenName(token));
  const src = token && token.src ? escapeHtml(token.src) : "";
  return '<img class="hz-token-img ' + (extraClass || "") + '" src="' + src + '" alt="' + name + '" title="' + name + '" draggable="false">';
}

function getEnemyTrayAssets() {
  return assetManifest.assets
    .filter((asset) => asset.category === "enemies" && asset.includeInToolbox)
    .sort((a, b) => (a.canonicalName || a.label).localeCompare(b.canonicalName || b.label, undefined, { numeric: true }));
}

/* ---- default / normalise / legacy migration ------------------------------- */

function createEmptyPatrol(color) {
  return {
    color: color || "blue",
    max: 1,
    levels: { yellow: [], orange: [], red: [] }
  };
}

function createDefaultReserves() {
  return [{ kind: "main", label: "Main Reserve", zone: "", items: [] }];
}

function normalizeToken(raw) {
  if (!raw) {
    return null;
  }
  if (typeof raw === "string") {
    return makeTokenRef(findAssetIdBySrc(raw), raw);
  }
  const assetId = raw.assetId || findAssetIdBySrc(raw.src || raw.imgSrc);
  return makeTokenRef(assetId, raw.src || raw.imgSrc);
}

function normalizeLevel(list) {
  if (!Array.isArray(list)) {
    return [];
  }
  return list.slice(0, PATROL_COLS * PATROL_MAX_ROWS).map((slot) => normalizeToken(slot));
}

function trimLevel(level) {
  const out = level.slice();
  // drop trailing empty rows so saved data stays compact
  while (out.length && out.slice(-PATROL_COLS).every((slot) => !slot) && out.length % PATROL_COLS === 0) {
    out.splice(-PATROL_COLS, PATROL_COLS);
  }
  while (out.length % PATROL_COLS !== 0) {
    out.push(null);
  }
  return out;
}

// Legacy patrols were { maxNbr, col0, col1, col2 } with plain image URLs; the
// three columns map onto the three alert levels.
function normalizePatrol(raw, index) {
  if (!raw) {
    return createEmptyPatrol(PATROL_COLOR_OPTIONS[index % PATROL_COLOR_OPTIONS.length].key);
  }

  if (raw.levels) {
    return {
      color: raw.color || "blue",
      max: Math.max(1, parseInt(raw.max, 10) || 1),
      levels: {
        yellow: normalizeLevel(raw.levels.yellow),
        orange: normalizeLevel(raw.levels.orange),
        red: normalizeLevel(raw.levels.red)
      }
    };
  }

  const legacyColors = ["blue", "yellow", "red"];
  return {
    color: legacyColors[index] || "blue",
    max: Math.max(1, parseInt(raw.maxNbr, 10) || 1),
    levels: {
      yellow: normalizeLevel(raw.col0),
      orange: normalizeLevel(raw.col1),
      red: normalizeLevel(raw.col2)
    }
  };
}

function normalizeReserveItem(raw) {
  const token = normalizeToken(raw);
  if (!token) {
    return null;
  }
  token.qty = Math.max(1, parseInt(raw.qty, 10) || 1);
  return token;
}

function normalizeReserves(hostiles) {
  if (Array.isArray(hostiles?.reserves) && hostiles.reserves.length) {
    return hostiles.reserves.map((group) => ({
      kind: group.kind === "secondary" ? "secondary" : "main",
      label: group.label || (group.kind === "secondary" ? "Secondary Reserve" : "Main Reserve"),
      zone: group.zone || "",
      items: (group.items || []).map(normalizeReserveItem).filter(Boolean)
    }));
  }

  // legacy: flat mainReserve list of { imgSrc, qty }
  const reserves = createDefaultReserves();
  if (Array.isArray(hostiles?.mainReserve)) {
    reserves[0].items = hostiles.mainReserve
      .filter((item) => item && item.imgSrc !== "hostile_placeholder.png")
      .map(normalizeReserveItem)
      .filter(Boolean);
  }
  return reserves;
}

/* ---- load / collect ------------------------------------------------------- */

function loadHostiles(hostiles) {
  hostileState.reserves = normalizeReserves(hostiles || {});
  hostileState.patrols = (Array.isArray(hostiles?.patrols) ? hostiles.patrols : [])
    .slice(0, MAX_PATROLS)
    .map(normalizePatrol);
  renderHostiles();
}

function resetHostiles() {
  loadHostiles(null);
}

function collectHostiles() {
  const stripToken = (token) => (token ? { assetId: token.assetId, src: token.src } : null);
  return {
    reserves: hostileState.reserves.map((group) => ({
      kind: group.kind,
      label: group.label,
      zone: group.zone,
      items: group.items.map((item) => ({ assetId: item.assetId, src: item.src, qty: item.qty }))
    })),
    patrols: hostileState.patrols.map((patrol) => ({
      color: patrol.color,
      max: patrol.max,
      levels: {
        yellow: trimLevel(patrol.levels.yellow).map(stripToken),
        orange: trimLevel(patrol.levels.orange).map(stripToken),
        red: trimLevel(patrol.levels.red).map(stripToken)
      }
    }))
  };
}

function commitHostiles() {
  renderHostiles();
  if (typeof scheduleCommit === "function") {
    scheduleCommit();
  }
}

// jQuery UI is still inside its drop/stop handlers when we learn about a
// change; re-rendering synchronously would destroy the widget mid-callback.
function deferCommitHostiles() {
  window.setTimeout(commitHostiles, 0);
}

/* ---- shared markup (editor + PDF) ---------------------------------------- */

function getPatrolColorLabel(colorKey) {
  const option = PATROL_COLOR_OPTIONS.find((o) => o.key === colorKey);
  return option ? option.label : "Patrol";
}

function getPatrolIconSrc(colorKey) {
  const asset = findAssetById("entrancepatrolarrows/" + colorKey + "PathEntrance");
  return asset ? asset.src : "";
}

function getReserveOverLimitGroups(group) {
  const totals = {};
  group.items.forEach((item) => {
    const asset = item.assetId ? findAssetById(item.assetId) : null;
    if (asset && asset.limit != null && asset.limitGroup) {
      totals[asset.limitGroup] = totals[asset.limitGroup] || { used: 0, limit: asset.limit };
      totals[asset.limitGroup].used += item.qty;
    }
  });
  return totals;
}

function renderReserveItemsHtml(group, groupIndex, editable) {
  const totals = getReserveOverLimitGroups(group);
  let html = "";

  group.items.forEach((item, itemIndex) => {
    const asset = item.assetId ? findAssetById(item.assetId) : null;
    const pool = asset && asset.limitGroup ? totals[asset.limitGroup] : null;
    // limit warnings are an editing aid only; never print them
    const over = editable && pool && pool.used > pool.limit;
    const overTitle = over ? ' title="Only ' + pool.limit + ' ' + escapeHtml(getTokenName(item)) + ' in the box"' : "";

    html += '<span class="reserve-item' + (over ? " over-limit" : "") + '"' + overTitle + ">";
    if (editable) {
      html += '<span class="hz-token hz-draggable" data-origin="reserve" data-group="' + groupIndex +
        '" data-item="' + itemIndex + '" data-asset-id="' + escapeHtml(item.assetId || "") + '">' +
        tokenImgHtml(item) + '<button type="button" class="hz-remove" title="Remove">&times;</button></span>';
      html += '<span class="reserve-qty">x<input type="number" min="1" max="99" class="reserve-qty-input" value="' +
        item.qty + '" data-group="' + groupIndex + '" data-item="' + itemIndex + '" aria-label="Quantity"></span>';
    } else {
      html += '<span class="hz-token">' + tokenImgHtml(item) + "</span>";
      html += '<span class="reserve-qty">x' + item.qty + "</span>";
    }
    html += "</span>";
  });

  if (editable) {
    html += group.items.length
      ? '<span class="reserve-drop-hint">+</span>'
      : '<span class="reserve-drop-hint reserve-drop-hint-empty">Drop enemies here</span>';
  }
  return html;
}

function renderZoneBadge(zone, groupIndex, editable) {
  if (editable) {
    return '<span class="spawn-zone-badge"><input type="text" maxlength="2" class="reserve-zone-input" value="' +
      escapeHtml(zone) + '" data-group="' + groupIndex + '" aria-label="Spawn zone"></span>';
  }
  return zone ? '<span class="spawn-zone-badge">' + escapeHtml(zone) + "</span>" : "";
}

function renderReserveBoxHtml(reserves, options = {}) {
  const editable = !!options.editable;
  const groups = reserves.map((group, index) => ({ group, index }))
    .filter(({ group }) => editable || group.items.length);
  if (!groups.length) {
    return "";
  }

  const secondaryCount = groups.filter(({ group }) => group.kind === "secondary").length;
  let html = '<div class="reserve-box' + (editable ? " editable" : "") + '">';
  let secondaryHeadingDone = false;

  groups.forEach(({ group, index }) => {
    if (group.kind === "main") {
      html += '<div class="reserve-section">';
      if (editable) {
        html += '<div class="reserve-title-row"><input type="text" class="reserve-title reserve-label-input" value="' +
          escapeHtml(group.label || "Main Reserve") + '" data-group="' + index + '" aria-label="Reserve name">';
        if (reserves.filter((g) => g.kind === "main").length > 1) {
          html += '<button type="button" class="reserve-remove-group" data-group="' + index + '" title="Remove this reserve">&times;</button>';
        }
        html += "</div>";
      } else {
        html += '<div class="reserve-title">' + escapeHtml(group.label || "Main Reserve") + "</div>";
      }
    } else {
      if (!secondaryHeadingDone) {
        html += '<div class="reserve-title">' + (secondaryCount > 1 ? "Secondary Reserves" : "Secondary Reserve") + "</div>";
        secondaryHeadingDone = true;
      }
      html += '<div class="reserve-section reserve-section-secondary">';
      if (editable) {
        html += '<button type="button" class="reserve-remove-group" data-group="' + index + '" title="Remove this reserve">&times;</button>';
      }
    }

    html += '<div class="reserve-items' + (editable ? " reserve-drop" : "") + '" data-group="' + index + '">';
    if (group.kind === "secondary") {
      html += renderZoneBadge(group.zone, index, editable);
    }
    html += renderReserveItemsHtml(group, index, editable);
    html += "</div></div>";
  });

  html += "</div>";
  return html;
}

function getLevelRows(level, editable) {
  const filledRows = Math.ceil(trimLevel(level).length / PATROL_COLS);
  if (!editable) {
    return filledRows;
  }
  return Math.min(PATROL_MAX_ROWS, Math.max(1, filledRows + 1));
}

function renderPatrolHtml(patrol, patrolIndex, options = {}) {
  const editable = !!options.editable;
  const icon = getPatrolIconSrc(patrol.color);
  let html = '<div class="patrol-card patrol-' + escapeHtml(patrol.color) + '" data-patrol="' + patrolIndex + '">';

  html += '<div class="patrol-bar">';
  html += '<span class="patrol-bar-icon">' + (icon ? '<img src="' + escapeHtml(icon) + '" alt="">' : "") + "</span>";
  if (editable) {
    html += '<select class="patrol-color-select" data-patrol="' + patrolIndex + '" aria-label="Patrol color">';
    PATROL_COLOR_OPTIONS.forEach((option) => {
      html += '<option value="' + option.key + '"' + (option.key === patrol.color ? " selected" : "") + ">" + option.label + "</option>";
    });
    html += "</select>";
    html += '<span class="patrol-bar-max"><input type="number" min="1" max="9" class="patrol-max-input" value="' +
      patrol.max + '" data-patrol="' + patrolIndex + '" aria-label="Maximum patrols"> max.</span>';
    html += '<button type="button" class="patrol-remove" data-patrol="' + patrolIndex + '" title="Delete patrol">&times;</button>';
  } else {
    html += '<span class="patrol-bar-name">' + escapeHtml(getPatrolColorLabel(patrol.color)) + "</span>";
    html += '<span class="patrol-bar-max">' + patrol.max + " max.</span>";
  }
  html += "</div>";

  html += '<div class="patrol-levels">';
  ALERT_LEVELS.forEach((levelKey) => {
    const level = patrol.levels[levelKey] || [];
    const rows = getLevelRows(level, editable);
    html += '<div class="patrol-level patrol-level-' + levelKey + '" title="' +
      levelKey.charAt(0).toUpperCase() + levelKey.slice(1) + ' Alert Level">';
    html += '<div class="patrol-grid">';
    for (let slot = 0; slot < rows * PATROL_COLS; slot += 1) {
      const token = level[slot] || null;
      if (editable) {
        html += '<div class="patrol-slot' + (token ? " filled" : "") + '" data-patrol="' + patrolIndex +
          '" data-level="' + levelKey + '" data-slot="' + slot + '">';
        if (token) {
          html += '<span class="hz-token hz-draggable" data-origin="patrol" data-patrol="' + patrolIndex +
            '" data-level="' + levelKey + '" data-slot="' + slot + '" data-asset-id="' + escapeHtml(token.assetId || "") + '">' +
            tokenImgHtml(token) + '<button type="button" class="hz-remove" title="Remove">&times;</button></span>';
        }
        html += "</div>";
      } else {
        html += '<div class="patrol-slot' + (token ? " filled" : " empty") + '">' + (token ? tokenImgHtml(token) : "") + "</div>";
      }
    }
    html += "</div>";
    html += '<div class="patrol-level-point"></div>';
    html += "</div>";
  });
  html += "</div></div>";
  return html;
}

/* ---- editor rendering ----------------------------------------------------- */

const ENEMY_TRAYS = [
  { tray: "#reserveTray", search: "#reserveTraySearch" },
  { tray: "#patrolTray", search: "#patrolTraySearch" }
];

function renderEnemyTrays() {
  ENEMY_TRAYS.forEach((t) => renderEnemyTray($(t.tray), ($(t.search).val() || "").trim().toLowerCase()));
}

function renderEnemyTray($tray, needle) {
  if (!$tray.length) {
    return;
  }
  const assets = getEnemyTrayAssets().filter((asset) => {
    if (!needle) {
      return true;
    }
    return (asset.canonicalName || "").toLowerCase().includes(needle) || asset.label.toLowerCase().includes(needle);
  });

  let html = "";
  assets.forEach((asset) => {
    const name = asset.canonicalName || asset.label;
    html += '<span class="hz-token hz-draggable tray-token" data-origin="tray" data-asset-id="' + escapeHtml(asset.id) +
      '" title="' + escapeHtml(name) + '"><img class="hz-token-img" src="' + escapeHtml(asset.src) + '" alt="' + escapeHtml(name) + '" draggable="false"></span>';
  });
  if (!assets.length) {
    html = '<div class="tray-empty">No enemy art matches.</div>';
  }
  $tray.html(html);
  bindHostileDraggables($tray);
}

function renderHostiles() {
  const $reserve = $("#reserveEditor");
  const $patrols = $("#patrolsContainer");
  if (!$reserve.length) {
    return;
  }

  $reserve.html(renderReserveBoxHtml(hostileState.reserves, { editable: true }));
  // side panel: read-only, book-style preview; editing happens in the modal
  $("#reserveSummary").html(renderReserveBoxHtml(hostileState.reserves, { editable: false }) ||
    '<div class="panel-empty">No enemies in reserve yet. Click to add some.</div>');

  let patrolHtml = "";
  hostileState.patrols.forEach((patrol, index) => {
    patrolHtml += renderPatrolHtml(patrol, index, { editable: true });
  });
  if (!hostileState.patrols.length) {
    patrolHtml = '<div class="panel-empty">No patrols. Patrols walk the blue / yellow paths you paint on the map.</div>';
  }
  $patrols.html(patrolHtml);
  $("#btnAddPatrol").prop("disabled", hostileState.patrols.length >= MAX_PATROLS);

  // side panel: read-only, book-style preview; editing happens in the modal
  let summaryHtml = "";
  hostileState.patrols.forEach((patrol, index) => {
    summaryHtml += renderPatrolHtml(patrol, index, { editable: false });
  });
  $("#patrolSummary").html(summaryHtml ||
    '<div class="panel-empty">No patrols yet. Patrols walk the blue / yellow paths painted on the map.</div>');

  bindHostileDraggables($reserve);
  bindHostileDraggables($patrols);
  bindHostileDroppables();
}

/* ---- drag & drop ---------------------------------------------------------- */

function bindHostileDraggables($scope) {
  $scope.find(".hz-draggable").draggable({
    helper: function () {
      const $img = $(this).find("img").first().clone();
      return $('<div class="hz-drag-helper"></div>').append($img);
    },
    appendTo: "body",
    zIndex: 10050,
    cursorAt: { left: 18, top: 18 },
    distance: 4,
    start: function () {
      hostileDragHandled = false;
      $("body").addClass("hz-dragging");
    },
    stop: function () {
      $("body").removeClass("hz-dragging");
      const origin = readDragOrigin($(this));
      if (!hostileDragHandled && origin && origin.kind !== "tray") {
        const name = getTokenName(getTokenAtOrigin(origin)) || "enemy";
        removeTokenAtOrigin(origin);
        showToast("Removed " + name + ". Undo with Ctrl+Z.", 1800);
        deferCommitHostiles();
      }
    }
  });
}

function bindHostileDroppables() {
  const accept = function ($draggable) {
    if ($draggable.hasClass("hz-draggable")) {
      return true;
    }
    return $draggable.hasClass("tool-element") && $draggable.attr("data-category") === "enemies";
  };

  $("#patrolsContainer .patrol-slot").droppable({
    accept,
    tolerance: "pointer",
    hoverClass: "drop-hover",
    greedy: true,
    drop: function (event, ui) {
      hostileDragHandled = true;
      const $slot = $(this);
      handlePatrolDrop(
        { patrol: +$slot.attr("data-patrol"), level: $slot.attr("data-level"), slot: +$slot.attr("data-slot") },
        ui.draggable,
        event.ctrlKey || event.metaKey
      );
    }
  });

  $("#reserveEditor .reserve-drop").droppable({
    accept,
    tolerance: "pointer",
    hoverClass: "drop-hover",
    greedy: true,
    drop: function (event, ui) {
      hostileDragHandled = true;
      handleReserveDrop(+$(this).attr("data-group"), ui.draggable, event.ctrlKey || event.metaKey);
    }
  });
}

function readDragOrigin($draggable) {
  if ($draggable.hasClass("tool-element")) {
    return { kind: "tray", assetId: $draggable.attr("data-asset-id") };
  }
  const kind = $draggable.attr("data-origin");
  if (kind === "patrol") {
    return {
      kind,
      patrol: +$draggable.attr("data-patrol"),
      level: $draggable.attr("data-level"),
      slot: +$draggable.attr("data-slot")
    };
  }
  if (kind === "reserve") {
    return { kind, group: +$draggable.attr("data-group"), item: +$draggable.attr("data-item") };
  }
  return { kind: "tray", assetId: $draggable.attr("data-asset-id") };
}

function getTokenAtOrigin(origin) {
  if (origin.kind === "patrol") {
    return hostileState.patrols[origin.patrol]?.levels[origin.level]?.[origin.slot] || null;
  }
  if (origin.kind === "reserve") {
    return hostileState.reserves[origin.group]?.items[origin.item] || null;
  }
  return origin.assetId ? makeTokenRef(origin.assetId) : null;
}

function removeTokenAtOrigin(origin) {
  if (origin.kind === "patrol") {
    const level = hostileState.patrols[origin.patrol]?.levels[origin.level];
    if (level) {
      level[origin.slot] = null;
    }
  } else if (origin.kind === "reserve") {
    const group = hostileState.reserves[origin.group];
    if (group) {
      group.items.splice(origin.item, 1);
    }
  }
}

function handlePatrolDrop(target, $draggable, copy) {
  const origin = readDragOrigin($draggable);
  const source = getTokenAtOrigin(origin);
  const level = hostileState.patrols[target.patrol]?.levels[target.level];
  if (!source || !level) {
    return;
  }

  while (level.length <= target.slot) {
    level.push(null);
  }

  const incoming = { assetId: source.assetId, src: source.src };

  if (origin.kind === "patrol") {
    const sameSlot = origin.patrol === target.patrol && origin.level === target.level && origin.slot === target.slot;
    if (sameSlot) {
      return;
    }
    const displaced = level[target.slot];
    level[target.slot] = incoming;
    if (!copy) {
      // swap: the token that was in the target slot moves to the origin slot
      hostileState.patrols[origin.patrol].levels[origin.level][origin.slot] = displaced || null;
    }
  } else {
    level[target.slot] = incoming;
  }
  deferCommitHostiles();
}

function addTokenToReserve(group, token, qty) {
  const existing = group.items.find((item) => item.assetId && item.assetId === token.assetId) ||
    group.items.find((item) => !item.assetId && item.src === token.src);
  if (existing) {
    existing.qty = Math.min(99, existing.qty + qty);
  } else {
    group.items.push({ assetId: token.assetId, src: token.src, qty });
  }
}

function handleReserveDrop(groupIndex, $draggable, copy) {
  const origin = readDragOrigin($draggable);
  const source = getTokenAtOrigin(origin);
  const group = hostileState.reserves[groupIndex];
  if (!source || !group) {
    return;
  }

  if (origin.kind === "reserve") {
    if (origin.group === groupIndex) {
      return;
    }
    const qty = source.qty || 1;
    if (!copy) {
      removeTokenAtOrigin(origin);
    }
    addTokenToReserve(group, source, qty);
  } else {
    addTokenToReserve(group, source, 1);
  }
  deferCommitHostiles();
}

/* ---- wiring --------------------------------------------------------------- */

function initHostilesUI() {
  ENEMY_TRAYS.forEach((t) => {
    $(t.search).on("input", function () {
      renderEnemyTray($(t.tray), ($(this).val() || "").trim().toLowerCase());
    });
  });

  $("#btnEditPatrols, #patrolSummary").on("click", openPatrolEditor);
  $("#btnEditReserves, #reserveSummary").on("click", openReserveEditor);
  $("#btnCloseReserves").on("click", closeReserveEditor);
  $("#reserveModal").on("mousedown", function (event) {
    if (event.target.id === "reserveModal") {
      closeReserveEditor();
    }
  });
  $("#btnClosePatrols").on("click", closePatrolEditor);
  $("#patrolModal").on("mousedown", function (event) {
    if (event.target.id === "patrolModal") {
      closePatrolEditor();
    }
  });

  $("#btnAddPatrol").on("click", function () {
    if (hostileState.patrols.length >= MAX_PATROLS) {
      return;
    }
    const used = new Set(hostileState.patrols.map((p) => p.color));
    const color = (PATROL_COLOR_OPTIONS.find((o) => !used.has(o.key)) || PATROL_COLOR_OPTIONS[0]).key;
    hostileState.patrols.push(createEmptyPatrol(color));
    commitHostiles();
  });

  $("#btnAddMainReserve").on("click", function () {
    hostileState.reserves.splice(
      hostileState.reserves.filter((g) => g.kind === "main").length,
      0,
      { kind: "main", label: "Main Reserve", zone: "", items: [] }
    );
    commitHostiles();
  });

  $("#btnAddSecondaryReserve").on("click", function () {
    const usedZones = new Set(hostileState.reserves.map((g) => g.zone));
    const zone = RESERVE_ZONE_LETTERS.split("").find((letter) => !usedZones.has(letter)) || "";
    hostileState.reserves.push({ kind: "secondary", label: "Secondary Reserve", zone, items: [] });
    commitHostiles();
  });

  const $panel = $("#reserveModal, #patrolModal");

  $panel.on("click", ".hz-remove", function (event) {
    event.stopPropagation();
    const origin = readDragOrigin($(this).closest(".hz-token"));
    removeTokenAtOrigin(origin);
    commitHostiles();
  });

  $panel.on("click", ".patrol-remove", function () {
    hostileState.patrols.splice(+$(this).attr("data-patrol"), 1);
    commitHostiles();
  });

  $panel.on("click", ".reserve-remove-group", function () {
    hostileState.reserves.splice(+$(this).attr("data-group"), 1);
    if (!hostileState.reserves.some((g) => g.kind === "main")) {
      hostileState.reserves.unshift(createDefaultReserves()[0]);
    }
    commitHostiles();
  });

  // Value edits update the model in place without a re-render so the input
  // keeps focus; scheduleCommit is triggered by app.js' delegated input handler.
  $panel.on("input change", ".reserve-qty-input", function () {
    const item = hostileState.reserves[+$(this).attr("data-group")]?.items[+$(this).attr("data-item")];
    if (item) {
      item.qty = Math.max(1, Math.min(99, parseInt($(this).val(), 10) || 1));
    }
  });
  $panel.on("change", ".reserve-qty-input", renderHostiles);

  $panel.on("input", ".reserve-zone-input", function () {
    const group = hostileState.reserves[+$(this).attr("data-group")];
    if (group) {
      group.zone = ($(this).val() || "").toUpperCase();
      $(this).val(group.zone);
    }
  });

  $panel.on("input", ".reserve-label-input", function () {
    const group = hostileState.reserves[+$(this).attr("data-group")];
    if (group) {
      group.label = $(this).val() || "";
    }
  });

  $panel.on("input change", ".patrol-max-input", function () {
    const patrol = hostileState.patrols[+$(this).attr("data-patrol")];
    if (patrol) {
      patrol.max = Math.max(1, Math.min(9, parseInt($(this).val(), 10) || 1));
    }
  });

  $panel.on("change", ".patrol-color-select", function () {
    const patrol = hostileState.patrols[+$(this).attr("data-patrol")];
    if (patrol) {
      patrol.color = $(this).val();
      commitHostiles();
    }
  });

  renderEnemyTrays();
  resetHostiles();
}

function openPatrolEditor() {
  if (!hostileState.patrols.length) {
    hostileState.patrols.push(createEmptyPatrol("blue"));
    commitHostiles();
  }
  $("#patrolModal").removeClass("hidden").attr("aria-hidden", "false");
}

function closePatrolEditor() {
  $("#patrolModal").addClass("hidden").attr("aria-hidden", "true");
}

function isPatrolEditorOpen() {
  return !$("#patrolModal").hasClass("hidden");
}

function openReserveEditor() {
  $("#reserveModal").removeClass("hidden").attr("aria-hidden", "false");
  $("#reserveTraySearch").trigger("focus");
}

function closeReserveEditor() {
  $("#reserveModal").addClass("hidden").attr("aria-hidden", "true");
}

function isReserveEditorOpen() {
  return !$("#reserveModal").hasClass("hidden");
}
