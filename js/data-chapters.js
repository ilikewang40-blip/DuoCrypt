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

  // Phase 5.2 全三章連貫遠征進階曲線、商店物價階梯與金幣倍率
  var CHAPTER_ESCALATION = [
    { chapterId: 'ch1_mist', hpMult: 1.0, poiseMult: 1.0, atkMult: 1.0, shopPriceMult: 1.0, goldDropMult: 1.0 },
    { chapterId: 'ch2_forge', hpMult: 1.65, poiseMult: 1.35, atkMult: 1.30, shopPriceMult: 1.35, goldDropMult: 1.25 },
    { chapterId: 'ch3_void', hpMult: 2.20, poiseMult: 1.60, atkMult: 1.50, shopPriceMult: 1.75, goldDropMult: 1.50 }
  ];

  function getChapterEscalation(chapterIndexOrId) {
    if (typeof chapterIndexOrId === 'string') {
      for (var i = 0; i < CHAPTER_ESCALATION.length; i++) {
        if (CHAPTER_ESCALATION[i].chapterId === chapterIndexOrId) return CHAPTER_ESCALATION[i];
      }
      return CHAPTER_ESCALATION[0];
    }
    var idx = NS.utils.clamp(chapterIndexOrId | 0, 0, CHAPTER_ESCALATION.length - 1);
    return CHAPTER_ESCALATION[idx];
  }

  function getRoomScaling(chapterIndex, roomStep, difficulty) {
    var chIdx = NS.utils.clamp(chapterIndex | 0, 0, CHAPTER_SCALING_CURVES.length - 1);
    var step = Math.max(0, roomStep | 0);
    var curve = CHAPTER_SCALING_CURVES[chIdx];
    var esc = CHAPTER_ESCALATION[chIdx] || CHAPTER_ESCALATION[0];
    var diffKey = typeof difficulty === 'string' ? difficulty : ('diff_' + (difficulty || 1));
    var diffDef = DIFFICULTIES[diffKey] || DIFFICULTIES.diff_1;

    var lastIdx = curve.hpSteps.length - 1;
    var baseHp = step <= lastIdx ? curve.hpSteps[step] : (curve.hpSteps[lastIdx] + (step - lastIdx) * curve.extraHpStep);
    var baseAtk = step <= lastIdx ? curve.atkSteps[step] : (curve.atkSteps[lastIdx] + (step - lastIdx) * curve.extraAtkStep);
    var basePoise = step <= lastIdx ? curve.poiseSteps[step] : (curve.poiseSteps[lastIdx] + (step - lastIdx) * 0.14);
    var rawHp = baseHp * esc.hpMult;
    var rawAtk = baseAtk * esc.atkMult;
    var rawPoise = basePoise * esc.poiseMult;
    var cdMult = step >= 3 ? 0.84 : (step >= 2 ? 0.91 : 1.0);
    return {
      chapterIndex: chIdx,
      roomStep: step,
      difficulty: diffDef.level,
      chapterEscalation: esc,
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
      } else if (wave[i] === 'void_stalker' || wave[i] === 'rift_guardian') {
        if (isFirstWaveOfRoom && upgraded === 0 && step >= 2) {
          wave[i] = 'astral_arbiter';
          upgraded += 1;
        } else if (upgraded === 1 && step >= 2) {
          wave[i] = 'astral_arcanist';
          upgraded += 1;
        } else if (upgraded === 2 && step >= 3) {
          wave[i] = 'void_stalker';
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
      fixedPhaseHp: { p1Solo: 4950, p2Solo: 5280 },
      phaseTransitionSec: 2.2,
      maxHp: 4950,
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
      channelFailDmg: 75,
      channelInterruptStunSec: 4.8,
      totemDefId: 'furnace_core',
      totemFirstDelaySec: 999,
      totemCooldownSec: 17.5,
      totemMaxActive: 2,
      patterns: [
        { id: 'colossus_twin_cone', name: '重錘二連震波', type: 'twin_cone', isHammer: true, windup: 0.74, range: 5.8, arc: 2.05, dmg: 34 },
        { id: 'colossus_fissure', name: '熔岩裂地波', type: 'fissure_line', isHammer: true, windup: 0.82, length: 12.2, width: 2.8, dmg: 39 },
        { id: 'colossus_mortar', name: '高拋岩漿彈', type: 'mortar_barrage', isHammer: false, windup: 1.35, radius: 2.7, count: 2, dmg: 29, poolDuration: 4.0, poolDps: 15 }
      ],
      phase2Patterns: [
        { id: 'colossus_p2_sweep', name: '雙手烈焰重橫掃', type: 'p2_wide_sweep', isHammer: true, windup: 0.82, range: 6.6, arc: 2.55, dmg: 44 },
        { id: 'colossus_p2_jumpslam', name: '躍起雙手重砸裂地', type: 'p2_jump_slam', isHammer: true, windup: 1.05, radius: 5.2, dmg: 49 },
        { id: 'colossus_p2_fissure', name: '超巨錘熔岩斷層', type: 'fissure_line', isHammer: true, windup: 0.78, length: 13.5, width: 3.3, dmg: 44 }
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
    },
    // ==================== PHASE 4B: CHAPTER 3 VOID SANCTUM ENEMIES + 2-PHASE VOID WEAVER BOSS ====================
    void_stalker: {
      id: 'void_stalker',
      name: '虛空閃現刺客',
      archetype: 'stalker',
      isElite: false,
      isBoss: false,
      maxHp: 135,
      maxPoise: 70,
      speed: 4.55,
      radius: 0.54,
      attackRange: 2.35,
      attackCd: 1.35,
      windupSec: 0.44,
      blinkCooldownSec: 4.8,
      blinkWarnSec: 0.85,
      dmg: 22,
      xp: 15,
      gold: 9,
      potionCharge: 12,
      color: 0x9333ea
    },
    rift_guardian: {
      id: 'rift_guardian',
      name: '裂隙護盾衛兵',
      archetype: 'bulwark',
      isElite: false,
      isBoss: false,
      maxHp: 215,
      maxPoise: 130,
      speed: 2.70,
      radius: 0.72,
      attackRange: 2.95,
      attackCd: 1.50,
      windupSec: 0.58,
      frontalBlockArcDeg: 120,
      frontalBlockDR: 0.65,
      dmg: 22,
      xp: 16,
      gold: 10,
      potionCharge: 12,
      color: 0x6d28d9
    },
    astral_arcanist: {
      id: 'astral_arcanist',
      name: '星界導彈法師',
      archetype: 'arcanist',
      isElite: false,
      isBoss: false,
      maxHp: 125,
      maxPoise: 0,
      speed: 2.90,
      radius: 0.56,
      attackRange: 11.6,
      preferredDist: 8.6,
      attackCd: 2.15,
      windupSec: 0.68,
      projSpeed: 9.8,
      homingTurnRate: 1.85,
      dmg: 19,
      xp: 15,
      gold: 9,
      potionCharge: 11,
      color: 0xa855f7
    },
    astral_arbiter: {
      id: 'astral_arbiter',
      name: '星界裁決者',
      archetype: 'elite',
      isElite: true,
      isBoss: false,
      maxHp: 460,
      maxPoise: 195,
      speed: 2.95,
      radius: 0.96,
      attackRange: 3.6,
      attackCd: 1.55,
      windupSec: 0.66,
      slamRadius: 3.9,
      dmg: 26,
      xp: 52,
      gold: 34,
      potionCharge: 32,
      color: 0xc084fc
    },
    void_weaver: {
      id: 'void_weaver',
      name: '虛空織命者',
      archetype: 'boss',
      isElite: true,
      isBoss: true,
      hasPoiseArmor: true,
      poiseArmorDR: 0.35,
      poiseBreakVulnMult: 1.50,
      hasTwoBarPhase2: true,
      fixedPhaseHp: { p1Solo: 7260, p2Solo: 7700 },
      phaseTransitionSec: 2.2,
      maxHp: 7260,
      maxPoise: 340,
      speed: 3.00,
      radius: 1.50,
      attackCd: 1.55,
      dmg: 28,
      xp: 240,
      gold: 180,
      potionCharge: 100,
      bossRelicId: 'boss_void_crown',
      color: 0xc084fc,
      channelTriggerHpPct: 0.55,
      channelDurationSec: 4.0,
      channelInterruptPoise: 170,
      channelCooldownSec: 21.0,
      channelFailDmg: 96,
      channelInterruptStunSec: 4.8,
      totemDefId: 'void_crystal',
      totemFirstDelaySec: 8.0,
      totemCooldownSec: 17.0,
      totemMaxActive: 2,
      patterns: [
        { id: 'weaver_star_fan', name: '星界追蹤齊射', type: 'weaver_star_fan', windup: 0.72, count: 5, dmg: 33 },
        { id: 'weaver_rift_mines', name: '虛空裂隙地雷', type: 'weaver_rift_mines', windup: 1.40, radius: 2.65, count: 2, dmg: 42 },
        { id: 'weaver_void_lance', name: '織命星貫波', type: 'fissure_line', windup: 0.78, length: 13.0, width: 2.6, dmg: 45 }
      ],
      phase2Patterns: [
        { id: 'weaver_p2_blink_scythe', name: '閃現雙鐮連斬', type: 'weaver_p2_blink_scythe', windup: 0.78, range: 6.2, arc: 2.45, dmg: 51 },
        { id: 'weaver_p2_halo_lasers', name: '星界光輪掃射', type: 'weaver_p2_halo_lasers', windup: 1.50, duration: 3.4, length: 13.4, dmg: 27 },
        { id: 'weaver_p2_gravity_pull', name: '黑洞引力奇點', type: 'weaver_p2_gravity_pull', windup: 0.90, duration: 2.6, pullStrength: 3.6, radius: 10.5, dmg: 39 }
      ]
    },
    void_crystal: {
      id: 'void_crystal',
      name: '虛空裂隙水晶',
      archetype: 'totem',
      isElite: false,
      isBoss: false,
      isTotem: true,
      maxHp: 140,
      maxPoise: 0,
      speed: 0,
      radius: 0.66,
      attackRange: 0,
      attackCd: 99,
      windupSec: 0,
      dmg: 0,
      xp: 18,
      gold: 12,
      potionCharge: 16,
      healBossPctPerSec: 0.007,
      bossDrBonus: 0.22,
      color: 0xc084fc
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

  var CH3_SCENE_VARIANTS = {
    ch3_star_vestibule: { id: 'ch3_star_vestibule', name: '星紋前廳', roomType: 'combat', chapterId: 'ch3_void', ventCount: 4 },
    ch3_rift_bridge: { id: 'ch3_rift_bridge', name: '裂隙斷橋', roomType: 'combat', chapterId: 'ch3_void', ventCount: 4 },
    ch3_obelisk_court: { id: 'ch3_obelisk_court', name: '方尖碑庭', roomType: 'combat', chapterId: 'ch3_void', ventCount: 4 },
    ch3_astral_orrery: { id: 'ch3_astral_orrery', name: '星象儀廳', roomType: 'elite', chapterId: 'ch3_void', ventCount: 4 },
    ch3_void_spire: { id: 'ch3_void_spire', name: '虛空尖塔台', roomType: 'elite', chapterId: 'ch3_void', ventCount: 4 },
    ch3_astral_merchant: { id: 'ch3_astral_merchant', name: '星界浮空商船', roomType: 'shop', chapterId: 'ch3_void', ventCount: 0 },
    ch3_starlight_sanctum: { id: 'ch3_starlight_sanctum', name: '星輝冥想聖壇', roomType: 'camp', chapterId: 'ch3_void', ventCount: 0 },
    ch3_fate_astrolabe: { id: 'ch3_fate_astrolabe', name: '命運星盤古碑', roomType: 'event', chapterId: 'ch3_void', ventCount: 0 },
    ch3_boss_sanctum: { id: 'ch3_boss_sanctum', name: '虛空織命聖殿', roomType: 'boss', chapterId: 'ch3_void', ventCount: 4 }
  };

  var CH3_SCENE_VARIANT_LIST = [
    'ch3_star_vestibule',
    'ch3_rift_bridge',
    'ch3_obelisk_court',
    'ch3_astral_orrery',
    'ch3_void_spire',
    'ch3_astral_merchant',
    'ch3_starlight_sanctum',
    'ch3_fate_astrolabe',
    'ch3_boss_sanctum'
  ];

  var ALL_SCENE_VARIANTS = Object.assign({}, CH1_SCENE_VARIANTS, CH2_SCENE_VARIANTS, CH3_SCENE_VARIANTS);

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
      implemented: true,
      sceneVariants: CH3_SCENE_VARIANT_LIST.slice(),
      theme: { bgHex: 0x0b0818, fogHex: 0x120b24, floorHex: 0x1b142e, pillarHex: 0x352754, accentHex: 0xc084fc, hazardColor: 0x9333ea },
      bossId: 'void_weaver',
      bossRelicId: 'boss_void_crown',
      normalWaves: [
        ['rift_guardian', 'rift_guardian', 'void_stalker', 'void_stalker', 'astral_arcanist', 'astral_arcanist'],
        ['rift_guardian', 'rift_guardian', 'void_stalker', 'void_stalker', 'void_stalker', 'astral_arcanist', 'astral_arcanist'],
        ['rift_guardian', 'rift_guardian', 'void_stalker', 'void_stalker', 'void_stalker', 'astral_arcanist', 'astral_arcanist', 'astral_arcanist']
      ],
      eliteWaves: [
        ['astral_arbiter', 'rift_guardian', 'rift_guardian', 'void_stalker', 'astral_arcanist', 'astral_arcanist'],
        ['astral_arbiter', 'rift_guardian', 'void_stalker', 'void_stalker', 'astral_arcanist', 'astral_arcanist']
      ],
      ambushWave: ['rift_guardian', 'rift_guardian', 'void_stalker', 'void_stalker', 'astral_arcanist', 'astral_arcanist']
    }
  };

  function getSceneVariantMeta(variantId) {
    return ALL_SCENE_VARIANTS[variantId] || CH1_SCENE_VARIANTS.ch1_moss_courtyard;
  }

  // ==================== PHASE 5: DETERMINISTIC 9-LAYER BRANCHING EXPEDITION ROUTE MAP GENERATOR ====================
  function createLocalMulberry32(seedVal) {
    var a = (seedVal >>> 0) || 0x9e3779b9;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function getChapterRoutePools(chapterId) {
    if (chapterId === 'ch3_void') {
      return {
        themeKey: 'void_starchart',
        startScene: 'ch3_star_vestibule',
        combatScenes: ['ch3_star_vestibule', 'ch3_rift_bridge', 'ch3_obelisk_court', 'ch3_astral_orrery', 'ch3_void_spire'],
        eliteScenes: ['ch3_astral_orrery', 'ch3_void_spire', 'ch3_obelisk_court', 'ch3_rift_bridge', 'ch3_star_vestibule'],
        shopScene: 'ch3_astral_merchant',
        campScene: 'ch3_starlight_sanctum',
        eventScene: 'ch3_fate_astrolabe',
        bossScene: 'ch3_boss_sanctum'
      };
    }
    if (chapterId === 'ch2_forge') {
      return {
        themeKey: 'forge_blueprint',
        startScene: 'ch2_obsidian_hall',
        combatScenes: ['ch2_obsidian_hall', 'ch2_magma_canal', 'ch2_anvil_yard', 'ch2_steam_gallery', 'ch2_foundry_core'],
        eliteScenes: ['ch2_steam_gallery', 'ch2_foundry_core', 'ch2_anvil_yard', 'ch2_magma_canal', 'ch2_obsidian_hall'],
        shopScene: 'ch2_forge_merchant',
        campScene: 'ch2_ember_camp',
        eventScene: 'ch2_forge_event',
        bossScene: 'ch2_boss_arena'
      };
    }
    return {
      themeKey: 'mist_parchment',
      startScene: 'ch1_moss_courtyard',
      combatScenes: ['ch1_moss_courtyard', 'ch1_shadow_path', 'ch1_spirit_altar'],
      eliteScenes: ['ch1_spirit_altar', 'ch1_shadow_path', 'ch1_moss_courtyard'],
      shopScene: 'ch1_merchant_camp',
      campScene: 'ch1_shelter_fire',
      eventScene: 'ch1_ancient_spring',
      bossScene: 'ch1_treant_sanctum'
    };
  }

  function isCombatLikeType(t) {
    return t === 'combat' || t === 'elite';
  }

  function getDifficultyTierLabel(layer, type) {
    if (type === 'boss') return '終局';
    if (type === 'shop' || type === 'camp') return '整備';
    if (type === 'event') return '奇遇';
    if (type === 'elite') return layer >= 7 ? '極危' : '高壓';
    if (layer <= 2) return '初階';
    if (layer <= 4) return '中階';
    if (layer <= 6) return '高壓';
    return '終盤';
  }

  function getRewardTagLabel(type) {
    if (type === 'boss') return '傳說遺物';
    if (type === 'elite') return '必掉遺物';
    if (type === 'shop') return '補給遺物';
    if (type === 'camp') return '恢復強化';
    if (type === 'event') return '隨機奇遇';
    return '流派強化';
  }

  function generateChapterRouteMap(chapterId, matchSeed) {
    var ch = CHAPTERS[chapterId] || CHAPTERS.ch1_mist;
    var pools = getChapterRoutePools(ch.id);
    var chHash = ch.id === 'ch3_void' ? 0x3a91c5d7 : (ch.id === 'ch2_forge' ? 0x2f5e8b43 : 0x1d7c4a29);
    var seedInt = (((matchSeed === undefined || matchSeed === null ? 1337 : (matchSeed | 0)) >>> 0) ^ chHash) >>> 0;
    var rng = createLocalMulberry32(seedInt);

    function rInt(min, max) {
      return min + Math.floor(rng() * (max - min + 1));
    }

    function rShuffle(arr) {
      var copy = arr.slice();
      for (var i = copy.length - 1; i > 0; i--) {
        var j = Math.floor(rng() * (i + 1));
        var tmp = copy[i]; copy[i] = copy[j]; copy[j] = tmp;
      }
      return copy;
    }

    // 1. Build 9 layers: Layer 1 (1), Layers 2..8 (2..3), Layer 9 Boss (1)
    // Guaranteed combat/elite layers: {1, 2, 4, 5, 7} => minimum 5 combat/elite on EVERY path, ZERO consecutive non-combat!
    var layerCounts = [1, rInt(2, 3), rInt(2, 3), rInt(2, 3), rInt(2, 3), rInt(2, 3), rInt(2, 3), rInt(2, 3), 1];
    var layers = [];

    for (var lIdx = 0; lIdx < 9; lIdx++) {
      var layerNum = lIdx + 1;
      var cnt = layerCounts[lIdx];
      var types = [];
      if (layerNum === 1) {
        types = ['combat'];
      } else if (layerNum === 2) {
        for (var c2 = 0; c2 < cnt; c2++) types.push('combat');
      } else if (layerNum === 3) {
        types = cnt === 2 ? rShuffle(['combat', rng() < 0.5 ? 'event' : 'shop']) : rShuffle(['combat', 'event', 'shop']);
      } else if (layerNum === 4) {
        for (var c4 = 0; c4 < cnt; c4++) types.push('combat');
      } else if (layerNum === 5) {
        types = cnt === 2 ? rShuffle(['elite', 'combat']) : rShuffle(['elite', 'combat', rng() < 0.45 ? 'elite' : 'combat']);
      } else if (layerNum === 6) {
        types = cnt === 2
          ? rShuffle([rng() < 0.5 ? 'shop' : 'camp', rng() < 0.5 ? 'elite' : 'combat'])
          : rShuffle(['shop', 'camp', rng() < 0.55 ? 'elite' : 'combat']);
      } else if (layerNum === 7) {
        types = cnt === 2 ? rShuffle(['elite', 'combat']) : rShuffle(['elite', 'combat', rng() < 0.5 ? 'elite' : 'combat']);
      } else if (layerNum === 8) {
        types = cnt === 2 ? rShuffle(['camp', 'shop']) : rShuffle(['camp', 'shop', 'elite']);
      } else {
        types = ['boss'];
      }

      var layerNodes = [];
      for (var lane = 0; lane < cnt; lane++) {
        var id = layerNum === 1 ? 'n_start' : (layerNum === 9 ? 'n_boss' : ('n_l' + layerNum + '_' + lane));
        var jx = (layerNum === 1 || layerNum === 9) ? 0 : Math.round((rng() - 0.5) * 24);
        var jy = (layerNum === 1 || layerNum === 9) ? 0 : Math.round((rng() - 0.5) * 26);
        layerNodes.push({
          id: id,
          layer: layerNum,
          tier: layerNum - 1,
          lane: lane,
          laneCount: cnt,
          jitterX: jx,
          jitterY: jy,
          type: types[lane],
          sceneId: '',
          sceneVariant: '',
          roomName: '',
          sceneName: '',
          label: '',
          difficultyTier: '',
          rewardTag: '',
          counted: false,
          nextIds: [],
          next: [],
          _parents: []
        });
      }
      layers.push(layerNodes);
    }

    // 2. Wire strictly planar zero-crossing monotonic edges with child in-degree <= 2 across Layers 1..8!
    function link(parent, child) {
      if (parent.nextIds.indexOf(child.id) === -1) {
        parent.nextIds.push(child.id);
        child._parents.push(parent);
      }
    }

    for (var li = 0; li < 8; li++) {
      var curL = layers[li];
      var nxtL = layers[li + 1];
      var a = curL.length;
      var b = nxtL.length;

      if (a === 1) {
        for (var j1 = 0; j1 < b; j1++) link(curL[0], nxtL[j1]);
      } else if (b === 1) {
        for (var i1 = 0; i1 < a; i1++) link(curL[i1], nxtL[0]);
      } else if (a === 2 && b === 2) {
        link(curL[0], nxtL[0]);
        link(curL[1], nxtL[1]);
        if (rng() < 0.5) link(curL[0], nxtL[1]);
        else link(curL[1], nxtL[0]);
      } else if (a === 2 && b === 3) {
        link(curL[0], nxtL[0]);
        link(curL[0], nxtL[1]);
        link(curL[1], nxtL[1]);
        link(curL[1], nxtL[2]);
      } else if (a === 3 && b === 2) {
        link(curL[0], nxtL[0]);
        link(curL[2], nxtL[1]);
        var midMode = rng();
        if (midMode < 0.45) {
          link(curL[1], nxtL[0]);
          link(curL[1], nxtL[1]);
        } else if (midMode < 0.72) {
          link(curL[1], nxtL[0]);
        } else {
          link(curL[1], nxtL[1]);
        }
      } else {
        // 3 -> 3 strictly planar, max child in-degree <= 2!
        link(curL[0], nxtL[0]);
        link(curL[1], nxtL[1]);
        link(curL[2], nxtL[2]);
        var branchMode = Math.floor(rng() * 4);
        if (branchMode === 0) {
          link(curL[0], nxtL[1]);
          link(curL[1], nxtL[2]);
        } else if (branchMode === 1) {
          link(curL[1], nxtL[0]);
          link(curL[2], nxtL[1]);
        } else if (branchMode === 2) {
          link(curL[0], nxtL[1]);
        } else {
          link(curL[2], nxtL[1]);
        }
      }
    }

    // 3. Deterministic DP Guard: Enforce 5 <= combatCount <= 7 on EVERY path from Layer 1 through Layer 8!
    function computePathCombatBounds() {
      for (var lx = 0; lx < 8; lx++) {
        var ln = layers[lx];
        for (var nx = 0; nx < ln.length; nx++) {
          var nd = ln[nx];
          var selfAdd = isCombatLikeType(nd.type) ? 1 : 0;
          if (lx === 0) {
            nd._minC = selfAdd;
            nd._maxC = selfAdd;
          } else {
            var mn = 99;
            var mx = 0;
            for (var pi = 0; pi < nd._parents.length; pi++) {
              mn = Math.min(mn, nd._parents[pi]._minC);
              mx = Math.max(mx, nd._parents[pi]._maxC);
            }
            nd._minC = mn + selfAdd;
            nd._maxC = mx + selfAdd;
          }
        }
      }
    }

    computePathCombatBounds();
    // If any Layer-8 elite node can reach 8 combats, convert it to camp/shop (and optionally place elite on a <=6 lane!)
    var l8 = layers[7];
    var placedL8Elite = false;
    for (var e8 = 0; e8 < l8.length; e8++) {
      var n8 = l8[e8];
      if (n8.type === 'elite') {
        if (n8._maxC > 7) {
          n8.type = (e8 % 2 === 0) ? 'camp' : 'shop';
        } else {
          placedL8Elite = true;
        }
      }
    }
    if (!placedL8Elite && l8.length === 3) {
      for (var e8b = 0; e8b < l8.length; e8b++) {
        if (l8[e8b].type !== 'camp' && l8[e8b]._maxC <= 6) {
          l8[e8b].type = 'elite';
          break;
        }
      }
    }
    computePathCombatBounds();

    // 4. Assign distinct scenes layer-by-layer (ZERO adjacent combat/elite scene duplicates!)
    var sceneUseCount = {};
    for (var ls = 0; ls < 9; ls++) {
      var row = layers[ls];
      var usedInRow = [];
      for (var ns = 0; ns < row.length; ns++) {
        var node = row[ns];
        var chosenScene = pools.startScene;
        if (node.type === 'boss') {
          chosenScene = pools.bossScene;
        } else if (node.type === 'shop') {
          chosenScene = pools.shopScene;
        } else if (node.type === 'camp') {
          chosenScene = pools.campScene;
        } else if (node.type === 'event') {
          chosenScene = pools.eventScene;
        } else if (ls === 0) {
          chosenScene = pools.startScene;
        } else {
          var parentScenes = [];
          for (var ps = 0; ps < node._parents.length; ps++) {
            var par = node._parents[ps];
            if (isCombatLikeType(par.type) && par.sceneId) {
              parentScenes.push(par.sceneId);
            }
          }
          var basePool = node.type === 'elite' ? pools.eliteScenes : pools.combatScenes;
          var candidates = [];
          for (var ci = 0; ci < basePool.length; ci++) {
            if (parentScenes.indexOf(basePool[ci]) === -1) candidates.push(basePool[ci]);
          }
          if (!candidates.length) candidates = basePool.slice();
          // Prefer scenes not yet used in this same layer AND least-used overall for maximum variety
          candidates.sort(function (sA, sB) {
            var rowPenA = usedInRow.indexOf(sA) !== -1 ? 10 : 0;
            var rowPenB = usedInRow.indexOf(sB) !== -1 ? 10 : 0;
            var cntA = (sceneUseCount[sA] || 0) + rowPenA;
            var cntB = (sceneUseCount[sB] || 0) + rowPenB;
            return cntA - cntB;
          });
          var topScore = (sceneUseCount[candidates[0]] || 0) + (usedInRow.indexOf(candidates[0]) !== -1 ? 10 : 0);
          var bestBucket = [];
          for (var bi = 0; bi < candidates.length; bi++) {
            var scVal = (sceneUseCount[candidates[bi]] || 0) + (usedInRow.indexOf(candidates[bi]) !== -1 ? 10 : 0);
            if (scVal === topScore) bestBucket.push(candidates[bi]);
          }
          chosenScene = bestBucket[Math.floor(rng() * bestBucket.length)] || candidates[0];
        }

        var meta = getSceneVariantMeta(chosenScene);
        node.sceneId = chosenScene;
        node.sceneVariant = chosenScene;
        node.roomName = meta.name || chosenScene;
        node.sceneName = node.roomName;
        node.difficultyTier = getDifficultyTierLabel(node.layer, node.type);
        node.rewardTag = getRewardTagLabel(node.type);
        node.counted = (node.type === 'combat' || node.type === 'elite' || node.type === 'boss');
        node.label = node.roomName;
        node.next = node.nextIds.slice();
        sceneUseCount[chosenScene] = (sceneUseCount[chosenScene] || 0) + 1;
        usedInRow.push(chosenScene);
      }
    }

    var flatNodes = [];
    for (var lf = 0; lf < layers.length; lf++) {
      for (var nf = 0; nf < layers[lf].length; nf++) {
        var fNode = layers[lf][nf];
        delete fNode._parents;
        delete fNode._minC;
        delete fNode._maxC;
        flatNodes.push(fNode);
      }
    }

    // Deterministic FNV-1a hex hash of full DAG topology + coordinates (Host & Guest 100% match verification)
    var hashStr = ch.id + '|' + seedInt + '|';
    for (var hi = 0; hi < flatNodes.length; hi++) {
      var hn = flatNodes[hi];
      hashStr += hn.id + ':' + hn.layer + ':' + hn.type + ':' + hn.sceneId + ':' + hn.jitterX + ',' + hn.jitterY + '>' + hn.nextIds.join(',') + ';';
    }
    var hVal = 2166136261 >>> 0;
    for (var hc = 0; hc < hashStr.length; hc++) {
      hVal ^= hashStr.charCodeAt(hc);
      hVal = Math.imul(hVal, 16777619) >>> 0;
    }
    var dagHash = ('00000000' + hVal.toString(16)).slice(-8);

    return {
      chapterId: ch.id,
      chapterName: ch.name,
      themeKey: pools.themeKey,
      matchSeed: seedInt,
      hash: dagHash,
      totalLayers: 9,
      minCountedRooms: 5,
      maxCountedRooms: 7,
      nodes: flatNodes
    };
  }

  function validateRouteMapDag(mapInfo) {
    if (!mapInfo || !Array.isArray(mapInfo.nodes) || !mapInfo.nodes.length) {
      return { ok: false, reason: 'EMPTY_MAP' };
    }
    var byId = {};
    var inDeg = {};
    for (var i = 0; i < mapInfo.nodes.length; i++) {
      var n = mapInfo.nodes[i];
      byId[n.id] = n;
      inDeg[n.id] = 0;
    }
    var consecutiveNonCombat = 0;
    var adjacentSameScene = 0;
    var deadEnds = 0;
    for (var j = 0; j < mapInfo.nodes.length; j++) {
      var u = mapInfo.nodes[j];
      var outs = u.nextIds || u.next || [];
      if (u.layer < 9 && outs.length === 0) deadEnds += 1;
      for (var k = 0; k < outs.length; k++) {
        var v = byId[outs[k]];
        if (!v) return { ok: false, reason: 'MISSING_EDGE_TARGET:' + outs[k] };
        inDeg[v.id] = (inDeg[v.id] || 0) + 1;
        if (!isCombatLikeType(u.type) && u.type !== 'boss' && !isCombatLikeType(v.type) && v.type !== 'boss') {
          consecutiveNonCombat += 1;
        }
        if (isCombatLikeType(u.type) && isCombatLikeType(v.type) && u.sceneId === v.sceneId) {
          adjacentSameScene += 1;
        }
      }
    }
    var orphans = 0;
    for (var m = 0; m < mapInfo.nodes.length; m++) {
      var nd = mapInfo.nodes[m];
      if (nd.layer > 1 && (inDeg[nd.id] || 0) === 0) orphans += 1;
    }
    var minPathCombat = 99;
    var maxPathCombat = 0;
    var pathCount = 0;
    function dfs(nodeId, countSoFar) {
      var cur = byId[nodeId];
      if (!cur) return;
      if (cur.type === 'boss') {
        pathCount += 1;
        if (countSoFar < minPathCombat) minPathCombat = countSoFar;
        if (countSoFar > maxPathCombat) maxPathCombat = countSoFar;
        return;
      }
      var nextC = countSoFar + (isCombatLikeType(cur.type) ? 1 : 0);
      var edges = cur.nextIds || cur.next || [];
      for (var ei = 0; ei < edges.length; ei++) dfs(edges[ei], nextC);
    }
    dfs('n_start', 0);
    var ok = (pathCount > 0) &&
      (minPathCombat >= 5) &&
      (maxPathCombat <= 7) &&
      (consecutiveNonCombat === 0) &&
      (adjacentSameScene === 0) &&
      (deadEnds === 0) &&
      (orphans === 0);
    return {
      ok: ok,
      pathCount: pathCount,
      minPathCombat: minPathCombat,
      maxPathCombat: maxPathCombat,
      minCombat: minPathCombat,
      maxCombat: maxPathCombat,
      consecutiveNonCombat: consecutiveNonCombat,
      adjacentSameScene: adjacentSameScene,
      deadEnds: deadEnds,
      orphans: orphans
    };
  }

  function generateChapterMap(chapterId, matchSeed) {
    return generateChapterRouteMap(chapterId, matchSeed);
  }

  NS.data.chapters = {
    chapters: CHAPTERS,
    sceneVariants: ALL_SCENE_VARIANTS,
    sceneVariantList: CH1_SCENE_VARIANT_LIST,
    ch2SceneVariants: CH2_SCENE_VARIANTS,
    ch2SceneVariantList: CH2_SCENE_VARIANT_LIST,
    ch3SceneVariants: CH3_SCENE_VARIANTS,
    ch3SceneVariantList: CH3_SCENE_VARIANT_LIST,
    getSceneVariantMeta: getSceneVariantMeta,
    difficulties: DIFFICULTIES,
    economyBaselines: ECONOMY_BASELINES,
    chapterEscalation: CHAPTER_ESCALATION,
    getChapterEscalation: getChapterEscalation,
    enemies: ENEMIES,
    coopEvents: COOP_EVENTS,
    getRoomScaling: getRoomScaling,
    getEscalatedWave: getEscalatedWave,
    generateChapterRouteMap: generateChapterRouteMap,
    validateRouteMapDag: validateRouteMapDag,
    generateChapterMap: generateChapterMap
  };
})();
