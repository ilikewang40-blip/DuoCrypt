(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-rig.js');
  }

  var _customGlbLoader = null;

  function registerGlbLoader(loaderFn) {
    _customGlbLoader = typeof loaderFn === 'function' ? loaderFn : null;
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

    function track(obj3d) {
      if (obj3d && trackedObjects.indexOf(obj3d) === -1) trackedObjects.push(obj3d);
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
        if (trackedMats[m] && typeof trackedMats[m].dispose === 'function') trackedMats[m].dispose();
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

  // Phase 2.9b: 8 Distinct Biome 3-Map Linked PBR Procedural Generator (Albedo + BumpMap + RoughnessMap), purely deterministic!
  function getProceduralPBRSet(THREE, kind, tracker) {
    function makeTex(canvas, isColor, repX, repY, clampEdge) {
      var tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.wrapT = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.encoding = isColor ? THREE.sRGBEncoding : THREE.LinearEncoding;
      tex.repeat.set(repX, repY);
      tex.needsUpdate = true;
      return tex;
    }

    function buildSet() {
      var isRadialArena = (kind === 'floor_spirit_altar' || kind === 'floor_treant_sanctum' || kind === 'floor_shadow_path' || kind === 'floor_merchant_camp' || kind === 'floor_shelter_fire' || kind === 'floor_moss_courtyard' || kind === 'floor_ancient_spring');
      var isLargeFloor = isRadialArena || (kind === 'floor_lobby_flagstone' || kind === 'lobby_stone' || kind === 'ruins_moss_stone' || kind === 'ruins_shadow_stone' || kind === 'ruins_altar_stone');
      var size = isLargeFloor ? 512 : 128;

      var colC = document.createElement('canvas'); colC.width = size; colC.height = size;
      var bmpC = document.createElement('canvas'); bmpC.width = size; bmpC.height = size;
      var rghC = document.createElement('canvas'); rghC.width = size; rghC.height = size;

      var cCtx = colC.getContext('2d');
      var bCtx = bmpC.getContext('2d');
      var rCtx = rghC.getContext('2d');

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

      var rep = isRadialArena ? 1.0 : (kind === 'floor_lobby_flagstone' || kind === 'lobby_stone' ? 2.4 : (kind === 'floor_moss_courtyard' || kind === 'ruins_moss_stone' ? 2.6 : (kind === 'floor_ancient_spring' ? 2.2 : 2.0)));
      return {
        map: makeTex(colC, true, rep, rep, isRadialArena),
        bumpMap: makeTex(bmpC, false, rep, rep, isRadialArena),
        roughnessMap: makeTex(rghC, false, rep, rep, isRadialArena)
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
      var isDecal = (kind === 'vfx_lava_crack' || kind === 'vfx_star_decal' || kind === 'vfx_vortex_nebula');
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

  // Sculpted tactical heavy repeating crossbow (layered metal prod limbs, sight rail, geared ammo drum)
  function createCrossbowGroup(THREE, woodMat, darkMetalMat, metalMat, accentMat, scale) {
    var sc = scale || 1.06;
    var xbow = new THREE.Group();
    var stock = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.12, 0.88), woodMat);
    stock.position.set(0, 0, 0.24);
    var cheekRest = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.24), darkMetalMat);
    cheekRest.position.set(0, 0.04, -0.06);
    var foreGrip = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.15, 0.18), darkMetalMat);
    foreGrip.position.set(0, -0.09, 0.44);
    var rail = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.045, 0.68), metalMat);
    rail.position.set(0, 0.075, 0.36);
    var sightFront = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, 0.04), accentMat);
    sightFront.position.set(0, 0.12, 0.62);
    var sightRear = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.04), darkMetalMat);
    sightRear.position.set(0, 0.11, 0.08);
    var loadedBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.56, 5), accentMat);
    loadedBolt.rotation.x = Math.PI * 0.5;
    loadedBolt.position.set(0, 0.105, 0.46);
    // Layered twin metal prod limbs strictly along +-X
    var prodMain = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.055, 0.085), darkMetalMat);
    prodMain.position.set(0, 0.025, 0.58);
    var prodSub = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.04, 0.06), metalMat);
    prodSub.position.set(0, 0.055, 0.54);
    var limbTipL = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), accentMat);
    limbTipL.position.set(0.47, 0.025, 0.55);
    var limbTipR = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), accentMat);
    limbTipR.position.set(-0.47, 0.025, 0.55);
    var prodStr = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.90, 4), new THREE.MeshBasicMaterial({ color: 0xe2e8f0 }));
    prodStr.rotation.z = Math.PI * 0.5;
    prodStr.position.set(0, 0.035, 0.42);
    // Geared cylindrical magazine drum cleanly centered atop stock
    var drum = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.17, 10), accentMat);
    drum.rotation.z = Math.PI * 0.5;
    drum.position.set(0, 0.15, 0.22);
    var drumCap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.20, 8), darkMetalMat);
    drumCap.rotation.z = Math.PI * 0.5;
    drumCap.position.set(0, 0.15, 0.22);
    xbow.add(stock, cheekRest, foreGrip, rail, sightFront, sightRear, loadedBolt, prodMain, prodSub, limbTipL, limbTipR, prodStr, drum, drumCap);
    xbow.scale.set(sc, sc, sc);
    var markers = createAlignMarkers(THREE, xbow, 0, 0.06, -0.16, 0, 0.06, 0.72);
    xbow.userData.alignBase = markers.base;
    xbow.userData.alignTip = markers.tip;
    return xbow;
  }

  // Sculpted 6-weapon builder with layered figurine PBR materials & world-axis alignment markers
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

    var metalMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.72, roughness: 0.28 });
    var darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x374151, metalness: 0.65, roughness: 0.36 });
    var woodMat = new THREE.MeshStandardMaterial({ color: 0x7c4d2b, roughness: 0.80, metalness: 0.06 });
    var wrapMat = new THREE.MeshStandardMaterial({ color: 0x4b2e1b, roughness: 0.86, metalness: 0.04 });
    var accentMat = new THREE.MeshStandardMaterial({
      color: accentColorHex || 0xf5c542,
      emissive: accentColorHex || 0xf5c542,
      emissiveIntensity: 0.42,
      metalness: 0.68,
      roughness: 0.28
    });

    if (weaponId === 'melee_shield') {
      // Sculpted Knight Longsword with winged crossguard & glowing fuller blood-groove
      var sword = new THREE.Group();
      var pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), accentMat);
      pommel.position.y = -0.15;
      var grip = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.038, 0.26, 6), wrapMat);
      var guardBar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.075, 0.09), accentMat);
      guardBar.position.y = 0.14;
      var wingL = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 4), accentMat);
      wingL.position.set(0.20, 0.17, 0);
      wingL.rotation.z = -1.1;
      var wingR = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 4), accentMat);
      wingR.position.set(-0.20, 0.17, 0);
      wingR.rotation.z = 1.1;
      var blade = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.90, 0.042), metalMat);
      blade.position.y = 0.61;
      var fuller = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.72, 0.052), accentMat);
      fuller.position.y = 0.58;
      var tip = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.20, 4), metalMat);
      tip.position.y = 1.16;
      tip.rotation.y = Math.PI * 0.25;
      sword.add(pommel, grip, guardBar, wingL, wingR, blade, fuller, tip);
      sword.rotation.x = Math.PI * 0.48;
      sword.position.set(0, -0.02, 0.14);
      var swMarkers = createAlignMarkers(THREE, sword, 0, 0, 0, 0, 1.16, 0);
      slots.weaponRightSlot.add(sword);
      parts.alignBase = swMarkers.base;
      parts.alignTip = swMarkers.tip;

      // Sculpted Gold-Trimmed Kite/Tower Shield with 3D bevel face & raised cross holy emblem
      // Local +Z = shield front face! Mounted cleanly on shieldSlot (on forearmL) so ZERO shoulder clip!
      var shieldGlowMat = new THREE.MeshStandardMaterial({
        color: accentColorHex || 0xf5c542,
        emissive: accentColorHex || 0xf5c542,
        emissiveIntensity: 0.40,
        metalness: 0.70,
        roughness: 0.28
      });
      var shield = new THREE.Group();
      var shieldPlate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.62, 0.075), darkMetalMat);
      var shieldTrimTop = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.075, 0.095), shieldGlowMat);
      shieldTrimTop.position.y = 0.30;
      var shieldTrimL = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.62, 0.095), shieldGlowMat);
      shieldTrimL.position.x = 0.24;
      var shieldTrimR = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.62, 0.095), shieldGlowMat);
      shieldTrimR.position.x = -0.24;
      var shieldLowerTip = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.24, 4), shieldGlowMat);
      shieldLowerTip.rotation.x = Math.PI;
      shieldLowerTip.rotation.y = Math.PI * 0.25;
      shieldLowerTip.scale.set(1.0, 1.0, 0.24);
      shieldLowerTip.position.y = -0.36;
      var bevelFace = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.48, 0.04), metalMat);
      bevelFace.position.z = 0.04;
      var crossV = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.44, 0.05), shieldGlowMat);
      crossV.position.z = 0.065;
      var crossH = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.085, 0.05), shieldGlowMat);
      crossH.position.set(0, 0.06, 0.065);
      var bossGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), shieldGlowMat);
      bossGem.position.set(0, 0.06, 0.095);
      shield.add(shieldPlate, shieldTrimTop, shieldTrimL, shieldTrimR, shieldLowerTip, bevelFace, crossV, crossH, bossGem);

      var shNorm = createAlignMarkers(THREE, shield, 0, 0, 0, 0, 0, 1);
      slots.shieldSlot.add(shield);
      parts.shieldMat = shieldGlowMat;
      parts.shieldGroup = shield;
      parts.shieldNormalBase = shNorm.base;
      parts.shieldNormalTip = shNorm.tip;
    } else if (weaponId === 'melee_greatsword') {
      // Sculpted Wide Runic Fuller Greatsword + Metallic Wing Crossguard + Counterweight Pommel
      var gsCoreMat = new THREE.MeshStandardMaterial({
        color: accentColorHex || 0xff6d3b,
        emissive: accentColorHex || 0xff6d3b,
        emissiveIntensity: 0.48,
        metalness: 0.55,
        roughness: 0.28
      });
      var gs = new THREE.Group();
      var gsPommel = new THREE.Mesh(new THREE.DodecahedronGeometry(0.095, 0), accentMat);
      gsPommel.position.y = -0.40;
      var gsGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.68, 8), wrapMat);
      gsGrip.position.y = -0.04;
      var gsGuard = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.14), darkMetalMat);
      gsGuard.position.y = 0.30;
      var gsWingL = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.24, 4), accentMat);
      gsWingL.position.set(0.36, 0.36, 0);
      gsWingL.rotation.z = -0.95;
      var gsWingR = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.24, 4), accentMat);
      gsWingR.position.set(-0.36, 0.36, 0);
      gsWingR.rotation.z = 0.95;
      var gsBlade = new THREE.Mesh(new THREE.BoxGeometry(0.30, 1.54, 0.062), metalMat);
      gsBlade.position.y = 1.12;
      var gsFuller = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.32, 0.082), gsCoreMat);
      gsFuller.position.y = 1.08;
      var gsNotchL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.07), darkMetalMat);
      gsNotchL.position.set(0.15, 0.55, 0);
      var gsNotchR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.07), darkMetalMat);
      gsNotchR.position.set(-0.15, 0.55, 0);
      var gsTip = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.36, 4), metalMat);
      gsTip.position.y = 2.04;
      gsTip.rotation.y = Math.PI * 0.25;
      gs.add(gsPommel, gsGrip, gsGuard, gsWingL, gsWingR, gsBlade, gsFuller, gsNotchL, gsNotchR, gsTip);
      gs.rotation.set(Math.PI * 0.5, 0, 0);
      gs.position.set(0, 0, 0.14);
      var gsMarkers = createAlignMarkers(THREE, gs, 0, 0, 0, 0, 2.05, 0);
      slots.twoHandSlot.add(gs);
      parts.gsCoreMat = gsCoreMat;
      parts.alignBase = gsMarkers.base;
      parts.alignTip = gsMarkers.tip;
    } else if (weaponId === 'melee_dualblade') {
      // Sculpted Twin Curved Sabers with Ring Guards + Glowing Energy Edge
      var edgeMat = new THREE.MeshBasicMaterial({ color: accentColorHex || 0x38d9ff });
      for (var side = 0; side < 2; side++) {
        var dagger = new THREE.Group();
        var dGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.034, 0.24, 6), wrapMat);
        var dRing = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.018, 6, 10), accentMat);
        dRing.position.set(0, 0.10, 0.04);
        var dBladeLow = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.44, 0.036), metalMat);
        dBladeLow.position.set(0, 0.34, 0);
        var dBladeHigh = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.42, 0.034), metalMat);
        dBladeHigh.position.set(0.035, 0.72, 0);
        dBladeHigh.rotation.z = -0.18;
        var dGlowLow = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.42, 0.045), edgeMat);
        dGlowLow.position.set(0.042, 0.34, 0);
        var dGlowHigh = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.40, 0.045), edgeMat);
        dGlowHigh.position.set(0.072, 0.72, 0);
        dGlowHigh.rotation.z = -0.18;
        var dTip = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.18, 4), edgeMat);
        dTip.position.set(0.085, 0.98, 0);
        dTip.rotation.z = -0.24;
        dagger.add(dGrip, dRing, dBladeLow, dBladeHigh, dGlowLow, dGlowHigh, dTip);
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
      // Multi-curve Recurve Wood-Gold Laminated Longbow mounted in rangedMount (strictly vertical +Z, ZERO chest clip!)
      var bow = new THREE.Group();
      var arcWrap = new THREE.Group();
      var arcWood = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.036, 6, 18, Math.PI * 0.44), woodMat);
      arcWood.rotation.z = -Math.PI * 0.22;
      var arcGold = new THREE.Mesh(new THREE.TorusGeometry(0.885, 0.018, 5, 16, Math.PI * 0.36), accentMat);
      arcGold.rotation.z = -Math.PI * 0.18;
      arcWrap.add(arcWood, arcGold);
      arcWrap.rotation.y = -Math.PI * 0.5;
      arcWrap.position.z = -0.86; // grip at (0,0,0), tips at (0, +-0.548, -0.197)

      var gripWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.22, 8), wrapMat);
      var tipTop = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.14, 5), accentMat);
      tipTop.position.set(0, 0.57, -0.18);
      tipTop.rotation.x = 0.55;
      var tipBot = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.14, 5), accentMat);
      tipBot.position.set(0, -0.57, -0.18);
      tipBot.rotation.x = Math.PI - 0.55;

      var strMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
      var strTop = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.55, 4), strMat);
      strTop.position.set(0, 0.275, -0.19);
      var strBot = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.55, 4), strMat);
      strBot.position.set(0, -0.275, -0.19);

      var nockedArrow = new THREE.Group();
      var aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.94, 5), woodMat);
      aShaft.rotation.x = Math.PI * 0.5;
      aShaft.position.z = 0.47;
      var aHead = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.17, 4), metalMat);
      aHead.rotation.x = Math.PI * 0.5;
      aHead.position.z = 0.98;
      var aFletchH = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.016, 0.15), accentMat);
      aFletchH.position.z = 0.08;
      var aFletchV = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.11, 0.15), accentMat);
      aFletchV.position.z = 0.08;
      nockedArrow.add(aShaft, aHead, aFletchH, aFletchV);
      nockedArrow.position.set(0, 0, -0.19);
      nockedArrow.visible = false;

      var nockMarker = new THREE.Object3D();
      nockMarker.position.set(0, 0, -0.19);
      var bowGripMarker = new THREE.Object3D();
      bowGripMarker.position.set(0, 0, 0);
      var lbMarkers = createAlignMarkers(THREE, bow, 0, 0, -0.19, 0, 0, 0.85);

      bow.add(arcWrap, gripWrap, tipTop, tipBot, strTop, strBot, nockedArrow, nockMarker, bowGripMarker);
      // Positioned cleanly in front of torso (pelvis z = +0.68 -> full-draw nock z >= +0.25 >> torso front +0.14!)
      bow.position.set(0.02, 0.06, 0.68);
      slots.rangedMount.add(bow);

      // Detailed physical quiver with arrow fletchings on back
      var quiverGrp = new THREE.Group();
      var quiver = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.072, 0.54, 8), wrapMat);
      var qRim = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.018, 6, 10), accentMat);
      qRim.rotation.x = Math.PI * 0.5;
      qRim.position.y = 0.26;
      quiverGrp.add(quiver, qRim);
      for (var qa = -1; qa <= 1; qa++) {
        var qArr = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.14, 0.015), accentMat);
        qArr.position.set(qa * 0.035, 0.34, 0);
        quiverGrp.add(qArr);
      }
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

      var ammoPack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.18), darkMetalMat);
      ammoPack.position.set(0, 0.06, -0.22);
      var gear = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.026, 6, 10), accentMat);
      gear.position.set(0, 0.06, -0.33);
      slots.backSlot.add(ammoPack, gear);

      parts.mainCrossbow = mainXbow;
      parts.offhandCrossbow = offXbow;
      parts.alignBase = mainXbow.userData.alignBase;
      parts.alignTip = mainXbow.userData.alignTip;
      parts.offAlignBase = offXbow.userData.alignBase;
      parts.offAlignTip = offXbow.userData.alignTip;
    } else if (weaponId === 'ranged_magicbow') {
      // Sculpted Crystal-Metal Magic Bow + 2 pairs of floating glowing crystal wings + Energy Arrow + tiny fingertip spark!
      var magicGlowMat = new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.94 });
      var magicCoreMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.98 });
      var mbow = new THREE.Group();

      var gripCore = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.24, 6), darkMetalMat);
      var focusCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), magicGlowMat);
      focusCrystal.position.set(0, 0, 0.09);
      var limbTop = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.60, 5), accentMat);
      limbTop.position.set(0, 0.30, -0.09);
      limbTop.rotation.x = -0.32;
      var limbBot = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.60, 5), accentMat);
      limbBot.position.set(0, -0.30, -0.09);
      limbBot.rotation.x = Math.PI + 0.32;
      var mTipTop = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), magicCoreMat);
      mTipTop.position.set(0, 0.56, -0.19);
      var mTipBot = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), magicCoreMat);
      mTipBot.position.set(0, -0.56, -0.19);

      // Two pairs of gently floating luminous crystal wings flanking upper & lower bow limbs
      var wingOffsets = [
        { x: 0.14, y: 0.36, z: -0.05, rz: -0.45 },
        { x: -0.14, y: 0.36, z: -0.05, rz: 0.45 },
        { x: 0.14, y: -0.36, z: -0.05, rz: 0.45 },
        { x: -0.14, y: -0.36, z: -0.05, rz: -0.45 }
      ];
      for (var wi = 0; wi < wingOffsets.length; wi++) {
        var wo = wingOffsets[wi];
        var wing = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), magicGlowMat);
        wing.scale.set(0.45, 1.85, 0.65);
        wing.position.set(wo.x, wo.y, wo.z);
        wing.rotation.z = wo.rz;
        wing.userData = { baseY: wo.y, phase: wi * 1.57 };
        mbow.add(wing);
        parts.magicWings.push(wing);
      }

      var mStrTop = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 5), magicGlowMat);
      mStrTop.position.set(0, 0.28, -0.19);
      var mStrBot = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 5), magicGlowMat);
      mStrBot.position.set(0, -0.28, -0.19);

      var mArrow = createEnergyArrowMeshGroup(THREE, magicGlowMat, magicCoreMat, 1.0);
      mArrow.position.set(0, 0, -0.19);
      mArrow.visible = false;

      var drawSpark = new THREE.Group();
      var spCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.04, 0), magicCoreMat);
      var spRayX = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.016, 0.016), magicGlowMat);
      var spRayY = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.13, 0.016), magicGlowMat);
      drawSpark.add(spCore, spRayX, spRayY);
      drawSpark.position.set(0, 0, -0.19);
      drawSpark.visible = false;

      var mNockMarker = new THREE.Object3D();
      mNockMarker.position.set(0, 0, -0.19);
      var mGripMarker = new THREE.Object3D();
      mGripMarker.position.set(0, 0, 0);
      var mbMarkers = createAlignMarkers(THREE, mbow, 0, 0, -0.19, 0, 0, 0.88);

      mbow.add(gripCore, focusCrystal, limbTop, limbBot, mTipTop, mTipBot, mStrTop, mStrBot, mArrow, drawSpark, mNockMarker, mGripMarker);
      mbow.position.set(0.02, 0.06, 0.68);
      slots.rangedMount.add(mbow);

      var halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.022, 6, 18), magicGlowMat);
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

    var shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.58, 22),
      new THREE.MeshBasicMaterial({ color: 0x05070c, transparent: true, opacity: 0.42, depthWrite: false })
    );
    shadowDisc.rotation.x = -Math.PI * 0.5;
    shadowDisc.position.y = 0.02;
    root.add(shadowDisc);

    // Sculpted layered torso (core cloth + metallic breastplate + collar + belt clasp)
    var chestMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.50, 0.25), outfitMat);
    chestMesh.position.y = 0.27;
    chestMesh.castShadow = true;
    torso.add(chestMesh);

    var breastPlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.30, 0.28), armorMat);
    breastPlate.position.set(0, 0.34, 0.01);
    breastPlate.castShadow = true;
    torso.add(breastPlate);

    var collarTrim = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.23, 0.09, 8), trimMat);
    collarTrim.position.y = 0.51;
    torso.add(collarTrim);

    var beltMesh = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.11, 0.28), darkMat);
    beltMesh.position.y = 0.06;
    torso.add(beltMesh);

    var beltBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.10, 0.06), trimMat);
    beltBuckle.position.set(0, 0.06, 0.15);
    torso.add(beltBuckle);

    // Sculpted Dual-Tier Shoulder Pauldrons (mounted cleanly on torso shoulders for crisp clearance checking!)
    function createPauldron(sideSign) {
      var pg = new THREE.Group();
      var base = new THREE.Mesh(new THREE.SphereGeometry(0.145, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.6), armorMat);
      base.scale.set(1.05, 0.82, 1.05);
      var rim = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.024, 5, 10), trimMat);
      rim.rotation.x = Math.PI * 0.5;
      rim.position.y = 0.01;
      pg.add(base, rim);
      pg.position.set(sideSign * 0.32, 0.48, 0);
      pg.rotation.z = -sideSign * 0.22;
      return pg;
    }
    var pauldronL = createPauldron(1);
    var pauldronR = createPauldron(-1);
    torso.add(pauldronL, pauldronR);

    // Dual-segment flowing cape with Phase 3A dedicated cape & glowing emissive rune trim materials!
    var capeMat = new THREE.MeshStandardMaterial({ color: currentColors.outfitColor, roughness: 0.72, metalness: 0.14 });
    var capeTrimMat = new THREE.MeshStandardMaterial({ color: 0xf5c542, roughness: 0.30, metalness: 0.74, emissive: 0x000000, emissiveIntensity: 0 });
    var capeUpper = new THREE.Group();
    capeUpper.position.set(0, 0.46, -0.15);
    var capeTopMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 0.05), capeMat);
    capeTopMesh.position.y = -0.17;
    var capeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.06), capeTrimMat);
    capeTrim.position.y = -0.02;
    capeUpper.add(capeTopMesh, capeTrim);
    var capeLower = new THREE.Group();
    capeLower.position.set(0, -0.34, 0);
    var capeBotMesh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.32, 0.045), capeMat);
    capeBotMesh.position.y = -0.16;
    var capeBotTrim = new THREE.Mesh(new THREE.BoxGeometry(0.53, 0.05, 0.055), capeTrimMat);
    capeBotTrim.position.y = -0.31;
    capeLower.add(capeBotMesh, capeBotTrim);
    capeUpper.add(capeLower);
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

    // Bright dual-tone chibi eyes with specular glint & expressive brows
    var eyeIrisMat = new THREE.MeshBasicMaterial({ color: 0x2563eb });
    var eyePupilMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    var eyeGlintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    var browMat = new THREE.MeshStandardMaterial({ color: currentColors.hairColor, roughness: 0.8 });

    function createEye(sideSign) {
      var eg = new THREE.Group();
      var iris = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.095, 0.025), eyeIrisMat);
      var pupil = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.055, 0.030), eyePupilMat);
      pupil.position.set(0, -0.008, 0.004);
      var glint = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.024, 0.032), eyeGlintMat);
      glint.position.set(0.018 * sideSign, 0.022, 0.006);
      var brow = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.022, 0.025), browMat);
      brow.position.set(0, 0.078, 0.004);
      brow.rotation.z = -sideSign * 0.12;
      eg.add(iris, pupil, glint, brow);
      eg.position.set(sideSign * 0.105, 0.21, 0.245);
      return eg;
    }
    var eyeL = createEye(1);
    var eyeR = createEye(-1);
    head.add(eyeL, eyeR);

    // Layered Hair Cap
    var hairCrown = new THREE.Mesh(new THREE.SphereGeometry(0.285, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
    hairCrown.scale.set(1.06, 0.98, 1.05);
    hairCrown.position.set(0, 0.25, -0.02);
    head.add(hairCrown);

    // Male layered spiky bangs & swept rear spikes
    var maleHairGroup = new THREE.Group();
    for (var mb = -1; mb <= 1; mb++) {
      var spikeF = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.22, 4), hairMat);
      spikeF.position.set(mb * 0.10, 0.36, 0.22);
      spikeF.rotation.set(1.15, mb * 0.22, -mb * 0.28);
      maleHairGroup.add(spikeF);
      var spikeB = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.28, 4), hairMat);
      spikeB.position.set(mb * 0.11, 0.24, -0.26);
      spikeB.rotation.set(-1.1, 0, -mb * 0.22);
      maleHairGroup.add(spikeB);
    }
    head.add(maleHairGroup);

    // Female layered curved bangs + side locks + animated high ponytail
    var femaleHairGroup = new THREE.Group();
    var bangL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.10), hairMat);
    bangL.position.set(0.10, 0.35, 0.22);
    bangL.rotation.z = -0.25;
    var bangR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.10), hairMat);
    bangR.position.set(-0.10, 0.35, 0.22);
    bangR.rotation.z = 0.25;
    var sideLockL = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.30, 0.12), hairMat);
    sideLockL.position.set(0.25, 0.14, 0.08);
    var sideLockR = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.30, 0.12), hairMat);
    sideLockR.position.set(-0.25, 0.14, 0.08);
    var hairBand = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.022, 6, 10), trimMat);
    hairBand.position.set(0, 0.34, -0.26);
    hairBand.rotation.x = 0.6;
    var ponytailPivot = new THREE.Group();
    ponytailPivot.position.set(0, 0.34, -0.28);
    var tailMain = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.48, 7), hairMat);
    tailMain.position.set(0, -0.18, -0.12);
    tailMain.rotation.x = 2.45;
    ponytailPivot.add(tailMain);
    femaleHairGroup.add(bangL, bangR, sideLockL, sideLockR, hairBand, ponytailPivot);
    head.add(femaleHairGroup);

    // TWO-SEGMENT ARTICULATED ARMS: upperArm (L1=0.31) -> elbow -> forearm (L2=0.31) -> hand!
    var ARM_L1 = 0.31;
    var ARM_L2 = 0.31;
    function createTwoSegmentArm(sideSign, namePrefix) {
      var upper = new THREE.Group();
      upper.name = namePrefix;
      upper.position.set(sideSign * 0.33, 0.45, 0);
      var upMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.062, ARM_L1, 7), outfitMat);
      upMesh.position.y = -ARM_L1 * 0.5;
      upMesh.castShadow = true;
      var elbowBall = new THREE.Mesh(new THREE.SphereGeometry(0.068, 7, 6), darkMat);
      elbowBall.position.y = -ARM_L1;
      upper.add(upMesh, elbowBall);

      var elbow = new THREE.Group();
      elbow.name = namePrefix + 'Elbow';
      elbow.position.set(0, -ARM_L1, 0);
      var foreMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.056, ARM_L2 * 0.85, 7), armorMat);
      foreMesh.position.y = -ARM_L2 * 0.44;
      foreMesh.castShadow = true;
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
    root.add(auraRing);

    // Phase 2.11: Sword & Shield E Hexagonal Holy Shield Wall + AdditiveBlending Counter-Rotating Rune Bands + Soft Bloom
    var rigGlowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', null);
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
        breastPlate.scale.set(0.90, 0.94, 0.92);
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
        breastPlate.scale.set(1.04, 1.0, 1.02);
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

      weaponParts = buildWeaponMeshes(THREE, currentWeaponId, slots, accentHex) || {};

      // Phase 3A 3D Weapon Rune Edge Sheen (zero extra geometry -> maintains No-Clip & zero-leak!)
      if (weaponRuneGlow > 0 && skinData && skinData.weaponRuneHex) {
        var runeColorHex = new THREE.Color(skinData.weaponRuneHex).getHex();
        var slotList = [weaponRightSlot, weaponLeftSlot, twoHandSlot, rangedMount, shieldSlot];
        for (var sl = 0; sl < slotList.length; sl++) {
          slotList[sl].traverse(function (child) {
            if (child.isMesh && child.material && child.material.emissive) {
              if (child.material.emissiveIntensity < weaponRuneGlow * 0.45) {
                child.material.emissive.setHex(runeColorHex);
                child.material.emissiveIntensity = weaponRuneGlow * 0.42;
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

    function triggerHitFlash(durationSec) {
      hitFlashTimer = Math.max(hitFlashTimer, durationSec || 0.12);
    }

    function setAura(opacity, scale, hexColor) {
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
        eyeL.scale.set(1.38, 1.25, 1.3);
        eyeR.scale.set(1.38, 1.25, 1.3);
      } else {
        eyeIrisMat.color.setHex(0x2563eb);
        eyePupilMat.color.setHex(0x0f172a);
        eyeL.scale.set(1, 1, 1);
        eyeR.scale.set(1, 1, 1);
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
      capeUpper.rotation.x = 0.16;
      capeLower.rotation.x = 0.12 + Math.sin(animClock * 3.5) * 0.06;
      ponytailPivot.rotation.x = 0.12 + Math.sin(animClock * 3.2) * 0.05;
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
        capeUpper.rotation.x = 0.48 + Math.abs(swing) * 0.16;
        capeLower.rotation.x = 0.32 + Math.sin(runCycle * 1.2) * 0.22;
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
        capeUpper.rotation.x = 0.95;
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
        rescueRingVisible: !!rescueRingGroup.visible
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
      sharedGeo('shadow_' + enemyDef.archetype, function () { return new THREE.CircleGeometry(enemyDef.radius || 0.6, 14); }),
      sharedMat('shadowDisc', function () { return new THREE.MeshBasicMaterial({ color: 0x030508, transparent: true, opacity: 0.52, depthWrite: false }); })
    );
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.02;
    root.add(shadow);

    var bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    var arch = enemyDef.archetype;
    var armL = null;
    var armR = null;
    var pulseMesh = null;
    var height = 1.65;

    if (arch === 'boss') {
      // Ancient Treant Guardian: deep furrowed 3-map PBR oak bark, carved ribcage cradling dazzling Emerald Sacred Heart,
      // glowing moss runes, asymmetrical branching antlers + multi-tier canopy, vine-wrapped granite-bark fists!
      height = 4.35;
      var barkPbr = getProceduralPBRSet(THREE, 'bark_treant', tracker);
      var barkMat = new THREE.MeshStandardMaterial({
        map: barkPbr.map,
        bumpMap: barkPbr.bumpMap,
        bumpScale: 0.09,
        roughnessMap: barkPbr.roughnessMap,
        color: 0x694b34,
        roughness: 0.94,
        metalness: 0.04
      });
      var mossMat = new THREE.MeshStandardMaterial({ color: 0x1d5e37, roughness: 0.90, metalness: 0.03 });
      var runeMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, emissive: 0x22c55e, emissiveIntensity: 1.05, roughness: 0.25 });
      flashMats.push(barkMat, mossMat, runeMat);

      // 6 Thick gnarled splayed roots gripping the sanctum stone
      for (var rt = 0; rt < 6; rt++) {
        var ra = (rt / 6) * Math.PI * 2;
        var rootLeg = new THREE.Mesh(sharedGeo('boss_root', function () { return new THREE.ConeGeometry(0.44, 1.48, 6); }), barkMat);
        rootLeg.position.set(Math.cos(ra) * 0.98, 0.36, Math.sin(ra) * 0.98);
        rootLeg.rotation.z = -Math.cos(ra) * 0.66;
        rootLeg.rotation.x = Math.sin(ra) * 0.66;
        rootLeg.castShadow = true;
        bodyGroup.add(rootLeg);
      }
      var trunk = new THREE.Mesh(sharedGeo('boss_trunk', function () { return new THREE.CylinderGeometry(0.90, 1.28, 2.65, 10); }), barkMat);
      trunk.position.y = 1.38;
      trunk.castShadow = true;

      // Carved wooden ribcage housing the radiant Emerald Sacred Heart
      var core = new THREE.Mesh(sharedGeo('boss_core', function () { return new THREE.OctahedronGeometry(0.54, 0); }), glowMat);
      core.position.set(0, 1.70, 0.80);
      pulseMesh = core;
      var coreHalo = new THREE.Mesh(sharedGeo('boss_core_ring', function () { return new THREE.TorusGeometry(0.66, 0.065, 6, 12); }), runeMat);
      coreHalo.position.set(0, 1.70, 0.72);
      var ribGeo = sharedGeo('boss_rib', function () { return new THREE.BoxGeometry(0.14, 0.92, 0.22); });
      var ribL = new THREE.Mesh(ribGeo, barkMat); ribL.position.set(0.46, 1.70, 0.82); ribL.rotation.z = 0.26;
      var ribR = new THREE.Mesh(ribGeo, barkMat); ribR.position.set(-0.46, 1.70, 0.82); ribR.rotation.z = -0.26;

      // Glowing ancient face ridge + deeply inset eyes + jaw plate
      var brow = new THREE.Mesh(sharedGeo('boss_brow', function () { return new THREE.BoxGeometry(1.18, 0.28, 0.62); }), barkMat);
      brow.position.set(0, 2.54, 0.56);
      var bEyeL = new THREE.Mesh(sharedGeo('boss_eye', function () { return new THREE.OctahedronGeometry(0.15, 0); }), glowMat);
      bEyeL.position.set(0.30, 2.38, 0.82);
      var bEyeR = new THREE.Mesh(sharedGeo('boss_eye', function () { return new THREE.OctahedronGeometry(0.15, 0); }), glowMat);
      bEyeR.position.set(-0.30, 2.38, 0.82);
      var runeMark = new THREE.Mesh(sharedGeo('boss_rune', function () { return new THREE.BoxGeometry(0.12, 0.34, 0.08); }), runeMat);
      runeMark.position.set(0, 2.54, 0.88);

      // Grand asymmetrical branching antler crown + lush layered canopy
      var antlerGeo = sharedGeo('boss_antler', function () { return new THREE.CylinderGeometry(0.08, 0.19, 1.75, 6); });
      var twigGeo = sharedGeo('boss_twig', function () { return new THREE.CylinderGeometry(0.04, 0.09, 0.82, 5); });
      var antL = new THREE.Mesh(antlerGeo, barkMat);
      antL.position.set(0.88, 3.28, -0.04); antL.rotation.z = -0.48;
      var twigL = new THREE.Mesh(twigGeo, barkMat);
      twigL.position.set(1.38, 3.72, 0.12); twigL.rotation.z = -1.05;
      var antR = new THREE.Mesh(antlerGeo, barkMat);
      antR.position.set(-0.96, 3.48, 0.06); antR.rotation.z = 0.58; antR.scale.set(1.12, 1.20, 1.12);
      var twigR = new THREE.Mesh(twigGeo, barkMat);
      twigR.position.set(-1.52, 3.96, -0.10); twigR.rotation.z = 1.08;

      var crownMain = new THREE.Mesh(sharedGeo('boss_crown', function () { return new THREE.DodecahedronGeometry(1.28, 0); }), mossMat);
      crownMain.position.set(0.12, 3.40, -0.12);
      crownMain.scale.set(1.38, 0.76, 1.18);
      crownMain.castShadow = true;
      var crownSide = new THREE.Mesh(sharedGeo('boss_crown_s', function () { return new THREE.DodecahedronGeometry(0.78, 0); }), primaryMat);
      crownSide.position.set(-0.96, 3.70, 0.16);
      var crownRight = new THREE.Mesh(sharedGeo('boss_crown_s', function () { return new THREE.DodecahedronGeometry(0.78, 0); }), mossMat);
      crownRight.position.set(1.02, 3.55, 0.10); crownRight.scale.set(0.82, 0.82, 0.82);

      // Vine-wrapped massive arms + rune-inlaid granite-bark gauntleted fists
      var bArmGeo = sharedGeo('boss_arm', function () { return new THREE.CylinderGeometry(0.28, 0.36, 1.58, 7); });
      var bFistGeo = sharedGeo('boss_fist', function () { return new THREE.DodecahedronGeometry(0.48, 0); });
      var bVineGeo = sharedGeo('boss_vine', function () { return new THREE.TorusGeometry(0.36, 0.075, 5, 10); });
      armL = new THREE.Group(); armL.position.set(1.34, 2.24, 0);
      var bL = new THREE.Mesh(bArmGeo, barkMat); bL.position.y = -0.68; bL.castShadow = true;
      var vL = new THREE.Mesh(bVineGeo, mossMat); vL.position.y = -0.58; vL.rotation.x = 1.2;
      var vL2 = new THREE.Mesh(bVineGeo, runeMat); vL2.position.y = -1.12; vL2.rotation.x = 1.4; vL2.scale.set(0.9, 0.9, 0.9);
      var fL = new THREE.Mesh(bFistGeo, darkMat); fL.position.y = -1.54;
      armL.add(bL, vL, vL2, fL);

      armR = new THREE.Group(); armR.position.set(-1.34, 2.24, 0);
      var bR = new THREE.Mesh(bArmGeo, barkMat); bR.position.y = -0.68; bR.castShadow = true;
      var vR = new THREE.Mesh(bVineGeo, mossMat); vR.position.y = -0.58; vR.rotation.x = 1.2;
      var vR2 = new THREE.Mesh(bVineGeo, runeMat); vR2.position.y = -1.12; vR2.rotation.x = 1.4; vR2.scale.set(0.9, 0.9, 0.9);
      var fR = new THREE.Mesh(bFistGeo, darkMat); fR.position.y = -1.54;
      armR.add(bR, vR, vR2, fR);

      bodyGroup.add(trunk, core, coreHalo, ribL, ribR, brow, bEyeL, bEyeR, runeMark, antL, twigL, antR, twigR, crownMain, crownSide, crownRight, armL, armR);
    } else if (arch === 'elite') {
      // Moss Stone Warden: 3-map PBR cracked mossy granite body, glowing chest rune fissure, draped moss cloak, iron-banded stone maul!
      height = 2.68;
      var stonePbr = getProceduralPBRSet(THREE, 'stone_warden', tracker);
      var graniteMat = new THREE.MeshStandardMaterial({
        map: stonePbr.map,
        bumpMap: stonePbr.bumpMap,
        bumpScale: 0.07,
        roughnessMap: stonePbr.roughnessMap,
        color: 0x627a74,
        roughness: 0.92,
        metalness: 0.14
      });
      var mossCapMat = new THREE.MeshStandardMaterial({ color: 0x229954, roughness: 0.88, metalness: 0.04 });
      flashMats.push(graniteMat, mossCapMat);

      var eTorso = new THREE.Mesh(sharedGeo('el_torso', function () { return new THREE.BoxGeometry(1.16, 1.32, 0.84); }), graniteMat);
      eTorso.position.y = 1.16;
      eTorso.castShadow = true;
      var eCore = new THREE.Mesh(sharedGeo('el_core', function () { return new THREE.BoxGeometry(0.24, 0.66, 0.88); }), glowMat);
      eCore.position.y = 1.20;
      pulseMesh = eCore;
      var eBelt = new THREE.Mesh(sharedGeo('el_belt', function () { return new THREE.BoxGeometry(1.22, 0.22, 0.90); }), darkMat);
      eBelt.position.y = 0.64;

      // Asymmetrical boulder shoulders + layered overhanging moss drape
      var shL = new THREE.Mesh(sharedGeo('el_shL', function () { return new THREE.DodecahedronGeometry(0.58, 0); }), graniteMat);
      shL.position.set(0.78, 1.78, 0);
      var mossDrape = new THREE.Mesh(sharedGeo('el_moss', function () { return new THREE.BoxGeometry(0.86, 0.22, 0.90); }), mossCapMat);
      mossDrape.position.set(0.56, 2.02, 0);
      var mossHang = new THREE.Mesh(sharedGeo('el_moss_h', function () { return new THREE.BoxGeometry(0.46, 0.56, 0.18); }), mossCapMat);
      mossHang.position.set(0.76, 1.56, 0.38);
      var shR = new THREE.Mesh(sharedGeo('el_shR', function () { return new THREE.BoxGeometry(0.64, 0.46, 0.70); }), graniteMat);
      shR.position.set(-0.72, 1.68, 0);
      var eHead = new THREE.Mesh(sharedGeo('el_head', function () { return new THREE.BoxGeometry(0.56, 0.42, 0.52); }), darkMat);
      eHead.position.y = 2.04;
      var visor = new THREE.Mesh(sharedGeo('el_vis', function () { return new THREE.BoxGeometry(0.44, 0.12, 0.56); }), glowMat);
      visor.position.y = 2.06;

      // Iron-banded carved stone war-maul
      armR = new THREE.Group(); armR.position.set(-0.80, 1.54, 0.10);
      var mHaft = new THREE.Mesh(sharedGeo('el_haft', function () { return new THREE.CylinderGeometry(0.08, 0.08, 1.42, 6); }), darkMat);
      mHaft.position.set(0, -0.45, 0.36); mHaft.rotation.x = 1.1;
      var mHead = new THREE.Mesh(sharedGeo('el_maul', function () { return new THREE.BoxGeometry(0.56, 0.50, 0.66); }), graniteMat);
      mHead.position.set(0, -0.80, 0.94);
      var mBand = new THREE.Mesh(sharedGeo('el_mband', function () { return new THREE.BoxGeometry(0.60, 0.16, 0.70); }), accentMat);
      mBand.position.set(0, -0.80, 0.94);
      var mRune = new THREE.Mesh(sharedGeo('el_mrune', function () { return new THREE.BoxGeometry(0.14, 0.34, 0.69); }), glowMat);
      mRune.position.set(0, -0.80, 0.94);
      armR.add(mHaft, mHead, mBand, mRune);

      armL = new THREE.Group(); armL.position.set(0.80, 1.50, 0.10);
      var eFistL = new THREE.Mesh(sharedGeo('el_fist', function () { return new THREE.BoxGeometry(0.34, 0.74, 0.34); }), graniteMat);
      eFistL.position.y = -0.35;
      armL.add(eFistL);

      bodyGroup.add(eTorso, eCore, eBelt, shL, mossDrape, mossHang, shR, eHead, visor, armL, armR);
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
      var bFootGeo = sharedGeo('bm_foot', function () { return new THREE.CylinderGeometry(0.11, 0.14, 0.24, 6); });
      var fBL = new THREE.Mesh(bFootGeo, darkMat); fBL.position.set(0.20, 0.12, 0);
      var fBR = new THREE.Mesh(bFootGeo, darkMat); fBR.position.set(-0.20, 0.12, 0);
      var bEyeL = new THREE.Mesh(sharedGeo('bm_eye', function () { return new THREE.BoxGeometry(0.09, 0.09, 0.06); }), glowMat);
      bEyeL.position.set(0.15, 0.64, 0.43);
      var bEyeR = new THREE.Mesh(sharedGeo('bm_eye', function () { return new THREE.BoxGeometry(0.09, 0.09, 0.06); }), glowMat);
      bEyeR.position.set(-0.15, 0.64, 0.43);
      bodyGroup.add(bBelly, bCap, bGill, crackA, fBL, fBR, bEyeL, bEyeR);
    } else if (arch === 'ranged') {
      // Spore Archer: 3-map PBR spotted toxic cap with raised warts, detailed underside radial gills, glowing poison veins & sac!
      height = 1.84;
      var shPbrR = getProceduralPBRSet(THREE, 'shroom_cap', tracker);
      var capMatR = new THREE.MeshStandardMaterial({
        map: shPbrR.map,
        bumpMap: shPbrR.bumpMap,
        bumpScale: 0.07,
        roughnessMap: shPbrR.roughnessMap,
        color: 0x84cc16,
        roughness: 0.72,
        metalness: 0.06
      });
      var gillMat = new THREE.MeshStandardMaterial({ color: 0x2d4a22, roughness: 0.88, metalness: 0.04 });
      flashMats.push(capMatR, gillMat);

      var stem = new THREE.Mesh(sharedGeo('sp_stem', function () { return new THREE.CylinderGeometry(0.24, 0.36, 1.04, 8); }), darkMat);
      stem.position.y = 0.54;
      stem.castShadow = true;
      var stemRing = new THREE.Mesh(sharedGeo('sp_sring', function () { return new THREE.TorusGeometry(0.28, 0.045, 5, 10); }), glowMat);
      stemRing.position.y = 0.72; stemRing.rotation.x = Math.PI * 0.5;
      var sac = new THREE.Mesh(sharedGeo('sp_sac', function () { return new THREE.SphereGeometry(0.28, 8, 6); }), glowMat);
      sac.position.set(0, 0.88, 0.25);
      pulseMesh = sac;
      var mCap = new THREE.Mesh(sharedGeo('sp_cap', function () { return new THREE.SphereGeometry(0.65, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.54); }), capMatR);
      mCap.position.y = 1.06;
      mCap.castShadow = true;
      // Sculpted underside gill skirt + radial gill fins
      var gillPlate = new THREE.Mesh(sharedGeo('sp_gill', function () { return new THREE.CylinderGeometry(0.60, 0.26, 0.14, 12); }), gillMat);
      gillPlate.position.y = 1.02;
      var veinRing = new THREE.Mesh(sharedGeo('sp_vein', function () { return new THREE.TorusGeometry(0.56, 0.032, 5, 14); }), glowMat);
      veinRing.position.y = 1.09; veinRing.rotation.x = Math.PI * 0.5;
      var spotGeo = sharedGeo('sp_spot', function () { return new THREE.SphereGeometry(0.095, 6, 5); });
      for (var sp = 0; sp < 5; sp++) {
        var sa = (sp / 5) * Math.PI * 2 + 0.35;
        var spot = new THREE.Mesh(spotGeo, accentMat);
        spot.position.set(Math.cos(sa) * 0.38, 1.38 + (sp % 2) * 0.06, Math.sin(sa) * 0.38);
        bodyGroup.add(spot);
      }
      var tendGeo = sharedGeo('sp_tend', function () { return new THREE.CylinderGeometry(0.04, 0.065, 0.64, 5); });
      armL = new THREE.Group(); armL.position.set(0.32, 0.86, 0.06);
      var tL = new THREE.Mesh(tendGeo, capMatR); tL.position.y = -0.28; tL.rotation.z = 0.36; armL.add(tL);
      armR = new THREE.Group(); armR.position.set(-0.32, 0.86, 0.06);
      var tR = new THREE.Mesh(tendGeo, capMatR); tR.position.y = -0.28; tR.rotation.z = -0.36; armR.add(tR);
      bodyGroup.add(stem, stemRing, sac, mCap, gillPlate, veinRing, armL, armR);
    } else {
      // Mist Stalker: hunched assassin, layered ragged shoulder mantle + tattered cloak tail, deep hood shadow with crimson slit eyes,
      // and gleaming cold-steel curved twin claws!
      height = 1.68;
      var cloakMat = new THREE.MeshStandardMaterial({ color: 0x264d3b, roughness: 0.88, metalness: 0.06 });
      var steelClawMat = new THREE.MeshStandardMaterial({ color: 0xe2eef8, roughness: 0.20, metalness: 0.84, emissive: 0x334155, emissiveIntensity: 0.25 });
      flashMats.push(cloakMat, steelClawMat);

      var cloak = new THREE.Mesh(sharedGeo('ms_cloak', function () { return new THREE.ConeGeometry(0.46, 1.06, 7); }), cloakMat);
      cloak.position.set(0, 0.62, -0.04); cloak.rotation.x = 0.24; cloak.castShadow = true;
      // Layered tattered shoulder mantle + ragged cape strips
      var mantle = new THREE.Mesh(sharedGeo('ms_mantle', function () { return new THREE.ConeGeometry(0.50, 0.42, 7); }), darkMat);
      mantle.position.set(0, 1.00, 0.02); mantle.rotation.x = 0.22;
      var scarf = new THREE.Mesh(sharedGeo('ms_scarf', function () { return new THREE.TorusGeometry(0.24, 0.06, 5, 10); }), primaryMat);
      scarf.position.set(0, 1.06, 0.08); scarf.rotation.x = 1.45;
      var hood = new THREE.Mesh(sharedGeo('ms_hood', function () { return new THREE.ConeGeometry(0.36, 0.58, 6); }), darkMat);
      hood.position.set(0, 1.26, 0.08); hood.rotation.x = 0.30;
      var faceVoid = new THREE.Mesh(sharedGeo('ms_face', function () { return new THREE.BoxGeometry(0.28, 0.24, 0.24); }), darkMat);
      faceVoid.position.set(0, 1.15, 0.14);
      var mEyeL = new THREE.Mesh(sharedGeo('ms_eye', function () { return new THREE.BoxGeometry(0.085, 0.045, 0.04); }), glowMat);
      mEyeL.position.set(0.075, 1.16, 0.28); mEyeL.rotation.z = -0.18;
      var mEyeR = new THREE.Mesh(sharedGeo('ms_eye', function () { return new THREE.BoxGeometry(0.085, 0.045, 0.04); }), glowMat);
      mEyeR.position.set(-0.075, 1.16, 0.28); mEyeR.rotation.z = 0.18;

      var clawGeo = sharedGeo('ms_claw', function () { return new THREE.ConeGeometry(0.055, 0.52, 4); });
      var guardGeo = sharedGeo('ms_cguard', function () { return new THREE.BoxGeometry(0.14, 0.14, 0.18); });
      armL = new THREE.Group(); armL.position.set(0.35, 0.92, 0.12);
      var gL = new THREE.Mesh(guardGeo, darkMat); gL.position.set(0, -0.04, 0.06);
      var cL1 = new THREE.Mesh(clawGeo, steelClawMat); cL1.rotation.x = Math.PI * 0.56; cL1.position.set(0.03, -0.09, 0.26);
      var cL2 = new THREE.Mesh(clawGeo, steelClawMat); cL2.rotation.x = Math.PI * 0.60; cL2.position.set(-0.04, -0.11, 0.22); cL2.scale.set(0.85, 0.85, 0.85);
      armL.add(gL, cL1, cL2);

      armR = new THREE.Group(); armR.position.set(-0.35, 0.92, 0.12);
      var gR = new THREE.Mesh(guardGeo, darkMat); gR.position.set(0, -0.04, 0.06);
      var cR1 = new THREE.Mesh(clawGeo, steelClawMat); cR1.rotation.x = Math.PI * 0.56; cR1.position.set(-0.03, -0.09, 0.26);
      var cR2 = new THREE.Mesh(clawGeo, steelClawMat); cR2.rotation.x = Math.PI * 0.60; cR2.position.set(0.04, -0.11, 0.22); cR2.scale.set(0.85, 0.85, 0.85);
      armR.add(gR, cR1, cR2);

      bodyGroup.add(cloak, mantle, scarf, hood, faceVoid, mEyeL, mEyeR, armL, armR);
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

    function update(dt, stateName) {
      clock += dt;
      if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - dt);

      var isBomberWindup = arch === 'bomber' && stateName === 'WINDUP';
      var hitDecay = hitFlash > 0 ? NS.utils.clamp(hitFlash / 0.14, 0, 1) : 0;
      for (var i = 0; i < flashMats.length; i++) {
        var m = flashMats[i];
        if (hitFlash > 0) {
          // Phase 2.9b: Localized warm crimson-amber impact tint preserving 3D bark relief & shadows (NO bleached white blowout!)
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
        var ps = 1.0 + Math.sin(clock * (isBomberWindup ? 28 : 5.5)) * (isBomberWindup ? 0.22 : 0.08);
        pulseMesh.scale.set(ps, ps, ps);
      }

      if (stunned || frozen) {
        if (stunned) stunRing.rotation.y += dt * 4.2;
        bodyGroup.position.y = 0;
      } else if (stateName === 'WINDUP') {
        bodyGroup.scale.set(1.08 + Math.sin(clock * 28) * 0.06, 0.94, 1.08 + Math.sin(clock * 28) * 0.06);
        if (armL && armR) {
          armL.rotation.x = -1.5;
          armR.rotation.x = -1.5;
        }
      } else {
        bodyGroup.scale.set(1, 1, 1);
        bodyGroup.position.y = Math.abs(Math.sin(clock * 6.5)) * (arch === 'boss' ? 0.08 : 0.11);
        if (armL && armR) {
          armL.rotation.x = Math.sin(clock * 4.5) * 0.36;
          armR.rotation.x = -Math.sin(clock * 4.5) * 0.36;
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

    return {
      group: root,
      height: height,
      triggerHit: triggerHit,
      setStunned: setStunned,
      setFrozen: setFrozen,
      setArcaneMarks: setArcaneMarks,
      setStatuses: setStatuses,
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
    var mat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.30, side: THREE.DoubleSide, depthWrite: false, fog: false });
    var borderMat = new THREE.MeshBasicMaterial({ color: 0xff3b5c, transparent: true, opacity: 0.94, side: THREE.DoubleSide, depthWrite: false, fog: false });

    if (type === 'line') {
      var len = p.length || 10;
      var wid = p.width || 2.4;
      var rect = new THREE.Mesh(new THREE.PlaneGeometry(wid, len), mat);
      rect.rotation.x = -Math.PI * 0.5;
      rect.position.set(0, 0.055, len * 0.5);
      var edgeL = new THREE.Mesh(new THREE.PlaneGeometry(0.14, len), borderMat);
      edgeL.rotation.x = -Math.PI * 0.5; edgeL.position.set(-wid * 0.5, 0.065, len * 0.5);
      var edgeR = new THREE.Mesh(new THREE.PlaneGeometry(0.14, len), borderMat);
      edgeR.rotation.x = -Math.PI * 0.5; edgeR.position.set(wid * 0.5, 0.065, len * 0.5);
      var edgeFront = new THREE.Mesh(new THREE.PlaneGeometry(wid + 0.14, 0.18), borderMat);
      edgeFront.rotation.x = -Math.PI * 0.5; edgeFront.position.set(0, 0.065, len);
      group.add(rect, edgeL, edgeR, edgeFront);
    } else if (type === 'cone') {
      var r = p.range || 4.8;
      var arc = p.arc || 2.0;
      var wedge = new THREE.Mesh(new THREE.CircleGeometry(r, 22, -Math.PI * 0.5 - arc * 0.5, arc), mat);
      wedge.rotation.x = -Math.PI * 0.5;
      wedge.position.y = 0.055;
      var rim = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.2, r - 0.16), r + 0.04, 22, 1, -Math.PI * 0.5 - arc * 0.5, arc), borderMat);
      rim.rotation.x = -Math.PI * 0.5;
      rim.position.y = 0.065;
      group.add(wedge, rim);
    } else {
      var rad = p.radius || 3.0;
      var disc = new THREE.Mesh(new THREE.CircleGeometry(rad, 28), mat);
      disc.rotation.x = -Math.PI * 0.5;
      disc.position.y = 0.055;
      var ring = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.2, rad - 0.18), rad + 0.04, 28), borderMat);
      ring.rotation.x = -Math.PI * 0.5;
      ring.position.y = 0.065;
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

    // 3. Dense 2-layer distant pine woodland (42 trees in 3 InstancedMesh draw calls!)
    buildInstancedPineRing(THREE, tracker, envGroup, 42, arenaR + 2.3, arenaR + 17.5, o.trunkColor || 0x23170e, o.leafColor || 0x132c21, seed);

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

  // ==================== INSTANCED MESH SCATTER & IRREGULAR GROUND DECALS (LOW DRAW-CALL MOBILE PERF) ====================
  function buildInstancedPineRing(THREE, tracker, envGroup, count, innerR, outerR, trunkColor, leafColor, seedOffset) {
    var dummy = new THREE.Object3D();
    var trunkGeo = new THREE.CylinderGeometry(0.20, 0.34, 1.8, 6);
    var cone1Geo = new THREE.ConeGeometry(1.48, 2.2, 7);
    var cone2Geo = new THREE.ConeGeometry(1.06, 1.8, 7);
    var trunkMat = new THREE.MeshStandardMaterial({ color: trunkColor || 0x2c1d13, roughness: 0.92, metalness: 0.04 });
    var leafMat = new THREE.MeshStandardMaterial({ color: leafColor || 0x163126, roughness: 0.88, metalness: 0.04 });

    var imTrunk = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    var imC1 = new THREE.InstancedMesh(cone1Geo, leafMat, count);
    var imC2 = new THREE.InstancedMesh(cone2Geo, leafMat, count);

    for (var i = 0; i < count; i++) {
      var h1 = texHash(i, 1, seedOffset || 1);
      var h2 = texHash(i, 2, seedOffset || 1);
      var ang = (i / count) * Math.PI * 2 + (h1 - 0.5) * 0.28;
      var rad = innerR + h2 * (outerR - innerR);
      var sc = 0.85 + h1 * 0.58;
      var px = Math.cos(ang) * rad;
      var pz = Math.sin(ang) * rad;

      dummy.position.set(px, 0.9 * sc, pz);
      dummy.rotation.set((h2 - 0.5) * 0.06, ang, (h1 - 0.5) * 0.06);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      imTrunk.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px, 2.2 * sc, pz);
      dummy.updateMatrix();
      imC1.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px, 3.35 * sc, pz);
      dummy.rotation.y = ang + 0.5;
      dummy.updateMatrix();
      imC2.setMatrixAt(i, dummy.matrix);
    }
    imTrunk.instanceMatrix.needsUpdate = true;
    imC1.instanceMatrix.needsUpdate = true;
    imC2.instanceMatrix.needsUpdate = true;
    envGroup.add(imTrunk, imC1, imC2);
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
    function update(dt) {
      fireClock += dt;
      var f1 = Math.sin(fireClock * 11.5) * 0.12;
      var f2 = Math.cos(fireClock * 19.3) * 0.08;
      var f3 = Math.sin(fireClock * 5.2) * 0.07;
      var flick = f1 + f2 + f3;

      campHalo.scale.set(2.9 + flick * 0.55, 2.6 + flick * 0.48, 1);
      campHaloMat.opacity = 0.40 + flick * 0.14;
      for (var cfi2 = 0; cfi2 < campFlames.length; cfi2++) {
        var sp = campFlames[cfi2];
        var d0 = sp.userData;
        var sw = Math.sin(fireClock * d0.spd + d0.ph);
        var cw = Math.cos(fireClock * (d0.spd * 0.72) + d0.ph);
        sp.position.set(d0.x + cw * 0.045, d0.y + sw * 0.055, d0.z + sw * 0.03);
        sp.scale.set(d0.sx * (1 + cw * 0.11), d0.sy * (1 + sw * 0.18 + flick * 0.28), 1);
      }

      fireLight.intensity = baseIntensity + flick * (baseIntensity * 0.28);
      // Warm color-temperature micro-shift between deep ember orange (0xff6e18) and golden amber (0xffa33a)
      var tempT = NS.utils.clamp(0.5 + flick * 1.8, 0, 1);
      fireLight.color.setRGB(1.0, NS.utils.lerp(0.42, 0.62, tempT), NS.utils.lerp(0.10, 0.22, tempT));
      coalBedMat.emissiveIntensity = 0.65 + flick * 0.35;
      warmFloorGlow.material.opacity = 0.34 + flick * 0.10;

      for (var ei = 0; ei < embers.length; ei++) {
        var spark = embers[ei];
        var d = spark.userData;
        var prog = ((fireClock * d.speed + d.phase) % 2.2) / 2.2;
        spark.position.y = 0.34 + prog * 2.75;
        spark.position.x = Math.cos(fireClock * 2.1 + d.phase) * (d.radius + prog * 0.22);
        spark.position.z = Math.sin(fireClock * 2.1 + d.phase) * (d.radius + prog * 0.22);
        var sc = (1 - prog) * (0.14 + Math.sin(fireClock * 14 + d.phase) * 0.06);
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

    // Direction A High-Contrast Nocturnal Lighting: low cool blue-violet ambient + moonlight key + dramatic Campfire PointLight!
    var hemi = new THREE.HemisphereLight(0x5b6fa6, 0x0d1322, 0.38);
    envGroup.add(hemi);

    var moonKey = new THREE.DirectionalLight(0x8cb4eb, 0.74);
    moonKey.position.set(11, 18, 8);
    moonKey.castShadow = true;
    moonKey.shadow.mapSize.width = 1024;
    moonKey.shadow.mapSize.height = 1024;
    moonKey.shadow.bias = -0.0005;
    moonKey.shadow.camera.near = 2;
    moonKey.shadow.camera.far = 42;
    moonKey.shadow.camera.left = -14;
    moonKey.shadow.camera.right = 14;
    moonKey.shadow.camera.top = 14;
    moonKey.shadow.camera.bottom = -14;
    envGroup.add(moonKey);

    var rimLight = new THREE.DirectionalLight(0x60a5fa, 0.34);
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
    var fireUnit = createSculptedCampfireUnit(THREE, tracker, { scale: 1.04, lightIntensity: 5.2, lightDist: 23, emberCount: 18 });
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

    var benchAngles = [0.65, 2.35, 4.15];
    for (var bi = 0; bi < benchAngles.length; bi++) {
      var ba = benchAngles[bi];
      var bench = new THREE.Group();
      var seat = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.58, 8), benchWoodMat);
      seat.rotation.z = Math.PI * 0.5;
      seat.position.y = 0.35;
      seat.castShadow = true;
      seat.receiveShadow = true;
      var bandL = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.024, 5, 10), ironBandMat);
      bandL.position.set(-0.56, 0.35, 0); bandL.rotation.y = Math.PI * 0.5;
      var bandR = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.024, 5, 10), ironBandMat);
      bandR.position.set(0.56, 0.35, 0); bandR.rotation.y = Math.PI * 0.5;
      var supL = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.34, 0.34), pillarStoneMat);
      supL.position.set(-0.56, 0.17, 0);
      var supR = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.34, 0.34), pillarStoneMat);
      supR.position.set(0.56, 0.17, 0);
      bench.add(seat, bandL, bandR, supL, supR);
      bench.position.set(-2.6 + Math.cos(ba) * 2.75, 0, -2.0 + Math.sin(ba) * 2.75);
      bench.rotation.y = -ba + Math.PI * 0.5;
      envGroup.add(bench);
      registerBoxObstacle(THREE, envGroup, obstacles, bench, 'lobby_bench_' + bi, 'low', 0.02);
    }

    // Weathered Stone Perimeter Pillars & Low Broken Wall Segments (all registered 1:1!)
    var mossCapMat = new THREE.MeshStandardMaterial({ color: 0x26523b, roughness: 0.88 });
    for (var p = 0; p < 8; p++) {
      var pa = (p / 8) * Math.PI * 2 + 0.25;
      var px = Math.cos(pa) * 11.4;
      var pz = Math.sin(pa) * 11.4;
      var h = 2.4 + (p % 3) * 1.15;
      var pillar = new THREE.Mesh(new THREE.BoxGeometry(1.12, h, 1.12), pillarStoneMat);
      pillar.position.set(px, h * 0.5, pz);
      pillar.rotation.y = pa;
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      var cap = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.24, 1.22), mossCapMat);
      cap.position.set(px, h + 0.05, pz);
      cap.rotation.y = pa;
      envGroup.add(pillar, cap);
      registerBoxObstacle(THREE, envGroup, obstacles, pillar, 'lobby_pillar_' + p, 'tall', 0);
      if (p % 2 === 0) {
        var wa = pa + 0.39;
        var lowWall = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.95, 0.55), pillarStoneMat);
        lowWall.position.set(Math.cos(wa) * 11.6, 0.47, Math.sin(wa) * 11.6);
        lowWall.rotation.y = -wa + Math.PI * 0.5;
        lowWall.castShadow = true;
        envGroup.add(lowWall);
        registerBoxObstacle(THREE, envGroup, obstacles, lowWall, 'lobby_wall_' + p, 'low', 0);
      }
    }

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
      if (roomType === 'elite') variant = 'ch1_spirit_altar';
      else if (roomType === 'event') variant = 'ch1_ancient_spring';
      else if (roomType === 'shop') variant = 'ch1_merchant_camp';
      else if (roomType === 'camp') variant = 'ch1_shelter_fire';
      else if (roomType === 'boss') variant = 'ch1_treant_sanctum';
      else variant = 'ch1_moss_courtyard';
    }
    var meta = (NS.data.chapters && NS.data.chapters.getSceneVariantMeta)
      ? NS.data.chapters.getSceneVariantMeta(variant)
      : { id: variant, name: '苔石前庭', roomType: roomType };

    var envGroup = new THREE.Group();
    envGroup.name = 'chapterRoom_' + variant;

    // Each of the 7 Ch1 rooms has its OWN bespoke ground PBR texture, outer forest horizon, lighting & cover layout!
    var presets = {
      ch1_moss_courtyard: {
        bg: 0x101c17, fog: 0x101c17, fogDens: 0.025,
        hemiSky: 0x7cb89a, hemiGnd: 0x142016, hemiInt: 0.42,
        keyCol: 0xffe0ad, keyInt: 1.44, keyPos: [12, 19, 10],
        rimCol: 0x5ea3d6, rimInt: 0.36,
        floorTex: 'floor_moss_courtyard', bumpScale: 0.036,
        skirtCol: 0x152216, curbCol: 0x263424, leafTreeCol: 0x183a22,
        borderCol: 0x4ade80, leafCol: 0x6c7a2e, pebbleCol: 0x4c5854, puddleCount: 3, pools: 0, seed: 11
      },
      ch1_shadow_path: {
        bg: 0x091617, fog: 0x091617, fogDens: 0.029,
        hemiSky: 0x4d9e8e, hemiGnd: 0x0c1415, hemiInt: 0.36,
        keyCol: 0xb8e2d8, keyInt: 1.18, keyPos: [9, 17, 11],
        rimCol: 0x38bdf8, rimInt: 0.44,
        floorTex: 'floor_shadow_path', bumpScale: 0.042,
        skirtCol: 0x0d1a19, curbCol: 0x1f2e2c, leafTreeCol: 0x0f2d26,
        borderCol: 0x2dd4bf, leafCol: 0x265943, pebbleCol: 0x344646, puddleCount: 4, pools: 2, seed: 22
      },
      ch1_spirit_altar: {
        bg: 0x0a101e, fog: 0x0a101e, fogDens: 0.026,
        hemiSky: 0x5b82b8, hemiGnd: 0x0f1222, hemiInt: 0.36,
        keyCol: 0xcfe8ff, keyInt: 1.22, keyPos: [10, 21, 8],
        rimCol: 0x38d9ff, rimInt: 0.48,
        floorTex: 'floor_spirit_altar', bumpScale: 0.038,
        skirtCol: 0x101726, curbCol: 0x253046, leafTreeCol: 0x122634,
        borderCol: 0x38d9ff, leafCol: 0x2c4b5c, pebbleCol: 0x3e4759, puddleCount: 2, pools: 2, seed: 33
      },
      ch1_ancient_spring: {
        bg: 0x091722, fog: 0x091722, fogDens: 0.026,
        hemiSky: 0x62b4d8, hemiGnd: 0x0d1724, hemiInt: 0.40,
        keyCol: 0xd0f0ff, keyInt: 1.16, keyPos: [9, 20, 10],
        rimCol: 0x7dd3fc, rimInt: 0.44,
        floorTex: 'floor_ancient_spring', bumpScale: 0.036,
        skirtCol: 0x0f2026, curbCol: 0x21363c, leafTreeCol: 0x13352e,
        borderCol: 0x38bdf8, leafCol: 0x2c6b58, pebbleCol: 0x3d515c, puddleCount: 3, pools: 0, seed: 44
      },
      ch1_merchant_camp: {
        bg: 0x141118, fog: 0x141118, fogDens: 0.026,
        hemiSky: 0x8b7e96, hemiGnd: 0x1a1412, hemiInt: 0.40,
        keyCol: 0xffd296, keyInt: 0.90, keyPos: [11, 18, 9],
        rimCol: 0x94a3b8, rimInt: 0.32,
        floorTex: 'floor_merchant_camp', bumpScale: 0.040,
        skirtCol: 0x1d1a16, curbCol: 0x3a2e22, leafTreeCol: 0x1a3020,
        borderCol: 0xf5c542, leafCol: 0x78552b, pebbleCol: 0x524b44, puddleCount: 1, pools: 0, seed: 55
      },
      ch1_shelter_fire: {
        bg: 0x0d121d, fog: 0x0d121d, fogDens: 0.027,
        hemiSky: 0x64749c, hemiGnd: 0x12141c, hemiInt: 0.36,
        keyCol: 0x93b4e0, keyInt: 0.72, keyPos: [10, 18, 8],
        rimCol: 0x60a5fa, rimInt: 0.34,
        floorTex: 'floor_shelter_fire', bumpScale: 0.038,
        skirtCol: 0x14191e, curbCol: 0x2c2824, leafTreeCol: 0x142b20,
        borderCol: 0xf59e0b, leafCol: 0x5e4a2b, pebbleCol: 0x454e59, puddleCount: 1, pools: 0, seed: 66
      },
      ch1_treant_sanctum: {
        bg: 0x08150f, fog: 0x08150f, fogDens: 0.027,
        hemiSky: 0x388255, hemiGnd: 0x0c130d, hemiInt: 0.34,
        keyCol: 0xc2f5ce, keyInt: 1.14, keyPos: [4, 24, 6],
        rimCol: 0x22c55e, rimInt: 0.48,
        floorTex: 'floor_treant_sanctum', bumpScale: 0.048,
        skirtCol: 0x0e1a12, curbCol: 0x292219, leafTreeCol: 0x10301e,
        borderCol: 0x22c55e, leafCol: 0x1f5c3a, pebbleCol: 0x33443c, puddleCount: 3, pools: 3, seed: 77
      }
    };
    var cfg = presets[variant] || presets.ch1_moss_courtyard;

    scene.background = new THREE.Color(cfg.bg);
    scene.fog = new THREE.FogExp2(cfg.fog, cfg.fogDens);

    var hemi = new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGnd, cfg.hemiInt);
    envGroup.add(hemi);

    var dirLight = new THREE.DirectionalLight(cfg.keyCol, cfg.keyInt);
    dirLight.position.set(cfg.keyPos[0], cfg.keyPos[1], cfg.keyPos[2]);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 1024;
    dirLight.shadow.mapSize.height = 1024;
    dirLight.shadow.bias = -0.0005;
    dirLight.shadow.camera.near = 2;
    dirLight.shadow.camera.far = 45;
    dirLight.shadow.camera.left = -15;
    dirLight.shadow.camera.right = 15;
    dirLight.shadow.camera.top = 15;
    dirLight.shadow.camera.bottom = -15;
    envGroup.add(dirLight);

    var rimLight = new THREE.DirectionalLight(cfg.rimCol, cfg.rimInt);
    rimLight.position.set(-11, 11, -12);
    envGroup.add(rimLight);

    // 3-Map Linked PBR Biome Floor (CircleGeometry flush at y=0 for exact radial/organic UV mapping!)
    var arenaR = NS.config.DUNGEON_ARENA_RADIUS || 12.6;
    var floorPbr = getProceduralPBRSet(THREE, cfg.floorTex, tracker);
    var floorMat = new THREE.MeshStandardMaterial({
      map: floorPbr.map,
      bumpMap: floorPbr.bumpMap,
      bumpScale: cfg.bumpScale || 0.036,
      roughnessMap: floorPbr.roughnessMap,
      roughness: 0.92,
      metalness: 0.07
    });
    var floor = new THREE.Mesh(new THREE.CircleGeometry(arenaR + 1.35, 48), floorMat);
    floor.rotation.x = -Math.PI * 0.5;
    floor.position.y = 0;
    floor.receiveShadow = true;
    envGroup.add(floor);

    // Seamless outer forest horizon + fog blend (eliminates black floating disk look!)
    buildOuterForestHorizon(THREE, tracker, envGroup, {
      arenaR: arenaR,
      skirtColor: cfg.skirtCol,
      curbColor: cfg.curbCol,
      trunkColor: 0x25180f,
      leafColor: cfg.leafTreeCol,
      rockColor: cfg.curbCol,
      seed: cfg.seed + 200
    });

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
    var mossMat = new THREE.MeshStandardMaterial({ color: 0x266b47, roughness: 0.88 });

    buildInstancedGroundScatter(THREE, tracker, envGroup, {
      seed: cfg.seed,
      minR: 3.4,
      maxR: arenaR - 1.0,
      pebbleCount: 32,
      pebbleColor: cfg.pebbleCol,
      leafCount: 36,
      leafColor: cfg.leafCol,
      puddleCount: cfg.puddleCount,
      puddleColor: 0x13242b
    });

    var variantUpdaters = [];
    var ambushReactive = null;
    var interactTarget = null;
    var interactRingGroup = null;

    function addProximityInteractRing(x, z, colorHex, ringRad) {
      var grp = new THREE.Group();
      grp.position.set(x, 0, z);
      var glowTex = getSoftVfxTexture(THREE, 'vfx_soft_glow', tracker);
      var disc = new THREE.Mesh(
        new THREE.CircleGeometry(ringRad, 28),
        new THREE.MeshBasicMaterial({
          map: glowTex,
          color: colorHex,
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      disc.rotation.x = -Math.PI * 0.5;
      disc.position.y = 0.042;
      var rim = new THREE.Mesh(
        new THREE.RingGeometry(ringRad * 0.78, ringRad * 0.94, 32),
        new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.82,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      rim.rotation.x = -Math.PI * 0.5;
      rim.position.y = 0.052;
      grp.add(disc, rim);
      envGroup.add(grp);
      interactRingGroup = grp;
      variantUpdaters.push(function (t) {
        if (!grp.visible) return;
        var pulse = 0.94 + Math.sin(t * 3.8) * 0.08;
        rim.scale.set(pulse, pulse, 1);
        rim.rotation.z = t * 0.65;
        disc.material.opacity = 0.34 + Math.sin(t * 3.8) * 0.12;
      });
    }

    // ==================== BESPOKE PROPS, 1:1 SOLID COLLIDERS & 1 HERO POINTLIGHT PER VARIANT ====================
    if (variant === 'ch1_moss_courtyard') {
      // 1. 苔石前庭: Grass/soil clearing, low ruined walls, 2 interior tactical tall ruined pillars, low boulders
      var sunBounce = new THREE.PointLight(0xffd699, 1.5, 19, 1.55);
      sunBounce.position.set(1.5, 4.4, -1.0);
      envGroup.add(sunBounce);

      // 2 Interior tall ruined cover pillars (for Option A cover & mob pathing!)
      var cPillars = [[-4.8, -1.8, 2.8], [4.9, 1.4, 2.6]];
      for (var cp = 0; cp < cPillars.length; cp++) {
        var cpg = new THREE.Group();
        var colM = new THREE.Mesh(new THREE.BoxGeometry(1.18, cPillars[cp][2], 1.18), stoneMat);
        colM.position.y = cPillars[cp][2] * 0.5; colM.castShadow = true; colM.receiveShadow = true;
        var capM = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.24, 1.30), mossMat);
        capM.position.y = cPillars[cp][2] + 0.06;
        cpg.add(colM, capM);
        cpg.position.set(cPillars[cp][0], 0, cPillars[cp][1]);
        envGroup.add(cpg);
        registerBoxObstacle(THREE, envGroup, obstacles, cpg, 'mc_pillar_' + cp, 'tall', 0);
      }

      // Perimeter ruined low walls
      for (var w1 = 0; w1 < 6; w1++) {
        var wa1 = (w1 / 6) * Math.PI * 2 + 0.42;
        var wh = 1.25 + (w1 % 2) * 0.75;
        var wall = new THREE.Mesh(new THREE.BoxGeometry(3.1, wh, 0.65), stoneMat);
        wall.position.set(Math.cos(wa1) * (arenaR - 0.1), wh * 0.5, Math.sin(wa1) * (arenaR - 0.1));
        wall.rotation.y = -wa1 + Math.PI * 0.5;
        wall.castShadow = true;
        var mCap = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.20, 0.72), mossMat);
        mCap.position.set(wall.position.x, wh + 0.05, wall.position.z);
        mCap.rotation.y = wall.rotation.y;
        envGroup.add(wall, mCap);
        registerBoxObstacle(THREE, envGroup, obstacles, wall, 'mc_wall_' + w1, wh >= 1.6 ? 'tall' : 'low', 0);
      }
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

      // 2 Interior tall mossy road pillars framing the winding path
      var spIn = [[-4.4, 2.4, 3.1], [4.6, -2.6, 2.9]];
      for (var si2 = 0; si2 < spIn.length; si2++) {
        var colIn = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.70, spIn[si2][2], 8), stoneMat);
        colIn.position.set(spIn[si2][0], spIn[si2][2] * 0.5, spIn[si2][1]); colIn.castShadow = true;
        var capIn = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.60, 0.24, 8), mossMat);
        capIn.position.set(spIn[si2][0], spIn[si2][2] + 0.05, spIn[si2][1]);
        envGroup.add(colIn, capIn);
        registerCylinderObstacle(THREE, envGroup, obstacles, colIn, 'sp_inner_col_' + si2, 'tall', 0.72, spIn[si2][2]);
      }

      for (var sp = 0; sp < 8; sp++) {
        var spa = (sp / 8) * Math.PI * 2 + 0.2;
        var sx = Math.cos(spa) * (arenaR + 0.45);
        var sz = Math.sin(spa) * (arenaR + 0.45);
        var col = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.68, 3.2 + (sp % 3) * 0.9, 8), stoneMat);
        col.position.set(sx, 1.6, sz);
        if (sp === 1 || sp === 5) { col.rotation.z = 0.45; col.position.y = 1.1; }
        col.castShadow = true;
        envGroup.add(col);
        if (sp % 2 === 0) {
          var stele = new THREE.Mesh(new THREE.BoxGeometry(0.60, 2.05, 0.42), stoneMat);
          stele.position.set(Math.cos(spa) * (arenaR - 1.1), 1.02, Math.sin(spa) * (arenaR - 1.1));
          stele.rotation.y = -spa; stele.castShadow = true;
          var rStrip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 0.46), steleRuneMat);
          rStrip.position.copy(stele.position); rStrip.rotation.y = stele.rotation.y;
          envGroup.add(stele, rStrip);
          registerBoxObstacle(THREE, envGroup, obstacles, stele, 'sp_stele_' + sp, 'tall', 0);
        }
      }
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

      // 4 Tall Solid Corner Spirit-Fire Brazier Pillars (block both movement & horizontal arrows!)
      var brazierFlames = [];
      var cyanFlameMat = new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.92 });
      var cyanCoreMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
      var haloTex = getRadialGlowTex(THREE, 'soft_halo', tracker);
      var brazierCoords = [[-6.4, -5.0], [6.4, -5.0], [-6.4, 5.0], [6.4, 5.0]];
      for (var bz = 0; bz < brazierCoords.length; bz++) {
        var bx = brazierCoords[bz][0];
        var bzPos = brazierCoords[bz][1];
        var bGroup = new THREE.Group();
        bGroup.position.set(bx, 0, bzPos);
        var stand = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.82, 1.55, 8), stoneMat);
        stand.position.y = 0.77; stand.castShadow = true;
        var bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.44, 0.36, 8), new THREE.MeshStandardMaterial({ color: 0x2b3342, metalness: 0.7, roughness: 0.38 }));
        bowl.position.y = 1.65;
        var flOut = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.25, 6), cyanFlameMat);
        flOut.position.y = 2.32;
        var flIn = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.78, 5), cyanCoreMat);
        flIn.position.y = 2.18;
        bGroup.add(stand, bowl, flOut, flIn);
        envGroup.add(bGroup);
        registerCylinderObstacle(THREE, envGroup, obstacles, stand, 'sa_brazier_' + bz, 'tall', 0.84, 2.6);

        var halo = new THREE.Mesh(
          new THREE.PlaneGeometry(3.2, 3.2),
          new THREE.MeshBasicMaterial({ map: haloTex, color: 0x38d9ff, transparent: true, opacity: 0.42, depthWrite: false })
        );
        halo.rotation.x = -Math.PI * 0.5;
        halo.position.set(bx, 0.03, bzPos);
        envGroup.add(halo);
        brazierFlames.push({ out: flOut, inn: flIn, phase: bz * 1.4 });
      }

      var rustMat = new THREE.MeshStandardMaterial({ color: 0x5c473e, metalness: 0.62, roughness: 0.58 });
      for (var ar = 0; ar < 5; ar++) {
        var ara = ar * 1.25 + 0.5;
        var ax2 = Math.cos(ara) * 8.6, az2 = Math.sin(ara) * 8.6;
        var oldShield = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.10, 0.88), rustMat);
        oldShield.position.set(ax2, 0.06, az2); oldShield.rotation.set(0.12, ara, 0.08);
        var oldSword = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.15, 0.05), rustMat);
        oldSword.position.set(ax2 + 0.4, 0.45, az2 - 0.3); oldSword.rotation.set(0.25, ara, -0.35);
        envGroup.add(oldShield, oldSword);
      }

      for (var ap = 0; ap < 8; ap++) {
        var apa = (ap / 8) * Math.PI * 2 + 0.39;
        var apCol = new THREE.Mesh(new THREE.BoxGeometry(1.0, 3.8, 1.0), stoneMat);
        apCol.position.set(Math.cos(apa) * (arenaR + 0.45), 1.9, Math.sin(apa) * (arenaR + 0.45));
        apCol.rotation.y = apa; apCol.castShadow = true;
        envGroup.add(apCol);
        registerBoxObstacle(THREE, envGroup, obstacles, apCol, 'sa_outer_col_' + ap, 'tall', 0);
      }

      variantUpdaters.push(function (t) {
        outerAltarRing.rotation.z = t * 0.35;
        innerAltarRing.rotation.z = -t * 0.55;
        altarLight.intensity = 2.55 + Math.sin(t * 7.2) * 0.35;
        for (var i = 0; i < brazierFlames.length; i++) {
          var bf = brazierFlames[i];
          var flk = 1 + Math.sin(t * 14 + bf.phase) * 0.16;
          bf.out.scale.set(1, flk, 1);
          bf.out.rotation.y = t * 1.6 + bf.phase;
          bf.inn.scale.set(1, 0.92 + Math.cos(t * 18 + bf.phase) * 0.22, 1);
        }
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

      // Phase 3B.1 Proximity Interaction Ring cleanly outside basin collider (z = 2.25)
      interactTarget = { kind: 'event', x: 0, z: 2.25, radius: (NS.config && NS.config.INTERACT_EVENT_RANGE) || 3.0, label: '🗿 調查古碑 [F]' };
      addProximityInteractRing(0, 2.25, 0x38bdf8, 1.15);

      for (var ep = 0; ep < 6; ep++) {
        var epa = (ep / 6) * Math.PI * 2 + 0.52;
        var st = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.60, 2.5, 7), stoneMat);
        st.position.set(Math.cos(epa) * (arenaR - 0.5), 1.25, Math.sin(epa) * (arenaR - 0.5));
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

      variantUpdaters.push(function (t) {
        monoCrystal.rotation.y = t * (ambushReactive.active ? 4.8 : 1.5);
        monoCrystal.position.y = 5.18 + Math.sin(t * 2.8) * 0.18;
        springLight.intensity = (ambushReactive.active ? 4.2 : 3.2) + Math.sin(t * (ambushReactive.active ? 12 : 4)) * 0.45;
      });
    } else if (variant === 'ch1_merchant_camp') {
      // 5. 行商篷車營位: Compacted ochre dirt road w/ wagon ruts, woven warm carpet + boardwalk in front of solid tall stall + crates + weapon rack!
      var shopLantern = new THREE.PointLight(0xffb74d, 4.3, 21, 1.35);
      shopLantern.position.set(0, 3.0, -2.0);
      envGroup.add(shopLantern);
      addGroundDecal(THREE, tracker, envGroup, 0, -2.0, 5.0, 'soft_halo', 0xffa726, 0.30, 0.018);

      // Cozy Timber Boardwalk & Woven Red-Gold Merchant Carpet in front of the counter (walkable decorative floor!)
      var boardDeck = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.06, 2.5), woodMat);
      boardDeck.position.set(0, 0.02, -0.85); boardDeck.receiveShadow = true;
      var carpetMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.90 });
      var carpetTrimMat = new THREE.MeshStandardMaterial({ color: 0xe6b84c, roughness: 0.75 });
      var carpet = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.03, 1.85), carpetMat);
      carpet.position.set(0, 0.055, -0.85); carpet.receiveShadow = true;
      var carpetBorder = new THREE.Mesh(new THREE.BoxGeometry(4.02, 0.025, 2.04), carpetTrimMat);
      carpetBorder.position.set(0, 0.052, -0.85); carpetBorder.receiveShadow = true;
      envGroup.add(boardDeck, carpetBorder, carpet);

      // Solid Merchant Caravan Stall (registered 1:1 TALL collider so player stops cleanly in front of counter!)
      var stallGroup = new THREE.Group();
      stallGroup.position.set(0, 0, -3.4);
      var counter = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.05, 1.45), woodMat);
      counter.position.set(0, 0.52, 0.55); counter.castShadow = true;
      var backWall = new THREE.Mesh(new THREE.BoxGeometry(4.3, 2.4, 0.32), woodMat);
      backWall.position.set(0, 1.2, -0.35); backWall.castShadow = true;
      var postGeo = new THREE.CylinderGeometry(0.09, 0.11, 3.1, 6);
      var postCoords = [[-2.1, -0.4], [2.1, -0.4], [-2.1, 1.2], [2.1, 1.2]];
      for (var pc = 0; pc < postCoords.length; pc++) {
        var pst = new THREE.Mesh(postGeo, woodMat);
        pst.position.set(postCoords[pc][0], 1.55, postCoords[pc][1]);
        stallGroup.add(pst);
      }
      var canopyA = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.85 });
      var canopyB = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.85 });
      for (var stp = 0; stp < 5; stp++) {
        var strip = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.10, 2.35), stp % 2 === 0 ? canopyA : canopyB);
        strip.position.set(-1.92 + stp * 0.96, 3.15, 0.40);
        strip.rotation.x = 0.24; strip.castShadow = true;
        stallGroup.add(strip);
      }
      var lantGlass = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), new THREE.MeshBasicMaterial({ color: 0xffe082 }));
      lantGlass.position.set(0, 2.68, 1.25);
      var wheelMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.88 });
      var wheelL = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.10, 6, 12), wheelMat);
      wheelL.position.set(-2.45, 0.74, 0.15); wheelL.rotation.y = Math.PI * 0.5;
      var wheelR = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.10, 6, 12), wheelMat);
      wheelR.position.set(2.45, 0.74, 0.15); wheelR.rotation.y = Math.PI * 0.5;
      stallGroup.add(counter, backWall, lantGlass, wheelL, wheelR);
      envGroup.add(stallGroup);
      registerBoxObstacle(THREE, envGroup, obstacles, stallGroup, 'shop_stall', 'tall', 0.04);

      // Phase 3B.1 Proximity Interaction Ring cleanly on woven carpet outside counter collider (z = -0.65)
      interactTarget = { kind: 'shop', x: 0, z: -0.65, radius: (NS.config && NS.config.INTERACT_SHOP_RANGE) || 2.8, label: '🛒 逛商店 [F]' };
      addProximityInteractRing(0, -0.65, 0xffd54f, 1.22);

      // Stacked wooden crates (solid LOW obstacles!) & plump gold coin sacks on counter
      var sackMat = new THREE.MeshStandardMaterial({ color: 0xc29b61, roughness: 0.90 });
      var goldCoinMat = new THREE.MeshStandardMaterial({ color: 0xffd54f, emissive: 0xd97706, emissiveIntensity: 0.42, metalness: 0.82, roughness: 0.22 });
      var crateCoords = [[-3.7, -2.5, 0.45], [-4.5, -1.9, 0.45], [-4.0, -2.2, 1.30], [3.9, -2.4, 0.45]];
      for (var cr = 0; cr < crateCoords.length; cr++) {
        var crate = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.88, 0.92), woodMat);
        crate.position.set(crateCoords[cr][0], crateCoords[cr][2], crateCoords[cr][1]);
        crate.rotation.y = cr * 0.35; crate.castShadow = true;
        envGroup.add(crate);
        if (crateCoords[cr][2] < 0.8) registerBoxObstacle(THREE, envGroup, obstacles, crate, 'shop_crate_' + cr, 'low', 0.02);
      }
      for (var sk = 0; sk < 3; sk++) {
        var sack = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), sackMat);
        sack.scale.set(1.0, 1.15, 0.9);
        sack.position.set(-1.3 + sk * 0.55, 1.28, -2.85);
        var coins = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.12, 8), goldCoinMat);
        coins.position.set(-1.3 + sk * 0.55, 1.56, -2.85);
        envGroup.add(sack, coins);
      }

      // Weapon Display Rack (solid LOW obstacle!)
      var rackGroup = new THREE.Group();
      rackGroup.position.set(4.6, 0, -1.0); rackGroup.rotation.y = -0.45;
      var rackBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.14), woodMat); rackBar.position.y = 1.25;
      var rackLegL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.42), woodMat); rackLegL.position.set(-0.92, 0.72, 0);
      var rackLegR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.42), woodMat); rackLegR.position.set(0.92, 0.72, 0);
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

      variantUpdaters.push(function (t) {
        shopLantern.intensity = 4.1 + Math.sin(t * 5.4) * 0.35;
      });
    } else if (variant === 'ch1_shelter_fire') {
      // 6. 遺跡避風篝火: Dry forest gravel clearing + scorched pit + solid campfire (LOW) + solid stone benches (LOW) + barrels (LOW) + windbreak walls (TALL)!
      var campFire = createSculptedCampfireUnit(THREE, tracker, { scale: 0.96, lightIntensity: 5.0, lightDist: 21, emberCount: 16 });
      campFire.group.position.set(0, 0, -1.6);
      envGroup.add(campFire.group);
      registerCylinderObstacle(THREE, envGroup, obstacles, campFire.group, 'camp_fire_pit', 'low', 1.15, 0.70);

      // Phase 3B.1 Proximity Interaction Ring cleanly outside campfire stone pit (z = 0.55)
      interactTarget = { kind: 'camp', x: 0, z: 0.55, radius: (NS.config && NS.config.INTERACT_CAMP_RANGE) || 2.8, label: '🔥 營火休整 [F]' };
      addProximityInteractRing(0, 0.55, 0xffab40, 1.12);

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
      variantUpdaters.push(function (t, stepDt) { campFire.update(stepDt); });
    } else {
      // 7. 古樹聖心圓壇 (Boss Sanctum): Earth dais w/ giant radiating 3D roots & emerald energy veins + perimeter gnarled root pillars!
      var sanctumLight = new THREE.PointLight(0x34f57a, 3.4, 23, 1.35);
      sanctumLight.position.set(0, 4.4, -3.0);
      envGroup.add(sanctumLight);

      var barkPbrS = getProceduralPBRSet(THREE, 'bark_treant', tracker);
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

      // 4 Tactical interior ancient gnarled root buttress pillars framing the outer boss sanctum
      var buttressPos = [[-7.4, -4.8], [7.4, -4.8], [-7.4, 4.6], [7.4, 4.6]];
      for (var bp = 0; bp < buttressPos.length; bp++) {
        var bt = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.85, 3.2, 7), giantBarkMat);
        bt.position.set(buttressPos[bp][0], 1.6, buttressPos[bp][1]);
        bt.castShadow = true;
        envGroup.add(bt);
        registerCylinderObstacle(THREE, envGroup, obstacles, bt, 'boss_buttress_' + bp, 'tall', 0.82, 3.2);
      }

      // Organic sculpted 3D outer root knuckles tapering cleanly into the sinuous 12-root PBR floor!
      var veinMat = new THREE.MeshBasicMaterial({ color: 0x34f57a, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false, fog: false });
      for (var rv = 0; rv < 8; rv++) {
        var rva = (rv / 8) * Math.PI * 2 + 0.19;
        var spokeGrp = new THREE.Group();
        spokeGrp.rotation.y = NS.utils.dirToYaw(Math.cos(rva), Math.sin(rva));

        var outerRoot = new THREE.Mesh(new THREE.ConeGeometry(0.46, 3.8, 6), giantBarkMat);
        outerRoot.rotation.x = -Math.PI * 0.44;
        outerRoot.scale.set(1.15, 1.0, 0.48);
        outerRoot.position.set(0, 0.24, arenaR - 1.3);
        outerRoot.castShadow = true;

        var veinDot = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.46, 12), veinMat);
        veinDot.rotation.x = -Math.PI * 0.5;
        veinDot.position.set(0, 0.036, arenaR - 3.6);

        spokeGrp.add(outerRoot, veinDot);
        envGroup.add(spokeGrp);
      }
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

    // High-Contrast Unlit Bright-Rimmed Bubbling Toxic Pools
    var hazards = [];
    var poolBubbles = [];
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
          var bub = new THREE.Mesh(bubGeo, bubMat);
          var ba2 = bk * 2.1 + hIdx;
          bub.position.set(hp.x + Math.cos(ba2) * (hp.r * 0.45), 0.08, hp.z + Math.sin(ba2) * (hp.r * 0.45));
          bub.userData = { phase: bk * 1.4 + hIdx * 0.9 };
          envGroup.add(bub);
          poolBubbles.push(bub);
        }
        hazards.push({ type: 'slow_poison', x: hp.x, z: hp.z, radius: hp.r, slowFactor: 0.65, dps: 4 });
      }
    }

    // Floating firefly / spirit dust motes
    var motes = [];
    var moteGeo = tracker
      ? tracker.getSharedGeo('forestMote', function () { return new THREE.OctahedronGeometry(0.068, 0); })
      : new THREE.OctahedronGeometry(0.068, 0);
    var moteCol = variant === 'ch1_spirit_altar' ? 0x38d9ff : (variant === 'ch1_ancient_spring' ? 0x7dd3fc : (variant === 'ch1_merchant_camp' || variant === 'ch1_shelter_fire' ? 0xffd54f : 0xd9f99d));
    var moteMat = new THREE.MeshBasicMaterial({ color: moteCol, transparent: true, opacity: 0.80 });
    for (var fm = 0; fm < 14; fm++) {
      var mote = new THREE.Mesh(moteGeo, moteMat);
      var ma = (fm / 14) * Math.PI * 2;
      var mr = 3.5 + (fm % 4) * 2.2;
      mote.position.set(Math.cos(ma) * mr, 1.2 + (fm % 3) * 0.9, Math.sin(ma) * mr);
      mote.userData = { baseY: mote.position.y, phase: fm * 0.85 };
      envGroup.add(mote);
      motes.push(mote);
    }

    // Dual-ring spinning archway portal (side pillars registered as tall obstacles; center archway open to walk into!)
    var portalGroup = new THREE.Group();
    portalGroup.position.set(0, 0, -10.2);
    var archL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 3.3, 0.52), stoneMat);
    archL.position.set(-1.38, 1.65, 0);
    var archR = new THREE.Mesh(new THREE.BoxGeometry(0.48, 3.3, 0.52), stoneMat);
    archR.position.set(1.38, 1.65, 0);
    var lintel = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.48, 0.58), stoneMat);
    lintel.position.set(0, 3.25, 0);
    var portalCore = new THREE.Group();
    portalCore.position.set(0, 1.55, 0);
    var pDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.12, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78, side: THREE.DoubleSide })
    );
    var pRingOuter = new THREE.Mesh(
      new THREE.RingGeometry(1.02, 1.24, 20),
      new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.94, side: THREE.DoubleSide })
    );
    portalCore.add(pDisc, pRingOuter);
    portalCore.visible = false;
    portalGroup.add(archL, archR, lintel, portalCore);
    envGroup.add(portalGroup);
    registerBoxObstacle(THREE, envGroup, obstacles, archL, 'portal_arch_L', 'tall', 0);
    registerBoxObstacle(THREE, envGroup, obstacles, archR, 'portal_arch_R', 'tall', 0);

    scene.add(envGroup);
    if (tracker) tracker.track(envGroup);

    var clock = 0;
    function setPortalOpen(open) { portalCore.visible = !!open; }
    function setAmbushState(isAmbush) {
      if (ambushReactive) ambushReactive.apply(!!isAmbush);
      if (isAmbush && interactRingGroup) interactRingGroup.visible = false;
    }
    function setInteractRingVisible(vis) {
      if (interactRingGroup) interactRingGroup.visible = !!vis;
    }

    function update(dt) {
      clock += dt;
      if (portalCore.visible) {
        pRingOuter.rotation.z = clock * 2.8;
        var sc = 0.94 + Math.sin(clock * 6) * 0.07;
        portalCore.scale.set(sc, sc, 1);
      }
      for (var bi = 0; bi < poolBubbles.length; bi++) {
        var b = poolBubbles[bi];
        var prog = (clock * 0.9 + b.userData.phase) % 1.0;
        b.position.y = 0.04 + prog * 0.34;
        var bs = Math.sin(prog * Math.PI) * 1.15;
        b.scale.set(bs, bs, bs);
      }
      for (var mi = 0; mi < motes.length; mi++) {
        var m = motes[mi];
        m.position.y = m.userData.baseY + Math.sin(clock * 1.6 + m.userData.phase) * 0.35;
        m.rotation.y = clock * 2.2;
      }
      for (var ui = 0; ui < variantUpdaters.length; ui++) {
        variantUpdaters[ui](clock, dt);
      }
    }

    function dispose() {
      if (tracker) tracker.release(envGroup);
      else { scene.remove(envGroup); disposeObject3D(envGroup); }
    }

    return {
      group: envGroup,
      sceneVariant: variant,
      sceneName: meta.name,
      hazards: hazards,
      obstacles: obstacles,
      interactTarget: interactTarget,
      portalPos: { x: 0, z: -10.2 },
      setPortalOpen: setPortalOpen,
      setAmbushState: setAmbushState,
      setInteractRingVisible: setInteractRingVisible,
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
    registerGlbLoader: registerGlbLoader,
    createDisposableTracker: createDisposableTracker,
    createTrainingDummyRig: createTrainingDummyRig,
    createEnemyRig: createEnemyRig,
    createTelegraphMesh: createTelegraphMesh,
    createGroundRelicMesh: createGroundRelicMesh,
    createCampfireLobbyScene: createCampfireLobbyScene,
    createChapterRoomScene: createChapterRoomScene,
    disposeObject3D: disposeObject3D
  };
})();
