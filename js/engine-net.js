(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.config || !NS.engine) {
    throw new Error('config.js must load before engine-net.js');
  }

  var ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excludes 0, O, 1, I; strictly satisfies ^[A-Z2-9]{4}$
  var ROOM_CODE_RE = /^[A-Z2-9]{4}$/;

  var SESSION_KEYS = {
    CLIENT_ID: 'dc_net_client_id',
    ROOM_CODE: 'dc_net_room_code',
    SLOT: 'dc_net_slot',
    ROLE: 'dc_net_role'
  };
  var _memSession = {};

  var _supabaseClient = null;
  var _transport = null;
  var _transportFactory = null;
  var _selfClientId = '';
  var _bootNonce = ((Date.now() & 0xffffff).toString(36));
  var _joinedAt = 0;
  var _eventSeq = 0;
  var _txMoveSeq = 0;
  var _txStateSeq = 0;
  var _txActionSeq = 0;
  var _lastRxMoveSeq = 0;
  var _lastRxStateSeq = 0;
  var _lastRxActionSeq = 0;
  var _lastMoveRxClockSec = -999;

  var _pendingReliable = {};
  var _processedEvents = {};
  var _processedList = [];
  var _registeredSlots = { P1: '', P2: '' };

  var _syncAccum = 0;
  var _moveSendAccum = 0;
  var _heartbeatAccum = 0;
  var _hitBatchAccum = 0;
  var _hitBatchQueue = [];
  var _lastStateSyncSentSec = -999;
  var _txRateWindowTs = [];
  var _peerLastSeenSec = 0;
  var _clockSec = 0;
  var _remoteMoveTarget = null;
  var _lastSentMoveSnap = null;
  var _listenersBound = false;
  var _onUiUpdateCb = null;
  var _reconnectRetryTimerSec = 0;
  var _reconnectInFlight = false;
  var _reconnectBackoffSec = [0.8, 1.6, 3.2];

  var _rateWindowSec = 0;
  var _txWindowCount = 0;
  var _rxWindowCount = 0;
  var _measuredTxHz = 0;
  var _measuredRxHz = 0;

  // Phase 6.2 WebRTC P2P Dual-Channel Layer (dc_fast unordered UDP-like + dc_rel ordered, auto-fallback to Supabase WS)
  var _rtcPc = null;
  var _rtcFastDc = null;
  var _rtcRelDc = null;
  var _rtcState = 'idle'; // 'idle' | 'connecting' | 'open' | 'fallback'
  var _rtcIceQueue = [];
  var _rtcRemoteDescSet = false;
  var _rtcRetryCooldownSec = 0;
  var _pingLastRawMs = 0;
  var _pingEmaMs = 0;
  var _pingJitterMs = 0;
  var _pingSampleCount = 0;

  var _telemetry = {
    sentPackets: 0,
    receivedPackets: 0,
    p2pSentPackets: 0,
    p2pReceivedPackets: 0,
    reliableSent: 0,
    reliableAcked: 0,
    reliableRetries: 0,
    dedupDropped: 0,
    staleMoveDropped: 0,
    staleStateDropped: 0,
    staleActionDropped: 0,
    rateThrottled: 0,
    hitBatchesSent: 0,
    pingsSent: 0,
    pongsReceived: 0,
    reconnectCount: 0,
    reclaimCount: 0,
    hitRttSamples: [],
    lastSyncMs: 0
  };

  function q(n) {
    return Math.round((Number(n) || 0) * 100);
  }

  function dq(i) {
    return (Number(i) || 0) / 100;
  }

  function sessionGet(key) {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        var v = window.sessionStorage.getItem(key);
        if (v !== null) return v;
      }
    } catch (_e) {}
    return _memSession[key] !== undefined ? _memSession[key] : '';
  }

  function sessionSet(key, val) {
    var s = String(val || '');
    _memSession[key] = s;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(key, s);
      }
    } catch (_e) {}
  }

  function sessionDel(key) {
    delete _memSession[key];
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.removeItem(key);
      }
    } catch (_e) {}
  }

  function cryptoRandomInt(maxExclusive) {
    var max = Math.max(1, maxExclusive | 0);
    try {
      if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function' && typeof Uint32Array !== 'undefined') {
        var buf = new Uint32Array(1);
        window.crypto.getRandomValues(buf);
        return buf[0] % max;
      }
    } catch (_e) {}
    if (NS.utils && typeof NS.utils.prngInt === 'function') {
      return NS.utils.prngInt(0, max - 1);
    }
    return ((Date.now() + (++_eventSeq * 7919)) >>> 0) % max;
  }

  function generateClientId() {
    var out = 'p_';
    for (var i = 0; i < 8; i++) {
      out += ROOM_ALPHABET.charAt(cryptoRandomInt(ROOM_ALPHABET.length));
    }
    return out;
  }

  function getOrCreateSessionClientId(overrideId) {
    if (overrideId && typeof overrideId === 'string') {
      _selfClientId = overrideId;
      sessionSet(SESSION_KEYS.CLIENT_ID, _selfClientId);
      return _selfClientId;
    }
    if (_selfClientId) return _selfClientId;
    var existing = sessionGet(SESSION_KEYS.CLIENT_ID);
    if (existing && /^p_[A-Z2-9]{6,12}$/.test(existing)) {
      _selfClientId = existing;
      return _selfClientId;
    }
    _selfClientId = generateClientId();
    sessionSet(SESSION_KEYS.CLIENT_ID, _selfClientId);
    return _selfClientId;
  }

  function saveRoomSession(roomCode, slot, role) {
    sessionSet(SESSION_KEYS.CLIENT_ID, _selfClientId);
    sessionSet(SESSION_KEYS.ROOM_CODE, roomCode || '');
    sessionSet(SESSION_KEYS.SLOT, slot || 'P1');
    sessionSet(SESSION_KEYS.ROLE, role || 'host');
  }

  function clearRoomSession() {
    sessionDel(SESSION_KEYS.ROOM_CODE);
    sessionDel(SESSION_KEYS.SLOT);
    sessionDel(SESSION_KEYS.ROLE);
  }

  function getSavedRoomSession() {
    return {
      clientId: sessionGet(SESSION_KEYS.CLIENT_ID),
      roomCode: normalizeRoomCode(sessionGet(SESSION_KEYS.ROOM_CODE)),
      slot: sessionGet(SESSION_KEYS.SLOT) === 'P2' ? 'P2' : (sessionGet(SESSION_KEYS.SLOT) === 'P1' ? 'P1' : ''),
      role: sessionGet(SESSION_KEYS.ROLE) || ''
    };
  }

  function isValidRoomCode(raw) {
    return typeof raw === 'string' && ROOM_CODE_RE.test(raw.trim().toUpperCase());
  }

  function normalizeRoomCode(raw) {
    var clean = String(raw || '').trim().toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 4);
    return ROOM_CODE_RE.test(clean) ? clean : '';
  }

  function generateRoomCode() {
    var code = '';
    for (var i = 0; i < 4; i++) {
      code += ROOM_ALPHABET.charAt(cryptoRandomInt(ROOM_ALPHABET.length));
    }
    return code;
  }

  function buildInviteUrl(roomCode) {
    var code = normalizeRoomCode(roomCode);
    if (!code) return '';
    try {
      var loc = window.location;
      if (loc && loc.protocol !== 'file:' && loc.origin && loc.origin !== 'null') {
        var u = new URL(loc.href);
        u.searchParams.set('room', code);
        u.searchParams.delete('capture');
        u.searchParams.delete('smoketest');
        u.searchParams.delete('layoutaudit');
        return u.toString();
      }
    } catch (_e) {}
    return '?room=' + code;
  }

  function isCoopActive() {
    return !!(NS.state.coop && (NS.state.coop.connected || NS.state.coop.reconnecting));
  }

  function isHost() {
    return !isCoopActive() || NS.state.coop.role === 'host';
  }

  function isGuest() {
    return isCoopActive() && NS.state.coop.role === 'guest';
  }

  function isPeerHumanControlled() {
    return !!(NS.state.coop && (NS.state.coop.connected || NS.state.coop.reconnecting) && NS.state.coop.peerPresent && !NS.state.coop.peerAiTakeover);
  }

  function getLocalSlot() {
    return (NS.state.coop && NS.state.coop.localSlot === 'P2') ? 'P2' : 'P1';
  }

  function getRemoteSlot() {
    return getLocalSlot() === 'P1' ? 'P2' : 'P1';
  }

  // Phase 3B.2 Iron Guardrail: Enforce explicit slot & controlMode bindings across ALL room transitions!
  function ensureActorSlotsAndModes() {
    var coop = NS.state.coop || {};
    var p = NS.state.player;
    var partner = NS.state.partner;
    var locSlot = getLocalSlot();
    var remSlot = getRemoteSlot();
    coop.localSlot = locSlot;
    coop.remoteSlot = remSlot;

    if (p) {
      p.slot = locSlot;
      p.controlMode = 'local';
    }
    if (partner) {
      partner.slot = remSlot;
      if (!isCoopActive()) {
        partner.controlMode = 'ai';
      } else if (coop.peerAiTakeover) {
        partner.controlMode = 'ai_takeover';
      } else if (coop.peerPresent) {
        partner.controlMode = 'remote';
      } else {
        partner.controlMode = 'ai';
      }
    }
  }

  function onRoomTransition() {
    _remoteMoveTarget = null;
    _lastSentMoveSnap = null;
    if (NS.state.partner) {
      NS.state.partner._remoteMoving = false;
    }
    ensureActorSlotsAndModes();
  }

  function syncRemoteMoveTarget(x, z, yaw, moving, animState) {
    _remoteMoveTarget = {
      x: x,
      z: z,
      vx: 0,
      vz: 0,
      yaw: yaw,
      moving: !!moving,
      animState: animState || 'IDLE',
      seq: _lastRxMoveSeq,
      ts: _clockSec
    };
    _lastMoveRxClockSec = _clockSec;
  }

  function sanitizePeerName(raw) {
    if (NS.engine.save && typeof NS.engine.save.sanitizeDisplayName === 'function') {
      return NS.engine.save.sanitizeDisplayName(raw);
    }
    var defName = (NS.config && NS.config.DEFAULT_DISPLAY_NAME) || '無名旅人';
    var clean = String(raw || '').replace(/<[^>]*>/g, '').replace(/[<>]/g, '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
    return clean ? (Array.from ? Array.from(clean).slice(0, 12).join('').trim() : clean.slice(0, 12)) || defName : defName;
  }

  function getLocalHandle() {
    var dn = NS.state.meta && NS.state.meta.displayName;
    return sanitizePeerName(dn);
  }

  function buildCompactMetaSnapshot() {
    var meta = NS.state && NS.state.meta;
    if (!meta) return null;
    var tal = {};
    if (meta.talents && typeof meta.talents === 'object') {
      var ks = Object.keys(meta.talents);
      for (var i = 0; i < ks.length; i++) {
        var v = meta.talents[ks[i]] | 0;
        if (v > 0) tal[ks[i]] = v;
      }
    }
    var ak = meta.activeKeystones ? JSON.parse(JSON.stringify(meta.activeKeystones)) : {};
    return { talents: tal, activeKeystones: ak };
  }

  function buildLocalProfile() {
    var p = NS.state.player;
    var cos = (NS.state.meta && NS.state.meta.cosmetics) || {};
    var disp = getLocalHandle();
    var meta = NS.state.meta || {};
    var equippedSkinForWep = (NS.engine.save && NS.engine.save.getEquippedSkinForWeapon)
      ? NS.engine.save.getEquippedSkinForWeapon(p ? p.weaponId : 'melee_shield', meta)
      : (meta.equippedSkin || cos.equippedSkin || 'skin_default');
    return {
      clientId: _selfClientId,
      joinedAt: _joinedAt,
      slot: getLocalSlot(),
      role: NS.state.coop.role,
      displayName: disp,
      handle: disp,
      gender: cos.gender || 'male',
      hairColor: cos.hairColor || '#3b2f2f',
      outfitColor: cos.outfitColor || '#2d5a88',
      skinId: equippedSkinForWep,
      weaponAuraEnabled: !!(meta.weaponAuraUnlocked && meta.weaponAuraEnabled),
      weaponId: p ? p.weaponId : 'melee_shield',
      unlockedChapter: Math.max(1, Math.min(3, (meta.unlockedChapter | 0) || 1)),
      unlockedDifficulty: Math.max(1, Math.min(3, (meta.unlockedDifficulty | 0) || 1)),
      metaSnapshot: buildCompactMetaSnapshot(),
      ready: !!NS.state.coop.selfReady,
      activity: getLocalActivityLabel()
    };
  }

  function getLocalActivityLabel() {
    var m = NS.state.mode;
    if (!NS.state.run.active) return NS.state.coop.selfReady ? '已準備' : '大廳待機';
    if (m === 'reward') return '選卡中';
    if (m === 'shop') return '逛商店中';
    if (m === 'camp') return '營地整補';
    if (m === 'event') return '事件抉擇';
    if (m === 'map') return '查看地圖';
    if (m === 'noncombat') return NS.state.run.readyFlags.player ? '已準備' : '整備中';
    if (m === 'summary') return '檢視戰報';
    return '戰鬥中';
  }

  function notifyUiChanged() {
    if (typeof _onUiUpdateCb === 'function') {
      try { _onUiUpdateCb(NS.state.coop); } catch (_e) {}
    }
  }

  // ==================== 1. PLUGGABLE TRANSPORTS ====================

  // Transport A: Official Local-Pinned Supabase Realtime (Broadcast ack:false + Presence)
  function createSupabaseTransport() {
    var channel = null;
    var connected = false;
    var activeStatus = 'IDLE';

    function ensureClient() {
      if (_supabaseClient) return _supabaseClient;
      if (typeof window === 'undefined' || !window.supabase || typeof window.supabase.createClient !== 'function') {
        return null;
      }
      var url = NS.config.SUPABASE_URL;
      var key = NS.config.SUPABASE_ANON_KEY;
      if (!url || !key) return null;
      _supabaseClient = window.supabase.createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: { params: { eventsPerSecond: 40 } }
      });
      return _supabaseClient;
    }

    return {
      name: 'supabase_realtime',
      connect: function (roomCode, selfId, profile, handlers) {
        var client = ensureClient();
        if (!client) {
          activeStatus = 'SDK_UNAVAILABLE';
          if (handlers.onStatus) handlers.onStatus('SDK_UNAVAILABLE');
          return Promise.resolve({ ok: false, error: '本機未載入 Supabase SDK 或處於離線模式' });
        }
        return new Promise(function (resolve) {
          var settled = false;
          var chName = 'duocrypt_room_' + roomCode;
          activeStatus = 'SUBSCRIBING';
          if (handlers.onStatus) handlers.onStatus('SUBSCRIBING');

          // Phase 3B.2 Strict Channel Config: self:false, ack:false (ZERO server-side ACK queueing on high-frequency frames!)
          channel = client.channel(chName, {
            config: {
              broadcast: { self: false, ack: false },
              presence: { key: selfId }
            }
          });

          channel.on('broadcast', { event: 'dc_msg' }, function (evt) {
            if (evt && evt.payload && handlers.onMessage) {
              handlers.onMessage(evt.payload);
            }
          });

          channel.on('presence', { event: 'sync' }, function () {
            if (!channel || !handlers.onPresence) return;
            var state = channel.presenceState ? channel.presenceState() : {};
            var members = {};
            var keys = Object.keys(state);
            for (var i = 0; i < keys.length; i++) {
              var arr = state[keys[i]];
              if (Array.isArray(arr) && arr.length > 0) {
                members[keys[i]] = arr[arr.length - 1];
              }
            }
            handlers.onPresence(members);
          });

          var timer = setTimeout(function () {
            if (!settled) {
              settled = true;
              activeStatus = 'TIMED_OUT';
              if (handlers.onStatus) handlers.onStatus('TIMED_OUT');
              resolve({ ok: false, error: '連線逾時（請檢查網路連線或改用本機測試）' });
            }
          }, 8000);

          channel.subscribe(function (status) {
            activeStatus = status;
            if (status === 'SUBSCRIBED') {
              connected = true;
              try { channel.track(profile); } catch (_e) {}
              if (handlers.onStatus) handlers.onStatus('SUBSCRIBED');
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve({ ok: true, transport: 'supabase_realtime' });
              }
            } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              connected = false;
              if (handlers.onStatus) handlers.onStatus(status);
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve({ ok: false, error: 'Realtime 通道連線失敗：' + status });
              }
            } else if (handlers.onStatus) {
              handlers.onStatus(status);
            }
          });
        });
      },
      send: function (msg) {
        if (!channel || !connected) return false;
        try {
          channel.send({ type: 'broadcast', event: 'dc_msg', payload: msg });
          return true;
        } catch (_e) {
          return false;
        }
      },
      updatePresence: function (profile) {
        if (!channel || !connected) return;
        try { channel.track(profile); } catch (_e) {}
      },
      getStatus: function () {
        return activeStatus;
      },
      disconnect: function () {
        connected = false;
        activeStatus = 'CLOSED';
        if (channel) {
          var chRef = channel;
          channel = null;
          try { chRef.untrack(); } catch (_e) {}
          try { if (typeof chRef.unsubscribe === 'function') chRef.unsubscribe(); } catch (_e1) {}
          try { if (_supabaseClient && typeof _supabaseClient.removeChannel === 'function') _supabaseClient.removeChannel(chRef); } catch (_e2) {}
        }
      }
    };
  }

  // Transport B: Local BroadcastChannel (strictly IS_LOCAL_DEV ?coopmock=bc for dual-window offline testing)
  function createBroadcastChannelTransport() {
    var bc = null;
    var members = {};
    var myId = '';
    var myProfile = null;
    var hbTimer = 0;
    var activeStatus = 'IDLE';

    return {
      name: 'local_broadcast_channel',
      connect: function (roomCode, selfId, profile, handlers) {
        if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') {
          return Promise.resolve({ ok: false, error: 'BroadcastChannel 不可用' });
        }
        myId = selfId;
        myProfile = profile;
        members = {};
        members[selfId] = profile;
        bc = new window.BroadcastChannel('duocrypt_bc_' + roomCode);
        bc.onmessage = function (ev) {
          var d = ev && ev.data;
          if (!d || d._from === myId) return;
          if (d._bcKind === 'pres') {
            members[d._from] = d.profile;
            if (d.needReply && bc) {
              bc.postMessage({ _bcKind: 'pres', _from: myId, profile: myProfile, needReply: false });
            }
            if (handlers.onPresence) handlers.onPresence(Object.assign({}, members));
          } else if (d._bcKind === 'leave') {
            delete members[d._from];
            if (handlers.onPresence) handlers.onPresence(Object.assign({}, members));
          } else if (d._bcKind === 'msg') {
            if (handlers.onMessage) handlers.onMessage(d.payload);
          }
        };
        bc.postMessage({ _bcKind: 'pres', _from: myId, profile: myProfile, needReply: true });
        hbTimer = setInterval(function () {
          if (bc && myProfile) bc.postMessage({ _bcKind: 'pres', _from: myId, profile: myProfile, needReply: false });
        }, 1200);
        activeStatus = 'SUBSCRIBED';
        if (handlers.onStatus) handlers.onStatus('SUBSCRIBED');
        if (handlers.onPresence) handlers.onPresence(Object.assign({}, members));
        return Promise.resolve({ ok: true, transport: 'local_broadcast_channel' });
      },
      send: function (msg) {
        if (!bc) return false;
        bc.postMessage({ _bcKind: 'msg', _from: myId, payload: msg });
        return true;
      },
      updatePresence: function (profile) {
        myProfile = profile;
        members[myId] = profile;
        if (bc) bc.postMessage({ _bcKind: 'pres', _from: myId, profile: profile, needReply: false });
      },
      getStatus: function () {
        return activeStatus;
      },
      disconnect: function () {
        activeStatus = 'CLOSED';
        if (hbTimer) { clearInterval(hbTimer); hbTimer = 0; }
        if (bc) {
          try { bc.postMessage({ _bcKind: 'leave', _from: myId }); } catch (_e) {}
          try { bc.close(); } catch (_e2) {}
          bc = null;
        }
        members = {};
      }
    };
  }

  // Transport C: Deterministic Weak-Net Simulator Relay (80-150ms RTT, jitter, 10% packet loss for CHECK 16 & 18)
  function createMockWeakNetRelay(opts) {
    var o = opts || {};
    var minOneWayMs = o.minOneWayMs !== undefined ? o.minOneWayMs : 40; // 80ms RTT min
    var maxOneWayMs = o.maxOneWayMs !== undefined ? o.maxOneWayMs : 75; // 150ms RTT max
    var lossRate = o.lossRate !== undefined ? o.lossRate : 0.10;
    var nowMs = 0;
    var queue = [];
    var endpoints = { host: null, guest: null };
    var pausedSide = { host: false, guest: false };
    var stats = {
      sent: 0,
      delivered: 0,
      dropped: 0,
      acksDelivered: 0,
      oneWayDelays: []
    };

    function makeEndpoint(side) {
      var peerSide = side === 'host' ? 'guest' : 'host';
      var handler = null;
      return {
        side: side,
        setHandler: function (fn) { handler = fn; },
        deliver: function (msg) { if (handler && !pausedSide[side]) handler(msg); },
        send: function (msg) {
          stats.sent += 1;
          if (pausedSide[side] || pausedSide[peerSide]) {
            stats.dropped += 1;
            return false;
          }
          var roll = NS.utils.prng();
          if (roll < lossRate) {
            stats.dropped += 1;
            return true;
          }
          var delay = minOneWayMs + NS.utils.prng() * (maxOneWayMs - minOneWayMs);
          stats.oneWayDelays.push(delay);
          queue.push({
            to: peerSide,
            deliverAt: nowMs + delay,
            msg: JSON.parse(JSON.stringify(msg))
          });
          return true;
        }
      };
    }

    endpoints.host = makeEndpoint('host');
    endpoints.guest = makeEndpoint('guest');

    return {
      host: endpoints.host,
      guest: endpoints.guest,
      setSideDisconnected: function (side, disc) { pausedSide[side] = !!disc; },
      now: function () { return nowMs; },
      advanceMs: function (deltaMs) {
        nowMs += Math.max(0, deltaMs);
        queue.sort(function (a, b) { return a.deliverAt - b.deliverAt; });
        while (queue.length > 0 && queue[0].deliverAt <= nowMs) {
          var item = queue.shift();
          var target = endpoints[item.to];
          if (target) {
            stats.delivered += 1;
            if (item.msg && item.msg.type === 'ACK') stats.acksDelivered += 1;
            target.deliver(item.msg);
          }
        }
      },
      getStats: function () {
        var avg = 0;
        var maxD = 0;
        for (var i = 0; i < stats.oneWayDelays.length; i++) {
          avg += stats.oneWayDelays[i];
          if (stats.oneWayDelays[i] > maxD) maxD = stats.oneWayDelays[i];
        }
        avg = stats.oneWayDelays.length ? (avg / stats.oneWayDelays.length) : 0;
        return {
          sent: stats.sent,
          delivered: stats.delivered,
          dropped: stats.dropped,
          acksDelivered: stats.acksDelivered,
          avgOneWayMs: avg,
          maxOneWayMs: maxD,
          avgRttMs: avg * 2,
          maxRttMs: maxD * 2
        };
      }
    };
  }

  // ==================== 2. RELIABLE LAYER-3 QUEUE & PACKET DISPATCH ====================

  function pruneOutboundRateWindow() {
    var cutoff = _clockSec - 1.005;
    while (_txRateWindowTs.length > 0 && _txRateWindowTs[0] < cutoff) {
      _txRateWindowTs.shift();
    }
  }

  function getOutboundRateCap() {
    return (NS.config && NS.config.COOP_MAX_OUTBOUND_HZ) || 15;
  }

  function sendRaw(msg, opts) {
    if (!_transport || !NS.state.coop.connected) return false;
    pruneOutboundRateWindow();
    if (opts && opts.throttled) {
      var cap = (opts.maxBudget !== undefined) ? opts.maxBudget : getOutboundRateCap();
      if (_txRateWindowTs.length >= cap) {
        _telemetry.rateThrottled += 1;
        return false;
      }
    }
    _txRateWindowTs.push(_clockSec);
    _telemetry.sentPackets += 1;
    _txWindowCount += 1;
    return _transport.send(msg);
  }

  function getOutboundRateMetrics() {
    pruneOutboundRateWindow();
    return {
      currentWindowCount: _txRateWindowTs.length,
      capHz: getOutboundRateCap(),
      measuredTxHz: _measuredTxHz,
      rateThrottled: _telemetry.rateThrottled || 0,
      hitBatchesSent: _telemetry.hitBatchesSent || 0
    };
  }

  function resetOutboundRateForTest() {
    _txRateWindowTs = [];
    _hitBatchQueue = [];
    _hitBatchAccum = 0;
    _telemetry.rateThrottled = 0;
    _telemetry.hitBatchesSent = 0;
  }

  function isP2pOpen() {
    return !!(_rtcFastDc && _rtcFastDc.readyState === 'open');
  }

  function supportsWebRtcTransport() {
    if (typeof window === 'undefined' || typeof window.RTCPeerConnection !== 'function') return false;
    if (!_transport) return false;
    return _transport.name === 'supabase_realtime' || _transport.name === 'local_broadcast_channel';
  }

  function recordPingSample(rawRttMs) {
    var clamped = Math.max(1, Math.min(2000, Number(rawRttMs) || 0));
    if (_pingSampleCount === 0 || (_pingSampleCount === 1 && clamped < _pingEmaMs * 0.4)) {
      _pingEmaMs = clamped;
      _pingJitterMs = 0;
    } else {
      var diff = Math.abs(clamped - _pingLastRawMs);
      _pingEmaMs = _pingEmaMs * 0.75 + clamped * 0.25;
      _pingJitterMs = _pingJitterMs * 0.75 + diff * 0.25;
    }
    _pingLastRawMs = clamped;
    _pingSampleCount += 1;
    var coop = NS.state.coop;
    if (coop) {
      coop.lastRttMs = clamped;
      coop.pingEmaMs = Math.round(_pingEmaMs);
      coop.jitterMs = Math.round(_pingJitterMs);
      coop.p2pConnected = isP2pOpen();
      coop.transportLabel = coop.p2pConnected ? 'P2P' : 'WS';
    }
  }

  function getPingMetrics() {
    var coop = NS.state.coop || {};
    var p2p = isP2pOpen() || !!coop.p2pConnected;
    var sCount = Math.max(_pingSampleCount || 0, coop.pingSamples || 0);
    var ema = _pingSampleCount > 0
      ? Math.round(_pingEmaMs)
      : Math.round(coop.pingEmaMs || coop.lastRttMs || 0);
    return {
      rttMs: Math.round(_pingLastRawMs || coop.lastRttMs || ema || 0),
      emaMs: ema,
      jitterMs: Math.round(_pingJitterMs || coop.jitterMs || 0),
      mode: p2p ? 'P2P' : (coop.transportLabel || 'WS'),
      p2p: p2p,
      p2pConnected: p2p,
      rtcState: _rtcState,
      sampleCount: sCount,
      hasSample: sCount > 0 || ema > 0,
      interpBufferMs: p2p
        ? ((NS.config && NS.config.COOP_INTERP_BUFFER_P2P_MS) || 60)
        : ((NS.config && NS.config.COOP_INTERP_BUFFER_WS_MS) || 90)
    };
  }

  function closeWebRtcPeer(nextState) {
    if (_rtcFastDc) {
      try { _rtcFastDc.onmessage = null; _rtcFastDc.onopen = null; _rtcFastDc.onclose = null; _rtcFastDc.close(); } catch (_e1) {}
      _rtcFastDc = null;
    }
    if (_rtcRelDc) {
      try { _rtcRelDc.onmessage = null; _rtcRelDc.onopen = null; _rtcRelDc.onclose = null; _rtcRelDc.close(); } catch (_e2) {}
      _rtcRelDc = null;
    }
    if (_rtcPc) {
      try { _rtcPc.onicecandidate = null; _rtcPc.ondatachannel = null; _rtcPc.onconnectionstatechange = null; _rtcPc.close(); } catch (_e3) {}
      _rtcPc = null;
    }
    _rtcIceQueue = [];
    _rtcRemoteDescSet = false;
    _rtcState = nextState || 'idle';
    if (NS.state.coop) {
      NS.state.coop.p2pConnected = false;
      NS.state.coop.transportLabel = 'WS';
    }
  }

  function bindRtcDataChannel(dc, kind) {
    if (!dc) return;
    if (kind === 'fast') _rtcFastDc = dc;
    else _rtcRelDc = dc;
    dc.onopen = function () {
      if (isP2pOpen()) {
        _rtcState = 'open';
        if (NS.state.coop) {
          NS.state.coop.p2pConnected = true;
          NS.state.coop.transportLabel = 'P2P';
        }
        // Immediately fire a P2P ping probe so HUD shows fresh <70ms P2P RTT right away
        _pingSampleCount = 0;
        _pingEmaMs = 0;
        _pingJitterMs = 0;
        sendFast({
          type: 'PING',
          sentAt: (typeof window !== 'undefined' && window.performance) ? window.performance.now() : Date.now(),
          from: _selfClientId
        });
        notifyUiChanged();
      }
    };
    dc.onclose = function () {
      if (!isP2pOpen() && _rtcState === 'open') {
        _rtcState = 'fallback';
        if (NS.state.coop) {
          NS.state.coop.p2pConnected = false;
          NS.state.coop.transportLabel = 'WS';
        }
        notifyUiChanged();
      }
    };
    dc.onerror = function () {};
    dc.onmessage = function (ev) {
      if (!ev || typeof ev.data !== 'string') return;
      try {
        var parsed = JSON.parse(ev.data);
        _telemetry.p2pReceivedPackets += 1;
        handleIncomingMessage(parsed);
      } catch (_eParse) {}
    };
  }

  function createWebRtcPeer() {
    closeWebRtcPeer('connecting');
    if (typeof window === 'undefined' || typeof window.RTCPeerConnection !== 'function') {
      _rtcState = 'fallback';
      return null;
    }
    var iceServers = (NS.config && NS.config.WEBRTC_ICE_SERVERS) || [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ];
    try {
      var pc = new window.RTCPeerConnection({ iceServers: iceServers });
      _rtcPc = pc;
      _rtcIceQueue = [];
      _rtcRemoteDescSet = false;
      pc.onicecandidate = function (ev) {
        if (ev && ev.candidate && NS.state.coop && NS.state.coop.connected) {
          var cObj = (typeof ev.candidate.toJSON === 'function')
            ? ev.candidate.toJSON()
            : { candidate: ev.candidate.candidate, sdpMid: ev.candidate.sdpMid, sdpMLineIndex: ev.candidate.sdpMLineIndex };
          sendRaw({ type: 'RTC_ICE', cand: cObj, from: _selfClientId });
        }
      };
      pc.onconnectionstatechange = function () {
        if (!_rtcPc || _rtcPc !== pc) return;
        var cs = pc.connectionState;
        if (cs === 'failed' || cs === 'closed') {
          closeWebRtcPeer('fallback');
          _rtcRetryCooldownSec = 8.0;
          notifyUiChanged();
        } else if (cs === 'disconnected') {
          if (NS.state.coop) {
            NS.state.coop.p2pConnected = false;
            NS.state.coop.transportLabel = 'WS';
          }
          notifyUiChanged();
        }
      };
      pc.ondatachannel = function (ev) {
        if (!ev || !ev.channel) return;
        if (ev.channel.label === 'dc_fast') bindRtcDataChannel(ev.channel, 'fast');
        else bindRtcDataChannel(ev.channel, 'rel');
      };
      return pc;
    } catch (_eRtc) {
      _rtcState = 'fallback';
      return null;
    }
  }

  function flushRtcIceQueue() {
    if (!_rtcPc || !_rtcRemoteDescSet || _rtcIceQueue.length === 0) return;
    while (_rtcIceQueue.length > 0) {
      var c = _rtcIceQueue.shift();
      try {
        var pr = _rtcPc.addIceCandidate(new window.RTCIceCandidate(c));
        if (pr && typeof pr.catch === 'function') pr.catch(function () {});
      } catch (_eIce) {}
    }
  }

  function initiateWebRtcP2p() {
    if (!supportsWebRtcTransport() || !isHost() || !NS.state.coop || !NS.state.coop.connected || !NS.state.coop.peerPresent) return false;
    if (_rtcState === 'connecting' || _rtcState === 'open') return false;
    var pc = createWebRtcPeer();
    if (!pc) return false;
    try {
      var fastDc = pc.createDataChannel('dc_fast', { ordered: false, maxRetransmits: 0 });
      var relDc = pc.createDataChannel('dc_rel', { ordered: true });
      bindRtcDataChannel(fastDc, 'fast');
      bindRtcDataChannel(relDc, 'rel');
      pc.createOffer().then(function (offer) {
        if (!_rtcPc || _rtcPc !== pc) return;
        return pc.setLocalDescription(offer).then(function () {
          sendRaw({ type: 'RTC_OFFER', sdp: { type: offer.type, sdp: offer.sdp }, from: _selfClientId });
        });
      }).catch(function () {
        closeWebRtcPeer('fallback');
      });
      return true;
    } catch (_eOffer) {
      closeWebRtcPeer('fallback');
      return false;
    }
  }

  function handleRtcSignalMessage(msg) {
    if (!msg || !supportsWebRtcTransport()) return;
    if (msg.type === 'RTC_OFFER' && msg.sdp) {
      var pc = createWebRtcPeer();
      if (!pc) return;
      try {
        pc.setRemoteDescription(new window.RTCSessionDescription(msg.sdp)).then(function () {
          if (!_rtcPc || _rtcPc !== pc) return;
          _rtcRemoteDescSet = true;
          flushRtcIceQueue();
          return pc.createAnswer();
        }).then(function (answer) {
          if (!answer || !_rtcPc || _rtcPc !== pc) return;
          return pc.setLocalDescription(answer).then(function () {
            sendRaw({ type: 'RTC_ANSWER', sdp: { type: answer.type, sdp: answer.sdp }, from: _selfClientId });
          });
        }).catch(function () {
          closeWebRtcPeer('fallback');
        });
      } catch (_eAns) {
        closeWebRtcPeer('fallback');
      }
      return;
    }
    if (msg.type === 'RTC_ANSWER' && msg.sdp && _rtcPc) {
      try {
        _rtcPc.setRemoteDescription(new window.RTCSessionDescription(msg.sdp)).then(function () {
          _rtcRemoteDescSet = true;
          flushRtcIceQueue();
        }).catch(function () {
          closeWebRtcPeer('fallback');
        });
      } catch (_eRd) {}
      return;
    }
    if (msg.type === 'RTC_ICE' && msg.cand) {
      if (_rtcPc && _rtcRemoteDescSet) {
        try {
          var pIce = _rtcPc.addIceCandidate(new window.RTCIceCandidate(msg.cand));
          if (pIce && typeof pIce.catch === 'function') pIce.catch(function () {});
        } catch (_eIc2) {}
      } else {
        _rtcIceQueue.push(msg.cand);
      }
    }
  }

  function sendFast(msg, opts) {
    if (!NS.state.coop || !NS.state.coop.connected) return false;
    if (_rtcFastDc && _rtcFastDc.readyState === 'open') {
      try {
        _rtcFastDc.send(JSON.stringify(msg));
        _telemetry.sentPackets += 1;
        _telemetry.p2pSentPackets += 1;
        _txWindowCount += 1;
        return true;
      } catch (_eFast) {
        // Auto-fallback seamlessly to Supabase WS transport
      }
    }
    return sendRaw(msg, opts);
  }

  function sendRelChannelOrRaw(msg) {
    if (!NS.state.coop || !NS.state.coop.connected) return false;
    if (_rtcRelDc && _rtcRelDc.readyState === 'open') {
      try {
        _rtcRelDc.send(JSON.stringify(msg));
        _telemetry.sentPackets += 1;
        _telemetry.p2pSentPackets += 1;
        _txWindowCount += 1;
        return true;
      } catch (_eRelSend) {}
    }
    return sendRaw(msg);
  }

  function runWebRtcLoopbackSelfTest() {
    if (typeof window === 'undefined' || typeof window.RTCPeerConnection !== 'function') {
      return Promise.resolve({ ok: false, error: 'RTCPeerConnection unavailable' });
    }
    return new Promise(function (resolve) {
      var pcA = null;
      var pcB = null;
      var settled = false;
      function finish(res) {
        if (settled) return;
        settled = true;
        try { if (pcA) pcA.close(); } catch (_a) {}
        try { if (pcB) pcB.close(); } catch (_b) {}
        resolve(res);
      }
      var timeoutId = setTimeout(function () {
        finish({ ok: false, error: 'loopback_timeout' });
      }, 4500);
      try {
        pcA = new window.RTCPeerConnection({ iceServers: [] });
        pcB = new window.RTCPeerConnection({ iceServers: [] });
        var dcA = pcA.createDataChannel('dc_fast', { ordered: false, maxRetransmits: 0 });
        var samples = [];
        pcA.onicecandidate = function (ev) { if (ev.candidate) pcB.addIceCandidate(ev.candidate).catch(function () {}); };
        pcB.onicecandidate = function (ev) { if (ev.candidate) pcA.addIceCandidate(ev.candidate).catch(function () {}); };
        pcB.ondatachannel = function (ev) {
          var dcB = ev.channel;
          dcB.onmessage = function (m) {
            try {
              var d = JSON.parse(m.data);
              if (d && d.type === 'PING') {
                dcB.send(JSON.stringify({ type: 'PONG', echoAt: d.sentAt }));
              }
            } catch (_e) {}
          };
        };
        dcA.onopen = function () {
          dcA.send(JSON.stringify({ type: 'PING', sentAt: window.performance.now() }));
        };
        dcA.onmessage = function (m) {
          try {
            var d = JSON.parse(m.data);
            if (d && d.type === 'PONG') {
              samples.push(Math.max(0.2, window.performance.now() - d.echoAt));
              if (samples.length < 3) {
                dcA.send(JSON.stringify({ type: 'PING', sentAt: window.performance.now() }));
              } else {
                clearTimeout(timeoutId);
                var avg = (samples[0] + samples[1] + samples[2]) / 3;
                finish({
                  ok: avg < 70 && dcA.ordered === false && dcA.maxRetransmits === 0,
                  rttMs: Number(avg.toFixed(2)),
                  ordered: dcA.ordered,
                  maxRetransmits: dcA.maxRetransmits
                });
              }
            }
          } catch (_e2) {}
        };
        pcA.createOffer().then(function (offer) {
          return pcA.setLocalDescription(offer).then(function () { return pcB.setRemoteDescription(offer); });
        }).then(function () {
          return pcB.createAnswer();
        }).then(function (ans) {
          return pcB.setLocalDescription(ans).then(function () { return pcA.setRemoteDescription(ans); });
        }).catch(function (err) {
          clearTimeout(timeoutId);
          finish({ ok: false, error: String(err) });
        });
      } catch (eInit) {
        clearTimeout(timeoutId);
        finish({ ok: false, error: String(eInit) });
      }
    });
  }

  function sendReliable(type, payload) {
    if (!NS.state.coop.connected) return null;
    _eventSeq += 1;
    var eventId = _selfClientId + '_' + _bootNonce + '_' + _eventSeq;
    var msg = Object.assign({}, payload || {}, {
      type: type,
      eventId: eventId,
      from: _selfClientId,
      ts: Math.round(_clockSec * 1000)
    });
    _pendingReliable[eventId] = {
      msg: msg,
      lastSentSec: _clockSec,
      retries: 0,
      maxRetries: (NS.config && NS.config.COOP_ACK_MAX_RETRIES) || 5
    };
    _telemetry.reliableSent += 1;
    sendRelChannelOrRaw(msg);
    return eventId;
  }

  function markEventProcessed(eventId) {
    if (!eventId) return false;
    if (_processedEvents[eventId]) {
      _telemetry.dedupDropped += 1;
      return true;
    }
    _processedEvents[eventId] = true;
    _processedList.push(eventId);
    if (_processedList.length > 256) {
      var old = _processedList.shift();
      delete _processedEvents[old];
    }
    return false;
  }

  function applyPeerProfileToPartner(prof) {
    if (!prof) return;
    var coop = NS.state.coop;
    coop.peerHandle = sanitizePeerName(prof.displayName || prof.handle || coop.peerHandle);
    coop.peerReady = !!prof.ready;
    coop.peerActivity = prof.activity || '待機中';
    if (prof.unlockedChapter !== undefined) {
      coop.peerUnlockedChapter = Math.max(1, Math.min(3, (prof.unlockedChapter | 0) || 1));
    }
    if (prof.unlockedDifficulty !== undefined) {
      coop.peerUnlockedDifficulty = Math.max(1, Math.min(3, (prof.unlockedDifficulty | 0) || 1));
    }
    if (prof.clientId && (prof.slot === 'P1' || prof.slot === 'P2')) {
      _registeredSlots[prof.slot] = prof.clientId;
    }

    var partner = NS.state.partner;
    if (partner) {
      partner.name = coop.peerHandle;
      if (prof.metaSnapshot && typeof prof.metaSnapshot === 'object') {
        partner._peerMetaSnapshot = prof.metaSnapshot;
        if (NS.engine.combat && NS.engine.combat.recomputeActorMods) {
          NS.engine.combat.recomputeActorMods(partner);
        }
      }
      // Only sync weapon from Lobby presence profile when NOT inside an active dungeon run
      // (prevents an F5-reloading peer's default Lobby weapon from overwriting HOST's authoritative in-run weapon!)
      if (!NS.state.run.active && prof.weaponId && NS.data.weapons[prof.weaponId] && partner.weaponId !== prof.weaponId) {
        partner.weaponId = prof.weaponId;
        partner.role = NS.data.weapons[prof.weaponId].role;
        if (NS.engine.combat && NS.engine.combat.recomputeActorMods) NS.engine.combat.recomputeActorMods(partner);
        partner.hp = partner.maxHp;
        coop.swapPendingIn = null;
        coop.swapPendingOut = false;
      }
      if (partner.rig) {
        partner.rig.setGender(prof.gender === 'female' ? 'female' : 'male');
        partner.rig.applyWeaponAndSkin(partner.weaponId, prof.skinId || 'skin_default', {
          hairColor: prof.hairColor || '#d8dee9',
          outfitColor: prof.outfitColor || '#2f6f4e',
          weaponAuraEnabled: !!prof.weaponAuraEnabled
        });
      }
    }
    if (NS.state.run.active && NS.state.run.readyFlags) {
      NS.state.run.readyFlags.partner = !!prof.ready;
    }
    ensureActorSlotsAndModes();
    notifyUiChanged();
  }

  function reclaimPeerFromAi(reasonToast) {
    var coop = NS.state.coop;
    var wasTakeover = !!coop.peerAiTakeover;
    coop.peerPresent = true;
    coop.peerAiTakeover = false;
    coop.peerDisconnectedSec = 0;
    coop.graceRemainingSec = 0;
    coop.statusBanner = '';
    coop.statusTone = '';
    _peerLastSeenSec = _clockSec;
    ensureActorSlotsAndModes();
    if (wasTakeover) {
      _telemetry.reclaimCount += 1;
      if (NS.engine.ui) NS.engine.ui.showToast(reasonToast || '隊友已重連歸隊');
    }
    notifyUiChanged();
  }

  function handlePresenceUpdate(membersMap) {
    var coop = NS.state.coop;
    if (!coop.connected) return;
    var map = membersMap || {};
    var keys = Object.keys(map);
    keys.sort(function (a, b) {
      var ta = (map[a] && map[a].joinedAt) || 0;
      var tb = (map[b] && map[b].joinedAt) || 0;
      return ta !== tb ? (ta - tb) : (a < b ? -1 : 1);
    });

    // Record known slot owners so returning same clientId is NEVER kicked as a 3rd player!
    for (var rk = 0; rk < keys.length; rk++) {
      var m = map[keys[rk]];
      if (m && (m.slot === 'P1' || m.slot === 'P2')) {
        if (!_registeredSlots[m.slot]) _registeredSlots[m.slot] = keys[rk];
      }
    }
    _registeredSlots[getLocalSlot()] = _selfClientId;

    var saved = getSavedRoomSession();
    var isReturningMember = (
      _selfClientId === _registeredSlots.P1 ||
      _selfClientId === _registeredSlots.P2 ||
      (saved.roomCode && saved.roomCode === coop.roomCode && saved.clientId === _selfClientId)
    );

    // Enforce max 2 players ONLY against genuinely unregistered 3rd clients
    if (keys.length > 2 && keys.indexOf(_selfClientId) >= 2 && !isReturningMember) {
      leaveRoom('房間已滿（最多 2 人），已自動退出');
      return;
    }

    var peerKey = null;
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] !== _selfClientId) {
        peerKey = keys[i];
        break;
      }
    }

    if (peerKey) {
      var wasAbsent = !coop.peerPresent || coop.peerDisconnectedSec > 0 || coop.peerAiTakeover;
      var wasTakeover = !!coop.peerAiTakeover;
      _registeredSlots[getRemoteSlot()] = peerKey;
      coop.peerPresent = true;
      coop.peerDisconnectedSec = 0;
      coop.graceRemainingSec = 0;
      _peerLastSeenSec = _clockSec;

      if (wasTakeover) {
        reclaimPeerFromAi('隊友已重連歸隊');
      } else {
        ensureActorSlotsAndModes();
      }
      if (wasAbsent) {
        coop.statusBanner = '';
        coop.statusTone = '';
        _lastRxMoveSeq = 0;
        _lastRxActionSeq = 0;
        if (!wasTakeover && NS.state.run.active && NS.engine.ui) {
          NS.engine.ui.showToast('隊友已連線！');
        }
        if (isHost()) {
          broadcastFullSync();
          initiateWebRtcP2p();
        }
      }
      applyPeerProfileToPartner(map[peerKey]);
    } else if (coop.peerPresent) {
      if (!NS.state.run.active) {
        // In lobby, avoid flickering peerPresent off if a packet arrived within the last 1.5s
        if (_clockSec - _peerLastSeenSec > 1.5) {
          coop.peerPresent = false;
          coop.peerHandle = '';
          coop.peerReady = false;
          coop.peerActivity = '等待隊友加入';
          ensureActorSlotsAndModes();
          notifyUiChanged();
        }
      } else {
        coop.peerDisconnectedSec = Math.max(0.01, coop.peerDisconnectedSec);
        // Phase 5 / 5.4 / 6.1: If peer leaves while Route Map voting, Chapter Summary, or Event Altar voting is open, immediately degrade to Solo (zero soft-lock!)
        if ((NS.state.run.routeMapOpen && NS.state.run.routeMapMode === 'select') || NS.state.mode === 'chapter_summary' || NS.state.mode === 'event') {
          coop.peerPresent = false;
          coop.peerAiTakeover = true;
          ensureActorSlotsAndModes();
          if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInRouteMap) {
            NS.engine.combat.onCoopPeerDisconnectedInRouteMap();
          }
          if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInChapterSummary) {
            NS.engine.combat.onCoopPeerDisconnectedInChapterSummary();
          }
          if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInAltar) {
            NS.engine.combat.onCoopPeerDisconnectedInAltar();
          }
          notifyUiChanged();
        }
      }
    }
  }

  function handleTransportStatus(status) {
    var coop = NS.state.coop;
    if (!coop) return;
    coop.channelStatus = status || 'IDLE';
    if (status === 'SUBSCRIBED') {
      coop.connected = true;
      coop.reconnecting = false;
      coop.reconnectAttempt = 0;
      _reconnectRetryTimerSec = 0;
      _reconnectInFlight = false;
      if (coop.awaitingFullSync) {
        coop.reconnectStage = 'sync';
        coop.statusBanner = '正在同步戰場快照…';
        coop.statusTone = 'is-warn';
      }
    } else if ((status === 'CLOSED' || status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') && coop.roomCode) {
      if (coop.connected || coop.reconnecting) {
        coop.connected = false;
        triggerAutoReconnect('channel_' + String(status).toLowerCase());
      }
    }
    notifyUiChanged();
  }

  function handleIncomingMessage(msg) {
    if (!msg || !msg.type || msg.from === _selfClientId) return;
    _telemetry.receivedPackets += 1;
    _rxWindowCount += 1;
    _peerLastSeenSec = _clockSec;

    var coop = NS.state.coop;
    if (msg.from && !_registeredSlots[getRemoteSlot()]) {
      _registeredSlots[getRemoteSlot()] = msg.from;
    }
    if (!coop.peerPresent && msg.type !== 'ACK') {
      coop.peerPresent = true;
      ensureActorSlotsAndModes();
    }
    if (coop.peerDisconnectedSec > 0 && coop.peerPresent) {
      coop.peerDisconnectedSec = 0;
      coop.graceRemainingSec = 0;
      if (!coop.reconnecting && !coop.awaitingFullSync) {
        coop.statusBanner = '';
        coop.statusTone = '';
      }
    }

    // Layer 3 ACK receipt
    if (msg.type === 'ACK' && msg.eventId) {
      if (_pendingReliable[msg.eventId]) {
        delete _pendingReliable[msg.eventId];
        _telemetry.reliableAcked += 1;
      }
      return;
    }

    // Reliable Layer-3 deduplication & immediate ACK
    if (msg.eventId) {
      sendRaw({ type: 'ACK', eventId: msg.eventId, from: _selfClientId });
      if (markEventProcessed(msg.eventId)) return;
    }

    var combat = NS.engine.combat;
    var partner = NS.state.partner;

    // Phase 6.2 WebRTC Trickle ICE Signaling (over reliable Supabase/BC channel)
    if (msg.type === 'RTC_OFFER' || msg.type === 'RTC_ANSWER' || msg.type === 'RTC_ICE') {
      handleRtcSignalMessage(msg);
      return;
    }

    if (msg.type === 'HEARTBEAT') {
      if (msg.profile) applyPeerProfileToPartner(msg.profile);
      return;
    }

    if (msg.type === 'PING') {
      if (msg.profile) applyPeerProfileToPartner(msg.profile);
      sendFast({ type: 'PONG', echoAt: msg.sentAt || 0, from: _selfClientId });
      return;
    }

    if (msg.type === 'PONG') {
      _telemetry.pongsReceived += 1;
      if (msg.echoAt && typeof window !== 'undefined' && window.performance) {
        recordPingSample(window.performance.now() - msg.echoAt);
      }
      return;
    }

    if (msg.type === 'MOVE_TICK') {
      var mSeq = msg.seq !== undefined ? (msg.seq | 0) : 0;
      if (mSeq > 0 && mSeq <= _lastRxMoveSeq) {
        _telemetry.staleMoveDropped += 1;
        return;
      }
      if (mSeq > 0) _lastRxMoveSeq = mSeq;

      // If peer was AI-taken-over and starts sending fresh MOVE_TICK after reconnect, restore remote control
      if (coop.peerAiTakeover && msg.from && msg.from === _registeredSlots[getRemoteSlot()]) {
        reclaimPeerFromAi('隊友已重連歸隊');
      }

      var yawVal = msg.yaw !== undefined ? dq(msg.yaw) : dq(msg.f);
      var animSt = msg.animState || msg.st || 'IDLE';
      var isMov = msg.moving !== undefined ? !!msg.moving : (animSt === 'MOVE');
      _remoteMoveTarget = {
        x: dq(msg.x),
        z: dq(msg.z),
        vx: msg.vx !== undefined ? dq(msg.vx) : 0,
        vz: msg.vz !== undefined ? dq(msg.vz) : 0,
        yaw: yawVal,
        moving: isMov,
        animState: animSt,
        weaponId: msg.weaponId || '',
        seq: mSeq,
        ts: _clockSec
      };
      _lastMoveRxClockSec = _clockSec;

      if (partner) {
        if (msg.weaponId && NS.data.weapons[msg.weaponId] && partner.weaponId !== msg.weaponId) {
          partner.weaponId = msg.weaponId;
          partner.role = NS.data.weapons[msg.weaponId].role;
          if (combat && combat.recomputeActorMods) combat.recomputeActorMods(partner);
          if (partner.rig) partner.rig.applyWeaponAndSkin(partner.weaponId, 'skin_default', null);
          if (!NS.state.run.active) {
            coop.swapPendingIn = null;
            coop.swapPendingOut = false;
            notifyUiChanged();
          }
        }
        ensureActorSlotsAndModes();
      }
      return;
    }

    if (msg.type === 'INPUT_ACTION') {
      var aSeq = msg.seq !== undefined ? (msg.seq | 0) : 0;
      if (aSeq > 0 && aSeq <= _lastRxActionSeq) {
        _telemetry.staleActionDropped += 1;
        return;
      }
      if (aSeq > 0) _lastRxActionSeq = aSeq;

      var actKind = msg.action || msg.kind;
      if (actKind === 'profile' && msg.profile) {
        applyPeerProfileToPartner(msg.profile);
        return;
      }
      if (!partner || !combat) return;
      ensureActorSlotsAndModes();

      if (combat.handleRemoteInputAction) {
        combat.handleRemoteInputAction(msg);
      } else {
        var aim = (msg.aimX !== undefined && msg.aimZ !== undefined)
          ? { x: dq(msg.aimX), z: dq(msg.aimZ) }
          : ((msg.ax !== undefined && msg.az !== undefined) ? { x: dq(msg.ax), z: dq(msg.az) } : null);
        if (msg.x !== undefined && msg.z !== undefined) {
          partner.x = dq(msg.x);
          partner.z = dq(msg.z);
        }
        if (msg.yaw !== undefined) partner.facing = dq(msg.yaw);
        else if (msg.f !== undefined) partner.facing = dq(msg.f);
        partner._lastClientSentAt = msg.sentAt || 0;
        if (actKind === 'combo') combat.actorComboAttack(partner, aim);
        else if (actKind === 'charge_start') combat.actorStartCharge(partner, aim);
        else if (actKind === 'charge_release') combat.actorReleaseCharge(partner, aim);
        else if (actKind === 'dodge') combat.actorDodge(partner, aim ? aim.x : 0, aim ? aim.z : 0);
        else if (actKind === 'skill1') combat.actorCastSkill(partner, 1, aim);
        else if (actKind === 'skill2') combat.actorCastSkill(partner, 2, aim);
        else if (actKind === 'potion') combat.actorUsePotion(partner);
      }
      return;
    }

    if (msg.type === 'HIT_RESULT' && isGuest()) {
      if (msg.clientSentAt && typeof window !== 'undefined' && window.performance) {
        var rtt = Math.max(0, window.performance.now() - msg.clientSentAt);
        recordPingSample(rtt);
        _telemetry.hitRttSamples.push(rtt);
        if (_telemetry.hitRttSamples.length > 64) _telemetry.hitRttSamples.shift();
      }
      if (combat && combat.applyAuthoritativeHitResult) {
        combat.applyAuthoritativeHitResult(msg);
      }
      return;
    }

    if (msg.type === 'HIT_BATCH' && isGuest() && Array.isArray(msg.hits)) {
      var nowPerfHit = (typeof window !== 'undefined' && window.performance) ? window.performance.now() : 0;
      for (var hbIdx = 0; hbIdx < msg.hits.length; hbIdx++) {
        var hItem = msg.hits[hbIdx];
        if (!hItem) continue;
        if (hItem.clientSentAt && nowPerfHit > 0) {
          var hbRtt = Math.max(0, nowPerfHit - hItem.clientSentAt);
          recordPingSample(hbRtt);
          _telemetry.hitRttSamples.push(hbRtt);
          if (_telemetry.hitRttSamples.length > 64) _telemetry.hitRttSamples.shift();
        }
        if (combat && combat.applyAuthoritativeHitResult) {
          combat.applyAuthoritativeHitResult(hItem);
        }
      }
      return;
    }

    if ((msg.type === 'KILL_EVENT' || msg.type === 'ENEMY_DEATH') && isGuest()) {
      if (combat && combat.applyAuthoritativeKillEvent) {
        combat.applyAuthoritativeKillEvent(msg);
      }
      return;
    }

    if (msg.type === 'ENEMY_TELEGRAPH' && isGuest()) {
      if (combat && combat.applyNetworkTelegraph) {
        combat.applyNetworkTelegraph(msg);
      }
      return;
    }

    if (msg.type === 'STATE_SYNC' && isGuest()) {
      var sSeq = msg.seq !== undefined ? (msg.seq | 0) : 0;
      if (sSeq > 0 && sSeq <= _lastRxStateSeq) {
        _telemetry.staleStateDropped += 1;
        return;
      }
      if (sSeq > 0) _lastRxStateSeq = sSeq;

      _telemetry.lastSyncMs = Math.round(_clockSec * 1000);
      if (combat && combat.applyAuthoritativeStateSync) {
        combat.applyAuthoritativeStateSync(msg, {
          hasFreshMoveTick: (_clockSec - _lastMoveRxClockSec) < 0.35
        });
      }
      return;
    }

    if (msg.type === 'RUN_START') {
      _lastRxMoveSeq = 0;
      _lastRxStateSeq = 0;
      _lastRxActionSeq = 0;
      if (combat && combat.startCoopRunFromHost) {
        combat.startCoopRunFromHost(msg);
      }
      ensureActorSlotsAndModes();
      return;
    }

    if (msg.type === 'READY_STATE') {
      coop.peerReady = !!msg.ready;
      coop.peerActivity = msg.activity || (msg.ready ? '已準備' : '整備中');
      if (NS.state.run.active && NS.state.run.readyFlags) {
        NS.state.run.readyFlags.partner = !!msg.ready;
        if (isHost() && NS.state.run.readyFlags.player && NS.state.run.readyFlags.partner && NS.state.mode === 'noncombat') {
          if (combat && combat.onBothCoopPlayersReady) combat.onBothCoopPlayersReady();
        }
      }
      updateWaitingBanner();
      notifyUiChanged();
      return;
    }

    if (msg.type === 'STAGE_ENTER' || msg.type === 'MAP_SELECT') {
      if (combat && combat.enterMapNode && msg.nodeId) {
        if (msg.prngStep !== undefined && NS.state.matchSeed) {
          NS.utils.initPrng(NS.state.matchSeed, msg.prngStep);
        }
        combat.enterMapNode(msg.nodeId, { fromNetwork: true });
      }
      ensureActorSlotsAndModes();
      return;
    }

    // Phase 5: Branching Route Map Reliable Layer-3 Events (Open / Vote / Commit)
    if (msg.type === 'ROUTE_MAP_OPEN') {
      if (combat && combat.openRouteMap && NS.state.run && NS.state.run.active) {
        if (!NS.state.run.routeMapOpen || NS.state.run.routeMapMode !== 'select') {
          combat.openRouteMap('select', { fromNetwork: true });
        }
      }
      notifyUiChanged();
      return;
    }

    if (msg.type === 'ROUTE_MAP_VOTE') {
      if (combat && combat.voteRouteNode && msg.nodeId && NS.state.run && NS.state.run.active) {
        var voterSlot = (msg.voterSlot === 'P1' || msg.voterSlot === 'P2') ? msg.voterSlot : getRemoteSlot();
        combat.voteRouteNode(msg.nodeId, { slot: voterSlot, fromNetwork: true, silent: true });
      }
      return;
    }

    if (msg.type === 'ROUTE_MAP_COMMIT') {
      if (combat && combat.applyRouteMapCommit && msg.targetNodeId) {
        combat.applyRouteMapCommit(msg);
      }
      ensureActorSlotsAndModes();
      return;
    }

    if (msg.type === 'CHAPTER_SUMMARY_READY') {
      if (combat && combat.applyChapterSummaryReady && NS.state.run && NS.state.run.active) {
        var readySlot = (msg.voterSlot === 'P1' || msg.voterSlot === 'P2') ? msg.voterSlot : getRemoteSlot();
        combat.applyChapterSummaryReady({
          slot: readySlot,
          nextChapterId: msg.nextChapterId || '',
          fromNetwork: true
        });
      }
      return;
    }

    if (msg.type === 'CHAPTER_ADVANCE') {
      if (combat && combat.applyChapterAdvance && msg.nextChapterId) {
        combat.applyChapterAdvance(msg);
      }
      ensureActorSlotsAndModes();
      return;
    }

    if (msg.type === 'CHAPTER_ADVANCE_REQ' && isHost()) {
      if (combat && combat.confirmChapterSummaryNext && NS.state.run && NS.state.run.pendingChapterAdvance) {
        combat.applyChapterSummaryReady({
          slot: getRemoteSlot(),
          nextChapterId: msg.nextChapterId || NS.state.run.pendingChapterAdvance.nextChapterId,
          fromNetwork: true
        });
      }
      return;
    }

    // Phase 6.1: Event Altar Strict Co-op Consensus (Layer-3 Reliable Open / Vote / Commit)
    if (msg.type === 'ALTAR_OPEN') {
      if (combat && combat.openRoomInteractModal && NS.state.run && NS.state.run.active && !NS.state.run.eventResolved) {
        combat.openRoomInteractModal({ fromNetwork: true });
      }
      notifyUiChanged();
      return;
    }

    if (msg.type === 'ALTAR_VOTE') {
      if (combat && combat.applyAltarVote && NS.state.run && NS.state.run.active && !NS.state.run.eventResolved) {
        var altarVoterSlot = (msg.voterSlot === 'P1' || msg.voterSlot === 'P2') ? msg.voterSlot : getRemoteSlot();
        if (NS.state.mode !== 'event' && combat.openRoomInteractModal) {
          combat.openRoomInteractModal({ fromNetwork: true, preserveVotes: true, silent: true });
        }
        combat.applyAltarVote(msg.optionIndex, { slot: altarVoterSlot, fromNetwork: true });
      }
      return;
    }

    if (msg.type === 'ALTAR_COMMIT') {
      if (combat && NS.state.run && NS.state.run.active) {
        if (combat.applyAltarCommit) {
          combat.applyAltarCommit(msg);
        } else if (combat.commitEventAltarChoice) {
          combat.commitEventAltarChoice(msg.optionIndex, {
            fromNetwork: true,
            outcomeSeed: msg.outcomeSeed || 0
          });
        }
      }
      notifyUiChanged();
      return;
    }

    if (msg.type === 'SELF_NONCOMBAT_SYNC') {
      if (combat && combat.applyPeerNonCombatSync) {
        combat.applyPeerNonCombatSync(msg);
      }
      return;
    }

    if (msg.type === 'REVIVE_EVENT') {
      var targetSlot = msg.targetSlot || (msg.targetIsHost ? 'P1' : 'P2');
      var target = (targetSlot === getLocalSlot()) ? NS.state.player : NS.state.partner;
      if (target && (target.downed || target.spectating || target.hp <= 0)) {
        if (combat && combat.restoreStandingRig) {
          combat.restoreStandingRig(target);
        } else {
          target.downed = false;
          target.spectating = false;
          target.bleedTimer = 0;
          target.reviveProgress = 0;
          target.actionState = 'IDLE';
          if (target.rig) target.rig.group.visible = true;
        }
        target.hp = Math.max(1, Math.round(target.maxHp * 0.45));
        target.invulnTimer = 1.5 + ((target.computedMods && target.computedMods.reviveInvulnSec) || 0);
        if (isHost()) pushStateSyncNow();
        if (NS.engine.ui) NS.engine.ui.showToast('隊友救援完成！');
      }
      return;
    }

    if (msg.type === 'REQ_FULL_SYNC' && isHost()) {
      // Returning peer requests full sync -> IMMEDIATELY reclaim from AI takeover if active!
      if (msg.from) _registeredSlots[getRemoteSlot()] = msg.from;
      if (msg.profile) applyPeerProfileToPartner(msg.profile);
      if (coop.peerAiTakeover || !coop.peerPresent || coop.peerDisconnectedSec > 0) {
        reclaimPeerFromAi('隊友已重連歸隊');
      } else {
        ensureActorSlotsAndModes();
      }
      // Reset inbound seq gates so reconnected peer's fresh seq numbers are accepted immediately!
      _lastRxMoveSeq = 0;
      _lastRxActionSeq = 0;
      broadcastFullSync();
      return;
    }

    if (msg.type === 'FULL_SYNC') {
      // Even if peer migrated to host while we were gone, keep our original slot and adopt guest role to sync cleanly
      if (isHost() && msg.hostClientId && msg.hostClientId !== _selfClientId) {
        coop.role = 'guest';
        saveRoomSession(coop.roomCode, coop.localSlot, coop.role);
      }
      if (isGuest()) {
        _lastRxMoveSeq = 0;
        _lastRxStateSeq = msg.seq ? (msg.seq | 0) : 0;
        _lastRxActionSeq = 0;
        if (msg.hostProfile) applyPeerProfileToPartner(msg.hostProfile);
        if (combat && combat.applyAuthoritativeFullSync) {
          combat.applyAuthoritativeFullSync(msg);
        }
        coop.peerPresent = true;
        coop.peerAiTakeover = false;
        coop.peerDisconnectedSec = 0;
        coop.graceRemainingSec = 0;
        coop.reconnecting = false;
        coop.awaitingFullSync = false;
        coop.reconnectStage = '';
        coop.statusBanner = '';
        coop.statusTone = '';
        ensureActorSlotsAndModes();
        if (NS.engine.ui) NS.engine.ui.showToast('斷線重連同步完成！');
        notifyUiChanged();
      }
      return;
    }

    if (msg.type === 'HOST_MIGRATE') {
      if (msg.newHostId && msg.newHostId !== _selfClientId && coop.role === 'host') {
        coop.role = 'guest';
        saveRoomSession(coop.roomCode, coop.localSlot, coop.role);
      }
      if (NS.engine.ui) NS.engine.ui.showToast('房主權限已交接');
      notifyUiChanged();
      return;
    }

    if (msg.type === 'RUN_SUMMARY' && isGuest()) {
      if (msg.victory && NS.state.run && NS.state.run.chapterId !== 'ch3_void') {
        if (combat && combat.openChapterSummaryModal) combat.openChapterSummaryModal();
        return;
      }
      if (combat && combat.finalizeRunSummary) {
        combat.finalizeRunSummary(!!msg.victory, msg.reason || 'clear');
      }
      return;
    }

    // Phase 3B.4 Layer-3 Reliable Role Swap (1 Melee + 1 Ranged Atomic Exchange)
    if (msg.type === 'SWAP_ROLE_REQ') {
      if (NS.state.run.active) return;
      var reqName = sanitizePeerName(msg.fromName || coop.peerHandle || '隊友');
      var curP = NS.state.player;
      var myArch = (curP && NS.data.weapons.getWeaponArchetype) ? NS.data.weapons.getWeaponArchetype(curP.weaponId) : null;
      coop.swapPendingIn = {
        fromName: reqName,
        myTargetArch: myArch === 'melee' ? 'ranged' : 'melee',
        peerTargetArch: myArch || 'melee',
        eventId: msg.eventId || ''
      };
      if (NS.engine.ui) NS.engine.ui.showToast(reqName + ' 申請與你互換近戰／遠程定位');
      notifyUiChanged();
      return;
    }

    if (msg.type === 'SWAP_ROLE_ACK') {
      coop.swapPendingOut = false;
      coop.swapPendingIn = null;
      if (msg.accepted && !NS.state.run.active && NS.state.player && NS.state.partner && combat) {
        var myOldArch = NS.data.weapons.getWeaponArchetype(NS.state.player.weaponId) || 'melee';
        var myNewArch = myOldArch === 'melee' ? 'ranged' : 'melee';
        var myNewWep = (msg.requesterTargetWeaponId && NS.data.weapons[msg.requesterTargetWeaponId])
          ? msg.requesterTargetWeaponId
          : NS.data.weapons.getStarterWeaponForArchetype(myNewArch);
        var peerNewWep = (msg.responderTargetWeaponId && NS.data.weapons[msg.responderTargetWeaponId])
          ? msg.responderTargetWeaponId
          : NS.data.weapons.getStarterWeaponForArchetype(myOldArch);
        if (combat.promoteActorWeapon) {
          combat.promoteActorWeapon(NS.state.player, myNewWep);
          combat.promoteActorWeapon(NS.state.partner, peerNewWep);
        }
        syncLocalProfile();
        if (NS.engine.ui) NS.engine.ui.showToast('已完成定位互換！');
      } else if (!msg.accepted && NS.engine.ui) {
        NS.engine.ui.showToast('隊友婉拒了定位互換申請');
      }
      notifyUiChanged();
      return;
    }
  }

  function updateWaitingBanner() {
    var coop = NS.state.coop;
    if (!coop.connected || coop.reconnecting || coop.awaitingFullSync) return;
    if (!NS.state.run.active || coop.peerAiTakeover) return;
    if (coop.peerDisconnectedSec > 0) return;

    var rf = NS.state.run.readyFlags || { player: false, partner: true };
    if (NS.state.mode === 'noncombat' || NS.state.mode === 'map') {
      if (rf.player && !rf.partner) {
        coop.statusBanner = '等待隊友（' + (coop.peerHandle || '隊友') + '：' + (coop.peerActivity || '整備中') + '）…';
        coop.statusTone = 'is-wait';
      } else if (!rf.player && rf.partner) {
        coop.statusBanner = '隊友「' + (coop.peerHandle || '隊友') + '」已準備完成，等待您確認';
        coop.statusTone = 'is-ready';
      } else {
        coop.statusBanner = '';
        coop.statusTone = '';
      }
    } else if (coop.statusTone === 'is-wait' || coop.statusTone === 'is-ready') {
      coop.statusBanner = '';
      coop.statusTone = '';
    }
  }

  // ==================== 3. PUBLIC SESSION & SELF-HEALING RECONNECT API ====================

  // Strict production lockout: ?coopmock=bc is ONLY allowed when IS_LOCAL_DEV === true!
  function resolveTransportKind(flagsOverride, isLocalDevOverride) {
    var isLocal = isLocalDevOverride !== undefined ? !!isLocalDevOverride : !!(NS.config && NS.config.IS_LOCAL_DEV);
    var fl = flagsOverride !== undefined ? flagsOverride : (NS.config && NS.config.flags);
    if (isLocal && fl && String(fl.coopMock || '').toLowerCase() === 'bc') {
      return 'local_broadcast_channel';
    }
    return 'supabase_realtime';
  }

  function selectTransport(customTransport) {
    if (customTransport) return customTransport;
    if (typeof _transportFactory === 'function') return _transportFactory();
    if (resolveTransportKind() === 'local_broadcast_channel') {
      return createBroadcastChannelTransport();
    }
    return createSupabaseTransport();
  }

  function resetCoopState() {
    NS.state.coop = {
      connected: false,
      role: 'solo',
      localSlot: 'P1',
      remoteSlot: 'P2',
      roomCode: '',
      transportName: 'none',
      channelStatus: 'IDLE',
      reconnecting: false,
      reconnectStage: '',
      reconnectAttempt: 0,
      awaitingFullSync: false,
      peerPresent: false,
      peerAiTakeover: false,
      peerHandle: '',
      peerActivity: '待機中',
      peerUnlockedChapter: 1,
      peerUnlockedDifficulty: 1,
      peerReady: false,
      selfReady: false,
      peerDisconnectedSec: 0,
      graceRemainingSec: 0,
      statusBanner: '',
      statusTone: '',
      lastRttMs: 0,
      pingEmaMs: 0,
      jitterMs: 0,
      p2pConnected: false,
      transportLabel: 'WS',
      hostMigrated: false,
      swapPendingIn: null,
      swapPendingOut: false
    };
    closeWebRtcPeer('idle');
    _pingLastRawMs = 0;
    _pingEmaMs = 0;
    _pingJitterMs = 0;
    _pingSampleCount = 0;
    _rtcRetryCooldownSec = 0;
    _pendingReliable = {};
    _processedEvents = {};
    _processedList = [];
    _registeredSlots = { P1: '', P2: '' };
    _remoteMoveTarget = null;
    _lastSentMoveSnap = null;
    _txMoveSeq = 0;
    _txStateSeq = 0;
    _txActionSeq = 0;
    _lastRxMoveSeq = 0;
    _lastRxStateSeq = 0;
    _lastRxActionSeq = 0;
    _lastMoveRxClockSec = -999;
    _hitBatchQueue = [];
    _hitBatchAccum = 0;
    _lastStateSyncSentSec = -999;
    _txRateWindowTs = [];
    _reconnectRetryTimerSec = 0;
    _reconnectInFlight = false;
    _transportFactory = null;
  }

  function createRoom(opts) {
    var o = opts || {};
    leaveRoom();
    var code = normalizeRoomCode(o.roomCode) || generateRoomCode();
    _selfClientId = getOrCreateSessionClientId(o.clientId);
    _joinedAt = Date.now();
    _transportFactory = typeof o.transportFactory === 'function' ? o.transportFactory : null;
    _transport = selectTransport(o.transport);

    NS.state.coop.role = 'host';
    NS.state.coop.localSlot = 'P1';
    NS.state.coop.remoteSlot = 'P2';
    NS.state.coop.roomCode = code;
    NS.state.coop.transportName = _transport.name;
    NS.state.coop.channelStatus = 'SUBSCRIBING';
    NS.state.coop.peerActivity = '等待隊友加入';
    _registeredSlots.P1 = _selfClientId;
    saveRoomSession(code, 'P1', 'host');
    ensureActorSlotsAndModes();

    var profile = buildLocalProfile();
    return _transport.connect(code, _selfClientId, profile, {
      onMessage: handleIncomingMessage,
      onPresence: handlePresenceUpdate,
      onStatus: handleTransportStatus
    }).then(function (res) {
      if (!res || !res.ok || !_transport) {
        if (_transport) leaveRoom();
        return { ok: false, error: (res && res.error) || '建立房間失敗' };
      }
      NS.state.coop.connected = true;
      NS.state.coop.channelStatus = 'SUBSCRIBED';
      _peerLastSeenSec = _clockSec;
      ensureActorSlotsAndModes();
      notifyUiChanged();
      return { ok: true, roomCode: code, inviteUrl: buildInviteUrl(code), transport: _transport.name, clientId: _selfClientId, slot: 'P1' };
    });
  }

  function joinRoom(roomCodeRaw, opts) {
    var o = opts || {};
    var code = normalizeRoomCode(roomCodeRaw);
    if (!code) {
      return Promise.resolve({ ok: false, error: '房號格式錯誤（需為 4 碼大寫英數，不含 0/O/1/I）' });
    }
    var prevSaved = getSavedRoomSession();
    leaveRoom(null, { keepSession: prevSaved.roomCode === code });

    _selfClientId = getOrCreateSessionClientId(o.clientId);
    _joinedAt = Date.now();
    _transportFactory = typeof o.transportFactory === 'function' ? o.transportFactory : null;
    _transport = selectTransport(o.transport);

    // Preserve previous slot if rejoining the exact same room from the same tab!
    var rejoinSameRoom = !!(prevSaved.roomCode && prevSaved.roomCode === code);
    var assignedSlot = (o.slot === 'P1' || o.slot === 'P2')
      ? o.slot
      : (rejoinSameRoom && prevSaved.slot ? prevSaved.slot : 'P2');

    NS.state.coop.role = 'guest';
    NS.state.coop.localSlot = assignedSlot;
    NS.state.coop.remoteSlot = assignedSlot === 'P1' ? 'P2' : 'P1';
    NS.state.coop.roomCode = code;
    NS.state.coop.transportName = _transport.name;
    NS.state.coop.channelStatus = 'SUBSCRIBING';
    NS.state.coop.peerActivity = '連線中';
    _registeredSlots[assignedSlot] = _selfClientId;
    saveRoomSession(code, assignedSlot, 'guest');
    ensureActorSlotsAndModes();

    var profile = buildLocalProfile();
    return _transport.connect(code, _selfClientId, profile, {
      onMessage: handleIncomingMessage,
      onPresence: handlePresenceUpdate,
      onStatus: handleTransportStatus
    }).then(function (res) {
      if (!res || !res.ok || !_transport) {
        if (_transport) leaveRoom();
        return { ok: false, error: (res && res.error) || '加入房間失敗' };
      }
      NS.state.coop.connected = true;
      NS.state.coop.channelStatus = 'SUBSCRIBED';
      _peerLastSeenSec = _clockSec;
      ensureActorSlotsAndModes();
      // Immediately request full sync upon joining/rejoining so lobby dummy HP or active dungeon room syncs right away!
      requestFullSync({ reclaim: rejoinSameRoom });
      notifyUiChanged();
      return { ok: true, roomCode: code, transport: _transport.name, clientId: _selfClientId, slot: assignedSlot, rejoined: rejoinSameRoom };
    });
  }

  function requestFullSync(opts) {
    if (!NS.state.coop || !NS.state.coop.connected) return null;
    var o = opts || {};
    if (isGuest()) {
      NS.state.coop.awaitingFullSync = true;
      if (NS.state.coop.reconnecting || o.reclaim) {
        NS.state.coop.reconnectStage = 'sync';
        NS.state.coop.statusBanner = '正在同步戰場快照…';
        NS.state.coop.statusTone = 'is-warn';
      }
    }
    return sendReliable('REQ_FULL_SYNC', {
      slot: getLocalSlot(),
      clientId: _selfClientId,
      reclaim: !!o.reclaim,
      prngStep: NS.state.prngStep || 0,
      profile: buildLocalProfile()
    });
  }

  function triggerAutoReconnect(reason) {
    var coop = NS.state.coop;
    if (!coop || !coop.roomCode) return;
    if (coop.reconnecting && _reconnectRetryTimerSec > 0) return;

    coop.reconnecting = true;
    coop.channelStatus = 'RECONNECTING';
    coop.reconnectStage = 'channel';
    coop.statusBanner = '正在重新連線通道…';
    coop.statusTone = 'is-warn';
    var attemptIdx = Math.min(coop.reconnectAttempt, _reconnectBackoffSec.length - 1);
    _reconnectRetryTimerSec = _reconnectBackoffSec[Math.max(0, attemptIdx)];
    notifyUiChanged();
    if (reason && NS.config && NS.config.IS_LOCAL_DEV && NS.state.debug.enabled && NS.engine.ui) {
      NS.engine.ui.showToast('連線中斷（' + reason + '），自動重連中…');
    }
  }

  function reconnectNow(opts) {
    var o = opts || {};
    var coop = NS.state.coop;
    if (!coop || !coop.roomCode) {
      var saved = getSavedRoomSession();
      if (!saved.roomCode) return Promise.resolve({ ok: false, error: '目前沒有可重連的房間' });
      return joinRoom(saved.roomCode, { slot: saved.slot || 'P2', transport: o.transport });
    }
    if (_reconnectInFlight) return Promise.resolve({ ok: false, error: '重連進行中' });

    _reconnectInFlight = true;
    _reconnectRetryTimerSec = 0;
    coop.reconnecting = true;
    coop.connected = false;
    coop.channelStatus = 'RECONNECTING';
    coop.reconnectStage = 'channel';
    coop.reconnectAttempt += 1;
    coop.statusBanner = '正在重新連線通道…';
    coop.statusTone = 'is-warn';
    _telemetry.reconnectCount += 1;
    notifyUiChanged();

    // Step 1: Completely tear down old channel (untrack + unsubscribe + removeChannel)
    if (_transport) {
      try { _transport.disconnect(); } catch (_e) {}
      _transport = null;
    }

    // Step 2: Rebuild transport & re-subscribe using SAME clientId and SAME slot!
    var code = coop.roomCode;
    _selfClientId = getOrCreateSessionClientId();
    _transport = selectTransport(o.transport);
    coop.transportName = _transport.name;

    var profile = buildLocalProfile();
    return _transport.connect(code, _selfClientId, profile, {
      onMessage: handleIncomingMessage,
      onPresence: handlePresenceUpdate,
      onStatus: handleTransportStatus
    }).then(function (res) {
      _reconnectInFlight = false;
      if (!res || !res.ok) {
        var maxAttempts = (NS.config && NS.config.COOP_RECONNECT_MAX_ATTEMPTS) || 3;
        if (coop.reconnectAttempt >= maxAttempts) {
          coop.reconnecting = false;
          _reconnectRetryTimerSec = 0;
          coop.channelStatus = 'CLOSED';
          coop.statusBanner = '自動重連已達上限，轉由本機續戰';
          coop.statusTone = 'is-warn';
          if (NS.state.run.active && !coop.peerAiTakeover) {
            triggerAiTakeover();
          }
          notifyUiChanged();
          return { ok: false, error: '重連次數已達上限' };
        }
        // Schedule exponential backoff retry (0.8s -> 1.6s -> 3.2s)
        var idx = Math.min(Math.max(0, coop.reconnectAttempt - 1), _reconnectBackoffSec.length - 1);
        _reconnectRetryTimerSec = _reconnectBackoffSec[idx];
        coop.channelStatus = 'CLOSED';
        coop.statusBanner = '正在重新連線通道…（第 ' + coop.reconnectAttempt + '/' + maxAttempts + ' 次）';
        coop.statusTone = 'is-warn';
        notifyUiChanged();
        return { ok: false, error: (res && res.error) || '重連失敗，等待下次退避重試' };
      }

      // Step 3: ONLY AFTER SUBSCRIBED, clear old seq gates & request FULL_SYNC (or broadcast FULL_SYNC if HOST)
      coop.connected = true;
      coop.reconnecting = false;
      coop.channelStatus = 'SUBSCRIBED';
      coop.reconnectAttempt = 0;
      _peerLastSeenSec = _clockSec;
      _lastRxMoveSeq = 0;
      _lastRxStateSeq = 0;
      _lastRxActionSeq = 0;
      _pendingReliable = {};
      ensureActorSlotsAndModes();

      if (isGuest()) {
        coop.awaitingFullSync = true;
        coop.reconnectStage = 'sync';
        coop.statusBanner = '正在同步戰場快照…';
        coop.statusTone = 'is-warn';
        requestFullSync({ reclaim: true });
      } else {
        coop.awaitingFullSync = false;
        coop.reconnectStage = '';
        coop.statusBanner = '';
        coop.statusTone = '';
        broadcastFullSync();
      }
      notifyUiChanged();
      return { ok: true, roomCode: code, channelStatus: 'SUBSCRIBED' };
    });
  }

  function leaveRoom(toastReason, opts) {
    var o = opts || {};
    if (_transport) {
      try { _transport.disconnect(); } catch (_e) {}
      _transport = null;
    }
    resetCoopState();
    if (!o.keepSession) clearRoomSession();
    ensureActorSlotsAndModes();
    if (NS.state.partner) NS.state.partner.name = 'AI 隊友';
    if (!NS.state.run.active && NS.engine.combat && NS.engine.combat.syncPartnerRoleWithPlayer) {
      NS.engine.combat.syncPartnerRoleWithPlayer();
    }
    if (toastReason && NS.engine.ui) NS.engine.ui.showToast(toastReason);
    if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInRouteMap) {
      NS.engine.combat.onCoopPeerDisconnectedInRouteMap();
    }
    if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInChapterSummary) {
      NS.engine.combat.onCoopPeerDisconnectedInChapterSummary();
    }
    if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInAltar) {
      NS.engine.combat.onCoopPeerDisconnectedInAltar();
    }
    notifyUiChanged();
  }

  // ==================== 4. GAMEPLAY SYNC BROADCAST HELPERS ====================

  function syncLocalProfile() {
    if (!NS.state.coop || !NS.state.coop.connected) return;
    var prof = buildLocalProfile();
    if (_transport && _transport.updatePresence) _transport.updatePresence(prof);
    sendRaw({ type: 'INPUT_ACTION', seq: ++_txActionSeq, kind: 'profile', action: 'profile', profile: prof, from: _selfClientId });
  }

  function sendPlayerAction(kind, aimDir, extra) {
    if (!NS.state.coop || !NS.state.coop.connected || !NS.state.player) return;
    var p = NS.state.player;
    var ex = extra || {};
    var ax = (aimDir && aimDir.x !== undefined) ? aimDir.x : Math.sin(p.facing);
    var az = (aimDir && aimDir.z !== undefined) ? aimDir.z : Math.cos(p.facing);
    var chargeRatioVal = ex.chargeRatio !== undefined ? ex.chargeRatio : (p.chargeRatio || 0);
    _txActionSeq += 1;
    var msg = {
      type: 'INPUT_ACTION',
      seq: _txActionSeq,
      slot: getLocalSlot(),
      kind: kind,
      action: kind,
      x: q(p.x),
      z: q(p.z),
      aimX: q(ax),
      aimZ: q(az),
      ax: q(ax),
      az: q(az),
      yaw: q(p.facing),
      f: q(p.facing),
      weaponId: p.weaponId,
      comboStep: ex.comboStep !== undefined ? (ex.comboStep | 0) : (p.activeComboIdx || 0),
      chargeRatio: q(chargeRatioVal),
      sentAt: (typeof window !== 'undefined' && window.performance) ? window.performance.now() : Date.now(),
      from: _selfClientId
    };
    // Merge current coordinates into action packet and reset MOVE_TICK timer to stay within outbound rate budget
    _moveSendAccum = 0;
    _lastSentMoveSnap = { x: p.x, z: p.z, yaw: p.facing };
    sendFast(msg, { throttled: true });
  }

  function sendReadyState(isReady) {
    if (!NS.state.coop || !NS.state.coop.connected) return;
    NS.state.coop.selfReady = !!isReady;
    var act = getLocalActivityLabel();
    sendReliable('READY_STATE', { ready: !!isReady, activity: act });
    if (_transport && _transport.updatePresence) _transport.updatePresence(buildLocalProfile());
    updateWaitingBanner();
    notifyUiChanged();
  }

  function broadcastRunStart(seed, chapterId, difficulty, hostWeaponIdOverride, guestWeaponIdOverride) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    sendReliable('RUN_START', {
      matchSeed: seed,
      chapterId: chapterId || 'ch1_mist',
      difficulty: difficulty || 1,
      hostWeaponId: hostWeaponIdOverride || (NS.state.player ? NS.state.player.weaponId : 'melee_shield'),
      guestWeaponId: guestWeaponIdOverride || (NS.state.partner ? NS.state.partner.weaponId : 'ranged_longbow'),
      hostSlot: getLocalSlot()
    });
  }

  function sendSwapRoleRequest() {
    var coop = NS.state.coop;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!coop || !coop.connected || !coop.peerPresent || NS.state.run.active || !p || !partner) return false;
    if (!NS.data.weapons.isValidDuoComp(p.weaponId, partner.weaponId)) return false;
    coop.swapPendingOut = true;
    sendReliable('SWAP_ROLE_REQ', {
      fromName: getLocalHandle(),
      requesterWeaponId: p.weaponId,
      peerWeaponId: partner.weaponId
    });
    if (NS.engine.ui) NS.engine.ui.showToast('已向隊友送出互換定位申請');
    notifyUiChanged();
    return true;
  }

  function respondSwapRole(accept) {
    var coop = NS.state.coop;
    var p = NS.state.player;
    var partner = NS.state.partner;
    if (!coop || !coop.connected || !p || !partner) return false;
    var req = coop.swapPendingIn;
    coop.swapPendingIn = null;
    coop.swapPendingOut = false;

    if (!accept || NS.state.run.active) {
      sendReliable('SWAP_ROLE_ACK', { accepted: false });
      notifyUiChanged();
      return true;
    }

    var myOldArch = NS.data.weapons.getWeaponArchetype(p.weaponId) || 'melee';
    var myNewArch = myOldArch === 'melee' ? 'ranged' : 'melee';
    var myNewWep = NS.data.weapons.getStarterWeaponForArchetype(myNewArch);
    var peerNewWep = NS.data.weapons.getStarterWeaponForArchetype(myOldArch);

    if (NS.engine.combat && NS.engine.combat.promoteActorWeapon) {
      NS.engine.combat.promoteActorWeapon(p, myNewWep);
      NS.engine.combat.promoteActorWeapon(partner, peerNewWep);
    }
    sendReliable('SWAP_ROLE_ACK', {
      accepted: true,
      responderTargetWeaponId: myNewWep,
      requesterTargetWeaponId: peerNewWep
    });
    syncLocalProfile();
    if (NS.engine.ui) NS.engine.ui.showToast('已完成定位互換！');
    notifyUiChanged();
    return true;
  }

  function broadcastStageEnter(nodeId) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    sendReliable('STAGE_ENTER', {
      nodeId: nodeId,
      prngStep: NS.state.prngStep || 0
    });
  }

  function broadcastRouteMapOpen(currentNodeId, layer) {
    if (!NS.state.coop || !NS.state.coop.connected) return;
    sendReliable('ROUTE_MAP_OPEN', {
      currentNodeId: currentNodeId || (NS.state.run && NS.state.run.currentNodeId) || 'n_start',
      layer: layer || (NS.state.run && NS.state.run.currentLayer) || 1
    });
  }

  function sendRouteMapVote(nodeId, voterSlot) {
    if (!NS.state.coop || !NS.state.coop.connected || !nodeId) return;
    sendReliable('ROUTE_MAP_VOTE', {
      nodeId: nodeId,
      voterSlot: voterSlot || getLocalSlot()
    });
  }

  function broadcastRouteMapCommit(targetNodeId, layer, sceneId) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost() || !targetNodeId) return;
    sendReliable('ROUTE_MAP_COMMIT', {
      targetNodeId: targetNodeId,
      layer: layer || 1,
      sceneId: sceneId || '',
      prngStep: NS.state.prngStep || 0
    });
  }

  function sendChapterSummaryReady(nextChapterId, voterSlot) {
    if (!NS.state.coop || !NS.state.coop.connected || !nextChapterId) return;
    sendReliable('CHAPTER_SUMMARY_READY', {
      nextChapterId: nextChapterId,
      voterSlot: voterSlot || getLocalSlot(),
      ready: true
    });
  }

  function broadcastChapterAdvance(nextChapterId, nextRouteSeed) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost() || !nextChapterId) return;
    sendReliable('CHAPTER_ADVANCE', {
      nextChapterId: nextChapterId,
      nextRouteSeed: nextRouteSeed || (NS.state.run && NS.state.run.matchSeed) || 1337,
      prngStep: NS.state.prngStep || 0
    });
  }

  function sendChapterAdvanceRequest(nextChapterId) {
    if (!NS.state.coop || !NS.state.coop.connected || isHost() || !nextChapterId) return;
    sendReliable('CHAPTER_ADVANCE_REQ', {
      nextChapterId: nextChapterId
    });
  }

  function sendAltarOpen(roomNodeId) {
    if (!NS.state.coop || !NS.state.coop.connected) return;
    sendReliable('ALTAR_OPEN', {
      nodeId: roomNodeId || (NS.state.run && NS.state.run.currentNodeId) || '',
      voterSlot: getLocalSlot()
    });
  }

  function sendAltarVote(optionIndex, voterSlot) {
    if (!NS.state.coop || !NS.state.coop.connected) return;
    sendReliable('ALTAR_VOTE', {
      optionIndex: optionIndex | 0,
      voterSlot: voterSlot || getLocalSlot()
    });
  }

  function broadcastAltarCommit(optionIndex, outcomeSeed) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    sendReliable('ALTAR_COMMIT', {
      optionIndex: optionIndex | 0,
      outcomeSeed: (outcomeSeed | 0) || 1
    });
  }

  function sendSelfNonCombatSync(payloadOrHp, maxHpOpt, potionChargesOpt) {
    if (!NS.state.coop || !NS.state.coop.connected) return;
    var pl = (payloadOrHp && typeof payloadOrHp === 'object')
      ? payloadOrHp
      : { hp: payloadOrHp, maxHp: maxHpOpt, potionCharges: potionChargesOpt, reason: 'noncombat' };
    sendReliable('SELF_NONCOMBAT_SYNC', {
      slot: getLocalSlot(),
      hp: Math.round(pl.hp || 0),
      maxHp: Math.round(pl.maxHp || 0),
      potionCharges: pl.potionCharges !== undefined ? (pl.potionCharges | 0) : undefined,
      reason: pl.reason || 'noncombat'
    });
  }

  function flushHitBatchNow(force) {
    if (_hitBatchQueue.length === 0) return false;
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) {
      _hitBatchQueue = [];
      return false;
    }
    if (!force) {
      pruneOutboundRateWindow();
      if (_txRateWindowTs.length >= getOutboundRateCap()) {
        _telemetry.rateThrottled += 1;
        return false;
      }
    }
    var batch = _hitBatchQueue;
    _hitBatchQueue = [];
    _hitBatchAccum = 0;
    if (batch.length === 1) {
      return sendFast(Object.assign({ type: 'HIT_RESULT', from: _selfClientId }, batch[0]));
    }
    _telemetry.hitBatchesSent += 1;
    return sendFast({ type: 'HIT_BATCH', hits: batch, from: _selfClientId });
  }

  function broadcastHitResult(payload) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    if (isP2pOpen()) {
      sendFast(Object.assign({ type: 'HIT_RESULT', from: _selfClientId }, payload));
      return;
    }
    _hitBatchQueue.push(payload);
    if (_hitBatchQueue.length >= 10) {
      flushHitBatchNow(false);
    }
  }

  function broadcastKillEvent(payload) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    if (_hitBatchQueue.length > 0) flushHitBatchNow(true);
    sendReliable('KILL_EVENT', payload || {});
  }

  function broadcastEnemyTelegraph(payload) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    var msg = Object.assign({
      type: 'ENEMY_TELEGRAPH',
      from: _selfClientId,
      sentAt: (typeof window !== 'undefined' && window.performance) ? window.performance.now() : Date.now()
    }, payload);
    if (isP2pOpen()) {
      sendFast(msg);
      return;
    }
    // High priority on WS: do NOT throttle behind MOVE_TICK so 2P always gets early dodge warning!
    sendRaw(msg, { throttled: true, maxBudget: getOutboundRateCap() });
  }

  function broadcastReviveComplete(targetIsHost, targetSlot) {
    if (!NS.state.coop || !NS.state.coop.connected) return;
    sendReliable('REVIVE_EVENT', {
      targetIsHost: !!targetIsHost,
      targetSlot: targetSlot || (targetIsHost ? 'P1' : 'P2')
    });
  }

  function broadcastRunSummary(victory, reason) {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    sendReliable('RUN_SUMMARY', { victory: !!victory, reason: reason || 'clear' });
  }

  function encodeEnemyStatusFlags(e) {
    return ((e.stunTimer > 0) ? 1 : 0) |
      ((e.burnTimer > 0) ? 2 : 0) |
      ((e.shockVulnTimer > 0) ? 4 : 0) |
      ((e.poisonTimer > 0) ? 8 : 0) |
      ((e.frozenTimer > 0) ? 16 : 0) |
      ((e.slowTimer > 0) ? 32 : 0);
  }

  function encodeActorSnap(a) {
    if (!a) return null;
    return [
      q(a.x),
      q(a.z),
      q(a.facing),
      Math.round(a.hp),
      Math.round(a.maxHp),
      Math.round(a.shieldHp || 0),
      a.downed ? 1 : 0,
      a.actionState || 'IDLE',
      a.weaponId || 'melee_shield',
      a.spectating ? 1 : 0,
      a.name || '無名旅人',
      q(a.bleedTimer || 0),
      q(a.reviveProgress || 0),
      q(a.moltenBurnTimer || 0),
      q(a.voidErosionTimer || 0)
    ];
  }

  function pushStateSyncNow() {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return false;
    _syncAccum = 0;
    var snap = buildQuantizedStateSnapshot(true);
    snap.type = 'STATE_SYNC';
    snap.from = _selfClientId;
    return sendRaw(snap);
  }

  function resolveCurrentPhase() {
    var m = NS.state.mode;
    if (!NS.state.run.active || m === 'lobby') return 'lobby';
    if (m === 'dungeon') return 'combat';
    if (m === 'reward') return 'card';
    if (m === 'map') return 'map';
    return 'noncombat';
  }

  function buildQuantizedStateSnapshot(compactMode) {
    var p = NS.state.player;
    var partner = NS.state.partner;
    var run = NS.state.run;
    var p1Actor = (getLocalSlot() === 'P1') ? p : partner;
    var p2Actor = (getLocalSlot() === 'P1') ? partner : p;

    var enemies = [];
    for (var i = 0; i < NS.state.enemies.length; i++) {
      var e = NS.state.enemies[i];
      enemies.push([
        e.id,
        q(e.x),
        q(e.z),
        Math.round(e.hp),
        Math.round(e.maxHp),
        Math.round(e.poise || 0),
        q(e.stunTimer || 0),
        q(e.burnTimer || 0),
        q(e.shockVulnTimer || 0),
        q(e.facing || 0),
        Math.round(e.maxPoise || 0),
        encodeEnemyStatusFlags(e),
        e.defId || (e.isDummy ? 'training_dummy' : ''),
        e.isDummy ? 1 : 0,
        q(e.vx || 0),
        q(e.vz || 0),
        (e.poiseArmorActive && e.stunTimer <= 0) ? 1 : 0,
        e.isTotem ? 1 : 0,
        q(e.channelTimer || 0),
        q(e.channelDuration || 0),
        Math.round(e.interruptPoise || 0),
        Math.round(e.interruptMaxPoise || 0),
        e.phase || 1,
        e.hammerOverheated ? 1 : 0,
        q(e.phaseTransitionTimer || 0),
        e.laserActive || 0,
        q(e.laserAngle || 0),
        e.laserCount || 2,
        e.gravityActive ? 1 : 0,
        e.aiState || 'CHASE'
      ]);
    }
    var tgs = [];
    var rawTgs = NS.state.telegraphs || [];
    for (var ti = 0; ti < rawTgs.length; ti++) {
      var tg = rawTgs[ti];
      if (!tg || tg.remaining <= 0.04) continue;
      tgs.push([
        tg.id || ('tg_' + ti),
        tg.type || 'circle',
        q(tg.x),
        q(tg.z),
        q(tg.facing || 0),
        q(tg.radius || 3.0),
        q(tg.range || 5.0),
        q(tg.arc || 2.0),
        q(tg.length || 11.0),
        q(tg.width || 2.6),
        q(tg.remaining),
        q(tg.total || tg.remaining)
      ]);
    }

    var lvs = [];
    var rawVents = NS.state.lavaVents || [];
    for (var lvi = 0; lvi < rawVents.length; lvi++) {
      var lv = rawVents[lvi];
      if (!lv) continue;
      lvs.push([
        lv.id || ('lv_' + lvi),
        q(lv.x),
        q(lv.z),
        q(lv.radius || 2.15),
        lv.phase === 'erupt' ? 2 : (lv.phase === 'warn' ? 1 : 0),
        q(lv.timer || 0),
        q(lv.phaseDur || 1.0),
        lv.trapType || 'fissure_vent',
        q(lv.length || 0),
        q(lv.width || 0),
        q(lv.facing || 0)
      ]);
    }

    var p1Snap = encodeActorSnap(p1Actor);
    var p2Snap = encodeActorSnap(p2Actor);
    if (compactMode) {
      // Phase 3B.3/4A Compact 10Hz STATE_SYNC: omit unchanged static room metadata & redundant h/g aliases!
      var compact = {
        seq: ++_txStateSeq,
        roomId: run.active ? (run.currentNodeId || 'n_start') : 'lobby',
        phase: resolveCurrentPhase(),
        portalOpen: !!run.portalOpen,
        sharedLevel: run.sharedLevel || 1,
        sharedXp: run.sharedXp || 0,
        p1: p1Snap,
        p2: p2Snap,
        en: enemies
      };
      if (tgs.length > 0) compact.tg = tgs;
      if (lvs.length > 0) compact.lv = lvs;
      return compact;
    }

    var curNode = null;
    if (run.active && run.mapNodes && run.currentNodeId) {
      for (var ni = 0; ni < run.mapNodes.length; ni++) {
        if (run.mapNodes[ni].id === run.currentNodeId) { curNode = run.mapNodes[ni]; break; }
      }
    }
    var hostSnap = encodeActorSnap(p);
    var guestSnap = encodeActorSnap(partner);

    var full = {
      seq: ++_txStateSeq,
      roomId: run.active ? (run.currentNodeId || 'n_start') : 'lobby',
      stageIndex: run.active ? (run.countedRoomsCleared || 0) : 0,
      phase: resolveCurrentPhase(),
      prngStep: NS.state.prngStep || 0,
      tick: NS.state.tick || 0,
      mode: NS.state.mode,
      nodeId: run.currentNodeId || '',
      roomType: curNode ? curNode.type : (run.active ? 'combat' : 'lobby'),
      sceneVariant: run.currentSceneVariant || 'lobby_campfire',
      wave: run.currentWave || 0,
      totalWaves: run.totalWaves || 0,
      obstaclesCleared: !!(run.active && run.portalOpen),
      portalOpen: !!run.portalOpen,
      sharedLevel: run.sharedLevel || 1,
      sharedXp: run.sharedXp || 0,
      hostClientId: _selfClientId,
      p1: p1Snap,
      p2: p2Snap,
      h: hostSnap,
      g: guestSnap,
      en: enemies
    };
    if (tgs.length > 0) full.tg = tgs;
    if (lvs.length > 0) full.lv = lvs;
    return full;
  }

  function broadcastFullSync() {
    if (!NS.state.coop || !NS.state.coop.connected || !isHost()) return;
    var snap = buildQuantizedStateSnapshot();
    snap.matchSeed = NS.state.matchSeed;
    snap.chapterId = NS.state.run.chapterId || 'ch1_mist';
    snap.difficulty = NS.state.run.difficulty || 1;
    snap.clearedNodeIds = (NS.state.run.clearedNodeIds || []).slice();
    snap.visitedNodeIds = (NS.state.run.visitedNodeIds || []).slice();
    snap.deadEnemyIds = Object.keys((NS.state.run && NS.state.run.deadEnemyIds) || {});
    snap.eventResolved = !!(NS.state.run && NS.state.run.eventResolved);
    snap.hostProfile = buildLocalProfile();
    sendReliable('FULL_SYNC', snap);
  }

  function triggerAiTakeover() {
    var coop = NS.state.coop;
    if (coop.peerAiTakeover) return;
    coop.peerAiTakeover = true;
    coop.graceRemainingSec = 0;
    coop.peerActivity = 'AI接管';
    if (NS.state.run.active && NS.state.run.readyFlags) {
      NS.state.run.readyFlags.partner = true;
    }
    var graceSecLabel = Math.round((NS.config && NS.config.COOP_DISCONNECT_GRACE_SEC) || 12);

    if (coop.role === 'host') {
      coop.statusBanner = '隊友逾時未歸，已由 AI 隊友無縫接管繼續戰鬥';
      coop.statusTone = 'is-ai';
      ensureActorSlotsAndModes();
      if (NS.engine.ui) NS.engine.ui.showToast('隊友斷線逾 ' + graceSecLabel + ' 秒：已由 AI 無縫接管 P2');
    } else if (coop.role === 'guest') {
      // Bidirectional Takeover: GUEST auto-promotes to HOST while KEEPING its fixed P2 slot (no body swap!)
      coop.role = 'host';
      coop.hostMigrated = true;
      saveRoomSession(coop.roomCode, coop.localSlot, coop.role);
      coop.statusBanner = '原房主逾時，您已自動接管房主權限（原房主由 AI 接管）';
      coop.statusTone = 'is-ai';
      ensureActorSlotsAndModes();
      sendReliable('HOST_MIGRATE', { newHostId: _selfClientId, hostSlot: coop.localSlot, prngStep: NS.state.prngStep || 0 });
      if (NS.engine.ui) NS.engine.ui.showToast('房主逾 ' + graceSecLabel + ' 秒未歸：您已接管房主，P1 交由 AI');
    }
    if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInRouteMap) {
      NS.engine.combat.onCoopPeerDisconnectedInRouteMap();
    }
    if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInChapterSummary) {
      NS.engine.combat.onCoopPeerDisconnectedInChapterSummary();
    }
    if (NS.engine.combat && NS.engine.combat.onCoopPeerDisconnectedInAltar) {
      NS.engine.combat.onCoopPeerDisconnectedInAltar();
    }
    notifyUiChanged();
  }

  function step(dt) {
    _clockSec += dt;
    var coop = NS.state.coop;
    if (!coop) return;

    // Update rolling 1-second Tx/Rx rate telemetry for local debug monitor
    _rateWindowSec += dt;
    if (_rateWindowSec >= 1.0) {
      _measuredTxHz = Math.round(_txWindowCount / _rateWindowSec);
      _measuredRxHz = Math.round(_rxWindowCount / _rateWindowSec);
      _txWindowCount = 0;
      _rxWindowCount = 0;
      _rateWindowSec = 0;
    }

    // Exponential backoff timer for self-healing reconnect
    if (coop.reconnecting && _reconnectRetryTimerSec > 0 && !_reconnectInFlight) {
      _reconnectRetryTimerSec = Math.max(0, _reconnectRetryTimerSec - dt);
      if (_reconnectRetryTimerSec <= 0) {
        reconnectNow();
      }
      return;
    }

    if (!coop.connected) return;

    // 1. Layer 3 Reliable ACK Retries (every 400ms, max 5 retries)
    var retrySec = ((NS.config && NS.config.COOP_ACK_RETRY_MS) || 400) / 1000;
    var pKeys = Object.keys(_pendingReliable);
    for (var i = 0; i < pKeys.length; i++) {
      var item = _pendingReliable[pKeys[i]];
      if (_clockSec - item.lastSentSec >= retrySec) {
        if (item.retries >= item.maxRetries) {
          delete _pendingReliable[pKeys[i]];
        } else {
          item.retries += 1;
          item.lastSentSec = _clockSec;
          _telemetry.reliableRetries += 1;
          sendRaw(item.msg);
        }
      }
    }

    // 1.4 Phase 6.2 Auto-initiate or retry WebRTC P2P when peer is present on real/BC transport
    if (_rtcRetryCooldownSec > 0) _rtcRetryCooldownSec = Math.max(0, _rtcRetryCooldownSec - dt);
    if (isHost() && coop.peerPresent && !coop.peerAiTakeover && supportsWebRtcTransport() && (_rtcState === 'idle' || (_rtcState === 'fallback' && _rtcRetryCooldownSec <= 0))) {
      initiateWebRtcP2p();
    }

    // 1.5 Phase 6.1 Coalesced HIT_BATCH Flush (every 70ms on WS fallback; P2P sends immediately)
    if (_hitBatchQueue.length > 0 && isHost()) {
      _hitBatchAccum += dt;
      var batchWinSec = ((NS.config && NS.config.COOP_HIT_BATCH_MS) || 70) / 1000;
      if (_hitBatchAccum >= batchWinSec) {
        flushHitBatchNow(false);
      }
    }

    // 2. Active PING/PONG Heartbeat & EMA Ping Probe (1.0s on P2P/BC, 2.5s on Supabase WS)
    var p2pActive = isP2pOpen();
    var isLocalBc = !!(_transport && _transport.name === 'local_broadcast_channel');
    var pingIntSec = (p2pActive || isLocalBc)
      ? ((NS.config && NS.config.COOP_PING_UI_INTERVAL_SEC) || 1.0)
      : ((NS.config && NS.config.COOP_PING_INTERVAL_SEC) || 2.5);
    _heartbeatAccum += dt;
    if (_heartbeatAccum >= pingIntSec) {
      _heartbeatAccum = 0;
      _telemetry.pingsSent += 1;
      sendFast({
        type: 'PING',
        sentAt: (typeof window !== 'undefined' && window.performance) ? window.performance.now() : Date.now(),
        profile: buildLocalProfile(),
        from: _selfClientId
      });
    }

    // 3. Layer 1 Adaptive MOVE_TICK (30Hz on WebRTC P2P fast channel; governed <= COOP_MAX_OUTBOUND_HZ on WS)
    _moveSendAccum += dt;
    var lp = NS.state.player;
    if (lp) {
      var prev = _lastSentMoveSnap;
      var dxSent = prev ? (lp.x - prev.x) : 0;
      var dzSent = prev ? (lp.z - prev.z) : 0;
      var movedDist = Math.sqrt(dxSent * dxSent + dzSent * dzSent);
      var yawDiff = prev ? Math.abs(Math.atan2(Math.sin(lp.facing - prev.yaw), Math.cos(lp.facing - prev.yaw))) : 1;
      var actSt = lp.actionState || 'IDLE';
      var isMoving = movedDist > 0.015 || actSt === 'MOVE' ||
        (NS.state.input && (Math.abs(NS.state.input.moveX) > 0.05 || Math.abs(NS.state.input.moveZ) > 0.05));
      var isActive = isMoving || yawDiff > 0.02 || (actSt !== 'IDLE');
      var activeHz = p2pActive
        ? ((NS.config && NS.config.COOP_P2P_MOVE_HZ) || 30)
        : ((NS.config && NS.config.COOP_MOVE_ACTIVE_HZ) || 10);
      if (!p2pActive && isHost() && activeHz > 8) activeHz = 8; // Host shares WS budget with STATE_SYNC (<= 14Hz steady)
      var idleHz = (NS.config && NS.config.COOP_MOVE_IDLE_HZ) || 2;
      var moveInterval = isActive ? (1 / activeHz) : (1 / idleHz);

      if (_moveSendAccum >= moveInterval) {
        var elapsed = Math.max(0.016, _moveSendAccum);
        _moveSendAccum = 0;
        var vx = prev ? (dxSent / elapsed) : 0;
        var vz = prev ? (dzSent / elapsed) : 0;
        _txMoveSeq += 1;
        var sentMv = sendFast({
          type: 'MOVE_TICK',
          seq: _txMoveSeq,
          slot: getLocalSlot(),
          x: q(lp.x),
          z: q(lp.z),
          vx: q(vx),
          vz: q(vz),
          yaw: q(lp.facing),
          f: q(lp.facing),
          moving: isMoving ? 1 : 0,
          animState: actSt,
          st: actSt,
          weaponId: lp.weaponId,
          from: _selfClientId
        }, { throttled: true, maxBudget: Math.max(6, getOutboundRateCap() - 5) });
        if (sentMv) {
          _lastSentMoveSnap = { x: lp.x, z: lp.z, yaw: lp.facing };
        }
      }
    }

    // 4. Phase 3B.3/6.2 Smooth Remote Peer Velocity-Buffered Interpolation (adaptive 60ms P2P / 90ms WS)
    var rp = NS.state.partner;
    if (isPeerHumanControlled() && rp && rp.controlMode === 'remote' && _remoteMoveTarget) {
      var leadCap = p2pActive ? 0.045 : 0.065;
      var leadSec = _remoteMoveTarget.moving ? NS.utils.clamp(_clockSec - (_remoteMoveTarget.ts || _clockSec), 0, leadCap) : 0;
      var exDx = (_remoteMoveTarget.vx || 0) * leadSec;
      var exDz = (_remoteMoveTarget.vz || 0) * leadSec;
      var exLen = Math.sqrt(exDx * exDx + exDz * exDz);
      if (exLen > 0.34) {
        exDx = (exDx / exLen) * 0.34;
        exDz = (exDz / exLen) * 0.34;
      }
      var predX = _remoteMoveTarget.x + exDx;
      var predZ = _remoteMoveTarget.z + exDz;
      if (NS.engine.combat && NS.engine.combat.resolveCircleAgainstObstacles) {
        var clampedR = NS.engine.combat.resolveCircleAgainstObstacles(predX, predZ, rp.radius || 0.55);
        predX = clampedR.x;
        predZ = clampedR.z;
      }
      var dist = NS.utils.dist2D(rp.x, rp.z, predX, predZ);
      var snapDist = (NS.config && NS.config.COOP_LERP_SNAP_DIST) || 4.5;
      if (dist >= snapDist) {
        rp.x = predX;
        rp.z = predZ;
      } else if (dist > 0.005) {
        var dampK = p2pActive ? 22 : 16;
        var posAlpha = 1 - Math.exp(-dampK * dt);
        rp.x = NS.utils.lerp(rp.x, predX, posAlpha);
        rp.z = NS.utils.lerp(rp.z, predZ, posAlpha);
      }
      var yawAlpha = 1 - Math.exp(-22 * dt);
      rp.facing = NS.utils.lerpAngle(rp.facing, _remoteMoveTarget.yaw, yawAlpha);
      rp._remoteMoving = !!(_remoteMoveTarget.moving || dist > 0.06);
      if (rp.rig) {
        rp.rig.group.position.set(rp.x, rp.y, rp.z);
        rp.rig.group.rotation.y = rp.facing;
      }
    } else if (rp && rp.controlMode === 'remote') {
      rp._remoteMoving = false;
    }

    // 5. Layer 2 HOST Authoritative STATE_SYNC (30Hz on WebRTC P2P fast channel; 6Hz compact on Supabase WS!)
    if (isHost() && isPeerHumanControlled()) {
      var syncHz = p2pActive
        ? ((NS.config && NS.config.COOP_P2P_SYNC_HZ) || 30)
        : ((NS.config && NS.config.COOP_SYNC_HZ) || 6);
      var syncInterval = 1 / syncHz;
      _syncAccum += dt;
      if (_syncAccum >= syncInterval) {
        _syncAccum = 0;
        var snap = buildQuantizedStateSnapshot(true);
        snap.type = 'STATE_SYNC';
        snap.from = _selfClientId;
        if (sendFast(snap, { throttled: true, maxBudget: Math.max(8, getOutboundRateCap() - 3) })) {
          _lastStateSyncSentSec = _clockSec;
        }
      }
    }

    // 6. Heartbeat Timeout (>6.0s on real Supabase triggers auto-reconnect) + 12s Grace -> AI Takeover
    var silenceSec = _clockSec - _peerLastSeenSec;
    var hbTimeout = (NS.config && NS.config.COOP_HEARTBEAT_TIMEOUT_SEC) || 6.0;
    if (isGuest() && coop.peerPresent && _transport && _transport.name === 'supabase_realtime' && silenceSec > hbTimeout && !coop.reconnecting && !coop.peerAiTakeover) {
      if (!NS.state.run.active) {
        triggerAutoReconnect('heartbeat_timeout');
      }
    }

    if (NS.state.run.active && coop.peerPresent && !coop.peerAiTakeover) {
      var silenceStart = (NS.config && NS.config.COOP_SILENCE_START_SEC) || 4.5;
      if (coop.peerDisconnectedSec > 0 || silenceSec > silenceStart) {
        coop.peerDisconnectedSec += dt;
        var grace = (NS.config && NS.config.COOP_DISCONNECT_GRACE_SEC) || 12.0;
        coop.graceRemainingSec = Math.max(0, grace - coop.peerDisconnectedSec);
        coop.statusBanner = '隊友連線中斷，等待重連：剩餘 ' + Math.ceil(coop.graceRemainingSec) + 's…';
        coop.statusTone = 'is-warn';
        if (coop.peerDisconnectedSec >= grace) {
          triggerAiTakeover();
        }
      }
    }

    updateWaitingBanner();
  }

  function init() {
    if (_listenersBound || typeof document === 'undefined') return;
    _listenersBound = true;

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && NS.state.coop && NS.state.coop.roomCode) {
        var st = NS.state.coop.channelStatus;
        if (!NS.state.coop.connected || st !== 'SUBSCRIBED' || (_clockSec - _peerLastSeenSec) > 3.0) {
          reconnectNow();
        } else {
          if (_transport && _transport.updatePresence) _transport.updatePresence(buildLocalProfile());
          if (isGuest()) requestFullSync({ reclaim: true });
        }
      }
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('online', function () {
        if (NS.state.coop && NS.state.coop.roomCode) {
          reconnectNow();
        }
      });
    }
  }

  function setOnUiUpdate(cb) {
    _onUiUpdateCb = cb;
  }

  function simulateChannelStatusForTest(status) {
    if (!NS.config || !NS.config.IS_LOCAL_DEV) return false;
    handleTransportStatus(status);
    return true;
  }

  function getDebugMonitorLine() {
    var coop = NS.state.coop || {};
    var rp = NS.state.partner;
    if (!coop.roomCode && !coop.connected && !coop.reconnecting) {
      return 'Net: SOLO | IDLE';
    }
    var roleTag = (coop.role ? coop.role.toUpperCase() : 'SOLO') + '(' + getLocalSlot() + ')';
    var chSt = coop.channelStatus || 'IDLE';
    var rttStr = Math.round(coop.lastRttMs || 0) + 'ms';
    var rPos = rp ? (rp.x.toFixed(1) + ',' + rp.z.toFixed(1)) : '--';
    var ctrl = rp ? (rp.controlMode || 'ai') : '-';
    return 'Net: ' + roleTag + ' | ' + chSt + ' | RTT:' + rttStr +
      ' | Tx/Rx:' + _measuredTxHz + '/' + _measuredRxHz + 'Hz' +
      ' | Peer(' + ctrl + '):(' + rPos + ') | Seq:M' + _lastRxMoveSeq + '/S' + _lastRxStateSeq;
  }

  function getEffectiveUnlockCaps() {
    var meta = NS.state.meta || {};
    var coop = NS.state.coop || {};
    var myCh = Math.max(1, Math.min(3, (meta.unlockedChapter | 0) || 1));
    var myDiff = Math.max(1, Math.min(3, (meta.unlockedDifficulty | 0) || 1));
    var myName = getLocalHandle();
    var duoLive = !!(coop.connected && coop.peerPresent);
    if (!duoLive) {
      return {
        maxChapter: myCh,
        maxDifficulty: myDiff,
        isCoopIntersection: false,
        selfChapter: myCh,
        selfDifficulty: myDiff,
        peerChapter: myCh,
        peerDifficulty: myDiff,
        selfName: myName,
        peerName: '',
        chapterBlockerName: '',
        diffBlockerName: ''
      };
    }
    var peerCh = Math.max(1, Math.min(3, (coop.peerUnlockedChapter | 0) || 1));
    var peerDiff = Math.max(1, Math.min(3, (coop.peerUnlockedDifficulty | 0) || 1));
    var peerName = coop.peerHandle || '隊友';
    return {
      maxChapter: Math.min(myCh, peerCh),
      maxDifficulty: Math.min(myDiff, peerDiff),
      isCoopIntersection: true,
      selfChapter: myCh,
      selfDifficulty: myDiff,
      peerChapter: peerCh,
      peerDifficulty: peerDiff,
      selfName: myName,
      peerName: peerName,
      chapterBlockerName: peerCh < myCh ? peerName : (myCh < peerCh ? myName : peerName),
      diffBlockerName: peerDiff < myDiff ? peerName : (myDiff < peerDiff ? myName : peerName)
    };
  }

  function checkUnlockAllowed(chapterNum, diffLevel, opts) {
    var o = opts || {};
    var dN = Math.max(1, Math.min(3, (diffLevel | 0) || 1));
    var allowDebugBypass = !!(o.allowDebugBypass && NS.config && NS.config.IS_LOCAL_DEV && NS.config.flags && NS.config.flags.debug);
    if (allowDebugBypass) {
      return { ok: true, reason: '', caps: getEffectiveUnlockCaps() };
    }
    var caps = getEffectiveUnlockCaps();
    // Phase 5.2 Continuous 3-Chapter Expedition: no lobby chapter lock; strictly enforce difficulty intersection Math.min(hostMax, guestMax)!
    if (dN > caps.maxDifficulty) {
      var whoDiff = caps.isCoopIntersection
        ? (caps.peerDifficulty < dN ? caps.peerName : caps.selfName)
        : caps.selfName;
      return {
        ok: false,
        code: 'DIFFICULTY_LOCKED',
        blocker: whoDiff,
        reason: '尚待 ' + whoDiff + ' 通關前置難度',
        caps: caps
      };
    }
    return { ok: true, reason: '', caps: caps };
  }

  function getTelemetry() {
    return Object.assign({}, _telemetry, {
      pendingReliableCount: Object.keys(_pendingReliable).length,
      lastRxMoveSeq: _lastRxMoveSeq,
      lastRxStateSeq: _lastRxStateSeq,
      lastRxActionSeq: _lastRxActionSeq,
      txMoveSeq: _txMoveSeq,
      txStateSeq: _txStateSeq,
      txHz: _measuredTxHz,
      rxHz: _measuredRxHz,
      clientId: _selfClientId
    });
  }

  NS.engine.net = {
    init: init,
    step: step,
    q: q,
    dq: dq,
    isValidRoomCode: isValidRoomCode,
    normalizeRoomCode: normalizeRoomCode,
    generateRoomCode: generateRoomCode,
    buildInviteUrl: buildInviteUrl,
    isCoopActive: isCoopActive,
    isHost: isHost,
    isGuest: isGuest,
    isPeerHumanControlled: isPeerHumanControlled,
    getLocalSlot: getLocalSlot,
    getRemoteSlot: getRemoteSlot,
    ensureActorSlotsAndModes: ensureActorSlotsAndModes,
    onRoomTransition: onRoomTransition,
    syncRemoteMoveTarget: syncRemoteMoveTarget,
    getSavedRoomSession: getSavedRoomSession,
    createRoom: createRoom,
    joinRoom: joinRoom,
    leaveRoom: leaveRoom,
    reconnectNow: reconnectNow,
    requestFullSync: requestFullSync,
    reclaimPeerFromAi: reclaimPeerFromAi,
    syncLocalProfile: syncLocalProfile,
    sendPlayerAction: sendPlayerAction,
    sendReadyState: sendReadyState,
    broadcastRunStart: broadcastRunStart,
    sendSwapRoleRequest: sendSwapRoleRequest,
    respondSwapRole: respondSwapRole,
    notifyUiChanged: notifyUiChanged,
    broadcastStageEnter: broadcastStageEnter,
    broadcastRouteMapOpen: broadcastRouteMapOpen,
    sendRouteMapVote: sendRouteMapVote,
    broadcastRouteMapCommit: broadcastRouteMapCommit,
    sendChapterSummaryReady: sendChapterSummaryReady,
    broadcastChapterAdvance: broadcastChapterAdvance,
    sendChapterAdvanceRequest: sendChapterAdvanceRequest,
    sendAltarOpen: sendAltarOpen,
    sendAltarVote: sendAltarVote,
    broadcastAltarCommit: broadcastAltarCommit,
    sendSelfNonCombatSync: sendSelfNonCombatSync,
    flushHitBatchNow: flushHitBatchNow,
    broadcastHitResult: broadcastHitResult,
    broadcastKillEvent: broadcastKillEvent,
    broadcastEnemyTelegraph: broadcastEnemyTelegraph,
    broadcastReviveComplete: broadcastReviveComplete,
    broadcastRunSummary: broadcastRunSummary,
    broadcastFullSync: broadcastFullSync,
    pushStateSyncNow: pushStateSyncNow,
    buildQuantizedStateSnapshot: buildQuantizedStateSnapshot,
    createMockWeakNetRelay: createMockWeakNetRelay,
    createBroadcastChannelTransport: createBroadcastChannelTransport,
    resolveTransportKind: resolveTransportKind,
    simulateChannelStatusForTest: simulateChannelStatusForTest,
    getOutboundRateMetrics: getOutboundRateMetrics,
    resetOutboundRateForTest: resetOutboundRateForTest,
    getPingMetrics: getPingMetrics,
    isP2pOpen: isP2pOpen,
    runWebRtcLoopbackSelfTest: runWebRtcLoopbackSelfTest,
    getDebugMonitorLine: getDebugMonitorLine,
    getEffectiveUnlockCaps: getEffectiveUnlockCaps,
    checkUnlockAllowed: checkUnlockAllowed,
    setOnUiUpdate: setOnUiUpdate,
    getTelemetry: getTelemetry
  };
})();
