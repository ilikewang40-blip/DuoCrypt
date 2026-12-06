(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.data) {
    throw new Error('config.js must load before data-weapons.js');
  }

  var DEG145 = 145 * (Math.PI / 180);

  var WEAPONS = {
    // ==================== MELEE 3 BRANCHES ====================
    melee_shield: {
      id: 'melee_shield',
      role: 'melee',
      tier: 'starter',
      name: '劍盾專精',
      subtitle: '鐵壁反擊',
      accentColor: '#f5c542',
      accentHex: 0xf5c542,
      baseHp: 238,
      baseDR: 0.15,
      moveSpeedMult: 1.0,
      critChance: 0.15,
      critMult: 1.65,
      autoLockRange: 5.0,
      comboResetSec: 0.9,
      combo: [
        { name: '橫斬', duration: 0.29, hitAt: 0.11, dmg: 32, poise: 18, range: 2.6, arc: 1.85, lunge: 1.1, heavy: false },
        { name: '反手斬', duration: 0.29, hitAt: 0.11, dmg: 36, poise: 22, range: 2.7, arc: 1.95, lunge: 1.1, heavy: false },
        { name: '盾擊終結', duration: 0.40, hitAt: 0.16, dmg: 54, poise: 38, range: 2.9, arc: 2.15, lunge: 1.5, heavy: true }
      ],
      charge: {
        name: '舉盾衝鋒',
        maxSec: 0.95,
        damageReduction: 0.50,
        duration: 0.38,
        hitAt: 0.24,
        dashDist: 3.4,
        lineCharge: true,
        chargeWidth: 1.4,
        stopOnFirstHit: true,
        shockRadius: 2.35,
        hitstunSec: 0.75,
        tauntSec: 4.5,
        minDmg: 58,
        maxDmg: 112,
        minPoise: 48,
        maxPoise: 96,
        range: 3.4
      },
      skill1: {
        id: 'holy_shield_slam',
        name: '聖盾震擊',
        shortLabel: '震擊',
        cooldown: 5.2,
        duration: 0.46,
        hitAt: 0.22,
        dmg: 82,
        poise: 72,
        slamOffset: 1.65,
        radius: 3.4,
        tauntSec: 5.5,
        color: 0xffe082
      },
      skill2: {
        id: 'bastion_domain',
        name: '壁壘領域',
        shortLabel: '壁壘',
        cooldown: 10.5,
        duration: 0.44,
        hitAt: 0.16,
        dmg: 96,
        poise: 72,
        radius: 4.8,
        shieldAmount: 115,
        shieldSec: 6.5,
        reflectDmg: 22,
        color: 0xffd54f
      },
      awakenings: {
        lv4: ['block_reset_s1', 'charge_wider_wave', 'shield_thorns'],
        lv10: ['bastion_quake', 'holy_counter_crit', 'aegis_share'],
        lv16: ['immortal_bastion', 'dawn_breaker_nova', 'judgment_aegis']
      }
    },

    melee_greatsword: {
      id: 'melee_greatsword',
      role: 'melee',
      tier: 'branch',
      name: '大劍',
      subtitle: '雙手重劈',
      accentColor: '#ff6d3b',
      accentHex: 0xff6d3b,
      baseHp: 232,
      baseDR: 0.15,
      moveSpeedMult: 0.95,
      critChance: 0.18,
      critMult: 1.85,
      autoLockRange: 5.4,
      comboResetSec: 1.05,
      combo: [
        { name: '右弧橫斬', duration: 0.42, hitAt: 0.18, dmg: 56, poise: 32, range: 3.6, arc: 2.30, lunge: 0.65, heavy: false },
        { name: '左弧反斬', duration: 0.44, hitAt: 0.19, dmg: 68, poise: 40, range: 3.7, arc: 2.35, lunge: 0.75, heavy: false },
        { name: '裂地直劈', duration: 0.56, hitAt: 0.24, dmg: 108, poise: 68, isLineCleave: true, lineLength: 5.2, lineWidth: 1.6, range: 5.2, arc: 0.45, lunge: 0.9, heavy: true }
      ],
      charge: {
        name: '裂地扇形重劈',
        maxSec: 1.25,
        stages: 2,
        damageReduction: 0.25,
        duration: 0.48,
        hitAt: 0.18,
        dashDist: 0.75,
        stationarySlam: true,
        singleConeOnly: true,
        arcDeg: 145,
        minDmg: 95,
        maxDmg: 205,
        minPoise: 65,
        maxPoise: 135,
        range: 5.0,
        arc: DEG145
      },
      skill1: {
        id: 'armor_cleave_leap',
        name: '破甲劈斬',
        shortLabel: '破甲',
        cooldown: 5.8,
        duration: 0.52,
        hitAt: 0.25,
        leapDist: 3.8,
        dmg: 122,
        poise: 84,
        radius: 3.6,
        armorShredSec: 6.5,
        color: 0xff7043
      },
      skill2: {
        id: 'titan_skyfall',
        name: '泰坦天墜',
        shortLabel: '天墜',
        cooldown: 12.0,
        castSec: 0.50,
        castCancelable: true,
        superArmorDR: 0.45,
        duration: 0.56,
        hitAt: 0.34,
        dmg: 196,
        poise: 118,
        radius: 5.8,
        burnSec: 4.5,
        color: 0xff3d00
      },
      awakenings: {
        lv4: ['lava_fissure_charge', 'kill_half_charge', 'cleave_extended'],
        lv10: ['super_armor_charge', 'shatter_echo', 'molten_edge'],
        lv16: ['volcanic_cataclysm', 'titan_execution', 'ember_overdrive']
      }
    },

    melee_dualblade: {
      id: 'melee_dualblade',
      role: 'melee',
      tier: 'branch',
      name: '雙劍',
      subtitle: '高速收割',
      accentColor: '#38d9ff',
      accentHex: 0x38d9ff,
      baseHp: 198,
      baseDR: 0.12,
      moveSpeedMult: 1.12,
      critChance: 0.28,
      critMult: 1.85,
      autoLockRange: 4.8,
      comboResetSec: 0.85,
      combo: [
        { name: '右外斜斬', duration: 0.21, hitAt: 0.08, dmg: 21, poise: 9, range: 2.5, arc: 1.85, lunge: 0.9, hand: 'right', heavy: false },
        { name: '左反橫斬', duration: 0.21, hitAt: 0.08, dmg: 22, poise: 9, range: 2.5, arc: 1.90, lunge: 0.9, hand: 'left', heavy: false },
        { name: '雙刃剪刀交叉', duration: 0.23, hitAt: 0.09, dmg: 28, poise: 14, range: 2.7, arc: 2.15, lunge: 1.0, hand: 'cross', heavy: false },
        { name: '360° 迴旋雙掃', duration: 0.25, hitAt: 0.10, dmg: 32, poise: 16, range: 2.85, arc: Math.PI * 2, lunge: 0.9, hand: 'spin', heavy: false },
        { name: '雙刃重斬終結', duration: 0.30, hitAt: 0.12, dmg: 52, poise: 28, range: 3.1, arc: 2.35, lunge: 1.4, hand: 'dual_finisher', heavy: true }
      ],
      charge: {
        name: '穿透突刺亂舞',
        maxSec: 0.85,
        damageReduction: 0.20,
        duration: 0.38,
        hitAt: 0.07,
        dashDist: 3.6,
        passThroughMobs: true,
        multiHits: 4,
        minDmg: 26,
        maxDmg: 50,
        minPoise: 14,
        maxPoise: 28,
        range: 2.7,
        arc: 2.0
      },
      skill1: {
        id: 'shadow_cross_strike',
        name: '影襲交叉',
        shortLabel: '影襲',
        cooldown: 4.8,
        duration: 0.36,
        hitAt: 0.14,
        blinkDist: 4.5,
        dmg: 86,
        poise: 42,
        range: 3.2,
        guaranteedCrit: true,
        color: 0x40c4ff
      },
      skill2: {
        id: 'bloodblade_storm',
        name: '血刃風暴',
        shortLabel: '風暴',
        cooldown: 11.0,
        instantBuff: true,
        duration: 0,
        hitAt: 0,
        dmg: 0,
        poise: 0,
        buffSec: 5.5,
        atkSpeedMult: 1.45,
        lifestealRatio: 0.16,
        color: 0xff1744
      },
      awakenings: {
        lv4: ['bleed_detonate_5', 'dodge_shadow_clone', 'frenzy_cd_cut'],
        lv10: ['crimson_tempo', 'phantom_cross', 'reaper_mark'],
        lv16: ['eternal_storm', 'thousand_cuts', 'abyssal_blink']
      }
    },

    // ==================== RANGED 3 BRANCHES (Phase 2.6: +5% Base Damage Across All Skills) ====================
    ranged_longbow: {
      id: 'ranged_longbow',
      role: 'ranged',
      tier: 'starter',
      name: '長弓專精',
      subtitle: '蓄力狙擊',
      accentColor: '#7cf29c',
      accentHex: 0x7cf29c,
      baseHp: 180,
      baseDR: 0,
      moveSpeedMult: 1.03,
      critChance: 0.22,
      critMult: 1.9,
      autoLockRange: 12.0,
      attackRange: 12.0,
      magSize: 6,
      reloadSec: 0.9,
      comboResetSec: 0.9,
      combo: [
        { name: '沉穩射擊', duration: 0.48, hitAt: 0.16, dmg: 23.1, poise: 11, projSpeed: 24, range: 12.0, pierce: 1, ammoCost: 1, heavy: false },
        { name: '精準追箭', duration: 0.45, hitAt: 0.15, dmg: 26.25, poise: 13, projSpeed: 25, range: 12.0, pierce: 1, ammoCost: 1, heavy: false }
      ],
      charge: {
        name: '貫星狙擊箭',
        maxSec: 1.1,
        ammoCost: 3,
        duration: 0.36,
        hitAt: 0.08,
        projSpeed: 34,
        minRange: 12.0,
        maxRange: 15.0,
        minDmg: 42.0,
        maxDmg: 102.9,
        minPoise: 22,
        maxPoise: 56,
        pierce: 4
      },
      skill1: {
        id: 'evasive_pierce_shot',
        name: '後撤貫穿箭',
        shortLabel: '後撤箭',
        cooldown: 5.8,
        duration: 0.44,
        hitAt: 0.16,
        backstepDist: 3.6,
        dmg: 65.1,
        poise: 42,
        projSpeed: 32,
        range: 14.0,
        pierce: 4,
        color: 0x69f0ae
      },
      skill2: {
        id: 'starfall_arrow_rain',
        name: '星落箭雨',
        shortLabel: '箭雨',
        cooldown: 11.5,
        duration: 0.48,
        hitAt: 0.22,
        delaySec: 0.28,
        castRange: 12.0,
        radius: 3.8,
        zoneSec: 3.2,
        tickInterval: 0.42,
        tickDmg: 22.05,
        tickPoise: 10,
        color: 0xb9f6ca
      },
      awakenings: {
        lv4: ['pierce_dmg_ramp', 'full_charge_nova', 'vault_crit'],
        lv10: ['moonlight_quiver', 'starfall_extend', 'weakpoint_lock'],
        lv16: ['celestial_railgun', 'eclipse_barrage', 'windrunner_snipe']
      }
    },

    ranged_crossbow: {
      id: 'ranged_crossbow',
      role: 'ranged',
      tier: 'branch',
      name: '機關連弩',
      subtitle: '彈幕傾瀉',
      accentColor: '#ffb74d',
      accentHex: 0xffb74d,
      baseHp: 185,
      baseDR: 0,
      moveSpeedMult: 1.02,
      critChance: 0.16,
      critMult: 1.7,
      autoLockRange: 7.5,
      attackRange: 7.5,
      magSize: 18,
      reloadSec: 1.4,
      comboResetSec: 0.75,
      combo: [
        { name: '三連點射', duration: 0.34, hitAt: 0.06, burstCount: 3, burstGap: 0.06, dmg: 8.4, poise: 4, projSpeed: 26, range: 7.5, spread: 0.09, pierce: 1, ammoCost: 1, heavy: false }
      ],
      charge: {
        name: '廣角扇形齊射',
        maxSec: 0.9,
        ammoCost: 3,
        duration: 0.34,
        hitAt: 0.08,
        boltCount: 5,
        fanAngle: 0.56,
        projSpeed: 27,
        range: 7.5,
        minDmg: 12.6,
        maxDmg: 23.1,
        minPoise: 6,
        maxPoise: 13,
        pierce: 1
      },
      skill1: {
        id: 'auto_turret',
        name: '自動弩砲台',
        shortLabel: '砲台',
        cooldown: 8.8,
        duration: 0.36,
        hitAt: 0.14,
        maxThrowDist: 5.0,
        tapThrowDist: 1.2,
        flightSec: 0.36,
        turretSec: 12.0,
        fireInterval: 0.62,
        boltDmg: 14.7,
        boltPoise: 6,
        turretRange: 8.0,
        maxTurrets: 2,
        color: 0xffca28
      },
      skill2: {
        id: 'overdrive_barrage',
        name: '超載傾瀉',
        shortLabel: '超載',
        cooldown: 11.5,
        duration: 0.28,
        hitAt: 0.08,
        buffSec: 5.0,
        atkSpeedMult: 1.75,
        overdriveDmgMult: 1.05,
        infiniteAmmo: true,
        forcedReloadSec: 1.4,
        ricochet: 1,
        color: 0xff9100
      },
      awakenings: {
        lv4: ['tenth_explosive_bolt', 'turret_inherits_mods', 'fan_pierce'],
        lv10: ['twin_turret_link', 'ricochet_amp', 'overclock_reload'],
        lv16: ['clockwork_armada', 'gatling_tempest', 'shrapnel_matrix']
      }
    },

    ranged_magicbow: {
      id: 'ranged_magicbow',
      role: 'ranged',
      tier: 'branch',
      name: '元素魔弓',
      subtitle: '秘能彈射',
      accentColor: '#38d9ff',
      accentHex: 0x38d9ff,
      baseHp: 176,
      baseDR: 0,
      moveSpeedMult: 1.03,
      critChance: 0.18,
      critMult: 1.8,
      autoLockRange: 9.5,
      attackRange: 9.5,
      magSize: 9,
      reloadSec: 1.1,
      comboResetSec: 0.85,
      combo: [
        { name: '秘能光箭', duration: 0.36, hitAt: 0.11, dmg: 21.0, poise: 9, projSpeed: 25, range: 9.5, pierce: 1, ammoCost: 1, isEnergyArrow: true, color: 0x8b5cf6, heavy: false },
        { name: '紫青能量箭', duration: 0.34, hitAt: 0.10, dmg: 23.1, poise: 10, projSpeed: 26, range: 9.5, pierce: 1, ammoCost: 1, isEnergyArrow: true, color: 0x22d3ee, heavy: false }
      ],
      charge: {
        name: '彈射能量箭',
        maxSec: 1.0,
        ammoCost: 3,
        duration: 0.34,
        hitAt: 0.10,
        projSpeed: 26,
        range: 11.0,
        minDmg: 36.0,
        maxDmg: 68.0,
        minPoise: 18,
        maxPoise: 38,
        maxBounces: 4,
        bounceRadius: 6.5,
        bounceDecay: 0.90,
        soloBonusPerUnusedBounce: 0.30,
        color: 0x38d9ff
      },
      skill1: {
        id: 'arcane_vortex',
        name: '能量漩渦',
        shortLabel: '漩渦',
        cooldown: 6.5,
        duration: 0.36,
        hitAt: 0.12,
        castRange: 10.0,
        projSpeed: 19,
        vortexRadius: 4.2,
        vortexSec: 3.0,
        pullSpeed: 4.8,
        tickInterval: 0.42,
        tickDmg: 19.5,
        tickPoise: 8,
        color: 0x38d9ff
      },
      skill2: {
        id: 'vuln_chain_lightning',
        name: '易傷連鎖閃電',
        shortLabel: '連鎖雷',
        cooldown: 10.5,
        duration: 0.24,
        hitAt: 0.06,
        buffSec: 8.0,
        chainJumps: 5,
        chainRadius: 6.8,
        chainDmg: 52.0,
        chainPoise: 24,
        vulnSec: 5.5,
        vulnMult: 1.30,
        color: 0xe879f9
      },
      awakenings: {
        lv4: ['ricochet_plus_2', 'vortex_gravity_well', 'chain_overload'],
        lv10: ['solo_singularity', 'storm_echo', 'arcane_refill'],
        lv16: ['astral_cataclysm', 'eternal_vortex', 'prism_tempest']
      }
    }
  };

  // Phase 3B.4 Single-Source-of-Truth Duo Composition Helpers (non-enumerable so Object.keys(NS.data.weapons) remains strictly the 6 weapons)
  function getWeaponArchetype(weaponId) {
    if (!weaponId || typeof weaponId !== 'string') return null;
    var w = WEAPONS[weaponId];
    if (!w || (w.role !== 'melee' && w.role !== 'ranged')) return null;
    return w.role;
  }

  function getStarterWeaponForArchetype(archetype) {
    if (archetype === 'melee') return 'melee_shield';
    if (archetype === 'ranged') return 'ranged_longbow';
    return null;
  }

  function isValidDuoComp(w1, w2) {
    var a1 = getWeaponArchetype(w1);
    var a2 = getWeaponArchetype(w2);
    return !!(a1 && a2 && a1 !== a2);
  }

  Object.defineProperties(WEAPONS, {
    getWeaponArchetype: { value: getWeaponArchetype, enumerable: false, configurable: true },
    getStarterWeaponForArchetype: { value: getStarterWeaponForArchetype, enumerable: false, configurable: true },
    isValidDuoComp: { value: isValidDuoComp, enumerable: false, configurable: true }
  });

  NS.data.weapons = WEAPONS;
  NS.data.weaponList = [
    'melee_shield',
    'melee_greatsword',
    'melee_dualblade',
    'ranged_longbow',
    'ranged_crossbow',
    'ranged_magicbow'
  ];

  NS.data.appearance = {
    genders: [
      { id: 'male', label: '男性底模' },
      { id: 'female', label: '女性底模' }
    ],
    hairColors: [
      { name: '深栗', hex: '#3b2f2f' },
      { name: '銀白', hex: '#d8dee9' },
      { name: '金輝', hex: '#e5b84b' },
      { name: '緋紅', hex: '#b83232' },
      { name: '暮藍', hex: '#36588f' },
      { name: '翡綠', hex: '#2e7d67' },
      { name: '星紫', hex: '#7c53a8' },
      { name: '墨黑', hex: '#1c1d24' }
    ],
    outfitColors: [
      { name: '深海藍', hex: '#2d5a88' },
      { name: '聖殿白', hex: '#cfd8dc' },
      { name: '緋紅甲', hex: '#9e2a2b' },
      { name: '秘林綠', hex: '#2f6f4e' },
      { name: '熔岩橘', hex: '#c85a17' },
      { name: '虛空紫', hex: '#5b3a82' },
      { name: '暗影黑', hex: '#2b2d38' },
      { name: '古銅金', hex: '#9c7a3c' }
    ],
    skins: {
      default: { id: 'default', name: '基礎外觀', accent: null },
      melee_shield_skin1: { id: 'melee_shield_skin1', weaponId: 'melee_shield', name: '晨曦聖騎士', accent: '#ffe082', outfitOverride: '#eceff1' },
      melee_greatsword_skin1: { id: 'melee_greatsword_skin1', weaponId: 'melee_greatsword', name: '緋紅處刑者', accent: '#ff5252', outfitOverride: '#5a1a1a' },
      melee_dualblade_skin1: { id: 'melee_dualblade_skin1', weaponId: 'melee_dualblade', name: '夜影雙刃客', accent: '#40c4ff', outfitOverride: '#1c2536' },
      ranged_longbow_skin1: { id: 'ranged_longbow_skin1', weaponId: 'ranged_longbow', name: '月桂遊俠長', accent: '#b9f6ca', outfitOverride: '#255c43' },
      ranged_crossbow_skin1: { id: 'ranged_crossbow_skin1', weaponId: 'ranged_crossbow', name: '蒸氣機巧師', accent: '#ffd54f', outfitOverride: '#6d4c41' },
      ranged_magicbow_skin1: { id: 'ranged_magicbow_skin1', weaponId: 'ranged_magicbow', name: '星界秘術師', accent: '#e0aaff', outfitOverride: '#3a225d' }
    }
  };
})();
