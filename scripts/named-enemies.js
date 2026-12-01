/* ============================================================================
 * Named enemies: custom enemy sheets rendered like the Quest Book's cards.
 *
 * namedEnemies[] is the model; renderNamedEnemyCardHtml() produces the card
 * markup used by the right-panel list, the editor modal's live preview and the
 * PDF export. The editor works on a draft copy that is only written back on
 * Save, so Cancel never needs to undo anything.
 * ========================================================================= */

const NE_DIE_COLORS = ["white", "grey", "black"];
const NE_TIERS = ["yellow", "orange", "red"];
const NE_HEALTH_COLORS = ["yellow", "orange", "red"];
const NE_ATTACK_KINDS = [
  { key: "melee", label: "Melee" },
  { key: "ranged", label: "Ranged" },
  { key: "magic", label: "Magic" }
];
const NE_MAX_DICE = 4;
const NE_MAX_ATTACKS = 3;

let namedEnemies = [];
let namedEnemyDraft = null;
let namedEnemyEditIndex = -1;

/* ---- model ---------------------------------------------------------------- */

function makeNamedEnemyId() {
  return "ne_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function createDefaultNamedEnemy() {
  return {
    id: makeNamedEnemyId(),
    name: "Grimwald",
    title: "The Cruel",
    type: "Soldier",
    token: null,
    attacks: [{ kind: "melee", dice: ["grey"], range: "" }],
    defense: { dice: ["white", "grey"], notes: "" },
    reaction: "",
    abilities: "",
    activation: {
      die: "grey",
      yellow: "Assault",
      orange: "Assault\n+ Push 1",
      red: "Assault\n+ Stunned"
    },
    health: { value: 6, color: "orange" },
    move: 3,
    loot: "1",
    badass: 2,
    relic: { enabled: false, name: "", subtitle: "", text: "" },
    rules: ""
  };
}

function cleanDice(list) {
  return (Array.isArray(list) ? list : [])
    .filter((d) => NE_DIE_COLORS.includes(d))
    .slice(0, NE_MAX_DICE);
}

function normalizeNamedEnemy(raw) {
  const base = createDefaultNamedEnemy();
  if (!raw || typeof raw !== "object") {
    return base;
  }

  const attacks = (Array.isArray(raw.attacks) ? raw.attacks : [])
    .slice(0, NE_MAX_ATTACKS)
    .map((attack) => ({
      kind: NE_ATTACK_KINDS.some((k) => k.key === attack?.kind) ? attack.kind : "melee",
      dice: cleanDice(attack?.dice),
      range: String(attack?.range || "")
    }));

  return {
    id: raw.id || makeNamedEnemyId(),
    name: String(raw.name ?? base.name),
    title: String(raw.title ?? ""),
    type: String(raw.type ?? ""),
    token: raw.token && (raw.token.src || raw.token.assetId) ? normalizeToken(raw.token) : null,
    attacks,
    defense: {
      dice: cleanDice(raw.defense?.dice),
      notes: String(raw.defense?.notes || "")
    },
    reaction: String(raw.reaction || ""),
    abilities: String(raw.abilities || ""),
    activation: {
      die: NE_DIE_COLORS.includes(raw.activation?.die) ? raw.activation.die : "grey",
      yellow: String(raw.activation?.yellow || ""),
      orange: String(raw.activation?.orange || ""),
      red: String(raw.activation?.red || "")
    },
    health: {
      value: parseInt(raw.health?.value, 10) || 0,
      color: NE_HEALTH_COLORS.includes(raw.health?.color) ? raw.health.color : "orange"
    },
    move: parseInt(raw.move, 10) || 0,
    loot: String(raw.loot ?? ""),
    badass: parseInt(raw.badass, 10) || 0,
    relic: {
      enabled: !!raw.relic?.enabled,
      name: String(raw.relic?.name || ""),
      subtitle: String(raw.relic?.subtitle || ""),
      text: String(raw.relic?.text || "")
    },
    rules: String(raw.rules || "")
  };
}

// Pre-overhaul files carried a single `namedCharacter` with flat numbers.
function legacyNamedCharacterToEnemy(legacy) {
  const enemy = createDefaultNamedEnemy();
  enemy.name = legacy.name || "Named Enemy";
  enemy.title = "";
  enemy.type = "";
  enemy.health.value = parseInt(legacy.hp, 10) || 0;
  enemy.move = parseInt(legacy.move, 10) || 0;
  enemy.badass = parseInt(legacy.badass, 10) || 0;
  enemy.loot = String(legacy.loot ?? "");
  const attackDice = Math.min(NE_MAX_DICE, parseInt(legacy.attackDice, 10) || 0);
  const defenseDice = Math.min(NE_MAX_DICE, parseInt(legacy.defenseDice, 10) || 0);
  const range = parseInt(legacy.range, 10) || 0;
  enemy.attacks = [{
    kind: range > 1 ? "ranged" : "melee",
    dice: Array(attackDice).fill("grey"),
    range: range > 1 ? "1~" + range : ""
  }];
  enemy.defense = { dice: Array(defenseDice).fill("white"), notes: "" };
  return enemy;
}

function loadNamedEnemies(list, legacyNamedCharacter) {
  if (Array.isArray(list)) {
    namedEnemies = list.map(normalizeNamedEnemy);
  } else if (legacyNamedCharacter) {
    namedEnemies = [legacyNamedCharacterToEnemy(legacyNamedCharacter)];
  } else {
    namedEnemies = [];
  }
  renderNamedEnemyList();
}

function collectNamedEnemies() {
  return namedEnemies.map((enemy) => JSON.parse(JSON.stringify(enemy)));
}

/* ---- card markup ---------------------------------------------------------- */

const NE_ICONS = {
  heart: '<path d="M12 21.4s-7.8-4.7-9.9-9.5C.6 8.4 2.8 4.3 6.7 4.3c2.2 0 4 1.3 5.3 3.1 1.3-1.8 3.1-3.1 5.3-3.1 3.9 0 6.1 4.1 4.6 7.6-2.1 4.8-9.9 9.5-9.9 9.5z"/>',
  boot: '<path d="M6.5 2.5h7v9.2l5.6 2.6c1.9.9 2.6 2.4 2.6 3.9v2.3H3.2v-2.7l1.3-2.2-.2-4.2c0-1.4.6-2.3 2.2-2.9V2.5z"/>',
  chest: '<path d="M2.5 10h19v10.5h-19z M4.5 4h15a2 2 0 0 1 2 2v2.8h-19V6a2 2 0 0 1 2-2z"/><path fill="#3a0c10" d="M10.6 11.2h2.8v3.6h-2.8z"/>',
  skull: '<path d="M12 2.2c-5 0-8.6 3.4-8.6 8.1 0 2.6 1.2 4.6 3.1 5.8v3.6h2.3v-2h2.1v2h2.2v-2h2.1v2h2.3v-3.6c1.9-1.2 3.1-3.2 3.1-5.8 0-4.7-3.6-8.1-8.6-8.1z"/><circle fill="#3a0c10" cx="8.6" cy="10.8" r="2.1"/><circle fill="#3a0c10" cx="15.4" cy="10.8" r="2.1"/>',
  blade: '<path d="M21.5 2.5l-1.2 4.8-9.4 9.4-2.1-2.1 9.4-9.4zM8.1 13.9l2 2-1.6 1.6 1.4 1.4-1.4 1.4-1.4-1.4-3 3-1.4-1.4 3-3-1.4-1.4 1.4-1.4 1.4 1.4z"/>'
};

function neIcon(name, fill) {
  return '<svg class="ne-icon" viewBox="0 0 24 24" width="24" height="24" fill="' + (fill || "currentColor") + '">' + NE_ICONS[name] + "</svg>";
}

function neDiceHtml(dice) {
  if (!dice || !dice.length) {
    return "";
  }
  return '<span class="ne-dice">' + dice.map((d) => '<span class="ne-die ne-die-' + d + '"></span>').join("") + "</span>";
}

function neLinesHtml(text, options = {}) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) {
    return options.emptyTilde ? '<div class="ne-line ne-tilde">~</div>' : "";
  }
  return lines.map((line) => {
    const continuation = /^\+/.test(line);
    return '<div class="ne-line' + (continuation ? " ne-cont" : "") + '">' +
      (options.bullets && !continuation ? '<span class="ne-bullet">&#9670;</span>' : "") + escapeHtml(line) + "</div>";
  }).join("");
}

function neBannerHtml(label, dice) {
  return '<div class="ne-banner"><span class="ne-banner-label">' + escapeHtml(label) + "</span>" + neDiceHtml(dice) + "</div>";
}

function neStatHtml(icon, value, extraClass) {
  return '<div class="ne-stat ' + (extraClass || "") + '"><span class="ne-medal">' + neIcon(icon, "#f3e6cf") +
    '</span><span class="ne-stat-value">' + escapeHtml(value === "" || value == null ? "-" : value) + "</span></div>";
}

function renderNamedEnemyCardHtml(enemy) {
  const e = normalizeNamedEnemy(enemy);
  let html = '<div class="ne-card">';

  html += '<div class="ne-head">';
  html += '<div class="ne-token">' + (e.token && e.token.src
    ? '<img src="' + escapeHtml(e.token.src) + '" alt="" draggable="false">'
    : '<span class="ne-token-blank">?</span>') + "</div>";
  html += '<div class="ne-names"><div class="ne-name">' + escapeHtml(e.name || "Unnamed") + "</div>";
  if (e.title) {
    html += '<div class="ne-title">' + escapeHtml(e.title) + "</div>";
  }
  if (e.type) {
    html += '<div class="ne-type">(' + escapeHtml(e.type) + ")</div>";
  }
  html += "</div></div>";

  html += '<div class="ne-wrap"><div class="ne-body">';
  html += '<div class="ne-edge ne-edge-top"></div>';
  html += '<div class="ne-cols"><div class="ne-col">';

  e.attacks.forEach((attack) => {
    const kind = NE_ATTACK_KINDS.find((k) => k.key === attack.kind) || NE_ATTACK_KINDS[0];
    html += '<div class="ne-section">' + neBannerHtml(kind.label, attack.dice);
    html += attack.range ? '<div class="ne-line"><span class="ne-bullet">&#9670;</span>' + escapeHtml(attack.range) + "</div>" : "";
    html += "</div>";
  });

  html += '<div class="ne-section">' + neBannerHtml("Defense", e.defense.dice) + neLinesHtml(e.defense.notes, { bullets: true }) + "</div>";
  html += '<div class="ne-section">' + neBannerHtml("Reaction") + neLinesHtml(e.reaction, { bullets: true, emptyTilde: true }) + "</div>";

  html += '</div><div class="ne-col">';
  html += '<div class="ne-section">' + neBannerHtml("Abilities") + neLinesHtml(e.abilities, { bullets: true, emptyTilde: true }) + "</div>";
  html += '<div class="ne-section">' + neBannerHtml("Activation", [e.activation.die]);
  NE_TIERS.forEach((tier) => {
    const text = e.activation[tier];
    if (!text) {
      return;
    }
    html += '<div class="ne-tier ne-tier-' + tier + '"><span class="ne-tier-icon">' + neIcon("blade") +
      '</span><div class="ne-tier-text">' + neLinesHtml(text) + "</div></div>";
  });
  html += "</div>";
  html += "</div></div>";

  html += '<div class="ne-stats">';
  html += neStatHtml("heart", e.health.value, "ne-stat-health ne-health-" + e.health.color);
  html += neStatHtml("boot", e.move);
  html += neStatHtml("chest", e.loot);
  html += neStatHtml("skull", e.badass);
  html += "</div>";
  html += '<div class="ne-edge ne-edge-bottom"></div>';
  html += "</div>";

  if (e.relic.enabled) {
    html += '<div class="ne-relic"><div class="ne-relic-inner">';
    html += '<div class="ne-relic-name">' + escapeHtml(e.relic.name || "Relic") + "</div>";
    if (e.relic.subtitle) {
      html += '<div class="ne-relic-sub">' + escapeHtml(e.relic.subtitle) + "</div>";
    }
    html += '<div class="ne-relic-art">' + neIcon("chest", "#7a5a2c") + "</div>";
    html += '<div class="ne-relic-text">' + escapeHtml(e.relic.text) + "</div>";
    html += "</div></div>";
  }

  html += "</div></div>";
  return html;
}

// Special-rules entries ("Name: description" per line) for the PDF.
function parseNamedEnemyRules(enemy) {
  return String(enemy.rules || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(":");
      return idx > 0
        ? { name: line.slice(0, idx).trim(), text: line.slice(idx + 1).trim() }
        : { name: line, text: "" };
    });
}

/* ---- right panel list ----------------------------------------------------- */

function renderNamedEnemyList() {
  const $list = $("#namedEnemyList");
  if (!$list.length) {
    return;
  }
  if (!namedEnemies.length) {
    $list.html('<div class="panel-empty">No named enemies yet. Create one to get a Quest Book style enemy card.</div>');
    return;
  }

  let html = "";
  namedEnemies.forEach((enemy, index) => {
    html += '<div class="ne-list-item" data-index="' + index + '">';
    html += '<div class="ne-list-actions">' +
      '<button type="button" class="ne-edit" data-index="' + index + '">Edit</button>' +
      '<button type="button" class="ne-duplicate" data-index="' + index + '">Duplicate</button>' +
      '<button type="button" class="ne-delete" data-index="' + index + '">Delete</button></div>';
    html += '<div class="ne-list-preview">' + renderNamedEnemyCardHtml(enemy) + "</div>";
    html += "</div>";
  });
  $list.html(html);
}

/* ---- editor modal --------------------------------------------------------- */

function getNamedEnemyTokenChoices() {
  const preferred = ["misc", "enemies", "heroes"];
  return assetManifest.assets
    .filter((asset) => preferred.includes(asset.category) && asset.gridCols === 1 && asset.gridRows === 1)
    .sort((a, b) => {
      const ca = preferred.indexOf(a.category);
      const cb = preferred.indexOf(b.category);
      if (ca !== cb) {
        return ca - cb;
      }
      // presence tokens first within misc
      const pa = /^presence/i.test(a.label) ? 0 : 1;
      const pb = /^presence/i.test(b.label) ? 0 : 1;
      return pa - pb || a.label.localeCompare(b.label, undefined, { numeric: true });
    });
}

function diceEditorHtml(dice, path) {
  let html = '<div class="ne-dice-editor" data-path="' + path + '">';
  dice.forEach((die, i) => {
    html += '<button type="button" class="ne-die ne-die-' + die + ' ne-die-btn" data-i="' + i +
      '" title="' + die + ' die: click to change colour, right-click to remove"></button>';
  });
  if (dice.length < NE_MAX_DICE) {
    html += '<button type="button" class="ne-die-add" title="Add die">+</button>';
  }
  html += "</div>";
  return html;
}

function renderNamedEnemyAttackRows() {
  const d = namedEnemyDraft;
  let html = "";
  d.attacks.forEach((attack, i) => {
    html += '<div class="ne-form-attack" data-i="' + i + '">';
    html += '<select class="ne-attack-kind" data-i="' + i + '">' + NE_ATTACK_KINDS.map((k) =>
      '<option value="' + k.key + '"' + (k.key === attack.kind ? " selected" : "") + ">" + k.label + "</option>").join("") + "</select>";
    html += diceEditorHtml(attack.dice, "attacks." + i);
    html += '<input type="text" class="ne-attack-range" data-i="' + i + '" placeholder="Range e.g. 1~4" value="' + escapeHtml(attack.range) + '">';
    html += '<button type="button" class="ne-attack-remove" data-i="' + i + '" title="Remove attack">&times;</button>';
    html += "</div>";
  });
  $("#neAttacks").html(html);
  $("#neAddAttack").prop("disabled", d.attacks.length >= NE_MAX_ATTACKS);
}

function renderNamedEnemyForm() {
  const d = namedEnemyDraft;
  $("#neName").val(d.name);
  $("#neTitle").val(d.title);
  $("#neType").val(d.type);
  renderNamedEnemyAttackRows();
  $("#neDefenseDice").html(diceEditorHtml(d.defense.dice, "defense"));
  $("#neDefenseNotes").val(d.defense.notes);
  $("#neReaction").val(d.reaction);
  $("#neAbilities").val(d.abilities);
  $("#neActivationDie").val(d.activation.die);
  $("#neActYellow").val(d.activation.yellow);
  $("#neActOrange").val(d.activation.orange);
  $("#neActRed").val(d.activation.red);
  $("#neHealth").val(d.health.value);
  $("#neHealthColor").val(d.health.color);
  $("#neMove").val(d.move);
  $("#neLoot").val(d.loot);
  $("#neBadass").val(d.badass);
  $("#neRelicEnabled").prop("checked", d.relic.enabled);
  $("#neRelicName").val(d.relic.name);
  $("#neRelicSubtitle").val(d.relic.subtitle);
  $("#neRelicText").val(d.relic.text);
  $("#neRelicFields").toggleClass("hidden", !d.relic.enabled);
  $("#neRules").val(d.rules);
  renderNamedEnemyTokenPicker();
}

function renderNamedEnemyTokenPicker() {
  const current = namedEnemyDraft.token ? namedEnemyDraft.token.assetId : null;
  let html = '<button type="button" class="ne-token-choice' + (current ? "" : " active") + '" data-asset-id="" title="No token">?</button>';
  getNamedEnemyTokenChoices().forEach((asset) => {
    const name = asset.canonicalName || asset.label;
    html += '<button type="button" class="ne-token-choice' + (asset.id === current ? " active" : "") +
      '" data-asset-id="' + escapeHtml(asset.id) + '" title="' + escapeHtml(name) + '"><img src="' +
      escapeHtml(asset.src) + '" alt="' + escapeHtml(name) + '"></button>';
  });
  $("#neTokenPicker").html(html);
}

function readNamedEnemyForm() {
  const d = namedEnemyDraft;
  d.name = $("#neName").val() || "";
  d.title = $("#neTitle").val() || "";
  d.type = $("#neType").val() || "";
  $("#neAttacks .ne-form-attack").each(function (i) {
    if (!d.attacks[i]) {
      return;
    }
    d.attacks[i].kind = $(this).find(".ne-attack-kind").val();
    d.attacks[i].range = $(this).find(".ne-attack-range").val() || "";
  });
  d.defense.notes = $("#neDefenseNotes").val() || "";
  d.reaction = $("#neReaction").val() || "";
  d.abilities = $("#neAbilities").val() || "";
  d.activation.die = $("#neActivationDie").val();
  d.activation.yellow = $("#neActYellow").val() || "";
  d.activation.orange = $("#neActOrange").val() || "";
  d.activation.red = $("#neActRed").val() || "";
  d.health.value = parseInt($("#neHealth").val(), 10) || 0;
  d.health.color = $("#neHealthColor").val();
  d.move = parseInt($("#neMove").val(), 10) || 0;
  d.loot = $("#neLoot").val() || "";
  d.badass = parseInt($("#neBadass").val(), 10) || 0;
  d.relic.enabled = $("#neRelicEnabled").prop("checked");
  d.relic.name = $("#neRelicName").val() || "";
  d.relic.subtitle = $("#neRelicSubtitle").val() || "";
  d.relic.text = $("#neRelicText").val() || "";
  d.rules = $("#neRules").val() || "";
}

function updateNamedEnemyPreview() {
  $("#nePreview").html(renderNamedEnemyCardHtml(namedEnemyDraft));
}

function getDiceListForPath(path) {
  if (path === "defense") {
    return namedEnemyDraft.defense.dice;
  }
  const match = /^attacks\.(\d+)$/.exec(path);
  return match ? namedEnemyDraft.attacks[+match[1]]?.dice : null;
}

function rerenderDiceEditor(path) {
  if (path === "defense") {
    $("#neDefenseDice").html(diceEditorHtml(namedEnemyDraft.defense.dice, "defense"));
  } else {
    renderNamedEnemyAttackRows();
  }
}

function openNamedEnemyEditor(index) {
  namedEnemyEditIndex = index;
  namedEnemyDraft = index >= 0 ? normalizeNamedEnemy(namedEnemies[index]) : createDefaultNamedEnemy();
  $("#namedEnemyModalTitle").text(index >= 0 ? "Edit Named Enemy" : "New Named Enemy");
  renderNamedEnemyForm();
  updateNamedEnemyPreview();
  $("#namedEnemyModal").removeClass("hidden").attr("aria-hidden", "false");
  $("#neName").trigger("focus");
}

function closeNamedEnemyEditor() {
  $("#namedEnemyModal").addClass("hidden").attr("aria-hidden", "true");
  namedEnemyDraft = null;
  namedEnemyEditIndex = -1;
}

function isNamedEnemyEditorOpen() {
  return !$("#namedEnemyModal").hasClass("hidden");
}

function saveNamedEnemyEditor() {
  readNamedEnemyForm();
  const saved = normalizeNamedEnemy(namedEnemyDraft);
  if (namedEnemyEditIndex >= 0 && namedEnemies[namedEnemyEditIndex]) {
    namedEnemies[namedEnemyEditIndex] = saved;
  } else {
    namedEnemies.push(saved);
  }
  closeNamedEnemyEditor();
  renderNamedEnemyList();
  if (typeof commitHistory === "function") {
    commitHistory();
  }
}

function initNamedEnemiesUI() {
  $("#btnAddNamedEnemy").on("click", () => openNamedEnemyEditor(-1));
  $("#btnSaveNamedEnemy").on("click", saveNamedEnemyEditor);
  $("#btnCancelNamedEnemy, #btnCloseNamedEnemy").on("click", closeNamedEnemyEditor);
  $("#namedEnemyModal").on("click", function (event) {
    if (event.target.id === "namedEnemyModal") {
      closeNamedEnemyEditor();
    }
  });

  $("#namedEnemyList")
    .on("click", ".ne-edit", function () {
      openNamedEnemyEditor(+$(this).attr("data-index"));
    })
    .on("click", ".ne-duplicate", function () {
      const copy = normalizeNamedEnemy(namedEnemies[+$(this).attr("data-index")]);
      copy.id = makeNamedEnemyId();
      copy.name = copy.name + " (copy)";
      namedEnemies.splice(+$(this).attr("data-index") + 1, 0, copy);
      renderNamedEnemyList();
      commitHistory();
    })
    .on("click", ".ne-delete", function () {
      const index = +$(this).attr("data-index");
      const name = namedEnemies[index]?.name || "this enemy";
      if (!confirm("Delete " + name + "?")) {
        return;
      }
      namedEnemies.splice(index, 1);
      renderNamedEnemyList();
      commitHistory();
    })
    .on("dblclick", ".ne-list-preview", function () {
      openNamedEnemyEditor(+$(this).closest(".ne-list-item").attr("data-index"));
    });

  const $form = $("#namedEnemyForm");

  $form.on("input change", "input, select, textarea", function () {
    if (!namedEnemyDraft) {
      return;
    }
    readNamedEnemyForm();
    $("#neRelicFields").toggleClass("hidden", !namedEnemyDraft.relic.enabled);
    updateNamedEnemyPreview();
  });

  $form.on("click", ".ne-die-btn", function () {
    const path = $(this).closest(".ne-dice-editor").attr("data-path");
    const dice = getDiceListForPath(path);
    const i = +$(this).attr("data-i");
    if (!dice) {
      return;
    }
    dice[i] = NE_DIE_COLORS[(NE_DIE_COLORS.indexOf(dice[i]) + 1) % NE_DIE_COLORS.length];
    readNamedEnemyForm();
    rerenderDiceEditor(path);
    updateNamedEnemyPreview();
  });

  $form.on("contextmenu", ".ne-die-btn", function (event) {
    event.preventDefault();
    const path = $(this).closest(".ne-dice-editor").attr("data-path");
    const dice = getDiceListForPath(path);
    if (!dice) {
      return;
    }
    dice.splice(+$(this).attr("data-i"), 1);
    readNamedEnemyForm();
    rerenderDiceEditor(path);
    updateNamedEnemyPreview();
  });

  $form.on("click", ".ne-die-add", function () {
    const path = $(this).closest(".ne-dice-editor").attr("data-path");
    const dice = getDiceListForPath(path);
    if (!dice || dice.length >= NE_MAX_DICE) {
      return;
    }
    dice.push(dice.length ? dice[dice.length - 1] : "white");
    readNamedEnemyForm();
    rerenderDiceEditor(path);
    updateNamedEnemyPreview();
  });

  $("#neAddAttack").on("click", function () {
    if (namedEnemyDraft.attacks.length >= NE_MAX_ATTACKS) {
      return;
    }
    readNamedEnemyForm();
    const used = new Set(namedEnemyDraft.attacks.map((a) => a.kind));
    const kind = (NE_ATTACK_KINDS.find((k) => !used.has(k.key)) || NE_ATTACK_KINDS[0]).key;
    namedEnemyDraft.attacks.push({ kind, dice: ["white"], range: kind === "melee" ? "" : "1~4" });
    renderNamedEnemyAttackRows();
    updateNamedEnemyPreview();
  });

  $form.on("click", ".ne-attack-remove", function () {
    readNamedEnemyForm();
    namedEnemyDraft.attacks.splice(+$(this).attr("data-i"), 1);
    renderNamedEnemyAttackRows();
    updateNamedEnemyPreview();
  });

  $form.on("click", ".ne-token-choice", function () {
    const assetId = $(this).attr("data-asset-id");
    namedEnemyDraft.token = assetId ? makeTokenRef(assetId) : null;
    $("#neTokenPicker .ne-token-choice").removeClass("active");
    $(this).addClass("active");
    updateNamedEnemyPreview();
  });

  renderNamedEnemyList();
}
