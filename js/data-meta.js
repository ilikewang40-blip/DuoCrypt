(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.data) {
    throw new Error('config.js must load before data-meta.js');
  }

  // ==================== 1. 三種局外貨幣 ====================
  var CURRENCIES = {
    dust: { id: 'dust', name: '遺跡微塵', shortName: '微塵', treeId: 'survival', colorHex: '#4ade80' },
    core: { id: 'core', name: '戰魂晶核', shortName: '晶核', treeId: 'offense', colorHex: '#fb923c' },
    coin: { id: 'coin', name: '契印古幣', shortName: '古幣', treeId: 'utility', colorHex: '#fbbf24' }
  };

  // ==================== 2. 三樹三幣局外天賦（克制防膨脹，攻擊併入加算池） ====================
  var TREES = [
    {
      id: 'survival',
      name: '生存護佑樹',
      themeClass: 'is-tree-survival',
      currencyId: 'dust',
      currencyName: '遺跡微塵',
      desc: '強化生命、藥水、開局護盾、復甦無敵與全減傷，穩固高難度容錯率。',
      nodes: [
        {
          id: 'surv_hp',
          treeId: 'survival',
          currencyId: 'dust',
          name: '堅韌體魄',
          maxLevel: 5,
          costs: [20, 35, 55, 80, 115],
          desc: '基礎最大生命 +5% / 級',
          perLevelText: '+5% 最大生命',
          perLevel: { hpPct: 0.05 }
        },
        {
          id: 'surv_potion',
          treeId: 'survival',
          currencyId: 'dust',
          name: '秘藥淬鍊',
          maxLevel: 5,
          costs: [20, 35, 55, 80, 115],
          desc: '藥水回復量 +8% / 級',
          perLevelText: '+8% 藥水回血',
          perLevel: { potionHealPct: 0.08 }
        },
        {
          id: 'surv_shield',
          treeId: 'survival',
          currencyId: 'dust',
          name: '開局護佑',
          maxLevel: 5,
          costs: [25, 40, 60, 85, 120],
          desc: '每場出戰開局護盾 +20 / 級',
          perLevelText: '+20 開局護盾',
          perLevel: { runStartShield: 20 }
        },
        {
          id: 'surv_revive_invuln',
          treeId: 'survival',
          currencyId: 'dust',
          name: '復甦庇護',
          maxLevel: 4,
          costs: [25, 45, 70, 105],
          desc: '被隊友救起後無敵時間 +0.4s / 級',
          perLevelText: '+0.4s 救援無敵',
          perLevel: { reviveInvulnSec: 0.4 }
        },
        {
          id: 'surv_dr',
          treeId: 'survival',
          currencyId: 'dust',
          name: '岩皮減傷',
          maxLevel: 5,
          costs: [30, 50, 75, 105, 145],
          desc: '全傷害減免 +2% / 級',
          perLevelText: '+2% 全減傷',
          perLevel: { dmgReduction: 0.02 }
        }
      ]
    },
    {
      id: 'offense',
      name: '戰技進攻樹',
      themeClass: 'is-tree-offense',
      currencyId: 'core',
      currencyName: '戰魂晶核',
      desc: '全面強化攻擊（併入加算池防膨脹）、蓄力手感、削韌、冷卻與暴擊。',
      nodes: [
        {
          id: 'off_atk',
          treeId: 'offense',
          currencyId: 'core',
          name: '基礎鍛造',
          maxLevel: 5,
          costs: [20, 35, 55, 80, 115],
          desc: '全攻擊力 +3% / 級（併入加算傷害池）',
          perLevelText: '+3% 攻擊（加算）',
          perLevel: { dmgPct: 0.03 }
        },
        {
          id: 'off_charge',
          treeId: 'offense',
          currencyId: 'core',
          name: '迅捷蓄勢',
          maxLevel: 5,
          costs: [20, 35, 55, 80, 115],
          desc: '蓄力速度 +4% / 級',
          perLevelText: '+4% 蓄力速度',
          perLevel: { chargeSpeedPct: 0.04 }
        },
        {
          id: 'off_poise',
          treeId: 'offense',
          currencyId: 'core',
          name: '碎甲重擊',
          maxLevel: 5,
          costs: [25, 40, 60, 85, 120],
          desc: '削韌效率 +6% / 級',
          perLevelText: '+6% 削韌效率',
          perLevel: { poisePct: 0.06 }
        },
        {
          id: 'off_cdr',
          treeId: 'offense',
          currencyId: 'core',
          name: '靈能循環',
          maxLevel: 5,
          costs: [25, 45, 70, 100, 135],
          desc: 'Q／E 技能冷卻縮減 +3% / 級',
          perLevelText: '-3% 技能冷卻',
          perLevel: { cdrPct: 0.03 }
        },
        {
          id: 'off_crit',
          treeId: 'offense',
          currencyId: 'core',
          name: '會心直覺',
          maxLevel: 5,
          costs: [25, 45, 70, 100, 135],
          desc: '暴擊率 +2% / 級',
          perLevelText: '+2% 暴擊率',
          perLevel: { critChance: 0.02 }
        }
      ]
    },
    {
      id: 'utility',
      name: '秘寶機能樹',
      themeClass: 'is-tree-utility',
      currencyId: 'coin',
      currencyName: '契印古幣',
      desc: '拓展開局經濟、商店折扣、免費重骰、高階稀有度與結算三幣收益。',
      nodes: [
        {
          id: 'util_gold',
          treeId: 'utility',
          currencyId: 'coin',
          name: '遠征盤纏',
          maxLevel: 5,
          costs: [20, 35, 55, 80, 115],
          desc: '開局金幣 +30 / 級',
          perLevelText: '+30 開局金幣',
          perLevel: { startGold: 30 }
        },
        {
          id: 'util_discount',
          treeId: 'utility',
          currencyId: 'coin',
          name: '行商交情',
          maxLevel: 5,
          costs: [20, 35, 55, 80, 115],
          desc: '商店價格折扣 4% / 級',
          perLevelText: '-4% 商店價格',
          perLevel: { shopDiscountPct: 0.04 }
        },
        {
          id: 'util_reroll',
          treeId: 'utility',
          currencyId: 'coin',
          name: '命運重骰',
          maxLevel: 3,
          costs: [30, 60, 100],
          desc: '每局通關卡免費重骰次數 +1 / 級',
          perLevelText: '+1 免費重骰',
          perLevel: { bonusFreeReroll: 1 }
        },
        {
          id: 'util_rarity',
          treeId: 'utility',
          currencyId: 'coin',
          name: '秘寶慧眼',
          maxLevel: 5,
          costs: [25, 45, 70, 100, 140],
          desc: '稀有／史詩遺物與卡片出現率 +6% / 級',
          perLevelText: '+6% 稀有度加成',
          perLevel: { rarityBoostPct: 0.06 }
        },
        {
          id: 'util_loot',
          treeId: 'utility',
          currencyId: 'coin',
          name: '戰利豐收',
          maxLevel: 5,
          costs: [25, 45, 70, 100, 140],
          desc: '結算局外三幣獲取 +6% / 級',
          perLevelText: '+6% 三幣結算',
          perLevel: { metaLootPct: 0.06 }
        }
      ]
    }
  ];

  var TALENTS = {};
  var TALENT_IDS = [];
  for (var ti = 0; ti < TREES.length; ti++) {
    var nodes = TREES[ti].nodes;
    for (var ni = 0; ni < nodes.length; ni++) {
      TALENTS[nodes[ni].id] = nodes[ni];
      TALENT_IDS.push(nodes[ni].id);
    }
  }

  // ==================== 3. 專精 Skin（1 套免費預設 + 7 套成就解鎖，含 3D 披風紋邊與武器符文微光） ====================
  var SKINS = {
    skin_default: {
      id: 'skin_default',
      name: '雙契見習',
      tag: '預設外觀',
      desc: '營火遠征隊標準配備，保留自訂服裝主色與武器本色。',
      unlockAchievementId: null,
      armorHex: '#cbd5e1',
      outfitOverride: null,
      capeHex: null,
      capeTrimHex: '#f5c542',
      capeTrimGlow: 0.0,
      weaponRuneHex: null,
      weaponRuneGlow: 0.0
    },
    skin_mist_warden: {
      id: 'skin_mist_warden',
      name: '翠霧遊俠',
      tag: '第一章通關',
      desc: '深森墨綠戰袍配翡翠微光披風紋邊，武器閃耀翠霧符文。',
      unlockAchievementId: 'ach_first_clear',
      armorHex: '#94b8a8',
      outfitOverride: '#1f4d3a',
      capeHex: '#173b2c',
      capeTrimHex: '#4ade80',
      capeTrimGlow: 0.72,
      weaponRuneHex: '#4ade80',
      weaponRuneGlow: 0.85
    },
    skin_frost_phantom: {
      id: 'skin_frost_phantom',
      name: '銀霜影衛',
      tag: '無傷試煉',
      desc: '月白寒銀輕甲搭蒼藍微光披風，武器凝結霜刃寒芒。',
      unlockAchievementId: 'ach_no_hit_room',
      armorHex: '#dce8f5',
      outfitOverride: '#253c59',
      capeHex: '#1b2e47',
      capeTrimHex: '#38d9ff',
      capeTrimGlow: 0.82,
      weaponRuneHex: '#38d9ff',
      weaponRuneGlow: 0.90
    },
    skin_magma_titan: {
      id: 'skin_magma_titan',
      name: '熔岩泰坦',
      tag: '破韌大師',
      desc: '黑曜石重甲綴赤橙熔紋披風，武器邊緣燃起熾烈爐火。',
      unlockAchievementId: 'ach_poise_5',
      armorHex: '#475569',
      outfitOverride: '#5c2018',
      capeHex: '#3d1510',
      capeTrimHex: '#ff6d00',
      capeTrimGlow: 0.88,
      weaponRuneHex: '#ff7020',
      weaponRuneGlow: 0.95
    },
    skin_dawn_paladin: {
      id: 'skin_dawn_paladin',
      name: '熾金聖騎',
      tag: '難度 II 通關',
      desc: '白金榮耀鎧甲配晨曦金邊披風，武器流轉神聖輝光。',
      unlockAchievementId: 'ach_diff_2',
      armorHex: '#f8fafc',
      outfitOverride: '#6e511e',
      capeHex: '#8a641d',
      capeTrimHex: '#fde047',
      capeTrimGlow: 0.85,
      weaponRuneHex: '#ffd54f',
      weaponRuneGlow: 0.92
    },
    skin_astral_sage: {
      id: 'skin_astral_sage',
      name: '星輝秘使',
      tag: '近遠雙道',
      desc: '深邃星海靛藍長袍綴霓紫光邊，武器浮現秘術星輝。',
      unlockAchievementId: 'ach_both_roles',
      armorHex: '#a5b4fc',
      outfitOverride: '#2b2459',
      capeHex: '#1e1b4b',
      capeTrimHex: '#c084fc',
      capeTrimGlow: 0.86,
      weaponRuneHex: '#a855f7',
      weaponRuneGlow: 0.95
    },
    skin_gilded_sovereign: {
      id: 'skin_gilded_sovereign',
      name: '黃金行商王',
      tag: '六格滿載',
      desc: '緋紅絲絨披風鑲嵌純金飾邊，武器鍍上輝金秘寶光芒。',
      unlockAchievementId: 'ach_full_relics',
      armorHex: '#e2c275',
      outfitOverride: '#7f1d1d',
      capeHex: '#631414',
      capeTrimHex: '#fbbf24',
      capeTrimGlow: 0.80,
      weaponRuneHex: '#fbbf24',
      weaponRuneGlow: 0.88
    },
    skin_void_herald: {
      id: 'skin_void_herald',
      name: '虛空契印者',
      tag: '難度 III 征服',
      desc: '深淵黑曜甲冑配品紅裂界光紋，武器纏繞虛空秘能。',
      unlockAchievementId: 'ach_diff_3',
      armorHex: '#33294a',
      outfitOverride: '#1a102b',
      capeHex: '#120a21',
      capeTrimHex: '#f43f5e',
      capeTrimGlow: 0.96,
      weaponRuneHex: '#e879f9',
      weaponRuneGlow: 1.0
    }
  };

  var SKIN_LIST = [
    'skin_default',
    'skin_mist_warden',
    'skin_frost_phantom',
    'skin_magma_titan',
    'skin_dawn_paladin',
    'skin_astral_sage',
    'skin_gilded_sovereign',
    'skin_void_herald'
  ];

  // ==================== 4. 10 項實戰成就 ====================
  var ACHIEVEMENTS = [
    {
      id: 'ach_first_run',
      name: '踏入雙契',
      desc: '完成首次地城探索結算',
      target: 1,
      statKey: 'totalRuns',
      rewardSkinId: null,
      rewardCurrency: { coin: 25 },
      rewardLabel: '+25 契印古幣'
    },
    {
      id: 'ach_first_clear',
      name: '初破迷霧',
      desc: '首次擊敗第一章古樹 Boss 並通關',
      target: 1,
      statKey: 'totalClears',
      rewardSkinId: 'skin_mist_warden',
      rewardCurrency: { dust: 30 },
      rewardLabel: '解鎖外觀「翠霧遊俠」＋30 微塵'
    },
    {
      id: 'ach_no_hit_room',
      name: '毫髮無傷',
      desc: '單場戰鬥中無傷通過至少 1 間戰鬥房',
      target: 1,
      statKey: 'bestNoHitRooms',
      rewardSkinId: 'skin_frost_phantom',
      rewardCurrency: null,
      rewardLabel: '解鎖外觀「銀霜影衛」'
    },
    {
      id: 'ach_poise_5',
      name: '碎岩大師',
      desc: '累計觸發敵人破韌暈眩達 5 次',
      target: 5,
      statKey: 'totalPoiseBreaks',
      rewardSkinId: 'skin_magma_titan',
      rewardCurrency: null,
      rewardLabel: '解鎖外觀「熔岩泰坦」'
    },
    {
      id: 'ach_kills_50',
      name: '百戰清剿',
      desc: '累計擊敗 50 隻迷霧遺跡怪物',
      target: 50,
      statKey: 'totalKills',
      rewardSkinId: null,
      rewardCurrency: { core: 40 },
      rewardLabel: '+40 戰魂晶核'
    },
    {
      id: 'ach_level_6',
      name: '巔峰契印',
      desc: '單局共享等級提升至 Lv.6',
      target: 6,
      statKey: 'maxLevelReached',
      rewardSkinId: null,
      rewardCurrency: { dust: 40 },
      rewardLabel: '+40 遺跡微塵'
    },
    {
      id: 'ach_full_relics',
      name: '滿載秘寶',
      desc: '單局同時裝備滿 6 格遺物',
      target: 6,
      statKey: 'maxRelicsHeld',
      rewardSkinId: 'skin_gilded_sovereign',
      rewardCurrency: null,
      rewardLabel: '解鎖外觀「黃金行商王」'
    },
    {
      id: 'ach_both_roles',
      name: '雙道兼修',
      desc: '使用近戰與遠程武器各通關至少 1 次',
      target: 2,
      statKey: 'bothRoles',
      rewardSkinId: 'skin_astral_sage',
      rewardCurrency: null,
      rewardLabel: '解鎖外觀「星輝秘使」'
    },
    {
      id: 'ach_diff_2',
      name: '進階試煉',
      desc: '成功通關難度 II 地城挑戰',
      target: 2,
      statKey: 'highestDiffCleared',
      rewardSkinId: 'skin_dawn_paladin',
      rewardCurrency: { core: 50 },
      rewardLabel: '解鎖外觀「熾金聖騎」＋50 晶核'
    },
    {
      id: 'ach_diff_3',
      name: '虛空征服',
      desc: '成功通關難度 III 終極挑戰',
      target: 3,
      statKey: 'highestDiffCleared',
      rewardSkinId: 'skin_void_herald',
      rewardCurrency: { coin: 60 },
      rewardLabel: '解鎖外觀「虛空契印者」＋60 古幣'
    }
  ];

  var ACHIEVEMENT_MAP = {};
  for (var ai = 0; ai < ACHIEVEMENTS.length; ai++) {
    ACHIEVEMENT_MAP[ACHIEVEMENTS[ai].id] = ACHIEVEMENTS[ai];
  }

  function getTalentCost(talentId, currentLevel) {
    var def = TALENTS[talentId];
    if (!def) return 0;
    var lv = Math.max(0, currentLevel | 0);
    if (lv >= def.maxLevel) return 0;
    return def.costs[lv] || def.costs[def.costs.length - 1] || 20;
  }

  function getTalentRefundTotal(talentsMap) {
    var refund = { dust: 0, core: 0, coin: 0 };
    var t = talentsMap || {};
    for (var i = 0; i < TALENT_IDS.length; i++) {
      var id = TALENT_IDS[i];
      var def = TALENTS[id];
      var lv = Math.min(def.maxLevel, Math.max(0, (t[id] | 0)));
      for (var k = 0; k < lv; k++) {
        refund[def.currencyId] += (def.costs[k] || 20);
      }
    }
    return refund;
  }

  function computeMetaBonuses(meta) {
    var out = {
      hpPct: 0,
      potionHealPct: 0,
      runStartShield: 0,
      reviveInvulnSec: 0,
      dmgReduction: 0,
      dmgPct: 0,
      chargeSpeedPct: 0,
      poisePct: 0,
      cdrPct: 0,
      critChance: 0,
      startGold: 0,
      shopDiscountPct: 0,
      bonusFreeReroll: 0,
      rarityBoostPct: 0,
      metaLootPct: 0
    };
    var t = (meta && meta.talents) || {};
    for (var i = 0; i < TALENT_IDS.length; i++) {
      var id = TALENT_IDS[i];
      var def = TALENTS[id];
      var lv = Math.min(def.maxLevel, Math.max(0, (t[id] | 0)));
      if (lv <= 0) continue;
      var pl = def.perLevel || {};
      var keys = Object.keys(pl);
      for (var ki = 0; ki < keys.length; ki++) {
        out[keys[ki]] = (out[keys[ki]] || 0) + pl[keys[ki]] * lv;
      }
    }
    return out;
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
    if (!meta.currencies) meta.currencies = { dust: 0, core: 0, coin: 0 };

    var newlyUnlocked = [];
    for (var i = 0; i < ACHIEVEMENTS.length; i++) {
      var ach = ACHIEVEMENTS[i];
      if (meta.achievements.indexOf(ach.id) !== -1) continue;
      var prog = getAchievementProgress(ach, meta);
      if (prog.current >= prog.target) {
        meta.achievements.push(ach.id);
        if (ach.rewardSkinId && SKINS[ach.rewardSkinId] && meta.cosmetics.unlockedSkins.indexOf(ach.rewardSkinId) === -1) {
          meta.cosmetics.unlockedSkins.push(ach.rewardSkinId);
        }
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
    talents: TALENTS,
    talentIds: TALENT_IDS,
    skins: SKINS,
    skinList: SKIN_LIST,
    achievements: ACHIEVEMENTS,
    achievementMap: ACHIEVEMENT_MAP,
    getTalentCost: getTalentCost,
    getTalentRefundTotal: getTalentRefundTotal,
    computeMetaBonuses: computeMetaBonuses,
    getAchievementProgress: getAchievementProgress,
    evaluateAchievements: evaluateAchievements
  };
})();
