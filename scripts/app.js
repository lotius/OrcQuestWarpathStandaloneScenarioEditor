const DEFAULT_VISIBILITY = "private";
const editors = {};
const assetManifest = window.ORCQUEST_ASSETS || { categories: [], assets: [] };

const GRID_COLS = 40;
const GRID_ROWS = 35;
const PATROL_COLORS = ["Blue", "Yellow", "Red"];

let cellSize = 30;
let currentPathColor = "blue";
let isPainting = false;
let currentZoom = 1;
let selectedElement = null;

const dragState = {
  el: null,
  startX: 0,
  startY: 0,
  origLeft: 0,
  origTop: 0
};

function updateThemeButton() {
  const theme = document.body.getAttribute("data-theme");
  const btn = document.getElementById("themeToggle");
  btn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
}

function toggleTheme() {
  const current = document.body.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  document.body.setAttribute("data-theme", next);
  updateThemeButton();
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
}

function getEditorHtml(id) {
  return editors[id] ? editors[id].root.innerHTML : "";
}

function setEditorHtml(id, html) {
  if (editors[id]) {
    editors[id].root.innerHTML = html || "";
  }
}

function getToolboxCategories() {
  return assetManifest.categories
    .filter((category) => category.includeInToolbox)
    .sort((a, b) => a.order - b.order);
}

function getAssetsForCategory(categoryKey) {
  return assetManifest.assets
    .filter((asset) => asset.category === categoryKey && asset.includeInToolbox)
    .sort((a, b) => a.label.localeCompare(b.label));
}

function renderToolbox() {
  const $toolbox = $("#toolbox");
  $toolbox.empty();

  getToolboxCategories().forEach((category) => {
    const assets = getAssetsForCategory(category.key);
    if (!assets.length) {
      return;
    }

    const $section = $('<section class="toolbox-section"></section>');
    const $header = $('<div class="toolbox-section-header"></div>');
    const $title = $('<div class="toolbox-section-title"></div>').text(category.label);
    const $count = $('<div class="toolbox-section-count"></div>').text(assets.length + " assets");
    const $grid = $('<div class="toolbox-grid"></div>');

    assets.forEach((asset) => {
      const $tool = $('<div class="tool-element"></div>');
      if (asset.type === "tile") {
        $tool.addClass("tile-tool");
      }

      $tool.attr("title", asset.label + " (" + asset.gridCols + "x" + asset.gridRows + ")");
      $tool.attr("data-type", asset.type);
      $tool.attr("data-width", asset.width);
      $tool.attr("data-height", asset.height);
      $tool.attr("data-grid-cols", asset.gridCols);
      $tool.attr("data-grid-rows", asset.gridRows);
      $tool.attr("data-asset-id", asset.id);
      $tool.attr("data-category", asset.category);
      $tool.attr("data-label", asset.label);

      const $img = $("<img>");
      $img.attr("src", asset.src);
      $img.attr("alt", asset.label);
      $tool.append($img);
      $grid.append($tool);
    });

    $header.append($title, $count);
    $section.append($header, $grid);
    $toolbox.append($section);
  });
}

function initToolboxDraggable() {
  $(".tool-element").draggable({
    helper: "clone",
    appendTo: "body",
    zIndex: 10000
  });
}

function applyCellSize() {
  $("#mapOuter").css({
    width: GRID_COLS * cellSize + "px",
    height: GRID_ROWS * cellSize + "px"
  });

  $("#pathGrid").css({
    gridTemplateColumns: "repeat(" + GRID_COLS + "," + cellSize + "px)",
    gridTemplateRows: "repeat(" + GRID_ROWS + "," + cellSize + "px)"
  });
}

function buildGrid() {
  const grid = $("#pathGrid");
  grid.empty();
  applyCellSize();

  for (let row = 0; row < GRID_ROWS; row += 1) {
    for (let col = 0; col < GRID_COLS; col += 1) {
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

  for (let row = 0; row < GRID_ROWS; row += 1) {
    const gridRow = [];

    for (let col = 0; col < GRID_COLS; col += 1) {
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
  for (let row = 0; row < GRID_ROWS; row += 1) {
    for (let col = 0; col < GRID_COLS; col += 1) {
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

function hasTileCollision($moving, left, top) {
  const moving = getElementCellsAt($moving, left, top);
  if (moving.type !== "tile") {
    return false;
  }

  const occupied = {};

  $(".map-element").each(function () {
    const $other = $(this);
    if (this === $moving[0]) {
      return;
    }

    if ($other.attr("data-type") !== "tile") {
      return;
    }

    const pos = $other.position();
    const other = getElementCellsAt($other, pos.left, pos.top);
    other.cells.forEach((cell) => {
      occupied[cell.row + "," + cell.col] = true;
    });
  });

  for (const cell of moving.cells) {
    if (occupied[cell.row + "," + cell.col]) {
      return true;
    }
  }

  return false;
}

function hasPieceCollision($moving, left, top) {
  const moving = getElementCellsAt($moving, left, top);
  if (moving.type === "tile") {
    return false;
  }

  const occupied = {};

  $(".map-element").each(function () {
    const $other = $(this);
    if (this === $moving[0]) {
      return;
    }

    if ($other.attr("data-type") === "tile") {
      return;
    }

    const pos = $other.position();
    const other = getElementCellsAt($other, pos.left, pos.top);
    other.cells.forEach((cell) => {
      occupied[cell.row + "," + cell.col] = true;
    });
  });

  for (const cell of moving.cells) {
    if (occupied[cell.row + "," + cell.col]) {
      return true;
    }
  }

  return false;
}

function finalizeDragPosition() {
  const $el = dragState.el;
  if (!$el) {
    return;
  }

  const pos = $el.position();
  if (hasTileCollision($el, pos.left, pos.top) || hasPieceCollision($el, pos.left, pos.top)) {
    $el.css({
      left: dragState.origLeft + "px",
      top: dragState.origTop + "px"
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
    dragState.startX = event.pageX;
    dragState.startY = event.pageY;

    const pos = $el.position();
    dragState.origLeft = pos.left;
    dragState.origTop = pos.top;

    event.preventDefault();
  });

  $el.on("contextmenu", function (event) {
    event.preventDefault();
    selectElement($el);

    const $img = $el.find("img").first();
    let rotation = parseInt($el.attr("data-rotation") || "0", 10);
    rotation = (rotation + 90) % 360;

    $el.attr("data-rotation", rotation);
    $img.css("transform", "rotate(" + rotation + "deg)");
  });
}

$(document).on("mousemove", function (event) {
  if (!dragState.el) {
    return;
  }

  const dx = (event.pageX - dragState.startX) / currentZoom;
  const dy = (event.pageY - dragState.startY) / currentZoom;
  const $el = dragState.el;
  const { cols, rows } = getElementGridSize($el);

  let col = Math.round((dragState.origLeft + dx) / cellSize);
  let row = Math.round((dragState.origTop + dy) / cellSize);

  const maxCol = GRID_COLS - cols;
  const maxRow = GRID_ROWS - rows;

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
  $el.css({ left: left + "px", top: top + "px" });

  const $img = $("<img>");
  $img.attr("src", imgSrc);
  $img.attr("crossorigin", "anonymous");
  if (metadata.label) {
    $img.attr("alt", metadata.label);
    $img.attr("title", metadata.label);
  }

  if (width) {
    $img.css("width", width + "px");
  }

  if (height) {
    $img.css("height", height + "px");
  }

  $img.css("transform", "rotate(" + (rotation || 0) + "deg)");
  $el.append($img);

  const $controls = $('<div class="map-element-controls"></div>');
  const $deleteButton = $('<span class="map-ctrl-btn" title="Delete">X</span>');
  $controls.append($deleteButton);
  $el.append($controls);

  $deleteButton.on("click", function (event) {
    event.stopPropagation();

    if (selectedElement && selectedElement[0] === $el[0]) {
      clearSelection();
    }

    $el.remove();
  });

  attachCustomDrag($el);
  $("#mapElements").append($el);
  return $el;
}

function collectMapElements() {
  const result = [];

  $(".map-element").each(function () {
    const $el = $(this);
    const $img = $el.find("img").first();
    const pos = $el.position();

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
      width: parseFloat($img.css("width")) || null,
      height: parseFloat($img.css("height")) || null,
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
  return {
    meta: {
      title: $("#scenarioTitle").val() || "",
      visibility: DEFAULT_VISIBILITY,
      mainObjectiveTitle: $("#mainObjectiveTitle").val() || "",
      secondaryObjectiveTitle: $("#secondaryObjectiveTitle").val() || ""
    },
    text: {
      intro: getEditorHtml("introEditor"),
      mainObjective: getEditorHtml("mainObjectiveEditor"),
      secondaryObjective: getEditorHtml("secondaryObjectiveEditor"),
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

  $("#scenarioTitle").val(scenario.meta?.title || "");
  $("#mainObjectiveTitle").val(scenario.meta?.mainObjectiveTitle || "");
  $("#secondaryObjectiveTitle").val(scenario.meta?.secondaryObjectiveTitle || "");
  setEditorHtml("introEditor", scenario.text?.intro || "");
  setEditorHtml("mainObjectiveEditor", scenario.text?.mainObjective || "");
  setEditorHtml("secondaryObjectiveEditor", scenario.text?.secondaryObjective || "");
  setEditorHtml("specialRulesEditor", scenario.text?.specialRules || "");
  loadGridState(scenario.grid || null);
  loadMapElements(scenario.mapElements || []);
  loadMainReserve(scenario.hostiles?.mainReserve || []);
  loadPatrols(scenario.hostiles?.patrols || []);
  loadNamedCharData(scenario.namedCharacter || null);
}

function newScenario() {
  $("#scenarioTitle").val("");
  $("#mainObjectiveTitle").val("");
  $("#secondaryObjectiveTitle").val("");
  setEditorHtml("introEditor", "");
  setEditorHtml("mainObjectiveEditor", "");
  setEditorHtml("secondaryObjectiveEditor", "");
  setEditorHtml("specialRulesEditor", "");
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

    addSection("Introduction", scenario.text.intro);
    addSection("Main Objective - " + (scenario.meta.mainObjectiveTitle || ""), scenario.text.mainObjective);
    addSection("Secondary Objective - " + (scenario.meta.secondaryObjectiveTitle || ""), scenario.text.secondaryObjective);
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
  initEditor("secondaryObjectiveEditor");
  initEditor("specialRulesEditor");

  renderToolbox();
  initToolboxDraggable();
  buildGrid();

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
    currentZoom = val / 100;
    $("#mapOuter").css("transform", "scale(" + currentZoom + ")");
  });

  $("#mapOuter").droppable({
    accept: ".tool-element",
    drop: function (event, ui) {
      const type = ui.draggable.data("type") || "tile";
      const img = ui.draggable.find("img").attr("src");
      const assetId = ui.draggable.data("assetId") || null;
      const category = ui.draggable.data("category") || null;
      const label = ui.draggable.data("label") || ui.draggable.find("img").attr("alt") || null;
      const gridCols = parseInt(ui.draggable.data("gridCols") || "0", 10) || null;
      const gridRows = parseInt(ui.draggable.data("gridRows") || "0", 10) || null;

      const offsetOuter = $("#mapOuter").offset();
      const dropLeft = (ui.offset.left - offsetOuter.left) / currentZoom;
      const dropTop = (ui.offset.top - offsetOuter.top) / currentZoom;

      const width = parseInt(ui.draggable.data("width") || cellSize, 10);
      const height = parseInt(ui.draggable.data("height") || cellSize, 10);

      let col = Math.round(dropLeft / cellSize);
      let row = Math.round(dropTop / cellSize);

      const cols = gridCols || Math.max(1, Math.round(width / cellSize));
      const rows = gridRows || Math.max(1, Math.round(height / cellSize));

      const maxCol = GRID_COLS - cols;
      const maxRow = GRID_ROWS - rows;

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

      if (hasTileCollision($new, left, top) || hasPieceCollision($new, left, top)) {
        alert("That space is already occupied.");
        $new.remove();
      } else {
        selectElement($new);
      }
    }
  });

  $("#mapZoomWrapper, #mapOuter").on("click", function (event) {
    if (event.target.id === "mapOuter" || event.target.id === "mapZoomWrapper") {
      clearSelection();
    }
  });

  $(document).on("keydown", function (event) {
    if (event.key === "Escape") {
      clearSelection();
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
  });

  $("#btnSaveJson").on("click", function () {
    const scenario = collectScenarioData();
    const name = scenario.meta.title || "orcquest_scenario";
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

  applyCellSize();
  $("#mapOuter").css("transform", "scale(1)");
  newScenario();
});
