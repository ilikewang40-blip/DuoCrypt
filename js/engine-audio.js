(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-audio.js');
  }

  var _ctx = null;
  var _sfxMasterGain = null;
  var _bgmMasterGain = null;
  var _bgmSoftGain = null;
  var _bgmLowpass = null;
  var _noiseBuffer = null;

  var _muted = false;
  var _bgmVol = (NS.config && typeof NS.config.DEFAULT_BGM_VOLUME === 'number') ? NS.config.DEFAULT_BGM_VOLUME : 0.65;
  var _sfxVol = (NS.config && typeof NS.config.DEFAULT_SFX_VOLUME === 'number') ? NS.config.DEFAULT_SFX_VOLUME : 0.85;
  var _unlocked = false;

  // Phase 6: 9-Track Dual-Bus Web Audio BGM Engine State
  var _desiredTrackKey = null;
  var _playingTrackKey = null;
  var _playToken = 0;
  var _softened = false;
  var _softGainTarget = 1.0;
  var _lowpassFreqTarget = (NS.config && NS.config.BGM_NORMAL_LOWPASS_HZ) || 20000;
  var _pendingStartOnUnlock = false;
  var _isPageHidden = false;
  var _visibilityBound = false;

  // Phase 6.1 Mobile RAM-Safe LRU Decoded AudioBuffer Cache (Mobile/iOS = 1 track, Desktop = 2 tracks)
  var _bgmCache = {};
  var _bgmCacheOrder = [];
  var _inflightFetches = {};
  var _mobileCacheOverride = null;

  function detectMobileAudioDevice() {
    if (typeof _mobileCacheOverride === 'boolean') return _mobileCacheOverride;
    var touchPts = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    var memGb = (typeof navigator !== 'undefined' && typeof navigator.deviceMemory === 'number') ? navigator.deviceMemory : 8;
    var coarse = false;
    try {
      coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    } catch (_e) {}
    return touchPts > 0 || /Mobi|Android|iPhone|iPad|iPod/i.test(ua) || coarse || memGb <= 4;
  }

  function getMaxBgmCacheTracks() {
    var mobCap = (NS.config && NS.config.BGM_LRU_MAX_TRACKS_MOBILE) || 1;
    var deskCap = (NS.config && NS.config.BGM_LRU_MAX_TRACKS_DESKTOP) || 2;
    return detectMobileAudioDevice() ? mobCap : deskCap;
  }

  function setMobileCacheModeForTest(flag) {
    if (!NS.config || !NS.config.IS_LOCAL_DEV) return false;
    _mobileCacheOverride = (typeof flag === 'boolean') ? flag : null;
    pruneBgmCacheToCap();
    return true;
  }

  function pruneBgmCacheToCap() {
    var maxTracks = getMaxBgmCacheTracks();
    var guard = 0;
    while (_bgmCacheOrder.length > maxTracks && guard < 12) {
      guard += 1;
      var evictIdx = -1;
      for (var i = 0; i < _bgmCacheOrder.length - 1; i++) {
        if (!isTrackKeyInUse(_bgmCacheOrder[i])) {
          evictIdx = i;
          break;
        }
      }
      if (evictIdx === -1) {
        // If even oldest is only marked desired/inactive, evict first non-active entry
        for (var j = 0; j < _bgmCacheOrder.length; j++) {
          if (_bgmCacheOrder[j] !== _desiredTrackKey && (!_activeSlot || _activeSlot.trackKey !== _bgmCacheOrder[j])) {
            evictIdx = j;
            break;
          }
        }
      }
      if (evictIdx === -1) break;
      var evictKey = _bgmCacheOrder.splice(evictIdx, 1)[0];
      if (_bgmCache[evictKey]) _bgmCache[evictKey].buffer = null;
      delete _bgmCache[evictKey];
    }
  }

  // Active playing / crossfading BGM nodes & loop scheduler
  var _activeSlot = null; // { trackKey, token, entry, source, gainNode, startedCtxTime, segStartOffset, segEndOffset }
  var _fadingSlots = [];
  var _loopTimerId = 0;
  var _legacyBgmSource = null;
  var _legacyBgmEl = null;

  function getBgmTracksMap() {
    return (NS.config && NS.config.BGM_TRACKS) || {
      lobby: 'audio/bgm_lobby.mp3',
      ch1_stage: 'audio/bgm_ch1_stage.mp3',
      ch1_boss: 'audio/bgm_ch1_boss.mp3',
      ch2_stage: 'audio/bgm_ch2_stage.mp3',
      ch2_boss: 'audio/bgm_ch2_boss.mp3',
      ch3_stage: 'audio/bgm_ch3_stage.mp3',
      ch3_boss: 'audio/bgm_ch3_boss.mp3',
      shop: 'audio/bgm_shop.mp3',
      camp: 'audio/bgm_camp.mp3'
    };
  }

  function loadSavedAudioPrefs() {
    var defBgm = (NS.config && typeof NS.config.DEFAULT_BGM_VOLUME === 'number') ? NS.config.DEFAULT_BGM_VOLUME : 0.65;
    var defSfx = (NS.config && typeof NS.config.DEFAULT_SFX_VOLUME === 'number') ? NS.config.DEFAULT_SFX_VOLUME : 0.85;
    _muted = false;
    _bgmVol = defBgm;
    _sfxVol = defSfx;
    try {
      var key = (NS.config && NS.config.AUDIO_STORAGE_KEY) || 'duocrypt_audio_pref_v1';
      var raw = window.localStorage ? window.localStorage.getItem(key) : null;
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.muted === 'boolean') _muted = parsed.muted;
        var hasNewBgm = Number.isFinite(Number(parsed.bgmVolume));
        var hasNewSfx = Number.isFinite(Number(parsed.sfxVolume));
        if (hasNewBgm) _bgmVol = NS.utils.clamp(Number(parsed.bgmVolume), 0, 1);
        if (hasNewSfx) _sfxVol = NS.utils.clamp(Number(parsed.sfxVolume), 0, 1);
        if (!hasNewSfx) {
          // Lossless migration from legacy single-slider audio pref (masterVolume or 0-100 volume -> sfxVolume, bgmVolume=0.65)
          if (Number.isFinite(Number(parsed.masterVolume))) {
            _sfxVol = NS.utils.clamp(Number(parsed.masterVolume), 0, 1);
          } else if (Number.isFinite(Number(parsed.volume))) {
            var lv = Number(parsed.volume);
            _sfxVol = NS.utils.clamp(lv > 1 ? lv / 100 : lv, 0, 1);
          }
          if (!hasNewBgm) _bgmVol = defBgm;
        }
      }
    } catch (_e) {}
  }

  function saveAudioPrefs() {
    try {
      var key = (NS.config && NS.config.AUDIO_STORAGE_KEY) || 'duocrypt_audio_pref_v1';
      if (window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify({
          bgmVolume: Number(_bgmVol.toFixed(3)),
          sfxVolume: Number(_sfxVol.toFixed(3)),
          muted: _muted
        }));
      }
    } catch (_e) {}
    if (NS.state && NS.state.meta && NS.state.meta.settings) {
      NS.state.meta.settings.muted = _muted;
      NS.state.meta.settings.volume = Math.round(_sfxVol * 100);
      NS.state.meta.settings.bgmVolume = Math.round(_bgmVol * 100);
      NS.state.meta.settings.sfxVolume = Math.round(_sfxVol * 100);
    }
  }

  loadSavedAudioPrefs();

  function ensureContext() {
    if (_ctx) return _ctx;
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      _ctx = new AudioCtx();

      // Independent SFX bus
      _sfxMasterGain = _ctx.createGain();
      _sfxMasterGain.connect(_ctx.destination);

      // Independent BGM bus: trackGain -> bgmLowpass -> bgmSoftGain -> bgmMasterGain -> destination
      _bgmLowpass = _ctx.createBiquadFilter();
      _bgmLowpass.type = 'lowpass';
      _bgmLowpass.Q.setValueAtTime(0.7, _ctx.currentTime);
      _bgmLowpass.frequency.setValueAtTime(_lowpassFreqTarget, _ctx.currentTime);

      _bgmSoftGain = _ctx.createGain();
      _bgmSoftGain.gain.setValueAtTime(_softGainTarget, _ctx.currentTime);

      _bgmMasterGain = _ctx.createGain();

      _bgmLowpass.connect(_bgmSoftGain);
      _bgmSoftGain.connect(_bgmMasterGain);
      _bgmMasterGain.connect(_ctx.destination);

      applyGains();

      var len = Math.floor(_ctx.sampleRate * 0.45);
      _noiseBuffer = _ctx.createBuffer(1, len, _ctx.sampleRate);
      var data = _noiseBuffer.getChannelData(0);
      var seed = 0x13579bdf;
      for (var i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[i] = (seed / 2147483648) - 1;
      }
    } catch (_e) {
      _ctx = null;
    }
    return _ctx;
  }

  function applyGains() {
    if (!_ctx) return;
    var now = _ctx.currentTime;
    if (_sfxMasterGain) {
      _sfxMasterGain.gain.setTargetAtTime(_muted ? 0 : _sfxVol, now, 0.015);
    }
    if (_bgmMasterGain) {
      _bgmMasterGain.gain.setTargetAtTime(_muted ? 0 : _bgmVol, now, 0.025);
    }
  }

  function applySoftenParams(fadeSec) {
    if (!_ctx || !_bgmLowpass || !_bgmSoftGain) return;
    var now = _ctx.currentTime;
    var dur = (typeof fadeSec === 'number' && fadeSec >= 0)
      ? fadeSec
      : ((NS.config && NS.config.BGM_SOFT_FADE_SEC) || 0.6);
    var targetGain = _softGainTarget;
    var targetFreq = Math.max(200, Math.min(20000, _lowpassFreqTarget));
    try {
      _bgmSoftGain.gain.cancelScheduledValues(now);
      _bgmSoftGain.gain.setValueAtTime(Math.max(0.0001, _bgmSoftGain.gain.value), now);
      if (dur <= 0.005) {
        _bgmSoftGain.gain.setValueAtTime(targetGain, now);
      } else {
        _bgmSoftGain.gain.linearRampToValueAtTime(targetGain, now + dur);
      }

      _bgmLowpass.frequency.cancelScheduledValues(now);
      _bgmLowpass.frequency.setValueAtTime(Math.max(200, _bgmLowpass.frequency.value), now);
      if (dur <= 0.005) {
        _bgmLowpass.frequency.setValueAtTime(targetFreq, now);
      } else {
        _bgmLowpass.frequency.exponentialRampToValueAtTime(targetFreq, now + dur);
      }
    } catch (_e) {}
  }

  function setBgmSoftened(softened, opts) {
    var next = !!softened;
    var o = opts || {};
    var softGain = (NS.config && NS.config.BGM_SOFT_GAIN) || 0.55;
    var softHz = (NS.config && NS.config.BGM_SOFT_LOWPASS_HZ) || 1150;
    var normHz = (NS.config && NS.config.BGM_NORMAL_LOWPASS_HZ) || 20000;
    var changed = (next !== _softened);
    _softened = next;
    _softGainTarget = next ? softGain : 1.0;
    _lowpassFreqTarget = next ? softHz : normHz;
    if (changed || o.force) {
      applySoftenParams(o.fadeSec);
    }
    return _softened;
  }

  function analyzeBufferTrim(audioBuffer) {
    var dur = audioBuffer ? (audioBuffer.duration || 0) : 0;
    if (!audioBuffer || dur <= 0) return { trimStart: 0, trimEnd: 0 };
    var sr = audioBuffer.sampleRate || 44100;
    var chCount = Math.min(2, audioBuffer.numberOfChannels || 1);
    var totalSamples = audioBuffer.length || 0;
    if (totalSamples <= 0) return { trimStart: 0, trimEnd: dur };
    var thresh = (NS.config && NS.config.BGM_TRIM_THRESHOLD) || 0.004;
    var channels = [];
    for (var c = 0; c < chCount; c++) channels.push(audioBuffer.getChannelData(c));

    var stride = 64;
    var firstIdx = 0;
    var foundStart = false;
    for (var i = 0; i < totalSamples; i += stride) {
      for (var c1 = 0; c1 < chCount; c1++) {
        if (Math.abs(channels[c1][i]) >= thresh) {
          firstIdx = Math.max(0, i - stride);
          foundStart = true;
          break;
        }
      }
      if (foundStart) break;
    }
    if (foundStart) {
      for (var rf = firstIdx; rf < Math.min(totalSamples, firstIdx + stride * 2); rf++) {
        var hit = false;
        for (var c1r = 0; c1r < chCount; c1r++) {
          if (Math.abs(channels[c1r][rf]) >= thresh) { hit = true; break; }
        }
        if (hit) { firstIdx = rf; break; }
      }
    }

    var lastIdx = totalSamples - 1;
    var foundEnd = false;
    for (var j = totalSamples - 1; j >= 0; j -= stride) {
      for (var c2 = 0; c2 < chCount; c2++) {
        if (Math.abs(channels[c2][j]) >= thresh) {
          lastIdx = Math.min(totalSamples - 1, j + stride);
          foundEnd = true;
          break;
        }
      }
      if (foundEnd) break;
    }
    if (foundEnd) {
      for (var re = lastIdx; re >= Math.max(0, lastIdx - stride * 2); re--) {
        var hitE = false;
        for (var c2r = 0; c2r < chCount; c2r++) {
          if (Math.abs(channels[c2r][re]) >= thresh) { hitE = true; break; }
        }
        if (hitE) { lastIdx = re; break; }
      }
    }

    var trimStart = Math.max(0, (firstIdx / sr) - 0.02);
    var trimEnd = Math.min(dur, (lastIdx / sr) + 0.04);
    if (!foundStart || !foundEnd || (trimEnd - trimStart) < 4.0) {
      trimStart = 0;
      trimEnd = dur;
    }
    return {
      trimStart: Number(trimStart.toFixed(3)),
      trimEnd: Number(trimEnd.toFixed(3))
    };
  }

  function touchBgmCacheLru(trackKey) {
    var idx = _bgmCacheOrder.indexOf(trackKey);
    if (idx !== -1) _bgmCacheOrder.splice(idx, 1);
    _bgmCacheOrder.push(trackKey);
  }

  function isTrackKeyInUse(trackKey) {
    if (_activeSlot && _activeSlot.trackKey === trackKey) return true;
    if (_desiredTrackKey === trackKey) return true;
    for (var i = 0; i < _fadingSlots.length; i++) {
      if (_fadingSlots[i] && _fadingSlots[i].trackKey === trackKey) return true;
    }
    return false;
  }

  function storeBgmCacheEntry(trackKey, entry) {
    _bgmCache[trackKey] = entry;
    touchBgmCacheLru(trackKey);
    pruneBgmCacheToCap();
  }

  function evictOtherChapterBgmCache(activeChapterPrefix) {
    if (!activeChapterPrefix) return;
    var prefixes = ['ch1_', 'ch2_', 'ch3_'];
    for (var i = _bgmCacheOrder.length - 1; i >= 0; i--) {
      var k = _bgmCacheOrder[i];
      if (isTrackKeyInUse(k)) continue;
      for (var p = 0; p < prefixes.length; p++) {
        if (prefixes[p] !== activeChapterPrefix && k.indexOf(prefixes[p]) === 0) {
          _bgmCacheOrder.splice(i, 1);
          delete _bgmCache[k];
          break;
        }
      }
    }
  }

  function decodeBufferCompat(ctx, arrayBuf) {
    return new Promise(function (resolve, reject) {
      try {
        var res = ctx.decodeAudioData(arrayBuf, function (decoded) {
          resolve(decoded);
        }, function (err) {
          reject(err || new Error('decodeAudioData failed'));
        });
        if (res && typeof res.then === 'function') {
          res.then(resolve, reject);
        }
      } catch (e) {
        reject(e);
      }
    });
  }

  function fetchAndDecodeTrack(trackKey, opts) {
    var o = opts || {};
    var tracks = getBgmTracksMap();
    var url = tracks[trackKey];
    if (!url) return Promise.resolve(null);
    if (!o.bypassCache && _bgmCache[trackKey]) {
      touchBgmCacheLru(trackKey);
      return Promise.resolve(_bgmCache[trackKey]);
    }
    if (!o.bypassCache && _inflightFetches[trackKey]) {
      return _inflightFetches[trackKey];
    }
    var ctx = ensureContext();
    if (!ctx || typeof window.fetch !== 'function') {
      return Promise.resolve(null);
    }
    // File protocol cannot fetch local audio via XHR/fetch cleanly in browsers
    try {
      if (window.location && window.location.protocol === 'file:') {
        return Promise.resolve(null);
      }
    } catch (_ef) {}

    var p = window.fetch(url).then(function (resp) {
      if (!resp || !resp.ok) return null;
      return resp.arrayBuffer().then(function (ab) {
        return decodeBufferCompat(ctx, ab).then(function (audioBuf) {
          var trim = analyzeBufferTrim(audioBuf);
          var entry = {
            trackKey: trackKey,
            url: url,
            status: resp.status,
            buffer: audioBuf,
            duration: audioBuf.duration || 0,
            trimStart: trim.trimStart,
            trimEnd: trim.trimEnd
          };
          if (!o.bypassCache) {
            storeBgmCacheEntry(trackKey, entry);
          }
          return entry;
        });
      });
    }).catch(function () {
      return null;
    }).then(function (entry) {
      if (!o.bypassCache) delete _inflightFetches[trackKey];
      return entry;
    });

    if (!o.bypassCache) _inflightFetches[trackKey] = p;
    return p;
  }

  function clearLoopTimer() {
    if (_loopTimerId) {
      clearTimeout(_loopTimerId);
      _loopTimerId = 0;
    }
  }

  function disposeSlotNode(slot) {
    if (!slot) return;
    try {
      if (slot.source) {
        slot.source.onended = null;
        try { slot.source.stop(); } catch (_e1) {}
        try { slot.source.disconnect(); } catch (_e2) {}
      }
      if (slot.gainNode) {
        try { slot.gainNode.disconnect(); } catch (_e3) {}
      }
    } catch (_e4) {}
    slot.source = null;
    slot.gainNode = null;
  }

  function fadeOutAndDisposeSlot(slot, fadeSec, startAtCtxTime) {
    if (!slot || !slot.source || !slot.gainNode || !_ctx) {
      disposeSlotNode(slot);
      return;
    }
    var fade = Math.max(0.02, fadeSec || 0.25);
    var t0 = (typeof startAtCtxTime === 'number' && startAtCtxTime > _ctx.currentTime)
      ? startAtCtxTime
      : _ctx.currentTime;
    try {
      slot.gainNode.gain.cancelScheduledValues(t0);
      slot.gainNode.gain.setValueAtTime(Math.max(0.0001, slot.gainNode.gain.value), t0);
      slot.gainNode.gain.linearRampToValueAtTime(0.0001, t0 + fade);
      slot.source.stop(t0 + fade + 0.04);
    } catch (_e) {
      disposeSlotNode(slot);
      return;
    }
    _fadingSlots.push(slot);
    var cleanupDelay = Math.max(80, Math.round(((t0 - _ctx.currentTime) + fade + 0.12) * 1000));
    setTimeout(function () {
      disposeSlotNode(slot);
      var idx = _fadingSlots.indexOf(slot);
      if (idx !== -1) _fadingSlots.splice(idx, 1);
      // Immediately release old decoded PCM AudioBuffer after 1.2s Crossfade finishes (crucial for iPhone X 3GB RAM!)
      pruneBgmCacheToCap();
    }, cleanupDelay);
  }

  function scheduleSeamlessLoopForActiveSlot() {
    clearLoopTimer();
    if (!_activeSlot || !_ctx || _isPageHidden) return;
    var slot = _activeSlot;
    var segLen = Math.max(1.0, slot.segEndOffset - slot.segStartOffset);
    var overlap = Math.min(
      (NS.config && NS.config.BGM_LOOP_OVERLAP_SEC) || 1.5,
      Math.max(0.25, segLen * 0.18)
    );
    var elapsed = Math.max(0, _ctx.currentTime - slot.startedCtxTime);
    var remainUntilOverlap = (segLen - overlap) - elapsed;
    var leadMs = Math.max(60, Math.round((remainUntilOverlap - 0.15) * 1000));
    var expectedToken = slot.token;

    _loopTimerId = setTimeout(function () {
      _loopTimerId = 0;
      if (_isPageHidden || !_ctx || !_activeSlot || _activeSlot.token !== expectedToken) return;
      if (_ctx.state !== 'running') {
        scheduleSeamlessLoopForActiveSlot();
        return;
      }
      var curSlot = _activeSlot;
      var entry = curSlot.entry;
      if (!entry || !entry.buffer) return;

      var curSegLen = Math.max(1.0, curSlot.segEndOffset - curSlot.segStartOffset);
      var curOverlap = Math.min(
        (NS.config && NS.config.BGM_LOOP_OVERLAP_SEC) || 1.5,
        Math.max(0.25, curSegLen * 0.18)
      );
      var loopAt = Math.max(_ctx.currentTime + 0.03, curSlot.startedCtxTime + (curSegLen - curOverlap));

      // Fade out tail of previous iteration over 1.5s while fading in next iteration from trimStart!
      fadeOutAndDisposeSlot(curSlot, curOverlap, loopAt);
      startEntryPlayback(entry, expectedToken, curOverlap, loopAt);
    }, leadMs);
  }

  function startEntryPlayback(entry, token, fadeInSec, startAtCtxTime) {
    if (!_ctx || !_bgmLowpass || !entry || !entry.buffer) return false;
    try {
      var src = _ctx.createBufferSource();
      src.buffer = entry.buffer;
      var gNode = _ctx.createGain();
      var t0 = (typeof startAtCtxTime === 'number' && startAtCtxTime > _ctx.currentTime)
        ? startAtCtxTime
        : _ctx.currentTime;
      var fade = Math.max(0.03, fadeInSec || 0.25);

      gNode.gain.setValueAtTime(0.0001, t0);
      gNode.gain.linearRampToValueAtTime(1.0, t0 + fade);

      src.connect(gNode);
      gNode.connect(_bgmLowpass);

      var offset = Math.max(0, Math.min(entry.trimStart || 0, Math.max(0, entry.duration - 0.5)));
      var endOff = Math.max(offset + 0.5, Math.min(entry.trimEnd || entry.duration, entry.duration));
      src.start(t0, offset);

      _activeSlot = {
        trackKey: entry.trackKey,
        token: token,
        entry: entry,
        source: src,
        gainNode: gNode,
        startedCtxTime: t0,
        segStartOffset: offset,
        segEndOffset: endOff
      };
      scheduleSeamlessLoopForActiveSlot();
      return true;
    } catch (_e) {
      return false;
    }
  }

  function startDesiredTrackAsync(trackKey, reqToken, fadeSec) {
    if (!_unlocked || _isPageHidden) {
      _pendingStartOnUnlock = true;
      return;
    }
    var ctx = ensureContext();
    if (!ctx) return;

    fetchAndDecodeTrack(trackKey).then(function (entry) {
      if (!entry || reqToken !== _playToken || _desiredTrackKey !== trackKey || _isPageHidden) return;
      if (!_ctx || _ctx.state !== 'running') {
        _pendingStartOnUnlock = true;
        return;
      }
      var xfade = (typeof fadeSec === 'number' && fadeSec >= 0)
        ? fadeSec
        : ((NS.config && NS.config.BGM_CROSSFADE_SEC) || 1.2);
      if (_activeSlot) {
        clearLoopTimer();
        var oldSlot = _activeSlot;
        _activeSlot = null;
        fadeOutAndDisposeSlot(oldSlot, xfade);
      }
      startEntryPlayback(entry, reqToken, xfade);
    }).catch(function () {});
  }

  function playBgm(trackKey, opts) {
    var tracks = getBgmTracksMap();
    if (!trackKey || !tracks[trackKey]) return false;
    var o = opts || {};

    // Seamless Same-Track Carryover: NEVER restart, NEVER reset playToken, NEVER re-crossfade if same track!
    if (trackKey === _desiredTrackKey && _playToken > 0) {
      if (typeof o.softened === 'boolean') {
        setBgmSoftened(o.softened, { fadeSec: o.softFadeSec });
      }
      if (_unlocked && !_activeSlot && !_isPageHidden && _ctx && _ctx.state === 'running') {
        startDesiredTrackAsync(trackKey, _playToken, 0.45);
      }
      return true;
    }

    _desiredTrackKey = trackKey;
    _playingTrackKey = trackKey;
    _playToken += 1;
    var reqToken = _playToken;

    if (typeof o.softened === 'boolean') {
      setBgmSoftened(o.softened, { fadeSec: o.softFadeSec });
    }

    // Proactively release previous chapter PCM caches when entering a new chapter track
    if (trackKey.indexOf('ch1_') === 0) evictOtherChapterBgmCache('ch1_');
    else if (trackKey.indexOf('ch2_') === 0) evictOtherChapterBgmCache('ch2_');
    else if (trackKey.indexOf('ch3_') === 0) evictOtherChapterBgmCache('ch3_');

    var fadeSec = (typeof o.fadeSec === 'number') ? o.fadeSec : ((NS.config && NS.config.BGM_CROSSFADE_SEC) || 1.2);
    pruneBgmCacheToCap();
    startDesiredTrackAsync(trackKey, reqToken, fadeSec);
    return true;
  }

  function seedCacheEntryForTest(trackKey) {
    if (!NS.config || !NS.config.IS_LOCAL_DEV || !trackKey) return false;
    storeBgmCacheEntry(trackKey, {
      trackKey: trackKey,
      url: getBgmTracksMap()[trackKey] || '',
      status: 200,
      buffer: null,
      duration: 60,
      trimStart: 0,
      trimEnd: 60
    });
    return true;
  }

  function stopBgm(fadeSec) {
    clearLoopTimer();
    var fade = Math.max(0, fadeSec === undefined ? 0.25 : fadeSec);
    if (_activeSlot) {
      var s = _activeSlot;
      _activeSlot = null;
      if (fade > 0.01 && _ctx) fadeOutAndDisposeSlot(s, fade);
      else disposeSlotNode(s);
    }
    for (var fi = _fadingSlots.length - 1; fi >= 0; fi--) {
      disposeSlotNode(_fadingSlots[fi]);
    }
    _fadingSlots = [];
    if (_legacyBgmSource) {
      try {
        _legacyBgmSource.stop();
        _legacyBgmSource.disconnect();
      } catch (_e) {}
      _legacyBgmSource = null;
    }
    if (_legacyBgmEl) {
      try {
        _legacyBgmEl.pause();
        _legacyBgmEl.currentTime = 0;
      } catch (_e2) {}
      _legacyBgmEl = null;
    }
    _playingTrackKey = null;
    _desiredTrackKey = null;
    _pendingStartOnUnlock = false;
  }

  function bindVisibilityLifecycle() {
    if (_visibilityBound || typeof document === 'undefined' || !document.addEventListener) return;
    _visibilityBound = true;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        _isPageHidden = true;
        clearLoopTimer();
        if (_ctx && _ctx.state === 'running' && typeof _ctx.suspend === 'function') {
          try { _ctx.suspend().catch(function () {}); } catch (_e) {}
        }
      } else {
        _isPageHidden = false;
        if (_unlocked && _ctx) {
          var afterResume = function () {
            if (_activeSlot) {
              scheduleSeamlessLoopForActiveSlot();
            } else if (_desiredTrackKey) {
              startDesiredTrackAsync(_desiredTrackKey, _playToken, 0.55);
            }
          };
          if (_ctx.state === 'suspended' && typeof _ctx.resume === 'function') {
            try {
              var pr = _ctx.resume();
              if (pr && typeof pr.then === 'function') pr.then(afterResume, function () {});
              else afterResume();
            } catch (_e2) {}
          } else {
            afterResume();
          }
        }
      }
    });
  }
  bindVisibilityLifecycle();

  function unlock() {
    var ctx = ensureContext();
    if (!ctx) return false;
    _unlocked = true;
    var kickPending = function () {
      if (_isPageHidden) return;
      if ((_pendingStartOnUnlock || !_activeSlot) && _desiredTrackKey) {
        _pendingStartOnUnlock = false;
        startDesiredTrackAsync(_desiredTrackKey, _playToken, 0.65);
      }
    };
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        var p = ctx.resume();
        if (p && typeof p.then === 'function') {
          p.then(kickPending, function () {});
        } else {
          kickPending();
        }
      } catch (_e) {}
    } else {
      kickPending();
    }
    return true;
  }

  function canPlay() {
    if (_muted || !_unlocked) return false;
    var ctx = ensureContext();
    return !!(ctx && ctx.state === 'running');
  }

  function playTone(freqStart, freqEnd, duration, type, volume, startOffset) {
    if (!canPlay() || !_sfxMasterGain) return;
    var ctx = _ctx;
    var t0 = ctx.currentTime + (startOffset || 0);
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = type || 'triangle';
    osc.frequency.setValueAtTime(Math.max(20, freqStart), t0);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
    }
    gain.gain.setValueAtTime(Math.max(0.0001, volume || 0.2), t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(_sfxMasterGain);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  function playNoise(duration, filterFreq, q, volume, startOffset) {
    if (!canPlay() || !_noiseBuffer || !_sfxMasterGain) return;
    var ctx = _ctx;
    var t0 = ctx.currentTime + (startOffset || 0);
    var src = ctx.createBufferSource();
    src.buffer = _noiseBuffer;
    var filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq || 900, t0);
    filter.Q.setValueAtTime(q || 1.2, t0);

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, volume || 0.18), t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(_sfxMasterGain);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  }

  function playSwing(opts) {
    var o = opts || {};
    var isRanged = o.weaponType === 'ranged';
    var pitchBoost = (o.comboStep || 0) * 90;
    if (isRanged) {
      playNoise(0.09, 1800 + pitchBoost, 2.2, 0.16);
      playTone(520 + pitchBoost, 260, 0.08, 'triangle', 0.10);
    } else {
      playNoise(0.14, 650 + pitchBoost, 1.1, 0.22);
      playTone(210 + pitchBoost * 0.4, 95, 0.12, 'sawtooth', 0.08);
    }
  }

  function playHit(opts) {
    var o = opts || {};
    var heavy = !!o.heavy;
    var crit = !!o.crit;
    playTone(heavy ? 130 : 185, 42, heavy ? 0.16 : 0.10, 'triangle', heavy ? 0.34 : 0.22);
    playNoise(heavy ? 0.14 : 0.08, heavy ? 520 : 1100, 0.9, heavy ? 0.26 : 0.16);
    if (crit) {
      playTone(880, 1320, 0.11, 'sine', 0.14, 0.01);
    }
  }

  function playChargeTick(ratio) {
    var base = 260 + NS.utils.clamp(ratio || 0, 0, 1) * 420;
    playTone(base, base * 1.12, 0.06, 'sine', 0.08);
  }

  function playChargeFull() {
    playTone(523.25, 783.99, 0.14, 'triangle', 0.18, 0);
    playTone(1046.5, 1318.5, 0.18, 'sine', 0.14, 0.04);
  }

  function playPoiseBreak() {
    playTone(180, 52, 0.28, 'sawtooth', 0.30, 0);
    playNoise(0.24, 1500, 0.7, 0.28, 0);
    playTone(620, 930, 0.22, 'triangle', 0.18, 0.03);
    playTone(930, 1240, 0.26, 'sine', 0.15, 0.08);
  }

  function playDodge() {
    playNoise(0.13, 1200, 1.4, 0.16);
    playTone(280, 150, 0.11, 'sine', 0.10);
  }

  function playSkill(opts) {
    var o = opts || {};
    var isUlt = o.slot === 2;
    if (isUlt) {
      playTone(220, 660, 0.22, 'sawtooth', 0.20, 0);
      playTone(440, 880, 0.28, 'triangle', 0.18, 0.06);
      playNoise(0.25, 900, 0.8, 0.22, 0.04);
    } else {
      playTone(320, 540, 0.16, 'triangle', 0.18, 0);
      playNoise(0.15, 1300, 1.1, 0.18, 0.02);
    }
  }

  function playPotion() {
    playTone(440, 554.37, 0.10, 'sine', 0.14, 0);
    playTone(554.37, 659.25, 0.12, 'sine', 0.14, 0.08);
    playTone(659.25, 880, 0.18, 'triangle', 0.16, 0.16);
  }

  function playUiClick() {
    playTone(640, 780, 0.045, 'sine', 0.09);
  }

  function playWarning() {
    playTone(420, 290, 0.12, 'sawtooth', 0.11, 0);
  }

  function playLevelUp() {
    playTone(523.25, 659.25, 0.14, 'triangle', 0.18, 0);
    playTone(659.25, 783.99, 0.14, 'triangle', 0.18, 0.09);
    playTone(783.99, 1046.5, 0.26, 'sine', 0.20, 0.18);
  }

  function playPortalOpen() {
    playTone(260, 520, 0.26, 'sine', 0.16, 0);
    playTone(520, 780, 0.28, 'triangle', 0.14, 0.10);
  }

  function playReviveComplete() {
    playTone(392, 587.33, 0.16, 'sine', 0.18, 0);
    playTone(587.33, 880, 0.24, 'triangle', 0.18, 0.10);
  }

  function playPickup() {
    playTone(880, 1174.66, 0.09, 'sine', 0.12, 0);
  }

  function mountBgm(urlOrAudioBuffer, opts) {
    var ctx = ensureContext();
    if (!ctx || !_bgmLowpass) return false;
    stopBgm(0);
    var loop = !opts || opts.loop !== false;
    if (typeof urlOrAudioBuffer === 'string' && urlOrAudioBuffer) {
      try {
        var el = new Audio(urlOrAudioBuffer);
        el.loop = loop;
        el.crossOrigin = 'anonymous';
        var node = ctx.createMediaElementSource(el);
        node.connect(_bgmLowpass);
        _legacyBgmEl = el;
        el.play().catch(function () {});
        return true;
      } catch (_e) {
        return false;
      }
    }
    if (urlOrAudioBuffer && typeof urlOrAudioBuffer.getChannelData === 'function') {
      try {
        var src = ctx.createBufferSource();
        src.buffer = urlOrAudioBuffer;
        src.loop = loop;
        src.connect(_bgmLowpass);
        src.start();
        _legacyBgmSource = src;
        return true;
      } catch (_e2) {
        return false;
      }
    }
    return false;
  }

  function setMuted(muted) {
    _muted = !!muted;
    applyGains();
    saveAudioPrefs();
  }

  function setSfxVolume(v) {
    _sfxVol = NS.utils.clamp(Number(v) || 0, 0, 1);
    applyGains();
    saveAudioPrefs();
  }

  function setBgmVolume(v) {
    _bgmVol = NS.utils.clamp(Number(v) || 0, 0, 1);
    applyGains();
    saveAudioPrefs();
  }

  function setMasterVolume(v) {
    setSfxVolume(v);
  }

  function reloadAudioPrefs() {
    loadSavedAudioPrefs();
    applyGains();
    return getState();
  }

  function getState() {
    return {
      unlocked: _unlocked,
      muted: _muted,
      masterVolume: _sfxVol,
      sfxVolume: _sfxVol,
      bgmVolume: _bgmVol
    };
  }

  function getBgmState() {
    return {
      targetKey: _desiredTrackKey,
      playingKey: _playingTrackKey,
      playToken: _playToken,
      softened: _softened,
      softGainTarget: _softGainTarget,
      lowpassFreq: _lowpassFreqTarget,
      bgmVolume: _bgmVol,
      sfxVolume: _sfxVol,
      muted: _muted,
      cachedKeys: _bgmCacheOrder.slice(),
      cacheCap: getMaxBgmCacheTracks(),
      isMobileCacheMode: detectMobileAudioDevice(),
      activeNodeCount: (_activeSlot ? 1 : 0) + _fadingSlots.length
    };
  }

  function decodeTrackForVerify(trackKey) {
    return fetchAndDecodeTrack(trackKey, { bypassCache: true }).then(function (entry) {
      if (!entry) return { ok: false, trackKey: trackKey, status: 0, duration: 0, trimStart: 0, trimEnd: 0 };
      return {
        ok: entry.status === 200 && entry.duration > 10 && entry.trimEnd > entry.trimStart,
        trackKey: trackKey,
        url: entry.url,
        status: entry.status,
        duration: Number(entry.duration.toFixed(2)),
        trimStart: entry.trimStart,
        trimEnd: entry.trimEnd
      };
    });
  }

  function playFlailWhirl() {
    playNoise(0.28, 420, 0.9, 0.24, 0);
    playTone(135, 220, 0.22, 'sawtooth', 0.14, 0.02);
    playTone(860, 520, 0.07, 'triangle', 0.10, 0.08);
    playNoise(0.24, 620, 1.1, 0.26, 0.24);
    playTone(170, 290, 0.20, 'sawtooth', 0.16, 0.26);
    playTone(1040, 620, 0.06, 'triangle', 0.11, 0.34);
  }

  function playBombTick(urgency) {
    var u = NS.utils.clamp(urgency || 0, 0, 1);
    var freq = 580 + u * 520;
    playTone(freq, freq * 1.16, 0.075, 'square', 0.12 + u * 0.06, 0);
  }

  function playMortarLaunch() {
    playTone(155, 58, 0.22, 'triangle', 0.30, 0);
    playNoise(0.18, 520, 0.85, 0.24, 0.01);
  }

  function playSteamJet(isWarn) {
    if (isWarn) {
      playNoise(0.22, 2400, 2.2, 0.12, 0);
      playTone(1380, 1620, 0.14, 'sine', 0.05, 0.02);
    } else {
      playNoise(0.46, 1650, 0.9, 0.28, 0);
      playNoise(0.32, 3200, 1.4, 0.16, 0.05);
      playTone(210, 115, 0.25, 'triangle', 0.12, 0);
    }
  }

  function playOverseerPhase2() {
    playTone(980, 740, 0.18, 'triangle', 0.22, 0);
    playTone(1480, 1120, 0.14, 'sine', 0.15, 0.04);
    playTone(128, 54, 0.42, 'sawtooth', 0.26, 0.06);
    playNoise(0.30, 680, 0.8, 0.24, 0.08);
  }

  function playHammerQuake() {
    playTone(110, 38, 0.34, 'triangle', 0.34, 0);
    playNoise(0.24, 420, 0.75, 0.26, 0.02);
  }

  function playBossPhase2Roar() {
    playTone(92, 34, 0.85, 'sawtooth', 0.34, 0);
    playNoise(0.72, 320, 0.65, 0.32, 0.02);
    playTone(220, 145, 0.45, 'triangle', 0.22, 0.16);
    playTone(680, 960, 0.28, 'sine', 0.14, 0.36);
    playNoise(0.50, 820, 1.1, 0.24, 0.48);
  }

  function playArbiterChime() {
    playTone(523.25, 1046.5, 0.42, 'sine', 0.20, 0);
    playTone(659.25, 1318.5, 0.46, 'triangle', 0.16, 0.06);
    playTone(783.99, 1567.98, 0.56, 'sine', 0.18, 0.12);
    playTone(1046.5, 2093.0, 0.62, 'sine', 0.12, 0.20);
    playNoise(0.28, 1200, 1.4, 0.14, 0.04);
  }

  function dispose() {
    stopBgm(0);
    _bgmCache = {};
    _bgmCacheOrder = [];
    _inflightFetches = {};
    if (_ctx && typeof _ctx.close === 'function') {
      try {
        _ctx.close().catch(function () {});
      } catch (_e) {}
    }
    _ctx = null;
    _sfxMasterGain = null;
    _bgmMasterGain = null;
    _bgmSoftGain = null;
    _bgmLowpass = null;
    _unlocked = false;
  }

  NS.engine.audio = {
    unlock: unlock,
    setMuted: setMuted,
    setMasterVolume: setMasterVolume,
    setSfxVolume: setSfxVolume,
    setBgmVolume: setBgmVolume,
    reloadAudioPrefs: reloadAudioPrefs,
    getState: getState,
    playBgm: playBgm,
    stopBgm: stopBgm,
    setBgmSoftened: setBgmSoftened,
    getBgmState: getBgmState,
    getMaxBgmCacheTracks: getMaxBgmCacheTracks,
    setMobileCacheModeForTest: setMobileCacheModeForTest,
    seedCacheEntryForTest: seedCacheEntryForTest,
    evictOtherChapterBgmCache: evictOtherChapterBgmCache,
    decodeTrackForVerify: decodeTrackForVerify,
    playSwing: playSwing,
    playHit: playHit,
    playChargeTick: playChargeTick,
    playChargeFull: playChargeFull,
    playPoiseBreak: playPoiseBreak,
    playDodge: playDodge,
    playSkill: playSkill,
    playPotion: playPotion,
    playUiClick: playUiClick,
    playWarning: playWarning,
    playLevelUp: playLevelUp,
    playPortalOpen: playPortalOpen,
    playReviveComplete: playReviveComplete,
    playPickup: playPickup,
    playFlailWhirl: playFlailWhirl,
    playBombTick: playBombTick,
    playMortarLaunch: playMortarLaunch,
    playSteamJet: playSteamJet,
    playOverseerPhase2: playOverseerPhase2,
    playHammerQuake: playHammerQuake,
    playBossPhase2Roar: playBossPhase2Roar,
    playArbiterChime: playArbiterChime,
    mountBgm: mountBgm,
    dispose: dispose
  };
})();
