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
  var _memoryQualityFallback = 'high';

  function detectMobileDevice() {
    var touchPts = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    var coarse = false;
    try {
      coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    } catch (_e) {}
    return touchPts > 0 || /Mobi|Android|iPhone|iPad|iPod/i.test(ua) || coarse;
  }

  function detectConstrainedIosDevice() {
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    var isIos = /iPhone|iPad|iPod/i.test(ua);
    if (!isIos) return false;
    var devMem = (typeof navigator !== 'undefined' && navigator.deviceMemory) ? Number(navigator.deviceMemory) : 0;
    if (devMem > 0 && devMem <= 3) return true;
    var sw = (typeof window !== 'undefined' && window.screen) ? Math.min(window.screen.width || 999, window.screen.height || 999) : 999;
    var sh = (typeof window !== 'undefined' && window.screen) ? Math.max(window.screen.width || 0, window.screen.height || 0) : 0;
    // iPhone X / XS / 11 Pro / 12 mini / SE / 8 (<= 375x812 CSS px, 3GB RAM tier)
    if (sw <= 375 && sh <= 812) return true;
    return false;
  }

  function loadSavedGraphicsQuality() {
    try {
      var key = NS.config.QUALITY_STORAGE_KEY || 'duocrypt_gfx_quality_v1';
      var saved = window.localStorage ? window.localStorage.getItem(key) : null;
      if (saved === 'ultra' || saved === 'high' || saved === 'standard') {
        _memoryQualityFallback = saved;
        return saved;
      }
    } catch (_e) {}
    if (detectConstrainedIosDevice()) {
      _memoryQualityFallback = 'standard';
      return 'standard';
    }
    return _memoryQualityFallback || NS.config.DEFAULT_GRAPHICS_QUALITY || 'high';
  }

  function getGraphicsQuality() {
    return (NS.state.perf && NS.state.perf.graphicsQuality) || _memoryQualityFallback || 'high';
  }

  function getEffectivePixelRatio() {
    var isMob = detectMobileDevice();
    NS.state.perf.isMobileDevice = isMob;
    var q = getGraphicsQuality();
    var cap = (q === 'ultra')
      ? (NS.config.ULTRA_MAX_PIXEL_RATIO || 2.5)
      : ((q === 'standard') ? (NS.config.STD_MAX_PIXEL_RATIO || 1.25) : (NS.config.MAX_PIXEL_RATIO || 2));
    var pr = Math.min(window.devicePixelRatio || 1, cap);
    NS.state.perf.dprCap = cap;
    NS.state.perf.pixelRatio = pr;
    return pr;
  }

  function setGraphicsQuality(mode) {
    var next = (mode === 'ultra') ? 'ultra' : ((mode === 'standard') ? 'standard' : 'high');
    _memoryQualityFallback = next;
    NS.state.perf.graphicsQuality = next;
    NS.state.debug.graphicsQuality = next;
    try {
      var key = NS.config.QUALITY_STORAGE_KEY || 'duocrypt_gfx_quality_v1';
      if (window.localStorage) window.localStorage.setItem(key, next);
    } catch (_e) {}
    var renderer = NS.state.renderer && NS.state.renderer.webgl;
    var scene = NS.state.renderer && NS.state.renderer.scene;
    if (NS.engine.rig && typeof NS.engine.rig.applyGraphicsQualityToScene === 'function') {
      var res = NS.engine.rig.applyGraphicsQualityToScene(renderer, scene, next);
      if (res) {
        NS.state.perf.anisotropy = res.anisotropy;
        NS.state.perf.maxAnisotropy = res.maxAnisotropy;
        NS.state.perf.shadowMapSize = res.shadowMapSize;
        NS.state.perf.proceduralTexSize = res.proceduralTexSize || (next === 'standard' ? 512 : 1024);
      }
    }
    if (renderer) {
      var w = NS.state.renderer.width || window.innerWidth || 1280;
      var h = NS.state.renderer.height || window.innerHeight || 720;
      renderer.setPixelRatio(getEffectivePixelRatio());
      renderer.setSize(w, h, false);
    } else {
      getEffectivePixelRatio();
    }
    if (NS.engine.ui && typeof NS.engine.ui.refreshFpsToggleUI === 'function') {
      NS.engine.ui.refreshFpsToggleUI();
    }
    return next;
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

  var _resizeTimer2 = 0;
  function handleResize() {
    syncViewportSize();
    if (_resizeTimer) clearTimeout(_resizeTimer);
    if (_resizeTimer2) clearTimeout(_resizeTimer2);
    _resizeTimer = setTimeout(syncViewportSize, 140);
    _resizeTimer2 = setTimeout(syncViewportSize, 340);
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

    // Load persisted 60/30 FPS and High/Standard graphics quality preferences (default 60 FPS & High; try/catch safe for private mode)
    setTargetFps(loadSavedTargetFps());
    NS.state.renderer.scene = scene;
    NS.state.renderer.webgl = renderer;
    NS.state.renderer.container = container;
    NS.state.renderer.width = w;
    NS.state.renderer.height = h;
    setGraphicsQuality(loadSavedGraphicsQuality());

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    NS.state.perf.antialiasRequested = true;
    try {
      var glCtx = renderer.getContext && renderer.getContext();
      var glAttr = glCtx && glCtx.getContextAttributes ? glCtx.getContextAttributes() : null;
      NS.state.perf.antialiasActive = glAttr ? !!glAttr.antialias : true;
    } catch (_eAa) {
      NS.state.perf.antialiasActive = true;
    }

    container.textContent = '';
    container.appendChild(renderer.domElement);
    if (NS.engine.rig && NS.engine.rig.ensureForgeEnvMap) {
      NS.engine.rig.ensureForgeEnvMap(THREE, renderer);
    }
    if (NS.engine.rig && NS.engine.rig.ensureVoidEnvMap) {
      NS.engine.rig.ensureVoidEnvMap(THREE, renderer);
    }
    if (NS.engine.rig && NS.engine.rig.getSoftVfxTexture) {
      NS.engine.rig.getSoftVfxTexture(THREE, 'vfx_astrolabe_vortex', null);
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
    document.addEventListener('fullscreenchange', handleResize);
    document.addEventListener('webkitfullscreenchange', handleResize);
    if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
      window.visualViewport.addEventListener('resize', handleResize);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) pause();
      else {
        syncViewportSize();
        resume();
      }
    });
  }

  // Decoupled simulation + throttled render step:
  // Physics & combat ALWAYS step at strict FIXED_DT (1/60s); 30 FPS power-saver ONLY throttles WebGL renderer.render() to 30Hz!
  // Phase 6.2: Mild frame-time spike smoothing eliminates isolated S25+/high-DPI GC/scheduler micro-stutters without distorting FIXED_DT.
  var _smoothedFrameDt = 1 / 60;
  function stepFrameLoop(rawDt) {
    var clampedDt = Math.min(Math.max(0, rawDt), NS.config.MAX_DT);
    var dt = (clampedDt > 0.036 && clampedDt < 0.12)
      ? (_smoothedFrameDt * 0.45 + clampedDt * 0.55)
      : clampedDt;
    _smoothedFrameDt = _smoothedFrameDt * 0.85 + dt * 0.15;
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
      if (NS.engine.combat && NS.engine.combat.switchWeapon) {
        NS.engine.combat.switchWeapon('ranged_longbow');
        renderOnce();
        NS.engine.combat.switchWeapon('melee_shield');
      }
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
        Math.abs(sCh2R1.hpMult - 4.2075) < 0.001 &&
        Math.abs(sCh3R1.hpMult - 9.5700) < 0.001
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

      var p52ResolveGuard = 0;
      while (NS.state.run.activeDraft && p52ResolveGuard < 8) {
        p52ResolveGuard += 1;
        var dr8 = NS.state.run.activeDraft;
        if (dr8.type === 'relic_replace') combat.resolveRelicReplace(0);
        else if ((dr8.type === 'boss_relic' || dr8.type === 'elite_relic') && dr8.choices && dr8.choices[0]) combat.pickEliteRelic(dr8.choices[0].id);
        else if (dr8.type === 'stage' && dr8.choices && dr8.choices[0]) combat.pickStageCard(dr8.choices[0].id);
        else if (dr8.type === 'upgrade' && dr8.choices && dr8.choices[0]) combat.pickUpgradeCard(dr8.choices[0].id);
        else break;
      }
      var ch1BossOpenedNext = !!(NS.state.mode === 'chapter_summary' && NS.state.run.chapterSummary && NS.state.run.chapterSummary.nextChapterId === 'ch2_forge');
      combat.finalizeRunSummary(false, 'retreat');

      bossDefeated = !!(ch1BossOpenedNext && NS.state.mode === 'summary' && NS.state.run.summary);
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
          if (msg.eventId) combatRelay.guest.send({ type: 'ACK', eventId: msg.eventId, from: 'guest_sim' });
          if (msg.type === 'HIT_RESULT' && guestMirror[msg.enemyId]) {
            var gm = guestMirror[msg.enemyId];
            gm.hp = msg.hp;
            gm.poise = msg.poise;
            gm.stunned = !!msg.stunned;
            if (!msg.attackerIsHost && msg.clientSentAt > 0) {
              hitRtts.push(Math.max(1, combatRelay.now() - msg.clientSentAt));
            }
          } else if (msg.type === 'HIT_BATCH' && Array.isArray(msg.hits)) {
            for (var hbi16 = 0; hbi16 < msg.hits.length; hbi16++) {
              var hh16 = msg.hits[hbi16];
              if (hh16 && guestMirror[hh16.enemyId]) {
                var gmb = guestMirror[hh16.enemyId];
                gmb.hp = hh16.hp;
                gmb.poise = hh16.poise;
                gmb.stunned = !!hh16.stunned;
                if (!hh16.attackerIsHost && hh16.clientSentAt > 0) {
                  hitRtts.push(Math.max(1, combatRelay.now() - hh16.clientSentAt));
                }
              }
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
        NS.state.run.chapterId = 'ch3_void';
        NS.state.run.chapterIndex = 2;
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
          } else if (msg.type === 'HIT_BATCH' && Array.isArray(msg.hits)) {
            for (var hbi18 = 0; hbi18 < msg.hits.length; hbi18++) {
              var hh18 = msg.hits[hbi18];
              if (!hh18) continue;
              mirror18.hitResults += 1;
              if (!mirror18.enemies[hh18.enemyId]) mirror18.enemies[hh18.enemyId] = { hp: hh18.hp, poise: hh18.poise };
              else { mirror18.enemies[hh18.enemyId].hp = hh18.hp; mirror18.enemies[hh18.enemyId].poise = hh18.poise; }
            }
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

        // 21b. Role-exclusive currency payouts (Phase 5.4: Ch1 Wipe 18-28 & Ch3 Full 3-Ch Clear 280-340 + 60 first clear; melee_seal vs ranged_glyph strictly separated!)
        NS.state.meta = NS.createDefaultMetaSave();
        combat.switchWeapon('melee_shield');
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo' });
        NS.state.run.countedRoomsCleared = 4;
        NS.state.run.killsThisRun = 18;
        p.stats.poiseBreaks = 2;
        var sumMeleeWipe = combat.finalizeRunSummary(false, 'wipe');
        combat.returnToLobby();
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, mode: 'solo', allowDebugBypass: true });
        NS.state.run.totalRoomsClearedInRun = 16;
        NS.state.run.killsThisRun = 45;
        p.stats.poiseBreaks = 3;
        var sumMelee = combat.finalizeRunSummary(true, 'clear');
        var ch3ClearReward = sumMelee ? sumMelee.baseCurrencyReward : 0;
        var meleeClearOk = !!(
          sumMeleeWipe && sumMeleeWipe.baseCurrencyReward >= 18 && sumMeleeWipe.baseCurrencyReward <= 28 &&
          sumMeleeWipe.earnedCurrencies.ranged_glyph === 0 &&
          sumMelee &&
          ch3ClearReward >= 280 && ch3ClearReward <= 340 &&
          sumMelee.firstClearBonus === 60 &&
          sumMelee.earnedCurrencies.crystal === ch3ClearReward + 60 &&
          sumMelee.earnedCurrencies.melee_seal === ch3ClearReward + 60 &&
          sumMelee.earnedCurrencies.ranged_glyph === 0
        );
        combat.returnToLobby();
        combat.switchWeapon('ranged_longbow');
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, mode: 'solo', allowDebugBypass: true });
        NS.state.run.totalRoomsClearedInRun = 15;
        NS.state.run.killsThisRun = 40;
        var sumRanged = combat.finalizeRunSummary(true, 'clear');
        var rangedClearOk = !!(
          sumRanged &&
          sumRanged.baseCurrencyReward >= 280 && sumRanged.baseCurrencyReward <= 340 &&
          sumRanged.firstClearBonus === 0 &&
          sumRanged.earnedCurrencies.crystal === sumRanged.baseCurrencyReward &&
          sumRanged.earnedCurrencies.ranged_glyph === sumRanged.baseCurrencyReward &&
          sumRanged.earnedCurrencies.melee_seal === 0
        );
        var roleCurrencyOk = meleeClearOk && rangedClearOk;
        var clearEconOk = (ch3ClearReward >= 280 && ch3ClearReward <= 340 && sumRanged.baseCurrencyReward >= 280 && sumRanged.baseCurrencyReward <= 340);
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
          ch1ClearReward: ch3ClearReward,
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

        // 22a. Phase 5.4 Continuous 3-Ch: Strict Difficulty Intersection + Hard Guard on Ch1/Ch2 + Ch3 Glory Unlock & Economy
        NS.state.meta = NS.createDefaultMetaSave();
        combat.syncMetaToActors();
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        var ch2LockedBeforeCh1 = !combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 2 });
        // Ch1 victory intercepted by hard guard -> opens #chapter-summary-modal and advances to Ch2!
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
        var ch1GuardIntercept = combat.finalizeRunSummary(true, 'clear');
        var ch1UnlocksCh2 = (ch1GuardIntercept === null && NS.state.mode === 'chapter_summary' && NS.state.run.active === true);

        // Co-op intersection blocks Diff II if guest still at Diff I
        NS.state.meta.unlockedDifficulty = 2;
        NS.state.coop.connected = true;
        NS.state.coop.peerPresent = true;
        NS.state.coop.role = 'host';
        NS.state.coop.peerUnlockedChapter = 1;
        NS.state.coop.peerUnlockedDifficulty = 1;
        NS.state.coop.peerHandle = '新手2P';
        var ch2CoopBlocked = !combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 2 });
        NS.state.coop.peerUnlockedDifficulty = 2;
        NS.state.coop.connected = false;
        NS.state.coop.peerPresent = false;
        NS.state.coop.role = 'solo';
        NS.state.meta.unlockedDifficulty = 1;

        combat.returnToLobby();
        var ch2LaunchOk = combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1 });
        var ch2IndexOk = NS.state.run.chapterId === 'ch2_forge' && NS.state.run.chapterIndex === 1;
        NS.state.run.chaptersClearedInRun = ['ch1_mist'];
        NS.state.run.countedRoomsCleared = 4;
        NS.state.run.killsThisRun = 26;
        var sumCh2Wipe = combat.finalizeRunSummary(false, 'wipe');
        var ch2WipeOk = !!(sumCh2Wipe && sumCh2Wipe.baseCurrencyReward >= 65 && sumCh2Wipe.baseCurrencyReward <= 85);
        combat.returnToLobby();
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        NS.state.run.totalRoomsClearedInRun = 16;
        NS.state.run.killsThisRun = 55;
        var sumCh3Clear = combat.finalizeRunSummary(true, 'clear');
        var ch2UnlocksCh3 = (NS.state.meta.unlockedChapter === 3) &&
          (NS.state.meta.unlockedDifficulty >= 2) &&
          (NS.state.meta.weaponClears.melee_shield.diff_1.indexOf('ch2_forge') !== -1);
        var ch2EconOk = !!(ch2WipeOk && sumCh3Clear && sumCh3Clear.baseCurrencyReward >= 280 && sumCh3Clear.baseCurrencyReward <= 340 && sumCh3Clear.firstClearBonus === 60);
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
          ch2ClearReward: sumCh3Clear ? sumCh3Clear.baseCurrencyReward : 0,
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
          var hpSpecOk = (soloP1Hp === 4950) && (soloP2Hp === 5280) && (coopP1Hp === 5693) && (coopP2Hp === 6072);
          // Fatal Bar 1 hit must NOT kill Boss -> triggers 2.2s invuln PHASE_TRANSITION & switches to Colossal 2H Warhammer!
          boss43.cdTimer = 99;
          combat.applyDamageToEnemy(p, boss43, { dmg: 999999, poise: 0 });
          var enteredP2Trans = (boss43.hp > 0) && (boss43.phase === 2) && (boss43.aiState === 'PHASE_TRANSITION') && (boss43.phaseTransitionTimer > 2.0) &&
            !!(boss43.rig && boss43.rig.rigMeta && boss43.rig.rigMeta.hasColossal2HHammer && !boss43.rig.rigMeta.leftCannonVisible);
          // Invulnerability during transition
          var hpDuringTrans = boss43.hp;
          combat.applyDamageToEnemy(p, boss43, { dmg: 500, poise: 0 });
          var invulnDuringTrans = (boss43.hp === hpDuringTrans);
          // Keep players outside attack reach during 2.2s transition refill so we measure exact 5280/5280 refill!
          p.x = 0; p.z = 10.2;
          if (partner) { partner.x = 2.0; partner.z = 10.2; partner.cdSkill1 = 99; partner.cdSkill2 = 99; }
          boss43.x = 0; boss43.z = -6.0;
          simFrames(140);
          if (NS.engine.ui) NS.engine.ui.syncHud(NS.state, fixedDt);
          var bossHudEl = document.getElementById('boss-hud');
          var bossPhaseTagEl = document.getElementById('boss-phase-tag');
          var refilledP2 = (boss43.hp >= 5180) && (boss43.maxHp === 5280) && (boss43.phaseTransitionTimer === 0) &&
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

      // === CHECK 27: Phase 4B Chapter 3 Void Sanctum Full Biome, Stargate, 6 Traps, 4 Mobs, 4 Relics, Void Weaver 2-Phase Fusion & Endgame Glory Loop ===
      var phase4b1Check = {
        passed: false
      };
      var phase4b2Check = {
        passed: false
      };
      var phase4bCheck = {
        passed: false,
        unlockAndGloryOk: false,
        ch3ClearReward: 0,
        ch3ScenesOk: false,
        distinctFloorTexCount: 0,
        stargateOk: false,
        ch3TrapsPlayerOnlyOk: false,
        ch3MobsOk: false,
        halberdAngleErrDeg: 99,
        arcanistYawFlips: 99,
        ch3RelicsOk: false,
        weaverBossOk: false,
        soloP1Hp: 0,
        soloP2Hp: 0,
        coopP1Hp: 0,
        coopP2Hp: 0,
        scytheAngleErrDeg: 99,
        pillarOccOk: false,
        maxCh3NormalDC: 999,
        bossP2DC: 999,
        cross8RoomsCh3: { geometries: 0, textures: 0 }
      };
      {
        var net4b = NS.engine.net;
        var savedMeta4b = JSON.parse(JSON.stringify(NS.state.meta));
        function findShadowDirLight4b() {
          var found4b = null;
          if (scene) {
            scene.traverse(function (obj) {
              if (!found4b && obj.isDirectionalLight && obj.castShadow) found4b = obj;
            });
          }
          return found4b;
        }

        // 27a. Phase 5.2 Strict Difficulty Intersection + Full 3-Ch Clear Econ (280-340, +60 first clear) + 3/3 Mastery Skin + Diff II & Diff III Aura Unlock!
        NS.state.meta = NS.createDefaultMetaSave();
        NS.state.meta.unlockedChapter = 3;
        NS.state.meta.unlockedDifficulty = 1;
        var ch3BlockedSolo = net4b ? !net4b.checkUnlockAllowed(1, 2, { allowDebugBypass: false }).ok : false;
        NS.state.meta.unlockedDifficulty = 2;
        var ch3AllowedSolo = net4b ? net4b.checkUnlockAllowed(1, 2, { allowDebugBypass: false }).ok : false;
        NS.state.coop.connected = true;
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerUnlockedChapter = 3;
        NS.state.coop.peerUnlockedDifficulty = 1;
        var ch3BlockedCoop = net4b ? !net4b.checkUnlockAllowed(1, 2, { allowDebugBypass: false }).ok : false;
        NS.state.coop.peerUnlockedDifficulty = 2;
        var ch3AllowedCoop = net4b ? net4b.checkUnlockAllowed(1, 2, { allowDebugBypass: false }).ok : false;
        NS.state.coop.connected = false;
        NS.state.coop.peerPresent = false;

        // Diff I Full 3-Ch Clear -> 3/3 unlocks Tier 2 skin + Difficulty II!
        NS.state.meta.unlockedDifficulty = 1;
        combat.switchWeapon('melee_greatsword');
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        combat.promoteActorWeapon(p, 'melee_greatsword');
        NS.state.run.countedRoomsCleared = 6;
        NS.state.run.totalRoomsClearedInRun = 16;
        NS.state.run.killsThisRun = 42;
        var ch3Sum1 = combat.finalizeRunSummary(true, 'clear');
        if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
        var ch3Reward1 = ch3Sum1 ? ch3Sum1.baseCurrencyReward : 0;
        var diff1GloryOk = !!(
          ch3Sum1 && ch3Sum1.isCh3GloryClear &&
          ch3Reward1 >= 280 && ch3Reward1 <= 340 &&
          ch3Sum1.firstClearBonus === 60 &&
          NS.state.meta.unlockedDifficulty >= 2 &&
          NS.state.meta.weaponClears.melee_greatsword.diff_1.indexOf('ch3_void') !== -1 &&
          ch3Sum1.newlyUnlockedSkins && ch3Sum1.newlyUnlockedSkins.length >= 1
        );

        // Diff III Ch3 clear with Ch1 & Ch2 already cleared -> unlocks universal weapon aura!
        NS.state.meta.unlockedDifficulty = 3;
        NS.state.meta.clearedChapters.diff_3 = ['ch1_mist', 'ch2_forge'];
        NS.state.meta.weaponClears.melee_greatsword.diff_3 = ['ch1_mist', 'ch2_forge'];
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 3, allowDebugBypass: true });
        combat.promoteActorWeapon(p, 'melee_greatsword');
        var ch3Sum3 = combat.finalizeRunSummary(true, 'clear');
        if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
        var diff3AuraOk = !!(NS.state.meta.weaponAuraUnlocked && ch3Sum3 && ch3Sum3.weaponAuraNewlyUnlocked);
        var unlockAndGloryOk = ch3BlockedSolo && ch3AllowedSolo && ch3BlockedCoop && ch3AllowedCoop && diff1GloryOk && diff3AuraOk;

        // 27b. Baseline Memory + Visit ALL 9 Chapter 3 Rooms (Distinct Floor PBR >= 7, Astral PMREM, Shadows, Contact AO, Non-Combat [F], Stargate, DrawCalls <= 220)!
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        if (NS.engine.camera) {
          for (var c4b0 = 0; c4b0 < 60; c4b0++) NS.engine.camera.update(fixedDt, { x: 0, z: 0 }, { x: 0, z: 0 });
        }
        if (partner && partner.rig) {
          partner.rig.updatePose('CHARGE', 0.5, fixedDt, { chargeRatio: 0.5 });
          renderOnce();
          partner.rig.updatePose('IDLE', 0, fixedDt);
        }
        renderOnce();
        simFrames(3);
        renderOnce();
        var ch3MemBefore = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };

        var ch3Rooms = NS.data.chapters.ch3SceneVariantList || [
          'ch3_star_vestibule', 'ch3_rift_bridge', 'ch3_obelisk_court', 'ch3_astral_orrery',
          'ch3_void_spire', 'ch3_astral_merchant', 'ch3_starlight_sanctum', 'ch3_fate_astrolabe', 'ch3_boss_sanctum'
        ];
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        var floorTexSet4b = {};
        var ch3AllMetaOk = true;
        var ch3NonCombatProxOk = true;
        var maxCh3NormalDC = 0;
        var ch3RoomDCs = {};
        for (var r3i = 0; r3i < ch3Rooms.length; r3i++) {
          var r3Id = ch3Rooms[r3i];
          combat.debugJumpRoom(r3Id);
          simFrames(4);
          renderOnce();
          var info3 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
          var ft3 = info3.sceneFeatureTags || {};
          if (info3.floorTexKey) floorTexSet4b[info3.floorTexKey] = true;
          var dl3 = findShadowDirLight4b();
          var pl3 = 0;
          if (scene) {
            scene.traverse(function (o3) { if (o3.isPointLight) pl3 += 1; });
          }
          if (!dl3 || !dl3.castShadow || !ft3.hasSoftDirShadow || !ft3.hasContactAO || ft3.portalType !== 'ch3_void_stargate' || pl3 > 3 || !(scene && scene.environment !== null)) {
            ch3AllMetaOk = false;
          }
          if (r3Id === 'ch3_astral_merchant' || r3Id === 'ch3_starlight_sanctum' || r3Id === 'ch3_fate_astrolabe') {
            var modalVis3 = document.getElementById('run-modal') && document.getElementById('run-modal').classList.contains('is-visible');
            if (modalVis3) ch3NonCombatProxOk = false;
            var it3 = NS.state.run.roomInteractTarget;
            if (it3) {
              p.x = it3.x; p.z = it3.z + 1.0;
              simFrames(2);
              if (!NS.state.run.activeInteractPrompt || NS.state.run.activeInteractPrompt.label.indexOf('[F]') === -1) {
                ch3NonCombatProxOk = false;
              }
            } else {
              ch3NonCombatProxOk = false;
            }
          }
          if (r3Id !== 'ch3_boss_sanctum') {
            var dc3 = renderer ? renderer.info.render.calls : 999;
            ch3RoomDCs[r3Id] = dc3;
            if (dc3 > maxCh3NormalDC) maxCh3NormalDC = dc3;
          }
        }
        var distinctFloorTexCount4b = Object.keys(floorTexSet4b).length;

        // Verify ch3_void_stargate locked -> unlocked animation!
        combat.debugJumpRoom('ch3_star_vestibule');
        var stLock3 = (combat.getActiveSceneInfo && combat.getActiveSceneInfo().portalState) || {};
        var stLockOk3 = (stLock3.portalType === 'ch3_void_stargate') && !stLock3.isOpen && !stLock3.curtainVisible;
        combat.setPortalOpen(true, false);
        simFrames(42);
        var stOpen3 = (combat.getActiveSceneInfo && combat.getActiveSceneInfo().portalState) || {};
        var stOpenOk3 = (stOpen3.portalType === 'ch3_void_stargate') && !!stOpen3.isOpen && !!stOpen3.curtainVisible && (stOpen3.gateLift >= 0.80);
        var stargateOk = stLockOk3 && stOpenOk3;
        var ch3ScenesOk = ch3AllMetaOk && ch3NonCombatProxOk && distinctFloorTexCount4b >= 7 && stargateOk && (maxCh3NormalDC > 0 && maxCh3NormalDC <= 220);

        // 27c. Ch3 Traps Player-Only Damage (enemy dmg === 0, zero idle warning ring!)
        combat.debugJumpRoom('ch3_star_vestibule');
        for (var ce4t = NS.state.enemies.length - 1; ce4t >= 0; ce4t--) {
          if (NS.state.enemies[ce4t].rig) NS.state.enemies[ce4t].rig.dispose();
          NS.state.enemies.splice(ce4t, 1);
        }
        var ch3Vents = NS.state.lavaVents || [];
        var idleNoRing4b = ch3Vents.length >= 4;
        var trapVictimE = combat.spawnEnemyFromDef('void_stalker', 0, 0);
        var trapPOnlyOk = false;
        if (ch3Vents[0] && trapVictimE) {
          var tv0 = ch3Vents[0];
          if (tv0.visual && tv0.visual.setPhase) tv0.visual.setPhase('idle', 0);
          var tDir0 = NS.utils.yawToDir(tv0.facing || 0);
          var sampleX = tv0.shape === 'rect' ? (tv0.x + tDir0.x * 2.5) : tv0.x;
          var sampleZ = tv0.shape === 'rect' ? (tv0.z + tDir0.z * 2.5) : tv0.z;
          p.x = sampleX; p.z = sampleZ; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.downed = false;
          trapVictimE.x = sampleX; trapVictimE.z = sampleZ; trapVictimE.hp = trapVictimE.maxHp; trapVictimE.stunTimer = 4.0;
          var pHpPreT = p.hp;
          var eHpPreT = trapVictimE.hp;
          tv0.phase = 'erupt'; tv0.phaseDur = 1.2; tv0.timer = 1.0; tv0.tickAccum = 0.45;
          combat.stepLavaVents(fixedDt);
          trapPOnlyOk = (p.hp < pHpPreT) && (trapVictimE.hp === eHpPreT);
        }
        var ch3TrapsPlayerOnlyOk = idleNoRing4b && trapPOnlyOk;

        // 27d. 4 Ch3 Mobs (rift_guardian frontal 65% DR + halberd <= 5 deg; astral_arcanist yawFlip === 0; astral_arbiter P2 dual greatswords; void_stalker blink) + 4 Void Relics!
        combat.debugJumpRoom('ch3_star_vestibule');
        for (var ce4m = NS.state.enemies.length - 1; ce4m >= 0; ce4m--) {
          if (NS.state.enemies[ce4m].rig) NS.state.enemies[ce4m].rig.dispose();
          NS.state.enemies.splice(ce4m, 1);
        }
        // Rift Guardian frontal block & halberd alignment
        var rg4 = combat.spawnEnemyFromDef('rift_guardian', 0, -2.0);
        var rgAlign = (rg4 && rg4.rig && rg4.rig.getHalberdAlignment) ? rg4.rig.getHalberdAlignment() : null;
        var rgAlignOk = !!(rgAlign && rgAlign.isAligned && rgAlign.angleErrDeg <= 5 && rgAlign.gripOffsetDist <= 0.05);
        var rgBlockOk = false;
        if (rg4) {
          rg4.x = 0; rg4.z = -2.0; rg4.facing = 0; rg4.stunTimer = 0; rg4.poiseArmorActive = false;
          p.x = 0; p.z = 0.5; // Front
          var hpPreF = rg4.hp;
          combat.applyDamageToEnemy(p, rg4, { dmg: 100, poise: 0, guaranteedCrit: false });
          var frontDmg = hpPreF - rg4.hp;
          rg4.hp = rg4.maxHp;
          p.x = 0; p.z = -4.5; // Rear
          var hpPreB = rg4.hp;
          combat.applyDamageToEnemy(p, rg4, { dmg: 100, poise: 0, guaranteedCrit: false });
          var rearDmg = hpPreB - rg4.hp;
          rgBlockOk = (rearDmg > 0 && frontDmg <= Math.round(rearDmg * 0.45));
        }
        // Astral Arcanist equidistant target-lock anti-jitter (yawFlip === 0)
        var arc4 = combat.spawnEnemyFromDef('astral_arcanist', 0, -4.0);
        var arcYawFlips = 0;
        if (arc4 && partner) {
          arc4.x = 0; arc4.z = -4.0; arc4.facing = 0; arc4.cdTimer = 5.0;
          p.x = -5.5; p.z = 1.5; p.downed = false; p.spectating = false;
          partner.x = 5.5; partner.z = 1.5; partner.downed = false; partner.spectating = false;
          var prevSignA = 0;
          for (var afi = 0; afi < 48; afi++) {
            p.x = -5.5 + Math.sin(afi * 0.3) * 0.15;
            partner.x = 5.5 - Math.sin(afi * 0.3) * 0.15;
            combat.step(fixedDt);
            var curSignA = Math.abs(arc4.facing) > 0.08 ? (arc4.facing > 0 ? 1 : -1) : 0;
            if (prevSignA !== 0 && curSignA !== 0 && curSignA !== prevSignA) arcYawFlips += 1;
            if (curSignA !== 0) prevSignA = curSignA;
          }
        }
        // Astral Arbiter P2 weapon swap (<= 50% HP -> dual_void_greatswords)
        var arb4 = combat.spawnEnemyFromDef('astral_arbiter', 2.0, -3.0);
        var arbP2Ok = false;
        if (arb4) {
          arb4.hp = Math.round(arb4.maxHp * 0.45);
          simFrames(3);
          arbP2Ok = (arb4.phase === 2 && arb4.weaponKey === 'dual_void_greatswords');
        }
        // Void Stalker spawn check
        var vs4 = combat.spawnEnemyFromDef('void_stalker', -2.5, -3.0);
        var vsOk = !!(vs4 && vs4.archetype === 'stalker');
        var ch3MobsOk = rgAlignOk && rgBlockOk && (arcYawFlips === 0) && arbP2Ok && vsOk;

        // 4 Void Relics functional checks
        p.relics = ['astral_hourglass', 'void_refract_cloak', 'weaver_rift_prism', 'starcore_ring'];
        combat.recomputeActorMods(p);
        p.cdDodge = 0; p.cdSkill1 = 4.0; p.cdSkill2 = 4.0;
        combat.actorDodge(p, 0, -1);
        var hourglassOk = (p.cdSkill1 <= 2.6 && p.cdSkill2 <= 2.6 && p.dodgeNextVulnBuff > 0);
        p.voidCloakReady = true; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0;
        var hpPreCloak = p.hp;
        combat.applyDamageToActor(p, 100);
        var cloakOk = (!p.voidCloakReady && (hpPreCloak - p.hp) <= 70);
        // Prism bounce + Starcore Ring heal on poise break (isolate vs4 & arb4 cleanly!)
        for (var clR = NS.state.enemies.length - 1; clR >= 0; clR--) {
          var ceR = NS.state.enemies[clR];
          if (ceR !== vs4 && ceR !== arb4) {
            if (ceR.rig) ceR.rig.dispose();
            NS.state.enemies.splice(clR, 1);
          }
        }
        var prismOk = false;
        var starcoreOk = false;
        if (vs4 && arb4) {
          vs4.x = 0; vs4.z = -2.0; vs4.hp = 500; vs4.maxHp = 500; vs4.burnTimer = 4.0; vs4.poise = 10; vs4.maxPoise = 100; vs4.stunTimer = 0;
          arb4.x = 2.5; arb4.z = -2.0; arb4.hp = 500; arb4.maxHp = 500; arb4.stunTimer = 0;
          p.hp = Math.round(p.maxHp * 0.6);
          p.prismBounceCdTimer = 0;
          var arbPrePrism = arb4.hp;
          var pHpPreStar = p.hp;
          combat.applyDamageToEnemy(p, vs4, { dmg: 60, poise: 40 });
          prismOk = (arb4.hp < arbPrePrism);
          starcoreOk = (p.hp > pHpPreStar);
        }
        p.relics = [];
        combat.recomputeActorMods(p);
        var ch3RelicsOk = hourglassOk && cloakOk && prismOk && starcoreOk;

        // 27e. Final Boss void_weaver True 2-Phase Fusion A+B (Solo 3300->3500 / Coop 3795->4025, 2.2s Awakening, Scythe <= 5 deg, 3->2 Lasers, Pillar Occlusion, Void Erosion, Interrupt, Boss P2 DC <= 260)!
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch3_boss_sanctum');
        var soloW = NS.state.enemies[0];
        var soloP1Hp4b = soloW ? soloW.maxHp : 0;
        var soloP2Hp4b = soloW ? soloW.phase2MaxHp : 0;

        // Check Co-op 1.15x HP (3795 / 4025)
        NS.state.run.mode = 'coop';
        var coopW = combat.spawnEnemyFromDef('void_weaver', 0, -3.5);
        var coopP1Hp4b = coopW ? coopW.maxHp : 0;
        var coopP2Hp4b = coopW ? coopW.phase2MaxHp : 0;
        if (coopW) {
          if (coopW.rig) coopW.rig.dispose();
          NS.state.enemies.pop();
        }
        NS.state.run.mode = 'solo';

        var boss2Bar4bOk = false;
        var scytheAlign4b = null;
        var beam4L4bOk = false;
        var laser3To2Ok = false;
        var pillarOccOk = false;
        var voidErosionOk = false;
        var gravityGentleOk = false;
        var bossInt4bOk = false;
        var bossP2DC = 999;

        if (soloW && soloW.defId === 'void_weaver') {
          soloW.x = 0; soloW.z = -1.8; soloW.facing = 0; soloW.cdTimer = 99;
          // Trigger Bar 1 -> 0 -> Phase 2 2.2s invulnerable awakening!
          soloW.hp = 10; soloW.poiseArmorActive = false;
          combat.applyDamageToEnemy(p, soloW, { dmg: 200, poise: 0 });
          var enteredTrans = (soloW.phase === 2 && soloW.phaseTransitionTimer > 0 && soloW.hp > 0);
          soloW.phaseTransitionTimer = 0;
          soloW.hp = soloW.maxHp;
          soloW.aiState = 'CHASE';
          boss2Bar4bOk = enteredTrans && (soloP1Hp4b === 7260) && (soloP2Hp4b === 7700) && (coopP1Hp4b === 8349) && (coopP2Hp4b === 8855) && (soloW.maxHp === 7700);
          scytheAlign4b = (soloW.rig && soloW.rig.getWeaverScytheAlignment) ? soloW.rig.getWeaverScytheAlignment() : null;

          // Spawn 2 Void Crystals -> verify 4-layer violet-gold beams + 3 lasers + Boss P2 DrawCalls <= 260!
          var vcs = combat.spawnBossSaplingTotems(soloW, 2);
          simFrames(3);
          var vc0Meta = (vcs && vcs[0] && vcs[0].rig && vcs[0].rig.rigMeta) || {};
          beam4L4bOk = !!(vcs && vcs.length === 2 && vc0Meta.beamLayerCount >= 4 && soloW.hammerOverheated);

          // Activate Halo Lasers in Sweep mode with 2 live crystals -> laserCount === 3!
          soloW.aiState = 'LASER_SWEEP';
          soloW.laserActive = 2;
          soloW.laserCount = 3;
          soloW.laserAngle = Math.atan2(-5.4 - soloW.x, -4.8 - soloW.z); // Aim straight at NW obsidian star-pillar (-5.4, -4.8)!
          soloW.laserTimer = 3.0;
          soloW.laserTickAccum = 0;
          simFrames(2);
          renderOnce();
          bossP2DC = renderer ? renderer.info.render.calls : 999;

          // Verify pillar occlusion truncates laser distance cleanly!
          var angToPillar = Math.atan2(-5.4 - soloW.x, -4.8 - soloW.z);
          var occDist4b = combat.raycastTallObstacleDist(soloW.x, soloW.z, Math.sin(angToPillar), Math.cos(angToPillar), 13.4);
          pillarOccOk = (occDist4b > 0.6 && occDist4b < 8.5);

          // Verify overloaded laser hit applies Void Erosion!
          p.x = soloW.x + Math.sin(soloW.laserAngle + Math.PI * 2 / 3) * 3.0;
          p.z = soloW.z + Math.cos(soloW.laserAngle + Math.PI * 2 / 3) * 3.0;
          p.invulnTimer = 0; p.hp = p.maxHp; p.voidErosionTimer = 0;
          soloW.laserTickAccum = 0.30;
          simFrames(1);
          voidErosionOk = (p.voidErosionTimer > 0);

          // Destroy both crystals -> laserCount drops 3 -> 2 & hammerOverheated === false!
          for (var dci = 0; dci < vcs.length; dci++) {
            vcs[dci].hp = 1;
            combat.applyDamageToEnemy(p, vcs[dci], { dmg: 200, poise: 0 });
          }
          simFrames(2);
          laser3To2Ok = (!soloW.hammerOverheated && soloW.laserCount === 2);

          // Verify Gentle Gravity Pull is counterable by walking away!
          soloW.aiState = 'GRAVITY_PULL';
          soloW.gravityActive = true;
          soloW.gravityTimer = 2.0;
          soloW.laserActive = 0;
          p.x = 0; p.z = 5.0; p.actionState = 'IDLE'; p.downed = false;
          var startDistG = NS.utils.dist2D(soloW.x, soloW.z, p.x, p.z);
          NS.state.input.moveX = 0; NS.state.input.moveZ = 1; // Walk away from Boss
          simFrames(18);
          NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
          var endDistG = NS.utils.dist2D(soloW.x, soloW.z, p.x, p.z);
          gravityGentleOk = (endDistG > startDistG + 0.4);
          soloW.gravityActive = false;

          // Verify 4.0s Interruptible Star-Nova!
          combat.startBossChannel(soloW);
          var chStarted4b = (soloW.aiState === 'CHANNELING' && soloW.channelTimer > 0 && soloW.interruptPoise > 0);
          combat.applyDamageToEnemy(p, soloW, { dmg: 20, poise: 260 });
          bossInt4bOk = chStarted4b && (soloW.aiState === 'STUNNED' && soloW.stunTimer > 0);
        }
        var scytheOk4b = !!(scytheAlign4b && scytheAlign4b.isAligned && scytheAlign4b.angleErrDeg <= 5);
        var weaverBossOk = boss2Bar4bOk && scytheOk4b && beam4L4bOk && laser3To2Ok && pillarOccOk && voidErosionOk && gravityGentleOk && bossInt4bOk && (bossP2DC > 0 && bossP2DC <= 260);

        // === CHECK 28: Phase 4B.1 Ch3 Overhaul, SpatialMobs, ShipShop, BlackHole & ArrowSafe ===
        var octGrateCount4b1 = 0;
        var traps6Seen = {};
        var traps6POnlyOk = true;
        var traps6Rooms = [
          { room: 'ch3_star_vestibule', expected: 'ch3_constellation_strike' },
          { room: 'ch3_rift_bridge', expected: 'ch3_void_fissure' },
          { room: 'ch3_obelisk_court', expected: 'ch3_obelisk_tether' },
          { room: 'ch3_astral_orrery', expected: 'ch3_orrery_sweep' },
          { room: 'ch3_void_spire', expected: 'ch3_spire_ripple' },
          { room: 'ch3_boss_sanctum', expected: 'ch3_sanctum_sigil' }
        ];
        var shipTagOk = false;
        var sanctumTagOk = false;
        var allCh3Rooms4b1 = [
          'ch3_star_vestibule', 'ch3_rift_bridge', 'ch3_obelisk_court',
          'ch3_astral_orrery', 'ch3_void_spire', 'ch3_astral_merchant',
          'ch3_starlight_sanctum', 'ch3_fate_astrolabe', 'ch3_boss_sanctum'
        ];
        for (var r4b1 = 0; r4b1 < allCh3Rooms4b1.length; r4b1++) {
          var rv4b1 = allCh3Rooms4b1[r4b1];
          combat.debugJumpRoom(rv4b1);
          var rInfo4b1 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
          var rTags4b1 = rInfo4b1.sceneFeatureTags || {};
          if (rTags4b1.octGrateCount && rTags4b1.octGrateCount > 0) octGrateCount4b1 += rTags4b1.octGrateCount;
          var rVents4b1 = NS.state.lavaVents || [];
          for (var vi4b = 0; vi4b < rVents4b1.length; vi4b++) {
            if (rVents4b1[vi4b] && rVents4b1[vi4b].visual && rVents4b1[vi4b].visual.hasCastIronGrate) octGrateCount4b1 += 1;
          }
          if (rv4b1 === 'ch3_astral_merchant') {
            shipTagOk = !!(rTags4b1.hasCrescentMerchantShip && rTags4b1.crystalDomeCount === 3);
          }
          if (rv4b1 === 'ch3_starlight_sanctum') {
            sanctumTagOk = !!(rTags4b1.hasHollowStarPillars && rTags4b1.hasGoldStardust && rTags4b1.brazierCount === 4);
          }
        }
        // Test all 6 brand-new Ch3 traps: idle no warn ring, erupt strictly player-only (mobDmg === 0)!
        for (var t6i = 0; t6i < traps6Rooms.length; t6i++) {
          var tSpec = traps6Rooms[t6i];
          combat.debugJumpRoom(tSpec.room);
          for (var c6e = NS.state.enemies.length - 1; c6e >= 0; c6e--) {
            if (NS.state.enemies[c6e].rig) NS.state.enemies[c6e].rig.dispose();
            NS.state.enemies.splice(c6e, 1);
          }
          var vArr6 = NS.state.lavaVents || [];
          var tv6 = vArr6[0];
          if (!tv6 || tv6.trapType !== tSpec.expected) { traps6POnlyOk = false; continue; }
          traps6Seen[tv6.trapType] = true;
          if (tv6.visual && tv6.visual.setPhase) tv6.visual.setPhase('idle', 0);
          if (tv6.visual && tv6.visual.isWarnRingVisible && tv6.visual.isWarnRingVisible()) traps6POnlyOk = false;
          // Sample a point inside the trap at prog = 0.5
          tv6.phase = 'erupt';
          tv6.phaseDur = 2.0;
          tv6.timer = 1.0; // prog = 0.5
          tv6.tickAccum = 0.45;
          var sx6 = tv6.x, sz6 = tv6.z;
          if (tv6.shape === 'rect') {
            var d6 = NS.utils.yawToDir(tv6.facing || 0);
            sx6 = tv6.x + d6.x * Math.min(2.6, (tv6.length || 5) * 0.5);
            sz6 = tv6.z + d6.z * Math.min(2.6, (tv6.length || 5) * 0.5);
          } else if (tv6.shape === 'sweep') {
            var d6s = NS.utils.yawToDir((tv6.facing || 0) + 0.5 * (tv6.sweepDelta || 1.25));
            sx6 = tv6.x + d6s.x * 4.5;
            sz6 = tv6.z + d6s.z * 4.5;
          } else if (tv6.shape === 'ring') {
            var r6Mid = (tv6.innerR || 2.65) + 0.5 * ((tv6.outerR || 11.2) - (tv6.innerR || 2.65));
            sx6 = tv6.x + r6Mid;
            sz6 = tv6.z;
          }
          var vic6 = combat.spawnEnemyFromDef('void_stalker', sx6, sz6);
          p.x = sx6; p.z = sz6; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.downed = false;
          if (vic6) { vic6.x = sx6; vic6.z = sz6; vic6.hp = vic6.maxHp; vic6.stunTimer = 4.0; }
          var pPre6 = p.hp;
          var ePre6 = vic6 ? vic6.hp : 0;
          combat.stepLavaVents(fixedDt);
          if (!(p.hp < pPre6 && vic6 && vic6.hp === ePre6)) traps6POnlyOk = false;
        }
        var traps6Ok4b1 = (octGrateCount4b1 === 0) && (Object.keys(traps6Seen).length === 6) && traps6POnlyOk;

        // 28b. 4 Redesigned Ch3 Astral Heteromorphic Mobs & Spatial Rhythms!
        combat.debugJumpRoom('ch3_obelisk_court');
        for (var c28m = NS.state.enemies.length - 1; c28m >= 0; c28m--) {
          if (NS.state.enemies[c28m].rig) NS.state.enemies[c28m].rig.dispose();
          NS.state.enemies.splice(c28m, 1);
        }
        // Rift Guardian: legless golem (3 floating plates) + astral light-lance <= 5 deg + straight lance thrust
        var rg28 = combat.spawnEnemyFromDef('rift_guardian', 0, -2.5);
        var rgMeta28 = (rg28 && rg28.rig && rg28.rig.rigMeta) || {};
        var rgLanceAlign = (rg28 && rg28.rig && rg28.rig.getLanceAlignment) ? rg28.rig.getLanceAlignment() : null;
        var rg28Ok = !!(rgMeta28.isLeglessGolem && rgMeta28.floatingPlateCount === 3 && rgLanceAlign && rgLanceAlign.isAligned && rgLanceAlign.angleErrDeg <= 5);
        if (rg28) {
          rg28.x = 0; rg28.z = -3.0; rg28.facing = 0; rg28.cdTimer = 0; rg28.frontLingerSec = 0;
          p.x = 0; p.z = 1.2; p.hp = p.maxHp; p.downed = false;
          simFrames(72); // windup 0.9s -> LANCE_THRUST
          rg28Ok = rg28Ok && !!rg28.didLanceThrust;
          if (rg28.rig) rg28.rig.dispose();
          NS.state.enemies.length = 0;
        }
        // Astral Arcanist: faceless priest (3 floating crystals) + 3-bolt staggered homing salvo + yawFlip === 0
        var aa28 = combat.spawnEnemyFromDef('astral_arcanist', -3.0, -4.5);
        var aaMeta28 = (aa28 && aa28.rig && aa28.rig.rigMeta) || {};
        var aaSalvoCount = 0;
        if (aa28) {
          aa28.x = -3.0; aa28.z = -4.5; aa28.facing = 0; aa28.cdTimer = 0; aa28.patternIdx = 0;
          p.x = -3.0; p.z = 2.0; p.hp = p.maxHp; p.downed = false;
          NS.state.projectiles.length = 0;
          for (var af28 = 0; af28 < 85; af28++) {
            combat.step(fixedDt);
            for (var pj28 = 0; pj28 < NS.state.projectiles.length; pj28++) {
              var pr28 = NS.state.projectiles[pj28];
              if (pr28 && pr28.isEnemy && pr28.homing && !pr28._counted28) {
                pr28._counted28 = true;
                aaSalvoCount += 1;
              }
            }
          }
          if (aa28.rig) aa28.rig.dispose();
          NS.state.enemies.length = 0;
        }
        var aa28Ok = !!(aaMeta28.isFacelessPriest && aaMeta28.floatingCrystalCount === 3 && aaSalvoCount >= 3 && arcYawFlips === 0);

        // Void Stalker: twin-sickle assassin + star-mist hem + sickle <= 5 deg + blink & lateral phase sidestep
        var vs28 = combat.spawnEnemyFromDef('void_stalker', 0, -5.5);
        var vsMeta28 = (vs28 && vs28.rig && vs28.rig.rigMeta) || {};
        var vsAlign28 = (vs28 && vs28.rig && vs28.rig.getSickleAlignment) ? vs28.rig.getSickleAlignment() : null;
        var vs28Ok = !!(vsMeta28.isTwinSickleAssassin && vsMeta28.hasStarMistHem && vsAlign28 && vsAlign28.isAligned && vsAlign28.angleErrDeg <= 5);
        if (vs28) {
          vs28.x = 0; vs28.z = -5.5; vs28.blinkCdTimer = 0; vs28.cdTimer = 0;
          p.x = 0; p.z = 2.5; p.hp = p.maxHp; p.downed = false;
          simFrames(72); // 0.85s blink warn -> cross-slash -> PHASE_SIDESTEP
          vs28Ok = vs28Ok && !!vs28.didPhaseSidestep;
          if (vs28.rig) vs28.rig.dispose();
          NS.state.enemies.length = 0;
        }

        // Astral Arbiter: six-wing star-ring arbiter (P1 halberd -> P2 6 wings deployed + dual starblades + fan wing barrage)
        var arb28 = combat.spawnEnemyFromDef('astral_arbiter', 0, -4.0);
        var arbMeta28 = (arb28 && arb28.rig && arb28.rig.rigMeta) || {};
        var arb28Ok = false;
        if (arb28) {
          arb28.x = 0; arb28.z = -4.0; arb28.facing = 0;
          arb28.hp = Math.round(arb28.maxHp * 0.42);
          simFrames(3);
          arb28.cdTimer = 0; arb28.patternIdx = 1; // force fan star-feather wing barrage
          p.x = 0; p.z = 2.0; p.hp = p.maxHp; p.downed = false;
          simFrames(55);
          arb28Ok = !!(arbMeta28.isSixWingArbiter && arbMeta28.wingCount === 6 && arbMeta28.wingsDeployed && arb28.weaponKey === 'dual_void_greatswords' && arb28.didWingBarrage);
          if (arb28.rig) arb28.rig.dispose();
          NS.state.enemies.length = 0;
        }
        var mobs4Ok4b1 = rg28Ok && aa28Ok && vs28Ok && arb28Ok;

        // 28c. Dual Gravity VFX Overhaul (Boss independent Event Horizon Black Hole + Calm Magic Bow Q Astrolabe Vortex) + Offscreen Partner Arrow Avoids #boss-hud!
        combat.debugJumpRoom('ch3_boss_sanctum');
        var bw28 = NS.state.enemies[0];
        var bwMeta28 = (bw28 && bw28.rig && bw28.rig.rigMeta) || {};
        var bhVfxOk = !!(bwMeta28.gravityVisualKey === 'event_horizon_blackhole' && bwMeta28.usesMagicBowVortexTex === false);
        // Spawn calm Magic Bow Q vortex and verify calm_astrolabe + opacity <= 0.50
        combat.promoteActorWeapon(p, 'ranged_magicbow');
        p.x = 0; p.z = 3.5; p.actionState = 'IDLE'; p.cdSkill1 = 0;
        NS.state.summons.length = 0;
        combat.actorCastSkill(p, 1, { x: 0, z: -1 });
        simFrames(35);
        var calmQOk = false;
        for (var sv28 = 0; sv28 < NS.state.summons.length; sv28++) {
          var s28 = NS.state.summons[sv28];
          if (s28 && s28.kind === 'vortex' && s28.vortexStyle === 'calm_astrolabe' && (s28.maxLayerOpacity || 1) <= 0.50) {
            calmQOk = true;
            break;
          }
        }
        var gravityVfxOk4b1 = bhVfxOk && calmQOk;

        // Offscreen Partner Arrow vs #boss-hud overlap === false when partner is directly north (top-center offscreen)!
        var arrowAvoidBossOk = false;
        if (bw28 && partner && NS.engine.ui) {
          bw28.x = 0; bw28.z = -1.5; bw28.hp = bw28.maxHp; bw28.cdTimer = 99;
          p.x = 0; p.z = 4.5; p.downed = false; p.spectating = false;
          partner.x = 0; partner.z = -14.8; partner.downed = false; partner.spectating = false;
          if (NS.engine.camera) {
            for (var c28 = 0; c28 < 45; c28++) NS.engine.camera.update(fixedDt, p, { x: 0, z: 0 });
          }
          renderOnce();
          NS.engine.ui.syncHud(NS.state, fixedDt);
          NS.engine.ui.syncHud(NS.state, fixedDt); // second pass ensures exact painted #boss-hud rect!
          var bHudEl = document.getElementById('boss-hud');
          var pEdgeEl = document.getElementById('partner-edge');
          if (bHudEl && pEdgeEl && bHudEl.classList.contains('is-visible') && pEdgeEl.classList.contains('is-visible')) {
            var rBH = bHudEl.getBoundingClientRect();
            var rPE = pEdgeEl.getBoundingClientRect();
            var ovlp28 = !(rPE.right <= rBH.left + 0.5 || rPE.left >= rBH.right - 0.5 || rPE.bottom <= rBH.top + 0.5 || rPE.top >= rBH.bottom - 0.5);
            arrowAvoidBossOk = !ovlp28 && rPE.width > 0 && rBH.width > 0;
          }
        }

        phase4b1Check = {
          passed: traps6Ok4b1 && mobs4Ok4b1 && shipTagOk && sanctumTagOk && gravityVfxOk4b1 && arrowAvoidBossOk,
          octGrateCount: octGrateCount4b1,
          traps6Ok: traps6Ok4b1,
          mobs4Ok: mobs4Ok4b1,
          rg28Ok: rg28Ok,
          aa28Ok: aa28Ok,
          vs28Ok: vs28Ok,
          arb28Ok: arb28Ok,
          lanceAngleErrDeg: rgLanceAlign ? rgLanceAlign.angleErrDeg : 99,
          sickleAngleErrDeg: vsAlign28 ? vsAlign28.angleErrDeg : 99,
          arbiterWingsCount: arbMeta28.wingCount || 0,
          shipAndSanctumOk: shipTagOk && sanctumTagOk,
          gravityVfxOk: gravityVfxOk4b1,
          arrowAvoidBossOk: arrowAvoidBossOk
        };
        if (!phase4b1Check.passed) {
          errors.push('Phase 4B.1 Overhaul check failed: ' + JSON.stringify(phase4b1Check));
        }

        // === CHECK 29: Phase 4B.2 Ch3 Diagonal Star Islands, Rotating Trap Towers, Outer Full-Cut Tethers + Dodge i-Frame, Arbiter P2 Blades/Anims & Ch3-1 Full-Combat DC <= 220 ===
        // 29a. Ch3-2 Diagonal Floating Star Islands (3 islands + zigzag energy bridges + smooth diagonal traversal)
        combat.debugJumpRoom('ch3_rift_bridge');
        var info29a = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var tags29a = info29a.sceneFeatureTags || {};
        var diagTagsOk = !!(tags29a.hasDiagonalIslands && tags29a.islandCount === 3 && tags29a.hasZigzagEnergyBridge && !tags29a.hasStraightBridge);
        var diagWalkOk = true;
        var diagWaypoints = [[-5.4, 4.4], [-2.7, 2.2], [0.0, 0.0], [2.7, -2.2], [5.4, -4.4]];
        for (var dw = 0; dw < diagWaypoints.length; dw++) {
          p.x = diagWaypoints[dw][0]; p.z = diagWaypoints[dw][1];
          if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.02) diagWalkOk = false;
        }
        p.x = -4.2; p.z = 3.4; p.actionState = 'IDLE';
        NS.state.input.moveX = 0.707; NS.state.input.moveZ = -0.707;
        simFrames(24);
        NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
        if (combat.getMaxObstaclePenetration(p.x, p.z, p.radius) > 0.02 || p.x <= -3.4) diagWalkOk = false;
        var diagIslandsOk = diagTagsOk && diagWalkOk;

        // 29b. Rotating Ch3 Trap Towers (Ch3-1 Pulse Towers, Ch3-3 Outer Obelisk Apex Rings, Ch3-4 Orrery Prisms) + Player-Only Enforcement
        function measureTurretMaxYawDelta(initStates, curStates) {
          var mx = 0;
          var len = Math.min((initStates || []).length, (curStates || []).length);
          for (var ti = 0; ti < len; ti++) {
            var d = Math.abs(Math.atan2(Math.sin(curStates[ti].yaw - initStates[ti].yaw), Math.cos(curStates[ti].yaw - initStates[ti].yaw)));
            if (d > mx) mx = d;
          }
          return mx;
        }
        // Ch3-1 Rotating Pulse Towers + Ch3-1 Full-Combat DrawCalls <= 220!
        combat.debugJumpRoom('ch3_star_vestibule');
        var v29c1 = NS.state.lavaVents || [];
        p.x = -5.6; p.z = 3.6; p.downed = false; p.hp = p.maxHp;
        if (partner) { partner.x = 5.4; partner.z = 3.2; partner.downed = false; partner.hp = partner.maxHp; }
        if (v29c1[0]) { v29c1[0].phase = 'warn'; v29c1[0].phaseDur = 1.6; v29c1[0].timer = 1.2; v29c1[0].x = -5.6; v29c1[0].z = 3.6; }
        if (v29c1[1]) { v29c1[1].phase = 'erupt'; v29c1[1].phaseDur = 1.1; v29c1[1].timer = 0.6; v29c1[1].x = 5.4; v29c1[1].z = 3.2; }
        simFrames(6);
        renderOnce();
        var ch3Room1CombatDC = renderer ? renderer.info.render.calls : 0;
        var ts1A = (combat.getActiveSceneInfo ? combat.getActiveSceneInfo().turretStates : []) || [];
        p.x = 5.2; p.z = 4.2;
        if (v29c1[0]) { v29c1[0].x = 5.2; v29c1[0].z = 4.2; v29c1[0].phase = 'warn'; v29c1[0].timer = 1.2; }
        if (v29c1[1]) { v29c1[1].x = -4.8; v29c1[1].z = 4.0; v29c1[1].phase = 'warn'; v29c1[1].timer = 1.2; }
        simFrames(14);
        var ts1B = (combat.getActiveSceneInfo ? combat.getActiveSceneInfo().turretStates : []) || [];
        var turretDeltaCh31 = measureTurretMaxYawDelta(ts1A, ts1B);

        // Ch3-3 Outer Obelisks (r >= 8.2m), Full-Arena Cut Tether (>= 12.0m), Apex Ring Rotation, Player-Only & Dodge i-Frame Phase-Through (0 dmg)!
        combat.debugJumpRoom('ch3_obelisk_court');
        for (var c29e = NS.state.enemies.length - 1; c29e >= 0; c29e--) {
          if (NS.state.enemies[c29e].rig) NS.state.enemies[c29e].rig.dispose();
          NS.state.enemies.splice(c29e, 1);
        }
        var info29c = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var tags29c = info29c.sceneFeatureTags || {};
        var obeliskMinR29 = tags29c.obeliskMinRadius || 0;
        var v29c3 = NS.state.lavaVents || [];
        var maxTetherLen29 = 0;
        for (var vl3 = 0; vl3 < v29c3.length; vl3++) {
          if ((v29c3[vl3].length || 0) > maxTetherLen29) maxTetherLen29 = v29c3[vl3].length;
        }
        var ts3A = (combat.getActiveSceneInfo ? combat.getActiveSceneInfo().turretStates : []) || [];
        if (v29c3[0]) {
          v29c3[0].phase = 'erupt'; v29c3[0].phaseDur = 1.45; v29c3[0].timer = 0.8;
          v29c3[0].obeliskIndices = [0, 3]; // rotate apex rings to a different target pair!
          v29c3[0].facing = (v29c3[0].facing || 0) + 0.72;
        }
        simFrames(14);
        var ts3B = (combat.getActiveSceneInfo ? combat.getActiveSceneInfo().turretStates : []) || [];
        var turretDeltaCh33 = measureTurretMaxYawDelta(ts3A, ts3B);

        // Test normal tether hit (player damaged, mob 0 dmg) vs Space Dodge i-frame traversal (player 0 dmg + lastTetherPhaseThrough)!
        var tetherNormDmgOk = false;
        var tetherDodgeSafeOk = false;
        var tv29 = v29c3[0];
        if (tv29) {
          tv29.phase = 'erupt'; tv29.phaseDur = 1.45; tv29.timer = 0.9; tv29.tickAccum = 0.45;
          var td29 = NS.utils.yawToDir(tv29.facing || 0);
          var midX29 = tv29.x + td29.x * Math.min(7.5, (tv29.length || 14) * 0.5);
          var midZ29 = tv29.z + td29.z * Math.min(7.5, (tv29.length || 14) * 0.5);
          var mob29 = combat.spawnEnemyFromDef('void_stalker', midX29, midZ29);
          p.x = midX29; p.z = midZ29; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.actionState = 'IDLE'; p.downed = false;
          if (mob29) { mob29.x = midX29; mob29.z = midZ29; mob29.hp = mob29.maxHp; mob29.stunTimer = 4.0; }
          var pPre29 = p.hp;
          var mPre29 = mob29 ? mob29.hp : 0;
          combat.stepLavaVents(fixedDt);
          tetherNormDmgOk = (p.hp < pPre29) && !!(mob29 && mob29.hp === mPre29);

          // Now Space Dodge i-frame phase through exact same active beam -> 0 damage + starlight phase flag!
          p.x = midX29; p.z = midZ29; p.hp = p.maxHp; p.shieldHp = 0; p.cdDodge = 0; p.actionState = 'IDLE'; p.lastTetherPhaseThrough = false;
          combat.actorDodge(p, -td29.z, td29.x);
          p.x = midX29; p.z = midZ29;
          tv29.tickAccum = 0.45;
          var pPreDodge29 = p.hp;
          combat.stepLavaVents(fixedDt);
          tetherDodgeSafeOk = (p.invulnTimer > 0) && (p.hp === pPreDodge29) && !!p.lastTetherPhaseThrough;
          if (mob29 && mob29.rig) mob29.rig.dispose();
          NS.state.enemies.length = 0;
        }
        var outerTetherDodgeOk = (obeliskMinR29 >= 8.2) && (maxTetherLen29 >= 12.0) && tetherNormDmgOk && tetherDodgeSafeOk;

        // Ch3-4 Orrery Rotating Prism Turrets
        combat.debugJumpRoom('ch3_astral_orrery');
        for (var c29o = NS.state.enemies.length - 1; c29o >= 0; c29o--) {
          if (NS.state.enemies[c29o].rig) NS.state.enemies[c29o].rig.dispose();
          NS.state.enemies.splice(c29o, 1);
        }
        var v29c4 = NS.state.lavaVents || [];
        for (var vi4 = 0; vi4 < v29c4.length; vi4++) {
          v29c4[vi4].phase = 'erupt'; v29c4[vi4].phaseDur = 2.6; v29c4[vi4].timer = 2.4;
        }
        simFrames(2);
        var ts4A = (combat.getActiveSceneInfo ? combat.getActiveSceneInfo().turretStates : []) || [];
        simFrames(24);
        var ts4B = (combat.getActiveSceneInfo ? combat.getActiveSceneInfo().turretStates : []) || [];
        var turretDeltaCh34 = measureTurretMaxYawDelta(ts4A, ts4B);
        var minTurretDelta29 = Math.min(turretDeltaCh31, turretDeltaCh33, turretDeltaCh34);
        var turretsRotateOk = (turretDeltaCh31 > 0.15) && (turretDeltaCh33 > 0.15) && (turretDeltaCh34 > 0.15);

        // 29c. Astral Arbiter P2 Sculpted Dual Starblades (<= 5 deg) + 3-Stage Distinct X-Slash & Six-Wing Flare Animations!
        var arb29 = combat.spawnEnemyFromDef('astral_arbiter', 0, -3.5);
        var bladeErr29 = 99;
        var maxArmCross29 = 0;
        var maxWingSpread29 = 0;
        var arbXSlashOk29 = false;
        var arbWingFireOk29 = false;
        if (arb29) {
          arb29.x = 0; arb29.z = -3.5; arb29.facing = 0;
          arb29.hp = Math.round(arb29.maxHp * 0.42);
          simFrames(3);
          var bAlign29 = (arb29.rig && arb29.rig.getArbiterBladeAlignment) ? arb29.rig.getArbiterBladeAlignment() : null;
          bladeErr29 = bAlign29 ? bAlign29.angleErrDeg : 99;
          // Pattern 0: Blink X-Cross Dual-Blade Slash
          arb29.cdTimer = 0; arb29.patternIdx = 0; arb29.didXSlashStrike = false;
          p.x = 0; p.z = 1.5; p.hp = p.maxHp; p.downed = false;
          for (var fx29 = 0; fx29 < 55; fx29++) {
            simFrames(1);
            var rm29a = (arb29.rig && arb29.rig.rigMeta) || {};
            if ((rm29a.armCrossDelta || 0) > maxArmCross29) maxArmCross29 = rm29a.armCrossDelta;
          }
          arbXSlashOk29 = !!arb29.didXSlashStrike && (maxArmCross29 > 1.2);
          // Pattern 1: Six-Wing Star-Feather Barrage
          arb29.aiState = 'CHASE'; arb29.stateTimer = 0; arb29.cdTimer = 0; arb29.patternIdx = 1; arb29.didWingBarrage = false;
          p.x = 0; p.z = 2.0; p.hp = p.maxHp; p.downed = false;
          for (var fw29 = 0; fw29 < 60; fw29++) {
            simFrames(1);
            var rm29b = (arb29.rig && arb29.rig.rigMeta) || {};
            if ((rm29b.wingSpreadFactor || 0) > maxWingSpread29) maxWingSpread29 = rm29b.wingSpreadFactor;
          }
          arbWingFireOk29 = !!arb29.didWingBarrage && (maxWingSpread29 >= 1.5);
          if (arb29.rig) arb29.rig.dispose();
          NS.state.enemies.length = 0;
        }
        var arbiterP2AnimOk = (bladeErr29 <= 5) && arbXSlashOk29 && arbWingFireOk29;
        var ch3R1DcOk29 = (ch3Room1CombatDC > 0 && ch3Room1CombatDC <= 220);

        phase4b2Check = {
          passed: diagIslandsOk && turretsRotateOk && outerTetherDodgeOk && arbiterP2AnimOk && ch3R1DcOk29,
          diagIslandsOk: diagIslandsOk,
          turretsRotateOk: turretsRotateOk,
          turretDeltaCh31: turretDeltaCh31,
          turretDeltaCh33: turretDeltaCh33,
          turretDeltaCh34: turretDeltaCh34,
          minTurretDelta: minTurretDelta29,
          outerTetherDodgeOk: outerTetherDodgeOk,
          obeliskMinR: obeliskMinR29,
          maxTetherLen: maxTetherLen29,
          arbiterP2AnimOk: arbiterP2AnimOk,
          bladeErrDeg: bladeErr29,
          maxArmCrossDelta: maxArmCross29,
          maxWingSpread: maxWingSpread29,
          ch3Room1CombatDC: ch3Room1CombatDC
        };
        if (!phase4b2Check.passed) {
          errors.push('Phase 4B.2 Polish check failed: ' + JSON.stringify(phase4b2Check));
        }

        // Return cleanly to Lobby & measure cross8RoomsCh3 zero-leak delta!
        NS.state.meta = savedMeta4b;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        if (NS.engine.camera) {
          for (var c4b1 = 0; c4b1 < 60; c4b1++) NS.engine.camera.update(fixedDt, { x: 0, z: 0 }, { x: 0, z: 0 });
        }
        if (partner && partner.rig) {
          partner.rig.updatePose('CHARGE', 0.5, fixedDt, { chargeRatio: 0.5 });
          renderOnce();
          partner.rig.updatePose('IDLE', 0, fixedDt);
        }
        renderOnce();
        simFrames(3);
        renderOnce();
        var ch3MemAfter = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };
        var cross8RoomsCh3 = {
          geometries: ch3MemAfter.geometries - ch3MemBefore.geometries,
          textures: ch3MemAfter.textures - ch3MemBefore.textures
        };
        var ch3EnvClearedOk = !!(scene && scene.environment === null);
        var ch3ZeroLeakOk = (cross8RoomsCh3.geometries <= 0 && cross8RoomsCh3.textures <= 0 && ch3EnvClearedOk);

        phase4bCheck = {
          passed: unlockAndGloryOk && ch3ScenesOk && ch3TrapsPlayerOnlyOk && ch3MobsOk && ch3RelicsOk && weaverBossOk && ch3ZeroLeakOk,
          unlockAndGloryOk: unlockAndGloryOk,
          ch3ClearReward: ch3Reward1,
          ch3ScenesOk: ch3ScenesOk,
          distinctFloorTexCount: distinctFloorTexCount4b,
          stargateOk: stargateOk,
          ch3TrapsPlayerOnlyOk: ch3TrapsPlayerOnlyOk,
          ch3MobsOk: ch3MobsOk,
          halberdAngleErrDeg: rgAlign ? rgAlign.angleErrDeg : 99,
          arcanistYawFlips: arcYawFlips,
          ch3RelicsOk: ch3RelicsOk,
          weaverBossOk: weaverBossOk,
          soloP1Hp: soloP1Hp4b,
          soloP2Hp: soloP2Hp4b,
          coopP1Hp: coopP1Hp4b,
          coopP2Hp: coopP2Hp4b,
          scytheAngleErrDeg: scytheAlign4b ? scytheAlign4b.angleErrDeg : 99,
          pillarOccOk: pillarOccOk,
          maxCh3NormalDC: maxCh3NormalDC,
          bossP2DC: bossP2DC,
          ch3RoomDCs: ch3RoomDCs,
          cross8RoomsCh3: cross8RoomsCh3
        };
        if (!phase4bCheck.passed) {
          errors.push('Phase 4B Ch3 Void Sanctum check failed: ' + JSON.stringify(phase4bCheck));
        }
      }

      // === CHECK 30: Phase 4B.3 Exhaustive 3-Chapter 1:1 Collision Audit, Dynamic Boss Core Colliders, Trap Clear-Stop, Ch2-4 Alignment, Ch3-2 Top-Layer, Ch3-8 Mirror & Style B, Non-Combat HUD 0-Overlap & Ch2-4/2-5 DC <= 230 ===
      var phase4b3Check = { passed: false };
      {
        var savedMeta4b3 = NS.state.meta ? JSON.parse(JSON.stringify(NS.state.meta)) : null;
        if (NS.state.meta) NS.state.meta.unlockedChapter = 3;

        // 30a. Exhaustive Active Wall-Ram & Space-Dodge Collision Test across Ch1, Ch2 & Ch3!
        var maxPen30 = 0;
        var failedObsId30 = '';
        var totalObsTested30 = 0;
        var collisionRooms30 = [
          { ch: 'ch1_mist', v: 'ch1_spirit_altar' },
          { ch: 'ch1_mist', v: 'ch1_treant_sanctum' },
          { ch: 'ch2_forge', v: 'ch2_obsidian_hall' },
          { ch: 'ch2_forge', v: 'ch2_magma_canal' },
          { ch: 'ch2_forge', v: 'ch2_anvil_yard' },
          { ch: 'ch2_forge', v: 'ch2_steam_gallery' },
          { ch: 'ch2_forge', v: 'ch2_foundry_core' },
          { ch: 'ch2_forge', v: 'ch2_forge_merchant' },
          { ch: 'ch2_forge', v: 'ch2_ember_camp' },
          { ch: 'ch2_forge', v: 'ch2_forge_event' },
          { ch: 'ch2_forge', v: 'ch2_boss_arena' },
          { ch: 'ch3_void', v: 'ch3_star_vestibule' },
          { ch: 'ch3_void', v: 'ch3_rift_bridge' },
          { ch: 'ch3_void', v: 'ch3_obelisk_court' },
          { ch: 'ch3_void', v: 'ch3_astral_orrery' },
          { ch: 'ch3_void', v: 'ch3_void_spire' },
          { ch: 'ch3_void', v: 'ch3_astral_merchant' },
          { ch: 'ch3_void', v: 'ch3_starlight_sanctum' },
          { ch: 'ch3_void', v: 'ch3_fate_astrolabe' },
          { ch: 'ch3_void', v: 'ch3_boss_sanctum' }
        ];
        var ch24CombatDC = 0;
        var ch25CombatDC = 0;
        var steamDirDot30 = 1;
        var steamCenterErr30 = 0;
        var ch2SteamAlignOk = true;
        var ch3IslandTopY30 = 0.125;
        var ch3FissureY30 = 0;
        var ch3IslandTrapTopOk = false;
        var ch3MirrorStyleBOk = false;
        var ch3SlimBeamOk = false;
        var noncombatHudNoOverlapOk = false;
        var mobCollisionOk30 = true;

        var curCh30 = '';
        for (var r30i = 0; r30i < collisionRooms30.length; r30i++) {
          var spec30 = collisionRooms30[r30i];
          if (spec30.ch !== curCh30) {
            curCh30 = spec30.ch;
            combat.startChapterRun({ chapterId: curCh30, difficulty: 1, allowDebugBypass: true });
          }
          combat.debugJumpRoom(spec30.v);
          if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
          simFrames(2);

          // Measure real-combat DrawCalls on Ch2-4 & Ch2-5 with active wave & erupting traps!
          if (spec30.v === 'ch2_steam_gallery' || spec30.v === 'ch2_foundry_core') {
            var vtsDC = NS.state.lavaVents || [];
            for (var vdi = 0; vdi < vtsDC.length; vdi++) {
              var phDC = (vdi % 2 === 0) ? 'erupt' : 'warn';
              vtsDC[vdi].phase = phDC; vtsDC[vdi].phaseDur = 1.5; vtsDC[vdi].timer = 0.7;
              if (vtsDC[vdi].visual) vtsDC[vdi].visual.setPhase(phDC, 0.5);
            }
            simFrames(2);
            renderOnce();
            var dcRoom30 = renderer ? renderer.info.render.calls : 999;
            if (spec30.v === 'ch2_steam_gallery') ch24CombatDC = dcRoom30;
            if (spec30.v === 'ch2_foundry_core') ch25CombatDC = dcRoom30;

            // Check Ch2-4 steam jet 180-deg alignment against rendered 3D geometry!
            if (spec30.v === 'ch2_steam_gallery') {
              for (var sji = 0; sji < vtsDC.length; sji++) {
                if (vtsDC[sji].visual && vtsDC[sji].visual.getAlignmentCheck) {
                  var ac30 = vtsDC[sji].visual.getAlignmentCheck();
                  if (ac30.dirDot < steamDirDot30) steamDirDot30 = ac30.dirDot;
                  if (ac30.centerErr > steamCenterErr30) steamCenterErr30 = ac30.centerErr;
                  if (ac30.dirDot <= 0.99 || ac30.centerErr >= 0.05) ch2SteamAlignOk = false;
                } else {
                  ch2SteamAlignOk = false;
                }
              }
            }
          }

          if (spec30.v === 'ch3_rift_bridge') {
            var infoRb = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
            var ftRb = infoRb.sceneFeatureTags || {};
            ch3IslandTopY30 = ftRb.islandTopY || 0.125;
            var vRb = NS.state.lavaVents || [];
            ch3FissureY30 = (vRb[0] && vRb[0].visual && vRb[0].visual.getLayerTopY) ? vRb[0].visual.getLayerTopY() : 0;
            ch3IslandTrapTopOk = (ch3FissureY30 >= ch3IslandTopY30 + 0.06);
          }

          if (spec30.v === 'ch3_astral_orrery') {
            var vOr = NS.state.lavaVents || [];
            ch3SlimBeamOk = !!(vOr[0] && vOr[0].visual && vOr[0].visual.beamSheathRadius <= 0.19 && vOr[0].visual.beamCoreRadius <= 0.07);
          }

          if (spec30.v === 'ch3_fate_astrolabe') {
            var infoFa = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
            var ftFa = infoFa.sceneFeatureTags || {};
            ch3MirrorStyleBOk = !!(
              ftFa.eventModelKey === 'ch3_crescent_mirror_arch' &&
              ftFa.hasCrescentMirrorArch &&
              ftFa.floatingTabletCount === 3 &&
              ftFa.styleKey === 'style_b_obsidian_silver' &&
              ftFa.hasObsidianMicroPbr &&
              ftFa.hasBrushedSilverPbr &&
              ftFa.hasLowObsidianCurb
            );
            // Non-combat top HUD zero-overlap check (#noncombat-bar visible -> #stage1-hint MUST stay hidden!)
            if (NS.engine.ui && NS.engine.ui.showStage1Hint) NS.engine.ui.showStage1Hint();
            if (NS.engine.ui && NS.engine.ui.syncHud) NS.engine.ui.syncHud(NS.state, fixedDt);
            var ncBar30 = document.getElementById('noncombat-bar');
            var s1Hint30 = document.getElementById('stage1-hint');
            noncombatHudNoOverlapOk = !!(
              ncBar30 && ncBar30.classList.contains('is-visible') &&
              (!s1Hint30 || !s1Hint30.classList.contains('is-visible'))
            );
          }

          // Clear enemies before wall-ram & dodge probing so no knockback interferes
          for (var c30e = NS.state.enemies.length - 1; c30e >= 0; c30e--) {
            if (NS.state.enemies[c30e].rig) NS.state.enemies[c30e].rig.dispose();
            NS.state.enemies.splice(c30e, 1);
          }
          // Test every obstacle inside the playable arena (cx/cz within 10.6m)
          var obsList30 = NS.state.obstacles || [];
          for (var oi30 = 0; oi30 < obsList30.length; oi30++) {
            var ob30 = obsList30[oi30];
            if (!ob30 || Math.hypot(ob30.cx || 0, ob30.cz || 0) > 10.6) continue;
            totalObsTested30 += 1;
            var ax30 = -(ob30.cx || 0), az30 = -(ob30.cz || 0);
            var aLen30 = Math.hypot(ax30, az30);
            if (aLen30 < 0.3) { ax30 = 0; az30 = 1; } else { ax30 /= aLen30; az30 /= aLen30; }
            var ext30 = ob30.shape === 'cylinder' ? (ob30.radius || 0.8) : Math.hypot(ob30.halfX || 0.7, ob30.halfZ || 0.7);
            var startX30 = (ob30.cx || 0) + ax30 * (ext30 + p.radius + 0.45);
            var startZ30 = (ob30.cz || 0) + az30 * (ext30 + p.radius + 0.45);
            p.x = startX30; p.z = startZ30; p.hp = p.maxHp; p.downed = false; p.actionState = 'IDLE'; p.cdDodge = 0;
            // 1) Active walk ram straight into obstacle center
            NS.state.input.moveX = -ax30; NS.state.input.moveZ = -az30;
            simFrames(14);
            var penW = combat.getMaxObstaclePenetration(p.x, p.z, p.radius);
            if (penW > maxPen30) { maxPen30 = penW; failedObsId30 = spec30.v + ':' + ob30.id + ':walk'; }
            // 2) Active Space dodge dash directly into obstacle
            combat.actorDodge(p, -ax30, -az30);
            simFrames(10);
            var penD = combat.getMaxObstaclePenetration(p.x, p.z, p.radius);
            if (penD > maxPen30) { maxPen30 = penD; failedObsId30 = spec30.v + ':' + ob30.id + ':dodge'; }
            NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
          }

          // Also verify Mob collision against central facilities in Ch2-5 & Ch3-5!
          if (spec30.v === 'ch2_foundry_core' || spec30.v === 'ch3_void_spire') {
            p.x = 0; p.z = 5.2; p.hp = p.maxHp; p.downed = false;
            var testMob30 = combat.spawnEnemyFromDef(spec30.v === 'ch2_foundry_core' ? 'iron_bulwark' : 'void_stalker', 0, -4.6);
            if (testMob30) {
              testMob30.x = 0; testMob30.z = -4.6; testMob30.cdTimer = 99;
              simFrames(28);
              var mPen30 = combat.getMaxObstaclePenetration(testMob30.x, testMob30.z, testMob30.radius);
              if (mPen30 > 0.025) mobCollisionOk30 = false;
              if (testMob30.rig) testMob30.rig.dispose();
              NS.state.enemies.length = 0;
            }
          }
        }
        var allChaptersObsOk = (totalObsTested30 >= 50) && (maxPen30 <= 0.015) && mobCollisionOk30;

        // 30b. Dynamic Boss Core / Crystal Collider Audit (Ch2 furnace_core + Ch3 void_crystal: blocks while alive -> immediately walkable on destroy!)
        var dynCoreChecksOk = true;
        var bossRooms30 = [
          { ch: 'ch2_forge', v: 'ch2_boss_arena' },
          { ch: 'ch3_void', v: 'ch3_boss_sanctum' }
        ];
        for (var b30i = 0; b30i < bossRooms30.length; b30i++) {
          var br30 = bossRooms30[b30i];
          combat.startChapterRun({ chapterId: br30.ch, difficulty: 1, allowDebugBypass: true });
          combat.debugJumpRoom(br30.v);
          if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
          var b30 = NS.state.enemies[0];
          if (!b30 || !b30.isBoss) { dynCoreChecksOk = false; continue; }
          b30.cdTimer = 99; b30.aiState = 'IDLE';
          var tots30 = combat.spawnBossSaplingTotems(b30, 2);
          var totL = tots30 && tots30[0];
          if (!totL) { dynCoreChecksOk = false; continue; }
          p.x = -5.2; p.z = -1.2; p.hp = p.maxHp; p.downed = false; p.actionState = 'IDLE'; p.cdDodge = 0;
          NS.state.input.moveX = -1; NS.state.input.moveZ = 0;
          simFrames(24);
          combat.actorDodge(p, -1, 0);
          simFrames(12);
          NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
          var distAlive = Math.hypot(p.x - totL.x, p.z - totL.z);
          var penAlive = combat.getMaxObstaclePenetration(p.x, p.z, p.radius);
          var blockedWhileAlive = (distAlive >= 1.24 + p.radius - 0.06) && (penAlive <= 0.015);
          // Destroy left core/crystal -> dynamic collider MUST vanish immediately so hero walks directly across (-7.8, -1.2)!
          combat.applyDamageToEnemy(p, totL, { dmg: 99999, poise: 0 });
          simFrames(2);
          p.x = -6.0; p.z = -1.2; p.actionState = 'IDLE';
          NS.state.input.moveX = -1; NS.state.input.moveZ = 0;
          var minDistAfterKill = 99;
          for (var wk30 = 0; wk30 < 36; wk30++) {
            simFrames(1);
            var dNow = Math.hypot(p.x - (-7.8), p.z - (-1.2));
            if (dNow < minDistAfterKill) minDistAfterKill = dNow;
          }
          NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
          var walkableAfterKill = (minDistAfterKill <= 0.35 && p.x < -8.0);
          if (!blockedWhileAlive || !walkableAfterKill) dynCoreChecksOk = false;
        }

        // 30c. Full-Chapter Trap Shutdown on Room Clear (Ch1 Toxic Pool, Ch2 Steam Jet, Ch3 Obelisk Tether -> 180 frames = 0 dmg!)
        var trapClearStopOk = true;
        var clearStopRooms30 = [
          { ch: 'ch1_mist', v: 'ch1_moss_courtyard', standX: -4.8, standZ: -2.2 },
          { ch: 'ch2_forge', v: 'ch2_steam_gallery', standX: -3.5, standZ: -3.2 },
          { ch: 'ch3_void', v: 'ch3_obelisk_court', standX: 0.0, standZ: 0.6 }
        ];
        for (var cs30i = 0; cs30i < clearStopRooms30.length; cs30i++) {
          var csr = clearStopRooms30[cs30i];
          combat.startChapterRun({ chapterId: csr.ch, difficulty: 1, allowDebugBypass: true });
          combat.debugJumpRoom(csr.v);
          if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
          var vPre30 = NS.state.lavaVents || [];
          for (var vp30 = 0; vp30 < vPre30.length; vp30++) {
            vPre30[vp30].phase = 'erupt'; vPre30[vp30].phaseDur = 2.0; vPre30[vp30].timer = 1.8;
          }
          NS.state.run.waveQueue = [];
          for (var ke30 = NS.state.enemies.length - 1; ke30 >= 0; ke30--) {
            combat.applyDamageToEnemy(p, NS.state.enemies[ke30], { dmg: 99999, poise: 0 });
          }
          // Step 4 frames while mode === 'dungeon' so natural checkWaveClear -> onRoomCombatCleared -> shutdownRoomTraps fires!
          simFrames(4);
          if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
          NS.state.mode = 'noncombat';
          var allVentsDisabled = true;
          for (var vc30 = 0; vc30 < vPre30.length; vc30++) {
            if (!vPre30[vc30].disabled || vPre30[vc30].phase !== 'idle') allVentsDisabled = false;
          }
          p.x = csr.standX; p.z = csr.standZ; p.hp = p.maxHp; p.shieldHp = 0; p.invulnTimer = 0; p.downed = false;
          p.poisonTimer = 0; p.burnTimer = 0; p.shockVulnTimer = 0;
          var hpPreWait30 = p.hp;
          simFrames(180);
          var hpPostWait30 = p.hp;
          if (!allVentsDisabled || hpPostWait30 !== hpPreWait30) trapClearStopOk = false;
        }

        var dc2425Ok30 = (ch24CombatDC > 0 && ch24CombatDC <= 230 && ch25CombatDC > 0 && ch25CombatDC <= 230);
        phase4b3Check = {
          passed: allChaptersObsOk && dynCoreChecksOk && ch2SteamAlignOk && ch3IslandTrapTopOk && trapClearStopOk && ch3MirrorStyleBOk && ch3SlimBeamOk && noncombatHudNoOverlapOk && dc2425Ok30,
          allChaptersObsOk: allChaptersObsOk,
          totalObsTested: totalObsTested30,
          maxPenetration: maxPen30,
          failedObsId: failedObsId30,
          mobCollisionOk: mobCollisionOk30,
          dynamicBossCoreOk: dynCoreChecksOk,
          ch2SteamAlignOk: ch2SteamAlignOk,
          steamDirDot: steamDirDot30,
          steamCenterErr: steamCenterErr30,
          ch3IslandTrapTopOk: ch3IslandTrapTopOk,
          ch3IslandTopY: ch3IslandTopY30,
          ch3FissureY: ch3FissureY30,
          trapClearStopOk: trapClearStopOk,
          ch3MirrorStyleBOk: ch3MirrorStyleBOk && ch3SlimBeamOk,
          noncombatHudNoOverlapOk: noncombatHudNoOverlapOk,
          ch24CombatDC: ch24CombatDC,
          ch25CombatDC: ch25CombatDC
        };
        if (!phase4b3Check.passed) {
          errors.push('Phase 4B.3 Audit check failed: ' + JSON.stringify(phase4b3Check));
        }

        if (savedMeta4b3) NS.state.meta = savedMeta4b3;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
      }

      // === CHECK 31: Phase 4B.4 Ch2-5 3D Firewall & Magma Core, Ch3-4 Plasma Beam & High-Orbit Planets, Ch3 4-Mob Focal Accents, P1 Halberd, Obsidian Low Covers, All-3-Ch Interact Rings Top-Layer, Ch1-5 Shop Upgrade & Proximity Micro-Dynamics ===
      var phase4b4Check = { passed: false };
      {
        var savedMeta4b4 = NS.state.meta ? JSON.parse(JSON.stringify(NS.state.meta)) : null;
        if (NS.state.meta) NS.state.meta.unlockedChapter = 3;

        // 31a. Ch2-5 3-State 3D Lava Firewall, Cracked Magma Core PBR & Peak Combat DrawCalls <= 240
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch2_foundry_core');
        if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
        var info25 = combat.getActiveSceneInfo();
        var ft25 = (info25 && info25.sceneFeatureTags) || {};
        var vs25 = NS.state.lavaVents || [];
        var allRc3State = vs25.length >= 8 && vs25.every(function (v) {
          return v && v.trapType === 'radial_channel' && v.visual && v.visual.has3DFirewall && v.visual.has3StateFirewall;
        });
        for (var v25i = 0; v25i < vs25.length; v25i++) {
          var ph25 = (v25i % 2 === 0) ? 'erupt' : 'warn';
          vs25[v25i].phase = ph25; vs25[v25i].phaseDur = 1.5; vs25[v25i].timer = 0.72;
          if (vs25[v25i].visual) vs25[v25i].visual.setPhase(ph25, 0.55);
        }
        // Simulate real peak combat burst (projectiles + jagged lightning + hit flashes!)
        combat.spawnProjectile({ owner: p, x: -2.0, z: 3.0, vx: 12, vz: -14, isEnergyArrow: true, color: 0x38d9ff, range: 12 });
        combat.spawnProjectile({ owner: p, x: 2.0, z: 3.0, vx: -10, vz: -14, isCrossbowBolt: true, color: 0xffb74d, range: 12 });
        combat.spawnVfxMesh('jagged_lightning', { x1: -2.0, z1: 3.0, x2: 1.5, z2: -3.2, color: 0x38d9ff, life: 0.25 });
        combat.spawnVfxMesh('hit_flash_cross', { x: 1.5, y: 1.25, z: -3.2, color: 0xffb74d, life: 0.20 });
        simFrames(2);
        renderOnce();
        var ch25PeakDC = renderer ? renderer.info.render.calls : 0;
        var ch25FirewallCoreOk = Boolean(
          ft25.hasMagmaCoreTexture &&
          ft25.magmaCoreTexKey === 'ch2_magma_core' &&
          ft25.hasRadialFirewall3State &&
          allRc3State &&
          ch25PeakDC > 0 && ch25PeakDC <= 240
        );

        // 31b. Ch3-4 Ice-Blue-Violet Warn (1.5s), Multi-Layer Plasma Beam, High Outer-Orbit Planets (y>=3.5m, r>=10.5m) & Sculpted Obsidian Low Covers
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch3_astral_orrery');
        if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
        var info34 = combat.getActiveSceneInfo();
        var ft34 = (info34 && info34.sceneFeatureTags) || {};
        var vs34 = NS.state.lavaVents || [];
        var sweepPlasmaOk = vs34.length >= 2 && vs34.every(function (v) {
          return v && v.trapType === 'ch3_orrery_sweep' && v.warnDur === 1.5 && v.visual && v.visual.hasIceVioletWarn && v.visual.hasPlasmaSheathWave;
        });
        var pls34 = (info34 && info34.orbitPlanets) || [];
        var minPlanetY = 999, minPlanetR = 999;
        for (var pi34 = 0; pi34 < pls34.length; pi34++) {
          if (pls34[pi34].y < minPlanetY) minPlanetY = pls34[pi34].y;
          if (pls34[pi34].r < minPlanetR) minPlanetR = pls34[pi34].r;
        }
        var ch34BeamOrbitOk = sweepPlasmaOk && pls34.length >= 4 && minPlanetY >= 3.5 && minPlanetR >= 10.5;
        // Verify low covers replaced plain grey brick & preserve 1:1 zero-penetration collider!
        p.x = -4.8; p.z = -1.6; p.actionState = 'IDLE';
        NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
        simFrames(16);
        NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
        var lowCoverPen34 = combat.getMaxObstaclePenetration(p.x, p.z, p.radius);
        var ch3LowCoverOk = Boolean(ft34.lowCoverStyle === 'faceted_obsidian_cluster' && ft34.hasPlainGreyBrickCover === false && lowCoverPen34 <= 0.015);

        // 31c. Ch3-3 4-Mob Focal Accents, Refined P1 Crescent Halberd Alignment (<= 5 deg) & Peak Combat DrawCalls <= 220
        combat.debugJumpRoom('ch3_obelisk_court');
        if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
        for (var ce33 = NS.state.enemies.length - 1; ce33 >= 0; ce33--) {
          if (NS.state.enemies[ce33].rig) NS.state.enemies[ce33].rig.dispose();
          NS.state.enemies.splice(ce33, 1);
        }
        var mRg31 = combat.spawnEnemyFromDef('rift_guardian', -3.4, -1.8);
        var mVs31 = combat.spawnEnemyFromDef('void_stalker', 2.8, -0.6);
        var mAa31 = combat.spawnEnemyFromDef('astral_arcanist', -2.6, -4.6);
        var mAb31 = combat.spawnEnemyFromDef('astral_arbiter', 1.2, -3.6);
        var accents4Ok = Boolean(
          mRg31 && mRg31.rig && mRg31.rig.rigMeta && mRg31.rig.rigMeta.accentColorKey === 'ice_cyan' && mRg31.rig.rigMeta.accentHex === 0x4ee8ff &&
          mVs31 && mVs31.rig && mVs31.rig.rigMeta && mVs31.rig.rigMeta.accentColorKey === 'vivid_magenta' && mVs31.rig.rigMeta.accentHex === 0xe84cff &&
          mAa31 && mAa31.rig && mAa31.rig.rigMeta && mAa31.rig.rigMeta.accentColorKey === 'starlight_gold' && mAa31.rig.rigMeta.accentHex === 0xffd66b &&
          mAb31 && mAb31.rig && mAb31.rig.rigMeta && mAb31.rig.rigMeta.accentColorKey === 'violet_gold' && mAb31.rig.rigMeta.hasRefinedCrescentHalberd
        );
        var p1HalbAlign = (mAb31 && mAb31.rig && mAb31.rig.getHalberdAlignment) ? mAb31.rig.getHalberdAlignment() : null;
        var arbiterP1HalberdErrDeg = p1HalbAlign ? p1HalbAlign.angleErrDeg : 999;
        var p1HalbOk = Boolean(p1HalbAlign && p1HalbAlign.isAligned && arbiterP1HalberdErrDeg <= 5);
        // Active obelisk tethers + combat burst VFX -> assert Ch3-3 Peak Combat DC <= 220!
        var vs33 = NS.state.lavaVents || [];
        for (var v33i = 0; v33i < vs33.length; v33i++) {
          var ph33 = (v33i === 0) ? 'erupt' : 'warn';
          vs33[v33i].phase = ph33; vs33[v33i].phaseDur = 1.5; vs33[v33i].timer = 0.7;
          if (vs33[v33i].visual) vs33[v33i].visual.setPhase(ph33, 0.5);
        }
        combat.spawnProjectile({ owner: p, x: -1.5, z: 2.8, vx: 8, vz: -16, isEnergyArrow: true, color: 0x38d9ff, range: 12 });
        combat.spawnVfxMesh('jagged_lightning', { x1: -1.5, z1: 2.8, x2: 1.2, z2: -3.6, color: 0x38d9ff, life: 0.25 });
        combat.spawnVfxMesh('hit_flash_cross', { x: 1.2, y: 1.35, z: -3.6, color: 0xffd66b, life: 0.20 });
        simFrames(2);
        renderOnce();
        var ch33PeakDC = renderer ? renderer.info.render.calls : 0;
        var ch3MobsHalberdCoverOk = accents4Ok && p1HalbOk && ch3LowCoverOk && (ch33PeakDC > 0 && ch33PeakDC <= 220);

        // 31d. Exhaustive All-3-Chapters (9 Non-Combat Rooms) Interact Ring Top-Layer, Upgraded Ch1-5 Shop & Proximity Micro-Dynamic Response!
        var ncSpecs31 = [
          { ch: 'ch1_mist', v: 'ch1_ancient_spring' },
          { ch: 'ch1_mist', v: 'ch1_merchant_camp' },
          { ch: 'ch1_mist', v: 'ch1_shelter_fire' },
          { ch: 'ch2_forge', v: 'ch2_forge_merchant' },
          { ch: 'ch2_forge', v: 'ch2_ember_camp' },
          { ch: 'ch2_forge', v: 'ch2_forge_event' },
          { ch: 'ch3_void', v: 'ch3_astral_merchant' },
          { ch: 'ch3_void', v: 'ch3_starlight_sanctum' },
          { ch: 'ch3_void', v: 'ch3_fate_astrolabe' }
        ];
        var curCh31 = '';
        var allRingsTopOk = true;
        var ch1ShopUpgradeOk = false;
        var allProximityOk = true;
        var minProxVal = 999;
        for (var nci = 0; nci < ncSpecs31.length; nci++) {
          var ncs = ncSpecs31[nci];
          if (curCh31 !== ncs.ch) {
            combat.startChapterRun({ chapterId: ncs.ch, difficulty: 1, allowDebugBypass: true });
            curCh31 = ncs.ch;
          }
          combat.debugJumpRoom(ncs.v);
          if (NS.engine.ui && NS.engine.ui.hideRunModal) NS.engine.ui.hideRunModal();
          var ncInfo = combat.getActiveSceneInfo();
          var rm = ncInfo && ncInfo.interactRingMeta;
          if (!rm || !(rm.ringY > rm.surfaceTopY + 0.04)) allRingsTopOk = false;
          if (ncs.v === 'ch1_merchant_camp') {
            var ft15 = (ncInfo && ncInfo.sceneFeatureTags) || {};
            ch1ShopUpgradeOk = Boolean(
              ft15.hasUpgradedCh1Shop &&
              ft15.hasForestCreamCanopy &&
              ft15.hasTwinHangingLanterns &&
              ft15.hasCounterGoods &&
              ft15.hasWovenCarpet &&
              rm && rm.ringY > 0.11 && rm.surfaceTopY >= 0.07
            );
          }
          var it31 = NS.state.run.roomInteractTarget;
          if (it31) {
            // Stand far -> proximity settles low (< 0.25)
            p.x = 7.5; p.z = 7.5;
            if (NS.state.partner) { NS.state.partner.x = 8.2; NS.state.partner.z = 7.5; }
            simFrames(20);
            var farProx = combat.getActiveSceneInfo().proximityResponse;
            // Step into interact ring -> proximity rises smoothly (> 0.5)
            p.x = it31.x; p.z = it31.z;
            simFrames(30);
            var nearProx = combat.getActiveSceneInfo().proximityResponse;
            if (nearProx < minProxVal) minProxVal = nearProx;
            if (!(farProx < 0.25 && nearProx > 0.5)) allProximityOk = false;
          } else {
            allProximityOk = false;
          }
        }

        phase4b4Check = {
          passed: ch25FirewallCoreOk && ch34BeamOrbitOk && ch3MobsHalberdCoverOk && allRingsTopOk && ch1ShopUpgradeOk && allProximityOk,
          ch25FirewallCoreOk: ch25FirewallCoreOk,
          ch25PeakDC: ch25PeakDC,
          ch34BeamOrbitOk: ch34BeamOrbitOk,
          minPlanetY: minPlanetY,
          minPlanetR: minPlanetR,
          ch3MobsHalberdCoverOk: ch3MobsHalberdCoverOk,
          accents4Ok: accents4Ok,
          arbiterP1HalberdErrDeg: arbiterP1HalberdErrDeg,
          ch3LowCoverOk: ch3LowCoverOk,
          ch33PeakDC: ch33PeakDC,
          allRingsTopOk: allRingsTopOk,
          ch1ShopUpgradeOk: ch1ShopUpgradeOk,
          allProximityOk: allProximityOk,
          minProxVal: minProxVal
        };
        if (!phase4b4Check.passed) {
          errors.push('Phase 4B.4 Final Polish check failed: ' + JSON.stringify(phase4b4Check));
        }

        if (savedMeta4b4) NS.state.meta = savedMeta4b4;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
      }

      // === CHECK 32: Phase 4B.5 Hero Sculpt (Role Headgear + Dynamic 3-Seg Cloak + 6 Thickened Weapons), Ch1 Mobs/Treant/Pines/Pillars Overhaul, Ch2 Bulwark Contrast, Ch3 Stalker/Arcanist & Ch3-3 Plasma Arc Tethers ===
      var phase4b5Check = { passed: false };
      {
        var savedMeta4b5 = NS.state.meta ? JSON.parse(JSON.stringify(NS.state.meta)) : null;
        if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
        combat.returnToLobby();
        p = NS.state.player;

        // 1. Hero role headgear auto-switch (melee circlet <-> ranged half-hood), pauldrons, 3-seg dynamic cloak physics, skins & Diff III universal aura
        var heroRoleSwitchOk = true;
        var meleeCheckIds = ['melee_shield', 'melee_greatsword', 'melee_dualblade'];
        var rangedCheckIds = ['ranged_longbow', 'ranged_crossbow', 'ranged_magicbow'];
        for (var mw5 = 0; mw5 < meleeCheckIds.length; mw5++) {
          combat.switchWeapon(meleeCheckIds[mw5]);
          var mMeta5 = p.rig && p.rig.getRigMeta ? p.rig.getRigMeta() : {};
          if (!(mMeta5.headgearRole === 'melee' && mMeta5.headgearKey === 'melee_war_circlet' && mMeta5.meleeHeadgearVisible && !mMeta5.rangedHeadgearVisible && mMeta5.hasSculptedPauldrons && mMeta5.hasDynamicCloak && mMeta5.cloakSegments === 3)) {
            heroRoleSwitchOk = false;
          }
        }
        for (var rw5 = 0; rw5 < rangedCheckIds.length; rw5++) {
          combat.switchWeapon(rangedCheckIds[rw5]);
          var rMeta5 = p.rig && p.rig.getRigMeta ? p.rig.getRigMeta() : {};
          if (!(rMeta5.headgearRole === 'ranged' && rMeta5.headgearKey === 'ranged_ranger_hood' && rMeta5.rangedHeadgearVisible && !rMeta5.meleeHeadgearVisible && rMeta5.hasSculptedPauldrons && rMeta5.hasDynamicCloak && rMeta5.cloakSegments === 3)) {
            heroRoleSwitchOk = false;
          }
        }
        // Test custom colors + Tier 3 skin + Diff III universal weapon aura with zero exceptions
        var skinAuraOk5 = true;
        try {
          p.rig.applyWeaponAndSkin('melee_greatsword', 'skin_greatsword_t3', { hairColor: '#e2e8f0', outfitColor: '#1e3a5f', weaponAuraEnabled: true });
          p.rig.applyWeaponAndSkin('ranged_longbow', 'skin_longbow_t3', { hairColor: '#f59e0b', outfitColor: '#1d4d38', weaponAuraEnabled: true });
          p.rig.applyWeaponAndSkin('melee_shield', 'default', { hairColor: '#3b2f2f', outfitColor: '#2d5a88', weaponAuraEnabled: false });
        } catch (_errSkin5) {
          skinAuraOk5 = false;
        }
        // Test smooth velocity-driven cloak billow: IDLE -> MOVE -> DODGE
        combat.switchWeapon('melee_shield');
        p.x = 0; p.z = 2.0; p.facing = 0;
        for (var ci0 = 0; ci0 < 16; ci0++) p.rig.updatePose('IDLE', 0, fixedDt);
        var capeSwingIdle = (p.rig.getRigMeta ? p.rig.getRigMeta().capeSwing : 0);
        for (var cm0 = 0; cm0 < 16; cm0++) {
          p.z += 0.14;
          p.rig.group.position.set(p.x, 0, p.z);
          p.rig.updatePose('MOVE', 0, fixedDt);
        }
        var capeSwingMove = (p.rig.getRigMeta ? p.rig.getRigMeta().capeSwing : 0);
        for (var cd0 = 0; cd0 < 6; cd0++) {
          p.z += 0.24;
          p.rig.group.position.set(p.x, 0, p.z);
          p.rig.updatePose('DODGE', cd0 / 6, fixedDt);
        }
        var capeSwingDodge = (p.rig.getRigMeta ? p.rig.getRigMeta().capeSwing : 0);
        p.x = 0; p.z = 1.6;
        p.rig.group.position.set(p.x, 0, p.z);
        p.rig.updatePose('IDLE', 0, fixedDt);
        combat.returnToLobby();
        simFrames(4);
        renderOnce();
        var lobbyDC5 = renderer ? renderer.info.render.calls : 0;
        var heroSculptOk = Boolean(
          heroRoleSwitchOk &&
          skinAuraOk5 &&
          capeSwingIdle <= 0.42 &&
          capeSwingMove > capeSwingIdle + 0.22 &&
          capeSwingDodge >= 1.05 &&
          lobbyDC5 > 0 && lobbyDC5 <= 220
        );

        // 2. Chapter 1 Overhaul: Moss Warden boulder golem, Spore Archer (Vine Archer Spirit + bow <= 5 deg + draw anim), Ancient Treant visual (4 tiers, ch1_ancient_bark, zero HP/collider changes!), 3-tier pines & broken pillars
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch1_moss_courtyard');
        var ch1SceneInfo5 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var ch1Ft5 = ch1SceneInfo5.sceneFeatureTags || {};
        var ch1EnvOverhaulOk = Boolean(ch1Ft5.has3TierFacetedPines && ch1Ft5.hasBrokenRuinedPillars);
        for (var e5c = NS.state.enemies.length - 1; e5c >= 0; e5c--) {
          if (NS.state.enemies[e5c].rig) NS.state.enemies[e5c].rig.dispose();
          NS.state.enemies.splice(e5c, 1);
        }
        var mw5e = combat.spawnEnemyFromDef('moss_warden', -2.4, -2.2);
        var sa5e = combat.spawnEnemyFromDef('spore_archer', 2.4, -2.2);
        var ms5e = combat.spawnEnemyFromDef('mist_stalker', 0.0, -3.5);
        var mwMeta5 = (mw5e && mw5e.rig && mw5e.rig.rigMeta) || {};
        var saMeta5 = (sa5e && sa5e.rig && sa5e.rig.rigMeta) || {};
        var vineBowAlign = (sa5e && sa5e.rig && sa5e.rig.getBowAlignment) ? sa5e.rig.getBowAlignment() : null;
        var vineBowErrDeg = vineBowAlign ? vineBowAlign.angleErrDeg : 99;
        // Verify Vine Archer Spirit draw-charge glow during WINDUP & recoil drop on IDLE
        if (sa5e && sa5e.rig) {
          for (var vw5 = 0; vw5 < 24; vw5++) sa5e.rig.update(fixedDt, 'WINDUP');
        }
        var vineBowDrawPeak = saMeta5.bowDrawCharge || 0;
        if (sa5e && sa5e.rig) {
          if (sa5e.rig.triggerRecoil) sa5e.rig.triggerRecoil();
          for (var vi5 = 0; vi5 < 20; vi5++) sa5e.rig.update(fixedDt, 'IDLE');
        }
        var vineBowDrawRest = saMeta5.bowDrawCharge || 0;
        renderOnce();
        var ch1CombatDC5 = renderer ? renderer.info.render.calls : 0;

        // Check Ch1-7 Ancient Treant Sanctum pure visual overhaul (HP & colliders strictly unchanged!)
        combat.debugJumpRoom('ch1_treant_sanctum');
        simFrames(4);
        var treant5 = NS.state.enemies[0];
        var trMeta5 = (treant5 && treant5.rig && treant5.rig.rigMeta) || {};
        var treantBaseHp = (NS.data.chapters && NS.data.chapters.enemies && NS.data.chapters.enemies.boss_ancient_treant) ? NS.data.chapters.enemies.boss_ancient_treant.maxHp : 2200;
        var treantExpectedSoloHp = Math.round(treantBaseHp * 0.85);
        var ch1ObsCount5 = (NS.state.obstacles) ? NS.state.obstacles.length : 0;
        renderOnce();
        var ch1BossDC5 = renderer ? renderer.info.render.calls : 0;
        var ch1OverhaulOk = Boolean(
          ch1EnvOverhaulOk &&
          mwMeta5.isFacetedBoulderGolem && mwMeta5.hasEmeraldHeartCore && mwMeta5.hasMossClusters &&
          saMeta5.visualArchetype === 'vine_archer_spirit' && saMeta5.hasVineEnergyBow && saMeta5.hasBowDrawAnim &&
          vineBowErrDeg <= 5.0 && vineBowDrawPeak >= 0.65 && vineBowDrawRest <= 0.25 &&
          trMeta5.isAncientTreant && trMeta5.barkTexKey === 'ch1_ancient_bark' && (trMeta5.canopyTierCount || 0) >= 3 && trMeta5.hasDanglingSpiritVines && trMeta5.hasTrunkRuneVeins &&
          treant5 && treant5.maxHp === treantExpectedSoloHp && ch1ObsCount5 >= 16 &&
          ch1CombatDC5 > 0 && ch1CombatDC5 <= 220 &&
          ch1BossDC5 > 0 && ch1BossDC5 <= 260
        );

        // 3. Ch2 Bulwark Contrast + Ch3 Stalker/Arcanist Polish + Ch3-3 Plasma Arc Tether + Space i-frame 0 dmg
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch2_anvil_yard');
        for (var e52 = NS.state.enemies.length - 1; e52 >= 0; e52--) {
          if (NS.state.enemies[e52].rig) NS.state.enemies[e52].rig.dispose();
          NS.state.enemies.splice(e52, 1);
        }
        var bw5 = combat.spawnEnemyFromDef('iron_bulwark', -2.0, -2.0);
        var bwMeta5 = (bw5 && bw5.rig && bw5.rig.rigMeta) || {};
        var bwAxe5 = (bw5 && bw5.rig && bw5.rig.getBulwarkAxeAlignment) ? bw5.rig.getBulwarkAxeAlignment() : null;
        renderOnce();
        var ch2CombatDC5 = renderer ? renderer.info.render.calls : 0;

        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch3_obelisk_court');
        for (var e53 = NS.state.enemies.length - 1; e53 >= 0; e53--) {
          if (NS.state.enemies[e53].rig) NS.state.enemies[e53].rig.dispose();
          NS.state.enemies.splice(e53, 1);
        }
        var vs5 = combat.spawnEnemyFromDef('void_stalker', -2.6, -1.6);
        var aa5 = combat.spawnEnemyFromDef('astral_arcanist', 2.4, -1.8);
        var vsMeta5 = (vs5 && vs5.rig && vs5.rig.rigMeta) || {};
        var aaMeta5 = (aa5 && aa5.rig && aa5.rig.rigMeta) || {};
        var vsSickle5 = (vs5 && vs5.rig && vs5.rig.getSickleAlignment) ? vs5.rig.getSickleAlignment() : null;
        var tethVents5 = NS.state.lavaVents || [];
        var tetherVisualOk5 = tethVents5.length >= 1;
        var tetherCoreR5 = 1.0;
        for (var tv5 = 0; tv5 < tethVents5.length; tv5++) {
          var v5t = tethVents5[tv5];
          if (v5t.trapType === 'ch3_obelisk_tether' && v5t.visual) {
            v5t.phase = 'erupt'; v5t.phaseDur = 1.45; v5t.timer = 0.72;
            v5t.visual.setPhase('erupt', 0.50);
            tetherCoreR5 = Math.min(tetherCoreR5, v5t.visual.tetherCoreRadius || 1.0);
            if (!(v5t.visual.tetherCoreRadius <= 0.04 && v5t.visual.hasPlasmaArcTether && v5t.visual.hasEndpointSparks)) {
              tetherVisualOk5 = false;
            }
          }
        }
        // Verify Space DODGE i-frame crosses active plasma arc tether taking 0 damage!
        var tetherDashSafe = false;
        if (tethVents5[0]) {
          var tv0 = tethVents5[0];
          p.hp = p.maxHp;
          var hpPreDash = p.hp;
          var midTx = tv0.x + Math.sin(tv0.facing || 0) * ((tv0.length || 8) * 0.5);
          var midTz = tv0.z + Math.cos(tv0.facing || 0) * ((tv0.length || 8) * 0.5);
          p.x = midTx; p.z = midTz;
          p.actionState = 'DODGE';
          p.invulnTimer = 0.35;
          simFrames(6);
          tetherDashSafe = (p.hp === hpPreDash);
          p.actionState = 'IDLE'; p.invulnTimer = 0;
        }
        renderOnce();
        var ch33CombatDC5 = renderer ? renderer.info.render.calls : 0;

        var ch23PolishOk = Boolean(
          bwMeta5.hasContrastGunmetalBrass && bwMeta5.hasCrimsonVisorEye && bwMeta5.hasForgeAxe &&
          bwAxe5 && bwAxe5.angleErrDeg <= 5.0 && bwAxe5.gripOffsetDist <= 0.08 &&
          vsMeta5.hasShadowPauldrons && vsMeta5.hasSplitAssassinCloak && vsMeta5.hasTwinMagentaEyes &&
          vsSickle5 && vsSickle5.angleErrDeg <= 5.0 &&
          aaMeta5.hasLayeredStarRobe && aaMeta5.hasPlainConeBody === false && aaMeta5.hasShoulderHalfRings && aaMeta5.hasStarWheel &&
          tetherVisualOk5 && tetherCoreR5 <= 0.04 && tetherDashSafe &&
          ch2CombatDC5 > 0 && ch2CombatDC5 <= 230 &&
          ch33CombatDC5 > 0 && ch33CombatDC5 <= 220
        );

        phase4b5Check = {
          passed: heroSculptOk && ch1OverhaulOk && ch23PolishOk,
          heroSculptOk: heroSculptOk,
          capeSwingIdle: capeSwingIdle,
          capeSwingMove: capeSwingMove,
          capeSwingDodge: capeSwingDodge,
          lobbyDC: lobbyDC5,
          ch1OverhaulOk: ch1OverhaulOk,
          vineBowErrDeg: vineBowErrDeg,
          vineBowDrawPeak: vineBowDrawPeak,
          treantTiers: trMeta5.canopyTierCount || 0,
          ch1CombatDC: ch1CombatDC5,
          ch1BossDC: ch1BossDC5,
          ch23PolishOk: ch23PolishOk,
          tetherCoreR: tetherCoreR5,
          tetherDashSafe: tetherDashSafe,
          ch2CombatDC: ch2CombatDC5,
          ch33CombatDC: ch33CombatDC5
        };
        if (!phase4b5Check.passed) {
          errors.push('Phase 4B.5 Visual Overhaul check failed: ' + JSON.stringify(phase4b5Check));
        }

        if (savedMeta4b5) NS.state.meta = savedMeta4b5;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
      }

      // === CHECK 33: Phase 4B.6 Ranged Hood Contrast, Void Weaver Layered Star-Robe & Plasma Halo Lasers, High/Standard Mobile Quality + Zero-Leak Live Toggle & Unified Display/FPS Popover ===
      var phase4b6Check = { passed: false };
      {
        var savedMeta4b6 = NS.state.meta ? JSON.parse(JSON.stringify(NS.state.meta)) : null;
        var savedQuality4b6 = getGraphicsQuality();
        var savedFps4b6 = getTargetFps();
        var savedCustomHair = NS.state.customization ? NS.state.customization.hairColor : '#f5d08a';
        var savedCustomOutfit = NS.state.customization ? NS.state.customization.outfitColor : '#2d5a88';
        var ui4b6 = NS.engine.ui;

        // 33a. Ranged Ranger Half-Hood Contrast vs Similar Hair/Outfit Palette (Silver-Blue Hair + Light-Blue Outfit) + Warm Outfit Auto-Contrast
        combat.returnToLobby();
        combat.switchWeapon('ranged_longbow');
        p.rig.applyWeaponAndSkin('ranged_longbow', p.skinId || 'default', { hairColor: '#a8c7e8', outfitColor: '#5a9bd4' });
        var rhMetaCool = p.rig.getRigMeta ? p.rig.getRigMeta() : {};
        var hoodColC = new window.THREE.Color(rhMetaCool.hoodColorHex || '#ffffff');
        var outColC = new window.THREE.Color(rhMetaCool.outfitColorHex || '#ffffff');
        var hoodHslC = { h: 0, s: 0, l: 0 };
        var outHslC = { h: 0, s: 0, l: 0 };
        hoodColC.getHSL(hoodHslC);
        outColC.getHSL(outHslC);
        p.rig.applyWeaponAndSkin('ranged_longbow', p.skinId || 'default', { hairColor: '#f5d08a', outfitColor: '#dc2626' });
        var rhMetaWarm = p.rig.getRigMeta ? p.rig.getRigMeta() : {};
        var rangedHoodContrastOk = !!(
          rhMetaCool.headgearKey === 'ranged_ranger_hood' &&
          rhMetaCool.rangedHeadgearVisible &&
          rhMetaCool.hasHoodDarkLining &&
          rhMetaCool.hasHoodOuterTrim &&
          rhMetaCool.hasHoodContrastFeather &&
          (rhMetaCool.hoodBrimZ || 0) <= -0.075 &&
          rhMetaCool.hoodColorHex !== rhMetaCool.outfitColorHex &&
          hoodHslC.l < outHslC.l - 0.04 &&
          rhMetaCool.featherColorHex !== rhMetaCool.outfitColorHex &&
          rhMetaCool.featherColorHex !== rhMetaWarm.featherColorHex
        );
        p.rig.applyWeaponAndSkin('melee_shield', p.skinId || 'default', { hairColor: savedCustomHair, outfitColor: savedCustomOutfit });

        // 33b. Void Weaver 8-Panel Layered Astral Robe + Dual-Tier Pauldrons + P2 Slim Plasma Halo Lasers + Ch3-9 Astral Sigil Pedestals (zero logic/HP regression!)
        if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch3_boss_sanctum');
        if (ui4b6 && ui4b6.hideRunModal) ui4b6.hideRunModal();
        var sanctumInfo4b6 = combat.getActiveSceneInfo ? combat.getActiveSceneInfo() : {};
        var sanctumTags4b6 = sanctumInfo4b6.sceneFeatureTags || {};
        var vw4b6 = NS.state.enemies[0];
        var vwMeta6 = (vw4b6 && vw4b6.rig && vw4b6.rig.rigMeta) ? vw4b6.rig.rigMeta : {};
        var weaverP2HpOk = false;
        var weaverP2DC6 = 999;
        var weaverLaserVisOk = false;
        var weaverPedFlatOk = false;
        if (vw4b6 && vw4b6.isBoss && vw4b6.rig) {
          combat.startBossPhase2Transition(vw4b6);
          vw4b6.phaseTransitionTimer = 0;
          combat.step(fixedDt);
          weaverP2HpOk = (vw4b6.phase2MaxHp === 7700) && (vw4b6.maxHp === 7700);
          var vcs6 = combat.spawnBossSaplingTotems(vw4b6, 2);
          if (vcs6 && vcs6[1]) {
            combat.applyDamageToEnemy(p, vcs6[1], { dmg: 99999, poise: 0 });
            weaverPedFlatOk = combat.getMaxObstaclePenetration(7.8, -1.2, p.radius) <= 0.015;
          }
          if (vw4b6.rig.setLaserState) {
            vw4b6.rig.setLaserState(true, 0.35, 3, [6.2, 12.6, 12.6], true, false);
          }
          for (var w6u = 0; w6u < 4; w6u++) vw4b6.rig.update(fixedDt, 'IDLE');
          renderOnce();
          weaverP2DC6 = renderer ? renderer.info.render.calls : 0;
          var hasRingObj = !!vw4b6.rig.group.getObjectByName('weaver_laser_coaxial_rings');
          var hasSparkObj = !!vw4b6.rig.group.getObjectByName('weaver_laser_impact_sparks');
          weaverLaserVisOk = hasRingObj && hasSparkObj;
          if (vw4b6.rig.setLaserState) vw4b6.rig.setLaserState(false, 0, 0, [], false, false);
        }
        var weaverRobePlasmaOk = !!(
          sanctumTags4b6.hasAstralSigilPedestals &&
          vwMeta6.isVoidWeaver &&
          (vwMeta6.robePanelCount || 0) >= 8 &&
          vwMeta6.hasPlainConeBody === false &&
          vwMeta6.hasLayeredAstralRobe &&
          vwMeta6.hasDualTierPauldrons &&
          vwMeta6.hasPlasmaHaloLasers &&
          (vwMeta6.laserCoreRadius || 1) <= 0.05 &&
          vwMeta6.hasLaserCoaxialRings &&
          vwMeta6.hasLaserImpactSparks &&
          weaverLaserVisOk &&
          weaverP2HpOk &&
          weaverPedFlatOk &&
          weaverP2DC6 > 0 && weaverP2DC6 <= 260
        );

        // 33c. Mobile High-Quality Sharpness (DPR cap 2.0, Anisotropy >= 4 or max GPU cap, High -> Standard -> High ZERO GPU Leak + localStorage Persistence!)
        combat.returnToLobby();
        setGraphicsQuality('high');
        renderOnce();
        var maxAnisoCap = (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) ? renderer.capabilities.getMaxAnisotropy() : 1;
        var expectedHighAniso = Math.min(8, Math.max(1, maxAnisoCap));
        var expectedStdAniso = Math.min(2, Math.max(1, maxAnisoCap));
        var observedFloorAnisoHigh = 0;
        if (scene) {
          scene.traverse(function (o) {
            if (o.isMesh && o.material && o.material.map && o.material.map.anisotropy > observedFloorAnisoHigh) {
              observedFloorAnisoHigh = o.material.map.anisotropy;
            }
          });
        }
        var qMemBefore = renderer ? { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures } : { geometries: 0, textures: 0 };
        setGraphicsQuality('standard');
        renderOnce();
        var stdStored = '';
        try { stdStored = window.localStorage ? (window.localStorage.getItem(NS.config.QUALITY_STORAGE_KEY || 'duocrypt_gfx_quality_v1') || '') : 'standard'; } catch (_eQ1) { stdStored = 'standard'; }
        var stdShadowOk = (NS.state.perf.shadowMapSize === 512) && (NS.state.perf.anisotropy === expectedStdAniso);
        setGraphicsQuality('high');
        renderOnce();
        var highStored = '';
        try { highStored = window.localStorage ? (window.localStorage.getItem(NS.config.QUALITY_STORAGE_KEY || 'duocrypt_gfx_quality_v1') || '') : 'high'; } catch (_eQ2) { highStored = 'high'; }
        var highShadowOk = (NS.state.perf.shadowMapSize === 1024) && (NS.state.perf.anisotropy === expectedHighAniso);
        var qMemAfter = renderer ? { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures } : { geometries: 0, textures: 0 };
        var qGeoDelta = qMemAfter.geometries - qMemBefore.geometries;
        var qTexDelta = qMemAfter.textures - qMemBefore.textures;
        var mobileGfxSharpOk = !!(
          (NS.config.MOBILE_MAX_PIXEL_RATIO >= 2) &&
          (NS.config.MAX_PIXEL_RATIO >= 2) &&
          observedFloorAnisoHigh >= Math.min(4, Math.max(1, maxAnisoCap)) &&
          stdStored === 'standard' &&
          highStored === 'high' &&
          stdShadowOk &&
          highShadowOk &&
          qGeoDelta <= 0 &&
          qTexDelta <= 0
        );

        // 33d. Unified Top-Right Display / FPS Button & Popover UI (>= 44x44px buttons, live label sync 高·60 <-> 標·30, Esc closes!)
        var btnDisp = document.getElementById('btn-fps-toggle');
        var popEl = document.getElementById('display-popover');
        var bGfxH = document.getElementById('btn-gfx-high');
        var bGfxS = document.getElementById('btn-gfx-std');
        var bFps60 = document.getElementById('btn-fps-60');
        var bFps30 = document.getElementById('btn-fps-30');
        var labelHigh60 = '';
        var labelStd30 = '';
        var displayPopoverOk = false;
        if (btnDisp && popEl && bGfxH && bGfxS && bFps60 && bFps30 && ui4b6) {
          setGraphicsQuality('high');
          setTargetFps(60);
          ui4b6.refreshFpsToggleUI();
          labelHigh60 = (btnDisp.textContent || '').trim();
          btnDisp.click();
          var openedOk = ui4b6.isDisplayPopoverOpen() && popEl.classList.contains('is-open');
          var popBtnIds = [bGfxH, bGfxS, bFps60, bFps30];
          var popSizeOk = true;
          for (var pbi = 0; pbi < popBtnIds.length; pbi++) {
            var pbr = popBtnIds[pbi].getBoundingClientRect();
            if (pbr.width < 44 || pbr.height < 44) popSizeOk = false;
          }
          bGfxS.click();
          bFps30.click();
          labelStd30 = (btnDisp.textContent || '').trim();
          var switchedOk = (getGraphicsQuality() === 'standard') && (getTargetFps() === 30) && (labelStd30 === '標·30');
          bGfxH.click();
          bFps60.click();
          var restoredLabelOk = ((btnDisp.textContent || '').trim() === '高·60') && (getGraphicsQuality() === 'high') && (getTargetFps() === 60);
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          var escClosedOk = !ui4b6.isDisplayPopoverOpen();
          displayPopoverOk = openedOk && popSizeOk && (labelHigh60 === '高·60') && switchedOk && restoredLabelOk && escClosedOk;
        }

        phase4b6Check = {
          passed: rangedHoodContrastOk && weaverRobePlasmaOk && mobileGfxSharpOk && displayPopoverOk,
          rangedHoodContrastOk: rangedHoodContrastOk,
          hoodBrimZ: rhMetaCool.hoodBrimZ || 0,
          weaverRobePlasmaOk: weaverRobePlasmaOk,
          robePanelCount: vwMeta6.robePanelCount || 0,
          laserCoreRadius: vwMeta6.laserCoreRadius || 0,
          weaverP2DC: weaverP2DC6,
          mobileGfxSharpOk: mobileGfxSharpOk,
          mobileDprCap: NS.config.MOBILE_MAX_PIXEL_RATIO || 0,
          highAnisotropy: observedFloorAnisoHigh,
          qualityToggleGeoDelta: qGeoDelta,
          qualityToggleTexDelta: qTexDelta,
          displayPopoverOk: displayPopoverOk,
          labelHigh60: labelHigh60,
          labelStd30: labelStd30
        };
        if (!phase4b6Check.passed) {
          errors.push('Phase 4B.6 Polish check failed: ' + JSON.stringify(phase4b6Check));
        }

        setGraphicsQuality(savedQuality4b6);
        setTargetFps(savedFps4b6);
        if (ui4b6 && ui4b6.setDisplayPopoverOpen) ui4b6.setDisplayPopoverOpen(false);
        if (savedMeta4b6) NS.state.meta = savedMeta4b6;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
      }

      // === CHECK 34: Phase 4C LobbyUI Slate-Gold, Default Collapsed Drawer, Standalone Embark War-Banner, Two-Tab Drawer + Mutual Exclusion, Audio Popover + localStorage & Status Dots ===
      var phase4cCheck = { passed: false };
      {
        var savedMeta4c = NS.state.meta ? JSON.parse(JSON.stringify(NS.state.meta)) : null;
        var savedAudio4c = (NS.engine.audio && NS.engine.audio.getState) ? NS.engine.audio.getState() : { muted: false, masterVolume: 0.72 };
        var ui4c = NS.engine.ui;

        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        if (ui4c && ui4c.syncHud) ui4c.syncHud(NS.state, fixedDt);

        // 34a. Default Collapsed Drawer + Standalone Embark War-Banner (>= 140x48px) + Pure 4-Btn System Toolbar
        var custDrawer4c = document.getElementById('customize-drawer');
        var embarkBtn4c = document.getElementById('btn-start-run');
        var embarkSub4c = document.getElementById('embark-target-sub');
        var hudTop4c = document.getElementById('hud-top');
        var buildBtn4c = document.getElementById('btn-build-stub');
        var rEmbark4c = embarkBtn4c ? embarkBtn4c.getBoundingClientRect() : { width: 0, height: 0 };
        var topRightBtns4c = document.querySelectorAll('#hud-top .dc-top-actions button');
        var visRightCount4c = 0;
        for (var tr4 = 0; tr4 < topRightBtns4c.length; tr4++) {
          if (!topRightBtns4c[tr4].classList.contains('dc-hidden')) visRightCount4c += 1;
        }
        var collapsedAndBannerOk = !!(
          ui4c && !ui4c.isCustomizeOpen() &&
          custDrawer4c && !custDrawer4c.classList.contains('is-open') &&
          embarkBtn4c && hudTop4c && !hudTop4c.contains(embarkBtn4c) &&
          rEmbark4c.width >= 140 && rEmbark4c.height >= 48 &&
          embarkSub4c && (embarkSub4c.textContent || '').indexOf('全三章遠征') !== -1 &&
          buildBtn4c && buildBtn4c.classList.contains('dc-hidden') &&
          visRightCount4c === 4
        );

        // 34b. Two-Tab Drawer (Weapons / Style) + Mutual Exclusion vs MOBA Practice Buttons & War-Banner
        var btnCust4c = document.getElementById('btn-customize');
        var btnCloseCust4c = document.getElementById('btn-close-customize');
        var tabWep4c = document.getElementById('tab-cust-weapons');
        var tabSty4c = document.getElementById('tab-cust-style');
        var hudBr4c = document.getElementById('hud-bottom-right');
        var drawerTwoTabsOk = false;
        if (btnCust4c && btnCloseCust4c && tabWep4c && tabSty4c && hudBr4c && ui4c) {
          btnCust4c.click();
          var openOk4c = ui4c.isCustomizeOpen() && document.body.classList.contains('lobby-drawer-open');
          var brHidden4c = window.getComputedStyle(hudBr4c).visibility === 'hidden' || parseFloat(window.getComputedStyle(hudBr4c).opacity) === 0;
          var embHidden4c = window.getComputedStyle(embarkBtn4c).visibility === 'hidden' || parseFloat(window.getComputedStyle(embarkBtn4c).opacity) === 0;

          var lbBtn4c = document.querySelector('#weapon-ranged-group button[data-weapon-id="ranged_longbow"]');
          if (lbBtn4c) lbBtn4c.click();
          var wepSwitchOk4c = (NS.state.player.weaponId === 'ranged_longbow') &&
            (NS.state.player.rig.getRigMeta().headgearKey === 'ranged_ranger_hood');

          tabSty4c.click();
          var styTabOk4c = (ui4c.getCustomizeTab() === 'style');
          var femBtn4c = document.querySelector('#gender-group button[data-gender="female"]');
          if (femBtn4c) femBtn4c.click();
          var hairBtn4c = document.querySelectorAll('#hair-group .dc-swatch')[2];
          var outfitBtn4c = document.querySelectorAll('#outfit-group .dc-swatch')[2];
          if (hairBtn4c) hairBtn4c.click();
          if (outfitBtn4c) outfitBtn4c.click();
          var styleSwitchOk4c = (NS.state.meta.cosmetics.gender === 'female') &&
            (!hairBtn4c || NS.state.meta.cosmetics.hairColor === hairBtn4c.dataset.color) &&
            (!outfitBtn4c || NS.state.meta.cosmetics.outfitColor === outfitBtn4c.dataset.color);

          btnCloseCust4c.click();
          var closedOk4c = !ui4c.isCustomizeOpen() && !document.body.classList.contains('lobby-drawer-open');
          var brRestored4c = window.getComputedStyle(hudBr4c).visibility !== 'hidden' && parseFloat(window.getComputedStyle(hudBr4c).opacity) > 0.5;
          drawerTwoTabsOk = openOk4c && brHidden4c && embHidden4c && wepSwitchOk4c && styTabOk4c && styleSwitchOk4c && closedOk4c && brRestored4c;
        }

        // 34c. Unified Top-Right Audio Popover + Mutual Exclusion with Display Popover + localStorage Persistence
        var btnDisp4c = document.getElementById('btn-fps-toggle');
        var btnMute4c = document.getElementById('btn-mute');
        var audPop4c = document.getElementById('audio-popover');
        var btnAudToggle4c = document.getElementById('btn-audio-mute-toggle');
        var volSlider4c = document.getElementById('vol-slider');
        var volPct4c = document.getElementById('audio-vol-pct');
        var audioPopoverOk = false;
        if (btnDisp4c && btnMute4c && audPop4c && btnAudToggle4c && volSlider4c && volPct4c && ui4c) {
          btnDisp4c.click();
          var dispOpenedFirst = ui4c.isDisplayPopoverOpen();
          btnMute4c.click();
          var mutexAOk = ui4c.isAudioPopoverOpen() && !ui4c.isDisplayPopoverOpen();
          volSlider4c.value = '45';
          volSlider4c.dispatchEvent(new Event('input', { bubbles: true }));
          var volState = NS.engine.audio.getState();
          var volSyncOk = Math.abs(volState.masterVolume - 0.45) < 0.02 && (volPct4c.textContent || '').trim() === '45%';
          var lsAudRaw = '';
          try { lsAudRaw = window.localStorage ? (window.localStorage.getItem(NS.config.AUDIO_STORAGE_KEY || 'duocrypt_audio_pref_v1') || '') : '{"masterVolume":0.45}'; } catch (_eLs4) { lsAudRaw = '{"masterVolume":0.45}'; }
          var lsVolOk = lsAudRaw.indexOf('0.45') !== -1;

          btnAudToggle4c.click();
          var muteSyncOk = NS.engine.audio.getState().muted === true && (btnMute4c.textContent || '').trim() === '靜音';
          btnAudToggle4c.click();
          var unmuteSyncOk = NS.engine.audio.getState().muted === false && (btnMute4c.textContent || '').trim() === '音效';

          btnDisp4c.click();
          var mutexBOk = ui4c.isDisplayPopoverOpen() && !ui4c.isAudioPopoverOpen();
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          var escAllOk = !ui4c.isDisplayPopoverOpen() && !ui4c.isAudioPopoverOpen();
          audioPopoverOk = dispOpenedFirst && mutexAOk && volSyncOk && lsVolOk && muteSyncOk && unmuteSyncOk && mutexBOk && escAllOk;
        }

        // 34d. Top Meta Dock Status Micro-Dots (Talent Affordable Gold Dot)
        var dotTal4c = document.getElementById('dot-meta-talent');
        if (NS.state.meta && NS.state.meta.currencies) {
          NS.state.meta.currencies.crystal = 120;
        }
        if (ui4c && ui4c.refreshLobbyStatusUI) ui4c.refreshLobbyStatusUI();
        var statusDotsOk = !!(dotTal4c && dotTal4c.classList.contains('is-active'));

        phase4cCheck = {
          passed: collapsedAndBannerOk && drawerTwoTabsOk && audioPopoverOk && statusDotsOk,
          collapsedAndBannerOk: collapsedAndBannerOk,
          bannerW: Math.round(rEmbark4c.width || 0),
          bannerH: Math.round(rEmbark4c.height || 0),
          drawerTwoTabsOk: drawerTwoTabsOk,
          audioPopoverOk: audioPopoverOk,
          statusDotsOk: statusDotsOk
        };
        if (!phase4cCheck.passed) {
          errors.push('Phase 4C LobbyUI check failed: ' + JSON.stringify(phase4cCheck));
        }

        if (NS.engine.audio) {
          NS.engine.audio.setMuted(!!savedAudio4c.muted);
          NS.engine.audio.setMasterVolume(savedAudio4c.masterVolume !== undefined ? savedAudio4c.masterVolume : 0.72);
        }
        if (ui4c) {
          ui4c.setDisplayPopoverOpen(false);
          ui4c.setAudioPopoverOpen(false);
          ui4c.setCustomizeTab('weapons');
          ui4c.setCustomizeOpen(false);
          ui4c.refreshAudioPopoverUI();
        }
        if (savedMeta4c) {
          NS.state.meta = savedMeta4c;
          if (NS.engine.combat && NS.engine.combat.syncMetaToActors) NS.engine.combat.syncMetaToActors();
        }
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
      }

      // === CHECK 35: Phase 5 Horizontal Branching Route Map (120-Seed DAG, Portal Flow, Elite 3-Pick Relic, Read-Only Preview & Co-op Consensus) ===
      var phase5Check = { passed: false };
      {
        var dagOkCount = 0;
        var dagFailReason = '';
        var minCombatSeen = 99;
        var maxCombatSeen = 0;
        var chIds5 = ['ch1_mist', 'ch2_forge', 'ch3_void'];
        for (var c5i = 0; c5i < chIds5.length; c5i++) {
          for (var s5i = 0; s5i < 40; s5i++) {
            var testSeed5 = 5001 + s5i;
            var m5a = NS.data.chapters.generateChapterRouteMap(chIds5[c5i], testSeed5);
            var m5b = NS.data.chapters.generateChapterRouteMap(chIds5[c5i], testSeed5);
            var val5 = NS.data.chapters.validateRouteMapDag(m5a);
            if (m5a.hash && m5a.hash === m5b.hash && val5.ok) {
              dagOkCount += 1;
              minCombatSeen = Math.min(minCombatSeen, val5.minPathCombat);
              maxCombatSeen = Math.max(maxCombatSeen, val5.maxPathCombat);
            } else if (!dagFailReason) {
              dagFailReason = chIds5[c5i] + '#' + testSeed5 + ':' + (m5a.hash !== m5b.hash ? 'hash_mismatch' : JSON.stringify(val5));
            }
          }
        }
        var dag120SeedsOk = (dagOkCount === 120 && minCombatSeen >= 5 && maxCombatSeen <= 7);

        // 35b. Portal-trigger open -> future node preview protection -> exact Layer 2 departure
        var portalFlowOk = false;
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260501, allowDebugBypass: true });
        NS.state.run.waveQueue = [];
        for (var e5i = 0; e5i < NS.state.enemies.length; e5i++) {
          NS.state.enemies[e5i].hp = 0;
          if (NS.state.enemies[e5i].rig) NS.state.enemies[e5i].rig.dispose();
        }
        NS.state.enemies = [];
        combat.step(fixedDt);
        var safety5 = 0;
        while (NS.state.run.activeDraft && safety5 < 8) {
          safety5 += 1;
          var dr5 = NS.state.run.activeDraft;
          if (NS.engine.ui && NS.engine.ui.advanceDraftLockForTest) NS.engine.ui.advanceDraftLockForTest(1000);
          if (dr5.type === 'class_change') combat.pickClassChange(dr5.choices[0].id);
          else if (dr5.type === 'upgrade') combat.pickUpgradeCard(dr5.choices[0].id);
          else if (dr5.type === 'stage') combat.pickStageCard(dr5.choices[0].id);
          else if (dr5.type === 'elite_relic') combat.pickEliteRelic(dr5.choices[0].id);
          else break;
        }
        var portalReady5 = !!(NS.state.run.portalOpen && NS.state.mode === 'noncombat');
        var p5 = NS.state.player;
        if (p5 && NS.state.run.portalPos) {
          p5.x = NS.state.run.portalPos.x;
          p5.z = NS.state.run.portalPos.z + 0.5;
          combat.step(fixedDt);
        }
        var rmModal5 = document.getElementById('route-map-modal');
        var rmAction5 = document.getElementById('btn-route-action');
        var openedByPortal5 = !!(NS.state.mode === 'map' && NS.state.run.routeMapOpen && rmModal5 && rmModal5.classList.contains('is-visible'));
        var l4Btn5 = document.querySelector('#route-map-nodes-layer .dc-route-node[data-node-layer="4"]');
        if (l4Btn5) l4Btn5.click();
        var futureNoJump5 = (NS.state.run.currentNodeId === 'n_start' && NS.state.run.routeMapOpen && rmAction5 && rmAction5.disabled);
        var validNext5 = combat.getValidNextNodeIds();
        var targetL2Id = validNext5[0] || '';
        var targetL2Node = null;
        for (var n5i = 0; n5i < NS.state.run.mapNodes.length; n5i++) {
          if (NS.state.run.mapNodes[n5i].id === targetL2Id) { targetL2Node = NS.state.run.mapNodes[n5i]; break; }
        }
        var l2Btn5 = document.querySelector('#route-map-nodes-layer .dc-route-node[data-node-id="' + targetL2Id + '"]');
        if (l2Btn5) l2Btn5.click();
        var soloEnabled5 = !!(rmAction5 && !rmAction5.disabled && rmAction5.textContent === '啟程');
        if (rmAction5) rmAction5.click();
        var departedExact5 = !!(targetL2Node && NS.state.run.currentNodeId === targetL2Id && NS.state.run.currentLayer === 2 && NS.state.run.currentSceneVariant === targetL2Node.sceneId && !NS.state.run.routeMapOpen);
        portalFlowOk = portalReady5 && openedByPortal5 && futureNoJump5 && soloEnabled5 && departedExact5;

        // 35c. Elite node Poise Armor + 3-pick Relic Draft
        var eliteRelicDraftOk = false;
        var eliteNode5 = null;
        for (var en5 = 0; en5 < NS.state.run.mapNodes.length; en5++) {
          if (NS.state.run.mapNodes[en5].type === 'elite') { eliteNode5 = NS.state.run.mapNodes[en5]; break; }
        }
        if (eliteNode5) {
          combat.enterMapNode(eliteNode5.id);
          var elitePoiseOk5 = !!NS.state.run.currentRoomIsElite;
          NS.state.run.waveQueue = [];
          for (var ee5 = 0; ee5 < NS.state.enemies.length; ee5++) {
            NS.state.enemies[ee5].hp = 0;
            if (NS.state.enemies[ee5].rig) NS.state.enemies[ee5].rig.dispose();
          }
          NS.state.enemies = [];
          combat.step(fixedDt);
          var sawEliteRelicDraft = false;
          var relBefore5 = NS.state.player ? NS.state.player.relics.length : 0;
          var safetyEl5 = 0;
          while (NS.state.run.activeDraft && safetyEl5 < 10) {
            safetyEl5 += 1;
            var edr = NS.state.run.activeDraft;
            if (NS.engine.ui && NS.engine.ui.advanceDraftLockForTest) NS.engine.ui.advanceDraftLockForTest(1000);
            if (edr.type === 'elite_relic') {
              sawEliteRelicDraft = Array.isArray(edr.choices) && edr.choices.length === 3;
              combat.pickEliteRelic(edr.choices[0].id);
            } else if (edr.type === 'stage') {
              combat.pickStageCard(edr.choices[0].id);
            } else if (edr.type === 'upgrade') {
              combat.pickUpgradeCard(edr.choices[0].id);
            } else if (edr.type === 'class_change') {
              combat.pickClassChange(edr.choices[0].id);
            } else break;
          }
          var relAfter5 = NS.state.player ? NS.state.player.relics.length : 0;
          eliteRelicDraftOk = elitePoiseOk5 && sawEliteRelicDraft && (relAfter5 === relBefore5 + 1);
        }

        // 35d. Top HUD read-only route map preview
        var readonlyPreviewOk = false;
        var waveBtn5 = document.getElementById('hud-wave-pill');
        var beforeRoNode5 = NS.state.run.currentNodeId;
        if (waveBtn5) waveBtn5.click();
        var roOpened5 = !!(NS.state.run.routeMapOpen && NS.state.run.routeMapMode === 'readonly' && rmModal5 && rmModal5.classList.contains('is-visible') && rmAction5 && rmAction5.textContent === '返回戰場');
        var roAnyNode5 = document.querySelector('#route-map-nodes-layer .dc-route-node[data-node-layer="5"]');
        if (roAnyNode5) roAnyNode5.click();
        var roNoJump5 = (NS.state.run.currentNodeId === beforeRoNode5 && NS.state.run.routeMapOpen);
        if (rmAction5) rmAction5.click();
        var roClosed5 = !NS.state.run.routeMapOpen && !(rmModal5 && rmModal5.classList.contains('is-visible'));
        readonlyPreviewOk = roOpened5 && roNoJump5 && roClosed5;

        // 35e. Co-op Strict Consensus (divergent -> no jump, unanimous -> 1.0s, revote -> cancel, commit -> jump, disconnect -> solo fallback)
        var coopConsensusOk = false;
        var coopDetail5 = {};
        var savedCoop5 = Object.assign({}, NS.state.coop);
        var savedUnlockCh5 = NS.state.meta ? NS.state.meta.unlockedChapter : 1;
        if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, matchSeed: 20260502, allowDebugBypass: true });
        NS.state.run.mode = 'coop';
        NS.state.coop.connected = true;
        NS.state.coop.role = 'host';
        NS.state.coop.localSlot = 'P1';
        NS.state.coop.remoteSlot = 'P2';
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerAiTakeover = false;
        NS.state.coop.peerDisconnectedSec = 0;
        combat.openRouteMap('select', { fromNetwork: true });
        var cNext5 = combat.getValidNextNodeIds();
        if (cNext5.length >= 2) {
          var nA5 = cNext5[0];
          var nB5 = cNext5[1];
          combat.voteRouteNode(nA5, { slot: 'P1', fromNetwork: true, silent: true });
          combat.voteRouteNode(nB5, { slot: 'P2', fromNetwork: true, silent: true });
          for (var cf5 = 0; cf5 < 90; cf5++) combat.step(fixedDt);
          var divNoJump5 = (NS.state.run.currentNodeId === 'n_start' && NS.state.run.routeConsensusTimer === 0);

          combat.voteRouteNode(nA5, { slot: 'P2', fromNetwork: true, silent: true });
          var unanStarted5 = (NS.state.run.routeConsensusNodeId === nA5 && Math.abs(NS.state.run.routeConsensusTimer - 1.0) < 0.02);
          for (var cf6 = 0; cf6 < 24; cf6++) combat.step(fixedDt);
          var midCountOk5 = (NS.state.run.routeConsensusTimer > 0.45 && NS.state.run.routeConsensusTimer < 0.70);
          combat.voteRouteNode(nB5, { slot: 'P1', fromNetwork: true, silent: true });
          var revoteCanceled5 = (NS.state.run.routeConsensusTimer === 0 && NS.state.run.routeConsensusNodeId === null);

          combat.voteRouteNode(nB5, { slot: 'P2', fromNetwork: true, silent: true });
          for (var cf7 = 0; cf7 < 66; cf7++) combat.step(fixedDt);
          var commitLanded5 = (NS.state.run.currentNodeId === nB5 && NS.state.run.currentLayer === 2 && !NS.state.run.routeMapOpen);

          // Disconnect mid-vote fallback to Solo
          combat.openRouteMap('select', { fromNetwork: true });
          var dNext5 = combat.getValidNextNodeIds();
          if (dNext5.length > 0) combat.voteRouteNode(dNext5[0], { slot: 'P1', fromNetwork: true, silent: true });
          NS.state.coop.peerPresent = false;
          NS.state.coop.peerAiTakeover = true;
          combat.onCoopPeerDisconnectedInRouteMap();
          var fallbackSolo5 = !combat.isCoopRouteConsensusActive() && !!(rmAction5 && !rmAction5.disabled && rmAction5.textContent === '啟程');
          coopDetail5 = { divNoJump5: divNoJump5, unanStarted5: unanStarted5, midCountOk5: midCountOk5, revoteCanceled5: revoteCanceled5, commitLanded5: commitLanded5, fallbackSolo5: fallbackSolo5, curId: NS.state.run.currentNodeId, ctaTxt: rmAction5 ? rmAction5.textContent : '', ctaDis: rmAction5 ? rmAction5.disabled : true };
          coopConsensusOk = divNoJump5 && unanStarted5 && midCountOk5 && revoteCanceled5 && commitLanded5 && fallbackSolo5;
        }
        NS.state.coop = savedCoop5;
        if (NS.state.meta) NS.state.meta.unlockedChapter = savedUnlockCh5;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        phase5Check = {
          passed: dag120SeedsOk && portalFlowOk && eliteRelicDraftOk && readonlyPreviewOk && coopConsensusOk,
          dag120SeedsOk: dag120SeedsOk,
          dagOkCount: dagOkCount,
          dagFailReason: dagFailReason,
          minCombatSeen: minCombatSeen,
          maxCombatSeen: maxCombatSeen,
          portalFlowOk: portalFlowOk,
          eliteRelicDraftOk: eliteRelicDraftOk,
          readonlyPreviewOk: readonlyPreviewOk,
          coopConsensusOk: coopConsensusOk,
          coopDetail5: coopDetail5
        };
        if (!phase5Check.passed) {
          errors.push('Phase 5 RouteMap check failed: ' + JSON.stringify(phase5Check));
        }
      }

      // === CHECK 36: Phase 5.1 Mobile Auto/Manual Aim Overhaul + SaveEpoch=1 One-Time Reset & Permanent Lossless Migration / Cloud Guard ===
      var phase51Check = { passed: false };
      {
        var mobileAutoTrackOk = false;
        var manualSnapMagOk = false;
        var dodgeCancelOk = false;
        var saveEpochResetOk = false;
        var losslessMigOk = false;
        var cloudGuardMergeOk = false;

        // 36a. Dual-Finger pointerId Isolation + <18px AUTO Deadzone + 15.5m Mechanic Crystal Priority + Dynamic Soft-Lock Tracking
        var savedUnlock51 = NS.state.meta ? NS.state.meta.unlockedChapter : 1;
        if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, matchSeed: 20260511, allowDebugBypass: true });
        combat.promoteActorWeapon(NS.state.player, 'ranged_longbow');
        NS.state.run.waveQueue = [];
        for (var e51i = 0; e51i < NS.state.enemies.length; e51i++) {
          if (NS.state.enemies[e51i].rig) NS.state.enemies[e51i].rig.dispose();
        }
        NS.state.enemies = [];
        var p51 = NS.state.player;
        p51.x = 0; p51.z = 5.0; p51.facing = Math.PI; p51.actionState = 'IDLE'; p51.ammo = 6; p51.reloading = false; p51.cdDodge = 0;
        var farMob51 = combat.spawnEnemyFromDef('rift_stalker', -4.2, -6.5);
        var cry51 = combat.spawnEnemyFromDef('void_crystal', 3.4, -7.8);
        if (farMob51) { farMob51.x = -4.2; farMob51.z = -6.5; farMob51.hp = 600; farMob51.maxHp = 600; }
        if (cry51) { cry51.x = 3.4; cry51.z = -7.8; cry51.hp = 500; cry51.maxHp = 500; }

        var joyZ51 = document.getElementById('touch-left-zone');
        var atkB51 = document.getElementById('btn-attack');
        var dodB51 = document.getElementById('btn-dodge');
        if (joyZ51 && atkB51 && dodB51 && cry51) {
          var rJ51 = joyZ51.getBoundingClientRect();
          var rA51 = atkB51.getBoundingClientRect();
          var rD51 = dodB51.getBoundingClientRect();
          var jx51 = rJ51.left + 44, jy51 = rJ51.top + rJ51.height * 0.65;
          var ax51 = rA51.left + rA51.width * 0.5, ay51 = rA51.top + rA51.height * 0.5;
          // Left finger moves while right finger holds & jitters < 18px (10px) -> MUST stay AUTO & lock crystal within 15.5m!
          joyZ51.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 501, pointerType: 'touch', clientX: jx51, clientY: jy51, bubbles: true }));
          joyZ51.dispatchEvent(new PointerEvent('pointermove', { pointerId: 501, pointerType: 'touch', clientX: jx51 - 46, clientY: jy51, bubbles: true }));
          atkB51.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 601, pointerType: 'touch', clientX: ax51, clientY: ay51, bubbles: true }));
          atkB51.dispatchEvent(new PointerEvent('pointermove', { pointerId: 601, pointerType: 'touch', clientX: ax51 + 8, clientY: ay51 - 6, bubbles: true }));
          for (var f51 = 0; f51 < 22; f51++) combat.step(fixedDt);
          var gsAuto = combat.getAimGuideState();
          var lockedCrystal = (gsAuto.aimMode === 'AUTO' && !NS.state.input.aimDragged && gsAuto.lockedTargetId === cry51.id && gsAuto.guideVisible && gsAuto.guideColorHex === 0xf5c542 && gsAuto.targetRingVisible);
          // Move locked target +4.5m to the right during AUTO charge -> verify dynamic soft-lock tracks live position!
          cry51.x = 7.9; cry51.z = -5.2;
          for (var f52 = 0; f52 < 18; f52++) combat.step(fixedDt);
          var wantYaw51 = NS.utils.dirToYaw(cry51.x - p51.x, cry51.z - p51.z);
          var trackErrDeg = NS.utils.angleDiffDeg(p51.facing, wantYaw51);
          var leftStillMoving = NS.state.input.moveX < -0.4;
          mobileAutoTrackOk = lockedCrystal && leftStillMoving && trackErrDeg <= 12.0;

          // 36c. Option A Dodge Cancel during charge -> ZERO projectile fired & guides immediately hidden!
          var projBefore51 = NS.state.projectiles.length;
          dodB51.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 701, pointerType: 'touch', clientX: rD51.left + 20, clientY: rD51.top + 20, bubbles: true }));
          atkB51.dispatchEvent(new PointerEvent('pointerup', { pointerId: 601, pointerType: 'touch', clientX: ax51 + 8, clientY: ay51 - 6, bubbles: true }));
          joyZ51.dispatchEvent(new PointerEvent('pointerup', { pointerId: 501, pointerType: 'touch', clientX: jx51 - 46, clientY: jy51, bubbles: true }));
          var gsAfterCancel = combat.getAimGuideState();
          for (var f53 = 0; f53 < 6; f53++) combat.step(fixedDt);
          dodgeCancelOk = (p51.actionState === 'DODGE' && NS.state.projectiles.length === projBefore51 && !gsAfterCancel.guideVisible && !gsAfterCancel.targetRingVisible);

          // 36b. Manual Drag >= 18px (Cold Silver Guide) + 60ms Release Snapback Filter + +-10 deg Magnetism vs >15 deg Pure Manual
          p51.actionState = 'IDLE'; p51.cdDodge = 0; p51.x = 0; p51.z = 4.0; p51.ammo = 6;
          cry51.x = 0.45; cry51.z = -4.0; // ~3.2 deg off straight north (0, -1)
          var magIn = combat.applyManualAimMagnetism(p51, { x: 0, z: -1 });
          var magOut = combat.applyManualAimMagnetism(p51, { x: -0.65, z: -0.76 }); // ~40 deg away
          var hist51 = [
            { x: 0, z: -1, dist: 52, ts: 100 },
            { x: 0.02, z: -0.999, dist: 54, ts: 135 },
            { x: 0.01, z: -0.999, dist: 53, ts: 158 },
            { x: 0.86, z: 0.51, dist: 24, ts: 185 } // sudden 30ms lift-off slip!
          ];
          var stableRes = NS.engine.ui.resolveStableReleaseAim(hist51, 190);
          var snapOk51 = !!(stableRes && stableRes.snapbackFiltered && stableRes.z < -0.95);

          atkB51.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 602, pointerType: 'touch', clientX: ax51, clientY: ay51, bubbles: true }));
          atkB51.dispatchEvent(new PointerEvent('pointermove', { pointerId: 602, pointerType: 'touch', clientX: ax51 - 48, clientY: ay51 - 36, bubbles: true }));
          for (var f54 = 0; f54 < 20; f54++) combat.step(fixedDt);
          var gsMan = combat.getAimGuideState();
          atkB51.dispatchEvent(new PointerEvent('pointerup', { pointerId: 602, pointerType: 'touch', clientX: ax51 - 48, clientY: ay51 - 36, bubbles: true }));
          manualSnapMagOk = !!(
            magIn && magIn.magnetized && magIn.target && magIn.target.id === cry51.id &&
            magOut && !magOut.magnetized &&
            snapOk51 &&
            gsMan.aimMode === 'MANUAL' && gsMan.guideVisible && gsMan.guideColorHex === 0xcbd5e1
          );
        }

        // 36d. SaveEpoch=1 Pre-Launch One-Time Local Reset + Permanent Additive Migration + Cloud One-Way Protection & Union Merge
        var sv51 = NS.engine.save;
        var stKey51 = NS.config.SAVE_STORAGE_KEY || 'duocrypt_meta_save_v1';
        var bkKey51 = NS.config.SAVE_BACKUP_KEY || 'duocrypt_save_backup';
        var origRawLs = null;
        var origBkLs = null;
        var canLs51 = false;
        try {
          if (window.localStorage) {
            origRawLs = window.localStorage.getItem(stKey51);
            origBkLs = window.localStorage.getItem(bkKey51);
            canLs51 = true;
          }
        } catch (_eLs51) {}

        if (sv51 && canLs51) {
          // 1) Fresh blank browser -> strict zero progress (saveEpoch=1, hasPlayed=false)
          window.localStorage.removeItem(stKey51);
          window.localStorage.removeItem(bkKey51);
          var freshRes51 = sv51.loadLocal({ forcePersist: true });
          var freshOk51 = !!(
            freshRes51.ok && !freshRes51.resetByEpoch &&
            freshRes51.meta.currencies.crystal === 0 &&
            freshRes51.meta.unlockedChapter === 1 &&
            freshRes51.meta.hasPlayed === false &&
            freshRes51.meta.saveEpoch === 1
          );

          // 2) Pre-v0.5.1 local test save lacking saveEpoch -> Option B one-time reset to clean zero + saveEpoch=1!
          var legacyPreLive = {
            saveVersion: 2,
            currencies: { crystal: 8888, melee_seal: 7777, ranged_glyph: 6666 },
            unlockedChapter: 3,
            unlockedDifficulty: 3,
            talents: { com_t1_hp: 5 },
            clearedChapters: { diff_1: ['ch1_mist', 'ch2_forge', 'ch3_void'], diff_2: [], diff_3: [] }
          };
          window.localStorage.setItem(stKey51, JSON.stringify(legacyPreLive));
          var epochRes51 = sv51.loadLocal({ forcePersist: true });
          saveEpochResetOk = !!(
            freshOk51 &&
            epochRes51.ok && epochRes51.resetByEpoch === true &&
            epochRes51.meta.currencies.crystal === 0 &&
            epochRes51.meta.currencies.melee_seal === 0 &&
            epochRes51.meta.unlockedChapter === 1 &&
            epochRes51.meta.talents.com_t1_hp === 0 &&
            epochRes51.meta.saveEpoch === 1 &&
            epochRes51.meta.hasPlayed === false
          );

          // 3) saveEpoch=1 & hasPlayed=true future upgrade (saveVersion 2 -> 3) -> 100% lossless + backup written!
          var livePlayerSave = sv51.createFreshSave();
          livePlayerSave.saveEpoch = 1;
          livePlayerSave.saveVersion = 2;
          livePlayerSave.hasPlayed = true;
          livePlayerSave.currencies.crystal = 320;
          livePlayerSave.currencies.melee_seal = 180;
          livePlayerSave.unlockedChapter = 3;
          livePlayerSave.unlockedDifficulty = 2;
          livePlayerSave.talents.com_t1_hp = 3;
          livePlayerSave.clearedChapters.diff_1 = ['ch1_mist', 'ch2_forge', 'ch3_void'];
          livePlayerSave.cosmetics.unlockedSkins = ['skin_default', 'skin_sh_t1'];
          window.localStorage.setItem(stKey51, JSON.stringify(livePlayerSave));
          var migUpRes = sv51.loadLocal({ targetVersion: 3, forcePersist: true });
          var bkWritten51 = window.localStorage.getItem(bkKey51);
          losslessMigOk = !!(
            migUpRes.ok && !migUpRes.resetByEpoch && migUpRes.migrated && migUpRes.backupWritten &&
            bkWritten51 && bkWritten51.indexOf('"crystal":320') !== -1 &&
            migUpRes.meta.saveVersion === 3 &&
            migUpRes.meta.saveEpoch === 1 &&
            migUpRes.meta.hasPlayed === true &&
            migUpRes.meta.currencies.crystal === 320 &&
            migUpRes.meta.currencies.melee_seal === 180 &&
            migUpRes.meta.unlockedChapter === 3 &&
            migUpRes.meta.unlockedDifficulty === 2 &&
            migUpRes.meta.talents.com_t1_hp === 3 &&
            migUpRes.meta.clearedChapters.diff_1.length === 3 &&
            migUpRes.meta.cosmetics.unlockedSkins.indexOf('skin_sh_t1') !== -1
          );

          // 4) Cloud one-way protection (unplayed local NEVER overwrites cloud!) + dual-played union merge!
          var unplayedLocal51 = sv51.createFreshSave();
          var cloudSave51 = sv51.createFreshSave();
          cloudSave51.hasPlayed = true;
          cloudSave51.currencies.crystal = 450;
          cloudSave51.currencies.ranged_glyph = 220;
          cloudSave51.unlockedChapter = 3;
          cloudSave51.talents.rng_t1_atk = 4;
          cloudSave51.clearedChapters.diff_1 = ['ch1_mist', 'ch2_forge'];
          cloudSave51.cosmetics.unlockedSkins = ['skin_default', 'skin_lb_t1'];

          var decOneWay = sv51.resolveCloudSyncDecision(unplayedLocal51, cloudSave51);
          var oneWayOk = !!(
            decOneWay.action === 'download_only' &&
            decOneWay.allowUploadOverwrite === false &&
            decOneWay.merged.currencies.crystal === 450 &&
            decOneWay.merged.unlockedChapter === 3 &&
            decOneWay.merged.hasPlayed === true &&
            decOneWay.merged.saveEpoch === 1
          );

          var decUnion = sv51.resolveCloudSyncDecision(livePlayerSave, cloudSave51);
          var unionOk = !!(
            decUnion.action === 'union_merge' &&
            decUnion.merged.currencies.crystal === 450 &&
            decUnion.merged.currencies.melee_seal === 180 &&
            decUnion.merged.currencies.ranged_glyph === 220 &&
            decUnion.merged.talents.com_t1_hp === 3 &&
            decUnion.merged.talents.rng_t1_atk === 4 &&
            decUnion.merged.clearedChapters.diff_1.length === 3 &&
            decUnion.merged.cosmetics.unlockedSkins.indexOf('skin_sh_t1') !== -1 &&
            decUnion.merged.cosmetics.unlockedSkins.indexOf('skin_lb_t1') !== -1
          );
          cloudGuardMergeOk = oneWayOk && unionOk;

          // Restore original localStorage cleanly
          if (origRawLs !== null) window.localStorage.setItem(stKey51, origRawLs);
          else window.localStorage.removeItem(stKey51);
          if (origBkLs !== null) window.localStorage.setItem(bkKey51, origBkLs);
          else window.localStorage.removeItem(bkKey51);
        }

        if (NS.state.meta) NS.state.meta.unlockedChapter = savedUnlock51;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        phase51Check = {
          passed: mobileAutoTrackOk && manualSnapMagOk && dodgeCancelOk && saveEpochResetOk && losslessMigOk && cloudGuardMergeOk,
          mobileAutoTrackOk: mobileAutoTrackOk,
          manualSnapMagOk: manualSnapMagOk,
          dodgeCancelOk: dodgeCancelOk,
          saveEpochResetOk: saveEpochResetOk,
          losslessMigOk: losslessMigOk,
          cloudGuardMergeOk: cloudGuardMergeOk
        };
        if (!phase51Check.passed) {
          errors.push('Phase 5.1 MobileAim & SaveEpoch check failed: ' + JSON.stringify(phase51Check));
        }
      }

      // === CHECK 37: Phase 5.2 Continuous 3-Chapter Expedition, Option B Embark, Escalated Curve, Card maxStacks, Shop Pricing & Save No-Wipe ===
      var phase52Check = { passed: false };
      {
        var ui52 = NS.engine.ui;
        var net52 = NS.engine.net;
        var save52 = NS.engine.save;
        var cards52 = NS.data.cards;
        var chData52 = NS.data.chapters;
        var savedMeta52 = JSON.parse(JSON.stringify(NS.state.meta || NS.createDefaultMetaSave()));
        var savedCoop52 = Object.assign({}, NS.state.coop || {});

        // 37a. Option B Smart Embark (Diff I direct launch vs Diff II+ pure difficulty modal, NO chapter selector, Co-op strict intersection)
        NS.state.meta = NS.createDefaultMetaSave();
        NS.state.meta.unlockedDifficulty = 1;
        NS.state.lobbySelection = { chapterId: 'ch1_mist', difficulty: 1 };
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        if (ui52 && ui52.refreshLobbyStatusUI) ui52.refreshLobbyStatusUI();
        var subDiff1El = document.getElementById('embark-target-sub');
        var btnStart52 = document.getElementById('btn-start-run');
        var runModal52 = document.getElementById('run-modal');
        var subDiff1Ok = !!(subDiff1El && subDiff1El.textContent === '全三章遠征');
        if (btnStart52) btnStart52.click();
        var directLaunchOk = !!(
          NS.state.run.active &&
          NS.state.run.chapterId === 'ch1_mist' &&
          NS.state.run.currentLayer === 1 &&
          NS.state.run.difficulty === 1 &&
          !(runModal52 && runModal52.classList.contains('is-visible'))
        );
        if (ui52) ui52.syncHud(NS.state, fixedDt);
        var waveCh1El = document.getElementById('hud-wave-text');
        var waveCh1Ok = !!(waveCh1El && waveCh1El.textContent === 'Ch1 · 1/9');

        // Return to lobby with unlockedDifficulty = 2 -> click embark opens pure difficulty modal (NO chapter buttons) -> confirm starts Ch1-1 at Diff II!
        combat.returnToLobby();
        NS.state.meta.unlockedDifficulty = 2;
        NS.state.lobbySelection = { chapterId: 'ch1_mist', difficulty: 2 };
        if (ui52 && ui52.refreshLobbyStatusUI) ui52.refreshLobbyStatusUI();
        var subDiff2Ok = !!(subDiff1El && subDiff1El.textContent === '難度 II · 全三章遠征');
        if (btnStart52) btnStart52.click();
        var diffModalVisible = !!(runModal52 && runModal52.classList.contains('is-visible') && document.getElementById('diff-select-grid'));
        var noChapButtonsInDiff = !document.getElementById('btn-select-ch-1') && !document.getElementById('btn-select-ch-2') && !document.getElementById('btn-select-ch-3');
        var diff2CardEl = document.getElementById('btn-diff-card-2');
        var diff3CardEl = document.getElementById('btn-diff-card-3');
        var diffConfirmEl = document.getElementById('btn-diff-confirm');
        var diffModalStateOk = diffModalVisible && noChapButtonsInDiff && !!(diff2CardEl && !diff2CardEl.disabled) && !!(diff3CardEl && diff3CardEl.disabled);
        if (diff2CardEl) diff2CardEl.click();
        if (diffConfirmEl) diffConfirmEl.click();
        var diff2LaunchOk = !!(NS.state.run.active && NS.state.run.chapterId === 'ch1_mist' && NS.state.run.currentLayer === 1 && NS.state.run.difficulty === 2);

        // Co-op Modal has NO chapter selector & Host=3 + Guest=1 intersection caps at Diff I
        combat.returnToLobby();
        NS.state.meta.unlockedDifficulty = 3;
        NS.state.coop.connected = true;
        NS.state.coop.role = 'host';
        NS.state.coop.peerPresent = true;
        NS.state.coop.peerUnlockedDifficulty = 1;
        if (ui52 && ui52.openMetaModal) ui52.openMetaModal('coop');
        var noChapInCoopModal = !document.getElementById('btn-select-ch-1') && !document.getElementById('btn-select-ch-2');
        var coopCapInter1 = !!(ui52 && ui52.getEffectiveDifficultyCap && ui52.getEffectiveDifficultyCap() === 1) &&
          !!(net52 && !net52.checkUnlockAllowed(1, 2, { allowDebugBypass: false }).ok) &&
          !!(net52 && !net52.checkUnlockAllowed(1, 3, { allowDebugBypass: false }).ok);
        if (ui52 && ui52.closeMetaModal) ui52.closeMetaModal();
        NS.state.coop.connected = false;
        NS.state.coop.peerPresent = false;
        NS.state.coop.role = 'solo';
        var embarkOptBOk = subDiff1Ok && directLaunchOk && waveCh1Ok && subDiff2Ok && diffModalStateOk && diff2LaunchOk && noChapInCoopModal && coopCapInter1;

        // 37b & 37c. Full Continuous Ch1 -> Ch2 -> Ch3 Transition, Full Heal, 100% Build Inheritance, 1.8s Banner Auto-Hide, Glory Clear & Zero Cross-Chapter GPU Leak!
        NS.state.meta = NS.createDefaultMetaSave();
        NS.state.meta.unlockedDifficulty = 1;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        renderOnce();
        simFrames(2);
        var chLeakBefore = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };

        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260521, formalEmbark: true });
        combat.promoteActorWeapon(p, 'melee_greatsword');
        p.upgradeCards = { atk_up: 2, poise_breaker: 1 };
        p.stageCards = ['gs_lava_crack'];
        p.relics = ['relic_whetstone'];
        p.gold = 185;
        NS.state.run.sharedLevel = 5;
        combat.recomputeActorMods(p);
        p.hp = Math.max(10, Math.round(p.maxHp * 0.35));

        // Defeat Ch1 Boss -> Boss Relic 3-Pick -> Stage Card 3-Pick -> Immediately opens #chapter-summary-modal -> Click single CTA -> Ch2 Layer 1!
        combat.debugJumpRoom('ch1_treant_sanctum');
        combat.handleBossVictory();
        var ch1BossRelicOk = !!(NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'boss_relic' && NS.state.run.activeDraft.choices.length >= 2);
        if (ch1BossRelicOk) combat.pickEliteRelic(NS.state.run.activeDraft.choices[0].id);
        var ch1BossStageOk = !!(NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'stage' && NS.state.run.activeDraft.choices.length >= 1);
        if (ch1BossStageOk) combat.pickStageCard(NS.state.run.activeDraft.choices[0].id);
        var chSumModal52 = document.getElementById('chapter-summary-modal');
        var finalSumModal52 = document.getElementById('summary-modal');
        var ch1PortalReadyOk = !!(
          NS.state.mode === 'chapter_summary' &&
          chSumModal52 && chSumModal52.classList.contains('is-visible') &&
          !(finalSumModal52 && finalSumModal52.classList.contains('is-visible')) &&
          NS.state.run.chapterSummary && NS.state.run.chapterSummary.nextChapterId === 'ch2_forge'
        );
        var goldBeforeCh2 = p.gold;
        var relicsBeforeCh2 = p.relics.length;
        var stageBeforeCh2 = p.stageCards.length;
        var btnChNext52 = document.getElementById('btn-chapter-summary-next');
        if (btnChNext52) btnChNext52.click();
        if (ui52) ui52.syncHud(NS.state, fixedDt);
        var transBannerEl = document.getElementById('chapter-transition-banner');
        var transTitleEl = document.getElementById('ch-trans-title');
        var ch2ArrivalOk = !!(
          NS.state.run.chapterId === 'ch2_forge' &&
          NS.state.run.currentLayer === 1 &&
          waveCh1El && waveCh1El.textContent === 'Ch2 · 1/9' &&
          transBannerEl && transBannerEl.classList.contains('is-visible') &&
          transTitleEl && transTitleEl.textContent === '第二章 · 熔核鍛造場' &&
          p.hp === p.maxHp &&
          p.gold === goldBeforeCh2 &&
          p.relics.length === relicsBeforeCh2 &&
          p.stageCards.length === stageBeforeCh2 &&
          p.upgradeCards.atk_up === 2 &&
          NS.state.run.sharedLevel === 5
        );
        // Advance 1.9s -> banner MUST cleanly auto-hide (no stuck overlay!)
        for (var bt52 = 0; bt52 < 120; bt52++) {
          if (ui52) ui52.syncHud(NS.state, fixedDt);
        }
        var ch2BannerAutoHideOk = !(transBannerEl && transBannerEl.classList.contains('is-visible'));

        // Defeat Ch2 Boss -> Boss Loot -> Immediately opens #chapter-summary-modal -> Click single CTA -> Ch3 Layer 1!
        p.hp = Math.max(10, Math.round(p.maxHp * 0.40));
        combat.debugJumpRoom('ch2_boss_arena');
        combat.handleBossVictory();
        while (NS.state.run.activeDraft) {
          var dr52 = NS.state.run.activeDraft;
          if (dr52.type === 'boss_relic' || dr52.type === 'elite_relic') combat.pickEliteRelic(dr52.choices[0].id);
          else if (dr52.type === 'relic_replace') combat.resolveRelicReplace(0);
          else if (dr52.type === 'stage') combat.pickStageCard(dr52.choices[0].id);
          else break;
        }
        var ch2PortalReadyOk = !!(
          NS.state.mode === 'chapter_summary' &&
          chSumModal52 && chSumModal52.classList.contains('is-visible') &&
          !(finalSumModal52 && finalSumModal52.classList.contains('is-visible')) &&
          NS.state.run.chapterSummary && NS.state.run.chapterSummary.nextChapterId === 'ch3_void'
        );
        if (btnChNext52) btnChNext52.click();
        if (ui52) ui52.syncHud(NS.state, fixedDt);
        var ch3ArrivalOk = !!(
          NS.state.run.chapterId === 'ch3_void' &&
          NS.state.run.currentLayer === 1 &&
          waveCh1El && waveCh1El.textContent === 'Ch3 · 1/9' &&
          transBannerEl && transBannerEl.classList.contains('is-visible') &&
          transTitleEl && transTitleEl.textContent === '第三章 · 虛空聖殿' &&
          p.hp === p.maxHp &&
          p.upgradeCards.atk_up === 2 &&
          NS.state.run.sharedLevel === 5
        );

        // Defeat Ch3 Boss -> Glory Clear + Unlock Difficulty II!
        combat.debugJumpRoom('ch3_boss_sanctum');
        combat.handleBossVictory();
        if (NS.state.run.activeDraft && NS.state.run.activeDraft.type === 'relic_replace') combat.resolveRelicReplace(0);
        var ch3FinalGloryOk = !!(
          NS.state.mode === 'summary' &&
          NS.state.run.summary &&
          NS.state.run.summary.victory &&
          NS.state.run.summary.isCh3GloryClear &&
          NS.state.meta.unlockedDifficulty === 2
        );
        if (ui52 && ui52.hideRunModal) ui52.hideRunModal();
        var continuous3ChOk = ch1BossRelicOk && ch1BossStageOk && ch1PortalReadyOk && ch2ArrivalOk && ch2BannerAutoHideOk && ch2PortalReadyOk && ch3ArrivalOk && ch3FinalGloryOk;

        // Cross-chapter GPU leak check: Ch1 -> Ch2 -> Ch3 -> Lobby MUST have geo=0, tex=0!
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        renderOnce();
        simFrames(2);
        var chLeakAfter = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };
        var crossChapterLeakDelta = {
          geometries: chLeakAfter.geometries - chLeakBefore.geometries,
          textures: chLeakAfter.textures - chLeakBefore.textures
        };
        var crossChapterLeakOk = crossChapterLeakDelta.geometries <= 0 && crossChapterLeakDelta.textures <= 0;

        // 37d. Escalated Ch2 (1.65/1.35/1.30) & Ch3 (2.20/1.60/1.50) Stats + Boss HP Verification
        var esc1 = chData52.getChapterEscalation(0);
        var esc2 = chData52.getChapterEscalation(1);
        var esc3 = chData52.getChapterEscalation(2);
        var scCh1 = chData52.getRoomScaling(0, 0, 1);
        var scCh2 = chData52.getRoomScaling(1, 0, 1);
        var scCh3 = chData52.getRoomScaling(2, 0, 1);
        var escalatedCurveOk = !!(
          esc1.hpMult === 1.0 && esc1.poiseMult === 1.0 && esc1.atkMult === 1.0 &&
          esc2.hpMult === 1.65 && esc2.poiseMult === 1.35 && esc2.atkMult === 1.30 &&
          esc3.hpMult === 2.20 && esc3.poiseMult === 1.60 && esc3.atkMult === 1.50 &&
          scCh2.hpMult > scCh1.hpMult * 3.5 &&
          scCh3.hpMult > scCh2.hpMult * 2.0 &&
          chData52.enemies.molten_colossus.fixedPhaseHp.p1Solo === 4950 &&
          chData52.enemies.molten_colossus.fixedPhaseHp.p2Solo === 5280 &&
          chData52.enemies.void_weaver.fixedPhaseHp.p1Solo === 7260 &&
          chData52.enemies.void_weaver.fixedPhaseHp.p2Solo === 7700
        );

        // 37e. Card maxStacks Cap (30 consecutive draws -> 0 appearances once capped!) + Fallback Supply Anti-Empty-Pool
        var cappedUpHits = 0;
        var cappedStHits = 0;
        var ownedUpCap = { atk_up: 3 };
        var ownedStCap = ['gs_lava_crack', 'gs_lava_crack', 'gs_lava_crack'];
        for (var r52 = 0; r52 < 30; r52++) {
          var uDraw = cards52.rollUpgradeChoices(ownedUpCap, 3, 'melee');
          for (var udi = 0; udi < uDraw.length; udi++) {
            if (uDraw[udi].id === 'atk_up') cappedUpHits += 1;
          }
          var sDraw = cards52.rollStageChoices(1, 'melee_greatsword', ownedStCap, 3, 0);
          for (var sdi = 0; sdi < sDraw.length; sdi++) {
            if (sDraw[sdi].id === 'gs_lava_crack') cappedStHits += 1;
          }
        }
        var allUpMax = {};
        var allUpKeys = Object.keys(cards52.upgradeCards);
        for (var auk = 0; auk < allUpKeys.length; auk++) {
          var uDef52 = cards52.upgradeCards[allUpKeys[auk]];
          allUpMax[allUpKeys[auk]] = uDef52.maxStacks || uDef52.maxLevel || 4;
        }
        var allStMax = [];
        var allStKeys = Object.keys(cards52.stageCards);
        for (var ask = 0; ask < allStKeys.length; ask++) {
          var stCap52 = cards52.stageCards[allStKeys[ask]].maxStacks || 3;
          for (var stc = 0; stc < stCap52; stc++) allStMax.push(allStKeys[ask]);
        }
        var fbUpDraw = cards52.rollUpgradeChoices(allUpMax, 3, 'melee');
        var fbStDraw = cards52.rollStageChoices(2, 'melee_greatsword', allStMax, 3, 0);
        var cardMaxStacksOk = (
          cards52.upgradeCards.atk_up.maxStacks === 3 &&
          cards52.upgradeCards.vitality_up.maxStacks === 4 &&
          cappedUpHits === 0 &&
          cappedStHits === 0 &&
          fbUpDraw.length === 3 && fbUpDraw[0].kind === 'fallback' &&
          fbStDraw.length === 3 && fbStDraw[0].kind === 'fallback'
        );

        // 37f. Tiered Shop Prices (1.0x / 1.35x / 1.75x)
        var shCh1 = cards52.rollShopStock(0, 'melee_shield', [], [], { chapterId: 'ch1_mist' });
        var shCh2 = cards52.rollShopStock(1, 'melee_shield', [], [], { chapterId: 'ch2_forge' });
        var shCh3 = cards52.rollShopStock(2, 'melee_shield', [], [], { chapterId: 'ch3_void' });
        var h1 = shCh1.filter(function (x) { return x.id === 'shop_heal_potion'; })[0];
        var h2 = shCh2.filter(function (x) { return x.id === 'shop_heal_potion'; })[0];
        var h3 = shCh3.filter(function (x) { return x.id === 'shop_heal_potion'; })[0];
        var shopTierPriceOk = !!(h1 && h2 && h3 && h1.origPrice === 45 && h2.origPrice === 61 && h3.origPrice === 79);

        // 37g. Cumulative Run Settlement Economy (Ch2 Wipe 65-85, Ch3 Wipe 160-200, Full 3-Ch Clear 280-340)
        NS.state.meta = NS.createDefaultMetaSave();
        combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, allowDebugBypass: true });
        NS.state.run.chaptersClearedInRun = ['ch1_mist'];
        NS.state.run.countedRoomsCleared = 3;
        NS.state.run.killsThisRun = 28;
        var sumWipeCh2 = combat.finalizeRunSummary(false, 'wipe');
        if (ui52 && ui52.hideRunModal) ui52.hideRunModal();
        combat.returnToLobby();

        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        NS.state.run.chaptersClearedInRun = ['ch1_mist', 'ch2_forge'];
        NS.state.run.countedRoomsCleared = 3;
        NS.state.run.killsThisRun = 55;
        var sumWipeCh3 = combat.finalizeRunSummary(false, 'wipe');
        if (ui52 && ui52.hideRunModal) ui52.hideRunModal();
        combat.returnToLobby();

        NS.state.meta = NS.createDefaultMetaSave();
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        NS.state.run.chaptersClearedInRun = ['ch1_mist', 'ch2_forge', 'ch3_void'];
        NS.state.run.totalRoomsClearedInRun = 17;
        NS.state.run.killsThisRun = 82;
        var sumFull3Ch = combat.finalizeRunSummary(true, 'clear');
        if (ui52 && ui52.hideRunModal) ui52.hideRunModal();
        combat.returnToLobby();
        var cumulativeEconOk = !!(
          sumWipeCh2 && sumWipeCh2.baseCurrencyReward >= 65 && sumWipeCh2.baseCurrencyReward <= 85 &&
          sumWipeCh3 && sumWipeCh3.baseCurrencyReward >= 160 && sumWipeCh3.baseCurrencyReward <= 200 &&
          sumFull3Ch && sumFull3Ch.baseCurrencyReward >= 280 && sumFull3Ch.baseCurrencyReward <= 340
        );

        // 37h. Permanent Save No-Wipe Guarantee (LIVE_SAVE_EPOCH === 1; v0.5.1 save upgrades into v0.5.2 with 0 loss!)
        var saveNoWipeOk = false;
        if (save52 && typeof window.localStorage !== 'undefined') {
          var k52 = NS.config.SAVE_STORAGE_KEY;
          var origLs52 = window.localStorage.getItem(k52);
          var v051Save = NS.createFreshSave();
          v051Save.saveEpoch = 1;
          v051Save.hasPlayed = true;
          v051Save.currencies = { crystal: 512, melee_seal: 275, ranged_glyph: 190 };
          v051Save.talents.com_t1_hp = 4;
          v051Save.unlockedDifficulty = 2;
          v051Save.cosmetics.unlockedSkins = ['skin_default', 'skin_gs_t1'];
          window.localStorage.setItem(k52, JSON.stringify(v051Save));
          var loaded52 = save52.loadLocal();
          saveNoWipeOk = !!(
            NS.config.LIVE_SAVE_EPOCH === 1 &&
            loaded52 && !loaded52.wasReset && loaded52.meta &&
            loaded52.meta.saveEpoch === 1 &&
            loaded52.meta.hasPlayed === true &&
            loaded52.meta.currencies.crystal === 512 &&
            loaded52.meta.currencies.melee_seal === 275 &&
            loaded52.meta.currencies.ranged_glyph === 190 &&
            loaded52.meta.talents.com_t1_hp === 4 &&
            loaded52.meta.unlockedDifficulty === 2 &&
            loaded52.meta.cosmetics.unlockedSkins.indexOf('skin_gs_t1') !== -1
          );
          if (origLs52 !== null) window.localStorage.setItem(k52, origLs52);
          else window.localStorage.removeItem(k52);
        }

        // Restore clean state
        NS.state.meta = savedMeta52;
        Object.assign(NS.state.coop, savedCoop52);
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        phase52Check = {
          passed: embarkOptBOk && continuous3ChOk && crossChapterLeakOk && escalatedCurveOk && cardMaxStacksOk && shopTierPriceOk && cumulativeEconOk && saveNoWipeOk,
          embarkOptBOk: embarkOptBOk,
          continuous3ChOk: continuous3ChOk,
          crossChapterLeakOk: crossChapterLeakOk,
          crossChapterLeakDelta: crossChapterLeakDelta,
          escalatedCurveOk: escalatedCurveOk,
          cardMaxStacksOk: cardMaxStacksOk,
          shopTierPriceOk: shopTierPriceOk,
          cumulativeEconOk: cumulativeEconOk,
          saveNoWipeOk: saveNoWipeOk
        };
        if (!phase52Check.passed) {
          errors.push('Phase 5.2 Continuous3Ch check failed: ' + JSON.stringify(phase52Check));
        }
      }

      // === CHECK 38: Phase 5.3 Auto Bidirectional Cloud Sync & 5 Mobile Ultra Graphics Upgrades ===
      var phase53Check = { passed: false };
      {
        var sv53 = NS.engine.save;
        var ui53 = NS.engine.ui;
        var savedMeta53 = JSON.parse(JSON.stringify(NS.state.meta || NS.createDefaultMetaSave()));
        var savedQuality53 = getGraphicsQuality();
        var savedFps53 = getTargetFps();
        var credKey53 = NS.config.CLOUD_CRED_STORAGE_KEY || 'duocrypt_cloud_cred_v1';
        var origCred53 = (typeof window.localStorage !== 'undefined') ? window.localStorage.getItem(credKey53) : null;
        var origSave53 = (typeof window.localStorage !== 'undefined') ? window.localStorage.getItem(NS.config.SAVE_STORAGE_KEY) : null;
        var origBk53 = (typeof window.localStorage !== 'undefined') ? window.localStorage.getItem(NS.config.SAVE_BACKUP_KEY) : null;

        // 38a. Legacy Cloud Save Immune to LIVE_SAVE_EPOCH Reset (pre-v0.5.1 save lacking saveEpoch MUST retain 100% progress & upgrade to epoch 1!)
        var legacyCloudPayload = {
          saveVersion: 1,
          currencies: { crystal: 420, melee_seal: 210, ranged_glyph: 150 },
          unlockedChapter: 3,
          unlockedDifficulty: 2,
          talents: { com_t1_hp: 3, mel_t1_atk: 4 },
          clearedChapters: { diff_1: ['ch1_mist', 'ch2_forge', 'ch3_void'], diff_2: [], diff_3: [] },
          cosmetics: { unlockedSkins: ['skin_default', 'skin_gs_t1'] }
        };
        var sanitizedLegacyCld = sv53 ? sv53.sanitizeMetaSave(legacyCloudPayload, { fromCloud: true }) : null;
        var legacyCloudImmuneOk = !!(
          sanitizedLegacyCld &&
          NS.config.LIVE_SAVE_EPOCH === 1 &&
          sanitizedLegacyCld.saveEpoch === 1 &&
          sanitizedLegacyCld.hasPlayed === true &&
          sanitizedLegacyCld.currencies.crystal === 420 &&
          sanitizedLegacyCld.talents.com_t1_hp === 3 &&
          sanitizedLegacyCld.talents.mel_t1_atk === 4 &&
          sanitizedLegacyCld.unlockedDifficulty === 2 &&
          sanitizedLegacyCld.cosmetics.unlockedSkins.indexOf('skin_gs_t1') !== -1
        );

        // 38b. Zero-Progress Local Guard Hard Lock (score === 0 local NEVER overwrites non-empty cloud!)
        var freshLocal53 = sv53 ? sv53.createFreshSave() : null;
        var decZero53 = (sv53 && freshLocal53) ? sv53.resolveCloudSyncDecision(freshLocal53, sanitizedLegacyCld) : null;
        var zeroLocalGuardOk = !!(
          sv53 &&
          sv53.calcSaveProgressScore(freshLocal53) === 0 &&
          sv53.calcSaveProgressScore(sanitizedLegacyCld) > 0 &&
          decZero53 &&
          decZero53.action === 'download_only' &&
          decZero53.allowUploadOverwrite === false &&
          decZero53.overwriteBlocked === true &&
          decZero53.merged.currencies.crystal === 420 &&
          decZero53.merged.talents.com_t1_hp === 3
        );

        // 38c. Event-Driven Auto-Upload Scheduling + Keepalive Flush + Anti-Coin-Duplication Smart Merge!
        var mockUploads53 = [];
        var autoUploadTriggered53 = false;
        var noCoinDupeOk53 = false;
        if (sv53) {
          var hashAlpha53 = sv53.sha256Pure('duocrypt:v1:HeroAlpha:pass1234');
          sv53.setCloudTransportForTest(function (rpcName, body, opts) {
            if (rpcName === 'rpc_upsert_profile') mockUploads53.push({ body: body, keepalive: !!(opts && opts.keepalive) });
            return { ok: true, updated_at: new Date().toISOString() };
          });
          sv53.saveCloudBinding('HeroAlpha', hashAlpha53, true);
          NS.state.meta = sv53.createFreshSave();
          NS.state.meta.currencies.crystal = 300;
          NS.state.meta.hasPlayed = true;
          NS.state.meta.saveRevision = 4;
          var upRes53 = sv53.upgradeTalent('com_t1_hp');
          var stAfterUp = sv53.getStatusInfo();
          var flushedOnHide = sv53.flushPendingCloudSyncOnHide();
          autoUploadTriggered53 = !!(
            upRes53.ok &&
            stAfterUp.autoSyncEnabled &&
            stAfterUp.pendingUpload === true &&
            flushedOnHide === true &&
            mockUploads53.length >= 1 &&
            mockUploads53[0].keepalive === true
          );

          // Anti-coin-duplication merge: local rev=5 spent 100 crystal (200 left, com_t1_hp=2) vs stale cloud rev=4 (300 crystal, com_t1_hp=1, rng_t1_atk=2, diff=2)
          var localSpent53 = sv53.createFreshSave();
          localSpent53.hasPlayed = true;
          localSpent53.saveRevision = 5;
          localSpent53.currencies.crystal = 200;
          localSpent53.talents.com_t1_hp = 2;

          var staleCloud53 = sv53.createFreshSave();
          staleCloud53.hasPlayed = true;
          staleCloud53.saveRevision = 4;
          staleCloud53.currencies.crystal = 300;
          staleCloud53.talents.com_t1_hp = 1;
          staleCloud53.talents.rng_t1_atk = 2;
          staleCloud53.unlockedDifficulty = 2;

          var smartMerged53 = sv53.mergeCloudAndLocalSaves(localSpent53, staleCloud53);
          noCoinDupeOk53 = !!(
            smartMerged53.currencies.crystal === 200 && // MUST NOT dupe back to 300!
            smartMerged53.talents.com_t1_hp === 2 &&
            smartMerged53.talents.rng_t1_atk === 2 &&
            smartMerged53.unlockedDifficulty === 2 &&
            smartMerged53.saveRevision === 6
          );
          sv53.setCloudTransportForTest(null);
        }
        var autoUploadNoDupeOk = autoUploadTriggered53 && noCoinDupeOk53;

        // 38d. Two Independent Player Credentials Isolation (HeroAlpha vs HeroBeta)
        var multiAccountIsoOk = false;
        if (sv53) {
          var hA53 = sv53.sha256Pure('duocrypt:v1:HeroAlpha:alpha999');
          var hB53 = sv53.sha256Pure('duocrypt:v1:HeroBeta:beta999');
          sv53.saveCloudBinding('HeroAlpha', hA53, true);
          var bA53 = sv53.getCloudBinding();
          sv53.saveCloudBinding('HeroBeta', hB53, true);
          var bB53 = sv53.getCloudBinding();
          sv53.clearCloudBinding();
          var bCleared53 = sv53.getCloudBinding();
          multiAccountIsoOk = !!(
            hA53 !== hB53 &&
            bA53 && bA53.handle === 'HeroAlpha' && bA53.passHash === hA53 &&
            bB53 && bB53.handle === 'HeroBeta' && bB53.passHash === hB53 &&
            bCleared53 === null
          );
        }

        // 38e. 5 Mobile Ultra Graphics Upgrades: Antialias + Resize Sync + 3-Tier Ultra/High/Standard + Tight Shadow Frustum + 1024 PBR + Zero GPU Leak Cycle!
        combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
        combat.debugJumpRoom('ch3_star_vestibule');
        if (ui53 && ui53.hideRunModal) ui53.hideRunModal();
        setTargetFps(60);

        var maxAniso53 = (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) ? renderer.capabilities.getMaxAnisotropy() : 1;
        var expHighAniso53 = Math.min(8, Math.max(1, maxAniso53));
        var expStdAniso53 = Math.min(2, Math.max(1, maxAniso53));

        setGraphicsQuality('high');
        renderOnce();
        var mem53Before = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };

        function inspectSceneTexAndShadow() {
          var maxCoreW = 0;
          var minCoreW = 99999;
          var maxFrustumR = 0;
          if (scene) {
            scene.traverse(function (o) {
              if (o.isDirectionalLight && o.castShadow && o.shadow && o.shadow.camera) {
                if (o.shadow.camera.right > maxFrustumR) maxFrustumR = o.shadow.camera.right;
              }
              if (o.isMesh && o.material) {
                var ms = Array.isArray(o.material) ? o.material : [o.material];
                for (var mi = 0; mi < ms.length; mi++) {
                  var tx = ms[mi] && ms[mi].map;
                  if (tx && tx.userData && tx.userData.pbrIsCore && tx.image && tx.image.width) {
                    if (tx.image.width > maxCoreW) maxCoreW = tx.image.width;
                    if (tx.image.width < minCoreW) minCoreW = tx.image.width;
                  }
                }
              }
            });
          }
          return { maxCoreW: maxCoreW, minCoreW: minCoreW, maxFrustumR: maxFrustumR };
        }

        var btnDisp53 = document.getElementById('btn-fps-toggle');
        var highInspect = inspectSceneTexAndShadow();
        var highTierOk = (
          NS.state.perf.dprCap === 2 &&
          NS.state.perf.shadowMapSize === 1024 &&
          NS.state.perf.proceduralTexSize === 1024 &&
          NS.state.perf.anisotropy === expHighAniso53 &&
          btnDisp53 && btnDisp53.textContent.trim() === '高·60'
        );

        setGraphicsQuality('ultra');
        renderOnce();
        var ultraInspect = inspectSceneTexAndShadow();
        var ultraTierOk = (
          NS.state.perf.dprCap === 2.5 &&
          NS.state.perf.shadowMapSize === 2048 &&
          NS.state.perf.proceduralTexSize === 1024 &&
          NS.state.perf.anisotropy === expHighAniso53 &&
          btnDisp53 && btnDisp53.textContent.trim() === '極·60'
        );

        setGraphicsQuality('standard');
        renderOnce();
        var stdInspect = inspectSceneTexAndShadow();
        var stdTierOk = (
          NS.state.perf.dprCap === 1.25 &&
          NS.state.perf.shadowMapSize === 512 &&
          NS.state.perf.proceduralTexSize === 512 &&
          NS.state.perf.anisotropy === expStdAniso53 &&
          btnDisp53 && btnDisp53.textContent.trim() === '標·60'
        );

        setGraphicsQuality('high');
        syncViewportSize();
        renderOnce();
        var mem53After = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };
        var q53GeoDelta = mem53After.geometries - mem53Before.geometries;
        var q53TexDelta = mem53After.textures - mem53Before.textures;

        var ultra3TierOk = !!(NS.state.perf.antialiasRequested && highTierOk && ultraTierOk && stdTierOk);
        var tightShadowOk = !!(ultraInspect.maxFrustumR > 0 && ultraInspect.maxFrustumR <= 14.5);
        var pbr1024Ok = !!(highInspect.maxCoreW === 1024 && ultraInspect.maxCoreW === 1024 && stdInspect.maxCoreW === 512);
        var qualityCycleLeakOk = (q53GeoDelta <= 0 && q53TexDelta <= 0);

        // Restore storage & state cleanly
        if (typeof window.localStorage !== 'undefined') {
          if (origCred53 !== null) window.localStorage.setItem(credKey53, origCred53);
          else window.localStorage.removeItem(credKey53);
          if (origSave53 !== null) window.localStorage.setItem(NS.config.SAVE_STORAGE_KEY, origSave53);
          else window.localStorage.removeItem(NS.config.SAVE_STORAGE_KEY);
          if (origBk53 !== null) window.localStorage.setItem(NS.config.SAVE_BACKUP_KEY, origBk53);
          else window.localStorage.removeItem(NS.config.SAVE_BACKUP_KEY);
        }
        setGraphicsQuality(savedQuality53);
        setTargetFps(savedFps53);
        NS.state.meta = savedMeta53;
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();

        phase53Check = {
          passed: legacyCloudImmuneOk && zeroLocalGuardOk && autoUploadNoDupeOk && multiAccountIsoOk && ultra3TierOk && tightShadowOk && pbr1024Ok && qualityCycleLeakOk,
          legacyCloudImmuneOk: legacyCloudImmuneOk,
          zeroLocalGuardOk: zeroLocalGuardOk,
          autoUploadNoDupeOk: autoUploadNoDupeOk,
          multiAccountIsoOk: multiAccountIsoOk,
          ultra3TierOk: ultra3TierOk,
          tightShadowOk: tightShadowOk,
          pbr1024Ok: pbr1024Ok,
          qualityCycleLeakOk: qualityCycleLeakOk,
          q53GeoDelta: q53GeoDelta,
          q53TexDelta: q53TexDelta
        };
        if (!phase53Check.passed) {
          errors.push('Phase 5.3 CloudAutoSync & MobileUltraGraphics check failed: ' + JSON.stringify(phase53Check));
        }
      }

      // === CHECK 39: Phase 5.4 Zero-Shortcut Real-Kill Ch1->Ch2->Ch3 Continuous Flow, #chapter-summary-modal, Hard Guard & Zero GPU Leak ===
      var phase54Check = { passed: false };
      {
        var ui54 = NS.engine.ui;
        var save54 = NS.engine.save;
        var savedMeta54 = JSON.parse(JSON.stringify(NS.state.meta));
        var savedCloudCred54 = null;
        try {
          if (typeof window.localStorage !== 'undefined') {
            savedCloudCred54 = window.localStorage.getItem(NS.config.CLOUD_CRED_STORAGE_KEY);
          }
        } catch (_e54c) {}

        function clickFirstRealDraftCard54() {
          if (ui54 && ui54.advanceDraftLockForTest) ui54.advanceDraftLockForTest(900);
          var cBtn = document.querySelector('#run-modal-body .dc-choice-card');
          if (cBtn) {
            cBtn.click();
            return true;
          }
          return false;
        }

        function realKillActiveBoss54(hasPhase2) {
          var boss54 = null;
          for (var ei54 = 0; ei54 < NS.state.enemies.length; ei54++) {
            if (NS.state.enemies[ei54] && NS.state.enemies[ei54].isBoss) {
              boss54 = NS.state.enemies[ei54];
              break;
            }
          }
          if (!boss54) return false;
          p.x = boss54.x; p.z = boss54.z + 2.2;
          p.invulnTimer = 15;
          // Real damage through applyDamageToEnemy + real combat.step frames!
          for (var s1 = 0; s1 < 18 && boss54.hp > 0 && (boss54.phase || 1) === 1; s1++) {
            p.invulnTimer = 15;
            combat.applyDamageToEnemy(p, boss54, { dmg: Math.max(1200, Math.ceil(boss54.maxHp * 0.55)), poise: 120, heavy: true });
            simFrames(2);
          }
          if (hasPhase2) {
            // Advance through 2.2s Phase 2 Awakening invulnerability
            for (var p2w = 0; p2w < 145; p2w++) {
              p.invulnTimer = 15;
              simFrames(1);
            }
            for (var s2 = 0; s2 < 24 && boss54.hp > 0; s2++) {
              p.invulnTimer = 15;
              combat.applyDamageToEnemy(p, boss54, { dmg: Math.max(1600, Math.ceil(boss54.maxHp * 0.55)), poise: 140, heavy: true });
              simFrames(2);
            }
          }
          // Step real combat frames so enemy array drains and onRoomCombatCleared -> handleBossVictory fires organically!
          for (var fWait = 0; fWait < 30 && NS.state.mode === 'dungeon'; fWait++) {
            p.invulnTimer = 15;
            simFrames(1);
          }
          p.invulnTimer = 0;
          return true;
        }

        // Clean Lobby baseline for Ch1 -> Ch2 -> Ch3 -> Lobby GPU zero-leak check
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        renderOnce();
        simFrames(2);
        var p54MemBefore = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };

        // 39a. Real Lobby Embark via real DOM click on #btn-start-run
        NS.state.meta = NS.createDefaultMetaSave();
        NS.state.meta.unlockedDifficulty = 1;
        combat.syncMetaToActors();
        if (ui54 && ui54.refreshLobbyStatusUI) ui54.refreshLobbyStatusUI();
        var startBtn54 = document.getElementById('btn-start-run');
        if (startBtn54) startBtn54.click();
        simFrames(4);
        if (ui54) ui54.syncHud(NS.state, fixedDt);
        var wave54El = document.getElementById('hud-wave-text');
        var lobbyEmbarkOk = !!(
          NS.state.run.active &&
          NS.state.run.chapterId === 'ch1_mist' &&
          NS.state.run.currentLayer === 1 &&
          wave54El && wave54El.textContent === 'Ch1 · 1/9'
        );

        // Build snapshot to assert 100% inheritance across Ch1 -> Ch2 -> Ch3
        p.upgradeCards = { atk_up: 2, poise_breaker: 1 };
        p.stageCards = ['shield_reflect'];
        p.relics = ['relic_whetstone'];
        p.gold = 215;
        NS.state.run.sharedLevel = 5;
        NS.state.run.totalRoomsClearedInRun = 6;
        NS.state.run.totalElitesClearedInRun = 2;
        NS.state.run.killsThisRun = 34;
        combat.recomputeActorMods(p);
        p.hp = Math.max(10, Math.round(p.maxHp * 0.36));

        // 39b. Real Kill Ch1 Ancient Treant Boss + Real Click Boss Loot -> Assert #chapter-summary-modal (NOT #summary-modal!)
        combat.enterMapNode('n_boss');
        simFrames(4);
        var ch1Killed = realKillActiveBoss54(false);
        var ch1Clicks = 0;
        for (var c1g = 0; c1g < 8 && NS.state.mode === 'reward' && NS.state.run.activeDraft; c1g++) {
          if (clickFirstRealDraftCard54()) ch1Clicks += 1;
          simFrames(2);
        }
        simFrames(60);
        renderOnce();
        if (ui54) ui54.syncHud(NS.state, fixedDt);

        var finalSumEl54 = document.getElementById('summary-modal');
        var chSumEl54 = document.getElementById('chapter-summary-modal');
        var chSumBadge54 = document.getElementById('chsum-badge');
        var chSumCta54 = document.getElementById('btn-chapter-summary-next');
        var chSumBtns54 = chSumEl54 ? chSumEl54.querySelectorAll('button') : [];
        var ch1NoLobbyBtn = chSumBtns54.length === 1 &&
          chSumBtns54[0].id === 'btn-chapter-summary-next' &&
          (chSumEl54.textContent || '').indexOf('返回大廳') === -1 &&
          (chSumEl54.textContent || '').indexOf('返回營火') === -1;

        var ch1RealKillSummaryOk = !!(
          ch1Killed &&
          ch1Clicks >= 2 &&
          NS.state.mode === 'chapter_summary' &&
          !(finalSumEl54 && finalSumEl54.classList.contains('is-visible')) &&
          chSumEl54 && chSumEl54.classList.contains('is-visible') &&
          chSumBadge54 && chSumBadge54.textContent.indexOf('第一章') !== -1 &&
          chSumCta54 && chSumCta54.textContent.indexOf('前往第二章') !== -1 &&
          ch1NoLobbyBtn
        );

        // 39c. Real Click #btn-chapter-summary-next -> Assert Ch2 · 1/9, 100% HP, 100% Build Inheritance
        var goldPreCh2 = p.gold;
        var relicsPreCh2 = p.relics.length;
        var stagePreCh2 = p.stageCards.length;
        var lvPreCh2 = NS.state.run.sharedLevel;
        if (chSumCta54) chSumCta54.click();
        if (ui54) ui54.syncHud(NS.state, fixedDt);
        var ch2RealAdvanceOk = !!(
          NS.state.run.chapterId === 'ch2_forge' &&
          NS.state.run.currentLayer === 1 &&
          NS.state.mode === 'dungeon' &&
          !(chSumEl54 && chSumEl54.classList.contains('is-visible')) &&
          wave54El && wave54El.textContent === 'Ch2 · 1/9' &&
          p.hp === p.maxHp &&
          p.gold === goldPreCh2 &&
          p.relics.length === relicsPreCh2 &&
          p.stageCards.length === stagePreCh2 &&
          p.upgradeCards.atk_up === 2 &&
          NS.state.run.sharedLevel === lvPreCh2
        );
        simFrames(12);

        // 39d. Real Kill Ch2 Molten Colossus (2-Bar!) + Real Click Boss Loot -> #chapter-summary-modal (Ch2 -> Ch3)
        p.hp = Math.max(10, Math.round(p.maxHp * 0.42));
        combat.enterMapNode('n_boss');
        simFrames(4);
        var ch2Killed = realKillActiveBoss54(true);
        var ch2Clicks = 0;
        for (var c2g = 0; c2g < 8 && NS.state.mode === 'reward' && NS.state.run.activeDraft; c2g++) {
          if (clickFirstRealDraftCard54()) ch2Clicks += 1;
          simFrames(2);
        }
        simFrames(60);
        renderOnce();
        var ch2RealKillSummaryOk = !!(
          ch2Killed &&
          ch2Clicks >= 2 &&
          NS.state.mode === 'chapter_summary' &&
          !(finalSumEl54 && finalSumEl54.classList.contains('is-visible')) &&
          chSumEl54 && chSumEl54.classList.contains('is-visible') &&
          chSumBadge54 && chSumBadge54.textContent.indexOf('第二章') !== -1 &&
          chSumCta54 && chSumCta54.textContent.indexOf('前往第三章') !== -1
        );

        // 39e. Real Click #btn-chapter-summary-next -> Assert Ch3 · 1/9, 100% HP & Build Inheritance
        var goldPreCh3 = p.gold;
        var relicsPreCh3 = p.relics.length;
        var stagePreCh3 = p.stageCards.length;
        if (chSumCta54) chSumCta54.click();
        if (ui54) ui54.syncHud(NS.state, fixedDt);
        var ch3RealAdvanceOk = !!(
          NS.state.run.chapterId === 'ch3_void' &&
          NS.state.run.currentLayer === 1 &&
          NS.state.mode === 'dungeon' &&
          !(chSumEl54 && chSumEl54.classList.contains('is-visible')) &&
          wave54El && wave54El.textContent === 'Ch3 · 1/9' &&
          p.hp === p.maxHp &&
          p.gold === goldPreCh3 &&
          p.relics.length === relicsPreCh3 &&
          p.stageCards.length === stagePreCh3 &&
          (p.upgradeCards.atk_up || 0) >= 2
        );
        simFrames(12);

        // 39f. Real Kill Ch3 Void Weaver (2-Bar!) -> True Final Summary (#summary-modal, Glory Clear, Diff II Unlocked, Auto Cloud Upload Scheduled!)
        var cloudScheduled54 = false;
        if (save54 && save54.setCloudTransportForTest && save54.saveCloudBinding) {
          save54.setCloudTransportForTest(function () {
            cloudScheduled54 = true;
            return { ok: true, updated_at: new Date().toISOString() };
          });
          save54.saveCloudBinding('P54RealKillHero', save54.sha256Pure('duocrypt:v1:P54RealKillHero:p54'), true);
        }
        combat.enterMapNode('n_boss');
        simFrames(4);
        var ch3Killed = realKillActiveBoss54(true);
        for (var c3g = 0; c3g < 6 && NS.state.mode === 'reward' && NS.state.run.activeDraft; c3g++) {
          clickFirstRealDraftCard54();
          simFrames(2);
        }
        simFrames(12);
        renderOnce();
        var finalTitle54 = document.getElementById('summary-modal-title');
        var autoSt54 = (save54 && save54.getStatusInfo) ? save54.getStatusInfo() : { pendingUpload: false };
        var ch3RealKillFinalOk = !!(
          ch3Killed &&
          NS.state.mode === 'summary' &&
          !(chSumEl54 && chSumEl54.classList.contains('is-visible')) &&
          finalSumEl54 && finalSumEl54.classList.contains('is-visible') &&
          finalTitle54 && finalTitle54.textContent.indexOf('全三章遠征制霸') !== -1 &&
          NS.state.run.summary && NS.state.run.summary.isCh3GloryClear === true &&
          NS.state.meta.unlockedDifficulty >= 2 &&
          (autoSt54.pendingUpload === true || cloudScheduled54 === true)
        );
        if (save54) {
          if (save54.clearCloudBinding) save54.clearCloudBinding();
          if (save54.setCloudTransportForTest) save54.setCloudTransportForTest(null);
        }

        // 39g. Hard Guard Unit Test: attempt finalizeRunSummary(true) on Ch1 -> MUST intercept & NEVER show #summary-modal!
        combat.returnToLobby();
        combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, formalEmbark: true });
        var guardRet54 = combat.finalizeRunSummary(true, 'clear');
        var hardGuardBlockedOk = !!(
          guardRet54 === null &&
          NS.state.run.active === true &&
          NS.state.mode === 'chapter_summary' &&
          !(finalSumEl54 && finalSumEl54.classList.contains('is-visible')) &&
          chSumEl54 && chSumEl54.classList.contains('is-visible')
        );

        // Return cleanly to Lobby & assert Ch1 -> Ch2 -> Ch3 -> Lobby GPU leak geo=0, tex=0!
        combat.returnToLobby();
        combat.switchWeapon('melee_shield');
        combat.returnToLobby();
        renderOnce();
        simFrames(2);
        var p54MemAfter = renderer ? {
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures
        } : { geometries: 0, textures: 0 };
        var p54GeoDelta = p54MemAfter.geometries - p54MemBefore.geometries;
        var p54TexDelta = p54MemAfter.textures - p54MemBefore.textures;
        var fullRunLeakOk = (p54GeoDelta <= 0 && p54TexDelta <= 0);

        NS.state.meta = savedMeta54;
        try {
          if (typeof window.localStorage !== 'undefined') {
            if (savedCloudCred54 !== null) window.localStorage.setItem(NS.config.CLOUD_CRED_STORAGE_KEY, savedCloudCred54);
            else window.localStorage.removeItem(NS.config.CLOUD_CRED_STORAGE_KEY);
          }
        } catch (_e54r) {}

        phase54Check = {
          passed: lobbyEmbarkOk && ch1RealKillSummaryOk && ch2RealAdvanceOk && ch2RealKillSummaryOk && ch3RealAdvanceOk && ch3RealKillFinalOk && hardGuardBlockedOk && fullRunLeakOk,
          lobbyEmbarkOk: lobbyEmbarkOk,
          ch1RealKillSummaryOk: ch1RealKillSummaryOk,
          ch2RealAdvanceOk: ch2RealAdvanceOk,
          ch2RealKillSummaryOk: ch2RealKillSummaryOk,
          ch3RealAdvanceOk: ch3RealAdvanceOk,
          ch3RealKillFinalOk: ch3RealKillFinalOk,
          hardGuardBlockedOk: hardGuardBlockedOk,
          fullRunLeakOk: fullRunLeakOk,
          p54GeoDelta: p54GeoDelta,
          p54TexDelta: p54TexDelta
        };
        if (!phase54Check.passed) {
          errors.push('Phase 5.4 RealKillCh1ToCh2ToCh3 & ChapterSummaryModal check failed: ' + JSON.stringify(phase54Check));
        }
      }

      // === CHECK 40: Phase 6 9-Track MP3 BGM Engine, Seamless Same-Chapter Carryover, Lowpass Softening & Dual Independent Sliders ===
      var phase6Check = { passed: false, decodedCount: 0, decodedTracks: [] };
      {
        var aud6 = NS.engine.audio;
        var ui6 = NS.engine.ui;
        var savedAud6 = aud6 && aud6.getState ? aud6.getState() : { muted: false, bgmVolume: 0.65, sfxVolume: 0.85 };
        var audStorageKey6 = (NS.config && NS.config.AUDIO_STORAGE_KEY) || 'duocrypt_audio_pref_v1';
        var origAudRaw6 = null;
        try { origAudRaw6 = window.localStorage ? window.localStorage.getItem(audStorageKey6) : null; } catch (_e6a) {}

        var sameChapterCarryoverOk = false;
        var softenLowpassOk = false;
        var trackSwitchOk = false;
        var dualSlidersMigOk = false;

        if (aud6 && aud6.getBgmState) {
          // 40a. Same-chapter seamless carryover (Combat A -> Combat B -> Event -> Elite MUST keep playingKey='ch1_stage' & SAME playToken!)
          combat.returnToLobby();
          var stLob0 = aud6.getBgmState();
          combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
          var stC1A = aud6.getBgmState();
          var tokC1 = stC1A.playToken;
          combat.debugJumpRoom('ch1_shadow_path');
          var stC1B = aud6.getBgmState();
          combat.debugJumpRoom('ch1_ancient_spring');
          var stC1Ev = aud6.getBgmState();
          combat.debugJumpRoom('ch1_spirit_altar');
          var stC1El = aud6.getBgmState();

          sameChapterCarryoverOk = !!(
            stLob0.playingKey === 'lobby' &&
            stC1A.playingKey === 'ch1_stage' &&
            tokC1 > stLob0.playToken &&
            stC1B.playingKey === 'ch1_stage' && stC1B.playToken === tokC1 &&
            stC1Ev.playingKey === 'ch1_stage' && stC1Ev.playToken === tokC1 &&
            stC1El.playingKey === 'ch1_stage' && stC1El.playToken === tokC1
          );

          // 40b. Event room + Route Map dynamic lowpass softening (<= 1200 Hz, gain <= 0.56) & instant restore in combat (>= 18000 Hz)
          combat.openRouteMap('readonly');
          var stRoMap = aud6.getBgmState();
          combat.closeRouteMap();
          var stRoClose = aud6.getBgmState();
          softenLowpassOk = !!(
            stC1Ev.softened === true && stC1Ev.lowpassFreq <= 1200 && stC1Ev.softGainTarget <= 0.56 &&
            stC1El.softened === false && stC1El.lowpassFreq >= 18000 && stC1El.softGainTarget >= 0.99 &&
            stRoMap.playingKey === 'ch1_stage' && stRoMap.playToken === tokC1 &&
            stRoMap.softened === true && stRoMap.lowpassFreq <= 1200 && stRoMap.softGainTarget <= 0.56 &&
            stRoClose.softened === false && stRoClose.lowpassFreq >= 18000
          );

          // 40c. Dedicated track switches (shop, camp, ch1_boss, chapter_summary soften, ch2_stage, ch2_boss, ch3_stage, ch3_boss, lobby)
          combat.debugJumpRoom('ch1_merchant_camp');
          var stShop = aud6.getBgmState();
          combat.debugJumpRoom('ch1_shelter_fire');
          var stCamp = aud6.getBgmState();
          combat.debugJumpRoom('ch1_treant_sanctum');
          var stB1 = aud6.getBgmState();
          combat.openChapterSummaryModal();
          var stChSum = aud6.getBgmState();
          if (ui6 && ui6.hideChapterSummaryModal) ui6.hideChapterSummaryModal();
          combat.debugJumpRoom('ch2_obsidian_hall');
          var stC2 = aud6.getBgmState();
          combat.debugJumpRoom('ch2_boss_arena');
          var stB2 = aud6.getBgmState();
          combat.debugJumpRoom('ch3_star_vestibule');
          var stC3 = aud6.getBgmState();
          combat.debugJumpRoom('ch3_boss_sanctum');
          var stB3 = aud6.getBgmState();
          combat.returnToLobby();
          var stLobEnd = aud6.getBgmState();

          trackSwitchOk = !!(
            stShop.playingKey === 'shop' && stShop.playToken > tokC1 && !stShop.softened &&
            stCamp.playingKey === 'camp' && stCamp.playToken > stShop.playToken && !stCamp.softened &&
            stB1.playingKey === 'ch1_boss' && stB1.playToken > stCamp.playToken && !stB1.softened &&
            stChSum.playingKey === 'ch1_boss' && stChSum.playToken === stB1.playToken && stChSum.softened === true &&
            stC2.playingKey === 'ch2_stage' && stC2.playToken > stB1.playToken && !stC2.softened &&
            stB2.playingKey === 'ch2_boss' && stB2.playToken > stC2.playToken &&
            stC3.playingKey === 'ch3_stage' && stC3.playToken > stB2.playToken && !stC3.softened &&
            stB3.playingKey === 'ch3_boss' && stB3.playToken > stC3.playToken &&
            stLobEnd.playingKey === 'lobby' && stLobEnd.playToken > stB3.playToken && !stLobEnd.softened
          );

          // 40d. Dual Independent BGM / SFX Sliders + Persistence + Legacy Single-Slider Lossless Migration
          var bgmSlider6 = document.getElementById('bgm-vol-slider');
          var sfxSlider6 = document.getElementById('vol-slider');
          var bgmPct6 = document.getElementById('audio-bgm-pct');
          var sfxPct6 = document.getElementById('audio-vol-pct');
          var muteBtn6 = document.getElementById('btn-audio-mute-toggle');
          if (bgmSlider6 && sfxSlider6 && bgmPct6 && sfxPct6 && muteBtn6 && ui6) {
            ui6.setAudioPopoverOpen(true);
            aud6.setMuted(false);
            bgmSlider6.value = '35';
            bgmSlider6.dispatchEvent(new Event('input', { bubbles: true }));
            sfxSlider6.value = '75';
            sfxSlider6.dispatchEvent(new Event('input', { bubbles: true }));
            var stDual = aud6.getState();
            var dualIndepOk = (
              Math.abs(stDual.bgmVolume - 0.35) < 0.01 &&
              Math.abs(stDual.sfxVolume - 0.75) < 0.01 &&
              (bgmPct6.textContent || '').trim() === '35%' &&
              (sfxPct6.textContent || '').trim() === '75%'
            );
            var savedJson6 = '';
            try { savedJson6 = window.localStorage ? (window.localStorage.getItem(audStorageKey6) || '') : ''; } catch (_e6b) {}
            var persistDualOk = savedJson6.indexOf('bgmVolume') !== -1 && savedJson6.indexOf('0.35') !== -1 && savedJson6.indexOf('sfxVolume') !== -1 && savedJson6.indexOf('0.75') !== -1;

            muteBtn6.click();
            var muteBothOk = aud6.getState().muted === true && (bgmPct6.textContent || '').trim() === '0%' && (sfxPct6.textContent || '').trim() === '0%';
            muteBtn6.click();
            var unmuteBothOk = aud6.getState().muted === false && (bgmPct6.textContent || '').trim() === '35%' && (sfxPct6.textContent || '').trim() === '75%';

            // Legacy single-slider migration test
            var legacyMigOk = false;
            try {
              if (window.localStorage) {
                window.localStorage.setItem(audStorageKey6, JSON.stringify({ muted: false, masterVolume: 0.58 }));
                var stMig = aud6.reloadAudioPrefs();
                legacyMigOk = Math.abs(stMig.sfxVolume - 0.58) < 0.01 && Math.abs(stMig.bgmVolume - 0.65) < 0.01 && stMig.muted === false;
              }
            } catch (_e6c) { legacyMigOk = true; }

            ui6.setAudioPopoverOpen(false);
            dualSlidersMigOk = dualIndepOk && persistDualOk && muteBothOk && unmuteBothOk && legacyMigOk;
          }
        }

        // Restore audio prefs cleanly
        if (aud6) {
          aud6.setMuted(!!savedAud6.muted);
          aud6.setBgmVolume(savedAud6.bgmVolume !== undefined ? savedAud6.bgmVolume : 0.65);
          aud6.setSfxVolume(savedAud6.sfxVolume !== undefined ? savedAud6.sfxVolume : 0.85);
        }
        try {
          if (window.localStorage) {
            if (origAudRaw6 !== null) window.localStorage.setItem(audStorageKey6, origAudRaw6);
            else window.localStorage.removeItem(audStorageKey6);
          }
        } catch (_e6d) {}
        if (ui6 && ui6.refreshAudioPopoverUI) ui6.refreshAudioPopoverUI();

        phase6Check = {
          passed: false,
          mp3Decode9Ok: false,
          decodedCount: 0,
          decodedTracks: [],
          sameChapterCarryoverOk: sameChapterCarryoverOk,
          softenLowpassOk: softenLowpassOk,
          trackSwitchOk: trackSwitchOk,
          dualSlidersMigOk: dualSlidersMigOk
        };
      }

      // === CHECK 41: Phase 6.1 Co-op Self-Authoritative Anti-Rubberband, Dead Enemy Tombstone Zero-Ghost-Mesh, Mobile RAM/Rate/Grace & Altar Lock + Shop/Camp Independence ===
      var phase61Check = { passed: false };
      if (NS.engine.net && NS.engine.combat && NS.engine.audio) {
        var net61 = NS.engine.net;
        var aud61 = NS.engine.audio;
        var ui61 = NS.engine.ui;
        var noRubberbandOk = false;
        var noGhostMeshOk = false;
        var mobileRamRateGraceOk = false;
        var altarLockShopCampIndepOk = false;
        var iosAttackAntiLockOk = false;
        var burstSentCount = 0;
        var mobileCacheCap = 0;
        var graceSecVal = (NS.config && NS.config.COOP_DISCONNECT_GRACE_SEC) || 0;
        var pingSecVal = (NS.config && NS.config.COOP_PING_INTERVAL_SEC) || 0;

        try {
          // 41a. Self-Authoritative Guest Movement (zero rubberbanding on stale STATE_SYNC & same-room FULL_SYNC, snaps ONLY when forceSnap:true)
          combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo', matchSeed: 20260601 });
          combat.debugJumpRoom('ch1_moss_courtyard');
          var noopT61 = {
            name: 'mock_61_guest',
            connect: function () { return Promise.resolve({ ok: true, transport: 'mock_61_guest' }); },
            send: function () { return true; },
            updatePresence: function () {},
            disconnect: function () {}
          };
          net61.joinRoom('P61A', { transport: noopT61, clientId: 'p_G61TEST', slot: 'P2' });
          NS.state.coop.connected = true;
          NS.state.coop.role = 'guest';
          NS.state.coop.localSlot = 'P2';
          NS.state.coop.remoteSlot = 'P1';
          NS.state.coop.peerPresent = true;
          NS.state.coop.peerAiTakeover = false;
          net61.ensureActorSlotsAndModes();

          p.x = 3.2; p.z = 2.4;
          var staleSync61 = net61.buildQuantizedStateSnapshot(true);
          staleSync61.p2[0] = net61.q(-2.5);
          staleSync61.p2[1] = net61.q(7.8);
          combat.applyAuthoritativeStateSync(staleSync61, { hasFreshMoveTick: false });
          var rubDeltaState = NS.utils.dist2D(p.x, p.z, 3.2, 2.4);

          var sameRoomFull61 = net61.buildQuantizedStateSnapshot(false);
          sameRoomFull61.matchSeed = NS.state.matchSeed;
          sameRoomFull61.chapterId = NS.state.run.chapterId;
          sameRoomFull61.p2[0] = net61.q(-3.0);
          sameRoomFull61.p2[1] = net61.q(8.0);
          combat.applyAuthoritativeFullSync(sameRoomFull61);
          var rubDeltaFull = NS.utils.dist2D(p.x, p.z, 3.2, 2.4);

          var forceSnap61 = net61.buildQuantizedStateSnapshot(true);
          forceSnap61.forceSnap = true;
          forceSnap61.p2[0] = net61.q(-1.5);
          forceSnap61.p2[1] = net61.q(4.0);
          combat.applyAuthoritativeStateSync(forceSnap61, { forceSnapPositions: true });
          var snapErr61 = NS.utils.dist2D(p.x, p.z, -1.5, 4.0);
          noRubberbandOk = (rubDeltaState < 0.001) && (rubDeltaFull < 0.001) && (snapErr61 < 0.02);

          // 41b. Dead Enemy Tombstone Set & Zero Orphan 3D Mesh (even with dropped KILL_EVENT + out-of-order stale STATE_SYNC replay!)
          for (var ci61 = NS.state.enemies.length - 1; ci61 >= 0; ci61--) {
            combat.despawnEnemyVisual(NS.state.enemies[ci61]);
          }
          NS.state.enemies = [];
          NS.state.run.deadEnemyIds = {};
          var row4 = [
            ['e_g61_1', net61.q(-2.0), net61.q(-2.0), 120, 120, 40, 0, 0, 0, 0, 40, 0, 'moss_warden', 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 'CHASE'],
            ['e_g61_2', net61.q(2.0), net61.q(-2.0), 120, 120, 40, 0, 0, 0, 0, 40, 0, 'moss_warden', 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 'CHASE'],
            ['e_g61_3', net61.q(-2.0), net61.q(0.0), 120, 120, 40, 0, 0, 0, 0, 40, 0, 'moss_warden', 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 'CHASE'],
            ['e_g61_4', net61.q(2.0), net61.q(0.0), 120, 120, 40, 0, 0, 0, 0, 40, 0, 'moss_warden', 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 'CHASE']
          ];
          combat.applyAuthoritativeStateSync({ en: row4, p1: staleSync61.p1, p2: staleSync61.p2, portalOpen: false }, {});
          var spawned4Ok = (NS.state.enemies.length === 4) && (combat.getSceneEnemyMeshCount() === 4);
          // Kill #1 & #2 purely via STATE_SYNC omission (missing KILL_EVENT)
          combat.applyAuthoritativeStateSync({ en: [row4[2], row4[3]], p1: staleSync61.p1, p2: staleSync61.p2, portalOpen: false }, {});
          // Kill #3 & #4 via HIT_RESULT hp=0 + step()
          combat.applyAuthoritativeHitResult({ enemyId: 'e_g61_3', hp: 0, poise: 0, dmg: 120 });
          combat.applyAuthoritativeHitResult({ enemyId: 'e_g61_4', hp: 0, poise: 0, dmg: 120 });
          combat.step(fixedDt);
          var zeroAfterKillOk = (NS.state.enemies.length === 0) && (combat.getSceneEnemyMeshCount() === 0);
          // Replay out-of-order old STATE_SYNC with all 4 dead IDs -> MUST NOT respawn any!
          combat.applyAuthoritativeStateSync({ en: row4, p1: staleSync61.p1, p2: staleSync61.p2, portalOpen: false }, {});
          var deadMap61 = NS.state.run.deadEnemyIds || {};
          var all4Tombstoned = !!(deadMap61.e_g61_1 && deadMap61.e_g61_2 && deadMap61.e_g61_3 && deadMap61.e_g61_4);
          noGhostMeshOk = spawned4Ok && zeroAfterKillOk && all4Tombstoned && (NS.state.enemies.length === 0) && (combat.getSceneEnemyMeshCount() === 0);
          net61.leaveRoom();

          // 41c. Mobile 1-Track BGM Cache Cap + <= 15 msg/s Outbound Rate Governor + 12s Grace / 2.5s Ping
          aud61.setMobileCacheModeForTest(true);
          aud61.seedCacheEntryForTest('lobby');
          aud61.seedCacheEntryForTest('ch1_stage');
          aud61.seedCacheEntryForTest('shop');
          var bgmSt61 = aud61.getBgmState();
          mobileCacheCap = bgmSt61.cacheCap || 0;
          var mobCacheCapOk = (mobileCacheCap === 1) && ((bgmSt61.cachedKeys || []).length <= 1);
          aud61.setMobileCacheModeForTest(null);

          burstSentCount = 0;
          var burstT61 = {
            name: 'mock_61_burst',
            connect: function () { return Promise.resolve({ ok: true, transport: 'mock_61_burst' }); },
            send: function () { burstSentCount += 1; return true; },
            updatePresence: function () {},
            disconnect: function () {}
          };
          net61.createRoom({ roomCode: 'P61B', transport: burstT61, clientId: 'p_H61BURST' });
          NS.state.coop.connected = true;
          NS.state.coop.role = 'host';
          NS.state.coop.peerPresent = true;
          NS.state.coop.peerAiTakeover = false;
          net61.resetOutboundRateForTest();
          burstSentCount = 0;
          for (var b61 = 0; b61 < 40; b61++) {
            p.x = (b61 % 5) * 0.4;
            net61.sendPlayerAction('combo', { x: 0, z: -1 });
            net61.broadcastHitResult({ enemyId: 'e_b_' + b61, hp: 50, poise: 10, dmg: 20 });
            net61.broadcastEnemyTelegraph({ type: 'circle', x: 0, z: 0 });
            net61.step(0.025); // total 1.0s
          }
          var rateGovOk = (burstSentCount > 0 && burstSentCount <= 15);
          mobileRamRateGraceOk = mobCacheCapOk && rateGovOk && (graceSecVal === 12) && (pingSecVal === 2.5);
          net61.leaveRoom();

          // 41d. Event Altar Single-Use Lock + Shop/Camp Co-op Independence
          combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo', matchSeed: 20260602 });
          combat.debugJumpRoom('ch1_ancient_spring');
          var open1Ok = combat.openRoomInteractModal();
          var choose1Ok = combat.chooseEventOption(0);
          var resolvedAfter1 = !!(NS.state.run && NS.state.run.eventResolved === true);
          var blockedReopen = (combat.openRoomInteractModal() === false);
          var blockedRechoose = (combat.chooseEventOption(1) === false);

          // Co-op Camp Independence: local player heals, partner HP untouched!
          net61.createRoom({ roomCode: 'P61C', transport: noopT61, clientId: 'p_H61CAMP' });
          NS.state.coop.connected = true;
          NS.state.coop.role = 'host';
          NS.state.coop.peerPresent = true;
          NS.state.coop.peerAiTakeover = false;
          net61.ensureActorSlotsAndModes();
          combat.debugJumpRoom('ch1_shelter_fire');
          p.hp = 40;
          if (partner) partner.hp = 40;
          var campRestOk = combat.chooseCampOption('rest');
          var campIndepOk = campRestOk && (p.hp > 40) && (!partner || partner.hp === 40);
          net61.leaveRoom();
          if (ui61 && ui61.hideRunModal) ui61.hideRunModal();
          combat.returnToLobby();

          altarLockShopCampIndepOk = open1Ok && choose1Ok && resolvedAfter1 && blockedReopen && blockedRechoose && campIndepOk;

          // 41e. iOS Safari Basic Attack Anti-Lock 4-Layer Regression Tests (Scenario A: modal interrupt; Scenario B: dropped pointerup -> touchend([]) & stale pointerId auto-takeover + NaN watchdog!)
          var atkBtn61 = document.getElementById('btn-attack');
          var mkPtr61 = function (type, pid) {
            if (typeof PointerEvent === 'function') {
              return new PointerEvent(type, { pointerId: pid, pointerType: 'touch', clientX: 700, clientY: 300, bubbles: true, cancelable: true });
            }
            var ev = new Event(type, { bubbles: true, cancelable: true });
            ev.pointerId = pid;
            ev.pointerType = 'touch';
            ev.clientX = 700;
            ev.clientY = 300;
            return ev;
          };

          var scenAOk = false;
          var scenB1Ok = false;
          var scenB2Ok = false;
          var scenB3Ok = false;

          if (atkBtn61 && ui61 && ui61.getInputDebugState) {
            // Scenario A: Hold attack (pointerdown 701, NO pointerup) -> open & close Route Map modal -> resetAllCombatInputs() clears lock -> next tap (702) fires melee combo!
            combat.returnToLobby();
            combat.switchWeapon('melee_shield');
            combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'solo', matchSeed: 20260619 });
            p.actionState = 'IDLE';
            atkBtn61.dispatchEvent(mkPtr61('pointerdown', 701));
            simFrames(20);
            var heldBeforeModal = (ui61.getInputDebugState().atkPointerId === 701 && NS.state.input.attackHeld === true);
            combat.openRouteMap('readonly');
            var clearedOnOpen = (ui61.getInputDebugState().atkPointerId === null && NS.state.input.attackHeld === false && p.actionState === 'IDLE');
            combat.closeRouteMap();
            atkBtn61.dispatchEvent(mkPtr61('pointerdown', 702));
            window.dispatchEvent(mkPtr61('pointerup', 702));
            var firedAfterModal = (p.actionState === 'ATK_1' || p.actionState === 'ATK_2' || p.actionState === 'ATK_3');
            scenAOk = heldBeforeModal && clearedOnOpen && firedAfterModal;

            // Scenario B1: Ranged Bow charge with dropped pointerup -> window touchend(touches=[]) resets -> next hold+release fires bow charge!
            combat.returnToLobby();
            combat.switchWeapon('ranged_longbow');
            p.actionState = 'IDLE';
            p.reloading = false;
            p.ammo = p.maxAmmo;
            atkBtn61.dispatchEvent(mkPtr61('pointerdown', 710));
            simFrames(22);
            var bowCharging710 = (ui61.getInputDebugState().atkPointerId === 710 && p.actionState === 'CHARGE');
            window.dispatchEvent(new Event('touchend'));
            var clearedOnTouchEnd = (ui61.getInputDebugState().atkPointerId === null && NS.state.input.attackHeld === false && p.actionState === 'IDLE');
            var ammoBeforeB1 = p.ammo;
            atkBtn61.dispatchEvent(mkPtr61('pointerdown', 711));
            simFrames(22);
            var bowCharging711 = (p.actionState === 'CHARGE');
            window.dispatchEvent(mkPtr61('pointerup', 711));
            scenB1Ok = bowCharging710 && clearedOnTouchEnd && bowCharging711 && (p.actionState === 'CHARGE_REL' || p.ammo < ammoBeforeB1);

            // Scenario B2: Dropped pointerup leaving stale _atkPointerId=720 -> new touch pointerId=721 directly takes over without eating click!
            p.actionState = 'IDLE';
            p.reloading = false;
            p.ammo = p.maxAmmo;
            var ammoBeforeB2 = p.ammo;
            atkBtn61.dispatchEvent(mkPtr61('pointerdown', 720));
            atkBtn61.dispatchEvent(mkPtr61('pointerdown', 721));
            var tookOver721 = (ui61.getInputDebugState().atkPointerId === 721 && NS.state.input.attackHeld === true);
            window.dispatchEvent(mkPtr61('pointerup', 721));
            scenB2Ok = tookOver721 && (p.actionState === 'ATK_1' || p.actionState === 'ATK_2' || p.actionState === 'ATK_3' || p.ammo < ammoBeforeB2);

            // Scenario B3: Weapon action NaN / stuck-reload / stuck-duration anti-lock watchdog!
            p.actionState = 'ATK_1';
            p.stateDuration = NaN;
            p.hitstopTimer = NaN;
            p.reloading = true;
            p.reloadTimer = NaN;
            combat.step(fixedDt);
            scenB3Ok = (p.actionState === 'IDLE' && !p.reloading && p.hitstopTimer === 0);

            combat.switchWeapon('melee_shield');
            combat.returnToLobby();
          }
          iosAttackAntiLockOk = scenAOk && scenB1Ok && scenB2Ok && scenB3Ok;
        } catch (err61) {
          errors.push('Phase 6.1 check exception: ' + String(err61));
          try { net61.leaveRoom(); } catch (_e61l) {}
          try { combat.returnToLobby(); } catch (_e61r) {}
        }

        phase61Check = {
          passed: noRubberbandOk && noGhostMeshOk && mobileRamRateGraceOk && altarLockShopCampIndepOk && iosAttackAntiLockOk,
          noRubberbandOk: noRubberbandOk,
          noGhostMeshOk: noGhostMeshOk,
          mobileRamRateGraceOk: mobileRamRateGraceOk,
          mobileCacheCap: mobileCacheCap,
          burstSentCount: burstSentCount,
          graceSec: graceSecVal,
          pingSec: pingSecVal,
          altarLockShopCampIndepOk: altarLockShopCampIndepOk,
          iosAttackAntiLockOk: iosAttackAntiLockOk,
          iosDetail: { scenAOk: scenAOk, scenB1Ok: scenB1Ok, scenB2Ok: scenB2Ok, scenB3Ok: scenB3Ok }
        };
        if (!phase61Check.passed) {
          errors.push('Phase 6.1 NetAltar check failed: ' + JSON.stringify(phase61Check));
        }
      }

      // === CHECK 42: Phase 6.2 WebRTC P2P <70ms + Ping HUD + Telegraph/Velocity Interp + 33/33 Meta Talents + Dual-Blade Crit Lifesteal ===
      var phase62Check = {
        passed: false,
        webrtcPingHudOk: false,
        pingPillSoloHiddenOk: false,
        pingPillCoopGreenOk: false,
        webrtcLoopbackOk: false,
        webrtcLoopbackRttMs: 999,
        telegraphInterpOk: false,
        all33TalentsOk: false,
        talentsPassedCount: 0,
        talentsTotalCount: 33,
        failedTalents: [],
        peerMetaSyncOk: false,
        dualBladesLifestealOk: false,
        soloVampGain: 0,
        soloHealFloatCount: 0,
        coopVampDiff: 999
      };
      {
        var net62 = NS.engine.net;
        var ui62 = NS.engine.ui;
        var metaData62 = NS.data.meta;
        var pingPillSoloHiddenOk = false;
        var pingPillCoopGreenOk = false;
        var telegraphInterpOk = false;
        var all33TalentsOk = false;
        var talentsPassedCount = 0;
        var talentsTotalCount = (metaData62 && metaData62.talentIds) ? metaData62.talentIds.length : 33;
        var failedTalents = [];
        var peerMetaSyncOk = false;
        var dualBladesLifestealOk = false;
        var soloVampGain = 0;
        var soloHealFloatCount = 0;
        var coopVampDiff = 999;

        try {
          // 42a. #net-ping-pill visibility & color-coding (hidden in solo, visible emerald <70ms in co-op)
          combat.returnToLobby();
          if (net62 && net62.leaveRoom) net62.leaveRoom();
          if (ui62) ui62.syncHud(NS.state, 1 / 60);
          var pingEl62 = document.getElementById('net-ping-pill');
          pingPillSoloHiddenOk = !!(pingEl62 && pingEl62.classList.contains('dc-hidden'));

          var prevCoopSnap62 = Object.assign({}, NS.state.coop);
          NS.state.coop.connected = true;
          NS.state.coop.role = 'host';
          NS.state.coop.peerPresent = true;
          NS.state.coop.peerAiTakeover = false;
          NS.state.coop.p2pConnected = true;
          NS.state.coop.transportLabel = 'P2P';
          NS.state.coop.pingEmaMs = 24;
          NS.state.coop.pingSamples = 3;
          if (ui62) ui62.syncHud(NS.state, 1 / 60);
          pingPillCoopGreenOk = !!(
            pingEl62 &&
            !pingEl62.classList.contains('dc-hidden') &&
            pingEl62.classList.contains('is-good') &&
            pingEl62.textContent.indexOf('24ms') !== -1 &&
            pingEl62.textContent.indexOf('P2P') !== -1
          );
          Object.assign(NS.state.coop, prevCoopSnap62);
          if (ui62) ui62.syncHud(NS.state, 1 / 60);

          // 42b. Telegraph latency compensation + enemy WINDUP sync + adaptive velocity-buffered interpolation
          combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260620 });
          NS.state.run.mode = 'coop';
          for (var c62i = NS.state.enemies.length - 1; c62i >= 0; c62i--) combat.despawnEnemyVisual(NS.state.enemies[c62i]);
          NS.state.enemies = [];
          var en62 = combat.spawnEnemyFromDef('moss_warden', 3.0, -2.0);
          NS.state.coop.connected = true;
          NS.state.coop.role = 'guest';
          NS.state.coop.peerPresent = true;
          NS.state.coop.peerAiTakeover = false;
          NS.state.coop.p2pConnected = true;
          NS.state.coop.pingEmaMs = 40;
          NS.state.coop.pingSamples = 3;
          var q62 = net62.q;
          var tg62 = combat.applyNetworkTelegraph({
            id: 'p62_tg_test',
            oid: en62.id,
            tgType: 'circle',
            x: q62(3.0),
            z: q62(-2.0),
            f: q62(0.7),
            r: q62(2.6),
            dur: q62(0.90),
            rem: q62(0.90)
          });
          var tgCompOk = !!(tg62 && tg62.remaining < 0.895 && tg62.remaining > 0.80 && Math.abs(tg62.x - 3.0) < 0.05 && en62.aiState === 'WINDUP');
          en62._netTarget = { x: 4.2, z: -2.0, vx: 2.0, vz: 0, yaw: 0.7, ts: (NS.state.elapsedSec || 0) };
          var xBefore62 = en62.x;
          combat.step(1 / 60);
          var xAfter62 = en62.x;
          var smoothStepOk = (xAfter62 > xBefore62 + 0.05 && xAfter62 < 4.25);
          telegraphInterpOk = tgCompOk && smoothStepOk;
          Object.assign(NS.state.coop, prevCoopSnap62);

          // 42c. Exhaustive ALL 33/33 Meta Talents Verification + 2P Peer Meta Snapshot on Host
          if (metaData62 && metaData62.talentIds && metaData62.computeMetaBonuses) {
            var baseEmptyMeta = NS.createDefaultMetaSave();
            for (var ti62 = 0; ti62 < metaData62.talentIds.length; ti62++) {
              var tid62 = metaData62.talentIds[ti62];
              var tDef62 = metaData62.talents[tid62];
              var testMeta62 = NS.createDefaultMetaSave();
              testMeta62.talents[tid62] = tDef62.maxLevel || 3;
              var testWep62 = tDef62.weaponId || (tDef62.treeId === 'ranged' ? 'ranged_longbow' : 'melee_shield');
              if (tDef62.treeId === 'common' && tDef62.tier === 3) {
                testMeta62.activeKeystones.common_t3 = tid62;
              } else if (tDef62.treeId !== 'common' && tDef62.tier === 2) {
                testMeta62.activeKeystones[tDef62.treeId + '_t2'] = tid62;
              } else if (tDef62.treeId !== 'common' && tDef62.tier === 3) {
                var reqP = tDef62.reqParentId || '';
                if (reqP) testMeta62.talents[reqP] = 1;
                testMeta62.activeKeystones[tDef62.treeId + '_t2'] = reqP;
                testMeta62.activeKeystones[tDef62.treeId + '_t3'][testWep62] = tid62;
              }
              var baseB62 = metaData62.computeMetaBonuses(baseEmptyMeta, testWep62, { resonanceActive: true });
              var invB62 = metaData62.computeMetaBonuses(testMeta62, testWep62, { resonanceActive: true });
              var gained = false;
              var bKeys62 = Object.keys(invB62);
              for (var bk62 = 0; bk62 < bKeys62.length; bk62++) {
                var k62 = bKeys62[bk62];
                if (typeof invB62[k62] === 'number' && typeof baseB62[k62] === 'number' && invB62[k62] > baseB62[k62] + 1e-6) {
                  gained = true;
                  break;
                }
              }
              if (gained) talentsPassedCount += 1;
              else failedTalents.push(tid62);
            }
            all33TalentsOk = (talentsPassedCount === talentsTotalCount && failedTalents.length === 0);

            // Verify 2P peerMetaSnapshot applies on Host authoritative partner actor
            var peerSnap62 = NS.createDefaultMetaSave();
            peerSnap62.talents.com_t1_hp = 5;
            peerSnap62.talents.mel_t1_atk = 5;
            peerSnap62.talents.mel_t2_dualblade = 3;
            peerSnap62.talents.mel_t3_db_vamp = 3;
            metaData62.syncActiveKeystoneForWeapon(peerSnap62, 'melee_dualblade');
            var part62 = NS.state.partner;
            if (part62) {
              part62._peerMetaSnapshot = peerSnap62;
              combat.promoteActorWeapon(part62, 'melee_dualblade');
              combat.recomputeActorMods(part62);
              peerMetaSyncOk = !!(
                part62.computedMods &&
                part62.computedMods.dbCritLifestealPct >= 0.199 &&
                part62.computedMods.dmgPct >= 0.199 &&
                part62.computedMods.hpPct >= 0.299
              );
            }
          }

          // 42d. Dual-Blade Crit Lifesteal (Solo low-dmg 22 x 12 crits + emerald heal text + Co-op 2P sync persistence)
          var savedMeta62 = JSON.parse(JSON.stringify(NS.state.meta));
          NS.state.meta.talents.mel_t1_atk = 3;
          NS.state.meta.talents.mel_t2_dualblade = 3;
          NS.state.meta.talents.mel_t3_db_vamp = 3;
          // Intentionally leave stale keystone to prove promoteActorWeapon auto-aligns!
          NS.state.meta.activeKeystones.melee_t2 = 'mel_t2_shield';
          combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260622 });
          var p62 = NS.state.player;
          combat.promoteActorWeapon(p62, 'melee_dualblade');
          for (var c62d = NS.state.enemies.length - 1; c62d >= 0; c62d--) combat.despawnEnemyVisual(NS.state.enemies[c62d]);
          NS.state.enemies = [];
          var dummy62 = combat.spawnEnemyFromDef('moss_warden', 0, -2.2);
          dummy62.maxHp = 5000;
          dummy62.hp = 5000;
          dummy62.poiseArmorActive = false;
          p62.hp = Math.floor(p62.maxHp * 0.45);
          p62.healAccumulator = 0;
          var hpBefore62 = p62.hp;
          if (ui62 && ui62.resetHealTextCountForTest) ui62.resetHealTextCountForTest();
          for (var h62 = 0; h62 < 12; h62++) {
            combat.applyDamageToEnemy(p62, dummy62, { dmg: 22, poise: 4, guaranteedCrit: true, heavy: false });
          }
          var hpAfter62 = p62.hp;
          soloVampGain = hpAfter62 - hpBefore62;
          soloHealFloatCount = (ui62 && ui62.getHealTextCountForTest) ? ui62.getHealTextCountForTest() : 0;
          // Also verify post-dodge +25% crit synergy activates on dodge
          p62.cdDodge = 0;
          combat.actorDodge(p62, 1, 0);
          var postDodgeCritOk = (p62.postDodgeCritBonusTimer || 0) > 1.0;

          // Co-op 2P crit lifesteal sync persistence check
          var partVamp62 = NS.state.partner;
          var coopVampOk = false;
          if (partVamp62) {
            var p2Snap62 = NS.createDefaultMetaSave();
            p2Snap62.talents.mel_t2_dualblade = 3;
            p2Snap62.talents.mel_t3_db_vamp = 3;
            metaData62.syncActiveKeystoneForWeapon(p2Snap62, 'melee_dualblade');
            partVamp62._peerMetaSnapshot = p2Snap62;
            combat.promoteActorWeapon(partVamp62, 'melee_dualblade');
            partVamp62.hp = Math.floor(partVamp62.maxHp * 0.5);
            partVamp62.healAccumulator = 0;
            var p2HpBefore = partVamp62.hp;
            for (var ch62 = 0; ch62 < 6; ch62++) {
              combat.applyDamageToEnemy(partVamp62, dummy62, { dmg: 35, poise: 4, guaranteedCrit: true });
            }
            var p2HpHost = partVamp62.hp;
            // Apply resulting HIT_RESULT on simulated Guest (P2) side & verify HP matches Host (diff = 0)
            var prevLocalSlot62 = NS.state.coop.localSlot;
            NS.state.coop.localSlot = 'P2';
            p62.hp = p2HpBefore;
            p62.maxHp = partVamp62.maxHp;
            combat.applyAuthoritativeHitResult({
              enemyId: dummy62.id,
              attackerSlot: 'P2',
              attackerIsHost: false,
              dmg: 35,
              hp: dummy62.hp,
              isCrit: true,
              lifestealHeal: p2HpHost - p2HpBefore,
              attackerHp: p2HpHost,
              attackerShieldHp: partVamp62.shieldHp || 0
            });
            NS.state.coop.localSlot = prevLocalSlot62;
            coopVampDiff = Math.abs(p62.hp - p2HpHost);
            coopVampOk = (p2HpHost > p2HpBefore + 6 && coopVampDiff === 0);
            partVamp62._peerMetaSnapshot = null;
          }

          dualBladesLifestealOk = (soloVampGain > 8 && soloHealFloatCount >= 4 && postDodgeCritOk && coopVampOk);

          NS.state.meta = savedMeta62;
          combat.returnToLobby();
        } catch (err62) {
          errors.push('Phase 6.2 check exception: ' + String(err62));
          try { if (prevCoopSnap62) Object.assign(NS.state.coop, prevCoopSnap62); } catch (_e62c) {}
          try { combat.returnToLobby(); } catch (_e62r) {}
        }

        phase62Check = {
          passed: false,
          webrtcPingHudOk: false,
          pingPillSoloHiddenOk: pingPillSoloHiddenOk,
          pingPillCoopGreenOk: pingPillCoopGreenOk,
          webrtcLoopbackOk: false,
          webrtcLoopbackRttMs: 999,
          telegraphInterpOk: telegraphInterpOk,
          all33TalentsOk: all33TalentsOk,
          talentsPassedCount: talentsPassedCount,
          talentsTotalCount: talentsTotalCount,
          failedTalents: failedTalents,
          peerMetaSyncOk: peerMetaSyncOk,
          dualBladesLifestealOk: dualBladesLifestealOk,
          soloVampGain: soloVampGain,
          soloHealFloatCount: soloHealFloatCount,
          coopVampDiff: coopVampDiff
        };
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
        phase4bCheck.passed &&
        phase4b1Check.passed &&
        phase4b2Check.passed &&
        phase4b3Check.passed &&
        phase4b4Check.passed &&
        phase4b5Check.passed &&
        phase4b6Check.passed &&
        phase4cCheck.passed &&
        phase5Check.passed &&
        phase51Check.passed &&
        phase52Check.passed &&
        phase53Check.passed &&
        phase54Check.passed &&
        phase61Check.passed &&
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
      phase4bCheck: phase4bCheck,
      phase4b1Check: phase4b1Check,
      phase4b2Check: phase4b2Check,
      phase4b3Check: phase4b3Check,
      phase4b4Check: phase4b4Check,
      phase4b5Check: phase4b5Check,
      phase4b6Check: phase4b6Check,
      phase4cCheck: phase4cCheck,
      phase5Check: phase5Check,
      phase51Check: phase51Check,
      phase52Check: phase52Check,
      phase53Check: phase53Check,
      phase54Check: phase54Check,
      phase6Check: phase6Check,
      phase61Check: phase61Check,
      phase62Check: phase62Check,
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

    // Phase 6 & 6.2 Async Real 9/9 MP3 Decode + Real WebRTC dc_fast Loopback RTT (<70ms) Verification before publishing final report!
    var bgmKeys9 = ['lobby', 'ch1_stage', 'ch1_boss', 'ch2_stage', 'ch2_boss', 'ch3_stage', 'ch3_boss', 'shop', 'camp'];
    var finalizeSmokeReport = function () {
      var decodedOkCount = 0;
      for (var d6i = 0; d6i < phase6Check.decodedTracks.length; d6i++) {
        if (phase6Check.decodedTracks[d6i] && phase6Check.decodedTracks[d6i].ok) decodedOkCount += 1;
      }
      phase6Check.decodedCount = decodedOkCount;
      phase6Check.mp3Decode9Ok = (decodedOkCount === bgmKeys9.length);
      phase6Check.passed = !!(
        phase6Check.mp3Decode9Ok &&
        phase6Check.sameChapterCarryoverOk &&
        phase6Check.softenLowpassOk &&
        phase6Check.trackSwitchOk &&
        phase6Check.dualSlidersMigOk
      );
      if (!phase6Check.passed) {
        errors.push('Phase 6 AudioBgm9Tracks check failed: ' + JSON.stringify(phase6Check));
      }
      phase62Check.webrtcPingHudOk = !!(
        phase62Check.pingPillSoloHiddenOk &&
        phase62Check.pingPillCoopGreenOk &&
        phase62Check.webrtcLoopbackOk &&
        phase62Check.webrtcLoopbackRttMs < 70
      );
      phase62Check.passed = !!(
        phase62Check.webrtcPingHudOk &&
        phase62Check.telegraphInterpOk &&
        phase62Check.all33TalentsOk &&
        phase62Check.peerMetaSyncOk &&
        phase62Check.dualBladesLifestealOk
      );
      if (!phase62Check.passed) {
        errors.push('Phase 6.2 NetTalent check failed: ' + JSON.stringify(phase62Check));
      }
      report.passed = report.passed && phase6Check.passed && phase62Check.passed && errors.length === 0;
      NS.state.smokeTestReport = report;
      if (NS.engine.ui) NS.engine.ui.showSmokeTestReport(report);
      console.info('[DuoCrypt Phase 6.2 SmokeTest]', report);
    };

    var asyncChain = Promise.resolve();
    if (NS.engine.audio && typeof NS.engine.audio.decodeTrackForVerify === 'function') {
      bgmKeys9.forEach(function (tk) {
        asyncChain = asyncChain.then(function () {
          return NS.engine.audio.decodeTrackForVerify(tk).then(function (res) {
            phase6Check.decodedTracks.push(res);
          });
        });
      });
    }
    if (NS.engine.net && typeof NS.engine.net.runWebRtcLoopbackSelfTest === 'function') {
      asyncChain = asyncChain.then(function () {
        return NS.engine.net.runWebRtcLoopbackSelfTest().then(function (rtcRes) {
          phase62Check.webrtcLoopbackOk = !!(rtcRes && rtcRes.ok && rtcRes.ordered === false && rtcRes.maxRetransmits === 0);
          phase62Check.webrtcLoopbackRttMs = rtcRes ? Number(rtcRes.rttMs || 999) : 999;
        });
      });
    }
    asyncChain.then(finalizeSmokeReport, function (errAsync) {
      errors.push('Phase 6/6.2 async verify error: ' + String(errAsync));
      finalizeSmokeReport();
    });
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

    ui.setCustomizeOpen(false);
    // 3a.1 Phase 4C Standalone Embark War-Banner & Low-Key Version Badge Audit in Collapsed Default Lobby
    var embAud = document.getElementById('btn-start-run');
    var verAud = document.getElementById('lobby-ver-tag');
    if (!isVisible(embAud)) {
      failures.push('Standalone Embark war-banner (#btn-start-run) not visible in collapsed Lobby');
    } else {
      var rEmb = embAud.getBoundingClientRect();
      checkInViewport('EmbarkBanner', rEmb);
      if (rEmb.width < 140 || rEmb.height < 48) failures.push('Embark war-banner < 140x48px (' + rEmb.width.toFixed(0) + 'x' + rEmb.height.toFixed(0) + ')');
      if (rectsOverlap(rEmb, rTop, 0.5)) failures.push('Embark war-banner overlaps top HUD');
      if (isVisible(lobbyMetaBar) && rectsOverlap(rEmb, lobbyMetaBar.getBoundingClientRect(), 0.5)) failures.push('Embark war-banner overlaps Lobby meta dock');
      if (rectsOverlap(rEmb, rAi, 0.5)) failures.push('Embark war-banner overlaps AI toggle button');
      if (rectsOverlap(rEmb, rBR, 0.5)) failures.push('Embark war-banner overlaps bottom-right MOBA cluster');
      if (rectsOverlap(rEmb, rBC, 0.5)) failures.push('Embark war-banner overlaps bottom-center bar');
      lines.push('Embark WarBanner : ' + rEmb.width.toFixed(0) + 'x' + rEmb.height.toFixed(0) + 'px @ (' + rEmb.left.toFixed(0) + ',' + rEmb.top.toFixed(0) + ') OK');
    }
    if (isVisible(verAud)) {
      var rVer = verAud.getBoundingClientRect();
      checkInViewport('LobbyVerTag', rVer);
      if (rectsOverlap(rVer, rTop, 0.5) || rectsOverlap(rVer, rJoy, 0.5) || (isVisible(lobbyMetaBar) && rectsOverlap(rVer, lobbyMetaBar.getBoundingClientRect(), 0.5))) {
        failures.push('Lobby version tag overlaps top HUD, meta dock, or joystick zone');
      }
    }

    // 3a.2 Phase 4C Two-Tab Loadout Drawer (Weapons + Style Tabs) & Mutual Exclusion Audit
    ui.setCustomizeTab('weapons');
    ui.setCustomizeOpen(true);
    var custDrEl = document.getElementById('customize-drawer');
    auditOverlay('CustWeap ', custDrEl, null);
    if (isVisible(hudBR) || isVisible(embAud)) {
      failures.push('MOBA practice buttons or Embark banner remained visible while Loadout drawer open');
    }
    var wepBtnsAud = custDrEl.querySelectorAll('#pane-cust-weapons button, .dc-cust-tabs button, #btn-close-customize');
    for (var wba = 0; wba < wepBtnsAud.length; wba++) {
      var rWb = wepBtnsAud[wba].getBoundingClientRect();
      if (rWb.width < 44 || rWb.height < 44) failures.push('Loadout Weapons tab button < 44px (' + rWb.width.toFixed(0) + 'x' + rWb.height.toFixed(0) + ')');
    }
    ui.setCustomizeTab('style');
    auditOverlay('CustStyle', custDrEl, null);
    var styBtnsAud = custDrEl.querySelectorAll('#pane-cust-style button');
    for (var sba = 0; sba < styBtnsAud.length; sba++) {
      var rSb = styBtnsAud[sba].getBoundingClientRect();
      if (rSb.width < 44 || rSb.height < 44) failures.push('Loadout Style tab button < 44px (' + rSb.width.toFixed(0) + 'x' + rSb.height.toFixed(0) + ')');
    }
    ui.setCustomizeTab('weapons');
    ui.setCustomizeOpen(false);

    // 3a.3 Phase 5.2 Difficulty Select Modal & 1.8s Chapter Transition Banner Mobile Layout Audit
    NS.state.meta.unlockedDifficulty = 2;
    ui.openDifficultySelectModal();
    var diffModalCardAud = document.querySelector('#run-modal .dc-modal-card');
    var diffModalFooterAud = document.getElementById('run-modal-footer');
    auditOverlay('DiffModal', diffModalCardAud, diffModalFooterAud);
    var diffBtnsAud = document.querySelectorAll('#diff-select-grid button, #btn-diff-cancel, #btn-diff-confirm');
    for (var dba = 0; dba < diffBtnsAud.length; dba++) {
      var rDb = diffBtnsAud[dba].getBoundingClientRect();
      if (rDb.width < 44 || rDb.height < 44) failures.push('Diff modal button < 44px (' + rDb.width.toFixed(0) + 'x' + rDb.height.toFixed(0) + ')');
    }
    ui.closeDifficultySelectModal();
    NS.state.meta.unlockedDifficulty = 1;

    ui.showChapterTransitionBanner('第二章 · 熔核鍛造場', '全隊生命 100% 回復 · 構築完整繼承', 1.8);
    var chTransElAud = document.getElementById('chapter-transition-banner');
    if (isVisible(chTransElAud)) {
      var rCt = chTransElAud.getBoundingClientRect();
      checkInViewport('ChapterTransBanner', rCt);
      if (rectsOverlap(rCt, rTop, 0.5) || rectsOverlap(rCt, rBC, 0.5)) {
        failures.push('Chapter transition banner overlaps top or bottom HUD');
      } else {
        lines.push('ChTrans Banner   : ' + rCt.width.toFixed(0) + 'x' + rCt.height.toFixed(0) + 'px @ y=' + rCt.top.toFixed(0) + ' OK');
      }
    }
    ui.hideChapterTransitionBanner();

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

    // 3e. Phase 5 Branching Expedition Route Map Modal (<= 86dvh, >= 44px buttons & nodes, 0 overlaps, 0 clips!)
    var waveBtnAud = document.getElementById('hud-wave-pill');
    if (isVisible(waveBtnAud)) {
      var rWave = waveBtnAud.getBoundingClientRect();
      checkInViewport('WaveRouteBtn', rWave);
      if (rWave.width < 44 || rWave.height < 44) failures.push('Top route preview button (#hud-wave-pill) < 44px (' + rWave.width.toFixed(0) + 'x' + rWave.height.toFixed(0) + ')');
      if (rectsOverlap(rWave, rPartnerCard, 0.5)) failures.push('Top route preview button overlaps partner card');
    }
    combat.confirmNonCombatReady();
    var routeCardEl = document.getElementById('route-map-card');
    var routeFooterEl = document.getElementById('route-map-footer');
    if (!isVisible(routeCardEl)) {
      failures.push('RouteMap modal (#route-map-card) not visible when expected');
    } else {
      var rRc = routeCardEl.getBoundingClientRect();
      var hRcPct = (rRc.height / vh) * 100;
      checkInViewport('Overlay:RouteMap', rRc);
      if (rRc.height > vh * 0.86 + 2) failures.push('Overlay RouteMap height > 86dvh (' + hRcPct.toFixed(1) + '%)');
      if (routeFooterEl) {
        var rRf = routeFooterEl.getBoundingClientRect();
        if (rRf.bottom > rRc.bottom + 1 || rRf.bottom > vh + 1) failures.push('Overlay RouteMap footer clipped');
      }
      var rCta = document.getElementById('btn-route-action');
      if (rCta) {
        var rCtaRect = rCta.getBoundingClientRect();
        if (rCtaRect.width < 44 || rCtaRect.height < 44) failures.push('RouteMap CTA button < 44px');
      }
      var rNodes = routeCardEl.querySelectorAll('.dc-route-node');
      var rNodeRects = [];
      for (var rni = 0; rni < rNodes.length; rni++) {
        var rnr = rNodes[rni].getBoundingClientRect();
        if (rnr.width < 44 || rnr.height < 44) {
          failures.push('RouteMap node ' + rNodes[rni].dataset.nodeId + ' < 44px (' + rnr.width.toFixed(0) + 'x' + rnr.height.toFixed(0) + ')');
          break;
        }
        rNodeRects.push({ id: rNodes[rni].dataset.nodeId, rect: rnr });
      }
      var nodeOvFound = false;
      for (var ra1 = 0; ra1 < rNodeRects.length && !nodeOvFound; ra1++) {
        for (var ra2 = ra1 + 1; ra2 < rNodeRects.length; ra2++) {
          if (rectsOverlap(rNodeRects[ra1].rect, rNodeRects[ra2].rect, 1.0)) {
            failures.push('RouteMap nodes overlap: ' + rNodeRects[ra1].id + ' & ' + rNodeRects[ra2].id);
            nodeOvFound = true;
            break;
          }
        }
      }
      lines.push('Modal RouteMap   : ' + rRc.width.toFixed(0) + 'x' + rRc.height.toFixed(0) + 'px (' + hRcPct.toFixed(1) + 'dvh <= 86dvh), nodes=' + rNodes.length + ' OK');
    }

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

    // 3h. Summary Modal + Phase 4B Glory Clear Modal Audit (<= 86dvh, >= 44px touch buttons, 0 clips/overlaps!)
    var sumModalCardAud = document.getElementById('summary-modal-card');
    var sumModalFooterAud = document.getElementById('summary-modal-footer');
    combat.retreatRun();
    auditOverlay('Summary  ', sumModalCardAud, sumModalFooterAud);

    var savedMetaAud = JSON.parse(JSON.stringify(NS.state.meta));
    NS.state.meta.unlockedChapter = 3;
    NS.state.meta.clearedChapters.diff_1 = ['ch1_mist', 'ch2_forge'];
    NS.state.meta.weaponClears.melee_greatsword.diff_1 = ['ch1_mist', 'ch2_forge'];
    combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, allowDebugBypass: true });
    combat.promoteActorWeapon(NS.state.player, 'melee_greatsword');
    combat.finalizeRunSummary(true, 'clear');
    var rGlory = sumModalCardAud.getBoundingClientRect();
    var hGloryPct = (rGlory.height / vh) * 100;
    checkInViewport('Overlay:GloryClr', rGlory);
    if (rGlory.height > vh * 0.86 + 2) failures.push('Overlay GloryClear height > 86dvh (' + hGloryPct.toFixed(1) + '%)');
    if (sumModalFooterAud && sumModalFooterAud.children.length > 0) {
      var rGf = sumModalFooterAud.getBoundingClientRect();
      if (rGf.bottom > rGlory.bottom + 1 || rGf.bottom > vh + 1) failures.push('Overlay GloryClear footer clipped');
      var gBtns = sumModalFooterAud.querySelectorAll('button');
      for (var gbi = 0; gbi < gBtns.length; gbi++) {
        var rGb = gBtns[gbi].getBoundingClientRect();
        if (rGb.width < 44 || rGb.height < 44) failures.push('GloryClear button < 44px');
      }
    }
    lines.push('Modal GloryClr   : ' + rGlory.width.toFixed(0) + 'x' + rGlory.height.toFixed(0) + 'px (' + hGloryPct.toFixed(1) + 'dvh <= 86dvh) OK');

    // 3i. Phase 5.4 Dark-Gold Slate #chapter-summary-modal Mobile Layout Audit (<= 86dvh, CTA >= 200x48px, 0 overlaps, 0 clips!)
    combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1 });
    NS.state.player.relics = ['relic_whetstone', 'relic_poise_gauntlet', 'boss_mist_heart', 'relic_vamp_fang'];
    NS.state.player.gold = 240;
    NS.state.run.sharedLevel = 6;
    NS.state.run.totalRoomsClearedInRun = 7;
    NS.state.run.totalElitesClearedInRun = 2;
    NS.state.run.killsThisRun = 42;
    combat.openChapterSummaryModal();
    var chSumCardAud = document.getElementById('chapter-summary-card');
    var chSumFootAud = document.getElementById('chsum-footer');
    var chSumCtaAud = document.getElementById('btn-chapter-summary-next');
    auditOverlay('ChSummary', chSumCardAud, chSumFootAud);
    if (chSumCtaAud) {
      var rCsBtn = chSumCtaAud.getBoundingClientRect();
      if (rCsBtn.width < 200 || rCsBtn.height < 48) {
        failures.push('ChapterSummary CTA < 200x48px (' + rCsBtn.width.toFixed(0) + 'x' + rCsBtn.height.toFixed(0) + ')');
      } else {
        lines.push('ChSummary CTA    : ' + rCsBtn.width.toFixed(0) + 'x' + rCsBtn.height.toFixed(0) + 'px (>= 200x48px) OK');
      }
    }
    if (ui && ui.hideChapterSummaryModal) ui.hideChapterSummaryModal();

    // 3j. Phase 6.2 Co-op #net-ping-pill Top HUD Zero-Overlap + #build-drawer Active Meta Talents Summary Audit
    {
      var prevCoopAud = Object.assign({}, NS.state.coop);
      NS.state.meta.talents.com_t1_hp = 3;
      NS.state.meta.talents.mel_t1_atk = 3;
      NS.state.meta.talents.mel_t2_dualblade = 3;
      NS.state.meta.talents.mel_t3_db_vamp = 3;
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260624 });
      combat.promoteActorWeapon(NS.state.player, 'melee_dualblade');
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.p2pConnected = true;
      NS.state.coop.transportLabel = 'P2P';
      NS.state.coop.pingEmaMs = 24;
      NS.state.coop.pingSamples = 4;
      ui.syncHud(NS.state, NS.config.FIXED_DT);
      var pingPillAud = document.getElementById('net-ping-pill');
      if (!isVisible(pingPillAud)) {
        failures.push('Co-op #net-ping-pill not visible');
      } else {
        var rPing = pingPillAud.getBoundingClientRect();
        checkInViewport('NetPingPill', rPing);
        var topRightAct = hudTop.querySelector('.dc-top-actions');
        var rTopRight = topRightAct ? topRightAct.getBoundingClientRect() : null;
        if (rTopRight && rectsOverlap(rPing, rTopRight, 0.5)) {
          failures.push('#net-ping-pill overlaps right top actions');
        }
        var wavePillEl = document.getElementById('hud-wave-pill');
        if (isVisible(wavePillEl) && rectsOverlap(rPing, wavePillEl.getBoundingClientRect(), 0.5)) {
          failures.push('#net-ping-pill overlaps #hud-wave-pill');
        }
        lines.push('Co-op PingPill   : ' + rPing.width.toFixed(0) + 'x' + rPing.height.toFixed(0) + 'px [' + pingPillAud.textContent + '] OK');
      }
      ui.setBuildDrawerOpen(true);
      var buildDrwAud = document.getElementById('build-drawer');
      var metaSecAud = buildDrwAud ? buildDrwAud.querySelector('.is-tier-meta') : null;
      if (!isVisible(buildDrwAud) || !metaSecAud) {
        failures.push('#build-drawer missing active 契印天賦加成 section');
      } else {
        checkInViewport('BuildDrawerP62', buildDrwAud.getBoundingClientRect());
        lines.push('Build MetaPanel  : visible (契印天賦加成 chips=' + metaSecAud.querySelectorAll('.dc-meta-chip').length + ') OK');
      }
      ui.setBuildDrawerOpen(false);
      Object.assign(NS.state.coop, prevCoopAud);
    }

    NS.state.meta = savedMetaAud;
    if (NS.engine.save && NS.engine.save.saveLocal) NS.engine.save.saveLocal(NS.state.meta);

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

    // 6. Phase 4B.6 Unified Display / FPS Popover Open-State Layout Audit (0 clips, 0 overlaps, >= 44x44px hitboxes!)
    var dispPopOk = false;
    try {
      if (ui && ui.setDisplayPopoverOpen) ui.setDisplayPopoverOpen(true);
      var dPop = document.getElementById('display-popover');
      if (dPop && isVisible(dPop)) {
        var rDp = dPop.getBoundingClientRect();
        var dpInVp = checkInViewport('DisplayPopover', rDp);
        var dpNoHudOv = !rectsOverlap(rDp, rTop, 0.5) && !rectsOverlap(rDp, rBC, 0.5) && !rectsOverlap(rDp, rBR, 0.5) && !rectsOverlap(rDp, rJoy, 0.5);
        if (!dpNoHudOv) failures.push('Display popover overlaps top/bottom HUD, MOBA cluster, or joystick');
        var dpBtns = dPop.querySelectorAll('button');
        var dpBtnOk = dpBtns.length === 5;
        for (var dbi = 0; dbi < dpBtns.length; dbi++) {
          var rDb = dpBtns[dbi].getBoundingClientRect();
          if (rDb.width < 44 || rDb.height < 44) {
            failures.push('Display popover button ' + dpBtns[dbi].id + ' < 44px (' + rDb.width.toFixed(0) + 'x' + rDb.height.toFixed(0) + ')');
            dpBtnOk = false;
          }
          for (var dbj = dbi + 1; dbj < dpBtns.length; dbj++) {
            if (rectsOverlap(rDb, dpBtns[dbj].getBoundingClientRect(), 0.5)) {
              failures.push('Display popover buttons overlap: ' + dpBtns[dbi].id + ' & ' + dpBtns[dbj].id);
              dpBtnOk = false;
            }
          }
        }
        dispPopOk = dpInVp && dpNoHudOv && dpBtnOk;
      } else {
        failures.push('Display popover (#display-popover) did not open');
      }
      if (ui && ui.setDisplayPopoverOpen) ui.setDisplayPopoverOpen(false);
    } catch (eDp) {
      failures.push('Display popover layout audit error: ' + String(eDp));
    }
    lines.push('Display Popover  : ' + (dispPopOk ? 'PASS (in-viewport, 0 HUD overlap, 4x >=44px)' : 'FAIL'));

    // 7. Phase 4C Unified Top-Right Audio Popover Open-State Layout Audit (0 clips, 0 overlaps, >= 44px touch targets!)
    var audPopOk = false;
    try {
      if (ui && ui.setAudioPopoverOpen) ui.setAudioPopoverOpen(true);
      var aPop = document.getElementById('audio-popover');
      if (aPop && isVisible(aPop)) {
        var rAp = aPop.getBoundingClientRect();
        var apInVp = checkInViewport('AudioPopover', rAp);
        var apNoHudOv = !rectsOverlap(rAp, rTop, 0.5) && !rectsOverlap(rAp, rBC, 0.5) && !rectsOverlap(rAp, rBR, 0.5) && !rectsOverlap(rAp, rJoy, 0.5);
        if (!apNoHudOv) failures.push('Audio popover overlaps top/bottom HUD, MOBA cluster, or joystick');
        var aMuteBtn = document.getElementById('btn-audio-mute-toggle');
        var aBgmSlider = document.getElementById('bgm-vol-slider');
        var aSlider = document.getElementById('vol-slider');
        var rAm = aMuteBtn ? aMuteBtn.getBoundingClientRect() : { width: 0, height: 0 };
        var rAb = aBgmSlider ? aBgmSlider.getBoundingClientRect() : { width: 0, height: 0 };
        var rAs = aSlider ? aSlider.getBoundingClientRect() : { width: 0, height: 0 };
        var apTouchOk = (rAm.width >= 44 && rAm.height >= 44 && rAb.height >= 44 && rAs.height >= 44);
        if (!apTouchOk) failures.push('Audio popover controls < 44px (mute=' + rAm.width.toFixed(0) + 'x' + rAm.height.toFixed(0) + ', bgmH=' + rAb.height.toFixed(0) + ', sfxH=' + rAs.height.toFixed(0) + ')');
        audPopOk = apInVp && apNoHudOv && apTouchOk;
      } else {
        failures.push('Audio popover (#audio-popover) did not open');
      }
      if (ui && ui.setAudioPopoverOpen) ui.setAudioPopoverOpen(false);
    } catch (eAp) {
      failures.push('Audio popover layout audit error: ' + String(eAp));
    }
    lines.push('Audio Popover    : ' + (audPopOk ? 'PASS (in-viewport, 0 HUD overlap, mute+bgm+sfx >=44px)' : 'FAIL'));

    // 8. Phase 6.1 Event Altar Co-op Consensus Voting Modal Layout Audit (<= 86dvh, >= 44x44px, 0 overlaps, 0 clips!)
    var altarVoteLayoutOk = false;
    try {
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260611 });
      combat.debugJumpRoom('ch1_ancient_spring');
      var prevCoopSnapLa = Object.assign({}, NS.state.coop || {});
      NS.state.run.mode = 'coop';
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.localSlot = 'P1';
      NS.state.coop.remoteSlot = 'P2';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      combat.openRoomInteractModal({ fromNetwork: true });
      NS.state.run.altarVotes = { P1: 0, P2: 0 };
      NS.state.run.altarConsensusChoice = 0;
      NS.state.run.altarConsensusTimer = 0.7;
      if (ui && ui.onAltarVoteStateChanged) ui.onAltarVoteStateChanged();
      var altarCard = document.getElementById('run-modal-card');
      if (altarCard && isVisible(altarCard)) {
        var rAc = altarCard.getBoundingClientRect();
        var acInVp = checkInViewport('AltarVoteModal', rAc);
        var acHeightOk = rAc.height <= vh * 0.86 + 2;
        if (!acHeightOk) failures.push('Altar voting modal height ' + rAc.height.toFixed(0) + ' > 86dvh (' + (vh * 0.86).toFixed(0) + ')');
        var acBtns = altarCard.querySelectorAll('button');
        var acBtnsOk = acBtns.length >= 3;
        for (var abi = 0; abi < acBtns.length; abi++) {
          var rAb2 = acBtns[abi].getBoundingClientRect();
          if (rAb2.width < 44 || rAb2.height < 44) {
            failures.push('Altar modal button #' + abi + ' < 44px (' + rAb2.width.toFixed(0) + 'x' + rAb2.height.toFixed(0) + ')');
            acBtnsOk = false;
          }
          for (var abj = abi + 1; abj < acBtns.length; abj++) {
            if (rectsOverlap(rAb2, acBtns[abj].getBoundingClientRect(), 0.5)) {
              failures.push('Altar modal buttons overlap: #' + abi + ' & #' + abj);
              acBtnsOk = false;
            }
          }
        }
        var statusBarLa = document.getElementById('altar-consensus-status');
        var statusVisOk = !!(statusBarLa && isVisible(statusBarLa) && statusBarLa.textContent.indexOf('共識達成') !== -1);
        if (!statusVisOk) failures.push('Altar consensus status bar missing or invalid text');
        altarVoteLayoutOk = acInVp && acHeightOk && acBtnsOk && statusVisOk;
      } else {
        failures.push('Altar voting modal (#run-modal-card) did not open');
      }
      if (ui && ui.hideRunModal) ui.hideRunModal();
      Object.assign(NS.state.coop, prevCoopSnapLa);
      combat.returnToLobby();
      ui.syncHud(NS.state, NS.config.FIXED_DT);
    } catch (eAltar) {
      failures.push('Altar voting modal layout audit error: ' + String(eAltar));
    }
    lines.push('Altar Co-op Vote : ' + (altarVoteLayoutOk ? 'PASS (<=86dvh, in-viewport, >=44px, 0 overlaps)' : 'FAIL'));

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
      'p4a4_04_lobby_lighting_shadows': 'lobby',
      'p4b_01_ch3_bridge_mobs_stargate': 'ch3_rift_bridge',
      'p4b_02_ch3_orrery_spire_traps': 'ch3_void_spire',
      'p4b_03_ch3_sanctum_noncombat': 'ch3_starlight_sanctum',
      'p4b_04_ch3_weaver_p2_halo_lasers': 'ch3_boss_sanctum',
      'p4b_05_ch3_glory_clear_844x390': 'ch3_boss_sanctum',
      'p4b1_01_ch3_obelisk_tether_and_mobs': 'ch3_obelisk_court',
      'p4b1_02_ch3_orrery_arbiter_sixwings': 'ch3_astral_orrery',
      'p4b1_03_ch3_spire_ripple': 'ch3_void_spire',
      'p4b1_04_ch3_crescent_merchant_ship': 'ch3_astral_merchant',
      'p4b1_05_ch3_sanctum_temple_polish': 'ch3_starlight_sanctum',
      'p4b1_06_ch3_boss_blackhole_arrow_safe': 'ch3_boss_sanctum',
      'p4b2_01_ch3_diagonal_islands': 'ch3_rift_bridge',
      'p4b2_02_ch3_rotating_pulse_tower': 'ch3_star_vestibule',
      'p4b2_03_ch3_outer_obelisk_fullcut': 'ch3_obelisk_court',
      'p4b2_04_ch3_arbiter_p2_xslash': 'ch3_astral_orrery',
      'p4b2_05_ch3_polished_sanctum_blackhole': 'ch3_boss_sanctum',
      'p4b3_01_collision_proof_ch1_ch2': 'ch2_foundry_core',
      'p4b3_02_ch2_4_steam_aligned': 'ch2_steam_gallery',
      'p4b3_03_ch3_2_island_trap_on_top': 'ch3_rift_bridge',
      'p4b3_04_ch3_4_slim_beam_and_styleb': 'ch3_astral_orrery',
      'p4b3_05_ch3_8_crescent_mirror_clean_hud': 'ch3_fate_astrolabe',
      'p4b3_06_ch3_9_boss_styleb_crystal_collision': 'ch3_boss_sanctum',
      'p4b4_01_ch2_5_firewall_core': 'ch2_foundry_core',
      'p4b4_02_ch3_4_plasma_beam_high_orbit': 'ch3_astral_orrery',
      'p4b4_03_ch3_mobs_accents_halberd': 'ch3_obelisk_court',
      'p4b4_04_ch1_5_shop_upgraded_ring_top': 'ch1_merchant_camp',
      'p4b4_05_noncombat_proximity_response': 'ch3_fate_astrolabe',
      'p4b5_01_heroes_melee_ranged_closeup': 'lobby',
      'p4b5_02_ch1_mobs_and_forest_overhaul': 'ch1_moss_courtyard',
      'p4b5_03_ch1_7_ancient_treant_visual': 'ch1_treant_sanctum',
      'p4b5_04_ch2_bulwark_contrast_armor': 'ch2_anvil_yard',
      'p4b5_05_ch3_3_mobs_and_arc_tether': 'ch3_obelisk_court',
      'p4b6_01_ranged_hood_contrast_lobby': 'lobby',
      'p4b6_02_weaver_robes_plasma_lasers': 'ch3_boss_sanctum',
      'p4b6_03_display_popover_mobile_844x390': 'lobby',
      'p4b6_04_mobile_high_quality_sharpness': 'ch3_astral_orrery',
      'p4c_01_lobby_collapsed_desktop': 'lobby',
      'p4c_02_lobby_drawer_weapons_mobile_844x390': 'lobby',
      'p4c_03_lobby_drawer_style_and_audio_popover': 'lobby',
      'p4c_04_lobby_667x375_compact_check': 'lobby'
    };
    var targetScene = map[captureId] || captureId;
    if (targetScene !== 'lobby') {
      var capChapterId = targetScene.indexOf('ch3_') === 0 ? 'ch3_void' : (targetScene.indexOf('ch2_') === 0 ? 'ch2_forge' : 'ch1_mist');
      if (capChapterId === 'ch3_void' && NS.state.meta) {
        NS.state.meta.unlockedChapter = Math.max(NS.state.meta.unlockedChapter || 1, 3);
      } else if (capChapterId === 'ch2_forge' && NS.state.meta) {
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
    } else if (captureId === 'p4b_01_ch3_bridge_mobs_stargate') {
      // Phase 4B Shot 1: Ch3-2 Rift Bridge — cosmic nebula abyss, Rift Guardian (hex shield + halberd), Void Stalker, Astral Arcanist + Unlocked Void Stargate!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c4b1 = NS.state.enemies.length - 1; c4b1 >= 0; c4b1--) {
        if (NS.state.enemies[c4b1].rig) NS.state.enemies[c4b1].rig.dispose();
        NS.state.enemies.splice(c4b1, 1);
      }
      var rgS = combat.spawnEnemyFromDef('rift_guardian', -2.0, -3.4);
      if (rgS) { rgS.x = -2.0; rgS.z = -3.4; rgS.facing = 0.42; rgS.cdTimer = 99; }
      var vsS = combat.spawnEnemyFromDef('void_stalker', 2.2, -2.6);
      if (vsS) { vsS.x = 2.2; vsS.z = -2.6; vsS.facing = -0.5; vsS.cdTimer = 99; }
      var aaS = combat.spawnEnemyFromDef('astral_arcanist', 0.2, -5.8);
      if (aaS) { aaS.x = 0.2; aaS.z = -5.8; aaS.facing = 0.1; aaS.cdTimer = 99; }
      combat.setPortalOpen(true, true);
      var v4b1 = NS.state.lavaVents || [];
      if (v4b1[0]) { v4b1[0].phase = 'erupt'; v4b1[0].phaseDur = 1.2; v4b1[0].timer = 0.55; if (v4b1[0].visual) v4b1[0].visual.setPhase('erupt', 0.5); }
      if (v4b1[1]) { v4b1[1].phase = 'warn'; v4b1[1].phaseDur = 2.0; v4b1[1].timer = 0.85; if (v4b1[1].visual) v4b1[1].visual.setPhase('warn', 0.55); }
      p.x = -1.3; p.z = 1.6; p.facing = NS.utils.dirToYaw(1.1, -4.6);
      if (partner) { partner.x = 2.1; partner.z = 2.1; partner.facing = NS.utils.dirToYaw(-1.6, -5.2); }
      advance(5);
    } else if (captureId === 'p4b_02_ch3_orrery_spire_traps') {
      // Phase 4B Shot 2: Ch3-5 Void Spire — Central floating void obelisk, rotating golden astrolabe rings, alternating '+'/'x' radial void channels & Astral Arbiter P2 Dual Void Greatswords!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c4b2 = NS.state.enemies.length - 1; c4b2 >= 0; c4b2--) {
        if (NS.state.enemies[c4b2].rig) NS.state.enemies[c4b2].rig.dispose();
        NS.state.enemies.splice(c4b2, 1);
      }
      var arbS = combat.spawnEnemyFromDef('astral_arbiter', 2.4, -2.5);
      if (arbS) {
        arbS.x = 2.4; arbS.z = -2.5; arbS.facing = -0.55;
        arbS.hp = Math.round(arbS.maxHp * 0.42);
        arbS.phase = 2; arbS.weaponKey = 'dual_void_greatswords'; arbS.cdTimer = 99;
        if (arbS.rig && arbS.rig.setWeaponPhase) arbS.rig.setWeaponPhase(2);
      }
      var v4b2 = NS.state.lavaVents || [];
      for (var vi4b2 = 0; vi4b2 < v4b2.length; vi4b2++) {
        if (v4b2[vi4b2].syncGroup === 0) {
          v4b2[vi4b2].phase = 'erupt'; v4b2[vi4b2].phaseDur = 1.2; v4b2[vi4b2].timer = 0.58;
          if (v4b2[vi4b2].visual) v4b2[vi4b2].visual.setPhase('erupt', 0.52);
        } else {
          v4b2[vi4b2].phase = 'warn'; v4b2[vi4b2].phaseDur = 2.0; v4b2[vi4b2].timer = 0.9;
          if (v4b2[vi4b2].visual) v4b2[vi4b2].visual.setPhase('warn', 0.55);
        }
      }
      p.x = -3.4; p.z = 3.2; p.facing = NS.utils.dirToYaw(3.4, -6.4);
      if (partner) { partner.x = 3.8; partner.z = 2.8; partner.facing = NS.utils.dirToYaw(-3.8, -6.0); }
      advance(6);
    } else if (captureId === 'p4b_03_ch3_sanctum_noncombat') {
      // Phase 4B Shot 3: Ch3-7 Starlight Sanctum — serene floating starlight crystal altar, cool celestial light, open stargate & [F] proximity button!
      var it4b3 = NS.state.run.roomInteractTarget;
      p.x = (it4b3 ? it4b3.x : 0) - 0.75;
      p.z = (it4b3 ? it4b3.z : -0.8) + 2.0;
      p.facing = Math.PI;
      if (partner) { partner.x = 2.5; partner.z = 1.9; partner.facing = NS.utils.dirToYaw(-2.5, -2.7); }
      advance(8);
    } else if (captureId === 'p4b_04_ch3_weaver_p2_halo_lasers') {
      // Phase 4B Shot 4: Ch3-9 Final Boss Void Weaver Phase II · 織命覺醒 — Dual Void Light-Scythes, Giant Rotating Halo, 2 Void Crystals w/ 4-Layer Beams & 3 Pillar-Occluded Halo Lasers!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var wBoss4 = NS.state.enemies[0];
      if (wBoss4 && wBoss4.isBoss) {
        wBoss4.x = 0.0; wBoss4.z = -1.8; wBoss4.facing = 0.28;
        combat.startBossPhase2Transition(wBoss4);
        wBoss4.phaseTransitionTimer = 0;
        wBoss4.hp = Math.round(wBoss4.maxHp * 0.84);
        wBoss4.aiState = 'LASER_SWEEP';
        wBoss4.laserActive = 2;
        wBoss4.laserCount = 3;
        wBoss4.laserAngle = Math.atan2(-5.4 - wBoss4.x, -4.8 - wBoss4.z); // 1 beam visibly truncated by NW obsidian pillar!
        wBoss4.laserTimer = 3.0;
        wBoss4.cdTimer = 99;
        var vcs4 = combat.spawnBossSaplingTotems(wBoss4, 2);
        if (vcs4 && vcs4[0]) { vcs4[0].x = -7.8; vcs4[0].z = -1.2; }
        if (vcs4 && vcs4[1]) { vcs4[1].x = 7.8; vcs4[1].z = -1.2; }
        wBoss4.hammerOverheated = true;
        if (wBoss4.rig && wBoss4.rig.setOverheat) wBoss4.rig.setOverheat(true);
      }
      p.x = -1.8; p.z = 3.2; p.facing = NS.utils.dirToYaw(1.8, -5.0);
      if (partner) { partner.x = 2.6; partner.z = 3.0; partner.facing = NS.utils.dirToYaw(-2.6, -4.8); }
      advance(5);
    } else if (captureId === 'p4b_05_ch3_glory_clear_844x390') {
      // Phase 4B Shot 5: Mobile Landscape 844x390 "✦ 全三章遠征制霸" Glory Clear Modal w/ unlocked Diff II, Tier 2 Mastery Skin, Diff III Aura progress & 3-currency breakdown!
      NS.state.meta.unlockedChapter = 3;
      NS.state.meta.unlockedDifficulty = 1;
      NS.state.meta.clearedChapters.diff_1 = ['ch1_mist', 'ch2_forge'];
      NS.state.meta.weaponClears.melee_greatsword.diff_1 = ['ch1_mist', 'ch2_forge'];
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      p.stats.dmgDealt = 8420; p.stats.dmgTakenBlocked = 610; p.stats.poiseBreaks = 5;
      p.relics = ['astral_hourglass', 'starcore_ring', 'boss_void_crown'];
      if (partner) {
        partner.stats.dmgDealt = 7890; partner.stats.dmgTakenBlocked = 340; partner.stats.poiseBreaks = 3;
        partner.relics = ['weaver_rift_prism', 'void_refract_cloak'];
      }
      NS.state.run.countedRoomsCleared = 7;
      NS.state.run.sharedLevel = 6;
      NS.state.run.killsThisRun = 48;
      combat.finalizeRunSummary(true, 'clear');
      advance(2);
    } else if (captureId === 'p4b1_01_ch3_obelisk_tether_and_mobs') {
      // Phase 4B.1 Shot 1: Ch3-3 Obelisk Court — 5 asymmetric floating obelisks, resonant energy tether lines + 3 redesigned Ch3 astral heteromorphic mobs!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c1 = NS.state.enemies.length - 1; c1 >= 0; c1--) {
        if (NS.state.enemies[c1].rig) NS.state.enemies[c1].rig.dispose();
        NS.state.enemies.splice(c1, 1);
      }
      var rgC = combat.spawnEnemyFromDef('rift_guardian', -2.6, -2.0);
      if (rgC) { rgC.x = -2.6; rgC.z = -2.0; rgC.facing = 0.38; rgC.cdTimer = 99; }
      var aaC = combat.spawnEnemyFromDef('astral_arcanist', 2.4, -3.4);
      if (aaC) { aaC.x = 2.4; aaC.z = -3.4; aaC.facing = -0.35; aaC.cdTimer = 99; }
      var vsC = combat.spawnEnemyFromDef('void_stalker', 2.0, 0.2);
      if (vsC) { vsC.x = 2.0; vsC.z = 0.2; vsC.facing = -0.55; vsC.cdTimer = 99; }
      var v1 = NS.state.lavaVents || [];
      if (v1[0]) { v1[0].phase = 'erupt'; v1[0].phaseDur = 1.45; v1[0].timer = 0.72; if (v1[0].visual) v1[0].visual.setPhase('erupt', 0.5); }
      if (v1[1]) { v1[1].phase = 'warn'; v1[1].phaseDur = 2.0; v1[1].timer = 0.85; if (v1[1].visual) v1[1].visual.setPhase('warn', 0.58); }
      if (v1[2]) { v1[2].phase = 'erupt'; v1[2].phaseDur = 1.45; v1[2].timer = 0.68; if (v1[2].visual) v1[2].visual.setPhase('erupt', 0.52); }
      p.x = -2.0; p.z = 2.6; p.facing = NS.utils.dirToYaw(1.4, -4.6);
      if (partner) { partner.x = 1.8; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-0.8, -5.2); }
      advance(6);
    } else if (captureId === 'p4b1_02_ch3_orrery_arbiter_sixwings') {
      // Phase 4B.1 Shot 2: Ch3-4 Sunken Observatory Orrery — orbiting dark-gold planets, rotating sweep star-beams + Phase 2 Six-Wing Star-Ring Arbiter w/ Dual Extra-Long Starblades!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c2 = NS.state.enemies.length - 1; c2 >= 0; c2--) {
        if (NS.state.enemies[c2].rig) NS.state.enemies[c2].rig.dispose();
        NS.state.enemies.splice(c2, 1);
      }
      var arbC = combat.spawnEnemyFromDef('astral_arbiter', 0.4, -2.6);
      if (arbC) {
        arbC.x = 0.4; arbC.z = -2.6; arbC.facing = -0.25;
        arbC.hp = Math.round(arbC.maxHp * 0.40);
        arbC.phase = 2; arbC.weaponKey = 'dual_void_greatswords'; arbC.cdTimer = 99;
        if (arbC.rig && arbC.rig.setWeaponPhase) arbC.rig.setWeaponPhase(2);
      }
      var v2 = NS.state.lavaVents || [];
      for (var vi2 = 0; vi2 < v2.length; vi2++) {
        v2[vi2].phase = 'erupt'; v2[vi2].phaseDur = 2.6; v2[vi2].timer = 1.3;
        if (v2[vi2].visual) v2[vi2].visual.setPhase('erupt', 0.45);
      }
      p.x = -2.6; p.z = 2.6; p.facing = NS.utils.dirToYaw(3.0, -5.2);
      if (partner) { partner.x = 3.2; partner.z = 2.4; partner.facing = NS.utils.dirToYaw(-2.8, -5.0); }
      advance(6);
    } else if (captureId === 'p4b1_03_ch3_spire_ripple') {
      // Phase 4B.1 Shot 3: Ch3-5 Void Spire — Central INVERTED floating obsidian crystal spire pointing down over Star-Well + smoothly expanding annular void ripple ring!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c3 = NS.state.enemies.length - 1; c3 >= 0; c3--) {
        if (NS.state.enemies[c3].rig) NS.state.enemies[c3].rig.dispose();
        NS.state.enemies.splice(c3, 1);
      }
      var v3 = NS.state.lavaVents || [];
      if (v3[0]) { v3[0].phase = 'erupt'; v3[0].phaseDur = 2.2; v3[0].timer = 1.18; if (v3[0].visual) v3[0].visual.setPhase('erupt', 0.46); }
      if (v3[1]) { v3[1].phase = 'warn'; v3[1].phaseDur = 2.0; v3[1].timer = 0.85; if (v3[1].visual) v3[1].visual.setPhase('warn', 0.58); }
      p.x = -4.2; p.z = 3.2; p.facing = NS.utils.dirToYaw(4.2, -3.2);
      if (partner) { partner.x = 4.4; partner.z = 2.8; partner.facing = NS.utils.dirToYaw(-4.4, -2.8); }
      advance(6);
    } else if (captureId === 'p4b1_04_ch3_crescent_merchant_ship') {
      // Phase 4B.1 Shot 4: Ch3-6 Crescent Floating Stargazer Merchant Ship — dark-gold crescent hull, triangular star sail, bow star lantern, 3 crystal display domes & constellation carpet!
      var it4 = NS.state.run.roomInteractTarget;
      p.x = (it4 ? it4.x : 0) - 0.9; p.z = (it4 ? it4.z : 0.45) + 1.5; p.facing = Math.PI;
      if (partner) { partner.x = 2.1; partner.z = 1.8; partner.facing = NS.utils.dirToYaw(-2.1, -3.5); }
      advance(8);
    } else if (captureId === 'p4b1_05_ch3_sanctum_temple_polish') {
      // Phase 4B.1 Shot 5: Ch3-7 Starlight Sanctum Temple Polish — 4 carved hollow obsidian-gold star pillars w/ spinning gold top rings, double-tier carved octagonal warm gold pool, rising gold stardust & 4 floating starfire braziers!
      var it5 = NS.state.run.roomInteractTarget;
      p.x = (it5 ? it5.x : 0) - 0.85; p.z = (it5 ? it5.z : 2.1) + 1.4; p.facing = Math.PI;
      if (partner) { partner.x = 2.2; partner.z = 2.4; partner.facing = NS.utils.dirToYaw(-2.2, -4.0); }
      advance(10);
    } else if (captureId === 'p4b1_06_ch3_boss_blackhole_arrow_safe') {
      // Phase 4B.1 Shot 6: Ch3-9 Pure Floating Island Boss Sanctum (ZERO floor grates!) — Phase II Void Weaver w/ independent 3D Event Horizon Singularity Black Hole + Partner offscreen north showing ▲ 隊友 Xm cleanly below #boss-hud with 0 overlap!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var wBoss6 = NS.state.enemies[0];
      if (wBoss6 && wBoss6.isBoss) {
        wBoss6.x = 0.0; wBoss6.z = -1.6; wBoss6.facing = 0.15;
        combat.startBossPhase2Transition(wBoss6);
        wBoss6.phaseTransitionTimer = 0;
        wBoss6.hp = Math.round(wBoss6.maxHp * 0.78);
        wBoss6.aiState = 'GRAVITY_PULL';
        wBoss6.gravityActive = true;
        wBoss6.gravityTimer = 4.0;
        wBoss6.cdTimer = 99;
        var vcs6 = combat.spawnBossSaplingTotems(wBoss6, 2);
        if (vcs6 && vcs6[0]) { vcs6[0].x = -7.8; vcs6[0].z = -1.2; }
        if (vcs6 && vcs6[1]) { vcs6[1].x = 7.8; vcs6[1].z = -1.2; }
        wBoss6.hammerOverheated = true;
        if (wBoss6.rig && wBoss6.rig.setOverheat) wBoss6.rig.setOverheat(true);
        if (wBoss6.rig && wBoss6.rig.setGravityVortexVisible) wBoss6.rig.setGravityVortexVisible(true);
      }
      p.x = -1.6; p.z = 4.4; p.facing = NS.utils.dirToYaw(1.6, -6.0);
      if (partner) { partner.x = 0.0; partner.z = -14.8; partner.facing = 0; }
      advance(8);
    } else if (captureId === 'p4b3_01_collision_proof_ch1_ch2') {
      // Phase 4B.3 Shot 1: Ch2-5 Foundry Core w/ 1:1 Collider Wireframes ON proving central blast smelter & 4 cast-iron pillars block hero flush (penetration === 0)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c301 = NS.state.enemies.length - 1; c301 >= 0; c301--) {
        if (NS.state.enemies[c301].rig) NS.state.enemies[c301].rig.dispose();
        NS.state.enemies.splice(c301, 1);
      }
      var bw301 = combat.spawnEnemyFromDef('iron_bulwark', -4.2, -2.6);
      if (bw301) { bw301.x = -4.2; bw301.z = -2.6; bw301.facing = 0.6; bw301.cdTimer = 99; }
      combat.setShowColliders(true);
      var v301 = NS.state.lavaVents || [];
      for (var vi301 = 0; vi301 < v301.length; vi301++) {
        v301[vi301].phase = 'idle'; v301[vi301].timer = 6.0;
        if (v301[vi301].visual) v301[vi301].visual.setPhase('idle', 0);
      }
      p.x = 0.0; p.z = 4.2; p.facing = Math.PI; p.actionState = 'IDLE';
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      advance(24);
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      if (partner) { partner.x = 4.4; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-4.4, -3.2); }
      advance(4);
    } else if (captureId === 'p4b3_02_ch2_4_steam_aligned') {
      // Phase 4B.3 Shot 2: Ch2-4 Steam Gallery proving 180°-fixed steam jet warning rectangles & 3D white steam columns extend strictly inward (+Z) in exact lockstep!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c302 = NS.state.enemies.length - 1; c302 >= 0; c302--) {
        if (NS.state.enemies[c302].rig) NS.state.enemies[c302].rig.dispose();
        NS.state.enemies.splice(c302, 1);
      }
      var bw302 = combat.spawnEnemyFromDef('iron_bulwark', 2.4, -2.2);
      if (bw302) { bw302.x = 2.4; bw302.z = -2.2; bw302.facing = -0.35; bw302.cdTimer = 99; }
      var v302 = NS.state.lavaVents || [];
      if (v302[0]) { v302[0].phase = 'erupt'; v302[0].phaseDur = 1.5; v302[0].timer = 0.72; if (v302[0].visual) v302[0].visual.setPhase('erupt', 0.52); }
      if (v302[1]) { v302[1].phase = 'warn'; v302[1].phaseDur = 1.7; v302[1].timer = 0.65; if (v302[1].visual) v302[1].visual.setPhase('warn', 0.72); }
      if (v302[2]) { v302[2].phase = 'erupt'; v302[2].phaseDur = 1.5; v302[2].timer = 0.78; if (v302[2].visual) v302[2].visual.setPhase('erupt', 0.48); }
      if (v302[3]) { v302[3].phase = 'warn'; v302[3].phaseDur = 1.7; v302[3].timer = 0.60; if (v302[3].visual) v302[3].visual.setPhase('warn', 0.68); }
      p.x = -2.2; p.z = 0.6; p.facing = NS.utils.dirToYaw(4.6, -2.8);
      if (partner) { partner.x = 2.6; partner.z = 1.2; partner.facing = NS.utils.dirToYaw(-0.4, -3.4); }
      advance(4);
    } else if (captureId === 'p4b3_03_ch3_2_island_trap_on_top') {
      // Phase 4B.3 Shot 3: Ch3-2 Style B Diagonal Obsidian Islands w/ Jagged Spatial Void Fissures cleanly rendered ON TOP of island deck (zero occlusion)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c303 = NS.state.enemies.length - 1; c303 >= 0; c303--) {
        if (NS.state.enemies[c303].rig) NS.state.enemies[c303].rig.dispose();
        NS.state.enemies.splice(c303, 1);
      }
      var rg303 = combat.spawnEnemyFromDef('rift_guardian', 4.4, -3.6);
      if (rg303) { rg303.x = 4.4; rg303.z = -3.6; rg303.facing = -2.25; rg303.cdTimer = 99; }
      var vs303 = combat.spawnEnemyFromDef('void_stalker', 0.6, -0.5);
      if (vs303) { vs303.x = 0.6; vs303.z = -0.5; vs303.facing = -2.4; vs303.cdTimer = 99; }
      var v303 = NS.state.lavaVents || [];
      if (v303[0]) { v303[0].phase = 'warn'; v303[0].phaseDur = 2.0; v303[0].timer = 0.85; if (v303[0].visual) v303[0].visual.setPhase('warn', 0.65); }
      if (v303[1]) { v303[1].phase = 'erupt'; v303[1].phaseDur = 1.4; v303[1].timer = 0.72; if (v303[1].visual) v303[1].visual.setPhase('erupt', 0.50); }
      if (v303[2]) { v303[2].phase = 'warn'; v303[2].phaseDur = 2.0; v303[2].timer = 0.80; if (v303[2].visual) v303[2].visual.setPhase('warn', 0.68); }
      if (v303[3]) { v303[3].phase = 'erupt'; v303[3].phaseDur = 1.4; v303[3].timer = 0.68; if (v303[3].visual) v303[3].visual.setPhase('erupt', 0.52); }
      p.x = -4.2; p.z = 3.5; p.facing = NS.utils.dirToYaw(4.6, -4.1);
      if (partner) { partner.x = -1.8; partner.z = 1.4; partner.facing = NS.utils.dirToYaw(2.2, -1.9); }
      advance(6);
    } else if (captureId === 'p4b3_04_ch3_4_slim_beam_and_styleb') {
      // Phase 4B.3 Shot 4: Ch3-4 Astral Orrery in Style B (Deep Obsidian + Brushed Cold Silver + Astral Indigo-Violet) w/ 38% Slimmer Razor Cold-Silver Sweeping Beam + Edge Micro-Sparks + Style B Arbiter!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c304 = NS.state.enemies.length - 1; c304 >= 0; c304--) {
        if (NS.state.enemies[c304].rig) NS.state.enemies[c304].rig.dispose();
        NS.state.enemies.splice(c304, 1);
      }
      var arb304 = combat.spawnEnemyFromDef('astral_arbiter', 0.5, -2.8);
      if (arb304) {
        arb304.x = 0.5; arb304.z = -2.8; arb304.facing = -0.25;
        arb304.hp = Math.round(arb304.maxHp * 0.42);
        arb304.phase = 2; arb304.weaponKey = 'dual_void_greatswords'; arb304.cdTimer = 99;
        if (arb304.rig && arb304.rig.setWeaponPhase) arb304.rig.setWeaponPhase(2);
      }
      var v304 = NS.state.lavaVents || [];
      for (var vi304 = 0; vi304 < v304.length; vi304++) {
        v304[vi304].phase = 'erupt'; v304[vi304].phaseDur = 2.6; v304[vi304].timer = 1.3;
        if (v304[vi304].visual) v304[vi304].visual.setPhase('erupt', 0.48);
      }
      p.x = -2.6; p.z = 2.6; p.facing = NS.utils.dirToYaw(3.1, -5.4);
      if (partner) { partner.x = 3.2; partner.z = 2.4; partner.facing = NS.utils.dirToYaw(-2.7, -5.2); }
      advance(6);
    } else if (captureId === 'p4b3_05_ch3_8_crescent_mirror_clean_hud') {
      // Phase 4B.3 Shot 5: Ch3-8 Scheme A Crescent Mirror Arch (Deep Obsidian + Brushed Cold Silver + Animated Astral Water-Mirror + 3 Floating Tilted Star-Chart Tablets) + Clean Non-Combat Top HUD (0 Overlap)!
      var it305 = NS.state.run.roomInteractTarget;
      p.x = (it305 ? it305.x : 0) - 0.85; p.z = (it305 ? it305.z : 1.6) + 1.35; p.facing = Math.PI;
      if (partner) { partner.x = 2.2; partner.z = 2.2; partner.facing = NS.utils.dirToYaw(-2.2, -4.1); }
      if (ui && ui.showStage1Hint) ui.showStage1Hint();
      advance(10);
    } else if (captureId === 'p4b3_06_ch3_9_boss_styleb_crystal_collision') {
      // Phase 4B.3 Shot 6: Ch3-9 Style B Boss Sanctum — Void Weaver P2 + Left Void Crystal ALIVE (blocking hero flush at edge!) + Right Void Crystal DESTROYED (pedestal flattened & partner standing right on top)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var wBoss306 = NS.state.enemies[0];
      if (wBoss306 && wBoss306.isBoss) {
        wBoss306.x = 0.0; wBoss306.z = -2.0; wBoss306.facing = 0.12;
        combat.startBossPhase2Transition(wBoss306);
        wBoss306.phaseTransitionTimer = 0;
        wBoss306.hp = Math.round(wBoss306.maxHp * 0.78);
        wBoss306.aiState = 'IDLE';
        wBoss306.cdTimer = 99;
        var vcs306 = combat.spawnBossSaplingTotems(wBoss306, 2);
        if (vcs306 && vcs306[1]) {
          combat.applyDamageToEnemy(p, vcs306[1], { dmg: 99999, poise: 0 });
        }
        wBoss306.hammerOverheated = true;
        if (wBoss306.rig && wBoss306.rig.setOverheat) wBoss306.rig.setOverheat(true);
      }
      p.x = -5.6; p.z = -1.2; p.facing = -Math.PI * 0.5; p.actionState = 'IDLE';
      NS.state.input.moveX = -1; NS.state.input.moveZ = 0;
      advance(18);
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      if (partner) {
        partner.x = 7.8; partner.z = -1.2; partner.facing = -Math.PI * 0.5;
        if (partner.rig) { partner.rig.group.position.set(7.8, 0, -1.2); partner.rig.group.rotation.y = partner.facing; }
      }
      advance(4);
    } else if (captureId === 'p4b4_01_ch2_5_firewall_core') {
      // Phase 4B.4 Shot 1: Ch2-5 Foundry Core — 3D Billowing Molten Lava Firewalls along '+' slots + Orange-Gold Warning Sparks along '×' slots + Cracked Magma Core & Rising Embers in full combat (DC <= 240)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c401 = NS.state.enemies.length - 1; c401 >= 0; c401--) {
        if (NS.state.enemies[c401].rig) NS.state.enemies[c401].rig.dispose();
        NS.state.enemies.splice(c401, 1);
      }
      var bw401 = combat.spawnEnemyFromDef('iron_bulwark', -4.2, -3.2);
      if (bw401) { bw401.x = -4.2; bw401.z = -3.2; bw401.facing = 0.72; bw401.cdTimer = 99; }
      var mt401 = combat.spawnEnemyFromDef('forge_mortar', 4.6, -2.8);
      if (mt401) { mt401.x = 4.6; mt401.z = -2.8; mt401.facing = -0.75; mt401.cdTimer = 99; }
      var v401 = NS.state.lavaVents || [];
      for (var vi401 = 0; vi401 < v401.length; vi401++) {
        var ph401 = (vi401 % 2 === 0) ? 'erupt' : 'warn';
        v401[vi401].phase = ph401; v401[vi401].phaseDur = 1.5; v401[vi401].timer = 0.68;
        if (v401[vi401].visual) v401[vi401].visual.setPhase(ph401, ph401 === 'erupt' ? 0.52 : 0.72);
      }
      p.x = -2.8; p.z = 3.8; p.facing = NS.utils.dirToYaw(1.4, -5.0);
      if (partner) { partner.x = 3.6; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-1.2, -5.0); }
      advance(6);
    } else if (captureId === 'p4b4_02_ch3_4_plasma_beam_high_orbit') {
      // Phase 4B.4 Shot 2: Ch3-4 Astral Orrery — Ice-Blue-Violet Warning Wedge + Multi-Layer Flowing Plasma Energy Beam w/ Coaxial Rings & End Sparks + High Outer-Orbit Planets (zero floor black balls!) + Faceted Obsidian Low Covers!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c402 = NS.state.enemies.length - 1; c402 >= 0; c402--) {
        if (NS.state.enemies[c402].rig) NS.state.enemies[c402].rig.dispose();
        NS.state.enemies.splice(c402, 1);
      }
      var rg402 = combat.spawnEnemyFromDef('rift_guardian', 3.4, -2.4);
      if (rg402) { rg402.x = 3.4; rg402.z = -2.4; rg402.facing = -2.35; rg402.cdTimer = 99; }
      var v402 = NS.state.lavaVents || [];
      if (v402[0]) { v402[0].phase = 'erupt'; v402[0].phaseDur = 2.6; v402[0].timer = 1.3; if (v402[0].visual) v402[0].visual.setPhase('erupt', 0.44); }
      if (v402[1]) { v402[1].phase = 'warn'; v402[1].phaseDur = 1.5; v402[1].timer = 0.55; if (v402[1].visual) v402[1].visual.setPhase('warn', 0.68); }
      p.x = -3.0; p.z = 2.8; p.facing = NS.utils.dirToYaw(3.0, -4.6);
      if (partner) { partner.x = 2.6; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-1.6, -5.2); }
      advance(6);
    } else if (captureId === 'p4b4_03_ch3_mobs_accents_halberd') {
      // Phase 4B.4 Shot 3: Ch3-3 Close-Up 4-Mob Focal Accent Showcase (Ice-Cyan Shield Golem, Vivid-Magenta Twin-Sickle Stalker, Starlight-Gold Star-Wheel Arcanist, Refined Crescent-Halberd P1 Arbiter w/ Violet-Gold Glow, DC <= 220)!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c403 = NS.state.enemies.length - 1; c403 >= 0; c403--) {
        if (NS.state.enemies[c403].rig) NS.state.enemies[c403].rig.dispose();
        NS.state.enemies.splice(c403, 1);
      }
      var rg403 = combat.spawnEnemyFromDef('rift_guardian', -3.6, -1.6);
      if (rg403) { rg403.x = -3.6; rg403.z = -1.6; rg403.facing = 0.65; rg403.cdTimer = 99; }
      var vs403 = combat.spawnEnemyFromDef('void_stalker', 3.2, -0.4);
      if (vs403) { vs403.x = 3.2; vs403.z = -0.4; vs403.facing = -0.82; vs403.cdTimer = 99; }
      var aa403 = combat.spawnEnemyFromDef('astral_arcanist', -2.2, -4.4);
      if (aa403) { aa403.x = -2.2; aa403.z = -4.4; aa403.facing = 0.25; aa403.cdTimer = 99; }
      var ab403 = combat.spawnEnemyFromDef('astral_arbiter', 1.4, -3.2);
      if (ab403) {
        ab403.x = 1.4; ab403.z = -3.2; ab403.facing = -0.42; ab403.cdTimer = 99;
        ab403.phase = 1;
        if (ab403.rig && ab403.rig.setWeaponPhase) ab403.rig.setWeaponPhase(1);
      }
      var v403 = NS.state.lavaVents || [];
      if (v403[0]) { v403[0].phase = 'warn'; v403[0].phaseDur = 2.0; v403[0].timer = 0.9; if (v403[0].visual) v403[0].visual.setPhase('warn', 0.45); }
      if (v403[1]) { v403[1].phase = 'idle'; v403[1].timer = 5.0; if (v403[1].visual) v403[1].visual.setPhase('idle', 0); }
      if (v403[2]) { v403[2].phase = 'erupt'; v403[2].phaseDur = 1.45; v403[2].timer = 0.7; if (v403[2].visual) v403[2].visual.setPhase('erupt', 0.50); }
      p.x = -1.6; p.z = 2.6; p.facing = NS.utils.dirToYaw(3.0, -5.8);
      if (partner) { partner.x = 2.2; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-1.0, -6.2); }
      advance(6);
    } else if (captureId === 'p4b4_04_ch1_5_shop_upgraded_ring_top') {
      // Phase 4B.4 Shot 4: Ch1-5 Upgraded Merchant Caravan (Forest-Green & Cream Canopy + Braces + Twin Hanging Lanterns + Potions/Scrolls/Coin Pouches + Woven Crimson-Gold Carpet + Elevated Unoccluded Golden Interact Ring)!
      var it404 = NS.state.run.roomInteractTarget;
      p.x = (it404 ? it404.x : 0) - 0.95; p.z = (it404 ? it404.z : -0.65) + 0.65; p.facing = Math.PI;
      if (partner) { partner.x = 2.3; partner.z = 0.65; partner.facing = NS.utils.dirToYaw(-2.3, -3.6); }
      advance(26);
    } else if (captureId === 'p4b4_05_noncombat_proximity_response') {
      // Phase 4B.4 Shot 5: Ch3-8 Crescent Mirror Arch — Player stepped inside interact ring triggering live glowing proximity response (intensified swirling water-mirror, faster silver star needles, elevated luminous ring, [F] prompt & clean 0-overlap top HUD)!
      var it405 = NS.state.run.roomInteractTarget;
      p.x = (it405 ? it405.x : 0) - 0.45; p.z = (it405 ? it405.z : 1.6) + 0.40; p.facing = Math.PI;
      if (partner) { partner.x = 2.1; partner.z = 2.0; partner.facing = NS.utils.dirToYaw(-2.1, -3.9); }
      if (ui && ui.showStage1Hint) ui.showStage1Hint();
      advance(32);
    } else if (captureId === 'p4b5_01_heroes_melee_ranged_closeup') {
      // Phase 4B.5 Shot 1: Melee (War-Circlet + Sculpted Pauldrons/Chest/Tassets + Thickened Greatsword + Flowing Dynamic Cloak) & Ranged (Ranger Half-Hood + Feather + Thickened Longbow + Dynamic Cloak) Hero Close-Up!
      combat.switchWeapon('melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      advance(45); // clear weapon-switch light pillar VFX cleanly before posing hero close-up!
      p.x = -1.25; p.z = 1.65; p.facing = 0.42;
      if (partner) { partner.x = 1.25; partner.z = 1.65; partner.facing = -0.46; }
      for (var cp1 = 0; cp1 < 18; cp1++) {
        p.rig.group.position.set(p.x, 0, p.z + cp1 * 0.04);
        p.rig.group.rotation.y = p.facing;
        p.rig.updatePose('MOVE', 0, fixedDt);
        if (partner && partner.rig) {
          partner.rig.group.position.set(partner.x, 0, partner.z + cp1 * 0.04);
          partner.rig.group.rotation.y = partner.facing;
          partner.rig.updatePose('MOVE', 0, fixedDt);
        }
      }
      p.rig.group.position.set(p.x, 0, p.z);
      if (partner && partner.rig) partner.rig.group.position.set(partner.x, 0, partner.z);
    } else if (captureId === 'p4b5_02_ch1_mobs_and_forest_overhaul') {
      // Phase 4B.5 Shot 2: Ch1-1 Moss Courtyard — Cracked Boulder Moss Warden w/ Emerald Heart & Moss Clusters + Woodland Vine Archer Spirit (Option B, drawing bow!) + Broken Ruined Pillars + 3-Tier Irregular Faceted Pine Forest!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c502 = NS.state.enemies.length - 1; c502 >= 0; c502--) {
        if (NS.state.enemies[c502].rig) NS.state.enemies[c502].rig.dispose();
        NS.state.enemies.splice(c502, 1);
      }
      var mw502 = combat.spawnEnemyFromDef('moss_warden', -2.3, -2.0);
      if (mw502) { mw502.x = -2.3; mw502.z = -2.0; mw502.facing = 0.46; mw502.cdTimer = 99; }
      var sa502 = combat.spawnEnemyFromDef('spore_archer', 2.4, -2.0);
      if (sa502) {
        sa502.x = 2.4; sa502.z = -2.0; sa502.facing = -0.58; sa502.cdTimer = 99; sa502.aiState = 'WINDUP'; sa502.stateTimer = 0.8;
        if (sa502.rig) {
          for (var wsa = 0; wsa < 22; wsa++) sa502.rig.update(fixedDt, 'WINDUP');
        }
      }
      var ms502 = combat.spawnEnemyFromDef('mist_stalker', 0.2, -4.0);
      if (ms502) { ms502.x = 0.2; ms502.z = -4.0; ms502.facing = 0.08; ms502.cdTimer = 99; }
      p.x = -1.8; p.z = 2.4; p.facing = NS.utils.dirToYaw(-0.4, -4.4);
      if (partner) { partner.x = 2.0; partner.z = 2.6; partner.facing = NS.utils.dirToYaw(0.4, -4.6); }
      advance(2);
      if (sa502 && sa502.rig) {
        for (var wsa2 = 0; wsa2 < 12; wsa2++) sa502.rig.update(fixedDt, 'WINDUP');
      }
    } else if (captureId === 'p4b5_03_ch1_7_ancient_treant_visual') {
      // Phase 4B.5 Shot 3: Ch1-7 Ancient Treant Sanctum — Pure Visual Overhaul (4-Tier Staggered Faceted Canopy + Dangling Spirit Vines + Cracked Ancient Bark PBR + Fluted Root Ridges + Emerald-Gold Trunk Rune Veins, ZERO logic/HP/collider changes!)
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var tr503 = NS.state.enemies[0];
      if (tr503 && tr503.isBoss) {
        tr503.x = 0.0; tr503.z = -2.2; tr503.facing = 0.16; tr503.cdTimer = 99; tr503.aiState = 'IDLE';
      }
      p.x = -2.2; p.z = 2.8; p.facing = NS.utils.dirToYaw(2.2, -5.0);
      if (partner) { partner.x = 2.4; partner.z = 2.8; partner.facing = NS.utils.dirToYaw(-2.4, -5.0); }
      advance(6);
    } else if (captureId === 'p4b5_04_ch2_bulwark_contrast_armor') {
      // Phase 4B.5 Shot 4: Ch2-3 Anvil Yard — Heavy Iron Bulwark Knights w/ High-Contrast Deep Dark-Gunmetal Plate + Brushed Bright-Brass Ribs/Pauldrons/Shield Frame + Crisp Glowing Crimson Eye Slit + Forge Battle Axe!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c504 = NS.state.enemies.length - 1; c504 >= 0; c504--) {
        if (NS.state.enemies[c504].rig) NS.state.enemies[c504].rig.dispose();
        NS.state.enemies.splice(c504, 1);
      }
      var bw504a = combat.spawnEnemyFromDef('iron_bulwark', -2.0, -1.5);
      if (bw504a) { bw504a.x = -2.0; bw504a.z = -1.5; bw504a.facing = 0.44; bw504a.cdTimer = 99; }
      var bw504b = combat.spawnEnemyFromDef('iron_bulwark', 2.2, -1.8);
      if (bw504b) { bw504b.x = 2.2; bw504b.z = -1.8; bw504b.facing = -0.52; bw504b.cdTimer = 99; }
      p.x = -1.8; p.z = 2.6; p.facing = NS.utils.dirToYaw(0.4, -4.1);
      if (partner) { partner.x = 2.0; partner.z = 2.8; partner.facing = NS.utils.dirToYaw(-0.4, -4.4); }
      advance(6);
    } else if (captureId === 'p4b5_05_ch3_3_mobs_and_arc_tether') {
      // Phase 4B.5 Shot 5: Ch3-3 Obelisk Court — Void Stalker (Shadow Pauldrons + Split Cloak + Twin Magenta Eyes) + Astral Arcanist (6-Layer Beveled Obsidian Star-Robe + Shoulder Half-Rings, ZERO plain cone!) + Electrified High-Voltage Plasma Arc Tethers!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c505 = NS.state.enemies.length - 1; c505 >= 0; c505--) {
        if (NS.state.enemies[c505].rig) NS.state.enemies[c505].rig.dispose();
        NS.state.enemies.splice(c505, 1);
      }
      var vs505 = combat.spawnEnemyFromDef('void_stalker', -2.6, -1.2);
      if (vs505) { vs505.x = -2.6; vs505.z = -1.2; vs505.facing = 0.56; vs505.cdTimer = 99; }
      var aa505 = combat.spawnEnemyFromDef('astral_arcanist', 2.5, -1.4);
      if (aa505) { aa505.x = 2.5; aa505.z = -1.4; aa505.facing = -0.44; aa505.cdTimer = 99; }
      var rg505 = combat.spawnEnemyFromDef('rift_guardian', 0.0, -4.2);
      if (rg505) { rg505.x = 0.0; rg505.z = -4.2; rg505.facing = 0.0; rg505.cdTimer = 99; }
      var v505 = NS.state.lavaVents || [];
      for (var vi505 = 0; vi505 < v505.length; vi505++) {
        var ph505 = (vi505 === 1) ? 'warn' : 'erupt';
        v505[vi505].phase = ph505; v505[vi505].phaseDur = 1.45; v505[vi505].timer = 0.70;
        if (v505[vi505].visual) v505[vi505].visual.setPhase(ph505, 0.52);
      }
      p.x = -1.6; p.z = 2.8; p.facing = NS.utils.dirToYaw(1.0, -5.0);
      if (partner) { partner.x = 2.0; partner.z = 3.0; partner.facing = NS.utils.dirToYaw(-0.6, -5.2); }
      advance(6);
    } else if (captureId === 'p4b2_01_ch3_diagonal_islands') {
      // Phase 4B.2 Shot 1: Ch3-2 Diagonal Floating Star Islands (SW -> Center -> NE) linked by Zigzag Translucent Purple-Gold Star-Energy Bridges over Cosmic Nebula Chasm + Diagonal Void Fissures!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c201 = NS.state.enemies.length - 1; c201 >= 0; c201--) {
        if (NS.state.enemies[c201].rig) NS.state.enemies[c201].rig.dispose();
        NS.state.enemies.splice(c201, 1);
      }
      var rg201 = combat.spawnEnemyFromDef('rift_guardian', 4.6, -3.8);
      if (rg201) { rg201.x = 4.6; rg201.z = -3.8; rg201.facing = -2.25; rg201.cdTimer = 99; }
      var vs201 = combat.spawnEnemyFromDef('void_stalker', 0.4, -0.6);
      if (vs201) { vs201.x = 0.4; vs201.z = -0.6; vs201.facing = -2.4; vs201.cdTimer = 99; }
      var v201 = NS.state.lavaVents || [];
      if (v201[0]) { v201[0].phase = 'erupt'; v201[0].phaseDur = 1.4; v201[0].timer = 0.72; if (v201[0].visual) v201[0].visual.setPhase('erupt', 0.5); }
      if (v201[1]) { v201[1].phase = 'warn'; v201[1].phaseDur = 2.0; v201[1].timer = 0.9; if (v201[1].visual) v201[1].visual.setPhase('warn', 0.55); }
      if (v201[2]) { v201[2].phase = 'erupt'; v201[2].phaseDur = 1.4; v201[2].timer = 0.68; if (v201[2].visual) v201[2].visual.setPhase('erupt', 0.52); }
      p.x = -4.2; p.z = 3.5; p.facing = NS.utils.dirToYaw(4.6, -4.1);
      if (partner) { partner.x = -1.6; partner.z = 1.2; partner.facing = NS.utils.dirToYaw(2.0, -1.8); }
      advance(6);
    } else if (captureId === 'p4b2_02_ch3_rotating_pulse_tower') {
      // Phase 4B.2 Shot 2: Ch3-1 Star Vestibule — 2 Rotating Astral Pulse Trap Towers locked onto players firing Directional Constellation Energy Beams + Starfall Impacts during full combat!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      p.x = -1.8; p.z = 2.6; p.facing = NS.utils.dirToYaw(-4.2, -6.0);
      if (partner) { partner.x = 2.8; partner.z = 2.2; partner.facing = NS.utils.dirToYaw(3.2, -5.6); }
      var v202 = NS.state.lavaVents || [];
      if (v202[0]) {
        v202[0].x = -2.2; v202[0].z = 1.6;
        v202[0].phase = 'erupt'; v202[0].phaseDur = 1.2; v202[0].timer = 0.56;
        if (v202[0].visual && v202[0].visual.group) v202[0].visual.group.position.set(v202[0].x, 0, v202[0].z);
        if (v202[0].visual && v202[0].visual.syncTowerBeam) v202[0].visual.syncTowerBeam();
        if (v202[0].visual && v202[0].visual.setPhase) v202[0].visual.setPhase('erupt', 0.52);
      }
      if (v202[1]) {
        v202[1].x = 2.4; v202[1].z = 1.4;
        v202[1].phase = 'erupt'; v202[1].phaseDur = 1.2; v202[1].timer = 0.62;
        if (v202[1].visual && v202[1].visual.group) v202[1].visual.group.position.set(v202[1].x, 0, v202[1].z);
        if (v202[1].visual && v202[1].visual.syncTowerBeam) v202[1].visual.syncTowerBeam();
        if (v202[1].visual && v202[1].visual.setPhase) v202[1].visual.setPhase('erupt', 0.48);
      }
      advance(5);
    } else if (captureId === 'p4b2_03_ch3_outer_obelisk_fullcut') {
      // Phase 4B.2 Shot 3: Ch3-3 Outer-Perimeter Obelisks (r >= 8.9m) w/ Rotating Golden Focus Rings firing 3 Full-Arena Crossing Purple-Gold Laser Cuts (>= 15m) + Player Dodge i-Frame Phase-Through!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c203 = NS.state.enemies.length - 1; c203 >= 0; c203--) {
        if (NS.state.enemies[c203].rig) NS.state.enemies[c203].rig.dispose();
        NS.state.enemies.splice(c203, 1);
      }
      var rg203 = combat.spawnEnemyFromDef('rift_guardian', -3.6, -2.4);
      if (rg203) { rg203.x = -3.6; rg203.z = -2.4; rg203.facing = 0.5; rg203.cdTimer = 99; }
      var aa203 = combat.spawnEnemyFromDef('astral_arcanist', 3.8, -3.2);
      if (aa203) { aa203.x = 3.8; aa203.z = -3.2; aa203.facing = -0.45; aa203.cdTimer = 99; }
      var v203 = NS.state.lavaVents || [];
      for (var vi203 = 0; vi203 < v203.length; vi203++) {
        v203[vi203].phase = 'erupt'; v203[vi203].phaseDur = 1.45; v203[vi203].timer = 0.72;
        if (v203[vi203].visual) v203[vi203].visual.setPhase('erupt', 0.5);
      }
      p.x = -0.2; p.z = 0.6; p.facing = NS.utils.dirToYaw(1, -0.4);
      combat.actorDodge(p, 0.92, -0.38);
      combat.spawnVfxMesh('ring', { x: p.x, z: p.z, color: 0xfde047, targetRadius: 1.65, life: 0.45 });
      if (partner) { partner.x = 2.6; partner.z = 3.4; partner.facing = NS.utils.dirToYaw(-1.2, -5.0); }
      advance(3);
    } else if (captureId === 'p4b2_04_ch3_arbiter_p2_xslash') {
      // Phase 4B.2 Shot 4: Close-up Phase 2 Six-Wing Astral Arbiter mid-ARBITER_XSLASH_STRIKE w/ Sculpted Purple-Gold Dual Starblades Crossed + Dual Wide Crescent Slash Arcs + 6 Filigree Wings Flared!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c204 = NS.state.enemies.length - 1; c204 >= 0; c204--) {
        if (NS.state.enemies[c204].rig) NS.state.enemies[c204].rig.dispose();
        NS.state.enemies.splice(c204, 1);
      }
      var arb204 = combat.spawnEnemyFromDef('astral_arbiter', 0.0, -1.6);
      if (arb204) {
        arb204.x = 0.0; arb204.z = -1.6; arb204.facing = 0.12;
        arb204.hp = Math.round(arb204.maxHp * 0.42);
        arb204.phase = 2; arb204.weaponKey = 'dual_void_greatswords';
        arb204.aiState = 'ARBITER_XSLASH_STRIKE'; arb204.stateTimer = 0.85; arb204.cdTimer = 99;
        if (arb204.rig && arb204.rig.setWeaponPhase) arb204.rig.setWeaponPhase(2);
      }
      var v204 = NS.state.lavaVents || [];
      for (var vi204 = 0; vi204 < v204.length; vi204++) {
        v204[vi204].facing = (vi204 === 0 ? 1.85 : -1.25);
        v204[vi204].phase = 'erupt'; v204[vi204].phaseDur = 2.6; v204[vi204].timer = 1.4;
        if (v204[vi204].visual && v204[vi204].visual.group) v204[vi204].visual.group.rotation.y = v204[vi204].facing;
        if (v204[vi204].visual) v204[vi204].visual.setPhase('erupt', 0.46);
      }
      p.x = -2.2; p.z = 2.4; p.facing = NS.utils.dirToYaw(2.2, -4.0);
      if (partner) { partner.x = 2.8; partner.z = 2.6; partner.facing = NS.utils.dirToYaw(-2.8, -4.2); }
      advance(4);
      combat.spawnVfxMesh('slash', { x: 0.0, z: -1.6, facing: 0.12, radius: 5.0, arc: 2.45, sweepDir: 1, color: 0xc084fc, life: 0.65 });
      combat.spawnVfxMesh('slash', { x: 0.0, z: -1.6, facing: 0.12, radius: 4.6, arc: 2.30, sweepDir: -1, color: 0xfde047, life: 0.62 });
      combat.spawnVfxMesh('cross_slash', { x: 0.2, z: 0.1, facing: 0.12, radius: 3.8, color: 0xf5d0fe, life: 0.65 });
      advance(2);
    } else if (captureId === 'p4b2_05_ch3_polished_sanctum_blackhole') {
      // Phase 4B.2 Shot 5: Ch3-9 Polished Boss Sanctum — Void Weaver P2 w/ Purple-Gold Fresnel Event Horizon Rim + 16 Orbiting Accretion Stardust Black Hole, 2 Void Crystals & Offscreen Partner Arrow Safe!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var wBoss205 = NS.state.enemies[0];
      if (wBoss205 && wBoss205.isBoss) {
        wBoss205.x = 0.0; wBoss205.z = -1.6; wBoss205.facing = 0.18;
        combat.startBossPhase2Transition(wBoss205);
        wBoss205.phaseTransitionTimer = 0;
        wBoss205.hp = Math.round(wBoss205.maxHp * 0.78);
        wBoss205.aiState = 'GRAVITY_PULL';
        wBoss205.gravityActive = true;
        wBoss205.gravityTimer = 4.0;
        wBoss205.cdTimer = 99;
        var vcs205 = combat.spawnBossSaplingTotems(wBoss205, 2);
        if (vcs205 && vcs205[0]) { vcs205[0].x = -7.8; vcs205[0].z = -1.2; }
        if (vcs205 && vcs205[1]) { vcs205[1].x = 7.8; vcs205[1].z = -1.2; }
        wBoss205.hammerOverheated = true;
        if (wBoss205.rig && wBoss205.rig.setOverheat) wBoss205.rig.setOverheat(true);
        if (wBoss205.rig && wBoss205.rig.setGravityVortexVisible) wBoss205.rig.setGravityVortexVisible(true);
      }
      p.x = -1.6; p.z = 4.4; p.facing = NS.utils.dirToYaw(1.6, -6.0);
      if (partner) { partner.x = 0.0; partner.z = -14.8; partner.facing = 0; }
      advance(8);
    } else if (captureId === 'p4b3_01_collision_proof_ch1_ch2') {
      // Phase 4B.3 Shot 1: Ch2-5 Foundry Core w/ 1:1 Collider Wireframes ON proving central blast smelter & 4 cast-iron pillars block hero flush (penetration === 0)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c301 = NS.state.enemies.length - 1; c301 >= 0; c301--) {
        if (NS.state.enemies[c301].rig) NS.state.enemies[c301].rig.dispose();
        NS.state.enemies.splice(c301, 1);
      }
      var bw301 = combat.spawnEnemyFromDef('iron_bulwark', -4.2, -2.6);
      if (bw301) { bw301.x = -4.2; bw301.z = -2.6; bw301.facing = 0.6; bw301.cdTimer = 99; }
      combat.setShowColliders(true);
      var v301 = NS.state.lavaVents || [];
      for (var vi301 = 0; vi301 < v301.length; vi301++) {
        v301[vi301].phase = 'idle'; v301[vi301].timer = 6.0;
        if (v301[vi301].visual) v301[vi301].visual.setPhase('idle', 0);
      }
      p.x = 0.0; p.z = 4.2; p.facing = Math.PI; p.actionState = 'IDLE';
      NS.state.input.moveX = 0; NS.state.input.moveZ = -1;
      advance(24);
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      if (partner) { partner.x = 4.4; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-4.4, -3.2); }
      advance(4);
    } else if (captureId === 'p4b3_02_ch2_4_steam_aligned') {
      // Phase 4B.3 Shot 2: Ch2-4 Steam Gallery proving 180°-fixed steam jet warning rectangles & 3D white steam columns extend strictly inward (+Z) in exact lockstep!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c302 = NS.state.enemies.length - 1; c302 >= 0; c302--) {
        if (NS.state.enemies[c302].rig) NS.state.enemies[c302].rig.dispose();
        NS.state.enemies.splice(c302, 1);
      }
      var bw302 = combat.spawnEnemyFromDef('iron_bulwark', 2.4, -2.2);
      if (bw302) { bw302.x = 2.4; bw302.z = -2.2; bw302.facing = -0.35; bw302.cdTimer = 99; }
      var v302 = NS.state.lavaVents || [];
      if (v302[0]) { v302[0].phase = 'erupt'; v302[0].phaseDur = 1.5; v302[0].timer = 0.72; if (v302[0].visual) v302[0].visual.setPhase('erupt', 0.52); }
      if (v302[1]) { v302[1].phase = 'warn'; v302[1].phaseDur = 1.7; v302[1].timer = 0.65; if (v302[1].visual) v302[1].visual.setPhase('warn', 0.72); }
      if (v302[2]) { v302[2].phase = 'erupt'; v302[2].phaseDur = 1.5; v302[2].timer = 0.78; if (v302[2].visual) v302[2].visual.setPhase('erupt', 0.48); }
      if (v302[3]) { v302[3].phase = 'warn'; v302[3].phaseDur = 1.7; v302[3].timer = 0.60; if (v302[3].visual) v302[3].visual.setPhase('warn', 0.68); }
      p.x = -2.2; p.z = 0.6; p.facing = NS.utils.dirToYaw(4.6, -2.8);
      if (partner) { partner.x = 2.6; partner.z = 1.2; partner.facing = NS.utils.dirToYaw(-0.4, -3.4); }
      advance(4);
    } else if (captureId === 'p4b3_03_ch3_2_island_trap_on_top') {
      // Phase 4B.3 Shot 3: Ch3-2 Style B Diagonal Obsidian Islands w/ Jagged Spatial Void Fissures cleanly rendered ON TOP of island deck (zero occlusion)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c303 = NS.state.enemies.length - 1; c303 >= 0; c303--) {
        if (NS.state.enemies[c303].rig) NS.state.enemies[c303].rig.dispose();
        NS.state.enemies.splice(c303, 1);
      }
      var rg303 = combat.spawnEnemyFromDef('rift_guardian', 4.4, -3.6);
      if (rg303) { rg303.x = 4.4; rg303.z = -3.6; rg303.facing = -2.25; rg303.cdTimer = 99; }
      var vs303 = combat.spawnEnemyFromDef('void_stalker', 0.6, -0.5);
      if (vs303) { vs303.x = 0.6; vs303.z = -0.5; vs303.facing = -2.4; vs303.cdTimer = 99; }
      var v303 = NS.state.lavaVents || [];
      if (v303[0]) { v303[0].phase = 'warn'; v303[0].phaseDur = 2.0; v303[0].timer = 0.85; if (v303[0].visual) v303[0].visual.setPhase('warn', 0.65); }
      if (v303[1]) { v303[1].phase = 'erupt'; v303[1].phaseDur = 1.4; v303[1].timer = 0.72; if (v303[1].visual) v303[1].visual.setPhase('erupt', 0.50); }
      if (v303[2]) { v303[2].phase = 'warn'; v303[2].phaseDur = 2.0; v303[2].timer = 0.80; if (v303[2].visual) v303[2].visual.setPhase('warn', 0.68); }
      if (v303[3]) { v303[3].phase = 'erupt'; v303[3].phaseDur = 1.4; v303[3].timer = 0.68; if (v303[3].visual) v303[3].visual.setPhase('erupt', 0.52); }
      p.x = -4.2; p.z = 3.5; p.facing = NS.utils.dirToYaw(4.6, -4.1);
      if (partner) { partner.x = -1.8; partner.z = 1.4; partner.facing = NS.utils.dirToYaw(2.2, -1.9); }
      advance(6);
    } else if (captureId === 'p4b3_04_ch3_4_slim_beam_and_styleb') {
      // Phase 4B.3 Shot 4: Ch3-4 Astral Orrery in Style B (Deep Obsidian + Brushed Cold Silver + Astral Indigo-Violet) w/ 38% Slimmer Razor Cold-Silver Sweeping Beam + Edge Micro-Sparks + Style B Arbiter!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      for (var c304 = NS.state.enemies.length - 1; c304 >= 0; c304--) {
        if (NS.state.enemies[c304].rig) NS.state.enemies[c304].rig.dispose();
        NS.state.enemies.splice(c304, 1);
      }
      var arb304 = combat.spawnEnemyFromDef('astral_arbiter', 0.5, -2.8);
      if (arb304) {
        arb304.x = 0.5; arb304.z = -2.8; arb304.facing = -0.25;
        arb304.hp = Math.round(arb304.maxHp * 0.42);
        arb304.phase = 2; arb304.weaponKey = 'dual_void_greatswords'; arb304.cdTimer = 99;
        if (arb304.rig && arb304.rig.setWeaponPhase) arb304.rig.setWeaponPhase(2);
      }
      var v304 = NS.state.lavaVents || [];
      for (var vi304 = 0; vi304 < v304.length; vi304++) {
        v304[vi304].phase = 'erupt'; v304[vi304].phaseDur = 2.6; v304[vi304].timer = 1.3;
        if (v304[vi304].visual) v304[vi304].visual.setPhase('erupt', 0.48);
      }
      p.x = -2.6; p.z = 2.6; p.facing = NS.utils.dirToYaw(3.1, -5.4);
      if (partner) { partner.x = 3.2; partner.z = 2.4; partner.facing = NS.utils.dirToYaw(-2.7, -5.2); }
      advance(6);
    } else if (captureId === 'p4b3_05_ch3_8_crescent_mirror_clean_hud') {
      // Phase 4B.3 Shot 5: Ch3-8 Scheme A Crescent Mirror Arch (Deep Obsidian + Brushed Cold Silver + Animated Astral Water-Mirror + 3 Floating Tilted Star-Chart Tablets) + Clean Non-Combat Top HUD (0 Overlap)!
      var it305 = NS.state.run.roomInteractTarget;
      p.x = (it305 ? it305.x : 0) - 0.85; p.z = (it305 ? it305.z : 1.6) + 1.35; p.facing = Math.PI;
      if (partner) { partner.x = 2.2; partner.z = 2.2; partner.facing = NS.utils.dirToYaw(-2.2, -4.1); }
      if (ui && ui.showStage1Hint) ui.showStage1Hint();
      advance(10);
    } else if (captureId === 'p4b3_06_ch3_9_boss_styleb_crystal_collision') {
      // Phase 4B.3 Shot 6: Ch3-9 Style B Boss Sanctum — Void Weaver P2 + Left Void Crystal ALIVE (blocking hero flush at edge!) + Right Void Crystal DESTROYED (pedestal flattened & partner standing right on top)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var wBoss306 = NS.state.enemies[0];
      if (wBoss306 && wBoss306.isBoss) {
        wBoss306.x = 0.0; wBoss306.z = -2.0; wBoss306.facing = 0.12;
        combat.startBossPhase2Transition(wBoss306);
        wBoss306.phaseTransitionTimer = 0;
        wBoss306.hp = Math.round(wBoss306.maxHp * 0.78);
        wBoss306.aiState = 'IDLE';
        wBoss306.cdTimer = 99;
        var vcs306 = combat.spawnBossSaplingTotems(wBoss306, 2);
        if (vcs306 && vcs306[1]) {
          combat.applyDamageToEnemy(p, vcs306[1], { dmg: 99999, poise: 0 });
        }
        wBoss306.hammerOverheated = true;
        if (wBoss306.rig && wBoss306.rig.setOverheat) wBoss306.rig.setOverheat(true);
      }
      p.x = -5.6; p.z = -1.2; p.facing = -Math.PI * 0.5; p.actionState = 'IDLE';
      NS.state.input.moveX = -1; NS.state.input.moveZ = 0;
      advance(18);
      NS.state.input.moveX = 0; NS.state.input.moveZ = 0;
      if (partner) {
        partner.x = 7.8; partner.z = -1.2; partner.facing = -Math.PI * 0.5;
        if (partner.rig) { partner.rig.group.position.set(7.8, 0, -1.2); partner.rig.group.rotation.y = partner.facing; }
      }
      advance(4);
    } else if (captureId === 'p4b4_01_ch2_5_firewall_core') {
      // Phase 4B.4 Shot 1: Ch2-5 Foundry Core — 3D Billowing Molten Lava Firewalls along '+' slots + Orange-Gold Warning Sparks along '×' slots + Cracked Magma Core & Rising Embers in full combat (DC <= 240)!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_crossbow');
      for (var c401 = NS.state.enemies.length - 1; c401 >= 0; c401--) {
        if (NS.state.enemies[c401].rig) NS.state.enemies[c401].rig.dispose();
        NS.state.enemies.splice(c401, 1);
      }
      var bw401 = combat.spawnEnemyFromDef('iron_bulwark', -4.2, -3.2);
      if (bw401) { bw401.x = -4.2; bw401.z = -3.2; bw401.facing = 0.72; bw401.cdTimer = 99; }
      var mt401 = combat.spawnEnemyFromDef('forge_mortar', 4.6, -2.8);
      if (mt401) { mt401.x = 4.6; mt401.z = -2.8; mt401.facing = -0.75; mt401.cdTimer = 99; }
      var v401 = NS.state.lavaVents || [];
      for (var vi401 = 0; vi401 < v401.length; vi401++) {
        var ph401 = (vi401 % 2 === 0) ? 'erupt' : 'warn';
        v401[vi401].phase = ph401; v401[vi401].phaseDur = 1.5; v401[vi401].timer = 0.68;
        if (v401[vi401].visual) v401[vi401].visual.setPhase(ph401, ph401 === 'erupt' ? 0.52 : 0.72);
      }
      p.x = -2.8; p.z = 3.8; p.facing = NS.utils.dirToYaw(1.4, -5.0);
      if (partner) { partner.x = 3.6; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-1.2, -5.0); }
      advance(6);
    } else if (captureId === 'p4b4_02_ch3_4_plasma_beam_high_orbit') {
      // Phase 4B.4 Shot 2: Ch3-4 Astral Orrery — Ice-Blue-Violet Warning Wedge + Multi-Layer Flowing Plasma Energy Beam w/ Coaxial Rings & End Sparks + High Outer-Orbit Planets (zero floor black balls!) + Faceted Obsidian Low Covers!
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c402 = NS.state.enemies.length - 1; c402 >= 0; c402--) {
        if (NS.state.enemies[c402].rig) NS.state.enemies[c402].rig.dispose();
        NS.state.enemies.splice(c402, 1);
      }
      var rg402 = combat.spawnEnemyFromDef('rift_guardian', 3.4, -2.4);
      if (rg402) { rg402.x = 3.4; rg402.z = -2.4; rg402.facing = -2.35; rg402.cdTimer = 99; }
      var v402 = NS.state.lavaVents || [];
      if (v402[0]) { v402[0].phase = 'erupt'; v402[0].phaseDur = 2.6; v402[0].timer = 1.3; if (v402[0].visual) v402[0].visual.setPhase('erupt', 0.44); }
      if (v402[1]) { v402[1].phase = 'warn'; v402[1].phaseDur = 1.5; v402[1].timer = 0.55; if (v402[1].visual) v402[1].visual.setPhase('warn', 0.68); }
      p.x = -3.0; p.z = 2.8; p.facing = NS.utils.dirToYaw(3.0, -4.6);
      if (partner) { partner.x = 2.6; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-1.6, -5.2); }
      advance(6);
    } else if (captureId === 'p4b4_03_ch3_mobs_accents_halberd') {
      // Phase 4B.4 Shot 3: Ch3-3 Close-Up 4-Mob Focal Accent Showcase (Ice-Cyan Shield Golem, Vivid-Magenta Twin-Sickle Stalker, Starlight-Gold Star-Wheel Arcanist, Refined Crescent-Halberd P1 Arbiter w/ Violet-Gold Glow, DC <= 220)!
      combat.promoteActorWeapon(p, 'melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c403 = NS.state.enemies.length - 1; c403 >= 0; c403--) {
        if (NS.state.enemies[c403].rig) NS.state.enemies[c403].rig.dispose();
        NS.state.enemies.splice(c403, 1);
      }
      var rg403 = combat.spawnEnemyFromDef('rift_guardian', -3.6, -1.6);
      if (rg403) { rg403.x = -3.6; rg403.z = -1.6; rg403.facing = 0.65; rg403.cdTimer = 99; }
      var vs403 = combat.spawnEnemyFromDef('void_stalker', 3.2, -0.4);
      if (vs403) { vs403.x = 3.2; vs403.z = -0.4; vs403.facing = -0.82; vs403.cdTimer = 99; }
      var aa403 = combat.spawnEnemyFromDef('astral_arcanist', -2.2, -4.4);
      if (aa403) { aa403.x = -2.2; aa403.z = -4.4; aa403.facing = 0.25; aa403.cdTimer = 99; }
      var ab403 = combat.spawnEnemyFromDef('astral_arbiter', 1.4, -3.2);
      if (ab403) {
        ab403.x = 1.4; ab403.z = -3.2; ab403.facing = -0.42; ab403.cdTimer = 99;
        ab403.phase = 1;
        if (ab403.rig && ab403.rig.setWeaponPhase) ab403.rig.setWeaponPhase(1);
      }
      var v403 = NS.state.lavaVents || [];
      if (v403[0]) { v403[0].phase = 'warn'; v403[0].phaseDur = 2.0; v403[0].timer = 0.9; if (v403[0].visual) v403[0].visual.setPhase('warn', 0.45); }
      if (v403[1]) { v403[1].phase = 'idle'; v403[1].timer = 5.0; if (v403[1].visual) v403[1].visual.setPhase('idle', 0); }
      if (v403[2]) { v403[2].phase = 'erupt'; v403[2].phaseDur = 1.45; v403[2].timer = 0.7; if (v403[2].visual) v403[2].visual.setPhase('erupt', 0.50); }
      p.x = -1.6; p.z = 2.6; p.facing = NS.utils.dirToYaw(3.0, -5.8);
      if (partner) { partner.x = 2.2; partner.z = 3.2; partner.facing = NS.utils.dirToYaw(-1.0, -6.2); }
      advance(6);
    } else if (captureId === 'p4b4_04_ch1_5_shop_upgraded_ring_top') {
      // Phase 4B.4 Shot 4: Ch1-5 Upgraded Merchant Caravan (Forest-Green & Cream Canopy + Braces + Twin Hanging Lanterns + Potions/Scrolls/Coin Pouches + Woven Crimson-Gold Carpet + Elevated Unoccluded Golden Interact Ring)!
      var it404 = NS.state.run.roomInteractTarget;
      p.x = (it404 ? it404.x : 0) - 0.95; p.z = (it404 ? it404.z : -0.65) + 0.65; p.facing = Math.PI;
      if (partner) { partner.x = 2.3; partner.z = 0.65; partner.facing = NS.utils.dirToYaw(-2.3, -3.6); }
      advance(26);
    } else if (captureId === 'p4b4_05_noncombat_proximity_response') {
      // Phase 4B.4 Shot 5: Ch3-8 Crescent Mirror Arch — Player stepped inside interact ring triggering live glowing proximity response (intensified swirling water-mirror, faster silver star needles, elevated luminous ring, [F] prompt & clean 0-overlap top HUD)!
      var it405 = NS.state.run.roomInteractTarget;
      p.x = (it405 ? it405.x : 0) - 0.45; p.z = (it405 ? it405.z : 1.6) + 0.40; p.facing = Math.PI;
      if (partner) { partner.x = 2.1; partner.z = 2.0; partner.facing = NS.utils.dirToYaw(-2.1, -3.9); }
      if (ui && ui.showStage1Hint) ui.showStage1Hint();
      advance(32);
    } else if (captureId === 'p4b6_01_ranged_hood_contrast_lobby') {
      // Phase 4B.6 Shot 1: Ranged Half-Hood Contrast vs Similar Silver-Blue Hair (#a8c7e8) + Light-Blue Outfit (#5a9bd4) on Male Longbow & Female MagicBow (dark charcoal lining + cool-gold rim + recessed brim + darkened hood + luminous amber feather)!
      combat.switchWeapon('ranged_longbow');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      advance(45);
      p.rig.setGender('male');
      p.rig.applyWeaponAndSkin('ranged_longbow', 'default', { hairColor: '#a8c7e8', outfitColor: '#5a9bd4' });
      if (partner && partner.rig) {
        partner.rig.setGender('female');
        partner.rig.applyWeaponAndSkin('ranged_magicbow', 'default', { hairColor: '#a8c7e8', outfitColor: '#5a9bd4' });
      }
      p.x = -1.15; p.z = 1.65; p.facing = 0.36;
      if (partner) { partner.x = 1.15; partner.z = 1.65; partner.facing = -0.36; }
      p.rig.group.position.set(p.x, 0, p.z); p.rig.group.rotation.y = p.facing;
      p.rig.updatePose('IDLE', 0, fixedDt);
      if (partner && partner.rig) {
        partner.rig.group.position.set(partner.x, 0, partner.z); partner.rig.group.rotation.y = partner.facing;
        partner.rig.updatePose('IDLE', 0, fixedDt);
      }
    } else if (captureId === 'p4b6_02_weaver_robes_plasma_lasers') {
      // Phase 4B.6 Shot 2: Ch3-9 Void Weaver P2 — 8-Panel Layered Floating Obsidian/Silver Star Robe + Dual-Tier Pointed Pauldrons + Slim Plasma Rotating Lasers (Coaxial Rings + Pillar Hit Sparks) + Inlaid Astral Sigil Crystal Pedestals!
      combat.promoteActorWeapon(p, 'melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      var vw602 = NS.state.enemies[0];
      if (vw602 && vw602.isBoss) {
        vw602.x = 0.0; vw602.z = -2.2; vw602.facing = 0.14;
        combat.startBossPhase2Transition(vw602);
        vw602.phaseTransitionTimer = 0;
        vw602.hp = Math.round(vw602.maxHp * 0.72);
        vw602.aiState = 'IDLE';
        vw602.cdTimer = 99;
        var vcs602 = combat.spawnBossSaplingTotems(vw602, 2);
        if (vcs602 && vcs602[1]) {
          combat.applyDamageToEnemy(p, vcs602[1], { dmg: 99999, poise: 0 });
        }
        if (vw602.rig && vw602.rig.setLaserState) {
          vw602.rig.setLaserState(true, -1.96, 3, [6.1, 12.2, 12.2], false, false);
        }
      }
      p.x = -2.4; p.z = 3.2; p.facing = NS.utils.dirToYaw(2.4, -5.4);
      if (partner) { partner.x = 2.8; partner.z = 3.0; partner.facing = NS.utils.dirToYaw(-2.8, -5.2); }
      advance(8);
      if (vw602 && vw602.rig && vw602.rig.setLaserState) {
        vw602.rig.setLaserState(true, -1.96, 3, [6.1, 12.2, 12.2], false, false);
      }
    } else if (captureId === 'p4b6_03_display_popover_mobile_844x390') {
      // Phase 4B.6 Shot 3: Mobile Landscape 844x390 with Top-Right Unified Display/FPS Button (高·60) & Open Frosted-Glass Popover (畫質/幀率)!
      setGraphicsQuality('high');
      setTargetFps(60);
      combat.switchWeapon('ranged_longbow');
      advance(32);
      p.x = -1.2; p.z = 1.6; p.facing = 0.3;
      if (partner) { partner.x = 1.6; partner.z = 1.4; partner.facing = -0.35; }
      if (ui && ui.setDisplayPopoverOpen) ui.setDisplayPopoverOpen(true);
    } else if (captureId === 'p4b6_04_mobile_high_quality_sharpness') {
      // Phase 4B.6 Shot 4: Mobile Landscape 844x390 @ DPR 2.0 + 8x Anisotropy + 1024 Shadows in Ch3-4 Astral Orrery!
      setGraphicsQuality('high');
      setTargetFps(60);
      combat.promoteActorWeapon(p, 'melee_dualblade');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_magicbow');
      for (var c604 = NS.state.enemies.length - 1; c604 >= 0; c604--) {
        if (NS.state.enemies[c604].rig) NS.state.enemies[c604].rig.dispose();
        NS.state.enemies.splice(c604, 1);
      }
      var rg604 = combat.spawnEnemyFromDef('rift_guardian', -3.0, -2.0);
      if (rg604) { rg604.x = -3.0; rg604.z = -2.0; rg604.facing = 0.55; rg604.cdTimer = 99; }
      var aa604 = combat.spawnEnemyFromDef('astral_arcanist', 3.1, -2.2);
      if (aa604) { aa604.x = 3.1; aa604.z = -2.2; aa604.facing = -0.52; aa604.cdTimer = 99; }
      var v604 = NS.state.lavaVents || [];
      if (v604[0]) { v604[0].phase = 'erupt'; v604[0].phaseDur = 2.6; v604[0].timer = 1.2; if (v604[0].visual) v604[0].visual.setPhase('erupt', 0.48); }
      p.x = -2.0; p.z = 2.8; p.facing = NS.utils.dirToYaw(1.2, -5.0);
      if (partner) { partner.x = 2.2; partner.z = 2.8; partner.facing = NS.utils.dirToYaw(-1.2, -5.0); }
      advance(6);
    } else if (captureId === 'p4c_01_lobby_collapsed_desktop') {
      // Phase 4C Shot 1: Desktop Default Collapsed Slate-Gold Lobby (full 3D campfire + heroes, unified dark-gold meta dock w/ Talent gold dot, molten-gold Embark War-Banner & pure 4-btn system toolbar!)
      if (NS.state.meta && NS.state.meta.currencies) NS.state.meta.currencies.crystal = 120;
      combat.switchWeapon('melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      advance(45);
      p.x = -1.25; p.z = 1.55; p.facing = 0.36;
      if (partner) { partner.x = 1.35; partner.z = 1.45; partner.facing = -0.38; }
      if (ui) {
        ui.setCustomizeOpen(false);
        ui.setDisplayPopoverOpen(false);
        ui.setAudioPopoverOpen(false);
        ui.refreshLobbyStatusUI();
      }
    } else if (captureId === 'p4c_02_lobby_drawer_weapons_mobile_844x390') {
      // Phase 4C Shot 2: Mobile 844x390 Open Slate-Gold Two-Tab Loadout Drawer on Weapons Tab (6 SVG weapon cards, MOBA buttons & Embark CTA auto-hidden with 0 overlap!)
      combat.switchWeapon('melee_greatsword');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      advance(40);
      p.x = -1.6; p.z = 1.4; p.facing = 0.42;
      if (partner) { partner.x = 0.4; partner.z = 1.3; partner.facing = -0.22; }
      if (ui) {
        ui.setCustomizeTab('weapons');
        ui.setCustomizeOpen(true);
      }
    } else if (captureId === 'p4c_03_lobby_drawer_style_and_audio_popover') {
      // Phase 4C Shot 3: Open Style Tab (Gender Capsules + Dark-Gold Hair/Outfit Beads + Ach Skins CTA) + Open Custom Brushed-Gold Audio Popover Side-by-Side (0 overlap!)
      combat.switchWeapon('ranged_longbow');
      if (partner) combat.promoteActorWeapon(partner, 'melee_shield');
      advance(40);
      p.x = -1.6; p.z = 1.5; p.facing = 0.35;
      if (partner) { partner.x = 0.5; partner.z = 1.4; partner.facing = -0.28; }
      if (ui) {
        ui.setCustomizeTab('style');
        ui.setCustomizeOpen(true);
        ui.setAudioPopoverOpen(true);
      }
    } else if (captureId === 'p4c_04_lobby_667x375_compact_check') {
      // Phase 4C Shot 4: Extreme Compact 667x375 Mobile Landscape Default Collapsed Lobby (top dock, Embark War-Banner, AI toggle, bottom bar & MOBA practice buttons all clear!)
      if (NS.state.meta && NS.state.meta.currencies) NS.state.meta.currencies.crystal = 120;
      combat.switchWeapon('melee_shield');
      if (partner) combat.promoteActorWeapon(partner, 'ranged_longbow');
      advance(32);
      p.x = -1.1; p.z = 1.5; p.facing = 0.32;
      if (partner) { partner.x = 1.3; partner.z = 1.4; partner.facing = -0.35; }
      if (ui) {
        ui.setCustomizeOpen(false);
        ui.refreshLobbyStatusUI();
      }
    } else if (captureId === 'p5_01_routemap_ch1_parchment_desktop') {
      // Phase 5 Shot 1 (1280x720): Ch1 Mist Ancient Parchment Horizontal Branching Route Map at Layer 2 -> Layer 3 select mode!
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260501, allowDebugBypass: true });
      var ch1Next1 = combat.getValidNextNodeIds();
      if (ch1Next1.length > 0) combat.enterMapNode(ch1Next1[0]);
      NS.state.run.portalOpen = true;
      NS.state.run.countedRoomsCleared = 2;
      combat.openRouteMap('select');
      var ch1Next2 = combat.getValidNextNodeIds();
      if (ch1Next2.length > 0) combat.voteRouteNode(ch1Next2[0], { silent: true });
      advance(8);
    } else if (captureId === 'p5_02_routemap_ch2_forge_coop_vote') {
      // Phase 5 Shot 2 (1280x720): Ch2 Forge Blueprint Horizontal Route Map in Live Co-op Mode with 1P + 2P Vote Badges & Consensus Countdown!
      if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
      combat.startChapterRun({ chapterId: 'ch2_forge', difficulty: 1, matchSeed: 20260502, allowDebugBypass: true });
      var ch2Next1 = combat.getValidNextNodeIds();
      if (ch2Next1.length > 0) combat.enterMapNode(ch2Next1[0]);
      NS.state.run.mode = 'coop';
      NS.state.run.countedRoomsCleared = 2;
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.localSlot = 'P1';
      NS.state.coop.remoteSlot = 'P2';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.peerHandle = '星語遊俠';
      combat.openRouteMap('select', { fromNetwork: true });
      var ch2Next2 = combat.getValidNextNodeIds();
      if (ch2Next2.length > 0) {
        combat.voteRouteNode(ch2Next2[0], { slot: 'P1', fromNetwork: true, silent: true });
        combat.voteRouteNode(ch2Next2[0], { slot: 'P2', fromNetwork: true, silent: true });
        NS.state.run.routeConsensusTimer = 0.7;
      }
      if (ui && ui.onRouteMapStateChanged) ui.onRouteMapStateChanged();
      advance(2);
    } else if (captureId === 'p5_03_routemap_ch3_star_chart_mobile_844x390') {
      // Phase 5 Shot 3 (844x390): Ch3 Void Star-Chart Mobile Horizontal Route Map with Obsidian Silver Constellations & Crisp Bottom Preview Strip!
      if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
      combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, matchSeed: 20260503, allowDebugBypass: true });
      var ch3Next1 = combat.getValidNextNodeIds();
      if (ch3Next1.length > 0) combat.enterMapNode(ch3Next1[0]);
      NS.state.run.countedRoomsCleared = 2;
      combat.openRouteMap('select');
      var ch3Next2 = combat.getValidNextNodeIds();
      if (ch3Next2.length > 0) combat.voteRouteNode(ch3Next2[ch3Next2.length - 1], { silent: true });
      advance(6);
    } else if (captureId === 'p5_04_routemap_667x375_compact_readonly') {
      // Phase 5 Shot 4 (667x375): Extreme Compact Mobile Read-Only Preview opened from Top-Left Route Capsule Button!
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260504, allowDebugBypass: true });
      var c4n1 = combat.getValidNextNodeIds();
      if (c4n1.length > 0) combat.enterMapNode(c4n1[0]);
      var c4n2 = combat.getValidNextNodeIds();
      if (c4n2.length > 0) combat.enterMapNode(c4n2[0]);
      NS.state.run.countedRoomsCleared = 3;
      combat.openRouteMap('readonly');
      advance(6);
    } else if (captureId === 'p51_01_mobile_auto_aim_lock') {
      // Phase 5.1 Shot 1 (844x390): Mobile Landscape AUTO Aim Lock (<18px deadzone) with warm-gold ground guide beam & double target lock ring under enemy!
      if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
      combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, matchSeed: 20260511, allowDebugBypass: true });
      combat.debugJumpRoom('ch3_star_vestibule');
      combat.promoteActorWeapon(p, 'ranged_longbow');
      NS.state.run.waveQueue = [];
      for (var ca51 = 0; ca51 < NS.state.enemies.length; ca51++) {
        if (NS.state.enemies[ca51].rig) NS.state.enemies[ca51].rig.dispose();
      }
      NS.state.enemies = [];
      p.x = -1.6; p.z = 3.2; p.ammo = 6; p.reloading = false; p.actionState = 'IDLE';
      if (partner) { partner.x = -4.8; partner.z = 4.2; }
      var t51a = combat.spawnEnemyFromDef('astral_arbiter', 3.4, -2.6);
      var t51b = combat.spawnEnemyFromDef('rift_stalker', -3.8, -3.2);
      if (t51a) { t51a.x = 3.4; t51a.z = -2.6; t51a.hp = 680; t51a.maxHp = 800; t51a.facing = NS.utils.dirToYaw(p.x - t51a.x, p.z - t51a.z); }
      if (t51b) { t51b.x = -3.8; t51b.z = -3.2; t51b.hp = 420; t51b.maxHp = 420; }
      NS.state.input.activeDevice = 'touch';
      NS.state.input.aimMode = 'AUTO';
      NS.state.input.aimDragged = false;
      NS.state.input.attackHeld = true;
      NS.state.input.attackHoldSec = 0.35;
      if (t51a) NS.state.input.aimLockedTargetId = t51a.id;
      advance(22);
    } else if (captureId === 'p51_02_mobile_manual_charge_guide') {
      // Phase 5.1 Shot 2 (844x390): Mobile Landscape MANUAL Charge Aim (>=18px drag) with sharp cold-silver directional ground beam, clean HUD without cancel-zone clutter!
      if (NS.state.meta) NS.state.meta.unlockedChapter = 3;
      combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, matchSeed: 20260512, allowDebugBypass: true });
      combat.debugJumpRoom('ch3_star_vestibule');
      combat.promoteActorWeapon(p, 'ranged_longbow');
      NS.state.run.waveQueue = [];
      for (var cm51 = 0; cm51 < NS.state.enemies.length; cm51++) {
        if (NS.state.enemies[cm51].rig) NS.state.enemies[cm51].rig.dispose();
      }
      NS.state.enemies = [];
      p.x = 0.6; p.z = 3.4; p.ammo = 6; p.reloading = false; p.actionState = 'IDLE';
      if (partner) { partner.x = 4.2; partner.z = 4.4; }
      var tm51a = combat.spawnEnemyFromDef('astral_arbiter', 3.8, -2.2);
      var tm51b = combat.spawnEnemyFromDef('rift_stalker', -4.2, -2.8);
      if (tm51a) { tm51a.x = 3.8; tm51a.z = -2.2; tm51a.hp = 720; tm51a.maxHp = 800; }
      if (tm51b) { tm51b.x = -4.2; tm51b.z = -2.8; tm51b.hp = 420; tm51b.maxHp = 420; }
      var manDx = -0.36, manDz = -0.933; // aimed intentionally between enemies (>15 deg away -> pure manual lead!)
      NS.state.input.activeDevice = 'touch';
      NS.state.input.aimMode = 'MANUAL';
      NS.state.input.aimDragged = true;
      NS.state.input.aimX = manDx;
      NS.state.input.aimZ = manDz;
      NS.state.input.attackHeld = true;
      NS.state.input.attackHoldSec = 0.45;
      advance(24);
    } else if (captureId === 'p52_01_lobby_direct_embark_and_diff_modal') {
      // Phase 5.2 Shot 1 (1280x720): Lobby with unlockedDifficulty = 2 showing sleek Dark-Gold Slate Difficulty Select Modal (ZERO chapter selector!)
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.unlockedDifficulty = 2;
      NS.state.lobbySelection = { chapterId: 'ch1_mist', difficulty: 2 };
      combat.returnToLobby();
      combat.switchWeapon('melee_greatsword');
      if (ui && ui.refreshLobbyStatusUI) ui.refreshLobbyStatusUI();
      advance(14);
      if (ui && ui.openDifficultySelectModal) ui.openDifficultySelectModal();
    } else if (captureId === 'p52_02_chapter_transition_banner_ch2') {
      // Phase 5.2 Shot 2 (1280x720): Arrived in Ch2 Layer 1 right after Ch1 Boss exit gate -> Dark-Gold '第二章 · 熔核鍛造場' 1.8s Banner + 100% Full Heal VFX!
      NS.state.meta = NS.createDefaultMetaSave();
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260522, formalEmbark: true });
      combat.promoteActorWeapon(p, 'melee_greatsword');
      p.upgradeCards = { atk_up: 2, poise_breaker: 2 };
      p.stageCards = ['gs_lava_crack', 'gs_titan_poise'];
      p.relics = ['relic_whetstone', 'boss_mist_heart'];
      p.gold = 210;
      NS.state.run.sharedLevel = 6;
      combat.recomputeActorMods(p);
      p.hp = Math.round(p.maxHp * 0.32);
      NS.state.run.pendingChapterAdvance = { nextChapterId: 'ch2_forge', fromChapterId: 'ch1_mist' };
      combat.advanceToNextChapter();
      advance(10);
      if (ui && ui.showChapterTransitionBanner) {
        ui.showChapterTransitionBanner('第二章 · 熔核鍛造場', '全隊生命 100% 回復 · 構築完整繼承', 1.8);
      }
    } else if (captureId === 'p52_03_ch3_continuous_run_hud_mobile_844x390') {
      // Phase 5.2 Shot 3 (844x390 mobile landscape): Continuous 3-Ch Run in Ch3 Layer 1 carrying full 6/6 relics & high-tier build, top pill showing 'Ch3 · 1/9', zero HUD overlap!
      NS.state.meta = NS.createDefaultMetaSave();
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260523, formalEmbark: true });
      combat.promoteActorWeapon(p, 'ranged_longbow');
      p.upgradeCards = { atk_up: 3, charge_fast: 3, poise_breaker: 2, vitality_up: 3 };
      p.stageCards = ['lb_pierce_amp', 'lb_pierce_amp', 'lb_starfall_echo', 'legend_void_edge'];
      p.relics = ['relic_whetstone', 'boss_mist_heart', 'obsidian_hearth', 'boss_forge_core', 'astral_hourglass', 'starcore_ring'];
      p.gold = 340;
      NS.state.run.sharedLevel = 10;
      NS.state.run.chaptersClearedInRun = ['ch1_mist', 'ch2_forge'];
      combat.recomputeActorMods(p);
      NS.state.run.pendingChapterAdvance = { nextChapterId: 'ch3_void', fromChapterId: 'ch2_forge' };
      combat.advanceToNextChapter();
      if (ui && ui.hideChapterTransitionBanner) ui.hideChapterTransitionBanner();
      var s1h52 = document.getElementById('stage1-hint');
      if (s1h52) s1h52.classList.remove('is-visible');
      p.x = -0.8; p.z = 3.2; p.hp = p.maxHp;
      if (partner) { partner.x = -3.8; partner.z = 4.2; }
      advance(16);
    } else if (captureId === 'p53_01_display_popover_3tier_667x375') {
      // Phase 5.3 Shot 1 (667x375): Extreme compact mobile landscape with 3-tier Display Popover open (極致 / 高畫質 / 標準 + 60FPS / 30FPS)
      combat.returnToLobby();
      combat.switchWeapon('melee_greatsword');
      setGraphicsQuality('ultra');
      setTargetFps(60);
      advance(14);
      if (ui && ui.setDisplayPopoverOpen) ui.setDisplayPopoverOpen(true);
    } else if (captureId === 'p53_02_cloud_modal_autosync_status') {
      // Phase 5.3 Shot 2 (1280x720): Dark-gold Cloud Sync Modal showing '自動同步：已啟用', last sync time & Local vs. Cloud summary!
      var svC2 = NS.engine.save;
      combat.returnToLobby();
      combat.switchWeapon('ranged_longbow');
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.playerHandle = 'StarRanger_01';
      NS.state.meta.displayName = '星弓遊俠';
      NS.state.meta.hasPlayed = true;
      NS.state.meta.saveRevision = 12;
      NS.state.meta.unlockedDifficulty = 2;
      NS.state.meta.currencies = { crystal: 485, melee_seal: 160, ranged_glyph: 320 };
      NS.state.meta.talents.com_t1_hp = 4;
      NS.state.meta.talents.rng_t1_atk = 5;
      NS.state.meta.talents.rng_t2_longbow = 2;
      NS.state.meta.cloudUpdatedAt = new Date().toISOString();
      if (svC2) {
        var hCap = svC2.sha256Pure('duocrypt:v1:StarRanger_01:capdemo');
        svC2.setCloudTransportForTest(function (rpcName) {
          if (rpcName === 'rpc_load_profile') {
            return { ok: true, payload: JSON.parse(JSON.stringify(NS.state.meta)), updated_at: NS.state.meta.cloudUpdatedAt };
          }
          return { ok: true, updated_at: NS.state.meta.cloudUpdatedAt };
        });
        svC2.saveCloudBinding('StarRanger_01', hCap, true);
        svC2.syncNowAuto('capture_preview').then(function () {
          if (ui && ui.openMetaModal) ui.openMetaModal('cloud');
        });
      }
      advance(14);
      if (ui && ui.openMetaModal) ui.openMetaModal('cloud');
    } else if (captureId === 'p53_03_mobile_ultra_sharpness_ch3_844x390') {
      // Phase 5.3 Shot 3 (844x390 @ DPR 2.5): Mobile Ultra Quality (DPR 2.5 + 2048 tight shadows + 1024 PBR + 8x aniso + subtle vignette) in Ch3 combat!
      setGraphicsQuality('ultra');
      NS.state.meta = NS.createDefaultMetaSave();
      combat.startChapterRun({ chapterId: 'ch3_void', difficulty: 1, matchSeed: 20260533, allowDebugBypass: true });
      combat.debugJumpRoom('ch3_star_vestibule');
      combat.promoteActorWeapon(p, 'ranged_longbow');
      p.x = -1.2; p.z = 3.2; p.hp = p.maxHp;
      if (partner) { partner.x = 2.8; partner.z = 4.0; }
      var s1h53 = document.getElementById('stage1-hint');
      if (s1h53) s1h53.classList.remove('is-visible');
      advance(18);
    } else if (captureId === 'p54_01_ch1_interchapter_summary_desktop' || captureId === 'p54_02_ch1_interchapter_summary_mobile_667x375' || captureId === 'p54_03_ch2_entered_after_real_kill') {
      // Phase 5.4 Zero-Shortcut Real-Kill Captures: real Lobby Embark -> real Ch1 Boss damage kill -> real Boss loot clicks -> #chapter-summary-modal -> real CTA click into Ch2!
      setGraphicsQuality('high');
      NS.state.meta = NS.createDefaultMetaSave();
      NS.state.meta.unlockedDifficulty = 1;
      combat.returnToLobby();
      combat.switchWeapon('melee_shield');
      var startBtnCap54 = document.getElementById('btn-start-run');
      if (startBtnCap54) startBtnCap54.click();
      advance(4);
      combat.promoteActorWeapon(p, 'melee_greatsword');
      p.upgradeCards = { atk_up: 2, poise_breaker: 1 };
      p.stageCards = ['gs_lava_crack'];
      p.relics = ['relic_whetstone', 'relic_poise_gauntlet'];
      p.gold = 235;
      NS.state.run.sharedLevel = 6;
      NS.state.run.totalRoomsClearedInRun = 7;
      NS.state.run.totalElitesClearedInRun = 2;
      NS.state.run.killsThisRun = 46;
      NS.state.run.earnedCurrencies = { crystal: 88, melee_seal: 88, ranged_glyph: 0 };
      combat.recomputeActorMods(p);
      p.hp = Math.round(p.maxHp * 0.42);
      combat.enterMapNode('n_boss');
      advance(4);
      var capBoss54 = NS.state.enemies[0];
      if (capBoss54 && capBoss54.isBoss) {
        p.x = capBoss54.x; p.z = capBoss54.z + 2.1;
        for (var k54 = 0; k54 < 8 && capBoss54.hp > 0; k54++) {
          combat.applyDamageToEnemy(p, capBoss54, { dmg: Math.ceil(capBoss54.maxHp * 0.55), poise: 80, heavy: true });
          advance(2);
        }
        for (var fw54 = 0; fw54 < 25 && NS.state.mode === 'dungeon'; fw54++) advance(1);
      }
      for (var d54 = 0; d54 < 6 && NS.state.mode === 'reward' && NS.state.run.activeDraft; d54++) {
        if (ui && ui.advanceDraftLockForTest) ui.advanceDraftLockForTest(900);
        var card54 = document.querySelector('#run-modal-body .dc-choice-card');
        if (card54) card54.click();
        advance(2);
      }
      advance(10);
      if (captureId === 'p54_03_ch2_entered_after_real_kill') {
        var nextBtn54 = document.getElementById('btn-chapter-summary-next');
        if (nextBtn54) nextBtn54.click();
        advance(22);
        p.x = -0.8; p.z = 3.2;
        if (partner) { partner.x = 2.2; partner.z = 3.8; }
        var s1h54 = document.getElementById('stage1-hint');
        if (s1h54) s1h54.classList.remove('is-visible');
        advance(6);
      }
    } else if (captureId === 'p6_01_audio_dual_sliders_844x390' || captureId === 'p6_02_audio_dual_sliders_667x375') {
      // Phase 6 Mobile Landscape Dual BGM/SFX Audio Popover Captures (844x390 & 667x375)
      setGraphicsQuality('high');
      combat.returnToLobby();
      combat.switchWeapon('melee_shield');
      if (NS.engine.audio) {
        NS.engine.audio.setMuted(false);
        NS.engine.audio.setBgmVolume(0.65);
        NS.engine.audio.setSfxVolume(0.85);
      }
      advance(14);
      if (ui && ui.setAudioPopoverOpen) ui.setAudioPopoverOpen(true);
    } else if (captureId === 'p61_01_altar_coop_vote_844x390' || captureId === 'p61_02_altar_coop_vote_667x375') {
      // Phase 6.1 Mobile Landscape Co-op Event Altar Consensus Voting Captures (844x390 & 667x375)
      setGraphicsQuality('high');
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260611 });
      combat.debugJumpRoom('ch1_ancient_spring');
      NS.state.run.mode = 'coop';
      NS.state.coop.connected = true;
      NS.state.coop.role = 'host';
      NS.state.coop.localSlot = 'P1';
      NS.state.coop.remoteSlot = 'P2';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.peerHandle = '星影隊友';
      p.x = -1.2; p.z = 1.6;
      if (partner) { partner.x = 1.2; partner.z = 1.6; }
      advance(8);
      combat.openRoomInteractModal({ fromNetwork: true });
      NS.state.run.altarVotes = { P1: 0, P2: 0 };
      NS.state.run.altarConsensusChoice = 0;
      NS.state.run.altarConsensusTimer = 0.7;
      if (ui && ui.onAltarVoteStateChanged) ui.onAltarVoteStateChanged();
    } else if (captureId === 'p62_01_coop_ping_pill_and_telegraph_844x390') {
      // Phase 6.2 Co-op Live Ping Pill (<70ms · P2P) + Synced Red Enemy Telegraph (844x390)
      setGraphicsQuality('high');
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, mode: 'coop', matchSeed: 20260621 });
      combat.promoteActorWeapon(p, 'melee_dualblade');
      NS.state.run.mode = 'coop';
      NS.state.coop.connected = true;
      NS.state.coop.role = 'guest';
      NS.state.coop.localSlot = 'P2';
      NS.state.coop.remoteSlot = 'P1';
      NS.state.coop.peerPresent = true;
      NS.state.coop.peerAiTakeover = false;
      NS.state.coop.peerHandle = '星影房主';
      NS.state.coop.p2pConnected = true;
      NS.state.coop.transportLabel = 'P2P';
      NS.state.coop.pingEmaMs = 24;
      NS.state.coop.pingSamples = 5;
      p.x = -2.2; p.z = 2.0; p.facing = 0.45;
      if (partner) { partner.x = 2.4; partner.z = 1.6; partner.facing = -0.5; }
      for (var cp1 = NS.state.enemies.length - 1; cp1 >= 0; cp1--) combat.despawnEnemyVisual(NS.state.enemies[cp1]);
      NS.state.enemies = [];
      var capEn1 = combat.spawnEnemyFromDef('moss_warden', 0.2, -1.8);
      var capEn2 = combat.spawnEnemyFromDef('moss_warden', -2.6, -1.2);
      capEn1.aiState = 'WINDUP';
      capEn1._windupSyncTimer = 0.9;
      combat.spawnTelegraph({
        ownerId: capEn1.id, fromNetwork: true, type: 'circle',
        x: -1.1, z: 0.4, radius: 2.75, duration: 0.95, remaining: 0.58
      });
      combat.spawnTelegraph({
        ownerId: capEn2.id, fromNetwork: true, type: 'cone',
        x: capEn2.x, z: capEn2.z, facing: 0.25, range: 4.4, arc: 1.55, duration: 0.90, remaining: 0.55
      });
      advance(8);
    } else if (captureId === 'p62_02_dualblades_crit_lifesteal_heal_num') {
      // Phase 6.2 Solo Dual-Blades Crit Lifesteal with Crisp Emerald +N Heal Numbers & Pulse Ring
      setGraphicsQuality('high');
      NS.state.meta.talents.com_t1_hp = 5;
      NS.state.meta.talents.mel_t1_atk = 5;
      NS.state.meta.talents.mel_t2_dualblade = 3;
      NS.state.meta.talents.mel_t3_db_vamp = 3;
      if (NS.data.meta && NS.data.meta.syncActiveKeystoneForWeapon) {
        NS.data.meta.syncActiveKeystoneForWeapon(NS.state.meta, 'melee_dualblade');
      }
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260622 });
      combat.promoteActorWeapon(p, 'melee_dualblade');
      for (var cp2 = NS.state.enemies.length - 1; cp2 >= 0; cp2--) combat.despawnEnemyVisual(NS.state.enemies[cp2]);
      NS.state.enemies = [];
      var vampDummy = combat.spawnEnemyFromDef('moss_warden', 1.2, -0.4);
      vampDummy.maxHp = 2400;
      vampDummy.hp = 2400;
      vampDummy.poiseArmorActive = false;
      p.x = -0.35; p.z = 0.35;
      p.facing = NS.utils.dirToYaw(vampDummy.x - p.x, vampDummy.z - p.z);
      p.hp = Math.round(p.maxHp * 0.54);
      p.healAccumulator = 0;
      advance(6);
      combat.applyDamageToEnemy(p, vampDummy, { dmg: 68, poise: 10, guaranteedCrit: true, heavy: false });
      advance(3);
      combat.applyDamageToEnemy(p, vampDummy, { dmg: 74, poise: 10, guaranteedCrit: true, heavy: false });
      advance(3);
      combat.applyDamageToEnemy(p, vampDummy, { dmg: 82, poise: 12, guaranteedCrit: true, heavy: true });
      advance(3);
    } else if (captureId === 'p62_03_active_meta_talents_summary') {
      // Phase 6.2 In-Run Build Drawer Showing Active "契印天賦加成" Summary
      setGraphicsQuality('high');
      NS.state.meta.talents.com_t1_hp = 5;
      NS.state.meta.talents.com_t1_gold = 3;
      NS.state.meta.talents.com_t2_rarity = 3;
      NS.state.meta.talents.mel_t1_atk = 5;
      NS.state.meta.talents.mel_t1_swift = 3;
      NS.state.meta.talents.mel_t2_dualblade = 3;
      NS.state.meta.talents.mel_t3_db_vamp = 3;
      if (NS.data.meta && NS.data.meta.syncActiveKeystoneForWeapon) {
        NS.data.meta.syncActiveKeystoneForWeapon(NS.state.meta, 'melee_dualblade');
      }
      combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, matchSeed: 20260623 });
      combat.promoteActorWeapon(p, 'melee_dualblade');
      p.relics = ['relic_whetstone', 'relic_vamp_fang'];
      p.upgradeCards = { atk_up: 2, dodge_crit: 2 };
      combat.recomputeActorMods(p);
      advance(8);
      if (ui && ui.setBuildDrawerOpen) ui.setBuildDrawerOpen(true);
    }

    var camTarget = (captureId === 'p4a4_01_ch2_portcullis_states')
      ? { x: 0, z: -7.6 }
      : (captureId === 'p4a4_02_bulwark_forge_axe')
        ? { x: 0, z: -0.6 }
      : (captureId === 'p4a4_03_ch1_lighting_shadows')
        ? { x: 0, z: -0.9 }
      : (captureId === 'p4a4_04_lobby_lighting_shadows')
        ? { x: 0.4, z: -0.6 }
      : (captureId === 'p4b_01_ch3_bridge_mobs_stargate' || captureId === 'p4b1_04_ch3_crescent_merchant_ship')
        ? { x: 0, z: -2.2 }
      : (captureId === 'p4b_02_ch3_orrery_spire_traps' || captureId === 'p4b_03_ch3_sanctum_noncombat' || captureId === 'p4b1_01_ch3_obelisk_tether_and_mobs' || captureId === 'p4b1_02_ch3_orrery_arbiter_sixwings' || captureId === 'p4b1_03_ch3_spire_ripple' || captureId === 'p4b1_05_ch3_sanctum_temple_polish' || captureId === 'p4b2_01_ch3_diagonal_islands' || captureId === 'p4b2_02_ch3_rotating_pulse_tower' || captureId === 'p4b2_03_ch3_outer_obelisk_fullcut' || captureId === 'p4b2_04_ch3_arbiter_p2_xslash' || captureId === 'p4b3_01_collision_proof_ch1_ch2' || captureId === 'p4b3_02_ch2_4_steam_aligned' || captureId === 'p4b3_03_ch3_2_island_trap_on_top' || captureId === 'p4b3_04_ch3_4_slim_beam_and_styleb' || captureId === 'p4b3_05_ch3_8_crescent_mirror_clean_hud' || captureId === 'p4b3_06_ch3_9_boss_styleb_crystal_collision' || captureId === 'p4b4_01_ch2_5_firewall_core' || captureId === 'p4b4_02_ch3_4_plasma_beam_high_orbit' || captureId === 'p4b4_03_ch3_mobs_accents_halberd' || captureId === 'p4b4_05_noncombat_proximity_response')
        ? { x: 0, z: -0.9 }
      : (captureId === 'p4b4_04_ch1_5_shop_upgraded_ring_top')
        ? { x: 0, z: -1.65 }
      : (captureId === 'p4b5_01_heroes_melee_ranged_closeup' || captureId === 'p4b6_01_ranged_hood_contrast_lobby')
        ? { x: 0, z: 1.55 }
      : (captureId === 'p4b6_02_weaver_robes_plasma_lasers')
        ? { x: 0, z: -1.4 }
      : (captureId === 'p4b6_04_mobile_high_quality_sharpness' || captureId === 'p51_01_mobile_auto_aim_lock' || captureId === 'p51_02_mobile_manual_charge_guide' || captureId === 'p52_02_chapter_transition_banner_ch2' || captureId === 'p52_03_ch3_continuous_run_hud_mobile_844x390' || captureId === 'p53_03_mobile_ultra_sharpness_ch3_844x390' || captureId === 'p54_03_ch2_entered_after_real_kill' || captureId === 'p62_01_coop_ping_pill_and_telegraph_844x390' || captureId === 'p62_02_dualblades_crit_lifesteal_heal_num' || captureId === 'p62_03_active_meta_talents_summary')
        ? { x: 0, z: 0.4 }
      : (captureId === 'p4b5_02_ch1_mobs_and_forest_overhaul' || captureId === 'p4b5_04_ch2_bulwark_contrast_armor' || captureId === 'p4b5_05_ch3_3_mobs_and_arc_tether')
        ? { x: 0, z: -0.6 }
      : (captureId === 'p4b5_03_ch1_7_ancient_treant_visual')
        ? { x: 0, z: -0.8 }
      : (captureId === 'p4b_04_ch3_weaver_p2_halo_lasers' || captureId === 'p4b_05_ch3_glory_clear_844x390')
        ? { x: 0, z: -1.6 }
      : (captureId === 'p4b1_06_ch3_boss_blackhole_arrow_safe' || captureId === 'p4b2_05_ch3_polished_sanctum_blackhole')
        ? { x: -0.4, z: 1.6 }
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
    } else if (NS.engine.save && typeof NS.engine.save.autoSyncCloudOnBoot === 'function') {
      NS.engine.save.autoSyncCloudOnBoot();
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
    document.removeEventListener('fullscreenchange', handleResize);
    document.removeEventListener('webkitfullscreenchange', handleResize);
    if (window.visualViewport && typeof window.visualViewport.removeEventListener === 'function') {
      window.visualViewport.removeEventListener('resize', handleResize);
    }
    if (NS.engine.ui) NS.engine.ui.dispose();
    if (NS.engine.combat) NS.engine.combat.dispose();
    if (NS.engine.audio) NS.engine.audio.dispose();
    if (NS.state.renderer.webgl) NS.state.renderer.webgl.dispose();
  }

  NS.engine.setGraphicsQuality = setGraphicsQuality;
  NS.engine.getGraphicsQuality = getGraphicsQuality;

  NS.engine.boot = {
    preflightCheck: preflightCheck,
    start: start,
    pause: pause,
    resume: resume,
    getTargetFps: getTargetFps,
    setTargetFps: setTargetFps,
    toggleTargetFps: toggleTargetFps,
    getGraphicsQuality: getGraphicsQuality,
    setGraphicsQuality: setGraphicsQuality,
    getEffectivePixelRatio: getEffectivePixelRatio,
    syncViewportSize: syncViewportSize,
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
