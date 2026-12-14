(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.data) {
    throw new Error('config.js must load before data-meta.js');
  }

  var ALL_CHAPTER_IDS = ['ch1_mist', 'ch2_forge', 'ch3_void'];
  var T1_COSTS = [25, 45, 70, 100, 140]; // Sum = 380
  var T2_COSTS = [60, 110, 180];         // Sum = 350
  var T3_COSTS = [90, 160, 260];         // Sum = 510

  // ==================== 1. 三種局外職業導向貨幣 ====================
  var CURRENCIES = {
    crystal: { id: 'crystal', name: '契印結晶', shortName: '結晶', treeId: 'common', colorHex: '#38bdf8' },
    melee_seal: { id: 'melee_seal', name: '戰鋒徽印', shortName: '戰鋒', treeId: 'melee', colorHex: '#fb923c' },
    ranged_glyph: { id: 'ranged_glyph', name: '弦羽秘紋', shortName: '弦羽', treeId: 'ranged', colorHex: '#4ade80' }
  };

  // ==================== 2. 垂直三層雙流派三樹天賦 ====================
  var TREES = [
    {
      id: 'common',
      name: '共通契印樹',
      shortName: '共通樹',
      themeClass: 'is-tree-common',
      currencyId: 'crystal',
      currencyName: '契印結晶',
      archetype: null,
      desc: '全職業通用！任何角色出戰皆可取得「契印結晶」，強化基礎盤底、探索機能與 2 選 1 終極契印。',
      nodes: [
        // Tier 1 (gate 0, Lv.5)
        {
          id: 'com_t1_hp',
          treeId: 'common',
          tier: 1,
          currencyId: 'crystal',
          name: '堅韌體魄',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '基礎最大生命 +6% / 級',
          perLevelText: '+6% 最大生命',
          perLevel: { hpPct: 0.06 }
        },
        {
          id: 'com_t1_potion',
          treeId: 'common',
          tier: 1,
          currencyId: 'crystal',
          name: '秘藥淬鍊',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '藥水回復量 +8% / 級',
          perLevelText: '+8% 藥水回血',
          perLevel: { potionHealPct: 0.08 }
        },
        {
          id: 'com_t1_gold',
          treeId: 'common',
          tier: 1,
          currencyId: 'crystal',
          name: '遠征盤纏',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '每局開局初始金幣 +20 / 級',
          perLevelText: '+20 開局金幣',
          perLevel: { startGold: 20 }
        },
        {
          id: 'com_t1_revive',
          treeId: 'common',
          tier: 1,
          currencyId: 'crystal',
          name: '迅捷救援',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '救援速度 +10% / 級、被救起無敵 +0.3s / 級',
          perLevelText: '+10% 救援/+0.3s 無敵',
          perLevel: { reviveSpeedPct: 0.10, reviveInvulnSec: 0.3 }
        },
        // Tier 2 (gate >= 5 pts in common, Lv.3)
        {
          id: 'com_t2_reroll',
          treeId: 'common',
          tier: 2,
          currencyId: 'crystal',
          name: '命運重骰',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: null,
          desc: '每局通關卡免費重骰 +1 次 / 級',
          perLevelText: '+1 免費重骰',
          perLevel: { bonusFreeReroll: 1 }
        },
        {
          id: 'com_t2_discount',
          treeId: 'common',
          tier: 2,
          currencyId: 'crystal',
          name: '行商交情',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: null,
          desc: '商店價格折扣 5% / 級',
          perLevelText: '-5% 商店價格',
          perLevel: { shopDiscountPct: 0.05 }
        },
        {
          id: 'com_t2_rarity',
          treeId: 'common',
          tier: 2,
          currencyId: 'crystal',
          name: '秘寶慧眼',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: null,
          desc: '稀有／史詩卡與遺物出現權重 +8% / 級',
          perLevelText: '+8% 稀有度權重',
          perLevel: { rarityBoostPct: 0.08 }
        },
        // Tier 3 (gate >= 10 pts in common, 2-pick-1 keystone, Lv.3)
        {
          id: 'com_t3_oath',
          treeId: 'common',
          tier: 3,
          currencyId: 'crystal',
          name: '不屈誓約',
          keystoneGroup: 'common_t3',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 10,
          weaponId: null,
          desc: '每房開局獲得最大生命 12%/20%/28% 護盾；Lv.3 附每局 1 次免死（留 1HP＋1.5s 無敵）',
          levelTexts: ['進房 12% 生命護盾', '進房 20% 生命護盾', '進房 28% 生命護盾＋每局 1 次免死'],
          tierValues: [0.12, 0.20, 0.28]
        },
        {
          id: 'com_t3_resonance',
          treeId: 'common',
          tier: 3,
          currencyId: 'crystal',
          name: '雙契共鳴',
          keystoneGroup: 'common_t3',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 10,
          weaponId: null,
          desc: '距隊友 <= 8m 或觸發破韌／元素聯動後 5 秒內，雙方獲 +8%/14%/20% 加算增傷與冷卻加速',
          levelTexts: ['共鳴 +8% 增傷與冷卻加速', '共鳴 +14% 增傷與冷卻加速', '共鳴 +20% 增傷與冷卻加速'],
          tierValues: [0.08, 0.14, 0.20]
        }
      ]
    },
    {
      id: 'melee',
      name: '近戰戰鋒樹',
      shortName: '近戰樹',
      themeClass: 'is-tree-melee',
      currencyId: 'melee_seal',
      currencyName: '戰鋒徽印',
      archetype: 'melee',
      desc: '僅使用近戰武器出戰取得「戰鋒徽印」。第 1 層全近戰共通；第 2 層 3 選 1 武器分支直接切換免重洗；第 3 層 2 選 1 流派專精。',
      nodes: [
        // Tier 1 (all 3 melee weapons)
        {
          id: 'mel_t1_atk',
          treeId: 'melee',
          tier: 1,
          currencyId: 'melee_seal',
          name: '重鋒鍛造',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '近戰加算攻擊力 +4% / 級（併入加算池）',
          perLevelText: '+4% 近戰攻擊',
          perLevel: { dmgPct: 0.04 }
        },
        {
          id: 'mel_t1_dr',
          treeId: 'melee',
          tier: 1,
          currencyId: 'melee_seal',
          name: '鐵壁護甲',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '近戰全傷害減免 +2.5% / 級',
          perLevelText: '+2.5% 近戰減傷',
          perLevel: { dmgReduction: 0.025 }
        },
        {
          id: 'mel_t1_swift',
          treeId: 'melee',
          tier: 1,
          currencyId: 'melee_seal',
          name: '疾風步法',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '閃避冷卻縮減 +5% / 級、近戰攻速 +2.5% / 級',
          perLevelText: '-5% 閃避CD/+2.5% 攻速',
          perLevel: { dodgeCdrPct: 0.05, atkSpeedPct: 0.025 }
        },
        // Tier 2 (3-pick-1 weapon branch, gate >= 5 pts in melee T1)
        {
          id: 'mel_t2_shield',
          treeId: 'melee',
          tier: 2,
          currencyId: 'melee_seal',
          name: '聖盾熟練',
          weaponLabel: '劍盾分支',
          keystoneGroup: 'melee_t2',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: 'melee_shield',
          desc: '裝備劍盾時生效：舉盾／格擋減傷 +6%/級、盾擊削韌 +12%/級',
          perLevelText: '+6% 格擋減傷/+12% 盾擊削韌',
          perLevel: { shieldBlockDrBonus: 0.06, poisePct: 0.12 }
        },
        {
          id: 'mel_t2_greatsword',
          treeId: 'melee',
          tier: 2,
          currencyId: 'melee_seal',
          name: '重刃蓄勢',
          weaponLabel: '大劍分支',
          keystoneGroup: 'melee_t2',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: 'melee_greatsword',
          desc: '裝備大劍時生效：蓄力速度 +8%/級、重擊與蓄力削韌 +12%/級',
          perLevelText: '+8% 蓄力加速/+12% 重擊削韌',
          perLevel: { chargeSpeedPct: 0.08, poisePct: 0.12 }
        },
        {
          id: 'mel_t2_dualblade',
          treeId: 'melee',
          tier: 2,
          currencyId: 'melee_seal',
          name: '影刃迅捷',
          weaponLabel: '雙劍分支',
          keystoneGroup: 'melee_t2',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: 'melee_dualblade',
          desc: '裝備雙劍時生效：暴擊率 +4%/級、連斬攻速 +6%/級',
          perLevelText: '+4% 暴擊/+6% 連斬攻速',
          perLevel: { critChance: 0.04, atkSpeedPct: 0.06 }
        },
        // Tier 3 (2-pick-1 per weapon, gate >= 9 total pts in melee AND matching T2 >= 1)
        {
          id: 'mel_t3_sh_thorns',
          treeId: 'melee',
          tier: 3,
          currencyId: 'melee_seal',
          name: '荊棘反傷流',
          keystoneGroup: 'melee_t3',
          reqParentId: 'mel_t2_shield',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'melee_shield',
          desc: '格擋／受擊觸發周身聖光反傷（24/40/58 傷害＋拉仇恨），並額外提升格擋穩固度',
          levelTexts: ['反傷 24＋嘲諷 3.5s', '反傷 40＋嘲諷 4.5s', '反傷 58＋嘲諷 5.5s'],
          tierValues: [24, 40, 58]
        },
        {
          id: 'mel_t3_sh_aegis',
          treeId: 'melee',
          tier: 3,
          currencyId: 'melee_seal',
          name: '聖光援護流',
          keystoneGroup: 'melee_t3',
          reqParentId: 'mel_t2_shield',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'melee_shield',
          desc: '盾擊與 Q/E 聖光震波半徑 +20%/32%/45%，並同時給予隊友 55/85/120 點聖光護盾',
          levelTexts: ['波幅 +20%｜隊友護盾 55', '波幅 +32%｜隊友護盾 85', '波幅 +45%｜隊友護盾 120'],
          tierValues: [55, 85, 120]
        },
        {
          id: 'mel_t3_gs_shatter',
          treeId: 'melee',
          tier: 3,
          currencyId: 'melee_seal',
          name: '碎甲破韌流',
          keystoneGroup: 'melee_t3',
          reqParentId: 'mel_t2_greatsword',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'melee_greatsword',
          desc: '蓄力破韌大幅提升（+24%/40%/58%），破韌瞬間對目標引爆最大生命 6%/9%/12% 碎甲爆發傷',
          levelTexts: ['蓄力削韌 +24%｜破韌 6% 生命爆傷', '蓄力削韌 +40%｜破韌 9% 生命爆傷', '蓄力削韌 +58%｜破韌 12% 生命爆傷'],
          tierValues: [0.06, 0.09, 0.12]
        },
        {
          id: 'mel_t3_gs_inferno',
          treeId: 'melee',
          tier: 3,
          currencyId: 'melee_seal',
          name: '熔焰焚地流',
          keystoneGroup: 'melee_t3',
          reqParentId: 'mel_t2_greatsword',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'melee_greatsword',
          desc: '技能與第 3 擊擴大燃燒區域 +22%/36%/50%、延長灼燒 +1.5/2.5/3.5s，疊滿引爆熔焰爆破',
          levelTexts: ['燃燒域 +22%｜+1.5s 灼燒引爆', '燃燒域 +36%｜+2.5s 灼燒引爆', '燃燒域 +50%｜+3.5s 熾焰核爆'],
          tierValues: [1, 2, 3]
        },
        {
          id: 'mel_t3_db_vamp',
          treeId: 'melee',
          tier: 3,
          currencyId: 'melee_seal',
          name: '嗜血暴擊流',
          keystoneGroup: 'melee_t3',
          reqParentId: 'mel_t2_dualblade',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'melee_dualblade',
          desc: '暴擊回復造成傷害的 9%/14%/20% 生命（小數累積保底，溢補轉血盾最高 30% 最大生命），閃避後 1.8s 暴擊率 +25%',
          levelTexts: ['暴擊吸血 9%＋閃避暴擊銜接', '暴擊吸血 14%＋閃避暴擊銜接', '暴擊吸血 20%＋閃避暴擊銜接'],
          tierValues: [0.09, 0.14, 0.20]
        },
        {
          id: 'mel_t3_db_shadow',
          treeId: 'melee',
          tier: 3,
          currencyId: 'melee_seal',
          name: '影步連斬流',
          keystoneGroup: 'melee_t3',
          reqParentId: 'mel_t2_dualblade',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'melee_dualblade',
          desc: '第 3–5 擊與閃避後連斬附加流血（每秒 16/26/38）並立即縮減 Q/E 技能冷卻 0.35/0.55/0.8s',
          levelTexts: ['流血 16/s｜技能 CD -0.35s', '流血 26/s｜技能 CD -0.55s', '流血 38/s｜技能 CD -0.80s'],
          tierValues: [0.35, 0.55, 0.80]
        }
      ]
    },
    {
      id: 'ranged',
      name: '遠程弦羽樹',
      shortName: '遠程樹',
      themeClass: 'is-tree-ranged',
      currencyId: 'ranged_glyph',
      currencyName: '弦羽秘紋',
      archetype: 'ranged',
      desc: '僅使用遠程武器出戰取得「弦羽秘紋」。第 1 層全遠程共通；第 2 層 3 選 1 武器分支直接切換免重洗；第 3 層 2 選 1 流派專精。',
      nodes: [
        // Tier 1 (all 3 ranged weapons)
        {
          id: 'rng_t1_atk',
          treeId: 'ranged',
          tier: 1,
          currencyId: 'ranged_glyph',
          name: '鷹眼校準',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '遠程加算攻擊力 +4% / 級（併入加算池）',
          perLevelText: '+4% 遠程攻擊',
          perLevel: { dmgPct: 0.04 }
        },
        {
          id: 'rng_t1_agile',
          treeId: 'ranged',
          tier: 1,
          currencyId: 'ranged_glyph',
          name: '輕靈步履',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '移動速度 +3% / 級、閃避距離強化 +8% / 級',
          perLevelText: '+3% 移速/+8% 閃避距離',
          perLevel: { moveSpeedPct: 0.03, dodgeDistPct: 0.08 }
        },
        {
          id: 'rng_t1_cycle',
          treeId: 'ranged',
          tier: 1,
          currencyId: 'ranged_glyph',
          name: '靈能循環',
          maxLevel: 5,
          costs: T1_COSTS,
          gatePts: 0,
          weaponId: null,
          desc: '蓄力速度 +4% / 級、技能冷卻縮減 +3% / 級',
          perLevelText: '+4% 蓄力/-3% 技能CD',
          perLevel: { chargeSpeedPct: 0.04, cdrPct: 0.03 }
        },
        // Tier 2 (3-pick-1 weapon branch, gate >= 5 pts in ranged T1)
        {
          id: 'rng_t2_longbow',
          treeId: 'ranged',
          tier: 2,
          currencyId: 'ranged_glyph',
          name: '貫風拉弦',
          weaponLabel: '長弓分支',
          keystoneGroup: 'ranged_t2',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: 'ranged_longbow',
          desc: '裝備長弓時生效：滿蓄力箭傷 +8%/級（加算）、貫穿次數 +1/級',
          perLevelText: '+8% 蓄力箭傷/+1 貫穿',
          perLevel: { chargeDmgPct: 0.08, pierceBonus: 1 }
        },
        {
          id: 'rng_t2_crossbow',
          treeId: 'ranged',
          tier: 2,
          currencyId: 'ranged_glyph',
          name: '速射機括',
          weaponLabel: '連弩分支',
          keystoneGroup: 'ranged_t2',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: 'ranged_crossbow',
          desc: '裝備連弩時生效：射速 +6%/級、超載雙持時長 +0.6s/級',
          perLevelText: '+6% 射速/+0.6s 雙持續航',
          perLevel: { atkSpeedPct: 0.06, overdriveSecBonus: 0.6 }
        },
        {
          id: 'rng_t2_magicbow',
          treeId: 'ranged',
          tier: 2,
          currencyId: 'ranged_glyph',
          name: '秘法導流',
          weaponLabel: '魔弓分支',
          keystoneGroup: 'ranged_t2',
          maxLevel: 3,
          costs: T2_COSTS,
          gatePts: 5,
          weaponId: 'ranged_magicbow',
          desc: '裝備魔弓時生效：彈射次數 +1/級、異常狀態觸發與持續 +15%/級',
          perLevelText: '+1 彈射/+15% 異常效能',
          perLevel: { bonusBounces: 1, statusProcPct: 0.15 }
        },
        // Tier 3 (2-pick-1 per weapon, gate >= 9 total pts in ranged AND matching T2 >= 1)
        {
          id: 'rng_t3_lb_sniper',
          treeId: 'ranged',
          tier: 3,
          currencyId: 'ranged_glyph',
          name: '極遠狙擊流',
          keystoneGroup: 'ranged_t3',
          reqParentId: 'rng_t2_longbow',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'ranged_longbow',
          desc: '距離目標越遠暴擊率（最高 +14%/22%/32%）與暴傷（+20%/35%/50%）越高，滿蓄力附加 5s 破甲',
          levelTexts: ['遠距 +14% 暴率/+20% 暴傷＋破甲', '遠距 +22% 暴率/+35% 暴傷＋破甲', '遠距 +32% 暴率/+50% 暴傷＋破甲'],
          tierValues: [1, 2, 3]
        },
        {
          id: 'rng_t3_lb_starfall',
          treeId: 'ranged',
          tier: 3,
          currencyId: 'ranged_glyph',
          name: '星落箭雨流',
          keystoneGroup: 'ranged_t3',
          reqParentId: 'rng_t2_longbow',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'ranged_longbow',
          desc: 'E 箭雨持續 +1.0/1.8/2.6s、箭量密度 +18%/30%/42%、命中附 2.5s 緩速且 E 冷卻縮減 12%/20%/28%',
          levelTexts: ['箭雨 +1.0s｜緩速｜CD -12%', '箭雨 +1.8s｜箭量 +30%｜CD -20%', '箭雨 +2.6s｜箭量 +42%｜CD -28%'],
          tierValues: [1, 2, 3]
        },
        {
          id: 'rng_t3_cb_turret',
          treeId: 'ranged',
          tier: 3,
          currencyId: 'ranged_glyph',
          name: '陣地砲台流',
          keystoneGroup: 'ranged_t3',
          reqParentId: 'rng_t2_crossbow',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'ranged_crossbow',
          desc: '強化砲台射速 +18%/32%/45%、續航 +3/5/8s；Lv.3 解鎖場上同時存在 2 座砲台',
          levelTexts: ['砲台射速 +18%｜+3s 續航', '砲台射速 +32%｜+5s 續航', '砲台射速 +45%｜同時存在 2 座砲台'],
          tierValues: [1, 2, 3]
        },
        {
          id: 'rng_t3_cb_barrage',
          treeId: 'ranged',
          tier: 3,
          currencyId: 'ranged_glyph',
          name: '雙持傾瀉流',
          keystoneGroup: 'ranged_t3',
          reqParentId: 'rng_t2_crossbow',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'ranged_crossbow',
          desc: '強化 E 雙持射速 +15%/26%/38%，每 5/4/3 發附加爆裂弩彈並回復閃避能量 0.15/0.25/0.35s',
          levelTexts: ['E 射速 +15%｜每 5 發爆裂＋回閃避', 'E 射速 +26%｜每 4 發爆裂＋回閃避', 'E 射速 +38%｜每 3 發爆裂＋回閃避'],
          tierValues: [1, 2, 3]
        },
        {
          id: 'rng_t3_mb_vortex',
          treeId: 'ranged',
          tier: 3,
          currencyId: 'ranged_glyph',
          name: '星陣漩渦流',
          keystoneGroup: 'ranged_t3',
          reqParentId: 'rng_t2_magicbow',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'ranged_magicbow',
          desc: 'Q 漩渦半徑 +18%/30%/42% 與引力強化、持續疊加易傷，結束時引爆星爆範圍重擊',
          levelTexts: ['漩渦 +18%｜疊易傷｜星爆 55', '漩渦 +30%｜疊易傷｜星爆 85', '漩渦 +42%｜疊易傷｜星爆 120'],
          tierValues: [55, 85, 120]
        },
        {
          id: 'rng_t3_mb_storm',
          treeId: 'ranged',
          tier: 3,
          currencyId: 'ranged_glyph',
          name: '雷鏈印記流',
          keystoneGroup: 'ranged_t3',
          reqParentId: 'rng_t2_magicbow',
          maxLevel: 3,
          costs: T3_COSTS,
          gatePts: 9,
          weaponId: 'ranged_magicbow',
          desc: '普攻與 E 連鎖閃電彈射 +1/2/3 次，疊滿 3 層秘法印記立即引爆連鎖雷暴',
          levelTexts: ['雷鏈 +1 跳｜3 印記引爆雷暴', '雷鏈 +2 跳｜3 印記引爆高壓雷暴', '雷鏈 +3 跳｜3 印記引爆終極雷暴'],
          tierValues: [1, 2, 3]
        }
      ]
    }
  ];

  var TALENTS = {};
  var TALENT_IDS = [];
  var TREE_MAP = {};
  for (var ti = 0; ti < TREES.length; ti++) {
    TREE_MAP[TREES[ti].id] = TREES[ti];
    var tNodes = TREES[ti].nodes;
    for (var ni = 0; ni < tNodes.length; ni++) {
      TALENTS[tNodes[ni].id] = tNodes[ni];
      TALENT_IDS.push(tNodes[ni].id);
    }
  }

  // ==================== 3. 18 套武器分支專精 Skin（6×3）＋ 預設外觀 ＋ 難度 III 通用武器光效 ====================
  var SKINS = {
    skin_default: {
      id: 'skin_default',
      weaponId: null,
      tier: 0,
      name: '雙契見習',
      tag: '預設外觀',
      desc: '營火遠征隊標準配備，保留自訂服裝主色與武器本色。',
      reqDiff: 0,
      reqCount: 0,
      armorHex: '#cbd5e1',
      outfitOverride: null,
      capeHex: null,
      capeTrimHex: '#f5c542',
      capeTrimGlow: 0.0,
      weaponRuneHex: null,
      weaponRuneGlow: 0.0
    },
    // --- 劍盾（melee_shield）3 階 ---
    skin_sh_t1: {
      id: 'skin_sh_t1', weaponId: 'melee_shield', tier: 1,
      name: '翠林壁壘衛士', tag: '難度 I 第一章通關',
      desc: '墨翠鋼甲與翡翠符文盾緣，象徵初破迷霧遺跡的鐵壁騎士。',
      reqDiff: 1, reqCount: 1, reqChapterId: 'ch1_mist',
      armorHex: '#a7c4b5', outfitOverride: '#1e4d3c', capeHex: '#153a2d',
      capeTrimHex: '#4ade80', capeTrimGlow: 0.72, weaponRuneHex: '#4ade80', weaponRuneGlow: 0.80
    },
    skin_sh_t2: {
      id: 'skin_sh_t2', weaponId: 'melee_shield', tier: 2,
      name: '晨曦白銀聖盾', tag: '難度 I 全三章通關',
      desc: '聖殿白銀鎧甲綴晨曦金邊披風，盾面流轉潔白神聖光紋。',
      reqDiff: 1, reqCount: 3,
      armorHex: '#f1f5f9', outfitOverride: '#6b4f1d', capeHex: '#7c5c1f',
      capeTrimHex: '#fde047', capeTrimGlow: 0.85, weaponRuneHex: '#ffe082', weaponRuneGlow: 0.90
    },
    skin_sh_t3: {
      id: 'skin_sh_t3', weaponId: 'melee_shield', tier: 3,
      name: '熾陽審判聖騎', tag: '難度 II 全三章通關',
      desc: '尊榮曜金重鎧與赤金聖焰披風，劍盾燃起不滅審判光輝。',
      reqDiff: 2, reqCount: 3,
      armorHex: '#fef08a', outfitOverride: '#7f1d1d', capeHex: '#5c1414',
      capeTrimHex: '#fb923c', capeTrimGlow: 0.95, weaponRuneHex: '#fbbf24', weaponRuneGlow: 1.0
    },
    // --- 大劍（melee_greatsword）3 階 ---
    skin_gs_t1: {
      id: 'skin_gs_t1', weaponId: 'melee_greatsword', tier: 1,
      name: '黑鐵裂石者', tag: '難度 I 第一章通關',
      desc: '黑曜鍛鋼肩甲搭琥珀火邊戰袍，巨刃烙印迷霧破岩紋路。',
      reqDiff: 1, reqCount: 1, reqChapterId: 'ch1_mist',
      armorHex: '#64748b', outfitOverride: '#452218', capeHex: '#2f1610',
      capeTrimHex: '#f97316', capeTrimGlow: 0.74, weaponRuneHex: '#fb923c', weaponRuneGlow: 0.84
    },
    skin_gs_t2: {
      id: 'skin_gs_t2', weaponId: 'melee_greatsword', tier: 2,
      name: '熔岩處刑泰坦', tag: '難度 I 全三章通關',
      desc: '赤紅熔岩戰甲與熾橙裂紋披風，巨劍刃鋒隱隱湧動爐火。',
      reqDiff: 1, reqCount: 3,
      armorHex: '#475569', outfitOverride: '#6b1c14', capeHex: '#4a110c',
      capeTrimHex: '#ff6d00', capeTrimGlow: 0.88, weaponRuneHex: '#ff5722', weaponRuneGlow: 0.94
    },
    skin_gs_t3: {
      id: 'skin_gs_t3', weaponId: 'melee_greatsword', tier: 3,
      name: '焚天滅世霸王', tag: '難度 II 全三章通關',
      desc: '深淵黑金龍鎧配猩紅熾炎流邊，揮斬間傾瀉太陽餘燼符光。',
      reqDiff: 2, reqCount: 3,
      armorHex: '#334155', outfitOverride: '#3b0a18', capeHex: '#240610',
      capeTrimHex: '#f43f5e', capeTrimGlow: 0.98, weaponRuneHex: '#ff3d00', weaponRuneGlow: 1.0
    },
    // --- 雙劍（melee_dualblade）3 階 ---
    skin_db_t1: {
      id: 'skin_db_t1', weaponId: 'melee_dualblade', tier: 1,
      name: '霧影夜行刃', tag: '難度 I 第一章通關',
      desc: '深藍夜行輕甲搭寒青披風邊，雙刃映出冰冷霧光。',
      reqDiff: 1, reqCount: 1, reqChapterId: 'ch1_mist',
      armorHex: '#94a3b8', outfitOverride: '#1b2b44', capeHex: '#121f33',
      capeTrimHex: '#38bdf8', capeTrimGlow: 0.75, weaponRuneHex: '#38d9ff', weaponRuneGlow: 0.85
    },
    skin_db_t2: {
      id: 'skin_db_t2', weaponId: 'melee_dualblade', tier: 2,
      name: '銀霜幻影刺客', tag: '難度 I 全三章通關',
      desc: '月白寒銀甲冑與極光青紋披風，刃鋒凝結極霜電芒。',
      reqDiff: 1, reqCount: 3,
      armorHex: '#e2e8f0', outfitOverride: '#223859', capeHex: '#172740',
      capeTrimHex: '#22d3ee', capeTrimGlow: 0.88, weaponRuneHex: '#67e8f9', weaponRuneGlow: 0.94
    },
    skin_db_t3: {
      id: 'skin_db_t3', weaponId: 'melee_dualblade', tier: 3,
      name: '猩紅月蝕修羅', tag: '難度 II 全三章通關',
      desc: '暗夜玄甲鑲血月霓紅光紋，雙劍綻放猩紅收割符印。',
      reqDiff: 2, reqCount: 3,
      armorHex: '#312e45', outfitOverride: '#4c1026', capeHex: '#2e0817',
      capeTrimHex: '#fb7185', capeTrimGlow: 0.96, weaponRuneHex: '#f43f5e', weaponRuneGlow: 1.0
    },
    // --- 長弓（ranged_longbow）3 階 ---
    skin_lb_t1: {
      id: 'skin_lb_t1', weaponId: 'ranged_longbow', tier: 1,
      name: '翠霧遊俠長', tag: '難度 I 第一章通關',
      desc: '深森獵裝配新葉微光披風，弓臂刻滿自然疾風紋。',
      reqDiff: 1, reqCount: 1, reqChapterId: 'ch1_mist',
      armorHex: '#b7d4c4', outfitOverride: '#1e4a35', capeHex: '#153626',
      capeTrimHex: '#4ade80', capeTrimGlow: 0.72, weaponRuneHex: '#7cf29c', weaponRuneGlow: 0.82
    },
    skin_lb_t2: {
      id: 'skin_lb_t2', weaponId: 'ranged_longbow', tier: 2,
      name: '月桂星矢射手', tag: '難度 I 全三章通關',
      desc: '翠玉銀甲綴月白光邊披風，拉弦時流轉星辰輝芒。',
      reqDiff: 1, reqCount: 3,
      armorHex: '#dbeafe', outfitOverride: '#164e63', capeHex: '#0e3a4a',
      capeTrimHex: '#6ee7b7', capeTrimGlow: 0.86, weaponRuneHex: '#34d399', weaponRuneGlow: 0.92
    },
    skin_lb_t3: {
      id: 'skin_lb_t3', weaponId: 'ranged_longbow', tier: 3,
      name: '天穹極星獵皇', tag: '難度 II 全三章通關',
      desc: '白金蒼穹禮裝與霓金星紋披風，箭鋒凝結天界貫星光焰。',
      reqDiff: 2, reqCount: 3,
      armorHex: '#f8fafc', outfitOverride: '#1e3a5f', capeHex: '#132742',
      capeTrimHex: '#fde047', capeTrimGlow: 0.96, weaponRuneHex: '#a7f3d0', weaponRuneGlow: 1.0
    },
    // --- 機關連弩（ranged_crossbow）3 階 ---
    skin_cb_t1: {
      id: 'skin_cb_t1', weaponId: 'ranged_crossbow', tier: 1,
      name: '銅齒機巧工匠', tag: '難度 I 第一章通關',
      desc: '古銅皮革工裝配琥珀金邊披風，連弩齒輪透出暖橘微光。',
      reqDiff: 1, reqCount: 1, reqChapterId: 'ch1_mist',
      armorHex: '#d6b482', outfitOverride: '#5a3a22', capeHex: '#3e2616',
      capeTrimHex: '#fbbf24', capeTrimGlow: 0.74, weaponRuneHex: '#ffb74d', weaponRuneGlow: 0.82
    },
    skin_cb_t2: {
      id: 'skin_cb_t2', weaponId: 'ranged_crossbow', tier: 2,
      name: '黃金商會砲手', tag: '難度 I 全三章通關',
      desc: '緋紅絲絨大衣與純金紋邊，連弩與機括鍍上輝金光澤。',
      reqDiff: 1, reqCount: 3,
      armorHex: '#e2c275', outfitOverride: '#7f1d1d', capeHex: '#591212',
      capeTrimHex: '#fcd34d', capeTrimGlow: 0.86, weaponRuneHex: '#fbbf24', weaponRuneGlow: 0.92
    },
    skin_cb_t3: {
      id: 'skin_cb_t3', weaponId: 'ranged_crossbow', tier: 3,
      name: '超載星核軍械王', tag: '難度 II 全三章通關',
      desc: '玄鐵輝金重裝搭烈焰電弧披風，弩身湧動高能過載光紋。',
      reqDiff: 2, reqCount: 3,
      armorHex: '#fef3c7', outfitOverride: '#2e1d42', capeHex: '#1e122c',
      capeTrimHex: '#ff9100', capeTrimGlow: 0.96, weaponRuneHex: '#ffab40', weaponRuneGlow: 1.0
    },
    // --- 元素魔弓（ranged_magicbow）3 階 ---
    skin_mb_t1: {
      id: 'skin_mb_t1', weaponId: 'ranged_magicbow', tier: 1,
      name: '秘霧星術學徒', tag: '難度 I 第一章通關',
      desc: '深靛星袍搭紫青流光紋邊，魔弓散發澄澈秘法輝光。',
      reqDiff: 1, reqCount: 1, reqChapterId: 'ch1_mist',
      armorHex: '#a5b4fc', outfitOverride: '#2b2459', capeHex: '#1e1b4b',
      capeTrimHex: '#a855f7', capeTrimGlow: 0.76, weaponRuneHex: '#38d9ff', weaponRuneGlow: 0.86
    },
    skin_mb_t2: {
      id: 'skin_mb_t2', weaponId: 'ranged_magicbow', tier: 2,
      name: '星輝雷鳴秘使', tag: '難度 I 全三章通關',
      desc: '秘銀星海長袍配霓紫閃電紋邊，魔弓脈動紫青元素電流。',
      reqDiff: 1, reqCount: 3,
      armorHex: '#c4b5fd', outfitOverride: '#3b1c69', capeHex: '#261147',
      capeTrimHex: '#e879f9', capeTrimGlow: 0.90, weaponRuneHex: '#c084fc', weaponRuneGlow: 0.95
    },
    skin_mb_t3: {
      id: 'skin_mb_t3', weaponId: 'ranged_magicbow', tier: 3,
      name: '虛空裂界大魔導', tag: '難度 II 全三章通關',
      desc: '虛空黑曜法衣鑲品紅星環光邊，武器纏繞終焉裂界秘能。',
      reqDiff: 2, reqCount: 3,
      armorHex: '#e9d5ff', outfitOverride: '#1a0e2e', capeHex: '#10071f',
      capeTrimHex: '#f43f5e', capeTrimGlow: 0.98, weaponRuneHex: '#e879f9', weaponRuneGlow: 1.0
    }
  };

  var WEAPON_SKIN_GROUPS = {
    melee_shield: ['skin_sh_t1', 'skin_sh_t2', 'skin_sh_t3'],
    melee_greatsword: ['skin_gs_t1', 'skin_gs_t2', 'skin_gs_t3'],
    melee_dualblade: ['skin_db_t1', 'skin_db_t2', 'skin_db_t3'],
    ranged_longbow: ['skin_lb_t1', 'skin_lb_t2', 'skin_lb_t3'],
    ranged_crossbow: ['skin_cb_t1', 'skin_cb_t2', 'skin_cb_t3'],
    ranged_magicbow: ['skin_mb_t1', 'skin_mb_t2', 'skin_mb_t3']
  };

  var WEAPON_SKIN_LIST = [
    'skin_sh_t1', 'skin_sh_t2', 'skin_sh_t3',
    'skin_gs_t1', 'skin_gs_t2', 'skin_gs_t3',
    'skin_db_t1', 'skin_db_t2', 'skin_db_t3',
    'skin_lb_t1', 'skin_lb_t2', 'skin_lb_t3',
    'skin_cb_t1', 'skin_cb_t2', 'skin_cb_t3',
    'skin_mb_t1', 'skin_mb_t2', 'skin_mb_t3'
  ];

  var SKIN_LIST = ['skin_default'].concat(WEAPON_SKIN_LIST);

  var UNIVERSAL_WEAPON_AURA = {
    id: 'aura_starflame',
    name: '星輝聖焰流光',
    tag: '難度 III 全三章通關',
    desc: '通關難度 III 全三章解鎖！可獨立開關並套用於所有 6 把武器，賦予武器聖輝流光材質效果（零新增幾何）。',
    reqDiff: 3,
    reqCount: 3,
    auraHex: '#fde047',
    secondaryHex: '#e879f9',
    emissiveBoost: 0.95
  };

  // ==================== 4. 10 項實戰成就 ====================
  var ACHIEVEMENTS = [
    {
      id: 'ach_first_run',
      name: '踏入雙契',
      desc: '完成首次地城探索結算',
      target: 1,
      statKey: 'totalRuns',
      rewardCurrency: { crystal: 25 },
      rewardLabel: '+25 契印結晶'
    },
    {
      id: 'ach_first_clear',
      name: '初破迷霧',
      desc: '首次擊敗第一章古樹 Boss 並通關',
      target: 1,
      statKey: 'totalClears',
      rewardCurrency: { crystal: 35 },
      rewardLabel: '+35 契印結晶'
    },
    {
      id: 'ach_no_hit_room',
      name: '毫髮無傷',
      desc: '單場戰鬥中無傷通過至少 1 間戰鬥房',
      target: 1,
      statKey: 'bestNoHitRooms',
      rewardCurrency: { crystal: 30 },
      rewardLabel: '+30 契印結晶'
    },
    {
      id: 'ach_poise_5',
      name: '碎岩大師',
      desc: '累計觸發敵人破韌暈眩達 5 次',
      target: 5,
      statKey: 'totalPoiseBreaks',
      rewardCurrency: { melee_seal: 35 },
      rewardLabel: '+35 戰鋒徽印'
    },
    {
      id: 'ach_kills_50',
      name: '百戰清剿',
      desc: '累計擊敗 50 隻迷霧遺跡怪物',
      target: 50,
      statKey: 'totalKills',
      rewardCurrency: { ranged_glyph: 35 },
      rewardLabel: '+35 弦羽秘紋'
    },
    {
      id: 'ach_level_6',
      name: '巔峰契印',
      desc: '單局共享等級提升至 Lv.6',
      target: 6,
      statKey: 'maxLevelReached',
      rewardCurrency: { crystal: 40 },
      rewardLabel: '+40 契印結晶'
    },
    {
      id: 'ach_full_relics',
      name: '滿載秘寶',
      desc: '單局同時裝備滿 6 格遺物',
      target: 6,
      statKey: 'maxRelicsHeld',
      rewardCurrency: { crystal: 45 },
      rewardLabel: '+45 契印結晶'
    },
    {
      id: 'ach_both_roles',
      name: '雙道兼修',
      desc: '使用近戰與遠程武器各通關至少 1 次',
      target: 2,
      statKey: 'bothRoles',
      rewardCurrency: { melee_seal: 30, ranged_glyph: 30 },
      rewardLabel: '+30 戰鋒徽印＋30 弦羽秘紋'
    },
    {
      id: 'ach_diff_2',
      name: '進階試煉',
      desc: '成功通關難度 II 地城挑戰',
      target: 2,
      statKey: 'highestDiffCleared',
      rewardCurrency: { crystal: 60 },
      rewardLabel: '+60 契印結晶'
    },
    {
      id: 'ach_diff_3',
      name: '虛空征服',
      desc: '成功通關難度 III 終極挑戰',
      target: 3,
      statKey: 'highestDiffCleared',
      rewardCurrency: { crystal: 80, melee_seal: 40, ranged_glyph: 40 },
      rewardLabel: '+80 結晶＋40 戰鋒＋40 弦羽'
    }
  ];

  var ACHIEVEMENT_MAP = {};
  for (var ai = 0; ai < ACHIEVEMENTS.length; ai++) {
    ACHIEVEMENT_MAP[ACHIEVEMENTS[ai].id] = ACHIEVEMENTS[ai];
  }

  // ==================== 5. 垂直三層門檻、切換與加成計算 ====================
  function getTreePoints(talentsMap, treeId, tierFilter) {
    var t = talentsMap || {};
    var tree = TREE_MAP[treeId];
    if (!tree) return 0;
    var sum = 0;
    for (var i = 0; i < tree.nodes.length; i++) {
      var n = tree.nodes[i];
      if (tierFilter && n.tier !== tierFilter) continue;
      sum += Math.min(n.maxLevel, Math.max(0, (t[n.id] | 0)));
    }
    return sum;
  }

  function getTalentCost(talentId, currentLevel) {
    var def = TALENTS[talentId];
    if (!def) return 0;
    var lv = Math.max(0, currentLevel | 0);
    if (lv >= def.maxLevel) return 0;
    return def.costs[lv] || def.costs[def.costs.length - 1] || 25;
  }

  function getTalentRefundTotal(talentsMap, treeIdOptional) {
    var refund = { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
    var t = talentsMap || {};
    for (var i = 0; i < TALENT_IDS.length; i++) {
      var id = TALENT_IDS[i];
      var def = TALENTS[id];
      if (treeIdOptional && def.treeId !== treeIdOptional) continue;
      var lv = Math.min(def.maxLevel, Math.max(0, (t[id] | 0)));
      for (var k = 0; k < lv; k++) {
        refund[def.currencyId] += (def.costs[k] || 25);
      }
    }
    return refund;
  }

  function checkNodeGate(meta, nodeId) {
    var def = TALENTS[nodeId];
    if (!def) return { ok: false, reason: 'UNKNOWN_NODE' };
    var t = (meta && meta.talents) || {};
    if (def.tier === 1) return { ok: true, reason: '' };
    if (def.treeId === 'common') {
      var totalCom = getTreePoints(t, 'common', null);
      if (totalCom < def.gatePts) {
        return { ok: false, reason: '需共通樹累計投入 >= ' + def.gatePts + ' 點（目前 ' + totalCom + '）' };
      }
      return { ok: true, reason: '' };
    }
    // Melee & Ranged vertical 3-tier gates:
    // Tier 2 requires >= 5 pts in Tier 1 of that tree
    // Tier 3 requires >= 9 total pts in that tree AND matching Tier 2 >= Lv.1
    if (def.tier === 2) {
      var t1Pts = getTreePoints(t, def.treeId, 1);
      if (t1Pts < def.gatePts) {
        return { ok: false, reason: '需第 1 層累計投入 >= ' + def.gatePts + ' 點（目前 ' + t1Pts + '）' };
      }
      return { ok: true, reason: '' };
    }
    if (def.tier === 3) {
      var totalTree = getTreePoints(t, def.treeId, null);
      var parentLv = def.reqParentId ? Math.max(0, (t[def.reqParentId] | 0)) : 1;
      if (parentLv < 1) {
        var parentName = def.reqParentId && TALENTS[def.reqParentId] ? TALENTS[def.reqParentId].name : '對應第 2 層';
        return { ok: false, reason: '需先解鎖第 2 層「' + parentName + '」>= Lv.1' };
      }
      if (totalTree < def.gatePts) {
        return { ok: false, reason: '需本樹累計投入 >= ' + def.gatePts + ' 點（目前 ' + totalTree + '）' };
      }
      return { ok: true, reason: '' };
    }
    return { ok: true, reason: '' };
  }

  function canUpgradeNode(meta, nodeId) {
    var def = TALENTS[nodeId];
    if (!def) return { ok: false, error: 'UNKNOWN_TALENT', reason: '未知天賦' };
    var t = (meta && meta.talents) || {};
    var curLv = Math.max(0, (t[nodeId] | 0));
    if (curLv >= def.maxLevel) return { ok: false, error: 'MAX_LEVEL', reason: '已達滿級', cost: 0, gateMet: true };
    var gate = checkNodeGate(meta, nodeId);
    var cost = getTalentCost(nodeId, curLv);
    if (!gate.ok) return { ok: false, error: 'GATE_LOCKED', reason: gate.reason, cost: cost, gateMet: false };
    var have = (meta && meta.currencies && meta.currencies[def.currencyId]) || 0;
    if (have < cost) return { ok: false, error: 'INSUFFICIENT_CURRENCY', reason: '貨幣不足', cost: cost, have: have, gateMet: true };
    return { ok: true, cost: cost, have: have, gateMet: true };
  }

  function getSelectedBranchWeaponForTree(meta, treeId) {
    var ak = (meta && meta.activeKeystones) || {};
    var nodeId = treeId === 'melee' ? ak.melee_t2 : (treeId === 'ranged' ? ak.ranged_t2 : null);
    var def = nodeId && TALENTS[nodeId];
    if (def && def.weaponId) return def.weaponId;
    return treeId === 'melee' ? 'melee_shield' : (treeId === 'ranged' ? 'ranged_longbow' : null);
  }

  function getActiveT3NodeForWeapon(meta, weaponId) {
    var ak = (meta && meta.activeKeystones) || {};
    var arch = (NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(weaponId)
      : (String(weaponId || '').indexOf('ranged_') === 0 ? 'ranged' : 'melee');
    var map = arch === 'ranged' ? ak.ranged_t3 : ak.melee_t3;
    return (map && map[weaponId]) || null;
  }

  function getActiveBranchBuildLabel(meta, weaponId) {
    if (!meta || !weaponId) return '';
    var t = meta.talents || {};
    var arch = (NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(weaponId)
      : (String(weaponId).indexOf('ranged_') === 0 ? 'ranged' : 'melee');
    var treeId = arch === 'ranged' ? 'ranged' : 'melee';
    var ak = meta.activeKeystones || {};
    var activeT2Id = treeId === 'ranged' ? ak.ranged_t2 : ak.melee_t2;
    var t2Def = activeT2Id && TALENTS[activeT2Id];
    if (!t2Def || t2Def.weaponId !== weaponId || (t[t2Def.id] || 0) <= 0) return '';

    var activeT3Id = getActiveT3NodeForWeapon(meta, weaponId);
    var t3Def = activeT3Id && TALENTS[activeT3Id];
    if (t3Def && t3Def.weaponId === weaponId && (t[t3Def.id] || 0) > 0) {
      return t2Def.name + ' · ' + t3Def.name;
    }
    return t2Def.name;
  }

  function computeMetaBonuses(meta, activeWeaponId, extraOpts) {
    var out = {
      hpPct: 0,
      potionHealPct: 0,
      startGold: 0,
      reviveSpeedPct: 0,
      reviveInvulnSec: 0,
      bonusFreeReroll: 0,
      shopDiscountPct: 0,
      rarityBoostPct: 0,
      roomStartShieldPct: 0,
      deathDefyOnce: false,
      resonancePct: 0,
      resonanceActive: false,
      dmgPct: 0,
      dmgReduction: 0,
      dodgeCdrPct: 0,
      dodgeDistPct: 0,
      atkSpeedPct: 0,
      moveSpeedPct: 0,
      chargeSpeedPct: 0,
      chargeDmgPct: 0,
      poisePct: 0,
      cdrPct: 0,
      critChance: 0,
      critDmgBonus: 0,
      pierceBonus: 0,
      bonusBounces: 0,
      statusProcPct: 0,
      overdriveSecBonus: 0,
      shieldBlockDrBonus: 0,
      // Active T3 build mechanical params
      activeT2Id: null,
      activeT3Id: null,
      shThornsDmg: 0,
      shThornsTauntSec: 0,
      shWaveRadiusPct: 0,
      shAllyShield: 0,
      gsChargePoisePct: 0,
      gsBreakMaxHpPct: 0,
      gsBurnRadiusPct: 0,
      gsInfernoLv: 0,
      bonusBurnSec: 0,
      dbCritLifestealPct: 0,
      dbBleedDps: 0,
      dbShadowCdrSec: 0,
      lbSniperLv: 0,
      lbStarfallLv: 0,
      cbTurretLv: 0,
      cbTurretMaxCount: 1,
      cbBarrageLv: 0,
      cbExplosiveEvery: 0,
      cbDodgeRestoreSec: 0,
      mbVortexLv: 0,
      mbVortexNovaDmg: 0,
      mbStormLv: 0,
      chainJumpsBonus: 0,
      vortexRadiusPct: 0,
      vortexPullPct: 0
    };
    if (!meta || !meta.talents) return out;
    var t = meta.talents;
    var ak = meta.activeKeystones || {};
    var eo = extraOpts || {};
    var wepId = activeWeaponId || (NS.state && NS.state.player ? NS.state.player.weaponId : 'melee_shield');
    var arch = (NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(wepId)
      : (String(wepId || '').indexOf('ranged_') === 0 ? 'ranged' : 'melee');

    function addPerLevel(def, lv) {
      var pl = def.perLevel || {};
      var keys = Object.keys(pl);
      for (var k = 0; k < keys.length; k++) {
        out[keys[k]] = (out[keys[k]] || 0) + pl[keys[k]] * lv;
      }
    }

    // 1. Common Tree (always applies to all roles; auto-fallback if selected common_t3 has lv === 0 while sibling is invested!)
    var comNodes = TREE_MAP.common.nodes;
    var activeComT3Id = ak.common_t3;
    if (!activeComT3Id || !TALENTS[activeComT3Id] || ((t[activeComT3Id] | 0) <= 0)) {
      if ((t.com_t3_oath | 0) > 0 && (t.com_t3_oath | 0) >= (t.com_t3_resonance | 0)) activeComT3Id = 'com_t3_oath';
      else if ((t.com_t3_resonance | 0) > 0) activeComT3Id = 'com_t3_resonance';
    }
    for (var ci = 0; ci < comNodes.length; ci++) {
      var cn = comNodes[ci];
      var clv = Math.min(cn.maxLevel, Math.max(0, (t[cn.id] | 0)));
      if (clv <= 0) continue;
      if (cn.tier <= 2) {
        addPerLevel(cn, clv);
      } else if (cn.tier === 3) {
        if (activeComT3Id !== cn.id) continue;
        if (cn.id === 'com_t3_oath') {
          out.roomStartShieldPct = cn.tierValues[clv - 1] || 0.12;
          if (clv >= 3) out.deathDefyOnce = true;
        } else if (cn.id === 'com_t3_resonance') {
          var resVal = cn.tierValues[clv - 1] || 0.08;
          out.resonancePct = resVal;
          if (eo.resonanceActive) {
            out.resonanceActive = true;
            out.dmgPct += resVal;
            out.cdrPct += resVal;
          }
        }
      }
    }

    // 2. Role Tree (melee OR ranged): Tier 1 applies to ALL 3 weapons in that archetype
    var treeId = arch === 'ranged' ? 'ranged' : 'melee';
    var roleTree = TREE_MAP[treeId];
    if (!roleTree) return out;
    for (var ri = 0; ri < roleTree.nodes.length; ri++) {
      var rn = roleTree.nodes[ri];
      if (rn.tier !== 1) continue;
      var rlv = Math.min(rn.maxLevel, Math.max(0, (t[rn.id] | 0)));
      if (rlv > 0) addPerLevel(rn, rlv);
    }

    // 3. Weapon-Matched Tier 2 & Tier 3 Keystones (Phase 6.2 fix: if selected T2 has lv===0, auto-activate invested T2/T3 for equipped weapon!)
    var selectedT2Id = treeId === 'ranged' ? ak.ranged_t2 : ak.melee_t2;
    var t2Def = selectedT2Id && TALENTS[selectedT2Id];
    var t2Lv = t2Def ? Math.min(t2Def.maxLevel, Math.max(0, (t[t2Def.id] | 0))) : 0;
    if (!t2Def || t2Lv <= 0) {
      for (var t2i = 0; t2i < roleTree.nodes.length; t2i++) {
        var candT2 = roleTree.nodes[t2i];
        if (candT2.tier === 2 && candT2.weaponId === wepId && (t[candT2.id] | 0) > 0) {
          t2Def = candT2;
          t2Lv = Math.min(candT2.maxLevel, Math.max(0, (t[candT2.id] | 0)));
          break;
        }
      }
    }
    if (t2Def && t2Def.weaponId === wepId && t2Lv > 0) {
      out.activeT2Id = t2Def.id;
      addPerLevel(t2Def, t2Lv);

      var selectedT3Id = getActiveT3NodeForWeapon(meta, wepId);
      var t3Def = selectedT3Id && TALENTS[selectedT3Id];
      var t3Lv = t3Def ? Math.min(t3Def.maxLevel, Math.max(0, (t[t3Def.id] | 0))) : 0;
      if (!t3Def || t3Def.weaponId !== wepId || t3Lv <= 0) {
        var bestT3 = null;
        var bestT3Lv = 0;
        for (var t3i = 0; t3i < roleTree.nodes.length; t3i++) {
          var candT3 = roleTree.nodes[t3i];
          if (candT3.tier === 3 && candT3.weaponId === wepId) {
            var cl = Math.min(candT3.maxLevel, Math.max(0, (t[candT3.id] | 0)));
            if (cl > bestT3Lv) {
              bestT3 = candT3;
              bestT3Lv = cl;
            }
          }
        }
        t3Def = bestT3;
        t3Lv = bestT3Lv;
      }
      if (t3Def && t3Def.weaponId === wepId && t3Lv > 0) {
        out.activeT3Id = t3Def.id;
        if (t3Def.id === 'mel_t3_sh_thorns') {
          out.shThornsDmg = [24, 40, 58][t3Lv - 1];
          out.shThornsTauntSec = [3.5, 4.5, 5.5][t3Lv - 1];
          out.shieldBlockDrBonus += [0.04, 0.07, 0.10][t3Lv - 1];
        } else if (t3Def.id === 'mel_t3_sh_aegis') {
          out.shWaveRadiusPct = [0.20, 0.32, 0.45][t3Lv - 1];
          out.shAllyShield = [55, 85, 120][t3Lv - 1];
        } else if (t3Def.id === 'mel_t3_gs_shatter') {
          out.gsChargePoisePct = [0.24, 0.40, 0.58][t3Lv - 1];
          out.gsBreakMaxHpPct = [0.06, 0.09, 0.12][t3Lv - 1];
        } else if (t3Def.id === 'mel_t3_gs_inferno') {
          out.gsBurnRadiusPct = [0.22, 0.36, 0.50][t3Lv - 1];
          out.bonusBurnSec += [1.5, 2.5, 3.5][t3Lv - 1];
          out.gsInfernoLv = t3Lv;
        } else if (t3Def.id === 'mel_t3_db_vamp') {
          out.dbCritLifestealPct = [0.09, 0.14, 0.20][t3Lv - 1];
        } else if (t3Def.id === 'mel_t3_db_shadow') {
          out.dbBleedDps = [16, 26, 38][t3Lv - 1];
          out.dbShadowCdrSec = [0.35, 0.55, 0.80][t3Lv - 1];
        } else if (t3Def.id === 'rng_t3_lb_sniper') {
          out.lbSniperLv = t3Lv;
        } else if (t3Def.id === 'rng_t3_lb_starfall') {
          out.lbStarfallLv = t3Lv;
          out.cdrPct += [0.12, 0.20, 0.28][t3Lv - 1];
        } else if (t3Def.id === 'rng_t3_cb_turret') {
          out.cbTurretLv = t3Lv;
          out.cbTurretMaxCount = t3Lv >= 3 ? 2 : 1;
        } else if (t3Def.id === 'rng_t3_cb_barrage') {
          out.cbBarrageLv = t3Lv;
          out.cbExplosiveEvery = [5, 4, 3][t3Lv - 1];
          out.cbDodgeRestoreSec = [0.15, 0.25, 0.35][t3Lv - 1];
        } else if (t3Def.id === 'rng_t3_mb_vortex') {
          out.mbVortexLv = t3Lv;
          out.vortexRadiusPct += [0.18, 0.30, 0.42][t3Lv - 1];
          out.vortexPullPct += [0.22, 0.36, 0.50][t3Lv - 1];
          out.mbVortexNovaDmg = [55, 85, 120][t3Lv - 1];
        } else if (t3Def.id === 'rng_t3_mb_storm') {
          out.mbStormLv = t3Lv;
          out.chainJumpsBonus += t3Lv;
        }
      }
    }

    return out;
  }

  function syncActiveKeystoneForWeapon(meta, weaponId) {
    if (!meta || !meta.talents || !weaponId) return false;
    var arch = (NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(weaponId)
      : (String(weaponId).indexOf('ranged_') === 0 ? 'ranged' : 'melee');
    var treeId = arch === 'ranged' ? 'ranged' : 'melee';
    var tree = TREE_MAP[treeId];
    if (!tree) return false;
    if (!meta.activeKeystones) meta.activeKeystones = NS.createDefaultMetaSave().activeKeystones;
    var changed = false;
    for (var i = 0; i < tree.nodes.length; i++) {
      var n = tree.nodes[i];
      if (n.tier === 2 && n.weaponId === weaponId && (meta.talents[n.id] | 0) > 0) {
        var key2 = treeId === 'ranged' ? 'ranged_t2' : 'melee_t2';
        if (meta.activeKeystones[key2] !== n.id) {
          meta.activeKeystones[key2] = n.id;
          changed = true;
        }
        var map3Key = treeId === 'ranged' ? 'ranged_t3' : 'melee_t3';
        if (!meta.activeKeystones[map3Key]) meta.activeKeystones[map3Key] = {};
        var cur3 = meta.activeKeystones[map3Key][weaponId];
        if (!cur3 || (meta.talents[cur3] | 0) <= 0) {
          for (var j = 0; j < tree.nodes.length; j++) {
            var n3 = tree.nodes[j];
            if (n3.tier === 3 && n3.weaponId === weaponId && (meta.talents[n3.id] | 0) > 0) {
              meta.activeKeystones[map3Key][weaponId] = n3.id;
              changed = true;
              break;
            }
          }
        }
        break;
      }
    }
    return changed;
  }

  function getActiveTalentSummaryList(meta, activeWeaponId, extraOpts) {
    var items = [];
    if (!meta || !meta.talents) return items;
    var t = meta.talents;
    var bon = computeMetaBonuses(meta, activeWeaponId, extraOpts);
    var arch = (NS.data.weapons && NS.data.weapons.getWeaponArchetype)
      ? NS.data.weapons.getWeaponArchetype(activeWeaponId)
      : (String(activeWeaponId || '').indexOf('ranged_') === 0 ? 'ranged' : 'melee');
    var treeId = arch === 'ranged' ? 'ranged' : 'melee';

    // Common T1/T2
    var comNodes = TREE_MAP.common.nodes;
    for (var ci = 0; ci < comNodes.length; ci++) {
      var cn = comNodes[ci];
      var clv = Math.min(cn.maxLevel, Math.max(0, (t[cn.id] | 0)));
      if (clv <= 0) continue;
      if (cn.tier === 3) {
        if (cn.id === 'com_t3_oath' && bon.roomStartShieldPct > 0) {
          items.push({ id: cn.id, name: cn.name, lv: clv, max: cn.maxLevel, group: 'common', detail: cn.levelTexts[clv - 1] });
        } else if (cn.id === 'com_t3_resonance' && bon.resonancePct > 0) {
          items.push({ id: cn.id, name: cn.name, lv: clv, max: cn.maxLevel, group: 'common', detail: cn.levelTexts[clv - 1] });
        }
      } else {
        items.push({ id: cn.id, name: cn.name, lv: clv, max: cn.maxLevel, group: 'common', detail: cn.perLevelText });
      }
    }
    // Role T1 + active weapon T2/T3
    var rTree = TREE_MAP[treeId];
    if (rTree) {
      for (var ri = 0; ri < rTree.nodes.length; ri++) {
        var rn = rTree.nodes[ri];
        var rlv = Math.min(rn.maxLevel, Math.max(0, (t[rn.id] | 0)));
        if (rlv <= 0) continue;
        if (rn.tier === 1) {
          items.push({ id: rn.id, name: rn.name, lv: rlv, max: rn.maxLevel, group: treeId, detail: rn.perLevelText });
        } else if (rn.tier === 2 && bon.activeT2Id === rn.id) {
          items.push({ id: rn.id, name: rn.name, lv: rlv, max: rn.maxLevel, group: treeId, detail: rn.perLevelText });
        } else if (rn.tier === 3 && bon.activeT3Id === rn.id) {
          items.push({ id: rn.id, name: rn.name, lv: rlv, max: rn.maxLevel, group: treeId, detail: (rn.levelTexts && rn.levelTexts[rlv - 1]) || rn.desc });
        }
      }
    }
    return items;
  }

  // ==================== 6. 18 套武器外觀、光效與成就進度評估 ====================
  function getSkinUnlockStatus(skinDef, meta) {
    if (!skinDef || skinDef.id === 'skin_default') {
      return { unlocked: true, current: 1, target: 1, label: '預設可用' };
    }
    var unlockedList = (meta && meta.cosmetics && meta.cosmetics.unlockedSkins) || [];
    var wc = (meta && meta.weaponClears && skinDef.weaponId && meta.weaponClears[skinDef.weaponId]) || { diff_1: [], diff_2: [], diff_3: [] };
    var diffKey = 'diff_' + (skinDef.reqDiff || 1);
    var clearedArr = Array.isArray(wc[diffKey]) ? wc[diffKey] : [];
    var target = skinDef.reqCount || 1;
    var cur = 0;
    if (skinDef.reqChapterId) {
      cur = clearedArr.indexOf(skinDef.reqChapterId) !== -1 ? 1 : 0;
    } else {
      for (var i = 0; i < ALL_CHAPTER_IDS.length; i++) {
        if (clearedArr.indexOf(ALL_CHAPTER_IDS[i]) !== -1) cur += 1;
      }
    }
    var isUnlocked = unlockedList.indexOf(skinDef.id) !== -1 || cur >= target;
    var label = skinDef.tier === 1
      ? ('難度 I 第一章通關（' + (isUnlocked ? '1/1' : cur + '/1') + '）')
      : ('難度 ' + (skinDef.reqDiff === 2 ? 'II' : 'I') + ' 全三章通關（' + (isUnlocked ? target : Math.min(target, cur)) + '/3）');
    return { unlocked: isUnlocked, current: isUnlocked ? target : Math.min(target, cur), target: target, label: label };
  }

  function getWeaponAuraStatus(meta) {
    var cc = (meta && meta.clearedChapters && Array.isArray(meta.clearedChapters.diff_3)) ? meta.clearedChapters.diff_3 : [];
    var cur = 0;
    for (var i = 0; i < ALL_CHAPTER_IDS.length; i++) {
      if (cc.indexOf(ALL_CHAPTER_IDS[i]) !== -1) cur += 1;
    }
    var unlocked = !!(meta && meta.weaponAuraUnlocked) || cur >= 3;
    return {
      unlocked: unlocked,
      enabled: unlocked && !!(meta && meta.weaponAuraEnabled),
      current: unlocked ? 3 : cur,
      target: 3,
      label: '難度 III 全三章通關（' + (unlocked ? 3 : cur) + '/3）'
    };
  }

  function getAchievementProgress(achDef, meta) {
    var st = (meta && meta.stats) || {};
    var unlockedList = (meta && meta.achievements) || [];
    var unlocked = unlockedList.indexOf(achDef.id) !== -1;
    var cur = 0;
    if (achDef.statKey === 'bothRoles') {
      cur = ((st.meleeClears || 0) >= 1 ? 1 : 0) + ((st.rangedClears || 0) >= 1 ? 1 : 0);
    } else {
      cur = Math.max(0, Number(st[achDef.statKey]) || 0);
    }
    var clamped = Math.min(achDef.target, cur);
    return {
      current: unlocked ? achDef.target : clamped,
      target: achDef.target,
      ratio: unlocked ? 1 : Math.min(1, clamped / Math.max(1, achDef.target)),
      unlocked: unlocked
    };
  }

  function evaluateAchievements(meta) {
    if (!meta) return [];
    if (!Array.isArray(meta.achievements)) meta.achievements = [];
    if (!meta.cosmetics) meta.cosmetics = NS.createDefaultMetaSave().cosmetics;
    if (!Array.isArray(meta.cosmetics.unlockedSkins)) meta.cosmetics.unlockedSkins = ['skin_default'];
    if (!meta.currencies) meta.currencies = { crystal: 0, melee_seal: 0, ranged_glyph: 0 };

    // 1. Evaluate 18 weapon mastery skins + Difficulty III universal weapon aura
    for (var si = 0; si < WEAPON_SKIN_LIST.length; si++) {
      var sid = WEAPON_SKIN_LIST[si];
      var sDef = SKINS[sid];
      var st = getSkinUnlockStatus(sDef, meta);
      if (st.unlocked && meta.cosmetics.unlockedSkins.indexOf(sid) === -1) {
        meta.cosmetics.unlockedSkins.push(sid);
      }
    }
    var auraSt = getWeaponAuraStatus(meta);
    if (auraSt.unlocked) meta.weaponAuraUnlocked = true;

    // 2. Evaluate 10 combat achievements
    var newlyUnlocked = [];
    for (var i = 0; i < ACHIEVEMENTS.length; i++) {
      var ach = ACHIEVEMENTS[i];
      if (meta.achievements.indexOf(ach.id) !== -1) continue;
      var prog = getAchievementProgress(ach, meta);
      if (prog.current >= prog.target) {
        meta.achievements.push(ach.id);
        if (ach.rewardCurrency) {
          var cKeys = Object.keys(ach.rewardCurrency);
          for (var ci = 0; ci < cKeys.length; ci++) {
            var ck = cKeys[ci];
            meta.currencies[ck] = Math.min(999999, (meta.currencies[ck] || 0) + ach.rewardCurrency[ck]);
          }
        }
        newlyUnlocked.push(ach);
      }
    }
    return newlyUnlocked;
  }

  NS.data.meta = {
    currencies: CURRENCIES,
    trees: TREES,
    treeMap: TREE_MAP,
    talents: TALENTS,
    talentIds: TALENT_IDS,
    skins: SKINS,
    skinList: SKIN_LIST,
    weaponSkinList: WEAPON_SKIN_LIST,
    weaponSkinGroups: WEAPON_SKIN_GROUPS,
    universalWeaponAura: UNIVERSAL_WEAPON_AURA,
    achievements: ACHIEVEMENTS,
    achievementMap: ACHIEVEMENT_MAP,
    getTreePoints: getTreePoints,
    getTalentCost: getTalentCost,
    getTalentRefundTotal: getTalentRefundTotal,
    checkNodeGate: checkNodeGate,
    canUpgradeNode: canUpgradeNode,
    getSelectedBranchWeaponForTree: getSelectedBranchWeaponForTree,
    getActiveT3NodeForWeapon: getActiveT3NodeForWeapon,
    getActiveBranchBuildLabel: getActiveBranchBuildLabel,
    computeMetaBonuses: computeMetaBonuses,
    syncActiveKeystoneForWeapon: syncActiveKeystoneForWeapon,
    getActiveTalentSummaryList: getActiveTalentSummaryList,
    getSkinUnlockStatus: getSkinUnlockStatus,
    getWeaponAuraStatus: getWeaponAuraStatus,
    getAchievementProgress: getAchievementProgress,
    evaluateAchievements: evaluateAchievements
  };
})();
