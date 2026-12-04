(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.data || !NS.utils) {
    throw new Error('config.js and prng-utils.js must load before data-chapters.js');
  }

  var DIFFICULTIES = {
    diff_1: { id: 'diff_1', level: 1, name: '難度 I：探索', hpMult: 1.0, dmgMult: 1.0, coopEventsEnabled: false },
    diff_2: { id: 'diff_2', level: 2, name: '難度 II：菁英', hpMult: 1.5, dmgMult: 1.3, coopEventsEnabled: true, softCoop: true },
    diff_3: { id: 'diff_3', level: 3, name: '難度 III：夢魘', hpMult: 2.2, dmgMult: 1.7, coopEventsEnabled: true, hardCoop: true }
  };

  // 跨章連續難度成長參數（Ch1 -> Ch2 -> Ch3 無縫銜接）
  var CHAPTER_SCALING_CURVES = [
    { baseHp: 1.00, stepHp: 0.18, baseAtk: 1.00, stepAtk: 0.08 }, // Ch1: 1.00~1.90 HP / 1.00~1.40 ATK (Step 0..5)
    { baseHp: 2.15, stepHp: 0.20, baseAtk: 1.50, stepAtk: 0.09 }, // Ch2: 2.15~3.15 HP / 1.50~1.95 ATK
    { baseHp: 3.50, stepHp: 0.22, baseAtk: 2.10, stepAtk: 0.10 }  // Ch3: 3.50~4.60 HP / 2.10~2.60 ATK
  ];

  function getRoomScaling(chapterIndex, roomStep, difficulty) {
    var chIdx = NS.utils.clamp(chapterIndex | 0, 0, CHAPTER_SCALING_CURVES.length - 1);
    var step = Math.max(0, roomStep | 0);
    var curve = CHAPTER_SCALING_CURVES[chIdx];
    var diffKey = typeof difficulty === 'string' ? difficulty : ('diff_' + (difficulty || 1));
    var diffDef = DIFFICULTIES[diffKey] || DIFFICULTIES.diff_1;

    var rawHp = curve.baseHp + curve.stepHp * step;
    var rawAtk = curve.baseAtk + curve.stepAtk * step;
    return {
      chapterIndex: chIdx,
      roomStep: step,
      difficulty: diffDef.level,
      rawHpMult: Number(rawHp.toFixed(4)),
      rawAtkMult: Number(rawAtk.toFixed(4)),
      hpMult: Number((rawHp * diffDef.hpMult).toFixed(4)),
      atkMult: Number((rawAtk * diffDef.dmgMult).toFixed(4))
    };
  }

  // 第 3 關（roomStep >= 2）起提高菁英怪與遠程／自爆怪混編比例
  function getEscalatedWave(baseWave, roomStep, isFirstWaveOfRoom) {
    var wave = Array.isArray(baseWave) ? baseWave.slice() : [];
    var step = Math.max(0, roomStep | 0);
    if (step < 2 || wave.length === 0) return wave;

    // Replace 1-2 melee stalkers with ranged/bomber/elite as rooms deepen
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
      maxHp: 2200,
      maxPoise: 280,
      speed: 2.95,
      radius: 1.45,
      attackCd: 1.75,
      dmg: 36,
      xp: 150,
      gold: 110,
      potionCharge: 100,
      bossRelicId: 'boss_mist_heart',
      color: 0x22c55e,
      patterns: [
        { id: 'treant_cleave', name: '古樹橫掃', type: 'cone', windup: 0.78, range: 5.4, arc: 2.1, dmg: 38 },
        { id: 'treant_charge', name: '根鬚衝鋒', type: 'line', windup: 0.85, length: 11.5, width: 2.6, speed: 16.0, dmg: 44 },
        { id: 'treant_vines', name: '藤蔓召喚', type: 'circle_summon', windup: 0.95, radius: 3.2, count: 3, dmg: 30, summonId: 'mist_stalker', summonCount: 2 }
      ]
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
      implemented: false,
      reservedSceneNames: ['爐渣前廊', '鑄火熔道', '赤鐵熔爐壇', '餘燼銘文碑', '矮人軍火車', '暖爐鍛造營', '炎核鍛造大殿'],
      theme: { bgHex: 0x170c09, fogHex: 0x20100b, floorHex: 0x261d1b, pillarHex: 0x432e28, accentHex: 0xf97316, hazardColor: 0xea580c },
      bossId: 'boss_forge_lord',
      bossRelicId: 'boss_forge_core'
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
    return CH1_SCENE_VARIANTS[variantId] || CH1_SCENE_VARIANTS.ch1_moss_courtyard;
  }

  function generateChapterMap(chapterId) {
    var ch = CHAPTERS[chapterId] || CHAPTERS.ch1_mist;
    var extraBranchCount = NS.utils.prng() < 0.5 ? 1 : 2;

    var nodes = [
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
    sceneVariants: CH1_SCENE_VARIANTS,
    sceneVariantList: CH1_SCENE_VARIANT_LIST,
    getSceneVariantMeta: getSceneVariantMeta,
    difficulties: DIFFICULTIES,
    enemies: ENEMIES,
    coopEvents: COOP_EVENTS,
    getRoomScaling: getRoomScaling,
    getEscalatedWave: getEscalatedWave,
    generateChapterMap: generateChapterMap
  };
})();
