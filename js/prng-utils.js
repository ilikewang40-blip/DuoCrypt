(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS) {
    throw new Error('config.js must load before prng-utils.js');
  }

  var _seed = 20261201;
  var _state = _seed >>> 0;
  var _step = 0;

  function mulberry32Next() {
    _state = (_state + 0x6d2b79f5) >>> 0;
    var t = Math.imul(_state ^ (_state >>> 15), 1 | _state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    _step += 1;
    if (NS.state) {
      NS.state.prngStep = _step;
    }
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function initPrng(seed, step) {
    _seed = (seed >>> 0) || 1;
    _state = _seed;
    _step = 0;
    if (NS.state) {
      NS.state.matchSeed = _seed;
      NS.state.prngStep = 0;
    }
    var targetStep = Math.max(0, (step | 0) || 0);
    for (var i = 0; i < targetStep; i++) {
      mulberry32Next();
    }
    return { seed: _seed, step: _step };
  }

  function prng() {
    return mulberry32Next();
  }

  function prngRange(min, max) {
    return min + (max - min) * mulberry32Next();
  }

  function prngInt(min, max) {
    var lo = Math.ceil(min);
    var hi = Math.floor(max);
    return lo + Math.floor(mulberry32Next() * (hi - lo + 1));
  }

  function prngPick(arr) {
    if (!arr || !arr.length) return null;
    return arr[Math.floor(mulberry32Next() * arr.length)];
  }

  function prngShuffle(arr) {
    var out = Array.isArray(arr) ? arr.slice() : [];
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(mulberry32Next() * (i + 1));
      var tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function prngWeightedPick(items, weightFn) {
    if (!items || !items.length) return null;
    var total = 0;
    var weights = new Array(items.length);
    for (var i = 0; i < items.length; i++) {
      var w = Math.max(0, Number(weightFn(items[i], i)) || 0);
      weights[i] = w;
      total += w;
    }
    if (total <= 0) return items[0];
    var r = mulberry32Next() * total;
    for (var k = 0; k < items.length; k++) {
      r -= weights[k];
      if (r <= 0) return items[k];
    }
    return items[items.length - 1];
  }

  function getPrngState() {
    return { seed: _seed, step: _step };
  }

  function quantizePos(value) {
    return Math.round(value * 100);
  }

  function dequantizePos(quantized) {
    return quantized / 100;
  }

  var HTML_ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
      return HTML_ESCAPE_MAP[ch];
    });
  }

  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function sha256Fallback(asciiStr) {
    var utf8 = unescape(encodeURIComponent(asciiStr));
    var words = [];
    var bitLen = utf8.length * 8;
    for (var i = 0; i < utf8.length; i++) {
      words[i >> 2] |= utf8.charCodeAt(i) << (24 - (i % 4) * 8);
    }
    words[bitLen >> 5] |= 0x80 << (24 - (bitLen % 32));
    words[((bitLen + 64 >> 9) << 4) + 15] = bitLen;

    var h = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    var w = new Array(64);
    for (var j = 0; j < words.length; j += 16) {
      var a = h[0], b = h[1], c = h[2], d = h[3];
      var e = h[4], f = h[5], g = h[6], hh = h[7];
      for (var t = 0; t < 64; t++) {
        if (t < 16) {
          w[t] = words[j + t] | 0;
        } else {
          var s0 = ((w[t - 15] >>> 7) | (w[t - 15] << 25)) ^ ((w[t - 15] >>> 18) | (w[t - 15] << 14)) ^ (w[t - 15] >>> 3);
          var s1 = ((w[t - 2] >>> 17) | (w[t - 2] << 15)) ^ ((w[t - 2] >>> 19) | (w[t - 2] << 13)) ^ (w[t - 2] >>> 10);
          w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
        }
        var ch = (e & f) ^ (~e & g);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var temp1 = (hh + S1 + ch + SHA256_K[t] + w[t]) | 0;
        var temp2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    var hex = '';
    for (var k = 0; k < 8; k++) {
      hex += ('00000000' + (h[k] >>> 0).toString(16)).slice(-8);
    }
    return hex;
  }

  function sha256Hex(str) {
    var input = String(str == null ? '' : str);
    if (window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined') {
      var bytes = new TextEncoder().encode(input);
      return window.crypto.subtle.digest('SHA-256', bytes).then(function (buf) {
        var arr = new Uint8Array(buf);
        var out = '';
        for (var i = 0; i < arr.length; i++) {
          out += ('0' + arr[i].toString(16)).slice(-2);
        }
        return out;
      }).catch(function () {
        return sha256Fallback(input);
      });
    }
    return Promise.resolve(sha256Fallback(input));
  }

  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function normalizeAngle(rad) {
    var a = rad % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function lerpAngle(a, b, t) {
    var diff = normalizeAngle(b - a);
    return a + diff * clamp(t, 0, 1);
  }

  // Canonical single-source orientation conversion for +Z forward models & XZ ground plane
  function dirToYaw(dx, dz) {
    return Math.atan2(dx, dz);
  }

  function yawToDir(yaw) {
    return { x: Math.sin(yaw), z: Math.cos(yaw) };
  }

  function angleDiffDeg(yawA, yawB) {
    return Math.abs(normalizeAngle(yawA - yawB)) * (180 / Math.PI);
  }

  function dist2D(x1, z1, x2, z2) {
    var dx = x2 - x1;
    var dz = z2 - z1;
    return Math.sqrt(dx * dx + dz * dz);
  }

  NS.utils.initPrng = initPrng;
  NS.utils.prng = prng;
  NS.utils.prngRange = prngRange;
  NS.utils.prngInt = prngInt;
  NS.utils.prngPick = prngPick;
  NS.utils.prngShuffle = prngShuffle;
  NS.utils.prngWeightedPick = prngWeightedPick;
  NS.utils.getPrngState = getPrngState;
  NS.utils.quantizePos = quantizePos;
  NS.utils.dequantizePos = dequantizePos;
  NS.utils.escapeHtml = escapeHtml;
  NS.utils.sha256Hex = sha256Hex;
  NS.utils.clamp = clamp;
  NS.utils.lerp = lerp;
  NS.utils.normalizeAngle = normalizeAngle;
  NS.utils.lerpAngle = lerpAngle;
  NS.utils.dirToYaw = dirToYaw;
  NS.utils.yawToDir = yawToDir;
  NS.utils.angleDiffDeg = angleDiffDeg;
  NS.utils.dist2D = dist2D;

  initPrng(NS.state.matchSeed, 0);
})();
