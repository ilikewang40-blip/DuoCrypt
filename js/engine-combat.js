(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-combat.js');
  }

  var _scene = null;
  var _roomTracker = null;
  var _env = null;
  var _aimIndicator = null;
  var _aimArrow = null;
  var _aimCone = null;
  var _aimLineRect = null;
  var _aimRing = null;
  var _rangeCircle = null;
  var _colliderHelpers = [];
  var _coopHandlers = {};
  var _enemySeq = 0;
  var _telegraphSeq = 0;
  var _steerSideCache = {};

  // Exposed alignment & Phase 2.7/2.10 skill/vfx telemetry for smoketest assertions
  var _lastAttackAlign = {
    actorYaw: 0,
    vfxYaw: 0,
    vfxArcDeg: 0,
    aimConeYaw: 0,
    aimLineYaw: 0,
    gsChargeRingCount: 0,
    gsLineLength: 0,
    gsLineWidth: 0,
    shieldShockFired: 0,
    dbBlinkGhosts: 0,
    dbCrossSlashCount: 0,
    lbSkyArrowCount: 0,
    cbTurretThrowDist: 0,
    mbBounceCount: 0,
    mbBounceArrowYawErr: 0,
    mbSoloNovaCount: 0,
    mbChainJumps: 0,
    vfx3dCounts: {
      shield: 0,
      greatsword: 0,
      dualblade: 0,
      longbow: 0,
      crossbow: 0,
      magicbow: 0
    },
    cbLaserCount: 0,
    starfallArrowDirY: [],
    vfxAdditiveCount: 0,
    crescentSlashCount: 0,
    remoteActionSyncCount: 0,
    syncedTelegraphCount: 0,
    mortarShellCount: 0,
    mortarShellPeakY: 0,
    syncedMortarShellCount: 0,
    hitDirX: 0,
    hitDirZ: 1,
    projectileYaw: 0
  };

  function getWeapon(weaponId) {
    return NS.data.weapons[weaponId] || NS.data.weapons.melee_shield;
  }

  function createEmptyMods() {
    return {
      dmgPct: 0,
      chargeDmgPct: 0,
      atkSpeedPct: 0,
      chargeSpeedPct: 0,
      chargeMoveBonus: 0,
      postDodgeCritDmg: 0,
      poisePct: 0,
      potionChargePct: 0,
      reviveSpeedPct: 0,
      cdrPct: 0,
      dodgeCdrPct: 0,
      reloadCdrPct: 0,
      magCapPct: 0,
      hpPct: 0,
      flatHp: 0,
      critChance: 0,
      critDmgBonus: 0,
      moveSpeedPct: 0,
      dmgReduction: 0,
      shieldBonus: 0,
      roomStartShield: 0,
      potionShield: 0,
      goldPct: 0,
      bonusBurnSec: 0,
      bonusSlowSec: 0,
      healOnPoiseBreakPct: 0,
      // Phase 2.7 reworked Magic Bow synergy mods
      bonusBounces: 0,
      vortexRadiusPct: 0,
      vortexPullPct: 0,
      vortexDurationBonus: 0,
      chainJumpsBonus: 0,
      shockVulnBonus: 0,
      soloBounceBonusPct: 0,
      // Phase 3A/3C Meta Talent & Vertical 3-Tier Dual-Build mods
      potionHealPct: 0,
      runStartShield: 0,
      roomStartShieldPct: 0,
      deathDefyOnce: false,
      resonancePct: 0,
      resonanceActive: false,
      reviveInvulnSec: 0,
      startGold: 0,
      shopDiscountPct: 0,
      bonusFreeReroll: 0,
      rarityBoostPct: 0,
      metaLootPct: 0,
      dodgeDistPct: 0,
      pierceBonus: 0,
      statusProcPct: 0,
      overdriveSecBonus: 0,
      shieldBlockDrBonus: 0,
      activeT2Id: null,
      activeT3Id: null,
      shThornsDmg: 0,
      shThornsTauntSec: 0,
      shWaveRadiusPct: 0,
      shAllyShield: 0,
      gsChargePoisePct: 0,
      gsBreakMaxHpPct: 0,
      gsBurnRadiusPct: 0,
      gsInfernoLv: 0,
      dbCritLifestealPct: 0,
      dbBleedDps: 0,
      dbShadowCdrSec: 0,
      lbSniperLv: 0,
      lbStarfallLv: 0,
      cbTurretLv: 0,
      cbTurretMaxCount: 1,
      cbBarrageLv: 0,
      cbExplosiveEvery: 0,
      cbDodgeRestoreSec: 0,
      mbVortexLv: 0,
      mbVortexNovaDmg: 0,
      mbStormLv: 0
    };
  }

  function resolvePlayerSkinForWeapon(weaponId) {
    if (NS.engine.save && NS.engine.save.getEquippedSkinForWeapon) {
      return NS.engine.save.getEquippedSkinForWeapon(weaponId, NS.state.meta);
    }
    var cos = NS.state.meta && NS.state.meta.cosmetics;
    return (cos && cos.equippedByBranch && cos.equippedByBranch[weaponId]) || 'skin_default';
  }

  function isWeaponAuraActive() {
    var meta = NS.state.meta;
    return !!(meta && meta.weaponAuraUnlocked && meta.weaponAuraEnabled);
  }

  function isDuoResonanceCurrentlyActive() {
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (NS.state.run && NS.state.run.resonanceTimer > 0) return true;
    if (p && partner && !p.downed && !partner.downed && !partner.spectating) {
      return NS.utils.dist2D(p.x, p.z, partner.x, partner.z) <= 8.0;
    }
    return false;
  }

  function getMaxAmmoForActor(actor) {
    var w = getWeapon(actor.weaponId);
    if (!w.magSize) return 0;
    var pct = (actor.computedMods && actor.computedMods.magCapPct) || 0;
    return Math.max(1, Math.round(w.magSize * (1 + pct)));
  }

  function recomputeActorMods(actor) {
    if (!actor) return;
    var mods = createEmptyMods();
    var cardsData = NS.data.cards;
    var levelBonus = Math.max(0, (NS.state.run.active ? NS.state.run.sharedLevel : 1) - 1);
    // Phase 2.6 Anti-Inflation Brake: +3% ATK (additive) & +5% Max HP per level
    mods.dmgPct += levelBonus * (NS.config.LEVEL_UP_ATK_PCT || 0.03);
    mods.hpPct += levelBonus * (NS.config.LEVEL_UP_HP_PCT || 0.05);

    // Phase 3C Vertical 3-Tier Weapon-Gated Meta Talent Bonuses (strictly merged into EXISTING additive damage pool!)
    if (actor.isPlayer && NS.data.meta && NS.data.meta.computeMetaBonuses) {
      var metaB = NS.data.meta.computeMetaBonuses(NS.state.meta, actor.weaponId, {
        resonanceActive: isDuoResonanceCurrentlyActive()
      });
      var mKeys = Object.keys(metaB);
      for (var mi = 0; mi < mKeys.length; mi++) {
        var mk = mKeys[mi];
        var mv = metaB[mk];
        if (typeof mv === 'number') {
          if (mk === 'cbTurretMaxCount') mods[mk] = Math.max(mods[mk] || 1, mv);
          else mods[mk] = (mods[mk] || 0) + mv;
        } else {
          mods[mk] = mv;
        }
      }
    } else if (!actor.isPlayer && NS.data.meta && NS.data.meta.computeMetaBonuses) {
      // Common T3 Dual Resonance buffs BOTH teammates when within <= 8m or after poise/elemental combo!
      var pMetaB = NS.data.meta.computeMetaBonuses(NS.state.meta, NS.state.player ? NS.state.player.weaponId : 'melee_shield', {
        resonanceActive: isDuoResonanceCurrentlyActive()
      });
      if (pMetaB.resonanceActive && pMetaB.resonancePct > 0) {
        mods.resonanceActive = true;
        mods.resonancePct = pMetaB.resonancePct;
        mods.dmgPct += pMetaB.resonancePct;
        mods.cdrPct += pMetaB.resonancePct;
      }
    }

    if (cardsData) {
      var uKeys = Object.keys(actor.upgradeCards || {});
      for (var i = 0; i < uKeys.length; i++) {
        var uDef = cardsData.upgradeCards[uKeys[i]];
        var lv = actor.upgradeCards[uKeys[i]] || 0;
        if (!uDef || lv <= 0) continue;
        var pl = uDef.perLevel || {};
        var pKeys = Object.keys(pl);
        for (var pk = 0; pk < pKeys.length; pk++) {
          mods[pKeys[pk]] = (mods[pKeys[pk]] || 0) + pl[pKeys[pk]] * lv;
        }
      }
      for (var s = 0; s < (actor.stageCards || []).length; s++) {
        var sDef = cardsData.stageCards[actor.stageCards[s]];
        if (!sDef || !sDef.mods) continue;
        var sKeys = Object.keys(sDef.mods);
        for (var sk = 0; sk < sKeys.length; sk++) {
          mods[sKeys[sk]] = (mods[sKeys[sk]] || 0) + sDef.mods[sKeys[sk]];
        }
      }
      for (var r = 0; r < (actor.relics || []).length; r++) {
        var rDef = cardsData.relics[actor.relics[r]];
        if (!rDef || !rDef.mods) continue;
        var rKeys = Object.keys(rDef.mods);
        for (var rk = 0; rk < rKeys.length; rk++) {
          mods[rKeys[rk]] = (mods[rKeys[rk]] || 0) + rDef.mods[rKeys[rk]];
        }
      }
    }

    actor.computedMods = mods;
    var w = getWeapon(actor.weaponId);
    var oldMax = actor.maxHp || w.baseHp;
    var newMax = Math.max(50, Math.round(w.baseHp * (1 + (mods.hpPct || 0)) + (mods.flatHp || 0)));
    actor.maxHp = newMax;
    if (newMax > oldMax && !actor.downed && !actor.spectating) {
      actor.hp = Math.min(newMax, actor.hp + (newMax - oldMax));
    } else {
      actor.hp = Math.min(newMax, actor.hp);
    }

    // Sync ranged magazine capacity
    var newMaxAmmo = getMaxAmmoForActor(actor);
    if (newMaxAmmo > 0) {
      var prevMaxAmmo = actor.maxAmmo || 0;
      actor.maxAmmo = newMaxAmmo;
      if (prevMaxAmmo === 0 || actor.ammo > newMaxAmmo) {
        actor.ammo = newMaxAmmo;
      } else if (newMaxAmmo > prevMaxAmmo && !actor.reloading) {
        actor.ammo = Math.min(newMaxAmmo, actor.ammo + (newMaxAmmo - prevMaxAmmo));
      }
    } else {
      actor.maxAmmo = 0;
      actor.ammo = 0;
      actor.reloading = false;
      actor.reloadTimer = 0;
    }
  }

  function createCombatActor(id, weaponId, isPlayer, x, z) {
    var w = getWeapon(weaponId);
    var actor = {
      id: id,
      isPlayer: !!isPlayer,
      slot: isPlayer ? 'P1' : 'P2',
      controlMode: isPlayer ? 'local' : 'ai',
      _remoteMoving: false,
      name: isPlayer ? ((NS.state.meta && NS.state.meta.displayName) || (NS.config && NS.config.DEFAULT_DISPLAY_NAME) || '無名旅人') : 'AI 隊友',
      role: w.role,
      weaponId: w.id,
      x: x || 0,
      y: 0,
      z: z || 0,
      vx: 0,
      vz: 0,
      radius: 0.55,
      facing: 0,
      hp: w.baseHp,
      maxHp: w.baseHp,
      shieldHp: 0,
      shieldTimer: 0,
      potionCharges: isPlayer ? 1 : 2,
      potionProgress: isPlayer ? 50 : 0,
      ammo: w.magSize || 0,
      maxAmmo: w.magSize || 0,
      reloading: false,
      reloadTimer: 0,
      reloadDuration: w.reloadSec || 0,
      timeSinceLastShot: 0,
      gold: 0,
      freeRerollsLeft: 1,
      rerollCount: 0,
      upgradeCards: {},
      stageCards: [],
      relics: [],
      awakenings: [],
      computedMods: createEmptyMods(),
      actionState: 'IDLE',
      comboStep: 0,
      activeComboIdx: 0,
      comboWindowTimer: 0,
      stateTimer: 0,
      stateDuration: 0,
      hitApplied: false,
      burstRemaining: 0,
      burstTimer: 0,
      multiHitsRemaining: 0,
      multiHitTimer: 0,
      invulnTimer: 0,
      hitstopTimer: 0,
      superArmor: false,
      chargeSec: 0,
      chargeRatio: 0,
      chargeNotifiedFull: false,
      chargeTickAccum: 0,
      chargeTargetX: 0,
      chargeTargetZ: 0,
      pendingThrowX: 0,
      pendingThrowZ: 0,
      cdDodge: 0,
      cdSkill1: 0,
      cdSkill2: 0,
      dashDirX: 0,
      dashDirZ: 1,
      dashSpeed: 0,
      pendingAimX: 0,
      pendingAimZ: 1,
      frenzyTimer: 0,
      frenzyGhostAccum: 0,
      overdriveTimer: 0,
      overdriveWasActive: false,
      overdriveAltHand: 0,
      cbShotCounter: 0,
      lightningBuffTimer: 0,
      postDodgeCritBuff: false,
      postDodgeShadowTimer: 0,
      downed: false,
      bleedTimer: 0,
      reviveProgress: 0,
      spectating: false,
      hazardTickAccum: 0,
      inSlowHazard: false,
      aiInput: { moveX: 0, moveZ: 0, aimX: 0, aimZ: 1 },
      stats: {
        dmgDealt: 0,
        dmgTakenBlocked: 0,
        poiseBreaks: 0,
        revives: 0
      },
      rig: null,
      box3: null
    };
    recomputeActorMods(actor);
    return actor;
  }

  function startActorReload(actor, forcedDurationSec) {
    if (!actor || actor.maxAmmo <= 0) return false;
    if (actor.reloading && !forcedDurationSec) return false;
    var w = getWeapon(actor.weaponId);
    var cdr = NS.utils.clamp((actor.computedMods && actor.computedMods.reloadCdrPct) || 0, 0, 0.6);
    actor.reloading = true;
    actor.reloadDuration = forcedDurationSec
      ? Math.max(0.25, forcedDurationSec)
      : Math.max(0.25, (w.reloadSec || 1.0) * (1 - cdr));
    actor.reloadTimer = actor.reloadDuration;
    if (actor.isPlayer && NS.engine.audio) {
      NS.engine.audio.playUiClick();
    }
    return true;
  }

  function consumeActorAmmo(actor, cost) {
    if (!actor || actor.maxAmmo <= 0) return true;
    var w = getWeapon(actor.weaponId);
    // Crossbow E Overdrive grants infinite ammo without reload during buff!
    if (actor.overdriveTimer > 0 && w.skill2 && w.skill2.infiniteAmmo) {
      actor.timeSinceLastShot = 0;
      return true;
    }
    actor.ammo = Math.max(0, actor.ammo - Math.max(1, cost | 0));
    actor.timeSinceLastShot = 0;
    if (actor.ammo <= 0) {
      startActorReload(actor);
    }
    return true;
  }

  function createAimIndicator(THREE) {
    var group = new THREE.Group();
    group.name = 'aimIndicator';
    group.visible = false;

    // Arrow strictly aligned along local +Z so rotation.y = dirToYaw(dx, dz) has 0-deg error (High-Contrast unlit for Direction A!)
    var arrowMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var shaft = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 3.2), arrowMat);
    shaft.rotation.x = -Math.PI * 0.5;
    shaft.position.set(0, 0.055, 1.9);
    var head = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.72, 3), arrowMat);
    head.rotation.x = Math.PI * 0.5;
    head.position.set(0, 0.065, 3.7);
    var arrow = new THREE.Group();
    arrow.add(shaft, head);
    group.add(arrow);

    // Greatsword single 145° ground cone preview (strictly aligned to +Z, zero circle overlap!)
    var gsArc = 145 * (Math.PI / 180);
    var coneMat = new THREE.MeshBasicMaterial({
      color: 0xff7043,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var coneEdgeMat = new THREE.MeshBasicMaterial({
      color: 0xffccbc,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var coneFill = new THREE.Mesh(new THREE.CircleGeometry(5.0, 24, -Math.PI * 0.5 - gsArc * 0.5, gsArc), coneMat);
    coneFill.rotation.x = -Math.PI * 0.5;
    coneFill.position.y = 0.055;
    var coneRim = new THREE.Mesh(new THREE.RingGeometry(4.78, 5.02, 24, 1, -Math.PI * 0.5 - gsArc * 0.5, gsArc), coneEdgeMat);
    coneRim.rotation.x = -Math.PI * 0.5;
    coneRim.position.y = 0.065;
    var coneGroup = new THREE.Group();
    coneGroup.add(coneFill, coneRim);
    coneGroup.visible = false;
    group.add(coneGroup);

    // Sword & Shield straight rectangular charge track (NO cone! aligned strictly along +Z)
    var lineFillMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var lineEdgeMat = new THREE.MeshBasicMaterial({
      color: 0xfff59d,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var lineLen = 3.4;
    var lineWid = 1.4;
    var lineFill = new THREE.Mesh(new THREE.PlaneGeometry(lineWid, lineLen), lineFillMat);
    lineFill.rotation.x = -Math.PI * 0.5;
    lineFill.position.set(0, 0.055, lineLen * 0.5);
    var lineBorderL = new THREE.Mesh(new THREE.PlaneGeometry(0.11, lineLen), lineEdgeMat);
    lineBorderL.rotation.x = -Math.PI * 0.5;
    lineBorderL.position.set(-lineWid * 0.5, 0.065, lineLen * 0.5);
    var lineBorderR = new THREE.Mesh(new THREE.PlaneGeometry(0.11, lineLen), lineEdgeMat);
    lineBorderR.rotation.x = -Math.PI * 0.5;
    lineBorderR.position.set(lineWid * 0.5, 0.065, lineLen * 0.5);
    var lineTip = new THREE.Mesh(new THREE.PlaneGeometry(lineWid + 0.12, 0.18), lineEdgeMat);
    lineTip.rotation.x = -Math.PI * 0.5;
    lineTip.position.set(0, 0.065, lineLen);
    var lineRectGroup = new THREE.Group();
    lineRectGroup.add(lineFill, lineBorderL, lineBorderR, lineTip);
    lineRectGroup.visible = false;
    group.add(lineRectGroup);

    // Landing circle preview (Crossbow Q throw target within 5.0m)
    var ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd740,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1.06, 28), ringMat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.y = 0.065;
    ring.visible = false;
    group.add(ring);

    // Crisp unlit ranged effective range / Crossbow 5m throw radius circle (legible on moody dark stone!)
    var rangeMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var rangeRing = new THREE.Mesh(new THREE.RingGeometry(0.985, 1.0, 56), rangeMat);
    rangeRing.rotation.x = -Math.PI * 0.5;
    rangeRing.position.y = 0.04;
    rangeRing.visible = false;
    group.add(rangeRing);

    _aimIndicator = group;
    _aimArrow = arrow;
    _aimCone = coneGroup;
    _aimLineRect = lineRectGroup;
    _aimRing = ring;
    _rangeCircle = rangeRing;
    _scene.add(group);
  }

  function currentArenaRadius() {
    return NS.state.run.active ? NS.config.DUNGEON_ARENA_RADIUS : NS.config.ARENA_RADIUS;
  }

  // ==================== 1:1 SOLID OBSTACLE PHYSICS, OPTION A COVER & TANGENT STEERING ====================

  function resolveCircleAgainstObstacles(x, z, radius) {
    var obstacles = NS.state.obstacles || [];
    var r = radius || 0.55;
    var maxArenaR = currentArenaRadius() - r;

    for (var pass = 0; pass < 3; pass++) {
      for (var i = 0; i < obstacles.length; i++) {
        var obs = obstacles[i];
        if (obs.shape === 'cylinder') {
          var cdx = x - obs.cx;
          var cdz = z - obs.cz;
          var minDist = obs.radius + r;
          var distSq = cdx * cdx + cdz * cdz;
          if (distSq < minDist * minDist) {
            if (distSq > 1e-8) {
              var cd = Math.sqrt(distSq);
              x = obs.cx + (cdx / cd) * minDist;
              z = obs.cz + (cdz / cd) * minDist;
            } else {
              x = obs.cx + minDist;
            }
          }
        } else if (obs.shape === 'box') {
          var closestX = NS.utils.clamp(x, obs.minX, obs.maxX);
          var closestZ = NS.utils.clamp(z, obs.minZ, obs.maxZ);
          var bdx = x - closestX;
          var bdz = z - closestZ;
          var bDistSq = bdx * bdx + bdz * bdz;
          if (bDistSq < r * r) {
            if (bDistSq > 1e-8) {
              var bd = Math.sqrt(bDistSq);
              var push = r - bd;
              x += (bdx / bd) * push;
              z += (bdz / bd) * push;
            } else {
              var dLeft = x - obs.minX;
              var dRight = obs.maxX - x;
              var dTop = z - obs.minZ;
              var dBot = obs.maxZ - z;
              var minFace = Math.min(dLeft, dRight, dTop, dBot);
              if (minFace === dLeft) x = obs.minX - r;
              else if (minFace === dRight) x = obs.maxX + r;
              else if (minFace === dTop) z = obs.minZ - r;
              else z = obs.maxZ + r;
            }
          }
        }
      }

      var dOrig = Math.sqrt(x * x + z * z);
      if (dOrig > maxArenaR && dOrig > 0.0001) {
        x = (x / dOrig) * maxArenaR;
        z = (z / dOrig) * maxArenaR;
      }
    }

    return { x: x, z: z };
  }

  function getMaxObstaclePenetration(x, z, radius) {
    var obstacles = NS.state.obstacles || [];
    var r = radius || 0.55;
    var maxPen = 0;
    for (var i = 0; i < obstacles.length; i++) {
      var obs = obstacles[i];
      var pen = 0;
      if (obs.shape === 'cylinder') {
        var d = NS.utils.dist2D(x, z, obs.cx, obs.cz);
        pen = (obs.radius + r) - d;
      } else if (obs.shape === 'box') {
        var cx = NS.utils.clamp(x, obs.minX, obs.maxX);
        var cz = NS.utils.clamp(z, obs.minZ, obs.maxZ);
        var bdx = x - cx;
        var bdz = z - cz;
        var bd = Math.sqrt(bdx * bdx + bdz * bdz);
        if (bd > 1e-6) {
          pen = r - bd;
        } else {
          pen = Math.min(x - obs.minX, obs.maxX - x, z - obs.minZ, obs.maxZ - z) + r;
        }
      }
      if (pen > maxPen) maxPen = pen;
    }
    return maxPen;
  }

  function findClearPosition(x, z, radius) {
    var r = radius || 0.55;
    var clamped = resolveCircleAgainstObstacles(x, z, r + 0.04);
    if (getMaxObstaclePenetration(clamped.x, clamped.z, r) <= 0.005) {
      return clamped;
    }
    var rings = [0.9, 1.8, 2.7, 3.6, 4.6];
    for (var ri = 0; ri < rings.length; ri++) {
      var dist = rings[ri];
      for (var ai = 0; ai < 16; ai++) {
        var ang = (ai / 16) * Math.PI * 2;
        var cand = resolveCircleAgainstObstacles(x + Math.cos(ang) * dist, z + Math.sin(ang) * dist, r + 0.04);
        if (getMaxObstaclePenetration(cand.x, cand.z, r) <= 0.005) {
          return cand;
        }
      }
    }
    return resolveCircleAgainstObstacles(0, 0, r + 0.04);
  }

  function segmentIntersectsObstacle(x1, z1, x2, z2, obs, pad) {
    var p = pad || 0;
    var dx = x2 - x1;
    var dz = z2 - z1;
    if (obs.shape === 'cylinder') {
      var R = obs.radius + p;
      var fx = x1 - obs.cx;
      var fz = z1 - obs.cz;
      var a = dx * dx + dz * dz;
      var c = fx * fx + fz * fz - R * R;
      if (c <= 0) return 0;
      if (a < 1e-8) return -1;
      var b = fx * dx + fz * dz;
      var disc = b * b - a * c;
      if (disc < 0) return -1;
      var t = (-b - Math.sqrt(disc)) / a;
      return (t >= 0 && t <= 1) ? t : -1;
    }
    if (obs.shape === 'box') {
      var minX = obs.minX - p;
      var maxX = obs.maxX + p;
      var minZ = obs.minZ - p;
      var maxZ = obs.maxZ + p;
      var tmin = 0;
      var tmax = 1;
      if (Math.abs(dx) < 1e-8) {
        if (x1 < minX || x1 > maxX) return -1;
      } else {
        var invX = 1 / dx;
        var tx1 = (minX - x1) * invX;
        var tx2 = (maxX - x1) * invX;
        if (tx1 > tx2) { var tmpX = tx1; tx1 = tx2; tx2 = tmpX; }
        if (tx1 > tmin) tmin = tx1;
        if (tx2 < tmax) tmax = tx2;
        if (tmin > tmax) return -1;
      }
      if (Math.abs(dz) < 1e-8) {
        if (z1 < minZ || z1 > maxZ) return -1;
      } else {
        var invZ = 1 / dz;
        var tz1 = (minZ - z1) * invZ;
        var tz2 = (maxZ - z1) * invZ;
        if (tz1 > tz2) { var tmpZ = tz1; tz1 = tz2; tz2 = tmpZ; }
        if (tz1 > tmin) tmin = tz1;
        if (tz2 < tmax) tmax = tz2;
        if (tmin > tmax) return -1;
      }
      return (tmin <= tmax && tmax >= 0 && tmin <= 1) ? Math.max(0, tmin) : -1;
    }
    return -1;
  }

  function segmentHitsObstacleList(x1, z1, x2, z2, pad, tallOnly) {
    var obstacles = NS.state.obstacles || [];
    var bestT = 2;
    var bestObs = null;
    for (var i = 0; i < obstacles.length; i++) {
      var obs = obstacles[i];
      if (tallOnly && obs.cover !== 'tall') continue;
      var t = segmentIntersectsObstacle(x1, z1, x2, z2, obs, pad);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestObs = obs;
      }
    }
    if (!bestObs) return null;
    return {
      obstacle: bestObs,
      t: bestT,
      hitX: x1 + (x2 - x1) * bestT,
      hitZ: z1 + (z2 - z1) * bestT
    };
  }

  // Option A Cover: horizontal projectiles blocked ONLY by tall obstacles (fly cleanly over low ones!)
  function segmentHitsTallObstacle(x1, z1, x2, z2, pad) {
    return segmentHitsObstacleList(x1, z1, x2, z2, pad !== undefined ? pad : 0.08, true);
  }

  function hasLineOfSight(x1, z1, x2, z2) {
    return !segmentHitsObstacleList(x1, z1, x2, z2, 0.05, true);
  }

  function hashEntitySign(key) {
    var str = String(key || 'e');
    var h = 0;
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return (h & 1) === 0 ? 1 : -1;
  }

  // Tangent obstacle-avoidance steering for mobs & AI partner so they smoothly flank pillars/springs/stalls
  function steerMoveDir(x, z, radius, dirX, dirZ, targetX, targetZ, entityKey) {
    var len = Math.sqrt(dirX * dirX + dirZ * dirZ);
    if (len < 0.005) return { x: 0, z: 0 };
    var nx = dirX / len;
    var nz = dirZ / len;
    var obstacles = NS.state.obstacles || [];
    if (!obstacles.length) return { x: nx, z: nz };

    var distToTarget = (targetX !== undefined && targetZ !== undefined)
      ? NS.utils.dist2D(x, z, targetX, targetZ)
      : 3.0;
    var lookDist = NS.utils.clamp(distToTarget, 1.15, 2.75);
    var pad = (radius || 0.55) + 0.14;
    var hit = segmentHitsObstacleList(x, z, x + nx * lookDist, z + nz * lookDist, pad, false);
    if (!hit) {
      if (entityKey && _steerSideCache[entityKey]) delete _steerSideCache[entityKey];
      return { x: nx, z: nz };
    }

    var obs = hit.obstacle;
    var toX = obs.cx - x;
    var toZ = obs.cz - z;
    var toLen = Math.sqrt(toX * toX + toZ * toZ) || 1;
    var ux = toX / toLen;
    var uz = toZ / toLen;

    // Two tangents around obstacle center
    var cands = [
      { sign: 1, tx: -uz, tz: ux },
      { sign: -1, tx: uz, tz: -ux }
    ];
    var cached = entityKey ? _steerSideCache[entityKey] : null;
    var arenaLim = currentArenaRadius() - (radius || 0.55) - 0.55;
    var bestCand = null;
    var bestScore = -Infinity;

    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      // Blend tangent strongly with slight forward push so entity smoothly orbits past the obstacle
      var bx = c.tx * 0.90 + nx * 0.28;
      var bz = c.tz * 0.90 + nz * 0.28;
      var bLen = Math.sqrt(bx * bx + bz * bz) || 1;
      bx /= bLen;
      bz /= bLen;

      var probeX = x + bx * 1.45;
      var probeZ = z + bz * 1.45;
      var score = 0;
      if (Math.sqrt(probeX * probeX + probeZ * probeZ) > arenaLim) score -= 4.0;
      if (segmentHitsObstacleList(x, z, probeX, probeZ, (radius || 0.55) + 0.06, false)) score -= 2.5;
      if (targetX !== undefined && targetZ !== undefined) {
        score -= NS.utils.dist2D(probeX, probeZ, targetX, targetZ) * 0.45;
      }
      if (cached && cached.obsId === obs.id && cached.sign === c.sign) score += 1.25;
      if (c.sign === hashEntitySign(entityKey)) score += 0.12;

      if (score > bestScore) {
        bestScore = score;
        bestCand = { sign: c.sign, x: bx, z: bz };
      }
    }

    if (entityKey && bestCand) {
      _steerSideCache[entityKey] = { obsId: obs.id, sign: bestCand.sign };
    }
    return bestCand ? { x: bestCand.x, z: bestCand.z } : { x: nx, z: nz };
  }

  function cleanupCurrentRoom() {
    setShowColliders(false);
    if (_roomTracker) {
      _roomTracker.disposeAll();
      _roomTracker = null;
    }
    _env = null;
    _steerSideCache = {};
    NS.state.obstacles = [];
    _enemySeq = 0;
    NS.state.enemies = [];
    NS.state.projectiles = [];
    NS.state.summons = [];
    NS.state.vfx = [];
    NS.state.hazards = [];
    NS.state.lavaVents = [];
    NS.state.telegraphs = [];
    NS.state.groundRelics = [];
  }

  function initRoomLavaVents(slots) {
    NS.state.lavaVents = [];
    if (!slots || !slots.length || !_scene || !NS.engine.rig || !NS.engine.rig.createLavaVentVisual) return;
    var THREE = window.THREE;
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      var tType = s.trapType || 'fissure_vent';
      var shape = s.shape || ((tType === 'steam_jet' || tType === 'radial_channel') ? 'rect' : 'circle');
      var vis = NS.engine.rig.createLavaVentVisual(THREE, _roomTracker, s.x, s.z, s.r || 2.15, s);
      _scene.add(vis.group);
      var hasGrp = (s.syncGroup !== undefined);
      var initCd = hasGrp
        ? (s.syncGroup === 0 ? 1.8 : 5.2)
        : (2.4 + i * 1.35 + NS.utils.prng() * 1.1);
      var cdDur = hasGrp ? 4.4 : (4.8 + (i % 2) * 1.1);
      NS.state.lavaVents.push({
        id: 'lv_' + i,
        trapType: tType,
        shape: shape,
        x: s.x,
        z: s.z,
        radius: s.r || 2.15,
        length: s.length || (tType === 'steam_jet' ? 9.6 : (tType === 'radial_channel' ? 8.4 : 0)),
        width: s.width || (tType === 'steam_jet' ? 2.2 : (tType === 'radial_channel' ? 1.85 : 0)),
        facing: s.facing || 0,
        syncGroup: s.syncGroup,
        phase: 'idle', // 'idle' | 'warn' | 'erupt'
        timer: initCd,
        phaseDur: initCd,
        warnDur: tType === 'steam_jet' ? 1.7 : 2.0,
        eruptDur: tType === 'steam_jet' ? 1.5 : 1.2,
        cooldownDur: cdDur,
        tickAccum: 0,
        dmgPerTick: tType === 'steam_jet' ? 20 : 22,
        visual: vis
      });
    }
  }

  function isActorInsideCh2Trap(v, ac) {
    if (!v || !ac) return false;
    if (v.shape === 'rect') {
      var vDir = NS.utils.yawToDir(v.facing || 0);
      var rx = ac.x - v.x;
      var rz = ac.z - v.z;
      var along = rx * vDir.x + rz * vDir.z;
      var perp = Math.abs(rx * (-vDir.z) + rz * vDir.x);
      return along >= -0.25 && along <= (v.length || 8.4) + (ac.radius || 0.5) && perp <= (v.width || 2.0) * 0.5 + (ac.radius || 0.5) * 0.65;
    }
    return NS.utils.dist2D(ac.x, ac.z, v.x, v.z) <= (v.radius || 2.15) + (ac.radius || 0.5) * 0.65;
  }

  function accelerateRoomLavaVents(shaveSec) {
    var vents = NS.state.lavaVents || [];
    for (var i = 0; i < vents.length; i++) {
      var v = vents[i];
      if (v && v.phase === 'idle') {
        v.timer = Math.max(0.15, v.timer - (shaveSec || 2.0));
      }
    }
  }

  function spawnTemporaryLavaPool(x, z, radius, duration, dps) {
    if (!_scene || !_roomTracker) return null;
    var THREE = window.THREE;
    var r = radius || 2.5;
    var grp = new THREE.Group();
    grp.position.set(x, 0, z);
    var glowTex = NS.engine.rig.getSoftVfxTexture(THREE, 'vfx_soft_glow', _roomTracker);
    var disc = new THREE.Mesh(
      _roomTracker.getSharedGeo('lp_disc_' + Math.round(r * 10), function () { return new THREE.CircleGeometry(r, 24); }),
      new THREE.MeshBasicMaterial({
        map: glowTex,
        color: 0xff5722,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    disc.rotation.x = -Math.PI * 0.5;
    disc.position.y = 0.032;
    var rim = new THREE.Mesh(
      _roomTracker.getSharedGeo('lp_rim_' + Math.round(r * 10), function () { return new THREE.RingGeometry(r * 0.86, r * 1.0, 24); }),
      new THREE.MeshBasicMaterial({
        color: 0xffb74d,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    rim.rotation.x = -Math.PI * 0.5;
    rim.position.y = 0.042;
    grp.add(disc, rim);
    _scene.add(grp);
    _roomTracker.track(grp);
    var hz = {
      type: 'lava_pool',
      playerOnly: true,
      isLavaHazard: true,
      x: x,
      z: z,
      radius: r,
      slowFactor: 1.0,
      dps: dps || 14,
      ttl: duration || 4.0,
      maxTtl: duration || 4.0,
      mesh: grp
    };
    NS.state.hazards.push(hz);
    return hz;
  }

  function spawnMortarShell(opts) {
    if (!_scene || !_roomTracker || !opts) return null;
    var THREE = window.THREE;
    var sx = opts.startX !== undefined ? opts.startX : 0;
    var sy = opts.startY !== undefined ? opts.startY : 1.9;
    var sz = opts.startZ !== undefined ? opts.startZ : 0;
    var tx = opts.targetX !== undefined ? opts.targetX : sx;
    var tz = opts.targetZ !== undefined ? opts.targetZ : sz;
    var dur = Math.max(0.25, opts.duration || 1.40);
    var peakY = NS.utils.clamp(opts.peakY || 5.2, 3.8, 6.8);
    var elapsed = Math.max(0, opts.elapsed || 0);

    var grp = new THREE.Group();
    var shellGeo = _roomTracker.getSharedGeo('mortar_shell_outer', function () { return new THREE.DodecahedronGeometry(0.34, 0); });
    var shellMat = new THREE.MeshStandardMaterial({
      color: 0x261a18,
      emissive: 0xff4500,
      emissiveIntensity: 0.78,
      roughness: 0.62,
      metalness: 0.35
    });
    var outerRock = new THREE.Mesh(shellGeo, shellMat);
    grp.add(outerRock);

    var coreGeo = _roomTracker.getSharedGeo('mortar_shell_core', function () { return new THREE.SphereGeometry(0.25, 10, 8); });
    var coreMat = new THREE.MeshBasicMaterial({ color: 0xffb74d });
    var innerCore = new THREE.Mesh(coreGeo, coreMat);
    grp.add(innerCore);

    var glowTex = NS.engine.rig && NS.engine.rig.getSoftVfxTexture
      ? NS.engine.rig.getSoftVfxTexture(THREE, 'vfx_soft_glow', _roomTracker)
      : null;
    var haloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xff6b1a,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var halo = new THREE.Sprite(haloMat);
    halo.scale.set(1.45, 1.45, 1);
    grp.add(halo);

    var u0 = NS.utils.clamp(elapsed / dur, 0, 1);
    var ix = NS.utils.lerp(sx, tx, u0);
    var iz = NS.utils.lerp(sz, tz, u0);
    var iy = NS.utils.lerp(sy, 0.24, u0) + 4 * peakY * u0 * (1 - u0);
    grp.position.set(ix, iy, iz);
    _scene.add(grp);
    _roomTracker.track(grp);

    var shellRec = {
      kind: 'mortar_shell',
      startX: sx,
      startY: sy,
      startZ: sz,
      targetX: tx,
      targetZ: tz,
      x: ix,
      y: iy,
      z: iz,
      peakY: peakY,
      maxPeakReached: iy,
      flightSec: dur,
      elapsed: elapsed,
      timer: dur + 0.25,
      sparkAccum: 0,
      mesh: grp
    };
    NS.state.summons.push(shellRec);
    _lastAttackAlign.mortarShellCount = (_lastAttackAlign.mortarShellCount || 0) + 1;
    _lastAttackAlign.mortarShellPeakY = Math.max(_lastAttackAlign.mortarShellPeakY || 0, peakY);
    return shellRec;
  }

  function stepLavaVents(dt) {
    var vents = NS.state.lavaVents || [];
    if (!vents.length) return;
    var net = NS.engine.net;
    var isAuth = !net || !net.isCoopActive() || net.isHost();

    // Count active furnace_core units to accelerate Ch2 Boss arena lava vents!
    var liveCores = 0;
    for (var ei = 0; ei < NS.state.enemies.length; ei++) {
      if (NS.state.enemies[ei].defId === 'furnace_core' && NS.state.enemies[ei].hp > 0) liveCores += 1;
    }
    var cdSpeedMult = 1.0 + liveCores * 0.45;

    for (var i = 0; i < vents.length; i++) {
      var v = vents[i];
      if (!v) continue;
      if (isAuth) {
        if (v.phase === 'idle') {
          v.timer -= dt * cdSpeedMult;
          if (v.timer <= 0) {
            v.phase = 'warn';
            v.phaseDur = v.warnDur || 2.0;
            v.timer = v.phaseDur;
            if (v.trapType === 'steam_jet' && NS.engine.audio && NS.engine.audio.playSteamJet) {
              NS.engine.audio.playSteamJet(true);
            }
            if (net && net.isCoopActive() && net.isHost() && net.pushStateSyncNow) net.pushStateSyncNow();
          }
        } else if (v.phase === 'warn') {
          v.timer -= dt;
          if (v.timer <= 0) {
            v.phase = 'erupt';
            v.phaseDur = v.eruptDur || 1.2;
            v.timer = v.phaseDur;
            v.tickAccum = 0.45; // Immediate damage check upon eruption!
            if (v.trapType === 'steam_jet') {
              if (NS.engine.audio && NS.engine.audio.playSteamJet) NS.engine.audio.playSteamJet(false);
            } else {
              if (v.shape !== 'rect') {
                spawnVfxMesh('ring', { x: v.x, z: v.z, color: 0xff6b1a, targetRadius: v.radius * 1.12, life: 0.36 });
              }
              if (NS.engine.audio) NS.engine.audio.playWarning();
            }
            if (net && net.isCoopActive() && net.isHost() && net.pushStateSyncNow) net.pushStateSyncNow();
          }
        } else if (v.phase === 'erupt') {
          v.timer -= dt;
          v.tickAccum += dt;
          if (v.tickAccum >= 0.45) {
            v.tickAccum = 0;
            // STRICTLY PLAYER-ONLY DAMAGE: ALL Ch2 traps (fissures, surges, anvil shocks, linear steam jets, radial channels) NEVER damage enemies or Boss!
            var party = [NS.state.player, NS.state.partner];
            for (var pi = 0; pi < party.length; pi++) {
              var ac = party[pi];
              if (!ac || ac.downed || ac.spectating) continue;
              if (isActorInsideCh2Trap(v, ac)) {
                applyDamageToActor(ac, v.dmgPerTick || 22, { isLavaHazard: true });
              }
            }
          }
          if (v.timer <= 0) {
            v.phase = 'idle';
            v.phaseDur = (v.syncGroup !== undefined) ? (v.cooldownDur || 4.4) : ((v.cooldownDur || 5.0) + NS.utils.prng() * 1.2);
            v.timer = v.phaseDur;
          }
        }
      } else {
        // Guest interpolates local countdown smoothly between 10Hz Host STATE_SYNC packets
        v.timer = Math.max(0, v.timer - dt);
      }

      if (v.visual && v.visual.setPhase) {
        var prog = 1 - NS.utils.clamp(v.timer / Math.max(0.05, v.phaseDur || 1), 0, 1);
        v.visual.setPhase(v.phase, prog);
      }
    }
  }

  function vfxGeo(key, builderFn) {
    return _roomTracker ? _roomTracker.getSharedGeo(key, builderFn) : builderFn();
  }

  function vfxTex(kind) {
    return NS.engine.rig.getSoftVfxTexture(window.THREE, kind, _roomTracker);
  }

  function addSoftSprite(parent, texKind, colorHex, opacity, sx, sy, x, y, z, fadeMats, additive) {
    var THREE = window.THREE;
    var mat = new THREE.SpriteMaterial({
      map: vfxTex(texKind),
      color: colorHex !== undefined ? colorHex : 0xffffff,
      transparent: true,
      opacity: opacity !== undefined ? opacity : 0.90,
      blending: additive === false ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
      fog: false
    });
    if (additive !== false) _lastAttackAlign.vfxAdditiveCount += 1;
    if (fadeMats) fadeMats.push(mat);
    var sp = new THREE.Sprite(mat);
    sp.scale.set(sx || 1, sy !== undefined ? sy : (sx || 1), 1);
    sp.position.set(x || 0, y || 0, z || 0);
    if (parent) parent.add(sp);
    return sp;
  }

  function spawnRockBurst(x, z, count, opts) {
    var o = opts || {};
    var n = count || 6;
    var sideDirX = o.dirX || 0;
    var sideDirZ = o.dirZ || 1;
    var perpX = -sideDirZ;
    var perpZ = sideDirX;
    for (var i = 0; i < n; i++) {
      var ang = (i / n) * Math.PI * 2 + NS.utils.prng() * 0.65;
      var spd = (o.speed || 3.4) * (0.65 + NS.utils.prng() * 0.7);
      var vx = o.lineMode
        ? (perpX * (i % 2 === 0 ? 1 : -1) * (1.8 + NS.utils.prng() * 2.4) + sideDirX * (0.4 + NS.utils.prng() * 1.6))
        : (Math.cos(ang) * spd);
      var vz = o.lineMode
        ? (perpZ * (i % 2 === 0 ? 1 : -1) * (1.8 + NS.utils.prng() * 2.4) + sideDirZ * (0.4 + NS.utils.prng() * 1.6))
        : (Math.sin(ang) * spd);
      var along = o.lineMode ? (0.7 + (i / Math.max(1, n)) * (o.length || 3.6)) : 0;
      spawnVfxMesh('rock_chunk', {
        x: x + (o.lineMode ? sideDirX * along + perpX * (NS.utils.prng() - 0.5) * 0.7 : Math.cos(ang) * 0.45),
        y: 0.28 + NS.utils.prng() * 0.25,
        z: z + (o.lineMode ? sideDirZ * along + perpZ * (NS.utils.prng() - 0.5) * 0.7 : Math.sin(ang) * 0.45),
        vx: vx,
        vy: (o.upSpeed || 4.8) + NS.utils.prng() * 2.4,
        vz: vz,
        gravity: -16.5,
        color: o.color !== undefined ? o.color : 0x524c46,
        scale: 0.65 + NS.utils.prng() * 0.65,
        life: 0.52 + NS.utils.prng() * 0.22
      });
    }
  }

  function spawnSparkSpray(x, y, z, count, opts) {
    var o = opts || {};
    var n = count || 8;
    for (var i = 0; i < n; i++) {
      var ang = (i / n) * Math.PI * 2 + NS.utils.prng() * 0.55;
      var spd = (o.speed || 4.5) * (0.6 + NS.utils.prng() * 0.85);
      spawnVfxMesh(o.type || 'lava_spark', {
        x: x + Math.cos(ang) * 0.25,
        y: y + NS.utils.prng() * 0.35,
        z: z + Math.sin(ang) * 0.25,
        vx: Math.cos(ang) * spd,
        vy: (o.upSpeed || 5.2) + NS.utils.prng() * 3.2,
        vz: Math.sin(ang) * spd,
        gravity: o.gravity !== undefined ? o.gravity : -14.5,
        color: o.color !== undefined ? o.color : 0xffc864,
        radius: o.radius || 0.28,
        life: (o.life || 0.44) * (0.75 + NS.utils.prng() * 0.45)
      });
    }
  }

  // FIXED 0-DEGREE ERROR + PHASE 2.11 SOFT-EDGE ADDITIVE FAKE-BLOOM VFX BUILDER (ZERO solid cones / ZERO legacy lasers / ZERO leak!)
  function spawnVfxMesh(type, opts) {
    var THREE = window.THREE;
    if (!_scene || !THREE) return null;
    var o = opts || {};
    var color = o.color !== undefined ? o.color : 0xf5c542;
    var rootObj;
    var fadeMats = [];
    var baseOpacity = o.opacity !== undefined ? o.opacity : 0.90;
    var scaleMode = 'uniform';
    var vx = o.vx || 0;
    var vy = o.vy || 0;
    var vz = o.vz || 0;
    var gravity = o.gravity || 0;
    var rotX = o.rotX || 0;
    var rotY = o.rotY || 0;
    var rotZ = o.rotZ || 0;
    var stickAtY = o.stickAtY !== undefined ? o.stickAtY : null;
    var onGroundBounce = !!o.onGroundBounce;
    var onLandBurst = o.onLandBurst || null;

    if (type === 'slash' || type === 'crescent_slash') {
      // Phase 3B.3: Weapon-Height Layered 3D Additive Crescent Blade Arc (tapered razor tips + bright leading core + zero texture bloat!)
      var arc = o.arc || 2.25;
      var rad = o.radius || 2.6;
      var bandW = o.bandWidth || Math.max(0.55, rad * 0.44);
      var sweepDir = o.sweepDir === -1 ? -1 : 1;
      var cKey = 'cresc_' + Math.round(rad * 10) + '_' + Math.round(arc * 100) + '_' + Math.round(bandW * 100) + '_' + (sweepDir < 0 ? 'r' : 'f');
      function buildCrescentGeo(outerR, maxW, spanArc, dirSign) {
        var segs = 22;
        var pos = new Float32Array((segs + 1) * 2 * 3);
        var uvs = new Float32Array((segs + 1) * 2 * 2);
        var idx = [];
        for (var ci = 0; ci <= segs; ci++) {
          var u = ci / segs;
          var ang = (u - 0.5) * spanArc * dirSign;
          var taper = Math.pow(Math.sin(u * Math.PI), 0.72);
          var innerR = Math.max(0.28, outerR - maxW * taper);
          var sA = Math.sin(ang);
          var cA = Math.cos(ang);
          var vi = ci * 6;
          pos[vi] = sA * innerR;
          pos[vi + 1] = 0;
          pos[vi + 2] = cA * innerR;
          pos[vi + 3] = sA * outerR;
          pos[vi + 4] = 0;
          pos[vi + 5] = cA * outerR;
          var ui = ci * 4;
          // Map vfx_trail_grad so head (v=0) aligns near leading edge u=1 and tail fades smoothly toward u=0!
          var vTrail = 1 - u;
          uvs[ui] = 0.08;
          uvs[ui + 1] = vTrail;
          uvs[ui + 2] = 0.50;
          uvs[ui + 3] = vTrail;
          if (ci < segs) {
            var a0 = ci * 2;
            idx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2);
          }
        }
        var g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        g.setIndex(idx);
        return g;
      }
      var outerGeo = vfxGeo(cKey + '_o', function () { return buildCrescentGeo(rad, bandW, arc, sweepDir); });
      var coreGeo = vfxGeo(cKey + '_c', function () { return buildCrescentGeo(rad * 1.01, bandW * 0.34, arc * 0.94, sweepDir); });
      var outerMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'),
        color: color,
        transparent: true,
        opacity: o.opacity !== undefined ? o.opacity : 0.86,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      var coreMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'),
        color: o.coreColor !== undefined ? o.coreColor : 0xfffbeb,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      _lastAttackAlign.crescentSlashCount = (_lastAttackAlign.crescentSlashCount || 0) + 1;
      fadeMats.push(outerMat, coreMat);

      var tiltGrp = new THREE.Group();
      var outerMesh = new THREE.Mesh(outerGeo, outerMat);
      var coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.position.y = 0.018;
      tiltGrp.add(outerMesh, coreMesh);
      if (o.doubleX) {
        var xMeshA = new THREE.Mesh(outerGeo, outerMat);
        var xCoreA = new THREE.Mesh(coreGeo, coreMat);
        xMeshA.rotation.z = o.tiltZ || 0.56;
        xCoreA.rotation.z = o.tiltZ || 0.56;
        var xMeshB = new THREE.Mesh(outerGeo, outerMat);
        var xCoreB = new THREE.Mesh(coreGeo, coreMat);
        xMeshB.rotation.z = -(o.tiltZ || 0.56);
        xCoreB.rotation.z = -(o.tiltZ || 0.56);
        tiltGrp.remove(outerMesh, coreMesh);
        tiltGrp.add(xMeshA, xCoreA, xMeshB, xCoreB);
      } else {
        tiltGrp.rotation.set(o.tiltX || 0, 0, o.tiltZ || 0);
      }
      rootObj = new THREE.Group();
      rootObj.add(tiltGrp);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 1.06, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      if (o.spinSpeed) rotY = o.spinSpeed;
      scaleMode = 'none';
      _lastAttackAlign.vfxYaw = rootObj.rotation.y;
      _lastAttackAlign.vfxArcDeg = arc * (180 / Math.PI);
    } else if (type === 'ring') {
      // Softened hairline expanding additive pulse ring (replaces chunky thick solid rings!)
      var rGeo = vfxGeo('vfxRingFine', function () { return new THREE.RingGeometry(0.46, 0.52, 32); });
      var rMat = new THREE.MeshBasicMaterial({
        color: color,
        transparent: true,
        opacity: o.opacity !== undefined ? o.opacity : 0.68,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(rMat);
      rootObj = new THREE.Mesh(rGeo, rMat);
      rootObj.rotation.x = -Math.PI * 0.5;
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 0.08, o.z || 0);
      scaleMode = 'ring';
    } else if (type === 'shield_charge_cone') {
      // Sword & Shield Charge: Additive golden shockwave shell + forward soft bloom
      _lastAttackAlign.vfx3dCounts.shield += 1;
      var coneOuterGeo = vfxGeo('sh_cone_out', function () { return new THREE.ConeGeometry(1.06, 2.25, 14, 1, true); });
      var cOutMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: color, transparent: true, opacity: 0.65,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(cOutMat);
      var cOut = new THREE.Mesh(coneOuterGeo, cOutMat);
      cOut.rotation.x = Math.PI * 0.5;
      cOut.position.z = 1.15;
      rootObj = new THREE.Group();
      rootObj.add(cOut);
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xffe082, 0.78, 2.2, 2.2, 0, 0, 1.35, fadeMats);
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xfffde7, 0.88, 1.5, 1.5, 0, 0, 1.55, fadeMats);
      rootObj.position.set(o.x || 0, 0.96, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      rotZ = 7.5;
    } else if (type === 'holy_cross_fissure') {
      // Sword & Shield Q: Additive glowing cross-shaped holy light blades + Fake Bloom core
      _lastAttackAlign.vfx3dCounts.shield += 1;
      var hcRad = o.radius || 3.4;
      var hcPlaneGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var hcGlowMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_soft_glow'), color: color, transparent: true, opacity: 0.76,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var hcCoreMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_impact_cross'), color: 0xfffde7, transparent: true, opacity: 0.94,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      fadeMats.push(hcGlowMat, hcCoreMat);
      rootObj = new THREE.Group();
      var baseDecal = new THREE.Mesh(hcPlaneGeo, hcCoreMat);
      baseDecal.rotation.x = -Math.PI * 0.5;
      baseDecal.scale.set(hcRad * 1.9, hcRad * 1.9, 1);
      baseDecal.position.y = 0.09;
      var glowDecal = new THREE.Mesh(hcPlaneGeo, hcGlowMat);
      glowDecal.rotation.x = -Math.PI * 0.5;
      glowDecal.scale.set(hcRad * 2.1, hcRad * 2.1, 1);
      glowDecal.position.y = 0.07;
      rootObj.add(glowDecal, baseDecal);
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xffd54f, 0.82, 2.8, 2.8, 0, 0.75, 0, fadeMats);
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xffffff, 0.96, 2.2, 2.2, 0, 0.55, 0, fadeMats);
      rootObj.position.set(o.x || 0, 0, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      scaleMode = 'none';
    } else if (type === 'line_fissure') {
      // Greatsword 3rd hit & Q: Scorched molten fissure streak + additive sword-qi flare + leaping soft flames!
      _lastAttackAlign.vfx3dCounts.greatsword += 1;
      var lLen = o.length || 5.2;
      var lWid = o.width || 1.6;
      var lfUnitGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var lfMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xff5722, transparent: true, opacity: 0.82,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var lfCoreMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xfff3c4, transparent: true, opacity: 0.95,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      fadeMats.push(lfMat, lfCoreMat);
      var lfBase = new THREE.Mesh(lfUnitGeo, lfMat);
      lfBase.rotation.x = -Math.PI * 0.5;
      lfBase.scale.set(lWid * 0.95, lLen, 1);
      lfBase.position.set(0, 0.07, lLen * 0.5);
      var lfCore = new THREE.Mesh(lfUnitGeo, lfCoreMat);
      lfCore.rotation.x = -Math.PI * 0.5;
      lfCore.scale.set(lWid * 0.34, lLen * 0.95, 1);
      lfCore.position.set(0, 0.09, lLen * 0.5);
      rootObj = new THREE.Group();
      rootObj.add(lfBase, lfCore);
      for (var lfi = 0; lfi < 4; lfi++) {
        var lz = 0.7 + (lfi / 3) * (lLen - 1.1);
        addSoftSprite(rootObj, 'vfx_flame_tongue', lfi % 2 === 0 ? 0xffb74d : 0xff6d00, 0.88, 0.95, 1.45, 0, 0.65, lz, fadeMats);
      }
      rootObj.position.set(o.x || 0, 0, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      _lastAttackAlign.vfxYaw = rootObj.rotation.y;
      _lastAttackAlign.gsLineLength = lLen;
      _lastAttackAlign.gsLineWidth = lWid;
      scaleMode = 'none';
    } else if (type === 'flame_spiral') {
      // Phase 2.11 Greatsword E SKILL2_CAST: 5 soft-edge AdditiveBlending swirling flame tongues + warm Fake Bloom (ZERO cones!)
      _lastAttackAlign.vfx3dCounts.greatsword += 1;
      rootObj = new THREE.Group();
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xff7020, 0.55, 2.4, 2.4, 0, 0.5, 0, fadeMats);
      for (var fsi = 0; fsi < 5; fsi++) {
        var fsa = (fsi / 5) * Math.PI * 2;
        addSoftSprite(
          rootObj, 'vfx_flame_tongue', fsi % 2 === 0 ? 0xffb74d : 0xff5722, 0.90,
          0.92, 1.45, Math.cos(fsa) * 1.05, 0.35 + (fsi % 2) * 0.3, Math.sin(fsa) * 1.05, fadeMats
        );
      }
      rootObj.position.set(o.x || 0, 0.25, o.z || 0);
      vy = 3.8;
      rotY = 8.4;
      scaleMode = 'spiral';
    } else if (type === 'titan_flame_pillar') {
      // Phase 2.11 Greatsword E Titan Skyfall: Multi-layered soft-edge AdditiveBlending billowing volcanic fire eruption + white-hot Fake Bloom (ZERO plastic cones/cylinders!)
      _lastAttackAlign.vfx3dCounts.greatsword += 1;
      rootObj = new THREE.Group();
      // Central radiant warm-gold Fake Bloom (balanced opacity to avoid flat white clip while preserving fiery orange-gold tongues!)
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xff5a10, 0.44, 4.6, 4.2, 0, 1.45, 0, fadeMats);
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xffd580, 0.56, 2.1, 2.5, 0, 1.05, 0, fadeMats);
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xfff3c4, 0.72, 2.4, 2.4, 0, 0.90, 0, fadeMats);
      // 9 layered soft-edge flame tongue sprites rising in an organic fiery column
      var pillarTongues = [
        { x: 0.0, y: 1.75, z: 0.0, sx: 2.05, sy: 3.35, col: 0xffc864, op: 0.78 },
        { x: 0.62, y: 2.25, z: 0.35, sx: 1.65, sy: 2.95, col: 0xff8c1a, op: 0.76 },
        { x: -0.65, y: 2.10, z: -0.32, sx: 1.70, sy: 2.85, col: 0xff6210, op: 0.76 },
        { x: 0.18, y: 3.15, z: -0.22, sx: 1.38, sy: 2.45, col: 0xffa732, op: 0.72 },
        { x: 1.28, y: 1.12, z: 0.58, sx: 1.45, sy: 2.15, col: 0xff4d12, op: 0.78 },
        { x: -1.30, y: 1.08, z: 0.54, sx: 1.42, sy: 2.10, col: 0xff6408, op: 0.78 },
        { x: 0.64, y: 1.10, z: -1.24, sx: 1.40, sy: 2.05, col: 0xff4d12, op: 0.76 },
        { x: -0.68, y: 1.14, z: -1.20, sx: 1.40, sy: 2.10, col: 0xff7b00, op: 0.76 },
        { x: 0.0, y: 1.18, z: 1.35, sx: 1.36, sy: 2.00, col: 0xff6412, op: 0.76 }
      ];
      for (var pti = 0; pti < pillarTongues.length; pti++) {
        var pt = pillarTongues[pti];
        addSoftSprite(rootObj, 'vfx_flame_tongue', pt.col, pt.op, pt.sx, pt.sy, pt.x, pt.y, pt.z, fadeMats);
      }
      rootObj.position.set(o.x || 0, 0, o.z || 0);
      rotY = 2.4;
      scaleMode = 'pillar';
    } else if (type === 'rock_chunk') {
      // 3D Bouncing Faceted Basalt Stone Chunk (Shield Q + Greatsword 3H/Q/E)
      var rkGeo = vfxGeo('vfx_rock_chunk', function () { return new THREE.DodecahedronGeometry(0.19, 0); });
      var rkMat = new THREE.MeshStandardMaterial({ color: color, roughness: 0.94, metalness: 0.06, transparent: true, opacity: 0.98 });
      fadeMats.push(rkMat);
      rootObj = new THREE.Mesh(rkGeo, rkMat);
      var rSc = o.scale || 1.0;
      rootObj.scale.set(rSc * 1.15, rSc * 0.82, rSc);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 0.3, o.z || 0);
      rotX = 7.5;
      rotZ = 6.2;
      onGroundBounce = true;
      scaleMode = 'none';
    } else if (type === 'cross_slash') {
      // Phase 2.11 Dualblade Q & 5H: Soft-edge Additive twin crimson blades + Fake Bloom core!
      _lastAttackAlign.vfx3dCounts.dualblade += 1;
      var csSize = o.radius || 3.2;
      var csPlaneGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var csOutMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_soft_glow'), color: color, transparent: true, opacity: 0.88,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var csCoreMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_soft_glow'), color: 0xffe4e6, transparent: true, opacity: 0.96,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      fadeMats.push(csOutMat, csCoreMat);
      rootObj = new THREE.Group();
      for (var csi = 0; csi < 2; csi++) {
        var bGrp = new THREE.Group();
        var bOut = new THREE.Mesh(csPlaneGeo, csOutMat); bOut.scale.set(0.68, 3.6, 1);
        var bCore = new THREE.Mesh(csPlaneGeo, csCoreMat); bCore.scale.set(0.24, 3.5, 1);
        bGrp.add(bOut, bCore);
        bGrp.rotation.set(Math.PI * 0.5 + (csi === 0 ? 0.34 : -0.34), 0, csi === 0 ? Math.PI * 0.25 : -Math.PI * 0.25);
        rootObj.add(bGrp);
      }
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xff6b81, 0.94, 2.2, 2.2, 0, 0, 0, fadeMats);
      var csScale = csSize / 3.0;
      rootObj.scale.set(csScale, csScale, csScale);
      rootObj.position.set(o.x || 0, 1.08, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      _lastAttackAlign.dbCrossSlashCount += 1;
    } else if (type === 'ghost') {
      // Dualblade Shadow Smoke Afterimage with soft additive mist halo
      _lastAttackAlign.vfx3dCounts.dualblade += 1;
      var gGeo = vfxGeo('ghostBody', function () { return new THREE.BoxGeometry(0.52, 1.28, 0.30); });
      var gMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: o.opacity || 0.54, depthWrite: false, fog: false });
      fadeMats.push(gMat);
      rootObj = new THREE.Group();
      var gBody = new THREE.Mesh(gGeo, gMat);
      gBody.position.y = 0.92;
      rootObj.add(gBody);
      addSoftSprite(rootObj, 'vfx_soft_glow', color, 0.45, 1.65, 2.0, 0, 0.9, 0, fadeMats);
      rootObj.position.set(o.x || 0, 0, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      vy = 0.75;
      scaleMode = 'none';
    } else if (type === 'wind_feather') {
      // Longbow Q Backflip: Soft luminous cyan-white trailing wind wisps
      _lastAttackAlign.vfx3dCounts.longbow += 1;
      var wfGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var wfMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: color, transparent: true, opacity: 0.88,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(wfMat);
      rootObj = new THREE.Mesh(wfGeo, wfMat);
      rootObj.rotation.x = -Math.PI * 0.5;
      rootObj.scale.set(0.32, 0.95, 1);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 1.0, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      rotZ = 3.2;
      scaleMode = 'none';
    } else if (type === 'starfall_arrow') {
      // Phase 2.11 Longbow E Starfall: STRICTLY DOWNWARD (+Z = arrowhead pointing into floor, -Z = fletching + additive golden tail-flame toward sky!)
      _lastAttackAlign.vfx3dCounts.longbow += 1;
      var sfShaftGeo = vfxGeo('lb_sf_shaft_z', function () {
        var g = new THREE.CylinderGeometry(0.036, 0.036, 1.55, 6);
        g.rotateX(Math.PI * 0.5);
        return g;
      });
      var sfHeadGeo = vfxGeo('lb_sf_head_z', function () {
        var g = new THREE.ConeGeometry(0.115, 0.38, 4);
        g.rotateX(Math.PI * 0.5); // tip strictly along +Z!
        return g;
      });
      var sfFinGeo = vfxGeo('lb_sf_fin_z', function () { return new THREE.PlaneGeometry(0.24, 0.34); });
      var sfTailGeo = vfxGeo('lb_sf_tail_z', function () { return new THREE.PlaneGeometry(0.26, 1.45); });

      var sfShaftMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.96, fog: false });
      var sfHeadMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.98, fog: false });
      var sfTailMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xffd54f, transparent: true, opacity: 0.86,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var sfFinMat = new THREE.MeshBasicMaterial({
        color: color, transparent: true, opacity: 0.92, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      fadeMats.push(sfShaftMat, sfHeadMat, sfTailMat, sfFinMat);

      rootObj = new THREE.Group();
      var sfShaft = new THREE.Mesh(sfShaftGeo, sfShaftMat);
      sfShaft.position.z = -0.10;
      var sfHead = new THREE.Mesh(sfHeadGeo, sfHeadMat);
      sfHead.position.z = 0.84; // +Z tip!
      var sfFinA = new THREE.Mesh(sfFinGeo, sfFinMat);
      sfFinA.rotation.set(Math.PI * 0.5, 0, 0);
      sfFinA.position.z = -0.78;
      var sfFinB = new THREE.Mesh(sfFinGeo, sfFinMat);
      sfFinB.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      sfFinB.position.z = -0.78;
      // Golden additive wake streaming behind arrow toward -Z (+Y bright head maps to +Z tip, fades cleanly to 0 toward -Z sky!)
      var sfTailH = new THREE.Mesh(sfTailGeo, sfTailMat);
      sfTailH.rotation.set(Math.PI * 0.5, 0, 0);
      sfTailH.position.z = -1.25;
      var sfTailV = new THREE.Mesh(sfTailGeo, sfTailMat);
      sfTailV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      sfTailV.position.z = -1.25;
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xffe082, 0.72, 0.52, 0.52, 0, 0, 0.75, fadeMats);
      rootObj.add(sfShaft, sfHead, sfFinA, sfFinB, sfTailH, sfTailV);

      var sx0 = o.x || 0;
      var sy0 = o.y !== undefined ? o.y : 8.2;
      var sz0 = o.z || 0;
      vx = o.vx !== undefined ? o.vx : -6.2;
      vy = o.vy !== undefined ? o.vy : -25.0;
      vz = o.vz !== undefined ? o.vz : 2.6;
      rootObj.position.set(sx0, sy0, sz0);
      rootObj.lookAt(sx0 + vx, sy0 + vy, sz0 + vz); // strictly aligns local +Z (arrowhead) along downward velocity!

      // Measure actual world forward (+Z) direction for Check 14 downward verification!
      var fwdDir = new THREE.Vector3(0, 0, 1).applyQuaternion(rootObj.quaternion).normalize();
      if (_lastAttackAlign.starfallArrowDirY.length < 32) {
        _lastAttackAlign.starfallArrowDirY.push(fwdDir.y);
      }

      stickAtY = 0.62;
      onLandBurst = { color: 0xffd54f };
      scaleMode = 'none';
    } else if (type === 'sky_arrow' || type === 'falling_arrow') {
      _lastAttackAlign.vfx3dCounts.longbow += 1;
      var aGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var aMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: color, transparent: true, opacity: 0.92,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(aMat);
      rootObj = new THREE.Group();
      var aP1 = new THREE.Mesh(aGeo, aMat); aP1.scale.set(0.32, 1.9, 1);
      var aP2 = new THREE.Mesh(aGeo, aMat); aP2.scale.set(0.32, 1.9, 1); aP2.rotation.y = Math.PI * 0.5;
      rootObj.add(aP1, aP2);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : (type === 'sky_arrow' ? 1.8 : 9.5), o.z || 0);
      vy = type === 'sky_arrow' ? 28.0 : -26.0;
      scaleMode = 'none';
      if (type === 'sky_arrow') _lastAttackAlign.lbSkyArrowCount += 1;
    } else if (type === 'gear_deploy') {
      // Crossbow Q Turret Landing: Spinning 3D Brass Mechanical Gear Ring + soft impact spark
      _lastAttackAlign.vfx3dCounts.crossbow += 1;
      var gRingGeo = vfxGeo('cb_gear_ring', function () { return new THREE.TorusGeometry(0.72, 0.065, 6, 16); });
      var gToothGeo = vfxGeo('cb_gear_tooth', function () { return new THREE.BoxGeometry(0.18, 0.12, 0.24); });
      var gBrassMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.88, depthWrite: false, fog: false });
      fadeMats.push(gBrassMat);
      rootObj = new THREE.Group();
      var gRing = new THREE.Mesh(gRingGeo, gBrassMat);
      gRing.rotation.x = Math.PI * 0.5;
      rootObj.add(gRing);
      for (var gti = 0; gti < 6; gti++) {
        var gta = (gti / 6) * Math.PI * 2;
        var tooth = new THREE.Mesh(gToothGeo, gBrassMat);
        tooth.position.set(Math.cos(gta) * 0.85, 0, Math.sin(gta) * 0.85);
        tooth.rotation.y = -gta;
        rootObj.add(tooth);
      }
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xffd54f, 0.58, 1.8, 1.8, 0, 0.2, 0, fadeMats);
      rootObj.position.set(o.x || 0, 0.20, o.z || 0);
      rotY = 9.5;
    } else if (type === 'muzzle_flash') {
      // Phase 2.11 Crossbow & Turret Fleeting Star-Cross Muzzle Flash (ZERO laser lines!)
      _lastAttackAlign.vfx3dCounts.crossbow += 1;
      rootObj = new THREE.Group();
      var mfScale = o.scale || 1.0;
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xfff8e1, 0.98, 0.92 * mfScale, 0.92 * mfScale, 0, 0, 0.14, fadeMats);
      addSoftSprite(rootObj, 'vfx_soft_glow', color, 0.86, 0.84 * mfScale, 0.84 * mfScale, 0, 0, 0.10, fadeMats);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 1.16, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      scaleMode = 'none';
    } else if (type === 'hit_flash_cross') {
      // Phase 2.11 Unified Hit Impact Flash (mobs, Boss, AND training dummy — bright white star-cross + soft bloom!)
      rootObj = new THREE.Group();
      var hfSc = o.scale || 1.0;
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xffffff, 0.98, 1.15 * hfSc, 1.15 * hfSc, 0, 0, 0, fadeMats);
      addSoftSprite(rootObj, 'vfx_soft_glow', color, 0.78, 1.25 * hfSc, 1.25 * hfSc, 0, 0, 0, fadeMats);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 1.25, o.z || 0);
      scaleMode = 'uniform';
    } else if (type === 'heat_smoke' || type === 'dust_puff') {
      rootObj = new THREE.Group();
      var smkSc = type === 'heat_smoke' ? 0.65 : 0.95;
      addSoftSprite(rootObj, 'vfx_soft_glow', color, type === 'heat_smoke' ? 0.36 : 0.44, smkSc, smkSc, 0, 0, 0, fadeMats, false);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 0.4, o.z || 0);
      vy = o.vy !== undefined ? o.vy : (type === 'heat_smoke' ? 2.1 : 1.1);
    } else if (type === 'crystal_shard' || type === 'lava_spark') {
      if (type === 'crystal_shard') _lastAttackAlign.vfx3dCounts.magicbow += 1;
      else _lastAttackAlign.vfx3dCounts.greatsword += 1;
      rootObj = new THREE.Group();
      var spSize = (o.radius || 0.28) * 1.4;
      addSoftSprite(rootObj, type === 'crystal_shard' ? 'vfx_impact_cross' : 'vfx_soft_glow', color, 0.96, spSize, spSize, 0, 0, 0, fadeMats);
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xffffff, 0.85, spSize * 0.45, spSize * 0.45, 0, 0, 0, fadeMats);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 1.1, o.z || 0);
      scaleMode = 'none';
    } else if (type === 'lightning_bolt' || type === 'jagged_lightning') {
      // Phase 2.11: Razor-Thin Dual-Layer High-Intensity Blue-White Jagged Branching Lightning (AdditiveBlending, ZERO chunky boxes!)
      if (o.weaponTag === 'dualblade') _lastAttackAlign.vfx3dCounts.dualblade += 1;
      else _lastAttackAlign.vfx3dCounts.magicbow += 1;

      var lx1 = o.x1 || 0;
      var ly1 = o.y1 !== undefined ? o.y1 : 1.18;
      var lz1 = o.z1 || 0;
      var lx2 = o.x2 || 0;
      var ly2 = o.y2 !== undefined ? o.y2 : 1.18;
      var lz2 = o.z2 || 0;
      var ldx = lx2 - lx1;
      var ldz = lz2 - lz1;
      var totalLen = Math.max(0.25, Math.sqrt(ldx * ldx + ldz * ldz));
      var segCount = o.segments || Math.min(8, Math.max(5, Math.round(totalLen * 1.4)));
      var jitter = o.jitter !== undefined ? o.jitter : Math.min(0.62, Math.max(0.22, totalLen * 0.13));
      var lPerpX = -ldz / totalLen;
      var lPerpZ = ldx / totalLen;

      var boltRibH = vfxGeo('vfxBoltRibH', function () {
        var g = new THREE.PlaneGeometry(1.0, 1.0);
        g.rotateX(-Math.PI * 0.5);
        return g;
      });
      var boltRibV = vfxGeo('vfxBoltRibV', function () {
        var g = new THREE.PlaneGeometry(1.0, 1.0);
        g.rotateY(Math.PI * 0.5);
        return g;
      });
      var bHaloMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_soft_glow'),
        color: color,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      var bCoreMat = new THREE.MeshBasicMaterial({
        color: o.coreColor !== undefined ? o.coreColor : 0xffffff,
        transparent: true,
        opacity: 0.98,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      fadeMats.push(bHaloMat, bCoreMat);

      rootObj = new THREE.Group();
      var pts = [];
      for (var pi = 0; pi <= segCount; pi++) {
        var frac = pi / segCount;
        var jLat = (pi === 0 || pi === segCount) ? 0 : ((NS.utils.prng() - 0.5) * 2 * jitter);
        var jVert = (pi === 0 || pi === segCount) ? 0 : ((NS.utils.prng() - 0.5) * jitter * 0.75);
        pts.push(new THREE.Vector3(
          NS.utils.lerp(lx1, lx2, frac) + lPerpX * jLat,
          NS.utils.lerp(ly1, ly2, frac) + jVert,
          NS.utils.lerp(lz1, lz2, frac) + lPerpZ * jLat
        ));
      }

      function addBoltSeg(pA, pB, thickScale) {
        var sVec = new THREE.Vector3().subVectors(pB, pA);
        var sLen = Math.max(0.05, sVec.length());
        var mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
        var coreW = 0.044 * thickScale;
        var haloW = 0.28 * thickScale;

        var segGrp = new THREE.Group();
        segGrp.position.copy(mid);
        segGrp.lookAt(pB);

        var cH = new THREE.Mesh(boltRibH, bCoreMat); cH.scale.set(coreW, 1, sLen + 0.03);
        var cV = new THREE.Mesh(boltRibV, bCoreMat); cV.scale.set(1, coreW, sLen + 0.03);
        var hH = new THREE.Mesh(boltRibH, bHaloMat); hH.scale.set(haloW, 1, sLen + 0.14);
        var hV = new THREE.Mesh(boltRibV, bHaloMat); hV.scale.set(1, haloW, sLen + 0.14);
        segGrp.add(hH, hV, cH, cV);
        rootObj.add(segGrp);
      }

      var thick = o.thickness || 1.0;
      for (var si = 0; si < pts.length - 1; si++) {
        addBoltSeg(pts[si], pts[si + 1], thick);
        if (si > 0 && si < pts.length - 2 && (si % 2 === 1 || o.branches)) {
          var forkSign = si % 2 === 0 ? 1 : -1;
          var forkMid = new THREE.Vector3(
            pts[si].x + lPerpX * forkSign * (0.28 + NS.utils.prng() * 0.35) + (ldx / totalLen) * 0.25,
            Math.max(0.35, pts[si].y + (NS.utils.prng() - 0.45) * 0.45),
            pts[si].z + lPerpZ * forkSign * (0.28 + NS.utils.prng() * 0.35) + (ldz / totalLen) * 0.25
          );
          var forkEnd = new THREE.Vector3(
            forkMid.x + lPerpX * forkSign * (0.25 + NS.utils.prng() * 0.35),
            Math.max(0.25, forkMid.y + (NS.utils.prng() - 0.5) * 0.40),
            forkMid.z + lPerpZ * forkSign * (0.25 + NS.utils.prng() * 0.35)
          );
          addBoltSeg(pts[si], forkMid, thick * 0.55);
          addBoltSeg(forkMid, forkEnd, thick * 0.38);
        }
      }
      addSoftSprite(rootObj, 'vfx_impact_cross', o.coreColor !== undefined ? o.coreColor : 0x7dd3fc, 0.94, 0.95, 0.95, lx2, ly2, lz2, fadeMats);
      scaleMode = 'none';
    } else if (type === 'pillar' || type === 'holy_pillar') {
      if (type === 'holy_pillar') _lastAttackAlign.vfx3dCounts.shield += 1;
      var pGeo = vfxGeo('vfxPillarUnit', function () { return new THREE.CylinderGeometry(0.24, 0.68, 5.2, 12, 1, true); });
      var pMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'),
        color: color,
        transparent: true,
        opacity: 0.46,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(pMat);
      rootObj = new THREE.Group();
      var pOuter = new THREE.Mesh(pGeo, pMat);
      rootObj.add(pOuter);
      addSoftSprite(rootObj, 'vfx_soft_glow', color, 0.72, 2.8, 4.2, 0, -0.8, 0, fadeMats);
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xfffde7, 0.92, 2.2, 2.2, 0, -2.0, 0, fadeMats);
      rootObj.position.set(o.x || 0, 2.6, o.z || 0);
      rotY = 3.2;
      scaleMode = 'pillar';
    } else {
      // Soft glowing additive spark / impact glint (replaces clunky octahedron!)
      rootObj = new THREE.Group();
      var spSz = (o.radius || 0.30) * 2.2;
      addSoftSprite(rootObj, 'vfx_soft_glow', color, 0.90, spSz, spSz, 0, 0, 0, fadeMats);
      rootObj.position.set(o.x || 0, o.y || 1.1, o.z || 0);
    }

    _scene.add(rootObj);
    if (_roomTracker) _roomTracker.track(rootObj);
    var fadeInitials = [];
    for (var fi0 = 0; fi0 < fadeMats.length; fi0++) {
      fadeInitials.push(fadeMats[fi0].opacity !== undefined ? fadeMats[fi0].opacity : baseOpacity);
    }
    NS.state.vfx.push({
      type: type,
      mesh: rootObj,
      fadeMats: fadeMats,
      fadeInitials: fadeInitials,
      baseOpacity: baseOpacity,
      scaleMode: scaleMode,
      age: 0,
      life: o.life || 0.24,
      vx: vx,
      vy: vy,
      vz: vz,
      gravity: gravity,
      rotX: rotX,
      rotY: rotY,
      rotZ: rotZ,
      stickAtY: stickAtY,
      stuck: false,
      onGroundBounce: onGroundBounce,
      onLandBurst: onLandBurst,
      startScale: o.startScale || 1.0,
      endScale: o.endScale || (scaleMode === 'ring' ? (o.targetRadius || 3.6) * 2 : (scaleMode === 'none' ? 1.0 : (scaleMode === 'pillar' ? 1.16 : 1.35)))
    });
    return rootObj;
  }

  function rebuildColliderHelpers() {
    var THREE = window.THREE;
    for (var i = 0; i < _colliderHelpers.length; i++) {
      if (_scene) _scene.remove(_colliderHelpers[i].helper);
      if (_colliderHelpers[i].helper.geometry) _colliderHelpers[i].helper.geometry.dispose();
      if (_colliderHelpers[i].helper.material) _colliderHelpers[i].helper.material.dispose();
    }
    _colliderHelpers = [];

    if (!NS.state.debug.showColliders || !NS.config.IS_LOCAL_DEV || !_scene || !THREE) return;

    var actors = [NS.state.player, NS.state.partner];
    for (var a = 0; a < actors.length; a++) {
      if (actors[a] && actors[a].box3) {
        var aHelper = new THREE.Box3Helper(actors[a].box3, a === 0 ? 0x38d9ff : 0x4ade80);
        _scene.add(aHelper);
        _colliderHelpers.push({ target: actors[a], helper: aHelper });
      }
    }
    for (var e = 0; e < NS.state.enemies.length; e++) {
      var en = NS.state.enemies[e];
      if (en.box3) {
        var eHelper = new THREE.Box3Helper(en.box3, 0xff5252);
        _scene.add(eHelper);
        _colliderHelpers.push({ target: en, helper: eHelper });
      }
    }
    // 1:1 Solid Obstacle Wireframes: Red = tall (blocks move + arrows), Yellow = low (blocks move only)
    var obstacles = NS.state.obstacles || [];
    for (var oi = 0; oi < obstacles.length; oi++) {
      var obs = obstacles[oi];
      var obsCol = obs.cover === 'tall' ? 0xff3b54 : 0xfde047;
      var obsHelper = null;
      if (obs.shape === 'box') {
        var b3 = new THREE.Box3(
          new THREE.Vector3(obs.minX, obs.minY || 0, obs.minZ),
          new THREE.Vector3(obs.maxX, obs.maxY || 1.2, obs.maxZ)
        );
        obsHelper = new THREE.Box3Helper(b3, obsCol);
      } else if (obs.shape === 'cylinder') {
        var ch = Math.max(0.55, (obs.maxY || 1.0) - (obs.minY || 0));
        var cGeo = new THREE.CylinderGeometry(obs.radius, obs.radius, ch, 16);
        var eGeo = new THREE.EdgesGeometry(cGeo);
        cGeo.dispose();
        var eMat = new THREE.LineBasicMaterial({ color: obsCol });
        obsHelper = new THREE.LineSegments(eGeo, eMat);
        obsHelper.position.set(obs.cx, (obs.minY || 0) + ch * 0.5, obs.cz);
      }
      if (obsHelper) {
        _scene.add(obsHelper);
        _colliderHelpers.push({ target: null, helper: obsHelper });
      }
    }
  }

  function setShowColliders(show) {
    if (show && !NS.config.IS_LOCAL_DEV) {
      NS.state.debug.showColliders = false;
      return;
    }
    NS.state.debug.showColliders = !!show;
    rebuildColliderHelpers();
  }

  function syncPartnerRoleWithPlayer() {
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!p || !partner || !partner.rig) return;
    if (NS.state.run.active) return;
    if (NS.engine.net && NS.engine.net.isPeerHumanControlled && NS.engine.net.isPeerHumanControlled()) return;
    var pArch = NS.data.weapons.getWeaponArchetype(p.weaponId) || p.role || 'melee';
    var compArch = pArch === 'melee' ? 'ranged' : 'melee';
    var partnerWeapon = NS.data.weapons.getStarterWeaponForArchetype(compArch) || (pArch === 'melee' ? 'ranged_longbow' : 'melee_shield');
    if (partner.weaponId !== partnerWeapon || partner.role !== compArch) {
      partner.weaponId = partnerWeapon;
      partner.role = compArch;
      recomputeActorMods(partner);
      partner.hp = partner.maxHp;
      partner.ammo = partner.maxAmmo;
      partner.rig.applyWeaponAndSkin(partnerWeapon, 'default', {
        hairColor: '#d8dee9',
        outfitColor: partner.role === 'ranged' ? '#2f6f4e' : '#9c7a3c'
      });
    }
  }

  function buildLobbySceneAndDummy() {
    var THREE = window.THREE;
    cleanupCurrentRoom();
    _roomTracker = NS.engine.rig.createDisposableTracker(_scene);
    _env = NS.engine.rig.createCampfireLobbyScene(_scene, _roomTracker);
    NS.state.obstacles = (_env && _env.obstacles) ? _env.obstacles : [];

    NS.state.mode = 'lobby';
    NS.state.run = NS.createEmptyRunState();
    NS.state.uiPaused = false;
    if (NS.engine.net && NS.engine.net.onRoomTransition) {
      NS.engine.net.onRoomTransition();
    }

    var p = NS.state.player;
    var partner = NS.state.partner;
    var pIsSlot2 = !!(p && p.slot === 'P2');
    if (p) {
      var pPos = findClearPosition(pIsSlot2 ? -4.8 : -0.9, pIsSlot2 ? 1.15 : 1.8, p.radius);
      p.x = pPos.x;
      p.z = pPos.z;
      p.facing = NS.utils.dirToYaw(3.8 - p.x, -1.2 - p.z);
      p.downed = false;
      p.spectating = false;
      p.bleedTimer = 0;
      p.reviveProgress = 0;
      p.actionState = 'IDLE';
      p.shieldHp = 0;
      p.shieldTimer = 0;
      p.cdDodge = 0;
      p.cdSkill1 = 0;
      p.cdSkill2 = 0;
      p.frenzyTimer = 0;
      p.overdriveTimer = 0;
      p.upgradeCards = {};
      p.stageCards = [];
      p.relics = [];
      p.gold = 0;
      p.potionCharges = 1;
      p.potionProgress = 50;
      p.reloading = false;
      p.reloadTimer = 0;
      recomputeActorMods(p);
      p.hp = p.maxHp;
      p.ammo = p.maxAmmo;
      if (p.rig) {
        p.rig.group.visible = true;
        p.rig.group.position.set(p.x, 0, p.z);
        p.rig.group.rotation.y = p.facing;
      }
    }

    if (partner) {
      var aiPos = findClearPosition(pIsSlot2 ? -0.9 : -4.8, pIsSlot2 ? 1.8 : 1.15, partner.radius);
      partner.x = aiPos.x;
      partner.z = aiPos.z;
      partner.facing = NS.utils.dirToYaw(3.8 - partner.x, -1.2 - partner.z);
      partner.downed = false;
      partner.spectating = false;
      partner.actionState = 'IDLE';
      partner.upgradeCards = {};
      partner.stageCards = [];
      partner.relics = [];
      partner.gold = 0;
      if (partner.controlMode !== 'remote') {
        syncPartnerRoleWithPlayer();
      }
      recomputeActorMods(partner);
      partner.hp = partner.maxHp;
      partner.ammo = partner.maxAmmo;
      if (partner.rig) {
        partner.rig.group.visible = true;
        partner.rig.group.position.set(partner.x, 0, partner.z);
        partner.rig.group.rotation.y = partner.facing;
      }
      if (!NS.engine.net || !NS.engine.net.isPeerHumanControlled()) {
        syncPartnerRoleWithPlayer();
      }
    }

    var dummyRig = NS.engine.rig.createTrainingDummyRig(_roomTracker);
    dummyRig.group.position.set(3.8, 0, -1.2);
    _scene.add(dummyRig.group);

    NS.state.enemies = [
      {
        id: 'training_dummy',
        name: '試招木樁',
        isDummy: true,
        isElite: false,
        isBoss: false,
        x: 3.8,
        y: 0,
        z: -1.2,
        radius: 0.78,
        hp: 1200,
        maxHp: 1200,
        poise: 140,
        maxPoise: 140,
        stunTimer: 0,
        frozenTimer: 0,
        frostVulnMult: 1.0,
        vulnMult: 1.0,
        hitstopTimer: 0,
        armorShredTimer: 0,
        arcaneMarks: 0,
        arcaneMarkTimer: 0,
        burnTimer: 0,
        burnTickAccum: 0,
        poisonTimer: 0,
        poisonTickAccum: 0,
        slowTimer: 0,
        tauntTimer: 0,
        tauntTargetId: null,
        threat: {},
        rig: dummyRig,
        box3: new THREE.Box3()
      }
    ];

    updateBoundingBoxes();
    if (NS.state.debug.showColliders) rebuildColliderHelpers();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('lobby');
  }

  function init(scene) {
    var THREE = window.THREE;
    _scene = scene;
    createAimIndicator(THREE);

    var cosmetics = NS.state.meta.cosmetics;
    var startWeapon = 'melee_shield';
    var player = createCombatActor('player_1', startWeapon, true, -0.9, 1.8);
    var activeSkin = NS.state.meta.equippedSkin || (cosmetics && cosmetics.equippedSkin) || 'skin_default';
    player.rig = NS.engine.createCharacterRig({
      gender: cosmetics.gender,
      weaponId: startWeapon,
      skinId: activeSkin,
      colors: { hairColor: cosmetics.hairColor, outfitColor: cosmetics.outfitColor },
      enableHeroLight: true,
      heroLightColor: 0xdbeafe,
      heroLightIntensity: 0.62
    });
    player.box3 = new THREE.Box3();
    scene.add(player.rig.group);
    NS.state.player = player;

    var partner = createCombatActor('partner_ai', 'ranged_longbow', false, -4.3, -0.8);
    partner.rig = NS.engine.createCharacterRig({
      gender: cosmetics.gender === 'male' ? 'female' : 'male',
      weaponId: 'ranged_longbow',
      skinId: 'default',
      colors: { hairColor: '#d8dee9', outfitColor: '#2f6f4e' },
      enableHeroLight: true,
      heroLightColor: 0xbbf7d0,
      heroLightIntensity: 0.44
    });
    partner.box3 = new THREE.Box3();
    scene.add(partner.rig.group);
    NS.state.partner = partner;

    if (NS.engine.ai) NS.engine.ai.init();
    buildLobbySceneAndDummy();
  }

  function resetLobbyArena() {
    if (NS.state.run.active) {
      returnToLobby();
      return;
    }
    buildLobbySceneAndDummy();
  }

  function returnToLobby() {
    buildLobbySceneAndDummy();
  }

  // ==================== CHAPTER 1 ROGUELITE FLOW ====================

  function startChapterRun(opts) {
    var o = opts || {};
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!p || !partner) return false;

    var net = NS.engine.net;
    var isCoop = !!(o.mode === 'coop' || (net && net.isCoopActive() && net.isHost() && NS.state.coop && NS.state.coop.peerPresent));
    var chapterId = o.chapterId || (NS.state.lobbySelection && NS.state.lobbySelection.chapterId) || 'ch1_mist';
    var diffLevel = o.difficulty || (NS.state.lobbySelection && NS.state.lobbySelection.difficulty) || 1;
    var chDef = (NS.data.chapters && NS.data.chapters.chapters && NS.data.chapters.chapters[chapterId]) || NS.data.chapters.chapters.ch1_mist;
    var chapterNum = (chDef && typeof chDef.index === 'number') ? (chDef.index + 1) : 1;

    // Phase 3C Strict Unlock Intersection Hard Guard (Math.min(hostMax, guestMax); only IS_LOCAL_DEV && ?debug=1 with explicit allowDebugBypass can bypass!)
    if (net && net.checkUnlockAllowed) {
      var unlockChk = net.checkUnlockAllowed(chapterNum, diffLevel, { allowDebugBypass: !!o.allowDebugBypass });
      if (!unlockChk.ok) {
        if (NS.engine.audio) NS.engine.audio.playWarning();
        if (NS.engine.ui) NS.engine.ui.showToast(unlockChk.reason);
        return false;
      }
    }
    if (chDef && chDef.implemented === false) {
      if (NS.engine.audio) NS.engine.audio.playWarning();
      if (NS.engine.ui) NS.engine.ui.showToast(chDef.name + ' 籌備中，敬請期待');
      return false;
    }

    // Phase 3B.4: Enforce Solo AI complementarity before start & hard-lock Duo Composition (1 Melee + 1 Ranged)!
    if (!isCoop) {
      syncPartnerRoleWithPlayer();
    }
    if (!NS.data.weapons.isValidDuoComp(p.weaponId, partner.weaponId)) {
      if (NS.engine.audio) NS.engine.audio.playWarning();
      if (NS.engine.ui) NS.engine.ui.showToast('須為 1 近戰＋1 遠程才可出戰');
      return false;
    }

    var pArch = NS.data.weapons.getWeaponArchetype(p.weaponId);
    var ptArch = NS.data.weapons.getWeaponArchetype(partner.weaponId);
    var playerStartWeapon = diffLevel === 1
      ? NS.data.weapons.getStarterWeaponForArchetype(pArch)
      : p.weaponId;
    var partnerStartWeapon = diffLevel === 1
      ? NS.data.weapons.getStarterWeaponForArchetype(ptArch)
      : partner.weaponId;
    if (!NS.data.weapons.isValidDuoComp(playerStartWeapon, partnerStartWeapon)) {
      if (NS.engine.audio) NS.engine.audio.playWarning();
      if (NS.engine.ui) NS.engine.ui.showToast('須為 1 近戰＋1 遠程才可出戰');
      return false;
    }

    var run = NS.createEmptyRunState();
    run.active = true;
    run.mode = isCoop ? 'coop' : 'solo';
    run.difficulty = diffLevel;
    run.chapterId = chapterId;
    run.chapterIndex = (chDef && typeof chDef.index === 'number') ? chDef.index : (chapterId === 'ch2_forge' ? 1 : (chapterId === 'ch3_void' ? 2 : 0));

    var matchSeed = o.matchSeed || (isCoop ? ((((Date.now() & 0xfffffff) ^ 0x5a3c9) >>> 0) || 202605) : (NS.state.matchSeed || 1337));
    if (isCoop) {
      NS.utils.initPrng(matchSeed, 0);
    }

    var mapInfo = NS.data.chapters.generateChapterMap(chapterId);
    run.mapNodes = mapInfo.nodes;
    run.totalCountedTarget = mapInfo.minCountedRooms;
    NS.state.run = run;

    var cos = NS.state.meta.cosmetics;
    resetActorForRun(p, playerStartWeapon, cos);
    resetActorForRun(partner, partnerStartWeapon, {
      hairColor: '#d8dee9',
      outfitColor: partner.role === 'ranged' ? '#2f6f4e' : '#9c7a3c'
    });
    if (isCoop && NS.state.coop && NS.state.coop.peerHandle) {
      partner.name = NS.state.coop.peerHandle;
    }

    if (NS.engine.ai) NS.engine.ai.init();
    if (net && net.ensureActorSlotsAndModes) net.ensureActorSlotsAndModes();
    if (isCoop && net && net.isCoopActive() && net.isHost()) {
      net.broadcastRunStart(matchSeed, chapterId, diffLevel, playerStartWeapon, partnerStartWeapon);
    }
    enterMapNode('n_start', { suppressStageEnter: isCoop });
    return true;
  }

  function startCoopRunFromHost(msg) {
    var m = msg || {};
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!p || !partner) return false;

    var chapterId = m.chapterId || 'ch1_mist';
    var diffLevel = m.difficulty || 1;
    var matchSeed = m.matchSeed || 1337;

    var rawHostWep = m.hostWeaponId || partner.weaponId;
    var rawGuestWep = m.guestWeaponId || p.weaponId;
    // Phase 3B.4 Engine-Level Anti-Race Hard Lock on RUN_START!
    if (!NS.data.weapons.isValidDuoComp(rawHostWep, rawGuestWep)) {
      if (NS.engine.audio) NS.engine.audio.playWarning();
      if (NS.engine.ui) NS.engine.ui.showToast('須為 1 近戰＋1 遠程才可出戰');
      return false;
    }
    var hostArch = NS.data.weapons.getWeaponArchetype(rawHostWep);
    var guestArch = NS.data.weapons.getWeaponArchetype(rawGuestWep);
    var hostStartWep = diffLevel === 1 ? NS.data.weapons.getStarterWeaponForArchetype(hostArch) : rawHostWep;
    var guestStartWep = diffLevel === 1 ? NS.data.weapons.getStarterWeaponForArchetype(guestArch) : rawGuestWep;
    if (!NS.data.weapons.isValidDuoComp(hostStartWep, guestStartWep)) {
      if (NS.engine.ui) NS.engine.ui.showToast('須為 1 近戰＋1 遠程才可出戰');
      return false;
    }

    NS.utils.initPrng(matchSeed, 0);

    var run = NS.createEmptyRunState();
    run.active = true;
    run.mode = 'coop';
    run.difficulty = diffLevel;
    run.chapterId = chapterId;
    var chDefHost = NS.data.chapters.chapters[chapterId];
    run.chapterIndex = (chDefHost && typeof chDefHost.index === 'number') ? chDefHost.index : (chapterId === 'ch2_forge' ? 1 : (chapterId === 'ch3_void' ? 2 : 0));

    var mapInfo = NS.data.chapters.generateChapterMap(chapterId);
    run.mapNodes = mapInfo.nodes;
    run.totalCountedTarget = mapInfo.minCountedRooms;
    NS.state.run = run;

    var cos = NS.state.meta.cosmetics;
    resetActorForRun(p, guestStartWep, cos);
    resetActorForRun(partner, hostStartWep, {
      hairColor: '#d8dee9',
      outfitColor: partner.role === 'ranged' ? '#2f6f4e' : '#9c7a3c'
    });
    if (NS.state.coop && NS.state.coop.peerHandle) {
      partner.name = NS.state.coop.peerHandle;
    }
    if (NS.engine.ai) NS.engine.ai.init();
    if (NS.engine.net && NS.engine.net.ensureActorSlotsAndModes) NS.engine.net.ensureActorSlotsAndModes();
    enterMapNode('n_start', { fromNetwork: true, forceRebuild: true });
    return true;
  }

  function resetActorForRun(actor, weaponId, colors) {
    var w = getWeapon(weaponId);
    actor.weaponId = w.id;
    actor.role = w.role;
    actor.upgradeCards = {};
    actor.stageCards = [];
    actor.relics = [];
    actor.awakenings = [];
    actor.gold = 0;
    actor.freeRerollsLeft = 1;
    actor.rerollCount = 0;
    actor.potionCharges = NS.config.POTION_MAX_CHARGES;
    actor.potionProgress = 0;
    actor.reloading = false;
    actor.reloadTimer = 0;
    actor.timeSinceLastShot = 0;
    actor.downed = false;
    actor.spectating = false;
    actor.bleedTimer = 0;
    actor.reviveProgress = 0;
    actor.actionState = 'IDLE';
    actor.cdDodge = 0;
    actor.cdSkill1 = 0;
    actor.cdSkill2 = 0;
    actor.frenzyTimer = 0;
    actor.overdriveTimer = 0;
    actor.cbShotCounter = 0;
    actor.postDodgeShadowTimer = 0;
    actor.counterBracerCd = 0;
    actor.postDodgeHasteTimer = 0;
    actor.shieldHp = 0;
    actor.shieldTimer = 0;
    actor.stats = { dmgDealt: 0, dmgTakenBlocked: 0, poiseBreaks: 0, revives: 0 };
    recomputeActorMods(actor);
    // Phase 3C Economy Baseline: 0 starting gold at 0 talents (Common T1 遠征盤纏 provides +20G/lv)
    actor.gold = actor.isPlayer ? ((actor.computedMods && actor.computedMods.startGold) || 0) : 0;
    actor.freeRerollsLeft = 1 + (actor.isPlayer ? ((actor.computedMods && actor.computedMods.bonusFreeReroll) || 0) : 0);
    actor.hp = actor.maxHp;
    actor.ammo = actor.maxAmmo;

    if (actor.rig) {
      actor.rig.group.visible = true;
      var skinId = actor.isPlayer ? resolvePlayerSkinForWeapon(w.id) : 'skin_default';
      var rigColors = Object.assign({}, colors || {}, {
        weaponAuraEnabled: actor.isPlayer ? isWeaponAuraActive() : false
      });
      actor.rig.applyWeaponAndSkin(w.id, skinId, rigColors);
    }
  }

  function getMapNode(nodeId) {
    var nodes = NS.state.run.mapNodes || [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].id === nodeId) return nodes[i];
    }
    return null;
  }

  function spawnEnemyFromDef(enemyId, x, z) {
    var THREE = window.THREE;
    var def = NS.data.chapters.enemies[enemyId];
    if (!def || !_scene) return null;

    var run = NS.state.run;
    var scaling = NS.data.chapters.getRoomScaling(run.chapterIndex || 0, run.countedRoomsCleared || 0, run.difficulty || 1);
    // Phase 3B.1 / 4A.3: Exact 2-Bar Boss HP (molten_colossus Solo 3000/3200, Co-op 1.15x = 3450/3680 on Diff I)
    var soloBaseHp = Math.max(10, Math.round(def.maxHp * scaling.hpMult * NS.config.SOLO_HP_COMPENSATION));
    var phase1MaxHp = 0;
    var phase2MaxHp = 0;
    var scaledHp;
    if (def.fixedPhaseHp) {
      var diffHpMult = (run.difficulty === 2) ? 1.38 : ((run.difficulty >= 3) ? 1.85 : 1.0);
      var p1Solo = Math.round(def.fixedPhaseHp.p1Solo * diffHpMult);
      var p2Solo = Math.round(def.fixedPhaseHp.p2Solo * diffHpMult);
      var coopMultF = (run.mode === 'coop') ? (NS.config.COOP_HP_MULT || 1.15) : 1.0;
      phase1MaxHp = Math.round(p1Solo * coopMultF);
      phase2MaxHp = Math.round(p2Solo * coopMultF);
      scaledHp = phase1MaxHp;
    } else {
      scaledHp = run.mode === 'coop'
        ? Math.max(10, Math.round(soloBaseHp * (NS.config.COOP_HP_MULT || 1.15)))
        : (run.mode === 'solo' ? soloBaseHp : Math.max(10, Math.round(def.maxHp * scaling.hpMult)));
    }
    var scaledDmg = Math.max(4, Math.round(def.dmg * scaling.atkMult));
    var scaledPoise = def.maxPoise > 0 ? Math.round(def.maxPoise * (scaling.poiseMult || 1.0)) : 0;
    var scaledCd = (def.attackCd || 1.2) * (scaling.cdMult || 1.0);
    var hasPoiseArmor = !!(def.hasPoiseArmor || def.isBoss || (def.isElite && scaling.elitePoiseArmor));

    var clearSpawn = findClearPosition(x, z, def.radius);
    x = clearSpawn.x;
    z = clearSpawn.z;

    var rig = NS.engine.rig.createEnemyRig(def, _roomTracker);
    rig.group.position.set(x, 0, z);
    _scene.add(rig.group);

    _enemySeq += 1;
    var enemy = {
      id: def.id + '_' + _enemySeq,
      defId: def.id,
      name: def.name,
      archetype: def.archetype,
      isDummy: false,
      isElite: !!def.isElite,
      isBoss: !!def.isBoss,
      isTotem: !!def.isTotem,
      poiseArmorActive: hasPoiseArmor,
      poiseArmorDR: hasPoiseArmor ? (def.poiseArmorDR || NS.config.POISE_ARMOR_DR || 0.35) : 0,
      poiseBreakVulnMult: def.poiseBreakVulnMult || NS.config.POISE_VULN_MULT || 1.50,
      x: x,
      y: 0,
      z: z,
      radius: def.radius,
      speed: def.speed,
      facing: 0,
      hp: scaledHp,
      maxHp: scaledHp,
      poise: scaledPoise,
      maxPoise: scaledPoise,
      dmg: scaledDmg,
      xp: def.xp || 9,
      gold: def.gold || 5,
      potionCharge: def.potionCharge || 8,
      attackRange: def.attackRange || 2.2,
      preferredDist: def.preferredDist || 0,
      attackCd: scaledCd,
      cdTimer: 0.45 + NS.utils.prng() * 0.55,
      windupSec: def.windupSec || 0.48,
      aiState: 'CHASE',
      stateTimer: 0,
      phase: 1,
      hasTwoBarPhase2: !!def.hasTwoBarPhase2,
      phase1MaxHp: phase1MaxHp || scaledHp,
      phase2MaxHp: phase2MaxHp || scaledHp,
      phaseTransitionTimer: 0,
      phaseTransitionDur: def.phaseTransitionSec || 2.2,
      p1CoresSpawned: false,
      hammerOverheated: false,
      weaponKey: def.id === 'furnace_overseer' ? 'chain_mega_flail' : '',
      lockedTargetId: null,
      targetLockTimer: 0,
      patternIdx: 0,
      activePattern: null,
      chargeDirX: 0,
      chargeDirZ: 1,
      // Phase 3C Boss half-HP 4.0s interruptible channel & periodic Sapling Totems
      channelTriggeredHalfHp: false,
      channelCooldown: 0,
      channelTimer: 0,
      channelDuration: def.channelDurationSec || 4.0,
      interruptPoise: 0,
      interruptMaxPoise: def.channelInterruptPoise || 140,
      totemCooldown: def.totemFirstDelaySec || 8.5,
      stunTimer: 0,
      frozenTimer: 0,
      frostVulnMult: 1.0,
      vulnMult: 1.0,
      hitstopTimer: 0,
      armorShredTimer: 0,
      arcaneMarks: 0,
      arcaneMarkTimer: 0,
      burnTimer: 0,
      burnStacks: 0,
      burnTickAccum: 0,
      bleedTimer: 0,
      bleedDps: 0,
      bleedTickAccum: 0,
      poisonTimer: 0,
      poisonTickAccum: 0,
      slowTimer: 0,
      tauntTimer: 0,
      tauntTargetId: null,
      threat: {},
      rig: rig,
      box3: new THREE.Box3()
    };
    NS.state.enemies.push(enemy);
    return enemy;
  }

  function spawnWave(enemyIdList) {
    if (!enemyIdList || !enemyIdList.length) return;
    var count = enemyIdList.length;
    for (var i = 0; i < count; i++) {
      // Spread 7-10 mobs across an enveloping north-flank arc so they start separated
      var frac = count > 1 ? (i / (count - 1)) : 0.5;
      var ang = (frac - 0.5) * Math.PI * 1.45;
      var ringDist = 5.2 + (i % 2) * 2.2 + NS.utils.prng() * 1.4;
      var sx = clampToArenaCoord(Math.sin(ang) * ringDist);
      var sz = clampToArenaCoord(-1.6 - Math.cos(ang) * (ringDist * 0.65));
      spawnEnemyFromDef(enemyIdList[i], sx, sz);
    }
    if (NS.state.debug.showColliders) rebuildColliderHelpers();
  }

  function enterMapNode(nodeId, opts) {
    var o = opts || {};
    var run = NS.state.run;
    if (!run.active) return false;
    var node = getMapNode(nodeId);
    if (!node) return false;

    // Guard against duplicate STAGE_ENTER overwriting an already-entered room
    if (o.fromNetwork && !o.forceRebuild && run.currentNodeId === node.id && (NS.state.mode === 'dungeon' || NS.state.mode === 'noncombat')) {
      if (NS.engine.net && NS.engine.net.ensureActorSlotsAndModes) NS.engine.net.ensureActorSlotsAndModes();
      return true;
    }

    var net = NS.engine.net;
    var isCoopHuman = !!(run.mode === 'coop' && net && net.isPeerHumanControlled && net.isPeerHumanControlled());
    if (!o.fromNetwork && !o.suppressStageEnter && run.mode === 'coop' && net && net.isCoopActive() && net.isHost()) {
      net.broadcastStageEnter(node.id);
    }

    var resolvedVariant = node.sceneVariant;
    if (!resolvedVariant && node.type === 'combat') {
      if (run.chapterId === 'ch2_forge') {
        resolvedVariant = (run.countedRoomsCleared >= 2 || (node.tier || 0) >= 3) ? 'ch2_anvil_yard' : 'ch2_obsidian_hall';
      } else {
        resolvedVariant = (run.countedRoomsCleared >= 2 || (node.tier || 0) >= 3) ? 'ch1_shadow_path' : 'ch1_moss_courtyard';
      }
    }

    cleanupCurrentRoom();
    if (net && net.onRoomTransition) net.onRoomTransition();
    _roomTracker = NS.engine.rig.createDisposableTracker(_scene);
    _env = NS.engine.rig.createChapterRoomScene(_scene, _roomTracker, run.chapterId, node.type, resolvedVariant);
    NS.state.hazards = _env.hazards || [];
    NS.state.obstacles = (_env && _env.obstacles) ? _env.obstacles : [];
    if (_env && _env.lavaVentSlots && _env.lavaVentSlots.length > 0) {
      initRoomLavaVents(_env.lavaVentSlots);
    }

    run.currentNodeId = node.id;
    run.currentSceneVariant = _env.sceneVariant || resolvedVariant || node.type;
    run.currentSceneName = _env.sceneName || node.sceneName || node.label;
    run.portalOpen = false;
    run.portalPos = _env.portalPos || { x: 0, z: -10.2 };
    run.ambushActive = false;
    run.shopStock = [];
    run.activeEvent = null;
    run.campResolved = false;
    run.roomInteractTarget = (_env && _env.interactTarget) ? Object.assign({ resolved: false }, _env.interactTarget) : null;
    run.activeInteractPrompt = null;
    run.readyFlags = { player: false, partner: !isCoopHuman };
    if (NS.state.coop) {
      NS.state.coop.selfReady = false;
      NS.state.coop.peerReady = false;
    }

    var p = NS.state.player;
    var partner = NS.state.partner;
    // Phase 3B.2 Slot-Symmetric Spawns: P1 ALWAYS spawns at (-1.0, 8.2), P2 ALWAYS spawns at (1.4, 8.6) on BOTH screens!
    var pSlot2 = !!(p && p.slot === 'P2');
    prepareActorForNewRoom(p, pSlot2 ? 1.4 : -1.0, pSlot2 ? 8.6 : 8.2);
    prepareActorForNewRoom(partner, pSlot2 ? -1.0 : 1.4, pSlot2 ? 8.2 : 8.6);
    if (net && net.ensureActorSlotsAndModes) net.ensureActorSlotsAndModes();

    var chData = NS.data.chapters.chapters[run.chapterId] || NS.data.chapters.chapters.ch1_mist;

    if (node.type === 'combat' || node.type === 'elite' || node.type === 'boss') {
      NS.state.mode = 'dungeon';
      run.roomDamageTaken = false;
      run.currentWave = 1;
      if (node.type === 'boss') {
        run.totalWaves = 1;
        run.waveQueue = [];
        spawnEnemyFromDef(chData.bossId, 0, -4.5);
      } else if (node.type === 'elite') {
        run.totalWaves = chData.eliteWaves.length;
        run.waveQueue = chData.eliteWaves.slice(1);
        spawnWave(chData.eliteWaves[0]);
      } else {
        var waveCount = NS.utils.prng() < 0.5 ? 2 : 3;
        var selected = [];
        for (var w = 0; w < waveCount; w++) {
          var baseWave = chData.normalWaves[w % chData.normalWaves.length];
          selected.push(NS.data.chapters.getEscalatedWave(baseWave, run.countedRoomsCleared || 0, w === 0));
        }
        run.totalWaves = selected.length;
        run.waveQueue = selected.slice(1);
        spawnWave(selected[0]);
      }
      if (node.id === 'n_start' && !run.stage1HintShown) {
        run.stage1HintShown = true;
        if (NS.engine.ui && NS.engine.ui.showStage1Hint) NS.engine.ui.showStage1Hint();
      }
    } else if (node.type === 'shop') {
      // Phase 3B.1 Option A: NO auto-popup on room entry! Player walks up to stall (<= 2.8m) to interact
      NS.state.mode = 'noncombat';
      run.portalOpen = true;
      _env.setPortalOpen(true, true);
      run.shopStock = NS.data.cards.rollShopStock(run.chapterIndex, p.weaponId, p.relics, p.stageCards, {
        chapterId: run.chapterId,
        discountPct: (p.computedMods && p.computedMods.shopDiscountPct) || 0,
        rarityBoostPct: (p.computedMods && p.computedMods.rarityBoostPct) || 0
      });
      markNodeCleared(node);
    } else if (node.type === 'camp') {
      // Phase 3B.1 Option A: NO auto-popup on room entry! Player walks up to campfire (<= 2.8m) to interact
      NS.state.mode = 'noncombat';
      run.portalOpen = true;
      _env.setPortalOpen(true, true);
      markNodeCleared(node);
    } else if (node.type === 'event') {
      // Phase 3B.1 Option A: NO auto-popup on room entry! Player walks up to monolith (<= 3.0m) to investigate
      NS.state.mode = 'noncombat';
      run.portalOpen = false;
      _env.setPortalOpen(false);
      run.activeEvent = NS.data.cards.rollRandomEvent(run.chapterId);
    }

    updateBoundingBoxes();
    if (NS.state.debug.showColliders) rebuildColliderHelpers();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged(NS.state.mode);
    return true;
  }

  function restoreStandingRig(actor) {
    if (!actor) return;
    actor.downed = false;
    actor.spectating = false;
    actor.bleedTimer = 0;
    actor.reviveProgress = 0;
    actor.actionState = 'IDLE';
    actor.stateTimer = 0;
    actor.hitstopTimer = 0;
    actor.y = 0;
    if (actor.rig) {
      actor.rig.group.visible = true;
      actor.rig.group.position.set(actor.x, 0, actor.z);
      actor.rig.group.rotation.set(0, actor.facing || 0, 0);
      if (actor.rig.setRescueRing) actor.rig.setRescueRing(false, 0);
      if (actor.rig.setAura) actor.rig.setAura(0, 1, null);
      if (actor.rig.restoreStandingPose) actor.rig.restoreStandingPose();
    }
  }

  function prepareActorForNewRoom(actor, x, z) {
    if (!actor) return;
    var wasOut = !!(actor.spectating || actor.downed);
    if (wasOut) {
      actor.hp = Math.max(1, Math.round(actor.maxHp * 0.30));
    }
    var safePos = findClearPosition(x, z, actor.radius);
    actor.x = safePos.x;
    actor.z = safePos.z;
    actor.facing = Math.PI;
    if (wasOut) {
      restoreStandingRig(actor);
    } else {
      actor.actionState = 'IDLE';
      actor.stateTimer = 0;
      actor.hitstopTimer = 0;
    }
    actor.chargeSec = 0;
    actor.chargeRatio = 0;
    actor.reloading = false;
    actor.reloadTimer = 0;
    if (actor.maxAmmo > 0) actor.ammo = actor.maxAmmo;
    var roomShieldAmt = (actor.computedMods && actor.computedMods.roomStartShield) || 0;
    if (actor.isPlayer && actor.computedMods && actor.computedMods.roomStartShieldPct > 0) {
      roomShieldAmt += Math.round(actor.maxHp * actor.computedMods.roomStartShieldPct);
    }
    if (roomShieldAmt > 0) {
      actor.shieldHp = Math.max(actor.shieldHp, roomShieldAmt);
      actor.shieldTimer = 18.0;
    }
    if (actor.rig) {
      actor.rig.group.visible = true;
      actor.rig.group.position.set(actor.x, 0, actor.z);
      actor.rig.group.rotation.y = actor.facing;
      if (actor.rig.setRescueRing) actor.rig.setRescueRing(false, 0);
    }
  }

  function markNodeCleared(node) {
    var run = NS.state.run;
    if (!node) return;
    if (run.clearedNodeIds.indexOf(node.id) === -1) {
      run.clearedNodeIds.push(node.id);
      if (node.counted) run.countedRoomsCleared += 1;
    }
  }

  function awardRunMetaCurrencies(baseAmt) {
    var run = NS.state.run;
    if (!run.active) return;
    var ec = run.earnedCurrencies;
    var amt = Math.max(0, Math.round(baseAmt || 0));
    ec.crystal = (ec.crystal || 0) + amt;
    var p = NS.state.player;
    var arch = (p && NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(p.weaponId)
      : (p ? p.role : 'melee');
    if (arch === 'ranged') {
      ec.ranged_glyph = (ec.ranged_glyph || 0) + amt;
    } else {
      ec.melee_seal = (ec.melee_seal || 0) + amt;
    }
  }

  // Calibrated Ch1 Lv.6~7 XP curve: 145 + (Lv - 1) * 40
  function grantSharedXp(amount) {
    var run = NS.state.run;
    if (!run.active || amount <= 0) return;
    run.sharedXp += amount;
    var leveled = false;
    while (run.sharedXp >= run.nextLevelXp) {
      run.sharedXp -= run.nextLevelXp;
      run.sharedLevel += 1;
      run.nextLevelXp = Math.round(NS.config.XP_BASE_LEVEL + (run.sharedLevel - 1) * NS.config.XP_STEP_LEVEL);
      run.pendingUpgradeDrafts += 1;
      leveled = true;

      if (run.sharedLevel >= NS.config.PROMOTION_LEVEL && !run.classChangeDone && run.difficulty === 1) {
        run.pendingClassChange = true;
      }

      recomputeActorMods(NS.state.player);
      recomputeActorMods(NS.state.partner);
    }

    if (leveled) {
      var p = NS.state.player;
      if (p) spawnVfxMesh('ring', { x: p.x, z: p.z, color: 0xfde047, targetRadius: 3.0, life: 0.48 });
      if (NS.engine.audio) NS.engine.audio.playLevelUp();
      if (NS.engine.ui) {
        NS.engine.ui.spawnFloatingText({ x: p.x, y: 2.6, z: p.z }, 'LV.' + run.sharedLevel + ' 升級!', 'poise');
        if (NS.state.mode === 'dungeon' && NS.engine.ui.showLevelUpBanner) {
          NS.engine.ui.showLevelUpBanner(run.sharedLevel);
        }
      }
    }
  }

  function forceLevelUp() {
    if (!NS.config.IS_LOCAL_DEV) return false;
    var run = NS.state.run;
    if (!run.active) startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
    var needed = Math.max(1, NS.state.run.nextLevelXp - NS.state.run.sharedXp);
    grantSharedXp(needed);
    if (NS.state.mode === 'noncombat') advanceRewardQueue();
    return true;
  }

  function onRoomCombatCleared() {
    var run = NS.state.run;
    var node = getMapNode(run.currentNodeId);
    markNodeCleared(node);
    if (!run.roomDamageTaken) {
      run.noHitRoomsCleared = (run.noHitRoomsCleared || 0) + 1;
    }
    run.portalOpen = true;
    if (_env && _env.setPortalOpen) _env.setPortalOpen(true);
    if (NS.engine.audio) NS.engine.audio.playPortalOpen();

    if (node && node.type === 'boss') {
      handleBossVictory();
      return;
    }

    var isElite = node && node.type === 'elite';
    awardRunMetaCurrencies(isElite ? 22 : 12, isElite ? 20 : 10, isElite ? 18 : 10);

    if (node && (node.type === 'combat' || node.type === 'elite')) {
      run.pendingStageDraft = true;
    }
    if (isElite) {
      var p = NS.state.player;
      var drop = NS.data.cards.rollRelic({
        excludeIds: p.relics,
        allowBoss: false,
        rarityBoostPct: (p && p.computedMods && p.computedMods.rarityBoostPct) || 0
      });
      if (drop) run.pendingRelicDrop = drop.id;
    }

    run.rewardQueueTotal =
      ((run.pendingClassChange && !run.classChangeDone) ? 1 : 0) +
      (run.pendingUpgradeDrafts || 0) +
      (run.pendingStageDraft ? 1 : 0);
    run.rewardQueueIndex = 0;

    advanceRewardQueue();
  }

  function advanceRewardQueue() {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;

    if (run.pendingClassChange && !run.classChangeDone) {
      run.rewardQueueIndex = (run.rewardQueueIndex || 0) + 1;
      run.rewardQueueTotal = Math.max(run.rewardQueueTotal || 1, run.rewardQueueIndex);
      var branches = p.role === 'melee'
        ? ['melee_shield', 'melee_greatsword', 'melee_dualblade']
        : ['ranged_longbow', 'ranged_crossbow', 'ranged_magicbow'];
      run.activeDraft = {
        type: 'class_change',
        title: 'Lv.4 武器轉職三選一',
        allowReroll: false,
        queueIndex: run.rewardQueueIndex,
        queueTotal: run.rewardQueueTotal,
        choices: branches.map(function (wId) {
          var w = NS.data.weapons[wId];
          return {
            id: w.id,
            name: w.name,
            subtitle: w.subtitle,
            skill1: w.skill1.name,
            skill2: w.skill2.name,
            chargeName: w.charge.name
          };
        })
      };
      NS.state.mode = 'reward';
      if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
      return;
    }

    if (run.pendingUpgradeDrafts > 0) {
      var uChoices = NS.data.cards.rollUpgradeChoices(p.upgradeCards, 3, p.role);
      if (uChoices.length > 0) {
        run.rewardQueueIndex = (run.rewardQueueIndex || 0) + 1;
        run.rewardQueueTotal = Math.max(run.rewardQueueTotal || 1, run.rewardQueueIndex + (run.pendingUpgradeDrafts - 1) + (run.pendingStageDraft ? 1 : 0));
        run.activeDraft = {
          type: 'upgrade',
          title: '▲ 等級提升 · 基礎屬性強化（Lv.' + run.sharedLevel + '）',
          allowReroll: false,
          queueIndex: run.rewardQueueIndex,
          queueTotal: run.rewardQueueTotal,
          choices: uChoices
        };
        NS.state.mode = 'reward';
        if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
        return;
      }
      run.pendingUpgradeDrafts = 0;
    }

    if (run.pendingStageDraft) {
      var sChoices = NS.data.cards.rollStageChoices(
        run.chapterIndex,
        p.weaponId,
        p.stageCards,
        3,
        (p && p.computedMods && p.computedMods.rarityBoostPct) || 0
      );
      if (sChoices.length > 0) {
        run.rewardQueueIndex = (run.rewardQueueIndex || 0) + 1;
        run.rewardQueueTotal = Math.max(run.rewardQueueTotal || 1, run.rewardQueueIndex);
        run.activeDraft = {
          type: 'stage',
          title: '✦ 通關戰利 · 技能流派覺醒（' + getWeapon(p.weaponId).name + '）',
          allowReroll: true,
          queueIndex: run.rewardQueueIndex,
          queueTotal: run.rewardQueueTotal,
          choices: sChoices
        };
        NS.state.mode = 'reward';
        if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
        return;
      }
      run.pendingStageDraft = false;
    }

    if (run.pendingRelicDrop) {
      var relicId = run.pendingRelicDrop;
      if (p.relics.length < NS.config.RELIC_MAX_SLOTS) {
        equipRelicOnActor(p, relicId);
        if (partner && partner.relics.length < NS.config.RELIC_MAX_SLOTS && (!NS.engine.net || !NS.engine.net.isPeerHumanControlled())) {
          var aiRelic = NS.data.cards.rollRelic({ excludeIds: partner.relics, allowBoss: false });
          if (aiRelic) equipRelicOnActor(partner, aiRelic.id);
        }
        run.pendingRelicDrop = null;
        if (run.bossCleared) {
          finalizeRunSummary(true, 'clear');
          return;
        }
      } else {
        run.activeDraft = {
          type: 'relic_replace',
          title: '遺物欄位已滿（6/6）— 選擇替換或分解',
          allowReroll: false,
          relic: NS.data.cards.relics[relicId]
        };
        NS.state.mode = 'reward';
        if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
        return;
      }
    }

    run.activeDraft = null;
    if (run.bossCleared) {
      finalizeRunSummary(true, 'clear');
      return;
    }
    NS.state.mode = 'noncombat';
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('noncombat');
  }

  function promoteActorWeapon(actor, newWeaponId) {
    var w = NS.data.weapons[newWeaponId];
    if (!actor || !w) return false;
    var hpRatio = actor.maxHp > 0 ? (actor.hp / actor.maxHp) : 1;
    actor.weaponId = w.id;
    actor.role = w.role;
    actor.actionState = 'IDLE';
    actor.cdSkill1 = 0;
    actor.cdSkill2 = 0;
    actor.reloading = false;
    actor.reloadTimer = 0;
    actor.maxAmmo = 0;
    recomputeActorMods(actor);
    actor.hp = Math.max(1, Math.round(actor.maxHp * hpRatio));
    actor.ammo = actor.maxAmmo;

    if (actor.rig) {
      var cos = NS.state.meta.cosmetics;
      var skinId = actor.isPlayer ? resolvePlayerSkinForWeapon(w.id) : 'skin_default';
      var colors = actor.isPlayer
        ? { hairColor: cos.hairColor, outfitColor: cos.outfitColor, weaponAuraEnabled: isWeaponAuraActive() }
        : { hairColor: '#d8dee9', outfitColor: actor.role === 'ranged' ? '#2f6f4e' : '#9c7a3c', weaponAuraEnabled: false };
      actor.rig.applyWeaponAndSkin(w.id, skinId, colors);
    }
    spawnVfxMesh('pillar', { x: actor.x, z: actor.z, color: w.accentHex, life: 0.45 });
    spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: w.accentHex, targetRadius: 3.2, life: 0.42 });

    // Phase 3C Dynamic Lv.4 Branch Activation: immediately activate matching T2/T3 build & show toast banner!
    if (actor.isPlayer && NS.state.run && NS.state.run.active && NS.data.meta && NS.data.meta.getActiveBranchBuildLabel) {
      var activeBuildLabel = NS.data.meta.getActiveBranchBuildLabel(NS.state.meta, w.id);
      if (activeBuildLabel) {
        actor._lastActivatedBuildLabel = activeBuildLabel;
        if (NS.engine.ui) {
          NS.engine.ui.showToast('已激活專精流派：' + activeBuildLabel);
          NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.75, z: actor.z }, '已激活專精流派：' + activeBuildLabel, 'poise');
        }
      }
    }
    return true;
  }

  function pickClassChange(weaponId) {
    var run = NS.state.run;
    if (!run.activeDraft || run.activeDraft.type !== 'class_change') return false;
    promoteActorWeapon(NS.state.player, weaponId);
    if (NS.state.partner && NS.engine.ai && (!NS.engine.net || !NS.engine.net.isPeerHumanControlled())) {
      var aiWeapon = NS.engine.ai.autoChooseClassChange(NS.state.partner);
      if (aiWeapon) promoteActorWeapon(NS.state.partner, aiWeapon);
    }
    run.pendingClassChange = false;
    run.classChangeDone = true;
    run.activeDraft = null;
    if (NS.engine.audio) NS.engine.audio.playLevelUp();
    if (NS.engine.ui) NS.engine.ui.showToast('武器轉職完成：' + getWeapon(weaponId).name);
    advanceRewardQueue();
    return true;
  }

  function pickUpgradeCard(cardId) {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!run.activeDraft || run.activeDraft.type !== 'upgrade') return false;
    var def = NS.data.cards.upgradeCards[cardId];
    if (!def) return false;

    p.upgradeCards[cardId] = Math.min(def.maxLevel, (p.upgradeCards[cardId] || 0) + 1);
    recomputeActorMods(p);

    if (partner && NS.engine.ai && (!NS.engine.net || !NS.engine.net.isPeerHumanControlled())) {
      var aiChoices = NS.data.cards.rollUpgradeChoices(partner.upgradeCards, 3, partner.role);
      var aiPick = NS.engine.ai.autoChooseUpgradeCard(partner, aiChoices);
      if (aiPick) {
        var aiDef = NS.data.cards.upgradeCards[aiPick];
        partner.upgradeCards[aiPick] = Math.min(aiDef.maxLevel, (partner.upgradeCards[aiPick] || 0) + 1);
        recomputeActorMods(partner);
      }
    }

    run.pendingUpgradeDrafts = Math.max(0, run.pendingUpgradeDrafts - 1);
    run.activeDraft = null;
    if (NS.engine.audio) NS.engine.audio.playPickup();
    advanceRewardQueue();
    return true;
  }

  function pickStageCard(cardId) {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!run.activeDraft || run.activeDraft.type !== 'stage') return false;
    var def = NS.data.cards.stageCards[cardId];
    if (!def) return false;

    if (p.stageCards.indexOf(cardId) === -1) {
      p.stageCards.push(cardId);
      recomputeActorMods(p);
    }

    if (partner && NS.engine.ai && (!NS.engine.net || !NS.engine.net.isPeerHumanControlled())) {
      var aiChoices = NS.data.cards.rollStageChoices(run.chapterIndex, partner.weaponId, partner.stageCards, 3);
      var aiPick = NS.engine.ai.autoChooseStageCard(partner, aiChoices);
      if (aiPick && partner.stageCards.indexOf(aiPick) === -1) {
        partner.stageCards.push(aiPick);
        recomputeActorMods(partner);
      }
    }

    run.pendingStageDraft = false;
    run.activeDraft = null;
    if (NS.engine.audio) NS.engine.audio.playPickup();
    advanceRewardQueue();
    return true;
  }

  function rerollCurrentDraft(useFree) {
    var run = NS.state.run;
    var p = NS.state.player;
    if (!run.activeDraft || !run.activeDraft.allowReroll) return false;

    if (useFree) {
      if (p.freeRerollsLeft <= 0) return false;
      p.freeRerollsLeft -= 1;
    } else {
      var cost = NS.data.cards.getRerollGoldCost(p.rerollCount);
      if (p.gold < cost) return false;
      p.gold -= cost;
      p.rerollCount += 1;
    }

    if (run.activeDraft.type === 'upgrade') {
      run.activeDraft.choices = NS.data.cards.rollUpgradeChoices(p.upgradeCards, 3, p.role);
    } else if (run.activeDraft.type === 'stage') {
      run.activeDraft.choices = NS.data.cards.rollStageChoices(run.chapterIndex, p.weaponId, p.stageCards, 3);
    }
    if (NS.engine.audio) NS.engine.audio.playUiClick();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
    return true;
  }

  function equipRelicOnActor(actor, relicId) {
    if (!actor || !NS.data.cards.relics[relicId]) return false;
    if (actor.relics.length >= NS.config.RELIC_MAX_SLOTS) return false;
    actor.relics.push(relicId);
    var rDef = NS.data.cards.relics[relicId];
    if (rDef.mods && rDef.mods.bonusFreeReroll) actor.freeRerollsLeft += rDef.mods.bonusFreeReroll;
    recomputeActorMods(actor);
    return true;
  }

  function resolveRelicReplace(replaceSlotIdx) {
    var run = NS.state.run;
    var p = NS.state.player;
    if (!run.pendingRelicDrop) return false;
    var relicId = run.pendingRelicDrop;
    var rDef = NS.data.cards.relics[relicId];

    if (replaceSlotIdx === -1) {
      p.gold += (rDef ? rDef.salvageGold : 35);
    } else if (replaceSlotIdx >= 0 && replaceSlotIdx < p.relics.length) {
      var oldId = p.relics[replaceSlotIdx];
      p.relics[replaceSlotIdx] = relicId;
      recomputeActorMods(p);
      spawnGroundRelic(oldId, p.x + 1.2, p.z);
    }
    run.pendingRelicDrop = null;
    run.activeDraft = null;
    if (NS.engine.audio) NS.engine.audio.playPickup();
    advanceRewardQueue();
    return true;
  }

  function isNonCombatEditable() {
    var m = NS.state.mode;
    return m === 'noncombat' || m === 'shop' || m === 'camp' || m === 'reward';
  }

  function spawnGroundRelic(relicId, x, z) {
    var def = NS.data.cards.relics[relicId];
    if (!def || !_scene) return;
    var clearPos = findClearPosition(x, z, 0.45);
    var mesh = NS.engine.rig.createGroundRelicMesh(def, _roomTracker);
    mesh.position.set(clearPos.x, 0, clearPos.z);
    _scene.add(mesh);
    NS.state.groundRelics.push({ relicId: relicId, x: clearPos.x, z: clearPos.z, mesh: mesh });
  }

  function dropRelicToGround(slotIdx) {
    if (!isNonCombatEditable()) {
      if (NS.engine.ui) NS.engine.ui.showToast('戰鬥中不可調整遺物');
      return false;
    }
    var p = NS.state.player;
    if (!p || slotIdx < 0 || slotIdx >= p.relics.length) return false;
    var relicId = p.relics.splice(slotIdx, 1)[0];
    recomputeActorMods(p);
    spawnGroundRelic(relicId, p.x + 1.1, p.z + 0.4);
    if (NS.engine.audio) NS.engine.audio.playUiClick();
    if (NS.engine.ui) NS.engine.ui.showToast('已丟出遺物：' + NS.data.cards.relics[relicId].name);
    return true;
  }

  function salvageRelic(slotIdx) {
    if (!isNonCombatEditable()) {
      if (NS.engine.ui) NS.engine.ui.showToast('戰鬥中不可分解遺物');
      return false;
    }
    var p = NS.state.player;
    if (!p || slotIdx < 0 || slotIdx >= p.relics.length) return false;
    var relicId = p.relics.splice(slotIdx, 1)[0];
    var def = NS.data.cards.relics[relicId];
    var gold = def ? def.salvageGold : 35;
    p.gold += gold;
    recomputeActorMods(p);
    if (NS.engine.audio) NS.engine.audio.playPickup();
    if (NS.engine.ui) NS.engine.ui.showToast('分解 ' + (def ? def.name : relicId) + '，獲得 +' + gold + ' 金幣');
    return true;
  }

  function pickupGroundRelic(actor, groundIdx) {
    var list = NS.state.groundRelics;
    if (!actor || groundIdx < 0 || groundIdx >= list.length) return false;
    if (actor.relics.length >= NS.config.RELIC_MAX_SLOTS) return false;
    var item = list.splice(groundIdx, 1)[0];
    if (item.mesh && _roomTracker) _roomTracker.release(item.mesh);
    equipRelicOnActor(actor, item.relicId);
    if (NS.engine.audio) NS.engine.audio.playPickup();
    if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.3, z: actor.z }, actor.name + ' 拾取遺物', 'heal');
    return true;
  }

  function buyShopItem(index) {
    var run = NS.state.run;
    var p = NS.state.player;
    var item = run.shopStock[index];
    if (!item || item.sold || p.gold < item.price) return false;

    if (item.type === 'relic') {
      if (p.relics.length >= NS.config.RELIC_MAX_SLOTS) {
        p.gold -= item.price;
        item.sold = true;
        run.pendingRelicDrop = item.id;
        advanceRewardQueue();
        return true;
      }
      p.gold -= item.price;
      item.sold = true;
      equipRelicOnActor(p, item.id);
    } else if (item.type === 'stage_card') {
      p.gold -= item.price;
      item.sold = true;
      if (p.stageCards.indexOf(item.id) === -1) {
        p.stageCards.push(item.id);
        recomputeActorMods(p);
      }
    } else if (item.type === 'service_heal') {
      p.gold -= item.price;
      item.sold = true;
      p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.5));
      p.potionCharges = NS.config.POTION_MAX_CHARGES;
      p.potionProgress = 0;
    }

    if (NS.engine.audio) NS.engine.audio.playPickup();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged(NS.state.mode);
    return true;
  }

  function openRoomInteractModal() {
    var run = NS.state.run;
    var target = run && run.roomInteractTarget;
    if (!run || !run.active || !target || target.resolved) return false;
    if (NS.state.mode !== 'noncombat') return false;
    if (target.kind === 'shop') {
      NS.state.mode = 'shop';
    } else if (target.kind === 'camp') {
      if (run.campResolved) return false;
      NS.state.mode = 'camp';
    } else if (target.kind === 'event') {
      if (!run.activeEvent) return false;
      NS.state.mode = 'event';
    } else {
      return false;
    }
    run.activeInteractPrompt = null;
    if (NS.engine.audio) NS.engine.audio.playUiClick();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged(NS.state.mode);
    return true;
  }

  function closeRoomInteractModal() {
    var run = NS.state.run;
    if (!run || !run.active) return false;
    if (NS.state.mode === 'shop' || NS.state.mode === 'camp' || NS.state.mode === 'event') {
      NS.state.mode = 'noncombat';
      if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('noncombat');
      return true;
    }
    return false;
  }

  function chooseCampOption(option) {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (run.campResolved) return false;
    run.campResolved = true;
    if (run.roomInteractTarget && run.roomInteractTarget.kind === 'camp') {
      run.roomInteractTarget.resolved = true;
      run.activeInteractPrompt = null;
    }
    if (_env && _env.setInteractRingVisible) _env.setInteractRingVisible(false);

    if (option === 'rest') {
      p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.6));
      p.potionCharges = NS.config.POTION_MAX_CHARGES;
      p.potionProgress = 0;
      if (partner) {
        partner.hp = Math.min(partner.maxHp, partner.hp + Math.round(partner.maxHp * 0.6));
        partner.potionCharges = NS.config.POTION_MAX_CHARGES;
      }
      if (NS.engine.audio) NS.engine.audio.playPotion();
      if (NS.engine.ui) NS.engine.ui.showToast('營地休整：回復 60% 生命並補滿藥水');
      NS.state.mode = 'noncombat';
      if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('noncombat');
    } else {
      var ownedIds = Object.keys(p.upgradeCards).filter(function (id) {
        return (p.upgradeCards[id] || 0) < NS.data.cards.upgradeCards[id].maxLevel;
      });
      if (ownedIds.length > 0) {
        var pickId = NS.utils.prngPick(ownedIds);
        p.upgradeCards[pickId] += 1;
        recomputeActorMods(p);
        if (NS.engine.audio) NS.engine.audio.playLevelUp();
        if (NS.engine.ui) NS.engine.ui.showToast('營地鍛造：' + NS.data.cards.upgradeCards[pickId].name + ' 升至 Lv.' + p.upgradeCards[pickId]);
        NS.state.mode = 'noncombat';
        if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('noncombat');
      } else {
        var rel = NS.data.cards.rollRelic({ excludeIds: p.relics, allowBoss: false });
        if (rel) {
          run.pendingRelicDrop = rel.id;
          advanceRewardQueue();
        } else {
          NS.state.mode = 'noncombat';
          if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('noncombat');
        }
      }
    }
    return true;
  }

  function chooseEventOption(choiceIndex) {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!run.activeEvent) return false;
    var ch = run.activeEvent.choices[choiceIndex];
    if (!ch) return false;

    if (ch.hpCostPct) p.hp = Math.max(1, p.hp - Math.round(p.maxHp * ch.hpCostPct));
    if (ch.healPct) {
      p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * ch.healPct));
      if (partner) partner.hp = Math.min(partner.maxHp, partner.hp + Math.round(partner.maxHp * ch.healPct));
    }
    if (ch.potionAdd) p.potionCharges = Math.min(NS.config.POTION_MAX_CHARGES, p.potionCharges + ch.potionAdd);
    if (ch.goldDelta) {
      p.gold += ch.goldDelta;
      if (partner) partner.gold += ch.goldDelta;
    }
    if (ch.extraUpgradeDraft) run.pendingUpgradeDrafts += ch.extraUpgradeDraft;
    if (ch.xpBonus) grantSharedXp(ch.xpBonus);
    if (ch.rewardRelic) {
      var rel = NS.data.cards.rollRelic({
        excludeIds: p.relics,
        allowBoss: false,
        chapterId: ch.preferChapterTheme || run.chapterId,
        chapterIdx: run.chapterIndex
      });
      if (rel) run.pendingRelicDrop = rel.id;
    }

    run.activeEvent = null;
    if (run.roomInteractTarget && run.roomInteractTarget.kind === 'event') {
      run.roomInteractTarget.resolved = true;
      run.activeInteractPrompt = null;
    }
    if (_env && _env.setInteractRingVisible) _env.setInteractRingVisible(false);

    var ambushRoll = NS.utils.prng();
    if (ch.ambushChance > 0 && ambushRoll < ch.ambushChance) {
      run.ambushActive = true;
      run.currentWave = 1;
      run.totalWaves = 1;
      run.waveQueue = [];
      NS.state.mode = 'dungeon';
      if (_env && _env.setAmbushState) _env.setAmbushState(true);
      var chData = NS.data.chapters.chapters[run.chapterId] || NS.data.chapters.chapters.ch1_mist;
      spawnWave(chData.ambushWave);
      if (NS.engine.audio) NS.engine.audio.playWarning();
      if (NS.engine.ui) {
        NS.engine.ui.showToast('觸發伏擊戰！古碑與幽泉染紅，清空敵人即可前進');
        if (NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('dungeon');
      }
    } else {
      var node = getMapNode(run.currentNodeId);
      markNodeCleared(node);
      awardRunMetaCurrencies(10, 8, 12);
      run.portalOpen = true;
      if (_env && _env.setPortalOpen) _env.setPortalOpen(true);
      advanceRewardQueue();
    }
    return true;
  }

  function onBothCoopPlayersReady() {
    var run = NS.state.run;
    if (!run.active) return false;
    var cur = getMapNode(run.currentNodeId);
    if (cur && cur.next && cur.next.length > 0) {
      NS.state.mode = 'map';
      if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('map');
    } else {
      finalizeRunSummary(true, 'clear');
    }
    return true;
  }

  function confirmNonCombatReady() {
    var run = NS.state.run;
    if (!run.active) return false;
    run.readyFlags.player = true;
    var net = NS.engine.net;
    if (run.mode === 'coop' && net && net.isCoopActive()) {
      net.sendReadyState(true);
      if (!net.isPeerHumanControlled()) {
        run.readyFlags.partner = true;
      }
      if (run.readyFlags.player && run.readyFlags.partner) {
        onBothCoopPlayersReady();
      } else if (NS.engine.ui) {
        NS.engine.ui.showToast('已準備完成，等待隊友確認（無倒數限制）');
      }
      return true;
    }
    if (run.readyFlags.player && run.readyFlags.partner) {
      onBothCoopPlayersReady();
    }
    return true;
  }

  function handleBossVictory() {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    run.bossCleared = true;

    p.downed = false;
    p.spectating = false;
    p.hp = p.maxHp;
    p.potionCharges = NS.config.POTION_MAX_CHARGES;
    p.potionProgress = 0;

    if (partner) {
      partner.downed = false;
      partner.spectating = false;
      partner.hp = partner.maxHp;
      partner.potionCharges = NS.config.POTION_MAX_CHARGES;
      partner.potionProgress = 0;
    }

    awardRunMetaCurrencies(55, 50, 45);
    var chData = NS.data.chapters.chapters[run.chapterId] || NS.data.chapters.chapters.ch1_mist;
    run.pendingClassChange = false;
    run.pendingUpgradeDrafts = 0;
    run.pendingStageDraft = false;
    run.pendingRelicDrop = chData.bossRelicId || 'boss_mist_heart';

    var bossObjDef = NS.data.chapters.enemies[chData.bossId];
    var bossDispName = (bossObjDef && bossObjDef.name) || '遠古樹靈守衛';
    if (NS.engine.audio) NS.engine.audio.playLevelUp();
    if (NS.engine.ui) NS.engine.ui.showToast('擊敗' + bossDispName + '！獲得跨章犒賞與傳說遺物');

    advanceRewardQueue();
  }

  function finalizeRunSummary(victory, reason) {
    var run = NS.state.run;
    if (!run.active && run.summary) return run.summary;

    var p = NS.state.player;
    var partner = NS.state.partner;
    var meta = NS.state.meta;
    if (!meta.currencies) meta.currencies = { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
    if (!meta.stats) meta.stats = NS.createDefaultMetaSave().stats;
    if (!meta.clearedChapters) meta.clearedChapters = { diff_1: [], diff_2: [], diff_3: [] };
    if (!meta.weaponClears) meta.weaponClears = NS.createDefaultMetaSave().weaponClears;

    // Phase 3C Rebalanced Economy:
    // Diff I Ch1 Room 3-4 wipe ~ 18-28; Ch1 Clear ~ 45-55 (+25 first-clear bonus); Diff mults 1.0x / 1.75x / 2.8x
    // crystal awarded to ALL roles; melee_seal ONLY for melee; ranged_glyph ONLY for ranged!
    var diff = Math.max(1, Math.min(3, run.difficulty || 1));
    var diffDef = (NS.data.chapters && NS.data.chapters.difficulties && NS.data.chapters.difficulties['diff_' + diff]) || { metaMult: 1.0 };
    var diffMult = diffDef.metaMult || (diff === 3 ? 2.8 : (diff === 2 ? 1.75 : 1.0));
    var chId = run.chapterId || 'ch1_mist';
    var econBase = (NS.data.chapters && NS.data.chapters.economyBaselines && NS.data.chapters.economyBaselines[chId]) ||
      { wipeMin: 18, wipeMax: 28, clearBase: 50, clearMin: 45, clearMax: 55, firstClearBonus: 25 };

    var diffKey = 'diff_' + diff;
    var alreadyClearedChapter = !!(meta.clearedChapters[diffKey] && meta.clearedChapters[diffKey].indexOf(chId) !== -1);
    var firstClearBonus = 0;
    var basePerCurrency = 0;
    var roomsCleared = Math.max(0, run.countedRoomsCleared | 0);
    var kills = Math.max(0, run.killsThisRun | 0);
    var pPoiseBreaks = (p && p.stats ? p.stats.poiseBreaks : 0);

    if (victory) {
      var rawClear = econBase.clearMin + Math.min(econBase.clearMax - econBase.clearMin, Math.floor(kills * 0.16) + pPoiseBreaks * 2);
      basePerCurrency = Math.round(NS.utils.clamp(rawClear, econBase.clearMin, econBase.clearMax) * diffMult);
      if (!alreadyClearedChapter) {
        firstClearBonus = Math.round((econBase.firstClearBonus || 25) * diffMult);
      }
    } else {
      var wipeProgress = roomsCleared >= 3
        ? NS.utils.clamp(econBase.wipeMin + (roomsCleared - 3) * 4 + Math.min(5, Math.floor(kills * 0.15) + pPoiseBreaks), econBase.wipeMin, econBase.wipeMax)
        : Math.max(6, Math.min(econBase.wipeMin - 1, 6 + roomsCleared * 5 + Math.floor(kills * 0.15)));
      basePerCurrency = Math.round(wipeProgress * diffMult);
    }

    var totalPerCurrency = basePerCurrency + firstClearBonus;
    var pArch = (p && NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(p.weaponId)
      : (p ? p.role : 'melee');

    var earnedCrystal = totalPerCurrency;
    var earnedMeleeSeal = pArch === 'melee' ? totalPerCurrency : 0;
    var earnedRangedGlyph = pArch === 'ranged' ? totalPerCurrency : 0;

    meta.currencies.crystal = Math.min(999999, (meta.currencies.crystal || 0) + earnedCrystal);
    meta.currencies.melee_seal = Math.min(999999, (meta.currencies.melee_seal || 0) + earnedMeleeSeal);
    meta.currencies.ranged_glyph = Math.min(999999, (meta.currencies.ranged_glyph || 0) + earnedRangedGlyph);

    // Update persistent combat achievement stats
    meta.stats.totalRuns = (meta.stats.totalRuns || 0) + 1;
    meta.stats.totalKills = (meta.stats.totalKills || 0) + kills;
    meta.stats.totalPoiseBreaks = (meta.stats.totalPoiseBreaks || 0) + pPoiseBreaks;
    meta.stats.bestNoHitRooms = Math.max(meta.stats.bestNoHitRooms || 0, run.noHitRoomsCleared || 0);
    meta.stats.maxLevelReached = Math.max(meta.stats.maxLevelReached || 1, run.sharedLevel || 1);
    meta.stats.maxRelicsHeld = Math.max(meta.stats.maxRelicsHeld || 0, p && p.relics ? p.relics.length : 0);

    if (victory) {
      meta.stats.totalClears = (meta.stats.totalClears || 0) + 1;
      meta.stats.highestDiffCleared = Math.max(meta.stats.highestDiffCleared || 0, diff);
      if (pArch === 'melee') meta.stats.meleeClears = (meta.stats.meleeClears || 0) + 1;
      else meta.stats.rangedClears = (meta.stats.rangedClears || 0) + 1;

      if (meta.clearedChapters && Array.isArray(meta.clearedChapters[diffKey]) && meta.clearedChapters[diffKey].indexOf(chId) === -1) {
        meta.clearedChapters[diffKey].push(chId);
      }
      if (p && p.weaponId && meta.weaponClears[p.weaponId] && Array.isArray(meta.weaponClears[p.weaponId][diffKey])) {
        if (meta.weaponClears[p.weaponId][diffKey].indexOf(chId) === -1) {
          meta.weaponClears[p.weaponId][diffKey].push(chId);
        }
      }

      // Phase 3C Strict Unlock Progression:
      // Clear Ch1 -> unlock Ch2; Clear Ch2 -> unlock Ch3; Clear ALL 3 chapters of current diff -> unlock next diff!
      var chNum = chId === 'ch3_void' ? 3 : (chId === 'ch2_forge' ? 2 : 1);
      if (chNum < 3) {
        meta.unlockedChapter = Math.min(3, Math.max(meta.unlockedChapter || 1, chNum + 1));
      }
      var clearedAll3 = meta.clearedChapters[diffKey] &&
        meta.clearedChapters[diffKey].indexOf('ch1_mist') !== -1 &&
        meta.clearedChapters[diffKey].indexOf('ch2_forge') !== -1 &&
        meta.clearedChapters[diffKey].indexOf('ch3_void') !== -1;
      if (clearedAll3) {
        if (diff < 3) {
          meta.unlockedDifficulty = Math.min(3, Math.max(meta.unlockedDifficulty || 1, diff + 1));
        } else {
          meta.weaponAuraUnlocked = true;
        }
      }
    }

    var newlyUnlocked = (NS.data.meta && NS.data.meta.evaluateAchievements)
      ? NS.data.meta.evaluateAchievements(meta)
      : [];
    run.newAchievements = newlyUnlocked;

    if (NS.engine.save && NS.engine.save.saveLocal) {
      NS.engine.save.saveLocal(meta);
    }
    if (NS.engine.net && NS.engine.net.syncLocalProfile) {
      NS.engine.net.syncLocalProfile();
    }
    if (newlyUnlocked.length > 0 && NS.engine.ui) {
      NS.engine.ui.showToast('成就解鎖：' + newlyUnlocked.map(function (a) { return a.name; }).join('、'));
    }

    var summary = {
      victory: !!victory,
      reason: reason || (victory ? 'clear' : 'wipe'),
      difficulty: diff,
      chapterName: (NS.data.chapters.chapters[chId] || NS.data.chapters.chapters.ch1_mist).name,
      roomsCleared: run.countedRoomsCleared,
      sharedLevel: run.sharedLevel,
      baseCurrencyReward: basePerCurrency,
      firstClearBonus: firstClearBonus,
      earnedCurrencies: {
        crystal: earnedCrystal,
        melee_seal: earnedMeleeSeal,
        ranged_glyph: earnedRangedGlyph
      },
      totalMetaCurrencies: {
        crystal: meta.currencies.crystal,
        melee_seal: meta.currencies.melee_seal,
        ranged_glyph: meta.currencies.ranged_glyph
      },
      newAchievements: newlyUnlocked,
      actors: [p, partner].filter(Boolean).map(function (a) {
        return {
          name: a.name,
          role: a.role,
          weaponName: getWeapon(a.weaponId).name,
          weaponId: a.weaponId,
          dmgDealt: a.stats.dmgDealt,
          dmgTakenBlocked: a.stats.dmgTakenBlocked,
          poiseBreaks: a.stats.poiseBreaks,
          revives: a.stats.revives,
          relics: a.relics.slice(),
          stageCardsCount: a.stageCards.length
        };
      })
    };

    run.summary = summary;
    run.active = false;
    NS.state.mode = 'summary';
    if (run.mode === 'coop' && NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost()) {
      NS.engine.net.broadcastRunSummary(victory, reason || (victory ? 'clear' : 'wipe'));
    }
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('summary');
    return summary;
  }

  function retreatRun() {
    if (!NS.state.run.active) return false;
    finalizeRunSummary(false, 'retreat');
    return true;
  }

  function debugJumpRoom(roomOrVariant) {
    if (!NS.config.IS_LOCAL_DEV) return false;
    if (roomOrVariant === 'lobby' || roomOrVariant === 'lobby_campfire') {
      returnToLobby();
      return true;
    }
    var isCh2Jump = typeof roomOrVariant === 'string' && roomOrVariant.indexOf('ch2_') === 0;
    var targetCh = isCh2Jump ? 'ch2_forge' : 'ch1_mist';
    if (!NS.state.run.active || (isCh2Jump && NS.state.run.chapterId !== 'ch2_forge') || (!isCh2Jump && typeof roomOrVariant === 'string' && roomOrVariant.indexOf('ch1_') === 0 && NS.state.run.chapterId !== 'ch1_mist')) {
      startChapterRun({ chapterId: targetCh, difficulty: 1, allowDebugBypass: true });
    }
    var nodes = NS.state.run.mapNodes;
    // First try exact match on sceneVariant
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].sceneVariant === roomOrVariant) {
        enterMapNode(nodes[i].id);
        return true;
      }
    }
    // If jumping to a valid scene variant not present in the randomly rolled branch (e.g. ch2_foundry_core), synthesize a transient node
    var vMeta = NS.data.chapters && NS.data.chapters.sceneVariants && NS.data.chapters.sceneVariants[roomOrVariant];
    if (vMeta) {
      var synId = 'dbg_' + roomOrVariant;
      var exists = getMapNode(synId);
      if (!exists) {
        NS.state.run.mapNodes.push({
          id: synId,
          type: vMeta.roomType || 'combat',
          sceneVariant: roomOrVariant,
          sceneName: vMeta.name,
          label: vMeta.name,
          counted: false,
          tier: 3,
          lane: 1,
          next: ['n_boss']
        });
      }
      enterMapNode(synId);
      return true;
    }
    // Fallback to legacy roomType matching ('combat', 'elite', 'event', 'shop', 'camp', 'boss')
    for (var j = 0; j < nodes.length; j++) {
      if (nodes[j].type === roomOrVariant) {
        enterMapNode(nodes[j].id);
        return true;
      }
    }
    return false;
  }

  function triggerEventAmbushVisual(flag) {
    if (_env && _env.setAmbushState) {
      _env.setAmbushState(!!flag);
      return _env.isAmbushVisualActive ? _env.isAmbushVisualActive() : !!flag;
    }
    return false;
  }

  function debugGrantGoldAndRelic() {
    if (!NS.config.IS_LOCAL_DEV) return false;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!p) return false;
    p.gold += 200;
    if (partner) partner.gold += 200;
    var rel = NS.data.cards.rollRelic({ excludeIds: p.relics, allowBoss: false });
    if (rel) {
      if (p.relics.length < NS.config.RELIC_MAX_SLOTS) equipRelicOnActor(p, rel.id);
      else spawnGroundRelic(rel.id, p.x + 1.4, p.z);
    }
    if (NS.engine.ui) NS.engine.ui.showToast('Debug：+200 金幣與隨機遺物');
    return true;
  }

  function debugSpawnTestMobs() {
    if (!NS.config.IS_LOCAL_DEV) return false;
    var p = NS.state.player;
    if (!p) return false;
    var spawnIds = ['mist_stalker', 'spore_archer', 'moss_warden'];
    var offsets = [[-3.4, -3.6], [3.6, -3.4], [0.2, -5.2]];
    for (var i = 0; i < spawnIds.length; i++) {
      spawnEnemyFromDef(spawnIds[i], offsets[i][0], offsets[i][1]);
    }
    if (NS.state.run.active && NS.state.mode !== 'dungeon') {
      NS.state.mode = 'dungeon';
      if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('dungeon');
    }
    if (NS.state.debug.showColliders) rebuildColliderHelpers();
    if (NS.engine.ui) NS.engine.ui.showToast('Debug：已刷新 3 隻測試怪（近戰＋遠程＋菁英）');
    return true;
  }

  // ==================== SINGLE-DIRECTION-VECTOR & MAGIC BOW TARGETING ====================

  function findAutoLockTarget(x, z, maxRange) {
    var best = null;
    var bestScore = Infinity;
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (en.hp <= 0) continue;
      var d = NS.utils.dist2D(x, z, en.x, en.z);
      if (d <= maxRange + en.radius) {
        var priorityBias = en.isBoss ? -100 : (en.isElite ? -30 : 0);
        var score = d + priorityBias;
        if (score < bestScore) {
          bestScore = score;
          best = en;
        }
      }
    }
    return best;
  }

  function getResolvedAimForActor(actor, aimDir, allowAutoLock, range) {
    if (aimDir && (Math.abs(aimDir.x) > 0.001 || Math.abs(aimDir.z) > 0.001)) {
      var len = Math.sqrt(aimDir.x * aimDir.x + aimDir.z * aimDir.z) || 1;
      return { x: aimDir.x / len, z: aimDir.z / len, target: null };
    }
    if (allowAutoLock) {
      var target = findAutoLockTarget(actor.x, actor.z, range || 10);
      if (target) {
        var dx = target.x - actor.x;
        var dz = target.z - actor.z;
        var d = Math.sqrt(dx * dx + dz * dz) || 1;
        return { x: dx / d, z: dz / d, target: target };
      }
    }
    var cur = NS.utils.yawToDir(actor.facing);
    return { x: cur.x, z: cur.z, target: null };
  }

  // 1:1 shared target position calculator for Magic Bow Star-Array preview ring & actual deployment
  function computeMagicBowTargetPos(actor) {
    var maxDist = NS.config.MAGICBOW_MAX_DIST || 10.5;
    var minDist = NS.config.MAGICBOW_MIN_DIST || 2.5;
    var defDist = NS.config.MAGICBOW_DEFAULT_DIST || 5.5;
    var dir = NS.utils.yawToDir(actor.facing);
    var dist = defDist;

    if (actor.isPlayer) {
      var inp = NS.state.input;
      if (inp.activeDevice === 'keyboard' && inp.pointerAimWorld) {
        var dx = inp.pointerAimWorld.x - actor.x;
        var dz = inp.pointerAimWorld.z - actor.z;
        var d = Math.sqrt(dx * dx + dz * dz);
        if (d > 0.05) {
          dir = { x: dx / d, z: dz / d };
          dist = NS.utils.clamp(d, 0.5, maxDist);
        }
      } else if (inp.aimDragged) {
        dist = NS.utils.clamp(inp.aimDist || defDist, minDist, maxDist);
      } else {
        dist = defDist;
      }
    } else {
      dist = NS.utils.clamp(actor.aiTargetDist || defDist, minDist, maxDist);
    }

    return {
      x: clampToArenaCoord(actor.x + dir.x * dist),
      z: clampToArenaCoord(actor.z + dir.z * dist),
      dirX: dir.x,
      dirZ: dir.z,
      dist: dist
    };
  }

  function addPotionProgressToActor(actor, amount) {
    if (!actor || amount <= 0) return;
    var bonusMult = 1 + ((actor.computedMods && actor.computedMods.potionChargePct) || 0);
    var gain = amount * bonusMult;
    if (actor.potionCharges >= NS.config.POTION_MAX_CHARGES) {
      actor.potionProgress = 0;
      return;
    }
    actor.potionProgress += gain;
    while (actor.potionProgress >= NS.config.POTION_CHARGE_THRESHOLD && actor.potionCharges < NS.config.POTION_MAX_CHARGES) {
      actor.potionProgress -= NS.config.POTION_CHARGE_THRESHOLD;
      actor.potionCharges += 1;
      if (actor.isPlayer && NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.2, z: actor.z }, '藥水充能 +1', 'heal');
    }
    if (actor.potionCharges >= NS.config.POTION_MAX_CHARGES) actor.potionProgress = 0;
  }

  function addPotionChargeByKill(amount) {
    addPotionProgressToActor(NS.state.player, amount || 12);
    addPotionProgressToActor(NS.state.partner, amount || 12);
  }

  function startBossPhase2Transition(boss) {
    if (!boss || boss.defId !== 'molten_colossus' || !boss.hasTwoBarPhase2 || (boss.phase || 1) >= 2) return false;
    var dur = boss.phaseTransitionDur || 2.2;
    boss.phase = 2;
    boss.phase2Active = true;
    boss.aiState = 'PHASE_TRANSITION';
    boss.phaseTransitionTimer = dur;
    boss.phaseTransitionDur = dur;
    boss.maxHp = boss.phase2MaxHp || Math.round(boss.maxHp * 1.067);
    boss.hp = 1;
    boss.poise = boss.maxPoise;
    boss.poiseArmorActive = true;
    boss.stunTimer = 0;
    boss.frozenTimer = 0;
    boss.hitstunTimer = 0;
    boss.channelTimer = 0;
    boss.interruptPoise = 0;
    boss.channelTriggeredHalfHp = false;
    boss.channelCooldown = 8.0;
    boss.totemCooldown = 4.5;
    boss.patternIdx = 0;
    if (boss.rig) {
      if (boss.rig.setStunned) boss.rig.setStunned(false);
      if (boss.rig.setFrozen) boss.rig.setFrozen(false);
      if (boss.rig.setBossPhase) boss.rig.setBossPhase(2);
    }
    spawnVfxMesh('ring', { x: boss.x, z: boss.z, color: 0xff4500, targetRadius: 7.4, life: 0.56 });
    spawnVfxMesh('ring', { x: boss.x, z: boss.z, color: 0xffe066, targetRadius: 5.2, life: 0.44 });
    spawnSparkSpray(boss.x, 2.2, boss.z, 10, { color: 0xff9f1c, speed: 5.8, upSpeed: 5.2, life: 0.48 });
    // Light radial shockwave knockback (non-lethal dramatic pushback!)
    var partyKB = [NS.state.player, NS.state.partner];
    for (var kbi = 0; kbi < partyKB.length; kbi++) {
      var acK = partyKB[kbi];
      if (!acK || acK.downed || acK.spectating) continue;
      var kdx = acK.x - boss.x;
      var kdz = acK.z - boss.z;
      var kd = Math.sqrt(kdx * kdx + kdz * kdz) || 0.01;
      if (kd < 6.5) {
        var push = (6.5 - kd) * 0.42;
        acK.x += (kdx / kd) * push;
        acK.z += (kdz / kd) * push;
        clampActorToArena(acK, false);
      }
    }
    if (NS.engine.audio && NS.engine.audio.playBossPhase2Roar) NS.engine.audio.playBossPhase2Roar();
    if (NS.engine.camera) NS.engine.camera.addShake(0.48, 0.36);
    if (NS.engine.ui) {
      NS.engine.ui.spawnFloatingText({ x: boss.x, y: 3.9, z: boss.z }, '階段 II · 熔核覺醒！', 'heavy');
      NS.engine.ui.showToast('🔥 熔核鍛造巨像進入階段 II · 熔核覺醒！解放雙手超巨型熔核戰錘！');
    }
    if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
      NS.engine.net.pushStateSyncNow();
    }
    return true;
  }

  function applyDamageToEnemy(attacker, enemy, opts) {
    if (!attacker || !enemy || enemy.hp <= 0) return;
    if ((enemy.phaseTransitionTimer || 0) > 0) {
      if (attacker.isPlayer && NS.engine.ui && (!enemy._invulnTxtCd || (NS.state.elapsedSec || 0) > enemy._invulnTxtCd)) {
        enemy._invulnTxtCd = (NS.state.elapsedSec || 0) + 0.55;
        NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 3.4, z: enemy.z }, '階段覺醒無敵！', 'info');
      }
      return;
    }
    var w = getWeapon(attacker.weaponId);
    var mods = attacker.computedMods || createEmptyMods();
    var o = opts || {};

    // Phase 3B.2 Single-Source Authoritative Damage:
    // Whenever connected as GUEST (Lobby training_dummy OR Dungeon mobs/Boss), NEVER subtract hp/poise locally!
    // Play 0ms local visual hit-flash/sound only and let HOST HIT_RESULT + 10Hz STATE_SYNC drive HP/poise!
    var net = NS.engine.net;
    var isCoopConnected = !!(net && net.isCoopActive());
    if (isCoopConnected && net.isGuest()) {
      var gDirX = enemy.x - attacker.x;
      var gDirZ = enemy.z - attacker.z;
      var gd = Math.sqrt(gDirX * gDirX + gDirZ * gDirZ) || 1;
      if (enemy.rig) enemy.rig.triggerHit(gDirX / gd, gDirZ / gd, o.heavy ? 0.28 : 0.16);
      spawnVfxMesh('hit_flash_cross', { x: enemy.x, y: 1.25, z: enemy.z, color: o.color || w.accentHex, scale: o.heavy ? 1.15 : 0.85, life: 0.14 });
      if (NS.engine.audio && attacker.isPlayer) {
        NS.engine.audio.playHit({ heavy: !!o.heavy, crit: false, weaponType: w.role });
      }
      return;
    }

    var forceCrit = !!o.guaranteedCrit || !!attacker.postDodgeCritBuff;
    var critChance = w.critChance + (mods.critChance || 0) + (o.bonusCrit || 0);
    var critMult = w.critMult + (mods.critDmgBonus || 0);
    // Longbow T3-A 極遠狙擊流: distance-scaled crit chance & crit dmg + full-charge armor shred!
    if (w.id === 'ranged_longbow' && mods.lbSniperLv > 0) {
      var snDist = NS.utils.dist2D(attacker.x, attacker.z, enemy.x, enemy.z);
      var snFrac = NS.utils.clamp((snDist - 3.0) / 9.0, 0, 1);
      critChance += ([0.14, 0.22, 0.32][mods.lbSniperLv - 1] || 0.14) * snFrac;
      critMult += ([0.20, 0.35, 0.50][mods.lbSniperLv - 1] || 0.20) * snFrac;
      if (o.isFullCharge) {
        enemy.armorShredTimer = Math.max(enemy.armorShredTimer || 0, 5.0);
      }
    }
    var isCrit = forceCrit || (NS.utils.prng() < critChance);
    if (attacker.postDodgeCritBuff) {
      critMult += (mods.postDodgeCritDmg || 0);
      attacker.postDodgeCritBuff = false;
    }

    // Phase 2.6/2.7/3C/4A Strictly Additive Damage Pool (Level + Meta + Upgrade + Stage + Relic + Charge + Obsidian Hearth!)
    var additiveDmgBonus = (mods.dmgPct || 0) + (o.isCharge ? (mods.chargeDmgPct || 0) : 0);
    if ((mods.dmgVsBurnOrBrokenPct || 0) > 0 && (enemy.burnTimer > 0 || enemy.stunTimer > 0)) {
      additiveDmgBonus += mods.dmgVsBurnOrBrokenPct;
    }
    var dmg = (o.dmg || 20) * (1 + additiveDmgBonus);
    if (o.dmgMult && o.dmgMult > 0) dmg *= o.dmgMult;
    if (isCrit) dmg *= critMult;

    // Phase 4A Heavy Iron Bulwark: frontal 120-deg cone blocks 65% damage unless poise-broken/frozen!
    var frontalBlocked = false;
    if (enemy.defId === 'iron_bulwark' && enemy.stunTimer <= 0 && enemy.frozenTimer <= 0 && !o.ignoreFrontalBlock) {
      var bDefBlk = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies.iron_bulwark;
      var blockCos = Math.cos((((bDefBlk && bDefBlk.frontalBlockArcDeg) || 120) * 0.5) * Math.PI / 180);
      var fDir = NS.utils.yawToDir(enemy.facing || 0);
      var toAx = attacker.x - enemy.x;
      var toAz = attacker.z - enemy.z;
      var toAd = Math.sqrt(toAx * toAx + toAz * toAz) || 0.001;
      var fDot = (toAx * fDir.x + toAz * fDir.z) / toAd;
      if (fDot >= blockCos) {
        frontalBlocked = true;
        var blkDr = (bDefBlk && bDefBlk.frontalBlockDR) || 0.65;
        dmg *= (1 - blkDr);
        spawnSparkSpray(enemy.x + fDir.x * 0.65, 1.18, enemy.z + fDir.z * 0.65, 4, {
          type: 'lava_spark', color: 0xfde047, speed: 3.4, upSpeed: 2.8, radius: 0.16, life: 0.24
        });
        if (NS.engine.ui) {
          NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.45, z: enemy.z }, '格擋', 'info');
        }
      }
    }

    // Phase 3C/4A Mid/Late Elite & Boss Poise Armor (35% DR before poise break; 1.5x burst vuln when stunned!)
    if (enemy.poiseArmorActive && enemy.stunTimer <= 0 && !enemy.isTotem) {
      var armorDr = enemy.poiseArmorDR || NS.config.POISE_ARMOR_DR || 0.35;
      if (enemy.isBoss) {
        var liveTotemCount = 0;
        var perTotemDr = 0.25;
        for (var lti = 0; lti < NS.state.enemies.length; lti++) {
          var tSub = NS.state.enemies[lti];
          if (tSub.isTotem && tSub.hp > 0) {
            liveTotemCount += 1;
            var tSubDef = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies[tSub.defId];
            if (tSubDef && tSubDef.bossDrBonus) perTotemDr = tSubDef.bossDrBonus;
          }
        }
        if (liveTotemCount > 0) armorDr = Math.min(0.68, armorDr + Math.min(0.33, liveTotemCount * perTotemDr));
      }
      dmg *= (1 - armorDr);
    }

    if (enemy.stunTimer > 0) dmg *= (enemy.vulnMult || enemy.poiseBreakVulnMult || NS.config.POISE_VULN_MULT || 1.50);
    if (enemy.frozenTimer > 0) dmg *= (enemy.frostVulnMult || 1.25);
    if (enemy.shockVulnTimer > 0) dmg *= (enemy.shockVulnMult || 1.30);
    if (enemy.armorShredTimer > 0) dmg *= 1.2;

    var finalDmg = Math.max(1, Math.round(dmg));
    enemy.hp = Math.max(0, enemy.hp - finalDmg);
    attacker.stats.dmgDealt += finalDmg;
    enemy.threat[attacker.id] = (enemy.threat[attacker.id] || 0) + finalDmg;

    // Dualblade T3-A 嗜血暴擊流: crit lifesteal + overheal converts to temporary shield!
    if (isCrit && w.id === 'melee_dualblade' && mods.dbCritLifestealPct > 0) {
      var vampAmt = Math.max(1, Math.round(finalDmg * mods.dbCritLifestealPct));
      var missingHp = Math.max(0, attacker.maxHp - attacker.hp);
      var hpGain = Math.min(missingHp, vampAmt);
      attacker.hp += hpGain;
      var overHeal = vampAmt - hpGain;
      if (overHeal > 0) {
        var maxShield = Math.round(attacker.maxHp * 0.30);
        attacker.shieldHp = Math.min(maxShield, (attacker.shieldHp || 0) + overHeal);
        attacker.shieldTimer = Math.max(attacker.shieldTimer || 0, 5.0);
      }
    }

    // Dualblade T3-B 影步連斬流: Hit 3-5 & post-dodge hits apply bleed + cut Q/E CD!
    if (w.id === 'melee_dualblade' && mods.dbBleedDps > 0 && ((o.comboIdx !== undefined && o.comboIdx >= 2) || attacker.postDodgeShadowTimer > 0)) {
      enemy.bleedTimer = Math.max(enemy.bleedTimer || 0, 3.5);
      enemy.bleedDps = Math.max(enemy.bleedDps || 0, mods.dbBleedDps);
      if (mods.dbShadowCdrSec > 0) {
        attacker.cdSkill1 = Math.max(0, (attacker.cdSkill1 || 0) - mods.dbShadowCdrSec);
        attacker.cdSkill2 = Math.max(0, (attacker.cdSkill2 || 0) - mods.dbShadowCdrSec);
      }
    }

    // Magic Bow T3-B 雷鏈印記流: normal/skill hits apply Arcane Marks; at 3 marks trigger chain lightning storm!
    if (w.id === 'ranged_magicbow' && mods.mbStormLv > 0 && !o.fromChainStorm && enemy.hp > 0) {
      enemy.arcaneMarks = (enemy.arcaneMarks || 0) + 1;
      enemy.arcaneMarkTimer = 6.0;
      if (enemy.rig && enemy.rig.setArcaneMarks) enemy.rig.setArcaneMarks(enemy.arcaneMarks);
      if (enemy.arcaneMarks >= 3) {
        enemy.arcaneMarks = 0;
        if (enemy.rig && enemy.rig.setArcaneMarks) enemy.rig.setArcaneMarks(0);
        if (NS.state.run && NS.state.run.active) NS.state.run.resonanceTimer = 5.0;
        triggerChainLightning(attacker, enemy, {
          jumps: 3 + mods.mbStormLv,
          radius: 7.2,
          dmg: 34 + mods.mbStormLv * 14,
          poise: 14,
          vulnSec: 4.5,
          vulnMult: 1.30,
          fromChainStorm: true
        });
      }
    }

    // Short hitstun stagger (e.g., Sword & Shield Charge Shockwave interrupts non-boss windups!)
    if (o.hitstunSec > 0 && !enemy.isBoss) {
      enemy.hitstunTimer = Math.max(enemy.hitstunTimer || 0, o.hitstunSec);
      if (enemy.aiState === 'WINDUP') {
        enemy.aiState = 'CHASE';
        enemy.stateTimer = 0;
      }
    }

    // Shock Vulnerability status (from Magic Bow E Chain Lightning)
    if (o.shockVulnSec > 0) {
      enemy.shockVulnTimer = Math.max(enemy.shockVulnTimer || 0, o.shockVulnSec);
      enemy.shockVulnMult = Math.max(enemy.shockVulnMult || 1.0, o.shockVulnMult || 1.30);
    }

    if (attacker.frenzyTimer > 0 && w.skill2 && w.skill2.lifestealRatio) {
      var heal = Math.max(1, Math.round(finalDmg * w.skill2.lifestealRatio));
      attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
    }

    var brokePoise = false;
    var extraChargePoise = (o.isCharge && w.id === 'melee_greatsword' && mods.gsChargePoisePct > 0) ? mods.gsChargePoisePct : 0;
    var poiseDmg = (o.poise || 0) * (1 + (mods.poisePct || 0) + extraChargePoise);

    // Phase 3C Boss Half-HP Interruptible Channel Poise Bar!
    if (poiseDmg > 0 && enemy.isBoss && enemy.aiState === 'CHANNELING' && enemy.channelTimer > 0 && enemy.interruptPoise > 0) {
      enemy.interruptPoise = Math.max(0, enemy.interruptPoise - poiseDmg);
      if (enemy.interruptPoise <= 0) {
        brokePoise = true;
        var bDefInt = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies[enemy.defId];
        enemy.channelTimer = 0;
        enemy.aiState = 'STUNNED';
        enemy.stunTimer = (bDefInt && bDefInt.channelInterruptStunSec) || 4.5;
        enemy.poise = 0;
        enemy.vulnMult = enemy.poiseBreakVulnMult || NS.config.POISE_VULN_MULT || 1.50;
        attacker.stats.poiseBreaks += 1;
        if (NS.state.run && NS.state.run.active) NS.state.run.resonanceTimer = 5.0;
        if (enemy.rig) enemy.rig.setStunned(true);
        spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xfff8e1, targetRadius: 5.2, life: 0.48 });
        spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xffe066, targetRadius: 4.0, life: 0.42 });
        if (NS.engine.audio) NS.engine.audio.playPoiseBreak();
        if (NS.engine.camera) NS.engine.camera.addShake(0.38, 0.28);
        if (NS.engine.ui) {
          NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.9, z: enemy.z }, '打斷成功！破防易傷！', 'poise');
          NS.engine.ui.showToast('成功打斷' + (enemy.name || 'Boss') + '蓄力大招！觸發破防易傷！');
        }
        // Phase 4A Obsidian Hearth: poise break detonates lava shockwave!
        if ((mods.poiseBreakLavaNovaDmg || 0) > 0 && !o.fromLavaNova) {
          spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xff5722, targetRadius: 3.8, life: 0.36 });
          applyCircleAoE(attacker, enemy.x, enemy.z, 3.6, {
            dmg: mods.poiseBreakLavaNovaDmg, poise: 16, burnSec: 2.5, color: 0xff5722, fromLavaNova: true
          });
        }
        if (isCoopConnected && net.isHost() && net.pushStateSyncNow) net.pushStateSyncNow();
      }
    }

    if (!brokePoise && poiseDmg > 0 && enemy.maxPoise > 0 && enemy.stunTimer <= 0) {
      enemy.poise = Math.max(0, enemy.poise - poiseDmg);
      if (poiseDmg >= 35) {
        enemy.tauntTargetId = attacker.id;
        enemy.tauntTimer = Math.max(enemy.tauntTimer, 2.5);
      }
      if (enemy.poise <= 0) {
        brokePoise = true;
        var wasBomberWindup = (enemy.defId === 'magma_bomber' && enemy.aiState === 'WINDUP');
        enemy.stunTimer = NS.config.POISE_STUN_SEC;
        enemy.vulnMult = enemy.poiseBreakVulnMult || NS.config.POISE_VULN_MULT || 1.50;
        enemy.aiState = 'STUNNED';
        enemy.stateTimer = 0;
        attacker.stats.poiseBreaks += 1;
        if (NS.state.run && NS.state.run.active) NS.state.run.resonanceTimer = 5.0;
        if (mods.healOnPoiseBreakPct > 0) {
          attacker.hp = Math.min(attacker.maxHp, attacker.hp + Math.round(attacker.maxHp * mods.healOnPoiseBreakPct));
        }
        // Phase 4A Obsidian Hearth: triggering enemy poise break detonates a lava shockwave!
        if ((mods.poiseBreakLavaNovaDmg || 0) > 0 && !o.fromLavaNova) {
          spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xff5722, targetRadius: 3.8, life: 0.36 });
          applyCircleAoE(attacker, enemy.x, enemy.z, 3.6, {
            dmg: mods.poiseBreakLavaNovaDmg, poise: 16, burnSec: 2.5, color: 0xff5722, fromLavaNova: true
          });
        }
        // Greatsword T3-A 碎甲破韌流: % maxHp shatter burst on poise break!
        if (w.id === 'melee_greatsword' && mods.gsBreakMaxHpPct > 0 && enemy.hp > 0) {
          var shatterCap = enemy.isBoss ? 480 : 320;
          var shatterDmg = Math.min(shatterCap, Math.max(25, Math.round(enemy.maxHp * mods.gsBreakMaxHpPct)));
          enemy.hp = Math.max(0, enemy.hp - shatterDmg);
          attacker.stats.dmgDealt += shatterDmg;
          if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 3.1, z: enemy.z }, '碎甲爆破 -' + shatterDmg, 'crit');
        }
        if (enemy.rig) enemy.rig.setStunned(true);
        spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xfff8e1, targetRadius: enemy.isBoss ? 4.8 : 3.6, life: 0.44 });
        spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xffe066, targetRadius: enemy.isBoss ? 4.0 : 3.0, life: 0.38 });
        if (NS.engine.audio) NS.engine.audio.playPoiseBreak();
        if (NS.engine.camera) NS.engine.camera.addShake(0.32, 0.24);
        if (NS.engine.ui) {
          NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.6, z: enemy.z }, wasBomberWindup ? '打斷自爆！' : '破防易傷！(+50%)', 'poise');
        }
        if (enemy.isDummy) addPotionProgressToActor(attacker, 35);
      }
    }

    var statusDurMult = 1 + (mods.statusProcPct || 0);
    if (o.armorShredSec) enemy.armorShredTimer = Math.max(enemy.armorShredTimer, o.armorShredSec * statusDurMult);
    if (o.freezeSec) {
      enemy.frozenTimer = Math.max(enemy.frozenTimer || 0, o.freezeSec * statusDurMult);
      enemy.frostVulnMult = Math.max(enemy.frostVulnMult || 1.0, o.frostVulnMult || 1.25);
      if (enemy.rig && enemy.rig.setFrozen) enemy.rig.setFrozen(true);
    }
    var emberRelicBurn = ((o.isCharge || o.isSkill2 || attacker.actionState === 'SKILL2') && (mods.emberChargeSkillBurnSec || 0) > 0) ? mods.emberChargeSkillBurnSec : 0;
    var totalBurn = Math.max(o.burnSec || 0, (o.heavy || o.isCharge) ? (mods.bonusBurnSec || 0) : 0, emberRelicBurn);
    if (totalBurn > 0) {
      var hadOtherElem = (enemy.shockVulnTimer > 0 || enemy.slowTimer > 0 || enemy.poisonTimer > 0);
      enemy.burnTimer = Math.max(enemy.burnTimer, totalBurn * statusDurMult);
      if (hadOtherElem && NS.state.run && NS.state.run.active) NS.state.run.resonanceTimer = 5.0;
      // Greatsword T3-B 熔焰焚地流: burn stacks detonate at 3 stacks!
      if (w.id === 'melee_greatsword' && mods.gsInfernoLv > 0 && !o.fromInfernoDetonate && enemy.hp > 0) {
        enemy.burnStacks = (enemy.burnStacks || 0) + 1;
        if (enemy.burnStacks >= 3) {
          enemy.burnStacks = 0;
          var infDmg = 75 + mods.gsInfernoLv * 35;
          spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xff5722, targetRadius: 3.2 * (1 + (mods.gsBurnRadiusPct || 0)), life: 0.34 });
          if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.8, z: enemy.z }, '熔焰引爆！', 'crit');
          applyCircleAoE(attacker, enemy.x, enemy.z, 3.0 * (1 + (mods.gsBurnRadiusPct || 0)), {
            dmg: infDmg, poise: 18, color: 0xff5722, fromInfernoDetonate: true
          });
        }
      }
    }
    if (o.poisonSec > 0) enemy.poisonTimer = Math.max(enemy.poisonTimer || 0, o.poisonSec * statusDurMult);
    var totalSlow = Math.max(o.slowSec || 0, mods.bonusSlowSec || 0);
    if (totalSlow > 0) enemy.slowTimer = Math.max(enemy.slowTimer, totalSlow * statusDurMult);
    if (o.tauntSec) {
      enemy.tauntTimer = Math.max(enemy.tauntTimer, o.tauntSec);
      enemy.tauntTargetId = attacker.id;
    }

    if ((o.heavy || brokePoise) && attacker.isPlayer) {
      attacker.hitstopTimer = Math.max(attacker.hitstopTimer, NS.config.HITSTOP_SEC);
      enemy.hitstopTimer = Math.max(enemy.hitstopTimer, NS.config.HITSTOP_SEC);
      if (NS.engine.camera) NS.engine.camera.addShake(o.heavy ? 0.22 : 0.16, 0.14);
    }

    var dirX = enemy.x - attacker.x;
    var dirZ = enemy.z - attacker.z;
    var d = Math.sqrt(dirX * dirX + dirZ * dirZ) || 1;
    if (enemy.rig) enemy.rig.triggerHit(dirX / d, dirZ / d, o.heavy || brokePoise ? 0.36 : 0.18);
    spawnVfxMesh('hit_flash_cross', { x: enemy.x, y: 1.25, z: enemy.z, color: o.color || w.accentHex, scale: (o.heavy || brokePoise) ? 1.28 : 0.90, life: 0.16 });

    if (NS.engine.audio && (attacker.isPlayer || brokePoise)) {
      NS.engine.audio.playHit({ heavy: !!o.heavy || brokePoise, crit: isCrit, weaponType: w.role });
    }
    if (NS.engine.ui) {
      NS.engine.ui.spawnFloatingText(
        { x: enemy.x + (NS.utils.prng() - 0.5) * 0.6, y: 2.0, z: enemy.z },
        String(finalDmg) + (isCrit ? '!' : ''),
        isCrit ? 'crit' : (o.heavy ? 'heavy' : 'dmg')
      );
    }

    var dummyDidReset = false;
    if (enemy.isDummy) {
      addPotionProgressToActor(attacker, o.heavy ? 18 : 12);
      if (enemy.hp <= 0) {
        enemy.hp = enemy.maxHp;
        dummyDidReset = true;
        addPotionProgressToActor(attacker, 40);
        if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.9, z: enemy.z }, '木樁重置 +HP', 'heal');
      }
    }

    // Phase 4A.3 True 2-Bar Boss: Bar 1 reaching 0 triggers 2.2s invulnerable Phase 2 Awakening instead of dying!
    var triggeredPhase2 = false;
    if (!enemy.isDummy && enemy.hp <= 0 && enemy.defId === 'molten_colossus' && enemy.hasTwoBarPhase2 && (enemy.phase || 1) < 2) {
      triggeredPhase2 = startBossPhase2Transition(enemy);
    }

    if (isCoopConnected && net.isHost()) {
      var attackerSlot = attacker.slot || (attacker.isPlayer ? net.getLocalSlot() : net.getRemoteSlot());
      net.broadcastHitResult({
        enemyId: enemy.id,
        attackerSlot: attackerSlot,
        dmg: finalDmg,
        hp: enemy.hp,
        poise: Math.round(enemy.poise || 0),
        maxPoise: Math.round(enemy.maxPoise || 0),
        stunned: enemy.stunTimer > 0,
        stunSec: Number((enemy.stunTimer || 0).toFixed(2)),
        burnSec: Number((enemy.burnTimer || 0).toFixed(2)),
        shockSec: Number((enemy.shockVulnTimer || 0).toFixed(2)),
        isCrit: isCrit,
        heavy: !!o.heavy || brokePoise,
        brokePoise: brokePoise,
        dummyReset: dummyDidReset,
        attackerIsHost: !!attacker.isPlayer,
        clientSentAt: attacker._lastClientSentAt || 0
      });
    }

    if (!enemy.isDummy && enemy.hp <= 0 && !triggeredPhase2) {
      onDungeonEnemyKilled(enemy);
    }
  }

  function findEnemyById(enemyId) {
    for (var i = 0; i < NS.state.enemies.length; i++) {
      if (NS.state.enemies[i].id === enemyId) return NS.state.enemies[i];
    }
    return null;
  }

  function handleRemoteInputAction(msg) {
    var partner = NS.state.partner;
    var net = NS.engine.net;
    if (!partner || !msg || !net) return false;
    var dq = net.dq;
    var actKind = msg.action || msg.kind;

    // 1. Sync weapon if changed on remote peer (e.g., Lobby weapon switch or Lv.4 promotion)
    if (msg.weaponId && NS.data.weapons[msg.weaponId] && partner.weaponId !== msg.weaponId) {
      partner.weaponId = msg.weaponId;
      partner.role = NS.data.weapons[msg.weaponId].role;
      recomputeActorMods(partner);
      if (partner.rig) {
        partner.rig.applyWeaponAndSkin(partner.weaponId, 'skin_default', null);
      }
    }

    // 2. Align partner position & yaw strictly to cast snapshot (clamped + wall-safe via resolveCircleAgainstObstacles)
    if (msg.x !== undefined && msg.z !== undefined) {
      var sx = dq(msg.x);
      var sz = dq(msg.z);
      var maxSnap = (NS.config && NS.config.COOP_ACTION_MAX_SNAP_DIST) || 7.5;
      var dMove = NS.utils.dist2D(partner.x, partner.z, sx, sz);
      if (dMove > maxSnap && dMove < 18.0) {
        // Bound extreme teleport delta along direction vector while still closing gap cleanly
        var ratio = maxSnap / dMove;
        sx = partner.x + (sx - partner.x) * ratio;
        sz = partner.z + (sz - partner.z) * ratio;
      }
      var safe = resolveCircleAgainstObstacles(sx, sz, partner.radius || 0.55);
      partner.x = safe.x;
      partner.z = safe.z;
    }
    if (msg.yaw !== undefined) partner.facing = dq(msg.yaw);
    else if (msg.f !== undefined) partner.facing = dq(msg.f);

    if (partner.rig) {
      partner.rig.group.position.set(partner.x, partner.y, partner.z);
      partner.rig.group.rotation.y = partner.facing;
    }
    if (net.syncRemoteMoveTarget) {
      net.syncRemoteMoveTarget(partner.x, partner.z, partner.facing, false, partner.actionState);
    }

    partner._lastClientSentAt = msg.sentAt || 0;
    var aim = (msg.aimX !== undefined && msg.aimZ !== undefined)
      ? { x: dq(msg.aimX), z: dq(msg.aimZ) }
      : ((msg.ax !== undefined && msg.az !== undefined)
          ? { x: dq(msg.ax), z: dq(msg.az) }
          : NS.utils.yawToDir(partner.facing));

    // 3. Execute authoritative combat action cleanly (never silently whiff due to minor timer/packet jitter!)
    _lastAttackAlign.remoteActionSyncCount = (_lastAttackAlign.remoteActionSyncCount || 0) + 1;
    if (actKind === 'combo') {
      var tailDone = partner.stateDuration > 0 && (partner.stateTimer >= partner.stateDuration * 0.45);
      if (partner.actionState === 'CHARGE' ||
          ((partner.actionState === 'ATK_1' || partner.actionState === 'ATK_2' || partner.actionState === 'ATK_3') && tailDone) ||
          ((partner.actionState === 'SKILL1' || partner.actionState === 'SKILL2' || partner.actionState === 'CHARGE_RELEASE') && partner.hitApplied && partner.stateTimer >= partner.stateDuration * 0.65)) {
        partner.actionState = 'IDLE';
      }
      // Phase 3B.3: Synchronize exact comboStep so both 1P and 2P render identical Shield 1/2/3 & Dualblade 1-5 swings & crescents!
      if (msg.comboStep !== undefined) {
        var pw = getWeapon(partner.weaponId);
        var maxSteps = (pw && pw.combo && pw.combo.length) ? pw.combo.length : 3;
        partner.comboStep = ((msg.comboStep | 0) % maxSteps + maxSteps) % maxSteps;
        partner.comboWindowTimer = Math.max(partner.comboWindowTimer || 0, (pw && pw.comboResetSec) || 0.9);
      }
      return actorComboAttack(partner, aim);
    }
    if (actKind === 'charge_start') {
      if ((partner.actionState === 'ATK_1' || partner.actionState === 'ATK_2' || partner.actionState === 'ATK_3') && partner.stateTimer >= partner.stateDuration * 0.45) {
        partner.actionState = 'IDLE';
      }
      return actorStartCharge(partner, aim);
    }
    if (actKind === 'charge_release') {
      // Restore exact chargeRatio snapshot so even if charge_start packet dropped, charged attack ALWAYS fires!
      var snapRatio = msg.chargeRatio !== undefined ? NS.utils.clamp(dq(msg.chargeRatio), 0.20, 1.0) : Math.max(0.5, partner.chargeRatio || 0.5);
      partner.chargeRatio = snapRatio;
      if (partner.actionState !== 'CHARGE') {
        partner.actionState = 'CHARGE';
      }
      return actorReleaseCharge(partner, aim);
    }
    if (actKind === 'dodge') {
      if (partner.cdDodge > 0 && partner.cdDodge < 0.12) partner.cdDodge = 0;
      return actorDodge(partner, aim ? aim.x : 0, aim ? aim.z : 0);
    }
    if (actKind === 'skill1') {
      if (partner.cdSkill1 > 0 && partner.cdSkill1 < 0.15) partner.cdSkill1 = 0;
      return actorCastSkill(partner, 1, aim);
    }
    if (actKind === 'skill2') {
      if (partner.cdSkill2 > 0 && partner.cdSkill2 < 0.15) partner.cdSkill2 = 0;
      return actorCastSkill(partner, 2, aim);
    }
    if (actKind === 'potion') {
      return actorUsePotion(partner);
    }
    return false;
  }

  function applyAuthoritativeHitResult(msg) {
    if (!msg || !msg.enemyId) return false;
    var enemy = findEnemyById(msg.enemyId);
    if (!enemy) return false;
    enemy.hp = Math.max(0, Number(msg.hp) || 0);
    if (msg.poise !== undefined) enemy.poise = Math.max(0, Number(msg.poise) || 0);
    if (msg.stunSec !== undefined) enemy.stunTimer = Math.max(0, Number(msg.stunSec) || 0);
    if (msg.burnSec !== undefined) enemy.burnTimer = Math.max(0, Number(msg.burnSec) || 0);
    if (msg.shockSec !== undefined) enemy.shockVulnTimer = Math.max(0, Number(msg.shockSec) || 0);

    var localSlot = (NS.engine.net && NS.engine.net.getLocalSlot) ? NS.engine.net.getLocalSlot() : 'P2';
    var creditLocal = msg.attackerSlot ? (msg.attackerSlot === localSlot) : !msg.attackerIsHost;
    var creditActor = creditLocal ? NS.state.player : NS.state.partner;
    if (creditActor && creditActor.stats) {
      creditActor.stats.dmgDealt += (Number(msg.dmg) || 0);
      if (msg.brokePoise) creditActor.stats.poiseBreaks += 1;
    }

    if (msg.brokePoise) {
      enemy.vulnMult = NS.config.POISE_VULN_MULT;
      enemy.aiState = 'STUNNED';
      if (enemy.rig) enemy.rig.setStunned(true);
      spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0xffe066, targetRadius: enemy.isBoss ? 4.4 : 3.4, life: 0.42 });
      if (NS.engine.audio) NS.engine.audio.playPoiseBreak();
      if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.6, z: enemy.z }, '破韌！易傷 +35%', 'poise');
    }
    if (NS.engine.ui && msg.dmg > 0) {
      NS.engine.ui.spawnFloatingText(
        { x: enemy.x, y: 2.0, z: enemy.z },
        String(msg.dmg) + (msg.isCrit ? '!' : ''),
        msg.isCrit ? 'crit' : (msg.heavy ? 'heavy' : 'dmg')
      );
    }
    if (msg.dummyReset && NS.engine.ui) {
      NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.9, z: enemy.z }, '木樁重置 +HP', 'heal');
    }
    return true;
  }

  function applyAuthoritativeKillEvent(msg) {
    if (!msg || !msg.enemyId) return false;
    for (var i = NS.state.enemies.length - 1; i >= 0; i--) {
      if (NS.state.enemies[i].id === msg.enemyId) {
        var en = NS.state.enemies[i];
        en.hp = 0;
        onDungeonEnemyKilled(en, true);
        NS.state.enemies.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  function applyEnemyRowsFromSnapshot(rows, allowSpawnMissing, snapPositions) {
    if (!Array.isArray(rows) || !NS.engine.net) return;
    var dq = NS.engine.net.dq;
    var snapDist = (NS.config && NS.config.COOP_LERP_SNAP_DIST) || 1.8;
    var liveIds = {};

    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var eid = row[0];
      liveIds[eid] = true;
      var ex = dq(row[1]);
      var ez = dq(row[2]);
      var en = findEnemyById(eid);
      var justSpawned = false;
      if (!en && allowSpawnMissing && row[12] && !row[13]) {
        en = spawnEnemyFromDef(row[12], ex, ez);
        if (en) {
          en.id = eid;
          justSpawned = true;
        }
      }
      if (en) {
        var prevTarget = en._netTarget;
        var nowSec = NS.state.elapsedSec || 0;
        var evx = 0;
        var evz = 0;
        if (row[14] !== undefined && row[15] !== undefined) {
          evx = dq(row[14]);
          evz = dq(row[15]);
        } else if (prevTarget && (nowSec - prevTarget.ts) > 0.02 && (nowSec - prevTarget.ts) < 0.35) {
          var dtSnap = nowSec - prevTarget.ts;
          evx = NS.utils.clamp((ex - prevTarget.x) / dtSnap, -14, 14);
          evz = NS.utils.clamp((ez - prevTarget.z) / dtSnap, -14, 14);
        }
        var eyaw = dq(row[9]);
        en._netTarget = { x: ex, z: ez, vx: evx, vz: evz, yaw: eyaw, ts: nowSec };

        var ed = NS.utils.dist2D(en.x, en.z, ex, ez);
        if (justSpawned || snapPositions || ed >= snapDist) {
          en.x = ex;
          en.z = ez;
          en.facing = eyaw;
        }
        en.hp = Math.max(0, row[3]);
        en.maxHp = Math.max(1, row[4]);
        en.poise = Math.max(0, row[5]);
        if (row[10] !== undefined && row[10] > 0) en.maxPoise = row[10];
        en.stunTimer = dq(row[6]);
        en.burnTimer = dq(row[7]);
        en.shockVulnTimer = dq(row[8]);
        if (row[16] !== undefined) en.poiseArmorActive = !!row[16];
        if (row[17] !== undefined) en.isTotem = !!row[17];
        if (row[18] !== undefined) en.channelTimer = dq(row[18]);
        if (row[19] !== undefined && row[19] > 0) en.channelDuration = dq(row[19]);
        if (row[20] !== undefined) en.interruptPoise = Math.max(0, row[20]);
        if (row[21] !== undefined && row[21] > 0) en.interruptMaxPoise = row[21];
        if (row[22] !== undefined && row[22] >= 1) {
          var prevPh = en.phase || 1;
          en.phase = row[22];
          if (en.defId === 'furnace_overseer') {
            en.weaponKey = en.phase >= 2 ? 'twohand_warhammer' : 'chain_mega_flail';
            if (en.rig && en.rig.setWeaponPhase) en.rig.setWeaponPhase(en.phase);
            if (prevPh < 2 && en.phase >= 2 && NS.engine.ui) {
              NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.1, z: en.z }, '監工狂暴・重錘解放！', 'heavy');
            }
          } else if (en.defId === 'molten_colossus') {
            if (en.rig && en.rig.setBossPhase) en.rig.setBossPhase(en.phase);
            if (prevPh < 2 && en.phase >= 2) {
              if (NS.engine.audio && NS.engine.audio.playBossPhase2Roar) NS.engine.audio.playBossPhase2Roar();
              if (NS.engine.camera) NS.engine.camera.addShake(0.42, 0.30);
              if (NS.engine.ui) {
                NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.9, z: en.z }, '階段 II · 熔核覺醒！', 'heavy');
                NS.engine.ui.showToast('🔥 熔核鍛造巨像進入階段 II · 熔核覺醒！');
              }
            }
          }
        }
        if (row[23] !== undefined) {
          en.hammerOverheated = !!row[23];
          if (en.rig && en.rig.setOverheat) en.rig.setOverheat(en.hammerOverheated);
        }
        if (row[24] !== undefined) {
          en.phaseTransitionTimer = Math.max(0, dq(row[24]));
        }
        if (en.phaseTransitionTimer > 0) en.aiState = 'PHASE_TRANSITION';
        else if (en.channelTimer > 0 && en.stunTimer <= 0) en.aiState = 'CHANNELING';
        if (en.rig) {
          en.rig.group.position.set(en.x, en.y, en.z);
          if (!en.isDummy) en.rig.group.rotation.y = en.facing;
          if (en.rig.setStunned) en.rig.setStunned(en.stunTimer > 0);
        }
      }
    }
    for (var j = NS.state.enemies.length - 1; j >= 0; j--) {
      var loc = NS.state.enemies[j];
      if (!loc.isDummy && !liveIds[loc.id]) {
        loc.hp = 0;
        if (loc.rig) { loc.rig.dispose(); loc.rig = null; }
        NS.state.enemies.splice(j, 1);
      }
    }
  }

  function applyAuthoritativeStateSync(msg, opts) {
    if (!msg || !NS.engine.net) return false;
    var o = opts || {};
    var net = NS.engine.net;
    var dq = net.dq;
    var snapDist = (NS.config && NS.config.COOP_LERP_SNAP_DIST) || 1.8;
    var softDist = (NS.config && NS.config.COOP_LERP_SOFT_DIST) || 0.6;
    var p = NS.state.player;
    var partner = NS.state.partner;
    var localSlot = net.getLocalSlot ? net.getLocalSlot() : 'P2';
    var localSnap = (localSlot === 'P1') ? (msg.p1 || msg.h) : (msg.p2 || msg.g);
    var remoteSnap = (localSlot === 'P1') ? (msg.p2 || msg.g) : (msg.p1 || msg.h);

    if (msg.sharedLevel && NS.state.run.active) {
      while (NS.state.run.sharedLevel < msg.sharedLevel) {
        grantSharedXp(Math.max(1, NS.state.run.nextLevelXp - NS.state.run.sharedXp));
      }
      if (msg.sharedXp !== undefined) NS.state.run.sharedXp = Math.min(NS.state.run.nextLevelXp - 1, msg.sharedXp);
    }

    // Reconcile remote teammate HP/shield/downed (only touch pos/yaw if no fresh 15Hz MOVE_TICK or forced snap!)
    if (remoteSnap && partner) {
      if (o.forceSnapPositions || !o.hasFreshMoveTick) {
        var rx = dq(remoteSnap[0]);
        var rz = dq(remoteSnap[1]);
        var rDist = NS.utils.dist2D(partner.x, partner.z, rx, rz);
        if (o.forceSnapPositions || rDist >= snapDist) {
          partner.x = rx;
          partner.z = rz;
        } else if (rDist > 0.02) {
          var ra = rDist < softDist ? 0.35 : 0.62;
          partner.x = NS.utils.lerp(partner.x, rx, ra);
          partner.z = NS.utils.lerp(partner.z, rz, ra);
        }
        partner.facing = dq(remoteSnap[2]);
        if (partner.rig) {
          partner.rig.group.position.set(partner.x, partner.y, partner.z);
          partner.rig.group.rotation.y = partner.facing;
        }
      }
      var partnerWasDowned = !!partner.downed;
      var partnerWasSpec = !!partner.spectating;
      partner.hp = Math.max(0, remoteSnap[3]);
      partner.maxHp = Math.max(1, remoteSnap[4]);
      partner.shieldHp = Math.max(0, remoteSnap[5]);
      partner.downed = !!remoteSnap[6];
      partner.spectating = (remoteSnap[9] !== undefined) ? !!remoteSnap[9] : false;
      if (remoteSnap[11] !== undefined) partner.bleedTimer = Math.max(0, dq(remoteSnap[11]));
      else if (partner.downed && !partnerWasDowned) partner.bleedTimer = NS.config.DOWNED_BLEED_SEC;
      if (remoteSnap[12] !== undefined) partner.reviveProgress = Math.max(0, dq(remoteSnap[12]));
      if (remoteSnap[13] !== undefined) partner.moltenBurnTimer = Math.max(0, dq(remoteSnap[13]));

      if (partner.downed) {
        partner.spectating = false;
        partner.y = 0;
        partner.actionState = 'DOWNED';
        if (partner.bleedTimer <= 0) partner.bleedTimer = NS.config.DOWNED_BLEED_SEC;
        if (partner.rig) {
          partner.rig.group.visible = true;
          partner.rig.group.position.set(partner.x, 0, partner.z);
          if (partner.rig.setRescueRing) {
            partner.rig.setRescueRing(true, (partner.reviveProgress || 0) / Math.max(0.1, NS.config.REVIVE_HOLD_SEC));
          }
        }
        if (!partnerWasDowned && NS.engine.ui) {
          NS.engine.ui.spawnFloatingText({ x: partner.x, y: 2.4, z: partner.z }, 'SOS 救援', 'heavy');
        }
      } else if ((partnerWasDowned || partnerWasSpec) && !partner.spectating && partner.hp > 0) {
        restoreStandingRig(partner);
      } else if (!partner.spectating && partner.rig) {
        partner.rig.group.visible = true;
        if (partner.rig.setRescueRing) partner.rig.setRescueRing(false, 0);
      }

      if (remoteSnap[8] && NS.data.weapons[remoteSnap[8]] && partner.weaponId !== remoteSnap[8]) {
        partner.weaponId = remoteSnap[8];
        partner.role = NS.data.weapons[remoteSnap[8]].role;
        recomputeActorMods(partner);
        if (partner.rig) partner.rig.applyWeaponAndSkin(partner.weaponId, 'skin_default', null);
      }
    }

    // Reconcile local GUEST authoritative HP/shield/downed ONLY (NEVER rubber-band local movement except on FULL_SYNC!)
    if (localSnap && p) {
      if (o.forceSnapPositions) {
        p.x = dq(localSnap[0]);
        p.z = dq(localSnap[1]);
        p.facing = dq(localSnap[2]);
        if (localSnap[8] && NS.data.weapons[localSnap[8]] && p.weaponId !== localSnap[8]) {
          p.weaponId = localSnap[8];
          p.role = NS.data.weapons[localSnap[8]].role;
          recomputeActorMods(p);
          if (p.rig) {
            var cosLoc = (NS.state.meta && NS.state.meta.cosmetics) || {};
            var skLoc = (NS.state.meta && NS.state.meta.equippedSkin) || cosLoc.equippedSkin || 'skin_default';
            p.rig.applyWeaponAndSkin(p.weaponId, skLoc, {
              hairColor: cosLoc.hairColor || '#3b2f2f',
              outfitColor: cosLoc.outfitColor || '#2d5a88'
            });
          }
        }
        if (p.rig) {
          p.rig.group.position.set(p.x, p.y, p.z);
          p.rig.group.rotation.y = p.facing;
        }
      }
      var pWasDowned = !!p.downed;
      var pWasSpec = !!p.spectating;
      p.hp = Math.max(0, localSnap[3]);
      p.maxHp = Math.max(1, localSnap[4]);
      p.shieldHp = Math.max(0, localSnap[5]);
      p.downed = !!localSnap[6];
      p.spectating = (localSnap[9] !== undefined) ? !!localSnap[9] : false;
      if (localSnap[11] !== undefined) p.bleedTimer = Math.max(0, dq(localSnap[11]));
      else if (p.downed && !pWasDowned) p.bleedTimer = NS.config.DOWNED_BLEED_SEC;
      if (localSnap[12] !== undefined) p.reviveProgress = Math.max(0, dq(localSnap[12]));
      if (localSnap[13] !== undefined) p.moltenBurnTimer = Math.max(0, dq(localSnap[13]));

      if (p.downed) {
        p.spectating = false;
        p.y = 0;
        p.actionState = 'DOWNED';
        if (p.bleedTimer <= 0) p.bleedTimer = NS.config.DOWNED_BLEED_SEC;
        if (p.rig) {
          p.rig.group.visible = true;
          p.rig.group.position.set(p.x, 0, p.z);
          if (p.rig.setRescueRing) {
            p.rig.setRescueRing(true, (p.reviveProgress || 0) / Math.max(0.1, NS.config.REVIVE_HOLD_SEC));
          }
        }
        if (!pWasDowned && NS.engine.ui) {
          NS.engine.ui.spawnFloatingText({ x: p.x, y: 2.4, z: p.z }, '你已倒地！(20s)', 'heavy');
        }
      } else if ((pWasDowned || pWasSpec) && !p.spectating && p.hp > 0) {
        restoreStandingRig(p);
      } else if (!p.spectating && p.rig) {
        p.rig.group.visible = true;
        if (p.rig.setRescueRing) p.rig.setRescueRing(false, 0);
      }
    }

    // Reconcile all enemies, Boss, AND Lobby training_dummy (always allow missing wave spawn, smooth dead-reckon on 10Hz STATE_SYNC!)
    applyEnemyRowsFromSnapshot(msg.en, true, !!o.forceSnapPositions);

    // Phase 3B.3: Reconcile active enemy/Boss telegraphs packed in STATE_SYNC (fallback if ENEMY_TELEGRAPH packet dropped!)
    if (Array.isArray(msg.tg) && msg.tg.length > 0) {
      for (var tgi = 0; tgi < msg.tg.length; tgi++) {
        var tr = msg.tg[tgi];
        if (!Array.isArray(tr) || tr.length < 11) continue;
        applyNetworkTelegraph({
          id: tr[0],
          tgType: tr[1],
          x: tr[2],
          z: tr[3],
          f: tr[4],
          r: tr[5],
          rng: tr[6],
          arc: tr[7],
          len: tr[8],
          wid: tr[9],
          rem: tr[10],
          dur: tr[11] !== undefined ? tr[11] : tr[10]
        });
      }
    }

    // Phase 4A: Reconcile Host-authoritative Timed Lava Vents packed in 10Hz STATE_SYNC / FULL_SYNC!
    if (Array.isArray(msg.lv) && msg.lv.length > 0) {
      var localVents = NS.state.lavaVents || [];
      for (var lvi = 0; lvi < msg.lv.length; lvi++) {
        var row = msg.lv[lvi];
        if (!Array.isArray(row) || row.length < 7) continue;
        var lvTarget = null;
        for (var lj = 0; lj < localVents.length; lj++) {
          if (localVents[lj].id === row[0]) { lvTarget = localVents[lj]; break; }
        }
        if (!lvTarget && localVents[lvi]) lvTarget = localVents[lvi];
        if (!lvTarget && _scene && NS.engine.rig && NS.engine.rig.createLavaVentVisual) {
          var vOpts = {
            trapType: row[7] || 'fissure_vent',
            length: row[8] !== undefined ? dq(row[8]) : 0,
            width: row[9] !== undefined ? dq(row[9]) : 0,
            facing: row[10] !== undefined ? dq(row[10]) : 0
          };
          var vVis = NS.engine.rig.createLavaVentVisual(window.THREE, _roomTracker, dq(row[1]), dq(row[2]), dq(row[3]) || 2.15, vOpts);
          _scene.add(vVis.group);
          lvTarget = {
            id: row[0],
            trapType: vOpts.trapType,
            shape: (vOpts.trapType === 'steam_jet' || vOpts.trapType === 'radial_channel') ? 'rect' : 'circle',
            x: dq(row[1]),
            z: dq(row[2]),
            radius: dq(row[3]) || 2.15,
            length: vOpts.length,
            width: vOpts.width,
            facing: vOpts.facing,
            phase: 'idle',
            timer: 1,
            phaseDur: 1,
            visual: vVis
          };
          localVents.push(lvTarget);
        }
        if (lvTarget) {
          lvTarget.phase = row[4] === 2 ? 'erupt' : (row[4] === 1 ? 'warn' : 'idle');
          lvTarget.timer = Math.max(0, dq(row[5]));
          lvTarget.phaseDur = Math.max(0.05, dq(row[6]));
          if (lvTarget.visual && lvTarget.visual.setPhase) {
            var vProg = 1 - NS.utils.clamp(lvTarget.timer / lvTarget.phaseDur, 0, 1);
            lvTarget.visual.setPhase(lvTarget.phase, vProg);
          }
        }
      }
      NS.state.lavaVents = localVents;
    }
    if (msg.portalOpen !== undefined && NS.state.run && NS.state.run.active) {
      var nextOpenSync = !!msg.portalOpen;
      if (!!NS.state.run.portalOpen !== nextOpenSync) {
        NS.state.run.portalOpen = nextOpenSync;
        if (_env && _env.setPortalOpen) _env.setPortalOpen(nextOpenSync);
      }
    }
    return true;
  }

  function applyAuthoritativeFullSync(msg) {
    if (!msg) return false;
    var net = NS.engine.net;
    var targetPhase = msg.phase || (msg.nodeId ? 'combat' : 'lobby');

    if (targetPhase === 'lobby') {
      if (NS.state.run.active) {
        buildLobbySceneAndDummy();
      }
      applyAuthoritativeStateSync(msg, { forceSnapPositions: true });
      if (net && net.ensureActorSlotsAndModes) net.ensureActorSlotsAndModes();
      return true;
    }

    // Active run recovery (works EVEN IF reconnecting from F5 reload in Lobby!)
    var needRunInit = !NS.state.run.active;
    var targetNodeId = msg.nodeId || 'n_start';
    var needRoomRebuild = needRunInit || (NS.state.run.currentNodeId !== targetNodeId);

    if (needRunInit) {
      var chapterId = msg.chapterId || 'ch1_mist';
      var diffLevel = msg.difficulty || 1;
      var seed = msg.matchSeed || NS.state.matchSeed || 20261201;
      NS.utils.initPrng(seed, 0);

      var run = NS.createEmptyRunState();
      run.active = true;
      run.mode = 'coop';
      run.difficulty = diffLevel;
      run.chapterId = chapterId;
      var chDefFs = NS.data.chapters.chapters[chapterId];
      run.chapterIndex = (chDefFs && typeof chDefFs.index === 'number') ? chDefFs.index : (chapterId === 'ch2_forge' ? 1 : (chapterId === 'ch3_void' ? 2 : 0));
      var mapInfo = NS.data.chapters.generateChapterMap(chapterId);
      run.mapNodes = mapInfo.nodes;
      run.totalCountedTarget = mapInfo.minCountedRooms;
      run.countedRoomsCleared = msg.stageIndex || 0;
      if (Array.isArray(msg.clearedNodeIds)) run.clearedNodeIds = msg.clearedNodeIds.slice();
      NS.state.run = run;

      var p = NS.state.player;
      var partner = NS.state.partner;
      var cos = NS.state.meta.cosmetics;
      if (p) resetActorForRun(p, p.weaponId, cos);
      if (partner) {
        resetActorForRun(partner, partner.weaponId || 'melee_shield', {
          hairColor: '#d8dee9',
          outfitColor: partner.role === 'ranged' ? '#2f6f4e' : '#9c7a3c'
        });
      }
      if (NS.engine.ai) NS.engine.ai.init();
    }

    if (msg.matchSeed && msg.prngStep !== undefined) {
      NS.utils.initPrng(msg.matchSeed, msg.prngStep);
    }

    if (needRoomRebuild) {
      enterMapNode(targetNodeId, { fromNetwork: true, forceRebuild: true });
    }

    if (msg.wave !== undefined) NS.state.run.currentWave = msg.wave;
    if (msg.totalWaves !== undefined) NS.state.run.totalWaves = msg.totalWaves;
    if (msg.stageIndex !== undefined) NS.state.run.countedRoomsCleared = msg.stageIndex;

    applyAuthoritativeStateSync(msg, { forceSnapPositions: true });

    if (msg.portalOpen && NS.state.run.active && !NS.state.run.portalOpen) {
      NS.state.run.portalOpen = true;
      if (_env && _env.setPortalOpen) _env.setPortalOpen(true);
    }
    if (NS.state.partner && net && net.syncRemoteMoveTarget) {
      net.syncRemoteMoveTarget(NS.state.partner.x, NS.state.partner.z, NS.state.partner.facing, false, NS.state.partner.actionState);
    }
    if (net && net.ensureActorSlotsAndModes) net.ensureActorSlotsAndModes();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) {
      NS.engine.ui.onModeChanged(NS.state.mode);
    }
    return true;
  }

  function onDungeonEnemyKilled(enemy, fromNetwork) {
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (NS.state.run && NS.state.run.active) {
      NS.state.run.killsThisRun = (NS.state.run.killsThisRun || 0) + 1;
    }
    if (!fromNetwork && NS.state.run.active && NS.state.run.mode === 'coop' && NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost()) {
      NS.engine.net.broadcastKillEvent({
        enemyId: enemy.id,
        x: NS.engine.net.q(enemy.x),
        z: NS.engine.net.q(enemy.z),
        gold: enemy.gold || 5,
        xp: enemy.xp || 9,
        potionCharge: enemy.potionCharge || 8,
        isBoss: !!enemy.isBoss
      });
    }
    var baseGold = enemy.gold || 5;
    if (p) {
      var pGold = Math.round(baseGold * (1 + ((p.computedMods && p.computedMods.goldPct) || 0)));
      p.gold += pGold;
      addPotionProgressToActor(p, enemy.potionCharge || 8);
    }
    if (partner) {
      var aiGold = Math.round(baseGold * (1 + ((partner.computedMods && partner.computedMods.goldPct) || 0)));
      partner.gold += aiGold;
      addPotionProgressToActor(partner, enemy.potionCharge || 8);
    }
    grantSharedXp(enemy.xp || 9);

    spawnVfxMesh('ring', { x: enemy.x, z: enemy.z, color: 0x4ade80, targetRadius: enemy.isBoss ? 4.8 : 1.9, life: 0.34 });
    if (enemy.isTotem && NS.engine.ui) {
      var totKillTxt = enemy.defId === 'furnace_core' ? '擊碎熔核爐芯！' : '擊碎再生圖騰！';
      NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.3, z: enemy.z }, totKillTxt, 'poise');
    }
    if (enemy.rig) {
      enemy.rig.dispose();
      enemy.rig = null;
    }
    // When Boss dies, immediately destroy & clean up all remaining Sapling Totems (zero leftover geometry!)
    if (enemy.isBoss) {
      for (var ti = NS.state.enemies.length - 1; ti >= 0; ti--) {
        var sub = NS.state.enemies[ti];
        if (sub && sub.isTotem && sub !== enemy) {
          sub.hp = 0;
          if (sub.rig) { sub.rig.dispose(); sub.rig = null; }
          NS.state.enemies.splice(ti, 1);
        }
      }
    }
    if (!fromNetwork && enemy.isTotem && NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
      NS.engine.net.pushStateSyncNow();
    }
  }

  function applyDamageToActor(actor, rawDmg, dmgOpts) {
    if (!actor || actor.downed || actor.spectating) return;
    if (actor.invulnTimer > 0 || (actor.isPlayer && NS.state.debug.godMode)) {
      if (actor.isPlayer && NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.2, z: actor.z }, '閃避無敵!', 'info');
      return;
    }

    var w = getWeapon(actor.weaponId);
    var mods = actor.computedMods || createEmptyMods();
    var dOpts = dmgOpts || {};
    var dmg = rawDmg;

    // Phase 4A Molten Striders / Forge Core: Lava Vent & Magma Pool DR (-35% / -20%)!
    if (dOpts.isLavaHazard && (mods.lavaHazardDrPct || 0) > 0) {
      dmg *= (1 - NS.utils.clamp(mods.lavaHazardDrPct, 0, 0.65));
    }

    // Melee innate base DR + relic DR + active charge DR + Sword & Shield T2 block DR + Greatsword E superArmor DR
    var baseDR = w.baseDR || 0;
    var isBlocking = (actor.actionState === 'CHARGE' && w.charge && w.charge.damageReduction) || (w.id === 'melee_shield' && actor.shieldHp > 0);
    var chargeDR = (actor.actionState === 'CHARGE' && w.charge && w.charge.damageReduction) ? w.charge.damageReduction : 0;
    var shieldBlockBonus = (w.id === 'melee_shield' && isBlocking) ? (mods.shieldBlockDrBonus || 0) : 0;
    var superDR = (actor.superArmor && w.skill2 && w.skill2.superArmorDR) ? w.skill2.superArmorDR : 0;
    var totalDR = NS.utils.clamp(baseDR + (mods.dmgReduction || 0) + chargeDR + shieldBlockBonus + superDR, 0, 0.82);
    if (totalDR > 0) {
      var reduced = Math.round(dmg * totalDR);
      dmg -= reduced;
      actor.stats.dmgTakenBlocked += reduced;
    }
    // Phase 4A Forged Counter Bracer: on taking hit or blocking, gain 10% max HP shield (8s CD) + reflect fire AoE within 3.2m!
    if ((mods.counterShieldPct || 0) > 0 && (actor.counterBracerCd || 0) <= 0) {
      actor.counterBracerCd = mods.counterShieldCd || 8.0;
      var cbShield = Math.max(12, Math.round(actor.maxHp * mods.counterShieldPct));
      actor.shieldHp = Math.max(actor.shieldHp || 0, cbShield);
      actor.shieldTimer = Math.max(actor.shieldTimer || 0, 6.0);
      var refR = mods.counterFireReflectRadius || 3.2;
      spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0xff6b1a, targetRadius: refR, life: 0.28 });
      applyCircleAoE(actor, actor.x, actor.z, refR, {
        dmg: mods.counterFireReflectDmg || 48, poise: 14, burnSec: 2.5, color: 0xff6b1a
      });
    }
    if (actor.shieldHp > 0) {
      var absorb = Math.min(actor.shieldHp, dmg);
      actor.shieldHp -= absorb;
      dmg -= absorb;
      actor.stats.dmgTakenBlocked += absorb;
      // Bastion Domain visual counter-reflect wave when blocking attacks!
      if (w.id === 'melee_shield' && absorb > 0 && w.skill2 && w.skill2.reflectDmg) {
        spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0xffe082, targetRadius: 3.1, life: 0.24 });
        applyCircleAoE(actor, actor.x, actor.z, 3.2, { dmg: w.skill2.reflectDmg, poise: 14, color: 0xffe082 });
      }
    }
    // Sword & Shield T3-A 荊棘反傷流: radiant counter AoE + taunt on block or hit!
    if (w.id === 'melee_shield' && mods.shThornsDmg > 0) {
      spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0xfde047, targetRadius: 3.5, life: 0.26 });
      applyCircleAoE(actor, actor.x, actor.z, 3.5, {
        dmg: mods.shThornsDmg,
        poise: 18,
        tauntSec: mods.shThornsTauntSec || 4.0,
        color: 0xfde047
      });
    }

    var finalDmg = Math.max(0, Math.round(dmg));
    if (actor.isPlayer && finalDmg > 0 && NS.state.run && NS.state.run.active) {
      NS.state.run.roomDamageTaken = true;
    }
    actor.hp = Math.max(0, actor.hp - finalDmg);
    actor.stats.dmgTakenBlocked += finalDmg;

    // Phase 4A.3 Option A Core-Linked Boss Hammer Overheat Burn (4.0s DoT!)
    if (dOpts.applyMoltenBurn && actor.hp > 0 && !actor.downed) {
      actor.moltenBurnTimer = 4.0;
      actor.moltenBurnTickAccum = 0;
      if (NS.engine.ui) {
        NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.55, z: actor.z }, '🔥 熔核燃燒!', 'heavy');
      }
    }

    // Common T3-A 不屈誓約 Lv.3: 1x/run death-defy (keep 1 HP + 1.5s invuln)!
    if (actor.hp <= 0 && actor.isPlayer && NS.state.run && NS.state.run.active && mods.deathDefyOnce && !NS.state.run.deathDefyUsed) {
      NS.state.run.deathDefyUsed = true;
      actor.hp = 1;
      actor.invulnTimer = Math.max(actor.invulnTimer || 0, 1.5);
      spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0xfde047, targetRadius: 3.6, life: 0.45 });
      if (NS.engine.audio) NS.engine.audio.playPoiseBreak();
      if (NS.engine.ui) {
        NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.5, z: actor.z }, '不屈誓約・免死！', 'poise');
        NS.engine.ui.showToast('不屈誓約發動：保留 1 HP 並獲得 1.5 秒無敵！');
      }
      return;
    }

    if (actor.rig) actor.rig.triggerHitFlash(0.14);
    if (actor.isPlayer && NS.engine.camera) NS.engine.camera.addShake(0.18, 0.14);
    if (NS.engine.audio && actor.isPlayer) NS.engine.audio.playHit({ heavy: finalDmg >= 28, crit: false, weaponType: 'melee' });
    if (NS.engine.ui && finalDmg > 0) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.1, z: actor.z }, '-' + finalDmg, 'heavy');

    if (actor.hp <= 0) {
      if (!NS.state.run.active) {
        actor.hp = 1;
        return;
      }
      actor.downed = true;
      actor.spectating = false;
      actor.bleedTimer = NS.config.DOWNED_BLEED_SEC;
      actor.reviveProgress = 0;
      actor.actionState = 'DOWNED';
      actor.y = 0;
      if (actor.rig) {
        actor.rig.group.visible = true;
        actor.rig.group.position.set(actor.x, 0, actor.z);
        if (actor.rig.setRescueRing) actor.rig.setRescueRing(true, 0);
      }
      if (NS.engine.audio) NS.engine.audio.playWarning();
      if (NS.engine.ui) {
        if (actor.isPlayer) {
          NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.4, z: actor.z }, '你已倒地！(20s)', 'heavy');
        } else {
          NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.4, z: actor.z }, 'SOS 救援', 'heavy');
        }
      }
      if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
        NS.engine.net.pushStateSyncNow();
      }
      checkPartyWipe();
    }
  }

  function checkPartyWipe() {
    if (!NS.state.run.active) return;
    var p = NS.state.player;
    var partner = NS.state.partner;
    var pOut = !p || p.downed || p.spectating;
    var aiOut = !partner || partner.downed || partner.spectating;
    if (pOut && aiOut) finalizeRunSummary(false, 'wipe');
  }

  function applyMeleeArcHit(attacker, originX, originZ, facing, range, arc, hitOpts) {
    var dir = NS.utils.yawToDir(facing);
    var fx = dir.x;
    var fz = dir.z;
    _lastAttackAlign.hitDirX = fx;
    _lastAttackAlign.hitDirZ = fz;
    var halfCos = Math.cos((arc || Math.PI) * 0.5);
    var hits = 0;
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (en.hp <= 0) continue;
      var dx = en.x - originX;
      var dz = en.z - originZ;
      var dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > range + en.radius) continue;
      if (dist > 0.01) {
        var dot = (dx * fx + dz * fz) / dist;
        if (dot < halfCos && dist > en.radius + 0.5) continue;
      }
      applyDamageToEnemy(attacker, en, hitOpts);
      hits += 1;
    }
    return hits;
  }

  function applyLineHit(attacker, originX, originZ, facing, length, width, hitOpts) {
    var dir = NS.utils.yawToDir(facing);
    var fx = dir.x;
    var fz = dir.z;
    var px = -fz;
    var pz = fx;
    _lastAttackAlign.hitDirX = fx;
    _lastAttackAlign.hitDirZ = fz;
    var halfW = (width || 1.6) * 0.5;
    var hits = 0;
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (en.hp <= 0) continue;
      var rx = en.x - originX;
      var rz = en.z - originZ;
      var along = rx * fx + rz * fz;
      if (along < -en.radius * 0.4 || along > length + en.radius) continue;
      var perp = Math.abs(rx * px + rz * pz);
      if (perp > halfW + en.radius) continue;
      applyDamageToEnemy(attacker, en, hitOpts);
      hits += 1;
    }
    return hits;
  }

  function triggerChainLightning(attacker, firstTarget, customOpts) {
    if (!attacker || !firstTarget) return 0;
    var co = customOpts || {};
    var w = NS.data.weapons.ranged_magicbow;
    var sk = w.skill2;
    var mods = (attacker && attacker.computedMods) || createEmptyMods();
    var maxJumps = co.jumps || ((sk.chainJumps || 5) + (mods.chainJumpsBonus || 0));
    var radius = co.radius || sk.chainRadius || 6.8;
    var vulnSec = co.vulnSec || sk.vulnSec || 5.5;
    var vulnMult = co.vulnMult || ((sk.vulnMult || 1.30) + (mods.shockVulnBonus || 0));

    var visited = {};
    var cur = firstTarget;
    var jumps = 0;
    while (cur && jumps < maxJumps) {
      visited[cur.id] = true;
      jumps += 1;
      applyDamageToEnemy(attacker, cur, {
        dmg: co.dmg || sk.chainDmg || 52.0,
        poise: co.poise !== undefined ? co.poise : (sk.chainPoise || 24),
        shockVulnSec: vulnSec,
        shockVulnMult: vulnMult,
        heavy: jumps === 1,
        fromChainStorm: !!co.fromChainStorm,
        color: sk.color || 0xe879f9
      });
      spawnVfxMesh('hit_flash_cross', { x: cur.x, y: 1.32, z: cur.z, color: 0x7dd3fc, scale: 1.05, life: 0.24 });
      spawnSparkSpray(cur.x, 1.32, cur.z, 3, { type: 'crystal_shard', color: 0x7dd3fc, speed: 3.6, upSpeed: 3.8, life: 0.28 });

      // Find nearest unvisited living enemy within chainRadius
      var next = null;
      var bestD = Infinity;
      for (var i = 0; i < NS.state.enemies.length; i++) {
        var cand = NS.state.enemies[i];
        if (cand.hp <= 0 || visited[cand.id]) continue;
        var d = NS.utils.dist2D(cur.x, cur.z, cand.x, cand.z);
        if (d <= radius && d < bestD) {
          bestD = d;
          next = cand;
        }
      }
      if (next) {
        spawnVfxMesh('jagged_lightning', {
          x1: cur.x, y1: 1.25, z1: cur.z,
          x2: next.x, y2: 1.25, z2: next.z,
          color: 0x38d9ff, coreColor: 0xffffff,
          branches: true, thickness: 0.96, life: 0.38
        });
      }
      cur = next;
    }
    _lastAttackAlign.mbChainJumps = jumps;
    if (NS.engine.audio) NS.engine.audio.playPoiseBreak();
    if (NS.engine.ui) {
      NS.engine.ui.spawnFloatingText({ x: firstTarget.x, y: 2.6, z: firstTarget.z }, '易傷連鎖閃電 ×' + jumps, 'skill');
    }
    return jumps;
  }

  function applyCircleAoE(attacker, cx, cz, radius, hitOpts) {
    var hits = 0;
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (en.hp <= 0) continue;
      if (NS.utils.dist2D(cx, cz, en.x, en.z) <= radius + en.radius) {
        applyDamageToEnemy(attacker, en, hitOpts);
        hits += 1;
      }
    }
    return hits;
  }

  function spawnProjectile(opts) {
    var THREE = window.THREE;
    if (!_scene || !THREE) return null;
    var o = opts || {};
    var color = o.color !== undefined ? o.color : 0x7cf29c;
    var group = new THREE.Group();

    if (o.isEnergyArrow || o.isBouncingArrow) {
      // Phase 2.11 Magic Bow: Radiant cyan-violet dual-tone Energy Arrow + Fake Bloom + crossed feathered vfx_trail_grad wake!
      _lastAttackAlign.vfx3dCounts.magicbow += 1;
      var shaftGeo = vfxGeo('energyArrowShaft', function () { return new THREE.CylinderGeometry(0.028, 0.028, 1.24, 6); });
      var headGeo = vfxGeo('energyArrowHead', function () { return new THREE.ConeGeometry(0.098, 0.34, 4); });
      var finPlaneGeo = vfxGeo('energyArrowFinP', function () { return new THREE.PlaneGeometry(0.28, 0.34); });
      var wakeGeo = vfxGeo('energyArrowWake', function () { return new THREE.PlaneGeometry(0.32, 1.45); });

      var isChain = !!o.carryChainLightning;
      var glowMat = new THREE.MeshBasicMaterial({ color: isChain ? 0xe879f9 : 0x38d9ff, transparent: true, opacity: 0.96, fog: false });
      var coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.99, fog: false });
      var wakeCyanMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: isChain ? 0xe879f9 : 0x38d9ff, transparent: true, opacity: 0.88,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var wakeVioMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: isChain ? 0x38d9ff : 0xc084fc, transparent: true, opacity: 0.78,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;

      var aShaft = new THREE.Mesh(shaftGeo, coreMat);
      aShaft.rotation.x = Math.PI * 0.5;
      var aHead = new THREE.Mesh(headGeo, glowMat);
      aHead.rotation.x = Math.PI * 0.5;
      aHead.position.z = 0.72;
      var aFinH = new THREE.Mesh(finPlaneGeo, wakeVioMat);
      aFinH.rotation.set(Math.PI * 0.5, 0, 0);
      aFinH.position.z = -0.46;
      var aFinV = new THREE.Mesh(finPlaneGeo, wakeCyanMat);
      aFinV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      aFinV.position.z = -0.46;
      var aWakeH = new THREE.Mesh(wakeGeo, wakeCyanMat);
      aWakeH.rotation.set(Math.PI * 0.5, 0, 0);
      aWakeH.position.z = -1.02;
      var aWakeV = new THREE.Mesh(wakeGeo, wakeVioMat);
      aWakeV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      aWakeV.position.z = -1.02;
      group.add(aShaft, aHead, aFinH, aFinV, aWakeH, aWakeV);
      addSoftSprite(group, 'vfx_soft_glow', isChain ? 0xe879f9 : 0x38d9ff, 0.85, 0.88, 0.88, 0, 0, 0.62);
      addSoftSprite(group, 'vfx_impact_cross', 0xffffff, 0.92, 0.56, 0.56, 0, 0, 0.72);

      var arrowScale = o.isBouncingArrow ? (isChain ? 1.32 : 1.22) : 1.05;
      group.scale.set(arrowScale, arrowScale, arrowScale);
    } else if (o.isVortexOrb) {
      _lastAttackAlign.vfx3dCounts.magicbow += 1;
      var vGeo = vfxGeo('vortexOrbCore', function () { return new THREE.OctahedronGeometry(0.24, 1); });
      var vDiscGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var orbMesh = new THREE.Mesh(vGeo, new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.96, fog: false }));
      var haloMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_vortex_nebula'), color: color, transparent: true, opacity: 0.88,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      var haloMesh = new THREE.Mesh(vDiscGeo, haloMat);
      haloMesh.rotation.x = -Math.PI * 0.5;
      haloMesh.scale.set(1.35, 1.35, 1);
      group.add(orbMesh, haloMesh);
      addSoftSprite(group, 'vfx_soft_glow', 0x38d9ff, 0.90, 1.25, 1.25, 0, 0, 0);
    } else if (o.isPiercingWindArrow) {
      // Phase 2.11 Longbow Charged / Q Piercing Arrow: Thicker luminous physical arrow + feathered pale-gold wake + translucent wind spiral!
      _lastAttackAlign.vfx3dCounts.longbow += 1;
      var pwShaftGeo = vfxGeo('lb_pw_shaft', function () { return new THREE.CylinderGeometry(0.042, 0.042, 1.56, 6); });
      var pwHeadGeo = vfxGeo('lb_pw_head', function () { return new THREE.ConeGeometry(0.115, 0.38, 4); });
      var pwConeGeo = vfxGeo('lb_pw_cone', function () { return new THREE.ConeGeometry(0.32, 1.65, 10, 1, true); });
      var pwWakeGeo = vfxGeo('lb_pw_wake', function () { return new THREE.PlaneGeometry(0.34, 1.55); });
      var pwCoreMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7, fog: false });
      var pwHeadMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
      var pwWindMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0x67e8f9, transparent: true, opacity: 0.64,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var pwWakeMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xffe082, transparent: true, opacity: 0.86,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;

      var pwShaft = new THREE.Mesh(pwShaftGeo, pwCoreMat);
      pwShaft.rotation.x = Math.PI * 0.5;
      var pwHead = new THREE.Mesh(pwHeadGeo, pwHeadMat);
      pwHead.rotation.x = Math.PI * 0.5;
      pwHead.position.z = 0.88;
      var windWrap = new THREE.Group();
      var pwCone = new THREE.Mesh(pwConeGeo, pwWindMat);
      pwCone.rotation.x = Math.PI * 0.5;
      pwCone.position.z = 0.14;
      windWrap.add(pwCone);
      var pwWakeH = new THREE.Mesh(pwWakeGeo, pwWakeMat);
      pwWakeH.rotation.set(Math.PI * 0.5, 0, 0);
      pwWakeH.position.z = -1.15;
      var pwWakeV = new THREE.Mesh(pwWakeGeo, pwWakeMat);
      pwWakeV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      pwWakeV.position.z = -1.15;
      group.add(pwShaft, pwHead, windWrap, pwWakeH, pwWakeV);
      addSoftSprite(group, 'vfx_soft_glow', 0xa7f3d0, 0.80, 0.92, 0.92, 0, 0, 0.78);
      group.userData.windCone = windWrap;
    } else if (o.isLongbowArrow) {
      // Phase 2.11 Longbow Normal Arrow: Readable thicker physical shaft + bright arrowhead + pale-gold feathered wake!
      _lastAttackAlign.vfx3dCounts.longbow += 1;
      var lbShaftGeo = vfxGeo('lb_norm_shaft', function () { return new THREE.CylinderGeometry(0.036, 0.036, 1.38, 6); });
      var lbHeadGeo = vfxGeo('lb_norm_head', function () { return new THREE.ConeGeometry(0.105, 0.34, 4); });
      var lbFinGeo = vfxGeo('lb_norm_fin', function () { return new THREE.PlaneGeometry(0.24, 0.32); });
      var lbWakeGeo = vfxGeo('lb_norm_wake', function () { return new THREE.PlaneGeometry(0.26, 1.28); });
      var lbShaftMat = new THREE.MeshBasicMaterial({ color: 0xfde68a, fog: false });
      var lbHeadMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
      var lbFinMat = new THREE.MeshBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.90, side: THREE.DoubleSide, fog: false });
      var lbWakeMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xffe082, transparent: true, opacity: 0.84,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;

      var lbShaft = new THREE.Mesh(lbShaftGeo, lbShaftMat);
      lbShaft.rotation.x = Math.PI * 0.5;
      var lbHead = new THREE.Mesh(lbHeadGeo, lbHeadMat);
      lbHead.rotation.x = Math.PI * 0.5;
      lbHead.position.z = 0.76;
      var lbFinH = new THREE.Mesh(lbFinGeo, lbFinMat);
      lbFinH.rotation.set(Math.PI * 0.5, 0, 0);
      lbFinH.position.z = -0.58;
      var lbFinV = new THREE.Mesh(lbFinGeo, lbFinMat);
      lbFinV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      lbFinV.position.z = -0.58;
      var lbWakeH = new THREE.Mesh(lbWakeGeo, lbWakeMat);
      lbWakeH.rotation.set(Math.PI * 0.5, 0, 0);
      lbWakeH.position.z = -1.04;
      var lbWakeV = new THREE.Mesh(lbWakeGeo, lbWakeMat);
      lbWakeV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      lbWakeV.position.z = -1.04;
      group.add(lbShaft, lbHead, lbFinH, lbFinV, lbWakeH, lbWakeV);
      addSoftSprite(group, 'vfx_soft_glow', 0xffe082, 0.72, 0.56, 0.56, 0, 0, 0.72);
    } else if (o.isCrossbowBolt) {
      // Phase 2.11 Crossbow & Turret Bolt: High-speed sculpted metallic bolt + tight short orange-gold feathered wake (ZERO laser lines!)
      _lastAttackAlign.vfx3dCounts.crossbow += 1;
      var cbShaftGeo = vfxGeo('cb_bolt_shaft', function () { return new THREE.CylinderGeometry(0.032, 0.032, 0.82, 6); });
      var cbHeadGeo = vfxGeo('cb_bolt_head', function () { return new THREE.ConeGeometry(0.088, 0.26, 4); });
      var cbWakeGeo = vfxGeo('cb_bolt_wake', function () { return new THREE.PlaneGeometry(0.22, 0.82); });
      var cbShaftMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, fog: false });
      var cbHeadMat = new THREE.MeshBasicMaterial({ color: 0xffe082, fog: false });
      var cbWakeMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: color, transparent: true, opacity: 0.90,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;

      var cbShaft = new THREE.Mesh(cbShaftGeo, cbShaftMat);
      cbShaft.rotation.x = Math.PI * 0.5;
      var cbHead = new THREE.Mesh(cbHeadGeo, cbHeadMat);
      cbHead.rotation.x = Math.PI * 0.5;
      cbHead.position.z = 0.48;
      var cbWakeH = new THREE.Mesh(cbWakeGeo, cbWakeMat);
      cbWakeH.rotation.set(Math.PI * 0.5, 0, 0);
      cbWakeH.position.z = -0.64;
      var cbWakeV = new THREE.Mesh(cbWakeGeo, cbWakeMat);
      cbWakeV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
      cbWakeV.position.z = -0.64;
      group.add(cbShaft, cbHead, cbWakeH, cbWakeV);
      addSoftSprite(group, 'vfx_soft_glow', color, 0.78, 0.44, 0.44, 0, 0, 0.46);
    } else {
      var pCylGeo = vfxGeo('projBoltUnit', function () { return new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6); });
      var mesh = new THREE.Mesh(pCylGeo, new THREE.MeshBasicMaterial({ color: color, fog: false }));
      var pRadSc = (o.radius || 0.06) / 0.06;
      mesh.scale.set(pRadSc, o.length || 0.9, pRadSc);
      mesh.rotation.x = Math.PI * 0.5;
      group.add(mesh);
      addSoftSprite(group, 'vfx_soft_glow', color, 0.72, 0.65, 0.65, 0, 0, 0.25);
    }

    var yaw = NS.utils.dirToYaw(o.vx, o.vz);
    group.position.set(o.x, 1.32, o.z);
    group.rotation.y = yaw;
    _scene.add(group);
    if (_roomTracker) _roomTracker.track(group);

    if (!o.isEnemy) {
      _lastAttackAlign.projectileYaw = yaw;
      var spd = Math.sqrt(o.vx * o.vx + o.vz * o.vz) || 1;
      _lastAttackAlign.hitDirX = o.vx / spd;
      _lastAttackAlign.hitDirZ = o.vz / spd;
    }

    var proj = {
      owner: o.owner || NS.state.player,
      isEnemy: !!o.isEnemy,
      isEnergyArrow: !!o.isEnergyArrow,
      isBouncingArrow: !!o.isBouncingArrow,
      isVortexOrb: !!o.isVortexOrb,
      width: o.width || 0.76,
      originX: o.originX !== undefined ? o.originX : ((o.owner && !o.isEnemy) ? o.owner.x : o.x),
      originZ: o.originZ !== undefined ? o.originZ : ((o.owner && !o.isEnemy) ? o.owner.z : o.z),
      firstStep: true,
      x: o.x,
      z: o.z,
      vx: o.vx,
      vz: o.vz,
      speed: Math.sqrt(o.vx * o.vx + o.vz * o.vz),
      traveled: 0,
      maxRange: o.range || 12,
      dmg: o.dmg || 20,
      dmgMult: o.dmgMult || 1.0,
      poise: o.poise || 9,
      pierce: o.pierce || 1,
      ricochet: o.ricochet || 0,
      bouncesLeft: o.bouncesLeft || 0,
      bounceRadius: o.bounceRadius || 6.5,
      bounceDecay: o.bounceDecay || 0.90,
      soloBonusPerUnusedBounce: o.soloBonusPerUnusedBounce || 0.30,
      carryChainLightning: !!o.carryChainLightning,
      vortexOpts: o.vortexOpts || null,
      heavy: !!o.heavy,
      isCharge: !!o.isCharge,
      isFullCharge: !!o.isFullCharge,
      isExplosiveBolt: !!o.isExplosiveBolt,
      explosiveDmg: o.explosiveDmg || 0,
      color: color,
      hitIds: {},
      mesh: group
    };
    NS.state.projectiles.push(proj);
    return proj;
  }

  function spawnZoneSummon(opts) {
    var THREE = window.THREE;
    if (!_scene || !THREE) return null;
    var o = opts || {};
    var rad = o.radius || 3.4;
    var group = new THREE.Group();
    var decalGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });

    var vortexLayer1 = null;
    var vortexLayer2 = null;
    var vortexLayer3 = null;
    var vortexCoreGlow = null;
    var vortexStreams = null;
    var flameChildren = null;
    var decalBase = null;

    if (o.kind === 'starfall') {
      // Phase 2.11 Longbow E Starfall: Style-1 Pale-Gold Astral Starlight Ground Decal (ZERO thick solid white ring!)
      _lastAttackAlign.vfx3dCounts.longbow += 1;
      var starMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_star_decal'), color: 0xffe082, transparent: true, opacity: 0.90,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var starSoftMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_soft_glow'), color: 0xffd54f, transparent: true, opacity: 0.34,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      decalBase = new THREE.Mesh(decalGeo, starMat);
      decalBase.rotation.x = -Math.PI * 0.5;
      decalBase.scale.set(rad * 2.12, rad * 2.12, 1);
      decalBase.position.y = 0.06;
      var starAmb = new THREE.Mesh(decalGeo, starSoftMat);
      starAmb.rotation.x = -Math.PI * 0.5;
      starAmb.scale.set(rad * 1.9, rad * 1.9, 1);
      starAmb.position.y = 0.04;
      group.add(starAmb, decalBase);
    } else if (o.kind === 'vortex') {
      // Phase 2.11 Magic Bow Q: Style-1 High-Speed Spinning Fluid Nebula Layers + Singularity Fake Bloom + 8 Slender Energy Filaments (ZERO wireframe cones/blocks!)
      _lastAttackAlign.vfx3dCounts.magicbow += 1;
      var nebMat1 = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_vortex_nebula'), color: 0x38d9ff, transparent: true, opacity: 0.92,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var nebMat2 = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_vortex_nebula'), color: 0xc084fc, transparent: true, opacity: 0.74,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var nebMat3 = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_vortex_nebula'), color: 0x7dd3fc, transparent: true, opacity: 0.56,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 3;

      vortexLayer1 = new THREE.Mesh(decalGeo, nebMat1);
      vortexLayer1.rotation.x = -Math.PI * 0.5;
      vortexLayer1.scale.set(rad * 2.22, rad * 2.22, 1);
      vortexLayer1.position.y = 0.07;

      vortexLayer2 = new THREE.Mesh(decalGeo, nebMat2);
      vortexLayer2.rotation.x = -Math.PI * 0.5;
      vortexLayer2.scale.set(rad * 1.68, rad * 1.68, 1);
      vortexLayer2.position.y = 0.44;

      vortexLayer3 = new THREE.Mesh(decalGeo, nebMat3);
      vortexLayer3.rotation.x = -Math.PI * 0.5;
      vortexLayer3.scale.set(rad * 1.12, rad * 1.12, 1);
      vortexLayer3.position.y = 0.90;

      vortexCoreGlow = new THREE.Group();
      vortexCoreGlow.position.y = 0.62;
      addSoftSprite(vortexCoreGlow, 'vfx_soft_glow', 0x38d9ff, 0.54, 1.95, 1.95, 0, 0, 0);
      addSoftSprite(vortexCoreGlow, 'vfx_soft_glow', 0xd946ef, 0.46, 1.45, 1.45, 0, 0.10, 0);
      addSoftSprite(vortexCoreGlow, 'vfx_impact_cross', 0xe0f2fe, 0.78, 1.35, 1.35, 0, 0.05, 0);

      var filGeo = vfxGeo('mb_vortex_fil', function () { return new THREE.PlaneGeometry(0.18, 1.25); });
      var filCyanMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0x67e8f9, transparent: true, opacity: 0.90,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var filVioMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xe879f9, transparent: true, opacity: 0.86,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      vortexStreams = [];
      for (var vsi = 0; vsi < 8; vsi++) {
        var stRibbon = new THREE.Mesh(filGeo, vsi % 2 === 0 ? filCyanMat : filVioMat);
        stRibbon.userData = { idx: vsi, phase: vsi / 8, baseAng: (vsi / 8) * Math.PI * 2 };
        group.add(stRibbon);
        vortexStreams.push(stRibbon);
      }
      group.add(vortexLayer1, vortexLayer2, vortexLayer3, vortexCoreGlow);
    } else if (o.burnSec > 0) {
      // Phase 2.11 Greatsword E Burning Ground Zone: Style-1 Scorched Lava Crack Decal + 8 Flickering Soft-Edge Flame Sprites (ZERO cones / ZERO thick ring!)
      _lastAttackAlign.vfx3dCounts.greatsword += 1;
      var lavaMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_lava_crack'), transparent: true, opacity: 0.94,
        side: THREE.DoubleSide, depthWrite: false, fog: false
      });
      var lavaGlowMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_soft_glow'), color: 0xff6d00, transparent: true, opacity: 0.50,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      decalBase = new THREE.Mesh(decalGeo, lavaMat);
      decalBase.rotation.x = -Math.PI * 0.5;
      decalBase.scale.set(rad * 2.25, rad * 2.25, 1);
      decalBase.position.y = 0.06;
      var lavaUnderGlow = new THREE.Mesh(decalGeo, lavaGlowMat);
      lavaUnderGlow.rotation.x = -Math.PI * 0.5;
      lavaUnderGlow.scale.set(rad * 1.85, rad * 1.85, 1);
      lavaUnderGlow.position.y = 0.08;
      group.add(decalBase, lavaUnderGlow);

      flameChildren = [];
      var fCols = [0xffb74d, 0xff7018, 0xffd580, 0xff5722];
      for (var zfi = 0; zfi < 8; zfi++) {
        var zfAng = (zfi / 8) * Math.PI * 2;
        var zfRad = zfi === 0 ? 0.35 : (rad * (0.42 + (zfi % 2) * 0.34));
        var baseW = zfi === 0 ? 1.15 : (0.82 + (zfi % 3) * 0.14);
        var baseH = zfi === 0 ? 1.55 : (1.10 + (zfi % 2) * 0.28);
        var flSp = addSoftSprite(
          group, 'vfx_flame_tongue', fCols[zfi % fCols.length], 0.88,
          baseW, baseH, Math.cos(zfAng) * zfRad, baseH * 0.42, Math.sin(zfAng) * zfRad
        );
        flSp.userData = { phase: zfi * 1.15, baseW: baseW, baseH: baseH };
        flameChildren.push(flSp);
      }
    } else {
      var genMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_soft_glow'), color: o.color || 0xa855f7, transparent: true, opacity: 0.62,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      decalBase = new THREE.Mesh(decalGeo, genMat);
      decalBase.rotation.x = -Math.PI * 0.5;
      decalBase.scale.set(rad * 2.0, rad * 2.0, 1);
      decalBase.position.y = 0.06;
      group.add(decalBase);
    }

    group.position.set(o.x, 0, o.z);
    _scene.add(group);
    if (_roomTracker) _roomTracker.track(group);

    var zone = {
      owner: o.owner || NS.state.player,
      kind: o.kind || 'zone', // 'zone' | 'vortex' | 'starfall'
      x: o.x,
      z: o.z,
      radius: rad,
      delayTimer: o.delaySec || 0,
      initialStarfallDone: false,
      timer: o.duration || 3.5,
      age: 0,
      pullSpeed: o.pullSpeed || 0,
      tickInterval: o.tickInterval || 0.5,
      tickAccum: o.kind === 'vortex' ? 0.18 : (o.tickInterval || 0.5),
      tickDmg: o.tickDmg || 20,
      tickPoise: o.tickPoise || 8,
      burnSec: o.burnSec || 0,
      slowSec: o.slowSec || 0,
      color: o.color || 0xa855f7,
      decalBase: decalBase,
      vortexLayer1: vortexLayer1,
      vortexLayer2: vortexLayer2,
      vortexLayer3: vortexLayer3,
      vortexCoreGlow: vortexCoreGlow,
      vortexStreams: vortexStreams,
      flameChildren: flameChildren,
      mesh: group
    };
    NS.state.summons.push(zone);
    return zone;
  }

  function spawnTurretFlight(owner, startX, startZ, targetX, targetZ, skillDef) {
    var THREE = window.THREE;
    if (!_scene || !THREE) return null;
    _lastAttackAlign.vfx3dCounts.crossbow += 1;
    var capGeo = vfxGeo('cb_turret_pod', function () { return new THREE.OctahedronGeometry(0.28, 0); });
    var cap = new THREE.Mesh(
      capGeo,
      new THREE.MeshStandardMaterial({ color: skillDef.color || 0xffca28, metalness: 0.6, roughness: 0.3 })
    );
    cap.position.set(startX, 1.0, startZ);
    _scene.add(cap);
    if (_roomTracker) _roomTracker.track(cap);

    var flight = {
      owner: owner,
      kind: 'turret_flight',
      startX: startX,
      startZ: startZ,
      targetX: targetX,
      targetZ: targetZ,
      x: startX,
      z: startZ,
      elapsed: 0,
      sparkAccum: 0,
      flightSec: skillDef.flightSec || 0.36,
      timer: (skillDef.flightSec || 0.36) + 0.05,
      skillDef: skillDef,
      mesh: cap
    };
    NS.state.summons.push(flight);
    return flight;
  }

  function spawnTurretSummon(owner, x, z, skillDef) {
    var THREE = window.THREE;
    if (!_scene || !THREE) return null;

    var ownerMods = (owner && owner.computedMods) || createEmptyMods();
    var maxTurretsAllowed = ownerMods.cbTurretMaxCount >= 2 ? 2 : 1;
    var activeTurrets = [];
    for (var i = 0; i < NS.state.summons.length; i++) {
      if (NS.state.summons[i].kind === 'turret' && NS.state.summons[i].owner === owner) activeTurrets.push(i);
    }
    if (activeTurrets.length >= maxTurretsAllowed) {
      var oldest = NS.state.summons.splice(activeTurrets[0], 1)[0];
      if (oldest && oldest.mesh && _roomTracker) _roomTracker.release(oldest.mesh);
    }

    // Phase 2.11 Resculpted Auto-Crossbow Turret: Splayed wood-iron tripod + brass gear ring + mini heavy crossbow w/ dual curved prod limbs & recoil slide!
    var group = new THREE.Group();
    var woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.78, metalness: 0.08 });
    var ironMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.78 });
    var brassMat = new THREE.MeshStandardMaterial({ color: 0xf5b942, roughness: 0.30, metalness: 0.80 });
    var steelMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.22, metalness: 0.88 });
    var stringMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, fog: false });

    var legGeo = vfxGeo('cb_turret_leg', function () { return new THREE.CylinderGeometry(0.042, 0.056, 0.68, 6); });
    var footGeo = vfxGeo('cb_turret_foot', function () { return new THREE.CylinderGeometry(0.08, 0.10, 0.06, 6); });
    var hubGeo = vfxGeo('cb_turret_hub', function () { return new THREE.CylinderGeometry(0.16, 0.21, 0.22, 8); });
    var gearTorusGeo = vfxGeo('cb_turret_gearring', function () { return new THREE.TorusGeometry(0.24, 0.036, 6, 14); });
    var gearToothGeo = vfxGeo('cb_turret_geartooth', function () { return new THREE.BoxGeometry(0.06, 0.05, 0.09); });
    var stockGeo = vfxGeo('cb_turret_stock', function () { return new THREE.BoxGeometry(0.18, 0.15, 0.76); });
    var railGeo = vfxGeo('cb_turret_rail', function () { return new THREE.BoxGeometry(0.08, 0.06, 0.84); });
    var prodHalfGeo = vfxGeo('cb_turret_prodhalf', function () { return new THREE.BoxGeometry(0.42, 0.055, 0.075); });
    var tipCapGeo = vfxGeo('cb_turret_tipcap', function () { return new THREE.SphereGeometry(0.05, 6, 6); });
    var strHalfGeo = vfxGeo('cb_turret_strhalf', function () { return new THREE.CylinderGeometry(0.012, 0.012, 0.44, 4); });
    var sideCogGeo = vfxGeo('cb_turret_sidecog', function () { return new THREE.CylinderGeometry(0.13, 0.13, 0.045, 10); });
    var boltGeo = vfxGeo('cb_turret_loadedbolt', function () { return new THREE.CylinderGeometry(0.024, 0.024, 0.66, 6); });

    // 1. Splayed 3-leg tripod + iron foot pads
    for (var li = 0; li < 3; li++) {
      var la = (li / 3) * Math.PI * 2 + Math.PI / 6;
      var legPivot = new THREE.Group();
      legPivot.rotation.y = la;
      var leg = new THREE.Mesh(legGeo, woodMat);
      leg.position.set(0, 0.29, 0.20);
      leg.rotation.x = -0.46;
      var foot = new THREE.Mesh(footGeo, ironMat);
      foot.position.set(0, 0.03, 0.36);
      legPivot.add(leg, foot);
      group.add(legPivot);
    }
    var hub = new THREE.Mesh(hubGeo, ironMat);
    hub.position.y = 0.52;
    group.add(hub);

    // 2. Rotating horizontal brass gear collar
    var gearRing = new THREE.Group();
    gearRing.position.y = 0.54;
    var gRingMesh = new THREE.Mesh(gearTorusGeo, brassMat);
    gRingMesh.rotation.x = Math.PI * 0.5;
    gearRing.add(gRingMesh);
    for (var gi = 0; gi < 6; gi++) {
      var ga = (gi / 6) * Math.PI * 2;
      var gt = new THREE.Mesh(gearToothGeo, brassMat);
      gt.position.set(Math.cos(ga) * 0.28, 0, Math.sin(ga) * 0.28);
      gt.rotation.y = -ga;
      gearRing.add(gt);
    }
    group.add(gearRing);

    // 3. Rotating Mini Heavy Crossbow Head with Recoil Slide
    var head = new THREE.Group();
    head.position.y = 0.72;
    var recoilSlide = new THREE.Group();
    head.add(recoilSlide);

    var stock = new THREE.Mesh(stockGeo, woodMat);
    stock.position.set(0, 0, 0.08);
    var receiver = new THREE.Mesh(railGeo, ironMat);
    receiver.position.set(0, 0.09, 0.14);
    var brassTrack = new THREE.Mesh(railGeo, brassMat);
    brassTrack.scale.set(0.55, 0.55, 0.96);
    brassTrack.position.set(0, 0.13, 0.16);
    var loadedBolt = new THREE.Mesh(boltGeo, steelMat);
    loadedBolt.rotation.x = Math.PI * 0.5;
    loadedBolt.position.set(0, 0.16, 0.28);

    // Dual curved swept-back metallic bow limbs (prod) + brass tips
    var prodL = new THREE.Mesh(prodHalfGeo, ironMat);
    prodL.position.set(-0.22, 0.08, 0.36);
    prodL.rotation.y = 0.34;
    var prodR = new THREE.Mesh(prodHalfGeo, ironMat);
    prodR.position.set(0.22, 0.08, 0.36);
    prodR.rotation.y = -0.34;
    var tipL = new THREE.Mesh(tipCapGeo, brassMat);
    tipL.position.set(-0.42, 0.08, 0.28);
    var tipR = new THREE.Mesh(tipCapGeo, brassMat);
    tipR.position.set(0.42, 0.08, 0.28);

    // Taut bowstring angled back to latch
    var strL = new THREE.Mesh(strHalfGeo, stringMat);
    strL.position.set(-0.21, 0.09, 0.15);
    strL.rotation.set(0, -0.58, Math.PI * 0.5);
    var strR = new THREE.Mesh(strHalfGeo, stringMat);
    strR.position.set(0.21, 0.09, 0.15);
    strR.rotation.set(0, 0.58, Math.PI * 0.5);

    // Side brass winding cogwheel
    var sideCog = new THREE.Mesh(sideCogGeo, brassMat);
    sideCog.rotation.z = Math.PI * 0.5;
    sideCog.position.set(0.13, 0.03, -0.06);

    recoilSlide.add(stock, receiver, brassTrack, loadedBolt, prodL, prodR, tipL, tipR, strL, strR, sideCog);
    group.add(head);

    var safeTurret = findClearPosition(x, z, 0.48);
    x = safeTurret.x;
    z = safeTurret.z;
    group.position.set(x, 0, z);
    _scene.add(group);
    if (_roomTracker) _roomTracker.track(group);

    var cbTurretLv = ownerMods.cbTurretLv || 0;
    var turretRateMult = cbTurretLv > 0 ? (1 + ([0.18, 0.32, 0.45][cbTurretLv - 1] || 0.18)) : 1.0;
    var turretSecBonus = cbTurretLv > 0 ? ([3, 5, 8][cbTurretLv - 1] || 3) : 0;
    var rec = {
      owner: owner,
      kind: 'turret',
      x: x,
      z: z,
      timer: (skillDef.turretSec || 12.0) + turretSecBonus,
      fireInterval: (skillDef.fireInterval || 0.62) / turretRateMult,
      fireAccum: 0.2,
      boltDmg: skillDef.boltDmg || 14,
      boltPoise: skillDef.boltPoise || 6,
      range: skillDef.turretRange || 8.0,
      color: skillDef.color || 0xffca28,
      recoil: 0,
      head: head,
      recoilSlide: recoilSlide,
      gearRing: gearRing,
      mesh: group
    };
    NS.state.summons.push(rec);
    return rec;
  }

  function actorComboAttack(actor, aimDir) {
    if (!actor || actor.downed || actor.spectating) return false;
    var w = getWeapon(actor.weaponId);
    if (actor.actionState !== 'IDLE' && actor.actionState !== 'MOVE') return false;

    // Ranged magazine / reload check (Crossbow Overdrive grants infinite ammo!)
    var isInfAmmo = actor.overdriveTimer > 0 && w.skill2 && w.skill2.infiniteAmmo;
    if (actor.maxAmmo > 0 && !isInfAmmo) {
      if (actor.reloading) return false;
      if (actor.ammo <= 0) {
        startActorReload(actor);
        return false;
      }
    }

    var stepIdx = actor.comboWindowTimer > 0 ? (actor.comboStep % w.combo.length) : 0;
    var move = w.combo[stepIdx];
    var postDodgeAtkBonus = (actor.postDodgeHasteTimer > 0 && actor.computedMods && actor.computedMods.postDodgeAtkSpdPct)
      ? actor.computedMods.postDodgeAtkSpdPct : 0;
    var speedMult = 1.0 + ((actor.computedMods && actor.computedMods.atkSpeedPct) || 0) + postDodgeAtkBonus;
    if (actor.frenzyTimer > 0 && w.skill2 && w.skill2.atkSpeedMult) speedMult *= w.skill2.atkSpeedMult;
    if (actor.overdriveTimer > 0 && w.skill2 && w.skill2.atkSpeedMult) {
      var cbBarLv = (actor.computedMods && actor.computedMods.cbBarrageLv) || 0;
      var cbBarMult = cbBarLv > 0 ? (1 + ([0.15, 0.26, 0.38][cbBarLv - 1] || 0.15)) : 1.0;
      speedMult *= w.skill2.atkSpeedMult * cbBarMult;
    }

    // Single-Direction-Vector Iron Rule: lock enemy within strict weapon range and align model + hitbox + VFX identically
    var resolved = getResolvedAimForActor(actor, aimDir, true, w.autoLockRange);
    actor.facing = NS.utils.dirToYaw(resolved.x, resolved.z);
    actor.pendingAimX = resolved.x;
    actor.pendingAimZ = resolved.z;
    if (actor.rig) actor.rig.group.rotation.y = actor.facing;
    if (actor.isPlayer) _lastAttackAlign.actorYaw = actor.facing;

    actor.activeComboIdx = stepIdx;
    actor.actionState = 'ATK_' + ((stepIdx % 3) + 1);
    actor.comboStep = (stepIdx + 1) % w.combo.length;
    actor.comboWindowTimer = w.comboResetSec || 0.9;
    actor.stateDuration = move.duration / speedMult;
    actor.stateTimer = 0;
    actor.hitApplied = false;

    // Crossbow partial-ammo edge case (or infinite bolts during Overdrive)
    if (move.burstCount) {
      actor.burstRemaining = (actor.maxAmmo > 0 && !isInfAmmo) ? Math.min(move.burstCount, actor.ammo) : move.burstCount;
    } else {
      actor.burstRemaining = 0;
    }
    actor.burstTimer = 0;
    actor.dashDirX = resolved.x;
    actor.dashDirZ = resolved.z;
    actor.dashSpeed = w.role === 'melee' ? (move.lunge || 1.0) / Math.max(0.12, actor.stateDuration * 0.55) : 0;
    actor.currentMoveRef = move;

    if (actor.isPlayer && NS.engine.audio) {
      NS.engine.audio.playSwing({ weaponType: w.role, comboStep: stepIdx });
    }
    return true;
  }

  function actorStartCharge(actor, aimDir) {
    if (!actor || actor.downed || actor.spectating) return false;
    if (actor.actionState !== 'IDLE' && actor.actionState !== 'MOVE') return false;

    // Cannot begin charging while reloading unless Crossbow Overdrive infinite ammo is active
    var cw = getWeapon(actor.weaponId);
    var isInfAmmo = actor.overdriveTimer > 0 && cw.skill2 && cw.skill2.infiniteAmmo;
    if (actor.maxAmmo > 0 && !isInfAmmo) {
      if (actor.reloading) return false;
      if (actor.ammo <= 0) {
        startActorReload(actor);
        return false;
      }
    }

    actor.actionState = 'CHARGE';
    actor.chargeSec = 0;
    actor.chargeRatio = 0;
    actor.chargeNotifiedFull = false;
    actor.chargeTickAccum = 0;

    // Align initial charge aim strictly with drag/cursor or current facing (never stale aim!)
    if (aimDir && (Math.abs(aimDir.x) > 0.01 || Math.abs(aimDir.z) > 0.01)) {
      var len = Math.sqrt(aimDir.x * aimDir.x + aimDir.z * aimDir.z) || 1;
      actor.pendingAimX = aimDir.x / len;
      actor.pendingAimZ = aimDir.z / len;
      actor.facing = NS.utils.dirToYaw(actor.pendingAimX, actor.pendingAimZ);
    } else {
      var cur = NS.utils.yawToDir(actor.facing);
      actor.pendingAimX = cur.x;
      actor.pendingAimZ = cur.z;
    }
    if (actor.rig) actor.rig.group.rotation.y = actor.facing;
    return true;
  }

  function actorReleaseCharge(actor, aimDir) {
    if (!actor || actor.actionState !== 'CHARGE') return false;
    var w = getWeapon(actor.weaponId);
    var ch = w.charge;
    var ratio = NS.utils.clamp(actor.chargeRatio, 0, 1);
    var isFull = ratio >= 0.92;

    // Fixed 3-ammo charge cost for all ranged weapons (partial 1-2 ammo still fires & triggers reload)
    if (actor.maxAmmo > 0) {
      consumeActorAmmo(actor, ch.ammoCost || NS.config.CHARGE_AMMO_COST);
    }

    var fallbackDir = NS.utils.yawToDir(actor.facing);
    var resolved = getResolvedAimForActor(actor, aimDir || fallbackDir, false, 14);
    actor.facing = NS.utils.dirToYaw(resolved.x, resolved.z);
    actor.pendingAimX = resolved.x;
    actor.pendingAimZ = resolved.z;
    if (actor.rig) actor.rig.group.rotation.y = actor.facing;
    if (actor.isPlayer) _lastAttackAlign.actorYaw = actor.facing;

    // Lock Magic Bow target point at exact preview coordinate (no auto-lock override!)
    if (w.id === 'ranged_magicbow') {
      var mt = computeMagicBowTargetPos(actor);
      actor.chargeTargetX = mt.x;
      actor.chargeTargetZ = mt.z;
    }

    actor.actionState = 'CHARGE_RELEASE';
    actor.stateDuration = ch.duration || 0.36;
    actor.stateTimer = 0;
    actor.hitApplied = false;
    actor.multiHitsRemaining = ch.multiHits || 0;
    actor.multiHitTimer = 0;
    actor.chargeReleaseRatio = ratio;
    actor.chargeReleaseFull = isFull;
    actor.chargeSec = 0;
    actor.chargeRatio = 0;
    actor.chargeNotifiedFull = false;
    actor.dashDirX = resolved.x;
    actor.dashDirZ = resolved.z;
    actor.dashSpeed = ch.dashDist ? (ch.dashDist / Math.max(0.14, actor.stateDuration * 0.65)) : 0;

    if (actor.isPlayer && NS.engine.audio) {
      NS.engine.audio.playSwing({ weaponType: w.role, comboStep: 3 });
    }
    return true;
  }

  function actorDodge(actor, dirX, dirZ) {
    if (!actor || actor.downed || actor.spectating) return false;
    if (actor.cdDodge > 0) return false;

    if (actor.isPlayer) {
      NS.state.input.attackHeld = false;
      NS.state.input.attackHoldSec = 0;
      NS.state.input.isAiming = false;
    }

    actor.chargeSec = 0;
    actor.chargeRatio = 0;
    actor.chargeNotifiedFull = false;
    actor.superArmor = false;
    actor.actionState = 'DODGE';
    actor.stateDuration = NS.config.DODGE_DURATION;
    actor.stateTimer = 0;
    actor.invulnTimer = NS.config.DODGE_INVULN_SEC;
    actor.hitstopTimer = 0;

    var dodgeCdr = NS.utils.clamp((actor.computedMods && actor.computedMods.dodgeCdrPct) || 0, 0, 0.55);
    actor.cdDodge = NS.config.DODGE_COOLDOWN * (1 - dodgeCdr) * (actor.frenzyTimer > 0 ? 0.6 : 1.0);

    if (actor.upgradeCards && actor.upgradeCards.dodge_crit > 0) {
      actor.postDodgeCritBuff = true;
    }
    actor.postDodgeShadowTimer = 1.6;
    if (actor.computedMods && actor.computedMods.postDodgeHasteSec > 0) {
      actor.postDodgeHasteTimer = actor.computedMods.postDodgeHasteSec;
    }

    var len = Math.sqrt((dirX || 0) * (dirX || 0) + (dirZ || 0) * (dirZ || 0));
    if (len > 0.1) {
      actor.dashDirX = dirX / len;
      actor.dashDirZ = dirZ / len;
      actor.facing = NS.utils.dirToYaw(actor.dashDirX, actor.dashDirZ);
    } else {
      var cur = NS.utils.yawToDir(actor.facing);
      actor.dashDirX = cur.x;
      actor.dashDirZ = cur.z;
    }
    var dodgeDistBoost = 1 + ((actor.computedMods && actor.computedMods.dodgeDistPct) || 0);
    actor.dashSpeed = NS.config.DODGE_SPEED * dodgeDistBoost;

    spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0x38d9ff, targetRadius: 1.6, life: 0.22 });
    spawnVfxMesh('ghost', { x: actor.x, z: actor.z, facing: actor.facing, color: 0x38d9ff, opacity: 0.36, life: 0.20 });
    if (actor.isPlayer && NS.engine.audio) NS.engine.audio.playDodge();
    return true;
  }

  function actorCastSkill(actor, slot, aimDir) {
    if (!actor || actor.downed || actor.spectating) return false;
    var w = getWeapon(actor.weaponId);
    var sk = slot === 1 ? w.skill1 : w.skill2;
    if (!sk) return false;
    if (slot === 1 && actor.cdSkill1 > 0) return false;
    if (slot === 2 && actor.cdSkill2 > 0) return false;
    if (actor.actionState === 'DODGE') return false;

    // Non-crossbow ranged (Longbow & Magic Bow) CAN freely cast Q/E while reloading!
    // Crossbow forced/normal reload blocks skills until reload finishes.
    if (w.id === 'ranged_crossbow' && actor.reloading) return false;

    var cdr = NS.utils.clamp((actor.computedMods && actor.computedMods.cdrPct) || 0, 0, 0.55);

    // Dual Blade E (血刃風暴): ZERO-windup instant buff! Does NOT interrupt combo/movement and deals ZERO cast damage!
    if (w.id === 'melee_dualblade' && slot === 2 && sk.instantBuff) {
      actor.frenzyTimer = sk.buffSec || 5.5;
      actor.frenzyGhostAccum = 0;
      actor.cdSkill2 = sk.cooldown * (1 - cdr);
      spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: sk.color || 0xff1744, targetRadius: 2.2, life: 0.28 });
      if (actor.isPlayer && NS.engine.audio) NS.engine.audio.playSkill({ weaponId: w.id, slot: slot });
      if (actor.isPlayer && NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.35, z: actor.z }, sk.name + '!', 'skill');
      return true;
    }

    actor.chargeSec = 0;
    actor.chargeRatio = 0;
    actor.chargeNotifiedFull = false;
    actor.superArmor = false;
    if (actor.isPlayer) NS.state.input.isAiming = false;

    var resolved = getResolvedAimForActor(actor, aimDir, true, w.autoLockRange);
    actor.facing = NS.utils.dirToYaw(resolved.x, resolved.z);
    actor.pendingAimX = resolved.x;
    actor.pendingAimZ = resolved.z;
    if (actor.rig) actor.rig.group.rotation.y = actor.facing;
    if (actor.isPlayer) _lastAttackAlign.actorYaw = actor.facing;

    // Crossbow Q turret throw target: max 5.0m when dragged/cursor-aimed, or 1.2m tap toss!
    if (w.id === 'ranged_crossbow' && slot === 1) {
      var maxThrow = sk.maxThrowDist || NS.config.CROSSBOW_TURRET_MAX_THROW || 5.0;
      var tapDist = sk.tapThrowDist || NS.config.CROSSBOW_TURRET_TAP_THROW || 1.2;
      var throwDist = tapDist;
      if (aimDir && aimDir.worldPos) {
        var wdx = aimDir.worldPos.x - actor.x;
        var wdz = aimDir.worldPos.z - actor.z;
        var wd = Math.sqrt(wdx * wdx + wdz * wdz);
        if (wd > 0.2) {
          throwDist = NS.utils.clamp(wd, tapDist, maxThrow);
          resolved = { x: wdx / wd, z: wdz / wd };
          actor.facing = NS.utils.dirToYaw(resolved.x, resolved.z);
        }
      } else if (aimDir && aimDir.dragged && typeof aimDir.dist === 'number') {
        throwDist = NS.utils.clamp(aimDir.dist, tapDist, maxThrow);
      } else if (!actor.isPlayer && typeof actor.aiThrowDist === 'number') {
        throwDist = NS.utils.clamp(actor.aiThrowDist, tapDist, maxThrow);
      }
      actor.pendingThrowX = clampToArenaCoord(actor.x + resolved.x * throwDist);
      actor.pendingThrowZ = clampToArenaCoord(actor.z + resolved.z * throwDist);
      _lastAttackAlign.cbTurretThrowDist = throwDist;
    }

    // Greatsword E (泰坦天墜): starts with 0.5s dodge-cancelable SKILL2_CAST gather phase!
    if (w.id === 'melee_greatsword' && slot === 2 && sk.castSec > 0) {
      actor.actionState = 'SKILL2_CAST';
      actor.stateDuration = sk.castSec;
      actor.stateTimer = 0;
      actor.hitApplied = false;
      actor.activeSkillSlot = 2;
      actor.dashDirX = resolved.x;
      actor.dashDirZ = resolved.z;
      actor.dashSpeed = 0;
      actor.cdSkill2 = sk.cooldown * (1 - cdr);
      spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0xffab40, targetRadius: 2.2, life: 0.45 });
      spawnVfxMesh('flame_spiral', { x: actor.x, z: actor.z, life: 0.48 });
      if (actor.isPlayer && NS.engine.audio) NS.engine.audio.playChargeTick(0.8);
      if (actor.isPlayer && NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.4, z: actor.z }, '蓄勢詠唱...', 'skill');
      return true;
    }

    actor.actionState = slot === 1 ? 'SKILL1' : 'SKILL2';
    actor.stateDuration = sk.duration || 0.42;
    actor.stateTimer = 0;
    actor.hitApplied = false;
    actor.activeSkillSlot = slot;
    actor.dashDirX = resolved.x;
    actor.dashDirZ = resolved.z;
    actor.dashSpeed = 0;

    if (w.id === 'melee_greatsword' && slot === 1) {
      actor.dashSpeed = (sk.leapDist || 3.8) / Math.max(0.18, sk.hitAt || 0.22);
    } else if (w.id === 'ranged_longbow' && slot === 1) {
      actor.dashDirX = -resolved.x;
      actor.dashDirZ = -resolved.z;
      actor.dashSpeed = (sk.backstepDist || 3.6) / Math.max(0.2, actor.stateDuration * 0.78);
    }

    if (slot === 1) actor.cdSkill1 = sk.cooldown * (1 - cdr);
    else actor.cdSkill2 = sk.cooldown * (1 - cdr);

    if (actor.isPlayer && NS.engine.audio) NS.engine.audio.playSkill({ weaponId: w.id, slot: slot });
    if (actor.isPlayer && NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.35, z: actor.z }, sk.name, 'skill');
    return true;
  }

  function actorUsePotion(actor) {
    if (!actor || actor.downed || actor.spectating) return false;
    if (actor.potionCharges <= 0) return false;
    if (actor.hp >= actor.maxHp) {
      if (actor.isPlayer && NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.2, z: actor.z }, '生命值已滿', 'info');
      return false;
    }

    actor.potionCharges -= 1;
    var healRatio = NS.config.POTION_HEAL_RATIO * (1 + ((actor.computedMods && actor.computedMods.potionHealPct) || 0));
    var healAmt = Math.round(actor.maxHp * healRatio);
    actor.hp = Math.min(actor.maxHp, actor.hp + healAmt);
    if (actor.computedMods && actor.computedMods.potionShield > 0) {
      actor.shieldHp += actor.computedMods.potionShield;
      actor.shieldTimer = Math.max(actor.shieldTimer, 6.0);
    }
    spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0x4ade80, targetRadius: 2.2, life: 0.36 });
    if (actor.isPlayer && NS.engine.audio) NS.engine.audio.playPotion();
    if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.3, z: actor.z }, '+' + healAmt + ' HP', 'heal');
    return true;
  }

  function executeActorComboHit(actor) {
    var w = getWeapon(actor.weaponId);
    var move = actor.currentMoveRef || w.combo[0];

    if (w.role === 'melee') {
      var cIdx = actor.activeComboIdx || 0;
      if (move.isLineCleave) {
        // Greatsword 3rd hit: vertical golden-flame crescent cleave + 5.2m x 1.6m lava fissure + molten rock & spark burst!
        var gsDir = NS.utils.yawToDir(actor.facing);
        spawnVfxMesh('crescent_slash', {
          x: actor.x + gsDir.x * 0.45,
          y: 1.32,
          z: actor.z + gsDir.z * 0.45,
          facing: actor.facing,
          radius: 3.4,
          arc: 2.35,
          bandWidth: 1.25,
          tiltZ: Math.PI * 0.5,
          color: 0xff6d00,
          coreColor: 0xfff8e1,
          life: 0.28
        });
        spawnVfxMesh('line_fissure', {
          x: actor.x,
          z: actor.z,
          facing: actor.facing,
          length: move.lineLength || 5.2,
          width: move.lineWidth || 1.6,
          color: w.accentHex,
          life: 0.46
        });
        spawnSparkSpray(actor.x + gsDir.x * 2.2, 0.85, actor.z + gsDir.z * 2.2, 6, { color: 0xffb74d, speed: 4.2, upSpeed: 4.5, life: 0.34 });
        spawnRockBurst(actor.x, actor.z, 6, {
          lineMode: true,
          dirX: gsDir.x,
          dirZ: gsDir.z,
          length: move.lineLength || 5.2,
          color: 0x6b5c4d
        });
        applyLineHit(actor, actor.x, actor.z, actor.facing, move.lineLength || 5.2, move.lineWidth || 1.6, {
          dmg: move.dmg,
          poise: move.poise,
          heavy: true,
          color: w.accentHex
        });
      } else {
        var slashCol = actor.frenzyTimer > 0 ? 0xff1744 : w.accentHex;
        if (w.id === 'melee_shield') {
          // Sword & Shield 3-hit silver-gold 3D crescent slashes at weapon height
          var shTilt = cIdx === 0 ? -0.14 : (cIdx === 1 ? 0.16 : -0.78);
          var shDir = cIdx === 1 ? -1 : 1;
          spawnVfxMesh('crescent_slash', {
            x: actor.x,
            y: cIdx === 2 ? 1.18 : 1.06,
            z: actor.z,
            facing: actor.facing,
            radius: move.range * (cIdx === 2 ? 1.08 : 1.0),
            arc: cIdx === 2 ? 2.45 : 2.32,
            bandWidth: cIdx === 2 ? 1.05 : 0.86,
            sweepDir: shDir,
            tiltZ: shTilt,
            color: cIdx === 2 ? 0xffca28 : 0xfde68a,
            coreColor: 0xffffff,
            life: cIdx === 2 ? 0.27 : 0.22
          });
          if (cIdx === 2) {
            var s3Dir = NS.utils.yawToDir(actor.facing);
            spawnSparkSpray(actor.x + s3Dir.x * 1.45, 1.05, actor.z + s3Dir.z * 1.45, 5, { color: 0xffe082, speed: 3.8, upSpeed: 3.6, life: 0.28 });
          }
        } else if (w.id === 'melee_dualblade') {
          var dbCore = actor.frenzyTimer > 0 ? 0xffcdd2 : 0xe0f2fe;
          if (move.hand === 'cross') {
            spawnVfxMesh('crescent_slash', {
              x: actor.x,
              y: 1.08,
              z: actor.z,
              facing: actor.facing,
              radius: move.range * 1.04,
              arc: 2.35,
              bandWidth: 0.85,
              tiltZ: 0.58,
              doubleX: true,
              color: slashCol,
              coreColor: dbCore,
              life: 0.26
            });
          } else if (move.hand === 'spin') {
            spawnVfxMesh('crescent_slash', {
              x: actor.x,
              y: 1.02,
              z: actor.z,
              facing: actor.facing,
              radius: move.range * 1.02,
              arc: Math.PI * 1.92,
              bandWidth: 0.92,
              tiltZ: 0.08,
              spinSpeed: 14.5,
              color: slashCol,
              coreColor: dbCore,
              life: 0.27
            });
          } else if (move.hand === 'dual_finisher') {
            var dfDir = NS.utils.yawToDir(actor.facing);
            spawnVfxMesh('crescent_slash', {
              x: actor.x + dfDir.x * 0.25,
              y: 1.16,
              z: actor.z + dfDir.z * 0.25,
              facing: actor.facing,
              radius: move.range * 1.08,
              arc: 2.45,
              bandWidth: 1.05,
              tiltZ: 1.02,
              doubleX: true,
              color: slashCol,
              coreColor: 0xffffff,
              life: 0.29
            });
            spawnSparkSpray(actor.x + dfDir.x * 1.6, 1.0, actor.z + dfDir.z * 1.6, 5, { color: slashCol, speed: 4.2, upSpeed: 3.4, life: 0.26 });
          } else {
            spawnVfxMesh('crescent_slash', {
              x: actor.x,
              y: 1.04,
              z: actor.z,
              facing: actor.facing,
              radius: move.range * 1.02,
              arc: 2.20,
              bandWidth: 0.78,
              sweepDir: move.hand === 'left' ? -1 : 1,
              tiltZ: move.hand === 'left' ? 0.22 : -0.32,
              color: slashCol,
              coreColor: dbCore,
              life: 0.21
            });
          }
        } else if (w.id === 'melee_greatsword') {
          // Greatsword Hit 1 & Hit 2: layered warm amber-gold heavy horizontal crescents at blade height
          spawnVfxMesh('crescent_slash', {
            x: actor.x,
            y: 1.12,
            z: actor.z,
            facing: actor.facing,
            radius: move.range,
            arc: move.arc || 2.38,
            bandWidth: 1.24,
            sweepDir: cIdx === 1 ? -1 : 1,
            tiltZ: cIdx === 1 ? 0.16 : -0.16,
            color: 0xff8a2b,
            coreColor: 0xfff3c4,
            life: 0.27
          });
        } else {
          spawnVfxMesh('crescent_slash', {
            x: actor.x,
            z: actor.z,
            facing: actor.facing,
            radius: move.range,
            arc: move.arc,
            color: slashCol,
            life: 0.22
          });
        }
        var hitCount = applyMeleeArcHit(actor, actor.x, actor.z, actor.facing, move.range, move.arc, {
          dmg: move.dmg,
          poise: move.poise,
          heavy: !!move.heavy,
          comboIdx: cIdx,
          color: slashCol
        });
        // Sword & Shield T3-B 聖光援護流: 3rd hit shield finisher grants half Aegis shield to teammate!
        if (w.id === 'melee_shield' && cIdx === 2 && actor.computedMods && actor.computedMods.shAllyShield > 0) {
          var allySh = actor.isPlayer ? NS.state.partner : NS.state.player;
          if (allySh && !allySh.downed && !allySh.spectating) {
            allySh.shieldHp = Math.max(allySh.shieldHp || 0, Math.round(actor.computedMods.shAllyShield * 0.55));
            allySh.shieldTimer = Math.max(allySh.shieldTimer || 0, 6.0);
          }
        }
        // Phase 2.10 Dualblade E Blood-Frenzy: blood-red jagged lightning arcs crackle across slash hits!
        if (w.id === 'melee_dualblade' && actor.frenzyTimer > 0) {
          var fzDir = NS.utils.yawToDir(actor.facing);
          var arcEndX = actor.x + fzDir.x * Math.max(1.8, move.range * 0.85);
          var arcEndZ = actor.z + fzDir.z * Math.max(1.8, move.range * 0.85);
          spawnVfxMesh('jagged_lightning', {
            x1: actor.x, y1: 1.15, z1: actor.z,
            x2: arcEndX, y2: 1.05, z2: arcEndZ,
            color: 0xff1744, coreColor: 0xffcdd2,
            weaponTag: 'dualblade', thickness: 0.95, life: 0.22
          });
          if (hitCount > 0) {
            spawnSparkSpray(arcEndX, 1.05, arcEndZ, 3, { color: 0xff1744, speed: 3.4, upSpeed: 3.2, life: 0.24 });
          }
        }
      }
    } else if (w.id === 'ranged_crossbow') {
      var isInf = actor.overdriveTimer > 0 && w.skill2 && w.skill2.infiniteAmmo;
      if (!isInf && actor.ammo <= 0) return;
      consumeActorAmmo(actor, 1);
      var spread = ((NS.utils.prng() - 0.5) * (move.spread || 0.09));
      var ang = actor.facing + spread;
      var d = NS.utils.yawToDir(ang);
      var sideSign = actor.overdriveTimer > 0 ? ((actor.overdriveAltHand++ % 2 === 0) ? 1 : -1) : 0;
      var sx = actor.x + d.x * 0.82 + (-d.z) * (sideSign * 0.30);
      var sz = actor.z + d.z * 0.82 + d.x * (sideSign * 0.30);
      var flashCol = actor.overdriveTimer > 0 ? 0xff6d00 : 0xffca28;
      // Phase 2.11: Fleeting star-cross muzzle flash + sculpted metallic bolt w/ short wake (ZERO laser tracer lines!)
      spawnVfxMesh('muzzle_flash', { x: sx, y: 1.18, z: sz, facing: ang, color: flashCol, scale: actor.overdriveTimer > 0 ? 1.05 : 0.82, life: 0.085 });
      if (actor.overdriveTimer > 0) {
        spawnVfxMesh('heat_smoke', { x: sx, y: 1.32, z: sz, color: 0xfdba74, vy: 2.3, life: 0.36 });
      }
      var cbMods = actor.computedMods || createEmptyMods();
      actor.cbShotCounter = (actor.cbShotCounter || 0) + 1;
      var isExpBolt = cbMods.cbExplosiveEvery > 0 && (actor.cbShotCounter % cbMods.cbExplosiveEvery === 0);
      if (cbMods.cbDodgeRestoreSec > 0 && actor.cdDodge > 0) {
        actor.cdDodge = Math.max(0, actor.cdDodge - cbMods.cbDodgeRestoreSec);
      }
      spawnProjectile({
        owner: actor,
        isCrossbowBolt: true,
        isExplosiveBolt: isExpBolt,
        explosiveDmg: isExpBolt ? (28 + (cbMods.cbBarrageLv || 1) * 12) : 0,
        x: sx,
        z: sz,
        vx: d.x * move.projSpeed,
        vz: d.z * move.projSpeed,
        range: move.range,
        dmg: move.dmg,
        dmgMult: (actor.overdriveTimer > 0 && w.skill2 && w.skill2.overdriveDmgMult) ? w.skill2.overdriveDmgMult : 1.0,
        poise: move.poise,
        pierce: move.pierce,
        ricochet: actor.overdriveTimer > 0 ? 1 : 0,
        color: isExpBolt ? 0xff5722 : (actor.overdriveTimer > 0 ? 0xff9100 : 0xffb74d)
      });
    } else {
      if (actor.maxAmmo > 0) consumeActorAmmo(actor, move.ammoCost || 1);
      var fDir = NS.utils.yawToDir(actor.facing);
      var carryChain = false;
      if (w.id === 'ranged_magicbow' && actor.lightningBuffTimer > 0) {
        carryChain = true;
        actor.lightningBuffTimer = 0;
      }
      spawnProjectile({
        owner: actor,
        isEnergyArrow: !!move.isEnergyArrow,
        isLongbowArrow: w.id === 'ranged_longbow',
        carryChainLightning: carryChain,
        x: actor.x + fDir.x * 0.75,
        z: actor.z + fDir.z * 0.75,
        vx: fDir.x * move.projSpeed,
        vz: fDir.z * move.projSpeed,
        range: move.range,
        dmg: move.dmg,
        poise: move.poise,
        pierce: move.pierce,
        color: carryChain ? 0xe879f9 : (move.color || w.accentHex)
      });
    }
  }

  function executeActorChargeHit(actor) {
    var w = getWeapon(actor.weaponId);
    var ch = w.charge;
    var mods = actor.computedMods || createEmptyMods();
    var r = actor.chargeReleaseRatio || 0;
    var isFull = !!actor.chargeReleaseFull;
    var fDir = NS.utils.yawToDir(actor.facing);

    if (w.role === 'melee') {
      var dmg = NS.utils.lerp(ch.minDmg, ch.maxDmg, r);
      var poise = NS.utils.lerp(ch.minPoise, ch.maxPoise, r);
      if (w.id === 'melee_shield' && ch.lineCharge) {
        // Shield Charge Option A: Volumetric golden horizontal shockwave cone + sparks!
        var sx = actor.x + fDir.x * 1.15;
        var sz = actor.z + fDir.z * 1.15;
        var sRad = ch.shockRadius || 2.35;
        _lastAttackAlign.shieldShockFired += 1;
        _lastAttackAlign.vfxYaw = actor.facing;
        _lastAttackAlign.hitDirX = fDir.x;
        _lastAttackAlign.hitDirZ = fDir.z;
        spawnVfxMesh('shield_charge_cone', { x: actor.x, z: actor.z, facing: actor.facing, color: 0xffd54f, life: 0.34 });
        spawnVfxMesh('ring', { x: sx, z: sz, color: 0xffe082, targetRadius: sRad, life: 0.30 });
        spawnSparkSpray(sx, 0.85, sz, 6, { color: 0xfff59d, speed: 4.2, upSpeed: 3.4, life: 0.30 });
        applyCircleAoE(actor, sx, sz, sRad, {
          dmg: dmg,
          poise: poise,
          tauntSec: ch.tauntSec || 4.5,
          hitstunSec: ch.hitstunSec || 0.75,
          heavy: true,
          isCharge: true,
          color: 0xffe082
        });
      } else if (w.id === 'melee_greatsword') {
        // Strictly single 145° ground fissure cone — ZERO overlapping circle VFX or judgment!
        _lastAttackAlign.gsChargeRingCount = 0;
        spawnVfxMesh('slash', {
          x: actor.x,
          z: actor.z,
          y: 0.08,
          facing: actor.facing,
          radius: ch.range,
          arc: ch.arc,
          color: 0xff5722,
          life: 0.34
        });
        applyMeleeArcHit(actor, actor.x, actor.z, actor.facing, ch.range, ch.arc, {
          dmg: dmg,
          poise: poise,
          heavy: true,
          isCharge: true,
          color: w.accentHex
        });
      } else {
        spawnVfxMesh('slash', {
          x: actor.x,
          z: actor.z,
          facing: actor.facing,
          radius: ch.range,
          arc: ch.arc,
          color: w.accentHex,
          life: 0.28
        });
        applyMeleeArcHit(actor, actor.x, actor.z, actor.facing, ch.range, ch.arc, {
          dmg: dmg,
          poise: poise,
          heavy: true,
          isCharge: true,
          color: w.accentHex
        });
      }
    } else if (w.id === 'ranged_longbow') {
      var lbDmg = NS.utils.lerp(ch.minDmg, ch.maxDmg, r);
      var lbPoise = NS.utils.lerp(ch.minPoise, ch.maxPoise, r);
      spawnProjectile({
        owner: actor,
        isPiercingWindArrow: true,
        x: actor.x + fDir.x * 0.8,
        z: actor.z + fDir.z * 0.8,
        vx: fDir.x * ch.projSpeed,
        vz: fDir.z * ch.projSpeed,
        range: NS.utils.lerp(ch.minRange, ch.maxRange, r),
        dmg: lbDmg,
        poise: lbPoise,
        pierce: (ch.pierce || 4) + (mods.pierceBonus || 0),
        heavy: isFull,
        isCharge: true,
        isFullCharge: isFull,
        length: 1.45,
        radius: 0.09,
        color: 0xb9f6ca
      });
    } else if (w.id === 'ranged_crossbow') {
      var cbDmg = NS.utils.lerp(ch.minDmg, ch.maxDmg, r);
      var cbPoise = NS.utils.lerp(ch.minPoise, ch.maxPoise, r);
      var cbMult = (actor.overdriveTimer > 0 && w.skill2 && w.skill2.overdriveDmgMult) ? w.skill2.overdriveDmgMult : 1.0;
      var count = ch.boltCount || 5;
      spawnVfxMesh('muzzle_flash', { x: actor.x + fDir.x * 0.85, y: 1.18, z: actor.z + fDir.z * 0.85, facing: actor.facing, color: actor.overdriveTimer > 0 ? 0xff6d00 : 0xffca28, scale: 1.18, life: 0.095 });
      for (var i = 0; i < count; i++) {
        var frac = count > 1 ? (i / (count - 1) - 0.5) : 0;
        var a = actor.facing + frac * (ch.fanAngle || 0.56);
        var ad = NS.utils.yawToDir(a);
        spawnProjectile({
          owner: actor,
          isCrossbowBolt: true,
          x: actor.x + ad.x * 0.75,
          z: actor.z + ad.z * 0.75,
          vx: ad.x * ch.projSpeed,
          vz: ad.z * ch.projSpeed,
          range: ch.range,
          dmg: cbDmg,
          dmgMult: cbMult,
          poise: cbPoise,
          pierce: 1,
          ricochet: actor.overdriveTimer > 0 ? 1 : 0,
          heavy: isFull && i === Math.floor(count / 2),
          isCharge: true,
          color: actor.overdriveTimer > 0 ? 0xff9100 : 0xffb74d
        });
      }
    } else if (w.id === 'ranged_magicbow') {
      // Phase 2.7b: Charged Bouncing Energy Arrow (+ Single-Target Concentrated Nova fallback + E Chain Lightning synergy!)
      var mbDmg = NS.utils.lerp(ch.minDmg || 36, ch.maxDmg || 68, r);
      var mbPoise = NS.utils.lerp(ch.minPoise || 18, ch.maxPoise || 38, r);
      var carryChain = false;
      if (actor.lightningBuffTimer > 0) {
        carryChain = true;
        actor.lightningBuffTimer = 0;
      }
      spawnProjectile({
        owner: actor,
        isBouncingArrow: true,
        carryChainLightning: carryChain,
        x: actor.x + fDir.x * 0.8,
        z: actor.z + fDir.z * 0.8,
        vx: fDir.x * (ch.projSpeed || 26),
        vz: fDir.z * (ch.projSpeed || 26),
        range: ch.range || 11.0,
        dmg: mbDmg,
        poise: mbPoise,
        pierce: 1,
        bouncesLeft: (ch.maxBounces || 4) + (mods.bonusBounces || 0),
        bounceRadius: ch.bounceRadius || 6.5,
        bounceDecay: ch.bounceDecay || 0.90,
        soloBonusPerUnusedBounce: (ch.soloBonusPerUnusedBounce || 0.30) + (mods.soloBounceBonusPct || 0),
        heavy: true,
        isCharge: true,
        color: carryChain ? 0xf0abfc : (ch.color || 0x38d9ff)
      });
    }
  }

  function executeActorSkillHit(actor, slot) {
    var w = getWeapon(actor.weaponId);
    var sk = slot === 1 ? w.skill1 : w.skill2;
    if (!sk) return;
    var fDir = NS.utils.yawToDir(actor.facing);

    if (w.id === 'melee_shield') {
      var shMods = actor.computedMods || createEmptyMods();
      var shRadMult = 1 + (shMods.shWaveRadiusPct || 0);
      var allyForShield = actor.isPlayer ? NS.state.partner : NS.state.player;
      if (slot === 1) {
        // Phase 2.10/3C Shield Q: widened holy fissure + optional ally Aegis shield (T3-B 聖光援護流)!
        var qRad = (sk.radius || 3.4) * shRadMult;
        var slamX = actor.x + fDir.x * (sk.slamOffset || 1.65);
        var slamZ = actor.z + fDir.z * (sk.slamOffset || 1.65);
        spawnVfxMesh('holy_cross_fissure', { x: slamX, z: slamZ, facing: actor.facing, radius: qRad, color: sk.color, life: 0.56 });
        spawnVfxMesh('holy_pillar', { x: slamX, z: slamZ, color: 0xffd54f, life: 0.44 });
        spawnVfxMesh('ring', { x: slamX, z: slamZ, color: sk.color, targetRadius: qRad, life: 0.40 });
        spawnRockBurst(slamX, slamZ, 6, { speed: 4.0, upSpeed: 5.2, color: 0x8d8274 });
        if (actor.isPlayer && NS.engine.camera) NS.engine.camera.addShake(0.24, 0.16);
        applyCircleAoE(actor, slamX, slamZ, qRad, {
          dmg: sk.dmg, poise: sk.poise, tauntSec: sk.tauntSec, hitstunSec: 0.55, heavy: true, color: sk.color
        });
        if (shMods.shAllyShield > 0 && allyForShield && !allyForShield.downed && !allyForShield.spectating) {
          allyForShield.shieldHp = Math.max(allyForShield.shieldHp || 0, shMods.shAllyShield);
          allyForShield.shieldTimer = Math.max(allyForShield.shieldTimer || 0, 7.0);
          spawnVfxMesh('ring', { x: allyForShield.x, z: allyForShield.z, color: 0xffe082, targetRadius: 2.2, life: 0.34 });
        }
      } else {
        // Bastion Domain: plant shield & unfold Hexagonal Holy Shield Wall + ally Aegis share!
        var eRad = (sk.radius || 4.8) * shRadMult;
        _lastAttackAlign.vfx3dCounts.shield += 1;
        actor.shieldHp = sk.shieldAmount + (shMods.shieldBonus || 0);
        actor.shieldTimer = sk.shieldSec;
        if (shMods.shAllyShield > 0 && allyForShield && !allyForShield.downed && !allyForShield.spectating) {
          allyForShield.shieldHp = Math.max(allyForShield.shieldHp || 0, shMods.shAllyShield);
          allyForShield.shieldTimer = Math.max(allyForShield.shieldTimer || 0, sk.shieldSec || 6.5);
          spawnVfxMesh('ring', { x: allyForShield.x, z: allyForShield.z, color: 0xffd54f, targetRadius: 2.5, life: 0.38 });
        }
        spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: sk.color, targetRadius: eRad, life: 0.44 });
        spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0x38d9ff, targetRadius: eRad * 0.72, life: 0.34 });
        applyCircleAoE(actor, actor.x, actor.z, eRad, { dmg: sk.dmg, poise: sk.poise, heavy: true, color: sk.color });
      }
    } else if (w.id === 'melee_greatsword') {
      var gsMods = actor.computedMods || createEmptyMods();
      var gsBurnScale = 1 + (gsMods.gsBurnRadiusPct || 0);
      if (slot === 1) {
        spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: sk.color, targetRadius: sk.radius * gsBurnScale, life: 0.38 });
        spawnVfxMesh('line_fissure', { x: actor.x, z: actor.z, facing: actor.facing, length: 3.8, width: 1.65, color: 0xff6d00, life: 0.44 });
        spawnRockBurst(actor.x, actor.z, 6, { lineMode: true, dirX: fDir.x, dirZ: fDir.z, length: 3.8, color: 0x6b5c4d });
        if (actor.isPlayer && NS.engine.camera) NS.engine.camera.addShake(0.26, 0.18);
        applyCircleAoE(actor, actor.x, actor.z, sk.radius * gsBurnScale, {
          dmg: sk.dmg, poise: sk.poise, armorShredSec: sk.armorShredSec, burnSec: gsMods.gsInfernoLv > 0 ? (2.5 + gsMods.gsInfernoLv) : 0, heavy: true, color: sk.color
        });
      } else {
        // Phase 2.11/3C Greatsword E Titan Skyfall + T3-B 熔焰焚地流 wider/longer burn zone!
        var gsERad = sk.radius * gsBurnScale;
        var gsBurnSec = sk.burnSec + (gsMods.bonusBurnSec || 0);
        spawnVfxMesh('titan_flame_pillar', { x: actor.x, z: actor.z, life: 0.68 });
        spawnSparkSpray(actor.x, 0.45, actor.z, 14, { type: 'lava_spark', color: 0xffc857, speed: 5.4, upSpeed: 6.8, life: 0.58 });
        spawnRockBurst(actor.x, actor.z, 6, { speed: 4.5, upSpeed: 5.6, color: 0x5c4b42 });
        if (actor.isPlayer && NS.engine.camera) NS.engine.camera.addShake(0.38, 0.28);
        applyCircleAoE(actor, actor.x, actor.z, gsERad, { dmg: sk.dmg, poise: sk.poise, burnSec: gsBurnSec, heavy: true, color: sk.color });
        spawnZoneSummon({ owner: actor, x: actor.x, z: actor.z, radius: gsERad * 0.80, duration: gsBurnSec, tickInterval: 0.75, tickDmg: 22, tickPoise: 8, burnSec: 2.5, color: 0xff5722 });
      }
    } else if (w.id === 'melee_dualblade') {
      if (slot === 1) {
        // Shadow Cross Strike: blink behind target leaving 3 dark smoke shadow afterimages + 3D volumetric crimson X-blades + sparks!
        var ox = actor.x;
        var oz = actor.z;
        var target = findAutoLockTarget(actor.x, actor.z, 7.0);
        if (target) {
          var dx = target.x - actor.x;
          var dz = target.z - actor.z;
          var d = Math.sqrt(dx * dx + dz * dz) || 1;
          var blinkPos = findClearPosition(target.x + (dx / d) * 1.3, target.z + (dz / d) * 1.3, actor.radius);
          actor.x = blinkPos.x;
          actor.z = blinkPos.z;
          clampActorToArena(actor, true);
          actor.facing = NS.utils.dirToYaw(target.x - actor.x, target.z - actor.z);
        }
        for (var g = 0; g < 3; g++) {
          var gf = g / 3;
          spawnVfxMesh('ghost', {
            x: NS.utils.lerp(ox, actor.x, gf),
            z: NS.utils.lerp(oz, actor.z, gf),
            facing: actor.facing,
            color: 0x312e81,
            opacity: 0.68 - g * 0.14,
            life: 0.38
          });
        }
        _lastAttackAlign.dbBlinkGhosts = 3;
        var xDir = NS.utils.yawToDir(actor.facing);
        var cxPos = actor.x + xDir.x * 1.25;
        var czPos = actor.z + xDir.z * 1.25;
        spawnVfxMesh('cross_slash', {
          x: cxPos,
          z: czPos,
          facing: actor.facing,
          radius: sk.range,
          color: 0xff1744,
          life: 0.34
        });
        spawnSparkSpray(cxPos, 1.15, czPos, 6, { color: 0xff6b81, speed: 4.8, upSpeed: 3.6, life: 0.30 });
        applyMeleeArcHit(actor, actor.x, actor.z, actor.facing, sk.range, 2.6, {
          dmg: sk.dmg, poise: sk.poise, guaranteedCrit: true, heavy: true, color: sk.color
        });
      }
    } else if (w.id === 'ranged_longbow') {
      if (slot === 1) {
        // Phase 2.10 Longbow Q Backflip: 6 trailing cyan-white wind feathers + piercing wind arrow!
        for (var wf = 0; wf < 6; wf++) {
          var wfa = actor.facing + Math.PI + (wf - 2.5) * 0.32;
          spawnVfxMesh('wind_feather', {
            x: actor.x + (NS.utils.prng() - 0.5) * 0.7,
            y: 0.75 + NS.utils.prng() * 0.85,
            z: actor.z + (NS.utils.prng() - 0.5) * 0.7,
            vx: Math.sin(wfa) * (2.6 + NS.utils.prng() * 1.8),
            vy: 1.2 + NS.utils.prng() * 1.5,
            vz: Math.cos(wfa) * (2.6 + NS.utils.prng() * 1.8),
            facing: wfa,
            color: wf % 2 === 0 ? 0xe0f2fe : 0x67e8f9,
            life: 0.44
          });
        }
        spawnProjectile({
          owner: actor,
          isPiercingWindArrow: true,
          x: actor.x + fDir.x * 0.8,
          z: actor.z + fDir.z * 0.8,
          vx: fDir.x * sk.projSpeed,
          vz: fDir.z * sk.projSpeed,
          range: sk.range,
          dmg: sk.dmg,
          poise: sk.poise,
          pierce: sk.pierce,
          heavy: true,
          length: 1.5,
          radius: 0.09,
          color: sk.color
        });
      } else {
        // Skyward shot rising into the heavens, followed by dense Starfall Arrow Rain (+ Longbow T3-B 星落箭雨流)!
        var lbMods = actor.computedMods || createEmptyMods();
        var sfLv = lbMods.lbStarfallLv || 0;
        var sfDurBonus = sfLv > 0 ? ([1.0, 1.8, 2.6][sfLv - 1] || 1.0) : 0;
        var sfRateMult = sfLv > 0 ? (1 + ([0.18, 0.30, 0.42][sfLv - 1] || 0.18)) : 1.0;
        spawnVfxMesh('sky_arrow', { x: actor.x, y: 1.8, z: actor.z, color: 0xb9f6ca, life: 0.36 });
        var rainTarget = findAutoLockTarget(actor.x, actor.z, sk.castRange);
        var rx = rainTarget ? rainTarget.x : clampToArenaCoord(actor.x + fDir.x * 6.0);
        var rz = rainTarget ? rainTarget.z : clampToArenaCoord(actor.z + fDir.z * 6.0);
        spawnZoneSummon({
          owner: actor, kind: 'starfall', x: rx, z: rz, radius: sk.radius,
          delaySec: sk.delaySec || 0.28, duration: sk.zoneSec + sfDurBonus,
          tickInterval: (sk.tickInterval || 0.42) / sfRateMult,
          tickDmg: sk.tickDmg, tickPoise: sk.tickPoise,
          slowSec: sfLv > 0 ? 2.5 : 0, color: sk.color
        });
      }
    } else if (w.id === 'ranged_crossbow') {
      if (slot === 1) {
        // Parabolic toss of folded turret to target (max 5.0m / tap 1.2m)
        var tx = actor.pendingThrowX !== undefined ? actor.pendingThrowX : clampToArenaCoord(actor.x + fDir.x * 1.2);
        var tz = actor.pendingThrowZ !== undefined ? actor.pendingThrowZ : clampToArenaCoord(actor.z + fDir.z * 1.2);
        spawnTurretFlight(actor, actor.x, actor.z, tx, tz, sk);
      } else {
        // Dual-Wield Overdrive (+ Crossbow T2 速射機括 duration bonus); ends with 1.4s forced reload!
        var cbModsE = actor.computedMods || createEmptyMods();
        actor.overdriveTimer = sk.buffSec + (cbModsE.overdriveSecBonus || 0);
        actor.overdriveWasActive = true;
        actor.overdriveAltHand = 0;
        actor.reloading = false;
        actor.reloadTimer = 0;
        spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: sk.color, targetRadius: 2.6, life: 0.34 });
      }
    } else if (w.id === 'ranged_magicbow') {
      var mods = actor.computedMods || createEmptyMods();
      if (slot === 1) {
        // Q: Energy Vortex projectile -> blooms into 3.0s rotating suction vortex!
        var vRad = (sk.vortexRadius || 4.2) * (1 + (mods.vortexRadiusPct || 0));
        var vDur = (sk.vortexSec || 3.0) + (mods.vortexDurationBonus || 0);
        var vPull = (sk.pullSpeed || 4.8) * (1 + (mods.vortexPullPct || 0));
        spawnProjectile({
          owner: actor,
          isVortexOrb: true,
          x: actor.x + fDir.x * 0.85,
          z: actor.z + fDir.z * 0.85,
          vx: fDir.x * (sk.projSpeed || 19),
          vz: fDir.z * (sk.projSpeed || 19),
          range: sk.castRange || 10.0,
          dmg: 0,
          poise: 0,
          pierce: 1,
          vortexOpts: {
            radius: vRad,
            duration: vDur,
            pullSpeed: vPull,
            tickInterval: sk.tickInterval || 0.42,
            tickDmg: sk.tickDmg || 19.5,
            tickPoise: sk.tickPoise || 8,
            color: sk.color || 0x38d9ff
          },
          color: sk.color || 0x38d9ff
        });
      } else {
        // E: Vulnerable Chain Lightning buff — empowers next Energy Bolt (normal OR charged bouncing orb!)
        actor.lightningBuffTimer = sk.buffSec || 8.0;
        spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: sk.color || 0xe879f9, targetRadius: 2.4, life: 0.32 });
        if (actor.isPlayer && NS.engine.ui) {
          NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.5, z: actor.z }, '易傷連鎖雷充能!', 'skill');
        }
      }
    }
  }

  function switchWeapon(weaponId) {
    if (NS.state.run.active) return false;
    var w = NS.data.weapons[weaponId];
    var p = NS.state.player;
    if (!w || !p) return false;
    promoteActorWeapon(p, weaponId);
    if (!NS.engine.net || !NS.engine.net.isPeerHumanControlled()) {
      syncPartnerRoleWithPlayer();
    } else if (NS.state.coop) {
      NS.state.coop.swapPendingIn = null;
      NS.state.coop.swapPendingOut = false;
    }
    if (NS.engine.net && NS.engine.net.syncLocalProfile) NS.engine.net.syncLocalProfile();
    if (NS.engine.net && NS.engine.net.notifyUiChanged) NS.engine.net.notifyUiChanged();
    if (NS.engine.audio) NS.engine.audio.playUiClick();
    return true;
  }

  function updateAppearance(patch) {
    var cosmetics = NS.state.meta.cosmetics;
    var p = NS.state.player;
    if (!patch || !p || !p.rig) return;
    if (patch.gender === 'male' || patch.gender === 'female') {
      cosmetics.gender = patch.gender;
      p.rig.setGender(cosmetics.gender);
    }
    if (patch.hairColor) cosmetics.hairColor = patch.hairColor;
    if (patch.outfitColor) cosmetics.outfitColor = patch.outfitColor;
    if (patch.skinId) {
      NS.state.meta.equippedSkin = patch.skinId;
      cosmetics.equippedSkin = patch.skinId;
      cosmetics.equippedByBranch[p.weaponId] = patch.skinId;
    }
    var activeSkin = resolvePlayerSkinForWeapon(p.weaponId);
    NS.state.meta.equippedSkin = activeSkin;
    cosmetics.equippedSkin = activeSkin;
    p.rig.applyWeaponAndSkin(
      p.weaponId,
      activeSkin,
      { hairColor: cosmetics.hairColor, outfitColor: cosmetics.outfitColor, weaponAuraEnabled: isWeaponAuraActive() }
    );
    if (NS.engine.net && NS.engine.net.syncLocalProfile) NS.engine.net.syncLocalProfile();
    if (NS.engine.save && NS.engine.save.saveLocal) {
      NS.engine.save.saveLocal(NS.state.meta);
    }
  }

  function syncMetaToActors() {
    var p = NS.state.player;
    if (!p) return;
    p.name = (NS.state.meta && NS.state.meta.displayName) || (NS.config && NS.config.DEFAULT_DISPLAY_NAME) || '無名旅人';
    var prevMax = p.maxHp;
    recomputeActorMods(p);
    if (!NS.state.run.active) {
      p.hp = p.maxHp;
    } else if (p.maxHp > prevMax && !p.downed && !p.spectating) {
      p.hp = Math.min(p.maxHp, p.hp + (p.maxHp - prevMax));
    }
    if (p.rig) {
      var cos = NS.state.meta.cosmetics;
      var activeSkin = resolvePlayerSkinForWeapon(p.weaponId);
      NS.state.meta.equippedSkin = activeSkin;
      if (cos) cos.equippedSkin = activeSkin;
      p.rig.setGender(cos.gender);
      p.rig.applyWeaponAndSkin(p.weaponId, activeSkin, {
        hairColor: cos.hairColor,
        outfitColor: cos.outfitColor,
        weaponAuraEnabled: isWeaponAuraActive()
      });
    }
    if (NS.engine.net && NS.engine.net.syncLocalProfile) NS.engine.net.syncLocalProfile();
  }

  function onAttackDown() {
    var inp = NS.state.input;
    var p = NS.state.player;
    inp.attackHeld = true;
    inp.attackHoldSec = 0;
    // Reset residual aim to current facing on press until player drags or aims cursor
    if (p && !inp.aimDragged && inp.activeDevice !== 'keyboard') {
      var cur = NS.utils.yawToDir(p.facing);
      inp.aimX = cur.x;
      inp.aimZ = cur.z;
    }
  }

  function onAttackRelease(aimDir) {
    var p = NS.state.player;
    var inp = NS.state.input;
    if (!p) return;
    var wasCharging = p.actionState === 'CHARGE';
    var holdSec = inp.attackHoldSec;
    inp.attackHeld = false;
    inp.attackHoldSec = 0;
    inp.isAiming = false;

    if (wasCharging) {
      var snapChargeRatio = p.chargeRatio || 0;
      if (actorReleaseCharge(p, aimDir) && NS.engine.net && NS.engine.net.isCoopActive()) {
        NS.engine.net.sendPlayerAction('charge_release', aimDir || NS.utils.yawToDir(p.facing), { chargeRatio: snapChargeRatio });
      }
    } else if (holdSec < NS.config.CHARGE_HOLD_SEC) {
      if (actorComboAttack(p, aimDir) && NS.engine.net && NS.engine.net.isCoopActive()) {
        NS.engine.net.sendPlayerAction('combo', aimDir || NS.utils.yawToDir(p.facing), { comboStep: p.activeComboIdx || 0 });
      }
    }
    inp.aimDragged = false;
  }

  function onDodge() {
    var inp = NS.state.input;
    var ok = actorDodge(NS.state.player, inp.moveX, inp.moveZ);
    if (ok && NS.engine.net && NS.engine.net.isCoopActive()) {
      NS.engine.net.sendPlayerAction('dodge', { x: inp.moveX, z: inp.moveZ });
    }
    return ok;
  }

  function onSkill(slot, aimDir) {
    var ok = actorCastSkill(NS.state.player, slot, aimDir);
    if (ok && NS.engine.net && NS.engine.net.isCoopActive()) {
      NS.engine.net.sendPlayerAction(slot === 1 ? 'skill1' : 'skill2', aimDir || NS.utils.yawToDir(NS.state.player.facing));
    }
    return ok;
  }

  function onPotion() {
    var ok = actorUsePotion(NS.state.player);
    if (ok && NS.engine.net && NS.engine.net.isCoopActive()) {
      NS.engine.net.sendPlayerAction('potion', null);
    }
    return ok;
  }

  function applySelfTestDamage(ratioOrAmount) {
    if (!NS.config.IS_LOCAL_DEV) return;
    var p = NS.state.player;
    if (!p) return;
    var dmg = ratioOrAmount && ratioOrAmount <= 1
      ? Math.round(p.maxHp * ratioOrAmount)
      : Math.round(ratioOrAmount || p.maxHp * 0.3);
    applyDamageToActor(p, dmg);
  }

  // ==================== ENEMY AI, SEPARATION & TELEGRAPHS ====================

  function spawnTelegraph(opts) {
    if (!_scene) return null;
    var tgId = opts.id || ('tg_' + (++_telegraphSeq));
    var mesh = NS.engine.rig.createTelegraphMesh(opts.type, opts, _roomTracker);
    mesh.position.set(opts.x, 0, opts.z);
    if (opts.facing !== undefined) mesh.rotation.y = opts.facing;
    _scene.add(mesh);
    var tg = {
      id: tgId,
      type: opts.type,
      x: opts.x,
      z: opts.z,
      facing: opts.facing || 0,
      radius: opts.radius || 3.0,
      range: opts.range || 5.0,
      arc: opts.arc || 2.0,
      length: opts.length || 11.0,
      width: opts.width || 2.6,
      remaining: opts.remaining !== undefined ? opts.remaining : (opts.duration || 0.85),
      total: opts.duration || 0.85,
      onResolve: opts.onResolve || null,
      mesh: mesh
    };
    NS.state.telegraphs.push(tg);
    if (NS.engine.audio) NS.engine.audio.playWarning();
    // Phase 3B.3: Broadcast enemy/Boss telegraph immediately from HOST to GUEST so red warnings appear with zero lag!
    if (!opts.fromNetwork && NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.broadcastEnemyTelegraph) {
      var qFn = NS.engine.net.q;
      var tgPayload = {
        id: tgId,
        tgType: tg.type,
        x: qFn(tg.x),
        z: qFn(tg.z),
        f: qFn(tg.facing),
        r: qFn(tg.radius),
        rng: qFn(tg.range),
        arc: qFn(tg.arc),
        len: qFn(tg.length),
        wid: qFn(tg.width),
        dur: qFn(tg.total),
        rem: qFn(tg.remaining)
      };
      if (opts.mortarShell) {
        tgPayload.ms = [
          qFn(opts.mortarShell.sx),
          qFn(opts.mortarShell.sy),
          qFn(opts.mortarShell.sz),
          qFn(opts.mortarShell.peakY),
          qFn(opts.mortarShell.dur)
        ];
      }
      NS.engine.net.broadcastEnemyTelegraph(tgPayload);
    }
    return tg;
  }

  function applyNetworkTelegraph(msg) {
    if (!msg || !NS.engine.net) return null;
    var dq = NS.engine.net.dq;
    var id = msg.id || ('ntg_' + (++_telegraphSeq));
    var rem = msg.rem !== undefined ? dq(msg.rem) : (msg.dur !== undefined ? dq(msg.dur) : 0.85);
    if (rem <= 0.03) return null;
    for (var i = 0; i < NS.state.telegraphs.length; i++) {
      if (NS.state.telegraphs[i].id === id) {
        NS.state.telegraphs[i].remaining = Math.min(NS.state.telegraphs[i].remaining, rem);
        return NS.state.telegraphs[i];
      }
    }
    _lastAttackAlign.syncedTelegraphCount = (_lastAttackAlign.syncedTelegraphCount || 0) + 1;
    if (msg.ms && msg.ms.length >= 5) {
      var msDur = Math.max(0.25, dq(msg.ms[4]) || dq(msg.dur) || rem);
      spawnMortarShell({
        startX: dq(msg.ms[0]),
        startY: dq(msg.ms[1]),
        startZ: dq(msg.ms[2]),
        targetX: dq(msg.x),
        targetZ: dq(msg.z),
        peakY: dq(msg.ms[3]) || 5.2,
        duration: msDur,
        elapsed: Math.max(0, msDur - rem)
      });
      _lastAttackAlign.syncedMortarShellCount = (_lastAttackAlign.syncedMortarShellCount || 0) + 1;
      if (NS.engine.audio && NS.engine.audio.playMortarLaunch) NS.engine.audio.playMortarLaunch();
    }
    return spawnTelegraph({
      id: id,
      fromNetwork: true,
      type: msg.tgType || msg.kind || 'circle',
      x: dq(msg.x),
      z: dq(msg.z),
      facing: dq(msg.f),
      radius: dq(msg.r) || 3.0,
      range: dq(msg.rng) || 5.0,
      arc: dq(msg.arc) || 2.0,
      length: dq(msg.len) || 11.0,
      width: dq(msg.wid) || 2.6,
      duration: dq(msg.dur) || rem,
      remaining: rem,
      onResolve: null
    });
  }

  function selectEnemyTargetActor(en, dt) {
    var candidates = [NS.state.player, NS.state.partner].filter(function (a) {
      return a && !a.downed && !a.spectating;
    });
    if (!candidates.length) return null;

    if (en.tauntTimer > 0 && en.tauntTargetId) {
      for (var t = 0; t < candidates.length; t++) {
        if (candidates[t].id === en.tauntTargetId) return candidates[t];
      }
    }

    // Phase 4A.2 Target-Lock Hysteresis for Mortar / Ranged Turrets (eliminates equidistant aim jitter!)
    var useHysteresis = (en.archetype === 'mortar' || en.archetype === 'ranged');
    if (useHysteresis) {
      if (en.targetLockTimer > 0 && dt) en.targetLockTimer = Math.max(0, en.targetLockTimer - dt);
      var curLocked = null;
      if (en.lockedTargetId) {
        for (var ci = 0; ci < candidates.length; ci++) {
          if (candidates[ci].id === en.lockedTargetId) { curLocked = candidates[ci]; break; }
        }
      }
      // Strictly hold locked target during WINDUP / firing!
      if (curLocked && en.aiState === 'WINDUP') return curLocked;
      if (curLocked && en.targetLockTimer > 0) {
        var curDist = NS.utils.dist2D(en.x, en.z, curLocked.x, curLocked.z);
        var closerOverride = null;
        var closestOverrideDist = curDist;
        for (var oi = 0; oi < candidates.length; oi++) {
          var cand = candidates[oi];
          if (cand.id === curLocked.id) continue;
          var cd = NS.utils.dist2D(en.x, en.z, cand.x, cand.z);
          if (cd + 2.5 <= curDist && cd < closestOverrideDist) {
            closestOverrideDist = cd;
            closerOverride = cand;
          }
        }
        if (!closerOverride) return curLocked;
        en.lockedTargetId = closerOverride.id;
        en.targetLockTimer = 1.8;
        return closerOverride;
      }
    }

    var best = candidates[0];
    var bestScore = -Infinity;
    for (var i = 0; i < candidates.length; i++) {
      var a = candidates[i];
      var d = NS.utils.dist2D(en.x, en.z, a.x, a.z);
      var score = (en.threat[a.id] || 0) + Math.max(0, 120 - d * 12);
      if (score > bestScore) {
        bestScore = score;
        best = a;
      }
    }
    if (useHysteresis && best) {
      if (en.lockedTargetId && en.lockedTargetId !== best.id) {
        var prevCand = null;
        for (var pi2 = 0; pi2 < candidates.length; pi2++) {
          if (candidates[pi2].id === en.lockedTargetId) { prevCand = candidates[pi2]; break; }
        }
        if (prevCand) {
          var prevD = NS.utils.dist2D(en.x, en.z, prevCand.x, prevCand.z);
          var bestD = NS.utils.dist2D(en.x, en.z, best.x, best.z);
          // Even after lock expires, require >= 2.5m clear proximity advantage to switch away from alive target!
          if (bestD + 2.5 > prevD) {
            en.targetLockTimer = 1.8;
            return prevCand;
          }
        }
      }
      en.lockedTargetId = best.id;
      en.targetLockTimer = 1.8;
    }
    return best;
  }

  function startBossChannel(boss) {
    if (!boss || !boss.isBoss || boss.hp <= 0) return false;
    var bDef = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies[boss.defId];
    var dur = (bDef && bDef.channelDurationSec) || 4.0;
    var intPoise = (bDef && bDef.channelInterruptPoise) || 140;
    boss.channelTriggeredHalfHp = true;
    boss.aiState = 'CHANNELING';
    boss.channelDuration = dur;
    boss.channelTimer = dur;
    boss.interruptMaxPoise = intPoise;
    boss.interruptPoise = intPoise;
    boss.channelCooldown = (bDef && bDef.channelCooldownSec) || 22.0;
    spawnTelegraph({
      type: 'circle',
      x: boss.x,
      z: boss.z,
      radius: 12.2,
      duration: dur,
      onResolve: function () {}
    });
    spawnVfxMesh('ring', { x: boss.x, z: boss.z, color: boss.defId === 'molten_colossus' ? 0xff5722 : 0xfacc15, targetRadius: 5.5, life: 0.45 });
    if (NS.engine.audio) NS.engine.audio.playWarning();
    if (NS.engine.ui) {
      NS.engine.ui.spawnFloatingText({ x: boss.x, y: 3.6, z: boss.z }, '⚡ 集中削韌打斷！', 'poise');
      var chMsg = boss.defId === 'molten_colossus'
        ? '熔核鍛造巨像蓄力熔爐毀滅重擊！⚡ 集中削韌打斷！'
        : '古樹守衛正在蓄力震盪波！⚡ 集中削韌打斷！';
      NS.engine.ui.showToast(chMsg);
    }
    if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
      NS.engine.net.pushStateSyncNow();
    }
    return true;
  }

  function spawnBossSaplingTotems(boss, countOverride) {
    if (!boss || !boss.isBoss || boss.hp <= 0) return [];
    var bDef = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies[boss.defId];
    var totemDefId = (bDef && bDef.totemDefId) || 'sapling_totem';
    var isCore = totemDefId === 'furnace_core';
    var maxActive = (bDef && bDef.totemMaxActive) || 2;
    var liveTotems = 0;
    for (var i = 0; i < NS.state.enemies.length; i++) {
      if (NS.state.enemies[i].isTotem && NS.state.enemies[i].hp > 0) liveTotems += 1;
    }
    var slots = Math.max(0, maxActive - liveTotems);
    if (slots <= 0) return [];
    var toSpawn = Math.min(slots, countOverride || (isCore ? 2 : (NS.utils.prng() < 0.55 ? 2 : 1)));
    var spawned = [];
    var baseAng = NS.utils.prng() * Math.PI * 2;
    var corePedestals = [{ x: -7.8, z: -1.2 }, { x: 7.8, z: -1.2 }];
    for (var t = 0; t < toSpawn; t++) {
      var tx, tz;
      if (isCore) {
        // Place furnace_core on unoccupied lateral high-pressure pedestals
        var ped = corePedestals[(liveTotems + t) % corePedestals.length];
        tx = ped.x;
        tz = ped.z;
      } else {
        var ang = baseAng + (t * Math.PI) + (t === 0 ? -0.55 : 0.55);
        tx = clampToArenaCoord(Math.cos(ang) * 7.4);
        tz = clampToArenaCoord(Math.sin(ang) * 6.2 - 1.2);
      }
      var tot = spawnEnemyFromDef(totemDefId, tx, tz);
      if (tot) {
        tot.linkedBossId = boss.id;
        spawned.push(tot);
        spawnVfxMesh('ring', { x: tot.x, z: tot.z, color: isCore ? 0xff5722 : 0x34d399, targetRadius: 2.4, life: 0.40 });
      }
    }
    if (spawned.length > 0) {
      if (NS.engine.ui) {
        NS.engine.ui.showToast(isCore
          ? '熔爐過載！雙側高壓熔核爐芯啟動，遠程請優先摧毀！'
          : '古樹召喚了「再生樹苗圖騰」！遠程請優先集火擊碎！');
      }
      if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
        NS.engine.net.pushStateSyncNow();
      }
    }
    return spawned;
  }

  function stepDungeonEnemy(en, dt) {
    if (en.hp <= 0 || en.isDummy) return;
    if (en.hitstopTimer > 0) {
      en.hitstopTimer = Math.max(0, en.hitstopTimer - dt);
      return;
    }
    // Phase 4A.3 True 2-Bar Boss 2.2s Invulnerable Phase 2 Awakening Transition (refills HP bar 1 -> phase2MaxHp!)
    if ((en.phaseTransitionTimer || 0) > 0) {
      en.aiState = 'PHASE_TRANSITION';
      en.phaseTransitionTimer = Math.max(0, en.phaseTransitionTimer - dt);
      var tDur = Math.max(0.1, en.phaseTransitionDur || 2.2);
      var refillProg = 1 - en.phaseTransitionTimer / tDur;
      en.hp = Math.max(1, Math.round(en.maxHp * NS.utils.clamp(refillProg, 0.02, 1)));
      if (en.phaseTransitionTimer <= 0) {
        en.hp = en.maxHp;
        en.aiState = 'CHASE';
        en.cdTimer = 0.75;
        if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
          NS.engine.net.pushStateSyncNow();
        }
      }
      return;
    }
    // Phase 3C Regeneration Sapling Totem: stationary; heals linked Boss & grants DR until destroyed!
    if (en.isTotem || en.archetype === 'totem') {
      en.aiState = 'IDLE';
      var tDef = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies[en.defId];
      var bossRef = null;
      for (var bi = 0; bi < NS.state.enemies.length; bi++) {
        if (NS.state.enemies[bi].isBoss && NS.state.enemies[bi].hp > 0) {
          bossRef = NS.state.enemies[bi];
          break;
        }
      }
      if (bossRef) {
        var healRate = (tDef && tDef.healBossPctPerSec) || 0.024;
        bossRef.hp = Math.min(bossRef.maxHp, bossRef.hp + bossRef.maxHp * healRate * dt);
      }
      return;
    }
    if (en.stunTimer > 0 || en.frozenTimer > 0 || en.hitstunTimer > 0) {
      en.aiState = 'STUNNED';
      return;
    }

    // Phase 3C Boss Active 4.0s Interruptible Channel
    if (en.isBoss && en.aiState === 'CHANNELING') {
      en.channelTimer = Math.max(0, en.channelTimer - dt);
      if (en.channelTimer <= 0) {
        // Channel completed uninterrupted -> release heavy arena shockwave (can dodge, block, or hide behind tall cover!)
        var bDefFail = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies[en.defId];
        var shockDmg = (bDefFail && bDefFail.channelFailDmg) || 68;
        en.aiState = 'CHASE';
        en.cdTimer = en.attackCd;
        en.interruptPoise = 0;
        spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xef4444, targetRadius: 12.2, life: 0.55 });
        spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xfacc15, targetRadius: 8.4, life: 0.42 });
        if (NS.engine.camera) NS.engine.camera.addShake(0.42, 0.32);
        if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.4, z: en.z }, en.defId === 'molten_colossus' ? '熔爐毀滅衝擊！' : '古樹震盪波！', 'heavy');
        var party = [NS.state.player, NS.state.partner];
        for (var pi = 0; pi < party.length; pi++) {
          var acP = party[pi];
          if (!acP || acP.downed || acP.spectating) continue;
          // Tall cover shields player from arena shockwave!
          if (!hasLineOfSight(en.x, en.z, acP.x, acP.z)) {
            if (acP.isPlayer && NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: acP.x, y: 2.3, z: acP.z }, '掩體擋下震盪！', 'info');
            continue;
          }
          applyDamageToActor(acP, shockDmg);
        }
        if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
          NS.engine.net.pushStateSyncNow();
        }
      }
      return;
    }

    var target = selectEnemyTargetActor(en, dt);
    if (!target) return;

    var dx = target.x - en.x;
    var dz = target.z - en.z;
    var dist = Math.sqrt(dx * dx + dz * dz) || 0.001;
    var slowMult = en.slowTimer > 0 ? 0.6 : 1.0;

    if (en.aiState === 'CHARGING_DASH') {
      en.stateTimer -= dt;
      en.x += en.chargeDirX * 16.0 * dt;
      en.z += en.chargeDirZ * 16.0 * dt;
      clampEnemyToArena(en);
      var actors = [NS.state.player, NS.state.partner];
      for (var c = 0; c < actors.length; c++) {
        var ac = actors[c];
        if (ac && !ac.downed && NS.utils.dist2D(en.x, en.z, ac.x, ac.z) <= en.radius + ac.radius + 0.5) {
          applyDamageToActor(ac, en.activePattern ? en.activePattern.dmg : en.dmg);
        }
      }
      if (en.stateTimer <= 0) {
        en.aiState = 'CHASE';
        en.cdTimer = en.attackCd;
      }
      return;
    }

    if (en.aiState === 'FLAIL_WHIRL' || en.aiState === 'HAMMER_SWEEP' || en.aiState === 'HAMMER_SLAM' || en.aiState === 'P2_WIDE_SWEEP' || en.aiState === 'P2_JUMP_SLAM') {
      en.stateTimer -= dt;
      // Slow menacing advance while whirling chain flail or raising two-handed warhammer
      if (dist > 2.2) {
        var advSpd = (en.aiState === 'P2_JUMP_SLAM') ? 0.85 : 0.28;
        en.x += (dx / dist) * en.speed * advSpd * slowMult * dt;
        en.z += (dz / dist) * en.speed * advSpd * slowMult * dt;
        clampEnemyToArena(en);
      }
      if (en.stateTimer <= 0) {
        en.aiState = 'CHASE';
        en.cdTimer = en.attackCd;
      }
      return;
    }

    if (en.aiState === 'WINDUP') {
      en.stateTimer -= dt;
      if (en.defId === 'magma_bomber') {
        en.bombTickAccum = (en.bombTickAccum || 0) + dt;
        if (en.bombTickAccum >= 0.28) {
          en.bombTickAccum = 0;
          var urgency = NS.utils.clamp(1 - en.stateTimer / Math.max(0.1, en.windupSec || 1.3), 0, 1);
          if (NS.engine.audio && NS.engine.audio.playBombTick) NS.engine.audio.playBombTick(urgency);
        }
      }
      if (en.stateTimer <= 0) {
        en.aiState = 'CHASE';
        en.cdTimer = en.attackCd;
      }
      return;
    }

    en.aiState = 'CHASE';
    var desiredYaw = NS.utils.dirToYaw(dx, dz);
    if (en.archetype === 'mortar' || en.archetype === 'ranged') {
      // Smooth angular-velocity-capped turn (<= 3.6 rad/s) prevents jittery turret snapping!
      var maxTurnStep = 3.6 * dt;
      var yawDelta = Math.atan2(Math.sin(desiredYaw - en.facing), Math.cos(desiredYaw - en.facing));
      en.facing += NS.utils.clamp(yawDelta, -maxTurnStep, maxTurnStep);
    } else {
      en.facing = desiredYaw;
    }
    if (en.cdTimer > 0) en.cdTimer = Math.max(0, en.cdTimer - dt);

    if (en.archetype === 'boss') {
      var def = NS.data.chapters.enemies[en.defId];
      // Phase 3C / 4A Boss Half-HP Phase 2 (Furnace Overload / Treant Totems & 4.0s Interruptible Channel!)
      if (en.channelCooldown > 0) en.channelCooldown = Math.max(0, en.channelCooldown - dt);
      if (en.totemCooldown > 0) en.totemCooldown = Math.max(0, en.totemCooldown - dt);
      var triggerHpPct = (def && def.channelTriggerHpPct) || 0.55;
      var hpFrac = en.hp / Math.max(1, en.maxHp);
      if (en.defId === 'molten_colossus' && !en.p1CoresSpawned && (en.phase || 1) === 1 && hpFrac <= ((def && def.phase2HpPct) || 0.55)) {
        en.p1CoresSpawned = true;
        en.totemCooldown = (def && def.totemCooldownSec) || 17.5;
        spawnBossSaplingTotems(en, 2);
        startBossChannel(en);
        return;
      }
      if (hpFrac <= triggerHpPct && (!en.channelTriggeredHalfHp || en.channelCooldown <= 0)) {
        startBossChannel(en);
        return;
      }
      if (en.totemCooldown <= 0 && (en.defId !== 'molten_colossus' || en.p1CoresSpawned || (en.phase || 1) >= 2)) {
        en.totemCooldown = (def && def.totemCooldownSec) || 16.0;
        spawnBossSaplingTotems(en);
      }
      if (dist > 4.2) {
        var bSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += bSteer.x * en.speed * slowMult * dt;
        en.z += bSteer.z * en.speed * slowMult * dt;
      }
      var patPool = (en.phase >= 2 && def && def.phase2Patterns && def.phase2Patterns.length)
        ? def.phase2Patterns
        : (def && def.patterns);
      if (en.cdTimer <= 0 && patPool && patPool.length) {
        var pat = patPool[en.patternIdx % patPool.length];
        en.patternIdx += 1;
        en.activePattern = pat;
        en.aiState = (pat.type === 'p2_wide_sweep') ? 'P2_WIDE_SWEEP' : ((pat.type === 'p2_jump_slam') ? 'P2_JUMP_SLAM' : 'WINDUP');
        en.stateTimer = pat.windup;

        if (pat.type === 'cone' || pat.type === 'twin_cone' || pat.type === 'p2_wide_sweep') {
          var coneFace = en.facing;
          var coneDir = NS.utils.yawToDir(coneFace);
          var isP2Sweep = (pat.type === 'p2_wide_sweep');
          spawnTelegraph({
            type: 'cone', x: en.x, z: en.z, facing: coneFace, range: pat.range, arc: pat.arc, duration: pat.windup,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              var burnFlag = !!(pat.isHammer && en.hammerOverheated);
              spawnVfxMesh('slash', {
                x: en.x, z: en.z, facing: coneFace, radius: pat.range, arc: pat.arc,
                color: isP2Sweep ? 0xff4500 : (pat.type === 'twin_cone' ? 0xff6b1a : 0xef4444),
                life: isP2Sweep ? 0.34 : 0.28
              });
              if (isP2Sweep && NS.engine.camera) NS.engine.camera.addShake(0.28, 0.20);
              var list = [NS.state.player, NS.state.partner];
              for (var k = 0; k < list.length; k++) {
                var a = list[k];
                if (!a || a.downed) continue;
                var d2 = NS.utils.dist2D(en.x, en.z, a.x, a.z);
                if (d2 <= pat.range + a.radius) {
                  var dot = ((a.x - en.x) * coneDir.x + (a.z - en.z) * coneDir.z) / Math.max(0.01, d2);
                  if (dot >= Math.cos(pat.arc * 0.5) || d2 < 1.5) applyDamageToActor(a, pat.dmg, { applyMoltenBurn: burnFlag });
                }
              }
              if (pat.type === 'twin_cone') {
                spawnTelegraph({
                  type: 'cone', x: en.x, z: en.z, facing: en.facing, range: pat.range + 0.5, arc: pat.arc, duration: 0.45,
                  onResolve: function () {
                    if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                    var f2Dir = NS.utils.yawToDir(en.facing);
                    var burnFlag2 = !!(pat.isHammer && en.hammerOverheated);
                    spawnVfxMesh('slash', { x: en.x, z: en.z, facing: en.facing, radius: pat.range + 0.5, arc: pat.arc, color: 0xff4500, life: 0.28 });
                    var l2 = [NS.state.player, NS.state.partner];
                    for (var k2 = 0; k2 < l2.length; k2++) {
                      var a2 = l2[k2];
                      if (!a2 || a2.downed) continue;
                      var d2b = NS.utils.dist2D(en.x, en.z, a2.x, a2.z);
                      if (d2b <= pat.range + 0.5 + a2.radius) {
                        var dot2 = ((a2.x - en.x) * f2Dir.x + (a2.z - en.z) * f2Dir.z) / Math.max(0.01, d2b);
                        if (dot2 >= Math.cos(pat.arc * 0.5) || d2b < 1.5) applyDamageToActor(a2, pat.dmg, { applyMoltenBurn: burnFlag2 });
                      }
                    }
                  }
                });
              }
            }
          });
        } else if (pat.type === 'p2_jump_slam') {
          var jmpX = clampToArenaCoord(target.x);
          var jmpZ = clampToArenaCoord(target.z);
          var jmpR = pat.radius || 4.8;
          spawnTelegraph({
            type: 'circle', x: jmpX, z: jmpZ, radius: jmpR, duration: pat.windup,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              en.x = clampToArenaCoord(jmpX);
              en.z = clampToArenaCoord(jmpZ);
              clampEnemyToArena(en);
              var burnFlagJ = !!(pat.isHammer && en.hammerOverheated);
              spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xff4500, targetRadius: jmpR, life: 0.44 });
              spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xffd166, targetRadius: jmpR * 0.72, life: 0.34 });
              spawnRockBurst(en.x, en.z, 7, { color: 0x3b3532, speed: 4.4, upSpeed: 5.2 });
              if (NS.engine.camera) NS.engine.camera.addShake(0.38, 0.26);
              var listJ = [NS.state.player, NS.state.partner];
              for (var kj = 0; kj < listJ.length; kj++) {
                var aj = listJ[kj];
                if (aj && !aj.downed && NS.utils.dist2D(en.x, en.z, aj.x, aj.z) <= jmpR + aj.radius) {
                  applyDamageToActor(aj, pat.dmg, { applyMoltenBurn: burnFlagJ });
                }
              }
            }
          });
        } else if (pat.type === 'fissure_line') {
          var fisFace = en.facing;
          var fisDir = NS.utils.yawToDir(fisFace);
          spawnTelegraph({
            type: 'line', x: en.x, z: en.z, facing: fisFace, length: pat.length, width: pat.width, duration: pat.windup,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              var burnFlagF = !!(pat.isHammer && en.hammerOverheated);
              spawnVfxMesh('line_fissure', { x: en.x, z: en.z, facing: fisFace, length: pat.length, width: pat.width, color: 0xff5722, life: 0.46 });
              var listF = [NS.state.player, NS.state.partner];
              for (var kf = 0; kf < listF.length; kf++) {
                var af = listF[kf];
                if (!af || af.downed) continue;
                var rx = af.x - en.x;
                var rz = af.z - en.z;
                var along = rx * fisDir.x + rz * fisDir.z;
                var perp = Math.abs(rx * (-fisDir.z) + rz * fisDir.x);
                if (along >= -0.4 && along <= pat.length + af.radius && perp <= pat.width * 0.5 + af.radius) {
                  applyDamageToActor(af, pat.dmg, { isLavaHazard: true, applyMoltenBurn: burnFlagF });
                }
              }
            }
          });
        } else if (pat.type === 'mortar_barrage') {
          var mTargets = [NS.state.player, NS.state.partner].filter(function (a) { return a && !a.downed; });
          var bFwd = NS.utils.yawToDir(en.facing);
          var bRightX = -bFwd.z;
          var bRightZ = bFwd.x;
          // Left articulated furnace pincer-cannon world muzzle
          var canSx = en.x - bRightX * 1.48 + bFwd.x * 0.78;
          var canSy = 2.65;
          var canSz = en.z - bRightZ * 1.48 + bFwd.z * 0.78;
          if (en.rig && en.rig.triggerRecoil) en.rig.triggerRecoil();
          if (NS.engine.audio && NS.engine.audio.playMortarLaunch) NS.engine.audio.playMortarLaunch();
          spawnVfxMesh('muzzle_flash', { x: canSx, y: canSy, z: canSz, facing: en.facing, color: 0xff6b1a, scale: 1.45, life: 0.14 });
          var mbDur = pat.windup || 1.35;
          for (var mb = 0; mb < (pat.count || 2); mb++) {
            var mAnchor = mTargets[mb % mTargets.length] || target;
            var mx = clampToArenaCoord(mAnchor.x + (NS.utils.prng() - 0.5) * 2.0);
            var mz = clampToArenaCoord(mAnchor.z + (NS.utils.prng() - 0.5) * 2.0);
            var mbPeak = 5.6 + mb * 0.35;
            spawnMortarShell({
              startX: canSx, startY: canSy, startZ: canSz,
              targetX: mx, targetZ: mz,
              peakY: mbPeak, duration: mbDur
            });
            (function (cx, cz, pk) {
              spawnTelegraph({
                type: 'circle', x: cx, z: cz, radius: pat.radius || 2.7, duration: mbDur,
                mortarShell: { sx: canSx, sy: canSy, sz: canSz, peakY: pk, dur: mbDur },
                onResolve: function () {
                  if (en.hp <= 0) return;
                  spawnVfxMesh('ring', { x: cx, z: cz, color: 0xff5722, targetRadius: pat.radius || 2.7, life: 0.36 });
                  if (NS.engine.camera) NS.engine.camera.addShake(0.22, 0.16);
                  var mList = [NS.state.player, NS.state.partner];
                  for (var mm = 0; mm < mList.length; mm++) {
                    var am = mList[mm];
                    if (am && !am.downed && NS.utils.dist2D(cx, cz, am.x, am.z) <= (pat.radius || 2.7) + am.radius) {
                      applyDamageToActor(am, pat.dmg, { isLavaHazard: true });
                    }
                  }
                  spawnTemporaryLavaPool(cx, cz, pat.radius || 2.7, pat.poolDuration || 4.0, pat.poolDps || 12);
                }
              });
            })(mx, mz, mbPeak);
          }
        } else if (pat.type === 'line') {
          var lineFace = en.facing;
          var lineDir = NS.utils.yawToDir(lineFace);
          en.chargeDirX = lineDir.x;
          en.chargeDirZ = lineDir.z;
          spawnTelegraph({
            type: 'line', x: en.x, z: en.z, facing: lineFace, length: pat.length, width: pat.width, duration: pat.windup,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              en.aiState = 'CHARGING_DASH';
              en.stateTimer = 0.65;
            }
          });
        } else if (pat.type === 'circle_summon') {
          var targets = [NS.state.player, NS.state.partner].filter(function (a) { return a && !a.downed; });
          for (var vc = 0; vc < pat.count; vc++) {
            var anchor = targets[vc % targets.length] || target;
            var vx = clampToArenaCoord(anchor.x + (NS.utils.prng() - 0.5) * 3.5);
            var vz = clampToArenaCoord(anchor.z + (NS.utils.prng() - 0.5) * 3.5);
            (function (cx, cz, idx) {
              spawnTelegraph({
                type: 'circle', x: cx, z: cz, radius: pat.radius, duration: pat.windup,
                onResolve: function () {
                  if (en.hp <= 0) return;
                  spawnVfxMesh('ring', { x: cx, z: cz, color: 0x22c55e, targetRadius: pat.radius, life: 0.35 });
                  var list = [NS.state.player, NS.state.partner];
                  for (var m = 0; m < list.length; m++) {
                    var a = list[m];
                    if (a && !a.downed && NS.utils.dist2D(cx, cz, a.x, a.z) <= pat.radius + a.radius) applyDamageToActor(a, pat.dmg);
                  }
                  if (idx === 0 && NS.state.enemies.length < 7) spawnEnemyFromDef(pat.summonId || 'mist_stalker', cx, cz);
                }
              });
            })(vx, vz, vc);
          }
        }
      }
    } else if (en.archetype === 'bomber') {
      var bmSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
      en.x += bmSteer.x * en.speed * slowMult * dt;
      en.z += bmSteer.z * en.speed * slowMult * dt;
      if (dist <= en.attackRange + 0.5) {
        en.aiState = 'WINDUP';
        en.stateTimer = en.windupSec;
        var bDef = NS.data.chapters.enemies[en.defId];
        var blastR = (bDef && bDef.blastRadius) || 3.2;
        var isMagmaB = en.defId === 'magma_bomber';
        spawnTelegraph({
          type: 'circle', x: en.x, z: en.z, radius: blastR, duration: en.windupSec,
          onResolve: function () {
            // Phase 4A: Killing OR poise-breaking magma_bomber during 1.3s charge cleanly cancels detonation!
            if (en.hp <= 0 || (isMagmaB && (en.stunTimer > 0 || en.frozenTimer > 0))) return;
            spawnVfxMesh('ring', { x: en.x, z: en.z, color: isMagmaB ? 0xff4500 : 0xeab308, targetRadius: blastR, life: 0.36 });
            var list = [NS.state.player, NS.state.partner];
            for (var k = 0; k < list.length; k++) {
              var a = list[k];
              if (a && !a.downed && NS.utils.dist2D(en.x, en.z, a.x, a.z) <= blastR + a.radius) applyDamageToActor(a, en.dmg);
            }
            en.hp = 0;
            onDungeonEnemyKilled(en);
          }
        });
      }
    } else if (en.archetype === 'mortar') {
      // Phase 4A Obsidian Mortar: keeps distance behind cover, lobs high-arc lava bomb (1.4s landing ring) -> 4.0s player-only magma pool!
      if (dist > en.attackRange) {
        var mtSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += mtSteer.x * en.speed * slowMult * dt;
        en.z += mtSteer.z * en.speed * slowMult * dt;
      } else if (dist < 6.0) {
        var mrSteer = steerMoveDir(en.x, en.z, en.radius, -(dx / dist), -(dz / dist), en.x - dx, en.z - dz, en.id);
        en.x += mrSteer.x * en.speed * 0.78 * slowMult * dt;
        en.z += mrSteer.z * en.speed * 0.78 * slowMult * dt;
      }
      if (dist <= en.attackRange + 1.0 && en.cdTimer <= 0) {
        en.aiState = 'WINDUP';
        en.stateTimer = 0.65;
        var mDef = NS.data.chapters.enemies[en.defId] || {};
        var landX = clampToArenaCoord(target.x + (NS.utils.prng() - 0.5) * 1.4);
        var landZ = clampToArenaCoord(target.z + (NS.utils.prng() - 0.5) * 1.4);
        var blastRad = mDef.blastRadius || 2.6;
        var mDur = mDef.windupSec || 1.40;
        var mFwd = NS.utils.yawToDir(en.facing);
        var msx = en.x + mFwd.x * 0.42;
        var msy = 1.95;
        var msz = en.z + mFwd.z * 0.42;
        var mPeak = 5.2;
        if (en.rig && en.rig.triggerRecoil) en.rig.triggerRecoil();
        if (NS.engine.audio && NS.engine.audio.playMortarLaunch) NS.engine.audio.playMortarLaunch();
        spawnVfxMesh('muzzle_flash', { x: msx, y: msy, z: msz, facing: en.facing, color: 0xff7a1a, scale: 1.15, life: 0.13 });
        spawnMortarShell({
          startX: msx, startY: msy, startZ: msz,
          targetX: landX, targetZ: landZ,
          peakY: mPeak, duration: mDur
        });
        spawnTelegraph({
          type: 'circle', x: landX, z: landZ, radius: blastRad, duration: mDur,
          mortarShell: { sx: msx, sy: msy, sz: msz, peakY: mPeak, dur: mDur },
          onResolve: function () {
            if (en.hp <= 0) return;
            spawnVfxMesh('ring', { x: landX, z: landZ, color: 0xff5722, targetRadius: blastRad, life: 0.36 });
            var pList = [NS.state.player, NS.state.partner];
            for (var mk = 0; mk < pList.length; mk++) {
              var acM = pList[mk];
              if (acM && !acM.downed && NS.utils.dist2D(landX, landZ, acM.x, acM.z) <= blastRad + acM.radius) {
                applyDamageToActor(acM, en.dmg, { isLavaHazard: true });
              }
            }
            spawnTemporaryLavaPool(landX, landZ, blastRad, mDef.poolDuration || 4.0, mDef.poolDps || 12);
          }
        });
      }
    } else if (en.archetype === 'bulwark') {
      // Phase 4A Heavy Iron Bulwark: steady shield advance + frontal shield-bash fan shockwave!
      if (dist > en.attackRange - 0.25) {
        var bwSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += bwSteer.x * en.speed * slowMult * dt;
        en.z += bwSteer.z * en.speed * slowMult * dt;
      }
      if (dist <= en.attackRange + 0.35 && en.cdTimer <= 0) {
        en.aiState = 'WINDUP';
        en.stateTimer = en.windupSec;
        var bwFace = en.facing;
        var bwDir = NS.utils.yawToDir(bwFace);
        spawnTelegraph({
          type: 'cone', x: en.x, z: en.z, facing: bwFace, range: 3.1, arc: 1.85, duration: en.windupSec,
          onResolve: function () {
            if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
            spawnVfxMesh('slash', { x: en.x, z: en.z, facing: bwFace, radius: 3.1, arc: 1.85, color: 0xf59e0b, life: 0.24 });
            var bList = [NS.state.player, NS.state.partner];
            for (var bk = 0; bk < bList.length; bk++) {
              var ab = bList[bk];
              if (!ab || ab.downed) continue;
              var db2 = NS.utils.dist2D(en.x, en.z, ab.x, ab.z);
              if (db2 <= 3.1 + ab.radius) {
                var bDot = ((ab.x - en.x) * bwDir.x + (ab.z - en.z) * bwDir.z) / Math.max(0.01, db2);
                if (bDot >= Math.cos(1.85 * 0.5) || db2 < 1.2) applyDamageToActor(ab, en.dmg);
              }
            }
          }
        });
      }
    } else if (en.archetype === 'ranged') {
      var hasLoS = hasLineOfSight(en.x, en.z, target.x, target.z);
      if (!hasLoS) {
        // Sidestep tangentially around tall cover until clear line of sight is restored
        var losSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        if (Math.abs(losSteer.x - dx / dist) < 0.15 && Math.abs(losSteer.z - dz / dist) < 0.15) {
          var sSign = hashEntitySign(en.id);
          losSteer = { x: -(dz / dist) * sSign, z: (dx / dist) * sSign };
        }
        en.x += losSteer.x * en.speed * slowMult * dt;
        en.z += losSteer.z * en.speed * slowMult * dt;
      } else if (dist > en.attackRange) {
        var rSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += rSteer.x * en.speed * slowMult * dt;
        en.z += rSteer.z * en.speed * slowMult * dt;
      } else if (dist < 4.5) {
        var retSteer = steerMoveDir(en.x, en.z, en.radius, -(dx / dist), -(dz / dist), en.x - dx, en.z - dz, en.id);
        en.x += retSteer.x * en.speed * 0.7 * slowMult * dt;
        en.z += retSteer.z * en.speed * 0.7 * slowMult * dt;
      }
      if (hasLoS && dist <= en.attackRange && en.cdTimer <= 0) {
        en.aiState = 'WINDUP';
        en.stateTimer = en.windupSec;
        var rDef = NS.data.chapters.enemies[en.defId];
        var shotDirX = dx / dist;
        var shotDirZ = dz / dist;
        spawnTelegraph({
          type: 'line', x: en.x, z: en.z, facing: en.facing, length: 9.5, width: 0.9, duration: en.windupSec,
          onResolve: function () {
            if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
            var spd = (rDef && rDef.projSpeed) || 13.5;
            spawnProjectile({
              isEnemy: true,
              originX: en.x,
              originZ: en.z,
              x: en.x + shotDirX * 0.6,
              z: en.z + shotDirZ * 0.6,
              vx: shotDirX * spd,
              vz: shotDirZ * spd,
              range: 13.0,
              dmg: en.dmg,
              color: 0xa3e635,
              radius: 0.12,
              length: 0.75
            });
          }
        });
      }
    } else if (en.archetype === 'elite') {
      var eDef = NS.data.chapters.enemies[en.defId];
      // Phase 4A.2 Furnace Overseer: <= 50% HP Phase 2 Transformation (Chain Mega Flail -> Two-Handed Massive Molten Warhammer!) + Anvil Vent Accel
      if (en.defId === 'furnace_overseer') {
        if ((en.phase || 1) < 2 && en.hp > 0 && (en.hp / Math.max(1, en.maxHp)) <= 0.50) {
          en.phase = 2;
          en.weaponKey = 'twohand_warhammer';
          en.cdTimer = 0.45;
          if (en.rig && en.rig.setWeaponPhase) en.rig.setWeaponPhase(2);
          if (NS.engine.audio && NS.engine.audio.playOverseerPhase2) NS.engine.audio.playOverseerPhase2();
          spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xff5722, targetRadius: 5.0, life: 0.42 });
          if (NS.engine.camera) NS.engine.camera.addShake(0.30, 0.24);
          if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.1, z: en.z }, '監工狂暴・重錘解放！', 'heavy');
          if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
            NS.engine.net.pushStateSyncNow();
          }
        }
        en.ventAccelTimer = (en.ventAccelTimer !== undefined ? en.ventAccelTimer : ((eDef && eDef.ventAccelCooldown) || 7.5)) - dt;
        if (en.ventAccelTimer <= 0) {
          en.ventAccelTimer = (eDef && eDef.ventAccelCooldown) || 7.5;
          accelerateRoomLavaVents(2.2);
          spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xff6b1a, targetRadius: 4.5, life: 0.38 });
          if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: en.x, y: 2.9, z: en.z }, '敲擊鐵砧 · 噴口加速！', 'heavy');
        }
      }
      if (dist > en.attackRange) {
        var eSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += eSteer.x * en.speed * slowMult * dt;
        en.z += eSteer.z * en.speed * slowMult * dt;
      }
      if (dist <= en.attackRange + 0.6 && en.cdTimer <= 0) {
        var isOverseer = (en.defId === 'furnace_overseer');
        var isOverseerP2 = isOverseer && (en.phase >= 2);
        var pStep = (en.patternIdx++) % 2;
        if (isOverseerP2) {
          if (pStep === 0) {
            // Phase 2 Attack A: Two-Handed Massive Molten Warhammer Wide Sweep!
            en.aiState = 'HAMMER_SWEEP';
            en.stateTimer = 0.88;
            var swFace = en.facing;
            var swDir = NS.utils.yawToDir(swFace);
            spawnTelegraph({
              type: 'cone', x: en.x, z: en.z, facing: swFace, range: 4.6, arc: 2.45, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                spawnVfxMesh('slash', { x: en.x, z: en.z, facing: swFace, radius: 4.6, arc: 2.45, color: 0xff6b1a, life: 0.30 });
                if (NS.engine.audio && NS.engine.audio.playHammerQuake) NS.engine.audio.playHammerQuake();
                if (NS.engine.camera) NS.engine.camera.addShake(0.30, 0.22);
                var sl = [NS.state.player, NS.state.partner];
                for (var sk = 0; sk < sl.length; sk++) {
                  var asw = sl[sk];
                  if (!asw || asw.downed) continue;
                  var dsw = NS.utils.dist2D(en.x, en.z, asw.x, asw.z);
                  if (dsw <= 4.6 + asw.radius) {
                    var swDot = ((asw.x - en.x) * swDir.x + (asw.z - en.z) * swDir.z) / Math.max(0.01, dsw);
                    if (swDot >= Math.cos(2.45 * 0.5) || dsw < 1.4) applyDamageToActor(asw, Math.round(en.dmg * 1.15));
                  }
                }
              }
            });
          } else {
            // Phase 2 Attack B: Overhead Jump-Slam Ground-Shattering Quake!
            en.aiState = 'HAMMER_SLAM';
            en.stateTimer = 1.05;
            var jx = clampToArenaCoord(target.x);
            var jz = clampToArenaCoord(target.z);
            spawnTelegraph({
              type: 'circle', x: jx, z: jz, radius: 4.2, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                en.x = jx; en.z = jz;
                clampEnemyToArena(en);
                spawnVfxMesh('ring', { x: jx, z: jz, color: 0xff4500, targetRadius: 4.3, life: 0.42 });
                if (NS.engine.audio && NS.engine.audio.playHammerQuake) NS.engine.audio.playHammerQuake();
                if (NS.engine.camera) NS.engine.camera.addShake(0.38, 0.26);
                var jl = [NS.state.player, NS.state.partner];
                for (var jk = 0; jk < jl.length; jk++) {
                  var aj = jl[jk];
                  if (aj && !aj.downed && NS.utils.dist2D(jx, jz, aj.x, aj.z) <= 4.2 + aj.radius) applyDamageToActor(aj, Math.round(en.dmg * 1.25));
                }
              }
            });
          }
        } else {
          en.aiState = isOverseer ? 'FLAIL_WHIRL' : 'WINDUP';
          en.stateTimer = isOverseer ? Math.max(en.windupSec || 0.95, 1.05) : en.windupSec;
          if (isOverseer && NS.engine.audio && NS.engine.audio.playFlailWhirl) {
            NS.engine.audio.playFlailWhirl();
          }
          if (isOverseer && pStep === 1) {
            // Phase 1 Linear molten chain-flail slam
            var oFace = en.facing;
            var oDir = NS.utils.yawToDir(oFace);
            spawnTelegraph({
              type: 'line', x: en.x, z: en.z, facing: oFace, length: 7.8, width: 2.2, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                spawnVfxMesh('line_fissure', { x: en.x, z: en.z, facing: oFace, length: 7.8, width: 2.2, color: 0xff5722, life: 0.38 });
                if (NS.engine.camera) NS.engine.camera.addShake(0.28, 0.20);
                var ol = [NS.state.player, NS.state.partner];
                for (var ok = 0; ok < ol.length; ok++) {
                  var ao = ol[ok];
                  if (!ao || ao.downed) continue;
                  var orx = ao.x - en.x;
                  var orz = ao.z - en.z;
                  var oAlong = orx * oDir.x + orz * oDir.z;
                  var oPerp = Math.abs(orx * (-oDir.z) + orz * oDir.x);
                  if (oAlong >= -0.3 && oAlong <= 7.8 + ao.radius && oPerp <= 1.1 + ao.radius) applyDamageToActor(ao, en.dmg);
                }
              }
            });
          } else {
            var slamR = (eDef && eDef.slamRadius) || 3.5;
            var sx = en.x;
            var sz = en.z;
            spawnTelegraph({
              type: 'circle', x: sx, z: sz, radius: slamR, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                spawnVfxMesh('ring', { x: sx, z: sz, color: isOverseer ? 0xff6b1a : 0xef4444, targetRadius: slamR, life: 0.34 });
                if (isOverseer && NS.engine.camera) NS.engine.camera.addShake(0.28, 0.20);
                var list = [NS.state.player, NS.state.partner];
                for (var k = 0; k < list.length; k++) {
                  var a = list[k];
                  if (a && !a.downed && NS.utils.dist2D(sx, sz, a.x, a.z) <= slamR + a.radius) applyDamageToActor(a, en.dmg);
                }
              }
            });
          }
        }
      }
    } else {
      if (dist > en.attackRange - 0.3) {
        var mSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += mSteer.x * en.speed * slowMult * dt;
        en.z += mSteer.z * en.speed * slowMult * dt;
      }
      if (dist <= en.attackRange + 0.3 && en.cdTimer <= 0) {
        en.aiState = 'WINDUP';
        en.stateTimer = en.windupSec;
        var mFace = en.facing;
        var mDir = NS.utils.yawToDir(mFace);
        spawnTelegraph({
          type: 'cone', x: en.x, z: en.z, facing: mFace, range: 2.6, arc: 1.7, duration: en.windupSec,
          onResolve: function () {
            if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
            var list = [NS.state.player, NS.state.partner];
            for (var k = 0; k < list.length; k++) {
              var a = list[k];
              if (!a || a.downed) continue;
              var dm = NS.utils.dist2D(en.x, en.z, a.x, a.z);
              if (dm <= 2.6 + a.radius) {
                var dot = ((a.x - en.x) * mDir.x + (a.z - en.z) * mDir.z) / Math.max(0.01, dm);
                if (dot >= Math.cos(1.7 * 0.5) || dm < 1.0) applyDamageToActor(a, en.dmg);
              }
            }
          }
        });
      }
    }

    clampEnemyToArena(en);
  }

  // Soft separation push so 7-10 mobs never collapse onto a single point
  function applyEnemySoftSeparation(dt) {
    var list = NS.state.enemies;
    var n = list.length;
    if (n < 2) return;
    var pushRate = NS.config.ENEMY_SEPARATION_PUSH || 5.2;

    for (var i = 0; i < n; i++) {
      var a = list[i];
      if (a.hp <= 0 || a.isDummy) continue;
      for (var j = i + 1; j < n; j++) {
        var b = list[j];
        if (b.hp <= 0 || b.isDummy) continue;
        var dx = b.x - a.x;
        var dz = b.z - a.z;
        var dist = Math.sqrt(dx * dx + dz * dz);
        var minDist = a.radius + b.radius + 0.32;
        if (dist < minDist) {
          var nx = dist > 0.001 ? (dx / dist) : Math.cos(i * 1.7 + j);
          var nz = dist > 0.001 ? (dz / dist) : Math.sin(i * 1.7 + j);
          var overlap = (minDist - dist) * 0.5;
          var push = Math.min(overlap, pushRate * dt);
          var aWeight = a.isBoss ? 0.15 : 1.0;
          var bWeight = b.isBoss ? 0.15 : 1.0;
          a.x -= nx * push * aWeight;
          a.z -= nz * push * aWeight;
          b.x += nx * push * bWeight;
          b.z += nz * push * bWeight;
        }
      }
    }
    for (var k = 0; k < n; k++) {
      if (!list[k].isDummy && list[k].hp > 0) clampEnemyToArena(list[k]);
    }
  }

  // ==================== ARENA COLLISION & MAIN STEP ====================

  function clampToArenaCoord(val) {
    var r = currentArenaRadius() - 0.6;
    return NS.utils.clamp(val, -r, r);
  }

  function clampEnemyToArena(en) {
    var resolved = resolveCircleAgainstObstacles(en.x, en.z, en.radius);
    en.x = resolved.x;
    en.z = resolved.z;
  }

  function clampActorToArena(actor, passThroughMobs) {
    // Solid 1:1 scene obstacles ALWAYS block movement (including Dodge, Shield Charge & dashes) with smooth wall sliding!
    var resolved = resolveCircleAgainstObstacles(actor.x, actor.z, actor.radius);
    actor.x = resolved.x;
    actor.z = resolved.z;

    if (passThroughMobs) return;

    var pushedByMob = false;
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (en.hp <= 0) continue;
      var dEn = NS.utils.dist2D(actor.x, actor.z, en.x, en.z);
      var minEn = actor.radius + en.radius;
      if (dEn < minEn && dEn > 0.001) {
        actor.x = en.x + ((actor.x - en.x) / dEn) * minEn;
        actor.z = en.z + ((actor.z - en.z) / dEn) * minEn;
        pushedByMob = true;
      }
    }
    if (pushedByMob) {
      var resolved2 = resolveCircleAgainstObstacles(actor.x, actor.z, actor.radius);
      actor.x = resolved2.x;
      actor.z = resolved2.z;
    }
  }

  function stepActor(actor, moveX, moveZ, aimX, aimZ, dt) {
    if (!actor) return;
    if (actor.spectating) {
      if (actor.rig) actor.rig.group.visible = false;
      return;
    }

    var w = getWeapon(actor.weaponId);
    var mods = actor.computedMods || createEmptyMods();

    if (actor.cdDodge > 0) actor.cdDodge = Math.max(0, actor.cdDodge - dt);
    if (actor.cdSkill1 > 0) actor.cdSkill1 = Math.max(0, actor.cdSkill1 - dt);
    if (actor.cdSkill2 > 0) actor.cdSkill2 = Math.max(0, actor.cdSkill2 - dt);
    if (actor.invulnTimer > 0) actor.invulnTimer = Math.max(0, actor.invulnTimer - dt);
    if (actor.counterBracerCd > 0) actor.counterBracerCd = Math.max(0, actor.counterBracerCd - dt);
    if (actor.postDodgeHasteTimer > 0) actor.postDodgeHasteTimer = Math.max(0, actor.postDodgeHasteTimer - dt);
    if (actor.comboWindowTimer > 0) actor.comboWindowTimer = Math.max(0, actor.comboWindowTimer - dt);
    if (actor.frenzyTimer > 0) {
      actor.frenzyTimer = Math.max(0, actor.frenzyTimer - dt);
      actor.frenzyGhostAccum = (actor.frenzyGhostAccum || 0) + dt;
      if (actor.frenzyGhostAccum >= 0.14 && (moveX * moveX + moveZ * moveZ > 0.04 || actor.actionState !== 'IDLE')) {
        actor.frenzyGhostAccum = 0;
        spawnVfxMesh('ghost', { x: actor.x, z: actor.z, facing: actor.facing, color: 0xff1744, opacity: 0.42, life: 0.22 });
      }
    }
    if (actor.overdriveTimer > 0) {
      actor.overdriveTimer = Math.max(0, actor.overdriveTimer - dt);
    }
    // Crossbow E Overdrive expiration => stow offhand crossbow, zero magazine & trigger mandatory 1.4s forced reload!
    if (actor.overdriveWasActive && actor.overdriveTimer <= 0) {
      actor.overdriveWasActive = false;
      if (w.id === 'ranged_crossbow') {
        actor.ammo = 0;
        startActorReload(actor, (w.skill2 && w.skill2.forcedReloadSec) || 1.4);
        if (actor.isPlayer && NS.engine.ui) {
          NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.3, z: actor.z }, '過載結束 · 強制裝填 1.4s', 'info');
        }
      }
    }
    if (actor.lightningBuffTimer > 0) actor.lightningBuffTimer = Math.max(0, actor.lightningBuffTimer - dt);
    if (actor.shieldTimer > 0) {
      actor.shieldTimer = Math.max(0, actor.shieldTimer - dt);
      if (actor.shieldTimer <= 0) actor.shieldHp = 0;
    }

    // Phase 4A.3 Option A Core-Linked Boss Hammer Overheat Burn DoT (4.0s fiery burn on hit players)
    if ((actor.moltenBurnTimer || 0) > 0) {
      actor.moltenBurnTimer = Math.max(0, actor.moltenBurnTimer - dt);
      actor.moltenBurnVfxAccum = (actor.moltenBurnVfxAccum || 0) + dt;
      if (actor.moltenBurnVfxAccum >= 0.24) {
        actor.moltenBurnVfxAccum = 0;
        spawnVfxMesh('lava_spark', {
          x: actor.x + (NS.utils.prng() - 0.5) * 0.45,
          y: 0.85 + NS.utils.prng() * 0.65,
          z: actor.z + (NS.utils.prng() - 0.5) * 0.45,
          vx: (NS.utils.prng() - 0.5) * 0.8,
          vy: 1.8 + NS.utils.prng() * 1.1,
          vz: (NS.utils.prng() - 0.5) * 0.8,
          gravity: -2.0,
          color: 0xff6b1a,
          radius: 0.20,
          life: 0.32
        });
      }
      var netBurn = NS.engine.net;
      var canAuthBurn = !netBurn || !netBurn.isCoopActive() || netBurn.isHost();
      if (canAuthBurn && !actor.downed) {
        actor.moltenBurnTickAccum = (actor.moltenBurnTickAccum || 0) + dt;
        if (actor.moltenBurnTickAccum >= 0.80) {
          actor.moltenBurnTickAccum = 0;
          applyDamageToActor(actor, 7, { isLavaHazard: true, fromMoltenBurn: true });
        }
      }
    }

    // Ranged auto-reload & 1.5s idle auto-refill (can move & dodge freely while reloading)
    if (actor.maxAmmo > 0) {
      if (actor.reloading) {
        actor.reloadTimer = Math.max(0, actor.reloadTimer - dt);
        if (actor.reloadTimer <= 0) {
          actor.reloading = false;
          actor.ammo = actor.maxAmmo;
          actor.timeSinceLastShot = 0;
          if (actor.isPlayer && NS.engine.audio) NS.engine.audio.playPickup();
        }
      } else if (actor.ammo < actor.maxAmmo) {
        actor.timeSinceLastShot += dt;
        if (actor.timeSinceLastShot >= NS.config.IDLE_RELOAD_SEC && actor.actionState !== 'CHARGE') {
          actor.ammo = actor.maxAmmo;
          actor.timeSinceLastShot = 0;
        }
      }
    }

    actor.inSlowHazard = false;
    var hazards = NS.state.hazards || [];
    for (var hi = 0; hi < hazards.length; hi++) {
      var hz = hazards[hi];
      if (NS.utils.dist2D(actor.x, actor.z, hz.x, hz.z) <= hz.radius) {
        if (!hz.isLavaHazard) actor.inSlowHazard = true;
        if (!actor.downed && hz.dps > 0) {
          actor.hazardTickAccum += dt;
          if (actor.hazardTickAccum >= 1.0) {
            actor.hazardTickAccum = 0;
            applyDamageToActor(actor, hz.dps, { isLavaHazard: !!hz.isLavaHazard });
          }
        }
      }
    }

    var moveLen = Math.sqrt(moveX * moveX + moveZ * moveZ);
    var moveDirX = moveLen > 0.05 ? moveX / Math.max(1, moveLen) : 0;
    var moveDirZ = moveLen > 0.05 ? moveZ / Math.max(1, moveLen) : 0;
    var hazardMult = actor.inSlowHazard ? 0.65 : 1.0;

    if (actor.downed) {
      var netRef = NS.engine.net;
      var canAuthoritativeBleed = !netRef || !netRef.isCoopActive() || netRef.isHost();
      if (canAuthoritativeBleed) {
        actor.bleedTimer = Math.max(0, actor.bleedTimer - dt);
      } else {
        // GUEST never prematurely bleeds out downed actor to spectating/invisible before HOST authorizes it!
        actor.bleedTimer = Math.max(0.1, (actor.bleedTimer || NS.config.DOWNED_BLEED_SEC) - dt);
      }
      var crawlSpd = NS.config.MOVE_SPEED_BASE * NS.config.DOWNED_CRAWL_SCALE;
      if (actor.controlMode !== 'remote') {
        actor.x += moveDirX * crawlSpd * dt;
        actor.z += moveDirZ * crawlSpd * dt;
        clampActorToArena(actor, false);
      }
      actor.y = 0;
      if (actor.rig) {
        // Phase 3B.3 Iron Rule: Downed actor is NEVER hidden (visible=true, y>=0, pulsing rescue ring!)
        actor.rig.group.visible = true;
        actor.rig.group.position.set(actor.x, 0, actor.z);
        actor.rig.updatePose('DOWNED', 0, dt);
        var revPct = NS.utils.clamp((actor.reviveProgress || 0) / Math.max(0.1, NS.config.REVIVE_HOLD_SEC), 0, 1);
        actor.rig.setAura(0.72, 1.35, revPct > 0.05 ? 0x22c55e : 0xef4444);
        if (actor.rig.setRescueRing) actor.rig.setRescueRing(true, revPct);
      }
      if (canAuthoritativeBleed && actor.bleedTimer <= 0) {
        actor.downed = false;
        actor.spectating = true;
        if (actor.rig) {
          actor.rig.group.visible = false;
          if (actor.rig.setRescueRing) actor.rig.setRescueRing(false, 0);
        }
        // Strict slot isolation: only local player sees local spectate notice!
        if (NS.engine.ui) {
          if (actor.isPlayer) {
            NS.engine.ui.showToast('你已進入觀戰模式（清房後下關殘血復活）');
          } else {
            NS.engine.ui.showToast('隊友已進入觀戰（下關復活）');
          }
        }
        if (netRef && netRef.isCoopActive() && netRef.isHost() && netRef.pushStateSyncNow) {
          netRef.pushStateSyncNow();
        }
        checkPartyWipe();
      }
      return;
    }

    // Alive & active actor must ALWAYS remain visible with rescue ring cleared!
    if (actor.rig) {
      if (!actor.rig.group.visible) actor.rig.group.visible = true;
      if (actor.rig.setRescueRing) actor.rig.setRescueRing(false, 0);
    }

    var localDt = dt;
    if (actor.hitstopTimer > 0) {
      actor.hitstopTimer = Math.max(0, actor.hitstopTimer - dt);
      localDt = 0;
    }

    var dodgeHasteMove = (actor.postDodgeHasteTimer > 0 && mods.postDodgeMovePct) ? mods.postDodgeMovePct : 0;
    var baseSpeed = NS.config.MOVE_SPEED_BASE * (w.moveSpeedMult || 1.0) * (1 + (mods.moveSpeedPct || 0) + dodgeHasteMove) * hazardMult;
    var passThrough = false;

    if (localDt > 0) {
      if (actor.actionState === 'IDLE' || actor.actionState === 'MOVE') {
        if (actor.controlMode === 'remote') {
          // Remote human teammate position & facing are driven smoothly by 15Hz MOVE_TICK interpolation!
          actor.actionState = actor._remoteMoving ? 'MOVE' : 'IDLE';
          passThrough = true;
        } else {
          actor.x += moveDirX * baseSpeed * localDt;
          actor.z += moveDirZ * baseSpeed * localDt;
          if (moveLen > 0.08) {
            actor.actionState = 'MOVE';
            var targetFace = NS.utils.dirToYaw(moveDirX, moveDirZ);
            var turnAlpha = 1 - Math.exp(-localDt / NS.config.TURN_SMOOTH_SEC);
            actor.facing = NS.utils.lerpAngle(actor.facing, targetFace, turnAlpha);
          } else {
            actor.actionState = 'IDLE';
          }
        }
      } else if (actor.actionState === 'CHARGE') {
        var chargeMoveScale = NS.utils.clamp(NS.config.CHARGE_MOVE_SCALE + (mods.chargeMoveBonus || 0), 0.2, 0.65);
        actor.x += moveDirX * baseSpeed * chargeMoveScale * localDt;
        actor.z += moveDirZ * baseSpeed * chargeMoveScale * localDt;

        // Phase 2.7: Standard unified charge speed across all weapons (removed old Magic Bow stationary bonus!)
        var chargeSpeedMult = 1 + (mods.chargeSpeedPct || 0);
        actor.chargeSec += localDt * chargeSpeedMult;
        actor.chargeRatio = NS.utils.clamp(actor.chargeSec / (w.charge.maxSec || 1.0), 0, 1);

        // 1:1 immediate facing alignment to active aim vector (zero lag mismatch!)
        var aimLen = Math.sqrt(aimX * aimX + aimZ * aimZ);
        if (aimLen > 0.05) {
          actor.facing = NS.utils.dirToYaw(aimX, aimZ);
        }

        if (actor.isPlayer) {
          actor.chargeTickAccum += localDt;
          if (actor.chargeTickAccum >= 0.22 && actor.chargeRatio < 1) {
            actor.chargeTickAccum = 0;
            if (NS.engine.audio) NS.engine.audio.playChargeTick(actor.chargeRatio);
          }
          if (actor.chargeRatio >= 1 && !actor.chargeNotifiedFull) {
            actor.chargeNotifiedFull = true;
            spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: w.accentHex, targetRadius: 2.1, life: 0.24 });
            if (NS.engine.audio) NS.engine.audio.playChargeFull();
          }
        }
      } else if (actor.actionState === 'DODGE') {
        actor.stateTimer += localDt;
        actor.x += actor.dashDirX * actor.dashSpeed * localDt;
        actor.z += actor.dashDirZ * actor.dashSpeed * localDt;
        passThrough = true;
        if (actor.stateTimer >= actor.stateDuration) actor.actionState = 'IDLE';
      } else if (actor.actionState === 'ATK_1' || actor.actionState === 'ATK_2' || actor.actionState === 'ATK_3') {
        actor.stateTimer += localDt;
        var moveDef = actor.currentMoveRef || w.combo[0];
        var hitAt = (moveDef.hitAt / moveDef.duration) * actor.stateDuration;
        if (actor.stateTimer < hitAt && actor.dashSpeed > 0) {
          actor.x += actor.dashDirX * actor.dashSpeed * localDt;
          actor.z += actor.dashDirZ * actor.dashSpeed * localDt;
        }
        if (moveDef.burstCount) {
          if (actor.stateTimer >= hitAt && actor.burstRemaining > 0) {
            actor.burstTimer -= localDt;
            if (actor.burstTimer <= 0) {
              executeActorComboHit(actor);
              actor.burstRemaining -= 1;
              actor.burstTimer = moveDef.burstGap || 0.06;
            }
          }
        } else if (!actor.hitApplied && actor.stateTimer >= hitAt) {
          actor.hitApplied = true;
          executeActorComboHit(actor);
        }
        if (actor.stateTimer >= actor.stateDuration) actor.actionState = 'IDLE';
      } else if (actor.actionState === 'CHARGE_RELEASE') {
        actor.stateTimer += localDt;
        var chDef = w.charge;
        passThrough = !!chDef.passThroughMobs;

        if (actor.stateTimer < actor.stateDuration * 0.65 && actor.dashSpeed > 0) {
          actor.x += actor.dashDirX * actor.dashSpeed * localDt;
          actor.z += actor.dashDirZ * actor.dashSpeed * localDt;
          if (w.id === 'melee_shield' && Math.floor(actor.stateTimer / 0.06) !== Math.floor((actor.stateTimer - localDt) / 0.06)) {
            spawnVfxMesh('spark', {
              x: actor.x - actor.dashDirX * 0.45 + (NS.utils.prng() - 0.5) * 0.5,
              y: 0.25,
              z: actor.z - actor.dashDirZ * 0.45 + (NS.utils.prng() - 0.5) * 0.5,
              vx: -actor.dashDirX * 1.8, vy: 2.2, vz: -actor.dashDirZ * 1.8,
              gravity: -9.5, color: 0xffd54f, radius: 0.16, life: 0.26
            });
          }

          // Sword & Shield stopOnFirstHit: halt immediately upon colliding with first enemy & burst forward cone!
          if (chDef.stopOnFirstHit && !actor.hitApplied) {
            for (var ci = 0; ci < NS.state.enemies.length; ci++) {
              var cen = NS.state.enemies[ci];
              if (cen.hp <= 0) continue;
              if (NS.utils.dist2D(actor.x, actor.z, cen.x, cen.z) <= actor.radius + cen.radius + 0.45) {
                actor.dashSpeed = 0;
                actor.hitApplied = true;
                executeActorChargeHit(actor);
                break;
              }
            }
          }
        }

        if (chDef.multiHits) {
          if (actor.stateTimer >= (chDef.hitAt || 0.07) && actor.multiHitsRemaining > 0) {
            actor.multiHitTimer -= localDt;
            if (actor.multiHitTimer <= 0) {
              executeActorChargeHit(actor);
              actor.multiHitsRemaining -= 1;
              actor.multiHitTimer = 0.075;
            }
          }
        } else if (!actor.hitApplied && actor.stateTimer >= (chDef.hitAt || 0.12)) {
          actor.hitApplied = true;
          executeActorChargeHit(actor);
        }
        if (actor.stateTimer >= actor.stateDuration) actor.actionState = 'IDLE';
      } else if (actor.actionState === 'SKILL2_CAST') {
        // Greatsword E 0.5s dodge-cancelable cast phase -> spiraling flame airflow -> superArmor vertical slam!
        var prevSpiralBucket = Math.floor(actor.stateTimer / 0.17);
        actor.stateTimer += localDt;
        if (Math.floor(actor.stateTimer / 0.17) > prevSpiralBucket) {
          spawnVfxMesh('flame_spiral', { x: actor.x, z: actor.z, life: 0.42 });
        }
        if (actor.stateTimer >= actor.stateDuration) {
          var sk2 = w.skill2;
          actor.actionState = 'SKILL2';
          actor.stateDuration = (sk2 && sk2.duration) || 0.56;
          actor.stateTimer = 0;
          actor.hitApplied = false;
          actor.superArmor = true;
          if (actor.isPlayer && NS.engine.audio) NS.engine.audio.playSkill({ weaponId: w.id, slot: 2 });
          if (actor.isPlayer && NS.engine.ui && sk2) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.5, z: actor.z }, sk2.name + '!', 'skill');
        }
      } else if (actor.actionState === 'SKILL1' || actor.actionState === 'SKILL2') {
        actor.stateTimer += localDt;
        var skDef = actor.activeSkillSlot === 1 ? w.skill1 : w.skill2;
        var skHitAt = (skDef && skDef.hitAt) || 0.16;
        if (actor.dashSpeed > 0 && actor.stateTimer < Math.max(skHitAt, actor.stateDuration * 0.7)) {
          actor.x += actor.dashDirX * actor.dashSpeed * localDt;
          actor.z += actor.dashDirZ * actor.dashSpeed * localDt;
        }
        if (!actor.hitApplied && actor.stateTimer >= skHitAt) {
          actor.hitApplied = true;
          executeActorSkillHit(actor, actor.activeSkillSlot);
        }
        if (actor.stateTimer >= actor.stateDuration) {
          actor.actionState = 'IDLE';
          actor.superArmor = false;
        }
      }
    }

    clampActorToArena(actor, passThrough);

    if (actor.rig) {
      actor.rig.group.position.set(actor.x, actor.y, actor.z);
      actor.rig.group.rotation.y = actor.facing;
      var poseName = actor.actionState;
      var normT = actor.stateDuration > 0 ? (actor.stateTimer / actor.stateDuration) : 0;
      if (actor.rig.setEffects) {
        actor.rig.setEffects({
          bastion: w.id === 'melee_shield' && actor.shieldHp > 0,
          frenzy: actor.frenzyTimer > 0,
          dualCrossbow: w.id === 'ranged_crossbow' && actor.overdriveTimer > 0,
          lightningBuff: w.id === 'ranged_magicbow' && actor.lightningBuffTimer > 0,
          shieldGlow: w.id === 'melee_shield' && (actor.actionState === 'CHARGE' || actor.actionState === 'CHARGE_RELEASE' || actor.actionState === 'SKILL1'),
          gsGlow: w.id === 'melee_greatsword' && (actor.actionState === 'CHARGE' || actor.actionState === 'SKILL2_CAST' || actor.actionState === 'SKILL2')
        });
      }
      actor.rig.updatePose(poseName, normT, localDt, {
        comboIdx: actor.activeComboIdx || 0,
        chargeRatio: actor.chargeRatio || 0
      });

      if (actor.actionState === 'CHARGE' || actor.actionState === 'SKILL2_CAST') {
        var rGlow = actor.actionState === 'SKILL2_CAST' ? normT : actor.chargeRatio;
        actor.rig.setAura(0.35 + rGlow * 0.55, 0.9 + rGlow * 0.45, actor.chargeNotifiedFull ? 0xffffff : w.accentHex);
      } else if (actor.shieldHp > 0) {
        actor.rig.setAura(0.55, 1.25, 0xffd54f);
      } else if (actor.frenzyTimer > 0) {
        actor.rig.setAura(0.58, 1.22, 0xff1744);
      } else if (actor.overdriveTimer > 0) {
        actor.rig.setAura(0.55, 1.2, 0xff9100);
      } else if (actor.lightningBuffTimer > 0) {
        actor.rig.setAura(0.62, 1.22, 0xe879f9);
      } else {
        actor.rig.setAura(0, 1, null);
      }
    }
  }

  function stepReviveInteraction(rescuer, downedActor, dt) {
    if (!rescuer || !downedActor || rescuer.downed || rescuer.spectating || !downedActor.downed || downedActor.spectating) return;
    var dist = NS.utils.dist2D(rescuer.x, rescuer.z, downedActor.x, downedActor.z);
    if (dist <= NS.config.REVIVE_RANGE) {
      var spdMult = 1 + ((rescuer.computedMods && rescuer.computedMods.reviveSpeedPct) || 0);
      downedActor.reviveProgress += dt * spdMult;
      if (downedActor.reviveProgress >= NS.config.REVIVE_HOLD_SEC) {
        restoreStandingRig(downedActor);
        downedActor.hp = Math.max(1, Math.round(downedActor.maxHp * 0.45));
        downedActor.invulnTimer = 1.5 + ((downedActor.computedMods && downedActor.computedMods.reviveInvulnSec) || 0);
        rescuer.stats.revives += 1;
        spawnVfxMesh('ring', { x: downedActor.x, z: downedActor.z, color: 0x4ade80, targetRadius: 2.8, life: 0.4 });
        if (NS.engine.net && NS.engine.net.isCoopActive()) {
          var targetIsHost = NS.engine.net.isHost() ? !!downedActor.isPlayer : !downedActor.isPlayer;
          NS.engine.net.broadcastReviveComplete(targetIsHost, downedActor.slot);
          if (NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
            NS.engine.net.pushStateSyncNow();
          }
        }
        if (NS.engine.audio) NS.engine.audio.playReviveComplete();
        if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: downedActor.x, y: 2.4, z: downedActor.z }, '救援成功!', 'heal');
      }
    } else {
      downedActor.reviveProgress = Math.max(0, downedActor.reviveProgress - dt * 0.5);
    }
  }

  function updateBoundingBoxes() {
    var THREE = window.THREE;
    if (!THREE) return;
    var actors = [NS.state.player, NS.state.partner];
    for (var a = 0; a < actors.length; a++) {
      var ac = actors[a];
      if (ac && ac.box3) {
        ac.box3.setFromCenterAndSize(new THREE.Vector3(ac.x, 0.95, ac.z), new THREE.Vector3(ac.radius * 2, 1.9, ac.radius * 2));
      }
    }
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (en.rig && en.box3) en.rig.getBoundingBox(en.box3);
    }
  }

  function step(dt) {
    var net = NS.engine.net;
    if (net && net.step) net.step(dt);

    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!p) return;
    var inp = NS.state.input;

    var coopActiveRun = !!(NS.state.run.active && NS.state.run.mode === 'coop' && net && net.isCoopActive());
    // Phase 3B: In online co-op combat, opening Build/Equip drawer does NOT pause shared combat!
    if (NS.state.uiPaused && !coopActiveRun) return;
    if (NS.state.mode === 'map' || NS.state.mode === 'reward' || NS.state.mode === 'summary') {
      if (_env && _env.update) _env.update(dt);
      return;
    }

    NS.state.tick += 1;
    NS.state.elapsedSec += dt;

    if (inp.attackHeld && !p.downed && !p.spectating) {
      inp.attackHoldSec += dt;
      if (inp.attackHoldSec >= NS.config.CHARGE_HOLD_SEC && (p.actionState === 'IDLE' || p.actionState === 'MOVE')) {
        var initAim = (inp.aimDragged || inp.activeDevice === 'keyboard')
          ? { x: inp.aimX, z: inp.aimZ }
          : NS.utils.yawToDir(p.facing);
        if (actorStartCharge(p, initAim)) {
          inp.isAiming = true;
          if (net && net.isCoopActive()) net.sendPlayerAction('charge_start', initAim);
        }
      }
    }

    var activeAimX = (inp.aimDragged || inp.activeDevice === 'keyboard') ? inp.aimX : Math.sin(p.facing);
    var activeAimZ = (inp.aimDragged || inp.activeDevice === 'keyboard') ? inp.aimZ : Math.cos(p.facing);

    // Phase 3C: Decay post-dodge shadow timer & Common T3 Dual Resonance dynamic buff
    if (p.postDodgeShadowTimer > 0) p.postDodgeShadowTimer = Math.max(0, p.postDodgeShadowTimer - dt);
    if (partner && partner.postDodgeShadowTimer > 0) partner.postDodgeShadowTimer = Math.max(0, partner.postDodgeShadowTimer - dt);
    if (NS.state.run && NS.state.run.resonanceTimer > 0) {
      NS.state.run.resonanceTimer = Math.max(0, NS.state.run.resonanceTimer - dt);
    }
    var curResActive = isDuoResonanceCurrentlyActive();
    if (p.computedMods && p.computedMods.resonancePct > 0 && (!!p.computedMods.resonanceActive !== curResActive)) {
      recomputeActorMods(p);
      if (partner) recomputeActorMods(partner);
    }

    stepActor(p, inp.moveX, inp.moveZ, activeAimX, activeAimZ, dt);

    if (net && net.ensureActorSlotsAndModes) net.ensureActorSlotsAndModes();

    if (partner) {
      if (partner.controlMode === 'remote') {
        // Real human teammate controls partner in BOTH Lobby & Dungeon; advance attack/skill timers & animations cleanly!
        stepActor(partner, 0, 0, Math.sin(partner.facing), Math.cos(partner.facing), dt);
        if (NS.state.run.active) {
          stepReviveInteraction(partner, p, dt);
          stepReviveInteraction(p, partner, dt);
        }
      } else if (NS.state.run.active) {
        if (NS.engine.ai) NS.engine.ai.step(dt, partner, p);
        stepActor(partner, partner.aiInput.moveX, partner.aiInput.moveZ, partner.aiInput.aimX, partner.aiInput.aimZ, dt);
        stepReviveInteraction(partner, p, dt);
        stepReviveInteraction(p, partner, dt);
      } else if (partner.rig) {
        partner.rig.updatePose('IDLE', 0, dt);
      }
    }

    // Update aim indicator (Greatsword 145° Cone / Shield Straight Line Rect / Crossbow Q 5m Throw / Ranged Range Ring)
    if (_aimIndicator) {
      var w = getWeapon(p.weaponId);
      var showChargeAim = p.actionState === 'CHARGE' && !p.downed;
      var showThrowAim = !p.downed && w.id === 'ranged_crossbow' && inp.skillAimActive && inp.skillAimSlot === 1;
      _aimIndicator.visible = showChargeAim || showThrowAim;
      if (_aimIndicator.visible) {
        _aimIndicator.position.set(p.x, 0, p.z);
        var isGsCharge = showChargeAim && w.id === 'melee_greatsword';
        var isShieldLine = showChargeAim && w.id === 'melee_shield';

        _aimArrow.visible = showChargeAim && !isGsCharge && !isShieldLine;
        if (_aimArrow.visible) {
          _aimArrow.rotation.y = p.facing;
          _aimArrow.scale.set(1, 1, 0.75 + p.chargeRatio * 0.65);
        }

        // Greatsword single 145° ground cone preview
        if (_aimCone) {
          _aimCone.visible = isGsCharge;
          if (isGsCharge) {
            _aimCone.rotation.y = p.facing;
            _lastAttackAlign.aimConeYaw = p.facing;
          }
        }

        // Sword & Shield straight rectangular charge track (ZERO cone!)
        if (_aimLineRect) {
          _aimLineRect.visible = isShieldLine;
          if (isShieldLine) {
            _aimLineRect.rotation.y = p.facing;
            _lastAttackAlign.aimLineYaw = p.facing;
          }
        }

        // Crossbow Q 5.0m throw landing preview ring
        if (_aimRing) {
          _aimRing.visible = showThrowAim;
          if (showThrowAim) {
            var tDist = inp.skillAimDragged
              ? NS.utils.clamp(inp.skillAimDist || 1.2, 1.2, NS.config.CROSSBOW_TURRET_MAX_THROW || 5.0)
              : (NS.config.CROSSBOW_TURRET_TAP_THROW || 1.2);
            var tDir = inp.skillAimDragged ? { x: inp.skillAimX, z: inp.skillAimZ } : NS.utils.yawToDir(p.facing);
            _aimRing.position.set(tDir.x * tDist, 0.06, tDir.z * tDist);
            _aimRing.scale.set(0.9, 0.9, 1);
          }
        }

        // Subtle ranged effective range circle OR Crossbow Q 5.0m throw radius ring
        if (_rangeCircle) {
          var showRange = (showChargeAim && w.role === 'ranged') || showThrowAim;
          _rangeCircle.visible = showRange;
          if (showRange) {
            var effRange = showThrowAim
              ? (NS.config.CROSSBOW_TURRET_MAX_THROW || 5.0)
              : (w.id === 'ranged_longbow'
                  ? NS.utils.lerp(w.charge.minRange, w.charge.maxRange, p.chargeRatio)
                  : (w.id === 'ranged_magicbow' ? (w.charge.range || 11.0) : (w.attackRange || 7.5)));
            _rangeCircle.scale.set(effRange, effRange, 1);
          }
        }
      }
    }

    // Update telegraphs
    for (var ti = NS.state.telegraphs.length - 1; ti >= 0; ti--) {
      var tg = NS.state.telegraphs[ti];
      tg.remaining -= dt;
      if (tg.remaining <= 0) {
        if (tg.mesh && _roomTracker) _roomTracker.release(tg.mesh);
        NS.state.telegraphs.splice(ti, 1);
        if (typeof tg.onResolve === 'function') tg.onResolve();
      }
    }

    // Update enemies
    for (var ei = NS.state.enemies.length - 1; ei >= 0; ei--) {
      var en = NS.state.enemies[ei];
      if (!en.isDummy && en.hp <= 0) {
        NS.state.enemies.splice(ei, 1);
        continue;
      }
      if (en.stunTimer > 0) {
        en.stunTimer = Math.max(0, en.stunTimer - dt);
        if (en.stunTimer <= 0) {
          en.vulnMult = 1.0;
          en.poise = en.maxPoise;
          if (en.rig) en.rig.setStunned(false);
        }
      }
      if (en.frozenTimer > 0) {
        en.frozenTimer = Math.max(0, en.frozenTimer - dt);
        if (en.frozenTimer <= 0) {
          en.frostVulnMult = 1.0;
          if (en.rig && en.rig.setFrozen) en.rig.setFrozen(false);
        }
      }
      if (en.arcaneMarkTimer > 0) {
        en.arcaneMarkTimer = Math.max(0, en.arcaneMarkTimer - dt);
        if (en.arcaneMarkTimer <= 0 && en.arcaneMarks > 0) {
          en.arcaneMarks = 0;
          if (en.rig && en.rig.setArcaneMarks) en.rig.setArcaneMarks(0);
        }
      }
      if (en.hitstunTimer > 0) en.hitstunTimer = Math.max(0, en.hitstunTimer - dt);
      if (en.shockVulnTimer > 0) {
        en.shockVulnTimer = Math.max(0, en.shockVulnTimer - dt);
        if (en.shockVulnTimer <= 0) en.shockVulnMult = 1.0;
      }
      if (en.armorShredTimer > 0) en.armorShredTimer = Math.max(0, en.armorShredTimer - dt);
      if (en.slowTimer > 0) en.slowTimer = Math.max(0, en.slowTimer - dt);
      if (en.tauntTimer > 0) {
        en.tauntTimer = Math.max(0, en.tauntTimer - dt);
        if (en.tauntTimer <= 0) en.tauntTargetId = null;
      }
      if (en.burnTimer > 0) {
        en.burnTimer = Math.max(0, en.burnTimer - dt);
        en.burnTickAccum += dt;
        if (en.burnTickAccum >= 0.75) {
          en.burnTickAccum = 0;
          if (!net || !net.isCoopActive() || net.isHost()) {
            applyDamageToEnemy(p, en, { dmg: 12, poise: 0, heavy: false, color: 0xff7043 });
          }
          if (!en.isDummy && en.hp <= 0) {
            NS.state.enemies.splice(ei, 1);
            continue;
          }
        }
      }
      // Toxic hazard pools also apply Poisoned status to enemies (STRICTLY skip playerOnly magma pools!)
      var enHazards = NS.state.hazards || [];
      for (var eh = 0; eh < enHazards.length; eh++) {
        var ehz = enHazards[eh];
        if (ehz.playerOnly || ehz.isLavaHazard) continue;
        if (ehz.dps > 0 && NS.utils.dist2D(en.x, en.z, ehz.x, ehz.z) <= ehz.radius) {
          en.poisonTimer = Math.max(en.poisonTimer || 0, 2.2);
        }
      }
      if (en.poisonTimer > 0) {
        en.poisonTimer = Math.max(0, en.poisonTimer - dt);
        en.poisonTickAccum = (en.poisonTickAccum || 0) + dt;
        if (en.poisonTickAccum >= 0.85) {
          en.poisonTickAccum = 0;
          if (!net || !net.isCoopActive() || net.isHost()) {
            applyDamageToEnemy(p, en, { dmg: 10, poise: 0, heavy: false, color: 0x84cc16 });
          }
          if (!en.isDummy && en.hp <= 0) {
            NS.state.enemies.splice(ei, 1);
            continue;
          }
        }
      }
      if (en.bleedTimer > 0) {
        en.bleedTimer = Math.max(0, en.bleedTimer - dt);
        en.bleedTickAccum = (en.bleedTickAccum || 0) + dt;
        if (en.bleedTickAccum >= 0.65) {
          en.bleedTickAccum = 0;
          if (!net || !net.isCoopActive() || net.isHost()) {
            applyDamageToEnemy(p, en, { dmg: Math.max(8, Math.round((en.bleedDps || 16) * 0.65)), poise: 0, heavy: false, color: 0xf43f5e });
          }
          if (!en.isDummy && en.hp <= 0) {
            NS.state.enemies.splice(ei, 1);
            continue;
          }
        }
      }

      if (!en.isDummy && (!coopActiveRun || (net && net.isHost()))) {
        var prevEnX = en.x;
        var prevEnZ = en.z;
        stepDungeonEnemy(en, dt);
        en.vx = dt > 0.0001 ? NS.utils.clamp((en.x - prevEnX) / dt, -18, 18) : 0;
        en.vz = dt > 0.0001 ? NS.utils.clamp((en.z - prevEnZ) / dt, -18, 18) : 0;
        if (en.hp <= 0) {
          NS.state.enemies.splice(ei, 1);
          continue;
        }
      } else if (!en.isDummy && coopActiveRun && net && net.isGuest() && en._netTarget) {
        // Phase 3B.3: Guest bounded dead-reckoning (<= 0.08s, obstacle-clamped) + exponential damping + shortest-angle turn!
        var nt = en._netTarget;
        var lead = NS.utils.clamp((NS.state.elapsedSec || 0) - nt.ts, 0, 0.08);
        var px = nt.x + (nt.vx || 0) * lead;
        var pz = nt.z + (nt.vz || 0) * lead;
        var clampedE = resolveCircleAgainstObstacles(px, pz, en.radius || 0.65);
        var edist = NS.utils.dist2D(en.x, en.z, clampedE.x, clampedE.z);
        var snapD = (NS.config && NS.config.COOP_LERP_SNAP_DIST) || 1.8;
        if (edist >= snapD) {
          en.x = clampedE.x;
          en.z = clampedE.z;
        } else if (edist > 0.005) {
          var eAlpha = 1 - Math.exp(-15 * dt);
          en.x = NS.utils.lerp(en.x, clampedE.x, eAlpha);
          en.z = NS.utils.lerp(en.z, clampedE.z, eAlpha);
        }
        var eyAlpha = 1 - Math.exp(-18 * dt);
        en.facing = NS.utils.lerpAngle(en.facing || 0, nt.yaw || 0, eyAlpha);
        if (en.stunTimer <= 0 && en.frozenTimer <= 0) {
          var spdSq = (nt.vx || 0) * (nt.vx || 0) + (nt.vz || 0) * (nt.vz || 0);
          en.aiState = (spdSq > 0.09 || edist > 0.08) ? 'CHASE' : 'IDLE';
        }
      }
    }

    // Soft separation push across 7-10 mobs so they surround without collapsing onto 1 point (HOST/Solo authoritative)
    if (!coopActiveRun || (net && net.isHost())) {
      applyEnemySoftSeparation(dt);
    }

    var liveBossForTether = null;
    var liveFurnaceCores = 0;
    for (var bti = 0; bti < NS.state.enemies.length; bti++) {
      var bCand = NS.state.enemies[bti];
      if (bCand.isBoss && bCand.hp > 0 && !liveBossForTether) liveBossForTether = bCand;
      if (bCand.defId === 'furnace_core' && bCand.hp > 0) liveFurnaceCores += 1;
    }
    if (liveBossForTether && liveBossForTether.defId === 'molten_colossus') {
      if (!coopActiveRun || (net && net.isHost())) {
        var nextOverheat = liveFurnaceCores > 0;
        if (liveBossForTether.hammerOverheated !== nextOverheat) {
          liveBossForTether.hammerOverheated = nextOverheat;
          if (coopActiveRun && net && net.isHost() && net.pushStateSyncNow) net.pushStateSyncNow();
        }
      }
      if (liveBossForTether.rig && liveBossForTether.rig.setOverheat) {
        liveBossForTether.rig.setOverheat(!!liveBossForTether.hammerOverheated);
      }
    }
    for (var ri = 0; ri < NS.state.enemies.length; ri++) {
      var ren = NS.state.enemies[ri];
      if (ren.rig) {
        ren.rig.group.position.set(ren.x, ren.y, ren.z);
        if (!ren.isDummy) ren.rig.group.rotation.y = ren.facing;
        if (ren.isTotem && ren.rig.setTetherTarget) {
          var targetBeamY = (ren.defId === 'furnace_core') ? 2.26 : 1.75;
          if (liveBossForTether) ren.rig.setTetherTarget(liveBossForTether.x, targetBeamY, liveBossForTether.z);
          else ren.rig.setTetherTarget(null);
        }
        if (ren.defId === 'furnace_core' && ren.rig.setHpRatio) {
          ren.rig.setHpRatio(ren.hp / Math.max(1, ren.maxHp));
        }
        if (ren.rig.setStatuses) {
          ren.rig.setStatuses({
            burning: ren.burnTimer > 0,
            poisoned: (ren.poisonTimer || 0) > 0,
            shocked: (ren.shockVulnTimer || 0) > 0,
            stunned: ren.stunTimer > 0
          });
        }
        ren.rig.update(dt, ren.aiState);
      }
    }

    // Wave / room clear check
    if (NS.state.run.active && NS.state.mode === 'dungeon' && NS.state.enemies.length === 0) {
      if (NS.state.run.waveQueue.length > 0) {
        var nextWave = NS.state.run.waveQueue.shift();
        NS.state.run.currentWave += 1;
        spawnWave(nextWave);
        if (NS.engine.ui) NS.engine.ui.showToast('第 ' + NS.state.run.currentWave + ' / ' + NS.state.run.totalWaves + ' 波怪潮來襲！');
      } else {
        onRoomCombatCleared();
      }
    }

    for (var gi = NS.state.groundRelics.length - 1; gi >= 0; gi--) {
      var gr = NS.state.groundRelics[gi];
      if (gr.mesh) gr.mesh.rotation.y += dt * 2.2;
    }

    // Update projectiles (including Option A tall-cover blocking, low-cover flyover & bouncing arrow synergy!)
    var arenaR = currentArenaRadius();
    for (var pi = NS.state.projectiles.length - 1; pi >= 0; pi--) {
      var proj = NS.state.projectiles[pi];
      var prevX = proj.firstStep ? proj.originX : proj.x;
      var prevZ = proj.firstStep ? proj.originZ : proj.z;
      proj.firstStep = false;
      var stepX = proj.vx * dt;
      var stepZ = proj.vz * dt;
      proj.x += stepX;
      proj.z += stepZ;
      proj.traveled += Math.sqrt(stepX * stepX + stepZ * stepZ);

      var pDist = Math.sqrt(proj.x * proj.x + proj.z * proj.z);
      if (!proj.isEnemy && pDist >= arenaR && proj.ricochet > 0) {
        proj.ricochet -= 1;
        var nx = proj.x / pDist;
        var nz = proj.z / pDist;
        var dot = proj.vx * nx + proj.vz * nz;
        proj.vx -= 2 * dot * nx;
        proj.vz -= 2 * dot * nz;
        proj.hitIds = {};
        if (proj.mesh) proj.mesh.rotation.y = NS.utils.dirToYaw(proj.vx, proj.vz);
      }

      if (proj.mesh) {
        proj.mesh.position.set(proj.x, 1.32, proj.z);
        if (proj.isVortexOrb) {
          proj.mesh.rotation.y += dt * 9.0;
        }
        if (proj.mesh.userData && proj.mesh.userData.windCone) {
          proj.mesh.userData.windCone.rotation.z += dt * 16.0;
        }
      }

      var alive = proj.traveled < proj.maxRange && pDist < arenaR + 2.5;
      var bloomVortex = false;

      // Option A Cover Rule: horizontal player & enemy projectiles are blocked by tall cover, fly over low cover!
      if (alive) {
        var coverHit = segmentHitsTallObstacle(prevX, prevZ, proj.x, proj.z, 0.08);
        if (coverHit) {
          proj.x = coverHit.hitX;
          proj.z = coverHit.hitZ;
          if (proj.mesh) proj.mesh.position.set(proj.x, 1.32, proj.z);
          spawnVfxMesh('spark', { x: coverHit.hitX, y: 1.28, z: coverHit.hitZ, color: proj.color || 0xfde047, radius: 0.24, life: 0.16 });
          if (proj.isVortexOrb) {
            var vLen = Math.sqrt(proj.vx * proj.vx + proj.vz * proj.vz) || 1;
            proj.x -= (proj.vx / vLen) * 0.45;
            proj.z -= (proj.vz / vLen) * 0.45;
            bloomVortex = true;
          }
          alive = false;
        }
      }
      if (alive) {
        if (proj.isEnemy) {
          var targets = [p, partner];
          for (var tk = 0; tk < targets.length; tk++) {
            var ac = targets[tk];
            if (!ac || ac.downed || ac.spectating) continue;
            if (NS.utils.dist2D(proj.x, proj.z, ac.x, ac.z) <= ac.radius + 0.36) {
              applyDamageToActor(ac, proj.dmg);
              alive = false;
              break;
            }
          }
        } else if (proj.isVortexOrb) {
          for (var vk = 0; vk < NS.state.enemies.length; vk++) {
            var ven = NS.state.enemies[vk];
            if (ven.hp <= 0) continue;
            if (NS.utils.dist2D(proj.x, proj.z, ven.x, ven.z) <= ven.radius + 0.75) {
              bloomVortex = true;
              alive = false;
              break;
            }
          }
        } else {
          var hitRadBonus = proj.isBouncingArrow ? 0.50 : 0.38;
          for (var k = 0; k < NS.state.enemies.length; k++) {
            var target = NS.state.enemies[k];
            if (target.hp <= 0 || proj.hitIds[target.id]) continue;
            if (NS.utils.dist2D(proj.x, proj.z, target.x, target.z) <= target.radius + hitRadBonus) {
              proj.hitIds[target.id] = true;
              applyDamageToEnemy(proj.owner || p, target, {
                dmg: proj.dmg,
                dmgMult: proj.dmgMult || 1.0,
                poise: proj.poise,
                heavy: proj.heavy,
                isCharge: proj.isCharge,
                isFullCharge: !!proj.isFullCharge,
                color: proj.color
              });
              // Crossbow T3-B 雙持傾瀉流: explosive bolt AoE blast!
              if (proj.isExplosiveBolt && proj.explosiveDmg > 0) {
                spawnVfxMesh('ring', { x: target.x, z: target.z, color: 0xff5722, targetRadius: 2.5, life: 0.28 });
                applyCircleAoE(proj.owner || p, target.x, target.z, 2.5, {
                  dmg: proj.explosiveDmg, poise: 10, burnSec: 2.0, color: 0xff5722
                });
              }

              // Magic Bow E: Vulnerable Chain Lightning triggers on hit (supports BOTH normal & charged bouncing arrows!)
              if (proj.carryChainLightning) {
                proj.carryChainLightning = false;
                triggerChainLightning(proj.owner || p, target);
              }

              // Magic Bow Charge: Bouncing Energy Arrow (auto-rotates arrowhead strictly to new velocity + Single-Target Solo Nova fallback!)
              if (proj.isBouncingArrow && proj.bouncesLeft > 0) {
                var nextTarget = null;
                var bestD = Infinity;
                for (var bi = 0; bi < NS.state.enemies.length; bi++) {
                  var cand = NS.state.enemies[bi];
                  if (cand.hp <= 0 || cand.id === target.id || proj.hitIds[cand.id]) continue;
                  var bd = NS.utils.dist2D(target.x, target.z, cand.x, cand.z);
                  if (bd <= proj.bounceRadius) {
                    var effScore = bd + (hasLineOfSight(target.x, target.z, cand.x, cand.z) ? 0 : 8.0);
                    if (effScore < bestD) {
                      bestD = effScore;
                      nextTarget = cand;
                    }
                  }
                }
                if (nextTarget) {
                  proj.bouncesLeft -= 1;
                  proj.dmg *= (proj.bounceDecay || 0.90);
                  proj.traveled = 0;
                  proj.originX = target.x;
                  proj.originZ = target.z;
                  proj.firstStep = true;
                  _lastAttackAlign.mbBounceCount += 1;
                  spawnVfxMesh('jagged_lightning', {
                    x1: target.x, y1: 1.25, z1: target.z,
                    x2: nextTarget.x, y2: 1.25, z2: nextTarget.z,
                    color: 0x38d9ff, coreColor: 0xe0f2fe,
                    segments: 5, thickness: 1.0, life: 0.28
                  });
                  spawnSparkSpray(target.x, 1.25, target.z, 4, {
                    type: 'crystal_shard', color: 0x67e8f9, speed: 4.2, upSpeed: 4.0, life: 0.34
                  });
                  var bdx = nextTarget.x - proj.x;
                  var bdz = nextTarget.z - proj.z;
                  var bLen = Math.sqrt(bdx * bdx + bdz * bdz) || 1;
                  proj.vx = (bdx / bLen) * proj.speed;
                  proj.vz = (bdz / bLen) * proj.speed;
                  var newYaw = NS.utils.dirToYaw(proj.vx, proj.vz);
                  if (proj.mesh) {
                    proj.mesh.rotation.y = newYaw;
                    _lastAttackAlign.mbBounceArrowYawErr = NS.utils.angleDiffDeg(proj.mesh.rotation.y, newYaw);
                  }
                  break;
                } else {
                  // Option A Single-Target / Boss Fallback: convert remaining bounces into Concentrated Solo Nova!
                  var unused = proj.bouncesLeft;
                  proj.bouncesLeft = 0;
                  var soloExtraDmg = proj.dmg * unused * (proj.soloBonusPerUnusedBounce || 0.30);
                  var soloExtraPoise = proj.poise * unused * 0.25;
                  _lastAttackAlign.mbSoloNovaCount += 1;
                  spawnVfxMesh('pillar', { x: target.x, z: target.z, color: 0x38d9ff, life: 0.34 });
                  spawnVfxMesh('ring', { x: target.x, z: target.z, color: 0xe879f9, targetRadius: 2.8, life: 0.34 });
                  if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: target.x, y: 2.7, z: target.z }, '聚能爆破 ×' + unused + '!', 'poise');
                  applyDamageToEnemy(proj.owner || p, target, {
                    dmg: soloExtraDmg,
                    poise: soloExtraPoise,
                    heavy: true,
                    isCharge: true,
                    color: 0xe879f9
                  });
                  alive = false;
                  break;
                }
              }

              proj.pierce -= 1;
              if (proj.pierce <= 0) {
                alive = false;
                break;
              }
            }
          }
        }
      }

      if (!alive && proj.isVortexOrb && proj.vortexOpts) {
        bloomVortex = true;
      }
      if (bloomVortex && proj.vortexOpts) {
        var vo = proj.vortexOpts;
        var vx = clampToArenaCoord(proj.x);
        var vz = clampToArenaCoord(proj.z);
        spawnVfxMesh('ring', { x: vx, z: vz, color: vo.color, targetRadius: vo.radius, life: 0.34 });
        spawnZoneSummon({
          owner: proj.owner || p,
          kind: 'vortex',
          x: vx,
          z: vz,
          radius: vo.radius,
          duration: vo.duration,
          pullSpeed: vo.pullSpeed,
          tickInterval: vo.tickInterval,
          tickDmg: vo.tickDmg,
          tickPoise: vo.tickPoise,
          color: vo.color
        });
      }

      if (!alive) {
        if (proj.mesh && _roomTracker) _roomTracker.release(proj.mesh);
        NS.state.projectiles.splice(pi, 1);
      }
    }

    // Update summons (turret_flight, turrets, vortex suction, starfall arrow rain, AoE zones)
    for (var si = NS.state.summons.length - 1; si >= 0; si--) {
      var sum = NS.state.summons[si];
      sum.timer -= dt;
      if (sum.kind === 'mortar_shell') {
        sum.elapsed += dt;
        var mu = NS.utils.clamp(sum.elapsed / Math.max(0.08, sum.flightSec), 0, 1);
        sum.x = NS.utils.lerp(sum.startX, sum.targetX, mu);
        sum.z = NS.utils.lerp(sum.startZ, sum.targetZ, mu);
        var mArcY = NS.utils.lerp(sum.startY, 0.24, mu) + 4 * sum.peakY * mu * (1 - mu);
        sum.y = mArcY;
        if (mArcY > (sum.maxPeakReached || 0)) sum.maxPeakReached = mArcY;
        if (sum.mesh) {
          sum.mesh.position.set(sum.x, mArcY, sum.z);
          sum.mesh.rotation.x += dt * 7.5;
          sum.mesh.rotation.y += dt * 5.2;
        }
        sum.sparkAccum = (sum.sparkAccum || 0) + dt;
        if (sum.sparkAccum >= 0.042 && mu < 0.96) {
          sum.sparkAccum = 0;
          spawnVfxMesh('lava_spark', {
            x: sum.x + (NS.utils.prng() - 0.5) * 0.18,
            y: mArcY,
            z: sum.z + (NS.utils.prng() - 0.5) * 0.18,
            vx: (NS.utils.prng() - 0.5) * 1.1,
            vy: 0.4 + NS.utils.prng() * 0.9,
            vz: (NS.utils.prng() - 0.5) * 1.1,
            gravity: -4.2,
            color: 0xff8a24,
            radius: 0.22,
            life: 0.26
          });
        }
        if (mu >= 1) {
          for (var msb = 0; msb < 5; msb++) {
            var ba = (msb / 5) * Math.PI * 2 + NS.utils.prng() * 0.5;
            spawnVfxMesh('lava_spark', {
              x: sum.targetX,
              y: 0.28,
              z: sum.targetZ,
              vx: Math.cos(ba) * (2.6 + NS.utils.prng() * 2.2),
              vy: 2.2 + NS.utils.prng() * 2.4,
              vz: Math.sin(ba) * (2.6 + NS.utils.prng() * 2.2),
              gravity: -9.5,
              color: 0xff6b1a,
              radius: 0.20,
              life: 0.34
            });
          }
          if (sum.mesh && _roomTracker) _roomTracker.release(sum.mesh);
          NS.state.summons.splice(si, 1);
          continue;
        }
      } else if (sum.kind === 'turret_flight') {
        sum.elapsed += dt;
        var u = NS.utils.clamp(sum.elapsed / Math.max(0.05, sum.flightSec), 0, 1);
        sum.x = NS.utils.lerp(sum.startX, sum.targetX, u);
        sum.z = NS.utils.lerp(sum.startZ, sum.targetZ, u);
        var arcY = 0.35 + 4 * 2.1 * u * (1 - u);
        if (sum.mesh) {
          sum.mesh.position.set(sum.x, arcY, sum.z);
          sum.mesh.rotation.x += dt * 10;
          sum.mesh.rotation.y += dt * 8;
        }
        sum.sparkAccum = (sum.sparkAccum || 0) + dt;
        if (sum.sparkAccum >= 0.045) {
          sum.sparkAccum = 0;
          spawnVfxMesh('lava_spark', {
            x: sum.x + (NS.utils.prng() - 0.5) * 0.14,
            y: arcY,
            z: sum.z + (NS.utils.prng() - 0.5) * 0.14,
            vx: (NS.utils.prng() - 0.5) * 0.9,
            vy: 0.6 + NS.utils.prng() * 0.8,
            vz: (NS.utils.prng() - 0.5) * 0.9,
            gravity: -4.5,
            color: 0xffb74d,
            radius: 0.16,
            life: 0.22
          });
        }
        if (u >= 1) {
          if (sum.mesh && _roomTracker) _roomTracker.release(sum.mesh);
          NS.state.summons.splice(si, 1);
          spawnTurretSummon(sum.owner, sum.targetX, sum.targetZ, sum.skillDef);
          spawnVfxMesh('gear_deploy', { x: sum.targetX, z: sum.targetZ, color: sum.skillDef.color || 0xffca28, startScale: 0.45, endScale: 1.55, life: 0.42 });
          continue;
        }
      } else if (sum.kind === 'turret') {
        sum.fireAccum -= dt;
        if (sum.gearRing) sum.gearRing.rotation.y += dt * 1.8;
        if (sum.recoil > 0) {
          sum.recoil = Math.max(0, sum.recoil - dt * 1.45);
          if (sum.recoilSlide) sum.recoilSlide.position.z = -sum.recoil;
        }
        var tEnemy = findAutoLockTarget(sum.x, sum.z, sum.range);
        if (tEnemy) {
          var ang = NS.utils.dirToYaw(tEnemy.x - sum.x, tEnemy.z - sum.z);
          var td = NS.utils.yawToDir(ang);
          if (sum.head) sum.head.rotation.y = ang;
          if (sum.fireAccum <= 0) {
            sum.fireAccum = sum.fireInterval;
            sum.recoil = 0.18;
            if (sum.recoilSlide) sum.recoilSlide.position.z = -sum.recoil;
            var tmX = sum.x + td.x * 0.68;
            var tmZ = sum.z + td.z * 0.68;
            // Phase 2.11: Fleeting star-cross muzzle flash + sculpted metallic bolt w/ short wake (ZERO laser tracer beams!)
            spawnVfxMesh('muzzle_flash', { x: tmX, y: 0.86, z: tmZ, facing: ang, color: 0xffb74d, scale: 0.78, life: 0.085 });
            spawnProjectile({
              owner: sum.owner || p,
              isCrossbowBolt: true,
              originX: sum.x,
              originZ: sum.z,
              x: tmX,
              z: tmZ,
              vx: td.x * 26,
              vz: td.z * 26,
              range: sum.range,
              dmg: sum.boltDmg,
              poise: sum.boltPoise,
              pierce: 1,
              color: 0xffb74d
            });
          }
        }
      } else if (sum.kind === 'zone' || sum.kind === 'vortex' || sum.kind === 'starfall') {
        if (sum.delayTimer > 0) {
          sum.delayTimer = Math.max(0, sum.delayTimer - dt);
          sum.timer += dt; // keep full active duration after sky-arrow delay
          continue;
        }
        sum.age = (sum.age || 0) + dt;
        if (sum.kind === 'vortex') {
          if (sum.vortexLayer1) sum.vortexLayer1.rotation.z += dt * 3.4;
          if (sum.vortexLayer2) sum.vortexLayer2.rotation.z -= dt * 5.2;
          if (sum.vortexLayer3) sum.vortexLayer3.rotation.z += dt * 7.4;
          if (sum.vortexCoreGlow) {
            var corePulse = 0.92 + Math.sin(sum.age * 11.0) * 0.14;
            sum.vortexCoreGlow.scale.set(corePulse, corePulse, corePulse);
          }
          if (sum.vortexStreams) {
            for (var vki = 0; vki < sum.vortexStreams.length; vki++) {
              var vr = sum.vortexStreams[vki];
              var cyc = (sum.age * 1.15 + vr.userData.phase) % 1.0;
              var curR = sum.radius * (0.98 - cyc * 0.84);
              var curAng = vr.userData.baseAng + sum.age * 5.4 + cyc * 2.8;
              vr.position.set(Math.cos(curAng) * curR, 0.22 + (1 - cyc) * 1.65, Math.sin(curAng) * curR);
              vr.rotation.set(Math.PI * 0.5 + 0.28, -curAng + 0.45, 0);
              var vSc = 0.52 + Math.sin(cyc * Math.PI) * 0.72;
              vr.scale.set(vSc, vSc * 1.2, 1);
            }
          }
        } else if (sum.kind === 'starfall') {
          if (sum.decalBase) sum.decalBase.rotation.z += dt * 0.65;
        } else if (sum.mesh) {
          if (sum.decalBase && !sum.burnSec) sum.decalBase.rotation.z += dt * 0.85;
        }
        if (sum.flameChildren) {
          for (var fci = 0; fci < sum.flameChildren.length; fci++) {
            var zfl = sum.flameChildren[fci];
            var pulseY = 0.78 + Math.sin(sum.age * 13.5 + zfl.userData.phase) * 0.30;
            var pulseW = 0.86 + Math.cos(sum.age * 10.0 + fci) * 0.16;
            zfl.scale.set(zfl.userData.baseW * pulseW, zfl.userData.baseH * pulseY, 1);
            zfl.position.y = (zfl.userData.baseH * pulseY) * 0.44;
          }
        }

        // Energy Vortex continuous suction pulling nearby enemies toward center!
        if (sum.kind === 'vortex' && sum.pullSpeed > 0) {
          for (var pi2 = 0; pi2 < NS.state.enemies.length; pi2++) {
            var pen = NS.state.enemies[pi2];
            if (pen.hp <= 0 || pen.isDummy) continue;
            var vdx = sum.x - pen.x;
            var vdz = sum.z - pen.z;
            var vd = Math.sqrt(vdx * vdx + vdz * vdz);
            if (vd > 0.35 && vd <= sum.radius + pen.radius) {
              var pullScale = pen.isBoss ? 0.32 : 1.0;
              var pullStep = Math.min(vd - 0.30, sum.pullSpeed * pullScale * dt);
              pen.x += (vdx / vd) * pullStep;
              pen.z += (vdz / vd) * pullStep;
              clampEnemyToArena(pen);
            }
          }
        }

        // Phase 2.11 Longbow E Starfall: Immediate staggered opening volley (5 arrows) + 4 per tick -> 12-16 dense strictly-downward arrows!
        if (sum.kind === 'starfall' && !sum.initialStarfallDone) {
          sum.initialStarfallDone = true;
          for (var fa0 = 0; fa0 < 5; fa0++) {
            var faAng0 = (fa0 / 5) * Math.PI * 2 + NS.utils.prng() * 0.5;
            var faRad0 = (0.18 + NS.utils.prng() * 0.68) * sum.radius;
            var landX0 = sum.x + Math.cos(faAng0) * faRad0;
            var landZ0 = sum.z + Math.sin(faAng0) * faRad0;
            var fallH0 = 4.8 + fa0 * 1.25 + NS.utils.prng() * 0.8;
            var avx0 = -5.4 - NS.utils.prng() * 1.4;
            var avy0 = -25.0;
            var avz0 = 2.0 + NS.utils.prng() * 1.2;
            var tDrop0 = (fallH0 - 0.62) / Math.abs(avy0);
            spawnVfxMesh('starfall_arrow', {
              x: landX0 - avx0 * tDrop0,
              y: fallH0,
              z: landZ0 - avz0 * tDrop0,
              vx: avx0,
              vy: avy0,
              vz: avz0,
              color: 0xffd54f,
              life: 0.78
            });
          }
        }

        sum.tickAccum -= dt;
        if (sum.tickAccum <= 0) {
          sum.tickAccum = sum.tickInterval;
          if (sum.kind === 'starfall') {
            for (var fa = 0; fa < 4; fa++) {
              var faAng = NS.utils.prng() * Math.PI * 2;
              var faRad = Math.sqrt(NS.utils.prng()) * sum.radius * 0.86;
              var landX = sum.x + Math.cos(faAng) * faRad;
              var landZ = sum.z + Math.sin(faAng) * faRad;
              var fallH = 6.2 + fa * 1.15 + NS.utils.prng() * 1.4;
              var avx = -5.6 - NS.utils.prng() * 1.4;
              var avy = -25.0;
              var avz = 2.0 + NS.utils.prng() * 1.2;
              var tDrop = (fallH - 0.62) / Math.abs(avy);
              spawnVfxMesh('starfall_arrow', {
                x: landX - avx * tDrop,
                y: fallH,
                z: landZ - avz * tDrop,
                vx: avx,
                vy: avy,
                vz: avz,
                color: 0xffd54f,
                life: 0.76
              });
            }
          }
          for (var zi = 0; zi < NS.state.enemies.length; zi++) {
            var zen = NS.state.enemies[zi];
            if (zen.hp <= 0) continue;
            if (NS.utils.dist2D(sum.x, sum.z, zen.x, zen.z) <= sum.radius + zen.radius) {
              var vOwner = sum.owner || p;
              var vMods = (vOwner && vOwner.computedMods) || createEmptyMods();
              var vShockSec = (sum.kind === 'vortex' && vMods.mbVortexLv > 0) ? 2.5 : 0;
              var vShockMult = (sum.kind === 'vortex' && vMods.mbVortexLv > 0) ? (1.20 + vMods.mbVortexLv * 0.06) : 1.0;
              applyDamageToEnemy(vOwner, zen, {
                dmg: sum.tickDmg,
                poise: sum.tickPoise,
                burnSec: sum.burnSec,
                slowSec: sum.slowSec,
                shockVulnSec: vShockSec,
                shockVulnMult: vShockMult,
                color: sum.color
              });
            }
          }
        }
      }
      if (sum.timer <= 0) {
        // Magic Bow T3-A 星陣漩渦流: end-of-vortex star-nova AoE burst!
        if (sum.kind === 'vortex') {
          var voOwner = sum.owner || p;
          var voMods = (voOwner && voOwner.computedMods) || createEmptyMods();
          if (voMods.mbVortexNovaDmg > 0) {
            spawnVfxMesh('ring', { x: sum.x, z: sum.z, color: 0xe879f9, targetRadius: sum.radius * 1.1, life: 0.40 });
            applyCircleAoE(voOwner, sum.x, sum.z, sum.radius * 1.05, {
              dmg: voMods.mbVortexNovaDmg, poise: 26, heavy: true, color: 0xe879f9
            });
          }
        }
        if (sum.mesh && _roomTracker) _roomTracker.release(sum.mesh);
        NS.state.summons.splice(si, 1);
      }
    }

    // Update transient 3D VFX (velocity + gravity + bounce + floor planting + rotation + safe fadeMats)
    for (var vi = NS.state.vfx.length - 1; vi >= 0; vi--) {
      var fx = NS.state.vfx[vi];
      fx.age += dt;
      var prog = NS.utils.clamp(fx.age / fx.life, 0, 1);
      var sc = NS.utils.lerp(fx.startScale, fx.endScale, prog);

      if (!fx.stuck) {
        if (fx.gravity) fx.vy += fx.gravity * dt;
        if (fx.vx) fx.mesh.position.x += fx.vx * dt;
        if (fx.vy) fx.mesh.position.y += fx.vy * dt;
        if (fx.vz) fx.mesh.position.z += fx.vz * dt;
        if (fx.rotX) fx.mesh.rotation.x += fx.rotX * dt;
        if (fx.rotY) fx.mesh.rotation.y += fx.rotY * dt;
        if (fx.rotZ) fx.mesh.rotation.z += fx.rotZ * dt;

        if (fx.onGroundBounce && fx.mesh.position.y < 0.14) {
          fx.mesh.position.y = 0.14;
          fx.vy = Math.abs(fx.vy) * 0.42;
          fx.vx *= 0.68;
          fx.vz *= 0.68;
        }
        if (fx.stickAtY !== null && fx.mesh.position.y <= fx.stickAtY) {
          fx.mesh.position.y = fx.stickAtY;
          fx.stuck = true;
          fx.vx = 0;
          fx.vy = 0;
          fx.vz = 0;
          if (fx.onLandBurst) {
            spawnVfxMesh('hit_flash_cross', { x: fx.mesh.position.x, y: 0.28, z: fx.mesh.position.z, color: fx.onLandBurst.color || 0xffd54f, scale: 0.56, life: 0.22 });
            spawnSparkSpray(fx.mesh.position.x, 0.22, fx.mesh.position.z, 2, { type: 'lava_spark', color: 0xffe082, speed: 2.2, upSpeed: 3.1, radius: 0.16, life: 0.30 });
            spawnVfxMesh('dust_puff', { x: fx.mesh.position.x, y: 0.18, z: fx.mesh.position.z, color: 0xd6d3d1, vy: 1.2, life: 0.32 });
            fx.onLandBurst = null;
          }
        }
      }

      if (fx.scaleMode === 'ring') {
        fx.mesh.scale.set(sc, sc, 1);
      } else if (fx.scaleMode === 'pillar') {
        fx.mesh.scale.set(1 + prog * 0.28, 1 + Math.sin(prog * Math.PI) * 0.16, 1 + prog * 0.28);
      } else if (fx.scaleMode === 'spiral') {
        var spSc = 1.0 - prog * 0.35;
        fx.mesh.scale.set(spSc, 1 + prog * 0.35, spSc);
      } else if (fx.scaleMode !== 'none') {
        fx.mesh.scale.set(sc, sc, sc);
      }

      var fadeAlpha = fx.type === 'starfall_arrow'
        ? (prog < 0.72 ? 1.0 : Math.max(0, (1 - prog) / 0.28))
        : (1 - prog);
      if (fx.fadeMats && fx.fadeMats.length > 0) {
        for (var fmi = 0; fmi < fx.fadeMats.length; fmi++) {
          if (fx.fadeMats[fmi].transparent) {
            var initOp = (fx.fadeInitials && fx.fadeInitials[fmi] !== undefined) ? fx.fadeInitials[fmi] : (fx.baseOpacity || 0.85);
            fx.fadeMats[fmi].opacity = fadeAlpha * initOp;
          }
        }
      }
      if (fx.age >= fx.life) {
        if (fx.mesh && _roomTracker) _roomTracker.release(fx.mesh);
        NS.state.vfx.splice(vi, 1);
      }
    }

    if (NS.state.run.active && NS.state.mode === 'noncombat') {
      var itgt = NS.state.run.roomInteractTarget;
      if (itgt && !itgt.resolved) {
        var iDist = NS.utils.dist2D(p.x, p.z, itgt.x, itgt.z);
        NS.state.run.activeInteractPrompt = (iDist <= (itgt.radius || 2.8)) ? itgt : null;
      } else {
        NS.state.run.activeInteractPrompt = null;
      }
      if (NS.state.run.portalOpen) {
        var pp = NS.state.run.portalPos;
        if (pp && NS.utils.dist2D(p.x, p.z, pp.x, pp.z) < 1.8) confirmNonCombatReady();
      }
    } else if (NS.state.run) {
      NS.state.run.activeInteractPrompt = null;
    }

    // Phase 4A: Advance timed lava vents (player-only damage + Host-authoritative sync) & temporary magma pool TTL cleanup!
    stepLavaVents(dt);
    var curHazards = NS.state.hazards || [];
    for (var hti = curHazards.length - 1; hti >= 0; hti--) {
      var hItem = curHazards[hti];
      if (hItem && hItem.ttl !== undefined) {
        hItem.ttl -= dt;
        if (hItem.ttl <= 0) {
          if (hItem.mesh && _roomTracker) _roomTracker.release(hItem.mesh);
          curHazards.splice(hti, 1);
        }
      }
    }

    if (_env && _env.update) _env.update(dt);
    updateBoundingBoxes();
  }

  function getAlignmentSnapshot() {
    var p = NS.state.player;
    return {
      playerFacing: p ? p.facing : 0,
      modelYaw: (p && p.rig) ? p.rig.group.rotation.y : 0,
      aimArrowYaw: _aimArrow ? _aimArrow.rotation.y : 0,
      aimConeYaw: _aimCone ? _aimCone.rotation.y : 0,
      aimLineYaw: _aimLineRect ? _aimLineRect.rotation.y : 0,
      aimConeVisible: !!(_aimCone && _aimCone.visible),
      aimLineVisible: !!(_aimLineRect && _aimLineRect.visible),
      aimArrowVisible: !!(_aimArrow && _aimArrow.visible),
      aimRingVisible: !!(_aimRing && _aimRing.visible),
      pose: (p && p.rig && p.rig.getPoseSnapshot) ? p.rig.getPoseSnapshot() : null,
      weaponAlign: (p && p.rig && p.rig.getWeaponAlignmentData) ? p.rig.getWeaponAlignmentData() : null,
      lastAttack: {
        actorYaw: _lastAttackAlign.actorYaw,
        vfxYaw: _lastAttackAlign.vfxYaw,
        vfxArcDeg: _lastAttackAlign.vfxArcDeg,
        gsChargeRingCount: _lastAttackAlign.gsChargeRingCount,
        gsLineLength: _lastAttackAlign.gsLineLength,
        gsLineWidth: _lastAttackAlign.gsLineWidth,
        shieldShockFired: _lastAttackAlign.shieldShockFired,
        dbBlinkGhosts: _lastAttackAlign.dbBlinkGhosts,
        dbCrossSlashCount: _lastAttackAlign.dbCrossSlashCount,
        lbSkyArrowCount: _lastAttackAlign.lbSkyArrowCount,
        cbTurretThrowDist: _lastAttackAlign.cbTurretThrowDist,
        mbBounceCount: _lastAttackAlign.mbBounceCount,
        mbBounceArrowYawErr: _lastAttackAlign.mbBounceArrowYawErr,
        mbSoloNovaCount: _lastAttackAlign.mbSoloNovaCount,
        mbChainJumps: _lastAttackAlign.mbChainJumps,
        vfx3dCounts: {
          shield: _lastAttackAlign.vfx3dCounts.shield,
          greatsword: _lastAttackAlign.vfx3dCounts.greatsword,
          dualblade: _lastAttackAlign.vfx3dCounts.dualblade,
          longbow: _lastAttackAlign.vfx3dCounts.longbow,
          crossbow: _lastAttackAlign.vfx3dCounts.crossbow,
          magicbow: _lastAttackAlign.vfx3dCounts.magicbow
        },
        cbLaserCount: _lastAttackAlign.cbLaserCount,
        starfallArrowDirY: _lastAttackAlign.starfallArrowDirY.slice(0),
        vfxAdditiveCount: _lastAttackAlign.vfxAdditiveCount,
        crescentSlashCount: _lastAttackAlign.crescentSlashCount || 0,
        remoteActionSyncCount: _lastAttackAlign.remoteActionSyncCount || 0,
        syncedTelegraphCount: _lastAttackAlign.syncedTelegraphCount || 0,
        mortarShellCount: _lastAttackAlign.mortarShellCount || 0,
        mortarShellPeakY: _lastAttackAlign.mortarShellPeakY || 0,
        syncedMortarShellCount: _lastAttackAlign.syncedMortarShellCount || 0,
        projectileYaw: _lastAttackAlign.projectileYaw,
        hitDirX: _lastAttackAlign.hitDirX,
        hitDirZ: _lastAttackAlign.hitDirZ
      },
      mortarShellCount: _lastAttackAlign.mortarShellCount || 0,
      mortarShellPeakY: _lastAttackAlign.mortarShellPeakY || 0,
      syncedMortarShellCount: _lastAttackAlign.syncedMortarShellCount || 0
    };
  }

  function registerCoopEventHandler(eventType, handlerFn) {
    if (eventType && typeof handlerFn === 'function') _coopHandlers[eventType] = handlerFn;
  }

  function triggerCoopEvent(eventType, payload) {
    NS.state.coopEvent = { active: true, type: eventType, timer: 0, payload: payload || null };
    if (_coopHandlers[eventType]) _coopHandlers[eventType](payload);
  }

  function getSnapshot() {
    var p = NS.state.player;
    var q = NS.utils.quantizePos;
    return {
      tick: NS.state.tick,
      prngStep: NS.state.prngStep,
      player: p ? { x: q(p.x), z: q(p.z), facing: q(p.facing), hp: p.hp, weaponId: p.weaponId, state: p.actionState } : null,
      enemies: NS.state.enemies.map(function (e) {
        return { id: e.id, x: q(e.x), z: q(e.z), hp: e.hp, poise: Math.round(e.poise), stun: q(e.stunTimer) };
      })
    };
  }

  function applySnapshot(snap) {
    if (!snap || !snap.enemies) return;
    var dq = NS.utils.dequantizePos;
    for (var i = 0; i < snap.enemies.length; i++) {
      var se = snap.enemies[i];
      var local = NS.state.enemies[i];
      if (local && local.id === se.id) {
        local.x = dq(se.x);
        local.z = dq(se.z);
        local.hp = se.hp;
        local.poise = se.poise;
        local.stunTimer = dq(se.stun);
      }
    }
  }

  function dispose() {
    cleanupCurrentRoom();
    if (_aimIndicator && _scene) {
      _scene.remove(_aimIndicator);
      NS.engine.rig.disposeObject3D(_aimIndicator);
      _aimIndicator = null;
    }
    if (NS.state.player && NS.state.player.rig) {
      if (_scene) _scene.remove(NS.state.player.rig.group);
      NS.state.player.rig.dispose();
    }
    if (NS.state.partner && NS.state.partner.rig) {
      if (_scene) _scene.remove(NS.state.partner.rig.group);
      NS.state.partner.rig.dispose();
    }
    NS.state.player = null;
    NS.state.partner = null;
  }

  function setPersistentIndicatorsVisible(vis) {
    if (!_aimIndicator) return;
    _aimIndicator.visible = !!vis;
    if (_aimArrow) _aimArrow.visible = !!vis;
    if (_aimCone) _aimCone.visible = !!vis;
    if (_aimLineRect) _aimLineRect.visible = !!vis;
    if (_aimRing) _aimRing.visible = !!vis;
    if (_rangeCircle) _rangeCircle.visible = !!vis;
  }

  function getActiveSceneInfo() {
    return {
      sceneVariant: (_env && _env.sceneVariant) || '',
      floorTexKey: (_env && _env.floorTexKey) || '',
      sceneFeatureTags: (_env && _env.sceneFeatureTags) ? Object.assign({}, _env.sceneFeatureTags) : {},
      portalState: (_env && _env.getPortalState) ? _env.getPortalState() : null
    };
  }
  function setPortalOpen(open, instant) {
    if (_env && _env.setPortalOpen) _env.setPortalOpen(!!open, !!instant);
  }

  NS.engine.combat = {
    init: init,
    resetLobbyArena: resetLobbyArena,
    returnToLobby: returnToLobby,
    startChapterRun: startChapterRun,
    startCoopRunFromHost: startCoopRunFromHost,
    enterMapNode: enterMapNode,
    onBothCoopPlayersReady: onBothCoopPlayersReady,
    finalizeRunSummary: finalizeRunSummary,
    handleRemoteInputAction: handleRemoteInputAction,
    applyAuthoritativeHitResult: applyAuthoritativeHitResult,
    applyAuthoritativeKillEvent: applyAuthoritativeKillEvent,
    applyAuthoritativeStateSync: applyAuthoritativeStateSync,
    applyAuthoritativeFullSync: applyAuthoritativeFullSync,
    applyNetworkTelegraph: applyNetworkTelegraph,
    restoreStandingRig: restoreStandingRig,
    retreatRun: retreatRun,
    grantSharedXp: grantSharedXp,
    forceLevelUp: forceLevelUp,
    promoteActorWeapon: promoteActorWeapon,
    pickClassChange: pickClassChange,
    pickUpgradeCard: pickUpgradeCard,
    pickStageCard: pickStageCard,
    rerollCurrentDraft: rerollCurrentDraft,
    resolveRelicReplace: resolveRelicReplace,
    dropRelicToGround: dropRelicToGround,
    salvageRelic: salvageRelic,
    pickupGroundRelic: pickupGroundRelic,
    buyShopItem: buyShopItem,
    chooseCampOption: chooseCampOption,
    chooseEventOption: chooseEventOption,
    openRoomInteractModal: openRoomInteractModal,
    closeRoomInteractModal: closeRoomInteractModal,
    confirmNonCombatReady: confirmNonCombatReady,
    debugJumpRoom: debugJumpRoom,
    triggerEventAmbushVisual: triggerEventAmbushVisual,
    stepLavaVents: stepLavaVents,
    spawnTemporaryLavaPool: spawnTemporaryLavaPool,
    spawnMortarShell: spawnMortarShell,
    accelerateRoomLavaVents: accelerateRoomLavaVents,
    getActiveSceneInfo: getActiveSceneInfo,
    setPortalOpen: setPortalOpen,
    debugGrantGoldAndRelic: debugGrantGoldAndRelic,
    debugSpawnTestMobs: debugSpawnTestMobs,
    switchWeapon: switchWeapon,
    syncPartnerRoleWithPlayer: syncPartnerRoleWithPlayer,
    updateAppearance: updateAppearance,
    syncMetaToActors: syncMetaToActors,
    recomputeActorMods: recomputeActorMods,
    step: step,
    onAttackDown: onAttackDown,
    onAttackRelease: onAttackRelease,
    onDodge: onDodge,
    onSkill: onSkill,
    onPotion: onPotion,
    actorComboAttack: actorComboAttack,
    actorStartCharge: actorStartCharge,
    actorReleaseCharge: actorReleaseCharge,
    actorDodge: actorDodge,
    actorCastSkill: actorCastSkill,
    actorUsePotion: actorUsePotion,
    addPotionChargeByKill: addPotionChargeByKill,
    applySelfTestDamage: applySelfTestDamage,
    setShowColliders: setShowColliders,
    setPersistentIndicatorsVisible: setPersistentIndicatorsVisible,
    resolveCircleAgainstObstacles: resolveCircleAgainstObstacles,
    findClearPosition: findClearPosition,
    getMaxObstaclePenetration: getMaxObstaclePenetration,
    segmentHitsTallObstacle: segmentHitsTallObstacle,
    hasLineOfSight: hasLineOfSight,
    steerMoveDir: steerMoveDir,
    spawnProjectile: spawnProjectile,
    spawnVfxMesh: spawnVfxMesh,
    spawnZoneSummon: spawnZoneSummon,
    spawnTurretSummon: spawnTurretSummon,
    triggerChainLightning: triggerChainLightning,
    spawnEnemyFromDef: spawnEnemyFromDef,
    applyDamageToEnemy: applyDamageToEnemy,
    applyDamageToActor: applyDamageToActor,
    startBossChannel: startBossChannel,
    startBossPhase2Transition: startBossPhase2Transition,
    spawnBossSaplingTotems: spawnBossSaplingTotems,
    computeMagicBowTargetPos: computeMagicBowTargetPos,
    getAlignmentSnapshot: getAlignmentSnapshot,
    registerCoopEventHandler: registerCoopEventHandler,
    triggerCoopEvent: triggerCoopEvent,
    getSnapshot: getSnapshot,
    applySnapshot: applySnapshot,
    dispose: dispose
  };
})();
