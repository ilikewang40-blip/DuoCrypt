(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.data || !NS.utils) {
    throw new Error('config.js and prng-utils.js must load before data-chapters.js');
  }

  var DIFFICULTIES = {
    diff_1: { id: 'diff_1', level: 1, name: '難度 I：探索', hpMult: 1.0, dmgMult: 1.0, metaMult: 1.0, coopEventsEnabled: false },
    diff_2: { id: 'diff_2', level: 2, name: '難度 II：菁英', hpMult: 1.5, dmgMult: 1.3, metaMult: 1.75, coopEventsEnabled: true, softCoop: true },
    diff_3: { id: 'diff_3', level: 3, name: '難度 III：夢魘', hpMult: 2.2, dmgMult: 1.7, metaMult: 2.8, coopEventsEnabled: true, hardCoop: true }
  };

  // Phase 3C 經濟結算基準（各幣獨立計算：crystal 與對應職業幣）
  var ECONOMY_BASELINES = {
    ch1_mist: { wipeMin: 18, wipeMax: 28, clearBase: 50, clearMin: 45, clearMax: 55, firstClearBonus: 25 },
    ch2_forge: { wipeMin: 36, wipeMax: 52, clearBase: 95, clearMin: 85, clearMax: 105, firstClearBonus: 35 },
    ch3_void: { wipeMin: 58, wipeMax: 82, clearBase: 150, clearMin: 135, clearMax: 165, firstClearBonus: 45 }
  };

  // Phase 3C 中後段陡升跨章連續難度成長曲線（第 1-2 房合理暖身，第 3 房起血量／攻擊／韌性／節奏陡升）
  var CHAPTER_SCALING_CURVES = [
    {
      hpSteps: [1.00, 1.16, 1.40, 1.68, 1.98, 2.30],
      atkSteps: [1.00, 1.06, 1.18, 1.32, 1.46, 1.60],
      poiseSteps: [1.00, 1.05, 1.18, 1.32, 1.46, 1.60],
      extraHpStep: 0.30,
      extraAtkStep: 0.14
    },
    {
      hpSteps: [2.55, 2.82, 3.12, 3.44, 3.76, 4.08],
      atkSteps: [1.72, 1.84, 1.96, 2.08, 2.20, 2.32],
      poiseSteps: [1.70, 1.80, 1.92, 2.04, 2.16, 2.28],
      extraHpStep: 0.32,
      extraAtkStep: 0.14
    },
    {
      hpSteps: [4.35, 4.68, 5.02, 5.38, 5.74, 6.10],
      atkSteps: [2.44, 2.58, 2.72, 2.86, 3.00, 3.15],
      poiseSteps: [2.40, 2.52, 2.66, 2.80, 2.94, 3.10],
      extraHpStep: 0.36,
      extraAtkStep: 0.16
    }
  ];

  function getRoomScaling(chapterIndex, roomStep, difficulty) {
    var chIdx = NS.utils.clamp(chapterIndex | 0, 0, CHAPTER_SCALING_CURVES.length - 1);
    var step = Math.max(0, roomStep | 0);
    var curve = CHAPTER_SCALING_CURVES[chIdx];
    var diffKey = typeof difficulty === 'string' ? difficulty : ('diff_' + (difficulty || 1));
    var diffDef = DIFFICULTIES[diffKey] || DIFFICULTIES.diff_1;

    var lastIdx = curve.hpSteps.length - 1;
    var rawHp = step <= lastIdx ? curve.hpSteps[step] : (curve.hpSteps[lastIdx] + (step - lastIdx) * curve.extraHpStep);
    var rawAtk = step <= lastIdx ? curve.atkSteps[step] : (curve.atkSteps[lastIdx] + (step - lastIdx) * curve.extraAtkStep);
    var rawPoise = step <= lastIdx ? curve.poiseSteps[step] : (curve.poiseSteps[lastIdx] + (step - lastIdx) * 0.14);
    var cdMult = step >= 3 ? 0.84 : (step >= 2 ? 0.91 : 1.0);
    return {
      chapterIndex: chIdx,
      roomStep: step,
      difficulty: diffDef.level,
      rawHpMult: Number(rawHp.toFixed(4)),
      rawAtkMult: Number(rawAtk.toFixed(4)),
      rawPoiseMult: Number(rawPoise.toFixed(4)),
      hpMult: Number((rawHp * diffDef.hpMult).toFixed(4)),
      atkMult: Number((rawAtk * diffDef.dmgMult).toFixed(4)),
      poiseMult: Number((rawPoise * (1 + (diffDef.level - 1) * 0.25)).toFixed(4)),
      cdMult: cdMult,
      elitePoiseArmor: step >= 3 // Room 4+ (0-indexed step >= 3) Elites gain 35% DR Poise Armor
    };
  }

  // 第 3 關（roomStep >= 2）起提高菁英怪與遠程／自爆怪混編比例
  function getEscalatedWave(baseWave, roomStep, isFirstWaveOfRoom) {
    var wave = Array.isArray(baseWave) ? baseWave.slice() : [];
    var step = Math.max(0, roomStep | 0);
    if (step < 2 || wave.length === 0) return wave;

    // Replace 1-2 basic mobs with elite/bomber/ranged as rooms deepen (Ch1 & Ch2)
    var upgraded = 0;
    for (var i = 0; i < wave.length; i++) {
      if (wave[i] === 'mist_stalker') {
        if (isFirstWaveOfRoom && upgraded === 0 && step >= 2) {
          wave[i] = 'moss_warden';
          upgraded += 1;
        } else if (upgraded === 1 && step >= 2) {
          wave[i] = 'blight_bomber';
          upgraded += 1;
        } else if (upgraded === 2 && step >= 3) {
          wave[i] = 'spore_archer';
          upgraded += 1;
          break;
        }
      } else if (wave[i] === 'iron_bulwark') {
        if (isFirstWaveOfRoom && upgraded === 0 && step >= 2) {
          wave[i] = 'furnace_overseer';
          upgraded += 1;
        } else if (upgraded === 1 && step >= 2) {
          wave[i] = 'magma_bomber';
          upgraded += 1;
        } else if (upgraded === 2 && step >= 3) {
          wave[i] = 'obsidian_mortar';
          upgraded += 1;
          break;
        }
      }
    }
    return wave;
  }

  var COOP_EVENTS = {
    COOP_CRYSTAL_CAGE: { id: 'COOP_CRYSTAL_CAGE', minDiff: 2, kind: 'soft', name: '水晶禁錮', duration: 8.0 },
    COOP_SHIELD_BREAK: { id: 'COOP_SHIELD_BREAK', minDiff: 2, kind: 'soft', name: '絕對壁壘破核', duration: 9.0 },
    COOP_SOAK_CIRCLE: { id: 'COOP_SOAK_CIRCLE', minDiff: 3, kind: 'hard', name: '雙契分攤法陣', duration: 4.5 },
    COOP_POLARITY_TETHER: { id: 'COOP_POLARITY_TETHER', minDiff: 3, kind: 'hard', name: '極性光束連結', duration: 6.0 }
  };

  var ENEMIES = {
    mist_stalker: {
      id: 'mist_stalker',
      name: '迷霧潛行者',
      archetype: 'melee',
      isElite: false,
      isBoss: false,
      maxHp: 220,
      maxPoise: 0,
      speed: 3.9,
      radius: 0.58,
      attackRange: 2.2,
      attackCd: 1.15,
      windupSec: 0.45,
      dmg: 20,
      xp: 9,
      gold: 5,
      potionCharge: 8,
      color: 0x3b7a57
    },
    spore_archer: {
      id: 'spore_archer',
      name: '孢子射手',
      archetype: 'ranged',
      isElite: false,
      isBoss: false,
      maxHp: 175,
      maxPoise: 0,
      speed: 3.0,
      radius: 0.52,
      attackRange: 10.0,
      preferredDist: 7.4,
      attackCd: 1.55,
      windupSec: 0.48,
      dmg: 18,
      projSpeed: 13.5,
      xp: 10,
      gold: 6,
      potionCharge: 9,
      color: 0x84cc16
    },
    blight_bomber: {
      id: 'blight_bomber',
      name: '腐毒自爆菇',
      archetype: 'bomber',
      isElite: false,
      isBoss: false,
      maxHp: 150,
      maxPoise: 0,
      speed: 4.65,
      radius: 0.50,
      attackRange: 2.4,
      windupSec: 0.78,
      blastRadius: 3.2,
      dmg: 36,
      xp: 11,
      gold: 6,
      potionCharge: 10,
      color: 0xeab308
    },
    moss_warden: {
      id: 'moss_warden',
      name: '苔石重衛（菁英）',
      archetype: 'elite',
      isElite: true,
      isBoss: false,
      maxHp: 640,
      maxPoise: 160,
      speed: 2.85,
      radius: 0.92,
      attackRange: 3.1,
      attackCd: 1.55,
      windupSec: 0.68,
      slamRadius: 3.5,
      dmg: 32,
      xp: 38,
      gold: 24,
      potionCharge: 28,
      color: 0x10b981
    },
    boss_ancient_treant: {
      id: 'boss_ancient_treant',
      name: '遠古樹靈守衛',
      archetype: 'boss',
      isElite: true,
      isBoss: true,
      hasPoiseArmor: true,
      poiseArmorDR: 0.35,
      poiseBreakVulnMult: 1.50,
      maxHp: 2200,
      maxPoise: 280,
      speed: 2.95,
      radius: 1.45,
      attackCd: 1.70,
      dmg: 36,
      xp: 150,
      gold: 110,
      potionCharge: 100,
      bossRelicId: 'boss_mist_heart',
      color: 0x22c55e,
      channelTriggerHpPct: 0.55,
      channelDurationSec: 4.0,
      channelInterruptPoise: 140,
      channelCooldownSec: 22.0,
      channelFailDmg: 68,
      channelInterruptStunSec: 4.5,
      totemFirstDelaySec: 8.5,
      totemCooldownSec: 16.0,
      totemMaxActive: 2,
      patterns: [
        { id: 'treant_cleave', name: '古樹橫掃', type: 'cone', windup: 0.78, range: 5.4, arc: 2.1, dmg: 38 },
        { id: 'treant_charge', name: '根鬚衝鋒', type: 'line', windup: 0.85, length: 11.5, width: 2.6, speed: 16.0, dmg: 44 },
        { id: 'treant_vines', name: '藤蔓召喚', type: 'circle_summon', windup: 0.95, radius: 3.2, count: 3, dmg: 30, summonId: 'mist_stalker', summonCount: 2 }
      ]
    },
    sapling_totem: {
      id: 'sapling_totem',
      name: '再生樹苗圖騰',
      archetype: 'totem',
      isElite: false,
      isBoss: false,
      isTotem: true,
      maxHp: 190,
      maxPoise: 0,
      speed: 0,
      radius: 0.62,
      attackRange: 0,
      attackCd: 99,
      windupSec: 0,
      dmg: 0,
      xp: 12,
      gold: 8,
      potionCharge: 12,
      healBossPctPerSec: 0.024,
      bossDrBonus: 0.25,
      color: 0x34d399
    },
    // ==================== PHASE 4A: CHAPTER 2 MOLTEN FORGE ENEMIES + 2-PHASE BOSS ====================
    magma_bomber: {
      id: 'magma_bomber',
      name: '熔岩自爆靈',
      archetype: 'bomber',
      isElite: false,
      isBoss: false,
      maxHp: 95,
      maxPoise: 55,
      speed: 4.85,
      radius: 0.52,
      attackRange: 2.5,
      windupSec: 1.30,
      blastRadius: 3.6,
      interruptibleByPoise: true,
      dmg: 28,
      xp: 12,
      gold: 7,
      potionCharge: 11,
      color: 0xf97316
    },
    iron_bulwark: {
      id: 'iron_bulwark',
      name: '重甲鍛鐵衛兵',
      archetype: 'bulwark',
      isElite: false,
      isBoss: false,
      maxHp: 185,
      maxPoise: 115,
      speed: 2.65,
      radius: 0.72,
      attackRange: 2.75,
      attackCd: 1.55,
      windupSec: 0.60,
      frontalBlockArcDeg: 120,
      frontalBlockDR: 0.65,
      dmg: 20,
      xp: 14,
      gold: 8,
      potionCharge: 10,
      color: 0x475569
    },
    obsidian_mortar: {
      id: 'obsidian_mortar',
      name: '黑曜拋射者',
      archetype: 'mortar',
      isElite: false,
      isBoss: false,
      maxHp: 115,
      maxPoise: 0,
      speed: 2.85,
      radius: 0.58,
      attackRange: 11.4,
      preferredDist: 8.6,
      attackCd: 2.35,
      windupSec: 1.40,
      blastRadius: 2.6,
      poolDuration: 4.0,
      poolDps: 12,
      dmg: 18,
      xp: 13,
      gold: 8,
      potionCharge: 10,
      color: 0x7c2d12
    },
    furnace_overseer: {
      id: 'furnace_overseer',
      name: '熔爐監工',
      archetype: 'elite',
      isElite: true,
      isBoss: false,
      maxHp: 420,
      maxPoise: 175,
      speed: 2.75,
      radius: 0.96,
      attackRange: 3.4,
      attackCd: 1.70,
      windupSec: 0.70,
      slamRadius: 3.8,
      ventAccelCooldown: 7.5,
      dmg: 24,
      xp: 44,
      gold: 28,
      potionCharge: 30,
      color: 0xea580c
    },
    molten_colossus: {
      id: 'molten_colossus',
      name: '熔核鍛造巨像',
      archetype: 'boss',
      isElite: true,
      isBoss: true,
      hasPoiseArmor: true,
      poiseArmorDR: 0.35,
      poiseBreakVulnMult: 1.50,
      hasTwoBarPhase2: true,
      fixedPhaseHp: { p1Solo: 3000, p2Solo: 3200 },
      phaseTransitionSec: 2.2,
      maxHp: 3000,
      maxPoise: 320,
      speed: 2.80,
      radius: 1.55,
      attackCd: 1.65,
      dmg: 26,
      xp: 190,
      gold: 140,
      potionCharge: 100,
      bossRelicId: 'boss_forge_core',
      color: 0xf97316,
      phase2HpPct: 0.55,
      channelTriggerHpPct: 0.55,
      channelDurationSec: 4.0,
      channelInterruptPoise: 160,
      channelCooldownSec: 21.0,
      channelFailDmg: 58,
      channelInterruptStunSec: 4.8,
      totemDefId: 'furnace_core',
      totemFirstDelaySec: 999,
      totemCooldownSec: 17.5,
      totemMaxActive: 2,
      patterns: [
        { id: 'colossus_twin_cone', name: '重錘二連震波', type: 'twin_cone', isHammer: true, windup: 0.74, range: 5.8, arc: 2.05, dmg: 26 },
        { id: 'colossus_fissure', name: '熔岩裂地波', type: 'fissure_line', isHammer: true, windup: 0.82, length: 12.2, width: 2.8, dmg: 30 },
        { id: 'colossus_mortar', name: '高拋岩漿彈', type: 'mortar_barrage', isHammer: false, windup: 1.35, radius: 2.7, count: 2, dmg: 22, poolDuration: 4.0, poolDps: 12 }
      ],
      phase2Patterns: [
        { id: 'colossus_p2_sweep', name: '雙手烈焰重橫掃', type: 'p2_wide_sweep', isHammer: true, windup: 0.82, range: 6.6, arc: 2.55, dmg: 34 },
        { id: 'colossus_p2_jumpslam', name: '躍起雙手重砸裂地', type: 'p2_jump_slam', isHammer: true, windup: 1.05, radius: 5.2, dmg: 38 },
        { id: 'colossus_p2_fissure', name: '超巨錘熔岩斷層', type: 'fissure_line', isHammer: true, windup: 0.78, length: 13.5, width: 3.3, dmg: 34 }
      ]
    },
    furnace_core: {
      id: 'furnace_core',
      name: '高壓熔核爐芯',
      archetype: 'totem',
      isElite: false,
      isBoss: false,
      isTotem: true,
      maxHp: 125,
      maxPoise: 0,
      speed: 0,
      radius: 0.68,
      attackRange: 0,
      attackCd: 99,
      windupSec: 0,
      dmg: 0,
      xp: 16,
      gold: 10,
      potionCharge: 15,
      healBossPctPerSec: 0.008,
      bossDrBonus: 0.22,
      ventAccelMult: 0.55,
      color: 0xff4500
    }
  };

  var CH1_SCENE_VARIANTS = {
    ch1_moss_courtyard: { id: 'ch1_moss_courtyard', name: '苔石前庭', roomType: 'combat', tierHint: '前段普通房' },
    ch1_shadow_path: { id: 'ch1_shadow_path', name: '幽林古道', roomType: 'combat', tierHint: '中後段普通房' },
    ch1_spirit_altar: { id: 'ch1_spirit_altar', name: '巨石靈火祭壇', roomType: 'elite', tierHint: '菁英房' },
    ch1_ancient_spring: { id: 'ch1_ancient_spring', name: '秘境古碑幽泉', roomType: 'event', tierHint: '隨機事件房' },
    ch1_merchant_camp: { id: 'ch1_merchant_camp', name: '行商篷車營位', roomType: 'shop', tierHint: '商店房' },
    ch1_shelter_fire: { id: 'ch1_shelter_fire', name: '遺跡避風篝火', roomType: 'camp', tierHint: '休整營地' },
    ch1_treant_sanctum: { id: 'ch1_treant_sanctum', name: '古樹聖心圓壇', roomType: 'boss', tierHint: 'Boss 房' }
  };

  var CH1_SCENE_VARIANT_LIST = [
    'ch1_moss_courtyard',
    'ch1_shadow_path',
    'ch1_spirit_altar',
    'ch1_ancient_spring',
    'ch1_merchant_camp',
    'ch1_shelter_fire',
    'ch1_treant_sanctum'
  ];

  var CH2_SCENE_VARIANTS = {
    ch2_obsidian_hall: { id: 'ch2_obsidian_hall', name: '黑曜鑄廳', roomType: 'combat', chapterId: 'ch2_forge', ventCount: 2 },
    ch2_magma_canal: { id: 'ch2_magma_canal', name: '熔流運河', roomType: 'combat', chapterId: 'ch2_forge', ventCount: 3 },
    ch2_anvil_yard: { id: 'ch2_anvil_yard', name: '巨砧試煉場', roomType: 'combat', chapterId: 'ch2_forge', ventCount: 3 },
    ch2_steam_gallery: { id: 'ch2_steam_gallery', name: '蒸氣管廊', roomType: 'elite', chapterId: 'ch2_forge', ventCount: 3 },
    ch2_foundry_core: { id: 'ch2_foundry_core', name: '爐心精煉台', roomType: 'elite', chapterId: 'ch2_forge', ventCount: 4 },
    ch2_forge_merchant: { id: 'ch2_forge_merchant', name: '鍛造行商營位', roomType: 'shop', chapterId: 'ch2_forge', ventCount: 0 },
    ch2_ember_camp: { id: 'ch2_ember_camp', name: '淬火冷泉站', roomType: 'camp', chapterId: 'ch2_forge', ventCount: 0 },
    ch2_forge_event: { id: 'ch2_forge_event', name: '鍛造秘碑', roomType: 'event', chapterId: 'ch2_forge', ventCount: 0 },
    ch2_boss_arena: { id: 'ch2_boss_arena', name: '熔核鍛造大殿', roomType: 'boss', chapterId: 'ch2_forge', ventCount: 4 }
  };

  var CH2_SCENE_VARIANT_LIST = [
    'ch2_obsidian_hall',
    'ch2_magma_canal',
    'ch2_anvil_yard',
    'ch2_steam_gallery',
    'ch2_foundry_core',
    'ch2_forge_merchant',
    'ch2_ember_camp',
    'ch2_forge_event',
    'ch2_boss_arena'
  ];

  var ALL_SCENE_VARIANTS = Object.assign({}, CH1_SCENE_VARIANTS, CH2_SCENE_VARIANTS);

  var CHAPTERS = {
    ch1_mist: {
      id: 'ch1_mist',
      index: 0,
      name: '第一章：迷霧遺跡',
      implemented: true,
      sceneVariants: CH1_SCENE_VARIANT_LIST.slice(),
      theme: {
        bgHex: 0x091112,
        fogHex: 0x0b1617,
        floorHex: 0x1e2c2a,
        pillarHex: 0x354541,
        accentHex: 0x4ade80,
        hazardColor: 0x65a30d
      },
      bossId: 'boss_ancient_treant',
      bossRelicId: 'boss_mist_heart',
      normalWaves: [
        ['mist_stalker', 'mist_stalker', 'mist_stalker', 'mist_stalker', 'spore_archer', 'spore_archer', 'blight_bomber'],
        ['mist_stalker', 'mist_stalker', 'mist_stalker', 'mist_stalker', 'spore_archer', 'spore_archer', 'spore_archer', 'blight_bomber', 'blight_bomber'],
        ['mist_stalker', 'mist_stalker', 'mist_stalker', 'mist_stalker', 'spore_archer', 'spore_archer', 'spore_archer', 'blight_bomber', 'blight_bomber', 'blight_bomber']
      ],
      eliteWaves: [
        ['moss_warden', 'mist_stalker', 'mist_stalker', 'mist_stalker', 'spore_archer', 'spore_archer', 'blight_bomber'],
        ['moss_warden', 'mist_stalker', 'mist_stalker', 'mist_stalker', 'spore_archer', 'spore_archer', 'blight_bomber', 'blight_bomber']
      ],
      ambushWave: ['mist_stalker', 'mist_stalker', 'mist_stalker', 'spore_archer', 'spore_archer', 'blight_bomber', 'blight_bomber']
    },
    ch2_forge: {
      id: 'ch2_forge',
      index: 1,
      name: '第二章：熔岩工坊',
      implemented: true,
      sceneVariants: CH2_SCENE_VARIANT_LIST.slice(),
      theme: { bgHex: 0x170c09, fogHex: 0x20100b, floorHex: 0x261d1b, pillarHex: 0x432e28, accentHex: 0xf97316, hazardColor: 0xea580c },
      bossId: 'molten_colossus',
      bossRelicId: 'boss_forge_core',
      normalWaves: [
        ['iron_bulwark', 'iron_bulwark', 'magma_bomber', 'magma_bomber', 'obsidian_mortar', 'obsidian_mortar'],
        ['iron_bulwark', 'iron_bulwark', 'iron_bulwark', 'magma_bomber', 'magma_bomber', 'obsidian_mortar', 'obsidian_mortar'],
        ['iron_bulwark', 'iron_bulwark', 'magma_bomber', 'magma_bomber', 'magma_bomber', 'obsidian_mortar', 'obsidian_mortar', 'obsidian_mortar']
      ],
      eliteWaves: [
        ['furnace_overseer', 'iron_bulwark', 'iron_bulwark', 'magma_bomber', 'obsidian_mortar', 'obsidian_mortar'],
        ['furnace_overseer', 'iron_bulwark', 'magma_bomber', 'magma_bomber', 'obsidian_mortar', 'obsidian_mortar']
      ],
      ambushWave: ['iron_bulwark', 'iron_bulwark', 'magma_bomber', 'magma_bomber', 'obsidian_mortar', 'obsidian_mortar']
    },
    ch3_void: {
      id: 'ch3_void',
      index: 2,
      name: '第三章：虛空聖殿',
      implemented: false,
      reservedSceneNames: ['星蝕石階', '裂隙長廊', '虛空星環壇', '鏡面遺碑', '星界黑市篷', '微光結界火', '終焉王座圓殿'],
      theme: { bgHex: 0x0e0a1b, fogHex: 0x140d26, floorHex: 0x1e1730, pillarHex: 0x352754, accentHex: 0xc084fc, hazardColor: 0x9333ea },
      bossId: 'boss_void_sovereign',
      bossRelicId: 'boss_void_crown'
    }
  };

  function getSceneVariantMeta(variantId) {
    return ALL_SCENE_VARIANTS[variantId] || CH1_SCENE_VARIANTS.ch1_moss_courtyard;
  }

  function generateChapterMap(chapterId) {
    var ch = CHAPTERS[chapterId] || CHAPTERS.ch1_mist;
    var extraBranchCount = NS.utils.prng() < 0.5 ? 1 : 2;
    var nodes;

    if (ch.id === 'ch2_forge') {
      nodes = [
        { id: 'n_start', type: 'combat', sceneVariant: 'ch2_obsidian_hall', sceneName: '黑曜鑄廳', label: '熔坊入口 · 黑曜鑄廳', counted: true, tier: 0, lane: 1, next: ['n_2a', 'n_2b'] },
        { id: 'n_2a', type: 'combat', sceneVariant: 'ch2_magma_canal', sceneName: '熔流運河', label: '赤流渠道 · 熔流運河', counted: true, tier: 1, lane: 0, next: ['n_3a', 'n_shop'] },
        { id: 'n_2b', type: 'event', sceneVariant: 'ch2_forge_event', sceneName: '鍛造秘碑', label: '古鍛銘碑 · 鍛造秘碑', counted: true, tier: 1, lane: 2, next: ['n_3b', 'n_shop'] },
        { id: 'n_shop', type: 'shop', sceneVariant: 'ch2_forge_merchant', sceneName: '鍛造行商營位', label: '熔爐行商 · 鍛造行商營位', counted: false, tier: 2, lane: 1, next: ['n_3a', 'n_3b'] },
        { id: 'n_3a', type: 'elite', sceneVariant: 'ch2_steam_gallery', sceneName: '蒸氣管廊', label: '監工巡哨 · 蒸氣管廊', counted: true, tier: 3, lane: 0, next: ['n_4_main', 'n_4_side'] },
        { id: 'n_3b', type: 'combat', sceneVariant: 'ch2_anvil_yard', sceneName: '巨砧試煉場', label: '鐵砧校場 · 巨砧試煉場', counted: true, tier: 3, lane: 2, next: ['n_4_main', 'n_4_side'] },
        { id: 'n_4_main', type: 'combat', sceneVariant: 'ch2_anvil_yard', sceneName: '巨砧試煉場', label: '高壓鑄道 · 巨砧試煉場', counted: true, tier: 4, lane: 0, next: ['n_camp'] },
        { id: 'n_4_side', type: 'event', sceneVariant: 'ch2_forge_event', sceneName: '鍛造秘碑', label: '餘燼秘碑 · 鍛造秘碑', counted: true, tier: 4, lane: 2, next: extraBranchCount === 2 ? ['n_5_side'] : ['n_5_elite'] }
      ];
      if (extraBranchCount === 2) {
        nodes.push({ id: 'n_5_side', type: 'combat', sceneVariant: 'ch2_magma_canal', sceneName: '熔流運河', label: '熔流深道 · 熔流運河', counted: true, tier: 5, lane: 2, next: ['n_5_elite'] });
      }
      nodes.push({ id: 'n_5_elite', type: 'elite', sceneVariant: 'ch2_foundry_core', sceneName: '爐心精煉台', label: '熔爐試煉 · 爐心精煉台', counted: true, tier: extraBranchCount === 2 ? 6 : 5, lane: 2, next: ['n_camp'] });
      nodes.push({ id: 'n_camp', type: 'camp', sceneVariant: 'ch2_ember_camp', sceneName: '淬火冷泉站', label: '冷泉休整 · 淬火冷泉站', counted: false, tier: extraBranchCount === 2 ? 7 : 6, lane: 1, next: ['n_boss'] });
      nodes.push({ id: 'n_boss', type: 'boss', sceneVariant: 'ch2_boss_arena', sceneName: '熔核鍛造大殿', label: '熔核鍛造巨像 · 熔核鍛造大殿', counted: true, tier: extraBranchCount === 2 ? 8 : 7, lane: 1, next: [] });
    } else {
      nodes = [
        { id: 'n_start', type: 'combat', sceneVariant: 'ch1_moss_courtyard', sceneName: '苔石前庭', label: '迷霧入口 · 苔石前庭', counted: true, tier: 0, lane: 1, next: ['n_2a', 'n_2b'] },
        { id: 'n_2a', type: 'combat', sceneVariant: 'ch1_moss_courtyard', sceneName: '苔石前庭', label: '殘破石庭 · 苔石前庭', counted: true, tier: 1, lane: 0, next: ['n_3a', 'n_shop'] },
        { id: 'n_2b', type: 'event', sceneVariant: 'ch1_ancient_spring', sceneName: '秘境古碑幽泉', label: '神祕湧泉 · 秘境古碑幽泉', counted: true, tier: 1, lane: 2, next: ['n_3b', 'n_shop'] },
        { id: 'n_shop', type: 'shop', sceneVariant: 'ch1_merchant_camp', sceneName: '行商篷車營位', label: '遺跡行商 · 行商篷車營位', counted: false, tier: 2, lane: 1, next: ['n_3a', 'n_3b'] },
        { id: 'n_3a', type: 'elite', sceneVariant: 'ch1_spirit_altar', sceneName: '巨石靈火祭壇', label: '重衛石庭 · 巨石靈火祭壇（菁英）', counted: true, tier: 3, lane: 0, next: ['n_4_main', 'n_4_side'] },
        { id: 'n_3b', type: 'combat', sceneVariant: 'ch1_shadow_path', sceneName: '幽林古道', label: '孢子深林 · 幽林古道', counted: true, tier: 3, lane: 2, next: ['n_4_main', 'n_4_side'] },
        { id: 'n_4_main', type: 'combat', sceneVariant: 'ch1_shadow_path', sceneName: '幽林古道', label: '古樹前哨 · 幽林古道', counted: true, tier: 4, lane: 0, next: ['n_camp'] },
        { id: 'n_4_side', type: 'event', sceneVariant: 'ch1_ancient_spring', sceneName: '秘境古碑幽泉', label: '隱秘古碑 · 秘境古碑幽泉（支線）', counted: true, tier: 4, lane: 2, next: extraBranchCount === 2 ? ['n_5_side'] : ['n_5_elite'] }
      ];

      if (extraBranchCount === 2) {
        nodes.push({ id: 'n_5_side', type: 'combat', sceneVariant: 'ch1_shadow_path', sceneName: '幽林古道', label: '腐霧裂谷 · 幽林古道（支線）', counted: true, tier: 5, lane: 2, next: ['n_5_elite'] });
      }

      nodes.push({ id: 'n_5_elite', type: 'elite', sceneVariant: 'ch1_spirit_altar', sceneName: '巨石靈火祭壇', label: '秘林試煉 · 巨石靈火祭壇（菁英）', counted: true, tier: extraBranchCount === 2 ? 6 : 5, lane: 2, next: ['n_camp'] });
      nodes.push({ id: 'n_camp', type: 'camp', sceneVariant: 'ch1_shelter_fire', sceneName: '遺跡避風篝火', label: '休整營地 · 遺跡避風篝火', counted: false, tier: extraBranchCount === 2 ? 7 : 6, lane: 1, next: ['n_boss'] });
      nodes.push({ id: 'n_boss', type: 'boss', sceneVariant: 'ch1_treant_sanctum', sceneName: '古樹聖心圓壇', label: '遠古樹靈守衛 · 古樹聖心圓壇（Boss）', counted: true, tier: extraBranchCount === 2 ? 8 : 7, lane: 1, next: [] });
    }

    return {
      chapterId: ch.id,
      chapterName: ch.name,
      minCountedRooms: 5,
      maxCountedRooms: 5 + extraBranchCount,
      nodes: nodes
    };
  }

  NS.data.chapters = {
    chapters: CHAPTERS,
    sceneVariants: ALL_SCENE_VARIANTS,
    sceneVariantList: CH1_SCENE_VARIANT_LIST,
    ch2SceneVariants: CH2_SCENE_VARIANTS,
    ch2SceneVariantList: CH2_SCENE_VARIANT_LIST,
    getSceneVariantMeta: getSceneVariantMeta,
    difficulties: DIFFICULTIES,
    economyBaselines: ECONOMY_BASELINES,
    enemies: ENEMIES,
    coopEvents: COOP_EVENTS,
    getRoomScaling: getRoomScaling,
    getEscalatedWave: getEscalatedWave,
    generateChapterMap: generateChapterMap
  };
})();
