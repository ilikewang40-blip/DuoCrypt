(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.data || !NS.utils) {
    throw new Error('config.js and prng-utils.js must load before data-cards.js');
  }

  // 1. 升級卡池（Phase 5.2 防長征膨脹：一般數值／輸出卡上限 3 層，基礎常駐生存／續航卡上限 4 層）
  var UPGRADE_CARDS = {
    atk_up: {
      id: 'atk_up',
      name: '鋒刃鍛造',
      maxLevel: 3,
      maxStacks: 3,
      role: null,
      tag: '輸出',
      desc: '全攻擊傷害 +5% / 級（加算）',
      perLevel: { dmgPct: 0.05 }
    },
    atk_speed: {
      id: 'atk_speed',
      name: '疾風節奏',
      maxLevel: 3,
      maxStacks: 3,
      role: null,
      tag: '攻速',
      desc: '普攻連段速度 +6% / 級',
      perLevel: { atkSpeedPct: 0.06 }
    },
    charge_fast: {
      id: 'charge_fast',
      name: '瞬蓄心流',
      maxLevel: 3,
      maxStacks: 3,
      role: null,
      tag: '蓄力',
      desc: '蓄力／詠唱速度 +8% / 級',
      perLevel: { chargeSpeedPct: 0.08 }
    },
    charge_step: {
      id: 'charge_step',
      name: '靈步蓄勢',
      maxLevel: 4,
      maxStacks: 4,
      role: null,
      tag: '手感',
      desc: '蓄力期間移速倍率 +0.05 / 級',
      perLevel: { chargeMoveBonus: 0.05 }
    },
    ranged_reload_mag: {
      id: 'ranged_reload_mag',
      name: '快速裝填與擴容',
      maxLevel: 3,
      maxStacks: 3,
      role: 'ranged',
      tag: '遠程專用',
      desc: '裝填時間 -8% / 級、彈匣上限 +14% / 級',
      perLevel: { reloadCdrPct: 0.08, magCapPct: 0.14 }
    },
    dodge_crit: {
      id: 'dodge_crit',
      name: '幻影反擊',
      maxLevel: 3,
      maxStacks: 3,
      role: null,
      tag: '暴擊',
      desc: '閃避後下次攻擊必暴，暴傷 +8% / 級',
      perLevel: { postDodgeCritDmg: 0.08 }
    },
    poise_breaker: {
      id: 'poise_breaker',
      name: '碎岩衝擊',
      maxLevel: 3,
      maxStacks: 3,
      role: null,
      tag: '削韌',
      desc: '全攻擊削韌效率 +8% / 級',
      perLevel: { poisePct: 0.08 }
    },
    potion_flow: {
      id: 'potion_flow',
      name: '靈泉汲取',
      maxLevel: 4,
      maxStacks: 4,
      role: null,
      tag: '續航',
      desc: '藥水擊殺充能效率 +12% / 級',
      perLevel: { potionChargePct: 0.12 }
    },
    revive_haste: {
      id: 'revive_haste',
      name: '雙契急援',
      maxLevel: 4,
      maxStacks: 4,
      role: null,
      tag: '合作',
      desc: '拉起倒地隊友速度 +12% / 級',
      perLevel: { reviveSpeedPct: 0.12 }
    },
    skill_haste: {
      id: 'skill_haste',
      name: '秘紋循環',
      maxLevel: 3,
      maxStacks: 3,
      role: null,
      tag: '冷卻',
      desc: '技能 1 / 2 冷卻縮短 6% / 級',
      perLevel: { cdrPct: 0.06 }
    },
    vitality_up: {
      id: 'vitality_up',
      name: '堅毅體魄',
      maxLevel: 4,
      maxStacks: 4,
      role: null,
      tag: '生存',
      desc: '最大生命值 +6% / 級',
      perLevel: { hpPct: 0.06 }
    }
  };

  // 2. 通關卡池（方案 A：聚焦機制質變、手感、冷卻、元素與雙人聯動，大幅收斂純增傷倍率）
  var STAGE_CARDS = {
    shield_reflect: {
      id: 'shield_reflect',
      name: '晨曦反震',
      rarity: 'rare',
      weaponId: 'melee_shield',
      tag: '劍盾專屬',
      desc: '聖盾削韌 +18%，壁壘領域額外 +55 護盾，減傷 +5%',
      mods: { poisePct: 0.18, shieldBonus: 55, dmgReduction: 0.05 }
    },
    shield_bastion_nova: {
      id: 'shield_bastion_nova',
      name: '破盾震爆',
      rarity: 'epic',
      weaponId: 'melee_shield',
      tag: '劍盾專屬',
      desc: '蓄力衝鋒速度 +15%，舉盾衝擊波傷害 +14%（加算）',
      mods: { chargeSpeedPct: 0.15, chargeDmgPct: 0.14 }
    },
    gs_lava_crack: {
      id: 'gs_lava_crack',
      name: '熾焰裂痕',
      rarity: 'rare',
      weaponId: 'melee_greatsword',
      tag: '大劍專屬',
      desc: '145° 裂地重劈附加 3.5 秒燃燒，蓄力傷害 +12%（加算）',
      mods: { chargeDmgPct: 0.12, bonusBurnSec: 3.5 }
    },
    gs_titan_poise: {
      id: 'gs_titan_poise',
      name: '泰坦斷鋼',
      rarity: 'epic',
      weaponId: 'melee_greatsword',
      tag: '大劍專屬',
      desc: '削韌 +22%，蓄力速度 +14%，減傷 +6%',
      mods: { poisePct: 0.22, chargeSpeedPct: 0.14, dmgReduction: 0.06 }
    },
    db_crimson_reap: {
      id: 'db_crimson_reap',
      name: '血影連閃',
      rarity: 'rare',
      weaponId: 'melee_dualblade',
      tag: '雙劍專屬',
      desc: '暴擊率 +10%，普攻攻速 +14%',
      mods: { critChance: 0.10, atkSpeedPct: 0.14 }
    },
    db_phantom_surge: {
      id: 'db_phantom_surge',
      name: '殘影追襲',
      rarity: 'epic',
      weaponId: 'melee_dualblade',
      tag: '雙劍專屬',
      desc: '閃避冷卻 -24%，移動速度 +10%，全傷害 +10%（加算）',
      mods: { dodgeCdrPct: 0.24, moveSpeedPct: 0.10, dmgPct: 0.10 }
    },
    lb_pierce_amp: {
      id: 'lb_pierce_amp',
      name: '貫星增幅',
      rarity: 'rare',
      weaponId: 'ranged_longbow',
      tag: '長弓專屬',
      desc: '蓄力速度 +14%，蓄力傷害 +14%（加算），暴擊率 +8%',
      mods: { chargeSpeedPct: 0.14, chargeDmgPct: 0.14, critChance: 0.08 }
    },
    lb_starfall_echo: {
      id: 'lb_starfall_echo',
      name: '星輝餘震',
      rarity: 'epic',
      weaponId: 'ranged_longbow',
      tag: '長弓專屬',
      desc: '技能冷卻 -18%，裝填速度 +15%，全傷害 +10%（加算）',
      mods: { cdrPct: 0.18, reloadCdrPct: 0.15, dmgPct: 0.10 }
    },
    cb_twin_gears: {
      id: 'cb_twin_gears',
      name: '機巧齒輪',
      rarity: 'rare',
      weaponId: 'ranged_crossbow',
      tag: '連弩專屬',
      desc: '攻速 +15%，裝填時間 -16%，彈匣上限 +20%',
      mods: { atkSpeedPct: 0.15, reloadCdrPct: 0.16, magCapPct: 0.20 }
    },
    cb_explosive_bolts: {
      id: 'cb_explosive_bolts',
      name: '爆裂弩矢',
      rarity: 'epic',
      weaponId: 'ranged_crossbow',
      tag: '連弩專屬',
      desc: '彈幕削韌 +22%，命中附加燃燒，全傷害 +10%（加算）',
      mods: { poisePct: 0.22, bonusBurnSec: 2.5, dmgPct: 0.10 }
    },
    mb_ricochet_surge: {
      id: 'mb_ricochet_surge',
      name: '秘能彈射增幅',
      rarity: 'rare',
      weaponId: 'ranged_magicbow',
      tag: '魔弓專屬',
      desc: '蓄力彈射能量箭額外 +2 次彈射，彈射與蓄力傷害 +14%（加算）',
      mods: { bonusBounces: 2, chargeDmgPct: 0.14 }
    },
    mb_vortex_singularity: {
      id: 'mb_vortex_singularity',
      name: '奇點引力漩渦',
      rarity: 'rare',
      weaponId: 'ranged_magicbow',
      tag: '魔弓專屬',
      desc: '能量漩渦半徑 +25%、吸力 +30%、持續時間 +1.0 秒',
      mods: { vortexRadiusPct: 0.25, vortexPullPct: 0.30, vortexDurationBonus: 1.0 }
    },
    mb_storm_conduit: {
      id: 'mb_storm_conduit',
      name: '高壓連鎖導雷',
      rarity: 'epic',
      weaponId: 'ranged_magicbow',
      tag: '魔弓專屬',
      desc: '易傷連鎖閃電跳數 +2，電擊易傷倍率提升至 +45%，技能冷卻 -12%',
      mods: { chainJumpsBonus: 2, shockVulnBonus: 0.15, cdrPct: 0.12 }
    },
    mb_solo_nova: {
      id: 'mb_solo_nova',
      name: '單體聚能核爆',
      rarity: 'epic',
      weaponId: 'ranged_magicbow',
      tag: '魔弓專屬',
      desc: '單體保底聚能爆破每次剩餘彈射倍率再 +15%，全攻擊削韌 +20%',
      mods: { soloBounceBonusPct: 0.15, poisePct: 0.20 }
    },
    elem_ember_brand: {
      id: 'elem_ember_brand',
      name: '餘燼烙印',
      rarity: 'rare',
      weaponId: null,
      tag: '元素連鎖',
      desc: '重擊與技能附加 3.5 秒燃燒，全傷害 +6%（加算）',
      mods: { bonusBurnSec: 3.5, dmgPct: 0.06 }
    },
    elem_frost_bind: {
      id: 'elem_frost_bind',
      name: '霜霧遲緩',
      rarity: 'rare',
      weaponId: null,
      tag: '元素控制',
      desc: '命中附加 2.8 秒減速，技能冷卻 -10%',
      mods: { bonusSlowSec: 2.8, cdrPct: 0.10 }
    },
    duo_resonance: {
      id: 'duo_resonance',
      name: '雙契共鳴',
      rarity: 'rare',
      weaponId: null,
      tag: '雙人祝福',
      desc: '雙人同場全傷害 +9%（加算）、移動速度 +10%',
      mods: { dmgPct: 0.09, moveSpeedPct: 0.10 }
    },
    duo_aegis_pact: {
      id: 'duo_aegis_pact',
      name: '同契庇佑',
      rarity: 'epic',
      weaponId: null,
      tag: '雙人祝福',
      desc: '最大生命 +40，進房獲得 50 點護盾，救援加速 +20%',
      mods: { flatHp: 40, roomStartShield: 50, reviveSpeedPct: 0.20 }
    },
    legend_void_edge: {
      id: 'legend_void_edge',
      name: '虛空裂界刃',
      rarity: 'legendary',
      weaponId: null,
      tag: '傳說質變',
      desc: '全傷害 +15%（加算）、暴擊率 +12%、削韌 +22%',
      mods: { dmgPct: 0.15, critChance: 0.12, poisePct: 0.22 }
    },
    legend_eternal_spark: {
      id: 'legend_eternal_spark',
      name: '永恆星火契印',
      rarity: 'legendary',
      weaponId: null,
      tag: '傳說質變',
      desc: '技能冷卻 -20%、蓄力速度 +18%、藥水充能 +30%',
      mods: { cdrPct: 0.20, chargeSpeedPct: 0.18, potionChargePct: 0.30 }
    }
  };

  // 3. 通用遺物池（上限 6 格；增傷改入加算池並適度收斂）
  var RELICS = {
    relic_iron_pendant: {
      id: 'relic_iron_pendant',
      name: '鐵衛吊墜',
      rarity: 'rare',
      price: 75,
      salvageGold: 35,
      desc: '最大生命 +40，減傷 +7%',
      mods: { flatHp: 40, dmgReduction: 0.07 }
    },
    relic_whetstone: {
      id: 'relic_whetstone',
      name: '秘銀磨刀石',
      rarity: 'rare',
      price: 80,
      salvageGold: 38,
      desc: '全傷害 +9%（加算），暴擊率 +6%',
      mods: { dmgPct: 0.09, critChance: 0.06 }
    },
    relic_wind_anklet: {
      id: 'relic_wind_anklet',
      name: '疾行腳環',
      rarity: 'rare',
      price: 70,
      salvageGold: 32,
      desc: '移動速度 +12%，閃避冷卻 -15%',
      mods: { moveSpeedPct: 0.12, dodgeCdrPct: 0.15 }
    },
    relic_poise_gauntlet: {
      id: 'relic_poise_gauntlet',
      name: '震岳護手',
      rarity: 'epic',
      price: 105,
      salvageGold: 50,
      desc: '全攻擊削韌 +20%，全傷害 +6%（加算）',
      mods: { poisePct: 0.20, dmgPct: 0.06 }
    },
    relic_crimson_flask: {
      id: 'relic_crimson_flask',
      name: '猩紅聖瓶',
      rarity: 'epic',
      price: 95,
      salvageGold: 45,
      desc: '藥水充能效率 +28%，喝藥額外獲 35 點護盾',
      mods: { potionChargePct: 0.28, potionShield: 35 }
    },
    relic_gold_compass: {
      id: 'relic_gold_compass',
      name: '貪婪羅盤',
      rarity: 'rare',
      price: 85,
      salvageGold: 42,
      desc: '擊殺金幣獲取 +30%，免費重骰 +1',
      mods: { goldPct: 0.30, bonusFreeReroll: 1 }
    },
    relic_chrono_lens: {
      id: 'relic_chrono_lens',
      name: '時砂鏡片',
      rarity: 'epic',
      price: 110,
      salvageGold: 52,
      desc: '技能冷卻 -15%，蓄力速度 +12%',
      mods: { cdrPct: 0.15, chargeSpeedPct: 0.12 }
    },
    relic_pact_ring: {
      id: 'relic_pact_ring',
      name: '雙生誓約戒',
      rarity: 'epic',
      price: 100,
      salvageGold: 48,
      desc: '救援速度 +35%，全傷害 +8%（加算）',
      mods: { reviveSpeedPct: 0.35, dmgPct: 0.08 }
    },
    // Phase 4A: 4 件第二章熔岩主題遺物（第二章商店／菁英／Boss 權重加成）
    obsidian_hearth: {
      id: 'obsidian_hearth',
      name: '黑曜爐心',
      rarity: 'epic',
      chapterTheme: 'ch2_forge',
      price: 108,
      salvageGold: 52,
      desc: '對灼燒或破防敵人 +22% 加算增傷；敵人破韌時引爆熔岩震波',
      mods: { dmgVsBurnOrBrokenPct: 0.22, poiseBreakLavaNovaDmg: 95 }
    },
    forged_counter_bracer: {
      id: 'forged_counter_bracer',
      name: '鍛鐵反震護腕',
      rarity: 'rare',
      chapterTheme: 'ch2_forge',
      price: 82,
      salvageGold: 40,
      desc: '受擊或格擋獲 10% 最大生命護盾（冷卻 8s）並對周身 3.2m 反彈火傷',
      mods: { counterShieldPct: 0.10, counterShieldCd: 8.0, counterFireReflectDmg: 48, counterFireReflectRadius: 3.2 }
    },
    ember_whetstone: {
      id: 'ember_whetstone',
      name: '餘燼淬刃石',
      rarity: 'rare',
      chapterTheme: 'ch2_forge',
      price: 84,
      salvageGold: 40,
      desc: '蓄力攻擊與技能 E 附加灼燒，削韌效率 +20%',
      mods: { poisePct: 0.20, emberChargeSkillBurnSec: 3.5 }
    },
    molten_striders: {
      id: 'molten_striders',
      name: '熔核急行靴',
      rarity: 'common',
      chapterTheme: 'ch2_forge',
      price: 62,
      salvageGold: 30,
      desc: '閃避後 2.5s 移速 +18%、攻速 +12%；熔岩噴口與熔池傷害 -35%',
      mods: { postDodgeHasteSec: 2.5, postDodgeMovePct: 0.18, postDodgeAtkSpdPct: 0.12, lavaHazardDrPct: 0.35 }
    },
    // Phase 4B: 4 件第三章虛空主題遺物（第三章商店／菁英／Boss 權重加成）
    astral_hourglass: {
      id: 'astral_hourglass',
      name: '星界沙漏',
      rarity: 'epic',
      chapterTheme: 'ch3_void',
      price: 112,
      salvageGold: 54,
      desc: '成功閃避觸發星界殘影，Q／E 冷卻立減 1.5s，且下次命中附加 3.0s 易傷',
      mods: { dodgeSkillCdrSec: 1.5, dodgeNextVulnSec: 3.0 }
    },
    void_refract_cloak: {
      id: 'void_refract_cloak',
      name: '虛空折光斗篷',
      rarity: 'rare',
      chapterTheme: 'ch3_void',
      price: 88,
      salvageGold: 42,
      desc: '每 10s 自動凝結星界護盾，抵減單次受擊 35% 傷害並震退周圍 3.2m 敵人',
      mods: { voidShieldIntervalSec: 10.0, voidShieldDrPct: 0.35, voidShieldKnockbackR: 3.2 }
    },
    weaver_rift_prism: {
      id: 'weaver_rift_prism',
      name: '織命裂隙稜鏡',
      rarity: 'rare',
      chapterTheme: 'ch3_void',
      price: 90,
      salvageGold: 44,
      desc: '命中破防或異常狀態敵人時折射虛空星芒彈射附近敵人，冷卻 0.6s',
      mods: { prismBounceCd: 0.6, prismBounceDmgPct: 0.55, prismBounceRange: 7.2 }
    },
    starcore_ring: {
      id: 'starcore_ring',
      name: '星核收斂指環',
      rarity: 'common',
      chapterTheme: 'ch3_void',
      price: 66,
      salvageGold: 32,
      desc: '全攻擊削韌效率 +18%，每次擊破敵人韌性回復 6% 最大生命',
      mods: { poisePct: 0.18, healOnPoiseBreakPct: 0.06 }
    },
    boss_mist_heart: {
      id: 'boss_mist_heart',
      name: '古樹靈核',
      rarity: 'legendary',
      bossExclusive: true,
      chapterId: 'ch1_mist',
      price: 180,
      salvageGold: 90,
      desc: '最大生命 +65、全傷害 +14%（加算）、破韌回復 12% 生命',
      mods: { flatHp: 65, dmgPct: 0.14, healOnPoiseBreakPct: 0.12 }
    },
    boss_forge_core: {
      id: 'boss_forge_core',
      name: '熔核重鎧',
      rarity: 'legendary',
      bossExclusive: true,
      chapterId: 'ch2_forge',
      price: 180,
      salvageGold: 90,
      desc: '減傷 +12%、蓄力傷害 +18%（加算）、熔岩減傷 +20%',
      mods: { dmgReduction: 0.12, chargeDmgPct: 0.18, lavaHazardDrPct: 0.20 }
    },
    boss_void_crown: {
      id: 'boss_void_crown',
      name: '雙契虛空冠',
      rarity: 'legendary',
      bossExclusive: true,
      chapterId: 'ch3_void',
      price: 200,
      salvageGold: 100,
      desc: '暴擊率 +15%、技能冷卻 -20%',
      mods: { critChance: 0.15, cdrPct: 0.20 }
    }
  };

  var RANDOM_EVENTS = [
    {
      id: 'mist_altar',
      title: '迷霧古祭壇',
      desc: '青綠霧氣環繞著古老石碑，碑面刻著雙人契印。觸碰祭壇可能驚動潛伏的遺跡守衛。',
      choices: [
        {
          id: 'offer_blood',
          label: '獻祭 20% 生命，祈求遺跡遺物',
          hint: '立即獲得 1 件隨機遺物；70% 機率觸發伏擊戰（額外經驗＋金幣）',
          hpCostPct: 0.20,
          rewardRelic: true,
          goldDelta: 30,
          xpBonus: 70,
          ambushChance: 0.70
        },
        {
          id: 'pry_gems',
          label: '撬取碑座金幣與結晶',
          hint: '獲得 75 金幣；65% 機率觸發伏擊戰',
          hpCostPct: 0,
          rewardRelic: false,
          goldDelta: 75,
          xpBonus: 55,
          ambushChance: 0.65
        },
        {
          id: 'meditate',
          label: '在霧泉邊短暫調息',
          hint: '回復 35% 生命並補充 1 格藥水（無伏擊）',
          healPct: 0.35,
          potionAdd: 1,
          xpBonus: 35,
          ambushChance: 0
        }
      ]
    },
    {
      id: 'cursed_cache',
      title: '藤蔓封鎖的軍械箱',
      desc: '殘破石柱下埋藏著上古探索隊的物資箱，周圍毒霧隱隱躁動。',
      choices: [
        {
          id: 'force_open',
          label: '強行斬開藤蔓取寶',
          hint: '獲得 90 金幣與 1 張額外升級卡次數；75% 機率觸發伏擊戰',
          goldDelta: 90,
          extraUpgradeDraft: 1,
          xpBonus: 75,
          ambushChance: 0.75
        },
        {
          id: 'salvage_safe',
          label: '謹慎回收外層補給',
          hint: '獲得 45 金幣並補滿藥水；30% 機率觸發伏擊戰',
          goldDelta: 45,
          potionAdd: 2,
          xpBonus: 45,
          ambushChance: 0.30
        }
      ]
    }
  ];

  var CH2_RANDOM_EVENTS = [
    {
      id: 'forge_stele',
      title: '古鍛神鑄碑',
      desc: '熾熱熔金在黑曜石碑縫隙間流淌，碑銘記載著失落的爐心淬火古法。觸動機關可能引來工坊衛兵巡查。',
      choices: [
        {
          id: 'forge_temper',
          label: '淬火換傷：獻出 18% 生命強化鍛刃',
          hint: '獲得 1 次額外升級卡＋60 金幣；無伏擊',
          hpCostPct: 0.18,
          goldDelta: 60,
          extraUpgradeDraft: 1,
          xpBonus: 75,
          ambushChance: 0
        },
        {
          id: 'forge_reforge',
          label: '重鍛換遺物：以熔爐銘文鑄造遺物',
          hint: '立即獲得 1 件熔岩主題遺物；65% 機率觸發伏擊戰',
          hpCostPct: 0.12,
          rewardRelic: true,
          preferChapterTheme: 'ch2_forge',
          goldDelta: 35,
          xpBonus: 80,
          ambushChance: 0.65
        },
        {
          id: 'forge_trial',
          label: '試煉伏擊戰：喚醒鑄碑守衛',
          hint: '必定觸發高報酬伏擊戰（110 金幣＋隨機遺物＋滿藥水）',
          hpCostPct: 0,
          rewardRelic: true,
          preferChapterTheme: 'ch2_forge',
          goldDelta: 110,
          potionAdd: 2,
          xpBonus: 95,
          ambushChance: 1.0
        }
      ]
    }
  ];

  var CH3_RANDOM_EVENTS = [
    {
      id: 'fate_astrolabe',
      title: '命運星盤古碑',
      desc: '三軸黃金星盤在黑曜高台上緩慢轉動，紫金符文映照著終焉聖殿的星命軌跡。',
      choices: [
        {
          id: 'void_sacrifice_relic',
          label: '星命獻祭：獻出 20% 生命換取史詩遺物',
          hint: '立即獲得 1 件虛空主題遺物＋45 金幣；無伏擊',
          hpCostPct: 0.20,
          rewardRelic: true,
          preferChapterTheme: 'ch3_void',
          goldDelta: 45,
          xpBonus: 85,
          ambushChance: 0
        },
        {
          id: 'void_refract_blessing',
          label: '折射星能：凝聚星界全屬性祝福',
          hint: '獲得 1 次額外升級卡＋75 金幣＋回復 25% 生命；50% 機率伏擊',
          hpCostPct: 0,
          healPct: 0.25,
          extraUpgradeDraft: 1,
          goldDelta: 75,
          xpBonus: 80,
          ambushChance: 0.50
        },
        {
          id: 'void_trial_ambush',
          label: '虛空試煉：主動迎戰星殿伏擊戰',
          hint: '必定觸發高報酬伏擊戰，獲 130 金幣＋虛空遺物＋補滿藥水',
          hpCostPct: 0,
          rewardRelic: true,
          preferChapterTheme: 'ch3_void',
          goldDelta: 130,
          potionAdd: 2,
          xpBonus: 110,
          ambushChance: 1.0
        }
      ]
    }
  ];

  var CHAPTER_RARITY_WEIGHTS = [
    { rare: 72, epic: 24, legendary: 4 },
    { rare: 36, epic: 50, legendary: 14 },
    { rare: 0, epic: 62, legendary: 38 }
  ];

  function getRerollGoldCost(rerollCount) {
    var base = NS.config.REROLL_BASE_COST || 35;
    var step = NS.config.REROLL_STEP_COST || 20;
    return base + Math.max(0, rerollCount | 0) * step;
  }

  var FALLBACK_SUPPLY_CARDS = [
    {
      id: 'fallback_max_hp',
      kind: 'fallback',
      rarity: 'rare',
      name: '遠征生命補給',
      tag: '保底戰備',
      desc: '最大生命值永久 +15% 並立即回復對應生命',
      maxStacks: 99
    },
    {
      id: 'fallback_gold_80',
      kind: 'fallback',
      rarity: 'rare',
      name: '遠征軍資金匣',
      tag: '保底戰備',
      desc: '立即獲得 +80G 金幣，用於商店遺物與補給',
      maxStacks: 99
    },
    {
      id: 'fallback_potion_shield',
      kind: 'fallback',
      rarity: 'rare',
      name: '星輝急救整備',
      tag: '保底戰備',
      desc: '立即補滿藥水充能並獲得 +70 臨時護盾',
      maxStacks: 99
    }
  ];

  // Ensure every stage card defines explicit maxStacks (3 stacks cap to prevent late-run runaway)
  (function initStageCardMaxStacks() {
    var sk = Object.keys(STAGE_CARDS);
    for (var i = 0; i < sk.length; i++) {
      var sc = STAGE_CARDS[sk[i]];
      if (!sc.maxStacks) sc.maxStacks = 3;
    }
  })();

  function countStageCardStacks(ownedList, cardId) {
    var list = ownedList || [];
    var n = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i] === cardId) n += 1;
    }
    return n;
  }

  function rollUpgradeChoices(ownedMap, count, actorRole) {
    var owned = ownedMap || {};
    var want = Math.max(1, count || 3);
    var pool = [];
    var keys = Object.keys(UPGRADE_CARDS);
    for (var i = 0; i < keys.length; i++) {
      var card = UPGRADE_CARDS[keys[i]];
      if (card.role && actorRole && card.role !== actorRole) continue;
      if (card.role && !actorRole) continue;
      var cap = card.maxStacks || card.maxLevel || 3;
      var lv = owned[card.id] || 0;
      if (lv < cap) pool.push(card);
    }
    var shuffled = NS.utils.prngShuffle(pool);
    var out = shuffled.slice(0, want).map(function (c) {
      var curLv = owned[c.id] || 0;
      var cap = c.maxStacks || c.maxLevel || 3;
      return {
        id: c.id,
        kind: 'upgrade',
        name: c.name,
        tag: c.tag,
        desc: c.desc,
        currentLevel: curLv,
        nextLevel: curLv + 1,
        maxLevel: cap,
        maxStacks: cap
      };
    });
    var fbIdx = 0;
    while (out.length < want && fbIdx < FALLBACK_SUPPLY_CARDS.length) {
      var fb = FALLBACK_SUPPLY_CARDS[fbIdx++];
      out.push({
        id: fb.id,
        kind: 'fallback',
        rarity: fb.rarity,
        name: fb.name,
        tag: fb.tag,
        desc: fb.desc,
        currentLevel: 0,
        nextLevel: 1,
        maxLevel: 1,
        maxStacks: 1
      });
    }
    return out;
  }

  function rollStageChoices(chapterIdx, weaponId, ownedList, count, rarityBoostPct) {
    var owned = ownedList || [];
    var want = Math.max(1, count || 3);
    var weights = CHAPTER_RARITY_WEIGHTS[NS.utils.clamp(chapterIdx || 0, 0, 2)];
    var rBoost = Math.max(0, Number(rarityBoostPct) || 0);
    var candidates = [];
    var keys = Object.keys(STAGE_CARDS);
    for (var i = 0; i < keys.length; i++) {
      var card = STAGE_CARDS[keys[i]];
      var cap = card.maxStacks || 3;
      var curStacks = countStageCardStacks(owned, card.id);
      if (curStacks >= cap) continue;
      if (card.weaponId && card.weaponId !== weaponId) continue;
      candidates.push(card);
    }

    var picked = [];
    var remain = candidates.slice();
    var targetCount = Math.min(want, remain.length);
    for (var p = 0; p < targetCount; p++) {
      var chosen = NS.utils.prngWeightedPick(remain, function (item) {
        var rWeight = weights[item.rarity] || 10;
        if (rBoost > 0 && (item.rarity === 'epic' || item.rarity === 'legendary')) {
          rWeight *= (1 + rBoost * 1.4);
        }
        var branchBoost = item.weaponId === weaponId ? 2.6 : 1.0;
        return rWeight * branchBoost;
      });
      if (!chosen) break;
      var curS = countStageCardStacks(owned, chosen.id);
      var capS = chosen.maxStacks || 3;
      picked.push({
        id: chosen.id,
        kind: 'stage',
        name: chosen.name,
        rarity: chosen.rarity,
        tag: chosen.tag,
        desc: chosen.desc,
        weaponId: chosen.weaponId,
        currentStacks: curS,
        nextStacks: curS + 1,
        maxStacks: capS
      });
      remain = remain.filter(function (x) { return x.id !== chosen.id; });
    }
    var fbIdx = 0;
    while (picked.length < want && fbIdx < FALLBACK_SUPPLY_CARDS.length) {
      var fb = FALLBACK_SUPPLY_CARDS[fbIdx++];
      picked.push({
        id: fb.id,
        kind: 'fallback',
        rarity: fb.rarity,
        name: fb.name,
        tag: fb.tag,
        desc: fb.desc,
        weaponId: null,
        currentStacks: 0,
        nextStacks: 1,
        maxStacks: 1
      });
    }
    return picked;
  }

  function rollRelic(opts) {
    var o = opts || {};
    var exclude = o.excludeIds || [];
    var rBoost = Math.max(0, Number(o.rarityBoostPct) || 0);
    var themeChapter = o.chapterId || (o.chapterIdx === 2 ? 'ch3_void' : (o.chapterIdx === 1 ? 'ch2_forge' : ''));
    var pool = [];
    var keys = Object.keys(RELICS);
    for (var i = 0; i < keys.length; i++) {
      var r = RELICS[keys[i]];
      if (r.bossExclusive && !o.allowBoss) continue;
      if (exclude.indexOf(r.id) !== -1) continue;
      pool.push(r);
    }
    if (!pool.length) {
      for (var j = 0; j < keys.length; j++) {
        if (!RELICS[keys[j]].bossExclusive) pool.push(RELICS[keys[j]]);
      }
    }
    if (pool.length > 1 && (rBoost > 0 || themeChapter)) {
      return NS.utils.prngWeightedPick(pool, function (item) {
        var w = (rBoost > 0 && (item.rarity === 'epic' || item.rarity === 'legendary')) ? (1 + rBoost * 1.5) : 1.0;
        if (themeChapter && item.chapterTheme === themeChapter) w *= 3.2;
        return w;
      });
    }
    return NS.utils.prngPick(pool);
  }

  function rollRelicChoices(ownedRelics, count, opts) {
    var o = opts || {};
    var want = Math.max(1, count || 3);
    var used = (ownedRelics || []).slice();
    var out = [];
    for (var i = 0; i < want; i++) {
      var pick = rollRelic({
        excludeIds: used,
        allowBoss: !!o.allowBoss,
        rarityBoostPct: o.rarityBoostPct || 0,
        chapterIdx: o.chapterIdx,
        chapterId: o.chapterId
      });
      if (!pick) break;
      used.push(pick.id);
      out.push({
        id: pick.id,
        name: pick.name,
        rarity: pick.rarity || 'rare',
        desc: pick.desc,
        mods: pick.mods
      });
    }
    return out;
  }

  function rollShopStock(chapterIdx, weaponId, ownedRelics, ownedStageCards, opts) {
    var o = opts || {};
    var disc = NS.utils.clamp(Number(o.discountPct) || 0, 0, 0.35);
    var rBoost = Math.max(0, Number(o.rarityBoostPct) || 0);
    var themeCh = o.chapterId || (chapterIdx === 2 ? 'ch3_void' : (chapterIdx === 1 ? 'ch2_forge' : ''));
    var chEsc = (NS.data && NS.data.chapters && NS.data.chapters.getChapterEscalation)
      ? NS.data.chapters.getChapterEscalation(themeCh || chapterIdx || 0)
      : { shopPriceMult: (chapterIdx >= 2 ? 1.75 : (chapterIdx === 1 ? 1.35 : 1.0)) };
    var priceTierMult = chEsc.shopPriceMult || 1.0;
    function tierBase(basePrice) {
      return Math.max(15, Math.round(basePrice * priceTierMult));
    }
    function applyDisc(basePrice) {
      var scaled = tierBase(basePrice);
      return Math.max(15, Math.round(scaled * (1 - disc)));
    }
    var stock = [];
    var usedRelicIds = (ownedRelics || []).slice();
    // Chapter 2 & Chapter 3 shops guarantee at least 1 unowned chapter-themed relic when available
    if (themeCh === 'ch2_forge' || themeCh === 'ch3_void') {
      var chKeys = themeCh === 'ch3_void'
        ? ['astral_hourglass', 'void_refract_cloak', 'weaver_rift_prism', 'starcore_ring']
        : ['obsidian_hearth', 'forged_counter_bracer', 'ember_whetstone', 'molten_striders'];
      var availCh = chKeys.filter(function (k) { return usedRelicIds.indexOf(k) === -1 && RELICS[k]; });
      if (availCh.length > 0) {
        var featuredId = NS.utils.prngPick(availCh);
        var fRelic = RELICS[featuredId];
        if (fRelic) {
          usedRelicIds.push(fRelic.id);
          stock.push({
            type: 'relic',
            id: fRelic.id,
            name: fRelic.name,
            rarity: fRelic.rarity,
            desc: fRelic.desc,
            price: applyDisc(fRelic.price),
            origPrice: tierBase(fRelic.price),
            basePrice: fRelic.price,
            priceTierMult: priceTierMult,
            sold: false
          });
        }
      }
    }
    while (stock.length < 3) {
      var relic = rollRelic({ excludeIds: usedRelicIds, allowBoss: false, rarityBoostPct: rBoost, chapterIdx: chapterIdx, chapterId: themeCh });
      if (!relic) break;
      usedRelicIds.push(relic.id);
      stock.push({
        type: 'relic',
        id: relic.id,
        name: relic.name,
        rarity: relic.rarity,
        desc: relic.desc,
        price: applyDisc(relic.price),
        origPrice: tierBase(relic.price),
        basePrice: relic.price,
        priceTierMult: priceTierMult,
        sold: false
      });
    }
    var cardChoices = rollStageChoices(chapterIdx, weaponId, ownedStageCards, 1, rBoost).filter(function (c) { return c.kind === 'stage'; });
    if (cardChoices.length > 0) {
      var sc = cardChoices[0];
      var baseCardPrice = sc.rarity === 'legendary' ? 135 : (sc.rarity === 'epic' ? 95 : 65);
      stock.push({
        type: 'stage_card',
        id: sc.id,
        name: sc.name,
        rarity: sc.rarity,
        desc: sc.desc,
        price: applyDisc(baseCardPrice),
        origPrice: tierBase(baseCardPrice),
        basePrice: baseCardPrice,
        priceTierMult: priceTierMult,
        sold: false
      });
    }
    stock.push({
      type: 'service_heal',
      id: 'shop_heal_potion',
      name: themeCh === 'ch3_void' ? '星輝修補 · 回血 50% 與滿藥水' : (themeCh === 'ch2_forge' ? '淬火修補 · 回血 50% 與滿藥水' : '秘泉修補 · 回血 50% 與滿藥水'),
      rarity: 'common',
      desc: '立即回復 50% 最大生命並將藥水充能補滿',
      price: applyDisc(45),
      origPrice: tierBase(45),
      basePrice: 45,
      priceTierMult: priceTierMult,
      sold: false
    });
    return stock;
  }

  function rollRandomEvent(chapterId) {
    if (chapterId === 'ch3_void' && CH3_RANDOM_EVENTS.length > 0) {
      var ev3 = NS.utils.prngPick(CH3_RANDOM_EVENTS);
      return ev3 || CH3_RANDOM_EVENTS[0];
    }
    if (chapterId === 'ch2_forge' && CH2_RANDOM_EVENTS.length > 0) {
      var ev2 = NS.utils.prngPick(CH2_RANDOM_EVENTS);
      return ev2 || CH2_RANDOM_EVENTS[0];
    }
    var ev = NS.utils.prngPick(RANDOM_EVENTS);
    return ev || RANDOM_EVENTS[0];
  }

  NS.data.cards = {
    upgradeCards: UPGRADE_CARDS,
    stageCards: STAGE_CARDS,
    fallbackSupplyCards: FALLBACK_SUPPLY_CARDS,
    countStageCardStacks: countStageCardStacks,
    relics: RELICS,
    ch2RelicIds: ['obsidian_hearth', 'forged_counter_bracer', 'ember_whetstone', 'molten_striders'],
    ch3RelicIds: ['astral_hourglass', 'void_refract_cloak', 'weaver_rift_prism', 'starcore_ring'],
    events: RANDOM_EVENTS,
    ch2Events: CH2_RANDOM_EVENTS,
    ch3Events: CH3_RANDOM_EVENTS,
    getRerollGoldCost: getRerollGoldCost,
    rollUpgradeChoices: rollUpgradeChoices,
    rollStageChoices: rollStageChoices,
    rollRelic: rollRelic,
    rollRelicChoices: rollRelicChoices,
    rollShopStock: rollShopStock,
    rollRandomEvent: rollRandomEvent
  };
})();
