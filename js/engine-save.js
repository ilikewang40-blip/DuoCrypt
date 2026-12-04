(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.config || !NS.engine) {
    throw new Error('config.js must load before engine-save.js');
  }

  var HANDLE_RE = /^[a-zA-Z0-9_\u4e00-\u9fff-]{2,20}$/;
  var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var BACKUP_PREFIX = 'DC1:';

  var _memoryStore = null;
  var _storageMode = 'localStorage';
  var _lastSyncTs = 0;
  var _lastSyncStatus = '本機離線優先（未同步）';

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

    // 64-bit big-endian bit length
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

  // ==================== 2. ANTI-TAMPER SANITIZER & GHOST ID CLEANER ====================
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
    // Strip HTML script/tags, angle brackets, and all ASCII control chars / newlines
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
    saveLocal(NS.state.meta);
    if (NS.engine.net && NS.engine.net.syncLocalProfile) {
      NS.engine.net.syncLocalProfile();
    }
    return { ok: true, displayName: clean };
  }

  function sanitizeMetaSave(raw) {
    var base = NS.createDefaultMetaSave();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return base;
    }

    var metaData = NS.data && NS.data.meta;
    base.saveVersion = clampInt(raw.saveVersion, 1, 100, 1);

    if (typeof raw.playerHandle === 'string' && HANDLE_RE.test(raw.playerHandle.trim())) {
      base.playerHandle = raw.playerHandle.trim();
    }
    base.displayName = sanitizeDisplayName(raw.displayName);
    if (typeof raw.cloudUpdatedAt === 'string' && raw.cloudUpdatedAt.length <= 48) {
      base.cloudUpdatedAt = raw.cloudUpdatedAt;
    }

    // Currencies (with graceful migration if legacy common/melee/ranged keys existed)
    var rc = (raw.currencies && typeof raw.currencies === 'object') ? raw.currencies : {};
    var dustRaw = rc.dust !== undefined ? rc.dust : (rc.common !== undefined ? rc.common : 0);
    var coreRaw = rc.core !== undefined ? rc.core : (rc.melee !== undefined ? rc.melee : 0);
    var coinRaw = rc.coin !== undefined ? rc.coin : (rc.ranged !== undefined ? rc.ranged : 0);
    base.currencies.dust = clampInt(dustRaw, 0, 999999, 0);
    base.currencies.core = clampInt(coreRaw, 0, 999999, 0);
    base.currencies.coin = clampInt(coinRaw, 0, 999999, 0);

    base.unlockedDifficulty = clampInt(raw.unlockedDifficulty, 1, 3, 1);

    // Cleared chapters per difficulty
    var validChapters = (NS.data && NS.data.chapters && NS.data.chapters.chapters) ? NS.data.chapters.chapters : { ch1_mist: true, ch2_forge: true, ch3_void: true };
    if (raw.clearedChapters && typeof raw.clearedChapters === 'object') {
      var diffKeys = ['diff_1', 'diff_2', 'diff_3'];
      for (var di = 0; di < diffKeys.length; di++) {
        var dk = diffKeys[di];
        var arr = Array.isArray(raw.clearedChapters[dk]) ? raw.clearedChapters[dk] : [];
        var cleanArr = [];
        for (var ci = 0; ci < arr.length; ci++) {
          var cid = arr[ci];
          if (typeof cid === 'string' && validChapters[cid] && cleanArr.indexOf(cid) === -1) {
            cleanArr.push(cid);
          }
        }
        base.clearedChapters[dk] = cleanArr;
      }
    }

    // Talents: strictly valid IDs clamped [0..maxLevel] (strips ghost IDs, NaN, negative, overflow!)
    var rt = (raw.talents && typeof raw.talents === 'object') ? raw.talents : {};
    if (metaData && metaData.talentIds) {
      for (var ti = 0; ti < metaData.talentIds.length; ti++) {
        var tid = metaData.talentIds[ti];
        var tDef = metaData.talents[tid];
        base.talents[tid] = clampInt(rt[tid], 0, tDef ? tDef.maxLevel : 5, 0);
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

    // Achievements: strictly intersect with valid ACHIEVEMENT_MAP (strips ghost achievement IDs!)
    var validAchMap = (metaData && metaData.achievementMap) || {};
    var rawAchs = Array.isArray(raw.achievements) ? raw.achievements : [];
    for (var ai = 0; ai < rawAchs.length; ai++) {
      var aid = rawAchs[ai];
      if (typeof aid === 'string' && validAchMap[aid] && base.achievements.indexOf(aid) === -1) {
        base.achievements.push(aid);
      }
    }

    // Cosmetics & Skins: strictly intersect with valid SKINS (strips ghost skin IDs!)
    var validSkins = (metaData && metaData.skins) || { skin_default: true };
    var rCos = (raw.cosmetics && typeof raw.cosmetics === 'object') ? raw.cosmetics : {};
    base.cosmetics.gender = rCos.gender === 'female' ? 'female' : 'male';
    base.cosmetics.hairColor = (typeof rCos.hairColor === 'string' && HEX_COLOR_RE.test(rCos.hairColor)) ? rCos.hairColor : base.cosmetics.hairColor;
    base.cosmetics.outfitColor = (typeof rCos.outfitColor === 'string' && HEX_COLOR_RE.test(rCos.outfitColor)) ? rCos.outfitColor : base.cosmetics.outfitColor;

    var unlockedSet = ['skin_default'];
    var rawUnlocked = Array.isArray(rCos.unlockedSkins) ? rCos.unlockedSkins : [];
    for (var si = 0; si < rawUnlocked.length; si++) {
      var sid = rawUnlocked[si];
      if (typeof sid === 'string' && validSkins[sid] && unlockedSet.indexOf(sid) === -1) {
        unlockedSet.push(sid);
      }
    }
    // Also ensure skins granted by unlocked achievements are present
    for (var a2 = 0; a2 < base.achievements.length; a2++) {
      var aDef = validAchMap[base.achievements[a2]];
      if (aDef && aDef.rewardSkinId && validSkins[aDef.rewardSkinId] && unlockedSet.indexOf(aDef.rewardSkinId) === -1) {
        unlockedSet.push(aDef.rewardSkinId);
      }
    }
    base.cosmetics.unlockedSkins = unlockedSet;

    var rawEq = typeof raw.equippedSkin === 'string' ? raw.equippedSkin : (typeof rCos.equippedSkin === 'string' ? rCos.equippedSkin : 'skin_default');
    var finalSkin = unlockedSet.indexOf(rawEq) !== -1 ? rawEq : 'skin_default';
    base.equippedSkin = finalSkin;
    base.cosmetics.equippedSkin = finalSkin;
    var branchKeys = Object.keys(base.cosmetics.equippedByBranch);
    for (var bi = 0; bi < branchKeys.length; bi++) {
      base.cosmetics.equippedByBranch[branchKeys[bi]] = finalSkin;
    }

    return base;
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

  function loadLocal() {
    var rawStr = readRawLocal();
    if (!rawStr) {
      var fresh = NS.createDefaultMetaSave();
      NS.state.meta = fresh;
      return { ok: true, recovered: false, mode: _storageMode, meta: fresh };
    }
    try {
      var parsed = JSON.parse(rawStr);
      var clean = sanitizeMetaSave(parsed);
      NS.state.meta = clean;
      return { ok: true, recovered: false, mode: _storageMode, meta: clean };
    } catch (_err) {
      var reset = NS.createDefaultMetaSave();
      NS.state.meta = reset;
      saveLocal(reset);
      return { ok: true, recovered: true, mode: _storageMode, meta: reset };
    }
  }

  function saveLocal(metaOverride) {
    var target = sanitizeMetaSave(metaOverride || NS.state.meta);
    NS.state.meta = target;
    try {
      var json = JSON.stringify(target);
      writeRawLocal(json);
      return { ok: true, mode: _storageMode, bytes: json.length };
    } catch (_err) {
      return { ok: false, mode: _storageMode, bytes: 0 };
    }
  }

  // ==================== 4. TALENT UPGRADE, FREE 100% RESET & SKIN EQUIP ====================
  function refreshLivePlayerFromMeta() {
    if (NS.engine.combat && NS.engine.combat.syncMetaToActors) {
      NS.engine.combat.syncMetaToActors();
    }
  }

  function upgradeTalent(talentId) {
    var metaData = NS.data && NS.data.meta;
    if (!metaData || !metaData.talents[talentId]) return { ok: false, error: 'UNKNOWN_TALENT' };
    var def = metaData.talents[talentId];
    var meta = NS.state.meta;
    var curLv = (meta.talents && meta.talents[talentId]) || 0;
    if (curLv >= def.maxLevel) return { ok: false, error: 'MAX_LEVEL' };

    var cost = metaData.getTalentCost(talentId, curLv);
    var curAmt = (meta.currencies && meta.currencies[def.currencyId]) || 0;
    if (curAmt < cost) return { ok: false, error: 'INSUFFICIENT_CURRENCY', cost: cost, have: curAmt };

    meta.currencies[def.currencyId] = curAmt - cost;
    meta.talents[talentId] = curLv + 1;
    saveLocal(meta);
    refreshLivePlayerFromMeta();
    return { ok: true, talentId: talentId, newLevel: curLv + 1, cost: cost };
  }

  function resetTalents(treeIdOptional) {
    var metaData = NS.data && NS.data.meta;
    if (!metaData) return { ok: false, error: 'NO_META_DATA' };
    var meta = NS.state.meta;
    var refunded = { dust: 0, core: 0, coin: 0 };
    var totalRefundCount = 0;

    for (var i = 0; i < metaData.talentIds.length; i++) {
      var id = metaData.talentIds[i];
      var def = metaData.talents[id];
      if (treeIdOptional && def.treeId !== treeIdOptional) continue;
      var lv = Math.min(def.maxLevel, Math.max(0, (meta.talents[id] | 0)));
      if (lv <= 0) continue;
      for (var k = 0; k < lv; k++) {
        refunded[def.currencyId] += (def.costs[k] || 20);
      }
      meta.talents[id] = 0;
      totalRefundCount += lv;
    }

    meta.currencies.dust = Math.min(999999, (meta.currencies.dust || 0) + refunded.dust);
    meta.currencies.core = Math.min(999999, (meta.currencies.core || 0) + refunded.core);
    meta.currencies.coin = Math.min(999999, (meta.currencies.coin || 0) + refunded.coin);

    saveLocal(meta);
    refreshLivePlayerFromMeta();
    return { ok: true, refunded: refunded, levelsReset: totalRefundCount };
  }

  function equipSkin(skinId) {
    var metaData = NS.data && NS.data.meta;
    var meta = NS.state.meta;
    if (!metaData || !metaData.skins[skinId]) return { ok: false, error: 'UNKNOWN_SKIN' };
    var unlocked = (meta.cosmetics && meta.cosmetics.unlockedSkins) || ['skin_default'];
    if (unlocked.indexOf(skinId) === -1) return { ok: false, error: 'SKIN_LOCKED' };

    meta.equippedSkin = skinId;
    meta.cosmetics.equippedSkin = skinId;
    var bKeys = Object.keys(meta.cosmetics.equippedByBranch || {});
    for (var i = 0; i < bKeys.length; i++) {
      meta.cosmetics.equippedByBranch[bKeys[i]] = skinId;
    }
    saveLocal(meta);
    refreshLivePlayerFromMeta();
    return { ok: true, skinId: skinId };
  }

  // ==================== 5. BASE64 BACKUP CODE EXPORT / IMPORT ====================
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

  // ==================== 6. SUPABASE OPTION A REST RPC CLOUD SYNC (ZERO EXTERNAL SDK) ====================
  function getCooldownRemainingMs() {
    var cd = (NS.config && NS.config.CLOUD_SYNC_COOLDOWN_MS) || 5000;
    var elapsed = Date.now() - _lastSyncTs;
    return elapsed >= cd ? 0 : (cd - elapsed);
  }

  function mapRpcError(code) {
    if (code === 'WRONG_PASSCODE') return '通行碼錯誤：此代號已被綁定，請輸入正確通行碼';
    if (code === 'NOT_FOUND') return '雲端查無此玩家代號，請先「上傳存檔」建立紀錄';
    if (code === 'INVALID_HANDLE') return '玩家代號格式錯誤（限 2～20 碼中英文、數字、_ 或 -）';
    if (code === 'INVALID_PASS_HASH') return '通行碼雜湊驗證失敗';
    if (code === 'PAYLOAD_TOO_LARGE') return '存檔體積超過 64 KB 上限';
    return '雲端伺服器回應錯誤：' + String(code || 'UNKNOWN');
  }

  function callSupabaseRpc(rpcName, bodyObj) {
    var baseUrl = (NS.config && NS.config.SUPABASE_URL) || '';
    var anonKey = (NS.config && NS.config.SUPABASE_ANON_KEY) || '';
    if (!baseUrl || !anonKey) {
      return Promise.resolve({ ok: false, error: '未設定 Supabase 連線資訊（維持本機存檔模式）' });
    }
    if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
      return Promise.resolve({ ok: false, error: '此環境不支援網路連線（維持本機存檔模式）' });
    }

    var endpoint = baseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/' + rpcName;
    return window.fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': anonKey,
        'Authorization': 'Bearer ' + anonKey
      },
      body: JSON.stringify(bodyObj)
    }).then(function (resp) {
      return resp.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (_e) {}
        if (!resp.ok) {
          var hint = (data && (data.message || data.error)) || ('HTTP ' + resp.status);
          return { ok: false, error: '雲端請求失敗（請確認已執行 supabase_setup.sql）：' + hint };
        }
        if (data && data.ok === false) {
          return { ok: false, error: mapRpcError(data.error), code: data.error };
        }
        return data || { ok: true };
      });
    }).catch(function () {
      return { ok: false, error: '網路離線或連線受阻，已安全保留本機存檔' };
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

  function syncUpload(handle, passcode) {
    var rem = getCooldownRemainingMs();
    if (rem > 0) {
      return Promise.resolve({ ok: false, error: '同步冷卻中，請於 ' + Math.ceil(rem / 1000) + ' 秒後再試', remainingMs: rem });
    }
    var chk = validateCloudInputs(handle, passcode);
    if (!chk.ok) return Promise.resolve(chk);

    _lastSyncTs = Date.now();
    _lastSyncStatus = '正在上傳至雲端...';
    return hashPasscode(chk.handle, chk.passcode).then(function (passHash) {
      var payload = sanitizeMetaSave(NS.state.meta);
      payload.playerHandle = chk.handle;
      return callSupabaseRpc('rpc_upsert_profile', {
        p_handle: chk.handle,
        p_pass_hash: passHash,
        p_save_version: payload.saveVersion,
        p_payload: payload
      }).then(function (res) {
        if (!res || !res.ok) {
          _lastSyncStatus = (res && res.error) || '上傳失敗（保留本機存檔）';
          return { ok: false, error: _lastSyncStatus };
        }
        NS.state.meta.playerHandle = chk.handle;
        NS.state.meta.cloudUpdatedAt = res.updated_at || new Date().toISOString();
        saveLocal(NS.state.meta);
        _lastSyncStatus = (res.created ? '已建立雲端檔並同步：' : '已上傳最新存檔：') + chk.handle;
        return { ok: true, created: !!res.created, updatedAt: NS.state.meta.cloudUpdatedAt, message: _lastSyncStatus };
      });
    });
  }

  function syncDownload(handle, passcode) {
    var rem = getCooldownRemainingMs();
    if (rem > 0) {
      return Promise.resolve({ ok: false, error: '同步冷卻中，請於 ' + Math.ceil(rem / 1000) + ' 秒後再試', remainingMs: rem });
    }
    var chk = validateCloudInputs(handle, passcode);
    if (!chk.ok) return Promise.resolve(chk);

    _lastSyncTs = Date.now();
    _lastSyncStatus = '正在從雲端下載...';
    return hashPasscode(chk.handle, chk.passcode).then(function (passHash) {
      return callSupabaseRpc('rpc_load_profile', {
        p_handle: chk.handle,
        p_pass_hash: passHash
      }).then(function (res) {
        if (!res || !res.ok || !res.payload) {
          _lastSyncStatus = (res && res.error) || '下載失敗（保留本機存檔）';
          return { ok: false, error: _lastSyncStatus };
        }
        var clean = sanitizeMetaSave(res.payload);
        clean.playerHandle = chk.handle;
        clean.cloudUpdatedAt = res.updated_at || new Date().toISOString();
        NS.state.meta = clean;
        saveLocal(clean);
        refreshLivePlayerFromMeta();
        _lastSyncStatus = '已自雲端還原存檔：' + chk.handle;
        return { ok: true, meta: clean, updatedAt: clean.cloudUpdatedAt, message: _lastSyncStatus };
      });
    });
  }

  function getStatusInfo() {
    return {
      storageMode: _storageMode,
      lastSyncStatus: _lastSyncStatus,
      cooldownRemainingMs: getCooldownRemainingMs(),
      playerHandle: (NS.state.meta && NS.state.meta.playerHandle) || '',
      displayName: sanitizeDisplayName(NS.state.meta && NS.state.meta.displayName),
      cloudUpdatedAt: (NS.state.meta && NS.state.meta.cloudUpdatedAt) || null
    };
  }

  var api = {
    sha256Pure: sha256Pure,
    sha256Async: sha256Async,
    hashPasscode: hashPasscode,
    isValidHandle: isValidHandle,
    sanitizeDisplayName: sanitizeDisplayName,
    setDisplayName: setDisplayName,
    sanitizeMetaSave: sanitizeMetaSave,
    loadLocal: loadLocal,
    saveLocal: saveLocal,
    upgradeTalent: upgradeTalent,
    resetTalents: resetTalents,
    equipSkin: equipSkin,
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
