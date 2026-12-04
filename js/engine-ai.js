(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-ai.js');
  }

  var _mode = 'free'; // 'free' | 'focus'
  var _thinkTimer = 0;

  function init() {
    _mode = 'free';
    _thinkTimer = 0;
  }

  function setMode(mode) {
    _mode = mode === 'focus' ? 'focus' : 'free';
    return _mode;
  }

  function toggleMode() {
    _mode = _mode === 'free' ? 'focus' : 'free';
    return _mode;
  }

  function getMode() {
    return _mode;
  }

  function getModeLabel() {
    return _mode === 'focus' ? '跟隨集火' : '自由作戰';
  }

  function getCompanionStarterWeapon(playerRole) {
    return playerRole === 'melee' ? 'ranged_longbow' : 'melee_shield';
  }

  function isPointInTelegraph(x, z, tg) {
    if (tg.type === 'circle') {
      return NS.utils.dist2D(x, z, tg.x, tg.z) <= (tg.radius || 3.0) + 0.6;
    }
    if (tg.type === 'cone') {
      var d = NS.utils.dist2D(x, z, tg.x, tg.z);
      if (d > (tg.range || 5.0) + 0.5) return false;
      if (d < 0.8) return true;
      var dx = (x - tg.x) / d;
      var dz = (z - tg.z) / d;
      var fDir = NS.utils.yawToDir(tg.facing || 0);
      return (dx * fDir.x + dz * fDir.z) >= Math.cos(((tg.arc || 2.0) * 0.5) + 0.15);
    }
    if (tg.type === 'line') {
      var lDir = NS.utils.yawToDir(tg.facing || 0);
      var rx = x - tg.x;
      var rz = z - tg.z;
      var along = rx * lDir.x + rz * lDir.z;
      if (along < -0.5 || along > (tg.length || 11) + 0.5) return false;
      var perp = Math.abs(rx * (-lDir.z) + rz * lDir.x);
      return perp <= ((tg.width || 2.6) * 0.5) + 0.6;
    }
    return false;
  }

  function findEscapeVector(ai, telegraphs) {
    for (var i = 0; i < telegraphs.length; i++) {
      var tg = telegraphs[i];
      if (tg.remaining > 0.78) continue;
      if (!isPointInTelegraph(ai.x, ai.z, tg)) continue;

      if (tg.type === 'line') {
        var lDir = NS.utils.yawToDir(tg.facing || 0);
        var px = -lDir.z;
        var pz = lDir.x;
        var side = ((ai.x - tg.x) * px + (ai.z - tg.z) * pz) >= 0 ? 1 : -1;
        return { x: px * side, z: pz * side, urgent: tg.remaining < 0.44 };
      }
      var dx = ai.x - tg.x;
      var dz = ai.z - tg.z;
      var d = Math.sqrt(dx * dx + dz * dz);
      if (d < 0.05) return { x: 1, z: 0, urgent: tg.remaining < 0.44 };
      return { x: dx / d, z: dz / d, urgent: tg.remaining < 0.44 };
    }
    return null;
  }

  // Compute repulsion vector when surrounded by high-pressure 7-10 mob swarms
  function computeSwarmRepulsion(ai, enemies) {
    var rx = 0;
    var rz = 0;
    var nearCount = 0;
    for (var i = 0; i < enemies.length; i++) {
      var en = enemies[i];
      if (en.hp <= 0 || en.isDummy) continue;
      var d = NS.utils.dist2D(ai.x, ai.z, en.x, en.z);
      if (d < 3.6 && d > 0.01) {
        nearCount += 1;
        var weight = (3.6 - d) / 3.6;
        rx += ((ai.x - en.x) / d) * weight;
        rz += ((ai.z - en.z) / d) * weight;
      }
    }
    var len = Math.sqrt(rx * rx + rz * rz);
    return {
      count: nearCount,
      x: len > 0.01 ? (rx / len) : 0,
      z: len > 0.01 ? (rz / len) : 0
    };
  }

  function selectTarget(ai, player, enemies) {
    if (!enemies || !enemies.length) return null;
    var best = null;
    var bestScore = Infinity;

    for (var i = 0; i < enemies.length; i++) {
      var en = enemies[i];
      if (en.hp <= 0 || en.isDummy) continue;
      var dToAi = NS.utils.dist2D(ai.x, ai.z, en.x, en.z);
      var dToPlayer = player ? NS.utils.dist2D(player.x, player.z, en.x, en.z) : dToAi;
      var score = _mode === 'focus' ? (dToPlayer * 1.4 + dToAi * 0.4) : dToAi;
      if (en.isBoss) score -= 2.2;
      if (en.isElite) score -= 1.2;
      if (score < bestScore) {
        bestScore = score;
        best = en;
      }
    }
    return best;
  }

  function step(dt, ai, player) {
    if (!ai || !NS.engine.combat) return;
    // Phase 3B.2 Hard Lock: NEVER allow AI to overwrite a human-controlled remote teammate!
    if (ai.controlMode === 'remote') return;
    if (ai.spectating) return;

    var combat = NS.engine.combat;
    var input = ai.aiInput;
    if (!input) input = ai.aiInput = { moveX: 0, moveZ: 0, aimX: 0, aimZ: 1 };
    input.moveX = 0;
    input.moveZ = 0;

    function steer(mx, mz, tx, tz) {
      if (combat.steerMoveDir) {
        var s = combat.steerMoveDir(ai.x, ai.z, ai.radius || 0.55, mx, mz, tx, tz, ai.id || 'partner_ai');
        input.moveX = s.x;
        input.moveZ = s.z;
      } else {
        input.moveX = mx;
        input.moveZ = mz;
      }
    }

    if (ai.downed) {
      if (player && !player.downed && !player.spectating) {
        var cdx = player.x - ai.x;
        var cdz = player.z - ai.z;
        var cd = Math.sqrt(cdx * cdx + cdz * cdz);
        if (cd > 1.2) {
          steer(cdx / cd, cdz / cd, player.x, player.z);
        }
      }
      return;
    }

    // 1. Drink potion when HP dips below 52%
    if (ai.potionCharges > 0 && ai.hp < ai.maxHp * 0.52) {
      combat.actorUsePotion(ai);
    }

    // 2. Auto-dodge imminent lethal red telegraphs (preserve dodge CD for survival)
    var escape = findEscapeVector(ai, NS.state.telegraphs || []);
    if (escape) {
      steer(escape.x, escape.z, ai.x + escape.x * 3, ai.z + escape.z * 3);
      if (escape.urgent && ai.cdDodge <= 0) {
        combat.actorDodge(ai, input.moveX, input.moveZ);
      }
      return;
    }

    // 3. HIGHEST PRIORITY: Sprint to rescue downed player (2.5s hold)
    if (player && player.downed && !player.spectating) {
      var rdx = player.x - ai.x;
      var rdz = player.z - ai.z;
      var rd = Math.sqrt(rdx * rdx + rdz * rdz);
      if (rd > (NS.config.REVIVE_RANGE - 0.5)) {
        steer(rdx / rd, rdz / rd, player.x, player.z);
        if (rd > 5.0 && ai.cdDodge <= 0) combat.actorDodge(ai, input.moveX, input.moveZ);
      }
      return;
    }

    var enemies = NS.state.enemies || [];
    var hasCombatEnemies = false;
    for (var ei = 0; ei < enemies.length; ei++) {
      if (!enemies[ei].isDummy && enemies[ei].hp > 0) {
        hasCombatEnemies = true;
        break;
      }
    }

    if (!hasCombatEnemies) {
      var grounds = NS.state.groundRelics || [];
      if (grounds.length > 0 && ai.relics.length < NS.config.RELIC_MAX_SLOTS) {
        var gr = grounds[0];
        var gdx = gr.x - ai.x;
        var gdz = gr.z - ai.z;
        var gd = Math.sqrt(gdx * gdx + gdz * gdz);
        if (gd > 1.1) {
          steer(gdx / gd, gdz / gd, gr.x, gr.z);
        } else {
          combat.pickupGroundRelic(ai, 0);
        }
        return;
      }
      if (player) {
        var fdx = player.x - ai.x;
        var fdz = player.z - ai.z;
        var fd = Math.sqrt(fdx * fdx + fdz * fdz);
        if (fd > 3.2) {
          steer(fdx / fd, fdz / fd, player.x, player.z);
        }
      }
      return;
    }

    var target = selectTarget(ai, player, enemies);
    if (!target) return;

    var w = NS.data.weapons[ai.weaponId];
    if (!w) return;

    var dx = target.x - ai.x;
    var dz = target.z - ai.z;
    var dist = Math.sqrt(dx * dx + dz * dz) || 0.001;
    var nx = dx / dist;
    var nz = dz / dist;
    input.aimX = nx;
    input.aimZ = nz;
    ai.aiTargetDist = NS.utils.clamp(dist, NS.config.MAGICBOW_MIN_DIST, NS.config.MAGICBOW_MAX_DIST);

    var isMelee = ai.role === 'melee';
    var effectiveRange = isMelee ? (target.radius + 2.6) : (w.attackRange || 9.5);
    var preferredDist = isMelee ? (target.radius + 1.55) : Math.max(4.4, effectiveRange - 1.4);

    // Swarm survival: kite away if crowded by 3+ enemies (especially while reloading or ranged)
    var swarm = computeSwarmRepulsion(ai, enemies);
    if ((!isMelee && swarm.count >= 2) || (ai.reloading && swarm.count >= 1) || (ai.hp < ai.maxHp * 0.42 && swarm.count >= 3)) {
      steer(swarm.x, swarm.z, ai.x + swarm.x * 3, ai.z + swarm.z * 3);
      return;
    }

    if (_mode === 'focus' && player) {
      var dp = NS.utils.dist2D(ai.x, ai.z, player.x, player.z);
      if (dp > 7.5) {
        steer((player.x - ai.x) / dp, (player.z - ai.z) / dp, player.x, player.z);
        return;
      }
    }

    // Ranged Option A Cover Awareness: sidestep tangentially around tall cover before firing horizontal shots!
    var hasLoS = isMelee || !combat.hasLineOfSight || combat.hasLineOfSight(ai.x, ai.z, target.x, target.z);
    if (!isMelee && !hasLoS) {
      var sidestep = combat.steerMoveDir(ai.x, ai.z, ai.radius || 0.55, nx, nz, target.x, target.z, ai.id || 'partner_ai');
      if (Math.abs(sidestep.x - nx) < 0.18 && Math.abs(sidestep.z - nz) < 0.18) {
        var sDir = ((NS.state.tick >> 7) % 2 === 0) ? 1 : -1;
        sidestep = { x: -nz * sDir, z: nx * sDir };
      }
      input.moveX = sidestep.x;
      input.moveZ = sidestep.z;
      return;
    }

    // Strict range adherence: ranged AI must walk inside effectiveRange before firing
    if (dist > effectiveRange - 0.5) {
      steer(nx, nz, target.x, target.z);
      return;
    } else if (!isMelee && dist < Math.min(4.2, preferredDist - 1.5)) {
      steer(-nx, -nz, ai.x - nx * 3, ai.z - nz * 3);
    } else if (dist > preferredDist + 0.8) {
      steer(nx, nz, target.x, target.z);
    } else {
      var strafeDir = ((NS.state.tick >> 6) % 2 === 0) ? 1 : -1;
      steer(-nz * 0.45 * strafeDir, nx * 0.45 * strafeDir, target.x, target.z);
    }

    // While reloading: Crossbow kites safely; Longbow & Magic Bow may still cast Q/E skills!
    if (ai.reloading) {
      if (ai.weaponId === 'ranged_crossbow') return;
      if (dist <= effectiveRange && ai.cdSkill1 <= 0) {
        combat.actorCastSkill(ai, 1, { x: nx, z: nz });
      } else if (dist <= effectiveRange && ai.cdSkill2 <= 0) {
        combat.actorCastSkill(ai, 2, { x: nx, z: nz });
      }
      return;
    }

    // Measured natural attack cadence (0.32s ~ 0.50s; faster during Crossbow Overdrive / Dualblade Frenzy)
    _thinkTimer -= dt;
    if (_thinkTimer > 0) return;
    _thinkTimer = (ai.overdriveTimer > 0 || ai.frenzyTimer > 0)
      ? (0.16 + NS.utils.prng() * 0.10)
      : (0.34 + NS.utils.prng() * 0.18);

    if (ai.actionState === 'CHARGE') {
      if (ai.chargeRatio >= 0.72 || dist > effectiveRange) {
        combat.actorReleaseCharge(ai, { x: nx, z: nz });
      }
      return;
    }

    if (dist > effectiveRange) return;

    // Weapon-specific Phase 2.7 AI skill & combo priorities
    if (ai.weaponId === 'ranged_magicbow') {
      // Q Vortex to group enemies -> E Vulnerable Chain Lightning -> Charged Bouncing Orb (or Energy Bolt)
      if (ai.cdSkill1 <= 0 && (enemies.length >= 2 || target.isBoss || target.isElite)) {
        combat.actorCastSkill(ai, 1, { x: nx, z: nz });
        return;
      }
      if (ai.cdSkill2 <= 0 && ai.lightningBuffTimer <= 0) {
        combat.actorCastSkill(ai, 2, { x: nx, z: nz });
        return;
      }
      if (ai.lightningBuffTimer > 0 && ai.ammo >= 3) {
        combat.actorStartCharge(ai, { x: nx, z: nz });
        return;
      }
      if (ai.ammo >= 3 && (enemies.length >= 2 || target.isBoss) && NS.utils.prng() < 0.35) {
        combat.actorStartCharge(ai, { x: nx, z: nz });
        return;
      }
      combat.actorComboAttack(ai, { x: nx, z: nz });
      return;
    }

    if (ai.weaponId === 'ranged_crossbow') {
      if (ai.cdSkill1 <= 0) {
        ai.aiThrowDist = NS.utils.clamp(dist * 0.65, 1.2, NS.config.CROSSBOW_TURRET_MAX_THROW || 5.0);
        combat.actorCastSkill(ai, 1, { x: nx, z: nz });
        return;
      }
      if (ai.cdSkill2 <= 0 && (target.isBoss || target.isElite || enemies.length >= 3)) {
        combat.actorCastSkill(ai, 2, { x: nx, z: nz });
        return;
      }
      combat.actorComboAttack(ai, { x: nx, z: nz });
      return;
    }

    if (ai.cdSkill2 <= 0 && (target.isBoss || target.isElite || enemies.length >= 4)) {
      combat.actorCastSkill(ai, 2, { x: nx, z: nz });
      return;
    }
    if (ai.cdSkill1 <= 0) {
      combat.actorCastSkill(ai, 1, { x: nx, z: nz });
      return;
    }
    if (ai.weaponId === 'melee_shield' && target.maxPoise > 0 && target.stunTimer <= 0 && dist > 1.8 && NS.utils.prng() < 0.32) {
      combat.actorStartCharge(ai, { x: nx, z: nz });
      return;
    }
    if (target.maxPoise > 0 && target.stunTimer <= 0 && NS.utils.prng() < 0.24) {
      combat.actorStartCharge(ai, { x: nx, z: nz });
      return;
    }
    combat.actorComboAttack(ai, { x: nx, z: nz });
  }

  function autoChooseClassChange(ai) {
    if (!ai) return null;
    var branches = ai.role === 'melee'
      ? ['melee_shield', 'melee_greatsword', 'melee_dualblade']
      : ['ranged_longbow', 'ranged_crossbow', 'ranged_magicbow'];
    return NS.utils.prngPick(branches) || branches[0];
  }

  function autoChooseUpgradeCard(ai, choices) {
    if (!choices || !choices.length) return null;
    var preferred = ai && ai.role === 'melee'
      ? ['poise_breaker', 'atk_up', 'vitality_up', 'revive_haste']
      : ['ranged_reload_mag', 'atk_up', 'charge_fast', 'skill_haste'];
    for (var p = 0; p < preferred.length; p++) {
      for (var i = 0; i < choices.length; i++) {
        if (choices[i].id === preferred[p]) return choices[i].id;
      }
    }
    return choices[0].id;
  }

  function autoChooseStageCard(ai, choices) {
    if (!choices || !choices.length) return null;
    for (var i = 0; i < choices.length; i++) {
      if (choices[i].rarity === 'legendary') return choices[i].id;
    }
    for (var j = 0; j < choices.length; j++) {
      if (ai && choices[j].weaponId === ai.weaponId) return choices[j].id;
    }
    return choices[0].id;
  }

  NS.engine.ai = {
    init: init,
    setMode: setMode,
    toggleMode: toggleMode,
    getMode: getMode,
    getModeLabel: getModeLabel,
    getCompanionStarterWeapon: getCompanionStarterWeapon,
    step: step,
    autoChooseClassChange: autoChooseClassChange,
    autoChooseUpgradeCard: autoChooseUpgradeCard,
    autoChooseStageCard: autoChooseStageCard
  };
})();
