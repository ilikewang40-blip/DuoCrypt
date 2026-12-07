(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-audio.js');
  }

  var _ctx = null;
  var _masterGain = null;
  var _sfxGain = null;
  var _bgmGain = null;
  var _noiseBuffer = null;
  var _bgmSource = null;
  var _bgmAudioEl = null;

  var _muted = false;
  var _masterVol = 0.72;
  var _sfxVol = 0.85;
  var _bgmVol = 0.45;
  var _unlocked = false;

  function loadSavedAudioPrefs() {
    try {
      var key = (NS.config && NS.config.AUDIO_STORAGE_KEY) || 'duocrypt_audio_pref_v1';
      var raw = window.localStorage ? window.localStorage.getItem(key) : null;
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.muted === 'boolean') _muted = parsed.muted;
        if (Number.isFinite(Number(parsed.masterVolume))) {
          _masterVol = NS.utils.clamp(Number(parsed.masterVolume), 0, 1);
        }
      }
    } catch (_e) {}
  }

  function saveAudioPrefs() {
    try {
      var key = (NS.config && NS.config.AUDIO_STORAGE_KEY) || 'duocrypt_audio_pref_v1';
      if (window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify({
          muted: _muted,
          masterVolume: Number(_masterVol.toFixed(3))
        }));
      }
    } catch (_e) {}
    if (NS.state && NS.state.meta && NS.state.meta.settings) {
      NS.state.meta.settings.muted = _muted;
      NS.state.meta.settings.volume = Math.round(_masterVol * 100);
    }
  }

  loadSavedAudioPrefs();

  function ensureContext() {
    if (_ctx) return _ctx;
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      _ctx = new AudioCtx();
      _masterGain = _ctx.createGain();
      _sfxGain = _ctx.createGain();
      _bgmGain = _ctx.createGain();

      _sfxGain.connect(_masterGain);
      _bgmGain.connect(_masterGain);
      _masterGain.connect(_ctx.destination);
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
    if (!_ctx || !_masterGain) return;
    var now = _ctx.currentTime;
    _masterGain.gain.setValueAtTime(_muted ? 0 : _masterVol, now);
    _sfxGain.gain.setValueAtTime(_sfxVol, now);
    _bgmGain.gain.setValueAtTime(_bgmVol, now);
  }

  function unlock() {
    var ctx = ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        ctx.resume().catch(function () {});
      } catch (_e) {}
    }
    _unlocked = true;
    return true;
  }

  function canPlay() {
    if (_muted || !_unlocked) return false;
    var ctx = ensureContext();
    return !!(ctx && ctx.state === 'running');
  }

  function playTone(freqStart, freqEnd, duration, type, volume, startOffset) {
    if (!canPlay()) return;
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
    gain.connect(_sfxGain);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  function playNoise(duration, filterFreq, q, volume, startOffset) {
    if (!canPlay() || !_noiseBuffer) return;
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
    gain.connect(_sfxGain);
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

  function stopBgm(fadeSec) {
    var fade = Math.max(0, fadeSec || 0.25);
    if (_bgmSource) {
      try {
        _bgmSource.stop();
        _bgmSource.disconnect();
      } catch (_e) {}
      _bgmSource = null;
    }
    if (_bgmAudioEl) {
      try {
        _bgmAudioEl.pause();
        _bgmAudioEl.currentTime = 0;
      } catch (_e2) {}
      _bgmAudioEl = null;
    }
    if (_ctx && _bgmGain && fade > 0) {
      _bgmGain.gain.setValueAtTime(_bgmVol, _ctx.currentTime);
    }
  }

  function mountBgm(urlOrAudioBuffer, opts) {
    var ctx = ensureContext();
    if (!ctx) return false;
    stopBgm(0);
    var loop = !opts || opts.loop !== false;
    if (typeof urlOrAudioBuffer === 'string' && urlOrAudioBuffer) {
      try {
        var el = new Audio(urlOrAudioBuffer);
        el.loop = loop;
        el.crossOrigin = 'anonymous';
        var node = ctx.createMediaElementSource(el);
        node.connect(_bgmGain);
        _bgmAudioEl = el;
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
        src.connect(_bgmGain);
        src.start();
        _bgmSource = src;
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

  function setMasterVolume(v) {
    _masterVol = NS.utils.clamp(Number(v) || 0, 0, 1);
    applyGains();
    saveAudioPrefs();
  }

  function setSfxVolume(v) {
    _sfxVol = NS.utils.clamp(Number(v) || 0, 0, 1);
    applyGains();
  }

  function setBgmVolume(v) {
    _bgmVol = NS.utils.clamp(Number(v) || 0, 0, 1);
    applyGains();
  }

  function getState() {
    return {
      unlocked: _unlocked,
      muted: _muted,
      masterVolume: _masterVol,
      sfxVolume: _sfxVol,
      bgmVolume: _bgmVol
    };
  }

  function playFlailWhirl() {
    // Heavy metallic chain clank + accelerating low-pass wind cut for Furnace Overseer flail whirl!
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
    // Heavy steel lock + forging anvil ring + deep molten roar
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
    // Deep furnace detonation + molten forging boom + rising metallic resonance for Boss True Phase 2 awakening!
    playTone(92, 34, 0.85, 'sawtooth', 0.34, 0);
    playNoise(0.72, 320, 0.65, 0.32, 0.02);
    playTone(220, 145, 0.45, 'triangle', 0.22, 0.16);
    playTone(680, 960, 0.28, 'sine', 0.14, 0.36);
    playNoise(0.50, 820, 1.1, 0.24, 0.48);
  }

  function playArbiterChime() {
    // Sacred resonant bell chime + crystalline violet harmonic chord for Astral Arbiter six-wing Phase 2!
    playTone(523.25, 1046.5, 0.42, 'sine', 0.20, 0);
    playTone(659.25, 1318.5, 0.46, 'triangle', 0.16, 0.06);
    playTone(783.99, 1567.98, 0.56, 'sine', 0.18, 0.12);
    playTone(1046.5, 2093.0, 0.62, 'sine', 0.12, 0.20);
    playNoise(0.28, 1200, 1.4, 0.14, 0.04);
  }

  function dispose() {
    stopBgm(0);
    if (_ctx && typeof _ctx.close === 'function') {
      try {
        _ctx.close().catch(function () {});
      } catch (_e) {}
    }
    _ctx = null;
    _unlocked = false;
  }

  NS.engine.audio = {
    unlock: unlock,
    setMuted: setMuted,
    setMasterVolume: setMasterVolume,
    setSfxVolume: setSfxVolume,
    setBgmVolume: setBgmVolume,
    getState: getState,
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
    playFlailWhirl: playFlailWhirl,
    playBombTick: playBombTick,
    playMortarLaunch: playMortarLaunch,
    playSteamJet: playSteamJet,
    playOverseerPhase2: playOverseerPhase2,
    playHammerQuake: playHammerQuake,
    playBossPhase2Roar: playBossPhase2Roar,
    playArbiterChime: playArbiterChime,
    playLevelUp: playLevelUp,
    playPortalOpen: playPortalOpen,
    playReviveComplete: playReviveComplete,
    playPickup: playPickup,
    mountBgm: mountBgm,
    stopBgm: stopBgm,
    dispose: dispose
  };
})();
