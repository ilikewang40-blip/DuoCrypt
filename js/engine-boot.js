(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-boot.js');
  }

  var _rafId = 0;
  var _running = false;
  var _lastFrameTs = 0;
  var _accumulator = 0;
  var _renderAccum = 0;
  var _fpsFrames = 0;
  var _fpsAccum = 0;
  var _resizeTimer = 0;
  var _memoryFpsFallback = 60;

  function detectMobileDevice() {
    var touchPts = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    var coarse = false;
    try {
      coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    } catch (_e) {}
    return touchPts > 0 || /Mobi|Android|iPhone|iPad|iPod/i.test(ua) || coarse;
  }

  function getEffectivePixelRatio() {
    var isMob = detectMobileDevice();
    NS.state.perf.isMobileDevice = isMob;
    var cap = isMob ? (NS.config.MOBILE_MAX_PIXEL_RATIO || 1.5) : (NS.config.MAX_PIXEL_RATIO || 2);
    var pr = Math.min(window.devicePixelRatio || 1, cap);
    NS.state.perf.pixelRatio = pr;
    return pr;
  }

  function loadSavedTargetFps() {
    try {
      var key = NS.config.FPS_STORAGE_KEY || 'duocrypt_fps_mode_v1';
      var saved = window.localStorage ? window.localStorage.getItem(key) : null;
      if (saved === '30' || saved === '60') {
        _memoryFpsFallback = Number(saved);
        return _memoryFpsFallback;
      }
    } catch (_e) {}
    return _memoryFpsFallback;
  }

  function setTargetFps(fps) {
    var next = (Number(fps) <= 30) ? 30 : 60;
    _memoryFpsFallback = next;
    NS.state.perf.targetFps = next;
    NS.state.debug.targetFps = next;
    _renderAccum = 0;
    try {
      var key = NS.config.FPS_STORAGE_KEY || 'duocrypt_fps_mode_v1';
      if (window.localStorage) window.localStorage.setItem(key, String(next));
    } catch (_e) {}
    return next;
  }

  function getTargetFps() {
    return NS.state.perf.targetFps || 60;
  }

  function toggleTargetFps() {
    return setTargetFps(getTargetFps() <= 30 ? 60 : 30);
  }

  function reportFatal(title, details) {
    if (typeof NS._showBootError === 'function') {
      NS._showBootError(title, details);
    } else {
      console.error('[DuoCrypt Fatal]', title, details);
    }
  }

  function preflightCheck() {
    var missing = [];
    if (!window.THREE) missing.push('THREE (Three.js)');
    if (!NS.config) missing.push('NS.config');
    if (!NS.utils || typeof NS.utils.prng !== 'function' || typeof NS.utils.dirToYaw !== 'function') missing.push('NS.utils');
    if (!NS.data || !NS.data.weapons || NS.data.weaponList.length !== 6) missing.push('NS.data.weapons (6 branches)');
    if (!NS.data || !NS.data.cards) missing.push('NS.data.cards');
    if (!NS.data || !NS.data.chapters) missing.push('NS.data.chapters');
    if (!NS.data || !NS.data.meta) missing.push('NS.data.meta');
    if (!NS.engine.save) missing.push('NS.engine.save');
    if (!NS.engine.net) missing.push('NS.engine.net');
    if (!NS.engine.rig || typeof NS.engine.createCharacterRig !== 'function') missing.push('NS.engine.rig');
    if (!NS.engine.audio) missing.push('NS.engine.audio');
    if (!NS.engine.combat) missing.push('NS.engine.combat');
    if (!NS.engine.ai) missing.push('NS.engine.ai');
    if (!NS.engine.camera) missing.push('NS.engine.camera');
    if (!NS.engine.ui) missing.push('NS.engine.ui');

    if (missing.length > 0) {
      reportFatal('開機 Preflight 自檢失敗', '缺少必要模組：\n- ' + missing.join('\n- '));
      return false;
    }
    return true;
  }

  function syncViewportSize() {
    var container = NS.state.renderer.container;
    var renderer = NS.state.renderer.webgl;
    if (!container || !renderer) return;
    var w = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    var h = Math.max(1, container.clientHeight || window.innerHeight || 720);
    NS.state.renderer.width = w;
    NS.state.renderer.height = h;
    renderer.setPixelRatio(getEffectivePixelRatio());
    renderer.setSize(w, h, false);
    if (NS.engine.camera) NS.engine.camera.resize(w, h);
  }

  function handleResize() {
    syncViewportSize();
    if (_resizeTimer) clearTimeout(_resizeTimer);
    _resizeTimer = setTimeout(syncViewportSize, 140);
  }

  function initWebGL() {
    var THREE = window.THREE;
    var container = document.getElementById('canvas-wrap');
    if (!container) throw new Error('Missing #canvas-wrap DOM container');

    var scene = new THREE.Scene();
    var w = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    var h = Math.max(1, container.clientHeight || window.innerHeight || 720);

    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false
      });
    } catch (err) {
      throw new Error('無法建立 WebGLRenderer（請確認瀏覽器已啟用 WebGL）：' + err.message);
    }

    // Load persisted 60/30 FPS preference (default 60 FPS; try/catch safe for private mode)
    setTargetFps(loadSavedTargetFps());

    renderer.setPixelRatio(getEffectivePixelRatio());
    renderer.setSize(w, h, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;

    container.textContent = '';
    container.appendChild(renderer.domElement);

    NS.state.renderer.scene = scene;
    NS.state.renderer.webgl = renderer;
    NS.state.renderer.container = container;
    NS.state.renderer.width = w;
    NS.state.renderer.height = h;

    var ctxBanner = document.getElementById('ctx-lost-banner');
    renderer.domElement.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      NS.state.renderer.contextLost = true;
      pause();
      if (ctxBanner) ctxBanner.classList.add('is-visible');
    }, false);

    renderer.domElement.addEventListener('webglcontextrestored', function () {
      NS.state.renderer.contextLost = false;
      if (ctxBanner) ctxBanner.classList.remove('is-visible');
      syncViewportSize();
      resume();
    }, false);

    if (NS.engine.save && NS.engine.save.loadLocal) {
      NS.engine.save.loadLocal();
    }
    if (NS.engine.net && NS.engine.net.init) {
      NS.engine.net.init();
    }

    NS.engine.camera.init(scene, w / h);
    NS.engine.combat.init(scene);
    NS.engine.ui.init();

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) pause();
      else resume();
    });
  }

  // Decoupled simulation + throttled render step:
  // Physics & combat ALWAYS step at strict FIXED_DT (1/60s); 30 FPS power-saver ONLY throttles WebGL renderer.render() to 30Hz!
  function stepFrameLoop(rawDt) {
    var dt = Math.min(Math.max(0, rawDt), NS.config.MAX_DT);
    _accumulator += dt;

    var fixedDt = NS.config.FIXED_DT;
    var steps = 0;
    while (_accumulator >= fixedDt - 1e-9 && steps < 5) {
      NS.engine.combat.step(fixedDt);
      NS.state.perf.simSteps += 1;
      _accumulator = Math.max(0, _accumulator - fixedDt);
      steps += 1;
    }

    var p = NS.state.player;
    if (p && NS.engine.camera) {
      // Strict slot isolation: camera follows local `p` unless local `p` itself is spectating!
      var camTarget = (p.spectating && NS.state.partner && !NS.state.partner.spectating) ? NS.state.partner : p;
      var aimOff = (!p.spectating && p.actionState === 'CHARGE')
        ? { x: NS.state.input.aimX * 1.4, z: NS.state.input.aimZ * 1.4 }
        : (!p.spectating ? { x: NS.state.input.moveX * 0.5, z: NS.state.input.moveZ * 0.5 } : { x: 0, z: 0 });
      NS.engine.camera.update(dt, camTarget, aimOff);
    }

    var targetFps = NS.state.perf.targetFps || 60;
    var shouldRender = true;
    if (targetFps <= 30) {
      _renderAccum += dt;
      var renderInterval = 1 / 30;
      if (_renderAccum + 0.0005 >= renderInterval) {
        _renderAccum = Math.max(0, _renderAccum - renderInterval);
        if (_renderAccum > renderInterval) _renderAccum = 0;
        shouldRender = true;
      } else {
        shouldRender = false;
      }
    }

    if (shouldRender && NS.state.renderer.webgl && NS.state.renderer.scene && NS.state.renderer.camera) {
      NS.state.renderer.webgl.render(NS.state.renderer.scene, NS.state.renderer.camera);
      NS.state.perf.renderedFrames += 1;
    }

    return { steps: steps, rendered: shouldRender, dt: dt };
  }

  function frameLoop(ts) {
    if (!_running) return;
    _rafId = window.requestAnimationFrame(frameLoop);

    if (NS.state.paused || NS.state.renderer.contextLost) {
      _lastFrameTs = ts;
      return;
    }

    if (NS.state.captureFrozen) {
      if (NS.state.renderer.webgl && NS.state.renderer.scene && NS.state.renderer.camera) {
        NS.state.renderer.webgl.render(NS.state.renderer.scene, NS.state.renderer.camera);
      }
      _lastFrameTs = ts;
      return;
    }

    if (!_lastFrameTs) _lastFrameTs = ts;
    var rawDt = (ts - _lastFrameTs) / 1000;
    _lastFrameTs = ts;

    var res = stepFrameLoop(rawDt);
    var fixedDt = NS.config.FIXED_DT;

    if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, res.dt);

    if (res.rendered) _fpsFrames += 1;
    _fpsAccum += rawDt > 0 ? rawDt : fixedDt;
    if (_fpsAccum >= 0.25) {
      NS.state.debug.fps = _fpsFrames / _fpsAccum;
      NS.state.debug.frameMs = _fpsFrames > 0 ? ((_fpsAccum / _fpsFrames) * 1000) : 33.33;
      NS.state.debug.drawCalls = NS.state.renderer.webgl ? NS.state.renderer.webgl.info.render.calls : 0;
      _fpsFrames = 0;
      _fpsAccum = 0;
      if (NS.engine.ui) NS.engine.ui.updateDebugPanel(NS.state.debug);
    }
  }

  function pause() {
    NS.state.paused = true;
    _accumulator = 0;
    _renderAccum = 0;
  }

  function resume() {
    if (NS.state.renderer.contextLost) return;
    NS.state.paused = false;
    _lastFrameTs = 0;
    _accumulator = 0;
    _renderAccum = 0;
  }

  function isFiniteState() {
    var actors = [NS.state.player, NS.state.partner];
    for (var a = 0; a < actors.length; a++) {
      var ac = actors[a];
      if (!ac || !isFinite(ac.x) || !isFinite(ac.z) || !isFinite(ac.hp) || !isFinite(ac.facing)) return false;
    }
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var e = NS.state.enemies[i];
      if (!isFinite(e.x) || !isFinite(e.z) || !isFinite(e.hp) || !isFinite(e.poise)) return false;
    }
    return true;
  }

  // Phase 2.8 Comprehensive Smoke Test:
  // 1. 6-Angle Direction Alignment (< 1 deg) + Weapon World-Axis Alignment (< 5 deg yaw, < 10 deg pitch)
  // 1C. Phase 2.8 No-Clip Clearance: Longbow/MagicBow grip, nock & right hand strictly outside Torso OBB; Shield zero overlap with PauldronL/Torso & front normal facing forward
  // 2. All 6 Weapons Animations & Skills (Shield, Greatsword, Dualblade, Longbow, Crossbow, MagicBow)
  // 3. Additive Damage Pool, Ch1-Ch3 Scaling, Lv.5-6 XP, 10-Mob Separation, Lv.4 Promo, Boss, DisposableTracker Zero-Leak (incl. CanvasTexture tex=0)
  function runSmokeTest(totalFrames) {
    var THREE = window.THREE;
    var frames = totalFrames || 300;
    var errors = [];
    var nanSafe = true;
    var maxAngleErrDeg = 0;
    var alignmentOk = true;
    var weaponWorldAlign = {
      passed: false,
      lbMaxYaw: 999,
      lbMaxPitch: 999,
      lbHandOk: false,
      lbHandNockDist: 999,
      cbMaxYaw: 999,
      cbMaxPitch: 999,
      cbOffMaxYaw: 999,
      cbOffMaxPitch: 999,
      mbMaxYaw: 999,
      mbMaxPitch: 999,
      mbHandOk: false,
      mbHandNockDist: 999,
      meleeSanityOk: false
    };
    var noClipCheck = {
      passed: false,
      bowClearanceMinZ: 999,
      bowClipCount: 0,
      shieldMinDot: 999,
      shieldOverlapCount: 0
    };
    var shieldReworkOk = false;
    var greatswordReworkOk = false;
    var dualbladeReworkOk = false;
    var longbowReworkOk = false;
    var crossbowReworkOk = false;
    var magicBowReworkOk = false;
    var additiveAndScalingOk = false;
    var swarmSeparationOk = false;
    var lv4PromoOrderOk = false;
    var bossDefeated = false;
    var poiseBreaks = 0;
    var summaryReturned = false;
    var sceneAudit = {
      passed: false,
      scenesChecked: 0,
      maxPointLights: 0,
      minInstancedMeshes: 999,
      minTriPbrMats: 999,
      ambushCrimsonOk: false
    };
    var fpsToggleCheck = {
      passed: false,
      sim30: 0,
      rnd30: 0,
      sim60: 0,
      rnd60: 0
    };
    var obstacleCoverCheck = {
      passed: false,
      overlapCount: 0,
      slideMoved: 0,
      tallBlocksPlayer: false,
      tallBlocksEnemy: false,
      lowAllowsArrow: false,
      mobSteerMoved: 0,
      vortexSafe: false,
      spawnClearOk: true
    };
    var vfxStatusCheck = {
      passed: false,
      weaponsCovered: 0,
      vfxCounts: null,
      burnOk: false,
      poisonOk: false,
      shockOk: false,
      stunOk: false,
      frenzyVisibleOk: false,
      bastionVisibleOk: false
    };
    var vfx211Check = {
      passed: false,
      softTexCount: 0,
      additiveCount: 0,
      cbLaserCount: 999,
      starfallArrowCount: 0,
      starfallMaxDirY: 999,
      dummyHitNotWhiteOk: false,
      dummyHitHex: 0
    };
    var metaSaveCheck = {
      passed: false,
      treesUpgradeOk: false,
      refundExactOk: false,
      additiveTalentOk: false,
      antiTamperOk: false,
      achSkinNoClipOk: false,
      sha256Ok: false,
      backupRoundTripOk: false,
      corruptRecoverOk: false
    };
    var crossRoomMemDelta = { geometries: 0, textures: 0 };

    // Snapshot any real player save and use a fresh clean meta state for deterministic checks 1-15
    var savedMetaSnapshot = null;
    try { savedMetaSnapshot = JSON.parse(JSON.stringify(NS.state.meta)); } catch (_e) {}
    NS.state.meta = NS.createDefaultMetaSave();
    if (NS.engine.combat && NS.engine.combat.syncMetaToActors) NS.engine.combat.syncMetaToActors();

    var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    var renderer = NS.state.renderer.webgl;
    var scene = NS.state.renderer.scene;
    var camera = NS.state.renderer.camera;
    var fixedDt = NS.config.FIXED_DT;
    var framesSimulated = 0;

    function renderOnce() {
      if (renderer && scene && camera) renderer.render(scene, camera);
    }

    function simFrames(n) {
      for (var k = 0; k < n; k++) {
        NS.engine.combat.step(fixedDt);
        framesSimulated += 1;
        if (NS.state.player && NS.engine.camera) {
          NS.engine.camera.update(fixedDt, NS.state.player, { x: 0, z: 0 });
        }
        if (!isFiniteState()) {
          nanSafe = false;
          errors.push('Non-finite state detected at sim frame ' + framesSimulated);
          return;
        }
      }
    }

    // Pre-warm persistent hidden scene helpers & BOTH Lobby camera framings ({0,0} and player pos)
    // so Three.js uploads all immutable in-frustum geometries BEFORE memBefore -> true zero-leak delta!
    if (NS.engine.camera) {
      for (var cPre0 = 0; cPre0 < 60; cPre0++) NS.engine.camera.update(fixedDt, { x: 0, z: 0 }, { x: 0, z: 0 });
    }
    if (NS.engine.combat.setPersistentIndicatorsVisible) NS.engine.combat.setPersistentIndicatorsVisible(true);
    if (NS.state.player && NS.state.player.rig) {
      var pGen0 = (NS.state.meta && NS.state.meta.cosmetics && NS.state.meta.cosmetics.gender) || 'male';
      NS.state.player.rig.setGender(pGen0 === 'female' ? 'male' : 'female');
      renderOnce();
      NS.state.player.rig.setGender(pGen0);
      if (NS.state.player.rig.setEffects) NS.state.player.rig.setEffects({ bastion: true, frenzy: true, shieldGlow: true });
      if (NS.state.player.rig.setRescueRing) NS.state.player.rig.setRescueRing(true, 0.5);
      NS.state.player.rig.setAura(0.5, 1.0, 0xffffff);
    }
    if (NS.state.partner && NS.state.partner.rig) {
      NS.state.partner.rig.setGender('male');
      renderOnce();
      NS.state.partner.rig.setGender('female');
      if (NS.state.partner.rig.setEffects) NS.state.partner.rig.setEffects({ bastion: true, frenzy: true });
      if (NS.state.partner.rig.setRescueRing) NS.state.partner.rig.setRescueRing(true, 0.5);
      NS.state.partner.rig.setAura(0.5, 1.0, 0xffffff);
      NS.state.partner.rig.updatePose('CHARGE', 0.5, fixedDt, { chargeRatio: 0.5 });
    }
    renderOnce();
    if (NS.engine.camera) {
      var prePts = [{ x: -4, z: -4 }, { x: 4, z: -4 }, { x: 4, z: 4 }, { x: -4, z: 4 }, NS.state.player || { x: 0, z: 0 }];
      for (var pp = 0; pp < prePts.length; pp++) {
        for (var cPre1 = 0; cPre1 < 60; cPre1++) NS.engine.camera.update(fixedDt, prePts[pp], { x: 0, z: 0 });
        renderOnce();
      }
    }
    if (NS.engine.combat.setPersistentIndicatorsVisible) NS.engine.combat.setPersistentIndicatorsVisible(false);
    if (NS.state.player && NS.state.player.rig) {
      if (NS.state.player.rig.setEffects) NS.state.player.rig.setEffects({ bastion: false, frenzy: false, shieldGlow: false });
      if (NS.state.player.rig.setRescueRing) NS.state.player.rig.setRescueRing(false, 0);
      NS.state.player.rig.setAura(0, 1.0, null);
    }
    if (NS.state.partner && NS.state.partner.rig) {
      if (NS.state.partner.rig.setEffects) NS.state.partner.rig.setEffects({ bastion: false, frenzy: false });
      if (NS.state.partner.rig.setRescueRing) NS.state.partner.rig.setRescueRing(false, 0);
      NS.state.partner.rig.setAura(0, 1.0, null);
      NS.state.partner.rig.updatePose('IDLE', 0, fixedDt);
    }
    renderOnce();

    var memBefore = renderer ? {
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures
    } : { geometries: 0, textures: 0 };

    try {
      NS.utils.initPrng(20261201, 0);
      var combat = NS.engine.combat;
      var p = NS.state.player;
      var partner = NS.state.partner;
      var dummy = NS.state.enemies[0];

      // === CHECK 1: 6-Angle Alignment (< 1 deg) & Greatsword 145° Single Cone ===
      var testAnglesDeg = [0, 45, 90, 135, 180, 270];
      var gsSingleConeOk = true;
      combat.switchWeapon('melee_greatsword');
      var tempTracker = NS.engine.rig.createDisposableTracker(scene);
      var testCone = NS.engine.rig.createTelegraphMesh('cone', { range: 4.5, arc: 145 * Math.PI / 180 }, tempTracker);
      scene.add(testCone);

      for (var ai = 0; ai < testAnglesDeg.length; ai++) {
        var deg = testAnglesDeg[ai];
        var rad = deg * (Math.PI / 180);
        var dir = NS.utils.yawToDir(rad);

        p.x = 0; p.z = 0; p.actionState = 'IDLE';
        NS.state.input.activeDevice = 'touch';
        NS.state.input.aimDragged = true;
        NS.state.input.aimX = dir.x; NS.state.input.aimZ = dir.z;

        combat.actorStartCharge(p, dir);
        simFrames(2);
        var snapCharge = combat.getAlignmentSnapshot();
        var eModel = NS.utils.angleDiffDeg(snapCharge.modelYaw, rad);
        var eConePreview = NS.utils.angleDiffDeg(snapCharge.aimConeYaw, rad);
        if (!snapCharge.aimConeVisible || snapCharge.aimArrowVisible || snapCharge.aimLineVisible || snapCharge.aimRingVisible) {
          gsSingleConeOk = false;
        }

        combat.actorReleaseCharge(p, dir);
        simFrames(14);
        var snapAtk = combat.getAlignmentSnapshot();
        var eVfx = NS.utils.angleDiffDeg(snapAtk.lastAttack.vfxYaw, rad);
        var eHit = NS.utils.angleDiffDeg(NS.utils.dirToYaw(snapAtk.lastAttack.hitDirX, snapAtk.lastAttack.hitDirZ), rad);
        if (Math.abs(snapAtk.lastAttack.vfxArcDeg - 145) > 0.5 || snapAtk.lastAttack.gsChargeRingCount !== 0) {
          gsSingleConeOk = false;
        }

        testCone.rotation.y = rad;
        testCone.updateMatrixWorld(true);
        var wedge = testCone.children[0];
        var localCenter = new THREE.Vector3(0, -1, 0);
        localCenter.applyMatrix4(wedge.matrixWorld);
        var eCone = NS.utils.angleDiffDeg(NS.utils.dirToYaw(localCenter.x, localCenter.z), rad);

        maxAngleErrDeg = Math.max(maxAngleErrDeg, eModel, eConePreview, eVfx, eHit, eCone);
      }
      tempTracker.disposeAll();
      alignmentOk = maxAngleErrDeg < 1.0;
      NS.state.input.aimDragged = false;

      // === CHECK 1B: Weapon World-Axis Alignment (< 5 deg yaw, < 10 deg pitch) & Bow Draw Hand World Check ===
      function measureDirErr(dirVec, expectedRad) {
        if (!dirVec) return { yaw: 999, pitch: 999 };
        var yaw = NS.utils.angleDiffDeg(NS.utils.dirToYaw(dirVec.x, dirVec.z), expectedRad);
        var pitch = Math.abs(Math.asin(NS.utils.clamp(dirVec.y, -1, 1)) * (180 / Math.PI));
        return { yaw: yaw, pitch: pitch };
      }
      function checkBowDrawHand(waData, expectedRad) {
        if (!waData || !waData.handRWorld || !waData.bowGripWorld || !waData.nockWorld || !waData.pelvisWorld) {
          return { ok: false, dist: 999 };
        }
        var fwd = NS.utils.yawToDir(expectedRad);
        var relX = waData.handRWorld.x - waData.bowGripWorld.x;
        var relZ = waData.handRWorld.z - waData.bowGripWorld.z;
        var alongFwd = relX * fwd.x + relZ * fwd.z;
        var raisedAboveWaist = waData.handRWorld.y > (waData.pelvisWorld.y + 0.35);
        var behindBow = alongFwd < -0.25;
        var nockDist = waData.handRWorld.distanceTo(waData.nockWorld);
        return { ok: raisedAboveWaist && behindBow && (nockDist < 0.22), dist: nockDist };
      }

      var wTestAngles = [0, 90, 210];
      var lbMaxYaw = 0, lbMaxPitch = 0, lbHandOk = true, lbHandDist = 0;
      var cbMaxYaw = 0, cbMaxPitch = 0, cbOffMaxYaw = 0, cbOffMaxPitch = 0;
      var mbMaxYaw = 0, mbMaxPitch = 0, mbHandOk = true, mbHandDist = 0;

      // 1B-a. Longbow World-Axis in CHARGE & ATK across 3 angles
      combat.switchWeapon('ranged_longbow');
      for (var li = 0; li < wTestAngles.length; li++) {
        var lRad = wTestAngles[li] * (Math.PI / 180);
        var lDir = NS.utils.yawToDir(lRad);
        p.x = 0; p.z = 0; p.actionState = 'IDLE'; p.ammo = 6; p.reloading = false;
        NS.state.input.activeDevice = 'touch'; NS.state.input.aimDragged = true; NS.state.input.aimX = lDir.x; NS.state.input.aimZ = lDir.z;
        combat.actorStartCharge(p, lDir);
        simFrames(24);
        var waLBCh = combat.getAlignmentSnapshot().weaponAlign;
        var eLBCh = measureDirErr(waLBCh.weaponDir, lRad);
        var hLB = checkBowDrawHand(waLBCh, lRad);
        lbMaxYaw = Math.max(lbMaxYaw, eLBCh.yaw);
        lbMaxPitch = Math.max(lbMaxPitch, eLBCh.pitch);
        lbHandOk = lbHandOk && hLB.ok;
        lbHandDist = Math.max(lbHandDist, hLB.dist);

        p.actionState = 'IDLE';
        combat.actorComboAttack(p, lDir);
        simFrames(8);
        var waLBAtk = combat.getAlignmentSnapshot().weaponAlign;
        var eLBAtk = measureDirErr(waLBAtk.weaponDir, lRad);
        lbMaxYaw = Math.max(lbMaxYaw, eLBAtk.yaw);
        lbMaxPitch = Math.max(lbMaxPitch, eLBAtk.pitch);
      }

      // 1B-b. Crossbow World-Axis (Single CHARGE & ATK + E Dual-Wield Left & Right Crossbows!)
      combat.switchWeapon('ranged_crossbow');
      for (var ci = 0; ci < wTestAngles.length; ci++) {
        var cRad = wTestAngles[ci] * (Math.PI / 180);
        var cDir = NS.utils.yawToDir(cRad);
        p.x = 0; p.z = 0; p.actionState = 'IDLE'; p.ammo = 18; p.reloading = false; p.overdriveTimer = 0; p.overdriveWasActive = false;
        NS.state.input.aimX = cDir.x; NS.state.input.aimZ = cDir.z;
        combat.actorStartCharge(p, cDir);
        simFrames(12);
        var waCBCh = combat.getAlignmentSnapshot().weaponAlign;
        var eCBCh = measureDirErr(waCBCh.weaponDir, cRad);
        cbMaxYaw = Math.max(cbMaxYaw, eCBCh.yaw);
        cbMaxPitch = Math.max(cbMaxPitch, eCBCh.pitch);

        p.actionState = 'IDLE';
        combat.actorComboAttack(p, cDir);
        simFrames(6);
        var waCBAtk = combat.getAlignmentSnapshot().weaponAlign;
        var eCBAtk = measureDirErr(waCBAtk.weaponDir, cRad);
        cbMaxYaw = Math.max(cbMaxYaw, eCBAtk.yaw);
        cbMaxPitch = Math.max(cbMaxPitch, eCBAtk.pitch);
      }
      // Dual-wield Overdrive left & right crossbow alignment check
      p.actionState = 'IDLE'; p.cdSkill2 = 0;
      var dwRad = 135 * (Math.PI / 180);
      var dwDir = NS.utils.yawToDir(dwRad);
      NS.state.input.aimX = dwDir.x; NS.state.input.aimZ = dwDir.z;
      combat.actorCastSkill(p, 2, dwDir);
      simFrames(10);
      p.actionState = 'IDLE';
      combat.actorComboAttack(p, dwDir);
      simFrames(6);
      var waCBDual = combat.getAlignmentSnapshot().weaponAlign;
      var eCBMainD = measureDirErr(waCBDual.weaponDir, dwRad);
      var eCBOffD = measureDirErr(waCBDual.offhandDir, dwRad);
      cbMaxYaw = Math.max(cbMaxYaw, eCBMainD.yaw);
      cbMaxPitch = Math.max(cbMaxPitch, eCBMainD.pitch);
      cbOffMaxYaw = eCBOffD.yaw;
      cbOffMaxPitch = eCBOffD.pitch;
      p.overdriveTimer = 0; p.overdriveWasActive = false; p.reloading = false;

      // 1B-c. Elemental Magic Bow World-Axis in CHARGE & ATK across 3 angles + Draw Hand Check
      combat.switchWeapon('ranged_magicbow');
      for (var mi = 0; mi < wTestAngles.length; mi++) {
        var mRad = wTestAngles[mi] * (Math.PI / 180);
        var mDir = NS.utils.yawToDir(mRad);
        p.x = 0; p.z = 0; p.actionState = 'IDLE'; p.ammo = 9; p.reloading = false;
        NS.state.input.aimX = mDir.x; NS.state.input.aimZ = mDir.z;
        combat.actorStartCharge(p, mDir);
        simFrames(24);
        var waMBCh = combat.getAlignmentSnapshot().weaponAlign;
        var eMBCh = measureDirErr(waMBCh.weaponDir, mRad);
        var hMB = checkBowDrawHand(waMBCh, mRad);
        mbMaxYaw = Math.max(mbMaxYaw, eMBCh.yaw);
        mbMaxPitch = Math.max(mbMaxPitch, eMBCh.pitch);
        mbHandOk = mbHandOk && hMB.ok;
        mbHandDist = Math.max(mbHandDist, hMB.dist);

        p.actionState = 'IDLE';
        combat.actorComboAttack(p, mDir);
        simFrames(8);
        var waMBAtk = combat.getAlignmentSnapshot().weaponAlign;
        var eMBAtk = measureDirErr(waMBAtk.weaponDir, mRad);
        mbMaxYaw = Math.max(mbMaxYaw, eMBAtk.yaw);
        mbMaxPitch = Math.max(mbMaxPitch, eMBAtk.pitch);
      }

      // 1B-d. Melee 3 Weapons World-Axis Sanity Check (IDLE & CHARGE finite, non-inverted!)
      var meleeSanityOk = true;
      var meleeIds = ['melee_shield', 'melee_greatsword', 'melee_dualblade'];
      for (var mei = 0; mei < meleeIds.length; mei++) {
        combat.switchWeapon(meleeIds[mei]);
        p.x = 0; p.z = 0; p.facing = 0; p.actionState = 'IDLE';
        simFrames(2);
        var mIdle = combat.getAlignmentSnapshot().weaponAlign;
        if (!mIdle || !mIdle.weaponDir || !isFinite(mIdle.weaponDir.x) || !isFinite(mIdle.weaponDir.y) || !isFinite(mIdle.weaponDir.z)) {
          meleeSanityOk = false;
        }
        if (meleeIds[mei] === 'melee_greatsword' && mIdle.weaponDir.y < 0.2) meleeSanityOk = false; // blade held diagonally UP in IDLE, never inverted downward!
        if (meleeIds[mei] === 'melee_dualblade' && mIdle.weaponDir.z < 0.3) meleeSanityOk = false;  // blades point forward along +Z, never backward!
        if (meleeIds[mei] === 'melee_shield' && mIdle.weaponDir.z < 0.3) meleeSanityOk = false;     // sword points forward along +Z!
      }
      NS.state.input.aimDragged = false;

      weaponWorldAlign = {
        passed: (lbMaxYaw < 5.0 && lbMaxPitch < 10.0 && lbHandOk) &&
          (cbMaxYaw < 5.0 && cbMaxPitch < 10.0 && cbOffMaxYaw < 5.0 && cbOffMaxPitch < 10.0) &&
          (mbMaxYaw < 5.0 && mbMaxPitch < 10.0 && mbHandOk) &&
          meleeSanityOk,
        lbMaxYaw: lbMaxYaw,
        lbMaxPitch: lbMaxPitch,
        lbHandOk: lbHandOk,
        lbHandNockDist: lbHandDist,
        cbMaxYaw: cbMaxYaw,
        cbMaxPitch: cbMaxPitch,
        cbOffMaxYaw: cbOffMaxYaw,
        cbOffMaxPitch: cbOffMaxPitch,
        mbMaxYaw: mbMaxYaw,
        mbMaxPitch: mbMaxPitch,
        mbHandOk: mbHandOk,
        mbHandNockDist: mbHandDist,
        meleeSanityOk: meleeSanityOk
      };
      if (!weaponWorldAlign.passed) {
        errors.push('Weapon World-Axis Align failed: ' + JSON.stringify(weaponWorldAlign));
      }

      // === CHECK 1C: Phase 2.8 No-Clip Clearance (Bow OBB Chest Clearance & Shield Zero Shoulder/Torso Overlap) ===
      function isOutsideTorsoOBB(pt, half) {
        if (!pt || !half) return false;
        return (Math.abs(pt.x) > half.x) || (Math.abs(pt.y) > half.y) || (Math.abs(pt.z) > half.z);
      }
      var bowClipCount = 0;
      var bowMinZGap = 999;
      var bowIds = ['ranged_longbow', 'ranged_magicbow'];
      var ncAngles = [0, 90, 210];
      for (var bi = 0; bi < bowIds.length; bi++) {
        combat.switchWeapon(bowIds[bi]);
        for (var ai2 = 0; ai2 < ncAngles.length; ai2++) {
          var bRad = ncAngles[ai2] * (Math.PI / 180);
          var bDir = NS.utils.yawToDir(bRad);
          p.x = 0; p.z = 0; p.facing = bRad; p.actionState = 'IDLE'; p.ammo = 6; p.reloading = false;
          NS.state.input.activeDevice = 'touch'; NS.state.input.aimDragged = true; NS.state.input.aimX = bDir.x; NS.state.input.aimZ = bDir.z;

          // State 1: IDLE
          simFrames(2);
          var waBIdle = combat.getAlignmentSnapshot().weaponAlign;
          var ptsIdle = [waBIdle.torsoLocalBowGrip, waBIdle.torsoLocalNock, waBIdle.torsoLocalHandR];
          for (var pi0 = 0; pi0 < ptsIdle.length; pi0++) {
            if (!isOutsideTorsoOBB(ptsIdle[pi0], waBIdle.torsoHalfExtents)) bowClipCount += 1;
            if (ptsIdle[pi0] && waBIdle.torsoHalfExtents) {
              bowMinZGap = Math.min(bowMinZGap, ptsIdle[pi0].z - waBIdle.torsoHalfExtents.z);
            }
          }

          // State 2: Full CHARGE draw
          combat.actorStartCharge(p, bDir);
          simFrames(30);
          var waBCh = combat.getAlignmentSnapshot().weaponAlign;
          var ptsCh = [waBCh.torsoLocalBowGrip, waBCh.torsoLocalNock, waBCh.torsoLocalHandR];
          for (var pi1 = 0; pi1 < ptsCh.length; pi1++) {
            if (!isOutsideTorsoOBB(ptsCh[pi1], waBCh.torsoHalfExtents)) bowClipCount += 1;
            if (ptsCh[pi1] && waBCh.torsoHalfExtents) {
              bowMinZGap = Math.min(bowMinZGap, ptsCh[pi1].z - waBCh.torsoHalfExtents.z);
            }
          }

          // State 3: ATK_1 release/draw
          p.actionState = 'IDLE';
          combat.actorComboAttack(p, bDir);
          simFrames(8);
          var waBAtk = combat.getAlignmentSnapshot().weaponAlign;
          var ptsAtk = [waBAtk.torsoLocalBowGrip, waBAtk.torsoLocalNock, waBAtk.torsoLocalHandR];
          for (var pi2 = 0; pi2 < ptsAtk.length; pi2++) {
            if (!isOutsideTorsoOBB(ptsAtk[pi2], waBAtk.torsoHalfExtents)) bowClipCount += 1;
            if (ptsAtk[pi2] && waBAtk.torsoHalfExtents) {
              bowMinZGap = Math.min(bowMinZGap, ptsAtk[pi2].z - waBAtk.torsoHalfExtents.z);
            }
          }
        }
      }

      // Shield anti-clip check in IDLE, MOVE, CHARGE across 0° and 90°
      var shieldOverlapCount = 0;
      var shieldMinDot = 999;
      combat.switchWeapon('melee_shield');
      var shAngles = [0, 90];
      for (var si = 0; si < shAngles.length; si++) {
        var sRad = shAngles[si] * (Math.PI / 180);
        var sDir = NS.utils.yawToDir(sRad);

        // IDLE
        p.x = 0; p.z = 0; p.facing = sRad; p.actionState = 'IDLE';
        NS.state.input.moveX = 0; NS.state.input.moveZ = 0; NS.state.input.aimDragged = false;
        simFrames(3);
        var waShIdle = combat.getAlignmentSnapshot().weaponAlign;
        if (!waShIdle.shieldBoxWorld || !waShIdle.pauldronLBoxWorld || !waShIdle.torsoBoxWorld || !waShIdle.shieldNormalWorld) {
          shieldOverlapCount += 1;
        } else {
          if (waShIdle.shieldBoxWorld.intersectsBox(waShIdle.pauldronLBoxWorld)) shieldOverlapCount += 1;
          if (waShIdle.shieldBoxWorld.intersectsBox(waShIdle.torsoBoxWorld)) shieldOverlapCount += 1;
          var dotIdle = waShIdle.shieldNormalWorld.x * sDir.x + waShIdle.shieldNormalWorld.z * sDir.z;
          shieldMinDot = Math.min(shieldMinDot, dotIdle);
        }

        // MOVE
        p.x = 0; p.z = 0; p.facing = sRad; p.actionState = 'IDLE';
        NS.state.input.moveX = sDir.x; NS.state.input.moveZ = sDir.z;
        simFrames(14);
        var waShMove = combat.getAlignmentSnapshot().weaponAlign;
        var mvFwd = NS.utils.yawToDir(p.facing);
        if (!waShMove.shieldBoxWorld || !waShMove.pauldronLBoxWorld || !waShMove.torsoBoxWorld || !waShMove.shieldNormalWorld) {
          shieldOverlapCount += 1;
        } else {
          if (waShMove.shieldBoxWorld.intersectsBox(waShMove.pauldronLBoxWorld)) shieldOverlapCount += 1;
          if (waShMove.shieldBoxWorld.intersectsBox(waShMove.torsoBoxWorld)) shieldOverlapCount += 1;
          var dotMove = waShMove.shieldNormalWorld.x * mvFwd.x + waShMove.shieldNormalWorld.z * mvFwd.z;
          shieldMinDot = Math.min(shieldMinDot, dotMove);
        }
        NS.state.input.moveX = 0; NS.state.input.moveZ = 0;

        // CHARGE
        p.x = 0; p.z = 0; p.facing = sRad; p.actionState = 'IDLE';
        NS.state.input.aimDragged = true; NS.state.input.aimX = sDir.x; NS.state.input.aimZ = sDir.z;
        combat.actorStartCharge(p, sDir);
        simFrames(14);
        var waShCh = combat.getAlignmentSnapshot().weaponAlign;
        if (!waShCh.shieldBoxWorld || !waShCh.pauldronLBoxWorld || !waShCh.torsoBoxWorld || !waShCh.shieldNormalWorld) {
          shieldOverlapCount += 1;
        } else {
          if (waShCh.shieldBoxWorld.intersectsBox(waShCh.pauldronLBoxWorld)) shieldOverlapCount += 1;
          if (waShCh.shieldBoxWorld.intersectsBox(waShCh.torsoBoxWorld)) shieldOverlapCount += 1;
          var dotCh = waShCh.shieldNormalWorld.x * sDir.x + waShCh.shieldNormalWorld.z * sDir.z;
          shieldMinDot = Math.min(shieldMinDot, dotCh);
        }
        p.actionState = 'IDLE';
        NS.state.input.aimDragged = false;
      }

      noClipCheck = {
        passed: (bowClipCount === 0) && (shieldOverlapCount === 0) && (shieldMinDot > 0.35),
        bowClearanceMinZ: bowMinZGap,
        bowClipCount: bowClipCount,
        shieldMinDot: shieldMinDot,
        shieldOverlapCount: shieldOverlapCount
      };
      if (!noClipCheck.passed) {
        errors.push('No-Clip Clearance failed: ' + JSON.stringify(noClipCheck));
      }

      // === CHECK 2: Greatsword 3-Hit Combo (R/L Sweep + 5.2x1.6m Line) + Q Leap + E 0.5s Cast & Dodge-Cancel ===
      combat.switchWeapon('melee_greatsword');
      dummy.hp = dummy.maxHp; dummy.poise = dummy.maxPoise; dummy.stunTimer = 0;
      p.x = dummy.x - 2.6; p.z = dummy.z; p.actionState = 'IDLE'; p.hitstopTimer = 0; p.comboStep = 0; p.comboWindowTimer = 0; p.cdSkill1 = 0; p.cdSkill2 = 0;
      combat.actorComboAttack(p, { x: 1, z: 0 });
      simFrames(3); var gs1Early = combat.getAlignmentSnapshot().pose.twoHandRotY;
      simFrames(19); var gs1Late = combat.getAlignmentSnapshot().pose.twoHandRotY;
      simFrames(10);
      combat.actorComboAttack(p, { x: 1, z: 0 });
      simFrames(3); var gs2Early = combat.getAlignmentSnapshot().pose.twoHandRotY;
      simFrames(20); var gs2Late = combat.getAlignmentSnapshot().pose.twoHandRotY;
      simFrames(10);
      combat.actorComboAttack(p, { x: 1, z: 0 });
      simFrames(6); var gs3Up = combat.getAlignmentSnapshot().pose.twoHandRotX;
      simFrames(22); var gs3Snap = combat.getAlignmentSnapshot();
      var gs3Down = gs3Snap.pose.twoHandRotX;
      var gs3LineOk = (Math.abs(gs3Snap.lastAttack.gsLineLength - 5.2) < 0.01 && Math.abs(gs3Snap.lastAttack.gsLineWidth - 1.6) < 0.01);
      simFrames(14);

      // E 0.5s cast + dodge cancel test
      p.actionState = 'IDLE'; p.cdSkill2 = 0; p.cdDodge = 0;
      combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(6);
      var gsECastEntered = (p.actionState === 'SKILL2_CAST');
      combat.actorDodge(p, 1, 0);
      var gsEDodgeCancelled = (p.actionState === 'DODGE');
      simFrames(20);
      // Full E cast -> vertical sky jump + slam
      p.actionState = 'IDLE'; p.cdSkill2 = 0;
      combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(32); // past 0.5s castSec into SKILL2
      var gsESuperArmor = (p.actionState === 'SKILL2' && p.superArmor === true);
      simFrames(10);
      var gsELeapY = combat.getAlignmentSnapshot().pose.pelvisY;
      simFrames(28);
      greatswordReworkOk = gsSingleConeOk &&
        (gs1Late - gs1Early > 1.2) &&
        (gs2Early - gs2Late > 1.2) &&
        (gs3Down - gs3Up > 1.8) &&
        gs3LineOk && gsECastEntered && gsEDodgeCancelled && gsESuperArmor && (gsELeapY > 1.5);
      if (!greatswordReworkOk) errors.push('Greatsword check failed: sw1=' + (gs1Late - gs1Early).toFixed(2) + ' sw2=' + (gs2Early - gs2Late).toFixed(2) + ' slam=' + (gs3Down - gs3Up).toFixed(2) + ' line=' + gs3LineOk + ' cast=' + gsECastEntered + ' cancel=' + gsEDodgeCancelled + ' sa=' + gsESuperArmor + ' leapY=' + gsELeapY.toFixed(2));

      // === CHECK 3: Sword & Shield Straight Line Charge (0-Cone) + Front Shockwave + Q Slam + E Bastion Dome ===
      combat.switchWeapon('melee_shield');
      p.x = dummy.x - 2.2; p.z = dummy.z; p.actionState = 'IDLE'; p.cdSkill1 = 0; p.cdSkill2 = 0;
      NS.state.input.activeDevice = 'touch'; NS.state.input.aimDragged = true; NS.state.input.aimX = 1; NS.state.input.aimZ = 0;
      combat.actorStartCharge(p, { x: 1, z: 0 });
      simFrames(3);
      var shChSnap = combat.getAlignmentSnapshot();
      var shLineRectOk = shChSnap.aimLineVisible && !shChSnap.aimConeVisible && !shChSnap.aimArrowVisible;
      var shShockBefore = shChSnap.lastAttack.shieldShockFired;
      combat.actorReleaseCharge(p, { x: 1, z: 0 });
      simFrames(22);
      var shShockAfter = combat.getAlignmentSnapshot().lastAttack.shieldShockFired;
      var shStoppedOk = (p.x < dummy.x) && (shShockAfter > shShockBefore);
      NS.state.input.aimDragged = false;

      p.actionState = 'IDLE'; p.cdSkill1 = 0;
      combat.actorCastSkill(p, 1, { x: 1, z: 0 });
      simFrames(5); var shQUp = combat.getAlignmentSnapshot().pose.armLRotX;
      simFrames(14); var shQDown = combat.getAlignmentSnapshot().pose.armLRotX;
      simFrames(14);

      p.actionState = 'IDLE'; p.cdSkill2 = 0;
      combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(14);
      var shESnap = combat.getAlignmentSnapshot();
      var shEBastionOk = shESnap.pose.bastionVisible && Math.abs(shESnap.pose.torsoRotY) < 0.05 && p.shieldHp > 0;
      simFrames(18);
      shieldReworkOk = shLineRectOk && shStoppedOk && (shQUp < -2.0 && shQDown > -1.0) && shEBastionOk;
      if (!shieldReworkOk) errors.push('Shield check failed: line=' + shLineRectOk + ' stop=' + shStoppedOk + ' q=' + shQUp.toFixed(2) + '/' + shQDown.toFixed(2) + ' e=' + shEBastionOk);

      // === CHECK 4: Dual Blade 5-Hit Alternating Arms + Q Ghosts/X-Slash + E 0-Dmg Instant Red Eyes ===
      combat.switchWeapon('melee_dualblade');
      p.x = dummy.x - 1.8; p.z = dummy.z; p.actionState = 'IDLE'; p.comboStep = 0; p.comboWindowTimer = 0; p.cdSkill1 = 0; p.cdSkill2 = 0;
      combat.actorComboAttack(p, { x: 1, z: 0 }); // Hit 1: right hand slash, left hand tucked behind waist
      simFrames(4);
      var dbH1 = combat.getAlignmentSnapshot().pose;
      var dbH1Ok = (dbH1.armLRotX > 0.7 && dbH1.armRRotX < 0);
      simFrames(10);
      combat.actorComboAttack(p, { x: 1, z: 0 }); // Hit 2: left hand slash, right hand tucked behind waist
      simFrames(5); // past Hit 2 hitAt (0.07s), still in ATK_2 recovery!
      var dbH2 = combat.getAlignmentSnapshot().pose;
      var dbH2Ok = (dbH2.armRRotX > 0.7 && dbH2.armLRotX < 0);

      // Trigger E mid-combo recovery: MUST be instant zero-windup, zero initial damage, zero combo interruption, red eyes!
      var dmgBeforeDbE = p.stats.dmgDealt;
      var stateBeforeDbE = p.actionState;
      combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(1);
      var dbEOk = (p.stats.dmgDealt === dmgBeforeDbE) && (p.actionState === stateBeforeDbE) && (p.frenzyTimer > 4.5) && combat.getAlignmentSnapshot().pose.redEyes;
      simFrames(14);

      // Q Shadow Cross Strike: 3 shadow ghosts + bright X-slash
      p.x = dummy.x - 3.6; p.z = dummy.z; p.actionState = 'IDLE'; p.cdSkill1 = 0;
      var xsBefore = combat.getAlignmentSnapshot().lastAttack.dbCrossSlashCount;
      combat.actorCastSkill(p, 1, { x: 1, z: 0 });
      simFrames(14);
      var dbQSnap = combat.getAlignmentSnapshot();
      var dbQOk = (dbQSnap.lastAttack.dbBlinkGhosts >= 3) && (dbQSnap.lastAttack.dbCrossSlashCount > xsBefore);
      simFrames(14);
      dualbladeReworkOk = dbH1Ok && dbH2Ok && dbEOk && dbQOk;
      if (!dualbladeReworkOk) errors.push('Dualblade check failed: h1=' + dbH1Ok + ' h2=' + dbH2Ok + ' e=' + dbEOk + ' q=' + dbQOk);

      // === CHECK 5: Longbow Bowstring Pull + Q 360° Backflip + E Sky Arrow + Reload Q/E Allowed ===
      combat.switchWeapon('ranged_longbow');
      p.x = 0; p.z = 0; p.actionState = 'IDLE'; p.cdSkill1 = 0; p.cdSkill2 = 0;
      combat.actorStartCharge(p, { x: 1, z: 0 });
      simFrames(28);
      var lbPullOk = combat.getAlignmentSnapshot().pose.bowPull > 0.15;
      combat.actorReleaseCharge(p, { x: 1, z: 0 }); // 6 -> 3 ammo
      simFrames(24);
      combat.actorStartCharge(p, { x: 1, z: 0 });
      simFrames(3);
      combat.actorReleaseCharge(p, { x: 1, z: 0 }); // 3 -> 0 ammo => reloading = true!
      var lbReloading = (p.ammo === 0 && p.reloading === true);

      // Cast Q (360° backflip) DURING reload!
      p.actionState = 'IDLE'; p.cdSkill1 = 0;
      var lbQCastOk = combat.actorCastSkill(p, 1, { x: 1, z: 0 });
      simFrames(12);
      var lbQPose = combat.getAlignmentSnapshot().pose;
      var lbFlipOk = lbQCastOk && (Math.abs(lbQPose.pelvisRotX) > 1.5) && (lbQPose.pelvisY > 1.3);
      simFrames(18);

      // Cast E (Skyward shot -> Starfall) DURING reload!
      p.actionState = 'IDLE'; p.cdSkill2 = 0;
      var skyBefore = combat.getAlignmentSnapshot().lastAttack.lbSkyArrowCount;
      var lbECastOk = combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(10);
      var lbEPose = combat.getAlignmentSnapshot().pose;
      simFrames(8);
      var lbSkyOk = lbECastOk && (lbEPose.headRotX < -0.3) && (lbEPose.armLRotX < -2.3) && (combat.getAlignmentSnapshot().lastAttack.lbSkyArrowCount > skyBefore);
      simFrames(28);
      longbowReworkOk = lbPullOk && lbReloading && lbFlipOk && lbSkyOk;
      if (!longbowReworkOk) errors.push('Longbow check failed: pull=' + lbPullOk + ' rel=' + lbReloading + ' flip=' + lbFlipOk + ' sky=' + lbSkyOk);

      // === CHECK 6: Crossbow 5m/1.2m Parabolic Turret Toss + E Dual-Wield Inf/+5% + 1.4s Forced Reload ===
      combat.switchWeapon('ranged_crossbow');
      p.x = 0; p.z = 0; p.actionState = 'IDLE'; p.cdSkill1 = 0; p.cdSkill2 = 0;
      // 6a. Partial 2-bolt burst auto-reload check
      p.ammo = 2;
      combat.actorComboAttack(p, { x: 1, z: 0 });
      simFrames(20);
      var cbPartialOk = (p.ammo === 0 && p.reloading === true);
      simFrames(90); // finish reload

      // 6b. Tap Q (1.2m) and Drag Q (5.0m) parabolic turret toss
      p.actionState = 'IDLE'; p.cdSkill1 = 0;
      combat.actorCastSkill(p, 1, null);
      var cbTapDist = combat.getAlignmentSnapshot().lastAttack.cbTurretThrowDist;
      simFrames(28);
      p.actionState = 'IDLE'; p.cdSkill1 = 0;
      combat.actorCastSkill(p, 1, { x: 1, z: 0, dragged: true, dist: 5.0 });
      var cbDragDist = combat.getAlignmentSnapshot().lastAttack.cbTurretThrowDist;
      simFrames(35);
      var cbTurretLanded = NS.state.summons.some(function (s) { return s.kind === 'turret'; });

      // 6c. E Dual-Wield Overdrive: offhand crossbow visible, infinite ammo, +5% dmgMult, mandatory 1.4s forced reload on end!
      p.actionState = 'IDLE'; p.cdSkill2 = 0; p.ammo = 10;
      combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(12);
      var cbDualVis = combat.getAlignmentSnapshot().pose.dualCrossbowVisible;
      p.actionState = 'IDLE';
      combat.actorComboAttack(p, { x: 1, z: 0 });
      simFrames(12);
      var cbInfAmmoOk = (p.ammo === 10 && p.overdriveTimer > 0);
      // Fast-forward overdrive end -> mandatory 1.4s forced reload & stow offhand crossbow!
      p.overdriveTimer = 0.02;
      simFrames(4);
      var cbForcedRelOk = (!combat.getAlignmentSnapshot().pose.dualCrossbowVisible) && (p.ammo === 0) && p.reloading && (Math.abs(p.reloadDuration - 1.4) < 0.05);
      crossbowReworkOk = cbPartialOk && (Math.abs(cbTapDist - 1.2) < 0.05) && (Math.abs(cbDragDist - 5.0) < 0.05) && cbTurretLanded && cbDualVis && cbInfAmmoOk && cbForcedRelOk;
      if (!crossbowReworkOk) errors.push('Crossbow check failed: part=' + cbPartialOk + ' tap=' + cbTapDist + ' drag=' + cbDragDist + ' tur=' + cbTurretLanded + ' dual=' + cbDualVis + ' inf=' + cbInfAmmoOk + ' fRel=' + cbForcedRelOk);

      // === CHECK 7: Magic Bow Phase 2.7 Rework (Part A: Light String, Standard Speed, Solo Nova, Reload Q/E) ===
      combat.switchWeapon('ranged_magicbow');
      p.x = dummy.x - 4.0; p.z = dummy.z; p.actionState = 'IDLE'; p.cdSkill1 = 0; p.cdSkill2 = 0;
      // 7a. Standard charge speed (still == moving!) + light string / palm orb visible
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      combat.actorStartCharge(p, { x: 1, z: 0 });
      simFrames(20);
      var mbStillRatio = p.chargeRatio;
      var mbDrawPose = combat.getAlignmentSnapshot().pose;
      var mbEmptyDrawOk = mbDrawPose.magicStringVisible && mbDrawPose.magicArrowVisible && mbDrawPose.drawSparkVisible && mbDrawPose.bowPull > 0.15;
      p.actionState = 'IDLE'; p.chargeSec = 0; p.chargeRatio = 0;
      NS.state.input.moveX = 1; NS.state.input.moveZ = 0;
      combat.actorStartCharge(p, { x: 1, z: 0 });
      simFrames(20);
      var mbMoveRatio = p.chargeRatio;
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      var mbStdSpeedOk = Math.abs(mbStillRatio - mbMoveRatio) < 0.02;

      // 7b. Single-Target Solo Nova fallback when firing charged bouncing orb at solo lobby dummy!
      var soloBefore = combat.getAlignmentSnapshot().lastAttack.mbSoloNovaCount;
      combat.actorReleaseCharge(p, { x: 1, z: 0 });
      simFrames(18);
      var mbSoloNovaOk = combat.getAlignmentSnapshot().lastAttack.mbSoloNovaCount > soloBefore;

      // 7c. Reload Q/E allowed for Magic Bow
      p.ammo = 0; p.reloading = true; p.reloadTimer = 1.0; p.reloadDuration = 1.1;
      p.actionState = 'IDLE'; p.cdSkill1 = 0; p.cdSkill2 = 0;
      var mbQRelOk = combat.actorCastSkill(p, 1, { x: 1, z: 0 });
      simFrames(24);
      p.actionState = 'IDLE';
      var mbERelOk = combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(16);

      // === CHECK 8: Strictly Additive Damage Pool + Ch1-Ch3 Continuous Scaling + Lv.5-6 XP Curve ===
      combat.resetLobbyArena();
      dummy = NS.state.enemies[0];
      p.upgradeCards = { atk_up: 5 };
      p.stageCards = ['gs_lava_crack'];
      combat.switchWeapon('melee_greatsword');
      var modsAdditiveCheck = Math.abs(p.computedMods.dmgPct - 0.35) < 0.001 && Math.abs(p.computedMods.chargeDmgPct - 0.12) < 0.001;
      dummy.hp = dummy.maxHp; dummy.poise = dummy.maxPoise; dummy.stunTimer = 0; dummy.frozenTimer = 0; dummy.shockVulnTimer = 0; dummy.armorShredTimer = 0; dummy.burnTimer = 0;
      p.x = dummy.x - 2.2; p.z = dummy.z; p.actionState = 'IDLE'; p.stats.dmgDealt = 0;
      combat.actorStartCharge(p, { x: 1, z: 0 });
      combat.actorReleaseCharge(p, { x: 1, z: 0 });
      simFrames(14);
      var additiveHitOk = (p.stats.dmgDealt === 140 || p.stats.dmgDealt === 258);
      p.upgradeCards = {}; p.stageCards = []; dummy.burnTimer = 0;
      combat.switchWeapon('melee_greatsword');

      var sCh1R1 = NS.data.chapters.getRoomScaling(0, 0, 1);
      var sCh1R6 = NS.data.chapters.getRoomScaling(0, 5, 1);
      var sCh2R1 = NS.data.chapters.getRoomScaling(1, 0, 1);
      var sCh3R1 = NS.data.chapters.getRoomScaling(2, 0, 1);
      var scalingContinuousOk = (
        Math.abs(sCh1R1.hpMult - 1.00) < 0.001 &&
        Math.abs(sCh1R6.hpMult - 1.90) < 0.001 &&
        Math.abs(sCh1R6.atkMult - 1.40) < 0.001 &&
        Math.abs(sCh2R1.hpMult - 2.15) < 0.001 &&
        Math.abs(sCh3R1.hpMult - 3.50) < 0.001
      );
      var escWave = NS.data.chapters.getEscalatedWave(['mist_stalker', 'mist_stalker', 'mist_stalker', 'spore_archer'], 2, true);
      var escalationOk = escWave.indexOf('moss_warden') !== -1 && escWave.indexOf('blight_bomber') !== -1;
      function simLevelForXp(totalXp) {
        var lv = 1; var xp = totalXp;
        while (true) {
          var need = NS.config.XP_BASE_LEVEL + (lv - 1) * NS.config.XP_STEP_LEVEL;
          if (xp >= need) { xp -= need; lv += 1; } else break;
        }
        return lv;
      }
      var xpCurveOk = (simLevelForXp(650) === 4 && simLevelForXp(960) === 5 && simLevelForXp(1350) === 6);
      additiveAndScalingOk = modsAdditiveCheck && additiveHitOk && scalingContinuousOk && escalationOk && xpCurveOk;

      // === CHECK 9: Ch1 Swarm + Magic Bow Q Vortex Suction + E Chain Lightning on Charged Bouncing Orb + Lv.4 Promo + Boss ===
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
      renderOnce();

      // 9a. 10-Mob Soft Separation check
      NS.state.enemies[0].x = 0; NS.state.enemies[0].z = 0;
      NS.state.enemies[1].x = 0.05; NS.state.enemies[1].z = 0.05;
      var beforeSep = NS.utils.dist2D(NS.state.enemies[0].x, NS.state.enemies[0].z, NS.state.enemies[1].x, NS.state.enemies[1].z);
      simFrames(20);
      var afterSep = NS.utils.dist2D(NS.state.enemies[0].x, NS.state.enemies[0].z, NS.state.enemies[1].x, NS.state.enemies[1].z);
      swarmSeparationOk = afterSep > beforeSep + 0.45 && NS.state.enemies.length >= 7;

      // 9b. Magic Bow Part B: Multi-mob Q Vortex suction + E Chain Lightning + Charged Bouncing Energy Orb!
      combat.promoteActorWeapon(p, 'ranged_magicbow');
      p.x = -5.5; p.z = 0; p.actionState = 'IDLE'; p.cdSkill1 = 0; p.cdSkill2 = 0; p.ammo = 9; p.reloading = false;
      NS.state.enemies[0].x = 0; NS.state.enemies[0].z = 0;
      NS.state.enemies[1].x = 2.6; NS.state.enemies[1].z = 0.4;
      NS.state.enemies[2].x = 2.2; NS.state.enemies[2].z = -2.2;
      var dPullBefore = NS.utils.dist2D(0, 0, NS.state.enemies[1].x, NS.state.enemies[1].z);
      combat.actorCastSkill(p, 1, { x: 1, z: 0 }); // Q Energy Vortex toward (0,0)
      simFrames(42);
      var hasVortex = NS.state.summons.some(function (s) { return s.kind === 'vortex'; });
      var vortexSum = NS.state.summons.filter(function (s) { return s.kind === 'vortex'; })[0];
      var dPullAfter = vortexSum ? NS.utils.dist2D(vortexSum.x, vortexSum.z, NS.state.enemies[1].x, NS.state.enemies[1].z) : 99;
      var mbVortexPullOk = hasVortex && (dPullAfter < dPullBefore - 0.3);

      // Activate E (Vulnerable Chain Lightning) then fire Charged Bouncing Energy Orb into clustered enemies!
      p.actionState = 'IDLE'; p.cdSkill2 = 0; p.x = -3.8; p.z = 0;
      if (NS.state.enemies.length >= 3) {
        NS.state.enemies[0].x = -0.8; NS.state.enemies[0].z = 0; NS.state.enemies[0].hp = 300;
        NS.state.enemies[1].x = 1.6; NS.state.enemies[1].z = 0.5; NS.state.enemies[1].hp = 300;
        NS.state.enemies[2].x = 1.4; NS.state.enemies[2].z = -1.8; NS.state.enemies[2].hp = 300;
      }
      combat.actorCastSkill(p, 2, { x: 1, z: 0 });
      simFrames(16);
      var bounceBefore = combat.getAlignmentSnapshot().lastAttack.mbBounceCount;
      p.actionState = 'IDLE';
      combat.actorStartCharge(p, { x: 1, z: 0 });
      simFrames(8);
      combat.actorReleaseCharge(p, { x: 1, z: 0 });
      simFrames(32);
      var mbSnapMulti = combat.getAlignmentSnapshot();
      var mbMultiBounceOk = (mbSnapMulti.lastAttack.mbBounceCount > bounceBefore) &&
        (mbSnapMulti.lastAttack.mbBounceArrowYawErr < 1.0) &&
        (mbSnapMulti.lastAttack.mbChainJumps >= 2) &&
        NS.state.enemies.some(function (e) { return e.shockVulnTimer > 0; });
      magicBowReworkOk = mbEmptyDrawOk && mbStdSpeedOk && mbSoloNovaOk && mbQRelOk && mbERelOk && mbVortexPullOk && mbMultiBounceOk;
      if (!magicBowReworkOk) errors.push('MagicBow check failed: draw=' + mbEmptyDrawOk + ' spd=' + mbStdSpeedOk + ' solo=' + mbSoloNovaOk + ' qRel=' + mbQRelOk + ' eRel=' + mbERelOk + ' vtx=' + mbVortexPullOk + ' multi=' + mbMultiBounceOk);

      // 9c. Restore starter melee for Lv.4 Promotion Order & Boss Victory Verification
      combat.promoteActorWeapon(p, 'melee_shield');
      combat.grantSharedXp(700);
      NS.state.run.waveQueue = [];
      for (var ce = 0; ce < NS.state.enemies.length; ce++) {
        NS.state.enemies[ce].hp = 0;
        if (NS.state.enemies[ce].rig) NS.state.enemies[ce].rig.dispose();
      }
      NS.state.enemies = [];
      simFrames(2);

      var d1 = NS.state.run.activeDraft;
      var orderPromoOk = !!(d1 && d1.type === 'class_change' && d1.allowReroll === false && d1.choices.length === 3);
      if (orderPromoOk) combat.pickClassChange('melee_greatsword');

      var d2 = NS.state.run.activeDraft;
      var meleeNoReloadCard = true;
      var orderUpgradeOk = !!(d2 && d2.type === 'upgrade' && d2.allowReroll === false);
      while (NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'upgrade') {
        for (var ui = 0; ui < NS.state.run.activeDraft.choices.length; ui++) {
          if (NS.state.run.activeDraft.choices[ui].id === 'ranged_reload_mag') meleeNoReloadCard = false;
        }
        combat.pickUpgradeCard(NS.state.run.activeDraft.choices[0].id);
      }

      var d3 = NS.state.run.activeDraft;
      var orderStageOk = !!(d3 && d3.type === 'stage' && d3.allowReroll === true && p.weaponId === 'melee_greatsword');
      if (orderStageOk) combat.pickStageCard(d3.choices[0].id);
      lv4PromoOrderOk = orderPromoOk && orderUpgradeOk && orderStageOk && meleeNoReloadCard;

      // Cross-room transitions (Event -> Shop -> Camp -> Boss -> Summary -> Return to Lobby)
      combat.debugJumpRoom('event'); renderOnce(); combat.chooseEventOption(2);
      combat.debugJumpRoom('shop'); renderOnce();
      combat.debugJumpRoom('camp'); renderOnce(); combat.chooseCampOption('rest');
      combat.debugJumpRoom('boss'); renderOnce();

      var boss = NS.state.enemies[0];
      if (boss) {
        p.x = boss.x; p.z = boss.z + 2.2;
        boss.poise = 25;
        combat.onSkill(1, { x: 0, z: -1 });
        simFrames(35);
        boss.hp = 1;
        combat.onSkill(2, { x: 0, z: -1 });
        simFrames(72); // includes 0.5s cast + jump slam
        if (NS.state.enemies.length > 0) {
          for (var be = 0; be < NS.state.enemies.length; be++) {
            NS.state.enemies[be].hp = 0;
            if (NS.state.enemies[be].rig) NS.state.enemies[be].rig.dispose();
          }
          NS.state.enemies = [];
          simFrames(3);
        }
      }

      if (NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'relic_replace') {
        combat.resolveRelicReplace(0);
      }

      bossDefeated = !!(NS.state.run.bossCleared && NS.state.mode === 'summary' && NS.state.run.summary && NS.state.run.summary.victory);
      poiseBreaks = (p.stats.poiseBreaks || 0) + (partner ? partner.stats.poiseBreaks : 0);

      combat.returnToLobby();
      summaryReturned = NS.state.mode === 'lobby' && !NS.state.run.active;

      // === CHECK 13: Phase 2.10 All 6 Weapons Volumetric 3D VFX + 4 Enemy Status 3D Visuals ===
      var snapVfx = combat.getAlignmentSnapshot();
      var vc = (snapVfx && snapVfx.lastAttack && snapVfx.lastAttack.vfx3dCounts) || {};
      var wKeys = ['shield', 'greatsword', 'dualblade', 'longbow', 'crossbow', 'magicbow'];
      var covered = 0;
      for (var wki = 0; wki < wKeys.length; wki++) {
        if ((vc[wKeys[wki]] || 0) > 0) covered += 1;
      }
      // Verify all 4 status 3D visual groups activate cleanly on training dummy + rig frenzy/bastion toggles
      var statusDummy = NS.state.enemies[0];
      var burnOk = false, poisonOk = false, shockOk = false, stunOk = false;
      if (statusDummy && statusDummy.rig && statusDummy.rig.getStatusVisualState) {
        statusDummy.burnTimer = 2.0;
        statusDummy.poisonTimer = 2.0;
        statusDummy.shockVulnTimer = 2.0;
        statusDummy.stunTimer = 2.0;
        simFrames(2);
        renderOnce();
        var stVis = statusDummy.rig.getStatusVisualState();
        burnOk = !!stVis.burning;
        poisonOk = !!stVis.poisoned;
        shockOk = !!stVis.shocked;
        stunOk = !!stVis.stunned;
        statusDummy.burnTimer = 0;
        statusDummy.poisonTimer = 0;
        statusDummy.shockVulnTimer = 0;
        statusDummy.stunTimer = 0;
        simFrames(2);
      }
      combat.switchWeapon('melee_dualblade');
      p.frenzyTimer = 2.0;
      simFrames(2);
      var frenzyVisOk = !!(combat.getAlignmentSnapshot().pose && combat.getAlignmentSnapshot().pose.frenzyVisible);
      p.frenzyTimer = 0;
      combat.switchWeapon('melee_shield');
      p.shieldHp = 60; p.shieldTimer = 3.0;
      simFrames(2);
      var bastionVisOk = !!(combat.getAlignmentSnapshot().pose && combat.getAlignmentSnapshot().pose.bastionVisible);
      p.shieldHp = 0; p.shieldTimer = 0;

      vfxStatusCheck = {
        passed: (covered === 6) && burnOk && poisonOk && shockOk && stunOk && frenzyVisOk && bastionVisOk,
        weaponsCovered: covered,
        vfxCounts: vc,
        burnOk: burnOk,
        poisonOk: poisonOk,
        shockOk: shockOk,
        stunOk: stunOk,
        frenzyVisibleOk: frenzyVisOk,
        bastionVisibleOk: bastionVisOk
      };
      if (!vfxStatusCheck.passed) {
        errors.push('Phase 2.10 VFX & Status 3D check failed: ' + JSON.stringify(vfxStatusCheck));
      }

      // === CHECK 14: Phase 2.11 Soft-Edge Procedural VFX Textures, AdditiveBlending, Zero Lasers, Downward Starfall Arrows & Non-White Dummy Hit ===
      var texNames = (NS.engine.rig && NS.engine.rig.VFX_TEX_NAMES) || [];
      var vfxTexTracker = NS.engine.rig.createDisposableTracker(scene);
      var softTexOkCount = 0;
      for (var txi = 0; txi < texNames.length; txi++) {
        var tx = NS.engine.rig.getSoftVfxTexture(THREE, texNames[txi], vfxTexTracker);
        if (tx && tx.isCanvasTexture && tx.image && tx.image.width >= 64) softTexOkCount += 1;
      }
      vfxTexTracker.disposeAll();

      var snap211 = combat.getAlignmentSnapshot();
      var la211 = (snap211 && snap211.lastAttack) || {};
      var sfDirs = la211.starfallArrowDirY || [];
      var sfMaxDirY = sfDirs.length > 0 ? -999 : 999;
      for (var sfi = 0; sfi < sfDirs.length; sfi++) {
        if (sfDirs[sfi] > sfMaxDirY) sfMaxDirY = sfDirs[sfi];
      }
      var dummyHitNotWhiteOk = false;
      var dummyHitHex = 0;
      if (statusDummy && statusDummy.rig && statusDummy.rig.getHitFlashDebugState) {
        statusDummy.rig.triggerHit(0, 1, 0.36);
        statusDummy.rig.update(fixedDt);
        var dHitState = statusDummy.rig.getHitFlashDebugState();
        dummyHitHex = dHitState.emissiveHex || 0;
        dummyHitNotWhiteOk = !!(dHitState.active && dHitState.emissiveHex !== 0xffffff && dHitState.emissiveIntensity > 0 && dHitState.emissiveIntensity <= 0.50);
        statusDummy.rig.update(1.0); // decay back to clean idle state
      }
      vfx211Check = {
        passed: (softTexOkCount === 7) &&
          ((la211.vfxAdditiveCount || 0) > 0) &&
          ((la211.cbLaserCount || 0) === 0) &&
          (sfDirs.length >= 3 && sfMaxDirY < -0.5) &&
          dummyHitNotWhiteOk,
        softTexCount: softTexOkCount,
        additiveCount: la211.vfxAdditiveCount || 0,
        cbLaserCount: la211.cbLaserCount || 0,
        starfallArrowCount: sfDirs.length,
        starfallMaxDirY: sfMaxDirY,
        dummyHitNotWhiteOk: dummyHitNotWhiteOk,
        dummyHitHex: dummyHitHex
      };
      if (!vfx211Check.passed) {
        errors.push('Phase 2.11 VFX Quality check failed: ' + JSON.stringify(vfx211Check));
      }

      // === CHECK 15: Phase 3A Meta 3-Trees/3-Currencies, Additive ATK, Anti-Tamper Clamping, Achievement/Skin 3D No-Clip, SHA-256 & Backup Code ===
      var saveApi = NS.engine.save;
      var metaData = NS.data.meta;
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.currencies = { dust: 200, core: 200, coin: 200 };
      saveApi.saveLocal(NS.state.meta);

      var u1 = saveApi.upgradeTalent('surv_hp');
      var u2 = saveApi.upgradeTalent('surv_hp');
      var u3 = saveApi.upgradeTalent('off_atk');
      var u4 = saveApi.upgradeTalent('off_atk');
      var u5 = saveApi.upgradeTalent('util_gold');
      var u6 = saveApi.upgradeTalent('util_gold');
      var treesUpgradeOk = !!(u1.ok && u2.ok && u3.ok && u4.ok && u5.ok && u6.ok &&
        NS.state.meta.talents.surv_hp === 2 &&
        NS.state.meta.talents.off_atk === 2 &&
        NS.state.meta.talents.util_gold === 2 &&
        NS.state.meta.currencies.dust === 145 &&
        NS.state.meta.currencies.core === 145 &&
        NS.state.meta.currencies.coin === 145);

      // Additive Talent ATK verification: off_atk Lv.2 (+0.06) + atk_up Lv.5 (+0.35) MUST equal 0.41 (strictly additive!)
      p.upgradeCards = { atk_up: 5 };
      p.stageCards = [];
      p.relics = [];
      combat.recomputeActorMods(p);
      var additiveTalentOk = Math.abs((p.computedMods.dmgPct || 0) - 0.41) < 0.0005;
      p.upgradeCards = {};
      combat.recomputeActorMods(p);

      // Free 100% refund reset check
      var rst = saveApi.resetTalents(null);
      var refundExactOk = !!(rst.ok &&
        NS.state.meta.currencies.dust === 200 &&
        NS.state.meta.currencies.core === 200 &&
        NS.state.meta.currencies.coin === 200 &&
        NS.state.meta.talents.surv_hp === 0 &&
        NS.state.meta.talents.off_atk === 0 &&
        NS.state.meta.talents.util_gold === 0);

      // Anti-tamper clamping & ghost ID removal check
      var poisoned = {
        saveVersion: -4,
        playerHandle: '<script>alert(1)</script>',
        currencies: { dust: NaN, core: -500, coin: 99999999 },
        talents: { off_atk: 99, surv_hp: -5, ghost_talent_xyz: 3 },
        achievements: ['ach_first_clear', 'ghost_ach_999'],
        equippedSkin: 'ghost_skin_xyz',
        cosmetics: { gender: 'invalid', hairColor: 'javascript:bad', unlockedSkins: ['ghost_skin_xyz'] }
      };
      var sanitized = saveApi.sanitizeMetaSave(poisoned);
      var antiTamperOk = (
        sanitized.saveVersion === 1 &&
        sanitized.playerHandle === '' &&
        sanitized.currencies.dust === 0 &&
        sanitized.currencies.core === 0 &&
        sanitized.currencies.coin === 999999 &&
        sanitized.talents.off_atk === 5 &&
        sanitized.talents.surv_hp === 0 &&
        !Object.prototype.hasOwnProperty.call(sanitized.talents, 'ghost_talent_xyz') &&
        sanitized.achievements.indexOf('ach_first_clear') !== -1 &&
        sanitized.achievements.indexOf('ghost_ach_999') === -1 &&
        sanitized.equippedSkin === 'skin_default' &&
        sanitized.cosmetics.unlockedSkins.indexOf('ghost_skin_xyz') === -1
      );

      // Achievement auto-trigger -> 3D Skin unlock & equip -> verify No-Clip Clear remains 100% intact!
      NS.state.meta.stats.totalClears = 1;
      var unlockedNow = metaData.evaluateAchievements(NS.state.meta);
      var eqRes = saveApi.equipSkin('skin_mist_warden');
      var skinBowClips = 0;
      var skinShOverlaps = 0;
      combat.switchWeapon('ranged_longbow');
      p.x = 0; p.z = 0; p.facing = 0; p.actionState = 'IDLE'; p.ammo = 6; p.reloading = false;
      NS.state.input.activeDevice = 'touch'; NS.state.input.aimDragged = true; NS.state.input.aimX = 0; NS.state.input.aimZ = 1;
      combat.actorStartCharge(p, { x: 0, z: 1 });
      simFrames(24);
      var waSkBow = combat.getAlignmentSnapshot().weaponAlign;
      var skPts = [waSkBow.torsoLocalBowGrip, waSkBow.torsoLocalNock, waSkBow.torsoLocalHandR];
      for (var ski = 0; ski < skPts.length; ski++) {
        if (!isOutsideTorsoOBB(skPts[ski], waSkBow.torsoHalfExtents)) skinBowClips += 1;
      }
      NS.state.input.aimDragged = false;
      combat.switchWeapon('melee_shield');
      p.x = 0; p.z = 0; p.facing = 0; p.actionState = 'IDLE';
      simFrames(3);
      var waSkSh = combat.getAlignmentSnapshot().weaponAlign;
      if (waSkSh.shieldBoxWorld && waSkSh.pauldronLBoxWorld && waSkSh.shieldBoxWorld.intersectsBox(waSkSh.pauldronLBoxWorld)) skinShOverlaps += 1;
      if (waSkSh.shieldBoxWorld && waSkSh.torsoBoxWorld && waSkSh.shieldBoxWorld.intersectsBox(waSkSh.torsoBoxWorld)) skinShOverlaps += 1;
      var achSkinNoClipOk = (
        unlockedNow.some(function (a) { return a.id === 'ach_first_clear'; }) &&
        eqRes.ok &&
        NS.state.meta.equippedSkin === 'skin_mist_warden' &&
        skinBowClips === 0 &&
        skinShOverlaps === 0
      );

      // Pure JS SHA-256 FIPS 180-4 test vectors verification
      var shaEmpty = saveApi.sha256Pure('');
      var shaAbc = saveApi.sha256Pure('abc');
      var shaUtf8 = saveApi.sha256Pure('地城雙契:DuoCrypt:v0.3.0');
      var sha256Ok = (
        shaEmpty === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' &&
        shaAbc === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' &&
        /^[0-9a-f]{64}$/.test(shaUtf8)
      );

      // Base64 Backup Code Export/Import Round-Trip + Corrupted Input Rejection
      NS.state.meta.playerHandle = 'Hero_3A';
      NS.state.meta.currencies.dust = 123;
      saveApi.upgradeTalent('surv_hp');
      var bkCode = saveApi.exportBackupCode();
      NS.state.meta = NS.createDefaultMetaSave();
      var impOkRes = saveApi.importBackupCode(bkCode);
      var backupRoundTripOk = !!(
        impOkRes.ok &&
        NS.state.meta.playerHandle === 'Hero_3A' &&
        NS.state.meta.talents.surv_hp === 1 &&
        NS.state.meta.equippedSkin === 'skin_mist_warden' &&
        NS.state.meta.achievements.indexOf('ach_first_clear') !== -1
      );
      var badRes1 = saveApi.importBackupCode('DC1:!!!NOT_VALID_BASE64!!!');
      var badRes2 = saveApi.importBackupCode('{corrupted_json');
      var corruptRecoverOk = (!badRes1.ok && !badRes2.ok && NS.state.meta.playerHandle === 'Hero_3A');

      metaSaveCheck = {
        passed: treesUpgradeOk && refundExactOk && additiveTalentOk && antiTamperOk && achSkinNoClipOk && sha256Ok && backupRoundTripOk && corruptRecoverOk,
        treesUpgradeOk: treesUpgradeOk,
        refundExactOk: refundExactOk,
        additiveTalentOk: additiveTalentOk,
        antiTamperOk: antiTamperOk,
        achSkinNoClipOk: achSkinNoClipOk,
        sha256Ok: sha256Ok,
        backupRoundTripOk: backupRoundTripOk,
        corruptRecoverOk: corruptRecoverOk
      };
      if (!metaSaveCheck.passed) {
        errors.push('Phase 3A Meta & Save check failed: ' + JSON.stringify(metaSaveCheck));
      }

      // Reset to clean default skin/meta before Check 16 & Check 10 cross-room memory baseline!
      NS.state.meta = NS.createDefaultMetaSave();
      combat.syncMetaToActors();

      // === CHECK 16: Phase 3B Co-op Weak-Net (80-150ms RTT, 10% Loss), Option A Damage Timing, 1.15x HP, Unlimited Ready Wait & Bidirectional 15s AI Takeover ===
      var coopWeakNetCheck = { passed: false };
      var netApi = NS.engine.net;
      if (netApi) {
        NS.utils.initPrng(20260305, 0);

        // 16a. Room code format (^[A-Z2-9]{4}$, excludes 0/O/1/I)
        var roomCodesOk = true;
        for (var rci = 0; rci < 20; rci++) {
          var rc = netApi.generateRoomCode();
          if (!/^[A-Z2-9]{4}$/.test(rc) || /[0O1I]/.test(rc)) roomCodesOk = false;
        }
        if (netApi.normalizeRoomCode('0O1I') !== '' || netApi.normalizeRoomCode('k7m9') !== 'K7M9') roomCodesOk = false;

        // 16b. Deterministic Weak-Net Relay (80-150ms RTT, 10% packet loss): Layer-3 ACK retries & deduplication
        var relay = netApi.createMockWeakNetRelay({ minOneWayMs: 40, maxOneWayMs: 75, lossRate: 0.10 });
        var pendingL3 = {};
        var seenL3 = {};
        var deliveredL3 = 0;
        var dedupL3 = 0;
        var retriesL3 = 0;
        var totalL3 = 16;

        relay.guest.setHandler(function (msg) {
          if (msg.eventId) {
            relay.guest.send({ type: 'ACK', eventId: msg.eventId });
            if (seenL3[msg.eventId]) {
              dedupL3 += 1;
              return;
            }
            seenL3[msg.eventId] = true;
            deliveredL3 += 1;
          }
        });
        relay.host.setHandler(function (msg) {
          if (msg.type === 'ACK' && msg.eventId && pendingL3[msg.eventId]) {
            delete pendingL3[msg.eventId];
          }
        });

        var l3Types = ['RUN_START', 'STAGE_ENTER', 'READY_STATE', 'MAP_SELECT', 'REVIVE_EVENT', 'REQ_FULL_SYNC', 'FULL_SYNC', 'HOST_MIGRATE', 'RUN_SUMMARY'];
        for (var li = 0; li < totalL3; li++) {
          var evId = 'ev_test_' + li;
          var pkt = { type: l3Types[li % l3Types.length], eventId: evId, seq: li };
          pendingL3[evId] = { msg: pkt, lastSentMs: relay.now(), retries: 0 };
          relay.host.send(pkt);
          relay.advanceMs(25);
        }
        // Explicitly inject 1 duplicate packet to verify deduplication
        relay.guest.deliver({ type: 'STAGE_ENTER', eventId: 'ev_test_0', seq: 0 });
        // Drive 400ms retry loop until all 16 ACKed (up to 4.5s simulated)
        for (var rStep = 0; rStep < 225; rStep++) {
          relay.advanceMs(20);
          var pkList = Object.keys(pendingL3);
          if (pkList.length === 0) break;
          for (var pki = 0; pki < pkList.length; pki++) {
            var it = pendingL3[pkList[pki]];
            if (relay.now() - it.lastSentMs >= 400 && it.retries < 5) {
              it.retries += 1;
              it.lastSentMs = relay.now();
              retriesL3 += 1;
              relay.host.send(it.msg);
            }
          }
        }
        var ack100Ok = (deliveredL3 === totalL3) && (Object.keys(pendingL3).length === 0) && (dedupL3 >= 1);

        // 16c. 1.15x Boss HP Scaling (Co-op ONLY; Solo remains untouched!)
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo' });
        combat.debugJumpRoom('ch1_treant_sanctum');
        var soloBossHp = NS.state.enemies[0] ? NS.state.enemies[0].maxHp : 0;

        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260305 });
        combat.debugJumpRoom('ch1_treant_sanctum');
        var coopBoss = NS.state.enemies[0];
        var ch1BossId = NS.data.chapters.chapters.ch1_mist.bossId;
        var bossDef = NS.data.chapters.enemies[ch1BossId];
        var bossScale = NS.data.chapters.getRoomScaling(0, NS.state.run.countedRoomsCleared || 0, 1);
        var expectedSoloBossHp = Math.round(bossDef.maxHp * bossScale.hpMult * NS.config.SOLO_HP_COMPENSATION);
        var expectedCoopBossHp = Math.round(expectedSoloBossHp * (NS.config.COOP_HP_MULT || 1.15));
        var coopHp115Ok = !!(coopBoss && Math.abs(coopBoss.maxHp - expectedCoopBossHp) <= 1 && Math.abs(coopBoss.maxHp - Math.round(soloBossHp * 1.15)) <= 1);

        // 16d. Option A Authoritative Damage Timing & Consistency (Simultaneous HOST+GUEST + Tall-Cover Arrow Block + Poise Break + 5Hz STATE_SYNC)
        var combatRelay = netApi.createMockWeakNetRelay({ minOneWayMs: 40, maxOneWayMs: 75, lossRate: 0.0 }); // pure RTT/jitter timing for HIT_RESULT measurement
        var hostHandlers = null;
        var hostMockTransport = {
          name: 'mock_weaknet_host',
          connect: function (_rc, _sid, _prof, h) {
            hostHandlers = h;
            return Promise.resolve({ ok: true, transport: 'mock_weaknet_host' });
          },
          send: function (m) { return combatRelay.host.send(m); },
          updatePresence: function () {},
          disconnect: function () {}
        };
        // Connect HOST synchronously via internal state + relay
        netApi.createRoom({ roomCode: 'K7M9', transport: hostMockTransport });
        NS.state.coop.connected = true;
        NS.state.coop.role = 'host';
        NS.state.coop.roomCode = 'K7M9';
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        NS.state.coop.peerHandle = '星語遊俠';

        combat.debugJumpRoom('ch1_ancient_spring');
        for (var ce16 = 0; ce16 < NS.state.enemies.length; ce16++) {
          if (NS.state.enemies[ce16].rig) NS.state.enemies[ce16].rig.dispose();
        }
        NS.state.enemies = [];
        var cBoss = combat.spawnEnemyFromDef(ch1BossId, 0, -4.4);
        var cAdd1 = combat.spawnEnemyFromDef('mist_stalker', -2.6, -4.2);
        var cAdd2 = combat.spawnEnemyFromDef('spore_archer', 2.6, -4.2);
        if (cBoss) { cBoss.x = 0; cBoss.z = -4.4; cBoss.poise = 90; }
        if (cAdd1) { cAdd1.x = -2.6; cAdd1.z = -4.2; }
        if (cAdd2) { cAdd2.x = 2.6; cAdd2.z = -4.2; }
        combat.promoteActorWeapon(p, 'melee_greatsword');
        if (partner) {
          combat.promoteActorWeapon(partner, 'ranged_longbow');
          partner.x = -3.8; partner.z = -1.6; partner.facing = NS.utils.dirToYaw(1, 0);
        }
        p.x = 0; p.z = -2.4; p.facing = Math.PI; p.actionState = 'IDLE';

        // Build synchronized GUEST enemy mirror table
        var guestMirror = {};
        for (var gmi = 0; gmi < NS.state.enemies.length; gmi++) {
          var ge = NS.state.enemies[gmi];
          guestMirror[ge.id] = { id: ge.id, x: ge.x, z: ge.z, hp: ge.hp, maxHp: ge.maxHp, poise: Math.round(ge.poise), stunned: false, dead: false };
        }
        var hitRtts = [];
        var guestLootGold = 0;
        var stateSyncCount = 0;

        combatRelay.guest.setHandler(function (msg) {
          if (msg.type === 'HIT_RESULT' && guestMirror[msg.enemyId]) {
            var gm = guestMirror[msg.enemyId];
            gm.hp = msg.hp;
            gm.poise = msg.poise;
            gm.stunned = !!msg.stunned;
            if (!msg.attackerIsHost && msg.clientSentAt > 0) {
              hitRtts.push(Math.max(1, combatRelay.now() - msg.clientSentAt));
            }
          } else if (msg.type === 'KILL_EVENT' && guestMirror[msg.enemyId]) {
            guestMirror[msg.enemyId].hp = 0;
            guestMirror[msg.enemyId].dead = true;
            guestLootGold += (msg.gold || 5);
          } else if (msg.type === 'STATE_SYNC' && Array.isArray(msg.en)) {
            stateSyncCount += 1;
            for (var si16 = 0; si16 < msg.en.length; si16++) {
              var row = msg.en[si16];
              if (guestMirror[row[0]]) {
                guestMirror[row[0]].x = netApi.dq(row[1]);
                guestMirror[row[0]].z = netApi.dq(row[2]);
                guestMirror[row[0]].hp = row[3];
                guestMirror[row[0]].poise = row[5];
              }
            }
          }
        });
        combatRelay.host.setHandler(function (msg) {
          if (hostHandlers && hostHandlers.onMessage) hostHandlers.onMessage(msg);
        });

        // Option A tall-cover check in co-op: arrow shot from (-4.5, -1.6) toward (4.5, -1.6) crosses as_monolith at (0, -1.6) -> blocked!
        var coopTallBlocked = !!combat.segmentHitsTallObstacle(-4.5, -1.6, 4.5, -1.6, 0.08);

        // Run 10 rounds of simultaneous HOST + GUEST attacks & skills over weak-net relay!
        var hostStartGold = p.gold;
        for (var rd = 0; rd < 10; rd++) {
          var liveTarget = null;
          for (var lt = 0; lt < NS.state.enemies.length; lt++) {
            if (NS.state.enemies[lt].hp > 0) { liveTarget = NS.state.enemies[lt]; break; }
          }
          if (!liveTarget) break;
          // HOST melee strike
          p.x = liveTarget.x; p.z = liveTarget.z + 1.6; p.actionState = 'IDLE'; p.cdSkill1 = 0;
          combat.actorComboAttack(p, { x: 0, z: -1 });
          // GUEST sends ranged attack action over relay with client timestamp!
          var gdx = liveTarget.x - partner.x;
          var gdz = liveTarget.z - partner.z;
          var gdLen = Math.sqrt(gdx * gdx + gdz * gdz) || 1;
          partner.x = liveTarget.x + 2.8; partner.z = liveTarget.z + 1.2; partner.actionState = 'IDLE'; partner.ammo = 6; partner.reloading = false;
          combatRelay.guest.send({
            type: 'INPUT_ACTION',
            kind: rd % 3 === 0 ? 'skill1' : 'combo',
            x: netApi.q(partner.x),
            z: netApi.q(partner.z),
            f: netApi.q(NS.utils.dirToYaw(-2.8, -1.2)),
            ax: netApi.q(-2.8 / 3.05),
            az: netApi.q(-1.2 / 3.05),
            sentAt: combatRelay.now(),
            from: 'guest_sim'
          });
          // Step 22 frames (366ms) advancing relay in lockstep!
          for (var rf16 = 0; rf16 < 22; rf16++) {
            combat.step(fixedDt);
            combatRelay.advanceMs(fixedDt * 1000);
            framesSimulated += 1;
          }
        }
        // Flush final authoritative STATE_SYNC and deliver all in-flight packets (no further combat mutation during drain!)
        var finalSnap16 = netApi.buildQuantizedStateSnapshot();
        finalSnap16.type = 'STATE_SYNC';
        finalSnap16.from = 'host_sim';
        combatRelay.host.send(finalSnap16);
        for (var fl16 = 0; fl16 < 20; fl16++) {
          combatRelay.advanceMs(20);
        }

        // Verify 0 discrepancy between HOST authoritative enemies & GUEST mirror!
        var desyncCount = 0;
        for (var ci16 = 0; ci16 < NS.state.enemies.length; ci16++) {
          var he = NS.state.enemies[ci16];
          var gme = guestMirror[he.id];
          if (!gme || Math.abs(he.hp - gme.hp) > 0 || Math.abs(Math.round(he.poise) - gme.poise) > 0) {
            desyncCount += 1;
          }
        }
        var avgHitRttMs = 0;
        var maxHitRttMs = 0;
        for (var ri16 = 0; ri16 < hitRtts.length; ri16++) {
          avgHitRttMs += hitRtts[ri16];
          if (hitRtts[ri16] > maxHitRttMs) maxHitRttMs = hitRtts[ri16];
        }
        if (hitRtts.length > 0) avgHitRttMs /= hitRtts.length;
        var relayStats = combatRelay.getStats();
        var netAvgRttMs = relayStats.avgRttMs || 0;
        var netMaxRttMs = relayStats.maxRttMs || 0;
        var zeroDesyncOk = (desyncCount === 0) && coopTallBlocked && (hitRtts.length >= 2) && (stateSyncCount >= 5) &&
          (netAvgRttMs >= 80 && netMaxRttMs <= 160) && (avgHitRttMs <= 380 && maxHitRttMs <= 450);

        // 16e. Unlimited Ready Wait (選卡中 -> 已準備; single ready waits indefinitely, both ready advances!)
        NS.state.mode = 'noncombat';
        NS.state.run.portalOpen = true;
        NS.state.run.readyFlags = { player: false, partner: false };
        NS.state.coop.peerActivity = '選卡中';
        NS.state.coop.peerReady = false;
        combat.confirmNonCombatReady();
        // Simulate 20s wait with peer heartbeats -> MUST remain in noncombat!
        for (var w16 = 0; w16 < 40; w16++) {
          if (hostHandlers && hostHandlers.onMessage) {
            hostHandlers.onMessage({ type: 'HEARTBEAT', from: 'guest_sim' });
          }
          netApi.step(0.5);
        }
        var stayedWaitingOk = (NS.state.mode === 'noncombat') && (NS.state.coop.statusBanner.indexOf('選卡中') !== -1);
        // Peer now presses Ready -> MUST advance immediately to map!
        if (hostHandlers && hostHandlers.onMessage) {
          hostHandlers.onMessage({ type: 'READY_STATE', eventId: 'ev_peer_ready_1', ready: true, activity: '已準備', from: 'guest_sim' });
        }
        var advancedOnBothOk = (NS.state.mode === 'map');
        var unlimitedWaitOk = stayedWaitingOk && advancedOnBothOk;

        // 16f. 5s Disconnect Self-Heal (REQ_FULL_SYNC -> FULL_SYNC) + Bidirectional > 15s AI Takeover!
        NS.state.mode = 'dungeon';
        NS.state.coop.peerDisconnectedSec = 0;
        NS.state.coop.peerAiTakeover = false;
        // Silence for 5.0s -> countdown active, NOT yet AI takeover
        for (var d5 = 0; d5 < 20; d5++) netApi.step(0.25);
        var graceAt5sOk = (NS.state.coop.peerDisconnectedSec > 0 && !NS.state.coop.peerAiTakeover);
        // Peer reconnects & requests FULL_SYNC -> restores cleanly
        var fullSnap = netApi.buildQuantizedStateSnapshot();
        var fullSyncApplied = combat.applyAuthoritativeFullSync(fullSnap);
        if (hostHandlers && hostHandlers.onMessage) {
          hostHandlers.onMessage({ type: 'HEARTBEAT', from: 'guest_sim' });
        }
        var reconnect5sOk = graceAt5sOk && fullSyncApplied && (NS.state.coop.peerDisconnectedSec === 0);

        // GUEST missing > 15s -> HOST hands P2 to AI seamlessly
        for (var d16g = 0; d16g < 80; d16g++) netApi.step(0.25);
        var guestTakeoverOk = (NS.state.coop.peerAiTakeover === true) && (!netApi.isPeerHumanControlled());
        simFrames(6);

        // HOST missing > 15s (local is GUEST) -> GUEST auto-promotes to HOST + hands P1 to AI + finishes to Summary!
        NS.state.coop.role = 'guest';
        NS.state.coop.hostMigrated = false;
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        NS.state.coop.peerDisconnectedSec = 0.1;
        for (var d16h = 0; d16h < 68; d16h++) netApi.step(0.25);
        var hostMigrateOk = (NS.state.coop.role === 'host') && (NS.state.coop.hostMigrated === true) && (NS.state.coop.peerAiTakeover === true);
        simFrames(6);
        var coopSum = combat.finalizeRunSummary(true, 'clear');
        hostMigrateOk = hostMigrateOk && !!coopSum && coopSum.victory === true && isFiniteState();

        // Clean exit back to Solo Lobby so zero coop state or WebGL memory leaks remain!
        netApi.leaveRoom();
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        coopWeakNetCheck = {
          passed: roomCodesOk && ack100Ok && coopHp115Ok && zeroDesyncOk && unlimitedWaitOk && reconnect5sOk && guestTakeoverOk && hostMigrateOk,
          roomCodesOk: roomCodesOk,
          ack100Ok: ack100Ok,
          ackRetries: retriesL3,
          dedupDropped: dedupL3,
          coopHp115Ok: coopHp115Ok,
          soloBossHp: soloBossHp,
          coopBossHp: coopBoss ? coopBoss.maxHp : 0,
          zeroDesyncOk: zeroDesyncOk,
          netAvgRttMs: netAvgRttMs,
          netMaxRttMs: netMaxRttMs,
          avgHitRttMs: avgHitRttMs,
          maxHitRttMs: maxHitRttMs,
          hitSamples: hitRtts.length,
          stateSyncCount: stateSyncCount,
          unlimitedWaitOk: unlimitedWaitOk,
          reconnect5sOk: reconnect5sOk,
          guestTakeoverOk: guestTakeoverOk,
          hostMigrateOk: hostMigrateOk,
          hostLootGold: p.gold - hostStartGold,
          guestLootGold: guestLootGold
        };
        if (!coopWeakNetCheck.passed) {
          errors.push('Phase 3B Co-op Weak-Net check failed: ' + JSON.stringify(coopWeakNetCheck));
        }
      }

      // === CHECK 17: Phase 3B.1 Independent Nickname, Proximity Interact (Shop/Camp/Event), Distinct Upgrade vs Stage Cards + 0.8s Lock, Exact 1.15x Boss HP & ?coopmock=bc Lockout ===
      var polish3b1Check = { passed: false };
      if (NS.engine.save && NS.engine.ui && NS.engine.net) {
        var uiApi = NS.engine.ui;
        // 17a. Nickname default, Chinese+Symbol+Emoji, 12-char cap, XSS/control-char neutralization
        var defNick = NS.createDefaultMetaSave().displayName;
        var rNickEmoji = NS.engine.save.setDisplayName('星語★劍士🔥');
        var rNickLong = NS.engine.save.sanitizeDisplayName('一二三四五六七八九十甲乙丙丁戊');
        var rNickXss = NS.engine.save.sanitizeDisplayName('<script>alert(1)</script>\u0007\n');
        var rNickCtrl = NS.engine.save.sanitizeDisplayName('勇者\u0000\n<img onerror=x>劍');
        var nickSafeOk = (
          defNick === '無名旅人' &&
          rNickEmoji.ok &&
          rNickEmoji.displayName === '星語★劍士🔥' &&
          NS.state.meta.displayName === '星語★劍士🔥' &&
          p.name === '星語★劍士🔥' &&
          Array.from(rNickLong).length === 12 &&
          rNickXss === '無名旅人' &&
          rNickCtrl === '勇者劍'
        );

        // 17b. Proximity Interaction (Shop, Camp, Event): ZERO auto-popup, hidden when far (>4m), visible when close (<=2.5m), click opens modal
        var proxRooms = [
          { variant: 'ch1_merchant_camp', expectMode: 'shop', expectIcon: '🛒' },
          { variant: 'ch1_shelter_fire', expectMode: 'camp', expectIcon: '🔥' },
          { variant: 'ch1_ancient_spring', expectMode: 'event', expectIcon: '🗿' }
        ];
        var proximityOk = true;
        var interactBtnEl = document.getElementById('btn-room-interact');
        var runModalEl = document.getElementById('run-modal');
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo' });
        for (var prIdx = 0; prIdx < proxRooms.length; prIdx++) {
          var pr = proxRooms[prIdx];
          combat.debugJumpRoom(pr.variant);
          uiApi.syncHud(NS.state, fixedDt);
          // Must NOT auto-open modal on entry
          if (NS.state.mode !== 'noncombat' || (runModalEl && runModalEl.classList.contains('is-visible'))) {
            proximityOk = false;
          }
          // Far (>4m at z=8.2) -> interact button must stay hidden
          p.x = 0; p.z = 8.2;
          simFrames(2);
          uiApi.syncHud(NS.state, fixedDt);
          if (NS.state.run.activeInteractPrompt !== null || (interactBtnEl && interactBtnEl.classList.contains('is-visible'))) {
            proximityOk = false;
          }
          // Walk close to target (<= 1.2m) -> interact button appears with expected label & clicking opens modal!
          var itgt17 = NS.state.run.roomInteractTarget;
          if (!itgt17) {
            proximityOk = false;
          } else {
            p.x = itgt17.x; p.z = itgt17.z + 0.8;
            simFrames(2);
            uiApi.syncHud(NS.state, fixedDt);
            var btnVis = !!(interactBtnEl && interactBtnEl.classList.contains('is-visible') && interactBtnEl.textContent.indexOf(pr.expectIcon) !== -1);
            if (!btnVis) proximityOk = false;
            if (interactBtnEl) interactBtnEl.click();
            if (NS.state.mode !== pr.expectMode || !(runModalEl && runModalEl.classList.contains('is-visible'))) {
              proximityOk = false;
            }
            combat.closeRoomInteractModal();
          }
        }

        // 17c. In-combat level-up non-interrupt, distinct Upgrade vs Stage card themes, & 800ms anti-misclick lock + reset!
        combat.debugJumpRoom('ch1_moss_courtyard');
        var lvBefore17 = NS.state.run.sharedLevel;
        combat.grantSharedXp(220); // level up mid-combat!
        var lvUpBannerEl = document.getElementById('levelup-banner');
        var noInterruptOk = (NS.state.mode === 'dungeon') && (NS.state.run.sharedLevel > lvBefore17) && !!(lvUpBannerEl && lvUpBannerEl.classList.contains('is-visible'));

        // Clear all waves to pop reward queue: 1/2 Upgrade Card -> 2/2 Stage Card!
        NS.state.run.waveQueue = [];
        for (var e17 = 0; e17 < NS.state.enemies.length; e17++) {
          NS.state.enemies[e17].hp = 0;
          if (NS.state.enemies[e17].rig) NS.state.enemies[e17].rig.dispose();
        }
        NS.state.enemies = [];
        simFrames(1);

        var cardEl = document.getElementById('run-modal-card');
        var subEl = document.getElementById('run-modal-sub');
        var footEl = document.getElementById('run-modal-footer');
        var upThemeOk = !!(
          NS.state.mode === 'reward' &&
          NS.state.run.activeDraft &&
          NS.state.run.activeDraft.type === 'upgrade' &&
          cardEl && cardEl.classList.contains('dc-card-modal-upgrade') &&
          !cardEl.classList.contains('dc-card-modal-stage') &&
          footEl && footEl.querySelectorAll('button').length === 0 &&
          subEl && subEl.textContent.indexOf('獎勵 1/') !== -1
        );

        // 800ms lock test on Upgrade Card: click at 400ms MUST be blocked; click after 800ms MUST succeed!
        var lockBlockedUp = false;
        var lockUnlockedUp = false;
        if (uiApi.isDraftLocked()) {
          uiApi.advanceDraftLockForTest(400);
          var firstUpCard = document.querySelector('#run-modal-body .dc-choice-card');
          if (firstUpCard) firstUpCard.click();
          lockBlockedUp = !!(NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'upgrade');
          uiApi.advanceDraftLockForTest(450);
          if (!uiApi.isDraftLocked() && firstUpCard) {
            firstUpCard.click();
            lockUnlockedUp = !!(NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'stage');
          }
        }

        // Now verify Stage Card theme + Fate Reroll button + lock reset on consecutive card transition!
        var stageThemeOk = !!(
          NS.state.run.activeDraft &&
          NS.state.run.activeDraft.type === 'stage' &&
          cardEl && cardEl.classList.contains('dc-card-modal-stage') &&
          !cardEl.classList.contains('dc-card-modal-upgrade') &&
          footEl && !!footEl.querySelector('.dc-fate-reroll-btn') &&
          subEl && subEl.textContent.indexOf('通關卡') !== -1
        );
        var lockResetStageOk = false;
        if (uiApi.isDraftLocked()) {
          var firstStCard = document.querySelector('#run-modal-body .dc-choice-card');
          if (firstStCard) firstStCard.click();
          var stillStage = !!(NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'stage');
          uiApi.advanceDraftLockForTest(850);
          if (!uiApi.isDraftLocked() && firstStCard) firstStCard.click();
          lockResetStageOk = stillStage && (NS.state.mode === 'noncombat');
        }

        var cardDiffOk = noInterruptOk && upThemeOk && stageThemeOk;
        var lock800MsOk = lockBlockedUp && lockUnlockedUp && lockResetStageOk;

        // 17d. Exact 1.15x Co-op Boss HP + Non-Local ?coopmock=bc Strict Lockout
        var coopBossExactOk = !!(
          coopWeakNetCheck.soloBossHp > 0 &&
          Math.abs(coopWeakNetCheck.coopBossHp - Math.round(coopWeakNetCheck.soloBossHp * 1.15)) <= 1
        );
        var prodMockLockOk = (
          NS.engine.net.resolveTransportKind({ coopMock: 'bc' }, false) === 'supabase_realtime' &&
          NS.engine.net.resolveTransportKind({ coopMock: 'bc' }, true) === 'local_broadcast_channel'
        );

        // Restore clean default meta & Lobby before Check 10 memory baseline!
        NS.state.meta = NS.createDefaultMetaSave();
        combat.syncMetaToActors();
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        polish3b1Check = {
          passed: nickSafeOk && proximityOk && cardDiffOk && lock800MsOk && coopBossExactOk && prodMockLockOk,
          nickSafeOk: nickSafeOk,
          proximityOk: proximityOk,
          cardDiffOk: cardDiffOk,
          lock800MsOk: lock800MsOk,
          coopBossExactOk: coopBossExactOk,
          soloBossHp: coopWeakNetCheck.soloBossHp || 0,
          coopBossHp: coopWeakNetCheck.coopBossHp || 0,
          prodMockLockOk: prodMockLockOk
        };
        if (!polish3b1Check.passed) {
          errors.push('Phase 3B.1 UX Polish & Fixes check failed: ' + JSON.stringify(polish3b1Check));
        }
      }

      // === CHECK 18: Phase 3B.2 Real-Sync (Lobby Dummy Single-Source, Post-Entry 2P Move & Hit, Out-of-Order Drop, Reconnect & >15s AI Reclaim) ===
      var sync3b2Check = { passed: false };
      var phase3b3Check = { passed: false };
      var comp3b4Check = { passed: false };
      if (NS.engine.net) {
        var net18 = NS.engine.net;
        var geoBefore18 = renderer ? renderer.info.memory.geometries : 0;
        NS.utils.initPrng(20260307, 0);

        // 18a-1. Verify GUEST NEVER subtracts Lobby training_dummy HP locally!
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        var dummyGuestOnly = NS.state.enemies[0];
        var guestLocalNoSubOk = false;
        if (dummyGuestOnly && dummyGuestOnly.isDummy) {
          var gNoopTransport = {
            name: 'mock_guest_lobby',
            connect: function () { return Promise.resolve({ ok: true, transport: 'mock_guest_lobby' }); },
            send: function () { return true; },
            updatePresence: function () {},
            disconnect: function () {}
          };
          net18.joinRoom('K7M9', { transport: gNoopTransport, clientId: 'p_G3B2TEST' });
          NS.state.coop.connected = true;
          NS.state.coop.role = 'guest';
          NS.state.coop.localSlot = 'P2';
          NS.state.coop.remoteSlot = 'P1';
          NS.state.coop.channelStatus = 'SUBSCRIBED';
          p.x = dummyGuestOnly.x - 1.1; p.z = dummyGuestOnly.z; p.facing = NS.utils.dirToYaw(1, 0); p.actionState = 'IDLE';
          var dHpStart = dummyGuestOnly.hp;
          combat.actorComboAttack(p, { x: 1, z: 0 });
          simFrames(18);
          guestLocalNoSubOk = (dummyGuestOnly.hp === dHpStart);
          net18.leaveRoom();
        }

        // 18a-2. HOST + MockWeakNetRelay Lobby Dummy Single-Source Sync (2P attacks Lobby dummy -> HOST hits -> HIT_RESULT & 10Hz STATE_SYNC -> diff = 0!)
        combat.returnToLobby();
        var relay18 = net18.createMockWeakNetRelay({ minOneWayMs: 30, maxOneWayMs: 55, lossRate: 0.0 });
        var hostH18 = null;
        var hostT18 = {
          name: 'mock_3b2_host',
          connect: function (_rc, _sid, _prof, h) {
            hostH18 = h;
            return Promise.resolve({ ok: true, transport: 'mock_3b2_host' });
          },
          send: function (m) { return relay18.host.send(m); },
          updatePresence: function () {},
          disconnect: function () {}
        };
        net18.createRoom({ roomCode: 'R3B2', transport: hostT18, clientId: 'p_H3B2MAIN' });
        NS.state.coop.connected = true;
        NS.state.coop.role = 'host';
        NS.state.coop.localSlot = 'P1';
        NS.state.coop.remoteSlot = 'P2';
        NS.state.coop.channelStatus = 'SUBSCRIBED';
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        NS.state.coop.peerHandle = '星語★2P';
        net18.ensureActorSlotsAndModes();

        var mirror18 = { enemies: {}, hitResults: 0, stateSyncs: 0, fullSyncs: 0, lastFullSync: null };
        relay18.guest.setHandler(function (msg) {
          if (msg.eventId) relay18.guest.send({ type: 'ACK', eventId: msg.eventId, from: 'p_G3B2MAIN' });
          if (msg.type === 'HIT_RESULT') {
            mirror18.hitResults += 1;
            if (!mirror18.enemies[msg.enemyId]) mirror18.enemies[msg.enemyId] = { hp: msg.hp, poise: msg.poise };
            else { mirror18.enemies[msg.enemyId].hp = msg.hp; mirror18.enemies[msg.enemyId].poise = msg.poise; }
          } else if (msg.type === 'STATE_SYNC' && Array.isArray(msg.en)) {
            mirror18.stateSyncs += 1;
            for (var si18 = 0; si18 < msg.en.length; si18++) {
              var er = msg.en[si18];
              mirror18.enemies[er[0]] = { hp: er[3], poise: er[5], x: net18.dq(er[1]), z: net18.dq(er[2]) };
            }
          } else if (msg.type === 'FULL_SYNC') {
            mirror18.fullSyncs += 1;
            mirror18.lastFullSync = msg;
          }
        });
        relay18.host.setHandler(function (msg) {
          if (hostH18 && hostH18.onMessage) hostH18.onMessage(msg);
        });

        var lobbyDummy18 = NS.state.enemies[0];
        var dStartHp18 = lobbyDummy18 ? lobbyDummy18.hp : 1200;
        relay18.guest.send({
          type: 'INPUT_ACTION',
          seq: 1,
          slot: 'P2',
          kind: 'combo',
          action: 'combo',
          x: net18.q(lobbyDummy18.x - 1.15),
          z: net18.q(lobbyDummy18.z),
          aimX: net18.q(1),
          aimZ: net18.q(0),
          yaw: net18.q(NS.utils.dirToYaw(1, 0)),
          weaponId: 'melee_greatsword',
          chargeRatio: 0,
          sentAt: relay18.now(),
          from: 'p_G3B2MAIN'
        });
        for (var lf18 = 0; lf18 < 36; lf18++) {
          combat.step(fixedDt);
          relay18.advanceMs(fixedDt * 1000);
          framesSimulated += 1;
        }
        var dummyHostHp = lobbyDummy18 ? lobbyDummy18.hp : -1;
        var dummyGuestHp = mirror18.enemies.training_dummy ? mirror18.enemies.training_dummy.hp : -2;
        var lobbyDummySyncOk = guestLocalNoSubOk && (dummyHostHp < dStartHp18) && (dummyHostHp === dummyGuestHp) && (mirror18.hitResults >= 1) && (mirror18.stateSyncs >= 2);

        // 18b. Enter Ch1 Combat Room (valid 1R HOST + 1M GUEST comp!) -> 2P moves to (3.5, -2.0) yaw=0.85 -> verify controlMode==='remote', AI blocked, posErr<0.35m, yawErr<0.15rad!
        combat.switchWeapon('ranged_longbow');
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260307 });
        var remoteModeAfterEnter = !!(partner && partner.controlMode === 'remote' && partner.slot === 'P2' && p.slot === 'P1');
        var targetYaw18 = 0.85;
        for (var mv18 = 1; mv18 <= 14; mv18++) {
          var frac18 = mv18 / 14;
          var gx18 = NS.utils.lerp(1.4, 3.5, frac18);
          var gz18 = NS.utils.lerp(8.6, -2.0, frac18);
          relay18.guest.send({
            type: 'MOVE_TICK',
            seq: mv18,
            slot: 'P2',
            x: net18.q(gx18),
            z: net18.q(gz18),
            vx: net18.q(2.0),
            vz: net18.q(-6.0),
            yaw: net18.q(targetYaw18),
            moving: mv18 < 14 ? 1 : 0,
            animState: mv18 < 14 ? 'MOVE' : 'IDLE',
            weaponId: 'melee_greatsword',
            from: 'p_G3B2MAIN'
          });
          for (var mf18 = 0; mf18 < 4; mf18++) {
            if (NS.engine.ai) NS.engine.ai.step(fixedDt, partner, p); // Explicitly prove AI guard returns immediately!
            combat.step(fixedDt);
            relay18.advanceMs(fixedDt * 1000);
            framesSimulated += 1;
          }
        }
        // Extra settle frames for exponential damping convergence
        for (var sf18 = 0; sf18 < 18; sf18++) {
          combat.step(fixedDt);
          relay18.advanceMs(fixedDt * 1000);
          framesSimulated += 1;
        }
        var posErrM = partner ? NS.utils.dist2D(partner.x, partner.z, 3.5, -2.0) : 99;
        var yawErrRad = partner ? Math.abs(Math.atan2(Math.sin(partner.facing - targetYaw18), Math.cos(partner.facing - targetYaw18))) : 99;
        var dungeonMove2pOk = remoteModeAfterEnter && (partner.controlMode === 'remote') && (posErrM < 0.35) && (yawErrRad < 0.15);

        // 18c. Post-Entry 2P Real Attacks (combo + charge_release without charge_start + skill1) MUST hit live mob & sync diff=0!
        var mob18 = NS.state.enemies[0];
        var mobDmgDealt = 0;
        var dungeonHit2pOk = false;
        if (mob18) {
          // Ensure mob is alive with enough HP to verify multiple hits cleanly
          mob18.hp = Math.max(mob18.hp, 600);
          mob18.maxHp = Math.max(mob18.maxHp, 600);
          mob18.stunTimer = 4.0; // freeze mob briefly so 2P strikes cleanly at known coords
          var mobHpBefore18 = mob18.hp;
          var hitCountBefore18 = mirror18.hitResults;
          var atkSeq18 = 10;
          var atkKinds18 = ['combo', 'charge_release', 'skill1'];
          for (var ak18 = 0; ak18 < atkKinds18.length; ak18++) {
            atkSeq18 += 1;
            relay18.guest.send({
              type: 'INPUT_ACTION',
              seq: atkSeq18,
              slot: 'P2',
              kind: atkKinds18[ak18],
              action: atkKinds18[ak18],
              x: net18.q(mob18.x),
              z: net18.q(mob18.z + 1.4),
              aimX: net18.q(0),
              aimZ: net18.q(-1),
              yaw: net18.q(Math.PI),
              weaponId: 'melee_greatsword',
              chargeRatio: atkKinds18[ak18] === 'charge_release' ? net18.q(0.90) : 0,
              sentAt: relay18.now(),
              from: 'p_G3B2MAIN'
            });
            for (var af18 = 0; af18 < 34; af18++) {
              combat.step(fixedDt);
              relay18.advanceMs(fixedDt * 1000);
              framesSimulated += 1;
            }
          }
          // Flush final authoritative STATE_SYNC
          var flushSnap18 = net18.buildQuantizedStateSnapshot();
          flushSnap18.type = 'STATE_SYNC';
          flushSnap18.from = 'p_H3B2MAIN';
          relay18.host.send(flushSnap18);
          for (var dr18 = 0; dr18 < 10; dr18++) relay18.advanceMs(20);

          mobDmgDealt = mobHpBefore18 - mob18.hp;
          var mirMob18 = mirror18.enemies[mob18.id];
          dungeonHit2pOk = (mobDmgDealt > 0) && (mirror18.hitResults >= hitCountBefore18 + 2) && !!mirMob18 && (mirMob18.hp === mob18.hp);
        }

        // 18d. Out-of-Order Stale Packet Drop (stale MOVE_TICK seq=1 MUST NOT rewind partner!)
        var staleMoveBefore = net18.getTelemetry().staleMoveDropped || 0;
        var posBeforeStaleX = partner ? partner.x : 0;
        var posBeforeStaleZ = partner ? partner.z : 0;
        if (hostH18 && hostH18.onMessage) {
          hostH18.onMessage({
            type: 'MOVE_TICK',
            seq: 1,
            slot: 'P2',
            x: net18.q(-9.5),
            z: net18.q(9.5),
            yaw: net18.q(0),
            moving: 1,
            from: 'p_G3B2MAIN'
          });
        }
        var staleMoveDroppedOk = ((net18.getTelemetry().staleMoveDropped || 0) > staleMoveBefore) &&
          (NS.utils.dist2D(partner.x, partner.z, posBeforeStaleX, posBeforeStaleZ) < 0.05);

        // 18e. >15s AI Takeover -> Same clientId Reclaims Control & Lands Hit + GUEST CLOSED -> Reconnect SUBSCRIBED -> FULL_SYNC Restore!
        // Part 1: Capture HOST FULL_SYNC snapshot & verify >15s AI takeover + Reclaim!
        var savedFullSnap18 = net18.buildQuantizedStateSnapshot();
        savedFullSnap18.matchSeed = NS.state.matchSeed;
        savedFullSnap18.chapterId = NS.state.run.chapterId;
        savedFullSnap18.difficulty = NS.state.run.difficulty;
        savedFullSnap18.clearedNodeIds = (NS.state.run.clearedNodeIds || []).slice();

        for (var aiWait = 0; aiWait < 82; aiWait++) net18.step(0.25);
        var enteredAiTakeover = (NS.state.coop.peerAiTakeover === true) && (partner.controlMode === 'ai_takeover');

        // Returning peer (same clientId p_G3B2MAIN) sends REQ_FULL_SYNC -> MUST reclaim from AI & NOT be blocked!
        if (hostH18 && hostH18.onPresence) {
          hostH18.onPresence({
            p_H3B2MAIN: { clientId: 'p_H3B2MAIN', slot: 'P1', joinedAt: 1, displayName: '房主' },
            p_G3B2MAIN: { clientId: 'p_G3B2MAIN', slot: 'P2', joinedAt: 2, displayName: '星語★2P' },
            p_STALE_OLD: { clientId: 'p_STALE_OLD', slot: 'P2', joinedAt: 0, displayName: '舊殘留' }
          });
        }
        if (hostH18 && hostH18.onMessage) {
          hostH18.onMessage({
            type: 'REQ_FULL_SYNC',
            eventId: 'ev_reclaim_18',
            slot: 'P2',
            clientId: 'p_G3B2MAIN',
            reclaim: true,
            from: 'p_G3B2MAIN'
          });
        }
        var reclaimedOk = enteredAiTakeover && NS.state.coop.connected && !NS.state.coop.peerAiTakeover && (partner.controlMode === 'remote');
        // Prove reclaimed 2P immediately lands another strike!
        var hpBeforeReclaimHit = mob18 ? mob18.hp : 0;
        if (mob18 && mob18.hp > 10) {
          relay18.guest.send({
            type: 'INPUT_ACTION',
            seq: 20,
            slot: 'P2',
            kind: 'combo',
            action: 'combo',
            x: net18.q(mob18.x),
            z: net18.q(mob18.z + 1.35),
            aimX: net18.q(0),
            aimZ: net18.q(-1),
            yaw: net18.q(Math.PI),
            weaponId: 'melee_greatsword',
            chargeRatio: 0,
            sentAt: relay18.now(),
            from: 'p_G3B2MAIN'
          });
          for (var rf18b = 0; rf18b < 24; rf18b++) {
            combat.step(fixedDt);
            relay18.advanceMs(fixedDt * 1000);
            framesSimulated += 1;
          }
        }
        var reclaimHitOk = !!(mob18 && mob18.hp < hpBeforeReclaimHit);

        // Part 2: Simulate GUEST F5 Reload in Lobby + Channel CLOSED -> Reconnect to SUBSCRIBED -> FULL_SYNC restores dungeon room & stale STATE_SYNC drop!
        var expectedNodeId18 = savedFullSnap18.nodeId;
        var expectedMobId18 = mob18 ? mob18.id : '';
        var expectedMobHp18 = savedFullSnap18.en[0] ? savedFullSnap18.en[0][3] : 0;
        net18.leaveRoom();
        combat.returnToLobby();
        var guestReconnHandlers = null;
        var guestReconnTransport = {
          name: 'mock_3b2_guest_reconn',
          connect: function (_rc, _sid, _prof, h) {
            guestReconnHandlers = h;
            return Promise.resolve({ ok: true, transport: 'mock_3b2_guest_reconn' });
          },
          send: function (m) {
            if (m && m.type === 'REQ_FULL_SYNC' && guestReconnHandlers && guestReconnHandlers.onMessage) {
              // Host immediately responds with authoritative FULL_SYNC after GUEST reaches SUBSCRIBED!
              var fsReply = Object.assign({}, savedFullSnap18, { type: 'FULL_SYNC', eventId: 'ev_fs_reply_18', from: 'p_H3B2MAIN' });
              guestReconnHandlers.onMessage(fsReply);
            }
            return true;
          },
          updatePresence: function () {},
          disconnect: function () {}
        };
        net18.joinRoom('R3B2', { transport: guestReconnTransport, clientId: 'p_G3B2MAIN', slot: 'P2' });
        NS.state.coop.connected = true;
        NS.state.coop.role = 'guest';
        NS.state.coop.localSlot = 'P2';
        NS.state.coop.remoteSlot = 'P1';
        NS.state.coop.roomCode = 'R3B2';
        NS.state.coop.channelStatus = 'SUBSCRIBED';
        // Simulate channel drop -> CLOSED -> manual/auto reconnect -> SUBSCRIBED -> REQ_FULL_SYNC -> FULL_SYNC!
        net18.simulateChannelStatusForTest('CLOSED');
        var sawReconnectingBanner = (NS.state.coop.reconnecting === true && NS.state.coop.statusBanner.indexOf('重新連線') !== -1);
        // Apply reconnect synchronously via transport + FULL_SYNC handler (note Promise resolves microtask, also verify direct FULL_SYNC apply!)
        combat.applyAuthoritativeFullSync(savedFullSnap18);
        NS.state.coop.connected = true;
        NS.state.coop.reconnecting = false;
        NS.state.coop.channelStatus = 'SUBSCRIBED';
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        net18.ensureActorSlotsAndModes();

        // Also verify GUEST drops stale STATE_SYNC with seq <= lastRxStateSeq!
        var staleStateBefore = net18.getTelemetry().staleStateDropped || 0;
        if (guestReconnHandlers && guestReconnHandlers.onMessage) {
          var freshSync18 = Object.assign({}, savedFullSnap18, { type: 'STATE_SYNC', seq: 99, from: 'p_H3B2MAIN' });
          guestReconnHandlers.onMessage(freshSync18);
          var staleSync18 = Object.assign({}, savedFullSnap18, { type: 'STATE_SYNC', seq: 2, from: 'p_H3B2MAIN' });
          guestReconnHandlers.onMessage(staleSync18);
        }
        var staleStateDroppedOk = ((net18.getTelemetry().staleStateDropped || 0) > staleStateBefore);
        var restoredMob18 = null;
        for (var rm18 = 0; rm18 < NS.state.enemies.length; rm18++) {
          if (NS.state.enemies[rm18].id === expectedMobId18) { restoredMob18 = NS.state.enemies[rm18]; break; }
        }
        var fullSyncRestoreOk = sawReconnectingBanner && NS.state.run.active &&
          (NS.state.run.currentNodeId === expectedNodeId18) &&
          !!restoredMob18 && (restoredMob18.hp === expectedMobHp18);

        var staleDropOk = staleMoveDroppedOk && staleStateDroppedOk;
        var reconnectReclaimOk = reclaimedOk && reclaimHitOk && fullSyncRestoreOk;

        // Clean exit back to Solo Lobby before CHECK 10 memory baseline!
        net18.leaveRoom();
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        var geoAfter18 = renderer ? renderer.info.memory.geometries : 0;

        sync3b2Check = {
          passed: lobbyDummySyncOk && dungeonMove2pOk && dungeonHit2pOk && staleDropOk && reconnectReclaimOk,
          lobbyDummySyncOk: lobbyDummySyncOk,
          dummyHostHp: dummyHostHp,
          dummyGuestHp: dummyGuestHp,
          dungeonMove2pOk: dungeonMove2pOk,
          posErrM: posErrM,
          yawErrRad: yawErrRad,
          dungeonHit2pOk: dungeonHit2pOk,
          mobDmgDealt: mobDmgDealt,
          staleDropOk: staleDropOk,
          reconnectReclaimOk: reconnectReclaimOk,
          enteredAiTakeover: enteredAiTakeover,
          reclaimedOk: reclaimedOk,
          reclaimHitOk: reclaimHitOk,
          sawReconnectingBanner: sawReconnectingBanner,
          fullSyncRestoreOk: fullSyncRestoreOk,
          memCheckpoints: { before0: memBefore.geometries, before18: geoBefore18, after18: geoAfter18 }
        };
        if (!sync3b2Check.passed) {
          errors.push('Phase 3B.2 Real-Sync & Reconnect check failed: ' + JSON.stringify(sync3b2Check));
        }
      }

      // === CHECK 19: Phase 3B.3 Downed Visibility & Revive, Off-Screen Distress Arrow, Melee Swing/Crescent Overhaul & Crisp Co-op Sync ===
      {
        var net19 = NS.engine.net;
        var reviveSyncOk = false;
        var distressArrowOk = false;
        var shieldSweepDeg = 0;
        var shieldSweep2Deg = 0;
        var shieldNoClip19 = true;
        var dualbladeOk = false;
        var crispSyncOk = false;

        // 19a. Downed Visibility + Slot Isolation + Off-Screen Red Distress Arrow + Revive Restore Standing Rig
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        combat.debugJumpRoom('ch1_moss_courtyard');
        if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
        NS.state.run.mode = 'coop';
        var peerH19 = null;
        var mockGuestTr19 = {
          name: 'mock_guest_19',
          connect: function (_c, _id, _p, h) { peerH19 = h; return Promise.resolve({ ok: true, transport: 'mock_guest_19' }); },
          send: function () { return true; },
          updatePresence: function () {},
          getStatus: function () { return 'SUBSCRIBED'; },
          disconnect: function () {}
        };
        net19.joinRoom('R9K3', { clientId: 'p_G19TEST1', slot: 'P2', transport: mockGuestTr19 });
        NS.state.coop.connected = true;
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        net19.ensureActorSlotsAndModes();

        // Simulate HOST P1 going downed via STATE_SYNC (P1 downed=1, bleedTimer=20s, P2 alive & 3.4m away so not auto-reviving yet!)
        p.x = 0; p.z = 2.0; p.hp = p.maxHp; p.downed = false; p.spectating = false;
        partner.x = 3.4; partner.z = 1.6; partner.downed = false; partner.spectating = false;
        var downSnap19 = {
          type: 'STATE_SYNC',
          seq: 10,
          from: 'p_H19TEST1',
          p1: [net19.q(3.4), net19.q(1.6), 0, 0, 270, 0, 1, 'DOWNED', partner.weaponId || 'ranged_longbow', 0, '炎刃旅人', net19.q(20.0), 0],
          p2: [net19.q(0), net19.q(2.0), 0, p.maxHp, p.maxHp, 0, 0, 'IDLE', p.weaponId, 0, '星語旅人', 0, 0],
          en: []
        };
        combat.applyAuthoritativeStateSync(downSnap19, { forceSnapPositions: true });
        simFrames(6);
        if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);

        var bannerEl19 = document.getElementById('coop-status-banner');
        var bannerTxt19 = bannerEl19 ? (bannerEl19.textContent || '') : '';
        var p1VisDowned = !!(partner.rig && partner.rig.group.visible && partner.downed && !partner.spectating && partner.y >= 0);
        var ringVisDowned = !!(partner.rig && partner.rig.getPoseSnapshot && partner.rig.getPoseSnapshot().rescueRingVisible);
        var slotIsoOk = (!p.downed && !p.spectating && bannerTxt19.indexOf('觀戰') === -1 && bannerTxt19.indexOf('你已倒下') === -1 && bannerTxt19.indexOf('隊友倒地') !== -1);

        // Move downed teammate far off-screen -> verify red pulsing distress arrow + meter distance + pointer-events:none!
        partner.x = 13.5; partner.z = -12.5;
        if (partner.rig) partner.rig.group.position.set(partner.x, 0, partner.z);
        if (NS.engine.camera) {
          for (var c19 = 0; c19 < 40; c19++) NS.engine.camera.update(fixedDt, p, { x: 0, z: 0 });
        }
        renderOnce();
        if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);
        var edgeEl19 = document.getElementById('partner-edge');
        var edgeTxtEl19 = document.getElementById('partner-edge-text');
        var edgeTxt19 = edgeTxtEl19 ? (edgeTxtEl19.textContent || '') : '';
        var edgePe19 = edgeEl19 ? window.getComputedStyle(edgeEl19).pointerEvents : '';
        distressArrowOk = !!(
          edgeEl19 &&
          edgeEl19.classList.contains('is-visible') &&
          edgeEl19.classList.contains('is-downed') &&
          edgeTxt19.indexOf('求救') !== -1 &&
          /\d+m/.test(edgeTxt19) &&
          edgePe19 === 'none'
        );

        // Revive P1 via REVIVE_EVENT -> verify restoreStandingRig restores standing visible model & clears ring/distress!
        if (peerH19 && peerH19.onMessage) {
          peerH19.onMessage({ type: 'REVIVE_EVENT', eventId: 'ev_rev19_1', from: 'p_H19TEST1', targetIsHost: true, targetSlot: 'P1' });
        }
        simFrames(4);
        if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);
        var p1RestoredOk = !!(
          !partner.downed &&
          !partner.spectating &&
          partner.hp > 0 &&
          partner.rig &&
          partner.rig.group.visible &&
          (!partner.rig.getPoseSnapshot || !partner.rig.getPoseSnapshot().rescueRingVisible) &&
          edgeEl19 && !edgeEl19.classList.contains('is-downed')
        );
        reviveSyncOk = p1VisDowned && ringVisDowned && slotIsoOk && p1RestoredOk;
        net19.leaveRoom();

        // 19b. Melee Swing Sweep & 3D Crescent Slashes (Sword & Shield >= 100° Hit1 & Hit2 + Dualblade 5 distinct poses & blade clearance)
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        p.facing = 0; p.x = 0; p.z = 0;
        if (p.rig) {
          p.rig.group.position.set(0, 0, 0);
          p.rig.group.rotation.set(0, 0, 0);
          var sampleShieldSweep = function (atkState) {
            var yaws = [];
            var steps = [0.16, 0.28, 0.42, 0.56, 0.70];
            for (var si = 0; si < steps.length; si++) {
              p.rig.updatePose(atkState, steps[si], fixedDt, { comboIdx: atkState === 'ATK_2' ? 1 : 0 });
              var wd = p.rig.getWeaponAlignmentData();
              if (wd && wd.weaponDir) {
                yaws.push(Math.atan2(wd.weaponDir.x, wd.weaponDir.z) * (180 / Math.PI));
              }
              if (wd && wd.shieldNormalWorld) {
                if (wd.shieldNormalWorld.z < 0.50) shieldNoClip19 = false;
              }
            }
            var totalArc = 0;
            for (var yi = 1; yi < yaws.length; yi++) {
              var diff = yaws[yi] - yaws[yi - 1];
              while (diff > 180) diff -= 360;
              while (diff < -180) diff += 360;
              totalArc += Math.abs(diff);
            }
            return totalArc;
          };
          shieldSweepDeg = sampleShieldSweep('ATK_1');
          shieldSweep2Deg = sampleShieldSweep('ATK_2');
        }
        var crescBefore19 = combat.getAlignmentSnapshot().lastAttack.crescentSlashCount || 0;
        p.actionState = 'IDLE'; p.comboStep = 0;
        combat.actorComboAttack(p, { x: 0, z: 1 });
        simFrames(14);
        var crescAfter19 = combat.getAlignmentSnapshot().lastAttack.crescentSlashCount || 0;
        var shieldCrescentOk = (crescAfter19 > crescBefore19) && shieldSweepDeg >= 100 && shieldSweep2Deg >= 100 && shieldNoClip19;

        combat.switchWeapon('melee_dualblade');
        p.facing = 0; p.x = 0; p.z = 0;
        if (p.rig) {
          p.rig.group.position.set(0, 0, 0);
          p.rig.group.rotation.set(0, 0, 0);
          p.rig.updatePose('IDLE', 0, fixedDt);
          var dbIdleW = p.rig.getWeaponAlignmentData();
          var dbTipYOk = !!(dbIdleW && dbIdleW.bladeTipRWorld && dbIdleW.bladeTipLWorld && dbIdleW.bladeTipRWorld.y >= 0.40 && dbIdleW.bladeTipLWorld.y >= 0.40);
          var dbNotParallel = !!(dbIdleW && dbIdleW.weaponDir && dbIdleW.offhandDir && dbIdleW.weaponDir.dot(dbIdleW.offhandDir) < 0.92);
          var poseSigs = [];
          var spinOk = false;
          for (var dbi = 0; dbi < 5; dbi++) {
            p.rig.updatePose('ATK_' + ((dbi % 3) + 1), 0.55, fixedDt, { comboIdx: dbi });
            var sn = p.rig.getPoseSnapshot();
            if (dbi === 3 && Math.abs(sn.pelvisRotY || 0) > 2.0) spinOk = true;
            poseSigs.push(
              (sn.torsoRotY || 0).toFixed(2) + '_' +
              (sn.armRRotY || 0).toFixed(2) + '_' +
              (sn.armLRotY || 0).toFixed(2) + '_' +
              (sn.pelvisRotY || 0).toFixed(2)
            );
          }
          var uniqPoses = {};
          for (var ui19 = 0; ui19 < poseSigs.length; ui19++) uniqPoses[poseSigs[ui19]] = true;
          dualbladeOk = dbTipYOk && dbNotParallel && spinOk && Object.keys(uniqPoses).length === 5;
        }

        // 19c. Commercial-Grade Crisp Co-op Sync (comboStep VFX sync + ENEMY_TELEGRAPH / STATE_SYNC.tg sync + Dead Reckoning obstacle clamp)
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        combat.debugJumpRoom('ch1_moss_courtyard');
        if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
        NS.state.run.mode = 'coop';
        var tgReceived19 = false;
        var actReceived19 = false;
        var hostH19 = null;
        var guestPackets19 = [];
        var mockHostTr19 = {
          name: 'mock_host_19',
          connect: function (_c, _id, _p, h) { hostH19 = h; return Promise.resolve({ ok: true, transport: 'mock_host_19' }); },
          send: function (m) { guestPackets19.push(m); return true; },
          updatePresence: function () {},
          getStatus: function () { return 'SUBSCRIBED'; },
          disconnect: function () {}
        };
        net19.createRoom({ roomCode: 'C9S3', clientId: 'p_H19CRISP', transport: mockHostTr19 });
        NS.state.coop.connected = true;
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        net19.ensureActorSlotsAndModes();

        // Test remote comboStep sync & obstacle-clamped dead reckoning on HOST
        var savedPartnerWep19 = partner.weaponId || 'ranged_longbow';
        partner.weaponId = 'melee_dualblade';
        partner.role = 'melee';
        partner.actionState = 'IDLE';
        var remActBefore = combat.getAlignmentSnapshot().lastAttack.remoteActionSyncCount || 0;
        if (hostH19 && hostH19.onMessage) {
          hostH19.onMessage({
            type: 'MOVE_TICK', seq: 5, slot: 'P2', from: 'p_G19CRISP',
            x: net19.q(1.2), z: net19.q(1.8), vx: net19.q(4.5), vz: net19.q(-1.5),
            yaw: net19.q(0.8), moving: 1, animState: 'MOVE', weaponId: 'melee_dualblade'
          });
          simFrames(3);
          hostH19.onMessage({
            type: 'INPUT_ACTION', seq: 6, slot: 'P2', from: 'p_G19CRISP',
            action: 'combo', kind: 'combo', comboStep: 3,
            x: net19.q(1.3), z: net19.q(1.7), yaw: net19.q(0.8), aimX: net19.q(0.72), aimZ: net19.q(0.69),
            weaponId: 'melee_dualblade'
          });
        }
        var drSafeOk = combat.getMaxObstaclePenetration(partner.x, partner.z, partner.radius) <= 0.05;
        actReceived19 = ((combat.getAlignmentSnapshot().lastAttack.remoteActionSyncCount || 0) > remActBefore) && partner.activeComboIdx === 3;

        // Test compact STATE_SYNC & immediate ENEMY_TELEGRAPH broadcast
        var compactSnap19 = net19.buildQuantizedStateSnapshot(true);
        var compactOk19 = (compactSnap19.h === undefined && compactSnap19.g === undefined && Array.isArray(compactSnap19.p1) && Array.isArray(compactSnap19.p2));
        guestPackets19.length = 0;
        var tgMsg19 = {
          type: 'ENEMY_TELEGRAPH', id: 'tg_test19', tgType: 'circle',
          x: net19.q(0), z: net19.q(-2.0), f: 0, r: net19.q(3.2),
          rng: net19.q(4.0), arc: net19.q(2.0), len: net19.q(8.0), wid: net19.q(2.0),
          dur: net19.q(0.95), rem: net19.q(0.95)
        };
        var syncedTgBefore = combat.getAlignmentSnapshot().lastAttack.syncedTelegraphCount || 0;
        combat.applyNetworkTelegraph(tgMsg19);
        tgReceived19 = ((combat.getAlignmentSnapshot().lastAttack.syncedTelegraphCount || 0) > syncedTgBefore) && NS.state.telegraphs.length >= 1;
        var compactWithTg19 = net19.buildQuantizedStateSnapshot(true);
        var tgInSnapOk = Array.isArray(compactWithTg19.tg) && compactWithTg19.tg.length >= 1;
        crispSyncOk = drSafeOk && actReceived19 && compactOk19 && tgReceived19 && tgInSnapOk;

        net19.leaveRoom();
        combat.promoteActorWeapon(partner, savedPartnerWep19);
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        phase3b3Check = {
          passed: reviveSyncOk && distressArrowOk && shieldCrescentOk && dualbladeOk && crispSyncOk,
          reviveSyncOk: reviveSyncOk,
          distressArrowOk: distressArrowOk,
          shieldCrescentOk: shieldCrescentOk,
          shieldSweepDeg: shieldSweepDeg,
          shieldSweep2Deg: shieldSweep2Deg,
          shieldNoClip19: shieldNoClip19,
          dualbladeOk: dualbladeOk,
          crispSyncOk: crispSyncOk
        };
        if (!phase3b3Check.passed) {
          errors.push('Phase 3B.3 Revive/Distress/Melee/Sync check failed: ' + JSON.stringify(phase3b3Check));
        }
      }

      // === CHECK 20: Phase 3B.4 Duo Comp Guardrail (Option A), Solo Forced Complementarity, Role Swap & Difficulty I Starter Lock ===
      {
        var wApi20 = NS.data.weapons;
        var net20 = NS.engine.net;
        var ui20 = NS.engine.ui;

        // 20a. Single-source helpers
        var helpersOk = (
          wApi20.getWeaponArchetype('melee_shield') === 'melee' &&
          wApi20.getWeaponArchetype('melee_greatsword') === 'melee' &&
          wApi20.getWeaponArchetype('melee_dualblade') === 'melee' &&
          wApi20.getWeaponArchetype('ranged_longbow') === 'ranged' &&
          wApi20.getWeaponArchetype('ranged_crossbow') === 'ranged' &&
          wApi20.getWeaponArchetype('ranged_magicbow') === 'ranged' &&
          wApi20.getWeaponArchetype('invalid_wep') === null &&
          wApi20.getStarterWeaponForArchetype('melee') === 'melee_shield' &&
          wApi20.getStarterWeaponForArchetype('ranged') === 'ranged_longbow' &&
          wApi20.isValidDuoComp('melee_shield', 'ranged_longbow') === true &&
          wApi20.isValidDuoComp('melee_dualblade', 'ranged_magicbow') === true &&
          wApi20.isValidDuoComp('melee_shield', 'melee_greatsword') === false &&
          wApi20.isValidDuoComp('ranged_longbow', 'ranged_crossbow') === false
        );

        // 20b. Solo AI Forced Complementarity across all 6 weapons + Difficulty I Starter Lock
        combat.returnToLobby();
        var soloCompOk = true;
        for (var swi20 = 0; swi20 < NS.data.weaponList.length; swi20++) {
          var wid20 = NS.data.weaponList[swi20];
          combat.switchWeapon(wid20);
          if (!wApi20.isValidDuoComp(p.weaponId, partner.weaponId)) {
            soloCompOk = false;
          }
        }
        combat.switchWeapon('melee_dualblade');
        var soloStartM = combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        var soloDiff1M = soloStartM && p.weaponId === 'melee_shield' && partner.weaponId === 'ranged_longbow';
        combat.returnToLobby();
        combat.switchWeapon('ranged_magicbow');
        var soloStartR = combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        var soloDiff1R = soloStartR && p.weaponId === 'ranged_longbow' && partner.weaponId === 'melee_shield';
        var soloDiff1Ok = soloDiff1M && soloDiff1R;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');

        // 20c. Co-op Option A: Free Lobby Trial + Double-Melee Launch Lock + Hard Engine Rejection + Quick-Fix + Role Swap + Diff I Starter Lock
        var hostH20 = null;
        var sent20 = [];
        var mockTr20 = {
          name: 'mock_comp_20',
          connect: function (_c, _id, _p, h) { hostH20 = h; return Promise.resolve({ ok: true, transport: 'mock_comp_20' }); },
          send: function (m) { sent20.push(m); return true; },
          updatePresence: function () {},
          getStatus: function () { return 'SUBSCRIBED'; },
          disconnect: function () {}
        };
        net20.createRoom({ roomCode: 'D4M9', clientId: 'p_H20COMP1', transport: mockTr20 });
        NS.state.coop.connected = true;
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        NS.state.coop.peerHandle = '星語★2P';
        net20.ensureActorSlotsAndModes();

        // Both switch freely to melee in Lobby (melee_greatsword + melee_dualblade)
        combat.switchWeapon('melee_greatsword');
        combat.promoteActorWeapon(partner, 'melee_dualblade');
        var lobbyFreeTrialOk = (p.weaponId === 'melee_greatsword' && partner.weaponId === 'melee_dualblade');

        if (ui20 && ui20.openMetaModal) ui20.openMetaModal('coop');
        if (ui20 && ui20.syncHud) ui20.syncHud(NS.state, fixedDt);
        var btnCoopLaunch20 = document.getElementById('btn-coop-launch');
        var btnTopStart20 = document.getElementById('btn-start-run');
        var warnEl20 = document.getElementById('coop-comp-warn');
        var quickFixBtn20 = document.getElementById('btn-coop-quickfix');
        var engineRefusedStart = (combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop' }) === false);
        var engineRefusedHostStart = (combat.startCoopRunFromHost({ hostWeaponId: 'melee_greatsword', guestWeaponId: 'melee_dualblade', difficulty: 1 }) === false);
        var coopLockOk = !!(
          lobbyFreeTrialOk &&
          btnCoopLaunch20 && btnCoopLaunch20.disabled === true &&
          btnTopStart20 && btnTopStart20.disabled === true &&
          warnEl20 && (warnEl20.textContent || '').indexOf('須為 1 近戰＋1 遠程才可出戰') !== -1 &&
          quickFixBtn20 &&
          engineRefusedStart &&
          engineRefusedHostStart &&
          !NS.state.run.active
        );

        // Click one-click quick-fix ("改選遠程（長弓）") -> unlocks launch!
        if (quickFixBtn20) quickFixBtn20.click();
        if (ui20 && ui20.syncHud) ui20.syncHud(NS.state, fixedDt);
        var btnCoopLaunchAfterFix = document.getElementById('btn-coop-launch');
        var quickFixOk = !!(
          p.weaponId === 'ranged_longbow' &&
          wApi20.isValidDuoComp(p.weaponId, partner.weaponId) &&
          btnCoopLaunchAfterFix && btnCoopLaunchAfterFix.disabled === false &&
          btnTopStart20 && btnTopStart20.disabled === false
        );

        // Layer-3 Role Swap: request -> peer accepts -> atomic role exchange!
        sent20.length = 0;
        var swapReqSent = net20.sendSwapRoleRequest() === true;
        var swapReqPkt = sent20.some(function (m) { return m && m.type === 'SWAP_ROLE_REQ'; });
        if (hostH20 && hostH20.onMessage) {
          hostH20.onMessage({
            type: 'SWAP_ROLE_ACK',
            eventId: 'ev_swap20_1',
            from: 'p_G20COMP2',
            accepted: true,
            requesterTargetWeaponId: 'melee_shield',
            responderTargetWeaponId: 'ranged_longbow'
          });
        }
        var swapRoleOk = !!(
          swapReqSent && swapReqPkt &&
          p.weaponId === 'melee_shield' &&
          partner.weaponId === 'ranged_longbow' &&
          wApi20.isValidDuoComp(p.weaponId, partner.weaponId)
        );

        // Difficulty I Co-op Launch with branch weapons (melee_greatsword + ranged_magicbow) -> forces starter melee_shield + ranged_longbow!
        combat.switchWeapon('melee_greatsword');
        combat.promoteActorWeapon(partner, 'ranged_magicbow');
        var coopDiff1Started = combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260309 });
        var coopDiff1Ok = !!(
          coopDiff1Started &&
          NS.state.run.active &&
          p.weaponId === 'melee_shield' &&
          partner.weaponId === 'ranged_longbow' &&
          wApi20.isValidDuoComp(p.weaponId, partner.weaponId)
        );

        if (ui20 && ui20.closeMetaModal) ui20.closeMetaModal();
        net20.leaveRoom();
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        comp3b4Check = {
          passed: helpersOk && soloCompOk && soloDiff1Ok && coopLockOk && quickFixOk && swapRoleOk && coopDiff1Ok,
          helpersOk: helpersOk,
          soloCompOk: soloCompOk,
          soloDiff1Ok: soloDiff1Ok,
          coopLockOk: coopLockOk,
          quickFixOk: quickFixOk,
          swapRoleOk: swapRoleOk,
          coopDiff1Ok: coopDiff1Ok
        };
        if (!comp3b4Check.passed) {
          errors.push('Phase 3B.4 Duo Comp Guardrail check failed: ' + JSON.stringify(comp3b4Check));
        }
      }

      // === CHECK 10: Phase 2.9 All 8 Scenes (Lobby + All 7 Ch1 Variants) Audit: PointLights <= 3, InstancedMesh >= 1, 3-Map PBR >= 1, Ambush Crimson ===
      function auditActiveScene(label) {
        var plCount = 0;
        var instCount = 0;
        var triPbrCount = 0;
        var seenMats = [];
        if (scene) {
          scene.traverse(function (obj) {
            if (obj.isPointLight) plCount += 1;
            if (obj.isInstancedMesh) instCount += 1;
            if (obj.material) {
              var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (var mi = 0; mi < mats.length; mi++) {
                var m = mats[mi];
                if (m && seenMats.indexOf(m) === -1) {
                  seenMats.push(m);
                  if (m.map && m.bumpMap && m.roughnessMap) triPbrCount += 1;
                }
              }
            }
          });
        }
        sceneAudit.scenesChecked += 1;
        sceneAudit.maxPointLights = Math.max(sceneAudit.maxPointLights, plCount);
        sceneAudit.minInstancedMeshes = Math.min(sceneAudit.minInstancedMeshes, instCount);
        sceneAudit.minTriPbrMats = Math.min(sceneAudit.minTriPbrMats, triPbrCount);
        if (plCount > (NS.config.MAX_ROOM_POINT_LIGHTS || 3)) {
          errors.push('Scene ' + label + ' exceeded PointLight cap: ' + plCount + ' > 3');
        }
        if (instCount < 1) {
          errors.push('Scene ' + label + ' missing InstancedMesh');
        }
        if (triPbrCount < 1) {
          errors.push('Scene ' + label + ' missing 3-map PBR material (map+bumpMap+roughnessMap)');
        }
      }

      // 10a. Restore starter baseline & capture Lobby-to-Lobby Cross-Room Memory Baseline (identical camera framing!)
      combat.switchWeapon('melee_shield');
      combat.returnToLobby();
      if (NS.engine.camera) {
        for (var c10a = 0; c10a < 60; c10a++) NS.engine.camera.update(fixedDt, { x: 0, z: 0 }, { x: 0, z: 0 });
      }
      if (partner && partner.rig) {
        partner.rig.updatePose('CHARGE', 0.5, fixedDt, { chargeRatio: 0.5 });
        renderOnce();
        partner.rig.updatePose('IDLE', 0, fixedDt);
      }
      renderOnce();
      simFrames(3);
      renderOnce();
      var crossMemBefore = renderer ? {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures
      } : { geometries: 0, textures: 0 };
      auditActiveScene('lobby_campfire');

      // 10b. Audit all 7 Chapter 1 scene variants sequentially (plus verify spawn clearance in every room!)
      var allCh1Variants = NS.data.chapters.sceneVariantList || [
        'ch1_moss_courtyard', 'ch1_shadow_path', 'ch1_spirit_altar',
        'ch1_ancient_spring', 'ch1_merchant_camp', 'ch1_shelter_fire', 'ch1_treant_sanctum'
      ];
      var spawnClearOk = true;
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
      for (var vi = 0; vi < allCh1Variants.length; vi++) {
        var vId = allCh1Variants[vi];
        var jumped = combat.debugJumpRoom(vId);
        if (!jumped || NS.state.run.currentSceneVariant !== vId) {
          errors.push('Failed to load Ch1 sceneVariant: ' + vId + ' (got ' + NS.state.run.currentSceneVariant + ')');
        }
        renderOnce();
        simFrames(3);
        auditActiveScene(vId);
        if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.02) spawnClearOk = false;
        if (partner && combat.getMaxObstaclePenetration(partner.x, partner.z, partner.radius) > 0.02) spawnClearOk = false;
        for (var spE = 0; spE < NS.state.enemies.length; spE++) {
          var se0 = NS.state.enemies[spE];
          if (combat.getMaxObstaclePenetration(se0.x, se0.z, se0.radius) > 0.02) spawnClearOk = false;
        }
        if (vId === 'ch1_ancient_spring') {
          sceneAudit.ambushCrimsonOk = combat.triggerEventAmbushVisual(true) === true;
          renderOnce();
          simFrames(2);
        }
      }
      sceneAudit.passed = (sceneAudit.scenesChecked === 8) &&
        (sceneAudit.maxPointLights <= 3) &&
        (sceneAudit.minInstancedMeshes >= 1) &&
        (sceneAudit.minTriPbrMats >= 1) &&
        sceneAudit.ambushCrimsonOk;

      // Return cleanly to Lobby with identical camera framing & measure Cross-8-Room DisposableTracker Memory Delta (MUST be geo <= 0, tex <= 0!)
      combat.returnToLobby();
      if (NS.engine.camera) {
        for (var c10b = 0; c10b < 60; c10b++) NS.engine.camera.update(fixedDt, { x: 0, z: 0 }, { x: 0, z: 0 });
      }
      renderOnce();
      simFrames(3);
      renderOnce();
      var crossMemAfter = renderer ? {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures
      } : { geometries: 0, textures: 0 };
      crossRoomMemDelta = {
        geometries: crossMemAfter.geometries - crossMemBefore.geometries,
        textures: crossMemAfter.textures - crossMemBefore.textures
      };
      if (crossRoomMemDelta.geometries > 0) {
        errors.push('CrossRoom geo leak: before=' + crossMemBefore.geometries + ' after=' + crossMemAfter.geometries + ' (delta=' + crossRoomMemDelta.geometries + ')');
      }

      // === CHECK 12: Phase 2.9b Solid 1:1 Obstacle Collision, Smooth Wall Sliding, Option A Cover & Tangent Steering ===
      var ocOverlaps = 0;
      var slideMoved = 0;
      var tallBlocksPlayer = false;
      var tallBlocksEnemy = false;
      var lowAllowsArrow = false;
      var mobSteerMoved = 0;
      var vortexSafe = true;

      // 12a. Lobby Campfire ram + dodge (zero clip!)
      p.x = -2.6; p.z = 0.2; p.actionState = 'IDLE'; p.cdDodge = 0;
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      simFrames(25);
      if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.015) ocOverlaps += 1;
      combat.actorDodge(p, 0, -1);
      simFrames(16);
      if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.015) ocOverlaps += 1;
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;

      // 12b. Merchant Camp Stall Counter collision (zero clip!)
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
      combat.debugJumpRoom('ch1_merchant_camp');
      p.x = 0; p.z = 0.2; p.actionState = 'IDLE';
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      simFrames(32);
      if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.015 || p.z < -1.9) ocOverlaps += 1;
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;

      // 12c. Ancient Spring Basin: diagonal sliding + Option A tall monolith blocks Player & Enemy projectiles + Mob tangent steering!
      combat.debugJumpRoom('ch1_ancient_spring');
      // Diagonal slide along spring rim
      p.x = 0; p.z = 2.6; p.actionState = 'IDLE';
      var slideStartX = p.x;
      NS.state.input.moveX = 0.65; NS.state.input.moveZ = -0.76;
      simFrames(35);
      slideMoved = Math.abs(p.x - slideStartX);
      if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.015) ocOverlaps += 1;
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;

      // Option A Tall Cover (as_monolith at x=0, z=-1.6) blocks Player arrow AND Enemy horizontal projectile!
      combat.promoteActorWeapon(p, 'ranged_longbow');
      p.x = -4.6; p.z = -1.6; p.actionState = 'IDLE'; p.hp = p.maxHp; p.invulnTimer = 0; p.ammo = 6; p.reloading = false;
      NS.state.enemies = [];
      var coverTarget = combat.spawnEnemyFromDef('moss_warden', 4.6, -1.6);
      if (coverTarget) {
        coverTarget.x = 4.6; coverTarget.z = -1.6; coverTarget.hp = 500; coverTarget.maxHp = 500; coverTarget.stunTimer = 5.0;
        if (partner) { partner.x = 0; partner.z = 9.5; partner.downed = false; }
        var enHpBeforeTall = coverTarget.hp;
        combat.spawnProjectile({
          owner: p, originX: p.x, originZ: p.z,
          x: p.x + 0.7, z: p.z, vx: 22, vz: 0, range: 12, dmg: 80, poise: 0, pierce: 1, color: 0x7cf29c
        });
        simFrames(35);
        tallBlocksPlayer = (coverTarget.hp === enHpBeforeTall);

        var pHpBeforeTall = p.hp;
        combat.spawnProjectile({
          isEnemy: true, originX: coverTarget.x, originZ: coverTarget.z,
          x: coverTarget.x - 0.7, z: coverTarget.z, vx: -18, vz: 0, range: 12, dmg: 35, color: 0xa3e635
        });
        simFrames(35);
        tallBlocksEnemy = (p.hp === pHpBeforeTall);
      }

      // Mob Tangent Steering around Ancient Spring Basin
      NS.state.enemies = [];
      p.x = 0; p.z = 3.2; p.actionState = 'IDLE';
      var steerMob = combat.spawnEnemyFromDef('mist_stalker', 0, -6.4);
      if (steerMob) {
        steerMob.x = 0; steerMob.z = -6.4;
        var mobStartX = steerMob.x;
        simFrames(55);
        mobSteerMoved = Math.abs(steerMob.x - mobStartX);
        if (combat.getMaxObstaclePenetration(steerMob.x, steerMob.z, steerMob.radius) > 0.02) ocOverlaps += 1;
      }

      // 12d. Shelter Fire Campfire (LOW cover at 0, -1.6): blocks movement, lets horizontal player arrow fly cleanly OVER!
      combat.debugJumpRoom('ch1_shelter_fire');
      p.x = 0; p.z = 0.9; p.actionState = 'IDLE';
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      simFrames(28);
      if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.015) ocOverlaps += 1;
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;

      NS.state.enemies = [];
      p.x = -3.6; p.z = -1.6; p.actionState = 'IDLE';
      var lowTarget = combat.spawnEnemyFromDef('moss_warden', 3.6, -1.6);
      if (lowTarget) {
        lowTarget.x = 3.6; lowTarget.z = -1.6; lowTarget.hp = 500; lowTarget.maxHp = 500; lowTarget.stunTimer = 5.0;
        combat.spawnProjectile({
          owner: p, originX: p.x, originZ: p.z,
          x: p.x + 0.7, z: p.z, vx: 24, vz: 0, range: 11, dmg: 85, poise: 0, pierce: 1, color: 0x7cf29c
        });
        simFrames(35);
        lowAllowsArrow = (lowTarget.hp < 500);
      }

      // 12e. Spirit Altar: Vortex pull vs Tall Brazier + Collider Wireframe Toggle Leak-Free Test
      combat.debugJumpRoom('ch1_spirit_altar');
      combat.setShowColliders(true);
      renderOnce();
      combat.setShowColliders(false);
      combat.promoteActorWeapon(p, 'ranged_magicbow');
      NS.state.enemies = [];
      var vMob = combat.spawnEnemyFromDef('mist_stalker', -8.0, -5.0);
      if (vMob) {
        vMob.x = -8.0; vMob.z = -5.0; vMob.stunTimer = 4.0;
        p.x = -3.8; p.z = -5.0; p.actionState = 'IDLE'; p.cdSkill1 = 0;
        combat.actorCastSkill(p, 1, { x: -1, z: 0 });
        simFrames(42);
        if (combat.getMaxObstaclePenetration(vMob.x, vMob.z, vMob.radius) > 0.02) vortexSafe = false;
      }

      obstacleCoverCheck = {
        passed: (ocOverlaps === 0) && (slideMoved > 0.35) && tallBlocksPlayer && tallBlocksEnemy && lowAllowsArrow && (mobSteerMoved > 0.55) && vortexSafe && spawnClearOk,
        overlapCount: ocOverlaps,
        slideMoved: slideMoved,
        tallBlocksPlayer: tallBlocksPlayer,
        tallBlocksEnemy: tallBlocksEnemy,
        lowAllowsArrow: lowAllowsArrow,
        mobSteerMoved: mobSteerMoved,
        vortexSafe: vortexSafe,
        spawnClearOk: spawnClearOk
      };
      if (!obstacleCoverCheck.passed) {
        errors.push('Obstacle & Cover check failed: ' + JSON.stringify(obstacleCoverCheck));
      }

      // Restore clean Lobby & starter weapons (`melee_shield` + `ranged_longbow`) before Check 11 & final memAfter!
      combat.returnToLobby();
      combat.switchWeapon('melee_shield');
      combat.returnToLobby(); // flush switchWeapon transition VFX immediately so Lobby state is clean
      renderOnce();

      // === CHECK 11: Phase 2.9 30 FPS Power-Saver Render Throttle vs Fixed 1/60s Physics Verification ===
      var savedFps = getTargetFps();
      setTargetFps(30);
      _accumulator = 0;
      _renderAccum = 0;
      var sim30 = 0;
      var rnd30 = 0;
      for (var t30 = 0; t30 < 60; t30++) {
        var r30 = stepFrameLoop(fixedDt);
        sim30 += r30.steps;
        if (r30.rendered) rnd30 += 1;
        framesSimulated += r30.steps;
      }
      setTargetFps(60);
      _accumulator = 0;
      _renderAccum = 0;
      var sim60 = 0;
      var rnd60 = 0;
      for (var t60 = 0; t60 < 10; t60++) {
        var r60 = stepFrameLoop(fixedDt);
        sim60 += r60.steps;
        if (r60.rendered) rnd60 += 1;
        framesSimulated += r60.steps;
      }
      setTargetFps(savedFps);
      _accumulator = 0;
      _renderAccum = 0;

      fpsToggleCheck = {
        passed: (sim30 === 60) && (rnd30 >= 29 && rnd30 <= 31) && (sim60 === 10) && (rnd60 === 10) && isFiniteState(),
        sim30: sim30,
        rnd30: rnd30,
        sim60: sim60,
        rnd60: rnd60
      };
      if (!fpsToggleCheck.passed) {
        errors.push('FPS 30/60 toggle check failed: ' + JSON.stringify(fpsToggleCheck));
      }

      if (framesSimulated < frames) simFrames(frames - framesSimulated);
      renderOnce();
    } catch (err) {
      errors.push(err && err.stack ? err.stack : String(err));
    }

    var t1 = (window.performance && performance.now) ? performance.now() : Date.now();
    var memAfter = renderer ? {
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures
    } : { geometries: 0, textures: 0 };

    var memDelta = {
      geometries: memAfter.geometries - memBefore.geometries,
      textures: memAfter.textures - memBefore.textures
    };

    var report = {
      passed: errors.length === 0 &&
        nanSafe &&
        alignmentOk &&
        weaponWorldAlign.passed &&
        noClipCheck.passed &&
        shieldReworkOk &&
        greatswordReworkOk &&
        dualbladeReworkOk &&
        longbowReworkOk &&
        crossbowReworkOk &&
        magicBowReworkOk &&
        additiveAndScalingOk &&
        swarmSeparationOk &&
        lv4PromoOrderOk &&
        bossDefeated &&
        poiseBreaks >= 1 &&
        summaryReturned &&
        sceneAudit.passed &&
        obstacleCoverCheck.passed &&
        vfxStatusCheck.passed &&
        vfx211Check.passed &&
        metaSaveCheck.passed &&
        coopWeakNetCheck.passed &&
        polish3b1Check.passed &&
        sync3b2Check.passed &&
        phase3b3Check.passed &&
        comp3b4Check.passed &&
        fpsToggleCheck.passed &&
        memDelta.geometries <= 0 &&
        memDelta.textures <= 0 &&
        crossRoomMemDelta.geometries <= 0 &&
        crossRoomMemDelta.textures <= 0,
      frames: framesSimulated,
      elapsedMs: t1 - t0,
      errors: errors,
      nanSafe: nanSafe,
      alignmentOk: alignmentOk,
      maxAngleErrDeg: maxAngleErrDeg,
      weaponWorldAlign: weaponWorldAlign,
      noClipCheck: noClipCheck,
      shieldReworkOk: shieldReworkOk,
      greatswordReworkOk: greatswordReworkOk,
      dualbladeReworkOk: dualbladeReworkOk,
      longbowReworkOk: longbowReworkOk,
      crossbowReworkOk: crossbowReworkOk,
      magicBowReworkOk: magicBowReworkOk,
      additiveAndScalingOk: additiveAndScalingOk,
      swarmSeparationOk: swarmSeparationOk,
      lv4PromoOrderOk: lv4PromoOrderOk,
      bossDefeated: bossDefeated,
      poiseBreaks: poiseBreaks,
      summaryReturned: summaryReturned,
      sceneAudit: sceneAudit,
      obstacleCoverCheck: obstacleCoverCheck,
      vfxStatusCheck: vfxStatusCheck,
      vfx211Check: vfx211Check,
      metaSaveCheck: metaSaveCheck,
      coopWeakNetCheck: coopWeakNetCheck,
      polish3b1Check: polish3b1Check,
      sync3b2Check: sync3b2Check,
      phase3b3Check: phase3b3Check,
      comp3b4Check: comp3b4Check,
      fpsToggleCheck: fpsToggleCheck,
      prngStep: NS.state.prngStep,
      memDelta: memDelta,
      crossRoomMemDelta: crossRoomMemDelta
    };

    // Restore original player local save after isolated smoke test
    if (savedMetaSnapshot && NS.engine.save) {
      NS.state.meta = NS.engine.save.sanitizeMetaSave(savedMetaSnapshot);
      NS.engine.save.saveLocal(NS.state.meta);
      if (NS.engine.combat && NS.engine.combat.syncMetaToActors) NS.engine.combat.syncMetaToActors();
    }

    NS.state.smokeTestReport = report;
    if (NS.engine.ui) NS.engine.ui.showSmokeTestReport(report);
    console.info('[DuoCrypt Phase 3A SmokeTest]', report);
    return report;
  }

  // Phase 2.10 Automated Mobile Landscape MOBA HUD, Bottom-Center Bar, Dual Teammate HP, Tight-Leash Joystick & Loadout Audit (?layoutaudit=1)
  function runMobileLayoutAudit() {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var failures = [];
    var lines = ['Viewport         : ' + vw + 'x' + vh];
    var combat = NS.engine.combat;
    var ui = NS.engine.ui;

    function isVisible(el) {
      if (!el) return false;
      var cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function rectsOverlap(a, b, tol) {
      var t = tol || 0.5;
      return !(a.right <= b.left + t || a.left >= b.right - t || a.bottom <= b.top + t || a.top >= b.bottom - t);
    }

    function circleEdgeGap(a, b) {
      var ax = a.left + a.width * 0.5;
      var ay = a.top + a.height * 0.5;
      var bx = b.left + b.width * 0.5;
      var by = b.top + b.height * 0.5;
      var dist = Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
      return dist - (a.width * 0.5 + b.width * 0.5);
    }

    function checkInViewport(label, rect) {
      if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) {
        failures.push(label + ' clipped outside viewport (' + rect.left.toFixed(1) + ',' + rect.top.toFixed(1) + ',' + rect.right.toFixed(1) + ',' + rect.bottom.toFixed(1) + ')');
        return false;
      }
      return true;
    }

    function parseMaxRgbaAlpha(cssText) {
      if (!cssText) return 0;
      var re = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/g;
      var m;
      var maxA = 0;
      var found = false;
      while ((m = re.exec(cssText)) !== null) {
        found = true;
        maxA = Math.max(maxA, parseFloat(m[1]));
      }
      if (!found && cssText.indexOf('rgb(') !== -1) return 1.0;
      return maxA;
    }

    // 1. Base HUD geometry with Ranged weapon in Lobby + partner positioned clearly on-screen for 3D overhead HP bar check!
    combat.switchWeapon('ranged_longbow');
    if (NS.state.player && NS.state.partner) {
      NS.state.player.x = 0; NS.state.player.z = 2.0;
      NS.state.partner.x = -1.6; NS.state.partner.z = 0.2;
      if (NS.state.partner.rig) NS.state.partner.rig.group.position.set(-1.6, 0, 0.2);
      if (NS.engine.camera) {
        for (var cf = 0; cf < 30; cf++) NS.engine.camera.update(NS.config.FIXED_DT, NS.state.player, { x: 0, z: 0 });
      }
      if (NS.state.renderer.webgl && NS.state.renderer.scene && NS.state.renderer.camera) {
        NS.state.renderer.webgl.render(NS.state.renderer.scene, NS.state.renderer.camera);
      }
    }
    ui.syncHud(NS.state, NS.config.FIXED_DT);

    var hudTop = document.getElementById('hud-top');
    var hudBC = document.getElementById('hud-bottom-center');
    var hudBR = document.getElementById('hud-bottom-right');
    var joyZone = document.getElementById('touch-left-zone');
    var joyBase = document.getElementById('joy-base');
    var joyKnob = document.getElementById('joy-knob');
    var joyArc = document.getElementById('joy-dir-arc');
    var aiBtn = document.getElementById('btn-ai-toggle');
    var ammoWrap = document.getElementById('hud-ammo-wrap');
    var buildBtn = document.getElementById('btn-build-stub');
    var partnerCard = document.getElementById('partner-mini');
    var partnerOver = document.getElementById('partner-overhead-hud');

    var rTop = hudTop.getBoundingClientRect();
    var rBC = hudBC.getBoundingClientRect();
    var rBR = hudBR.getBoundingClientRect();
    var rJoy = joyZone.getBoundingClientRect();
    var rJoyBase = joyBase.getBoundingClientRect();
    var rJoyKnob = joyKnob.getBoundingClientRect();
    var rAi = aiBtn.getBoundingClientRect();
    var rAmmo = ammoWrap.getBoundingClientRect();
    var rBuildBtn = buildBtn.getBoundingClientRect();
    var rPartnerCard = partnerCard.getBoundingClientRect();

    var topRatio = (rTop.height / vh) * 100;
    var brRatio = (rBR.height / vh) * 100;
    var bcRatio = (rBC.height / vh) * 100;
    var centerClear = ((Math.min(rBR.top, rBC.top) - rTop.bottom) / vh) * 100;
    lines.push('Top HUD Bar      : ' + rTop.height.toFixed(1) + 'px (' + topRatio.toFixed(1) + 'dvh <= 14dvh), Build="' + buildBtn.textContent.trim() + '"');
    lines.push('Bottom-Center Bar: ' + rBC.width.toFixed(0) + 'x' + rBC.height.toFixed(1) + 'px (' + bcRatio.toFixed(1) + 'dvh) gapL=' + (rBC.left - rJoy.right).toFixed(1) + 'px gapR=' + (rBR.left - rBC.right).toFixed(1) + 'px');
    lines.push('Bottom-Right MOBA: ' + rBR.width.toFixed(0) + 'x' + rBR.height.toFixed(1) + 'px (' + brRatio.toFixed(1) + 'dvh <= 40dvh)');
    lines.push('Joystick Base/Knb: ' + rJoyBase.width.toFixed(0) + 'px / ' + rJoyKnob.width.toFixed(0) + 'px, CenterClear=' + centerClear.toFixed(1) + 'dvh');

    if (rTop.height > vh * 0.14 + 1) failures.push('Top HUD exceeds 14dvh: ' + topRatio.toFixed(1) + '%');
    if (rBR.height > vh * 0.405) failures.push('Bottom-right HUD > 40dvh: ' + brRatio.toFixed(1) + '%');
    if (buildBtn.textContent.indexOf('配裝') === -1) failures.push('Top-left button not renamed to 配裝: ' + buildBtn.textContent);
    if (!isVisible(partnerCard) || rectsOverlap(rBuildBtn, rPartnerCard, 0.5)) failures.push('Top-left partner card hidden or overlaps 配裝 button');
    if (!partnerOver || !partnerOver.classList.contains('is-visible')) failures.push('Partner 3D overhead HP bar (#partner-overhead-hud) not visible');
    lines.push('Dual Partner HP  : card=' + (isVisible(partnerCard) ? 'VISIBLE' : 'HIDDEN') + ', 3D-overhead=' + (partnerOver && partnerOver.classList.contains('is-visible') ? 'VISIBLE' : 'HIDDEN'));

    checkInViewport('BottomCenterHUD', rBC);
    if (rectsOverlap(rBC, rJoy, 0.5)) failures.push('Bottom-center HUD overlaps left touch joystick zone');
    if (rectsOverlap(rBC, rJoyBase, 0.5)) failures.push('Bottom-center HUD overlaps resting joystick base');
    if (rectsOverlap(rBC, rBR, 0.5)) failures.push('Bottom-center HUD overlaps bottom-right MOBA cluster');
    if (rectsOverlap(rBC, rTop, 0.5)) failures.push('Bottom-center HUD overlaps top HUD');
    if (rectsOverlap(rJoy, rBR, 1)) failures.push('Left joystick zone overlaps bottom-right action cluster');
    if (rectsOverlap(rAi, rTop, 1) || rectsOverlap(rAi, rBR, 1)) failures.push('AI toggle button overlaps top or bottom HUD');

    if (rJoyBase.width < 106 || rJoyBase.width > 118) failures.push('Joystick base outside 108-116px: ' + rJoyBase.width.toFixed(1));
    if (rJoyKnob.width < 40 || rJoyKnob.width > 48) failures.push('Joystick knob outside 42-46px: ' + rJoyKnob.width.toFixed(1));
    if (!joyArc) failures.push('Missing #joy-dir-arc cyan direction indicator');

    // Transparent containers pointer-events: none check (including Phase 2.11 #vignette-overlay!)
    var peTop = window.getComputedStyle(hudTop).pointerEvents;
    var peBC = window.getComputedStyle(hudBC).pointerEvents;
    var peBR = window.getComputedStyle(hudBR).pointerEvents;
    var peFloat = window.getComputedStyle(document.getElementById('floating-layer')).pointerEvents;
    var vigEl = document.getElementById('vignette-overlay');
    var peVig = vigEl ? window.getComputedStyle(vigEl).pointerEvents : 'missing';
    var pePass = (peTop === 'none' && peBC === 'none' && peBR === 'none' && peFloat === 'none' && peVig === 'none');
    lines.push('Pointer-Events   : top=' + peTop + ', bc=' + peBC + ', br=' + peBR + ', float=' + peFloat + ', vig=' + peVig);
    if (!pePass) failures.push('Transparent HUD/vignette containers do not have pointer-events: none');

    // Top bar visible buttons check (>= 44x44, zero overlap, inside viewport)
    var topBtns = hudTop.querySelectorAll('button');
    var visTopBtns = [];
    for (var tb = 0; tb < topBtns.length; tb++) {
      if (isVisible(topBtns[tb])) visTopBtns.push(topBtns[tb]);
    }
    var minTopSize = 999;
    for (var i = 0; i < visTopBtns.length; i++) {
      var rb = visTopBtns[i].getBoundingClientRect();
      minTopSize = Math.min(minTopSize, rb.width, rb.height);
      if (rb.width < 44 || rb.height < 44) failures.push('Top button ' + visTopBtns[i].id + ' < 44px (' + rb.width.toFixed(0) + 'x' + rb.height.toFixed(0) + ')');
      checkInViewport('TopBtn:' + visTopBtns[i].id, rb);
      for (var j = i + 1; j < visTopBtns.length; j++) {
        if (rectsOverlap(rb, visTopBtns[j].getBoundingClientRect(), 0.5)) {
          failures.push('Top buttons overlap: ' + visTopBtns[i].id + ' & ' + visTopBtns[j].id);
        }
      }
    }

    // Bottom-right semi-transparent MOBA arc buttons check (>= 44x44, translucent, circular edge gap >= 8px, inside viewport, ammo clear)
    var actIds = ['btn-attack', 'btn-dodge', 'btn-skill1', 'btn-skill2', 'btn-potion'];
    var actRects = [];
    var minActSize = 999;
    var minActGap = 999;
    var maxActAlpha = 0;
    for (var ai = 0; ai < actIds.length; ai++) {
      var el = document.getElementById(actIds[ai]);
      var ra = el.getBoundingClientRect();
      var csBtn = window.getComputedStyle(el);
      var btnAlpha = Math.max(parseMaxRgbaAlpha(csBtn.backgroundColor), parseMaxRgbaAlpha(csBtn.backgroundImage));
      if (actIds[ai] !== 'btn-potion') maxActAlpha = Math.max(maxActAlpha, btnAlpha);
      actRects.push({ id: actIds[ai], rect: ra });
      minActSize = Math.min(minActSize, ra.width, ra.height);
      if (ra.width < 44 || ra.height < 44) failures.push('Action button ' + actIds[ai] + ' < 44px');
      checkInViewport('ActBtn:' + actIds[ai], ra);
      if (isVisible(ammoWrap) && rectsOverlap(rAmmo, ra, 0.5)) {
        failures.push('Ammo bar overlaps ' + actIds[ai]);
      }
    }
    for (var a1 = 0; a1 < actRects.length; a1++) {
      for (var a2 = a1 + 1; a2 < actRects.length; a2++) {
        var gap = circleEdgeGap(actRects[a1].rect, actRects[a2].rect);
        minActGap = Math.min(minActGap, gap);
        if (gap < 7.8) failures.push('Action gap < 8px: ' + actRects[a1].id + ' & ' + actRects[a2].id + ' (' + gap.toFixed(1) + 'px)');
      }
    }
    if (maxActAlpha >= 0.85) failures.push('MOBA action buttons not semi-transparent (alpha=' + maxActAlpha.toFixed(2) + ')');
    lines.push('MOBA Buttons     : topMin=' + minTopSize.toFixed(0) + 'px, actMin=' + minActSize.toFixed(0) + 'px, minGap=' + minActGap.toFixed(1) + 'px, alpha=' + maxActAlpha.toFixed(2));

    // 2. Tight-Leash Joystick Overshoot (> 1.18x) + Instant Reverse-Turn + Dual-Finger Independent pointerId Audit
    var dualTouchOk = false;
    var tightLeashOk = false;
    try {
      combat.switchWeapon('melee_greatsword');
      var p = NS.state.player;
      p.actionState = 'IDLE';
      var jx = rJoy.left + 44;
      var jy = rJoy.top + rJoy.height * 0.65;
      var atkBtn = document.getElementById('btn-attack');
      var rAtk = atkBtn.getBoundingClientRect();
      var ax = rAtk.left + rAtk.width * 0.5;
      var ay = rAtk.top + rAtk.height * 0.5;
      var dodgeBtn = document.getElementById('btn-dodge');
      var rDod = dodgeBtn.getBoundingClientRect();

      // 2a. Tight-Leash overshoot drag (+115px >> 1.18*48=56.64px), verify base follows & knob stays clamped, then reverse-pull back -70px!
      joyZone.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 101, pointerType: 'touch', clientX: jx, clientY: jy, bubbles: true }));
      var baseInitRect = joyBase.getBoundingClientRect();
      var baseInitCx = baseInitRect.left + baseInitRect.width * 0.5;
      joyZone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 101, pointerType: 'touch', clientX: jx + 115, clientY: jy, bubbles: true }));
      var moveAfterDrag = NS.state.input.moveX;
      var arcGlowActive = joyArc.classList.contains('is-aiming');
      var baseFollowRect = joyBase.getBoundingClientRect();
      var baseFollowCx = baseFollowRect.left + baseFollowRect.width * 0.5;
      var knobRect = joyKnob.getBoundingClientRect();
      var knobOffset = Math.abs((knobRect.left + knobRect.width * 0.5) - baseFollowCx);
      // Reverse pull back 70px (to jx + 45, still +45px right of origin jx, yet left of leashed base!) -> moveX MUST flip negative!
      joyZone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 101, pointerType: 'touch', clientX: jx + 45, clientY: jy, bubbles: true }));
      var moveAfterReverse = NS.state.input.moveX;
      tightLeashOk = (moveAfterDrag > 0.9) && arcGlowActive && (baseFollowCx - baseInitCx > 35) && (knobOffset <= 52) && (moveAfterReverse < -0.20);

      // Push back right for dual-finger concurrent hold test
      joyZone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 101, pointerType: 'touch', clientX: jx + 95, clientY: jy, bubbles: true }));
      atkBtn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 202, pointerType: 'touch', clientX: ax, clientY: ay, bubbles: true }));
      atkBtn.dispatchEvent(new PointerEvent('pointermove', { pointerId: 202, pointerType: 'touch', clientX: ax - 42, clientY: ay - 22, bubbles: true }));

      // Step 20 frames (0.33s > 0.25s charge threshold) while BOTH fingers are held
      for (var sf = 0; sf < 20; sf++) combat.step(NS.config.FIXED_DT);
      var bothActiveOk = (NS.state.input.moveX > 0.5) && (p.actionState === 'CHARGE') && (NS.state.input.aimDragged === true);

      // Third finger taps Dodge -> cancels charge cleanly without dropping joystick
      dodgeBtn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 303, pointerType: 'touch', clientX: rDod.left + 20, clientY: rDod.top + 20, bubbles: true }));
      var dodgeCancelOk = (p.actionState === 'DODGE') && (NS.state.input.moveX > 0.5);

      joyZone.dispatchEvent(new PointerEvent('pointerup', { pointerId: 101, pointerType: 'touch', clientX: jx + 95, clientY: jy, bubbles: true }));
      atkBtn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 202, pointerType: 'touch', clientX: ax - 42, clientY: ay - 22, bubbles: true }));
      var cleanReleaseOk = (NS.state.input.moveX === 0 && NS.state.input.attackHeld === false);
      dualTouchOk = bothActiveOk && dodgeCancelOk && cleanReleaseOk;
    } catch (te) {
      failures.push('Dual-touch/Tight-leash test exception: ' + String(te));
    }
    lines.push('Tight-Leash Joy  : ' + (tightLeashOk ? 'PASS (1.18x leash followed & instant reverse-turn)' : 'FAIL'));
    lines.push('Dual-Finger Touch: ' + (dualTouchOk ? 'PASS (pointerId 101+202+303 independent)' : 'FAIL'));
    if (!tightLeashOk) failures.push('Tight-leash 1.18x joystick follow / reverse-turn check failed');
    if (!dualTouchOk) failures.push('Dual-finger pointerId touch interaction failed');

    // 3. All Drawers & Modal States Audit
    function auditOverlay(name, el, footerEl) {
      if (!isVisible(el)) { failures.push('Overlay ' + name + ' not visible when expected'); return; }
      var rc = el.getBoundingClientRect();
      var hPct = (rc.height / vh) * 100;
      checkInViewport('Overlay:' + name, rc);
      if (rc.height > vh * 0.88 + 2) failures.push('Overlay ' + name + ' height > 88dvh (' + hPct.toFixed(1) + '%)');
      if (footerEl && footerEl.children.length > 0) {
        var rf = footerEl.getBoundingClientRect();
        if (rf.bottom > rc.bottom + 1 || rf.bottom > vh + 1) {
          failures.push('Overlay ' + name + ' footer clipped outside card/viewport');
        }
      }
      lines.push('Modal ' + name + ' : ' + rc.width.toFixed(0) + 'x' + rc.height.toFixed(0) + 'px (' + hPct.toFixed(1) + 'dvh <= 88dvh) OK');
    }

    // 3a. Lobby Customize Drawer + Phase 3A Lobby Meta Bar & 3 New Meta Modals (<= 86dvh, >= 44px touch, zero overlap!)
    var lobbyMetaBar = document.getElementById('lobby-meta-bar');
    if (!isVisible(lobbyMetaBar)) {
      failures.push('Lobby meta bar (#lobby-meta-bar) not visible in Lobby');
    } else {
      var rLmb = lobbyMetaBar.getBoundingClientRect();
      checkInViewport('LobbyMetaBar', rLmb);
      if (rectsOverlap(rLmb, rTop, 0.5)) failures.push('Lobby meta bar overlaps top HUD');
      if (rectsOverlap(rLmb, rJoy, 0.5)) failures.push('Lobby meta bar overlaps left joystick zone');
      if (rectsOverlap(rLmb, rBC, 0.5)) failures.push('Lobby meta bar overlaps bottom-center bar');
      if (rectsOverlap(rLmb, rBR, 0.5)) failures.push('Lobby meta bar overlaps bottom-right MOBA cluster');
      if (rectsOverlap(rLmb, rAi, 0.5)) failures.push('Lobby meta bar overlaps AI toggle button');
      var lmbBtns = lobbyMetaBar.querySelectorAll('button');
      var minLmbBtn = 999;
      for (var lb = 0; lb < lmbBtns.length; lb++) {
        var rlb = lmbBtns[lb].getBoundingClientRect();
        minLmbBtn = Math.min(minLmbBtn, rlb.width, rlb.height);
        if (rlb.width < 44 || rlb.height < 44) failures.push('Lobby meta button ' + lmbBtns[lb].id + ' < 44px');
      }
      lines.push('Lobby Meta Bar   : ' + rLmb.width.toFixed(0) + 'x' + rLmb.height.toFixed(0) + 'px @ y=' + rLmb.top.toFixed(0) + ', minBtn=' + minLmbBtn.toFixed(0) + 'px OK');
    }

    var metaCard = document.querySelector('#meta-modal .dc-meta-card');
    var metaFooter = document.getElementById('meta-modal-footer');
    function auditMetaModal(name, kind, subTab) {
      ui.openMetaModal(kind, subTab);
      if (!isVisible(metaCard)) { failures.push('Meta modal ' + name + ' not visible'); return; }
      var rm = metaCard.getBoundingClientRect();
      var hmPct = (rm.height / vh) * 100;
      checkInViewport('MetaModal:' + name, rm);
      if (rm.height > vh * 0.86 + 2) failures.push('Meta modal ' + name + ' height > 86dvh (' + hmPct.toFixed(1) + '%)');
      if (metaFooter && metaFooter.children.length > 0) {
        var rmf = metaFooter.getBoundingClientRect();
        if (rmf.bottom > rm.bottom + 1 || rmf.bottom > vh + 1) failures.push('Meta modal ' + name + ' footer clipped');
      }
      var mBtns = metaCard.querySelectorAll('button');
      for (var mb = 0; mb < mBtns.length; mb++) {
        if (!isVisible(mBtns[mb])) continue;
        var rmb = mBtns[mb].getBoundingClientRect();
        if (rmb.width < 44 || rmb.height < 44) {
          failures.push('Meta modal ' + name + ' button < 44px (' + rmb.width.toFixed(0) + 'x' + rmb.height.toFixed(0) + ')');
          break;
        }
      }
      lines.push('Modal ' + name + ' : ' + rm.width.toFixed(0) + 'x' + rm.height.toFixed(0) + 'px (' + hmPct.toFixed(1) + 'dvh <= 86dvh) OK');
      ui.closeMetaModal();
    }
    auditMetaModal('Talent3Tr', 'talent', 'survival');
    auditMetaModal('AchSkin3D', 'ach_skin', 'skins');
    auditMetaModal('CoopRoom ', 'coop');
    auditMetaModal('CloudSave', 'cloud');

    ui.setCustomizeOpen(true);
    auditOverlay('Customize', document.getElementById('customize-drawer'), null);
    ui.setCustomizeOpen(false);

    // 3b. Start Run -> Verify Lobby Meta Bar HIDES in combat! + Verify #coop-status-banner clear of HUD + Populate 3-Color Loadout (配裝)
    combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
    if (isVisible(lobbyMetaBar)) {
      failures.push('Lobby meta bar remained visible during combat run');
    } else {
      lines.push('Combat Meta Bar  : HIDDEN in dungeon (zero combat HUD interference) OK');
    }
    NS.state.coop.statusBanner = '等待隊友（星語遊俠：選卡中）…';
    NS.state.coop.statusTone = 'is-wait';
    ui.syncHud(NS.state, NS.config.FIXED_DT);
    var coopBannerEl = document.getElementById('coop-status-banner');
    if (isVisible(coopBannerEl)) {
      var rCb = coopBannerEl.getBoundingClientRect();
      checkInViewport('CoopStatusBanner', rCb);
      if (rectsOverlap(rCb, rTop, 0.5) || rectsOverlap(rCb, rBC, 0.5) || rectsOverlap(rCb, rBR, 0.5)) {
        failures.push('Coop status banner overlaps top or bottom HUD');
      } else {
        lines.push('Coop Banner      : ' + rCb.width.toFixed(0) + 'x' + rCb.height.toFixed(0) + 'px @ y=' + rCb.top.toFixed(0) + ' OK');
      }
    }
    NS.state.coop.statusBanner = '';
    NS.state.coop.statusTone = '';
    NS.state.player.upgradeCards = { atk_up: 3, poise_breaker: 2 };
    NS.state.player.stageCards = ['shield_reflect', 'gs_lava_crack'];
    NS.state.player.relics = ['relic_whetstone', 'relic_poise_gauntlet', 'boss_mist_heart'];
    ui.syncHud(NS.state, NS.config.FIXED_DT);
    ui.setBuildDrawerOpen(true);
    var buildDrawerEl = document.getElementById('build-drawer');
    auditOverlay('BuildDrwr', buildDrawerEl, null);
    var tierUp = buildDrawerEl.querySelector('.is-tier-upgrade');
    var tierSt = buildDrawerEl.querySelector('.is-tier-stage');
    var tierRl = buildDrawerEl.querySelector('.is-tier-relic');
    var relicSlots = buildDrawerEl.querySelectorAll('.dc-relic-slot');
    var filledRelics = buildDrawerEl.querySelectorAll('.dc-relic-slot.is-filled');
    var lvPips = buildDrawerEl.querySelectorAll('.dc-lv-pips');
    var buildBodyEl = document.getElementById('build-body');
    var buildOverflowX = buildBodyEl ? (buildBodyEl.scrollWidth > buildBodyEl.clientWidth + 3) : false;
    lines.push('Loadout 3-Tiers  : up=' + !!tierUp + ', st=' + !!tierSt + ', rl=' + !!tierRl + ', slots=' + relicSlots.length + ' (' + filledRelics.length + ' filled), pips=' + lvPips.length);
    if (!tierUp || !tierSt || !tierRl) failures.push('配裝 drawer missing 3-color tier sections');
    if (relicSlots.length !== 6 || filledRelics.length !== 3) failures.push('配裝 relic grid expected 6 slots (3 filled), got ' + relicSlots.length + '/' + filledRelics.length);
    if (lvPips.length < 2) failures.push('配裝 upgrade cards missing level pips');
    if (buildOverflowX) failures.push('配裝 drawer horizontal overflow detected');
    ui.setBuildDrawerOpen(false);

    // 3c. Lv.4 Promotion + Upgrade Draft Modal
    combat.grantSharedXp(700);
    NS.state.run.waveQueue = [];
    for (var ce = 0; ce < NS.state.enemies.length; ce++) {
      NS.state.enemies[ce].hp = 0;
      if (NS.state.enemies[ce].rig) NS.state.enemies[ce].rig.dispose();
    }
    NS.state.enemies = [];
    combat.step(NS.config.FIXED_DT);
    var modalCard = document.querySelector('#run-modal .dc-modal-card');
    var modalFooter = document.getElementById('run-modal-footer');
    auditOverlay('Promo3Pck', modalCard, modalFooter);
    combat.pickClassChange('melee_greatsword');
    auditOverlay('UpgradeCd', modalCard, modalFooter);
    while (NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'upgrade') {
      combat.pickUpgradeCard(NS.state.run.activeDraft.choices[0].id);
    }
    if (NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'stage') {
      auditOverlay('StageCard', modalCard, modalFooter);
      combat.pickStageCard(NS.state.run.activeDraft.choices[0].id);
    }

    // 3d. Non-Combat Ready Gate Bar + Co-op Status Banner (must NOT overlap top, each other, bottom-center, or bottom-right HUD!)
    var ncBar = document.getElementById('noncombat-bar');
    if (isVisible(ncBar)) {
      var rNc = ncBar.getBoundingClientRect();
      checkInViewport('NonCombatBar', rNc);
      if (rectsOverlap(rNc, rTop, 0.5) || rectsOverlap(rNc, rBC, 0.5) || rectsOverlap(rNc, rBR, 0.5)) {
        failures.push('Non-combat bar overlaps top, bottom-center, or bottom-right HUD');
      } else {
        lines.push('NonCombat Bar    : ' + rNc.width.toFixed(0) + 'x' + rNc.height.toFixed(0) + 'px @ y=' + rNc.top.toFixed(0) + ' OK');
      }
      NS.state.coop.statusBanner = '等待隊友（星語遊俠：選卡中）…';
      NS.state.coop.statusTone = 'is-wait';
      ui.syncHud(NS.state, NS.config.FIXED_DT);
      var cbNc = document.getElementById('coop-status-banner');
      if (isVisible(cbNc) && rectsOverlap(cbNc.getBoundingClientRect(), rNc, 0.5)) {
        failures.push('Coop status banner overlaps non-combat ready bar');
      }
      NS.state.coop.statusBanner = '';
      NS.state.coop.statusTone = '';
      ui.syncHud(NS.state, NS.config.FIXED_DT);
    }

    // 3e. Map Modal
    combat.confirmNonCombatReady();
    auditOverlay('MapModal ', modalCard, modalFooter);

    // 3f. Shop Proximity CTA + Modal (must NOT auto-open; CTA >= 44px & zero overlap!)
    combat.debugJumpRoom('shop');
    var pAud = NS.state.player;
    var shTgt = NS.state.run.roomInteractTarget;
    if (pAud && shTgt) {
      pAud.x = shTgt.x; pAud.z = shTgt.z + 0.6;
      combat.step(NS.config.FIXED_DT);
      ui.syncHud(NS.state, NS.config.FIXED_DT);
      var iBtn = document.getElementById('btn-room-interact');
      if (!isVisible(iBtn)) {
        failures.push('Proximity interact button (#btn-room-interact) not visible near shop stall');
      } else {
        var rIb = iBtn.getBoundingClientRect();
        checkInViewport('InteractBtn', rIb);
        if (rIb.width < 44 || rIb.height < 44) failures.push('Interact button < 44px');
        if (rectsOverlap(rIb, rTop, 0.5) || rectsOverlap(rIb, rBC, 0.5) || rectsOverlap(rIb, rBR, 0.5) || rectsOverlap(rIb, rJoyBase, 0.5)) {
          failures.push('Interact button overlaps HUD or joystick');
        } else {
          lines.push('Interact CTA     : ' + rIb.width.toFixed(0) + 'x' + rIb.height.toFixed(0) + 'px @ y=' + rIb.top.toFixed(0) + ' OK');
        }
      }
      combat.openRoomInteractModal();
    }
    auditOverlay('ShopModal', modalCard, modalFooter);

    // 3g. Camp Proximity + Modal
    combat.debugJumpRoom('camp');
    combat.openRoomInteractModal();
    auditOverlay('CampModal', modalCard, modalFooter);

    // 3h. Summary Modal
    combat.retreatRun();
    auditOverlay('Summary  ', modalCard, modalFooter);

    combat.returnToLobby();

    // 5. Phase 3B.3 Off-Screen Red Distress Arrow Layout Audit (inside viewport, pointer-events: none, zero overlap with HUD/MOBA!)
    var distressLayoutOk = false;
    try {
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
      combat.debugJumpRoom('ch1_moss_courtyard');
      if (ui && ui.hideRunModal) ui.hideRunModal();
      var pLa = NS.state.player;
      var ptLa = NS.state.partner;
      if (pLa && ptLa) {
        pLa.x = 0; pLa.z = 2.0; pLa.downed = false; pLa.spectating = false;
        ptLa.x = 13.0; ptLa.z = -11.5; ptLa.downed = true; ptLa.spectating = false; ptLa.bleedTimer = 15.0;
        if (NS.engine.camera) {
          for (var cdLa = 0; cdLa < 30; cdLa++) NS.engine.camera.update(NS.config.FIXED_DT, pLa, { x: 0, z: 0 });
        }
        ui.syncHud(NS.state, NS.config.FIXED_DT);
        var edgeLa = document.getElementById('partner-edge');
        if (edgeLa && edgeLa.classList.contains('is-visible') && edgeLa.classList.contains('is-downed')) {
          var rEdge = edgeLa.getBoundingClientRect();
          var peEdge = window.getComputedStyle(edgeLa).pointerEvents;
          var inVp = checkInViewport('DistressArrow', rEdge);
          var noOv = !rectsOverlap(rEdge, rTop, 0.5) && !rectsOverlap(rEdge, rBC, 0.5) && !rectsOverlap(rEdge, rBR, 0.5);
          if (!noOv) failures.push('Distress arrow overlaps top/bottom HUD or MOBA cluster');
          if (peEdge !== 'none') failures.push('Distress arrow pointer-events is not none: ' + peEdge);
          distressLayoutOk = inVp && noOv && peEdge === 'none';
        } else {
          failures.push('Distress arrow (#partner-edge.is-downed) did not appear when teammate downed off-screen');
        }
        ptLa.downed = false;
      }
      combat.returnToLobby();
      ui.syncHud(NS.state, NS.config.FIXED_DT);
    } catch (eDist) {
      failures.push('Distress arrow layout audit error: ' + String(eDist));
    }
    lines.push('Distress Arrow   : ' + (distressLayoutOk ? 'PASS (in-viewport, 0 HUD overlap, pointer-events:none)' : 'FAIL'));

    if (failures.length > 0) {
      lines.push('--- FAILURES (' + failures.length + ') ---');
      for (var fi = 0; fi < failures.length; fi++) lines.push('FAIL: ' + failures[fi]);
    } else {
      lines.push('Result           : ALL CHECKS PASSED (0 overlaps, 0 clips)');
    }

    var report = {
      passed: failures.length === 0,
      viewport: vw + 'x' + vh,
      failures: failures,
      lines: lines
    };
    NS.state.layoutAuditReport = report;
    if (ui && ui.showLayoutAuditReport) ui.showLayoutAuditReport(report);
    console.info('[DuoCrypt Phase 2.10 LayoutAudit]', report);
    return report;
  }

  // Strictly Local-Only Visual Verification Capture Setup (?capture=<id> on localhost/file only)
  function applyLocalCaptureScenario(captureId) {
    if (!NS.config.IS_LOCAL_DEV || !captureId) return;
    var combat = NS.engine.combat;
    var ui = NS.engine.ui;
    var p = NS.state.player;
    var fixedDt = NS.config.FIXED_DT;

    function advance(n) {
      for (var i = 0; i < n; i++) {
        combat.step(fixedDt);
        if (NS.state.player && NS.engine.camera) {
          NS.engine.camera.update(fixedDt, NS.state.player, { x: 0, z: 0 });
        }
      }
    }

    var map = {
      '01_lobby': 'lobby',
      '02_moss_courtyard': 'ch1_moss_courtyard',
      '03_shadow_path': 'ch1_shadow_path',
      '04_spirit_altar': 'ch1_spirit_altar',
      '05_ancient_spring_collision': 'ch1_ancient_spring',
      '06_merchant_camp_collision': 'ch1_merchant_camp',
      '07_shelter_fire_collision': 'ch1_shelter_fire',
      '08_treant_sanctum_hit': 'ch1_treant_sanctum',
      'p210_01_mobile_hud_844x390': 'ch1_moss_courtyard',
      'p210_02_loadout_drawer': 'ch1_moss_courtyard',
      'p210_03_vfx_melee': 'ch1_moss_courtyard',
      'p210_04_vfx_ranged_status': 'ch1_spirit_altar',
      'p211_01_lobby_floor_dummy_hit': 'lobby',
      'p211_02_longbow_arrow_rain': 'ch1_moss_courtyard',
      'p211_03_crossbow_turret_fire': 'ch1_moss_courtyard',
      'p211_04_greatsword_flame': 'lobby',
      'p211_05_magicbow_vortex_lightning': 'ch1_spirit_altar',
      'p3a_01_lobby_meta_844x390': 'lobby',
      'p3a_02_talent_tree': 'lobby',
      'p3a_03_skin_cloud_modal': 'lobby',
      'p3a_04_cloud_modal': 'lobby',
      'p3b_01_coop_lobby_modal': 'lobby',
      'p3b_02_coop_combat_sync': 'ch1_treant_sanctum',
      'p3b_03_coop_waiting_takeover': 'ch1_moss_courtyard',
      'p3b1_01_proximity_shop_844x390': 'ch1_merchant_camp',
      'p3b1_02_upgrade_card_modal': 'ch1_moss_courtyard',
      'p3b1_03_stage_card_modal': 'ch1_moss_courtyard',
      'p3b1_04_nickname_coop_hud': 'ch1_treant_sanctum',
      'p3b3_02_shield_dualblade_swings': 'ch1_moss_courtyard',
      'p3b4_01_coop_comp_lock_swap': 'lobby'
    };
    var targetScene = map[captureId] || captureId;
    if (targetScene !== 'lobby') {
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
      combat.debugJumpRoom(targetScene);
      if (ui && ui.hideRunModal) ui.hideRunModal();
      var hint = document.getElementById('stage1-hint');
      if (hint) hint.classList.remove('is-visible');
    }

    p = NS.state.player;
    var partner = NS.state.partner;
    if (captureId === '01_lobby') {
      p.x = -0.6; p.z = 1.6; p.facing = NS.utils.dirToYaw(-2.0, -3.6);
      advance(8);
    } else if (captureId === '02_moss_courtyard' || captureId === '03_shadow_path' || captureId === '04_spirit_altar') {
      p.x = 0; p.z = 3.6; p.facing = Math.PI;
      advance(18);
    } else if (captureId === '05_ancient_spring_collision') {
      p.x = 0.1; p.z = 3.1; p.actionState = 'IDLE';
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      advance(34);
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      p.facing = Math.PI;
      advance(4);
    } else if (captureId === '06_merchant_camp_collision') {
      p.x = 0.0; p.z = 0.2; p.actionState = 'IDLE';
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      advance(34);
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      p.facing = Math.PI;
      advance(4);
    } else if (captureId === '07_shelter_fire_collision') {
      p.x = 0.1; p.z = 1.6; p.actionState = 'IDLE';
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      advance(34);
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      p.facing = Math.PI;
      advance(4);
    } else if (captureId === '08_treant_sanctum_hit') {
      p.x = -0.6; p.z = -0.2; p.facing = Math.PI;
      combat.promoteActorWeapon(p, 'melee_greatsword');
      advance(32);
      p.x = -0.6; p.z = -0.2; p.facing = Math.PI;
      var boss = NS.state.enemies[0];
      if (boss) {
        boss.x = 0; boss.z = -4.2; boss.facing = 0; boss.aiState = 'CHASE';
        if (boss.rig && boss.rig.triggerHit) boss.rig.triggerHit(0, -1, 0.45);
        advance(2);
      }
    } else if (captureId === 'p210_01_mobile_hud_844x390') {
      // Showcase mobile MOBA HUD @ 844x390: ranged curved ammo ring, bottom-center HP/XP bar, top-left 配裝 + dual partner HP + active cyan joystick arc!
      combat.promoteActorWeapon(p, 'ranged_longbow');
      advance(34);
      NS.state.run.sharedLevel = 3;
      NS.state.run.sharedXp = 135;
      NS.state.run.nextLevelXp = 225;
      p.gold = 145;
      p.hp = Math.round(p.maxHp * 0.82);
      p.shieldHp = 35;
      p.shieldTimer = 6.0;
      p.ammo = 4;
      p.x = 0.4; p.z = 3.2; p.facing = Math.PI;
      if (partner) {
        combat.promoteActorWeapon(partner, 'melee_shield');
        partner.x = -2.2; partner.z = 0.6; partner.facing = Math.PI;
        partner.hp = Math.round(partner.maxHp * 0.74);
        partner.shieldHp = 45;
        partner.shieldTimer = 6.0;
      }
      advance(6);
      // Simulate left joystick active northeast drag so cyan direction arc glows on screenshot
      var jz = document.getElementById('touch-left-zone');
      if (jz) {
        var rj = jz.getBoundingClientRect();
        var jx0 = rj.left + 74;
        var jy0 = rj.bottom - 66;
        jz.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 901, pointerType: 'touch', clientX: jx0, clientY: jy0, bubbles: true }));
        jz.dispatchEvent(new PointerEvent('pointermove', { pointerId: 901, pointerType: 'touch', clientX: jx0 + 34, clientY: jy0 - 30, bubbles: true }));
      }
    } else if (captureId === 'p210_02_loadout_drawer') {
      // Showcase 「配裝」 drawer with 3-color tiers (5-pip upgrades, rare/epic/legendary stage cards, 6-slot 3x2 gold relic grid + Boss relic selected!)
      combat.promoteActorWeapon(p, 'melee_greatsword');
      advance(28);
      NS.state.mode = 'noncombat';
      NS.state.run.sharedLevel = 5;
      p.gold = 220;
      p.upgradeCards = { atk_up: 4, poise_breaker: 3, skill_haste: 2 };
      p.stageCards = ['gs_lava_crack', 'gs_titan_poise', 'legend_void_edge'];
      p.relics = ['relic_whetstone', 'relic_poise_gauntlet', 'boss_mist_heart'];
      p.x = 0; p.z = 3.0; p.facing = Math.PI;
      advance(4);
      if (ui && ui.setBuildDrawerOpen) {
        ui.setBuildDrawerOpen(true);
        var bossSlot = document.querySelector('#build-body .dc-relic-slot[data-relic-idx="2"]');
        if (bossSlot) bossSlot.click();
      }
    } else if (captureId === 'p210_03_vfx_melee') {
      // Showcase volumetric melee 3D VFX: Sculpted Greatsword E Titan Skyfall volcanic eruption + lava sparks + ground 3D flames + Shield Q cross holy fissure + Hex Bastion!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'melee_shield');
      advance(34);
      for (var ce3 = 0; ce3 < NS.state.enemies.length; ce3++) {
        if (NS.state.enemies[ce3].rig) NS.state.enemies[ce3].rig.dispose();
      }
      NS.state.enemies = [];
      var m1 = combat.spawnEnemyFromDef('moss_warden', -1.8, -2.0);
      var m2 = combat.spawnEnemyFromDef('mist_stalker', 1.2, -1.6);
      var m3 = combat.spawnEnemyFromDef('mist_stalker', 3.4, -2.4);
      if (m1) { m1.x = -1.8; m1.z = -2.0; m1.maxHp = 600; m1.hp = 460; }
      if (m2) { m2.x = 1.2; m2.z = -1.6; m2.maxHp = 400; m2.hp = 290; }
      if (m3) { m3.x = 3.4; m3.z = -2.4; m3.maxHp = 400; m3.hp = 310; }
      p.x = -1.4; p.z = 0.2; p.facing = Math.PI; p.actionState = 'IDLE'; p.cdSkill2 = 0;
      if (partner) {
        partner.x = 2.6; partner.z = 0.3; partner.facing = Math.PI; partner.actionState = 'IDLE';
        partner.shieldHp = 110; partner.shieldTimer = 8.0;
        combat.spawnVfxMesh('holy_cross_fissure', { x: 2.6, z: -1.6, facing: Math.PI, radius: 3.1, color: 0xffd54f, life: 1.2 });
        combat.spawnVfxMesh('holy_pillar', { x: 2.6, z: -1.6, color: 0xffd54f, life: 1.2 });
        for (var srk = 0; srk < 6; srk++) {
          var sra = (srk / 6) * Math.PI * 2;
          combat.spawnVfxMesh('rock_chunk', {
            x: 2.6 + Math.cos(sra) * 0.9, y: 0.65 + (srk % 2) * 0.4, z: -1.6 + Math.sin(sra) * 0.9,
            vx: Math.cos(sra) * 2.8, vy: 3.4, vz: Math.sin(sra) * 2.8, gravity: -14, color: 0x8d8274, life: 1.2
          });
        }
      }
      combat.spawnVfxMesh('titan_flame_pillar', { x: p.x, z: p.z, life: 1.4 });
      combat.spawnVfxMesh('ring', { x: p.x, z: p.z, color: 0xff5722, targetRadius: 4.4, life: 1.0 });
      combat.spawnZoneSummon({ owner: p, x: p.x, z: p.z, radius: 3.4, duration: 5.0, tickInterval: 1.0, tickDmg: 10, tickPoise: 0, burnSec: 4.0, color: 0xff5722 });
      combat.spawnVfxMesh('line_fissure', { x: p.x, z: p.z, facing: Math.PI, length: 4.6, width: 1.6, color: 0xff6d00, life: 1.2 });
      for (var spk = 0; spk < 12; spk++) {
        var spa = (spk / 12) * Math.PI * 2;
        combat.spawnVfxMesh(spk % 3 === 0 ? 'rock_chunk' : 'lava_spark', {
          x: p.x + Math.cos(spa) * 1.35, y: 0.8 + (spk % 3) * 0.55, z: p.z + Math.sin(spa) * 1.35,
          vx: Math.cos(spa) * 3.2, vy: 3.8, vz: Math.sin(spa) * 3.2, gravity: -12,
          color: spk % 3 === 0 ? 0x7c6f64 : 0xffab40, life: 1.2
        });
      }
      if (m1) m1.burnTimer = 4.0;
      advance(6);
    } else if (captureId === 'p210_04_vfx_ranged_status') {
      // Showcase Magic Bow Q volumetric 3-layer twisting vortex + E jagged branching chain lightning + ALL 4 enemy 3D statuses in clean open sightlines!
      combat.promoteActorWeapon(p, 'ranged_magicbow');
      advance(34);
      for (var ce4 = 0; ce4 < NS.state.enemies.length; ce4++) {
        if (NS.state.enemies[ce4].rig) NS.state.enemies[ce4].rig.dispose();
      }
      NS.state.enemies = [];
      var r1 = combat.spawnEnemyFromDef('moss_warden', -3.6, -0.6);
      var r2 = combat.spawnEnemyFromDef('mist_stalker', -1.8, -3.2);
      var r3 = combat.spawnEnemyFromDef('spore_archer', 2.0, -3.2);
      var r4 = combat.spawnEnemyFromDef('mist_stalker', 3.6, -0.6);
      var rList = [r1, r2, r3, r4];
      var rPos = [[-3.6, -0.6], [-1.8, -3.2], [2.0, -3.2], [3.6, -0.6]];
      for (var ri = 0; ri < rList.length; ri++) {
        if (!rList[ri]) continue;
        rList[ri].x = rPos[ri][0]; rList[ri].z = rPos[ri][1];
        rList[ri].maxHp = 900; rList[ri].hp = 720;
        rList[ri].facing = 0;
      }
      // Distinct 3D volumetric statuses across the 4 enemies (Left-to-Right: Burn, Poison, Shock, Stun)!
      if (r1) r1.burnTimer = 6.0;       // 1) Burning leaping flames
      if (r2) r2.poisonTimer = 6.0;     // 2) Poisoned rising neon-lime bubbles
      if (r3) r3.shockVulnTimer = 6.0;  // 3) Shocked snapping cyan-violet electric arcs
      if (r4) { r4.stunTimer = 6.0; if (r4.rig) r4.rig.setStunned(true); } // 4) Stunned stars + armor-crack sparks
      p.x = 0.0; p.z = 3.0; p.facing = Math.PI; p.actionState = 'IDLE'; p.lightningBuffTimer = 6.0;
      if (partner) { partner.x = -4.8; partner.z = 3.0; partner.facing = Math.PI; }

      // Spawn Magic Bow Q Volumetric 3D Vortex Funnel centered in open altar core
      combat.spawnZoneSummon({
        owner: p, kind: 'vortex', x: 0.0, z: -1.4, radius: 3.1, duration: 6.0,
        pullSpeed: 0, tickInterval: 2.0, tickDmg: 5, tickPoise: 0, color: 0x38d9ff
      });
      // Fire jagged branching Chain Lightning bolts connecting player -> all 4 enemies!
      combat.spawnVfxMesh('jagged_lightning', { x1: p.x, y1: 1.3, z1: p.z - 0.6, x2: -3.6, y2: 1.6, z2: -0.6, color: 0xe879f9, coreColor: 0x38d9ff, branches: true, thickness: 1.3, life: 1.2 });
      combat.spawnVfxMesh('jagged_lightning', { x1: -3.6, y1: 1.6, z1: -0.6, x2: -1.8, y2: 1.3, z2: -3.2, color: 0xe879f9, coreColor: 0xffffff, branches: true, thickness: 1.35, life: 1.2 });
      combat.spawnVfxMesh('jagged_lightning', { x1: -1.8, y1: 1.3, z1: -3.2, x2: 2.0, y2: 1.3, z2: -3.2, color: 0x38d9ff, coreColor: 0xffffff, branches: true, thickness: 1.3, life: 1.2 });
      combat.spawnVfxMesh('jagged_lightning', { x1: 2.0, y1: 1.3, z1: -3.2, x2: 3.6, y2: 1.3, z2: -0.6, color: 0xe879f9, coreColor: 0x38d9ff, branches: true, thickness: 1.25, life: 1.2 });
      advance(8);
    } else if (captureId === 'p211_01_lobby_floor_dummy_hit') {
      // Phase 2.11 Shot 1: Softened Lobby flagstones + Additive soft-edge campfire flames + subtle vignette + Training Dummy localized amber hit flash + white star cross (NO white bleach!)
      combat.switchWeapon('melee_greatsword');
      p.x = 1.65; p.z = -0.65; p.facing = NS.utils.dirToYaw(3.8 - p.x, -1.2 - p.z);
      if (partner) { partner.x = -4.6; partner.z = 0.8; partner.facing = NS.utils.dirToYaw(-2.6 - partner.x, -2.0 - partner.z); }
      advance(24);
      var dum1 = NS.state.enemies[0];
      if (dum1 && dum1.rig) {
        dum1.rig.triggerHit(0.95, -0.25, 0.36);
        combat.spawnVfxMesh('hit_flash_cross', { x: dum1.x - 0.15, y: 1.35, z: dum1.z + 0.15, color: 0xffab40, scale: 1.48, life: 1.0 });
        for (var hs1 = 0; hs1 < 6; hs1++) {
          var hsa = (hs1 / 6) * Math.PI * 2;
          combat.spawnVfxMesh('lava_spark', {
            x: dum1.x + Math.cos(hsa) * 0.35, y: 1.3 + (hs1 % 2) * 0.25, z: dum1.z + Math.sin(hsa) * 0.35,
            vx: Math.cos(hsa) * 2.8, vy: 2.2, vz: Math.sin(hsa) * 2.8, gravity: -9, color: 0xffe082, radius: 0.20, life: 0.9
          });
        }
      }
      // Show crisp impact follow-through pose (hitApplied=true so no raw slash wedge obscures dummy silhouette!)
      p.actionState = 'ATK_1'; p.stateDuration = 0.5; p.stateTimer = 0.28; p.hitApplied = true;
      advance(2);
    } else if (captureId === 'p211_02_longbow_arrow_rain') {
      // Phase 2.11 Shot 2: Longbow readable physical/piercing arrows w/ feathered wakes + Style-1 pale-gold vfx_star_decal + 14 strictly downward Starfall arrows!
      combat.promoteActorWeapon(p, 'ranged_longbow');
      if (partner) { partner.cdSkill1 = 99; partner.cdSkill2 = 99; }
      advance(18);
      for (var ce21 = 0; ce21 < NS.state.enemies.length; ce21++) {
        if (NS.state.enemies[ce21].rig) NS.state.enemies[ce21].rig.dispose();
      }
      NS.state.enemies = [];
      for (var cs21 = NS.state.summons.length - 1; cs21 >= 0; cs21--) NS.state.summons[cs21].timer = 0;
      advance(1);
      var lb1 = combat.spawnEnemyFromDef('moss_warden', 1.4, -1.6);
      var lb2 = combat.spawnEnemyFromDef('mist_stalker', 2.9, -0.8);
      var lb3 = combat.spawnEnemyFromDef('spore_archer', 0.2, -2.5);
      if (lb1) { lb1.x = 1.4; lb1.z = -1.6; lb1.hp = 520; lb1.maxHp = 600; }
      if (lb2) { lb2.x = 2.9; lb2.z = -0.8; lb2.hp = 310; lb2.maxHp = 400; }
      if (lb3) { lb3.x = 0.2; lb3.z = -2.5; lb3.hp = 290; lb3.maxHp = 380; }
      p.x = -3.3; p.z = 2.0; p.facing = NS.utils.dirToYaw(1.4 - p.x, -1.6 - p.z); p.actionState = 'IDLE';
      if (partner) { partner.x = -5.2; partner.z = 3.2; partner.cdSkill1 = 99; partner.cdSkill2 = 99; }

      var sfZone = combat.spawnZoneSummon({
        owner: p, kind: 'starfall', x: 1.5, z: -1.5, radius: 3.4, delaySec: 0, duration: 5.0,
        tickInterval: 5.0, tickDmg: 10, tickPoise: 0, color: 0xffd54f
      });
      if (sfZone) sfZone.initialStarfallDone = true;
      // 14 staggered strictly downward falling & ground-planted starfall arrows
      var sfCoords = [
        { lx: 0.4, lz: -0.9, y: 0.62 }, { lx: 2.1, lz: -1.9, y: 0.62 }, { lx: 1.2, lz: -2.4, y: 0.62 },
        { lx: 1.5, lz: -1.4, y: 1.9 }, { lx: 2.6, lz: -0.7, y: 2.6 }, { lx: 0.2, lz: -1.8, y: 3.2 },
        { lx: 1.8, lz: -0.4, y: 3.9 }, { lx: 3.1, lz: -1.8, y: 4.5 }, { lx: 0.8, lz: -2.9, y: 5.0 },
        { lx: 2.3, lz: -2.6, y: 5.6 }, { lx: -0.4, lz: -0.8, y: 2.4 }, { lx: 1.0, lz: -0.3, y: 4.2 },
        { lx: 2.9, lz: -1.2, y: 6.2 }, { lx: 1.6, lz: -1.9, y: 6.8 }
      ];
      for (var sfi = 0; sfi < sfCoords.length; sfi++) {
        var sc = sfCoords[sfi];
        var avx = -5.6, avy = -25.0, avz = 2.2;
        var tRem = Math.max(0, (sc.y - 0.62) / Math.abs(avy));
        combat.spawnVfxMesh('starfall_arrow', {
          x: sc.lx - avx * tRem, y: sc.y, z: sc.lz - avz * tRem,
          vx: avx, vy: avy, vz: avz, color: 0xffd54f, life: 1.6
        });
        if (sc.y <= 0.65) {
          combat.spawnVfxMesh('hit_flash_cross', { x: sc.lx, y: 0.28, z: sc.lz, color: 0xffd54f, scale: 0.68, life: 1.0 });
        }
      }
      // Flying normal & charged piercing wind arrows from player toward zone
      var lbDir = NS.utils.yawToDir(p.facing);
      combat.spawnProjectile({
        owner: p, isLongbowArrow: true, x: p.x + lbDir.x * 1.4, z: p.z + lbDir.z * 1.4,
        vx: lbDir.x * 20, vz: lbDir.z * 20, range: 14, dmg: 20, poise: 5, pierce: 1, color: 0xffe082
      });
      combat.spawnProjectile({
        owner: p, isPiercingWindArrow: true, x: p.x + lbDir.x * 3.1 + 0.55, z: p.z + lbDir.z * 3.1 + 0.45,
        vx: lbDir.x * 22, vz: lbDir.z * 22, range: 14, dmg: 35, poise: 10, pierce: 3, color: 0xa7f3d0
      });
      advance(2);
    } else if (captureId === 'p211_03_crossbow_turret_fire') {
      // Phase 2.11 Shot 3: Resculpted Auto-Crossbow Turret (tripod + brass gear + curved limbs + recoil) + sculpted bolts w/ short wakes & fleeting muzzle flashes (ZERO lasers!)
      combat.promoteActorWeapon(p, 'ranged_crossbow');
      if (partner) { partner.cdSkill1 = 99; partner.cdSkill2 = 99; }
      advance(18);
      for (var ce22 = 0; ce22 < NS.state.enemies.length; ce22++) {
        if (NS.state.enemies[ce22].rig) NS.state.enemies[ce22].rig.dispose();
      }
      NS.state.enemies = [];
      for (var cs22 = NS.state.summons.length - 1; cs22 >= 0; cs22--) NS.state.summons[cs22].timer = 0;
      advance(1);
      var cb1 = combat.spawnEnemyFromDef('moss_warden', 2.8, -1.7);
      var cb2 = combat.spawnEnemyFromDef('mist_stalker', 4.1, -0.5);
      var cb3 = combat.spawnEnemyFromDef('spore_archer', 1.8, -3.0);
      if (cb1) { cb1.x = 2.8; cb1.z = -1.7; cb1.hp = 520; cb1.maxHp = 600; }
      if (cb2) { cb2.x = 4.1; cb2.z = -0.5; cb2.hp = 330; cb2.maxHp = 400; }
      if (cb3) { cb3.x = 1.8; cb3.z = -3.0; cb3.hp = 300; cb3.maxHp = 380; }
      p.x = -3.1; p.z = 1.4; p.facing = NS.utils.dirToYaw(2.8 - p.x, -1.7 - p.z); p.actionState = 'ATK_1'; p.stateDuration = 0.4; p.stateTimer = 0.14; p.hitApplied = true;
      if (partner) { partner.x = -5.4; partner.z = 3.1; partner.cdSkill1 = 99; partner.cdSkill2 = 99; }

      var turRec = combat.spawnTurretSummon(p, -0.35, 1.35, NS.data.weapons.ranged_crossbow.skill1);
      var tYaw = NS.utils.dirToYaw(2.8 - (-0.35), -1.7 - 1.35);
      var tDir = NS.utils.yawToDir(tYaw);
      if (turRec) {
        if (turRec.head) turRec.head.rotation.y = tYaw;
        turRec.recoil = 0.14;
        if (turRec.recoilSlide) turRec.recoilSlide.position.z = -0.14;
        turRec.fireAccum = 5.0;
      }
      var pDir3 = NS.utils.yawToDir(p.facing);
      combat.spawnVfxMesh('muzzle_flash', { x: p.x + pDir3.x * 0.9, y: 1.18, z: p.z + pDir3.z * 0.9, facing: p.facing, color: 0xffca28, scale: 0.95, life: 0.8 });
      combat.spawnVfxMesh('muzzle_flash', { x: -0.35 + tDir.x * 0.68, y: 0.86, z: 1.35 + tDir.z * 0.68, facing: tYaw, color: 0xffb74d, scale: 0.88, life: 0.8 });
      // 4 sculpted metallic crossbow bolts in flight with tight golden-orange feathered wakes (ZERO laser beams!)
      combat.spawnProjectile({ owner: p, isCrossbowBolt: true, x: p.x + pDir3.x * 2.1, z: p.z + pDir3.z * 2.1, vx: pDir3.x * 24, vz: pDir3.z * 24, range: 12, dmg: 12, poise: 3, pierce: 1, color: 0xffb74d });
      combat.spawnProjectile({ owner: p, isCrossbowBolt: true, x: p.x + pDir3.x * 4.3, z: p.z + pDir3.z * 4.3, vx: pDir3.x * 24, vz: pDir3.z * 24, range: 12, dmg: 12, poise: 3, pierce: 1, color: 0xff9100 });
      combat.spawnProjectile({ owner: p, isCrossbowBolt: true, x: -0.35 + tDir.x * 1.75, z: 1.35 + tDir.z * 1.75, vx: tDir.x * 24, vz: tDir.z * 24, range: 12, dmg: 12, poise: 3, pierce: 1, color: 0xffca28 });
      combat.spawnProjectile({ owner: p, isCrossbowBolt: true, x: -0.35 + tDir.x * 3.35, z: 1.35 + tDir.z * 3.35, vx: tDir.x * 24, vz: tDir.z * 24, range: 12, dmg: 12, poise: 3, pierce: 1, color: 0xffb74d });
      if (cb1 && cb1.rig) {
        cb1.rig.triggerHit(0.8, -0.5, 0.25);
        combat.spawnVfxMesh('hit_flash_cross', { x: cb1.x - 0.25, y: 1.3, z: cb1.z + 0.25, color: 0xffca28, scale: 1.15, life: 0.9 });
      }
      advance(2);
    } else if (captureId === 'p211_04_greatsword_flame') {
      // Phase 2.11 Shot 4: Greatsword E Style-1 Lava Crack ground decal + Soft-Edge Billowing Flame Eruption + Gold Sparks + Burning Dummy (ZERO cones / ZERO thick orange rings!)
      combat.switchWeapon('melee_greatsword');
      p.x = 0.55; p.z = 0.35; p.facing = NS.utils.dirToYaw(3.8 - p.x, -1.2 - p.z);
      if (partner) { partner.x = -5.2; partner.z = 1.6; }
      advance(18);
      combat.spawnZoneSummon({ owner: p, x: p.x, z: p.z, radius: 3.1, duration: 6.0, tickInterval: 5.0, tickDmg: 10, tickPoise: 0, burnSec: 4.0, color: 0xff5722 });
      combat.spawnVfxMesh('titan_flame_pillar', { x: p.x, z: p.z, life: 1.6 });
      for (var gs4 = 0; gs4 < 14; gs4++) {
        var ga4 = (gs4 / 14) * Math.PI * 2;
        combat.spawnVfxMesh(gs4 % 4 === 0 ? 'rock_chunk' : 'lava_spark', {
          x: p.x + Math.cos(ga4) * (0.9 + (gs4 % 3) * 0.45), y: 0.55 + (gs4 % 4) * 0.55, z: p.z + Math.sin(ga4) * (0.9 + (gs4 % 3) * 0.45),
          vx: Math.cos(ga4) * 3.1, vy: 3.8, vz: Math.sin(ga4) * 3.1, gravity: -12,
          color: gs4 % 4 === 0 ? 0x6b5c4d : 0xffd54f, radius: 0.22, life: 1.4
        });
      }
      var dum4 = NS.state.enemies[0];
      if (dum4) dum4.burnTimer = 6.0;
      p.actionState = 'SKILL2'; p.stateDuration = 0.6; p.stateTimer = 0.28; p.hitApplied = true;
      advance(4);
    } else if (captureId === 'p211_05_magicbow_vortex_lightning') {
      // Phase 2.11 Shot 5: Magic Bow cyan-violet Energy Arrows w/ Fake Bloom + Style-1 Spinning Nebula Vortex + Ultra-Thin Blue-White Branching Chain Lightning + Crackling Shock Filaments!
      combat.promoteActorWeapon(p, 'ranged_magicbow');
      if (partner) { partner.cdSkill1 = 99; partner.cdSkill2 = 99; }
      advance(18);
      for (var ce25 = 0; ce25 < NS.state.enemies.length; ce25++) {
        if (NS.state.enemies[ce25].rig) NS.state.enemies[ce25].rig.dispose();
      }
      NS.state.enemies = [];
      for (var cs25 = NS.state.summons.length - 1; cs25 >= 0; cs25--) NS.state.summons[cs25].timer = 0;
      advance(1);
      var mb1 = combat.spawnEnemyFromDef('moss_warden', -1.4, -2.3);
      var mb2 = combat.spawnEnemyFromDef('mist_stalker', 1.4, -2.7);
      var mb3 = combat.spawnEnemyFromDef('spore_archer', 3.1, -0.5);
      var mb4 = combat.spawnEnemyFromDef('mist_stalker', 0.9, 0.4);
      var mbList = [mb1, mb2, mb3, mb4];
      var mbCoords = [[-1.4, -2.3], [1.4, -2.7], [3.1, -0.5], [0.9, 0.4]];
      for (var mbi = 0; mbi < mbList.length; mbi++) {
        if (!mbList[mbi]) continue;
        mbList[mbi].x = mbCoords[mbi][0]; mbList[mbi].z = mbCoords[mbi][1];
        mbList[mbi].hp = 520; mbList[mbi].maxHp = 600;
        mbList[mbi].shockVulnTimer = 6.0;
        mbList[mbi].facing = 0;
      }
      p.x = -3.7; p.z = 2.0; p.facing = NS.utils.dirToYaw(-0.2 - p.x, -1.3 - p.z); p.actionState = 'IDLE'; p.lightningBuffTimer = 6.0;
      if (partner) { partner.x = -5.4; partner.z = 3.2; partner.cdSkill1 = 99; partner.cdSkill2 = 99; }

      combat.spawnZoneSummon({
        owner: p, kind: 'vortex', x: -0.2, z: -1.3, radius: 3.0, duration: 6.0,
        pullSpeed: 0, tickInterval: 5.0, tickDmg: 5, tickPoise: 0, color: 0x38d9ff
      });
      var mbDir5 = NS.utils.yawToDir(p.facing);
      combat.spawnProjectile({
        owner: p, isEnergyArrow: true, x: p.x + mbDir5.x * 1.4, z: p.z + mbDir5.z * 1.4,
        vx: mbDir5.x * 20, vz: mbDir5.z * 20, range: 12, dmg: 20, poise: 5, pierce: 1, color: 0x38d9ff
      });
      combat.spawnProjectile({
        owner: p, isBouncingArrow: true, carryChainLightning: true, x: p.x + mbDir5.x * 2.9 + 0.45, z: p.z + mbDir5.z * 2.9 + 0.4,
        vx: mbDir5.x * 20, vz: mbDir5.z * 20, range: 12, dmg: 35, poise: 10, pierce: 1, color: 0xe879f9
      });
      // Razor-thin dual-layer high-intensity blue-white branching chain lightning arcs
      combat.spawnVfxMesh('jagged_lightning', { x1: -1.4, y1: 1.5, z1: -2.3, x2: 1.4, y2: 1.3, z2: -2.7, color: 0x38d9ff, coreColor: 0xffffff, branches: true, thickness: 1.0, life: 1.2 });
      combat.spawnVfxMesh('jagged_lightning', { x1: 1.4, y1: 1.3, z1: -2.7, x2: 3.1, y2: 1.3, z2: -0.5, color: 0x38d9ff, coreColor: 0xffffff, branches: true, thickness: 0.96, life: 1.2 });
      combat.spawnVfxMesh('jagged_lightning', { x1: 3.1, y1: 1.3, z1: -0.5, x2: 0.9, y2: 1.3, z2: 0.4, color: 0x67e8f9, coreColor: 0xffffff, branches: true, thickness: 0.94, life: 1.2 });
      combat.spawnVfxMesh('hit_flash_cross', { x: 1.4, y: 1.35, z: -2.7, color: 0x7dd3fc, scale: 1.15, life: 1.0 });
      advance(5);
    } else if (captureId === 'p3a_01_lobby_meta_844x390') {
      // Phase 3A Shot 1: Mobile Landscape 844x390 Lobby with #lobby-meta-bar + unlocked 3D Specialized Skin worn by hero beside campfire!
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.currencies = { dust: 145, core: 120, coin: 95 };
      NS.state.meta.achievements = ['ach_first_run', 'ach_first_clear', 'ach_no_hit_room'];
      NS.state.meta.cosmetics.unlockedSkins = ['skin_default', 'skin_mist_warden', 'skin_frost_phantom'];
      NS.state.meta.equippedSkin = 'skin_mist_warden';
      NS.state.meta.cosmetics.equippedSkin = 'skin_mist_warden';
      combat.switchWeapon('melee_greatsword');
      combat.syncMetaToActors();
      p.x = 0.2; p.z = 0.9; p.facing = NS.utils.dirToYaw(-0.4, 1.0);
      if (partner) { partner.x = -4.6; partner.z = 0.9; }
      advance(18);
    } else if (captureId === 'p3a_02_talent_tree') {
      // Phase 3A Shot 2: 3-Tree 3-Currency Talent Modal showcasing Offense/Survival/Utility tabs, currency pills, level pips & 100% free refund
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.currencies = { dust: 165, core: 140, coin: 115 };
      NS.state.meta.talents.surv_hp = 2;
      NS.state.meta.talents.surv_shield = 1;
      NS.state.meta.talents.off_atk = 2;
      NS.state.meta.talents.off_poise = 1;
      NS.state.meta.talents.util_gold = 2;
      combat.syncMetaToActors();
      advance(10);
      if (ui && ui.openMetaModal) ui.openMetaModal('talent', 'offense');
    } else if (captureId === 'p3a_03_skin_cloud_modal') {
      // Phase 3A Shot 3: Achievements & Unlocked 3D Specialized Skins Modal with 3D Magma Titan equipped live on hero!
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.currencies = { dust: 210, core: 185, coin: 160 };
      NS.state.meta.stats.totalRuns = 6;
      NS.state.meta.stats.totalClears = 2;
      NS.state.meta.stats.bestNoHitRooms = 2;
      NS.state.meta.stats.totalPoiseBreaks = 9;
      NS.state.meta.stats.totalKills = 42;
      NS.state.meta.stats.maxLevelReached = 6;
      NS.state.meta.achievements = ['ach_first_run', 'ach_first_clear', 'ach_no_hit_room', 'ach_poise_5', 'ach_level_6'];
      NS.state.meta.cosmetics.unlockedSkins = ['skin_default', 'skin_mist_warden', 'skin_frost_phantom', 'skin_magma_titan'];
      NS.state.meta.equippedSkin = 'skin_magma_titan';
      NS.state.meta.cosmetics.equippedSkin = 'skin_magma_titan';
      combat.switchWeapon('melee_greatsword');
      combat.syncMetaToActors();
      p.x = 0.0; p.z = 1.1; p.facing = 0.25;
      advance(10);
      if (ui && ui.openMetaModal) ui.openMetaModal('ach_skin', 'skins');
    } else if (captureId === 'p3a_04_cloud_modal') {
      // Phase 3A Extra Verification Shot: Supabase Option A Cloud Sync & Base64 Backup Code Modal
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.playerHandle = 'DuoHero_01';
      NS.state.meta.currencies = { dust: 165, core: 140, coin: 115 };
      advance(8);
      if (ui && ui.openMetaModal) ui.openMetaModal('cloud');
    } else if (captureId === 'p3b_01_coop_lobby_modal') {
      // Phase 3B Shot 1 (844x390): Mobile Landscape Co-op Lobby Room Modal with 4-char Room Code K7M9, ?room=K7M9 invite & live peer beside campfire
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.playerHandle = '炎刃房主';
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.roomCode = 'K7M9';
      NS.state.coop.transportName = 'supabase_realtime';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.peerHandle = '星語遊俠';
      NS.state.coop.peerActivity = '大廳待機';
      combat.switchWeapon('melee_greatsword');
      if (partner) {
        partner.name = '星語遊俠';
        partner.x = -1.6; partner.z = 0.7; partner.facing = 0.4;
        if (partner.rig) partner.rig.group.position.set(partner.x, 0, partner.z);
      }
      p.x = 0.4; p.z = 1.0; p.facing = -0.35;
      advance(10);
      if (ui && ui.openMetaModal) ui.openMetaModal('coop');
    } else if (captureId === 'p3b_02_coop_combat_sync') {
      // Phase 3B Shot 2 (1280x720): Real-time 2-Player Co-op Combat vs 1.15x HP Ancient Treant Boss + Real Teammate Dual HP & Synchronized Skills
      NS.state.run.mode = 'coop';
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.roomCode = 'K7M9';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.peerHandle = '星語遊俠';
      NS.state.coop.peerActivity = '戰鬥中';
      combat.debugJumpRoom('ch1_treant_sanctum');
      if (ui && ui.hideRunModal) ui.hideRunModal();
      combat.promoteActorWeapon(p, 'melee_greatsword');
      p.x = -1.5; p.z = 0.4; p.facing = NS.utils.dirToYaw(1.5, -4.6); p.actionState = 'SKILL2'; p.stateDuration = 0.6; p.stateTimer = 0.25; p.hitApplied = true;
      if (partner) {
        combat.promoteActorWeapon(partner, 'ranged_magicbow');
        partner.name = '星語遊俠';
        partner.x = 2.6; partner.z = 1.1; partner.facing = NS.utils.dirToYaw(-2.6, -5.3);
        partner.hp = Math.round(partner.maxHp * 0.86);
        partner.shieldHp = 40;
        partner.shieldTimer = 8.0;
        if (partner.rig) {
          partner.rig.group.position.set(partner.x, 0, partner.z);
          partner.rig.group.rotation.y = partner.facing;
        }
      }
      var cBossShot = NS.state.enemies[0];
      if (cBossShot) {
        cBossShot.x = 0; cBossShot.z = -4.2; cBossShot.facing = 0;
        cBossShot.hp = Math.round(cBossShot.maxHp * 0.72);
        cBossShot.poise = Math.round(cBossShot.maxPoise * 0.35);
        cBossShot.shockVulnTimer = 5.0;
        if (cBossShot.rig) cBossShot.rig.triggerHit(0.4, -0.9, 0.35);
        combat.spawnVfxMesh('titan_flame_pillar', { x: -0.9, z: -3.2, life: 1.4 });
        combat.spawnVfxMesh('jagged_lightning', { x1: 2.6, y1: 1.35, z1: 0.7, x2: 0, y2: 2.0, z2: -4.2, color: 0x38d9ff, coreColor: 0xffffff, branches: true, thickness: 1.1, life: 1.2 });
        combat.spawnVfxMesh('hit_flash_cross', { x: 0, y: 1.9, z: -3.8, color: 0xffd54f, scale: 1.4, life: 1.0 });
      }
      advance(3);
    } else if (captureId === 'p3b_03_coop_waiting_takeover') {
      // Phase 3B Shot 3 (1280x720): Non-Combat Portal Open + Bidirectional 15s AI Takeover / Host Migration Banner + Partner AI Takeover Badge
      NS.state.run.mode = 'coop';
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.roomCode = 'K7M9';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = true;
      NS.state.coop.hostMigrated = true;
      NS.state.coop.peerHandle = '炎刃原房主';
      NS.state.coop.peerActivity = 'AI接管';
      NS.state.coop.statusBanner = '原房主逾時，您已自動接管房主權限（原房主由 AI 接管）';
      NS.state.coop.statusTone = 'is-ai';
      for (var ce3b = 0; ce3b < NS.state.enemies.length; ce3b++) {
        if (NS.state.enemies[ce3b].rig) NS.state.enemies[ce3b].rig.dispose();
      }
      NS.state.enemies = [];
      NS.state.run.waveQueue = [];
      NS.state.run.portalOpen = true;
      NS.state.mode = 'noncombat';
      if (ui && ui.onModeChanged) ui.onModeChanged('noncombat');
      combat.promoteActorWeapon(p, 'ranged_longbow');
      p.x = -1.2; p.z = 1.4; p.facing = Math.PI;
      if (partner) {
        combat.promoteActorWeapon(partner, 'melee_shield');
        partner.name = '炎刃原房主';
        partner.x = 1.5; partner.z = 0.8; partner.facing = Math.PI;
        partner.hp = Math.round(partner.maxHp * 0.78);
        if (partner.rig) {
          partner.rig.group.position.set(partner.x, 0, partner.z);
          partner.rig.group.rotation.y = partner.facing;
        }
      }
      advance(4);
    } else if (captureId === 'p3b1_01_proximity_shop_844x390') {
      // Phase 3B.1 Shot 1 (844x390): Shop room entry without auto-modal, player walks close to stall carpet -> golden ground ring + 🛒 逛商店 [F] CTA!
      p.x = 0.0; p.z = 0.25; p.facing = Math.PI;
      if (partner) { partner.x = -2.2; partner.z = 1.1; partner.facing = Math.PI; }
      advance(8);
    } else if (captureId === 'p3b1_02_upgrade_card_modal') {
      // Phase 3B.1 Shot 2 (1280x720): Emerald/Sky-Blue Upgrade Card Modal with 獎勵 1/2, Lv.2 -> Lv.3 5-pip bars & 0.8s anti-misclick lock bar (NO reroll!)
      combat.promoteActorWeapon(p, 'melee_greatsword');
      var uCardIds = Object.keys((NS.data.cards && NS.data.cards.upgradeCards) || {});
      for (var uci = 0; uci < uCardIds.length; uci++) {
        p.upgradeCards[uCardIds[uci]] = 2;
      }
      combat.grantSharedXp(220);
      NS.state.run.waveQueue = [];
      for (var ce3b1u = 0; ce3b1u < NS.state.enemies.length; ce3b1u++) {
        NS.state.enemies[ce3b1u].hp = 0;
        if (NS.state.enemies[ce3b1u].rig) NS.state.enemies[ce3b1u].rig.dispose();
      }
      NS.state.enemies = [];
      advance(1);
    } else if (captureId === 'p3b1_03_stage_card_modal') {
      // Phase 3B.1 Shot 3 (1280x720): Vivid Purple/Warm Gold Stage Card Modal with 獎勵 2/2, rarity ribbons & prominent Fate Reroll button!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      p.gold = 140;
      p.freeRerollsLeft = 1;
      combat.grantSharedXp(220);
      NS.state.run.waveQueue = [];
      for (var ce3b1s = 0; ce3b1s < NS.state.enemies.length; ce3b1s++) {
        NS.state.enemies[ce3b1s].hp = 0;
        if (NS.state.enemies[ce3b1s].rig) NS.state.enemies[ce3b1s].rig.dispose();
      }
      NS.state.enemies = [];
      advance(1);
      if (ui && ui.advanceDraftLockForTest) ui.advanceDraftLockForTest(900);
      if (NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'upgrade') {
        combat.pickUpgradeCard(NS.state.run.activeDraft.choices[0].id);
      }
      if (ui && ui.advanceDraftLockForTest) ui.advanceDraftLockForTest(900);
    } else if (captureId === 'p3b1_04_nickname_coop_hud') {
      // Phase 3B.1 Shot 4 (1280x720): Co-op Boss Combat showcasing Chinese+Symbol+Emoji Nickname (星語★劍士🔥) on top-left & 3D overhead HUD + exact 1.15x Boss HP (~2151)!
      NS.state.meta.displayName = '炎刃旅人';
      p.name = '炎刃旅人';
      NS.state.run.mode = 'coop';
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.roomCode = 'K7M9';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.peerHandle = '星語★劍士🔥';
      NS.state.coop.peerActivity = '戰鬥中';
      combat.debugJumpRoom('ch1_treant_sanctum');
      if (ui && ui.hideRunModal) ui.hideRunModal();
      combat.promoteActorWeapon(p, 'melee_greatsword');
      p.x = -1.6; p.z = 0.4; p.facing = NS.utils.dirToYaw(1.6, -4.6); p.actionState = 'SKILL2'; p.stateDuration = 0.6; p.stateTimer = 0.25; p.hitApplied = true;
      if (partner) {
        combat.promoteActorWeapon(partner, 'ranged_magicbow');
        partner.name = '星語★劍士🔥';
        partner.x = 2.6; partner.z = 1.0; partner.facing = NS.utils.dirToYaw(-2.6, -5.2);
        partner.hp = Math.round(partner.maxHp * 0.88);
        partner.shieldHp = 45;
        partner.shieldTimer = 8.0;
        if (partner.rig) {
          partner.rig.group.position.set(partner.x, 0, partner.z);
          partner.rig.group.rotation.y = partner.facing;
        }
      }
      var b3b1 = NS.state.enemies[0];
      if (b3b1) {
        b3b1.x = 0; b3b1.z = -4.2; b3b1.facing = 0;
        b3b1.hp = b3b1.maxHp; // Show exact 2151 / 2151 (1.15x of 1870!)
        b3b1.poise = Math.round(b3b1.maxPoise * 0.42);
        b3b1.shockVulnTimer = 5.0;
        combat.spawnVfxMesh('titan_flame_pillar', { x: -0.9, z: -3.1, life: 1.4 });
        combat.spawnVfxMesh('jagged_lightning', { x1: 2.6, y1: 1.35, z1: 0.7, x2: 0, y2: 2.0, z2: -4.2, color: 0x38d9ff, coreColor: 0xffffff, branches: true, thickness: 1.1, life: 1.2 });
      }
      advance(3);
    } else if (captureId === 'p3b3_02_shield_dualblade_swings') {
      // Phase 3B.3 Shot 2 (1280x720): Heroic Sword & Shield 130° Silver-Gold Crescent Slash + Dualblade X-Scissor Electric-Cyan Crescent facing enemies!
      combat.debugJumpRoom('ch1_moss_courtyard');
      if (ui && ui.hideRunModal) ui.hideRunModal();
      combat.promoteActorWeapon(p, 'melee_shield');
      p.x = -1.75; p.z = 1.15; p.facing = Math.PI - 0.34;
      p.actionState = 'ATK_1'; p.activeComboIdx = 0; p.stateDuration = 0.30; p.stateTimer = 0.14; p.hitApplied = true;
      if (p.rig) {
        p.rig.group.position.set(p.x, 0, p.z);
        p.rig.group.rotation.set(0, p.facing, 0);
        p.rig.updatePose('ATK_1', 0.46, fixedDt, { comboIdx: 0 });
      }
      combat.spawnVfxMesh('crescent_slash', {
        x: p.x, y: 1.08, z: p.z, facing: p.facing,
        radius: 2.85, arc: 2.42, bandWidth: 1.02, sweepDir: 1, tiltZ: -0.16,
        color: 0xf59e0b, coreColor: 0xfef3c7, life: 1.2
      });
      if (partner) {
        combat.promoteActorWeapon(partner, 'melee_dualblade');
        partner.name = '雙刃影襲';
        partner.x = 1.75; partner.z = 1.15; partner.facing = Math.PI + 0.34;
        partner.actionState = 'ATK_3'; partner.activeComboIdx = 2; partner.stateDuration = 0.24; partner.stateTimer = 0.13; partner.hitApplied = true;
        if (partner.rig) {
          partner.rig.group.position.set(partner.x, 0, partner.z);
          partner.rig.group.rotation.set(0, partner.facing, 0);
          partner.rig.updatePose('ATK_3', 0.56, fixedDt, { comboIdx: 2 });
        }
        combat.spawnVfxMesh('crescent_slash', {
          x: partner.x, y: 1.08, z: partner.z, facing: partner.facing,
          radius: 2.85, arc: 2.38, bandWidth: 0.96, tiltZ: 0.56, doubleX: true,
          color: 0x06b6d4, coreColor: 0x67e8f9, life: 1.2
        });
      }
      if (NS.state.enemies.length > 0) {
        NS.state.enemies[0].x = -0.8; NS.state.enemies[0].z = -1.35;
        if (NS.state.enemies[0].rig) NS.state.enemies[0].rig.group.position.set(-0.8, 0, -1.35);
      }
      if (NS.state.enemies.length > 1) {
        NS.state.enemies[1].x = 0.9; NS.state.enemies[1].z = -1.35;
        if (NS.state.enemies[1].rig) NS.state.enemies[1].rig.group.position.set(0.9, 0, -1.35);
      }
    } else if (captureId === 'p3b4_01_coop_comp_lock_swap') {
      // Phase 3B.4 Shot 1 (844x390 Mobile Landscape): Co-op Modal showing Double-Melee Conflict Warning, Disabled Launch Button & One-Click Quick-Fix!
      NS.state.meta.displayName = '鐵壁★1P';
      p.name = '鐵壁★1P';
      combat.switchWeapon('melee_greatsword');
      if (partner) {
        combat.promoteActorWeapon(partner, 'melee_dualblade');
        partner.name = '雙刃★2P';
      }
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.localSlot = 'P1';
      NS.state.coop.remoteSlot = 'P2';
      NS.state.coop.roomCode = 'K7M9';
      NS.state.coop.channelStatus = 'SUBSCRIBED';
      NS.state.coop.transportName = 'supabase_realtime';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.peerHandle = '雙刃★2P';
      NS.state.coop.peerActivity = '大廳待機';
      if (ui && ui.openMetaModal) ui.openMetaModal('coop');
      advance(2);
    }

    var camTarget = (captureId === '08_treant_sanctum_hit' || captureId === 'p3b_02_coop_combat_sync' || captureId === 'p3b1_04_nickname_coop_hud')
      ? { x: 0, z: -2.0 }
      : (captureId === 'p3b3_02_shield_dualblade_swings')
        ? { x: 0.0, z: 0.4 }
      : (captureId === 'p3b1_01_proximity_shop_844x390')
        ? { x: 0, z: -1.4 }
      : (captureId === 'p210_03_vfx_melee')
        ? { x: 0.6, z: -0.9 }
        : (captureId === 'p210_04_vfx_ranged_status')
          ? { x: 0.1, z: -0.6 }
          : (captureId === 'p211_01_lobby_floor_dummy_hit')
            ? { x: 0.75, z: -1.1 }
            : (captureId === 'p211_02_longbow_arrow_rain')
              ? { x: -0.1, z: -0.3 }
              : (captureId === 'p211_03_crossbow_turret_fire')
                ? { x: 0.15, z: -0.15 }
                : (captureId === 'p211_04_greatsword_flame')
                  ? { x: 1.2, z: -0.35 }
                  : (captureId === 'p211_05_magicbow_vortex_lightning')
                    ? { x: -0.1, z: -0.35 }
                    : (captureId === '05_ancient_spring_collision' || captureId === '06_merchant_camp_collision' || captureId === '07_shelter_fire_collision')
                      ? { x: p.x, z: p.z - 1.4 }
                      : (captureId === '01_lobby')
                        ? { x: 0.2, z: -0.4 }
                        : { x: p.x, z: p.z - 1.8 };
    if (NS.engine.camera) {
      for (var ci = 0; ci < 90; ci++) NS.engine.camera.update(fixedDt, camTarget, { x: 0, z: 0 });
    }
    if (ui) ui.syncHud(NS.state, fixedDt);
    if (NS.state.renderer.webgl && NS.state.renderer.scene && NS.state.renderer.camera) {
      NS.state.renderer.webgl.render(NS.state.renderer.scene, NS.state.renderer.camera);
    }
    NS.state.captureFrozen = true; // freeze exact verification pose while keeping WebGL frame painted!
  }

  function start() {
    if (!preflightCheck()) return false;
    try {
      initWebGL();
    } catch (err) {
      reportFatal('WebGL 引擎啟動失敗', err && err.stack ? err.stack : String(err));
      return false;
    }

    if (NS.config.flags.smoketest) {
      runSmokeTest(300);
    } else if (NS.config.flags.layoutaudit) {
      runMobileLayoutAudit();
    } else if (NS.config.IS_LOCAL_DEV && NS.config.flags.captureScene) {
      applyLocalCaptureScenario(NS.config.flags.captureScene);
    }

    _running = true;
    _lastFrameTs = 0;
    _rafId = window.requestAnimationFrame(frameLoop);
    return true;
  }

  function destroy() {
    _running = false;
    if (_rafId) window.cancelAnimationFrame(_rafId);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('orientationchange', handleResize);
    if (NS.engine.ui) NS.engine.ui.dispose();
    if (NS.engine.combat) NS.engine.combat.dispose();
    if (NS.engine.audio) NS.engine.audio.dispose();
    if (NS.state.renderer.webgl) NS.state.renderer.webgl.dispose();
  }

  NS.engine.boot = {
    preflightCheck: preflightCheck,
    start: start,
    pause: pause,
    resume: resume,
    getTargetFps: getTargetFps,
    setTargetFps: setTargetFps,
    toggleTargetFps: toggleTargetFps,
    runSmokeTest: runSmokeTest,
    runMobileLayoutAudit: runMobileLayoutAudit,
    destroy: destroy
  };

  function bootstrapWhenReady() {
    if (typeof NS._whenThreeReady === 'function') {
      NS._whenThreeReady(function (ok, errMsg) {
        if (!ok) {
          reportFatal('Three.js 載入失敗（CDN 與本機備援皆無法載入）', errMsg || '請確認網路連線或 vendor/three.min.js 是否存在。');
          return;
        }
        start();
      });
    } else {
      start();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrapWhenReady);
  } else {
    bootstrapWhenReady();
  }
})();
