/* ============================================================================
 * Quest Book export: lays the quest out as Quest Book pages and prints them.
 *
 * Why print instead of html2canvas/html2pdf: the editor runs from file://, and
 * Chrome treats every local image as cross-origin for <canvas>, so any canvas
 * snapshot containing game art is tainted and cannot be exported. Printing real
 * DOM pages has no such restriction and keeps text vector-sharp. The user picks
 * "Save as PDF" in the print dialog.
 *
 * Pages are fixed US-Letter boxes (8.5in x 11in). Content is a list of blocks
 * flowed greedily into two columns per page; a block that does not fit moves
 * to the next column / a continuation page. Layout mirrors the Quest Book:
 *
 *   page 1 (briefing)  chapter running head, quest title, intro (drop cap),
 *                      reserves box, patrol bars, objectives
 *   page 2 (map)       quest running head, map, then
 *                      left: map-tile plates + named enemy cards
 *                      right: component list + special rules
 * ========================================================================= */

const QB_PAGE_W = 816;
const QB_PAGE_H = 1056;
const QB_MAP_MAX_H = 520;
// Content box inside the page margins (see .qb-content in editor.css).
const QB_CONTENT_W = QB_PAGE_W - 2 * 62;
const QB_CONTENT_H = QB_PAGE_H - 88 - 84;
// Tried in order until the quest fits on QB_TARGET_PAGES pages. Each step
// shrinks all page content (text, cards, boxes) and caps the map lower.
const QB_TARGET_PAGES = 2;
const QB_FIT_STEPS = [
  { scale: 1, mapMaxH: 520 },
  { scale: 0.94, mapMaxH: 470 },
  { scale: 0.88, mapMaxH: 430 },
  { scale: 0.82, mapMaxH: 400 },
  { scale: 0.76, mapMaxH: 370 },
  { scale: 0.7, mapMaxH: 340 }
];
const QB_COMPONENT_CELL_PX = 24;
const QB_TILE_PLATE_CELL_PX = 6.5;
const QB_COMPONENT_EXCLUDED = new Set(["maptiles", "maptilenumbers", "heroes", "entrancepatrolarrows"]);

/* ---- small helpers -------------------------------------------------------- */

function qbBlock(html, className) {
  return $('<div class="qb-block ' + (className || "") + '"></div>').html(html);
}

function qbOrnament() {
  return qbBlock('<div class="qb-ornament"><span></span></div>', "qb-block-ornament");
}

function qbRichBlocks(html, className) {
  // Split rich text into top-level paragraphs so long sections can break
  // between columns instead of overflowing.
  const $tmp = $("<div></div>").html(html || "");
  const blocks = [];
  $tmp.children().each(function () {
    const text = ($(this).text() || "").replace(/ /g, " ").trim();
    if (!text && !$(this).find("img").length) {
      return;
    }
    blocks.push(qbBlock(this.outerHTML, "qb-rich " + (className || "")));
  });
  if (!blocks.length && $tmp.text().trim()) {
    blocks.push(qbBlock("<p>" + escapeHtml($tmp.text().trim()) + "</p>", "qb-rich " + (className || "")));
  }
  return blocks;
}

function qbHasText(html) {
  return !!$("<div></div>").html(html || "").text().replace(/ /g, " ").trim();
}

function qbApplyDropCap($block) {
  const root = $block.find("p, li, h1, h2, h3").get(0) || $block.get(0);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.nodeValue.trim()) {
    node = walker.nextNode();
  }
  if (!node) {
    return;
  }
  const value = node.nodeValue;
  const idx = value.search(/\S/);
  const letter = value.charAt(idx);
  if (!/[A-Za-z0-9]/.test(letter)) {
    return;
  }
  const before = document.createTextNode(value.slice(0, idx));
  const cap = document.createElement("span");
  cap.className = "qb-dropcap";
  cap.textContent = letter;
  const after = document.createTextNode(value.slice(idx + 1));
  const parent = node.parentNode;
  parent.insertBefore(before, node);
  parent.insertBefore(cap, node);
  parent.insertBefore(after, node);
  parent.removeChild(node);
}

// Heading + first paragraph travel together (keep-with-next).
function qbObjectiveBlocks(kindLabel, subtitle, html) {
  const head = '<div class="qb-h2">' + escapeHtml(kindLabel) + "</div>" +
    (subtitle ? '<div class="qb-h3">' + escapeHtml(subtitle) + "</div>" : "");
  const body = qbRichBlocks(html, "qb-objective-text");
  if (!body.length) {
    return [qbBlock(head, "qb-objective")];
  }
  const first = body.shift();
  return [qbBlock(head + first.html(), "qb-objective qb-rich qb-objective-text")].concat(body);
}

/* ---- data gathering ------------------------------------------------------- */

function qbCollectComponents() {
  const groups = new Map();
  const categoryOrder = {};
  assetManifest.categories.forEach((c) => { categoryOrder[c.key] = c.order; });

  $("#mapElements .map-element").each(function () {
    const assetId = $(this).attr("data-asset-id");
    const asset = assetId ? findAssetById(assetId) : null;
    const category = asset ? asset.category : $(this).attr("data-category");
    if (!asset || QB_COMPONENT_EXCLUDED.has(category) || asset.type === "tile") {
      return;
    }
    const key = asset.limitGroup || asset.canonicalName || asset.id;
    if (!groups.has(key)) {
      groups.set(key, {
        name: asset.canonicalName || asset.label,
        asset,
        count: 0,
        order: categoryOrder[category] || 999
      });
    }
    groups.get(key).count += 1;
  });

  return Array.from(groups.values()).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function qbCollectTiles() {
  const tiles = [];
  const seen = new Set();
  $("#mapElements .map-element.tile-element").each(function () {
    const assetId = $(this).attr("data-asset-id") || "";
    const match = /^maptiles\/(\d+[A-Za-z])/.exec(assetId);
    if (!match) {
      return;
    }
    const face = match[1].toUpperCase();
    if (seen.has(face)) {
      return;
    }
    seen.add(face);
    const cols = parseInt($(this).attr("data-grid-cols"), 10) || 1;
    const rows = parseInt($(this).attr("data-grid-rows"), 10) || 1;
    tiles.push({ face, cols, rows, plate: findAssetById("maptilenumbers/" + face) });
  });
  return tiles.sort((a, b) => b.cols * b.rows - a.cols * a.rows || a.face.localeCompare(b.face, undefined, { numeric: true }));
}

/* ---- blocks --------------------------------------------------------------- */

// One block per row of three, so a long component list can break across
// columns and pages instead of being one tall, unsplittable block.
const QB_COMPONENTS_PER_ROW = 3;

function qbComponentBlocks(components) {
  const blocks = [];
  for (let i = 0; i < components.length; i += QB_COMPONENTS_PER_ROW) {
    blocks.push(qbComponentRowBlock(components.slice(i, i + QB_COMPONENTS_PER_ROW)));
  }
  return blocks;
}

function qbComponentRowBlock(components) {
  let html = '<div class="qb-components">';
  components.forEach((c) => {
    const a = c.asset;
    const ratio = a.sourceWidth && a.sourceHeight ? a.sourceWidth / a.sourceHeight : a.gridCols / a.gridRows;
    let h = Math.min(56, Math.max(26, a.gridRows * QB_COMPONENT_CELL_PX));
    let w = h * ratio;
    if (w > 92) {
      w = 92;
      h = w / ratio;
    }
    html += '<div class="qb-comp"><div class="qb-comp-name">' + escapeHtml(c.name) + "</div>" +
      '<div class="qb-comp-body"><img src="' + escapeHtml(a.src) + '" style="width:' + Math.round(w) + "px;height:" +
      Math.round(h) + 'px" alt=""><span class="qb-comp-qty">x' + c.count + "</span></div></div>";
  });
  html += "</div>";
  return qbBlock(html, "qb-block-components");
}

function qbTileBlock(tiles) {
  if (!tiles.length) {
    return null;
  }
  let html = '<div class="qb-tiles">';
  tiles.forEach((t) => {
    const w = Math.max(26, Math.round(t.cols * QB_TILE_PLATE_CELL_PX));
    const h = Math.max(26, Math.round(t.rows * QB_TILE_PLATE_CELL_PX));
    const size = "width:" + w + "px;height:" + h + "px;";
    if (t.plate) {
      html += '<img class="qb-tile-plate" src="' + escapeHtml(t.plate.src) + '" style="' + size + '" alt="' + t.face + '">';
    } else {
      html += '<span class="qb-tile-plate qb-tile-plate-text" style="' + size + "font-size:" +
        Math.max(11, Math.round(Math.min(w, h) / 3)) + 'px">' + t.face + "</span>";
    }
  });
  html += "</div>";
  return qbBlock(html, "qb-block-tiles");
}

function qbBuildStaticMap(maxW, maxH) {
  const bounds = getMapOccupancyBounds();
  if (!bounds) {
    return null;
  }
  const offX = bounds.minCol * cellSize;
  const offY = bounds.minRow * cellSize;
  const w = (bounds.maxColExclusive - bounds.minCol) * cellSize;
  const h = (bounds.maxRowExclusive - bounds.minRow) * cellSize;
  const scale = Math.min(maxW / w, maxH / h, 1.4);

  const $inner = $('<div class="qb-map-inner"></div>').css({
    width: w + "px",
    height: h + "px",
    transform: "scale(" + scale + ")"
  });

  $("#mapElements .map-element").each(function () {
    const $src = $(this);
    const pos = getMapElementPosition($src);
    const $clone = $src.clone(false);
    $clone.find(".map-element-controls").remove();
    $clone.removeClass("selected");
    $clone.css({ left: pos.left - offX + "px", top: pos.top - offY + "px" });
    $inner.append($clone);
  });

  const grid = getGridState();
  for (let row = bounds.minRow; row < bounds.maxRowExclusive; row += 1) {
    for (let col = bounds.minCol; col < bounds.maxColExclusive; col += 1) {
      const color = grid[row]?.[col];
      if (!color) {
        continue;
      }
      $inner.append($('<div class="qb-path path-' + color + '"></div>').css({
        left: (col - bounds.minCol) * cellSize + "px",
        top: (row - bounds.minRow) * cellSize + "px",
        width: cellSize + "px",
        height: cellSize + "px"
      }));
    }
  }

  return $('<div class="qb-map"></div>')
    .css({ width: Math.round(w * scale) + "px", height: Math.round(h * scale) + "px" })
    .append($inner);
}

function qbSpecialRulesBlocks(scenario) {
  const blocks = [];
  const enemyRules = [];
  (scenario.namedEnemies || []).forEach((enemy) => {
    parseNamedEnemyRules(enemy).forEach((rule) => enemyRules.push(rule));
  });
  const hasText = qbHasText(scenario.text.specialRules);
  if (!enemyRules.length && !hasText) {
    return blocks;
  }

  let first = '<div class="qb-h2">Special Rules</div>';
  const rest = [];
  enemyRules.forEach((rule) => {
    rest.push(qbBlock('<div class="qb-rule"><div class="qb-rule-name">&bull; ' + escapeHtml(rule.name) + "</div>" +
      (rule.text ? '<div class="qb-rule-text">' + escapeHtml(rule.text) + "</div>" : "") + "</div>", "qb-rich"));
  });
  rest.push(...qbRichBlocks(scenario.text.specialRules, "qb-rules-text"));

  if (rest.length) {
    first += rest.shift().html();
  }
  blocks.push(qbBlock(first, "qb-rich qb-special-rules"));
  return blocks.concat(rest);
}

/* ---- pagination ----------------------------------------------------------- */

function qbCreatePage(ctx, runningHead) {
  const index = ctx.pages.length;
  const side = index % 2 === 0 ? "left" : "right";
  const $page = $('<div class="qb-page qb-page-' + side + '"></div>');
  $page.append($('<div class="qb-running"></div>').text(runningHead || ""));
  const $content = $('<div class="qb-content"></div>');
  // The scaler lays content out in a larger box and scales it down, so a
  // smaller scale fits more per column. scrollHeight is measured in the
  // unscaled box, so pagination stays correct at any scale.
  const scale = ctx.scale || 1;
  const $scaler = $('<div class="qb-scaler"></div>').css({
    width: QB_CONTENT_W / scale + "px",
    height: QB_CONTENT_H / scale + "px",
    transform: "scale(" + scale + ")"
  });
  const $top = $('<div class="qb-top"></div>');
  const $cols = $('<div class="qb-columns"><div class="qb-col"></div><div class="qb-col"></div></div>');
  $scaler.append($top, $cols);
  $content.append($scaler);
  $page.append($content);
  $page.append($('<div class="qb-folio"></div>').text(String(index + 1)));
  ctx.$stage.append($page);
  const page = { $page, $top, cols: $cols.children().toArray().map((el) => $(el)), colIndex: 0, runningHead };
  ctx.pages.push(page);
  return page;
}

// Columns are overflow:visible (the tilted relic card may poke into the
// gutter), and Chrome then reports scrollHeight == clientHeight, so measure
// where the last block actually ends. .qb-col is position:relative, making it
// the blocks' offsetParent.
function qbOverflows($col) {
  const col = $col[0];
  const last = col.lastElementChild;
  if (!last) {
    return false;
  }
  return last.offsetTop + last.offsetHeight > col.clientHeight + 1;
}

// Append blocks into one column; return the blocks that did not fit.
// allowOversize=false is used when back-filling space on an earlier page:
// there, a block that does not fit is never kept.
function qbFillColumn($col, blocks, allowOversize = true) {
  const remaining = blocks.slice();
  while (remaining.length) {
    const $block = remaining[0];
    $col.append($block);
    if (qbOverflows($col) && ($col.children().length > 1 || !allowOversize)) {
      $block.detach();
      break;
    }
    remaining.shift();
    if (qbOverflows($col)) {
      // a single oversized block: keep it alone here, carry on elsewhere
      break;
    }
  }
  return remaining;
}

// Sequential flow: left column, right column, then continuation pages.
function qbFlow(ctx, page, blocks, runningHead) {
  let remaining = blocks.filter(Boolean);
  let current = page;
  let guard = 0;
  while (remaining.length && guard < 60) {
    guard += 1;
    if (current.colIndex > 1) {
      current = qbCreatePage(ctx, runningHead);
    }
    remaining = qbFillColumn(current.cols[current.colIndex], remaining);
    if (remaining.length) {
      current.colIndex += 1;
    }
  }
  return current;
}

function qbBuildPages(scenario, $stage, fit) {
  const step = fit || QB_FIT_STEPS[0];
  const ctx = { $stage, pages: [], scale: step.scale };
  const title = scenario.meta.title || "Untitled Quest";
  const chapter = scenario.meta.chapter || "OrcQuest Warpath";
  const questLabel = scenario.meta.questLabel || title;

  /* page 1 - briefing */
  const briefing = qbCreatePage(ctx, chapter);
  briefing.$top.append(
    '<div class="qb-title">' + escapeHtml(title) + "</div>" +
    (scenario.meta.questLabel && scenario.meta.questLabel !== title
      ? '<div class="qb-subtitle">' + escapeHtml(scenario.meta.questLabel) + "</div>" : "")
  );

  const briefingBlocks = [];
  const intro = qbRichBlocks(scenario.text.intro, "qb-intro");
  if (intro.length) {
    qbApplyDropCap(intro[0]);
    briefingBlocks.push(...intro, qbOrnament());
  }

  const reserveHtml = renderReserveBoxHtml(scenario.hostiles.reserves || [], { editable: false });
  if (reserveHtml) {
    briefingBlocks.push(qbBlock(reserveHtml, "qb-block-reserve"));
  }
  (scenario.hostiles.patrols || []).forEach((patrol, i) => {
    briefingBlocks.push(qbBlock(renderPatrolHtml(patrol, i, { editable: false }), "qb-block-patrol"));
  });
  if (reserveHtml || (scenario.hostiles.patrols || []).length) {
    briefingBlocks.push(qbOrnament());
  }

  if (scenario.meta.mainObjectiveTitle || qbHasText(scenario.text.mainObjective)) {
    briefingBlocks.push(...qbObjectiveBlocks("Main Objective", scenario.meta.mainObjectiveTitle, scenario.text.mainObjective));
  }
  (scenario.objectives?.additional || []).forEach((objective) => {
    const label = objective.kind === "optional" ? "Optional Objective" : "Secondary Objective";
    briefingBlocks.push(...qbObjectiveBlocks(label, objective.title, objective.content));
  });
  const briefingEnd = qbFlow(ctx, briefing, briefingBlocks, chapter);

  /* page 2 - map & components: always a fresh page, like the book's spreads */
  const mapPage = qbCreatePage(ctx, questLabel);
  // the map lives inside the scaler, so express its limits in unscaled px
  const $map = qbBuildStaticMap((QB_CONTENT_W - 40) / step.scale, step.mapMaxH / step.scale);
  if ($map) {
    mapPage.$top.append($map);
  } else {
    mapPage.$top.append('<div class="qb-map-empty">The map is empty.</div>');
  }

  const left = [qbTileBlock(qbCollectTiles())];
  (scenario.namedEnemies || []).forEach((enemy) => {
    left.push(qbBlock(renderNamedEnemyCardHtml(enemy), "qb-block-enemy"));
  });
  const right = qbComponentBlocks(qbCollectComponents());
  const rules = qbSpecialRulesBlocks(scenario);

  const leftRemaining = qbFillColumn(mapPage.cols[0], left.filter(Boolean));
  const rightRemaining = qbFillColumn(mapPage.cols[1], right.filter(Boolean));
  let overflow = leftRemaining.concat(rightRemaining, rules);
  // Special rules (and anything that did not fit) go into free space: first
  // under the map page's columns, then the end of the briefing (usually its
  // second column), and only then onto a new page - most quests stay on two.
  const backfill = [mapPage.cols[0], mapPage.cols[1]];
  for (let ci = briefingEnd.colIndex; ci < 2; ci += 1) {
    backfill.push(briefingEnd.cols[ci]);
  }
  backfill.forEach(($col) => {
    if (overflow.length) {
      overflow = qbFillColumn($col, overflow, false);
    }
  });
  if (overflow.length) {
    const cont = qbCreatePage(ctx, questLabel);
    qbFlow(ctx, cont, overflow, questLabel);
  }

  return ctx.pages;
}

/* ---- preview + print ------------------------------------------------------ */

function waitForImages($root) {
  const pending = $root.find("img").toArray().filter((img) => !img.complete);
  return Promise.all(pending.map((img) => new Promise((resolve) => {
    img.addEventListener("load", resolve, { once: true });
    img.addEventListener("error", resolve, { once: true });
  })));
}

async function openQuestPrintPreview() {
  flushPendingCommit();
  clearSelection();
  const scenario = collectScenarioData();
  const $preview = $("#printPreview");
  const $stage = $("#printStage");
  $stage.empty();
  $preview.removeClass("hidden").attr("aria-hidden", "false");
  $("body").addClass("print-preview-open");

  try {
    if (document.fonts && document.fonts.load) {
      await Promise.all([
        document.fonts.load('32px "Metal Mania"'),
        document.fonts.load('bold 14px "Noticia Text"'),
        document.fonts.load('14px "Noticia Text"')
      ]);
      await document.fonts.ready;
    }
    // Shrink step by step until the quest fits the target page count; if even
    // the smallest step overflows, keep that (fewest pages) result.
    let pages = [];
    for (const step of QB_FIT_STEPS) {
      $stage.empty();
      pages = qbBuildPages(scenario, $stage, step);
      if (pages.length <= QB_TARGET_PAGES) {
        break;
      }
    }
    await waitForImages($stage);
    $("#printPageCount").text(pages.length + (pages.length === 1 ? " page" : " pages"));
  } catch (error) {
    console.error(error);
    showToast("Could not build the quest pages: " + error.message, 6000);
  }
}

function closeQuestPrintPreview() {
  $("#printPreview").addClass("hidden").attr("aria-hidden", "true");
  $("body").removeClass("print-preview-open");
  $("#printStage").empty();
}

function printQuestBook() {
  const title = ($("#scenarioTitle").val() || "").trim() || "orcquest_quest";
  const previousTitle = document.title;
  // Chrome/Edge use document.title as the default "Save as PDF" file name.
  document.title = title;
  const restore = () => {
    document.title = previousTitle;
    window.removeEventListener("afterprint", restore);
  };
  window.addEventListener("afterprint", restore);
  window.print();
}

function initQuestPdfUI() {
  $("#btnDownloadPdf").on("click", openQuestPrintPreview);
  $("#btnPrintQuest").on("click", printQuestBook);
  $("#btnClosePrintPreview").on("click", closeQuestPrintPreview);
}
