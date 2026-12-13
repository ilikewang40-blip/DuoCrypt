(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-rig.js');
  }

  var _customGlbLoader = null;
  var _forgeEnvRT = null;
  var _forgeEnvTex = null;
  var _voidEnvRT = null;
  var _voidEnvTex = null;
  var _gfxQuality = 'high';
  var _targetAnisotropy = 8;
  var _targetShadowMapSize = 1024;
  var _targetPbrSize = 1024;

  function getTargetAnisotropy() { return _targetAnisotropy; }
  function getTargetShadowMapSize() { return _targetShadowMapSize; }
  function getTargetProceduralTexSize() { return _targetPbrSize; }

  // Phase 5.3: Live Ultra / High / Standard 3-tier graphics switcher (DPR, 2048/1024/512 tight shadows, 1024/1024/512 procedural PBR, anisotropy — ZERO GPU leak!)
  function applyGraphicsQualityToScene(renderer, scene, quality) {
    var mode = (quality === 'ultra') ? 'ultra' : ((quality === 'standard') ? 'standard' : 'high');
    var maxAniso = 1;
    if (renderer && renderer.capabilities && typeof renderer.capabilities.getMaxAnisotropy === 'function') {
      maxAniso = Math.max(1, renderer.capabilities.getMaxAnisotropy() || 1);
    }
    var nextAniso = (mode === 'standard') ? Math.min(2, maxAniso) : Math.min(8, maxAniso);
    var nextShadowSz = (mode === 'ultra') ? 2048 : ((mode === 'standard') ? 512 : 1024);
    var nextPbrSz = (mode === 'standard') ? 512 : 1024;
    _gfxQuality = mode;
    _targetAnisotropy = Math.max(1, nextAniso);
    _targetShadowMapSize = nextShadowSz;
    _targetPbrSize = nextPbrSz;

    if (scene && typeof scene.traverse === 'function') {
      var texSlots = ['map', 'bumpMap', 'roughnessMap', 'metalnessMap', 'normalMap', 'emissiveMap'];
      var touchedTex = [];
      var rebuiltPbrCache = {};
      scene.traverse(function (obj) {
        if (obj.isDirectionalLight && obj.castShadow && obj.shadow) {
          if (obj.shadow.camera) {
            if (obj.shadow.camera.right > 13.8) {
              obj.shadow.camera.left = -13.5;
              obj.shadow.camera.right = 13.5;
              obj.shadow.camera.top = 13.5;
              obj.shadow.camera.bottom = -13.5;
            }
            obj.shadow.camera.near = 3;
            obj.shadow.camera.far = 34;
            obj.shadow.camera.updateProjectionMatrix();
          }
          obj.shadow.bias = -0.00035;
          if ('normalBias' in obj.shadow) obj.shadow.normalBias = 0.028;
          if (obj.shadow.mapSize.width !== nextShadowSz || obj.shadow.mapSize.height !== nextShadowSz) {
            if (obj.shadow.map) {
              obj.shadow.map.dispose();
              obj.shadow.map = null;
            }
            obj.shadow.mapSize.width = nextShadowSz;
            obj.shadow.mapSize.height = nextShadowSz;
            obj.shadow.needsUpdate = true;
          }
        }
        if (obj.isMesh && obj.material) {
          var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (var mi = 0; mi < mats.length; mi++) {
            var mat = mats[mi];
            if (!mat) continue;
            for (var ti = 0; ti < texSlots.length; ti++) {
              var tex = mat[texSlots[ti]];
              if (tex && tex.isTexture && !tex.isCubeTexture && !tex.isDataTexture && touchedTex.indexOf(tex) === -1) {
                touchedTex.push(tex);
                var ud = tex.userData || null;
                if (ud && ud.pbrIsCore && ud.pbrKind && ud.pbrSize !== nextPbrSz) {
                  var cachedSet = rebuiltPbrCache[ud.pbrKind];
                  if (!cachedSet) {
                    cachedSet = buildProceduralPbrCanvases(ud.pbrKind, nextPbrSz);
                    rebuiltPbrCache[ud.pbrKind] = cachedSet;
                  }
                  var nextImg = ud.pbrSlot === 'bumpMap'
                    ? cachedSet.bmpC
                    : (ud.pbrSlot === 'roughnessMap' ? cachedSet.rghC : cachedSet.colC);
                  if (nextImg) {
                    tex.image = nextImg;
                    ud.pbrSize = nextPbrSz;
                    tex.needsUpdate = true;
                  }
                }
                if (tex.anisotropy !== _targetAnisotropy) {
                  tex.anisotropy = _targetAnisotropy;
                  tex.needsUpdate = true;
                }
              }
            }
          }
        }
      });
    }
    return {
      quality: _gfxQuality,
      anisotropy: _targetAnisotropy,
      maxAnisotropy: maxAniso,
      shadowMapSize: _targetShadowMapSize,
      proceduralTexSize: _targetPbrSize
    };
  }

  function registerGlbLoader(loaderFn) {
    _customGlbLoader = typeof loaderFn === 'function' ? loaderFn : null;
  }

  // Phase 4A.2: Cached procedural Forge PMREM environment map (blazing molten orange-gold floor + cool steel-blue skylight + dark foundry contrast; zero per-room leak!)
  function ensureForgeEnvMap(THREE, renderer) {
    if (_forgeEnvTex) return _forgeEnvTex;
    if (!THREE || !renderer || typeof THREE.PMREMGenerator !== 'function') return null;
    try {
      var pmrem = new THREE.PMREMGenerator(renderer);
      if (pmrem.compileEquirectangularShader) pmrem.compileEquirectangularShader();
      var envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x10131c);

      // Dark industrial foundry enclosure shell
      var shellGeo = new THREE.BoxGeometry(28, 18, 28);
      var shellMat = new THREE.MeshBasicMaterial({ color: 0x121622, side: THREE.BackSide });
      envScene.add(new THREE.Mesh(shellGeo, shellMat));

      // Bottom blazing molten orange-gold reflection bands (lights lower bevels of dark iron/steel!)
      var lavaFloorGeo = new THREE.PlaneGeometry(24, 24);
      var lavaFloorMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a, side: THREE.DoubleSide });
      var lavaFloor = new THREE.Mesh(lavaFloorGeo, lavaFloorMat);
      lavaFloor.rotation.x = -Math.PI * 0.5;
      lavaFloor.position.y = -6.5;
      envScene.add(lavaFloor);

      var lavaStripGeo = new THREE.PlaneGeometry(22, 3.8);
      var lavaStripMat = new THREE.MeshBasicMaterial({ color: 0xffb74d, side: THREE.DoubleSide });
      var ls1 = new THREE.Mesh(lavaStripGeo, lavaStripMat); ls1.position.set(0, -2.8, -11.5);
      var ls2 = new THREE.Mesh(lavaStripGeo, lavaStripMat); ls2.position.set(0, -2.8, 11.5); ls2.rotation.y = Math.PI;
      envScene.add(ls1, ls2);

      // Top cool steel-blue & crisp silver skylight strip emitters (creates sharp metallic specular rim highlights!)
      var skyGeo = new THREE.PlaneGeometry(20, 4.5);
      var skyMatA = new THREE.MeshBasicMaterial({ color: 0xe2ecff, side: THREE.DoubleSide });
      var skyMatB = new THREE.MeshBasicMaterial({ color: 0x93c5fd, side: THREE.DoubleSide });
      var sky1 = new THREE.Mesh(skyGeo, skyMatA); sky1.rotation.x = Math.PI * 0.5; sky1.position.set(0, 7.8, -3.5);
      var sky2 = new THREE.Mesh(skyGeo, skyMatB); sky2.rotation.x = Math.PI * 0.5; sky2.position.set(0, 7.8, 4.5);
      var sideL = new THREE.Mesh(new THREE.PlaneGeometry(18, 3.2), skyMatB); sideL.position.set(-12.2, 3.2, 0); sideL.rotation.y = Math.PI * 0.5;
      var sideR = new THREE.Mesh(new THREE.PlaneGeometry(18, 3.2), skyMatA); sideR.position.set(12.2, 3.2, 0); sideR.rotation.y = -Math.PI * 0.5;
      envScene.add(sky1, sky2, sideL, sideR);

      _forgeEnvRT = pmrem.fromScene(envScene, 0.032);
      _forgeEnvTex = _forgeEnvRT.texture;
      _forgeEnvTex.userData = _forgeEnvTex.userData || {};
      _forgeEnvTex.userData._shared = true;

      // Immediately dispose all temporary envScene geometries, materials & generator!
      disposeObject3D(envScene);
      pmrem.dispose();
      return _forgeEnvTex;
    } catch (_errEnv) {
      return null;
    }
  }

  // Phase 4B.3 Style B: Cached procedural Astral Void PMREM (pitch-dark deep-space enclosure + razor-narrow brushed cold-silver specular strips + cool indigo under-bounce; zero leak!)
  function ensureVoidEnvMap(THREE, renderer) {
    if (_voidEnvTex) return _voidEnvTex;
    if (!THREE || !renderer || typeof THREE.PMREMGenerator !== 'function') return null;
    try {
      var pmrem = new THREE.PMREMGenerator(renderer);
      if (pmrem.compileEquirectangularShader) pmrem.compileEquirectangularShader();
      var envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x05070f);

      var shellGeo = new THREE.BoxGeometry(28, 18, 28);
      var shellMat = new THREE.MeshBasicMaterial({ color: 0x060812, side: THREE.BackSide });
      envScene.add(new THREE.Mesh(shellGeo, shellMat));

      // Subtle deep astral indigo under-bounce (never washes obsidian into bright purple!)
      var riftFloor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshBasicMaterial({ color: 0x26316e, side: THREE.DoubleSide }));
      riftFloor.rotation.x = -Math.PI * 0.5;
      riftFloor.position.y = -6.5;
      envScene.add(riftFloor);

      // Sharp narrow cold platinum-silver horizontal catchlight strips
      var silverStripGeo = new THREE.PlaneGeometry(22, 1.8);
      var silverStripMat = new THREE.MeshBasicMaterial({ color: 0xe2ecff, side: THREE.DoubleSide });
      var gs1 = new THREE.Mesh(silverStripGeo, silverStripMat); gs1.position.set(0, -1.8, -11.8);
      var gs2 = new THREE.Mesh(silverStripGeo, silverStripMat); gs2.position.set(0, -1.8, 11.8); gs2.rotation.y = Math.PI;
      envScene.add(gs1, gs2);

      // Narrow high-contrast overhead cold starlight-white & indigo rim reflection bands for crisp brushed-silver highlights!
      var skyGeo = new THREE.PlaneGeometry(20, 2.4);
      var starMatA = new THREE.MeshBasicMaterial({ color: 0xf4f8ff, side: THREE.DoubleSide });
      var starMatB = new THREE.MeshBasicMaterial({ color: 0x6c7cff, side: THREE.DoubleSide });
      var starMatC = new THREE.MeshBasicMaterial({ color: 0xcbd8f5, side: THREE.DoubleSide });
      var s1 = new THREE.Mesh(skyGeo, starMatA); s1.rotation.x = Math.PI * 0.5; s1.position.set(0, 7.8, -4.0);
      var s2 = new THREE.Mesh(skyGeo, starMatB); s2.rotation.x = Math.PI * 0.5; s2.position.set(0, 7.8, 4.8);
      var sideL = new THREE.Mesh(new THREE.PlaneGeometry(18, 2.0), starMatB); sideL.position.set(-12.2, 3.2, 0); sideL.rotation.y = Math.PI * 0.5;
      var sideR = new THREE.Mesh(new THREE.PlaneGeometry(18, 2.0), starMatC); sideR.position.set(12.2, 3.2, 0); sideR.rotation.y = -Math.PI * 0.5;
      envScene.add(s1, s2, sideL, sideR);

      _voidEnvRT = pmrem.fromScene(envScene, 0.022);
      _voidEnvTex = _voidEnvRT.texture;
      _voidEnvTex.userData = _voidEnvTex.userData || {};
      _voidEnvTex.userData._shared = true;

      disposeObject3D(envScene);
      pmrem.dispose();
      return _voidEnvTex;
    } catch (_errVoidEnv) {
      return null;
    }
  }

  function applyChapterEnvironment(scene, chapterMode) {
    if (!scene) return;
    var mode = chapterMode;
    if (mode === true) mode = 1;
    else if (mode === false || mode === undefined || mode === null) mode = 0;
    if (mode === 1 || mode === 'ch2_forge') {
      if (!_forgeEnvTex && NS.state && NS.state.renderer && NS.state.renderer.webgl && window.THREE) {
        ensureForgeEnvMap(window.THREE, NS.state.renderer.webgl);
      }
      scene.environment = _forgeEnvTex || null;
    } else if (mode === 2 || mode === 'ch3_void') {
      if (!_voidEnvTex && NS.state && NS.state.renderer && NS.state.renderer.webgl && window.THREE) {
        ensureVoidEnvMap(window.THREE, NS.state.renderer.webgl);
      }
      scene.environment = _voidEnvTex || null;
    } else {
      scene.environment = null;
    }
  }

  function disposeMaterialSafe(m) {
    if (!m || (m.userData && m.userData._shared)) return;
    if (m.map && !(m.map.userData && m.map.userData._shared) && typeof m.map.dispose === 'function') {
      m.map.dispose();
    }
    if (m.bumpMap && !(m.bumpMap.userData && m.bumpMap.userData._shared) && typeof m.bumpMap.dispose === 'function') {
      m.bumpMap.dispose();
    }
    if (m.roughnessMap && !(m.roughnessMap.userData && m.roughnessMap.userData._shared) && typeof m.roughnessMap.dispose === 'function') {
      m.roughnessMap.dispose();
    }
    if (m.alphaMap && !(m.alphaMap.userData && m.alphaMap.userData._shared) && typeof m.alphaMap.dispose === 'function') {
      m.alphaMap.dispose();
    }
    if (typeof m.dispose === 'function') m.dispose();
  }

  function disposeObject3D(root) {
    if (!root) return;
    root.traverse(function (obj) {
      if (obj.shadow && obj.shadow.map && typeof obj.shadow.map.dispose === 'function') {
        obj.shadow.map.dispose();
        obj.shadow.map = null;
      }
      if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
        obj.dispose();
      }
      if (obj.geometry && !obj.isSprite && !(obj.geometry.userData && obj.geometry.userData._shared) && typeof obj.geometry.dispose === 'function') {
        obj.geometry.dispose();
      }
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          for (var i = 0; i < obj.material.length; i++) disposeMaterialSafe(obj.material[i]);
        } else {
          disposeMaterialSafe(obj.material);
        }
      }
    });
  }

  // Per-room DisposableTracker with shared Geometry, Material & CanvasTexture pools (ZERO WebGL leaks!)
  function createDisposableTracker(scene) {
    var trackedObjects = [];
    var trackedGeos = [];
    var trackedMats = [];
    var trackedTexs = [];
    var sharedCache = {};

    function getRoomShadowDepthMat() {
      return getSharedMat('roomShadowDepthMat', function () {
        var THREE = window.THREE;
        return new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      });
    }

    function bindSafeShadowDepth(obj3d) {
      if (!obj3d || typeof obj3d.traverse !== 'function') return;
      var depthMat = null;
      obj3d.traverse(function (o) {
        if (o && o.castShadow && !o.customDepthMaterial && o.material && !Array.isArray(o.material) && o.material.map) {
          if (!depthMat) depthMat = getRoomShadowDepthMat();
          o.customDepthMaterial = depthMat;
        }
      });
    }

    function track(obj3d) {
      if (obj3d && trackedObjects.indexOf(obj3d) === -1) {
        trackedObjects.push(obj3d);
        bindSafeShadowDepth(obj3d);
      }
      return obj3d;
    }

    function trackGeo(geo) {
      if (geo && trackedGeos.indexOf(geo) === -1) trackedGeos.push(geo);
      return geo;
    }

    function trackMat(mat) {
      if (mat && trackedMats.indexOf(mat) === -1) trackedMats.push(mat);
      return mat;
    }

    function trackTex(tex) {
      if (tex && trackedTexs.indexOf(tex) === -1) trackedTexs.push(tex);
      return tex;
    }

    function getSharedGeo(key, factoryFn) {
      var k = 'geo:' + key;
      if (!sharedCache[k]) {
        var g = factoryFn();
        g.userData = g.userData || {};
        g.userData._shared = true;
        sharedCache[k] = g;
        trackGeo(g);
      }
      return sharedCache[k];
    }

    function getSharedMat(key, factoryFn) {
      var k = 'mat:' + key;
      if (!sharedCache[k]) {
        var m = factoryFn();
        m.userData = m.userData || {};
        m.userData._shared = true;
        sharedCache[k] = m;
        trackMat(m);
      }
      return sharedCache[k];
    }

    function getSharedTex(key, factoryFn) {
      var k = 'tex:' + key;
      if (!sharedCache[k]) {
        var tx = factoryFn();
        tx.userData = tx.userData || {};
        tx.userData._shared = true;
        sharedCache[k] = tx;
        trackTex(tx);
      }
      return sharedCache[k];
    }

    function release(obj3d) {
      if (!obj3d) return;
      if (obj3d.parent) obj3d.parent.remove(obj3d);
      else if (scene) scene.remove(obj3d);
      disposeObject3D(obj3d);
      var idx = trackedObjects.indexOf(obj3d);
      if (idx !== -1) trackedObjects.splice(idx, 1);
    }

    function disposeAll() {
      for (var i = trackedObjects.length - 1; i >= 0; i--) {
        var o = trackedObjects[i];
        if (o) {
          if (o.parent) o.parent.remove(o);
          else if (scene) scene.remove(o);
          disposeObject3D(o);
        }
      }
      trackedObjects.length = 0;

      for (var g = 0; g < trackedGeos.length; g++) {
        if (trackedGeos[g] && typeof trackedGeos[g].dispose === 'function') trackedGeos[g].dispose();
      }
      trackedGeos.length = 0;

      for (var m = 0; m < trackedMats.length; m++) {
        if (trackedMats[m]) {
          if (trackedMats[m].isMeshDepthMaterial) trackedMats[m].map = null;
          if (typeof trackedMats[m].dispose === 'function') trackedMats[m].dispose();
        }
      }
      trackedMats.length = 0;

      for (var t = 0; t < trackedTexs.length; t++) {
        if (trackedTexs[t] && typeof trackedTexs[t].dispose === 'function') trackedTexs[t].dispose();
      }
      trackedTexs.length = 0;
      sharedCache = {};
    }

    return {
      track: track,
      trackGeo: trackGeo,
      trackMat: trackMat,
      trackTex: trackTex,
      getSharedGeo: getSharedGeo,
      getSharedMat: getSharedMat,
      getSharedTex: getSharedTex,
      release: release,
      disposeAll: disposeAll
    };
  }

  function clearGroup(group) {
    while (group.children.length > 0) {
      var child = group.children[0];
      group.remove(child);
      disposeObject3D(child);
    }
  }

  // Deterministic procedural hash (0..1) for CanvasTexture authoring without touching PRNG stream
  function texHash(x, y, seed) {
    var n = Math.sin(x * 127.1 + y * 311.7 + (seed || 1) * 74.7) * 43758.5453123;
    return n - Math.floor(n);
  }

  // Phase 5.3: 3-Map Linked PBR Procedural Canvas Builder (1024x1024 core floors/obsidian/silver/bark on high & ultra; 512x512 on standard — 100% deterministic!)
  function buildProceduralPbrCanvases(kind, targetCoreSize) {
    var isCh2Floor = (kind.indexOf('floor_ch2_') === 0);
    var isCh3Floor = (kind.indexOf('floor_ch3_') === 0);
    var isRadialArena = isCh2Floor || isCh3Floor || (kind === 'floor_spirit_altar' || kind === 'floor_treant_sanctum' || kind === 'floor_shadow_path' || kind === 'floor_merchant_camp' || kind === 'floor_shelter_fire' || kind === 'floor_moss_courtyard' || kind === 'floor_ancient_spring');
    var isLargeFloor = isRadialArena || (kind === 'floor_lobby_flagstone' || kind === 'lobby_stone' || kind === 'ruins_moss_stone' || kind === 'ruins_shadow_stone' || kind === 'ruins_altar_stone');
    var isCoreHighRes = isLargeFloor || (kind === 'ch3_obsidian_rock' || kind === 'ch3_brushed_silver' || kind === 'ch1_ancient_bark');
    var size = isLargeFloor ? 512 : 128;
    var corePx = (targetCoreSize === 512) ? 512 : 1024;
    var canvasSize = isCoreHighRes ? corePx : size;

    var colC = document.createElement('canvas'); colC.width = canvasSize; colC.height = canvasSize;
    var bmpC = document.createElement('canvas'); bmpC.width = canvasSize; bmpC.height = canvasSize;
    var rghC = document.createElement('canvas'); rghC.width = canvasSize; rghC.height = canvasSize;

    var cCtx = colC.getContext('2d');
    var bCtx = bmpC.getContext('2d');
    var rCtx = rghC.getContext('2d');
    var scaleRatio = canvasSize / size;
    if (scaleRatio !== 1) {
      cCtx.scale(scaleRatio, scaleRatio);
      bCtx.scale(scaleRatio, scaleRatio);
      rCtx.scale(scaleRatio, scaleRatio);
    }

    var half = size * 0.5;

      function softBlob(ctx, x, y, rad, innerCol, outerCol) {
        var g = ctx.createRadialGradient(x, y, rad * 0.08, x, y, rad);
        g.addColorStop(0.0, innerCol);
        g.addColorStop(0.62, innerCol);
        g.addColorStop(1.0, outerCol || 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      if (kind === 'floor_lobby_flagstone' || kind === 'lobby_stone') {
        // Phase 2.11 營火大廳：柔化古堡溫潤石板（移除生硬幾何 L 形直白線，改為圓潤倒角、自然微裂紋與細膩石面顆粒）
        cCtx.fillStyle = '#191c23'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#282828'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#ebebeb'; rCtx.fillRect(0, 0, size, size);

        function roundedStonePath(ctx2, x, y, w, h, rad) {
          var rr0 = Math.min(rad, w * 0.28, h * 0.28);
          ctx2.beginPath();
          ctx2.moveTo(x + rr0, y);
          ctx2.lineTo(x + w - rr0, y);
          ctx2.quadraticCurveTo(x + w, y, x + w, y + rr0);
          ctx2.lineTo(x + w, y + h - rr0);
          ctx2.quadraticCurveTo(x + w, y + h, x + w - rr0, y + h);
          ctx2.lineTo(x + rr0, y + h);
          ctx2.quadraticCurveTo(x, y + h, x, y + h - rr0);
          ctx2.lineTo(x, y + rr0);
          ctx2.quadraticCurveTo(x, y, x + rr0, y);
          ctx2.closePath();
        }

        var courses = [92, 110, 98, 116, 96];
        var yPos = 0;
        for (var r = 0; r < courses.length; r++) {
          var rh = courses[r];
          var widths = (r % 3 === 0) ? [138, 102, 148, 124] : ((r % 3 === 1) ? [108, 152, 118, 134] : [130, 122, 98, 162]);
          var xPos = 0;
          for (var c = 0; c < widths.length; c++) {
            var cw = widths[c];
            var h = texHash(c * 11 + 3, r * 17 + 7, 101);
            var h2 = texHash(c * 5 + 19, r * 23 + 13, 109);
            var pad = 4 + Math.round(h2 * 2.5);
            var sx = xPos + pad, sy = yPos + pad, sw = cw - pad * 2, sh = rh - pad * 2;
            var cornerR = 8 + h2 * 7;

            // Warm weathered slate-stone base with soft radial surface wear (zero harsh L-bevel lines!)
            var rr = Math.round(54 + h * 18 + h2 * 6);
            var gg = Math.round(52 + h * 16 + h2 * 5);
            var bb = Math.round(57 + h * 15);
            roundedStonePath(cCtx, sx, sy, sw, sh, cornerR);
            cCtx.fillStyle = 'rgb(' + rr + ',' + gg + ',' + bb + ')';
            cCtx.fill();

            // Soft feathered inner shading & gentle weathered edge vignette per flagstone
            cCtx.save();
            cCtx.clip();
            softBlob(
              cCtx,
              sx + sw * (0.30 + h2 * 0.42),
              sy + sh * (0.30 + h * 0.42),
              Math.max(sw, sh) * 0.56,
              h > 0.45 ? 'rgba(242,226,204,0.055)' : 'rgba(12,14,20,0.08)',
              'rgba(0,0,0,0)'
            );
            // Soft organic hairline micro-crack (~22% of slabs, curved & delicate)
            if (h > 0.78) {
              var cx1 = sx + sw * (0.18 + h2 * 0.25), cy1 = sy + sh * (0.14 + h * 0.12);
              var cx2 = sx + sw * (0.48 + (h - 0.5) * 0.22), cy2 = sy + sh * (0.50 + (h2 - 0.5) * 0.24);
              var cx3 = sx + sw * (0.72 - h2 * 0.18), cy3 = sy + sh * (0.82 - h * 0.14);
              cCtx.strokeStyle = 'rgba(14,16,22,0.22)'; cCtx.lineWidth = 1.1;
              cCtx.beginPath(); cCtx.moveTo(cx1, cy1); cCtx.quadraticCurveTo(cx2, cy2, cx3, cy3); cCtx.stroke();
              bCtx.strokeStyle = '#606060'; bCtx.lineWidth = 1.1;
              bCtx.beginPath(); bCtx.moveTo(cx1, cy1); bCtx.quadraticCurveTo(cx2, cy2, cx3, cy3); bCtx.stroke();
            }
            cCtx.restore();

            // Soft muted mortar bevel outline (gentle wear, no crisp white L-stroke)
            roundedStonePath(cCtx, sx + 1, sy + 1, sw - 2, sh - 2, cornerR);
            cCtx.strokeStyle = 'rgba(10,12,18,0.22)'; cCtx.lineWidth = 2.0; cCtx.stroke();

            var bv = Math.round(166 + h * 34);
            roundedStonePath(bCtx, sx + 2, sy + 2, sw - 4, sh - 4, cornerR);
            bCtx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')'; bCtx.fill();
            bCtx.strokeStyle = '#787878'; bCtx.lineWidth = 3.5; bCtx.stroke();

            var rv = Math.round(152 + h2 * 44);
            roundedStonePath(rCtx, sx + 3, sy + 3, sw - 6, sh - 6, cornerR);
            rCtx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')'; rCtx.fill();
            rCtx.strokeStyle = '#d8d8d8'; rCtx.lineWidth = 4; rCtx.stroke();

            xPos += cw;
          }
          yPos += rh;
        }
        // Subtle organic weathered stone grain & warm mineral speckles
        for (var lg = 0; lg < 980; lg++) {
          var gx = texHash(lg, 1, 111) * size, gy = texHash(lg, 2, 111) * size;
          var gsz = 1.5 + texHash(lg, 3, 111) * 2.2;
          cCtx.fillStyle = lg % 3 === 0 ? 'rgba(255,244,228,0.032)' : 'rgba(10,12,18,0.055)';
          cCtx.fillRect(gx, gy, gsz, gsz);
          if (lg % 4 === 0) {
            bCtx.fillStyle = lg % 8 === 0 ? 'rgba(220,220,220,0.08)' : 'rgba(40,40,40,0.08)';
            bCtx.fillRect(gx, gy, gsz, gsz);
          }
        }
      } else if (kind === 'floor_moss_courtyard' || kind === 'ruins_moss_stone') {
        // 2. 苔石前庭（1:1 全場無縫地貌）：柔軟漸層森林草地＋踩踏泥徑＋自然散落殘石板（零硬圓點、零重複格！）
        cCtx.fillStyle = '#24351f'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#6c6c6c'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#e8e8e8'; rCtx.fillRect(0, 0, size, size);

        // Soft feathered meadow moss & warm woodland earth patches
        for (var sp = 0; sp < 56; sp++) {
          var sx0 = texHash(sp, 1, 201) * size, sy0 = texHash(sp, 2, 201) * size;
          var sr0 = 42 + texHash(sp, 3, 201) * 78;
          var isSoil = sp % 3 === 0;
          softBlob(
            cCtx, sx0, sy0, sr0,
            isSoil ? 'rgba(66,48,30,0.46)' : (sp % 2 === 0 ? 'rgba(42,76,34,0.42)' : 'rgba(26,52,26,0.44)'),
            'rgba(0,0,0,0)'
          );
          softBlob(bCtx, sx0, sy0, sr0 * 0.85, isSoil ? 'rgba(52,52,52,0.30)' : 'rgba(118,118,118,0.26)', 'rgba(0,0,0,0)');
        }
        // Subtle worn footpath clearing toward northern portal
        softBlob(cCtx, half, half, 128, 'rgba(68,54,36,0.34)', 'rgba(0,0,0,0)');
        // Naturally sunken irregular weathered stepping slabs
        for (var st = 0; st < 28; st++) {
          var stAng = texHash(st, 4, 211) * Math.PI * 2;
          var stDist = 28 + Math.sqrt(texHash(st, 5, 211)) * 204;
          var px = half + Math.cos(stAng) * stDist;
          var py = half + Math.sin(stAng) * stDist;
          var rx = 11 + texHash(st, 6, 211) * 18, ry = 9 + texHash(st, 7, 211) * 14;
          var ang = texHash(st, 8, 211) * Math.PI;
          cCtx.save(); cCtx.translate(px, py); cCtx.rotate(ang);
          bCtx.save(); bCtx.translate(px, py); bCtx.rotate(ang);
          rCtx.save(); rCtx.translate(px, py); rCtx.rotate(ang);
          var tone = Math.round(68 + texHash(st, 9, 211) * 24);
          cCtx.fillStyle = 'rgb(' + tone + ',' + (tone + 5) + ',' + (tone - 3) + ')';
          cCtx.beginPath(); cCtx.moveTo(-rx, -ry * 0.65); cCtx.lineTo(rx * 0.82, -ry); cCtx.lineTo(rx, ry * 0.72); cCtx.lineTo(-rx * 0.72, ry); cCtx.closePath(); cCtx.fill();
          cCtx.strokeStyle = 'rgba(18,28,16,0.62)'; cCtx.lineWidth = 2.5; cCtx.stroke();
          bCtx.fillStyle = '#cccccc';
          bCtx.beginPath(); bCtx.moveTo(-rx, -ry * 0.65); bCtx.lineTo(rx * 0.82, -ry); bCtx.lineTo(rx, ry * 0.72); bCtx.lineTo(-rx * 0.72, ry); bCtx.closePath(); bCtx.fill();
          rCtx.fillStyle = '#a8a8a8';
          rCtx.beginPath(); rCtx.moveTo(-rx, -ry * 0.65); rCtx.lineTo(rx * 0.82, -ry); rCtx.lineTo(rx, ry * 0.72); rCtx.lineTo(-rx * 0.72, ry); rCtx.closePath(); rCtx.fill();
          cCtx.restore(); bCtx.restore(); rCtx.restore();
        }
        // Fine grass blade strokes & tiny warm fallen leaves
        for (var gb = 0; gb < 1100; gb++) {
          var gx2 = texHash(gb, 1, 223) * size, gy2 = texHash(gb, 2, 223) * size;
          if (gb % 11 === 0) {
            cCtx.fillStyle = 'rgba(132,84,34,0.52)';
            cCtx.fillRect(gx2, gy2, 4, 2.5);
          } else {
            cCtx.fillStyle = gb % 2 === 0 ? 'rgba(66,112,48,0.30)' : 'rgba(20,38,18,0.34)';
            cCtx.fillRect(gx2, gy2, 2, 6);
            bCtx.fillStyle = 'rgba(150,150,150,0.16)';
            bCtx.fillRect(gx2, gy2, 2, 5);
          }
        }
      } else if (kind === 'floor_shadow_path' || kind === 'ruins_shadow_stone') {
        // 3. 幽林古道（1:1 圓形貼圖）：深暗濕土落葉林＋銳利鑲邊蜿蜒碎石古道＋盤繞暗樹根（零發光圓斑！）
        cCtx.fillStyle = '#131d1a'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#5c5c5c'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#cecece'; rCtx.fillRect(0, 0, size, size);

        // Soft feathered damp forest humus & moss ground
        for (var hm = 0; hm < 52; hm++) {
          var hx = texHash(hm, 1, 301) * size, hy = texHash(hm, 2, 301) * size;
          var hr = 36 + texHash(hm, 3, 301) * 68;
          softBlob(cCtx, hx, hy, hr, hm % 2 === 0 ? 'rgba(24,42,34,0.48)' : 'rgba(34,26,20,0.44)', 'rgba(0,0,0,0)');
          if (hm % 4 === 0) softBlob(rCtx, hx, hy, hr * 0.72, 'rgba(72,72,72,0.42)', 'rgba(0,0,0,0)');
        }
        // Winding muddy roadbed along S-curve
        cCtx.strokeStyle = 'rgba(36,34,28,0.72)'; cCtx.lineWidth = 86; cCtx.lineCap = 'round';
        bCtx.strokeStyle = '#787878'; bCtx.lineWidth = 84; bCtx.lineCap = 'round';
        rCtx.strokeStyle = '#aeaeae'; rCtx.lineWidth = 80; rCtx.lineCap = 'round';
        cCtx.beginPath(); cCtx.moveTo(half - 16, 0); cCtx.bezierCurveTo(half + 74, size * 0.33, half - 78, size * 0.68, half + 10, size); cCtx.stroke();
        bCtx.beginPath(); bCtx.moveTo(half - 16, 0); bCtx.bezierCurveTo(half + 74, size * 0.33, half - 78, size * 0.68, half + 10, size); bCtx.stroke();
        rCtx.beginPath(); rCtx.moveTo(half - 16, 0); rCtx.bezierCurveTo(half + 74, size * 0.33, half - 78, size * 0.68, half + 10, size); rCtx.stroke();

        // Crisp angular weathered flagstones laid along the winding ancient S-curve trail
        for (var ps = 0; ps < 34; ps++) {
          var t = ps / 33;
          var mt = 1 - t;
          var px2 = mt * mt * mt * (half - 16) + 3 * mt * mt * t * (half + 74) + 3 * mt * t * t * (half - 78) + t * t * t * (half + 10);
          var py2 = t * size;
          var jx = (texHash(ps, 4, 313) - 0.5) * 42;
          var sw2 = 12 + texHash(ps, 5, 313) * 14;
          var sh2 = 9 + texHash(ps, 6, 313) * 10;
          var sAng = (texHash(ps, 7, 313) - 0.5) * 0.8;
          cCtx.save(); cCtx.translate(px2 + jx, py2); cCtx.rotate(sAng);
          bCtx.save(); bCtx.translate(px2 + jx, py2); bCtx.rotate(sAng);
          var stVal = Math.round(52 + texHash(ps, 8, 313) * 20);
          cCtx.fillStyle = 'rgb(' + stVal + ',' + (stVal + 10) + ',' + (stVal + 8) + ')';
          cCtx.beginPath(); cCtx.moveTo(-sw2, -sh2 * 0.7); cCtx.lineTo(sw2 * 0.85, -sh2); cCtx.lineTo(sw2, sh2 * 0.75); cCtx.lineTo(-sw2 * 0.78, sh2); cCtx.closePath(); cCtx.fill();
          cCtx.strokeStyle = 'rgba(12,18,16,0.75)'; cCtx.lineWidth = 2.2; cCtx.stroke();
          bCtx.fillStyle = '#d4d4d4';
          bCtx.beginPath(); bCtx.moveTo(-sw2, -sh2 * 0.7); bCtx.lineTo(sw2 * 0.85, -sh2); bCtx.lineTo(sw2, sh2 * 0.75); bCtx.lineTo(-sw2 * 0.78, sh2); bCtx.closePath(); bCtx.fill();
          cCtx.restore(); bCtx.restore();
        }
        // Creeping dark exposed forest tree roots crawling inward from outer rim
        for (var rt = 0; rt < 14; rt++) {
          var ra = (rt / 14) * Math.PI * 2 + texHash(rt, 1, 317) * 0.25;
          var rLen = 88 + texHash(rt, 2, 317) * 92;
          var x0 = half + Math.cos(ra) * half, y0 = half + Math.sin(ra) * half;
          var x1 = half + Math.cos(ra + 0.14) * (half - rLen * 0.55), y1 = half + Math.sin(ra + 0.14) * (half - rLen * 0.55);
          var x2 = half + Math.cos(ra - 0.08) * (half - rLen), y2 = half + Math.sin(ra - 0.08) * (half - rLen);
          cCtx.strokeStyle = '#332419'; cCtx.lineWidth = 9 + (rt % 3) * 3; cCtx.lineCap = 'round';
          bCtx.strokeStyle = '#e8e8e8'; bCtx.lineWidth = 9 + (rt % 3) * 3; bCtx.lineCap = 'round';
          cCtx.beginPath(); cCtx.moveTo(x0, y0); cCtx.quadraticCurveTo(x1, y1, x2, y2); cCtx.stroke();
          bCtx.beginPath(); bCtx.moveTo(x0, y0); bCtx.quadraticCurveTo(x1, y1, x2, y2); bCtx.stroke();
        }
        // Wet fallen forest leaves
        for (var fl = 0; fl < 380; fl++) {
          var lx = texHash(fl, 7, 331) * size, ly = texHash(fl, 8, 331) * size;
          cCtx.fillStyle = fl % 3 === 0 ? 'rgba(92,62,32,0.52)' : 'rgba(28,62,48,0.42)';
          cCtx.fillRect(lx, ly, 4, 2.5);
        }
      } else if (kind === 'floor_spirit_altar' || kind === 'ruins_altar_stone') {
        // 4. 巨石靈火祭壇（1:1 圓形放射貼圖）：由圓心向外擴散的「同心圓放射狀」雕刻石板（徹底零方格！）
        cCtx.fillStyle = '#151924'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#202020'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#dcdcdc'; rCtx.fillRect(0, 0, size, size);

        var ringRadii = [34, 78, 128, 182, 232, 256];
        var segCounts = [6, 12, 16, 22, 28];
        // Center carved medallion
        cCtx.fillStyle = '#2c3345';
        cCtx.beginPath(); cCtx.arc(half, half, ringRadii[0] - 2, 0, Math.PI * 2); cCtx.fill();
        bCtx.fillStyle = '#d4d4d4';
        bCtx.beginPath(); bCtx.arc(half, half, ringRadii[0] - 2, 0, Math.PI * 2); bCtx.fill();
        rCtx.fillStyle = '#888888';
        rCtx.beginPath(); rCtx.arc(half, half, ringRadii[0] - 2, 0, Math.PI * 2); rCtx.fill();

        for (var rk = 0; rk < segCounts.length; rk++) {
          var rIn = ringRadii[rk] + 2;
          var rOut = ringRadii[rk + 1] - 2;
          var segs = segCounts[rk];
          var phase = (rk % 2) * (Math.PI / segs);
          for (var si = 0; si < segs; si++) {
            var a0 = phase + (si / segs) * Math.PI * 2 + 0.015;
            var a1 = phase + ((si + 1) / segs) * Math.PI * 2 - 0.015;
            var h = texHash(si + 5, rk + 11, 401);
            var rr2 = Math.round(38 + h * 24);
            var gg2 = Math.round(44 + h * 24);
            var bb2 = Math.round(58 + h * 26);

            cCtx.fillStyle = 'rgb(' + rr2 + ',' + gg2 + ',' + bb2 + ')';
            cCtx.beginPath(); cCtx.arc(half, half, rOut, a0, a1); cCtx.arc(half, half, rIn, a1, a0, true); cCtx.closePath(); cCtx.fill();

            var bv2 = Math.round(158 + h * 54);
            bCtx.fillStyle = 'rgb(' + bv2 + ',' + bv2 + ',' + bv2 + ')';
            bCtx.beginPath(); bCtx.arc(half, half, rOut - 1, a0, a1); bCtx.arc(half, half, rIn + 1, a1, a0, true); bCtx.closePath(); bCtx.fill();

            var rv2 = Math.round(115 + h * 65);
            rCtx.fillStyle = 'rgb(' + rv2 + ',' + rv2 + ',' + rv2 + ')';
            rCtx.beginPath(); rCtx.arc(half, half, rOut - 2, a0, a1); rCtx.arc(half, half, rIn + 2, a1, a0, true); rCtx.closePath(); rCtx.fill();
          }
          // Subtle glowing cyan ritual ring inlay between concentric courses
          if (rk === 1 || rk === 3) {
            cCtx.strokeStyle = 'rgba(56,217,255,0.34)'; cCtx.lineWidth = 3;
            cCtx.beginPath(); cCtx.arc(half, half, ringRadii[rk], 0, Math.PI * 2); cCtx.stroke();
            bCtx.strokeStyle = '#181818'; bCtx.lineWidth = 4;
            bCtx.beginPath(); bCtx.arc(half, half, ringRadii[rk], 0, Math.PI * 2); bCtx.stroke();
          }
        }
        // Subtle radial rune spokes
        for (var spk = 0; spk < 8; spk++) {
          var sa = (spk / 8) * Math.PI * 2;
          cCtx.strokeStyle = 'rgba(56,217,255,0.22)'; cCtx.lineWidth = 2.5;
          cCtx.beginPath(); cCtx.moveTo(half + Math.cos(sa) * 38, half + Math.sin(sa) * 38); cCtx.lineTo(half + Math.cos(sa) * 236, half + Math.sin(sa) * 236); cCtx.stroke();
        }
      } else if (kind === 'floor_ancient_spring') {
        // 5. 秘境古碑幽泉（1:1 全場無縫地貌）：天然濕青苔與沉穩灰藍天然石坪（徹底零接縫、零泡泡圓圈！）
        cCtx.fillStyle = '#152b26'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#484848'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#d4d4d4'; rCtx.fillRect(0, 0, size, size);

        var spCenterY = half - 28; // matches spring basin world z = -1.6
        // Soft emerald moss & wet river-bank silt patches
        for (var ms = 0; ms < 54; ms++) {
          var mx = texHash(ms, 1, 521) * size, my = texHash(ms, 2, 521) * size;
          var mr = 38 + texHash(ms, 3, 521) * 70;
          softBlob(cCtx, mx, my, mr, ms % 2 === 0 ? 'rgba(24,68,54,0.46)' : 'rgba(20,44,52,0.48)', 'rgba(0,0,0,0)');
          softBlob(rCtx, mx, my, mr * 0.8, 'rgba(92,92,92,0.36)', 'rgba(0,0,0,0)');
        }
        // Subtle damp runoff halo surrounding the spring stone basin
        softBlob(cCtx, half, spCenterY, 136, 'rgba(30,74,84,0.42)', 'rgba(0,0,0,0)');
        softBlob(rCtx, half, spCenterY, 130, 'rgba(64,64,64,0.58)', 'rgba(0,0,0,0)');

        // Organic natural angular slate flagstones nestled organically around the spring terrace (NO overlapping bubble ovals!)
        var springRings = [
          { r: 74, n: 10, sz: 18 },
          { r: 118, n: 16, sz: 19 },
          { r: 164, n: 22, sz: 20 },
          { r: 212, n: 28, sz: 20 }
        ];
        for (var sr = 0; sr < springRings.length; sr++) {
          var cfgR = springRings[sr];
          for (var si2 = 0; si2 < cfgR.n; si2++) {
            var hc = texHash(si2 * 7 + 3, sr * 19 + 11, 503);
            var hc2 = texHash(si2 * 13 + 5, sr * 11 + 17, 509);
            if (sr >= 2 && hc > 0.78) continue; // natural moss gaps on outer terrace
            var sAng2 = (si2 / cfgR.n) * Math.PI * 2 + (hc - 0.5) * 0.16;
            var sRad2 = cfgR.r + (hc2 - 0.5) * 16;
            var px3 = half + Math.cos(sAng2) * sRad2;
            var py3 = spCenterY + Math.sin(sAng2) * sRad2;
            var radX = cfgR.sz * (0.78 + hc * 0.36);
            var radY = cfgR.sz * (0.62 + hc2 * 0.30);
            var rot = sAng2 + (hc - 0.5) * 0.5;
            var rr3 = Math.round(38 + hc * 18);
            var gg3 = Math.round(54 + hc2 * 20);
            var bb3 = Math.round(58 + hc * 20);

            cCtx.save(); cCtx.translate(px3, py3); cCtx.rotate(rot);
            bCtx.save(); bCtx.translate(px3, py3); bCtx.rotate(rot);
            rCtx.save(); rCtx.translate(px3, py3); rCtx.rotate(rot);

            // 6-vertex organic hand-worn polygonal slate slab
            function drawOrganicSlate(ctx, rx0, ry0) {
              ctx.beginPath();
              ctx.moveTo(-rx0 * 0.92, -ry0 * 0.35);
              ctx.lineTo(-rx0 * 0.30, -ry0 * 0.96);
              ctx.lineTo(rx0 * 0.62, -ry0 * 0.84);
              ctx.lineTo(rx0 * 0.98, -ry0 * 0.10);
              ctx.lineTo(rx0 * 0.68, ry0 * 0.88);
              ctx.lineTo(-rx0 * 0.44, ry0 * 0.92);
              ctx.closePath();
            }
            cCtx.fillStyle = 'rgb(' + rr3 + ',' + gg3 + ',' + bb3 + ')';
            drawOrganicSlate(cCtx, radX, radY); cCtx.fill();
            cCtx.strokeStyle = 'rgba(12,26,22,0.72)'; cCtx.lineWidth = 2.4; cCtx.stroke();

            var bv3 = Math.round(166 + hc * 44);
            bCtx.fillStyle = 'rgb(' + bv3 + ',' + bv3 + ',' + bv3 + ')';
            drawOrganicSlate(bCtx, radX - 2, radY - 2); bCtx.fill();

            var wetRgh = Math.round(84 + hc2 * 52);
            rCtx.fillStyle = 'rgb(' + wetRgh + ',' + wetRgh + ',' + wetRgh + ')';
            drawOrganicSlate(rCtx, radX - 3, radY - 3); rCtx.fill();

            cCtx.restore(); bCtx.restore(); rCtx.restore();
          }
        }
        // Fine damp mineral pebbles & moss specks
        for (var sg3 = 0; sg3 < 600; sg3++) {
          var sx3 = texHash(sg3, 4, 541) * size, sy3 = texHash(sg3, 5, 541) * size;
          cCtx.fillStyle = sg3 % 3 === 0 ? 'rgba(64,132,102,0.22)' : 'rgba(12,24,26,0.26)';
          cCtx.fillRect(sx3, sy3, 3, 2);
        }
      } else if (kind === 'floor_merchant_camp') {
        // 6. 行商篷車營位（1:1 圓形貼圖）：壓實黃褐土路與雙道馬車車轍印（柔和漸層無硬圓、完全無磚塊！）
        cCtx.fillStyle = '#5a432c'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#909090'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#e0e0e0'; rCtx.fillRect(0, 0, size, size);

        // Soft feathered compacted dirt/sand patches & dry grass fringe near outer rim
        for (var dp = 0; dp < 64; dp++) {
          var dx0 = texHash(dp, 1, 601) * size, dy0 = texHash(dp, 2, 601) * size;
          var dr0 = 36 + texHash(dp, 3, 601) * 68;
          var distC = Math.sqrt((dx0 - half) * (dx0 - half) + (dy0 - half) * (dy0 - half));
          softBlob(
            cCtx, dx0, dy0, dr0,
            distC > 195
              ? 'rgba(54,68,36,0.48)'
              : (dp % 2 === 0 ? 'rgba(112,82,52,0.36)' : 'rgba(66,46,28,0.38)'),
            'rgba(0,0,0,0)'
          );
        }
        // Curved parallel wagon wheel rut tracks sweeping in front of the merchant caravan!
        for (var rut = -1; rut <= 1; rut += 2) {
          var offY = rut * 22;
          cCtx.strokeStyle = 'rgba(42,28,16,0.56)'; cCtx.lineWidth = 14;
          bCtx.strokeStyle = '#323232'; bCtx.lineWidth = 16;
          rCtx.strokeStyle = '#b4b4b4'; rCtx.lineWidth = 14;
          cCtx.beginPath(); cCtx.moveTo(0, half + 54 + offY); cCtx.quadraticCurveTo(half, half + 18 + offY, size, half + 66 + offY); cCtx.stroke();
          bCtx.beginPath(); bCtx.moveTo(0, half + 54 + offY); bCtx.quadraticCurveTo(half, half + 18 + offY, size, half + 66 + offY); bCtx.stroke();
          rCtx.beginPath(); rCtx.moveTo(0, half + 54 + offY); rCtx.quadraticCurveTo(half, half + 18 + offY, size, half + 66 + offY); rCtx.stroke();
        }
        // Fine sandy gravel grain
        for (var sg = 0; sg < 850; sg++) {
          var sx2 = texHash(sg, 5, 613) * size, sy2 = texHash(sg, 6, 613) * size;
          cCtx.fillStyle = sg % 3 === 0 ? 'rgba(186,152,110,0.22)' : 'rgba(38,26,14,0.24)';
          cCtx.fillRect(sx2, sy2, 3, 3);
          bCtx.fillStyle = sg % 2 === 0 ? 'rgba(190,190,190,0.22)' : 'rgba(65,65,65,0.22)';
          bCtx.fillRect(sx2, sy2, 2, 2);
        }
      } else if (kind === 'floor_shelter_fire') {
        // 7. 遺跡避風篝火（1:1 圓形貼圖）：林間乾爽碎石泥地＋中央營火焦土圈（柔和漸層無硬圓！）
        cCtx.fillStyle = '#3d3328'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#888888'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#e6e6e6'; rCtx.fillRect(0, 0, size, size);

        // Soft feathered dry forest dirt clearing + mossy forest perimeter
        for (var fp = 0; fp < 68; fp++) {
          var fx = texHash(fp, 1, 701) * size, fy = texHash(fp, 2, 701) * size;
          var fr = 36 + texHash(fp, 3, 701) * 68;
          var dF = Math.sqrt((fx - half) * (fx - half) + (fy - half) * (fy - half));
          softBlob(
            cCtx, fx, fy, fr,
            dF > 175 ? 'rgba(34,60,36,0.50)' : (fp % 2 === 0 ? 'rgba(84,68,52,0.38)' : 'rgba(46,36,26,0.40)'),
            'rgba(0,0,0,0)'
          );
        }
        // Scorched earth & ash ring around sheltered campfire at (0, -1.6) => canvas y slightly above center
        var fireY = half - 30;
        var scGrad = cCtx.createRadialGradient(half, fireY, 8, half, fireY, 88);
        scGrad.addColorStop(0.0, 'rgba(18,12,10,0.92)');
        scGrad.addColorStop(0.55, 'rgba(34,24,18,0.68)');
        scGrad.addColorStop(1.0, 'rgba(34,24,18,0.0)');
        cCtx.fillStyle = scGrad; cCtx.beginPath(); cCtx.arc(half, fireY, 88, 0, Math.PI * 2); cCtx.fill();

        // Dry gravel grit & fallen pine needles
        for (var gv = 0; gv < 900; gv++) {
          var gx3 = texHash(gv, 4, 719) * size, gy3 = texHash(gv, 5, 719) * size;
          cCtx.fillStyle = gv % 4 === 0 ? 'rgba(148,136,120,0.34)' : 'rgba(26,20,14,0.28)';
          cCtx.fillRect(gx3, gy3, 3, 2);
          bCtx.fillStyle = gv % 2 === 0 ? 'rgba(205,205,205,0.26)' : 'rgba(52,52,52,0.26)';
          bCtx.fillRect(gx3, gy3, 3, 3);
        }
      } else if (kind === 'floor_treant_sanctum') {
        // 8. 古樹聖心圓壇（1:1 圓形貼圖）：泥土古壇為底，由中央向四周輻射延伸的立體巨型盤根紋路與翠綠能量脈絡！
        cCtx.fillStyle = '#1b1713'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#484848'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#e8e8e8'; rCtx.fillRect(0, 0, size, size);

        // Rich soft feathered dark woodland altar earth patches
        for (var ep = 0; ep < 54; ep++) {
          var ex = texHash(ep, 1, 809) * size, ey = texHash(ep, 2, 809) * size;
          var er = 38 + texHash(ep, 3, 809) * 68;
          softBlob(cCtx, ex, ey, er, ep % 3 === 0 ? 'rgba(26,54,34,0.42)' : 'rgba(46,34,24,0.44)', 'rgba(0,0,0,0)');
        }
        // Concentric mossy earth ring around Boss heart dais
        cCtx.strokeStyle = 'rgba(34,197,94,0.30)'; cCtx.lineWidth = 6;
        cCtx.beginPath(); cCtx.arc(half, half, 72, 0, Math.PI * 2); cCtx.stroke();
        cCtx.beginPath(); cCtx.arc(half, half, 165, 0, Math.PI * 2); cCtx.stroke();

        // 12 Giant sinuous gnarled roots radiating outward from center + glowing emerald sap veins!
        for (var gr = 0; gr < 12; gr++) {
          var ga = (gr / 12) * Math.PI * 2 + texHash(gr, 4, 811) * 0.14;
          var bend = (gr % 2 === 0 ? 1 : -1) * (0.22 + texHash(gr, 5, 811) * 0.14);
          var xEnd = half + Math.cos(ga) * 252;
          var yEnd = half + Math.sin(ga) * 252;
          var xCtrl = half + Math.cos(ga + bend) * 128;
          var yCtrl = half + Math.sin(ga + bend) * 128;

          // Thick gnarled bark root shadow + ridge
          cCtx.strokeStyle = '#24180f'; cCtx.lineWidth = 22; cCtx.lineCap = 'round';
          cCtx.beginPath(); cCtx.moveTo(half, half); cCtx.quadraticCurveTo(xCtrl, yCtrl, xEnd, yEnd); cCtx.stroke();
          cCtx.strokeStyle = '#4e3522'; cCtx.lineWidth = 14;
          cCtx.beginPath(); cCtx.moveTo(half, half); cCtx.quadraticCurveTo(xCtrl, yCtrl, xEnd, yEnd); cCtx.stroke();

          bCtx.strokeStyle = '#ececec'; bCtx.lineWidth = 18; bCtx.lineCap = 'round';
          bCtx.beginPath(); bCtx.moveTo(half, half); bCtx.quadraticCurveTo(xCtrl, yCtrl, xEnd, yEnd); bCtx.stroke();

          rCtx.strokeStyle = '#d0d0d0'; rCtx.lineWidth = 16;
          rCtx.beginPath(); rCtx.moveTo(half, half); rCtx.quadraticCurveTo(xCtrl, yCtrl, xEnd, yEnd); rCtx.stroke();

          // Glowing emerald energy sap vein woven along root spine
          cCtx.strokeStyle = 'rgba(52,245,122,0.72)'; cCtx.lineWidth = 3.5;
          cCtx.beginPath(); cCtx.moveTo(half, half); cCtx.quadraticCurveTo(xCtrl, yCtrl, xEnd, yEnd); cCtx.stroke();
          rCtx.strokeStyle = '#444444'; rCtx.lineWidth = 4;
          rCtx.beginPath(); rCtx.moveTo(half, half); rCtx.quadraticCurveTo(xCtrl, yCtrl, xEnd, yEnd); rCtx.stroke();
        }
      } else if (kind === 'wood_planks') {
        cCtx.fillStyle = '#3b2414'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#202020'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#eeeeee'; rCtx.fillRect(0, 0, size, size);
        for (var pl = 0; pl < 4; pl++) {
          var py0 = pl * (size / 4);
          var ph = texHash(pl, 9, 5);
          cCtx.fillStyle = 'rgb(' + Math.round(92 + ph * 26) + ',' + Math.round(58 + ph * 18) + ',' + Math.round(32 + ph * 12) + ')';
          cCtx.fillRect(0, py0 + 2, size, size / 4 - 4);
          bCtx.fillStyle = 'rgb(' + Math.round(170 + ph * 35) + ',' + Math.round(170 + ph * 35) + ',' + Math.round(170 + ph * 35) + ')';
          bCtx.fillRect(0, py0 + 3, size, size / 4 - 6);
          rCtx.fillStyle = 'rgb(' + Math.round(165 + ph * 35) + ',' + Math.round(165 + ph * 35) + ',' + Math.round(165 + ph * 35) + ')';
          rCtx.fillRect(0, py0 + 3, size, size / 4 - 6);
        }
        for (var wg = 0; wg < 60; wg++) {
          var wy = texHash(wg, 3, 11) * size;
          cCtx.fillStyle = wg % 2 === 0 ? 'rgba(32,16,8,0.24)' : 'rgba(220,175,130,0.08)';
          cCtx.fillRect(0, wy, size, 1.5);
          bCtx.fillStyle = wg % 2 === 0 ? 'rgba(70,70,70,0.35)' : 'rgba(220,220,220,0.20)';
          bCtx.fillRect(0, wy, size, 1.5);
        }
      } else if (kind === 'bark_treant') {
        cCtx.fillStyle = '#3a2618'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#303030'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#f0f0f0'; rCtx.fillRect(0, 0, size, size);
        for (var bk = 0; bk < 38; bk++) {
          var bx0 = texHash(bk, 1, 21) * size;
          var bw0 = 3 + texHash(bk, 2, 21) * 7;
          var ridge = bk % 2 === 0;
          cCtx.fillStyle = ridge ? 'rgba(104,72,48,0.68)' : 'rgba(26,16,10,0.78)';
          cCtx.fillRect(bx0, 0, bw0, size);
          bCtx.fillStyle = ridge ? 'rgba(218,218,218,0.74)' : 'rgba(18,18,18,0.85)';
          bCtx.fillRect(bx0, 0, bw0, size);
          rCtx.fillStyle = ridge ? 'rgba(185,185,185,0.55)' : 'rgba(250,250,250,0.85)';
          rCtx.fillRect(bx0, 0, bw0, size);
        }
        for (var bm = 0; bm < 14; bm++) {
          var bmx = texHash(bm, 7, 23) * size;
          var bmy = texHash(bm, 8, 23) * size;
          cCtx.fillStyle = 'rgba(48,142,84,0.44)';
          cCtx.fillRect(bmx, bmy, 4, 18);
        }
      } else if (kind === 'ch1_ancient_bark') {
        // Phase 4B.5 Deeply Cracked Ancient Treant Bark PBR + Mossy Crevices + Subtle Emerald-Gold Rune Vein Filaments!
        cCtx.fillStyle = '#2d1e13'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#1e1e1e'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#f2f2f2'; rCtx.fillRect(0, 0, size, size);
        for (var ab = 0; ab < 52; ab++) {
          var abx = texHash(ab, 1, 41) * size;
          var abw = 2.5 + texHash(ab, 2, 41) * 7.5;
          var isRidge = ab % 3 !== 0;
          cCtx.fillStyle = isRidge ? (ab % 2 === 0 ? 'rgba(108,76,50,0.78)' : 'rgba(84,56,36,0.72)') : 'rgba(18,11,7,0.88)';
          cCtx.fillRect(abx, 0, abw, size);
          bCtx.fillStyle = isRidge ? 'rgba(228,228,228,0.82)' : 'rgba(10,10,10,0.92)';
          bCtx.fillRect(abx, 0, abw, size);
          rCtx.fillStyle = isRidge ? 'rgba(178,178,178,0.62)' : 'rgba(250,250,250,0.90)';
          rCtx.fillRect(abx, 0, abw, size);
        }
        // Horizontal bark plate cracks & weathered knot plates
        for (var ak = 0; ak < 28; ak++) {
          var kx = texHash(ak, 5, 43) * size;
          var ky = texHash(ak, 6, 43) * size;
          var kw = 14 + texHash(ak, 7, 43) * 28;
          cCtx.fillStyle = 'rgba(20,12,7,0.70)';
          cCtx.fillRect(kx, ky, kw, 2.5);
          bCtx.fillStyle = 'rgba(14,14,14,0.88)';
          bCtx.fillRect(kx, ky, kw, 3.0);
        }
        // Mossy crevice patches + delicate emerald-gold ancient rune veins embedded in bark seams
        for (var am = 0; am < 18; am++) {
          var amx = texHash(am, 9, 47) * size;
          var amy = texHash(am, 10, 47) * size;
          cCtx.fillStyle = 'rgba(34,126,68,0.52)';
          cCtx.fillRect(amx, amy, 5 + (am % 3) * 2, 16 + (am % 4) * 6);
        }
        for (var rv = 0; rv < 10; rv++) {
          var rvx = texHash(rv, 11, 53) * size;
          cCtx.strokeStyle = rv % 3 === 0 ? 'rgba(250,204,21,0.44)' : 'rgba(74,222,128,0.58)';
          cCtx.lineWidth = 1.8;
          cCtx.beginPath();
          cCtx.moveTo(rvx, 0);
          cCtx.lineTo(rvx + (texHash(rv, 12, 53) - 0.5) * 18, size * 0.35);
          cCtx.lineTo(rvx + (texHash(rv, 13, 53) - 0.5) * 20, size * 0.72);
          cCtx.lineTo(rvx, size);
          cCtx.stroke();
          rCtx.strokeStyle = 'rgba(92,92,92,0.75)';
          rCtx.lineWidth = 2.0;
          rCtx.beginPath();
          rCtx.moveTo(rvx, 0);
          rCtx.lineTo(rvx, size);
          rCtx.stroke();
        }
      } else if (kind === 'shroom_cap') {
        cCtx.fillStyle = '#5c9116'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#787878'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#7c7c7c'; rCtx.fillRect(0, 0, size, size);
        for (var fv = 0; fv < 24; fv++) {
          var vx = texHash(fv, 4, 31) * size, vy = texHash(fv, 5, 31) * size;
          var vr = 6 + texHash(fv, 6, 31) * 14;
          cCtx.fillStyle = fv % 2 === 0 ? 'rgba(34,68,14,0.34)' : 'rgba(163,230,53,0.28)';
          cCtx.beginPath(); cCtx.arc(vx, vy, vr, 0, Math.PI * 2); cCtx.fill();
        }
        for (var sb = 0; sb < 18; sb++) {
          var sbx = texHash(sb, 11, 33) * size, sby = texHash(sb, 12, 33) * size;
          var sbr = 4 + texHash(sb, 13, 33) * 7;
          cCtx.fillStyle = 'rgba(238,248,196,0.88)';
          cCtx.beginPath(); cCtx.arc(sbx, sby, sbr, 0, Math.PI * 2); cCtx.fill();
          bCtx.fillStyle = '#f4f4f4';
          bCtx.beginPath(); bCtx.arc(sbx, sby, sbr, 0, Math.PI * 2); bCtx.fill();
          rCtx.fillStyle = '#d4d4d4';
          rCtx.beginPath(); rCtx.arc(sbx, sby, sbr, 0, Math.PI * 2); rCtx.fill();
        }
      } else if (kind.indexOf('floor_ch2_') === 0) {
        // Phase 4A.1 Chapter 2 Molten Forge: 9 DISTINCT Procedural 3-Map PBR Floors (zero repeating big brown bricks!)
        if (kind === 'floor_ch2_obsidian') {
          // 1. 黑曜鑄廳: Deep charcoal beveled hexagonal/cut-stone obsidian tiles + dark bronze flow channels
          cCtx.fillStyle = '#121318'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#242424'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#d8d8d8'; rCtx.fillRect(0, 0, size, size);
          var hexR = 26;
          var dxH = hexR * 1.732;
          var dyH = hexR * 1.5;
          for (var ry = -1; ry < size / dyH + 2; ry++) {
            for (var rx = -1; rx < size / dxH + 2; rx++) {
              var cxH = rx * dxH + ((ry & 1) ? dxH * 0.5 : 0);
              var cyH = ry * dyH;
              var hh = texHash(rx * 13 + 7, ry * 19 + 3, 301);
              var v = 24 + Math.round(hh * 16);
              cCtx.beginPath();
              bCtx.beginPath();
              rCtx.beginPath();
              for (var k = 0; k < 6; k++) {
                var aH = (k / 6) * Math.PI * 2 + Math.PI / 6;
                var pxH = cxH + Math.cos(aH) * (hexR - 2.2);
                var pyH = cyH + Math.sin(aH) * (hexR - 2.2);
                if (k === 0) { cCtx.moveTo(pxH, pyH); bCtx.moveTo(pxH, pyH); rCtx.moveTo(pxH, pyH); }
                else { cCtx.lineTo(pxH, pyH); bCtx.lineTo(pxH, pyH); rCtx.lineTo(pxH, pyH); }
              }
              cCtx.closePath(); bCtx.closePath(); rCtx.closePath();
              cCtx.fillStyle = 'rgb(' + v + ',' + (v + 1) + ',' + (v + 6) + ')';
              cCtx.fill();
              bCtx.fillStyle = 'rgb(' + (155 + Math.round(hh * 55)) + ',' + (155 + Math.round(hh * 55)) + ',' + (155 + Math.round(hh * 55)) + ')';
              bCtx.fill();
              rCtx.fillStyle = 'rgb(' + (135 + Math.round(hh * 45)) + ',' + (135 + Math.round(hh * 45)) + ',' + (135 + Math.round(hh * 45)) + ')';
              rCtx.fill();
            }
          }
          // Dark bronze ceremonial inlay border + subtle radial guide lines
          cCtx.strokeStyle = '#7e5c2c'; cCtx.lineWidth = 7;
          cCtx.beginPath(); cCtx.arc(half, half, size * 0.36, 0, Math.PI * 2); cCtx.stroke();
          cCtx.strokeStyle = '#5a4120'; cCtx.lineWidth = 4;
          cCtx.beginPath(); cCtx.arc(half, half, size * 0.20, 0, Math.PI * 2); cCtx.stroke();
          cCtx.strokeStyle = 'rgba(234,88,12,0.45)'; cCtx.lineWidth = 2.5;
          for (var oh = 0; oh < 6; oh++) {
            var oaH = (oh / 6) * Math.PI * 2;
            cCtx.beginPath();
            cCtx.moveTo(half + Math.cos(oaH) * size * 0.20, half + Math.sin(oaH) * size * 0.20);
            cCtx.lineTo(half + Math.cos(oaH) * size * 0.36, half + Math.sin(oaH) * size * 0.36);
            cCtx.stroke();
          }
        } else if (kind === 'floor_ch2_magma_canal') {
          // 2. 熔流運河 (Option A): Glowing magma river flanks visible through cast-iron grates + heavy riveted central steel bridge!
          cCtx.fillStyle = '#1d1e24'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#555555'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#909090'; rCtx.fillRect(0, 0, size, size);

          // Twin glowing lava river troughs running vertically on left & right halves
          var riverZones = [[size * 0.08, size * 0.26], [size * 0.66, size * 0.26]];
          for (var rz = 0; rz < riverZones.length; rz++) {
            var rx0 = riverZones[rz][0], rw0 = riverZones[rz][1];
            var lg = cCtx.createLinearGradient(rx0, 0, rx0 + rw0, 0);
            lg.addColorStop(0.0, '#7c2d12');
            lg.addColorStop(0.22, '#ea580c');
            lg.addColorStop(0.50, '#facc15');
            lg.addColorStop(0.78, '#ea580c');
            lg.addColorStop(1.0, '#7c2d12');
            cCtx.fillStyle = lg;
            cCtx.fillRect(rx0, 0, rw0, size);
            // Magma swirls inside river
            for (var sw = 0; sw < 14; sw++) {
              var sy = texHash(sw, rz + 1, 311) * size;
              var sx = rx0 + texHash(sw, rz + 3, 311) * rw0;
              softBlob(cCtx, sx, sy, 18 + (sw % 3) * 8, 'rgba(255,243,176,0.65)', 'rgba(234,88,12,0)');
            }
            // Cast-iron open metal grate grid overlaid directly over glowing lava river!
            cCtx.fillStyle = '#1f232a';
            bCtx.fillStyle = '#d8d8d8';
            rCtx.fillStyle = '#686868';
            for (var gx = rx0; gx <= rx0 + rw0; gx += 18) {
              cCtx.fillRect(gx - 3, 0, 6, size);
              bCtx.fillRect(gx - 3, 0, 6, size);
            }
            for (var gy = 0; gy < size; gy += 22) {
              cCtx.fillRect(rx0, gy - 3, rw0, 6);
              bCtx.fillRect(rx0, gy - 3, rw0, 6);
            }
            // Thick iron curb frames along river edges
            cCtx.fillStyle = '#383d47';
            cCtx.fillRect(rx0 - 8, 0, 10, size);
            cCtx.fillRect(rx0 + rw0 - 2, 0, 10, size);
          }

          // Central heavy riveted steel bridge deck (x from 0.34 to 0.66)
          var brX = size * 0.34, brW = size * 0.32;
          cCtx.fillStyle = '#2c313b'; cCtx.fillRect(brX, 0, brW, size);
          bCtx.fillStyle = '#c8c8c8'; bCtx.fillRect(brX, 0, brW, size);
          rCtx.fillStyle = '#7a7a7a'; rCtx.fillRect(brX, 0, brW, size);
          for (var py2 = 0; py2 < size; py2 += 36) {
            cCtx.fillStyle = '#181b21'; cCtx.fillRect(brX, py2, brW, 4);
            cCtx.fillStyle = '#78613a';
            cCtx.beginPath(); cCtx.arc(brX + 12, py2 + 18, 3.5, 0, Math.PI * 2); cCtx.fill();
            cCtx.beginPath(); cCtx.arc(brX + brW - 12, py2 + 18, 3.5, 0, Math.PI * 2); cCtx.fill();
          }
          // Crosswalk riveted steel bridges at top/mid/bottom
          var crossYs = [size * 0.22, size * 0.50, size * 0.78];
          for (var cy2 = 0; cy2 < crossYs.length; cy2++) {
            cCtx.fillStyle = '#313742';
            cCtx.fillRect(0, crossYs[cy2] - 18, size, 36);
            cCtx.fillStyle = '#7c5d2c';
            cCtx.fillRect(0, crossYs[cy2] - 20, size, 4);
            cCtx.fillRect(0, crossYs[cy2] + 16, size, 4);
          }
        } else if (kind === 'floor_ch2_anvil') {
          // 3. 巨砧試煉場: Octagonal brushed forged-steel trial deck with radial hammer-grooves & outer slag trough!
          cCtx.fillStyle = '#1b1718'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#484848'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#d0d0d0'; rCtx.fillRect(0, 0, size, size);
          // Outer glowing slag trough ring
          cCtx.strokeStyle = '#9a3412'; cCtx.lineWidth = 22;
          cCtx.beginPath(); cCtx.arc(half, half, size * 0.43, 0, Math.PI * 2); cCtx.stroke();
          cCtx.strokeStyle = '#fb923c'; cCtx.lineWidth = 6;
          cCtx.beginPath(); cCtx.arc(half, half, size * 0.43, 0, Math.PI * 2); cCtx.stroke();
          // Octagonal brushed steel inner platform
          cCtx.beginPath(); bCtx.beginPath(); rCtx.beginPath();
          for (var ao = 0; ao <= 8; ao++) {
            var aa = (ao / 8) * Math.PI * 2 + Math.PI / 8;
            var ar = size * 0.37;
            var ax = half + Math.cos(aa) * ar, ay = half + Math.sin(aa) * ar;
            if (ao === 0) { cCtx.moveTo(ax, ay); bCtx.moveTo(ax, ay); rCtx.moveTo(ax, ay); }
            else { cCtx.lineTo(ax, ay); bCtx.lineTo(ax, ay); rCtx.lineTo(ax, ay); }
          }
          cCtx.closePath(); bCtx.closePath(); rCtx.closePath();
          cCtx.fillStyle = '#2d2d34'; cCtx.fill();
          bCtx.fillStyle = '#c0c0c0'; bCtx.fill();
          rCtx.fillStyle = '#7e7e7e'; rCtx.fill();
          cCtx.strokeStyle = '#b48332'; cCtx.lineWidth = 6; cCtx.stroke();
          // Radial forged grooves & brushed steel wear marks
          for (var rg = 0; rg < 16; rg++) {
            var raG = (rg / 16) * Math.PI * 2;
            cCtx.strokeStyle = rg % 2 === 0 ? '#1c1d22' : 'rgba(180,131,50,0.55)';
            cCtx.lineWidth = rg % 2 === 0 ? 4 : 2;
            cCtx.beginPath();
            cCtx.moveTo(half + Math.cos(raG) * 34, half + Math.sin(raG) * 34);
            cCtx.lineTo(half + Math.cos(raG) * (size * 0.36), half + Math.sin(raG) * (size * 0.36));
            cCtx.stroke();
          }
          // Hammer-scorch wear scuffs
          for (var scA = 0; scA < 28; scA++) {
            var sAng = texHash(scA, 2, 323) * Math.PI * 2;
            var sRad = 25 + texHash(scA, 4, 323) * (size * 0.30);
            softBlob(cCtx, half + Math.cos(sAng) * sRad, half + Math.sin(sAng) * sRad, 14, 'rgba(95,102,115,0.22)', 'rgba(0,0,0,0)');
          }
        } else if (kind === 'floor_ch2_steam') {
          // 4. 蒸氣管廊: Cold industrial riveted perforated iron armor plating + oil-slick roughness sheen (NO brown stone!)
          cCtx.fillStyle = '#252c35'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#909090'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#969696'; rCtx.fillRect(0, 0, size, size);
          var plateS = 64;
          for (var pyS = 0; pyS < size; pyS += plateS) {
            for (var pxS = 0; pxS < size; pxS += plateS) {
              var hp = texHash(pxS, pyS, 337);
              var gv = 42 + Math.round(hp * 16);
              cCtx.fillStyle = 'rgb(' + gv + ',' + (gv + 6) + ',' + (gv + 14) + ')';
              cCtx.fillRect(pxS + 2, pyS + 2, plateS - 4, plateS - 4);
              bCtx.fillStyle = '#c8c8c8';
              bCtx.fillRect(pxS + 3, pyS + 3, plateS - 6, plateS - 6);
              // Corner rivets
              cCtx.fillStyle = '#7a8696';
              var rivs = [[8, 8], [plateS - 8, 8], [8, plateS - 8], [plateS - 8, plateS - 8]];
              for (var rv = 0; rv < 4; rv++) {
                cCtx.beginPath(); cCtx.arc(pxS + rivs[rv][0], pyS + rivs[rv][1], 2.6, 0, Math.PI * 2); cCtx.fill();
              }
              // Perforated diamond tread vents on alternating iron plates
              if (((pxS / plateS + pyS / plateS) & 1) === 0) {
                cCtx.fillStyle = '#141920';
                for (var hx = 18; hx <= plateS - 18; hx += 14) {
                  for (var hy = 18; hy <= plateS - 18; hy += 14) {
                    cCtx.beginPath(); cCtx.arc(pxS + hx, pyS + hy, 3.0, 0, Math.PI * 2); cCtx.fill();
                  }
                }
              }
            }
          }
          // Subtle oil slicks (dark shiny low-roughness patches) + brass steam pipe conduit inlay
          for (var ol = 0; ol < 9; ol++) {
            var ox = texHash(ol, 1, 349) * size, oy = texHash(ol, 2, 349) * size;
            softBlob(cCtx, ox, oy, 34, 'rgba(18,24,34,0.45)', 'rgba(18,24,34,0)');
            softBlob(rCtx, ox, oy, 34, 'rgba(42,42,42,0.85)', 'rgba(150,150,150,0)');
          }
          cCtx.strokeStyle = '#a47e3b'; cCtx.lineWidth = 8;
          cCtx.strokeRect(size * 0.16, size * 0.16, size * 0.68, size * 0.68);
        } else if (kind === 'floor_ch2_foundry') {
          // 5. 爐心精煉台: Deep basalt concentric smelter rings + radial glowing molten slag channels into central sunken grate!
          cCtx.fillStyle = '#141216'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#555555'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#c4c4c4'; rCtx.fillRect(0, 0, size, size);
          var ringRadii = [size * 0.44, size * 0.34, size * 0.24, size * 0.14];
          for (var rr = 0; rr < ringRadii.length; rr++) {
            cCtx.strokeStyle = rr % 2 === 0 ? '#2b252c' : '#3a2b25';
            cCtx.lineWidth = 22;
            cCtx.beginPath(); cCtx.arc(half, half, ringRadii[rr], 0, Math.PI * 2); cCtx.stroke();
            cCtx.strokeStyle = '#7c5d2c'; cCtx.lineWidth = 3;
            cCtx.beginPath(); cCtx.arc(half, half, ringRadii[rr] + 10, 0, Math.PI * 2); cCtx.stroke();
          }
          // 8 Radial glowing molten slag channels pouring inward
          for (var scF = 0; scF < 8; scF++) {
            var faF = (scF / 8) * Math.PI * 2;
            cCtx.strokeStyle = '#ea580c'; cCtx.lineWidth = 9;
            cCtx.beginPath();
            cCtx.moveTo(half + Math.cos(faF) * 26, half + Math.sin(faF) * 26);
            cCtx.lineTo(half + Math.cos(faF) * (size * 0.47), half + Math.sin(faF) * (size * 0.47));
            cCtx.stroke();
            cCtx.strokeStyle = '#fde047'; cCtx.lineWidth = 3;
            cCtx.stroke();
          }
          // Central sunken glowing smelting grate
          softBlob(cCtx, half, half, 56, 'rgba(255,140,26,0.92)', 'rgba(234,88,12,0)');
          cCtx.strokeStyle = '#1f1c22'; cCtx.lineWidth = 5;
          for (var cgF = -42; cgF <= 42; cgF += 14) {
            cCtx.beginPath(); cCtx.moveTo(half + cgF, half - 42); cCtx.lineTo(half + cgF, half + 42); cCtx.stroke();
            cCtx.beginPath(); cCtx.moveTo(half - 42, half + cgF); cCtx.lineTo(half + 42, half + cgF); cCtx.stroke();
          }
        } else if (kind === 'floor_ch2_boss') {
          // 6. 熔核鍛造大殿: Wide octagonal dark-bronze inlaid obsidian throne floor + central giant forged gear & molten core crest!
          cCtx.fillStyle = '#141117'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#383838'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#b8b8b8'; rCtx.fillRect(0, 0, size, size);
          // Concentric cut obsidian radial slabs
          for (var seg = 0; seg < 16; seg++) {
            var a0 = (seg / 16) * Math.PI * 2;
            var a1 = ((seg + 1) / 16) * Math.PI * 2;
            cCtx.fillStyle = seg % 2 === 0 ? '#1d1922' : '#241e27';
            cCtx.beginPath();
            cCtx.moveTo(half, half);
            cCtx.arc(half, half, size * 0.48, a0, a1);
            cCtx.closePath();
            cCtx.fill();
            cCtx.strokeStyle = '#100d12'; cCtx.lineWidth = 3; cCtx.stroke();
          }
          // Octagonal dark-bronze frame + giant central forged gear emblem
          cCtx.strokeStyle = '#b48332'; cCtx.lineWidth = 10;
          cCtx.beginPath();
          for (var ob = 0; ob <= 8; ob++) {
            var oab = (ob / 8) * Math.PI * 2 + Math.PI / 8;
            var orb = size * 0.42;
            if (ob === 0) cCtx.moveTo(half + Math.cos(oab) * orb, half + Math.sin(oab) * orb);
            else cCtx.lineTo(half + Math.cos(oab) * orb, half + Math.sin(oab) * orb);
          }
          cCtx.stroke();
          // Central giant gear teeth + glowing magma core emblem
          cCtx.strokeStyle = '#c8943c'; cCtx.lineWidth = 8;
          cCtx.beginPath(); cCtx.arc(half, half, size * 0.21, 0, Math.PI * 2); cCtx.stroke();
          cCtx.fillStyle = '#b48332';
          for (var gt = 0; gt < 12; gt++) {
            var gta = (gt / 12) * Math.PI * 2;
            cCtx.save();
            cCtx.translate(half + Math.cos(gta) * (size * 0.235), half + Math.sin(gta) * (size * 0.235));
            cCtx.rotate(gta);
            cCtx.fillRect(-7, -9, 14, 18);
            cCtx.restore();
          }
          softBlob(cCtx, half, half, size * 0.16, 'rgba(255,95,20,0.48)', 'rgba(255,95,20,0)');
          cCtx.strokeStyle = 'rgba(251,146,60,0.62)'; cCtx.lineWidth = 4;
          for (var brB = 0; brB < 8; brB++) {
            var baB = (brB / 8) * Math.PI * 2;
            cCtx.beginPath();
            cCtx.moveTo(half + Math.cos(baB) * (size * 0.25), half + Math.sin(baB) * (size * 0.25));
            cCtx.lineTo(half + Math.cos(baB) * (size * 0.42), half + Math.sin(baB) * (size * 0.42));
            cCtx.stroke();
          }
        } else if (kind === 'floor_ch2_camp') {
          // 7. 淬火冷泉站: Cool slate-iron quenched flagstones with cerulean water sheen (strong cool contrast vs molten rooms!)
          cCtx.fillStyle = '#141c24'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#363636'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#9e9e9e'; rCtx.fillRect(0, 0, size, size);
          for (var cyC = 0; cyC < size; cyC += 44) {
            for (var cxC = 0; cxC < size; cxC += 44) {
              var hc = texHash(cxC, cyC, 367);
              var sl = 30 + Math.round(hc * 16);
              cCtx.fillStyle = 'rgb(' + sl + ',' + (sl + 10) + ',' + (sl + 20) + ')';
              cCtx.fillRect(cxC + 3, cyC + 3, 38, 38);
              bCtx.fillStyle = 'rgb(' + (145 + Math.round(hc * 45)) + ',' + (145 + Math.round(hc * 45)) + ',' + (145 + Math.round(hc * 45)) + ')';
              bCtx.fillRect(cxC + 3, cyC + 3, 38, 38);
            }
          }
          softBlob(cCtx, half, half, size * 0.30, 'rgba(56,189,248,0.28)', 'rgba(56,189,248,0)');
          cCtx.strokeStyle = '#38bdf8'; cCtx.lineWidth = 4;
          cCtx.beginPath(); cCtx.arc(half, half, size * 0.28, 0, Math.PI * 2); cCtx.stroke();
        } else if (kind === 'floor_ch2_merchant') {
          // 8. 鍛造行商營位: Warm compacted dark iron-cobble plaza with bronze wagon-wheel tracks
          cCtx.fillStyle = '#1d1715'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#404040'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#d4d4d4'; rCtx.fillRect(0, 0, size, size);
          for (var mcY = 0; mcY < size; mcY += 34) {
            var mOff = ((mcY / 34) & 1) * 20;
            for (var mcX = -20; mcX < size + 20; mcX += 40) {
              var hm = texHash(mcX, mcY, 379);
              var mv = 36 + Math.round(hm * 18);
              cCtx.fillStyle = 'rgb(' + (mv + 8) + ',' + mv + ',' + (mv - 3) + ')';
              cCtx.fillRect(mcX + mOff + 2, mcY + 2, 36, 30);
            }
          }
          cCtx.strokeStyle = 'rgba(180,131,50,0.52)'; cCtx.lineWidth = 7;
          cCtx.beginPath(); cCtx.moveTo(size * 0.36, 0); cCtx.lineTo(size * 0.36, size); cCtx.stroke();
          cCtx.beginPath(); cCtx.moveTo(size * 0.64, 0); cCtx.lineTo(size * 0.64, size); cCtx.stroke();
        } else {
          // 9. 鍛造秘碑 (floor_ch2_event): Concentric ceremonial obsidian altar flagstones + molten-gold rune circles
          cCtx.fillStyle = '#151018'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#3c3c3c'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#c8c8c8'; rCtx.fillRect(0, 0, size, size);
          for (var er = 4; er >= 1; er--) {
            cCtx.fillStyle = er % 2 === 0 ? '#1f1824' : '#281f2e';
            cCtx.beginPath(); cCtx.arc(half, half, size * 0.11 * er, 0, Math.PI * 2); cCtx.fill();
            cCtx.strokeStyle = '#b48332'; cCtx.lineWidth = 3; cCtx.stroke();
          }
          cCtx.strokeStyle = 'rgba(251,146,60,0.55)'; cCtx.lineWidth = 2.5;
          for (var es = 0; es < 12; es++) {
            var ea = (es / 12) * Math.PI * 2;
            cCtx.beginPath();
            cCtx.moveTo(half + Math.cos(ea) * 30, half + Math.sin(ea) * 30);
            cCtx.lineTo(half + Math.cos(ea) * (size * 0.44), half + Math.sin(ea) * (size * 0.44));
            cCtx.stroke();
          }
        }
      } else if (kind === 'ch3_obsidian_rock') {
        // Phase 4B.3 Style B Micro-Surface 1: Deep Obsidian Star-Rock (fine crystalline mineral veins + matte/semi-gloss mottling!)
        cCtx.fillStyle = '#111624'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#7c7c7c'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#888888'; rCtx.fillRect(0, 0, size, size);
        for (var obm = 0; obm < 54; obm++) {
          var oxm = texHash(obm, 1, 701) * size, oym = texHash(obm, 2, 701) * size;
          var orm = 12 + texHash(obm, 3, 701) * 28;
          softBlob(cCtx, oxm, oym, orm, obm % 2 === 0 ? 'rgba(28,36,56,0.44)' : 'rgba(9,12,20,0.48)', 'rgba(0,0,0,0)');
          softBlob(rCtx, oxm, oym, orm * 0.9, obm % 2 === 0 ? 'rgba(65,65,65,0.45)' : 'rgba(175,175,175,0.40)', 'rgba(128,128,128,0)');
          softBlob(bCtx, oxm, oym, orm * 0.7, obm % 2 === 0 ? 'rgba(195,195,195,0.28)' : 'rgba(42,42,42,0.32)', 'rgba(128,128,128,0)');
        }
        // Subtle hairline mineral fractures & dark crevices
        for (var obv = 0; obv < 22; obv++) {
          var vx0 = texHash(obv, 4, 709) * size, vy0 = texHash(obv, 5, 709) * size;
          var vx1 = vx0 + (texHash(obv, 6, 709) - 0.5) * 90, vy1 = vy0 + (texHash(obv, 7, 709) - 0.5) * 90;
          cCtx.strokeStyle = obv % 4 === 0 ? 'rgba(108,124,255,0.16)' : 'rgba(6,8,15,0.62)';
          cCtx.lineWidth = obv % 4 === 0 ? 1.1 : 1.6;
          cCtx.beginPath(); cCtx.moveTo(vx0, vy0); cCtx.lineTo(vx1, vy1); cCtx.stroke();
          bCtx.strokeStyle = '#1a1a1a'; bCtx.lineWidth = 2.0;
          bCtx.beginPath(); bCtx.moveTo(vx0, vy0); bCtx.lineTo(vx1, vy1); bCtx.stroke();
          rCtx.strokeStyle = '#ececec'; rCtx.lineWidth = 1.8;
          rCtx.beginPath(); rCtx.moveTo(vx0, vy0); rCtx.lineTo(vx1, vy1); rCtx.stroke();
        }
        for (var obg = 0; obg < 420; obg++) {
          var gxO = texHash(obg, 1, 719) * size, gyO = texHash(obg, 2, 719) * size;
          cCtx.fillStyle = obg % 5 === 0 ? 'rgba(196,212,240,0.06)' : 'rgba(5,7,14,0.12)';
          cCtx.fillRect(gxO, gyO, 2, 2);
        }
      } else if (kind === 'ch3_brushed_silver') {
        // Phase 4B.3 Style B Micro-Surface 2: Brushed Cold Silver Platinum (directional hairline metal scratches + subtle beveled wear sheen!)
        cCtx.fillStyle = '#cfd9ec'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#808080'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#484848'; rCtx.fillRect(0, 0, size, size);
        for (var bs = 0; bs < 140; bs++) {
          var bsy = texHash(bs, 1, 733) * size;
          var bsx = texHash(bs, 2, 733) * size;
          var bsl = 50 + texHash(bs, 3, 733) * 140;
          var bright = (bs % 2 === 0);
          cCtx.fillStyle = bright ? 'rgba(244,248,255,0.12)' : 'rgba(148,164,192,0.11)';
          cCtx.fillRect(bsx, bsy, bsl, 1.4);
          bCtx.fillStyle = bright ? 'rgba(156,156,156,0.14)' : 'rgba(102,102,102,0.14)';
          bCtx.fillRect(bsx, bsy, bsl, 1.4);
          rCtx.fillStyle = bright ? 'rgba(28,28,28,0.34)' : 'rgba(115,115,115,0.28)';
          rCtx.fillRect(bsx, bsy, bsl, 1.4);
        }
        // Subtle seam grooves & edge polish
        cCtx.strokeStyle = 'rgba(248,252,255,0.30)'; cCtx.lineWidth = 2;
        cCtx.strokeRect(3, 3, size - 6, size - 6);
      } else if (kind === 'ch2_magma_core') {
        // Phase 4B.4 Ch2-5 Molten Reactor Core PBR: High-contrast charred black volcanic basalt crust plates split by glowing golden-orange branching magma fissures!
        cCtx.fillStyle = '#0d0605'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#d4d4d4'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#e4e4e4'; rCtx.fillRect(0, 0, size, size);
        // Dark charred volcanic crust plates (kept deeply dark so glowing fissures pop starkly under ACES tone mapping!)
        for (var mcp = 0; mcp < 46; mcp++) {
          var mpx = texHash(mcp, 1, 811) * size, mpy = texHash(mcp, 2, 811) * size;
          var mpr = 18 + texHash(mcp, 3, 811) * 38;
          softBlob(cCtx, mpx, mpy, mpr, mcp % 2 === 0 ? 'rgba(26,12,10,0.82)' : 'rgba(8,4,4,0.88)', 'rgba(0,0,0,0)');
          softBlob(bCtx, mpx, mpy, mpr, 'rgba(235,235,235,0.48)', 'rgba(128,128,128,0)');
        }
        // Crisp branching incandescent molten lava veins cutting between dark crust plates
        var veinSeeds = [];
        for (var vsi = 0; vsi < 13; vsi++) {
          veinSeeds.push([texHash(vsi, 4, 823) * size, texHash(vsi, 5, 823) * size]);
        }
        for (var vi0 = 0; vi0 < veinSeeds.length; vi0++) {
          var va = veinSeeds[vi0];
          for (var vi1 = vi0 + 1; vi1 < veinSeeds.length; vi1++) {
            var vb = veinSeeds[vi1];
            var vd = Math.hypot(vb[0] - va[0], vb[1] - va[1]);
            if (vd < 104) {
              var mx = (va[0] + vb[0]) * 0.5 + (texHash(vi0, vi1, 829) - 0.5) * 28;
              var my = (va[1] + vb[1]) * 0.5 + (texHash(vi1, vi0, 829) - 0.5) * 28;
              // Fiery orange fissure rim
              cCtx.strokeStyle = 'rgba(240,62,10,0.90)'; cCtx.lineWidth = 6.2; cCtx.lineCap = 'round';
              cCtx.beginPath(); cCtx.moveTo(va[0], va[1]); cCtx.quadraticCurveTo(mx, my, vb[0], vb[1]); cCtx.stroke();
              // Bright amber-gold molten channel
              cCtx.strokeStyle = 'rgba(255,184,28,0.96)'; cCtx.lineWidth = 2.6;
              cCtx.beginPath(); cCtx.moveTo(va[0], va[1]); cCtx.quadraticCurveTo(mx, my, vb[0], vb[1]); cCtx.stroke();
              // White-gold hairline inner filament
              cCtx.strokeStyle = 'rgba(255,244,196,0.94)'; cCtx.lineWidth = 1.0;
              cCtx.beginPath(); cCtx.moveTo(va[0], va[1]); cCtx.quadraticCurveTo(mx, my, vb[0], vb[1]); cCtx.stroke();
              // Deep recessed crack in bump & glossy molten seam in roughness
              bCtx.strokeStyle = '#121212'; bCtx.lineWidth = 5.5;
              bCtx.beginPath(); bCtx.moveTo(va[0], va[1]); bCtx.quadraticCurveTo(mx, my, vb[0], vb[1]); bCtx.stroke();
              rCtx.strokeStyle = '#1e1e1e'; rCtx.lineWidth = 6.0;
              rCtx.beginPath(); rCtx.moveTo(va[0], va[1]); rCtx.quadraticCurveTo(mx, my, vb[0], vb[1]); rCtx.stroke();
            }
          }
          softBlob(cCtx, va[0], va[1], 10, 'rgba(255,210,80,0.82)', 'rgba(240,62,10,0)');
        }
      } else if (kind === 'ch1_woven_carpet') {
        // Phase 4B.4 Ch1-5 Shop Woven Crimson & Antique-Gold Merchant Carpet PBR!
        cCtx.fillStyle = '#5e1118'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#808080'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#dcdcdc'; rCtx.fillRect(0, 0, size, size);
        // Fine woven warp & weft fabric threads
        for (var wt = 0; wt < size; wt += 4) {
          cCtx.fillStyle = (wt % 8 === 0) ? 'rgba(130,24,32,0.28)' : 'rgba(52,8,12,0.26)';
          cCtx.fillRect(0, wt, size, 2);
          cCtx.fillRect(wt, 0, 2, size);
          bCtx.fillStyle = (wt % 8 === 0) ? '#989898' : '#686868';
          bCtx.fillRect(0, wt, size, 1.5);
        }
        // Double antique-gold woven borders & corner accents
        cCtx.strokeStyle = '#d9a441'; cCtx.lineWidth = 10; cCtx.strokeRect(14, 14, size - 28, size - 28);
        cCtx.strokeStyle = '#f5d27a'; cCtx.lineWidth = 3; cCtx.strokeRect(26, 26, size - 52, size - 52);
        cCtx.strokeStyle = '#c48f32'; cCtx.lineWidth = 4; cCtx.strokeRect(38, 38, size - 76, size - 76);
        // Woven diamond geometric runner pattern & central gold medallion
        var halfS = size * 0.5;
        cCtx.strokeStyle = 'rgba(235,186,84,0.85)'; cCtx.lineWidth = 4;
        cCtx.beginPath();
        cCtx.moveTo(halfS, 48); cCtx.lineTo(size - 48, halfS); cCtx.lineTo(halfS, size - 48); cCtx.lineTo(48, halfS);
        cCtx.closePath(); cCtx.stroke();
        cCtx.fillStyle = 'rgba(128,22,30,0.75)'; cCtx.fill();
        cCtx.strokeStyle = '#f6d884'; cCtx.lineWidth = 3;
        cCtx.beginPath();
        cCtx.moveTo(halfS, 80); cCtx.lineTo(size - 80, halfS); cCtx.lineTo(halfS, size - 80); cCtx.lineTo(80, halfS);
        cCtx.closePath(); cCtx.stroke();
        // Repeating gold border diamond pips
        cCtx.fillStyle = '#efc666';
        for (var dp = 42; dp <= size - 42; dp += 24) {
          cCtx.fillRect(dp - 3, 17, 6, 6);
          cCtx.fillRect(dp - 3, size - 23, 6, 6);
          cCtx.fillRect(17, dp - 3, 6, 6);
          cCtx.fillRect(size - 23, dp - 3, 6, 6);
        }
        rCtx.strokeStyle = '#707070'; rCtx.lineWidth = 12; rCtx.strokeRect(14, 14, size - 28, size - 28);
      } else if (isCh3Floor) {
        // ==================== PHASE 4B.3 STYLE B: 9 DISTINCT DEEP-OBSIDIAN + INCISED COLD-SILVER GROOVE CH3 PBR FLOORS ====================
        function strokeIncisedGroove(x1, y1, x2, y2, w, glowAlpha) {
          var ww = Math.max(1.2, w * 0.70); // ~30% slimmer than flat v0.4.7 stripes!
          bCtx.strokeStyle = '#161616'; bCtx.lineWidth = ww + 2.2;
          bCtx.beginPath(); bCtx.moveTo(x1, y1); bCtx.lineTo(x2, y2); bCtx.stroke();
          rCtx.strokeStyle = '#262626'; rCtx.lineWidth = ww + 1.0;
          rCtx.beginPath(); rCtx.moveTo(x1, y1); rCtx.lineTo(x2, y2); rCtx.stroke();
          cCtx.strokeStyle = '#090c16'; cCtx.lineWidth = ww + 1.6;
          cCtx.beginPath(); cCtx.moveTo(x1, y1); cCtx.lineTo(x2, y2); cCtx.stroke();
          cCtx.strokeStyle = 'rgba(188,204,232,0.72)'; cCtx.lineWidth = ww;
          cCtx.beginPath(); cCtx.moveTo(x1, y1); cCtx.lineTo(x2, y2); cCtx.stroke();
          if (glowAlpha > 0) {
            cCtx.strokeStyle = 'rgba(108,124,255,' + glowAlpha.toFixed(2) + ')'; cCtx.lineWidth = Math.max(0.9, ww * 0.45);
            cCtx.beginPath(); cCtx.moveTo(x1, y1); cCtx.lineTo(x2, y2); cCtx.stroke();
          }
        }
        function arcIncisedGroove(cxA, cyA, radA, w, glowAlpha) {
          var ww = Math.max(1.3, w * 0.70);
          bCtx.strokeStyle = '#161616'; bCtx.lineWidth = ww + 2.4;
          bCtx.beginPath(); bCtx.arc(cxA, cyA, radA, 0, Math.PI * 2); bCtx.stroke();
          rCtx.strokeStyle = '#242424'; rCtx.lineWidth = ww + 1.2;
          rCtx.beginPath(); rCtx.arc(cxA, cyA, radA, 0, Math.PI * 2); rCtx.stroke();
          cCtx.strokeStyle = '#080b14'; cCtx.lineWidth = ww + 1.8;
          cCtx.beginPath(); cCtx.arc(cxA, cyA, radA, 0, Math.PI * 2); cCtx.stroke();
          cCtx.strokeStyle = 'rgba(196,212,238,0.76)'; cCtx.lineWidth = ww;
          cCtx.beginPath(); cCtx.arc(cxA, cyA, radA, 0, Math.PI * 2); cCtx.stroke();
          if (glowAlpha > 0) {
            cCtx.strokeStyle = 'rgba(108,124,255,' + glowAlpha.toFixed(2) + ')'; cCtx.lineWidth = Math.max(0.9, ww * 0.45);
            cCtx.beginPath(); cCtx.arc(cxA, cyA, radA, 0, Math.PI * 2); cCtx.stroke();
          }
        }
        if (kind === 'floor_ch3_vestibule') {
          // 1. 星紋前廳: Deep obsidian astrolabe flagstones + recessed cold-silver constellation grooves
          cCtx.fillStyle = '#0c101b'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#363636'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#929292'; rCtx.fillRect(0, 0, size, size);
          for (var vy = 0; vy < size; vy += 48) {
            var vOff = ((vy / 48) & 1) * 24;
            for (var vx = -24; vx < size + 24; vx += 48) {
              var hv = texHash(vx, vy, 501);
              var vv = 18 + Math.round(hv * 13);
              cCtx.fillStyle = 'rgb(' + vv + ',' + (vv + 3) + ',' + (vv + 13) + ')';
              cCtx.fillRect(vx + vOff + 2, vy + 2, 44, 44);
              bCtx.fillStyle = 'rgb(' + (152 + Math.round(hv * 42)) + ',' + (152 + Math.round(hv * 42)) + ',' + (152 + Math.round(hv * 42)) + ')';
              bCtx.fillRect(vx + vOff + 2, vy + 2, 44, 44);
              rCtx.fillStyle = 'rgb(' + (115 + Math.round(hv * 50)) + ',' + (115 + Math.round(hv * 50)) + ',' + (115 + Math.round(hv * 50)) + ')';
              rCtx.fillRect(vx + vOff + 2, vy + 2, 44, 44);
            }
          }
          arcIncisedGroove(half, half, size * 0.36, 2.8, 0.44);
          arcIncisedGroove(half, half, size * 0.21, 2.2, 0.35);
          for (var vs = 0; vs < 8; vs++) {
            var va = (vs / 8) * Math.PI * 2;
            strokeIncisedGroove(half + Math.cos(va) * size * 0.21, half + Math.sin(va) * size * 0.21, half + Math.cos(va) * size * 0.44, half + Math.sin(va) * size * 0.44, 2.2, 0.38);
            softBlob(cCtx, half + Math.cos(va) * size * 0.36, half + Math.sin(va) * size * 0.36, 10, 'rgba(108,124,255,0.42)', 'rgba(108,124,255,0)');
          }
        } else if (kind === 'floor_ch3_rift_bridge') {
          // 2. 裂隙斷橋: Pure pitch-deep cosmic nebula starfield (ZERO vertical straight-bridge stripes!)
          cCtx.fillStyle = '#060914'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#242424'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#606060'; rCtx.fillRect(0, 0, size, size);
          for (var nb = 0; nb < 18; nb++) {
            var nbx = texHash(nb, 1, 511) * size, nby = texHash(nb, 2, 511) * size;
            softBlob(cCtx, nbx, nby, 42 + (nb % 4) * 18, nb % 2 === 0 ? 'rgba(79,70,229,0.22)' : 'rgba(124,58,237,0.18)', 'rgba(0,0,0,0)');
          }
          for (var stN = 0; stN < 140; stN++) {
            var stxN = texHash(stN, 4, 517) * size, styN = texHash(stN, 5, 517) * size;
            var strN = 0.8 + texHash(stN, 6, 517) * 1.5;
            cCtx.fillStyle = stN % 4 === 0 ? 'rgba(232,242,255,0.85)' : 'rgba(148,163,255,0.52)';
            cCtx.fillRect(stxN, styN, strN, strN);
          }
        } else if (kind === 'floor_ch3_obelisk_court') {
          // 3. 方尖碑庭: Deep obsidian-indigo octagonal flagstones + crisp incised cold-silver geometric star seal
          cCtx.fillStyle = '#0c101c'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#3c3c3c'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#888888'; rCtx.fillRect(0, 0, size, size);
          var octStep = 64;
          for (var oy = 0; oy < size; oy += octStep) {
            for (var ox = 0; ox < size; ox += octStep) {
              var ho = texHash(ox, oy, 523);
              var ov = 18 + Math.round(ho * 13);
              cCtx.fillStyle = 'rgb(' + ov + ',' + (ov + 4) + ',' + (ov + 14) + ')';
              cCtx.beginPath();
              cCtx.moveTo(ox + 14, oy + 4); cCtx.lineTo(ox + 50, oy + 4); cCtx.lineTo(ox + 60, oy + 14);
              cCtx.lineTo(ox + 60, oy + 50); cCtx.lineTo(ox + 50, oy + 60); cCtx.lineTo(ox + 14, oy + 60);
              cCtx.lineTo(ox + 4, oy + 50); cCtx.lineTo(ox + 4, oy + 14); cCtx.closePath();
              cCtx.fill();
              cCtx.strokeStyle = 'rgba(182,198,228,0.22)'; cCtx.lineWidth = 1.2; cCtx.stroke();
              bCtx.fillStyle = '#a8a8a8'; bCtx.fillRect(ox + 8, oy + 8, 48, 48);
            }
          }
          strokeIncisedGroove(half - 110, half - 110, half + 110, half - 110, 2.6, 0.36);
          strokeIncisedGroove(half + 110, half - 110, half + 110, half + 110, 2.6, 0.36);
          strokeIncisedGroove(half + 110, half + 110, half - 110, half + 110, 2.6, 0.36);
          strokeIncisedGroove(half - 110, half + 110, half - 110, half - 110, 2.6, 0.36);
          arcIncisedGroove(half, half, 155, 2.2, 0.42);
        } else if (kind === 'floor_ch3_orrery') {
          // 4. 星象儀廳: Polished deep obsidian observatory dial + razor-crisp incised brushed cold-silver orbital grooves & degree ticks
          cCtx.fillStyle = '#0b0f1b'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#383838'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#6c6c6c'; rCtx.fillRect(0, 0, size, size);
          var orbRs = [0.43, 0.34, 0.25, 0.16, 0.08];
          for (var oi = 0; oi < orbRs.length; oi++) {
            cCtx.fillStyle = oi % 2 === 0 ? '#111626' : '#161d31';
            cCtx.beginPath(); cCtx.arc(half, half, size * orbRs[oi], 0, Math.PI * 2); cCtx.fill();
            arcIncisedGroove(half, half, size * orbRs[oi], oi === 0 ? 3.8 : 2.4, oi % 2 === 0 ? 0.30 : 0.55);
          }
          for (var dg = 0; dg < 24; dg++) {
            var da = (dg / 24) * Math.PI * 2;
            strokeIncisedGroove(half + Math.cos(da) * size * 0.34, half + Math.sin(da) * size * 0.34, half + Math.cos(da) * size * 0.43, half + Math.sin(da) * size * 0.43, 1.8, 0.25);
          }
        } else if (kind === 'floor_ch3_void_spire') {
          // 5. 虛空尖塔台: Dark obsidian astral steel deck + 8 slimmer recessed indigo-silver radial channels
          cCtx.fillStyle = '#0d111e'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#484848'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#767676'; rCtx.fillRect(0, 0, size, size);
          for (var ch8 = 0; ch8 < 8; ch8++) {
            var a8 = (ch8 / 8) * Math.PI * 2;
            strokeIncisedGroove(half + Math.cos(a8) * 52, half + Math.sin(a8) * 52, half + Math.cos(a8) * (size * 0.46), half + Math.sin(a8) * (size * 0.46), ch8 % 2 === 0 ? 4.4 : 2.6, ch8 % 2 === 0 ? 0.62 : 0.32);
          }
          cCtx.fillStyle = '#141a2c';
          cCtx.beginPath(); cCtx.arc(half, half, 62, 0, Math.PI * 2); cCtx.fill();
          arcIncisedGroove(half, half, 62, 3.6, 0.48);
        } else if (kind === 'floor_ch3_merchant') {
          // 6. 星界浮空商車: Deep obsidian bazaar flagstones + indigo-silver trimmed celestial runner
          cCtx.fillStyle = '#0f1320'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#424242'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#929292'; rCtx.fillRect(0, 0, size, size);
          for (var my3 = 0; my3 < size; my3 += 40) {
            for (var mx3 = 0; mx3 < size; mx3 += 40) {
              var hm3 = texHash(mx3, my3, 557);
              var mv3 = 19 + Math.round(hm3 * 13);
              cCtx.fillStyle = 'rgb(' + mv3 + ',' + (mv3 + 4) + ',' + (mv3 + 14) + ')';
              cCtx.fillRect(mx3 + 2, my3 + 2, 36, 36);
            }
          }
          cCtx.fillStyle = '#171d3a'; cCtx.fillRect(size * 0.34, size * 0.14, size * 0.32, size * 0.72);
          strokeIncisedGroove(size * 0.34, size * 0.14, size * 0.66, size * 0.14, 3.2, 0.42);
          strokeIncisedGroove(size * 0.34, size * 0.86, size * 0.66, size * 0.86, 3.2, 0.42);
          strokeIncisedGroove(size * 0.34, size * 0.14, size * 0.34, size * 0.86, 3.2, 0.42);
          strokeIncisedGroove(size * 0.66, size * 0.14, size * 0.66, size * 0.86, 3.2, 0.42);
        } else if (kind === 'floor_ch3_sanctum') {
          // 7. 星輝冥想聖壇: Deep obsidian concentric pavers + cold-silver sanctuary rings & pale starlight well glow
          cCtx.fillStyle = '#0d111e'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#3c3c3c'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#848484'; rCtx.fillRect(0, 0, size, size);
          for (var sr3 = 4; sr3 >= 1; sr3--) {
            cCtx.fillStyle = sr3 % 2 === 0 ? '#141a2b' : '#192136';
            cCtx.beginPath(); cCtx.arc(half, half, size * 0.11 * sr3, 0, Math.PI * 2); cCtx.fill();
            arcIncisedGroove(half, half, size * 0.11 * sr3, 2.2, 0.36);
          }
          softBlob(cCtx, half, half, size * 0.28, 'rgba(130,158,255,0.34)', 'rgba(130,158,255,0)');
          arcIncisedGroove(half, half, size * 0.22, 3.2, 0.56);
        } else if (kind === 'floor_ch3_astrolabe') {
          // 8. 命運星盤古碑 (Crescent Mirror Sanctuary Floor): Deep obsidian floor + delicate cold-silver crescent & zodiac compass grooves
          cCtx.fillStyle = '#0b0f1b'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#3c3c3c'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#787878'; rCtx.fillRect(0, 0, size, size);
          for (var ar3 = 4; ar3 >= 1; ar3--) {
            cCtx.fillStyle = ar3 % 2 === 0 ? '#121828' : '#182036';
            cCtx.beginPath(); cCtx.arc(half, half, size * 0.11 * ar3, 0, Math.PI * 2); cCtx.fill();
            arcIncisedGroove(half, half, size * 0.11 * ar3, ar3 === 2 ? 2.8 : 2.0, ar3 === 2 ? 0.52 : 0.28);
          }
          for (var zs = 0; zs < 12; zs++) {
            var za = (zs / 12) * Math.PI * 2;
            strokeIncisedGroove(half + Math.cos(za) * 34, half + Math.sin(za) * 34, half + Math.cos(za) * (size * 0.44), half + Math.sin(za) * (size * 0.44), 1.8, 0.36);
          }
        } else {
          // 9. 虛空織命聖殿 (floor_ch3_boss): Colossal deep-obsidian star-dial + incised brushed cold-silver rings & astral indigo grooves
          cCtx.fillStyle = '#0a0e19'; cCtx.fillRect(0, 0, size, size);
          bCtx.fillStyle = '#363636'; bCtx.fillRect(0, 0, size, size);
          rCtx.fillStyle = '#626262'; rCtx.fillRect(0, 0, size, size);
          var bRings3 = [0.46, 0.36, 0.24, 0.12];
          for (var br3 = 0; br3 < bRings3.length; br3++) {
            cCtx.fillStyle = br3 % 2 === 0 ? '#111728' : '#172036';
            cCtx.beginPath(); cCtx.arc(half, half, size * bRings3[br3], 0, Math.PI * 2); cCtx.fill();
            arcIncisedGroove(half, half, size * bRings3[br3], br3 === 0 ? 4.2 : 2.6, br3 % 2 === 0 ? 0.34 : 0.56);
          }
          for (var sp3 = 0; sp3 < 16; sp3++) {
            var sa3 = (sp3 / 16) * Math.PI * 2;
            strokeIncisedGroove(half + Math.cos(sa3) * size * 0.12, half + Math.sin(sa3) * size * 0.12, half + Math.cos(sa3) * size * 0.46, half + Math.sin(sa3) * size * 0.46, sp3 % 2 === 0 ? 2.4 : 1.6, sp3 % 2 === 0 ? 0.36 : 0.48);
          }
          softBlob(cCtx, half, half, size * 0.18, 'rgba(108,124,255,0.28)', 'rgba(108,124,255,0)');
        }
        // Fine dark obsidian mineral grain across all Ch3 floors
        for (var fg3 = 0; fg3 < 460; fg3++) {
          var fgx = texHash(fg3, 1, 587) * size, fgy = texHash(fg3, 2, 587) * size;
          cCtx.fillStyle = fg3 % 4 === 0 ? 'rgba(204,218,242,0.045)' : 'rgba(4,6,12,0.11)';
          cCtx.fillRect(fgx, fgy, 2, 2);
        }
      } else {
        // stone_warden
        cCtx.fillStyle = '#3b4946'; cCtx.fillRect(0, 0, size, size);
        bCtx.fillStyle = '#9c9c9c'; bCtx.fillRect(0, 0, size, size);
        rCtx.fillStyle = '#c8c8c8'; rCtx.fillRect(0, 0, size, size);
        for (var st2 = 0; st2 < 28; st2++) {
          var stx = texHash(st2, 2, 43) * size, sty = texHash(st2, 3, 43) * size;
          var str = 8 + texHash(st2, 4, 43) * 18;
          cCtx.fillStyle = st2 % 3 === 0 ? 'rgba(42,118,82,0.42)' : (st2 % 2 === 0 ? 'rgba(26,34,36,0.38)' : 'rgba(130,148,144,0.22)');
          cCtx.beginPath(); cCtx.arc(stx, sty, str, 0, Math.PI * 2); cCtx.fill();
          bCtx.fillStyle = st2 % 2 === 0 ? 'rgba(45,45,45,0.42)' : 'rgba(215,215,215,0.35)';
          bCtx.beginPath(); bCtx.arc(stx, sty, str * 0.75, 0, Math.PI * 2); bCtx.fill();
        }
        for (var cr = 0; cr < 7; cr++) {
          var x0c = texHash(cr, 1, 47) * size, y0c = texHash(cr, 2, 47) * size;
          var x1c = x0c + (texHash(cr, 3, 47) - 0.5) * 44, y1c = y0c + (texHash(cr, 4, 47) - 0.5) * 44;
          cCtx.strokeStyle = 'rgba(12,18,18,0.65)'; cCtx.lineWidth = 2;
          cCtx.beginPath(); cCtx.moveTo(x0c, y0c); cCtx.lineTo(x1c, y1c); cCtx.stroke();
          bCtx.strokeStyle = '#141414'; bCtx.lineWidth = 2.5;
          bCtx.beginPath(); bCtx.moveTo(x0c, y0c); bCtx.lineTo(x1c, y1c); bCtx.stroke();
          rCtx.strokeStyle = '#f8f8f8'; rCtx.lineWidth = 2.5;
          rCtx.beginPath(); rCtx.moveTo(x0c, y0c); rCtx.lineTo(x1c, y1c); rCtx.stroke();
        }
      }

      if (canvasSize >= 1024) {
        cCtx.setTransform(1, 0, 0, 1, 0, 0);
        bCtx.setTransform(1, 0, 0, 1, 0, 0);
        var seedK = kind.length * 13 + kind.charCodeAt(0) + kind.charCodeAt(kind.length - 1);
        for (var mg = 0; mg < 360; mg++) {
          var gx = Math.floor(texHash(mg, 1, seedK) * canvasSize);
          var gy = Math.floor(texHash(mg, 2, seedK) * canvasSize);
          var gw = 1 + (mg % 2);
          var bright = (mg % 3 === 0);
          cCtx.fillStyle = bright ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.042)';
          cCtx.fillRect(gx, gy, gw, gw);
          bCtx.fillStyle = bright ? 'rgba(235,235,235,0.08)' : 'rgba(25,25,25,0.08)';
          bCtx.fillRect(gx, gy, gw, gw);
        }
      }

      var rep = (isRadialArena || kind === 'ch2_magma_core' || kind === 'ch1_woven_carpet') ? 1.0 : (kind === 'floor_lobby_flagstone' || kind === 'lobby_stone' ? 2.4 : (kind === 'floor_moss_courtyard' || kind === 'ruins_moss_stone' ? 2.6 : (kind === 'floor_ancient_spring' ? 2.2 : 2.0)));
      return {
        colC: colC,
        bmpC: bmpC,
        rghC: rghC,
        rep: rep,
        isRadialArena: isRadialArena,
        isCoreHighRes: isCoreHighRes,
        canvasSize: canvasSize
      };
  }

  function getProceduralPBRSet(THREE, kind, tracker) {
    function makeTex(canvas, isColor, repX, repY, clampEdge, slotName, isCoreHighRes, canvasSize) {
      var tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.wrapT = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.encoding = isColor ? THREE.sRGBEncoding : THREE.LinearEncoding;
      tex.repeat.set(repX, repY);
      tex.anisotropy = Math.max(1, _targetAnisotropy);
      tex.userData = {
        pbrKind: kind,
        pbrSlot: slotName,
        pbrIsCore: !!isCoreHighRes,
        pbrSize: canvasSize
      };
      tex.needsUpdate = true;
      return tex;
    }

    function buildSet() {
      var res = buildProceduralPbrCanvases(kind, _targetPbrSize);
      return {
        map: makeTex(res.colC, true, res.rep, res.rep, res.isRadialArena, 'map', res.isCoreHighRes, res.canvasSize),
        bumpMap: makeTex(res.bmpC, false, res.rep, res.rep, res.isRadialArena, 'bumpMap', res.isCoreHighRes, res.canvasSize),
        roughnessMap: makeTex(res.rghC, false, res.rep, res.rep, res.isRadialArena, 'roughnessMap', res.isCoreHighRes, res.canvasSize)
      };
    }

    if (!tracker) return buildSet();
    var built = null;
    var mapTex = tracker.getSharedTex('pbr_' + kind + '_map', function () {
      built = buildSet();
      return built.map;
    });
    var bmpTex = tracker.getSharedTex('pbr_' + kind + '_bump', function () {
      if (!built) built = buildSet();
      return built.bumpMap;
    });
    var rghTex = tracker.getSharedTex('pbr_' + kind + '_rough', function () {
      if (!built) built = buildSet();
      return built.roughnessMap;
    });
    return { map: mapTex, bumpMap: bmpTex, roughnessMap: rghTex };
  }

  // Soft radial decal/halo CanvasTexture (scorch pit, warm campfire ground bounce, unlit brazier glow sprites)
  function getRadialGlowTex(THREE, kind, tracker) {
    function build() {
      var size = 128;
      var canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      var ctx = canvas.getContext('2d');
      var cx = size * 0.5;
      var g = ctx.createRadialGradient(cx, cx, 4, cx, cx, cx);
      if (kind === 'puddle_alpha') {
        // Solid black-backed grayscale radial mask for Three.js alphaMap (zero hard disc border!)
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, size, size);
        var pg = ctx.createRadialGradient(cx, cx, 4, cx, cx, cx * 0.94);
        pg.addColorStop(0.0, '#ffffff');
        pg.addColorStop(0.42, '#9a9a9a');
        pg.addColorStop(0.76, '#262626');
        pg.addColorStop(1.0, '#000000');
        ctx.fillStyle = pg;
        ctx.fillRect(0, 0, size, size);
        var pTex = new THREE.CanvasTexture(canvas);
        pTex.encoding = THREE.LinearEncoding;
        pTex.needsUpdate = true;
        return pTex;
      } else if (kind === 'scorch') {
        g.addColorStop(0.0, 'rgba(10,8,8,0.82)');
        g.addColorStop(0.45, 'rgba(20,14,12,0.58)');
        g.addColorStop(0.78, 'rgba(32,20,14,0.22)');
        g.addColorStop(1.0, 'rgba(0,0,0,0.0)');
      } else if (kind === 'moss_decal') {
        g.addColorStop(0.0, 'rgba(42,110,64,0.56)');
        g.addColorStop(0.55, 'rgba(30,84,52,0.32)');
        g.addColorStop(1.0, 'rgba(18,52,32,0.0)');
      } else {
        // soft_halo (tinted by material.color!)
        g.addColorStop(0.0, 'rgba(255,255,255,0.92)');
        g.addColorStop(0.35, 'rgba(255,255,255,0.44)');
        g.addColorStop(0.72, 'rgba(255,255,255,0.12)');
        g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      var tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      tex.needsUpdate = true;
      return tex;
    }
    return tracker ? tracker.getSharedTex('radial_' + kind, build) : build();
  }

  // ==================== PHASE 2.11 SHARED PROCEDURAL SOFT-EDGE VFX TEXTURE LIBRARY (OPTION A: ADDITIVE FAKE BLOOM) ====================
  var VFX_TEX_NAMES = [
    'vfx_soft_glow',
    'vfx_flame_tongue',
    'vfx_lava_crack',
    'vfx_star_decal',
    'vfx_vortex_nebula',
    'vfx_trail_grad',
    'vfx_impact_cross'
  ];

  function getSoftVfxTexture(THREE, kind, tracker) {
    function build() {
      var isDecal = (kind === 'vfx_lava_crack' || kind === 'vfx_star_decal' || kind === 'vfx_vortex_nebula' || kind === 'vfx_astrolabe_vortex');
      var w = (kind === 'vfx_trail_grad') ? 64 : (isDecal ? 256 : 128);
      var h = (kind === 'vfx_trail_grad') ? 128 : (isDecal ? 256 : 128);
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      var cx = w * 0.5;
      var cy = h * 0.5;

      if (kind === 'vfx_soft_glow') {
        // 1. Smooth radial falloff glow orb (Fake Bloom, sparks, magic aura)
        var g1 = ctx.createRadialGradient(cx, cy, 1, cx, cy, cx * 0.96);
        g1.addColorStop(0.0, 'rgba(255,255,255,1.0)');
        g1.addColorStop(0.18, 'rgba(255,255,255,0.82)');
        g1.addColorStop(0.42, 'rgba(255,255,255,0.36)');
        g1.addColorStop(0.72, 'rgba(255,255,255,0.09)');
        g1.addColorStop(1.0, 'rgba(255,255,255,0.0)');
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, w, h);
      } else if (kind === 'vfx_flame_tongue') {
        // 2. Soft multi-layered painterly flickering flame tongue (white-hot heart -> amber -> soft crimson wisps)
        var outerG = ctx.createRadialGradient(cx, h * 0.64, 4, cx, h * 0.58, w * 0.44);
        outerG.addColorStop(0.0, 'rgba(255,95,18,0.68)');
        outerG.addColorStop(0.55, 'rgba(230,45,10,0.32)');
        outerG.addColorStop(1.0, 'rgba(180,20,0,0.0)');
        ctx.fillStyle = outerG;
        ctx.fillRect(0, 0, w, h);

        // Organic curved teardrop flame body (painted via soft overlapping radial lobes along an S-spine)
        var spinePts = [
          { x: cx, y: h * 0.78, r: w * 0.27, col0: 'rgba(255,120,16,0.92)', col1: 'rgba(255,55,8,0.0)' },
          { x: cx - 3, y: h * 0.62, r: w * 0.24, col0: 'rgba(255,155,24,0.90)', col1: 'rgba(255,70,10,0.0)' },
          { x: cx + 4, y: h * 0.44, r: w * 0.19, col0: 'rgba(255,175,35,0.82)', col1: 'rgba(255,75,10,0.0)' },
          { x: cx - 2, y: h * 0.28, r: w * 0.13, col0: 'rgba(255,190,60,0.65)', col1: 'rgba(255,80,15,0.0)' },
          { x: cx + 2, y: h * 0.16, r: w * 0.08, col0: 'rgba(255,210,95,0.42)', col1: 'rgba(255,90,20,0.0)' }
        ];
        for (var fi = 0; fi < spinePts.length; fi++) {
          var sp = spinePts[fi];
          var fg = ctx.createRadialGradient(sp.x, sp.y, 1, sp.x, sp.y, sp.r);
          fg.addColorStop(0.0, sp.col0);
          fg.addColorStop(0.55, sp.col0.replace(/0\.\d+\)/, '0.45)'));
          fg.addColorStop(1.0, sp.col1);
          ctx.fillStyle = fg;
          ctx.beginPath(); ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2); ctx.fill();
        }
        // Incandescent white-yellow inner core
        var coreG = ctx.createRadialGradient(cx, h * 0.70, 1, cx, h * 0.68, w * 0.17);
        coreG.addColorStop(0.0, 'rgba(255,255,236,1.0)');
        coreG.addColorStop(0.45, 'rgba(255,236,150,0.85)');
        coreG.addColorStop(1.0, 'rgba(255,160,40,0.0)');
        ctx.fillStyle = coreG;
        ctx.beginPath(); ctx.arc(cx, h * 0.68, w * 0.17, 0, Math.PI * 2); ctx.fill();
      } else if (kind === 'vfx_lava_crack') {
        // 3. Organic tapered volcanic ground fissure decal: charred scorch bed + fissures tapering smoothly from wide molten core to hairline outer tips!
        var scorch = ctx.createRadialGradient(cx, cy, 8, cx, cy, cx * 0.96);
        scorch.addColorStop(0.0, 'rgba(18,5,2,0.92)');
        scorch.addColorStop(0.45, 'rgba(20,7,3,0.72)');
        scorch.addColorStop(0.76, 'rgba(16,6,3,0.34)');
        scorch.addColorStop(1.0, 'rgba(0,0,0,0.0)');
        ctx.fillStyle = scorch;
        ctx.fillRect(0, 0, w, h);

        // Soft warm magma heart glow (controlled so Additive flames above don't blow out!)
        var magCore = ctx.createRadialGradient(cx, cy, 2, cx, cy, cx * 0.38);
        magCore.addColorStop(0.0, 'rgba(255,236,170,0.88)');
        magCore.addColorStop(0.32, 'rgba(255,118,22,0.68)');
        magCore.addColorStop(0.72, 'rgba(190,34,6,0.28)');
        magCore.addColorStop(1.0, 'rgba(140,16,0,0.0)');
        ctx.fillStyle = magCore;
        ctx.beginPath(); ctx.arc(cx, cy, cx * 0.38, 0, Math.PI * 2); ctx.fill();

        // 9 deterministic tapered jagged radiating volcanic fissures (segment-by-segment tapering to razor tips!)
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (var ci = 0; ci < 9; ci++) {
          var baseA = (ci / 9) * Math.PI * 2 + (texHash(ci, 1, 611) - 0.5) * 0.28;
          var maxR = cx * (0.62 + texHash(ci, 2, 611) * 0.28);
          var pts = [{ x: cx, y: cy }];
          for (var seg = 1; seg <= 6; seg++) {
            var frac = seg / 6;
            var angJ = baseA + (texHash(ci * 7 + seg, 3, 611) - 0.5) * 0.30;
            pts.push({ x: cx + Math.cos(angJ) * maxR * frac, y: cy + Math.sin(angJ) * maxR * frac });
          }
          for (var s = 0; s < pts.length - 1; s++) {
            var taper = 1.0 - (s / (pts.length - 1)) * 0.80;
            var fade = 1.0 - (s / (pts.length - 1)) * 0.45;
            // Layer 1: Dark shattered rock trench
            ctx.strokeStyle = 'rgba(12,3,1,' + (0.88 * fade).toFixed(2) + ')';
            ctx.lineWidth = Math.max(1.8, 9.2 * taper);
            ctx.beginPath(); ctx.moveTo(pts[s].x, pts[s].y); ctx.lineTo(pts[s + 1].x, pts[s + 1].y); ctx.stroke();
            // Layer 2: Molten ember orange bleed
            ctx.strokeStyle = 'rgba(255,86,12,' + (0.90 * fade).toFixed(2) + ')';
            ctx.lineWidth = Math.max(1.0, 4.6 * taper);
            ctx.stroke();
            // Layer 3: Hairline incandescent yellow-white core
            ctx.strokeStyle = 'rgba(255,238,176,' + (0.95 * fade).toFixed(2) + ')';
            ctx.lineWidth = Math.max(0.5, 1.7 * taper);
            ctx.stroke();
          }
          // Tapered fine branch fracture
          var brStart = pts[2];
          var brAng = baseA + (ci % 2 === 0 ? 0.58 : -0.58);
          var brMid = { x: brStart.x + Math.cos(brAng) * 16, y: brStart.y + Math.sin(brAng) * 16 };
          var brEnd = { x: brMid.x + Math.cos(brAng + 0.25) * 15, y: brMid.y + Math.sin(brAng + 0.25) * 15 };
          ctx.strokeStyle = 'rgba(12,3,1,0.65)'; ctx.lineWidth = 4.2;
          ctx.beginPath(); ctx.moveTo(brStart.x, brStart.y); ctx.lineTo(brMid.x, brMid.y); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,98,16,0.74)'; ctx.lineWidth = 2.0;
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255,112,24,0.48)'; ctx.lineWidth = 1.0;
          ctx.beginPath(); ctx.moveTo(brMid.x, brMid.y); ctx.lineTo(brEnd.x, brEnd.y); ctx.stroke();
        }
        // Subtle glowing ember soot edge (delicate, zero rigid circle!)
        ctx.strokeStyle = 'rgba(255,130,42,0.22)';
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(cx, cy, cx * 0.92, 0, Math.PI * 2); ctx.stroke();
      } else if (kind === 'vfx_star_decal') {
        // 4. Longbow E Starfall delicate pale-gold astral ground decal (NO thick solid white ring, gentle translucent center!)
        var stBg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx * 0.94);
        stBg.addColorStop(0.0, 'rgba(255,240,175,0.34)');
        stBg.addColorStop(0.42, 'rgba(255,216,110,0.18)');
        stBg.addColorStop(0.82, 'rgba(245,197,66,0.08)');
        stBg.addColorStop(1.0, 'rgba(245,197,66,0.0)');
        ctx.fillStyle = stBg;
        ctx.fillRect(0, 0, w, h);

        // Razor-fine double astral outer rings
        ctx.strokeStyle = 'rgba(255,234,158,0.62)'; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(cx, cy, cx * 0.91, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,220,122,0.34)'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(cx, cy, cx * 0.72, 0, Math.PI * 2); ctx.stroke();

        // Delicate tapered 8-point celestial star emblem
        for (var sr = 0; sr < 8; sr++) {
          var sAng = (sr / 8) * Math.PI * 2;
          var rLong = (sr % 2 === 0) ? cx * 0.84 : cx * 0.50;
          var rBase = (sr % 2 === 0) ? 7.5 : 4.5;
          var perpA = sAng + Math.PI * 0.5;
          var sg = ctx.createLinearGradient(cx, cy, cx + Math.cos(sAng) * rLong, cy + Math.sin(sAng) * rLong);
          sg.addColorStop(0.0, 'rgba(255,248,212,0.72)');
          sg.addColorStop(0.55, 'rgba(255,220,120,0.48)');
          sg.addColorStop(1.0, 'rgba(255,205,70,0.0)');
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(perpA) * rBase, cy + Math.sin(perpA) * rBase);
          ctx.lineTo(cx + Math.cos(sAng) * rLong, cy + Math.sin(sAng) * rLong);
          ctx.lineTo(cx - Math.cos(perpA) * rBase, cy - Math.sin(perpA) * rBase);
          ctx.closePath();
          ctx.fill();
        }
        // Subtle celestial dust motes
        for (var dm = 0; dm < 18; dm++) {
          var da = texHash(dm, 1, 641) * Math.PI * 2;
          var dr = (0.25 + texHash(dm, 2, 641) * 0.62) * cx;
          var mx = cx + Math.cos(da) * dr, my = cy + Math.sin(da) * dr;
          var mg = ctx.createRadialGradient(mx, my, 0.5, mx, my, 5);
          mg.addColorStop(0.0, 'rgba(255,252,220,0.92)');
          mg.addColorStop(1.0, 'rgba(255,215,90,0.0)');
          ctx.fillStyle = mg;
          ctx.beginPath(); ctx.arc(mx, my, 5, 0, Math.PI * 2); ctx.fill();
        }
      } else if (kind === 'vfx_vortex_nebula') {
        // 5. Magic Bow Q swirling violet-cyan fluid nebula & inward spiral streamlines
        var nebBg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx * 0.96);
        nebBg.addColorStop(0.0, 'rgba(224,242,254,0.92)');
        nebBg.addColorStop(0.18, 'rgba(56,217,255,0.64)');
        nebBg.addColorStop(0.52, 'rgba(168,85,247,0.36)');
        nebBg.addColorStop(0.84, 'rgba(79,70,229,0.12)');
        nebBg.addColorStop(1.0, 'rgba(30,27,75,0.0)');
        ctx.fillStyle = nebBg;
        ctx.fillRect(0, 0, w, h);

        // 8 graceful logarithmic inward-spiraling luminous energy streams
        ctx.lineCap = 'round';
        for (var arm = 0; arm < 8; arm++) {
          var startAng = (arm / 8) * Math.PI * 2;
          var isCyan = arm % 2 === 0;
          for (var pass = 0; pass < 2; pass++) {
            ctx.beginPath();
            for (var st = 0; st <= 28; st++) {
              var u = st / 28;
              var rad = cx * (0.93 * (1 - u * 0.88));
              var ang = startAng + u * Math.PI * 1.65;
              var px = cx + Math.cos(ang) * rad;
              var py = cy + Math.sin(ang) * rad;
              if (st === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.strokeStyle = pass === 0
              ? (isCyan ? 'rgba(56,217,255,0.44)' : 'rgba(217,70,239,0.40)')
              : (isCyan ? 'rgba(224,247,255,0.90)' : 'rgba(245,208,254,0.85)');
            ctx.lineWidth = pass === 0 ? 9.5 : 2.6;
            ctx.stroke();
          }
        }
        // Soft orbital star specks
        for (var ns = 0; ns < 24; ns++) {
          var na = texHash(ns, 1, 673) * Math.PI * 2;
          var nr = (0.16 + texHash(ns, 2, 673) * 0.74) * cx;
          var nx = cx + Math.cos(na) * nr, ny = cy + Math.sin(na) * nr;
          var ng = ctx.createRadialGradient(nx, ny, 0.5, nx, ny, 4.5);
          ng.addColorStop(0.0, 'rgba(255,255,255,0.94)');
          ng.addColorStop(1.0, 'rgba(56,217,255,0.0)');
          ctx.fillStyle = ng;
          ctx.beginPath(); ctx.arc(nx, ny, 4.5, 0, Math.PI * 2); ctx.fill();
        }
      } else if (kind === 'vfx_astrolabe_vortex') {
        // Phase 4B.1 Calm Magic Bow Q Astrolabe Vortex: deep-indigo translucent base + crisp delicate pale-gold starlight streamlines & soft perimeter (ZERO overexposed glare!)
        var astroBg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx * 0.96);
        astroBg.addColorStop(0.0, 'rgba(30,27,75,0.52)');
        astroBg.addColorStop(0.35, 'rgba(49,46,129,0.34)');
        astroBg.addColorStop(0.76, 'rgba(67,56,202,0.16)');
        astroBg.addColorStop(0.92, 'rgba(129,140,248,0.08)');
        astroBg.addColorStop(1.0, 'rgba(15,23,42,0.0)');
        ctx.fillStyle = astroBg;
        ctx.fillRect(0, 0, w, h);

        // Crisp subtle perimeter astrolabe circles & tick marks
        ctx.strokeStyle = 'rgba(253,230,138,0.44)';
        ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.arc(cx, cy, cx * 0.91, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(165,180,252,0.28)';
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(cx, cy, cx * 0.62, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, cx * 0.30, 0, Math.PI * 2); ctx.stroke();

        // Inscribed delicate hexagram star geometry
        ctx.strokeStyle = 'rgba(253,230,138,0.22)';
        ctx.lineWidth = 1.1;
        for (var tri = 0; tri < 2; tri++) {
          ctx.beginPath();
          for (var tv = 0; tv <= 3; tv++) {
            var tang = tri * (Math.PI / 3) + (tv / 3) * Math.PI * 2;
            var txp = cx + Math.cos(tang) * (cx * 0.62);
            var typ = cy + Math.sin(tang) * (cx * 0.62);
            if (tv === 0) ctx.moveTo(txp, typ); else ctx.lineTo(txp, typ);
          }
          ctx.stroke();
        }

        // 6 slender inward-converging pale-gold starlight streamlines
        ctx.lineCap = 'round';
        for (var sa = 0; sa < 6; sa++) {
          var sAng0 = (sa / 6) * Math.PI * 2;
          ctx.beginPath();
          for (var ss = 0; ss <= 22; ss++) {
            var su = ss / 22;
            var sRad = cx * (0.89 * (1 - su * 0.78));
            var sAng = sAng0 + su * Math.PI * 0.85;
            var spx = cx + Math.cos(sAng) * sRad;
            var spy = cy + Math.sin(sAng) * sRad;
            if (ss === 0) ctx.moveTo(spx, spy); else ctx.lineTo(spx, spy);
          }
          ctx.strokeStyle = sa % 2 === 0 ? 'rgba(253,230,138,0.48)' : 'rgba(165,180,252,0.36)';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      } else if (kind === 'vfx_trail_grad') {
        // 6. Head-bright to tail-transparent feathered streak (top = bright tip, bottom = fade to 0, sides feathered!)
        for (var y = 0; y < h; y++) {
          var v = y / (h - 1); // 0 = head (top), 1 = tail (bottom)
          var longAlpha = Math.pow(1 - v, 1.55) * (v < 0.08 ? (v / 0.08) : 1.0);
          var halfW = cx * (0.94 - v * 0.42);
          var rowG = ctx.createLinearGradient(cx - halfW, y, cx + halfW, y);
          rowG.addColorStop(0.0, 'rgba(255,255,255,0.0)');
          rowG.addColorStop(0.28, 'rgba(255,255,255,' + (longAlpha * 0.65).toFixed(3) + ')');
          rowG.addColorStop(0.50, 'rgba(255,255,255,' + longAlpha.toFixed(3) + ')');
          rowG.addColorStop(0.72, 'rgba(255,255,255,' + (longAlpha * 0.65).toFixed(3) + ')');
          rowG.addColorStop(1.0, 'rgba(255,255,255,0.0)');
          ctx.fillStyle = rowG;
          ctx.fillRect(0, y, w, 1.5);
        }
      } else {
        // 7. vfx_impact_cross: High-contrast gleaming 4-point + diagonal 4-point star impact / muzzle flash
        var icGlow = ctx.createRadialGradient(cx, cy, 1, cx, cy, cx * 0.54);
        icGlow.addColorStop(0.0, 'rgba(255,255,255,1.0)');
        icGlow.addColorStop(0.32, 'rgba(255,250,235,0.72)');
        icGlow.addColorStop(0.70, 'rgba(255,230,190,0.18)');
        icGlow.addColorStop(1.0, 'rgba(255,255,255,0.0)');
        ctx.fillStyle = icGlow;
        ctx.fillRect(0, 0, w, h);

        function drawSpike(angleRad, lengthPx, halfThick) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(angleRad);
          var sg2 = ctx.createLinearGradient(-lengthPx, 0, lengthPx, 0);
          sg2.addColorStop(0.0, 'rgba(255,255,255,0.0)');
          sg2.addColorStop(0.36, 'rgba(255,255,255,0.84)');
          sg2.addColorStop(0.50, 'rgba(255,255,255,1.0)');
          sg2.addColorStop(0.64, 'rgba(255,255,255,0.84)');
          sg2.addColorStop(1.0, 'rgba(255,255,255,0.0)');
          ctx.fillStyle = sg2;
          ctx.beginPath();
          ctx.moveTo(-lengthPx, 0);
          ctx.lineTo(0, -halfThick);
          ctx.lineTo(lengthPx, 0);
          ctx.lineTo(0, halfThick);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        drawSpike(0, cx * 0.96, 6.2);
        drawSpike(Math.PI * 0.5, cy * 0.96, 6.2);
        drawSpike(Math.PI * 0.25, cx * 0.62, 3.8);
        drawSpike(-Math.PI * 0.25, cx * 0.62, 3.8);
      }

      var tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      tex.needsUpdate = true;
      tex.userData = tex.userData || {};
      tex.userData._vfxKind = kind;
      return tex;
    }
    return tracker ? tracker.getSharedTex('vfxtex_' + kind, build) : build();
  }

  function createSoftBillboardSprite(THREE, tracker, texKind, colorHex, opacity, scaleX, scaleY, additive) {
    var tex = getSoftVfxTexture(THREE, texKind, tracker);
    var mat = new THREE.SpriteMaterial({
      map: tex,
      color: colorHex !== undefined ? colorHex : 0xffffff,
      transparent: true,
      opacity: opacity !== undefined ? opacity : 0.92,
      blending: additive === false ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
      fog: false
    });
    var sp = new THREE.Sprite(mat);
    sp.scale.set(scaleX || 1, scaleY !== undefined ? scaleY : (scaleX || 1), 1);
    return sp;
  }

  function getProceduralTexture(THREE, kind, tracker) {
    return getProceduralPBRSet(THREE, kind, tracker).map;
  }

  function createSharedArcaneMarkGroup(THREE, tracker, yPos, orbitRadius) {
    var markGroup = new THREE.Group();
    markGroup.position.y = yPos;
    var orbGeo = tracker
      ? tracker.getSharedGeo('arcaneMarkOrb', function () { return new THREE.OctahedronGeometry(0.14, 0); })
      : new THREE.OctahedronGeometry(0.14, 0);
    var orbMat = tracker
      ? tracker.getSharedMat('arcaneMarkOrb', function () { return new THREE.MeshBasicMaterial({ color: 0x38d9ff }); })
      : new THREE.MeshBasicMaterial({ color: 0x38d9ff });

    var orbs = [];
    for (var i = 0; i < 4; i++) {
      var orb = new THREE.Mesh(orbGeo, orbMat);
      orb.visible = false;
      markGroup.add(orb);
      orbs.push(orb);
    }
    return { group: markGroup, orbs: orbs, orbitRadius: orbitRadius || 0.56 };
  }

  function updateArcaneMarkOrbs(markCtrl, count, clock) {
    if (!markCtrl) return;
    var n = Math.min(4, Math.max(0, count | 0));
    markCtrl.group.visible = n > 0;
    for (var i = 0; i < markCtrl.orbs.length; i++) {
      var orb = markCtrl.orbs[i];
      if (i < n) {
        orb.visible = true;
        var ang = clock * 3.6 + (i / n) * Math.PI * 2;
        orb.position.set(
          Math.cos(ang) * markCtrl.orbitRadius,
          Math.sin(clock * 5.0 + i) * 0.08,
          Math.sin(ang) * markCtrl.orbitRadius
        );
        orb.rotation.y = clock * 4.5;
      } else {
        orb.visible = false;
      }
    }
  }

  // Phase 2.11: Shared Soft-Edge AdditiveBlending 3D Status Visuals (ZERO plastic cones, ZERO chunky floating sticks!)
  function createSharedStatusVisualGroup(THREE, tracker, height, radius) {
    function sGeo(k, fn) { return tracker ? tracker.getSharedGeo(k, fn) : fn(); }
    function sMat(k, fn) { return tracker ? tracker.getSharedMat(k, fn) : fn(); }

    var r = Math.max(0.55, radius || 0.65);
    var h = Math.max(1.4, height || 1.7);
    var container = new THREE.Group();
    container.name = 'statusVfx3D';

    var glowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
    var flameTex = getSoftVfxTexture(THREE, 'vfx_flame_tongue', tracker);
    var crossTex = getSoftVfxTexture(THREE, 'vfx_impact_cross', tracker);
    var trailTex = getSoftVfxTexture(THREE, 'vfx_trail_grad', tracker);
    var decalGeo = sGeo('st_soft_decal', function () { return new THREE.PlaneGeometry(1, 1); });

    // 1) Burning: 6 soft-edge AdditiveBlending flickering flame tongue sprites + subtle warm ground aura (ZERO cones!)
    var burnGroup = new THREE.Group();
    burnGroup.visible = false;
    var burnBaseMat = sMat('st_burn_base', function () {
      return new THREE.MeshBasicMaterial({
        map: glowTex, color: 0xff6218, transparent: true, opacity: 0.42,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var burnBase = new THREE.Mesh(decalGeo, burnBaseMat);
    burnBase.rotation.x = -Math.PI * 0.5;
    burnBase.scale.set(r * 2.5, r * 2.5, 1);
    burnBase.position.y = 0.08;
    burnGroup.add(burnBase);

    var burnSpriteMatA = sMat('st_burn_sp_a', function () {
      return new THREE.SpriteMaterial({
        map: flameTex, color: 0xffc87a, transparent: true, opacity: 0.92,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var burnSpriteMatB = sMat('st_burn_sp_b', function () {
      return new THREE.SpriteMaterial({
        map: flameTex, color: 0xff7a2e, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var flames = [];
    for (var fi = 0; fi < 6; fi++) {
      var fsp = new THREE.Sprite(fi % 2 === 0 ? burnSpriteMatA : burnSpriteMatB);
      fsp.userData = { idx: fi, baseAng: (fi / 6) * Math.PI * 2, phase: fi * 0.19 };
      burnGroup.add(fsp);
      flames.push(fsp);
    }
    container.add(burnGroup);

    // 2) Poisoned: 6 soft-glowing neon-lime rising toxic mist orbs + gentle toxic glow pool
    var poisonGroup = new THREE.Group();
    poisonGroup.visible = false;
    var poisonBaseMat = sMat('st_poison_base', function () {
      return new THREE.MeshBasicMaterial({
        map: glowTex, color: 0x65a30d, transparent: true, opacity: 0.38,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var poisonBase = new THREE.Mesh(decalGeo, poisonBaseMat);
    poisonBase.rotation.x = -Math.PI * 0.5;
    poisonBase.scale.set(r * 2.4, r * 2.4, 1);
    poisonBase.position.y = 0.09;
    poisonGroup.add(poisonBase);

    var bubbleMatA = sMat('st_poison_sp_a', function () {
      return new THREE.SpriteMaterial({
        map: glowTex, color: 0xa3e635, transparent: true, opacity: 0.86,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var bubbleMatB = sMat('st_poison_sp_b', function () {
      return new THREE.SpriteMaterial({
        map: glowTex, color: 0xecfccb, transparent: true, opacity: 0.78,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var bubbles = [];
    for (var bi = 0; bi < 6; bi++) {
      var bm = new THREE.Sprite(bi % 2 === 0 ? bubbleMatA : bubbleMatB);
      bm.userData = { idx: bi, baseAng: (bi / 6) * Math.PI * 2 + 0.4, phase: bi / 6 };
      poisonGroup.add(bm);
      bubbles.push(bm);
    }
    container.add(poisonGroup);

    // 3) Shock Vulnerability: razor-thin dual-layer blue-white crackling electric filaments + bright cross spark flares (ZERO chunky floating bars!)
    var shockGroup = new THREE.Group();
    shockGroup.visible = false;
    var shockBaseMat = sMat('st_shock_base', function () {
      return new THREE.MeshBasicMaterial({
        map: glowTex, color: 0x38bdf8, transparent: true, opacity: 0.36,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var shockBase = new THREE.Mesh(decalGeo, shockBaseMat);
    shockBase.rotation.x = -Math.PI * 0.5;
    shockBase.scale.set(r * 2.4, r * 2.4, 1);
    shockBase.position.y = 0.10;
    shockGroup.add(shockBase);

    var arcCoreGeo = sGeo('st_shock_core_p', function () { return new THREE.PlaneGeometry(0.024, 0.52); });
    var arcHaloGeo = sGeo('st_shock_halo_p', function () { return new THREE.PlaneGeometry(0.11, 0.56); });
    var shockCoreMat = sMat('st_shock_core_m', function () {
      return new THREE.MeshBasicMaterial({
        color: 0xf8fafc, transparent: true, opacity: 0.96, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var shockHaloMat = sMat('st_shock_halo_m', function () {
      return new THREE.MeshBasicMaterial({
        map: trailTex, color: 0x38d9ff, transparent: true, opacity: 0.72, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var shockSparkMat = sMat('st_shock_spark_m', function () {
      return new THREE.SpriteMaterial({
        map: crossTex, color: 0x7dd3fc, transparent: true, opacity: 0.92,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var arcs = [];
    for (var si = 0; si < 4; si++) {
      var ag = new THREE.Group();
      var segA1 = new THREE.Mesh(arcCoreGeo, shockCoreMat); segA1.position.set(0, 0.16, 0); segA1.rotation.z = 0.42;
      var segA2 = new THREE.Mesh(arcHaloGeo, shockHaloMat); segA2.position.set(0, 0.16, 0); segA2.rotation.z = 0.42;
      var segB1 = new THREE.Mesh(arcCoreGeo, shockCoreMat); segB1.position.set(0.12, -0.16, 0); segB1.rotation.z = -0.52;
      var segB2 = new THREE.Mesh(arcHaloGeo, shockHaloMat); segB2.position.set(0.12, -0.16, 0); segB2.rotation.z = -0.52;
      var nodeSpark = new THREE.Sprite(shockSparkMat);
      nodeSpark.scale.set(0.46, 0.46, 1);
      nodeSpark.position.set(0.06, 0.0, 0);
      ag.add(segA2, segA1, segB2, segB1, nodeSpark);
      ag.userData = { idx: si, baseAng: (si / 4) * Math.PI * 2 };
      shockGroup.add(ag);
      arcs.push(ag);
    }
    container.add(shockGroup);

    // 4) Stun Armor-Crack Sparks: soft golden star-glint sprites around shoulders (complements overhead stunRing)
    var crackGroup = new THREE.Group();
    crackGroup.visible = false;
    var crackSparkMat = sMat('st_crack_sp_m', function () {
      return new THREE.SpriteMaterial({
        map: crossTex, color: 0xfef08a, transparent: true, opacity: 0.92,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
    });
    var cracks = [];
    for (var ci = 0; ci < 4; ci++) {
      var cm = new THREE.Sprite(crackSparkMat);
      cm.userData = { idx: ci, baseAng: (ci / 4) * Math.PI * 2 + 0.35 };
      crackGroup.add(cm);
      cracks.push(cm);
    }
    container.add(crackGroup);

    return {
      group: container,
      burnGroup: burnGroup,
      poisonGroup: poisonGroup,
      shockGroup: shockGroup,
      crackGroup: crackGroup,
      flames: flames,
      bubbles: bubbles,
      arcs: arcs,
      cracks: cracks,
      radius: r,
      height: h,
      state: { burning: false, poisoned: false, shocked: false, stunned: false }
    };
  }

  function updateStatusVisualGroup(ctrl, clock) {
    if (!ctrl) return;
    var st = ctrl.state;
    var r = ctrl.radius;
    var h = ctrl.height;

    ctrl.burnGroup.visible = !!st.burning;
    if (st.burning) {
      for (var fi = 0; fi < ctrl.flames.length; fi++) {
        var f = ctrl.flames[fi];
        var ang = f.userData.baseAng + clock * 1.9;
        var leap = (clock * 1.65 + f.userData.phase) % 1.0;
        var flicker = 0.85 + Math.sin(clock * 15 + fi * 2.3) * 0.22;
        var rad = r * (0.72 + Math.sin(leap * Math.PI) * 0.22);
        f.position.set(
          Math.cos(ang) * rad,
          0.32 + leap * (h * 0.72),
          Math.sin(ang) * rad
        );
        var fadeSc = Math.sin(leap * Math.PI);
        f.scale.set(0.58 * (0.65 + fadeSc * 0.55), 0.92 * flicker * (0.65 + fadeSc * 0.60), 1);
      }
    }

    ctrl.poisonGroup.visible = !!st.poisoned;
    if (st.poisoned) {
      for (var bi = 0; bi < ctrl.bubbles.length; bi++) {
        var b = ctrl.bubbles[bi];
        var rise = (clock * 0.82 + b.userData.phase) % 1.0;
        var bAng = b.userData.baseAng + Math.sin(clock * 2.6 + bi) * 0.42;
        var bRad = r * (0.74 + Math.sin(rise * Math.PI) * 0.28);
        b.position.set(
          Math.cos(bAng) * bRad,
          0.22 + rise * (h * 0.92),
          Math.sin(bAng) * bRad
        );
        var bSc = 0.34 + Math.sin(rise * Math.PI) * 0.36;
        b.scale.set(bSc, bSc, 1);
      }
    }

    ctrl.shockGroup.visible = !!st.shocked;
    if (st.shocked) {
      var snapStep = Math.floor(clock * 16);
      for (var si = 0; si < ctrl.arcs.length; si++) {
        var a = ctrl.arcs[si];
        var sAng = a.userData.baseAng + snapStep * 1.25 + si * 0.75;
        var jitterY = ((snapStep + si * 3) % 5) * 0.14;
        a.position.set(
          Math.cos(sAng) * (r * 0.92),
          h * 0.32 + jitterY * (h * 0.52),
          Math.sin(sAng) * (r * 0.92)
        );
        a.rotation.set(((snapStep + si) % 3 - 1) * 0.38, -sAng, ((snapStep * 2 + si) % 4 - 1.5) * 0.35);
        var sSc = (snapStep + si) % 3 === 0 ? 1.18 : 0.84;
        a.scale.set(sSc, sSc, sSc);
      }
    }

    ctrl.crackGroup.visible = !!st.stunned;
    if (st.stunned) {
      for (var ci = 0; ci < ctrl.cracks.length; ci++) {
        var c = ctrl.cracks[ci];
        var pulse = (clock * 3.0 + ci * 0.25) % 1.0;
        var cAng = c.userData.baseAng + clock * 1.9;
        var cRad = r * (0.75 + pulse * 0.50);
        c.position.set(
          Math.cos(cAng) * cRad,
          h * 0.64 + Math.sin(pulse * Math.PI) * 0.28,
          Math.sin(cAng) * cRad
        );
        var cSc = 0.52 * (1.15 - pulse * 0.55);
        c.scale.set(cSc, cSc, 1);
      }
    }
  }

  function createAlignMarkers(THREE, parent, bx, by, bz, tx, ty, tz) {
    var base = new THREE.Object3D();
    base.position.set(bx, by, bz);
    var tip = new THREE.Object3D();
    tip.position.set(tx, ty, tz);
    parent.add(base, tip);
    return { base: base, tip: tip };
  }

  function createEnergyArrowMeshGroup(THREE, glowMat, coreMat, lengthScale) {
    var sc = lengthScale || 1.0;
    var g = new THREE.Group();
    var shaftLen = 0.96 * sc;
    var shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, shaftLen, 6), glowMat);
    shaft.rotation.x = Math.PI * 0.5;
    shaft.position.z = shaftLen * 0.5;

    var head = new THREE.Mesh(new THREE.ConeGeometry(0.068 * sc, 0.24 * sc, 4), coreMat || glowMat);
    head.rotation.x = Math.PI * 0.5;
    head.position.z = shaftLen + 0.08 * sc;

    var finH = new THREE.Mesh(new THREE.BoxGeometry(0.18 * sc, 0.016, 0.22 * sc), glowMat);
    finH.position.z = 0.12 * sc;
    var finV = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.18 * sc, 0.22 * sc), glowMat);
    finV.position.z = 0.12 * sc;

    g.add(shaft, head, finH, finV);
    return g;
  }

  // Sculpted tactical heavy repeating crossbow (Phase 4B.5 thickened mechanical chassis, twin steel prod cams, sight bridge & batched metal hardware)
  function createCrossbowGroup(THREE, woodMat, darkMetalMat, metalMat, accentMat, scale) {
    var sc = scale || 1.06;
    var xbow = new THREE.Group();
    var stock = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.15, 0.92), woodMat);
    stock.position.set(0, 0, 0.24);
    var rail = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.06, 0.72), metalMat);
    rail.position.set(0, 0.088, 0.36);
    var loadedBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.58, 5), accentMat);
    loadedBolt.rotation.x = Math.PI * 0.5;
    loadedBolt.position.set(0, 0.122, 0.46);

    // Batch dark-metal chassis parts (cheek rest, foregrip, rear sight, thick main prod bow, trigger guard) into 1 InstancedMesh (-4 DC per crossbow!)
    var xd = new THREE.Object3D();
    var xbDarkInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), darkMetalMat, 5);
    xd.position.set(0, 0.048, -0.06); xd.rotation.set(0, 0, 0); xd.scale.set(0.175, 0.095, 0.26); xd.updateMatrix(); xbDarkInst.setMatrixAt(0, xd.matrix);
    xd.position.set(0, -0.105, 0.45); xd.scale.set(0.12, 0.17, 0.21); xd.updateMatrix(); xbDarkInst.setMatrixAt(1, xd.matrix);
    xd.position.set(0, 0.125, 0.08); xd.scale.set(0.105, 0.08, 0.055); xd.updateMatrix(); xbDarkInst.setMatrixAt(2, xd.matrix);
    xd.position.set(0, 0.03, 0.59); xd.scale.set(0.98, 0.072, 0.108); xd.updateMatrix(); xbDarkInst.setMatrixAt(3, xd.matrix);
    xd.position.set(0, -0.07, 0.12); xd.scale.set(0.09, 0.065, 0.16); xd.updateMatrix(); xbDarkInst.setMatrixAt(4, xd.matrix);
    xbDarkInst.instanceMatrix.needsUpdate = true;

    // Batch steel sub-prod, limb bevels & sight bridge into 1 InstancedMesh
    var xbSteelInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), metalMat, 3);
    xd.position.set(0, 0.068, 0.55); xd.rotation.set(0, 0, 0); xd.scale.set(0.74, 0.052, 0.076); xd.updateMatrix(); xbSteelInst.setMatrixAt(0, xd.matrix);
    xd.position.set(0.32, 0.032, 0.62); xd.rotation.set(0, -0.22, 0); xd.scale.set(0.38, 0.056, 0.05); xd.updateMatrix(); xbSteelInst.setMatrixAt(1, xd.matrix);
    xd.position.set(-0.32, 0.032, 0.62); xd.rotation.set(0, 0.22, 0); xd.scale.set(0.38, 0.056, 0.05); xd.updateMatrix(); xbSteelInst.setMatrixAt(2, xd.matrix);
    xbSteelInst.instanceMatrix.needsUpdate = true;

    // Cam pulleys + front sight accent (batched)
    var xbCamInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.08, 0), accentMat, 3);
    xd.position.set(0.49, 0.03, 0.56); xd.rotation.set(0, 0, 0); xd.scale.set(1, 1, 1); xd.updateMatrix(); xbCamInst.setMatrixAt(0, xd.matrix);
    xd.position.set(-0.49, 0.03, 0.56); xd.updateMatrix(); xbCamInst.setMatrixAt(1, xd.matrix);
    xd.position.set(0, 0.145, 0.64); xd.scale.set(0.62, 0.95, 0.62); xd.updateMatrix(); xbCamInst.setMatrixAt(2, xd.matrix);
    xbCamInst.instanceMatrix.needsUpdate = true;

    var prodStr = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.94, 4), new THREE.MeshBasicMaterial({ color: 0xe8f0fe }));
    prodStr.rotation.z = Math.PI * 0.5;
    prodStr.position.set(0, 0.042, 0.42);
    // Geared cylindrical magazine drum cleanly centered atop stock
    var drum = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.132, 0.20, 10), accentMat);
    drum.rotation.z = Math.PI * 0.5;
    drum.position.set(0, 0.168, 0.22);
    var drumCap = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.23, 8), darkMetalMat);
    drumCap.rotation.z = Math.PI * 0.5;
    drumCap.position.set(0, 0.168, 0.22);
    xbow.add(stock, rail, loadedBolt, xbDarkInst, xbSteelInst, xbCamInst, prodStr, drum, drumCap);
    xbow.scale.set(sc, sc, sc);
    var markers = createAlignMarkers(THREE, xbow, 0, 0.06, -0.16, 0, 0.06, 0.72);
    xbow.userData.alignBase = markers.base;
    xbow.userData.alignTip = markers.tip;
    return xbow;
  }

  // Sculpted 6-weapon builder with Phase 4B.5 thickened forged silhouettes, PBR metal sheen & batched hardware (low DC + 100% alignment!)
  function buildWeaponMeshes(THREE, weaponId, slots, accentColorHex) {
    clearGroup(slots.weaponRightSlot);
    clearGroup(slots.weaponLeftSlot);
    clearGroup(slots.shieldSlot);
    clearGroup(slots.backSlot);
    if (slots.twoHandSlot) clearGroup(slots.twoHandSlot);
    if (slots.rangedMount) clearGroup(slots.rangedMount);

    var parts = {
      shieldMat: null,
      shieldGroup: null,
      shieldNormalBase: null,
      shieldNormalTip: null,
      gsCoreMat: null,
      bowGroup: null,
      bowStringTop: null,
      bowStringBot: null,
      nockedArrow: null,
      mainCrossbow: null,
      offhandCrossbow: null,
      magicBowGroup: null,
      magicStringTop: null,
      magicStringBot: null,
      magicArrow: null,
      magicWings: [],
      drawSpark: null,
      magicGlowMat: null,
      magicCoreMat: null,
      alignBase: null,
      alignTip: null,
      offAlignBase: null,
      offAlignTip: null,
      bowGripMarker: null,
      nockMarker: null
    };

    var metalMat = new THREE.MeshStandardMaterial({ color: 0xe6eef8, metalness: 0.86, roughness: 0.22, envMapIntensity: 1.55 });
    var darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2c3444, metalness: 0.82, roughness: 0.30, envMapIntensity: 1.38 });
    var woodMat = new THREE.MeshStandardMaterial({ color: 0x7c4d2b, roughness: 0.78, metalness: 0.08 });
    var wrapMat = new THREE.MeshStandardMaterial({ color: 0x452817, roughness: 0.86, metalness: 0.05 });
    var accentMat = new THREE.MeshStandardMaterial({
      color: accentColorHex || 0xf5c542,
      emissive: accentColorHex || 0xf5c542,
      emissiveIntensity: 0.44,
      metalness: 0.78,
      roughness: 0.24,
      envMapIntensity: 1.45
    });
    var wd = new THREE.Object3D();

    if (weaponId === 'melee_shield') {
      // Phase 4B.5 Thickened Knight Longsword with bevelled fuller spine & sculpted winged crossguard
      var sword = new THREE.Group();
      var pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.068, 0), accentMat);
      pommel.position.y = -0.155;
      var grip = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.046, 0.27, 6), wrapMat);
      var guardBar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.095, 0.115), accentMat);
      guardBar.position.y = 0.14;
      var wingInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.056, 0.17, 4), accentMat, 2);
      wd.position.set(0.23, 0.175, 0); wd.rotation.set(0, 0, -1.08); wd.scale.set(1, 1, 1); wd.updateMatrix(); wingInst.setMatrixAt(0, wd.matrix);
      wd.position.set(-0.23, 0.175, 0); wd.rotation.set(0, 0, 1.08); wd.updateMatrix(); wingInst.setMatrixAt(1, wd.matrix);
      wingInst.instanceMatrix.needsUpdate = true;
      var blade = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.92, 0.056), metalMat);
      blade.position.y = 0.61;
      var fuller = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.74, 0.068), accentMat);
      fuller.position.y = 0.59;
      var tip = new THREE.Mesh(new THREE.ConeGeometry(0.096, 0.23, 4), metalMat);
      tip.position.y = 1.17;
      tip.rotation.y = Math.PI * 0.25;
      sword.add(pommel, grip, guardBar, wingInst, blade, fuller, tip);
      sword.rotation.x = Math.PI * 0.48;
      sword.position.set(0, -0.02, 0.14);
      var swMarkers = createAlignMarkers(THREE, sword, 0, 0, 0, 0, 1.16, 0);
      slots.weaponRightSlot.add(sword);
      parts.alignBase = swMarkers.base;
      parts.alignTip = swMarkers.tip;

      // Phase 4B.5 Thickened Gold-Trimmed Knight Kite Shield (batched trims & holy cross into 1 InstancedMesh -> -4 DC, ZERO shoulder/torso clip!)
      var shieldGlowMat = new THREE.MeshStandardMaterial({
        color: accentColorHex || 0xf5c542,
        emissive: accentColorHex || 0xf5c542,
        emissiveIntensity: 0.42,
        metalness: 0.80,
        roughness: 0.24,
        envMapIntensity: 1.50
      });
      var shield = new THREE.Group();
      var shieldPlate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.62, 0.075), darkMetalMat);
      var bevelFace = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.50, 0.044), metalMat);
      bevelFace.position.z = 0.040;
      var shFrameGeo = (function () {
        var outer = new THREE.Shape();
        outer.moveTo(-0.26, -0.31); outer.lineTo(0.26, -0.31); outer.lineTo(0.26, 0.34); outer.lineTo(-0.26, 0.34); outer.closePath();
        var hole = new THREE.Path();
        hole.moveTo(-0.20, -0.25); hole.lineTo(0.20, -0.25); hole.lineTo(0.20, 0.27); hole.lineTo(-0.20, 0.27); hole.closePath();
        outer.holes.push(hole);
        var g = new THREE.ExtrudeGeometry(outer, { depth: 0.086, bevelEnabled: false });
        g.translate(0, 0, -0.036);
        return g;
      })();
      var shCrossGeo = (function () {
        var cs = new THREE.Shape();
        cs.moveTo(-0.046, -0.22); cs.lineTo(0.046, -0.22); cs.lineTo(0.046, 0.015);
        cs.lineTo(0.155, 0.015); cs.lineTo(0.155, 0.105); cs.lineTo(0.046, 0.105);
        cs.lineTo(0.046, 0.225); cs.lineTo(-0.046, 0.225); cs.lineTo(-0.046, 0.105);
        cs.lineTo(-0.155, 0.105); cs.lineTo(-0.155, 0.015); cs.lineTo(-0.046, 0.015);
        cs.closePath();
        var g = new THREE.ExtrudeGeometry(cs, { depth: 0.044, bevelEnabled: false });
        g.translate(0, 0, 0.044);
        return g;
      })();
      var shFrameMesh = new THREE.Mesh(shFrameGeo, shieldGlowMat);
      var shCrossMesh = new THREE.Mesh(shCrossGeo, shieldGlowMat);
      var shieldLowerTip = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.24, 4), shieldGlowMat);
      shieldLowerTip.rotation.x = Math.PI;
      shieldLowerTip.rotation.y = Math.PI * 0.25;
      shieldLowerTip.scale.set(1.0, 1.0, 0.24);
      shieldLowerTip.position.y = -0.36;
      var bossGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.088, 0), shieldGlowMat);
      bossGem.position.set(0, 0.06, 0.098);
      shield.add(shieldPlate, bevelFace, shFrameMesh, shCrossMesh, shieldLowerTip, bossGem);

      var shNorm = createAlignMarkers(THREE, shield, 0, 0, 0, 0, 0, 1);
      slots.shieldSlot.add(shield);
      parts.shieldMat = shieldGlowMat;
      parts.shieldGroup = shield;
      parts.shieldNormalBase = shNorm.base;
      parts.shieldNormalTip = shNorm.tip;
    } else if (weaponId === 'melee_greatsword') {
      // Phase 4B.5 Heavy Runic Fuller Greatsword + Thicker Winged Crossguard & Chamfered Blade Bevel
      var gsCoreMat = new THREE.MeshStandardMaterial({
        color: accentColorHex || 0xff6d3b,
        emissive: accentColorHex || 0xff6d3b,
        emissiveIntensity: 0.50,
        metalness: 0.62,
        roughness: 0.24,
        envMapIntensity: 1.45
      });
      var gs = new THREE.Group();
      var gsPommel = new THREE.Mesh(new THREE.DodecahedronGeometry(0.112, 0), accentMat);
      gsPommel.position.y = -0.41;
      var gsGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.058, 0.70, 8), wrapMat);
      gsGrip.position.y = -0.04;
      // Batch dark-metal crossguard + twin fuller notches into 1 InstancedMesh (-2 DC!)
      var gsDarkInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), darkMetalMat, 3);
      wd.position.set(0, 0.30, 0); wd.rotation.set(0, 0, 0); wd.scale.set(0.72, 0.145, 0.17); wd.updateMatrix(); gsDarkInst.setMatrixAt(0, wd.matrix);
      wd.position.set(0.175, 0.56, 0); wd.scale.set(0.08, 0.28, 0.092); wd.updateMatrix(); gsDarkInst.setMatrixAt(1, wd.matrix);
      wd.position.set(-0.175, 0.56, 0); wd.scale.set(0.08, 0.28, 0.092); wd.updateMatrix(); gsDarkInst.setMatrixAt(2, wd.matrix);
      gsDarkInst.instanceMatrix.needsUpdate = true;
      var gsWingInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.098, 0.28, 4), accentMat, 2);
      wd.position.set(0.39, 0.37, 0); wd.rotation.set(0, 0, -0.92); wd.scale.set(1, 1, 1); wd.updateMatrix(); gsWingInst.setMatrixAt(0, wd.matrix);
      wd.position.set(-0.39, 0.37, 0); wd.rotation.set(0, 0, 0.92); wd.updateMatrix(); gsWingInst.setMatrixAt(1, wd.matrix);
      gsWingInst.instanceMatrix.needsUpdate = true;
      var gsBlade = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.56, 0.078), metalMat);
      gsBlade.position.y = 1.12;
      var gsFuller = new THREE.Mesh(new THREE.BoxGeometry(0.125, 1.34, 0.098), gsCoreMat);
      gsFuller.position.y = 1.09;
      var gsTip = new THREE.Mesh(new THREE.ConeGeometry(0.225, 0.39, 4), metalMat);
      gsTip.position.y = 2.06;
      gsTip.rotation.y = Math.PI * 0.25;
      gs.add(gsPommel, gsGrip, gsDarkInst, gsWingInst, gsBlade, gsFuller, gsTip);
      gs.rotation.set(Math.PI * 0.5, 0, 0);
      gs.position.set(0, 0, 0.14);
      var gsMarkers = createAlignMarkers(THREE, gs, 0, 0, 0, 0, 2.05, 0);
      slots.twoHandSlot.add(gs);
      parts.gsCoreMat = gsCoreMat;
      parts.alignBase = gsMarkers.base;
      parts.alignTip = gsMarkers.tip;
    } else if (weaponId === 'melee_dualblade') {
      // Phase 4B.5 Thickened Twin Curved Sabers with Forged Ring Guards & High-Contrast Glowing Edge
      var edgeMat = new THREE.MeshBasicMaterial({ color: accentColorHex || 0x38d9ff });
      for (var side = 0; side < 2; side++) {
        var dagger = new THREE.Group();
        var dGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.26, 6), wrapMat);
        var dRing = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.024, 6, 10), accentMat);
        dRing.position.set(0, 0.11, 0.042);
        var dSteelInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), metalMat, 2);
        wd.position.set(0, 0.34, 0); wd.rotation.set(0, 0, 0); wd.scale.set(0.105, 0.46, 0.048); wd.updateMatrix(); dSteelInst.setMatrixAt(0, wd.matrix);
        wd.position.set(0.036, 0.72, 0); wd.rotation.set(0, 0, -0.18); wd.scale.set(0.092, 0.44, 0.046); wd.updateMatrix(); dSteelInst.setMatrixAt(1, wd.matrix);
        dSteelInst.instanceMatrix.needsUpdate = true;
        var dGlowInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), edgeMat, 2);
        wd.position.set(0.052, 0.34, 0); wd.rotation.set(0, 0, 0); wd.scale.set(0.034, 0.44, 0.058); wd.updateMatrix(); dGlowInst.setMatrixAt(0, wd.matrix);
        wd.position.set(0.082, 0.72, 0); wd.rotation.set(0, 0, -0.18); wd.scale.set(0.034, 0.42, 0.058); wd.updateMatrix(); dGlowInst.setMatrixAt(1, wd.matrix);
        dGlowInst.instanceMatrix.needsUpdate = true;
        var dTip = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.21, 4), edgeMat);
        dTip.position.set(0.092, 0.99, 0);
        dTip.rotation.z = -0.24;
        dagger.add(dGrip, dRing, dSteelInst, dGlowInst, dTip);
        dagger.rotation.x = Math.PI * 0.5;
        dagger.position.set(0, -0.02, 0.16);
        var dbM = createAlignMarkers(THREE, dagger, 0, 0, 0, 0, 0.96, 0);
        if (side === 0) {
          slots.weaponRightSlot.add(dagger);
          parts.alignBase = dbM.base;
          parts.alignTip = dbM.tip;
        } else {
          slots.weaponLeftSlot.add(dagger);
          parts.offAlignBase = dbM.base;
          parts.offAlignTip = dbM.tip;
        }
      }
    } else if (weaponId === 'ranged_longbow') {
      // Phase 4B.5 Thickened Multi-Curve Laminated Wood-Metal Recurve Longbow (strictly vertical +Z, ZERO chest clip!)
      var bow = new THREE.Group();
      var arcWrap = new THREE.Group();
      var arcWood = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.048, 6, 18, Math.PI * 0.44), woodMat);
      arcWood.rotation.z = -Math.PI * 0.22;
      var arcGold = new THREE.Mesh(new THREE.TorusGeometry(0.892, 0.026, 5, 16, Math.PI * 0.38), accentMat);
      arcGold.rotation.z = -Math.PI * 0.19;
      arcWrap.add(arcWood, arcGold);
      arcWrap.rotation.y = -Math.PI * 0.5;
      arcWrap.position.z = -0.86; // grip at (0,0,0), tips at (0, +-0.548, -0.197)

      var gripWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.28, 8), wrapMat);
      var lbTipInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.056, 0.17, 5), accentMat, 2);
      wd.position.set(0, 0.57, -0.18); wd.rotation.set(0.55, 0, 0); wd.scale.set(1, 1, 1); wd.updateMatrix(); lbTipInst.setMatrixAt(0, wd.matrix);
      wd.position.set(0, -0.57, -0.18); wd.rotation.set(Math.PI - 0.55, 0, 0); wd.updateMatrix(); lbTipInst.setMatrixAt(1, wd.matrix);
      lbTipInst.instanceMatrix.needsUpdate = true;

      var strMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
      var strTop = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.55, 4), strMat);
      strTop.position.set(0, 0.275, -0.19);
      var strBot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.55, 4), strMat);
      strBot.position.set(0, -0.275, -0.19);

      var nockedArrow = new THREE.Group();
      var aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.94, 5), woodMat);
      aShaft.rotation.x = Math.PI * 0.5;
      aShaft.position.z = 0.47;
      var aHead = new THREE.Mesh(new THREE.ConeGeometry(0.058, 0.19, 4), metalMat);
      aHead.rotation.x = Math.PI * 0.5;
      aHead.position.z = 0.98;
      var aFletchH = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.018, 0.16), accentMat);
      aFletchH.position.z = 0.08;
      var aFletchV = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.13, 0.16), accentMat);
      aFletchV.position.z = 0.08;
      nockedArrow.add(aShaft, aHead, aFletchH, aFletchV);
      nockedArrow.position.set(0, 0, -0.19);
      nockedArrow.visible = false;

      var nockMarker = new THREE.Object3D();
      nockMarker.position.set(0, 0, -0.19);
      var bowGripMarker = new THREE.Object3D();
      bowGripMarker.position.set(0, 0, 0);
      var lbMarkers = createAlignMarkers(THREE, bow, 0, 0, -0.19, 0, 0, 0.85);

      bow.add(arcWrap, gripWrap, lbTipInst, strTop, strBot, nockedArrow, nockMarker, bowGripMarker);
      // Positioned cleanly in front of torso (pelvis z = +0.68 -> full-draw nock z >= +0.25 >> torso front +0.14!)
      bow.position.set(0.02, 0.06, 0.68);
      slots.rangedMount.add(bow);

      // Detailed physical quiver with arrow fletchings & brass rim band on back (batched!)
      var quiverGrp = new THREE.Group();
      var quiver = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.078, 0.56, 8), wrapMat);
      var qArrInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), accentMat, 4);
      for (var qa = -1; qa <= 1; qa++) {
        wd.position.set(qa * 0.038, 0.35, 0); wd.rotation.set(0, qa * 0.3, 0); wd.scale.set(0.042, 0.16, 0.018); wd.updateMatrix();
        qArrInst.setMatrixAt(qa + 1, wd.matrix);
      }
      wd.position.set(0, 0.26, 0); wd.rotation.set(0, Math.PI * 0.25, 0); wd.scale.set(0.18, 0.046, 0.18); wd.updateMatrix();
      qArrInst.setMatrixAt(3, wd.matrix);
      qArrInst.instanceMatrix.needsUpdate = true;
      quiverGrp.add(quiver, qArrInst);
      quiverGrp.position.set(0.14, 0.10, -0.22);
      quiverGrp.rotation.z = -0.34;
      slots.backSlot.add(quiverGrp);

      parts.bowGroup = bow;
      parts.bowStringTop = strTop;
      parts.bowStringBot = strBot;
      parts.nockedArrow = nockedArrow;
      parts.alignBase = lbMarkers.base;
      parts.alignTip = lbMarkers.tip;
      parts.bowGripMarker = bowGripMarker;
      parts.nockMarker = nockMarker;
    } else if (weaponId === 'ranged_crossbow') {
      var mainXbow = createCrossbowGroup(THREE, woodMat, darkMetalMat, metalMat, accentMat, 1.08);
      mainXbow.position.set(-0.04, 0.0, 0.38);
      slots.rangedMount.add(mainXbow);

      var offXbow = createCrossbowGroup(THREE, woodMat, darkMetalMat, metalMat, accentMat, 1.00);
      offXbow.position.set(0.36, 0.0, 0.40);
      offXbow.visible = false;
      slots.rangedMount.add(offXbow);

      var ammoPack = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.37, 0.20), darkMetalMat);
      ammoPack.position.set(0, 0.06, -0.22);
      var gear = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.032, 6, 10), accentMat);
      gear.position.set(0, 0.06, -0.34);
      slots.backSlot.add(ammoPack, gear);

      parts.mainCrossbow = mainXbow;
      parts.offhandCrossbow = offXbow;
      parts.alignBase = mainXbow.userData.alignBase;
      parts.alignTip = mainXbow.userData.alignTip;
      parts.offAlignBase = offXbow.userData.alignBase;
      parts.offAlignTip = offXbow.userData.alignTip;
    } else if (weaponId === 'ranged_magicbow') {
      // Phase 4B.5 Thickened Crystal-Metal Magic Bow + Armored Outer Limb Ribs + 4 Floating Faceted Crystal Wings + Energy Arrow
      var magicGlowMat = new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.94 });
      var magicCoreMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.98 });
      var mbow = new THREE.Group();

      var gripCore = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.26, 6), darkMetalMat);
      var focusCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), magicGlowMat);
      focusCrystal.position.set(0, 0, 0.10);
      // Batch thickened upper/lower sculpted metallic-crystal bow limbs + dark-metal outer brace ribs
      var mbLimbInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.082, 0.64, 6), accentMat, 2);
      wd.position.set(0, 0.31, -0.095); wd.rotation.set(-0.32, 0, 0); wd.scale.set(1, 1, 1); wd.updateMatrix(); mbLimbInst.setMatrixAt(0, wd.matrix);
      wd.position.set(0, -0.31, -0.095); wd.rotation.set(Math.PI + 0.32, 0, 0); wd.updateMatrix(); mbLimbInst.setMatrixAt(1, wd.matrix);
      mbLimbInst.instanceMatrix.needsUpdate = true;
      var mbRibInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.44, 0.06), darkMetalMat, 2);
      wd.position.set(0, 0.24, -0.03); wd.rotation.set(-0.32, 0, 0); wd.scale.set(1, 1, 1); wd.updateMatrix(); mbRibInst.setMatrixAt(0, wd.matrix);
      wd.position.set(0, -0.24, -0.03); wd.rotation.set(0.32, 0, 0); wd.updateMatrix(); mbRibInst.setMatrixAt(1, wd.matrix);
      mbRibInst.instanceMatrix.needsUpdate = true;
      var mbTipInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.066, 0), magicCoreMat, 2);
      wd.position.set(0, 0.56, -0.19); wd.rotation.set(0, 0, 0); wd.scale.set(1, 1, 1); wd.updateMatrix(); mbTipInst.setMatrixAt(0, wd.matrix);
      wd.position.set(0, -0.56, -0.19); wd.updateMatrix(); mbTipInst.setMatrixAt(1, wd.matrix);
      mbTipInst.instanceMatrix.needsUpdate = true;

      // Two pairs of gently floating luminous crystal wings flanking upper & lower bow limbs
      var wingOffsets = [
        { x: 0.16, y: 0.37, z: -0.05, rz: -0.45 },
        { x: -0.16, y: 0.37, z: -0.05, rz: 0.45 },
        { x: 0.16, y: -0.37, z: -0.05, rz: 0.45 },
        { x: -0.16, y: -0.37, z: -0.05, rz: -0.45 }
      ];
      for (var wi = 0; wi < wingOffsets.length; wi++) {
        var wo = wingOffsets[wi];
        var wing = new THREE.Mesh(new THREE.OctahedronGeometry(0.088, 0), magicGlowMat);
        wing.scale.set(0.48, 1.92, 0.72);
        wing.position.set(wo.x, wo.y, wo.z);
        wing.rotation.z = wo.rz;
        wing.userData = { baseY: wo.y, phase: wi * 1.57 };
        mbow.add(wing);
        parts.magicWings.push(wing);
      }

      var mStrTop = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.56, 5), magicGlowMat);
      mStrTop.position.set(0, 0.28, -0.19);
      var mStrBot = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.56, 5), magicGlowMat);
      mStrBot.position.set(0, -0.28, -0.19);

      var mArrow = createEnergyArrowMeshGroup(THREE, magicGlowMat, magicCoreMat, 1.06);
      mArrow.position.set(0, 0, -0.19);
      mArrow.visible = false;

      var drawSpark = new THREE.Group();
      var spCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.048, 0), magicCoreMat);
      var spRayX = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.018, 0.018), magicGlowMat);
      var spRayY = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.15, 0.018), magicGlowMat);
      drawSpark.add(spCore, spRayX, spRayY);
      drawSpark.position.set(0, 0, -0.19);
      drawSpark.visible = false;

      var mNockMarker = new THREE.Object3D();
      mNockMarker.position.set(0, 0, -0.19);
      var mGripMarker = new THREE.Object3D();
      mGripMarker.position.set(0, 0, 0);
      var mbMarkers = createAlignMarkers(THREE, mbow, 0, 0, -0.19, 0, 0, 0.88);

      mbow.add(gripCore, focusCrystal, mbLimbInst, mbRibInst, mbTipInst, mStrTop, mStrBot, mArrow, drawSpark, mNockMarker, mGripMarker);
      mbow.position.set(0.02, 0.06, 0.68);
      slots.rangedMount.add(mbow);

      var halo = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.028, 6, 18), magicGlowMat);
      halo.position.set(0, 0.26, -0.24);
      slots.backSlot.add(halo);

      parts.magicBowGroup = mbow;
      parts.magicStringTop = mStrTop;
      parts.magicStringBot = mStrBot;
      parts.magicArrow = mArrow;
      parts.drawSpark = drawSpark;
      parts.magicGlowMat = magicGlowMat;
      parts.magicCoreMat = magicCoreMat;
      parts.alignBase = mbMarkers.base;
      parts.alignTip = mbMarkers.tip;
      parts.bowGripMarker = mGripMarker;
      parts.nockMarker = mNockMarker;
    }

    return parts;
  }

  // ==================== 3-3.5 HEAD-TALL CHIBI HERO RIG (2-SEGMENT LIMBS + ANTI-CLIP IK) ====================
  function createCharacterRig(opts) {
    var THREE = window.THREE;
    if (!THREE) throw new Error('THREE is not loaded when createCharacterRig was called');

    var config = opts || {};
    var currentGender = config.gender === 'female' ? 'female' : 'male';
    var currentWeaponId = config.weaponId || 'melee_shield';
    var currentSkinId = config.skinId || 'default';
    var currentColors = {
      hairColor: (config.colors && config.colors.hairColor) || '#3b2f2f',
      outfitColor: (config.colors && config.colors.outfitColor) || '#2d5a88'
    };

    var root = new THREE.Group();
    root.name = 'root';

    var proceduralRoot = new THREE.Group();
    proceduralRoot.name = 'proceduralRoot';
    root.add(proceduralRoot);

    // Chibi figurine proportions: pelvis at y=0.76, torso h=0.52, rounded head h=0.54 -> ~1.84m (~3.35 heads tall!)
    var pelvis = new THREE.Group();
    pelvis.name = 'pelvis';
    pelvis.position.y = 0.76;
    proceduralRoot.add(pelvis);

    var torso = new THREE.Group();
    torso.name = 'torso';
    pelvis.add(torso);

    // Layered Figurine PBR Materials (subtle resting contour lift keeps hero legible even in deep shadow corners!)
    var baseRimHex = 0x1a2436;
    var baseRimInt = 0.24;
    var skinMat = new THREE.MeshStandardMaterial({ color: 0xf7cfa8, roughness: 0.80, metalness: 0.04, emissive: 0x2a1d14, emissiveIntensity: 0.18 });
    var hairMat = new THREE.MeshStandardMaterial({ color: currentColors.hairColor, roughness: 0.72, metalness: 0.06, emissive: 0x161a24, emissiveIntensity: 0.16 });
    var outfitMat = new THREE.MeshStandardMaterial({ color: currentColors.outfitColor, roughness: 0.82, metalness: 0.05, emissive: baseRimHex, emissiveIntensity: baseRimInt });
    var armorMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.30, metalness: 0.68, emissive: 0x1e293b, emissiveIntensity: 0.26 });
    var trimMat = new THREE.MeshStandardMaterial({ color: 0xe6c36e, roughness: 0.28, metalness: 0.74, emissive: 0x3b2c0a, emissiveIntensity: 0.22 });
    var darkMat = new THREE.MeshStandardMaterial({ color: 0x2b303d, roughness: 0.78, metalness: 0.08, emissive: 0x111827, emissiveIntensity: 0.15 });
    var flashableMaterials = [skinMat, hairMat, outfitMat, armorMat, trimMat, darkMat];
    var restEmissives = [
      { hex: 0x2a1d14, int: 0.18 },
      { hex: 0x161a24, int: 0.16 },
      { hex: baseRimHex, int: baseRimInt },
      { hex: 0x1e293b, int: 0.26 },
      { hex: 0x3b2c0a, int: 0.22 },
      { hex: 0x111827, int: 0.15 }
    ];

    // Subtle personal contour follow-light (low radius so hero stays sculpted & bright in dark dungeon corners; counts toward <= 3 scene PointLight budget!)
    if (config.enableHeroLight !== false) {
      var heroRimLight = new THREE.PointLight(
        config.heroLightColor !== undefined ? config.heroLightColor : 0xdbeafe,
        config.heroLightIntensity !== undefined ? config.heroLightIntensity : 0.62,
        4.6,
        1.9
      );
      heroRimLight.position.set(0, 1.55, 0.55);
      root.add(heroRimLight);
    }

    // Ground contact shadow is rendered by soft radial heroContactAO below (eliminates harsh double-disc overlap & saves 2 DC per room!)

    // Sculpted layered torso (Phase 4B.5: core cloth + sculpted breastplate + batched embossed chest relief, hip tassets/faulds & collar/belt trim!)
    var chestMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.50, 0.25), outfitMat);
    chestMesh.position.y = 0.27;
    chestMesh.castShadow = true;
    torso.add(chestMesh);

    var torsoArmorGroup = new THREE.Group();
    torsoArmorGroup.name = 'torsoArmorLayer';

    var armorD = new THREE.Object3D();
    // 7 Batched forged-armor pieces: main breastplate + twin angled pectoral bevels + 4 layered waist tasset/fauld plates (1 DC!)
    var torsoArmorInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), armorMat, 7);
    armorD.position.set(0.11, 0.38, 0.142); armorD.rotation.set(0, -0.14, 0.12); armorD.scale.set(0.18, 0.14, 0.045); armorD.updateMatrix(); torsoArmorInst.setMatrixAt(0, armorD.matrix);
    armorD.position.set(-0.11, 0.38, 0.142); armorD.rotation.set(0, 0.14, -0.12); armorD.scale.set(0.18, 0.14, 0.045); armorD.updateMatrix(); torsoArmorInst.setMatrixAt(1, armorD.matrix);
    armorD.position.set(0.21, -0.04, 0.055); armorD.rotation.set(0.06, -0.18, 0.16); armorD.scale.set(0.145, 0.21, 0.16); armorD.updateMatrix(); torsoArmorInst.setMatrixAt(2, armorD.matrix);
    armorD.position.set(-0.21, -0.04, 0.055); armorD.rotation.set(0.06, 0.18, -0.16); armorD.scale.set(0.145, 0.21, 0.16); armorD.updateMatrix(); torsoArmorInst.setMatrixAt(3, armorD.matrix);
    armorD.position.set(0.19, -0.03, -0.075); armorD.rotation.set(-0.08, 0.15, 0.14); armorD.scale.set(0.15, 0.19, 0.13); armorD.updateMatrix(); torsoArmorInst.setMatrixAt(4, armorD.matrix);
    armorD.position.set(-0.19, -0.03, -0.075); armorD.rotation.set(-0.08, -0.15, -0.14); armorD.scale.set(0.15, 0.19, 0.13); armorD.updateMatrix(); torsoArmorInst.setMatrixAt(5, armorD.matrix);
    armorD.position.set(0, 0.34, 0.01); armorD.rotation.set(0, 0, 0); armorD.scale.set(0.42, 0.30, 0.28); armorD.updateMatrix(); torsoArmorInst.setMatrixAt(6, armorD.matrix);
    torsoArmorInst.instanceMatrix.needsUpdate = true;
    torsoArmorGroup.add(torsoArmorInst);

    // 8 Batched metallic gold/accent trim inlays: belt buckle + V-chest chevron ribs + center crest + waist tasset trims + collar rim + cloak shoulder bar (1 DC!)
    var torsoTrimInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), trimMat, 8);
    armorD.position.set(0, 0.06, 0.15); armorD.rotation.set(0, 0, 0); armorD.scale.set(0.13, 0.105, 0.065); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(0, armorD.matrix);
    armorD.position.set(0.10, 0.34, 0.158); armorD.rotation.set(0, 0, 0.42); armorD.scale.set(0.17, 0.032, 0.028); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(1, armorD.matrix);
    armorD.position.set(-0.10, 0.34, 0.158); armorD.rotation.set(0, 0, -0.42); armorD.scale.set(0.17, 0.032, 0.028); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(2, armorD.matrix);
    armorD.position.set(0, 0.33, 0.164); armorD.rotation.set(0, 0, Math.PI * 0.25); armorD.scale.set(0.085, 0.085, 0.034); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(3, armorD.matrix);
    armorD.position.set(0.22, -0.13, 0.062); armorD.rotation.set(0.06, -0.18, 0.16); armorD.scale.set(0.155, 0.034, 0.17); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(4, armorD.matrix);
    armorD.position.set(-0.22, -0.13, 0.062); armorD.rotation.set(0.06, 0.18, -0.16); armorD.scale.set(0.155, 0.034, 0.17); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(5, armorD.matrix);
    armorD.position.set(0, 0.515, 0); armorD.rotation.set(0, Math.PI * 0.25, 0); armorD.scale.set(0.32, 0.085, 0.32); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(6, armorD.matrix);
    armorD.position.set(0, 0.455, -0.155); armorD.rotation.set(0, 0, 0); armorD.scale.set(0.50, 0.062, 0.064); armorD.updateMatrix(); torsoTrimInst.setMatrixAt(7, armorD.matrix);
    torsoTrimInst.instanceMatrix.needsUpdate = true;
    torsoArmorGroup.add(torsoTrimInst);
    torso.add(torsoArmorGroup);

    var beltMesh = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.115, 0.285), darkMat);
    beltMesh.position.y = 0.06;
    torso.add(beltMesh);

    // Phase 4B.5 Sculpted Faceted Metallic Pauldrons (compact upper-cap envelope preserves ShieldDot & pauldronLBoxWorld zero-overlap!)
    function createPauldron(sideSign) {
      var pg = new THREE.Group();
      var base = new THREE.Mesh(new THREE.DodecahedronGeometry(0.138, 0), armorMat);
      base.scale.set(0.96, 0.50, 0.96);
      base.position.y = 0.062;
      var rim = new THREE.Mesh(new THREE.TorusGeometry(0.130, 0.023, 5, 10), trimMat);
      rim.rotation.x = Math.PI * 0.5;
      rim.position.y = 0.015;
      pg.add(base, rim);
      pg.position.set(sideSign * 0.32, 0.48, 0);
      pg.rotation.z = -sideSign * 0.22;
      return pg;
    }
    var pauldronL = createPauldron(1);
    var pauldronR = createPauldron(-1);
    torso.add(pauldronL, pauldronR);

    // Phase 4B.5 3-Segment Sculpted Velocity-Driven Flowing Dynamic Cloak (capeUpper -> capeMid -> capeLower, zero body clip!)
    var capeMat = new THREE.MeshStandardMaterial({ color: currentColors.outfitColor, roughness: 0.70, metalness: 0.16 });
    var capeTrimMat = new THREE.MeshStandardMaterial({ color: 0xf5c542, roughness: 0.26, metalness: 0.78, emissive: 0x000000, emissiveIntensity: 0 });
    var capeUpper = new THREE.Group();
    capeUpper.name = 'heroDynamicCloak';
    capeUpper.position.set(0, 0.47, -0.155);
    var capeTopMesh = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.27, 0.048), capeMat);
    capeTopMesh.position.y = -0.135;
    capeUpper.add(capeTopMesh);
    var capeMid = new THREE.Group();
    capeMid.position.set(0, -0.255, 0);
    var capeMidMesh = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.26, 0.042), capeMat);
    capeMidMesh.position.y = -0.13;
    capeMid.add(capeMidMesh);
    var capeLower = new THREE.Group();
    capeLower.position.set(0, -0.245, 0);
    var capeBotMesh = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.25, 0.038), capeMat);
    capeBotMesh.position.y = -0.125;
    var capeBotTrim = new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.056, 0.048), capeTrimMat);
    capeBotTrim.position.y = -0.24;
    capeLower.add(capeBotMesh, capeBotTrim);
    capeMid.add(capeLower);
    capeUpper.add(capeMid);
    torso.add(capeUpper);

    // Female pleated battle skirt
    var skirtMesh = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.36, 10), outfitMat);
    skirtMesh.position.set(0, -0.12, 0);
    torso.add(skirtMesh);

    // Chibi Rounded Head + Dual-Tone Luminous Eyes + Eyebrows + Gender-Differentiated Layered Hair
    var head = new THREE.Group();
    head.name = 'head';
    head.position.set(0, 0.58, 0);
    torso.add(head);

    var headMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.27, 1), skinMat);
    headMesh.scale.set(1.04, 0.96, 0.98);
    headMesh.position.y = 0.22;
    headMesh.castShadow = true;
    head.add(headMesh);

    // Bright dual-tone chibi eyes with specular glint & expressive brows (batched into 4 InstancedMeshes — saves 4 DC per hero!)
    var eyeIrisMat = new THREE.MeshBasicMaterial({ color: 0x2563eb });
    var eyePupilMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    var eyeGlintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    var browMat = new THREE.MeshStandardMaterial({ color: currentColors.hairColor, roughness: 0.8 });

    var heroDummy = new THREE.Object3D();
    var eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.21, 0.245);
    var irisInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.075, 0.095, 0.025), eyeIrisMat, 2);
    var pupilInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.042, 0.055, 0.030), eyePupilMat, 2);
    var glintInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.022, 0.024, 0.032), eyeGlintMat, 2);
    var browInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.088, 0.022, 0.025), browMat, 2);
    for (var ei = 0; ei < 2; ei++) {
      var sideSign = ei === 0 ? 1 : -1;
      heroDummy.position.set(sideSign * 0.105, 0, 0); heroDummy.rotation.set(0, 0, 0); heroDummy.scale.set(1, 1, 1); heroDummy.updateMatrix();
      irisInst.setMatrixAt(ei, heroDummy.matrix);
      heroDummy.position.set(sideSign * 0.105, -0.008, 0.004); heroDummy.updateMatrix();
      pupilInst.setMatrixAt(ei, heroDummy.matrix);
      heroDummy.position.set(sideSign * 0.105 + 0.018 * sideSign, 0.022, 0.006); heroDummy.updateMatrix();
      glintInst.setMatrixAt(ei, heroDummy.matrix);
      heroDummy.position.set(sideSign * 0.105, 0.078, 0.004); heroDummy.rotation.set(0, 0, -sideSign * 0.12); heroDummy.updateMatrix();
      browInst.setMatrixAt(ei, heroDummy.matrix);
    }
    irisInst.instanceMatrix.needsUpdate = true;
    pupilInst.instanceMatrix.needsUpdate = true;
    glintInst.instanceMatrix.needsUpdate = true;
    browInst.instanceMatrix.needsUpdate = true;
    eyesGroup.add(irisInst, pupilInst, glintInst, browInst);
    head.add(eyesGroup);

    // Layered Hair Cap
    var hairCrown = new THREE.Mesh(new THREE.SphereGeometry(0.285, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
    hairCrown.scale.set(1.06, 0.98, 1.05);
    hairCrown.position.set(0, 0.25, -0.02);
    head.add(hairCrown);

    // Male layered spiky bangs & swept rear spikes (batched into 1 InstancedMesh — saves 5 DC!)
    var maleHairGroup = new THREE.Group();
    var maleSpikesInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.092, 0.25, 4), hairMat, 6);
    var mIdx = 0;
    for (var mb = -1; mb <= 1; mb++) {
      heroDummy.position.set(mb * 0.10, 0.36, 0.22);
      heroDummy.rotation.set(1.15, mb * 0.22, -mb * 0.28);
      heroDummy.scale.set(0.92, 0.88, 0.92);
      heroDummy.updateMatrix();
      maleSpikesInst.setMatrixAt(mIdx++, heroDummy.matrix);
      heroDummy.position.set(mb * 0.11, 0.24, -0.26);
      heroDummy.rotation.set(-1.1, 0, -mb * 0.22);
      heroDummy.scale.set(1.08, 1.12, 1.08);
      heroDummy.updateMatrix();
      maleSpikesInst.setMatrixAt(mIdx++, heroDummy.matrix);
    }
    maleSpikesInst.instanceMatrix.needsUpdate = true;
    maleHairGroup.add(maleSpikesInst);
    head.add(maleHairGroup);

    // Female layered curved bangs + side locks (batched into 1 InstancedMesh — saves 3 DC!) + animated high ponytail
    var femaleHairGroup = new THREE.Group();
    var femaleLocksInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), hairMat, 4);
    heroDummy.position.set(0.10, 0.35, 0.22); heroDummy.rotation.set(0, 0, -0.25); heroDummy.scale.set(0.18, 0.14, 0.10); heroDummy.updateMatrix(); femaleLocksInst.setMatrixAt(0, heroDummy.matrix);
    heroDummy.position.set(-0.10, 0.35, 0.22); heroDummy.rotation.set(0, 0, 0.25); heroDummy.scale.set(0.18, 0.14, 0.10); heroDummy.updateMatrix(); femaleLocksInst.setMatrixAt(1, heroDummy.matrix);
    heroDummy.position.set(0.25, 0.14, 0.08); heroDummy.rotation.set(0, 0, 0); heroDummy.scale.set(0.085, 0.30, 0.12); heroDummy.updateMatrix(); femaleLocksInst.setMatrixAt(2, heroDummy.matrix);
    heroDummy.position.set(-0.25, 0.14, 0.08); heroDummy.rotation.set(0, 0, 0); heroDummy.scale.set(0.085, 0.30, 0.12); heroDummy.updateMatrix(); femaleLocksInst.setMatrixAt(3, heroDummy.matrix);
    femaleLocksInst.instanceMatrix.needsUpdate = true;
    var hairBand = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.022, 6, 10), trimMat);
    hairBand.position.set(0, 0.34, -0.26);
    hairBand.rotation.x = 0.6;
    var ponytailPivot = new THREE.Group();
    ponytailPivot.position.set(0, 0.34, -0.28);
    var tailMain = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.48, 7), hairMat);
    tailMain.position.set(0, -0.18, -0.12);
    tailMain.rotation.x = 2.45;
    ponytailPivot.add(tailMain);
    femaleHairGroup.add(femaleLocksInst, hairBand, ponytailPivot);
    head.add(femaleHairGroup);

    // Phase 4B.5 Option A: Role-Specific Semi-Open Hero Headgear (preserves eyes, face & custom hair color; zero allocations on weapon switch!)
    // 1) Melee Headgear: Faceted Open Forged-Steel Knight War-Circlet / Half-Helm Crown w/ Temple Guards & Crest Gem (2 batched InstancedMeshes + 1 crest gem!)
    var meleeHeadgearGroup = new THREE.Group();
    meleeHeadgearGroup.name = 'melee_war_circlet';
    var mhPlateInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), armorMat, 4);
    heroDummy.position.set(0, 0.355, 0.245); heroDummy.rotation.set(-0.18, 0, 0); heroDummy.scale.set(0.44, 0.082, 0.075); heroDummy.updateMatrix(); mhPlateInst.setMatrixAt(0, heroDummy.matrix);
    heroDummy.position.set(0.265, 0.245, 0.13); heroDummy.rotation.set(0.10, 0.36, -0.12); heroDummy.scale.set(0.068, 0.22, 0.19); heroDummy.updateMatrix(); mhPlateInst.setMatrixAt(1, heroDummy.matrix);
    heroDummy.position.set(-0.265, 0.245, 0.13); heroDummy.rotation.set(0.10, -0.36, 0.12); heroDummy.scale.set(0.068, 0.22, 0.19); heroDummy.updateMatrix(); mhPlateInst.setMatrixAt(2, heroDummy.matrix);
    heroDummy.position.set(0, 0.45, 0.02); heroDummy.rotation.set(0.12, 0, 0); heroDummy.scale.set(0.085, 0.095, 0.46); heroDummy.updateMatrix(); mhPlateInst.setMatrixAt(3, heroDummy.matrix);
    mhPlateInst.instanceMatrix.needsUpdate = true;
    var mhTrimInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), trimMat, 4);
    heroDummy.position.set(0, 0.382, 0.262); heroDummy.rotation.set(-0.18, 0, 0); heroDummy.scale.set(0.47, 0.034, 0.048); heroDummy.updateMatrix(); mhTrimInst.setMatrixAt(0, heroDummy.matrix);
    heroDummy.position.set(0.26, 0.39, 0.17); heroDummy.rotation.set(0.15, -0.45, -0.58); heroDummy.scale.set(0.19, 0.058, 0.042); heroDummy.updateMatrix(); mhTrimInst.setMatrixAt(1, heroDummy.matrix);
    heroDummy.position.set(-0.26, 0.39, 0.17); heroDummy.rotation.set(0.15, 0.45, 0.58); heroDummy.scale.set(0.19, 0.058, 0.042); heroDummy.updateMatrix(); mhTrimInst.setMatrixAt(2, heroDummy.matrix);
    heroDummy.position.set(0, 0.37, 0.292); heroDummy.rotation.set(-0.12, 0, Math.PI * 0.25); heroDummy.scale.set(0.088, 0.088, 0.048); heroDummy.updateMatrix(); mhTrimInst.setMatrixAt(3, heroDummy.matrix);
    mhTrimInst.instanceMatrix.needsUpdate = true;
    meleeHeadgearGroup.add(mhPlateInst, mhTrimInst);
    head.add(meleeHeadgearGroup);

    // 2) Ranged Headgear (Phase 4B.6): High-Contrast Sculpted Ranger Half-Hood w/ Dark Charcoal Inner Shadow Lining,
    // Crisp Metallic Outer Trim Piping, Darkened Hood Fabric (-20% vs outfit), Recessed Front Brim (zero bang/hair clip) & Auto-Contrast Swept Feather!
    var hoodFabricMat = new THREE.MeshStandardMaterial({ color: 0x172b46, roughness: 0.78, metalness: 0.14 });
    var hoodLiningMat = new THREE.MeshStandardMaterial({ color: 0x11141c, roughness: 0.94, metalness: 0.05 });
    var hoodRimMat = new THREE.MeshStandardMaterial({ color: 0xe0bc68, roughness: 0.26, metalness: 0.78, emissive: 0x000000 });
    var hoodFeatherMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.34, metalness: 0.16, emissive: 0xea580c, emissiveIntensity: 0.48 });
    var rangedHeadgearGroup = new THREE.Group();
    rangedHeadgearGroup.name = 'ranged_ranger_hood';
    var rHoodCowl = new THREE.Mesh(new THREE.SphereGeometry(0.324, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), hoodFabricMat);
    rHoodCowl.scale.set(1.07, 0.97, 1.15);
    rHoodCowl.position.set(0, 0.258, -0.090);
    rHoodCowl.rotation.x = -0.32;
    var rHoodLining = new THREE.Mesh(new THREE.TorusGeometry(0.294, 0.042, 6, 16, Math.PI * 1.22), hoodLiningMat);
    rHoodLining.name = 'ranged_hood_inner_lining';
    rHoodLining.position.set(0, 0.286, 0.090);
    rHoodLining.rotation.set(0.44, 0, -Math.PI * 0.11);
    var rHoodRim = new THREE.Mesh(new THREE.TorusGeometry(0.312, 0.022, 6, 16, Math.PI * 1.18), hoodRimMat);
    rHoodRim.name = 'ranged_hood_outer_trim';
    rHoodRim.position.set(0, 0.298, 0.104);
    rHoodRim.rotation.set(0.44, 0, -Math.PI * 0.09);
    var rFeatherInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.056, 0.42, 5), hoodFeatherMat, 2);
    rFeatherInst.name = 'ranged_hood_contrast_feather';
    heroDummy.position.set(0.285, 0.495, -0.025); heroDummy.rotation.set(-0.46, 0.22, -0.52); heroDummy.scale.set(0.86, 1.16, 0.46); heroDummy.updateMatrix(); rFeatherInst.setMatrixAt(0, heroDummy.matrix);
    heroDummy.position.set(0.262, 0.425, -0.095); heroDummy.rotation.set(-0.72, 0.28, -0.72); heroDummy.scale.set(0.70, 0.88, 0.42); heroDummy.updateMatrix(); rFeatherInst.setMatrixAt(1, heroDummy.matrix);
    rFeatherInst.instanceMatrix.needsUpdate = true;
    rangedHeadgearGroup.add(rHoodCowl, rHoodLining, rHoodRim, rFeatherInst);
    head.add(rangedHeadgearGroup);

    // TWO-SEGMENT ARTICULATED ARMS: upperArm (L1=0.31) -> elbow -> forearm (L2=0.31) -> hand!
    var ARM_L1 = 0.31;
    var ARM_L2 = 0.31;
    function createTwoSegmentArm(sideSign, namePrefix) {
      var upper = new THREE.Group();
      upper.name = namePrefix;
      upper.position.set(sideSign * 0.33, 0.45, 0);
      var upMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.068, ARM_L1 + 0.04, 7), outfitMat);
      upMesh.position.y = -ARM_L1 * 0.5;
      upper.add(upMesh);

      var elbow = new THREE.Group();
      elbow.name = namePrefix + 'Elbow';
      elbow.position.set(0, -ARM_L1, 0);
      var foreMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.056, ARM_L2 * 0.85, 7), armorMat);
      foreMesh.position.y = -ARM_L2 * 0.44;
      var cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.068, 0.06, 7), trimMat);
      cuff.position.y = -ARM_L2 * 0.16;
      var hand = new THREE.Mesh(new THREE.DodecahedronGeometry(0.075, 0), skinMat);
      hand.position.y = -ARM_L2;
      elbow.add(foreMesh, cuff, hand);
      upper.add(elbow);
      torso.add(upper);

      return { upper: upper, elbow: elbow, hand: hand };
    }

    var armLObj = createTwoSegmentArm(1, 'armL');
    var armRObj = createTwoSegmentArm(-1, 'armR');
    var armL = armLObj.upper;
    var elbowL = armLObj.elbow;
    var handL = armLObj.hand;
    var armR = armRObj.upper;
    var elbowR = armRObj.elbow;
    var handR = armRObj.hand;

    // TWO-SEGMENT LEGS (thigh -> knee -> greave + boot)
    function createTwoSegmentLeg(sideSign, namePrefix) {
      var thigh = new THREE.Group();
      thigh.name = namePrefix;
      thigh.position.set(sideSign * 0.14, -0.02, 0);
      var thighMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.082, 0.36, 7), darkMat);
      thighMesh.position.y = -0.18;
      thigh.add(thighMesh);

      var knee = new THREE.Group();
      knee.position.set(0, -0.35, 0);
      var kneePad = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.12, 0.13), trimMat);
      kneePad.position.set(0, 0.01, 0.05);
      var shinMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.076, 0.28, 7), armorMat);
      shinMesh.position.y = -0.14;
      var boot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.15, 0.25), darkMat);
      boot.position.set(0, -0.32, 0.04);
      knee.add(kneePad, shinMesh, boot);
      thigh.add(knee);
      pelvis.add(thigh);
      return { thigh: thigh, knee: knee };
    }
    var legLObj = createTwoSegmentLeg(1, 'legL');
    var legRObj = createTwoSegmentLeg(-1, 'legR');
    var legL = legLObj.thigh;
    var kneeL = legLObj.knee;
    var legR = legRObj.thigh;
    var kneeR = legRObj.knee;

    // Weapon slots mounted cleanly on forearm hands & root-aligned rangedMount!
    var weaponRightSlot = new THREE.Group();
    weaponRightSlot.name = 'weaponRightSlot';
    weaponRightSlot.position.set(0, -ARM_L2, 0.03);
    elbowR.add(weaponRightSlot);

    var weaponLeftSlot = new THREE.Group();
    weaponLeftSlot.name = 'weaponLeftSlot';
    weaponLeftSlot.position.set(0, -ARM_L2, 0.03);
    elbowL.add(weaponLeftSlot);

    // Shield mounted cleanly on forearmL (elbowL) — angled strictly forward, zero shoulder overlap!
    var shieldSlot = new THREE.Group();
    shieldSlot.name = 'shieldSlot';
    shieldSlot.position.set(0, -0.18, 0.11);
    elbowL.add(shieldSlot);

    var twoHandSlot = new THREE.Group();
    twoHandSlot.name = 'twoHandSlot';
    twoHandSlot.position.set(0, 0.30, 0.26);
    torso.add(twoHandSlot);

    // Character-root-aligned ranged weapon mount (child of pelvis, decoupled from torso Y-twist & arm pitch!)
    var rangedMount = new THREE.Group();
    rangedMount.name = 'rangedMount';
    rangedMount.position.set(0, 0.42, 0);
    pelvis.add(rangedMount);

    var backSlot = new THREE.Group();
    backSlot.name = 'backSlot';
    backSlot.position.set(0, 0.34, -0.06);
    torso.add(backSlot);

    var trailVfxEmitter = new THREE.Group();
    trailVfxEmitter.name = 'trailVfxEmitter';
    trailVfxEmitter.position.set(0, 0.62, 0.72);
    torso.add(trailVfxEmitter);

    var auraRing = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.80, 24),
      new THREE.MeshBasicMaterial({ color: 0xf5c542, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false })
    );
    auraRing.rotation.x = -Math.PI * 0.5;
    auraRing.position.y = 0.06;
    auraRing.visible = false;
    root.add(auraRing);

    // Phase 2.11 / 4A.4: Grounded Soft Contact AO Disc + Sword & Shield E Hexagonal Holy Shield Wall
    var rigGlowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', null);
    var heroContactAo = new THREE.Mesh(
      new THREE.PlaneGeometry(1.72, 1.72),
      new THREE.MeshBasicMaterial({ map: rigGlowTex, color: 0x020408, transparent: true, opacity: 0.56, depthWrite: false })
    );
    heroContactAo.rotation.x = -Math.PI * 0.5;
    heroContactAo.position.y = 0.019;
    heroContactAo.name = 'heroContactAO';
    root.add(heroContactAo);

    var bastionGroup = new THREE.Group();
    bastionGroup.name = 'bastionDome';
    var bastionDome = new THREE.Mesh(
      new THREE.CylinderGeometry(1.18, 1.18, 1.72, 6, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.18, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    bastionDome.position.y = 0.96;
    var bastionCap = new THREE.Mesh(
      new THREE.CircleGeometry(1.18, 6),
      new THREE.MeshBasicMaterial({ color: 0xffe082, transparent: true, opacity: 0.12, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    bastionCap.rotation.x = -Math.PI * 0.5;
    bastionCap.position.y = 1.82;
    var bastionWire = new THREE.Mesh(
      new THREE.CylinderGeometry(1.22, 1.22, 1.76, 6, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfff59d, transparent: true, opacity: 0.58, wireframe: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    bastionWire.position.y = 0.96;
    var bastionBandA = new THREE.Mesh(
      new THREE.TorusGeometry(1.26, 0.036, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xfff176, transparent: true, opacity: 0.80, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    bastionBandA.position.y = 1.05;
    bastionBandA.rotation.set(Math.PI * 0.42, 0, 0.24);
    var bastionBandB = new THREE.Mesh(
      new THREE.TorusGeometry(1.15, 0.028, 6, 18),
      new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    bastionBandB.position.y = 0.86;
    bastionBandB.rotation.set(-Math.PI * 0.40, 0, -0.28);
    var bastionRuneRing = new THREE.Mesh(
      new THREE.PlaneGeometry(3.0, 3.0),
      new THREE.MeshBasicMaterial({ map: rigGlowTex, color: 0xffd54f, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    bastionRuneRing.rotation.x = -Math.PI * 0.5;
    bastionRuneRing.position.y = 0.07;
    bastionGroup.add(bastionDome, bastionCap, bastionWire, bastionBandA, bastionBandB, bastionRuneRing);
    bastionGroup.visible = false;
    root.add(bastionGroup);

    // Phase 2.11: Dualblade E Crimson Blood-Cyclone Aura (AdditiveBlending)
    var frenzyGroup = new THREE.Group();
    frenzyGroup.name = 'frenzyCyclone';
    var frenzyBandA = new THREE.Mesh(
      new THREE.TorusGeometry(0.94, 0.044, 6, 18),
      new THREE.MeshBasicMaterial({ color: 0xff1744, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    frenzyBandA.position.y = 0.78;
    frenzyBandA.rotation.set(Math.PI * 0.42, 0, 0.28);
    var frenzyBandB = new THREE.Mesh(
      new THREE.TorusGeometry(0.76, 0.034, 6, 16),
      new THREE.MeshBasicMaterial({ color: 0xff6b81, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    frenzyBandB.position.y = 1.18;
    frenzyBandB.rotation.set(-Math.PI * 0.44, 0, -0.32);
    var frenzyGround = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 2.5),
      new THREE.MeshBasicMaterial({ map: rigGlowTex, color: 0xff1744, transparent: true, opacity: 0.58, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    frenzyGround.rotation.x = -Math.PI * 0.5;
    frenzyGround.position.y = 0.08;
    var frenzyBlades = new THREE.Group();
    frenzyBlades.position.y = 0.92;
    var fBladeGeo = new THREE.PlaneGeometry(0.28, 0.72);
    var fBladeMat = new THREE.MeshBasicMaterial({ map: rigGlowTex, color: 0xff2a55, transparent: true, opacity: 0.84, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    for (var fbi = 0; fbi < 4; fbi++) {
      var fbAng = (fbi / 4) * Math.PI * 2;
      var fbMesh = new THREE.Mesh(fBladeGeo, fBladeMat);
      fbMesh.position.set(Math.cos(fbAng) * 0.92, (fbi % 2 === 0 ? 0.14 : -0.14), Math.sin(fbAng) * 0.92);
      fbMesh.rotation.set(Math.PI * 0.5, 0, -fbAng);
      frenzyBlades.add(fbMesh);
    }
    frenzyGroup.add(frenzyBandA, frenzyBandB, frenzyGround, frenzyBlades);
    frenzyGroup.visible = false;
    root.add(frenzyGroup);

    // Phase 3B.3: Persistent Ground Pulsing Rescue Ring (visible whenever actor is DOWNED; shifts red -> emerald as revive fills)
    var rescueRingGroup = new THREE.Group();
    rescueRingGroup.name = 'rescueRing';
    var rescueRingMat = new THREE.MeshBasicMaterial({
      color: 0xef4444, transparent: true, opacity: 0.84, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    var rescueRingMesh = new THREE.Mesh(new THREE.RingGeometry(1.48, 1.85, 32), rescueRingMat);
    rescueRingMesh.rotation.x = -Math.PI * 0.5;
    rescueRingMesh.position.y = 0.08;
    var rescueTorusMat = new THREE.MeshBasicMaterial({
      color: 0xf87171, transparent: true, opacity: 0.90,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    var rescueTorusMesh = new THREE.Mesh(new THREE.TorusGeometry(1.80, 0.055, 6, 32), rescueTorusMat);
    rescueTorusMesh.rotation.x = Math.PI * 0.5;
    rescueTorusMesh.position.y = 0.10;
    var rescueGlowMat = new THREE.MeshBasicMaterial({
      map: rigGlowTex, color: 0xef4444, transparent: true, opacity: 0.42, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    var rescueGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 3.8), rescueGlowMat);
    rescueGlowMesh.rotation.x = -Math.PI * 0.5;
    rescueGlowMesh.position.y = 0.06;
    rescueRingGroup.add(rescueGlowMesh, rescueRingMesh, rescueTorusMesh);
    rescueRingGroup.visible = false;
    root.add(rescueRingGroup);

    var slots = {
      root: root,
      pelvis: pelvis,
      torso: torso,
      head: head,
      armL: armL,
      elbowL: elbowL,
      armR: armR,
      elbowR: elbowR,
      legL: legL,
      legR: legR,
      backSlot: backSlot,
      twoHandSlot: twoHandSlot,
      rangedMount: rangedMount,
      weaponRightSlot: weaponRightSlot,
      weaponLeftSlot: weaponLeftSlot,
      shieldSlot: shieldSlot,
      trailVfxEmitter: trailVfxEmitter
    };

    // Pre-allocated scratch math objects for zero-GC analytical 2-bone elbow IK!
    var _downVec = new THREE.Vector3(0, -1, 0);
    var _ikInvTorso = new THREE.Quaternion();
    var _ikInvUpper = new THREE.Quaternion();
    var _ikTargetT = new THREE.Vector3();
    var _ikPoleT = new THREE.Vector3();
    var _ikToT = new THREE.Vector3();
    var _ikU = new THREE.Vector3();
    var _ikPerp = new THREE.Vector3();
    var _ikElbowT = new THREE.Vector3();
    var _ikDirUp = new THREE.Vector3();
    var _ikDirLow = new THREE.Vector3();

    // Analytical 2-Bone Arm IK (shoulder -> elbow -> hand) in pelvis space!
    // Guarantees exact hand contact while flaring elbow smoothly outward along pole vector (ZERO chest clipping!)
    function solveTwoBoneArmIK(upperGrp, elbowGrp, tx, ty, tz, px, py, pz) {
      _ikInvTorso.setFromEuler(torso.rotation).invert();
      _ikTargetT.set(tx, ty, tz).applyQuaternion(_ikInvTorso);
      _ikPoleT.set(px, py, pz).applyQuaternion(_ikInvTorso);

      var S = upperGrp.position;
      _ikToT.copy(_ikTargetT).sub(S);
      var dist = _ikToT.length();
      var maxReach = ARM_L1 + ARM_L2 - 0.008;
      var minReach = 0.08;
      var clampedD = NS.utils.clamp(dist, minReach, maxReach);
      if (dist < 1e-5) _ikU.set(0, -1, 0);
      else _ikU.copy(_ikToT).divideScalar(dist);

      // Compute perpendicular bend plane direction from pole hint
      _ikPerp.copy(_ikPoleT).sub(S);
      _ikPerp.addScaledVector(_ikU, -_ikPerp.dot(_ikU));
      if (_ikPerp.lengthSq() < 1e-5) _ikPerp.set(S.x >= 0 ? 1 : -1, -0.2, 0).normalize();
      else _ikPerp.normalize();

      var cosA = NS.utils.clamp((ARM_L1 * ARM_L1 + clampedD * clampedD - ARM_L2 * ARM_L2) / (2 * ARM_L1 * clampedD), -1, 1);
      var sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

      _ikElbowT.copy(S)
        .addScaledVector(_ikU, ARM_L1 * cosA)
        .addScaledVector(_ikPerp, ARM_L1 * sinA);

      _ikDirUp.copy(_ikElbowT).sub(S).normalize();
      if (_ikDirUp.y > 0.998) _ikDirUp.set(0, 0.998, 0.063).normalize();
      upperGrp.quaternion.setFromUnitVectors(_downVec, _ikDirUp);

      _ikDirLow.copy(_ikTargetT).sub(_ikElbowT);
      if (_ikDirLow.lengthSq() < 1e-5) _ikDirLow.copy(_ikDirUp);
      else _ikDirLow.normalize();

      _ikInvUpper.copy(upperGrp.quaternion).invert();
      _ikDirLow.applyQuaternion(_ikInvUpper).normalize();
      if (_ikDirLow.y > 0.998) _ikDirLow.set(0, 0.998, 0.063).normalize();
      elbowGrp.quaternion.setFromUnitVectors(_downVec, _ikDirLow);
    }

    var weaponParts = {};
    var fxState = {
      bastion: false,
      frenzy: false,
      dualCrossbow: false,
      lightningBuff: false,
      shieldGlow: false,
      gsGlow: false,
      bowPull: 0
    };

    function applyGenderProportions(gender) {
      currentGender = gender === 'female' ? 'female' : 'male';
      if (currentGender === 'female') {
        chestMesh.scale.set(0.90, 0.96, 0.92);
        torsoArmorGroup.scale.set(0.90, 0.94, 0.92);
        armL.position.x = 0.31;
        armR.position.x = -0.31;
        pauldronL.position.x = 0.30;
        pauldronR.position.x = -0.30;
        pauldronL.scale.set(0.86, 0.86, 0.86);
        pauldronR.scale.set(0.86, 0.86, 0.86);
        skirtMesh.visible = true;
        maleHairGroup.visible = false;
        femaleHairGroup.visible = true;
      } else {
        chestMesh.scale.set(1.04, 1.0, 1.02);
        torsoArmorGroup.scale.set(1.04, 1.0, 1.02);
        armL.position.x = 0.34;
        armR.position.x = -0.34;
        pauldronL.position.x = 0.33;
        pauldronR.position.x = -0.33;
        pauldronL.scale.set(1.04, 1.02, 1.04);
        pauldronR.scale.set(1.04, 1.02, 1.04);
        skirtMesh.visible = false;
        maleHairGroup.visible = true;
        femaleHairGroup.visible = false;
      }
    }

    function applyWeaponAndSkin(weaponId, skinId, colors) {
      if (weaponId) currentWeaponId = weaponId;
      if (skinId) currentSkinId = skinId;
      if (colors) {
        if (colors.hairColor) currentColors.hairColor = colors.hairColor;
        if (colors.outfitColor) currentColors.outfitColor = colors.outfitColor;
      }

      var weaponData = NS.data.weapons[currentWeaponId];
      var metaSkin = (NS.data.meta && NS.data.meta.skins && NS.data.meta.skins[currentSkinId]) || null;
      var legacySkin = (NS.data.appearance && NS.data.appearance.skins && NS.data.appearance.skins[currentSkinId]) || null;
      var skinData = metaSkin || legacySkin;

      var outfitHex = (skinData && skinData.outfitOverride) ? skinData.outfitOverride : currentColors.outfitColor;
      var capeHex = (skinData && skinData.capeHex) ? skinData.capeHex : outfitHex;
      var armorHex = (skinData && skinData.armorHex) ? skinData.armorHex : '#cbd5e1';
      var runeStr = (skinData && (skinData.weaponRuneHex || skinData.capeTrimHex || skinData.accent)) || null;
      var accentHex = runeStr
        ? new THREE.Color(runeStr).getHex()
        : (weaponData ? weaponData.accentHex : 0xf5c542);
      var capeTrimGlow = (skinData && skinData.capeTrimGlow) ? skinData.capeTrimGlow : 0;
      var weaponRuneGlow = (skinData && skinData.weaponRuneGlow) ? skinData.weaponRuneGlow : 0;

      hairMat.color.set(currentColors.hairColor);
      browMat.color.set(currentColors.hairColor);
      outfitMat.color.set(outfitHex);
      armorMat.color.set(armorHex);
      capeMat.color.set(capeHex);
      capeTrimMat.color.setHex(accentHex);
      capeTrimMat.emissive.setHex(capeTrimGlow > 0 ? accentHex : 0x000000);
      capeTrimMat.emissiveIntensity = capeTrimGlow;
      trimMat.color.setHex(accentHex);
      trimMat.emissive.setHex(capeTrimGlow > 0 ? accentHex : 0x000000);
      trimMat.emissiveIntensity = capeTrimGlow * 0.45;
      auraRing.material.color.setHex(accentHex);

      // Phase 4B.6: High-Contrast Ranged Half-Hood Separation (deep darkened cowl vs outfit, charcoal shadow inner lining,
      // crisp metallic outer rim piping, and automatic high-contrast vibrant feather accent against ANY outfit/hair palette!)
      var hoodBaseCol = new THREE.Color(capeHex);
      var hoodHsl = { h: 0, s: 0, l: 0 };
      hoodBaseCol.getHSL(hoodHsl);
      hoodFabricMat.color.setHSL(
        hoodHsl.h,
        NS.utils.clamp(hoodHsl.s + 0.08, 0, 1),
        NS.utils.clamp(hoodHsl.l * 0.56, 0.07, 0.28)
      );
      var rimCol = new THREE.Color(accentHex);
      var rimHsl = { h: 0, s: 0, l: 0 };
      rimCol.getHSL(rimHsl);
      // Keep outer piping crisp warm/cool gold-champagne metallic contrast against dark charcoal inner lining
      hoodRimMat.color.setHSL(rimHsl.h, NS.utils.clamp(Math.max(rimHsl.s, 0.50), 0, 0.84), NS.utils.clamp(Math.max(rimHsl.l, 0.64), 0.60, 0.80));
      hoodRimMat.emissive.setHex(capeTrimGlow > 0 ? accentHex : 0x000000);
      hoodRimMat.emissiveIntensity = capeTrimGlow * 0.35;
      // Pick high-contrast luminous feather hue opposite to outfit hue (cool outfits -> warm crimson-amber; warm outfits -> crisp cyan-aqua)
      var isWarmOutfit = (hoodHsl.h < 0.16 || hoodHsl.h > 0.86) && hoodHsl.s > 0.18;
      var featherMainHex = isWarmOutfit ? 0x22d3ee : 0xf97316;
      var featherEmisHex = isWarmOutfit ? 0x0891b2 : 0xea580c;
      hoodFeatherMat.color.setHex(featherMainHex);
      hoodFeatherMat.emissive.setHex(featherEmisHex);
      hoodFeatherMat.emissiveIntensity = 0.50;

      // Phase 4B.5: Auto-switch semi-open role headgear (zero allocation, preserves custom face/hair/skin colors!)
      var isRangedWeapon = currentWeaponId.indexOf('ranged_') === 0;
      meleeHeadgearGroup.visible = !isRangedWeapon;
      rangedHeadgearGroup.visible = isRangedWeapon;

      weaponParts = buildWeaponMeshes(THREE, currentWeaponId, slots, accentHex) || {};

      // Phase 3A/3C 3D Weapon Rune Edge Sheen + Difficulty III Universal Weapon Aura (zero extra geometry -> maintains No-Clip & zero-leak!)
      var auraEnabled = !!(colors && colors.weaponAuraEnabled);
      var auraDef = (NS.data.meta && NS.data.meta.universalWeaponAura) || null;
      var effectiveGlow = Math.max(weaponRuneGlow, auraEnabled ? (auraDef ? auraDef.emissiveBoost : 0.95) : 0);
      var effectiveRuneStr = auraEnabled
        ? (auraDef ? auraDef.auraHex : '#fde047')
        : (skinData && skinData.weaponRuneHex);
      if (effectiveGlow > 0 && effectiveRuneStr) {
        var runeColorHex = new THREE.Color(effectiveRuneStr).getHex();
        var slotList = [weaponRightSlot, weaponLeftSlot, twoHandSlot, rangedMount, shieldSlot];
        for (var sl = 0; sl < slotList.length; sl++) {
          slotList[sl].traverse(function (child) {
            if (child.isMesh && child.material && child.material.emissive) {
              if (auraEnabled || child.material.emissiveIntensity < effectiveGlow * 0.45) {
                child.material.emissive.setHex(runeColorHex);
                child.material.emissiveIntensity = auraEnabled ? 0.62 : (effectiveGlow * 0.42);
              }
            }
          });
        }
      }

      twoHandSlot.rotation.set(0, 0, 0);
      twoHandSlot.position.set(0, 0.30, 0.26);
      rangedMount.rotation.set(0, 0, 0);
      rangedMount.position.set(0, 0.42, 0);
      shieldSlot.rotation.set(0, 0, 0);
      shieldSlot.position.set(0, -0.26, 0);
      if (weaponParts.shieldGroup) weaponParts.shieldGroup.position.set(0, 0, 0);
    }

    applyGenderProportions(currentGender);
    applyWeaponAndSkin(currentWeaponId, currentSkinId, currentColors);

    var glbModel = null;
    if (config.glbUrl) {
      var loaderFn = _customGlbLoader;
      if (!loaderFn && THREE.GLTFLoader) {
        loaderFn = function (url, onLoad, onErr) {
          var loader = new THREE.GLTFLoader();
          loader.load(url, onLoad, undefined, onErr);
        };
      }
      if (loaderFn) {
        try {
          loaderFn(
            config.glbUrl,
            function (gltf) {
              if (!gltf || !gltf.scene) return;
              glbModel = gltf.scene;
              proceduralRoot.visible = false;
              root.add(glbModel);
            },
            function () { proceduralRoot.visible = true; }
          );
        } catch (_e) {
          proceduralRoot.visible = true;
        }
      }
    }

    var hitFlashTimer = 0;
    var animClock = 0;
    var capePrevInit = false;
    var capePrevX = 0;
    var capePrevZ = 0;
    var capePrevYaw = 0;
    var capeVelSmooth = 0;
    var capeTurnSmooth = 0;
    var capeSwingMetric = 0;

    function triggerHitFlash(durationSec) {
      hitFlashTimer = Math.max(hitFlashTimer, durationSec || 0.12);
    }

    function setAura(opacity, scale, hexColor) {
      auraRing.visible = opacity > 0.01;
      auraRing.material.opacity = opacity;
      auraRing.scale.set(scale, scale, 1);
      if (hexColor !== undefined && hexColor !== null) auraRing.material.color.setHex(hexColor);
    }

    function setRescueRing(active, progressRatio) {
      rescueRingGroup.visible = !!active;
      if (!active) return;
      var prog = NS.utils.clamp(progressRatio || 0, 0, 1);
      var pulse = 0.5 + 0.5 * Math.sin(animClock * 7.5);
      var hex = prog > 0.04 ? (prog > 0.55 ? 0x22c55e : 0xfbbf24) : 0xef4444;
      var rimHex = prog > 0.04 ? (prog > 0.55 ? 0x86efac : 0xfef08a) : 0xfca5a5;
      rescueRingMat.color.setHex(hex);
      rescueTorusMat.color.setHex(rimHex);
      rescueGlowMat.color.setHex(hex);
      rescueRingMat.opacity = 0.62 + pulse * 0.30;
      rescueTorusMat.opacity = 0.72 + pulse * 0.25;
      rescueGlowMat.opacity = 0.28 + pulse * 0.24;
      var ringSc = 0.96 + pulse * 0.07;
      rescueRingMesh.scale.set(ringSc, ringSc, 1);
      rescueTorusMesh.scale.set(ringSc, ringSc, 1);
      rescueTorusMesh.position.y = 0.10 + pulse * 0.06;
    }

    function restoreStandingPose() {
      root.visible = true;
      proceduralRoot.visible = !glbModel;
      hitFlashTimer = 0;
      for (var mi = 0; mi < flashableMaterials.length; mi++) {
        flashableMaterials[mi].emissive.setHex(restEmissives[mi].hex);
        flashableMaterials[mi].emissiveIntensity = restEmissives[mi].int;
      }
      rescueRingGroup.visible = false;
      pelvis.position.set(0, 0.76, 0);
      pelvis.rotation.set(0, 0, 0);
      torso.rotation.set(0, 0, 0);
      head.rotation.set(0, 0, 0);
      armL.rotation.set(0, 0, 0);
      elbowL.rotation.set(0, 0, 0);
      armR.rotation.set(0, 0, 0);
      elbowR.rotation.set(0, 0, 0);
      legL.rotation.set(0, 0, 0);
      kneeL.rotation.set(0, 0, 0);
      legR.rotation.set(0, 0, 0);
      kneeR.rotation.set(0, 0, 0);
      updatePose('IDLE', 0, 1 / 60);
    }

    function setEffects(opts) {
      var o = opts || {};
      fxState.bastion = !!o.bastion;
      fxState.frenzy = !!o.frenzy;
      fxState.dualCrossbow = !!o.dualCrossbow;
      fxState.lightningBuff = !!o.lightningBuff;
      fxState.shieldGlow = !!o.shieldGlow;
      fxState.gsGlow = !!o.gsGlow;

      bastionGroup.visible = fxState.bastion;
      frenzyGroup.visible = fxState.frenzy;

      if (fxState.frenzy) {
        eyeIrisMat.color.setHex(0xff1744);
        eyePupilMat.color.setHex(0xff8a80);
        eyesGroup.scale.set(1.12, 1.25, 1.25);
      } else {
        eyeIrisMat.color.setHex(0x2563eb);
        eyePupilMat.color.setHex(0x0f172a);
        eyesGroup.scale.set(1, 1, 1);
      }

      if (weaponParts.offhandCrossbow) weaponParts.offhandCrossbow.visible = fxState.dualCrossbow;
      if (weaponParts.shieldMat) weaponParts.shieldMat.emissiveIntensity = fxState.shieldGlow ? 1.35 : 0.40;
      if (weaponParts.gsCoreMat) weaponParts.gsCoreMat.emissiveIntensity = fxState.gsGlow ? 1.40 : 0.48;
      if (weaponParts.magicGlowMat) weaponParts.magicGlowMat.color.setHex(fxState.lightningBuff ? 0xf0abfc : 0x38d9ff);
      if (weaponParts.magicCoreMat) weaponParts.magicCoreMat.color.setHex(fxState.lightningBuff ? 0xffffff : 0xe0f2fe);
    }

    function updateBowStringVisual(topStr, botStr, arrowObj, pull, showArrow, baseZ, halfHeight, nockMarker, sparkObj) {
      if (!topStr || !botStr) return;
      // Pull capped at 0.24m so full-draw nock sits at pelvis z >= +0.25m — 100% OUTSIDE torso chest (+0.14m)!
      var p = NS.utils.clamp(pull || 0, 0, 0.24);
      var midZ = baseZ - p * 0.5;
      var len = Math.sqrt(halfHeight * halfHeight + p * p);
      var tilt = Math.atan2(p, halfHeight);

      topStr.position.set(0, halfHeight * 0.5, midZ);
      topStr.scale.set(1, len / halfHeight, 1);
      topStr.rotation.x = tilt;

      botStr.position.set(0, -halfHeight * 0.5, midZ);
      botStr.scale.set(1, len / halfHeight, 1);
      botStr.rotation.x = -tilt;

      var nockZ = baseZ - p;
      if (arrowObj) {
        arrowObj.visible = !!showArrow;
        arrowObj.position.set(0, 0, nockZ);
      }
      if (nockMarker) nockMarker.position.set(0, 0, nockZ);
      if (sparkObj) {
        sparkObj.visible = !!showArrow && p > 0.04;
        sparkObj.position.set(0, 0, nockZ);
        if (sparkObj.visible) sparkObj.rotation.z = animClock * 8;
      }
    }

    // Two-segment anti-clip archer hands:
    // Left arm reaches smoothly to bow grip; Right arm bends outward around right shoulder via 2-bone IK to pull string in front of cheek/chest!
    function applyBowArcherHands(bowX, bowY, bowZ, restBaseZ, pull, releaseFlick) {
      torso.rotation.y = -0.34;
      // Left arm straight-ish with gentle outward elbow pole
      solveTwoBoneArmIK(armL, elbowL, bowX, bowY, bowZ, 0.72, 0.34, 0.44);
      if (releaseFlick) {
        // Right hand flicks cleanly to right cheek outer edge (still outside chest!)
        solveTwoBoneArmIK(armR, elbowR, -0.32, bowY + 0.04, 0.16, -0.95, 0.44, 0.05);
      } else {
        // Right hand touches exact bowstring V-vertex; outward right-side pole flares elbow completely outside chest!
        var nockPelvisZ = bowZ + restBaseZ - pull;
        solveTwoBoneArmIK(armR, elbowR, bowX, bowY, nockPelvisZ, -0.98, 0.46, 0.24);
      }
    }

    function applyCrossbowHandsAndOffsets(recoilL, recoilR) {
      var rL = recoilL || 0;
      var rR = recoilR || 0;
      if (fxState.dualCrossbow) {
        torso.rotation.y = 0;
        if (weaponParts.mainCrossbow) weaponParts.mainCrossbow.position.set(-0.38, 0.0, 0.40 - rR);
        if (weaponParts.offhandCrossbow) weaponParts.offhandCrossbow.position.set(0.38, 0.0, 0.40 - rL);
        solveTwoBoneArmIK(armR, elbowR, -0.38, 0.40, 0.44 - rR, -0.82, 0.22, 0.12);
        solveTwoBoneArmIK(armL, elbowL, 0.38, 0.40, 0.44 - rL, 0.82, 0.22, 0.12);
      } else {
        torso.rotation.y = -0.16;
        if (weaponParts.mainCrossbow) weaponParts.mainCrossbow.position.set(-0.04, 0.0, 0.38 - rR);
        // Two-handed level crossbow cradle with bent elbows: right hand on rear stock, left hand on foregrip!
        solveTwoBoneArmIK(armR, elbowR, -0.06, 0.40, 0.34 - rR, -0.78, 0.20, 0.18);
        solveTwoBoneArmIK(armL, elbowL, -0.02, 0.36, 0.72 - rR, 0.74, 0.18, 0.44);
      }
    }

    // Sword & Shield anti-clip stance: left elbow bent ~80°, holding tower shield cleanly in front of left chest & clear of left pauldron!
    function applyShieldGuardPose(isCharge, swingOffset) {
      var sw = swingOffset || 0;
      if (isCharge) {
        // Charge: shoulders hunch forward, tower shield squared cleanly ahead of chest (back edge > 20cm clear of chest & pauldronL!)
        torso.rotation.x = 0.20;
        torso.rotation.y = 0.08;
        solveTwoBoneArmIK(armL, elbowL, 0.18, 0.28, 0.48, 0.86, 0.16, 0.34);
        shieldSlot.position.set(0, -0.28, 0);
        // Right sword held cleanly on outer right flank with bent elbow
        armR.rotation.set(0.18, 0, -0.36);
        elbowR.rotation.set(-0.82, 0, 0);
      } else {
        // IDLE/MOVE: left elbow naturally bent ~80° holding shield in front-left (+0.36, 0.24, +0.44), shield face forward!
        solveTwoBoneArmIK(armL, elbowL, 0.36, 0.24 + sw * 0.025, 0.44, 0.88, 0.08, 0.14);
        shieldSlot.position.set(0, -0.28, 0);
        // Right knight sword held forward-right with natural bent elbow (blade points cleanly forward +Z & slightly upward!)
        armR.rotation.set(-0.24 - sw * 0.16, 0, -0.28);
        elbowR.rotation.set(-0.62, 0, 0);
      }
    }

    // Helper to keep shield world orientation strictly forward-facing and pushed cleanly ahead of forearm/pauldron/torso in IDLE/MOVE/CHARGE
    function alignShieldFaceToCharacter(yawBias, pushForward) {
      if (!weaponParts.shieldGroup) return;
      root.updateMatrixWorld(true);
      var parentQuat = new THREE.Quaternion();
      elbowL.getWorldQuaternion(parentQuat);
      var rootQuat = new THREE.Quaternion();
      pelvis.getWorldQuaternion(rootQuat);
      var desiredWorld = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yawBias || 0, 0));
      desiredWorld.premultiply(rootQuat);
      shieldSlot.quaternion.copy(parentQuat).invert().multiply(desiredWorld);
      weaponParts.shieldGroup.position.set(0, -0.03, pushForward !== undefined ? pushForward : 0.14);
    }

    function updatePose(state, normalizedTime, dt, extra) {
      var stepDt = dt || (1 / 60);
      animClock += stepDt;
      var t = NS.utils.clamp(normalizedTime || 0, 0, 1);
      var ex = extra || {};
      var comboIdx = ex.comboIdx | 0;
      var chargeRatio = NS.utils.clamp(ex.chargeRatio || 0, 0, 1);

      if (hitFlashTimer > 0) {
        hitFlashTimer = Math.max(0, hitFlashTimer - stepDt);
        var isFlashing = hitFlashTimer > 0;
        for (var i = 0; i < flashableMaterials.length; i++) {
          if (isFlashing) {
            flashableMaterials[i].emissive.setHex(0xffffff);
            flashableMaterials[i].emissiveIntensity = 0.85;
          } else {
            flashableMaterials[i].emissive.setHex(restEmissives[i].hex);
            flashableMaterials[i].emissiveIntensity = restEmissives[i].int;
          }
        }
      }

      if (bastionGroup.visible) {
        bastionWire.rotation.y += stepDt * 1.4;
        bastionDome.rotation.y -= stepDt * 0.45;
        bastionBandA.rotation.z += stepDt * 2.4;
        bastionBandB.rotation.z -= stepDt * 3.1;
        bastionRuneRing.rotation.z -= stepDt * 1.8;
      }

      if (frenzyGroup.visible) {
        frenzyBandA.rotation.z += stepDt * 5.6;
        frenzyBandB.rotation.z -= stepDt * 6.8;
        frenzyBlades.rotation.y += stepDt * 8.4;
        frenzyGround.rotation.z -= stepDt * 4.2;
      }

      // Gently float the Magic Bow's 4 crystal wing shards
      if (weaponParts.magicWings && weaponParts.magicWings.length > 0) {
        for (var wi = 0; wi < weaponParts.magicWings.length; wi++) {
          var mw = weaponParts.magicWings[wi];
          mw.position.y = mw.userData.baseY + Math.sin(animClock * 3.8 + mw.userData.phase) * 0.035;
        }
      }

      pelvis.position.set(0, 0.76, 0);
      pelvis.rotation.set(0, 0, 0);
      torso.rotation.set(0, 0, 0);
      head.rotation.set(0, 0, 0);
      armL.rotation.set(0, 0, 0);
      elbowL.rotation.set(0, 0, 0);
      armR.rotation.set(0, 0, 0);
      elbowR.rotation.set(0, 0, 0);
      legL.rotation.set(0, 0, 0);
      kneeL.rotation.set(0, 0, 0);
      legR.rotation.set(0, 0, 0);
      kneeR.rotation.set(0, 0, 0);
      twoHandSlot.rotation.set(0, 0, 0);
      twoHandSlot.position.set(0, 0.30, 0.26);
      rangedMount.rotation.set(0, 0, 0);
      rangedMount.position.set(0, 0.42, 0);
      shieldSlot.rotation.set(0, 0, 0);
      shieldSlot.position.set(0, -0.26, 0);
      if (weaponParts.shieldGroup) weaponParts.shieldGroup.position.set(0, 0, 0);

      // Phase 4B.5 Smooth Velocity-Driven 3-Segment Flowing Dynamic Cloak Physics (zero body clip!)
      var curPosX = root.position.x;
      var curPosZ = root.position.z;
      var curYaw = root.rotation.y;
      var worldHorizSpd = 0;
      var yawRate = 0;
      if (capePrevInit && stepDt > 0.0005) {
        var dcx = curPosX - capePrevX;
        var dcz = curPosZ - capePrevZ;
        var stepDist = Math.sqrt(dcx * dcx + dcz * dcz);
        // Ignore room-teleport jumps (> 2.5m in 1 tick)
        if (stepDist < 2.5) worldHorizSpd = Math.min(18, stepDist / stepDt);
        var dyaw = curYaw - capePrevYaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        if (Math.abs(dyaw) < 1.8) yawRate = NS.utils.clamp(dyaw / stepDt, -10, 10);
      }
      capePrevInit = true;
      capePrevX = curPosX;
      capePrevZ = curPosZ;
      capePrevYaw = curYaw;

      var stateBaseSpd = 0;
      if (state === 'DODGE') stateBaseSpd = 13.5;
      else if (state === 'MOVE') stateBaseSpd = 7.2;
      else if (state === 'ATK_1' || state === 'ATK_2' || state === 'ATK_3' || state === 'SKILL1' || state === 'SKILL2' || state === 'CHARGE_RELEASE') stateBaseSpd = 5.4;
      var targetCapeSpd = Math.max(worldHorizSpd, stateBaseSpd);
      var capeDamp = Math.min(1, stepDt * 10.5);
      capeVelSmooth = NS.utils.lerp(capeVelSmooth, targetCapeSpd, capeDamp);
      capeTurnSmooth = NS.utils.lerp(capeTurnSmooth, yawRate, Math.min(1, stepDt * 9.0));

      var vNorm = NS.utils.clamp(capeVelSmooth / 10.5, 0, 1.35);
      var waveFreq = 3.2 + vNorm * 9.5;
      var waveAmp = 0.045 + vNorm * 0.14;
      var capePitch1 = 0.15 + vNorm * 0.52 + Math.sin(animClock * waveFreq) * (waveAmp * 0.55);
      var capePitch2 = 0.08 + vNorm * 0.24 + Math.sin(animClock * waveFreq - 0.9) * (waveAmp * 0.85);
      var capePitch3 = 0.06 + vNorm * 0.18 + Math.sin(animClock * waveFreq - 1.8) * (waveAmp * 1.15);
      var capeSwayZ = NS.utils.clamp(-capeTurnSmooth * 0.045, -0.32, 0.32);
      capeUpper.rotation.set(Math.max(0.12, capePitch1), 0, capeSwayZ);
      capeMid.rotation.set(Math.max(0.02, capePitch2), 0, capeSwayZ * 0.65);
      capeLower.rotation.set(Math.max(0.0, capePitch3), 0, capeSwayZ * 0.45);
      capeSwingMetric = Number((capeUpper.rotation.x + capeMid.rotation.x * 0.6 + capeLower.rotation.x * 0.4).toFixed(3));

      ponytailPivot.rotation.x = 0.12 + vNorm * 0.38 + Math.sin(animClock * 3.4) * 0.06;
      fxState.bowPull = 0;

      var isShield = currentWeaponId === 'melee_shield';
      var isGreatsword = currentWeaponId === 'melee_greatsword';
      var isDual = currentWeaponId === 'melee_dualblade';
      var isLongbow = currentWeaponId === 'ranged_longbow';
      var isCrossbow = currentWeaponId === 'ranged_crossbow';
      var isMagicBow = currentWeaponId === 'ranged_magicbow';

      if (isLongbow) updateBowStringVisual(weaponParts.bowStringTop, weaponParts.bowStringBot, weaponParts.nockedArrow, 0, false, -0.19, 0.55, weaponParts.nockMarker, null);
      if (isMagicBow) updateBowStringVisual(weaponParts.magicStringTop, weaponParts.magicStringBot, weaponParts.magicArrow, 0, false, -0.19, 0.56, weaponParts.nockMarker, weaponParts.drawSpark);

      if (state === 'IDLE') {
        var breathe = Math.sin(animClock * 3.0);
        pelvis.position.y = 0.76 + breathe * 0.022;
        if (isShield) {
          applyShieldGuardPose(false, breathe * 0.4);
          alignShieldFaceToCharacter(0.24);
        } else if (isGreatsword) {
          torso.rotation.y = 0.12;
          twoHandSlot.rotation.set(-0.92, 0.24, -0.68);
          solveTwoBoneArmIK(armR, elbowR, -0.02, 0.32, 0.34, -0.65, 0.16, 0.12);
          solveTwoBoneArmIK(armL, elbowL, 0.12, 0.22, 0.30, 0.65, 0.14, 0.12);
        } else if (isCrossbow) {
          applyCrossbowHandsAndOffsets(0, 0);
        } else if (isLongbow) {
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, 0.03, false);
        } else if (isMagicBow) {
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, 0.03, false);
        } else {
          // Phase 3B.3 Dualblade Assassin Idle Stance: outward-angled dual grip, forward-pointing +Z blade readiness, tips well above ground!
          pelvis.position.y = 0.72 + breathe * 0.02;
          torso.rotation.set(0.08, -0.18, 0);
          head.rotation.y = 0.16;
          legL.rotation.set(0.22, 0, 0.08);
          kneeL.rotation.x = 0.14;
          legR.rotation.set(-0.20, 0, -0.08);
          kneeR.rotation.x = 0.16;
          armR.rotation.set(-0.34, -0.34, -0.44);
          elbowR.rotation.set(-0.56, -0.18, 0);
          armL.rotation.set(-0.22, 0.48, 0.54);
          elbowL.rotation.set(-0.52, 0.22, 0);
        }
      } else if (state === 'MOVE') {
        var runCycle = animClock * 11.5;
        var swing = Math.sin(runCycle);
        pelvis.position.y = 0.76 + Math.abs(Math.cos(runCycle)) * 0.055;
        torso.rotation.x = isGreatsword ? 0.18 : 0.12;
        legL.rotation.x = swing * 0.68;
        kneeL.rotation.x = Math.max(0, -swing) * 0.65;
        legR.rotation.x = -swing * 0.68;
        kneeR.rotation.x = Math.max(0, swing) * 0.65;
        ponytailPivot.rotation.x = 0.46 + Math.abs(swing) * 0.28;

        if (isShield) {
          torso.rotation.x = 0.10;
          applyShieldGuardPose(false, swing);
          alignShieldFaceToCharacter(0.22);
        } else if (isGreatsword) {
          torso.rotation.y = 0.10 + swing * 0.07;
          twoHandSlot.rotation.set(-0.90, 0.22 + swing * 0.08, -0.68);
          solveTwoBoneArmIK(armR, elbowR, -0.02, 0.30, 0.36, -0.65, 0.16, 0.14);
          solveTwoBoneArmIK(armL, elbowL, 0.12, 0.22, 0.32, 0.65, 0.14, 0.14);
        } else if (isCrossbow) {
          torso.rotation.x = 0.06;
          applyCrossbowHandsAndOffsets(0, 0);
        } else if (isLongbow) {
          torso.rotation.x = 0.06;
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, 0.03, false);
        } else if (isMagicBow) {
          torso.rotation.x = 0.06;
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, 0.03, false);
        } else {
          // Phase 3B.3 Dualblade Assassin Sprint: sleek low lean, blades flared outward-high (zero floor/body clip!)
          torso.rotation.x = 0.22;
          torso.rotation.y = swing * 0.10;
          armL.rotation.set(-0.24 - swing * 0.20, 0.56, 0.64);
          elbowL.rotation.set(-0.78, 0.20, 0);
          armR.rotation.set(-0.24 + swing * 0.20, -0.56, -0.64);
          elbowR.rotation.set(-0.78, -0.20, 0);
        }
      } else if (state === 'ATK_1' || state === 'ATK_2' || state === 'ATK_3') {
        var slash = Math.sin(t * Math.PI);
        function easeOut3(x) { var u = 1 - NS.utils.clamp(x, 0, 1); return 1 - u * u * u; }
        if (isGreatsword) {
          if (state === 'ATK_1') {
            var gsW1 = t < 0.24 ? (t / 0.24) : 1;
            var gsS1 = t < 0.24 ? 0 : easeOut3((t - 0.24) / 0.52);
            var sw1 = t < 0.24 ? NS.utils.lerp(-0.45, -1.62, gsW1) : NS.utils.lerp(-1.62, 1.56, gsS1);
            torso.rotation.y = sw1 * 0.64;
            torso.rotation.x = 0.14 + slash * 0.18;
            twoHandSlot.rotation.set(0.06, sw1, -0.14);
            armR.rotation.set(-1.35, 0.35 + sw1 * 0.36, 0.34);
            armL.rotation.set(-1.25, -0.35 + sw1 * 0.36, -0.44);
          } else if (state === 'ATK_2') {
            var gsW2 = t < 0.24 ? (t / 0.24) : 1;
            var gsS2 = t < 0.24 ? 0 : easeOut3((t - 0.24) / 0.52);
            var sw2 = t < 0.24 ? NS.utils.lerp(0.45, 1.62, gsW2) : NS.utils.lerp(1.62, -1.56, gsS2);
            torso.rotation.y = sw2 * 0.64;
            torso.rotation.x = 0.14 + slash * 0.18;
            twoHandSlot.rotation.set(0.06, sw2, 0.14);
            armR.rotation.set(-1.35, 0.35 + sw2 * 0.36, 0.34);
            armL.rotation.set(-1.25, -0.35 + sw2 * 0.36, -0.44);
          } else {
            var vPitch = t < 0.40
              ? NS.utils.lerp(-1.80, -2.25, easeOut3(t / 0.40))
              : NS.utils.lerp(-2.25, 0.62, easeOut3((t - 0.40) / 0.34));
            torso.rotation.x = t < 0.40 ? -0.24 : 0.48;
            pelvis.position.y = t < 0.40 ? 0.80 : 0.70;
            twoHandSlot.rotation.set(vPitch, 0, 0);
            armR.rotation.set(t < 0.40 ? -2.78 : -0.60, 0.24, 0.32);
            armL.rotation.set(t < 0.40 ? -2.68 : -0.54, -0.24, -0.32);
          }
          legL.rotation.x = 0.38;
          legR.rotation.x = -0.38;
        } else if (isDual) {
          // Phase 3B.3: 5 Distinct High-Contrast Assassin Combo Poses (outside-in R -> reverse L -> X-scissor -> 360 spin -> dual heavy finisher!)
          var dWind = t < 0.22 ? (t / 0.22) : 1;
          var dSwp = t < 0.22 ? 0 : easeOut3((t - 0.22) / 0.52);
          if (comboIdx === 0) {
            // Hit 1: Right hand wide outside-in diagonal slash (left arm tucked dynamically back for assassin counterweight!)
            torso.rotation.y = NS.utils.lerp(-0.82, 0.86, dSwp);
            torso.rotation.x = 0.18 + slash * 0.12;
            armR.rotation.set(NS.utils.lerp(-1.42, -0.22, dSwp), NS.utils.lerp(-1.05, 1.12, dSwp), NS.utils.lerp(-0.98, 0.48, dSwp));
            elbowR.rotation.set(-0.28, 0, 0);
            armL.rotation.set(0.86, -0.15, 0.46);
            elbowL.rotation.set(-0.68, 0, 0);
          } else if (comboIdx === 1) {
            // Hit 2: Left hand wide reverse horizontal slash (right arm tucked dynamically back for counterweight!)
            torso.rotation.y = NS.utils.lerp(0.84, -0.88, dSwp);
            torso.rotation.x = 0.18 + slash * 0.12;
            armL.rotation.set(-0.42, NS.utils.lerp(1.15, -1.12, dSwp), NS.utils.lerp(0.92, -0.46, dSwp));
            elbowL.rotation.set(-0.24, 0, 0);
            armR.rotation.set(0.86, 0.15, -0.46);
            elbowR.rotation.set(-0.68, 0, 0);
          } else if (comboIdx === 2) {
            // Hit 3: Both arms spread wide -> razor-fast inward X-scissor cross slash
            var xOpen = t < 0.30 ? easeOut3(t / 0.30) : 1;
            var xSnap = t >= 0.30 ? easeOut3((t - 0.30) / 0.42) : 0;
            torso.rotation.x = 0.16 + xSnap * 0.24;
            torso.rotation.y = 0;
            armR.rotation.set(-0.68 + xSnap * 0.30, NS.utils.lerp(-0.95 * xOpen, 1.02, xSnap), NS.utils.lerp(-1.18 * xOpen, 0.52, xSnap));
            elbowR.rotation.set(-0.30, 0, 0);
            armL.rotation.set(-0.68 + xSnap * 0.30, NS.utils.lerp(0.95 * xOpen, -1.02, xSnap), NS.utils.lerp(1.18 * xOpen, -0.52, xSnap));
            elbowL.rotation.set(-0.30, 0, 0);
          } else if (comboIdx === 3) {
            // Hit 4: 360-degree high-speed spinning dual sweep!
            pelvis.position.y = 0.68;
            pelvis.rotation.y = easeOut3(t) * Math.PI * 2;
            torso.rotation.x = 0.24;
            armR.rotation.set(-0.22, -0.85, -1.16);
            elbowR.rotation.set(-0.20, 0, 0);
            armL.rotation.set(-0.22, 0.85, 1.16);
            elbowL.rotation.set(-0.20, 0, 0);
          } else {
            // Hit 5: Step-in twin diagonal downward heavy finisher (tips stay cleanly above ground!)
            var fRaise = t < 0.32 ? easeOut3(t / 0.32) : 1;
            var fSlam = t >= 0.32 ? easeOut3((t - 0.32) / 0.42) : 0;
            pelvis.position.y = 0.74 + (1 - fSlam) * 0.12 - fSlam * 0.06;
            torso.rotation.x = NS.utils.lerp(-0.20 * fRaise, 0.42, fSlam);
            armR.rotation.set(NS.utils.lerp(-2.22 * fRaise, -0.08, fSlam), NS.utils.lerp(-0.48, 0.56, fSlam), NS.utils.lerp(-0.62, 0.32, fSlam));
            elbowR.rotation.set(-0.28, 0, 0);
            armL.rotation.set(NS.utils.lerp(-2.22 * fRaise, -0.08, fSlam), NS.utils.lerp(0.48, -0.56, fSlam), NS.utils.lerp(0.62, -0.32, fSlam));
            elbowL.rotation.set(-0.28, 0, 0);
          }
          legL.rotation.x = 0.36;
          legR.rotation.x = -0.36;
        } else if (isLongbow) {
          var drawT = t < 0.42 ? (t / 0.42) : Math.max(0, 1 - (t - 0.42) / 0.18);
          var pullAmt = drawT * 0.22;
          fxState.bowPull = pullAmt;
          updateBowStringVisual(weaponParts.bowStringTop, weaponParts.bowStringBot, weaponParts.nockedArrow, pullAmt, t < 0.44, -0.19, 0.55, weaponParts.nockMarker, null);
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, pullAmt, t >= 0.44);
        } else if (isCrossbow) {
          if (fxState.dualCrossbow) {
            var alt = Math.sin(animClock * 38);
            applyCrossbowHandsAndOffsets(Math.max(0, -alt) * 0.08, Math.max(0, alt) * 0.08);
          } else {
            var kick = Math.max(0, Math.sin(t * Math.PI * 3)) * 0.07;
            applyCrossbowHandsAndOffsets(0, kick);
          }
        } else if (isMagicBow) {
          var mDraw = t < 0.40 ? (t / 0.40) : Math.max(0, 1 - (t - 0.40) / 0.16);
          var mPull = mDraw * 0.22;
          fxState.bowPull = mPull;
          updateBowStringVisual(weaponParts.magicStringTop, weaponParts.magicStringBot, weaponParts.magicArrow, mPull, t < 0.42, -0.19, 0.56, weaponParts.nockMarker, weaponParts.drawSpark);
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, mPull, t >= 0.42);
        } else {
          // Phase 3B.3 Sword & Shield 3-Hit Combo: Windup -> 130°+ Wide Arc Sweep -> Crisp Follow-Through (No-Clip Shield preserved!)
          if (state === 'ATK_1') {
            // Hit 1: Right -> Left 130°+ wide horizontal slash across front (left shield tucks neatly to front-left)
            var w1 = t < 0.20 ? easeOut3(t / 0.20) : 1;
            var s1 = t < 0.20 ? 0 : easeOut3((t - 0.20) / 0.52);
            var f1 = t > 0.72 ? (t - 0.72) / 0.28 : 0;
            torso.rotation.y = t < 0.20
              ? NS.utils.lerp(-0.14, -0.82, w1)
              : (t <= 0.72 ? NS.utils.lerp(-0.82, 0.90, s1) : NS.utils.lerp(0.90, 0.68, f1));
            torso.rotation.x = 0.14 + slash * 0.12;
            armR.rotation.set(
              -0.30,
              t < 0.20 ? NS.utils.lerp(-0.20, -1.16, w1) : (t <= 0.72 ? NS.utils.lerp(-1.16, 1.28, s1) : NS.utils.lerp(1.28, 1.05, f1)),
              t < 0.20 ? NS.utils.lerp(-0.28, -0.86, w1) : (t <= 0.72 ? NS.utils.lerp(-0.86, 0.44, s1) : NS.utils.lerp(0.44, 0.30, f1))
            );
            elbowR.rotation.set(-0.24, 0, 0);
            solveTwoBoneArmIK(armL, elbowL, 0.42, 0.25, 0.38, 0.90, 0.10, 0.12);
            alignShieldFaceToCharacter(0.28);
          } else if (state === 'ATK_2') {
            // Hit 2: Left -> Right 130°+ reverse backhand horizontal slash ("right -> left -> right" cadence!)
            var w2 = t < 0.20 ? easeOut3(t / 0.20) : 1;
            var s2 = t < 0.20 ? 0 : easeOut3((t - 0.20) / 0.52);
            var f2 = t > 0.72 ? (t - 0.72) / 0.28 : 0;
            torso.rotation.y = t < 0.20
              ? NS.utils.lerp(0.32, 0.86, w2)
              : (t <= 0.72 ? NS.utils.lerp(0.86, -0.88, s2) : NS.utils.lerp(-0.88, -0.66, f2));
            torso.rotation.x = 0.14 + slash * 0.12;
            armR.rotation.set(
              -0.32,
              t < 0.20 ? NS.utils.lerp(0.45, 1.22, w2) : (t <= 0.72 ? NS.utils.lerp(1.22, -1.24, s2) : NS.utils.lerp(-1.24, -0.98, f2)),
              t < 0.20 ? NS.utils.lerp(0.22, 0.50, w2) : (t <= 0.72 ? NS.utils.lerp(0.50, -0.90, s2) : NS.utils.lerp(-0.90, -0.72, f2))
            );
            elbowR.rotation.set(-0.22, 0, 0);
            solveTwoBoneArmIK(armL, elbowL, 0.44, 0.26, 0.36, 0.92, 0.12, 0.10);
            alignShieldFaceToCharacter(0.30);
          } else {
            // Hit 3: Shield step-in + diagonal heavy downward cleave with golden crescent finish!
            var w3 = t < 0.30 ? easeOut3(t / 0.30) : 1;
            var s3 = t < 0.30 ? 0 : easeOut3((t - 0.30) / 0.44);
            torso.rotation.x = t < 0.30 ? NS.utils.lerp(0.06, -0.16, w3) : NS.utils.lerp(-0.16, 0.36, s3);
            torso.rotation.y = t < 0.30 ? NS.utils.lerp(-0.18, -0.62, w3) : NS.utils.lerp(-0.62, 0.72, s3);
            armR.rotation.set(
              t < 0.30 ? NS.utils.lerp(-0.55, -2.32, w3) : NS.utils.lerp(-2.32, 0.34, s3),
              t < 0.30 ? NS.utils.lerp(-0.20, -0.52, w3) : NS.utils.lerp(-0.52, 0.78, s3),
              t < 0.30 ? NS.utils.lerp(-0.35, -0.58, w3) : NS.utils.lerp(-0.58, 0.42, s3)
            );
            elbowR.rotation.set(t < 0.30 ? -0.18 : -0.26, 0, 0);
            solveTwoBoneArmIK(armL, elbowL, 0.24, 0.32, 0.50 + slash * 0.08, 0.84, 0.20, 0.26);
            alignShieldFaceToCharacter(0.08);
          }
          legL.rotation.x = 0.34;
          legR.rotation.x = -0.34;
        }
      } else if (state === 'CHARGE') {
        var pulse = Math.sin(animClock * 20) * 0.022;
        pelvis.position.y = 0.70 + pulse;
        if (isShield) {
          pelvis.position.y = 0.66 + pulse;
          applyShieldGuardPose(true, 0);
          alignShieldFaceToCharacter(0);
        } else if (isGreatsword) {
          torso.rotation.x = 0.22;
          torso.rotation.y = -0.95;
          twoHandSlot.rotation.set(0.08, -1.32, -0.22);
          armR.rotation.set(-1.42, -0.35, 0.45);
          armL.rotation.set(-1.32, -0.78, -0.35);
        } else if (isLongbow) {
          var lbPull = 0.12 + chargeRatio * 0.12;
          fxState.bowPull = lbPull;
          updateBowStringVisual(weaponParts.bowStringTop, weaponParts.bowStringBot, weaponParts.nockedArrow, lbPull, true, -0.19, 0.55, weaponParts.nockMarker, null);
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, lbPull, false);
        } else if (isMagicBow) {
          var mbPull = 0.12 + chargeRatio * 0.12;
          fxState.bowPull = mbPull;
          updateBowStringVisual(weaponParts.magicStringTop, weaponParts.magicStringBot, weaponParts.magicArrow, mbPull, true, -0.19, 0.56, weaponParts.nockMarker, weaponParts.drawSpark);
          if (weaponParts.magicArrow) {
            var aSc = 1.0 + chargeRatio * 0.20;
            weaponParts.magicArrow.scale.set(aSc, aSc, 1.0 + chargeRatio * 0.10);
          }
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, mbPull, false);
        } else if (isCrossbow) {
          applyCrossbowHandsAndOffsets(0, 0);
        } else {
          torso.rotation.x = 0.26;
          armR.rotation.set(-1.75, 0, -0.45);
          armL.rotation.set(-1.75, 0, 0.45);
        }
        legL.rotation.x = 0.28;
        legR.rotation.x = -0.28;
      } else if (state === 'CHARGE_RELEASE') {
        if (isShield) {
          pelvis.position.y = 0.68;
          applyShieldGuardPose(true, 0);
          alignShieldFaceToCharacter(0);
          legL.rotation.x = 0.44;
          legR.rotation.x = -0.44;
        } else if (isGreatsword) {
          var gsSweep = -1.55 + Math.min(1, t / 0.65) * 3.10;
          torso.rotation.y = gsSweep * 0.68;
          torso.rotation.x = 0.24;
          twoHandSlot.rotation.set(0.06, gsSweep, -0.08);
          armR.rotation.set(-1.38, 0.32 + gsSweep * 0.35, 0.36);
          armL.rotation.set(-1.28, -0.32 + gsSweep * 0.35, -0.44);
          legL.rotation.x = 0.40;
          legR.rotation.x = -0.40;
        } else if (isLongbow) {
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, 0, true);
        } else if (isMagicBow) {
          if (weaponParts.magicArrow) weaponParts.magicArrow.scale.set(1, 1, 1);
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, 0, true);
        } else if (isDual) {
          var flurry = Math.sin(t * Math.PI * 6);
          torso.rotation.y = flurry * 0.75;
          torso.rotation.x = 0.30;
          armR.rotation.set(-1.55 + flurry * 0.55, 0, -0.45);
          armL.rotation.set(-1.55 - flurry * 0.55, 0, 0.45);
        } else if (isCrossbow) {
          var relKick = Math.max(0, 1 - t * 3) * 0.09;
          applyCrossbowHandsAndOffsets(relKick, relKick);
        }
      } else if (state === 'DODGE') {
        pelvis.position.y = 0.58 + Math.sin(t * Math.PI) * 0.24;
        pelvis.rotation.x = t * Math.PI * 2;
        armL.rotation.x = -0.8;
        elbowL.rotation.x = -0.6;
        armR.rotation.x = -0.8;
        elbowR.rotation.x = -0.6;
        capeUpper.rotation.x = Math.max(capeUpper.rotation.x, 0.96);
        capeMid.rotation.x = Math.max(capeMid.rotation.x, 0.32);
        capeLower.rotation.x = Math.max(capeLower.rotation.x, 0.24);
        capeSwingMetric = Number((capeUpper.rotation.x + capeMid.rotation.x * 0.6 + capeLower.rotation.x * 0.4).toFixed(3));
      } else if (state === 'SKILL2_CAST') {
        var cPulse = Math.sin(animClock * 26) * 0.04;
        pelvis.position.y = 0.68 + cPulse;
        torso.rotation.x = -0.18;
        twoHandSlot.rotation.set(-1.95, 0, 0);
        armR.rotation.set(-2.78, 0.24, 0.30);
        armL.rotation.set(-2.72, -0.24, -0.30);
      } else if (state === 'SKILL1') {
        if (isShield) {
          var raised = t < 0.46;
          pelvis.position.y = 0.76 + (raised ? (t / 0.46) * 0.28 : Math.max(0, 1 - (t - 0.46) / 0.22) * 0.28 - 0.14);
          torso.rotation.x = raised ? -0.20 : 0.56;
          armL.rotation.set(raised ? -2.65 : -0.42, -0.35, 0.20);
          elbowL.rotation.set(raised ? -0.20 : -0.45, 0, 0);
          armR.rotation.set(raised ? -0.55 : 0.45, 0, -0.25);
          shieldSlot.rotation.set(Math.PI * 0.5, 0, 0);
        } else if (isGreatsword) {
          var gsJump = Math.sin(Math.min(1, t / 0.68) * Math.PI);
          pelvis.position.y = 0.76 + gsJump * 0.78;
          var slamPitch = t < 0.48
            ? NS.utils.lerp(-1.95, -2.25, t / 0.48)
            : NS.utils.lerp(-2.25, 0.72, Math.min(1, (t - 0.48) / 0.24));
          torso.rotation.x = t < 0.48 ? -0.18 : 0.48;
          twoHandSlot.rotation.set(slamPitch, 0, 0);
          armR.rotation.set(t < 0.48 ? -2.80 : -0.55, 0.25, 0.30);
          armL.rotation.set(t < 0.48 ? -2.72 : -0.50, -0.25, -0.30);
        } else if (isDual) {
          var snap = t < 0.36 ? 0 : Math.min(1, (t - 0.36) / 0.34);
          torso.rotation.x = 0.26 + snap * 0.22;
          armR.rotation.set(-1.62 + snap * 0.95, 0, -1.25 + snap * 2.45);
          armL.rotation.set(-1.62 + snap * 0.95, 0, 1.25 - snap * 2.45);
        } else if (isLongbow) {
          pelvis.position.y = 0.76 + Math.sin(t * Math.PI) * 0.98;
          pelvis.rotation.x = -t * Math.PI * 2;
          var flipPull = t < 0.40 ? 0.22 : 0;
          fxState.bowPull = flipPull;
          updateBowStringVisual(weaponParts.bowStringTop, weaponParts.bowStringBot, weaponParts.nockedArrow, flipPull, t < 0.40, -0.19, 0.55, weaponParts.nockMarker, null);
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, flipPull, t >= 0.40);
        } else if (isCrossbow) {
          var throwT = Math.min(1, t / 0.50);
          if (weaponParts.mainCrossbow) weaponParts.mainCrossbow.position.set(-0.22, 0.0, 0.38);
          solveTwoBoneArmIK(armR, elbowR, -0.22, 0.40, 0.34, -0.78, 0.20, 0.14);
          armL.rotation.set(NS.utils.lerp(-2.55, -0.25, throwT), -0.15, 0.12);
        } else if (isMagicBow) {
          var vPull = t < 0.36 ? (t / 0.36) * 0.20 : 0;
          fxState.bowPull = vPull;
          updateBowStringVisual(weaponParts.magicStringTop, weaponParts.magicStringBot, weaponParts.magicArrow, vPull, t < 0.38, -0.19, 0.56, weaponParts.nockMarker, weaponParts.drawSpark);
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, vPull, t >= 0.38);
        }
      } else if (state === 'SKILL2') {
        if (isShield) {
          pelvis.position.y = 0.70;
          applyShieldGuardPose(true, 0);
          torso.rotation.x = 0.22;
          torso.rotation.y = 0;
          alignShieldFaceToCharacter(0, 0.14);
          armR.rotation.set(-1.85, 0, -0.35);
          elbowR.rotation.set(-0.25, 0, 0);
        } else if (isGreatsword) {
          var skyJump = Math.sin(Math.min(1, t / 0.64) * Math.PI);
          pelvis.position.y = 0.76 + skyJump * 1.55;
          var skyPitch = t < 0.52
            ? -2.25
            : NS.utils.lerp(-2.25, 0.85, Math.min(1, (t - 0.52) / 0.22));
          torso.rotation.x = t < 0.52 ? -0.25 : 0.56;
          twoHandSlot.rotation.set(skyPitch, 0, 0);
          armR.rotation.set(t < 0.52 ? -2.88 : -0.48, 0.22, 0.28);
          armL.rotation.set(t < 0.52 ? -2.82 : -0.44, -0.22, -0.28);
        } else if (isLongbow) {
          var skyPull = t < 0.48 ? (t / 0.48) * 0.22 : 0;
          fxState.bowPull = skyPull;
          torso.rotation.x = -0.42;
          head.rotation.x = -0.46;
          rangedMount.rotation.x = -1.25;
          rangedMount.position.set(0, 0.58, 0.08);
          updateBowStringVisual(weaponParts.bowStringTop, weaponParts.bowStringBot, weaponParts.nockedArrow, skyPull, t < 0.50, -0.19, 0.55, weaponParts.nockMarker, null);
          armL.rotation.set(-2.65, 0.15, 0);
          armR.rotation.set(-2.25, -0.25, -0.15);
        } else if (isCrossbow) {
          pelvis.position.y = 0.74;
          applyCrossbowHandsAndOffsets(0, 0);
        } else if (isMagicBow) {
          var ePull = 0.18;
          fxState.bowPull = ePull;
          updateBowStringVisual(weaponParts.magicStringTop, weaponParts.magicStringBot, weaponParts.magicArrow, ePull, true, -0.19, 0.56, weaponParts.nockMarker, weaponParts.drawSpark);
          applyBowArcherHands(0.02, 0.48, 0.68, -0.19, ePull, false);
        } else {
          armR.rotation.set(-1.8, 0, -0.4);
          armL.rotation.set(-1.8, 0, 0.4);
        }
      } else if (state === 'DOWNED') {
        // Phase 3B.3: Always-visible grounded kneeling/collapsed distress pose (y >= 0, NEVER hidden!)
        var gasp = Math.sin(animClock * 4.2) * 0.03;
        pelvis.position.set(0, 0.36 + gasp, 0);
        pelvis.rotation.set(0.32, 0.08, 0.56);
        torso.rotation.set(0.34, 0, 0.16);
        head.rotation.set(-0.20, 0, -0.14);
        armL.rotation.set(-1.05, 0, 0.38);
        elbowL.rotation.set(-0.45, 0, 0);
        armR.rotation.set(-0.92, 0, -0.44);
        elbowR.rotation.set(-0.52, 0, 0);
        legL.rotation.set(-0.62, 0, 0.22);
        kneeL.rotation.x = 1.15;
        legR.rotation.set(-0.38, 0, -0.20);
        kneeR.rotation.x = 0.95;
      } else if (state === 'REVIVE') {
        pelvis.position.y = 0.62;
        torso.rotation.x = 0.45;
        armL.rotation.x = -1.0;
        armR.rotation.x = -1.0;
      }
    }

    function getWeaponAlignmentData() {
      root.updateMatrixWorld(true);
      var out = {
        weaponId: currentWeaponId,
        weaponDir: null,
        offhandDir: null,
        handRWorld: new THREE.Vector3(),
        handLWorld: new THREE.Vector3(),
        elbowRWorld: new THREE.Vector3(),
        pelvisWorld: new THREE.Vector3(),
        bowGripWorld: null,
        nockWorld: null,
        torsoBoxWorld: new THREE.Box3().setFromObject(chestMesh),
        pauldronLBoxWorld: new THREE.Box3().setFromObject(pauldronL),
        shieldBoxWorld: null,
        shieldNormalWorld: null,
        torsoLocalNock: null,
        torsoLocalHandR: null,
        torsoLocalBowGrip: null,
        torsoHalfExtents: { x: 0.23, y: 0.25, z: 0.135 }
      };
      handR.getWorldPosition(out.handRWorld);
      handL.getWorldPosition(out.handLWorld);
      elbowR.getWorldPosition(out.elbowRWorld);
      pelvis.getWorldPosition(out.pelvisWorld);

      // Transform world points into chestMesh local space for exact OBB chest-clipping clearance!
      var invChest = new THREE.Matrix4().copy(chestMesh.matrixWorld).invert();
      out.torsoLocalHandR = out.handRWorld.clone().applyMatrix4(invChest);

      if (weaponParts.alignBase && weaponParts.alignTip) {
        var bW = new THREE.Vector3();
        var tW = new THREE.Vector3();
        weaponParts.alignBase.getWorldPosition(bW);
        weaponParts.alignTip.getWorldPosition(tW);
        out.weaponDir = tW.sub(bW).normalize();
      }
      if (weaponParts.offAlignBase && weaponParts.offAlignTip) {
        var obW = new THREE.Vector3();
        var otW = new THREE.Vector3();
        weaponParts.offAlignBase.getWorldPosition(obW);
        weaponParts.offAlignTip.getWorldPosition(otW);
        out.offhandDir = otW.sub(obW).normalize();
      }
      if (weaponParts.bowGripMarker) {
        out.bowGripWorld = new THREE.Vector3();
        weaponParts.bowGripMarker.getWorldPosition(out.bowGripWorld);
        out.torsoLocalBowGrip = out.bowGripWorld.clone().applyMatrix4(invChest);
      }
      if (weaponParts.nockMarker) {
        out.nockWorld = new THREE.Vector3();
        weaponParts.nockMarker.getWorldPosition(out.nockWorld);
        out.torsoLocalNock = out.nockWorld.clone().applyMatrix4(invChest);
      }
      if (weaponParts.shieldGroup && weaponParts.shieldNormalBase && weaponParts.shieldNormalTip) {
        out.shieldBoxWorld = new THREE.Box3().setFromObject(weaponParts.shieldGroup);
        var snB = new THREE.Vector3();
        var snT = new THREE.Vector3();
        weaponParts.shieldNormalBase.getWorldPosition(snB);
        weaponParts.shieldNormalTip.getWorldPosition(snT);
        out.shieldNormalWorld = snT.sub(snB).normalize();
      }
      if (weaponParts.alignTip) {
        out.bladeTipRWorld = new THREE.Vector3();
        weaponParts.alignTip.getWorldPosition(out.bladeTipRWorld);
      }
      if (weaponParts.offAlignTip) {
        out.bladeTipLWorld = new THREE.Vector3();
        weaponParts.offAlignTip.getWorldPosition(out.bladeTipLWorld);
      }
      return out;
    }

    function getPoseSnapshot() {
      return {
        pelvisY: pelvis.position.y,
        pelvisRotX: pelvis.rotation.x,
        pelvisRotY: pelvis.rotation.y,
        torsoRotX: torso.rotation.x,
        torsoRotY: torso.rotation.y,
        headRotX: head.rotation.x,
        armLRotX: armL.rotation.x,
        armLRotY: armL.rotation.y,
        armLRotZ: armL.rotation.z,
        elbowLRotX: elbowL.rotation.x,
        armRRotX: armR.rotation.x,
        armRRotY: armR.rotation.y,
        armRRotZ: armR.rotation.z,
        elbowRRotX: elbowR.rotation.x,
        twoHandRotX: twoHandSlot.rotation.x,
        twoHandRotY: twoHandSlot.rotation.y,
        bowPull: fxState.bowPull,
        dualCrossbowVisible: !!(weaponParts.offhandCrossbow && weaponParts.offhandCrossbow.visible),
        bastionVisible: bastionGroup.visible,
        frenzyVisible: frenzyGroup.visible,
        redEyes: fxState.frenzy,
        magicStringVisible: !!(weaponParts.magicStringTop && weaponParts.magicStringTop.visible),
        magicArrowVisible: !!(weaponParts.magicArrow && weaponParts.magicArrow.visible),
        drawSparkVisible: !!(weaponParts.drawSpark && weaponParts.drawSpark.visible),
        rescueRingVisible: !!rescueRingGroup.visible,
        headgearRole: currentWeaponId.indexOf('ranged_') === 0 ? 'ranged' : 'melee',
        headgearKey: currentWeaponId.indexOf('ranged_') === 0 ? 'ranged_ranger_hood' : 'melee_war_circlet',
        meleeHeadgearVisible: !!meleeHeadgearGroup.visible,
        rangedHeadgearVisible: !!rangedHeadgearGroup.visible,
        hasSculptedPauldrons: true,
        hasDynamicCloak: true,
        cloakSegments: 3,
        capeSwing: capeSwingMetric
      };
    }

    function getRigMeta() {
      var isRangedW = currentWeaponId.indexOf('ranged_') === 0;
      return {
        weaponId: currentWeaponId,
        skinId: currentSkinId,
        headgearRole: isRangedW ? 'ranged' : 'melee',
        headgearKey: isRangedW ? 'ranged_ranger_hood' : 'melee_war_circlet',
        meleeHeadgearVisible: !!meleeHeadgearGroup.visible,
        rangedHeadgearVisible: !!rangedHeadgearGroup.visible,
        hasHoodDarkLining: true,
        hasHoodOuterTrim: true,
        hasHoodContrastFeather: true,
        hoodDarkenedFactor: 0.80,
        hoodColorHex: '#' + hoodFabricMat.color.getHexString(),
        outfitColorHex: '#' + outfitMat.color.getHexString(),
        featherColorHex: '#' + hoodFeatherMat.color.getHexString(),
        hoodBrimZ: rHoodCowl.position.z,
        hasSculptedPauldrons: true,
        hasLayeredChestTassets: true,
        hasDynamicCloak: true,
        cloakSegments: 3,
        capeSwing: capeSwingMetric
      };
    }

    function dispose() {
      if (glbModel) {
        root.remove(glbModel);
        disposeObject3D(glbModel);
        glbModel = null;
      }
      disposeObject3D(root);
    }

    return {
      group: root,
      slots: slots,
      setGender: applyGenderProportions,
      applyWeaponAndSkin: applyWeaponAndSkin,
      updatePose: updatePose,
      triggerHitFlash: triggerHitFlash,
      setAura: setAura,
      setRescueRing: setRescueRing,
      restoreStandingPose: restoreStandingPose,
      setEffects: setEffects,
      getPoseSnapshot: getPoseSnapshot,
      getRigMeta: getRigMeta,
      getWeaponAlignmentData: getWeaponAlignmentData,
      dispose: dispose
    };
  }

  // ==================== SCULPTED ARMORED TRAINING DUMMY ====================
  function createTrainingDummyRig(tracker) {
    var THREE = window.THREE;
    var root = new THREE.Group();
    root.name = 'trainingDummy';

    var woodPbr = getProceduralPBRSet(THREE, 'wood_planks', tracker);
    var woodMat = new THREE.MeshStandardMaterial({
      map: woodPbr.map,
      bumpMap: woodPbr.bumpMap,
      bumpScale: 0.04,
      roughnessMap: woodPbr.roughnessMap,
      color: 0xa67c52,
      roughness: 0.90,
      metalness: 0.05
    });
    var strawMat = new THREE.MeshStandardMaterial({ color: 0xd8b878, roughness: 0.88, metalness: 0.02 });
    var ironMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.68, roughness: 0.34 });
    var trimMat = new THREE.MeshStandardMaterial({ color: 0xe6c36e, metalness: 0.72, roughness: 0.30 });
    var targetRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.65 });
    var stunMat = tracker
      ? tracker.getSharedMat('stunStar', function () { return new THREE.MeshBasicMaterial({ color: 0xffe066 }); })
      : new THREE.MeshBasicMaterial({ color: 0xffe066 });
    var stunGeo = tracker
      ? tracker.getSharedGeo('stunStar', function () { return new THREE.OctahedronGeometry(0.11, 0); })
      : new THREE.OctahedronGeometry(0.11, 0);
    var flashMats = [woodMat, strawMat, ironMat, trimMat, targetRedMat];

    var base = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.82, 0.18, 12), ironMat);
    base.position.y = 0.09;
    base.receiveShadow = true;
    root.add(base);

    var dummyContactAo = new THREE.Mesh(
      tracker ? tracker.getSharedGeo('dummy_ao_disc', function () { return new THREE.PlaneGeometry(2.25, 2.25); }) : new THREE.PlaneGeometry(2.25, 2.25),
      tracker ? tracker.getSharedMat('shadowContactAoMat', function () {
        return new THREE.MeshBasicMaterial({
          map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker),
          color: 0x020306,
          transparent: true,
          opacity: 0.62,
          depthWrite: false
        });
      }) : new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_soft_glow', null), color: 0x020306, transparent: true, opacity: 0.62, depthWrite: false })
    );
    dummyContactAo.rotation.x = -Math.PI * 0.5;
    dummyContactAo.position.y = 0.018;
    root.add(dummyContactAo);

    var pivot = new THREE.Group();
    pivot.position.y = 0.18;
    root.add(pivot);

    var post = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.13, 1.98, 8), woodMat);
    post.position.y = 0.96;
    post.castShadow = true;
    pivot.add(post);

    var torsoMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.36, 0.92, 10), strawMat);
    torsoMesh.position.y = 1.18;
    torsoMesh.castShadow = true;
    pivot.add(torsoMesh);

    // Layered leather armor strap + iron breastguard + stitched bullseye
    var strap = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.44, 0.22, 10), woodMat);
    strap.position.y = 0.95;
    pivot.add(strap);
    var bullseyeOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.05, 14), targetRedMat);
    bullseyeOuter.rotation.x = Math.PI * 0.5;
    bullseyeOuter.position.set(0, 1.24, 0.40);
    var bullseyeCore = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 12), trimMat);
    bullseyeCore.rotation.x = Math.PI * 0.5;
    bullseyeCore.position.set(0, 1.24, 0.42);
    pivot.add(bullseyeOuter, bullseyeCore);

    var crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.14, 0.14), woodMat);
    crossBar.position.y = 1.48;
    pivot.add(crossBar);
    var dPauldronL = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.26), ironMat);
    dPauldronL.position.set(0.56, 1.50, 0);
    var dPauldronR = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.26), ironMat);
    dPauldronR.position.set(-0.56, 1.50, 0);
    pivot.add(dPauldronL, dPauldronR);

    // Horned training knight helm
    var helm = new THREE.Mesh(new THREE.DodecahedronGeometry(0.29, 1), ironMat);
    helm.position.y = 1.88;
    helm.castShadow = true;
    var visorBar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.07, 0.08), trimMat);
    visorBar.position.set(0, 1.86, 0.25);
    var hornL = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.22, 5), trimMat);
    hornL.position.set(0.24, 2.04, 0);
    hornL.rotation.z = -0.55;
    var hornR = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.22, 5), trimMat);
    hornR.position.set(-0.24, 2.04, 0);
    hornR.rotation.z = 0.55;
    pivot.add(helm, visorBar, hornL, hornR);

    var stunRing = new THREE.Group();
    stunRing.position.y = 2.42;
    stunRing.visible = false;
    for (var s = 0; s < 4; s++) {
      var ang = (s / 4) * Math.PI * 2;
      var star = new THREE.Mesh(stunGeo, stunMat);
      star.position.set(Math.cos(ang) * 0.45, 0, Math.sin(ang) * 0.45);
      stunRing.add(star);
    }
    pivot.add(stunRing);

    var markCtrl = createSharedArcaneMarkGroup(THREE, tracker, 2.58, 0.62);
    root.add(markCtrl.group);

    var statusCtrl = createSharedStatusVisualGroup(THREE, tracker, 2.1, 0.65);
    root.add(statusCtrl.group);

    if (tracker) tracker.track(root);

    var hitFlash = 0;
    var wobbleAmp = 0;
    var wobbleDirX = 0;
    var wobbleDirZ = 1;
    var wobblePhase = 0;
    var stunned = false;
    var frozen = false;
    var markCount = 0;
    var clock = 0;

    function triggerHit(dirX, dirZ, strength) {
      hitFlash = 0.12;
      wobbleAmp = Math.min(0.42, strength || 0.24);
      wobbleDirX = dirX || 0;
      wobbleDirZ = dirZ || 1;
      wobblePhase = 0;
    }

    function setStunned(isStunned) {
      stunned = !!isStunned;
      stunRing.visible = stunned;
      statusCtrl.state.stunned = stunned;
    }
    function setFrozen(isFrozen) { frozen = !!isFrozen; }
    function setArcaneMarks(count) { markCount = count | 0; }
    function setStatuses(st) {
      var s = st || {};
      statusCtrl.state.burning = !!s.burning;
      statusCtrl.state.poisoned = !!s.poisoned;
      statusCtrl.state.shocked = !!s.shocked;
      if (s.stunned !== undefined) setStunned(!!s.stunned);
    }
    function getStatusVisualState() {
      return {
        burning: statusCtrl.burnGroup.visible,
        poisoned: statusCtrl.poisonGroup.visible,
        shocked: statusCtrl.shockGroup.visible,
        stunned: stunRing.visible && statusCtrl.crackGroup.visible
      };
    }

    function update(dt) {
      clock += dt;
      if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - dt);

      // Phase 2.11 Unified Hit Feedback: localized warm amber highlight preserving 3D wood/iron shading (ZERO white bleach!)
      var hitDecay = hitFlash > 0 ? NS.utils.clamp(hitFlash / 0.12, 0, 1) : 0;
      var emHex = hitFlash > 0 ? 0xd96218 : (frozen ? 0x38bdf8 : 0x000000);
      var emInt = hitFlash > 0 ? (0.36 * hitDecay) : (frozen ? 0.48 : 0);
      for (var i = 0; i < flashMats.length; i++) {
        flashMats[i].emissive.setHex(emHex);
        flashMats[i].emissiveIntensity = emInt;
      }

      if (wobbleAmp > 0.002 && !frozen) {
        wobblePhase += dt * 28;
        wobbleAmp *= Math.exp(-dt * 8.5);
        var tilt = Math.sin(wobblePhase) * wobbleAmp;
        pivot.rotation.x = wobbleDirZ * tilt;
        pivot.rotation.z = -wobbleDirX * tilt;
      } else {
        pivot.rotation.x = 0;
        pivot.rotation.z = 0;
      }
      if (stunned) stunRing.rotation.y += dt * 4.5;
      updateArcaneMarkOrbs(markCtrl, markCount, clock);
      updateStatusVisualGroup(statusCtrl, clock);
    }

    function getHitFlashDebugState() {
      return {
        active: hitFlash > 0,
        emissiveHex: woodMat.emissive.getHex(),
        emissiveIntensity: woodMat.emissiveIntensity
      };
    }

    function getBoundingBox(outBox) {
      var box = outBox || new THREE.Box3();
      box.setFromCenterAndSize(
        new THREE.Vector3(root.position.x, root.position.y + 1.1, root.position.z),
        new THREE.Vector3(1.4, 2.2, 1.4)
      );
      return box;
    }

    function dispose() {
      if (tracker) tracker.release(root);
      else disposeObject3D(root);
    }

    return {
      group: root,
      triggerHit: triggerHit,
      setStunned: setStunned,
      setFrozen: setFrozen,
      setArcaneMarks: setArcaneMarks,
      setStatuses: setStatuses,
      getStatusVisualState: getStatusVisualState,
      getHitFlashDebugState: getHitFlashDebugState,
      update: update,
      getBoundingBox: getBoundingBox,
      dispose: dispose
    };
  }

  // ==================== PHASE 2.9 REFINED 4 CH1 MOBS + ANCIENT TREANT BOSS (3-MAP PBR + SHARED GEOMETRY POOL) ====================
  function createEnemyRig(enemyDef, tracker) {
    var THREE = window.THREE;
    var root = new THREE.Group();
    root.name = 'enemy_' + enemyDef.id;

    var primaryMat = new THREE.MeshStandardMaterial({ color: enemyDef.color || 0x4ade80, roughness: 0.78, metalness: 0.08 });
    var darkMat = new THREE.MeshStandardMaterial({ color: 0x222c33, roughness: 0.84, metalness: 0.14 });
    var accentMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.28, metalness: 0.72 });
    var glowHex = enemyDef.isBoss ? 0x34f57a : (enemyDef.archetype === 'melee' ? 0xff1e42 : (enemyDef.archetype === 'bomber' ? 0xff7b1c : 0xeef538));
    var glowMat = new THREE.MeshStandardMaterial({
      color: glowHex,
      emissive: glowHex,
      emissiveIntensity: 0.95,
      roughness: 0.25
    });
    var flashMats = [primaryMat, darkMat, accentMat, glowMat];

    function sharedGeo(key, fn) { return tracker ? tracker.getSharedGeo(key, fn) : fn(); }
    function sharedMat(key, fn) { return tracker ? tracker.getSharedMat(key, fn) : fn(); }

    var shadow = new THREE.Mesh(
      sharedGeo('shadow_ao_' + enemyDef.archetype, function () { return new THREE.PlaneGeometry((enemyDef.radius || 0.6) * 3.1, (enemyDef.radius || 0.6) * 3.1); }),
      sharedMat('shadowContactAoMat', function () {
        return new THREE.MeshBasicMaterial({
          map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker),
          color: 0x020306,
          transparent: true,
          opacity: 0.62,
          depthWrite: false
        });
      })
    );
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.019;
    root.add(shadow);

    var bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    var arch = enemyDef.archetype;
    var defId = enemyDef.id || '';
    var armL = null;
    var armR = null;
    var pulseMesh = null;
    var totemHalo = null;
    var tetherMesh = null;
    var tetherMat = null;
    var tetherGroup = null;
    var tetherCoreMesh = null;
    var tetherSheathMesh = null;
    var tetherSheathMat = null;
    var tetherRingsInst = null;
    var tetherEmitOrb = null;
    var tetherAbsorbOrb = null;
    var tetherDist = 0;
    var flailPivot = null;
    var flailChainInst = null;
    var flailMeteorGrp = null;
    var flailTrailMat = null;
    var flailTrailMesh = null;
    var flailSpinSpeed = 0;
    var mortarBarrelGrp = null;
    var cannonRecoil = 0;
    var colJawL = null;
    var colJawR = null;
    var bossPhase = 1;
    var hammerOverheated = false;
    var hammerGlowMat = null;
    var colossusP1HeadGrp = null;
    var colossusP2Pivot = null;
    var colossusP2HeadGrp = null;
    var overheatSparksInst = null;
    var strikeOriginMarker = null;
    var strikeFaceMarker = null;
    var handleTipMarker = null;
    var p2StrikeOriginMarker = null;
    var p2StrikeFaceMarker = null;
    var p2HandleTipMarker = null;
    var axeFistMarker = null;
    var axeGripMarker = null;
    var axeHeadOriginMarker = null;
    var axeBladeEdgeMarker = null;
    var bomberShards = [];
    var bomberShardsInst = null;
    var shardDummy = new THREE.Object3D();
    var _upAxis = new THREE.Vector3(0, 1, 0);
    var _tetherDir = new THREE.Vector3();
    var _quatTmp = new THREE.Quaternion();
    var _quatRoll = new THREE.Quaternion();
    var _zAxis = new THREE.Vector3(0, 0, 1);
    var pylonCoilUpper = null;
    var pylonCoilLower = null;
    var pylonArcs = [];
    var pylonHpFrac = 1.0;
    var overseerPhase = 1;
    var overseerP1Group = null;
    var overseerP2Group = null;
    var weaverP1StaffGrp = null;
    var weaverP2ScytheGrp = null;
    var weaverHaloGrp = null;
    var weaverLaserGrp = null;
    var weaverLaserBeams = [];
    var weaverLaserRingsInst = null;
    var weaverLaserSparksInst = null;
    var weaverLaserState = { active: false, count: 0, baseA: 0, lengths: [13, 13, 13], overloaded: false, isWarn: false };
    var vwRobePanelsInst = null;
    var vwRobeTrimsInst = null;
    var vwRobeRunesInst = null;
    var weaverGravityMesh = null;
    var weaverBhDisk = null;
    var weaverBhDustInst = null;
    var weaverBhRipples = [];
    var weaverScytheMat = null;
    var arcanistRing = null;
    var arcanistCrystalsInst = null;
    var arcanistCrysRimsInst = null;
    var rgPlatesGrp = null;
    var vsMistInst = null;
    var arbiterWingsGrp = null;
    var arbiterWingPivots = [];
    var arbiterWingMat = null;
    var arbiterWingTipMat = null;
    var arbiterP2BladeL = null;
    var arbiterP2BladeR = null;
    var treantRuneMat = null;
    var treantVinesInst = null;
    var treantVineAnchors = [];
    var vaBowGrp = null;
    var vaStrTop = null;
    var vaStrBot = null;
    var vaArrowGrp = null;
    var vaArrowMat = null;
    var vaLeavesInst = null;
    var vaDrawAmt = 0;
    var rigMeta = {};
    var height = 1.65;

    if (defId === 'void_weaver') {
      // ==================== PHASE 4B / 4B.6 FINAL BOSS: VOID WEAVER (8-PANEL LAYERED FLOATING ASTRAL ROBE ARMOR + SCULPTED DUAL-TIER PAULDRONS + P2 SLIM PLASMA HALO LASERS!) ====================
      height = 4.35;
      rigMeta = {
        isVoidWeaver: true,
        bossPhase: 1,
        hasAstralStaff: true,
        hasDualVoidScythes: false,
        hasAstralHalo: false,
        voidOverloaded: false,
        robePanelCount: 8,
        hasPlainConeBody: false,
        hasLayeredAstralRobe: true,
        hasDualTierPauldrons: true,
        hasPlasmaHaloLasers: true,
        laserCoreRadius: 0.042,
        laserSheathRadius: 0.17,
        hasLaserCoaxialRings: true,
        hasLaserImpactSparks: true,
        gravityVisualKey: 'event_horizon_blackhole',
        usesMagicBowVortexTex: false,
        weaponKey: 'astral_fate_staff'
      };
      var vwObsMat = new THREE.MeshStandardMaterial({ color: 0x101526, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.72 });
      var vwGoldMat = new THREE.MeshStandardMaterial({ color: 0xd8e4f5, roughness: 0.16, metalness: 0.95, envMapIntensity: 1.92 });
      var vwRobeMat = new THREE.MeshStandardMaterial({ color: 0x11172a, roughness: 0.36, metalness: 0.58, envMapIntensity: 1.55 });
      var vwAbyssMat = new THREE.MeshStandardMaterial({ color: 0x070a14, roughness: 0.92, metalness: 0.08 });
      var vwVioletMat = new THREE.MeshStandardMaterial({ color: 0x7c8cff, emissive: 0x5b4bff, emissiveIntensity: 1.55, roughness: 0.16 });
      weaverScytheMat = new THREE.MeshStandardMaterial({ color: 0xe8f2ff, emissive: 0x7c8cff, emissiveIntensity: 1.75, roughness: 0.12, metalness: 0.72 });
      hammerGlowMat = weaverScytheMat;
      flashMats.push(vwObsMat, vwGoldMat, vwRobeMat, vwVioletMat);

      // Multi-Layered Floating Astral Robe Armor: 8 staggered overlapping beveled deep-obsidian skirt panels + cold-silver edge trim inlays + subtle inner indigo rune strips (3 batched InstancedMeshes!)
      var vwRobePanelGeo = sharedGeo('vw_robe_panel_4b6', function () {
        var sh = new THREE.Shape();
        sh.moveTo(-0.20, 0.0);
        sh.lineTo(0.20, 0.0);
        sh.lineTo(0.32, -1.55);
        sh.lineTo(0.0, -2.08);
        sh.lineTo(-0.32, -1.55);
        sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.068, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.018, bevelSegments: 1 });
        g.translate(0, 0, -0.034);
        return g;
      });
      var vwRobeTrimGeo = sharedGeo('vw_robe_trim_4b6', function () {
        var sh = new THREE.Shape();
        sh.moveTo(-0.23, -1.42);
        sh.lineTo(0.0, -1.96);
        sh.lineTo(0.23, -1.42);
        sh.lineTo(0.16, -1.36);
        sh.lineTo(0.0, -1.78);
        sh.lineTo(-0.16, -1.36);
        sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.028, bevelEnabled: false });
        g.translate(0, 0, 0.044);
        return g;
      });
      var vwRobeRuneGeo = sharedGeo('vw_robe_rune_4b6', function () {
        var g = new THREE.BoxGeometry(0.064, 1.18, 0.024);
        g.translate(0, -0.84, 0.048);
        return g;
      });
      vwRobePanelsInst = new THREE.InstancedMesh(vwRobePanelGeo, vwRobeMat, 8);
      vwRobePanelsInst.name = 'weaver_layered_robe_panels';
      vwRobePanelsInst.castShadow = true;
      vwRobeTrimsInst = new THREE.InstancedMesh(vwRobeTrimGeo, vwGoldMat, 8);
      vwRobeRunesInst = new THREE.InstancedMesh(vwRobeRuneGeo, vwVioletMat, 8);
      var vwInnerVoid = new THREE.Mesh(sharedGeo('vw_inner_void_4b6', function () { return new THREE.CylinderGeometry(0.42, 0.56, 1.72, 8); }), vwAbyssMat);
      vwInnerVoid.position.y = 1.44;
      for (var rpi = 0; rpi < 8; rpi++) {
        var rAng = (rpi / 8) * Math.PI * 2 + 0.18;
        var isOuterPanel = (rpi % 2 === 0);
        var pRad = isOuterPanel ? 0.62 : 0.53;
        var pTilt = isOuterPanel ? -0.24 : -0.15;
        shardDummy.position.set(Math.sin(rAng) * pRad, 2.24, Math.cos(rAng) * pRad);
        shardDummy.rotation.set(0, rAng, 0);
        shardDummy.rotateX(pTilt);
        shardDummy.scale.set(isOuterPanel ? 1.06 : 0.94, isOuterPanel ? 1.04 : 0.96, 1);
        shardDummy.updateMatrix();
        vwRobePanelsInst.setMatrixAt(rpi, shardDummy.matrix);
        vwRobeTrimsInst.setMatrixAt(rpi, shardDummy.matrix);
        vwRobeRunesInst.setMatrixAt(rpi, shardDummy.matrix);
      }
      vwRobePanelsInst.instanceMatrix.needsUpdate = true;
      vwRobeTrimsInst.instanceMatrix.needsUpdate = true;
      vwRobeRunesInst.instanceMatrix.needsUpdate = true;

      var vwTorso = new THREE.Mesh(sharedGeo('vw_torso', function () { return new THREE.CylinderGeometry(0.76, 0.56, 1.38, 8); }), vwObsMat);
      vwTorso.position.y = 2.68; vwTorso.castShadow = true;
      var vwChestCore = new THREE.Mesh(sharedGeo('vw_core', function () { return new THREE.OctahedronGeometry(0.42, 0); }), vwVioletMat);
      vwChestCore.position.set(0, 2.74, 0.56);
      pulseMesh = vwChestCore;
      var vwCollar = new THREE.Mesh(sharedGeo('vw_collar', function () { return new THREE.TorusGeometry(0.76, 0.11, 6, 10); }), vwGoldMat);
      vwCollar.rotation.x = Math.PI * 0.5; vwCollar.position.set(0, 3.36, 0);
      var vwHood = new THREE.Mesh(sharedGeo('vw_hood', function () { return new THREE.ConeGeometry(0.54, 1.04, 7); }), vwObsMat);
      vwHood.position.set(0, 3.84, 0.04); vwHood.rotation.x = 0.16;
      var vwCrownInst = new THREE.InstancedMesh(sharedGeo('vw_crown', function () { return new THREE.BoxGeometry(1, 1, 1); }), vwGoldMat, 3);
      shardDummy.position.set(0, 3.74, 0.36); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.56, 0.12, 0.14); shardDummy.updateMatrix(); vwCrownInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0.56, 3.92, 0.04); shardDummy.rotation.set(0, 0, -0.35); shardDummy.scale.set(0.14, 0.68, 0.14); shardDummy.updateMatrix(); vwCrownInst.setMatrixAt(1, shardDummy.matrix);
      shardDummy.position.set(-0.56, 3.92, 0.04); shardDummy.rotation.set(0, 0, 0.35); shardDummy.updateMatrix(); vwCrownInst.setMatrixAt(2, shardDummy.matrix);
      vwCrownInst.instanceMatrix.needsUpdate = true;

      // Sculpted Dual-Tier Pointed Astral Pauldrons (obsidian armored fins + brushed cold-silver edge ridges, batched into 2 InstancedMeshes!)
      var vwPaulGeo = sharedGeo('vw_paul_fin_4b6', function () {
        var sh = new THREE.Shape();
        sh.moveTo(0.0, -0.14);
        sh.lineTo(0.54, -0.10);
        sh.lineTo(0.92, 0.24);
        sh.lineTo(0.36, 0.26);
        sh.lineTo(-0.08, 0.10);
        sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.42, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 1 });
        g.translate(0, 0, -0.21);
        return g;
      });
      var vwPaulPlateInst = new THREE.InstancedMesh(vwPaulGeo, vwObsMat, 4);
      vwPaulPlateInst.name = 'weaver_dual_tier_pauldrons';
      vwPaulPlateInst.castShadow = true;
      var vwPaulTrimInst = new THREE.InstancedMesh(vwPaulGeo, vwGoldMat, 4);
      var paulSpecs = [
        { x: 0.78, y: 3.24, z: 0.0, sx: 1.08, sy: 1.05, sz: 1.02, rz: 0.16 },
        { x: -0.78, y: 3.24, z: 0.0, sx: -1.08, sy: 1.05, sz: 1.02, rz: -0.16 },
        { x: 0.88, y: 2.90, z: 0.02, sx: 0.86, sy: 0.78, sz: 0.84, rz: -0.22 },
        { x: -0.88, y: 2.90, z: 0.02, sx: -0.86, sy: 0.78, sz: 0.84, rz: 0.22 }
      ];
      for (var psi = 0; psi < 4; psi++) {
        var ps = paulSpecs[psi];
        shardDummy.position.set(ps.x, ps.y, ps.z);
        shardDummy.rotation.set(0, 0, ps.rz);
        shardDummy.scale.set(ps.sx, ps.sy, ps.sz);
        shardDummy.updateMatrix();
        vwPaulPlateInst.setMatrixAt(psi, shardDummy.matrix);
        shardDummy.position.set(ps.x, ps.y + 0.045, ps.z);
        shardDummy.scale.set(ps.sx * 1.05, ps.sy * 0.24, ps.sz * 1.08);
        shardDummy.updateMatrix();
        vwPaulTrimInst.setMatrixAt(psi, shardDummy.matrix);
      }
      vwPaulPlateInst.instanceMatrix.needsUpdate = true;
      vwPaulTrimInst.instanceMatrix.needsUpdate = true;

      var vwEye = new THREE.Mesh(sharedGeo('vw_eye', function () { return new THREE.BoxGeometry(0.46, 0.10, 0.14); }), vwVioletMat);
      vwEye.position.set(0, 3.62, 0.42);
      var vwCape = new THREE.Mesh(
        sharedGeo('vw_cape', function () { return new THREE.PlaneGeometry(1.75, 2.75); }),
        new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_vortex_nebula', tracker), color: 0x6c7cff, transparent: true, opacity: 0.56, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      vwCape.position.set(0, 2.08, -0.74); vwCape.rotation.x = 0.22;

      armL = new THREE.Group(); armL.position.set(1.06, 2.98, 0.10);
      armR = new THREE.Group(); armR.position.set(-1.06, 2.98, 0.10);
      var vwArmGeo = sharedGeo('vw_arm', function () { return new THREE.CylinderGeometry(0.16, 0.20, 1.15, 6); });
      var vwArmL = new THREE.Mesh(vwArmGeo, vwObsMat); vwArmL.position.y = -0.52;
      var vwArmR = new THREE.Mesh(vwArmGeo, vwObsMat); vwArmR.position.y = -0.52;
      armL.add(vwArmL);
      armR.add(vwArmR);

      weaverP1StaffGrp = new THREE.Group();
      weaverP1StaffGrp.name = 'weaver_p1_astral_staff';
      weaverP1StaffGrp.position.set(0, -1.04, 0.18);
      var stShaft = new THREE.Mesh(sharedGeo('vw_staff_sh', function () { return new THREE.CylinderGeometry(0.08, 0.10, 3.4, 7); }), vwGoldMat);
      stShaft.position.y = 0.48; stShaft.castShadow = true;
      var stRing = new THREE.Mesh(sharedGeo('vw_staff_rg', function () { return new THREE.TorusGeometry(0.46, 0.07, 6, 14); }), vwGoldMat);
      stRing.position.y = 2.38;
      var stOrb = new THREE.Mesh(sharedGeo('vw_staff_ob', function () { return new THREE.OctahedronGeometry(0.28, 0); }), vwVioletMat);
      stOrb.position.y = 2.38;
      weaverP1StaffGrp.add(stShaft, stRing, stOrb);
      armR.add(weaverP1StaffGrp);

      var scytheBladeGeo = sharedGeo('vw_scythe_blade', function () {
        var sh = new THREE.Shape();
        sh.moveTo(0.0, -0.10);
        sh.quadraticCurveTo(0.55, 0.18, 1.52, -0.12);
        sh.quadraticCurveTo(1.76, -0.32, 1.88, -0.56);
        sh.quadraticCurveTo(1.22, -0.22, 0.0, -0.28);
        sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.055, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.018, bevelSegments: 1 });
        g.translate(0, 0, -0.0275);
        g.rotateY(-Math.PI * 0.5);
        return g;
      });
      var scytheHaftGeo = sharedGeo('vw_scythe_haft', function () { return new THREE.CylinderGeometry(0.075, 0.085, 2.45, 7); });
      function buildVoidScythe(name) {
        var sg = new THREE.Group();
        sg.name = name;
        sg.position.set(0, -1.04, 0.16);
        var shft = new THREE.Mesh(scytheHaftGeo, vwObsMat);
        shft.position.set(0, 0.42, 0);
        var collar = new THREE.Mesh(sharedGeo('vw_sc_col', function () { return new THREE.BoxGeometry(0.22, 0.24, 0.26); }), vwGoldMat);
        collar.position.set(0, 1.56, 0.04);
        var bld = new THREE.Mesh(scytheBladeGeo, weaverScytheMat);
        bld.position.set(0, 1.58, 0.08);
        bld.castShadow = true;
        sg.add(shft, collar, bld);
        return sg;
      }
      var scL = buildVoidScythe('weaver_p2_scythe_L');
      var scR = buildVoidScythe('weaver_p2_scythe_R');
      scL.visible = false;
      scR.visible = false;
      armL.add(scL);
      armR.add(scR);
      weaverP2ScytheGrp = { left: scL, right: scR };
      axeFistMarker = new THREE.Object3D(); axeFistMarker.position.set(0, -1.04, 0.16); armR.add(axeFistMarker);
      axeGripMarker = new THREE.Object3D(); axeGripMarker.position.set(0, 0, 0); scR.add(axeGripMarker);
      axeHeadOriginMarker = new THREE.Object3D(); axeHeadOriginMarker.position.set(0, 1.58, 0); scR.add(axeHeadOriginMarker);
      axeBladeEdgeMarker = new THREE.Object3D(); axeBladeEdgeMarker.position.set(0, 1.58, 1.0); scR.add(axeBladeEdgeMarker);

      weaverHaloGrp = new THREE.Group();
      weaverHaloGrp.name = 'weaver_p2_astral_halo';
      weaverHaloGrp.position.set(0, 3.15, -0.78);
      weaverHaloGrp.visible = false;
      var haloOuter = new THREE.Mesh(sharedGeo('vw_halo_out', function () { return new THREE.TorusGeometry(2.15, 0.13, 6, 28); }), vwGoldMat);
      var haloInner = new THREE.Mesh(sharedGeo('vw_halo_in', function () { return new THREE.TorusGeometry(1.58, 0.08, 6, 24); }), vwVioletMat);
      var haloSpikesInst = new THREE.InstancedMesh(sharedGeo('vw_halo_spk', function () { return new THREE.ConeGeometry(0.11, 0.68, 4); }), vwGoldMat, 12);
      for (var hsi = 0; hsi < 12; hsi++) {
        var hsa = (hsi / 12) * Math.PI * 2;
        shardDummy.position.set(Math.cos(hsa) * 2.48, Math.sin(hsa) * 2.48, 0);
        shardDummy.rotation.set(0, 0, hsa - Math.PI * 0.5);
        shardDummy.scale.set(1, (hsi % 2 === 0) ? 1.25 : 0.85, 1);
        shardDummy.updateMatrix();
        haloSpikesInst.setMatrixAt(hsi, shardDummy.matrix);
      }
      haloSpikesInst.instanceMatrix.needsUpdate = true;
      weaverHaloGrp.add(haloOuter, haloInner, haloSpikesInst);

      weaverLaserGrp = new THREE.Group();
      weaverLaserGrp.name = 'weaver_p2_halo_lasers';
      weaverLaserGrp.position.y = 1.65;
      weaverLaserGrp.visible = false;
      // Phase 4B.6 Plasma-ified P2 Halo Rotating Lasers: razor cold-silver-white core (r=0.042) + textured astral indigo-violet plasma sheath (r=0.17) + sliding coaxial rings + crisp blue-violet pillar impact sparks!
      var lsCoreGeo = sharedGeo('vw_ls_core_4b6', function () { var g = new THREE.CylinderGeometry(0.042, 0.042, 1.0, 6, 1, true); g.rotateX(Math.PI * 0.5); g.translate(0, 0, 0.5); return g; });
      var lsSheathGeo = sharedGeo('vw_ls_sh_4b6', function () { var g = new THREE.CylinderGeometry(0.17, 0.17, 1.0, 8, 1, true); g.rotateX(Math.PI * 0.5); g.translate(0, 0, 0.5); return g; });
      var lsOrbGeo = sharedGeo('vw_ls_orb_4b6', function () { return new THREE.SphereGeometry(0.22, 8, 6); });
      var lsCoreMat = new THREE.MeshBasicMaterial({ color: 0xe8f2ff, transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false });
      var lsSheathMat = new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_trail_grad', tracker), color: 0x5b6cff, transparent: true, opacity: 0.62, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
      for (var lbi = 0; lbi < 3; lbi++) {
        var bGrp = new THREE.Group();
        var bCore = new THREE.Mesh(lsCoreGeo, lsCoreMat);
        var bSheath = new THREE.Mesh(lsSheathGeo, lsSheathMat);
        var bImpact = new THREE.Mesh(lsOrbGeo, lsCoreMat);
        bGrp.add(bCore, bSheath, bImpact);
        bGrp.visible = false;
        weaverLaserGrp.add(bGrp);
        weaverLaserBeams.push({ grp: bGrp, core: bCore, sheath: bSheath, impact: bImpact, coreMat: lsCoreMat, sheathMat: lsSheathMat });
      }
      weaverLaserRingsInst = new THREE.InstancedMesh(
        sharedGeo('vw_ls_ring_4b6', function () { return new THREE.TorusGeometry(0.19, 0.022, 5, 14); }),
        new THREE.MeshBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false }),
        12
      );
      weaverLaserRingsInst.name = 'weaver_laser_coaxial_rings';
      weaverLaserRingsInst.visible = false;
      weaverLaserSparksInst = new THREE.InstancedMesh(
        sharedGeo('vw_ls_spark_4b6', function () { return new THREE.ConeGeometry(0.044, 0.42, 4); }),
        new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false }),
        12
      );
      weaverLaserSparksInst.name = 'weaver_laser_impact_sparks';
      weaverLaserSparksInst.visible = false;
      weaverLaserGrp.add(weaverLaserRingsInst, weaverLaserSparksInst);
      root.add(weaverLaserGrp);

      // Phase 4B.1 Independent 3D "Event Horizon Singularity Black Hole" (ZERO shared Magic Bow vortex texture!)
      weaverGravityMesh = new THREE.Group();
      weaverGravityMesh.name = 'event_horizon_blackhole';
      weaverGravityMesh.visible = false;
      var bhSphere = new THREE.Mesh(
        sharedGeo('vw_bh_sphere', function () { return new THREE.SphereGeometry(1.18, 18, 14); }),
        new THREE.MeshStandardMaterial({ color: 0x030106, roughness: 0.94, metalness: 0.04, emissive: 0x000000 })
      );
      bhSphere.position.set(0, 1.55, 0);
      // Phase 4B.3 Style B Crisp Astral Indigo + Cold Star-Silver Fresnel Event Horizon Rim + 16 Orbiting Fine Accretion Stardust Motes
      var bhFresnelRim = new THREE.Mesh(
        sharedGeo('vw_bh_fresnel', function () { return new THREE.SphereGeometry(1.26, 18, 14); }),
        new THREE.MeshBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.44, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      bhFresnelRim.position.set(0, 1.55, 0);
      weaverBhDisk = new THREE.Group();
      weaverBhDisk.position.set(0, 1.55, 0);
      weaverBhDisk.rotation.set(Math.PI * 0.42, 0.12, 0.24);
      var bhAccretion = new THREE.Mesh(
        sharedGeo('vw_bh_disk', function () { return new THREE.RingGeometry(1.24, 1.96, 36); }),
        new THREE.MeshBasicMaterial({ color: 0x6c7cff, transparent: true, opacity: 0.68, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      var bhPhotonRim = new THREE.Mesh(
        sharedGeo('vw_bh_rim', function () { return new THREE.TorusGeometry(1.24, 0.055, 6, 36); }),
        new THREE.MeshBasicMaterial({ color: 0xe8f2ff, transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      var bhOuterRim = new THREE.Mesh(
        sharedGeo('vw_bh_orim', function () { return new THREE.TorusGeometry(1.96, 0.032, 5, 36); }),
        new THREE.MeshBasicMaterial({ color: 0x4f46e5, transparent: true, opacity: 0.56, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      weaverBhDustInst = new THREE.InstancedMesh(
        sharedGeo('vw_bh_dust', function () { return new THREE.OctahedronGeometry(0.055, 0); }),
        new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false }),
        16
      );
      weaverBhDisk.add(bhAccretion, bhPhotonRim, bhOuterRim, weaverBhDustInst);

      // 3 ultra-low-opacity dark-indigo collapsing spatial ripple rings on floor
      var bhRipGeo = sharedGeo('vw_bh_rip', function () { return new THREE.RingGeometry(0.95, 1.00, 40); });
      for (var bri2 = 0; bri2 < 3; bri2++) {
        var rMatB = new THREE.MeshBasicMaterial({ color: 0x4338ca, transparent: true, opacity: 0.20, side: THREE.DoubleSide, depthWrite: false });
        var rMeshB = new THREE.Mesh(bhRipGeo, rMatB);
        rMeshB.rotation.x = -Math.PI * 0.5;
        rMeshB.position.y = 0.058 + bri2 * 0.004;
        weaverGravityMesh.add(rMeshB);
        weaverBhRipples.push({ mesh: rMeshB, mat: rMatB, phase: bri2 / 3 });
      }
      weaverGravityMesh.add(bhSphere, bhFresnelRim, weaverBhDisk);
      root.add(weaverGravityMesh);

      overheatSparksInst = new THREE.InstancedMesh(
        sharedGeo('vw_ov_spk', function () { return new THREE.OctahedronGeometry(0.11, 0); }),
        new THREE.MeshBasicMaterial({ color: 0xf3e8ff, transparent: true, opacity: 0.94, blending: THREE.AdditiveBlending, depthWrite: false }),
        8
      );
      overheatSparksInst.visible = false;
      bodyGroup.add(overheatSparksInst);

      bodyGroup.add(vwInnerVoid, vwRobePanelsInst, vwRobeTrimsInst, vwRobeRunesInst, vwTorso, vwChestCore, vwCollar, vwHood, vwCrownInst, vwPaulPlateInst, vwPaulTrimInst, vwEye, vwCape, armL, armR, weaverHaloGrp);
    } else if (defId === 'void_crystal') {
      height = 2.85;
      rigMeta = { isVoidCrystal: true, has4LayerOverloadBeam: true, beamLayerCount: 4, conduitLayerCount: 4 };
      var vcObsMat = new THREE.MeshStandardMaterial({ color: 0x111626, roughness: 0.30, metalness: 0.86, envMapIntensity: 1.60 });
      var vcGoldMat = new THREE.MeshStandardMaterial({ color: 0xd6e1f2, roughness: 0.18, metalness: 0.94, envMapIntensity: 1.85 });
      var vcCrysMat = new THREE.MeshStandardMaterial({ color: 0x818cf8, emissive: 0x5b4bff, emissiveIntensity: 1.85, roughness: 0.14 });
      flashMats.push(vcObsMat, vcGoldMat, vcCrysMat);

      var vcBase = new THREE.Mesh(sharedGeo('vc_base', function () { return new THREE.CylinderGeometry(0.62, 0.80, 0.42, 8); }), vcObsMat);
      vcBase.position.y = 0.21; vcBase.castShadow = true;
      var vcCrystal = new THREE.Mesh(sharedGeo('vc_crys', function () { return new THREE.OctahedronGeometry(0.54, 0); }), vcCrysMat);
      vcCrystal.scale.set(0.76, 1.58, 0.76); vcCrystal.position.y = 1.62; vcCrystal.castShadow = true;
      pulseMesh = vcCrystal;
      pylonCoilUpper = new THREE.Mesh(sharedGeo('vc_ring_u', function () { return new THREE.TorusGeometry(0.86, 0.065, 6, 16); }), vcGoldMat);
      pylonCoilUpper.position.y = 1.62;
      pylonCoilLower = new THREE.Mesh(sharedGeo('vc_ring_l', function () { return new THREE.TorusGeometry(0.68, 0.055, 6, 14); }), vcGoldMat);
      pylonCoilLower.position.y = 1.62;
      totemHalo = pylonCoilUpper;

      tetherGroup = new THREE.Group();
      tetherGroup.name = 'void_crystal_4layer_beam';
      tetherGroup.visible = false;
      tetherMesh = tetherGroup;
      tetherMat = new THREE.MeshBasicMaterial({ color: 0xe8f2ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
      tetherCoreMesh = new THREE.Mesh(sharedGeo('py_beam_core', function () { return new THREE.CylinderGeometry(0.085, 0.085, 1.0, 6, 1, true); }), tetherMat);
      tetherSheathMat = new THREE.MeshBasicMaterial({ color: 0x6c7cff, transparent: true, opacity: 0.56, blending: THREE.AdditiveBlending, depthWrite: false });
      tetherSheathMesh = new THREE.Mesh(sharedGeo('py_beam_sheath', function () { return new THREE.CylinderGeometry(0.24, 0.24, 1.0, 8, 1, true); }), tetherSheathMat);
      var vcRingMat = new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false });
      tetherRingsInst = new THREE.InstancedMesh(sharedGeo('py_beam_ring', function () { return new THREE.TorusGeometry(0.26, 0.048, 5, 10); }), vcRingMat, 4);
      tetherEmitOrb = new THREE.Mesh(sharedGeo('py_beam_orb', function () { return new THREE.SphereGeometry(0.26, 8, 6); }), tetherMat);
      tetherAbsorbOrb = new THREE.Mesh(sharedGeo('py_beam_orb', function () { return new THREE.SphereGeometry(0.26, 8, 6); }), tetherSheathMat);
      tetherGroup.add(tetherCoreMesh, tetherSheathMesh, tetherRingsInst, tetherEmitOrb, tetherAbsorbOrb);
      root.add(tetherGroup);
      bodyGroup.add(vcBase, vcCrystal, pylonCoilUpper, pylonCoilLower);
    } else if (defId === 'void_stalker') {
      // Phase 4B.5 Style B + Vivid Magenta Focal Accents: Pointed dark-obsidian shadow pauldrons + split trailing violet-black star-mist assassin cloak + sharp twin vivid-magenta (#e84cff) eyes inside hood + dual glowing curved void sickles (<= 5 deg aligned!)
      height = 1.94;
      rigMeta = {
        isVoidStalker: true,
        isTwinSickleAssassin: true,
        hasStarMistHem: true,
        hasShadowPauldrons: true,
        hasSplitAssassinCloak: true,
        hasTwinMagentaEyes: true,
        weaponKey: 'dual_void_sickles',
        accentColorKey: 'vivid_magenta',
        accentHex: 0xe84cff
      };
      var vsObsMat = new THREE.MeshStandardMaterial({ color: 0x0d1220, roughness: 0.30, metalness: 0.82, envMapIntensity: 1.55 });
      var vsGoldMat = new THREE.MeshStandardMaterial({ color: 0xd4dfef, roughness: 0.18, metalness: 0.94, envMapIntensity: 1.80 });
      var vsBladeMat = new THREE.MeshStandardMaterial({ color: 0xe84cff, emissive: 0xd900ff, emissiveIntensity: 1.20, roughness: 0.18, metalness: 0.16, transparent: true, opacity: 0.96 });
      var vsMistMat = new THREE.MeshBasicMaterial({ color: 0x3b0b58, transparent: true, opacity: 0.64, side: THREE.DoubleSide, depthWrite: false });
      flashMats.push(vsObsMat, vsGoldMat, vsBladeMat);

      var vsTorso = new THREE.Mesh(sharedGeo('vs_slender_body', function () { return new THREE.CylinderGeometry(0.19, 0.27, 0.94, 6); }), vsObsMat);
      vsTorso.position.set(0, 1.06, 0.02); vsTorso.rotation.x = 0.24; vsTorso.castShadow = true;
      var vsHood = new THREE.Mesh(sharedGeo('vs_slender_hood', function () { return new THREE.ConeGeometry(0.25, 0.60, 6); }), vsObsMat);
      vsHood.position.set(0, 1.63, 0.12); vsHood.rotation.x = 0.34;
      var vsScarf = new THREE.Mesh(sharedGeo('vs_scarf', function () { return new THREE.TorusGeometry(0.23, 0.040, 5, 10); }), vsGoldMat);
      vsScarf.rotation.x = Math.PI * 0.5; vsScarf.position.set(0, 1.42, 0.08);
      // Pointed angular dark-obsidian shadow pauldrons w/ cold-silver shoulder spine blades (batched!)
      var vsPaulInst = new THREE.InstancedMesh(sharedGeo('vs_sh_paul', function () { return new THREE.ConeGeometry(0.18, 0.44, 4); }), vsObsMat, 2);
      shardDummy.position.set(0.34, 1.38, 0.04); shardDummy.rotation.set(0.18, 0.22, -1.04); shardDummy.scale.set(1.0, 1.08, 0.72); shardDummy.updateMatrix(); vsPaulInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.34, 1.38, 0.04); shardDummy.rotation.set(0.18, -0.22, 1.04); shardDummy.updateMatrix(); vsPaulInst.setMatrixAt(1, shardDummy.matrix);
      vsPaulInst.instanceMatrix.needsUpdate = true;
      // Sharp slanted twin glowing vivid-magenta eyes recessed inside the dark assassin hood (1 InstancedMesh!)
      var vsEyesInst = new THREE.InstancedMesh(sharedGeo('vs_twin_eye', function () { return new THREE.OctahedronGeometry(0.052, 0); }), vsBladeMat, 2);
      shardDummy.position.set(0.085, 1.54, 0.26); shardDummy.rotation.set(0, 0, -0.28); shardDummy.scale.set(1.35, 0.48, 0.65); shardDummy.updateMatrix(); vsEyesInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.085, 1.54, 0.26); shardDummy.rotation.set(0, 0, 0.28); shardDummy.updateMatrix(); vsEyesInst.setMatrixAt(1, shardDummy.matrix);
      vsEyesInst.instanceMatrix.needsUpdate = true;

      // 3 Split trailing violet-black star-mist assassin cloak tails streaming from upper back (batched InstancedMesh, animated in update()!)
      var mistGeo = sharedGeo('vs_split_cloak_tail', function () {
        var sh = new THREE.Shape();
        sh.moveTo(-0.15, 0); sh.lineTo(0.15, 0); sh.lineTo(0.09, -0.78); sh.lineTo(0.0, -1.08); sh.lineTo(-0.10, -0.74); sh.closePath();
        return new THREE.ShapeGeometry(sh);
      });
      vsMistInst = new THREE.InstancedMesh(mistGeo, vsMistMat, 3);
      for (var mfi = 0; mfi < 3; mfi++) {
        var mAng = (mfi - 1) * 0.44;
        shardDummy.position.set(Math.sin(mAng) * 0.16, 1.32, -0.14 - Math.abs(mfi - 1) * 0.04);
        shardDummy.rotation.set(0.36, mAng, (mfi - 1) * -0.12);
        shardDummy.scale.set(1.05 - Math.abs(mfi - 1) * 0.12, 1.06 - Math.abs(mfi - 1) * 0.10, 1);
        shardDummy.updateMatrix();
        vsMistInst.setMatrixAt(mfi, shardDummy.matrix);
      }
      vsMistInst.instanceMatrix.needsUpdate = true;
      bodyGroup.add(vsMistInst);
      // Dual oversized reverse-gripped curved glowing void sickles aligned cleanly along forward slash plane!
      var sickleGeo = sharedGeo('vs_void_sickle', function () {
        var sh = new THREE.Shape();
        sh.moveTo(0.0, 0.0);
        sh.quadraticCurveTo(0.42, 0.22, 0.96, 0.06);
        sh.quadraticCurveTo(1.22, -0.06, 1.32, -0.34);
        sh.quadraticCurveTo(0.86, -0.06, 0.36, 0.04);
        sh.lineTo(0.0, -0.09);
        sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.036, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1 });
        g.translate(0, 0, -0.018);
        g.rotateY(-Math.PI * 0.5); // maps +X blade sweep to +Z forward!
        return g;
      });
      var sickHaftGeo = sharedGeo('vs_sick_haft', function () { return new THREE.CylinderGeometry(0.032, 0.038, 0.46, 5); });
      armL = new THREE.Group(); armL.position.set(0.32, 1.18, 0.10);
      var sHaftL = new THREE.Mesh(sickHaftGeo, vsGoldMat); sHaftL.rotation.x = Math.PI * 0.5; sHaftL.position.set(0, -0.06, 0.16);
      var sBldL = new THREE.Mesh(sickleGeo, vsBladeMat); sBldL.position.set(0.04, -0.06, 0.26);
      armL.add(sHaftL, sBldL);

      armR = new THREE.Group(); armR.position.set(-0.32, 1.18, 0.10);
      var sHaftR = new THREE.Mesh(sickHaftGeo, vsGoldMat); sHaftR.rotation.x = Math.PI * 0.5; sHaftR.position.set(0, -0.06, 0.16);
      var sBldR = new THREE.Mesh(sickleGeo, vsBladeMat); sBldR.position.set(-0.04, -0.06, 0.26);
      axeFistMarker = new THREE.Object3D(); axeFistMarker.position.set(-0.04, -0.06, 0.26);
      axeGripMarker = new THREE.Object3D(); axeGripMarker.position.set(-0.04, -0.06, 0.26);
      axeHeadOriginMarker = new THREE.Object3D(); axeHeadOriginMarker.position.set(-0.04, -0.06, 0.26);
      axeBladeEdgeMarker = new THREE.Object3D(); axeBladeEdgeMarker.position.set(-0.04, -0.06, 1.26);
      armR.add(sHaftR, sBldR, axeFistMarker, axeGripMarker, axeHeadOriginMarker, axeBladeEdgeMarker);
      bodyGroup.add(vsTorso, vsHood, vsScarf, vsPaulInst, vsEyesInst, armL, armR);
    } else if (defId === 'rift_guardian') {
      // Phase 4B.4 Style B + Ice-Cyan Focal Accents: Legless floating obsidian-silver shield golem + crisp ice-cyan (#4ee8ff) matrix arc shield, core & astral light-lance tip!
      height = 2.30;
      rigMeta = {
        hasTowerShield: true,
        hasAstralHalberd: true,
        isLeglessGolem: true,
        floatingPlateCount: 3,
        hasEnergyMatrixShield: true,
        weaponKey: 'astral_light_lance',
        accentColorKey: 'ice_cyan',
        accentHex: 0x4ee8ff
      };
      var rgObsMat = new THREE.MeshStandardMaterial({ color: 0x111626, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.65 });
      var rgGoldMat = new THREE.MeshStandardMaterial({ color: 0xd6e1f2, roughness: 0.18, metalness: 0.94, envMapIntensity: 1.85 });
      var rgLanceMat = new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00c2ff, emissiveIntensity: 1.12, roughness: 0.18, metalness: 0.24, envMapIntensity: 1.40 });
      var rgCoreMat = new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00b8e6, emissiveIntensity: 1.18, roughness: 0.16, metalness: 0.15 });
      var rgShieldMat = new THREE.MeshStandardMaterial({ color: 0x00d8ff, emissive: 0x00a8e8, emissiveIntensity: 1.05, transparent: true, opacity: 0.62, side: THREE.DoubleSide, roughness: 0.16, metalness: 0.10 });
      flashMats.push(rgObsMat, rgGoldMat, rgLanceMat, rgCoreMat, rgShieldMat);

      // Central floating luminous purple crystal core (hovering cleanly at y=1.35 — ZERO legs!)
      var rgCore = new THREE.Mesh(sharedGeo('rg_vcore', function () { return new THREE.OctahedronGeometry(0.42, 0); }), rgCoreMat);
      rgCore.position.y = 1.38; rgCore.scale.set(0.85, 1.35, 0.85);
      pulseMesh = rgCore;
      var rgCoreRing = new THREE.Mesh(sharedGeo('rg_cring', function () { return new THREE.TorusGeometry(0.56, 0.042, 5, 16); }), rgGoldMat);
      rgCoreRing.rotation.x = Math.PI * 0.5; rgCoreRing.position.y = 1.38;
      arcanistRing = rgCoreRing;

      // 3 Dark-gold trimmed obsidian floating diamond armor plates orbiting the core (batched into 2 InstancedMeshes!)
      rgPlatesGrp = new THREE.Group();
      rgPlatesGrp.position.y = 1.38;
      var plateGeo = sharedGeo('rg_fplate', function () {
        var sh = new THREE.Shape();
        sh.moveTo(0, 0.72); sh.lineTo(0.36, 0.12); sh.lineTo(0.24, -0.64); sh.lineTo(0, -0.78); sh.lineTo(-0.24, -0.64); sh.lineTo(-0.36, 0.12); sh.closePath();
        return new THREE.ExtrudeGeometry(sh, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1 });
      });
      var plateTrimGeo = sharedGeo('rg_fptrim', function () { return new THREE.BoxGeometry(0.68, 0.09, 0.22); });
      var rgPlateInst = new THREE.InstancedMesh(plateGeo, rgObsMat, 3);
      rgPlateInst.castShadow = true;
      var rgTrimInst = new THREE.InstancedMesh(plateTrimGeo, rgGoldMat, 3);
      for (var pi3 = 0; pi3 < 3; pi3++) {
        var pa3 = (pi3 / 3) * Math.PI * 2 + Math.PI / 6;
        shardDummy.position.set(Math.sin(pa3) * 0.48, 0, Math.cos(pa3) * 0.48);
        shardDummy.rotation.set(0, pa3, 0);
        shardDummy.scale.set(1, 1, 1);
        shardDummy.updateMatrix();
        rgPlateInst.setMatrixAt(pi3, shardDummy.matrix);
        shardDummy.position.set(Math.sin(pa3) * 0.56, 0.16, Math.cos(pa3) * 0.56);
        shardDummy.updateMatrix();
        rgTrimInst.setMatrixAt(pi3, shardDummy.matrix);
      }
      rgPlateInst.instanceMatrix.needsUpdate = true;
      rgTrimInst.instanceMatrix.needsUpdate = true;
      rgPlatesGrp.add(rgPlateInst, rgTrimInst);

      // Front Curved Translucent Astral Energy Matrix Arc Shield (+Z, clearly marks 120 deg 65% frontal DR!)
      armL = new THREE.Group(); armL.position.set(0, 1.34, 0.12);
      var arcShield = new THREE.Mesh(
        sharedGeo('rg_arc_sh', function () { return new THREE.CylinderGeometry(0.96, 0.96, 1.36, 14, 1, true, -1.02, 2.04); }),
        rgShieldMat
      );
      var arcRimsInst = new THREE.InstancedMesh(sharedGeo('rg_arc_rt', function () { return new THREE.TorusGeometry(0.97, 0.042, 5, 16, 2.04); }), rgGoldMat, 2);
      shardDummy.position.set(0, 0.68, 0); shardDummy.rotation.set(Math.PI * 0.5, 0, Math.PI * 0.5 - 1.02); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix();
      arcRimsInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, -0.68, 0); shardDummy.updateMatrix();
      arcRimsInst.setMatrixAt(1, shardDummy.matrix);
      arcRimsInst.instanceMatrix.needsUpdate = true;
      armL.add(arcShield, arcRimsInst);

      // Right Floating Sharp Golden Astral Light-Lance (strictly forward +Z <= 5 deg aligned!)
      armR = new THREE.Group(); armR.position.set(-0.92, 1.44, 0.18);
      axeFistMarker = new THREE.Object3D(); axeFistMarker.position.set(0, 0, 0);
      var lanceGrp = new THREE.Group(); lanceGrp.name = 'astral_light_lance';
      axeGripMarker = new THREE.Object3D(); axeGripMarker.position.set(0, 0, 0);
      var lShaft = new THREE.Mesh(sharedGeo('rg_lshaft', function () { var g = new THREE.CylinderGeometry(0.045, 0.065, 2.35, 6); g.rotateX(Math.PI * 0.5); return g; }), rgGoldMat);
      lShaft.position.z = 0.42;
      var lGuard = new THREE.Mesh(sharedGeo('rg_lguard', function () { return new THREE.OctahedronGeometry(0.18, 0); }), rgCoreMat);
      lGuard.position.z = 0.10;
      var lTip = new THREE.Mesh(sharedGeo('rg_ltip', function () { var g = new THREE.ConeGeometry(0.14, 1.08, 4); g.rotateX(Math.PI * 0.5); return g; }), rgLanceMat);
      lTip.position.z = 1.88;
      axeHeadOriginMarker = new THREE.Object3D(); axeHeadOriginMarker.position.set(0, 0, 0.88);
      axeBladeEdgeMarker = new THREE.Object3D(); axeBladeEdgeMarker.position.set(0, 0, 1.88);
      lanceGrp.add(axeGripMarker, lShaft, lGuard, lTip, axeHeadOriginMarker, axeBladeEdgeMarker);
      armR.add(axeFistMarker, lanceGrp);
      bodyGroup.add(rgCore, rgCoreRing, rgPlatesGrp, armL, armR);
    } else if (defId === 'astral_arcanist') {
      // Phase 4B.5 Style B + Warm Starlight-Gold Focal Accents: Multi-layered overlapping beveled obsidian star-robe skirts w/ cold-silver hems + hovering cold-silver curved shoulder half-rings (ZERO plain ConeGeometry!) + Starlight-Gold (#ffd66b) rotating star-wheel & 3 orbiting crystals!
      height = 2.30;
      rigMeta = {
        isAstralArcanist: true,
        isFacelessPriest: true,
        hasStarRing: true,
        hasStarWheel: true,
        hasLayeredStarRobe: true,
        hasPlainConeBody: false,
        hasShoulderHalfRings: true,
        floatingCrystalCount: 3,
        accentColorKey: 'starlight_gold',
        accentHex: 0xffd66b
      };
      var aaRobeMat = new THREE.MeshStandardMaterial({ color: 0x111728, roughness: 0.34, metalness: 0.58, envMapIntensity: 1.50 });
      var aaGoldMat = new THREE.MeshStandardMaterial({ color: 0xd6e1f2, roughness: 0.17, metalness: 0.94, envMapIntensity: 1.88 });
      var aaWheelMat = new THREE.MeshStandardMaterial({ color: 0xffb800, emissive: 0xd97706, emissiveIntensity: 0.94, roughness: 0.24, metalness: 0.46, envMapIntensity: 1.38 });
      var aaGlowMat = new THREE.MeshStandardMaterial({ color: 0xffc824, emissive: 0xf59e0b, emissiveIntensity: 1.15, roughness: 0.16, metalness: 0.15 });
      flashMats.push(aaRobeMat, aaGoldMat, aaWheelMat, aaGlowMat);

      // 6 Overlapping full-height beveled obsidian star-robe skirt panels (replaces plain ConeGeometry & inner cylinder cleanly -> saves DC!)
      var aaPanelGeo = sharedGeo('aa_robe_panel_v3', function () {
        var sh = new THREE.Shape();
        sh.moveTo(-0.12, 0.86);
        sh.lineTo(0.12, 0.86);
        sh.lineTo(0.28, -0.44);
        sh.lineTo(0.0, -0.64);
        sh.lineTo(-0.28, -0.44);
        sh.closePath();
        return new THREE.ExtrudeGeometry(sh, { depth: 0.062, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.018, bevelSegments: 1 });
      });
      var aaSkirtInst = new THREE.InstancedMesh(aaPanelGeo, aaRobeMat, 6);
      aaSkirtInst.castShadow = true;
      var aaSkirtTrimInst = new THREE.InstancedMesh(sharedGeo('aa_hem_bar', function () { return new THREE.BoxGeometry(0.42, 0.055, 0.085); }), aaGoldMat, 6);
      for (var api = 0; api < 6; api++) {
        var apA = (api / 6) * Math.PI * 2;
        var outR = (api % 2 === 0) ? 0.26 : 0.21;
        var tiltOut = (api % 2 === 0) ? -0.22 : -0.14;
        shardDummy.position.set(Math.sin(apA) * outR, 0.78 + (api % 2) * 0.04, Math.cos(apA) * outR);
        shardDummy.rotation.set(0, apA, 0);
        shardDummy.rotateX(tiltOut);
        shardDummy.scale.set(1.0, 1.0, 1.0);
        shardDummy.updateMatrix();
        aaSkirtInst.setMatrixAt(api, shardDummy.matrix);
        // Matching brushed cold-silver metallic hem trim bar on each star-robe petal
        var trimR = outR + 0.16;
        shardDummy.position.set(Math.sin(apA) * trimR, 0.26 + (api % 2) * 0.04, Math.cos(apA) * trimR);
        shardDummy.rotation.set(0, apA, 0);
        shardDummy.rotateX(tiltOut);
        shardDummy.updateMatrix();
        aaSkirtTrimInst.setMatrixAt(api, shardDummy.matrix);
      }
      aaSkirtInst.instanceMatrix.needsUpdate = true;
      aaSkirtTrimInst.instanceMatrix.needsUpdate = true;

      // Hovering brushed cold-silver curved shoulder half-rings framing upper collar (1 InstancedMesh!)
      var aaShRingsInst = new THREE.InstancedMesh(sharedGeo('aa_sh_hwing', function () { return new THREE.TorusGeometry(0.30, 0.036, 5, 12, Math.PI * 0.94); }), aaGoldMat, 2);
      shardDummy.position.set(0.44, 1.60, 0); shardDummy.rotation.set(0.24, -0.18, -0.52); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); aaShRingsInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.44, 1.60, 0); shardDummy.rotation.set(0.24, Math.PI + 0.18, -0.52); shardDummy.updateMatrix(); aaShRingsInst.setMatrixAt(1, shardDummy.matrix);
      aaShRingsInst.instanceMatrix.needsUpdate = true;

      // Floating Luminous Warm Starlight-Gold Star-Wheel hovering directly above collar (NO traditional head!)
      arcanistRing = new THREE.Group();
      arcanistRing.position.set(0, 2.04, 0);
      var swRim = new THREE.Mesh(sharedGeo('aa_sw_rim', function () { return new THREE.TorusGeometry(0.36, 0.044, 6, 18); }), aaWheelMat);
      var swSpokesInst = new THREE.InstancedMesh(sharedGeo('aa_sw_sp', function () { return new THREE.BoxGeometry(0.70, 0.044, 0.044); }), aaWheelMat, 2);
      shardDummy.position.set(0, 0, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix();
      swSpokesInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.rotation.set(0, 0, Math.PI * 0.5); shardDummy.updateMatrix();
      swSpokesInst.setMatrixAt(1, shardDummy.matrix);
      swSpokesInst.instanceMatrix.needsUpdate = true;
      var swDot = new THREE.Mesh(sharedGeo('aa_sw_dot', function () { return new THREE.OctahedronGeometry(0.15, 0); }), aaGlowMat);
      pulseMesh = swDot;
      arcanistRing.add(swRim, swSpokesInst, swDot);

      // 3 Orbiting Starlight-Gold Rune Crystals circling the priest (batched into 2 InstancedMeshes — zero arms!)
      var crysGeoA = sharedGeo('aa_crys3', function () { return new THREE.OctahedronGeometry(0.17, 0); });
      var crysRingGeo = sharedGeo('aa_crys3_r', function () { return new THREE.TorusGeometry(0.22, 0.026, 4, 10); });
      arcanistCrystalsInst = new THREE.InstancedMesh(crysGeoA, aaGlowMat, 3);
      arcanistCrysRimsInst = new THREE.InstancedMesh(crysRingGeo, aaWheelMat, 3);
      for (var aci = 0; aci < 3; aci++) {
        var acA0 = (aci / 3) * Math.PI * 2;
        shardDummy.position.set(Math.cos(acA0) * 0.86, 1.44, Math.sin(acA0) * 0.86);
        shardDummy.rotation.set(0, -acA0, 0);
        shardDummy.scale.set(0.75, 1.55, 0.75);
        shardDummy.updateMatrix();
        arcanistCrystalsInst.setMatrixAt(aci, shardDummy.matrix);
        shardDummy.rotation.set(Math.PI * 0.5, 0, 0);
        shardDummy.scale.set(1, 1, 1);
        shardDummy.updateMatrix();
        arcanistCrysRimsInst.setMatrixAt(aci, shardDummy.matrix);
      }
      arcanistCrystalsInst.instanceMatrix.needsUpdate = true;
      arcanistCrysRimsInst.instanceMatrix.needsUpdate = true;
      bodyGroup.add(aaSkirtInst, aaSkirtTrimInst, aaShRingsInst, arcanistRing, arcanistCrystalsInst, arcanistCrysRimsInst);
    } else if (defId === 'astral_arbiter') {
      // Phase 4B.4 Style B + Deep-Violet & Starlight-Gold Elite Regal Glow + Sculpted Tapered Crescent War-Halberd (P1) & Dimensional Dual Starblades (P2)!
      height = 3.15;
      rigMeta = {
        isAstralArbiter: true,
        isSixWingArbiter: true,
        hasTwoPhaseWeapon: true,
        hasRefinedCrescentHalberd: true,
        wingCount: 6,
        wingsDeployed: false,
        wingSpreadFactor: 1.0,
        armCrossDelta: 0,
        activeWeaponKey: 'astral_war_halberd',
        weaponKey: 'dual_void_greatswords',
        accentColorKey: 'violet_gold',
        accentHex: 0xffd66b
      };
      var abObsMat = new THREE.MeshStandardMaterial({ color: 0x111626, roughness: 0.26, metalness: 0.88, envMapIntensity: 1.65 });
      var abGoldMat = new THREE.MeshStandardMaterial({ color: 0xd6e1f2, roughness: 0.16, metalness: 0.95, envMapIntensity: 1.90 });
      var abRegalGoldMat = new THREE.MeshStandardMaterial({ color: 0xffbe18, emissive: 0xd97706, emissiveIntensity: 0.92, roughness: 0.24, metalness: 0.48, envMapIntensity: 1.45 });
      var abSpineMat = new THREE.MeshStandardMaterial({ color: 0x7c3aed, emissive: 0x9333ea, emissiveIntensity: 1.15, roughness: 0.18, metalness: 0.25, envMapIntensity: 1.40 });
      var abGlowMat = new THREE.MeshStandardMaterial({ color: 0xc084fc, emissive: 0x9333ea, emissiveIntensity: 1.10, roughness: 0.16, metalness: 0.18 });
      arbiterWingMat = new THREE.MeshStandardMaterial({ color: 0x9333ea, emissive: 0x7e22ce, emissiveIntensity: 1.10, transparent: true, opacity: 0.82, side: THREE.DoubleSide, roughness: 0.16 });
      arbiterWingTipMat = new THREE.MeshStandardMaterial({ color: 0xffc824, emissive: 0xf59e0b, emissiveIntensity: 1.15, roughness: 0.16, metalness: 0.18 });
      flashMats.push(abObsMat, abGoldMat, abRegalGoldMat, abSpineMat, abGlowMat);

      var abLower = new THREE.Mesh(sharedGeo('ab_geom_lo', function () { return new THREE.ConeGeometry(0.56, 1.38, 6); }), abObsMat);
      abLower.rotation.x = Math.PI; abLower.position.y = 0.98; abLower.castShadow = true;
      var abUpper = new THREE.Mesh(sharedGeo('ab_geom_up', function () { return new THREE.CylinderGeometry(0.62, 0.34, 1.05, 6); }), abObsMat);
      abUpper.position.y = 1.92; abUpper.castShadow = true;
      var abBelt = new THREE.Mesh(sharedGeo('ab_belt', function () { return new THREE.TorusGeometry(0.42, 0.065, 5, 12); }), abRegalGoldMat);
      abBelt.rotation.x = Math.PI * 0.5; abBelt.position.y = 1.48;
      var abCore = new THREE.Mesh(sharedGeo('ab_core', function () { return new THREE.OctahedronGeometry(0.32, 0); }), abRegalGoldMat);
      abCore.position.set(0, 1.96, 0.44);
      pulseMesh = abCore;
      var abHelm = new THREE.Mesh(sharedGeo('ab_helm2', function () { return new THREE.OctahedronGeometry(0.30, 0); }), abObsMat);
      abHelm.scale.set(0.85, 1.45, 0.85); abHelm.position.y = 2.66;
      var abVisor = new THREE.Mesh(sharedGeo('ab_visor', function () { return new THREE.BoxGeometry(0.34, 0.065, 0.11); }), arbiterWingTipMat);
      abVisor.position.set(0, 2.66, 0.24);

      var abCrescent = new THREE.Mesh(sharedGeo('ab_crescent', function () { return new THREE.TorusGeometry(0.92, 0.072, 6, 20, Math.PI * 1.35); }), abRegalGoldMat);
      abCrescent.position.set(0, 2.48, -0.44); abCrescent.rotation.z = -Math.PI * 0.18;
      arcanistRing = abCrescent;

      // Phase 4B.2 SIX LAYERED DARK-GOLD HOLLOW FILIGREE WINGS + TRANSLUCENT AMETHYST-GOLD ENERGY FEATHERS + GOLDEN WINGTIP STAR NODES!
      arbiterWingsGrp = new THREE.Group();
      arbiterWingsGrp.name = 'arbiter_six_wings';
      arbiterWingsGrp.position.set(0, 2.08, -0.42);
      arbiterWingsGrp.visible = false;
      var wingBladeGeo = sharedGeo('ab_wing_blade2', function () {
        var sh = new THREE.Shape();
        sh.moveTo(0.18, 0.04);
        sh.lineTo(0.55, 0.24);
        sh.lineTo(2.18, 0.48);
        sh.lineTo(1.62, -0.06);
        sh.lineTo(0.42, -0.10);
        sh.closePath();
        return new THREE.ExtrudeGeometry(sh, { depth: 0.032, bevelEnabled: false });
      });
      var wingFrameGeo = sharedGeo('ab_wing_frame2', function () {
        var sh = new THREE.Shape();
        sh.moveTo(0.0, 0.0);
        sh.lineTo(0.58, 0.34);
        sh.lineTo(2.34, 0.56);
        sh.lineTo(2.14, 0.42);
        sh.lineTo(0.56, 0.22);
        sh.lineTo(0.08, -0.08);
        sh.closePath();
        return new THREE.ExtrudeGeometry(sh, { depth: 0.055, bevelEnabled: false });
      });
      var wingTipGeo = sharedGeo('ab_wing_tip', function () { return new THREE.OctahedronGeometry(0.13, 0); });
      var wingAngles = [0.64, 0.14, -0.34];
      var wingScales = [1.18, 1.0, 0.84];
      for (var wSide = -1; wSide <= 1; wSide += 2) {
        for (var wi = 0; wi < 3; wi++) {
          var wPivot = new THREE.Group();
          wPivot.position.set(wSide * 0.28, 0.24 - wi * 0.26, -0.06 * wi);
          var baseZ = wSide * wingAngles[wi];
          var baseY = wSide * -0.36;
          wPivot.rotation.set(0.14, baseY, baseZ);
          var wFrame = new THREE.Mesh(wingFrameGeo, abGoldMat);
          wFrame.scale.set(wSide * wingScales[wi], wingScales[wi], 1);
          var wMesh = new THREE.Mesh(wingBladeGeo, arbiterWingMat);
          wMesh.scale.set(wSide * wingScales[wi], wingScales[wi], 1);
          var wTip = new THREE.Mesh(wingTipGeo, arbiterWingTipMat);
          wTip.position.set(wSide * 2.28 * wingScales[wi], 0.50 * wingScales[wi], 0.03);
          wPivot.add(wFrame, wMesh, wTip);
          arbiterWingsGrp.add(wPivot);
          arbiterWingPivots.push({ pivot: wPivot, side: wSide, idx: wi, baseZ: baseZ, baseY: baseY, tip: wTip });
        }
      }

      armL = new THREE.Group(); armL.position.set(0.84, 2.05, 0.12);
      armR = new THREE.Group(); armR.position.set(-0.84, 2.05, 0.12);
      var abShoulderGeo = sharedGeo('ab_shld_f', function () { return new THREE.OctahedronGeometry(0.24, 0); });
      var abAL = new THREE.Mesh(abShoulderGeo, abGoldMat); abAL.scale.set(0.9, 1.4, 0.9);
      var abAR = new THREE.Mesh(abShoulderGeo, abGoldMat); abAR.scale.set(0.9, 1.4, 0.9);
      armL.add(abAL); armR.add(abAR);

      // P1: Phase 4B.4 Refined Tapered Astral Crescent War-Halberd (Elongated needle-tip spear blade + deep-violet crystal spine + swept cold-silver crescent axe-blade + opposite curved gold hook-beak — ZERO flat white paddle, strictly +Z aligned <= 5 deg!)
      overseerP1Group = new THREE.Group();
      overseerP1Group.name = 'arbiter_p1_war_halberd';
      overseerP1Group.position.set(0, -0.58, 0.26);
      var abSh = new THREE.Mesh(sharedGeo('ab_p1_sh3', function () { return new THREE.CylinderGeometry(0.052, 0.068, 3.25, 7); }), abObsMat);
      abSh.rotation.x = Math.PI * 0.5; abSh.position.z = 1.05; abSh.castShadow = true;
      var abCollar = new THREE.Mesh(sharedGeo('ab_p1_col', function () { return new THREE.OctahedronGeometry(0.18, 0); }), abRegalGoldMat);
      abCollar.scale.set(0.85, 0.85, 1.45); abCollar.position.set(0, 0, 2.48);
      // Elongated tapered deep-violet crystal spine extending to needle point!
      var abSpearSpineGeo = sharedGeo('ab_p1_spine', function () {
        var sh = new THREE.Shape();
        sh.moveTo(0.0, -0.075); sh.lineTo(1.25, -0.032); sh.lineTo(1.52, 0.0); sh.lineTo(1.25, 0.032); sh.lineTo(0.0, 0.075); sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.056, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.010, bevelSegments: 1 });
        g.translate(0, 0, -0.028); g.rotateY(-Math.PI * 0.5);
        return g;
      });
      var abSpearSpine = new THREE.Mesh(abSpearSpineGeo, abSpineMat);
      abSpearSpine.position.set(0, 0, 2.48); abSpearSpine.castShadow = true;
      // Razor brushed cold-silver crescent halberd axe-blade + opposite curved hook-beak!
      var abCrescentBladeGeo = sharedGeo('ab_p1_cres_v2', function () {
        var sh = new THREE.Shape();
        // Swept upper crescent axe blade + slender elongated spear edge + back curved hook-beak
        sh.moveTo(-0.08, 0.14);
        sh.quadraticCurveTo(0.18, 0.58, 0.62, 0.50);
        sh.quadraticCurveTo(0.82, 0.28, 1.18, 0.11);
        sh.lineTo(1.62, 0.0);
        sh.lineTo(1.12, -0.09);
        sh.quadraticCurveTo(0.68, -0.14, 0.36, -0.34);
        sh.quadraticCurveTo(0.12, -0.44, -0.06, -0.22);
        sh.quadraticCurveTo(0.22, -0.16, 0.24, 0.0);
        sh.quadraticCurveTo(0.22, 0.18, -0.08, 0.14);
        sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.024, bevelEnabled: false });
        g.translate(0, 0, -0.012); g.rotateY(-Math.PI * 0.5);
        return g;
      });
      var abTip = new THREE.Mesh(abCrescentBladeGeo, abGoldMat);
      abTip.position.set(0, 0, 2.48); abTip.rotation.z = 0.42; abTip.castShadow = true;
      // Radiant starlight-gold & violet crescent edge accent rib
      var abCresEdge = new THREE.Mesh(sharedGeo('ab_p1_hook_g', function () { return new THREE.TorusGeometry(0.36, 0.032, 5, 14, Math.PI * 0.95); }), abRegalGoldMat);
      abCresEdge.position.set(-0.08, 0.18, 2.74); abCresEdge.rotation.set(0, Math.PI * 0.5, -0.35);
      abCresEdge.rotation.z += 0.42;
      overseerP1Group.add(abSh, abCollar, abSpearSpine, abTip, abCresEdge);
      armR.add(overseerP1Group);

      // Phase 4B.2 P2: Independent Sculpted Dimensional Dual Starblades (Dark-gold crossguard hilt + deep-violet crystal spine + sharp glowing purple-gold blade edges, mounted separately on armL & armR!)
      var starSpineGeo = sharedGeo('ab_p2_spine', function () {
        var sh = new THREE.Shape();
        sh.moveTo(-0.085, 0.0); sh.lineTo(0.085, 0.0); sh.lineTo(0.06, 2.35); sh.lineTo(0, 2.75); sh.lineTo(-0.06, 2.35); sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.068, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.012, bevelSegments: 1 });
        g.translate(0, 0, -0.034); g.rotateX(Math.PI * 0.5);
        return g;
      });
      var starEdgeGeo = sharedGeo('ab_p2_edge', function () {
        var sh = new THREE.Shape();
        sh.moveTo(-0.18, 0.14); sh.lineTo(0.18, 0.14); sh.lineTo(0.125, 2.45); sh.lineTo(0, 3.05); sh.lineTo(-0.125, 2.45); sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, { depth: 0.022, bevelEnabled: false });
        g.translate(0, 0, -0.011); g.rotateX(Math.PI * 0.5);
        return g;
      });
      var abGuardGeo = sharedGeo('ab_guard2', function () { return new THREE.BoxGeometry(0.56, 0.10, 0.14); });
      var abGripGeo = sharedGeo('ab_grip2', function () { var g = new THREE.CylinderGeometry(0.042, 0.048, 0.48, 6); g.rotateX(Math.PI * 0.5); return g; });
      function buildStarblade(name) {
        var sg = new THREE.Group();
        sg.name = name;
        sg.position.set(0, -0.52, 0.24);
        var grip = new THREE.Mesh(abGripGeo, abObsMat); grip.position.z = -0.18;
        var guard = new THREE.Mesh(abGuardGeo, abGoldMat); guard.position.z = 0.04;
        var spine = new THREE.Mesh(starSpineGeo, abSpineMat); spine.position.z = 0.06; spine.castShadow = true;
        var edge = new THREE.Mesh(starEdgeGeo, abGlowMat); edge.position.z = 0.06;
        sg.add(grip, guard, spine, edge);
        sg.visible = false;
        return sg;
      }
      arbiterP2BladeL = buildStarblade('arbiter_p2_starblade_L');
      arbiterP2BladeR = buildStarblade('arbiter_p2_starblade_R');
      armL.add(arbiterP2BladeL);
      armR.add(arbiterP2BladeR);
      overseerP2Group = arbiterP2BladeR;
      axeFistMarker = new THREE.Object3D(); axeFistMarker.position.set(0, -0.52, 0.24); armR.add(axeFistMarker);
      axeGripMarker = new THREE.Object3D(); axeGripMarker.position.set(0, 0, 0); arbiterP2BladeR.add(axeGripMarker);
      axeHeadOriginMarker = new THREE.Object3D(); axeHeadOriginMarker.position.set(0, 0, 0.2); arbiterP2BladeR.add(axeHeadOriginMarker);
      axeBladeEdgeMarker = new THREE.Object3D(); axeBladeEdgeMarker.position.set(0, 0, 2.2); arbiterP2BladeR.add(axeBladeEdgeMarker);
      bodyGroup.add(abLower, abUpper, abBelt, abCore, abHelm, abVisor, abCrescent, arbiterWingsGrp, armL, armR);
    } else if (defId === 'molten_colossus') {
      // Phase 4A.3 True 2-Phase Asymmetric Ch2 Boss:
      // PHASE 1: Right Arm = 90°-Aligned Y-Axis Double-Headed Molten Warhammer + Left Arm = Furnace Pincer Cannon
      // PHASE 2 (Scheme A): Left Pincer Cannon Shattered -> Wields Colossal Two-Handed Y-Axis Molten Warhammer!
      // Option A Core-Linked Overheat: Bright incandescent hammer faces + falling ember sparks while furnace_core alive!
      height = 4.65;
      rigMeta = {
        isAsymmetricBoss: true,
        bossPhase: 1,
        hasRightWarhammer: true,
        hasVerticalAlignedHammer: true,
        hasLeftPincerCannon: true,
        leftCannonVisible: true,
        hasColossal2HHammer: false,
        hammerOverheated: false,
        hasSilverHydraulicPincers: true
      };
      var obsMat = new THREE.MeshStandardMaterial({ color: 0x262a34, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.45 });
      var colSteelMat = new THREE.MeshStandardMaterial({ color: 0x9aa6ba, roughness: 0.20, metalness: 0.92, envMapIntensity: 1.65 });
      var forgeGoldMat = new THREE.MeshStandardMaterial({ color: 0xd8a84e, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.45 });
      var magmaMat = new THREE.MeshStandardMaterial({ color: 0xff7022, emissive: 0xff4500, emissiveIntensity: 1.55, roughness: 0.18, metalness: 0.25 });
      hammerGlowMat = new THREE.MeshStandardMaterial({ color: 0xff7a22, emissive: 0xff4500, emissiveIntensity: 1.65, roughness: 0.16, metalness: 0.22 });
      flashMats.push(obsMat, colSteelMat, forgeGoldMat, magmaMat);

      // Heavy hydraulic armored legs + kneecaps (batched kneecaps & legs keep drawcalls low while casting strong shadows)
      var legGeoC = sharedGeo('col_leg2', function () { return new THREE.CylinderGeometry(0.42, 0.58, 1.38, 8); });
      var legLC = new THREE.Mesh(legGeoC, obsMat); legLC.position.set(0.74, 0.70, 0); legLC.castShadow = true;
      var legRC = new THREE.Mesh(legGeoC, obsMat); legRC.position.set(-0.74, 0.70, 0); legRC.castShadow = true;
      var kneeInst = new THREE.InstancedMesh(sharedGeo('col_knee2', function () { return new THREE.BoxGeometry(0.62, 0.42, 0.64); }), forgeGoldMat, 2);
      shardDummy.position.set(0.74, 0.96, 0.20); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); kneeInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.74, 0.96, 0.20); shardDummy.updateMatrix(); kneeInst.setMatrixAt(1, shardDummy.matrix);
      kneeInst.instanceMatrix.needsUpdate = true;
      var waistC = new THREE.Mesh(sharedGeo('col_waist2', function () { return new THREE.CylinderGeometry(0.92, 1.10, 0.68, 8); }), obsMat);
      waistC.position.set(0, 1.28, 0);

      // Multi-layered beveled dark-steel heavy armor chest revealing pulsing molten furnace core
      var chestCore = new THREE.Mesh(sharedGeo('col_chest2', function () { return new THREE.CylinderGeometry(1.24, 1.06, 1.88, 8); }), obsMat);
      chestCore.position.set(0, 2.28, 0); chestCore.castShadow = true;
      var chestPlate = new THREE.Mesh(sharedGeo('col_cplate', function () { return new THREE.BoxGeometry(2.15, 1.25, 1.38); }), colSteelMat);
      chestPlate.position.set(0, 2.52, 0.12); chestPlate.castShadow = true;
      var collarRing = new THREE.Mesh(sharedGeo('col_collar', function () { return new THREE.TorusGeometry(0.94, 0.14, 6, 8); }), forgeGoldMat);
      collarRing.rotation.x = Math.PI * 0.5; collarRing.position.set(0, 3.24, 0.06);

      var furnaceCore = new THREE.Mesh(sharedGeo('col_heart2', function () { return new THREE.OctahedronGeometry(0.64, 0); }), magmaMat);
      furnaceCore.position.set(0, 2.26, 0.72);
      pulseMesh = furnaceCore;
      var grateInst = new THREE.InstancedMesh(sharedGeo('col_grate2', function () { return new THREE.BoxGeometry(0.11, 1.12, 0.16); }), colSteelMat, 3);
      for (var gb = -1; gb <= 1; gb++) {
        shardDummy.position.set(gb * 0.34, 2.26, 0.92); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix();
        grateInst.setMatrixAt(gb + 1, shardDummy.matrix);
      }
      grateInst.instanceMatrix.needsUpdate = true;

      // Twin dorsal forge exhaust chimneys (instanced pairs to save DrawCalls)
      var stackInst = new THREE.InstancedMesh(sharedGeo('col_stack2', function () { return new THREE.CylinderGeometry(0.26, 0.38, 1.65, 8); }), obsMat, 2);
      shardDummy.position.set(0.82, 3.74, -0.52); shardDummy.rotation.set(0, 0, -0.20); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); stackInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.82, 3.74, -0.52); shardDummy.rotation.set(0, 0, 0.20); shardDummy.updateMatrix(); stackInst.setMatrixAt(1, shardDummy.matrix);
      stackInst.instanceMatrix.needsUpdate = true;
      var stackCapInst = new THREE.InstancedMesh(sharedGeo('col_stack_c', function () { return new THREE.TorusGeometry(0.28, 0.06, 5, 8); }), forgeGoldMat, 2);
      shardDummy.position.set(0.96, 4.46, -0.52); shardDummy.rotation.set(Math.PI * 0.5, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); stackCapInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.96, 4.46, -0.52); shardDummy.updateMatrix(); stackCapInst.setMatrixAt(1, shardDummy.matrix);
      stackCapInst.instanceMatrix.needsUpdate = true;
      var stackGlowInst = new THREE.InstancedMesh(sharedGeo('col_stack_g2', function () { return new THREE.CylinderGeometry(0.21, 0.21, 0.18, 8); }), magmaMat, 2);
      shardDummy.position.set(0.96, 4.46, -0.52); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); stackGlowInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.96, 4.46, -0.52); shardDummy.updateMatrix(); stackGlowInst.setMatrixAt(1, shardDummy.matrix);
      stackGlowInst.instanceMatrix.needsUpdate = true;

      // Molten Forge Crown + Glowing Cyclops Visor Slit
      var helmC = new THREE.Mesh(sharedGeo('col_helm2', function () { return new THREE.CylinderGeometry(0.46, 0.54, 0.78, 8); }), obsMat);
      helmC.position.set(0, 3.58, 0.12);
      var visorC = new THREE.Mesh(sharedGeo('col_visor2', function () { return new THREE.BoxGeometry(0.76, 0.16, 0.56); }), magmaMat);
      visorC.position.set(0, 3.60, 0.32);
      var crownBand = new THREE.Mesh(sharedGeo('col_crown', function () { return new THREE.TorusGeometry(0.48, 0.08, 5, 8); }), colSteelMat);
      crownBand.rotation.x = Math.PI * 0.5; crownBand.position.set(0, 3.92, 0.12);
      var hornInst = new THREE.InstancedMesh(sharedGeo('col_horn2', function () { return new THREE.ConeGeometry(0.15, 0.86, 5); }), forgeGoldMat, 2);
      shardDummy.position.set(0.56, 4.02, 0.12); shardDummy.rotation.set(0, 0, -0.46); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); hornInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.56, 4.02, 0.12); shardDummy.rotation.set(0, 0, 0.46); shardDummy.updateMatrix(); hornInst.setMatrixAt(1, shardDummy.matrix);
      hornInst.instanceMatrix.needsUpdate = true;

      // Massive sloped double-layered heavy shoulder armor plates (instanced pairs)
      var paulMainInst = new THREE.InstancedMesh(sharedGeo('col_paul2', function () { return new THREE.BoxGeometry(1.06, 0.76, 1.18); }), obsMat, 2);
      shardDummy.position.set(1.48, 3.04, 0); shardDummy.rotation.set(0, 0, -0.22); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); paulMainInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-1.48, 3.04, 0); shardDummy.rotation.set(0, 0, 0.22); shardDummy.updateMatrix(); paulMainInst.setMatrixAt(1, shardDummy.matrix);
      paulMainInst.instanceMatrix.needsUpdate = true;
      var paulLipInst = new THREE.InstancedMesh(sharedGeo('col_paullip', function () { return new THREE.BoxGeometry(1.14, 0.16, 1.26); }), colSteelMat, 2);
      shardDummy.position.set(1.52, 3.38, 0); shardDummy.rotation.set(0, 0, -0.22); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); paulLipInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-1.52, 3.38, 0); shardDummy.rotation.set(0, 0, 0.22); shardDummy.updateMatrix(); paulLipInst.setMatrixAt(1, shardDummy.matrix);
      paulLipInst.instanceMatrix.needsUpdate = true;

      var cArmGeo = sharedGeo('col_arm2', function () { return new THREE.CylinderGeometry(0.32, 0.36, 1.44, 8); });

      // === PHASE 1 RIGHT ARM (-X): 90°-CORRECTED Y-AXIS DOUBLE-HEADED MOLTEN WARHAMMER ===
      // Hammerhead long axis sits along Y (perpendicular to +Z handle), with blazing striking faces at -Y (primary slam face) & +Y!
      armR = new THREE.Group(); armR.name = 'colossus_right_warhammer'; armR.position.set(-1.56, 2.74, 0.08);
      var caR = new THREE.Mesh(cArmGeo, obsMat); caR.position.y = -0.66;
      var gauntR = new THREE.Mesh(sharedGeo('col_gauntR', function () { return new THREE.BoxGeometry(0.58, 0.56, 0.58); }), colSteelMat);
      gauntR.position.set(0, -1.36, 0.06);
      var hShaft = new THREE.Mesh(sharedGeo('col_wh_shaft2', function () { return new THREE.CylinderGeometry(0.14, 0.16, 2.85, 8); }), colSteelMat);
      hShaft.position.set(0, -1.36, 1.18); hShaft.rotation.x = Math.PI * 0.5; hShaft.castShadow = true;
      var hPommel = new THREE.Mesh(sharedGeo('col_wh_pom', function () { return new THREE.OctahedronGeometry(0.26, 0); }), forgeGoldMat);
      hPommel.position.set(0, -1.36, -0.32);

      var whHeadGrp = new THREE.Group();
      whHeadGrp.name = 'colossus_y_hammer_head';
      whHeadGrp.position.set(0, -1.36, 2.38);
      colossusP1HeadGrp = whHeadGrp;
      var whCore = new THREE.Mesh(sharedGeo('col_ywh_core', function () { return new THREE.CylinderGeometry(0.48, 0.48, 2.08, 8); }), obsMat);
      whCore.castShadow = true;
      // Bright cold-silver beveled cheek plates flanking +-X sides of the Y-aligned head
      var whCheekInst = new THREE.InstancedMesh(sharedGeo('col_ywh_cheek', function () { return new THREE.BoxGeometry(0.20, 1.94, 0.88); }), colSteelMat, 2);
      shardDummy.position.set(0.44, 0, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); whCheekInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.44, 0, 0); shardDummy.updateMatrix(); whCheekInst.setMatrixAt(1, shardDummy.matrix);
      whCheekInst.instanceMatrix.needsUpdate = true;
      // Gleaming brass reinforcement collars around upper (+Y) and lower (-Y) striking necks
      var whBandInst = new THREE.InstancedMesh(sharedGeo('col_ywh_band', function () { return new THREE.TorusGeometry(0.52, 0.09, 6, 8); }), forgeGoldMat, 2);
      shardDummy.position.set(0, 0.62, 0); shardDummy.rotation.set(Math.PI * 0.5, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); whBandInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, -0.62, 0); shardDummy.updateMatrix(); whBandInst.setMatrixAt(1, shardDummy.matrix);
      whBandInst.instanceMatrix.needsUpdate = true;
      // Blazing red-hot striking faces at -Y (primary slam impact face!) & +Y (top impact face!)
      var whFaceInst = new THREE.InstancedMesh(sharedGeo('col_ywh_face', function () { return new THREE.CylinderGeometry(0.44, 0.52, 0.24, 8); }), hammerGlowMat, 2);
      shardDummy.position.set(0, -1.12, 0); shardDummy.rotation.set(Math.PI, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); whFaceInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, 1.12, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.updateMatrix(); whFaceInst.setMatrixAt(1, shardDummy.matrix);
      whFaceInst.instanceMatrix.needsUpdate = true;
      var whVein = new THREE.Mesh(sharedGeo('col_ywh_vein', function () { return new THREE.BoxGeometry(0.16, 1.88, 0.98); }), hammerGlowMat);
      strikeOriginMarker = new THREE.Object3D(); strikeOriginMarker.position.set(0, 0, 0);
      strikeFaceMarker = new THREE.Object3D(); strikeFaceMarker.position.set(0, -1.0, 0);
      handleTipMarker = new THREE.Object3D(); handleTipMarker.position.set(0, 0, 1.0);
      whHeadGrp.add(whCore, whCheekInst, whBandInst, whFaceInst, whVein, strikeOriginMarker, strikeFaceMarker, handleTipMarker);
      armR.add(caR, gauntR, hShaft, hPommel, whHeadGrp);

      // === PHASE 1 LEFT ARM (+X): Forward-Protruding Furnace Cannon + Bright-Silver Twin Pincers ===
      armL = new THREE.Group(); armL.name = 'colossus_left_pincer_cannon'; armL.position.set(1.56, 2.74, 0.08);
      var caL = new THREE.Mesh(cArmGeo, obsMat); caL.position.y = -0.66;
      mortarBarrelGrp = new THREE.Group();
      mortarBarrelGrp.name = 'colossus_cannon_barrel_grp';
      mortarBarrelGrp.position.set(0, -1.34, 0.88);
      var cannonTube = new THREE.Mesh(sharedGeo('col_can_tube2', function () { return new THREE.CylinderGeometry(0.36, 0.44, 1.78, 8); }), obsMat);
      cannonTube.rotation.x = Math.PI * 0.5; cannonTube.position.z = 0.22; cannonTube.castShadow = true;
      var cannonFinInst = new THREE.InstancedMesh(sharedGeo('col_can_fin', function () { return new THREE.TorusGeometry(0.42, 0.08, 5, 8); }), forgeGoldMat, 3);
      var cFinZs = [-0.22, 0.26, 0.86];
      for (var cfi = 0; cfi < 3; cfi++) {
        shardDummy.position.set(0, 0, cFinZs[cfi]); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix();
        cannonFinInst.setMatrixAt(cfi, shardDummy.matrix);
      }
      cannonFinInst.instanceMatrix.needsUpdate = true;
      var cannonMuzzle = new THREE.Mesh(sharedGeo('col_can_mz2', function () { return new THREE.CylinderGeometry(0.28, 0.30, 0.22, 8); }), magmaMat);
      cannonMuzzle.rotation.x = Math.PI * 0.5; cannonMuzzle.position.z = 1.12;
      var jawBaseGeo = sharedGeo('col_pincer_jaw2', function () { return new THREE.BoxGeometry(0.24, 0.40, 1.18); });
      var jawClawGeo = sharedGeo('col_pincer_claw2', function () { return new THREE.ConeGeometry(0.20, 0.68, 4); });
      colJawL = new THREE.Group(); colJawL.position.set(0.58, 0, 0.56); colJawL.rotation.y = 0.16;
      var jlArm = new THREE.Mesh(jawBaseGeo, colSteelMat); jlArm.position.z = 0.48;
      var jlClaw = new THREE.Mesh(jawClawGeo, colSteelMat); jlClaw.rotation.x = Math.PI * 0.5; jlClaw.rotation.z = 0.42; jlClaw.position.set(-0.14, 0, 1.28);
      colJawL.add(jlArm, jlClaw);
      colJawR = new THREE.Group(); colJawR.position.set(-0.58, 0, 0.56); colJawR.rotation.y = -0.16;
      var jrArm = new THREE.Mesh(jawBaseGeo, colSteelMat); jrArm.position.z = 0.48;
      var jrClaw = new THREE.Mesh(jawClawGeo, colSteelMat); jrClaw.rotation.x = Math.PI * 0.5; jrClaw.rotation.z = -0.42; jrClaw.position.set(0.14, 0, 1.28);
      colJawR.add(jrArm, jrClaw);
      mortarBarrelGrp.add(cannonTube, cannonFinInst, cannonMuzzle, colJawL, colJawR);
      armL.add(caL, mortarBarrelGrp);

      // === PHASE 2 (SCHEME A): COLOSSAL TWO-HANDED MOLTEN WARHAMMER (Left Cannon Shattered!) ===
      colossusP2Pivot = new THREE.Group();
      colossusP2Pivot.name = 'colossus_p2_colossal_warhammer';
      colossusP2Pivot.position.set(0, 2.58, 0.18);
      colossusP2Pivot.visible = false;
      // Exact shoulder-to-gauntlet vector alignment: ZERO shoulder gap & ZERO wrist gap!
      var p2ArmUnitGeo = sharedGeo('col_p2_arm_u', function () { return new THREE.CylinderGeometry(0.30, 0.34, 1.0, 8); });
      var p2ArmsInst = new THREE.InstancedMesh(p2ArmUnitGeo, obsMat, 2);
      var armPairsP2 = [
        { sx: -1.36, sy: 0.34, sz: -0.10, gx: -0.16, gy: -1.04, gz: 0.82 },
        { sx: 1.36, sy: 0.34, sz: -0.10, gx: 0.16, gy: -1.04, gz: 1.54 }
      ];
      for (var ap2 = 0; ap2 < 2; ap2++) {
        var ap = armPairsP2[ap2];
        var adx = ap.gx - ap.sx, ady = ap.gy - ap.sy, adz = ap.gz - ap.sz;
        var aLen = Math.sqrt(adx * adx + ady * ady + adz * adz);
        _tetherDir.set(adx / aLen, ady / aLen, adz / aLen);
        shardDummy.position.set((ap.sx + ap.gx) * 0.5, (ap.sy + ap.gy) * 0.5, (ap.sz + ap.gz) * 0.5);
        shardDummy.quaternion.setFromUnitVectors(_upAxis, _tetherDir);
        shardDummy.scale.set(1, aLen + 0.18, 1);
        shardDummy.updateMatrix();
        p2ArmsInst.setMatrixAt(ap2, shardDummy.matrix);
      }
      p2ArmsInst.instanceMatrix.needsUpdate = true;
      p2ArmsInst.castShadow = true;
      var p2GauntInst = new THREE.InstancedMesh(sharedGeo('col_p2_gaunt', function () { return new THREE.BoxGeometry(0.56, 0.54, 0.56); }), colSteelMat, 2);
      shardDummy.position.set(-0.14, -1.04, 0.82); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); p2GauntInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0.14, -1.04, 1.54); shardDummy.updateMatrix(); p2GauntInst.setMatrixAt(1, shardDummy.matrix);
      p2GauntInst.instanceMatrix.needsUpdate = true;
      var p2ColShaft = new THREE.Mesh(sharedGeo('col_p2_shaft', function () { return new THREE.CylinderGeometry(0.17, 0.20, 3.88, 8); }), colSteelMat);
      p2ColShaft.position.set(0, -1.04, 1.48); p2ColShaft.rotation.x = Math.PI * 0.5; p2ColShaft.castShadow = true;
      var p2ColPom = new THREE.Mesh(sharedGeo('col_p2_pom', function () { return new THREE.OctahedronGeometry(0.34, 0); }), forgeGoldMat);
      p2ColPom.position.set(0, -1.04, -0.56);

      // Colossal Y-Axis Double-Headed Molten Warhammer Head (2.82m tall along Y, -Y primary slam face!)
      colossusP2HeadGrp = new THREE.Group();
      colossusP2HeadGrp.name = 'colossus_p2_y_hammer_head';
      colossusP2HeadGrp.position.set(0, -1.04, 3.16);
      var p2WhCore = new THREE.Mesh(sharedGeo('col_p2_whcore', function () { return new THREE.CylinderGeometry(0.66, 0.66, 2.72, 8); }), obsMat);
      p2WhCore.castShadow = true;
      var p2CheekInst = new THREE.InstancedMesh(sharedGeo('col_p2_cheek', function () { return new THREE.BoxGeometry(0.24, 2.52, 1.24); }), colSteelMat, 2);
      shardDummy.position.set(0.62, 0, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); p2CheekInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.62, 0, 0); shardDummy.updateMatrix(); p2CheekInst.setMatrixAt(1, shardDummy.matrix);
      p2CheekInst.instanceMatrix.needsUpdate = true;
      var p2BandInst = new THREE.InstancedMesh(sharedGeo('col_p2_band', function () { return new THREE.TorusGeometry(0.72, 0.11, 6, 8); }), forgeGoldMat, 2);
      shardDummy.position.set(0, 0.80, 0); shardDummy.rotation.set(Math.PI * 0.5, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); p2BandInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, -0.80, 0); shardDummy.updateMatrix(); p2BandInst.setMatrixAt(1, shardDummy.matrix);
      p2BandInst.instanceMatrix.needsUpdate = true;
      var p2FaceInst = new THREE.InstancedMesh(sharedGeo('col_p2_face', function () { return new THREE.CylinderGeometry(0.60, 0.72, 0.30, 8); }), hammerGlowMat, 2);
      shardDummy.position.set(0, -1.46, 0); shardDummy.rotation.set(Math.PI, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); p2FaceInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, 1.46, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.updateMatrix(); p2FaceInst.setMatrixAt(1, shardDummy.matrix);
      p2FaceInst.instanceMatrix.needsUpdate = true;
      var p2Vein = new THREE.Mesh(sharedGeo('col_p2_vein', function () { return new THREE.BoxGeometry(0.22, 2.48, 1.32); }), hammerGlowMat);
      p2StrikeOriginMarker = new THREE.Object3D(); p2StrikeOriginMarker.position.set(0, 0, 0);
      p2StrikeFaceMarker = new THREE.Object3D(); p2StrikeFaceMarker.position.set(0, -1.0, 0);
      p2HandleTipMarker = new THREE.Object3D(); p2HandleTipMarker.position.set(0, 0, 1.0);
      colossusP2HeadGrp.add(p2WhCore, p2CheekInst, p2BandInst, p2FaceInst, p2Vein, p2StrikeOriginMarker, p2StrikeFaceMarker, p2HandleTipMarker);
      colossusP2Pivot.add(p2ArmsInst, p2GauntInst, p2ColShaft, p2ColPom, colossusP2HeadGrp);

      // Option A Core-Linked Overheat Ember Sparks (8 orbiting/dripping fiery sparks attached to active hammerhead)
      overheatSparksInst = new THREE.InstancedMesh(
        sharedGeo('col_oh_spark', function () { return new THREE.OctahedronGeometry(0.14, 0); }),
        sharedMat('col_oh_spark_mat', function () {
          return new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
        }),
        8
      );
      overheatSparksInst.visible = false;
      whHeadGrp.add(overheatSparksInst);

      bodyGroup.add(legLC, legRC, kneeInst, waistC, chestCore, chestPlate, collarRing, furnaceCore, grateInst, stackInst, stackCapInst, stackGlowInst, helmC, visorC, crownBand, hornInst, paulMainInst, paulLipInst, armL, armR, colossusP2Pivot);
    } else if (defId === 'furnace_core') {
      // Phase 4A.3 Sleek Vertical Obsidian-Bronze High-Voltage Plasma Pylon + 4-Layer Overload Energy Conduit Beam!
      height = 3.15;
      rigMeta = { coreModelKey: 'ch2_plasma_obsidian_pylon', isHighVoltagePylon: true, has4LayerBeam: true, beamLayerCount: 4 };
      var pyObsMat = new THREE.MeshStandardMaterial({ color: 0x262934, roughness: 0.26, metalness: 0.88, envMapIntensity: 1.50 });
      var pySilverMat = new THREE.MeshStandardMaterial({ color: 0xb0bdd0, roughness: 0.18, metalness: 0.94, envMapIntensity: 1.70 });
      var pyBrassMat = new THREE.MeshStandardMaterial({ color: 0xdca94a, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.50 });
      var pyPrismMat = new THREE.MeshStandardMaterial({ color: 0xff6b1a, emissive: 0xff3d00, emissiveIntensity: 1.75, roughness: 0.12, metalness: 0.20 });
      var pyArcMat = new THREE.MeshBasicMaterial({ color: 0xffc44d, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false });
      flashMats.push(pyObsMat, pySilverMat, pyBrassMat, pyPrismMat);

      var pyBase = new THREE.Mesh(sharedGeo('py_base', function () { return new THREE.CylinderGeometry(0.62, 0.86, 0.42, 6); }), pyObsMat);
      pyBase.position.y = 0.21; pyBase.castShadow = true;
      var pyBaseCollar = new THREE.Mesh(sharedGeo('py_bcol', function () { return new THREE.TorusGeometry(0.66, 0.075, 5, 6); }), pyBrassMat);
      pyBaseCollar.rotation.x = Math.PI * 0.5; pyBaseCollar.position.y = 0.44;

      var pyStrutInst = new THREE.InstancedMesh(sharedGeo('py_strut', function () { return new THREE.BoxGeometry(0.11, 2.35, 0.16); }), pyObsMat, 3);
      for (var psI = 0; psI < 3; psI++) {
        var psa = (psI / 3) * Math.PI * 2;
        shardDummy.position.set(Math.cos(psa) * 0.42, 1.52, Math.sin(psa) * 0.42);
        shardDummy.rotation.set(0, -psa, 0.11);
        shardDummy.scale.set(1, 1, 1);
        shardDummy.updateMatrix();
        pyStrutInst.setMatrixAt(psI, shardDummy.matrix);
      }
      pyStrutInst.instanceMatrix.needsUpdate = true;
      pyStrutInst.castShadow = true;
      var pySpire = new THREE.Mesh(sharedGeo('py_spire', function () { return new THREE.ConeGeometry(0.24, 0.78, 6); }), pyBrassMat);
      pySpire.position.y = 2.86;

      var pyCrystal = new THREE.Mesh(sharedGeo('py_prism', function () { return new THREE.OctahedronGeometry(0.42, 0); }), pyPrismMat);
      pyCrystal.scale.set(0.76, 1.65, 0.76);
      pyCrystal.position.y = 1.58;
      pulseMesh = pyCrystal;

      pylonCoilUpper = new THREE.Mesh(sharedGeo('py_coil', function () { return new THREE.TorusGeometry(0.56, 0.055, 6, 16); }), pySilverMat);
      pylonCoilUpper.position.y = 2.02; pylonCoilUpper.rotation.x = Math.PI * 0.42;
      pylonCoilLower = new THREE.Mesh(sharedGeo('py_coil', function () { return new THREE.TorusGeometry(0.56, 0.055, 6, 16); }), pySilverMat);
      pylonCoilLower.position.y = 1.12; pylonCoilLower.rotation.x = -Math.PI * 0.42;

      var pyArcGeo = sharedGeo('py_arc', function () { return new THREE.BoxGeometry(0.05, 0.72, 0.05); });
      for (var paI = 0; paI < 3; paI++) {
        var paM = new THREE.Mesh(pyArcGeo, pyArcMat);
        paM.position.set(Math.cos(paI * 2.1) * 0.46, 1.56, Math.sin(paI * 2.1) * 0.46);
        bodyGroup.add(paM);
        pylonArcs.push(paM);
      }

      totemHalo = new THREE.Mesh(
        sharedGeo('py_halo', function () { return new THREE.TorusGeometry(0.68, 0.045, 5, 16); }),
        sharedMat('py_halo_mat', function () {
          return new THREE.MeshBasicMaterial({ color: 0xff7022, transparent: true, opacity: 0.76, blending: THREE.AdditiveBlending, depthWrite: false });
        })
      );
      totemHalo.position.y = 1.58;
      totemHalo.rotation.x = Math.PI * 0.5;

      // === 4-LAYER DYNAMIC PLASMA OVERLOAD BEAM (Spire Tip -> Boss Chest Core) ===
      tetherGroup = new THREE.Group();
      tetherGroup.name = 'pylon_4layer_overload_beam';
      tetherGroup.visible = false;
      // Layer 1: High-brightness platinum-white core cylinder
      tetherMat = new THREE.MeshBasicMaterial({ color: 0xfff7ed, transparent: true, opacity: 0.96, depthWrite: false, fog: false });
      tetherCoreMesh = new THREE.Mesh(sharedGeo('fc_beam_core', function () { return new THREE.CylinderGeometry(0.068, 0.068, 1.0, 6, 1, true); }), tetherMat);
      tetherCoreMesh.position.y = 0.5;
      // Layer 2: Pulsing crimson-orange translucent additive sheath
      tetherSheathMat = new THREE.MeshBasicMaterial({ color: 0xff4500, transparent: true, opacity: 0.56, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      tetherSheathMesh = new THREE.Mesh(sharedGeo('fc_beam_sheath', function () { return new THREE.CylinderGeometry(0.22, 0.22, 1.0, 8, 1, true); }), tetherSheathMat);
      tetherSheathMesh.position.y = 0.5;
      // Layer 3: 4 High-speed unidirectional flowing gold-orange conduit rings (1 InstancedMesh)
      tetherRingsInst = new THREE.InstancedMesh(
        sharedGeo('fc_beam_ring', function () { return new THREE.TorusGeometry(0.27, 0.048, 5, 10); }),
        sharedMat('fc_beam_ring_mat', function () {
          return new THREE.MeshBasicMaterial({ color: 0xffb703, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
        }),
        4
      );
      // Layer 4: Twin soft additive emitter (spire) & absorption (Boss core) glow orbs
      var glowOrbMat = sharedMat('fc_beam_orb_mat', function () {
        return new THREE.MeshBasicMaterial({
          map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker),
          color: 0xff8c24,
          transparent: true,
          opacity: 0.88,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false
        });
      });
      var orbGeo = sharedGeo('fc_beam_orb_geo', function () { return new THREE.PlaneGeometry(1.15, 1.15); });
      tetherEmitOrb = new THREE.Group();
      var eoA = new THREE.Mesh(orbGeo, glowOrbMat);
      var eoB = new THREE.Mesh(orbGeo, glowOrbMat); eoB.rotation.y = Math.PI * 0.5;
      var eoC = new THREE.Mesh(orbGeo, glowOrbMat); eoC.rotation.x = Math.PI * 0.5;
      tetherEmitOrb.add(eoA, eoB, eoC);
      tetherAbsorbOrb = new THREE.Group();
      var aoA = new THREE.Mesh(orbGeo, glowOrbMat);
      var aoB = new THREE.Mesh(orbGeo, glowOrbMat); aoB.rotation.y = Math.PI * 0.5;
      var aoC = new THREE.Mesh(orbGeo, glowOrbMat); aoC.rotation.x = Math.PI * 0.5;
      tetherAbsorbOrb.add(aoA, aoB, aoC);
      tetherAbsorbOrb.scale.set(1.25, 1.25, 1.25);

      tetherGroup.add(tetherCoreMesh, tetherSheathMesh, tetherRingsInst, tetherEmitOrb, tetherAbsorbOrb);
      tetherMesh = tetherGroup;
      root.add(tetherGroup);
      bodyGroup.add(pyBase, pyBaseCollar, pyStrutInst, pySpire, pyCrystal, pylonCoilUpper, pylonCoilLower, totemHalo);
    } else if (defId === 'iron_bulwark') {
      // Phase 4B.5 Heavy Iron Bulwark Knight: Deep cold dark-gunmetal armor base (metalness 0.90) + high-contrast brushed bright-brass edge trims (pauldrons, chest ribs, shield rim) + crisp glowing crimson visor eye slit + Short-Haft Heavy Forged-Iron Battle Axe!
      height = 2.15;
      rigMeta = {
        hasTowerShield: true,
        hasForgeAxe: true,
        hasContrastGunmetalBrass: true,
        hasCrimsonVisorEye: true,
        visorHex: 0xff2244,
        weaponKey: 'bulwark_forge_axe'
      };
      var ibPlateMat = new THREE.MeshStandardMaterial({ color: 0x131924, roughness: 0.34, metalness: 0.90, envMapIntensity: 0.88 });
      var ibDarkIronMat = new THREE.MeshStandardMaterial({ color: 0x0d1119, roughness: 0.36, metalness: 0.92, envMapIntensity: 0.82 });
      var ibSilverBladeMat = new THREE.MeshStandardMaterial({ color: 0xdbe6f5, roughness: 0.18, metalness: 0.94, envMapIntensity: 1.85 });
      var ibTrimMat = new THREE.MeshStandardMaterial({ color: 0xf4c65a, roughness: 0.18, metalness: 0.90, envMapIntensity: 1.85 });
      var ibCrimsonEyeMat = new THREE.MeshStandardMaterial({ color: 0xdc0a2d, emissive: 0xb90822, emissiveIntensity: 1.25, roughness: 0.18 });
      flashMats.push(ibPlateMat, ibDarkIronMat, ibSilverBladeMat, ibTrimMat, ibCrimsonEyeMat);

      var ibTorso = new THREE.Mesh(sharedGeo('ib_torso2', function () { return new THREE.CylinderGeometry(0.46, 0.56, 1.05, 8); }), ibPlateMat);
      ibTorso.position.y = 1.08; ibTorso.castShadow = true;
      var ibTasset = new THREE.Mesh(sharedGeo('ib_tasset', function () { return new THREE.CylinderGeometry(0.56, 0.66, 0.44, 8); }), ibDarkIronMat);
      ibTasset.position.y = 0.52;
      // Dark-gunmetal heavy pauldrons (1 InstancedMesh) + High-contrast brushed bright-brass edge rims, chest ribs & belt border (1 InstancedMesh!)
      var ibPaulInst = new THREE.InstancedMesh(sharedGeo('ib_paul', function () { return new THREE.BoxGeometry(0.42, 0.34, 0.54); }), ibPlateMat, 2);
      ibPaulInst.castShadow = true;
      shardDummy.position.set(0.54, 1.54, 0); shardDummy.rotation.set(0, 0, -0.32); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); ibPaulInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.54, 1.54, 0); shardDummy.rotation.set(0, 0, 0.32); shardDummy.updateMatrix(); ibPaulInst.setMatrixAt(1, shardDummy.matrix);
      ibPaulInst.instanceMatrix.needsUpdate = true;

      var ibBrassTrimInst = new THREE.InstancedMesh(sharedGeo('ib_trim_u', function () { return new THREE.BoxGeometry(1, 1, 1); }), ibTrimMat, 6);
      // Twin bright-brass pauldron edge trims
      shardDummy.position.set(0.58, 1.66, 0); shardDummy.rotation.set(0, 0, -0.32); shardDummy.scale.set(0.46, 0.085, 0.58); shardDummy.updateMatrix(); ibBrassTrimInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.58, 1.66, 0); shardDummy.rotation.set(0, 0, 0.32); shardDummy.scale.set(0.46, 0.085, 0.58); shardDummy.updateMatrix(); ibBrassTrimInst.setMatrixAt(1, shardDummy.matrix);
      // Twin bright-brass angled chest armor ribs + waist belt trim + helm crown ridge
      shardDummy.position.set(0, 1.32, 0.47); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.68, 0.075, 0.10); shardDummy.updateMatrix(); ibBrassTrimInst.setMatrixAt(2, shardDummy.matrix);
      shardDummy.position.set(0, 1.04, 0.51); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.76, 0.075, 0.10); shardDummy.updateMatrix(); ibBrassTrimInst.setMatrixAt(3, shardDummy.matrix);
      shardDummy.position.set(0, 0.72, 0.0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1.18, 0.095, 1.18); shardDummy.updateMatrix(); ibBrassTrimInst.setMatrixAt(4, shardDummy.matrix);
      shardDummy.position.set(0, 2.08, 0.02); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.11, 0.14, 0.58); shardDummy.updateMatrix(); ibBrassTrimInst.setMatrixAt(5, shardDummy.matrix);
      ibBrassTrimInst.instanceMatrix.needsUpdate = true;

      var ibHelm = new THREE.Mesh(sharedGeo('ib_helm2', function () { return new THREE.CylinderGeometry(0.26, 0.32, 0.48, 8); }), ibPlateMat);
      ibHelm.position.y = 1.84;
      // Sharp recessed glowing crimson visor eye slit framed against dark gunmetal helm!
      var ibVisor = new THREE.Mesh(sharedGeo('ib_vis_crim', function () { return new THREE.BoxGeometry(0.38, 0.058, 0.34); }), ibCrimsonEyeMat);
      ibVisor.position.set(0, 1.87, 0.16);
      var ibLegInst = new THREE.InstancedMesh(sharedGeo('ib_leg2', function () { return new THREE.CylinderGeometry(0.16, 0.20, 0.54, 6); }), ibDarkIronMat, 2);
      shardDummy.position.set(0.24, 0.27, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); ibLegInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.24, 0.27, 0); shardDummy.updateMatrix(); ibLegInst.setMatrixAt(1, shardDummy.matrix);
      ibLegInst.instanceMatrix.needsUpdate = true;

      armL = new THREE.Group(); armL.position.set(0.14, 1.08, 0.62);
      var shBrassFrame = new THREE.Mesh(sharedGeo('ib_shframe_all', function () { return new THREE.BoxGeometry(1.30, 1.62, 0.14); }), ibTrimMat);
      var shSlab = new THREE.Mesh(sharedGeo('ib_shield2', function () { return new THREE.BoxGeometry(1.12, 1.44, 0.19); }), ibPlateMat);
      var shCrest = new THREE.Mesh(sharedGeo('ib_crest2', function () { return new THREE.OctahedronGeometry(0.26, 0); }), ibCrimsonEyeMat);
      shCrest.position.set(0, 0.08, 0.14);
      pulseMesh = shCrest;
      armL.add(shBrassFrame, shSlab, shCrest);

      // RIGHT ARM (-X): Armored Gauntlet Gripping Short-Haft Heavy Forged-Iron Battle Axe (bulwark_forge_axe)!
      armR = new THREE.Group(); armR.name = 'bulwark_right_arm'; armR.position.set(-0.62, 1.30, 0.12);
      var ibArmInst = new THREE.InstancedMesh(sharedGeo('ib_arm_box_u', function () { return new THREE.BoxGeometry(1, 1, 1); }), ibPlateMat, 2);
      shardDummy.position.set(0, -0.22, 0.10); shardDummy.rotation.set(-0.36, 0, 0); shardDummy.scale.set(0.24, 0.54, 0.24); shardDummy.updateMatrix(); ibArmInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, -0.44, 0.24); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.26, 0.26, 0.28); shardDummy.updateMatrix(); ibArmInst.setMatrixAt(1, shardDummy.matrix);
      ibArmInst.instanceMatrix.needsUpdate = true;
      axeFistMarker = new THREE.Object3D(); axeFistMarker.position.set(0, -0.44, 0.24);

      var axeGrp = new THREE.Group();
      axeGrp.name = 'bulwark_forge_axe';
      axeGrp.position.set(0, -0.44, 0.24); // Centered 1:1 in right fist (0.00m drift!)
      axeGrp.rotation.x = 0.28;
      axeGripMarker = new THREE.Object3D(); axeGripMarker.position.set(0, 0, 0);
      // Thick dark-steel battle haft + heavy chamfered dark-steel axe head housing (batched into 1 InstancedMesh!)
      var axeDarkInst = new THREE.InstancedMesh(sharedGeo('ib_axe_box_u', function () { return new THREE.BoxGeometry(1, 1, 1); }), ibDarkIronMat, 2);
      shardDummy.position.set(0, 0.28, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.115, 1.24, 0.115); shardDummy.updateMatrix(); axeDarkInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, 0.74, 0.04); shardDummy.scale.set(0.16, 0.44, 0.30); shardDummy.updateMatrix(); axeDarkInst.setMatrixAt(1, shardDummy.matrix);
      axeDarkInst.instanceMatrix.needsUpdate = true;
      // Brass pommel counterweight, grip rings & riveted head collar strap (batched into 1 InstancedMesh!)
      var axeBrassInst = new THREE.InstancedMesh(sharedGeo('ib_axe_box_u', function () { return new THREE.BoxGeometry(1, 1, 1); }), ibTrimMat, 4);
      shardDummy.position.set(0, -0.36, 0); shardDummy.rotation.set(0, Math.PI * 0.25, 0); shardDummy.scale.set(0.17, 0.16, 0.17); shardDummy.updateMatrix(); axeBrassInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, 0.14, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.145, 0.055, 0.145); shardDummy.updateMatrix(); axeBrassInst.setMatrixAt(1, shardDummy.matrix);
      shardDummy.position.set(0, 0.52, 0); shardDummy.scale.set(0.145, 0.055, 0.145); shardDummy.updateMatrix(); axeBrassInst.setMatrixAt(2, shardDummy.matrix);
      shardDummy.position.set(0, 0.74, 0.04); shardDummy.scale.set(0.19, 0.14, 0.34); shardDummy.updateMatrix(); axeBrassInst.setMatrixAt(3, shardDummy.matrix);
      axeBrassInst.instanceMatrix.needsUpdate = true;

      // Single-piece Forged High-Reflectance Bright Cold-Silver Wide Curved Bearded Axe Blade (+Z) + Armor-Piercing Back Spike (-Z)!
      var axeBladeGeo = sharedGeo('ib_axe_head_v5', function () {
        var sh = new THREE.Shape();
        sh.moveTo(-0.08, -0.10);
        sh.lineTo(0.08, -0.18);
        sh.quadraticCurveTo(0.28, -0.26, 0.52, -0.44);
        sh.quadraticCurveTo(0.72, -0.04, 0.54, 0.44);
        sh.quadraticCurveTo(0.28, 0.24, 0.08, 0.18);
        sh.lineTo(-0.08, 0.12);
        sh.lineTo(-0.46, 0.02); // Sharp rear armor-piercing spike (-Z after rotateY)
        sh.closePath();
        var g = new THREE.ExtrudeGeometry(sh, {
          depth: 0.06,
          bevelEnabled: true,
          bevelThickness: 0.022,
          bevelSize: 0.022,
          bevelSegments: 2
        });
        g.translate(0, 0, -0.03);
        g.rotateY(-Math.PI * 0.5); // Maps shape +X (curved razor cutting edge) directly onto local +Z & -X onto -Z!
        return g;
      });
      var axeBlade = new THREE.Mesh(axeBladeGeo, ibSilverBladeMat);
      axeBlade.position.set(0, 0.74, 0.02);
      axeBlade.castShadow = false;

      axeHeadOriginMarker = new THREE.Object3D(); axeHeadOriginMarker.position.set(0, 0.74, 0);
      axeBladeEdgeMarker = new THREE.Object3D(); axeBladeEdgeMarker.position.set(0, 0.74, 1.0);
      axeGrp.add(axeGripMarker, axeDarkInst, axeBrassInst, axeBlade, axeHeadOriginMarker, axeBladeEdgeMarker);
      armR.add(ibArmInst, axeFistMarker, axeGrp);

      bodyGroup.add(ibTorso, ibTasset, ibPaulInst, ibBrassTrimInst, ibHelm, ibVisor, ibLegInst, armL, armR);
    } else if (defId === 'magma_bomber') {
      height = 1.56;
      rigMeta = { hasObsidianShards: true, shardCount: 6 };
      var mbShellMat = new THREE.MeshStandardMaterial({ color: 0x1e1a22, roughness: 0.78, metalness: 0.45 });
      var mbCoreMat = new THREE.MeshStandardMaterial({ color: 0xffa726, emissive: 0xff4500, emissiveIntensity: 1.65, roughness: 0.16 });
      flashMats.push(mbShellMat, mbCoreMat);

      var mbCore = new THREE.Mesh(sharedGeo('mgb_core2', function () { return new THREE.IcosahedronGeometry(0.42, 0); }), mbCoreMat);
      mbCore.position.y = 0.68; mbCore.castShadow = true;
      pulseMesh = mbCore;
      // 6 Animated jagged obsidian shards batched into ONE InstancedMesh (saves 5 DrawCalls per bomber!)
      var shardGeo = sharedGeo('mgb_shard', function () { return new THREE.ConeGeometry(0.28, 0.56, 4); });
      bomberShardsInst = new THREE.InstancedMesh(shardGeo, mbShellMat, 6);
      for (var sh = 0; sh < 6; sh++) {
        var saS = (sh / 6) * Math.PI * 2;
        var baseYSh = 0.68 + ((sh & 1) ? 0.14 : -0.10);
        var udSh = { dirX: Math.cos(saS), dirY: (sh & 1) ? 0.25 : -0.15, dirZ: Math.sin(saS), baseY: baseYSh, rx: Math.sin(saS) * 1.05, rz: -Math.cos(saS) * 1.05 };
        bomberShards.push(udSh);
        shardDummy.position.set(udSh.dirX * 0.34, udSh.baseY, udSh.dirZ * 0.34);
        shardDummy.rotation.set(udSh.rx, 0, udSh.rz);
        shardDummy.scale.set(1, 1, 1);
        shardDummy.updateMatrix();
        bomberShardsInst.setMatrixAt(sh, shardDummy.matrix);
      }
      bomberShardsInst.instanceMatrix.needsUpdate = true;
      var mbHornInst = new THREE.InstancedMesh(sharedGeo('mgb_horn', function () { return new THREE.ConeGeometry(0.14, 0.46, 4); }), mbCoreMat, 2);
      shardDummy.position.set(0.18, 1.24, 0); shardDummy.rotation.set(0, 0, -0.28); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); mbHornInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.18, 1.24, 0); shardDummy.rotation.set(0, 0, 0.28); shardDummy.updateMatrix(); mbHornInst.setMatrixAt(1, shardDummy.matrix);
      mbHornInst.instanceMatrix.needsUpdate = true;
      var mbFootInst = new THREE.InstancedMesh(sharedGeo('mgb_foot2', function () { return new THREE.CylinderGeometry(0.10, 0.15, 0.28, 6); }), mbShellMat, 2);
      shardDummy.position.set(0.22, 0.14, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.updateMatrix(); mbFootInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.22, 0.14, 0); shardDummy.updateMatrix(); mbFootInst.setMatrixAt(1, shardDummy.matrix);
      mbFootInst.instanceMatrix.needsUpdate = true;
      bodyGroup.add(mbCore, bomberShardsInst, mbHornInst, mbFootInst);
    } else if (defId === 'obsidian_mortar') {
      height = 2.04;
      rigMeta = { hasMortarBarrel: true };
      var omBodyMat = new THREE.MeshStandardMaterial({ color: 0x343a48, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.50 });
      var omBrassMat = new THREE.MeshStandardMaterial({ color: 0xd8a84e, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.45 });
      var omLavaMat = new THREE.MeshStandardMaterial({ color: 0xff8c1a, emissive: 0xff4500, emissiveIntensity: 1.50, roughness: 0.18 });
      flashMats.push(omBodyMat, omBrassMat, omLavaMat);

      var omLegsInst = new THREE.InstancedMesh(sharedGeo('om_tleg', function () { return new THREE.BoxGeometry(0.28, 0.56, 0.72); }), omBodyMat, 3);
      for (var tl = 0; tl < 3; tl++) {
        var tla = (tl / 3) * Math.PI * 2 + Math.PI / 6;
        shardDummy.position.set(Math.cos(tla) * 0.44, 0.28, Math.sin(tla) * 0.44);
        shardDummy.rotation.set(0, -tla, 0);
        shardDummy.scale.set(1, 1, 1);
        shardDummy.updateMatrix();
        omLegsInst.setMatrixAt(tl, shardDummy.matrix);
      }
      omLegsInst.instanceMatrix.needsUpdate = true;
      var omChassis = new THREE.Mesh(sharedGeo('om_chas', function () { return new THREE.CylinderGeometry(0.48, 0.62, 0.76, 8); }), omBodyMat);
      omChassis.position.y = 0.62; omChassis.castShadow = true;
      var omVisor = new THREE.Mesh(sharedGeo('om_vis2', function () { return new THREE.BoxGeometry(0.42, 0.12, 0.14); }), omLavaMat);
      omVisor.position.set(0, 0.86, 0.52);

      mortarBarrelGrp = new THREE.Group();
      mortarBarrelGrp.name = 'obsidian_mortar_barrel';
      mortarBarrelGrp.position.set(0, 1.38, -0.06);
      mortarBarrelGrp.rotation.x = 0.52;
      var omTube = new THREE.Mesh(sharedGeo('om_tube2', function () { return new THREE.CylinderGeometry(0.30, 0.38, 1.32, 8); }), omBodyMat);
      var omBandsInst = new THREE.InstancedMesh(sharedGeo('om_band', function () { return new THREE.TorusGeometry(0.34, 0.065, 5, 10); }), omBrassMat, 3);
      var bandYs = [-0.18, 0.36, 0.64];
      for (var obi = 0; obi < 3; obi++) {
        shardDummy.position.set(0, bandYs[obi], 0);
        shardDummy.rotation.set(Math.PI * 0.5, 0, 0);
        shardDummy.scale.set(1, 1, 1);
        shardDummy.updateMatrix();
        omBandsInst.setMatrixAt(obi, shardDummy.matrix);
      }
      omBandsInst.instanceMatrix.needsUpdate = true;
      var omMuzzle = new THREE.Mesh(sharedGeo('om_muz2', function () { return new THREE.SphereGeometry(0.24, 8, 6); }), omLavaMat);
      omMuzzle.position.y = 0.58;
      pulseMesh = omMuzzle;
      mortarBarrelGrp.add(omTube, omBandsInst, omMuzzle);
      bodyGroup.add(omLegsInst, omChassis, omVisor, mortarBarrelGrp);
    } else if (defId === 'furnace_overseer') {
      // Phase 4A.3 Furnace Overseer (Elite) Dual-Phase Weapons:
      // Phase 1 (100%~50% HP): Forged-Iron Battle Handle + 9 Tight Dark-Gunmetal Oval 90° Chain Links + Spiked Dark-Steel Molten-Crack Meteor Head!
      // Phase 2 (<= 50% HP):   90°-Corrected Y-Axis Massive Two-Handed Molten Warhammer (-Y striking face slams flat downward; rolls 90° for sweeps)!
      height = 2.92;
      rigMeta = {
        hasChainFlail: true,
        hasFlailHandle: true,
        hasDarkGunmetalChain: true,
        hasSpikedMoltenFlailHead: true,
        chainLinkCount: 9,
        flailSpikeCount: 10,
        hasFlameTrailRing: true,
        hasTwoPhaseWeapon: true,
        hasVerticalAlignedHammer: true,
        activeWeaponKey: 'chain_mega_flail'
      };
      var foIronMat = new THREE.MeshStandardMaterial({ color: 0x2a303b, roughness: 0.28, metalness: 0.90, envMapIntensity: 1.50 });
      var foChainMat = new THREE.MeshStandardMaterial({ color: 0x2d333d, roughness: 0.28, metalness: 0.90, envMapIntensity: 1.45 });
      var foSilverMat = new THREE.MeshStandardMaterial({ color: 0xc2cfe0, roughness: 0.16, metalness: 0.95, envMapIntensity: 1.80 });
      var foGoldMat = new THREE.MeshStandardMaterial({ color: 0xd8a84e, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.45 });
      var foMagmaMat = new THREE.MeshStandardMaterial({ color: 0xff6b1a, emissive: 0xff4500, emissiveIntensity: 1.70, roughness: 0.16 });
      flashMats.push(foIronMat, foChainMat, foSilverMat, foGoldMat, foMagmaMat);

      var foTorso = new THREE.Mesh(sharedGeo('fo_torso2', function () { return new THREE.CylinderGeometry(0.68, 0.58, 1.48, 8); }), foIronMat);
      foTorso.position.y = 1.30; foTorso.castShadow = true;
      var foBelly = new THREE.Mesh(sharedGeo('fo_belly2', function () { return new THREE.OctahedronGeometry(0.46, 0); }), foMagmaMat);
      foBelly.position.set(0, 1.32, 0.42);
      pulseMesh = foBelly;
      var foRibInst = new THREE.InstancedMesh(sharedGeo('fo_rib', function () { return new THREE.BoxGeometry(0.09, 0.82, 0.12); }), foSilverMat, 3);
      for (var fr = -1; fr <= 1; fr++) {
        shardDummy.position.set(fr * 0.24, 1.32, 0.62); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix();
        foRibInst.setMatrixAt(fr + 1, shardDummy.matrix);
      }
      foRibInst.instanceMatrix.needsUpdate = true;
      var foHead = new THREE.Mesh(sharedGeo('fo_head2', function () { return new THREE.BoxGeometry(0.58, 0.52, 0.58); }), foIronMat);
      foHead.position.y = 2.28; foHead.castShadow = false;
      var foVisor = new THREE.Mesh(sharedGeo('fo_vis2', function () { return new THREE.BoxGeometry(0.48, 0.14, 0.62); }), foMagmaMat);
      foVisor.position.y = 2.30;
      var foHornInst = new THREE.InstancedMesh(sharedGeo('fo_horn', function () { return new THREE.ConeGeometry(0.11, 0.56, 5); }), foGoldMat, 2);
      shardDummy.position.set(0.36, 2.66, 0.04); shardDummy.rotation.set(0, 0, -0.45); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); foHornInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.36, 2.66, 0.04); shardDummy.rotation.set(0, 0, 0.45); shardDummy.updateMatrix(); foHornInst.setMatrixAt(1, shardDummy.matrix);
      foHornInst.instanceMatrix.needsUpdate = true;

      var foShInst = new THREE.InstancedMesh(sharedGeo('fo_sh2', function () { return new THREE.BoxGeometry(0.72, 0.52, 0.78); }), foSilverMat, 2);
      shardDummy.position.set(0.86, 1.94, 0); shardDummy.rotation.set(0, 0, -0.20); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); foShInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.86, 1.94, 0); shardDummy.rotation.set(0, 0, 0.20); shardDummy.updateMatrix(); foShInst.setMatrixAt(1, shardDummy.matrix);
      foShInst.instanceMatrix.needsUpdate = true;
      var foSpInst = new THREE.InstancedMesh(sharedGeo('fo_spike', function () { return new THREE.ConeGeometry(0.09, 0.42, 4); }), foGoldMat, 2);
      shardDummy.position.set(1.08, 2.30, 0); shardDummy.rotation.set(0, 0, -0.45); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); foSpInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-1.08, 2.30, 0); shardDummy.rotation.set(0, 0, 0.45); shardDummy.updateMatrix(); foSpInst.setMatrixAt(1, shardDummy.matrix);
      foSpInst.instanceMatrix.needsUpdate = true;

      // RIGHT ARM (-X)
      armR = new THREE.Group(); armR.position.set(-0.92, 1.72, 0.08);
      var foArmRMesh = new THREE.Mesh(sharedGeo('fo_armr', function () { return new THREE.CylinderGeometry(0.18, 0.22, 0.86, 6); }), foIronMat);
      foArmRMesh.position.y = -0.38;

      // === PHASE 1 WEAPON: FORGED BATTLE HANDLE + 9 TIGHT DARK-GUNMETAL OVAL LINKS + SPIKED MOLTEN METEOR FLAIL ===
      overseerP1Group = new THREE.Group();
      overseerP1Group.name = 'overseer_p1_mega_flail';
      // Complete forged-iron flail shaft (grip + brass cross-guard + pommel + forged chain eyelet!)
      var foGrip = new THREE.Mesh(sharedGeo('fo_grip_v3', function () { return new THREE.CylinderGeometry(0.068, 0.082, 1.18, 6); }), foChainMat);
      foGrip.position.set(0, -0.82, 0.34); foGrip.rotation.x = Math.PI * 0.5; foGrip.castShadow = false;
      var foGuard = new THREE.Mesh(sharedGeo('fo_guard_v3', function () { return new THREE.BoxGeometry(0.32, 0.14, 0.10); }), foGoldMat);
      foGuard.position.set(0, -0.82, 0.12);
      var foPommel = new THREE.Mesh(sharedGeo('fo_pom_v3', function () { return new THREE.OctahedronGeometry(0.13, 0); }), foGoldMat);
      foPommel.position.set(0, -0.82, -0.28);
      var foEyelet = new THREE.Mesh(sharedGeo('fo_eye_v3', function () { return new THREE.TorusGeometry(0.11, 0.032, 5, 10); }), foGoldMat);
      foEyelet.position.set(0, -0.82, 0.94);

      flailPivot = new THREE.Group();
      flailPivot.name = 'overseer_chain_flail_pivot';
      flailPivot.position.set(0, -0.82, 0.96);
      // 9 Tightly-interlocked slender oval dark-gunmetal chain links (dynamically catenary in idle, taut radial in whirl!)
      var linkGeo = sharedGeo('fo_clink_oval', function () { return new THREE.TorusGeometry(0.115, 0.032, 5, 10); });
      flailChainInst = new THREE.InstancedMesh(linkGeo, foChainMat, 9);
      flailChainInst.castShadow = true;
      flailPivot.add(flailChainInst);

      // Heavy Forged-Steel Banded Spiked Molten Meteor Head (10 sharp bright cold-silver spikes + blazing magma cracks!)
      flailMeteorGrp = new THREE.Group();
      flailMeteorGrp.name = 'overseer_spiked_molten_meteor';
      flailMeteorGrp.position.set(0, -0.35, 1.98);
      var meteorCore = new THREE.Mesh(sharedGeo('fo_mball_v3', function () { return new THREE.DodecahedronGeometry(0.68, 0); }), foIronMat);
      meteorCore.castShadow = true;
      var meteorLava = new THREE.Mesh(sharedGeo('fo_mlava_v3', function () { return new THREE.IcosahedronGeometry(0.645, 0); }), foMagmaMat);
      var meteorBandInst = new THREE.InstancedMesh(sharedGeo('fo_mband_v3', function () { return new THREE.TorusGeometry(0.68, 0.085, 5, 10); }), foGoldMat, 2);
      shardDummy.position.set(0, 0, 0); shardDummy.rotation.set(Math.PI * 0.5, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); meteorBandInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.rotation.set(0, Math.PI * 0.5, 0); shardDummy.updateMatrix(); meteorBandInst.setMatrixAt(1, shardDummy.matrix);
      meteorBandInst.instanceMatrix.needsUpdate = true;
      // 10 Sharp bright-silver spikes bristling across equatorial & diagonal axes!
      var mSpikeGeo = sharedGeo('fo_mspike_v3', function () { return new THREE.ConeGeometry(0.135, 0.48, 4); });
      var spInst = new THREE.InstancedMesh(mSpikeGeo, foSilverMat, 10);
      var spDirs = [
        [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
        [0.707, 0.707, 0], [-0.707, 0.707, 0], [0.707, -0.707, 0], [-0.707, -0.707, 0]
      ];
      for (var ms = 0; ms < spDirs.length; ms++) {
        var dv = new THREE.Vector3(spDirs[ms][0], spDirs[ms][1], spDirs[ms][2]).normalize();
        shardDummy.position.set(dv.x * 0.74, dv.y * 0.74, dv.z * 0.74);
        shardDummy.quaternion.setFromUnitVectors(_upAxis, dv);
        shardDummy.scale.set(1, 1, 1);
        shardDummy.updateMatrix();
        spInst.setMatrixAt(ms, shardDummy.matrix);
      }
      spInst.instanceMatrix.needsUpdate = true;
      flailMeteorGrp.add(meteorCore, meteorLava, meteorBandInst, spInst);
      flailPivot.add(flailMeteorGrp);
      overseerP1Group.add(foGrip, foGuard, foPommel, foEyelet, flailPivot);

      // === PHASE 2 WEAPON (<= 50% HP): 90°-CORRECTED Y-AXIS MASSIVE TWO-HANDED MOLTEN WARHAMMER ===
      overseerP2Group = new THREE.Group();
      overseerP2Group.name = 'overseer_p2_twohand_warhammer';
      overseerP2Group.visible = false;
      overseerP2Group.position.set(0.92, -0.78, 0.52);
      var p2Shaft = new THREE.Mesh(sharedGeo('fo_p2_shaft', function () { return new THREE.CylinderGeometry(0.11, 0.13, 3.15, 8); }), foSilverMat);
      p2Shaft.rotation.x = Math.PI * 0.5; p2Shaft.position.set(0, 0, 0.86); p2Shaft.castShadow = true;
      var p2Pommel = new THREE.Mesh(sharedGeo('fo_p2_pom', function () { return new THREE.OctahedronGeometry(0.22, 0); }), foGoldMat);
      p2Pommel.position.set(0, 0, -0.76);
      // Y-Aligned Double-Faced Cold-Steel & Molten-Core Hammerhead (-Y primary slam face, +-X cold-silver cheeks!)
      var foP2HeadGrp = new THREE.Group();
      foP2HeadGrp.name = 'overseer_p2_y_hammer_head';
      foP2HeadGrp.position.set(0, 0, 2.28);
      var p2HeadCore = new THREE.Mesh(sharedGeo('fo_p2_yhcore', function () { return new THREE.BoxGeometry(0.76, 2.08, 0.86); }), foIronMat);
      p2HeadCore.castShadow = true;
      var p2CheekInst = new THREE.InstancedMesh(sharedGeo('fo_p2_ycheek', function () { return new THREE.BoxGeometry(0.16, 2.16, 0.94); }), foSilverMat, 2);
      shardDummy.position.set(0.42, 0, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); p2CheekInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.42, 0, 0); shardDummy.updateMatrix(); p2CheekInst.setMatrixAt(1, shardDummy.matrix);
      p2CheekInst.instanceMatrix.needsUpdate = true;
      var p2FaceInst = new THREE.InstancedMesh(sharedGeo('fo_p2_yface', function () { return new THREE.BoxGeometry(0.72, 0.24, 0.78); }), foMagmaMat, 2);
      shardDummy.position.set(0, -1.12, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); p2FaceInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, 1.12, 0); shardDummy.updateMatrix(); p2FaceInst.setMatrixAt(1, shardDummy.matrix);
      p2FaceInst.instanceMatrix.needsUpdate = true;
      var p2CenterBand = new THREE.Mesh(sharedGeo('fo_p2_yband', function () { return new THREE.BoxGeometry(0.94, 0.36, 1.00); }), foGoldMat);
      strikeOriginMarker = new THREE.Object3D(); strikeOriginMarker.position.set(0, 0, 0);
      strikeFaceMarker = new THREE.Object3D(); strikeFaceMarker.position.set(0, -1.0, 0);
      handleTipMarker = new THREE.Object3D(); handleTipMarker.position.set(0, 0, 1.0);
      foP2HeadGrp.add(p2HeadCore, p2CheekInst, p2FaceInst, p2CenterBand, strikeOriginMarker, strikeFaceMarker, handleTipMarker);
      overseerP2Group.add(p2Shaft, p2Pommel, foP2HeadGrp);

      armR.add(foArmRMesh, overseerP1Group, overseerP2Group);

      // Blazing Crimson-Orange Circular Flame Trail Ring around Overseer during Phase 1 FLAIL_WHIRL!
      flailTrailMat = new THREE.MeshBasicMaterial({
        map: getSoftVfxTexture(THREE, 'vfx_soft_ring', tracker),
        color: 0xff5722,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      flailTrailMesh = new THREE.Mesh(
        sharedGeo('fo_flail_trail', function () { return new THREE.RingGeometry(1.95, 3.65, 32); }),
        flailTrailMat
      );
      flailTrailMesh.rotation.x = -Math.PI * 0.5;
      flailTrailMesh.position.y = 1.65;
      flailTrailMesh.visible = false;
      root.add(flailTrailMesh);

      armL = new THREE.Group(); armL.position.set(0.90, 1.62, 0.10);
      var foFist = new THREE.Mesh(sharedGeo('fo_fist2', function () { return new THREE.BoxGeometry(0.40, 0.82, 0.40); }), foIronMat);
      foFist.position.y = -0.38;
      armL.add(foFist);

      bodyGroup.add(foTorso, foBelly, foRibInst, foHead, foVisor, foHornInst, foShInst, foSpInst, armL, armR);
    } else if (arch === 'boss') {
      // Phase 4B.5 Pure Visual Overhaul — Ancient Treant Guardian:
      // Procedural cracked ancient bark PBR (ch1_ancient_bark), 6 splayed roots + 6 vertical fluted root ridges,
      // pulsing emerald-gold ancient rune veins, 4-tier irregular faceted foliage crown + 6 dangling luminous spirit vines!
      // (ZERO changes to HP, attacks, timing, or sanctum colliders!)
      height = 4.55;
      rigMeta = {
        isAncientTreant: true,
        barkTexKey: 'ch1_ancient_bark',
        canopyTierCount: 4,
        hasDanglingSpiritVines: true,
        hasTrunkRuneVeins: true
      };
      var barkPbr = getProceduralPBRSet(THREE, 'ch1_ancient_bark', tracker);
      var barkMat = new THREE.MeshStandardMaterial({
        map: barkPbr.map,
        bumpMap: barkPbr.bumpMap,
        bumpScale: 0.11,
        roughnessMap: barkPbr.roughnessMap,
        color: 0x6a4c35,
        roughness: 0.92,
        metalness: 0.05
      });
      var deepLeafMat = new THREE.MeshStandardMaterial({ color: 0x0c3418, roughness: 0.94, metalness: 0.02 });
      var lightLeafMat = new THREE.MeshStandardMaterial({ color: 0x1c622c, roughness: 0.88, metalness: 0.03, emissive: 0x061f0d, emissiveIntensity: 0.18 });
      treantRuneMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x16a34a, emissiveIntensity: 1.05, roughness: 0.22, metalness: 0.16 });
      var spiritVineMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, emissive: 0x16a34a, emissiveIntensity: 1.02, roughness: 0.24 });
      flashMats.push(barkMat, deepLeafMat, lightLeafMat, treantRuneMat);

      // 6 Thick gnarled splayed anchor roots gripping sanctum stone (batched into 1 InstancedMesh -> -5 DC!)
      var rootInst = new THREE.InstancedMesh(sharedGeo('boss_root_v2', function () { return new THREE.ConeGeometry(0.46, 1.56, 6); }), barkMat, 6);
      rootInst.castShadow = true;
      for (var rt = 0; rt < 6; rt++) {
        var ra = (rt / 6) * Math.PI * 2;
        shardDummy.position.set(Math.cos(ra) * 1.02, 0.38, Math.sin(ra) * 1.02);
        shardDummy.rotation.set(Math.sin(ra) * 0.68, ra, -Math.cos(ra) * 0.68);
        shardDummy.scale.set(1.0 + (rt % 2) * 0.14, 1.05, 1.0);
        shardDummy.updateMatrix();
        rootInst.setMatrixAt(rt, shardDummy.matrix);
      }
      rootInst.instanceMatrix.needsUpdate = true;

      // 6 Vertical fluted gnarled bark buttress ridges hugging the massive trunk (1 InstancedMesh!)
      var ridgeInst = new THREE.InstancedMesh(sharedGeo('boss_trunk_ridge', function () { return new THREE.CylinderGeometry(0.18, 0.34, 2.55, 5); }), barkMat, 6);
      ridgeInst.castShadow = true;
      for (var rg = 0; rg < 6; rg++) {
        var rga = (rg / 6) * Math.PI * 2 + 0.28;
        shardDummy.position.set(Math.cos(rga) * 0.96, 1.34, Math.sin(rga) * 0.96);
        shardDummy.rotation.set(Math.sin(rga) * 0.08, rga, -Math.cos(rga) * 0.08);
        shardDummy.scale.set(0.95, 1.0 + (rg % 2) * 0.08, 0.72);
        shardDummy.updateMatrix();
        ridgeInst.setMatrixAt(rg, shardDummy.matrix);
      }
      ridgeInst.instanceMatrix.needsUpdate = true;

      var trunk = new THREE.Mesh(sharedGeo('boss_trunk', function () { return new THREE.CylinderGeometry(0.92, 1.32, 2.72, 10); }), barkMat);
      trunk.position.y = 1.40;
      trunk.castShadow = true;

      // Carved wooden ribcage housing the radiant Emerald Sacred Heart + pulsing emerald-gold trunk rune veins (batched!)
      var core = new THREE.Mesh(sharedGeo('boss_core', function () { return new THREE.OctahedronGeometry(0.56, 0); }), glowMat);
      core.position.set(0, 1.72, 0.84);
      pulseMesh = core;
      var coreHalo = new THREE.Mesh(sharedGeo('boss_core_ring', function () { return new THREE.TorusGeometry(0.68, 0.068, 6, 14); }), treantRuneMat);
      coreHalo.position.set(0, 1.72, 0.74);
      var ribInst = new THREE.InstancedMesh(sharedGeo('boss_rib', function () { return new THREE.BoxGeometry(0.16, 0.96, 0.24); }), barkMat, 2);
      shardDummy.position.set(0.48, 1.72, 0.84); shardDummy.rotation.set(0, 0, 0.26); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); ribInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.48, 1.72, 0.84); shardDummy.rotation.set(0, 0, -0.26); shardDummy.updateMatrix(); ribInst.setMatrixAt(1, shardDummy.matrix);
      ribInst.instanceMatrix.needsUpdate = true;

      // 6 Glowing emerald-gold ancient rune vein inlays running vertically along trunk & brow (1 InstancedMesh!)
      var trRuneInst = new THREE.InstancedMesh(sharedGeo('boss_rune_u', function () { return new THREE.BoxGeometry(1, 1, 1); }), treantRuneMat, 6);
      shardDummy.position.set(0, 2.58, 0.92); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(0.13, 0.36, 0.09); shardDummy.updateMatrix(); trRuneInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0.68, 1.56, 0.68); shardDummy.rotation.set(0, 0.78, 0.14); shardDummy.scale.set(0.085, 1.18, 0.085); shardDummy.updateMatrix(); trRuneInst.setMatrixAt(1, shardDummy.matrix);
      shardDummy.position.set(-0.68, 1.56, 0.68); shardDummy.rotation.set(0, -0.78, -0.14); shardDummy.scale.set(0.085, 1.18, 0.085); shardDummy.updateMatrix(); trRuneInst.setMatrixAt(2, shardDummy.matrix);
      shardDummy.position.set(0.95, 1.38, -0.12); shardDummy.rotation.set(0, 1.55, -0.10); shardDummy.scale.set(0.08, 1.12, 0.08); shardDummy.updateMatrix(); trRuneInst.setMatrixAt(3, shardDummy.matrix);
      shardDummy.position.set(-0.95, 1.38, -0.12); shardDummy.rotation.set(0, -1.55, 0.10); shardDummy.scale.set(0.08, 1.12, 0.08); shardDummy.updateMatrix(); trRuneInst.setMatrixAt(4, shardDummy.matrix);
      shardDummy.position.set(0, 0.88, 0.96); shardDummy.rotation.set(-0.18, 0, 0); shardDummy.scale.set(0.11, 0.62, 0.08); shardDummy.updateMatrix(); trRuneInst.setMatrixAt(5, shardDummy.matrix);
      trRuneInst.instanceMatrix.needsUpdate = true;

      // Glowing ancient face ridge + deeply inset eyes
      var brow = new THREE.Mesh(sharedGeo('boss_brow', function () { return new THREE.BoxGeometry(1.24, 0.30, 0.64); }), barkMat);
      brow.position.set(0, 2.56, 0.58);
      var bEyeInst = new THREE.InstancedMesh(sharedGeo('boss_eye', function () { return new THREE.OctahedronGeometry(0.16, 0); }), glowMat, 2);
      shardDummy.position.set(0.32, 2.40, 0.84); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1.15, 0.85, 1); shardDummy.updateMatrix(); bEyeInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.32, 2.40, 0.84); shardDummy.updateMatrix(); bEyeInst.setMatrixAt(1, shardDummy.matrix);
      bEyeInst.instanceMatrix.needsUpdate = true;

      // Grand asymmetrical gnarled branching antler boughs (batched into 1 InstancedMesh!)
      var antInst = new THREE.InstancedMesh(sharedGeo('boss_antler', function () { return new THREE.CylinderGeometry(0.08, 0.19, 1.75, 6); }), barkMat, 4);
      shardDummy.position.set(0.92, 3.26, -0.04); shardDummy.rotation.set(0, 0, -0.50); shardDummy.scale.set(1.0, 1.0, 1.0); shardDummy.updateMatrix(); antInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-1.02, 3.46, 0.06); shardDummy.rotation.set(0, 0, 0.58); shardDummy.scale.set(1.14, 1.22, 1.14); shardDummy.updateMatrix(); antInst.setMatrixAt(1, shardDummy.matrix);
      shardDummy.position.set(1.46, 3.74, 0.14); shardDummy.rotation.set(0.18, 0, -1.08); shardDummy.scale.set(0.54, 0.52, 0.54); shardDummy.updateMatrix(); antInst.setMatrixAt(2, shardDummy.matrix);
      shardDummy.position.set(-1.58, 3.98, -0.10); shardDummy.rotation.set(-0.16, 0, 1.10); shardDummy.scale.set(0.58, 0.55, 0.58); shardDummy.updateMatrix(); antInst.setMatrixAt(3, shardDummy.matrix);
      antInst.instanceMatrix.needsUpdate = true;

      // 4-Tier Staggered Irregular Faceted Foliage Crown (deep forest shade layer + sunlit emerald leaf clusters, 2 InstancedMeshes!)
      var leafClusterGeo = sharedGeo('boss_leaf_cluster', function () {
        var g = new THREE.IcosahedronGeometry(0.86, 0);
        return g;
      });
      var darkSpecs = [
        [0.08, 3.16, -0.16, 1.56, 0.68, 1.38, 0.06, 0.25, -0.05],
        [-1.12, 3.44, 0.16, 1.06, 0.62, 0.96, 0.12, 0.92, 0.18],
        [1.18, 3.38, 0.08, 1.02, 0.58, 0.98, -0.08, 1.65, -0.14],
        [0.04, 3.68, -0.42, 1.34, 0.66, 1.12, -0.14, 2.15, 0.06],
        [-0.74, 3.96, -0.14, 0.96, 0.58, 0.88, 0.10, 0.45, 0.12],
        [0.78, 3.90, -0.06, 0.94, 0.56, 0.86, -0.12, 1.25, -0.10],
        [-0.12, 4.24, -0.08, 0.98, 0.56, 0.92, 0.08, 2.75, -0.08],
        [0.14, 4.54, -0.12, 0.64, 0.48, 0.62, -0.06, 0.82, 0.08]
      ];
      var crownDarkInst = new THREE.InstancedMesh(leafClusterGeo, deepLeafMat, darkSpecs.length);
      crownDarkInst.castShadow = true;
      for (var cd = 0; cd < darkSpecs.length; cd++) {
        var ds = darkSpecs[cd];
        shardDummy.position.set(ds[0], ds[1], ds[2]);
        shardDummy.rotation.set(ds[6], ds[7], ds[8]);
        shardDummy.scale.set(ds[3], ds[4], ds[5]);
        shardDummy.updateMatrix();
        crownDarkInst.setMatrixAt(cd, shardDummy.matrix);
      }
      crownDarkInst.instanceMatrix.needsUpdate = true;

      var lightSpecs = [
        [-1.36, 3.62, 0.34, 0.72, 0.46, 0.68, 0.16, 0.5, 0.14],
        [1.34, 3.54, 0.28, 0.68, 0.44, 0.66, -0.10, 1.4, -0.16],
        [-0.52, 4.14, 0.30, 0.76, 0.46, 0.70, 0.12, 2.2, 0.08],
        [0.62, 4.06, 0.24, 0.72, 0.45, 0.68, -0.08, 0.9, -0.10],
        [0.0, 3.52, 0.56, 0.74, 0.42, 0.62, 0.18, 1.8, 0.04],
        [-0.16, 4.46, 0.18, 0.62, 0.42, 0.58, 0.06, 2.9, -0.06],
        [0.24, 4.68, -0.04, 0.46, 0.36, 0.44, -0.08, 0.3, 0.10]
      ];
      var crownLightInst = new THREE.InstancedMesh(leafClusterGeo, lightLeafMat, lightSpecs.length);
      for (var cl2 = 0; cl2 < lightSpecs.length; cl2++) {
        var ls = lightSpecs[cl2];
        shardDummy.position.set(ls[0], ls[1], ls[2]);
        shardDummy.rotation.set(ls[6], ls[7], ls[8]);
        shardDummy.scale.set(ls[3], ls[4], ls[5]);
        shardDummy.updateMatrix();
        crownLightInst.setMatrixAt(cl2, shardDummy.matrix);
      }
      crownLightInst.instanceMatrix.needsUpdate = true;

      // 6 Dangling Luminous Emerald-Gold Spirit Vines hanging cleanly around outer canopy rim (animated sway in update()!)
      treantVineAnchors = [
        { x: -1.68, y: 3.30, z: 0.34, len: 1.38, ph: 0.0 },
        { x: 1.64, y: 3.24, z: 0.30, len: 1.32, ph: 1.1 },
        { x: -1.24, y: 3.22, z: -0.82, len: 1.36, ph: 2.2 },
        { x: 1.28, y: 3.18, z: -0.78, len: 1.28, ph: 3.3 },
        { x: -0.82, y: 3.22, z: 0.96, len: 1.16, ph: 4.4 },
        { x: 0.86, y: 3.22, z: 0.92, len: 1.18, ph: 5.5 }
      ];
      treantVinesInst = new THREE.InstancedMesh(sharedGeo('boss_sp_vine_v2', function () { return new THREE.CylinderGeometry(0.042, 0.018, 1.0, 4); }), spiritVineMat, treantVineAnchors.length);
      for (var tvi = 0; tvi < treantVineAnchors.length; tvi++) {
        var tva = treantVineAnchors[tvi];
        shardDummy.position.set(tva.x, tva.y - tva.len * 0.5, tva.z);
        shardDummy.rotation.set(0, 0, 0);
        shardDummy.scale.set(1, tva.len, 1);
        shardDummy.updateMatrix();
        treantVinesInst.setMatrixAt(tvi, shardDummy.matrix);
      }
      treantVinesInst.instanceMatrix.needsUpdate = true;

      // Vine-wrapped massive arms + rune-inlaid granite-bark gauntleted fists
      var bArmGeo = sharedGeo('boss_arm', function () { return new THREE.CylinderGeometry(0.30, 0.38, 1.62, 7); });
      var bFistGeo = sharedGeo('boss_fist', function () { return new THREE.DodecahedronGeometry(0.50, 0); });
      var bVineGeo = sharedGeo('boss_vine', function () { return new THREE.TorusGeometry(0.38, 0.078, 5, 10); });
      armL = new THREE.Group(); armL.position.set(1.36, 2.24, 0);
      var bL = new THREE.Mesh(bArmGeo, barkMat); bL.position.y = -0.68; bL.castShadow = true;
      var vL = new THREE.Mesh(bVineGeo, deepLeafMat); vL.position.y = -0.58; vL.rotation.x = 1.2;
      var vL2 = new THREE.Mesh(bVineGeo, treantRuneMat); vL2.position.y = -1.12; vL2.rotation.x = 1.4; vL2.scale.set(0.92, 0.92, 0.92);
      var fL = new THREE.Mesh(bFistGeo, barkMat); fL.position.y = -1.54;
      armL.add(bL, vL, vL2, fL);

      armR = new THREE.Group(); armR.position.set(-1.36, 2.24, 0);
      var bR = new THREE.Mesh(bArmGeo, barkMat); bR.position.y = -0.68; bR.castShadow = true;
      var vR = new THREE.Mesh(bVineGeo, deepLeafMat); vR.position.y = -0.58; vR.rotation.x = 1.2;
      var vR2 = new THREE.Mesh(bVineGeo, treantRuneMat); vR2.position.y = -1.12; vR2.rotation.x = 1.4; vR2.scale.set(0.92, 0.92, 0.92);
      var fR = new THREE.Mesh(bFistGeo, barkMat); fR.position.y = -1.54;
      armR.add(bR, vR, vR2, fR);

      bodyGroup.add(rootInst, ridgeInst, trunk, core, coreHalo, ribInst, trRuneInst, brow, bEyeInst, antInst, crownDarkInst, crownLightInst, treantVinesInst, armL, armR);
    } else if (arch === 'elite') {
      // Phase 4B.5 Moss Warden Overhaul: Faceted Cracked Ruin Boulder Golem + Asymmetric Heavy Stone Arms +
      // Glowing Emerald Rune Seams + Shoulder/Back Moss Rock Clusters + Pulsing Ancient Emerald Heart Core!
      height = 2.72;
      rigMeta = {
        isMossWarden: true,
        isFacetedBoulderGolem: true,
        hasEmeraldHeartCore: true,
        hasMossClusters: true
      };
      var stonePbr = getProceduralPBRSet(THREE, 'stone_warden', tracker);
      var graniteMat = new THREE.MeshStandardMaterial({
        map: stonePbr.map,
        bumpMap: stonePbr.bumpMap,
        bumpScale: 0.095,
        roughnessMap: stonePbr.roughnessMap,
        color: 0x5c726c,
        roughness: 0.90,
        metalness: 0.16
      });
      var mossCapMat = new THREE.MeshStandardMaterial({ color: 0x135327, roughness: 0.92, metalness: 0.03 });
      var emeraldHeartMat = new THREE.MeshStandardMaterial({ color: 0x059669, emissive: 0x10b981, emissiveIntensity: 1.15, roughness: 0.18, metalness: 0.14 });
      flashMats.push(graniteMat, mossCapMat, emeraldHeartMat);

      // Irregular faceted ruin boulder torso + stone waist girdle + craggy inset head (ZERO plain boxes!)
      var eTorso = new THREE.Mesh(sharedGeo('el_boulder_torso', function () { return new THREE.DodecahedronGeometry(0.76, 0); }), graniteMat);
      eTorso.position.set(0, 1.30, 0);
      eTorso.scale.set(1.12, 1.14, 0.86);
      eTorso.rotation.y = 0.24;
      eTorso.castShadow = true;

      var eWaist = new THREE.Mesh(sharedGeo('el_girdle', function () { return new THREE.CylinderGeometry(0.56, 0.64, 0.48, 7); }), darkMat);
      eWaist.position.y = 0.56;
      eWaist.castShadow = true;

      // Craggy boulder head nestled between jagged rock shoulders + glowing emerald eye slit
      var eHead = new THREE.Mesh(sharedGeo('el_boulder_head', function () { return new THREE.DodecahedronGeometry(0.36, 0); }), graniteMat);
      eHead.position.set(0, 2.14, 0.10);
      eHead.scale.set(1.16, 0.82, 0.96);
      var visor = new THREE.Mesh(sharedGeo('el_vis_em', function () { return new THREE.BoxGeometry(0.38, 0.085, 0.12); }), emeraldHeartMat);
      visor.position.set(0, 2.14, 0.42);

      // Pulsing Ancient Emerald Heart Core nestled in chest + 4 glowing emerald rune fissure seams (batched!)
      var eCore = new THREE.Mesh(sharedGeo('el_em_heart', function () { return new THREE.OctahedronGeometry(0.34, 0); }), emeraldHeartMat);
      eCore.position.set(0, 1.32, 0.58);
      eCore.scale.set(0.92, 1.24, 0.72);
      pulseMesh = eCore;
      var eSeamInst = new THREE.InstancedMesh(sharedGeo('el_seam_u', function () { return new THREE.BoxGeometry(1, 1, 1); }), emeraldHeartMat, 4);
      shardDummy.position.set(0.36, 1.48, 0.54); shardDummy.rotation.set(0, 0.35, -0.58); shardDummy.scale.set(0.065, 0.44, 0.06); shardDummy.updateMatrix(); eSeamInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.36, 1.48, 0.54); shardDummy.rotation.set(0, -0.35, 0.58); shardDummy.scale.set(0.065, 0.44, 0.06); shardDummy.updateMatrix(); eSeamInst.setMatrixAt(1, shardDummy.matrix);
      shardDummy.position.set(0.42, 1.06, 0.44); shardDummy.rotation.set(0, 0.52, 0.46); shardDummy.scale.set(0.06, 0.38, 0.06); shardDummy.updateMatrix(); eSeamInst.setMatrixAt(2, shardDummy.matrix);
      shardDummy.position.set(-0.42, 1.06, 0.44); shardDummy.rotation.set(0, -0.52, -0.46); shardDummy.scale.set(0.06, 0.38, 0.06); shardDummy.updateMatrix(); eSeamInst.setMatrixAt(3, shardDummy.matrix);
      eSeamInst.instanceMatrix.needsUpdate = true;

      // Asymmetrical jagged boulder shoulders + 5 faceted moss rock clusters clinging to shoulders & back (2 InstancedMeshes!)
      var eShInst = new THREE.InstancedMesh(sharedGeo('el_sh_boulder', function () { return new THREE.DodecahedronGeometry(0.52, 0); }), graniteMat, 2);
      eShInst.castShadow = true;
      shardDummy.position.set(0.84, 1.82, 0.04); shardDummy.rotation.set(0.22, 0.4, -0.25); shardDummy.scale.set(1.12, 0.94, 0.98); shardDummy.updateMatrix(); eShInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.78, 1.72, -0.02); shardDummy.rotation.set(-0.18, -0.6, 0.22); shardDummy.scale.set(0.96, 0.84, 0.92); shardDummy.updateMatrix(); eShInst.setMatrixAt(1, shardDummy.matrix);
      eShInst.instanceMatrix.needsUpdate = true;

      var eMossInst = new THREE.InstancedMesh(sharedGeo('el_moss_cl', function () { return new THREE.DodecahedronGeometry(0.32, 0); }), mossCapMat, 5);
      var mPos = [
        [0.86, 2.18, 0.06, 1.18, 0.62, 1.05],
        [0.52, 2.12, -0.34, 0.96, 0.56, 0.92],
        [-0.76, 2.02, -0.10, 0.88, 0.52, 0.84],
        [0.08, 1.78, -0.62, 1.24, 0.72, 0.74],
        [0.82, 1.66, 0.36, 0.64, 0.88, 0.46]
      ];
      for (var mi5 = 0; mi5 < mPos.length; mi5++) {
        shardDummy.position.set(mPos[mi5][0], mPos[mi5][1], mPos[mi5][2]);
        shardDummy.rotation.set(mi5 * 0.4, mi5 * 0.7, 0);
        shardDummy.scale.set(mPos[mi5][3], mPos[mi5][4], mPos[mi5][5]);
        shardDummy.updateMatrix();
        eMossInst.setMatrixAt(mi5, shardDummy.matrix);
      }
      eMossInst.instanceMatrix.needsUpdate = true;

      // Stubby heavy boulder legs (batched!)
      var eLegInst = new THREE.InstancedMesh(sharedGeo('el_leg_r', function () { return new THREE.CylinderGeometry(0.20, 0.26, 0.46, 6); }), graniteMat, 2);
      shardDummy.position.set(0.32, 0.23, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); eLegInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.32, 0.23, 0); shardDummy.updateMatrix(); eLegInst.setMatrixAt(1, shardDummy.matrix);
      eLegInst.instanceMatrix.needsUpdate = true;

      // Asymmetric Heavy Stone Arms: Right ruin granite war-maul + Left massive jagged boulder fist!
      armR = new THREE.Group(); armR.position.set(-0.88, 1.54, 0.12);
      var mArmR = new THREE.Mesh(sharedGeo('el_arm_r', function () { return new THREE.DodecahedronGeometry(0.32, 0); }), graniteMat);
      mArmR.scale.set(0.88, 1.48, 0.88); mArmR.position.y = -0.34;
      var mHaft = new THREE.Mesh(sharedGeo('el_haft', function () { return new THREE.CylinderGeometry(0.085, 0.092, 1.48, 6); }), darkMat);
      mHaft.position.set(0, -0.48, 0.36); mHaft.rotation.x = 1.1;
      var mHead = new THREE.Mesh(sharedGeo('el_maul_f', function () { return new THREE.DodecahedronGeometry(0.46, 0); }), graniteMat);
      mHead.scale.set(0.96, 0.92, 1.24);
      mHead.position.set(0, -0.82, 0.96);
      var mBand = new THREE.Mesh(sharedGeo('el_mband_f', function () { return new THREE.TorusGeometry(0.38, 0.068, 5, 8); }), accentMat);
      mBand.position.set(0, -0.82, 0.96);
      var mRune = new THREE.Mesh(sharedGeo('el_mrune', function () { return new THREE.BoxGeometry(0.14, 0.34, 0.72); }), emeraldHeartMat);
      mRune.position.set(0, -0.82, 0.96);
      armR.add(mArmR, mHaft, mHead, mBand, mRune);

      armL = new THREE.Group(); armL.position.set(0.92, 1.52, 0.12);
      var eBicepL = new THREE.Mesh(sharedGeo('el_bicep_l', function () { return new THREE.CylinderGeometry(0.24, 0.30, 0.62, 6); }), graniteMat);
      eBicepL.position.y = -0.26;
      var eFistL = new THREE.Mesh(sharedGeo('el_boulder_fist', function () { return new THREE.DodecahedronGeometry(0.44, 0); }), graniteMat);
      eFistL.scale.set(1.02, 1.16, 1.08);
      eFistL.position.set(0.06, -0.74, 0.08);
      var eFistMoss = new THREE.Mesh(sharedGeo('el_fist_moss', function () { return new THREE.DodecahedronGeometry(0.24, 0); }), mossCapMat);
      eFistMoss.position.set(0.22, -0.46, 0.18);
      armL.add(eBicepL, eFistL, eFistMoss);

      bodyGroup.add(eTorso, eWaist, eHead, visor, eCore, eSeamInst, eShInst, eMossInst, eLegInst, armL, armR);
    } else if (arch === 'bomber') {
      // Blight Bomber Shroom: 3-map PBR mottled mushroom cap, glowing translucent blister belly, toxic fissure veins, stubby legs!
      height = 1.48;
      var shPbrB = getProceduralPBRSet(THREE, 'shroom_cap', tracker);
      var capMatB = new THREE.MeshStandardMaterial({
        map: shPbrB.map,
        bumpMap: shPbrB.bumpMap,
        bumpScale: 0.06,
        roughnessMap: shPbrB.roughnessMap,
        color: 0xeab308,
        roughness: 0.78,
        metalness: 0.05
      });
      var bellyMat = new THREE.MeshStandardMaterial({ color: 0xff7b1c, emissive: 0xea580c, emissiveIntensity: 0.62, transparent: true, opacity: 0.90, roughness: 0.30 });
      flashMats.push(capMatB, bellyMat);

      var bBelly = new THREE.Mesh(sharedGeo('bm_belly', function () { return new THREE.SphereGeometry(0.47, 10, 8); }), bellyMat);
      bBelly.position.y = 0.56;
      pulseMesh = bBelly;
      var bCap = new THREE.Mesh(sharedGeo('bm_cap', function () { return new THREE.SphereGeometry(0.58, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58); }), capMatB);
      bCap.position.y = 0.84;
      bCap.castShadow = true;
      var bGill = new THREE.Mesh(sharedGeo('bm_gill', function () { return new THREE.CylinderGeometry(0.52, 0.24, 0.12, 12); }), darkMat);
      bGill.position.y = 0.82;
      var crackA = new THREE.Mesh(sharedGeo('bm_crk', function () { return new THREE.BoxGeometry(0.76, 0.08, 0.76); }), glowMat);
      crackA.position.y = 0.58; crackA.rotation.y = 0.6;
      var bFootInst = new THREE.InstancedMesh(sharedGeo('bm_foot', function () { return new THREE.CylinderGeometry(0.11, 0.14, 0.24, 6); }), darkMat, 2);
      shardDummy.position.set(0.20, 0.12, 0); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); bFootInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.20, 0.12, 0); shardDummy.updateMatrix(); bFootInst.setMatrixAt(1, shardDummy.matrix);
      bFootInst.instanceMatrix.needsUpdate = true;
      var bEyeInst = new THREE.InstancedMesh(sharedGeo('bm_eye', function () { return new THREE.BoxGeometry(0.09, 0.09, 0.06); }), glowMat, 2);
      shardDummy.position.set(0.15, 0.64, 0.43); shardDummy.updateMatrix(); bEyeInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.15, 0.64, 0.43); shardDummy.updateMatrix(); bEyeInst.setMatrixAt(1, shardDummy.matrix);
      bEyeInst.instanceMatrix.needsUpdate = true;
      bodyGroup.add(bBelly, bCap, bGill, crackA, bFootInst, bEyeInst);
    } else if (arch === 'ranged') {
      // Phase 4B.5 Spore Archer -> Option B Woodland Vine Archer Spirit (vine_archer_spirit):
      // Ancient gnarled twig & entwined vine woodland spirit + glowing emerald sprouts/leaves + curved wooden-vine energy bow (<= 5 deg aligned!) + draw-charge animation!
      height = 1.92;
      rigMeta = {
        isSporeArcher: true,
        visualArchetype: 'vine_archer_spirit',
        hasVineEnergyBow: true,
        hasBowDrawAnim: true,
        weaponKey: 'vine_energy_bow',
        bowDrawCharge: 0
      };
      var vaBarkPbr = getProceduralPBRSet(THREE, 'ch1_ancient_bark', tracker);
      var vaBarkMat = new THREE.MeshStandardMaterial({
        map: vaBarkPbr.map,
        bumpMap: vaBarkPbr.bumpMap,
        bumpScale: 0.08,
        roughnessMap: vaBarkPbr.roughnessMap,
        color: 0x5c422c,
        roughness: 0.88,
        metalness: 0.05
      });
      var vaVineMat = new THREE.MeshStandardMaterial({ color: 0x1e6b3a, roughness: 0.84, metalness: 0.05 });
      var vaSproutMat = new THREE.MeshStandardMaterial({ color: 0x34f57a, emissive: 0x22c55e, emissiveIntensity: 1.15, roughness: 0.22 });
      vaArrowMat = new THREE.MeshStandardMaterial({ color: 0xa3e635, emissive: 0x4ade80, emissiveIntensity: 1.20, roughness: 0.18 });
      flashMats.push(vaBarkMat, vaVineMat, vaSproutMat);

      // Gnarled twisted root-twig torso + 3 coiled living vines wrapping core (1 InstancedMesh!)
      var vaTrunk = new THREE.Mesh(sharedGeo('va_trunk', function () { return new THREE.CylinderGeometry(0.17, 0.34, 1.14, 6); }), vaBarkMat);
      vaTrunk.position.y = 0.62; vaTrunk.castShadow = true;
      var vaVineInst = new THREE.InstancedMesh(sharedGeo('va_vcoil', function () { return new THREE.TorusGeometry(0.28, 0.045, 5, 10); }), vaVineMat, 3);
      for (var vc = 0; vc < 3; vc++) {
        shardDummy.position.set(0, 0.34 + vc * 0.32, 0);
        shardDummy.rotation.set(Math.PI * 0.44 + (vc % 2 ? 0.16 : -0.16), vc * 0.8, 0.22);
        var vscl = 1.08 - vc * 0.14;
        shardDummy.scale.set(vscl, vscl, 1);
        shardDummy.updateMatrix();
        vaVineInst.setMatrixAt(vc, shardDummy.matrix);
      }
      vaVineInst.instanceMatrix.needsUpdate = true;

      // Woodland spirit hood + twin curved twig antlers + glowing emerald spirit eyes + chest emerald core bud
      var vaHood = new THREE.Mesh(sharedGeo('va_hood', function () { return new THREE.ConeGeometry(0.29, 0.56, 6); }), vaBarkMat);
      vaHood.position.set(0, 1.48, 0.04); vaHood.rotation.x = 0.18; vaHood.castShadow = true;
      var vaAntlerInst = new THREE.InstancedMesh(sharedGeo('va_antler', function () { return new THREE.CylinderGeometry(0.024, 0.052, 0.44, 5); }), vaBarkMat, 2);
      shardDummy.position.set(0.18, 1.72, -0.02); shardDummy.rotation.set(-0.18, 0, -0.52); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); vaAntlerInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.18, 1.72, -0.02); shardDummy.rotation.set(-0.18, 0, 0.52); shardDummy.updateMatrix(); vaAntlerInst.setMatrixAt(1, shardDummy.matrix);
      vaAntlerInst.instanceMatrix.needsUpdate = true;
      var vaEyeInst = new THREE.InstancedMesh(sharedGeo('va_eye', function () { return new THREE.OctahedronGeometry(0.055, 0); }), vaSproutMat, 2);
      shardDummy.position.set(0.095, 1.38, 0.24); shardDummy.rotation.set(0, 0, 0); shardDummy.scale.set(1.1, 0.72, 0.7); shardDummy.updateMatrix(); vaEyeInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.095, 1.38, 0.24); shardDummy.updateMatrix(); vaEyeInst.setMatrixAt(1, shardDummy.matrix);
      vaEyeInst.instanceMatrix.needsUpdate = true;
      var vaHeart = new THREE.Mesh(sharedGeo('va_heart', function () { return new THREE.OctahedronGeometry(0.14, 0); }), vaSproutMat);
      vaHeart.position.set(0, 1.02, 0.20);
      pulseMesh = vaHeart;

      // 5 Floating luminous emerald leaf sprouts orbiting crown & shoulders (animated in update()!)
      vaLeavesInst = new THREE.InstancedMesh(sharedGeo('va_leaf', function () { return new THREE.OctahedronGeometry(0.11, 0); }), vaSproutMat, 5);
      for (var vl = 0; vl < 5; vl++) {
        var vla = (vl / 5) * Math.PI * 2;
        shardDummy.position.set(Math.cos(vla) * 0.46, 1.44 + (vl % 2) * 0.16, Math.sin(vla) * 0.46);
        shardDummy.rotation.set(0.4, vla, 0.3);
        shardDummy.scale.set(0.48, 1.25, 0.26);
        shardDummy.updateMatrix();
        vaLeavesInst.setMatrixAt(vl, shardDummy.matrix);
      }
      vaLeavesInst.instanceMatrix.needsUpdate = true;

      // Left arm wielding Curved Wooden-Vine Energy Bow strictly aligned along +Z (<= 5 deg!)
      armL = new THREE.Group(); armL.name = 'vine_archer_bow_arm'; armL.position.set(0.28, 1.12, 0.24);
      var vaArmMeshL = new THREE.Mesh(sharedGeo('va_arm', function () { return new THREE.CylinderGeometry(0.048, 0.068, 0.56, 5); }), vaBarkMat);
      vaArmMeshL.rotation.x = Math.PI * 0.5; vaArmMeshL.position.set(0, 0, 0.18);
      axeFistMarker = new THREE.Object3D(); axeFistMarker.position.set(0, 0, 0.44);

      vaBowGrp = new THREE.Group();
      vaBowGrp.name = 'vine_energy_bow';
      vaBowGrp.position.set(0, 0, 0.44);
      axeGripMarker = new THREE.Object3D(); axeGripMarker.position.set(0, 0, 0);
      var vaArcWrap = new THREE.Group();
      var vaArcWood = new THREE.Mesh(sharedGeo('va_bow_wood', function () { return new THREE.TorusGeometry(0.60, 0.044, 5, 14, Math.PI * 0.50); }), vaBarkMat);
      vaArcWood.rotation.z = -Math.PI * 0.25;
      var vaArcVine = new THREE.Mesh(sharedGeo('va_bow_vine', function () { return new THREE.TorusGeometry(0.635, 0.024, 4, 12, Math.PI * 0.42); }), vaVineMat);
      vaArcVine.rotation.z = -Math.PI * 0.21;
      vaArcWrap.add(vaArcWood, vaArcVine);
      vaArcWrap.rotation.y = -Math.PI * 0.5;
      vaArcWrap.position.z = -0.60; // grip at (0,0,0), limb tips at (0, +-0.424, -0.176)

      var vaStrMat = sharedMat('va_bow_str', function () { return new THREE.MeshBasicMaterial({ color: 0x86efac }); });
      vaStrTop = new THREE.Mesh(sharedGeo('va_str_h', function () { return new THREE.CylinderGeometry(0.013, 0.013, 0.43, 4); }), vaStrMat);
      vaStrTop.position.set(0, 0.215, -0.175);
      vaStrBot = new THREE.Mesh(sharedGeo('va_str_h', function () { return new THREE.CylinderGeometry(0.013, 0.013, 0.43, 4); }), vaStrMat);
      vaStrBot.position.set(0, -0.215, -0.175);

      vaArrowGrp = new THREE.Group();
      var vaShaft = new THREE.Mesh(sharedGeo('va_arr_s', function () { var g = new THREE.CylinderGeometry(0.018, 0.018, 0.82, 5); g.rotateX(Math.PI * 0.5); g.translate(0, 0, 0.41); return g; }), vaArrowMat);
      var vaHead = new THREE.Mesh(sharedGeo('va_arr_h', function () { var g = new THREE.ConeGeometry(0.072, 0.22, 4); g.rotateX(Math.PI * 0.5); g.translate(0, 0, 0.86); return g; }), vaArrowMat);
      vaArrowGrp.add(vaShaft, vaHead);
      vaArrowGrp.position.set(0, 0, -0.175);
      vaArrowGrp.visible = false;

      axeHeadOriginMarker = new THREE.Object3D(); axeHeadOriginMarker.position.set(0, 0, -0.175);
      axeBladeEdgeMarker = new THREE.Object3D(); axeBladeEdgeMarker.position.set(0, 0, 0.85);
      vaBowGrp.add(axeGripMarker, vaArcWrap, vaStrTop, vaStrBot, vaArrowGrp, axeHeadOriginMarker, axeBladeEdgeMarker);
      armL.add(vaArmMeshL, axeFistMarker, vaBowGrp);

      // Right drawing twig arm
      armR = new THREE.Group(); armR.position.set(-0.28, 1.12, 0.16);
      var vaArmMeshR = new THREE.Mesh(sharedGeo('va_arm', function () { return new THREE.CylinderGeometry(0.048, 0.068, 0.56, 5); }), vaBarkMat);
      vaArmMeshR.rotation.x = Math.PI * 0.5; vaArmMeshR.position.set(0, 0, 0.16);
      armR.add(vaArmMeshR);

      bodyGroup.add(vaTrunk, vaVineInst, vaHood, vaAntlerInst, vaEyeInst, vaHeart, vaLeavesInst, armL, armR);
    } else if (arch === 'totem') {
      // Phase 3C Regeneration Sapling Totem: mossy stone plinth + gnarled emerald sapling + floating crystal bud + soft additive green tether beam to Boss!
      height = 2.05;
      var totemBarkMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.90, metalness: 0.05 });
      var totemLeafMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: 0x15803d, emissiveIntensity: 0.45, roughness: 0.55 });
      var totemCoreMat = new THREE.MeshStandardMaterial({ color: 0x6ee7b7, emissive: 0x34d399, emissiveIntensity: 1.25, roughness: 0.18 });
      flashMats.push(totemBarkMat, totemLeafMat, totemCoreMat);

      var plinth = new THREE.Mesh(sharedGeo('totem_plinth', function () { return new THREE.CylinderGeometry(0.46, 0.58, 0.34, 8); }), darkMat);
      plinth.position.y = 0.17;
      plinth.castShadow = true;
      var trunkT = new THREE.Mesh(sharedGeo('totem_trunk', function () { return new THREE.CylinderGeometry(0.16, 0.28, 1.12, 7); }), totemBarkMat);
      trunkT.position.y = 0.84;
      trunkT.castShadow = true;
      var bud = new THREE.Mesh(sharedGeo('totem_bud', function () { return new THREE.OctahedronGeometry(0.32, 0); }), totemCoreMat);
      bud.position.y = 1.56;
      pulseMesh = bud;
      var leafGeo = sharedGeo('totem_leaf', function () { return new THREE.ConeGeometry(0.18, 0.56, 5); });
      for (var lf = 0; lf < 4; lf++) {
        var la = (lf / 4) * Math.PI * 2 + 0.4;
        var leaf = new THREE.Mesh(leafGeo, totemLeafMat);
        leaf.position.set(Math.cos(la) * 0.28, 1.26, Math.sin(la) * 0.28);
        leaf.rotation.z = -Math.cos(la) * 0.72;
        leaf.rotation.x = Math.sin(la) * 0.72;
        bodyGroup.add(leaf);
      }
      totemHalo = new THREE.Mesh(
        sharedGeo('totem_halo', function () { return new THREE.TorusGeometry(0.50, 0.045, 6, 16); }),
        sharedMat('totem_halo_mat', function () {
          return new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false });
        })
      );
      totemHalo.position.y = 1.56;
      totemHalo.rotation.x = Math.PI * 0.5;

      tetherMat = new THREE.MeshBasicMaterial({
        color: 0x4ade80,
        transparent: true,
        opacity: 0.56,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      tetherMesh = new THREE.Mesh(sharedGeo('totem_tether_beam', function () { return new THREE.CylinderGeometry(0.065, 0.065, 1.0, 6, 1, true); }), tetherMat);
      tetherMesh.visible = false;
      root.add(tetherMesh);

      bodyGroup.add(plinth, trunkT, bud, totemHalo);
    } else {
      // Mist Stalker: hunched assassin, layered ragged shoulder mantle + tattered cloak tail, deep hood shadow with crimson slit eyes,
      // and gleaming cold-steel curved twin claws!
      height = 1.68;
      var cloakMat = new THREE.MeshStandardMaterial({ color: 0x264d3b, roughness: 0.88, metalness: 0.06 });
      var steelClawMat = new THREE.MeshStandardMaterial({ color: 0xe2eef8, roughness: 0.20, metalness: 0.84, emissive: 0x334155, emissiveIntensity: 0.25 });
      flashMats.push(cloakMat, steelClawMat);

      var cloak = new THREE.Mesh(sharedGeo('ms_cloak', function () { return new THREE.ConeGeometry(0.46, 1.06, 7); }), cloakMat);
      cloak.position.set(0, 0.62, -0.04); cloak.rotation.x = 0.24; cloak.castShadow = true;
      // Layered tattered shoulder mantle + deep hood (batched into 1 InstancedMesh — saves 2 DrawCalls per Mist Stalker!)
      var mHoodInst = new THREE.InstancedMesh(sharedGeo('ms_hood', function () { return new THREE.ConeGeometry(0.38, 0.56, 6); }), darkMat, 2);
      shardDummy.position.set(0, 1.00, 0.02); shardDummy.rotation.set(0.22, 0, 0); shardDummy.scale.set(1.32, 0.76, 1.32); shardDummy.updateMatrix(); mHoodInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0, 1.26, 0.08); shardDummy.rotation.set(0.30, 0, 0); shardDummy.scale.set(0.95, 1.04, 0.95); shardDummy.updateMatrix(); mHoodInst.setMatrixAt(1, shardDummy.matrix);
      mHoodInst.instanceMatrix.needsUpdate = true;
      var mEyesInst = new THREE.InstancedMesh(sharedGeo('ms_eye', function () { return new THREE.BoxGeometry(0.085, 0.045, 0.04); }), glowMat, 2);
      shardDummy.position.set(0.075, 1.16, 0.28); shardDummy.rotation.set(0, 0, -0.18); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); mEyesInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.075, 1.16, 0.28); shardDummy.rotation.set(0, 0, 0.18); shardDummy.updateMatrix(); mEyesInst.setMatrixAt(1, shardDummy.matrix);
      mEyesInst.instanceMatrix.needsUpdate = true;

      var clawGeo = sharedGeo('ms_claw', function () { return new THREE.ConeGeometry(0.055, 0.52, 4); });
      armL = new THREE.Group(); armL.position.set(0.35, 0.92, 0.12);
      var cLInst = new THREE.InstancedMesh(clawGeo, steelClawMat, 2);
      shardDummy.position.set(0.03, -0.09, 0.26); shardDummy.rotation.set(Math.PI * 0.56, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); cLInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(-0.04, -0.11, 0.22); shardDummy.rotation.set(Math.PI * 0.60, 0, 0); shardDummy.scale.set(0.85, 0.85, 0.85); shardDummy.updateMatrix(); cLInst.setMatrixAt(1, shardDummy.matrix);
      cLInst.instanceMatrix.needsUpdate = true;
      armL.add(cLInst);

      armR = new THREE.Group(); armR.position.set(-0.35, 0.92, 0.12);
      var cRInst = new THREE.InstancedMesh(clawGeo, steelClawMat, 2);
      shardDummy.position.set(-0.03, -0.09, 0.26); shardDummy.rotation.set(Math.PI * 0.56, 0, 0); shardDummy.scale.set(1, 1, 1); shardDummy.updateMatrix(); cRInst.setMatrixAt(0, shardDummy.matrix);
      shardDummy.position.set(0.04, -0.11, 0.22); shardDummy.rotation.set(Math.PI * 0.60, 0, 0); shardDummy.scale.set(0.85, 0.85, 0.85); shardDummy.updateMatrix(); cRInst.setMatrixAt(1, shardDummy.matrix);
      cRInst.instanceMatrix.needsUpdate = true;
      armR.add(cRInst);

      bodyGroup.add(cloak, mHoodInst, mEyesInst, armL, armR);
    }

    var stunRing = new THREE.Group();
    stunRing.position.y = height + 0.32;
    stunRing.visible = false;
    var stunGeo = sharedGeo('stunStar_' + (enemyDef.isBoss ? 'boss' : 'mob'), function () {
      return new THREE.OctahedronGeometry(enemyDef.isBoss ? 0.18 : 0.12, 0);
    });
    var stunMat = sharedMat('stunStar', function () { return new THREE.MeshBasicMaterial({ color: 0xffe066 }); });
    for (var s = 0; s < 4; s++) {
      var stA = (s / 4) * Math.PI * 2;
      var st = new THREE.Mesh(stunGeo, stunMat);
      st.position.set(Math.cos(stA) * (enemyDef.radius * 0.65), 0, Math.sin(stA) * (enemyDef.radius * 0.65));
      stunRing.add(st);
    }
    root.add(stunRing);

    var markCtrl = createSharedArcaneMarkGroup(THREE, tracker, height + 0.52, Math.max(0.55, (enemyDef.radius || 0.6) * 0.82));
    root.add(markCtrl.group);

    var statusCtrl = createSharedStatusVisualGroup(THREE, tracker, height, Math.max(0.62, enemyDef.radius || 0.65));
    root.add(statusCtrl.group);

    if (tracker) tracker.track(root);

    var hitFlash = 0;
    var clock = 0;
    var stunned = false;
    var frozen = false;
    var markCount = 0;

    function triggerHit() { hitFlash = 0.14; }
    function setStunned(isStunned) {
      stunned = !!isStunned;
      stunRing.visible = stunned;
      statusCtrl.state.stunned = stunned;
    }
    function setFrozen(isFrozen) { frozen = !!isFrozen; }
    function setArcaneMarks(count) { markCount = count | 0; }
    function setStatuses(st) {
      var s = st || {};
      statusCtrl.state.burning = !!s.burning;
      statusCtrl.state.poisoned = !!s.poisoned;
      statusCtrl.state.shocked = !!s.shocked;
      if (s.stunned !== undefined) setStunned(!!s.stunned);
    }
    function getStatusVisualState() {
      return {
        burning: statusCtrl.burnGroup.visible,
        poisoned: statusCtrl.poisonGroup.visible,
        shocked: statusCtrl.shockGroup.visible,
        stunned: stunRing.visible && statusCtrl.crackGroup.visible
      };
    }

    function setTetherTarget(worldX, worldY, worldZ) {
      if (!tetherMesh) return;
      if (worldX === null || worldX === undefined) {
        tetherMesh.visible = false;
        tetherDist = 0;
        return;
      }
      var originY = (defId === 'furnace_core') ? 2.95 : (defId === 'void_crystal' ? 2.45 : 1.56);
      var targetY = (worldY !== undefined && worldY !== null) ? worldY : (defId === 'furnace_core' ? 2.26 : (defId === 'void_crystal' ? 2.74 : 1.75));
      var dx = worldX - root.position.x;
      var dy = targetY - (root.position.y + originY);
      var dz = worldZ - root.position.z;
      var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < 0.25) {
        tetherMesh.visible = false;
        tetherDist = 0;
        return;
      }
      tetherDist = dist;
      tetherMesh.visible = true;
      // Compute direction in root-local coordinates (accounting for root.rotation.y)
      var cosR = Math.cos(-root.rotation.y);
      var sinR = Math.sin(-root.rotation.y);
      var lx = dx * cosR - dz * sinR;
      var lz = dx * sinR + dz * cosR;
      _tetherDir.set(lx, dy, lz).normalize();
      if (tetherGroup) {
        // 4-Layer Plasma Overload Conduit Beam (anchored at pylon spire tip y=2.95, extending dist along local +Y)
        tetherGroup.position.set(0, originY, 0);
        tetherGroup.quaternion.setFromUnitVectors(_upAxis, _tetherDir);
        var sheathPulse = 1.0 + Math.sin(clock * 14.0) * 0.22;
        if (tetherCoreMesh) {
          tetherCoreMesh.scale.set(1, dist, 1);
          tetherCoreMesh.position.y = dist * 0.5;
        }
        if (tetherSheathMesh) {
          tetherSheathMesh.scale.set(sheathPulse, dist, sheathPulse);
          tetherSheathMesh.position.y = dist * 0.5;
        }
        if (tetherSheathMat) tetherSheathMat.opacity = 0.44 + 0.22 * Math.sin(clock * 12.0);
        if (tetherMat) tetherMat.opacity = 0.90 + 0.08 * Math.sin(clock * 18.0);
        if (tetherRingsInst) {
          for (var ri = 0; ri < 4; ri++) {
            var u = ((clock * 1.55 + ri * 0.25) % 1 + 1) % 1;
            var rScl = 0.72 + Math.sin(u * Math.PI) * 0.48;
            shardDummy.position.set(0, u * dist, 0);
            shardDummy.rotation.set(Math.PI * 0.5, 0, clock * 3.0 + ri);
            shardDummy.scale.set(rScl, rScl, rScl);
            shardDummy.updateMatrix();
            tetherRingsInst.setMatrixAt(ri, shardDummy.matrix);
          }
          tetherRingsInst.instanceMatrix.needsUpdate = true;
        }
        if (tetherEmitOrb) {
          var eS = 0.92 + Math.sin(clock * 15.0) * 0.16;
          tetherEmitOrb.position.set(0, 0.02, 0);
          tetherEmitOrb.scale.set(eS, eS, eS);
        }
        if (tetherAbsorbOrb) {
          var aS = 1.15 + Math.cos(clock * 16.0) * 0.20;
          tetherAbsorbOrb.position.set(0, dist, 0);
          tetherAbsorbOrb.scale.set(aS, aS, aS);
        }
      } else {
        tetherMesh.position.set(lx * 0.5, originY + dy * 0.5, lz * 0.5);
        tetherMesh.scale.set(1, dist, 1);
        tetherMesh.quaternion.setFromUnitVectors(_upAxis, _tetherDir);
        if (tetherMat) tetherMat.opacity = 0.42 + 0.24 * Math.sin(clock * 8.0);
      }
    }

    function triggerRecoil() { cannonRecoil = 1.0; }

    function setWeaponPhase(ph) {
      var nextPh = (ph >= 2) ? 2 : 1;
      overseerPhase = nextPh;
      if (defId === 'furnace_overseer') {
        if (overseerP1Group) overseerP1Group.visible = (nextPh === 1);
        if (overseerP2Group) overseerP2Group.visible = (nextPh === 2);
        if (flailTrailMesh && nextPh === 2) flailTrailMesh.visible = false;
        rigMeta.activeWeaponKey = (nextPh === 2) ? 'twohand_warhammer' : 'chain_mega_flail';
      } else if (defId === 'astral_arbiter') {
        if (overseerP1Group) overseerP1Group.visible = (nextPh === 1);
        if (arbiterP2BladeL) arbiterP2BladeL.visible = (nextPh === 2);
        if (arbiterP2BladeR) arbiterP2BladeR.visible = (nextPh === 2);
        if (arbiterWingsGrp) arbiterWingsGrp.visible = (nextPh === 2);
        rigMeta.wingsDeployed = (nextPh === 2);
        rigMeta.activeWeaponKey = (nextPh === 2) ? 'dual_void_greatswords' : 'astral_war_halberd';
      }
    }

    function getWeaponPhase() { return overseerPhase; }

    function setBossPhase(ph) {
      var nextPh = (ph >= 2) ? 2 : 1;
      bossPhase = nextPh;
      if (defId === 'molten_colossus') {
        var isP2 = (nextPh === 2);
        if (armL) armL.visible = !isP2;
        if (armR) armR.visible = !isP2;
        if (colossusP2Pivot) colossusP2Pivot.visible = isP2;
        if (overheatSparksInst) {
          var hostHead = isP2 ? colossusP2HeadGrp : colossusP1HeadGrp;
          if (hostHead && overheatSparksInst.parent !== hostHead) hostHead.add(overheatSparksInst);
        }
        rigMeta.bossPhase = nextPh;
        rigMeta.leftCannonVisible = !isP2;
        rigMeta.hasColossal2HHammer = isP2;
      } else if (defId === 'void_weaver') {
        var isP2V = (nextPh === 2);
        if (weaverP1StaffGrp) weaverP1StaffGrp.visible = !isP2V;
        if (weaverP2ScytheGrp) {
          weaverP2ScytheGrp.left.visible = isP2V;
          weaverP2ScytheGrp.right.visible = isP2V;
        }
        if (weaverHaloGrp) weaverHaloGrp.visible = isP2V;
        rigMeta.bossPhase = nextPh;
        rigMeta.hasAstralStaff = !isP2V;
        rigMeta.hasDualVoidScythes = isP2V;
        rigMeta.hasAstralHalo = isP2V;
        rigMeta.weaponKey = isP2V ? 'dual_void_scythes' : 'astral_fate_staff';
      }
    }

    function getBossPhase() { return bossPhase; }

    function updateWeaverPlasmaFX() {
      if (!weaverLaserState.active || weaverLaserState.isWarn) {
        if (weaverLaserRingsInst) weaverLaserRingsInst.visible = false;
        if (weaverLaserSparksInst) weaverLaserSparksInst.visible = false;
        return;
      }
      var cnt = weaverLaserState.count;
      var baseA = weaverLaserState.baseA;
      var ovScl = weaverLaserState.overloaded ? 1.24 : 1.0;
      if (weaverLaserRingsInst) {
        weaverLaserRingsInst.visible = true;
        var rIdx = 0;
        for (var bi = 0; bi < 3; bi++) {
          var bLen = weaverLaserState.lengths[bi] || 13.0;
          var bAng = baseA + (bi / Math.max(1, cnt)) * Math.PI * 2;
          var sX = Math.sin(bAng);
          var cZ = Math.cos(bAng);
          for (var ri = 0; ri < 4; ri++) {
            if (bi >= cnt) {
              shardDummy.position.set(0, -100, 0);
              shardDummy.scale.set(0.001, 0.001, 0.001);
              shardDummy.updateMatrix();
              weaverLaserRingsInst.setMatrixAt(rIdx++, shardDummy.matrix);
              continue;
            }
            var u = ((clock * 1.45 + ri * 0.25 + bi * 0.11) % 1 + 1) % 1;
            var d = Math.max(0.45, u * bLen);
            var rPulse = (0.82 + Math.sin(u * Math.PI) * 0.42) * ovScl;
            shardDummy.position.set(sX * d, 0, cZ * d);
            shardDummy.rotation.set(0, bAng, clock * 4.5 + ri * 1.2);
            shardDummy.scale.set(rPulse, rPulse, rPulse);
            shardDummy.updateMatrix();
            weaverLaserRingsInst.setMatrixAt(rIdx++, shardDummy.matrix);
          }
        }
        weaverLaserRingsInst.instanceMatrix.needsUpdate = true;
      }
      if (weaverLaserSparksInst) {
        weaverLaserSparksInst.visible = true;
        var spIdx = 0;
        for (var sbi = 0; sbi < 3; sbi++) {
          var sLen = weaverLaserState.lengths[sbi] || 13.0;
          var sAng = baseA + (sbi / Math.max(1, cnt)) * Math.PI * 2;
          var ex = Math.sin(sAng) * sLen;
          var ez = Math.cos(sAng) * sLen;
          for (var ski = 0; ski < 4; ski++) {
            if (sbi >= cnt) {
              shardDummy.position.set(0, -100, 0);
              shardDummy.scale.set(0.001, 0.001, 0.001);
              shardDummy.updateMatrix();
              weaverLaserSparksInst.setMatrixAt(spIdx++, shardDummy.matrix);
              continue;
            }
            var spAng = clock * 7.5 + ski * 1.5708 + sbi * 0.8;
            var spLen = (0.75 + Math.sin(clock * 19.0 + ski * 2.1 + sbi) * 0.32) * ovScl;
            shardDummy.position.set(ex + Math.cos(spAng) * 0.16, Math.sin(spAng) * 0.16, ez + Math.sin(spAng + 0.7) * 0.16);
            shardDummy.rotation.set(spAng * 0.7, sAng + Math.PI + (ski - 1.5) * 0.45, spAng);
            shardDummy.scale.set(1.0, spLen, 1.0);
            shardDummy.updateMatrix();
            weaverLaserSparksInst.setMatrixAt(spIdx++, shardDummy.matrix);
          }
        }
        weaverLaserSparksInst.instanceMatrix.needsUpdate = true;
      }
    }

    function setLaserState(active, baseAngle, beamCount, lengthsArr, overloaded, isWarn) {
      if (!weaverLaserGrp || !weaverLaserBeams.length) return;
      weaverLaserGrp.visible = !!active;
      weaverLaserState.active = !!active;
      if (!active) {
        for (var i0 = 0; i0 < weaverLaserBeams.length; i0++) weaverLaserBeams[i0].grp.visible = false;
        if (weaverLaserRingsInst) weaverLaserRingsInst.visible = false;
        if (weaverLaserSparksInst) weaverLaserSparksInst.visible = false;
        return;
      }
      var count = Math.max(1, Math.min(3, beamCount | 0));
      var baseA = (baseAngle || 0) - root.rotation.y;
      weaverLaserState.count = count;
      weaverLaserState.baseA = baseA;
      weaverLaserState.overloaded = !!overloaded;
      weaverLaserState.isWarn = !!isWarn;
      var pulse = 1.0 + Math.sin(clock * 18.0) * 0.14;
      var wScale = isWarn ? 0.55 : (overloaded ? 1.25 : 1.0);
      var shScale = (isWarn ? 0.48 : (overloaded ? 1.32 : 1.0)) * pulse;
      for (var i = 0; i < weaverLaserBeams.length; i++) {
        var b = weaverLaserBeams[i];
        if (i >= count) {
          b.grp.visible = false;
          continue;
        }
        b.grp.visible = true;
        var ang = baseA + (i / count) * Math.PI * 2;
        var len = (lengthsArr && lengthsArr[i] !== undefined) ? Math.max(0.4, lengthsArr[i]) : 13.0;
        weaverLaserState.lengths[i] = len;
        b.grp.rotation.y = ang;
        b.core.scale.set(wScale, wScale, len);
        b.sheath.scale.set(shScale, shScale, len);
        b.impact.visible = !isWarn;
        b.impact.position.set(0, 0, len);
        b.coreMat.opacity = isWarn ? 0.46 : 0.96;
        b.sheathMat.opacity = isWarn ? 0.30 : 0.64;
        b.coreMat.color.setHex(isWarn ? 0xfde68a : (overloaded ? 0xf8fafc : 0xe8f2ff));
        b.sheathMat.color.setHex(isWarn ? 0x818cf8 : (overloaded ? 0xa855f7 : 0x5b6cff));
      }
      if (weaverLaserRingsInst && weaverLaserRingsInst.material) {
        weaverLaserRingsInst.material.color.setHex(overloaded ? 0xd8b4fe : 0x67e8f9);
      }
      if (weaverLaserSparksInst && weaverLaserSparksInst.material) {
        weaverLaserSparksInst.material.color.setHex(overloaded ? 0xe879f9 : 0x93c5fd);
      }
      updateWeaverPlasmaFX();
    }

    function setGravityVortexVisible(vis) {
      if (weaverGravityMesh) weaverGravityMesh.visible = !!vis;
    }

    function setOverheat(on) {
      hammerOverheated = !!on;
      if (defId === 'molten_colossus') {
        rigMeta.hammerOverheated = hammerOverheated;
        if (overheatSparksInst) overheatSparksInst.visible = hammerOverheated;
        if (hammerGlowMat) {
          if (hammerOverheated) {
            hammerGlowMat.color.setHex(0xff8c1a);
            hammerGlowMat.emissive.setHex(0xff3d00);
            hammerGlowMat.emissiveIntensity = 2.05;
          } else {
            hammerGlowMat.color.setHex(0xd9480f);
            hammerGlowMat.emissive.setHex(0xc2410c);
            hammerGlowMat.emissiveIntensity = 1.15;
          }
        }
      } else if (defId === 'void_weaver') {
        rigMeta.voidOverloaded = hammerOverheated;
        if (overheatSparksInst) overheatSparksInst.visible = hammerOverheated;
        if (weaverScytheMat) {
          if (hammerOverheated) {
            weaverScytheMat.color.setHex(0xffffff);
            weaverScytheMat.emissive.setHex(0xe879f9);
            weaverScytheMat.emissiveIntensity = 2.25;
          } else {
            weaverScytheMat.color.setHex(0xe9d5ff);
            weaverScytheMat.emissive.setHex(0x9333ea);
            weaverScytheMat.emissiveIntensity = 1.40;
          }
        }
      }
    }

    function getHammerStrikeAlignment() {
      var oM = (defId === 'molten_colossus' && bossPhase === 2) ? p2StrikeOriginMarker : strikeOriginMarker;
      var fM = (defId === 'molten_colossus' && bossPhase === 2) ? p2StrikeFaceMarker : strikeFaceMarker;
      var hM = (defId === 'molten_colossus' && bossPhase === 2) ? p2HandleTipMarker : handleTipMarker;
      if (!oM || !fM || !hM) return null;
      root.updateMatrixWorld(true);
      var oW = new THREE.Vector3();
      var fW = new THREE.Vector3();
      var hW = new THREE.Vector3();
      oM.getWorldPosition(oW);
      fM.getWorldPosition(fW);
      hM.getWorldPosition(hW);
      var strikeDir = fW.sub(oW).normalize();
      var handleDir = hW.sub(oW).normalize();
      var perpDot = NS.utils.clamp(strikeDir.dot(handleDir), -1, 1);
      var perpDeg = Math.acos(perpDot) * (180 / Math.PI);
      var perpErrDeg = Math.abs(90 - perpDeg);
      // Compare strikeDir against root's vertical slam plane (world -Y when arm is horizontal, perpendicular to rootRight)
      var rootRight = new THREE.Vector3(Math.cos(root.rotation.y), 0, -Math.sin(root.rotation.y));
      var lateralLeak = Math.abs(NS.utils.clamp(strikeDir.dot(rootRight), -1, 1));
      var planeErrDeg = Math.asin(lateralLeak) * (180 / Math.PI);
      var downDot = NS.utils.clamp(strikeDir.dot(new THREE.Vector3(0, -1, 0)), -1, 1);
      var downAngleDeg = Math.acos(downDot) * (180 / Math.PI);
      return {
        defId: defId,
        phase: defId === 'molten_colossus' ? bossPhase : overseerPhase,
        perpErrDeg: Number(perpErrDeg.toFixed(2)),
        angleErrDeg: Number(planeErrDeg.toFixed(2)),
        downAngleDeg: Number(downAngleDeg.toFixed(2)),
        strikeDir: [Number(strikeDir.x.toFixed(3)), Number(strikeDir.y.toFixed(3)), Number(strikeDir.z.toFixed(3))],
        handleDir: [Number(handleDir.x.toFixed(3)), Number(handleDir.y.toFixed(3)), Number(handleDir.z.toFixed(3))],
        isAligned: perpErrDeg <= 5 && planeErrDeg <= 5
      };
    }

    function getBulwarkAxeAlignment() {
      if (!axeFistMarker || !axeGripMarker || !axeHeadOriginMarker || !axeBladeEdgeMarker) return null;
      root.updateMatrixWorld(true);
      var fW = new THREE.Vector3();
      var gW = new THREE.Vector3();
      var oW = new THREE.Vector3();
      var eW = new THREE.Vector3();
      axeFistMarker.getWorldPosition(fW);
      axeGripMarker.getWorldPosition(gW);
      axeHeadOriginMarker.getWorldPosition(oW);
      axeBladeEdgeMarker.getWorldPosition(eW);
      var gripOffsetDist = fW.distanceTo(gW);
      var bladeDir = eW.sub(oW);
      var bladeFlat = new THREE.Vector3(bladeDir.x, 0, bladeDir.z).normalize();
      var rootFwd = new THREE.Vector3(Math.sin(root.rotation.y), 0, Math.cos(root.rotation.y)).normalize();
      var fwdDot = NS.utils.clamp(bladeFlat.dot(rootFwd), -1, 1);
      var angleErrDeg = Math.acos(fwdDot) * (180 / Math.PI);
      return {
        weaponKey: (rigMeta && rigMeta.weaponKey) || 'bulwark_forge_axe',
        gripOffsetDist: Number(gripOffsetDist.toFixed(4)),
        angleErrDeg: Number(angleErrDeg.toFixed(2)),
        bladeForwardDot: Number(fwdDot.toFixed(3)),
        isAligned: gripOffsetDist <= 0.05 && angleErrDeg <= 5
      };
    }

    function setHpRatio(frac) {
      pylonHpFrac = NS.utils.clamp(frac === undefined ? 1 : frac, 0, 1);
    }

    function updateFlailChainGeometry(isWhirl) {
      if (!flailChainInst || !flailMeteorGrp) return;
      var links = 9;
      var reach = isWhirl ? 2.15 : 1.52;
      var sag = isWhirl ? 0.04 : 0.62;
      var endY = isWhirl ? 0.0 : -0.44;
      var prevX = 0, prevY = 0, prevZ = 0.04;
      for (var cl = 0; cl < links; cl++) {
        var t = (cl + 0.5) / links;
        var tNext = (cl + 1.0) / links;
        var yC = endY * t - Math.sin(t * Math.PI) * sag;
        var zC = reach * t;
        var yN = endY * tNext - Math.sin(tNext * Math.PI) * sag;
        var zN = reach * tNext;
        _tetherDir.set(0, yN - prevY, zN - prevZ).normalize();
        _quatTmp.setFromUnitVectors(_upAxis, _tetherDir);
        _quatRoll.setFromAxisAngle(_upAxis, (cl % 2 === 0) ? 0 : Math.PI * 0.5);
        shardDummy.position.set(0, yC, zC);
        shardDummy.quaternion.copy(_quatTmp).multiply(_quatRoll);
        shardDummy.scale.set(0.62, 1.38, 0.72);
        shardDummy.updateMatrix();
        flailChainInst.setMatrixAt(cl, shardDummy.matrix);
        prevY = yN;
        prevZ = zN;
      }
      flailChainInst.instanceMatrix.needsUpdate = true;
      flailMeteorGrp.position.set(0, endY, reach + 0.42);
      flailMeteorGrp.rotation.x = isWhirl ? (clock * 8.0) : (Math.sin(clock * 3.0) * 0.14);
      flailMeteorGrp.rotation.y = isWhirl ? (clock * 4.5) : 0;
    }

    function update(dt, stateName) {
      clock += dt;
      if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - dt);
      if (cannonRecoil > 0) cannonRecoil = Math.max(0, cannonRecoil - dt * 3.4);

      // Phase 4A.3 Molten Colossus Overheat incandescent pulse & orbiting/dripping ember sparks
      if (arcanistRing) {
        arcanistRing.rotation.z += dt * (defId === 'astral_arbiter' ? 0.55 : 1.4);
      }
      if (arcanistCrystalsInst && arcanistCrysRimsInst) {
        for (var aci2 = 0; aci2 < 3; aci2++) {
          var acAng = clock * 1.85 + (aci2 / 3) * Math.PI * 2;
          var acX = Math.cos(acAng) * 0.86;
          var acY = 1.44 + Math.sin(clock * 3.0 + aci2) * 0.14;
          var acZ = Math.sin(acAng) * 0.86;
          shardDummy.position.set(acX, acY, acZ);
          shardDummy.rotation.set(0, -acAng + clock * 1.4, 0);
          shardDummy.scale.set(0.75, 1.55, 0.75);
          shardDummy.updateMatrix();
          arcanistCrystalsInst.setMatrixAt(aci2, shardDummy.matrix);
          shardDummy.rotation.set(Math.PI * 0.5, 0, acAng);
          shardDummy.scale.set(1, 1, 1);
          shardDummy.updateMatrix();
          arcanistCrysRimsInst.setMatrixAt(aci2, shardDummy.matrix);
        }
        arcanistCrystalsInst.instanceMatrix.needsUpdate = true;
        arcanistCrysRimsInst.instanceMatrix.needsUpdate = true;
      }
      if (rgPlatesGrp) {
        rgPlatesGrp.rotation.y += dt * 0.72;
        rgPlatesGrp.position.y = 1.38 + Math.sin(clock * 2.8) * 0.10;
      }
      if (vsMistInst) {
        for (var mfi2 = 0; mfi2 < 3; mfi2++) {
          var mAng2 = (mfi2 - 1) * 0.44;
          shardDummy.position.set(Math.sin(mAng2) * 0.16, 1.32, -0.14 - Math.abs(mfi2 - 1) * 0.04);
          shardDummy.rotation.set(0.36 + Math.sin(clock * 5.6 + mfi2 * 1.4) * 0.14, mAng2, (mfi2 - 1) * -0.12 + Math.cos(clock * 4.2 + mfi2) * 0.08);
          shardDummy.scale.set(1.05 - Math.abs(mfi2 - 1) * 0.12, 1.06 - Math.abs(mfi2 - 1) * 0.10, 1);
          shardDummy.updateMatrix();
          vsMistInst.setMatrixAt(mfi2, shardDummy.matrix);
        }
        vsMistInst.instanceMatrix.needsUpdate = true;
      }
      if (arbiterWingsGrp && arbiterWingsGrp.visible) {
        var isWingWind = (stateName === 'ARBITER_WING_WINDUP');
        var isWingFire = (stateName === 'ARBITER_WING_FIRE');
        var isXWind = (stateName === 'ARBITER_XSLASH_WINDUP');
        var isXStrike = (stateName === 'ARBITER_XSLASH_STRIKE');
        var targetSpread = isWingWind ? 1.65 : (isWingFire ? 1.32 : (isXWind ? 1.24 : (1.0 + Math.sin(clock * 3.8) * 0.06)));
        rigMeta.wingSpreadFactor = targetSpread;
        if (arbiterWingMat) {
          var isGoldGlow = isWingWind || isWingFire || isXWind || isXStrike;
          arbiterWingMat.color.setHex(isWingWind ? 0xfde047 : (isGoldGlow ? 0xf5d0fe : 0xa855f7));
          arbiterWingMat.emissive.setHex(isWingWind ? 0xf59e0b : (isGoldGlow ? 0xc084fc : 0x7e22ce));
          arbiterWingMat.emissiveIntensity = isWingWind ? 2.25 : (isGoldGlow ? 1.85 : 1.35);
        }
        for (var awi = 0; awi < arbiterWingPivots.length; awi++) {
          var wp = arbiterWingPivots[awi];
          var flapZ = Math.sin(clock * 4.2 + wp.idx * 0.6) * 0.06;
          var extraZ = isWingWind ? (wp.side * 0.34) : (isXWind ? (wp.side * 0.16) : 0);
          var extraY = isWingWind ? (wp.side * 0.24) : (isWingFire ? (wp.side * 0.58) : (isXWind ? (wp.side * -0.42) : 0));
          wp.pivot.rotation.z = wp.baseZ * (isWingWind ? 1.35 : 1.0) + extraZ + flapZ;
          wp.pivot.rotation.y = wp.baseY + extraY;
          if (wp.tip) {
            var tipS = isWingWind ? (1.55 + Math.sin(clock * 22) * 0.25) : 1.0;
            wp.tip.scale.set(tipS, tipS, tipS);
          }
        }
      }
      if (weaverHaloGrp && weaverHaloGrp.visible) {
        weaverHaloGrp.rotation.z += dt * (hammerOverheated ? 1.85 : 0.95);
      }
      if (vwRobePanelsInst && vwRobeTrimsInst && vwRobeRunesInst) {
        for (var rpu = 0; rpu < 8; rpu++) {
          var rAngU = (rpu / 8) * Math.PI * 2 + 0.18;
          var isOuterU = (rpu % 2 === 0);
          var pRadU = isOuterU ? 0.62 : 0.53;
          var swayU = Math.sin(clock * 2.4 + rpu * 0.7854) * 0.055;
          var pTiltU = (isOuterU ? -0.24 : -0.15) - swayU;
          shardDummy.position.set(Math.sin(rAngU) * pRadU, 2.24 + Math.cos(clock * 2.2 + rpu) * 0.03, Math.cos(rAngU) * pRadU);
          shardDummy.rotation.set(0, rAngU, 0);
          shardDummy.rotateX(pTiltU);
          shardDummy.scale.set(isOuterU ? 1.06 : 0.94, isOuterU ? 1.04 : 0.96, 1);
          shardDummy.updateMatrix();
          vwRobePanelsInst.setMatrixAt(rpu, shardDummy.matrix);
          vwRobeTrimsInst.setMatrixAt(rpu, shardDummy.matrix);
          vwRobeRunesInst.setMatrixAt(rpu, shardDummy.matrix);
        }
        vwRobePanelsInst.instanceMatrix.needsUpdate = true;
        vwRobeTrimsInst.instanceMatrix.needsUpdate = true;
        vwRobeRunesInst.instanceMatrix.needsUpdate = true;
      }
      if (weaverLaserState.active) {
        updateWeaverPlasmaFX();
      }
      if (weaverGravityMesh && weaverGravityMesh.visible) {
        if (weaverBhDisk) weaverBhDisk.rotation.z -= dt * 3.8;
        if (weaverBhDustInst) {
          for (var dbi = 0; dbi < 16; dbi++) {
            var da = clock * 2.6 + (dbi / 16) * Math.PI * 2;
            var dr = 1.32 + (dbi % 4) * 0.19;
            shardDummy.position.set(Math.cos(da) * dr, Math.sin(da) * dr, Math.sin(clock * 4 + dbi) * 0.08);
            shardDummy.rotation.set(clock * 3, da, 0);
            shardDummy.scale.set(1, 1, 1);
            shardDummy.updateMatrix();
            weaverBhDustInst.setMatrixAt(dbi, shardDummy.matrix);
          }
          weaverBhDustInst.instanceMatrix.needsUpdate = true;
        }
        for (var bri3 = 0; bri3 < weaverBhRipples.length; bri3++) {
          var brO = weaverBhRipples[bri3];
          var bCyc = ((clock * 0.78 + brO.phase) % 1.0);
          var bRad = 9.4 - bCyc * 7.6; // smooth inward collapse from 9.4m -> 1.8m!
          brO.mesh.scale.set(bRad, bRad, 1);
          brO.mat.opacity = Math.sin(bCyc * Math.PI) * 0.24;
        }
      }
      if (defId === 'void_weaver' && overheatSparksInst && overheatSparksInst.visible) {
        for (var vsi = 0; vsi < 8; vsi++) {
          var vaO = clock * 2.8 + vsi * 0.7854;
          shardDummy.position.set(Math.cos(vaO) * 1.65, 2.35 + Math.sin(clock * 4 + vsi) * 0.75, Math.sin(vaO) * 1.65);
          shardDummy.rotation.set(clock * 4 + vsi, clock * 3, vsi);
          shardDummy.scale.set(1, 1, 1);
          shardDummy.updateMatrix();
          overheatSparksInst.setMatrixAt(vsi, shardDummy.matrix);
        }
        overheatSparksInst.instanceMatrix.needsUpdate = true;
      }
      if (defId === 'molten_colossus' && hammerGlowMat) {
        if (hammerOverheated) {
          hammerGlowMat.emissiveIntensity = 1.95 + Math.sin(clock * 14.0) * 0.35;
        } else {
          hammerGlowMat.emissiveIntensity = 1.10 + Math.sin(clock * 5.0) * 0.16;
        }
        if (overheatSparksInst && overheatSparksInst.visible) {
          var sparkRad = (bossPhase === 2) ? 0.92 : 0.72;
          var sparkHalfH = (bossPhase === 2) ? 1.38 : 1.04;
          for (var osi = 0; osi < 8; osi++) {
            var oa = clock * 3.4 + osi * 0.7854;
            var dropU = ((clock * 1.35 + osi * 0.125) % 1 + 1) % 1;
            var sy = sparkHalfH - dropU * (sparkHalfH * 2.2);
            var sr = sparkRad * (0.85 + Math.sin(clock * 6 + osi) * 0.22);
            var sScale = (1.0 - dropU * 0.55) * (0.85 + (osi % 2) * 0.35);
            shardDummy.position.set(Math.cos(oa) * sr, sy, Math.sin(oa) * sr);
            shardDummy.rotation.set(clock * 5 + osi, clock * 4, osi);
            shardDummy.scale.set(sScale, sScale, sScale);
            shardDummy.updateMatrix();
            overheatSparksInst.setMatrixAt(osi, shardDummy.matrix);
          }
          overheatSparksInst.instanceMatrix.needsUpdate = true;
        }
      }

      // Phase 4A.3 Sleek High-Voltage Plasma Pylon spinning coils, crackling plasma arcs & low-HP tilt wobble!
      if (defId === 'furnace_core') {
        if (pylonCoilUpper) pylonCoilUpper.rotation.z += dt * 4.8;
        if (pylonCoilLower) pylonCoilLower.rotation.z -= dt * 5.2;
        for (var pai = 0; pai < pylonArcs.length; pai++) {
          var arc = pylonArcs[pai];
          var aa = clock * 6.5 + pai * 2.094;
          arc.position.set(Math.cos(aa) * 0.48, 1.54 + Math.sin(clock * 14 + pai) * 0.16, Math.sin(aa) * 0.48);
          arc.rotation.z = Math.sin(clock * 22 + pai) * 0.45;
          arc.visible = (Math.sin(clock * 32 + pai * 3.1) > -0.35);
        }
        if (pylonHpFrac < 0.65) {
          var dmgWob = (0.65 - pylonHpFrac) * 0.34;
          bodyGroup.rotation.z = Math.sin(clock * 24) * dmgWob + 0.08;
        } else {
          bodyGroup.rotation.z = 0;
        }
      }

      // Phase 4B.5 Ancient Treant pulsing emerald-gold rune veins & gently swaying luminous spirit vines!
      if (treantRuneMat && hitFlash <= 0 && !frozen) {
        var trWave = 0.5 + 0.5 * Math.sin(clock * 3.2);
        treantRuneMat.emissive.setHex(trWave > 0.62 ? 0x84cc16 : 0x22c55e);
        treantRuneMat.emissiveIntensity = 0.78 + trWave * 0.46;
      }
      if (treantVinesInst && treantVineAnchors.length > 0) {
        for (var tvi2 = 0; tvi2 < treantVineAnchors.length; tvi2++) {
          var tva2 = treantVineAnchors[tvi2];
          var sway = Math.sin(clock * 2.2 + tva2.ph) * 0.14;
          shardDummy.position.set(tva2.x + sway * 0.18, tva2.y - tva2.len * 0.5, tva2.z + Math.cos(clock * 1.9 + tva2.ph) * 0.10);
          shardDummy.rotation.set(Math.cos(clock * 1.9 + tva2.ph) * 0.10, 0, sway);
          shardDummy.scale.set(1, tva2.len, 1);
          shardDummy.updateMatrix();
          treantVinesInst.setMatrixAt(tvi2, shardDummy.matrix);
        }
        treantVinesInst.instanceMatrix.needsUpdate = true;
      }

      // Phase 4B.5 Vine Archer Spirit (spore_archer): hovering emerald leaf sprouts + explicit bow raise, draw-charge glow & release recoil snap!
      if (vaLeavesInst) {
        for (var vl2 = 0; vl2 < 5; vl2++) {
          var vla2 = clock * 1.45 + (vl2 / 5) * Math.PI * 2;
          shardDummy.position.set(Math.cos(vla2) * 0.46, 1.46 + Math.sin(clock * 3.2 + vl2) * 0.12, Math.sin(vla2) * 0.46);
          shardDummy.rotation.set(0.4 + Math.sin(clock * 2.5 + vl2) * 0.25, vla2, 0.3);
          shardDummy.scale.set(0.48, 1.25, 0.26);
          shardDummy.updateMatrix();
          vaLeavesInst.setMatrixAt(vl2, shardDummy.matrix);
        }
        vaLeavesInst.instanceMatrix.needsUpdate = true;
      }
      if (vaBowGrp && vaStrTop && vaStrBot) {
        var targetDraw = (stateName === 'WINDUP') ? 1.0 : 0.0;
        vaDrawAmt = NS.utils.lerp(vaDrawAmt, targetDraw, Math.min(1, dt * (targetDraw > vaDrawAmt ? 5.2 : 12.0)));
        rigMeta.bowDrawCharge = Number(vaDrawAmt.toFixed(3));
        var pullV = vaDrawAmt * 0.24;
        var halfH = 0.43;
        var baseZ = -0.175;
        var midZ = baseZ - pullV * 0.5;
        var strLen = Math.sqrt(halfH * halfH + pullV * pullV);
        var tiltV = Math.atan2(pullV, halfH);
        vaStrTop.position.set(0, halfH * 0.5, midZ);
        vaStrTop.scale.set(1, strLen / halfH, 1);
        vaStrTop.rotation.x = tiltV;
        vaStrBot.position.set(0, -halfH * 0.5, midZ);
        vaStrBot.scale.set(1, strLen / halfH, 1);
        vaStrBot.rotation.x = -tiltV;
        if (vaArrowGrp) {
          vaArrowGrp.visible = vaDrawAmt > 0.08;
          vaArrowGrp.position.set(0, 0, baseZ - pullV);
          var arSc = 0.92 + vaDrawAmt * 0.34;
          vaArrowGrp.scale.set(arSc, arSc, 1.0 + vaDrawAmt * 0.14);
        }
        if (vaArrowMat) {
          vaArrowMat.emissiveIntensity = 1.0 + vaDrawAmt * 1.15;
        }
        vaBowGrp.position.set(0, 0, 0.44 - cannonRecoil * 0.12);
      }

      // Phase 4A.2 Mortar Barrel & Colossus Left Pincer Cannon Recoil + Bright Silver Jaw Spread!
      if (mortarBarrelGrp) {
        if (defId === 'obsidian_mortar') {
          mortarBarrelGrp.position.set(0, 1.38 - cannonRecoil * 0.24, -0.06 - cannonRecoil * 0.16);
          mortarBarrelGrp.rotation.x = 0.52 - cannonRecoil * 0.22;
        } else if (defId === 'molten_colossus' && bossPhase === 1) {
          mortarBarrelGrp.position.set(0, -1.34, 0.88 - cannonRecoil * 0.36);
          var jawSpread = 0.16 + cannonRecoil * 0.40 + (stateName === 'WINDUP' ? 0.24 : 0);
          if (colJawL) colJawL.rotation.y = jawSpread;
          if (colJawR) colJawR.rotation.y = -jawSpread;
        }
      }

      // Phase 4A.2 Magma Bomber batched jagged obsidian shards split outward during 1.3s detonation windup!
      if (bomberShardsInst && bomberShards.length > 0) {
        var splitOut = (stateName === 'WINDUP') ? (0.14 + Math.abs(Math.sin(clock * 18)) * 0.14) : 0;
        for (var bsi = 0; bsi < bomberShards.length; bsi++) {
          var ud = bomberShards[bsi];
          shardDummy.position.set(ud.dirX * (0.34 + splitOut), ud.baseY + ud.dirY * splitOut, ud.dirZ * (0.34 + splitOut));
          shardDummy.rotation.set(ud.rx, 0, ud.rz);
          shardDummy.scale.set(1, 1, 1);
          shardDummy.updateMatrix();
          bomberShardsInst.setMatrixAt(bsi, shardDummy.matrix);
        }
        bomberShardsInst.instanceMatrix.needsUpdate = true;
      }

      var isBomberWindup = arch === 'bomber' && stateName === 'WINDUP';
      var isPhaseTrans = stateName === 'PHASE_TRANSITION';
      var hitDecay = hitFlash > 0 ? NS.utils.clamp(hitFlash / 0.14, 0, 1) : 0;
      for (var i = 0; i < flashMats.length; i++) {
        var m = flashMats[i];
        if (isPhaseTrans) {
          m.emissive.setHex(0xff5500);
          m.emissiveIntensity = 0.55 + Math.abs(Math.sin(clock * 18)) * 0.65;
        } else if (hitFlash > 0) {
          if (m === glowMat) {
            m.emissive.setHex(0xffb76b);
            m.emissiveIntensity = 0.85 + hitDecay * 0.35;
          } else {
            m.emissive.setHex(arch === 'boss' ? 0xc83e1d : 0xd94626);
            m.emissiveIntensity = (arch === 'boss' ? 0.34 : 0.44) * hitDecay;
          }
        } else if (frozen) {
          m.emissive.setHex(0x38bdf8);
          m.emissiveIntensity = 0.55;
        } else if (isBomberWindup) {
          m.emissive.setHex(0xff1744);
          m.emissiveIntensity = 0.45 + Math.abs(Math.sin(clock * 26)) * 0.75;
        } else if (m === glowMat) {
          m.emissive.setHex(glowHex);
          m.emissiveIntensity = 0.65 + Math.sin(clock * 5) * 0.25;
        } else {
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
        }
      }

      if (pulseMesh) {
        var ps = 1.0 + Math.sin(clock * (isPhaseTrans ? 24 : (isBomberWindup ? 28 : (stateName === 'CHANNELING' ? 18 : 5.5)))) * (isPhaseTrans ? 0.34 : (isBomberWindup ? 0.26 : (stateName === 'CHANNELING' ? 0.20 : 0.08)));
        pulseMesh.scale.set(ps, ps, ps);
      }
      if (totemHalo) {
        totemHalo.rotation.z += dt * 2.4;
      }

      // Reset Boss P2 colossal hammer wrist roll & default pose before branching
      bodyGroup.rotation.x = 0;
      if (colossusP2Pivot) {
        colossusP2Pivot.rotation.set(0, 0, 0);
      }
      if (colossusP2HeadGrp) {
        colossusP2HeadGrp.rotation.set(0, 0, 0);
      }
      if (overseerP2Group && defId !== 'astral_arbiter') {
        overseerP2Group.rotation.z = 0;
      }

      if (defId === 'astral_arbiter' && overseerPhase === 2 && (stateName === 'ARBITER_XSLASH_WINDUP' || stateName === 'ARBITER_XSLASH_STRIKE' || stateName === 'ARBITER_WING_WINDUP' || stateName === 'ARBITER_WING_FIRE')) {
        if (stateName === 'ARBITER_XSLASH_WINDUP') {
          // Dramatic outward coil: both arms draw wide apart, torso coils back!
          bodyGroup.position.y = 0.22;
          bodyGroup.rotation.x = -0.14;
          bodyGroup.scale.set(1.04, 1.02, 1.04);
          if (armL && armR) {
            armL.rotation.set(-0.32, 0.72, -1.18);
            armR.rotation.set(-0.32, -0.72, 1.18);
          }
          rigMeta.armCrossDelta = 0.0;
        } else if (stateName === 'ARBITER_XSLASH_STRIKE') {
          // Dramatic forward lunge + violent inward X-cross dual-blade cleave!
          bodyGroup.position.y = 0.08;
          bodyGroup.rotation.x = 0.30;
          bodyGroup.scale.set(1.06, 0.98, 1.06);
          if (armL && armR) {
            armL.rotation.set(-1.12, -0.92, 0.56);
            armR.rotation.set(-1.12, 0.92, -0.56);
          }
          rigMeta.armCrossDelta = 1.84;
        } else if (stateName === 'ARBITER_WING_WINDUP') {
          // Levitate higher & lean back, blades flared diagonally low-outward while 6 wings fan wide open!
          bodyGroup.position.y = 0.44 + Math.sin(clock * 12) * 0.06;
          bodyGroup.rotation.x = -0.24;
          bodyGroup.scale.set(1.02, 1.05, 1.02);
          if (armL && armR) {
            armL.rotation.set(0.32, 0.30, -0.82);
            armR.rotation.set(0.32, -0.30, 0.82);
          }
        } else {
          // ARBITER_WING_FIRE: snap forward unleashing fan star-feather barrage!
          bodyGroup.position.y = 0.26;
          bodyGroup.rotation.x = 0.16;
          bodyGroup.scale.set(1.04, 1.0, 1.04);
          if (armL && armR) {
            armL.rotation.set(0.10, -0.20, -0.58);
            armR.rotation.set(0.10, 0.20, 0.58);
          }
        }
      } else if (isPhaseTrans && (defId === 'molten_colossus' || defId === 'void_weaver')) {
        bodyGroup.position.y = 0.14 + Math.abs(Math.sin(clock * 14)) * 0.18;
        bodyGroup.scale.set(1.08 + Math.sin(clock * 18) * 0.05, 1.04, 1.08 + Math.sin(clock * 18) * 0.05);
        if (colossusP2Pivot) {
          colossusP2Pivot.rotation.set(-1.35 + Math.sin(clock * 12) * 0.12, 0, 0);
        } else if (defId === 'void_weaver' && armL && armR) {
          armL.rotation.set(-1.35, 0, -0.55);
          armR.rotation.set(-1.35, 0, 0.55);
        }
      } else if (defId === 'molten_colossus' && bossPhase === 2 && (stateName === 'P2_WIDE_SWEEP' || stateName === 'P2_JUMP_SLAM' || stateName === 'WINDUP' || stateName === 'CHANNELING')) {
        if (stateName === 'P2_WIDE_SWEEP') {
          // Horizontal colossal 2H sweep: roll hammerhead 90° around shaft so -Y red-hot striking face sweeps tangentially!
          bodyGroup.position.y = -0.10;
          bodyGroup.scale.set(1.06, 0.96, 1.06);
          if (colossusP2Pivot) {
            colossusP2Pivot.rotation.set(-0.26, Math.sin(clock * 7.5) * 1.05, 0);
          }
          if (colossusP2HeadGrp) {
            colossusP2HeadGrp.rotation.z = Math.PI * 0.5;
          }
        } else if (stateName === 'P2_JUMP_SLAM') {
          // Overhead colossal 2H jump-slam: -Y red-hot striking face aligned straight downward to smash flat into floor!
          bodyGroup.position.y = 0.35 + Math.abs(Math.sin(clock * 7)) * 0.45;
          bodyGroup.scale.set(1.05, 1.02, 1.05);
          if (colossusP2Pivot) {
            colossusP2Pivot.rotation.set(-1.62, 0, 0);
          }
        } else if (stateName === 'CHANNELING') {
          bodyGroup.scale.set(1.06 + Math.sin(clock * 16) * 0.05, 1.03, 1.06 + Math.sin(clock * 16) * 0.05);
          bodyGroup.position.y = 0.06;
          if (colossusP2Pivot) colossusP2Pivot.rotation.set(-1.15 + Math.sin(clock * 10) * 0.10, 0, 0);
        } else {
          // WINDUP with colossal 2H warhammer raised high overhead
          bodyGroup.scale.set(1.07 + Math.sin(clock * 24) * 0.05, 0.95, 1.07 + Math.sin(clock * 24) * 0.05);
          bodyGroup.position.y = 0.02;
          if (colossusP2Pivot) colossusP2Pivot.rotation.set(-1.28, 0, 0);
        }
      } else if (stunned || frozen) {
        if (stunned) stunRing.rotation.y += dt * 4.2;
        bodyGroup.position.y = 0;
        if (flailTrailMesh) flailTrailMesh.visible = false;
        if (defId === 'furnace_overseer' && overseerPhase === 1) updateFlailChainGeometry(false);
      } else if (defId === 'furnace_overseer' && overseerPhase === 2 && (stateName === 'HAMMER_SWEEP' || stateName === 'HAMMER_SLAM' || stateName === 'WINDUP')) {
        // Phase 2 Two-Handed Massive Molten Warhammer overhead raise + crushing sweep (90° wrist roll) / jump-slam!
        if (flailTrailMesh) flailTrailMesh.visible = false;
        var isSlam = (stateName === 'HAMMER_SLAM');
        var isSweep = (stateName === 'HAMMER_SWEEP');
        bodyGroup.position.y = isSlam ? (0.35 + Math.abs(Math.sin(clock * 8)) * 0.35) : -0.08;
        bodyGroup.scale.set(1.06, 0.96, 1.06);
        if (armR) {
          armR.rotation.x = isSlam ? -1.72 : -0.45;
          armR.rotation.y = isSweep ? Math.sin(clock * 9) * 0.95 : 0;
          armR.rotation.z = 0;
        }
        if (overseerP2Group && isSweep) {
          overseerP2Group.rotation.z = Math.PI * 0.5;
        }
        if (armL) {
          armL.rotation.x = isSlam ? -1.72 : -0.45;
          armL.rotation.y = isSweep ? Math.sin(clock * 9) * 0.95 : 0;
        }
      } else if (defId === 'furnace_overseer' && overseerPhase === 1 && (stateName === 'FLAIL_WHIRL' || stateName === 'WINDUP')) {
        // Phase 1 Furnace Overseer accelerating spiked molten flail whirl + taut dark-gunmetal chain + crimson circular flame trail!
        flailSpinSpeed = Math.min(20.0, (flailSpinSpeed || 5.0) + dt * 16.0);
        bodyGroup.position.y = -0.16;
        bodyGroup.scale.set(1.06, 0.92, 1.06);
        if (armR) {
          armR.rotation.x = -2.18;
          armR.rotation.z = -0.30;
        }
        if (flailPivot) {
          flailPivot.rotation.y += dt * flailSpinSpeed;
          flailPivot.rotation.x = 0.25;
        }
        updateFlailChainGeometry(true);
        if (flailTrailMesh && flailTrailMat) {
          flailTrailMesh.visible = true;
          flailTrailMesh.rotation.z -= dt * flailSpinSpeed * 0.85;
          flailTrailMat.opacity = 0.78 + Math.sin(clock * 22) * 0.16;
        }
      } else if (stateName === 'CHANNELING') {
        bodyGroup.scale.set(1.06 + Math.sin(clock * 16) * 0.05, 1.03, 1.06 + Math.sin(clock * 16) * 0.05);
        bodyGroup.position.y = 0.06;
        if (armL && armR) {
          armL.rotation.x = defId === 'molten_colossus' ? -0.35 : (-2.45 + Math.sin(clock * 12) * 0.12);
          armR.rotation.x = defId === 'molten_colossus' ? -0.42 : (-2.55 - Math.sin(clock * 12) * 0.14);
        }
      } else if (stateName === 'WINDUP') {
        bodyGroup.scale.set(1.08 + Math.sin(clock * 28) * 0.06, 0.94, 1.08 + Math.sin(clock * 28) * 0.06);
        if (armL && armR) {
          if (defId === 'spore_archer' && vaBowGrp) {
            // Vine Archer Spirit explicit bow raise + draw-back aim pose (strictly forward +Z aligned!)
            bodyGroup.scale.set(1.02, 1.02, 1.02);
            armL.rotation.set(0, 0, 0);
            armL.position.set(0.18, 1.24, 0.34);
            armR.rotation.set(0, 0.32, 0);
            armR.position.set(-0.18, 1.24, 0.12 - vaDrawAmt * 0.22);
          } else if (defId === 'iron_bulwark') {
            armL.rotation.x = -0.14;
            armR.rotation.x = -1.32;
          } else {
            armL.rotation.x = defId === 'molten_colossus' ? -0.22 : -1.5;
            armR.rotation.x = defId === 'molten_colossus' ? -1.18 : -1.65;
          }
        }
      } else if (arch === 'totem') {
        bodyGroup.scale.set(1, 1, 1);
        bodyGroup.position.y = 0;
      } else {
        flailSpinSpeed = 0;
        if (flailTrailMesh) flailTrailMesh.visible = false;
        if (flailPivot) {
          flailPivot.rotation.y = NS.utils.lerp(flailPivot.rotation.y, 0, Math.min(1, dt * 6));
          flailPivot.rotation.x = 0.10 + Math.sin(clock * 3.2) * 0.08;
        }
        if (defId === 'furnace_overseer' && overseerPhase === 1) updateFlailChainGeometry(false);
        bodyGroup.scale.set(1, 1, 1);
        bodyGroup.position.y = Math.abs(Math.sin(clock * 6.5)) * (arch === 'boss' ? 0.08 : 0.11);
        if (defId === 'molten_colossus' && bossPhase === 2 && colossusP2Pivot) {
          // Menacing colossal 2H idle/stalking stance: vertical Y-aligned hammer held ready!
          colossusP2Pivot.rotation.set(-0.22 + Math.sin(clock * 3.8) * 0.10, Math.sin(clock * 2.2) * 0.12, 0);
        } else if (armL && armR) {
          if (defId === 'spore_archer' && vaBowGrp) {
            armL.position.set(0.28, 1.12 + Math.sin(clock * 3.6) * 0.04, 0.24);
            armL.rotation.set(0.08 - cannonRecoil * 0.24, 0, 0);
            armR.position.set(-0.28, 1.12, 0.16);
            armR.rotation.set(Math.sin(clock * 3.8) * 0.16, 0, 0);
          } else if (defId === 'iron_bulwark') {
            armL.rotation.x = Math.sin(clock * 4.5) * 0.08;
            armR.rotation.x = -Math.sin(clock * 4.5) * 0.28;
          } else {
            armL.rotation.x = Math.sin(clock * 4.5) * 0.36;
            armR.rotation.x = -Math.sin(clock * 4.5) * 0.36;
          }
        }
      }
      updateArcaneMarkOrbs(markCtrl, markCount, clock);
      updateStatusVisualGroup(statusCtrl, clock);
    }

    function getBoundingBox(outBox) {
      var box = outBox || new THREE.Box3();
      var r = (enemyDef.radius || 0.6) * 2;
      box.setFromCenterAndSize(
        new THREE.Vector3(root.position.x, root.position.y + height * 0.5, root.position.z),
        new THREE.Vector3(r, height, r)
      );
      return box;
    }

    function dispose() {
      if (tracker) tracker.release(root);
      else disposeObject3D(root);
    }

    if (defId === 'furnace_overseer') updateFlailChainGeometry(false);

    return {
      group: root,
      height: height,
      rigMeta: rigMeta,
      triggerHit: triggerHit,
      triggerRecoil: triggerRecoil,
      setWeaponPhase: setWeaponPhase,
      getWeaponPhase: getWeaponPhase,
      setBossPhase: setBossPhase,
      getBossPhase: getBossPhase,
      setLaserState: setLaserState,
      setGravityVortexVisible: setGravityVortexVisible,
      setOverheat: setOverheat,
      getHammerStrikeAlignment: getHammerStrikeAlignment,
      getBulwarkAxeAlignment: getBulwarkAxeAlignment,
      getHalberdAlignment: getBulwarkAxeAlignment,
      getLanceAlignment: getBulwarkAxeAlignment,
      getSickleAlignment: getBulwarkAxeAlignment,
      getArbiterBladeAlignment: getBulwarkAxeAlignment,
      getWeaverScytheAlignment: getBulwarkAxeAlignment,
      getBowAlignment: getBulwarkAxeAlignment,
      setHpRatio: setHpRatio,
      setStunned: setStunned,
      setFrozen: setFrozen,
      setArcaneMarks: setArcaneMarks,
      setStatuses: setStatuses,
      setTetherTarget: setTetherTarget,
      getStatusVisualState: getStatusVisualState,
      update: update,
      getBoundingBox: getBoundingBox,
      dispose: dispose
    };
  }

  // FIXED 0-DEGREE ERROR HIGH-CONTRAST UNLIT TELEGRAPH MESHES (Direction A Dark-Room Readability Guardrail)
  function createTelegraphMesh(type, params, tracker) {
    var THREE = window.THREE;
    var group = new THREE.Group();
    var p = params || {};
    var color = p.color || 0xdc143c;
    var mat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.19, side: THREE.DoubleSide, depthWrite: false, fog: false });
    var borderMat = new THREE.MeshBasicMaterial({ color: 0xff4560, transparent: true, opacity: 0.68, side: THREE.DoubleSide, depthWrite: false, fog: false });

    if (type === 'line') {
      var len = p.length || 10;
      var wid = p.width || 2.4;
      var rect = new THREE.Mesh(new THREE.PlaneGeometry(wid, len), mat);
      rect.rotation.x = -Math.PI * 0.5;
      rect.position.set(0, 0.052, len * 0.5);
      // Batch all 3 border strips (left, right, front) into 1 InstancedMesh (saves 2 DC per enemy line telegraph!)
      var unitPlaneT = tracker ? tracker.getSharedGeo('tg_unit_plane', function () { return new THREE.PlaneGeometry(1, 1); }) : new THREE.PlaneGeometry(1, 1);
      var edgeInst = new THREE.InstancedMesh(unitPlaneT, borderMat, 3);
      var td = new THREE.Object3D();
      td.rotation.set(-Math.PI * 0.5, 0, 0);
      td.position.set(-wid * 0.5, 0.060, len * 0.5); td.scale.set(0.09, len, 1); td.updateMatrix(); edgeInst.setMatrixAt(0, td.matrix);
      td.position.set(wid * 0.5, 0.060, len * 0.5); td.scale.set(0.09, len, 1); td.updateMatrix(); edgeInst.setMatrixAt(1, td.matrix);
      td.position.set(0, 0.060, len); td.scale.set(wid + 0.09, 0.11, 1); td.updateMatrix(); edgeInst.setMatrixAt(2, td.matrix);
      edgeInst.instanceMatrix.needsUpdate = true;
      group.add(rect, edgeInst);
    } else if (type === 'cone') {
      var r = p.range || 4.8;
      var arc = p.arc || 2.0;
      var wedge = new THREE.Mesh(new THREE.CircleGeometry(r, 22, -Math.PI * 0.5 - arc * 0.5, arc), mat);
      wedge.rotation.x = -Math.PI * 0.5;
      wedge.position.y = 0.052;
      var rim = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.2, r - 0.10), r + 0.02, 22, 1, -Math.PI * 0.5 - arc * 0.5, arc), borderMat);
      rim.rotation.x = -Math.PI * 0.5;
      rim.position.y = 0.060;
      group.add(wedge, rim);
    } else {
      var rad = p.radius || 3.0;
      var disc = new THREE.Mesh(new THREE.CircleGeometry(rad, 28), mat);
      disc.rotation.x = -Math.PI * 0.5;
      disc.position.y = 0.052;
      var ring = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.2, rad - 0.10), rad + 0.02, 28), borderMat);
      ring.rotation.x = -Math.PI * 0.5;
      ring.position.y = 0.060;
      group.add(disc, ring);
    }

    if (tracker) tracker.track(group);
    return group;
  }

  function createGroundRelicMesh(relicDef, tracker) {
    var THREE = window.THREE;
    var group = new THREE.Group();
    var color = relicDef.rarity === 'legendary' ? 0xf59e0b : (relicDef.rarity === 'epic' ? 0xc084fc : 0x38bdf8);
    var gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.32, 0),
      new THREE.MeshStandardMaterial({ color: color, emissive: color, emissiveIntensity: 0.6, metalness: 0.45, roughness: 0.25 })
    );
    gem.position.y = 0.55;
    var ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.62, 20),
      new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.68, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.y = 0.04;
    group.add(gem, ring);
    if (tracker) tracker.track(group);
    return group;
  }

  // ==================== 1:1 MESH-DERIVED OBSTACLE REGISTRY & ENDLESS FOREST HORIZON ====================
  function registerBoxObstacle(THREE, envGroup, obstacles, targetObj, id, coverType, pad) {
    if (!targetObj || !obstacles) return null;
    envGroup.updateMatrixWorld(true);
    var box = new THREE.Box3().setFromObject(targetObj);
    if (!isFinite(box.min.x) || !isFinite(box.max.x)) return null;
    var p = pad || 0;
    var minX = box.min.x - p;
    var maxX = box.max.x + p;
    var minZ = box.min.z - p;
    var maxZ = box.max.z + p;
    var obs = {
      id: id,
      shape: 'box',
      cover: coverType === 'tall' ? 'tall' : 'low',
      minX: minX,
      maxX: maxX,
      minY: Math.max(0, box.min.y),
      maxY: Math.max(coverType === 'tall' ? 2.2 : 0.85, box.max.y),
      minZ: minZ,
      maxZ: maxZ,
      cx: (minX + maxX) * 0.5,
      cz: (minZ + maxZ) * 0.5,
      halfX: (maxX - minX) * 0.5,
      halfZ: (maxZ - minZ) * 0.5
    };
    obstacles.push(obs);
    return obs;
  }

  function registerCylinderObstacle(THREE, envGroup, obstacles, targetObj, id, coverType, radiusOverride, heightOverride) {
    if (!targetObj || !obstacles) return null;
    envGroup.updateMatrixWorld(true);
    var box = new THREE.Box3().setFromObject(targetObj);
    if (!isFinite(box.min.x) || !isFinite(box.max.x)) return null;
    var cx = (box.min.x + box.max.x) * 0.5;
    var cz = (box.min.z + box.max.z) * 0.5;
    var measuredR = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5;
    var rad = radiusOverride !== undefined ? radiusOverride : measuredR;
    var obs = {
      id: id,
      shape: 'cylinder',
      cover: coverType === 'tall' ? 'tall' : 'low',
      cx: cx,
      cz: cz,
      radius: Math.max(0.2, rad),
      minY: 0,
      maxY: heightOverride !== undefined ? heightOverride : Math.max(coverType === 'tall' ? 2.4 : 0.85, box.max.y)
    };
    obstacles.push(obs);
    return obs;
  }

  // Phase 4A: Outer Molten Forge Horizon (glowing lava moat outside safe guardrails, volcanic basalt chasm, distant cast-iron forge chimneys!)
  function buildOuterForgeHorizon(THREE, tracker, envGroup, opts) {
    var o = opts || {};
    var arenaR = o.arenaR || 12.6;
    var seed = o.seed || 701;

    // 1. Glowing molten lava moat cleanly OUTSIDE playable safe guardrail (pulses directly — saves 1 DC across all Ch2 rooms!)
    var lavaMoatMat = new THREE.MeshBasicMaterial({
      color: o.lavaColor !== undefined ? o.lavaColor : 0xea580c,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide
    });
    var lavaMoat = new THREE.Mesh(new THREE.RingGeometry(arenaR + 0.95, arenaR + 6.8, 48), lavaMoatMat);
    lavaMoat.rotation.x = -Math.PI * 0.5;
    lavaMoat.position.y = -0.48;
    envGroup.add(lavaMoat);

    // 2. Massive dark volcanic basalt outer chasm skirt fading smoothly into warm volcanic fog
    var skirtMat = new THREE.MeshStandardMaterial({
      color: o.skirtColor !== undefined ? o.skirtColor : 0x160f0f,
      roughness: 0.95,
      metalness: 0.08
    });
    var skirt = new THREE.Mesh(new THREE.RingGeometry(arenaR + 6.2, 68, 44), skirtMat);
    skirt.rotation.x = -Math.PI * 0.5;
    skirt.position.y = -0.46;
    envGroup.add(skirt);

    // 3. Dark-gold forged iron safety rim curb wrapping the obsidian platform
    var curbMat = new THREE.MeshStandardMaterial({
      color: o.curbColor !== undefined ? o.curbColor : 0x3b2d26,
      roughness: 0.62,
      metalness: 0.58
    });
    var curb = new THREE.Mesh(new THREE.TorusGeometry(arenaR + 1.24, 0.36, 6, 48), curbMat);
    curb.rotation.x = Math.PI * 0.5;
    curb.scale.set(1, 1, 0.55);
    curb.position.y = -0.02;
    envGroup.add(curb);

    // 4. Perimeter forged safety rail posts (16 instanced posts marking safe boundary)
    var postGeo = new THREE.CylinderGeometry(0.12, 0.16, 1.15, 6);
    var postMat = new THREE.MeshStandardMaterial({ color: 0x7c5d2c, roughness: 0.42, metalness: 0.72 });
    var imPosts = new THREE.InstancedMesh(postGeo, postMat, 16);
    var dummy = new THREE.Object3D();
    for (var pi = 0; pi < 16; pi++) {
      var pa = (pi / 16) * Math.PI * 2 + 0.1;
      dummy.position.set(Math.cos(pa) * (arenaR + 1.05), 0.55, Math.sin(pa) * (arenaR + 1.05));
      dummy.rotation.set(0, pa, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      imPosts.setMatrixAt(pi, dummy.matrix);
    }
    imPosts.instanceMatrix.needsUpdate = true;
    envGroup.add(imPosts);

    // 5. Distant industrial forge chimneys & basalt spires (2 InstancedMeshes)
    var spireCount = 22;
    var spireGeo = new THREE.CylinderGeometry(0.55, 1.15, 7.5, 6);
    var spireMat = new THREE.MeshStandardMaterial({ color: 0x22191c, roughness: 0.88, metalness: 0.28 });
    var imSpires = new THREE.InstancedMesh(spireGeo, spireMat, spireCount);
    for (var si = 0; si < spireCount; si++) {
      var h1 = texHash(si, 2, seed + 31);
      var h2 = texHash(si, 5, seed + 31);
      var sa = (si / spireCount) * Math.PI * 2 + (h1 - 0.5) * 0.24;
      var sr = arenaR + 6.8 + h2 * 13.5;
      var sy = 0.75 + h1 * 1.45;
      dummy.position.set(Math.cos(sa) * sr, sy * 3.1 - 0.8, Math.sin(sa) * sr);
      dummy.rotation.set(0, sa, 0);
      dummy.scale.set(0.85 + h2 * 0.8, sy, 0.85 + h2 * 0.8);
      dummy.updateMatrix();
      imSpires.setMatrixAt(si, dummy.matrix);
    }
    imSpires.instanceMatrix.needsUpdate = true;
    envGroup.add(imSpires);

    return {
      update: function (t) {
        lavaMoatMat.opacity = 0.78 + Math.sin(t * 2.8) * 0.14;
      }
    };
  }

  // Phase 4B.3 Style B: Outer Astral Void Horizon (pitch-dark cosmic abyss, subtle indigo nebula band, low dark obsidian cliff curb, 16 brushed cold-silver posts & 2 parallax starfield layers!)
  function buildOuterVoidHorizon(THREE, tracker, envGroup, opts) {
    var o = opts || {};
    var arenaR = o.arenaR || 12.6;
    var seed = o.seed || 901;

    // Single pitch-dark cosmic abyss ring (merges voidMoat + skirt — saves 1 DC!)
    var skirt = new THREE.Mesh(
      new THREE.RingGeometry(arenaR + 0.95, 74, 48),
      new THREE.MeshBasicMaterial({ color: o.skirtColor !== undefined ? o.skirtColor : 0x04060d, side: THREE.DoubleSide })
    );
    skirt.rotation.x = -Math.PI * 0.5;
    skirt.position.y = -0.56;
    envGroup.add(skirt);

    var nebulaInner = new THREE.Mesh(
      new THREE.RingGeometry(arenaR + 1.55, arenaR + 5.4, 48),
      new THREE.MeshBasicMaterial({ color: 0x4f46e5, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })
    );
    nebulaInner.rotation.x = -Math.PI * 0.5;
    nebulaInner.position.y = -0.48;
    envGroup.add(nebulaInner);

    // Low dark obsidian cliff rim curb (non-bulky, grounded profile!)
    var curb = new THREE.Mesh(
      new THREE.TorusGeometry(arenaR + 1.24, 0.28, 6, 48),
      new THREE.MeshStandardMaterial({ color: o.curbColor !== undefined ? o.curbColor : 0x111626, roughness: 0.42, metalness: 0.68, envMapIntensity: 1.35 })
    );
    curb.rotation.x = Math.PI * 0.5;
    curb.scale.set(1, 1, 0.36);
    curb.position.y = -0.05;
    envGroup.add(curb);

    // 16 instanced brushed cold-silver boundary obelisk posts + 20 distant obsidian monoliths + 2 parallax starfield layers
    var postGeo = new THREE.OctahedronGeometry(0.18, 0);
    var postMat = new THREE.MeshStandardMaterial({ color: 0xd4dfef, roughness: 0.20, metalness: 0.92, envMapIntensity: 1.80 });
    var imPosts = new THREE.InstancedMesh(postGeo, postMat, 16);
    var dummy = new THREE.Object3D();
    for (var pi = 0; pi < 16; pi++) {
      var pa = (pi / 16) * Math.PI * 2 + 0.1;
      dummy.position.set(Math.cos(pa) * (arenaR + 1.12), 0.62, Math.sin(pa) * (arenaR + 1.12));
      dummy.rotation.set(0, pa, 0);
      dummy.scale.set(0.68, 2.2, 0.68);
      dummy.updateMatrix();
      imPosts.setMatrixAt(pi, dummy.matrix);
    }
    imPosts.instanceMatrix.needsUpdate = true;
    envGroup.add(imPosts);

    var spireCount = 20;
    var imSpires = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.15, 5.8, 1.15),
      new THREE.MeshStandardMaterial({ color: 0x111626, roughness: 0.44, metalness: 0.66, envMapIntensity: 1.20 }),
      spireCount
    );
    for (var si = 0; si < spireCount; si++) {
      var h1 = texHash(si, 2, seed + 41);
      var h2 = texHash(si, 5, seed + 41);
      var sa = (si / spireCount) * Math.PI * 2 + (h1 - 0.5) * 0.26;
      var sr = arenaR + 6.8 + h2 * 13.5;
      var sy = 0.65 + h1 * 1.45;
      dummy.position.set(Math.cos(sa) * sr, sy * 2.1 - 0.8, Math.sin(sa) * sr);
      dummy.rotation.set((h1 - 0.5) * 0.22, sa, (h2 - 0.5) * 0.22);
      dummy.scale.set(0.75 + h2 * 0.75, sy, 0.75 + h2 * 0.75);
      dummy.updateMatrix();
      imSpires.setMatrixAt(si, dummy.matrix);
    }
    imSpires.instanceMatrix.needsUpdate = true;
    envGroup.add(imSpires);

    // 2-Layer Cosmic Starfield batched into 1 InstancedMesh via per-instance colors (near silver-white + far astral-blue — saves 1 DC!)
    var starGeo = new THREE.OctahedronGeometry(0.11, 0);
    var imStars = new THREE.InstancedMesh(
      starGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.80, depthWrite: false }),
      60
    );
    var colNearStar = new THREE.Color(0xe8f2ff);
    var colFarStar = new THREE.Color(0x818cf8);
    for (var sni = 0; sni < 60; sni++) {
      var isNear = (sni < 26);
      var ha = texHash(sni, 11, seed + 71);
      var hb = texHash(sni, 17, seed + 71);
      var sAng = (sni / (isNear ? 26 : 34)) * Math.PI * 2 + ha * 0.28;
      var sRad = isNear ? (arenaR + 3.2 + hb * 14.5) : (arenaR + 14.0 + hb * 24.0);
      var sSc = isNear ? (0.55 + ha * 0.85) : (0.70 + ha * 1.15);
      dummy.position.set(Math.cos(sAng) * sRad, isNear ? (-0.32 - hb * 2.0) : (-1.8 - hb * 4.2), Math.sin(sAng) * sRad);
      dummy.rotation.set(0, sAng, 0);
      dummy.scale.set(sSc, sSc, sSc);
      dummy.updateMatrix();
      imStars.setMatrixAt(sni, dummy.matrix);
      imStars.setColorAt(sni, isNear ? colNearStar : colFarStar);
    }
    imStars.instanceMatrix.needsUpdate = true;
    if (imStars.instanceColor) imStars.instanceColor.needsUpdate = true;
    envGroup.add(imStars);

    return {
      update: function (t) {
        nebulaInner.material.opacity = 0.18 + Math.sin(t * 1.8) * 0.06;
        imPosts.rotation.y = Math.sin(t * 0.25) * 0.008;
        imStars.rotation.y = t * 0.008;
      }
    };
  }

  // Phase 4A.2: 6-Variant Differentiated Ch2 Traps + Natural 3-Layer Forge Fire (Zero White Star-Flare!) + Batched InstancedMesh Grates
  function createLavaVentVisual(THREE, tracker, x, z, radius, opts) {
    var o = opts || {};
    var trapType = o.trapType || 'fissure_vent';
    var isCh3NewTrap = (
      trapType === 'ch3_constellation_strike' ||
      trapType === 'ch3_void_fissure' ||
      trapType === 'ch3_obelisk_tether' ||
      trapType === 'ch3_orrery_sweep' ||
      trapType === 'ch3_spire_ripple' ||
      trapType === 'ch3_sanctum_sigil'
    );
    var isCh3Trap = isCh3NewTrap || (trapType === 'void_rift_vent' || trapType === 'void_surge' || trapType === 'astral_pulse' || trapType === 'astral_beam' || trapType === 'void_radial_channel');
    var isRect = (trapType === 'steam_jet' || trapType === 'radial_channel' || trapType === 'astral_beam' || trapType === 'void_radial_channel' || trapType === 'ch3_void_fissure' || trapType === 'ch3_obelisk_tether');
    var isSweep = (trapType === 'ch3_orrery_sweep');
    var isRing = (trapType === 'ch3_spire_ripple');
    var r = radius || 2.15;
    var length = o.length || ((trapType === 'steam_jet' || trapType === 'astral_beam') ? 9.4 : (isSweep ? 10.6 : 8.4));
    var width = o.width || ((trapType === 'steam_jet' || trapType === 'astral_beam') ? 2.15 : (trapType === 'ch3_obelisk_tether' ? 1.15 : (isSweep ? 1.35 : 1.85)));
    var facing = o.facing || 0;
    var sweepDelta = o.sweepDelta || 1.25;
    var innerR = o.innerR || 2.65;
    var outerR = o.outerR || 11.2;
    var grp = new THREE.Group();
    grp.name = (isCh3Trap ? 'ch3_trap_' : 'ch2_trap_') + trapType;
    grp.position.set(x, 0, z);
    if (isRect || isSweep) grp.rotation.y = facing;

    function sharedGeo(key, fn) { return tracker ? tracker.getSharedGeo(key, fn) : fn(); }
    function sharedMat(key, fn) { return tracker ? tracker.getSharedMat(key, fn) : fn(); }

    // ==================== PHASE 4B.1: 6 BRAND-NEW CH3 ASTRAL TRAPS (ZERO OCTAGONAL IRON GRATES!) ====================
    if (isCh3NewTrap) {
      var glowTex3 = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
      var starTex3 = getSoftVfxTexture(THREE, 'vfx_star_decal', tracker);
      var trailTex3 = getSoftVfxTexture(THREE, 'vfx_trail_grad', tracker);
      var ch3IdleGrp = new THREE.Group();
      ch3IdleGrp.name = 'ch3_astral_anchor';
      var ch3WarnGrp = new THREE.Group();
      ch3WarnGrp.visible = false;
      var ch3EruptGrp = new THREE.Group();
      ch3EruptGrp.visible = false;
      var c3Dummy = new THREE.Object3D();
      var c3Clock = 0;

      // Per-type visual handles
      var c3IdleMat = null;
      var c3WarnFill = null;
      var c3WarnFillMat = null;
      var c3WarnLineMat = null;
      var c3BeamOuter = null;
      var c3BeamInner = null;
      var c3BeamOuterMat = null;
      var c3BeamInnerMat = null;
      var c3ShockRing = null;
      var c3ShockMat = null;
      var c3SparkInst = null;
      var c3TetherScaleNodes = [];
      var c3TetherSheathInst = null;
      var c3TetherCoreInst = null;
      var c3TetherArcsInst = null;
      var c3TetherSparksInst = null;
      var c3TetherStrandYs = [1.05];
      var c3SweepWedge = null;
      var c3SweepBeamGrp = null;
      var c3SweepSparksInst = null;
      var c3PlasmaRingsInst = null;
      var c3RippleCrest = null;
      var c3RippleWake = null;
      var c3RippleCrestMat = null;
      var c3RippleWakeMat = null;
      var c3TowerWarnBeam = null;
      var c3TowerEruptBeam = null;
      var c3TowerEruptCore = null;
      var c3TowerX = (o.towerX !== undefined) ? o.towerX : null;
      var c3TowerZ = (o.towerZ !== undefined) ? o.towerZ : null;
      var _tVecA = new THREE.Vector3();
      var _tVecB = new THREE.Vector3();
      var _tVecUp = new THREE.Vector3(0, 1, 0);
      var _tQuat = new THREE.Quaternion();

      function syncTowerBeamTransform() {
        if (c3TowerX === null || c3TowerZ === null) return;
        var dxT = c3TowerX - grp.position.x;
        var dyT = 3.55 - 0.25;
        var dzT = c3TowerZ - grp.position.z;
        var distT = Math.sqrt(dxT * dxT + dyT * dyT + dzT * dzT);
        if (distT < 0.2) return;
        _tVecA.set(dxT, dyT, dzT).normalize();
        _tQuat.setFromUnitVectors(_tVecUp, _tVecA);
        var mx = dxT * 0.5, my = 0.25 + dyT * 0.5, mz = dzT * 0.5;
        if (c3TowerWarnBeam) {
          c3TowerWarnBeam.position.set(mx, my, mz);
          c3TowerWarnBeam.quaternion.copy(_tQuat);
          c3TowerWarnBeam.scale.set(1, distT, 1);
        }
        if (c3TowerEruptBeam) {
          c3TowerEruptBeam.position.set(mx, my, mz);
          c3TowerEruptBeam.quaternion.copy(_tQuat);
          c3TowerEruptBeam.scale.set(1, distT, 1);
        }
        if (c3TowerEruptCore) {
          c3TowerEruptCore.position.set(mx, my, mz);
          c3TowerEruptCore.quaternion.copy(_tQuat);
          c3TowerEruptCore.scale.set(1, distT, 1);
        }
      }

      if (trapType === 'ch3_constellation_strike') {
        // 1. Ch3-1 Constellation Starfall Strike: subtle inlaid star-node in idle -> triangle/star constellation lines warn 2.0s -> soft vertical purple-gold starfall light pillar!
        if (c3TowerX === null) {
          c3IdleMat = new THREE.MeshBasicMaterial({ color: 0x6d28d9, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
          var idleStarNode = new THREE.Mesh(sharedGeo('c3_cs_idle_' + Math.round(r * 10), function () { return new THREE.RingGeometry(r * 0.14, r * 0.20, 6); }), c3IdleMat);
          idleStarNode.rotation.x = -Math.PI * 0.5; idleStarNode.position.y = 0.025;
          ch3IdleGrp.add(idleStarNode);
        } else {
          ch3IdleGrp.visible = false;
        }

        // Warn: 3 Style B cold-silver star vertices linked into triangle constellation (batched edges + vertices into 1 InstancedMesh -> -1 DC!)
        c3WarnLineMat = new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.76, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        var triUnitGeo = sharedGeo('c3_cs_tri_u', function () { return new THREE.BoxGeometry(1, 1, 1); });
        var triEdgeInst = new THREE.InstancedMesh(triUnitGeo, c3WarnLineMat, 6);
        for (var ti = 0; ti < 3; ti++) {
          var ta = (ti / 3) * Math.PI * 2;
          var tb = ((ti + 1) / 3) * Math.PI * 2;
          var ax = Math.cos(ta) * r * 0.96, az = Math.sin(ta) * r * 0.96;
          var bx = Math.cos(tb) * r * 0.96, bz = Math.sin(tb) * r * 0.96;
          c3Dummy.position.set((ax + bx) * 0.5, 0.056, (az + bz) * 0.5);
          c3Dummy.rotation.set(0, -Math.atan2(bz - az, bx - ax), 0);
          c3Dummy.scale.set(r * 1.66, 0.014, 0.065); c3Dummy.updateMatrix();
          triEdgeInst.setMatrixAt(ti, c3Dummy.matrix);
          c3Dummy.position.set(ax, 0.12, az);
          c3Dummy.rotation.set(0.4, ta, 0.4);
          c3Dummy.scale.set(0.20, 0.20, 0.20); c3Dummy.updateMatrix();
          triEdgeInst.setMatrixAt(3 + ti, c3Dummy.matrix);
        }
        triEdgeInst.instanceMatrix.needsUpdate = true;
        ch3WarnGrp.add(triEdgeInst);
        c3WarnFillMat = new THREE.MeshBasicMaterial({ map: starTex3, color: 0x6c7cff, transparent: true, opacity: 0.30, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3WarnFill = new THREE.Mesh(sharedGeo('c3_cs_wf_' + Math.round(r * 10), function () { return new THREE.CircleGeometry(r * 0.98, 24); }), c3WarnFillMat);
        c3WarnFill.rotation.x = -Math.PI * 0.5; c3WarnFill.position.y = 0.048;
        ch3WarnGrp.add(c3WarnFill);

        // Erupt: vertical soft-edged astral indigo & star-silver sky-descending light pillar + floor star bloom + stardust shards
        c3BeamOuterMat = new THREE.MeshBasicMaterial({ map: glowTex3, color: 0x6c7cff, transparent: true, opacity: 0.70, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3BeamInnerMat = new THREE.MeshBasicMaterial({ map: glowTex3, color: 0xe8f2ff, transparent: true, opacity: 0.84, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3BeamOuter = new THREE.Mesh(sharedGeo('c3_cs_bo_' + Math.round(r * 10), function () { return new THREE.CylinderGeometry(r * 0.54, r * 0.78, 7.6, 14, 1, true); }), c3BeamOuterMat);
        c3BeamOuter.position.y = 3.8;
        c3BeamInner = new THREE.Mesh(sharedGeo('c3_cs_bi_' + Math.round(r * 10), function () { return new THREE.CylinderGeometry(r * 0.22, r * 0.38, 7.8, 10, 1, true); }), c3BeamInnerMat);
        c3BeamInner.position.y = 3.9;
        c3ShockMat = new THREE.MeshBasicMaterial({ map: starTex3, color: 0xdbeafe, transparent: true, opacity: 0.78, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3ShockRing = new THREE.Mesh(sharedGeo('c3_cs_fl_' + Math.round(r * 10), function () { return new THREE.CircleGeometry(r * 1.12, 24); }), c3ShockMat);
        c3ShockRing.rotation.x = -Math.PI * 0.5; c3ShockRing.position.y = 0.068;
        c3SparkInst = new THREE.InstancedMesh(sharedGeo('c3_spk_oct', function () { return new THREE.OctahedronGeometry(0.09, 0); }), sharedMat('c3_spk_silver', function () { return new THREE.MeshBasicMaterial({ color: 0xe0e7ff }); }), 6);
        ch3EruptGrp.add(c3BeamOuter, c3BeamInner, c3ShockRing, c3SparkInst);
        // Phase 4B.2: Directional Constellation Beam from Rotating Astral Pulse Tower muzzle to target strike zone!
        if (c3TowerX !== null && c3TowerZ !== null) {
          var tCylGeo = sharedGeo('c3_twr_beam_u', function () { return new THREE.CylinderGeometry(0.065, 0.065, 1.0, 6, 1, true); });
          var tCylOutGeo = sharedGeo('c3_twr_beamo_u', function () { return new THREE.CylinderGeometry(0.24, 0.24, 1.0, 8, 1, true); });
          var tCylInGeo = sharedGeo('c3_twr_beami_u', function () { return new THREE.CylinderGeometry(0.095, 0.095, 1.0, 6, 1, true); });
          c3TowerWarnBeam = new THREE.Mesh(tCylGeo, c3WarnLineMat);
          c3TowerEruptBeam = new THREE.Mesh(tCylOutGeo, c3BeamOuterMat);
          c3TowerEruptCore = new THREE.Mesh(tCylInGeo, c3BeamInnerMat);
          ch3WarnGrp.add(c3TowerWarnBeam);
          ch3EruptGrp.add(c3TowerEruptBeam, c3TowerEruptCore);
          syncTowerBeamTransform();
        }
      } else if (trapType === 'ch3_void_fissure') {
        // 2. Ch3-2 Jagged Spatial Void Fissure (Phase 4B.3 Top-Layer Fix: strictly ABOVE islandTopY=0.125 with renderOrder & polygonOffset — NEVER occluded by diagonal star islands!)
        c3IdleMat = new THREE.MeshBasicMaterial({ color: 0x312e81, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        var idleCrack = new THREE.Mesh(sharedGeo('c3_vf_idle_' + Math.round(length * 10), function () {
          var g = new THREE.PlaneGeometry(0.24, length);
          g.translate(0, -length * 0.5, 0);
          return g;
        }), c3IdleMat);
        idleCrack.rotation.x = -Math.PI * 0.5; idleCrack.position.y = 0.165; idleCrack.renderOrder = 13;
        ch3IdleGrp.add(idleCrack);

        // Warn: jagged Style B astral-indigo & cold-silver zigzag spatial tear strictly on TOP of island deck (y = 0.195..0.210 > islandTopY 0.125 + 0.06!)
        c3WarnLineMat = new THREE.MeshBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.58, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        c3WarnFillMat = new THREE.MeshBasicMaterial({ color: 0x1e1b4b, transparent: true, opacity: 0.44, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        var jagGeo = sharedGeo('c3_vf_jag_' + Math.round(length * 10) + '_' + Math.round(width * 10), function () {
          var sh = new THREE.Shape();
          var segs = 7;
          sh.moveTo(0, 0);
          for (var j = 1; j <= segs; j++) {
            var zj = (j / segs) * length;
            var xj = (j === segs) ? 0 : (((j % 2 === 0) ? 1 : -1) * width * 0.44);
            sh.lineTo(xj, zj);
          }
          for (var j2 = segs - 1; j2 >= 1; j2--) {
            var zj2 = (j2 / segs) * length;
            var xj2 = ((j2 % 2 === 0) ? -1 : 1) * width * 0.28;
            sh.lineTo(xj2, zj2);
          }
          sh.closePath();
          return new THREE.ShapeGeometry(sh);
        });
        c3WarnFill = new THREE.Mesh(jagGeo, c3WarnFillMat);
        c3WarnFill.rotation.x = Math.PI * 0.5; c3WarnFill.position.y = 0.195; c3WarnFill.renderOrder = 14;
        var jagRim = new THREE.Mesh(jagGeo, c3WarnLineMat);
        jagRim.rotation.x = Math.PI * 0.5; jagRim.position.y = 0.210; jagRim.scale.set(1.06, 1.0, 1); jagRim.renderOrder = 15;
        ch3WarnGrp.add(c3WarnFill, jagRim);

        // Erupt: Style B astral-indigo & star-silver void-flame tearing wave surging cleanly ABOVE island deck!
        c3BeamOuterMat = new THREE.MeshBasicMaterial({ map: glowTex3, color: 0x6366f1, transparent: true, opacity: 0.62, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        c3BeamInnerMat = new THREE.MeshBasicMaterial({ map: trailTex3, color: 0xdbeafe, transparent: true, opacity: 0.72, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        var vfWallA = new THREE.Mesh(sharedGeo('c3_vf_wa_' + Math.round(length * 10), function () {
          var g = new THREE.PlaneGeometry(length, 2.35);
          g.rotateY(Math.PI * 0.5);
          g.translate(0, 1.32, length * 0.5);
          return g;
        }), c3BeamOuterMat);
        vfWallA.renderOrder = 16;
        var vfWallB = new THREE.Mesh(sharedGeo('c3_vf_wb_' + Math.round(length * 10), function () {
          var g = new THREE.PlaneGeometry(length * 0.94, 1.75);
          g.rotateY(Math.PI * 0.5);
          g.translate(0, 1.05, length * 0.5);
          return g;
        }), c3BeamInnerMat);
        vfWallB.rotation.z = 0.14; vfWallB.renderOrder = 17;
        var vfFloor = new THREE.Mesh(jagGeo, c3BeamOuterMat);
        vfFloor.rotation.x = Math.PI * 0.5; vfFloor.position.y = 0.220; vfFloor.renderOrder = 16;
        c3BeamOuter = vfWallA; c3BeamInner = vfWallB;
        ch3EruptGrp.add(vfFloor, vfWallA, vfWallB);
      } else if (trapType === 'ch3_obelisk_tether') {
        // 3. Ch3-3 Obelisk High-Voltage Plasma Arc Tether (Phase 4B.5: ~35% slimmer razor plasma core r=0.034 + pulsing astral indigo-violet sheath + dancing zigzag lightning arcs + dual-endpoint electric sparks; batched InstancedMeshes save DC!)
        c3IdleMat = new THREE.MeshBasicMaterial({ color: 0x4f46e5, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
        var unitLenPlane = sharedGeo('c3_teth_unit_pl', function () {
          var g = new THREE.PlaneGeometry(1, 1);
          g.translate(0, -0.5, 0);
          return g;
        });
        var unitBeamCyl = sharedGeo('c3_teth_unit_cyl', function () {
          var g = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
          g.rotateX(Math.PI * 0.5);
          g.translate(0, 0, 0.5);
          return g;
        });
        c3WarnFillMat = new THREE.MeshBasicMaterial({ color: 0x5b6cff, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false });
        c3WarnLineMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.85, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3WarnFill = new THREE.Mesh(unitLenPlane, c3WarnFillMat);
        c3WarnFill.rotation.x = -Math.PI * 0.5; c3WarnFill.position.y = 0.052;
        c3WarnFill.scale.set(width, length, 1);
        var warnThread = new THREE.Mesh(unitBeamCyl, c3WarnLineMat);
        warnThread.position.y = 1.08;
        warnThread.scale.set(0.036, 0.036, length);
        ch3WarnGrp.add(c3WarnFill, warnThread);
        c3TetherScaleNodes.push({ obj: c3WarnFill, mode: 'planeW', w: width }, { obj: warnThread, mode: 'cyl', rad: 0.036 });

        // Pulsing textured astral indigo-violet high-voltage plasma sheath + single razor ice-violet central filament (eliminates rigid triple white rods!)
        c3BeamOuterMat = new THREE.MeshBasicMaterial({
          map: trailTex3, color: 0x4f46e5, transparent: true, opacity: 0.64,
          blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false
        });
        c3BeamInnerMat = new THREE.MeshBasicMaterial({ color: 0xc7d2fe, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false });
        c3TetherSheathInst = new THREE.InstancedMesh(unitBeamCyl, c3BeamOuterMat, 1);
        c3TetherCoreInst = new THREE.InstancedMesh(unitBeamCyl, c3BeamInnerMat, 1);
        c3Dummy.position.set(0, 1.05, 0); c3Dummy.rotation.set(0, 0, 0);
        c3Dummy.scale.set(0.16, 0.16, length); c3Dummy.updateMatrix(); c3TetherSheathInst.setMatrixAt(0, c3Dummy.matrix);
        c3Dummy.scale.set(0.024, 0.024, length); c3Dummy.updateMatrix(); c3TetherCoreInst.setMatrixAt(0, c3Dummy.matrix);
        c3TetherSheathInst.instanceMatrix.needsUpdate = true;
        c3TetherCoreInst.instanceMatrix.needsUpdate = true;

        // 14 Dancing jagged high-voltage indigo-violet plasma lightning arc segments weaving violently along the tether
        c3TetherArcsInst = new THREE.InstancedMesh(
          sharedGeo('c3_teth_arc_seg_v2', function () { return new THREE.BoxGeometry(0.032, 0.032, 1.0); }),
          sharedMat('c3_teth_arc_mat_v2', function () { return new THREE.MeshBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.90, blending: THREE.AdditiveBlending, depthWrite: false }); }),
          14
        );
        // 8 Dual-endpoint high-voltage discharge sparks crackling at both obelisk anchor ends!
        c3TetherSparksInst = new THREE.InstancedMesh(
          sharedGeo('c3_teth_end_spk', function () { return new THREE.OctahedronGeometry(0.095, 0); }),
          sharedMat('c3_teth_spk_mat_v2', function () { return new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.94, blending: THREE.AdditiveBlending, depthWrite: false }); }),
          8
        );
        var tFloor = new THREE.Mesh(unitLenPlane, sharedMat('c3_teth_fl_mat_v2', function () {
          return new THREE.MeshBasicMaterial({ color: 0x3730a3, transparent: true, opacity: 0.30, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
        }));
        tFloor.rotation.x = -Math.PI * 0.5; tFloor.position.y = 0.062;
        tFloor.scale.set(width * 0.68, length, 1);
        ch3EruptGrp.add(c3TetherSheathInst, c3TetherCoreInst, c3TetherArcsInst, c3TetherSparksInst, tFloor);
        c3TetherScaleNodes.push({ obj: tFloor, mode: 'planeW', w: width * 0.68 });
      } else if (trapType === 'ch3_orrery_sweep') {
        // 4. Ch3-4 Sunken Observatory Rotating Prism Sweep (Phase 4B.4: Ice-Blue-Violet High-Contrast Warning Wedge + Twin Bright Cyan-Blue Edge Rails + Multi-Layer Flowing Plasma Energy Cannon w/ Coaxial Pulse Waves & End/Edge Sparks — ZERO Fluorescent Tube!)
        c3IdleMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
        var prismAnchor = new THREE.Mesh(sharedGeo('c3_os_anc', function () { return new THREE.OctahedronGeometry(0.24, 0); }), sharedMat('c3_os_pmat_b', function () {
          return new THREE.MeshStandardMaterial({ color: 0xd6e1f2, emissive: 0x38bdf8, emissiveIntensity: 1.05, roughness: 0.18, metalness: 0.92 });
        }));
        prismAnchor.position.set(0, 1.35, 1.45);
        ch3IdleGrp.add(prismAnchor);

        // Warn (1.5s): Translucent ice-blue-violet wedge + twin luminous cyan-blue boundary lines (high hue contrast vs silver floor rings!)
        c3WarnFillMat = new THREE.MeshBasicMaterial({ color: 0x3898ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3WarnLineMat = new THREE.MeshBasicMaterial({ color: 0x5eeeff, transparent: true, opacity: 0.88, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        var wedgeGeo = sharedGeo('c3_os_wedge_' + Math.round(length * 10), function () {
          var sh = new THREE.Shape();
          var segs = 12;
          sh.moveTo(0, 0);
          for (var wi = 0; wi <= segs; wi++) {
            var wa = (wi / segs) * sweepDelta;
            sh.lineTo(Math.sin(wa) * length, Math.cos(wa) * length);
          }
          sh.closePath();
          return new THREE.ShapeGeometry(sh);
        });
        c3SweepWedge = new THREE.Mesh(wedgeGeo, c3WarnFillMat);
        c3SweepWedge.rotation.x = Math.PI * 0.5;
        c3SweepWedge.position.y = 0.056;
        // Twin bright cyan-blue border lines (start angle 0 + end angle sweepDelta) batched into 1 InstancedMesh!
        var edgeUnitGeo = sharedGeo('c3_os_edge_u_' + Math.round(length * 10), function () {
          var g = new THREE.PlaneGeometry(0.16, length);
          g.translate(0, -length * 0.5, 0);
          return g;
        });
        var edgeInst = new THREE.InstancedMesh(edgeUnitGeo, c3WarnLineMat, 2);
        c3Dummy.position.set(0, 0.068, 0); c3Dummy.rotation.set(-Math.PI * 0.5, 0, 0); c3Dummy.scale.set(1, 1, 1); c3Dummy.updateMatrix(); edgeInst.setMatrixAt(0, c3Dummy.matrix);
        c3Dummy.rotation.set(-Math.PI * 0.5, 0, sweepDelta); c3Dummy.updateMatrix(); edgeInst.setMatrixAt(1, c3Dummy.matrix);
        edgeInst.instanceMatrix.needsUpdate = true;
        ch3WarnGrp.add(c3SweepWedge, edgeInst);

        // Erupt: Razor high-energy silver-white core (r=0.048) + pulsing translucent astral indigo-cyan plasma sheath (r=0.20, textured wave) + 4 sliding axial plasma energy wave rings + 8 end & edge sparks!
        c3SweepBeamGrp = new THREE.Group();
        c3BeamOuterMat = new THREE.MeshBasicMaterial({
          map: trailTex3, color: 0x5c7cfa, transparent: true, opacity: 0.64,
          blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false
        });
        c3BeamInnerMat = new THREE.MeshBasicMaterial({ color: 0xeef7ff, transparent: true, opacity: 0.94, blending: THREE.AdditiveBlending, depthWrite: false });
        var swSheath = new THREE.Mesh(sharedGeo('c3_os_sh_plasma_' + Math.round(length * 10), function () {
          var g = new THREE.CylinderGeometry(0.18, 0.19, length, 10, 1, true);
          g.rotateX(Math.PI * 0.5); g.translate(0, 0, length * 0.5);
          return g;
        }), c3BeamOuterMat);
        swSheath.position.y = 0.95;
        var swCore = new THREE.Mesh(sharedGeo('c3_os_cr_plasma_' + Math.round(length * 10), function () {
          var g = new THREE.CylinderGeometry(0.048, 0.048, length, 6, 1, true);
          g.rotateX(Math.PI * 0.5); g.translate(0, 0, length * 0.5);
          return g;
        }), c3BeamInnerMat);
        swCore.position.y = 0.95;
        var swFloor = new THREE.Mesh(sharedGeo('c3_os_fl_plasma_' + Math.round(length * 10), function () {
          var g = new THREE.PlaneGeometry(width * 0.56, length);
          g.translate(0, -length * 0.5, 0);
          return g;
        }), sharedMat('c3_os_fl_mat', function () {
          return new THREE.MeshBasicMaterial({ color: 0x4f6bff, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
        }));
        swFloor.rotation.x = -Math.PI * 0.5; swFloor.position.y = 0.066;
        // 4 Flowing Coaxial Plasma Energy Wave Rings gliding rapidly along beam axis (breaks up static fluorescent-tube silhouette!)
        c3PlasmaRingsInst = new THREE.InstancedMesh(
          sharedGeo('c3_os_pring', function () { return new THREE.TorusGeometry(0.23, 0.028, 5, 14); }),
          sharedMat('c3_os_prmat', function () { return new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.82, blending: THREE.AdditiveBlending, depthWrite: false }); }),
          4
        );
        // 8 Gliding Edge & Muzzle/Tip Energy Sparks
        c3SweepSparksInst = new THREE.InstancedMesh(
          sharedGeo('c3_sw_spk', function () { return new THREE.OctahedronGeometry(0.072, 0); }),
          sharedMat('c3_sw_spk_mat', function () { return new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.94, blending: THREE.AdditiveBlending, depthWrite: false }); }),
          8
        );
        c3SweepBeamGrp.add(swSheath, swCore, swFloor, c3PlasmaRingsInst, c3SweepSparksInst);
        ch3EruptGrp.add(c3SweepBeamGrp);
      } else if (trapType === 'ch3_spire_ripple') {
        // 5. Ch3-5 Central Star-Well Expanding Void Ripple Ring (Style B)
        c3IdleMat = new THREE.MeshBasicMaterial({ color: 0x4f46e5, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
        var wellIdleRing = new THREE.Mesh(sharedGeo('c3_sr_idle', function () { return new THREE.RingGeometry(innerR - 0.18, innerR + 0.08, 32); }), c3IdleMat);
        wellIdleRing.rotation.x = -Math.PI * 0.5; wellIdleRing.position.y = 0.030;
        ch3IdleGrp.add(wellIdleRing);

        c3WarnLineMat = new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.78, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3WarnFillMat = new THREE.MeshBasicMaterial({ color: 0x6c7cff, transparent: true, opacity: 0.30, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3WarnFill = new THREE.Mesh(sharedGeo('c3_sr_warn', function () { return new THREE.RingGeometry(innerR - 0.1, innerR + 0.95, 36); }), c3WarnFillMat);
        c3WarnFill.rotation.x = -Math.PI * 0.5; c3WarnFill.position.y = 0.054;
        var wRimS = new THREE.Mesh(sharedGeo('c3_sr_wrim', function () { return new THREE.RingGeometry(innerR + 0.84, innerR + 0.98, 36); }), c3WarnLineMat);
        wRimS.rotation.x = -Math.PI * 0.5; wRimS.position.y = 0.060;
        ch3WarnGrp.add(c3WarnFill, wRimS);

        c3RippleCrestMat = new THREE.MeshBasicMaterial({ color: 0xe8f2ff, transparent: true, opacity: 0.90, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3RippleWakeMat = new THREE.MeshBasicMaterial({ color: 0x6c7cff, transparent: true, opacity: 0.52, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3RippleCrest = new THREE.Mesh(sharedGeo('c3_sr_crest', function () { return new THREE.RingGeometry(0.92, 1.00, 44); }), c3RippleCrestMat);
        c3RippleCrest.rotation.x = -Math.PI * 0.5; c3RippleCrest.position.y = 0.14;
        c3RippleWake = new THREE.Mesh(sharedGeo('c3_sr_wake', function () { return new THREE.RingGeometry(0.76, 0.94, 44); }), c3RippleWakeMat);
        c3RippleWake.rotation.x = -Math.PI * 0.5; c3RippleWake.position.y = 0.08;
        ch3EruptGrp.add(c3RippleWake, c3RippleCrest);
      } else {
        // 6. Ch3-9 Boss Sanctum Dynamic Astral Rift Sigil (Style B)
        ch3IdleGrp.visible = false;
        c3WarnLineMat = new THREE.MeshBasicMaterial({ map: starTex3, color: 0xdbeafe, transparent: true, opacity: 0.80, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3WarnFillMat = new THREE.MeshBasicMaterial({ color: 0x4f46e5, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
        c3WarnFill = new THREE.Mesh(sharedGeo('c3_ss_wf_' + Math.round(r * 10), function () { return new THREE.CircleGeometry(r, 28); }), c3WarnFillMat);
        c3WarnFill.rotation.x = -Math.PI * 0.5; c3WarnFill.position.y = 0.048;
        var sigStar = new THREE.Mesh(sharedGeo('c3_ss_st_' + Math.round(r * 10), function () { return new THREE.PlaneGeometry(r * 2.1, r * 2.1); }), c3WarnLineMat);
        sigStar.rotation.x = -Math.PI * 0.5; sigStar.position.y = 0.058;
        ch3WarnGrp.add(c3WarnFill, sigStar);

        c3BeamOuterMat = new THREE.MeshBasicMaterial({ map: glowTex3, color: 0x6c7cff, transparent: true, opacity: 0.74, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3BeamInnerMat = new THREE.MeshBasicMaterial({ map: glowTex3, color: 0xe8f2ff, transparent: true, opacity: 0.84, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3BeamOuter = new THREE.Mesh(sharedGeo('c3_ss_bo_' + Math.round(r * 10), function () { return new THREE.CylinderGeometry(r * 0.34, r * 0.85, 3.6, 12, 1, true); }), c3BeamOuterMat);
        c3BeamOuter.position.y = 1.8;
        c3BeamInner = new THREE.Mesh(sharedGeo('c3_ss_bi_' + Math.round(r * 10), function () { return new THREE.CylinderGeometry(r * 0.16, r * 0.45, 2.8, 10, 1, true); }), c3BeamInnerMat);
        c3BeamInner.position.y = 1.4;
        c3ShockMat = new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.82, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        c3ShockRing = new THREE.Mesh(sharedGeo('c3_ss_sr', function () { return new THREE.RingGeometry(0.78, 1.0, 28); }), c3ShockMat);
        c3ShockRing.rotation.x = -Math.PI * 0.5; c3ShockRing.position.y = 0.074;
        ch3EruptGrp.add(c3BeamOuter, c3BeamInner, c3ShockRing);
      }

      grp.add(ch3IdleGrp, ch3WarnGrp, ch3EruptGrp);
      if (tracker) tracker.track(grp);

      function setLength(newLen) {
        if (!newLen || newLen <= 0.1) return;
        length = newLen;
        for (var ti2 = 0; ti2 < c3TetherScaleNodes.length; ti2++) {
          var nd = c3TetherScaleNodes[ti2];
          if (nd.mode === 'planeW') nd.obj.scale.set(nd.w, length, 1);
          else if (nd.mode === 'cyl') nd.obj.scale.set(nd.rad, nd.rad, length);
        }
        if (c3TetherSheathInst && c3TetherCoreInst) {
          c3Dummy.position.set(0, 1.05, 0); c3Dummy.rotation.set(0, 0, 0);
          c3Dummy.scale.set(0.16, 0.16, length); c3Dummy.updateMatrix(); c3TetherSheathInst.setMatrixAt(0, c3Dummy.matrix);
          c3Dummy.scale.set(0.024, 0.024, length); c3Dummy.updateMatrix(); c3TetherCoreInst.setMatrixAt(0, c3Dummy.matrix);
          c3TetherSheathInst.instanceMatrix.needsUpdate = true;
          c3TetherCoreInst.instanceMatrix.needsUpdate = true;
        }
      }

      function setPhase3(phase, progress) {
        c3Clock += 0.016;
        var pr = NS.utils.clamp(progress || 0, 0, 1);
        if (phase === 'warn') {
          ch3IdleGrp.visible = (trapType !== 'ch3_sanctum_sigil' && trapType !== 'ch3_constellation_strike');
          ch3WarnGrp.visible = true;
          ch3EruptGrp.visible = false;
          if (c3IdleMat) c3IdleMat.opacity = 0.42 + Math.sin(c3Clock * 12) * 0.14;
          if (c3WarnFillMat) c3WarnFillMat.opacity = 0.16 + pr * 0.26;
          if (c3WarnLineMat) c3WarnLineMat.opacity = 0.52 + Math.sin(c3Clock * 16) * 0.22 + pr * 0.20;
          if (trapType === 'ch3_constellation_strike' || trapType === 'ch3_sanctum_sigil') {
            if (c3WarnFill) {
              var scW = 0.22 + pr * 0.78;
              c3WarnFill.scale.set(scW, scW, 1);
            }
            if (!c3TowerWarnBeam) ch3WarnGrp.rotation.y = c3Clock * 0.35;
            else syncTowerBeamTransform();
          } else if (trapType === 'ch3_spire_ripple' && c3WarnFill) {
            var pW = 0.92 + Math.sin(c3Clock * 14) * 0.08;
            c3WarnFill.scale.set(pW, pW, 1);
          }
        } else if (phase === 'erupt') {
          ch3IdleGrp.visible = false;
          ch3WarnGrp.visible = (trapType === 'ch3_orrery_sweep');
          if (c3WarnFillMat && trapType === 'ch3_orrery_sweep') c3WarnFillMat.opacity = 0.12;
          ch3EruptGrp.visible = true;
          var rise3 = pr < 0.14 ? (pr / 0.14) : 1.0;
          var fade3 = pr > 0.80 ? Math.max(0.10, (1 - pr) / 0.20) : 1.0;
          var env3 = rise3 * fade3;
          if (c3BeamOuterMat) c3BeamOuterMat.opacity = 0.74 * env3;
          if (c3BeamInnerMat) c3BeamInnerMat.opacity = 0.88 * env3;
          if (c3BeamOuter && (trapType === 'ch3_constellation_strike' || trapType === 'ch3_sanctum_sigil')) {
            c3BeamOuter.scale.set(0.85 + Math.sin(c3Clock * 18) * 0.12, 0.75 + 0.25 * env3, 0.85 + Math.sin(c3Clock * 18) * 0.12);
            c3BeamOuter.rotation.y += 0.04;
          }
          if (c3BeamInner && (trapType === 'ch3_constellation_strike' || trapType === 'ch3_sanctum_sigil')) {
            c3BeamInner.rotation.y -= 0.06;
          }
          if (c3ShockRing && c3ShockMat) {
            if (trapType === 'ch3_constellation_strike') {
              c3ShockRing.rotation.z += 0.05;
              c3ShockMat.opacity = 0.72 * env3;
            } else {
              var sR3 = Math.max(0.3, pr * r * 1.15);
              c3ShockRing.scale.set(sR3, sR3, 1);
              c3ShockMat.opacity = (1 - pr) * 0.84;
            }
          }
          if (c3SparkInst) {
            for (var s3 = 0; s3 < 6; s3++) {
              var a3 = (s3 / 6) * Math.PI * 2 + c3Clock * 2.2;
              var cy3 = (c3Clock * 1.6 + s3 * 0.166) % 1.0;
              c3Dummy.position.set(Math.cos(a3) * r * 0.55, 0.3 + cy3 * 4.2, Math.sin(a3) * r * 0.55);
              c3Dummy.rotation.set(c3Clock * 4, a3, 0);
              var ss3 = Math.sin(cy3 * Math.PI) * env3;
              c3Dummy.scale.set(ss3, ss3, ss3);
              c3Dummy.updateMatrix();
              c3SparkInst.setMatrixAt(s3, c3Dummy.matrix);
            }
            c3SparkInst.instanceMatrix.needsUpdate = true;
          }
          if (c3TetherSheathInst && c3TetherCoreInst) {
            var sPulse = 0.135 + Math.abs(Math.sin(c3Clock * 18)) * 0.065;
            var cPulse = 0.022 + Math.abs(Math.sin(c3Clock * 26)) * 0.008;
            c3Dummy.position.set(Math.sin(c3Clock * 22) * 0.015, 1.05, 0);
            c3Dummy.rotation.set(0, 0, 0);
            c3Dummy.scale.set(sPulse, sPulse, length); c3Dummy.updateMatrix(); c3TetherSheathInst.setMatrixAt(0, c3Dummy.matrix);
            c3Dummy.scale.set(cPulse, cPulse, length); c3Dummy.updateMatrix(); c3TetherCoreInst.setMatrixAt(0, c3Dummy.matrix);
            c3TetherSheathInst.instanceMatrix.needsUpdate = true;
            c3TetherCoreInst.instanceMatrix.needsUpdate = true;
          }
          if (c3TetherArcsInst) {
            var arcStep = Math.floor(c3Clock * 18);
            var segCount = 14;
            var segDz = length / segCount;
            var prevX = 0, prevY = 1.05;
            for (var ai3 = 0; ai3 < segCount; ai3++) {
              var z0 = ai3 * segDz;
              var z1 = (ai3 + 1) * segDz;
              var isLast = (ai3 === segCount - 1);
              var hA = texHash(ai3 + 3, arcStep, 83);
              var hB = texHash(ai3 + 17, arcStep, 89);
              var altSign = (ai3 % 2 === 0) ? 1 : -1;
              var nextX = isLast ? 0 : (altSign * (0.18 + hB * 0.30));
              var nextY = isLast ? 1.05 : (1.05 + ((ai3 % 3) - 1) * 0.28 + (hA - 0.5) * 0.22);
              var dxS = nextX - prevX, dyS = nextY - prevY, dzS = z1 - z0;
              var segLen = Math.sqrt(dxS * dxS + dyS * dyS + dzS * dzS);
              _tVecA.set(dxS, dyS, dzS).normalize();
              _tVecB.set(0, 0, 1);
              _tQuat.setFromUnitVectors(_tVecB, _tVecA);
              c3Dummy.position.set((prevX + nextX) * 0.5, (prevY + nextY) * 0.5, (z0 + z1) * 0.5);
              c3Dummy.quaternion.copy(_tQuat);
              c3Dummy.scale.set(1.0 + hA * 0.55, 1.0 + hB * 0.55, segLen * 1.04);
              c3Dummy.updateMatrix();
              c3TetherArcsInst.setMatrixAt(ai3, c3Dummy.matrix);
              prevX = nextX; prevY = nextY;
            }
            c3TetherArcsInst.instanceMatrix.needsUpdate = true;
          }
          if (c3TetherSparksInst) {
            for (var esp = 0; esp < 8; esp++) {
              var isEndB = esp >= 4;
              var eIdx = esp % 4;
              var eAng = c3Clock * 8.5 + eIdx * 1.57 + (isEndB ? 0.8 : 0);
              var eRad = 0.14 + Math.abs(Math.sin(c3Clock * 16 + esp * 1.9)) * 0.22;
              var eZ = isEndB ? (length - 0.18 + Math.cos(eAng) * 0.14) : (0.18 + Math.cos(eAng) * 0.14);
              var eY = 1.05 + Math.sin(eAng) * 0.48;
              var eSc = (0.75 + Math.abs(Math.sin(c3Clock * 20 + esp)) * 0.72) * env3;
              c3Dummy.position.set(Math.cos(eAng) * eRad, eY, eZ);
              c3Dummy.rotation.set(c3Clock * 7, eAng, c3Clock * 5);
              c3Dummy.scale.set(eSc, eSc, eSc * 1.45);
              c3Dummy.updateMatrix();
              c3TetherSparksInst.setMatrixAt(esp, c3Dummy.matrix);
            }
            c3TetherSparksInst.instanceMatrix.needsUpdate = true;
          }
          if (c3SweepBeamGrp) {
            c3SweepBeamGrp.rotation.y = pr * sweepDelta;
            if (c3BeamOuterMat) c3BeamOuterMat.opacity = (0.54 + Math.sin(c3Clock * 20) * 0.14) * env3;
            if (c3PlasmaRingsInst) {
              for (var pri2 = 0; pri2 < 4; pri2++) {
                var prf = (c3Clock * 2.1 + pri2 * 0.25) % 1.0;
                var prSc = (0.78 + Math.sin(prf * Math.PI) * 0.52) * env3;
                c3Dummy.position.set(0, 0.95, 0.45 + prf * (length - 0.8));
                c3Dummy.rotation.set(0, 0, c3Clock * 6 + pri2);
                c3Dummy.scale.set(prSc, prSc, prSc * 1.6);
                c3Dummy.updateMatrix();
                c3PlasmaRingsInst.setMatrixAt(pri2, c3Dummy.matrix);
              }
              c3PlasmaRingsInst.instanceMatrix.needsUpdate = true;
            }
            if (c3SweepSparksInst) {
              for (var sws = 0; sws < 8; sws++) {
                var swf = (c3Clock * 1.6 + sws * 0.125) % 1.0;
                var isEndSpark = (sws >= 6);
                var zPos = isEndSpark ? (sws === 6 ? (0.4 + Math.sin(c3Clock * 14) * 0.25) : (length - 0.35 + Math.cos(c3Clock * 12) * 0.25)) : (0.6 + swf * (length - 0.9));
                var sideS = (sws % 2 === 0 ? 1 : -1) * (isEndSpark ? (0.28 + Math.sin(c3Clock * 16 + sws) * 0.12) : (0.20 + Math.sin(c3Clock * 9 + sws) * 0.08));
                c3Dummy.position.set(sideS, 0.95 + Math.cos(c3Clock * 8 + sws) * 0.18, zPos);
                c3Dummy.rotation.set(c3Clock * 6, sws, c3Clock * 4);
                var swsc = (isEndSpark ? 1.45 : (Math.sin(swf * Math.PI) * 1.25)) * env3;
                c3Dummy.scale.set(swsc, swsc, swsc * 1.4);
                c3Dummy.updateMatrix();
                c3SweepSparksInst.setMatrixAt(sws, c3Dummy.matrix);
              }
              c3SweepSparksInst.instanceMatrix.needsUpdate = true;
            }
          }
          if (c3RippleCrest && c3RippleWake) {
            var curRad3 = innerR + pr * (outerR - innerR);
            c3RippleCrest.scale.set(curRad3, curRad3, 1);
            c3RippleWake.scale.set(curRad3, curRad3, 1);
            if (c3RippleCrestMat) c3RippleCrestMat.opacity = 0.88 * env3;
            if (c3RippleWakeMat) c3RippleWakeMat.opacity = 0.52 * env3;
          }
        } else {
          ch3IdleGrp.visible = (trapType !== 'ch3_sanctum_sigil' && !(trapType === 'ch3_constellation_strike' && c3TowerX !== null));
          ch3WarnGrp.visible = false;
          ch3EruptGrp.visible = false;
          if (c3IdleMat) c3IdleMat.opacity = 0.18 + Math.sin(c3Clock * 2.6) * 0.05;
        }
      }

      return {
        group: grp,
        trapType: trapType,
        shape: isRing ? 'ring' : (isSweep ? 'sweep' : (isRect ? 'rect' : 'circle')),
        hasCastIronGrate: false,
        hasOctagonalGrate: false,
        hasNatural3LayerFire: false,
        beamSheathRadius: isSweep ? 0.18 : (trapType === 'ch3_obelisk_tether' ? 0.16 : null),
        beamCoreRadius: isSweep ? 0.048 : (trapType === 'ch3_obelisk_tether' ? 0.024 : null),
        tetherCoreRadius: trapType === 'ch3_obelisk_tether' ? 0.024 : null,
        hasPlasmaArcTether: trapType === 'ch3_obelisk_tether' && !!c3TetherArcsInst,
        hasEndpointSparks: trapType === 'ch3_obelisk_tether' && !!c3TetherSparksInst,
        hasIceVioletWarn: isSweep,
        hasPlasmaSheathWave: isSweep && !!c3PlasmaRingsInst,
        getLayerTopY: function () { return trapType === 'ch3_void_fissure' ? 0.195 : 0.052; },
        isWarnRingVisible: function () { return !!ch3WarnGrp.visible; },
        isGrateVisible: function () { return false; },
        setLength: setLength,
        syncTowerBeam: syncTowerBeamTransform,
        setPhase: setPhase3
      };
    }

    var ironFrameMat = sharedMat('lv_cast_iron_v2', function () {
      return new THREE.MeshStandardMaterial({ color: 0x3b4250, roughness: 0.28, metalness: 0.88 });
    });
    var ironRimMat = sharedMat('lv_cast_rim_v2', function () {
      return new THREE.MeshStandardMaterial({ color: 0x8d99ac, roughness: 0.22, metalness: 0.92 });
    });
    var brassNozMat = sharedMat('lv_brass_noz', function () {
      return new THREE.MeshStandardMaterial({ color: 0xd4a448, roughness: 0.24, metalness: 0.88 });
    });
    var valveRedMat = sharedMat('lv_valve_red', function () {
      return new THREE.MeshStandardMaterial({ color: 0xc82333, roughness: 0.34, metalness: 0.65 });
    });

    var grateGroup = new THREE.Group();
    grateGroup.name = isRect ? (trapType + '_fixture') : 'cast_iron_grate';
    var warnOuter = null;
    var warnOuterMat = null;
    var warnFill = null;
    var warnFillMat = null;
    var eruptGroup = new THREE.Group();
    eruptGroup.visible = false;
    var idleCoreMat = null;
    var shockRingMesh = null;
    var shockRingMat = null;
    var flamePlanes = [];
    var flameMatOuter = null;
    var flameMatInner = null;
    var smokePuffs = [];
    var smokeMat = null;
    var sparkInst = null;
    var sparkSeeds = [];
    var steamPlanes = [];
    var steamMatA = null;
    var steamMatB = null;
    var alignEruptMesh = null;
    var dummyM = new THREE.Object3D();

    var flameTex = getSoftVfxTexture(THREE, 'vfx_flame_wisp', tracker);
    var flameTongueTex = getSoftVfxTexture(THREE, 'vfx_flame_tongue', tracker);
    var glowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
    var rcSurgeInst = null;
    var rcWarnInst = null;
    var rcCurPhase = 'idle';
    var smokeTex = getSoftVfxTexture(THREE, 'vfx_heat_smoke', tracker);

    if (trapType === 'steam_jet' || trapType === 'astral_beam') {
      var isAstralBeam = (trapType === 'astral_beam');
      if (!o.batchedNozzle) {
        var nozBox = new THREE.Mesh(sharedGeo('sj_noz_box', function () { return new THREE.BoxGeometry(0.92, 0.86, 0.56); }), isAstralBeam ? brassNozMat : ironFrameMat);
        nozBox.position.set(0, 0.62, -0.18);
        var nozTube = new THREE.Mesh(sharedGeo('sj_noz_tube', function () { return new THREE.CylinderGeometry(0.28, 0.34, 0.68, 8); }), brassNozMat);
        nozTube.rotation.x = Math.PI * 0.5;
        nozTube.position.set(0, 0.68, 0.24);
        var nozWheel = new THREE.Mesh(sharedGeo('sj_noz_wh', function () { return new THREE.TorusGeometry(0.28, 0.05, 5, 10); }), isAstralBeam ? sharedMat('lv_void_prism', function () { return new THREE.MeshStandardMaterial({ color: 0xc084fc, emissive: 0x9333ea, emissiveIntensity: 1.35, roughness: 0.18 }); }) : valveRedMat);
        nozWheel.position.set(0, 1.18, -0.12);
        grateGroup.add(nozBox, nozTube, nozWheel);
      }

      // Phase 4B.3 CRITICAL 180° FIX: PlaneGeometry + rotation.x = -PI/2 maps local -Y to +Z!
      // Translating by -length * 0.5 aligns warnFill & coreStrip 1:1 with puffInst (+Z) and damage rectangle (+Z)!
      warnFillMat = new THREE.MeshBasicMaterial({ color: isAstralBeam ? 0xc084fc : 0x7dd3fc, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false });
      warnFill = new THREE.Mesh(sharedGeo('sj_wfill_v2_' + Math.round(length * 10) + '_' + Math.round(width * 10), function () {
        var g = new THREE.PlaneGeometry(width, length);
        g.translate(0, -length * 0.5, 0);
        return g;
      }), warnFillMat);
      warnFill.rotation.x = -Math.PI * 0.5;
      warnFill.position.y = 0.054;
      warnFill.visible = false;

      // Reuse warnFill for warnOuter to eliminate 4 duplicate DrawCalls in Ch2-4!
      warnOuterMat = warnFillMat;
      warnOuter = warnFill;

      steamMatA = new THREE.MeshBasicMaterial({
        map: glowTex, color: isAstralBeam ? 0xc084fc : 0xf1f5f9, transparent: true, opacity: 0.80,
        side: THREE.DoubleSide, blending: isAstralBeam ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false
      });
      steamMatB = new THREE.MeshBasicMaterial({
        color: isAstralBeam ? 0xfde047 : 0xe2eef8, transparent: true, opacity: 0.66,
        blending: isAstralBeam ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false
      });
      var coreStrip = new THREE.Mesh(sharedGeo('sj_core_v2_' + Math.round(length * 10), function () {
        var g = new THREE.PlaneGeometry(width * 0.92, length);
        g.translate(0, -length * 0.5, 0);
        return g;
      }), steamMatA);
      coreStrip.rotation.x = -Math.PI * 0.5;
      coreStrip.position.y = 0.66;
      eruptGroup.add(coreStrip);
      alignEruptMesh = coreStrip;

      var puffGeo = sharedGeo('sj_puff_sph', function () { return new THREE.IcosahedronGeometry(0.56, 1); });
      var puffInst = new THREE.InstancedMesh(puffGeo, steamMatB, 10);
      for (var sp = 0; sp < 10; sp++) {
        steamPlanes.push({ frac: sp / 10, lat: ((sp % 3) - 1) * width * 0.24, yOff: 0.68 + (sp % 2) * 0.26 });
      }
      puffInst.userData = { isSteamPuffInst: true };
      eruptGroup.add(puffInst);
      sparkInst = puffInst;
    } else if (trapType === 'radial_channel' || trapType === 'void_radial_channel') {
      // Phase 4B.4 Ch2-5 3-State High-Contrast Molten Lava Firewall (Idle dark-crimson cooled embers -> Warn 1-DC batched orange-gold corridor + caution rails & preheat sparks -> Active 1-DC billowing 3D lava firewall surging outward!)
      var isVoidRad = (trapType === 'void_radial_channel');
      idleCoreMat = null;

      // Batch floor warning corridor + 2 pulsing caution side rails + 6 rising preheat embers into ONE InstancedMesh (1 DC per warning channel -> saves 4 DC in Ch2-5!)
      warnOuterMat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false
      });
      warnFillMat = warnOuterMat;
      rcWarnInst = new THREE.InstancedMesh(sharedGeo('rc_unit_box', function () { return new THREE.BoxGeometry(1, 1, 1); }), warnOuterMat, 9);
      var rcWColFill = new THREE.Color(isVoidRad ? 0x7c3aed : 0xb44800);
      var rcWColRail = new THREE.Color(isVoidRad ? 0xf5d0fe : 0xffd54f);
      var rcWColSpk = new THREE.Color(isVoidRad ? 0xffffff : 0xfff3c4);
      rcWarnInst.setColorAt(0, rcWColFill);
      rcWarnInst.setColorAt(1, rcWColRail);
      rcWarnInst.setColorAt(2, rcWColRail);
      for (var wci = 0; wci < 6; wci++) rcWarnInst.setColorAt(3 + wci, rcWColSpk);
      if (rcWarnInst.instanceColor) rcWarnInst.instanceColor.needsUpdate = true;
      rcWarnInst.visible = false;
      warnFill = rcWarnInst;
      warnOuter = rcWarnInst;

      flameMatOuter = new THREE.MeshBasicMaterial({
        map: flameTongueTex, color: 0xffffff, transparent: true, opacity: 0.92,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
      });
      flameMatInner = null;
      // Single batched InstancedMesh (1 DC!) per erupting channel: 1 molten floor river + 14 tall crossed 3D billowing flame-wall curtains + 5 leaping high-heat sparks!
      var rcPlaneGeo = sharedGeo('rc_unit_plane', function () { return new THREE.PlaneGeometry(1, 1); });
      rcSurgeInst = new THREE.InstancedMesh(rcPlaneGeo, flameMatOuter, 20);
      var rcColBase = new THREE.Color(isVoidRad ? 0x9333ea : 0xff5212);
      var rcColMid = new THREE.Color(isVoidRad ? 0xc084fc : 0xff8c1a);
      var rcColHot = new THREE.Color(isVoidRad ? 0xfde047 : 0xffd54f);
      var rcColSpk = new THREE.Color(isVoidRad ? 0xffffff : 0xfff5cc);
      rcSurgeInst.setColorAt(0, rcColBase);
      for (var rci0 = 0; rci0 < 7; rci0++) {
        rcSurgeInst.setColorAt(1 + rci0 * 2, rci0 % 2 === 0 ? rcColMid : rcColBase);
        rcSurgeInst.setColorAt(2 + rci0 * 2, rcColHot);
      }
      for (var rcs0 = 0; rcs0 < 5; rcs0++) {
        rcSurgeInst.setColorAt(15 + rcs0, rcColSpk);
      }
      if (rcSurgeInst.instanceColor) rcSurgeInst.instanceColor.needsUpdate = true;
      eruptGroup.add(rcSurgeInst);
      alignEruptMesh = null;
    } else {
      var grateR = r * ((trapType === 'canal_surge' || trapType === 'void_surge') ? 0.68 : 0.56);
      idleCoreMat = new THREE.MeshBasicMaterial({
        color: isCh3Trap ? (trapType === 'void_surge' ? 0x7e22ce : 0x581c87) : (trapType === 'canal_surge' ? 0xd94e0c : 0xa3320d),
        transparent: true,
        opacity: (trapType === 'canal_surge' || trapType === 'void_surge') ? 0.42 : 0.30,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      var idleCore = new THREE.Mesh(
        sharedGeo('lv_ember_' + Math.round(grateR * 10), function () { return new THREE.CircleGeometry(grateR * 0.88, 8); }),
        idleCoreMat
      );
      idleCore.rotation.x = -Math.PI * 0.5;
      idleCore.position.y = 0.024;

      var collarMesh = new THREE.Mesh(
        sharedGeo('lv_collar_' + Math.round(grateR * 10), function () { return new THREE.TorusGeometry(grateR, 0.11, 5, 8); }),
        (trapType === 'anvil_shock' || isCh3Trap) ? brassNozMat : ironRimMat
      );
      collarMesh.rotation.x = Math.PI * 0.5;
      collarMesh.scale.set(1, 1, 0.58);
      collarMesh.position.y = 0.045;

      var unitBarGeo = sharedGeo('lv_unit_bar', function () { return new THREE.BoxGeometry(1.0, 0.06, 0.11); });
      var barsInst = new THREE.InstancedMesh(unitBarGeo, ironFrameMat, 6);
      for (var bi = -2; bi <= 2; bi++) {
        var off = bi * (grateR * 0.34);
        var chordScale = Math.max(0.45, Math.sqrt(Math.max(0.1, 1 - (off / grateR) * (off / grateR)))) * grateR * 1.72;
        dummyM.position.set(0, 0.054, off);
        dummyM.rotation.set(0, 0, 0);
        dummyM.scale.set(chordScale, 1, 1);
        dummyM.updateMatrix();
        barsInst.setMatrixAt(bi + 2, dummyM.matrix);
      }
      dummyM.position.set(0, 0.060, 0);
      dummyM.rotation.set(0, Math.PI * 0.5, 0);
      dummyM.scale.set(grateR * 1.78, 1.08, 1.08);
      dummyM.updateMatrix();
      barsInst.setMatrixAt(5, dummyM.matrix);
      barsInst.instanceMatrix.needsUpdate = true;
      grateGroup.add(idleCore, collarMesh, barsInst);

      warnOuterMat = new THREE.MeshBasicMaterial({
        color: isCh3Trap ? (trapType === 'astral_pulse' ? 0xfde047 : 0xc084fc) : (trapType === 'anvil_shock' ? 0xf59e0b : 0xff5722),
        transparent: true,
        opacity: 0.76,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      warnOuter = new THREE.Mesh(
        sharedGeo('lv_wout_thin_' + Math.round(r * 10), function () { return new THREE.RingGeometry(r * 0.94, r * 1.00, 32); }),
        warnOuterMat
      );
      warnOuter.rotation.x = -Math.PI * 0.5;
      warnOuter.position.y = 0.062;
      warnOuter.visible = false;

      warnFillMat = new THREE.MeshBasicMaterial({
        color: isCh3Trap ? 0x9333ea : (trapType === 'anvil_shock' ? 0xf97316 : 0xff5722),
        transparent: true,
        opacity: 0.20,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      warnFill = new THREE.Mesh(
        sharedGeo('lv_wfill_' + Math.round(r * 10), function () { return new THREE.CircleGeometry(r * 0.94, 28); }),
        warnFillMat
      );
      warnFill.rotation.x = -Math.PI * 0.5;
      warnFill.position.y = 0.056;
      warnFill.visible = false;

      var emberCore = new THREE.Mesh(
        sharedGeo('lv_core3_' + Math.round(r * 10), function () { return new THREE.CircleGeometry(r * 0.78, 20); }),
        new THREE.MeshBasicMaterial({
          map: glowTex,
          color: isCh3Trap ? 0x9333ea : 0xd9480f,
          transparent: true,
          opacity: 0.68,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      emberCore.rotation.x = -Math.PI * 0.5;
      emberCore.position.y = 0.068;
      eruptGroup.add(emberCore);

      flameMatOuter = new THREE.MeshBasicMaterial({
        map: glowTex,
        color: isCh3Trap ? 0xa855f7 : 0xea580c,
        transparent: true,
        opacity: 0.76,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      flameMatInner = new THREE.MeshBasicMaterial({
        map: glowTex,
        color: isCh3Trap ? 0xfde047 : 0xf59e0b,
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      var outerShroud = new THREE.Mesh(
        sharedGeo('lv_shroud_out_' + Math.round(r * 10), function () { return new THREE.CylinderGeometry(r * 0.26, r * 0.78, 3.15, 12, 1, true); }),
        flameMatOuter
      );
      outerShroud.position.y = 1.56;
      outerShroud.userData = { baseY: 1.56, baseSx: 1, baseSy: 1, phase: 0 };
      var innerShroud = new THREE.Mesh(
        sharedGeo('lv_shroud_in_' + Math.round(r * 10), function () { return new THREE.CylinderGeometry(r * 0.14, r * 0.48, 2.25, 10, 1, true); }),
        flameMatInner
      );
      innerShroud.position.y = 1.12;
      innerShroud.userData = { baseY: 1.12, baseSx: 1, baseSy: 1, phase: 1.8 };
      eruptGroup.add(outerShroud, innerShroud);
      flamePlanes.push(outerShroud, innerShroud);

      smokeMat = new THREE.MeshBasicMaterial({
        map: glowTex,
        color: isCh3Trap ? 0x2e1065 : 0x2c1b18,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      var smp = new THREE.Mesh(sharedGeo('lv_smoke_disc_' + Math.round(r * 10), function () { return new THREE.CircleGeometry(r * 0.92, 14); }), smokeMat);
      smp.rotation.x = -Math.PI * 0.5;
      smp.position.y = 2.65;
      smp.userData = { baseY: 2.65, phase: 0.5 };
      eruptGroup.add(smp);
      smokePuffs.push(smp);

      var spkGeo = sharedGeo('lv_ember_spk', function () { return new THREE.OctahedronGeometry(0.085, 0); });
      var spkMat = sharedMat(isCh3Trap ? 'lv_void_spk_mat' : 'lv_ember_spk_mat', function () { return new THREE.MeshBasicMaterial({ color: isCh3Trap ? 0xe9d5ff : 0xffab40 }); });
      sparkInst = new THREE.InstancedMesh(spkGeo, spkMat, 7);
      for (var sk = 0; sk < 7; sk++) {
        var ska = (sk / 7) * Math.PI * 2;
        sparkSeeds.push({ ang: ska, rad: r * (0.22 + (sk % 3) * 0.24), phase: sk * 0.143 });
      }
      eruptGroup.add(sparkInst);

      if (trapType === 'anvil_shock' || trapType === 'astral_pulse') {
        shockRingMat = new THREE.MeshBasicMaterial({
          color: isCh3Trap ? 0xfde047 : 0xff8c1a,
          transparent: true,
          opacity: 0.84,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        shockRingMesh = new THREE.Mesh(
          sharedGeo('lv_shock_ring', function () { return new THREE.RingGeometry(0.76, 1.00, 32); }),
          shockRingMat
        );
        shockRingMesh.rotation.x = -Math.PI * 0.5;
        shockRingMesh.position.y = 0.08;
        eruptGroup.add(shockRingMesh);
      }
    }

    grp.add(grateGroup, warnFill, eruptGroup);
    if (warnOuter && warnOuter !== warnFill) grp.add(warnOuter);
    if (tracker) tracker.track(grp);

    var clock = 0;
    function setPhase(phase, progress) {
      clock += 0.016;
      rcCurPhase = phase || 'idle';
      var pr = NS.utils.clamp(progress || 0, 0, 1);
      if (phase === 'warn') {
        if (idleCoreMat) {
          idleCoreMat.color.setHex(isCh3Trap ? 0xa855f7 : 0xea580c);
          idleCoreMat.opacity = 0.65 + Math.sin(clock * 14) * 0.18;
        }
        warnOuter.visible = true;
        warnFill.visible = true;
        eruptGroup.visible = false;
        if (isRect) {
          warnFill.scale.set(1, 0.15 + pr * 0.85, 1);
        } else {
          var sc = 0.18 + pr * 0.82;
          warnFill.scale.set(sc, sc, 1);
        }
        if (rcWarnInst) {
          warnFill.scale.set(1, 1, 1);
          var pulseW = 0.5 + 0.5 * Math.sin(clock * (14 + pr * 16));
          warnOuterMat.opacity = 0.42 + pr * 0.28 + pulseW * 0.24;
          var curLenW = Math.max(0.4, length * (0.20 + pr * 0.80));
          // Instance 0: floor warning corridor fill; Instances 1-2: twin pulsing orange-gold side caution rails!
          dummyM.position.set(0, 0.056, curLenW * 0.5); dummyM.rotation.set(0, 0, 0); dummyM.scale.set(width * 0.96, 0.014, curLenW); dummyM.updateMatrix(); rcWarnInst.setMatrixAt(0, dummyM.matrix);
          dummyM.position.set(-width * 0.48, 0.072, curLenW * 0.5); dummyM.scale.set(0.11, 0.045, curLenW); dummyM.updateMatrix(); rcWarnInst.setMatrixAt(1, dummyM.matrix);
          dummyM.position.set(width * 0.48, 0.072, curLenW * 0.5); dummyM.updateMatrix(); rcWarnInst.setMatrixAt(2, dummyM.matrix);
          // 6 Rising preheat glowing sparks bubbling up along the trough!
          for (var wsi = 0; wsi < 6; wsi++) {
            var wCyc = (clock * (1.8 + pr * 1.4) + wsi * 0.17) % 1.0;
            var wz = 0.6 + (wsi / 5.5) * (length - 1.2);
            var wx = Math.sin(wsi * 2.3 + clock * 4) * (width * 0.32);
            var wsS = Math.sin(wCyc * Math.PI) * (0.14 + pr * 0.10);
            dummyM.position.set(wx, 0.10 + wCyc * (0.85 + pr * 0.75), wz);
            dummyM.rotation.set(clock * 6 + wsi, clock * 5, wsi);
            dummyM.scale.set(wsS, wsS * 1.8, wsS);
            dummyM.updateMatrix();
            rcWarnInst.setMatrixAt(3 + wsi, dummyM.matrix);
          }
          rcWarnInst.instanceMatrix.needsUpdate = true;
        } else {
          warnFillMat.opacity = 0.14 + pr * 0.20;
          warnOuterMat.opacity = 0.56 + Math.sin(clock * 16) * 0.18;
        }
      } else if (phase === 'erupt') {
        if (idleCoreMat) {
          idleCoreMat.color.setHex(isCh3Trap ? 0xe879f9 : 0xff7a1a);
          idleCoreMat.opacity = 0.86;
        }
        warnOuter.visible = !rcWarnInst;
        if (warnFill !== warnOuter) warnFill.visible = false;
        else warnFill.scale.set(1, 1, 1);
        eruptGroup.visible = true;
        var rise = pr < 0.16 ? (pr / 0.16) : 1.0;
        var fade = pr > 0.78 ? Math.max(0.12, (1 - pr) / 0.22) : 1.0;
        var envA = rise * fade;

        if (rcSurgeInst) {
          if (flameMatOuter) flameMatOuter.opacity = 0.90 * envA;
          // Surge outward wave front from central smelter -> outer rim!
          var frontZ = Math.min(1.0, pr / 0.26);
          dummyM.position.set(0, 0.12, length * 0.5 * frontZ);
          dummyM.rotation.set(-Math.PI * 0.5, 0, 0);
          dummyM.scale.set(width * 1.24, Math.max(0.4, length * frontZ), 1);
          dummyM.updateMatrix();
          rcSurgeInst.setMatrixAt(0, dummyM.matrix);
          for (var rf2 = 0; rf2 < 7; rf2++) {
            var fracZ = (rf2 + 0.45) / 7;
            var fz2 = 0.55 + fracZ * (length - 0.95);
            var localRise = NS.utils.clamp((frontZ * 1.18 - fracZ) * 4.5, 0, 1);
            var hWave = (1.75 + Math.sin(clock * 15 + rf2 * 1.45) * 0.42 + (1 - fracZ) * 0.45) * envA * localRise;
            var wCurt = width * (0.98 + Math.cos(clock * 11 + rf2) * 0.10);
            dummyM.position.set(Math.sin(rf2 * 2.1 + clock * 5) * 0.12, hWave * 0.52, fz2);
            dummyM.rotation.set(0, 0.42 + Math.sin(clock * 4 + rf2) * 0.16, 0);
            dummyM.scale.set(wCurt, Math.max(0.01, hWave), 1);
            dummyM.updateMatrix();
            rcSurgeInst.setMatrixAt(1 + rf2 * 2, dummyM.matrix);
            dummyM.position.set(-Math.sin(rf2 * 1.7 + clock * 5) * 0.12, hWave * 0.48, fz2 + 0.14);
            dummyM.rotation.set(0, -0.42 - Math.cos(clock * 4.5 + rf2) * 0.16, 0);
            dummyM.scale.set(wCurt * 0.82, Math.max(0.01, hWave * 0.92), 1);
            dummyM.updateMatrix();
            rcSurgeInst.setMatrixAt(2 + rf2 * 2, dummyM.matrix);
          }
          for (var rks = 0; rks < 5; rks++) {
            var sCyc = (clock * 2.4 + rks * 0.21) % 1.0;
            var szK = 0.8 + ((rks + 0.5) / 5) * (length - 1.4);
            var sxK = Math.sin(clock * 7 + rks * 2.4) * (width * 0.36);
            var sSz = Math.sin(sCyc * Math.PI) * 0.52 * envA;
            dummyM.position.set(sxK, 0.95 + sCyc * 2.25, szK);
            dummyM.rotation.set(0, clock * 3 + rks, Math.sin(clock * 8 + rks) * 0.35);
            dummyM.scale.set(sSz * 0.72, sSz * 1.35, 1);
            dummyM.updateMatrix();
            rcSurgeInst.setMatrixAt(15 + rks, dummyM.matrix);
          }
          rcSurgeInst.instanceMatrix.needsUpdate = true;
        } else if (trapType === 'steam_jet' || trapType === 'astral_beam') {
          if (steamMatA) steamMatA.opacity = 0.76 * envA;
          if (steamMatB) steamMatB.opacity = 0.58 * envA;
          if (sparkInst) {
            for (var spi = 0; spi < steamPlanes.length; spi++) {
              var sdP = steamPlanes[spi];
              var flow = ((clock * 1.85 + sdP.frac) % 1.0);
              var scP = (0.55 + flow * 1.15) * envA;
              dummyM.position.set(sdP.lat * (0.5 + flow * 0.8), sdP.yOff + flow * 0.35, 0.35 + flow * (length - 0.5));
              dummyM.rotation.set(flow * 4.2, flow * 3.1, spi);
              dummyM.scale.set(scP * 1.25, scP * 0.82, scP * 1.35);
              dummyM.updateMatrix();
              sparkInst.setMatrixAt(spi, dummyM.matrix);
            }
            sparkInst.instanceMatrix.needsUpdate = true;
          }
        } else {
          if (flameMatOuter) flameMatOuter.opacity = 0.78 * envA;
          if (flameMatInner) flameMatInner.opacity = 0.68 * envA;
          if (smokeMat) smokeMat.opacity = 0.24 * envA;
          for (var fi = 0; fi < flamePlanes.length; fi++) {
            var fm = flamePlanes[fi];
            var ud = fm.userData || {};
            if (ud.baseSy) {
              var wave = 0.86 + Math.sin(clock * 19 + (ud.phase || 0)) * 0.16;
              fm.scale.set(ud.baseSx * (0.94 + Math.cos(clock * 14 + fi) * 0.08), ud.baseSy * wave * envA, 1);
              fm.position.y = ud.baseY * (0.7 + 0.3 * envA) + Math.sin(clock * 11 + fi) * 0.14;
              fm.rotation.y += (fi % 2 === 0 ? 0.032 : -0.028);
            }
          }
          for (var smi = 0; smi < smokePuffs.length; smi++) {
            var smO = smokePuffs[smi];
            if (smO.userData && smO.userData.baseY) {
              var smCyc = (clock * 0.85 + smO.userData.phase) % 1.0;
              smO.position.y = 2.0 + smCyc * 1.85;
              smO.rotation.y += 0.015;
            }
          }
          if (sparkInst) {
            for (var ski = 0; ski < sparkSeeds.length; ski++) {
              var sd = sparkSeeds[ski];
              var scyc = (clock * 1.65 + sd.phase) % 1.0;
              var ang = sd.ang + scyc * 1.4;
              var sr = sd.rad * (0.75 + scyc * 0.55);
              var ss = Math.sin(scyc * Math.PI) * 1.25 * envA;
              dummyM.position.set(Math.cos(ang) * sr, 0.35 + scyc * 3.4, Math.sin(ang) * sr);
              dummyM.rotation.set(scyc * 5, ang, 0);
              dummyM.scale.set(ss, ss, ss);
              dummyM.updateMatrix();
              sparkInst.setMatrixAt(ski, dummyM.matrix);
            }
            sparkInst.instanceMatrix.needsUpdate = true;
          }
          if (shockRingMesh && shockRingMat) {
            var shScale = Math.max(0.25, pr * r * 1.12);
            shockRingMesh.scale.set(shScale, shScale, 1);
            shockRingMat.opacity = (1 - pr) * 0.85;
          }
        }
      } else {
        if (idleCoreMat) {
          idleCoreMat.color.setHex(isCh3Trap ? (trapType === 'void_surge' ? 0x7e22ce : 0x581c87) : (trapType === 'canal_surge' ? 0xd94e0c : 0x9a2c12));
          idleCoreMat.opacity = ((trapType === 'canal_surge' || trapType === 'void_surge') ? 0.36 : 0.22) + Math.sin(clock * 3.0) * 0.06;
        }
        warnOuter.visible = false;
        warnFill.visible = false;
        eruptGroup.visible = false;
      }
    }

    function getAlignmentCheck() {
      grp.updateMatrixWorld(true);
      var orig = new THREE.Vector3(grp.position.x, 0, grp.position.z);
      var fwd = new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing)).normalize();
      var prevScaleY = warnFill ? warnFill.scale.y : 1;
      if (warnFill) { warnFill.scale.set(1, 1, 1); warnFill.updateMatrixWorld(true); }
      var wCenter = new THREE.Vector3();
      if (warnFill) {
        var wb = new THREE.Box3().setFromObject(warnFill);
        wb.getCenter(wCenter);
      }
      if (warnFill) { warnFill.scale.set(1, prevScaleY, 1); warnFill.updateMatrixWorld(true); }
      var eCenter = new THREE.Vector3();
      if (alignEruptMesh) {
        alignEruptMesh.updateMatrixWorld(true);
        var eb = new THREE.Box3().setFromObject(alignEruptMesh);
        eb.getCenter(eCenter);
      } else {
        eCenter.copy(orig).addScaledVector(fwd, length * 0.5);
      }
      var dmgCenter = orig.clone().addScaledVector(fwd, length * 0.5);
      var wDir = wCenter.clone().sub(orig); wDir.y = 0;
      var eDir = eCenter.clone().sub(orig); eDir.y = 0;
      var dirDot = (wDir.lengthSq() > 1e-4 && eDir.lengthSq() > 1e-4) ? wDir.normalize().dot(eDir.normalize()) : 1;
      var dmgDot = (wDir.lengthSq() > 1e-4) ? wDir.dot(fwd) : 1;
      var centerErr = Math.hypot(wCenter.x - eCenter.x, wCenter.z - eCenter.z);
      var dmgErr = Math.hypot(wCenter.x - dmgCenter.x, wCenter.z - dmgCenter.z);
      return {
        dirDot: Number(Math.min(dirDot, dmgDot).toFixed(4)),
        centerErr: Number(Math.max(centerErr, dmgErr).toFixed(4)),
        warnCenter: { x: Number(wCenter.x.toFixed(2)), z: Number(wCenter.z.toFixed(2)) },
        eruptCenter: { x: Number(eCenter.x.toFixed(2)), z: Number(eCenter.z.toFixed(2)) },
        dmgCenter: { x: Number(dmgCenter.x.toFixed(2)), z: Number(dmgCenter.z.toFixed(2)) }
      };
    }

    return {
      group: grp,
      trapType: trapType,
      shape: isRect ? 'rect' : 'circle',
      hasCastIronGrate: true,
      hasNatural3LayerFire: true,
      has3DFirewall: !!rcSurgeInst,
      has3StateFirewall: !!(rcSurgeInst && rcWarnInst),
      getRadialStateInfo: function () { return { phase: rcCurPhase, has3DFirewall: !!rcSurgeInst, hasWarnSparks: !!rcWarnInst, instances: rcSurgeInst ? rcSurgeInst.count : 0 }; },
      isWarnRingVisible: function () { return !!warnOuter.visible; },
      isGrateVisible: function () { return !!grateGroup.visible; },
      getAlignmentCheck: getAlignmentCheck,
      setPhase: setPhase
    };
  }

  // Endless outer forest terrain + multi-tier instanced pine woodland + distant boulder/ruin silhouettes dissolving cleanly into FogExp2!
  function buildOuterForestHorizon(THREE, tracker, envGroup, opts) {
    var o = opts || {};
    var arenaR = o.arenaR || 12.6;
    var seed = o.seed || 501;

    // 1. Massive outer dark woodland ground skirt eliminating the pitch-black void drop-off!
    var skirtMat = new THREE.MeshStandardMaterial({
      color: o.skirtColor !== undefined ? o.skirtColor : 0x131b1a,
      roughness: 0.96,
      metalness: 0.02
    });
    var skirt = new THREE.Mesh(new THREE.RingGeometry(arenaR + 0.55, 68, 44), skirtMat);
    skirt.rotation.x = -Math.PI * 0.5;
    skirt.position.y = -0.10;
    skirt.receiveShadow = true;
    envGroup.add(skirt);

    // 2. Natural beveled earth/rock curb transition rim wrapping the circular combat clearing
    var curbMat = new THREE.MeshStandardMaterial({
      color: o.curbColor !== undefined ? o.curbColor : 0x262e2c,
      roughness: 0.94,
      metalness: 0.05
    });
    var curb = new THREE.Mesh(new THREE.TorusGeometry(arenaR + 1.28, 0.34, 6, 44), curbMat);
    curb.rotation.x = Math.PI * 0.5;
    curb.scale.set(1, 1, 0.42);
    curb.position.y = -0.04;
    curb.receiveShadow = true;
    envGroup.add(curb);

    // 3. Dense 3-tier staggered irregular faceted pine woodland (42 trees in 4 InstancedMesh draw calls!)
    buildInstancedPineRing(THREE, tracker, envGroup, 42, arenaR + 2.3, arenaR + 17.5, o.trunkColor || 0x23170e, o.leafColor || 0x132c21, seed);
    envGroup.userData.has3TierFacetedPines = true;

    // 4. Distant dark boulder & ruin silhouette outcrops fading naturally into fog (1 InstancedMesh!)
    var rockCount = 20;
    var rockGeo = new THREE.DodecahedronGeometry(1.45, 0);
    var rockMat = new THREE.MeshStandardMaterial({ color: o.rockColor || 0x1d2528, roughness: 0.95, metalness: 0.04 });
    var imRocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    var dummy = new THREE.Object3D();
    for (var i = 0; i < rockCount; i++) {
      var h1 = texHash(i, 3, seed + 77);
      var h2 = texHash(i, 4, seed + 77);
      var a = (i / rockCount) * Math.PI * 2 + (h1 - 0.5) * 0.3;
      var rad = arenaR + 3.6 + h2 * 14.5;
      var sx = 0.8 + h1 * 1.45;
      var sy = 0.7 + h2 * 1.65;
      dummy.position.set(Math.cos(a) * rad, sy * 0.55 - 0.2, Math.sin(a) * rad);
      dummy.rotation.set(h1 * 0.4, a, h2 * 0.4);
      dummy.scale.set(sx, sy, sx * (0.7 + h2 * 0.5));
      dummy.updateMatrix();
      imRocks.setMatrixAt(i, dummy.matrix);
    }
    imRocks.instanceMatrix.needsUpdate = true;
    envGroup.add(imRocks);
  }

  // Phase 4B.5: Deterministically perturbed faceted pine canopy & broken slanted ruin pillar builders (100% deterministic texHash!)
  function createIrregularPineTierGeo(THREE, radius, height, segs, seed) {
    var g = new THREE.ConeGeometry(radius, height, segs, 2);
    var pos = g.attributes && g.attributes.position;
    if (pos) {
      for (var vi = 0; vi < pos.count; vi++) {
        var vx = pos.getX(vi), vy = pos.getY(vi), vz = pos.getZ(vi);
        var r2 = Math.sqrt(vx * vx + vz * vz);
        if (r2 > 0.05) {
          var ang = Math.atan2(vz, vx);
          var bucket = Math.round(((ang + Math.PI) / (Math.PI * 2)) * segs) % segs;
          var hR = texHash(bucket + 3, vy > 0 ? 7 : 2, seed);
          var hY = texHash(bucket + 9, vy > 0 ? 11 : 5, seed);
          var rScale = 0.80 + hR * 0.42;
          pos.setXYZ(vi, vx * rScale, vy + (hY - 0.5) * height * 0.16, vz * rScale);
        }
      }
      pos.needsUpdate = true;
      g.computeVertexNormals();
    }
    return g;
  }

  function createBrokenRuinedPillarGeo(THREE, topR, botR, height, radialSegs, slantAmp, seed) {
    var g = new THREE.CylinderGeometry(topR, botR, height, radialSegs, 3);
    var pos = g.attributes && g.attributes.position;
    var halfH = height * 0.5;
    if (pos) {
      for (var vi = 0; vi < pos.count; vi++) {
        var vx = pos.getX(vi), vy = pos.getY(vi), vz = pos.getZ(vi);
        var tY = (vy + halfH) / Math.max(0.01, height); // 0 at base, 1 at top
        if (tY > 0.62) {
          var ang = Math.atan2(vz, vx);
          var bucket = Math.round(((ang + Math.PI) / (Math.PI * 2)) * radialSegs) % radialSegs;
          var chip = (texHash(bucket, 4, seed || 19) - 0.5) * 0.16;
          var slantY = (vx / Math.max(0.05, topR)) * (slantAmp || 0.34) + (vz / Math.max(0.05, topR)) * ((slantAmp || 0.34) * 0.45);
          var topWeight = (tY - 0.62) / 0.38;
          var rTrim = 1.0 - topWeight * 0.10 + chip * topWeight * 0.5;
          pos.setXYZ(vi, vx * rTrim, vy + (slantY + chip * 0.85) * topWeight, vz * rTrim);
        }
      }
      pos.needsUpdate = true;
      g.computeVertexNormals();
    }
    return g;
  }

  // ==================== INSTANCED MESH SCATTER & IRREGULAR GROUND DECALS (LOW DRAW-CALL MOBILE PERF) ====================
  function buildInstancedPineRing(THREE, tracker, envGroup, count, innerR, outerR, trunkColor, leafColor, seedOffset) {
    var dummy = new THREE.Object3D();
    var sd = seedOffset || 1;
    var trunkGeo = new THREE.CylinderGeometry(0.20, 0.36, 1.9, 6);
    var tier1Geo = createIrregularPineTierGeo(THREE, 1.56, 1.95, 6, sd + 11);
    var tier2Geo = createIrregularPineTierGeo(THREE, 1.24, 1.72, 6, sd + 23);
    var tier3Geo = createIrregularPineTierGeo(THREE, 0.84, 1.48, 5, sd + 37);
    var trunkMat = new THREE.MeshStandardMaterial({ color: trunkColor || 0x2c1d13, roughness: 0.92, metalness: 0.04 });
    var deepPineCol = new THREE.Color(leafColor || 0x163126);
    var midPineCol = deepPineCol.clone().offsetHSL(0.012, 0.06, 0.055);
    var leafDarkMat = new THREE.MeshStandardMaterial({ color: deepPineCol, roughness: 0.90, metalness: 0.03 });
    var leafMidMat = new THREE.MeshStandardMaterial({ color: midPineCol, roughness: 0.86, metalness: 0.04 });

    var imTrunk = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    var imC1 = new THREE.InstancedMesh(tier1Geo, leafDarkMat, count);
    var imC2 = new THREE.InstancedMesh(tier2Geo, leafMidMat, count);
    var imC3 = new THREE.InstancedMesh(tier3Geo, leafDarkMat, count);

    for (var i = 0; i < count; i++) {
      var h1 = texHash(i, 1, sd);
      var h2 = texHash(i, 2, sd);
      var h3 = texHash(i, 3, sd + 5);
      var ang = (i / count) * Math.PI * 2 + (h1 - 0.5) * 0.28;
      var rad = innerR + h2 * (outerR - innerR);
      var sc = 0.85 + h1 * 0.60;
      var px = Math.cos(ang) * rad;
      var pz = Math.sin(ang) * rad;
      var leanX = (h2 - 0.5) * 0.08;
      var leanZ = (h1 - 0.5) * 0.08;

      dummy.position.set(px, 0.92 * sc, pz);
      dummy.rotation.set(leanX, ang, leanZ);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      imTrunk.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px + (h3 - 0.5) * 0.14, 1.98 * sc, pz);
      dummy.rotation.set(leanX, ang, leanZ);
      dummy.scale.set(sc * (0.94 + h3 * 0.16), sc, sc * (0.94 + h2 * 0.16));
      dummy.updateMatrix();
      imC1.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px - (h3 - 0.5) * 0.12, 2.94 * sc, pz + (h1 - 0.5) * 0.10);
      dummy.rotation.set(leanX * 1.1, ang + 0.65, leanZ * 1.1);
      dummy.scale.set(sc * (0.92 + h2 * 0.15), sc, sc * (0.92 + h1 * 0.15));
      dummy.updateMatrix();
      imC2.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px, 3.84 * sc, pz);
      dummy.rotation.set(leanX * 0.8, ang + 1.35, leanZ * 0.8);
      dummy.scale.set(sc, sc * (0.92 + h3 * 0.20), sc);
      dummy.updateMatrix();
      imC3.setMatrixAt(i, dummy.matrix);
    }
    imTrunk.instanceMatrix.needsUpdate = true;
    imC1.instanceMatrix.needsUpdate = true;
    imC2.instanceMatrix.needsUpdate = true;
    imC3.instanceMatrix.needsUpdate = true;
    envGroup.add(imTrunk, imC1, imC2, imC3);
  }

  function buildInstancedGroundScatter(THREE, tracker, envGroup, opts) {
    var o = opts || {};
    var seed = o.seed || 7;
    var maxR = o.maxR || 11.2;
    var minR = o.minR || 2.0;
    var dummy = new THREE.Object3D();

    // 1. Subtle crushed stones / pebbles (InstancedMesh, natural dark stone scale)
    var pebbleCount = o.pebbleCount !== undefined ? o.pebbleCount : 34;
    if (pebbleCount > 0) {
      var pebGeo = new THREE.DodecahedronGeometry(0.10, 0);
      var pebMat = new THREE.MeshStandardMaterial({ color: o.pebbleColor || 0x2f3744, roughness: 0.92, metalness: 0.06 });
      var imPeb = new THREE.InstancedMesh(pebGeo, pebMat, pebbleCount);
      for (var i = 0; i < pebbleCount; i++) {
        var h1 = texHash(i, 3, seed);
        var h2 = texHash(i, 4, seed);
        var h3 = texHash(i, 5, seed);
        var a = h1 * Math.PI * 2;
        var r = minR + Math.sqrt(h2) * (maxR - minR);
        var sx = 0.55 + h3 * 0.85;
        var sy = 0.24 + h1 * 0.30;
        dummy.position.set(Math.cos(a) * r, sy * 0.05, Math.sin(a) * r);
        dummy.rotation.set(h2 * 1.2, h3 * 6.28, h1 * 1.2);
        dummy.scale.set(sx, sy, sx * (0.75 + h2 * 0.4));
        dummy.updateMatrix();
        imPeb.setMatrixAt(i, dummy.matrix);
      }
      imPeb.instanceMatrix.needsUpdate = true;
      envGroup.add(imPeb);
    }

    // 2. Natural fallen leaves / organic moss tufts (InstancedMesh, grounded earthy palette)
    var leafCount = o.leafCount !== undefined ? o.leafCount : 42;
    if (leafCount > 0) {
      var leafGeo = new THREE.CylinderGeometry(0.10, 0.12, 0.02, 5);
      var leafMat = new THREE.MeshStandardMaterial({ color: o.leafColor || 0x304c2c, roughness: 0.94, metalness: 0.02 });
      var imLeaf = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
      for (var j = 0; j < leafCount; j++) {
        var l1 = texHash(j, 7, seed + 13);
        var l2 = texHash(j, 8, seed + 13);
        var l3 = texHash(j, 9, seed + 13);
        var la = l1 * Math.PI * 2;
        var lr = minR + Math.sqrt(l2) * (maxR - minR);
        var lsc = 0.45 + l3 * 0.95;
        dummy.position.set(Math.cos(la) * lr, 0.013, Math.sin(la) * lr);
        dummy.rotation.set(0, l3 * 6.28, 0);
        dummy.scale.set(lsc, 1, lsc * (0.60 + l1 * 0.55));
        dummy.updateMatrix();
        imLeaf.setMatrixAt(j, dummy.matrix);
      }
      imLeaf.instanceMatrix.needsUpdate = true;
      envGroup.add(imLeaf);
    }

    // 3. Soft-feathered glossy rainwater puddles (solid-black grayscale alphaMap eliminates hard oval edge!)
    var puddleCount = o.puddleCount !== undefined ? o.puddleCount : 4;
    if (puddleCount > 0) {
      var pudTex = getRadialGlowTex(THREE, 'puddle_alpha', tracker);
      var pudGeo = new THREE.PlaneGeometry(2.6, 2.2);
      var pudMat = new THREE.MeshStandardMaterial({
        alphaMap: pudTex,
        color: o.puddleColor || 0x162638,
        roughness: 0.16,
        metalness: 0.48,
        transparent: true,
        opacity: 0.28,
        depthWrite: false
      });
      for (var k = 0; k < puddleCount; k++) {
        var p1 = texHash(k, 11, seed + 29);
        var p2 = texHash(k, 12, seed + 29);
        var pa = p1 * Math.PI * 2;
        var pr = 3.2 + p2 * (maxR - 4.4);
        var pud = new THREE.Mesh(pudGeo, pudMat);
        pud.rotation.x = -Math.PI * 0.5;
        pud.rotation.z = p1 * 6.28;
        pud.position.set(Math.cos(pa) * pr, 0.014, Math.sin(pa) * pr);
        pud.scale.set(0.85 + p2 * 0.75, 0.65 + p1 * 0.55, 1);
        envGroup.add(pud);
      }
    }
  }

  function addGroundDecal(THREE, tracker, envGroup, x, z, radius, kind, colorHex, opacity, yOff) {
    var tex = getRadialGlowTex(THREE, kind, tracker);
    var mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: colorHex !== undefined ? colorHex : 0xffffff,
      transparent: true,
      opacity: opacity !== undefined ? opacity : 0.72,
      depthWrite: false
    });
    var plane = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
    plane.rotation.x = -Math.PI * 0.5;
    plane.position.set(x, yOff || 0.013, z);
    envGroup.add(plane);
    return plane;
  }

  // Shared helper for creating a sculpted flickering campfire rig (used by Lobby & Ch1 Camp Variant!)
  function createSculptedCampfireUnit(THREE, tracker, opts) {
    var o = opts || {};
    var scale = o.scale || 1.0;
    var group = new THREE.Group();
    group.scale.set(scale, scale, scale);

    var stonePbr = getProceduralPBRSet(THREE, 'stone_warden', tracker);
    var pitStoneMat = new THREE.MeshStandardMaterial({
      map: stonePbr.map,
      bumpMap: stonePbr.bumpMap,
      bumpScale: 0.06,
      roughnessMap: stonePbr.roughnessMap,
      color: 0x3b424d,
      roughness: 0.94,
      metalness: 0.08
    });
    var woodPbr = getProceduralPBRSet(THREE, 'wood_planks', tracker);
    var charredLogMat = new THREE.MeshStandardMaterial({
      map: woodPbr.map,
      bumpMap: woodPbr.bumpMap,
      bumpScale: 0.05,
      roughnessMap: woodPbr.roughnessMap,
      color: 0x3e2415,
      emissive: 0x3b1204,
      emissiveIntensity: 0.35,
      roughness: 0.92,
      metalness: 0.04
    });

    // Scorched-ash pit decal + soft warm radial fire-bounce ground pool (NO cartoonish yellow ring!)
    addGroundDecal(THREE, tracker, group, 0, 0, 1.45, 'scorch', 0x0b0807, 0.88, 0.015);
    var warmFloorGlow = addGroundDecal(THREE, tracker, group, 0, 0, 3.25, 'soft_halo', 0xff6e1a, 0.32, 0.017);

    // Uneven ash-dusted dark stone ring
    var rockGeo = new THREE.DodecahedronGeometry(0.28, 0);
    for (var i = 0; i < 11; i++) {
      var a = (i / 11) * Math.PI * 2;
      var h = texHash(i, 2, 71);
      var rock = new THREE.Mesh(rockGeo, pitStoneMat);
      rock.position.set(Math.cos(a) * (0.86 + h * 0.10), 0.11 + h * 0.04, Math.sin(a) * (0.86 + h * 0.10));
      rock.rotation.set(h * 1.4, a + h, (1 - h) * 0.8);
      rock.scale.set(1.05 + h * 0.32, 0.58 + h * 0.24, 0.90 + h * 0.25);
      rock.castShadow = true;
      rock.receiveShadow = true;
      group.add(rock);
    }

    // Deep charred ash bed with glowing crimson-amber ember crevices (no pale blown-out flat cap!)
    var coalBedMat = new THREE.MeshStandardMaterial({
      color: 0x1a0905,
      emissive: 0xc22b00,
      emissiveIntensity: 0.72,
      roughness: 0.92
    });
    var coalBed = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 0.13, 12), coalBedMat);
    coalBed.position.y = 0.065;
    group.add(coalBed);

    // Contrasting dark charred coals & glowing red-orange ember chunks
    var darkCharMat = new THREE.MeshStandardMaterial({ color: 0x1e1412, roughness: 0.95 });
    var hotCoalMat = new THREE.MeshBasicMaterial({ color: 0xff5719 });
    for (var c = 0; c < 10; c++) {
      var ca = (c / 10) * Math.PI * 2 + 0.3;
      var ch = texHash(c, 5, 73);
      var chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.11, 0), c % 2 === 0 ? hotCoalMat : darkCharMat);
      chunk.position.set(Math.cos(ca) * (0.18 + ch * 0.36), 0.14, Math.sin(ca) * (0.18 + ch * 0.36));
      chunk.scale.set(1.1, 0.65, 1.0);
      group.add(chunk);
    }

    // Crossed charred firewood logs
    var logGeo = new THREE.CylinderGeometry(0.085, 0.105, 1.18, 6);
    for (var l = 0; l < 5; l++) {
      var log = new THREE.Mesh(logGeo, charredLogMat);
      var la = (l / 5) * Math.PI * 2;
      log.position.set(Math.cos(la) * 0.18, 0.21, Math.sin(la) * 0.18);
      log.rotation.z = Math.PI * 0.38;
      log.rotation.y = la;
      log.castShadow = true;
      group.add(log);
    }

    // Phase 2.11: Soft-Edge AdditiveBlending Layered Flame Tongues + Warm Fake-Bloom Halo (ZERO plastic cones!)
    var campFlameTex = getSoftVfxTexture(THREE, 'vfx_flame_tongue', tracker);
    var campGlowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
    var campHaloMat = new THREE.SpriteMaterial({
      map: campGlowTex, color: 0xff781f, transparent: true, opacity: 0.44,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    var campHalo = new THREE.Sprite(campHaloMat);
    campHalo.position.set(0, 0.85, 0);
    campHalo.scale.set(2.9, 2.6, 1);
    group.add(campHalo);

    var campFlames = [];
    var campFlameConfigs = [
      { x: 0.0, y: 0.72, z: 0.0, sx: 1.05, sy: 1.48, col: 0xffc978, op: 0.94, spd: 11.2, ph: 0.0 },
      { x: 0.16, y: 0.62, z: 0.12, sx: 0.78, sy: 1.18, col: 0xff8a24, op: 0.86, spd: 14.5, ph: 1.4 },
      { x: -0.18, y: 0.60, z: -0.10, sx: 0.76, sy: 1.12, col: 0xff6e18, op: 0.84, spd: 13.1, ph: 2.7 },
      { x: 0.06, y: 0.54, z: -0.15, sx: 0.68, sy: 0.96, col: 0xffb74d, op: 0.88, spd: 16.0, ph: 4.1 },
      { x: 0.0, y: 0.48, z: 0.06, sx: 0.56, sy: 0.84, col: 0xfff3c4, op: 0.92, spd: 18.2, ph: 5.2 }
    ];
    for (var cfi = 0; cfi < campFlameConfigs.length; cfi++) {
      var cfg = campFlameConfigs[cfi];
      var cfMat = new THREE.SpriteMaterial({
        map: campFlameTex, color: cfg.col, transparent: true, opacity: cfg.op,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var cfSp = new THREE.Sprite(cfMat);
      cfSp.position.set(cfg.x, cfg.y, cfg.z);
      cfSp.scale.set(cfg.sx, cfg.sy, 1);
      cfSp.userData = cfg;
      group.add(cfSp);
      campFlames.push(cfSp);
    }

    // Primary flickering warm orange PointLight (intensity + subtle color-temp shift!)
    var baseIntensity = o.lightIntensity || 5.2;
    var fireLight = new THREE.PointLight(0xff7d24, baseIntensity, o.lightDist || 23, 1.32);
    fireLight.position.set(0, 1.52, 0);
    group.add(fireLight);

    // 18 slowly drifting golden-orange soft glow spark motes
    var embers = [];
    var emberMat = new THREE.SpriteMaterial({
      map: campGlowTex, color: 0xffd54f, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    var emberCount = o.emberCount || 18;
    for (var e = 0; e < emberCount; e++) {
      var em = new THREE.Sprite(emberMat);
      var eh = texHash(e, 3, 79);
      em.scale.set(0.16, 0.16, 1);
      em.userData = { phase: e * 0.48, radius: 0.14 + eh * 0.36, speed: 0.65 + (e % 5) * 0.18 };
      group.add(em);
      embers.push(em);
    }

    var fireClock = 0;
    function update(dt, proxBoost) {
      var pb = NS.utils.clamp(proxBoost || 0, 0, 1);
      fireClock += dt * (1.0 + pb * 0.45);
      var f1 = Math.sin(fireClock * 11.5) * 0.12;
      var f2 = Math.cos(fireClock * 19.3) * 0.08;
      var f3 = Math.sin(fireClock * 5.2) * 0.07;
      var flick = f1 + f2 + f3;

      campHalo.scale.set((2.9 + flick * 0.55) * (1 + pb * 0.14), (2.6 + flick * 0.48) * (1 + pb * 0.14), 1);
      campHaloMat.opacity = 0.40 + flick * 0.14 + pb * 0.16;
      for (var cfi2 = 0; cfi2 < campFlames.length; cfi2++) {
        var sp = campFlames[cfi2];
        var d0 = sp.userData;
        var sw = Math.sin(fireClock * d0.spd + d0.ph);
        var cw = Math.cos(fireClock * (d0.spd * 0.72) + d0.ph);
        sp.position.set(d0.x + cw * 0.045, d0.y + sw * 0.055 + pb * 0.08, d0.z + sw * 0.03);
        sp.scale.set(d0.sx * (1 + cw * 0.11 + pb * 0.12), d0.sy * (1 + sw * 0.18 + flick * 0.28 + pb * 0.22), 1);
      }

      fireLight.intensity = baseIntensity * (1.0 + pb * 0.30) + flick * (baseIntensity * 0.28);
      // Warm color-temperature micro-shift between deep ember orange (0xff6e18) and golden amber (0xffa33a)
      var tempT = NS.utils.clamp(0.5 + flick * 1.8 + pb * 0.25, 0, 1);
      fireLight.color.setRGB(1.0, NS.utils.lerp(0.42, 0.62, tempT), NS.utils.lerp(0.10, 0.22, tempT));
      coalBedMat.emissiveIntensity = 0.65 + flick * 0.35 + pb * 0.35;
      warmFloorGlow.material.opacity = 0.34 + flick * 0.10 + pb * 0.14;

      for (var ei = 0; ei < embers.length; ei++) {
        var spark = embers[ei];
        var d = spark.userData;
        var prog = ((fireClock * d.speed + d.phase) % 2.2) / 2.2;
        spark.position.y = 0.34 + prog * (2.75 + pb * 0.65);
        spark.position.x = Math.cos(fireClock * 2.1 + d.phase) * (d.radius + prog * 0.22);
        spark.position.z = Math.sin(fireClock * 2.1 + d.phase) * (d.radius + prog * 0.22);
        var sc = (1 - prog) * (0.14 + pb * 0.05 + Math.sin(fireClock * 14 + d.phase) * 0.06);
        spark.scale.set(sc, sc, 1);
      }
    }

    return { group: group, update: update, light: fireLight };
  }

  // ==================== DIRECTION A MOODY HIGH-CONTRAST CAMPFIRE LOBBY (契印營火營地) ====================
  function createCampfireLobbyScene(scene, tracker) {
    var THREE = window.THREE;
    var envGroup = new THREE.Group();
    envGroup.name = 'campfireLobbyEnvironment';
    var obstacles = [];

    // Deep twilight dark-fantasy sky & matched outer forest fog (smooth horizon fade!)
    scene.background = new THREE.Color(0x0d1322);
    scene.fog = new THREE.FogExp2(0x0d1322, 0.028);
    applyChapterEnvironment(scene, false);

    // Phase 4A.4 High-Contrast Nocturnal Campfire Lobby: crisp oblique moonlight key shadow + warm Campfire PointLight + Contact AO!
    var hemi = new THREE.HemisphereLight(0x5b6fa6, 0x0d1322, 0.30);
    envGroup.add(hemi);

    var moonKey = new THREE.DirectionalLight(0xaad0ff, 1.24);
    moonKey.position.set(11, 14, 7);
    moonKey.castShadow = true;
    moonKey.shadow.mapSize.width = _targetShadowMapSize;
    moonKey.shadow.mapSize.height = _targetShadowMapSize;
    moonKey.shadow.bias = -0.00035;
    if ('normalBias' in moonKey.shadow) moonKey.shadow.normalBias = 0.028;
    moonKey.shadow.camera.near = 3;
    moonKey.shadow.camera.far = 34;
    moonKey.shadow.camera.left = -13.0;
    moonKey.shadow.camera.right = 13.0;
    moonKey.shadow.camera.top = 13.0;
    moonKey.shadow.camera.bottom = -13.0;
    moonKey.shadow.camera.updateProjectionMatrix();
    envGroup.add(moonKey);

    var rimLight = new THREE.DirectionalLight(0x7cc0ff, 0.38);
    rimLight.position.set(-10, 10, -12);
    envGroup.add(rimLight);

    // 1. 營火大廳專屬：大小錯落古堡大石板（零綠色重複點！）
    var arenaR = NS.config.ARENA_RADIUS || 11.2;
    var lobbyPbr = getProceduralPBRSet(THREE, 'floor_lobby_flagstone', tracker);
    var floorMat = new THREE.MeshStandardMaterial({
      map: lobbyPbr.map,
      bumpMap: lobbyPbr.bumpMap,
      bumpScale: 0.028,
      roughnessMap: lobbyPbr.roughnessMap,
      roughness: 0.92,
      metalness: 0.08
    });
    var floor = new THREE.Mesh(new THREE.CircleGeometry(arenaR + 1.35, 48), floorMat);
    floor.rotation.x = -Math.PI * 0.5;
    floor.position.y = 0;
    floor.receiveShadow = true;
    envGroup.add(floor);

    // Endless outer forest terrain + 42 instanced pines + distant rocks fading seamlessly into twilight fog
    buildOuterForestHorizon(THREE, tracker, envGroup, {
      arenaR: arenaR,
      skirtColor: 0x131926,
      curbColor: 0x262d3c,
      trunkColor: 0x24170e,
      leafColor: 0x132820,
      rockColor: 0x1c2333,
      seed: 501
    });

    // Subtle glowing arena boundary ring & vivid training dummy arena ring
    var outerRune = new THREE.Mesh(
      new THREE.RingGeometry(10.88, 11.12, 48),
      new THREE.MeshBasicMaterial({ color: 0xf5c542, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false })
    );
    outerRune.rotation.x = -Math.PI * 0.5;
    outerRune.position.y = 0.018;
    envGroup.add(outerRune);

    var dummyPad = new THREE.Mesh(
      new THREE.RingGeometry(1.42, 1.62, 28),
      new THREE.MeshBasicMaterial({ color: 0xff3b54, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false })
    );
    dummyPad.rotation.x = -Math.PI * 0.5;
    dummyPad.position.set(3.8, 0.019, -1.2);
    envGroup.add(dummyPad);

    // Instanced dark pebbles, warm autumn leaves & soft puddles (NO green moss dots on castle stone!)
    buildInstancedGroundScatter(THREE, tracker, envGroup, {
      seed: 101,
      minR: 2.3,
      maxR: 10.6,
      pebbleCount: 34,
      pebbleColor: 0x2f3644,
      leafCount: 30,
      leafColor: 0x5c3e26,
      puddleCount: 3,
      puddleColor: 0x162436
    });

    // Dramatic Primary Campfire Hub (1 PointLight total for entire lobby environment!)
    var fireUnit = createSculptedCampfireUnit(THREE, tracker, { scale: 1.04, lightIntensity: 5.6, lightDist: 23, emberCount: 18 });
    fireUnit.group.position.set(-2.6, 0, -2.0);
    envGroup.add(fireUnit.group);
    // 1:1 Low solid collider for campfire stone pit (blocks walking into fire, lets arrows fly over!)
    registerCylinderObstacle(THREE, envGroup, obstacles, fireUnit.group, 'lobby_campfire_pit', 'low', 1.22, 0.72);

    // 3 Sculpted Timber Benches with 3-Map PBR wood & stone supports facing the campfire + 1:1 Low colliders!
    var woodPbr = getProceduralPBRSet(THREE, 'wood_planks', tracker);
    var benchWoodMat = new THREE.MeshStandardMaterial({
      map: woodPbr.map,
      bumpMap: woodPbr.bumpMap,
      bumpScale: 0.04,
      roughnessMap: woodPbr.roughnessMap,
      color: 0x99653c,
      roughness: 0.88,
      metalness: 0.06
    });
    var stonePbr = getProceduralPBRSet(THREE, 'stone_warden', tracker);
    var pillarStoneMat = new THREE.MeshStandardMaterial({
      map: stonePbr.map,
      bumpMap: stonePbr.bumpMap,
      bumpScale: 0.055,
      roughnessMap: stonePbr.roughnessMap,
      color: 0x454e5d,
      roughness: 0.92,
      metalness: 0.12
    });
    var ironBandMat = new THREE.MeshStandardMaterial({ color: 0x2a313d, roughness: 0.42, metalness: 0.72 });

    // Batched 3 Sculpted Timber Benches + 8 Weathered Stone Perimeter Pillars & 4 Low Walls (4 InstancedMeshes instead of 35 individual meshes — saves ~45 DrawCalls!)
    var lbDummy = new THREE.Object3D();
    var benchAngles = [0.65, 2.35, 4.15];
    var benchSeatsInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.22, 1.58, 8), benchWoodMat, 3);
    benchSeatsInst.castShadow = true; benchSeatsInst.receiveShadow = true;
    var benchBandsInst = new THREE.InstancedMesh(new THREE.TorusGeometry(0.225, 0.024, 5, 10), ironBandMat, 6);
    var stoneBoxBatch = [];
    var mossCapBatch = [];
    for (var bi = 0; bi < benchAngles.length; bi++) {
      var ba = benchAngles[bi];
      var bxL = -2.6 + Math.cos(ba) * 2.75;
      var bzL = -2.0 + Math.sin(ba) * 2.75;
      var bry = -ba + Math.PI * 0.5;
      var cB = Math.cos(bry), sB = Math.sin(bry);
      lbDummy.position.set(bxL, 0.35, bzL);
      lbDummy.rotation.set(0, bry, Math.PI * 0.5);
      lbDummy.scale.set(1, 1, 1);
      lbDummy.updateMatrix();
      benchSeatsInst.setMatrixAt(bi, lbDummy.matrix);
      for (var bs = 0; bs < 2; bs++) {
        var offX = (bs === 0 ? -0.56 : 0.56);
        var wxB = bxL + cB * offX;
        var wzB = bzL - sB * offX;
        lbDummy.position.set(wxB, 0.35, wzB);
        lbDummy.rotation.set(0, bry + Math.PI * 0.5, 0);
        lbDummy.scale.set(1, 1, 1);
        lbDummy.updateMatrix();
        benchBandsInst.setMatrixAt(bi * 2 + bs, lbDummy.matrix);
        stoneBoxBatch.push([wxB, 0.17, wzB, 0, bry, 0, 0.20, 0.34, 0.34]);
      }
      var bHx = Math.abs(cB) * 0.80 + Math.abs(sB) * 0.24;
      var bHz = Math.abs(sB) * 0.80 + Math.abs(cB) * 0.24;
      obstacles.push({
        id: 'lobby_bench_' + bi, shape: 'box', cover: 'low',
        minX: bxL - bHx, maxX: bxL + bHx, minY: 0, maxY: 0.72, minZ: bzL - bHz, maxZ: bzL + bHz,
        cx: bxL, cz: bzL, halfX: bHx, halfZ: bHz
      });
    }
    benchSeatsInst.instanceMatrix.needsUpdate = true;
    benchBandsInst.instanceMatrix.needsUpdate = true;
    envGroup.add(benchSeatsInst, benchBandsInst);

    var mossCapMat = new THREE.MeshStandardMaterial({ color: 0x26523b, roughness: 0.88 });
    for (var p = 0; p < 8; p++) {
      var pa = (p / 8) * Math.PI * 2 + 0.25;
      var px = Math.cos(pa) * 11.4;
      var pz = Math.sin(pa) * 11.4;
      var h = 2.4 + (p % 3) * 1.15;
      stoneBoxBatch.push([px, h * 0.5, pz, 0, pa, 0, 1.12, h, 1.12]);
      mossCapBatch.push([px, h + 0.05, pz, 0, pa, 0, 1.22, 0.24, 1.22]);
      var pHalf = 0.62;
      obstacles.push({
        id: 'lobby_pillar_' + p, shape: 'box', cover: 'tall',
        minX: px - pHalf, maxX: px + pHalf, minY: 0, maxY: h, minZ: pz - pHalf, maxZ: pz + pHalf,
        cx: px, cz: pz, halfX: pHalf, halfZ: pHalf
      });
      if (p % 2 === 0) {
        var wa = pa + 0.39;
        var wlx = Math.cos(wa) * 11.6, wlz = Math.sin(wa) * 11.6;
        var wry = -wa + Math.PI * 0.5;
        stoneBoxBatch.push([wlx, 0.47, wlz, 0, wry, 0, 2.5, 0.95, 0.55]);
        var wHx = Math.abs(Math.cos(wry)) * 1.25 + Math.abs(Math.sin(wry)) * 0.28;
        var wHz = Math.abs(Math.sin(wry)) * 1.25 + Math.abs(Math.cos(wry)) * 0.28;
        obstacles.push({
          id: 'lobby_wall_' + p, shape: 'box', cover: 'low',
          minX: wlx - wHx, maxX: wlx + wHx, minY: 0, maxY: 0.95, minZ: wlz - wHz, maxZ: wlz + wHz,
          cx: wlx, cz: wlz, halfX: wHx, halfZ: wHz
        });
      }
    }
    var lobbyStoneInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pillarStoneMat, stoneBoxBatch.length);
    lobbyStoneInst.castShadow = true; lobbyStoneInst.receiveShadow = true;
    for (var sbi = 0; sbi < stoneBoxBatch.length; sbi++) {
      var sb = stoneBoxBatch[sbi];
      lbDummy.position.set(sb[0], sb[1], sb[2]);
      lbDummy.rotation.set(sb[3], sb[4], sb[5]);
      lbDummy.scale.set(sb[6], sb[7], sb[8]);
      lbDummy.updateMatrix();
      lobbyStoneInst.setMatrixAt(sbi, lbDummy.matrix);
    }
    lobbyStoneInst.instanceMatrix.needsUpdate = true;
    var lobbyMossInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mossCapMat, mossCapBatch.length);
    for (var mbi = 0; mbi < mossCapBatch.length; mbi++) {
      var mbC = mossCapBatch[mbi];
      lbDummy.position.set(mbC[0], mbC[1], mbC[2]);
      lbDummy.rotation.set(mbC[3], mbC[4], mbC[5]);
      lbDummy.scale.set(mbC[6], mbC[7], mbC[8]);
      lbDummy.updateMatrix();
      lobbyMossInst.setMatrixAt(mbi, lbDummy.matrix);
    }
    lobbyMossInst.instanceMatrix.needsUpdate = true;
    envGroup.add(lobbyStoneInst, lobbyMossInst);

    // Phase 4A.4 Batched Lobby Contact AO (1 InstancedMesh grounding campfire, benches, perimeter pillars & walls!)
    var lobAoSpecs = [[-2.6, -2.0, 2.35], [3.8, -1.2, 1.55]];
    for (var lbi = 0; lbi < obstacles.length; lbi++) {
      var lo = obstacles[lbi];
      if (!lo || lo.id === 'lobby_campfire_pit') continue;
      var lrad = lo.r ? (lo.r * 1.65) : (Math.max(lo.halfX || 0.7, lo.halfZ || 0.7) * 2.15);
      lobAoSpecs.push([lo.cx, lo.cz, Math.min(2.6, Math.max(1.15, lrad))]);
    }
    var lobAoGeo = new THREE.PlaneGeometry(2.0, 2.0);
    lobAoGeo.rotateX(-Math.PI * 0.5);
    var lobAoMat = new THREE.MeshBasicMaterial({
      map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker),
      color: 0x03050a,
      transparent: true,
      opacity: 0.54,
      depthWrite: false
    });
    var imLobAo = new THREE.InstancedMesh(lobAoGeo, lobAoMat, lobAoSpecs.length);
    var lobDummy = new THREE.Object3D();
    for (var lai = 0; lai < lobAoSpecs.length; lai++) {
      lobDummy.position.set(lobAoSpecs[lai][0], 0.017, lobAoSpecs[lai][1]);
      lobDummy.rotation.set(0, 0, 0);
      lobDummy.scale.set(lobAoSpecs[lai][2], 1, lobAoSpecs[lai][2]);
      lobDummy.updateMatrix();
      imLobAo.setMatrixAt(lai, lobDummy.matrix);
    }
    imLobAo.instanceMatrix.needsUpdate = true;
    envGroup.add(imLobAo);

    var lobbyFeatureTags = {
      floorTexKey: 'floor_lobby_flagstone',
      hasSoftDirShadow: true,
      hasContactAO: true,
      isLobby: true
    };
    envGroup.userData.sceneFeatureTags = lobbyFeatureTags;

    scene.add(envGroup);
    if (tracker) tracker.track(envGroup);

    function update(dt) {
      fireUnit.update(dt);
    }

    function dispose() {
      if (tracker) tracker.release(envGroup);
      else { scene.remove(envGroup); disposeObject3D(envGroup); }
    }

    return {
      group: envGroup,
      sceneVariant: 'lobby_campfire',
      sceneName: '契印營火營地',
      floorTexKey: 'floor_lobby_flagstone',
      sceneFeatureTags: lobbyFeatureTags,
      campfirePos: { x: -2.6, z: -2.0 },
      dummyPos: { x: 3.8, z: -1.2 },
      obstacles: obstacles,
      update: update,
      setPortalOpen: function () {},
      setAmbushState: function () {},
      dispose: dispose
    };
  }

  // ==================== CHAPTER 1 "MIST RUINS": 7 DISTINCT BIOMES + ENDLESS FOREST HORIZON + 1:1 OBSTACLES ====================
  function createChapterRoomScene(scene, tracker, chapterId, roomType, sceneVariantOpt) {
    var THREE = window.THREE;
    var chData = (NS.data.chapters && NS.data.chapters.chapters[chapterId]) || NS.data.chapters.chapters.ch1_mist;
    var theme = chData.theme;
    var obstacles = [];

    var variant = sceneVariantOpt;
    if (!variant) {
      if (chapterId === 'ch3_void') {
        if (roomType === 'elite') variant = 'ch3_astral_orrery';
        else if (roomType === 'event') variant = 'ch3_fate_astrolabe';
        else if (roomType === 'shop') variant = 'ch3_astral_merchant';
        else if (roomType === 'camp') variant = 'ch3_starlight_sanctum';
        else if (roomType === 'boss') variant = 'ch3_boss_sanctum';
        else variant = 'ch3_star_vestibule';
      } else if (chapterId === 'ch2_forge') {
        if (roomType === 'elite') variant = 'ch2_steam_gallery';
        else if (roomType === 'event') variant = 'ch2_forge_event';
        else if (roomType === 'shop') variant = 'ch2_forge_merchant';
        else if (roomType === 'camp') variant = 'ch2_ember_camp';
        else if (roomType === 'boss') variant = 'ch2_boss_arena';
        else variant = 'ch2_obsidian_hall';
      } else {
        if (roomType === 'elite') variant = 'ch1_spirit_altar';
        else if (roomType === 'event') variant = 'ch1_ancient_spring';
        else if (roomType === 'shop') variant = 'ch1_merchant_camp';
        else if (roomType === 'camp') variant = 'ch1_shelter_fire';
        else if (roomType === 'boss') variant = 'ch1_treant_sanctum';
        else variant = 'ch1_moss_courtyard';
      }
    }
    var isCh3 = variant.indexOf('ch3_') === 0 || chapterId === 'ch3_void';
    var isCh2 = !isCh3 && (variant.indexOf('ch2_') === 0 || chapterId === 'ch2_forge');
    var meta = (NS.data.chapters && NS.data.chapters.getSceneVariantMeta)
      ? NS.data.chapters.getSceneVariantMeta(variant)
      : { id: variant, name: '苔石前庭', roomType: roomType };

    var envGroup = new THREE.Group();
    envGroup.name = 'chapterRoom_' + variant;

    // Each of the 7 Ch1 rooms keeps its OWN serene cool/morning ruin palette upgraded with crisp oblique directional shadows!
    var presets = {
      ch1_moss_courtyard: {
        bg: 0x101c17, fog: 0x101c17, fogDens: 0.025,
        hemiSky: 0x7cb89a, hemiGnd: 0x142016, hemiInt: 0.34,
        keyCol: 0xeaf4e6, keyInt: 1.56, keyPos: [10, 14, 7],
        rimCol: 0x5ea3d6, rimInt: 0.34,
        floorTex: 'floor_moss_courtyard', bumpScale: 0.036,
        skirtCol: 0x152216, curbCol: 0x263424, leafTreeCol: 0x183a22,
        borderCol: 0x4ade80, leafCol: 0x6c7a2e, pebbleCol: 0x4c5854, puddleCount: 3, pools: 0, seed: 11
      },
      ch1_shadow_path: {
        bg: 0x091617, fog: 0x091617, fogDens: 0.029,
        hemiSky: 0x4d9e8e, hemiGnd: 0x0c1415, hemiInt: 0.28,
        keyCol: 0xc2ece2, keyInt: 1.38, keyPos: [10, 14, 8],
        rimCol: 0x38bdf8, rimInt: 0.40,
        floorTex: 'floor_shadow_path', bumpScale: 0.042,
        skirtCol: 0x0d1a19, curbCol: 0x1f2e2c, leafTreeCol: 0x0f2d26,
        borderCol: 0x2dd4bf, leafCol: 0x265943, pebbleCol: 0x344646, puddleCount: 4, pools: 2, seed: 22
      },
      ch1_spirit_altar: {
        bg: 0x0a101e, fog: 0x0a101e, fogDens: 0.026,
        hemiSky: 0x5b82b8, hemiGnd: 0x0f1222, hemiInt: 0.28,
        keyCol: 0xd2ecff, keyInt: 1.40, keyPos: [10, 14, 7],
        rimCol: 0x38d9ff, rimInt: 0.44,
        floorTex: 'floor_spirit_altar', bumpScale: 0.038,
        skirtCol: 0x101726, curbCol: 0x253046, leafTreeCol: 0x122634,
        borderCol: 0x38d9ff, leafCol: 0x2c4b5c, pebbleCol: 0x3e4759, puddleCount: 2, pools: 2, seed: 33
      },
      ch1_ancient_spring: {
        bg: 0x091722, fog: 0x091722, fogDens: 0.026,
        hemiSky: 0x62b4d8, hemiGnd: 0x0d1724, hemiInt: 0.32,
        keyCol: 0xd4f2ff, keyInt: 1.36, keyPos: [10, 14, 8],
        rimCol: 0x7dd3fc, rimInt: 0.40,
        floorTex: 'floor_ancient_spring', bumpScale: 0.036,
        skirtCol: 0x0f2026, curbCol: 0x21363c, leafTreeCol: 0x13352e,
        borderCol: 0x38bdf8, leafCol: 0x2c6b58, pebbleCol: 0x3d515c, puddleCount: 3, pools: 0, seed: 44
      },
      ch1_merchant_camp: {
        bg: 0x141118, fog: 0x141118, fogDens: 0.026,
        hemiSky: 0x8b7e96, hemiGnd: 0x1a1412, hemiInt: 0.32,
        keyCol: 0xffe4bc, keyInt: 1.18, keyPos: [11, 14, 7],
        rimCol: 0x94a3b8, rimInt: 0.30,
        floorTex: 'floor_merchant_camp', bumpScale: 0.040,
        skirtCol: 0x1d1a16, curbCol: 0x3a2e22, leafTreeCol: 0x1a3020,
        borderCol: 0xf5c542, leafCol: 0x78552b, pebbleCol: 0x524b44, puddleCount: 1, pools: 0, seed: 55
      },
      ch1_shelter_fire: {
        bg: 0x0d121d, fog: 0x0d121d, fogDens: 0.027,
        hemiSky: 0x64749c, hemiGnd: 0x12141c, hemiInt: 0.28,
        keyCol: 0xa6c8f2, keyInt: 1.06, keyPos: [10, 14, 7],
        rimCol: 0x60a5fa, rimInt: 0.32,
        floorTex: 'floor_shelter_fire', bumpScale: 0.038,
        skirtCol: 0x14191e, curbCol: 0x2c2824, leafTreeCol: 0x142b20,
        borderCol: 0xf59e0b, leafCol: 0x5e4a2b, pebbleCol: 0x454e59, puddleCount: 1, pools: 0, seed: 66
      },
      ch1_treant_sanctum: {
        bg: 0x08150f, fog: 0x08150f, fogDens: 0.027,
        hemiSky: 0x388255, hemiGnd: 0x0c130d, hemiInt: 0.28,
        keyCol: 0xc8f8d6, keyInt: 1.38, keyPos: [9, 15, 7],
        rimCol: 0x22c55e, rimInt: 0.44,
        floorTex: 'floor_treant_sanctum', bumpScale: 0.048,
        skirtCol: 0x0e1a12, curbCol: 0x292219, leafTreeCol: 0x10301e,
        borderCol: 0x22c55e, leafCol: 0x1f5c3a, pebbleCol: 0x33443c, puddleCount: 3, pools: 3, seed: 77
      },
      // ==================== CHAPTER 2 "MOLTEN FORGE": 9 DISTINCT PBR BIOME PRESETS (Oblique Warm-Gold Key Shadow + Low Moody Hemi + Subtle Lava Under-Bounce!) ====================
      ch2_obsidian_hall: {
        bg: 0x120908, fog: 0x120908, fogDens: 0.025,
        hemiSky: 0x5c7291, hemiGnd: 0x1a0c08, hemiInt: 0.25,
        keyCol: 0xffd092, keyInt: 1.78, keyPos: [11, 14, 7],
        rimCol: 0xc2410c, rimInt: 0.36,
        floorTex: 'floor_ch2_obsidian', bumpScale: 0.046,
        skirtCol: 0x120a09, curbCol: 0x322520, borderCol: 0xf97316,
        pebbleCol: 0x3b2d2b, leafCol: 0x6b2f16, puddleCount: 0, pools: 0, seed: 201
      },
      ch2_magma_canal: {
        bg: 0x140806, fog: 0x140806, fogDens: 0.025,
        hemiSky: 0x5a6e8a, hemiGnd: 0x1e0b07, hemiInt: 0.26,
        keyCol: 0xffc680, keyInt: 1.72, keyPos: [11, 14, 8],
        rimCol: 0xc2410c, rimInt: 0.40,
        floorTex: 'floor_ch2_magma_canal', bumpScale: 0.044,
        skirtCol: 0x140a08, curbCol: 0x3b261d, borderCol: 0xff6b1a,
        pebbleCol: 0x3e2a24, leafCol: 0x7c2d12, puddleCount: 0, pools: 0, seed: 212
      },
      ch2_anvil_yard: {
        bg: 0x100b0c, fog: 0x100b0c, fogDens: 0.024,
        hemiSky: 0x5b6f8c, hemiGnd: 0x180e0c, hemiInt: 0.25,
        keyCol: 0xffd699, keyInt: 1.80, keyPos: [11, 14, 7],
        rimCol: 0xb45309, rimInt: 0.36,
        floorTex: 'floor_ch2_anvil', bumpScale: 0.048,
        skirtCol: 0x100b0c, curbCol: 0x362a24, borderCol: 0xf59e0b,
        pebbleCol: 0x403532, leafCol: 0x5c341d, puddleCount: 0, pools: 0, seed: 223
      },
      ch2_steam_gallery: {
        bg: 0x0c1118, fog: 0x0c1118, fogDens: 0.024,
        hemiSky: 0x647d9e, hemiGnd: 0x121820, hemiInt: 0.27,
        keyCol: 0xffe4bc, keyInt: 1.72, keyPos: [11, 14, 7],
        rimCol: 0xb45309, rimInt: 0.34,
        floorTex: 'floor_ch2_steam', bumpScale: 0.046,
        skirtCol: 0x0d1218, curbCol: 0x323b48, borderCol: 0xf59e0b,
        pebbleCol: 0x454f5e, leafCol: 0x64748b, puddleCount: 0, pools: 0, seed: 234
      },
      ch2_foundry_core: {
        bg: 0x140806, fog: 0x140806, fogDens: 0.025,
        hemiSky: 0x5d6e8c, hemiGnd: 0x200c08, hemiInt: 0.25,
        keyCol: 0xffc682, keyInt: 1.76, keyPos: [10, 15, 7],
        rimCol: 0xc2410c, rimInt: 0.42,
        floorTex: 'floor_ch2_foundry', bumpScale: 0.048,
        skirtCol: 0x140806, curbCol: 0x3e221a, borderCol: 0xff5722,
        pebbleCol: 0x3d2824, leafCol: 0x9a3412, puddleCount: 0, pools: 0, seed: 245
      },
      ch2_forge_merchant: {
        bg: 0x150e0c, fog: 0x150e0c, fogDens: 0.025,
        hemiSky: 0x6e7b8f, hemiGnd: 0x1d120d, hemiInt: 0.28,
        keyCol: 0xffd599, keyInt: 1.48, keyPos: [11, 14, 7],
        rimCol: 0xb45309, rimInt: 0.34,
        floorTex: 'floor_ch2_merchant', bumpScale: 0.042,
        skirtCol: 0x160e0c, curbCol: 0x422f22, borderCol: 0xf5c542,
        pebbleCol: 0x4a3b34, leafCol: 0x854d0e, puddleCount: 0, pools: 0, seed: 256
      },
      ch2_ember_camp: {
        bg: 0x0a131c, fog: 0x0a131c, fogDens: 0.024,
        hemiSky: 0x5da4cc, hemiGnd: 0x0f1822, hemiInt: 0.32,
        keyCol: 0xdbeafe, keyInt: 1.42, keyPos: [10, 15, 7],
        rimCol: 0x0284c7, rimInt: 0.42,
        floorTex: 'floor_ch2_camp', bumpScale: 0.042,
        skirtCol: 0x0c1520, curbCol: 0x263544, borderCol: 0x38bdf8,
        pebbleCol: 0x384b5c, leafCol: 0x0ea5e9, puddleCount: 0, pools: 0, seed: 267
      },
      ch2_forge_event: {
        bg: 0x140a0e, fog: 0x140a0e, fogDens: 0.025,
        hemiSky: 0x627391, hemiGnd: 0x1c0d0e, hemiInt: 0.26,
        keyCol: 0xffcb92, keyInt: 1.58, keyPos: [10, 14, 8],
        rimCol: 0xc2410c, rimInt: 0.38,
        floorTex: 'floor_ch2_event', bumpScale: 0.044,
        skirtCol: 0x140a0e, curbCol: 0x3e2626, borderCol: 0xfb923c,
        pebbleCol: 0x463333, leafCol: 0x9a3412, puddleCount: 0, pools: 0, seed: 278
      },
      ch2_boss_arena: {
        bg: 0x130706, fog: 0x130706, fogDens: 0.024,
        hemiSky: 0x576b8a, hemiGnd: 0x1f0b07, hemiInt: 0.24,
        keyCol: 0xffc885, keyInt: 1.85, keyPos: [11, 14, 7],
        rimCol: 0xc2410c, rimInt: 0.40,
        floorTex: 'floor_ch2_boss', bumpScale: 0.050,
        skirtCol: 0x110706, curbCol: 0x42261a, borderCol: 0xff5722,
        pebbleCol: 0x3b2622, leafCol: 0x9a3412, puddleCount: 0, pools: 0, seed: 289
      },
      // ==================== CHAPTER 3 "VOID SANCTUM": 9 DISTINCT ASTRAL PBR BIOMES (Cool Starlight Key Shadows + Violet-Gold PMREM) ====================
      ch3_star_vestibule: {
        bg: 0x050710, fog: 0x050710, fogDens: 0.023,
        hemiSky: 0x5c72a8, hemiGnd: 0x080c18, hemiInt: 0.22,
        keyCol: 0xe2ecff, keyInt: 1.56, keyPos: [11, 15, 7],
        rimCol: 0x6c7cff, rimInt: 0.34,
        floorTex: 'floor_ch3_vestibule', bumpScale: 0.048,
        skirtCol: 0x04060d, curbCol: 0x111626, borderCol: 0x9bb2d8,
        pebbleCol: 0x1a2236, leafCol: 0x6c7cff, puddleCount: 0, pools: 0, seed: 301
      },
      ch3_rift_bridge: {
        bg: 0x04060e, fog: 0x04060e, fogDens: 0.023,
        hemiSky: 0x5c74ad, hemiGnd: 0x080c1a, hemiInt: 0.22,
        keyCol: 0xe4eeff, keyInt: 1.58, keyPos: [11, 15, 8],
        rimCol: 0x6c7cff, rimInt: 0.36,
        floorTex: 'floor_ch3_rift_bridge', bumpScale: 0.046,
        skirtCol: 0x04060d, curbCol: 0x111626, borderCol: 0x9bb2d8,
        pebbleCol: 0x1a2236, leafCol: 0x6c7cff, puddleCount: 0, pools: 0, seed: 312
      },
      ch3_obelisk_court: {
        bg: 0x050710, fog: 0x050710, fogDens: 0.023,
        hemiSky: 0x5c72a8, hemiGnd: 0x080c18, hemiInt: 0.22,
        keyCol: 0xe2ecff, keyInt: 1.58, keyPos: [11, 15, 7],
        rimCol: 0x6c7cff, rimInt: 0.34,
        floorTex: 'floor_ch3_obelisk_court', bumpScale: 0.048,
        skirtCol: 0x04060d, curbCol: 0x111626, borderCol: 0x9bb2d8,
        pebbleCol: 0x1a2236, leafCol: 0x6c7cff, puddleCount: 0, pools: 0, seed: 323
      },
      ch3_astral_orrery: {
        bg: 0x050710, fog: 0x050710, fogDens: 0.022,
        hemiSky: 0x6078b0, hemiGnd: 0x080c18, hemiInt: 0.23,
        keyCol: 0xe6f0ff, keyInt: 1.60, keyPos: [11, 15, 7],
        rimCol: 0x6c7cff, rimInt: 0.36,
        floorTex: 'floor_ch3_orrery', bumpScale: 0.048,
        skirtCol: 0x04060d, curbCol: 0x111626, borderCol: 0xb0c4e4,
        pebbleCol: 0x1a2236, leafCol: 0x818cf8, puddleCount: 0, pools: 0, seed: 334
      },
      ch3_void_spire: {
        bg: 0x050710, fog: 0x050710, fogDens: 0.023,
        hemiSky: 0x5e74ad, hemiGnd: 0x080c1a, hemiInt: 0.22,
        keyCol: 0xe4eeff, keyInt: 1.60, keyPos: [10, 15, 7],
        rimCol: 0x7c8cff, rimInt: 0.36,
        floorTex: 'floor_ch3_void_spire', bumpScale: 0.050,
        skirtCol: 0x04060d, curbCol: 0x111626, borderCol: 0x9bb2d8,
        pebbleCol: 0x1a2236, leafCol: 0x6c7cff, puddleCount: 0, pools: 0, seed: 345
      },
      ch3_astral_merchant: {
        bg: 0x060914, fog: 0x060914, fogDens: 0.023,
        hemiSky: 0x687eb5, hemiGnd: 0x0a0f1f, hemiInt: 0.24,
        keyCol: 0xebf2ff, keyInt: 1.50, keyPos: [11, 14, 7],
        rimCol: 0x818cf8, rimInt: 0.34,
        floorTex: 'floor_ch3_merchant', bumpScale: 0.044,
        skirtCol: 0x050710, curbCol: 0x141b2e, borderCol: 0xc2d2ec,
        pebbleCol: 0x1d263d, leafCol: 0x93c5fd, puddleCount: 0, pools: 0, seed: 356
      },
      ch3_starlight_sanctum: {
        bg: 0x060914, fog: 0x060914, fogDens: 0.022,
        hemiSky: 0x6e84ba, hemiGnd: 0x0a1020, hemiInt: 0.26,
        keyCol: 0xf0f4ff, keyInt: 1.48, keyPos: [10, 15, 7],
        rimCol: 0x93c5fd, rimInt: 0.36,
        floorTex: 'floor_ch3_sanctum', bumpScale: 0.042,
        skirtCol: 0x050710, curbCol: 0x141b2e, borderCol: 0xd0def4,
        pebbleCol: 0x1d263d, leafCol: 0xbfe0ff, puddleCount: 0, pools: 0, seed: 367
      },
      ch3_fate_astrolabe: {
        bg: 0x050710, fog: 0x050710, fogDens: 0.023,
        hemiSky: 0x5c72a8, hemiGnd: 0x080c18, hemiInt: 0.22,
        keyCol: 0xe4eeff, keyInt: 1.54, keyPos: [10, 14, 8],
        rimCol: 0x6c7cff, rimInt: 0.36,
        floorTex: 'floor_ch3_astrolabe', bumpScale: 0.046,
        skirtCol: 0x04060d, curbCol: 0x111626, borderCol: 0x9bb2d8,
        pebbleCol: 0x1a2236, leafCol: 0x818cf8, puddleCount: 0, pools: 0, seed: 378
      },
      ch3_boss_sanctum: {
        bg: 0x04060e, fog: 0x04060e, fogDens: 0.022,
        hemiSky: 0x5a70a6, hemiGnd: 0x070b17, hemiInt: 0.22,
        keyCol: 0xe6f0ff, keyInt: 1.66, keyPos: [11, 15, 7],
        rimCol: 0x7c8cff, rimInt: 0.38,
        floorTex: 'floor_ch3_boss', bumpScale: 0.050,
        skirtCol: 0x04060d, curbCol: 0x111626, borderCol: 0x9bb2d8,
        pebbleCol: 0x1a2236, leafCol: 0x6c7cff, puddleCount: 0, pools: 0, seed: 389
      }
    };
    var cfg = presets[variant] || presets.ch1_moss_courtyard;

    scene.background = new THREE.Color(cfg.bg);
    scene.fog = new THREE.FogExp2(cfg.fog, cfg.fogDens);
    applyChapterEnvironment(scene, isCh3 ? 2 : (isCh2 ? 1 : 0));

    var hemi = new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGnd, cfg.hemiInt);
    envGroup.add(hemi);

    var dirLight = new THREE.DirectionalLight(cfg.keyCol, cfg.keyInt * 1.04);
    dirLight.position.set(cfg.keyPos[0], cfg.keyPos[1], cfg.keyPos[2]);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = _targetShadowMapSize;
    dirLight.shadow.mapSize.height = _targetShadowMapSize;
    dirLight.shadow.bias = -0.00035;
    if ('normalBias' in dirLight.shadow) dirLight.shadow.normalBias = 0.028;
    dirLight.shadow.camera.near = 3;
    dirLight.shadow.camera.far = 34;
    var sBound = 13.5;
    dirLight.shadow.camera.left = -sBound;
    dirLight.shadow.camera.right = sBound;
    dirLight.shadow.camera.top = sBound;
    dirLight.shadow.camera.bottom = -sBound;
    dirLight.shadow.camera.updateProjectionMatrix();
    envGroup.add(dirLight);

    var rimLight = new THREE.DirectionalLight(cfg.rimCol, cfg.rimInt * 1.15);
    rimLight.position.set((isCh2 || isCh3) ? -10 : -11, (isCh2 || isCh3) ? 5 : 11, (isCh2 || isCh3) ? -10 : -12);
    envGroup.add(rimLight);

    // 3-Map Linked PBR Biome Floor (Strong metallic PBR reflections for Chapter 2 forged steel & Chapter 3 obsidian-gold astral decks!)
    var arenaR = NS.config.DUNGEON_ARENA_RADIUS || 12.6;
    var floorPbr = getProceduralPBRSet(THREE, cfg.floorTex, tracker);
    var isMetalDeckCh2 = (variant === 'ch2_magma_canal' || variant === 'ch2_steam_gallery' || variant === 'ch2_anvil_yard' || variant === 'ch2_foundry_core' || variant === 'ch2_boss_arena');
    var floorMat = new THREE.MeshStandardMaterial({
      map: floorPbr.map,
      bumpMap: floorPbr.bumpMap,
      bumpScale: cfg.bumpScale || 0.036,
      roughnessMap: floorPbr.roughnessMap,
      roughness: isCh3 ? 0.42 : (isMetalDeckCh2 ? 0.36 : (isCh2 ? 0.52 : 0.92)),
      metalness: isCh3 ? 0.58 : (isMetalDeckCh2 ? 0.78 : (isCh2 ? 0.48 : 0.07)),
      envMapIntensity: isCh3 ? 1.48 : (isCh2 ? 1.40 : 1.0)
    });
    var floor = new THREE.Mesh(new THREE.CircleGeometry(arenaR + 1.35, 48), floorMat);
    floor.rotation.x = -Math.PI * 0.5;
    floor.position.y = 0;
    floor.receiveShadow = true;
    envGroup.add(floor);

    var variantUpdaters = [];
    // Seamless outer horizon: Astral Void for Ch3, Molten Forge for Ch2, Endless Pine Woodland for Ch1!
    if (isCh3) {
      var voidHorizon = buildOuterVoidHorizon(THREE, tracker, envGroup, {
        arenaR: arenaR,
        skirtColor: cfg.skirtCol,
        curbColor: cfg.curbCol,
        voidColor: 0x050710,
        seed: cfg.seed + 400
      });
      variantUpdaters.push(function (t) { voidHorizon.update(t); });
    } else if (isCh2) {
      var forgeHorizon = buildOuterForgeHorizon(THREE, tracker, envGroup, {
        arenaR: arenaR,
        skirtColor: cfg.skirtCol,
        curbColor: cfg.curbCol,
        lavaColor: variant === 'ch2_boss_arena' ? 0xff4500 : 0xea580c,
        seed: cfg.seed + 300
      });
      variantUpdaters.push(function (t) { forgeHorizon.update(t); });
    } else {
      buildOuterForestHorizon(THREE, tracker, envGroup, {
        arenaR: arenaR,
        skirtColor: cfg.skirtCol,
        curbColor: cfg.curbCol,
        trunkColor: 0x25180f,
        leafColor: cfg.leafTreeCol,
        rockColor: cfg.curbCol,
        seed: cfg.seed + 200
      });
    }

    var borderRing = new THREE.Mesh(
      new THREE.RingGeometry(arenaR - 0.22, arenaR + 0.06, 48),
      new THREE.MeshBasicMaterial({ color: cfg.borderCol, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false })
    );
    borderRing.rotation.x = -Math.PI * 0.5;
    borderRing.position.y = 0.018;
    envGroup.add(borderRing);

    // Shared 3-map PBR stone & wood materials for solid props
    var stonePbr = getProceduralPBRSet(THREE, 'stone_warden', tracker);
    var stoneMat = new THREE.MeshStandardMaterial({
      map: stonePbr.map,
      bumpMap: stonePbr.bumpMap,
      bumpScale: 0.06,
      roughnessMap: stonePbr.roughnessMap,
      color: 0x4f615d,
      roughness: 0.92,
      metalness: 0.10
    });
    var woodPbr = getProceduralPBRSet(THREE, 'wood_planks', tracker);
    var woodMat = new THREE.MeshStandardMaterial({
      map: woodPbr.map,
      bumpMap: woodPbr.bumpMap,
      bumpScale: 0.04,
      roughnessMap: woodPbr.roughnessMap,
      color: 0x8a5a36,
      roughness: 0.88,
      metalness: 0.05
    });
    var mossMat = new THREE.MeshStandardMaterial({ color: 0x16522b, roughness: 0.92, metalness: 0.03 });

    buildInstancedGroundScatter(THREE, tracker, envGroup, {
      seed: cfg.seed,
      minR: 3.4,
      maxR: arenaR - 1.0,
      pebbleCount: (variant === 'ch2_foundry_core') ? 0 : 32,
      pebbleColor: cfg.pebbleCol,
      leafCount: (isCh3 || variant === 'ch2_steam_gallery' || variant === 'ch2_foundry_core') ? 0 : 36,
      leafColor: cfg.leafCol,
      puddleCount: cfg.puddleCount,
      puddleColor: 0x13242b
    });

    var ambushReactive = null;
    var interactTarget = null;
    var interactRingGroup = null;
    var interactRingMeta = null;
    var proximityTarget = 0;
    var proximityResponse = 0;
    var lavaVentSlots = [];
    var trapTurrets = [];
    var corePedestals = [];

    function addProximityInteractRing(x, z, colorHex, ringRad, surfaceTopY) {
      var baseTopY = surfaceTopY !== undefined ? surfaceTopY : 0;
      var discY = baseTopY + 0.052;
      var rimY = baseTopY + 0.062;
      var grp = new THREE.Group();
      grp.position.set(x, 0, z);
      var glowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
      var disc = new THREE.Mesh(
        new THREE.CircleGeometry(ringRad, 28),
        new THREE.MeshBasicMaterial({
          map: glowTex,
          color: colorHex,
          transparent: true,
          opacity: 0.44,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4
        })
      );
      disc.rotation.x = -Math.PI * 0.5;
      disc.position.y = discY;
      disc.renderOrder = 24;
      var rim = new THREE.Mesh(
        new THREE.RingGeometry(ringRad * 0.78, ringRad * 0.94, 32),
        new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.84,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4
        })
      );
      rim.rotation.x = -Math.PI * 0.5;
      rim.position.y = rimY;
      rim.renderOrder = 25;
      grp.add(disc, rim);
      envGroup.add(grp);
      interactRingGroup = grp;
      interactRingMeta = {
        x: x,
        z: z,
        radius: ringRad,
        surfaceTopY: Number(baseTopY.toFixed(4)),
        discY: Number(discY.toFixed(4)),
        ringY: Number(rimY.toFixed(4)),
        renderOrder: 25
      };
      variantUpdaters.push(function (t, stepDt, prox) {
        if (!grp.visible) return;
        var pB = prox || 0;
        var pulse = (0.94 + pB * 0.10) + Math.sin(t * (3.8 + pB * 2.4)) * (0.08 + pB * 0.03);
        rim.scale.set(pulse, pulse, 1);
        rim.rotation.z += (stepDt || 0.016) * (0.65 + pB * 1.45);
        rim.material.opacity = Math.min(1.0, 0.80 + pB * 0.20);
        disc.material.opacity = 0.36 + pB * 0.26 + Math.sin(t * 3.8) * 0.12;
      });
    }

    // ==================== BESPOKE PROPS, 1:1 SOLID COLLIDERS & 1 HERO POINTLIGHT PER VARIANT ====================
    if (variant === 'ch1_moss_courtyard') {
      // 1. 苔石前庭: Grass/soil clearing, low ruined walls, 2 interior tactical tall ruined pillars, low boulders
      var sunBounce = new THREE.PointLight(0xffd699, 1.5, 19, 1.55);
      sunBounce.position.set(1.5, 4.4, -1.0);
      envGroup.add(sunBounce);

      // 2 Interior tall ruined broken-top cover pillars (Phase 4B.5 slanted chamfered broken tops + moss trim; preserves 1:1 collider!)
      var cPillars = [[-4.8, -1.8, 2.8], [4.9, 1.4, 2.6]];
      for (var cp = 0; cp < cPillars.length; cp++) {
        var cpg = new THREE.Group();
        var colM = new THREE.Mesh(createBrokenRuinedPillarGeo(THREE, 0.72, 0.80, cPillars[cp][2], 6, 0.36, 71 + cp * 13), stoneMat);
        colM.position.y = cPillars[cp][2] * 0.5; colM.rotation.y = cp * 0.85 + 0.35; colM.castShadow = true; colM.receiveShadow = true;
        var plinthM = new THREE.Mesh(new THREE.BoxGeometry(1.20, 0.24, 1.20), stoneMat);
        plinthM.position.y = 0.12; plinthM.receiveShadow = true;
        var capM = new THREE.Mesh(new THREE.DodecahedronGeometry(0.46, 0), mossMat);
        capM.scale.set(1.22, 0.42, 1.15);
        capM.position.set(cp === 0 ? 0.14 : -0.14, cPillars[cp][2] + 0.04, 0.06);
        capM.rotation.set(0.18, cp * 1.1, cp === 0 ? -0.26 : 0.24);
        cpg.add(colM, plinthM, capM);
        cpg.position.set(cPillars[cp][0], 0, cPillars[cp][1]);
        envGroup.add(cpg);
        registerBoxObstacle(THREE, envGroup, obstacles, plinthM, 'mc_pillar_' + cp, 'tall', 0);
      }
      envGroup.userData.hasBrokenRuinedPillars = true;

      // Perimeter ruined low walls (batched into 2 InstancedMeshes — saves 16 DrawCalls!)
      var mcD = new THREE.Object3D();
      var mcWallsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), stoneMat, 6);
      mcWallsInst.castShadow = true; mcWallsInst.receiveShadow = true;
      var mcCapsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mossMat, 6);
      for (var w1 = 0; w1 < 6; w1++) {
        var wa1 = (w1 / 6) * Math.PI * 2 + 0.42;
        var wh = 1.25 + (w1 % 2) * 0.75;
        var wx1 = Math.cos(wa1) * (arenaR - 0.1), wz1 = Math.sin(wa1) * (arenaR - 0.1);
        var wry1 = -wa1 + Math.PI * 0.5;
        mcD.position.set(wx1, wh * 0.5, wz1); mcD.rotation.set(0, wry1, 0); mcD.scale.set(3.1, wh, 0.65); mcD.updateMatrix();
        mcWallsInst.setMatrixAt(w1, mcD.matrix);
        mcD.position.set(wx1, wh + 0.05, wz1); mcD.scale.set(3.2, 0.20, 0.72); mcD.updateMatrix();
        mcCapsInst.setMatrixAt(w1, mcD.matrix);
        var w1Hx = Math.abs(Math.cos(wry1)) * 1.55 + Math.abs(Math.sin(wry1)) * 0.34;
        var w1Hz = Math.abs(Math.sin(wry1)) * 1.55 + Math.abs(Math.cos(wry1)) * 0.34;
        obstacles.push({
          id: 'mc_wall_' + w1, shape: 'box', cover: wh >= 1.6 ? 'tall' : 'low',
          minX: wx1 - w1Hx, maxX: wx1 + w1Hx, minY: 0, maxY: wh, minZ: wz1 - w1Hz, maxZ: wz1 + w1Hz,
          cx: wx1, cz: wz1, halfX: w1Hx, halfZ: w1Hz
        });
      }
      mcWallsInst.instanceMatrix.needsUpdate = true;
      mcCapsInst.instanceMatrix.needsUpdate = true;
      envGroup.add(mcWallsInst, mcCapsInst);
      // Low mossy boulders
      var bCoords = [[3.8, -4.6], [-5.2, 4.4]];
      for (var mb = 0; mb < bCoords.length; mb++) {
        var bldr = new THREE.Mesh(new THREE.DodecahedronGeometry(0.72, 0), stoneMat);
        bldr.position.set(bCoords[mb][0], 0.42, bCoords[mb][1]);
        bldr.scale.set(1.2, 0.72, 1.0); bldr.castShadow = true;
        envGroup.add(bldr);
        registerCylinderObstacle(THREE, envGroup, obstacles, bldr, 'mc_boulder_' + mb, 'low', 0.78, 0.72);
      }
    } else if (variant === 'ch1_shadow_path') {
      // 2. 幽林古道: Wet leaf soil + winding stone path + 2 interior weathered pillars + glowing rune steles + vine archways
      var pathGlow = new THREE.PointLight(0x2dd4bf, 1.9, 18, 1.55);
      pathGlow.position.set(0, 2.8, -2.5);
      envGroup.add(pathGlow);
      var steleRuneMat = new THREE.MeshBasicMaterial({ color: 0x34f59a });

      // 2 Interior tall mossy broken-top road pillars framing the winding path (preserves 1:1 collider!)
      var spIn = [[-4.4, 2.4, 3.1], [4.6, -2.6, 2.9]];
      for (var si2 = 0; si2 < spIn.length; si2++) {
        var colIn = new THREE.Mesh(createBrokenRuinedPillarGeo(THREE, 0.58, 0.70, spIn[si2][2], 8, 0.34, 91 + si2 * 17), stoneMat);
        colIn.position.set(spIn[si2][0], spIn[si2][2] * 0.5, spIn[si2][1]); colIn.rotation.y = si2 * 1.4; colIn.castShadow = true;
        var capIn = new THREE.Mesh(new THREE.DodecahedronGeometry(0.44, 0), mossMat);
        capIn.scale.set(1.18, 0.42, 1.08);
        capIn.position.set(spIn[si2][0] + (si2 === 0 ? 0.12 : -0.12), spIn[si2][2] + 0.02, spIn[si2][1]);
        capIn.rotation.set(0.14, si2, si2 === 0 ? -0.24 : 0.24);
        envGroup.add(colIn, capIn);
        registerCylinderObstacle(THREE, envGroup, obstacles, colIn, 'sp_inner_col_' + si2, 'tall', 0.72, spIn[si2][2]);
      }

      var spD = new THREE.Object3D();
      var spColsInst = new THREE.InstancedMesh(createBrokenRuinedPillarGeo(THREE, 0.54, 0.68, 1.0, 8, 0.16, 105), stoneMat, 8);
      spColsInst.castShadow = true; spColsInst.receiveShadow = true;
      var spStelesInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.60, 2.05, 0.42), stoneMat, 4);
      spStelesInst.castShadow = true;
      var spRunesInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.35, 0.46), steleRuneMat, 4);
      var stIdx = 0;
      for (var sp = 0; sp < 8; sp++) {
        var spa = (sp / 8) * Math.PI * 2 + 0.2;
        var sx = Math.cos(spa) * (arenaR + 0.45);
        var sz = Math.sin(spa) * (arenaR + 0.45);
        var colH = 3.2 + (sp % 3) * 0.9;
        spD.position.set(sx, (sp === 1 || sp === 5) ? 1.1 : 1.6, sz);
        spD.rotation.set(0, 0, (sp === 1 || sp === 5) ? 0.45 : 0);
        spD.scale.set(1, colH, 1);
        spD.updateMatrix();
        spColsInst.setMatrixAt(sp, spD.matrix);
        if (sp % 2 === 0) {
          var stx = Math.cos(spa) * (arenaR - 1.1), stz = Math.sin(spa) * (arenaR - 1.1);
          spD.position.set(stx, 1.02, stz); spD.rotation.set(0, -spa, 0); spD.scale.set(1, 1, 1); spD.updateMatrix();
          spStelesInst.setMatrixAt(stIdx, spD.matrix);
          spRunesInst.setMatrixAt(stIdx, spD.matrix);
          stIdx += 1;
          obstacles.push({
            id: 'sp_stele_' + sp, shape: 'box', cover: 'tall',
            minX: stx - 0.36, maxX: stx + 0.36, minY: 0, maxY: 2.05, minZ: stz - 0.36, maxZ: stz + 0.36,
            cx: stx, cz: stz, halfX: 0.36, halfZ: 0.36
          });
        }
      }
      spColsInst.instanceMatrix.needsUpdate = true;
      spStelesInst.instanceMatrix.needsUpdate = true;
      spRunesInst.instanceMatrix.needsUpdate = true;
      envGroup.add(spColsInst, spStelesInst, spRunesInst);
      var archGeo = new THREE.TorusGeometry(2.8, 0.26, 6, 14, Math.PI);
      for (var av = 0; av < 2; av++) {
        var ax = av === 0 ? -9.6 : 9.6;
        var arch = new THREE.Mesh(archGeo, stoneMat);
        arch.position.set(ax, 2.2, 0.5); arch.rotation.y = Math.PI * 0.5;
        var vine = new THREE.Mesh(new THREE.TorusGeometry(2.85, 0.12, 5, 12, Math.PI * 0.72), mossMat);
        vine.position.copy(arch.position); vine.rotation.y = arch.rotation.y;
        envGroup.add(arch, vine);
      }
    } else if (variant === 'ch1_spirit_altar') {
      // 3. 巨石靈火祭壇: Concentric radial stone floor + 4 tall solid cyan spirit-fire braziers + scattered ancient armor
      var altarLight = new THREE.PointLight(0x38d9ff, 2.7, 21, 1.45);
      altarLight.position.set(0, 2.9, 0);
      envGroup.add(altarLight);

      var outerAltarRing = new THREE.Mesh(
        new THREE.RingGeometry(4.1, 4.42, 36),
        new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
      );
      outerAltarRing.rotation.x = -Math.PI * 0.5; outerAltarRing.position.y = 0.025;
      var innerAltarRing = new THREE.Mesh(
        new THREE.RingGeometry(2.2, 2.38, 28),
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false })
      );
      innerAltarRing.rotation.x = -Math.PI * 0.5; innerAltarRing.position.y = 0.026;
      envGroup.add(outerAltarRing, innerAltarRing);
      addGroundDecal(THREE, tracker, envGroup, 0, 0, 4.6, 'soft_halo', 0x0ea5e9, 0.24, 0.018);

      // 4 Tall Solid Corner Spirit-Fire Brazier Pillars (batched stands/bowls/halos/flames into 5 InstancedMeshes — saves 21 DrawCalls!)
      var brazierFlames = [];
      var cyanFlameMat = new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.92 });
      var cyanCoreMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
      var haloTex = getRadialGlowTex(THREE, 'soft_halo', tracker);
      var bzBowlMat = new THREE.MeshStandardMaterial({ color: 0x2b3342, metalness: 0.7, roughness: 0.38 });
      var bzHaloMat = new THREE.MeshBasicMaterial({ map: haloTex, color: 0x38d9ff, transparent: true, opacity: 0.42, depthWrite: false });
      var bzStandInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.66, 0.82, 1.55, 8), stoneMat, 4);
      bzStandInst.castShadow = true; bzStandInst.receiveShadow = true;
      var bzBowlInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.78, 0.44, 0.36, 8), bzBowlMat, 4);
      var bzHaloInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(3.2, 3.2), bzHaloMat, 4);
      var bzFlOutInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.42, 1.25, 6), cyanFlameMat, 4);
      var bzFlInInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.22, 0.78, 5), cyanCoreMat, 4);
      var bzD = new THREE.Object3D();
      var brazierCoords = [[-6.4, -5.0], [6.4, -5.0], [-6.4, 5.0], [6.4, 5.0]];
      for (var bz = 0; bz < brazierCoords.length; bz++) {
        var bx = brazierCoords[bz][0];
        var bzPos = brazierCoords[bz][1];
        bzD.position.set(bx, 0.77, bzPos); bzD.rotation.set(0, 0, 0); bzD.scale.set(1, 1, 1); bzD.updateMatrix(); bzStandInst.setMatrixAt(bz, bzD.matrix);
        bzD.position.set(bx, 1.65, bzPos); bzD.updateMatrix(); bzBowlInst.setMatrixAt(bz, bzD.matrix);
        bzD.position.set(bx, 0.03, bzPos); bzD.rotation.set(-Math.PI * 0.5, 0, 0); bzD.updateMatrix(); bzHaloInst.setMatrixAt(bz, bzD.matrix);
        bzD.position.set(bx, 2.32, bzPos); bzD.rotation.set(0, 0, 0); bzD.updateMatrix(); bzFlOutInst.setMatrixAt(bz, bzD.matrix);
        bzD.position.set(bx, 2.18, bzPos); bzD.updateMatrix(); bzFlInInst.setMatrixAt(bz, bzD.matrix);
        obstacles.push({ id: 'sa_brazier_' + bz, shape: 'cylinder', cover: 'tall', cx: bx, cz: bzPos, radius: 0.84, r: 0.84, maxY: 2.6 });
        brazierFlames.push({ idx: bz, x: bx, z: bzPos, phase: bz * 1.4 });
      }
      bzStandInst.instanceMatrix.needsUpdate = true;
      bzBowlInst.instanceMatrix.needsUpdate = true;
      bzHaloInst.instanceMatrix.needsUpdate = true;
      bzFlOutInst.instanceMatrix.needsUpdate = true;
      bzFlInInst.instanceMatrix.needsUpdate = true;
      envGroup.add(bzStandInst, bzBowlInst, bzHaloInst, bzFlOutInst, bzFlInInst);

      var rustMat = new THREE.MeshStandardMaterial({ color: 0x5c473e, metalness: 0.62, roughness: 0.58 });
      var saD = new THREE.Object3D();
      var oldArmorInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), rustMat, 10);
      for (var ar = 0; ar < 5; ar++) {
        var ara = ar * 1.25 + 0.5;
        var ax2 = Math.cos(ara) * 8.6, az2 = Math.sin(ara) * 8.6;
        saD.position.set(ax2, 0.06, az2); saD.rotation.set(0.12, ara, 0.08); saD.scale.set(0.72, 0.10, 0.88); saD.updateMatrix();
        oldArmorInst.setMatrixAt(ar * 2, saD.matrix);
        saD.position.set(ax2 + 0.4, 0.45, az2 - 0.3); saD.rotation.set(0.25, ara, -0.35); saD.scale.set(0.12, 1.15, 0.05); saD.updateMatrix();
        oldArmorInst.setMatrixAt(ar * 2 + 1, saD.matrix);
      }
      oldArmorInst.instanceMatrix.needsUpdate = true;
      var saOuterColsInst = new THREE.InstancedMesh(createBrokenRuinedPillarGeo(THREE, 0.56, 0.68, 3.8, 6, 0.36, 121), stoneMat, 8);
      saOuterColsInst.castShadow = true; saOuterColsInst.receiveShadow = true;
      for (var ap = 0; ap < 8; ap++) {
        var apa = (ap / 8) * Math.PI * 2 + 0.39;
        var apx = Math.cos(apa) * (arenaR + 0.45), apz = Math.sin(apa) * (arenaR + 0.45);
        saD.position.set(apx, 1.9, apz);
        saD.rotation.set(0, apa, 0); saD.scale.set(1, 1, 1); saD.updateMatrix();
        saOuterColsInst.setMatrixAt(ap, saD.matrix);
        obstacles.push({
          id: 'sa_outer_col_' + ap, shape: 'box', cover: 'tall',
          minX: apx - 0.58, maxX: apx + 0.58, minY: 0, maxY: 3.8, minZ: apz - 0.58, maxZ: apz + 0.58,
          cx: apx, cz: apz, halfX: 0.58, halfZ: 0.58
        });
      }
      saOuterColsInst.instanceMatrix.needsUpdate = true;
      envGroup.add(oldArmorInst, saOuterColsInst);

      variantUpdaters.push(function (t) {
        outerAltarRing.rotation.z = t * 0.35;
        innerAltarRing.rotation.z = -t * 0.55;
        altarLight.intensity = 2.55 + Math.sin(t * 7.2) * 0.35;
        for (var i = 0; i < brazierFlames.length; i++) {
          var bf = brazierFlames[i];
          var flk = 1 + Math.sin(t * 14 + bf.phase) * 0.16;
          bzD.position.set(bf.x, 2.32, bf.z); bzD.rotation.set(0, t * 1.6 + bf.phase, 0); bzD.scale.set(1, flk, 1); bzD.updateMatrix();
          bzFlOutInst.setMatrixAt(bf.idx, bzD.matrix);
          bzD.position.set(bf.x, 2.18, bf.z); bzD.rotation.set(0, 0, 0); bzD.scale.set(1, 0.92 + Math.cos(t * 18 + bf.phase) * 0.22, 1); bzD.updateMatrix();
          bzFlInInst.setMatrixAt(bf.idx, bzD.matrix);
        }
        bzFlOutInst.instanceMatrix.needsUpdate = true;
        bzFlInInst.instanceMatrix.needsUpdate = true;
      });
    } else if (variant === 'ch1_ancient_spring') {
      // 4. 秘境古碑幽泉: Natural wet moss terrace + circular solid spring basin (LOW) + tall solid monolith (TALL); crimson on Ambush!
      var springLight = new THREE.PointLight(0x38bdf8, 3.3, 20, 1.4);
      springLight.position.set(0, 2.6, -1.6);
      envGroup.add(springLight);

      var basinRim = new THREE.Mesh(new THREE.TorusGeometry(2.65, 0.30, 7, 24), stoneMat);
      basinRim.rotation.x = Math.PI * 0.5;
      basinRim.position.set(0, 0.18, -1.6);
      var springWaterMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.64, side: THREE.DoubleSide });
      var springWater = new THREE.Mesh(new THREE.CircleGeometry(2.55, 24), springWaterMat);
      springWater.rotation.x = -Math.PI * 0.5;
      springWater.position.set(0, 0.12, -1.6);
      var springHalo = addGroundDecal(THREE, tracker, envGroup, 0, -1.6, 4.4, 'soft_halo', 0x38bdf8, 0.32, 0.02);

      var monolith = new THREE.Mesh(new THREE.BoxGeometry(1.22, 3.9, 0.72), stoneMat);
      monolith.position.set(0, 1.95, -1.6); monolith.castShadow = true;
      var monoCap = new THREE.Mesh(new THREE.ConeGeometry(0.86, 0.95, 4), stoneMat);
      monoCap.position.set(0, 4.35, -1.6); monoCap.rotation.y = Math.PI * 0.25;
      var monoRuneMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });
      var monoGlyphV = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.45, 0.78), monoRuneMat);
      monoGlyphV.position.set(0, 2.05, -1.6);
      var monoGlyphH = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 0.78), monoRuneMat);
      monoGlyphH.position.set(0, 2.55, -1.6);
      var monoCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), monoRuneMat);
      monoCrystal.position.set(0, 5.18, -1.6);
      envGroup.add(basinRim, springWater, monolith, monoCap, monoGlyphV, monoGlyphH, monoCrystal);

      // 1:1 Solid Colliders: Outer spring basin blocks walking in (low), center monolith blocks walking & arrows (tall)!
      registerCylinderObstacle(THREE, envGroup, obstacles, basinRim, 'as_spring_basin', 'low', 2.92, 0.65);
      registerBoxObstacle(THREE, envGroup, obstacles, monolith, 'as_monolith', 'tall', 0.04);

      // Phase 3B.1 Proximity Interaction Ring cleanly outside basin collider (z = 2.25, floor surfaceTopY = 0.0)
      interactTarget = { kind: 'event', x: 0, z: 2.25, radius: (NS.config && NS.config.INTERACT_EVENT_RANGE) || 3.0, label: '🗿 調查古碑 [F]' };
      addProximityInteractRing(0, 2.25, 0x38bdf8, 1.15, 0.0);

      var epBrokenGeo = createBrokenRuinedPillarGeo(THREE, 0.48, 0.60, 2.5, 7, 0.32, 137);
      for (var ep = 0; ep < 6; ep++) {
        var epa = (ep / 6) * Math.PI * 2 + 0.52;
        var st = new THREE.Mesh(epBrokenGeo, stoneMat);
        st.position.set(Math.cos(epa) * (arenaR - 0.5), 1.25, Math.sin(epa) * (arenaR - 0.5));
        st.rotation.y = ep * 1.1;
        st.castShadow = true;
        envGroup.add(st);
        registerCylinderObstacle(THREE, envGroup, obstacles, st, 'as_pillar_' + ep, 'tall', 0.62, 2.5);
      }

      ambushReactive = {
        active: false,
        apply: function (isAmbush) {
          this.active = !!isAmbush;
          var targetHex = isAmbush ? 0xff1e42 : 0x38bdf8;
          var runeHex = isAmbush ? 0xff6b81 : 0x7dd3fc;
          springLight.color.setHex(targetHex);
          springLight.intensity = isAmbush ? 4.4 : 3.3;
          springWaterMat.color.setHex(targetHex);
          springHalo.material.color.setHex(targetHex);
          monoRuneMat.color.setHex(runeHex);
          borderRing.material.color.setHex(targetHex);
          moteMat.color.setHex(isAmbush ? 0xff4d6d : 0x7dd3fc);
        }
      };

      variantUpdaters.push(function (t, stepDt, prox) {
        var pB = prox || 0;
        var spM = ambushReactive.active ? 4.8 : (1.5 + pB * 2.4);
        monoCrystal.rotation.y += (stepDt || 0.016) * spM;
        monoCrystal.position.y = 5.18 + pB * 0.14 + Math.sin(t * (2.8 + pB * 1.4)) * 0.18;
        springLight.intensity = (ambushReactive.active ? 4.2 : (3.2 + pB * 1.25)) + Math.sin(t * (ambushReactive.active ? 12 : 4)) * 0.45;
        springHalo.material.opacity = 0.34 + pB * 0.22 + Math.sin(t * 3.2) * 0.06;
      });
    } else if (variant === 'ch1_merchant_camp') {
      // 5. 行商篷車營位 (Phase 4B.4 Full Craft Upgrade): Ancient-Ruins Forest-Green & Cream Timber Canopy + Diagonal Braces + Twin Hanging Warm Lanterns + Rich Potion/Scroll/Pouch Counter Goods + Woven Crimson-Gold Carpet + Elevated Top-Layer Ring!
      envGroup.userData.sceneFeatureTags = {
        floorTexKey: cfg.floorTex,
        hasUpgradedCh1Shop: true,
        hasForestCreamCanopy: true,
        hasTwinHangingLanterns: true,
        hasCounterGoods: true,
        hasWovenCarpet: true
      };
      var shopLantern = new THREE.PointLight(0xffb74d, 4.4, 22, 1.32);
      shopLantern.position.set(0, 3.0, -2.0);
      envGroup.add(shopLantern);
      addGroundDecal(THREE, tracker, envGroup, 0, -2.0, 5.2, 'soft_halo', 0xffa726, 0.30, 0.018);

      // Cozy Timber Boardwalk & Procedural Woven Crimson-Gold Merchant Carpet (carpetTopY = 0.072)
      var boardDeck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.06, 2.5), woodMat);
      boardDeck.position.set(0, 0.02, -0.85); boardDeck.receiveShadow = true;
      var carpetPbr = getProceduralPBRSet(THREE, 'ch1_woven_carpet', tracker);
      var carpetMat = new THREE.MeshStandardMaterial({
        map: carpetPbr.map, bumpMap: carpetPbr.bumpMap, bumpScale: 0.032, roughnessMap: carpetPbr.roughnessMap,
        roughness: 0.88, metalness: 0.08
      });
      var carpetTrimMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.52, metalness: 0.42 });
      var carpetBorder = new THREE.Mesh(new THREE.BoxGeometry(4.08, 0.026, 2.08), carpetTrimMat);
      carpetBorder.position.set(0, 0.053, -0.85); carpetBorder.receiveShadow = true;
      var carpet = new THREE.Mesh(new THREE.BoxGeometry(3.86, 0.030, 1.88), carpetMat);
      carpet.position.set(0, 0.057, -0.85); carpet.receiveShadow = true;
      envGroup.add(boardDeck, carpetBorder, carpet);

      // Solid Merchant Caravan Stall (registered 1:1 TALL collider so player stops cleanly in front of counter!)
      var stallGroup = new THREE.Group();
      stallGroup.name = 'ch1_upgraded_merchant_caravan';
      stallGroup.position.set(0, 0, -3.4);
      var darkTimberMat = new THREE.MeshStandardMaterial({
        map: woodPbr.map, bumpMap: woodPbr.bumpMap, bumpScale: 0.04,
        color: 0x543620, roughness: 0.86, metalness: 0.08
      });
      var brassTrimMat = new THREE.MeshStandardMaterial({ color: 0xd4a448, roughness: 0.28, metalness: 0.82 });
      var counter = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1.05, 1.48), woodMat);
      counter.position.set(0, 0.52, 0.55); counter.castShadow = true; counter.receiveShadow = true;
      var counterLedge = new THREE.Mesh(new THREE.BoxGeometry(4.68, 0.12, 1.62), darkTimberMat);
      counterLedge.position.set(0, 1.08, 0.55); counterLedge.castShadow = true; counterLedge.receiveShadow = true;
      var backWall = new THREE.Mesh(new THREE.BoxGeometry(4.35, 2.45, 0.30), darkTimberMat);
      backWall.position.set(0, 1.22, -0.36); backWall.castShadow = true;
      // 4 Timber posts + ridge beam + front valance beam + 4 diagonal timber roof braces (batched into 2 InstancedMeshes!)
      var sDummy = new THREE.Object3D();
      var postInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.11, 3.15, 6), darkTimberMat, 4);
      var postCoords = [[-2.12, -0.40], [2.12, -0.40], [-2.12, 1.22], [2.12, 1.22]];
      for (var pc = 0; pc < 4; pc++) {
        sDummy.position.set(postCoords[pc][0], 1.56, postCoords[pc][1]); sDummy.rotation.set(0, 0, 0); sDummy.scale.set(1, 1, 1); sDummy.updateMatrix();
        postInst.setMatrixAt(pc, sDummy.matrix);
      }
      postInst.instanceMatrix.needsUpdate = true;
      var beamInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), darkTimberMat, 6);
      // Top ridge beam + front eave beam + 4 diagonal corner knee-braces
      sDummy.position.set(0, 3.42, -0.35); sDummy.rotation.set(0, 0, 0); sDummy.scale.set(4.78, 0.16, 0.18); sDummy.updateMatrix(); beamInst.setMatrixAt(0, sDummy.matrix);
      sDummy.position.set(0, 2.86, 1.38); sDummy.rotation.set(0, 0, 0); sDummy.scale.set(4.84, 0.15, 0.16); sDummy.updateMatrix(); beamInst.setMatrixAt(1, sDummy.matrix);
      var brSpecs = [[-1.82, 2.66, 1.22, 0.72], [1.82, 2.66, 1.22, -0.72], [-1.82, 2.84, -0.38, 0.72], [1.82, 2.84, -0.38, -0.72]];
      for (var bsi = 0; bsi < 4; bsi++) {
        sDummy.position.set(brSpecs[bsi][0], brSpecs[bsi][1], brSpecs[bsi][2]);
        sDummy.rotation.set(0, 0, brSpecs[bsi][3]);
        sDummy.scale.set(0.76, 0.11, 0.11);
        sDummy.updateMatrix();
        beamInst.setMatrixAt(2 + bsi, sDummy.matrix);
      }
      beamInst.instanceMatrix.needsUpdate = true;
      // Forest-Green & Warm-Cream Striped Ruin-Caravan Fabric Canopy (batched into 2 InstancedMeshes!)
      var canopyGreenMat = new THREE.MeshStandardMaterial({ color: 0x1d4d38, roughness: 0.86, metalness: 0.04 });
      var canopyCreamMat = new THREE.MeshStandardMaterial({ color: 0xf2e8cf, roughness: 0.88, metalness: 0.02 });
      var canopyGeo = new THREE.BoxGeometry(0.96, 0.10, 2.48);
      var greenStrips = new THREE.InstancedMesh(canopyGeo, canopyGreenMat, 3); greenStrips.castShadow = true;
      var creamStrips = new THREE.InstancedMesh(canopyGeo, canopyCreamMat, 2); creamStrips.castShadow = true;
      var gIdx = 0, cIdx = 0;
      for (var stp = 0; stp < 5; stp++) {
        sDummy.position.set(-1.92 + stp * 0.96, 3.16, 0.42);
        sDummy.rotation.set(0.24, 0, 0); sDummy.scale.set(1, 1, 1); sDummy.updateMatrix();
        if (stp % 2 === 0) greenStrips.setMatrixAt(gIdx++, sDummy.matrix);
        else creamStrips.setMatrixAt(cIdx++, sDummy.matrix);
      }
      greenStrips.instanceMatrix.needsUpdate = true;
      creamStrips.instanceMatrix.needsUpdate = true;
      var valanceTrim = new THREE.Mesh(new THREE.BoxGeometry(4.86, 0.16, 0.08), canopyGreenMat);
      valanceTrim.position.set(0, 2.74, 1.56);

      // Twin Hanging Warm-Glow Brass/Iron Lanterns flanking front corners (gently sway & brighten on proximity!)
      var shopLanternPivots = [];
      var lantGlassMat = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffb74d, emissiveIntensity: 1.65, roughness: 0.18 });
      var lantHaloMat = new THREE.MeshBasicMaterial({
        map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker), color: 0xffca64, transparent: true, opacity: 0.62,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false
      });
      var lantXs = [-2.02, 2.02];
      for (var lti = 0; lti < 2; lti++) {
        var lPiv = new THREE.Group();
        lPiv.name = 'ch1_hanging_lantern_' + lti;
        lPiv.position.set(lantXs[lti], 2.78, 1.48);
        var lCord = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.36, 5), brassTrimMat);
        lCord.position.y = -0.18;
        var lCap = new THREE.Mesh(new THREE.ConeGeometry(0.20, 0.18, 6), brassTrimMat);
        lCap.position.y = -0.36;
        var lCore = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.28, 6), lantGlassMat);
        lCore.position.y = -0.54;
        var lFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.06, 6), brassTrimMat);
        lFoot.position.y = -0.70;
        var lGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), lantHaloMat);
        lGlow.position.set(0, -0.54, 0.16);
        lPiv.add(lCord, lCap, lCore, lFoot, lGlow);
        stallGroup.add(lPiv);
        shopLanternPivots.push(lPiv);
      }

      // Rich Counter Goods Display: 4 Glowing Potion Bottles + 3 Ribbon-Tied Parchment Scrolls + 2 Tied Leather Coin Pouches & Gold Stacks!
      var goodsGrp = new THREE.Group();
      goodsGrp.name = 'ch1_shop_counter_goods';
      var potCols = [0xef4444, 0x38bdf8, 0x22c55e, 0xf59e0b];
      var potGeo = new THREE.CylinderGeometry(0.10, 0.13, 0.26, 8);
      var corkGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.09, 6);
      var potMats = [];
      for (var pi4 = 0; pi4 < 4; pi4++) {
        var pMat = new THREE.MeshStandardMaterial({ color: potCols[pi4], emissive: potCols[pi4], emissiveIntensity: 0.72, roughness: 0.16, metalness: 0.12 });
        potMats.push(pMat);
        var pBot = new THREE.Mesh(potGeo, pMat);
        pBot.position.set(-1.55 + pi4 * 0.34, 1.27, 0.72 + (pi4 % 2) * 0.14);
        var pCork = new THREE.Mesh(corkGeo, darkTimberMat);
        pCork.position.set(-1.55 + pi4 * 0.34, 1.43, 0.72 + (pi4 % 2) * 0.14);
        goodsGrp.add(pBot, pCork);
      }
      // 3 Rolled Parchment Scrolls tied with crimson ribbons on right counter
      var parchMat = new THREE.MeshStandardMaterial({ color: 0xf5e6c8, roughness: 0.85 });
      var ribbonMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.65 });
      var scrollInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.072, 0.072, 0.62, 8), parchMat, 3);
      var ribInst = new THREE.InstancedMesh(new THREE.TorusGeometry(0.076, 0.018, 4, 8), ribbonMat, 3);
      var scrPos = [[1.05, 1.21, 0.72, 0.15], [1.26, 1.21, 0.86, -0.22], [1.16, 1.34, 0.78, 0.08]];
      for (var sci = 0; sci < 3; sci++) {
        sDummy.position.set(scrPos[sci][0], scrPos[sci][1], scrPos[sci][2]);
        sDummy.rotation.set(Math.PI * 0.5, 0, scrPos[sci][3]); sDummy.scale.set(1, 1, 1); sDummy.updateMatrix();
        scrollInst.setMatrixAt(sci, sDummy.matrix);
        sDummy.rotation.set(0, scrPos[sci][3], 0); sDummy.updateMatrix();
        ribInst.setMatrixAt(sci, sDummy.matrix);
      }
      scrollInst.instanceMatrix.needsUpdate = true;
      ribInst.instanceMatrix.needsUpdate = true;
      // 2 Tied Leather Coin Pouches + Glinting Gold Coin Stacks in center-left counter
      var leatherMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.86 });
      var goldCoinMat = new THREE.MeshStandardMaterial({ color: 0xffd54f, emissive: 0xd97706, emissiveIntensity: 0.48, metalness: 0.86, roughness: 0.20 });
      var pouchA = new THREE.Mesh(new THREE.DodecahedronGeometry(0.20, 0), leatherMat);
      pouchA.scale.set(1.0, 1.15, 0.92); pouchA.position.set(0.08, 1.30, 0.68);
      var pouchB = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 0), leatherMat);
      pouchB.scale.set(1.0, 1.15, 0.92); pouchB.position.set(0.42, 1.27, 0.82);
      var coinStack = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.16, 8), goldCoinMat);
      coinStack.position.set(0.32, 1.22, 0.56);
      goodsGrp.add(scrollInst, ribInst, pouchA, pouchB, coinStack);

      var wheelMat = new THREE.MeshStandardMaterial({ color: 0x5c391e, roughness: 0.84 });
      var wheelL = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.10, 6, 12), wheelMat);
      wheelL.position.set(-2.45, 0.74, 0.15); wheelL.rotation.y = Math.PI * 0.5;
      var wheelR = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.10, 6, 12), wheelMat);
      wheelR.position.set(2.45, 0.74, 0.15); wheelR.rotation.y = Math.PI * 0.5;
      stallGroup.add(counter, counterLedge, backWall, postInst, beamInst, greenStrips, creamStrips, valanceTrim, goodsGrp, wheelL, wheelR);
      envGroup.add(stallGroup);
      registerBoxObstacle(THREE, envGroup, obstacles, stallGroup, 'shop_stall', 'tall', 0.04);

      // Phase 4B.4: Elevated Proximity Interaction Ring cleanly ABOVE woven carpet (surfaceTopY = 0.072 -> ringY = 0.134!)
      interactTarget = { kind: 'shop', x: 0, z: -0.65, radius: (NS.config && NS.config.INTERACT_SHOP_RANGE) || 2.8, label: '🛒 逛商店 [F]' };
      addProximityInteractRing(0, -0.65, 0xffd54f, 1.22, 0.072);

      // Stacked wooden crates (solid LOW obstacles!)
      var crateCoords = [[-3.7, -2.5, 0.45], [-4.5, -1.9, 0.45], [-4.0, -2.2, 1.30], [3.9, -2.4, 0.45]];
      for (var cr = 0; cr < crateCoords.length; cr++) {
        var crate = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.88, 0.92), woodMat);
        crate.position.set(crateCoords[cr][0], crateCoords[cr][2], crateCoords[cr][1]);
        crate.rotation.y = cr * 0.35; crate.castShadow = true;
        envGroup.add(crate);
        if (crateCoords[cr][2] < 0.8) registerBoxObstacle(THREE, envGroup, obstacles, crate, 'shop_crate_' + cr, 'low', 0.02);
      }

      // Weapon Display Rack (solid LOW obstacle!)
      var rackGroup = new THREE.Group();
      rackGroup.position.set(4.6, 0, -1.0); rackGroup.rotation.y = -0.45;
      var rackBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.14), darkTimberMat); rackBar.position.y = 1.25;
      var rackLegL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.42), darkTimberMat); rackLegL.position.set(-0.92, 0.72, 0);
      var rackLegR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.42), darkTimberMat); rackLegR.position.set(0.92, 0.72, 0);
      var steelMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.78, roughness: 0.25 });
      for (var ws = -1; ws <= 1; ws++) {
        var dispBlade = new THREE.Mesh(new THREE.BoxGeometry(0.11, 1.28, 0.04), steelMat);
        dispBlade.position.set(ws * 0.52, 0.92, 0.08);
        var dispGuard = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.07, 0.08), goldCoinMat);
        dispGuard.position.set(ws * 0.52, 0.44, 0.08);
        rackGroup.add(dispBlade, dispGuard);
      }
      rackGroup.add(rackBar, rackLegL, rackLegR);
      envGroup.add(rackGroup);
      registerBoxObstacle(THREE, envGroup, obstacles, rackGroup, 'shop_weapon_rack', 'low', 0.04);

      variantUpdaters.push(function (t, stepDt, prox) {
        var pB = prox || 0;
        shopLantern.intensity = 4.2 + pB * 1.45 + Math.sin(t * 5.4) * 0.35;
        lantGlassMat.emissiveIntensity = 1.55 + pB * 0.95 + Math.sin(t * 4.8) * 0.18;
        lantHaloMat.opacity = 0.55 + pB * 0.32 + Math.sin(t * 5.4) * 0.08;
        for (var lpi = 0; lpi < shopLanternPivots.length; lpi++) {
          shopLanternPivots[lpi].rotation.z = Math.sin(t * (2.6 + pB * 1.8) + lpi * 1.7) * (0.045 + pB * 0.14);
        }
        for (var pmi4 = 0; pmi4 < potMats.length; pmi4++) {
          potMats[pmi4].emissiveIntensity = 0.68 + pB * 0.65 + Math.sin(t * 3.5 + pmi4) * 0.14;
        }
      });
    } else if (variant === 'ch1_shelter_fire') {
      // 6. 遺跡避風篝火: Dry forest gravel clearing + scorched pit + solid campfire (LOW) + solid stone benches (LOW) + barrels (LOW) + windbreak walls (TALL)!
      var campFire = createSculptedCampfireUnit(THREE, tracker, { scale: 0.96, lightIntensity: 5.0, lightDist: 21, emberCount: 16 });
      campFire.group.position.set(0, 0, -1.6);
      envGroup.add(campFire.group);
      registerCylinderObstacle(THREE, envGroup, obstacles, campFire.group, 'camp_fire_pit', 'low', 1.15, 0.70);

      // Phase 4B.4: Elevated Proximity Interaction Ring cleanly above gravel & restRing (surfaceTopY = 0.022 -> ringY = 0.084!)
      interactTarget = { kind: 'camp', x: 0, z: 0.55, radius: (NS.config && NS.config.INTERACT_CAMP_RANGE) || 2.8, label: '🔥 營火休整 [F]' };
      addProximityInteractRing(0, 0.55, 0xffab40, 1.12, 0.022);

      var restRing = new THREE.Mesh(
        new THREE.RingGeometry(3.55, 3.78, 36),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false })
      );
      restRing.rotation.x = -Math.PI * 0.5;
      restRing.position.set(0, 0.022, -1.6);
      envGroup.add(restRing);

      for (var sb = 0; sb < 2; sb++) {
        var sba = sb === 0 ? 0.52 : 2.62;
        var stBench = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.48, 0.60), stoneMat);
        stBench.position.set(Math.cos(sba) * 2.85, 0.24, -1.6 + Math.sin(sba) * 2.85);
        stBench.rotation.y = -sba + Math.PI * 0.5;
        stBench.castShadow = true;
        envGroup.add(stBench);
        registerBoxObstacle(THREE, envGroup, obstacles, stBench, 'camp_bench_' + sb, 'low', 0.02);
      }
      var barrelCoords = [[-3.8, -3.4], [-4.5, -2.8], [3.9, -3.2]];
      for (var br = 0; br < barrelCoords.length; br++) {
        var barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.36, 0.90, 10), woodMat);
        barrel.position.set(barrelCoords[br][0], 0.45, barrelCoords[br][1]);
        barrel.castShadow = true;
        envGroup.add(barrel);
        registerCylinderObstacle(THREE, envGroup, obstacles, barrel, 'camp_barrel_' + br, 'low', 0.40, 0.90);
      }
      for (var sw = -1; sw <= 1; sw++) {
        var wh2 = 2.25 - Math.abs(sw) * 0.40;
        var shelterWall = new THREE.Mesh(new THREE.BoxGeometry(3.4, wh2, 0.72), stoneMat);
        shelterWall.position.set(sw * 3.1, wh2 * 0.5, -5.8 + Math.abs(sw) * 0.75);
        shelterWall.rotation.y = -sw * 0.28;
        shelterWall.castShadow = true;
        envGroup.add(shelterWall);
        registerBoxObstacle(THREE, envGroup, obstacles, shelterWall, 'camp_windbreak_' + (sw + 1), 'tall', 0);
      }
      variantUpdaters.push(function (t, stepDt, prox) {
        campFire.update(stepDt, prox || 0);
        restRing.material.opacity = 0.42 + (prox || 0) * 0.26;
      });
    } else if (isCh2) {
      // ==================== PHASE 4A.2 CHAPTER 2 "MOLTEN FORGE" STRONG METALLIC PBR, BATCHED IRONWORK & 6 DIFFERENTIATED TRAPS ====================
      var forgeIronMat = new THREE.MeshStandardMaterial({ color: 0x343a48, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.35 });
      var forgeSteelMat = new THREE.MeshStandardMaterial({ color: 0x9aa6ba, roughness: 0.22, metalness: 0.92, envMapIntensity: 1.45 });
      var forgeChainMat = new THREE.MeshStandardMaterial({ color: 0x2d333d, roughness: 0.28, metalness: 0.90, envMapIntensity: 1.25 });
      var forgeCageMat = new THREE.MeshStandardMaterial({ color: 0x4c5668, roughness: 0.25, metalness: 0.90, envMapIntensity: 1.35 });
      var forgeGoldMat2 = new THREE.MeshStandardMaterial({ color: 0xd4a448, roughness: 0.24, metalness: 0.88, envMapIntensity: 1.35 });
      var forgeMagmaMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a });
      var forgeEmberGlowMat = new THREE.MeshBasicMaterial({ color: 0xffb74d });
      var sceneFeatureTags = {
        floorTexKey: cfg.floorTex,
        hasStrongMetallicPbr: true,
        hasCh2Shadows: true,
        hasContactAO: true,
        hasDarkGunmetalChains: true,
        chainsClearCenter: true
      };

      // InstancedMesh batching queues (keeps real-combat Ch2 DrawCalls <= 230 & Boss <= 260 EVEN with real shadows on!)
      var _batchDummy = new THREE.Object3D();
      var _chainUp = new THREE.Vector3(0, 1, 0);
      var _chainTan = new THREE.Vector3();
      var _chainQBase = new THREE.Quaternion();
      var _chainQRoll = new THREE.Quaternion();
      var _pillarSpecs = [];
      var _anvilSpecs = [];
      var _ironBarXforms = [];
      var _steelChainMatrices = [];
      var _anchorRingXforms = [];
      var _contactAoSpecs = [];
      var _rivetXforms = [];
      var _brassPipeXforms = [];

      function pushXform(arr, x, y, z, rx, ry, rz, sx, sy, sz) {
        arr.push([x, y, z, rx || 0, ry || 0, rz || 0, sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz]);
      }
      function addContactAO(x, z, r) {
        _contactAoSpecs.push([x, z, r || 1.35]);
      }
      function buildInstancedFromXforms(geo, mat, arr, castShad) {
        if (!arr || !arr.length) return null;
        var im = new THREE.InstancedMesh(geo, mat, arr.length);
        im.castShadow = !!castShad;
        im.receiveShadow = true;
        for (var ii = 0; ii < arr.length; ii++) {
          var t = arr[ii];
          _batchDummy.position.set(t[0], t[1], t[2]);
          _batchDummy.rotation.set(t[3], t[4], t[5]);
          _batchDummy.scale.set(t[6], t[7], t[8]);
          _batchDummy.updateMatrix();
          im.setMatrixAt(ii, _batchDummy.matrix);
        }
        im.instanceMatrix.needsUpdate = true;
        envGroup.add(im);
        return im;
      }
      // Phase 4A.3: Dark-Gunmetal Slender Oval 90-deg Interlocking Catenary Chain w/ Forged End Anchor Rings!
      function addChainSegment(x1, y1, z1, x2, y2, z2) {
        var dxC = x2 - x1, dyC = y2 - y1, dzC = z2 - z1;
        var dist3 = Math.sqrt(dxC * dxC + dyC * dyC + dzC * dzC);
        if (dist3 < 0.3) return;
        var sagAmp = Math.min(0.68, dist3 * 0.11);
        var n = Math.max(6, Math.min(44, Math.round(dist3 / 0.175)));
        var qEnd = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(dxC, dzC), 0));
        var mEnd1 = new THREE.Matrix4().compose(new THREE.Vector3(x1, y1, z1), qEnd, new THREE.Vector3(1.52, 1.52, 1.65));
        var mEnd2 = new THREE.Matrix4().compose(new THREE.Vector3(x2, y2, z2), qEnd, new THREE.Vector3(1.52, 1.52, 1.65));
        _steelChainMatrices.push(mEnd1, mEnd2);
        for (var ci = 0; ci < n; ci++) {
          var f = (ci + 0.5) / n;
          var df = 0.5 / n;
          var f0 = Math.max(0, f - df);
          var f1 = Math.min(1, f + df);
          var cx = x1 + dxC * f;
          var cy = y1 + dyC * f - Math.sin(f * Math.PI) * sagAmp;
          var cz = z1 + dzC * f;
          var y0 = y1 + dyC * f0 - Math.sin(f0 * Math.PI) * sagAmp;
          var y1p = y1 + dyC * f1 - Math.sin(f1 * Math.PI) * sagAmp;
          _chainTan.set(dxC * (f1 - f0), y1p - y0, dzC * (f1 - f0)).normalize();
          _chainQBase.setFromUnitVectors(_chainUp, _chainTan);
          _chainQRoll.setFromAxisAngle(_chainUp, (ci % 2 === 0) ? 0 : (Math.PI * 0.5));
          _chainQBase.multiply(_chainQRoll);
          var m4 = new THREE.Matrix4();
          m4.compose(new THREE.Vector3(cx, cy, cz), _chainQBase, new THREE.Vector3(0.62, 1.38, 0.72));
          _steelChainMatrices.push(m4);
        }
      }

      function addGiantAnvil(ax, az, rotY, idTag, withHotIngot) {
        _anvilSpecs.push({ x: ax, z: az, rotY: rotY || 0, withHotIngot: !!withHotIngot });
        addContactAO(ax, az, 1.55);
        var ry = rotY || 0;
        var halfW = 1.06;
        var halfD = 0.52;
        var bbHx = Math.abs(Math.cos(ry)) * halfW + Math.abs(Math.sin(ry)) * halfD;
        var bbHz = Math.abs(Math.sin(ry)) * halfW + Math.abs(Math.cos(ry)) * halfD;
        obstacles.push({
          id: idTag,
          shape: 'box',
          cover: 'low',
          cx: ax,
          cz: az,
          minX: ax - bbHx,
          maxX: ax + bbHx,
          minY: 0,
          maxY: 1.05,
          minZ: az - bbHz,
          maxZ: az + bbHz,
          halfX: bbHx,
          halfZ: bbHz
        });
        return null;
      }

      function addCastIronPillar(px, pz, h, idTag) {
        _pillarSpecs.push({ x: px, z: pz, h: h || 3.4 });
        addContactAO(px, pz, 1.65);
        obstacles.push({
          id: idTag,
          shape: 'box',
          cover: 'tall',
          cx: px,
          cz: pz,
          minX: px - 0.72,
          maxX: px + 0.72,
          minY: 0,
          maxY: (h || 3.4) + 0.35,
          minZ: pz - 0.72,
          maxZ: pz + 0.72,
          halfX: 0.72,
          halfZ: 0.72
        });
        return null;
      }

      if (variant === 'ch2_obsidian_hall') {
        // Ch2-1 黑曜鑄廳: Open central arena + outer perimeter & 4 corner cast-iron flame fissure traps!
        sceneFeatureTags.roomTrapType = 'fissure_vent';
        var hallLight = new THREE.PointLight(0xff8c3a, 2.9, 22, 1.45);
        hallLight.position.set(0, 4.2, -1.5);
        envGroup.add(hallLight);
        addCastIronPillar(-5.0, -2.0, 3.3, 'ch2_oh_pil_0');
        addCastIronPillar(5.0, 1.6, 3.3, 'ch2_oh_pil_1');
        addGiantAnvil(4.2, -4.2, -0.35, 'ch2_oh_anvil_0', true);
        addGiantAnvil(-4.6, 3.6, 0.42, 'ch2_oh_anvil_1', true);
        addChainSegment(-5.0, 3.2, -2.0, -8.8, 2.4, -5.6, 6);
        addChainSegment(5.0, 3.2, 1.6, 8.8, 2.4, 4.8, 6);
        var hbCoords = [[-8.6, -5.8], [8.6, -5.8], [-8.6, 4.8], [8.6, 4.8]];
        for (var hb = 0; hb < hbCoords.length; hb++) {
          pushXform(_brassPipeXforms, hbCoords[hb][0], 1.1, hbCoords[hb][1], 0, 0, 0, 1.0, 0.62, 1.0);
          pushXform(_rivetXforms, hbCoords[hb][0], 2.25, hbCoords[hb][1], 0, 0, 0, 2.6, 1.6, 2.6);
          obstacles.push({ id: 'ch2_oh_pipe_' + hb, shape: 'cylinder', cover: 'tall', cx: hbCoords[hb][0], cz: hbCoords[hb][1], radius: 0.45, r: 0.45, maxY: 2.4 });
        }
        // Traps STRICTLY along outer perimeter & 4 corners (central combat arena wide open!)
        lavaVentSlots.push(
          { x: -6.4, z: -4.4, r: 2.2, trapType: 'fissure_vent' },
          { x: 6.4, z: -4.4, r: 2.2, trapType: 'fissure_vent' },
          { x: -6.4, z: 4.2, r: 2.2, trapType: 'fissure_vent' },
          { x: 6.4, z: 4.2, r: 2.2, trapType: 'fissure_vent' }
        );
      } else if (variant === 'ch2_magma_canal') {
        // Ch2-2 熔流運河: Strong Cold-Steel Riveted Bridge + 3D Interlaced Iron Cage Grates & Hanging Chains over Left/Right Magma Canals + Side-Canal Surges (Center Bridge SAFE!)
        sceneFeatureTags.hasMagmaCanalGrate = true;
        sceneFeatureTags.hasHeavyIronwork = true;
        sceneFeatureTags.roomTrapType = 'canal_surge';
        var canalLight = new THREE.PointLight(0xff6b1a, 3.3, 24, 1.38);
        canalLight.position.set(0, 3.8, 0);
        envGroup.add(canalLight);
        var riverXs = [-6.8, 6.8];
        var riverGlowMats = [];
        for (var rvC = 0; rvC < riverXs.length; rvC++) {
          var rxC = riverXs[rvC];
          var glowStripMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a, transparent: true, opacity: 0.48, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
          var glowStrip = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 21.0), glowStripMat);
          glowStrip.rotation.x = -Math.PI * 0.5;
          glowStrip.position.set(rxC, 0.014, 0);
          envGroup.add(glowStrip);
          riverGlowMats.push(glowStripMat);
          // 3D Heavy Steel Curb Girders & Longitudinal Iron Cage Bars (all batched!)
          pushXform(_ironBarXforms, rxC - 2.25, 0.10, 0, 0, 0, 0, 0.34, 0.20, 20.4);
          pushXform(_ironBarXforms, rxC + 2.25, 0.10, 0, 0, 0, 0, 0.34, 0.20, 20.4);
          for (var lb = -1; lb <= 1; lb++) {
            pushXform(_ironBarXforms, rxC + lb * 1.12, 0.045, 0, 0, 0, 0, 0.11, 0.08, 19.6);
          }
          // Transverse 3D forged iron cage crossbars + giant rivets along bridge edges!
          for (var tb = -8; tb <= 8; tb += 2) {
            pushXform(_ironBarXforms, rxC, 0.055, tb * 1.15, 0, 0, 0, 4.45, 0.08, 0.13);
            pushXform(_rivetXforms, rxC < 0 ? -4.45 : 4.45, 0.20, tb * 1.15, 0, 0, 0, 1.35, 1.0, 1.35);
          }
          // Outer perimeter iron-cage stanchion posts & dark-gunmetal catenary guard chains (NEVER crowding central bridge!)
          var outerEdge = rxC < 0 ? -9.15 : 9.15;
          for (var cpz = -6; cpz <= 6; cpz += 4) {
            pushXform(_ironBarXforms, outerEdge, 0.72, cpz, 0, 0, 0, 0.20, 1.44, 0.20);
          }
          addChainSegment(outerEdge, 1.24, -6, outerEdge, 1.24, -2);
          addChainSegment(outerEdge, 1.24, -2, outerEdge, 1.24, 2);
          addChainSegment(outerEdge, 1.24, 2, outerEdge, 1.24, 6);
        }
        // Center bridge heavy steel cross-ribs
        for (var brZ = -7; brZ <= 7; brZ += 3.5) {
          pushXform(_ironBarXforms, 0, 0.032, brZ, 0, 0, 0, 8.6, 0.05, 0.18);
        }
        addCastIronPillar(-6.2, -4.8, 3.4, 'ch2_mc_pil_0');
        addCastIronPillar(6.2, -4.8, 3.4, 'ch2_mc_pil_1');
        addCastIronPillar(-6.2, 4.4, 3.1, 'ch2_mc_pil_2');
        addGiantAnvil(0, -2.0, 0, 'ch2_mc_anvil_0', true);
        // Side-canal magma surges ONLY on left/right iron-cage rivers (central steel bridge stays safe!)
        lavaVentSlots.push(
          { x: -6.4, z: -2.4, r: 2.35, trapType: 'canal_surge' },
          { x: 6.4, z: -2.4, r: 2.35, trapType: 'canal_surge' },
          { x: -6.4, z: 2.6, r: 2.35, trapType: 'canal_surge' },
          { x: 6.4, z: 2.6, r: 2.35, trapType: 'canal_surge' }
        );
        variantUpdaters.push(function (t) {
          for (var riG = 0; riG < riverGlowMats.length; riG++) {
            riverGlowMats[riG].opacity = 0.40 + Math.sin(t * 3.4 + riG) * 0.14;
          }
        });
      } else if (variant === 'ch2_anvil_yard') {
        // Ch2-3 巨砧試煉場: 4 Forged Anvils + Anvil-Side Forging Shockwave Relief Vents!
        sceneFeatureTags.roomTrapType = 'anvil_shock';
        var yardLight = new THREE.PointLight(0xffa726, 2.9, 22, 1.45);
        yardLight.position.set(1.0, 4.4, -1.0);
        envGroup.add(yardLight);
        addGiantAnvil(-4.6, -3.4, 0.25, 'ch2_ay_anvil_0', true);
        addGiantAnvil(4.6, -3.4, -0.25, 'ch2_ay_anvil_1', true);
        addGiantAnvil(-4.6, 2.6, -0.3, 'ch2_ay_anvil_2', true);
        addGiantAnvil(4.6, 2.6, 0.3, 'ch2_ay_anvil_3', true);
        addCastIronPillar(0, -5.2, 3.5, 'ch2_ay_pil_0');
        addChainSegment(0, 3.5, -5.2, -6.2, 2.2, -9.2);
        addChainSegment(0, 3.5, -5.2, 6.2, 2.2, -9.2);
        // Shockwave relief traps beside the giant anvils!
        lavaVentSlots.push(
          { x: -4.6, z: -1.2, r: 2.55, trapType: 'anvil_shock' },
          { x: 4.6, z: -1.2, r: 2.55, trapType: 'anvil_shock' },
          { x: -4.6, z: 4.6, r: 2.55, trapType: 'anvil_shock' },
          { x: 4.6, z: 4.6, r: 2.55, trapType: 'anvil_shock' }
        );
      } else if (variant === 'ch2_steam_gallery') {
        // Ch2-4 蒸氣管廊: Cold Riveted Steel Deck + Thick Brass Pipelines + Steel Cage Guards + Linear High-Pressure White Steam Jet Traps!
        sceneFeatureTags.hasSteamPipes = true;
        sceneFeatureTags.hasLinearSteamTrap = true;
        sceneFeatureTags.roomTrapType = 'steam_jet';
        var steamLight = new THREE.PointLight(0x93c5fd, 2.8, 22, 1.38);
        steamLight.position.set(0, 4.4, -0.6);
        envGroup.add(steamLight);
        var sgCols = [[-6.2, -4.6], [6.2, -4.6], [-6.2, 4.0], [6.2, 4.0]];
        for (var sgi = 0; sgi < sgCols.length; sgi++) {
          addCastIronPillar(sgCols[sgi][0], sgCols[sgi][1], 3.6, 'ch2_sg_pil_' + sgi);
          var pipeX = sgCols[sgi][0] + (sgCols[sgi][0] < 0 ? 0.78 : -0.78);
          pushXform(_brassPipeXforms, pipeX, 1.9, sgCols[sgi][1], 0, 0, 0, 1.0, 1.0, 1.0);
        }
        pushXform(_brassPipeXforms, -7.2, 3.15, -0.3, Math.PI * 0.5, 0, 0, 1.12, 2.35, 1.12);
        pushXform(_brassPipeXforms, 7.2, 3.15, -0.3, Math.PI * 0.5, 0, 0, 1.12, 2.35, 1.12);
        for (var sgR = -5; sgR <= 5; sgR += 2.5) {
          pushXform(_ironBarXforms, -7.45, 0.95, sgR, 0, 0, 0, 0.16, 1.9, 0.16);
          pushXform(_ironBarXforms, 7.45, 0.95, sgR, 0, 0, 0, 0.16, 1.9, 0.16);
          pushXform(_rivetXforms, -5.2, 0.05, sgR, 0, 0, 0, 1.4, 0.8, 1.4);
          pushXform(_rivetXforms, 5.2, 0.05, sgR, 0, 0, 0, 1.4, 0.8, 1.4);
        }
        addChainSegment(-6.2, 3.2, -4.6, 6.2, 3.2, -4.6, 10);

        // Batched steam wisps (1 InstancedMesh instead of 3 individual Sprites — saves 2 DrawCalls in Ch2-4!)
        var steamTex = getSoftVfxTexture(THREE, 'vfx_heat_smoke', tracker);
        var steamOrigins = [[-7.0, -1.6], [7.0, 1.2], [-6.8, 3.8]];
        var steamWispMat = new THREE.MeshBasicMaterial({ map: steamTex, color: 0xe2e8f0, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
        var steamWispInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.8, 1.8), steamWispMat, steamOrigins.length);
        envGroup.add(steamWispInst);
        variantUpdaters.push(function (t) {
          for (var wi = 0; wi < steamOrigins.length; wi++) {
            var pcyc = (t * 0.42 + wi * 0.33) % 1.0;
            var scW = 0.85 + pcyc * 0.75;
            _batchDummy.position.set(steamOrigins[wi][0], 1.4 + pcyc * 2.4, steamOrigins[wi][1]);
            _batchDummy.rotation.set(-0.55, 0, 0);
            _batchDummy.scale.set(scW, scW, 1);
            _batchDummy.updateMatrix();
            steamWispInst.setMatrixAt(wi, _batchDummy.matrix);
          }
          steamWispInst.instanceMatrix.needsUpdate = true;
        });
        addGiantAnvil(0, -1.2, 0, 'ch2_sg_anvil_0', false);
        // 4 Wall-mounted LINEAR RECTANGULAR HIGH-PRESSURE WHITE STEAM JETS + batched 3-InstancedMesh wall nozzles (saves 9 DC in Ch2-4!) + 1:1 valve housing colliders!
        var sgValves = [
          { x: -7.5, z: -3.2, facing: Math.PI * 0.5, syncGroup: 0 },
          { x: 7.5, z: -0.4, facing: -Math.PI * 0.5, syncGroup: 1 },
          { x: -7.5, z: 2.4, facing: Math.PI * 0.5, syncGroup: 0 },
          { x: 7.5, z: 5.0, facing: -Math.PI * 0.5, syncGroup: 1 }
        ];
        var sgNozBoxInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.92, 0.86, 0.56), forgeIronMat, sgValves.length);
        var sgNozTubeInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.34, 0.68, 8), forgeGoldMat2, sgValves.length);
        var sgNozWheelInst = new THREE.InstancedMesh(new THREE.TorusGeometry(0.28, 0.05, 5, 10), new THREE.MeshStandardMaterial({ color: 0xc82333, roughness: 0.34, metalness: 0.65 }), sgValves.length);
        for (var svi = 0; svi < sgValves.length; svi++) {
          var sv = sgValves[svi];
          var dirS = Math.sin(sv.facing);
          var vx = sv.x - dirS * 0.18;
          _batchDummy.position.set(vx, 0.62, sv.z); _batchDummy.rotation.set(0, sv.facing, 0); _batchDummy.scale.set(1, 1, 1); _batchDummy.updateMatrix();
          sgNozBoxInst.setMatrixAt(svi, _batchDummy.matrix);
          _batchDummy.position.set(sv.x + dirS * 0.24, 0.68, sv.z); _batchDummy.rotation.set(0, 0, Math.PI * 0.5); _batchDummy.updateMatrix();
          sgNozTubeInst.setMatrixAt(svi, _batchDummy.matrix);
          _batchDummy.position.set(sv.x - dirS * 0.12, 1.18, sv.z); _batchDummy.rotation.set(0, sv.facing, 0); _batchDummy.updateMatrix();
          sgNozWheelInst.setMatrixAt(svi, _batchDummy.matrix);
          obstacles.push({
            id: 'ch2_sg_valve_' + svi, shape: 'box', cover: 'low',
            minX: vx - 0.38, maxX: vx + 0.38, minY: 0, maxY: 1.3, minZ: sv.z - 0.48, maxZ: sv.z + 0.48,
            cx: vx, cz: sv.z, halfX: 0.38, halfZ: 0.48
          });
          lavaVentSlots.push({ x: sv.x, z: sv.z, trapType: 'steam_jet', shape: 'rect', length: 9.6, width: 2.2, facing: sv.facing, syncGroup: sv.syncGroup, batchedNozzle: true });
        }
        sgNozBoxInst.instanceMatrix.needsUpdate = true;
        sgNozTubeInst.instanceMatrix.needsUpdate = true;
        sgNozWheelInst.instanceMatrix.needsUpdate = true;
        envGroup.add(sgNozBoxInst, sgNozTubeInst, sgNozWheelInst);
      } else if (variant === 'ch2_foundry_core') {
        // Ch2-5 爐心精煉台: Giant Central Industrial Steel-Cage Blast Smelter (Cracked Molten Magma Crust Core + Rising Cage Embers) + Counter-Rotating Cooling Gear Rings + Alternating '+' / '×' 3D Molten Firewalls!
        sceneFeatureTags.centralCoreModelKey = 'ch2_industrial_steel_cage_smelter';
        sceneFeatureTags.hasRadialChannelTrap = true;
        sceneFeatureTags.hasRadialFirewall3State = true;
        sceneFeatureTags.hasMagmaCoreTexture = true;
        sceneFeatureTags.magmaCoreTexKey = 'ch2_magma_core';
        sceneFeatureTags.roomTrapType = 'radial_channel';
        var coreLight = new THREE.PointLight(0xff5722, 3.8, 25, 1.35);
        coreLight.position.set(0, 3.8, 0);
        envGroup.add(coreLight);

        // === CENTRAL INDUSTRIAL STEEL-CAGE BLAST SMELTER (1:1 circular tall collider r=2.60!) ===
        var smelterGrp = new THREE.Group();
        smelterGrp.name = 'ch2_industrial_steel_cage_smelter';
        var hearthBase = new THREE.Mesh(new THREE.CylinderGeometry(2.38, 2.62, 0.62, 8), forgeIronMat);
        hearthBase.position.y = 0.31; hearthBase.castShadow = false; hearthBase.receiveShadow = true;
        var sunkenPool = new THREE.Mesh(
          new THREE.CircleGeometry(2.10, 16),
          new THREE.MeshBasicMaterial({ color: 0xd9380a, side: THREE.DoubleSide })
        );
        sunkenPool.rotation.x = -Math.PI * 0.5; sunkenPool.position.y = 0.64;
        var magmaCorePbr = getProceduralPBRSet(THREE, 'ch2_magma_core', tracker);
        var furnaceOrbMat = new THREE.MeshStandardMaterial({
          map: magmaCorePbr.map,
          emissiveMap: magmaCorePbr.map,
          bumpMap: magmaCorePbr.bumpMap,
          bumpScale: 0.095,
          roughnessMap: magmaCorePbr.roughnessMap,
          color: 0xffffff,
          emissive: 0xff6b14,
          emissiveIntensity: 1.22,
          roughness: 0.62,
          metalness: 0.24
        });
        var furnaceOrb = new THREE.Mesh(new THREE.IcosahedronGeometry(1.12, 2), furnaceOrbMat);
        furnaceOrb.position.y = 2.18;
        // 12 Slowly Rising Glowing Embers inside the steel containment cage (1 InstancedMesh!)
        var smelterEmbersInst = new THREE.InstancedMesh(
          tracker ? tracker.getSharedGeo('c2_core_emb', function () { return new THREE.OctahedronGeometry(0.075, 0); }) : new THREE.OctahedronGeometry(0.075, 0),
          forgeEmberGlowMat,
          12
        );
        function updateSmelterEmbers(t) {
          for (var sei = 0; sei < 12; sei++) {
            var cycE = (t * 0.42 + sei * 0.083) % 1.0;
            var angE = sei * 1.65 + t * 0.85;
            var radE = 1.08 + (sei % 3) * 0.30;
            var scE = Math.sin(cycE * Math.PI) * (0.75 + (sei % 2) * 0.45);
            _batchDummy.position.set(Math.cos(angE) * radE, 0.78 + cycE * 2.95, Math.sin(angE) * radE);
            _batchDummy.rotation.set(t * 3 + sei, angE, sei);
            _batchDummy.scale.set(scE, scE * 1.4, scE);
            _batchDummy.updateMatrix();
            smelterEmbersInst.setMatrixAt(sei, _batchDummy.matrix);
          }
          smelterEmbersInst.instanceMatrix.needsUpdate = true;
        }
        updateSmelterEmbers(0);
        // 8 Thick curved dark-steel containment cage ribs folded into shared _ironBarXforms (saves 1 DC!)
        for (var cri = 0; cri < 8; cri++) {
          var cra = (cri / 8) * Math.PI * 2;
          pushXform(_ironBarXforms, Math.cos(cra) * 2.12, 2.08, Math.sin(cra) * 2.12, 0, -cra, 0, 0.24, 3.15, 0.34);
        }
        // Batch all 5 smelter hoops (3 cage hoops + upper/lower gear rims) into 1 InstancedMesh (saves 4 DC!)
        var smelterHoopsInst = new THREE.InstancedMesh(new THREE.TorusGeometry(2.20, 0.14, 6, 18), forgeSteelMat, 5);
        _batchDummy.position.set(0, 0.62, 0); _batchDummy.rotation.set(Math.PI * 0.5, 0, 0); _batchDummy.scale.set(1.10, 1.10, 1); _batchDummy.updateMatrix(); smelterHoopsInst.setMatrixAt(0, _batchDummy.matrix);
        _batchDummy.position.set(0, 2.05, 0); _batchDummy.scale.set(0.99, 0.99, 0.9); _batchDummy.updateMatrix(); smelterHoopsInst.setMatrixAt(1, _batchDummy.matrix);
        _batchDummy.position.set(0, 3.58, 0); _batchDummy.scale.set(0.93, 0.93, 1.15); _batchDummy.updateMatrix(); smelterHoopsInst.setMatrixAt(2, _batchDummy.matrix);
        _batchDummy.position.set(0, 2.88, 0); _batchDummy.scale.set(1.13, 1.13, 0.80); _batchDummy.updateMatrix(); smelterHoopsInst.setMatrixAt(3, _batchDummy.matrix);
        _batchDummy.position.set(0, 1.24, 0); _batchDummy.scale.set(1.15, 1.15, 0.85); _batchDummy.updateMatrix(); smelterHoopsInst.setMatrixAt(4, _batchDummy.matrix);
        smelterHoopsInst.instanceMatrix.needsUpdate = true;

        // Dual Counter-Rotating Heavy Cold-Steel Cooling Gear Teeth batched into ONE 24-tooth InstancedMesh (saves 1 DC!)
        var gToothGeo = new THREE.BoxGeometry(0.32, 0.20, 0.42);
        var smelterTeethInst = new THREE.InstancedMesh(gToothGeo, forgeSteelMat, 24);
        function updateSmelterGearTeeth(angU, angL) {
          for (var gt = 0; gt < 12; gt++) {
            var gta = (gt / 12) * Math.PI * 2 + angU;
            _batchDummy.position.set(Math.cos(gta) * 2.66, 2.88, Math.sin(gta) * 2.66);
            _batchDummy.rotation.set(0, -gta, 0);
            _batchDummy.scale.set(1, 1, 1);
            _batchDummy.updateMatrix();
            smelterTeethInst.setMatrixAt(gt, _batchDummy.matrix);
            var gta2 = (gt / 12) * Math.PI * 2 + 0.13 + angL;
            _batchDummy.position.set(Math.cos(gta2) * 2.72, 1.24, Math.sin(gta2) * 2.72);
            _batchDummy.rotation.set(0, -gta2, 0);
            _batchDummy.updateMatrix();
            smelterTeethInst.setMatrixAt(12 + gt, _batchDummy.matrix);
          }
          smelterTeethInst.instanceMatrix.needsUpdate = true;
        }
        updateSmelterGearTeeth(0, 0);
        smelterGrp.add(hearthBase, sunkenPool, furnaceOrb, smelterEmbersInst, smelterHoopsInst, smelterTeethInst);
        envGroup.add(smelterGrp);

        addCastIronPillar(-7.2, -5.2, 3.8, 'ch2_fc_pil_0');
        addCastIronPillar(7.2, -5.2, 3.8, 'ch2_fc_pil_1');
        addCastIronPillar(-7.2, 5.2, 3.8, 'ch2_fc_pil_2');
        addCastIronPillar(7.2, 5.2, 3.8, 'ch2_fc_pil_3');
        addContactAO(0, 0, 3.4);
        addChainSegment(-1.9, 3.65, -1.9, -7.0, 4.05, -5.0);
        addChainSegment(1.9, 3.65, -1.9, 7.0, 4.05, -5.0);
        addChainSegment(-1.9, 3.65, 1.9, -7.0, 4.05, 5.0);
        addChainSegment(1.9, 3.65, 1.9, 7.0, 4.05, 5.0);

        obstacles.push({
          id: 'ch2_fc_central_smelter',
          shape: 'cylinder',
          cover: 'tall',
          cx: 0,
          cz: 0,
          radius: 2.60,
          r: 2.60,
          maxY: 4.0
        });

        // 8 Alternating Radial Molten Slag Pulse Channels: Group 0 = '+' cardinal, Group 1 = '×' diagonal!
        // Idle state: calm deep dark-crimson cooled ember beds (high contrast vs Warn orange-gold & Active 3D magma firewall!)
        var rcBedMat = new THREE.MeshBasicMaterial({ color: 0x5c140a, transparent: true, opacity: 0.44, side: THREE.DoubleSide, depthWrite: false });
        var rcBedInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.62, 8.4), rcBedMat, 8);
        for (var rci = 0; rci < 8; rci++) {
          var rcAng = (rci / 8) * Math.PI * 2;
          var isDiag = (rci % 2 === 1);
          var rcSin = Math.sin(rcAng), rcCos = Math.cos(rcAng);
          var rcMidD = 2.55 + 4.2;
          pushXform(_ironBarXforms, rcSin * rcMidD + rcCos * 0.92, 0.04, rcCos * rcMidD - rcSin * 0.92, 0, rcAng, 0, 0.14, 0.08, 8.4);
          pushXform(_ironBarXforms, rcSin * rcMidD - rcCos * 0.92, 0.04, rcCos * rcMidD + rcSin * 0.92, 0, rcAng, 0, 0.14, 0.08, 8.4);
          _batchDummy.position.set(rcSin * rcMidD, 0.026, rcCos * rcMidD);
          _batchDummy.rotation.set(-Math.PI * 0.5, 0, -rcAng);
          _batchDummy.scale.set(1, 1, 1);
          _batchDummy.updateMatrix();
          rcBedInst.setMatrixAt(rci, _batchDummy.matrix);
          lavaVentSlots.push({
            x: rcSin * 2.55,
            z: rcCos * 2.55,
            trapType: 'radial_channel',
            shape: 'rect',
            length: 8.4,
            width: 1.85,
            facing: rcAng,
            syncGroup: isDiag ? 1 : 0
          });
        }
        rcBedInst.instanceMatrix.needsUpdate = true;
        envGroup.add(rcBedInst);
        variantUpdaters.push(function (t) {
          updateSmelterGearTeeth(t * 0.55, -t * 0.42);
          updateSmelterEmbers(t);
          furnaceOrb.rotation.y = t * 0.48;
          furnaceOrb.rotation.x = Math.sin(t * 0.65) * 0.22;
          furnaceOrb.position.y = 2.18 + Math.sin(t * 2.8) * 0.12;
          furnaceOrbMat.emissiveIntensity = 1.15 + Math.sin(t * 4.2) * 0.26;
          var pSc = 0.97 + Math.sin(t * 4.2) * 0.045;
          furnaceOrb.scale.set(pSc, pSc, pSc);
        });
      } else if (variant === 'ch2_forge_merchant') {
        // 1. 鍛造行商營位: Armored Forge Merchant Wagon Stall (sloped corrugated iron awning w/ brass rivets & warm hanging lanterns, miniature weapons rack, glowing bellows forge, crimson-gold mat!)
        sceneFeatureTags.hasArmoredWagonRoof = true;
        var fShopLight = new THREE.PointLight(0xffb74d, 4.4, 22, 1.35);
        fShopLight.position.set(0, 3.2, -1.8);
        envGroup.add(fShopLight);
        addGroundDecal(THREE, tracker, envGroup, 0, -1.8, 5.4, 'soft_halo', 0xff9800, 0.28, 0.018);

        // Deep crimson-gold forged floor mat (replacing pink flat slab!)
        var matTrim = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.03, 2.25), forgeGoldMat2);
        matTrim.position.set(0, 0.022, -0.75); matTrim.receiveShadow = true;
        var matCenter = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.04, 1.98), new THREE.MeshStandardMaterial({ color: 0x5c1116, roughness: 0.90 }));
        matCenter.position.set(0, 0.028, -0.75); matCenter.receiveShadow = true;
        envGroup.add(matTrim, matCenter);

        var cartGrp = new THREE.Group();
        cartGrp.name = 'armored_merchant_wagon';
        cartGrp.position.set(0, 0, -3.5);
        var chassis = new THREE.Mesh(new THREE.BoxGeometry(4.8, 1.15, 1.85), forgeIronMat);
        chassis.position.set(0, 0.78, 0.25); chassis.castShadow = true;
        var counterTop = new THREE.Mesh(new THREE.BoxGeometry(4.95, 0.16, 1.05), forgeGoldMat2);
        counterTop.position.set(0, 1.36, 0.95); counterTop.castShadow = true;
        var backArmor = new THREE.Mesh(new THREE.BoxGeometry(4.7, 2.25, 0.28), forgeSteelMat);
        backArmor.position.set(0, 1.85, -0.58); backArmor.castShadow = true;
        // 4 Riveted corner canopy support posts
        var wPostGeo = new THREE.CylinderGeometry(0.09, 0.11, 2.95, 6);
        var wPostPts = [[-2.25, -0.55], [2.25, -0.55], [-2.25, 1.15], [2.25, 1.15]];
        for (var wp = 0; wp < wPostPts.length; wp++) {
          var wP = new THREE.Mesh(wPostGeo, forgeSteelMat);
          wP.position.set(wPostPts[wp][0], 1.65, wPostPts[wp][1]);
          cartGrp.add(wP);
        }
        // Sloped corrugated armored iron awning roof w/ brass rivets!
        var roofRibMatA = new THREE.MeshStandardMaterial({ color: 0x3b414c, roughness: 0.48, metalness: 0.74 });
        var roofRibMatB = new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.56, metalness: 0.68 });
        for (var rrM = 0; rrM < 7; rrM++) {
          var ribM = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 2.55), rrM % 2 === 0 ? roofRibMatA : roofRibMatB);
          ribM.position.set(-2.28 + rrM * 0.76, 3.16, 0.35);
          ribM.rotation.x = 0.26; ribM.castShadow = true;
          cartGrp.add(ribM);
        }
        var roofFrontTrim = new THREE.Mesh(new THREE.BoxGeometry(5.38, 0.18, 0.18), forgeGoldMat2);
        roofFrontTrim.position.set(0, 2.86, 1.56);
        cartGrp.add(roofFrontTrim);
        // Dangling warm glowing lanterns under front eaves (gently sway & brighten on proximity!)
        var lantGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe082 });
        var ch2LanternPivots = [];
        var lXs = [-1.8, 0, 1.8];
        for (var li = 0; li < lXs.length; li++) {
          var lPiv2 = new THREE.Group();
          lPiv2.position.set(lXs[li], 2.83, 1.48);
          var lChain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.42, 5), forgeIronMat);
          lChain.position.set(0, -0.21, 0);
          var lBulb = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), lantGlowMat);
          lBulb.position.set(0, -0.49, 0);
          lPiv2.add(lChain, lBulb);
          cartGrp.add(lPiv2);
          ch2LanternPivots.push(lPiv2);
        }
        // Heavy iron-spoked armored wheels on left & right sides
        var wWheelL = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.12, 6, 12), forgeSteelMat);
        wWheelL.position.set(-2.55, 0.76, 0.20); wWheelL.rotation.y = Math.PI * 0.5;
        var wWheelR = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.12, 6, 12), forgeSteelMat);
        wWheelR.position.set(2.55, 0.76, 0.20); wWheelR.rotation.y = Math.PI * 0.5;
        cartGrp.add(chassis, counterTop, backArmor, wWheelL, wWheelR);
        envGroup.add(cartGrp);
        registerBoxObstacle(THREE, envGroup, obstacles, cartGrp, 'ch2_shop_cart', 'tall', 0.04);

        // Right-side Miniature Weapons Display Rack (Sword + Shield + Axe silhouettes!)
        var fRack = new THREE.Group();
        fRack.position.set(4.5, 0, -1.6); fRack.rotation.y = -0.48;
        var frLegL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.75, 0.46), forgeIronMat); frLegL.position.set(-1.05, 0.88, 0);
        var frLegR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.75, 0.46), forgeIronMat); frLegR.position.set(1.05, 0.88, 0);
        var frBar = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.14, 0.16), forgeGoldMat2); frBar.position.y = 1.48;
        var miniSword = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.38, 0.05), forgeSteelMat); miniSword.position.set(-0.62, 1.05, 0.10);
        var miniShield = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.78, 0.10), forgeIronMat); miniShield.position.set(0.0, 1.02, 0.12);
        var miniShieldTrim = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.12), forgeGoldMat2); miniShieldTrim.position.set(0.0, 1.02, 0.12);
        var miniAxeH = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.28, 6), forgeIronMat); miniAxeH.position.set(0.64, 1.02, 0.10);
        var miniAxeB = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.06), forgeSteelMat); miniAxeB.position.set(0.76, 1.42, 0.10);
        fRack.add(frLegL, frLegR, frBar, miniSword, miniShield, miniShieldTrim, miniAxeH, miniAxeB);
        envGroup.add(fRack);
        registerBoxObstacle(THREE, envGroup, obstacles, fRack, 'ch2_shop_rack', 'low', 0.04);

        // Left-side Glowing Red-Coal Bellows Forge Stove!
        var coalForge = new THREE.Group();
        coalForge.position.set(-4.4, 0, -2.0); coalForge.rotation.y = 0.42;
        var cfBase = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.94, 0.95, 8), forgeIronMat); cfBase.position.y = 0.48; cfBase.castShadow = true;
        var cfCoal = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.64, 0.14, 8), forgeMagmaMat); cfCoal.position.y = 0.98;
        var cfHood = new THREE.Mesh(new THREE.ConeGeometry(0.82, 1.15, 6), forgeSteelMat); cfHood.position.y = 2.05;
        coalForge.add(cfBase, cfCoal, cfHood);
        envGroup.add(coalForge);
        registerCylinderObstacle(THREE, envGroup, obstacles, coalForge, 'ch2_shop_coalforge', 'low', 0.96, 1.2);

        interactTarget = { kind: 'shop', x: 0, z: -0.65, radius: (NS.config && NS.config.INTERACT_SHOP_RANGE) || 2.8, label: '🛒 逛商店 [F]' };
        addProximityInteractRing(0, -0.65, 0xffd54f, 1.22, 0.048);
        variantUpdaters.push(function (t, stepDt, prox) {
          var pB = prox || 0;
          fShopLight.intensity = 4.3 + pB * 1.45 + Math.sin(t * 4.8) * 0.25;
          for (var l2i = 0; l2i < ch2LanternPivots.length; l2i++) {
            ch2LanternPivots[l2i].rotation.z = Math.sin(t * (2.5 + pB * 2.0) + l2i * 1.5) * (0.04 + pB * 0.14);
          }
          cfCoal.scale.setScalar(1.0 + pB * 0.08 + Math.sin(t * 6.0) * 0.03);
        });
      } else if (variant === 'ch2_ember_camp') {
        // 2. 淬火冷泉站 (Option A Cool-vs-Hot Contrast): ZERO wooden campfire! Octagonal forged-iron basin filled w/ shimmering cerulean quenching cold spring water + cool rising mist + side mini warm forge + weapon cooling rack!
        sceneFeatureTags.hasColdSpringPool = true;
        var springCoolLight = new THREE.PointLight(0x38bdf8, 4.4, 22, 1.32);
        springCoolLight.position.set(0, 2.8, -1.6);
        envGroup.add(springCoolLight);

        var basinGrp = new THREE.Group();
        basinGrp.name = 'quenching_cold_spring';
        basinGrp.position.set(0, 0, -1.6);
        var octWall = new THREE.Mesh(new THREE.TorusGeometry(1.95, 0.34, 6, 8), forgeIronMat);
        octWall.rotation.x = Math.PI * 0.5; octWall.position.y = 0.28; octWall.castShadow = true;
        var octTrim = new THREE.Mesh(new THREE.TorusGeometry(1.95, 0.10, 6, 8), forgeGoldMat2);
        octTrim.rotation.x = Math.PI * 0.5; octTrim.position.y = 0.56;
        var coldWaterMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.82, side: THREE.DoubleSide });
        var coldWater = new THREE.Mesh(new THREE.CircleGeometry(1.86, 8), coldWaterMat);
        coldWater.rotation.x = -Math.PI * 0.5; coldWater.position.y = 0.32;
        var rippleA = new THREE.Mesh(
          new THREE.RingGeometry(0.65, 0.78, 24),
          new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })
        );
        rippleA.rotation.x = -Math.PI * 0.5; rippleA.position.y = 0.35;
        var rippleB = new THREE.Mesh(
          new THREE.RingGeometry(1.18, 1.28, 24),
          new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.58, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })
        );
        rippleB.rotation.x = -Math.PI * 0.5; rippleB.position.y = 0.36;
        // Central quenching spout pillar pouring cool water into the basin
        var spoutBase = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 1.35, 8), forgeSteelMat);
        spoutBase.position.y = 0.72;
        var spoutGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), new THREE.MeshBasicMaterial({ color: 0xbae6fd }));
        spoutGlow.position.y = 1.56;
        basinGrp.add(octWall, octTrim, coldWater, rippleA, rippleB, spoutBase, spoutGlow);
        envGroup.add(basinGrp);
        addGroundDecal(THREE, tracker, envGroup, 0, -1.6, 4.8, 'soft_halo', 0x38bdf8, 0.34, 0.02);
        registerCylinderObstacle(THREE, envGroup, obstacles, basinGrp, 'ch2_cold_spring_basin', 'low', 2.28, 0.78);

        // Cool white water mist sprites drifting gently upward from cold spring!
        var mistTex = getSoftVfxTexture(THREE, 'vfx_heat_smoke', tracker);
        var coolMists = [];
        for (var cm = 0; cm < 5; cm++) {
          var mSpr = new THREE.Sprite(new THREE.SpriteMaterial({
            map: mistTex, color: 0xe0f2fe, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false
          }));
          var cma = (cm / 5) * Math.PI * 2;
          mSpr.position.set(Math.cos(cma) * 0.85, 0.7 + cm * 0.25, -1.6 + Math.sin(cma) * 0.85);
          mSpr.scale.set(1.5, 1.5, 1);
          mSpr.userData = { bx: mSpr.position.x, bz: mSpr.position.z, phase: cm * 0.21 };
          envGroup.add(mSpr);
          coolMists.push(mSpr);
        }

        // Flanking compact warm forge stove (left) & weapon cooling rack (right)
        var miniStove = new THREE.Group();
        miniStove.position.set(-4.2, 0, -2.6);
        var msPot = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.70, 0.82, 8), forgeIronMat); msPot.position.y = 0.41;
        var msCoal = new THREE.Mesh(new THREE.CircleGeometry(0.50, 8), forgeMagmaMat); msCoal.rotation.x = -Math.PI * 0.5; msCoal.position.y = 0.84;
        miniStove.add(msPot, msCoal);
        envGroup.add(miniStove);
        registerCylinderObstacle(THREE, envGroup, obstacles, miniStove, 'ch2_camp_ministove', 'low', 0.74, 0.90);

        var coolRack = new THREE.Group();
        coolRack.position.set(4.2, 0, -2.5); coolRack.rotation.y = -0.38;
        var crBar = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 0.14), forgeSteelMat); crBar.position.y = 1.25;
        var crL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.38), forgeIronMat); crL.position.set(-0.9, 0.72, 0);
        var crR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.38), forgeIronMat); crR.position.set(0.9, 0.72, 0);
        var crB1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.25, 0.05), forgeSteelMat); crB1.position.set(-0.4, 0.95, 0.08);
        var crB2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.25, 0.05), forgeSteelMat); crB2.position.set(0.4, 0.95, 0.08);
        coolRack.add(crBar, crL, crR, crB1, crB2);
        envGroup.add(coolRack);
        registerBoxObstacle(THREE, envGroup, obstacles, coolRack, 'ch2_camp_coolrack', 'low', 0.04);

        addCastIronPillar(-5.4, -5.6, 2.8, 'ch2_camp_wall_l');
        addCastIronPillar(5.4, -5.6, 2.8, 'ch2_camp_wall_r');

        interactTarget = { kind: 'camp', x: 0, z: 1.35, radius: (NS.config && NS.config.INTERACT_CAMP_RANGE) || 2.8, label: '💧 冷泉休整 [F]' };
        addProximityInteractRing(0, 1.35, 0x38bdf8, 1.18, 0.020);
        var ch2SpringPhase = 0;
        variantUpdaters.push(function (t, stepDt, prox) {
          var pB = prox || 0;
          ch2SpringPhase += (stepDt || 0.016) * (0.65 + pB * 0.72);
          var rp1 = 0.82 + (ch2SpringPhase % 1.0) * (0.65 + pB * 0.14);
          rippleA.scale.set(rp1, rp1, 1);
          rippleA.material.opacity = (1 - (ch2SpringPhase % 1.0)) * (0.72 + pB * 0.22);
          var rp2 = 0.68 + ((ch2SpringPhase + 0.5) % 1.0) * (0.65 + pB * 0.14);
          rippleB.scale.set(rp2, rp2, 1);
          rippleB.material.opacity = (1 - ((ch2SpringPhase + 0.5) % 1.0)) * (0.65 + pB * 0.24);
          spoutGlow.rotation.y += (stepDt || 0.016) * (1.8 + pB * 2.6);
          springCoolLight.intensity = 4.4 + pB * 1.35 + Math.sin(t * 3.4) * 0.28;
          for (var mi2 = 0; mi2 < coolMists.length; mi2++) {
            var ms = coolMists[mi2];
            var mc = (ch2SpringPhase * 0.58 + ms.userData.phase) % 1.0;
            ms.position.y = 0.55 + mc * (1.85 + pB * 0.55);
            ms.material.opacity = Math.sin(mc * Math.PI) * (0.34 + pB * 0.20);
          }
        });
      } else if (variant === 'ch2_forge_event') {
        // 3. 鍛造秘碑: 3-Tier Carved Obsidian Forge God Altar + Molten-Gold Crack Monolith + Spinning Levitating Forged-Iron Rune Halo + Twin Tall Torches!
        sceneFeatureTags.hasLevitatingRuneHalo = true;
        var steleLight = new THREE.PointLight(0xff8c1a, 3.6, 22, 1.35);
        steleLight.position.set(0, 3.4, -1.6);
        envGroup.add(steleLight);

        var altarGrp = new THREE.Group();
        altarGrp.name = 'three_tier_forge_altar';
        altarGrp.position.set(0, 0, -1.6);
        // 3 Stepped carved obsidian stone tiers w/ gold trim
        var stepSizes = [[4.8, 0.26], [3.6, 0.28], [2.4, 0.30]];
        var curStepY = 0;
        for (var stI = 0; stI < stepSizes.length; stI++) {
          var sRad = stepSizes[stI][0] * 0.5;
          var sH = stepSizes[stI][1];
          var tierMesh = new THREE.Mesh(new THREE.CylinderGeometry(sRad * 0.96, sRad, sH, 8), forgeIronMat);
          tierMesh.position.y = curStepY + sH * 0.5; tierMesh.castShadow = true; tierMesh.receiveShadow = true;
          var tierRim = new THREE.Mesh(new THREE.TorusGeometry(sRad * 0.97, 0.045, 5, 8), forgeGoldMat2);
          tierRim.rotation.x = Math.PI * 0.5; tierRim.position.y = curStepY + sH;
          altarGrp.add(tierMesh, tierRim);
          curStepY += sH;
        }
        // Beveled obsidian monolith stele with glowing molten-gold rune cracks
        var fStele = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.88, 3.4, 6), forgeIronMat);
        fStele.position.y = curStepY + 1.65; fStele.castShadow = true;
        var fRuneMat = new THREE.MeshBasicMaterial({ color: 0xffb74d });
        var fRuneV = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.35, 1.48), fRuneMat);
        fRuneV.position.y = curStepY + 1.65;
        var fRuneH = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.18, 1.36), fRuneMat);
        fRuneH.position.y = curStepY + 2.15;
        // Slowly rotating Levitating Forged-Iron Rune Halo Ring crowning the stele!
        var runeHaloGrp = new THREE.Group();
        runeHaloGrp.name = 'levitating_rune_halo';
        runeHaloGrp.position.y = curStepY + 4.05;
        var haloOuter = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.085, 6, 16), forgeGoldMat2);
        var haloInner = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.045, 6, 16), fRuneMat);
        haloInner.rotation.x = Math.PI * 0.35;
        var haloGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), fRuneMat);
        runeHaloGrp.add(haloOuter, haloInner, haloGem);
        altarGrp.add(fStele, fRuneV, fRuneH, runeHaloGrp);
        envGroup.add(altarGrp);

        // Twin symmetric tall wrought-iron braziers/torches flanking the altar
        var torchXs = [-3.6, 3.6];
        var torchFlames = [];
        for (var ti2 = 0; ti2 < torchXs.length; ti2++) {
          var tPole = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.16, 2.9, 6), forgeIronMat);
          tPole.position.set(torchXs[ti2], 1.45, -1.6); tPole.castShadow = true;
          var tCup = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.18, 0.36, 8), forgeGoldMat2);
          tCup.position.set(torchXs[ti2], 2.95, -1.6);
          var tFl = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getSoftVfxTexture(THREE, 'vfx_flame_wisp', tracker), color: 0xff8c1a, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false
          }));
          tFl.position.set(torchXs[ti2], 3.45, -1.6); tFl.scale.set(1.15, 1.55, 1);
          envGroup.add(tPole, tCup, tFl);
          obstacles.push({ id: 'ch2_ev_torch_' + ti2, shape: 'cylinder', cover: 'tall', cx: torchXs[ti2], cz: -1.6, radius: 0.36, r: 0.36, maxY: 3.1 });
          torchFlames.push(tFl);
        }

        registerCylinderObstacle(THREE, envGroup, obstacles, altarGrp, 'ch2_ev_altar_base', 'low', 2.45, 0.85);
        registerBoxObstacle(THREE, envGroup, obstacles, fStele, 'ch2_ev_stele', 'tall', 0.04);

        interactTarget = { kind: 'event', x: 0, z: 2.15, radius: (NS.config && NS.config.INTERACT_EVENT_RANGE) || 3.0, label: '🗿 調查古碑 [F]' };
        addProximityInteractRing(0, 2.15, 0xffab40, 1.18, 0.0);

        ambushReactive = {
          active: false,
          apply: function (isAmbush) {
            this.active = !!isAmbush;
            var hex = isAmbush ? 0xff1744 : 0xff8c1a;
            steleLight.color.setHex(hex);
            steleLight.intensity = isAmbush ? 4.6 : 3.6;
            fRuneMat.color.setHex(isAmbush ? 0xff5252 : 0xffb74d);
            borderRing.material.color.setHex(hex);
          }
        };
        variantUpdaters.push(function (t, stepDt, prox) {
          var pB = prox || 0;
          var dtS = stepDt || 0.016;
          runeHaloGrp.rotation.y += dtS * (ambushReactive.active ? 3.8 : (1.15 + pB * 1.95));
          haloInner.rotation.z -= dtS * (1.7 + pB * 1.8);
          runeHaloGrp.position.y = curStepY + 4.05 + pB * 0.14 + Math.sin(t * 2.4) * 0.14;
          steleLight.intensity = (ambushReactive.active ? 4.6 : (3.6 + pB * 1.25)) + Math.sin(t * 4.2) * 0.25;
          for (var fi2 = 0; fi2 < torchFlames.length; fi2++) {
            var scF = 1.0 + pB * 0.18 + Math.sin(t * 12 + fi2 * 1.9) * 0.12;
            torchFlames[fi2].scale.set(1.15 * scF, 1.55 * scF, 1);
          }
        });
      } else {
        // ch2_boss_arena: 熔核鍛造大殿 (Wide Octagonal Bronze-Inlaid Obsidian Hall, 4 Reinforced Forge Pillars, 2 Sculpted Core Pedestals, 4 Cast-Iron Lava Vents!)
        var bossLight2 = new THREE.PointLight(0xff5722, 3.8, 25, 1.32);
        bossLight2.position.set(0, 4.8, -3.2);
        envGroup.add(bossLight2);

        addCastIronPillar(-7.2, -5.2, 3.8, 'ch2_boss_pil_0');
        addCastIronPillar(7.2, -5.2, 3.8, 'ch2_boss_pil_1');
        addCastIronPillar(-7.2, 4.8, 3.6, 'ch2_boss_pil_2');
        addCastIronPillar(7.2, 4.8, 3.6, 'ch2_boss_pil_3');

        // 2 Sculpted High-Pressure Furnace Core Pedestals at x=+-7.8, z=-1.2 (dynamically flatten & become walkable when core destroyed!)
        var pedXs = [-7.8, 7.8];
        for (var pd = 0; pd < pedXs.length; pd++) {
          var pedGrp = new THREE.Group();
          pedGrp.position.set(pedXs[pd], 0, -1.2);
          var pedBase = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.42, 0.28, 8), forgeIronMat);
          pedBase.position.y = 0.14;
          var pedCollar = new THREE.Mesh(new THREE.TorusGeometry(1.14, 0.08, 6, 8), forgeGoldMat2);
          pedCollar.rotation.x = Math.PI * 0.5; pedCollar.position.y = 0.28;
          var pedGlowMat = new THREE.MeshBasicMaterial({ color: 0xff5722, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false });
          var pedCoreGlow = new THREE.Mesh(new THREE.CircleGeometry(0.86, 8), pedGlowMat);
          pedCoreGlow.rotation.x = -Math.PI * 0.5; pedCoreGlow.position.y = 0.29;
          pedGrp.add(pedBase, pedCollar, pedCoreGlow);
          envGroup.add(pedGrp);
          corePedestals.push({ grp: pedGrp, glowMat: pedGlowMat, active: false });
          pedGrp.scale.set(1, 0.16, 1);
          pedGlowMat.opacity = 0.08;
        }

        addGroundDecal(THREE, tracker, envGroup, 0, -4.4, 5.2, 'soft_halo', 0xff5722, 0.26, 0.022);
        sceneFeatureTags.hasBronzeGearFloor = true;
        sceneFeatureTags.roomTrapType = 'boss_flank_vent';
        addContactAO(-7.8, -1.2, 1.75);
        addContactAO(7.8, -1.2, 1.75);
        // Perimeter-anchored dark-gunmetal catenary chains ONLY along outer walls (NEVER crossing left/right Plasma Pylon walkways!)
        addChainSegment(-7.2, 3.65, -5.2, -10.8, 2.35, -7.4);
        addChainSegment(7.2, 3.65, -5.2, 10.8, 2.35, -7.4);
        addChainSegment(-7.2, 3.45, 4.8, -10.6, 2.25, 7.2);
        addChainSegment(7.2, 3.45, 4.8, 10.6, 2.25, 7.2);

        // Exhaust vents positioned on outer front/rear flanks (leaving dead center AND left/right plasma pylon pedestals completely clear!)
        lavaVentSlots.push(
          { x: -4.8, z: -4.4, r: 2.10, trapType: 'fissure_vent' },
          { x: 4.8, z: -4.4, r: 2.10, trapType: 'fissure_vent' },
          { x: -4.8, z: 5.0, r: 2.10, trapType: 'fissure_vent' },
          { x: 4.8, z: 5.0, r: 2.10, trapType: 'fissure_vent' }
        );
        variantUpdaters.push(function (t) {
          bossLight2.intensity = 3.5 + Math.sin(t * 4.5) * 0.6;
        });
      }

      // === FLUSH ALL CH2 BATCHED INSTANCED MESHES (Keeps EVERY Ch2 room + Boss <= 220 DrawCalls!) ===
      if (_pillarSpecs.length > 0) {
        var plX = [], shX = [], bdX = [], slX = [], cpX = [];
        for (var piF = 0; piF < _pillarSpecs.length; piF++) {
          var ps = _pillarSpecs[piF];
          if (_ironBarXforms.length > 0) {
            pushXform(_ironBarXforms, ps.x, 0.20, ps.z, 0, 0, 0, 1.42, 0.40, 1.42);
          } else {
            pushXform(plX, ps.x, 0.20, ps.z, 0, 0, 0, 1, 1, 1);
          }
          pushXform(shX, ps.x, ps.h * 0.5 + 0.18, ps.z, 0, 0, 0, 1, ps.h, 1);
          pushXform(bdX, ps.x, 1.15, ps.z, Math.PI * 0.5, 0, 0, 1, 1, 1);
          pushXform(bdX, ps.x, ps.h - 0.35, ps.z, Math.PI * 0.5, 0, 0, 1, 1, 1);
          pushXform(slX, ps.x, ps.h * 0.54, ps.z, 0, 0, 0, 1, 1, 1);
          pushXform(cpX, ps.x, ps.h + 0.24, ps.z, 0, 0, 0, 1, 1, 1);
        }
        if (plX.length > 0) buildInstancedFromXforms(new THREE.BoxGeometry(1.42, 0.40, 1.42), forgeIronMat, plX, false);
        buildInstancedFromXforms(new THREE.CylinderGeometry(0.56, 0.64, 1.0, 8), forgeIronMat, shX, true);
        buildInstancedFromXforms(new THREE.TorusGeometry(0.62, 0.08, 5, 10), forgeGoldMat2, bdX, false);
        buildInstancedFromXforms(new THREE.BoxGeometry(0.18, 0.95, 1.18), forgeMagmaMat, slX, false);
        buildInstancedFromXforms(new THREE.BoxGeometry(1.38, 0.28, 1.38), forgeGoldMat2, cpX, false);
      }
      if (_anvilSpecs.length > 0) {
        var abX = [], atX = [], ahX = [], trX = [], igX = [];
        for (var aiF = 0; aiF < _anvilSpecs.length; aiF++) {
          var av = _anvilSpecs[aiF];
          var csA = Math.cos(av.rotY), snA = Math.sin(av.rotY);
          pushXform(abX, av.x, 0.28, av.z, 0, av.rotY, 0, 1, 1, 1);
          pushXform(atX, av.x, 0.84, av.z, 0, av.rotY, 0, 1, 1, 1);
          pushXform(ahX, av.x + csA * 1.16, 0.84, av.z - snA * 1.16, 0, av.rotY, -Math.PI * 0.5, 1, 1, 1);
          pushXform(trX, av.x, 0.68, av.z, 0, av.rotY, 0, 1, 1, 1);
          if (av.withHotIngot) pushXform(igX, av.x, 1.07, av.z, 0, av.rotY + 0.22, 0, 1, 1, 1);
        }
        buildInstancedFromXforms(new THREE.BoxGeometry(1.52, 0.56, 0.94), forgeIronMat, abX, false);
        buildInstancedFromXforms(new THREE.BoxGeometry(1.76, 0.34, 0.92), forgeSteelMat, atX, true);
        buildInstancedFromXforms(new THREE.ConeGeometry(0.32, 0.82, 6), forgeSteelMat, ahX, false);
        buildInstancedFromXforms(new THREE.BoxGeometry(1.80, 0.08, 0.96), forgeGoldMat2, trX, false);
        if (igX.length > 0) buildInstancedFromXforms(new THREE.BoxGeometry(0.58, 0.14, 0.26), forgeMagmaMat, igX, false);
      }
      if (_ironBarXforms.length > 0) {
        buildInstancedFromXforms(new THREE.BoxGeometry(1, 1, 1), forgeCageMat, _ironBarXforms, false);
      }
      if (_steelChainMatrices.length > 0) {
        var ovalLinkGeo = new THREE.TorusGeometry(0.115, 0.032, 5, 10);
        var imChain = new THREE.InstancedMesh(ovalLinkGeo, forgeChainMat, _steelChainMatrices.length);
        for (var ciM = 0; ciM < _steelChainMatrices.length; ciM++) {
          imChain.setMatrixAt(ciM, _steelChainMatrices[ciM]);
        }
        imChain.instanceMatrix.needsUpdate = true;
        envGroup.add(imChain);
      }
      if (_anchorRingXforms.length > 0) {
        buildInstancedFromXforms(new THREE.TorusGeometry(0.18, 0.055, 5, 8), forgeIronMat, _anchorRingXforms, false);
      }
      if (_contactAoSpecs.length > 0) {
        var aoGeo = new THREE.CircleGeometry(1.0, 16);
        aoGeo.rotateX(-Math.PI * 0.5);
        var aoMat = new THREE.MeshBasicMaterial({
          map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker),
          color: 0x050608,
          transparent: true,
          opacity: 0.56,
          depthWrite: false
        });
        var imAo = new THREE.InstancedMesh(aoGeo, aoMat, _contactAoSpecs.length);
        for (var aoi = 0; aoi < _contactAoSpecs.length; aoi++) {
          var as = _contactAoSpecs[aoi];
          _batchDummy.position.set(as[0], 0.017, as[1]);
          _batchDummy.rotation.set(0, 0, 0);
          _batchDummy.scale.set(as[2], 1, as[2]);
          _batchDummy.updateMatrix();
          imAo.setMatrixAt(aoi, _batchDummy.matrix);
        }
        imAo.instanceMatrix.needsUpdate = true;
        envGroup.add(imAo);
      }
      if (_rivetXforms.length > 0) {
        buildInstancedFromXforms(new THREE.CylinderGeometry(0.11, 0.13, 0.10, 6), forgeSteelMat, _rivetXforms, false);
      }
      if (_brassPipeXforms.length > 0) {
        buildInstancedFromXforms(new THREE.CylinderGeometry(0.20, 0.20, 3.8, 8), forgeGoldMat2, _brassPipeXforms, false);
      }
      envGroup.userData.sceneFeatureTags = sceneFeatureTags;
    } else if (isCh3) {
      // ==================== PHASE 4B.3 STYLE B: CHAPTER 3 "VOID SANCTUM" (70% DEEP OBSIDIAN-INDIGO / 20% BRUSHED COLD SILVER / 10% ASTRAL INDIGO-VIOLET!) ====================
      var ch3ObsPbr = getProceduralPBRSet(THREE, 'ch3_obsidian_rock', tracker);
      var ch3SilvPbr = getProceduralPBRSet(THREE, 'ch3_brushed_silver', tracker);
      var voidObsMat = new THREE.MeshStandardMaterial({
        map: ch3ObsPbr.map, bumpMap: ch3ObsPbr.bumpMap, bumpScale: 0.045, roughnessMap: ch3ObsPbr.roughnessMap,
        color: 0x161c2d, roughness: 0.44, metalness: 0.54, envMapIntensity: 1.45
      });
      var voidGoldMat = new THREE.MeshStandardMaterial({
        map: ch3SilvPbr.map, bumpMap: ch3SilvPbr.bumpMap, bumpScale: 0.012, roughnessMap: ch3SilvPbr.roughnessMap,
        color: 0xd8e2f2, roughness: 0.22, metalness: 0.92, envMapIntensity: 1.85
      });
      var voidCrystalMat = new THREE.MeshStandardMaterial({ color: 0x7c8cff, emissive: 0x5b4bff, emissiveIntensity: 1.45, roughness: 0.16, metalness: 0.35 });
      var voidStarGoldMat = new THREE.MeshStandardMaterial({ color: 0xe8f2ff, emissive: 0x7aa2ff, emissiveIntensity: 1.35, roughness: 0.18 });
      var voidGlowMat = new THREE.MeshBasicMaterial({ color: 0x6c7cff, transparent: true, opacity: 0.58, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
      var ch3Tags = {
        floorTexKey: cfg.floorTex,
        styleKey: 'style_b_obsidian_silver',
        lowCoverStyle: 'faceted_obsidian_cluster',
        hasPlainGreyBrickCover: false,
        hasObsidianMicroPbr: true,
        hasBrushedSilverPbr: true,
        hasLowObsidianCurb: true,
        hasStrongMetallicPbr: true,
        hasVoidPmrem: true,
        hasSoftDirShadow: true,
        hasContactAO: true,
        octGrateCount: 0
      };
      var vDummy = new THREE.Object3D();
      var vObsBoxX = [], vGoldBoxX = [], vCrystalX = [], vAoSpecs = [], vRubbleX = [], vObsHexX = [], vSilverRingX = [];
      function vPush(arr, x, y, z, rx, ry, rz, sx, sy, sz) {
        arr.push([x, y, z, rx || 0, ry || 0, rz || 0, sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz]);
      }
      function vFlush(geo, mat, arr, castS) {
        if (!arr.length) return null;
        var im = new THREE.InstancedMesh(geo, mat, arr.length);
        im.castShadow = !!castS;
        im.receiveShadow = true;
        for (var vi = 0; vi < arr.length; vi++) {
          var t = arr[vi];
          vDummy.position.set(t[0], t[1], t[2]);
          vDummy.rotation.set(t[3], t[4], t[5]);
          vDummy.scale.set(t[6], t[7], t[8]);
          vDummy.updateMatrix();
          im.setMatrixAt(vi, vDummy.matrix);
        }
        im.instanceMatrix.needsUpdate = true;
        envGroup.add(im);
        return im;
      }

      // Slender hovering obsidian obelisk (batched into 4 shared InstancedMeshes at Ch3 flush — saves 25 DrawCalls in Ch3-3!)
      var vFloatObelisks = [];
      function addFloatingObelisk(ox, oz, h, id, isTall, tiltZ) {
        var hh = h || 4.0;
        var tz = tiltZ || 0;
        vPush(vGoldBoxX, ox, 0.08, oz, 0, Math.PI * 0.25, 0, 1.05, 0.12, 1.05);
        vPush(vCrystalX, ox, 0.24, oz, 0, 0, 0, 0.34, 0.24, 0.34);
        vFloatObelisks.push({ x: ox, z: oz, h: hh, baseY: 0.52, tiltZ: tz, phase: ox * 0.7 + oz * 0.5 });
        vAoSpecs.push([ox, oz, 1.55]);
        obstacles.push({
          id: id, shape: 'box', cover: isTall !== false ? 'tall' : 'low',
          minX: ox - 0.62, maxX: ox + 0.62, minY: 0, maxY: hh + 0.8, minZ: oz - 0.62, maxZ: oz + 0.62,
          cx: ox, cz: oz, halfX: 0.62, halfZ: 0.62
        });
      }

      // Hollow Star-Frame Obsidian Pillar (4 slender corner ribs + floating crystal core — airy, sculpted, preserves 1:1 tall cover & Boss laser occlusion!)
      var vSpinRings = [];
      function addHollowStarPillar(ox, oz, h, id, withTopRing) {
        var hh = h || 4.3;
        vPush(vObsBoxX, ox, 0.16, oz, 0, Math.PI * 0.25, 0, 1.24, 0.32, 1.24);
        vPush(vGoldBoxX, ox, 0.34, oz, 0, Math.PI * 0.25, 0, 1.30, 0.08, 1.30);
        // 4 slender vertical corner ribs leaving center visibly hollow!
        var rOff = 0.42;
        var corners = [[-rOff, -rOff], [rOff, -rOff], [-rOff, rOff], [rOff, rOff]];
        for (var ci = 0; ci < 4; ci++) {
          vPush(vObsBoxX, ox + corners[ci][0], 0.36 + hh * 0.46, oz + corners[ci][1], 0, 0, 0, 0.16, hh * 0.92, 0.16);
          vPush(vGoldBoxX, ox + corners[ci][0], 0.36 + hh * 0.48, oz + corners[ci][1], 0, 0, 0, 0.20, 0.12, 0.20);
        }
        // Hollow top frame crown + suspended interior crystal core
        vPush(vGoldBoxX, ox, 0.36 + hh * 0.92, oz, 0, Math.PI * 0.25, 0, 1.18, 0.12, 1.18);
        vPush(vCrystalX, ox, 0.36 + hh * 0.48, oz, 0, Math.PI * 0.25, 0, 0.28, 0.72, 0.28);
        if (withTopRing) {
          var sRing = new THREE.Mesh(
            tracker ? tracker.getSharedGeo('c3_hsp_ring', function () { return new THREE.TorusGeometry(0.56, 0.055, 6, 16); }) : new THREE.TorusGeometry(0.56, 0.055, 6, 16),
            voidGoldMat
          );
          sRing.position.set(ox, hh + 0.88, oz);
          envGroup.add(sRing);
          vSpinRings.push(sRing);
        }
        vAoSpecs.push([ox, oz, 1.75]);
        obstacles.push({
          id: id, shape: 'box', cover: 'tall',
          minX: ox - 0.72, maxX: ox + 0.72, minY: 0, maxY: hh + 0.5, minZ: oz - 0.72, maxZ: oz + 0.72,
          cx: ox, cz: oz, halfX: 0.72, halfZ: 0.72
        });
      }

      // Slanted Broken Astral Arch + floating rubble shards (Ch3-1!)
      function addSlantedBrokenArch(ax, az, sideSign, id) {
        var tilt = sideSign * 0.24;
        vPush(vObsBoxX, ax, 1.65, az, 0.08, sideSign * 0.35, tilt, 0.68, 3.4, 0.68);
        vPush(vGoldBoxX, ax, 0.16, az, 0, sideSign * 0.35, 0, 1.18, 0.26, 1.18);
        vPush(vGoldBoxX, ax - sideSign * 0.36, 3.15, az, 0.08, sideSign * 0.35, tilt + sideSign * 0.42, 1.45, 0.28, 0.52);
        vPush(vCrystalX, ax - sideSign * 0.62, 3.55, az, 0.2, 0.4, tilt, 0.32, 0.62, 0.32);
        // Floating broken arch fragments hovering beside arch!
        vPush(vRubbleX, ax - sideSign * 1.15, 2.35, az + 0.45, 0.4, 0.7, 0.3, 0.42, 0.32, 0.36);
        vPush(vRubbleX, ax + sideSign * 0.55, 1.45, az - 0.75, 0.8, 0.2, 0.5, 0.34, 0.28, 0.30);
        vAoSpecs.push([ax, az, 1.65]);
        obstacles.push({
          id: id, shape: 'box', cover: 'tall',
          minX: ax - 0.68, maxX: ax + 0.68, minY: 0, maxY: 3.4, minZ: az - 0.68, maxZ: az + 0.68,
          cx: ax, cz: az, halfX: 0.68, halfZ: 0.68
        });
      }

      function addLowCrystalCover(cx, cz, id) {
        // Phase 4B.4: Chamfered Fractured Obsidian Crystal Cluster + Cold-Silver Engraved Rune Collars (replaces plain grey brick — batched into InstancedMeshes, keeps exact 1:1 collider!)
        vPush(vObsHexX, cx, 0.44, cz, 0.08, 0.35, -0.06, 0.56, 0.92, 0.52);
        vPush(vObsHexX, cx - 0.38, 0.30, cz + 0.12, 0.14, 0.95, 0.24, 0.34, 0.64, 0.32);
        vPush(vObsHexX, cx + 0.38, 0.28, cz - 0.10, -0.12, -0.60, -0.26, 0.32, 0.58, 0.30);
        vPush(vSilverRingX, cx, 0.16, cz, Math.PI * 0.5, 0.35, 0, 0.66, 0.60, 1.0);
        vPush(vSilverRingX, cx, 0.62, cz, Math.PI * 0.5 + 0.08, 0.35, -0.06, 0.48, 0.44, 0.85);
        vPush(vCrystalX, cx + 0.04, 1.06, cz, 0.12, 0.5, -0.10, 0.26, 0.54, 0.26);
        vPush(vCrystalX, cx - 0.30, 0.72, cz + 0.14, 0.22, 1.1, 0.28, 0.18, 0.36, 0.18);
        vAoSpecs.push([cx, cz, 1.48]);
        obstacles.push({
          id: id, shape: 'box', cover: 'low',
          minX: cx - 0.68, maxX: cx + 0.68, minY: 0, maxY: 1.0, minZ: cz - 0.52, maxZ: cz + 0.52,
          cx: cx, cz: cz, halfX: 0.68, halfZ: 0.52
        });
      }

      if (variant === 'ch3_star_vestibule') {
        // 1. Ch3-1 星紋前廳 (Phase 4B.2): 2 Rotating Astral Pulse Trap Towers (360° turretHead w/ dual gold rings + purple crystal) + 2 slanted ruined arches + constellation floor (lean batched DC <= 195!)
        ch3Tags.roomTrapType = 'ch3_constellation_strike';
        ch3Tags.hasRuinedArches = true;
        ch3Tags.hasRotatingPulseTowers = true;
        ch3Tags.pulseTowerCount = 2;
        var vLight1 = new THREE.PointLight(0x818cf8, 2.8, 23, 1.42);
        vLight1.position.set(0, 4.4, -1.2);
        envGroup.add(vLight1);

        var towerCoords = [[-6.0, -3.4], [6.0, -3.4]];
        var tRingGeoA = tracker ? tracker.getSharedGeo('c3_pt_rga', function () { return new THREE.TorusGeometry(0.62, 0.055, 5, 16); }) : new THREE.TorusGeometry(0.62, 0.055, 5, 16);
        var tRingGeoB = tracker ? tracker.getSharedGeo('c3_pt_rgb', function () { return new THREE.TorusGeometry(0.46, 0.045, 5, 14); }) : new THREE.TorusGeometry(0.46, 0.045, 5, 14);
        var tCrysGeo = tracker ? tracker.getSharedGeo('c3_pt_cry', function () { return new THREE.OctahedronGeometry(0.32, 0); }) : new THREE.OctahedronGeometry(0.32, 0);
        var tMuzGeo = tracker ? tracker.getSharedGeo('c3_pt_muz', function () { var g = new THREE.ConeGeometry(0.14, 0.65, 4); g.rotateX(Math.PI * 0.5); return g; }) : new THREE.ConeGeometry(0.14, 0.65, 4);
        for (var pti = 0; pti < towerCoords.length; pti++) {
          var ptx = towerCoords[pti][0], ptz = towerCoords[pti][1];
          // Tapered dark-obsidian & gold tower pedestal (batched into vObsBoxX / vGoldBoxX!)
          vPush(vObsBoxX, ptx, 1.45, ptz, 0, Math.PI * 0.25, 0, 0.92, 2.9, 0.92);
          vPush(vGoldBoxX, ptx, 0.16, ptz, 0, Math.PI * 0.25, 0, 1.36, 0.30, 1.36);
          vPush(vGoldBoxX, ptx, 2.86, ptz, 0, Math.PI * 0.25, 0, 1.12, 0.18, 1.12);
          vAoSpecs.push([ptx, ptz, 1.75]);
          obstacles.push({
            id: 'ch3_sv_tower_' + pti, shape: 'box', cover: 'tall',
            minX: ptx - 0.68, maxX: ptx + 0.68, minY: 0, maxY: 3.9, minZ: ptz - 0.68, maxZ: ptz + 0.68,
            cx: ptx, cz: ptz, halfX: 0.68, halfZ: 0.68
          });
          // Freely 360° rotating turretHead (dual gold rings + charging violet crystal + forward focus muzzle!)
          var tHead = new THREE.Group();
          tHead.name = 'ch3_pulse_turret_head_' + pti;
          tHead.position.set(ptx, 3.55, ptz);
          var tCrysMat = new THREE.MeshStandardMaterial({ color: 0x818cf8, emissive: 0x5b4bff, emissiveIntensity: 1.45, roughness: 0.14 });
          var tRingA = new THREE.Mesh(tRingGeoA, voidGoldMat);
          var tCore = new THREE.Mesh(tCrysGeo, tCrysMat);
          tCore.scale.set(0.85, 1.35, 0.85);
          var tMuzzle = new THREE.Mesh(tMuzGeo, voidStarGoldMat);
          tMuzzle.position.set(0, 0, 0.72);
          tHead.add(tRingA, tCore, tMuzzle);
          envGroup.add(tHead);
          trapTurrets.push({
            kind: 'ch3_pulse_tower',
            head: tHead,
            ringA: tRingA,
            ringB: null,
            coreMat: tCrysMat,
            x: ptx,
            z: ptz,
            initYaw: 0,
            curYaw: 0,
            targetYaw: 0,
            maxYawDelta: 0,
            charge: 0
          });
        }
        addSlantedBrokenArch(-5.8, 3.6, -1, 'ch3_sv_arch_2');
        addSlantedBrokenArch(5.8, 3.6, 1, 'ch3_sv_arch_3');
        // Central delicate inlaid constellation floor lines
        var constCoords = [[-4.8, -3.4], [4.8, -3.4], [0, -0.4], [-4.2, 3.2], [4.2, 3.2]];
        var constPairs = [[0, 2], [1, 2], [2, 3], [2, 4], [0, 1], [3, 4]];
        for (var cpi = 0; cpi < constPairs.length; cpi++) {
          var paC = constCoords[constPairs[cpi][0]], pbC = constCoords[constPairs[cpi][1]];
          var clen = NS.utils.dist2D(paC[0], paC[1], pbC[0], pbC[1]);
          vPush(vGoldBoxX, (paC[0] + pbC[0]) * 0.5, 0.018, (paC[1] + pbC[1]) * 0.5, 0, -Math.atan2(pbC[1] - paC[1], pbC[0] - paC[0]), 0, clen, 0.014, 0.055);
        }
        vPush(vObsBoxX, -8.2, 1.8, 0.2, 0.3, 0.9, 0.2, 0.52, 0.36, 0.44);
        vPush(vObsBoxX, 8.2, 2.2, -0.6, 0.6, 0.4, 0.5, 0.48, 0.38, 0.42);
        // 4 Constellation Strikes: slots 0 & 1 dynamically aimed & fired by Pulse Towers 0 & 1!
        lavaVentSlots.push(
          { x: -1.6, z: -0.6, r: 2.25, trapType: 'ch3_constellation_strike', towerIndex: 0, towerX: -6.0, towerZ: -3.4, dynamicAimPlayer: true },
          { x: 1.6, z: 0.4, r: 2.25, trapType: 'ch3_constellation_strike', towerIndex: 1, towerX: 6.0, towerZ: -3.4, dynamicAimPlayer: true },
          { x: -4.0, z: 3.2, r: 2.20, trapType: 'ch3_constellation_strike' },
          { x: 4.0, z: 3.2, r: 2.20, trapType: 'ch3_constellation_strike' }
        );
      } else if (variant === 'ch3_rift_bridge') {
        // 2. Ch3-2 裂隙斷橋 (Phase 4B.2 Scheme A): 3 Diagonal Staggered Floating Obsidian Star Islands (SW -> Center -> NE) + Luminous Zigzag Star-Energy Bridges over Cosmic Nebula Abyss!
        ch3Tags.roomTrapType = 'ch3_void_fissure';
        ch3Tags.hasRiftBridge = true;
        ch3Tags.hasDiagonalIslands = true;
        ch3Tags.islandCount = 3;
        ch3Tags.islandTopY = 0.125;
        ch3Tags.hasZigzagEnergyBridge = true;
        ch3Tags.hasStraightBridge = false;
        var vLight2 = new THREE.PointLight(0x6c7cff, 3.0, 25, 1.38);
        vLight2.position.set(0, 4.4, 0);
        envGroup.add(vLight2);

        // Deep pitch-dark Style B cosmic nebula chasm overlay beneath floating diagonal star islands
        var nebulaChasmMat = new THREE.MeshStandardMaterial({ color: 0x050814, emissive: 0x0c1126, emissiveIntensity: 0.42, roughness: 0.90, metalness: 0.14, side: THREE.DoubleSide });
        var nebulaChasm = new THREE.Mesh(new THREE.CircleGeometry(arenaR - 0.10, 36), nebulaChasmMat);
        nebulaChasm.rotation.x = -Math.PI * 0.5; nebulaChasm.position.y = 0.015;
        envGroup.add(nebulaChasm);

        // Soft glowing astral-indigo rift ribbons sweeping beneath the islands (batched into 1 InstancedMesh!)
        var diagGlowMat = new THREE.MeshBasicMaterial({ color: 0x4f46e5, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
        var diagRiftInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(5.8, 22.0), diagGlowMat, 2);
        vDummy.position.set(-4.0, 0.022, -3.8); vDummy.rotation.set(-Math.PI * 0.5, 0, 0.76); vDummy.scale.set(1, 1, 1); vDummy.updateMatrix();
        diagRiftInst.setMatrixAt(0, vDummy.matrix);
        vDummy.position.set(4.0, 0.022, 3.8); vDummy.updateMatrix();
        diagRiftInst.setMatrixAt(1, vDummy.matrix);
        diagRiftInst.instanceMatrix.needsUpdate = true;
        envGroup.add(diagRiftInst);

        // 3 Irregular Beveled Obsidian Floating Star Islands (SW -> Center -> NE) with real obsidian micro-surface PBR!
        var islandSpecs = [
          { name: 'ch3_island_sw', x: -5.4, z: 4.4, r: 3.65, rotY: 0.28 },
          { name: 'ch3_island_center', x: 0.0, z: 0.0, r: 4.15, rotY: 0.15 },
          { name: 'ch3_island_ne', x: 5.4, z: -4.4, r: 3.65, rotY: -0.32 }
        ];
        var islandDeckMat = new THREE.MeshStandardMaterial({
          map: ch3ObsPbr.map, bumpMap: ch3ObsPbr.bumpMap, bumpScale: 0.04, roughnessMap: ch3ObsPbr.roughnessMap,
          color: 0x141b2e, roughness: 0.44, metalness: 0.56, envMapIntensity: 1.50
        });
        var islDeckInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.0, 0.88, 0.12, 7), islandDeckMat, 3);
        islDeckInst.receiveShadow = true;
        var islRimInst = new THREE.InstancedMesh(new THREE.TorusGeometry(0.99, 0.024, 5, 7), voidGoldMat, 3);
        var islInlayInst = new THREE.InstancedMesh(new THREE.RingGeometry(0.58, 0.64, 7), voidGoldMat, 3);
        for (var isi = 0; isi < islandSpecs.length; isi++) {
          var isp = islandSpecs[isi];
          vDummy.position.set(isp.x, 0.06, isp.z); vDummy.rotation.set(0, isp.rotY, 0); vDummy.scale.set(isp.r, 1, isp.r); vDummy.updateMatrix();
          islDeckInst.setMatrixAt(isi, vDummy.matrix);
          vDummy.position.set(isp.x, 0.11, isp.z); vDummy.rotation.set(Math.PI * 0.5, 0, isp.rotY); vDummy.scale.set(isp.r, isp.r, 1); vDummy.updateMatrix();
          islRimInst.setMatrixAt(isi, vDummy.matrix);
          vDummy.position.set(isp.x, 0.125, isp.z); vDummy.rotation.set(-Math.PI * 0.5, 0, isp.rotY); vDummy.scale.set(isp.r, isp.r, 1); vDummy.updateMatrix();
          islInlayInst.setMatrixAt(isi, vDummy.matrix);
          for (var eci = 0; eci < 3; eci++) {
            var eca = isp.rotY + (eci / 3) * Math.PI * 2 + 0.5;
            vPush(vCrystalX, isp.x + Math.cos(eca) * (isp.r + 0.25), 0.38, isp.z + Math.sin(eca) * (isp.r + 0.25), 0.2, eca, 0.15, 0.22, 0.44, 0.22);
          }
        }
        islDeckInst.instanceMatrix.needsUpdate = true;
        islRimInst.instanceMatrix.needsUpdate = true;
        islInlayInst.instanceMatrix.needsUpdate = true;
        envGroup.add(islDeckInst, islRimInst, islInlayInst);

        // Zigzag Luminous Translucent Astral-Indigo Star-Energy Bridges connecting SW -> Center -> NE -> North Stargate + South Spawn landing
        var bridgeMat = new THREE.MeshBasicMaterial({ color: 0x6c7cff, transparent: true, opacity: 0.64, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
        var bridgeSegs = [
          [-5.4, 4.4, 0.0, 0.0, 2.55],
          [0.0, 0.0, 5.4, -4.4, 2.55],
          [5.4, -4.4, 0.0, -8.4, 2.35],
          [-5.4, 4.4, 0.0, 8.2, 2.35]
        ];
        var bridgeInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), bridgeMat, bridgeSegs.length);
        for (var bsi = 0; bsi < bridgeSegs.length; bsi++) {
          var bs = bridgeSegs[bsi];
          var bdx = bs[2] - bs[0], bdz = bs[3] - bs[1];
          var blen = Math.sqrt(bdx * bdx + bdz * bdz);
          var bYaw = -Math.atan2(bdz, bdx);
          var bMidX = (bs[0] + bs[2]) * 0.5, bMidZ = (bs[1] + bs[3]) * 0.5;
          vDummy.position.set(bMidX, 0.055, bMidZ); vDummy.rotation.set(-Math.PI * 0.5, 0, bYaw); vDummy.scale.set(blen, bs[4], 1); vDummy.updateMatrix();
          bridgeInst.setMatrixAt(bsi, vDummy.matrix);
          // Twin golden energy guide rails along each zigzag bridge!
          var nx = -bdz / blen, nz = bdx / blen;
          vPush(vGoldBoxX, bMidX + nx * (bs[4] * 0.48), 0.08, bMidZ + nz * (bs[4] * 0.48), 0, bYaw, 0, blen * 0.88, 0.045, 0.08);
          vPush(vGoldBoxX, bMidX - nx * (bs[4] * 0.48), 0.08, bMidZ - nz * (bs[4] * 0.48), 0, bYaw, 0, blen * 0.88, 0.045, 0.08);
        }
        bridgeInst.instanceMatrix.needsUpdate = true;
        envGroup.add(bridgeInst);
        // Distant outer floating rock chunks hovering over the star nebula abyss (batched in vRubbleX!)
        var outerRocks = [[-8.6, -4.2], [-7.4, -7.2], [8.6, 4.2], [7.2, 7.0], [-9.2, 0.8], [9.2, -0.8], [-2.8, -6.8], [3.2, 6.8]];
        for (var ori = 0; ori < outerRocks.length; ori++) {
          vPush(vRubbleX, outerRocks[ori][0], 0.35 + (ori % 3) * 0.35, outerRocks[ori][1], 0.25 * ori, ori * 0.8, 0.15, 0.92, 0.32, 0.74);
        }
        // 2 Slanted outer floating island obelisks (off the diagonal path so AI & player dodge NEVER snag!)
        addFloatingObelisk(-7.8, -3.6, 3.8, 'ch3_rb_ob_0', true, -0.09);
        addFloatingObelisk(7.8, 3.6, 3.8, 'ch3_rb_ob_1', true, 0.09);
        addLowCrystalCover(-2.0, -3.6, 'ch3_rb_cov_0');
        // 4 Jagged Spatial Void Fissures staggered diagonally along island edges & energy bridge flanks!
        lavaVentSlots.push(
          { x: -4.2, z: 0.4, trapType: 'ch3_void_fissure', shape: 'rect', length: 5.2, width: 1.95, facing: 0.72, syncGroup: 0 },
          { x: 0.4, z: -4.2, trapType: 'ch3_void_fissure', shape: 'rect', length: 5.2, width: 1.95, facing: 0.72, syncGroup: 1 },
          { x: 3.8, z: -0.4, trapType: 'ch3_void_fissure', shape: 'rect', length: 5.2, width: 1.95, facing: -2.42, syncGroup: 1 },
          { x: -0.6, z: 4.2, trapType: 'ch3_void_fissure', shape: 'rect', length: 5.2, width: 1.95, facing: -2.42, syncGroup: 0 }
        );
        variantUpdaters.push(function (t) {
          diagGlowMat.opacity = 0.28 + Math.sin(t * 2.4) * 0.08;
          bridgeMat.opacity = 0.50 + Math.sin(t * 3.0) * 0.10;
        });
      } else if (variant === 'ch3_obelisk_court') {
        // 3. Ch3-3 方尖碑庭 (Phase 4B.2 Option A): 6 Outer-Perimeter Floating Obsidian Obelisks (r=8.9m~9.1m!) w/ Rotating Apex Focus Rings + 3 Full-Arena Crossing Resonant Tether Cuts (>= 14.5m)!
        ch3Tags.roomTrapType = 'ch3_obelisk_tether';
        ch3Tags.hasTallObelisks = true;
        ch3Tags.hasFloatingObelisks = true;
        ch3Tags.hasOuterPerimeterObelisks = true;
        var vLight3 = new THREE.PointLight(0x818cf8, 2.8, 23, 1.42);
        vLight3.position.set(0, 4.6, 0);
        envGroup.add(vLight3);
        var obPts = [
          [-8.2, -3.6],
          [-3.8, -8.1],
          [4.2, -7.9],
          [8.3, -3.2],
          [7.6, 4.9],
          [-7.5, 5.1]
        ];
        ch3Tags.obeliskMinRadius = 8.9;
        var apRingGeo = tracker ? tracker.getSharedGeo('c3_ob_apring', function () { return new THREE.TorusGeometry(0.42, 0.048, 5, 14); }) : new THREE.TorusGeometry(0.42, 0.048, 5, 14);
        var apPtrGeo = tracker ? tracker.getSharedGeo('c3_ob_apptr', function () { var g = new THREE.ConeGeometry(0.11, 0.44, 4); g.rotateX(Math.PI * 0.5); return g; }) : new THREE.ConeGeometry(0.11, 0.44, 4);
        for (var obi = 0; obi < obPts.length; obi++) {
          var obH = 3.9 + (obi % 2) * 0.35;
          addFloatingObelisk(obPts[obi][0], obPts[obi][1], obH, 'ch3_oc_ob_' + obi, true, (obi % 2 === 0 ? -0.04 : 0.04));
          // Rotating golden directional focus ring turretHead around apex crystal!
          var apHead = new THREE.Group();
          apHead.name = 'ch3_obelisk_turret_head_' + obi;
          apHead.position.set(obPts[obi][0], obH + 1.42, obPts[obi][1]);
          var apRing = new THREE.Mesh(apRingGeo, voidGoldMat);
          var apPtr = new THREE.Mesh(apPtrGeo, voidStarGoldMat);
          apPtr.position.set(0, 0, 0.52);
          apHead.add(apRing, apPtr);
          envGroup.add(apHead);
          trapTurrets.push({
            kind: 'ch3_obelisk_apex',
            head: apHead,
            ringA: apRing,
            x: obPts[obi][0],
            z: obPts[obi][1],
            initYaw: 0,
            curYaw: 0,
            targetYaw: 0,
            maxYawDelta: 0,
            charge: 0
          });
        }
        // 3 Full-Arena Crossing Obelisk Resonant Energy Tether Cuts (every span 15.1m ~ 17.9m >= 12.0m!)
        var initPairs = [[0, 4], [2, 5], [1, 3]];
        for (var tpi = 0; tpi < initPairs.length; tpi++) {
          var iaP = initPairs[tpi][0], ibP = initPairs[tpi][1];
          var pA = obPts[iaP], pB = obPts[ibP];
          var tDx = pB[0] - pA[0], tDz = pB[1] - pA[1];
          var tLen = Math.sqrt(tDx * tDx + tDz * tDz);
          var tFace = NS.utils.dirToYaw(tDx, tDz);
          lavaVentSlots.push({
            x: pA[0], z: pA[1],
            trapType: 'ch3_obelisk_tether',
            shape: 'rect',
            length: tLen,
            width: 1.15,
            facing: tFace,
            tetherNodes: obPts,
            obeliskIndices: [iaP, ibP],
            pairIndex: tpi,
            syncGroup: tpi % 2
          });
        }
      } else if (variant === 'ch3_astral_orrery') {
        // 4. Ch3-4 星象儀廳 (Phase 4B.2): Sunken stepped observatory astrolabe + orbiting dark-gold planets + 2 Synchronized Rotating Prism Turret Heads!
        ch3Tags.roomTrapType = 'ch3_orrery_sweep';
        ch3Tags.hasSunkenOrrery = true;
        ch3Tags.hasRotatingPrismHeads = true;
        var vLight4 = new THREE.PointLight(0x93c5fd, 2.9, 24, 1.40);
        vLight4.position.set(0, 4.6, 0);
        envGroup.add(vLight4);
        var sunkenRadii = [2.6, 5.4, 8.4];
        for (var sri = 0; sri < sunkenRadii.length; sri++) {
          var srMesh = new THREE.Mesh(
            new THREE.RingGeometry(sunkenRadii[sri] - 0.12, sunkenRadii[sri], 40),
            voidGoldMat
          );
          srMesh.rotation.x = -Math.PI * 0.5;
          srMesh.position.y = 0.022;
          envGroup.add(srMesh);
        }
        var orrBase = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.38, 0.58, 12), voidObsMat);
        orrBase.position.y = 0.29; orrBase.castShadow = true; orrBase.receiveShadow = true;
        var orrDial = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.06, 6, 20), voidGoldMat);
        orrDial.rotation.x = Math.PI * 0.5; orrDial.position.y = 0.60;
        var orrCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), voidStarGoldMat);
        orrCore.position.y = 1.25;
        envGroup.add(orrBase, orrDial, orrCore);
        vAoSpecs.push([0, 0, 1.85]);
        obstacles.push({ id: 'ch3_orrery_compass', shape: 'cylinder', cover: 'low', cx: 0, cz: 0, radius: 1.42, r: 1.42, maxY: 0.9 });

        // Phase 4B.4: Move ALL decorative orbiting planets OUTSIDE arena rim (r >= 12.2m) & HIGH OVERHEAD (y >= 4.2m) with ZERO ground shadow — zero black-orb confusion on floor!
        var planetOrbitGrp = new THREE.Group();
        var planetMeshes = [];
        var orbitPlanetsMeta = [];
        var plSizes = [0.54, 0.40, 0.60, 0.44];
        var plMoonMat = new THREE.MeshStandardMaterial({ color: 0x3b486b, emissive: 0x1e2b58, emissiveIntensity: 0.48, roughness: 0.36, metalness: 0.65, envMapIntensity: 1.55 });
        for (var pli = 0; pli < 4; pli++) {
          var pla = (pli / 4) * Math.PI * 2 + 0.35;
          var plRad = 12.2 + (pli % 2) * 0.85;
          var plY = 4.2 + (pli % 2) * 0.78;
          var plMesh = new THREE.Mesh(new THREE.SphereGeometry(plSizes[pli], 12, 10), pli % 2 === 0 ? voidGoldMat : plMoonMat);
          plMesh.position.set(Math.cos(pla) * plRad, plY, Math.sin(pla) * plRad);
          plMesh.castShadow = false;
          if (pli % 2 === 0) {
            var satRing = new THREE.Mesh(new THREE.TorusGeometry(plSizes[pli] * 1.58, 0.042, 5, 16), voidGoldMat);
            satRing.rotation.set(Math.PI * 0.42, 0.25, 0);
            plMesh.add(satRing);
          }
          planetOrbitGrp.add(plMesh);
          planetMeshes.push(plMesh);
          orbitPlanetsMeta.push({ r: plRad, y: plY });
        }
        ch3Tags.orbitPlanetsMeta = orbitPlanetsMeta;
        ch3Tags.hasHighOuterPlanets = true;
        envGroup.userData.orbitPlanets = planetMeshes;
        envGroup.add(planetOrbitGrp);
        // 2 Synchronized Rotating Astrolabe Prism Turret Heads riding on outer orbit and tracking ch3_orrery_sweep beam angle!
        for (var pri = 0; pri < 2; pri++) {
          var prHead = new THREE.Group();
          prHead.name = 'ch3_orrery_prism_head_' + pri;
          var prAng0 = 0.35 + pri * Math.PI;
          prHead.position.set(Math.sin(prAng0) * 1.65, 1.48, Math.cos(prAng0) * 1.65);
          prHead.rotation.y = prAng0;
          var prBody = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), voidCrystalMat);
          prBody.scale.set(0.72, 1.35, 0.72);
          var prRing = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.045, 5, 14), voidGoldMat);
          var prPtr = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.52, 4), voidStarGoldMat);
          prPtr.rotation.x = Math.PI * 0.5; prPtr.position.z = 0.54;
          prHead.add(prBody, prRing, prPtr);
          envGroup.add(prHead);
          trapTurrets.push({
            kind: 'ch3_orrery_prism',
            head: prHead,
            ringA: prRing,
            orbitR: 1.65,
            initYaw: prAng0,
            curYaw: prAng0,
            targetYaw: prAng0,
            maxYawDelta: 0,
            charge: 0
          });
        }
        addLowCrystalCover(-4.8, -3.2, 'ch3_or_cov_0');
        addLowCrystalCover(4.8, -3.2, 'ch3_or_cov_1');
        addLowCrystalCover(0, 4.6, 'ch3_or_cov_2');
        variantUpdaters.push(function (t) {
          planetOrbitGrp.rotation.y = t * 0.22;
          orrCore.rotation.y = -t * 1.4;
          for (var pmi = 0; pmi < planetMeshes.length; pmi++) planetMeshes[pmi].rotation.y = t * 0.9;
        });
        lavaVentSlots.push(
          { x: 0, z: 0, trapType: 'ch3_orrery_sweep', shape: 'sweep', length: 10.6, width: 1.35, facing: 0.35, sweepDelta: 1.25, turretIndex: 0, syncGroup: 0 },
          { x: 0, z: 0, trapType: 'ch3_orrery_sweep', shape: 'sweep', length: 10.6, width: 1.35, facing: 0.35 + Math.PI, sweepDelta: 1.25, turretIndex: 1, syncGroup: 0 }
        );
      } else if (variant === 'ch3_void_spire') {
        // 5. Ch3-5 虛空尖塔台: Central INVERTED floating obsidian crystal spire pointing down over Star-Well + orbiting shards + expanding annular void ripple rings!
        ch3Tags.roomTrapType = 'ch3_spire_ripple';
        ch3Tags.centralCoreModelKey = 'ch3_inverted_void_spire';
        ch3Tags.hasInvertedSpire = true;
        var vLight5 = new THREE.PointLight(0x818cf8, 3.2, 25, 1.38);
        vLight5.position.set(0, 4.4, 0);
        envGroup.add(vLight5);

        // Star-Well flush basin beneath the inverted floating crystal spire
        var wellRim = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.16, 6, 24), voidGoldMat);
        wellRim.rotation.x = Math.PI * 0.5; wellRim.position.y = 0.08;
        var wellPool = new THREE.Mesh(new THREE.CircleGeometry(2.38, 24), new THREE.MeshBasicMaterial({ color: 0x0d1226, transparent: true, opacity: 0.90, side: THREE.DoubleSide }));
        wellPool.rotation.x = -Math.PI * 0.5; wellPool.position.y = 0.03;
        var wellGlow = new THREE.Mesh(new THREE.CircleGeometry(1.75, 20), voidGlowMat);
        wellGlow.rotation.x = -Math.PI * 0.5; wellGlow.position.y = 0.048;
        envGroup.add(wellRim, wellPool, wellGlow);

        // Giant INVERTED floating obsidian crystal spire (sharp point downward at y=0.68, widening upward to fractured obsidian crown at y=5.5!)
        var spireGrp = new THREE.Group();
        spireGrp.name = 'ch3_inverted_void_spire';
        var invLowerCone = new THREE.Mesh(new THREE.ConeGeometry(1.55, 3.65, 6), voidObsMat);
        invLowerCone.rotation.x = Math.PI; // tip pointing straight DOWN into the Star-Well!
        invLowerCone.position.y = 2.55; invLowerCone.castShadow = true; invLowerCone.receiveShadow = true;
        var invTipCrystal = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.15, 6), voidCrystalMat);
        invTipCrystal.rotation.x = Math.PI;
        invTipCrystal.position.y = 0.88;
        var invCrown = new THREE.Mesh(new THREE.CylinderGeometry(1.92, 1.55, 0.85, 6), voidObsMat);
        invCrown.position.y = 4.78; invCrown.castShadow = true;
        var invGoldRing1 = new THREE.Mesh(new THREE.TorusGeometry(1.88, 0.075, 6, 24), voidGoldMat);
        invGoldRing1.rotation.set(Math.PI * 0.46, 0.18, 0); invGoldRing1.position.y = 3.55;
        var invGoldRing2 = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.06, 6, 20), voidGoldMat);
        invGoldRing2.rotation.set(Math.PI * 0.54, -0.22, 0); invGoldRing2.position.y = 1.92;
        spireGrp.add(invLowerCone, invTipCrystal, invCrown, invGoldRing1, invGoldRing2);
        envGroup.add(spireGrp);

        // 10 Orbiting obsidian crystal shards circling the inverted spire (1 InstancedMesh!)
        var shardOrbInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.24, 0), voidObsMat, 10);
        shardOrbInst.castShadow = true;
        envGroup.add(shardOrbInst);

        vAoSpecs.push([0, 0, 3.1]);
        obstacles.push({ id: 'ch3_spire_core', shape: 'cylinder', cover: 'tall', cx: 0, cz: 0, radius: 2.55, r: 2.55, maxY: 5.5 });
        // 3 asymmetric outer floating obelisks (breaks 4-corner Ch2 symmetry!)
        addFloatingObelisk(-7.4, -4.8, 3.6, 'ch3_sp_ob_0', true, -0.05);
        addFloatingObelisk(7.2, -3.6, 3.9, 'ch3_sp_ob_1', true, 0.05);
        addFloatingObelisk(-0.8, 7.0, 3.5, 'ch3_sp_ob_2', true, 0);

        variantUpdaters.push(function (t) {
          spireGrp.position.y = Math.sin(t * 1.9) * 0.18;
          invLowerCone.rotation.y = t * 0.25;
          invCrown.rotation.y = t * 0.25;
          invGoldRing1.rotation.z = t * 0.85;
          invGoldRing2.rotation.z = -t * 1.25;
          for (var shi = 0; shi < 10; shi++) {
            var sha = t * 0.65 + (shi / 10) * Math.PI * 2;
            var shr = 2.25 + (shi % 3) * 0.35;
            vDummy.position.set(Math.cos(sha) * shr, 1.4 + (shi % 4) * 0.78 + Math.sin(t * 2.5 + shi) * 0.2, Math.sin(sha) * shr);
            vDummy.rotation.set(t + shi, sha, t * 0.8);
            vDummy.scale.set(0.75, 1.45, 0.75);
            vDummy.updateMatrix();
            shardOrbInst.setMatrixAt(shi, vDummy.matrix);
          }
          shardOrbInst.instanceMatrix.needsUpdate = true;
        });
        // 2 Alternating outward-expanding annular void ripple rings from central Star-Well!
        lavaVentSlots.push(
          { x: 0, z: 0, trapType: 'ch3_spire_ripple', shape: 'ring', innerR: 2.65, outerR: 11.2, bandHalfW: 0.78, syncGroup: 0 },
          { x: 0, z: 0, trapType: 'ch3_spire_ripple', shape: 'ring', innerR: 2.65, outerR: 11.2, bandHalfW: 0.78, syncGroup: 1 }
        );
      } else if (variant === 'ch3_astral_merchant') {
        // 6. Ch3-6 星界浮空商船 (Crescent Floating Stargazer Vessel — sleek gilded crescent hull, star-patterned triangular aft sail, bow star lantern, constellation carpet & 3 transparent crystal display domes!)
        ch3Tags.hasCrescentMerchantShip = true;
        ch3Tags.crystalDomeCount = 3;
        var shopLight3 = new THREE.PointLight(0xdbeafe, 3.6, 22, 1.38);
        shopLight3.position.set(0, 3.6, -2.0);
        envGroup.add(shopLight3);
        addGroundDecal(THREE, tracker, envGroup, 0, -3.2, 5.2, 'soft_halo', 0x6c7cff, 0.26, 0.018);

        // Dark-obsidian brushed-silver-trimmed constellation circular carpet in front of the ship
        var carpetDisc = new THREE.Mesh(new THREE.CircleGeometry(2.35, 28), new THREE.MeshStandardMaterial({ color: 0x0b0f1c, roughness: 0.72, metalness: 0.28 }));
        carpetDisc.rotation.x = -Math.PI * 0.5; carpetDisc.position.set(0, 0.025, 0.35);
        var carpetRim = new THREE.Mesh(new THREE.RingGeometry(2.22, 2.38, 28), voidGoldMat);
        carpetRim.rotation.x = -Math.PI * 0.5; carpetRim.position.set(0, 0.032, 0.35);
        var carpetStar = new THREE.Mesh(
          new THREE.PlaneGeometry(3.8, 3.8),
          new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_star_decal', tracker), color: 0x93c5fd, transparent: true, opacity: 0.34, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        carpetStar.rotation.x = -Math.PI * 0.5; carpetStar.position.set(0, 0.038, 0.35);
        envGroup.add(carpetDisc, carpetRim, carpetStar);

        // Sleek dark-gold hollow Crescent Floating Stargazer Ship!
        var crescentShip = new THREE.Group();
        crescentShip.name = 'ch3_crescent_merchant_ship';
        crescentShip.position.set(0, 0.65, -3.4);

        var hullShape = new THREE.Shape();
        hullShape.moveTo(-3.1, 1.65);
        hullShape.quadraticCurveTo(-1.3, -0.35, 0.0, -0.42);
        hullShape.quadraticCurveTo(1.5, -0.35, 3.25, 1.85);
        hullShape.quadraticCurveTo(1.85, 0.72, 0.0, 0.56);
        hullShape.quadraticCurveTo(-1.65, 0.68, -3.1, 1.65);
        var hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 1.55, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 2 });
        hullGeo.translate(0, 0, -0.775);
        var hullMesh = new THREE.Mesh(hullGeo, voidObsMat);
        hullMesh.position.y = 0.65; hullMesh.castShadow = true; hullMesh.receiveShadow = true;

        var hullTrimGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 1.68, bevelEnabled: false });
        hullTrimGeo.translate(0, 0, -0.84);
        var hullTrim = new THREE.Mesh(hullTrimGeo, voidGoldMat);
        hullTrim.scale.set(1.015, 0.22, 1.0); hullTrim.position.y = 1.24;

        // Slender tilted gilded mast + billowing translucent purple-gold star-patterned triangular aft sail + gilded boom!
        var mastMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.085, 3.6, 8), voidGoldMat);
        mastMesh.position.set(-0.75, 2.55, -0.1); mastMesh.rotation.z = 0.16; mastMesh.castShadow = true;
        var boomMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 2.6, 6), voidGoldMat);
        boomMesh.rotation.z = Math.PI * 0.5 - 0.12; boomMesh.position.set(-1.95, 1.55, 0.15);
        var sailShape = new THREE.Shape();
        sailShape.moveTo(0, 0); sailShape.lineTo(-2.55, 0.35); sailShape.lineTo(0.32, 2.85); sailShape.closePath();
        var sailMat = new THREE.MeshStandardMaterial({
          color: 0x312e81, emissive: 0x1e1b4b, emissiveIntensity: 0.68,
          transparent: true, opacity: 0.86, side: THREE.DoubleSide, roughness: 0.34
        });
        var sailMesh = new THREE.Mesh(new THREE.ShapeGeometry(sailShape), sailMat);
        sailMesh.position.set(-0.68, 1.35, 0.02); sailMesh.rotation.set(0.28, 0.16, 0);
        var sailStarOverlay = new THREE.Mesh(
          new THREE.PlaneGeometry(1.75, 1.75),
          new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_star_decal', tracker), color: 0xe8f2ff, transparent: true, opacity: 0.72, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        sailStarOverlay.position.set(-1.32, 2.15, 0.28); sailStarOverlay.rotation.set(0.28, 0.16, 0);

        // Cold star-silver bow lantern hanging from curved prow tip
        var lantHook = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.65, 5), voidGoldMat);
        lantHook.position.set(3.22, 2.38, 0.25);
        var bowLantern = new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), voidStarGoldMat);
        bowLantern.position.set(3.22, 1.98, 0.25);
        var bowLanternGlow = new THREE.Mesh(
          new THREE.CircleGeometry(0.92, 16),
          new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker), color: 0xdbeafe, transparent: true, opacity: 0.68, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        bowLanternGlow.position.set(3.22, 1.98, 0.28);
        var buoyHalo = new THREE.Mesh(
          new THREE.CircleGeometry(2.6, 20),
          new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker), color: 0x6c7cff, transparent: true, opacity: 0.40, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        buoyHalo.rotation.x = -Math.PI * 0.5; buoyHalo.position.y = -0.32;
        var buoyRing = new THREE.Mesh(new THREE.TorusGeometry(2.35, 0.045, 5, 24), voidGoldMat);
        buoyRing.rotation.x = Math.PI * 0.5; buoyRing.position.y = -0.26;
        // Phase 4B.2 sculpted dark-gold keel ribs along crescent hull underside (1 InstancedMesh!)
        var keelRibInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.10, 0.42, 1.74), voidGoldMat, 5);
        for (var kri = 0; kri < 5; kri++) {
          var kx = (kri - 2) * 0.95;
          vDummy.position.set(kx, 0.42 + Math.abs(kri - 2) * 0.22, 0);
          vDummy.rotation.set(0, 0, (kri - 2) * 0.16);
          vDummy.scale.set(1, 1, 1); vDummy.updateMatrix();
          keelRibInst.setMatrixAt(kri, vDummy.matrix);
        }
        keelRibInst.instanceMatrix.needsUpdate = true;
        crescentShip.add(hullMesh, hullTrim, keelRibInst, mastMesh, boomMesh, sailMesh, sailStarOverlay, lantHook, bowLantern, bowLanternGlow, buoyHalo, buoyRing);
        envGroup.add(crescentShip);

        // 3 Delicate Transparent Crystal Display Domes flanking the carpet with miniature glowing gems/relics!
        var domePos = [[-2.65, -0.95], [0.0, -1.25], [2.65, -0.95]];
        var domeGeo = new THREE.SphereGeometry(0.46, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
        var domeGlassMat = new THREE.MeshStandardMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.34, roughness: 0.08, metalness: 0.18, side: THREE.DoubleSide });
        var domeRelics = [];
        var domeColors = [0x818cf8, 0xe8f2ff, 0x38bdf8];
        for (var di = 0; di < 3; di++) {
          var dGrp = new THREE.Group();
          dGrp.name = 'ch3_crystal_display_dome_' + di;
          dGrp.position.set(domePos[di][0], 0.38, domePos[di][1]);
          var dBase = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.50, 0.38, 10), voidObsMat);
          dBase.position.y = -0.19; dBase.castShadow = true;
          var dRim = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.045, 6, 16), voidGoldMat);
          dRim.rotation.x = Math.PI * 0.5;
          var dGlass = new THREE.Mesh(domeGeo, domeGlassMat);
          var dGem = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.21, 0),
            new THREE.MeshStandardMaterial({ color: domeColors[di], emissive: domeColors[di], emissiveIntensity: 1.95, roughness: 0.12 })
          );
          dGem.position.y = 0.26;
          dGrp.add(dBase, dRim, dGlass, dGem);
          envGroup.add(dGrp);
          domeRelics.push(dGem);
          vAoSpecs.push([domePos[di][0], domePos[di][1], 0.72]);
          obstacles.push({ id: 'ch3_mc_dome_' + di, shape: 'cylinder', cover: 'low', cx: domePos[di][0], cz: domePos[di][1], radius: 0.54, r: 0.54, maxY: 0.95 });
        }

        vAoSpecs.push([0, -3.4, 3.2]);
        obstacles.push({ id: 'ch3_merchant_ship', shape: 'box', cover: 'tall', minX: -2.8, maxX: 2.8, minY: 0, maxY: 3.4, minZ: -4.6, maxZ: -2.0, cx: 0, cz: -3.3, halfX: 2.8, halfZ: 1.3 });
        addFloatingObelisk(-6.2, -3.8, 3.4, 'ch3_mc_ob_0', true, -0.05);
        addFloatingObelisk(6.2, -3.8, 3.4, 'ch3_mc_ob_1', true, 0.05);
        interactTarget = { kind: 'shop', x: 0, z: 0.45, radius: (NS.config && NS.config.INTERACT_SHOP_RANGE) || 2.8, label: '🛒 星界行商 [F]' };
        addProximityInteractRing(0, 0.45, 0x93c5fd, 1.15, 0.038);
        variantUpdaters.push(function (t, stepDt, prox) {
          var pB = prox || 0;
          var dtS = stepDt || 0.016;
          crescentShip.position.y = 0.65 + pB * 0.12 + Math.sin(t * 1.8) * 0.12;
          crescentShip.rotation.z = Math.sin(t * (1.1 + pB * 0.8)) * (0.025 + pB * 0.02);
          bowLantern.rotation.y -= dtS * (1.6 + pB * 2.2);
          bowLanternGlow.scale.setScalar(1.0 + pB * 0.30 + Math.sin(t * 4.5) * 0.06);
          bowLanternGlow.material.opacity = 0.64 + pB * 0.30;
          shopLight3.intensity = 3.6 + pB * 1.35 + Math.sin(t * 3.0) * 0.20;
          for (var dri = 0; dri < domeRelics.length; dri++) {
            domeRelics[dri].rotation.y += dtS * (2.0 + pB * 2.8);
            domeRelics[dri].position.y = 0.24 + pB * 0.06 + Math.sin(t * 2.8 + dri) * 0.05;
            if (domeRelics[dri].material) domeRelics[dri].material.emissiveIntensity = 1.95 + pB * 0.85;
          }
        });
      } else if (variant === 'ch3_starlight_sanctum') {
        // 7. Ch3-7 星輝冥想聖壇: Polished King's-Door Sanctuary — 4 hollow obsidian-gold star pillars + spinning gold top rings, double-tier carved octagonal pool steps, rising fine gold stardust & 4 floating starfire braziers!
        ch3Tags.hasHollowStarPillars = true;
        ch3Tags.hasGoldStardust = true;
        ch3Tags.brazierCount = 4;
        var campLight3 = new THREE.PointLight(0xe0eaff, 4.0, 24, 1.32);
        campLight3.position.set(0, 3.4, -1.6);
        envGroup.add(campLight3);
        addGroundDecal(THREE, tracker, envGroup, 0, -1.6, 5.8, 'soft_halo', 0x818cf8, 0.30, 0.018);

        // Double-tier carved octagonal obsidian & brushed cold-silver steps around serene astral starlight mirror pool!
        var poolStepOuter = new THREE.Mesh(new THREE.CylinderGeometry(2.85, 3.05, 0.18, 8), voidObsMat);
        poolStepOuter.position.set(0, 0.09, -1.6); poolStepOuter.receiveShadow = true;
        var poolTrimOuter = new THREE.Mesh(new THREE.TorusGeometry(2.86, 0.06, 6, 8), voidGoldMat);
        poolTrimOuter.rotation.x = Math.PI * 0.5; poolTrimOuter.position.set(0, 0.19, -1.6);
        var poolStepInner = new THREE.Mesh(new THREE.CylinderGeometry(2.42, 2.58, 0.28, 8), voidObsMat);
        poolStepInner.position.set(0, 0.14, -1.6); poolStepInner.castShadow = true; poolStepInner.receiveShadow = true;
        var poolRim3 = new THREE.Mesh(new THREE.TorusGeometry(2.38, 0.11, 6, 8), voidGoldMat);
        poolRim3.rotation.x = Math.PI * 0.5; poolRim3.position.set(0, 0.32, -1.6); poolRim3.castShadow = true;
        var poolWater3 = new THREE.Mesh(new THREE.CircleGeometry(2.28, 24), new THREE.MeshBasicMaterial({ color: 0xc7d2fe, transparent: true, opacity: 0.84, side: THREE.DoubleSide }));
        poolWater3.rotation.x = -Math.PI * 0.5; poolWater3.position.set(0, 0.298, -1.6);
        var poolWarmGlow = new THREE.Mesh(
          new THREE.CircleGeometry(2.15, 24),
          new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker), color: 0x818cf8, transparent: true, opacity: 0.42, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        poolWarmGlow.rotation.x = -Math.PI * 0.5; poolWarmGlow.position.set(0, 0.305, -1.6);
        var poolStarMap = new THREE.Mesh(
          new THREE.PlaneGeometry(4.1, 4.1),
          new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_star_decal', tracker), color: 0xf8fafc, transparent: true, opacity: 0.60, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        poolStarMap.rotation.x = -Math.PI * 0.5; poolStarMap.position.set(0, 0.314, -1.6);
        var lightPillar3 = new THREE.Mesh(
          new THREE.CylinderGeometry(0.95, 1.85, 5.4, 16, 1, true),
          new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_trail_grad', tracker), color: 0x93c5fd, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })
        );
        lightPillar3.position.set(0, 2.75, -1.6);
        envGroup.add(poolStepOuter, poolTrimOuter, poolStepInner, poolRim3, poolWater3, poolWarmGlow, poolStarMap, lightPillar3);

        // 16 Slowly Rising Fine Gold Stardust Particles (1 InstancedMesh!)
        var dustInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.055, 0), voidStarGoldMat, 16);
        envGroup.add(dustInst);

        // 4 Low Floating Starfire Braziers encircling the pool!
        var brazPos = [[-2.65, -3.55], [2.65, -3.55], [-2.65, 0.35], [2.65, 0.35]];
        var brazBodyInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.14, 0.36, 8), voidObsMat, 4);
        var brazRimInst = new THREE.InstancedMesh(new THREE.TorusGeometry(0.28, 0.04, 5, 8), voidGoldMat, 4);
        var brazFlameInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.18, 0), voidStarGoldMat, 4);
        for (var bri = 0; bri < 4; bri++) {
          vDummy.position.set(brazPos[bri][0], 0.56, brazPos[bri][1]); vDummy.rotation.set(0, 0, 0); vDummy.scale.set(1, 1, 1); vDummy.updateMatrix(); brazBodyInst.setMatrixAt(bri, vDummy.matrix);
          vDummy.position.set(brazPos[bri][0], 0.74, brazPos[bri][1]); vDummy.rotation.set(Math.PI * 0.5, 0, 0); vDummy.updateMatrix(); brazRimInst.setMatrixAt(bri, vDummy.matrix);
          vDummy.position.set(brazPos[bri][0], 0.96, brazPos[bri][1]); vDummy.rotation.set(0, bri * 0.7, 0); vDummy.scale.set(0.85, 1.35, 0.85); vDummy.updateMatrix(); brazFlameInst.setMatrixAt(bri, vDummy.matrix);
          vAoSpecs.push([brazPos[bri][0], brazPos[bri][1], 0.58]);
        }
        brazBodyInst.instanceMatrix.needsUpdate = true; brazRimInst.instanceMatrix.needsUpdate = true; brazFlameInst.instanceMatrix.needsUpdate = true;
        envGroup.add(brazBodyInst, brazRimInst, brazFlameInst);

        vAoSpecs.push([0, -1.6, 3.2]);
        obstacles.push({ id: 'ch3_starlight_pool', shape: 'cylinder', cover: 'low', cx: 0, cz: -1.6, radius: 2.95, r: 2.95, maxY: 0.6 });
        // 4 Carved Hollow Obsidian-Silver Star Pillars with rotating top silver star-rings!
        addHollowStarPillar(-5.4, -4.4, 3.3, 'ch3_sc_st_0', true);
        addHollowStarPillar(5.4, -4.4, 3.3, 'ch3_sc_st_1', true);
        addHollowStarPillar(-5.4, 2.2, 3.0, 'ch3_sc_st_2', true);
        addHollowStarPillar(5.4, 2.2, 3.0, 'ch3_sc_st_3', true);
        interactTarget = { kind: 'camp', x: 0, z: 2.1, radius: (NS.config && NS.config.INTERACT_CAMP_RANGE) || 2.8, label: '✨ 星輝冥想 [F]' };
        addProximityInteractRing(0, 2.1, 0x93c5fd, 1.15, 0.018);
        var ch3DustPhase = 0;
        variantUpdaters.push(function (t, stepDt, prox) {
          var pB = prox || 0;
          var dtS = stepDt || 0.016;
          ch3DustPhase += dtS * (0.28 + pB * 0.36);
          lightPillar3.rotation.y += dtS * (0.45 + pB * 0.65);
          poolStarMap.rotation.z += dtS * (0.14 + pB * 0.38);
          lightPillar3.material.opacity = 0.26 + pB * 0.16 + Math.sin(t * 2.2) * 0.06;
          poolWarmGlow.material.opacity = 0.42 + pB * 0.24 + Math.sin(t * 2.6) * 0.06;
          campLight3.intensity = 4.3 + pB * 1.25 + Math.sin(t * 2.8) * 0.35;
          for (var di2 = 0; di2 < 16; di2++) {
            var dCyc = (ch3DustPhase + di2 * 0.0625) % 1.0;
            var dAng = di2 * 1.37 + t * (0.35 + pB * 0.45);
            var dRad = 0.45 + (di2 % 5) * 0.38;
            var dSc = Math.sin(dCyc * Math.PI) * (1.15 + pB * 0.30);
            vDummy.position.set(Math.cos(dAng) * dRad, 0.28 + dCyc * 4.2, -1.6 + Math.sin(dAng) * dRad);
            vDummy.rotation.set(t * 2 + di2, dAng, 0);
            vDummy.scale.set(dSc, dSc, dSc);
            vDummy.updateMatrix();
            dustInst.setMatrixAt(di2, vDummy.matrix);
          }
          dustInst.instanceMatrix.needsUpdate = true;
        });
      } else if (variant === 'ch3_fate_astrolabe') {
        // 8. Ch3-8 命運星盤古碑 (Phase 4B.3 Scheme A FULL REMAKE: Asymmetric Obsidian & Brushed Cold-Silver Crescent Mirror Arch + Suspended Swirling Astral Water-Mirror + 3 Floating Tilted Star-Chart Tablets + Oscillating Star Needles!)
        ch3Tags.eventModelKey = 'ch3_crescent_mirror_arch';
        ch3Tags.hasCrescentMirrorArch = true;
        ch3Tags.floatingTabletCount = 3;
        var astroLight = new THREE.PointLight(0x818cf8, 3.6, 23, 1.35);
        astroLight.position.set(0, 3.4, -1.4);
        envGroup.add(astroLight);
        addGroundDecal(THREE, tracker, envGroup, 0, -1.9, 5.4, 'soft_halo', 0x6c7cff, 0.28, 0.018);

        var archGrp = new THREE.Group();
        archGrp.name = 'ch3_crescent_mirror_arch';
        archGrp.position.set(0, 0, -1.9);

        // Stepped asymmetric obsidian plinth cradling the Crescent Moon Arch
        var cPlinthBase = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.28, 1.45), voidObsMat);
        cPlinthBase.position.y = 0.14; cPlinthBase.castShadow = true; cPlinthBase.receiveShadow = true;
        var cPlinthTrim = new THREE.Mesh(new THREE.BoxGeometry(4.74, 0.06, 1.54), voidGoldMat);
        cPlinthTrim.position.y = 0.30;
        // Asymmetric sculpted Crescent Moon Arch (thick left moon-horn arching over into tapered right silver cusp!)
        var crescentShape = new THREE.Shape();
        crescentShape.moveTo(-2.15, 0.24);
        crescentShape.quadraticCurveTo(-2.55, 2.45, -0.55, 4.18);
        crescentShape.quadraticCurveTo(1.55, 4.68, 2.38, 2.68);
        crescentShape.quadraticCurveTo(2.65, 1.85, 2.25, 0.34);
        crescentShape.lineTo(1.78, 0.34);
        crescentShape.quadraticCurveTo(1.98, 1.72, 1.62, 2.68);
        crescentShape.quadraticCurveTo(0.88, 3.74, -0.42, 3.42);
        crescentShape.quadraticCurveTo(-1.72, 2.92, -1.48, 0.24);
        crescentShape.closePath();
        var crescentGeo = new THREE.ExtrudeGeometry(crescentShape, { depth: 0.56, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2 });
        crescentGeo.translate(0, 0, -0.28);
        var crescentArchMesh = new THREE.Mesh(crescentGeo, voidObsMat);
        crescentArchMesh.castShadow = true; crescentArchMesh.receiveShadow = true;
        // Brushed cold-silver inner cusp trim inlaid along the crescent arc!
        var silverArcRing = new THREE.Mesh(new THREE.TorusGeometry(1.76, 0.065, 6, 32, Math.PI * 1.18), voidGoldMat);
        silverArcRing.position.set(0.08, 1.98, 0.28);
        silverArcRing.rotation.z = -0.18;
        var silverArcRingBack = new THREE.Mesh(new THREE.TorusGeometry(1.76, 0.055, 6, 32, Math.PI * 1.18), voidGoldMat);
        silverArcRingBack.position.set(0.08, 1.98, -0.28);
        silverArcRingBack.rotation.z = -0.18;

        // Suspended Animated Indigo-Violet Astral Water-Mirror inside the crescent!
        var mirrorBackMat = new THREE.MeshBasicMaterial({ color: 0x070b1a, transparent: true, opacity: 0.94, side: THREE.DoubleSide });
        var mirrorBack = new THREE.Mesh(new THREE.CircleGeometry(1.56, 32), mirrorBackMat);
        mirrorBack.position.set(0.08, 1.98, -0.04);
        var mirrorSwirlMat = new THREE.MeshBasicMaterial({
          map: getSoftVfxTexture(THREE, 'vfx_vortex_nebula', tracker),
          color: 0x6c7cff, transparent: true, opacity: 0.86, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
        });
        var mirrorSwirl = new THREE.Mesh(new THREE.CircleGeometry(1.52, 32), mirrorSwirlMat);
        mirrorSwirl.position.set(0.08, 1.98, 0.02);
        var mirrorStarMat = new THREE.MeshBasicMaterial({
          map: getSoftVfxTexture(THREE, 'vfx_star_decal', tracker),
          color: 0xe8f2ff, transparent: true, opacity: 0.62, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
        });
        var mirrorStar = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 2.55), mirrorStarMat);
        mirrorStar.position.set(0.08, 1.98, 0.06);
        var mirrorRimGlow = new THREE.Mesh(
          new THREE.RingGeometry(1.44, 1.58, 32),
          new THREE.MeshBasicMaterial({ color: 0xc7d2fe, transparent: true, opacity: 0.78, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        mirrorRimGlow.position.set(0.08, 1.98, 0.08);

        // Twin Oscillating Slender Cold-Silver Star Needles crowning the crescent!
        var needleGeo = new THREE.ConeGeometry(0.055, 1.55, 4);
        var needleL = new THREE.Mesh(needleGeo, voidGoldMat);
        needleL.position.set(-1.35, 4.18, 0.12); needleL.rotation.z = 0.28;
        var needleR = new THREE.Mesh(needleGeo, voidGoldMat);
        needleR.position.set(1.62, 3.65, 0.12); needleR.rotation.z = -0.34;
        var apexStar = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), voidStarGoldMat);
        apexStar.position.set(0.08, 4.35, 0.08);

        archGrp.add(cPlinthBase, cPlinthTrim, crescentArchMesh, silverArcRing, silverArcRingBack, mirrorBack, mirrorSwirl, mirrorStar, mirrorRimGlow, needleL, needleR, apexStar);
        envGroup.add(archGrp);
        vAoSpecs.push([0, -1.9, 3.2]);
        obstacles.push({
          id: 'ch3_crescent_arch', shape: 'box', cover: 'tall',
          minX: -2.45, maxX: 2.45, minY: 0, maxY: 4.4, minZ: -2.75, maxZ: -1.05,
          cx: 0, cz: -1.9, halfX: 2.45, halfZ: 0.85
        });

        // 3 Asymmetrically Floating Tilted Obsidian Star-Chart Tablets with brushed cold-silver frames & glowing glyphs (each w/ 1:1 collider!)
        var tabletSpecs = [
          { x: -4.2, z: -2.4, ry: 0.42, rz: 0.08, h: 2.35, baseY: 1.48 },
          { x: 4.1, z: -2.8, ry: -0.48, rz: -0.07, h: 2.15, baseY: 1.56 },
          { x: -4.8, z: 1.5, ry: 0.72, rz: 0.06, h: 1.95, baseY: 1.38 }
        ];
        var floatingTablets = [];
        var tabGlyphMat = new THREE.MeshBasicMaterial({ color: 0x93c5fd });
        for (var tbi = 0; tbi < tabletSpecs.length; tbi++) {
          var ts = tabletSpecs[tbi];
          var tabGrp = new THREE.Group();
          tabGrp.name = 'ch3_star_tablet_' + tbi;
          tabGrp.position.set(ts.x, ts.baseY, ts.z);
          tabGrp.rotation.set(0.08, ts.ry, ts.rz);
          var tSlab = new THREE.Mesh(new THREE.BoxGeometry(1.18, ts.h, 0.22), voidObsMat);
          tSlab.castShadow = true; tSlab.receiveShadow = true;
          var tFrame = new THREE.Mesh(new THREE.BoxGeometry(1.26, ts.h + 0.08, 0.14), voidGoldMat);
          // Cosmic star-chart emblem (slender meridian + central glowing astral diamond + orbital star-ring — zero gravestone cross!)
          var tGlyphV = new THREE.Mesh(new THREE.BoxGeometry(0.05, ts.h * 0.68, 0.25), tabGlyphMat);
          var tOrbitRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.028, 5, 16), tabGlyphMat);
          tOrbitRing.position.set(0, 0.08, 0.13);
          var tStarGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), voidStarGoldMat);
          tStarGem.position.set(0, 0.08, 0.14);
          tStarGem.scale.set(0.85, 1.25, 0.45);
          tabGrp.add(tSlab, tFrame, tGlyphV, tOrbitRing, tStarGem);
          envGroup.add(tabGrp);
          floatingTablets.push({ grp: tabGrp, baseY: ts.baseY, phase: tbi * 1.9 });
          vAoSpecs.push([ts.x, ts.z, 1.25]);
          obstacles.push({
            id: 'ch3_fa_tablet_' + tbi, shape: 'box', cover: 'tall',
            minX: ts.x - 0.68, maxX: ts.x + 0.68, minY: 0, maxY: ts.baseY + ts.h * 0.5, minZ: ts.z - 0.58, maxZ: ts.z + 0.58,
            cx: ts.x, cz: ts.z, halfX: 0.68, halfZ: 0.58
          });
        }

        // Incised Front Floor Crescent Sensor Rune cleanly in front of arch (z = 1.6)
        var sensorCrescent = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.12, 28, 1, 0.35, Math.PI * 1.45), voidGoldMat);
        sensorCrescent.rotation.x = -Math.PI * 0.5;
        sensorCrescent.position.set(0, 0.032, 1.6);
        envGroup.add(sensorCrescent);
        interactTarget = { kind: 'event', x: 0, z: 1.6, radius: (NS.config && NS.config.INTERACT_EVENT_RANGE) || 3.0, label: '🔮 窺探星盤 [F]' };
        addProximityInteractRing(0, 1.6, 0x818cf8, 1.15, 0.032);

        ambushReactive = {
          active: false,
          apply: function (isAmbush) {
            this.active = !!isAmbush;
            astroLight.color.setHex(isAmbush ? 0xff1e42 : 0x818cf8);
            mirrorSwirlMat.color.setHex(isAmbush ? 0xff1e42 : 0x6c7cff);
            tabGlyphMat.color.setHex(isAmbush ? 0xff6b81 : 0x93c5fd);
            voidCrystalMat.emissive.setHex(isAmbush ? 0xff1e42 : 0x5b4bff);
            borderRing.material.color.setHex(isAmbush ? 0xff1e42 : 0x9bb2d8);
          }
        };
        variantUpdaters.push(function (t, stepDt, prox) {
          var pB = prox || 0;
          var dtS = stepDt || 0.016;
          var sp = ambushReactive.active ? 2.6 : (1.0 + pB * 1.45);
          mirrorSwirl.rotation.z += dtS * 0.55 * sp;
          mirrorStar.rotation.z -= dtS * 0.32 * sp;
          mirrorSwirlMat.opacity = Math.min(1.0, 0.74 + pB * 0.22 + Math.sin(t * 2.8 * sp) * 0.12);
          mirrorRimGlow.material.opacity = Math.min(1.0, 0.72 + pB * 0.26);
          astroLight.intensity = (ambushReactive.active ? 4.4 : (3.6 + pB * 1.40)) + Math.sin(t * 3.0) * 0.22;
          needleL.rotation.z = 0.28 + Math.sin(t * (1.4 + pB * 1.6)) * (0.14 + pB * 0.12);
          needleR.rotation.z = -0.34 - Math.cos(t * (1.3 + pB * 1.6)) * (0.14 + pB * 0.12);
          apexStar.rotation.y += dtS * 1.6 * sp;
          apexStar.position.y = 4.35 + pB * 0.12 + Math.sin(t * 2.2) * 0.10;
          for (var fti = 0; fti < floatingTablets.length; fti++) {
            var ft = floatingTablets[fti];
            ft.grp.position.y = ft.baseY + pB * 0.12 + Math.sin(t * 1.7 + ft.phase) * 0.14;
          }
        });
      } else {
        // 9. Ch3-9 虛空織命聖殿 (Style B Deep Obsidian + Brushed Cold-Silver Sanctum + 4 Hollow Star-Frame Obsidian Pillars + 2 Dynamic Void Crystal Pedestals!)
        ch3Tags.roomTrapType = 'ch3_sanctum_sigil';
        ch3Tags.hasLaserBlockingPillars = true;
        ch3Tags.hasHollowStarPillars = true;
        var bossLight3 = new THREE.PointLight(0x818cf8, 3.4, 26, 1.35);
        bossLight3.position.set(0, 5.2, -2.5);
        envGroup.add(bossLight3);
        addHollowStarPillar(-5.8, -4.6, 4.4, 'ch3_boss_pil_0', false);
        addHollowStarPillar(5.8, -4.6, 4.4, 'ch3_boss_pil_1', false);
        addHollowStarPillar(-5.8, 4.6, 4.4, 'ch3_boss_pil_2', false);
        addHollowStarPillar(5.8, 4.6, 4.4, 'ch3_boss_pil_3', false);
        // Twin Dynamic Void Crystal Pedestals at x=+-7.8, z=-1.2 (Phase 4B.6 inlaid obsidian & cold-silver astral summoning sigil pads; flatten & stay walkable when destroyed!)
        ch3Tags.hasAstralSigilPedestals = true;
        var vPedXs = [-7.8, 7.8];
        var vpSpokeGeo = tracker ? tracker.getSharedGeo('c3_vp_spoke_4b6', function () { return new THREE.BoxGeometry(0.085, 0.04, 2.16); }) : new THREE.BoxGeometry(0.085, 0.04, 2.16);
        for (var vpi = 0; vpi < 2; vpi++) {
          var vPedGrp = new THREE.Group();
          vPedGrp.position.set(vPedXs[vpi], 0, -1.2);
          var vpBase = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.36, 0.24, 8), voidObsMat);
          vpBase.position.y = 0.12;
          var vpRing = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.055, 5, 8), voidGoldMat);
          vpRing.rotation.x = Math.PI * 0.5; vpRing.position.y = 0.24;
          var vpSigilInst = new THREE.InstancedMesh(vpSpokeGeo, voidGoldMat, 4);
          for (var ssi = 0; ssi < 4; ssi++) {
            vDummy.position.set(0, 0.245, 0);
            vDummy.rotation.set(0, (ssi / 4) * Math.PI, 0);
            vDummy.scale.set(1, 1, ssi % 2 === 0 ? 1.0 : 0.78);
            vDummy.updateMatrix();
            vpSigilInst.setMatrixAt(ssi, vDummy.matrix);
          }
          vpSigilInst.instanceMatrix.needsUpdate = true;
          var vpGlowMat = new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_star_decal', tracker), color: 0x7c8cff, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
          var vpGlow = new THREE.Mesh(new THREE.PlaneGeometry(2.10, 2.10), vpGlowMat);
          vpGlow.rotation.x = -Math.PI * 0.5; vpGlow.position.y = 0.27;
          vPedGrp.add(vpBase, vpRing, vpSigilInst, vpGlow);
          envGroup.add(vPedGrp);
          corePedestals.push({ grp: vPedGrp, glowMat: vpGlowMat, active: false, idleOpacity: 0.22, activeOpacity: 0.64 });
          vPedGrp.scale.set(1, 0.16, 1);
          vpGlowMat.opacity = 0.22;
          vAoSpecs.push([vPedXs[vpi], -1.2, 1.80]);
        }
        addGroundDecal(THREE, tracker, envGroup, 0, -4.2, 5.2, 'soft_halo', 0x6c7cff, 0.22, 0.020);
        // 3 Dynamic outer-ring Astral Rift Sigils (ZERO idle floor metal grates!)
        var sigilSlots = [[-4.4, -6.8], [4.4, -6.8], [-7.4, 2.8], [7.4, 2.8], [-4.2, 6.6], [4.2, 6.6]];
        lavaVentSlots.push(
          { x: -4.4, z: -6.8, r: 2.15, trapType: 'ch3_sanctum_sigil', sigilSlots: sigilSlots },
          { x: 4.4, z: -6.8, r: 2.15, trapType: 'ch3_sanctum_sigil', sigilSlots: sigilSlots },
          { x: -4.2, z: 6.6, r: 2.15, trapType: 'ch3_sanctum_sigil', sigilSlots: sigilSlots }
        );
        variantUpdaters.push(function (t) {
          bossLight3.intensity = 3.4 + Math.sin(t * 4.2) * 0.55;
        });
      }

      if (vFloatObelisks.length > 0) {
        var fobCnt = vFloatObelisks.length;
        var fobShaftInst = new THREE.InstancedMesh(
          tracker ? tracker.getSharedGeo('c3_fob_sh_unit', function () { return new THREE.CylinderGeometry(0.18, 0.48, 1.0, 6); }) : new THREE.CylinderGeometry(0.18, 0.48, 1.0, 6),
          voidObsMat, fobCnt
        );
        fobShaftInst.castShadow = true; fobShaftInst.receiveShadow = true;
        var fobCapInst = new THREE.InstancedMesh(
          tracker ? tracker.getSharedGeo('c3_fob_cap', function () { return new THREE.ConeGeometry(0.24, 0.72, 6); }) : new THREE.ConeGeometry(0.24, 0.72, 6),
          voidObsMat, fobCnt
        );
        var fobBandInst = new THREE.InstancedMesh(
          tracker ? tracker.getSharedGeo('c3_fob_band', function () { return new THREE.TorusGeometry(0.46, 0.048, 5, 6); }) : new THREE.TorusGeometry(0.46, 0.048, 5, 6),
          voidGoldMat, fobCnt
        );
        var fobGemInst = new THREE.InstancedMesh(
          tracker ? tracker.getSharedGeo('c3_fob_gem', function () { return new THREE.OctahedronGeometry(0.24, 0); }) : new THREE.OctahedronGeometry(0.24, 0),
          voidCrystalMat, fobCnt
        );
        function updateFloatingObelisks(t) {
          for (var foi = 0; foi < fobCnt; foi++) {
            var fo = vFloatObelisks[foi];
            var by = fo.baseY + Math.sin(t * 1.9 + fo.phase) * 0.14;
            var sT = Math.sin(fo.tiltZ), cT = Math.cos(fo.tiltZ);
            var hh = fo.h;
            vDummy.position.set(fo.x - sT * (hh * 0.5), by + cT * (hh * 0.5), fo.z);
            vDummy.rotation.set(0, 0, fo.tiltZ); vDummy.scale.set(1, hh, 1); vDummy.updateMatrix();
            fobShaftInst.setMatrixAt(foi, vDummy.matrix);
            var capOff = hh + 0.34;
            vDummy.position.set(fo.x - sT * capOff, by + cT * capOff, fo.z);
            vDummy.rotation.set(0, 0, fo.tiltZ); vDummy.scale.set(1, 1, 1); vDummy.updateMatrix();
            fobCapInst.setMatrixAt(foi, vDummy.matrix);
            var bandOff = hh * 0.36;
            vDummy.position.set(fo.x - sT * bandOff, by + cT * bandOff, fo.z);
            vDummy.rotation.set(Math.PI * 0.5, fo.tiltZ, 0); vDummy.scale.set(1, 1, 1); vDummy.updateMatrix();
            fobBandInst.setMatrixAt(foi, vDummy.matrix);
            var gemOff = hh + 0.92;
            vDummy.position.set(fo.x - sT * gemOff, by + cT * gemOff, fo.z);
            vDummy.rotation.set(0, t * 1.4 + fo.phase, 0); vDummy.scale.set(1, 1, 1); vDummy.updateMatrix();
            fobGemInst.setMatrixAt(foi, vDummy.matrix);
          }
          fobShaftInst.instanceMatrix.needsUpdate = true;
          fobCapInst.instanceMatrix.needsUpdate = true;
          fobBandInst.instanceMatrix.needsUpdate = true;
          fobGemInst.instanceMatrix.needsUpdate = true;
        }
        updateFloatingObelisks(0);
        envGroup.add(fobShaftInst, fobCapInst, fobBandInst, fobGemInst);
        variantUpdaters.push(function (t) { updateFloatingObelisks(t); });
      }
      if (vSpinRings.length > 0) {
        variantUpdaters.push(function (t) {
          for (var sri2 = 0; sri2 < vSpinRings.length; sri2++) {
            vSpinRings[sri2].rotation.y = t * 0.9 + sri2 * 0.8;
            vSpinRings[sri2].rotation.x = Math.sin(t * 0.7 + sri2) * 0.25;
          }
        });
      }

      // Flush batched Ch3 InstancedMeshes (disable castShadow on tiny decorative rubble shards -> keeps ALL Ch3 rooms incl. Ch3-1/Ch3-3 full combat <= 220 DC!)
      vFlush(new THREE.BoxGeometry(1, 1, 1), voidObsMat, vObsBoxX, true);
      vFlush(new THREE.BoxGeometry(1, 1, 1), voidGoldMat, vGoldBoxX, false);
      vFlush(new THREE.CylinderGeometry(0.76, 1.0, 1.0, 6), voidObsMat, vObsHexX, true);
      vFlush(new THREE.TorusGeometry(1.0, 0.065, 5, 6), voidGoldMat, vSilverRingX, false);
      vFlush(new THREE.OctahedronGeometry(0.65, 0), voidCrystalMat, vCrystalX, false);
      vFlush(new THREE.DodecahedronGeometry(0.62, 0), voidObsMat, vRubbleX, false);
      if (vAoSpecs.length > 0) {
        var vAoGeo = new THREE.CircleGeometry(1.0, 16);
        vAoGeo.rotateX(-Math.PI * 0.5);
        var vAoMat = new THREE.MeshBasicMaterial({ map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker), color: 0x02040a, transparent: true, opacity: 0.64, depthWrite: false });
        var imVAo = new THREE.InstancedMesh(vAoGeo, vAoMat, vAoSpecs.length);
        for (var vai = 0; vai < vAoSpecs.length; vai++) {
          vDummy.position.set(vAoSpecs[vai][0], 0.017, vAoSpecs[vai][1]);
          vDummy.rotation.set(0, 0, 0);
          vDummy.scale.set(vAoSpecs[vai][2], 1, vAoSpecs[vai][2]);
          vDummy.updateMatrix();
          imVAo.setMatrixAt(vai, vDummy.matrix);
        }
        imVAo.instanceMatrix.needsUpdate = true;
        envGroup.add(imVAo);
      }
      envGroup.userData.sceneFeatureTags = ch3Tags;
    } else {
      // 7. 古樹聖心圓壇 (Boss Sanctum): Earth dais w/ giant radiating 3D roots & emerald energy veins + perimeter gnarled root pillars!
      var sanctumLight = new THREE.PointLight(0x34f57a, 3.4, 23, 1.35);
      sanctumLight.position.set(0, 4.4, -3.0);
      envGroup.add(sanctumLight);

      var barkPbrS = getProceduralPBRSet(THREE, 'ch1_ancient_bark', tracker);
      var giantBarkMat = new THREE.MeshStandardMaterial({
        map: barkPbrS.map,
        bumpMap: barkPbrS.bumpMap,
        bumpScale: 0.08,
        roughnessMap: barkPbrS.roughnessMap,
        color: 0x563d28,
        roughness: 0.94,
        metalness: 0.04
      });

      // 12 Massive gnarled ancient tree-root perimeter pillars (registered 1:1 TALL!)
      for (var tr = 0; tr < 12; tr++) {
        var tra = (tr / 12) * Math.PI * 2;
        var rootTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 1.26, 4.5 + (tr % 3) * 1.4, 7), giantBarkMat);
        rootTrunk.position.set(Math.cos(tra) * (arenaR + 0.55), 2.1, Math.sin(tra) * (arenaR + 0.55));
        rootTrunk.rotation.z = Math.cos(tra) * 0.16;
        rootTrunk.rotation.x = -Math.sin(tra) * 0.16;
        rootTrunk.castShadow = true;
        envGroup.add(rootTrunk);
        registerCylinderObstacle(THREE, envGroup, obstacles, rootTrunk, 'boss_root_wall_' + tr, 'tall', 1.15, 4.5);
      }

      // 4 Tactical interior ancient gnarled root buttress pillars + 8 outer root knuckles & glowing veins (batched into 3 InstancedMeshes — saves 25 DrawCalls!)
      var tsD = new THREE.Object3D();
      var buttressPos = [[-7.4, -4.8], [7.4, -4.8], [-7.4, 4.6], [7.4, 4.6]];
      var buttressInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.55, 0.85, 3.2, 7), giantBarkMat, 4);
      buttressInst.castShadow = true; buttressInst.receiveShadow = true;
      for (var bp = 0; bp < buttressPos.length; bp++) {
        tsD.position.set(buttressPos[bp][0], 1.6, buttressPos[bp][1]);
        tsD.rotation.set(0, 0, 0); tsD.scale.set(1, 1, 1); tsD.updateMatrix();
        buttressInst.setMatrixAt(bp, tsD.matrix);
        obstacles.push({ id: 'boss_buttress_' + bp, shape: 'cylinder', cover: 'tall', cx: buttressPos[bp][0], cz: buttressPos[bp][1], radius: 0.82, r: 0.82, maxY: 3.2 });
      }
      buttressInst.instanceMatrix.needsUpdate = true;
      envGroup.add(buttressInst);

      var veinMat = new THREE.MeshBasicMaterial({ color: 0x34f57a, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false, fog: false });
      var outerRootGeo = new THREE.ConeGeometry(0.46, 3.8, 6);
      outerRootGeo.rotateX(-Math.PI * 0.44);
      var outerRootsInst = new THREE.InstancedMesh(outerRootGeo, giantBarkMat, 8);
      outerRootsInst.castShadow = true;
      var veinDotGeo = new THREE.RingGeometry(0.32, 0.46, 12);
      veinDotGeo.rotateX(-Math.PI * 0.5);
      var veinDotsInst = new THREE.InstancedMesh(veinDotGeo, veinMat, 8);
      for (var rv = 0; rv < 8; rv++) {
        var rva = (rv / 8) * Math.PI * 2 + 0.19;
        var rCos = Math.cos(rva), rSin = Math.sin(rva);
        var rySpoke = NS.utils.dirToYaw(rCos, rSin);
        tsD.position.set(rCos * (arenaR - 1.3), 0.24, rSin * (arenaR - 1.3));
        tsD.rotation.set(0, rySpoke, 0);
        tsD.scale.set(1.15, 1.0, 0.48);
        tsD.updateMatrix();
        outerRootsInst.setMatrixAt(rv, tsD.matrix);
        tsD.position.set(rCos * (arenaR - 3.6), 0.036, rSin * (arenaR - 3.6));
        tsD.rotation.set(0, rySpoke, 0);
        tsD.scale.set(1, 1, 1);
        tsD.updateMatrix();
        veinDotsInst.setMatrixAt(rv, tsD.matrix);
      }
      outerRootsInst.instanceMatrix.needsUpdate = true;
      veinDotsInst.instanceMatrix.needsUpdate = true;
      envGroup.add(outerRootsInst, veinDotsInst);
      var bossCircle = new THREE.Mesh(new THREE.RingGeometry(2.8, 3.15, 36), veinMat);
      bossCircle.rotation.x = -Math.PI * 0.5;
      bossCircle.position.set(0, 0.032, -4.2);
      envGroup.add(bossCircle);
      addGroundDecal(THREE, tracker, envGroup, 0, -4.2, 5.2, 'soft_halo', 0x22c55e, 0.28, 0.022);

      variantUpdaters.push(function (t) {
        sanctumLight.intensity = 3.2 + Math.sin(t * 4.2) * 0.55;
        veinMat.opacity = 0.65 + Math.sin(t * 3.6) * 0.16;
      });
    }

    // High-Contrast Unlit Bright-Rimmed Bubbling Toxic Pools (bubbles batched into 1 InstancedMesh!)
    var hazards = [];
    var poolBubbles = [];
    var poolBubbleInst = null;
    if (cfg.pools > 0) {
      var poolPositions = [
        { x: -4.8, z: -2.2, r: 2.1 },
        { x: 5.0, z: 2.4, r: 2.0 },
        { x: 0.2, z: 5.4, r: 1.9 }
      ];
      var bubGeo = tracker
        ? tracker.getSharedGeo('toxicBubble', function () { return new THREE.SphereGeometry(0.14, 7, 5); })
        : new THREE.SphereGeometry(0.14, 7, 5);
      var bubMat = new THREE.MeshBasicMaterial({ color: 0xbef264, transparent: true, opacity: 0.88 });
      for (var hIdx = 0; hIdx < cfg.pools; hIdx++) {
        var hp = poolPositions[hIdx];
        var poolMesh = new THREE.Mesh(
          new THREE.CircleGeometry(hp.r, 24),
          new THREE.MeshBasicMaterial({ color: theme.hazardColor, transparent: true, opacity: 0.48, side: THREE.DoubleSide, depthWrite: false })
        );
        poolMesh.rotation.x = -Math.PI * 0.5;
        poolMesh.position.set(hp.x, 0.025, hp.z);
        var poolRim = new THREE.Mesh(
          new THREE.RingGeometry(hp.r - 0.18, hp.r + 0.05, 24),
          new THREE.MeshBasicMaterial({ color: 0xa3ff4d, transparent: true, opacity: 0.86, side: THREE.DoubleSide, depthWrite: false })
        );
        poolRim.rotation.x = -Math.PI * 0.5;
        poolRim.position.set(hp.x, 0.035, hp.z);
        envGroup.add(poolMesh, poolRim);
        for (var bk = 0; bk < 3; bk++) {
          var ba2 = bk * 2.1 + hIdx;
          poolBubbles.push({
            x: hp.x + Math.cos(ba2) * (hp.r * 0.45),
            z: hp.z + Math.sin(ba2) * (hp.r * 0.45),
            phase: bk * 1.4 + hIdx * 0.9
          });
        }
        hazards.push({ type: 'slow_poison', x: hp.x, z: hp.z, radius: hp.r, slowFactor: 0.65, dps: 4 });
      }
      if (poolBubbles.length > 0) {
        poolBubbleInst = new THREE.InstancedMesh(bubGeo, bubMat, poolBubbles.length);
        envGroup.add(poolBubbleInst);
      }
    }

    // Floating firefly / spirit dust motes (batched into 1 InstancedMesh to slash DrawCalls!)
    var motes = [];
    var moteGeo = tracker
      ? tracker.getSharedGeo('forestMote', function () { return new THREE.OctahedronGeometry(0.068, 0); })
      : new THREE.OctahedronGeometry(0.068, 0);
    var moteCol = isCh3 ? 0xc7d2fe : (isCh2 ? 0xff8c3a : (variant === 'ch1_spirit_altar' ? 0x38d9ff : (variant === 'ch1_ancient_spring' ? 0x7dd3fc : (variant === 'ch1_merchant_camp' || variant === 'ch1_shelter_fire' ? 0xffd54f : 0xd9f99d))));
    var moteMat = new THREE.MeshBasicMaterial({ color: moteCol, transparent: true, opacity: isCh3 ? 0.58 : 0.80, depthWrite: false });
    var moteInst = new THREE.InstancedMesh(moteGeo, moteMat, 14);
    var moteDummy = new THREE.Object3D();
    for (var fm = 0; fm < 14; fm++) {
      var ma = (fm / 14) * Math.PI * 2;
      var mr = 3.5 + (fm % 4) * 2.2;
      var mxM = Math.cos(ma) * mr;
      var myM = 1.2 + (fm % 3) * 0.9;
      var mzM = Math.sin(ma) * mr;
      var mSc = isCh3 ? (0.38 + (fm % 4) * 0.24) : 1.0;
      motes.push({ x: mxM, baseY: myM, z: mzM, phase: fm * 0.85, scale: mSc });
      moteDummy.position.set(mxM, myM, mzM);
      moteDummy.rotation.set(0, 0, 0);
      moteDummy.scale.set(mSc, mSc, mSc);
      moteDummy.updateMatrix();
      moteInst.setMatrixAt(fm, moteDummy.matrix);
    }
    moteInst.instanceMatrix.needsUpdate = true;
    envGroup.add(moteInst);

    // ==================== CHAPTER-SPECIFIC EXIT GATE BUILDER (Ch1 Mossy Arch / Ch2 Iron Portcullis / Ch3 Void Stargate) ====================
    var chapterIndex = isCh3 ? 2 : (isCh2 ? 1 : 0);
    var portalGroup = new THREE.Group();
    portalGroup.position.set(0, 0, -10.2);
    var portalType = isCh3 ? 'ch3_void_stargate' : (isCh2 ? 'ch2_iron_portcullis' : 'ch1_moss_gate');
    var portalCore = new THREE.Group();
    var pRingOuter = null;
    var portcullisGrate = null;
    var stargateRuneRing = null;
    var portcullisCurtainMatA = null;
    var portcullisCurtainMatB = null;
    var portcullisBrazierGlows = [];
    var portalIsOpen = false;
    var portalGateLift = 0; // 0 = locked flush down, 1 = fully lifted/open!
    var archL = null;
    var archR = null;

    if (chapterIndex === 2) {
      // Chapter 3 (Void Sanctum): Style B Astral Void Stargate (ch3_void_stargate) — Deep Obsidian + Brushed Cold Silver + Astral Indigo-Violet Portal Curtain!
      var sgObsPbr = getProceduralPBRSet(THREE, 'ch3_obsidian_rock', tracker);
      var sgSilvPbr = getProceduralPBRSet(THREE, 'ch3_brushed_silver', tracker);
      var sgObsMat = new THREE.MeshStandardMaterial({
        map: sgObsPbr.map, bumpMap: sgObsPbr.bumpMap, bumpScale: 0.04, roughnessMap: sgObsPbr.roughnessMap,
        color: 0x151b2c, roughness: 0.42, metalness: 0.56, envMapIntensity: 1.48
      });
      var sgGoldMat = new THREE.MeshStandardMaterial({
        map: sgSilvPbr.map, bumpMap: sgSilvPbr.bumpMap, bumpScale: 0.025, roughnessMap: sgSilvPbr.roughnessMap,
        color: 0xd8e2f2, roughness: 0.18, metalness: 0.94, envMapIntensity: 1.88
      });
      var sgCrysMat = new THREE.MeshStandardMaterial({ color: 0x818cf8, emissive: 0x5b4bff, emissiveIntensity: 1.55, roughness: 0.16 });
      var sgBarMat = new THREE.MeshBasicMaterial({ color: 0x6c7cff, transparent: true, opacity: 0.64, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
      var sgDummy = new THREE.Object3D();

      var sgOuterRing = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.28, 8, 24), sgObsMat);
      sgOuterRing.position.set(0, 2.08, 0); sgOuterRing.castShadow = true; sgOuterRing.receiveShadow = true;
      stargateRuneRing = new THREE.Mesh(new THREE.TorusGeometry(1.74, 0.10, 6, 20), sgGoldMat);
      stargateRuneRing.position.set(0, 2.08, 0.08);
      // Twin flanking plinths + levitating violet crystal obelisk pylons (batched into 2 InstancedMeshes!)
      var sgPylonInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), sgObsMat, 3);
      sgPylonInst.castShadow = false; sgPylonInst.receiveShadow = true;
      sgDummy.position.set(-2.35, 1.05, 0.25); sgDummy.rotation.set(0, Math.PI * 0.25, 0); sgDummy.scale.set(0.62, 2.1, 0.62); sgDummy.updateMatrix(); sgPylonInst.setMatrixAt(0, sgDummy.matrix);
      sgDummy.position.set(2.35, 1.05, 0.25); sgDummy.updateMatrix(); sgPylonInst.setMatrixAt(1, sgDummy.matrix);
      sgDummy.position.set(0, 0.10, 0); sgDummy.rotation.set(0, 0, 0); sgDummy.scale.set(3.4, 0.20, 0.72); sgDummy.updateMatrix(); sgPylonInst.setMatrixAt(2, sgDummy.matrix);
      sgPylonInst.instanceMatrix.needsUpdate = true;

      var sgCrysInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.32, 0), sgCrysMat, 2);
      sgDummy.position.set(-2.35, 2.55, 0.25); sgDummy.rotation.set(0, 0, 0); sgDummy.scale.set(0.85, 1.65, 0.85); sgDummy.updateMatrix(); sgCrysInst.setMatrixAt(0, sgDummy.matrix);
      sgDummy.position.set(2.35, 2.55, 0.25); sgDummy.updateMatrix(); sgCrysInst.setMatrixAt(1, sgDummy.matrix);
      sgCrysInst.instanceMatrix.needsUpdate = true;

      // Locked deep-violet crisscrossed energy barrier (reuses portcullisGrate slot for smooth 0->1 dissolve/open!)
      portcullisGrate = new THREE.Group();
      portcullisGrate.name = 'ch3_stargate_barrier';
      var sgBarrierInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), sgBarMat, 6);
      for (var sbi = 0; sbi < 6; sbi++) {
        var saB = (sbi / 6) * Math.PI;
        sgDummy.position.set(0, 2.08, 0.04);
        sgDummy.rotation.set(0, 0, saB);
        sgDummy.scale.set(3.25, 0.11, 0.06);
        sgDummy.updateMatrix();
        sgBarrierInst.setMatrixAt(sbi, sgDummy.matrix);
      }
      sgBarrierInst.instanceMatrix.needsUpdate = true;
      portcullisGrate.add(sgBarrierInst);

      // Unlocked Luminous Violet-Gold Nebula Portal Curtain!
      portalCore.name = 'ch3_void_nebula_curtain';
      portalCore.position.set(0, 2.08, -0.02);
      var sgGlowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
      portcullisCurtainMatA = new THREE.MeshBasicMaterial({
        map: getSoftVfxTexture(THREE, 'vfx_vortex_nebula', tracker),
        color: 0x6c7cff, transparent: true, opacity: 0.80, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      portcullisCurtainMatB = new THREE.MeshBasicMaterial({
        map: sgGlowTex,
        color: 0xe8f2ff, transparent: true, opacity: 0.78, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var sgDiscA = new THREE.Mesh(new THREE.CircleGeometry(1.68, 24), portcullisCurtainMatA);
      var sgDiscB = new THREE.Mesh(new THREE.CircleGeometry(1.18, 20), portcullisCurtainMatB);
      sgDiscB.position.z = 0.03;
      portalCore.add(sgDiscA, sgDiscB);
      portalCore.visible = false;

      portalGroup.add(sgOuterRing, stargateRuneRing, sgPylonInst, sgCrysInst, portcullisGrate, portalCore);
    } else if (chapterIndex === 1) {
      // Chapter 2 (Molten Forge): Industrial Heavy Forged-Iron Portcullis (Scheme A)
      // Riveted dark-steel square pillars + trapezoidal chamfered lintel w/ brass gear relief + twin ember braziers + lifting iron grate + warm-gold molten portal curtain!
      var pgSteelMat = new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.24, metalness: 0.90, envMapIntensity: 1.55 });
      var pgDarkIronMat = new THREE.MeshStandardMaterial({ color: 0x1e232c, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.40 });
      var pgTrimSilverMat = new THREE.MeshStandardMaterial({ color: 0x9aa6ba, roughness: 0.20, metalness: 0.92, envMapIntensity: 1.65 });
      var pgBrassMat = new THREE.MeshStandardMaterial({ color: 0xdca94a, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.50 });
      var pgEmberMat = new THREE.MeshStandardMaterial({ color: 0xff7022, emissive: 0xff4500, emissiveIntensity: 1.65, roughness: 0.18 });
      var pgDummy = new THREE.Object3D();

      // Batched Ch2 Industrial Iron Portcullis frame + stepped foot plinths, sill & crown hood (1 InstancedMesh — saves 12 DrawCalls per Ch2 room!)
      var pgSteelFrameInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pgSteelMat, 7);
      pgSteelFrameInst.castShadow = false; pgSteelFrameInst.receiveShadow = true;
      pgDummy.position.set(-1.48, 1.825, 0); pgDummy.rotation.set(0, 0, 0); pgDummy.scale.set(0.66, 3.65, 0.70); pgDummy.updateMatrix(); pgSteelFrameInst.setMatrixAt(0, pgDummy.matrix);
      pgDummy.position.set(1.48, 1.825, 0); pgDummy.updateMatrix(); pgSteelFrameInst.setMatrixAt(1, pgDummy.matrix);
      pgDummy.position.set(0, 3.55, 0); pgDummy.scale.set(4.06, 0.68, 0.78); pgDummy.updateMatrix(); pgSteelFrameInst.setMatrixAt(2, pgDummy.matrix);
      pgDummy.position.set(-1.48, 0.17, 0); pgDummy.scale.set(0.92, 0.34, 0.92); pgDummy.updateMatrix(); pgSteelFrameInst.setMatrixAt(3, pgDummy.matrix);
      pgDummy.position.set(1.48, 0.17, 0); pgDummy.updateMatrix(); pgSteelFrameInst.setMatrixAt(4, pgDummy.matrix);
      pgDummy.position.set(0, 0.04, 0); pgDummy.scale.set(2.60, 0.08, 0.50); pgDummy.updateMatrix(); pgSteelFrameInst.setMatrixAt(5, pgDummy.matrix);
      pgDummy.position.set(0, 4.02, 0); pgDummy.scale.set(3.32, 0.28, 0.66); pgDummy.updateMatrix(); pgSteelFrameInst.setMatrixAt(6, pgDummy.matrix);
      pgSteelFrameInst.instanceMatrix.needsUpdate = true;
      archL = new THREE.Object3D(); archL.position.set(-1.48, 1.825, 0);
      archR = new THREE.Object3D(); archR.position.set(1.48, 1.825, 0);

      // Central embedded bright-brass gear relief + 8 teeth + 12 structural rivets (batched into gearRim + 1 brass InstancedMesh!)
      var gearRim = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.062, 6, 12), pgBrassMat);
      gearRim.position.set(0, 3.55, 0.42);
      var pgRivetCoords = [
        [-1.48, 0.95, 0.37], [-1.48, 1.85, 0.37], [-1.48, 2.75, 0.37],
        [1.48, 0.95, 0.37], [1.48, 1.85, 0.37], [1.48, 2.75, 0.37],
        [-1.48, 3.55, 0.41], [-0.95, 3.55, 0.41], [0.95, 3.55, 0.41], [1.48, 3.55, 0.41],
        [-1.12, 3.98, 0.35], [1.12, 3.98, 0.35]
      ];
      var gearTeethInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pgBrassMat, 8 + pgRivetCoords.length);
      for (var gti = 0; gti < 8; gti++) {
        var gtaP = (gti / 8) * Math.PI * 2;
        pgDummy.position.set(Math.cos(gtaP) * 0.36, 3.55 + Math.sin(gtaP) * 0.36, 0.42);
        pgDummy.rotation.set(0, 0, gtaP);
        pgDummy.scale.set(0.10, 0.15, 0.08);
        pgDummy.updateMatrix();
        gearTeethInst.setMatrixAt(gti, pgDummy.matrix);
      }
      for (var pgi = 0; pgi < pgRivetCoords.length; pgi++) {
        pgDummy.position.set(pgRivetCoords[pgi][0], pgRivetCoords[pgi][1], pgRivetCoords[pgi][2]);
        pgDummy.rotation.set(0, 0, Math.PI * 0.25);
        pgDummy.scale.set(0.10, 0.10, 0.06);
        pgDummy.updateMatrix();
        gearTeethInst.setMatrixAt(8 + pgi, pgDummy.matrix);
      }
      gearTeethInst.instanceMatrix.needsUpdate = true;

      // Twin flanking forged-iron ember braziers (batched pedestals, coal cores & warm glow halos = 3 InstancedMeshes!)
      var brPedInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.32, 0.34, 0.96, 8), pgDarkIronMat, 2);
      var brCoalInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.24, 0), pgEmberMat, 3);
      var brGlowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
      var brHaloMat = new THREE.MeshBasicMaterial({
        map: brGlowTex, color: 0xff8c24, transparent: true, opacity: 0.72, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      });
      var brHaloInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.25, 1.25), brHaloMat, 2);
      var brXs = [-2.26, 2.26];
      for (var bri = 0; bri < 2; bri++) {
        var bxP = brXs[bri];
        pgDummy.position.set(bxP, 0.48, 0.42); pgDummy.rotation.set(0, 0, 0); pgDummy.scale.set(1, 1, 1); pgDummy.updateMatrix(); brPedInst.setMatrixAt(bri, pgDummy.matrix);
        pgDummy.position.set(bxP, 0.98, 0.42); pgDummy.scale.set(1.15, 0.65, 1.15); pgDummy.updateMatrix(); brCoalInst.setMatrixAt(bri, pgDummy.matrix);
        pgDummy.position.set(bxP, 1.16, 0.46); pgDummy.rotation.set(-0.45, 0, 0); pgDummy.scale.set(1, 1, 1); pgDummy.updateMatrix(); brHaloInst.setMatrixAt(bri, pgDummy.matrix);
      }
      pgDummy.position.set(0, 3.55, 0.44); pgDummy.rotation.set(0, 0, 0); pgDummy.scale.set(0.45, 0.45, 0.45); pgDummy.updateMatrix(); brCoalInst.setMatrixAt(2, pgDummy.matrix);
      brPedInst.instanceMatrix.needsUpdate = true;
      brCoalInst.instanceMatrix.needsUpdate = true;
      brHaloInst.instanceMatrix.needsUpdate = true;
      portcullisBrazierGlows.push(brHaloMat);

      // Crisscrossed Heavy Dark-Steel Portcullis Iron Grate (5 vertical + 4 horizontal bars in 1 InstancedMesh!)
      portcullisGrate = new THREE.Group();
      portcullisGrate.name = 'ch2_portcullis_grate';
      var grateBarInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pgDarkIronMat, 9);
      var vBarXs = [-0.96, -0.48, 0.0, 0.48, 0.96];
      for (var vbi = 0; vbi < 5; vbi++) {
        pgDummy.position.set(vBarXs[vbi], 1.62, 0);
        pgDummy.rotation.set(0, 0, 0);
        pgDummy.scale.set(0.11, 3.16, 0.11);
        pgDummy.updateMatrix();
        grateBarInst.setMatrixAt(vbi, pgDummy.matrix);
      }
      var hBarYs = [0.22, 1.05, 1.88, 2.72];
      for (var hbi = 0; hbi < 4; hbi++) {
        pgDummy.position.set(0, hBarYs[hbi], 0);
        pgDummy.rotation.set(0, 0, 0);
        pgDummy.scale.set(2.36, 0.12, 0.14);
        pgDummy.updateMatrix();
        grateBarInst.setMatrixAt(5 + hbi, pgDummy.matrix);
      }
      grateBarInst.instanceMatrix.needsUpdate = true;
      portcullisGrate.add(grateBarInst);

      // Warm-Gold Flowing Molten Portal Curtain (shown when room cleared / portcullis lifted!)
      portalCore.name = 'ch2_molten_portal_curtain';
      portalCore.position.set(0, 1.60, -0.04);
      portcullisCurtainMatA = new THREE.MeshBasicMaterial({
        map: getSoftVfxTexture(THREE, 'vfx_trail_grad', tracker),
        color: 0xffa726,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      portcullisCurtainMatB = new THREE.MeshBasicMaterial({
        map: brGlowTex,
        color: 0xffe49c,
        transparent: true,
        opacity: 0.84,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      var curtainOuter = new THREE.Mesh(new THREE.PlaneGeometry(2.34, 3.14), portcullisCurtainMatA);
      var curtainInner = new THREE.Mesh(new THREE.PlaneGeometry(1.96, 2.86), portcullisCurtainMatB);
      curtainInner.position.z = 0.03;
      var floorSpill = new THREE.Mesh(new THREE.PlaneGeometry(2.85, 2.10), portcullisCurtainMatB);
      floorSpill.rotation.x = -Math.PI * 0.5;
      floorSpill.position.set(0, -1.55, 0.92);
      portalCore.add(curtainOuter, curtainInner, floorSpill);
      portalCore.visible = false;

      portalGroup.add(pgSteelFrameInst, gearRim, gearTeethInst, brPedInst, brCoalInst, brHaloInst, portcullisGrate, portalCore);
    } else {
      // Chapter 1 (Mist Ruins) — Ancient Mossy Stone Archway (also default fallback / Ch3 expansion slot)
      archL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 3.3, 0.52), stoneMat);
      archL.position.set(-1.38, 1.65, 0); archL.castShadow = true; archL.receiveShadow = true;
      archR = new THREE.Mesh(new THREE.BoxGeometry(0.48, 3.3, 0.52), stoneMat);
      archR.position.set(1.38, 1.65, 0); archR.castShadow = true; archR.receiveShadow = true;
      var lintel = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.48, 0.58), stoneMat);
      lintel.position.set(0, 3.25, 0); lintel.castShadow = true; lintel.receiveShadow = true;
      portalCore.position.set(0, 1.55, 0);
      var pDisc = new THREE.Mesh(
        new THREE.CircleGeometry(1.12, 24),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78, side: THREE.DoubleSide })
      );
      pRingOuter = new THREE.Mesh(
        new THREE.RingGeometry(1.02, 1.24, 20),
        new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.94, side: THREE.DoubleSide })
      );
      portalCore.add(pDisc, pRingOuter);
      portalCore.visible = false;
      portalGroup.add(archL, archR, lintel, portalCore);
    }

    envGroup.add(portalGroup);
    if (chapterIndex === 1 || chapterIndex === 2) {
      var pxGate = chapterIndex === 2 ? 2.15 : 1.48;
      obstacles.push({
        id: 'portal_arch_L', shape: 'box', cover: 'tall',
        minX: -pxGate - 0.36, maxX: -pxGate + 0.36, minY: 0, maxY: 3.65, minZ: -10.58, maxZ: -9.82,
        cx: -pxGate, cz: -10.2, halfX: 0.36, halfZ: 0.38
      });
      obstacles.push({
        id: 'portal_arch_R', shape: 'box', cover: 'tall',
        minX: pxGate - 0.36, maxX: pxGate + 0.36, minY: 0, maxY: 3.65, minZ: -10.58, maxZ: -9.82,
        cx: pxGate, cz: -10.2, halfX: 0.36, halfZ: 0.38
      });
    } else {
      registerBoxObstacle(THREE, envGroup, obstacles, archL, 'portal_arch_L', 'tall', 0);
      registerBoxObstacle(THREE, envGroup, obstacles, archR, 'portal_arch_R', 'tall', 0);
    }

    // Phase 4A.4 Batched Contact AO for Chapter 1 static ruins, trees, campfires, wagons, monoliths & portal pillars (1 InstancedMesh DrawCall!)
    if (!isCh2 && !isCh3 && obstacles.length > 0) {
      var ch1AoGeo = new THREE.PlaneGeometry(2.0, 2.0);
      ch1AoGeo.rotateX(-Math.PI * 0.5);
      var ch1AoMat = new THREE.MeshBasicMaterial({
        map: getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker),
        color: 0x040708,
        transparent: true,
        opacity: 0.52,
        depthWrite: false
      });
      var imCh1Ao = new THREE.InstancedMesh(ch1AoGeo, ch1AoMat, obstacles.length);
      var ch1AoDummy = new THREE.Object3D();
      for (var c1i = 0; c1i < obstacles.length; c1i++) {
        var o1 = obstacles[c1i];
        var r1 = o1.r ? (o1.r * 1.65) : (Math.max(o1.halfX || 0.7, o1.halfZ || 0.7) * 2.10);
        var clR1 = Math.min(3.2, Math.max(1.05, r1));
        ch1AoDummy.position.set(o1.cx, 0.017, o1.cz);
        ch1AoDummy.rotation.set(0, 0, 0);
        ch1AoDummy.scale.set(clR1, 1, clR1);
        ch1AoDummy.updateMatrix();
        imCh1Ao.setMatrixAt(c1i, ch1AoDummy.matrix);
      }
      imCh1Ao.instanceMatrix.needsUpdate = true;
      envGroup.add(imCh1Ao);
    }

    if (!envGroup.userData.sceneFeatureTags) {
      envGroup.userData.sceneFeatureTags = { floorTexKey: cfg.floorTex };
    }
    envGroup.userData.sceneFeatureTags.portalType = portalType;
    envGroup.userData.sceneFeatureTags.hasSoftDirShadow = true;
    envGroup.userData.sceneFeatureTags.hasContactAO = true;

    scene.add(envGroup);
    if (tracker) tracker.track(envGroup);

    var clock = 0;
    function applyPortcullisPose() {
      if (!portcullisGrate) return;
      var lift = NS.utils.clamp(portalGateLift, 0, 1);
      if (chapterIndex === 2) {
        // Void Stargate barrier smoothly shrinks & vanishes as lift -> 1!
        var scBar = Math.max(0.01, 1.0 - lift);
        portcullisGrate.scale.set(scBar, scBar, 1);
        portcullisGrate.visible = lift < 0.96;
      } else {
        // Retract smoothly up into heavy forged-iron lintel hood (y=3.20) so bottom bar peeks neatly beneath header!
        portcullisGrate.position.y = lift * 2.94;
        portcullisGrate.scale.y = Math.max(0.08, 1.0 - lift * 0.92);
      }
    }
    function setPortalOpen(open, instant) {
      portalIsOpen = !!open;
      portalCore.visible = portalIsOpen;
      if (instant) {
        portalGateLift = portalIsOpen ? 1.0 : 0.0;
        applyPortcullisPose();
      }
    }
    function getPortalState() {
      return {
        portalType: portalType,
        isOpen: portalIsOpen,
        gateLift: Number(portalGateLift.toFixed(3)),
        curtainVisible: !!portalCore.visible
      };
    }
    function setAmbushState(isAmbush) {
      if (ambushReactive) ambushReactive.apply(!!isAmbush);
      if (isAmbush && interactRingGroup) interactRingGroup.visible = false;
    }
    function setInteractRingVisible(vis) {
      if (interactRingGroup) interactRingGroup.visible = !!vis;
    }
    var eventResolvedVisual = false;
    function setEventResolved(resolved) {
      eventResolvedVisual = !!resolved;
      if (interactRingGroup && eventResolvedVisual) interactRingGroup.visible = false;
      if (eventResolvedVisual && envGroup) {
        envGroup.traverse(function (o) {
          if (o && o.isMesh && o.material && o.material.emissiveIntensity !== undefined && o.material.emissiveIntensity > 0.35) {
            if (o.name && (o.name.indexOf('monolith') !== -1 || o.name.indexOf('altar') !== -1 || o.name.indexOf('mirror') !== -1 || o.name.indexOf('rune') !== -1 || o.name.indexOf('crystal') !== -1)) {
              o.material.emissiveIntensity = 0.12;
            }
          }
        });
      }
    }
    function setProximityActive(active) {
      proximityTarget = active ? 1 : 0;
    }
    function getProximityResponse() {
      return Number(proximityResponse.toFixed(3));
    }
    function getInteractRingMeta() {
      return interactRingMeta ? Object.assign({}, interactRingMeta) : null;
    }

    function update(dt) {
      clock += dt;
      var proxLerp = Math.min(1, (dt || 0.016) * 6.5);
      proximityResponse += (proximityTarget - proximityResponse) * proxLerp;
      if (portcullisGrate) {
        var targetLift = portalIsOpen ? 1.0 : 0.0;
        if (Math.abs(portalGateLift - targetLift) > 0.002) {
          var liftStep = Math.min(Math.abs(targetLift - portalGateLift), (dt || 0.016) * 2.2);
          portalGateLift += (targetLift > portalGateLift ? liftStep : -liftStep);
          applyPortcullisPose();
        }
        if (portalCore.visible) {
          if (portcullisCurtainMatA) portcullisCurtainMatA.opacity = 0.66 + Math.sin(clock * 4.5) * 0.14;
          if (portcullisCurtainMatB) portcullisCurtainMatB.opacity = 0.74 + Math.cos(clock * 6.0) * 0.14;
          if (stargateRuneRing) {
            stargateRuneRing.rotation.z = clock * 1.15;
            portalCore.rotation.z = -clock * 0.65;
          }
        } else if (stargateRuneRing) {
          stargateRuneRing.rotation.z = clock * 0.18;
        }
        for (var bgi = 0; bgi < portcullisBrazierGlows.length; bgi++) {
          portcullisBrazierGlows[bgi].opacity = 0.60 + Math.sin(clock * 7.5 + bgi * 1.9) * 0.16;
        }
      } else if (portalCore.visible && pRingOuter) {
        pRingOuter.rotation.z = clock * 2.8;
        var sc = 0.94 + Math.sin(clock * 6) * 0.07;
        portalCore.scale.set(sc, sc, 1);
      }
      if (poolBubbleInst && poolBubbles.length > 0) {
        for (var bi = 0; bi < poolBubbles.length; bi++) {
          var b = poolBubbles[bi];
          var prog = (clock * 0.9 + b.phase) % 1.0;
          var bs = Math.sin(prog * Math.PI) * 1.15;
          moteDummy.position.set(b.x, 0.04 + prog * 0.34, b.z);
          moteDummy.rotation.set(0, 0, 0);
          moteDummy.scale.set(bs, bs, bs);
          moteDummy.updateMatrix();
          poolBubbleInst.setMatrixAt(bi, moteDummy.matrix);
        }
        poolBubbleInst.instanceMatrix.needsUpdate = true;
      }
      for (var mi = 0; mi < motes.length; mi++) {
        var m = motes[mi];
        var msc = m.scale || 1;
        moteDummy.position.set(m.x, m.baseY + Math.sin(clock * 1.6 + m.phase) * 0.35, m.z);
        moteDummy.rotation.set(0, clock * 2.2 + m.phase, 0);
        moteDummy.scale.set(msc, msc, msc);
        moteDummy.updateMatrix();
        moteInst.setMatrixAt(mi, moteDummy.matrix);
      }
      if (motes.length > 0) moteInst.instanceMatrix.needsUpdate = true;
      for (var ui = 0; ui < variantUpdaters.length; ui++) {
        variantUpdaters[ui](clock, dt, proximityResponse);
      }
    }

    function dispose() {
      if (tracker) tracker.release(envGroup);
      else { scene.remove(envGroup); disposeObject3D(envGroup); }
    }

    function setTrapTurretAim(idx, targetYaw, chargeLevel, leanPitch) {
      var tt = trapTurrets[idx];
      if (!tt || !tt.head) return false;
      tt.targetYaw = targetYaw || 0;
      var diff = Math.atan2(Math.sin(tt.targetYaw - tt.curYaw), Math.cos(tt.targetYaw - tt.curYaw));
      tt.curYaw += diff * 0.32;
      var deltaFromInit = Math.abs(Math.atan2(Math.sin(tt.curYaw - tt.initYaw), Math.cos(tt.curYaw - tt.initYaw)));
      if (deltaFromInit > tt.maxYawDelta) tt.maxYawDelta = deltaFromInit;
      tt.head.rotation.y = tt.curYaw;
      if (leanPitch !== undefined) tt.head.rotation.x = leanPitch;
      if (tt.orbitR) {
        tt.head.position.x = Math.sin(tt.curYaw) * tt.orbitR;
        tt.head.position.z = Math.cos(tt.curYaw) * tt.orbitR;
      }
      tt.charge = NS.utils.clamp(chargeLevel || 0, 0, 1);
      if (tt.coreMat) tt.coreMat.emissiveIntensity = 1.45 + tt.charge * 1.45;
      if (tt.ringA) tt.ringA.rotation.z += 0.04 + tt.charge * 0.14;
      if (tt.ringB) tt.ringB.rotation.x += 0.03 + tt.charge * 0.12;
      return true;
    }

    function getTrapTurretStates() {
      return trapTurrets.map(function (tt) {
        return { kind: tt.kind, yaw: tt.curYaw, curYaw: tt.curYaw, targetYaw: tt.targetYaw, maxYawDelta: tt.maxYawDelta, charge: tt.charge };
      });
    }

    function setCorePedestalActive(idx, active) {
      var ped = corePedestals[idx];
      if (!ped) return false;
      ped.active = !!active;
      if (ped.grp) ped.grp.scale.set(1, ped.active ? 1.0 : 0.16, 1);
      if (ped.glowMat) ped.glowMat.opacity = ped.active ? (ped.activeOpacity || 0.56) : (ped.idleOpacity || 0.08);
      return true;
    }

    var finalFeatureTags = envGroup.userData.sceneFeatureTags || { floorTexKey: cfg.floorTex };
    if (envGroup.userData.has3TierFacetedPines) finalFeatureTags.has3TierFacetedPines = true;
    if (envGroup.userData.hasBrokenRuinedPillars) finalFeatureTags.hasBrokenRuinedPillars = true;
    envGroup.userData.sceneFeatureTags = finalFeatureTags;

    return {
      group: envGroup,
      sceneVariant: variant,
      sceneName: meta.name,
      floorTexKey: cfg.floorTex,
      sceneFeatureTags: finalFeatureTags,
      hazards: hazards,
      lavaVentSlots: lavaVentSlots,
      obstacles: obstacles,
      interactTarget: interactTarget,
      portalPos: { x: 0, z: -10.2 },
      setPortalOpen: setPortalOpen,
      getPortalState: getPortalState,
      setAmbushState: setAmbushState,
      setInteractRingVisible: setInteractRingVisible,
      setEventResolved: setEventResolved,
      setProximityActive: setProximityActive,
      getProximityResponse: getProximityResponse,
      getInteractRingMeta: getInteractRingMeta,
      setCorePedestalActive: setCorePedestalActive,
      setTrapTurretAim: setTrapTurretAim,
      getTrapTurretStates: getTrapTurretStates,
      isAmbushVisualActive: function () { return !!(ambushReactive && ambushReactive.active); },
      update: update,
      dispose: dispose
    };
  }

  NS.engine.createCharacterRig = createCharacterRig;
  NS.engine.rig = {
    VFX_TEX_NAMES: VFX_TEX_NAMES,
    getSoftVfxTexture: getSoftVfxTexture,
    createSoftBillboardSprite: createSoftBillboardSprite,
    createCharacterRig: createCharacterRig,
    ensureForgeEnvMap: ensureForgeEnvMap,
    ensureVoidEnvMap: ensureVoidEnvMap,
    getTargetAnisotropy: getTargetAnisotropy,
    getTargetShadowMapSize: getTargetShadowMapSize,
    getTargetProceduralTexSize: getTargetProceduralTexSize,
    applyGraphicsQualityToScene: applyGraphicsQualityToScene,
    applyChapterEnvironment: applyChapterEnvironment,
    registerGlbLoader: registerGlbLoader,
    createDisposableTracker: createDisposableTracker,
    createTrainingDummyRig: createTrainingDummyRig,
    createEnemyRig: createEnemyRig,
    createLavaVentVisual: createLavaVentVisual,
    createTelegraphMesh: createTelegraphMesh,
    createGroundRelicMesh: createGroundRelicMesh,
    createCampfireLobbyScene: createCampfireLobbyScene,
    createChapterRoomScene: createChapterRoomScene,
    disposeObject3D: disposeObject3D
  };
})();
