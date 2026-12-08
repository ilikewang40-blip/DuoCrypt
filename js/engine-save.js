(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.config || !NS.engine) {
    throw new Error('config.js must load before engine-save.js');
  }

  var HANDLE_RE = /^[a-zA-Z0-9_\u4e00-\u9fff-]{2,20}$/;
  var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var BACKUP_PREFIX = 'DC2:';
  var LEGACY_BACKUP_PREFIX = 'DC1:';
  var TARGET_SAVE_VERSION = (NS.config && NS.config.SAVE_VERSION) || 2;
  var LIVE_SAVE_EPOCH = (NS.config && NS.config.LIVE_SAVE_EPOCH) || 1;
  var LEGACY_TEST_KEYS = ['duocrypt_meta_save_v0', 'duocrypt_debug_save', 'duocrypt_test_save', 'duocrypt_save_legacy'];
  var ALL_WEAPON_IDS = ['melee_shield', 'melee_greatsword', 'melee_dualblade', 'ranged_longbow', 'ranged_crossbow', 'ranged_magicbow'];

  var _memoryStore = null;
  var _storageMode = 'localStorage';
  var _lastSyncTs = 0;
  var _lastSyncStatus = '本機離線優先（未同步）';
  var _cloudSyncState = 'unbound'; // 'unbound' | 'synced' | 'syncing' | 'offline' | 'pending'
  var _cloudAutoTimer = 0;
  var _cloudSyncInFlight = false;
  var _pendingAutoUpload = false;
  var _pendingAutoReason = '';
  var _lastCloudSnapshot = null;
  var _cloudTransportOverride = null;
  var _credMemoryFallback = null;
  var _syncStatusListeners = [];
  var _lifecycleBound = false;

  // ==================== 1. PURE JS DETERMINISTIC SHA-256 (FIPS 180-4) + WEB CRYPTO DUAL-MODE ====================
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

  function stringToUtf8Bytes(str) {
    var s = String(str || '');
    if (typeof TextEncoder !== 'undefined') {
      return Array.prototype.slice.call(new TextEncoder().encode(s));
    }
    var bytes = [];
    for (var i = 0; i < s.length; i++) {
      var cp = s.charCodeAt(i);
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
        var lo = s.charCodeAt(i + 1);
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          cp = 0x10000 + (((cp - 0xd800) << 10) | (lo - 0xdc00));
          i += 1;
        }
      }
      if (cp < 0x80) {
        bytes.push(cp);
      } else if (cp < 0x800) {
        bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      } else if (cp < 0x10000) {
        bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      }
    }
    return bytes;
  }

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256Pure(inputStr) {
    var bytes = stringToUtf8Bytes(inputStr);
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);

    var hiLen = Math.floor(bitLen / 0x100000000);
    var loLen = bitLen >>> 0;
    bytes.push((hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff);
    bytes.push((loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff);

    var h0 = 0x6a09e667;
    var h1 = 0xbb67ae85;
    var h2 = 0x3c6ef372;
    var h3 = 0xa54ff53a;
    var h4 = 0x510e527f;
    var h5 = 0x9b05688c;
    var h6 = 0x1f83d9ab;
    var h7 = 0x5be0cd19;

    var w = new Array(64);
    for (var offset = 0; offset < bytes.length; offset += 64) {
      for (var i = 0; i < 16; i++) {
        var j = offset + i * 4;
        w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
      }
      for (var k = 16; k < 64; k++) {
        var s0 = rotr(w[k - 15], 7) ^ rotr(w[k - 15], 18) ^ (w[k - 15] >>> 3);
        var s1 = rotr(w[k - 2], 17) ^ rotr(w[k - 2], 19) ^ (w[k - 2] >>> 10);
        w[k] = (w[k - 16] + s0 + w[k - 7] + s1) >>> 0;
      }

      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (var r = 0; r < 64; r++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + SHA256_K[r] + w[r]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;

        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
      h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0;
      h7 = (h7 + h) >>> 0;
    }

    var words = [h0, h1, h2, h3, h4, h5, h6, h7];
    var hex = '';
    for (var wi = 0; wi < words.length; wi++) {
      var part = words[wi].toString(16);
      while (part.length < 8) part = '0' + part;
      hex += part;
    }
    return hex;
  }

  function sha256Async(inputStr) {
    var text = String(inputStr || '');
    try {
      if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === 'function' && typeof Uint8Array !== 'undefined') {
        var byteArr = new Uint8Array(stringToUtf8Bytes(text));
        return window.crypto.subtle.digest('SHA-256', byteArr).then(function (buf) {
          var view = new Uint8Array(buf);
          var out = '';
          for (var i = 0; i < view.length; i++) {
            var h = view[i].toString(16);
            out += (h.length < 2 ? '0' + h : h);
          }
          return out;
        }).catch(function () {
          return sha256Pure(text);
        });
      }
    } catch (_e) {}
    return Promise.resolve(sha256Pure(text));
  }

  function hashPasscode(handle, passcode) {
    var cleanHandle = String(handle || '').trim();
    var cleanPass = String(passcode || '');
    return sha256Async('duocrypt:v1:' + cleanHandle + ':' + cleanPass);
  }

  // ==================== 2. SAVE VERSION 2 MIGRATION & ANTI-TAMPER SANITIZER ====================
  function clampInt(val, minV, maxV, fallback) {
    var n = Number(val);
    if (!Number.isFinite(n)) return fallback !== undefined ? fallback : minV;
    var rounded = Math.floor(n);
    if (rounded < minV) return minV;
    if (rounded > maxV) return maxV;
    return rounded;
  }

  function isValidHandle(str) {
    return typeof str === 'string' && HANDLE_RE.test(str.trim());
  }

  function sanitizeDisplayName(raw) {
    var defName = (NS.config && NS.config.DEFAULT_DISPLAY_NAME) || '無名旅人';
    var maxLen = (NS.config && NS.config.DISPLAY_NAME_MAX_LEN) || 12;
    if (typeof raw !== 'string') return defName;
    var clean = raw
      .replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, '')
      .replace(/<[^>]*>/g, '')
      .replace(/[<>]/g, '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim();
    if (!clean) return defName;
    var chars = Array.from ? Array.from(clean) : clean.split('');
    var sliced = chars.slice(0, maxLen).join('').trim();
    return sliced || defName;
  }

  function setDisplayName(raw) {
    var clean = sanitizeDisplayName(raw);
    if (!NS.state.meta) NS.state.meta = NS.createDefaultMetaSave();
    NS.state.meta.displayName = clean;
    if (NS.state.player) NS.state.player.name = clean;
    bumpSaveRevision(NS.state.meta);
    saveLocal(NS.state.meta);
    scheduleAutoCloudUpload('display_name');
    if (NS.engine.net && NS.engine.net.syncLocalProfile) {
      NS.engine.net.syncLocalProfile();
    }
    return { ok: true, displayName: clean };
  }

  function sanitizeChapterList(arr, validChapters) {
    var cleanArr = [];
    if (!Array.isArray(arr)) return cleanArr;
    for (var ci = 0; ci < arr.length; ci++) {
      var cid = arr[ci];
      if (typeof cid === 'string' && validChapters[cid] && cleanArr.indexOf(cid) === -1) {
        cleanArr.push(cid);
      }
    }
    return cleanArr;
  }

  function createFreshSave() {
    var fresh = NS.createDefaultMetaSave();
    fresh.saveVersion = TARGET_SAVE_VERSION;
    fresh.saveEpoch = LIVE_SAVE_EPOCH;
    fresh.saveRevision = 0;
    fresh.updatedAt = null;
    fresh.hasPlayed = false;
    return fresh;
  }

  function getTotalTalentLevels(meta) {
    if (!meta || !meta.talents || typeof meta.talents !== 'object') return 0;
    var sum = 0;
    var keys = Object.keys(meta.talents);
    for (var i = 0; i < keys.length; i++) {
      var v = Number(meta.talents[keys[i]]);
      if (Number.isFinite(v) && v > 0) sum += Math.floor(v);
    }
    return sum;
  }

  function calcSaveProgressScore(meta) {
    if (!meta || typeof meta !== 'object') return 0;
    var score = 0;
    var cur = meta.currencies || {};
    score += Math.max(0, Number(cur.crystal) || 0) +
      Math.max(0, Number(cur.melee_seal) || 0) +
      Math.max(0, Number(cur.ranged_glyph) || 0);
    score += getTotalTalentLevels(meta) * 100;
    score += Math.max(0, (Number(meta.unlockedDifficulty) || 1) - 1) * 500;
    score += Math.max(0, (Number(meta.unlockedChapter) || 1) - 1) * 150;
    var cc = meta.clearedChapters || {};
    var dk = ['diff_1', 'diff_2', 'diff_3'];
    for (var i = 0; i < dk.length; i++) {
      if (Array.isArray(cc[dk[i]])) score += cc[dk[i]].length * 120;
    }
    var wc = meta.weaponClears || {};
    for (var wi = 0; wi < ALL_WEAPON_IDS.length; wi++) {
      var ww = wc[ALL_WEAPON_IDS[wi]];
      if (!ww || typeof ww !== 'object') continue;
      for (var d2 = 0; d2 < dk.length; d2++) {
        if (Array.isArray(ww[dk[d2]])) score += ww[dk[d2]].length * 80;
      }
    }
    var cos = meta.cosmetics || {};
    if (Array.isArray(cos.unlockedSkins) && cos.unlockedSkins.length > 1) {
      score += (cos.unlockedSkins.length - 1) * 140;
    }
    if (meta.weaponAuraUnlocked) score += 300;
    if (Array.isArray(meta.achievements)) score += meta.achievements.length * 90;
    var st = meta.stats || {};
    score += Math.max(0, Number(st.totalClears) || 0) * 120 +
      Math.max(0, Number(st.totalRuns) || 0) * 15 +
      Math.min(200, Math.max(0, Number(st.totalKills) || 0));
    return Math.floor(score);
  }

  function summarizeSaveCompact(meta) {
    if (!meta || typeof meta !== 'object') return null;
    var clean = sanitizeMetaSave(meta, { fromCloud: true });
    return {
      talentTotal: getTotalTalentLevels(clean),
      unlockedDifficulty: clean.unlockedDifficulty || 1,
      crystal: (clean.currencies && clean.currencies.crystal) || 0,
      meleeSeal: (clean.currencies && clean.currencies.melee_seal) || 0,
      rangedGlyph: (clean.currencies && clean.currencies.ranged_glyph) || 0,
      saveRevision: clean.saveRevision || 0,
      score: calcSaveProgressScore(clean),
      updatedAt: clean.cloudUpdatedAt || clean.updatedAt || null
    };
  }

  function bumpSaveRevision(metaOverride) {
    var m = metaOverride || NS.state.meta;
    if (m && typeof m === 'object') {
      m.saveRevision = clampInt(m.saveRevision, 0, 99999998, 0) + 1;
      m.updatedAt = new Date().toISOString();
      if (!Number.isFinite(Number(m.saveEpoch)) || Math.floor(Number(m.saveEpoch)) < LIVE_SAVE_EPOCH) {
        m.saveEpoch = LIVE_SAVE_EPOCH;
      }
    }
    return m;
  }

  function isDebugSaveIsolated() {
    var cfg = NS.config;
    if (!cfg || !cfg.IS_LOCAL_DEV || !cfg.flags) return false;
    return !!(cfg.flags.debug && !cfg.flags.smoketest && !cfg.flags.layoutaudit);
  }

  function hasMeaningfulProgress(meta) {
    if (!meta || typeof meta !== 'object') return false;
    var cur = meta.currencies || {};
    if ((cur.crystal || 0) > 0 || (cur.melee_seal || 0) > 0 || (cur.ranged_glyph || 0) > 0) return true;
    if ((meta.unlockedChapter || 1) > 1 || (meta.unlockedDifficulty || 1) > 1) return true;
    var cc = meta.clearedChapters || {};
    if ((cc.diff_1 && cc.diff_1.length > 0) || (cc.diff_2 && cc.diff_2.length > 0) || (cc.diff_3 && cc.diff_3.length > 0)) return true;
    var st = meta.stats || {};
    if ((st.totalRuns || 0) > 0 || (st.totalClears || 0) > 0 || (st.totalKills || 0) > 0) return true;
    if (Array.isArray(meta.achievements) && meta.achievements.length > 0) return true;
    var tals = meta.talents || {};
    var tKeys = Object.keys(tals);
    for (var ti = 0; ti < tKeys.length; ti++) {
      if ((tals[tKeys[ti]] || 0) > 0) return true;
    }
    var cos = meta.cosmetics || {};
    if (Array.isArray(cos.unlockedSkins) && cos.unlockedSkins.length > 1) return true;
    return false;
  }

  function markHasPlayed(metaOverride) {
    var m = metaOverride || NS.state.meta;
    if (m && typeof m === 'object') {
      m.hasPlayed = true;
      if (!Number.isFinite(Number(m.saveEpoch)) || Math.floor(Number(m.saveEpoch)) < LIVE_SAVE_EPOCH) {
        m.saveEpoch = LIVE_SAVE_EPOCH;
      }
    }
    return m;
  }

  function sanitizeMetaSave(raw, opts) {
    var o = opts || {};
    var base = createFreshSave();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return base;
    }

    var metaData = NS.data && NS.data.meta;
    var rawVer = Number(raw.saveVersion);
    var isLegacyV1 = (!Number.isFinite(rawVer) || Math.floor(rawVer) < 2);
    var rawEpoch = Number(raw.saveEpoch);
    base.saveEpoch = (Number.isFinite(rawEpoch) && Math.floor(rawEpoch) >= LIVE_SAVE_EPOCH)
      ? Math.floor(rawEpoch)
      : LIVE_SAVE_EPOCH;
    base.saveRevision = clampInt(raw.saveRevision, 0, 99999999, 0);
    if (typeof raw.updatedAt === 'string' && raw.updatedAt.length <= 48) {
      base.updatedAt = raw.updatedAt;
    }

    // Always preserve playerHandle, displayName, cloudUpdatedAt, basic appearance colors & control/audio settings
    if (typeof raw.playerHandle === 'string' && HANDLE_RE.test(raw.playerHandle.trim())) {
      base.playerHandle = raw.playerHandle.trim();
    }
    base.displayName = sanitizeDisplayName(raw.displayName);
    if (typeof raw.cloudUpdatedAt === 'string' && raw.cloudUpdatedAt.length <= 48) {
      base.cloudUpdatedAt = raw.cloudUpdatedAt;
    }

    var rSet = (raw.settings && typeof raw.settings === 'object') ? raw.settings : {};
    base.settings.volume = clampInt(rSet.volume, 0, 100, 72);
    base.settings.muted = !!rSet.muted;

    var rCos = (raw.cosmetics && typeof raw.cosmetics === 'object') ? raw.cosmetics : {};
    base.cosmetics.gender = rCos.gender === 'female' ? 'female' : 'male';
    base.cosmetics.hairColor = (typeof rCos.hairColor === 'string' && HEX_COLOR_RE.test(rCos.hairColor)) ? rCos.hairColor : base.cosmetics.hairColor;
    base.cosmetics.outfitColor = (typeof rCos.outfitColor === 'string' && HEX_COLOR_RE.test(rCos.outfitColor)) ? rCos.outfitColor : base.cosmetics.outfitColor;

    // Preserve target saveVersion (additive-only for saveVersion >= 2 AND ALL cloud saves; legacy local v1 resets obsolete dust/core/coin fields)
    base.saveVersion = Math.max(TARGET_SAVE_VERSION, Number.isFinite(rawVer) ? Math.floor(rawVer) : TARGET_SAVE_VERSION);
    if (isLegacyV1 && !o.forceAdditive && !o.fromCloud) {
      base.saveVersion = TARGET_SAVE_VERSION;
      base.hasPlayed = false;
      return base;
    }

    // Currencies (v2: crystal, melee_seal, ranged_glyph)
    var rc = (raw.currencies && typeof raw.currencies === 'object') ? raw.currencies : {};
    base.currencies.crystal = clampInt(rc.crystal, 0, 999999, 0);
    base.currencies.melee_seal = clampInt(rc.melee_seal, 0, 999999, 0);
    base.currencies.ranged_glyph = clampInt(rc.ranged_glyph, 0, 999999, 0);

    base.unlockedChapter = clampInt(raw.unlockedChapter, 1, 3, 1);
    base.unlockedDifficulty = clampInt(raw.unlockedDifficulty, 1, 3, 1);

    // Cleared chapters per difficulty
    var validChapters = (NS.data && NS.data.chapters && NS.data.chapters.chapters) ? NS.data.chapters.chapters : { ch1_mist: true, ch2_forge: true, ch3_void: true };
    var diffKeys = ['diff_1', 'diff_2', 'diff_3'];
    if (raw.clearedChapters && typeof raw.clearedChapters === 'object') {
      for (var di = 0; di < diffKeys.length; di++) {
        base.clearedChapters[diffKeys[di]] = sanitizeChapterList(raw.clearedChapters[diffKeys[di]], validChapters);
      }
    }

    // Per-weapon cleared chapters per difficulty (drives 18 mastery skins!)
    if (raw.weaponClears && typeof raw.weaponClears === 'object') {
      for (var wi = 0; wi < ALL_WEAPON_IDS.length; wi++) {
        var wid = ALL_WEAPON_IDS[wi];
        var rawW = raw.weaponClears[wid];
        if (rawW && typeof rawW === 'object') {
          for (var d2 = 0; d2 < diffKeys.length; d2++) {
            base.weaponClears[wid][diffKeys[d2]] = sanitizeChapterList(rawW[diffKeys[d2]], validChapters);
          }
        }
      }
    }

    // Talents: strictly valid v2 IDs clamped [0..maxLevel] (strips ghost IDs, NaN, negative, overflow)
    var rt = (raw.talents && typeof raw.talents === 'object') ? raw.talents : {};
    if (metaData && metaData.talentIds) {
      for (var ti = 0; ti < metaData.talentIds.length; ti++) {
        var tid = metaData.talentIds[ti];
        var tDef = metaData.talents[tid];
        base.talents[tid] = clampInt(rt[tid], 0, tDef ? tDef.maxLevel : 5, 0);
      }
    }

    // Active Keystones (direct click switching without resetting T1)
    var rak = (raw.activeKeystones && typeof raw.activeKeystones === 'object') ? raw.activeKeystones : {};
    var validTalents = (metaData && metaData.talents) || {};
    if (typeof rak.common_t3 === 'string' && validTalents[rak.common_t3] && validTalents[rak.common_t3].keystoneGroup === 'common_t3') {
      base.activeKeystones.common_t3 = rak.common_t3;
    }
    if (typeof rak.melee_t2 === 'string' && validTalents[rak.melee_t2] && validTalents[rak.melee_t2].keystoneGroup === 'melee_t2') {
      base.activeKeystones.melee_t2 = rak.melee_t2;
    }
    if (typeof rak.ranged_t2 === 'string' && validTalents[rak.ranged_t2] && validTalents[rak.ranged_t2].keystoneGroup === 'ranged_t2') {
      base.activeKeystones.ranged_t2 = rak.ranged_t2;
    }
    var meleeWeps = ['melee_shield', 'melee_greatsword', 'melee_dualblade'];
    if (rak.melee_t3 && typeof rak.melee_t3 === 'object') {
      for (var m3 = 0; m3 < meleeWeps.length; m3++) {
        var mw = meleeWeps[m3];
        var mId = rak.melee_t3[mw];
        if (typeof mId === 'string' && validTalents[mId] && validTalents[mId].weaponId === mw && validTalents[mId].tier === 3) {
          base.activeKeystones.melee_t3[mw] = mId;
        }
      }
    }
    var rangedWeps = ['ranged_longbow', 'ranged_crossbow', 'ranged_magicbow'];
    if (rak.ranged_t3 && typeof rak.ranged_t3 === 'object') {
      for (var r3 = 0; r3 < rangedWeps.length; r3++) {
        var rw = rangedWeps[r3];
        var rId = rak.ranged_t3[rw];
        if (typeof rId === 'string' && validTalents[rId] && validTalents[rId].weaponId === rw && validTalents[rId].tier === 3) {
          base.activeKeystones.ranged_t3[rw] = rId;
        }
      }
    }

    // Stats: strictly finite clamped integers
    var rs = (raw.stats && typeof raw.stats === 'object') ? raw.stats : {};
    base.stats.totalRuns = clampInt(rs.totalRuns, 0, 999999, 0);
    base.stats.totalClears = clampInt(rs.totalClears, 0, 999999, 0);
    base.stats.totalKills = clampInt(rs.totalKills, 0, 9999999, 0);
    base.stats.totalPoiseBreaks = clampInt(rs.totalPoiseBreaks, 0, 999999, 0);
    base.stats.meleeClears = clampInt(rs.meleeClears, 0, 999999, 0);
    base.stats.rangedClears = clampInt(rs.rangedClears, 0, 999999, 0);
    base.stats.bestNoHitRooms = clampInt(rs.bestNoHitRooms, 0, 999, 0);
    base.stats.maxLevelReached = clampInt(rs.maxLevelReached, 1, 99, 1);
    base.stats.maxRelicsHeld = clampInt(rs.maxRelicsHeld, 0, 6, 0);
    base.stats.highestDiffCleared = clampInt(rs.highestDiffCleared, 0, 3, 0);

    // Achievements: strictly intersect with valid ACHIEVEMENT_MAP
    var validAchMap = (metaData && metaData.achievementMap) || {};
    var rawAchs = Array.isArray(raw.achievements) ? raw.achievements : [];
    for (var ai = 0; ai < rawAchs.length; ai++) {
      var aid = rawAchs[ai];
      if (typeof aid === 'string' && validAchMap[aid] && base.achievements.indexOf(aid) === -1) {
        base.achievements.push(aid);
      }
    }

    // Cosmetics & 18 Weapon-Branch Skins + Difficulty III Universal Weapon Aura
    var validSkins = (metaData && metaData.skins) || { skin_default: true };
    var unlockedSet = ['skin_default'];
    var rawUnlocked = Array.isArray(rCos.unlockedSkins) ? rCos.unlockedSkins : [];
    for (var si = 0; si < rawUnlocked.length; si++) {
      var sid = rawUnlocked[si];
      if (typeof sid === 'string' && validSkins[sid] && unlockedSet.indexOf(sid) === -1) {
        unlockedSet.push(sid);
      }
    }
    base.cosmetics.unlockedSkins = unlockedSet;

    // Per-weapon equipped skins
    var rawEqByB = (rCos.equippedByBranch && typeof rCos.equippedByBranch === 'object') ? rCos.equippedByBranch : {};
    for (var bi = 0; bi < ALL_WEAPON_IDS.length; bi++) {
      var bWid = ALL_WEAPON_IDS[bi];
      var bSkin = rawEqByB[bWid];
      if (typeof bSkin === 'string' && unlockedSet.indexOf(bSkin) !== -1 && validSkins[bSkin] && (!validSkins[bSkin].weaponId || validSkins[bSkin].weaponId === bWid)) {
        base.cosmetics.equippedByBranch[bWid] = bSkin;
      } else {
        base.cosmetics.equippedByBranch[bWid] = 'skin_default';
      }
    }

    var rawEq = typeof raw.equippedSkin === 'string' ? raw.equippedSkin : (typeof rCos.equippedSkin === 'string' ? rCos.equippedSkin : 'skin_default');
    var finalSkin = unlockedSet.indexOf(rawEq) !== -1 ? rawEq : 'skin_default';
    base.equippedSkin = finalSkin;
    base.cosmetics.equippedSkin = finalSkin;

    base.weaponAuraUnlocked = !!raw.weaponAuraUnlocked || (base.clearedChapters.diff_3.length >= 3);
    base.weaponAuraEnabled = base.weaponAuraUnlocked && !!raw.weaponAuraEnabled;
    base.hasPlayed = !!raw.hasPlayed || hasMeaningfulProgress(base);

    return base;
  }

  // ==================== 2B. PERMANENT ADDITIVE-ONLY MIGRATION & UNION MERGE ENGINE ====================
  function getBackupKey() {
    return (NS.config && NS.config.SAVE_BACKUP_KEY) || 'duocrypt_save_backup';
  }

  function writeSaveBackup(rawSerialized) {
    if (!rawSerialized) return false;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(getBackupKey(), String(rawSerialized));
        return true;
      }
    } catch (_e) {}
    return false;
  }

  function migrateSaveData(raw, opts) {
    var o = opts || {};
    var targetVer = (typeof o.targetVersion === 'number' && o.targetVersion >= TARGET_SAVE_VERSION)
      ? Math.floor(o.targetVersion)
      : TARGET_SAVE_VERSION;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { meta: createFreshSave(), migrated: false, backupWritten: false };
    }
    var oldVer = Number(raw.saveVersion);
    var needsUpgrade = (!Number.isFinite(oldVer) || Math.floor(oldVer) < targetVer);
    var backupWritten = false;
    if (needsUpgrade && !o.skipBackup) {
      backupWritten = writeSaveBackup(o.rawSerialized || JSON.stringify(raw));
    }
    // Strictly additive-only migration for all saveEpoch >= 1 saves: NEVER drops currencies, talents, clears, skins, or prefs!
    var clean = sanitizeMetaSave(raw, { forceAdditive: (Number(raw.saveEpoch) >= LIVE_SAVE_EPOCH) });
    clean.saveVersion = Math.max(targetVer, clean.saveVersion || TARGET_SAVE_VERSION);
    clean.saveEpoch = Math.max(LIVE_SAVE_EPOCH, Number.isFinite(Number(raw.saveEpoch)) ? Math.floor(Number(raw.saveEpoch)) : LIVE_SAVE_EPOCH);
    clean.hasPlayed = !!raw.hasPlayed || hasMeaningfulProgress(clean);
    return { meta: clean, migrated: needsUpgrade, backupWritten: backupWritten };
  }

  function unionStrings(a, b) {
    var out = [];
    var lists = [Array.isArray(a) ? a : [], Array.isArray(b) ? b : []];
    for (var li = 0; li < lists.length; li++) {
      for (var i = 0; i < lists[li].length; i++) {
        var v = lists[li][i];
        if (typeof v === 'string' && out.indexOf(v) === -1) out.push(v);
      }
    }
    return out;
  }

  function parseIsoMs(iso) {
    if (!iso || typeof iso !== 'string') return 0;
    var ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  }

  function mergeCloudAndLocalSaves(localRaw, cloudRaw) {
    var loc = sanitizeMetaSave(localRaw);
    var cld = sanitizeMetaSave(cloudRaw, { fromCloud: true });
    var locScore = calcSaveProgressScore(loc);
    var cldScore = calcSaveProgressScore(cld);
    var locPlayed = (!!loc.hasPlayed || hasMeaningfulProgress(loc)) && locScore > 0;
    var cldPlayed = (!!cld.hasPlayed || hasMeaningfulProgress(cld)) && cldScore > 0;

    // Cloud one-way protection: zero-progress / unplayed fresh local NEVER overwrites non-empty cloud!
    if (!locPlayed && cldPlayed) {
      cld.saveEpoch = Math.max(LIVE_SAVE_EPOCH, cld.saveEpoch || LIVE_SAVE_EPOCH);
      cld.hasPlayed = true;
      return cld;
    }
    if (locPlayed && !cldPlayed) {
      loc.saveEpoch = Math.max(LIVE_SAVE_EPOCH, loc.saveEpoch || LIVE_SAVE_EPOCH);
      loc.hasPlayed = true;
      return loc;
    }
    if (!locPlayed && !cldPlayed) {
      var zeroBase = createFreshSave();
      zeroBase.playerHandle = cld.playerHandle || loc.playerHandle;
      zeroBase.displayName = loc.displayName !== '無名旅人' ? loc.displayName : cld.displayName;
      return zeroBase;
    }

    // Both played: irreversible progression ALWAYS takes monotonic max / union; currencies follow anti-coin-dupe authoritative revision!
    var locRev = loc.saveRevision || 0;
    var cldRev = cld.saveRevision || 0;
    var locTalTotal = getTotalTalentLevels(loc);
    var cldTalTotal = getTotalTalentLevels(cld);
    var locTs = parseIsoMs(loc.updatedAt || loc.cloudUpdatedAt);
    var cldTs = parseIsoMs(cld.updatedAt || cld.cloudUpdatedAt);

    var preferLocalBase = (locRev > cldRev) || (locRev === cldRev && locTs >= cldTs);
    var merged = sanitizeMetaSave(preferLocalBase ? loc : cld, { fromCloud: true });
    merged.saveVersion = Math.max(TARGET_SAVE_VERSION, loc.saveVersion || 2, cld.saveVersion || 2);
    merged.saveEpoch = Math.max(LIVE_SAVE_EPOCH, loc.saveEpoch || LIVE_SAVE_EPOCH, cld.saveEpoch || LIVE_SAVE_EPOCH);
    merged.saveRevision = Math.max(locRev, cldRev) + ((locRev !== cldRev || locScore !== cldScore) ? 1 : 0);
    merged.updatedAt = new Date().toISOString();
    merged.hasPlayed = true;
    merged.playerHandle = cld.playerHandle || loc.playerHandle;
    merged.displayName = (loc.displayName && loc.displayName !== '無名旅人') ? loc.displayName : cld.displayName;
    merged.cloudUpdatedAt = cld.cloudUpdatedAt || loc.cloudUpdatedAt;

    // Anti-coin-duplication currency merge:
    // - If one side has strictly higher saveRevision (e.g. player spent coins on talents), use authoritative side's balance (no coin dupe!).
    // - Else if equal revision > 0 or one side has strictly higher talent total with strictly newer timestamp, use that side's balance.
    // - Else (legacy unrevisioned saves with equal rev 0 and no timestamp precedence), preserve max per currency!
    var currencyAuthoritative = null;
    if (locRev !== cldRev && Math.max(locRev, cldRev) > 0) {
      currencyAuthoritative = locRev > cldRev ? loc : cld;
    } else if (locTalTotal !== cldTalTotal && locTs > 0 && cldTs > 0 && locTs !== cldTs) {
      if (locTalTotal > cldTalTotal && locTs > cldTs) currencyAuthoritative = loc;
      else if (cldTalTotal > locTalTotal && cldTs > locTs) currencyAuthoritative = cld;
    }

    if (currencyAuthoritative) {
      merged.currencies.crystal = currencyAuthoritative.currencies.crystal || 0;
      merged.currencies.melee_seal = currencyAuthoritative.currencies.melee_seal || 0;
      merged.currencies.ranged_glyph = currencyAuthoritative.currencies.ranged_glyph || 0;
    } else {
      merged.currencies.crystal = Math.max(loc.currencies.crystal || 0, cld.currencies.crystal || 0);
      merged.currencies.melee_seal = Math.max(loc.currencies.melee_seal || 0, cld.currencies.melee_seal || 0);
      merged.currencies.ranged_glyph = Math.max(loc.currencies.ranged_glyph || 0, cld.currencies.ranged_glyph || 0);
    }

    merged.unlockedChapter = Math.max(loc.unlockedChapter || 1, cld.unlockedChapter || 1);
    merged.unlockedDifficulty = Math.max(loc.unlockedDifficulty || 1, cld.unlockedDifficulty || 1);

    var dKeys = ['diff_1', 'diff_2', 'diff_3'];
    for (var di = 0; di < dKeys.length; di++) {
      var dk = dKeys[di];
      merged.clearedChapters[dk] = unionStrings(loc.clearedChapters[dk], cld.clearedChapters[dk]);
      for (var wi = 0; wi < ALL_WEAPON_IDS.length; wi++) {
        var wid = ALL_WEAPON_IDS[wi];
        merged.weaponClears[wid][dk] = unionStrings(loc.weaponClears[wid][dk], cld.weaponClears[wid][dk]);
      }
    }

    var tKeys = Object.keys(merged.talents);
    for (var ti = 0; ti < tKeys.length; ti++) {
      var tk = tKeys[ti];
      merged.talents[tk] = Math.max(loc.talents[tk] || 0, cld.talents[tk] || 0);
    }

    merged.achievements = unionStrings(loc.achievements, cld.achievements);
    merged.cosmetics.unlockedSkins = unionStrings(loc.cosmetics.unlockedSkins, cld.cosmetics.unlockedSkins);
    if (merged.cosmetics.unlockedSkins.indexOf('skin_default') === -1) merged.cosmetics.unlockedSkins.unshift('skin_default');
    merged.weaponAuraUnlocked = !!(loc.weaponAuraUnlocked || cld.weaponAuraUnlocked || merged.clearedChapters.diff_3.length >= 3);
    merged.weaponAuraEnabled = merged.weaponAuraUnlocked && !!(loc.weaponAuraEnabled || cld.weaponAuraEnabled);

    var statKeys = Object.keys(merged.stats);
    for (var si = 0; si < statKeys.length; si++) {
      var sk = statKeys[si];
      merged.stats[sk] = Math.max(loc.stats[sk] || 0, cld.stats[sk] || 0);
    }

    return sanitizeMetaSave(merged, { fromCloud: true });
  }

  function resolveCloudSyncDecision(localRaw, cloudRaw) {
    var loc = sanitizeMetaSave(localRaw);
    var cld = cloudRaw ? sanitizeMetaSave(cloudRaw, { fromCloud: true }) : null;
    var locScore = calcSaveProgressScore(loc);
    var cldScore = cld ? calcSaveProgressScore(cld) : 0;
    var locPlayed = (!!loc.hasPlayed || hasMeaningfulProgress(loc)) && locScore > 0;
    var cldPlayed = !!(cld && (cld.hasPlayed || hasMeaningfulProgress(cld)) && cldScore > 0);

    if (!locPlayed && cldPlayed) {
      return {
        action: 'download_only',
        allowUploadOverwrite: false,
        overwriteBlocked: true,
        merged: mergeCloudAndLocalSaves(loc, cld)
      };
    }
    if (locPlayed && cldPlayed) {
      return {
        action: 'union_merge',
        allowUploadOverwrite: true,
        overwriteBlocked: false,
        merged: mergeCloudAndLocalSaves(loc, cld)
      };
    }
    if (locPlayed) {
      loc.saveEpoch = Math.max(LIVE_SAVE_EPOCH, loc.saveEpoch || LIVE_SAVE_EPOCH);
      loc.hasPlayed = true;
      return {
        action: 'upload_local',
        allowUploadOverwrite: true,
        overwriteBlocked: false,
        merged: loc
      };
    }
    return {
      action: 'noop_fresh',
      allowUploadOverwrite: false,
      overwriteBlocked: false,
      merged: createFreshSave()
    };
  }

  // ==================== 3. LOCAL-FIRST STORAGE ENGINE ====================
  function getStorageKey() {
    return (NS.config && NS.config.SAVE_STORAGE_KEY) || 'duocrypt_meta_save_v1';
  }

  function readRawLocal() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        _storageMode = 'localStorage';
        return window.localStorage.getItem(getStorageKey());
      }
    } catch (_e) {
      _storageMode = 'memory';
    }
    return _memoryStore;
  }

  function writeRawLocal(serialized) {
    _memoryStore = serialized;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(getStorageKey(), serialized);
        _storageMode = 'localStorage';
        return true;
      }
    } catch (_e) {
      _storageMode = 'memory';
    }
    return false;
  }

  function clearLegacyTestKeys() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        for (var i = 0; i < LEGACY_TEST_KEYS.length; i++) {
          window.localStorage.removeItem(LEGACY_TEST_KEYS[i]);
        }
      }
    } catch (_e) {}
  }

  function loadLocal(opts) {
    var o = opts || {};
    var rawStr = readRawLocal();
    if (!rawStr) {
      var fresh = createFreshSave();
      NS.state.meta = fresh;
      return { ok: true, recovered: false, resetByEpoch: false, migrated: false, mode: _storageMode, meta: fresh };
    }
    try {
      var parsed = JSON.parse(rawStr);
      var rawEpoch = Number(parsed && parsed.saveEpoch);
      // Option B Pre-Launch One-Time Local Legacy Reset: any pre-v0.5.1 local test save lacking saveEpoch >= 1 resets ONCE to clean zero progress!
      if (!Number.isFinite(rawEpoch) || Math.floor(rawEpoch) < LIVE_SAVE_EPOCH) {
        clearLegacyTestKeys();
        var cleanFresh = createFreshSave();
        NS.state.meta = cleanFresh;
        saveLocal(cleanFresh, { forcePersist: !!o.forcePersist });
        return { ok: true, recovered: false, resetByEpoch: true, migrated: true, mode: _storageMode, meta: cleanFresh };
      }
      // Permanent Additive-Only Migration for all saveEpoch >= 1 saves (never wipes progress!)
      var migRes = migrateSaveData(parsed, { rawSerialized: rawStr, targetVersion: o.targetVersion });
      NS.state.meta = migRes.meta;
      if (migRes.migrated) {
        saveLocal(migRes.meta, { forcePersist: !!o.forcePersist });
      }
      return {
        ok: true,
        recovered: false,
        resetByEpoch: false,
        migrated: migRes.migrated,
        backupWritten: migRes.backupWritten,
        mode: _storageMode,
        meta: migRes.meta
      };
    } catch (_err) {
      var reset = createFreshSave();
      NS.state.meta = reset;
      saveLocal(reset, { forcePersist: !!o.forcePersist });
      return { ok: true, recovered: true, resetByEpoch: false, migrated: false, mode: _storageMode, meta: reset };
    }
  }

  function saveLocal(metaOverride, opts) {
    var o = opts || {};
    var target = sanitizeMetaSave(metaOverride || NS.state.meta);
    NS.state.meta = target;
    // Phase 5.1 Debug Isolation: manual ?debug=1 sessions NEVER pollute real localStorage!
    if (isDebugSaveIsolated() && !o.forcePersist) {
      return { ok: true, mode: 'debug_memory_isolated', isolated: true, bytes: 0 };
    }
    try {
      var json = JSON.stringify(target);
      writeRawLocal(json);
      return { ok: true, mode: _storageMode, isolated: false, bytes: json.length };
    } catch (_err) {
      return { ok: false, mode: _storageMode, isolated: false, bytes: 0 };
    }
  }

  // ==================== 4. TALENT UPGRADE, DIRECT KEYSTONE SWITCH, FREE 100% RESET & 18-SKIN EQUIP ====================
  function refreshLivePlayerFromMeta() {
    if (NS.engine.combat && NS.engine.combat.syncMetaToActors) {
      NS.engine.combat.syncMetaToActors();
    }
  }

  function selectKeystone(nodeId) {
    var metaData = NS.data && NS.data.meta;
    var meta = NS.state.meta;
    if (!metaData || !metaData.talents[nodeId] || !meta) return { ok: false, error: 'UNKNOWN_NODE' };
    var def = metaData.talents[nodeId];
    if (!def.keystoneGroup) return { ok: false, error: 'NOT_A_KEYSTONE' };
    if (!meta.activeKeystones) meta.activeKeystones = NS.createDefaultMetaSave().activeKeystones;

    if (def.keystoneGroup === 'common_t3') {
      meta.activeKeystones.common_t3 = def.id;
    } else if (def.keystoneGroup === 'melee_t2') {
      meta.activeKeystones.melee_t2 = def.id;
    } else if (def.keystoneGroup === 'ranged_t2') {
      meta.activeKeystones.ranged_t2 = def.id;
    } else if (def.keystoneGroup === 'melee_t3' && def.weaponId) {
      meta.activeKeystones.melee_t3[def.weaponId] = def.id;
    } else if (def.keystoneGroup === 'ranged_t3' && def.weaponId) {
      meta.activeKeystones.ranged_t3[def.weaponId] = def.id;
    } else {
      return { ok: false, error: 'INVALID_KEYSTONE_GROUP' };
    }
    bumpSaveRevision(meta);
    saveLocal(meta);
    refreshLivePlayerFromMeta();
    scheduleAutoCloudUpload('keystone_select');
    return { ok: true, nodeId: def.id, keystoneGroup: def.keystoneGroup };
  }

  function upgradeTalent(talentId) {
    var metaData = NS.data && NS.data.meta;
    if (!metaData || !metaData.talents[talentId]) return { ok: false, error: 'UNKNOWN_TALENT' };
    var def = metaData.talents[talentId];
    var meta = NS.state.meta;
    var chk = metaData.canUpgradeNode(meta, talentId);
    if (!chk.ok) return chk;

    var curLv = (meta.talents && meta.talents[talentId]) || 0;
    meta.currencies[def.currencyId] = ((meta.currencies && meta.currencies[def.currencyId]) || 0) - chk.cost;
    meta.talents[talentId] = curLv + 1;
    markHasPlayed(meta);
    bumpSaveRevision(meta);

    // Auto-select keystone when unlocking or upgrading it so player immediately sees it active!
    if (def.keystoneGroup) {
      if (!meta.activeKeystones) meta.activeKeystones = NS.createDefaultMetaSave().activeKeystones;
      if (def.keystoneGroup === 'common_t3') meta.activeKeystones.common_t3 = def.id;
      else if (def.keystoneGroup === 'melee_t2') meta.activeKeystones.melee_t2 = def.id;
      else if (def.keystoneGroup === 'ranged_t2') meta.activeKeystones.ranged_t2 = def.id;
      else if (def.keystoneGroup === 'melee_t3' && def.weaponId) meta.activeKeystones.melee_t3[def.weaponId] = def.id;
      else if (def.keystoneGroup === 'ranged_t3' && def.weaponId) meta.activeKeystones.ranged_t3[def.weaponId] = def.id;
    }

    saveLocal(meta);
    refreshLivePlayerFromMeta();
    scheduleAutoCloudUpload('talent_upgrade');
    return { ok: true, talentId: talentId, newLevel: curLv + 1, cost: chk.cost };
  }

  function resetTalents(treeIdOptional) {
    var metaData = NS.data && NS.data.meta;
    if (!metaData) return { ok: false, error: 'NO_META_DATA' };
    var meta = NS.state.meta;
    var refunded = { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
    var totalRefundCount = 0;

    for (var i = 0; i < metaData.talentIds.length; i++) {
      var id = metaData.talentIds[i];
      var def = metaData.talents[id];
      if (treeIdOptional && def.treeId !== treeIdOptional) continue;
      var lv = Math.min(def.maxLevel, Math.max(0, (meta.talents[id] | 0)));
      if (lv <= 0) continue;
      for (var k = 0; k < lv; k++) {
        refunded[def.currencyId] += (def.costs[k] || 25);
      }
      meta.talents[id] = 0;
      totalRefundCount += lv;
    }

    meta.currencies.crystal = Math.min(999999, (meta.currencies.crystal || 0) + refunded.crystal);
    meta.currencies.melee_seal = Math.min(999999, (meta.currencies.melee_seal || 0) + refunded.melee_seal);
    meta.currencies.ranged_glyph = Math.min(999999, (meta.currencies.ranged_glyph || 0) + refunded.ranged_glyph);

    bumpSaveRevision(meta);
    saveLocal(meta);
    refreshLivePlayerFromMeta();
    scheduleAutoCloudUpload('talent_reset');
    return { ok: true, refunded: refunded, levelsReset: totalRefundCount };
  }

  function getEquippedSkinForWeapon(weaponId, metaOverride) {
    var meta = metaOverride || NS.state.meta;
    if (!meta || !meta.cosmetics) return 'skin_default';
    var wid = weaponId || (NS.state.player ? NS.state.player.weaponId : 'melee_shield');
    var byBranch = meta.cosmetics.equippedByBranch || {};
    var skId = byBranch[wid] || 'skin_default';
    var metaData = NS.data && NS.data.meta;
    if (metaData && metaData.skins && metaData.skins[skId]) return skId;
    return 'skin_default';
  }

  function equipSkin(skinId, targetWeaponId) {
    var metaData = NS.data && NS.data.meta;
    var meta = NS.state.meta;
    if (!metaData || !metaData.skins[skinId]) return { ok: false, error: 'UNKNOWN_SKIN' };
    var skDef = metaData.skins[skinId];
    var unlocked = (meta.cosmetics && meta.cosmetics.unlockedSkins) || ['skin_default'];
    if (skinId !== 'skin_default' && unlocked.indexOf(skinId) === -1) return { ok: false, error: 'SKIN_LOCKED' };

    var wid = skDef.weaponId || targetWeaponId || (NS.state.player ? NS.state.player.weaponId : 'melee_shield');
    if (!meta.cosmetics.equippedByBranch) meta.cosmetics.equippedByBranch = NS.createDefaultMetaSave().cosmetics.equippedByBranch;
    if (skDef.weaponId) {
      meta.cosmetics.equippedByBranch[skDef.weaponId] = skinId;
    } else if (targetWeaponId && meta.cosmetics.equippedByBranch[targetWeaponId] !== undefined) {
      meta.cosmetics.equippedByBranch[targetWeaponId] = skinId;
    } else if (wid && meta.cosmetics.equippedByBranch[wid] !== undefined) {
      meta.cosmetics.equippedByBranch[wid] = skinId;
    }

    meta.equippedSkin = getEquippedSkinForWeapon(NS.state.player ? NS.state.player.weaponId : wid, meta);
    meta.cosmetics.equippedSkin = meta.equippedSkin;
    bumpSaveRevision(meta);
    saveLocal(meta);
    refreshLivePlayerFromMeta();
    scheduleAutoCloudUpload('equip_skin');
    return { ok: true, skinId: skinId, weaponId: wid };
  }

  function setWeaponAuraEnabled(enabled) {
    var meta = NS.state.meta;
    if (!meta) return { ok: false, error: 'NO_META' };
    var st = (NS.data.meta && NS.data.meta.getWeaponAuraStatus) ? NS.data.meta.getWeaponAuraStatus(meta) : { unlocked: false };
    if (!st.unlocked) return { ok: false, error: 'AURA_LOCKED' };
    meta.weaponAuraUnlocked = true;
    meta.weaponAuraEnabled = !!enabled;
    bumpSaveRevision(meta);
    saveLocal(meta);
    refreshLivePlayerFromMeta();
    scheduleAutoCloudUpload('aura_toggle');
    return { ok: true, enabled: meta.weaponAuraEnabled };
  }

  // ==================== 5. BASE64 BACKUP CODE EXPORT / IMPORT (saveVersion 2) ====================
  function utf8ToBase64(str) {
    var bytes = stringToUtf8Bytes(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return window.btoa(bin);
  }

  function base64ToUtf8(b64) {
    var bin = window.atob(b64);
    var bytes = new Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (typeof TextDecoder !== 'undefined' && typeof Uint8Array !== 'undefined') {
      return new TextDecoder().decode(new Uint8Array(bytes));
    }
    var pct = '';
    for (var j = 0; j < bytes.length; j++) {
      var h = bytes[j].toString(16);
      pct += '%' + (h.length < 2 ? '0' + h : h);
    }
    return decodeURIComponent(pct);
  }

  function exportBackupCode(metaOverride) {
    var clean = sanitizeMetaSave(metaOverride || NS.state.meta);
    var json = JSON.stringify(clean);
    return BACKUP_PREFIX + utf8ToBase64(json);
  }

  function importBackupCode(rawCode) {
    try {
      var text = String(rawCode || '').trim();
      if (!text || text.length > 96000) return { ok: false, error: '備份碼為空或超出長度限制' };
      var jsonStr = '';
      if (text.indexOf(BACKUP_PREFIX) === 0) {
        jsonStr = base64ToUtf8(text.slice(BACKUP_PREFIX.length).replace(/\s+/g, ''));
      } else if (text.indexOf(LEGACY_BACKUP_PREFIX) === 0) {
        jsonStr = base64ToUtf8(text.slice(LEGACY_BACKUP_PREFIX.length).replace(/\s+/g, ''));
      } else if (text.charAt(0) === '{') {
        jsonStr = text;
      } else {
        jsonStr = base64ToUtf8(text.replace(/\s+/g, ''));
      }
      var parsed = JSON.parse(jsonStr);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: '備份碼格式不正確' };
      }
      var clean = sanitizeMetaSave(parsed);
      NS.state.meta = clean;
      saveLocal(clean);
      refreshLivePlayerFromMeta();
      return { ok: true, meta: clean };
    } catch (_err) {
      return { ok: false, error: '備份碼解碼失敗或資料已損毀（既有存檔未受影響）' };
    }
  }

  // ==================== 6. SUPABASE OPTION A REST RPC & AUTOMATIC BIDIRECTIONAL CLOUD SYNC ====================
  function getCloudCredKey() {
    return (NS.config && NS.config.CLOUD_CRED_STORAGE_KEY) || 'duocrypt_cloud_cred_v1';
  }

  function notifySyncStatusChanged() {
    if (NS.engine.ui && typeof NS.engine.ui.refreshLobbyStatusUI === 'function') {
      try { NS.engine.ui.refreshLobbyStatusUI(); } catch (_e) {}
    }
    for (var i = 0; i < _syncStatusListeners.length; i++) {
      try { _syncStatusListeners[i](getStatusInfo()); } catch (_e2) {}
    }
  }

  function getCloudBinding() {
    var raw = null;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        raw = window.localStorage.getItem(getCloudCredKey());
      }
    } catch (_e) {}
    if (!raw && _credMemoryFallback) raw = _credMemoryFallback;
    if (!raw) return null;
    try {
      var parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed.handle === 'string' && HANDLE_RE.test(parsed.handle) && typeof parsed.passHash === 'string' && parsed.passHash.length === 64) {
        return {
          handle: parsed.handle,
          passHash: parsed.passHash,
          autoSyncEnabled: parsed.autoSyncEnabled !== false,
          boundAt: parsed.boundAt || null
        };
      }
    } catch (_e2) {}
    return null;
  }

  function saveCloudBinding(handle, passHash, autoSyncEnabled) {
    if (!handle || !HANDLE_RE.test(handle) || !passHash || passHash.length !== 64) return false;
    var obj = {
      handle: handle,
      passHash: passHash,
      autoSyncEnabled: autoSyncEnabled !== false,
      boundAt: new Date().toISOString()
    };
    var serialized = JSON.stringify(obj);
    _credMemoryFallback = serialized;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(getCloudCredKey(), serialized);
      }
    } catch (_e) {}
    if (_cloudSyncState === 'unbound') _cloudSyncState = 'synced';
    notifySyncStatusChanged();
    return true;
  }

  function clearCloudBinding() {
    _credMemoryFallback = null;
    _lastCloudSnapshot = null;
    _pendingAutoUpload = false;
    if (_cloudAutoTimer) { clearTimeout(_cloudAutoTimer); _cloudAutoTimer = 0; }
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(getCloudCredKey());
      }
    } catch (_e) {}
    _cloudSyncState = 'unbound';
    _lastSyncStatus = '已解除本機自動同步綁定';
    notifySyncStatusChanged();
    return true;
  }

  function setCloudTransportForTest(fn) {
    _cloudTransportOverride = typeof fn === 'function' ? fn : null;
  }

  function getCooldownRemainingMs() {
    var cd = (NS.config && NS.config.CLOUD_SYNC_COOLDOWN_MS) || 5000;
    var elapsed = Date.now() - _lastSyncTs;
    return elapsed >= cd ? 0 : (cd - elapsed);
  }

  function mapRpcError(code) {
    if (code === 'WRONG_PASSCODE') return '通行碼錯誤：此代號已被綁定，請輸入正確通行碼';
    if (code === 'NOT_FOUND') return '雲端查無此玩家代號，將建立新雲端檔案';
    if (code === 'INVALID_HANDLE') return '玩家代號格式錯誤（限 2～20 碼中英文、數字、_ 或 -）';
    if (code === 'INVALID_PASS_HASH') return '通行碼雜湊驗證失敗';
    if (code === 'PAYLOAD_TOO_LARGE') return '存檔體積超過 64 KB 上限';
    return '雲端伺服器回應錯誤：' + String(code || 'UNKNOWN');
  }

  function callSupabaseRpc(rpcName, bodyObj, fetchOpts) {
    if (_cloudTransportOverride) {
      var overrideFn = _cloudTransportOverride;
      try {
        return Promise.resolve(overrideFn(rpcName, bodyObj, fetchOpts || {}));
      } catch (errOv) {
        return Promise.resolve({ ok: false, error: String(errOv) });
      }
    }
    var baseUrl = (NS.config && NS.config.SUPABASE_URL) || '';
    var anonKey = (NS.config && NS.config.SUPABASE_ANON_KEY) || '';
    if (!baseUrl || !anonKey) {
      return Promise.resolve({ ok: false, offline: true, error: '未設定 Supabase 連線資訊（維持本機存檔模式）' });
    }
    if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
      return Promise.resolve({ ok: false, offline: true, error: '此環境不支援網路連線（維持本機存檔模式）' });
    }

    var endpoint = baseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/' + rpcName;
    var reqInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': anonKey,
        'Authorization': 'Bearer ' + anonKey
      },
      body: JSON.stringify(bodyObj)
    };
    if (fetchOpts && fetchOpts.keepalive) reqInit.keepalive = true;

    return window.fetch(endpoint, reqInit).then(function (resp) {
      return resp.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (_e) {}
        if (!resp.ok) {
          var hint = (data && (data.message || data.error)) || ('HTTP ' + resp.status);
          return { ok: false, error: '雲端請求失敗：' + hint };
        }
        if (data && data.ok === false) {
          return { ok: false, error: mapRpcError(data.error), code: data.error };
        }
        return data || { ok: true };
      });
    }).catch(function () {
      return { ok: false, offline: true, error: '網路離線或連線受阻，已安全保留本機存檔' };
    });
  }

  function validateCloudInputs(handle, passcode) {
    var h = String(handle || '').trim();
    var p = String(passcode || '');
    if (!HANDLE_RE.test(h)) {
      return { ok: false, error: '玩家代號須為 2～20 碼中英文、數字、_ 或 -' };
    }
    if (p.length < 4 || p.length > 40) {
      return { ok: false, error: '通行碼長度須為 4～40 字元' };
    }
    return { ok: true, handle: h, passcode: p };
  }

  function backupBeforeCloudOverwrite() {
    try {
      var cur = readRawLocal();
      if (cur) writeSaveBackup(cur);
      else if (NS.state && NS.state.meta) writeSaveBackup(JSON.stringify(NS.state.meta));
    } catch (_e) {}
  }

  function applyCloudRestoredMeta(restored, handle, updatedAt) {
    backupBeforeCloudOverwrite();
    restored.playerHandle = handle;
    restored.saveEpoch = Math.max(LIVE_SAVE_EPOCH, restored.saveEpoch || LIVE_SAVE_EPOCH);
    restored.cloudUpdatedAt = updatedAt || restored.cloudUpdatedAt || new Date().toISOString();
    NS.state.meta = restored;
    saveLocal(restored, { skipAutoSync: true });
    refreshLivePlayerFromMeta();
    if (NS.engine.ui && typeof NS.engine.ui.refreshCustomizeSelection === 'function') {
      try { NS.engine.ui.refreshCustomizeSelection(); } catch (_e) {}
    }
    return restored;
  }

  function executeSafePullMergePush(handle, passHash, opts) {
    var o = opts || {};
    if (isDebugSaveIsolated() && !o.allowInDebugTest) {
      return Promise.resolve({ ok: false, error: '本機除錯模式已隔離，禁止自動上傳雲端存檔' });
    }
    _cloudSyncInFlight = true;
    _cloudSyncState = 'syncing';
    notifySyncStatusChanged();

    return callSupabaseRpc('rpc_load_profile', {
      p_handle: handle,
      p_pass_hash: passHash
    }).then(function (existing) {
      if (existing && existing.code === 'WRONG_PASSCODE') {
        _cloudSyncInFlight = false;
        _cloudSyncState = 'offline';
        _lastSyncStatus = existing.error;
        notifySyncStatusChanged();
        return { ok: false, code: 'WRONG_PASSCODE', error: existing.error };
      }
      if (existing && existing.offline) {
        _cloudSyncInFlight = false;
        _cloudSyncState = 'offline';
        _lastSyncStatus = existing.error || '網路離線，待連線後自動重試';
        notifySyncStatusChanged();
        return { ok: false, offline: true, error: _lastSyncStatus };
      }

      var hasCloud = !!(existing && existing.ok && existing.payload);
      var cloudPayload = hasCloud ? sanitizeMetaSave(existing.payload, { fromCloud: true }) : null;
      if (cloudPayload) {
        cloudPayload.saveEpoch = LIVE_SAVE_EPOCH;
        cloudPayload.hasPlayed = !!cloudPayload.hasPlayed || hasMeaningfulProgress(cloudPayload);
        cloudPayload.cloudUpdatedAt = existing.updated_at || cloudPayload.cloudUpdatedAt || new Date().toISOString();
        _lastCloudSnapshot = summarizeSaveCompact(cloudPayload);
      }

      var localClean = sanitizeMetaSave(NS.state.meta);
      localClean.playerHandle = handle;
      var decision = resolveCloudSyncDecision(localClean, cloudPayload);

      // Zero-progress hard lock: NEVER overwrite non-empty cloud with empty local!
      if (decision.action === 'download_only') {
        var restored = applyCloudRestoredMeta(decision.merged, handle, existing.updated_at);
        _pendingAutoUpload = false;
        _cloudSyncInFlight = false;
        _cloudSyncState = 'synced';
        _lastSyncStatus = '已自雲端自動還原最新進度：' + handle;
        notifySyncStatusChanged();
        return {
          ok: true,
          action: 'download_only',
          restoredFromCloud: true,
          overwriteBlocked: true,
          meta: restored,
          updatedAt: restored.cloudUpdatedAt,
          message: _lastSyncStatus
        };
      }

      // First bind / boot pull when both empty -> simply bind cleanly without empty upload
      if (decision.action === 'noop_fresh') {
        localClean.playerHandle = handle;
        NS.state.meta = localClean;
        saveLocal(localClean, { skipAutoSync: true });
        _pendingAutoUpload = false;
        _cloudSyncInFlight = false;
        _cloudSyncState = 'synced';
        _lastSyncStatus = '已綁定自動同步：' + handle;
        notifySyncStatusChanged();
        return { ok: true, action: 'noop_fresh', meta: localClean, message: _lastSyncStatus };
      }

      // Boot pull: if cloud already strictly matches or leads local with no unique local delta, skip redundant upsert
      var locScore = calcSaveProgressScore(localClean);
      var cldScore = cloudPayload ? calcSaveProgressScore(cloudPayload) : 0;
      if (o.preferPullOnly && cloudPayload && cldScore >= locScore && (cloudPayload.saveRevision || 0) >= (localClean.saveRevision || 0)) {
        var pulled = applyCloudRestoredMeta(decision.merged, handle, existing.updated_at);
        _pendingAutoUpload = false;
        _cloudSyncInFlight = false;
        _cloudSyncState = 'synced';
        _lastSyncStatus = '開機已同步雲端最新進度：' + handle;
        notifySyncStatusChanged();
        return { ok: true, action: 'boot_pull', restoredFromCloud: true, meta: pulled, updatedAt: pulled.cloudUpdatedAt, message: _lastSyncStatus };
      }

      // Push merged progress back to Supabase!
      var payload = decision.merged;
      payload.playerHandle = handle;
      payload.saveEpoch = LIVE_SAVE_EPOCH;
      payload.hasPlayed = true;
      return callSupabaseRpc('rpc_upsert_profile', {
        p_handle: handle,
        p_pass_hash: passHash,
        p_save_version: payload.saveVersion,
        p_payload: payload
      }).then(function (upRes) {
        _cloudSyncInFlight = false;
        if (!upRes || !upRes.ok) {
          _cloudSyncState = 'offline';
          _lastSyncStatus = (upRes && upRes.error) || '上傳失敗，已保留本機待重試';
          notifySyncStatusChanged();
          return { ok: false, offline: !!(upRes && upRes.offline), error: _lastSyncStatus };
        }
        payload.cloudUpdatedAt = upRes.updated_at || new Date().toISOString();
        _lastCloudSnapshot = summarizeSaveCompact(payload);
        applyCloudRestoredMeta(payload, handle, payload.cloudUpdatedAt);
        _pendingAutoUpload = false;
        _cloudSyncState = 'synced';
        _lastSyncStatus = (upRes.created ? '已建立雲端檔並啟用自動同步：' : (decision.action === 'union_merge' ? '已智慧合併並雙向同步：' : '已自動同步最新進度：')) + handle;
        notifySyncStatusChanged();
        return {
          ok: true,
          action: decision.action,
          created: !!upRes.created,
          merged: decision.action === 'union_merge',
          overwriteBlocked: false,
          meta: payload,
          updatedAt: payload.cloudUpdatedAt,
          message: _lastSyncStatus
        };
      });
    });
  }

  function bindAndSyncCloud(handle, passcode) {
    var chk = validateCloudInputs(handle, passcode);
    if (!chk.ok) return Promise.resolve(chk);
    _lastSyncTs = Date.now();
    _lastSyncStatus = '正在驗證憑證並先下載雲端存檔...';
    notifySyncStatusChanged();
    return hashPasscode(chk.handle, chk.passcode).then(function (passHash) {
      // Mandatory download-first before enabling auto-upload!
      return executeSafePullMergePush(chk.handle, passHash, { allowInDebugTest: !!_cloudTransportOverride }).then(function (res) {
        if (res && res.ok) {
          saveCloudBinding(chk.handle, passHash, true);
        }
        return res;
      });
    });
  }

  function autoSyncCloudOnBoot() {
    if (isDebugSaveIsolated() && !_cloudTransportOverride) {
      return Promise.resolve({ ok: false, skipped: true, reason: 'debug_isolated' });
    }
    var binding = getCloudBinding();
    if (!binding || !binding.autoSyncEnabled) {
      _cloudSyncState = 'unbound';
      notifySyncStatusChanged();
      return Promise.resolve({ ok: false, skipped: true, reason: 'unbound' });
    }
    return executeSafePullMergePush(binding.handle, binding.passHash, {
      preferPullOnly: true,
      allowInDebugTest: !!_cloudTransportOverride
    });
  }

  function syncNowAuto(reason) {
    var binding = getCloudBinding();
    if (!binding || !binding.autoSyncEnabled) {
      return Promise.resolve({ ok: false, skipped: true, error: '尚未綁定雲端存檔' });
    }
    if (isDebugSaveIsolated() && !_cloudTransportOverride) {
      return Promise.resolve({ ok: false, skipped: true, error: '本機除錯模式已隔離' });
    }
    if (_cloudSyncInFlight) {
      _pendingAutoUpload = true;
      _pendingAutoReason = reason || _pendingAutoReason;
      return Promise.resolve({ ok: true, queued: true });
    }
    _pendingAutoUpload = false;
    return executeSafePullMergePush(binding.handle, binding.passHash, {
      reason: reason || 'auto',
      allowInDebugTest: !!_cloudTransportOverride
    });
  }

  function scheduleAutoCloudUpload(reason, opts) {
    var o = opts || {};
    if (isDebugSaveIsolated() && !_cloudTransportOverride) return false;
    var binding = getCloudBinding();
    if (!binding || !binding.autoSyncEnabled) return false;
    _pendingAutoUpload = true;
    _pendingAutoReason = reason || 'progress';
    _cloudSyncState = 'syncing';
    notifySyncStatusChanged();
    if (_cloudAutoTimer) {
      clearTimeout(_cloudAutoTimer);
      _cloudAutoTimer = 0;
    }
    var delayMs = (typeof o.debounceMs === 'number' && o.debounceMs >= 0)
      ? o.debounceMs
      : ((NS.config && NS.config.CLOUD_AUTO_UPLOAD_DEBOUNCE_MS) || 1200);
    if (delayMs === 0) {
      syncNowAuto(_pendingAutoReason);
      return true;
    }
    _cloudAutoTimer = setTimeout(function () {
      _cloudAutoTimer = 0;
      if (_pendingAutoUpload) syncNowAuto(_pendingAutoReason);
    }, delayMs);
    return true;
  }

  function flushPendingCloudSyncOnHide() {
    if (!_pendingAutoUpload) return false;
    if (isDebugSaveIsolated() && !_cloudTransportOverride) return false;
    var binding = getCloudBinding();
    if (!binding || !binding.autoSyncEnabled) return false;
    var localClean = sanitizeMetaSave(NS.state.meta);
    if (calcSaveProgressScore(localClean) <= 0 || !localClean.hasPlayed) return false;
    if (_cloudAutoTimer) {
      clearTimeout(_cloudAutoTimer);
      _cloudAutoTimer = 0;
    }
    localClean.playerHandle = binding.handle;
    localClean.saveEpoch = LIVE_SAVE_EPOCH;
    _pendingAutoUpload = false;
    callSupabaseRpc('rpc_upsert_profile', {
      p_handle: binding.handle,
      p_pass_hash: binding.passHash,
      p_save_version: localClean.saveVersion,
      p_payload: localClean
    }, { keepalive: true });
    return true;
  }

  function bindLifecycleFlushListeners() {
    if (_lifecycleBound || typeof document === 'undefined' || typeof window === 'undefined') return;
    _lifecycleBound = true;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) flushPendingCloudSyncOnHide();
    });
    window.addEventListener('pagehide', function () {
      flushPendingCloudSyncOnHide();
    });
  }

  function syncUpload(handle, passcode) {
    if (isDebugSaveIsolated() && !_cloudTransportOverride) {
      return Promise.resolve({ ok: false, error: '本機除錯模式已隔離，禁止上傳覆蓋雲端存檔' });
    }
    var rem = getCooldownRemainingMs();
    if (rem > 0 && !_cloudTransportOverride) {
      return Promise.resolve({ ok: false, error: '同步冷卻中，請於 ' + Math.ceil(rem / 1000) + ' 秒後再試', remainingMs: rem });
    }
    return bindAndSyncCloud(handle, passcode);
  }

  function syncDownload(handle, passcode) {
    var rem = getCooldownRemainingMs();
    if (rem > 0 && !_cloudTransportOverride) {
      return Promise.resolve({ ok: false, error: '同步冷卻中，請於 ' + Math.ceil(rem / 1000) + ' 秒後再試', remainingMs: rem });
    }
    var chk = validateCloudInputs(handle, passcode);
    if (!chk.ok) return Promise.resolve(chk);

    _lastSyncTs = Date.now();
    _lastSyncStatus = '正在從雲端下載...';
    _cloudSyncState = 'syncing';
    notifySyncStatusChanged();
    return hashPasscode(chk.handle, chk.passcode).then(function (passHash) {
      return callSupabaseRpc('rpc_load_profile', {
        p_handle: chk.handle,
        p_pass_hash: passHash
      }).then(function (res) {
        if (!res || !res.ok || !res.payload) {
          _cloudSyncState = res && res.offline ? 'offline' : (getCloudBinding() ? 'synced' : 'unbound');
          _lastSyncStatus = (res && res.error) || '下載失敗（保留本機存檔）';
          notifySyncStatusChanged();
          return { ok: false, error: _lastSyncStatus };
        }
        // Always immune to LIVE_SAVE_EPOCH reset; stamps saveEpoch=1 & merges safely!
        var cloudClean = sanitizeMetaSave(res.payload, { fromCloud: true });
        cloudClean.saveEpoch = LIVE_SAVE_EPOCH;
        cloudClean.hasPlayed = !!cloudClean.hasPlayed || hasMeaningfulProgress(cloudClean);
        _lastCloudSnapshot = summarizeSaveCompact(cloudClean);
        var merged = mergeCloudAndLocalSaves(NS.state.meta, cloudClean);
        applyCloudRestoredMeta(merged, chk.handle, res.updated_at);
        saveCloudBinding(chk.handle, passHash, true);
        _cloudSyncState = 'synced';
        _lastSyncStatus = '已自雲端還原存檔並啟用自動同步：' + chk.handle;
        notifySyncStatusChanged();
        return { ok: true, meta: merged, updatedAt: merged.cloudUpdatedAt, message: _lastSyncStatus };
      });
    });
  }

  function getStatusInfo() {
    var binding = getCloudBinding();
    var meta = NS.state && NS.state.meta;
    return {
      storageMode: _storageMode,
      lastSyncStatus: _lastSyncStatus,
      syncState: binding ? (_cloudSyncState === 'unbound' ? 'synced' : _cloudSyncState) : 'unbound',
      autoSyncEnabled: !!(binding && binding.autoSyncEnabled),
      boundHandle: binding ? binding.handle : '',
      pendingUpload: _pendingAutoUpload,
      cooldownRemainingMs: getCooldownRemainingMs(),
      playerHandle: (binding && binding.handle) || (meta && meta.playerHandle) || '',
      displayName: sanitizeDisplayName(meta && meta.displayName),
      cloudUpdatedAt: (meta && meta.cloudUpdatedAt) || null,
      saveVersion: (meta && meta.saveVersion) || TARGET_SAVE_VERSION,
      saveRevision: (meta && meta.saveRevision) || 0,
      localSummary: summarizeSaveCompact(meta),
      cloudSummary: _lastCloudSnapshot
    };
  }

  bindLifecycleFlushListeners();

  var api = {
    sha256Pure: sha256Pure,
    sha256Async: sha256Async,
    hashPasscode: hashPasscode,
    isValidHandle: isValidHandle,
    sanitizeDisplayName: sanitizeDisplayName,
    setDisplayName: setDisplayName,
    createFreshSave: createFreshSave,
    getTotalTalentLevels: getTotalTalentLevels,
    calcSaveProgressScore: calcSaveProgressScore,
    summarizeSaveCompact: summarizeSaveCompact,
    bumpSaveRevision: bumpSaveRevision,
    isDebugSaveIsolated: isDebugSaveIsolated,
    hasMeaningfulProgress: hasMeaningfulProgress,
    markHasPlayed: markHasPlayed,
    sanitizeMetaSave: sanitizeMetaSave,
    migrateSaveData: migrateSaveData,
    mergeCloudAndLocalSaves: mergeCloudAndLocalSaves,
    resolveCloudSyncDecision: resolveCloudSyncDecision,
    LIVE_SAVE_EPOCH: LIVE_SAVE_EPOCH,
    getCloudBinding: getCloudBinding,
    saveCloudBinding: saveCloudBinding,
    clearCloudBinding: clearCloudBinding,
    setCloudTransportForTest: setCloudTransportForTest,
    bindAndSyncCloud: bindAndSyncCloud,
    autoSyncCloudOnBoot: autoSyncCloudOnBoot,
    syncNowAuto: syncNowAuto,
    scheduleAutoCloudUpload: scheduleAutoCloudUpload,
    flushPendingCloudSyncOnHide: flushPendingCloudSyncOnHide,
    loadLocal: loadLocal,
    saveLocal: saveLocal,
    selectKeystone: selectKeystone,
    upgradeTalent: upgradeTalent,
    resetTalents: resetTalents,
    getEquippedSkinForWeapon: getEquippedSkinForWeapon,
    equipSkin: equipSkin,
    setWeaponAuraEnabled: setWeaponAuraEnabled,
    exportBackupCode: exportBackupCode,
    importBackupCode: importBackupCode,
    syncUpload: syncUpload,
    syncDownload: syncDownload,
    getCooldownRemainingMs: getCooldownRemainingMs,
    getStatusInfo: getStatusInfo
  };

  NS.engine.save = api;
  NS.engine.storage = api;
})();
