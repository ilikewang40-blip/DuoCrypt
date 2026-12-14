(function () {
  'use strict';

  var NS = window.__DUOCRYPT__ = window.__DUOCRYPT__ || {};

  NS.VERSION = '0.6.2';

  // Strict local-only dev guard: public domains (e.g. Vercel) ALWAYS lock out ?debug=1 & scene jump tools!
  function detectLocalDev() {
    try {
      var loc = window.location || {};
      if (loc.protocol === 'file:') return true;
      var host = String(loc.hostname || '').toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    } catch (_e) {
      return false;
    }
  }

  var IS_LOCAL_DEV = detectLocalDev();

  function parseQueryFlags() {
    var params;
    try {
      params = new URLSearchParams(window.location.search || '');
    } catch (_e) {
      params = null;
    }
    var debug = IS_LOCAL_DEV && !!(params && params.get('debug') === '1');
    var smoketest = IS_LOCAL_DEV && !!(params && params.get('smoketest') === '1');
    var layoutaudit = IS_LOCAL_DEV && !!(params && params.get('layoutaudit') === '1');
    var captureScene = IS_LOCAL_DEV && params ? (params.get('capture') || '').trim() : '';
    var roomCodeRaw = params ? (params.get('room') || '').trim().toUpperCase() : '';
    var roomCode = /^[A-Z2-9]{4}$/.test(roomCodeRaw) ? roomCodeRaw : '';
    var coopMock = IS_LOCAL_DEV && params ? (params.get('coopmock') || '').trim().toLowerCase() : '';
    return {
      debug: debug,
      smoketest: smoketest,
      layoutaudit: layoutaudit,
      captureScene: captureScene,
      roomCode: roomCode,
      coopMock: coopMock
    };
  }

  NS.config = {
    VERSION: NS.VERSION,
    IS_LOCAL_DEV: IS_LOCAL_DEV,
    FIXED_DT: 1 / 60,
    MAX_DT: 0.05,
    HITSTOP_SEC: 0.04,
    CHARGE_HOLD_SEC: 0.25,
    CHARGE_MOVE_SCALE: 0.2,
    POISE_STUN_SEC: 3.0,
    POISE_VULN_MULT: 1.50,
    POISE_ARMOR_DR: 0.35,
    POTION_MAX_CHARGES: 2,
    POTION_CHARGE_THRESHOLD: 100,
    POTION_HEAL_RATIO: 0.35,
    DODGE_DURATION: 0.28,
    DODGE_INVULN_SEC: 0.24,
    DODGE_COOLDOWN: 0.85,
    DODGE_SPEED: 14.5,
    MOVE_SPEED_BASE: 6.2,
    TURN_SMOOTH_SEC: 0.095,
    ARENA_RADIUS: 11.2,
    DUNGEON_ARENA_RADIUS: 12.6,
    MAX_PIXEL_RATIO: 2,
    ULTRA_MAX_PIXEL_RATIO: 2.5,
    MOBILE_MAX_PIXEL_RATIO: 2,
    STD_MAX_PIXEL_RATIO: 1.25,
    MAX_ROOM_POINT_LIGHTS: 3,
    FPS_STORAGE_KEY: 'duocrypt_fps_mode_v1',
    QUALITY_STORAGE_KEY: 'duocrypt_gfx_quality_v1',
    AUDIO_STORAGE_KEY: 'duocrypt_audio_pref_v1',
    DEFAULT_GRAPHICS_QUALITY: 'high',
    BGM_TRACKS: {
      lobby: 'audio/bgm_lobby.mp3',
      ch1_stage: 'audio/bgm_ch1_stage.mp3',
      ch1_boss: 'audio/bgm_ch1_boss.mp3',
      ch2_stage: 'audio/bgm_ch2_stage.mp3',
      ch2_boss: 'audio/bgm_ch2_boss.mp3',
      ch3_stage: 'audio/bgm_ch3_stage.mp3',
      ch3_boss: 'audio/bgm_ch3_boss.mp3',
      shop: 'audio/bgm_shop.mp3',
      camp: 'audio/bgm_camp.mp3'
    },
    BGM_CROSSFADE_SEC: 1.2,
    BGM_LOOP_OVERLAP_SEC: 1.5,
    BGM_SOFT_FADE_SEC: 0.6,
    BGM_SOFT_GAIN: 0.55,
    BGM_SOFT_LOWPASS_HZ: 1150,
    BGM_NORMAL_LOWPASS_HZ: 20000,
    BGM_LRU_MAX_TRACKS: 2,
    BGM_LRU_MAX_TRACKS_DESKTOP: 2,
    BGM_LRU_MAX_TRACKS_MOBILE: 1,
    BGM_TRIM_THRESHOLD: 0.004,
    DEFAULT_BGM_VOLUME: 0.65,
    DEFAULT_SFX_VOLUME: 0.85,
    THREE_CDN_URL: 'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js',
    THREE_FALLBACK_URL: 'vendor/three.min.js',

    // Phase 2 & 2.5 Combat Balance Constants
    SOLO_HP_COMPENSATION: 0.85,
    DOWNED_BLEED_SEC: 20.0,
    DOWNED_CRAWL_SCALE: 0.24,
    REVIVE_HOLD_SEC: 2.5,
    REVIVE_RANGE: 2.3,
    RELIC_MAX_SLOTS: 6,
    REROLL_BASE_COST: 35,
    REROLL_STEP_COST: 20,
    PROMOTION_LEVEL: 4,
    AWAKEN_LV10: 10,
    AWAKEN_LV16: 16,

    // Phase 2.7 Reload, Crossbow Throw, Magic Bow & High-Pressure Swarm Constants
    IDLE_RELOAD_SEC: 1.5,
    CHARGE_AMMO_COST: 3,
    CROSSBOW_TURRET_MAX_THROW: 5.0,
    CROSSBOW_TURRET_TAP_THROW: 1.2,
    MAGICBOW_DEFAULT_DIST: 5.5,
    MAGICBOW_MIN_DIST: 2.5,
    MAGICBOW_MAX_DIST: 10.5,
    ENEMY_SEPARATION_PUSH: 5.2,
    XP_BASE_LEVEL: 165,
    XP_STEP_LEVEL: 50,
    LEVEL_UP_ATK_PCT: 0.03,
    LEVEL_UP_HP_PCT: 0.05,

    // Phase 3B / 3B.1 / 3B.2 / 6.1 Real-Time Co-op Hardening Constants
    COOP_HP_MULT: 1.15,
    COOP_MOVE_ACTIVE_HZ: 10,
    COOP_MOVE_IDLE_HZ: 2,
    COOP_SYNC_HZ: 6,
    COOP_P2P_MOVE_HZ: 30,
    COOP_P2P_SYNC_HZ: 30,
    COOP_WS_SYNC_HZ: 10,
    COOP_MAX_OUTBOUND_HZ: 15,
    COOP_HIT_BATCH_MS: 70,
    COOP_PING_INTERVAL_SEC: 2.5,
    COOP_PING_UI_INTERVAL_SEC: 1.0,
    COOP_INTERP_BUFFER_P2P_MS: 60,
    COOP_INTERP_BUFFER_WS_MS: 90,
    WEBRTC_ICE_SERVERS: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ],
    COOP_ACK_RETRY_MS: 400,
    COOP_ACK_MAX_RETRIES: 5,
    COOP_HEARTBEAT_TIMEOUT_SEC: 6.0,
    COOP_SILENCE_START_SEC: 4.5,
    COOP_DISCONNECT_GRACE_SEC: 12.0,
    COOP_RECONNECT_MAX_ATTEMPTS: 3,
    COOP_LERP_SNAP_DIST: 4.5,
    COOP_LERP_SOFT_DIST: 0.6,
    COOP_ACTION_MAX_SNAP_DIST: 7.5,
    DEFAULT_DISPLAY_NAME: '無名旅人',
    DISPLAY_NAME_MAX_LEN: 12,
    DRAFT_LOCK_MS: 800,
    INTERACT_SHOP_RANGE: 2.8,
    INTERACT_CAMP_RANGE: 2.8,
    INTERACT_EVENT_RANGE: 3.0,

    // Phase 3A Supabase public REST RPC config & Local-First save settings
    SUPABASE_URL: 'https://ucqczlxpuxcwazsfwghj.supabase.co',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVjcWN6bHhwdXhjd2F6c2Z3Z2hqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIyNTM0NTQsImV4cCI6MjEwNzgyOTQ1NH0.yH4NydV9wbjzGw_rGUFrSeGODJlUvBckUmiZFvJynU0',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable__XTchO2omp2TcKXAR4gAFA_XFcPLGA5',
    SAVE_STORAGE_KEY: 'duocrypt_meta_save_v1',
    SAVE_BACKUP_KEY: 'duocrypt_save_backup',
    CLOUD_CRED_STORAGE_KEY: 'duocrypt_cloud_cred_v1',
    SAVE_VERSION: 2,
    LIVE_SAVE_EPOCH: 1,
    CLOUD_SYNC_COOLDOWN_MS: 5000,
    CLOUD_AUTO_UPLOAD_DEBOUNCE_MS: 1200,

    // Phase 5.1 Mobile Auto-Aim, Manual Charge Deadzone, Magnetism & Release Snapback Guard
    AIM_MANUAL_DEADZONE_PX: 18,
    AUTO_AIM_RANGE_MELEE: 7.5,
    AUTO_AIM_RANGE_RANGED: 15.5,
    AUTO_AIM_HYSTERESIS_BONUS: 0.15,
    MANUAL_AIM_MAGNETISM_DEG: 10,
    AIM_RELEASE_BUFFER_MS: 60,

    flags: parseQueryFlags()
  };

  NS.utils = NS.utils || {};

  // Data registries (Phase 3A data-meta.js)
  NS.data = NS.data || {};
  NS.data.weapons = NS.data.weapons || {};
  NS.data.weaponList = NS.data.weaponList || [];
  NS.data.appearance = NS.data.appearance || null;
  NS.data.cards = NS.data.cards || null;
  NS.data.chapters = NS.data.chapters || null;
  NS.data.meta = NS.data.meta || null; // Phase 3A: data-meta.js

  // Engine registries
  NS.engine = NS.engine || {};
  NS.engine.rig = NS.engine.rig || null;
  NS.engine.createCharacterRig = NS.engine.createCharacterRig || null;
  NS.engine.audio = NS.engine.audio || null;
  NS.engine.combat = NS.engine.combat || null;
  NS.engine.ai = NS.engine.ai || null;
  NS.engine.camera = NS.engine.camera || null;
  NS.engine.ui = NS.engine.ui || null;
  NS.engine.boot = NS.engine.boot || null;
  NS.engine.save = NS.engine.save || null;       // Phase 3A: engine-save.js
  NS.engine.storage = NS.engine.storage || null; // Alias for engine-save.js
  NS.engine.net = NS.engine.net || null;         // Phase 3B: engine-net.js

  function createDefaultMetaSave() {
    return {
      saveVersion: 2,
      saveEpoch: (NS.config && NS.config.LIVE_SAVE_EPOCH) || 1,
      saveRevision: 0,
      updatedAt: null,
      hasPlayed: false,
      playerHandle: '',
      displayName: '無名旅人',
      cloudUpdatedAt: null,
      currencies: { crystal: 0, melee_seal: 0, ranged_glyph: 0 },
      unlockedChapter: 1,
      unlockedDifficulty: 1,
      clearedChapters: { diff_1: [], diff_2: [], diff_3: [] },
      weaponClears: {
        melee_shield: { diff_1: [], diff_2: [], diff_3: [] },
        melee_greatsword: { diff_1: [], diff_2: [], diff_3: [] },
        melee_dualblade: { diff_1: [], diff_2: [], diff_3: [] },
        ranged_longbow: { diff_1: [], diff_2: [], diff_3: [] },
        ranged_crossbow: { diff_1: [], diff_2: [], diff_3: [] },
        ranged_magicbow: { diff_1: [], diff_2: [], diff_3: [] }
      },
      talents: {
        // Common Tree (crystal)
        com_t1_hp: 0,
        com_t1_potion: 0,
        com_t1_gold: 0,
        com_t1_revive: 0,
        com_t2_reroll: 0,
        com_t2_discount: 0,
        com_t2_rarity: 0,
        com_t3_oath: 0,
        com_t3_resonance: 0,
        // Melee Tree (melee_seal)
        mel_t1_atk: 0,
        mel_t1_dr: 0,
        mel_t1_swift: 0,
        mel_t2_shield: 0,
        mel_t2_greatsword: 0,
        mel_t2_dualblade: 0,
        mel_t3_sh_thorns: 0,
        mel_t3_sh_aegis: 0,
        mel_t3_gs_shatter: 0,
        mel_t3_gs_inferno: 0,
        mel_t3_db_vamp: 0,
        mel_t3_db_shadow: 0,
        // Ranged Tree (ranged_glyph)
        rng_t1_atk: 0,
        rng_t1_agile: 0,
        rng_t1_cycle: 0,
        rng_t2_longbow: 0,
        rng_t2_crossbow: 0,
        rng_t2_magicbow: 0,
        rng_t3_lb_sniper: 0,
        rng_t3_lb_starfall: 0,
        rng_t3_cb_turret: 0,
        rng_t3_cb_barrage: 0,
        rng_t3_mb_vortex: 0,
        rng_t3_mb_storm: 0
      },
      activeKeystones: {
        common_t3: 'com_t3_oath',
        melee_t2: 'mel_t2_shield',
        melee_t3: {
          melee_shield: 'mel_t3_sh_thorns',
          melee_greatsword: 'mel_t3_gs_shatter',
          melee_dualblade: 'mel_t3_db_vamp'
        },
        ranged_t2: 'rng_t2_longbow',
        ranged_t3: {
          ranged_longbow: 'rng_t3_lb_sniper',
          ranged_crossbow: 'rng_t3_cb_turret',
          ranged_magicbow: 'rng_t3_mb_vortex'
        }
      },
      achievements: [],
      stats: {
        totalRuns: 0,
        totalClears: 0,
        totalKills: 0,
        totalPoiseBreaks: 0,
        meleeClears: 0,
        rangedClears: 0,
        bestNoHitRooms: 0,
        maxLevelReached: 1,
        maxRelicsHeld: 0,
        highestDiffCleared: 0
      },
      equippedSkin: 'skin_default',
      weaponAuraUnlocked: false,
      weaponAuraEnabled: false,
      settings: {
        volume: 72,
        muted: false
      },
      cosmetics: {
        gender: 'male',
        hairColor: '#3b2f2f',
        outfitColor: '#2d5a88',
        unlockedSkins: ['skin_default'],
        equippedSkin: 'skin_default',
        equippedByBranch: {
          melee_shield: 'skin_default',
          melee_greatsword: 'skin_default',
          melee_dualblade: 'skin_default',
          ranged_longbow: 'skin_default',
          ranged_crossbow: 'skin_default',
          ranged_magicbow: 'skin_default'
        }
      }
    };
  }

  function createEmptyRunState() {
    return {
      active: false,
      mode: 'solo',
      difficulty: 1,
      chapterId: 'ch1_mist',
      chapterIndex: 0,
      matchSeed: 1337,
      routeThemeKey: 'mist_parchment',
      routeMapHash: '',
      currentLayer: 1,
      totalLayers: 9,
      mapNodes: [],
      currentNodeId: null,
      visitedNodeIds: [],
      currentSceneVariant: 'lobby_campfire',
      currentSceneName: '契印營火營地',
      clearedNodeIds: [],
      countedRoomsCleared: 0,
      totalCountedTarget: 5,
      elitesCleared: 0,
      chaptersClearedInRun: [],
      bossesDefeatedInRun: 0,
      totalRoomsClearedInRun: 0,
      totalElitesClearedInRun: 0,
      currentRoomIsElite: false,
      sharedXp: 0,
      sharedLevel: 1,
      nextLevelXp: NS.config.XP_BASE_LEVEL,
      pendingClassChange: false,
      classChangeDone: false,
      pendingUpgradeDrafts: 0,
      pendingStageDraft: false,
      pendingEliteRelicDraft: false,
      pendingBossRelicDraft: false,
      pendingRelicDrop: null,
      pendingChapterAdvance: null,
      chapterSummary: null,
      chapterSummaryReady: { P1: false, P2: false },
      chapterSummaryReadyFor: null,
      chapterTransitionTimer: 0,
      chapterTransitionTitle: '',
      chapterTransitionSub: '',
      routeMapOpen: false,
      routeMapMode: 'select',
      routeVotes: { P1: null, P2: null },
      routeConsensusTimer: 0,
      routeConsensusNodeId: null,
      routeSelectedNodeId: null,
      activeDraft: null,
      rewardQueueTotal: 0,
      rewardQueueIndex: 0,
      currentWave: 0,
      totalWaves: 0,
      waveQueue: [],
      portalOpen: false,
      portalPos: { x: 0, z: -10.2 },
      ambushActive: false,
      shopStock: [],
      activeEvent: null,
      eventResolved: false,
      altarVotes: { P1: -1, P2: -1 },
      altarConsensusTimer: 0,
      altarConsensusChoice: -1,
      deadEnemyIds: {},
      campResolved: false,
      roomInteractTarget: null,
      activeInteractPrompt: null,
      bossCleared: false,
      summary: null,
      roomDamageTaken: false,
      noHitRoomsCleared: 0,
      killsThisRun: 0,
      newAchievements: [],
      coopLoot: { player: null, partner: null },
      readyFlags: { player: false, partner: true },
      earnedCurrencies: { crystal: 0, melee_seal: 0, ranged_glyph: 0 },
      deathDefyUsed: false,
      resonanceTimer: 0,
      stage1HintShown: false
    };
  }

  NS.createDefaultMetaSave = createDefaultMetaSave;
  NS.createFreshSave = createDefaultMetaSave;
  NS.createEmptyRunState = createEmptyRunState;

  NS.state = {
    mode: 'lobby',
    paused: false,
    uiPaused: false,
    tick: 0,
    elapsedSec: 0,
    matchSeed: 20261201,
    prngStep: 0,
    meta: createDefaultMetaSave(),
    run: createEmptyRunState(),
    lobbySelection: {
      chapterId: 'ch1_mist',
      difficulty: 1
    },
    input: {
      moveX: 0,
      moveZ: 0,
      aimX: 0,
      aimZ: 1,
      aimDist: 5.5,
      aimDragged: false,
      aimMode: 'AUTO',
      aimLockedTargetId: null,
      aimCancelByDodge: false,
      isAiming: false,
      attackHeld: false,
      attackHoldSec: 0,
      skillAimActive: false,
      skillAimSlot: 0,
      skillAimX: 0,
      skillAimZ: 1,
      skillAimDist: 1.2,
      skillAimDragged: false,
      activeDevice: 'keyboard',
      pointerAimWorld: null
    },
    player: null,
    partner: null,
    enemies: [],
    projectiles: [],
    summons: [],
    vfx: [],
    hazards: [],
    lavaVents: [],
    obstacles: [],
    telegraphs: [],
    groundRelics: [],
    coopEvent: {
      active: false,
      type: null,
      timer: 0,
      payload: null
    },
    coop: {
      connected: false,
      role: 'solo', // 'solo' | 'host' | 'guest'
      localSlot: 'P1', // 'P1' (initial host) | 'P2' (initial guest)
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
      hostMigrated: false
    },
    renderer: {
      scene: null,
      camera: null,
      webgl: null,
      container: null,
      contextLost: false,
      width: 1280,
      height: 720
    },
    perf: {
      targetFps: 60,
      graphicsQuality: 'high',
      anisotropy: 1,
      maxAnisotropy: 1,
      shadowMapSize: 1024,
      isMobileDevice: false,
      pixelRatio: 1,
      renderedFrames: 0,
      simSteps: 0
    },
    debug: {
      enabled: NS.config.flags.debug,
      fps: 60,
      targetFps: 60,
      graphicsQuality: 'high',
      frameMs: 16.67,
      drawCalls: 0,
      showColliders: false,
      godMode: false
    }
  };
})();
