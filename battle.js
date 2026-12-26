/* Action-mode battle engine (side-scrolling, 10 ms fixed step).
 * Runs in the browser (window.BattleEngine) and in Node (module.exports).
 * World units are pixels / milliseconds; y grows downward and entities use
 * "feet" coordinates (x, y = floor contact point). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BattleEngine = factory();
}(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var C = {
    STEP: 10,
    GRAVITY: 1500,
    PLAYER_SPEED: 190,
    GROUND_ACCEL: 3000,
    AIR_ACCEL: 540,
    AIR_DRAG: 180,
    FLASH_JUMP_SPEED: 480,
    INPUT_BUFFER_MS: 110,
    JUMP_V: -680, // apex ~154 px, clears the 113 px laser-eye hit box for ~470 ms
    PRONE_SPEED: 0,
    PLAYER_HALF_W: 16,
    PLAYER_H: 68,
    PLAYER_DEF_K: 4500,
    PDD_K: 15000,
    ARCH_REACH: { warrior: 190, mage: 420, bow: 540, thief: 180, pirate: 200 },
    BOSS_HALF_W: 95,
    BOSS_SPEED: 105,
    BOSS_TRIGGER_REACH: 450,
    BOSS_PAUSE_MIN: 350,
    BOSS_PAUSE_MAX: 750,
    LASER_DARK_TIME: 15,
    LASER_CHARM_TIME: 5,
    SENTENCE_STUN_PROP: 100,
    SENTENCE_STUN_TIME: 5,
    MOB_DMG_SCALE: 7,
    MINION_SCALE: 2.2,
    MINION_HALF_W: 28,
    MINION_H: 70,
    MAX_MINIONS: 24,
    DARK_MISS: 0.30,
    SHIELD_REDUCTION: 0.70,
    SWORD_ZONE_W: 160,
    SWORD_SPACING: 320,
    SWORD_WARN: 420,
    // judgment ("光柱审判") assumes 18 players scattered over the arena: one pillar lands on the
    // player's position at cast time, the other 17 are rolled at random along the floor.
    // Timing from the WZ frames: the boss's hands glow yellow for ~0.7s, then every target is
    // marked at once with a light-pillar effect, and all pillars land together ~2.2s later.
    JUDGMENT_PLAYERS: 18,
    JUDGMENT_MIN_GAP: 140,
    JUDGMENT_EDGE_PAD: 40,
    JUDGMENT_HAND_GLOW: 700,
    JUDGMENT_MARK_DELAY: 2200,
    SWORDRAIN_HIT_FRAC: 0.35,
    BANISH_RETURN_INVULN: 1500,
    TRANSITION_MS: 1700,
    BOSS_HP_RECOVER_EVERY: 3000,
    MINION_STOP_DIST: 60,
    MINION_TOUCH_CD: 1200,
    BOSS_TOUCH_CD: 1000,
    CLEANSE_IMMUNITY_MS: 2500,
    SPECIAL_FIRST_DELAY: 12000,
    SUMMON_FIRST_DELAY: 30000,
    SUMMON_INTERVAL_MULT: 2,
    HIT_INVULN_MS: 1000,
    KB_DECAY: 0.78,
    KB_MS: 320,
    KB_DEFAULT_BOSS: 96,
    KB_DEFAULT_MINION: 44,
    DOUBLE_JUMP_V: -500,
    WEAK_DMG_REDUCTION: 30
  };
  var DT = C.STEP / 1000;
  // KB_DECAY is authored per 50 ms tick; rescale it to the current step length.
  var KB_DECAY_STEP = Math.pow(C.KB_DECAY, C.STEP / 50);

  var DISEASE = {
    SEAL: 120, DARK: 121, WEAK: 122, STUN: 123, CURSE: 124,
    POISON: 125, SLOW: 126, FREEZE: 127, SEDUCE: 128, BANISH: 129, REVERSE: 132
  };

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function sign(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
  function randRange(rng, lo, hi) { return lo + rng() * (hi - lo); }
  // n points inside [lo, hi], every gap at least `gap`; the leftover slack is split randomly.
  function randomSpaced(lo, hi, n, gap, rng) {
    var out = [];
    if (n <= 0 || hi < lo) return out;
    var slack = Math.max(0, (hi - lo) - (n - 1) * gap);
    var cuts = [];
    for (var i = 0; i < n; i++) cuts.push(rng() * slack);
    cuts.sort(function (a, b) { return a - b; });
    var x = lo + cuts[0];
    out.push(x);
    for (var j = 1; j < n; j++) { x += gap + (cuts[j] - cuts[j - 1]); out.push(x); }
    return out;
  }
  function rectsIntersect(a, b) { return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1; }
  function rangeBox(x, y, facing, lt, rb) {
    // WZ mob attack ranges are authored with the mob facing LEFT (negative x = in front).
    // Mirror x when the mob faces right.
    if (facing > 0) return { x1: x - rb[0], x2: x - lt[0], y1: y + lt[1], y2: y + rb[1] };
    return { x1: x + lt[0], x2: x + rb[0], y1: y + lt[1], y2: y + rb[1] };
  }
  function inBox(box, rect) { return rect.x1 < box.x2 && rect.x2 > box.x1 && rect.y1 < box.y2 && rect.y2 > box.y1; }

  function elemMult(skillElem, variant) {
    if (!skillElem) return 1;
    var lvl = variant.elem ? variant.elem[skillElem] : undefined;
    return lvl === 1 ? 1.5 : lvl === 2 ? 0.5 : lvl === 3 ? 0 : 1;
  }

  // ------------------------------------------------------------------ setup
  function createBattle(data, opts) {
    opts = opts || {};
    var B = data.battle;
    var job = null, i;
    for (i = 0; i < data.jobs.length; i++) if (data.jobs[i].key === opts.jobKey) job = data.jobs[i];
    if (!job) throw new Error("unknown job " + opts.jobKey);
    var variants = data.boss.variants.slice().sort(function (a, b) { return a.phaseIndex - b.phaseIndex; });
    var cfg = {
      startPhase: clamp(opts.startPhase != null ? opts.startPhase : B.defaults.startPhase, 0, variants.length - 1),
      phaseMinutes: Math.max(0.2, opts.phaseMinutes != null ? opts.phaseMinutes : B.defaults.phaseMinutes),
      minionHits: Math.max(1, Math.round(opts.minionHits != null ? opts.minionHits : B.defaults.minionHits)),
      disableMinions: !!opts.disableMinions,
      // optional asset-readiness gates (the browser streams Boss move sprites in after the fight opens;
      // a move is only picked once its frames are loaded, so nothing invisible is ever played)
      readyAttack: typeof opts.readyAttack === "function" ? opts.readyAttack : null,
      readySpecial: typeof opts.readySpecial === "function" ? opts.readySpecial : null
    };
    var seed = opts.seed != null ? opts.seed : (Date.now() & 0x7fffffff);
    var skills = job.skills.filter(function (s) { return s.role === "main"; })
      .concat(job.skills.filter(function (s) { return s.role !== "main"; }));
    var js = job.stats;
    function skillElemMult(skill) {
      var em = elemMult(skill.elem, st.phase);
      // mage skills are never blocked by element immunity; they still take the normal multiplier
      if (em <= 0 && job.isMage) return 1;
      return em;
    }

    var st = {
      data: data, job: job, skills: skills, cfg: cfg, B: B, variants: variants,
      rng: mulberry32(seed), seed: seed,
      t: 0, over: false, result: null, resultAt: 0,
      scene: "arena",
      mode: "fight", // fight | transition
      transition: null,
      phaseIndex: cfg.startPhase, phase: variants[cfg.startPhase],
      phaseStartAt: 0, phaseEndsAt: cfg.phaseMinutes * 60000,
      events: [],
      input: { move: 0, down: false, heldSkills: [] },
      buffered: null,
      queue: [],
      minions: [], hazards: [], zones: [], uid: 1,
      stats: {
        dealt: 0, taken: 0, hits: 0, crits: 0, casts: 0, peakHit: 0,
        superPotions: 0, curePotions: 0, wills: 0, minionKills: 0, deaths: 0,
        dodges: 0, stanceProcs: 0, invUses: 0, absorbed: 0, moveUses: 0,
        bySkill: {}, phases: []
      },
      boss: null, player: null
    };
    skills.forEach(function (s) { st.stats.bySkill[s.id] = { name: s.name, damage: 0, casts: 0, hits: 0 }; });

    // ---------------- player
    var floor = B.arena.floor;
    st.player = {
      x: B.arena.spawn.playerX, y: floor.y, vx: 0, vy: 0, facing: 1, onGround: true,
      prone: false, state: "idle", lockUntil: 0, attack: null, item: null,
      hp: js.hp, maxHp: js.hp, mp: js.mp, maxMp: js.mp, def: js.def, isMage: job.isMage,
      anim: "stand1", animStart: 0, animDur: 0,
      invulnUntil: 0, invulnKind: "", hitFlashAt: -1e9, statuses: {}, statusImmunity: {}, cooldowns: {},
      willReadyAt: 0, wantJump: false, jail: null, dead: false,
      lastGroundedAt: 0,
      // action-mode additions: knockback / passives / mobility / invincibility skill
      stance: 0, dodge: 0, magicGuard: 0,
      atkSpd: (job.attackSpeed && job.attackSpeed.mult) || 1,
      invSkill: job.invSkill || null, mobility: job.mobility || null,
      invReadyAt: 0, mobReadyAt: 0, knock: null, moveAct: null, doubleJumpUsed: false
    };
    (job.passives || []).forEach(function (ps) {
      var pl = st.player;
      if (ps.kind === "stance") pl.stance = ps.prop || 0;
      else if (ps.kind === "dodge") pl.dodge = ps.prop || 0;
      else if (ps.kind === "magicGuard") pl.magicGuard = ps.x || 0;
    });

    function makeBoss(variant) {
      return {
        variant: variant, x: B.arena.spawn.bossX, y: floor.y, facing: -1,
        hp: variant.maxHP, maxHp: variant.maxHP,
        state: "idle", anim: "stand", animStart: st.t, animDur: 0,
        nextThinkAt: st.t, moveDir: 0, moveUntil: 0,
        action: null, jump: null,
        specials: variant.specials.map(function (sp) {
          var first = sp.kind === "summon" ? Math.max(C.SPECIAL_FIRST_DELAY, C.SUMMON_FIRST_DELAY) : C.SPECIAL_FIRST_DELAY;
          return { def: sp, readyAt: st.t + first };
        }),
        shieldUntil: 0, touchReadyAt: 0, hitFlashAt: -1e9,
        hpRecoverAt: st.t + C.BOSS_HP_RECOVER_EVERY,
        deadAt: 0, visible: true
      };
    }
    st.boss = makeBoss(st.phase);
    if (opts.startPhase > 0) {
      // starting mid-way: unlock specials whose thresholds already allow them immediately
    }

    function emit(type, payload) {
      var e = payload || {};
      e.type = type; e.t = st.t;
      st.events.push(e);
    }
    st.drain = function () { var e = st.events; st.events = []; return e; };
    st.press = function (cmd) {
      if (st.over || st.mode !== "fight" || st.scene !== "arena") return;
      if (cmd === "jump" || cmd === "move" || cmd.indexOf("skill:") === 0) st.buffered = null;
      // Treat a jump and a jump attack in the same 10 ms tick as a chord.
      var last = st.queue[st.queue.length - 1];
      if (cmd === "jump" && st.player.onGround && last && last.indexOf("skill:") === 0 &&
          allowsAirCast(skills[+last.slice(6)])) {
        st.queue.splice(st.queue.length - 1, 0, cmd);
      } else st.queue.push(cmd);
    };

    // ------------------------------------------------------------------ helpers
    function playerRect() {
      var p = st.player;
      var h = p.prone ? 36 : C.PLAYER_H;
      return { x1: p.x - C.PLAYER_HALF_W, x2: p.x + C.PLAYER_HALF_W, y1: p.y - h, y2: p.y };
    }
    function bossRect() {
      var b = st.boss;
      return { x1: b.x - C.BOSS_HALF_W, x2: b.x + C.BOSS_HALF_W, y1: b.y - 280, y2: b.y };
    }
    function minionRect(m) {
      return { x1: m.x - C.MINION_HALF_W, x2: m.x + C.MINION_HALF_W, y1: m.y - C.MINION_H, y2: m.y };
    }
    function targetable() {
      var p = st.player;
      return !p.dead && st.scene === "arena" && !p.jail && st.mode === "fight";
    }
    function statusActiveId(p, id) { var s = p.statuses[id]; return !!s && st.t < s.until; }
    function slowFactor(p) {
      var s = p.statuses[DISEASE.SLOW];
      if (!s || st.t >= s.until) return 1;
      return clamp((s.x != null ? s.x : 80) / 100, 0.3, 1);
    }
    function bossShielded() { return st.t < st.boss.shieldUntil; }

    function playerDefMult(p) { return 1 - p.def / (p.def + C.PLAYER_DEF_K); }

    function applyStatus(p, dis, forceTime) {
      if (!dis) return;
      var id = dis.id;
      if (p.statusImmunity && st.t < (p.statusImmunity[id] || 0)) { emit("statusImmune", { id: id }); return; }
      var time = (forceTime != null ? forceTime : (dis.time != null ? dis.time : 3));
      var until = st.t + time * 1000;
      var cur = p.statuses[id];
      var rec = { id: id, kind: dis.kind, until: until, time: time, x: dis.x, prop: dis.prop, level: dis.level };
      if (id === DISEASE.POISON) {
        var dmgPerTick = dis.x != null ? dis.x : 1000;
        // re-applying poison refreshes duration and keeps ticking every second
        rec.nextAt = cur && st.t < cur.until ? cur.nextAt : st.t + 1000;
        rec.dmg = dmgPerTick;
      }
      if (id === DISEASE.FREEZE) {
        var sp = findSpecial("freeze");
        rec.fx = sp && sp.fx && sp.fx.length ? sp.fx : null;
      }
      p.statuses[id] = rec;
      if (id === DISEASE.STUN || id === DISEASE.FREEZE || id === DISEASE.SEDUCE) {
        st.buffered = null;
        p.attack = null; p.item = null; p.knock = null; p.moveAct = null;
        p.lockUntil = Math.min(p.lockUntil, st.t);
        if (p.state === "attack" || p.state === "hurt") p.state = "idle";
      }
      // 魅惑: forced prone, cannot move/act or drink potions; 勇士的意志可解除
      if (id === DISEASE.SEDUCE) { p.prone = true; p.anim = "prone"; p.animStart = st.t; p.animDur = 0; }
      emit("status", { id: id, kind: dis.kind, time: time, until: until });
    }
    function clearStatuses(p, why) {
      var had = [];
      for (var k in p.statuses) if (p.statuses[k] && st.t < p.statuses[k].until) had.push(+k);
      p.statuses = {};
      if (had.length) {
        if (why === "cure" || why === "will") {
          p.statusImmunity = p.statusImmunity || {};
          for (var i = 0; i < had.length; i++) p.statusImmunity[had[i]] = st.t + C.CLEANSE_IMMUNITY_MS;
        }
        emit("statusClear", { ids: had, why: why || "cure" });
      }
      return had;
    }
    function findSpecial(kind) {
      var sps = st.phase.specials;
      for (var i = 0; i < sps.length; i++) if (sps[i].kind === kind) return sps[i];
      return null;
    }

    // ------------------------------------------------------------------ damage
    function calcPlayerLine(skill, isLastHit, mult) {
      var p = st.player;
      var power = ((js.mainStat * 4 + js.subStat) / 100) * js.atk;
      var raw = power * (skill.dmgPct / 100) * job.demoScale * (mult || 1);
      var elem = skillElemMult(skill);
      var bossDef = job.isMage ? st.phase.mdd : st.phase.pdd;
      var defMult = 1 - bossDef / (bossDef + C.PDD_K);
      var dmgMult = js.dmgMult;
      var crit = 1;
      if (skill && skill.critProp != null && (!skill.critLast || isLastHit)) {
        // WZ criticalDamage/prop (暗杀): last hit crits at critMult with critProp% chance
        crit = st.rng() < skill.critProp / 100 ? skill.critMult : 1;
      } else {
        crit = st.rng() < js.crit ? js.critMult : 1;
      }
      var variance = randRange(st.rng, 0.9, 1.1);
      var dmg = raw * elem * defMult * dmgMult * crit * variance;
      var weak = p.statuses[DISEASE.WEAK];
      if (weak && st.t < weak.until) dmg *= (1 - clamp((weak.x != null ? weak.x : C.WEAK_DMG_REDUCTION) / 100, 0, 0.9));
      if (bossShielded()) dmg *= (1 - C.SHIELD_REDUCTION);
      return { dmg: Math.max(1, Math.round(dmg)), crit: crit > 1 };
    }

    function playerAttackBox(skill) {
      var p = st.player;
      var reach = C.ARCH_REACH[job.arch] || 180;
      if (skill && skill.dashBox) {
        // 落叶斩: hits everything along the dash path (plus a little beyond the landing spot)
        var pad = 8 + Math.round(reach * 0.45);
        return {
          x1: Math.min(skill.dashBox.x0, skill.dashBox.x1) - pad,
          x2: Math.max(skill.dashBox.x0, skill.dashBox.x1) + pad,
          y1: p.y - 120, y2: p.y + 10
        };
      }
      return {
        x1: p.facing > 0 ? p.x - 8 : p.x - reach,
        x2: p.facing > 0 ? p.x + reach : p.x + 8,
        y1: p.y - 120, y2: p.y + 10
      };
    }

    function resolvePlayerAttack(skill, nHits, markIdx, isLastMark, hitBase) {
      var p = st.player;
      nHits = nHits || skill.hits;
      hitBase = hitBase || 0;
      var box = playerAttackBox(skill);
      var dark = statusActiveId(p, DISEASE.DARK);
      var mark = { spd: p.attack.spd, skillId: skill.id, markIdx: markIdx || 0, facing: p.facing, hitBoss: false, minionUids: [], x: p.x + p.facing * 70, y: p.y - 50 };
      if (dark && st.rng() < C.DARK_MISS) {
        emit("miss", { x: p.x, y: p.y - 80 });
        return;
      }
      var b = st.boss;
      var hitBoss = false;
      if (st.mode === "fight" && b.visible && b.hp > 0 && rectsIntersect(box, bossRect())) hitBoss = true;
      var hitMinions = [];
      for (var i = 0; i < st.minions.length; i++) {
        var m = st.minions[i];
        if (!m.alive || m.state === "dying") continue;
        if (rectsIntersect(box, minionRect(m))) hitMinions.push(m);
      }
      if (!hitBoss && !hitMinions.length) return;
      mark.hitBoss = hitBoss;
      for (var mi = 0; mi < hitMinions.length; mi++) mark.minionUids.push(hitMinions[mi].uid);
      if (hitBoss) { mark.x = b.x - p.facing * 50; mark.y = b.y - 140; }
      else { mark.x = hitMinions[0].x; mark.y = hitMinions[0].y - 40; }
      emit("skillMark", mark);

      if (hitBoss) {
        var total = 0, lines = [], crits = 0;
        for (var h = 0; h < nHits; h++) {
          // hitMults (光速拳: last two hits x2 / x4, BeiDou client)
          var hm = (skill.hitMults && skill.hitMults[hitBase + h]) || 1;
          var r = calcPlayerLine(skill, !!isLastMark && h === nHits - 1, hm);
          lines.push(r.dmg); total += r.dmg; if (r.crit) crits++;
        }
        b.hp = Math.max(0, b.hp - total);
        b.hitFlashAt = st.t;
        st.stats.dealt += total; st.stats.hits += nHits; st.stats.crits += crits;
        if (total > st.stats.peakHit) st.stats.peakHit = total;
        st.stats.bySkill[skill.id].damage += total;
        st.stats.bySkill[skill.id].hits += nHits;
        emit("bossHit", { total: total, lines: lines, crit: crits > 0, hp: b.hp, maxHp: b.maxHp, x: p.x + p.facing * 60, y: b.y - 180, elem: skillElemMult(skill), skillId: skill.id, markIdx: markIdx || 0 });
        if (b.hp <= 0) phaseCleared("kill");
      }
      for (var j = 0; j < hitMinions.length; j++) {
        var m2 = hitMinions[j];
        m2.hitsLeft -= nHits;
        m2.hitFlashAt = st.t;
        emit("minionHit", { uid: m2.uid, x: m2.x, y: m2.y - C.MINION_H, hits: nHits, hitsLeft: Math.max(0, m2.hitsLeft), total: cfg.minionHits });
        if (m2.hitsLeft <= 0) killMinion(m2);
      }
    }

    function killMinion(m) {
      if (m.state === "dying") return;
      m.state = "dying"; m.dieAt = st.t; m.anim = m.def.anims.die1 ? "die1" : "hit1";
      m.animStart = st.t; m.animDur = animDuration(m.def.anims[m.anim], 900);
      st.stats.minionKills++;
      emit("minionDie", { uid: m.uid, x: m.x, y: m.y, mobId: m.mobId });
    }

    function animDuration(frames, fallback) {
      if (!frames || !frames.length) return fallback || 500;
      var total = 0, any = false;
      for (var i = 0; i < frames.length; i++) { if (frames[i].delay) { total += frames[i].delay; any = true; } }
      return any ? Math.max(120, total) : (fallback || 500);
    }

    function applyKnockback(p, dir, dist) {
      // knockback is a short decaying slide; it interrupts casts and locks input for KB_MS
      var v0 = dist * (1 - KB_DECAY_STEP) / DT;
      p.knock = { vx: dir * v0, until: st.t + C.KB_MS };
      p.attack = null; p.item = null; p.moveAct = null;
      p.state = "hurt"; p.prone = false;
      p.lockUntil = st.t + C.KB_MS + 40;
      st.buffered = null;
      p.anim = "jump"; p.animStart = st.t;
    }

    function damagePlayer(raw, o) {
      o = o || {};
      var p = st.player;
      if (p.dead || st.over) return 0;
      if (st.scene !== "arena" || p.jail) return 0;
      if (st.t < p.invulnUntil) return 0;
      // 假动作: complete dodge (no damage, no status, no knockback)
      if (p.dodge > 0 && st.rng() < p.dodge) {
        st.stats.dodges++;
        p.invulnUntil = Math.max(p.invulnUntil, st.t + 250); p.invulnKind = "dodge";
        emit("dodge", { x: p.x, y: p.y - 70, name: o.name || "", src: o.src || "boss" });
        return 0;
      }
      var total = 0, absorbed = 0, deadly = false, setToOne = !!o.setToOne;
      if (setToOne) {
        // 冲击波: HP and MP are both set to 1; knockback and stun are still resolved below
        total = Math.max(0, p.hp - 1);
        p.hp = 1; p.mp = 1;
        p.hitFlashAt = st.t;
        st.stats.taken += total;
        p.invulnUntil = Math.max(p.invulnUntil, st.t + C.HIT_INVULN_MS); p.invulnKind = "hit";
      } else {
        var defMult = playerDefMult(p);
        var hits = o.hits || 1;
        for (var h = 0; h < hits; h++) total += Math.max(1, Math.round(raw * defMult * randRange(st.rng, 0.9, 1.1)));
        // 魔法盾: x% of the damage is paid from MP instead of HP
        if (p.magicGuard > 0 && p.mp > 0 && total > 0) {
          absorbed = Math.min(p.mp, Math.round(total * p.magicGuard / 100));
          p.mp -= absorbed; total -= absorbed;
          st.stats.absorbed += absorbed;
        }
        if (o.deadly && p.hp - total <= 0) { total = Math.max(0, p.hp - 1); deadly = true; }
        p.hp = Math.max(0, p.hp - total);
        p.hitFlashAt = st.t;
        st.stats.taken += total;
        // 受击无敌
        p.invulnUntil = Math.max(p.invulnUntil, st.t + C.HIT_INVULN_MS); p.invulnKind = "hit";
      }
      // knockback vs 稳如泰山
      var dist = o.noKnock ? 0 : (o.knock != null ? o.knock : (o.src === "minion" ? C.KB_DEFAULT_MINION : C.KB_DEFAULT_BOSS));
      var kdir = 0, resisted = false, knocked = false;
      if (dist > 0) {
        kdir = sign(p.x - (o.fromX != null ? o.fromX : st.boss.x)) || -p.facing;
        if (p.stance > 0 && st.rng() < p.stance) resisted = true;
        else knocked = true;
      }
      emit("playerHit", { dmg: total, absorbed: absorbed, raw: raw, hp: p.hp, maxHp: p.maxHp, name: o.name || "", deadly: deadly, x: p.x, y: p.y - 60, magic: !!o.magic, src: o.src || "boss", knock: knocked, resisted: resisted, dir: kdir, setToOne: setToOne });
      if (resisted) {
        st.stats.stanceProcs++;
        emit("stanceProc", { x: p.x, y: p.y - 92, name: o.name || "" });
      } else if (knocked && p.hp > 0) {
        applyKnockback(p, kdir, dist);
      }
      if (p.hp <= 0) {
        p.dead = true; p.state = "dead"; p.anim = "dead"; p.animStart = st.t; p.animDur = 0;
        p.attack = null; p.item = null; p.knock = null; p.moveAct = null;
        st.stats.deaths++;
        st.over = true; st.result = "lose"; st.resultAt = st.t;
        emit("lose", {});
        return total;
      }
      if (o.disease && st.rng() * 100 < (o.disease.prop != null ? o.disease.prop : 100)) applyStatus(p, o.disease);
      if (o.extraDisease) applyStatus(p, o.extraDisease);
      if (o.statuses) for (var si = 0; si < o.statuses.length; si++) applyStatus(p, o.statuses[si]);
      return total;
    }

    // ------------------------------------------------------------------ player actions
    function moveDirection() {
      var dir = st.input.move | 0;
      return statusActiveId(st.player, DISEASE.REVERSE) ? -dir : dir;
    }
    // Jump attacks are opt-in. Keep channeled, rush and full-map actions grounded.
    var airSkills = ["1121008", "1221009", "1311001", "3220010", "4121007", "5221008"];
    function allowsAirCast(skill) {
      return skill && airSkills.indexOf(skill.id) >= 0;
    }
    function canJumpAgain(p) {
      return p.mobility && p.mobility.kind === "doublejump" && !p.doubleJumpUsed;
    }
    function tryJump() {
      var p = st.player;
      if (p.dead || p.jail || st.mode !== "fight" || st.scene !== "arena") return false;
      if (!p.onGround) {
        // mid-air jump press triggers 二段跳 for thief mobility jobs
        var mob = p.mobility;
        if (canMove(p) && canJumpAgain(p)) {
          if (statusActiveId(p, DISEASE.SEAL)) { emit("blocked", { reason: "seal" }); return false; }
          if (p.mp < (mob.mpCon || 0)) { emit("blocked", { reason: "mp" }); return false; }
          p.mp -= mob.mpCon || 0; p.doubleJumpUsed = true;
          p.vx = p.facing * C.FLASH_JUMP_SPEED * slowFactor(p);
          p.vy = C.DOUBLE_JUMP_V; p.prone = false;
          p.anim = "jump"; p.animStart = st.t; p.animDur = 0;
          st.stats.moveUses++;
          emit("doubleJump", { x: p.x, y: p.y });
          return true;
        }
        return false;
      }
      if (!canMove(p) || st.input.down) return false;
      p.vx = moveDirection() * C.PLAYER_SPEED * slowFactor(p);
      p.vy = C.JUMP_V; p.onGround = false; p.prone = false;
      p.anim = "jump"; p.animStart = st.t; p.animDur = 0;
      emit("jump", { x: p.x, y: p.y });
      return true;
    }
    function canMove(p) {
      return !p.dead && !p.jail && st.mode === "fight" && st.scene === "arena" &&
        st.t >= p.lockUntil && !statusActiveId(p, DISEASE.STUN) && !statusActiveId(p, DISEASE.FREEZE) &&
        !statusActiveId(p, DISEASE.SEDUCE);
    }
    function tryCast(idx) {
      var p = st.player, skill = st.skills[idx];
      if (!skill || p.dead || p.jail || st.mode !== "fight" || st.scene !== "arena") return false;
      if (st.t < p.lockUntil) return false;
      if (statusActiveId(p, DISEASE.STUN) || statusActiveId(p, DISEASE.FREEZE) || statusActiveId(p, DISEASE.SEDUCE)) return false;
      if (!p.onGround && !allowsAirCast(skill)) return false;
      if (statusActiveId(p, DISEASE.SEAL)) { emit("blocked", { reason: "seal" }); return false; }
      var cd = p.cooldowns[skill.id] || 0;
      if (st.t < cd) return false;
      if (p.mp < skill.mpCon) { emit("blocked", { reason: "mp" }); return false; }
      if (skill.hpMinPct != null && p.hp <= p.maxHp * skill.hpMinPct / 100) { emit("blocked", { reason: "hp" }); return false; }
      if (skillElemMult(skill) <= 0) { emit("blocked", { reason: "immune", elem: skill.elemName }); return false; }
      p.mp -= skill.mpCon;
      if (skill.hpCostPct) {
        // 龙咆哮: BeiDou client — consumes 30% of current HP per cast
        p.hp = Math.max(1, p.hp - Math.max(1, Math.round(p.hp * skill.hpCostPct / 100)));
      }
      // real cast delay from the WZ action timeline; repeat interval from the job table.
      // The job's weapon speed (+ permanent booster) compresses the whole timeline.
      var spd = p.atkSpd || 1;
      var castMs = Math.round((skill.castMs || 0) * spd);
      var lockMs = Math.max(100, Math.round(Math.max(skill.intervalMs || 0, skill.castMs || 0) * spd));
      var marks = (skill.hitMarks && skill.hitMarks.length)
        ? skill.hitMarks.map(function (m) { return Math.round(m * spd); })
        : [Math.round(lockMs * 0.45)];
      var mk = [], mh = [], n = marks.length;
      var baseHits = Math.floor((skill.hits || 1) / n), remHits = (skill.hits || 1) % n;
      for (var i = 0; i < n; i++) {
        mk.push(st.t + clamp(Math.round(marks[i]), 40, lockMs - 30));
        mh.push(baseHits + (i < remHits ? 1 : 0));
      }
      p.state = "attack"; p.prone = false; p.knock = null;
      p.attack = { skill: skill, idx: idx, startAt: st.t, marks: mk, markHits: mh, nextMark: 0, lockMs: lockMs, castMs: castMs, spd: spd };
      p.lockUntil = st.t + lockMs;
      if (skill.cooldownMs) p.cooldowns[skill.id] = st.t + Math.max(skill.cooldownMs, lockMs);
      p.anim = "attack"; p.animStart = st.t; p.animDur = castMs || clamp(lockMs, 260, 720);
      if (skill.invuln) {
        // skillType 4: invulnerable for the whole cast animation
        var until = st.t + castMs;
        if (until > p.invulnUntil) { p.invulnUntil = until; p.invulnKind = "skill"; }
        emit("skillInvuln", { skillId: skill.id, until: until, castMs: castMs });
      }
      if (skill.move) {
        var mv = skill.move, dir = p.facing, nf = B.arena.floor;
        if (mv.kind === "rush") {
          p.moveAct = { kind: "rush", startAt: st.t, until: st.t + Math.min(mv.ms || 480, lockMs), x0: p.x, x1: clamp(p.x + dir * (mv.dist || 330), nf.x1 + 8, nf.x2 - 8) };
        } else if (mv.kind === "backdash") {
          p.moveAct = { kind: "backdash", startAt: st.t, until: st.t + Math.min(mv.ms || 300, lockMs), x0: p.x, x1: clamp(p.x - dir * (mv.dist || 170), nf.x1 + 8, nf.x2 - 8) };
        }
      }
      st.stats.casts++; st.stats.bySkill[skill.id].casts++;
      emit("playerCast", { marks: p.attack.marks, skillId: skill.id, name: skill.name, idx: idx, mpCon: skill.mpCon, role: skill.role, x: p.x, y: p.y, facing: p.facing, castMs: castMs, lockMs: lockMs, spd: spd, invuln: !!skill.invuln, move: skill.move || null });
      return true;
    }
    function tryInv() {
      var p = st.player, inv = p.invSkill;
      if (!inv) return false;
      if (p.dead || p.jail || st.mode !== "fight" || st.scene !== "arena") return false;
      if (statusActiveId(p, DISEASE.STUN) || statusActiveId(p, DISEASE.FREEZE) || statusActiveId(p, DISEASE.SEDUCE)) return false;
      if (st.t < p.lockUntil) return false;
      if (statusActiveId(p, DISEASE.SEAL)) { emit("blocked", { reason: "seal" }); return false; }
      if (st.t < p.invReadyAt) { emit("blocked", { reason: "invelcd" }); return false; }
      if (p.mp < (inv.mpCon || 0)) { emit("blocked", { reason: "mp" }); return false; }
      p.mp -= inv.mpCon || 0;
      p.invReadyAt = st.t + inv.cooltimeMs;
      var until = st.t + inv.timeMs;
      if (until > p.invulnUntil) { p.invulnUntil = until; p.invulnKind = "inv"; }
      st.stats.invUses++;
      emit("invulnSkill", { id: inv.id, name: inv.name, until: until, timeMs: inv.timeMs });
      return true;
    }
    function tryMobility() {
      var p = st.player, mob = p.mobility;
      if (!mob || mob.kind === "doublejump") return false;
      if (p.dead || p.jail || st.mode !== "fight" || st.scene !== "arena") return false;
      if (statusActiveId(p, DISEASE.STUN) || statusActiveId(p, DISEASE.FREEZE) || statusActiveId(p, DISEASE.SEDUCE)) return false;
      if (statusActiveId(p, DISEASE.SEAL)) { emit("blocked", { reason: "seal" }); return false; }
      if (st.t < p.lockUntil || p.state === "attack" || p.state === "item" || p.knock) return false;
      if (st.t < p.mobReadyAt) return false;
      if (p.mp < (mob.mpCon || 0)) { emit("blocked", { reason: "mp" }); return false; }
      var mv = moveDirection();
      var dir = mv !== 0 ? mv : p.facing;
      var nf = B.arena.floor;
      if (mob.kind === "teleport") {
        var x0 = p.x, x1 = clamp(x0 + dir * (mob.range || 150), nf.x1 + 8, nf.x2 - 8);
        p.mp -= mob.mpCon || 0; p.facing = dir; p.prone = false;
        p.anim = "stand1"; p.animStart = st.t;
        p.mobReadyAt = st.t + (mob.cooldownMs || 0);
        st.stats.moveUses++;
        emit("teleport", { fromX: x0, x: x1, y: p.y, facing: dir, kind: "teleport" });
        p.x = x1;
        return true;
      }
      if (mob.kind === "dash") {
        var dx0 = p.x, dx1 = clamp(dx0 + dir * (mob.dist || 170), nf.x1 + 8, nf.x2 - 8);
        var ms = mob.ms || 260;
        p.mp -= mob.mpCon || 0; p.facing = dir; p.prone = false;
        p.moveAct = { kind: "dash", startAt: st.t, until: st.t + ms, x0: dx0, x1: dx1 };
        p.lockUntil = Math.max(p.lockUntil, st.t + ms);
        p.mobReadyAt = st.t + Math.max(mob.cooldownMs || 0, ms);
        p.state = "idle"; p.attack = null;
        p.anim = "jump"; p.animStart = st.t;
        st.stats.moveUses++;
        emit("dash", { fromX: dx0, x: dx1, y: p.y, facing: dir, kind: "dash", name: mob.name });
        return true;
      }
      if (mob.kind === "backdash" || mob.kind === "assaulter") {
        // backdash: 激退射杀 (leap back and shoot); assaulter: 落叶斩 (dash through the target and slash)
        if (!p.onGround) return false;
        var fwd = mob.kind === "assaulter";
        var bx0 = p.x, bx1 = clamp(bx0 + (fwd ? dir : -dir) * (mob.dist || (fwd ? 200 : 170)), nf.x1 + 8, nf.x2 - 8);
        var castMs = mob.castMs || 300, lockMs = Math.max(100, castMs);
        var bmarks = (mob.hitMarks && mob.hitMarks.length) ? mob.hitMarks : [Math.round(lockMs * 0.5)];
        var bmk = bmarks.map(function (m) { return st.t + clamp(Math.round(m), 40, lockMs - 30); });
        p.mp -= mob.mpCon || 0; p.facing = dir; p.prone = false; p.knock = null;
        var fskill = { id: mob.id, name: mob.name, hits: 1, dmgPct: mob.dmgPct || 0, elem: mob.elem || "", mpCon: mob.mpCon || 0, role: "move", castMs: castMs, hitMarks: bmarks, clips: mob.clips || [], fx: mob.fx || null, isMobility: true };
        if (fwd) fskill.dashBox = { x0: bx0, x1: bx1 };
        p.state = "attack";
        p.attack = { skill: fskill, idx: -1, startAt: st.t, marks: bmk, markHits: bmk.map(function () { return 1; }), nextMark: 0, lockMs: lockMs, castMs: castMs, spd: 1 };
        p.moveAct = { kind: mob.kind, startAt: st.t, until: st.t + Math.min(mob.ms || 300, lockMs), x0: bx0, x1: bx1 };
        p.lockUntil = st.t + lockMs;
        p.anim = "attack"; p.animStart = st.t; p.animDur = castMs;
        p.mobReadyAt = st.t + Math.max(mob.cooldownMs || 0, lockMs);
        if (!st.stats.bySkill[mob.id]) st.stats.bySkill[mob.id] = { name: mob.name, damage: 0, casts: 0, hits: 0 };
        st.stats.casts++; st.stats.bySkill[mob.id].casts++; st.stats.moveUses++;
        emit("playerCast", { marks: p.attack.marks, skillId: mob.id, name: mob.name, idx: -1, mpCon: mob.mpCon || 0, role: "move", x: p.x, y: p.y, facing: p.facing, castMs: castMs, lockMs: lockMs, spd: 1, invuln: false, move: { kind: mob.kind, dist: mob.dist, ms: mob.ms } });
        return true;
      }
      return false;
    }
    function trySuper() {
      var p = st.player;
      if (p.dead || p.jail || st.mode !== "fight" || st.scene !== "arena") return false;
      if (st.t < p.lockUntil) return false;
      if (statusActiveId(p, DISEASE.SEDUCE)) { emit("blocked", { reason: "charm" }); return false; }
      if (statusActiveId(p, DISEASE.CURSE)) { emit("blocked", { reason: "curse" }); return false; }
      var it = B.items.superPotion;
      var before = { hp: p.hp, mp: p.mp };
      p.hp = p.maxHp; p.mp = p.maxMp; p.prone = false;
      p.state = "item"; p.item = { kind: "super", startAt: st.t };
      p.lockUntil = st.t + it.useDelayMs;
      p.anim = "stand1"; p.animStart = st.t; p.animDur = 0;
      st.stats.superPotions++;
      emit("heal", { kind: "super", hp: p.hp - before.hp, mp: p.mp - before.mp, hpNow: p.hp, mpNow: p.mp, x: p.x, y: p.y - 80 });
      return true;
    }
    function tryCure() {
      var p = st.player;
      if (p.dead || p.jail || st.mode !== "fight" || st.scene !== "arena") return false;
      if (st.t < p.lockUntil) return false;
      if (statusActiveId(p, DISEASE.SEDUCE)) { emit("blocked", { reason: "charm" }); return false; }
      if (statusActiveId(p, DISEASE.CURSE)) { emit("blocked", { reason: "curse" }); return false; }
      var it = B.items.curePotion;
      p.state = "item"; p.item = { kind: "cure", startAt: st.t };
      p.lockUntil = st.t + it.useDelayMs;
      p.anim = "stand1"; p.animStart = st.t; p.animDur = 0;
      st.stats.curePotions++;
      var had = clearStatuses(p, "cure");
      emit("heal", { kind: "cure", cured: had, x: p.x, y: p.y - 80 });
      return true;
    }
    function tryWill() {
      var p = st.player;
      if (p.dead || p.jail || st.mode !== "fight" || st.scene !== "arena") return false;
      var hw = job.herowill;
      if (st.t < p.willReadyAt) { emit("blocked", { reason: "willcd" }); return false; }
      if (p.mp < hw.mpCon) { emit("blocked", { reason: "mp" }); return false; }
      p.mp -= hw.mpCon;
      p.willReadyAt = st.t + hw.cooltimeMs;
      st.stats.wills++;
      var had = clearStatuses(p, "will");
      emit("will", { cured: had, x: p.x, y: p.y - 70 });
      return true;
    }

    function startBanish() {
      var p = st.player;
      clearStatuses(p, "banish");
      p.attack = null; p.item = null; p.knock = null; p.moveAct = null; p.state = "idle";
      p.lockUntil = st.t; p.prone = false; p.onGround = false;
      p.statuses = {};
      st.scene = "jail";
      var j = B.jail;
      p.jail = { phase: "fall", x: j.fall.x, y: j.fall.y, vy: 0, startAt: st.t };
      p.x = j.fall.x; p.y = j.fall.y; p.vx = 0; p.vy = 0;
      p.anim = "jump"; p.animStart = st.t; p.animDur = 0;
      // boss stops acting while its target is gone
      st.boss.action = null; st.boss.jump = null; st.boss.state = "idle"; st.boss.anim = "stand"; st.boss.animStart = st.t;
      st.minions.forEach(function (m) { if (m.state === "attack") { m.state = "idle"; m.anim = "stand"; } });
      st.hazards = []; st.zones = [];
      emit("banish", { msg: (st.phase.ban && st.phase.ban.banMsg) || "", x: p.x, y: p.y });
    }

    function stepJail(p) {
      var j = B.jail;
      p.vy += C.GRAVITY * DT;
      p.y += p.vy * DT;
      if (p.y >= j.exitY) {
        st.scene = "arena";
        p.jail = null;
        p.x = B.arena.spawn.playerX; p.y = B.arena.floor.y; p.vx = 0; p.vy = 0; p.onGround = true;
        p.invulnUntil = st.t + C.BANISH_RETURN_INVULN; p.invulnKind = "banish";
        p.doubleJumpUsed = false; p.knock = null; p.moveAct = null; p.state = "idle";
        p.anim = "stand1"; p.animStart = st.t; p.animDur = 0;
        emit("jailReturn", { x: p.x, y: p.y });
      }
    }

    function updatePlayer() {
      var p = st.player;
      if (p.dead) return;
      // ---- statuses: poison tick / expiry
      var ids = Object.keys(p.statuses);
      for (var k = 0; k < ids.length; k++) {
        var rec = p.statuses[ids[k]];
        if (!rec) continue;
        if (rec.id === DISEASE.POISON && st.t < rec.until) {
          if (st.t >= rec.nextAt) {
            rec.nextAt += 1000;
            var dmg = Math.min(p.hp, rec.dmg);
            p.hp -= dmg; st.stats.taken += dmg;
            emit("poisonTick", { dmg: dmg, hp: p.hp, x: p.x, y: p.y - 70 });
            if (p.hp <= 0) {
              p.hp = 0; p.dead = true; p.state = "dead"; p.anim = "dead"; p.animStart = st.t; p.animDur = 0;
              p.knock = null; p.moveAct = null; p.attack = null;
              st.stats.deaths++; st.over = true; st.result = "lose"; st.resultAt = st.t;
              emit("lose", {}); return;
            }
          }
        }
        if (st.t >= rec.until) { delete p.statuses[rec.id]; emit("statusEnd", { id: rec.id }); }
      }

      if (p.jail) { stepJail(p); return; }
      if (st.scene !== "arena") return;

      // Finish the previous action before sampling facing or accepting a follow-up.
      if (p.moveAct && st.t >= p.moveAct.until) { p.x = p.moveAct.x1; p.vx = 0; p.moveAct = null; }
      if (p.state === "attack" && st.t >= p.lockUntil) { p.state = "idle"; p.attack = null; }
      if (p.state === "item" && st.t >= p.lockUntil) { p.state = "idle"; p.item = null; }
      var mv = moveDirection();
      if (canMove(p) && mv && !(p.onGround && st.input.down)) p.facing = mv;

      // Only fresh presses enter the single follow-up slot. Holding a skill never queues it.
      var q = st.queue; st.queue = [];
      var pending = st.buffered;
      st.buffered = null;
      if (pending && pending.until >= st.t) q.unshift(pending.cmd);
      else pending = null;
      for (var i = 0; i < q.length; i++) {
        var cmd = q[i];
        var skill = cmd.indexOf("skill:") === 0 ? skills[+cmd.slice(6)] : null;
        if (cmd === "jump" || cmd === "move" || skill) {
          var waitGround = !p.onGround && ((cmd === "jump" && !canJumpAgain(p)) ||
            (skill && !allowsAirCast(skill)) ||
            (cmd === "move" && p.mobility && /^(assaulter|backdash)$/.test(p.mobility.kind)));
          if (st.t < p.lockUntil || waitGround) {
            if (p.lockUntil - st.t <= C.INPUT_BUFFER_MS && (!waitGround || p.vy > 0)) {
              st.buffered = i === 0 && pending ? pending : { cmd: cmd, until: st.t + C.INPUT_BUFFER_MS };
            }
            continue;
          }
          st.buffered = null;
        }
        if (cmd === "jump") tryJump();
        else if (cmd === "move") tryMobility();
        else if (cmd === "inv") tryInv();
        else if (cmd === "super") trySuper();
        else if (cmd === "cure") tryCure();
        else if (cmd === "will") tryWill();
        else if (cmd.indexOf("skill:") === 0) tryCast(+cmd.slice(6));
      }

      for (var h = 0; !st.buffered && h < st.input.heldSkills.length && canMove(p); h++) {
        if (tryCast(st.input.heldSkills[h])) break;
      }

      // ---- timed action hits (one per hit mark of the real cast animation)
      var stunned = statusActiveId(p, DISEASE.STUN) || statusActiveId(p, DISEASE.FREEZE);
      var seduced = statusActiveId(p, DISEASE.SEDUCE);
      while (p.attack && p.attack.nextMark < p.attack.marks.length && st.t >= p.attack.marks[p.attack.nextMark]) {
        if (stunned || seduced) break;
        var markIdx = p.attack.nextMark;
        p.attack.nextMark++;
        var hitBase = p.attack.hitsDone || 0;
        p.attack.hitsDone = hitBase + (p.attack.markHits[markIdx] || 0);
        resolvePlayerAttack(p.attack.skill, p.attack.markHits[markIdx], markIdx, markIdx === p.attack.marks.length - 1, hitBase);
        if (st.over || st.mode !== "fight" || !p.attack) break;
      }
      // ---- movement
      var inp = st.input;
      var locked = st.t < p.lockUntil || p.state === "attack" || p.state === "item" || p.state === "hurt";
      var vx = 0;
      if (!p.dead && !p.jail) {
        if (p.knock && st.t < p.knock.until) {
          // knockback slide overrides input
          vx = p.knock.vx;
          p.knock.vx *= KB_DECAY_STEP;
        } else {
          if (p.knock) { p.knock = null; if (p.state === "hurt") p.state = "idle"; }
          if (p.moveAct) {
            // rush / backdash / dash travel (linear along a straight segment)
            var ma = p.moveAct;
            var u = clamp((st.t - ma.startAt) / Math.max(1, ma.until - ma.startAt), 0, 1);
            var tx = ma.x0 + (ma.x1 - ma.x0) * u;
            vx = (tx - p.x) / DT;
          } else {
            var speed = C.PLAYER_SPEED * slowFactor(p);
            if (seduced) p.prone = true;
            else if (!stunned && !locked) p.prone = inp.down && p.onGround;
            if (!p.onGround && !stunned && !seduced) {
              // Preserve launch momentum through a jump attack. Air steering is gradual.
              var target = locked ? clamp(p.vx, -speed, speed) : mv * speed;
              var change = (mv || locked ? C.AIR_ACCEL : C.AIR_DRAG) * DT;
              vx = p.vx + clamp(target - p.vx, -change, change);
            } else if (!stunned && !seduced && !locked && !p.prone) {
              var step = C.GROUND_ACCEL * DT;
              var prev = clamp(p.vx, -speed, speed);
              vx = prev + clamp(mv * speed - prev, -step, step);
            }
          }
        }
      }
      p.vx = vx;
      var nf = B.arena.floor;
      p.x = clamp(p.x + vx * DT, nf.x1, nf.x2);
      if (p.x === nf.x1 || p.x === nf.x2) p.vx = 0;
      if (!p.onGround) {
        p.vy += C.GRAVITY * DT;
        p.y += p.vy * DT;
        if (p.y >= nf.y) {
          p.y = nf.y; p.vy = 0; p.onGround = true; p.lastGroundedAt = st.t; p.doubleJumpUsed = false;
          emit("land", { x: p.x });
        }
        if (!p.attack && p.anim !== "jump") { p.anim = "jump"; p.animStart = st.t; }
      }
      if (p.onGround) {
        p.y = nf.y;
        if (p.knock) { if (p.anim !== "jump") { p.anim = "jump"; p.animStart = st.t; } }
        else if (locked || p.moveAct) { /* anim set by action */ }
        else if (seduced) { if (p.anim !== "prone") { p.anim = "prone"; p.animStart = st.t; } }
        else if (stunned) { if (p.anim !== "stand1" && p.anim !== "prone") { p.anim = "stand1"; p.animStart = st.t; } }
        else if (p.prone) { if (p.anim !== "prone") p.animStart = st.t; p.anim = "prone"; }
        else if (Math.abs(p.vx) > 1) { if (p.anim !== "walk1") { p.anim = "walk1"; p.animStart = st.t; } }
        else { if (p.anim !== "stand1") { p.anim = "stand1"; p.animStart = st.t; } }
      }
    }

    // ------------------------------------------------------------------ boss
    function specialReady(rt) {
      var sp = rt.def, b = st.boss;
      if (st.t < rt.readyAt) return false;
      if (sp.kind === "summon" && cfg.disableMinions) return false;
      if (sp.hpThreshold != null && b.hp > b.maxHp * sp.hpThreshold / 100) return false;
      if (sp.kind === "summon") {
        var total = 0, own = 0;
        for (var i = 0; i < st.minions.length; i++) {
          var m = st.minions[i];
          if (!m.alive || m.state === "dying") continue;
          total++;
          if (m.source === sp.wzSkill) own++;
        }
        if (total >= C.MAX_MINIONS) return false;
        if (sp.limit != null && own >= sp.limit) return false;
        if (sp.wzSkill === 170 && own >= 30) return false;
      }
      if (cfg.readySpecial && !cfg.readySpecial(sp)) return false;
      if (sp.kind === "freeze" && statusActiveId(st.player, DISEASE.FREEZE)) return false;
      if (sp.kind === "shield" && bossShielded()) return false;
      return true;
    }

    function attackAssetsReady(a) {
      return !cfg.readyAttack || !!cfg.readyAttack(a);
    }
    function attackPool(facing) {
      var p = st.player, b = st.boss, rect = playerRect();
      var out = [];
      var reach = C.BOSS_TRIGGER_REACH;
      for (var i = 0; i < st.phase.attacks.length; i++) {
        var a = st.phase.attacks[i];
        // judgment is a map-wide pillar barrage (its WZ hit box is only the 70px caster column),
        // so it is eligible at any distance and never gates whether the boss engages.
        if (a.key === "judgment") { if (attackAssetsReady(a)) out.push(a); continue; }
        if (!a.range) continue;
        if (!attackAssetsReady(a)) continue;
        // The WZ range is the hit box; the boss only decides to attack when the target is
        // within `reach` px (so long-reach moves like the 850px sword beam are used up close).
        var box = rangeBox(b.x, b.y, facing, a.range.lt, a.range.rb);
        box = { x1: Math.max(box.x1, b.x - reach), x2: Math.min(box.x2, b.x + reach), y1: box.y1, y2: box.y2 };
        if (inBox(box, rect)) out.push(a);
      }
      return out;
    }
    // A pool holding nothing but judgment means the player is outside every other attack's range:
    // keep closing in instead of standing still and sniping with judgment.
    function needsChase(pool) {
      var b = st.boss, p = st.player;
      for (var i = 0; i < pool.length; i++) if (pool[i].key !== "judgment") return false;
      return Math.abs(p.x - b.x) >= C.MINION_STOP_DIST;
    }

    function startAttack(a) {
      var b = st.boss, p = st.player;
      var facing = sign(p.x - b.x) || b.facing;
      b.facing = facing;
      b.state = "action";
      b.anim = a.anim; b.animStart = st.t; b.animDur = a.after;
      var act = {
        kind: "attack", def: a, facing: facing, startAt: st.t,
        hitAt: st.t + a.hitAt, endAt: st.t + a.after, hitDone: false, spawned: 0
      };
      if (a.key === "swordrain") {
        var start = a.start != null ? a.start : -4;
        var n = a.areaCount || 9;
        var t0 = st.t;
        var warnAt = t0 + Math.round(a.after * C.SWORDRAIN_HIT_FRAC);
        for (var i = 0; i < n; i++) {
          var cx = b.x + facing * (start + i) * C.SWORD_SPACING;
          var rnd = st.rng() * (a.randDelayAttack || 0);
          var imp = t0 + a.after + Math.round(rnd);
          st.zones.push({
            cx: cx, warnAt: warnAt, impactAt: imp, doneAt: imp + 420, hit: false,
            raw: attackRaw(a), hits: a.hits, disease: a.diseaseResolved, name: a.name,
            fromX: b.x, warnFrames: a.warnFrames, face: facing
          });
        }
        act.warnAt = warnAt;
      }
      if (a.key === "judgment") {
        // Hand glow first, then all marker pillars appear at once and land together
        // JUDGMENT_MARK_DELAY later. Targets are rolled at cast time: one on the player and 17
        // random spots along the floor, at least JUDGMENT_MIN_GAP apart so gaps are always safe.
        act.markAt = st.t + C.JUDGMENT_HAND_GLOW;
        act.pillarHitAt = act.markAt + C.JUDGMENT_MARK_DELAY;
        act.hitAt = act.pillarHitAt;
        var fl = B.arena.floor, pad = C.JUDGMENT_EDGE_PAD, gap = C.JUDGMENT_MIN_GAP;
        var px = clamp(p.x, fl.x1 + pad, fl.x2 - pad);
        var rest = Math.max(0, C.JUDGMENT_PLAYERS - 1);
        var wL = Math.max(0, (px - gap) - (fl.x1 + pad));
        var wR = Math.max(0, (fl.x2 - pad) - (px + gap));
        var maxL = wL > 0 ? Math.floor(wL / gap) + 1 : 0;
        var maxR = wR > 0 ? Math.floor(wR / gap) + 1 : 0;
        var nL = clamp(Math.round(rest * wL / (wL + wR)), Math.max(0, rest - maxR), Math.min(rest, maxL));
        var xs = randomSpaced(fl.x1 + pad, px - gap, nL, gap, st.rng)
          .concat([px])
          .concat(randomSpaced(px + gap, fl.x2 - pad, rest - nL, gap, st.rng));
        act.pillars = [];
        act.pillarIdx = 0;
        for (var k = 0; k < xs.length; k++) act.pillars.push({ dx: xs[k] - b.x, hitAt: act.pillarHitAt });
        act.pillarCount = act.pillars.length;
      }
      b.action = act;
      emit("bossAttack", { key: a.key, name: a.name, facing: facing, hitAt: act.hitAt, after: a.after, x: b.x, y: b.y });
    }

    function startSpecial(rt) {
      var sp = rt.def, b = st.boss, p = st.player;
      var facing = sign(p.x - b.x) || b.facing;
      b.facing = facing;
      var dur = sp.skillAfter || 1200;
      b.state = "action";
      b.anim = sp.anim; b.animStart = st.t; b.animDur = dur;
      var frac = sp.kind === "shield" ? 0 : (sp.kind === "summon" ? 0.5 : 0.55);
      var act = { kind: "special", def: sp, facing: facing, startAt: st.t, hitAt: st.t + Math.round(dur * frac), endAt: st.t + dur, hitDone: false };
      var itv = sp.intervalMs || 60000;
      if (sp.kind === "summon") itv = Math.round(itv * C.SUMMON_INTERVAL_MULT);
      rt.readyAt = st.t + itv;
      if (sp.kind === "shield") {
        var secs = sp.time != null ? sp.time : 7;
        b.shieldUntil = st.t + secs * 1000;
        act.hitDone = true; act.hitAt = st.t;
        emit("bossShield", { until: b.shieldUntil, secs: secs, x: b.x, y: b.y });
      }
      b.action = act;
      emit("bossSpecial", { wzSkill: sp.wzSkill, kind: sp.kind, name: sp.name, desc: sp.desc, facing: facing, hitAt: act.hitAt, x: b.x, y: b.y });
    }

    function resolveBossAttack(act) {
      var a = act.def, b = st.boss, p = st.player;
      if (!targetable()) return;
      var rect = playerRect();
      if (a.key === "judgment") return; // resolved by pillar hazards
      if (a.key === "swordrain") return; // resolved by zone hazards
      if (a.key === "lasereye") {
        // WZ range: front 710 / back 444, hit box from 113 px above the floor down to +16.
        // The boss stays put; the player dodges by jumping above the beams. A hit forces the
        // player prone and inflicts 魅惑 for LASER_CHARM_TIME seconds (no knockback).
        var lbox = rangeBox(b.x, b.y, act.facing, a.range.lt, a.range.rb);
        if (inBox(lbox, rect)) {
          damagePlayer(attackRaw(a), {
            name: a.name, magic: a.magic, deadly: a.deadly, src: "boss", knock: 0,
            statuses: [{ id: DISEASE.SEDUCE, kind: "魅惑", time: C.LASER_CHARM_TIME, prop: 100, x: null }]
          });
        }
        return;
      }
      if (a.key === "sentence") {
        // 狮王剑·断罪 (冲击波): HP and MP both become 1, knockback still applies and the hit
        // has a SENTENCE_STUN_PROP% chance to stun for SENTENCE_STUN_TIME seconds.
        var sbox = rangeBox(b.x, b.y, act.facing, a.range.lt, a.range.rb);
        if (inBox(sbox, rect)) {
          damagePlayer(attackRaw(a), {
            name: a.name, magic: a.magic, src: "boss", setToOne: true,
            disease: { id: DISEASE.STUN, kind: "眩晕", time: C.SENTENCE_STUN_TIME, prop: C.SENTENCE_STUN_PROP }
          });
        }
        return;
      }
      var bx = rangeBox(b.x, b.y, act.facing, a.range.lt, a.range.rb);
      if (inBox(bx, rect)) {
        damagePlayer(attackRaw(a), { name: a.name, magic: a.magic, deadly: a.deadly, disease: a.diseaseResolved, src: "boss" });
      }
    }

    function attackRaw(a) {
      var v = st.phase;
      if (a.padOverride != null) return a.padOverride * C.MOB_DMG_SCALE;
      var base = a.magic ? v.mad : v.pad;
      return base * (a.ratio / 100) * C.MOB_DMG_SCALE;
    }

    function resolveSpecialHit(act) {
      var sp = act.def, b = st.boss, p = st.player;
      var rect = playerRect();
      if (sp.kind === "freeze") {
        var box = rangeBox(b.x, b.y, act.facing, sp.lt, sp.rb);
        if (inBox(box, rect) && st.rng() * 100 < (sp.prop != null ? sp.prop : 100)) {
          var secs = sp.time != null ? sp.time : 3;
          applyStatus(p, { id: DISEASE.FREEZE, kind: "冰封", time: secs, prop: sp.prop }, secs);
          emit("specialFx", { kind: "freeze", x: p.x, y: p.y - 40, frames: sp.fx, until: st.t + secs * 1000 });
        }
      } else if (sp.kind === "banish") {
        var box2 = rangeBox(b.x, b.y, act.facing, sp.lt, sp.rb);
        if (inBox(box2, rect) && st.rng() * 100 < (sp.prop != null ? sp.prop : 100)) {
          emit("specialFx", { kind: "banish", x: p.x, y: p.y - 40, frames: sp.fx, until: st.t + 900 });
          startBanish();
        }
      } else if (sp.kind === "summon") {
        spawnMinions(sp);
      }
    }

    function spawnMinions(sp) {
      if (cfg.disableMinions) return;
      var b = st.boss, f = B.arena.floor;
      var ids = sp.mobIds && sp.mobIds.length ? sp.mobIds.slice() : [];
      if (!ids.length) {
        var n8 = sp.wzSkill === 170 ? (sp.x || 8) : 1;
        for (var z = 0; z < n8; z++) ids.push("8840005");
      }
      var total = 0, own = 0;
      st.minions.forEach(function (m) { if (m.alive && m.state !== "dying") { total++; if (m.source === sp.wzSkill) own++; } });
      var limit = sp.limit != null ? Math.min(sp.limit, C.MAX_MINIONS) : C.MAX_MINIONS;
      var room = Math.min(ids.length, limit - own, C.MAX_MINIONS - total);
      for (var i = 0; i < room; i++) {
        var mobId = ids[i];
        var def = B.minions[mobId];
        if (!def) continue;
        var side = i % 2 === 0 ? 1 : -1;
        var off = (140 + Math.floor(i / 2) * 90) * side;
        var mx = clamp(b.x + off, f.x1 + 40, f.x2 - 40);
        var m = {
          uid: st.uid++, mobId: mobId, def: def, source: sp.wzSkill,
          x: mx, y: f.y, facing: sign(b.x - mx) || -1,
          hitsLeft: cfg.minionHits, hitsTotal: cfg.minionHits,
          state: "chase", anim: "stand", animStart: st.t, animDur: 0,
          alive: true, hitFlashAt: -1e9, dieAt: 0,
          touchReadyAt: st.t + 700, nextAttackAt: st.t + 500, attack: null
        };
        st.minions.push(m);
        emit("summon", { uid: m.uid, mobId: mobId, name: def.name, x: mx, y: f.y, effect: sp.summonEffect || 0 });
      }
      if (!room) emit("summonCap", { wzSkill: sp.wzSkill });
    }

    function makeSpecialHazard(act, strikeIdx, hitAt, targetX) {
      var a = act.def;
      var raw = a.padOverride != null ? a.padOverride * C.MOB_DMG_SCALE : (st.phase.pad * 1.0 * C.MOB_DMG_SCALE);
      st.hazards.push({
        kind: "pillar", x: targetX, x1: targetX - 36, x2: targetX + 36,
        warnAt: st.t, hitAt: hitAt, doneAt: hitAt + 420, hit: false,
        raw: raw, magic: a.magic, deadly: a.deadly, disease: a.diseaseResolved, frames: a.warnFrames,
        name: a.name, idx: strikeIdx
      });
      emit("pillarWarn", { x: targetX, hitAt: hitAt, warnAt: st.t, idx: strikeIdx });
    }

    function updateHazards() {
      var p = st.player, b = st.boss, i, h;
      // sword rain drop zones (independent of the boss action once cast)
      for (i = st.zones.length - 1; i >= 0; i--) {
        var z = st.zones[i];
        if (!z.hit && st.t >= z.impactAt) {
          z.hit = true;
          emit("swordImpact", { x: z.cx, y: B.arena.floor.y, hits: z.hits });
          if (targetable()) {
            if (p.x > z.cx - C.SWORD_ZONE_W / 2 && p.x < z.cx + C.SWORD_ZONE_W / 2 && p.y > B.arena.floor.y - 260) {
              damagePlayer(z.raw, { name: z.name, magic: true, hits: z.hits, disease: z.disease, src: "boss", knock: 140, fromX: z.fromX });
            }
          }
        }
        if (st.t >= z.doneAt) st.zones.splice(i, 1);
      }
      if (st.over) return;
      // judgment pillars: after the hand glow, every target is marked at the same moment
      if (b.action && b.action.kind === "attack" && b.action.def.key === "judgment") {
        var act2 = b.action;
        if (act2.pillarIdx < act2.pillarCount && st.t >= act2.markAt) {
          for (var j = 0; j < act2.pillarCount; j++) {
            var pl = act2.pillars[j];
            var targetX = clamp(b.x + pl.dx, B.arena.floor.x1 + 40, B.arena.floor.x2 - 40);
            makeSpecialHazard(act2, j, pl.hitAt, targetX);
          }
          act2.pillarIdx = act2.pillarCount;
        }
      }
      for (i = st.hazards.length - 1; i >= 0; i--) {
        h = st.hazards[i];
        if (h.expired) { st.hazards.splice(i, 1); continue; }
        if (h.kind === "pillar" && !h.hit && st.t >= h.hitAt) {
          h.hit = true;
          emit("pillarImpact", { x: h.x, y: B.arena.floor.y, raw: h.raw });
          if (targetable() && st.scene === "arena") {
            var rect2 = playerRect();
            if (inBox({ x1: h.x1, x2: h.x2, y1: -9999, y2: 9999 }, rect2)) {
              damagePlayer(h.raw, { name: h.name, magic: h.magic, deadly: h.deadly, disease: h.disease, src: "boss" });
            }
          }
        }
        if (st.t >= h.doneAt) st.hazards.splice(i, 1);
      }
    }

    function decideBoss() {
      var b = st.boss, p = st.player;
      if (!targetable()) { b.state = "idle"; b.anim = "stand"; b.nextThinkAt = st.t + 200; b.moveDir = 0; return; }
      var facing = sign(p.x - b.x) || b.facing;
      b.facing = facing;
      // 1) ready specials
      var ready = [];
      for (var i = 0; i < b.specials.length; i++) if (specialReady(b.specials[i])) ready.push(b.specials[i]);
      if (ready.length) {
        var rt = ready[Math.floor(st.rng() * ready.length)];
        if (st.rng() * 100 < (rt.def.prop != null ? rt.def.prop : 100)) { startSpecial(rt); return; }
      }
      // 2) attacks whose range covers the player (judgment is always in the pool)
      var pool = attackPool(facing);
      if (pool.length && !needsChase(pool)) {
        var a = pool[Math.floor(st.rng() * pool.length)];
        startAttack(a);
        return;
      }
      // 3) walk toward the player
      b.state = "move"; b.anim = "move"; b.animStart = st.t; b.animDur = 0;
      b.moveDir = facing;
      b.nextThinkAt = st.t + 100;
    }

    function updateBoss() {
      var b = st.boss, p = st.player, f = B.arena.floor;
      if (b.hp <= 0 && st.mode === "fight" && !st.over) return;
      if (st.mode !== "fight") return;
      // hp recovery (WZ hpRecovery, every 3s)
      if (b.hp > 0 && st.t >= b.hpRecoverAt) {
        b.hpRecoverAt = st.t + C.BOSS_HP_RECOVER_EVERY;
        var rec = st.phase.hpRecovery || 0;
        if (rec > 0 && b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + rec);
      }
      // touch damage (bodyAttack)
      if (st.phase.bodyAttack && targetable() && st.t >= b.touchReadyAt && p.onGround && Math.abs(p.x - b.x) < C.BOSS_HALF_W) {
        var dealt = damagePlayer(st.phase.pad * C.MOB_DMG_SCALE, { name: "狮王威压", src: "boss", knock: 120, fromX: b.x });
        if (dealt) b.touchReadyAt = st.t + C.BOSS_TOUCH_CD;
      }
      if (b.state === "idle") {
        if (targetable()) b.facing = sign(p.x - b.x) || b.facing;
        if (st.t >= b.nextThinkAt) decideBoss();
      } else if (b.state === "move") {
        b.facing = sign(p.x - b.x) || b.facing;
        b.moveDir = b.facing;
        b.x = clamp(b.x + b.moveDir * C.BOSS_SPEED * DT, f.x1 + 110, f.x2 - 110);
        if (st.t >= b.nextThinkAt || Math.abs(p.x - b.x) < C.MINION_STOP_DIST) {
          if (targetable()) {
            var pool = attackPool(b.facing);
            var anySp = false;
            for (var i = 0; i < b.specials.length; i++) if (specialReady(b.specials[i])) anySp = true;
            if ((pool.length && !needsChase(pool)) || anySp) { b.state = "idle"; b.anim = "stand"; b.animStart = st.t; b.nextThinkAt = st.t; }
            else b.nextThinkAt = st.t + 100;
          } else { b.state = "idle"; b.nextThinkAt = st.t + 200; }
        }
      } else if (b.state === "action") {
        var act = b.action;
        if (!act) { b.state = "idle"; return; }
        if (!act.hitDone && st.t >= act.hitAt) {
          act.hitDone = true;
          if (act.kind === "attack") resolveBossAttack(act);
          else resolveSpecialHit(act);
          if (st.over) return;
        }
        if (st.t >= act.endAt) {
          b.action = null; b.jump = null; b.state = "idle"; b.anim = "stand"; b.animStart = st.t;
          b.nextThinkAt = st.t + C.BOSS_PAUSE_MIN + Math.round(st.rng() * (C.BOSS_PAUSE_MAX - C.BOSS_PAUSE_MIN));
        }
      }
    }

    // ------------------------------------------------------------------ minions
    function minionAttackBox(m, atk) {
      if (atk.lt && atk.rb) return rangeBox(m.x, m.y, m.facing, atk.lt, atk.rb);
      var r = atk.r || 250;
      return { x1: m.facing > 0 ? m.x - 30 : m.x - r, x2: m.facing > 0 ? m.x + r : m.x + 30, y1: m.y - 140, y2: m.y + 10 };
    }
    function updateMinions() {
      var p = st.player, f = B.arena.floor;
      for (var i = 0; i < st.minions.length; i++) {
        var m = st.minions[i], def = m.def;
        if (!m.alive) continue;
        if (m.state === "dying") {
          if (st.t - m.dieAt >= Math.max(700, m.animDur)) m.alive = false;
          continue;
        }
        var tgt = targetable();
        if (m.state === "attack" && m.attack) {
          var act = m.attack;
          if (!act.done && st.t >= act.hitAt) {
            act.done = true;
            if (tgt) {
              var rect = playerRect();
              if (inBox(minionAttackBox(m, act.def), rect)) {
                var raw = (act.def.padDamage != null ? act.def.padDamage : def.pad) * C.MINION_SCALE;
                damagePlayer(raw, { name: def.name, magic: !!act.def.magic, disease: act.def.diseaseResolved, src: "minion", knock: 30, fromX: m.x });
              }
            }
          }
          if (st.t >= act.endAt) { m.attack = null; m.state = "chase"; m.anim = "stand"; m.animStart = st.t; m.nextAttackAt = st.t + 400 + Math.round(st.rng() * 400); }
          continue;
        }
        if (st.scene !== "arena" || !tgt) {
          if (m.anim !== "stand") { m.anim = "stand"; m.animStart = st.t; }
          continue;
        }
        var dx = p.x - m.x;
        var dir = sign(dx) || m.facing;
        m.facing = dir;
        // attack? (mobs with several attack variants pick one at random)
        if (def.attacks.length && st.t >= m.nextAttackAt) {
          var inRange = [];
          for (var ai = 0; ai < def.attacks.length; ai++) {
            if (inBox(minionAttackBox(m, def.attacks[ai]), playerRect())) inRange.push(def.attacks[ai]);
          }
          if (inRange.length) {
            var atk = inRange[Math.floor(st.rng() * inRange.length)];
            m.state = "attack"; m.anim = atk.anim; m.animStart = st.t; m.animDur = atk.after;
            m.attack = { def: atk, startAt: st.t, hitAt: st.t + atk.hitAt, endAt: st.t + atk.after, done: false };
            emit("minionAttack", { uid: m.uid, mobId: m.mobId, x: m.x, y: m.y, facing: m.facing });
            continue;
          }
        }
        // chase
        if (Math.abs(dx) > C.MINION_STOP_DIST) {
          m.x = clamp(m.x + dir * def.moveSpeed * DT, f.x1 + 30, f.x2 - 30);
          if (m.anim !== "move") { m.anim = "move"; m.animStart = st.t; }
        } else if (m.anim !== "stand") { m.anim = "stand"; m.animStart = st.t; }
        // touch damage for mobs without attacks (8840005 etc.)
        if (!def.attacks.length && def.bodyAttack && tgt && st.t >= m.touchReadyAt && p.onGround && Math.abs(p.x - m.x) < C.MINION_HALF_W + 6) {
          var dealt = damagePlayer(def.pad * C.MINION_SCALE, { name: def.name, src: "minion", knock: 40, fromX: m.x });
          if (dealt) m.touchReadyAt = st.t + C.MINION_TOUCH_CD;
        }
      }
      // compact the list occasionally
      if (st.minions.length > 40) st.minions = st.minions.filter(function (m) { return m.alive; });
      if (st.minions.length) st.minions = st.minions.filter(function (m) { return m.alive; });
    }

    // ------------------------------------------------------------------ phases
    function startPhase(idx) {
      st.phaseIndex = idx; st.phase = st.variants[idx];
      st.boss = makeBoss(st.phase);
      st.minions = []; st.hazards = []; st.zones = [];
      st.player.statuses = {}; st.player.attack = null; st.player.item = null; st.player.lockUntil = st.t;
      st.player.knock = null; st.player.moveAct = null; st.player.state = "idle";
      st.phaseStartAt = st.t;
      st.phaseEndsAt = st.t + cfg.phaseMinutes * 60000;
      st.mode = "fight";
      emit("phaseStart", { index: idx, key: st.phase.key, label: st.phase.label, hp: st.boss.hp, maxHp: st.boss.maxHp, endsAt: st.phaseEndsAt });
    }

    function phaseCleared(reason) {
      if (st.mode !== "fight" || st.over) return;
      var b = st.boss, p = st.player;
      var spent = st.t - st.phaseStartAt;
      st.stats.phases.push({ index: st.phaseIndex, key: st.phase.key, label: st.phase.label, reason: reason, ms: spent, bossHpLeft: Math.max(0, Math.round(b.hp)) });
      b.action = null; b.jump = null; b.state = "dead"; b.deadAt = st.t;
      if (reason === "kill") { b.hp = 0; b.anim = "die1"; b.animStart = st.t; b.animDur = 0; }
      st.hazards = []; st.zones = [];
      st.minions.forEach(function (m) { if (m.alive && m.state !== "dying") { m.alive = false; } });
      st.minions = [];
      clearStatuses(p, "phase");
      p.attack = null; p.item = null; p.knock = null; p.moveAct = null; p.state = "idle"; p.lockUntil = st.t; p.statuses = {};
      if (!p.dead) { p.invulnUntil = st.t + 1200; p.invulnKind = "banish"; }
      var last = st.phaseIndex >= st.variants.length - 1;
      if (last) {
        st.over = true; st.result = "win"; st.resultAt = st.t;
        b.anim = "die1"; b.animStart = st.t; b.visible = true;
        emit("win", { reason: reason, time: st.t });
      } else {
        st.mode = "transition";
        st.transition = { startAt: st.t, until: st.t + C.TRANSITION_MS, nextIndex: st.phaseIndex + 1, reason: reason };
        emit("phaseClear", { index: st.phaseIndex, key: st.phase.key, label: st.phase.label, reason: reason, ms: spent, next: st.variants[st.phaseIndex + 1].key, nextLabel: st.variants[st.phaseIndex + 1].label });
      }
    }

    // ------------------------------------------------------------------ step
    st.step = function () {
      if (st.over) {
        // allow death animation / idle time to progress timers only
        st.t += C.STEP;
        return;
      }
      st.t += C.STEP;
      if (st.mode === "transition") {
        // keep the player's physics/status timers frozen but advance t
        if (st.transition && st.t >= st.transition.until) {
          var nx = st.transition.nextIndex;
          st.transition = null;
          startPhase(nx);
        }
        return;
      }
      if (st.scene === "arena") updatePlayer();
      else if (st.scene === "jail") stepJail(st.player);
      if (st.over) return;
      updateBoss();
      if (st.over) return;
      updateMinions();
      if (st.over) return;
      updateHazards();
      if (st.over) return;
      if (st.mode === "fight" && st.t >= st.phaseEndsAt) phaseCleared("time");
    };

    st.forcePhaseEnd = function () { if (st.mode === "fight" && !st.over) phaseCleared("time"); };
    st.camera = function () {
      if (st.scene === "jail") {
        var j = B.jail, p = st.player;
        return {
          scene: "jail",
          x: clamp(p.x - 400, j.world.left, j.world.right - 800),
          y: clamp(p.y - 300, j.world.top, j.world.bottom - 600)
        };
      }
      var a = B.arena, pl = st.player;
      return { scene: "arena", x: clamp(pl.x - 400, a.cam.minX, a.cam.maxX), y: a.cam.y };
    };
    st.startTime = st.t;
    emit("phaseStart", { index: st.phaseIndex, key: st.phase.key, label: st.phase.label, hp: st.boss.hp, maxHp: st.boss.maxHp, endsAt: st.phaseEndsAt });
    return st;
  }

  return { createBattle: createBattle, CONST: C, DISEASE: DISEASE, elemMult: elemMult, rangeBox: rangeBox, mulberry32: mulberry32 };
}));
