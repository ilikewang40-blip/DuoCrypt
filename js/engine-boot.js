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
    if (NS.engine.rig && NS.engine.rig.ensureForgeEnvMap) {
      NS.engine.rig.ensureForgeEnvMap(THREE, renderer);
    }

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
      var modsAdditiveCheck = Math.abs(p.computedMods.dmgPct - 0.25) < 0.001 && Math.abs(p.computedMods.chargeDmgPct - 0.12) < 0.001;
      dummy.hp = dummy.maxHp; dummy.poise = dummy.maxPoise; dummy.stunTimer = 0; dummy.frozenTimer = 0; dummy.shockVulnTimer = 0; dummy.armorShredTimer = 0; dummy.burnTimer = 0;
      p.x = dummy.x - 2.2; p.z = dummy.z; p.actionState = 'IDLE'; p.stats.dmgDealt = 0;
      combat.actorStartCharge(p, { x: 1, z: 0 });
      combat.actorReleaseCharge(p, { x: 1, z: 0 });
      simFrames(14);
      var additiveHitOk = (p.stats.dmgDealt === 130 || p.stats.dmgDealt === 241);
      p.upgradeCards = {}; p.stageCards = []; dummy.burnTimer = 0;
      combat.switchWeapon('melee_greatsword');

      var sCh1R1 = NS.data.chapters.getRoomScaling(0, 0, 1);
      var sCh1R6 = NS.data.chapters.getRoomScaling(0, 5, 1);
      var sCh2R1 = NS.data.chapters.getRoomScaling(1, 0, 1);
      var sCh3R1 = NS.data.chapters.getRoomScaling(2, 0, 1);
      var scalingContinuousOk = (
        Math.abs(sCh1R1.hpMult - 1.00) < 0.001 &&
        Math.abs(sCh1R6.hpMult - 2.30) < 0.001 &&
        Math.abs(sCh1R6.atkMult - 1.60) < 0.001 &&
        Math.abs(sCh2R1.hpMult - 2.55) < 0.001 &&
        Math.abs(sCh3R1.hpMult - 4.35) < 0.001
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

      // === CHECK 15: Phase 3A/3C Meta 3-Trees/3-Currencies, Additive ATK, Anti-Tamper Clamping, Skin 3D No-Clip, SHA-256 & Backup Code ===
      var saveApi = NS.engine.save;
      var metaData = NS.data.meta;
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.currencies = { crystal: 200, melee_seal: 200, ranged_glyph: 200 };
      saveApi.saveLocal(NS.state.meta);

      var u1 = saveApi.upgradeTalent('com_t1_hp');
      var u2 = saveApi.upgradeTalent('com_t1_hp');
      var u3 = saveApi.upgradeTalent('mel_t1_atk');
      var u4 = saveApi.upgradeTalent('mel_t1_atk');
      var u5 = saveApi.upgradeTalent('rng_t1_atk');
      var u6 = saveApi.upgradeTalent('rng_t1_atk');
      var treesUpgradeOk = !!(u1.ok && u2.ok && u3.ok && u4.ok && u5.ok && u6.ok &&
        NS.state.meta.talents.com_t1_hp === 2 &&
        NS.state.meta.talents.mel_t1_atk === 2 &&
        NS.state.meta.talents.rng_t1_atk === 2 &&
        NS.state.meta.currencies.crystal === 130 &&
        NS.state.meta.currencies.melee_seal === 130 &&
        NS.state.meta.currencies.ranged_glyph === 130);

      // Additive Talent ATK verification: mel_t1_atk Lv.2 (+0.08) + atk_up Lv.5 (+0.25) MUST equal 0.33 (strictly additive!)
      combat.switchWeapon('melee_shield');
      p.upgradeCards = { atk_up: 5 };
      p.stageCards = [];
      p.relics = [];
      combat.recomputeActorMods(p);
      var additiveTalentOk = Math.abs((p.computedMods.dmgPct || 0) - 0.33) < 0.0005;
      p.upgradeCards = {};
      combat.recomputeActorMods(p);

      // Free 100% refund reset check
      var rst = saveApi.resetTalents(null);
      var refundExactOk = !!(rst.ok &&
        NS.state.meta.currencies.crystal === 200 &&
        NS.state.meta.currencies.melee_seal === 200 &&
        NS.state.meta.currencies.ranged_glyph === 200 &&
        NS.state.meta.talents.com_t1_hp === 0 &&
        NS.state.meta.talents.mel_t1_atk === 0 &&
        NS.state.meta.talents.rng_t1_atk === 0);

      // Anti-tamper clamping & ghost ID removal check (v2 schema)
      var poisoned = {
        saveVersion: 2,
        playerHandle: '<script>alert(1)</script>',
        currencies: { crystal: NaN, melee_seal: -500, ranged_glyph: 99999999 },
        talents: { mel_t1_atk: 99, com_t1_hp: -5, ghost_talent_xyz: 3 },
        achievements: ['ach_first_clear', 'ghost_ach_999'],
        equippedSkin: 'ghost_skin_xyz',
        cosmetics: { gender: 'invalid', hairColor: 'javascript:bad', unlockedSkins: ['ghost_skin_xyz'] }
      };
      var sanitized = saveApi.sanitizeMetaSave(poisoned);
      var antiTamperOk = (
        sanitized.saveVersion === 2 &&
        sanitized.playerHandle === '' &&
        sanitized.currencies.crystal === 0 &&
        sanitized.currencies.melee_seal === 0 &&
        sanitized.currencies.ranged_glyph === 999999 &&
        sanitized.talents.mel_t1_atk === 5 &&
        sanitized.talents.com_t1_hp === 0 &&
        !Object.prototype.hasOwnProperty.call(sanitized.talents, 'ghost_talent_xyz') &&
        sanitized.achievements.indexOf('ach_first_clear') !== -1 &&
        sanitized.achievements.indexOf('ghost_ach_999') === -1 &&
        sanitized.equippedSkin === 'skin_default' &&
        sanitized.cosmetics.unlockedSkins.indexOf('ghost_skin_xyz') === -1
      );

      // Mastery Skin unlock & equip -> verify No-Clip Clear remains 100% intact!
      NS.state.meta.stats.totalClears = 1;
      NS.state.meta.weaponClears.melee_shield.diff_1 = ['ch1_mist'];
      NS.state.meta.weaponClears.ranged_longbow.diff_1 = ['ch1_mist'];
      var unlockedNow = metaData.evaluateAchievements(NS.state.meta);
      var eqRes = saveApi.equipSkin('skin_sh_t1', 'melee_shield');
      var eqLbRes = saveApi.equipSkin('skin_lb_t1', 'ranged_longbow');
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
        eqRes.ok && eqLbRes.ok &&
        NS.state.meta.cosmetics.equippedByBranch.melee_shield === 'skin_sh_t1' &&
        skinBowClips === 0 &&
        skinShOverlaps === 0
      );

      // Pure JS SHA-256 FIPS 180-4 test vectors verification
      var shaEmpty = saveApi.sha256Pure('');
      var shaAbc = saveApi.sha256Pure('abc');
      var shaUtf8 = saveApi.sha256Pure('地城雙契:DuoCrypt:v0.3.10');
      var sha256Ok = (
        shaEmpty === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' &&
        shaAbc === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' &&
        /^[0-9a-f]{64}$/.test(shaUtf8)
      );

      // Base64 Backup Code Export/Import Round-Trip + Corrupted Input Rejection (v2)
      NS.state.meta.playerHandle = 'Hero_3C';
      NS.state.meta.currencies.crystal = 123;
      saveApi.upgradeTalent('com_t1_hp');
      var bkCode = saveApi.exportBackupCode();
      NS.state.meta = NS.createDefaultMetaSave();
      var impOkRes = saveApi.importBackupCode(bkCode);
      var backupRoundTripOk = !!(
        impOkRes.ok &&
        NS.state.meta.saveVersion === 2 &&
        NS.state.meta.playerHandle === 'Hero_3C' &&
        NS.state.meta.talents.com_t1_hp === 1 &&
        NS.state.meta.cosmetics.equippedByBranch.melee_shield === 'skin_sh_t1' &&
        NS.state.meta.achievements.indexOf('ach_first_clear') !== -1
      );
      var badRes1 = saveApi.importBackupCode('DC2:!!!NOT_VALID_BASE64!!!');
      var badRes2 = saveApi.importBackupCode('{corrupted_json');
      var corruptRecoverOk = (!badRes1.ok && !badRes2.ok && NS.state.meta.playerHandle === 'Hero_3C');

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

      // === CHECK 21: Phase 3C Meta v2 Migration, Role Currencies, Vertical 3-Tier Direct Switch, Lv.4 Dynamic Activation, 18 Skins + Aura, Strict Unlock Intersection & Boss Mechanics ===
      var phase3cCheck = { passed: false };
      {
        var save3c = NS.engine.save;
        var meta3c = NS.data.meta;
        var net3c = NS.engine.net;

        // 21a. saveVersion < 2 clean migration (preserves displayName/playerHandle/settings, resets old currencies/talents/skins/unlocks)
        var legacyV1 = {
          saveVersion: 1,
          playerHandle: 'VetHero_01',
          displayName: '資深旅人★',
          currencies: { dust: 999, core: 888, coin: 777 },
          unlockedDifficulty: 3,
          talents: { surv_hp: 5, off_atk: 5 },
          settings: { volume: 55, muted: true },
          cosmetics: { gender: 'female', hairColor: '#d8dee9', outfitColor: '#9e2a2b', unlockedSkins: ['skin_default', 'skin_void_herald'] }
        };
        var mig = save3c.sanitizeMetaSave(legacyV1);
        var v2MigrateOk = !!(
          mig.saveVersion === 2 &&
          mig.playerHandle === 'VetHero_01' &&
          mig.displayName === '資深旅人★' &&
          mig.settings.volume === 55 && mig.settings.muted === true &&
          mig.currencies.crystal === 0 && mig.currencies.melee_seal === 0 && mig.currencies.ranged_glyph === 0 &&
          mig.unlockedChapter === 1 && mig.unlockedDifficulty === 1 &&
          mig.talents.com_t1_hp === 0 && mig.talents.mel_t1_atk === 0 &&
          mig.cosmetics.unlockedSkins.length === 1 && mig.cosmetics.unlockedSkins[0] === 'skin_default'
        );

        // 21b. Role-exclusive currency payouts & Ch1 Diff I economy (45-55 base clear, +25 first clear, cannot max T1 380 in 1 run!)
        NS.state.meta = NS.createDefaultMetaSave();
        combat.switchWeapon('melee_shield');
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo' });
        NS.state.run.countedRoomsCleared = 5;
        NS.state.run.killsThisRun = 20;
        p.stats.poiseBreaks = 2;
        var sumMelee = combat.finalizeRunSummary(true, 'clear');
        var ch1ClearReward = sumMelee ? sumMelee.baseCurrencyReward : 0;
        var meleeClearOk = !!(
          sumMelee &&
          ch1ClearReward >= 45 && ch1ClearReward <= 55 &&
          sumMelee.firstClearBonus === 25 &&
          sumMelee.earnedCurrencies.crystal === ch1ClearReward + 25 &&
          sumMelee.earnedCurrencies.melee_seal === ch1ClearReward + 25 &&
          sumMelee.earnedCurrencies.ranged_glyph === 0 &&
          sumMelee.earnedCurrencies.melee_seal < 380
        );
        combat.returnToLobby();
        combat.switchWeapon('ranged_longbow');
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo' });
        NS.state.run.countedRoomsCleared = 5;
        NS.state.run.killsThisRun = 18;
        var sumRanged = combat.finalizeRunSummary(true, 'clear');
        var rangedClearOk = !!(
          sumRanged &&
          sumRanged.baseCurrencyReward >= 45 && sumRanged.baseCurrencyReward <= 55 &&
          sumRanged.firstClearBonus === 0 &&
          sumRanged.earnedCurrencies.crystal === sumRanged.baseCurrencyReward &&
          sumRanged.earnedCurrencies.ranged_glyph === sumRanged.baseCurrencyReward &&
          sumRanged.earnedCurrencies.melee_seal === 0
        );
        var roleCurrencyOk = meleeClearOk && rangedClearOk;
        var clearEconOk = (ch1ClearReward >= 45 && ch1ClearReward <= 55 && sumRanged.baseCurrencyReward >= 45 && sumRanged.baseCurrencyReward <= 55);
        combat.returnToLobby();

        // 21c. Vertical 3-Tier Gates, Option A Direct Keystone Switch (preserves T1!), Independent Free Reset
        NS.state.meta = NS.createDefaultMetaSave();
        NS.state.meta.currencies = { crystal: 900, melee_seal: 2000, ranged_glyph: 2000 };
        save3c.upgradeTalent('com_t1_hp');
        for (var m4 = 0; m4 < 4; m4++) save3c.upgradeTalent('mel_t1_atk');
        var t2BlockedAt4 = !save3c.upgradeTalent('mel_t2_greatsword').ok;
        save3c.upgradeTalent('mel_t1_dr'); // now T1 = 5 pts!
        var t2UnlockedAt5 = save3c.upgradeTalent('mel_t2_greatsword').ok && save3c.upgradeTalent('mel_t2_shield').ok;
        // Direct switch between unlocked T2 branches WITHOUT resetting T1!
        var swToShield = save3c.selectKeystone('mel_t2_shield').ok;
        var swToGs = save3c.selectKeystone('mel_t2_greatsword').ok;
        var t1Preserved = (NS.state.meta.talents.mel_t1_atk === 4 && NS.state.meta.talents.mel_t1_dr === 1);
        // Reach >= 9 pts in melee to unlock T3
        save3c.upgradeTalent('mel_t1_swift');
        save3c.upgradeTalent('mel_t1_swift'); // total melee = 4+1+1+1+2 = 9 pts
        var t3Unlocked = save3c.upgradeTalent('mel_t3_gs_shatter').ok && save3c.upgradeTalent('mel_t3_gs_inferno').ok;
        save3c.selectKeystone('mel_t3_gs_shatter');

        // 21d. Difficulty I Lv.4 Dynamic Branch Activation (dormant on starter melee_shield, immediately active on Lv.4 promo to melee_greatsword!)
        combat.switchWeapon('melee_greatsword');
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo' });
        var dormantOnStarter = (p.weaponId === 'melee_shield' && p.computedMods.activeT2Id === null && p.computedMods.gsBreakMaxHpPct === 0);
        p._lastActivatedBuildLabel = '';
        combat.promoteActorWeapon(p, 'melee_greatsword');
        var activeAfterPromo = (
          p.weaponId === 'melee_greatsword' &&
          p.computedMods.activeT2Id === 'mel_t2_greatsword' &&
          p.computedMods.activeT3Id === 'mel_t3_gs_shatter' &&
          p.computedMods.gsBreakMaxHpPct > 0 &&
          String(p._lastActivatedBuildLabel || '').indexOf('碎甲破韌流') !== -1
        );
        var lv4DynamicActOk = dormantOnStarter && activeAfterPromo;
        combat.returnToLobby();

        // Independent 100% free reset of MELEE tree ONLY (common tree untouched!)
        var comHpBeforeReset = NS.state.meta.talents.com_t1_hp;
        var resetMelRes = save3c.resetTalents('melee');
        var indResetOk = !!(
          resetMelRes.ok &&
          NS.state.meta.currencies.melee_seal === 2000 &&
          NS.state.meta.talents.mel_t1_atk === 0 &&
          NS.state.meta.talents.mel_t2_greatsword === 0 &&
          NS.state.meta.talents.com_t1_hp === comHpBeforeReset
        );
        var vertical3TierOk = t2BlockedAt4 && t2UnlockedAt5 && swToShield && swToGs && t1Preserved && t3Unlocked && indResetOk;

        // 21e. 18 Weapon-Branch Skins (6x3) + Difficulty III Universal Weapon Aura
        var skins18CountOk = (meta3c.weaponSkinList.length === 18 && Object.keys(meta3c.weaponSkinGroups).length === 6 && !!meta3c.universalWeaponAura);
        NS.state.meta.weaponClears.melee_greatsword.diff_1 = ['ch1_mist'];
        NS.state.meta.clearedChapters.diff_3 = ['ch1_mist', 'ch2_forge', 'ch3_void'];
        meta3c.evaluateAchievements(NS.state.meta);
        var eqGsSkinOk = save3c.equipSkin('skin_gs_t1', 'melee_greatsword').ok;
        var auraToggleOk = save3c.setWeaponAuraEnabled(true).ok && NS.state.meta.weaponAuraEnabled === true;
        save3c.setWeaponAuraEnabled(false);
        var skins18Ok = skins18CountOk && eqGsSkinOk && auraToggleOk;

        // 21f. Strict Co-op Chapter/Difficulty Unlock Intersection (Math.min(hostMax, guestMax))
        NS.state.meta.unlockedChapter = 3;
        NS.state.meta.unlockedDifficulty = 3;
        NS.state.coop.connected = true;
        NS.state.coop.role = 'host';
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerHandle = '新手隊友';
        NS.state.coop.peerUnlockedChapter = 1;
        NS.state.coop.peerUnlockedDifficulty = 1;
        combat.switchWeapon('melee_shield');
        if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
        var caps3c = net3c.getEffectiveUnlockCaps();
        var chkDiff2 = net3c.checkUnlockAllowed(1, 2);
        var blockedRunDiff2 = combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 2, mode: 'coop' }) === false;
        var strictUnlockOk = !!(
          caps3c.maxChapter === 1 && caps3c.maxDifficulty === 1 &&
          !chkDiff2.ok && chkDiff2.reason.indexOf('新手隊友') !== -1 &&
          blockedRunDiff2
        );
        NS.state.coop.connected = false;
        NS.state.coop.peerPresent = false;
        NS.state.coop.role = 'solo';

        // 21g. Mid/Late Elite Poise Armor (35% DR before break vs 1.5x vuln when broken) + Boss Interruptible Channel + Sapling Totems!
        NS.state.meta = NS.createDefaultMetaSave();
        combat.syncMetaToActors();
        combat.switchWeapon('melee_greatsword');
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo' });
        combat.debugJumpRoom('ch1_spirit_altar');
        NS.state.run.countedRoomsCleared = 3; // Room 4+ triggers Elite Poise Armor!
        for (var e3c = 0; e3c < NS.state.enemies.length; e3c++) {
          if (NS.state.enemies[e3c].rig) NS.state.enemies[e3c].rig.dispose();
        }
        NS.state.enemies = [];
        var armorElite = combat.spawnEnemyFromDef('moss_warden', 0, -2.5);
        var armorActiveOk = !!(armorElite && armorElite.poiseArmorActive === true);
        p.upgradeCards = {}; p.stageCards = []; p.relics = [];
        combat.promoteActorWeapon(p, 'melee_greatsword');
        p.computedMods.critChance = -1; // deterministic non-crit comparison
        p.x = armorElite.x; p.z = armorElite.z + 1.9; p.actionState = 'IDLE'; p.comboStep = 0; p.comboWindowTimer = 0;
        armorElite.cdTimer = 9.0; armorElite.stunTimer = 0; armorElite.poise = armorElite.maxPoise;
        var dealtBeforeArm = p.stats.dmgDealt;
        combat.actorComboAttack(p, { x: 0, z: -1 });
        simFrames(16);
        var dmgArmored = p.stats.dmgDealt - dealtBeforeArm;
        // Break poise -> stunned with 1.5x burst vulnerability!
        armorElite.poise = 0;
        armorElite.stunTimer = 3.0;
        armorElite.vulnMult = 1.50;
        armorElite.aiState = 'STUNNED';
        p.x = armorElite.x; p.z = armorElite.z + 1.9; p.actionState = 'IDLE'; p.comboStep = 0; p.comboWindowTimer = 0;
        var dealtBeforeBroken = p.stats.dmgDealt;
        combat.actorComboAttack(p, { x: 0, z: -1 });
        simFrames(16);
        var dmgBroken = p.stats.dmgDealt - dealtBeforeBroken;
        var poiseArmorOk = armorActiveOk && dmgArmored > 0 && dmgBroken >= Math.round(dmgArmored * 2.1);

        // Boss Half-HP Interruptible Channel + Sapling Totem Spawn/Heal/Destroy
        combat.debugJumpRoom('ch1_treant_sanctum');
        var b3c = NS.state.enemies[0];
        var bossInterruptOk = false;
        var bossTotemOk = false;
        if (b3c && b3c.isBoss) {
          b3c.hp = Math.round(b3c.maxHp * 0.48);
          b3c.stunTimer = 0;
          b3c.cdTimer = 0;
          simFrames(3); // automatically triggers <= 55% HP interruptible channel!
          var enteredChannel = (b3c.aiState === 'CHANNELING' && b3c.channelTimer > 0 && b3c.interruptPoise > 0);
          p.x = b3c.x; p.z = b3c.z + 2.2; p.actionState = 'IDLE'; p.cdSkill1 = 0; p.cdSkill2 = 0;
          // Deal heavy poise damage to break the interrupt bar!
          combat.actorCastSkill(p, 1, { x: 0, z: -1 });
          simFrames(24);
          p.actionState = 'IDLE'; p.cdSkill1 = 0;
          combat.actorCastSkill(p, 1, { x: 0, z: -1 });
          simFrames(24);
          bossInterruptOk = !!(enteredChannel && b3c.aiState === 'STUNNED' && b3c.channelTimer === 0 && b3c.stunTimer >= 3.0 && b3c.vulnMult >= 1.49);

          // Spawn 2 Sapling Totems -> verify Boss heals -> destroy both -> clean removal!
          b3c.stunTimer = 0;
          b3c.hp = Math.round(b3c.maxHp * 0.60);
          var hpBeforeTotemHeal = b3c.hp;
          var spawnedTots = combat.spawnBossSaplingTotems(b3c, 2);
          simFrames(30); // 0.5s healing ticks
          var bossHealedByTotem = b3c.hp > hpBeforeTotemHeal + 5;
          for (var dt3 = 0; dt3 < spawnedTots.length; dt3++) {
            spawnedTots[dt3].hp = 1;
            p.x = spawnedTots[dt3].x; p.z = spawnedTots[dt3].z + 1.5; p.actionState = 'IDLE';
            combat.actorComboAttack(p, { x: 0, z: -1 });
            simFrames(14);
          }
          var remainingTots = NS.state.enemies.filter(function (e) { return e.isTotem && e.hp > 0; }).length;
          bossTotemOk = !!(spawnedTots.length === 2 && bossHealedByTotem && remainingTots === 0);
        }

        combat.returnToLobby();
        NS.state.meta = NS.createDefaultMetaSave();
        combat.syncMetaToActors();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        phase3cCheck = {
          passed: v2MigrateOk && roleCurrencyOk && clearEconOk && vertical3TierOk && lv4DynamicActOk && skins18Ok && strictUnlockOk && poiseArmorOk && bossInterruptOk && bossTotemOk,
          v2MigrateOk: v2MigrateOk,
          roleCurrencyOk: roleCurrencyOk,
          clearEconOk: clearEconOk,
          ch1ClearReward: ch1ClearReward,
          vertical3TierOk: vertical3TierOk,
          lv4DynamicActOk: lv4DynamicActOk,
          skins18Ok: skins18Ok,
          strictUnlockOk: strictUnlockOk,
          poiseArmorOk: poiseArmorOk,
          bossInterruptOk: bossInterruptOk,
          bossTotemOk: bossTotemOk
        };
        if (!phase3cCheck.passed) {
          errors.push('Phase 3C Meta/Skins/Unlock/BossMech check failed: ' + JSON.stringify(phase3cCheck));
        }
      }

      // === CHECK 22: Phase 4A Chapter 2 "Molten Forge" (Strict Unlock & Econ 85-105, 9 Scenes & cross8RoomsCh2(0,0), Player-Only Lava Vents, 4 New Mobs, 4 Molten Relics, 2-Phase Colossus Boss) ===
      var phase4aCheck = { passed: false, cross8RoomsCh2: { geometries: 99, textures: 99 } };
      {
        var prevCoop4a = Object.assign({}, NS.state.coop);

        // 22a. Strict Chapter 2 Unlock, Co-op Intersection & Ch2 Economy (85-105 base, +35 first-clear)
        NS.state.meta = NS.createDefaultMetaSave();
        combat.syncMetaToActors();
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        var ch2LockedBeforeCh1 = !combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1 });
        // Clear Ch1 -> unlockedChapter becomes 2 -> Ch2 opens
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        NS.state.run.countedRoomsCleared = 5;
        NS.state.run.killsThisRun = 20;
        combat.finalizeRunSummary(true, 'clear');
        var ch1UnlocksCh2 = (NS.state.meta.unlockedChapter === 2);

        // Co-op intersection blocks Ch2 if guest still at Ch1
        NS.state.coop.connected = true;
        NS.state.coop.peerPresent = true;
        NS.state.coop.role = 'host';
        NS.state.coop.peerUnlockedChapter = 1;
        NS.state.coop.peerUnlockedDifficulty = 1;
        NS.state.coop.peerHandle = '新手2P';
        var ch2CoopBlocked = !combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1 });
        NS.state.coop.peerUnlockedChapter = 2;
        NS.state.coop.connected = false;
        NS.state.coop.peerPresent = false;
        NS.state.coop.role = 'solo';

        combat.returnToLobby();
        var ch2LaunchOk = combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1 });
        var ch2IndexOk = NS.state.run.chapterId === 'ch2_forge' && NS.state.run.chapterIndex === 1;
        NS.state.run.countedRoomsCleared = 5;
        NS.state.run.killsThisRun = 26;
        var sumCh2 = combat.finalizeRunSummary(true, 'clear');
        var ch2UnlocksCh3 = (NS.state.meta.unlockedChapter === 3) &&
          (NS.state.meta.weaponClears.melee_shield.diff_1.indexOf('ch2_forge') !== -1);
        var ch2ClearReward = sumCh2 ? sumCh2.baseCurrencyReward : 0;
        var ch2EconOk = (ch2ClearReward >= 85 && ch2ClearReward <= 105 && sumCh2 && sumCh2.firstClearBonus === 35);
        var unlockEconOk = ch2LockedBeforeCh1 && ch1UnlocksCh2 && ch2CoopBlocked && ch2LaunchOk && ch2IndexOk && ch2UnlocksCh3 && ch2EconOk;

        // 22b. Traverse all Ch2 Scenes, verify 1:1 Obstacles, Proximity Interact (NO auto-popup) & cross8RoomsCh2(geo=0, tex=0)!
        combat.returnToLobby();
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1 });
        combat.debugJumpRoom('ch2_obsidian_hall');
        simFrames(4);
        var ch2MemBefore = {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        };
        var ch2Vars = NS.data.chapters.ch2SceneVariantList || [];
        var ch2Visited = 0;
        var ch2ObstOk = true;
        var ch2ProxShopOk = false;
        var ch2ProxCampOk = false;
        var ch2ProxEventOk = false;
        for (var c2i = 0; c2i < ch2Vars.length; c2i++) {
          var vId = ch2Vars[c2i];
          if (combat.debugJumpRoom(vId)) {
            ch2Visited += 1;
            simFrames(3);
            if (!NS.state.obstacles || NS.state.obstacles.length < 2) ch2ObstOk = false;
            if (vId === 'ch2_forge_merchant') {
              var noAutoShop = NS.state.mode === 'noncombat' && !NS.state.run.activeInteractPrompt;
              var itS = NS.state.run.roomInteractTarget;
              if (itS) { p.x = itS.x; p.z = itS.z + 0.4; simFrames(2); }
              ch2ProxShopOk = noAutoShop && !!(NS.state.run.activeInteractPrompt && NS.state.run.activeInteractPrompt.kind === 'shop');
            } else if (vId === 'ch2_ember_camp') {
              var noAutoCamp = NS.state.mode === 'noncombat' && !NS.state.run.activeInteractPrompt;
              var itC = NS.state.run.roomInteractTarget;
              if (itC) { p.x = itC.x; p.z = itC.z + 0.4; simFrames(2); }
              ch2ProxCampOk = noAutoCamp && !!(NS.state.run.activeInteractPrompt && NS.state.run.activeInteractPrompt.kind === 'camp');
            } else if (vId === 'ch2_forge_event') {
              var noAutoEv = NS.state.mode === 'noncombat' && !NS.state.run.activeInteractPrompt;
              var itE = NS.state.run.roomInteractTarget;
              if (itE) { p.x = itE.x; p.z = itE.z + 0.4; simFrames(2); }
              ch2ProxEventOk = noAutoEv && !!(NS.state.run.activeInteractPrompt && NS.state.run.activeInteractPrompt.kind === 'event');
            }
          }
        }
        combat.debugJumpRoom('ch2_obsidian_hall');
        simFrames(4);
        var cross8RoomsCh2 = {
          geometries: renderer.info.memory.geometries - ch2MemBefore.geometries,
          textures: renderer.info.memory.textures - ch2MemBefore.textures
        };
        var ch2ScenesOk = (ch2Visited >= 8) && ch2ObstOk && ch2ProxShopOk && ch2ProxCampOk && ch2ProxEventOk &&
          cross8RoomsCh2.geometries === 0 && cross8RoomsCh2.textures === 0;

        // 22c. Timed Lava Vents: 2.0s warn -> erupt -> damages player ONLY, strictly 0 damage to enemy inside same vent!
        var lvTest = NS.state.lavaVents && NS.state.lavaVents[0];
        var lavaVentPlayerOnlyOk = false;
        if (lvTest) {
          for (var clrI = NS.state.enemies.length - 1; clrI >= 0; clrI--) {
            if (NS.state.enemies[clrI].rig) NS.state.enemies[clrI].rig.dispose();
            NS.state.enemies.splice(clrI, 1);
          }
          var ventMob = combat.spawnEnemyFromDef('iron_bulwark', lvTest.x, lvTest.z);
          if (ventMob) {
            ventMob.x = lvTest.x; ventMob.z = lvTest.z; ventMob.cdTimer = 99;
            p.x = lvTest.x + 0.3; p.z = lvTest.z + 0.3; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0;
            if (partner) { partner.x = -9.5; partner.z = 8.5; partner.hp = partner.maxHp; }
            lvTest.phase = 'warn';
            lvTest.phaseDur = 2.0;
            lvTest.timer = 0.08;
            var pHpBeforeVent = p.hp;
            var mobHpBeforeVent = ventMob.hp;
            simFrames(14);
            lavaVentPlayerOnlyOk = (lvTest.phase === 'erupt') && (p.hp < pHpBeforeVent) && (ventMob.hp === mobHpBeforeVent);
          }
        }

        // 22d. 4 New Ch2 Mobs (Bulwark 120-deg frontal block vs back full dmg, Bomber poise interrupt, Mortar player-only pool, Overseer poise armor)
        combat.debugJumpRoom('ch2_steam_gallery');
        NS.state.run.countedRoomsCleared = 4;
        for (var clr2 = NS.state.enemies.length - 1; clr2 >= 0; clr2--) {
          if (NS.state.enemies[clr2].rig) NS.state.enemies[clr2].rig.dispose();
          NS.state.enemies.splice(clr2, 1);
        }
        if (partner) { partner.x = -10.0; partner.z = 9.0; partner.actionState = 'IDLE'; }

        var bulwark = combat.spawnEnemyFromDef('iron_bulwark', 0, 0);
        var bulwarkOk = false;
        if (bulwark) {
          bulwark.x = 0; bulwark.z = 0; bulwark.facing = 0; bulwark.stunTimer = 0; bulwark.cdTimer = 99;
          p.upgradeCards = {}; p.stageCards = []; p.relics = [];
          combat.promoteActorWeapon(p, 'melee_greatsword');
          p.x = 0; p.z = 2.0; p.stats.dmgDealt = 0;
          combat.applyDamageToEnemy(p, bulwark, { dmg: 100, poise: 0, guaranteedCrit: false, bonusCrit: -1 });
          var frontDmg = p.stats.dmgDealt;
          p.x = 0; p.z = -2.0; p.stats.dmgDealt = 0;
          combat.applyDamageToEnemy(p, bulwark, { dmg: 100, poise: 0, guaranteedCrit: false, bonusCrit: -1 });
          var backDmg = p.stats.dmgDealt;
          bulwarkOk = (backDmg > 0) && (frontDmg < backDmg * 0.50);
        }

        var bomber = combat.spawnEnemyFromDef('magma_bomber', 3.5, 0);
        var bomberOk = false;
        if (bomber) {
          bomber.x = 3.5; bomber.z = 0; bomber.cdTimer = 0;
          p.x = 3.5; p.z = 1.6; p.hp = p.maxHp; p.invulnTimer = 0;
          simFrames(4);
          var enteredWindup = bomber.aiState === 'WINDUP';
          combat.applyDamageToEnemy(p, bomber, { dmg: 10, poise: 999, heavy: true });
          var stunnedInterrupt = bomber.stunTimer > 0 && bomber.hp > 0;
          var hpPreDet = p.hp;
          simFrames(85);
          bomberOk = enteredWindup && stunnedInterrupt && (p.hp === hpPreDet);
        }

        var mortarMob = combat.spawnEnemyFromDef('obsidian_mortar', -4.0, -2.0);
        var mortarOk = false;
        if (mortarMob) {
          mortarMob.x = -4.0; mortarMob.z = -2.0; mortarMob.cdTimer = 99;
          combat.spawnTemporaryLavaPool(-4.0, -2.0, 2.6, 4.0, 20);
          p.x = -4.0; p.z = -1.6; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.hazardTickAccum = 0.95;
          var pHpM0 = p.hp;
          var mobHpM0 = mortarMob.hp;
          simFrames(12);
          mortarOk = (p.hp < pHpM0) && (mortarMob.hp === mobHpM0);
        }

        var overseer = combat.spawnEnemyFromDef('furnace_overseer', 0, -4.5);
        var overseerOk = !!(overseer && overseer.poiseArmorActive && overseer.poiseArmorDR >= 0.34);
        var ch2MobsOk = bulwarkOk && bomberOk && mortarOk && overseerOk;

        // 22e. 4 Ch2 Molten Relics Functional Check
        p.relics = ['obsidian_hearth', 'forged_counter_bracer', 'ember_whetstone', 'molten_striders'];
        combat.recomputeActorMods(p);
        var relicModsOk = (
          Math.abs((p.computedMods.dmgVsBurnOrBrokenPct || 0) - 0.22) < 0.01 &&
          (p.computedMods.poiseBreakLavaNovaDmg || 0) >= 90 &&
          Math.abs((p.computedMods.counterShieldPct || 0) - 0.10) < 0.01 &&
          (p.computedMods.emberChargeSkillBurnSec || 0) >= 3.0 &&
          Math.abs((p.computedMods.lavaHazardDrPct || 0) - 0.35) < 0.01
        );
        var relTarget = overseer;
        var relicCombatOk = false;
        if (relTarget && relTarget.hp > 0) {
          relTarget.burnTimer = 0; relTarget.stunTimer = 0; relTarget.poise = 20;
          combat.applyDamageToEnemy(p, relTarget, { dmg: 60, poise: 40, isCharge: true, heavy: true });
          var burnedAndBroke = (relTarget.burnTimer > 0) && (relTarget.stunTimer > 0);
          p.shieldHp = 0; p.counterBracerCd = 0; p.invulnTimer = 0;
          combat.applyDamageToActor(p, 15, { isLavaHazard: true });
          var bracerProcced = (p.counterBracerCd > 0) && (p.shieldHp > 0);
          p.cdDodge = 0; p.postDodgeHasteTimer = 0;
          combat.actorDodge(p, 1, 0);
          var stridersProcced = p.postDodgeHasteTimer > 2.0;
          relicCombatOk = burnedAndBroke && bracerProcced && stridersProcced;
        }
        var ch2RelicsOk = relicModsOk && relicCombatOk;

        // 22f. Ch2 Boss "熔核鍛造巨像": Exact 1.15x Co-op HP, Phase 2 (2 Furnace Cores + 4.0s Interrupt), Core Destroy & Kill Cleanup
        combat.debugJumpRoom('ch2_boss_arena');
        NS.state.run.mode = 'solo';
        var colSolo = NS.state.enemies[0];
        var soloColHp = colSolo ? colSolo.maxHp : 0;
        NS.state.run.mode = 'coop';
        var colCoop = combat.spawnEnemyFromDef('molten_colossus', 0, -4.5);
        var coopColHp = colCoop ? colCoop.maxHp : 0;
        var col115Ok = soloColHp > 0 && Math.abs(coopColHp - Math.round(soloColHp * 1.15)) <= 1;
        if (colCoop && colCoop.rig) colCoop.rig.dispose();
        NS.state.enemies = colSolo ? [colSolo] : [];
        NS.state.run.mode = 'solo';

        var colPhase2Ok = false;
        var colInterruptOk = false;
        var colCleanKillOk = false;
        if (colSolo && colSolo.defId === 'molten_colossus') {
          colSolo.hp = Math.round(colSolo.maxHp * 0.50);
          colSolo.cdTimer = 99;
          simFrames(4);
          var liveCoresP2 = NS.state.enemies.filter(function (e) { return e.defId === 'furnace_core' && e.hp > 0; });
          colPhase2Ok = (liveCoresP2.length === 2) && (colSolo.aiState === 'CHANNELING') && (colSolo.channelTimer > 0) && (colSolo.interruptMaxPoise === 160);

          if (liveCoresP2[0]) {
            combat.applyDamageToEnemy(p, liveCoresP2[0], { dmg: 9999, poise: 0 });
          }
          combat.applyDamageToEnemy(p, colSolo, { dmg: 20, poise: 260, heavy: true });
          colInterruptOk = (colSolo.aiState === 'STUNNED') && (colSolo.stunTimer > 3.5) && (colSolo.channelTimer === 0);

          combat.applyDamageToEnemy(p, colSolo, { dmg: 999999, poise: 0 });
          // Phase 4A.3 True 2-Bar Boss: Bar 1 reaching 0 transitions into Bar 2; clear transition & kill Bar 2!
          if (colSolo.phase >= 2 && colSolo.hp > 0) {
            colSolo.phaseTransitionTimer = 0;
            combat.applyDamageToEnemy(p, colSolo, { dmg: 999999, poise: 0 });
          }
          var remCoresAfterKill = NS.state.enemies.filter(function (e) { return e.defId === 'furnace_core' && e.hp > 0; }).length;
          colCleanKillOk = (remCoresAfterKill === 0);
        }
        var colossusBossOk = col115Ok && colPhase2Ok && colInterruptOk && colCleanKillOk;

        NS.state.coop = prevCoop4a;
        combat.returnToLobby();
        NS.state.meta = NS.createDefaultMetaSave();
        combat.syncMetaToActors();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        phase4aCheck = {
          passed: unlockEconOk && ch2ScenesOk && lavaVentPlayerOnlyOk && ch2MobsOk && ch2RelicsOk && colossusBossOk,
          unlockEconOk: unlockEconOk,
          ch2ClearReward: ch2ClearReward,
          ch2ScenesOk: ch2ScenesOk,
          ch2ScenesVisited: ch2Visited,
          cross8RoomsCh2: cross8RoomsCh2,
          lavaVentPlayerOnlyOk: lavaVentPlayerOnlyOk,
          ch2MobsOk: ch2MobsOk,
          bulwarkOk: bulwarkOk,
          bomberOk: bomberOk,
          mortarOk: mortarOk,
          overseerOk: overseerOk,
          ch2RelicsOk: ch2RelicsOk,
          colossusBossOk: colossusBossOk,
          col115Ok: col115Ok,
          colPhase2Ok: colPhase2Ok,
          colInterruptOk: colInterruptOk,
          colCleanKillOk: colCleanKillOk
        };
        if (!phase4aCheck.passed) {
          errors.push('Phase 4A Chapter 2 Molten Forge check failed: ' + JSON.stringify(phase4aCheck));
        }
      }

      // === CHECK 23: Phase 4A.1 Visual Remaster, Idle Cast-Iron Vents, 3D Parabolic Mortar Shells, Resculpted Rigs & Single Downed Banner ===
      var phase4a1Check = { passed: false };
      {
        var savedUnlocked4a1 = NS.state.meta.unlockedChapter;
        NS.state.meta.unlockedChapter = 2;
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, allowDebugBypass: true });

        var ch2Vars4a1 = [
          'ch2_obsidian_hall', 'ch2_magma_canal', 'ch2_anvil_yard', 'ch2_steam_gallery',
          'ch2_foundry_core', 'ch2_forge_merchant', 'ch2_ember_camp', 'ch2_forge_event', 'ch2_boss_arena'
        ];
        var floorKeySet = {};
        var landmarkOk = { canal: false, steam: false, merchant: false, camp: false, altar: false, boss: false };
        var coldSpringLabelOk = false;
        for (var v41 = 0; v41 < ch2Vars4a1.length; v41++) {
          combat.debugJumpRoom(ch2Vars4a1[v41]);
          var sInfo = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
          if (sInfo.floorTexKey) floorKeySet[sInfo.floorTexKey] = true;
          var ft = sInfo.sceneFeatureTags || {};
          if (ch2Vars4a1[v41] === 'ch2_magma_canal') landmarkOk.canal = !!ft.hasMagmaCanalGrate;
          if (ch2Vars4a1[v41] === 'ch2_steam_gallery') landmarkOk.steam = !!ft.hasSteamPipes;
          if (ch2Vars4a1[v41] === 'ch2_forge_merchant') landmarkOk.merchant = !!ft.hasArmoredWagonRoof;
          if (ch2Vars4a1[v41] === 'ch2_ember_camp') {
            landmarkOk.camp = !!ft.hasColdSpringPool && !ft.hasWoodenCampfire;
            var itCamp = NS.state.run && NS.state.run.roomInteractTarget;
            coldSpringLabelOk = !!(itCamp && itCamp.label && itCamp.label.indexOf('冷泉') !== -1);
          }
          if (ch2Vars4a1[v41] === 'ch2_forge_event') landmarkOk.altar = !!ft.hasLevitatingRuneHalo;
          if (ch2Vars4a1[v41] === 'ch2_boss_arena') landmarkOk.boss = !!ft.hasBronzeGearFloor;
        }
        var distinctFloorTexCount = Object.keys(floorKeySet).length;
        var coldSpringOk = landmarkOk.camp && coldSpringLabelOk && landmarkOk.canal && landmarkOk.steam && landmarkOk.merchant && landmarkOk.altar && landmarkOk.boss;

        // 23b. Idle Cast-Iron Vent Grate (NO warning ring when idle; visible ONLY in warn/erupt)
        combat.debugJumpRoom('ch2_obsidian_hall');
        var vList41 = NS.state.lavaVents || [];
        var ventGrateIdleNoRingOk = false;
        if (vList41.length > 0 && vList41[0].visual) {
          var vv0 = vList41[0].visual;
          vv0.setPhase('idle', 0);
          var idleOk = !!vv0.hasCastIronGrate && vv0.isGrateVisible() === true && vv0.isWarnRingVisible() === false;
          vv0.setPhase('warn', 0.5);
          var warnOk = vv0.isWarnRingVisible() === true;
          vv0.setPhase('idle', 0);
          ventGrateIdleNoRingOk = idleOk && warnOk;
        }

        // 23c. 3D Parabolic Mortar Shell (Obsidian Mortar + Network Sync) & Resculpted Rigs
        for (var e41 = NS.state.enemies.length - 1; e41 >= 0; e41--) {
          if (NS.state.enemies[e41].rig) NS.state.enemies[e41].rig.dispose();
          NS.state.enemies.splice(e41, 1);
        }
        NS.state.summons = [];
        NS.state.hazards = [];
        NS.state.telegraphs = [];

        var om41 = combat.spawnEnemyFromDef('obsidian_mortar', -5.5, -2.0);
        var bw41 = combat.spawnEnemyFromDef('iron_bulwark', 5.5, -2.0);
        var mb41 = combat.spawnEnemyFromDef('magma_bomber', 5.5, 2.0);
        var ov41 = combat.spawnEnemyFromDef('furnace_overseer', 0.0, -5.5);
        var omMeta = (om41 && om41.rig && om41.rig.rigMeta) || {};
        var bwMeta = (bw41 && bw41.rig && bw41.rig.rigMeta) || {};
        var mbMeta = (mb41 && mb41.rig && mb41.rig.rigMeta) || {};
        var ovMeta = (ov41 && ov41.rig && ov41.rig.rigMeta) || {};

        var overseerFlailOk = !!ovMeta.hasChainFlail && (ovMeta.chainLinkCount || 0) >= 6 && !!ovMeta.hasFlameTrailRing &&
          !!bwMeta.hasTowerShield && !!(bwMeta.hasForgeAxe || bwMeta.hasWarhammer) && !!mbMeta.hasObsidianShards && !!omMeta.hasMortarBarrel;
        if (ov41) {
          ov41.aiState = 'FLAIL_WHIRL';
          ov41.stateTimer = 1.05;
        }

        // Trigger Obsidian Mortar parabolic launch & track shell arc peakY >= 3.5m -> clean landing + lava_pool!
        p.x = 2.0; p.z = 2.5; p.hp = p.maxHp; p.downed = false;
        if (om41) { om41.hp = 99999; om41.maxHp = 99999; om41.cdTimer = 0; om41.aiState = 'CHASE'; }
        var mortarPeakY = 0;
        var shellSeen = false;
        for (var mf = 0; mf < 110; mf++) {
          combat.step(fixedDt);
          for (var si41 = 0; si41 < NS.state.summons.length; si41++) {
            var sm41 = NS.state.summons[si41];
            if (sm41 && sm41.kind === 'mortar_shell') {
              shellSeen = true;
              if (om41) om41.cdTimer = 99;
              if (sm41.y > mortarPeakY) mortarPeakY = sm41.y;
            }
          }
        }
        var leftoverShells = NS.state.summons.filter(function (s) { return s.kind === 'mortar_shell'; }).length;
        var hasLavaPoolAfterLand = NS.state.hazards.some(function (h) { return h.type === 'lava_pool'; });
        // Also test synced mortar shell via applyNetworkTelegraph
        var beforeSyncShell = (combat.getAlignmentSnapshot().syncedMortarShellCount || 0);
        if (NS.engine.net && NS.engine.net.q) {
          var q41 = NS.engine.net.q;
          combat.applyNetworkTelegraph({
            id: 'net_ms_test_4a1', tgType: 'circle', x: q41(1.0), z: q41(1.0), r: q41(2.6),
            dur: q41(1.4), rem: q41(1.1), ms: [q41(-4.0), q41(1.95), q41(-2.0), q41(5.2), q41(1.4)]
          });
        }
        var afterSyncShell = (combat.getAlignmentSnapshot().syncedMortarShellCount || 0);
        var mortarArcOk = shellSeen && mortarPeakY >= 3.5 && leftoverShells === 0 && hasLavaPoolAfterLand && (afterSyncShell > beforeSyncShell);

        // 23d. Asymmetric Boss Molten Colossus + Single Authoritative Downed Teammate Banner (0 overlap w/ Boss HUD & bottom HP bar!)
        combat.debugJumpRoom('ch2_boss_arena');
        var bCol41 = NS.state.enemies[0];
        var bColMeta = (bCol41 && bCol41.rig && bCol41.rig.rigMeta) || {};
        var asymmetricBossOk = !!bColMeta.isAsymmetricBoss && !!bColMeta.hasRightWarhammer && !!bColMeta.hasLeftPincerCannon &&
          !!(bCol41 && bCol41.rig && typeof bCol41.rig.triggerRecoil === 'function');

        var partner41 = NS.state.partner;
        var downedTextCount = 0;
        var downedBannerSingleOk = false;
        if (partner41) {
          partner41.hp = 10;
          partner41.shieldHp = 0;
          partner41.invulnTimer = 0;
          combat.applyDamageToActor(partner41, 999);
          // Even if someone calls showToast('隊友倒地！'), it must be suppressed!
          if (NS.engine.ui) {
            NS.engine.ui.showToast('隊友倒地！靠近光圈施救');
            NS.engine.ui.syncHud(NS.state, fixedDt);
          }
          var allEls = document.querySelectorAll('body *');
          var matchedIds = [];
          for (var di41 = 0; di41 < allEls.length; di41++) {
            var el41 = allEls[di41];
            if (!el41 || el41.id === 'smoke-overlay' || (el41.closest && el41.closest('#smoke-overlay'))) continue;
            var txt41 = (el41.textContent || '');
            if (txt41.indexOf('隊友倒地') === -1) continue;
            // Skip container nodes whose descendant also contains '隊友倒地'
            var hasChildMatch = false;
            for (var ci41 = 0; ci41 < el41.children.length; ci41++) {
              if ((el41.children[ci41].textContent || '').indexOf('隊友倒地') !== -1) {
                hasChildMatch = true;
                break;
              }
            }
            if (hasChildMatch) continue;
            var cs41 = window.getComputedStyle(el41);
            if (cs41.display === 'none' || cs41.visibility === 'hidden' || parseFloat(cs41.opacity) <= 0.05) continue;
            var rc41 = el41.getBoundingClientRect();
            if (rc41.width <= 0 || rc41.height <= 0) continue;
            downedTextCount += 1;
            matchedIds.push(el41.id || el41.className || el41.tagName);
          }
          var bannerEl = document.getElementById('coop-status-banner');
          var hpBottomEl = document.getElementById('hud-bottom-center');
          var bossHudEl = document.getElementById('boss-hud');
          var overlapBottom = false;
          var overlapBoss = false;
          if (bannerEl && hpBottomEl) {
            var rb = bannerEl.getBoundingClientRect();
            var rh = hpBottomEl.getBoundingClientRect();
            overlapBottom = !(rb.right <= rh.left || rb.left >= rh.right || rb.bottom <= rh.top || rb.top >= rh.bottom);
          }
          if (bannerEl && bossHudEl && bossHudEl.classList.contains('is-visible')) {
            var rb2 = bannerEl.getBoundingClientRect();
            var rBoss = bossHudEl.getBoundingClientRect();
            overlapBoss = !(rb2.right <= rBoss.left || rb2.left >= rBoss.right || rb2.bottom <= rBoss.top || rb2.top >= rBoss.bottom);
          }
          downedBannerSingleOk = (downedTextCount === 1) && matchedIds[0] === 'coop-status-banner' && !overlapBottom && !overlapBoss;
        }

        NS.state.meta.unlockedChapter = savedUnlocked4a1;
        combat.returnToLobby();
        if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);

        phase4a1Check = {
          passed: (distinctFloorTexCount >= 6) && coldSpringOk && ventGrateIdleNoRingOk && mortarArcOk && overseerFlailOk && asymmetricBossOk && downedBannerSingleOk,
          distinctFloorTexCount: distinctFloorTexCount,
          coldSpringOk: coldSpringOk,
          ventGrateIdleNoRingOk: ventGrateIdleNoRingOk,
          mortarArcOk: mortarArcOk,
          mortarPeakY: mortarPeakY,
          overseerFlailOk: overseerFlailOk,
          asymmetricBossOk: asymmetricBossOk,
          downedBannerSingleOk: downedBannerSingleOk,
          downedTextCount: downedTextCount
        };
        if (!phase4a1Check.passed) {
          errors.push('Phase 4A.1 Art/FX & Banner check failed: ' + JSON.stringify(phase4a1Check));
        }
      }

      // === CHECK 24: Phase 4A.2 Forge PMREM EnvMap, DrawCalls <= 220, 6 Differentiated Room Traps, Dual Cores, Overseer P1->P2, Boss T-Hammer/Pincer & Mortar Anti-Jitter ===
      var phase4a2Check = { passed: false };
      {
        var savedUnlocked4a2 = NS.state.meta.unlockedChapter;
        NS.state.meta.unlockedChapter = 2;
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, allowDebugBypass: true });

        var ch2CombatRooms = [
          'ch2_obsidian_hall', 'ch2_magma_canal', 'ch2_anvil_yard',
          'ch2_steam_gallery', 'ch2_foundry_core', 'ch2_boss_arena'
        ];
        var ch2DrawCalls = {};
        var maxCh2DrawCalls = 0;
        var pmremInCh2 = false;
        var roomTrapTypes = {};
        var spatialOk = { hall: false, canal: false, anvil: false, steam: false, radial: false, boss: false };
        var steamPlayerOnlyOk = false;
        var radialPlayerOnlyOk = false;
        var smelterModelKey = '';
        var bossWeaponsOk = false;
        var pylonModelKey = '';

        for (var r42 = 0; r42 < ch2CombatRooms.length; r42++) {
          var rmId = ch2CombatRooms[r42];
          combat.debugJumpRoom(rmId);
          if (NS.engine.camera) NS.engine.camera.update(fixedDt, { x: 0, z: -1.0 }, { x: 0, z: 0 });
          if (renderer && scene && camera) {
            renderer.render(scene, camera);
            var dcNow = (renderer.info && renderer.info.render) ? renderer.info.render.calls : 999;
            ch2DrawCalls[rmId] = dcNow;
            if (dcNow > maxCh2DrawCalls) maxCh2DrawCalls = dcNow;
          }
          if (scene && scene.environment) pmremInCh2 = true;
          var info42 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
          var ft42 = info42.sceneFeatureTags || {};
          if (ft42.roomTrapType) roomTrapTypes[rmId] = ft42.roomTrapType;
          var vts42 = NS.state.lavaVents || [];

          if (rmId === 'ch2_obsidian_hall') {
            spatialOk.hall = vts42.length >= 4 && vts42.every(function (v) { return Math.sqrt(v.x * v.x + v.z * v.z) > 5.0; });
          } else if (rmId === 'ch2_magma_canal') {
            spatialOk.canal = vts42.length >= 4 && vts42.every(function (v) { return v.trapType === 'canal_surge' && Math.abs(v.x) >= 5.0; });
          } else if (rmId === 'ch2_anvil_yard') {
            spatialOk.anvil = vts42.length >= 4 && vts42.every(function (v) { return v.trapType === 'anvil_shock' && Math.abs(v.x) >= 3.5; });
          } else if (rmId === 'ch2_steam_gallery') {
            spatialOk.steam = vts42.length >= 4 && vts42.every(function (v) { return v.trapType === 'steam_jet' && v.shape === 'rect'; });
            if (vts42[0]) {
              // Verify linear rectangular steam jet hurts ONLY player, 0 damage to enemy!
              var sj = vts42[0];
              sj.phase = 'erupt'; sj.phaseDur = 1.5; sj.timer = 1.0; sj.tickAccum = 0.5;
              p.x = sj.x + 3.5; p.z = sj.z; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.downed = false;
              var hpPBefore = p.hp;
              var sjMob = combat.spawnEnemyFromDef('iron_bulwark', sj.x + 3.5, sj.z);
              if (sjMob) { sjMob.x = sj.x + 3.5; sjMob.z = sj.z; }
              var hpEBefore = sjMob ? sjMob.hp : 0;
              combat.stepLavaVents(fixedDt);
              steamPlayerOnlyOk = (p.hp < hpPBefore) && (!sjMob || sjMob.hp === hpEBefore);
            }
          } else if (rmId === 'ch2_foundry_core') {
            smelterModelKey = ft42.centralCoreModelKey || '';
            spatialOk.radial = vts42.length >= 8 && vts42.every(function (v) { return v.trapType === 'radial_channel' && v.shape === 'rect'; });
            if (vts42[0]) {
              var rc0 = vts42[0];
              rc0.phase = 'erupt'; rc0.phaseDur = 1.2; rc0.timer = 0.8; rc0.tickAccum = 0.5;
              var rDir = NS.utils.yawToDir(rc0.facing || 0);
              var testRx = rc0.x + rDir.x * 3.2;
              var testRz = rc0.z + rDir.z * 3.2;
              p.x = testRx; p.z = testRz; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.downed = false;
              var hpPRBefore = p.hp;
              var rcMob = combat.spawnEnemyFromDef('iron_bulwark', testRx, testRz);
              if (rcMob) { rcMob.x = testRx; rcMob.z = testRz; }
              var hpERBefore = rcMob ? rcMob.hp : 0;
              combat.stepLavaVents(fixedDt);
              radialPlayerOnlyOk = (p.hp < hpPRBefore) && (!rcMob || rcMob.hp === hpERBefore);
            }
          } else if (rmId === 'ch2_boss_arena') {
            spatialOk.boss = vts42.length >= 4 && vts42.every(function (v) { return Math.abs(v.x) >= 4.0; });
            var b42 = NS.state.enemies[0];
            var bm42 = (b42 && b42.rig && b42.rig.rigMeta) || {};
            bossWeaponsOk = !!bm42.isAsymmetricBoss && !!(bm42.hasVerticalAlignedHammer || bm42.hasHorizontalTHammer) && !!bm42.hasLeftPincerCannon && !!bm42.hasSilverHydraulicPincers;
            if (b42) {
              var pyCores = combat.spawnBossSaplingTotems(b42, 2);
              if (pyCores && pyCores[0] && pyCores[0].rig && pyCores[0].rig.rigMeta) {
                pylonModelKey = pyCores[0].rig.rigMeta.coreModelKey || '';
              }
            }
          }
        }

        // 24b. Overseer Phase 1 -> Phase 2 Weapon Switch (<= 50% HP) + Mortar Equidistant Anti-Jitter
        combat.debugJumpRoom('ch2_obsidian_hall');
        for (var c42 = NS.state.enemies.length - 1; c42 >= 0; c42--) {
          if (NS.state.enemies[c42].rig) NS.state.enemies[c42].rig.dispose();
          NS.state.enemies.splice(c42, 1);
        }
        var ov42 = combat.spawnEnemyFromDef('furnace_overseer', 0, -2.5);
        var ovP1Ok = !!(ov42 && ov42.phase === 1 && ov42.rig && ov42.rig.rigMeta && ov42.rig.rigMeta.activeWeaponKey === 'chain_mega_flail');
        if (ov42) {
          ov42.hp = Math.round(ov42.maxHp * 0.44);
          combat.step(fixedDt);
          combat.step(fixedDt);
        }
        var ovP2Ok = !!(ov42 && ov42.phase === 2 && ov42.weaponKey === 'twohand_warhammer' && ov42.rig && ov42.rig.rigMeta && ov42.rig.rigMeta.activeWeaponKey === 'twohand_warhammer');
        var overseerP2Ok = ovP1Ok && ovP2Ok;

        // 24c. Mortar Equidistant Target-Lock Hysteresis Anti-Jitter (120 frames, distance diff < 0.05m)
        for (var c42b = NS.state.enemies.length - 1; c42b >= 0; c42b--) {
          if (NS.state.enemies[c42b].rig) NS.state.enemies[c42b].rig.dispose();
          NS.state.enemies.splice(c42b, 1);
        }
        var om42 = combat.spawnEnemyFromDef('obsidian_mortar', 0, -4.0);
        var mortarSwitchCount = 0;
        var mortarYawFlips = 0;
        if (om42 && NS.state.partner) {
          om42.x = 0; om42.z = -4.0; om42.hp = 99999; om42.maxHp = 99999; om42.cdTimer = 99;
          p.x = -4.0; p.z = 2.0; p.downed = false; p.hp = p.maxHp;
          NS.state.partner.x = 4.02; NS.state.partner.z = 2.0; NS.state.partner.downed = false; NS.state.partner.hp = NS.state.partner.maxHp;
          var prevLockId = null;
          var prevYawDiffSign = 0;
          var prevYaw = om42.facing;
          for (var af = 0; af < 120; af++) {
            // Keep both players equidistant (< 0.05m variance) while oscillating tiny jitter to provoke non-hysteresis aim twitch!
            p.x = -4.0 + ((af % 6 < 3) ? -0.02 : 0.02); p.z = 2.0;
            NS.state.partner.x = 4.0 + ((af % 6 < 3) ? 0.02 : -0.02); NS.state.partner.z = 2.0;
            om42.cdTimer = 99;
            combat.step(fixedDt);
            if (prevLockId && om42.lockedTargetId && om42.lockedTargetId !== prevLockId) mortarSwitchCount += 1;
            if (om42.lockedTargetId) prevLockId = om42.lockedTargetId;
            if (af > 35) {
              var yd = Math.atan2(Math.sin(om42.facing - prevYaw), Math.cos(om42.facing - prevYaw));
              var sgn = Math.abs(yd) > 0.015 ? (yd > 0 ? 1 : -1) : 0;
              if (sgn !== 0 && prevYawDiffSign !== 0 && sgn !== prevYawDiffSign) mortarYawFlips += 1;
              if (sgn !== 0) prevYawDiffSign = sgn;
            }
            prevYaw = om42.facing;
          }
        }
        var mortarAntiJitterOk = (mortarSwitchCount <= 1) && (mortarYawFlips === 0);

        // Return to Lobby -> verify scene.environment cleanly restored to null!
        NS.state.meta.unlockedChapter = savedUnlocked4a2;
        combat.returnToLobby();
        var pmremRestoredOk = !!(scene && scene.environment === null);
        var pmremEnvOk = pmremInCh2 && pmremRestoredOk;
        var drawCallsOk = (maxCh2DrawCalls > 0 && maxCh2DrawCalls <= 230);
        var traps6Ok = spatialOk.hall && spatialOk.canal && spatialOk.anvil && spatialOk.steam && spatialOk.radial && spatialOk.boss && steamPlayerOnlyOk && radialPlayerOnlyOk;
        var dualCoresOk = (smelterModelKey === 'ch2_industrial_steel_cage_smelter') && (pylonModelKey === 'ch2_plasma_obsidian_pylon') && (smelterModelKey !== pylonModelKey);

        phase4a2Check = {
          passed: pmremEnvOk && drawCallsOk && traps6Ok && dualCoresOk && overseerP2Ok && bossWeaponsOk && mortarAntiJitterOk,
          pmremEnvOk: pmremEnvOk,
          maxCh2DrawCalls: maxCh2DrawCalls,
          ch2DrawCalls: ch2DrawCalls,
          traps6Ok: traps6Ok,
          spatialOk: spatialOk,
          steamPlayerOnlyOk: steamPlayerOnlyOk,
          radialPlayerOnlyOk: radialPlayerOnlyOk,
          dualCoresOk: dualCoresOk,
          smelterModelKey: smelterModelKey,
          pylonModelKey: pylonModelKey,
          overseerP2Ok: overseerP2Ok,
          bossWeaponsOk: bossWeaponsOk,
          mortarAntiJitterOk: mortarAntiJitterOk,
          mortarSwitchCount: mortarSwitchCount,
          mortarYawFlips: mortarYawFlips
        };
        if (!phase4a2Check.passed) {
          errors.push('Phase 4A.2 MetalPBR/DrawCalls/Traps6/DualCores/OverseerP2/AntiJitter check failed: ' + JSON.stringify(phase4a2Check));
        }
      }

      // === CHECK 25: Phase 4A.3 Ch2-Only Shadows, Real-Combat DrawCalls, Dark Chains & Flail, Exact 90° Hammer, 4-Layer Beams, Boss True 2-Bar P2 & Option A Core-Linked Overheat Burn ===
      var phase4a3Check = { passed: false };
      {
        var savedUnlocked4a3 = NS.state.meta.unlockedChapter;
        NS.state.meta.unlockedChapter = 2;
        function findPrimaryDirLight() {
          var found = null;
          if (scene) {
            scene.traverse(function (obj) {
              if (!found && obj.isDirectionalLight && obj.castShadow) found = obj;
            });
          }
          return found;
        }
        var lobbyInfoBefore = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var lobbyCh2TagBefore = !!(lobbyInfoBefore.sceneFeatureTags && lobbyInfoBefore.sceneFeatureTags.hasCh2Shadows);

        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch2_obsidian_hall');
        renderOnce();
        var info4a3 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var tags4a3 = info4a3.sceneFeatureTags || {};
        var ch2DirL = findPrimaryDirLight();
        var ch2ShadowActive = !!(ch2DirL && ch2DirL.castShadow && ch2DirL.shadow && ch2DirL.shadow.camera && ch2DirL.shadow.camera.right <= 14.0 && tags4a3.hasCh2Shadows && tags4a3.hasContactAO && scene && scene.environment !== null);
        var mapChainsOk = !!(tags4a3.hasDarkGunmetalChains && tags4a3.chainsClearCenter);

        // Real-combat DrawCalls across all 6 Ch2 combat rooms WITH real shadows ON & full active enemies/traps!
        var ch2CombatRooms4a3 = ['ch2_obsidian_hall', 'ch2_magma_canal', 'ch2_anvil_yard', 'ch2_steam_gallery', 'ch2_foundry_core', 'ch2_boss_arena'];
        var realCombatDC = {};
        var maxNormalCombatDC = 0;
        var bossCombatDC = 0;
        for (var c43i = 0; c43i < ch2CombatRooms4a3.length; c43i++) {
          var r43 = ch2CombatRooms4a3[c43i];
          combat.debugJumpRoom(r43);
          if (r43 === 'ch2_boss_arena' && NS.state.enemies[0]) {
            var bdc = NS.state.enemies[0];
            combat.spawnBossSaplingTotems(bdc, 2);
            combat.startBossPhase2Transition(bdc);
            bdc.phaseTransitionTimer = 0;
            bdc.hp = bdc.maxHp;
            bdc.aiState = 'P2_WIDE_SWEEP';
            simFrames(6);
          } else {
            simFrames(6);
          }
          renderOnce();
          var dcNow43 = renderer ? renderer.info.render.calls : 0;
          realCombatDC[r43] = dcNow43;
          if (r43 === 'ch2_boss_arena') bossCombatDC = dcNow43;
          else maxNormalCombatDC = Math.max(maxNormalCombatDC, dcNow43);
        }
        var combatDcOk = (maxNormalCombatDC > 0 && maxNormalCombatDC <= 230) && (bossCombatDC > 0 && bossCombatDC <= 260);

        // Overseer P1 Flail + Exact 90° Hammer Alignment on Overseer P2, Boss P1, Boss P2
        combat.debugJumpRoom('ch2_anvil_yard');
        for (var ce43 = NS.state.enemies.length - 1; ce43 >= 0; ce43--) {
          if (NS.state.enemies[ce43].rig) NS.state.enemies[ce43].rig.dispose();
          NS.state.enemies.splice(ce43, 1);
        }
        var ov43 = combat.spawnEnemyFromDef('furnace_overseer', 0, -2.0);
        var ovMeta43 = (ov43 && ov43.rig && ov43.rig.rigMeta) || {};
        var flailRemodelOk = !!(ovMeta43.hasFlailHandle && ovMeta43.hasDarkGunmetalChain && ovMeta43.hasSpikedMoltenFlailHead && ovMeta43.chainLinkCount >= 9 && ovMeta43.flailSpikeCount >= 10);
        var chainsAndFlailOk = mapChainsOk && flailRemodelOk;
        var maxHammerErrDeg = 99;
        var hammer90Ok = false;
        if (ov43 && ov43.rig && ov43.rig.setWeaponPhase && ov43.rig.getHammerStrikeAlignment) {
          ov43.rig.setWeaponPhase(2);
          ov43.facing = 0;
          ov43.rig.group.rotation.y = 0;
          var alOvP2 = ov43.rig.getHammerStrikeAlignment();
          var bAlTest = combat.spawnEnemyFromDef('molten_colossus', 0, -4.5);
          var alBP1 = null;
          var alBP2 = null;
          if (bAlTest && bAlTest.rig && bAlTest.rig.getHammerStrikeAlignment) {
            bAlTest.facing = 0;
            bAlTest.rig.group.rotation.y = 0;
            alBP1 = bAlTest.rig.getHammerStrikeAlignment();
            bAlTest.rig.setBossPhase(2);
            alBP2 = bAlTest.rig.getHammerStrikeAlignment();
          }
          if (alOvP2 && alBP1 && alBP2) {
            maxHammerErrDeg = Math.max(alOvP2.angleErrDeg, alOvP2.perpErrDeg, alBP1.angleErrDeg, alBP1.perpErrDeg, alBP2.angleErrDeg, alBP2.perpErrDeg);
            hammer90Ok = !!(alOvP2.isAligned && alBP1.isAligned && alBP2.isAligned && alOvP2.downAngleDeg <= 5 && alBP1.downAngleDeg <= 5 && alBP2.downAngleDeg <= 5);
          }
        }

        // Boss True 2-Bar Phase 2 (Solo 3000->3200, Co-op 3450->3680) + 4-Layer Beams + Option A Core-Linked Overheat Burn!
        NS.state.run.mode = 'solo';
        combat.debugJumpRoom('ch2_boss_arena');
        var boss43 = NS.state.enemies[0];
        var soloP1Hp = boss43 ? boss43.maxHp : 0;
        var soloP2Hp = boss43 ? boss43.phase2MaxHp : 0;
        NS.state.run.mode = 'coop';
        var bCoop43 = combat.spawnEnemyFromDef('molten_colossus', 0, -4.5);
        var coopP1Hp = bCoop43 ? bCoop43.maxHp : 0;
        var coopP2Hp = bCoop43 ? bCoop43.phase2MaxHp : 0;
        if (bCoop43 && bCoop43.rig) bCoop43.rig.dispose();
        NS.state.enemies = boss43 ? [boss43] : [];
        NS.state.run.mode = 'solo';

        var boss2BarOk = false;
        var beam4LayerOk = false;
        var coreOverheatBurnOk = false;
        if (boss43 && boss43.defId === 'molten_colossus') {
          var hpSpecOk = (soloP1Hp === 3000) && (soloP2Hp === 3200) && (coopP1Hp === 3450) && (coopP2Hp === 3680);
          // Fatal Bar 1 hit must NOT kill Boss -> triggers 2.2s invuln PHASE_TRANSITION & switches to Colossal 2H Warhammer!
          boss43.cdTimer = 99;
          combat.applyDamageToEnemy(p, boss43, { dmg: 999999, poise: 0 });
          var enteredP2Trans = (boss43.hp > 0) && (boss43.phase === 2) && (boss43.aiState === 'PHASE_TRANSITION') && (boss43.phaseTransitionTimer > 2.0) &&
            !!(boss43.rig && boss43.rig.rigMeta && boss43.rig.rigMeta.hasColossal2HHammer && !boss43.rig.rigMeta.leftCannonVisible);
          // Invulnerability during transition
          var hpDuringTrans = boss43.hp;
          combat.applyDamageToEnemy(p, boss43, { dmg: 500, poise: 0 });
          var invulnDuringTrans = (boss43.hp === hpDuringTrans);
          // Keep players outside attack reach during 2.2s transition refill so we measure exact 3200/3200 refill!
          p.x = 0; p.z = 10.2;
          if (partner) { partner.x = 2.0; partner.z = 10.2; partner.cdSkill1 = 99; partner.cdSkill2 = 99; }
          boss43.x = 0; boss43.z = -6.0;
          simFrames(140);
          if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);
          var bossHudEl = document.getElementById('boss-hud');
          var bossPhaseTagEl = document.getElementById('boss-phase-tag');
          var refilledP2 = (boss43.hp >= 3120) && (boss43.maxHp === 3200) && (boss43.phaseTransitionTimer === 0) &&
            !!(bossHudEl && bossHudEl.classList.contains('is-phase2')) &&
            !!(bossPhaseTagEl && bossPhaseTagEl.textContent.indexOf('階段 II') !== -1);
          boss2BarOk = hpSpecOk && enteredP2Trans && invulnDuringTrans && refilledP2;

          // Spawn 2 Plasma Pylons -> verify 4-layer beams & Option A Core-Linked Overheat Burn!
          var cores43 = combat.spawnBossSaplingTotems(boss43, 2);
          simFrames(4);
          if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);
          beam4LayerOk = !!(cores43 && cores43.length === 2 && cores43[0].rig && cores43[0].rig.rigMeta && cores43[0].rig.rigMeta.has4LayerBeam && cores43[0].rig.rigMeta.beamLayerCount === 4);
          var ohBadgeEl = document.getElementById('boss-overheat-badge');
          var overheatOnOk = !!(boss43.hammerOverheated && boss43.rig && boss43.rig.rigMeta && boss43.rig.rigMeta.hammerOverheated && ohBadgeEl && ohBadgeEl.classList.contains('is-visible'));
          p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.downed = false; p.moltenBurnTimer = 0;
          combat.applyDamageToActor(p, 20, { applyMoltenBurn: boss43.hammerOverheated });
          var burnAppliedOk = (p.moltenBurnTimer >= 3.5);
          var hpBeforeBurnTick = p.hp;
          simFrames(55);
          var burnTickDmgOk = (p.hp < hpBeforeBurnTick);

          // Destroy ALL furnace_cores -> hammer cools immediately & burn disabled!
          for (var dk43 = 0; dk43 < cores43.length; dk43++) {
            if (cores43[dk43] && cores43[dk43].hp > 0) combat.applyDamageToEnemy(p, cores43[dk43], { dmg: 99999, poise: 0 });
          }
          simFrames(4);
          if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);
          var overheatOffOk = !boss43.hammerOverheated && !(boss43.rig && boss43.rig.rigMeta && boss43.rig.rigMeta.hammerOverheated) && !(ohBadgeEl && ohBadgeEl.classList.contains('is-visible'));
          p.moltenBurnTimer = 0; p.invulnTimer = 0;
          combat.applyDamageToActor(p, 20, { applyMoltenBurn: boss43.hammerOverheated });
          var burnDisabledOk = ((p.moltenBurnTimer || 0) === 0);
          coreOverheatBurnOk = overheatOnOk && burnAppliedOk && burnTickDmgOk && overheatOffOk && burnDisabledOk;
        }

        // Verify Ch1 & Lobby lighting/environment cleanly restored (strict Ch2 isolation!)
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        combat.debugJumpRoom('ch1_moss_courtyard');
        var ch1Info43 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var ch1Isolated = !(ch1Info43.sceneFeatureTags && ch1Info43.sceneFeatureTags.hasCh2Shadows) && !!(scene && scene.environment === null);
        NS.state.meta.unlockedChapter = savedUnlocked4a3;
        combat.returnToLobby();
        var lobInfoAfter = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var lobbyIsolated = !(lobInfoAfter.sceneFeatureTags && lobInfoAfter.sceneFeatureTags.hasCh2Shadows) && !!(scene && scene.environment === null);
        var ch2ShadowOk = !lobbyCh2TagBefore && ch2ShadowActive && ch1Isolated && lobbyIsolated;

        phase4a3Check = {
          passed: ch2ShadowOk && combatDcOk && chainsAndFlailOk && hammer90Ok && beam4LayerOk && boss2BarOk && coreOverheatBurnOk,
          ch2ShadowOk: ch2ShadowOk,
          combatDcOk: combatDcOk,
          maxNormalCombatDC: maxNormalCombatDC,
          bossCombatDC: bossCombatDC,
          realCombatDC: realCombatDC,
          chainsAndFlailOk: chainsAndFlailOk,
          hammer90Ok: hammer90Ok,
          maxHammerErrDeg: maxHammerErrDeg,
          beam4LayerOk: beam4LayerOk,
          boss2BarOk: boss2BarOk,
          soloP1Hp: soloP1Hp,
          soloP2Hp: soloP2Hp,
          coopP1Hp: coopP1Hp,
          coopP2Hp: coopP2Hp,
          coreOverheatBurnOk: coreOverheatBurnOk
        };
        if (!phase4a3Check.passed) {
          errors.push('Phase 4A.3 Shadow/CombatDC/Chains/Hammer90/Beam4L/Boss2Bar/CoreBurn check failed: ' + JSON.stringify(phase4a3Check));
        }
      }

      // === CHECK 26: Phase 4A.4 Ch2 Industrial Iron Portcullis, Bulwark Forged Battle Axe & Ch1/Lobby Shadows + Contact AO + DrawCalls <= 220 ===
      var phase4a4Check = { passed: false };
      {
        var savedUnlocked4a4 = NS.state.meta.unlockedChapter;
        NS.state.meta.unlockedChapter = 2;
        function findShadowDirLight44() {
          var found = null;
          if (scene) {
            scene.traverse(function (obj) {
              if (!found && obj.isDirectionalLight && obj.castShadow) found = obj;
            });
          }
          return found;
        }

        // 26a. Verify ALL 9 Chapter 2 rooms use ch2_iron_portcullis (zero mossy timber gate!) + locked->unlocked lift >= 0.8 + golden curtain!
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, allowDebugBypass: true });
        var ch2Rooms44 = [
          'ch2_obsidian_hall', 'ch2_magma_canal', 'ch2_anvil_yard', 'ch2_steam_gallery',
          'ch2_foundry_core', 'ch2_forge_merchant', 'ch2_ember_camp', 'ch2_forge_event', 'ch2_boss_arena'
        ];
        var ch2PortcullisAllOk = true;
        for (var p44 = 0; p44 < ch2Rooms44.length; p44++) {
          combat.debugJumpRoom(ch2Rooms44[p44]);
          var pi44 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
          if (!pi44.sceneFeatureTags || pi44.sceneFeatureTags.portalType !== 'ch2_iron_portcullis') {
            ch2PortcullisAllOk = false;
          }
        }
        combat.debugJumpRoom('ch2_obsidian_hall');
        var lockedPState = (combat.getActiveSceneInfo && combat.getActiveSceneInfo().portalState) || {};
        var lockedOk = (lockedPState.portalType === 'ch2_iron_portcullis') && !lockedPState.isOpen && (lockedPState.gateLift <= 0.05) && !lockedPState.curtainVisible;
        combat.setPortalOpen(true, false);
        simFrames(42);
        var openPState = (combat.getActiveSceneInfo && combat.getActiveSceneInfo().portalState) || {};
        var unlockedOk = (openPState.portalType === 'ch2_iron_portcullis') && !!openPState.isOpen && (openPState.gateLift >= 0.80) && !!openPState.curtainVisible;
        var ch2PortcullisOk = ch2PortcullisAllOk && lockedOk && unlockedOk;

        // 26b. Verify iron_bulwark right-hand Short-Haft Heavy Forged-Iron Battle Axe (bulwark_forge_axe) grip & <= 5 deg edge alignment!
        for (var cb44 = NS.state.enemies.length - 1; cb44 >= 0; cb44--) {
          if (NS.state.enemies[cb44].rig) NS.state.enemies[cb44].rig.dispose();
          NS.state.enemies.splice(cb44, 1);
        }
        var bw44 = combat.spawnEnemyFromDef('iron_bulwark', 0, -2.0);
        var bwMeta44 = (bw44 && bw44.rig && bw44.rig.rigMeta) || {};
        var bwAlign44 = (bw44 && bw44.rig && bw44.rig.getBulwarkAxeAlignment) ? bw44.rig.getBulwarkAxeAlignment() : null;
        var bulwarkAxeOk = !!(bwMeta44.weaponKey === 'bulwark_forge_axe' && bwMeta44.hasForgeAxe && bwAlign44 && bwAlign44.isAligned && bwAlign44.gripOffsetDist <= 0.05 && bwAlign44.angleErrDeg <= 5);
        var ch2EnvBeforeSwitch = !!(scene && scene.environment !== null);

        // 26c. Verify ALL 7 Chapter 1 rooms have soft directional shadows, Contact AO, ch1_moss_gate, scene.environment === null & real-combat DrawCalls <= 220!
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        var ch1Rooms44 = [
          'ch1_moss_courtyard', 'ch1_shadow_path', 'ch1_spirit_altar',
          'ch1_ancient_spring', 'ch1_merchant_camp', 'ch1_shelter_fire', 'ch1_treant_sanctum'
        ];
        var ch1ShadowAllOk = true;
        var maxCh1CombatDC = 0;
        var ch1DrawCalls = {};
        for (var c1i44 = 0; c1i44 < ch1Rooms44.length; c1i44++) {
          var r1Id = ch1Rooms44[c1i44];
          combat.debugJumpRoom(r1Id);
          simFrames(4);
          renderOnce();
          var dl1 = findShadowDirLight44();
          var info1 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
          var ft1 = info1.sceneFeatureTags || {};
          var dc1 = renderer ? renderer.info.render.calls : 999;
          ch1DrawCalls[r1Id] = dc1;
          if (dc1 > maxCh1CombatDC) maxCh1CombatDC = dc1;
          if (!dl1 || !dl1.castShadow || !ft1.hasSoftDirShadow || !ft1.hasContactAO || ft1.portalType !== 'ch1_moss_gate' || (scene && scene.environment !== null)) {
            ch1ShadowAllOk = false;
          }
        }

        // 26d. Verify Lobby has soft directional shadows, Contact AO, scene.environment === null & DrawCalls <= 220!
        NS.state.meta.unlockedChapter = savedUnlocked4a4;
        combat.returnToLobby();
        simFrames(4);
        renderOnce();
        var dlLob = findShadowDirLight44();
        var infoLob = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var ftLob = infoLob.sceneFeatureTags || {};
        var lobbyDC = renderer ? renderer.info.render.calls : 999;
        var lobbyShadowOk = !!(dlLob && dlLob.castShadow && ftLob.hasSoftDirShadow && ftLob.hasContactAO && scene && scene.environment === null);
        var ch1LobbyShadowOk = ch2EnvBeforeSwitch && ch1ShadowAllOk && lobbyShadowOk;
        var ch1LobbyDcOk = (maxCh1CombatDC > 0 && maxCh1CombatDC <= 220) && (lobbyDC > 0 && lobbyDC <= 220);

        phase4a4Check = {
          passed: ch2PortcullisOk && bulwarkAxeOk && ch1LobbyShadowOk && ch1LobbyDcOk,
          ch2PortcullisOk: ch2PortcullisOk,
          portcullisOpenLift: openPState.gateLift || 0,
          bulwarkAxeOk: bulwarkAxeOk,
          axeAngleErrDeg: bwAlign44 ? bwAlign44.angleErrDeg : 99,
          axeGripOffset: bwAlign44 ? bwAlign44.gripOffsetDist : 99,
          ch1LobbyShadowOk: ch1LobbyShadowOk,
          ch1LobbyDcOk: ch1LobbyDcOk,
          lobbyDC: lobbyDC,
          maxCh1CombatDC: maxCh1CombatDC,
          ch1DrawCalls: ch1DrawCalls
        };
        if (!phase4a4Check.passed) {
          errors.push('Phase 4A.4 Ch2Portcullis/BulwarkAxe/Ch1LobbyShadows check failed: ' + JSON.stringify(phase4a4Check));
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
        phase3cCheck.passed &&
        phase4aCheck.passed &&
        phase4a1Check.passed &&
        phase4a2Check.passed &&
        phase4a3Check.passed &&
        phase4a4Check.passed &&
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
      phase3cCheck: phase3cCheck,
      phase4aCheck: phase4aCheck,
      phase4a1Check: phase4a1Check,
      phase4a2Check: phase4a2Check,
      phase4a3Check: phase4a3Check,
      phase4a4Check: phase4a4Check,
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
    auditMetaModal('TalentCom', 'talent', 'common');
    auditMetaModal('TalentMel', 'talent', 'melee');
    auditMetaModal('AchSkin18', 'ach_skin', 'skins');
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
      'p3b4_01_coop_comp_lock_swap': 'lobby',
      'p3c_01_vertical_talent_tree': 'lobby',
      'p3c_02_18_weapon_skins': 'lobby',
      'p3c_03_boss_totem_interrupt': 'ch1_treant_sanctum',
      'p4a_01_ch2_forge_combat_vents': 'ch2_obsidian_hall',
      'p4a_02_ch2_shop_relics_844x390': 'ch2_forge_merchant',
      'p4a_03_ch2_boss_colossus': 'ch2_boss_arena',
      'p4a1_01_ch2_canal_mortar_vents': 'ch2_magma_canal',
      'p4a1_02_ch2_overseer_flail': 'ch2_steam_gallery',
      'p4a1_03_ch2_coldspring_camp': 'ch2_ember_camp',
      'p4a1_04_ch2_merchant_wagon': 'ch2_forge_merchant',
      'p4a1_05_ch2_forge_altar': 'ch2_forge_event',
      'p4a1_06_ch2_colossus_asymmetric': 'ch2_boss_arena',
      'p4a2_01_ch2_metal_canal_surge': 'ch2_magma_canal',
      'p4a2_02_ch2_steam_linear_trap': 'ch2_steam_gallery',
      'p4a2_03_ch2_smelter_core_radial': 'ch2_foundry_core',
      'p4a2_04_ch2_overseer_p1_vs_p2': 'ch2_anvil_yard',
      'p4a2_05_ch2_colossus_weapons_pylon': 'ch2_boss_arena',
      'p4a2_06_ch2_drawcalls_hud_844x390': 'ch2_magma_canal',
      'p4a3_01_ch2_light_shadow_chains': 'ch2_obsidian_hall',
      'p4a3_02_overseer_flail_and_hammer_angle': 'ch2_anvil_yard',
      'p4a3_03_boss_p1_beams_and_hammer': 'ch2_boss_arena',
      'p4a3_04_boss_p2_colossal_twohand': 'ch2_boss_arena',
      'p4a3_05_ch2_mobile_844x390_hud': 'ch2_boss_arena',
      'p4a4_01_ch2_portcullis_states': 'ch2_obsidian_hall',
      'p4a4_02_bulwark_forge_axe': 'ch2_anvil_yard',
      'p4a4_03_ch1_lighting_shadows': 'ch1_moss_courtyard',
      'p4a4_04_lobby_lighting_shadows': 'lobby'
    };
    var targetScene = map[captureId] || captureId;
    if (targetScene !== 'lobby') {
      var capChapterId = targetScene.indexOf('ch2_') === 0 ? 'ch2_forge' : 'ch1_mist';
      if (capChapterId === 'ch2_forge' && NS.state.meta) {
        NS.state.meta.unlockedChapter = Math.max(NS.state.meta.unlockedChapter || 1, 2);
      }
      combat.startChapterRun({ chapterId: capChapterId, difficulty: 1, allowDebugBypass: true });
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
    } else if (captureId === 'p3c_01_vertical_talent_tree') {
      // Phase 3C Shot 1 (844x390 Mobile Landscape): Vertical 3-Tier Dual-Build Melee Talent Tree
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.currencies = { crystal: 240, melee_seal: 380, ranged_glyph: 190 };
      NS.state.meta.talents.mel_t1_atk = 3;
      NS.state.meta.talents.mel_t1_dr = 2;
      NS.state.meta.talents.mel_t1_swift = 1;
      NS.state.meta.talents.mel_t2_shield = 1;
      NS.state.meta.talents.mel_t2_greatsword = 2;
      NS.state.meta.talents.mel_t3_gs_shatter = 2;
      NS.state.meta.talents.mel_t3_gs_inferno = 1;
      NS.state.meta.activeKeystones.melee_t2 = 'mel_t2_greatsword';
      NS.state.meta.activeKeystones.melee_t3.melee_greatsword = 'mel_t3_gs_shatter';
      combat.syncMetaToActors();
      if (ui && ui.openMetaModal) ui.openMetaModal('talent', 'melee');
      var mb3c = document.getElementById('meta-modal-body');
      if (mb3c) mb3c.scrollTop = 158;
      advance(2);
    } else if (captureId === 'p3c_02_18_weapon_skins') {
      // Phase 3C Shot 2: 6-Weapon Tabs x 3-Tier (18 Mastery Skins) + Difficulty III Starflame Aura + Live 3D Preview
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.weaponClears.melee_greatsword.diff_1 = ['ch1_mist', 'ch2_forge', 'ch3_void'];
      NS.state.meta.weaponClears.melee_greatsword.diff_2 = ['ch1_mist', 'ch2_forge', 'ch3_void'];
      NS.state.meta.weaponClears.melee_shield.diff_1 = ['ch1_mist'];
      NS.state.meta.clearedChapters.diff_3 = ['ch1_mist', 'ch2_forge', 'ch3_void'];
      NS.data.meta.evaluateAchievements(NS.state.meta);
      NS.engine.save.equipSkin('skin_gs_t3', 'melee_greatsword');
      NS.engine.save.setWeaponAuraEnabled(true);
      combat.switchWeapon('melee_greatsword');
      p.x = -2.2; p.z = 2.0; p.facing = 0.55;
      if (p.rig) { p.rig.group.position.set(p.x, 0, p.z); p.rig.group.rotation.y = p.facing; }
      if (ui && ui.openMetaModal) ui.openMetaModal('ach_skin', 'skins', 'melee_greatsword');
      advance(2);
    } else if (captureId === 'p3c_03_boss_totem_interrupt') {
      // Phase 3C Shot 3: Ch1 Ancient Treant Boss w/ Poise Armor, Half-HP Interrupt Bar & 2 Sapling Totems w/ Green Tether Beams!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      var bShot = NS.state.enemies[0];
      if (bShot && bShot.isBoss) {
        bShot.x = 0; bShot.z = -3.6;
        bShot.hp = Math.round(bShot.maxHp * 0.46);
        bShot.poise = Math.round(bShot.maxPoise * 0.72);
        var totsShot = combat.spawnBossSaplingTotems(bShot, 2);
        if (totsShot[0]) { totsShot[0].x = -5.6; totsShot[0].z = -2.0; if (totsShot[0].rig) totsShot[0].rig.group.position.set(-5.6, 0, -2.0); }
        if (totsShot[1]) { totsShot[1].x = 5.6; totsShot[1].z = -2.0; if (totsShot[1].rig) totsShot[1].rig.group.position.set(5.6, 0, -2.0); }
        combat.startBossChannel(bShot);
        bShot.channelTimer = 3.2;
        bShot.interruptPoise = 92;
      }
      p.x = -1.6; p.z = 1.0; p.facing = NS.utils.dirToYaw(1.6, -4.6);
      if (partner) { partner.x = 3.2; partner.z = 1.4; partner.facing = NS.utils.dirToYaw(2.4, -3.4); }
      advance(3);
    } else if (captureId === 'p4a_01_ch2_forge_combat_vents') {
      // Phase 4A Shot 1: Ch2 Obsidian Hall combat with giant anvils, cast-iron pillars, warning+erupting lava vents & Bulwark/Bomber/Mortar!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var ci4 = NS.state.enemies.length - 1; ci4 >= 0; ci4--) {
        if (NS.state.enemies[ci4].rig) NS.state.enemies[ci4].rig.dispose();
        NS.state.enemies.splice(ci4, 1);
      }
      var bwS = combat.spawnEnemyFromDef('iron_bulwark', -0.4, -2.0);
      if (bwS) { bwS.x = -0.4; bwS.z = -2.0; bwS.facing = 0.25; }
      var mbS = combat.spawnEnemyFromDef('magma_bomber', 2.6, -0.6);
      if (mbS) { mbS.x = 2.6; mbS.z = -0.6; mbS.facing = -0.8; mbS.aiState = 'WINDUP'; }
      var omS = combat.spawnEnemyFromDef('obsidian_mortar', -3.6, -4.2);
      if (omS) { omS.x = -3.6; omS.z = -4.2; omS.facing = 0.4; }
      var vts = NS.state.lavaVents || [];
      if (vts[0]) { vts[0].phase = 'erupt'; vts[0].phaseDur = 1.2; vts[0].timer = 0.65; if (vts[0].visual) vts[0].visual.setPhase('erupt', 0.45); }
      if (vts[1]) { vts[1].phase = 'warn'; vts[1].phaseDur = 2.0; vts[1].timer = 0.75; if (vts[1].visual) vts[1].visual.setPhase('warn', 0.62); }
      p.x = -1.4; p.z = 1.6; p.facing = NS.utils.dirToYaw(1.0, -3.6);
      if (partner) { partner.x = 2.8; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-0.4, -3.8); }
      advance(3);
    } else if (captureId === 'p4a_02_ch2_shop_relics_844x390') {
      // Phase 4A Shot 2: Mobile landscape 844x390 Ch2 Forge Merchant with Molten Relics cleanly open!
      p.gold = 320;
      var itShop2 = NS.state.run.roomInteractTarget;
      if (itShop2) { p.x = itShop2.x; p.z = itShop2.z + 0.35; p.facing = Math.PI; }
      NS.state.run.shopStock = [
        { type: 'relic', id: 'obsidian_hearth', name: '黑曜爐心', rarity: 'epic', desc: NS.data.cards.relics.obsidian_hearth.desc, price: 108, origPrice: 108, sold: false },
        { type: 'relic', id: 'forged_counter_bracer', name: '鍛鐵反震護腕', rarity: 'rare', desc: NS.data.cards.relics.forged_counter_bracer.desc, price: 82, origPrice: 82, sold: false },
        { type: 'relic', id: 'ember_whetstone', name: '餘燼淬刃石', rarity: 'rare', desc: NS.data.cards.relics.ember_whetstone.desc, price: 84, origPrice: 84, sold: false },
        { type: 'relic', id: 'molten_striders', name: '熔核急行靴', rarity: 'common', desc: NS.data.cards.relics.molten_striders.desc, price: 62, origPrice: 62, sold: false }
      ];
      advance(2);
      combat.openRoomInteractModal();
      advance(2);
    } else if (captureId === 'p4a_03_ch2_boss_colossus') {
      // Phase 4A Shot 3: Ch2 Boss Molten Colossus Phase 2 (2 Lateral Furnace Cores w/ Fiery Tether Beams, 4.0s Interrupt Bar, Active Lava Vents!)
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      var bCol = NS.state.enemies[0];
      if (bCol && bCol.isBoss) {
        bCol.x = 0; bCol.z = -3.8;
        bCol.hp = Math.round(bCol.maxHp * 0.48);
        bCol.poise = Math.round(bCol.maxPoise * 0.74);
        bCol.phase2Active = true;
        combat.spawnBossSaplingTotems(bCol, 2);
        combat.startBossChannel(bCol);
        bCol.channelTimer = 3.1;
        bCol.interruptPoise = 108;
      }
      var bVents = NS.state.lavaVents || [];
      if (bVents[0]) { bVents[0].phase = 'erupt'; bVents[0].phaseDur = 1.2; bVents[0].timer = 0.6; if (bVents[0].visual) bVents[0].visual.setPhase('erupt', 0.5); }
      if (bVents[1]) { bVents[1].phase = 'warn'; bVents[1].phaseDur = 2.0; bVents[1].timer = 0.8; if (bVents[1].visual) bVents[1].visual.setPhase('warn', 0.6); }
      p.x = -1.6; p.z = 1.4; p.facing = NS.utils.dirToYaw(1.6, -5.2);
      if (partner) { partner.x = 3.2; partner.z = 1.8; partner.facing = NS.utils.dirToYaw(4.6, -3.0); }
      advance(3);
    } else if (captureId === 'p4a1_01_ch2_canal_mortar_vents') {
      // Phase 4A.1 Shot 1: Ch2-2 Magma Canal iron grate floor over magma river, idle cast-iron floor vents (ZERO warning circles), Obsidian Mortar firing 3D parabolic lava shell mid-flight!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c1 = NS.state.enemies.length - 1; c1 >= 0; c1--) {
        if (NS.state.enemies[c1].rig) NS.state.enemies[c1].rig.dispose();
        NS.state.enemies.splice(c1, 1);
      }
      var omC1 = combat.spawnEnemyFromDef('obsidian_mortar', -4.2, -3.6);
      if (omC1) { omC1.x = -4.2; omC1.z = -3.6; omC1.facing = NS.utils.dirToYaw(5.0, 4.4); if (omC1.rig && omC1.rig.triggerRecoil) omC1.rig.triggerRecoil(); }
      var bwC1 = combat.spawnEnemyFromDef('iron_bulwark', 2.4, -2.2);
      if (bwC1) { bwC1.x = 2.4; bwC1.z = -2.2; bwC1.facing = NS.utils.dirToYaw(-3.4, 3.6); }
      var mbC1 = combat.spawnEnemyFromDef('magma_bomber', 4.6, 0.2);
      if (mbC1) { mbC1.x = 4.6; mbC1.z = 0.2; mbC1.facing = NS.utils.dirToYaw(-5.6, 1.4); mbC1.aiState = 'WINDUP'; }
      var vC1 = NS.state.lavaVents || [];
      for (var vi1 = 0; vi1 < vC1.length; vi1++) {
        vC1[vi1].phase = 'idle'; vC1[vi1].timer = 6.0;
        if (vC1[vi1].visual) vC1[vi1].visual.setPhase('idle', 0);
      }
      // Spawn actual 3D parabolic mortar shell near apex + crisp red landing telegraph
      if (combat.spawnMortarShell) {
        combat.spawnMortarShell({
          startX: -3.9, startY: 1.95, startZ: -3.2,
          targetX: 0.9, targetZ: 0.9,
          peakY: 4.8, duration: 1.40, elapsed: 0.62
        });
      }
      if (NS.engine.net && NS.engine.net.q) {
        var q1 = NS.engine.net.q;
        combat.applyNetworkTelegraph({ id: 'cap_tg_p4a1_1', tgType: 'circle', x: q1(0.9), z: q1(0.9), r: q1(2.5), dur: q1(1.4), rem: q1(0.78) });
      }
      p.x = -1.6; p.z = 2.4; p.facing = NS.utils.dirToYaw(3.8, -4.6);
      if (partner) { partner.x = 2.8; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-6.0, -6.0); }
      advance(3);
    } else if (captureId === 'p4a1_02_ch2_overseer_flail') {
      // Phase 4A.1 Shot 2: Ch2-4 Steam Gallery cold riveted iron deck + brass steam pipes + Furnace Overseer mid-FLAIL_WHIRL!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c2 = NS.state.enemies.length - 1; c2 >= 0; c2--) {
        if (NS.state.enemies[c2].rig) NS.state.enemies[c2].rig.dispose();
        NS.state.enemies.splice(c2, 1);
      }
      var ovC2 = combat.spawnEnemyFromDef('furnace_overseer', 0.2, -1.6);
      if (ovC2) {
        ovC2.x = 0.2; ovC2.z = -1.6; ovC2.facing = 0.25;
        ovC2.aiState = 'FLAIL_WHIRL';
        ovC2.stateTimer = 1.2;
      }
      var vC2 = NS.state.lavaVents || [];
      for (var vi2 = 0; vi2 < vC2.length; vi2++) {
        vC2[vi2].phase = 'idle'; vC2[vi2].timer = 6.0;
        if (vC2[vi2].visual) vC2[vi2].visual.setPhase('idle', 0);
      }
      p.x = -2.4; p.z = 2.0; p.facing = NS.utils.dirToYaw(2.6, -3.6);
      if (partner) { partner.x = 3.2; partner.z = 2.4; partner.facing = NS.utils.dirToYaw(-3.0, -4.0); }
      advance(12);
    } else if (captureId === 'p4a1_03_ch2_coldspring_camp') {
      // Phase 4A.1 Shot 3: Ch2-7 Cold Spring Rest Station (octagonal cerulean spring pool, cool mist, side stove, ZERO campfire, proximity button visible!)
      var it3 = NS.state.run.roomInteractTarget;
      p.x = (it3 ? it3.x : 0) - 0.8;
      p.z = (it3 ? it3.z : -0.6) + 2.15;
      p.facing = Math.PI;
      if (partner) { partner.x = 2.6; partner.z = 2.2; partner.facing = NS.utils.dirToYaw(-2.6, -2.8); }
      advance(8);
    } else if (captureId === 'p4a1_04_ch2_merchant_wagon') {
      // Phase 4A.1 Shot 4: Ch2-6 Armored Forge Merchant Wagon Stall (corrugated roof, warm lanterns, weapon rack, proximity CTA!)
      var it4 = NS.state.run.roomInteractTarget;
      p.x = (it4 ? it4.x : 0) - 0.6;
      p.z = (it4 ? it4.z : -1.0) + 1.85;
      p.facing = Math.PI;
      if (partner) { partner.x = 2.6; partner.z = 1.6; partner.facing = NS.utils.dirToYaw(-2.6, -2.6); }
      advance(6);
    } else if (captureId === 'p4a1_05_ch2_forge_altar') {
      // Phase 4A.1 Shot 5: Ch2-8 Forge God Altar (3-tier obsidian pedestal, molten-gold crack monolith, levitating rune halo, twin tall torches!)
      var it5 = NS.state.run.roomInteractTarget;
      p.x = (it5 ? it5.x : 0) - 0.8;
      p.z = (it5 ? it5.z : -0.9) + 1.95;
      p.facing = Math.PI;
      if (partner) { partner.x = 2.5; partner.z = 1.9; partner.facing = NS.utils.dirToYaw(-2.5, -2.8); }
      advance(10);
    } else if (captureId === 'p4a1_06_ch2_colossus_asymmetric') {
      // Phase 4A.1 Shot 6: Ch2-9 Asymmetric Molten Colossus (Right giant warhammer + Left pincer cannon firing 3D mortar shell) + Partner Downed (SINGLE banner, ZERO overlap!)
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      var bCol6 = NS.state.enemies[0];
      if (bCol6 && bCol6.isBoss) {
        bCol6.x = 0.0; bCol6.z = -3.4; bCol6.facing = 0.1;
        bCol6.hp = Math.round(bCol6.maxHp * 0.68);
        bCol6.poise = Math.round(bCol6.maxPoise * 0.72);
        if (bCol6.rig && bCol6.rig.triggerRecoil) bCol6.rig.triggerRecoil();
      }
      var vC6 = NS.state.lavaVents || [];
      if (vC6[0]) { vC6[0].phase = 'idle'; vC6[0].timer = 6.0; if (vC6[0].visual) vC6[0].visual.setPhase('idle', 0); }
      if (vC6[1]) { vC6[1].phase = 'warn'; vC6[1].phaseDur = 2.0; vC6[1].timer = 0.9; if (vC6[1].visual) vC6[1].visual.setPhase('warn', 0.55); }
      if (combat.spawnMortarShell) {
        combat.spawnMortarShell({
          startX: -1.48, startY: 2.65, startZ: -2.6,
          targetX: -2.4, targetZ: 1.5,
          peakY: 5.2, duration: 1.35, elapsed: 0.52
        });
      }
      if (NS.engine.net && NS.engine.net.q) {
        var q6 = NS.engine.net.q;
        combat.applyNetworkTelegraph({ id: 'cap_tg_p4a1_6', tgType: 'circle', x: q6(-2.4), z: q6(1.5), r: q6(2.7), dur: q6(1.35), rem: q6(0.83) });
      }
      p.x = -0.8; p.z = 2.4; p.facing = NS.utils.dirToYaw(0.8, -5.8);
      if (partner) {
        partner.x = 2.8; partner.z = 1.6;
        partner.hp = 10; partner.shieldHp = 0; partner.invulnTimer = 0;
        combat.applyDamageToActor(partner, 999);
        partner.bleedTimer = 16.4;
      }
      advance(3);
    } else if (captureId === 'p4a2_01_ch2_metal_canal_surge') {
      // Phase 4A.2 Shot 1: Ch2-2 Magma Canal — gleaming cold-silver metallic bridge, 3D interlaced iron bars/cages/chains, natural 3-layer fire surges ONLY over side canals (center bridge safe)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c21 = NS.state.enemies.length - 1; c21 >= 0; c21--) {
        if (NS.state.enemies[c21].rig) NS.state.enemies[c21].rig.dispose();
        NS.state.enemies.splice(c21, 1);
      }
      var bw21 = combat.spawnEnemyFromDef('iron_bulwark', 0.2, -3.4);
      if (bw21) { bw21.x = 0.2; bw21.z = -3.4; bw21.facing = 0.1; }
      var om21 = combat.spawnEnemyFromDef('obsidian_mortar', -2.6, -4.6);
      if (om21) { om21.x = -2.6; om21.z = -4.6; om21.facing = 0.4; }
      var v21 = NS.state.lavaVents || [];
      if (v21[0]) { v21[0].phase = 'erupt'; v21[0].phaseDur = 1.2; v21[0].timer = 0.55; if (v21[0].visual) v21[0].visual.setPhase('erupt', 0.52); }
      if (v21[1]) { v21[1].phase = 'warn'; v21[1].phaseDur = 2.0; v21[1].timer = 0.85; if (v21[1].visual) v21[1].visual.setPhase('warn', 0.58); }
      if (v21[2]) { v21[2].phase = 'idle'; v21[2].timer = 6.0; if (v21[2].visual) v21[2].visual.setPhase('idle', 0); }
      if (v21[3]) { v21[3].phase = 'erupt'; v21[3].phaseDur = 1.2; v21[3].timer = 0.62; if (v21[3].visual) v21[3].visual.setPhase('erupt', 0.48); }
      p.x = -1.2; p.z = 1.8; p.facing = NS.utils.dirToYaw(1.4, -5.2);
      if (partner) { partner.x = 2.0; partner.z = 2.6; partner.facing = NS.utils.dirToYaw(-1.8, -6.0); }
      advance(4);
    } else if (captureId === 'p4a2_02_ch2_steam_linear_trap') {
      // Phase 4A.2 Shot 2: Ch2-4 Steam Gallery — strong metallic riveted steel deck, brass steam pipes & linear rectangular high-pressure white steam jets!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c22 = NS.state.enemies.length - 1; c22 >= 0; c22--) {
        if (NS.state.enemies[c22].rig) NS.state.enemies[c22].rig.dispose();
        NS.state.enemies.splice(c22, 1);
      }
      var bw22 = combat.spawnEnemyFromDef('iron_bulwark', 1.8, -2.4);
      if (bw22) { bw22.x = 1.8; bw22.z = -2.4; bw22.facing = -0.35; }
      var v22 = NS.state.lavaVents || [];
      if (v22[0]) { v22[0].phase = 'erupt'; v22[0].phaseDur = 1.5; v22[0].timer = 0.72; if (v22[0].visual) v22[0].visual.setPhase('erupt', 0.52); }
      if (v22[1]) { v22[1].phase = 'warn'; v22[1].phaseDur = 1.7; v22[1].timer = 0.65; if (v22[1].visual) v22[1].visual.setPhase('warn', 0.62); }
      if (v22[2]) { v22[2].phase = 'erupt'; v22[2].phaseDur = 1.5; v22[2].timer = 0.78; if (v22[2].visual) v22[2].visual.setPhase('erupt', 0.48); }
      if (v22[3]) { v22[3].phase = 'idle'; v22[3].timer = 5.0; if (v22[3].visual) v22[3].visual.setPhase('idle', 0); }
      p.x = -2.4; p.z = 0.4; p.facing = NS.utils.dirToYaw(4.2, -2.8);
      if (partner) { partner.x = 3.2; partner.z = 0.8; partner.facing = NS.utils.dirToYaw(-1.4, -3.2); }
      advance(4);
    } else if (captureId === 'p4a2_03_ch2_smelter_core_radial') {
      // Phase 4A.2 Shot 3: Ch2-5 Foundry Core — giant central Industrial Steel-Cage Blast Smelter + counter-rotating cooling gears + '+' radial molten wave pulse!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c23 = NS.state.enemies.length - 1; c23 >= 0; c23--) {
        if (NS.state.enemies[c23].rig) NS.state.enemies[c23].rig.dispose();
        NS.state.enemies.splice(c23, 1);
      }
      var v23 = NS.state.lavaVents || [];
      for (var vi23 = 0; vi23 < v23.length; vi23++) {
        if (v23[vi23].syncGroup === 0) {
          v23[vi23].phase = 'erupt'; v23[vi23].phaseDur = 1.2; v23[vi23].timer = 0.58;
          if (v23[vi23].visual) v23[vi23].visual.setPhase('erupt', 0.52);
        } else {
          v23[vi23].phase = 'warn'; v23[vi23].phaseDur = 2.0; v23[vi23].timer = 0.9;
          if (v23[vi23].visual) v23[vi23].visual.setPhase('warn', 0.55);
        }
      }
      p.x = -3.8; p.z = 3.6; p.facing = NS.utils.dirToYaw(3.8, -3.6);
      if (partner) { partner.x = 4.2; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-4.2, -3.2); }
      advance(6);
    } else if (captureId === 'p4a2_04_ch2_overseer_p1_vs_p2') {
      // Phase 4A.2 Shot 4: Side-by-side Furnace Overseer Phase 1 (2x Mega Silver-Chain Flail) vs Phase 2 (Massive Two-Handed Molten Warhammer)!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c24 = NS.state.enemies.length - 1; c24 >= 0; c24--) {
        if (NS.state.enemies[c24].rig) NS.state.enemies[c24].rig.dispose();
        NS.state.enemies.splice(c24, 1);
      }
      var ovP1 = combat.spawnEnemyFromDef('furnace_overseer', -2.8, -1.8);
      if (ovP1) {
        ovP1.x = -2.8; ovP1.z = -1.8; ovP1.facing = 0.25;
        ovP1.phase = 1; ovP1.aiState = 'FLAIL_WHIRL'; ovP1.stateTimer = 1.5;
        if (ovP1.rig && ovP1.rig.setWeaponPhase) ovP1.rig.setWeaponPhase(1);
      }
      var ovP2 = combat.spawnEnemyFromDef('furnace_overseer', 2.8, -1.8);
      if (ovP2) {
        ovP2.x = 2.8; ovP2.z = -1.8; ovP2.facing = -0.25;
        ovP2.hp = Math.round(ovP2.maxHp * 0.42);
        ovP2.phase = 2; ovP2.weaponKey = 'twohand_warhammer'; ovP2.aiState = 'HAMMER_SWEEP'; ovP2.stateTimer = 1.5;
        if (ovP2.rig && ovP2.rig.setWeaponPhase) ovP2.rig.setWeaponPhase(2);
      }
      var v24 = NS.state.lavaVents || [];
      for (var vi24 = 0; vi24 < v24.length; vi24++) {
        v24[vi24].phase = 'idle'; v24[vi24].timer = 6.0;
        if (v24[vi24].visual) v24[vi24].visual.setPhase('idle', 0);
      }
      p.x = -2.2; p.z = 3.2; p.facing = NS.utils.dirToYaw(-0.6, -5.0);
      if (partner) { partner.x = 2.6; partner.z = 3.4; partner.facing = NS.utils.dirToYaw(0.2, -5.2); }
      advance(8);
    } else if (captureId === 'p4a2_05_ch2_colossus_weapons_pylon') {
      // Phase 4A.2 Shot 5: Ch2-9 Boss Colossus — Unmistakable Right Horizontal T-Hammer + Left Forward Furnace Cannon & Bright-Silver Hydraulic Pincers + 2 Obsidian-Bronze High-Voltage Plasma Pylons!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      var bCol25 = NS.state.enemies[0];
      if (bCol25 && bCol25.isBoss) {
        bCol25.x = 0.0; bCol25.z = -1.6; bCol25.facing = 0.05;
        bCol25.hp = Math.round(bCol25.maxHp * 0.62);
        bCol25.phase2Active = true;
        bCol25.aiState = 'CHASE';
        bCol25.cdTimer = 9.0;
        var pys25 = combat.spawnBossSaplingTotems(bCol25, 2);
        if (pys25 && pys25[0]) { pys25[0].x = -7.6; pys25[0].z = -1.2; }
        if (pys25 && pys25[1]) { pys25[1].x = 7.6; pys25[1].z = -1.2; pys25[1].hp = Math.round(pys25[1].maxHp * 0.45); }
        if (bCol25.rig && bCol25.rig.triggerRecoil) bCol25.rig.triggerRecoil();
      }
      var v25 = NS.state.lavaVents || [];
      for (var vi25 = 0; vi25 < v25.length; vi25++) {
        v25[vi25].phase = (vi25 === 2 ? 'warn' : 'idle');
        v25[vi25].timer = (vi25 === 2 ? 0.9 : 6.0);
        if (v25[vi25].visual) v25[vi25].visual.setPhase(v25[vi25].phase, vi25 === 2 ? 0.55 : 0);
      }
      p.x = -1.8; p.z = 3.2; p.facing = NS.utils.dirToYaw(1.8, -4.8);
      if (partner) { partner.x = 2.6; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(4.8, -4.2); }
      advance(4);
    } else if (captureId === 'p4a2_06_ch2_drawcalls_hud_844x390') {
      // Phase 4A.2 Shot 6: Mobile Landscape 844x390 Ch2 Magma Canal brawl showing low DrawCalls + crisp non-overlapping HUD & natural 3-layer fire!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      var v26 = NS.state.lavaVents || [];
      if (v26[0]) { v26[0].phase = 'erupt'; v26[0].phaseDur = 1.2; v26[0].timer = 0.58; if (v26[0].visual) v26[0].visual.setPhase('erupt', 0.52); }
      if (v26[1]) { v26[1].phase = 'warn'; v26[1].phaseDur = 2.0; v26[1].timer = 0.85; if (v26[1].visual) v26[1].visual.setPhase('warn', 0.58); }
      p.x = -0.8; p.z = 1.6; p.facing = NS.utils.dirToYaw(1.2, -4.0);
      if (partner) { partner.x = 2.2; partner.z = 2.2; partner.facing = NS.utils.dirToYaw(-1.6, -4.5); }
      advance(4);
    } else if (captureId === 'p4a3_01_ch2_light_shadow_chains') {
      // Phase 4A.3 Shot 1: Ch2-1 Obsidian Hall — dramatic oblique warm-gold directional real shadows + grounded Contact AO + dark-gunmetal perimeter catenary chains!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c31 = NS.state.enemies.length - 1; c31 >= 0; c31--) {
        if (NS.state.enemies[c31].rig) NS.state.enemies[c31].rig.dispose();
        NS.state.enemies.splice(c31, 1);
      }
      var bw31 = combat.spawnEnemyFromDef('iron_bulwark', -2.4, -2.8);
      if (bw31) { bw31.x = -2.4; bw31.z = -2.8; bw31.facing = 0.45; }
      var mb31 = combat.spawnEnemyFromDef('magma_bomber', 2.4, -3.2);
      if (mb31) { mb31.x = 2.4; mb31.z = -3.2; mb31.facing = -0.35; }
      var om31 = combat.spawnEnemyFromDef('obsidian_mortar', 0.0, -5.0);
      if (om31) { om31.x = 0.0; om31.z = -5.0; om31.facing = 0.0; }
      var v31 = NS.state.lavaVents || [];
      if (v31[0]) { v31[0].phase = 'warn'; v31[0].phaseDur = 2.0; v31[0].timer = 0.9; if (v31[0].visual) v31[0].visual.setPhase('warn', 0.55); }
      if (v31[1]) { v31[1].phase = 'idle'; v31[1].timer = 6.0; if (v31[1].visual) v31[1].visual.setPhase('idle', 0); }
      p.x = -1.6; p.z = 2.2; p.facing = NS.utils.dirToYaw(1.4, -5.0);
      if (partner) { partner.x = 2.2; partner.z = 2.6; partner.facing = NS.utils.dirToYaw(-1.2, -5.4); }
      advance(5);
    } else if (captureId === 'p4a3_02_overseer_flail_and_hammer_angle') {
      // Phase 4A.3 Shot 2: Side-by-side Overseer P1 (forged handle + dark-gunmetal catenary/taut chain + 10-spike molten meteor) vs Overseer P2 (exact 90° Y-axis hammer slam alignment)!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c32 = NS.state.enemies.length - 1; c32 >= 0; c32--) {
        if (NS.state.enemies[c32].rig) NS.state.enemies[c32].rig.dispose();
        NS.state.enemies.splice(c32, 1);
      }
      var ov32a = combat.spawnEnemyFromDef('furnace_overseer', -3.0, -1.6);
      if (ov32a) {
        ov32a.x = -3.0; ov32a.z = -1.6; ov32a.facing = 0.52;
        ov32a.phase = 1; ov32a.aiState = 'IDLE'; ov32a.cdTimer = 99;
        if (ov32a.rig && ov32a.rig.setWeaponPhase) ov32a.rig.setWeaponPhase(1);
      }
      var ov32b = combat.spawnEnemyFromDef('furnace_overseer', 2.8, -1.6);
      if (ov32b) {
        ov32b.x = 2.8; ov32b.z = -1.6; ov32b.facing = -0.58;
        ov32b.hp = Math.round(ov32b.maxHp * 0.42);
        ov32b.phase = 2; ov32b.weaponKey = 'twohand_warhammer'; ov32b.aiState = 'HAMMER_SLAM'; ov32b.stateTimer = 2.0; ov32b.cdTimer = 99;
        if (ov32b.rig && ov32b.rig.setWeaponPhase) ov32b.rig.setWeaponPhase(2);
      }
      var v32 = NS.state.lavaVents || [];
      for (var vi32 = 0; vi32 < v32.length; vi32++) {
        v32[vi32].phase = 'idle'; v32[vi32].timer = 6.0;
        if (v32[vi32].visual) v32[vi32].visual.setPhase('idle', 0);
      }
      p.x = -2.2; p.z = 3.2; p.facing = NS.utils.dirToYaw(-0.4, -4.8);
      if (partner) { partner.x = 2.6; partner.z = 3.4; partner.facing = NS.utils.dirToYaw(0.2, -5.0); }
      advance(5);
    } else if (captureId === 'p4a3_03_boss_p1_beams_and_hammer') {
      // Phase 4A.3 Shot 3: Boss Phase I (3000 HP) + 2 Plasma Pylons firing 4-layer plasma conduit beams into Boss Chest Core + Overheated Y-axis Warhammer + HUD 🔥 巨錘過熱!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      var b33 = NS.state.enemies[0];
      if (b33 && b33.isBoss) {
        b33.x = 0.0; b33.z = -1.8; b33.facing = 0.28;
        b33.hp = Math.round(b33.maxHp * 0.66);
        b33.aiState = 'IDLE'; b33.cdTimer = 99;
        var pys33 = combat.spawnBossSaplingTotems(b33, 2);
        if (pys33 && pys33[0]) { pys33[0].x = -7.6; pys33[0].z = -1.2; }
        if (pys33 && pys33[1]) { pys33[1].x = 7.6; pys33[1].z = -1.2; }
        b33.hammerOverheated = true;
        if (b33.rig && b33.rig.setOverheat) b33.rig.setOverheat(true);
      }
      var v33 = NS.state.lavaVents || [];
      for (var vi33 = 0; vi33 < v33.length; vi33++) {
        v33[vi33].phase = (vi33 === 0 ? 'warn' : 'idle');
        v33[vi33].timer = (vi33 === 0 ? 0.9 : 6.0);
        if (v33[vi33].visual) v33[vi33].visual.setPhase(v33[vi33].phase, vi33 === 0 ? 0.55 : 0);
      }
      p.x = -1.8; p.z = 3.2; p.facing = NS.utils.dirToYaw(1.8, -5.0);
      if (partner) { partner.x = 2.6; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(4.8, -4.4); }
      advance(6);
    } else if (captureId === 'p4a3_04_boss_p2_colossal_twohand') {
      // Phase 4A.3 Shot 4: Boss Phase II · 熔核覺醒 (3200/3200 Bar 2, crimson HUD) wielding Scheme A Colossal Two-Handed Molten Warhammer (left cannon shattered!) + oblique real shadow!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var b34 = NS.state.enemies[0];
      if (b34 && b34.isBoss) {
        b34.x = 0.0; b34.z = -1.8; b34.facing = 0.56;
        combat.startBossPhase2Transition(b34);
        b34.phaseTransitionTimer = 0;
        b34.hp = b34.maxHp;
        b34.aiState = 'IDLE';
        b34.cdTimer = 99;
        var pys34 = combat.spawnBossSaplingTotems(b34, 2);
        if (pys34 && pys34[0]) { pys34[0].x = -7.6; pys34[0].z = -1.2; }
        if (pys34 && pys34[1]) { pys34[1].x = 7.6; pys34[1].z = -1.2; }
        b34.hammerOverheated = true;
        if (b34.rig && b34.rig.setOverheat) b34.rig.setOverheat(true);
      }
      var v34 = NS.state.lavaVents || [];
      for (var vi34 = 0; vi34 < v34.length; vi34++) {
        v34[vi34].phase = (vi34 === 1 ? 'erupt' : 'idle');
        v34[vi34].timer = (vi34 === 1 ? 0.6 : 6.0);
        if (v34[vi34].visual) v34[vi34].visual.setPhase(v34[vi34].phase, vi34 === 1 ? 0.5 : 0);
      }
      p.x = -2.0; p.z = 3.2; p.facing = NS.utils.dirToYaw(2.0, -5.0);
      if (partner) { partner.x = 2.8; partner.z = 3.0; partner.facing = NS.utils.dirToYaw(-2.8, -4.8); }
      advance(6);
    } else if (captureId === 'p4a3_05_ch2_mobile_844x390_hud') {
      // Phase 4A.3 Shot 5: Mobile Landscape 844x390 Boss Phase II + Overheat Badge + Active Beams & Brawl HUD!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      var b35 = NS.state.enemies[0];
      if (b35 && b35.isBoss) {
        b35.x = 0.0; b35.z = -1.8; b35.facing = 0.25;
        combat.startBossPhase2Transition(b35);
        b35.phaseTransitionTimer = 0;
        b35.hp = Math.round(b35.maxHp * 0.78);
        b35.aiState = 'IDLE';
        b35.cdTimer = 99;
        var pys35 = combat.spawnBossSaplingTotems(b35, 2);
        if (pys35 && pys35[0]) { pys35[0].x = -7.6; pys35[0].z = -1.2; }
        if (pys35 && pys35[1]) { pys35[1].x = 7.6; pys35[1].z = -1.2; }
        b35.hammerOverheated = true;
        if (b35.rig && b35.rig.setOverheat) b35.rig.setOverheat(true);
      }
      p.x = -1.6; p.z = 2.6; p.facing = NS.utils.dirToYaw(1.6, -4.4);
      if (partner) { partner.x = 2.4; partner.z = 2.8; partner.facing = NS.utils.dirToYaw(-2.4, -4.6); }
      advance(6);
    } else if (captureId === 'p4a4_01_ch2_portcullis_states') {
      // Phase 4A.4 Shot 1: Ch2 North Industrial Heavy Forged-Iron Portcullis (riveted pillars, brass gear lintel, twin braziers, lifted iron grate & glowing warm-gold molten portal curtain!)
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c441 = NS.state.enemies.length - 1; c441 >= 0; c441--) {
        if (NS.state.enemies[c441].rig) NS.state.enemies[c441].rig.dispose();
        NS.state.enemies.splice(c441, 1);
      }
      NS.state.run.waveQueue = [];
      NS.state.run.portalOpen = true;
      NS.state.mode = 'noncombat';
      combat.setPortalOpen(true, true);
      if (ui && ui.onModeChanged) ui.onModeChanged('noncombat');
      var v441 = NS.state.lavaVents || [];
      for (var vi441 = 0; vi441 < v441.length; vi441++) {
        v441[vi441].phase = 'idle'; v441[vi441].timer = 6.0;
        if (v441[vi441].visual) v441[vi441].visual.setPhase('idle', 0);
      }
      p.x = -1.35; p.z = -6.2; p.facing = Math.PI;
      if (partner) { partner.x = 1.45; partner.z = -5.8; partner.facing = Math.PI; }
      advance(6);
    } else if (captureId === 'p4a4_02_bulwark_forge_axe') {
      // Phase 4A.4 Shot 2: Close-up Heavy Iron Bulwark Knights showcasing obsidian tower shield + right-hand Short-Haft Heavy Forged-Iron Battle Axe (bright silver curved blade)!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c442 = NS.state.enemies.length - 1; c442 >= 0; c442--) {
        if (NS.state.enemies[c442].rig) NS.state.enemies[c442].rig.dispose();
        NS.state.enemies.splice(c442, 1);
      }
      var bwA = combat.spawnEnemyFromDef('iron_bulwark', -2.1, -1.4);
      if (bwA) { bwA.x = -2.1; bwA.z = -1.4; bwA.facing = 0.68; bwA.aiState = 'IDLE'; bwA.cdTimer = 99; }
      var bwB = combat.spawnEnemyFromDef('iron_bulwark', 2.0, -1.5);
      if (bwB) { bwB.x = 2.0; bwB.z = -1.5; bwB.facing = -0.78; bwB.aiState = 'WINDUP'; bwB.stateTimer = 2.0; bwB.cdTimer = 99; }
      var v442 = NS.state.lavaVents || [];
      for (var vi442 = 0; vi442 < v442.length; vi442++) {
        v442[vi442].phase = 'idle'; v442[vi442].timer = 6.0;
        if (v442[vi442].visual) v442[vi442].visual.setPhase('idle', 0);
      }
      p.x = -1.8; p.z = 2.6; p.facing = NS.utils.dirToYaw(0.1, -4.0);
      if (partner) { partner.x = 2.2; partner.z = 2.8; partner.facing = NS.utils.dirToYaw(-0.4, -4.2); }
      advance(5);
    } else if (captureId === 'p4a4_03_ch1_lighting_shadows') {
      // Phase 4A.4 Shot 3: Chapter 1 Mist Ruins — crisp cool-morning oblique key shadows & grounded Contact AO across stone pillars, monsters & heroes (preserving serene ruin palette)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c443 = NS.state.enemies.length - 1; c443 >= 0; c443--) {
        if (NS.state.enemies[c443].rig) NS.state.enemies[c443].rig.dispose();
        NS.state.enemies.splice(c443, 1);
      }
      var mw44 = combat.spawnEnemyFromDef('moss_warden', -1.8, -2.4);
      if (mw44) { mw44.x = -1.8; mw44.z = -2.4; mw44.facing = 0.4; }
      var sa44 = combat.spawnEnemyFromDef('spore_archer', 2.4, -3.2);
      if (sa44) { sa44.x = 2.4; sa44.z = -3.2; sa44.facing = -0.35; }
      var ms44 = combat.spawnEnemyFromDef('mist_stalker', 0.2, -1.6);
      if (ms44) { ms44.x = 0.2; ms44.z = -1.6; ms44.facing = 0.1; }
      p.x = -1.5; p.z = 2.2; p.facing = NS.utils.dirToYaw(1.2, -4.4);
      if (partner) { partner.x = 2.1; partner.z = 2.6; partner.facing = NS.utils.dirToYaw(-1.5, -5.0); }
      advance(5);
    } else if (captureId === 'p4a4_04_lobby_lighting_shadows') {
      // Phase 4A.4 Shot 4: Campfire Lobby — dramatic moonlight oblique shadows, warm campfire contrast & grounded Contact AO under heroes, benches & training dummy!
      combat.switchWeapon('melee_greatsword');
      p.x = 0.2; p.z = 1.4; p.facing = NS.utils.dirToYaw(3.0, -2.6);
      if (partner) { partner.x = -1.5; partner.z = 0.8; partner.facing = NS.utils.dirToYaw(2.2, -2.2); }
      advance(8);
    }

    var camTarget = (captureId === 'p4a4_01_ch2_portcullis_states')
      ? { x: 0, z: -7.6 }
      : (captureId === 'p4a4_02_bulwark_forge_axe')
        ? { x: 0, z: -0.6 }
      : (captureId === 'p4a4_03_ch1_lighting_shadows')
        ? { x: 0, z: -0.9 }
      : (captureId === 'p4a4_04_lobby_lighting_shadows')
        ? { x: 0.4, z: -0.6 }
      : (captureId === '08_treant_sanctum_hit' || captureId === 'p3b_02_coop_combat_sync' || captureId === 'p3b1_04_nickname_coop_hud' || captureId === 'p3c_03_boss_totem_interrupt' || captureId === 'p4a_03_ch2_boss_colossus' || captureId === 'p4a1_06_ch2_colossus_asymmetric' || captureId === 'p4a2_05_ch2_colossus_weapons_pylon' || captureId === 'p4a3_03_boss_p1_beams_and_hammer' || captureId === 'p4a3_04_boss_p2_colossal_twohand' || captureId === 'p4a3_05_ch2_mobile_844x390_hud')
      ? { x: 0, z: -1.4 }
      : (captureId === 'p4a2_01_ch2_metal_canal_surge' || captureId === 'p4a2_02_ch2_steam_linear_trap' || captureId === 'p4a2_03_ch2_smelter_core_radial' || captureId === 'p4a2_04_ch2_overseer_p1_vs_p2' || captureId === 'p4a2_06_ch2_drawcalls_hud_844x390' || captureId === 'p4a3_01_ch2_light_shadow_chains' || captureId === 'p4a3_02_overseer_flail_and_hammer_angle')
        ? { x: 0.0, z: -0.6 }
      : (captureId === 'p4a1_01_ch2_canal_mortar_vents' || captureId === 'p4a1_02_ch2_overseer_flail')
        ? { x: 0.0, z: -0.9 }
      : (captureId === 'p4a1_03_ch2_coldspring_camp' || captureId === 'p4a1_04_ch2_merchant_wagon' || captureId === 'p4a1_05_ch2_forge_altar')
        ? { x: 0.0, z: -0.6 }
      : (captureId === 'p4a_01_ch2_forge_combat_vents')
        ? { x: 0.0, z: -1.4 }
      : (captureId === 'p3b3_02_shield_dualblade_swings')
        ? { x: 0.0, z: 0.4 }
      : (captureId === 'p3b1_01_proximity_shop_844x390' || captureId === 'p4a_02_ch2_shop_relics_844x390')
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
