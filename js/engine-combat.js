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
  var _aimArrowMat = null;
  var _aimArrowCoreMat = null;
  var _aimCone = null;
  var _aimLineRect = null;
  var _aimRing = null;
  var _aimTargetRing = null;
  var _aimTargetRingOuter = null;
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
      mbStormLv: 0,
      // Phase 4B Void Sanctum Relic mods
      dodgeSkillCdrSec: 0,
      dodgeNextVulnSec: 0,
      voidShieldIntervalSec: 0,
      voidShieldDrPct: 0,
      voidShieldKnockbackR: 0,
      prismBounceCd: 0,
      prismBounceDmgPct: 0,
      prismBounceRange: 0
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
      // Phase 6.2: Apply 2P's own synced meta talent snapshot on Host authoritative combat calculations!
      var peerResonance = isDuoResonanceCurrentlyActive();
      if (actor._peerMetaSnapshot) {
        var peerMetaB = NS.data.meta.computeMetaBonuses(actor._peerMetaSnapshot, actor.weaponId, {
          resonanceActive: peerResonance
        });
        var pmKeys = Object.keys(peerMetaB);
        for (var pmi = 0; pmi < pmKeys.length; pmi++) {
          var pmk = pmKeys[pmi];
          var pmv = peerMetaB[pmk];
          if (typeof pmv === 'number') {
            if (pmk === 'cbTurretMaxCount') mods[pmk] = Math.max(mods[pmk] || 1, pmv);
            else mods[pmk] = (mods[pmk] || 0) + pmv;
          } else {
            mods[pmk] = pmv;
          }
        }
      }
      // Common T3 Dual Resonance buffs BOTH teammates when within <= 8m or after poise/elemental combo!
      var pMetaB = NS.data.meta.computeMetaBonuses(NS.state.meta, NS.state.player ? NS.state.player.weaponId : 'melee_shield', {
        resonanceActive: peerResonance
      });
      if (pMetaB.resonanceActive && pMetaB.resonancePct > 0 && !mods.resonanceActive) {
        mods.resonanceActive = true;
        mods.resonancePct = Math.max(mods.resonancePct || 0, pMetaB.resonancePct);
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
    if (actor.fallbackMaxHpPct > 0) {
      mods.hpPct = (mods.hpPct || 0) + actor.fallbackMaxHpPct;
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
      postDodgeCritBonusTimer: 0,
      postDodgeShadowTimer: 0,
      healAccumulator: 0,
      _peerMetaSnapshot: null,
      dodgeNextVulnBuff: 0,
      voidShieldCd: 0,
      voidCloakReady: false,
      prismBounceCdTimer: 0,
      voidErosionTimer: 0,
      voidErosionTickAccum: 0,
      voidErosionVfxAccum: 0,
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

    // Phase 5.1 Crisp Ground Aim Guide Line (Warm Gold in AUTO mode / Sharp Cold Silver in MANUAL mode, strictly aligned along +Z)
    var arrowMat = new THREE.MeshBasicMaterial({
      color: 0xf5c542,
      transparent: true,
      opacity: 0.90,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var arrowCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff8dc,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    // Unit-length beam [z: 0..1] scaled smoothly in Z to target distance or weapon guide reach!
    var shaftGeo = new THREE.PlaneGeometry(0.18, 1.0);
    shaftGeo.translate(0, 0.5, 0);
    var shaft = new THREE.Mesh(shaftGeo, arrowMat);
    shaft.rotation.x = Math.PI * 0.5;
    shaft.position.set(0, 0.062, 0.55);
    var coreGeo = new THREE.PlaneGeometry(0.065, 1.0);
    coreGeo.translate(0, 0.5, 0);
    var coreBeam = new THREE.Mesh(coreGeo, arrowCoreMat);
    coreBeam.rotation.x = Math.PI * 0.5;
    coreBeam.position.set(0, 0.068, 0.55);
    var head = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.54, 3), arrowMat);
    head.rotation.x = Math.PI * 0.5;
    head.position.set(0, 0.072, 1.55);
    var arrow = new THREE.Group();
    arrow.add(shaft, coreBeam, head);
    arrow.userData = { shaft: shaft, coreBeam: coreBeam, head: head };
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

    // Phase 5.1 Shared Cached Target Lock Ring (placed under locked enemy's feet in AUTO / magnetized aim; zero per-room leak!)
    var lockGroup = new THREE.Group();
    lockGroup.name = 'aimTargetLockRing';
    lockGroup.visible = false;
    var lockOuterMat = new THREE.MeshBasicMaterial({
      color: 0xf5c542,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var lockInnerMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var lockOuter = new THREE.Mesh(new THREE.RingGeometry(0.86, 1.04, 32), lockOuterMat);
    lockOuter.rotation.x = -Math.PI * 0.5;
    lockOuter.position.y = 0.075;
    var lockInner = new THREE.Mesh(new THREE.RingGeometry(0.54, 0.66, 24), lockInnerMat);
    lockInner.rotation.x = -Math.PI * 0.5;
    lockInner.position.y = 0.072;
    // 4 subtle cardinal reticle ticks on outer ring
    var tickGeo = new THREE.PlaneGeometry(0.10, 0.30);
    for (var tk = 0; tk < 4; tk++) {
      var ta = (tk * Math.PI) * 0.5;
      var tick = new THREE.Mesh(tickGeo, lockOuterMat);
      tick.rotation.x = -Math.PI * 0.5;
      tick.rotation.z = -ta;
      tick.position.set(Math.sin(ta) * 1.12, 0.078, Math.cos(ta) * 1.12);
      lockGroup.add(tick);
    }
    lockGroup.add(lockOuter, lockInner);
    _scene.add(lockGroup);

    _aimIndicator = group;
    _aimArrow = arrow;
    _aimArrowMat = arrowMat;
    _aimArrowCoreMat = arrowCoreMat;
    _aimCone = coneGroup;
    _aimLineRect = lineRectGroup;
    _aimRing = ring;
    _aimTargetRing = lockGroup;
    _aimTargetRingOuter = lockOuter;
    _rangeCircle = rangeRing;
    _scene.add(group);
  }

  function currentArenaRadius() {
    return NS.state.run.active ? NS.config.DUNGEON_ARENA_RADIUS : NS.config.ARENA_RADIUS;
  }

  // ==================== 1:1 SOLID OBSTACLE PHYSICS, OPTION A COVER & TANGENT STEERING ====================

  // Phase 4B.3 Canonical 1:1 Obstacle Normalizer (eliminates shape:'circle'/kind:'box'/r/hx schema mismatches forever!)
  function normalizeObstacles(list) {
    var src = Array.isArray(list) ? list : [];
    var out = [];
    for (var i = 0; i < src.length; i++) {
      var o = src[i];
      if (!o) continue;
      var sh = o.shape || o.kind;
      if (sh === 'circle') sh = 'cylinder';
      o.shape = sh;
      o.cover = o.cover || o.heightClass || 'tall';
      if (o.shape === 'cylinder') {
        o.radius = (o.radius !== undefined) ? o.radius : (o.r !== undefined ? o.r : 0.85);
        o.cx = o.cx !== undefined ? o.cx : (o.x || 0);
        o.cz = o.cz !== undefined ? o.cz : (o.z || 0);
        if (o.maxY === undefined) o.maxY = o.topY || (o.cover === 'tall' ? 3.2 : 0.85);
        out.push(o);
      } else if (o.shape === 'box') {
        o.cx = o.cx !== undefined ? o.cx : (o.x || 0);
        o.cz = o.cz !== undefined ? o.cz : (o.z || 0);
        var hx = o.halfX !== undefined ? o.halfX : (o.hx !== undefined ? o.hx : ((o.maxX !== undefined && o.minX !== undefined) ? (o.maxX - o.minX) * 0.5 : 0.7));
        var hz = o.halfZ !== undefined ? o.halfZ : (o.hz !== undefined ? o.hz : ((o.maxZ !== undefined && o.minZ !== undefined) ? (o.maxZ - o.minZ) * 0.5 : 0.7));
        if (o.minX === undefined || o.maxX === undefined || o.minZ === undefined || o.maxZ === undefined) {
          var rotY = o.rotY || 0;
          var cR = Math.abs(Math.cos(rotY)), sR = Math.abs(Math.sin(rotY));
          var effHx = cR * hx + sR * hz;
          var effHz = sR * hx + cR * hz;
          o.minX = o.cx - effHx;
          o.maxX = o.cx + effHx;
          o.minZ = o.cz - effHz;
          o.maxZ = o.cz + effHz;
          o.halfX = effHx;
          o.halfZ = effHz;
        } else {
          o.halfX = (o.maxX - o.minX) * 0.5;
          o.halfZ = (o.maxZ - o.minZ) * 0.5;
        }
        if (o.minY === undefined) o.minY = 0;
        if (o.maxY === undefined) o.maxY = o.topY || (o.cover === 'tall' ? 3.2 : 1.0);
        out.push(o);
      }
    }
    return out;
  }

  // Phase 4B.3 Dynamic Boss Mechanism Colliders (furnace_core / void_crystal): solid 1:1 while alive, flat & walkable the instant destroyed (Host & Guest 100% synced!)
  function syncDynamicTotemObstacles(pushOverlappingActors) {
    var obstacles = NS.state.obstacles || [];
    var liveTotems = {};
    var pedActive = [false, false];
    var enemies = NS.state.enemies || [];
    for (var i = 0; i < enemies.length; i++) {
      var en = enemies[i];
      if (!en || en.hp <= 0) continue;
      if (en.defId === 'furnace_core' || en.defId === 'void_crystal') {
        liveTotems[en.id] = en;
        if (en.x < 0) pedActive[0] = true;
        else pedActive[1] = true;
      }
    }
    var changed = false;
    var existingById = {};
    for (var oi = obstacles.length - 1; oi >= 0; oi--) {
      var obs = obstacles[oi];
      if (obs && obs.isDynamicTotem) {
        var liveEn = liveTotems[obs.enemyId];
        if (!liveEn) {
          obstacles.splice(oi, 1);
          changed = true;
        } else {
          obs.cx = liveEn.x;
          obs.cz = liveEn.z;
          existingById[obs.enemyId] = obs;
        }
      }
    }
    var liveKeys = Object.keys(liveTotems);
    for (var li = 0; li < liveKeys.length; li++) {
      var tid = liveKeys[li];
      if (!existingById[tid]) {
        var ten = liveTotems[tid];
        obstacles.push({
          id: 'dyn_totem_' + ten.id,
          shape: 'cylinder',
          cover: 'tall',
          cx: ten.x,
          cz: ten.z,
          radius: 1.24,
          minY: 0,
          maxY: 3.15,
          isDynamicTotem: true,
          enemyId: ten.id
        });
        changed = true;
      }
    }
    if (_env && _env.setCorePedestalActive) {
      _env.setCorePedestalActive(0, pedActive[0]);
      _env.setCorePedestalActive(1, pedActive[1]);
    }
    if (changed) {
      if (pushOverlappingActors) {
        if (NS.state.player) clampActorToArena(NS.state.player, true);
        if (NS.state.partner) clampActorToArena(NS.state.partner, true);
      }
      if (NS.state.debug && NS.state.debug.showColliders) rebuildColliderHelpers();
    }
    return changed;
  }

  function resolveCircleAgainstObstacles(x, z, radius, ignoreEnemyId) {
    var obstacles = NS.state.obstacles || [];
    var r = radius || 0.55;
    var maxArenaR = currentArenaRadius() - r;

    for (var pass = 0; pass < 3; pass++) {
      for (var i = 0; i < obstacles.length; i++) {
        var obs = obstacles[i];
        if (ignoreEnemyId && obs.enemyId === ignoreEnemyId) continue;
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

  function raycastTallObstacleDist(ox, oz, dx, dz, maxLen) {
    var len = maxLen || 13.4;
    var hit = segmentHitsTallObstacle(ox, oz, ox + dx * len, oz + dz * len, 0.06);
    if (!hit) return len;
    return Math.max(0.6, hit.t * len);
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

  var _enemyMeshRegistry = {};

  function getDeadEnemyMap() {
    if (!NS.state.run) return {};
    if (!NS.state.run.deadEnemyIds || typeof NS.state.run.deadEnemyIds !== 'object') {
      NS.state.run.deadEnemyIds = {};
    }
    return NS.state.run.deadEnemyIds;
  }

  function despawnEnemyVisual(enemy, enemyIdOverride) {
    var eid = enemyIdOverride || (enemy && enemy.id) || '';
    if (eid && (!enemy || !enemy.isDummy)) {
      getDeadEnemyMap()[eid] = true;
    }
    if (enemy && enemy.rig) {
      try {
        if (_scene && enemy.rig.group && enemy.rig.group.parent === _scene) {
          _scene.remove(enemy.rig.group);
        }
        if (typeof enemy.rig.dispose === 'function') enemy.rig.dispose();
      } catch (_eD) {}
      enemy.rig = null;
    }
    if (eid && _enemyMeshRegistry[eid]) {
      var regRig = _enemyMeshRegistry[eid];
      try {
        if (_scene && regRig.group && regRig.group.parent === _scene) {
          _scene.remove(regRig.group);
        }
        if (typeof regRig.dispose === 'function') regRig.dispose();
      } catch (_eR) {}
      delete _enemyMeshRegistry[eid];
    }
    // Remove any telegraph owned by this dead enemy
    if (eid && Array.isArray(NS.state.telegraphs)) {
      for (var ti = NS.state.telegraphs.length - 1; ti >= 0; ti--) {
        var tg = NS.state.telegraphs[ti];
        if (tg && tg.ownerId === eid) {
          if (tg.mesh && _roomTracker) _roomTracker.release(tg.mesh);
          NS.state.telegraphs.splice(ti, 1);
        }
      }
    }
  }

  function reconcileSceneEnemyMeshes() {
    var aliveMap = {};
    var enemies = NS.state.enemies || [];
    for (var i = 0; i < enemies.length; i++) {
      var en = enemies[i];
      if (en && (en.isDummy || en.hp > 0)) {
        aliveMap[en.id] = en;
      }
    }
    // 1. Clean registry entries not in aliveMap
    var regKeys = Object.keys(_enemyMeshRegistry);
    for (var rk = 0; rk < regKeys.length; rk++) {
      var rKey = regKeys[rk];
      if (!aliveMap[rKey]) {
        despawnEnemyVisual(null, rKey);
      }
    }
    // 2. Direct Three.js scene sweep for any orphan enemy rig group not in aliveMap
    if (_scene && Array.isArray(_scene.children)) {
      for (var ci = _scene.children.length - 1; ci >= 0; ci--) {
        var ch = _scene.children[ci];
        if (ch && ch.userData && ch.userData._isEnemyRig && !ch.userData._isDummyRig) {
          var cid = ch.userData._enemyId || '';
          if (!cid || !aliveMap[cid]) {
            _scene.remove(ch);
            if (cid && _enemyMeshRegistry[cid]) {
              try { _enemyMeshRegistry[cid].dispose(); } catch (_eSw) {}
              delete _enemyMeshRegistry[cid];
            }
          }
        }
      }
    }
  }

  function getSceneEnemyMeshCount() {
    var cnt = 0;
    if (_scene && Array.isArray(_scene.children)) {
      for (var ci = 0; ci < _scene.children.length; ci++) {
        var ch = _scene.children[ci];
        if (ch && ch.userData && ch.userData._isEnemyRig && !ch.userData._isDummyRig) {
          cnt += 1;
        }
      }
    }
    return cnt;
  }

  function cleanupCurrentRoom() {
    setShowColliders(false);
    var curEnemies = NS.state.enemies || [];
    for (var ce = curEnemies.length - 1; ce >= 0; ce--) {
      if (curEnemies[ce] && curEnemies[ce].rig) {
        try { curEnemies[ce].rig.dispose(); } catch (_eC) {}
        curEnemies[ce].rig = null;
      }
    }
    var regK = Object.keys(_enemyMeshRegistry);
    for (var rk = 0; rk < regK.length; rk++) {
      try { if (_enemyMeshRegistry[regK[rk]]) _enemyMeshRegistry[regK[rk]].dispose(); } catch (_eC2) {}
    }
    _enemyMeshRegistry = {};
    if (NS.state.run) NS.state.run.deadEnemyIds = {};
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
      var isRectTrap = (tType === 'steam_jet' || tType === 'radial_channel' || tType === 'astral_beam' || tType === 'void_radial_channel' || tType === 'ch3_void_fissure' || tType === 'ch3_obelisk_tether');
      var isSweepTrap = (tType === 'ch3_orrery_sweep');
      var isRingTrap = (tType === 'ch3_spire_ripple');
      var shape = s.shape || (isRingTrap ? 'ring' : (isSweepTrap ? 'sweep' : (isRectTrap ? 'rect' : 'circle')));
      var vis = NS.engine.rig.createLavaVentVisual(THREE, _roomTracker, s.x, s.z, s.r || 2.15, s);
      _scene.add(vis.group);
      var hasGrp = (s.syncGroup !== undefined);
      var initCd = hasGrp
        ? (s.syncGroup === 0 ? 1.8 : 5.2)
        : (2.4 + i * 1.35 + NS.utils.prng() * 1.1);
      var cdDur = hasGrp ? 4.4 : (4.8 + (i % 2) * 1.1);
      var defLen = (tType === 'steam_jet') ? 9.6 : ((tType === 'astral_beam') ? 10.2 : (isSweepTrap ? 10.6 : ((tType === 'radial_channel' || tType === 'void_radial_channel') ? 8.4 : 0)));
      var defWid = (tType === 'steam_jet') ? 2.2 : ((tType === 'astral_beam') ? 1.85 : (tType === 'ch3_obelisk_tether' ? 1.15 : (isSweepTrap ? 1.35 : ((tType === 'radial_channel' || tType === 'void_radial_channel') ? 1.85 : 0))));
      var isVoidTrap = (
        tType === 'void_rift_vent' || tType === 'void_surge' || tType === 'astral_pulse' || tType === 'astral_beam' || tType === 'void_radial_channel' ||
        tType === 'ch3_constellation_strike' || tType === 'ch3_void_fissure' || tType === 'ch3_obelisk_tether' ||
        tType === 'ch3_orrery_sweep' || tType === 'ch3_spire_ripple' || tType === 'ch3_sanctum_sigil'
      );
      var warnSec = isSweepTrap ? 1.5 : ((tType === 'steam_jet') ? 1.7 : ((tType === 'astral_beam') ? 1.85 : 2.0));
      var eruptSec = isSweepTrap ? 2.6 : (isRingTrap ? 2.2 : ((tType === 'steam_jet' || tType === 'astral_beam' || tType === 'ch3_obelisk_tether') ? 1.45 : 1.2));
      NS.state.lavaVents.push({
        id: 'lv_' + i,
        trapType: tType,
        isVoidTrap: isVoidTrap,
        shape: shape,
        x: s.x,
        z: s.z,
        radius: s.r || 2.15,
        length: s.length || defLen,
        width: s.width || defWid,
        facing: s.facing || 0,
        sweepDelta: s.sweepDelta || 1.25,
        innerR: s.innerR || 2.65,
        outerR: s.outerR || 11.2,
        bandHalfW: s.bandHalfW || 0.78,
        tetherNodes: s.tetherNodes || null,
        obeliskIndices: s.obeliskIndices || null,
        towerIndex: s.towerIndex,
        towerX: s.towerX,
        towerZ: s.towerZ,
        dynamicAimPlayer: !!s.dynamicAimPlayer,
        turretIndex: s.turretIndex,
        sigilSlots: s.sigilSlots || null,
        syncGroup: s.syncGroup,
        phase: 'idle', // 'idle' | 'warn' | 'erupt'
        timer: initCd,
        phaseDur: initCd,
        warnDur: warnSec,
        eruptDur: eruptSec,
        cooldownDur: cdDur,
        tickAccum: 0,
        dmgPerTick: (tType === 'steam_jet' || isSweepTrap) ? 20 : 22,
        visual: vis
      });
    }
  }

  function isActorInsideCh2Trap(v, ac) {
    if (!v || !ac) return false;
    var prog = 1 - NS.utils.clamp((v.timer || 0) / Math.max(0.05, v.phaseDur || 1), 0, 1);
    if (v.shape === 'ring') {
      var curR = (v.innerR || 2.65) + prog * ((v.outerR || 11.2) - (v.innerR || 2.65));
      var dRing = NS.utils.dist2D(ac.x, ac.z, v.x, v.z);
      return Math.abs(dRing - curR) <= (v.bandHalfW || 0.78) + (ac.radius || 0.5) * 0.5;
    }
    if (v.shape === 'sweep') {
      var curAng = (v.facing || 0) + prog * (v.sweepDelta || 1.25);
      var sDir = NS.utils.yawToDir(curAng);
      var srx = ac.x - v.x;
      var srz = ac.z - v.z;
      var sAlong = srx * sDir.x + srz * sDir.z;
      var sPerp = Math.abs(srx * (-sDir.z) + srz * sDir.x);
      return sAlong >= 1.1 && sAlong <= (v.length || 10.6) + (ac.radius || 0.5) && sPerp <= (v.width || 1.35) * 0.5 + (ac.radius || 0.5) * 0.65;
    }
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

  // Phase 4B.3 Immediate Full-Chapter Trap Shutdown on Room Clear / Portal Open (zero post-clear damage on Host & Guest!)
  function shutdownRoomTraps() {
    var vents = NS.state.lavaVents || [];
    for (var i = 0; i < vents.length; i++) {
      var v = vents[i];
      if (!v) continue;
      v.disabled = true;
      v.phase = 'idle';
      v.timer = 999;
      v.tickAccum = 0;
      if (v.visual && v.visual.setPhase) v.visual.setPhase('idle', 0);
    }
    if (_env && _env.setTrapTurretAim && _env.getTrapTurretStates) {
      var ts = _env.getTrapTurretStates();
      for (var ti = 0; ti < ts.length; ti++) {
        _env.setTrapTurretAim(ti, ts[ti].curYaw || 0, 0, 0);
      }
    }
    // Clear all active enemy telegraphs immediately on room clear
    var tgs = NS.state.telegraphs || [];
    for (var tgi = tgs.length - 1; tgi >= 0; tgi--) {
      if (tgs[tgi] && tgs[tgi].mesh && _roomTracker) _roomTracker.release(tgs[tgi].mesh);
      tgs.splice(tgi, 1);
    }
    // Remove temporary lava/rift pools and disarm static Ch1 toxic hazard pools so cleared rooms are 100% safe!
    var hzs = NS.state.hazards || [];
    for (var hi = hzs.length - 1; hi >= 0; hi--) {
      var hz = hzs[hi];
      if (!hz) continue;
      if (hz.ttl !== undefined || hz.isLavaHazard) {
        if (hz.mesh && _roomTracker) _roomTracker.release(hz.mesh);
        hzs.splice(hi, 1);
      } else {
        hz.disabled = true;
        hz.dps = 0;
        hz.slowFactor = 1.0;
      }
    }
    return true;
  }

  function stepLavaVents(dt) {
    var vents = NS.state.lavaVents || [];
    if (!vents.length) return;
    if (NS.state.run && (NS.state.run.portalOpen || NS.state.run.roomCleared || NS.state.run.bossCleared)) {
      shutdownRoomTraps();
      return;
    }
    var net = NS.engine.net;
    var isAuth = !net || !net.isCoopActive() || net.isHost();

    // Count active furnace_core / void_crystal units to accelerate Boss arena floor traps!
    var liveCores = 0;
    for (var ei = 0; ei < NS.state.enemies.length; ei++) {
      var eC = NS.state.enemies[ei];
      if ((eC.defId === 'furnace_core' || eC.defId === 'void_crystal') && eC.hp > 0) liveCores += 1;
    }
    var cdSpeedMult = 1.0 + liveCores * 0.45;

    for (var i = 0; i < vents.length; i++) {
      var v = vents[i];
      if (!v) continue;
      if (isAuth) {
        if (v.phase === 'idle') {
          v.timer -= dt * cdSpeedMult;
          if (v.timer <= 0) {
            // Dynamic Host-authoritative re-targeting for Ch3-1 Rotating Pulse Towers, Ch3-3 Outer Obelisk Full-Arena Tethers, Ch3-4 Orrery Sweeps & Ch3-9 Sanctum Sigils!
            if (v.trapType === 'ch3_constellation_strike' && v.towerIndex !== undefined && v.dynamicAimPlayer) {
              var aimCandidates = [NS.state.player, NS.state.partner].filter(function (a) { return a && !a.downed && !a.spectating; });
              if (aimCandidates.length > 0) {
                var aimTgt = aimCandidates[(i + Math.floor(NS.utils.prng() * aimCandidates.length)) % aimCandidates.length];
                v.x = clampToArenaCoord(aimTgt.x + (NS.utils.prng() - 0.5) * 1.4);
                v.z = clampToArenaCoord(aimTgt.z + (NS.utils.prng() - 0.5) * 1.4);
                v.facing = NS.utils.dirToYaw(v.x - v.towerX, v.z - v.towerZ);
                if (v.visual) {
                  v.visual.group.position.set(v.x, 0, v.z);
                  if (v.visual.syncTowerBeam) v.visual.syncTowerBeam();
                }
              }
            } else if (v.trapType === 'ch3_obelisk_tether' && v.tetherNodes && v.tetherNodes.length >= 4) {
              var nLen = v.tetherNodes.length;
              var idxA = Math.floor(NS.utils.prng() * nLen) % nLen;
              // Always pick cross-arena non-adjacent obelisk pair (span >= 14.5m cutting across entire battlefield!)
              var stepB = 2 + (Math.floor(NS.utils.prng() * Math.max(1, nLen - 3)));
              var idxB = (idxA + stepB) % nLen;
              var ptA = v.tetherNodes[idxA], ptB = v.tetherNodes[idxB];
              var dtx = ptB[0] - ptA[0], dtz = ptB[1] - ptA[1];
              v.x = ptA[0]; v.z = ptA[1];
              v.length = Math.sqrt(dtx * dtx + dtz * dtz);
              v.facing = NS.utils.dirToYaw(dtx, dtz);
              v.obeliskIndices = [idxA, idxB];
              if (v.visual) {
                v.visual.group.position.set(v.x, 0, v.z);
                v.visual.group.rotation.y = v.facing;
                if (v.visual.setLength) v.visual.setLength(v.length);
              }
            } else if (v.trapType === 'ch3_sanctum_sigil' && v.sigilSlots && v.sigilSlots.length > 0) {
              var pickS = v.sigilSlots[Math.floor(NS.utils.prng() * v.sigilSlots.length) % v.sigilSlots.length];
              v.x = pickS[0]; v.z = pickS[1];
              if (v.visual) v.visual.group.position.set(v.x, 0, v.z);
            } else if (v.trapType === 'ch3_orrery_sweep') {
              v.facing = (v.facing + 0.85) % (Math.PI * 2);
              if (v.visual) v.visual.group.rotation.y = v.facing;
            }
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
            if (v.trapType === 'steam_jet' || v.trapType === 'astral_beam') {
              if (NS.engine.audio && NS.engine.audio.playSteamJet) NS.engine.audio.playSteamJet(false);
            } else {
              if (v.shape !== 'rect') {
                spawnVfxMesh('ring', { x: v.x, z: v.z, color: v.isVoidTrap ? 0xc084fc : 0xff6b1a, targetRadius: v.radius * 1.12, life: 0.36 });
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
            // STRICTLY PLAYER-ONLY DAMAGE: ALL Ch2/Ch3 traps NEVER damage enemies or Boss!
            // Phase 4B.2 Option A: Ch3-3 Obelisk Tether allows Space Dodge i-frame (invulnTimer > 0 / DODGE) to phase through unscathed w/ starlight feedback!
            var party = [NS.state.player, NS.state.partner];
            for (var pi = 0; pi < party.length; pi++) {
              var ac = party[pi];
              if (!ac || ac.downed || ac.spectating) continue;
              if (isActorInsideCh2Trap(v, ac)) {
                if (v.trapType === 'ch3_obelisk_tether' && (ac.invulnTimer > 0 || ac.actionState === 'DODGE')) {
                  ac.lastTetherPhaseThrough = true;
                  var nowMs = Date.now();
                  if (!ac._tetherPhaseFxAt || (nowMs - ac._tetherPhaseFxAt) > 650) {
                    ac._tetherPhaseFxAt = nowMs;
                    spawnVfxMesh('ring', { x: ac.x, z: ac.z, color: 0xfde047, targetRadius: 1.45, life: 0.24 });
                    if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: ac.x, y: 2.2, z: ac.z }, '✦ 閃避穿線', 'info');
                  }
                } else {
                  var dmgT = v.trapType === 'ch3_obelisk_tether' ? 28 : (v.dmgPerTick || 22);
                  applyDamageToActor(ac, dmgT, { isLavaHazard: true });
                }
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

      var prog = 1 - NS.utils.clamp(v.timer / Math.max(0.05, v.phaseDur || 1), 0, 1);
      if (v.visual && v.visual.setPhase) {
        v.visual.setPhase(v.phase, prog);
      }
      // Phase 4B.2 Scheme B: Drive rotating trap turret heads (Ch3-1 Pulse Towers, Ch3-3 Outer Obelisk Apex Rings, Ch3-4 Orrery Prism Heads) on BOTH Host & Guest!
      if (_env && _env.setTrapTurretAim) {
        var chgLvl = v.phase === 'erupt' ? 1.0 : (v.phase === 'warn' ? (0.35 + prog * 0.65) : 0.0);
        if (v.trapType === 'ch3_constellation_strike' && v.towerIndex !== undefined && v.towerX !== undefined) {
          var aimY1 = NS.utils.dirToYaw(v.x - v.towerX, v.z - v.towerZ);
          _env.setTrapTurretAim(v.towerIndex, aimY1, chgLvl, v.phase === 'erupt' ? 0.28 : (v.phase === 'warn' ? 0.16 : 0));
        } else if (v.trapType === 'ch3_obelisk_tether' && v.phase !== 'idle') {
          var obIdx = v.obeliskIndices;
          if (!obIdx && v.tetherNodes) {
            // Infer nearest obelisk indices on Guest from synced (x, z, facing, length)
            var tDirG = NS.utils.yawToDir(v.facing || 0);
            var endX = v.x + tDirG.x * (v.length || 14);
            var endZ = v.z + tDirG.z * (v.length || 14);
            var bestA = 0, bestAD = 999, bestB = 1, bestBD = 999;
            for (var oi = 0; oi < v.tetherNodes.length; oi++) {
              var dA = NS.utils.dist2D(v.x, v.z, v.tetherNodes[oi][0], v.tetherNodes[oi][1]);
              var dB = NS.utils.dist2D(endX, endZ, v.tetherNodes[oi][0], v.tetherNodes[oi][1]);
              if (dA < bestAD) { bestAD = dA; bestA = oi; }
              if (dB < bestBD) { bestBD = dB; bestB = oi; }
            }
            obIdx = [bestA, bestB];
          }
          if (obIdx && obIdx.length === 2) {
            _env.setTrapTurretAim(obIdx[0], v.facing || 0, chgLvl, 0);
            _env.setTrapTurretAim(obIdx[1], (v.facing || 0) + Math.PI, chgLvl, 0);
          }
        } else if (v.trapType === 'ch3_orrery_sweep' && v.turretIndex !== undefined) {
          var swYaw = (v.facing || 0) + (v.phase === 'erupt' ? prog * (v.sweepDelta || 1.25) : 0);
          _env.setTrapTurretAim(v.turretIndex, swYaw, chgLvl, v.phase === 'erupt' ? 0.36 : (v.phase === 'warn' ? 0.22 : 0));
        }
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
      // Batch 4 vertical flame tongues into 1 InstancedMesh (saves 3 DC per line_fissure!)
      var lfTongueMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_flame_tongue'), color: 0xff8c1a, transparent: true, opacity: 0.88,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(lfTongueMat);
      var lfTonguesInst = new THREE.InstancedMesh(lfUnitGeo, lfTongueMat, 4);
      var lfD = new THREE.Object3D();
      for (var lfi = 0; lfi < 4; lfi++) {
        var lz = 0.7 + (lfi / 3) * (lLen - 1.1);
        lfD.position.set(0, 0.65, lz);
        lfD.rotation.set(0, lfi % 2 === 0 ? 0.52 : -0.52, 0);
        lfD.scale.set(0.95, 1.45, 1);
        lfD.updateMatrix();
        lfTonguesInst.setMatrixAt(lfi, lfD.matrix);
      }
      lfTonguesInst.instanceMatrix.needsUpdate = true;
      rootObj.add(lfTonguesInst);
      rootObj.position.set(o.x || 0, 0, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      _lastAttackAlign.vfxYaw = rootObj.rotation.y;
      _lastAttackAlign.gsLineLength = lLen;
      _lastAttackAlign.gsLineWidth = lWid;
      scaleMode = 'none';
    } else if (type === 'flame_spiral') {
      // Phase 2.11 Greatsword E SKILL2_CAST: 5 soft-edge AdditiveBlending swirling flame tongues batched into 1 InstancedMesh (saves 4 DC!)
      _lastAttackAlign.vfx3dCounts.greatsword += 1;
      rootObj = new THREE.Group();
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xff7020, 0.55, 2.4, 2.4, 0, 0.5, 0, fadeMats);
      var fsGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var fsMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_flame_tongue'), color: 0xff8c1a, transparent: true, opacity: 0.90,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(fsMat);
      var fsInst = new THREE.InstancedMesh(fsGeo, fsMat, 5);
      var fsD = new THREE.Object3D();
      for (var fsi = 0; fsi < 5; fsi++) {
        var fsa = (fsi / 5) * Math.PI * 2;
        fsD.position.set(Math.cos(fsa) * 1.05, 0.35 + (fsi % 2) * 0.3, Math.sin(fsa) * 1.05);
        fsD.rotation.set(0, -fsa, 0);
        fsD.scale.set(0.92, 1.45, 1);
        fsD.updateMatrix();
        fsInst.setMatrixAt(fsi, fsD.matrix);
      }
      fsInst.instanceMatrix.needsUpdate = true;
      rootObj.add(fsInst);
      rootObj.position.set(o.x || 0, 0.25, o.z || 0);
      vy = 3.8;
      rotY = 8.4;
      scaleMode = 'spiral';
    } else if (type === 'titan_flame_pillar') {
      // Phase 2.11 Greatsword E Titan Skyfall: 9 layered soft-edge flame tongues batched into 1 per-instance-colored InstancedMesh (saves 8 DC!)
      _lastAttackAlign.vfx3dCounts.greatsword += 1;
      rootObj = new THREE.Group();
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xff5a10, 0.48, 4.6, 4.2, 0, 1.45, 0, fadeMats);
      addSoftSprite(rootObj, 'vfx_impact_cross', 0xfff3c4, 0.78, 2.4, 2.4, 0, 0.95, 0, fadeMats);
      var pillarTongues = [
        { x: 0.0, y: 1.75, z: 0.0, sx: 2.05, sy: 3.35, col: 0xffc864, ry: 0.2 },
        { x: 0.62, y: 2.25, z: 0.35, sx: 1.65, sy: 2.95, col: 0xff8c1a, ry: 1.1 },
        { x: -0.65, y: 2.10, z: -0.32, sx: 1.70, sy: 2.85, col: 0xff6210, ry: -0.9 },
        { x: 0.18, y: 3.15, z: -0.22, sx: 1.38, sy: 2.45, col: 0xffa732, ry: 2.1 },
        { x: 1.28, y: 1.12, z: 0.58, sx: 1.45, sy: 2.15, col: 0xff4d12, ry: 0.6 },
        { x: -1.30, y: 1.08, z: 0.54, sx: 1.42, sy: 2.10, col: 0xff6408, ry: -0.6 },
        { x: 0.64, y: 1.10, z: -1.24, sx: 1.40, sy: 2.05, col: 0xff4d12, ry: 1.8 },
        { x: -0.68, y: 1.14, z: -1.20, sx: 1.40, sy: 2.10, col: 0xff7b00, ry: -1.8 },
        { x: 0.0, y: 1.18, z: 1.35, sx: 1.36, sy: 2.00, col: 0xff6412, ry: 0.0 }
      ];
      var ptGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var ptMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_flame_tongue'), color: 0xffffff, transparent: true, opacity: 0.80,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(ptMat);
      var ptInst = new THREE.InstancedMesh(ptGeo, ptMat, pillarTongues.length);
      var ptD = new THREE.Object3D();
      for (var pti = 0; pti < pillarTongues.length; pti++) {
        var pt = pillarTongues[pti];
        ptD.position.set(pt.x, pt.y, pt.z);
        ptD.rotation.set(0, pt.ry, 0);
        ptD.scale.set(pt.sx, pt.sy, 1);
        ptD.updateMatrix();
        ptInst.setMatrixAt(pti, ptD.matrix);
        ptInst.setColorAt(pti, new THREE.Color(pt.col));
      }
      ptInst.instanceMatrix.needsUpdate = true;
      if (ptInst.instanceColor) ptInst.instanceColor.needsUpdate = true;
      rootObj.add(ptInst);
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
      var csOutInst = new THREE.InstancedMesh(csPlaneGeo, csOutMat, 2);
      var csCoreInst = new THREE.InstancedMesh(csPlaneGeo, csCoreMat, 2);
      var csD = new THREE.Object3D();
      for (var csi = 0; csi < 2; csi++) {
        csD.position.set(0, 0, 0);
        csD.rotation.set(Math.PI * 0.5 + (csi === 0 ? 0.34 : -0.34), 0, csi === 0 ? Math.PI * 0.25 : -Math.PI * 0.25);
        csD.scale.set(0.68, 3.6, 1); csD.updateMatrix(); csOutInst.setMatrixAt(csi, csD.matrix);
        csD.scale.set(0.24, 3.5, 1); csD.updateMatrix(); csCoreInst.setMatrixAt(csi, csD.matrix);
      }
      csOutInst.instanceMatrix.needsUpdate = true;
      csCoreInst.instanceMatrix.needsUpdate = true;
      rootObj.add(csOutInst, csCoreInst);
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
      var sfTailGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });

      var sfShaftMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.96, fog: false });
      var sfHeadMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.98, fog: false });
      var sfTailMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xffd54f, transparent: true, opacity: 0.88,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;
      fadeMats.push(sfShaftMat, sfHeadMat, sfTailMat);

      rootObj = new THREE.Group();
      var sfShaft = new THREE.Mesh(sfShaftGeo, sfShaftMat);
      sfShaft.position.z = -0.10;
      var sfHead = new THREE.Mesh(sfHeadGeo, sfHeadMat);
      sfHead.position.z = 0.84; // +Z tip!
      // Batch crossed golden wake + fletching into 1 InstancedMesh (cuts 7 DC -> 3 DC per falling arrow!)
      var sfWakeInst = new THREE.InstancedMesh(sfTailGeo, sfTailMat, 4);
      var sfD = new THREE.Object3D();
      sfD.position.set(0, 0, -1.25); sfD.rotation.set(Math.PI * 0.5, 0, 0); sfD.scale.set(0.26, 1.45, 1); sfD.updateMatrix(); sfWakeInst.setMatrixAt(0, sfD.matrix);
      sfD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); sfD.updateMatrix(); sfWakeInst.setMatrixAt(1, sfD.matrix);
      sfD.position.set(0, 0, -0.78); sfD.rotation.set(Math.PI * 0.5, 0, 0); sfD.scale.set(0.26, 0.36, 1); sfD.updateMatrix(); sfWakeInst.setMatrixAt(2, sfD.matrix);
      sfD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); sfD.updateMatrix(); sfWakeInst.setMatrixAt(3, sfD.matrix);
      sfWakeInst.instanceMatrix.needsUpdate = true;
      rootObj.add(sfShaft, sfHead, sfWakeInst);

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
      var gTeethInst = new THREE.InstancedMesh(gToothGeo, gBrassMat, 6);
      var gtD = new THREE.Object3D();
      for (var gti = 0; gti < 6; gti++) {
        var gta = (gti / 6) * Math.PI * 2;
        gtD.position.set(Math.cos(gta) * 0.85, 0, Math.sin(gta) * 0.85);
        gtD.rotation.set(0, -gta, 0);
        gtD.scale.set(1, 1, 1);
        gtD.updateMatrix();
        gTeethInst.setMatrixAt(gti, gtD.matrix);
      }
      gTeethInst.instanceMatrix.needsUpdate = true;
      rootObj.add(gTeethInst);
      addSoftSprite(rootObj, 'vfx_soft_glow', 0xffd54f, 0.58, 1.8, 1.8, 0, 0.2, 0, fadeMats);
      rootObj.position.set(o.x || 0, 0.20, o.z || 0);
      rotY = 9.5;
    } else if (type === 'muzzle_flash') {
      // Phase 2.11 Crossbow & Turret Fleeting Star-Cross Muzzle Flash (1 crisp sprite — saves 1 DC per shot!)
      _lastAttackAlign.vfx3dCounts.crossbow += 1;
      rootObj = new THREE.Group();
      var mfScale = o.scale || 1.0;
      addSoftSprite(rootObj, 'vfx_impact_cross', color, 0.96, 0.96 * mfScale, 0.96 * mfScale, 0, 0, 0.14, fadeMats);
      rootObj.position.set(o.x || 0, o.y !== undefined ? o.y : 1.16, o.z || 0);
      rootObj.rotation.y = o.facing || 0;
      scaleMode = 'none';
    } else if (type === 'hit_flash_cross') {
      // Phase 2.11 Unified Hit Impact Flash (1 crisp star-cross sprite — cuts hit burst DC in half!)
      rootObj = new THREE.Group();
      var hfSc = o.scale || 1.0;
      addSoftSprite(rootObj, 'vfx_impact_cross', color, 0.98, 1.24 * hfSc, 1.24 * hfSc, 0, 0, 0, fadeMats);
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
      var spSize = (o.radius || 0.28) * 1.45;
      addSoftSprite(rootObj, type === 'crystal_shard' ? 'vfx_impact_cross' : 'vfx_soft_glow', color, 0.96, spSize, spSize, 0, 0, 0, fadeMats);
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

      // Phase 4B.4: Batch ALL jagged lightning segments + forks into 2 InstancedMeshes (cuts 56 DC -> 3 DC per bolt!)
      var boltSegList = [];
      function addBoltSeg(pA, pB, thickScale) {
        boltSegList.push({ a: pA, b: pB, thick: thickScale });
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
      if (boltSegList.length > 0) {
        var bCount = boltSegList.length * 2;
        var bHaloInst = new THREE.InstancedMesh(boltRibH, bHaloMat, bCount);
        var bCoreInst = new THREE.InstancedMesh(boltRibH, bCoreMat, bCount);
        var bD = new THREE.Object3D();
        var bRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI * 0.5);
        for (var bsi = 0; bsi < boltSegList.length; bsi++) {
          var bs = boltSegList[bsi];
          var sLen = Math.max(0.05, bs.a.distanceTo(bs.b));
          var coreW = 0.044 * bs.thick;
          var haloW = 0.28 * bs.thick;
          bD.position.copy(bs.a).add(bs.b).multiplyScalar(0.5);
          bD.lookAt(bs.b);
          bD.scale.set(haloW, 1, sLen + 0.14); bD.updateMatrix(); bHaloInst.setMatrixAt(bsi * 2, bD.matrix);
          bD.scale.set(coreW, 1, sLen + 0.03); bD.updateMatrix(); bCoreInst.setMatrixAt(bsi * 2, bD.matrix);
          bD.quaternion.multiply(bRoll);
          bD.scale.set(haloW, 1, sLen + 0.14); bD.updateMatrix(); bHaloInst.setMatrixAt(bsi * 2 + 1, bD.matrix);
          bD.scale.set(coreW, 1, sLen + 0.03); bD.updateMatrix(); bCoreInst.setMatrixAt(bsi * 2 + 1, bD.matrix);
        }
        bHaloInst.instanceMatrix.needsUpdate = true;
        bCoreInst.instanceMatrix.needsUpdate = true;
        rootObj.add(bHaloInst, bCoreInst);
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
    NS.state.obstacles = normalizeObstacles((_env && _env.obstacles) ? _env.obstacles : []);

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
    syncBgmForGameState();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('lobby');
  }

  function resolveRoomTypeForBgm(run) {
    if (!run) return 'combat';
    var node = getMapNode(run.currentNodeId);
    if (node && node.type) return node.type;
    var sv = run.currentSceneVariant || '';
    if (sv === 'ch1_merchant_camp' || sv === 'ch2_merchant_wagon' || sv === 'ch3_astral_merchant') return 'shop';
    if (sv === 'ch1_shelter_fire' || sv === 'ch2_coldspring_camp' || sv === 'ch3_starlight_sanctum') return 'camp';
    if (sv === 'ch1_ancient_spring' || sv === 'ch2_forge_altar' || sv === 'ch3_fate_astrolabe') return 'event';
    if (sv === 'ch1_treant_sanctum' || sv === 'ch2_boss_arena' || sv === 'ch3_boss_sanctum') return 'boss';
    return 'combat';
  }

  function syncBgmForGameState() {
    var audio = NS.engine && NS.engine.audio;
    if (!audio || !audio.playBgm) return;
    var mode = NS.state && NS.state.mode;
    var run = NS.state && NS.state.run;

    // Final Summary Modal: keep the currently playing track seamlessly, just apply soft lowpass filter!
    if (mode === 'summary') {
      if (audio.setBgmSoftened) audio.setBgmSoftened(true);
      return;
    }

    // Lobby Campfire
    if (!run || !run.active || mode === 'lobby') {
      audio.playBgm('lobby', { softened: false });
      return;
    }

    var chPrefix = run.chapterId === 'ch3_void' ? 'ch3' : (run.chapterId === 'ch2_forge' ? 'ch2' : 'ch1');
    var roomType = resolveRoomTypeForBgm(run);
    var trackKey = chPrefix + '_stage';
    var baseSoftened = false;

    if (roomType === 'shop') {
      trackKey = 'shop';
      baseSoftened = false;
    } else if (roomType === 'camp') {
      trackKey = 'camp';
      baseSoftened = false;
    } else if (roomType === 'boss') {
      trackKey = chPrefix + '_boss';
      baseSoftened = false;
    } else if (roomType === 'event') {
      // Event Monolith Room: KEEP current chapter stage BGM seamlessly without restarting, apply lowpass softening!
      trackKey = chPrefix + '_stage';
      baseSoftened = true;
    } else {
      trackKey = chPrefix + '_stage';
      baseSoftened = false;
    }

    var overlaySoftened = !!(
      run.routeMapOpen ||
      mode === 'map' ||
      mode === 'chapter_summary'
    );
    audio.playBgm(trackKey, { softened: baseSoftened || overlaySoftened });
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
    resetAllCombatInputs();
    buildLobbySceneAndDummy();
  }

  // ==================== CHAPTER 1 ROGUELITE FLOW ====================

  function startChapterRun(opts) {
    resetAllCombatInputs();
    var o = opts || {};
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!p || !partner) return false;

    var net = NS.engine.net;
    var isCoop = !!(o.mode === 'coop' || (net && net.isCoopActive() && net.isHost() && NS.state.coop && NS.state.coop.peerPresent));
    var allowDirectChapter = !!(NS.config && NS.config.IS_LOCAL_DEV && NS.config.flags &&
      (NS.config.flags.debug || NS.config.flags.smoketest || NS.config.flags.layoutaudit || NS.config.flags.captureScene));
    // Phase 5.2 Continuous 3-Chapter Expedition: formal runs ALWAYS start at Ch1 Layer 1; only local dev debug/test tools can jump directly to Ch2/Ch3!
    var chapterId = (allowDirectChapter && o.chapterId && !o.formalEmbark) ? o.chapterId : 'ch1_mist';
    var diffLevel = o.difficulty || (NS.state.lobbySelection && NS.state.lobbySelection.difficulty) || 1;
    var chDef = (NS.data.chapters && NS.data.chapters.chapters && NS.data.chapters.chapters[chapterId]) || NS.data.chapters.chapters.ch1_mist;
    var chapterNum = (chDef && typeof chDef.index === 'number') ? (chDef.index + 1) : 1;

    // Phase 5.2 Strict Difficulty Intersection Hard Guard (Math.min(hostMax, guestMax); no lobby chapter lock!)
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

    var mapInfo = NS.data.chapters.generateChapterRouteMap(chapterId, matchSeed);
    run.matchSeed = matchSeed;
    run.routeThemeKey = mapInfo.themeKey || 'mist_parchment';
    run.routeMapHash = mapInfo.hash || '';
    run.totalLayers = mapInfo.totalLayers || 9;
    run.mapNodes = mapInfo.nodes;
    run.visitedNodeIds = ['n_start'];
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

    var mapInfo = NS.data.chapters.generateChapterRouteMap(chapterId, matchSeed);
    run.matchSeed = matchSeed;
    run.routeThemeKey = mapInfo.themeKey || 'mist_parchment';
    run.routeMapHash = mapInfo.hash || '';
    run.totalLayers = mapInfo.totalLayers || 9;
    run.mapNodes = mapInfo.nodes;
    run.visitedNodeIds = ['n_start'];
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
    actor.fallbackMaxHpPct = 0;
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
    actor.postDodgeCritBonusTimer = 0;
    actor.postDodgeShadowTimer = 0;
    actor.healAccumulator = 0;
    actor.dodgeNextVulnBuff = 0;
    actor.voidShieldCd = 0;
    actor.voidCloakReady = false;
    actor.prismBounceCdTimer = 0;
    actor.voidErosionTimer = 0;
    actor.voidErosionTickAccum = 0;
    actor.voidErosionVfxAccum = 0;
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
    var hasPoiseArmor = !!(def.hasPoiseArmor || def.isBoss || (def.isElite && (scaling.elitePoiseArmor || run.currentRoomIsElite)));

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
      gold: Math.max(1, Math.round((def.gold || 5) * ((scaling.chapterEscalation && scaling.chapterEscalation.goldDropMult) || 1.0))),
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
      weaponKey: def.id === 'furnace_overseer' ? 'chain_mega_flail' : (def.id === 'astral_arbiter' ? 'astral_halberd' : ''),
      blinkCdTimer: def.blinkCooldownSec ? (1.2 + NS.utils.prng() * 1.0) : 0,
      laserActive: 0,
      laserAngle: 0,
      laserCount: 2,
      laserTimer: 0,
      laserTickAccum: 0,
      laserLength: 13.4,
      gravityActive: false,
      gravityTimer: 0,
      gravityTickAccum: 0,
      gravityStrength: 3.6,
      gravityRadius: 10.5,
      voidVulnTimer: 0,
      voidVulnMult: 1.0,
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
    if (rig && rig.group) {
      rig.group.userData = rig.group.userData || {};
      rig.group.userData._isEnemyRig = true;
      rig.group.userData._isDummyRig = false;
      rig.group.userData._enemyId = enemy.id;
      _enemyMeshRegistry[enemy.id] = rig;
    }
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
    resetAllCombatInputs();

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
      if (run.chapterId === 'ch3_void') {
        resolvedVariant = (run.countedRoomsCleared >= 2 || (node.tier || 0) >= 3) ? 'ch3_obelisk_court' : 'ch3_star_vestibule';
      } else if (run.chapterId === 'ch2_forge') {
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
    NS.state.obstacles = normalizeObstacles((_env && _env.obstacles) ? _env.obstacles : []);
    if (_env && _env.lavaVentSlots && _env.lavaVentSlots.length > 0) {
      initRoomLavaVents(_env.lavaVentSlots);
    }

    run.currentNodeId = node.id;
    run.currentLayer = node.layer || run.currentLayer || 1;
    run.currentRoomIsElite = (node.type === 'elite');
    if (!Array.isArray(run.visitedNodeIds)) run.visitedNodeIds = [];
    if (run.visitedNodeIds.indexOf(node.id) === -1) run.visitedNodeIds.push(node.id);
    run.routeMapOpen = false;
    run.routeMapMode = 'select';
    run.routeVotes = { P1: null, P2: null };
    run.routeConsensusTimer = 0;
    run.routeConsensusNodeId = null;
    run.routeSelectedNodeId = null;
    run.currentSceneVariant = _env.sceneVariant || resolvedVariant || node.type;
    run.currentSceneName = _env.sceneName || node.roomName || node.sceneName || node.label;
    run.portalOpen = false;
    run.roomCleared = false;
    run.portalPos = _env.portalPos || { x: 0, z: -10.2 };
    run.ambushActive = false;
    run.shopStock = [];
    run.activeEvent = null;
    run.eventResolved = false;
    run.altarVotes = { P1: -1, P2: -1 };
    run.altarConsensusTimer = 0;
    run.altarConsensusChoice = -1;
    run.deadEnemyIds = {};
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
    run.roomCleared = false;
      _env.setPortalOpen(false);
      run.activeEvent = NS.data.cards.rollRandomEvent(run.chapterId);
    }

    updateBoundingBoxes();
    if (NS.state.debug.showColliders) rebuildColliderHelpers();
    syncBgmForGameState();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged(NS.state.mode);
    return true;
  }

  function restoreStandingRig(actor) {
    if (!actor) return;
    if (actor.isPlayer) resetAllCombatInputs();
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
      if (node.counted) {
        run.countedRoomsCleared += 1;
        run.totalRoomsClearedInRun = (run.totalRoomsClearedInRun || 0) + 1;
      }
      if (NS.engine.save && NS.engine.save.markHasPlayed) {
        NS.engine.save.markHasPlayed(NS.state.meta);
      }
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
    run.roomCleared = true;
    shutdownRoomTraps();

    if (node && node.type === 'boss') {
      run.portalOpen = false;
      if (_env && _env.setPortalOpen) _env.setPortalOpen(false);
      if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
        NS.engine.net.pushStateSyncNow();
      }
      handleBossVictory();
      return;
    }

    run.portalOpen = true;
    if (_env && _env.setPortalOpen) _env.setPortalOpen(true);
    if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
      NS.engine.net.pushStateSyncNow();
    }
    if (NS.engine.audio) NS.engine.audio.playPortalOpen();

    var isElite = node && node.type === 'elite';
    awardRunMetaCurrencies(isElite ? 22 : 12, isElite ? 20 : 10, isElite ? 18 : 10);

    if (node && (node.type === 'combat' || node.type === 'elite')) {
      run.pendingStageDraft = true;
    }
    if (isElite) {
      run.elitesCleared = (run.elitesCleared || 0) + 1;
      run.totalElitesClearedInRun = (run.totalElitesClearedInRun || 0) + 1;
      run.pendingEliteRelicDraft = true;
    }

    run.rewardQueueTotal =
      ((run.pendingClassChange && !run.classChangeDone) ? 1 : 0) +
      (run.pendingUpgradeDrafts || 0) +
      (run.pendingStageDraft ? 1 : 0) +
      (run.pendingEliteRelicDraft ? 1 : 0);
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

    if (run.pendingBossRelicDraft) {
      var chBossData = (NS.data.chapters && NS.data.chapters.chapters && NS.data.chapters.chapters[run.chapterId]) || null;
      var bossRelicId = (chBossData && chBossData.bossRelicId) || 'boss_mist_heart';
      var bossRelDef = NS.data.cards && NS.data.cards.relics ? NS.data.cards.relics[bossRelicId] : null;
      var brChoices = [];
      var exclIds = (p.relics || []).slice();
      if (bossRelDef && exclIds.indexOf(bossRelDef.id) === -1) {
        exclIds.push(bossRelDef.id);
        brChoices.push({
          id: bossRelDef.id,
          name: bossRelDef.name,
          rarity: bossRelDef.rarity || 'legendary',
          desc: bossRelDef.desc,
          mods: bossRelDef.mods
        });
      }
      var extraRelics = (NS.data.cards && NS.data.cards.rollRelicChoices)
        ? NS.data.cards.rollRelicChoices(exclIds, Math.max(0, 3 - brChoices.length), {
          chapterId: run.chapterId,
          chapterIdx: run.chapterIndex,
          rarityBoostPct: ((p && p.computedMods && p.computedMods.rarityBoostPct) || 0) + 0.35
        })
        : [];
      for (var bri = 0; bri < extraRelics.length; bri++) brChoices.push(extraRelics[bri]);
      if (brChoices.length > 0) {
        run.rewardQueueIndex = (run.rewardQueueIndex || 0) + 1;
        run.rewardQueueTotal = Math.max(run.rewardQueueTotal || 1, run.rewardQueueIndex + (run.pendingStageDraft ? 1 : 0));
        run.activeDraft = {
          type: 'boss_relic',
          title: '首領戰利 · 傳說遺物三選一',
          allowReroll: false,
          queueIndex: run.rewardQueueIndex,
          queueTotal: run.rewardQueueTotal,
          choices: brChoices
        };
        NS.state.mode = 'reward';
        if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
        return;
      }
      run.pendingBossRelicDraft = false;
    }

    if (run.pendingRelicDrop && (run.pendingStageDraft || run.pendingChapterAdvance)) {
      var pendingRelId = run.pendingRelicDrop;
      if (p.relics.length < NS.config.RELIC_MAX_SLOTS) {
        equipRelicOnActor(p, pendingRelId);
        run.pendingRelicDrop = null;
      } else {
        run.activeDraft = {
          type: 'relic_replace',
          title: '遺物欄位已滿（6/6）— 選擇替換或分解',
          allowReroll: false,
          relic: NS.data.cards.relics[pendingRelId]
        };
        NS.state.mode = 'reward';
        if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
        return;
      }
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

    if (run.pendingEliteRelicDraft) {
      var erChoices = (NS.data.cards && NS.data.cards.rollRelicChoices)
        ? NS.data.cards.rollRelicChoices(p.relics, 3, {
          chapterId: run.chapterId,
          chapterIdx: run.chapterIndex,
          rarityBoostPct: (p && p.computedMods && p.computedMods.rarityBoostPct) || 0
        })
        : [];
      if (erChoices.length > 0) {
        run.rewardQueueIndex = (run.rewardQueueIndex || 0) + 1;
        run.rewardQueueTotal = Math.max(run.rewardQueueTotal || 1, run.rewardQueueIndex);
        run.activeDraft = {
          type: 'elite_relic',
          title: '菁英戰利 · 遺物三選一',
          allowReroll: false,
          queueIndex: run.rewardQueueIndex,
          queueTotal: run.rewardQueueTotal,
          choices: erChoices
        };
        NS.state.mode = 'reward';
        if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('reward');
        return;
      }
      run.pendingEliteRelicDraft = false;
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
        if (run.bossCleared && run.chapterId === 'ch3_void') {
          finalizeRunSummary(true, 'clear');
          return;
        }
        if (run.pendingChapterAdvance && run.pendingChapterAdvance.nextChapterId) {
          openChapterSummaryModal();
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
    if (run.bossCleared && run.chapterId === 'ch3_void') {
      finalizeRunSummary(true, 'clear');
      return;
    }
    if (run.pendingChapterAdvance && run.pendingChapterAdvance.nextChapterId) {
      // Phase 5.4: Immediately open dedicated Inter-Chapter Summary modal on the exact frame final Boss loot is picked (NO north exit portal walk-in!)
      openChapterSummaryModal();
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
    // Phase 6.2: Auto-align activeKeystones to the equipped/promoted weapon when player invested in it
    if (actor.isPlayer && NS.data.meta && NS.data.meta.syncActiveKeystoneForWeapon) {
      NS.data.meta.syncActiveKeystoneForWeapon(NS.state.meta, w.id);
    }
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

  function applyFallbackSupplyCard(actor, cardId) {
    if (!actor) return false;
    if (cardId === 'fallback_max_hp') {
      var prevMax = actor.maxHp || 100;
      actor.fallbackMaxHpPct = (actor.fallbackMaxHpPct || 0) + 0.15;
      recomputeActorMods(actor);
      var gain = Math.max(15, actor.maxHp - prevMax);
      actor.hp = Math.min(actor.maxHp, actor.hp + gain);
      return true;
    }
    if (cardId === 'fallback_gold_80') {
      actor.gold = (actor.gold || 0) + 80;
      return true;
    }
    if (cardId === 'fallback_potion_shield') {
      actor.potionCharges = NS.config.POTION_MAX_CHARGES;
      actor.potionProgress = 0;
      actor.shieldHp = Math.max(actor.shieldHp || 0, 70);
      actor.shieldTimer = Math.max(actor.shieldTimer || 0, 20);
      return true;
    }
    return false;
  }

  function pickUpgradeCard(cardId) {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!run.activeDraft || run.activeDraft.type !== 'upgrade') return false;
    var def = NS.data.cards.upgradeCards[cardId];
    if (!def) {
      if (!applyFallbackSupplyCard(p, cardId)) return false;
    } else {
      var cap = def.maxStacks || def.maxLevel || 3;
      p.upgradeCards[cardId] = Math.min(cap, (p.upgradeCards[cardId] || 0) + 1);
      recomputeActorMods(p);
    }

    if (partner && NS.engine.ai && (!NS.engine.net || !NS.engine.net.isPeerHumanControlled())) {
      var aiChoices = NS.data.cards.rollUpgradeChoices(partner.upgradeCards, 3, partner.role);
      var aiPick = NS.engine.ai.autoChooseUpgradeCard(partner, aiChoices);
      if (aiPick) {
        var aiDef = NS.data.cards.upgradeCards[aiPick];
        if (aiDef) {
          var aiCap = aiDef.maxStacks || aiDef.maxLevel || 3;
          partner.upgradeCards[aiPick] = Math.min(aiCap, (partner.upgradeCards[aiPick] || 0) + 1);
          recomputeActorMods(partner);
        } else {
          applyFallbackSupplyCard(partner, aiPick);
        }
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
    if (!def) {
      if (!applyFallbackSupplyCard(p, cardId)) return false;
    } else {
      var curStacks = NS.data.cards.countStageCardStacks ? NS.data.cards.countStageCardStacks(p.stageCards, cardId) : (p.stageCards.indexOf(cardId) !== -1 ? 1 : 0);
      var capS = def.maxStacks || 3;
      if (curStacks < capS) {
        p.stageCards.push(cardId);
        recomputeActorMods(p);
      }
    }

    if (partner && NS.engine.ai && (!NS.engine.net || !NS.engine.net.isPeerHumanControlled())) {
      var aiChoices = NS.data.cards.rollStageChoices(run.chapterIndex, partner.weaponId, partner.stageCards, 3);
      var aiPick = NS.engine.ai.autoChooseStageCard(partner, aiChoices);
      if (aiPick) {
        var aiSDef = NS.data.cards.stageCards[aiPick];
        if (aiSDef) {
          var aiCur = NS.data.cards.countStageCardStacks ? NS.data.cards.countStageCardStacks(partner.stageCards, aiPick) : 0;
          if (aiCur < (aiSDef.maxStacks || 3)) {
            partner.stageCards.push(aiPick);
            recomputeActorMods(partner);
          }
        } else {
          applyFallbackSupplyCard(partner, aiPick);
        }
      }
    }

    run.pendingStageDraft = false;
    run.activeDraft = null;
    if (NS.engine.audio) NS.engine.audio.playPickup();
    advanceRewardQueue();
    return true;
  }

  function pickEliteRelic(relicId) {
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!run.activeDraft || (run.activeDraft.type !== 'elite_relic' && run.activeDraft.type !== 'boss_relic')) return false;
    if (!relicId || !NS.data.cards.relics[relicId]) return false;

    var isBossRel = run.activeDraft.type === 'boss_relic';
    if (isBossRel) run.pendingBossRelicDraft = false;
    else run.pendingEliteRelicDraft = false;
    run.activeDraft = null;

    if (p.relics.length < NS.config.RELIC_MAX_SLOTS) {
      equipRelicOnActor(p, relicId);
      if (partner && partner.relics.length < NS.config.RELIC_MAX_SLOTS && (!NS.engine.net || !NS.engine.net.isPeerHumanControlled())) {
        var aiRelic = NS.data.cards.rollRelic({ excludeIds: partner.relics, allowBoss: false });
        if (aiRelic) equipRelicOnActor(partner, aiRelic.id);
      }
      if (NS.engine.audio) NS.engine.audio.playPickup();
      if (NS.engine.ui) NS.engine.ui.showToast((isBossRel ? '獲得首領遺物：' : '獲得菁英遺物：') + NS.data.cards.relics[relicId].name);
    } else {
      run.pendingRelicDrop = relicId;
    }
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
      var scDef = NS.data.cards.stageCards[item.id];
      var scCur = NS.data.cards.countStageCardStacks ? NS.data.cards.countStageCardStacks(p.stageCards, item.id) : (p.stageCards.indexOf(item.id) !== -1 ? 1 : 0);
      if (scCur < ((scDef && scDef.maxStacks) || 3)) {
        p.stageCards.push(item.id);
        recomputeActorMods(p);
      }
    } else if (item.type === 'service_heal') {
      p.gold -= item.price;
      item.sold = true;
      p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.5));
      p.potionCharges = NS.config.POTION_MAX_CHARGES;
      p.potionProgress = 0;
      if (NS.engine.net && NS.engine.net.isCoopActive() && !NS.engine.net.isHost() && NS.engine.net.sendSelfNonCombatSync) {
        NS.engine.net.sendSelfNonCombatSync({ hp: p.hp, maxHp: p.maxHp, potionCharges: p.potionCharges, reason: 'shop' });
      }
    }

    if (NS.engine.audio) NS.engine.audio.playPickup();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged(NS.state.mode);
    return true;
  }

  function isCoopAltarConsensusActive() {
    var run = NS.state.run;
    var net = NS.engine.net;
    return !!(
      run && run.active && run.mode === 'coop' &&
      net && net.isCoopActive && net.isCoopActive() &&
      net.isPeerHumanControlled && net.isPeerHumanControlled()
    );
  }

  function notifyAltarVoteUi() {
    if (!NS.engine.ui) return;
    if (NS.engine.ui.onAltarVoteStateChanged) {
      NS.engine.ui.onAltarVoteStateChanged();
    } else if (NS.engine.ui.onModeChanged) {
      NS.engine.ui.onModeChanged(NS.state.mode);
    }
  }

  function openRoomInteractModal(opts) {
    var o = opts || {};
    var run = NS.state.run;
    var target = run && run.roomInteractTarget;
    if (!run || !run.active || !target) return false;
    if (target.kind === 'event' && (run.eventResolved || target.resolved)) {
      if (NS.engine.ui) NS.engine.ui.showToast('祭壇已啟動，本房無法重複操作');
      return false;
    }
    if (target.resolved) return false;
    if (!o.fromNetwork && NS.state.mode !== 'noncombat') return false;
    if (target.kind === 'shop') {
      NS.state.mode = 'shop';
    } else if (target.kind === 'camp') {
      if (run.campResolved) return false;
      NS.state.mode = 'camp';
    } else if (target.kind === 'event') {
      if (!run.activeEvent) return false;
      if (!run.altarVotes) run.altarVotes = { P1: -1, P2: -1 };
      if (!o.preserveVotes) {
        run.altarVotes = { P1: -1, P2: -1 };
        run.altarConsensusTimer = 0;
        run.altarConsensusChoice = -1;
      }
      NS.state.mode = 'event';
      if (!o.fromNetwork && isCoopAltarConsensusActive() && NS.engine.net && NS.engine.net.sendAltarOpen) {
        NS.engine.net.sendAltarOpen(run.currentNodeId);
      }
    } else {
      return false;
    }
    run.activeInteractPrompt = null;
    if (NS.engine.audio && !o.silent) NS.engine.audio.playUiClick();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged(NS.state.mode);
    return true;
  }

  function closeRoomInteractModal() {
    var run = NS.state.run;
    if (!run || !run.active) return false;
    if (NS.state.mode === 'shop' || NS.state.mode === 'camp' || NS.state.mode === 'event') {
      if (NS.state.mode === 'event' && isCoopAltarConsensusActive()) {
        // In co-op altar consensus, closing modal without consensus cancels local vote cleanly
        var netC = NS.engine.net;
        var slotC = (netC && netC.getLocalSlot) ? netC.getLocalSlot() : 'P1';
        if (run.altarVotes && run.altarVotes[slotC] !== -1) {
          run.altarVotes[slotC] = -1;
          run.altarConsensusTimer = 0;
          run.altarConsensusChoice = -1;
          if (netC && netC.sendAltarVote) netC.sendAltarVote(-1, slotC);
        }
      }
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

    var peerIsHuman = !!(NS.engine.net && NS.engine.net.isCoopActive && NS.engine.net.isCoopActive() && NS.engine.net.isPeerHumanControlled && NS.engine.net.isPeerHumanControlled());

    if (option === 'rest') {
      p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.6));
      p.potionCharges = NS.config.POTION_MAX_CHARGES;
      p.potionProgress = 0;
      // Phase 6.1: Camp is 100% independent per human player in co-op; only heal AI partner in solo mode!
      if (partner && !peerIsHuman) {
        partner.hp = Math.min(partner.maxHp, partner.hp + Math.round(partner.maxHp * 0.6));
        partner.potionCharges = NS.config.POTION_MAX_CHARGES;
      }
      if (peerIsHuman && NS.engine.net && !NS.engine.net.isHost() && NS.engine.net.sendSelfNonCombatSync) {
        NS.engine.net.sendSelfNonCombatSync({ hp: p.hp, maxHp: p.maxHp, potionCharges: p.potionCharges, reason: 'camp' });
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

  function applyAltarVote(optionIndex, opts) {
    var o = opts || {};
    var run = NS.state.run;
    if (!run || !run.active || run.eventResolved || !run.activeEvent) return false;
    var idx = (typeof optionIndex === 'number') ? (optionIndex | 0) : -1;
    if (idx >= run.activeEvent.choices.length) return false;

    var net = NS.engine.net;
    var slot = o.slot || (net && net.getLocalSlot ? net.getLocalSlot() : 'P1');
    if (slot !== 'P1' && slot !== 'P2') slot = 'P1';
    if (!run.altarVotes) run.altarVotes = { P1: -1, P2: -1 };
    run.altarVotes[slot] = idx;

    if (!o.fromNetwork) {
      if (net && net.sendAltarVote) net.sendAltarVote(idx, slot);
      if (NS.engine.audio && !o.silent) NS.engine.audio.playUiClick();
    } else if (NS.state.mode !== 'event' && run.activeEvent && !run.eventResolved) {
      openRoomInteractModal({ fromNetwork: true, preserveVotes: true, silent: true });
    }

    var v1 = run.altarVotes.P1;
    var v2 = run.altarVotes.P2;
    if (v1 >= 0 && v2 >= 0 && v1 === v2) {
      if (run.altarConsensusChoice !== v1) {
        run.altarConsensusChoice = v1;
        run.altarConsensusTimer = 1.0;
      }
    } else {
      run.altarConsensusChoice = -1;
      run.altarConsensusTimer = 0;
    }
    notifyAltarVoteUi();
    return true;
  }

  function commitEventAltarChoice(choiceIndex, opts) {
    var o = opts || {};
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!run || !run.active || run.eventResolved || !run.activeEvent) return false;
    var ch = run.activeEvent.choices[choiceIndex];
    if (!ch) return false;

    if (o.outcomeSeed !== undefined && o.outcomeSeed !== null) {
      NS.utils.initPrng(o.outcomeSeed >>> 0, 0);
    }

    // Permanent one-time lock BEFORE applying outcome so repeat triggers are impossible!
    run.eventResolved = true;
    run.altarConsensusTimer = 0;
    run.altarConsensusChoice = -1;
    run.altarVotes = { P1: -1, P2: -1 };

    if (ch.hpCostPct) {
      p.hp = Math.max(1, p.hp - Math.round(p.maxHp * ch.hpCostPct));
      if (partner && !o.fromNetwork) partner.hp = Math.max(1, partner.hp - Math.round(partner.maxHp * ch.hpCostPct));
    }
    if (ch.healPct) {
      p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * ch.healPct));
      if (partner) partner.hp = Math.min(partner.maxHp, partner.hp + Math.round(partner.maxHp * ch.healPct));
    }
    if (ch.potionAdd) {
      p.potionCharges = Math.min(NS.config.POTION_MAX_CHARGES, p.potionCharges + ch.potionAdd);
      if (partner) partner.potionCharges = Math.min(NS.config.POTION_MAX_CHARGES, partner.potionCharges + ch.potionAdd);
    }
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
      run.roomInteractTarget.label = '祭壇已啟動';
      run.activeInteractPrompt = null;
    }
    if (_env && _env.setEventResolved) _env.setEventResolved(true);
    else if (_env && _env.setInteractRingVisible) _env.setInteractRingVisible(false);

    var ambushRoll = NS.utils.prng();
    if (ch.ambushChance > 0 && ambushRoll < ch.ambushChance) {
      run.ambushActive = true;
      run.currentWave = 1;
      run.totalWaves = 1;
      run.waveQueue = [];
      NS.state.mode = 'dungeon';
      if (_env && _env.setAmbushState) _env.setAmbushState(true);
      var chData = NS.data.chapters.chapters[run.chapterId] || NS.data.chapters.chapters.ch1_mist;
      if (!o.fromNetwork) {
        spawnWave(chData.ambushWave);
      }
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
      if (NS.engine.audio) NS.engine.audio.playPickup();
      advanceRewardQueue();
    }
    return true;
  }

  function chooseEventOption(choiceIndex, opts) {
    var run = NS.state.run;
    if (!run || !run.active || run.eventResolved || !run.activeEvent) return false;
    if (isCoopAltarConsensusActive()) {
      return applyAltarVote(choiceIndex, opts);
    }
    return commitEventAltarChoice(choiceIndex, opts);
  }

  function applyAltarCommit(msg) {
    if (!msg || msg.optionIndex === undefined) return false;
    return commitEventAltarChoice(msg.optionIndex | 0, {
      outcomeSeed: msg.outcomeSeed,
      fromNetwork: true
    });
  }

  function onCoopPeerDisconnectedInAltar() {
    var run = NS.state.run;
    if (!run || !run.active) return false;
    if (NS.state.mode === 'event' && run.activeEvent && !run.eventResolved) {
      run.altarConsensusTimer = 0;
      run.altarConsensusChoice = -1;
      run.altarVotes = { P1: -1, P2: -1 };
      if (NS.engine.ui) NS.engine.ui.showToast('隊友已離線，切換為單人祭壇抉擇');
      notifyAltarVoteUi();
      return true;
    }
    return false;
  }

  function applyPeerNonCombatSync(msg) {
    var partner = NS.state.partner;
    if (!partner || !msg) return false;
    if (msg.maxHp !== undefined && msg.maxHp > 0) partner.maxHp = Math.max(1, Math.round(msg.maxHp));
    if (msg.hp !== undefined) partner.hp = Math.max(0, Math.min(partner.maxHp, Math.round(msg.hp)));
    if (msg.potionCharges !== undefined) partner.potionCharges = Math.max(0, Math.min(NS.config.POTION_MAX_CHARGES, msg.potionCharges | 0));
    return true;
  }

  function isCoopRouteConsensusActive() {
    var run = NS.state.run;
    var net = NS.engine.net;
    return !!(run && run.active && run.mode === 'coop' && net && net.isCoopActive() && net.isPeerHumanControlled && net.isPeerHumanControlled());
  }

  function getValidNextNodeIds() {
    var run = NS.state.run;
    if (!run || !run.active) return [];
    var cur = getMapNode(run.currentNodeId);
    if (!cur) return [];
    var arr = cur.nextIds || cur.next || [];
    return arr.slice();
  }

  function notifyRouteMapUi() {
    if (!NS.engine.ui) return;
    if (NS.engine.ui.onRouteMapStateChanged) {
      NS.engine.ui.onRouteMapStateChanged();
    } else if (NS.engine.ui.onModeChanged) {
      NS.engine.ui.onModeChanged(NS.state.mode);
    }
  }

  function openRouteMap(mode, opts) {
    var o = opts || {};
    var run = NS.state.run;
    if (!run || !run.active || !Array.isArray(run.mapNodes) || run.mapNodes.length === 0) return false;
    var targetMode = (mode === 'readonly') ? 'readonly' : 'select';

    if (targetMode === 'select') {
      var nextIds = getValidNextNodeIds();
      if (nextIds.length === 0) {
        if (run.chapterId !== 'ch3_void') {
          if (!run.pendingChapterAdvance) {
            run.pendingChapterAdvance = {
              nextChapterId: run.chapterId === 'ch1_mist' ? 'ch2_forge' : 'ch3_void',
              fromChapterId: run.chapterId
            };
          }
          openChapterSummaryModal();
          return true;
        }
        finalizeRunSummary(true, 'clear');
        return true;
      }
      run.routeMapOpen = true;
      run.routeMapMode = 'select';
      run.routeVotes = { P1: null, P2: null };
      run.routeConsensusTimer = 0;
      run.routeConsensusNodeId = null;
      run.routeSelectedNodeId = nextIds[0] || null;
      NS.state.mode = 'map';

      var net = NS.engine.net;
      if (!o.fromNetwork && run.mode === 'coop' && net && net.isCoopActive() && net.broadcastRouteMapOpen) {
        net.broadcastRouteMapOpen(run.currentNodeId, run.currentLayer || 1);
      }
      syncBgmForGameState();
      if (NS.engine.ui && NS.engine.ui.onModeChanged) NS.engine.ui.onModeChanged('map');
      return true;
    }

    if (run.routeMapOpen && run.routeMapMode === 'select') return false;
    run.routeMapOpen = true;
    run.routeMapMode = 'readonly';
    run.routeSelectedNodeId = run.currentNodeId;
    syncBgmForGameState();
    notifyRouteMapUi();
    return true;
  }

  function closeRouteMap() {
    var run = NS.state.run;
    if (!run || !run.routeMapOpen) return false;
    if (run.routeMapMode !== 'readonly') return false;
    run.routeMapOpen = false;
    run.routeSelectedNodeId = null;
    syncBgmForGameState();
    notifyRouteMapUi();
    return true;
  }

  function triggerPortalRouteMap() {
    var run = NS.state.run;
    if (!run || !run.active || !run.portalOpen) return false;
    if (NS.state.mode !== 'noncombat') return false;
    if (run.pendingChapterAdvance && run.pendingChapterAdvance.nextChapterId) {
      return openChapterSummaryModal();
    }
    return openRouteMap('select');
  }

  function isCoopChapterSummaryConsensusActive() {
    var run = NS.state.run;
    var net = NS.engine.net;
    return !!(
      run && run.active && run.mode === 'coop' &&
      net && net.isCoopActive && net.isCoopActive() &&
      net.isPeerHumanControlled && net.isPeerHumanControlled()
    );
  }

  function openChapterSummaryModal() {
    var run = NS.state.run;
    var p = NS.state.player;
    if (!run || !run.active) return false;
    var fromChId = run.chapterId || 'ch1_mist';
    if (fromChId === 'ch3_void') return false;
    var nextChId = (run.pendingChapterAdvance && run.pendingChapterAdvance.nextChapterId) ||
      (fromChId === 'ch1_mist' ? 'ch2_forge' : 'ch3_void');

    run.pendingChapterAdvance = {
      nextChapterId: nextChId,
      fromChapterId: fromChId
    };
    run.portalOpen = false;
    if (_env && _env.setPortalOpen) _env.setPortalOpen(false);
    run.activeDraft = null;
    run.routeMapOpen = false;
    run.bossCleared = false;

    if (!run.chapterSummaryReady || run.chapterSummaryReadyFor !== nextChId) {
      run.chapterSummaryReady = { P1: false, P2: false };
      run.chapterSummaryReadyFor = nextChId;
    }

    var pArch = (p && NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(p.weaponId)
      : (p ? p.role : 'melee');
    var ec = run.earnedCurrencies || { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
    var minBank = fromChId === 'ch2_forge' ? 165 : 70;
    var bankedCrystal = Math.max(minBank, Math.round(ec.crystal || 0));
    var bankedRole = pArch === 'ranged'
      ? Math.max(minBank, Math.round(ec.ranged_glyph || 0))
      : Math.max(minBank, Math.round(ec.melee_seal || 0));

    run.chapterSummary = {
      fromChapterId: fromChId,
      nextChapterId: nextChId,
      chapterNum: fromChId === 'ch2_forge' ? 2 : 1,
      titleBadge: fromChId === 'ch2_forge' ? '第二章通關 · 熔核鍛造場' : '第一章通關 · 迷霧遺跡',
      ctaLabel: nextChId === 'ch3_void' ? '前往第三章 · 虛空聖殿' : '前往第二章 · 熔核鍛造場',
      roomsCleared: Math.max(1, run.totalRoomsClearedInRun || run.countedRoomsCleared || 0),
      elitesCleared: Math.max(0, run.totalElitesClearedInRun || run.elitesCleared || 0),
      kills: Math.max(0, run.killsThisRun || 0),
      sharedLevel: run.sharedLevel || 1,
      gold: p ? (p.gold || 0) : 0,
      roleArchetype: pArch,
      relics: p && Array.isArray(p.relics) ? p.relics.slice() : [],
      bankedCurrencies: {
        crystal: bankedCrystal,
        melee_seal: pArch === 'melee' ? bankedRole : 0,
        ranged_glyph: pArch === 'ranged' ? bankedRole : 0
      }
    };

    NS.state.mode = 'chapter_summary';
    syncBgmForGameState();
    if (NS.engine.ui && NS.engine.ui.onModeChanged) {
      NS.engine.ui.onModeChanged('chapter_summary');
    }
    return true;
  }

  function notifyChapterSummaryUi() {
    if (!NS.engine.ui) return;
    if (NS.engine.ui.onChapterSummaryStateChanged) {
      NS.engine.ui.onChapterSummaryStateChanged();
    } else if (NS.engine.ui.onModeChanged) {
      NS.engine.ui.onModeChanged(NS.state.mode);
    }
  }

  function confirmChapterSummaryNext(opts) {
    var o = opts || {};
    var run = NS.state.run;
    if (!run || !run.active || NS.state.mode !== 'chapter_summary' || !run.chapterSummary) return false;
    var nextChId = run.chapterSummary.nextChapterId;
    if (!nextChId) return false;

    if (!isCoopChapterSummaryConsensusActive()) {
      if (NS.engine.audio && !o.silent) NS.engine.audio.playUiClick();
      return advanceToNextChapter({ nextChapterId: nextChId });
    }

    var net = NS.engine.net;
    var slot = o.slot || (net && net.getLocalSlot ? net.getLocalSlot() : 'P1');
    if (slot !== 'P1' && slot !== 'P2') slot = 'P1';
    if (!run.chapterSummaryReady || run.chapterSummaryReadyFor !== nextChId) {
      run.chapterSummaryReady = { P1: false, P2: false };
      run.chapterSummaryReadyFor = nextChId;
    }
    run.chapterSummaryReady[slot] = true;
    if (!o.fromNetwork) {
      if (net && net.sendChapterSummaryReady) net.sendChapterSummaryReady(nextChId, slot);
      if (NS.engine.audio && !o.silent) NS.engine.audio.playUiClick();
    }

    notifyChapterSummaryUi();

    if (run.chapterSummaryReady.P1 && run.chapterSummaryReady.P2) {
      if (net && net.isHost && net.isHost()) {
        return advanceToNextChapter({ nextChapterId: nextChId });
      }
    }
    return true;
  }

  function applyChapterSummaryReady(msg) {
    if (!msg) return false;
    var run = NS.state.run;
    if (!run || !run.active) return false;
    var targetNext = msg.nextChapterId ||
      (run.chapterSummary && run.chapterSummary.nextChapterId) ||
      (run.pendingChapterAdvance && run.pendingChapterAdvance.nextChapterId) ||
      (run.chapterId === 'ch1_mist' ? 'ch2_forge' : 'ch3_void');
    var slot = (msg.slot === 'P1' || msg.slot === 'P2') ? msg.slot : 'P2';
    if (!run.chapterSummaryReady || run.chapterSummaryReadyFor !== targetNext) {
      run.chapterSummaryReady = { P1: false, P2: false };
      run.chapterSummaryReadyFor = targetNext;
    }
    run.chapterSummaryReady[slot] = true;

    if (NS.state.mode === 'chapter_summary') {
      notifyChapterSummaryUi();
      var net = NS.engine.net;
      if (run.chapterSummaryReady.P1 && run.chapterSummaryReady.P2 && net && net.isHost && net.isHost()) {
        return advanceToNextChapter({ nextChapterId: targetNext });
      }
    }
    return true;
  }

  function onCoopPeerDisconnectedInChapterSummary() {
    var run = NS.state.run;
    if (!run || !run.active) return false;
    if (NS.state.mode === 'chapter_summary' && run.chapterSummary) {
      run.chapterSummaryReady = { P1: false, P2: false };
      if (NS.engine.ui) NS.engine.ui.showToast('隊友已離線，切換為單人前往下一章');
      notifyChapterSummaryUi();
      return true;
    }
    return false;
  }

  function advanceToNextChapter(opts) {
    resetAllCombatInputs();
    var o = opts || {};
    var run = NS.state.run;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!run || !run.active) return false;

    var nextChapterId = o.nextChapterId ||
      (run.pendingChapterAdvance && run.pendingChapterAdvance.nextChapterId) ||
      (run.chapterId === 'ch1_mist' ? 'ch2_forge' : (run.chapterId === 'ch2_forge' ? 'ch3_void' : null));
    if (!nextChapterId || !NS.data.chapters || !NS.data.chapters.chapters[nextChapterId]) return false;

    var chDef = NS.data.chapters.chapters[nextChapterId];
    var nextIdx = typeof chDef.index === 'number' ? chDef.index : (nextChapterId === 'ch3_void' ? 2 : 1);
    var salt = nextIdx === 1 ? 0x2c91a3f5 : 0x5f3759df;
    var baseSeed = (run.matchSeed || NS.state.matchSeed || 1337) >>> 0;
    var nextRouteSeed = o.nextRouteSeed ? (o.nextRouteSeed >>> 0) : ((((baseSeed ^ salt) + nextIdx * 7919) >>> 0) || 202652);

    var net = NS.engine.net;
    if (run.mode === 'coop' && net && net.isCoopActive() && net.isHost() && !o.fromNetwork) {
      if (net.broadcastChapterAdvance) net.broadcastChapterAdvance(nextChapterId, nextRouteSeed);
    }

    // Ensure previous chapter recorded as cleared in run state
    if (!Array.isArray(run.chaptersClearedInRun)) run.chaptersClearedInRun = [];
    if (run.chapterId && run.chaptersClearedInRun.indexOf(run.chapterId) === -1) {
      run.chaptersClearedInRun.push(run.chapterId);
    }

    NS.utils.initPrng(nextRouteSeed, o.prngStep || 0);
    var mapInfo = NS.data.chapters.generateChapterRouteMap(nextChapterId, nextRouteSeed);

    // 100% Full HP Heal & Revive on BOTH player and partner — 100% preserving cards, relics, level, gold & stats!
    var actors = [p, partner];
    for (var ai = 0; ai < actors.length; ai++) {
      var ac = actors[ai];
      if (!ac) continue;
      restoreStandingRig(ac);
      ac.downed = false;
      ac.spectating = false;
      ac.bleedTimer = 0;
      ac.reviveProgress = 0;
      ac.actionState = 'IDLE';
      ac.reloading = false;
      ac.reloadTimer = 0;
      ac.cdDodge = 0;
      ac.cdSkill1 = 0;
      ac.cdSkill2 = 0;
      ac.voidErosionTimer = 0;
      ac.shieldHp = 0;
      ac.shieldTimer = 0;
      recomputeActorMods(ac);
      ac.hp = ac.maxHp;
      ac.ammo = ac.maxAmmo;
      ac.potionCharges = NS.config.POTION_MAX_CHARGES;
      ac.potionProgress = 0;
    }

    // Swap run state cleanly into next chapter Layer 1
    run.chapterId = nextChapterId;
    run.chapterIndex = nextIdx;
    run.routeThemeKey = mapInfo.themeKey || (nextIdx === 2 ? 'void_star_chart' : 'forge_blueprint');
    run.routeMapHash = mapInfo.hash || '';
    run.totalLayers = mapInfo.totalLayers || 9;
    run.mapNodes = mapInfo.nodes;
    run.currentNodeId = 'n_start';
    run.currentLayer = 1;
    run.visitedNodeIds = ['n_start'];
    run.clearedNodeIds = [];
    run.countedRoomsCleared = 0;
    run.elitesCleared = 0;
    run.totalCountedTarget = mapInfo.minCountedRooms || 5;
    run.portalOpen = false;
    run.roomCleared = false;
    run.bossCleared = false;
    run.pendingChapterAdvance = null;
    run.chapterSummary = null;
    run.chapterSummaryReady = { P1: false, P2: false };
    run.chapterSummaryReadyFor = null;
    run.pendingBossRelicDraft = false;
    run.pendingEliteRelicDraft = false;
    run.pendingStageDraft = false;
    run.pendingRelicDrop = null;
    run.activeDraft = null;
    run.routeMapOpen = false;
    run.routeVotes = { P1: null, P2: null };
    run.routeConsensusTimer = 0;
    run.routeConsensusNodeId = null;
    run.routeSelectedNodeId = null;
    if (NS.engine.ui && NS.engine.ui.hideChapterSummaryModal) {
      NS.engine.ui.hideChapterSummaryModal();
    }

    enterMapNode('n_start', { forceRebuild: true, suppressStageEnter: true, fromNetwork: !!o.fromNetwork });

    // Golden starlight full-heal VFX on arrival in new chapter Layer 1
    if (p) {
      spawnVfxMesh('ring', { x: p.x, z: p.z, color: 0xfde047, targetRadius: 3.4, life: 0.55 });
      spawnVfxMesh('pillar', { x: p.x, z: p.z, color: 0x34d399, life: 0.48 });
    }
    if (partner) {
      spawnVfxMesh('ring', { x: partner.x, z: partner.z, color: 0xfde047, targetRadius: 3.0, life: 0.52 });
    }

    var bannerTitle = nextChapterId === 'ch3_void'
      ? '第三章 · 虛空聖殿'
      : '第二章 · 熔核鍛造場';
    var bannerSub = '全隊生命 100% 回復 · 構築完整繼承';
    run.chapterTransitionTitle = bannerTitle;
    run.chapterTransitionSub = bannerSub;
    run.chapterTransitionTimer = 1.8;

    if (NS.engine.audio) NS.engine.audio.playLevelUp();
    if (NS.engine.ui && NS.engine.ui.showChapterTransitionBanner) {
      NS.engine.ui.showChapterTransitionBanner(bannerTitle, bannerSub, 1.8);
    }
    return true;
  }

  function applyChapterAdvance(msg) {
    if (!msg || !msg.nextChapterId) return false;
    return advanceToNextChapter({
      nextChapterId: msg.nextChapterId,
      nextRouteSeed: msg.nextRouteSeed,
      prngStep: msg.prngStep || 0,
      fromNetwork: true
    });
  }

  function voteRouteNode(nodeId, opts) {
    var o = opts || {};
    var run = NS.state.run;
    if (!run || !run.active || !run.routeMapOpen || run.routeMapMode !== 'select') return false;
    var validNext = getValidNextNodeIds();
    if (validNext.indexOf(nodeId) === -1) return false;

    if (!isCoopRouteConsensusActive()) {
      if (o.quickDepart && run.routeSelectedNodeId === nodeId) {
        return commitSoloRouteNode(nodeId);
      }
      run.routeSelectedNodeId = nodeId;
      if (NS.engine.audio && !o.silent) NS.engine.audio.playUiClick();
      notifyRouteMapUi();
      return true;
    }

    var net = NS.engine.net;
    var slot = o.slot || (net && net.getLocalSlot ? net.getLocalSlot() : 'P1');
    if (slot !== 'P1' && slot !== 'P2') slot = 'P1';
    if (!run.routeVotes) run.routeVotes = { P1: null, P2: null };
    run.routeVotes[slot] = nodeId;
    if (!o.fromNetwork) {
      run.routeSelectedNodeId = nodeId;
      if (net && net.sendRouteMapVote) net.sendRouteMapVote(nodeId, slot);
      if (NS.engine.audio && !o.silent) NS.engine.audio.playUiClick();
    }

    var v1 = run.routeVotes.P1;
    var v2 = run.routeVotes.P2;
    if (v1 && v2 && v1 === v2 && validNext.indexOf(v1) !== -1) {
      if (run.routeConsensusNodeId !== v1) {
        run.routeConsensusNodeId = v1;
        run.routeConsensusTimer = 1.0;
      }
    } else {
      run.routeConsensusNodeId = null;
      run.routeConsensusTimer = 0;
    }
    notifyRouteMapUi();
    return true;
  }

  function commitSoloRouteNode(nodeId) {
    var run = NS.state.run;
    if (!run || !run.active || !run.routeMapOpen || run.routeMapMode !== 'select') return false;
    if (isCoopRouteConsensusActive()) return false;
    var targetId = nodeId || run.routeSelectedNodeId;
    var validNext = getValidNextNodeIds();
    if (!targetId || validNext.indexOf(targetId) === -1) return false;
    if (NS.engine.audio) NS.engine.audio.playUiClick();
    return enterMapNode(targetId);
  }

  function applyRouteMapCommit(msg) {
    if (!msg || !msg.targetNodeId) return false;
    var run = NS.state.run;
    if (!run || !run.active) return false;
    if (msg.prngStep !== undefined && NS.state.matchSeed) {
      NS.utils.initPrng(NS.state.matchSeed, msg.prngStep);
    }
    run.routeConsensusTimer = 0;
    run.routeConsensusNodeId = null;
    return enterMapNode(msg.targetNodeId, { fromNetwork: true });
  }

  function onCoopPeerDisconnectedInRouteMap() {
    var run = NS.state.run;
    if (!run || !run.active) return false;
    if (run.routeMapOpen && run.routeMapMode === 'select') {
      run.routeConsensusTimer = 0;
      run.routeConsensusNodeId = null;
      var net = NS.engine.net;
      var localSlot = (net && net.getLocalSlot) ? net.getLocalSlot() : 'P1';
      var myVote = run.routeVotes ? run.routeVotes[localSlot] : null;
      var validNext = getValidNextNodeIds();
      if (myVote && validNext.indexOf(myVote) !== -1) {
        run.routeSelectedNodeId = myVote;
      } else if (!run.routeSelectedNodeId || validNext.indexOf(run.routeSelectedNodeId) === -1) {
        run.routeSelectedNodeId = validNext[0] || null;
      }
      if (NS.engine.ui) NS.engine.ui.showToast('隊友已離線，切換為單人啟程模式');
      notifyRouteMapUi();
      return true;
    }
    return false;
  }

  function onBothCoopPlayersReady() {
    var run = NS.state.run;
    if (!run.active) return false;
    return openRouteMap('select');
  }

  function confirmNonCombatReady() {
    var run = NS.state.run;
    if (!run.active) return false;
    if (run.pendingChapterAdvance && run.pendingChapterAdvance.nextChapterId) {
      return openChapterSummaryModal();
    }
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
    run.roomCleared = true;
    shutdownRoomTraps();

    if (!Array.isArray(run.chaptersClearedInRun)) run.chaptersClearedInRun = [];
    if (run.chapterId && run.chaptersClearedInRun.indexOf(run.chapterId) === -1) {
      run.chaptersClearedInRun.push(run.chapterId);
    }
    run.bossesDefeatedInRun = (run.bossesDefeatedInRun || 0) + 1;

    var chData = NS.data.chapters.chapters[run.chapterId] || NS.data.chapters.chapters.ch1_mist;
    var nextChapterId = run.chapterId === 'ch1_mist'
      ? 'ch2_forge'
      : (run.chapterId === 'ch2_forge' ? 'ch3_void' : null);
    var bossObjDef = NS.data.chapters.enemies[chData.bossId];
    var bossDispName = (bossObjDef && bossObjDef.name) || '遠古樹靈守衛';

    awardRunMetaCurrencies(55, 50, 45);
    if (NS.engine.audio) NS.engine.audio.playLevelUp();

    if (nextChapterId) {
      // Phase 5.4 Continuous 3-Chapter Flow (Ch1 & Ch2 Boss):
      // 1. Boss Loot: Relic 3-Pick (chains to 6/6 replace if full) -> 2. Stage Card 3-Pick -> 3. Immediately Open Inter-Chapter Summary Modal!
      run.bossCleared = false;
      run.portalOpen = false;
      if (_env && _env.setPortalOpen) _env.setPortalOpen(false);
      run.pendingChapterAdvance = {
        nextChapterId: nextChapterId,
        fromChapterId: run.chapterId
      };
      run.chapterSummary = null;
      if (!run.chapterSummaryReady || run.chapterSummaryReadyFor !== nextChapterId) {
        run.chapterSummaryReady = { P1: false, P2: false };
        run.chapterSummaryReadyFor = nextChapterId;
      }
      run.pendingBossRelicDraft = true;
      run.pendingStageDraft = true;
      run.pendingEliteRelicDraft = false;
      run.pendingRelicDrop = null;
      run.rewardQueueTotal =
        ((run.pendingClassChange && !run.classChangeDone) ? 1 : 0) +
        (run.pendingUpgradeDrafts || 0) + 2;
      run.rewardQueueIndex = 0;

      if (NS.engine.ui) NS.engine.ui.showToast('擊敗' + bossDispName + '！領取首領戰利後前往下一章');
      advanceRewardQueue();
      return;
    }

    // Chapter 3 Final Boss (Void Weaver) -> Final Glory Clear!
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

    run.pendingClassChange = false;
    run.pendingUpgradeDrafts = 0;
    run.pendingStageDraft = false;
    run.pendingBossRelicDraft = false;
    run.pendingChapterAdvance = null;
    run.pendingRelicDrop = chData.bossRelicId || 'boss_void_crown';

    if (NS.engine.ui) NS.engine.ui.showToast('擊敗' + bossDispName + '！全三章遠征制霸達成');

    advanceRewardQueue();
  }

  function finalizeRunSummary(victory, reason) {
    var run = NS.state.run;
    if (!run.active && run.summary) return run.summary;

    var chId = (run && run.chapterId) ? run.chapterId : 'ch1_mist';
    if (victory && chId !== 'ch3_void') {
      // Phase 5.4 Unbypassable Hard Guard: Ch1 / Ch2 victory MUST NEVER open final Return-to-Lobby summary!
      if (run && run.active) {
        if (!run.pendingChapterAdvance) {
          run.pendingChapterAdvance = {
            nextChapterId: chId === 'ch1_mist' ? 'ch2_forge' : 'ch3_void',
            fromChapterId: chId
          };
        }
        openChapterSummaryModal();
      }
      return null;
    }

    var p = NS.state.player;
    var partner = NS.state.partner;
    var meta = NS.state.meta;
    if (!meta.currencies) meta.currencies = { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
    if (!meta.stats) meta.stats = NS.createDefaultMetaSave().stats;
    if (!meta.clearedChapters) meta.clearedChapters = { diff_1: [], diff_2: [], diff_3: [] };
    if (!meta.weaponClears) meta.weaponClears = NS.createDefaultMetaSave().weaponClears;

    // Phase 5.2 / 5.4 Cumulative 3-Chapter Expedition Economy:
    // Diff I Baseline (× diffMult 1.0x / 1.75x / 2.8x + firstClearBonus):
    // - Wipe in Ch1 (Room 3-4): 18-28
    // - Cleared Ch1, Wipe in Ch2: 65-85
    // - Cleared Ch1+Ch2, Wipe in Ch3: 160-200
    // - Full 3-Chapter Clear (Ch3 Boss): 280-340 (+60 first-clear bonus)
    var diff = Math.max(1, Math.min(3, run.difficulty || 1));
    var diffDef = (NS.data.chapters && NS.data.chapters.difficulties && NS.data.chapters.difficulties['diff_' + diff]) || { metaMult: 1.0 };
    var diffMult = diffDef.metaMult || (diff === 3 ? 2.8 : (diff === 2 ? 1.75 : 1.0));
    var econBase = (NS.data.chapters && NS.data.chapters.economyBaselines && NS.data.chapters.economyBaselines[chId]) ||
      { wipeMin: 18, wipeMax: 28, clearBase: 50, clearMin: 45, clearMax: 55, firstClearBonus: 25 };

    var diffKey = 'diff_' + diff;
    var alreadyClearedChapter = !!(meta.clearedChapters[diffKey] && meta.clearedChapters[diffKey].indexOf(chId) !== -1);
    var firstClearBonus = 0;
    var basePerCurrency = 0;
    var roomsCleared = Math.max(0, run.countedRoomsCleared | 0);
    var totalRoomsRun = Math.max(roomsCleared, run.totalRoomsClearedInRun | 0);
    var totalElitesRun = Math.max(run.elitesCleared || 0, run.totalElitesClearedInRun || 0);
    var chaptersClearedList = Array.isArray(run.chaptersClearedInRun) ? run.chaptersClearedInRun.slice() : [];
    var chaptersClearedCount = chaptersClearedList.length;
    var kills = Math.max(0, run.killsThisRun | 0);
    var pPoiseBreaks = (p && p.stats ? p.stats.poiseBreaks : 0);

    if (victory && chId === 'ch3_void') {
      // Full 3-Chapter Expedition Victory: 280-340 Diff I baseline + 60 first-clear bonus
      var rawFull = 285 + Math.min(55, Math.floor(kills * 0.35) + totalElitesRun * 5 + pPoiseBreaks * 2 + Math.floor(totalRoomsRun * 1.5));
      basePerCurrency = Math.round(NS.utils.clamp(rawFull, 280, 340) * diffMult);
      if (!alreadyClearedChapter) {
        firstClearBonus = Math.round(60 * diffMult);
      }
    } else if (chaptersClearedCount >= 2 || chId === 'ch3_void') {
      // Wiped in Chapter 3 after clearing Ch1+Ch2: 160-200 Diff I baseline
      var rawWipe3 = 162 + roomsCleared * 5 + Math.min(18, totalElitesRun * 3 + Math.floor(kills * 0.14) + pPoiseBreaks);
      basePerCurrency = Math.round(NS.utils.clamp(rawWipe3, 160, 200) * diffMult);
    } else if (chaptersClearedCount === 1 || chId === 'ch2_forge') {
      // Wiped in Chapter 2 after clearing Ch1: 65-85 Diff I baseline
      var rawWipe2 = 66 + roomsCleared * 3 + Math.min(10, totalElitesRun * 2 + Math.floor(kills * 0.12) + pPoiseBreaks);
      basePerCurrency = Math.round(NS.utils.clamp(rawWipe2, 65, 85) * diffMult);
    } else {
      // Wiped in Chapter 1: 18-28 at Room 3-4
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
    if (NS.engine.save && NS.engine.save.markHasPlayed) {
      NS.engine.save.markHasPlayed(meta);
    }

    // Update persistent combat achievement stats
    meta.stats.totalRuns = (meta.stats.totalRuns || 0) + 1;
    meta.stats.totalKills = (meta.stats.totalKills || 0) + kills;
    meta.stats.totalPoiseBreaks = (meta.stats.totalPoiseBreaks || 0) + pPoiseBreaks;
    meta.stats.bestNoHitRooms = Math.max(meta.stats.bestNoHitRooms || 0, run.noHitRoomsCleared || 0);
    meta.stats.maxLevelReached = Math.max(meta.stats.maxLevelReached || 1, run.sharedLevel || 1);
    meta.stats.maxRelicsHeld = Math.max(meta.stats.maxRelicsHeld || 0, p && p.relics ? p.relics.length : 0);

    var prevUnlockedSkins = (meta.cosmetics && Array.isArray(meta.cosmetics.unlockedSkins))
      ? meta.cosmetics.unlockedSkins.slice()
      : [];
    var prevUnlockedDiff = meta.unlockedDifficulty || 1;
    var prevWeaponAura = !!meta.weaponAuraUnlocked;

    if (victory) {
      meta.stats.totalClears = (meta.stats.totalClears || 0) + 1;
      meta.stats.highestDiffCleared = Math.max(meta.stats.highestDiffCleared || 0, diff);
      if (pArch === 'melee') meta.stats.meleeClears = (meta.stats.meleeClears || 0) + 1;
      else meta.stats.rangedClears = (meta.stats.rangedClears || 0) + 1;

      var clearedToRecord = (chId === 'ch3_void')
        ? ['ch1_mist', 'ch2_forge', 'ch3_void']
        : [chId];
      for (var cri = 0; cri < clearedToRecord.length; cri++) {
        var rChId = clearedToRecord[cri];
        if (meta.clearedChapters && Array.isArray(meta.clearedChapters[diffKey]) && meta.clearedChapters[diffKey].indexOf(rChId) === -1) {
          meta.clearedChapters[diffKey].push(rChId);
        }
        if (p && p.weaponId && meta.weaponClears[p.weaponId] && Array.isArray(meta.weaponClears[p.weaponId][diffKey])) {
          if (meta.weaponClears[p.weaponId][diffKey].indexOf(rChId) === -1) {
            meta.weaponClears[p.weaponId][diffKey].push(rChId);
          }
        }
      }

      // Phase 5.2 Unlock Progression:
      // Clearing Full 3-Chapter Expedition (Ch3 Boss) unlocks next difficulty (I -> II -> III), Tier 2/3 mastery skin & Diff III universal aura!
      var chNum = chId === 'ch3_void' ? 3 : (chId === 'ch2_forge' ? 2 : 1);
      if (chNum < 3) {
        meta.unlockedChapter = Math.min(3, Math.max(meta.unlockedChapter || 1, chNum + 1));
      } else {
        meta.unlockedChapter = 3;
      }
      var clearedAll3 = meta.clearedChapters[diffKey] &&
        meta.clearedChapters[diffKey].indexOf('ch1_mist') !== -1 &&
        meta.clearedChapters[diffKey].indexOf('ch2_forge') !== -1 &&
        meta.clearedChapters[diffKey].indexOf('ch3_void') !== -1;
      if (clearedAll3 || chId === 'ch3_void') {
        if (diff < 3) {
          meta.unlockedDifficulty = Math.min(3, Math.max(meta.unlockedDifficulty || 1, diff + 1));
        }
      }
      if (diff >= 3 && clearedAll3) {
        meta.weaponAuraUnlocked = true;
      }
    }

    var newlyUnlocked = (NS.data.meta && NS.data.meta.evaluateAchievements)
      ? NS.data.meta.evaluateAchievements(meta)
      : [];
    run.newAchievements = newlyUnlocked;

    var newlyUnlockedSkins = [];
    if (meta.cosmetics && Array.isArray(meta.cosmetics.unlockedSkins)) {
      var skinCatalog = (NS.data.meta && (NS.data.meta.skins || NS.data.meta.weaponSkins)) || {};
      for (var ski = 0; ski < meta.cosmetics.unlockedSkins.length; ski++) {
        var skId = meta.cosmetics.unlockedSkins[ski];
        if (prevUnlockedSkins.indexOf(skId) === -1) {
          var skObj = skinCatalog[skId];
          newlyUnlockedSkins.push({
            id: skId,
            name: (skObj && skObj.name) || skId,
            tier: (skObj && skObj.tier) || 2
          });
        }
      }
    }
    var unlockedNextDiff = (meta.unlockedDifficulty || 1) > prevUnlockedDiff ? meta.unlockedDifficulty : 0;
    var weaponAuraNewlyUnlocked = !prevWeaponAura && !!meta.weaponAuraUnlocked;
    var diff3ClearedCount = (meta.clearedChapters && Array.isArray(meta.clearedChapters.diff_3))
      ? meta.clearedChapters.diff_3.length
      : 0;

    if (NS.engine.save && NS.engine.save.bumpSaveRevision) {
      NS.engine.save.bumpSaveRevision(meta);
    }
    if (NS.engine.save && NS.engine.save.saveLocal) {
      NS.engine.save.saveLocal(meta);
    }
    if (NS.engine.save && NS.engine.save.scheduleAutoCloudUpload) {
      NS.engine.save.scheduleAutoCloudUpload(victory ? 'run_victory' : 'run_defeat');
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
      chapterId: chId,
      chapterName: (NS.data.chapters.chapters[chId] || NS.data.chapters.chapters.ch1_mist).name,
      reachedChapterLabel: chId === 'ch3_void' ? '第三章' : (chId === 'ch2_forge' ? '第二章' : '第一章'),
      reachedLayer: run.currentLayer || 1,
      totalLayers: run.totalLayers || 9,
      chaptersClearedCount: chaptersClearedCount,
      bossesDefeatedCount: run.bossesDefeatedInRun || 0,
      isCh3GloryClear: !!(victory && chId === 'ch3_void'),
      newlyUnlockedSkins: newlyUnlockedSkins,
      unlockedNextDiff: unlockedNextDiff,
      weaponAuraNewlyUnlocked: weaponAuraNewlyUnlocked,
      weaponAuraUnlocked: !!meta.weaponAuraUnlocked,
      diff3ClearedCount: diff3ClearedCount,
      roomsCleared: totalRoomsRun,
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
    syncBgmForGameState();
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
    resetAllCombatInputs();
    if (roomOrVariant === 'lobby' || roomOrVariant === 'lobby_campfire') {
      returnToLobby();
      return true;
    }
    var isCh3Jump = typeof roomOrVariant === 'string' && roomOrVariant.indexOf('ch3_') === 0;
    var isCh2Jump = typeof roomOrVariant === 'string' && roomOrVariant.indexOf('ch2_') === 0;
    var targetCh = isCh3Jump ? 'ch3_void' : (isCh2Jump ? 'ch2_forge' : 'ch1_mist');
    var chMismatch = (isCh3Jump && NS.state.run.chapterId !== 'ch3_void') ||
      (isCh2Jump && NS.state.run.chapterId !== 'ch2_forge') ||
      (!isCh2Jump && !isCh3Jump && typeof roomOrVariant === 'string' && roomOrVariant.indexOf('ch1_') === 0 && NS.state.run.chapterId !== 'ch1_mist');
    if (!NS.state.run.active || chMismatch) {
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

  // ==================== PHASE 5.1 AUTO-AIM SCORING, HYSTERESIS & MANUAL MAGNETISM ====================

  function getAutoAimRangeForWeapon(w) {
    if (w && w.role === 'ranged') {
      return (NS.config && NS.config.AUTO_AIM_RANGE_RANGED) || 15.5;
    }
    return (NS.config && NS.config.AUTO_AIM_RANGE_MELEE) || 7.5;
  }

  function findAutoLockTarget(x, z, maxRange, actorFacing, prevTargetId) {
    var effRange = Math.max(1.0, maxRange || 10.0);
    var hyst = (NS.config && NS.config.AUTO_AIM_HYSTERESIS_BONUS) || 0.15;
    var hasFacing = (typeof actorFacing === 'number' && Number.isFinite(actorFacing));
    var best = null;
    var bestScore = Infinity;

    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (!en || en.hp <= 0) continue;
      var d = NS.utils.dist2D(x, z, en.x, en.z);
      if (d > effRange + (en.radius || 0.5)) continue;

      // 60% Distance + 25% Facing Angle + 15% Target Priority (Mechanic Core/Crystal > Low-HP > Boss/Elite > Mob)
      var distNorm = NS.utils.clamp(d / effRange, 0, 1);
      var angNorm = 0.0;
      if (hasFacing && d > 0.05) {
        var toYaw = NS.utils.dirToYaw(en.x - x, en.z - z);
        var diffRad = Math.abs(Math.atan2(Math.sin(toYaw - actorFacing), Math.cos(toYaw - actorFacing)));
        angNorm = NS.utils.clamp(diffRad / Math.PI, 0, 1);
      }
      var isBossMechanic = (en.defId === 'furnace_core' || en.defId === 'void_crystal' || !!en.isTotem);
      var hpFrac = en.maxHp > 0 ? (en.hp / en.maxHp) : 1.0;
      var prioNorm = isBossMechanic ? 0.0 : (hpFrac <= 0.35 ? 0.15 : ((en.isBoss || en.isElite) ? 0.35 : 0.80));

      var score = distNorm * 0.60 + angNorm * 0.25 + prioNorm * 0.15;
      // 15% Switching Hysteresis: keep current target unless a rival is >15% better
      if (prevTargetId && en.id === prevTargetId) {
        score *= (1.0 - hyst);
      }
      if (score < bestScore) {
        bestScore = score;
        best = en;
      }
    }
    return best;
  }

  function applyManualAimMagnetism(actor, rawDir) {
    if (!actor || !rawDir) return null;
    var len = Math.hypot(rawDir.x || 0, rawDir.z || 0);
    if (len < 0.0001) return null;
    var nx = rawDir.x / len;
    var nz = rawDir.z / len;
    var w = getWeapon(actor.weaponId);
    var maxRange = getAutoAimRangeForWeapon(w);
    var rawYaw = NS.utils.dirToYaw(nx, nz);
    var maxRad = (((NS.config && NS.config.MANUAL_AIM_MAGNETISM_DEG) || 10) * Math.PI) / 180;

    var bestTarget = null;
    var bestAng = maxRad + 0.0001;
    var bestDist = Infinity;
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var en = NS.state.enemies[i];
      if (!en || en.hp <= 0) continue;
      var d = NS.utils.dist2D(actor.x, actor.z, en.x, en.z);
      if (d < 0.1 || d > maxRange + (en.radius || 0.5)) continue;
      var tYaw = NS.utils.dirToYaw(en.x - actor.x, en.z - actor.z);
      var angErr = Math.abs(Math.atan2(Math.sin(tYaw - rawYaw), Math.cos(tYaw - rawYaw)));
      if (angErr <= maxRad && (angErr < bestAng - 0.015 || (Math.abs(angErr - bestAng) <= 0.015 && d < bestDist))) {
        bestAng = angErr;
        bestDist = d;
        bestTarget = en;
      }
    }
    if (bestTarget) {
      var tdx = bestTarget.x - actor.x;
      var tdz = bestTarget.z - actor.z;
      var td = Math.hypot(tdx, tdz) || 1;
      return { x: tdx / td, z: tdz / td, magnetized: true, target: bestTarget };
    }
    return { x: nx, z: nz, magnetized: false, target: null };
  }

  function getResolvedAimForActor(actor, aimDir, allowAutoLock, range) {
    var w = getWeapon(actor.weaponId);
    var effRange = range || getAutoAimRangeForWeapon(w);
    if (aimDir && (Math.abs(aimDir.x) > 0.001 || Math.abs(aimDir.z) > 0.001)) {
      if (aimDir.manual && actor && actor.isPlayer) {
        var mag = applyManualAimMagnetism(actor, aimDir);
        if (mag) return { x: mag.x, z: mag.z, target: mag.target, magnetized: mag.magnetized };
      }
      var len = Math.sqrt(aimDir.x * aimDir.x + aimDir.z * aimDir.z) || 1;
      return { x: aimDir.x / len, z: aimDir.z / len, target: null, magnetized: false };
    }
    if (allowAutoLock) {
      var prevId = (actor && actor.isPlayer && NS.state.input) ? NS.state.input.aimLockedTargetId : null;
      var target = findAutoLockTarget(actor.x, actor.z, Math.max(effRange, getAutoAimRangeForWeapon(w)), actor.facing, prevId);
      if (actor && actor.isPlayer && NS.state.input) {
        NS.state.input.aimLockedTargetId = target ? target.id : null;
      }
      if (target) {
        var dx = target.x - actor.x;
        var dz = target.z - actor.z;
        var d = Math.sqrt(dx * dx + dz * dz) || 1;
        return { x: dx / d, z: dz / d, target: target, magnetized: false };
      }
    }
    var cur = NS.utils.yawToDir(actor.facing);
    return { x: cur.x, z: cur.z, target: null, magnetized: false };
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
    if (!boss || (boss.defId !== 'molten_colossus' && boss.defId !== 'void_weaver') || !boss.hasTwoBarPhase2 || (boss.phase || 1) >= 2) return false;
    var isVoidWeaver = (boss.defId === 'void_weaver');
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
    boss.laserActive = 0;
    boss.laserTimer = 0;
    boss.gravityActive = false;
    boss.gravityTimer = 0;
    if (boss.rig) {
      if (boss.rig.setStunned) boss.rig.setStunned(false);
      if (boss.rig.setFrozen) boss.rig.setFrozen(false);
      if (boss.rig.setBossPhase) boss.rig.setBossPhase(2);
      if (boss.rig.setLaserState) boss.rig.setLaserState(false, 0, 2, null, false, false);
      if (boss.rig.setGravityVortexVisible) boss.rig.setGravityVortexVisible(false);
    }
    spawnVfxMesh('ring', { x: boss.x, z: boss.z, color: isVoidWeaver ? 0xc084fc : 0xff4500, targetRadius: 7.4, life: 0.56 });
    spawnVfxMesh('ring', { x: boss.x, z: boss.z, color: isVoidWeaver ? 0xfde68a : 0xffe066, targetRadius: 5.2, life: 0.44 });
    spawnSparkSpray(boss.x, 2.2, boss.z, 10, { color: isVoidWeaver ? 0xe879f9 : 0xff9f1c, speed: 5.8, upSpeed: 5.2, life: 0.48 });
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
      if (isVoidWeaver) {
        NS.engine.ui.spawnFloatingText({ x: boss.x, y: 3.9, z: boss.z }, '階段 II · 織命覺醒！', 'heavy');
        NS.engine.ui.showToast('✦ 虛空織命者進入階段 II · 織命覺醒！展開星界光輪與雙持虛空光鐮！');
      } else {
        NS.engine.ui.spawnFloatingText({ x: boss.x, y: 3.9, z: boss.z }, '階段 II · 熔核覺醒！', 'heavy');
        NS.engine.ui.showToast('🔥 熔核鍛造巨像進入階段 II · 熔核覺醒！解放雙手超巨型熔核戰錘！');
      }
    }
    if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
      NS.engine.net.pushStateSyncNow();
    }
    return true;
  }

  function applyLifestealToActor(attacker, rawHealAmt, opts) {
    if (!attacker || attacker.downed || attacker.spectating) return { hpGain: 0, shieldGain: 0 };
    var amt = Number(rawHealAmt) || 0;
    if (amt <= 0) return { hpGain: 0, shieldGain: 0 };
    var o = opts || {};
    attacker.healAccumulator = (attacker.healAccumulator || 0) + amt;
    var whole = Math.floor(attacker.healAccumulator);
    if (whole < 1) return { hpGain: 0, shieldGain: 0 };
    attacker.healAccumulator -= whole;

    var missingHp = Math.max(0, attacker.maxHp - attacker.hp);
    var hpGain = Math.min(missingHp, whole);
    if (hpGain > 0) attacker.hp += hpGain;

    var shieldGain = 0;
    var overHeal = whole - hpGain;
    if (overHeal > 0 && o.allowOverhealShield) {
      var maxShield = Math.round(attacker.maxHp * 0.30);
      var prevShield = attacker.shieldHp || 0;
      attacker.shieldHp = Math.min(maxShield, prevShield + overHeal);
      shieldGain = Math.max(0, attacker.shieldHp - prevShield);
      if (shieldGain > 0) {
        attacker.shieldTimer = Math.max(attacker.shieldTimer || 0, 5.0);
      }
    }

    if (hpGain >= 1 && !o.silent) {
      if (NS.engine.ui) {
        NS.engine.ui.spawnFloatingText(
          { x: attacker.x + (NS.utils.prng() - 0.5) * 0.45, y: 2.35, z: attacker.z },
          '+' + hpGain,
          'heal'
        );
      }
      spawnVfxMesh('ring', { x: attacker.x, z: attacker.z, color: 0x34d399, targetRadius: 1.45, life: 0.24 });
    }
    return { hpGain: hpGain, shieldGain: shieldGain };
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

    // Phase 3B.2 / 6.2 Single-Source Authoritative Damage + 0ms Local Predicted Hit Feedback:
    // Whenever connected as GUEST (Lobby training_dummy OR Dungeon mobs/Boss), NEVER subtract hp/poise locally!
    // Play 0ms local visual hit-flash, sound, and predicted hit number; HOST HIT_RESULT + STATE_SYNC reconcile HP/poise!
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
      if (NS.engine.ui && attacker.isPlayer) {
        var predBonus = (mods.dmgPct || 0) + (o.isCharge ? (mods.chargeDmgPct || 0) : 0);
        var predDmg = Math.max(1, Math.round((o.dmg || 20) * (1 + predBonus) * (o.dmgMult && o.dmgMult > 0 ? o.dmgMult : 1)));
        enemy._lastPredictedHitAt = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        NS.engine.ui.spawnFloatingText(
          { x: enemy.x + (NS.utils.prng() - 0.5) * 0.5, y: 2.0, z: enemy.z },
          String(predDmg),
          o.heavy ? 'heavy' : 'dmg'
        );
      }
      return;
    }

    var forceCrit = !!o.guaranteedCrit || !!attacker.postDodgeCritBuff;
    var critChance = w.critChance + (mods.critChance || 0) + (o.bonusCrit || 0);
    if (w.id === 'melee_dualblade' && (attacker.postDodgeCritBonusTimer || 0) > 0) {
      critChance += 0.25;
    }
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

    // Phase 4A/4B Heavy Shield Bulwark & Rift Guardian: frontal 120-deg cone blocks 65% damage unless poise-broken/frozen!
    var frontalBlocked = false;
    if ((enemy.defId === 'iron_bulwark' || enemy.defId === 'rift_guardian') && enemy.stunTimer <= 0 && enemy.frozenTimer <= 0 && !o.ignoreFrontalBlock) {
      var bDefBlk = NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies[enemy.defId];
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
          type: 'lava_spark', color: enemy.defId === 'rift_guardian' ? 0xc084fc : 0xfde047, speed: 3.4, upSpeed: 2.8, radius: 0.16, life: 0.24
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
    if (enemy.voidVulnTimer > 0) dmg *= (enemy.voidVulnMult || 1.22);
    if (enemy.armorShredTimer > 0) dmg *= 1.2;

    // Phase 4B Astral Hourglass: next hit after dodge applies 3.0s Astral Vulnerability (+22% dmg taken)!
    if ((attacker.dodgeNextVulnBuff || 0) > 0 && !o.fromPrismBounce) {
      var vSec = attacker.dodgeNextVulnBuff;
      attacker.dodgeNextVulnBuff = 0;
      enemy.voidVulnTimer = Math.max(enemy.voidVulnTimer || 0, vSec);
      enemy.voidVulnMult = Math.max(enemy.voidVulnMult || 1.0, 1.22);
      dmg *= 1.22;
      if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.65, z: enemy.z }, '星界易傷！', 'skill');
    }

    var finalDmg = Math.max(1, Math.round(dmg));
    enemy.hp = Math.max(0, enemy.hp - finalDmg);
    attacker.stats.dmgDealt += finalDmg;
    enemy.threat[attacker.id] = (enemy.threat[attacker.id] || 0) + finalDmg;

    // Phase 4B Weaver Rift Prism: hitting stunned or status-afflicted enemy bounces a violet starbolt to a nearby enemy (0.6s CD)!
    if ((mods.prismBounceCd || 0) > 0 && (attacker.prismBounceCdTimer || 0) <= 0 && !o.fromPrismBounce && !o.fromChainStorm) {
      var hasPrismCond = (enemy.stunTimer > 0 || enemy.burnTimer > 0 || enemy.poisonTimer > 0 || enemy.shockVulnTimer > 0 || enemy.slowTimer > 0 || enemy.frozenTimer > 0 || enemy.voidVulnTimer > 0);
      if (hasPrismCond) {
        var pRange = mods.prismBounceRange || 7.2;
        var pTarget = null;
        var pBestD = Infinity;
        for (var pbi = 0; pbi < NS.state.enemies.length; pbi++) {
          var pCand = NS.state.enemies[pbi];
          if (!pCand || pCand.hp <= 0 || pCand === enemy) continue;
          var pd = NS.utils.dist2D(enemy.x, enemy.z, pCand.x, pCand.z);
          if (pd <= pRange && pd < pBestD) {
            pBestD = pd;
            pTarget = pCand;
          }
        }
        if (pTarget) {
          attacker.prismBounceCdTimer = mods.prismBounceCd || 0.6;
          spawnVfxMesh('jagged_lightning', {
            x1: enemy.x, y1: 1.35, z1: enemy.z,
            x2: pTarget.x, y2: 1.35, z2: pTarget.z,
            color: 0xc084fc, coreColor: 0xfde68a,
            segments: 5, thickness: 0.92, life: 0.28
          });
          applyDamageToEnemy(attacker, pTarget, {
            dmg: Math.max(10, Math.round(finalDmg * (mods.prismBounceDmgPct || 0.55))),
            poise: 8,
            color: 0xc084fc,
            fromPrismBounce: true
          });
        }
      }
    }

    // Phase 6.2 Dualblade T3-A 嗜血暴擊流: fractional healAccumulator + minimum crit heal floor + overheal temporary shield + emerald VFX!
    var totalLifestealHeal = 0;
    if (isCrit && w.id === 'melee_dualblade' && mods.dbCritLifestealPct > 0) {
      var rawVamp = Math.max(0.85, finalDmg * mods.dbCritLifestealPct);
      var vampRes = applyLifestealToActor(attacker, rawVamp, { allowOverhealShield: true });
      totalLifestealHeal += vampRes.hpGain;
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
      var rawFrenzyHeal = Math.max(0.75, finalDmg * w.skill2.lifestealRatio);
      var frenzyRes = applyLifestealToActor(attacker, rawFrenzyHeal, { allowOverhealShield: false });
      totalLifestealHeal += frenzyRes.hpGain;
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

    // Phase 4A.3 / 4B True 2-Bar Boss: Bar 1 reaching 0 triggers 2.2s invulnerable Phase 2 Awakening instead of dying!
    var triggeredPhase2 = false;
    if (!enemy.isDummy && enemy.hp <= 0 && (enemy.defId === 'molten_colossus' || enemy.defId === 'void_weaver') && enemy.hasTwoBarPhase2 && (enemy.phase || 1) < 2) {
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
        lifestealHeal: totalLifestealHeal,
        attackerHp: Math.round(attacker.hp || 0),
        attackerShieldHp: Math.round(attacker.shieldHp || 0),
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
      var nowHitMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      var hadRecentPrediction = creditLocal && enemy._lastPredictedHitAt && (nowHitMs - enemy._lastPredictedHitAt < 180);
      if (!hadRecentPrediction || msg.isCrit || msg.brokePoise) {
        NS.engine.ui.spawnFloatingText(
          { x: enemy.x, y: 2.0, z: enemy.z },
          String(msg.dmg) + (msg.isCrit ? '!' : ''),
          msg.isCrit ? 'crit' : (msg.heavy ? 'heavy' : 'dmg')
        );
      }
    }
    if (creditActor && msg.lifestealHeal > 0) {
      if (msg.attackerHp !== undefined && Number(msg.attackerHp) > 0) {
        creditActor.hp = Math.min(creditActor.maxHp, Math.max(creditActor.hp, Number(msg.attackerHp)));
      } else {
        creditActor.hp = Math.min(creditActor.maxHp, creditActor.hp + Number(msg.lifestealHeal));
      }
      if (msg.attackerShieldHp !== undefined && Number(msg.attackerShieldHp) >= 0) {
        creditActor.shieldHp = Number(msg.attackerShieldHp);
      }
      if (NS.engine.ui) {
        NS.engine.ui.spawnFloatingText(
          { x: creditActor.x + (NS.utils.prng() - 0.5) * 0.45, y: 2.35, z: creditActor.z },
          '+' + Math.round(msg.lifestealHeal),
          'heal'
        );
      }
      spawnVfxMesh('ring', { x: creditActor.x, z: creditActor.z, color: 0x34d399, targetRadius: 1.45, life: 0.24 });
    }
    if (msg.dummyReset && NS.engine.ui) {
      NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.9, z: enemy.z }, '木樁重置 +HP', 'heal');
    }
    if (!enemy.isDummy && enemy.hp <= 0 && !(enemy.hasTwoBarPhase2 && (enemy.phase || 1) < 2)) {
      despawnEnemyVisual(enemy);
      var idxHit = NS.state.enemies.indexOf(enemy);
      if (idxHit !== -1) NS.state.enemies.splice(idxHit, 1);
      reconcileSceneEnemyMeshes();
    }
    return true;
  }

  function applyAuthoritativeKillEvent(msg) {
    if (!msg || !msg.enemyId) return false;
    var deadMap = getDeadEnemyMap();
    deadMap[msg.enemyId] = true;
    var found = false;
    for (var i = NS.state.enemies.length - 1; i >= 0; i--) {
      if (NS.state.enemies[i].id === msg.enemyId) {
        var en = NS.state.enemies[i];
        en.hp = 0;
        onDungeonEnemyKilled(en, true);
        NS.state.enemies.splice(i, 1);
        found = true;
        break;
      }
    }
    if (!found) {
      despawnEnemyVisual(null, msg.enemyId);
    }
    reconcileSceneEnemyMeshes();
    return true;
  }

  function applyEnemyRowsFromSnapshot(rows, allowSpawnMissing, snapPositions) {
    if (!Array.isArray(rows) || !NS.engine.net) return;
    var dq = NS.engine.net.dq;
    var snapDist = (NS.config && NS.config.COOP_LERP_SNAP_DIST) || 4.5;
    var liveIds = {};
    var deadMap = getDeadEnemyMap();

    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var eid = row[0];
      var isDummyRow = !!row[13];
      var rowHp = Math.max(0, row[3]);
      var rowTrans = row[24] !== undefined ? dq(row[24]) : 0;
      // Phase 6.1 Tombstone Guard: NEVER respawn or update an already-dead enemy from delayed/out-of-order STATE_SYNC!
      if (!isDummyRow && (deadMap[eid] || (rowHp <= 0 && rowTrans <= 0))) {
        deadMap[eid] = true;
        continue;
      }
      liveIds[eid] = true;
      var ex = dq(row[1]);
      var ez = dq(row[2]);
      var en = findEnemyById(eid);
      var justSpawned = false;
      if (!en && allowSpawnMissing && row[12] && !isDummyRow) {
        en = spawnEnemyFromDef(row[12], ex, ez);
        if (en) {
          var prevAutoId = en.id;
          if (prevAutoId !== eid) {
            if (_enemyMeshRegistry[prevAutoId]) {
              _enemyMeshRegistry[eid] = _enemyMeshRegistry[prevAutoId];
              delete _enemyMeshRegistry[prevAutoId];
            }
            en.id = eid;
            if (en.rig && en.rig.group && en.rig.group.userData) {
              en.rig.group.userData._enemyId = eid;
            }
          }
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
          } else if (en.defId === 'astral_arbiter') {
            en.weaponKey = en.phase >= 2 ? 'dual_void_greatswords' : 'astral_halberd';
            if (en.rig && en.rig.setWeaponPhase) en.rig.setWeaponPhase(en.phase);
            if (prevPh < 2 && en.phase >= 2 && NS.engine.ui) {
              NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.1, z: en.z }, '星界裁決・雙劍解放！', 'heavy');
            }
          } else if (en.defId === 'molten_colossus' || en.defId === 'void_weaver') {
            if (en.rig && en.rig.setBossPhase) en.rig.setBossPhase(en.phase);
            if (prevPh < 2 && en.phase >= 2) {
              if (NS.engine.audio && NS.engine.audio.playBossPhase2Roar) NS.engine.audio.playBossPhase2Roar();
              if (NS.engine.camera) NS.engine.camera.addShake(0.42, 0.30);
              if (NS.engine.ui) {
                if (en.defId === 'void_weaver') {
                  NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.9, z: en.z }, '階段 II · 織命覺醒！', 'heavy');
                  NS.engine.ui.showToast('✦ 虛空織命者進入階段 II · 織命覺醒！');
                } else {
                  NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.9, z: en.z }, '階段 II · 熔核覺醒！', 'heavy');
                  NS.engine.ui.showToast('🔥 熔核鍛造巨像進入階段 II · 熔核覺醒！');
                }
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
        if (row[25] !== undefined) en.laserActive = row[25] | 0;
        if (row[26] !== undefined) en.laserAngle = dq(row[26]);
        if (row[27] !== undefined && row[27] >= 2) en.laserCount = row[27] | 0;
        if (row[28] !== undefined) en.gravityActive = !!row[28];
        if (row[29] !== undefined && typeof row[29] === 'string') en.aiState = row[29];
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
        despawnEnemyVisual(loc);
        NS.state.enemies.splice(j, 1);
      }
    }
    reconcileSceneEnemyMeshes();
    syncDynamicTotemObstacles(true);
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
      if (remoteSnap[14] !== undefined) partner.voidErosionTimer = Math.max(0, dq(remoteSnap[14]));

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

    // Phase 6.1 Self-Authoritative Movement: NEVER rubber-band local GUEST (x, z) on routine STATE_SYNC!
    // Only snap local position when msg.forceSnap === true or explicit room-change/revive forceSnapPositions!
    if (localSnap && p) {
      var allowLocalSnap = !!(o.forceSnapPositions || msg.forceSnap);
      if (allowLocalSnap) {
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
      if (localSnap[14] !== undefined) p.voidErosionTimer = Math.max(0, dq(localSnap[14]));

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
          var isRectSync = (vOpts.trapType === 'steam_jet' || vOpts.trapType === 'radial_channel' || vOpts.trapType === 'astral_beam' || vOpts.trapType === 'void_radial_channel' || vOpts.trapType === 'ch3_void_fissure' || vOpts.trapType === 'ch3_obelisk_tether');
          lvTarget = {
            id: row[0],
            trapType: vOpts.trapType,
            shape: vOpts.trapType === 'ch3_spire_ripple' ? 'ring' : (vOpts.trapType === 'ch3_orrery_sweep' ? 'sweep' : (isRectSync ? 'rect' : 'circle')),
            x: dq(row[1]),
            z: dq(row[2]),
            radius: dq(row[3]) || 2.15,
            length: vOpts.length,
            width: vOpts.width,
            facing: vOpts.facing,
            sweepDelta: 1.25,
            innerR: 2.65,
            outerR: 11.2,
            bandHalfW: 0.78,
            phase: 'idle',
            timer: 1,
            phaseDur: 1,
            visual: vVis
          };
          localVents.push(lvTarget);
        }
        if (lvTarget) {
          lvTarget.x = dq(row[1]);
          lvTarget.z = dq(row[2]);
          if (row[8] !== undefined) lvTarget.length = dq(row[8]);
          if (row[9] !== undefined) lvTarget.width = dq(row[9]);
          if (row[10] !== undefined) lvTarget.facing = dq(row[10]);
          lvTarget.phase = row[4] === 2 ? 'erupt' : (row[4] === 1 ? 'warn' : 'idle');
          lvTarget.timer = Math.max(0, dq(row[5]));
          lvTarget.phaseDur = Math.max(0.05, dq(row[6]));
          if (lvTarget.visual) {
            if (lvTarget.visual.group) {
              lvTarget.visual.group.position.set(lvTarget.x, 0, lvTarget.z);
              if (lvTarget.shape === 'rect' || lvTarget.shape === 'sweep') lvTarget.visual.group.rotation.y = lvTarget.facing;
            }
            if (lvTarget.visual.setLength && lvTarget.length > 0.1) lvTarget.visual.setLength(lvTarget.length);
            if (lvTarget.visual.syncTowerBeam) lvTarget.visual.syncTowerBeam();
            if (lvTarget.visual.setPhase) {
              var vProg = 1 - NS.utils.clamp(lvTarget.timer / lvTarget.phaseDur, 0, 1);
              lvTarget.visual.setPhase(lvTarget.phase, vProg);
            }
          }
        }
      }
      NS.state.lavaVents = localVents;
    }
    if ((msg.portalOpen !== undefined || msg.phase === 'card') && NS.state.run && NS.state.run.active) {
      var nextOpenSync = !!msg.portalOpen;
      var hostEnteredReward = (msg.phase === 'card');
      if ((nextOpenSync || hostEnteredReward) && NS.state.mode === 'dungeon' && !NS.state.run.roomCleared) {
        NS.state.run.waveQueue = [];
        onRoomCombatCleared();
      }
      if (!!NS.state.run.portalOpen !== nextOpenSync) {
        NS.state.run.portalOpen = nextOpenSync;
        if (nextOpenSync) {
          NS.state.run.roomCleared = true;
          shutdownRoomTraps();
        }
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
      var wasInRun = !!NS.state.run.active;
      if (wasInRun) {
        buildLobbySceneAndDummy();
      }
      applyAuthoritativeStateSync(msg, { forceSnapPositions: wasInRun });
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
      var mapInfo = NS.data.chapters.generateChapterRouteMap(chapterId, seed);
      run.matchSeed = seed;
      run.routeThemeKey = mapInfo.themeKey || 'mist_parchment';
      run.routeMapHash = mapInfo.hash || '';
      run.totalLayers = mapInfo.totalLayers || 9;
      run.mapNodes = mapInfo.nodes;
      run.visitedNodeIds = Array.isArray(msg.visitedNodeIds) ? msg.visitedNodeIds.slice() : ['n_start'];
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
    if (Array.isArray(msg.deadEnemyIds)) {
      var dMapFs = getDeadEnemyMap();
      for (var dmi = 0; dmi < msg.deadEnemyIds.length; dmi++) dMapFs[msg.deadEnemyIds[dmi]] = true;
    }
    if (msg.eventResolved && NS.state.run) {
      NS.state.run.eventResolved = true;
      NS.state.run.activeEvent = null;
      if (NS.state.run.roomInteractTarget && NS.state.run.roomInteractTarget.kind === 'event') {
        NS.state.run.roomInteractTarget.resolved = true;
        NS.state.run.roomInteractTarget.label = '祭壇已啟動';
      }
      if (_env && _env.setEventResolved) _env.setEventResolved(true);
    }

    var pFs = NS.state.player;
    var pOutOfBounds = !!(pFs && Math.hypot(pFs.x, pFs.z) > currentArenaRadius() + 1.5);
    // Phase 6.1: Only force-snap local GUEST coordinates on room rebuild or extreme out-of-bounds — NEVER rubberband on same-room reconnect/presence blip!
    applyAuthoritativeStateSync(msg, { forceSnapPositions: needRoomRebuild || pOutOfBounds || !!msg.forceSnap });

    if (msg.portalOpen && NS.state.run.active && !NS.state.run.portalOpen) {
      NS.state.run.portalOpen = true;
      NS.state.run.roomCleared = true;
      shutdownRoomTraps();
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
    if (enemy && (enemy.defId === 'furnace_core' || enemy.defId === 'void_crystal')) {
      syncDynamicTotemObstacles(false);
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
    if (NS.state.run && NS.state.run.active && NS.state.run.currentRoomIsElite) {
      baseGold = Math.round(baseGold * 1.4);
    }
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
      var totKillTxt = enemy.defId === 'furnace_core' ? '擊碎熔核爐芯！' : (enemy.defId === 'void_crystal' ? '擊碎虛空裂隙水晶！' : '擊碎再生圖騰！');
      NS.engine.ui.spawnFloatingText({ x: enemy.x, y: 2.3, z: enemy.z }, totKillTxt, 'poise');
    }
    despawnEnemyVisual(enemy);
    // When Boss dies, immediately destroy & clean up all remaining Sapling Totems / Boss-room adds (zero leftover geometry!)
    if (enemy.isBoss) {
      var curNodeKill = (NS.state.run && NS.state.run.active) ? getMapNode(NS.state.run.currentNodeId) : null;
      var inBossRoom = !!(curNodeKill && curNodeKill.type === 'boss');
      for (var ti = NS.state.enemies.length - 1; ti >= 0; ti--) {
        var sub = NS.state.enemies[ti];
        if (sub && sub !== enemy && (sub.isTotem || inBossRoom)) {
          sub.hp = 0;
          despawnEnemyVisual(sub);
          NS.state.enemies.splice(ti, 1);
        }
      }
    }
    reconcileSceneEnemyMeshes();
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

    // Phase 4B Void Erosion debuff: +15% damage taken on incoming hits!
    if ((actor.voidErosionTimer || 0) > 0 && !dOpts.fromVoidErosion) {
      dmg *= 1.15;
    }

    // Phase 4B Void Refract Cloak: auto-shield every 10s reduces single hit by 35% + knocks back enemies within 3.2m!
    if (actor.voidCloakReady && (mods.voidShieldDrPct || 0) > 0 && !dOpts.fromVoidErosion && !dOpts.fromMoltenBurn) {
      actor.voidCloakReady = false;
      actor.voidShieldCd = mods.voidShieldIntervalSec || 10.0;
      var cloakDr = NS.utils.clamp(mods.voidShieldDrPct, 0, 0.65);
      var cloakReduced = Math.round(dmg * cloakDr);
      dmg -= cloakReduced;
      actor.stats.dmgTakenBlocked += cloakReduced;
      var kbR = mods.voidShieldKnockbackR || 3.2;
      spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0xc084fc, targetRadius: kbR, life: 0.34 });
      for (var kbi2 = 0; kbi2 < NS.state.enemies.length; kbi2++) {
        var kbEn = NS.state.enemies[kbi2];
        if (!kbEn || kbEn.hp <= 0 || kbEn.isDummy || kbEn.isTotem) continue;
        var kdx2 = kbEn.x - actor.x;
        var kdz2 = kbEn.z - actor.z;
        var kd2 = Math.sqrt(kdx2 * kdx2 + kdz2 * kdz2);
        if (kd2 <= kbR + kbEn.radius) {
          var kbPush = kbEn.isBoss ? 0.9 : 2.35;
          var knx = kd2 > 0.01 ? kdx2 / kd2 : 1;
          var knz = kd2 > 0.01 ? kdz2 / kd2 : 0;
          kbEn.x += knx * kbPush;
          kbEn.z += knz * kbPush;
          clampEnemyToArena(kbEn);
        }
      }
      if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.45, z: actor.z }, '虛空折光 -35%！', 'skill');
    }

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
    // Phase 4B Void Weaver Crystal-Overload Void Erosion (4.0s DoT + 15% dmg taken!)
    if (dOpts.applyVoidErosion && actor.hp > 0 && !actor.downed) {
      actor.voidErosionTimer = 4.0;
      actor.voidErosionTickAccum = 0;
      if (NS.engine.ui) {
        NS.engine.ui.spawnFloatingText({ x: actor.x, y: 2.55, z: actor.z }, '✦ 虛空侵蝕!', 'heavy');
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
      if (actor.isPlayer) resetAllCombatInputs();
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
      // Phase 4B.4 Batched Magic Bow Energy Arrow: 4 DC instead of 8 DC (batched fins + wakes into 1 InstancedMesh!)
      _lastAttackAlign.vfx3dCounts.magicbow += 1;
      var shaftGeo = vfxGeo('energyArrowShaft', function () { return new THREE.CylinderGeometry(0.028, 0.028, 1.24, 6); });
      var headGeo = vfxGeo('energyArrowHead', function () { return new THREE.ConeGeometry(0.098, 0.34, 4); });
      var unitPGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });

      var isChain = !!o.carryChainLightning;
      var glowMat = new THREE.MeshBasicMaterial({ color: isChain ? 0xe879f9 : 0x38d9ff, transparent: true, opacity: 0.96, fog: false });
      var coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.99, fog: false });
      var wakeCyanMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: isChain ? 0xe879f9 : 0x38d9ff, transparent: true, opacity: 0.88,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;

      var aShaft = new THREE.Mesh(shaftGeo, coreMat);
      aShaft.rotation.x = Math.PI * 0.5;
      var aHead = new THREE.Mesh(headGeo, glowMat);
      aHead.rotation.x = Math.PI * 0.5;
      aHead.position.z = 0.72;
      var aWakeInst = new THREE.InstancedMesh(unitPGeo, wakeCyanMat, 4);
      var aD = new THREE.Object3D();
      aD.position.set(0, 0, -0.46); aD.rotation.set(Math.PI * 0.5, 0, 0); aD.scale.set(0.28, 0.34, 1); aD.updateMatrix(); aWakeInst.setMatrixAt(0, aD.matrix);
      aD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); aD.updateMatrix(); aWakeInst.setMatrixAt(1, aD.matrix);
      aD.position.set(0, 0, -1.02); aD.rotation.set(Math.PI * 0.5, 0, 0); aD.scale.set(0.32, 1.45, 1); aD.updateMatrix(); aWakeInst.setMatrixAt(2, aD.matrix);
      aD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); aD.updateMatrix(); aWakeInst.setMatrixAt(3, aD.matrix);
      aWakeInst.instanceMatrix.needsUpdate = true;
      group.add(aShaft, aHead, aWakeInst);
      addSoftSprite(group, 'vfx_impact_cross', isChain ? 0xe879f9 : 0x38d9ff, 0.92, 0.78, 0.78, 0, 0, 0.68);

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
      var pwWakeInst = new THREE.InstancedMesh(pwWakeGeo, pwWakeMat, 2);
      var pwD = new THREE.Object3D();
      pwD.position.set(0, 0, -1.15); pwD.rotation.set(Math.PI * 0.5, 0, 0); pwD.scale.set(1, 1, 1); pwD.updateMatrix(); pwWakeInst.setMatrixAt(0, pwD.matrix);
      pwD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); pwD.updateMatrix(); pwWakeInst.setMatrixAt(1, pwD.matrix);
      pwWakeInst.instanceMatrix.needsUpdate = true;
      group.add(pwShaft, pwHead, windWrap, pwWakeInst);
      addSoftSprite(group, 'vfx_soft_glow', 0xa7f3d0, 0.80, 0.92, 0.92, 0, 0, 0.78);
      group.userData.windCone = windWrap;
    } else if (o.isLongbowArrow) {
      // Phase 4B.4 Batched Longbow Normal Arrow: 4 DC instead of 7 DC!
      _lastAttackAlign.vfx3dCounts.longbow += 1;
      var lbShaftGeo = vfxGeo('lb_norm_shaft', function () { return new THREE.CylinderGeometry(0.036, 0.036, 1.38, 6); });
      var lbHeadGeo = vfxGeo('lb_norm_head', function () { return new THREE.ConeGeometry(0.105, 0.34, 4); });
      var lbUnitGeo = vfxGeo('vfxUnitPlane', function () { return new THREE.PlaneGeometry(1, 1); });
      var lbShaftMat = new THREE.MeshBasicMaterial({ color: 0xfde68a, fog: false });
      var lbHeadMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
      var lbWakeMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xffe082, transparent: true, opacity: 0.86,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 1;

      var lbShaft = new THREE.Mesh(lbShaftGeo, lbShaftMat);
      lbShaft.rotation.x = Math.PI * 0.5;
      var lbHead = new THREE.Mesh(lbHeadGeo, lbHeadMat);
      lbHead.rotation.x = Math.PI * 0.5;
      lbHead.position.z = 0.76;
      var lbWakeInst = new THREE.InstancedMesh(lbUnitGeo, lbWakeMat, 4);
      var lbD = new THREE.Object3D();
      lbD.position.set(0, 0, -0.58); lbD.rotation.set(Math.PI * 0.5, 0, 0); lbD.scale.set(0.24, 0.32, 1); lbD.updateMatrix(); lbWakeInst.setMatrixAt(0, lbD.matrix);
      lbD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); lbD.updateMatrix(); lbWakeInst.setMatrixAt(1, lbD.matrix);
      lbD.position.set(0, 0, -1.04); lbD.rotation.set(Math.PI * 0.5, 0, 0); lbD.scale.set(0.26, 1.28, 1); lbD.updateMatrix(); lbWakeInst.setMatrixAt(2, lbD.matrix);
      lbD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); lbD.updateMatrix(); lbWakeInst.setMatrixAt(3, lbD.matrix);
      lbWakeInst.instanceMatrix.needsUpdate = true;
      group.add(lbShaft, lbHead, lbWakeInst);
      addSoftSprite(group, 'vfx_soft_glow', 0xffe082, 0.72, 0.56, 0.56, 0, 0, 0.72);
    } else if (o.isCrossbowBolt) {
      // Phase 4B.4 Batched Crossbow & Turret Bolt: 3 DC instead of 5 DC (massive win during Dual Overdrive + Turret barrage!)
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
      var cbWakeInst = new THREE.InstancedMesh(cbWakeGeo, cbWakeMat, 2);
      var cbD = new THREE.Object3D();
      cbD.position.set(0, 0, -0.64); cbD.rotation.set(Math.PI * 0.5, 0, 0); cbD.scale.set(1, 1, 1); cbD.updateMatrix(); cbWakeInst.setMatrixAt(0, cbD.matrix);
      cbD.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0); cbD.updateMatrix(); cbWakeInst.setMatrixAt(1, cbD.matrix);
      cbWakeInst.instanceMatrix.needsUpdate = true;
      group.add(cbShaft, cbHead, cbWakeInst);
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
      homing: !!o.homing,
      homingTurnRate: o.homingTurnRate || 0,
      applyVoidErosion: !!o.applyVoidErosion,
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
      // Phase 4B.1 Calm Magic Bow Q Astrolabe Vortex: low-glare deep-indigo translucent astrolabe base + delicate pale-gold inward starlight streamlines & soft perimeter (ZERO blinding glare!)
      _lastAttackAlign.vfx3dCounts.magicbow += 1;
      var nebMat1 = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_astrolabe_vortex'), color: 0x6366f1, transparent: true, opacity: 0.42,
        side: THREE.DoubleSide, blending: THREE.NormalBlending, depthWrite: false, fog: false
      });
      var nebMat2 = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_astrolabe_vortex'), color: 0xfde68a, transparent: true, opacity: 0.36,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var nebMat3 = new THREE.MeshBasicMaterial({
        color: 0xa5b4fc, transparent: true, opacity: 0.38,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;

      vortexLayer1 = new THREE.Mesh(decalGeo, nebMat1);
      vortexLayer1.rotation.x = -Math.PI * 0.5;
      vortexLayer1.scale.set(rad * 2.08, rad * 2.08, 1);
      vortexLayer1.position.y = 0.058;

      vortexLayer2 = new THREE.Mesh(decalGeo, nebMat2);
      vortexLayer2.rotation.x = -Math.PI * 0.5;
      vortexLayer2.scale.set(rad * 1.94, rad * 1.94, 1);
      vortexLayer2.position.y = 0.082;

      var perimGeo = vfxGeo('mb_vortex_perim', function () { return new THREE.RingGeometry(0.95, 1.00, 36); });
      vortexLayer3 = new THREE.Mesh(perimGeo, nebMat3);
      vortexLayer3.rotation.x = -Math.PI * 0.5;
      vortexLayer3.scale.set(rad, rad, 1);
      vortexLayer3.position.y = 0.068;

      vortexCoreGlow = new THREE.Group();
      vortexCoreGlow.position.y = 0.32;
      addSoftSprite(vortexCoreGlow, 'vfx_soft_glow', 0x4f46e5, 0.30, 1.35, 1.35, 0, 0, 0);
      addSoftSprite(vortexCoreGlow, 'vfx_impact_cross', 0xfde68a, 0.42, 0.85, 0.85, 0, 0.04, 0);

      var filGeo = vfxGeo('mb_vortex_fil', function () { return new THREE.PlaneGeometry(0.11, 0.95); });
      var filGoldMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0xfde68a, transparent: true, opacity: 0.44,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var filIndMat = new THREE.MeshBasicMaterial({
        map: vfxTex('vfx_trail_grad'), color: 0x818cf8, transparent: true, opacity: 0.38,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      _lastAttackAlign.vfxAdditiveCount += 2;
      vortexStreams = [];
      for (var vsi = 0; vsi < 6; vsi++) {
        var stRibbon = new THREE.Mesh(filGeo, vsi % 2 === 0 ? filGoldMat : filIndMat);
        stRibbon.userData = { idx: vsi, phase: vsi / 6, baseAng: (vsi / 6) * Math.PI * 2 };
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
      vortexStyle: o.kind === 'vortex' ? 'calm_astrolabe' : '',
      maxLayerOpacity: o.kind === 'vortex' ? 0.44 : 1.0,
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
    var useAutoRelease = (!aimDir && actor.isPlayer && NS.state.input && NS.state.input.aimMode !== 'MANUAL' && !NS.state.input.aimDragged && NS.state.input.activeDevice !== 'keyboard');
    var resolved = useAutoRelease
      ? getResolvedAimForActor(actor, null, true, getAutoAimRangeForWeapon(w))
      : getResolvedAimForActor(actor, aimDir || fallbackDir, false, getAutoAimRangeForWeapon(w));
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
      if (actor.actionState === 'CHARGE' || NS.state.input.attackHeld) {
        NS.state.input.aimCancelByDodge = true;
      }
      NS.state.input.attackHeld = false;
      NS.state.input.attackHoldSec = 0;
      NS.state.input.isAiming = false;
      NS.state.input.aimDragged = false;
      NS.state.input.aimMode = 'AUTO';
      NS.state.input.aimLockedTargetId = null;
      if (_aimIndicator) _aimIndicator.visible = false;
      if (_aimTargetRing) _aimTargetRing.visible = false;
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
    if (actor.weaponId === 'melee_dualblade' && actor.computedMods && ((actor.computedMods.dbCritLifestealPct || 0) > 0 || actor.computedMods.activeT2Id === 'mel_t2_dualblade')) {
      actor.postDodgeCritBonusTimer = 1.8;
    }
    if (actor.computedMods && actor.computedMods.postDodgeHasteSec > 0) {
      actor.postDodgeHasteTimer = actor.computedMods.postDodgeHasteSec;
    }
    // Phase 4B Astral Hourglass: Dodge reduces Q/E cooldown by 1.5s + next hit applies 3.0s Astral Vuln!
    if (actor.computedMods && (actor.computedMods.dodgeSkillCdrSec || 0) > 0) {
      var hCdr = actor.computedMods.dodgeSkillCdrSec;
      actor.cdSkill1 = Math.max(0, (actor.cdSkill1 || 0) - hCdr);
      actor.cdSkill2 = Math.max(0, (actor.cdSkill2 || 0) - hCdr);
      actor.dodgeNextVulnBuff = Math.max(actor.dodgeNextVulnBuff || 0, actor.computedMods.dodgeNextVulnSec || 3.0);
      spawnVfxMesh('ring', { x: actor.x, z: actor.z, color: 0xc084fc, targetRadius: 2.1, life: 0.28 });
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
    if (NS.engine.save && NS.engine.save.bumpSaveRevision) {
      NS.engine.save.bumpSaveRevision(NS.state.meta);
    }
    if (NS.engine.save && NS.engine.save.saveLocal) {
      NS.engine.save.saveLocal(NS.state.meta);
    }
    if (NS.engine.save && NS.engine.save.scheduleAutoCloudUpload) {
      NS.engine.save.scheduleAutoCloudUpload('appearance_update');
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

  var _resettingCombatInputs = false;
  function resetAllCombatInputs(opts) {
    if (_resettingCombatInputs) return;
    _resettingCombatInputs = true;
    var o = opts || {};
    try {
      var inp = NS.state && NS.state.input;
      if (inp) {
        inp.moveX = 0;
        inp.moveZ = 0;
        inp.attackHeld = false;
        inp.attackHoldSec = 0;
        inp.isAiming = false;
        inp.aimDragged = false;
        inp.aimMode = 'AUTO';
        inp.aimCancelByDodge = false;
        inp.aimLockedTargetId = null;
        inp.skillAimActive = false;
        inp.skillAimSlot = 0;
        inp.skillAimDragged = false;
      }
      if (_aimIndicator) _aimIndicator.visible = false;
      if (_aimTargetRing) _aimTargetRing.visible = false;
      var p = NS.state && NS.state.player;
      if (p) {
        if (p.actionState === 'CHARGE') {
          p.actionState = 'IDLE';
        }
        p.chargeSec = 0;
        p.chargeRatio = 0;
        p.chargeNotifiedFull = false;
        p.chargeTickAccum = 0;
        p.superArmor = false;
        if (!Number.isFinite(p.hitstopTimer) || p.hitstopTimer < 0 || p.hitstopTimer > 0.5) p.hitstopTimer = 0;
        if (!Number.isFinite(p.stateTimer) || p.stateTimer < 0) p.stateTimer = 0;
        if (!Number.isFinite(p.stateDuration) || p.stateDuration < 0) p.stateDuration = 0;
        if (!Number.isFinite(p.reloadTimer) || p.reloadTimer < 0) { p.reloadTimer = 0; p.reloading = false; }
        if (!Number.isFinite(p.comboWindowTimer) || p.comboWindowTimer < 0) p.comboWindowTimer = 0;
        if (!Number.isFinite(p.cdDodge) || p.cdDodge < 0) p.cdDodge = 0;
        if (!Number.isFinite(p.cdSkill1) || p.cdSkill1 < 0) p.cdSkill1 = 0;
        if (!Number.isFinite(p.cdSkill2) || p.cdSkill2 < 0) p.cdSkill2 = 0;
      }
      if (!o.fromUi && NS.engine.ui && typeof NS.engine.ui.resetAllCombatInputs === 'function') {
        NS.engine.ui.resetAllCombatInputs({ fromCombat: true, clearKeys: !!o.clearKeys });
      }
    } finally {
      _resettingCombatInputs = false;
    }
  }

  function onAttackDown() {
    var inp = NS.state.input;
    var p = NS.state.player;
    inp.attackHeld = true;
    inp.attackHoldSec = 0;
    inp.aimCancelByDodge = false;
    if (inp.activeDevice !== 'keyboard') {
      inp.aimMode = 'AUTO';
      inp.aimDragged = false;
    }
    if (p && !inp.aimDragged && inp.activeDevice !== 'keyboard') {
      var wDown = getWeapon(p.weaponId);
      var autoT = findAutoLockTarget(p.x, p.z, getAutoAimRangeForWeapon(wDown), p.facing, inp.aimLockedTargetId);
      inp.aimLockedTargetId = autoT ? autoT.id : null;
      if (autoT) {
        var adx = autoT.x - p.x;
        var adz = autoT.z - p.z;
        var ad = Math.hypot(adx, adz) || 1;
        inp.aimX = adx / ad;
        inp.aimZ = adz / ad;
      } else {
        var cur = NS.utils.yawToDir(p.facing);
        inp.aimX = cur.x;
        inp.aimZ = cur.z;
      }
    }
  }

  function onAttackRelease(aimDir) {
    var p = NS.state.player;
    var inp = NS.state.input;
    if (!p) return;
    if (inp.aimCancelByDodge) {
      inp.aimCancelByDodge = false;
      inp.attackHeld = false;
      inp.attackHoldSec = 0;
      inp.isAiming = false;
      inp.aimDragged = false;
      inp.aimMode = 'AUTO';
      inp.aimLockedTargetId = null;
      if (_aimIndicator) _aimIndicator.visible = false;
      if (_aimTargetRing) _aimTargetRing.visible = false;
      return;
    }
    var wasCharging = p.actionState === 'CHARGE';
    var holdSec = inp.attackHoldSec;
    var effectiveAim = aimDir;
    if (effectiveAim && inp.aimMode === 'MANUAL' && effectiveAim.manual === undefined) {
      effectiveAim = { x: effectiveAim.x, z: effectiveAim.z, manual: true };
    }
    inp.attackHeld = false;
    inp.attackHoldSec = 0;
    inp.isAiming = false;

    if (wasCharging) {
      var snapChargeRatio = p.chargeRatio || 0;
      if (actorReleaseCharge(p, effectiveAim) && NS.engine.net && NS.engine.net.isCoopActive()) {
        NS.engine.net.sendPlayerAction('charge_release', { x: p.pendingAimX, z: p.pendingAimZ }, { chargeRatio: snapChargeRatio });
      }
    } else if (holdSec < NS.config.CHARGE_HOLD_SEC) {
      if (actorComboAttack(p, effectiveAim) && NS.engine.net && NS.engine.net.isCoopActive()) {
        NS.engine.net.sendPlayerAction('combo', { x: p.pendingAimX, z: p.pendingAimZ }, { comboStep: p.activeComboIdx || 0 });
      }
    }
    inp.aimDragged = false;
    inp.aimMode = 'AUTO';
    inp.aimLockedTargetId = null;
    if (_aimTargetRing) _aimTargetRing.visible = false;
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

  var _activeTelegraphOwnerId = '';
  function spawnTelegraph(opts) {
    if (!_scene) return null;
    var tgId = opts.id || ('tg_' + (++_telegraphSeq));
    var mesh = NS.engine.rig.createTelegraphMesh(opts.type, opts, _roomTracker);
    mesh.position.set(opts.x, 0, opts.z);
    if (opts.facing !== undefined) mesh.rotation.y = opts.facing;
    _scene.add(mesh);
    var tg = {
      id: tgId,
      ownerId: opts.ownerId || _activeTelegraphOwnerId || '',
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
    // Phase 3B.3 / 6.2: Broadcast enemy/Boss telegraph immediately from HOST to GUEST over fast P2P/WS channel!
    if (!opts.fromNetwork && NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.broadcastEnemyTelegraph) {
      var qFn = NS.engine.net.q;
      var tgPayload = {
        id: tgId,
        oid: tg.ownerId || '',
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
    var rawRem = msg.rem !== undefined ? dq(msg.rem) : (msg.dur !== undefined ? dq(msg.dur) : 0.85);
    // Phase 6.2: Compensate remaining telegraph windup by estimated one-way latency (half EMA RTT, clamped <= 0.18s)
    var pingM = NS.engine.net.getPingMetrics ? NS.engine.net.getPingMetrics() : null;
    var oneWaySec = (pingM && pingM.emaMs > 0) ? Math.min(0.18, (pingM.emaMs * 0.5) / 1000) : 0;
    var rem = Math.max(0.06, rawRem - oneWaySec);
    if (rawRem <= 0.03) return null;
    // Sync attacking enemy windup pose immediately on Guest so enemy animation matches ground red telegraph!
    if (msg.oid) {
      var ownerEn = findEnemyById(msg.oid);
      if (ownerEn && ownerEn.hp > 0) {
        ownerEn.aiState = 'WINDUP';
        ownerEn._windupSyncTimer = Math.max(ownerEn._windupSyncTimer || 0, rem);
        if (msg.f !== undefined) ownerEn.facing = dq(msg.f);
      }
    }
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
      ownerId: msg.oid || '',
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

    // Phase 4A.2 / 4B Target-Lock Hysteresis for Mortar / Ranged / Astral Arcanist (eliminates equidistant aim jitter!)
    var useHysteresis = (en.archetype === 'mortar' || en.archetype === 'ranged' || en.archetype === 'arcanist');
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
      var score = (en.archetype === 'stalker')
        ? ((en.threat[a.id] || 0) * 0.4 + (a.role === 'ranged' ? 85 : 0) + d * 8)
        : ((en.threat[a.id] || 0) + Math.max(0, 120 - d * 12));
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
    boss.laserActive = 0;
    boss.gravityActive = false;
    spawnTelegraph({
      ownerId: boss.id,
      type: 'circle',
      x: boss.x,
      z: boss.z,
      radius: 12.2,
      duration: dur,
      onResolve: function () {}
    });
    spawnVfxMesh('ring', {
      x: boss.x,
      z: boss.z,
      color: boss.defId === 'void_weaver' ? 0xc084fc : (boss.defId === 'molten_colossus' ? 0xff5722 : 0xfacc15),
      targetRadius: 5.5,
      life: 0.45
    });
    if (NS.engine.audio) NS.engine.audio.playWarning();
    if (NS.engine.ui) {
      NS.engine.ui.spawnFloatingText({ x: boss.x, y: 3.6, z: boss.z }, '⚡ 集中削韌打斷！', 'poise');
      var chMsg = boss.defId === 'void_weaver'
        ? '虛空織命者正在凝聚終焉星爆！⚡ 集中削韌打斷！'
        : (boss.defId === 'molten_colossus'
            ? '熔核鍛造巨像蓄力熔爐毀滅重擊！⚡ 集中削韌打斷！'
            : '古樹守衛正在蓄力震盪波！⚡ 集中削韌打斷！');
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
    var isCore = (totemDefId === 'furnace_core' || totemDefId === 'void_crystal');
    var isVoidCrystal = (totemDefId === 'void_crystal');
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
        // Place furnace_core / void_crystal on unoccupied lateral pedestals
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
        spawnVfxMesh('ring', { x: tot.x, z: tot.z, color: isVoidCrystal ? 0xc084fc : (isCore ? 0xff5722 : 0x34d399), targetRadius: 2.4, life: 0.40 });
      }
    }
    if (spawned.length > 0) {
      syncDynamicTotemObstacles(true);
      if (NS.engine.ui) {
        NS.engine.ui.showToast(isVoidCrystal
          ? '✦ 虛空過載！雙側虛空裂隙水晶啟動，遠程請優先摧毀！'
          : (isCore
              ? '熔爐過載！雙側高壓熔核爐芯啟動，遠程請優先摧毀！'
              : '古樹召喚了「再生樹苗圖騰」！遠程請優先集火擊碎！'));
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
        if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.4, z: en.z }, en.defId === 'void_weaver' ? '終焉星爆！' : (en.defId === 'molten_colossus' ? '熔爐毀滅衝擊！' : '古樹震盪波！'), 'heavy');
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

    if (en.aiState === 'LASER_WINDUP' || en.aiState === 'LASER_SWEEP') {
      en.laserTimer -= dt;
      var liveVC = 0;
      for (var vci = 0; vci < NS.state.enemies.length; vci++) {
        if (NS.state.enemies[vci].defId === 'void_crystal' && NS.state.enemies[vci].hp > 0) liveVC += 1;
      }
      en.laserCount = liveVC > 0 ? 3 : 2;
      if (en.aiState === 'LASER_WINDUP') {
        en.laserActive = 1;
        if (en.laserTimer <= 0) {
          en.aiState = 'LASER_SWEEP';
          en.laserActive = 2;
          en.laserTimer = (en.activePattern && en.activePattern.duration) || 3.4;
          en.laserTickAccum = 0.25;
          if (NS.engine.audio) NS.engine.audio.playWarning();
          if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
            NS.engine.net.pushStateSyncNow();
          }
        }
      } else {
        en.laserActive = 2;
        en.laserAngle = (en.laserAngle || 0) + 0.92 * dt;
        en.laserTickAccum = (en.laserTickAccum || 0) + dt;
        if (en.laserTickAccum >= 0.30) {
          en.laserTickAccum = 0;
          var maxL = en.laserLength || 13.4;
          var lParty = [NS.state.player, NS.state.partner];
          for (var biL = 0; biL < en.laserCount; biL++) {
            var bAng = en.laserAngle + (biL / en.laserCount) * Math.PI * 2;
            var bdx = Math.sin(bAng);
            var bdz = Math.cos(bAng);
            var occDist = raycastTallObstacleDist(en.x, en.z, bdx, bdz, maxL);
            for (var lp = 0; lp < lParty.length; lp++) {
              var lac = lParty[lp];
              if (!lac || lac.downed || lac.spectating) continue;
              var lrx = lac.x - en.x;
              var lrz = lac.z - en.z;
              var alongL = lrx * bdx + lrz * bdz;
              var perpL = Math.abs(lrx * (-bdz) + lrz * bdx);
              if (alongL >= 0.6 && alongL <= occDist + lac.radius * 0.4 && perpL <= 0.62 + lac.radius * 0.5) {
                applyDamageToActor(lac, (en.activePattern && en.activePattern.dmg) || 18, { applyVoidErosion: liveVC > 0 });
              }
            }
          }
        }
        if (en.laserTimer <= 0) {
          en.laserActive = 0;
          en.aiState = 'CHASE';
          en.cdTimer = en.attackCd;
          if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
            NS.engine.net.pushStateSyncNow();
          }
        }
      }
      return;
    }

    if (en.aiState === 'GRAVITY_WINDUP' || en.aiState === 'GRAVITY_PULL') {
      en.gravityTimer -= dt;
      if (en.aiState === 'GRAVITY_WINDUP') {
        en.gravityActive = true;
        if (en.gravityTimer <= 0) {
          en.aiState = 'GRAVITY_PULL';
          en.gravityTimer = (en.activePattern && en.activePattern.duration) || 2.6;
          en.gravityTickAccum = 0.55;
        }
      } else {
        en.gravityActive = true;
        // Gentle Black-Hole Gravity Pull (3.6 m/s toward Boss — easily counterable by walking 6.2 m/s or dodging, ZERO hard-CC!)
        var gStr = (en.activePattern && en.activePattern.pullStrength) || en.gravityStrength || 3.6;
        var gRad = (en.activePattern && en.activePattern.radius) || en.gravityRadius || 10.5;
        var gParty = [NS.state.player, NS.state.partner];
        for (var gp = 0; gp < gParty.length; gp++) {
          var gac = gParty[gp];
          if (!gac || gac.downed || gac.spectating || gac.actionState === 'DODGE') continue;
          var gdx = en.x - gac.x;
          var gdz = en.z - gac.z;
          var gd = Math.sqrt(gdx * gdx + gdz * gdz);
          if (gd > 1.8 && gd <= gRad) {
            var pullScale = 1.0 - (gd / gRad) * 0.35;
            gac.x += (gdx / gd) * gStr * pullScale * dt;
            gac.z += (gdz / gd) * gStr * pullScale * dt;
            clampActorToArena(gac, false);
          }
        }
        en.gravityTickAccum = (en.gravityTickAccum || 0) + dt;
        if (en.gravityTickAccum >= 0.85) {
          en.gravityTickAccum = 0;
          spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xc084fc, targetRadius: 5.2, life: 0.38 });
          for (var gp2 = 0; gp2 < gParty.length; gp2++) {
            var gac2 = gParty[gp2];
            if (gac2 && !gac2.downed && !gac2.spectating && NS.utils.dist2D(en.x, en.z, gac2.x, gac2.z) <= 3.1) {
              applyDamageToActor(gac2, (en.activePattern && en.activePattern.dmg) || 24, { applyVoidErosion: !!en.hammerOverheated });
            }
          }
        }
        if (en.gravityTimer <= 0) {
          en.gravityActive = false;
          en.aiState = 'CHASE';
          en.cdTimer = en.attackCd;
        }
      }
      return;
    }

    // Step pending staggered astral salvo queue (Astral Arcanist 3-crystal curved homing volley)
    if (en.salvoQueue && en.salvoQueue.length > 0 && en.hp > 0 && en.stunTimer <= 0 && en.frozenTimer <= 0) {
      for (var sqi = en.salvoQueue.length - 1; sqi >= 0; sqi--) {
        var sq = en.salvoQueue[sqi];
        sq.delay -= dt;
        if (sq.delay <= 0) {
          en.salvoQueue.splice(sqi, 1);
          var sqDir = NS.utils.yawToDir(sq.yaw);
          spawnProjectile({
            isEnemy: true,
            homing: true,
            homingTurnRate: sq.turnRate || 2.15,
            originX: en.x,
            originZ: en.z,
            x: en.x + sqDir.x * 0.72,
            z: en.z + sqDir.z * 0.72,
            vx: sqDir.x * sq.speed,
            vz: sqDir.z * sq.speed,
            range: 15.0,
            dmg: sq.dmg,
            color: 0xc084fc,
            radius: 0.14,
            length: 0.78
          });
        }
      }
    }

    if (en.aiState === 'PHASE_SIDESTEP') {
      en.stateTimer -= dt;
      en.x += (en.sideDirX || 0) * 8.2 * dt;
      en.z += (en.sideDirZ || 0) * 8.2 * dt;
      clampEnemyToArena(en);
      if (en.stateTimer <= 0) {
        en.aiState = 'CHASE';
        en.cdTimer = Math.max(0.55, en.attackCd * 0.65);
      }
      return;
    }

    if (en.aiState === 'LANCE_THRUST') {
      en.stateTimer -= dt;
      var ltSpd = 12.8;
      en.x += (en.chargeDirX || 0) * ltSpd * dt;
      en.z += (en.chargeDirZ || 0) * ltSpd * dt;
      clampEnemyToArena(en);
      if (!en.lanceHitDone) {
        var ltParty = [NS.state.player, NS.state.partner];
        for (var lti = 0; lti < ltParty.length; lti++) {
          var lta = ltParty[lti];
          if (lta && !lta.downed && NS.utils.dist2D(en.x, en.z, lta.x, lta.z) <= 1.35 + lta.radius) {
            applyDamageToActor(lta, Math.round(en.dmg * 1.15));
            en.lanceHitDone = true;
          }
        }
      }
      if (en.stateTimer <= 0) {
        en.aiState = 'CHASE';
        en.cdTimer = en.attackCd;
      }
      return;
    }

    if (en.aiState === 'ARBITER_XSLASH_WINDUP' || en.aiState === 'ARBITER_XSLASH_STRIKE' || en.aiState === 'ARBITER_WING_WINDUP' || en.aiState === 'ARBITER_WING_FIRE') {
      en.stateTimer -= dt;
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
    if (en.archetype === 'mortar' || en.archetype === 'ranged' || en.archetype === 'arcanist') {
      // Smooth angular-velocity-capped turn (<= 3.6 rad/s) prevents jittery turret / arcanist snapping!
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
      if ((en.defId === 'molten_colossus' || en.defId === 'void_weaver') && !en.p1CoresSpawned && (en.phase || 1) === 1 && hpFrac <= ((def && def.phase2HpPct) || 0.55)) {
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
      if (en.totemCooldown <= 0 && ((en.defId !== 'molten_colossus' && en.defId !== 'void_weaver') || en.p1CoresSpawned || (en.phase || 1) >= 2)) {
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

        if (pat.type === 'weaver_star_fan') {
          var fanFace = en.facing;
          var fanCnt = pat.count || 5;
          spawnTelegraph({
            type: 'cone', x: en.x, z: en.z, facing: fanFace, range: 9.5, arc: 1.45, duration: pat.windup,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xc084fc, targetRadius: 3.4, life: 0.30 });
              for (var fi = 0; fi < fanCnt; fi++) {
                var offsetAng = ((fi - (fanCnt - 1) * 0.5) / Math.max(1, fanCnt - 1)) * 1.15;
                var sDir = NS.utils.yawToDir(fanFace + offsetAng);
                spawnProjectile({
                  isEnemy: true,
                  homing: true,
                  homingTurnRate: 1.55,
                  applyVoidErosion: !!en.hammerOverheated,
                  originX: en.x,
                  originZ: en.z,
                  x: en.x + sDir.x * 1.1,
                  z: en.z + sDir.z * 1.1,
                  vx: sDir.x * 9.8,
                  vz: sDir.z * 9.8,
                  range: 15.5,
                  dmg: pat.dmg || 22,
                  color: 0xc084fc,
                  radius: 0.16,
                  length: 0.78
                });
              }
            }
          });
        } else if (pat.type === 'weaver_rift_mines') {
          var rmTargets = [NS.state.player, NS.state.partner].filter(function (a) { return a && !a.downed; });
          for (var rmi = 0; rmi < (pat.count || 2); rmi++) {
            var rmAnchor = rmTargets[rmi % rmTargets.length] || target;
            var rmx = clampToArenaCoord(rmAnchor.x + (NS.utils.prng() - 0.5) * 1.8);
            var rmz = clampToArenaCoord(rmAnchor.z + (NS.utils.prng() - 0.5) * 1.8);
            (function (cx, cz) {
              spawnTelegraph({
                type: 'circle', x: cx, z: cz, radius: pat.radius || 2.65, duration: pat.windup || 1.40,
                onResolve: function () {
                  if (en.hp <= 0) return;
                  spawnVfxMesh('ring', { x: cx, z: cz, color: 0xc084fc, targetRadius: pat.radius || 2.65, life: 0.36 });
                  spawnVfxMesh('ring', { x: cx, z: cz, color: 0xfde68a, targetRadius: (pat.radius || 2.65) * 0.65, life: 0.28 });
                  var rList = [NS.state.player, NS.state.partner];
                  for (var rk = 0; rk < rList.length; rk++) {
                    var rac = rList[rk];
                    if (rac && !rac.downed && NS.utils.dist2D(cx, cz, rac.x, rac.z) <= (pat.radius || 2.65) + rac.radius) {
                      applyDamageToActor(rac, pat.dmg || 28, { applyVoidErosion: !!en.hammerOverheated });
                    }
                  }
                }
              });
            })(rmx, rmz);
          }
        } else if (pat.type === 'weaver_p2_blink_scythe') {
          var bkx = clampToArenaCoord(target.x - (dx / dist) * 2.1);
          var bkz = clampToArenaCoord(target.z - (dz / dist) * 2.1);
          var bkFace = NS.utils.dirToYaw(target.x - bkx, target.z - bkz);
          var bkDir = NS.utils.yawToDir(bkFace);
          spawnTelegraph({
            type: 'cone', x: bkx, z: bkz, facing: bkFace, range: pat.range || 6.2, arc: pat.arc || 2.45, duration: pat.windup || 0.78,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xa855f7, targetRadius: 2.6, life: 0.28 });
              var bkSafe = findClearPosition(bkx, bkz, en.radius);
              en.x = bkSafe.x;
              en.z = bkSafe.z;
              en.facing = bkFace;
              spawnVfxMesh('slash', { x: en.x, z: en.z, facing: bkFace, radius: pat.range || 6.2, arc: pat.arc || 2.45, color: 0xc084fc, life: 0.34 });
              spawnVfxMesh('slash', { x: en.x, z: en.z, facing: bkFace, radius: (pat.range || 6.2) * 0.85, arc: pat.arc || 2.45, color: 0xfde68a, life: 0.26 });
              if (NS.engine.camera) NS.engine.camera.addShake(0.32, 0.22);
              var sList = [NS.state.player, NS.state.partner];
              for (var sk = 0; sk < sList.length; sk++) {
                var sac = sList[sk];
                if (!sac || sac.downed) continue;
                var sd2 = NS.utils.dist2D(en.x, en.z, sac.x, sac.z);
                if (sd2 <= (pat.range || 6.2) + sac.radius) {
                  var sDot = ((sac.x - en.x) * bkDir.x + (sac.z - en.z) * bkDir.z) / Math.max(0.01, sd2);
                  if (sDot >= Math.cos((pat.arc || 2.45) * 0.5) || sd2 < 1.8) {
                    applyDamageToActor(sac, pat.dmg || 34, { applyVoidErosion: !!en.hammerOverheated });
                  }
                }
              }
            }
          });
        } else if (pat.type === 'weaver_p2_halo_lasers') {
          var liveC = 0;
          for (var lci = 0; lci < NS.state.enemies.length; lci++) {
            if (NS.state.enemies[lci].defId === 'void_crystal' && NS.state.enemies[lci].hp > 0) liveC += 1;
          }
          en.aiState = 'LASER_WINDUP';
          en.laserActive = 1;
          en.laserCount = liveC > 0 ? 3 : 2;
          en.laserAngle = en.facing;
          en.laserLength = pat.length || 13.4;
          en.laserTimer = pat.windup || 1.50;
          if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.6, z: en.z }, '✦ 星界光輪掃射！掩體規避！', 'heavy');
          if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
            NS.engine.net.pushStateSyncNow();
          }
        } else if (pat.type === 'weaver_p2_gravity_pull') {
          en.aiState = 'GRAVITY_WINDUP';
          en.gravityActive = true;
          en.gravityTimer = pat.windup || 0.90;
          en.gravityStrength = pat.pullStrength || 3.6;
          en.gravityRadius = pat.radius || 10.5;
          spawnTelegraph({
            type: 'circle', x: en.x, z: en.z, radius: 5.5, duration: pat.windup || 0.90,
            onResolve: function () {}
          });
          if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.5, z: en.z }, '✦ 黑洞引力展開！', 'info');
        } else if (pat.type === 'cone' || pat.type === 'twin_cone' || pat.type === 'p2_wide_sweep') {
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
              var isVoidLance = (en.defId === 'void_weaver');
              spawnVfxMesh('line_fissure', { x: en.x, z: en.z, facing: fisFace, length: pat.length, width: pat.width, color: isVoidLance ? 0xc084fc : 0xff5722, life: 0.46 });
              var listF = [NS.state.player, NS.state.partner];
              for (var kf = 0; kf < listF.length; kf++) {
                var af = listF[kf];
                if (!af || af.downed) continue;
                var rx = af.x - en.x;
                var rz = af.z - en.z;
                var along = rx * fisDir.x + rz * fisDir.z;
                var perp = Math.abs(rx * (-fisDir.z) + rz * fisDir.x);
                if (along >= -0.4 && along <= pat.length + af.radius && perp <= pat.width * 0.5 + af.radius) {
                  applyDamageToActor(af, pat.dmg, { isLavaHazard: !isVoidLance, applyMoltenBurn: burnFlagF, applyVoidErosion: isVoidLance && !!en.hammerOverheated });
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
    } else if (en.archetype === 'stalker') {
      // Phase 4B.1 Twin-Sickle Star-Shadow Assassin: leaves translucent shadow decoy at origin + 0.85s rift mark behind ranged target -> X-cross dual-sickle slash -> swift lateral phase sidestep!
      var stDef = NS.data.chapters.enemies[en.defId] || {};
      if (en.blinkCdTimer > 0) en.blinkCdTimer = Math.max(0, en.blinkCdTimer - dt);
      if (en.blinkCdTimer <= 0 && dist > 3.2 && dist <= 13.5) {
        en.blinkCdTimer = stDef.blinkCooldownSec || 4.8;
        en.aiState = 'WINDUP';
        var bWarn = stDef.blinkWarnSec || 0.85;
        en.stateTimer = bWarn + 0.18;
        var tgtDir = NS.utils.yawToDir(target.facing || 0);
        var bLand = findClearPosition(target.x - tgtDir.x * 1.45, target.z - tgtDir.z * 1.45, en.radius);
        var bLandX = bLand.x;
        var bLandZ = bLand.z;
        // Leave violet-black star-shadow afterimage decoy at departure point!
        spawnVfxMesh('ghost', { x: en.x, z: en.z, facing: en.facing, color: 0x6d28d9, opacity: 0.58, life: bWarn + 0.25 });
        spawnTelegraph({
          type: 'circle', x: bLandX, z: bLandZ, radius: 1.95, duration: bWarn,
          onResolve: function () {
            if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
            spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xa855f7, targetRadius: 1.6, life: 0.24 });
            var safeL = findClearPosition(bLandX, bLandZ, en.radius);
            en.x = safeL.x;
            en.z = safeL.z;
            en.facing = NS.utils.dirToYaw(target.x - en.x, target.z - en.z);
            spawnVfxMesh('cross_slash', { x: en.x, z: en.z, facing: en.facing, radius: 2.55, color: 0xc084fc, life: 0.28 });
            var sParty = [NS.state.player, NS.state.partner];
            for (var sk2 = 0; sk2 < sParty.length; sk2++) {
              var sac2 = sParty[sk2];
              if (sac2 && !sac2.downed && NS.utils.dist2D(en.x, en.z, sac2.x, sac2.z) <= 2.55 + sac2.radius) {
                applyDamageToActor(sac2, Math.round(en.dmg * 1.15));
              }
            }
            // Swift lateral spatial phase sidestep to re-angle!
            var fDirS = NS.utils.yawToDir(en.facing);
            var sideSign = ((en.patternIdx = (en.patternIdx || 0) + 1) % 2 === 0) ? 1 : -1;
            spawnVfxMesh('ghost', { x: en.x, z: en.z, facing: en.facing, color: 0x7e22ce, opacity: 0.48, life: 0.28 });
            en.sideDirX = -fDirS.z * sideSign;
            en.sideDirZ = fDirS.x * sideSign;
            en.aiState = 'PHASE_SIDESTEP';
            en.stateTimer = 0.28;
            en.didPhaseSidestep = true;
          }
        });
      } else {
        if (dist > en.attackRange - 0.25) {
          var stSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
          en.x += stSteer.x * en.speed * slowMult * dt;
          en.z += stSteer.z * en.speed * slowMult * dt;
        }
        if (dist <= en.attackRange + 0.3 && en.cdTimer <= 0) {
          en.aiState = 'WINDUP';
          en.stateTimer = en.windupSec;
          var stFace = en.facing;
          var stDir = NS.utils.yawToDir(stFace);
          spawnTelegraph({
            type: 'cone', x: en.x, z: en.z, facing: stFace, range: 2.6, arc: 1.8, duration: en.windupSec,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              spawnVfxMesh('cross_slash', { x: en.x, z: en.z, facing: stFace, radius: 2.6, color: 0xc084fc, life: 0.24 });
              var sl3 = [NS.state.player, NS.state.partner];
              for (var k3 = 0; k3 < sl3.length; k3++) {
                var a3 = sl3[k3];
                if (!a3 || a3.downed) continue;
                var d3 = NS.utils.dist2D(en.x, en.z, a3.x, a3.z);
                if (d3 <= 2.6 + a3.radius) {
                  var dot3 = ((a3.x - en.x) * stDir.x + (a3.z - en.z) * stDir.z) / Math.max(0.01, d3);
                  if (dot3 >= Math.cos(1.8 * 0.5) || d3 < 1.0) applyDamageToActor(a3, en.dmg);
                }
              }
            }
          });
        }
      }
    } else if (en.archetype === 'arcanist') {
      // Phase 4B.1 Faceless Star-Chart Priest: 1.8s target-lock anti-jitter + alternates 3-Crystal Staggered Curved Homing Star-Salvo & Delayed Constellation Detonation Sigil!
      var hasArcLoS = hasLineOfSight(en.x, en.z, target.x, target.z);
      if (!hasArcLoS) {
        var alSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += alSteer.x * en.speed * slowMult * dt;
        en.z += alSteer.z * en.speed * slowMult * dt;
      } else if (dist > en.attackRange) {
        var arSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += arSteer.x * en.speed * slowMult * dt;
        en.z += arSteer.z * en.speed * slowMult * dt;
      } else if (dist < 5.2) {
        var abSteer = steerMoveDir(en.x, en.z, en.radius, -(dx / dist), -(dz / dist), en.x - dx, en.z - dz, en.id);
        en.x += abSteer.x * en.speed * 0.72 * slowMult * dt;
        en.z += abSteer.z * en.speed * 0.72 * slowMult * dt;
      }
      if (hasArcLoS && dist <= en.attackRange && en.cdTimer <= 0) {
        en.aiState = 'WINDUP';
        en.stateTimer = en.windupSec;
        var aDef = NS.data.chapters.enemies[en.defId] || {};
        var arcPat = ((en.patternIdx = (en.patternIdx || 0) + 1) % 3);
        if (arcPat === 0) {
          // Pattern B: Delayed Constellation Detonation Sigil under target's feet!
          var sigX = clampToArenaCoord(target.x);
          var sigZ = clampToArenaCoord(target.z);
          spawnTelegraph({
            type: 'circle', x: sigX, z: sigZ, radius: 2.05, duration: 1.25,
            onResolve: function () {
              if (en.hp <= 0) return;
              spawnVfxMesh('ring', { x: sigX, z: sigZ, color: 0xfde047, targetRadius: 2.15, life: 0.34 });
              var sigParty = [NS.state.player, NS.state.partner];
              for (var sgi = 0; sgi < sigParty.length; sgi++) {
                var sga = sigParty[sgi];
                if (sga && !sga.downed && NS.utils.dist2D(sigX, sigZ, sga.x, sga.z) <= 2.05 + sga.radius) {
                  applyDamageToActor(sga, Math.round(en.dmg * 1.15));
                }
              }
            }
          });
        } else {
          // Pattern A: 3-Crystal Staggered Curved-Homing 3D Star-Bolts (0s / 0.22s / 0.44s)!
          var baseFaceA = en.facing;
          spawnTelegraph({
            type: 'line', x: en.x, z: en.z, facing: baseFaceA, length: 10.2, width: 1.15, duration: en.windupSec,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              var spdA = aDef.projSpeed || 9.8;
              var trA = aDef.homingTurnRate || 2.15;
              var offsetsA = [-0.30, 0.0, 0.30];
              en.salvoQueue = en.salvoQueue || [];
              for (var sbi = 0; sbi < 3; sbi++) {
                en.salvoQueue.push({
                  delay: sbi * 0.22,
                  yaw: baseFaceA + offsetsA[sbi],
                  speed: spdA,
                  turnRate: trA,
                  dmg: Math.round(en.dmg * 0.72)
                });
              }
            }
          });
        }
      }
    } else if (en.archetype === 'bulwark') {
      // Track frontal linger for Rift Guardian spatial repulse pulse
      if (en.defId === 'rift_guardian') {
        var rgFwd = NS.utils.yawToDir(en.facing);
        var toDot = ((target.x - en.x) * rgFwd.x + (target.z - en.z) * rgFwd.z) / Math.max(0.01, dist);
        if (dist <= 3.0 && toDot >= 0.5 && en.stunTimer <= 0) {
          en.frontLingerSec = (en.frontLingerSec || 0) + dt;
        } else {
          en.frontLingerSec = Math.max(0, (en.frontLingerSec || 0) - dt * 0.8);
        }
      }
      if (dist > en.attackRange - 0.25) {
        var bwSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += bwSteer.x * en.speed * slowMult * dt;
        en.z += bwSteer.z * en.speed * slowMult * dt;
      }
      if (en.defId === 'rift_guardian' && dist <= 5.8 && en.cdTimer <= 0) {
        var rgFace = en.facing;
        var rgDir = NS.utils.yawToDir(rgFace);
        if ((en.frontLingerSec || 0) >= 2.0 && dist <= 3.1) {
          // Spatial Repulse Pulse pushing lingering frontal attacker back!
          en.frontLingerSec = 0;
          en.aiState = 'WINDUP';
          en.stateTimer = 0.65;
          spawnTelegraph({
            type: 'cone', x: en.x, z: en.z, facing: rgFace, range: 3.4, arc: 2.1, duration: 0.65,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              spawnVfxMesh('ring', { x: en.x + rgDir.x * 1.0, z: en.z + rgDir.z * 1.0, color: 0xc084fc, targetRadius: 3.4, life: 0.30 });
              var rpList = [NS.state.player, NS.state.partner];
              for (var rpk = 0; rpk < rpList.length; rpk++) {
                var rpa = rpList[rpk];
                if (!rpa || rpa.downed) continue;
                var drp = NS.utils.dist2D(en.x, en.z, rpa.x, rpa.z);
                if (drp <= 3.4 + rpa.radius) {
                  applyDamageToActor(rpa, Math.round(en.dmg * 0.85));
                  var pnx = (rpa.x - en.x) / Math.max(0.05, drp);
                  var pnz = (rpa.z - en.z) / Math.max(0.05, drp);
                  rpa.x += pnx * 2.6;
                  rpa.z += pnz * 2.6;
                  clampActorToArena(rpa, false);
                }
              }
            }
          });
        } else {
          // 0.9s Charge -> Straight High-Speed Astral Lance Dash Thrust!
          en.aiState = 'WINDUP';
          en.stateTimer = 0.90;
          en.chargeDirX = rgDir.x;
          en.chargeDirZ = rgDir.z;
          en.lanceHitDone = false;
          spawnTelegraph({
            type: 'line', x: en.x, z: en.z, facing: rgFace, length: 6.4, width: 1.15, duration: 0.90,
            onResolve: function () {
              if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
              spawnVfxMesh('line_fissure', { x: en.x, z: en.z, facing: rgFace, length: 5.2, width: 1.0, color: 0xfde047, life: 0.28 });
              en.aiState = 'LANCE_THRUST';
              en.stateTimer = 0.34;
              en.didLanceThrust = true;
            }
          });
        }
      } else if (en.defId !== 'rift_guardian' && dist <= en.attackRange + 0.35 && en.cdTimer <= 0) {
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
            if (en.rig && en.rig.triggerRecoil) en.rig.triggerRecoil();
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
      // Phase 4B.1 Six-Wing Star-Ring Arbiter: <= 50% HP Phase 2 Transformation (Halberd -> 6 Glowing Purple-Gold Energy Wings + Extra-Long Dual Starblades!)
      if (en.defId === 'astral_arbiter') {
        if ((en.phase || 1) < 2 && en.hp > 0 && (en.hp / Math.max(1, en.maxHp)) <= 0.50) {
          en.phase = 2;
          en.weaponKey = 'dual_void_greatswords';
          en.cdTimer = 0.45;
          if (en.rig && en.rig.setWeaponPhase) en.rig.setWeaponPhase(2);
          if (NS.engine.audio && NS.engine.audio.playArbiterChime) NS.engine.audio.playArbiterChime();
          else if (NS.engine.audio && NS.engine.audio.playOverseerPhase2) NS.engine.audio.playOverseerPhase2();
          spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xc084fc, targetRadius: 5.4, life: 0.46 });
          spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xfde047, targetRadius: 3.8, life: 0.36 });
          if (NS.engine.camera) NS.engine.camera.addShake(0.32, 0.24);
          if (NS.engine.ui) NS.engine.ui.spawnFloatingText({ x: en.x, y: 3.2, z: en.z }, '星界裁決・六翼解放！', 'heavy');
          if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) {
            NS.engine.net.pushStateSyncNow();
          }
        }
      }
      if (dist > en.attackRange) {
        var eSteer = steerMoveDir(en.x, en.z, en.radius, dx / dist, dz / dist, target.x, target.z, en.id);
        en.x += eSteer.x * en.speed * slowMult * dt;
        en.z += eSteer.z * en.speed * slowMult * dt;
      }
      var arbEngageR = (en.defId === 'astral_arbiter') ? 8.2 : (en.attackRange + 0.6);
      if (dist <= arbEngageR && en.cdTimer <= 0) {
        var isOverseer = (en.defId === 'furnace_overseer');
        var isArbiter = (en.defId === 'astral_arbiter');
        var isOverseerP2 = isOverseer && (en.phase >= 2);
        var isArbiterP2 = isArbiter && (en.phase >= 2);
        var pStep = (en.patternIdx++) % 2;
        if (isArbiterP2) {
          if (pStep === 0) {
            // Phase 4B.2 Arbiter P2 Attack A: 3-Stage Blink X-Cross Dual-Blade Slash (ARBITER_XSLASH_WINDUP 0.65s -> Blink -> ARBITER_XSLASH_STRIKE 0.42s + Dual Wide Crescent Slash Arcs!)
            en.aiState = 'ARBITER_XSLASH_WINDUP';
            en.stateTimer = 0.65;
            var abLand = findClearPosition(target.x - (dx / Math.max(0.1, dist)) * 1.6, target.z - (dz / Math.max(0.1, dist)) * 1.6, en.radius);
            var abLx = abLand.x, abLz = abLand.z;
            var arbFace = NS.utils.dirToYaw(target.x - abLx, target.z - abLz);
            var arbDir = NS.utils.yawToDir(arbFace);
            spawnVfxMesh('ghost', { x: en.x, z: en.z, facing: en.facing, color: 0xa855f7, opacity: 0.56, life: 0.55 });
            if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) NS.engine.net.pushStateSyncNow();
            spawnTelegraph({
              type: 'cone', x: abLx, z: abLz, facing: arbFace, range: 5.2, arc: 2.50, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                en.x = abLx; en.z = abLz; en.facing = arbFace;
                clampEnemyToArena(en);
                en.aiState = 'ARBITER_XSLASH_STRIKE';
                en.stateTimer = 0.42;
                en.didXSlashStrike = true;
                // Dual wide soft-edge crossed purple-gold crescent slash arcs!
                spawnVfxMesh('slash', { x: en.x, z: en.z, facing: arbFace, radius: 5.2, arc: 2.50, sweepDir: 1, color: 0xc084fc, life: 0.34 });
                spawnVfxMesh('slash', { x: en.x, z: en.z, facing: arbFace, radius: 4.8, arc: 2.35, sweepDir: -1, color: 0xfde047, life: 0.32 });
                spawnVfxMesh('cross_slash', { x: en.x + arbDir.x * 1.7, z: en.z + arbDir.z * 1.7, facing: arbFace, radius: 3.9, color: 0xf5d0fe, life: 0.34 });
                if (NS.engine.camera) NS.engine.camera.addShake(0.24, 0.18);
                if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) NS.engine.net.pushStateSyncNow();
                var al = [NS.state.player, NS.state.partner];
                for (var ak = 0; ak < al.length; ak++) {
                  var aar = al[ak];
                  if (!aar || aar.downed) continue;
                  var dar = NS.utils.dist2D(en.x, en.z, aar.x, aar.z);
                  if (dar <= 5.2 + aar.radius) {
                    var aDot = ((aar.x - en.x) * arbDir.x + (aar.z - en.z) * arbDir.z) / Math.max(0.01, dar);
                    if (aDot >= Math.cos(2.50 * 0.5) || dar < 1.6) applyDamageToActor(aar, Math.round(en.dmg * 1.22));
                  }
                }
              }
            });
          } else {
            // Phase 4B.2 Arbiter P2 Attack B: Six-Wing Star-Feather Barrage (ARBITER_WING_WINDUP 0.75s -> ARBITER_WING_FIRE 0.35s + 7 Fan Star-Feathers!)
            en.aiState = 'ARBITER_WING_WINDUP';
            en.stateTimer = 0.75;
            var fanFace = en.facing;
            if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) NS.engine.net.pushStateSyncNow();
            spawnTelegraph({
              type: 'cone', x: en.x, z: en.z, facing: fanFace, range: 10.2, arc: 1.50, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                en.aiState = 'ARBITER_WING_FIRE';
                en.stateTimer = 0.35;
                spawnVfxMesh('ring', { x: en.x, z: en.z, color: 0xfde047, targetRadius: 3.4, life: 0.28 });
                for (var fi2 = -3; fi2 <= 3; fi2++) {
                  var fa2 = fanFace + fi2 * 0.22;
                  var fd2 = NS.utils.yawToDir(fa2);
                  spawnProjectile({
                    isEnemy: true,
                    originX: en.x,
                    originZ: en.z,
                    x: en.x + fd2.x * 0.9,
                    z: en.z + fd2.z * 0.9,
                    vx: fd2.x * 13.8,
                    vz: fd2.z * 13.8,
                    range: 13.8,
                    dmg: Math.round(en.dmg * 0.78),
                    color: fi2 % 2 === 0 ? 0xfde047 : 0xc084fc,
                    radius: 0.14,
                    length: 0.85
                  });
                }
                en.didWingBarrage = true;
                if (NS.engine.net && NS.engine.net.isCoopActive() && NS.engine.net.isHost() && NS.engine.net.pushStateSyncNow) NS.engine.net.pushStateSyncNow();
              }
            });
          }
        } else if (isArbiter) {
          // Arbiter P1: Alternates Wide Crescent Rift Wave & Long-Range Telegraphed Spatial Halberd Pierce!
          en.aiState = 'WINDUP';
          en.stateTimer = 0.78;
          var p1Face = en.facing;
          var p1Dir = NS.utils.yawToDir(p1Face);
          if (pStep === 0) {
            spawnTelegraph({
              type: 'cone', x: en.x, z: en.z, facing: p1Face, range: 5.4, arc: 2.30, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                spawnVfxMesh('slash', { x: en.x, z: en.z, facing: p1Face, radius: 5.4, arc: 2.30, color: 0xc084fc, life: 0.30 });
                var p1l = [NS.state.player, NS.state.partner];
                for (var pk1 = 0; pk1 < p1l.length; pk1++) {
                  var ap1 = p1l[pk1];
                  if (!ap1 || ap1.downed) continue;
                  var dp1 = NS.utils.dist2D(en.x, en.z, ap1.x, ap1.z);
                  if (dp1 <= 5.4 + ap1.radius) {
                    var pDot = ((ap1.x - en.x) * p1Dir.x + (ap1.z - en.z) * p1Dir.z) / Math.max(0.01, dp1);
                    if (pDot >= Math.cos(2.30 * 0.5) || dp1 < 1.5) applyDamageToActor(ap1, en.dmg);
                  }
                }
              }
            });
          } else {
            spawnTelegraph({
              type: 'line', x: en.x, z: en.z, facing: p1Face, length: 8.8, width: 1.75, duration: en.stateTimer,
              onResolve: function () {
                if (en.hp <= 0 || en.stunTimer > 0 || en.frozenTimer > 0) return;
                spawnVfxMesh('line_fissure', { x: en.x, z: en.z, facing: p1Face, length: 8.8, width: 1.75, color: 0xa855f7, life: 0.45 });
                var pl2 = [NS.state.player, NS.state.partner];
                for (var pk2 = 0; pk2 < pl2.length; pk2++) {
                  var ap2 = pl2[pk2];
                  if (!ap2 || ap2.downed) continue;
                  var prx = ap2.x - en.x, prz = ap2.z - en.z;
                  var pAl = prx * p1Dir.x + prz * p1Dir.z;
                  var pPe = Math.abs(prx * (-p1Dir.z) + prz * p1Dir.x);
                  if (pAl >= -0.3 && pAl <= 8.8 + ap2.radius && pPe <= 0.92 + ap2.radius) applyDamageToActor(ap2, Math.round(en.dmg * 1.1));
                }
              }
            });
          }
        } else if (isOverseerP2) {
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
      if (a.hp <= 0 || a.isDummy || a.isTotem) continue;
      for (var j = i + 1; j < n; j++) {
        var b = list[j];
        if (b.hp <= 0 || b.isDummy || b.isTotem) continue;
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
    if (en && en.isTotem) return;
    var resolved = resolveCircleAgainstObstacles(en.x, en.z, en.radius, en && en.id);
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

    // Phase 6.1 Safeguard 4: Anti-Stuck Action / Cooldown / NaN Sanitizer (prevents iOS basic-attack permanent lock!)
    if (!Number.isFinite(actor.cdDodge) || actor.cdDodge < 0) actor.cdDodge = 0;
    if (!Number.isFinite(actor.cdSkill1) || actor.cdSkill1 < 0) actor.cdSkill1 = 0;
    if (!Number.isFinite(actor.cdSkill2) || actor.cdSkill2 < 0) actor.cdSkill2 = 0;
    if (!Number.isFinite(actor.hitstopTimer) || actor.hitstopTimer < 0 || actor.hitstopTimer > 0.5) actor.hitstopTimer = 0;
    if (!Number.isFinite(actor.comboWindowTimer) || actor.comboWindowTimer < 0) actor.comboWindowTimer = 0;
    if (!Number.isFinite(actor.stateTimer) || actor.stateTimer < 0) actor.stateTimer = 0;
    if (!Number.isFinite(actor.stateDuration) || actor.stateDuration < 0) actor.stateDuration = 0;
    if (!Number.isFinite(actor.chargeSec) || actor.chargeSec < 0) actor.chargeSec = 0;
    if (actor.reloading) {
      if (!Number.isFinite(actor.reloadTimer) || actor.reloadTimer < 0) {
        actor.reloadTimer = 0;
        actor.reloading = false;
      } else if (actor.reloadTimer > 3.5) {
        actor.reloadTimer = 2.0;
      }
    }
    if (actor.isPlayer && actor.actionState === 'CHARGE' && actor.chargeSec > 6.5) {
      actor.actionState = 'IDLE';
      actor.chargeSec = 0;
      actor.chargeRatio = 0;
      actor.chargeNotifiedFull = false;
      actor.superArmor = false;
      if (_aimIndicator) _aimIndicator.visible = false;
      if (_aimTargetRing) _aimTargetRing.visible = false;
    }
    if (actor.actionState === 'ATK_1' || actor.actionState === 'ATK_2' || actor.actionState === 'ATK_3' ||
        actor.actionState === 'CHARGE_REL' || actor.actionState === 'SKILL_1' || actor.actionState === 'SKILL_2' ||
        actor.actionState === 'DODGE') {
      if (actor.stateDuration <= 0 || actor.stateDuration > 3.0 || actor.stateTimer > Math.max(2.5, actor.stateDuration + 0.45)) {
        actor.actionState = 'IDLE';
        actor.stateTimer = 0;
        actor.stateDuration = 0;
        actor.superArmor = false;
      }
    }

    if (actor.cdDodge > 0) actor.cdDodge = Math.max(0, actor.cdDodge - dt);
    if (actor.cdSkill1 > 0) actor.cdSkill1 = Math.max(0, actor.cdSkill1 - dt);
    if (actor.cdSkill2 > 0) actor.cdSkill2 = Math.max(0, actor.cdSkill2 - dt);
    if (actor.invulnTimer > 0) actor.invulnTimer = Math.max(0, actor.invulnTimer - dt);
    if (actor.counterBracerCd > 0) actor.counterBracerCd = Math.max(0, actor.counterBracerCd - dt);
    if (actor.prismBounceCdTimer > 0) actor.prismBounceCdTimer = Math.max(0, actor.prismBounceCdTimer - dt);
    if (actor.dodgeNextVulnBuff > 0) actor.dodgeNextVulnBuff = Math.max(0, actor.dodgeNextVulnBuff - dt);
    if ((mods.voidShieldIntervalSec || 0) > 0) {
      if (!actor.voidCloakReady) {
        actor.voidShieldCd = Math.max(0, (actor.voidShieldCd || 0) - dt);
        if (actor.voidShieldCd <= 0) actor.voidCloakReady = true;
      }
    } else {
      actor.voidCloakReady = false;
    }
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

    // Phase 4B Void Weaver Crystal-Overload Void Erosion DoT (4.0s violet sparks + DoT + +15% dmg taken)
    if ((actor.voidErosionTimer || 0) > 0) {
      actor.voidErosionTimer = Math.max(0, actor.voidErosionTimer - dt);
      actor.voidErosionVfxAccum = (actor.voidErosionVfxAccum || 0) + dt;
      if (actor.voidErosionVfxAccum >= 0.26) {
        actor.voidErosionVfxAccum = 0;
        spawnVfxMesh('lava_spark', {
          x: actor.x + (NS.utils.prng() - 0.5) * 0.45,
          y: 0.90 + NS.utils.prng() * 0.65,
          z: actor.z + (NS.utils.prng() - 0.5) * 0.45,
          vx: (NS.utils.prng() - 0.5) * 0.8,
          vy: 1.6 + NS.utils.prng() * 1.1,
          vz: (NS.utils.prng() - 0.5) * 0.8,
          gravity: -1.6,
          color: 0xc084fc,
          radius: 0.20,
          life: 0.32
        });
      }
      var netEr = NS.engine.net;
      var canAuthEr = !netEr || !netEr.isCoopActive() || netEr.isHost();
      if (canAuthEr && !actor.downed) {
        actor.voidErosionTickAccum = (actor.voidErosionTickAccum || 0) + dt;
        if (actor.voidErosionTickAccum >= 0.80) {
          actor.voidErosionTickAccum = 0;
          applyDamageToActor(actor, 7, { fromVoidErosion: true });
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
    var roomSafeCleared = !!(NS.state.run && (NS.state.run.portalOpen || NS.state.run.roomCleared || NS.state.run.bossCleared));
    var hazards = roomSafeCleared ? [] : (NS.state.hazards || []);
    for (var hi = 0; hi < hazards.length; hi++) {
      var hz = hazards[hi];
      if (!hz || hz.disabled) continue;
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
    if (NS.state.mode === 'map' || NS.state.mode === 'reward' || NS.state.mode === 'summary' || NS.state.mode === 'chapter_summary') {
      if (NS.state.mode === 'map' && NS.state.run && NS.state.run.active && NS.state.run.routeMapOpen && NS.state.run.routeMapMode === 'select') {
        var rRun = NS.state.run;
        if (isCoopRouteConsensusActive() && rRun.routeConsensusTimer > 0 && rRun.routeVotes && rRun.routeVotes.P1 && rRun.routeVotes.P1 === rRun.routeVotes.P2) {
          rRun.routeConsensusTimer = Math.max(0, rRun.routeConsensusTimer - dt);
          if (rRun.routeConsensusTimer <= 0) {
            var commitNodeId = rRun.routeConsensusNodeId || rRun.routeVotes.P1;
            rRun.routeConsensusNodeId = null;
            if (net && net.isHost()) {
              var commitNode = getMapNode(commitNodeId);
              if (net.broadcastRouteMapCommit) {
                net.broadcastRouteMapCommit(
                  commitNodeId,
                  commitNode ? commitNode.layer : ((rRun.currentLayer || 1) + 1),
                  commitNode ? (commitNode.sceneId || commitNode.sceneVariant || '') : ''
                );
              }
              enterMapNode(commitNodeId, { suppressStageEnter: true });
            }
          }
        } else if (rRun.routeConsensusTimer > 0 && !isCoopRouteConsensusActive()) {
          rRun.routeConsensusTimer = 0;
          rRun.routeConsensusNodeId = null;
        }
      }
      if (_env && _env.update) _env.update(dt);
      return;
    }
    if (NS.state.run && NS.state.run.routeMapOpen && NS.state.run.routeMapMode === 'readonly' && !coopActiveRun) {
      if (_env && _env.update) _env.update(dt);
      return;
    }

    NS.state.tick += 1;
    NS.state.elapsedSec += dt;

    var liveLockedTarget = null;
    var wCurP = getWeapon(p.weaponId);
    var isMobileAutoHold = !!(
      !p.downed && !p.spectating &&
      inp.activeDevice !== 'keyboard' &&
      !inp.aimDragged && inp.aimMode !== 'MANUAL' &&
      (inp.attackHeld || p.actionState === 'CHARGE')
    );

    if (isMobileAutoHold) {
      liveLockedTarget = findAutoLockTarget(p.x, p.z, getAutoAimRangeForWeapon(wCurP), p.facing, inp.aimLockedTargetId);
      inp.aimLockedTargetId = liveLockedTarget ? liveLockedTarget.id : null;
      if (liveLockedTarget) {
        var ldx = liveLockedTarget.x - p.x;
        var ldz = liveLockedTarget.z - p.z;
        var ld = Math.hypot(ldx, ldz) || 1;
        inp.aimX = ldx / ld;
        inp.aimZ = ldz / ld;
      }
    }

    if (inp.attackHeld && !p.downed && !p.spectating) {
      inp.attackHoldSec += dt;
      if (inp.attackHoldSec >= NS.config.CHARGE_HOLD_SEC && (p.actionState === 'IDLE' || p.actionState === 'MOVE')) {
        var initAim = (inp.aimDragged || inp.activeDevice === 'keyboard' || liveLockedTarget)
          ? { x: inp.aimX, z: inp.aimZ }
          : NS.utils.yawToDir(p.facing);
        if (inp.aimDragged && inp.aimMode === 'MANUAL') {
          var initMag = applyManualAimMagnetism(p, initAim);
          if (initMag) {
            initAim = { x: initMag.x, z: initMag.z };
            if (initMag.magnetized) liveLockedTarget = initMag.target;
          }
        }
        if (actorStartCharge(p, initAim)) {
          inp.isAiming = true;
          if (net && net.isCoopActive()) net.sendPlayerAction('charge_start', initAim);
        }
      }
    }

    var activeAimX = Math.sin(p.facing);
    var activeAimZ = Math.cos(p.facing);
    if (inp.aimDragged && inp.aimMode === 'MANUAL') {
      var liveMag = applyManualAimMagnetism(p, { x: inp.aimX, z: inp.aimZ });
      if (liveMag) {
        activeAimX = liveMag.x;
        activeAimZ = liveMag.z;
        if (liveMag.magnetized && p.actionState === 'CHARGE') liveLockedTarget = liveMag.target;
      } else {
        activeAimX = inp.aimX;
        activeAimZ = inp.aimZ;
      }
    } else if (inp.aimDragged || inp.activeDevice === 'keyboard' || (isMobileAutoHold && liveLockedTarget)) {
      activeAimX = inp.aimX;
      activeAimZ = inp.aimZ;
    }

    // Phase 3C / 6.2: Decay post-dodge shadow/crit timers & Common T3 Dual Resonance dynamic buff
    if (p.postDodgeShadowTimer > 0) p.postDodgeShadowTimer = Math.max(0, p.postDodgeShadowTimer - dt);
    if (p.postDodgeCritBonusTimer > 0) p.postDodgeCritBonusTimer = Math.max(0, p.postDodgeCritBonusTimer - dt);
    if (partner && partner.postDodgeShadowTimer > 0) partner.postDodgeShadowTimer = Math.max(0, partner.postDodgeShadowTimer - dt);
    if (partner && partner.postDodgeCritBonusTimer > 0) partner.postDodgeCritBonusTimer = Math.max(0, partner.postDodgeCritBonusTimer - dt);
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
          var isManualGuide = !!(inp.aimDragged && inp.aimMode === 'MANUAL');
          if (_aimArrowMat) _aimArrowMat.color.setHex(isManualGuide ? 0xcbd5e1 : 0xf5c542);
          if (_aimArrowCoreMat) _aimArrowCoreMat.color.setHex(isManualGuide ? 0xf8fafc : 0xfff8dc);
          _aimArrow.rotation.y = p.facing;
          var guideLen = w.role === 'ranged'
            ? (liveLockedTarget ? NS.utils.clamp(NS.utils.dist2D(p.x, p.z, liveLockedTarget.x, liveLockedTarget.z) - 0.85, 2.2, 14.0) : (5.5 + p.chargeRatio * 5.0))
            : (liveLockedTarget ? NS.utils.clamp(NS.utils.dist2D(p.x, p.z, liveLockedTarget.x, liveLockedTarget.z) - 0.65, 1.8, 6.5) : (2.6 + p.chargeRatio * 1.8));
          var udA = _aimArrow.userData;
          if (udA && udA.shaft && udA.coreBeam && udA.head) {
            udA.shaft.scale.set(1, guideLen, 1);
            udA.coreBeam.scale.set(1, guideLen, 1);
            udA.head.position.z = 0.55 + guideLen + 0.16;
          }
          _aimArrow.scale.set(1, 1, 1);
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
      if (_aimTargetRing) {
        var showLockRing = !!(showChargeAim && liveLockedTarget && liveLockedTarget.hp > 0);
        _aimTargetRing.visible = showLockRing;
        if (showLockRing) {
          _aimTargetRing.position.set(liveLockedTarget.x, 0, liveLockedTarget.z);
          var lockSc = Math.max(0.85, (liveLockedTarget.radius || 0.7) * 1.38);
          var pulseSc = lockSc * (1.0 + Math.sin((NS.state.elapsedSec || 0) * 8.0) * 0.05);
          _aimTargetRing.scale.set(pulseSc, 1, pulseSc);
          _aimTargetRing.rotation.y = (NS.state.elapsedSec || 0) * 1.6;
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

    if (NS.state.mode === 'event' && NS.state.run && NS.state.run.active && !NS.state.run.eventResolved && isCoopAltarConsensusActive()) {
      var aRun = NS.state.run;
      if (aRun.altarConsensusTimer > 0 && aRun.altarVotes && aRun.altarVotes.P1 >= 0 && aRun.altarVotes.P1 === aRun.altarVotes.P2) {
        var prevDisp = Math.ceil(aRun.altarConsensusTimer * 10);
        aRun.altarConsensusTimer = Math.max(0, aRun.altarConsensusTimer - dt);
        if (Math.ceil(aRun.altarConsensusTimer * 10) !== prevDisp) {
          notifyAltarVoteUi();
        }
        if (aRun.altarConsensusTimer <= 0) {
          var commitChoice = aRun.altarConsensusChoice >= 0 ? aRun.altarConsensusChoice : aRun.altarVotes.P1;
          aRun.altarConsensusChoice = -1;
          if (net && net.isHost()) {
            var outSeed = ((((aRun.matchSeed || NS.state.matchSeed || 1337) ^ (NS.state.tick * 2654435761)) >>> 0) || 202661);
            if (net.broadcastAltarCommit) net.broadcastAltarCommit(commitChoice, outSeed);
            commitEventAltarChoice(commitChoice, { outcomeSeed: outSeed });
          }
        }
      }
    }

    // Update enemies
    for (var ei = NS.state.enemies.length - 1; ei >= 0; ei--) {
      var en = NS.state.enemies[ei];
      if (!en.isDummy && en.hp <= 0) {
        despawnEnemyVisual(en);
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
      if (en.voidVulnTimer > 0) {
        en.voidVulnTimer = Math.max(0, en.voidVulnTimer - dt);
        if (en.voidVulnTimer <= 0) en.voidVulnMult = 1.0;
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
            despawnEnemyVisual(en);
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
            despawnEnemyVisual(en);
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
            despawnEnemyVisual(en);
            NS.state.enemies.splice(ei, 1);
            continue;
          }
        }
      }

      if (!en.isDummy && (!coopActiveRun || (net && net.isHost()))) {
        var prevEnX = en.x;
        var prevEnZ = en.z;
        _activeTelegraphOwnerId = en.id;
        try {
          stepDungeonEnemy(en, dt);
        } finally {
          _activeTelegraphOwnerId = '';
        }
        en.vx = dt > 0.0001 ? NS.utils.clamp((en.x - prevEnX) / dt, -18, 18) : 0;
        en.vz = dt > 0.0001 ? NS.utils.clamp((en.z - prevEnZ) / dt, -18, 18) : 0;
        if (en.hp <= 0) {
          despawnEnemyVisual(en);
          NS.state.enemies.splice(ei, 1);
          continue;
        }
      } else if (!en.isDummy && coopActiveRun && net && net.isGuest() && en._netTarget) {
        // Phase 6.2: Guest adaptive velocity-buffered interpolation (60ms P2P / 90ms WS) + obstacle-clamped lead + windup sync!
        var nt = en._netTarget;
        var pmInterp = net.getPingMetrics ? net.getPingMetrics() : null;
        var isP2pMode = !!(pmInterp && pmInterp.p2p);
        var maxLeadSec = isP2pMode ? 0.06 : 0.09;
        var lead = NS.utils.clamp((NS.state.elapsedSec || 0) - nt.ts, 0, maxLeadSec);
        var px = nt.x + (nt.vx || 0) * lead;
        var pz = nt.z + (nt.vz || 0) * lead;
        var clampedE = resolveCircleAgainstObstacles(px, pz, en.radius || 0.65);
        var edist = NS.utils.dist2D(en.x, en.z, clampedE.x, clampedE.z);
        var snapD = (NS.config && NS.config.COOP_LERP_SNAP_DIST) || 4.5;
        if (edist >= snapD) {
          en.x = clampedE.x;
          en.z = clampedE.z;
        } else if (edist > 0.004) {
          var eRate = isP2pMode ? 20 : 15;
          var eAlpha = 1 - Math.exp(-eRate * dt);
          en.x = NS.utils.lerp(en.x, clampedE.x, eAlpha);
          en.z = NS.utils.lerp(en.z, clampedE.z, eAlpha);
        }
        var eyAlpha = 1 - Math.exp(-(isP2pMode ? 22 : 18) * dt);
        en.facing = NS.utils.lerpAngle(en.facing || 0, nt.yaw || 0, eyAlpha);
        if (en._windupSyncTimer > 0) {
          en._windupSyncTimer = Math.max(0, en._windupSyncTimer - dt);
          en.aiState = 'WINDUP';
        } else if (en.stunTimer <= 0 && en.frozenTimer <= 0) {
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
    var liveVoidCrystals = 0;
    for (var bti = 0; bti < NS.state.enemies.length; bti++) {
      var bCand = NS.state.enemies[bti];
      if (bCand.isBoss && bCand.hp > 0 && !liveBossForTether) liveBossForTether = bCand;
      if (bCand.defId === 'furnace_core' && bCand.hp > 0) liveFurnaceCores += 1;
      if (bCand.defId === 'void_crystal' && bCand.hp > 0) liveVoidCrystals += 1;
    }
    if (liveBossForTether && (liveBossForTether.defId === 'molten_colossus' || liveBossForTether.defId === 'void_weaver')) {
      if (!coopActiveRun || (net && net.isHost())) {
        var nextOverheat = (liveBossForTether.defId === 'void_weaver') ? (liveVoidCrystals > 0) : (liveFurnaceCores > 0);
        if (liveBossForTether.hammerOverheated !== nextOverheat) {
          liveBossForTether.hammerOverheated = nextOverheat;
          if (coopActiveRun && net && net.isHost() && net.pushStateSyncNow) net.pushStateSyncNow();
        }
      }
      if (liveBossForTether.rig && liveBossForTether.rig.setOverheat) {
        liveBossForTether.rig.setOverheat(!!liveBossForTether.hammerOverheated);
      }
      if (liveBossForTether.defId === 'void_weaver' && liveBossForTether.rig) {
        if (liveBossForTether.rig.setLaserState) {
          var lActive = (liveBossForTether.laserActive || 0) > 0;
          var lWarn = (liveBossForTether.laserActive || 0) === 1;
          var lCnt = liveBossForTether.laserCount || (liveBossForTether.hammerOverheated ? 3 : 2);
          var lAng = liveBossForTether.laserAngle || 0;
          var lLens = [];
          if (lActive) {
            var lMax = liveBossForTether.laserLength || 13.4;
            for (var ll = 0; ll < lCnt; ll++) {
              var ba = lAng + (ll / lCnt) * Math.PI * 2;
              lLens.push(raycastTallObstacleDist(liveBossForTether.x, liveBossForTether.z, Math.sin(ba), Math.cos(ba), lMax));
            }
          }
          liveBossForTether.rig.setLaserState(lActive, lAng, lCnt, lLens, !!liveBossForTether.hammerOverheated, lWarn);
        }
        if (liveBossForTether.rig.setGravityVortexVisible) {
          liveBossForTether.rig.setGravityVortexVisible(!!liveBossForTether.gravityActive);
        }
      }
    }
    for (var ri = 0; ri < NS.state.enemies.length; ri++) {
      var ren = NS.state.enemies[ri];
      if (ren.rig) {
        ren.rig.group.position.set(ren.x, ren.y, ren.z);
        if (!ren.isDummy) ren.rig.group.rotation.y = ren.facing;
        if (ren.isTotem && ren.rig.setTetherTarget) {
          var targetBeamY = (ren.defId === 'void_crystal') ? 2.74 : ((ren.defId === 'furnace_core') ? 2.26 : 1.75);
          if (liveBossForTether) ren.rig.setTetherTarget(liveBossForTether.x, targetBeamY, liveBossForTether.z);
          else ren.rig.setTetherTarget(null);
        }
        if ((ren.defId === 'furnace_core' || ren.defId === 'void_crystal') && ren.rig.setHpRatio) {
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

    // Wave / room clear check (Phase 6.1: GUEST NEVER spawns local waveQueue — waits strictly for HOST STATE_SYNC!)
    if (NS.state.run.active && NS.state.mode === 'dungeon' && NS.state.enemies.length === 0) {
      if (net && net.isGuest && net.isGuest()) {
        if ((NS.state.run.portalOpen || NS.state.run.roomCleared) && !NS.state.run.activeDraft) {
          onRoomCombatCleared();
        }
      } else if (NS.state.run.waveQueue.length > 0) {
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
      // Phase 4B Homing Enemy Starbolts: gently curve toward nearest alive player (blocked by tall cover!)
      if (proj.isEnemy && proj.homing && (proj.homingTurnRate || 0) > 0) {
        var hTargets = [p, partner].filter(function (a) { return a && !a.downed && !a.spectating; });
        var hBest = null;
        var hBestD = Infinity;
        for (var hi2 = 0; hi2 < hTargets.length; hi2++) {
          var hd2 = NS.utils.dist2D(proj.x, proj.z, hTargets[hi2].x, hTargets[hi2].z);
          if (hd2 < hBestD) { hBestD = hd2; hBest = hTargets[hi2]; }
        }
        if (hBest && hBestD > 0.3) {
          var curYawP = NS.utils.dirToYaw(proj.vx, proj.vz);
          var desYawP = NS.utils.dirToYaw(hBest.x - proj.x, hBest.z - proj.z);
          var maxTurnP = proj.homingTurnRate * dt;
          var dYawP = Math.atan2(Math.sin(desYawP - curYawP), Math.cos(desYawP - curYawP));
          var nextYawP = curYawP + NS.utils.clamp(dYawP, -maxTurnP, maxTurnP);
          var spdP = proj.speed || Math.sqrt(proj.vx * proj.vx + proj.vz * proj.vz) || 9.8;
          proj.vx = Math.sin(nextYawP) * spdP;
          proj.vz = Math.cos(nextYawP) * spdP;
          if (proj.mesh) proj.mesh.rotation.y = nextYawP;
        }
      }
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
              applyDamageToActor(ac, proj.dmg, { applyVoidErosion: !!proj.applyVoidErosion });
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
      var proxNear = false;
      if (itgt && !itgt.resolved) {
        var iDist = NS.utils.dist2D(p.x, p.z, itgt.x, itgt.z);
        var iRad = itgt.radius || 2.8;
        NS.state.run.activeInteractPrompt = (iDist <= iRad) ? itgt : null;
        proxNear = (iDist <= iRad) || !!(partner && !partner.downed && NS.utils.dist2D(partner.x, partner.z, itgt.x, itgt.z) <= iRad);
      } else {
        NS.state.run.activeInteractPrompt = null;
      }
      if (_env && _env.setProximityActive) _env.setProximityActive(proxNear);
      if (NS.state.run.portalOpen) {
        var pp = NS.state.run.portalPos;
        if (pp && NS.utils.dist2D(p.x, p.z, pp.x, pp.z) < 1.95) triggerPortalRouteMap();
      }
    } else if (NS.state.run) {
      NS.state.run.activeInteractPrompt = null;
      if (_env && _env.setProximityActive) _env.setProximityActive(false);
    }

    // Phase 4B.3: Keep dynamic Boss furnace_core / void_crystal colliders synchronized with live entities!
    syncDynamicTotemObstacles(false);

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
    if (_aimTargetRing && _scene) {
      _scene.remove(_aimTargetRing);
      NS.engine.rig.disposeObject3D(_aimTargetRing);
      _aimTargetRing = null;
      _aimTargetRingOuter = null;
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
    if (_aimTargetRing) _aimTargetRing.visible = !!vis;
    if (_rangeCircle) _rangeCircle.visible = !!vis;
  }

  function getActiveSceneInfo() {
    var orbitPos = [];
    if (_env && _env.group && _env.group.userData && Array.isArray(_env.group.userData.orbitPlanets) && window.THREE) {
      _env.group.updateMatrixWorld(true);
      var wp = new window.THREE.Vector3();
      var pls = _env.group.userData.orbitPlanets;
      for (var pi = 0; pi < pls.length; pi++) {
        pls[pi].getWorldPosition(wp);
        orbitPos.push({ r: Number(Math.hypot(wp.x, wp.z).toFixed(2)), y: Number(wp.y.toFixed(2)) });
      }
    }
    return {
      sceneVariant: (_env && _env.sceneVariant) || '',
      floorTexKey: (_env && _env.floorTexKey) || '',
      sceneFeatureTags: (_env && _env.sceneFeatureTags) ? Object.assign({}, _env.sceneFeatureTags) : {},
      portalState: (_env && _env.getPortalState) ? _env.getPortalState() : null,
      turretStates: (_env && _env.getTrapTurretStates) ? _env.getTrapTurretStates() : [],
      interactRingMeta: (_env && _env.getInteractRingMeta) ? _env.getInteractRingMeta() : null,
      proximityResponse: (_env && _env.getProximityResponse) ? _env.getProximityResponse() : 0,
      orbitPlanets: orbitPos
    };
  }
  function setPortalOpen(open, instant) {
    if (open) shutdownRoomTraps();
    if (_env && _env.setPortalOpen) _env.setPortalOpen(!!open, !!instant);
  }

  NS.engine.combat = {
    init: init,
    resetLobbyArena: resetLobbyArena,
    returnToLobby: returnToLobby,
    startChapterRun: startChapterRun,
    startCoopRunFromHost: startCoopRunFromHost,
    enterMapNode: enterMapNode,
    openRouteMap: openRouteMap,
    closeRouteMap: closeRouteMap,
    triggerPortalRouteMap: triggerPortalRouteMap,
    openChapterSummaryModal: openChapterSummaryModal,
    confirmChapterSummaryNext: confirmChapterSummaryNext,
    applyChapterSummaryReady: applyChapterSummaryReady,
    onCoopPeerDisconnectedInChapterSummary: onCoopPeerDisconnectedInChapterSummary,
    isCoopChapterSummaryConsensusActive: isCoopChapterSummaryConsensusActive,
    syncBgmForGameState: syncBgmForGameState,
    advanceToNextChapter: advanceToNextChapter,
    applyChapterAdvance: applyChapterAdvance,
    handleBossVictory: handleBossVictory,
    voteRouteNode: voteRouteNode,
    commitSoloRouteNode: commitSoloRouteNode,
    applyRouteMapCommit: applyRouteMapCommit,
    onCoopPeerDisconnectedInRouteMap: onCoopPeerDisconnectedInRouteMap,
    isCoopRouteConsensusActive: isCoopRouteConsensusActive,
    getValidNextNodeIds: getValidNextNodeIds,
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
    pickEliteRelic: pickEliteRelic,
    rerollCurrentDraft: rerollCurrentDraft,
    resolveRelicReplace: resolveRelicReplace,
    dropRelicToGround: dropRelicToGround,
    salvageRelic: salvageRelic,
    pickupGroundRelic: pickupGroundRelic,
    buyShopItem: buyShopItem,
    chooseCampOption: chooseCampOption,
    chooseEventOption: chooseEventOption,
    applyAltarVote: applyAltarVote,
    applyAltarCommit: applyAltarCommit,
    commitEventAltarChoice: commitEventAltarChoice,
    isCoopAltarConsensusActive: isCoopAltarConsensusActive,
    onCoopPeerDisconnectedInAltar: onCoopPeerDisconnectedInAltar,
    applyPeerNonCombatSync: applyPeerNonCombatSync,
    despawnEnemyVisual: despawnEnemyVisual,
    reconcileSceneEnemyMeshes: reconcileSceneEnemyMeshes,
    getSceneEnemyMeshCount: getSceneEnemyMeshCount,
    openRoomInteractModal: openRoomInteractModal,
    closeRoomInteractModal: closeRoomInteractModal,
    confirmNonCombatReady: confirmNonCombatReady,
    debugJumpRoom: debugJumpRoom,
    triggerEventAmbushVisual: triggerEventAmbushVisual,
    stepLavaVents: stepLavaVents,
    shutdownRoomTraps: shutdownRoomTraps,
    syncDynamicTotemObstacles: syncDynamicTotemObstacles,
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
    resetAllCombatInputs: resetAllCombatInputs,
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
    raycastTallObstacleDist: raycastTallObstacleDist,
    hasLineOfSight: hasLineOfSight,
    steerMoveDir: steerMoveDir,
    spawnProjectile: spawnProjectile,
    spawnVfxMesh: spawnVfxMesh,
    spawnZoneSummon: spawnZoneSummon,
    spawnTurretSummon: spawnTurretSummon,
    triggerChainLightning: triggerChainLightning,
    spawnEnemyFromDef: spawnEnemyFromDef,
    spawnTelegraph: spawnTelegraph,
    applyLifestealToActor: applyLifestealToActor,
    applyDamageToEnemy: applyDamageToEnemy,
    applyDamageToActor: applyDamageToActor,
    startBossChannel: startBossChannel,
    startBossPhase2Transition: startBossPhase2Transition,
    spawnBossSaplingTotems: spawnBossSaplingTotems,
    findAutoLockTarget: findAutoLockTarget,
    applyManualAimMagnetism: applyManualAimMagnetism,
    getAutoAimRangeForWeapon: getAutoAimRangeForWeapon,
    getAimGuideState: function () {
      return {
        aimMode: (NS.state && NS.state.input && NS.state.input.aimMode) || 'AUTO',
        lockedTargetId: (NS.state && NS.state.input && NS.state.input.aimLockedTargetId) || null,
        guideVisible: !!(_aimIndicator && _aimIndicator.visible && _aimArrow && _aimArrow.visible),
        guideColorHex: _aimArrowMat ? _aimArrowMat.color.getHex() : 0,
        targetRingVisible: !!(_aimTargetRing && _aimTargetRing.visible)
      };
    },
    computeMagicBowTargetPos: computeMagicBowTargetPos,
    getAlignmentSnapshot: getAlignmentSnapshot,
    registerCoopEventHandler: registerCoopEventHandler,
    triggerCoopEvent: triggerCoopEvent,
    getSnapshot: getSnapshot,
    applySnapshot: applySnapshot,
    dispose: dispose
  };
})();
