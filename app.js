(function () {
  "use strict";
  var DATA = window.WINGS_DATA;
  var BE = window.BattleEngine;
  var B = DATA.battle;
  var C = BE.CONST;
  var $ = function (id) { return document.getElementById(id); };

  var VARIANTS = DATA.boss.variants.slice().sort(function (a, b) { return a.phaseIndex - b.phaseIndex; });
  var JOB_BY_KEY = {};
  DATA.jobs.forEach(function (j) { JOB_BY_KEY[j.key] = j; });

  var ui = {
    jobKey: "hero",
    group: "全部",
    startPhase: 0,
    phaseMinutes: B.defaults.phaseMinutes,
    minionHits: B.defaults.minionHits,
    showHints: true,
    disableMinions: false,
    keys: {}
  };
  var STORE_KEY = "wingsms_action_v1";
  function readCookie(name) {
    try {
      var parts = ("; " + document.cookie).split("; " + name + "=");
      if (parts.length < 2) return null;
      return decodeURIComponent(parts[1].split(";")[0]);
    } catch (e) { return null; }
  }
  try {
    var rawSaved = readCookie(STORE_KEY);
    if (rawSaved == null) { try { rawSaved = localStorage.getItem(STORE_KEY); } catch (e2) { rawSaved = null; } }
    var saved = JSON.parse(rawSaved || "null");
    if (saved) {
      if (saved.jobKey && JOB_BY_KEY[saved.jobKey]) ui.jobKey = saved.jobKey;
      if (saved.group) ui.group = saved.group;
      if (saved.startPhase != null) ui.startPhase = Math.max(0, Math.min(VARIANTS.length - 1, saved.startPhase | 0));
      if (saved.phaseMinutes) ui.phaseMinutes = Math.max(0.5, Math.min(10, +saved.phaseMinutes));
      if (saved.minionHits) ui.minionHits = Math.max(1, Math.min(20, saved.minionHits | 0));
      if (saved.showHints != null) ui.showHints = !!saved.showHints;
      if (saved.disableMinions != null) ui.disableMinions = !!saved.disableMinions;
      if (saved.keys && typeof saved.keys === "object") ui.keys = saved.keys;
    }
  } catch (e) { /* ignore corrupt storage */ }
  function saveUi() {
    var raw = JSON.stringify({
      jobKey: ui.jobKey, group: ui.group, startPhase: ui.startPhase, phaseMinutes: ui.phaseMinutes,
      minionHits: ui.minionHits, showHints: ui.showHints, disableMinions: ui.disableMinions, keys: ui.keys
    });
    try { localStorage.setItem(STORE_KEY, raw); } catch (e) { /* ignore */ }
    try { document.cookie = STORE_KEY + "=" + encodeURIComponent(raw) + "; max-age=31536000; path=/; SameSite=Lax"; } catch (e2) { /* ignore */ }
  }

  // ------------------------------------------------------------------ images
  var IMG = {};        // path -> Image
  var LDSTAT = {};     // path -> { loading, done, waiters }: shared by concurrent loadAll() calls
  function img(path) {
    if (!path) return null;
    var im = IMG[path];
    if (!im) { im = new Image(); im.src = path; IMG[path] = im; }
    return im;
  }
  function ready(im) { return im && im.complete && im.naturalWidth > 0; }
  function assetReady(path) {
    if (!path) return true;
    var st = LDSTAT[path];
    if (st && st.done) return true;
    var im = IMG[path];
    return !!(im && im.__ok);
  }
  function framesReady(frames) {
    if (!frames) return true;
    for (var i = 0; i < frames.length; i++) if (!assetReady(frames[i].file)) return false;
    return true;
  }
  function flushWaiters(st) {
    var ws = st.waiters; st.waiters = [];
    for (var i = 0; i < ws.length; i++) ws[i]();
  }
  function attemptLoad(p, st) {
    var im = IMG[p];
    if (!im) { im = new Image(); IMG[p] = im; }
    var tries = 0;
    function finish(ok) {
      if (!ok) console.warn("asset failed to load: " + p);
      im.__ok = ok; st.done = true; st.loading = false;
      flushWaiters(st);
    }
    function attempt() {
      im.onload = function () { im.onload = im.onerror = null; finish(true); };
      im.onerror = function () {
        im.onload = im.onerror = null;
        if (++tries <= 2) setTimeout(attempt, 500 * tries);
        else finish(false);
      };
      im.src = tries ? p + (p.indexOf("?") < 0 ? "?" : "&") + "r=" + tries : p;
    }
    attempt();
  }
  // Resolves once every path has loaded (or permanently failed after 2 retries). Safe to call
  // concurrently for overlapping sets (preload + start click): each path is requested once and
  // all callers are notified when it settles.
  function loadAll(paths, onProgress) {
    var uniq = [], seen = {};
    paths.forEach(function (p) { if (p && !seen[p]) { seen[p] = true; uniq.push(p); } });
    var done = 0, total = uniq.length;
    return new Promise(function (resolve) {
      if (!total) return resolve();
      function tick() { done++; if (onProgress) onProgress(done, total); if (done >= total) resolve(); }
      uniq.forEach(function (p) {
        var im = IMG[p];
        if (im && im.__ok) return tick();
        var st = LDSTAT[p];
        if (!st) st = LDSTAT[p] = { loading: false, done: false, waiters: [] };
        if (st.done) return tick();
        st.waiters.push(tick);
        if (!st.loading) { st.loading = true; attemptLoad(p, st); }
      });
    });
  }

  // ------------------------------------------------------------------ hotkeys
  // Key rectangles measured on the original UI.wz/UIWindow.img/KeyConfig/backgrnd (629x373).
  var KEYS = [
    ["Esc", 13, 26, 33, 21], ["F1", 81, 26, 33, 21], ["F2", 115, 26, 33, 21], ["F3", 149, 26, 33, 21], ["F4", 183, 26, 33, 21],
    ["F5", 225, 26, 33, 21], ["F6", 259, 26, 33, 21], ["F7", 293, 26, 33, 21], ["F8", 327, 26, 33, 21],
    ["F9", 369, 26, 33, 21], ["F10", 403, 26, 33, 21], ["F11", 437, 26, 33, 21], ["F12", 471, 26, 33, 21],
    ["PrtSc", 513, 26, 33, 21], ["ScrLk", 547, 26, 33, 21], ["Pause", 581, 26, 33, 21],
    ["`", 13, 66, 32, 27], ["1", 46, 66, 34, 27], ["2", 81, 66, 32, 27], ["3", 114, 66, 33, 27], ["4", 148, 66, 33, 27],
    ["5", 182, 66, 33, 27], ["6", 216, 66, 33, 27], ["7", 250, 66, 33, 27], ["8", 284, 66, 33, 27], ["9", 318, 66, 33, 27],
    ["0", 352, 66, 33, 27], ["-", 386, 66, 33, 27], ["=", 420, 66, 34, 27], ["Bksp", 455, 66, 49, 27],
    ["Ins", 513, 66, 33, 27], ["Home", 547, 66, 33, 27], ["PgUp", 581, 66, 33, 27],
    ["Tab", 13, 97, 48, 23], ["Q", 62, 97, 34, 23], ["W", 97, 97, 33, 23], ["E", 131, 97, 33, 23], ["R", 165, 97, 33, 23],
    ["T", 199, 97, 33, 23], ["Y", 233, 97, 33, 23], ["U", 267, 97, 33, 23], ["I", 301, 97, 33, 23], ["O", 335, 97, 33, 23],
    ["P", 369, 97, 33, 23], ["[", 403, 97, 33, 23], ["]", 437, 97, 33, 23], ["\\", 471, 97, 33, 23],
    ["Del", 513, 97, 33, 23], ["End", 547, 97, 33, 23], ["PgDn", 581, 97, 33, 23],
    ["Caps", 13, 124, 66, 23], ["A", 80, 124, 33, 23], ["S", 114, 124, 33, 23], ["D", 148, 124, 33, 23], ["F", 182, 124, 33, 23],
    ["G", 216, 124, 33, 23], ["H", 250, 124, 33, 23], ["J", 284, 124, 33, 23], ["K", 318, 124, 33, 23], ["L", 352, 124, 33, 23],
    [";", 386, 124, 33, 23], ["'", 420, 124, 33, 23], ["Enter", 454, 124, 50, 23],
    ["Shift", 13, 151, 83, 23], ["Z", 97, 151, 33, 23], ["X", 131, 151, 33, 23], ["C", 165, 151, 33, 23], ["V", 199, 151, 33, 23],
    ["B", 233, 151, 33, 23], ["N", 267, 151, 33, 23], ["M", 301, 151, 33, 23], [",", 335, 151, 33, 23], [".", 369, 151, 33, 23],
    ["/", 403, 151, 33, 23], ["RShift", 437, 151, 67, 23],
    ["Ctrl", 13, 179, 48, 21], ["Win", 62, 179, 49, 21], ["Alt", 112, 179, 52, 21], ["Space", 165, 179, 169, 21],
    ["RAlt", 335, 179, 55, 21], ["Menu", 391, 179, 55, 21], ["RCtrl", 447, 179, 57, 21],
    ["↑", 547, 167, 33, 20], ["←", 513, 190, 33, 21], ["↓", 547, 190, 33, 21], ["→", 581, 190, 33, 21]
  ];
  var KEY_RECT = {};
  KEYS.forEach(function (k) { KEY_RECT[k[0]] = k; });
  var KEY_CANON = { RShift: "Shift", RAlt: "Alt", RCtrl: "Ctrl" };

  function keyIdFromEvent(e) {
    var c = e.code || "";
    if (c === "ArrowLeft") return "←";
    if (c === "ArrowRight") return "→";
    if (c === "ArrowDown") return "↓";
    if (c === "ArrowUp") return "↑";
    if (c === "AltLeft" || c === "AltRight") return "Alt";
    if (c === "ControlLeft" || c === "ControlRight") return "Ctrl";
    if (c === "ShiftLeft" || c === "ShiftRight") return "Shift";
    if (c === "Space") return "Space";
    if (c === "Escape") return "Esc";
    if (c === "Enter" || c === "NumpadEnter") return "Enter";
    if (c === "Backspace") return "Bksp";
    if (c === "Tab") return "Tab";
    if (c === "CapsLock") return "Caps";
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit[0-9]$/.test(c)) return c.slice(5);
    if (/^F([1-9]|1[0-2])$/.test(c)) return c;
    if (c === "PageUp") return "PgUp";
    if (c === "PageDown") return "PgDn";
    if (c === "End") return "End";
    if (c === "Home") return "Home";
    if (c === "Delete") return "Del";
    if (c === "Insert") return "Ins";
    if (c === "Minus") return "-";
    if (c === "Equal") return "=";
    if (c === "BracketLeft") return "[";
    if (c === "BracketRight") return "]";
    if (c === "Backslash") return "\\";
    if (c === "Semicolon") return ";";
    if (c === "Quote") return "'";
    if (c === "Comma") return ",";
    if (c === "Period") return ".";
    if (c === "Slash") return "/";
    if (c === "Backquote") return "`";
    return null;
  }

  function jobSkills(job) {
    return job.skills.filter(function (s) { return s.role === "main"; }).concat(job.skills.filter(function (s) { return s.role !== "main"; }));
  }
  function defaultBindings(job) {
    var sk = jobSkills(job);
    var def = { moveLeft: "←", moveRight: "→", down: "↓", jump: "Alt", super: "PgUp", cure: "PgDn", will: "End" };
    var letters = ["Ctrl", "A", "S", "D"];
    sk.forEach(function (s, i) { def["skill" + i] = letters[i] || null; });
    if (job.mobility && job.mobility.kind !== "doublejump") def.move = "Shift";
    if (job.invSkill) def.inv = "Q";
    return def;
  }
  function mobilityAction(job) {
    var m = job.mobility;
    if (!m || m.kind === "doublejump") return null;
    return { id: "move", name: m.name + (m.kind === "teleport" ? "（瞬移）" : m.kind === "backdash" ? "（后撤射击）" : m.kind === "assaulter" ? "（突进斩击）" : "（冲刺）"), icon: m.icon, text: "移", mobility: m };
  }
  function actionsFor(job) {
    var sk = jobSkills(job);
    var list = [
      { id: "moveLeft", name: "向左移动", text: "←" },
      { id: "moveRight", name: "向右移动", text: "→" },
      { id: "down", name: "趴下（下蹲）", text: "趴" },
      { id: "jump", name: "跳跃", text: "跳" }
    ];
    sk.forEach(function (s, i) { list.push({ id: "skill" + i, name: s.name + (s.role === "main" ? "（主攻）" : "（爆发）"), icon: s.icon, skill: s }); });
    var mo = mobilityAction(job);
    if (mo) list.push(mo);
    if (job.invSkill) list.push({ id: "inv", name: job.invSkill.name + "（无敌）", icon: job.invSkill.icon, text: "无", inv: job.invSkill });
    list.push({ id: "super", name: B.items.superPotion.name, icon: B.items.superPotion.icon, text: "药" });
    list.push({ id: "cure", name: B.items.curePotion.name, icon: B.items.curePotion.icon, text: "疗" });
    list.push({ id: "will", name: job.herowill.name, icon: job.herowill.icon, text: "志" });
    return list;
  }
  function bindingsFor(job) {
    var def = defaultBindings(job);
    var acts = actionsFor(job);
    var out = {}, used = {};
    acts.forEach(function (a) {
      var k = ui.keys[a.id];
      if (k === "") k = null;
      if (k === undefined) k = def[a.id] || null;
      if (k && !KEY_RECT[k]) k = null;
      out[a.id] = k;
    });
    // resolve conflicts: first come keeps the key, later ones fall back to default or become unbound
    acts.forEach(function (a) {
      var k = out[a.id];
      if (k && used[k]) { var d = def[a.id]; out[a.id] = (d && !used[d] && KEY_RECT[d]) ? d : null; k = out[a.id]; }
      if (k) used[k] = a.id;
    });
    return out;
  }
  function saveBindings(job, b) {
    var acts = actionsFor(job);
    acts.forEach(function (a) { ui.keys[a.id] = b[a.id] == null ? "" : b[a.id]; });
    saveUi();
  }

  // ------------------------------------------------------------------ helpers
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function fmtNum(n) { return Math.round(n).toLocaleString("en-US"); }
  function fmtBig(n) {
    if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, "") + " 亿";
    if (n >= 1e4) return (n / 1e4).toFixed(0) + " 万";
    return String(n);
  }
  function fmtTime(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(s / 60); s = s % 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function elemLabel(variant) {
    var names = DATA.constants.elemNames;
    var out = [];
    for (var k in (variant.elem || {})) {
      var lv = variant.elem[k];
      out.push((names[k] || k) + (lv === 1 ? "×1.5" : lv === 2 ? "×0.5" : lv === 3 ? " 免疫" : "×1"));
    }
    return out.join(" ");
  }

  // ================================================================== prep page
  var GROUPS = ["全部"];
  DATA.jobs.forEach(function (j) { if (GROUPS.indexOf(j.group) < 0) GROUPS.push(j.group); });
  function renderGroupTabs() {
    if (GROUPS.indexOf(ui.group) < 0) ui.group = "全部";
    $("groupTabs").innerHTML = GROUPS.map(function (g) {
      return '<button type="button" data-group="' + esc(g) + '" class="' + (ui.group === g ? "on" : "") + '">' + esc(g) + "</button>";
    }).join("");
  }
  function renderJobGrid() {
    var jobs = DATA.jobs.filter(function (j) { return ui.group === "全部" || j.group === ui.group; });
    $("jobGrid").innerHTML = jobs.map(function (j) {
      return '<button type="button" class="job-cell ' + (ui.jobKey === j.key ? "on" : "") + '" data-job="' + j.key + '">' +
        (j.emblem ? '<img src="' + j.emblem + '" alt="">' : "") + "<span>" + esc(j.name) + "</span></button>";
    }).join("");
  }
  function keyCap(k) { return k ? '<span class="key-cap">' + esc(k) + "</span>" : '<span class="key-cap">未设置</span>'; }
  function renderJobDetail() {
    var job = JOB_BY_KEY[ui.jobKey];
    var sk = jobSkills(job);
    var b = bindingsFor(job);
    var s = job.stats;
    var as = job.attackSpeed || { isMage: false, weaponSpeed: 5, baseSpeed: 5, boosterX: 0, effective: 5, mult: 1, label: "普通", baseLabel: "普通" };
    var h = "";
    h += '<div class="detail-head">' + (job.emblem ? '<img class="emblem" src="' + job.emblem + '" alt="">' : '<div class="emblem"></div>') +
      '<div><div class="dname">' + esc(job.name) + '</div><div class="dsub">' + esc(job.group) + " · " + esc(job.weapon) + " · 攻速 " + esc(as.label) + "（×" + as.mult.toFixed(2) + "）</div></div></div>";
    h += '<div class="stat-grid">' +
      "<div>HP <b>" + fmtNum(s.hp) + "</b></div><div>MP <b>" + fmtNum(s.mp) + "</b></div>" +
      "<div>攻击 <b>" + s.atk + "</b></div><div>防御 <b>" + s.def + "</b></div>" +
      "<div>主属性 <b>" + s.mainStat + "</b></div><div>副属性 <b>" + s.subStat + "</b></div>" +
      "<div>暴击率 <b>" + Math.round(s.crit * 100) + "%</b></div><div>暴击伤害 <b>" + Math.round(s.critMult * 100) + "%</b></div>" +
      "</div>";
    function row(icon, name, keyHtml) {
      return '<div class="skill-row slim">' + (icon ? '<img src="' + icon + '" alt="">' : '<div class="pico">·</div>') +
        '<div class="sname">' + esc(name) + '</div><div class="skeys">' + (keyHtml || "") + "</div></div>";
    }
    h += '<div class="sk-title">技能与快捷键</div><div class="skill-list">';
    sk.forEach(function (skill, i) { h += row(skill.icon, skill.name, keyCap(b["skill" + i])); });
    var hw = job.herowill;
    h += row(hw.icon, hw.name, keyCap(b.will));
    var mo = job.mobility;
    if (mo) h += row(mo.icon, mo.name, keyCap(mo.kind === "doublejump" ? b.jump : b.move));
    var inv = job.invSkill;
    if (inv) h += row(inv.icon, inv.name, keyCap(b.inv));
    h += "</div>";
    var chips = (job.passives || []).map(function (ps) { return ps.name; });
    if (job.booster) chips.push(job.booster.name);
    if (chips.length) {
      h += '<div class="passive-line"><span class="pl-label">被动</span>' +
        chips.map(function (c) { return '<span class="pchip">' + esc(c) + "</span>"; }).join("") + "</div>";
    }
    $("jobDetail").innerHTML = h;
  }
  function renderPhasePicks() {
    $("phasePicks").innerHTML = VARIANTS.map(function (v, i) {
      return '<button type="button" data-phase="' + i + '" class="' + (ui.startPhase === i ? "on" : "") + '">' + (i + 1) + "·" + esc(v.label) + "</button>";
    }).join("");
    var v = VARIANTS[ui.startPhase];
    var lines = [];
    lines.push("<b>第 " + (ui.startPhase + 1) + " 阶段 · " + esc(v.label) + " 班·雷昂</b>（Lv." + v.level + "）");
    lines.push("HP " + fmtBig(v.maxHP) + " · 攻击 " + v.pad + "/" + v.mad + " · 防御 " + v.pdd + "/" + v.mdd);
    lines.push("属性：" + elemLabel(v));
    lines.push('<span class="mv">招式：' + v.attacks.map(function (a) { return esc(a.name); }).join("、") + "</span>");
    v.specials.forEach(function (sp) {
      var meta = [];
      if (sp.hpThreshold != null) meta.push("HP≤" + sp.hpThreshold + "%");
      if (sp.intervalMs) meta.push(Math.round(sp.intervalMs * (sp.kind === "summon" ? C.SUMMON_INTERVAL_MULT : 1) / 1000) + " 秒");
      if (sp.kind === "summon") meta.push("开场 " + Math.round(C.SUMMON_FIRST_DELAY / 1000) + " 秒后");
      lines.push('<span class="sp">特殊：' + esc(sp.name) + (meta.length ? "（" + meta.join("，") + "）" : "") + "</span>");
    });
    $("phaseInfo").innerHTML = lines.join("<br>");
  }
  function renderPrepAll() {
    renderGroupTabs(); renderJobGrid(); renderJobDetail(); renderPhasePicks();
    $("cfgMinutes").value = ui.phaseMinutes;
    $("cfgHits").value = ui.minionHits;
    $("cfgHints").checked = !!ui.showHints;
    $("cfgDisableMinions").checked = !!ui.disableMinions;
    $("jobCountHint").textContent = DATA.jobs.length + " 个职业";
    refreshPreviewName(); drawCharPreview();
  }
  function bindPrep() {
    $("groupTabs").addEventListener("click", function (e) {
      var t = e.target.closest("button[data-group]"); if (!t) return;
      ui.group = t.getAttribute("data-group"); saveUi(); renderGroupTabs(); renderJobGrid();
    });
    $("jobGrid").addEventListener("click", function (e) {
      var t = e.target.closest("button[data-job]"); if (!t) return;
      ui.jobKey = t.getAttribute("data-job"); saveUi();
      renderJobGrid(); renderJobDetail(); refreshPreviewName(); drawCharPreview();
      schedulePreload();
    });
    $("phasePicks").addEventListener("click", function (e) {
      var t = e.target.closest("button[data-phase]"); if (!t) return;
      ui.startPhase = +t.getAttribute("data-phase"); saveUi();
      renderPhasePicks(); renderJobDetail();
      schedulePreload();
    });
    $("cfgMinutes").addEventListener("change", function () {
      var v = parseFloat(this.value); if (isNaN(v)) v = 2;
      ui.phaseMinutes = clamp(Math.round(v * 2) / 2, 0.5, 10);
      this.value = ui.phaseMinutes; saveUi(); renderPhasePicks();
    });
    $("cfgHits").addEventListener("change", function () {
      var v = parseInt(this.value, 10); if (isNaN(v)) v = 3;
      ui.minionHits = clamp(v, 1, 20); this.value = ui.minionHits; saveUi();
    });
    $("cfgHints").addEventListener("change", function () { ui.showHints = this.checked; saveUi(); });
    $("cfgDisableMinions").addEventListener("change", function () { ui.disableMinions = this.checked; saveUi(); renderPhasePicks(); });
    $("btnKeys").addEventListener("click", openKeyConfig);
    $("btnStart").addEventListener("click", function () { startBattle(); });
  }
  function refreshPreviewName() {
    var job = JOB_BY_KEY[ui.jobKey];
    $("charPreviewName").innerHTML = esc(job.name) + "<small>Lv." + (job.setLevel || 200) + " " + esc(job.setName) + "套装</small>";
  }

  // character preview animation on the prep page
  var previewRaf = null;
  function drawCharPreview() {
    var cv = $("charPreview"), ctx = cv.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    var job = JOB_BY_KEY[ui.jobKey];
    var A = B.chars[job.key] && B.chars[job.key].anims;
    function tick(ts) {
      if ($("view-prep").hidden) { previewRaf = null; return; }
      var t = ts || 0;
      ctx.clearRect(0, 0, cv.width, cv.height);
      // simple backdrop: sky gradient + floor
      var g = ctx.createLinearGradient(0, 0, 0, cv.height);
      g.addColorStop(0, "#9db7d8"); g.addColorStop(0.7, "#c9d8e8"); g.addColorStop(0.71, "#6f7f96"); g.addColorStop(1, "#4d5b70");
      ctx.fillStyle = g; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.fillStyle = "#3a4456"; ctx.fillRect(0, 121, cv.width, 3);
      if (A) {
        var cycle = t % 5200;
        var key = cycle < 3200 ? "stand1" : cycle < 4600 ? "walk1" : "attack";
        var start = cycle < 3200 ? 0 : cycle < 4600 ? 3200 : 4600;
        var dur = key === "attack" ? 600 : 0;
        var fr = A[key] ? bodyFrame(A[key], key, start, dur, cycle) : null;
        var im = fr && img(fr.file);
        if (fr && ready(im)) {
          var fx = key === "walk1" ? 80 + Math.sin((cycle - 3200) / 1400 * Math.PI * 2) * 26 : 80;
          // sprites face left: mirror to face right in the preview
          ctx.save();
          ctx.translate(Math.round(fx), 122);
          ctx.scale(-1, 1);
          ctx.drawImage(im, -fr.ox, -fr.oy);
          ctx.restore();
        }
      }
      previewRaf = requestAnimationFrame(tick);
    }
    if (previewRaf) cancelAnimationFrame(previewRaf);
    previewRaf = requestAnimationFrame(tick);
    // make sure the images for this arch are loaded
    var paths = [];
    ["stand1", "walk1", "attack"].forEach(function (k) { if (A && A[k]) A[k].forEach(function (f) { paths.push(f.file); }); });
    loadAll(paths);
  }

  // ================================================================== key config modal
  var kc = { open: false, sel: null, job: null, bind: null };
  function openKeyConfig() {
    kc.open = true; kc.sel = null; kc.job = JOB_BY_KEY[ui.jobKey]; kc.bind = bindingsFor(kc.job);
    $("keyMask").hidden = false;
    renderKc();
  }
  function closeKeyConfig() { kc.open = false; $("keyMask").hidden = true; saveBindings(kc.job, kc.bind); }
  function kcActionIcon(a) {
    if (a.icon) return '<img src="' + a.icon + '" alt="">';
    return '<span class="kc-mini">' + esc(a.text) + "</span>";
  }
  function renderKc() {
    var job = kc.job, acts = actionsFor(job), b = kc.bind;
    $("kcJobName").textContent = job.name;
    $("kcList").innerHTML = acts.map(function (a) {
      var sel = kc.sel === a.id;
      var kk = sel ? '<span class="kc-wait">按下新按键…</span>' : (b[a.id] ? '<span class="key-cap">' + esc(b[a.id]) + "</span>" : '<span class="kc-unset">未设置</span>');
      return '<button type="button" class="kc-item' + (sel ? " sel" : "") + '" data-act="' + a.id + '">' + kcActionIcon(a) +
        '<span class="kn">' + esc(a.name) + '</span><span class="kk">' + kk + "</span></button>";
    }).join("");
    var selA = null; acts.forEach(function (a) { if (a.id === kc.sel) selA = a; });
    $("kcTip").innerHTML = selA
      ? '正在修改：<b>' + esc(selA.name) + "</b> —— 请直接按下新的按键（若该按键已被占用则自动交换），Esc 取消。"
      : "点击列表中的动作，然后按下新的按键即可修改（若该按键已被占用则自动交换）。Esc 关闭。";
  }
  function kcAssign(keyId) {
    if (!kc.sel) return;
    var acts = actionsFor(kc.job), b = kc.bind;
    var oldKey = b[kc.sel];
    var other = null;
    acts.forEach(function (a) { if (a.id !== kc.sel && b[a.id] === keyId) other = a.id; });
    b[kc.sel] = keyId;
    if (other) b[other] = oldKey || null;
    kc.sel = null;
    saveBindings(kc.job, b);
    renderKc();
  }
  function bindKeyConfig() {
    $("kcList").addEventListener("click", function (e) {
      var t = e.target.closest(".kc-item"); if (!t) return;
      kc.sel = t.getAttribute("data-act"); renderKc();
    });
    $("btnKcDefault").addEventListener("click", function () {
      kc.bind = defaultBindings(kc.job); kc.sel = null; saveBindings(kc.job, kc.bind); renderKc();
    });
    $("btnKcClose").addEventListener("click", closeKeyConfig);
    window.addEventListener("keydown", function (e) {
      if (!kc.open) return;
      if (e.key === "Escape" && !kc.sel) { closeKeyConfig(); e.preventDefault(); return; }
      if (e.key === "Escape" && kc.sel) { kc.sel = null; renderKc(); e.preventDefault(); return; }
      if (e.repeat) return;
      var kid = keyIdFromEvent(e);
      if (!kid) return;
      e.preventDefault(); e.stopPropagation();
      if (kc.sel) { kcAssign(kid); return; }
      // not editing: select the action bound to this key (if any)
      var acts = actionsFor(kc.job), b = kc.bind, found = null;
      acts.forEach(function (a) { if (b[a.id] === kid) found = a.id; });
      if (found) { kc.sel = found; renderKc(); }
    }, true);
  }

  // ================================================================== battle
  var S = null;
  var R = { cam: { x: 0, y: 0 }, floats: [], fx: [], casts: [], skillFx: [], trails: [], banner: null, toast: null, shake: 0, flash: 0, lastScene: null, slotFlash: {}, now: 0, phaseDef: null, hideBoss: false, shownResult: false };

  function resetVisualState() {
    R.floats = []; R.fx = []; R.casts = []; R.skillFx = []; R.trails = [];
    R.banner = null; R.toast = null; R.shake = 0; R.flash = 0; R.lastScene = null; R.slotFlash = {};
    R.hideBoss = false; R.shownResult = false;
  }
  function skillById(id) {
    if (!S) return null;
    for (var i = 0; i < S.sk.length; i++) if (S.sk[i].id === id) return S.sk[i];
    if (S.job.mobility && S.job.mobility.id === id) return S.job.mobility;
    return null;
  }
  function fxLayer(fx, kind) {
    return fx && fx[kind] && fx[kind].length ? fx[kind][0] : null;
  }
  function framesDuration(frames) {
    var t = 0;
    for (var i = 0; i < frames.length; i++) t += frames[i].delay || 100;
    return t;
  }

  function pickFrame(frames, startAt, dur, t) {
    if (!frames || !frames.length) return null;
    if (frames.length === 1) return frames[0];
    // Positive durations play once, preserving relative WZ delays even when stretched.
    var total = framesDuration(frames);
    var elapsed = Math.max(0, t - startAt);
    var tt = dur > 0 ? elapsed * total / dur : elapsed % total;
    for (var i = 0; i < frames.length; i++) {
      tt -= frames[i].delay || 100;
      if (tt < 0) return frames[i];
    }
    return frames[frames.length - 1];
  }

  function bodyFrame(frames, key, start, dur, t) {
    // The three breathing poses play forward and back, 0-1-2-1.
    if (key === "stand1" && frames.length === 3) {
      var age = (t - start) % (framesDuration(frames) + frames[1].delay);
      return age >= framesDuration(frames) ? frames[1] : pickFrame(frames, 0, 0, age);
    }
    return pickFrame(frames, start, dur, t);
  }

  function variantAssetPaths(v, paths) {
    v.attacks.forEach(function (at) {
      at.frames.forEach(function (f) { paths.push(f.file); });
      (at.effectFrames || []).forEach(function (f) { paths.push(f.file); });
      (at.warnFrames || []).forEach(function (f) { paths.push(f.file); });
      (at.hitFrames || []).forEach(function (f) { paths.push(f.file); });
    });
    v.specials.forEach(function (sp) {
      sp.frames.forEach(function (f) { paths.push(f.file); });
      (sp.fx || []).forEach(function (f) { paths.push(f.file); });
    });
    return paths;
  }
  // Core set: everything needed to open the fight and render the arena, player and the boss's
  // stand/move/hit animations. The starting phase's boss attacks/specials (plus the jail scene and
  // the death frames) are loaded right after via variantBattleAssets and gated by readiness checks.
  function collectBattleAssets(job, variantIndex) {
    var paths = [B.arena.scene];
    for (var bs in B.bg) {
      var g = B.bg[bs];
      for (var n in g.back) paths.push(g.back[n].file);
      for (var a in g.ani) g.ani[a].forEach(function (f) { paths.push(f.file); });
    }
    ["stand", "move", "hit1"].forEach(function (k) { (DATA.boss.anims[k] || []).forEach(function (f) { paths.push(f.file); }); });
    for (var mid in B.minions) {
      var ms = B.minions[mid].anims;
      for (var an in ms) ms[an].forEach(function (f) { paths.push(f.file); });
    }
    var A = B.chars[job.key].anims;
    for (var k in A) A[k].forEach(function (f) { paths.push(f.file); });
    // skill cast / impact / projectile sprites from Skill.wz
    jobSkills(job).forEach(function (s) {
      var fx = s.fx || {};
      ["effect", "hit", "ball", "special"].forEach(function (kind) {
        (fx[kind] || []).forEach(function (layer) { layer.forEach(function (f) { paths.push(f.file); }); });
      });
    });
    if (job.mobility && job.mobility.icon) paths.push(job.mobility.icon);
    if (job.mobility) {
      (job.mobility.clips || []).forEach(function (c) { c.frames.forEach(function (f) { paths.push(f.file); }); });
      var mfx = job.mobility.fx || {};
      ["effect", "hit", "ball", "special"].forEach(function (kind) {
        (mfx[kind] || []).forEach(function (layer) { layer.forEach(function (f) { paths.push(f.file); }); });
      });
    }
    if (job.invSkill && job.invSkill.icon) paths.push(job.invSkill.icon);
    var u = B.ui;
    paths.push(u.statusbar.backgrnd2, u.statusbar.bar, u.statusbar.hpFlash, u.statusbar.mpFlash);
    for (var d in u.digits) paths.push(u.digits[d]);
    for (var si in u.statusIcons) paths.push(u.statusIcons[si]);
    paths.push(B.items.superPotion.icon, B.items.curePotion.icon, job.herowill.icon);
    jobSkills(job).forEach(function (s) { paths.push(s.icon); });
    return paths;
  }
  function variantBattleAssets(variantIndex) {
    // starting phase's boss moves (attacks + specials), the jail scene (放逐) and the boss death frames;
    // streamed in right after the fight opens, gated per move by attackDefReady / specialDefReady.
    var paths = [];
    if (B.jail && B.jail.scene) paths.push(B.jail.scene);
    (DATA.boss.anims.die1 || []).forEach(function (f) { paths.push(f.file); });
    variantAssetPaths(VARIANTS[variantIndex != null ? variantIndex : ui.startPhase], paths);
    return paths;
  }
  function deferredBattleAssets(variantIndex) {
    // non-blocking set: the other phases' frames, fetched once the starting phase's moves are in
    var paths = [];
    VARIANTS.forEach(function (v, i) { if (i !== variantIndex) variantAssetPaths(v, paths); });
    return paths;
  }
  function attackDefReady(a) {
    return framesReady(a.frames) && framesReady(a.warnFrames) && framesReady(a.hitFrames) && framesReady(a.effectFrames);
  }
  function specialDefReady(sp) {
    if (!framesReady(sp.frames) || !framesReady(sp.fx)) return false;
    if (sp.kind === "banish" && B.jail && B.jail.scene && !assetReady(B.jail.scene)) return false;
    return true;
  }

  // While the player is still on the prep screen, quietly pull the selected job/phase's assets so
  // clicking 开始挑战 usually starts instantly. Core set first, then the boss moves of that phase.
  var preloadTimer = null, preloadKey = "";
  function schedulePreload(delay) {
    clearTimeout(preloadTimer);
    preloadTimer = setTimeout(function () {
      var job = JOB_BY_KEY[ui.jobKey]; if (!job) return;
      var key = ui.jobKey + ":" + ui.startPhase;
      if (preloadKey === key) return;
      preloadKey = key;
      var core = collectBattleAssets(job, ui.startPhase);
      var prog = variantBattleAssets(ui.startPhase);
      loadAll(core).then(function () {
        if (preloadKey !== key) return;
        loadAll(prog);
      });
    }, delay != null ? delay : 250);
  }

  function startBattle() {
    var job = JOB_BY_KEY[ui.jobKey];
    var btn = $("btnStart");
    if (btn.disabled) return;
    btn.disabled = true; btn.textContent = "载入中…";
    var startIdx = ui.startPhase;
    var paths = collectBattleAssets(job, startIdx);
    loadAll(paths, function (d, t) { btn.textContent = "载入中 " + Math.round(d * 100 / t) + "%"; }).then(function () {
      btn.disabled = false; btn.textContent = "开始挑战";
      var st = BE.createBattle(DATA, {
        jobKey: job.key, startPhase: ui.startPhase, phaseMinutes: ui.phaseMinutes, minionHits: ui.minionHits, disableMinions: ui.disableMinions,
        readyAttack: attackDefReady, readySpecial: specialDefReady
      });
      S = {
        st: st, job: job, arch: job.arch, anims: B.chars[job.key].anims,
        sk: jobSkills(job), bind: bindingsFor(job), reverse: {},
        held: { moveLeft: false, moveRight: false, down: false },
        raf: null, lastTs: 0, acc: 0, ended: false
      };
      for (var act in S.bind) if (S.bind[act]) S.reverse[S.bind[act]] = act;
      R.cam = { x: 0, y: 0 }; resetVisualState();
      var cam0 = st.camera(); R.cam.x = cam0.x; R.cam.y = cam0.y;
      $("view-prep").hidden = true; $("view-battle").hidden = false; $("resultMask").hidden = true;
      $("battleTitle").textContent = job.name + " · 挑战班·雷昂（从第 " + (ui.startPhase + 1) + " 阶段开始 · 每阶段 " + ui.phaseMinutes + " 分钟 · " + (ui.disableMinions ? "小怪已禁用" : "小怪受击 " + ui.minionHits + " 次") + "）";
      $("battleHint").textContent = "操作：" + actionsFor(job).map(function (a) { return (S.bind[a.id] ? S.bind[a.id] + " " : "") + a.name.replace("（主攻）", "").replace("（爆发）", ""); }).join(" · ");
      S.lastTs = 0;
      S.raf = requestAnimationFrame(loop);
      // the starting phase's boss moves stream in immediately; once they are done the other phases follow.
      // The engine keeps a move out of the boss's pool until attackDefReady/specialDefReady says its
      // frames are loaded, so a slow connection only costs some idle boss time, never invisible moves.
      var prog = variantBattleAssets(startIdx);
      setTimeout(function () { loadAll(prog).then(function () { loadAll(deferredBattleAssets(startIdx)); }); }, 300);
    });
  }

  function leaveBattle() {
    if (S) { cancelAnimationFrame(S.raf); S.raf = null; }
    S = null;
    $("view-battle").hidden = true; $("resultMask").hidden = true; $("view-prep").hidden = false;
    refreshPreviewName(); drawCharPreview();
  }

  function onKeyDown(e) {
    if (!S || kc.open) return;
    var kid = keyIdFromEvent(e);
    if (!kid) return;
    var act = S.reverse[kid];
    if (!act) {
      if (e.key === "Escape" && $("resultMask").hidden && S.st.mode !== "transition") { quitBattle(); if (e.preventDefault) e.preventDefault(); }
      return;
    }
    if ($("resultMask").hidden === false) return;
    e.preventDefault();
    if (act === "moveLeft" || act === "moveRight" || act === "down") { S.held[act] = true; return; }
    if (e.repeat) return;
    if (act.indexOf("skill") === 0) S.st.input.heldSkills.unshift(+act.slice(5));
    if (act === "jump") S.st.press("jump");
    else if (act === "move") S.st.press("move");
    else if (act === "inv") S.st.press("inv");
    else if (act === "super") S.st.press("super");
    else if (act === "cure") S.st.press("cure");
    else if (act === "will") S.st.press("will");
    else if (act.indexOf("skill") === 0) S.st.press("skill:" + act.slice(5));
  }
  function onKeyUp(e) {
    if (!S) return;
    var kid = keyIdFromEvent(e);
    if (!kid) return;
    var act = S.reverse[kid];
    if (act === "moveLeft" || act === "moveRight" || act === "down") { S.held[act] = false; if (e.preventDefault) e.preventDefault(); }
    else if (act && act.indexOf("skill") === 0) {
      var held = S.st.input.heldSkills;
      var idx = held.indexOf(+act.slice(5));
      if (idx >= 0) held.splice(idx, 1);
    }
  }

  function loop(ts) {
    if (!S) return;
    S.raf = requestAnimationFrame(loop);
    var dt = S.lastTs ? Math.min(250, ts - S.lastTs) : 16;
    S.lastTs = ts;
    R.now = ts;
    var st = S.st;
    st.input.move = (S.held.moveRight ? 1 : 0) - (S.held.moveLeft ? 1 : 0);
    st.input.down = S.held.down;
    S.acc += dt;
    var steps = 0, maxSteps = Math.ceil(250 / C.STEP);
    while (S.acc >= C.STEP && steps < maxSteps) {
      st.step(); S.acc -= C.STEP; steps++;
      handleEvents();
    }
    if (S.acc > C.STEP * maxSteps) S.acc = 0;
    render();
    if (st.over && !R.shownResult && !S.ended && st.result !== "quit") {
      if (st.t - st.resultAt > 900) { S.ended = true; showResult(st); }
    }
  }

  // ------------------------------------------------------------------ events → visuals
  function floatText(x, y, text, o) {
    o = o || {};
    R.floats.push({ x: x, y: y, text: text, born: S.st.t, life: o.life || 950, color: o.color || "#ffb400", size: o.size || 3, kind: o.kind || "num", vy: o.vy || 46, crit: !!o.crit });
    if (R.floats.length > 60) R.floats.shift();
  }
  function toast(text, ms) { R.toast = { text: text, until: S.st.t + (ms || 1500) }; }
  function banner(title, sub, ms, style) { R.banner = { title: title, sub: sub || "", born: S.st.t, until: S.st.t + (ms || 1800), style: style || "" }; }

  function handleEvents() {
    var st = S.st;
    var evs = st.drain();
    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i];
      switch (ev.type) {
        case "phaseStart":
          R.phaseDef = st.phase;
          R.hideBoss = false;
          banner("第 " + (ev.index + 1) + " 阶段 · " + ev.label + " 班·雷昂", "HP " + fmtBig(ev.maxHp) + " · 限时 " + Math.round(st.cfg.phaseMinutes * 60) + " 秒", 2000, "phase");
          R.flash = Math.max(R.flash, 0.5);
          break;
        case "phaseClear":
          R.shake = 8; R.flash = 0.6;
          R.hideBoss = false;
          break;
        case "win":
          R.shake = 6;
          break;
        case "lose":
          R.shake = 6;
          break;
        case "bossAttack":
          if (ui.showHints) {
            if (ev.key === "swordrain") toast("连环剑雨！躲到落点之间的空隙", 1400);
            else if (ev.key === "judgment") toast("光柱审判！光柱标记后 2.2 秒同时落下，躲到光柱之间的空隙", 2900);
            else if (ev.key === "lasereye") toast("狮王激光眼！跳起来（Alt）越过光束；中招会强制趴下并被魅惑 5 秒（不能吃药）", 1600);
            else if (ev.key === "sentence") toast("狮王剑·断罪（横向冲击波）！按住 ↓ 趴下躲避（命中后 HP/MP 变为 1，100% 概率眩晕 5 秒）", 1600);
          }
          break;
        case "bossSpecial":
          if (ui.showHints) R.banner = { title: ev.name, sub: ev.desc, born: st.t, until: st.t + 2000, style: "special" };
          break;
        case "bossShield":
          if (ui.showHints) toast("圣盾护体：7 秒内受到的伤害大幅降低", 1800);
          break;
        case "bossHit": {
          var col = ev.elem === 0 ? "#b8b8b8" : ev.crit ? "#ff5a1a" : "#ffb400";
          floatText(ev.x, ev.y + Math.random() * 30, fmtNum(ev.total), { color: col, size: ev.crit ? 4 : 3, crit: ev.crit, life: 1000 });
          break;
        }
        case "minionHit":
          floatText(ev.x, ev.y - 10, ev.hitsLeft + "/" + ev.total, { color: "#ffffff", size: 2, life: 700, kind: "text2" });
          break;
        case "minionDie":
          floatText(ev.x, ev.y - 60, "击破!", { color: "#ffe08a", size: 2, life: 800, kind: "text2" });
          break;
        case "playerCast": {
          if (ev.role === "move") R.slotFlash.move = st.t + 180;
          else R.slotFlash["skill" + ev.idx] = st.t + 180;
          var skc = skillById(ev.skillId);
          R.casts.push({
            skill: skc, startAt: ev.t, castMs: ev.castMs || (skc ? skc.castMs : 0) || 0, lockMs: ev.lockMs || 0,
            spd: ev.spd || 1,
            marks: ev.marks.map(function (at) { return (at - ev.t) / ev.spd; }),
            x: ev.x, y: ev.y, facing: ev.facing, idx: ev.idx, invuln: !!ev.invuln, move: ev.move || null,
            reach: C.ARCH_REACH[S.arch] || 180
          });
          if (R.casts.length > 8) R.casts.shift();
          break;
        }
        case "skillMark": {
          var skm = skillById(ev.skillId);
          // per-hit impact: WZ 'hit' layer, or 'special' for skills that only have a special impact (暗杀, 创世之破)
          var hfm = skm && skm.fx ? ((skm.fx.hit && skm.fx.hit[0]) || (skm.fx.special && skm.fx.special[0])) || null : null;
          if (hfm && hfm.length) {
            R.skillFx.push({ kind: "hit", frames: hfm, x: ev.x, y: ev.y, born: st.t, dur: framesDuration(hfm) * ev.spd, facing: ev.facing, skillId: ev.skillId });
          }
          break;
        }
        case "skillInvuln":
          R.slotFlash["skill" + (ev.idx != null ? ev.idx : 0)] = st.t + 300;
          floatText(st.player.x, st.player.y - 104, "施放无敌!", { color: "#9fd0ff", size: 2, kind: "text2", life: 800 });
          break;
        case "dodge":
          floatText(ev.x, ev.y, "闪避!", { color: "#9fe8ff", size: 2, kind: "text2", life: 800 });
          break;
        case "stanceProc":
          floatText(ev.x, ev.y, "稳如泰山", { color: "#ffe08a", size: 2, kind: "text2", life: 800 });
          break;
        case "magicGuard":
          floatText(st.player.x + 14, st.player.y - 84, "魔法盾 -" + fmtNum(ev.absorbed) + "MP", { color: "#8fd0ff", size: 2, kind: "text2", life: 750 });
          break;
        case "invulnSkill":
          R.flash = Math.max(R.flash, 0.35);
          R.slotFlash.inv = st.t + 400;
          toast(ev.name + "：无敌 " + Math.round(ev.timeMs / 1000) + " 秒", 1500);
          floatText(st.player.x, st.player.y - 108, "无敌!", { color: "#ffd24a", size: 3, kind: "text2", life: 1100 });
          break;
        case "teleport":
          R.slotFlash.move = st.t + 180;
          R.trails.push({ kind: "teleport", fromX: ev.fromX, x: ev.x, y: ev.y, born: st.t, until: st.t + 280 });
          break;
        case "dash":
          R.slotFlash.move = st.t + 180;
          R.trails.push({ kind: "dash", fromX: ev.fromX, x: ev.x, y: ev.y, born: st.t, until: st.t + 260 });
          break;
        case "doubleJump":
          R.slotFlash.jump = st.t + 150;
          R.trails.push({ kind: "jump", fromX: ev.x, x: ev.x, y: ev.y, born: st.t, until: st.t + 220 });
          break;
        case "miss":
          floatText(ev.x, ev.y, "MISS", { color: "#d8d8d8", size: 2, life: 700, kind: "text2" });
          break;
        case "blocked":
          if (ev.reason === "mp") toast("MP 不足", 900);
          else if (ev.reason === "hp") toast("HP 不足：需高于 50%", 1100);
          else if (ev.reason === "seal") toast("被封印：无法使用技能", 1100);
          else if (ev.reason === "curse") toast("被诅咒：无法使用药水", 1100);
          else if (ev.reason === "charm") toast("被魅惑：无法使用药水", 1100);
          else if (ev.reason === "willcd") toast("勇士的意志冷却中", 1000);
          else if (ev.reason === "invelcd") toast("无敌技能冷却中", 1000);
          else if (ev.reason === "immune") toast(ev.elem + "属性攻击对当前阶段无效", 1200);
          break;
        case "playerHit":
          R.shake = Math.max(R.shake, ev.dmg > 6000 ? 6 : 4);
          R.slotFlash.hp = st.t + 260;
          if (ev.setToOne) {
            R.flash = Math.max(R.flash, 0.35);
            R.slotFlash.mp = st.t + 260;
            floatText(ev.x, ev.y - 30, "HP/MP → 1", { color: "#ff3030", size: 3, life: 1100, kind: "text2" });
          } else if (ev.dmg > 0) floatText(ev.x + (Math.random() * 20 - 10), ev.y - 30, fmtNum(ev.dmg), { color: ev.deadly ? "#ff2020" : "#ff5a5a", size: ev.deadly ? 4 : 3, crit: ev.deadly, life: 1000 });
          if (ev.deadly) floatText(ev.x, ev.y - 90, "DEADLY!", { color: "#ff2020", size: 2, life: 900, kind: "text2" });
          break;
        case "poisonTick":
          R.shake = Math.max(R.shake, 1);
          floatText(ev.x, ev.y - 30, fmtNum(ev.dmg), { color: "#c86bff", size: 3, life: 800 });
          break;
        case "status":
          R.slotFlash["status" + ev.id] = st.t + 500;
          toast("受到「" + ev.kind + "」（" + ev.time + " 秒）" + (ev.id === 128 ? "：强制趴下，不能行动与吃药" : ""), 1500);
          break;
        case "statusClear":
          if (ev.why === "cure") floatText(st.player.x, st.player.y - 96, "异常解除", { color: "#8dff8d", size: 2, kind: "text2", life: 800 });
          break;
        case "heal":
          if (ev.kind === "super") floatText(st.player.x, st.player.y - 96, "HP/MP 全满", { color: "#7dff7d", size: 2, kind: "text2", life: 800 });
          else if (ev.kind === "cure") floatText(st.player.x, st.player.y - 96, "万能疗伤药", { color: "#9fd0ff", size: 2, kind: "text2", life: 800 });
          R.slotFlash[ev.kind] = st.t + 250;
          break;
        case "will":
          R.flash = Math.max(R.flash, 0.45);
          floatText(st.player.x, st.player.y - 100, "勇士的意志！", { color: "#ffe08a", size: 2, kind: "text2", life: 1100 });
          R.slotFlash.will = st.t + 250;
          break;
        case "summon":
          floatText(ev.x, ev.y - 70, "召唤", { color: "#ffb7a0", size: 2, kind: "text2", life: 650 });
          break;
        case "swordImpact":
          R.shake = Math.max(R.shake, 2.5);
          break;
        case "pillarImpact":
          R.shake = Math.max(R.shake, 4);
          break;
        case "banish":
          R.flash = 1;
          banner("放逐！", "被班·雷昂放逐到了空中监狱", 1700, "banish");
          break;
        case "jailReturn":
          R.flash = 0.6;
          toast("坠落途中被传送回接见室", 1500);
          break;
        case "specialFx":
          R.fx.push({ kind: ev.kind, x: ev.x, y: ev.y, frames: ev.frames, born: st.t, until: ev.until });
          break;
        default:
          break;
      }
    }
    // expire fx
    for (var j = R.fx.length - 1; j >= 0; j--) if (st.t >= R.fx[j].until) R.fx.splice(j, 1);
    for (var c = R.casts.length - 1; c >= 0; c--) {
      var cc = R.casts[c];
      if (st.t > cc.startAt + Math.max(cc.lockMs, cc.castMs, 300) + 450) R.casts.splice(c, 1);
    }
    for (var f2 = R.skillFx.length - 1; f2 >= 0; f2--) if (st.t > R.skillFx[f2].born + R.skillFx[f2].dur + 80) R.skillFx.splice(f2, 1);
    for (var tr = R.trails.length - 1; tr >= 0; tr--) if (st.t > R.trails[tr].until) R.trails.splice(tr, 1);
  }

  // ------------------------------------------------------------------ rendering
  var digitCache = {};
  function tintedDigit(ch, color) {
    var key = ch + "|" + color;
    if (digitCache[key]) return digitCache[key];
    var src = img(B.ui.digits[ch]);
    if (!ready(src)) return null;
    var c = document.createElement("canvas"); c.width = src.naturalWidth; c.height = src.naturalHeight;
    var x = c.getContext("2d");
    x.imageSmoothingEnabled = false;
    x.drawImage(src, 0, 0);
    x.globalCompositeOperation = "source-in";
    x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    digitCache[key] = c;
    return c;
  }
  function drawNum(ctx, str, x, y, scale, color, align, shadow) {
    var glyphs = [], total = 0, i;
    for (i = 0; i < str.length; i++) {
      var ch = str[i];
      var key = ch === "/" ? "slash" : ch === "%" ? "percent" : (/[0-9]/.test(ch) ? ch : null);
      if (key == null) { glyphs.push({ ch: ch, w: 4 }); total += 4 * scale + (scale - 1); continue; }
      var src = img(B.ui.digits[key]);
      var w = ready(src) ? src.naturalWidth : 5;
      glyphs.push({ ch: key, w: w });
      total += w * scale + (scale - 1);
    }
    var cx = align === "center" ? x - total / 2 : align === "right" ? x - total : x;
    var passes = shadow ? [{ dx: Math.max(1, scale - 1), dy: Math.max(1, scale - 1), color: "#20140a" }, { dx: 0, dy: 0, color: color }] : [{ dx: 0, dy: 0, color: color }];
    for (var p = 0; p < passes.length; p++) {
      var px = cx + passes[p].dx, py = y + passes[p].dy;
      for (i = 0; i < glyphs.length; i++) {
        var g = glyphs[i];
        if (g.ch === "/" || g.ch === "%" || /[0-9]/.test(g.ch)) {
          var c = tintedDigit(g.ch, passes[p].color);
          if (c) ctx.drawImage(c, Math.round(px), Math.round(py), g.w * scale, c.height * scale);
        } else {
          ctx.font = "bold " + (7 * scale) + "px SimSun, monospace";
          ctx.textBaseline = "top"; ctx.textAlign = "left";
          ctx.fillStyle = passes[p].color;
          ctx.fillText(g.ch, px, py);
        }
        px += g.w * scale + (scale - 1);
      }
    }
  }
  function txt(ctx, s, x, y, color, size, align, outline) {
    ctx.font = "bold " + (size || 12) + "px SimSun, 'MS Gothic', monospace";
    ctx.textBaseline = "top"; ctx.textAlign = align || "left";
    if (outline !== false) {
      ctx.lineWidth = 2; ctx.strokeStyle = outline || "#000000"; ctx.lineJoin = "round";
      ctx.strokeText(s, x, y);
    }
    ctx.fillStyle = color; ctx.fillText(s, x, y);
  }

  function drawFrame(ctx, fr, wx, wy, facing, cam, opt) {
    opt = opt || {};
    if (!fr) return;
    var im = img(fr.file);
    if (!ready(im)) return;
    ctx.save();
    if (opt.flash) ctx.filter = "brightness(2.6) saturate(0.25)";
    if (opt.alpha != null) ctx.globalAlpha *= opt.alpha;
    // Character.wz / Mob.wz sprites are authored facing LEFT; flip when facing right.
    if (facing > 0) {
      ctx.translate(Math.round(wx - cam.x), Math.round(wy - cam.y));
      ctx.scale(-1, 1);
      ctx.drawImage(im, -fr.ox, -fr.oy);
    } else {
      ctx.drawImage(im, Math.round(wx - fr.ox - cam.x), Math.round(wy - fr.oy - cam.y));
    }
    ctx.restore();
  }

  function drawBg(ctx, sceneDef, cam, front) {
    var layers = sceneDef.bgLayers;
    for (var i = 0; i < layers.length; i++) {
      var l = layers[i];
      if ((l.front || 0) !== front) continue;
      var g = B.bg[l.bS];
      if (!g) continue;
      var im = null;
      if (l.ani) {
        var fr = g.ani[String(l.no)];
        if (fr && fr.length) { var f = fr[Math.floor((R.now / (1000 / 12)) % fr.length) % fr.length]; im = img(f.file); }
      } else {
        var b = g.back[String(l.no)];
        if (b) im = img(b.file);
      }
      if (!ready(im)) continue;
      var tw = im.naturalWidth, th = im.naturalHeight;
      var bx = l.x + l.rx * cam.x / 100;
      var by = l.y + l.ry * cam.y / 100;
      var tileH = l.type === 1 || l.type === 3 || l.type === 4;
      var tileV = l.type === 2 || l.type === 3;
      var xs, ys, j, k;
      if (tileH) { var start = ((bx % tw) + tw) % tw - tw; xs = []; for (j = start; j < 800; j += tw) xs.push(Math.round(j)); }
      else xs = [Math.round(bx)];
      if (tileV) { ys = []; for (k = (((by % th) + th) % th - th); k < 600; k += th) ys.push(Math.round(k)); }
      else ys = [Math.round(by)];
      if (l.f) {
        for (j = 0; j < xs.length; j++) for (k = 0; k < ys.length; k++) {
          ctx.save(); ctx.translate(xs[j] + tw, ys[k]); ctx.scale(-1, 1); ctx.drawImage(im, 0, 0); ctx.restore();
        }
      } else {
        for (j = 0; j < xs.length; j++) for (k = 0; k < ys.length; k++) ctx.drawImage(im, xs[j], ys[k]);
      }
    }
  }

  function bossAnimFrames(b, st) {
    var shared = DATA.boss.anims;
    if (b.anim === "stand") return { frames: shared.stand, dur: 0 };
    if (b.anim === "move") return { frames: shared.move, dur: 0 };
    if (b.anim === "die1") return framesReady(shared.die1) ? { frames: shared.die1, dur: 2400 } : { frames: shared.stand, dur: 0 };
    if (b.action) {
      var d = b.action.def;
      return { frames: d.frames, dur: Math.max(200, b.action.endAt - b.action.startAt) };
    }
    return { frames: shared.stand, dur: 0 };
  }

  function drawBoss(ctx, st, cam) {
    var b = st.boss;
    if (R.hideBoss || (st.transition && st.t >= st.transition.startAt + 400)) return;
    if (st.t - b.hitFlashAt < 0 && false) return;
    var shared = DATA.boss.anims;
    var res = bossAnimFrames(b, st);
    if (!res.frames || !res.frames.length) res.frames = shared.stand;
    var fr = pickFrame(res.frames, b.animStart, res.dur, st.t);
    // shield aura
    if (st.t < b.shieldUntil) {
      var a = 0.16 + 0.06 * Math.sin(st.t / 120);
      var cxw = b.x - cam.x, cyw = b.y - 150 - cam.y;
      ctx.save(); ctx.globalAlpha = a * 2; ctx.fillStyle = "#7aa8ff";
      ctx.beginPath(); ctx.arc(cxw, cyw, 150, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.85; ctx.lineWidth = 2; ctx.strokeStyle = "#c8dcff"; ctx.stroke();
      ctx.restore();
      var shIcon = img(B.ui.statusIcons.shield);
      if (ready(shIcon)) ctx.drawImage(shIcon, Math.round(b.x - 18 - cam.x), Math.round(b.y - 345 - cam.y));
    }
    drawFrame(ctx, fr, b.x, b.y, b.facing, cam, { flash: st.t - b.hitFlashAt < 90 });
    // boss action hit sparks / sword beam
    var act = b.action;
    if (act && act.kind === "attack") {
      var a = act.def;
      if (a.key !== "swordrain" && a.key !== "judgment" && (a.hitFrames || []).length && st.t >= act.hitAt - 30 && st.t < act.hitAt + 320) {
        var hf = pickFrame(a.hitFrames, act.hitAt - 30, 340, st.t);
        drawFrame(ctx, hf, b.x, b.y, act.facing, cam, {});
      }
      if ((a.effectFrames || []).length && st.t >= act.startAt + res.dur * 0.3 && st.t <= act.endAt + 80) {
        var ef = pickFrame(a.effectFrames, act.startAt + res.dur * 0.3, res.dur * 0.7, st.t);
        drawFrame(ctx, ef, b.x, b.y, act.facing, cam, {});
      }
    }
  }

  function drawMinion(ctx, st, m, cam) {
    var anims = m.def.anims;
    var frames = anims[m.anim] || anims.move || anims.stand;
    var dur = (m.state === "attack" || m.state === "dying") ? (m.animDur || 0) : 0;
    var fr = pickFrame(frames, m.animStart, dur, st.t);
    if (!fr) return;
    if (m.state === "dying") {
      // die animation plays once, then fades
      var prog = clamp((st.t - m.dieAt) / Math.max(600, m.animDur || 900), 0, 1);
      drawFrame(ctx, fr, m.x, m.y, m.facing, cam, { alpha: prog > 0.85 ? 0.5 : 1 });
    } else {
      drawFrame(ctx, fr, m.x, m.y, m.facing, cam, { flash: st.t - m.hitFlashAt < 80 });
    }
    if (m.state !== "dying") {
      // remaining hits pips
      var label = m.hitsLeft + "/" + m.hitsTotal;
      txt(ctx, label, Math.round(m.x - cam.x), Math.round(m.y - 92 - cam.y), "#ffe9a8", 11, "center", "#20140a");
    }
  }

  function castClipFrame(skill, elapsed, spd) {
    var clips = skill && skill.clips;
    if (!clips || !clips.length) return null;
    elapsed = elapsed / (spd || 1);
    var cur = null;
    for (var i = 0; i < clips.length; i++) if (elapsed >= clips[i].startMs) cur = clips[i];
    if (!cur) cur = clips[0];
    if (!cur || !cur.frames || !cur.frames.length) return null;
    return pickFrame(cur.frames, cur.startMs, clips.length === 1 ? skill.castMs : cur.durMs, elapsed);
  }
  function castTarget(c, st) {
    var reach = c.reach || 180;
    var x1 = c.facing > 0 ? c.x - 20 : c.x - reach - 110, x2 = c.facing > 0 ? c.x + reach + 110 : c.x + 20;
    var b = st.boss;
    if (st.mode === "fight" && b && b.hp > 0 && b.x >= x1 && b.x <= x2) return { x: b.x - c.facing * 30, y: b.y - 130 };
    var best = null, bd = 1e9;
    for (var i = 0; i < st.minions.length; i++) {
      var m = st.minions[i];
      if (!m.alive || m.state === "dying" || m.x < x1 || m.x > x2) continue;
      var d = Math.abs(m.x - c.x);
      if (d < bd) { bd = d; best = m; }
    }
    if (best) return { x: best.x, y: best.y - 44 };
    return { x: c.x + c.facing * (reach - 10), y: c.y - 60 };
  }

  function drawPlayer(ctx, st, cam) {
    var p = st.player, A = S.anims;
    var key = "stand1", dur = 0, start = p.animStart, fr = null;
    if (p.dead) key = "dead";
    else if (st.scene === "jail") key = "jump";
    else if (p.knock) key = "jump";
    else if (p.attack && p.attack.skill && p.attack.skill.clips && p.attack.skill.clips.length) {
      // real skill cast animation (WZ action clip frames)
      fr = castClipFrame(p.attack.skill, st.t - p.attack.startAt, p.attack.spd);
    } else if (p.anim === "attack") { key = "attack"; dur = p.animDur; start = p.animStart; }
    else if (p.moveAct && p.moveAct.kind === "dash") key = "jump";
    else if (!p.onGround) key = "jump";
    else if (p.prone) key = "prone";
    else if (p.anim === "walk1") key = "walk1";
    if (!fr) {
      var frames = A[key] || A.stand1;
      fr = bodyFrame(frames, key, start, dur, st.t);
    }
    var invKind = p.invulnKind || "";
    var alpha = 1;
    if (st.t < p.invulnUntil && (invKind === "hit" || invKind === "banish" || invKind === "")) { if (Math.floor(st.t / 70) % 2 === 0) alpha = 0.55; }
    if (st.t < p.invulnUntil && invKind === "dodge") { if (Math.floor(st.t / 45) % 2 === 0) alpha = 0.4; }
    // invincibility aura (skill-granted or invincibility skill)
    if (st.t < p.invulnUntil && (invKind === "inv" || invKind === "skill")) {
      ctx.save();
      var ax = Math.round(p.x - cam.x), ay = Math.round(p.y - 44 - cam.y);
      var pulse = 0.5 + 0.5 * Math.sin(st.t / 90);
      ctx.globalAlpha = invKind === "inv" ? 0.28 + 0.14 * pulse : 0.18 + 0.08 * pulse;
      ctx.fillStyle = invKind === "inv" ? "#ffd24a" : "#7ab8ff";
      ctx.beginPath(); ctx.ellipse(ax, ay, 32, 50, 0, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.85; ctx.lineWidth = 2; ctx.strokeStyle = invKind === "inv" ? "#fff0a8" : "#bfe0ff"; ctx.stroke();
      ctx.restore();
    }
    // seduce: pink tint overlay via filter
    var opt = { alpha: alpha, flash: st.t - p.hitFlashAt < 90 };
    var seduced = p.statuses[128] && st.t < p.statuses[128].until;
    ctx.save();
    if (seduced) { ctx.filter = "saturate(2.2) hue-rotate(-20deg)"; }
    drawFrame(ctx, fr, p.x, p.y, p.facing, cam, opt);
    ctx.restore();
    // frozen sprite
    var fz = p.statuses[127];
    if (fz && st.t < fz.until && fz.fx && fz.fx.length) {
      var ff = fz.fx[Math.floor(st.t / 110) % fz.fx.length];
      var fim = img(ff.file);
      if (ready(fim)) ctx.drawImage(fim, Math.round(p.x - ff.w / 2 - cam.x), Math.round(p.y - 44 - ff.h / 2 - cam.y));
    }
    // item use flash: potion icon above head
    if (p.state === "item" && p.item) {
      var it = p.item.kind === "super" ? B.items.superPotion : B.items.curePotion;
      var ic = img(it.icon);
      if (ready(ic)) ctx.drawImage(ic, Math.round(p.x - 16 - cam.x), Math.round(p.y - 112 - cam.y), 32, 32);
    }
    // charging will flash
    if (st.t < p.invulnUntil && st.t > p.invulnUntil - 200) { /* skip */ }
  }

  function drawOverheadStatus(ctx, st, cam) {
    var p = st.player;
    if (p.dead || st.scene !== "arena") return;
    var ids = [120, 121, 122, 123, 124, 125, 126, 127, 128, 132];
    var list = [];
    for (var i = 0; i < ids.length; i++) {
      var rec = p.statuses[ids[i]];
      if (rec && st.t < rec.until) list.push(rec);
    }
    if (!list.length) return;
    var sz = 24, gap = 2, total = list.length * sz + (list.length - 1) * gap;
    var x0 = Math.round(p.x - total / 2 - cam.x), y0 = Math.round(p.y - 118 - cam.y);
    for (var j = 0; j < list.length; j++) {
      var r = list[j], x = x0 + j * (sz + gap);
      ctx.save();
      ctx.fillStyle = "rgba(8,14,28,0.82)"; ctx.fillRect(x, y0, sz, sz);
      ctx.strokeStyle = "#ffcf6b"; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y0 + 0.5, sz - 1, sz - 1);
      var ic = img(B.ui.statusIcons[String(r.id)]);
      if (ready(ic)) {
        var sc = Math.min((sz - 4) / ic.naturalWidth, (sz - 4) / ic.naturalHeight, 1.6);
        var dw = Math.round(ic.naturalWidth * sc), dh = Math.round(ic.naturalHeight * sc);
        ctx.drawImage(ic, Math.round(x + sz / 2 - dw / 2), Math.round(y0 + sz / 2 - dh / 2), dw, dh);
      } else txt(ctx, r.kind || "", x + sz / 2, y0 + 6, "#fff", 10, "center");
      var secs = Math.max(0, Math.ceil((r.until - st.t) / 1000));
      txt(ctx, String(secs), x + sz / 2, y0 + sz - 11, "#ffe08a", 10, "center", "#20140a");
      ctx.restore();
    }
  }

  function drawCastFx(ctx, st, cam) {
    for (var ci = 0; ci < R.casts.length; ci++) {
      var c = R.casts[ci], sk = c.skill;
      if (!sk) continue;
      var age = (st.t - c.startAt) / (c.spd || 1);
      if (age < 0) continue;
      // Attached effects travel with a moving caster, then stay at the last position.
      if (st.player.attack && st.player.attack.startAt === c.startAt) {
        c.x = st.player.x; c.y = st.player.y;
      } else if (st.t < c.startAt + c.lockMs) {
        R.casts.splice(ci--, 1);
        continue;
      }
      var fxd = sk.fx || {};
      var effs = fxd.effect || [];
      for (var li = 0; li < effs.length; li++) {
        var layer = effs[li];
        if (!layer || !layer.length) continue;
        var ld = framesDuration(layer);
        var lead = sk.castMs > 900 ? Math.round(Math.max(0, sk.castMs - Math.min(ld, sk.castMs)) * 0.4) : 0;
        var stretch = 0;
        if (sk.hitMarks && sk.hitMarks.length > 1 && ld >= sk.castMs * 0.5) {
          // long multi-hit layer (金手指's punch flurry): play it once across the whole hit window
          lead = Math.max(0, sk.hitMarks[0] - 100);
          stretch = Math.max(ld, sk.hitMarks[sk.hitMarks.length - 1] + 160 - lead);
        }
        if (age < lead || age >= lead + (stretch || ld)) continue;
        var f = pickFrame(layer, lead, stretch || ld, age);
        if (f) drawFrame(ctx, f, c.x, c.y, c.facing, cam, {});
      }
      var ball = fxLayer(fxd, "ball");
      if (ball && ball.length) {
        var marks = c.marks;
        for (var mi = 0; mi < marks.length; mi++) {
          var t1 = marks[mi], gap = t1 - (marks[mi - 1] || 0);
          var fly = Math.min(gap, 360, Math.max(140, Math.round(gap * 0.6)));
          var t0 = t1 - fly;
          if (age < t0 || age >= t1) continue;
          var u = clamp((age - t0) / Math.max(1, fly), 0, 1);
          var tg = castTarget(c, st);
          var fromX = c.x + c.facing * 22, fromY = c.y - 46;
          var px = fromX + (tg.x - fromX) * u, py = fromY + (tg.y - fromY) * u;
          var bf = pickFrame(ball, t0, 0, age);
          if (bf) drawFrame(ctx, bf, px, py, c.facing, cam, {});
        }
      }
    }
    // per-hit impact flashes
    for (var hi = 0; hi < R.skillFx.length; hi++) {
      var sx = R.skillFx[hi];
      if (st.t < sx.born || st.t > sx.born + sx.dur) continue;
      var sf = pickFrame(sx.frames, sx.born, sx.dur, st.t);
      if (sf) drawFrame(ctx, sf, sx.x, sx.y, sx.facing, cam, {});
    }
    // movement trails
    for (var ti = 0; ti < R.trails.length; ti++) {
      var tr = R.trails[ti];
      var ageT = st.t - tr.born, lifeT = Math.max(1, tr.until - tr.born), pr = clamp(ageT / lifeT, 0, 1);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 0.6 * (1 - pr));
      if (tr.kind === "jump") {
        var jx = Math.round(tr.x - cam.x), jy = Math.round(tr.y - cam.y + 20 + pr * 26);
        ctx.fillStyle = "#ffe9a8";
        ctx.fillRect(jx - 14 - pr * 10, jy, 28 + pr * 20, 3);
      } else {
        var ax0 = Math.round(Math.min(tr.fromX, tr.x) - cam.x), ax1 = Math.round(Math.max(tr.fromX, tr.x) - cam.x);
        var hy = Math.round(tr.y - 58 - cam.y - pr * 16);
        var ag = ctx.createLinearGradient(ax0, 0, ax1, 0);
        ag.addColorStop(0, "rgba(160,220,255,0)");
        ag.addColorStop(0.5, tr.kind === "teleport" ? "rgba(160,220,255,0.9)" : "rgba(220,235,255,0.8)");
        ag.addColorStop(1, "rgba(160,220,255,0)");
        ctx.fillStyle = ag;
        ctx.fillRect(ax0, hy, Math.max(6, ax1 - ax0), 54);
      }
      ctx.restore();
    }
  }

  function drawEffects(ctx, st, cam, floorY) {
    // sword rain zones
    for (var i = 0; i < st.zones.length; i++) {
      var z = st.zones[i];
      if (st.t >= z.warnAt && st.t < z.impactAt) {
        var wf = z.warnFrames || [];
        if (wf.length) {
          var fr = pickFrame(wf, z.warnAt, z.impactAt - z.warnAt, st.t);
          drawFrame(ctx, fr, z.cx, floorY + 6, -1, cam, { alpha: 0.92 });
        }
      } else if (st.t >= z.impactAt && st.t < z.doneAt) {
        var prog = (st.t - z.impactAt) / (z.doneAt - z.impactAt);
        // light beam
        ctx.save();
        ctx.globalAlpha = Math.max(0, 0.7 * (1 - prog));
        var g = ctx.createLinearGradient(0, floorY - 300 - cam.y, 0, floorY - cam.y);
        g.addColorStop(0, "rgba(180,220,255,0)"); g.addColorStop(0.5, "rgba(170,215,255,0.9)"); g.addColorStop(1, "rgba(255,255,255,1)");
        ctx.fillStyle = g;
        ctx.fillRect(Math.round(z.cx - 26 - cam.x), Math.round(floorY - 300 - cam.y), 52, 300);
        ctx.restore();
        // slash sprite
        var atk = null, atks = (R.phaseDef || st.phase).attacks;
        for (var k = 0; k < atks.length; k++) if (atks[k].key === "swordrain") atk = atks[k];
        if (atk && (atk.hitFrames || []).length) {
          var hf = pickFrame(atk.hitFrames, z.impactAt, z.doneAt - z.impactAt, st.t);
          drawFrame(ctx, hf, z.cx, floorY, z.face || -1, cam, {});
        }
      }
    }
    // judgment pillars
    for (var j = 0; j < st.hazards.length; j++) {
      var h = st.hazards[j];
      if (h.kind !== "pillar") continue;
      if (st.t >= h.warnAt && st.t < h.hitAt) {
        var wfs = h.frames || [];
        if (wfs.length) {
          var pfr = pickFrame(wfs, h.warnAt, h.hitAt - h.warnAt, st.t);
          drawFrame(ctx, pfr, h.x, floorY + 4, -1, cam, { alpha: 0.9 });
        }
      } else if (st.t >= h.hitAt && st.t < h.doneAt) {
        var pr = (st.t - h.hitAt) / (h.doneAt - h.hitAt);
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - pr * pr);
        var g2 = ctx.createLinearGradient(0, floorY - 600 - cam.y, 0, floorY - cam.y);
        g2.addColorStop(0, "rgba(255,240,180,0)"); g2.addColorStop(0.35, "rgba(255,238,170,0.95)"); g2.addColorStop(1, "rgba(255,255,255,1)");
        ctx.fillStyle = g2;
        var bw = 34 + pr * 26;
        ctx.fillRect(Math.round(h.x - bw - cam.x), Math.round(floorY - 600 - cam.y), bw * 2, 600);
        // ground burst
        ctx.globalAlpha = Math.max(0, 0.8 * (1 - pr));
        ctx.fillStyle = "rgba(255,250,210,0.9)";
        ctx.fillRect(Math.round(h.x - 90 - pr * 60 - cam.x), Math.round(floorY - 16 - cam.y), 180 + pr * 120, 14);
        ctx.restore();
      }
    }
    // special fx (banish vortex etc.)
    for (var f = 0; f < R.fx.length; f++) {
      var fx = R.fx[f];
      if (!fx.frames || !fx.frames.length) continue;
      var idx = Math.floor((st.t - fx.born) / 80) % fx.frames.length;
      var ffr = fx.frames[idx];
      var fim = img(ffr.file);
      if (ready(fim)) ctx.drawImage(fim, Math.round(fx.x - ffr.w / 2 - cam.x), Math.round(fx.y - ffr.h / 2 - cam.y));
    }
    // player skill cast animations / projectiles / impact flashes / movement trails
    drawCastFx(ctx, st, cam);
    // status icons floating above the player's head
    drawOverheadStatus(ctx, st, cam);
    // floating texts
    for (var q = R.floats.length - 1; q >= 0; q--) {
      var fl = R.floats[q];
      var age = st.t - fl.born;
      if (age > fl.life) { R.floats.splice(q, 1); continue; }
      var pr2 = age / fl.life;
      var fx2 = fl.x - cam.x, fy2 = fl.y - cam.y - pr2 * fl.vy;
      ctx.save();
      ctx.globalAlpha = pr2 > 0.72 ? Math.max(0, (1 - pr2) / 0.28) : 1;
      if (fl.kind === "num") drawNum(ctx, fl.text, Math.round(fx2), Math.round(fy2), fl.size, fl.color, "center", true);
      else txt(ctx, fl.text, Math.round(fx2), Math.round(fy2), fl.color, fl.size >= 3 ? 18 : 12, "center", "#20140a");
      ctx.restore();
    }
  }

  function drawStatusRow(ctx, st) {
    var p = st.player, x = 10, y = 70;
    var ids = [120, 121, 122, 123, 124, 125, 126, 127, 128, 132];
    ctx.save();
    for (var i = 0; i < ids.length; i++) {
      var rec = p.statuses[ids[i]];
      if (!rec || st.t >= rec.until) continue;
      var ic = img(B.ui.statusIcons[String(ids[i])]);
      var secs = Math.max(0, Math.ceil((rec.until - st.t) / 1000));
      ctx.fillStyle = "rgba(8,14,28,0.72)"; ctx.fillRect(x - 2, y - 2, 34, 34);
      ctx.strokeStyle = "#ffcf6b"; ctx.lineWidth = 1; ctx.strokeRect(x - 2.5, y - 2.5, 34, 34);
      if (ready(ic)) {
        var s = Math.min(28, 28);
        var iw = ic.naturalWidth, ih = ic.naturalHeight;
        var sc = Math.min(s / iw, s / ih, 1.6);
        var dw = Math.round(iw * sc), dh = Math.round(ih * sc);
        ctx.drawImage(ic, Math.round(x + 15 - dw / 2), Math.round(y + 15 - dh / 2), dw, dh);
      } else txt(ctx, rec.kind, x + 15, y + 8, "#fff", 11, "center");
      drawNum(ctx, String(secs), x + 15, y + 33, 1, "#ffe08a", "center", true);
      x += 40;
      if (x > 420) break;
    }
    ctx.restore();
  }

  // 黑暗 (disease 121): the screen goes dark except for a small circle around the player.
  function drawBlindOverlay(ctx, st, cam) {
    var p = st.player;
    if (p.dead || st.scene !== "arena") return;
    var rec = p.statuses && p.statuses[121];
    if (!rec || st.t >= rec.until) return;
    var left = rec.until - st.t, total = (rec.time || 15) * 1000;
    var fade = clamp(Math.min((total - left) / 250, left / 500), 0, 1);
    var px = p.x - cam.x, py = p.y - 40 - cam.y;
    var rad = 30 + 230 * fade;
    var g = ctx.createRadialGradient(px, py, 26, px, py, rad);
    g.addColorStop(0, "rgba(3,5,11,0)");
    g.addColorStop(0.4, "rgba(3,5,11," + (0.30 * fade).toFixed(3) + ")");
    g.addColorStop(0.75, "rgba(3,5,11," + (0.82 * fade).toFixed(3) + ")");
    g.addColorStop(1, "rgba(3,5,11," + (0.93 * fade).toFixed(3) + ")");
    ctx.save();
    ctx.fillStyle = g; ctx.fillRect(0, 0, 800, 600);
    txt(ctx, "黑暗 · 视野受限 " + Math.ceil(left / 1000) + "s", clamp(px, 70, 730), clamp(py - 100, 64, 500), "#cfd4ff", 12, "center", "#000");
    ctx.restore();
  }

  function drawHud(ctx, st) {
    var p = st.player, v = st.phase;
    // ---- boss HP bar (top center)
    var bw = 320, bx = (800 - bw) / 2, by = 20, bh = 15;
    var frac = clamp(st.boss.hp / st.boss.maxHp, 0, 1);
    ctx.save();
    ctx.fillStyle = "rgba(6,10,20,0.78)"; ctx.fillRect(bx - 6, by - 22, bw + 50, bh + 30);
    ctx.strokeStyle = "#c9a24a"; ctx.lineWidth = 1; ctx.strokeRect(bx - 6.5, by - 22.5, bw + 51, bh + 31);
    txt(ctx, "班·雷昂 · 第 " + (st.phaseIndex + 1) + " 阶段（" + v.label + "）", 400, by - 19, "#ffe9a8", 12, "center", "#20140a");
    ctx.fillStyle = "#241014"; ctx.fillRect(bx, by, bw, bh);
    var grad = ctx.createLinearGradient(0, by, 0, by + bh);
    grad.addColorStop(0, "#ff7a5a"); grad.addColorStop(0.5, "#e8302a"); grad.addColorStop(1, "#9c1414");
    ctx.fillStyle = grad; ctx.fillRect(bx + 1, by + 1, Math.round((bw - 2) * frac), bh - 2);
    if (st.t < st.boss.shieldUntil) { ctx.fillStyle = "rgba(120,170,255,0.35)"; ctx.fillRect(bx + 1, by + 1, Math.round((bw - 2) * frac), bh - 2); }
    // segment ticks every 10%
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    for (var t = 1; t < 10; t++) ctx.fillRect(Math.round(bx + bw * t / 10), by + 1, 1, bh - 2);
    ctx.strokeStyle = "#000"; ctx.lineWidth = 1; ctx.strokeRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);
    var hpTxt = (frac * 100).toFixed(frac < 0.1 ? 1 : 0) + "%";
    txt(ctx, hpTxt, bx + bw + 8, by - 2, "#ffe08a", 12, "left", "#20140a");
    ctx.restore();

    // ---- phase / countdown panel (top-left)
    ctx.save();
    ctx.fillStyle = "rgba(6,10,20,0.78)"; ctx.fillRect(8, 8, 190, 56);
    ctx.strokeStyle = "#c9a24a"; ctx.lineWidth = 1; ctx.strokeRect(7.5, 7.5, 191, 57);
    txt(ctx, "阶段 " + (st.phaseIndex + 1) + "/" + st.variants.length + " · " + v.label, 16, 13, "#ffe9a8", 12, "left", "#20140a");
    var left = Math.max(0, st.phaseEndsAt - st.t);
    var urgent = left < 10000;
    txt(ctx, "剩余 " + fmtTime(left), 16, 30, urgent ? "#ff6a5a" : "#ffffff", 13, "left", "#20140a");
    var tf = clamp(1 - left / (st.phaseEndsAt - st.phaseStartAt), 0, 1);
    ctx.fillStyle = "#241014"; ctx.fillRect(100, 35, 90, 8);
    ctx.fillStyle = urgent ? "#e8302a" : "#f5b23c"; ctx.fillRect(101, 36, Math.round(88 * tf), 6);
    ctx.restore();

    if (st.scene === "jail") {
      ctx.save();
      ctx.fillStyle = "rgba(6,10,20,0.72)"; ctx.fillRect(220, 80, 360, 54);
      ctx.strokeStyle = "#7aa8ff"; ctx.strokeRect(219.5, 79.5, 361, 55);
      txt(ctx, "空中监狱", 400, 86, "#ffe9a8", 14, "center", "#20140a");
      txt(ctx, "正在坠落…… 穿过底部传送带后将返回接见室", 400, 108, "#d8e6ff", 12, "center", "#20140a");
      ctx.restore();
    }

    // ---- bottom status bar (original StatusBar.img pieces, 570x71 at y=529)
    var sy = 529;
    var b2 = img(B.ui.statusbar.backgrnd2), bar = img(B.ui.statusbar.bar), hpf = img(B.ui.statusbar.hpFlash), mpf = img(B.ui.statusbar.mpFlash);
    if (ready(b2)) ctx.drawImage(b2, 0, sy);
    // stage timer drawn on the EXP strip (white track at y 8..29)
    if (ready(bar)) {
      var tf2 = clamp(1 - left / (st.phaseEndsAt - st.phaseStartAt), 0, 1);
      if (tf2 > 0.005) ctx.drawImage(bar, 223, 15, Math.max(1, Math.round(117 * tf2)), 14, 6, sy + 11, Math.round(558 * tf2), 13);
      var hpF = clamp(p.hp / p.maxHp, 0, 1), mpF = clamp(p.mp / p.maxMp, 0, 1);
      // recessed tracks
      ctx.fillStyle = "#1c1c22"; ctx.fillRect(124, sy + 28, 105, 14); ctx.fillRect(124, sy + 46, 105, 14);
      if (hpF > 0.002) ctx.drawImage(bar, 2, 15, Math.max(1, Math.round(105 * hpF)), 14, 124, sy + 28, Math.round(105 * hpF), 14);
      if (mpF > 0.002) ctx.drawImage(bar, 110, 15, Math.max(1, Math.round(105 * mpF)), 14, 124, sy + 46, Math.round(105 * mpF), 14);
    }
    if (ready(hpf)) { ctx.save(); ctx.globalAlpha = (R.slotFlash.hp && st.t < R.slotFlash.hp) ? 0.85 : 0.4; ctx.drawImage(hpf, 122, sy + 26); ctx.restore(); }
    if (ready(mpf)) { ctx.save(); ctx.globalAlpha = 0.4; ctx.drawImage(mpf, 122, sy + 44); ctx.restore(); }
    drawNum(ctx, fmtNum(p.hp) + "/" + fmtNum(p.maxHp), 236, sy + 28, 1, "#ffffff", "left", true);
    drawNum(ctx, fmtNum(p.mp) + "/" + fmtNum(p.maxMp), 236, sy + 46, 1, "#ffffff", "left", true);
    txt(ctx, "阶段倒计时", 14, sy + 12, "#5a4a20", 11, "left", false);
    drawNum(ctx, fmtTime(left), 500, sy + 12, 1, urgent ? "#c81400" : "#3a2c08", "left", false);
    // level block + job name
    drawNum(ctx, "200", 50, sy + 51, 2, "#ffe9a8", "left", true);
    txt(ctx, S.job.name + "  HP " + Math.round(p.hp / p.maxHp * 100) + "%  MP " + Math.round(p.mp / p.maxMp * 100) + "%", 104, sy + 58, "#cfd8e6", 11, "left", "#0a1018");

    // ---- quick slots panel (x 570..800)
    var qx = 570, qy = sy, qw = 230, qh = 71;
    ctx.save();
    ctx.fillStyle = "#14171d"; ctx.fillRect(qx, qy, qw, qh);
    ctx.fillStyle = "#2a3a55"; ctx.fillRect(qx, qy, qw, 2); ctx.fillRect(qx, qy, 2, qh);
    ctx.strokeStyle = "#3b5a86"; ctx.lineWidth = 1; ctx.strokeRect(qx + 0.5, qy + 0.5, qw - 1, qh - 1);
    var slots = [];
    for (var si = 0; si < 4; si++) slots.push(S.sk[si] ? { type: "skill", idx: si, skill: S.sk[si], actId: "skill" + si } : null);
    if (S.job.mobility && S.job.mobility.kind !== "doublejump") slots.push({ type: "mobility", mob: S.job.mobility, actId: "move", icon: S.job.mobility.icon });
    if (S.job.invSkill) slots.push({ type: "inv", inv: S.job.invSkill, actId: "inv", icon: S.job.invSkill.icon });
    slots.push({ type: "item", item: B.items.superPotion, actId: "super" });
    slots.push({ type: "item", item: B.items.curePotion, actId: "cure" });
    slots.push({ type: "will", actId: "will" });
    while (slots.length < 10) slots.push(null);
    var cols = 5, cw = 44, ch = 31, gapX = 2, ox = 4, oy = 3;
    for (var i = 0; i < 10; i++) {
      var s = slots[i];
      var cx = qx + ox + (i % cols) * (cw + gapX), cy = qy + oy + Math.floor(i / cols) * (ch + 1);
      ctx.fillStyle = "#262c38"; ctx.fillRect(cx, cy, cw, ch);
      ctx.strokeStyle = "#4a5a78"; ctx.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
      if (!s) continue;
      var icon = s.skill ? s.skill.icon : s.item ? s.item.icon : s.type === "will" ? S.job.herowill.icon : s.icon;
      var im = img(icon);
      var cdLeft = 0, dim = false;
      if (s.type === "skill") {
        var cd = p.cooldowns[s.skill.id] || 0;
        cdLeft = Math.max(0, cd - st.t);
        dim = p.mp < s.skill.mpCon;
      } else if (s.type === "will") {
        cdLeft = Math.max(0, p.willReadyAt - st.t);
        dim = p.mp < S.job.herowill.mpCon;
      } else if (s.type === "inv") {
        cdLeft = Math.max(0, p.invReadyAt - st.t);
        dim = p.mp < (s.inv.mpCon || 0);
      } else if (s.type === "mobility") {
        cdLeft = Math.max(0, p.mobReadyAt - st.t);
        dim = p.mp < (s.mob.mpCon || 0);
      }
      ctx.save();
      if (dim) ctx.globalAlpha = 0.4;
      if (ready(im)) ctx.drawImage(im, cx + 11, cy + 2, 22, 22);
      else txt(ctx, s.skill ? String(s.skill.name).slice(0, 1) : s.type === "inv" ? "无" : "移", cx + cw / 2, cy + 7, "#ffffff", 12, "center", "#000");
      ctx.restore();
      if (cdLeft > 0) {
        ctx.fillStyle = "rgba(0,0,0,0.62)"; ctx.fillRect(cx, cy, cw, ch);
        var secTxt = cdLeft >= 10000 ? Math.ceil(cdLeft / 1000) + "s" : (cdLeft / 1000).toFixed(1);
        txt(ctx, secTxt, cx + cw / 2, cy + 9, "#ffe08a", 11, "center", "#000");
      }
      if (R.slotFlash[s.actId] && st.t < R.slotFlash[s.actId]) { ctx.strokeStyle = "#ffe08a"; ctx.lineWidth = 2; ctx.strokeRect(cx + 1, cy + 1, cw - 2, ch - 2); }
      var kb = S.bind[s.actId];
      if (kb) {
        ctx.fillStyle = "rgba(8,12,20,0.82)"; ctx.fillRect(cx, cy + ch - 11, 8 * Math.min(4, kb.length) + 4, 11);
        txt(ctx, kb, cx + 2, cy + ch - 11, "#ffffff", 10, "left", false);
      }
    }
    ctx.restore();

    // ---- status icons
    drawStatusRow(ctx, st);

    // ---- boss special banner (top center under boss bar)
    if (R.banner && st.t < R.banner.until) {
      var bnr = R.banner;
      var age = st.t - bnr.born;
      var fade = Math.min(1, age / 150) * Math.min(1, (bnr.until - st.t) / 250);
      ctx.save(); ctx.globalAlpha = clamp(fade, 0, 1);
      if (bnr.style === "special") {
        ctx.fillStyle = "rgba(40,8,8,0.82)"; ctx.fillRect(240, 62, 320, 40);
        ctx.strokeStyle = "#ff9a5a"; ctx.lineWidth = 1; ctx.strokeRect(239.5, 61.5, 321, 41);
        txt(ctx, "班·雷昂：" + bnr.title, 400, 66, "#ffd27a", 14, "center", "#20140a");
        txt(ctx, bnr.sub || "", 400, 85, "#ffeede", 11, "center", "#20140a");
      }
      ctx.restore();
    }
    // ---- toast
    if (R.toast && st.t < R.toast.until) {
      ctx.save();
      ctx.globalAlpha = clamp(Math.min(1, (R.toast.until - st.t) / 200), 0, 1);
      var tw = ctx.measureText ? 24 + R.toast.text.length * 13 : 240;
      ctx.fillStyle = "rgba(6,10,20,0.78)"; ctx.fillRect(400 - tw / 2, 470, tw, 22);
      ctx.strokeStyle = "#c9a24a"; ctx.lineWidth = 1; ctx.strokeRect(400 - tw / 2 + 0.5, 470.5, tw - 1, 21);
      txt(ctx, R.toast.text, 400, 475, "#ffe9a8", 12, "center", "#20140a");
      ctx.restore();
    }
  }

  function drawOverlays(ctx, st) {
    // transition overlay
    if (st.mode === "transition" && st.transition) {
      var tr = st.transition;
      var age = st.t - tr.startAt;
      var a = clamp(age / 400, 0, 1);
      ctx.save();
      ctx.fillStyle = "rgba(4,6,14," + (0.0 + a * 0.72) + ")";
      ctx.fillRect(0, 0, 800, 600);
      if (a > 0.35) {
        var last = st.stats.phases[st.stats.phases.length - 1];
        var why = last && last.reason === "kill" ? "击败班·雷昂！" : "坚守到时间结束！";
        txt(ctx, "第 " + (tr.nextIndex) + " 阶段完成", 400, 232, "#ffe9a8", 26, "center", "#20140a");
        txt(ctx, why, 400, 270, "#ffffff", 14, "center", "#20140a");
        if (age > 700) {
          var nv = st.variants[tr.nextIndex];
          txt(ctx, "下一阶段：第 " + (tr.nextIndex + 1) + " 阶段 · " + nv.label + " 班·雷昂 登场！", 400, 312, "#ffb36a", 18, "center", "#20140a");
        }
      }
      ctx.restore();
    }
    // phase intro banner (non transition)
    if (R.banner && R.banner.style !== "special" && st.t < R.banner.until && st.mode === "fight") {
      var bnr = R.banner, age2 = st.t - bnr.born;
      var fa = Math.min(1, age2 / 150) * Math.min(1, (bnr.until - st.t) / 300);
      ctx.save(); ctx.globalAlpha = clamp(fa, 0, 1);
      ctx.fillStyle = "rgba(6,10,20,0.7)"; ctx.fillRect(0, 200, 800, 78);
      ctx.fillStyle = "#c9a24a"; ctx.fillRect(0, 200, 800, 1); ctx.fillRect(0, 277, 800, 1);
      txt(ctx, bnr.title, 400, 212, bnr.style === "banish" ? "#ff8a70" : "#ffe9a8", 24, "center", "#20140a");
      if (bnr.sub) txt(ctx, bnr.sub, 400, 248, "#d8e6ff", 13, "center", "#20140a");
      ctx.restore();
    }
    // screen flash
    if (R.flash > 0.01) {
      ctx.save(); ctx.fillStyle = "rgba(255,255,255," + (R.flash * 0.75) + ")"; ctx.fillRect(0, 0, 800, 600); ctx.restore();
    }
  }

  function render() {
    var st = S.st, cv = $("stage"), ctx = cv.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    var cam = R.cam;
    var tc = st.camera();
    if (R.lastScene !== tc.scene) { R.lastScene = tc.scene; cam.x = tc.x; cam.y = tc.y; }
    cam.x += (tc.x - cam.x) * 0.22; cam.y += (tc.y - cam.y) * 0.3;
    var sceneDef = tc.scene === "jail" ? B.jail : B.arena;
    var sceneImg = img(sceneDef.scene);
    // decay overlays (time-based, in engine ms)
    R.flash = Math.max(0, R.flash - 0.06);
    R.shake = Math.max(0, R.shake - 0.5);

    ctx.save();
    if (R.shake > 0.3) ctx.translate(Math.round((Math.random() - 0.5) * R.shake), Math.round((Math.random() - 0.5) * R.shake));
    // base fill
    ctx.fillStyle = "#0a0d16"; ctx.fillRect(-10, -10, 820, 620);
    drawBg(ctx, sceneDef, cam, 0);
    if (ready(sceneImg)) {
      var sx = sceneDef.world.left - cam.x, sy = sceneDef.world.top - cam.y;
      ctx.drawImage(sceneImg, Math.round(sx), Math.round(sy));
    }
    var floorY = sceneDef.floor.y;
    // entities
    var ents = [];
    if (tc.scene === "arena") {
      for (var i = 0; i < st.minions.length; i++) { var m = st.minions[i]; if (m.alive) (function (mm) { ents.push({ y: mm.y, draw: function () { drawMinion(ctx, st, mm, cam); } }); })(m); }
      ents.push({ y: st.boss.y, draw: function () { drawBoss(ctx, st, cam); } });
    }
    ents.push({ y: st.player.y, draw: function () { drawPlayer(ctx, st, cam); } });
    ents.sort(function (a, b) { return a.y - b.y; });
    for (var e = 0; e < ents.length; e++) ents[e].draw();
    drawEffects(ctx, st, cam, floorY);
    drawBg(ctx, sceneDef, cam, 1);
    drawBlindOverlay(ctx, st, cam);
    drawHud(ctx, st);
    ctx.restore();
    drawOverlays(ctx, st);
  }

  // ------------------------------------------------------------------ result
  function showResult(st) {
    var win = st.result === "win";
    var s = st.stats;
    var h = '<div class="result-banner ' + (win ? "win" : "lose") + '">' + (win ? "挑战成功 · 通关！" : "挑战失败") + "</div>";
    h += '<table class="result-table">';
    h += "<tr><td>职业</td><td>" + esc(S.job.name) + "（" + esc(S.job.group) + "）</td></tr>";
    h += "<tr><td>开局配置</td><td>初始阶段 第 " + (st.cfg.startPhase + 1) + " 阶段 · 每阶段 " + st.cfg.phaseMinutes + " 分钟 · " + (st.cfg.disableMinions ? "小怪已禁用" : "小怪受击 " + st.cfg.minionHits + " 次") + " · " + (ui.showHints ? "显示技能提示" : "隐藏技能提示") + "</td></tr>";
    h += "<tr><td>用时</td><td>" + fmtTime(st.t) + "</td></tr>";
    h += "<tr><td>到达阶段</td><td>第 " + (st.phaseIndex + 1) + " 阶段（" + st.phase.label + "）</td></tr>";
    h += "<tr><td>对班·雷昂造成伤害</td><td>" + fmtNum(s.dealt) + "</td></tr>";
    h += "<tr><td>承受伤害</td><td>" + fmtNum(s.taken) + "</td></tr>";
    h += "<tr><td>最高单次伤害</td><td>" + fmtNum(s.peakHit) + "</td></tr>";
    h += "<tr><td>技能施放 / 命中段数</td><td>" + s.casts + " / " + s.hits + "（暴击 " + s.crits + "）</td></tr>";
    h += "<tr><td>超级药水 / 万能疗伤药 / 勇士的意志</td><td>" + s.superPotions + " / " + s.curePotions + " / " + s.wills + "</td></tr>";
    h += "<tr><td>稳如泰山触发 / 闪避 / 魔法盾吸收</td><td>" + (s.stanceProcs || 0) + " / " + (s.dodges || 0) + " / " + fmtNum(s.absorbed || 0) + "</td></tr>";
    h += "<tr><td>无敌技能 / 位移使用</td><td>" + (s.invUses || 0) + " / " + (s.moveUses || 0) + "</td></tr>";
    h += "<tr><td>击破小怪</td><td>" + s.minionKills + "</td></tr>";
    h += "</table>";
    if (s.phases.length) {
      h += '<table class="result-table"><tr class="head"><td>阶段</td><td>通过方式</td><td>用时</td><td>阶段 Boss 剩余 HP</td></tr>';
      s.phases.forEach(function (p) {
        var v = VARIANTS[p.index];
        h += "<tr><td>第 " + (p.index + 1) + " 阶段 · " + esc(p.label) + "</td><td>" + (p.reason === "kill" ? "击败" : "时间到") + "</td><td>" + fmtTime(p.ms) + "</td><td>" + Math.round(p.bossHpLeft / v.maxHP * 100) + "%</td></tr>";
      });
      h += "</table>";
    }
    $("resultBody").innerHTML = h;
    $("resultMask").hidden = false;
  }

  function quitBattle() {
    if (!S) return;
    leaveBattle();
  }

  // ------------------------------------------------------------------ boot
  function boot() {
    renderPrepAll();
    bindPrep();
    bindKeyConfig();
    drawCharPreview();
    $("btnQuit").addEventListener("click", quitBattle);
    $("btnRetry").addEventListener("click", function () { $("resultMask").hidden = true; if (S) { cancelAnimationFrame(S.raf); } S = null; $("view-prep").hidden = true; $("view-battle").hidden = false; startBattle(); });
    $("btnBack").addEventListener("click", leaveBattle);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", function () { if (S) { S.held.moveLeft = S.held.moveRight = S.held.down = false; S.st.input.heldSkills.length = 0; S.st.queue.length = 0; S.st.buffered = null; } });
    window.__WINGS_DEBUG = { get S() { return S; }, kc: kc, ui: ui, R: R, onKeyDown: onKeyDown, preload: schedulePreload, LDSTAT: LDSTAT, IMG: IMG };
    schedulePreload(150);
    registerServiceWorker();
  }
  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
    try { navigator.serviceWorker.register("sw.js").catch(function () { /* offline cache is optional */ }); } catch (e) { /* ignore */ }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
