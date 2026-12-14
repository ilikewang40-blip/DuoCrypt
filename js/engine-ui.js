(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-ui.js');
  }

  var _els = {};
  var _keysDown = {};
  var _panelExtensions = {};

  // Strict per-pointerId multi-touch tracking (Phase 2.10 Tight Leash MOBA Joystick)
  var _joyPointerId = null;
  var _joyBaseX = 0;
  var _joyBaseY = 0;
  var _joyMaxRadius = 48;
  var _joyLeashMult = 1.18;
  var _selectedRelicSlot = -1;

  var _atkPointerId = null;
  var _atkLastUpdateMs = 0;
  var _joyLastUpdateMs = 0;
  var _skillLastUpdateMs = 0;
  var _activePointerIds = {};
  var _resettingUiInputs = false;
  var _atkOriginX = 0;
  var _atkOriginY = 0;
  var _atkMode = 'AUTO';
  var _atkHistory = [];
  var _atkDragAim = { x: 0, z: 1, active: false };
  var _chTransTimer = 0;
  var _diffSelectOpen = false;

  function nowInputMs() {
    return (typeof window !== 'undefined' && window.performance && window.performance.now) ? window.performance.now() : Date.now();
  }

  function safeReleaseCapture(el, ptrId) {
    if (!el || ptrId === null || ptrId === undefined) return;
    try {
      if (typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(ptrId)) {
        el.releasePointerCapture(ptrId);
      } else if (typeof el.releasePointerCapture === 'function') {
        el.releasePointerCapture(ptrId);
      }
    } catch (_eRel) {}
  }

  function safeSetCapture(el, ptrId) {
    if (!el || ptrId === null || ptrId === undefined || !el.isConnected) return;
    try {
      var st = window.getComputedStyle(el);
      if (st && st.display !== 'none' && st.visibility !== 'hidden') {
        el.setPointerCapture(ptrId);
      }
    } catch (_eCap) {}
  }

  function forceClearAttackPointer(opts) {
    var o = opts || {};
    if (_atkPointerId !== null) {
      safeReleaseCapture(_els.btnAttack, _atkPointerId);
      delete _activePointerIds[_atkPointerId];
    }
    _atkPointerId = null;
    _atkLastUpdateMs = 0;
    _atkMode = 'AUTO';
    _atkHistory = [];
    _atkDragAim.active = false;
    if (_els.btnAttack) _els.btnAttack.classList.remove('is-pressed');
    if (o.clearCombat && NS.state && NS.state.input) {
      NS.state.input.attackHeld = false;
      NS.state.input.attackHoldSec = 0;
      NS.state.input.isAiming = false;
      NS.state.input.aimDragged = false;
      NS.state.input.aimMode = 'AUTO';
      NS.state.input.aimCancelByDodge = false;
      NS.state.input.aimLockedTargetId = null;
      if (NS.state.player && NS.state.player.actionState === 'CHARGE') {
        NS.state.player.actionState = 'IDLE';
        NS.state.player.chargeSec = 0;
        NS.state.player.chargeRatio = 0;
        NS.state.player.chargeNotifiedFull = false;
        NS.state.player.superArmor = false;
      }
    }
  }

  function forceClearJoystickPointer() {
    if (_joyPointerId !== null) {
      safeReleaseCapture(_els.joyZone, _joyPointerId);
      delete _activePointerIds[_joyPointerId];
    }
    _joyPointerId = null;
    _joyLastUpdateMs = 0;
    if (_els.joyBase) {
      _els.joyBase.classList.remove('is-active');
      _els.joyBase.style.left = '';
      _els.joyBase.style.top = '';
    }
    if (_els.joyKnob) _els.joyKnob.style.transform = 'translate(-50%, -50%)';
    if (_els.joyDirArc) _els.joyDirArc.classList.remove('is-aiming');
  }

  function forceClearSkillPointer() {
    if (_skillPointerId !== null) {
      safeReleaseCapture(_els.btnSkill1, _skillPointerId);
      safeReleaseCapture(_els.btnSkill2, _skillPointerId);
      delete _activePointerIds[_skillPointerId];
    }
    _skillPointerId = null;
    _skillSlotActive = 0;
    _skillLastUpdateMs = 0;
    _skillDragAim.active = false;
    if (_els.btnSkill1) _els.btnSkill1.classList.remove('is-pressed');
    if (_els.btnSkill2) _els.btnSkill2.classList.remove('is-pressed');
  }

  function resetAllCombatInputs(opts) {
    if (_resettingUiInputs) return;
    _resettingUiInputs = true;
    var o = opts || {};
    try {
      forceClearAttackPointer({ clearCombat: true });
      forceClearJoystickPointer();
      forceClearSkillPointer();
      _activePointerIds = {};
      _mouseAimDown = false;
      if (o.clearKeys) _keysDown = {};
      if (!o.fromCombat && NS.engine.combat && typeof NS.engine.combat.resetAllCombatInputs === 'function') {
        NS.engine.combat.resetAllCombatInputs({ fromUi: true, clearKeys: !!o.clearKeys });
      }
    } finally {
      _resettingUiInputs = false;
    }
  }

  function getInputDebugState() {
    return {
      atkPointerId: _atkPointerId,
      joyPointerId: _joyPointerId,
      skillPointerId: _skillPointerId,
      atkMode: _atkMode,
      activePointerCount: Object.keys(_activePointerIds).length
    };
  }

  function resolveStableReleaseAim(history, releaseTsMs) {
    if (!Array.isArray(history) || history.length === 0) return null;
    var last = history[history.length - 1];
    if (history.length === 1) return { x: last.x, z: last.z, snapbackFiltered: false };

    var bufMs = (NS.config && NS.config.AIM_RELEASE_BUFFER_MS) || 60;
    var nowMs = (typeof releaseTsMs === 'number' && Number.isFinite(releaseTsMs) && releaseTsMs > 0) ? releaseTsMs : last.ts;
    var anchor = null;
    // Pick the most recent stable vector from 20ms..bufMs before lift-off (outside sudden final slip window)
    for (var i = history.length - 2; i >= 0; i--) {
      var s = history[i];
      var age = nowMs - s.ts;
      if (age >= 18 && age <= bufMs + 45) {
        anchor = s;
        break;
      }
    }
    if (!anchor) anchor = history[history.length - 2];

    var dot = NS.utils.clamp(anchor.x * last.x + anchor.z * last.z, -1, 1);
    var jumpDeg = Math.acos(dot) * (180 / Math.PI);
    var dtTail = Math.max(0, last.ts - anchor.ts);
    var rapidRetract = (anchor.dist > 0 && last.dist < anchor.dist * 0.68 && dtTail <= bufMs + 20);
    if ((jumpDeg >= 14 && dtTail <= bufMs + 20) || rapidRetract) {
      return { x: anchor.x, z: anchor.z, snapbackFiltered: true, jumpDeg: jumpDeg };
    }
    return { x: last.x, z: last.z, snapbackFiltered: false, jumpDeg: jumpDeg };
  }

  var _skillPointerId = null;
  var _skillSlotActive = 0;
  var _skillOriginX = 0;
  var _skillOriginY = 0;
  var _skillDragAim = { x: 0, z: 1, active: false };

  var _mouseAimDown = false;
  var _lastMouseClient = { x: 0, y: 0 };

  var _floatingTexts = [];
  var _floatPool = [];
  var _FLOAT_POOL_CAP = 32;
  var _healFloatCount = 0;
  var _toastTimer = 0;
  var _hintTimer = 0;
  var _levelupBannerTimer = 0;
  var _draftLockRemainMs = 0;
  var _draftLockTimerId = 0;
  var _customizeOpen = false;
  var _customizeTab = 'weapons';
  var _buildDrawerOpen = false;
  var _metaModalKind = null;
  var _talentActiveTree = 'common';
  var _achSkinTab = 'skins';
  var _skinWeaponTab = 'melee_shield';
  var _cloudPasscodeSession = '';
  var _cloudStatusMsg = '';
  var _cloudStatusTone = '';
  var _coopStatusMsg = '';
  var _coopStatusTone = '';
  var _coopJoinCodeVal = '';
  var _routePreviewNodeId = null;
  var _routeLastRenderedKey = '';
  var _listeners = [];

  function on(el, type, fn, opts) {
    if (!el) return;
    el.addEventListener(type, fn, opts);
    _listeners.push({ el: el, type: type, fn: fn, opts: opts });
  }

  function unlockAudioOnGesture() {
    if (NS.engine.audio) NS.engine.audio.unlock();
  }

  function showToast(msg) {
    if (!_els.toast) return;
    // Phase 4A.1: Single authoritative downed banner (#coop-status-banner); never duplicate '隊友倒地' in toast!
    if (typeof msg === 'string' && msg.indexOf('隊友倒地') !== -1) return;
    _els.toast.textContent = msg;
    _els.toast.classList.add('is-visible');
    _toastTimer = 2.2;
  }

  function showStage1Hint() {
    if (!_els.stage1Hint) return;
    // Phase 4B.3: Never overlap non-combat top bar (#noncombat-bar) or modal states!
    var m = NS.state && NS.state.mode;
    if (m && m !== 'dungeon' && m !== 'lobby') {
      _els.stage1Hint.classList.remove('is-visible');
      _hintTimer = 0;
      return;
    }
    if ((_els.noncombatBar && _els.noncombatBar.classList.contains('is-visible')) ||
        (_els.bossHud && _els.bossHud.classList.contains('is-visible'))) {
      _els.stage1Hint.classList.remove('is-visible');
      _hintTimer = 0;
      return;
    }
    _els.stage1Hint.classList.add('is-visible');
    _hintTimer = 7.5;
  }

  function toggleFullscreen() {
    unlockAudioOnGesture();
    var doc = document;
    var root = doc.documentElement;
    var isFs = !!(doc.fullscreenElement || doc.webkitFullscreenElement);
    try {
      if (!isFs) {
        var req = root.requestFullscreen || root.webkitRequestFullscreen;
        if (req) {
          var p = req.call(root);
          if (p && typeof p.catch === 'function') {
            p.catch(function () { showToast('此瀏覽器限制自動全螢幕'); });
          }
        }
      } else {
        var exit = doc.exitFullscreen || doc.webkitExitFullscreen;
        if (exit) {
          var p2 = exit.call(doc);
          if (p2 && typeof p2.catch === 'function') p2.catch(function () {});
        }
      }
    } catch (_e) {
      showToast('全螢幕切換受限');
    }
  }

  function updateKeyboardMoveVector() {
    if (_joyPointerId !== null) return;
    var mx = 0;
    var mz = 0;
    if (_keysDown.KeyA || _keysDown.ArrowLeft) mx -= 1;
    if (_keysDown.KeyD || _keysDown.ArrowRight) mx += 1;
    if (_keysDown.KeyW || _keysDown.ArrowUp) mz -= 1;
    if (_keysDown.KeyS || _keysDown.ArrowDown) mz += 1;
    var len = Math.sqrt(mx * mx + mz * mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    NS.state.input.moveX = mx;
    NS.state.input.moveZ = mz;
  }

  function updateMouseAimFromClient(clientX, clientY) {
    var p = NS.state.player;
    var canvas = NS.state.renderer.webgl ? NS.state.renderer.webgl.domElement : null;
    if (!p || !canvas || !NS.engine.camera) return null;
    var hit = NS.engine.camera.screenToGroundPoint(clientX, clientY, canvas);
    if (!hit) return null;
    var dx = hit.x - p.x;
    var dz = hit.z - p.z;
    var len = Math.sqrt(dx * dx + dz * dz);
    if (len < 0.05) return null;
    var dir = { x: dx / len, z: dz / len };
    NS.state.input.aimX = dir.x;
    NS.state.input.aimZ = dir.z;
    NS.state.input.pointerAimWorld = hit;
    return dir;
  }

  function createSvgIcon(kind) {
    var SVG_NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    function addPath(d, fillCol) {
      var p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      if (fillCol) p.setAttribute('fill', fillCol);
      svg.appendChild(p);
    }

    if (kind === 'crossed_swords') {
      addPath('M5 19 L19 5 M15 5 L19 5 L19 9 M7 13 L11 17 M4 16 L8 20');
      addPath('M19 19 L5 5 M9 5 L5 5 L5 9 M17 13 L13 17 M20 16 L16 20');
    } else if (kind === 'melee_shield') {
      addPath('M12 3 L19 6 V12 C19 16.4 15.9 19.6 12 21 C8.1 19.6 5 16.4 5 12 V6 Z', 'rgba(245,197,66,0.14)');
      addPath('M12 7 V16 M8.5 11.5 H15.5');
    } else if (kind === 'melee_greatsword') {
      addPath('M18 3 L20 5 L10 15 L8 13 Z', 'rgba(245,197,66,0.18)');
      addPath('M6 11 L13 18 M4 20 L8.5 15.5');
    } else if (kind === 'melee_dualblade') {
      addPath('M6 4 L17 15 M15 17 L19 20 M14 14 L18 12');
      addPath('M18 4 L7 15 M9 17 L5 20 M10 14 L6 12');
    } else if (kind === 'ranged_longbow') {
      addPath('M15 4 C19.5 8 19.5 16 15 20');
      addPath('M15 4 L15 20');
      addPath('M5 12 H18 M15 9 L18.5 12 L15 15');
    } else if (kind === 'ranged_crossbow') {
      addPath('M5 12 H19 M12 5 V19');
      addPath('M6 7 C10 10 14 10 18 7');
      addPath('M16 9.5 L19.5 12 L16 14.5');
    } else if (kind === 'ranged_magicbow') {
      addPath('M14 4 C19 7.5 19 16.5 14 20');
      addPath('M14 4 L14 20');
      addPath('M7 12 L10 9 L13 12 L10 15 Z', 'rgba(245,197,66,0.22)');
      addPath('M4 12 H7');
    } else if (kind === 'route_map') {
      addPath('M3 6.5 L9 4 L15 6.5 L21 4 V17.5 L15 20 L9 17.5 L3 20 Z', 'rgba(245,197,66,0.14)');
      addPath('M9 4 V17.5 M15 6.5 V20');
    } else if (kind === 'node_combat') {
      addPath('M5 19 L19 5 M15 5 L19 5 L19 9 M7 13 L11 17 M4 16 L8 20');
      addPath('M19 19 L5 5 M9 5 L5 5 L5 9 M17 13 L13 17 M20 16 L16 20');
    } else if (kind === 'node_elite') {
      addPath('M6 9 L8 5 L12 7.5 L16 5 L18 9', 'rgba(248,113,113,0.22)');
      addPath('M7 10 C7 7.5 17 7.5 17 10 V14.5 C17 16.5 15.2 18 14 18.4 V20 H10 V18.4 C8.8 18 7 16.5 7 14.5 Z', 'rgba(248,113,113,0.16)');
      addPath('M9.5 13 H10.2 M13.8 13 H14.5 M11.5 15.5 H12.5');
    } else if (kind === 'node_shop') {
      addPath('M8.5 7 L10 4 H14 L15.5 7', 'rgba(245,197,66,0.18)');
      addPath('M6 12 C6 9 8.5 7 12 7 C15.5 7 18 9 18 12 C18 16.5 15.8 20 12 20 C8.2 20 6 16.5 6 12 Z', 'rgba(245,197,66,0.20)');
      addPath('M12 10.5 V16.5 M10 12.2 H14 M10 15 H14');
    } else if (kind === 'node_camp') {
      addPath('M12 4 C14.5 7 16 9.5 16 12.5 C16 15 14.2 17 12 17 C9.8 17 8 15 8 12.5 C8 10.5 9.2 8.6 10.5 7.4 C10.6 9.2 11.4 9.8 12 10.5 C12.4 8.5 12.8 6.5 12 4 Z', 'rgba(52,211,153,0.22)');
      addPath('M5 20 L19 17 M5 17 L19 20');
    } else if (kind === 'node_event') {
      addPath('M3 12 C5.8 7.5 8.8 6 12 6 C15.2 6 18.2 7.5 21 12 C18.2 16.5 15.2 18 12 18 C8.8 18 5.8 16.5 3 12 Z', 'rgba(167,139,250,0.18)');
      addPath('M12 9 L14.5 12 L12 15 L9.5 12 Z', 'rgba(245,197,66,0.26)');
    } else if (kind === 'node_boss') {
      addPath('M4 17 L6 7 L10 11 L12 5 L14 11 L18 7 L20 17 Z', 'rgba(245,197,66,0.26)');
      addPath('M5 20 H19 M9 14 H15');
    }
    return svg;
  }

  function isCustomizeOpen() {
    return !!_customizeOpen;
  }

  function setCustomizeTab(tab) {
    _customizeTab = (tab === 'style') ? 'style' : 'weapons';
    var isStyle = (_customizeTab === 'style');
    if (_els.tabCustWeapons) {
      _els.tabCustWeapons.classList.toggle('is-active', !isStyle);
      _els.tabCustWeapons.setAttribute('aria-selected', isStyle ? 'false' : 'true');
    }
    if (_els.tabCustStyle) {
      _els.tabCustStyle.classList.toggle('is-active', isStyle);
      _els.tabCustStyle.setAttribute('aria-selected', isStyle ? 'true' : 'false');
    }
    if (_els.paneCustWeapons) _els.paneCustWeapons.classList.toggle('is-active', !isStyle);
    if (_els.paneCustStyle) _els.paneCustStyle.classList.toggle('is-active', isStyle);
  }

  function getCustomizeTab() {
    return _customizeTab;
  }

  function setCustomizeOpen(open) {
    _customizeOpen = !!open && !(NS.state && NS.state.run && NS.state.run.active);
    if (_els.customizeDrawer) {
      _els.customizeDrawer.classList.toggle('is-open', _customizeOpen);
    }
    if (_els.btnCustomize) {
      _els.btnCustomize.classList.toggle('is-open', _customizeOpen);
      _els.btnCustomize.setAttribute('aria-expanded', _customizeOpen ? 'true' : 'false');
    }
    if (document.body) {
      document.body.classList.toggle('lobby-drawer-open', _customizeOpen);
    }
    if (_customizeOpen) {
      refreshCustomizeSelection();
    }
  }

  function setBuildDrawerOpen(open) {
    _buildDrawerOpen = !!open;
    if (_els.buildDrawer) {
      _els.buildDrawer.classList.toggle('is-open', _buildDrawerOpen);
    }
    // Solo mode pauses simulation while viewing build drawer
    if (NS.state.run.active && NS.state.run.mode === 'solo') {
      NS.state.uiPaused = _buildDrawerOpen;
    } else {
      NS.state.uiPaused = false;
    }
    if (_buildDrawerOpen) {
      renderBuildDrawer();
    }
  }

  function renderBuildDrawer() {
    var p = NS.state.player;
    if (!p || !_els.buildBody) return;
    _els.buildBody.textContent = '';

    var w = NS.data.weapons[p.weaponId];
    var summary = document.createElement('div');
    summary.className = 'dc-loadout-summary';
    var sumLeft = document.createElement('span');
    sumLeft.textContent = '配裝武器：' + (w ? w.name : p.weaponId);
    var sumRight = document.createElement('span');
    sumRight.textContent = 'Lv.' + (NS.state.run.active ? NS.state.run.sharedLevel : 1) + ' · ' + p.gold + 'G';
    summary.appendChild(sumLeft);
    summary.appendChild(sumRight);
    _els.buildBody.appendChild(summary);

    // 0. Phase 6.2: 契印天賦加成 (Live Active Meta Talents Summary)
    if (NS.data.meta && NS.data.meta.getActiveTalentSummaryList) {
      var metaSec = document.createElement('div');
      metaSec.className = 'dc-tier-section is-tier-meta';
      var metaHead = document.createElement('div');
      metaHead.className = 'dc-tier-heading';
      var activeTalents = NS.data.meta.getActiveTalentSummaryList(NS.state.meta, p.weaponId, {
        resonanceActive: !!(p.computedMods && p.computedMods.resonanceActive)
      });
      var metaHeadL = document.createElement('span');
      metaHeadL.textContent = '契印天賦加成';
      var metaHeadR = document.createElement('span');
      metaHeadR.textContent = activeTalents.length + ' 項生效';
      metaHead.appendChild(metaHeadL);
      metaHead.appendChild(metaHeadR);
      metaSec.appendChild(metaHead);

      var mMods = p.computedMods || {};
      var totalsRow = document.createElement('div');
      totalsRow.className = 'dc-meta-totals-row';
      var statPills = [];
      if ((mMods.dmgPct || 0) > 0) statPills.push({ label: '攻擊 +' + Math.round(mMods.dmgPct * 100) + '%', cls: '' });
      if ((mMods.flatHp || 0) > 0 || (mMods.hpPct || 0) > 0) {
        statPills.push({ label: '生命 ' + Math.round(p.maxHp || 0), cls: '' });
      }
      if ((mMods.critChance || 0) > 0) statPills.push({ label: '暴擊 +' + Math.round(mMods.critChance * 100) + '%', cls: '' });
      if ((mMods.dbCritLifestealPct || 0) > 0) statPills.push({ label: '暴擊吸血 ' + Math.round(mMods.dbCritLifestealPct * 100) + '%', cls: 'is-vamp' });
      if ((mMods.cdrPct || 0) > 0) statPills.push({ label: '冷卻 -' + Math.round(mMods.cdrPct * 100) + '%', cls: '' });
      for (var spI = 0; spI < statPills.length; spI++) {
        var spEl = document.createElement('span');
        spEl.className = 'dc-meta-total-pill' + (statPills[spI].cls ? (' ' + statPills[spI].cls) : '');
        spEl.textContent = statPills[spI].label;
        totalsRow.appendChild(spEl);
      }
      if (statPills.length > 0) metaSec.appendChild(totalsRow);

      var mWrap = document.createElement('div');
      mWrap.className = 'dc-meta-chip-list';
      if (!activeTalents.length) {
        var mEmpty = document.createElement('span');
        mEmpty.className = 'dc-chip';
        mEmpty.textContent = '尚未投資生效天賦';
        mWrap.appendChild(mEmpty);
      } else {
        for (var mtI = 0; mtI < activeTalents.length; mtI++) {
          var mt = activeTalents[mtI];
          var mChip = document.createElement('span');
          mChip.className = 'dc-meta-chip' + (mt.tier >= 2 && (mt.treeId || mt.tree) !== 'common' ? ' is-branch' : '');
          mChip.textContent = mt.name + ' Lv.' + (mt.lv !== undefined ? mt.lv : (mt.level || 1));
          mWrap.appendChild(mChip);
        }
      }
      metaSec.appendChild(mWrap);
      _els.buildBody.appendChild(metaSec);
    }

    // 1. 升級卡（翡翠綠／天藍基礎成長 + 5 格進度點）
    var upSec = document.createElement('div');
    upSec.className = 'dc-tier-section is-tier-upgrade';
    var upHead = document.createElement('div');
    upHead.className = 'dc-tier-heading';
    var uIds = Object.keys(p.upgradeCards || {});
    var upHeadL = document.createElement('span');
    upHeadL.textContent = '升級卡 · 基礎成長';
    var upHeadR = document.createElement('span');
    upHeadR.textContent = uIds.length + ' 項（上限 Lv.5）';
    upHead.appendChild(upHeadL);
    upHead.appendChild(upHeadR);
    upSec.appendChild(upHead);

    var uWrap = document.createElement('div');
    uWrap.className = 'dc-upgrade-list';
    if (!uIds.length) {
      var uEmpty = document.createElement('span');
      uEmpty.className = 'dc-chip';
      uEmpty.textContent = '尚未取得升級卡';
      uWrap.appendChild(uEmpty);
    } else {
      for (var i = 0; i < uIds.length; i++) {
        var uDef = NS.data.cards && NS.data.cards.upgradeCards[uIds[i]];
        var curLv = p.upgradeCards[uIds[i]] || 0;
        var maxLv = (uDef && uDef.maxLevel) || 5;
        var uCard = document.createElement('div');
        uCard.className = 'dc-upgrade-card';
        var uName = document.createElement('strong');
        uName.textContent = (uDef ? uDef.name : uIds[i]) + ' Lv.' + curLv;
        var pips = document.createElement('div');
        pips.className = 'dc-lv-pips';
        for (var lv = 1; lv <= maxLv; lv++) {
          var pip = document.createElement('span');
          pip.className = 'dc-lv-pip' + (lv <= curLv ? ' is-filled' : '');
          pips.appendChild(pip);
        }
        uCard.appendChild(uName);
        uCard.appendChild(pips);
        uWrap.appendChild(uCard);
      }
    }
    upSec.appendChild(uWrap);
    _els.buildBody.appendChild(upSec);

    // 2. 通關卡（亮紫／霓虹青機制質變，依稀有度加深發光層次）
    var stSec = document.createElement('div');
    stSec.className = 'dc-tier-section is-tier-stage';
    var stHead = document.createElement('div');
    stHead.className = 'dc-tier-heading';
    var stHeadL = document.createElement('span');
    stHeadL.textContent = '通關卡 · 機制質變';
    var stHeadR = document.createElement('span');
    stHeadR.textContent = p.stageCards.length + ' 張';
    stHead.appendChild(stHeadL);
    stHead.appendChild(stHeadR);
    stSec.appendChild(stHead);

    var sWrap = document.createElement('div');
    sWrap.className = 'dc-stage-list';
    if (!p.stageCards.length) {
      var sEmpty = document.createElement('span');
      sEmpty.className = 'dc-chip';
      sEmpty.textContent = '尚未取得通關卡';
      sWrap.appendChild(sEmpty);
    } else {
      for (var s = 0; s < p.stageCards.length; s++) {
        var sDef = NS.data.cards && NS.data.cards.stageCards[p.stageCards[s]];
        var rarityCls = (sDef && sDef.rarity) ? (' is-' + sDef.rarity) : ' is-common';
        var sChip = document.createElement('span');
        sChip.className = 'dc-stage-card' + rarityCls;
        sChip.textContent = sDef ? sDef.name : p.stageCards[s];
        if (sDef && sDef.desc) sChip.title = sDef.desc;
        sWrap.appendChild(sChip);
      }
    }
    stSec.appendChild(sWrap);
    _els.buildBody.appendChild(stSec);

    // 3. 遺物（暖金／琥珀 6 格實體 3x2 裝備方槽）
    var canEdit = NS.state.mode === 'noncombat' || NS.state.mode === 'shop' || NS.state.mode === 'camp' || NS.state.mode === 'reward';
    var maxSlots = NS.config.RELIC_MAX_SLOTS || 6;
    if (_selectedRelicSlot >= p.relics.length) _selectedRelicSlot = p.relics.length > 0 ? 0 : -1;

    var relSec = document.createElement('div');
    relSec.className = 'dc-tier-section is-tier-relic';
    var relHead = document.createElement('div');
    relHead.className = 'dc-tier-heading';
    var relHeadL = document.createElement('span');
    relHeadL.textContent = '遺物裝備槽（' + p.relics.length + ' / ' + maxSlots + '）';
    var relHeadR = document.createElement('span');
    relHeadR.textContent = canEdit ? '非戰鬥可整理' : '戰鬥中鎖定';
    relHead.appendChild(relHeadL);
    relHead.appendChild(relHeadR);
    relSec.appendChild(relHead);

    var rGrid = document.createElement('div');
    rGrid.className = 'dc-relic-grid';
    for (var slot = 0; slot < maxSlots; slot++) {
      (function (slotIdx) {
        var relicId = p.relics[slotIdx] || null;
        var slotEl = document.createElement('button');
        slotEl.type = 'button';
        if (!relicId) {
          slotEl.className = 'dc-relic-slot is-empty';
          slotEl.disabled = true;
          var sNum = document.createElement('span');
          sNum.className = 'dc-relic-slot-num';
          sNum.textContent = '#' + (slotIdx + 1);
          var sLbl = document.createElement('span');
          sLbl.textContent = '空槽';
          slotEl.appendChild(sNum);
          slotEl.appendChild(sLbl);
        } else {
          var rDef = NS.data.cards && NS.data.cards.relics[relicId];
          var isBossRelic = !!(rDef && (rDef.bossExclusive || rDef.bossOnly || rDef.rarity === 'legendary'));
          slotEl.dataset.relicIdx = String(slotIdx);
          slotEl.className = 'dc-relic-slot is-filled' +
            (isBossRelic ? ' is-boss-relic' : '') +
            (_selectedRelicSlot === slotIdx ? ' is-selected' : '');
          var fNum = document.createElement('span');
          fNum.className = 'dc-relic-slot-num';
          fNum.textContent = isBossRelic ? '★ 傳說' : ('槽 #' + (slotIdx + 1));
          var fName = document.createElement('strong');
          fName.textContent = rDef ? rDef.name : relicId;
          slotEl.appendChild(fNum);
          slotEl.appendChild(fName);
          slotEl.addEventListener('click', function () {
            _selectedRelicSlot = (_selectedRelicSlot === slotIdx) ? -1 : slotIdx;
            renderBuildDrawer();
          });
        }
        rGrid.appendChild(slotEl);
      })(slot);
    }
    relSec.appendChild(rGrid);

    // Inline detail & non-combat Drop/Salvage bar for selected equipped relic slot
    var activeSlot = _selectedRelicSlot >= 0 && _selectedRelicSlot < p.relics.length ? _selectedRelicSlot : (p.relics.length > 0 ? 0 : -1);
    if (activeSlot >= 0) {
      var selId = p.relics[activeSlot];
      var selDef = NS.data.cards && NS.data.cards.relics[selId];
      var detail = document.createElement('div');
      detail.className = 'dc-relic-detail-bar';
      var dTitle = document.createElement('strong');
      dTitle.textContent = (selDef ? selDef.name : selId) + '（槽 #' + (activeSlot + 1) + '）';
      var dDesc = document.createElement('small');
      dDesc.textContent = selDef ? selDef.desc : '';
      detail.appendChild(dTitle);
      detail.appendChild(dDesc);

      if (canEdit) {
        var ops = document.createElement('div');
        ops.className = 'dc-relic-ops';

        var dropBtn = document.createElement('button');
        dropBtn.type = 'button';
        dropBtn.className = 'dc-mini-btn';
        dropBtn.textContent = '丟出給隊友';
        dropBtn.addEventListener('click', function () {
          NS.engine.combat.dropRelicToGround(activeSlot);
          _selectedRelicSlot = -1;
          renderBuildDrawer();
        });

        var salvBtn = document.createElement('button');
        salvBtn.type = 'button';
        salvBtn.className = 'dc-mini-btn';
        salvBtn.textContent = '分解 (+' + (selDef ? selDef.salvageGold : 35) + 'G)';
        salvBtn.addEventListener('click', function () {
          NS.engine.combat.salvageRelic(activeSlot);
          _selectedRelicSlot = -1;
          renderBuildDrawer();
        });

        ops.appendChild(dropBtn);
        ops.appendChild(salvBtn);
        detail.appendChild(ops);
      }
      relSec.appendChild(detail);
    }

    _els.buildBody.appendChild(relSec);
  }

  // ==================== PHASE 2 MODAL RENDERERS ====================

  function showLevelUpBanner(lv) {
    if (!_els.levelupBanner) return;
    _els.levelupBanner.textContent = '▲ 等級提升（Lv.' + (lv || 2) + '）！通關後領取升級卡';
    _els.levelupBanner.classList.add('is-visible');
    _levelupBannerTimer = 2.8;
  }

  function showChapterTransitionBanner(title, sub, durationSec) {
    if (!_els.chTransBanner) return;
    var dur = (typeof durationSec === 'number' && durationSec > 0) ? durationSec : 1.8;
    if (_els.chTransKicker) _els.chTransKicker.textContent = 'EXPEDITION CHAPTER';
    if (_els.chTransTitle) _els.chTransTitle.textContent = title || '第二章 · 熔核鍛造場';
    if (_els.chTransSub) _els.chTransSub.textContent = sub || '全隊生命 100% 回復 · 構築完整繼承';
    _els.chTransBanner.classList.remove('is-fading');
    _els.chTransBanner.classList.add('is-visible');
    _els.chTransBanner.setAttribute('aria-hidden', 'false');
    _chTransTimer = dur;
  }

  function hideChapterTransitionBanner() {
    _chTransTimer = 0;
    if (!_els.chTransBanner) return;
    _els.chTransBanner.classList.remove('is-visible', 'is-fading');
    _els.chTransBanner.setAttribute('aria-hidden', 'true');
  }

  function getEffectiveDifficultyCap() {
    var net = NS.engine && NS.engine.net;
    if (net && net.getEffectiveUnlockCaps) {
      var caps = net.getEffectiveUnlockCaps();
      return Math.max(1, Math.min(3, (caps && caps.maxDifficulty) || 1));
    }
    var meta = NS.state && NS.state.meta;
    return Math.max(1, Math.min(3, (meta && meta.unlockedDifficulty) || 1));
  }

  function openDifficultySelectModal() {
    if (!openRunModal('選擇遠征難度')) return false;
    _diffSelectOpen = true;
    if (_els.runModalCard) _els.runModalCard.classList.add('is-diff-select');

    var net = NS.engine && NS.engine.net;
    var caps = (net && net.getEffectiveUnlockCaps)
      ? net.getEffectiveUnlockCaps()
      : { maxDifficulty: getEffectiveDifficultyCap(), isCoopIntersection: false, diffBlockerName: '' };
    var effMax = Math.max(1, Math.min(3, caps.maxDifficulty || 1));
    var selState = NS.state.lobbySelection || (NS.state.lobbySelection = { chapterId: 'ch1_mist', difficulty: 1 });
    selState.chapterId = 'ch1_mist';
    selState.difficulty = NS.utils.clamp(selState.difficulty || 1, 1, effMax);

    var note = document.createElement('div');
    note.id = 'diff-modal-note';
    note.className = 'dc-diff-note';
    note.textContent = caps.isCoopIntersection
      ? ('自第一章第 1 層直推全三章 · 雙人最高共容難度：難度 ' + (effMax === 3 ? 'III' : (effMax === 2 ? 'II' : 'I')))
      : '自第一章第 1 層起跑，連貫直推全三章遠征';
    _els.modalBody.appendChild(note);

    var grid = document.createElement('div');
    grid.id = 'diff-select-grid';
    grid.className = 'dc-diff-grid';

    var diffSpecs = [
      { lv: 1, badge: '報酬 1.0x', title: '難度 I · 探索', meta: '標準敵方數值 · 初始武器 Lv.4 轉職' },
      { lv: 2, badge: '報酬 1.75x', title: '難度 II · 菁英', meta: '敵血 1.5x · 敵攻 1.3x · 專精武器直接出戰' },
      { lv: 3, badge: '報酬 2.8x', title: '難度 III · 夢魘', meta: '敵血 2.2x · 敵攻 1.7x · 通關解鎖星輝流光' }
    ];

    function renderDiffCards() {
      grid.textContent = '';
      for (var i = 0; i < diffSpecs.length; i++) {
        (function (sp) {
          var chk = (net && net.checkUnlockAllowed)
            ? net.checkUnlockAllowed(1, sp.lv, { allowDebugBypass: false })
            : { ok: sp.lv <= effMax, reason: '尚待通關前置難度' };
          var locked = !chk.ok;
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.id = 'btn-diff-card-' + sp.lv;
          btn.className = 'dc-diff-card' + (selState.difficulty === sp.lv ? ' is-selected' : '') + (locked ? ' is-locked' : '');
          btn.disabled = locked;

          var badge = document.createElement('span');
          badge.className = 'dc-diff-badge';
          badge.textContent = (locked ? '🔒 ' : '') + sp.badge;

          var title = document.createElement('div');
          title.className = 'dc-diff-title';
          title.textContent = sp.title;

          var metaEl = document.createElement('div');
          metaEl.className = 'dc-diff-meta';
          metaEl.textContent = sp.meta;

          btn.appendChild(badge);
          btn.appendChild(title);
          btn.appendChild(metaEl);

          if (locked && chk.reason) {
            var lockReason = document.createElement('div');
            lockReason.className = 'dc-diff-lock-reason';
            lockReason.textContent = chk.reason;
            btn.appendChild(lockReason);
          }

          btn.addEventListener('click', function () {
            if (locked) return;
            unlockAudioOnGesture();
            selState.difficulty = sp.lv;
            selState.chapterId = 'ch1_mist';
            refreshLobbyStatusUI();
            renderDiffCards();
          });
          grid.appendChild(btn);
        })(diffSpecs[i]);
      }
    }
    renderDiffCards();
    _els.modalBody.appendChild(grid);

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'btn-diff-cancel';
    cancelBtn.className = 'dc-top-btn';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      closeDifficultySelectModal();
    });

    var confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'btn-diff-confirm';
    confirmBtn.className = 'dc-top-btn is-launch';
    confirmBtn.textContent = '啟程出戰';
    confirmBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      var chosen = NS.utils.clamp(selState.difficulty || 1, 1, effMax);
      closeDifficultySelectModal();
      var pNow = NS.state.player;
      if (chosen === 1 && pNow && pNow.weaponId !== 'melee_shield' && pNow.weaponId !== 'ranged_longbow') {
        showToast('難度 I 以初始武器開局，Lv.4 可轉職分支並即時激活流派');
      }
      NS.engine.combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: chosen, formalEmbark: true });
    });

    _els.modalFooter.appendChild(cancelBtn);
    _els.modalFooter.appendChild(confirmBtn);
    return true;
  }

  function closeDifficultySelectModal() {
    resetAllCombatInputs();
    _diffSelectOpen = false;
    hideRunModal();
  }

  function isDraftLocked() {
    return _draftLockRemainMs > 0;
  }

  function unlockDraftLock() {
    if (_draftLockTimerId) {
      clearTimeout(_draftLockTimerId);
      _draftLockTimerId = 0;
    }
    _draftLockRemainMs = 0;
    if (_els.runModalCard) {
      _els.runModalCard.classList.remove('is-draft-locked');
      _els.runModalCard.classList.add('is-draft-unlocked');
    }
    if (_els.runModalLock) {
      _els.runModalLock.classList.remove('is-locking');
      _els.runModalLock.classList.add('is-unlocked');
    }
    if (_els.runModalLockText) _els.runModalLockText.textContent = '已解鎖 · 請選擇獎勵卡片';
  }

  function startDraftLock(ms) {
    var dur = (typeof ms === 'number' && ms >= 0) ? ms : ((NS.config && NS.config.DRAFT_LOCK_MS) || 800);
    if (_draftLockTimerId) {
      clearTimeout(_draftLockTimerId);
      _draftLockTimerId = 0;
    }
    _draftLockRemainMs = dur;
    if (_els.runModalCard) {
      _els.runModalCard.classList.add('is-draft-locked');
      _els.runModalCard.classList.remove('is-draft-unlocked');
    }
    if (_els.runModalLock) {
      _els.runModalLock.classList.add('is-visible');
      _els.runModalLock.classList.remove('is-unlocked');
      _els.runModalLock.classList.remove('is-locking');
      // Force CSS reflow to restart 0.8s linear progress bar on consecutive reward cards
      void _els.runModalLock.offsetWidth;
      _els.runModalLock.classList.add('is-locking');
    }
    if (_els.runModalLockText) _els.runModalLockText.textContent = '選卡保護中（0.8 秒防誤觸）…';
    if (dur > 0) {
      _draftLockTimerId = setTimeout(function () {
        if (_draftLockRemainMs > 0) unlockDraftLock();
      }, dur);
    } else {
      unlockDraftLock();
    }
  }

  function advanceDraftLockForTest(ms) {
    if (_draftLockRemainMs <= 0) return false;
    _draftLockRemainMs = Math.max(0, _draftLockRemainMs - Math.max(0, Number(ms) || 0));
    if (_draftLockRemainMs <= 0) unlockDraftLock();
    return _draftLockRemainMs <= 0;
  }

  function hideRunModal() {
    resetAllCombatInputs();
    if (_draftLockTimerId) { clearTimeout(_draftLockTimerId); _draftLockTimerId = 0; }
    _draftLockRemainMs = 0;
    _diffSelectOpen = false;
    if (_els.runModal) _els.runModal.classList.remove('is-visible');
    if (_els.runModalCard) {
      _els.runModalCard.classList.remove('dc-card-modal-upgrade', 'dc-card-modal-stage', 'is-draft-locked', 'is-draft-unlocked', 'is-glory-clear', 'is-diff-select');
    }
    if (_els.runModalLock) _els.runModalLock.classList.remove('is-visible', 'is-locking', 'is-unlocked');
  }

  function openRunModal(titleText) {
    resetAllCombatInputs();
    if (!_els.runModal || !_els.modalTitle || !_els.modalBody || !_els.modalFooter) return false;
    if (_draftLockTimerId) { clearTimeout(_draftLockTimerId); _draftLockTimerId = 0; }
    _draftLockRemainMs = 0;
    _diffSelectOpen = false;
    if (_els.runModalCard) {
      _els.runModalCard.classList.remove('dc-card-modal-upgrade', 'dc-card-modal-stage', 'is-draft-locked', 'is-draft-unlocked', 'is-glory-clear', 'is-diff-select');
    }
    if (_els.runModalSub) _els.runModalSub.textContent = '';
    if (_els.runModalLock) _els.runModalLock.classList.remove('is-visible', 'is-locking', 'is-unlocked');
    _els.modalTitle.textContent = titleText;
    _els.modalBody.textContent = '';
    _els.modalFooter.textContent = '';
    _els.runModal.classList.add('is-visible');
    return true;
  }

  function renderDraftModal(draft) {
    if (!draft || !openRunModal(draft.title)) return;
    var p = NS.state.player;
    var grid = document.createElement('div');
    grid.className = 'dc-modal-grid';

    // Reward queue progress pill (e.g. 獎勵 1/2 · 升級卡 -> 獎勵 2/2 · 通關卡)
    if (_els.runModalSub && draft.queueTotal >= 1) {
      var qBadge = document.createElement('span');
      var qTypeLabel = draft.type === 'upgrade' ? '升級卡' : (draft.type === 'stage' ? '通關卡' : (draft.type === 'boss_relic' ? '首領遺物' : (draft.type === 'elite_relic' ? '菁英遺物' : (draft.type === 'class_change' ? '轉職覺醒' : '遺物抉擇'))));
      qBadge.className = 'dc-queue-badge' + (draft.type === 'upgrade' ? ' is-upgrade' : (draft.type === 'stage' ? ' is-stage' : ''));
      qBadge.textContent = '獎勵 ' + (draft.queueIndex || 1) + '/' + (draft.queueTotal || 1) + ' · ' + qTypeLabel;
      _els.runModalSub.appendChild(qBadge);
    }

    // Apply strong visual differentiation theme class on modal card
    if (_els.runModalCard) {
      if (draft.type === 'upgrade') _els.runModalCard.classList.add('dc-card-modal-upgrade');
      else if (draft.type === 'stage') _els.runModalCard.classList.add('dc-card-modal-stage');
    }

    // Start 0.8s (800ms) anti-misclick lock on EVERY card modal open & consecutive reward switch!
    startDraftLock((NS.config && NS.config.DRAFT_LOCK_MS) || 800);

    if (draft.type === 'class_change') {
      for (var c = 0; c < draft.choices.length; c++) {
        (function (ch) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'dc-choice-card is-legendary';

          var tag = document.createElement('span');
          tag.className = 'dc-choice-tag';
          tag.textContent = ch.subtitle;

          var title = document.createElement('div');
          title.className = 'dc-choice-title';
          title.textContent = ch.name;

          var desc = document.createElement('div');
          desc.className = 'dc-choice-desc';
          desc.textContent = '蓄力：' + ch.chargeName + '｜技1：' + ch.skill1 + '｜大招：' + ch.skill2;

          btn.appendChild(tag);
          btn.appendChild(title);
          btn.appendChild(desc);
          btn.addEventListener('click', function () {
            if (isDraftLocked()) return;
            NS.engine.combat.pickClassChange(ch.id);
          });
          grid.appendChild(btn);
        })(draft.choices[c]);
      }
      _els.modalBody.appendChild(grid);
      return;
    }

    if (draft.type === 'elite_relic' || draft.type === 'boss_relic') {
      var isBossRelDraft = draft.type === 'boss_relic';
      for (var er = 0; er < draft.choices.length; er++) {
        (function (rel) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'dc-choice-card is-tier-relic' + (rel.rarity ? (' is-' + rel.rarity) : '');
          btn.dataset.relicChoiceId = rel.id;

          var tag = document.createElement('span');
          tag.className = 'dc-choice-tag';
          tag.textContent = isBossRelDraft ? '首領戰利 · 傳說遺物三選一' : '菁英戰利 · 遺物三選一';

          var title = document.createElement('div');
          title.className = 'dc-choice-title';
          title.textContent = rel.name;

          var desc = document.createElement('div');
          desc.className = 'dc-choice-desc';
          desc.textContent = rel.desc;

          btn.appendChild(tag);
          btn.appendChild(title);
          btn.appendChild(desc);
          btn.addEventListener('click', function () {
            if (isDraftLocked()) return;
            NS.engine.combat.pickEliteRelic(rel.id);
          });
          grid.appendChild(btn);
        })(draft.choices[er]);
      }
      _els.modalBody.appendChild(grid);
      return;
    }

    if (draft.type === 'relic_replace') {
      var incoming = draft.relic;
      var intro = document.createElement('div');
      intro.className = 'dc-currency-banner';
      intro.textContent = '新遺物：' + incoming.name + ' — ' + incoming.desc;
      _els.modalBody.appendChild(intro);

      for (var r = 0; r < p.relics.length; r++) {
        (function (slotIdx, rId) {
          var cur = NS.data.cards.relics[rId];
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'dc-choice-card is-tier-relic';

          var tag = document.createElement('span');
          tag.className = 'dc-choice-tag';
          tag.textContent = '替換欄位 ' + (slotIdx + 1) + '（舊遺物將丟地給隊友）';

          var title = document.createElement('div');
          title.className = 'dc-choice-title';
          title.textContent = cur ? cur.name : rId;

          var desc = document.createElement('div');
          desc.className = 'dc-choice-desc';
          desc.textContent = cur ? cur.desc : '';

          btn.appendChild(tag);
          btn.appendChild(title);
          btn.appendChild(desc);
          btn.addEventListener('click', function () {
            if (isDraftLocked()) return;
            NS.engine.combat.resolveRelicReplace(slotIdx);
          });
          grid.appendChild(btn);
        })(r, p.relics[r]);
      }
      _els.modalBody.appendChild(grid);

      var salvIncoming = document.createElement('button');
      salvIncoming.type = 'button';
      salvIncoming.className = 'dc-top-btn';
      salvIncoming.textContent = '分解新遺物 (+' + incoming.salvageGold + ' 金幣)';
      salvIncoming.addEventListener('click', function () {
        if (isDraftLocked()) return;
        NS.engine.combat.resolveRelicReplace(-1);
      });
      _els.modalFooter.appendChild(salvIncoming);
      return;
    }

    var RARITY_CN = { common: '普通藍', rare: '稀有紫', epic: '史詩金', legendary: '傳說金' };

    // Upgrade Card (Emerald/Sky-Blue Stat Growth, 5-pip Lv.X -> Lv.Y, NO reroll) vs. Stage Card (Purple/Gold Rarity Ribbon + Fate Reroll)
    for (var i = 0; i < draft.choices.length; i++) {
      (function (ch) {
        var btn = document.createElement('button');
        btn.type = 'button';
        var tierCls = draft.type === 'upgrade' ? ' is-tier-upgrade' : ' is-tier-stage';
        btn.className = 'dc-choice-card' + tierCls + (ch.rarity ? ' is-' + ch.rarity : '');

        if (draft.type === 'upgrade') {
          var badge = document.createElement('span');
          badge.className = 'dc-up-badge';
          badge.textContent = '基礎數值疊加 · ' + (ch.tag || '成長');

          var title = document.createElement('div');
          title.className = 'dc-choice-title';
          title.textContent = ch.name;

          var maxCap = ch.maxStacks || ch.maxLevel || 3;
          var lvLine = document.createElement('div');
          lvLine.className = 'dc-up-lv-line';
          lvLine.textContent = ch.kind === 'fallback'
            ? '保底戰備補給'
            : ('疊層 ' + ch.currentLevel + '/' + maxCap + ' → ' + ch.nextLevel + '/' + maxCap);

          var statTrack = document.createElement('div');
          statTrack.className = 'dc-up-stat-track';
          var statFill = document.createElement('div');
          var nextLvClamped = Math.max(1, Math.min(5, ch.nextLevel || 1));
          statFill.className = 'dc-up-stat-fill is-lv' + nextLvClamped;
          statTrack.appendChild(statFill);

          var pips = document.createElement('div');
          pips.className = 'dc-lv-pips';
          var maxPip = maxCap;
          for (var pIdx = 0; pIdx < maxPip; pIdx++) {
            var pip = document.createElement('span');
            if (pIdx < (ch.currentLevel || 0)) pip.className = 'dc-lv-pip is-filled';
            else if (pIdx === (ch.currentLevel || 0)) pip.className = 'dc-lv-pip is-next';
            else pip.className = 'dc-lv-pip';
            pips.appendChild(pip);
          }

          var desc = document.createElement('div');
          desc.className = 'dc-choice-desc';
          desc.textContent = ch.desc;

          btn.appendChild(badge);
          btn.appendChild(title);
          btn.appendChild(lvLine);
          btn.appendChild(statTrack);
          btn.appendChild(pips);
          btn.appendChild(desc);
        } else {
          var rarKey = ch.rarity || 'common';
          var ribbon = document.createElement('div');
          ribbon.className = 'dc-rarity-ribbon is-' + rarKey;
          var rName = document.createElement('span');
          rName.textContent = '✦ ' + (RARITY_CN[rarKey] || rarKey.toUpperCase());
          var rBadge = document.createElement('span');
          rBadge.className = 'dc-stage-badge';
          rBadge.textContent = ch.kind === 'fallback' ? '保底戰備' : '流派質變';
          ribbon.appendChild(rName);
          ribbon.appendChild(rBadge);
          if (ch.kind !== 'fallback') {
            var stPill = document.createElement('span');
            stPill.className = 'dc-stage-stack-pill';
            stPill.textContent = (ch.currentStacks || 0) + '/' + (ch.maxStacks || 3) + ' → ' + (ch.nextStacks || 1) + '/' + (ch.maxStacks || 3);
            ribbon.appendChild(stPill);
          }

          var sTitle = document.createElement('div');
          sTitle.className = 'dc-choice-title';
          sTitle.textContent = ch.name;

          var sDesc = document.createElement('div');
          sDesc.className = 'dc-choice-desc';
          sDesc.textContent = ch.desc;

          btn.appendChild(ribbon);
          btn.appendChild(sTitle);
          btn.appendChild(sDesc);
        }

        btn.addEventListener('click', function () {
          if (isDraftLocked()) return;
          if (draft.type === 'upgrade') NS.engine.combat.pickUpgradeCard(ch.id);
          else NS.engine.combat.pickStageCard(ch.id);
        });
        grid.appendChild(btn);
      })(draft.choices[i]);
    }
    _els.modalBody.appendChild(grid);

    // Prominent Fate Reroll button ONLY on Stage Cards (Upgrade Cards have allowReroll: false!)
    if (draft.allowReroll) {
      var freeBtn = document.createElement('button');
      freeBtn.type = 'button';
      freeBtn.className = 'dc-top-btn dc-fate-reroll-btn';
      freeBtn.textContent = '✦ 命運重骰（剩餘 ' + p.freeRerollsLeft + ' 次）';
      freeBtn.disabled = p.freeRerollsLeft <= 0;
      freeBtn.addEventListener('click', function () {
        if (isDraftLocked()) return;
        NS.engine.combat.rerollCurrentDraft(true);
      });

      var goldCost = NS.data.cards.getRerollGoldCost(p.rerollCount);
      var goldBtn = document.createElement('button');
      goldBtn.type = 'button';
      goldBtn.className = 'dc-top-btn';
      goldBtn.textContent = '金幣重骰（' + goldCost + 'G / 擁有 ' + p.gold + 'G）';
      goldBtn.disabled = p.gold < goldCost;
      goldBtn.addEventListener('click', function () {
        if (isDraftLocked()) return;
        NS.engine.combat.rerollCurrentDraft(false);
      });

      _els.modalFooter.appendChild(freeBtn);
      _els.modalFooter.appendChild(goldBtn);
    }
  }

  function hideRouteMapModal() {
    resetAllCombatInputs();
    if (_els.routeMapModal) _els.routeMapModal.classList.remove('is-visible');
    if (_els.wavePill) _els.wavePill.classList.remove('is-open');
    _routeLastRenderedKey = '';
  }

  function buildRouteMapBackdropSvg(themeKey, canvasW, canvasH) {
    var SVG_NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + canvasW + ' ' + canvasH);
    svg.setAttribute('preserveAspectRatio', 'none');

    function mk(tag, attrs) {
      var el = document.createElementNS(SVG_NS, tag);
      var ks = Object.keys(attrs);
      for (var i = 0; i < ks.length; i++) el.setAttribute(ks[i], String(attrs[ks[i]]));
      svg.appendChild(el);
      return el;
    }

    if (themeKey === 'forge_blueprint') {
      // Thermal isotherms around forge heart (right) & blueprint drafting arcs
      var cxF = Math.round(canvasW * 0.88);
      var cyF = Math.round(canvasH * 0.50);
      var radii = [46, 86, 134, 194, 268];
      for (var fi = 0; fi < radii.length; fi++) {
        mk('circle', {
          cx: cxF, cy: cyF, r: radii[fi],
          fill: 'none',
          stroke: 'rgba(234,132,58,' + (0.20 - fi * 0.03).toFixed(2) + ')',
          'stroke-width': fi === 0 ? 1.5 : 1.0,
          'stroke-dasharray': fi % 2 === 1 ? '6 5' : 'none'
        });
      }
      // Left industrial gear compass rose
      var gx = 68;
      var gy = Math.round(canvasH * 0.50);
      mk('circle', { cx: gx, cy: gy, r: 34, fill: 'none', stroke: 'rgba(217,146,74,0.22)', 'stroke-width': 1.2 });
      mk('circle', { cx: gx, cy: gy, r: 24, fill: 'none', stroke: 'rgba(217,146,74,0.16)', 'stroke-width': 1.0, 'stroke-dasharray': '4 4' });
      mk('line', { x1: gx - 42, y1: gy, x2: gx + 42, y2: gy, stroke: 'rgba(217,146,74,0.18)', 'stroke-width': 1 });
      mk('line', { x1: gx, y1: gy - 42, x2: gx, y2: gy + 42, stroke: 'rgba(217,146,74,0.18)', 'stroke-width': 1 });
      // Corner drafting brackets
      mk('path', { d: 'M14 28 V14 H28 M' + (canvasW - 28) + ' 14 H' + (canvasW - 14) + ' V28 M14 ' + (canvasH - 28) + ' V' + (canvasH - 14) + ' H28 M' + (canvasW - 28) + ' ' + (canvasH - 14) + ' H' + (canvasW - 14) + ' V' + (canvasH - 28), fill: 'none', stroke: 'rgba(245,197,66,0.34)', 'stroke-width': 1.5 });
    } else if (themeKey === 'void_starchart') {
      // Celestial constellation arcs + brushed cold-silver astrolabe degree ring + star dots
      var sx = Math.round(canvasW * 0.50);
      var sy = Math.round(canvasH * 0.50);
      mk('ellipse', { cx: sx, cy: sy, rx: Math.round(canvasW * 0.44), ry: Math.round(canvasH * 0.43), fill: 'none', stroke: 'rgba(196,210,232,0.14)', 'stroke-width': 1.1 });
      mk('ellipse', { cx: sx, cy: sy, rx: Math.round(canvasW * 0.31), ry: Math.round(canvasH * 0.34), fill: 'none', stroke: 'rgba(167,139,250,0.16)', 'stroke-width': 1.0, 'stroke-dasharray': '5 6' });
      mk('circle', { cx: Math.round(canvasW * 0.90), cy: sy, r: 54, fill: 'none', stroke: 'rgba(192,132,252,0.22)', 'stroke-width': 1.3 });
      mk('circle', { cx: Math.round(canvasW * 0.90), cy: sy, r: 74, fill: 'none', stroke: 'rgba(196,210,232,0.14)', 'stroke-width': 1.0, 'stroke-dasharray': '3 5' });
      mk('path', { d: 'M 40 ' + Math.round(canvasH * 0.22) + ' Q ' + Math.round(canvasW * 0.48) + ' ' + Math.round(canvasH * 0.04) + ', ' + (canvasW - 40) + ' ' + Math.round(canvasH * 0.30), fill: 'none', stroke: 'rgba(186,206,236,0.14)', 'stroke-width': 1 });
      mk('path', { d: 'M 40 ' + Math.round(canvasH * 0.78) + ' Q ' + Math.round(canvasW * 0.52) + ' ' + Math.round(canvasH * 0.96) + ', ' + (canvasW - 40) + ' ' + Math.round(canvasH * 0.70), fill: 'none', stroke: 'rgba(186,206,236,0.14)', 'stroke-width': 1 });
      // Deterministic decorative starfield points (zero Math.random!)
      var starPts = [
        [0.09, 0.16, 1.5], [0.15, 0.82, 1.2], [0.22, 0.24, 1.8], [0.29, 0.76, 1.3],
        [0.37, 0.14, 1.4], [0.43, 0.86, 1.6], [0.51, 0.20, 1.2], [0.59, 0.80, 1.7],
        [0.66, 0.15, 1.4], [0.74, 0.85, 1.3], [0.81, 0.22, 1.8], [0.94, 0.18, 1.5], [0.93, 0.82, 1.5]
      ];
      for (var si = 0; si < starPts.length; si++) {
        mk('circle', {
          cx: Math.round(canvasW * starPts[si][0]),
          cy: Math.round(canvasH * starPts[si][1]),
          r: starPts[si][2],
          fill: si % 3 === 0 ? 'rgba(192,132,252,0.55)' : 'rgba(226,232,240,0.48)'
        });
      }
    } else {
      // Chapter 1: Mist Ancient Parchment topographic contour curves + compass rose
      mk('path', { d: 'M 10 ' + Math.round(canvasH * 0.26) + ' C ' + Math.round(canvasW * 0.25) + ' ' + Math.round(canvasH * 0.08) + ', ' + Math.round(canvasW * 0.62) + ' ' + Math.round(canvasH * 0.42) + ', ' + (canvasW - 10) + ' ' + Math.round(canvasH * 0.18), fill: 'none', stroke: 'rgba(196,162,92,0.15)', 'stroke-width': 1.2 });
      mk('path', { d: 'M 10 ' + Math.round(canvasH * 0.74) + ' C ' + Math.round(canvasW * 0.30) + ' ' + Math.round(canvasH * 0.92) + ', ' + Math.round(canvasW * 0.66) + ' ' + Math.round(canvasH * 0.58) + ', ' + (canvasW - 10) + ' ' + Math.round(canvasH * 0.82), fill: 'none', stroke: 'rgba(196,162,92,0.15)', 'stroke-width': 1.2 });
      mk('path', { d: 'M 10 ' + Math.round(canvasH * 0.50) + ' C ' + Math.round(canvasW * 0.36) + ' ' + Math.round(canvasH * 0.34) + ', ' + Math.round(canvasW * 0.68) + ' ' + Math.round(canvasH * 0.66) + ', ' + (canvasW - 10) + ' ' + Math.round(canvasH * 0.48), fill: 'none', stroke: 'rgba(122,172,118,0.12)', 'stroke-width': 1.0, 'stroke-dasharray': '6 6' });
      // Subtle antique compass rose at left-bottom
      var rx = 64;
      var ry = Math.round(canvasH * 0.50);
      mk('circle', { cx: rx, cy: ry, r: 36, fill: 'none', stroke: 'rgba(212,169,89,0.20)', 'stroke-width': 1.1 });
      mk('path', { d: 'M ' + rx + ' ' + (ry - 32) + ' L ' + (rx + 7) + ' ' + ry + ' L ' + rx + ' ' + (ry + 32) + ' L ' + (rx - 7) + ' ' + ry + ' Z', fill: 'rgba(212,169,89,0.10)', stroke: 'rgba(212,169,89,0.22)', 'stroke-width': 1 });
      mk('path', { d: 'M ' + (rx - 32) + ' ' + ry + ' L ' + rx + ' ' + (ry - 7) + ' L ' + (rx + 32) + ' ' + ry + ' L ' + rx + ' ' + (ry + 7) + ' Z', fill: 'rgba(212,169,89,0.08)', stroke: 'rgba(212,169,89,0.18)', 'stroke-width': 1 });
      // Boss ancient sanctuary ring at far right
      mk('circle', { cx: Math.round(canvasW * 0.91), cy: Math.round(canvasH * 0.50), r: 48, fill: 'none', stroke: 'rgba(134,239,172,0.18)', 'stroke-width': 1.2, 'stroke-dasharray': '5 4' });
    }
    return svg;
  }

  function updateRouteMapFooterLive(run) {
    if (!run || !run.routeMapOpen || !_els.routeMapModal || !_els.routeMapModal.classList.contains('is-visible')) return;
    var nodes = run.mapNodes || [];
    var nodeMap = {};
    for (var i = 0; i < nodes.length; i++) nodeMap[nodes[i].id] = nodes[i];

    var isReadonly = (run.routeMapMode === 'readonly');
    var isCoopConsensus = !isReadonly && !!(NS.engine.combat && NS.engine.combat.isCoopRouteConsensusActive && NS.engine.combat.isCoopRouteConsensusActive());
    var validNext = (NS.engine.combat && NS.engine.combat.getValidNextNodeIds) ? NS.engine.combat.getValidNextNodeIds() : [];
    var focusId = _routePreviewNodeId || run.routeSelectedNodeId || validNext[0] || run.currentNodeId;
    var focusNode = nodeMap[focusId] || nodeMap[run.currentNodeId] || nodes[0];

    var TYPE_LABEL = { combat: '戰鬥', elite: '菁英', shop: '行商', camp: '營地', event: '奇遇', boss: '首領' };
    if (focusNode) {
      if (_els.routePreviewBadge) {
        _els.routePreviewBadge.className = 'dc-route-type-badge type-' + (focusNode.type || 'combat');
        _els.routePreviewBadge.textContent = TYPE_LABEL[focusNode.type] || '戰鬥';
      }
      if (_els.routePreviewName) {
        _els.routePreviewName.textContent = focusNode.roomName || focusNode.sceneName || focusNode.label || '未知房間';
      }
      if (_els.routePreviewTier) {
        _els.routePreviewTier.textContent = '第 ' + (focusNode.layer || 1) + ' 層 · ' + (focusNode.difficultyTier || '標準強度');
      }
      if (_els.routePreviewReward) {
        _els.routePreviewReward.textContent = focusNode.rewardTag || '通關技能卡';
      }
    }

    var isSelectableTarget = !isReadonly && focusNode && validNext.indexOf(focusNode.id) !== -1;
    var isClearedTarget = !!(focusNode && run.clearedNodeIds && run.clearedNodeIds.indexOf(focusNode.id) !== -1);

    if (_els.routeMapStatus) {
      _els.routeMapStatus.classList.remove('is-consensus');
      if (isReadonly) {
        _els.routeMapStatus.textContent = '唯讀預覽';
      } else if (isCoopConsensus) {
        var v1 = run.routeVotes ? run.routeVotes.P1 : null;
        var v2 = run.routeVotes ? run.routeVotes.P2 : null;
        if (v1 && v2 && v1 === v2 && (run.routeConsensusTimer || 0) > 0) {
          _els.routeMapStatus.textContent = '共識達成 · ' + run.routeConsensusTimer.toFixed(1) + 's';
          _els.routeMapStatus.classList.add('is-consensus');
        } else {
          _els.routeMapStatus.textContent = '等待雙人選擇同一路線';
        }
      } else if (isSelectableTarget) {
        _els.routeMapStatus.textContent = '已選取下一關';
      } else if (isClearedTarget || (focusNode && focusNode.id === run.currentNodeId)) {
        _els.routeMapStatus.textContent = '已通過區域';
      } else {
        _els.routeMapStatus.textContent = '前方路線預覽';
      }
    }

    if (_els.btnRouteAction) {
      _els.btnRouteAction.classList.toggle('is-readonly', isReadonly);
      if (isReadonly) {
        _els.btnRouteAction.disabled = false;
        _els.btnRouteAction.textContent = '返回戰場';
      } else if (isCoopConsensus) {
        _els.btnRouteAction.disabled = true;
        var hasCons = !!(run.routeVotes && run.routeVotes.P1 && run.routeVotes.P1 === run.routeVotes.P2 && (run.routeConsensusTimer || 0) > 0);
        _els.btnRouteAction.textContent = hasCons ? ('共識 ' + run.routeConsensusTimer.toFixed(1) + 's') : '等待共識';
      } else if (isSelectableTarget) {
        _els.btnRouteAction.disabled = false;
        _els.btnRouteAction.textContent = '啟程';
      } else {
        _els.btnRouteAction.disabled = true;
        _els.btnRouteAction.textContent = isClearedTarget ? '已通過' : '前方預覽';
      }
    }
  }

  function renderRouteMapModal(run, opts) {
    if (!run || !run.active || !run.routeMapOpen || !_els.routeMapModal) {
      hideRouteMapModal();
      return;
    }
    var o = opts || {};
    resetAllCombatInputs();
    hideRunModal();
    _els.routeMapModal.classList.add('is-visible');
    if (_els.wavePill) _els.wavePill.classList.add('is-open');

    var nodes = run.mapNodes || [];
    var nodeMap = {};
    for (var i = 0; i < nodes.length; i++) nodeMap[nodes[i].id] = nodes[i];

    var chData = (NS.data.chapters && NS.data.chapters.chapters && NS.data.chapters.chapters[run.chapterId]) || { name: '第一章：迷霧遺跡' };
    var chTagMap = { ch1_mist: '第一章', ch2_forge: '第二章', ch3_void: '第三章' };
    var chTitleMap = { ch1_mist: '迷霧遺跡 · 探險路線圖', ch2_forge: '熔岩工坊 · 鍛造藍圖', ch3_void: '虛空聖殿 · 星界星圖' };
    var themeKey = run.routeThemeKey || (run.chapterId === 'ch3_void' ? 'void_starchart' : (run.chapterId === 'ch2_forge' ? 'forge_blueprint' : 'mist_parchment'));
    var isReadonly = (run.routeMapMode === 'readonly');
    var isCoopConsensus = !isReadonly && !!(NS.engine.combat && NS.engine.combat.isCoopRouteConsensusActive && NS.engine.combat.isCoopRouteConsensusActive());

    if (_els.routeMapChapterTag) _els.routeMapChapterTag.textContent = chTagMap[run.chapterId] || '第一章';
    if (_els.routeMapTitle) _els.routeMapTitle.textContent = chTitleMap[run.chapterId] || (chData.name + ' · 路線圖');
    if (_els.routeMapProgress) {
      _els.routeMapProgress.textContent = '第 ' + (run.currentLayer || 1) + '/' + (run.totalLayers || 9) + ' 層 · 已戰 ' + (run.countedRoomsCleared || 0) + ' 場';
    }
    if (_els.routeMapModePill) {
      _els.routeMapModePill.className = 'dc-route-mode-pill' + (isReadonly ? ' is-readonly' : (isCoopConsensus ? ' is-coop' : ''));
      _els.routeMapModePill.textContent = isReadonly ? '唯讀預覽' : (isCoopConsensus ? '雙人共識投票' : '選擇下一關');
    }
    if (_els.btnRouteCloseX) _els.btnRouteCloseX.classList.toggle('is-visible', isReadonly);

    var validNext = (NS.engine.combat && NS.engine.combat.getValidNextNodeIds) ? NS.engine.combat.getValidNextNodeIds() : [];
    var visited = Array.isArray(run.visitedNodeIds) && run.visitedNodeIds.length > 0 ? run.visitedNodeIds : [run.currentNodeId || 'n_start'];
    var visitedSet = {};
    for (var vi = 0; vi < visited.length; vi++) visitedSet[visited[vi]] = true;
    var visitedEdgeSet = {};
    for (var ve = 0; ve < visited.length - 1; ve++) {
      visitedEdgeSet[visited[ve] + '->' + visited[ve + 1]] = true;
    }

    // BFS forward from currentNodeId to separate reachable future nodes vs missed branches!
    var reachableForward = {};
    var queue = [run.currentNodeId || 'n_start'];
    reachableForward[queue[0]] = true;
    while (queue.length > 0) {
      var qid = queue.shift();
      var qn = nodeMap[qid];
      if (!qn) continue;
      var nx = qn.nextIds || qn.next || [];
      for (var ni = 0; ni < nx.length; ni++) {
        if (!reachableForward[nx[ni]]) {
          reachableForward[nx[ni]] = true;
          queue.push(nx[ni]);
        }
      }
    }

    var vh = window.innerHeight || (NS.state && NS.state.renderer && NS.state.renderer.height) || 720;
    var vw = window.innerWidth || (NS.state && NS.state.renderer && NS.state.renderer.width) || 1280;
    var isCompactH = (vh <= 440 || vw <= 920);
    var canvasW = isCompactH ? 960 : 1040;
    var canvasH = isCompactH ? 190 : 278;
    var startX = isCompactH ? 62 : 70;
    var colGap = isCompactH ? 104 : 112;
    var topY = isCompactH ? 32 : 46;
    var botY = isCompactH ? 142 : 204;
    var midY = Math.round((topY + botY) * 0.5);

    if (_els.routeMapCanvas) {
      _els.routeMapCanvas.className = 'dc-route-canvas theme-' + themeKey + (isCompactH ? ' is-compact' : '');
      _els.routeMapCanvas.style.width = canvasW + 'px';
      _els.routeMapCanvas.style.height = canvasH + 'px';
    }

    // Compute deterministic organic (x, y) for every node
    var coords = {};
    for (var ci = 0; ci < nodes.length; ci++) {
      var nd = nodes[ci];
      var layerIdx = Math.max(1, Math.min(9, nd.layer || 1)) - 1;
      var laneCnt = Math.max(1, nd.laneCount || 1);
      var laneIdx = Math.max(0, Math.min(laneCnt - 1, nd.lane || 0));
      var baseY = midY;
      if (laneCnt === 2) {
        baseY = laneIdx === 0 ? (topY + (botY - topY) * 0.16) : (topY + (botY - topY) * 0.84);
      } else if (laneCnt >= 3) {
        baseY = topY + (botY - topY) * (laneIdx / (laneCnt - 1));
      }
      var jxNorm = NS.utils.clamp((nd.jitterX || 0) / 12, -1, 1);
      var jyNorm = NS.utils.clamp((nd.jitterY || 0) / 13, -1, 1);
      var jxAmp = (nd.layer === 1 || nd.layer === 9) ? 0 : (isCompactH ? 9 : 13);
      var jyAmp = (nd.layer === 9) ? 0 : (laneCnt >= 3 ? (isCompactH ? 4 : 8) : (isCompactH ? 7 : 11));
      var px = Math.round(startX + layerIdx * colGap + jxNorm * jxAmp);
      var py = Math.round(NS.utils.clamp(baseY + jyNorm * jyAmp, isCompactH ? 30 : 38, isCompactH ? 152 : 212));
      coords[nd.id] = { x: px, y: py };
    }

    // 1. Decorative cartographic SVG backdrop
    if (_els.routeMapBgLayer) {
      _els.routeMapBgLayer.textContent = '';
      _els.routeMapBgLayer.appendChild(buildRouteMapBackdropSvg(themeKey, canvasW, canvasH));
    }

    // 2. Smooth Cubic Bezier SVG edges
    if (_els.routeMapEdgesLayer) {
      _els.routeMapEdgesLayer.textContent = '';
      var SVG_NS = 'http://www.w3.org/2000/svg';
      var edgeSvg = document.createElementNS(SVG_NS, 'svg');
      edgeSvg.setAttribute('viewBox', '0 0 ' + canvasW + ' ' + canvasH);
      edgeSvg.setAttribute('preserveAspectRatio', 'none');

      // Draw missed/future first, then available, then cleared on top so golden trail shines cleanly
      var edgeBuckets = { missed: [], future: [], available: [], cleared: [] };
      for (var ei = 0; ei < nodes.length; ei++) {
        var src = nodes[ei];
        var p1 = coords[src.id];
        var nexts = src.nextIds || src.next || [];
        for (var nj = 0; nj < nexts.length; nj++) {
          var dstId = nexts[nj];
          var p2 = coords[dstId];
          if (!p1 || !p2) continue;
          var eKey = src.id + '->' + dstId;
          var bucket = 'future';
          if (visitedEdgeSet[eKey]) {
            bucket = 'cleared';
          } else if (src.id === run.currentNodeId && validNext.indexOf(dstId) !== -1) {
            bucket = 'available';
          } else if (!reachableForward[src.id] || !reachableForward[dstId]) {
            bucket = 'missed';
          }
          edgeBuckets[bucket].push({ p1: p1, p2: p2, cls: 'dc-route-edge is-' + bucket });
        }
      }

      var drawOrder = ['missed', 'future', 'available', 'cleared'];
      for (var oi = 0; oi < drawOrder.length; oi++) {
        var list = edgeBuckets[drawOrder[oi]];
        for (var li = 0; li < list.length; li++) {
          var seg = list[li];
          var dx = seg.p2.x - seg.p1.x;
          var cx1 = Math.round(seg.p1.x + dx * 0.48);
          var cx2 = Math.round(seg.p2.x - dx * 0.48);
          var pathEl = document.createElementNS(SVG_NS, 'path');
          pathEl.setAttribute('d', 'M ' + seg.p1.x + ' ' + seg.p1.y + ' C ' + cx1 + ' ' + seg.p1.y + ', ' + cx2 + ' ' + seg.p2.y + ', ' + seg.p2.x + ' ' + seg.p2.y);
          pathEl.setAttribute('class', seg.cls);
          edgeSvg.appendChild(pathEl);
        }
      }
      _els.routeMapEdgesLayer.appendChild(edgeSvg);
    }

    // 3. Layer axis markers along bottom edge
    if (_els.routeMapLayersAxis) {
      _els.routeMapLayersAxis.textContent = '';
      for (var ly = 1; ly <= 9; ly++) {
        var tick = document.createElement('span');
        tick.className = 'dc-route-layer-tick' + (ly === (run.currentLayer || 1) ? ' is-current-layer' : '');
        tick.style.left = Math.round(startX + (ly - 1) * colGap) + 'px';
        tick.textContent = ly === 9 ? '首領' : ('L' + ly);
        _els.routeMapLayersAxis.appendChild(tick);
      }
    }

    // 4. Node medallions + 1P / 2P co-op vote badges
    var TYPE_SHORT = { combat: '戰鬥', elite: '菁英', shop: '行商', camp: '營地', event: '奇遇', boss: '首領' };
    var votes = run.routeVotes || { P1: null, P2: null };
    var activeFocusId = _routePreviewNodeId || run.routeSelectedNodeId || (!isReadonly ? validNext[0] : run.currentNodeId) || run.currentNodeId;
    if (!nodeMap[activeFocusId]) activeFocusId = run.currentNodeId;
    _routePreviewNodeId = activeFocusId;

    if (_els.routeMapNodesLayer) {
      _els.routeMapNodesLayer.textContent = '';
      for (var k = 0; k < nodes.length; k++) {
        (function (node) {
          var pos = coords[node.id];
          if (!pos) return;
          var isCurrent = (node.id === run.currentNodeId);
          var isCleared = !isCurrent && (visitedSet[node.id] || (run.clearedNodeIds && run.clearedNodeIds.indexOf(node.id) !== -1));
          var isAvailable = !isReadonly && validNext.indexOf(node.id) !== -1;
          var isMissed = !isCurrent && !isCleared && !reachableForward[node.id];
          var isFuture = !isCurrent && !isCleared && !isAvailable && !isMissed;
          var isSelected = (node.id === activeFocusId);
          var hasP1 = !isReadonly && isCoopConsensus && votes.P1 === node.id;
          var hasP2 = !isReadonly && isCoopConsensus && votes.P2 === node.id;
          var isConsensusNode = !!(hasP1 && hasP2 && (run.routeConsensusTimer || 0) > 0);

          var btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.nodeId = node.id;
          btn.dataset.nodeType = node.type;
          btn.dataset.nodeLayer = String(node.layer || 1);
          btn.className = 'dc-route-node type-' + node.type +
            (isCurrent ? ' is-current' : '') +
            (isCleared ? ' is-cleared' : '') +
            (isAvailable ? ' is-available' : '') +
            (isFuture ? ' is-future' : '') +
            (isMissed ? ' is-missed' : '') +
            (isSelected ? ' is-selected' : '') +
            (isConsensusNode ? ' is-consensus' : '');
          btn.style.left = pos.x + 'px';
          btn.style.top = pos.y + 'px';
          btn.setAttribute('aria-label', '第' + (node.layer || 1) + '層 ' + (TYPE_SHORT[node.type] || '戰鬥') + ' ' + (node.roomName || node.sceneName || ''));
          btn.appendChild(createSvgIcon('node_' + node.type));

          if (isCleared) {
            var chk = document.createElement('span');
            chk.className = 'dc-route-node-check';
            chk.textContent = '✓';
            btn.appendChild(chk);
          }

          var lbl = document.createElement('span');
          lbl.className = 'dc-route-node-label';
          lbl.textContent = TYPE_SHORT[node.type] || '戰鬥';
          btn.appendChild(lbl);

          if (hasP1 || hasP2) {
            var vRow = document.createElement('span');
            vRow.className = 'dc-route-vote-row';
            if (hasP1) {
              var p1b = document.createElement('span');
              p1b.className = 'dc-vote-pill is-p1';
              p1b.textContent = '1P';
              vRow.appendChild(p1b);
            }
            if (hasP2) {
              var p2b = document.createElement('span');
              p2b.className = 'dc-vote-pill is-p2';
              p2b.textContent = '2P';
              vRow.appendChild(p2b);
            }
            btn.appendChild(vRow);
          }

          btn.addEventListener('click', function () {
            unlockAudioOnGesture();
            var wasAlreadyFocused = (_routePreviewNodeId === node.id && run.routeSelectedNodeId === node.id);
            _routePreviewNodeId = node.id;
            if (isAvailable) {
              NS.engine.combat.voteRouteNode(node.id, { quickDepart: !isCoopConsensus && wasAlreadyFocused });
            } else {
              if (NS.engine.audio) NS.engine.audio.playUiClick();
              renderRouteMapModal(NS.state.run, { skipAutoScroll: true });
            }
          });
          _els.routeMapNodesLayer.appendChild(btn);
        })(nodes[k]);
      }
    }

    updateRouteMapFooterLive(run);

    // Smooth auto-scroll centering current + next layer on initial open
    var renderKey = run.chapterId + ':' + run.currentNodeId + ':' + run.routeMapMode;
    if (!o.skipAutoScroll && _els.routeMapScroll && _routeLastRenderedKey !== renderKey) {
      _routeLastRenderedKey = renderKey;
      var curPos = coords[run.currentNodeId] || { x: startX };
      var targetCenterX = curPos.x + colGap * 0.65;
      var viewW = _els.routeMapScroll.clientWidth || 760;
      var targetLeft = Math.max(0, Math.round(targetCenterX - viewW * 0.5));
      _els.routeMapScroll.scrollLeft = targetLeft;
    }
  }

  function onRouteMapStateChanged() {
    var run = NS.state && NS.state.run;
    if (run && run.active && run.routeMapOpen) {
      if (run.routeSelectedNodeId && run.routeMapMode === 'select') {
        _routePreviewNodeId = run.routeSelectedNodeId;
      }
      renderRouteMapModal(run, { skipAutoScroll: true });
    } else {
      hideRouteMapModal();
    }
  }

  function renderMapModal(run) {
    _routePreviewNodeId = null;
    renderRouteMapModal(run);
  }

  function renderShopModal(run) {
    var p = NS.state.player;
    var shopTitle = (run && run.chapterId === 'ch3_void')
      ? ('星界行商（持有金幣：' + p.gold + 'G）')
      : ((run && run.chapterId === 'ch2_forge')
          ? ('熔爐行商（持有金幣：' + p.gold + 'G）')
          : ('遺跡行商（持有金幣：' + p.gold + 'G）'));
    if (!openRunModal(shopTitle)) return;
    var grid = document.createElement('div');
    grid.className = 'dc-modal-grid';

    for (var i = 0; i < run.shopStock.length; i++) {
      (function (idx, item) {
        var canBuy = !item.sold && p.gold >= item.price;
        var btn = document.createElement('button');
        btn.type = 'button';
        var shopTier = item.type === 'relic' ? ' is-tier-relic' : (item.type === 'stage_card' ? ' is-tier-stage' : ' is-tier-upgrade');
        btn.className = 'dc-choice-card' + shopTier + (item.rarity ? ' is-' + item.rarity : '') + (!canBuy ? ' is-disabled' : '');
        btn.disabled = !canBuy;

        var tag = document.createElement('span');
        tag.className = 'dc-choice-tag';
        tag.textContent = item.sold ? '已售出' : (item.price + ' 金幣');

        var title = document.createElement('div');
        title.className = 'dc-choice-title';
        title.textContent = item.name;

        var desc = document.createElement('div');
        desc.className = 'dc-choice-desc';
        desc.textContent = item.desc;

        btn.appendChild(tag);
        btn.appendChild(title);
        btn.appendChild(desc);
        btn.addEventListener('click', function () {
          NS.engine.combat.buyShopItem(idx);
        });
        grid.appendChild(btn);
      })(i, run.shopStock[i]);
    }
    _els.modalBody.appendChild(grid);

    var leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'dc-top-btn is-launch';
    leaveBtn.textContent = '離開商店（可再次走近攤位開啟）';
    leaveBtn.addEventListener('click', function () {
      NS.engine.combat.closeRoomInteractModal();
    });
    _els.modalFooter.appendChild(leaveBtn);
  }

  function renderCampModal() {
    var chIdCamp = NS.state.run && NS.state.run.chapterId;
    var isCh3Camp = chIdCamp === 'ch3_void';
    var isCh2Camp = chIdCamp === 'ch2_forge';
    var campTitle = isCh3Camp
      ? '星輝靜修壇（Boss 前二選一抉擇）'
      : (isCh2Camp ? '淬火冷泉站（Boss 前二選一抉擇）' : '休整營地（Boss 前二選一抉擇）');
    if (!openRunModal(campTitle)) return;
    var grid = document.createElement('div');
    grid.className = 'dc-modal-grid';

    var opt1 = document.createElement('button');
    opt1.type = 'button';
    opt1.className = 'dc-choice-card is-rare';
    var t1 = document.createElement('div');
    t1.className = 'dc-choice-title';
    t1.textContent = isCh3Camp ? '✨ 星輝冥想' : (isCh2Camp ? '💧 冷泉休整' : '營火休整');
    var d1 = document.createElement('div');
    d1.className = 'dc-choice-desc';
    d1.textContent = '全隊回復 60% 最大生命值並將藥水充能補滿至 2 次。';
    opt1.appendChild(t1);
    opt1.appendChild(d1);
    opt1.addEventListener('click', function () { NS.engine.combat.chooseCampOption('rest'); });

    var opt2 = document.createElement('button');
    opt2.type = 'button';
    opt2.className = 'dc-choice-card is-epic';
    var t2 = document.createElement('div');
    t2.className = 'dc-choice-title';
    t2.textContent = isCh3Camp ? '✦ 星鍛重鑄' : (isCh2Camp ? '⚒️ 淬火鍛造' : '營火鍛造');
    var d2 = document.createElement('div');
    d2.className = 'dc-choice-desc';
    d2.textContent = '隨機強化 1 張既有升級卡（若無可強化升級卡則獲得 1 件隨機遺物）。';
    opt2.appendChild(t2);
    opt2.appendChild(d2);
    opt2.addEventListener('click', function () { NS.engine.combat.chooseCampOption('forge'); });

    grid.appendChild(opt1);
    grid.appendChild(opt2);
    _els.modalBody.appendChild(grid);

    var closeCampBtn = document.createElement('button');
    closeCampBtn.type = 'button';
    closeCampBtn.className = 'dc-top-btn';
    closeCampBtn.textContent = '稍後再整補';
    closeCampBtn.addEventListener('click', function () { NS.engine.combat.closeRoomInteractModal(); });
    _els.modalFooter.appendChild(closeCampBtn);
  }

  var _altarChoiceNodes = [];
  var _altarStatusEl = null;

  function updateAltarVoteUI() {
    var run = NS.state && NS.state.run;
    if (!run || NS.state.mode !== 'event') return;
    var combat = NS.engine.combat;
    var isCoop = !!(combat && combat.isCoopAltarConsensusActive && combat.isCoopAltarConsensusActive());
    var votes = run.altarVotes || { P1: null, P2: null };
    var agreedIdx = run.altarConsensusChoice;
    for (var i = 0; i < _altarChoiceNodes.length; i++) {
      var item = _altarChoiceNodes[i];
      if (!item || !item.btn || !item.badges) continue;
      item.badges.textContent = '';
      var hasP1 = isCoop && votes.P1 === i;
      var hasP2 = isCoop && votes.P2 === i;
      if (hasP1) {
        var b1 = document.createElement('span');
        b1.className = 'dc-altar-badge is-p1';
        b1.textContent = '1P';
        item.badges.appendChild(b1);
      }
      if (hasP2) {
        var b2 = document.createElement('span');
        b2.className = 'dc-altar-badge is-p2';
        b2.textContent = '2P';
        item.badges.appendChild(b2);
      }
      item.btn.classList.toggle('is-altar-voted', hasP1 || hasP2);
      item.btn.classList.toggle('is-altar-agreed', isCoop && agreedIdx === i && hasP1 && hasP2);
    }
    if (_altarStatusEl) {
      _altarStatusEl.classList.remove('is-disagree', 'is-agreed');
      if (!isCoop) {
        _altarStatusEl.classList.add('dc-hidden');
      } else {
        _altarStatusEl.classList.remove('dc-hidden');
        if (agreedIdx !== null && agreedIdx >= 0 && run.altarConsensusTimer > 0) {
          _altarStatusEl.textContent = '共識達成 · ' + Math.max(0.1, run.altarConsensusTimer).toFixed(1) + 's';
          _altarStatusEl.classList.add('is-agreed');
        } else if (votes.P1 !== null && votes.P1 >= 0 && votes.P2 !== null && votes.P2 >= 0 && votes.P1 !== votes.P2) {
          _altarStatusEl.textContent = '意見分歧 · 請選同一項';
          _altarStatusEl.classList.add('is-disagree');
        } else {
          _altarStatusEl.textContent = '等待雙人選擇同一選項';
        }
      }
    }
  }

  function onAltarVoteStateChanged() {
    if (NS.state.mode !== 'event') return;
    if (_els.runModal && _els.runModal.classList.contains('is-visible')) {
      updateAltarVoteUI();
    }
  }

  function renderEventModal(run) {
    var ev = run.activeEvent;
    if (!ev || run.eventResolved || !openRunModal('隨機事件：' + ev.title)) return;
    _altarChoiceNodes = [];
    _altarStatusEl = null;

    var pDesc = document.createElement('div');
    pDesc.className = 'dc-currency-banner';
    pDesc.textContent = ev.desc;
    _els.modalBody.appendChild(pDesc);

    var grid = document.createElement('div');
    grid.className = 'dc-modal-grid';
    for (var i = 0; i < ev.choices.length; i++) {
      (function (idx, ch) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dc-choice-card is-altar-choice';
        var head = document.createElement('div');
        head.className = 'dc-altar-card-head';
        var t = document.createElement('div');
        t.className = 'dc-choice-title';
        t.textContent = ch.label;
        var badges = document.createElement('div');
        badges.className = 'dc-altar-vote-badges';
        head.appendChild(t);
        head.appendChild(badges);
        var d = document.createElement('div');
        d.className = 'dc-choice-desc';
        d.textContent = ch.hint;
        btn.appendChild(head);
        btn.appendChild(d);
        btn.addEventListener('click', function () {
          NS.engine.combat.chooseEventOption(idx);
        });
        grid.appendChild(btn);
        _altarChoiceNodes.push({ btn: btn, badges: badges });
      })(i, ev.choices[i]);
    }
    _els.modalBody.appendChild(grid);

    var statusBar = document.createElement('div');
    statusBar.id = 'altar-consensus-status';
    statusBar.className = 'dc-altar-status-bar';
    _els.modalFooter.appendChild(statusBar);
    _altarStatusEl = statusBar;

    var closeEvBtn = document.createElement('button');
    closeEvBtn.type = 'button';
    closeEvBtn.className = 'dc-top-btn';
    closeEvBtn.textContent = '暫時退開';
    closeEvBtn.addEventListener('click', function () { NS.engine.combat.closeRoomInteractModal(); });
    _els.modalFooter.appendChild(closeEvBtn);

    updateAltarVoteUI();
  }

  function hideSummaryModal() {
    resetAllCombatInputs();
    if (_els.summaryModal) _els.summaryModal.classList.remove('is-visible');
    if (_els.summaryModalCard) _els.summaryModalCard.classList.remove('is-glory-clear');
  }

  function openSummaryModal(titleText) {
    resetAllCombatInputs();
    if (!_els.summaryModal || !_els.summaryModalTitle || !_els.summaryModalBody || !_els.summaryModalFooter) return false;
    hideRunModal();
    hideChapterSummaryModal();
    hideRouteMapModal();
    if (_els.summaryModalCard) _els.summaryModalCard.classList.remove('is-glory-clear');
    if (_els.summaryModalSub) _els.summaryModalSub.textContent = '';
    _els.summaryModalTitle.textContent = titleText;
    _els.summaryModalBody.textContent = '';
    _els.summaryModalFooter.textContent = '';
    _els.summaryModal.classList.add('is-visible');
    return true;
  }

  function hideChapterSummaryModal() {
    resetAllCombatInputs();
    if (_els.chapterSummaryModal) _els.chapterSummaryModal.classList.remove('is-visible');
  }

  function updateChapterSummaryCtaUI() {
    if (!_els.btnChapterSummaryNext) return;
    var run = NS.state && NS.state.run;
    var cs = run && run.chapterSummary;
    if (!cs) return;
    var combat = NS.engine.combat;
    var isCoopConsensus = !!(combat && combat.isCoopChapterSummaryConsensusActive && combat.isCoopChapterSummaryConsensusActive());
    var baseLabel = cs.ctaLabel || (cs.nextChapterId === 'ch3_void' ? '前往第三章 · 虛空聖殿' : '前往第二章 · 熔核鍛造場');
    if (!isCoopConsensus) {
      _els.btnChapterSummaryNext.textContent = baseLabel;
      _els.btnChapterSummaryNext.classList.remove('is-waiting');
      return;
    }
    var net = NS.engine.net;
    var localSlot = (net && net.getLocalSlot) ? net.getLocalSlot() : 'P1';
    var remoteSlot = localSlot === 'P1' ? 'P2' : 'P1';
    var readyMap = (run.chapterSummaryReadyFor === cs.nextChapterId && run.chapterSummaryReady) ? run.chapterSummaryReady : { P1: false, P2: false };
    var selfReady = !!readyMap[localSlot];
    var peerReady = !!readyMap[remoteSlot];
    var readyCount = (selfReady ? 1 : 0) + (peerReady ? 1 : 0);
    if (readyCount >= 2) {
      _els.btnChapterSummaryNext.textContent = '就緒 2/2 · 前往下一章…';
      _els.btnChapterSummaryNext.classList.add('is-waiting');
    } else if (selfReady) {
      _els.btnChapterSummaryNext.textContent = '就緒 1/2 · 等待隊友';
      _els.btnChapterSummaryNext.classList.add('is-waiting');
    } else if (peerReady) {
      _els.btnChapterSummaryNext.textContent = baseLabel + ' · 就緒 1/2';
      _els.btnChapterSummaryNext.classList.remove('is-waiting');
    } else {
      _els.btnChapterSummaryNext.textContent = baseLabel;
      _els.btnChapterSummaryNext.classList.remove('is-waiting');
    }
  }

  function renderChapterSummaryModal(cs) {
    if (!cs || !_els.chapterSummaryModal) return;
    resetAllCombatInputs();
    hideRunModal();
    hideSummaryModal();
    hideRouteMapModal();

    if (_els.chsumBadge) {
      _els.chsumBadge.textContent = cs.titleBadge || (cs.chapterNum === 2 ? '第二章通關 · 熔核鍛造場' : '第一章通關 · 迷霧遺跡');
    }
    if (_els.chsumCarryTag) {
      _els.chsumCarryTag.textContent = '滿血銜接 · 構築繼承';
    }

    if (_els.chsumStatsGrid) {
      _els.chsumStatsGrid.textContent = '';
      var statItems = [
        { label: '已清房間', val: String(cs.roomsCleared || 0) },
        { label: '已斬菁英', val: String(cs.elitesCleared || 0) },
        { label: '累計擊殺', val: String(cs.kills || 0) },
        { label: '當前等級', val: 'Lv.' + String(cs.sharedLevel || 1) }
      ];
      for (var si = 0; si < statItems.length; si++) {
        var box = document.createElement('div');
        box.className = 'dc-chsum-stat';
        var sl = document.createElement('span');
        sl.className = 'dc-chsum-stat-label';
        sl.textContent = statItems[si].label;
        var sv = document.createElement('strong');
        sv.className = 'dc-chsum-stat-val';
        sv.textContent = statItems[si].val;
        box.appendChild(sl);
        box.appendChild(sv);
        _els.chsumStatsGrid.appendChild(box);
      }
    }

    if (_els.chsumCurrencyRow) {
      _els.chsumCurrencyRow.textContent = '';
      var bc = cs.bankedCurrencies || { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
      var curItems = [
        { text: '契印結晶 +' + (bc.crystal || 0), gold: false }
      ];
      if ((bc.melee_seal || 0) > 0 || cs.roleArchetype !== 'ranged') {
        curItems.push({ text: '戰鋒徽印 +' + (bc.melee_seal || 0), gold: false });
      }
      if ((bc.ranged_glyph || 0) > 0 || cs.roleArchetype === 'ranged') {
        curItems.push({ text: '弦羽秘紋 +' + (bc.ranged_glyph || 0), gold: false });
      }
      curItems.push({ text: '持有金幣 ' + (cs.gold || 0) + 'G', gold: true });
      for (var ci = 0; ci < curItems.length; ci++) {
        var chip = document.createElement('span');
        chip.className = 'dc-chsum-cur-chip' + (curItems[ci].gold ? ' is-gold' : '');
        chip.textContent = curItems[ci].text;
        _els.chsumCurrencyRow.appendChild(chip);
      }
    }

    var rels = Array.isArray(cs.relics) ? cs.relics : [];
    if (_els.chsumRelicCount) {
      _els.chsumRelicCount.textContent = rels.length + ' / 6';
    }
    if (_els.chsumRelicsRow) {
      _els.chsumRelicsRow.textContent = '';
      if (rels.length === 0) {
        var emp = document.createElement('span');
        emp.className = 'dc-chsum-relic-chip is-empty';
        emp.textContent = '尚未裝備遺物';
        _els.chsumRelicsRow.appendChild(emp);
      } else {
        for (var ri = 0; ri < rels.length; ri++) {
          var rDef = NS.data.cards && NS.data.cards.relics ? NS.data.cards.relics[rels[ri]] : null;
          var rChip = document.createElement('span');
          rChip.className = 'dc-chsum-relic-chip';
          rChip.textContent = rDef ? rDef.name : rels[ri];
          _els.chsumRelicsRow.appendChild(rChip);
        }
      }
    }

    updateChapterSummaryCtaUI();
    _els.chapterSummaryModal.classList.add('is-visible');
  }

  function onChapterSummaryStateChanged() {
    if (NS.state.mode === 'chapter_summary' && NS.state.run && NS.state.run.chapterSummary) {
      if (_els.chapterSummaryModal && _els.chapterSummaryModal.classList.contains('is-visible')) {
        updateChapterSummaryCtaUI();
      } else {
        renderChapterSummaryModal(NS.state.run.chapterSummary);
      }
    } else {
      hideChapterSummaryModal();
    }
  }

  function renderSummaryModal(summary) {
    var isGlory = !!(summary && summary.isCh3GloryClear);
    var sumTitle = !summary ? '' : (isGlory
      ? '✦ 全三章遠征制霸'
      : '探索結算 · 雙人數據對比戰報');
    if (!summary || !openSummaryModal(sumTitle)) return;
    if (_els.summaryModalCard) _els.summaryModalCard.classList.toggle('is-glory-clear', isGlory);

    if (isGlory) {
      var gloryBox = document.createElement('div');
      gloryBox.id = 'glory-clear-banner';
      gloryBox.className = 'dc-glory-banner';

      var gSub = document.createElement('div');
      gSub.className = 'dc-glory-headline';
      gSub.textContent = '虛空聖殿已淨化 · 難度 ' + (summary.difficulty || 1) + ' 終局制霸達成！';
      gloryBox.appendChild(gSub);

      var gChips = document.createElement('div');
      gChips.className = 'dc-glory-chips';

      if (summary.unlockedNextDiff >= 2) {
        var dChip = document.createElement('span');
        dChip.className = 'dc-glory-chip is-gold';
        dChip.textContent = '🔓 解鎖難度 ' + (summary.unlockedNextDiff === 3 ? 'III' : 'II');
        gChips.appendChild(dChip);
      }
      if (summary.newlyUnlockedSkins && summary.newlyUnlockedSkins.length > 0) {
        var skChip = document.createElement('span');
        skChip.className = 'dc-glory-chip is-violet';
        skChip.textContent = '✨ 新解鎖專精外觀：' + summary.newlyUnlockedSkins.map(function (s) { return s.name; }).join('、');
        gChips.appendChild(skChip);
      }
      var auraChip = document.createElement('span');
      auraChip.className = 'dc-glory-chip' + (summary.weaponAuraUnlocked ? ' is-gold' : '');
      auraChip.textContent = summary.weaponAuraNewlyUnlocked
        ? '🌟 新解鎖通用光效：星輝聖焰流光！'
        : (summary.weaponAuraUnlocked
            ? '🌟 通用光效「星輝聖焰流光」已解鎖'
            : ('🌟 星輝聖焰流光進度：難度 III 通關 ' + (summary.diff3ClearedCount || 0) + '/3 章'));
      gChips.appendChild(auraChip);

      gloryBox.appendChild(gChips);
      _els.summaryModalBody.appendChild(gloryBox);
    }

    var curBox = document.createElement('div');
    curBox.className = 'dc-currency-banner';
    var ec = summary.earnedCurrencies || { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
    var firstClearTxt = summary.firstClearBonus > 0 ? (' · 含首通 +' + summary.firstClearBonus) : '';
    var reachTxt = !summary.victory
      ? ('到達：' + (summary.reachedChapterLabel || '第一章') + ' · 第 ' + (summary.reachedLayer || 1) + '/' + (summary.totalLayers || 9) + ' 層 ｜ ')
      : '';
    curBox.textContent = reachTxt + '帶回局外貨幣 — 契印結晶 +' + (ec.crystal || 0) +
      '｜戰鋒徽印 +' + (ec.melee_seal || 0) +
      '｜弦羽秘紋 +' + (ec.ranged_glyph || 0) + firstClearTxt +
      ' · 難度 ' + (summary.difficulty || 1) + ' · 清房 ' + summary.roomsCleared + ' · Lv.' + summary.sharedLevel;
    _els.summaryModalBody.appendChild(curBox);

    if (summary.newAchievements && summary.newAchievements.length > 0) {
      var achBox = document.createElement('div');
      achBox.className = 'dc-summary-ach-banner';
      achBox.textContent = '本局新解鎖成就：' +
        summary.newAchievements.map(function (a) { return a.name + ' · ' + a.rewardLabel; }).join('、');
      _els.summaryModalBody.appendChild(achBox);
    }

    var grid = document.createElement('div');
    grid.className = 'dc-summary-grid';
    for (var i = 0; i < summary.actors.length; i++) {
      var a = summary.actors[i];
      var col = document.createElement('div');
      col.className = 'dc-summary-col';
      var h = document.createElement('h3');
      h.textContent = a.name + ' · ' + a.weaponName;
      col.appendChild(h);

      var rows = [
        ['總輸出傷害', String(a.dmgDealt)],
        ['承傷與格擋', String(a.dmgTakenBlocked)],
        ['破韌次數', String(a.poiseBreaks)],
        ['救援次數', String(a.revives)],
        ['通關卡數量', String(a.stageCardsCount)]
      ];
      for (var r = 0; r < rows.length; r++) {
        var line = document.createElement('div');
        line.className = 'dc-stat-line';
        var k = document.createElement('span');
        k.textContent = rows[r][0];
        var v = document.createElement('strong');
        v.textContent = rows[r][1];
        line.appendChild(k);
        line.appendChild(v);
        col.appendChild(line);
      }

      var relLabel = document.createElement('div');
      relLabel.className = 'dc-section-label';
      relLabel.textContent = '最終遺物 ' + a.relics.length + '/6';
      col.appendChild(relLabel);

      var relWrap = document.createElement('div');
      relWrap.className = 'dc-tag-list';
      if (!a.relics.length) {
        var em = document.createElement('span');
        em.className = 'dc-chip';
        em.textContent = '無';
        relWrap.appendChild(em);
      } else {
        for (var ri = 0; ri < a.relics.length; ri++) {
          var rd = NS.data.cards && NS.data.cards.relics[a.relics[ri]];
          var ch = document.createElement('span');
          ch.className = 'dc-chip';
          ch.textContent = rd ? rd.name : a.relics[ri];
          relWrap.appendChild(ch);
        }
      }
      col.appendChild(relWrap);
      grid.appendChild(col);
    }
    _els.summaryModalBody.appendChild(grid);

    if (isGlory || (summary.newlyUnlockedSkins && summary.newlyUnlockedSkins.length > 0)) {
      var skinJumpBtn = document.createElement('button');
      skinJumpBtn.type = 'button';
      skinJumpBtn.className = 'dc-top-btn is-accent';
      skinJumpBtn.textContent = '前往造型與成就';
      skinJumpBtn.addEventListener('click', function () {
        hideSummaryModal();
        NS.engine.combat.returnToLobby();
        openMetaModal('ach_skin', 'skins');
      });
      _els.summaryModalFooter.appendChild(skinJumpBtn);
    }

    var backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'dc-top-btn is-launch';
    backBtn.textContent = '返回營火大廳';
    backBtn.addEventListener('click', function () {
      hideSummaryModal();
      NS.engine.combat.returnToLobby();
    });
    _els.summaryModalFooter.appendChild(backBtn);
  }

  // ==================== PHASE 3A LOBBY META MODALS (TALENT, ACHIEVEMENT/SKIN, CLOUD SAVE) ====================

  function closeMetaModal() {
    resetAllCombatInputs();
    _metaModalKind = null;
    if (_els.metaModal) _els.metaModal.classList.remove('is-visible');
    NS.state.uiPaused = false;
  }

  function openMetaModal(kind, subTab, extraTab) {
    resetAllCombatInputs();
    if (NS.state.run && NS.state.run.active) return false;
    if (!_els.metaModal) return false;
    setCustomizeOpen(false);
    setBuildDrawerOpen(false);
    _metaModalKind = kind || 'talent';
    if (kind === 'talent' && subTab) _talentActiveTree = subTab;
    if (kind === 'ach_skin') {
      if (subTab) _achSkinTab = subTab;
      if (extraTab && NS.data.weapons && NS.data.weapons[extraTab]) _skinWeaponTab = extraTab;
      else if (NS.state.player && NS.state.player.weaponId) _skinWeaponTab = NS.state.player.weaponId;
    }
    NS.state.uiPaused = true;
    _els.metaModal.classList.add('is-visible');
    renderActiveMetaModal();
    return true;
  }

  function renderActiveMetaModal() {
    if (!_metaModalKind || !_els.metaModal) return;
    if (_metaModalKind === 'talent') renderTalentModal();
    else if (_metaModalKind === 'ach_skin') renderAchSkinModal();
    else if (_metaModalKind === 'coop') renderCoopModal();
    else if (_metaModalKind === 'cloud') renderCloudModal();
  }

  function appendCurrencyPills(container, meta) {
    var cur = (meta && meta.currencies) || { crystal: 0, melee_seal: 0, ranged_glyph: 0 };
    var defs = [
      { cls: 'is-crystal', txt: '契印結晶 ' + (cur.crystal || 0) },
      { cls: 'is-melee-seal', txt: '戰鋒徽印 ' + (cur.melee_seal || 0) },
      { cls: 'is-ranged-glyph', txt: '弦羽秘紋 ' + (cur.ranged_glyph || 0) }
    ];
    for (var i = 0; i < defs.length; i++) {
      var pill = document.createElement('span');
      pill.className = 'dc-cur-pill ' + defs[i].cls;
      pill.textContent = defs[i].txt;
      container.appendChild(pill);
    }
  }

  function renderTalentModal() {
    var metaData = NS.data && NS.data.meta;
    var meta = NS.state.meta;
    if (!metaData || !meta) return;

    _els.metaModalTitle.textContent = '垂直三層雙流派天賦';
    _els.metaModalSub.textContent = '';
    appendCurrencyPills(_els.metaModalSub, meta);

    _els.metaModalTabs.classList.remove('dc-hidden');
    _els.metaModalTabs.textContent = '';
    var activeTreeObj = metaData.trees[0];
    for (var t = 0; t < metaData.trees.length; t++) {
      (function (tree) {
        if (tree.id === _talentActiveTree) activeTreeObj = tree;
        var tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'dc-tab-btn ' + tree.themeClass + (tree.id === _talentActiveTree ? ' is-active' : '');
        tab.textContent = tree.shortName + '（' + tree.currencyName + '）';
        tab.addEventListener('click', function () {
          unlockAudioOnGesture();
          _talentActiveTree = tree.id;
          if (NS.engine.audio) NS.engine.audio.playUiClick();
          renderTalentModal();
        });
        _els.metaModalTabs.appendChild(tab);
      })(metaData.trees[t]);
    }
    _talentActiveTree = activeTreeObj.id;

    _els.metaModalBody.textContent = '';
    var intro = document.createElement('div');
    intro.className = 'dc-tree-intro';
    intro.textContent = activeTreeObj.desc;
    _els.metaModalBody.appendChild(intro);

    var stack = document.createElement('div');
    stack.className = 'dc-tier-stack';
    var ak = meta.activeKeystones || {};
    var isCommon = activeTreeObj.id === 'common';
    var t1Pts = metaData.getTreePoints(meta.talents, activeTreeObj.id, 1);
    var totalPts = metaData.getTreePoints(meta.talents, activeTreeObj.id, null);
    var selectedBranchWep = isCommon ? null : metaData.getSelectedBranchWeaponForTree(meta, activeTreeObj.id);
    var selectedT2Id = isCommon ? null : (activeTreeObj.id === 'ranged' ? ak.ranged_t2 : ak.melee_t2);
    var selectedT3Id = isCommon
      ? ak.common_t3
      : (selectedBranchWep ? metaData.getActiveT3NodeForWeapon(meta, selectedBranchWep) : null);

    function buildNodeCard(node, isKeystone, isSelected) {
      var lv = (meta.talents && meta.talents[node.id]) || 0;
      var isMax = lv >= node.maxLevel;
      var chk = metaData.canUpgradeNode(meta, node.id);
      var gateChk = metaData.checkNodeGate(meta, node.id);

      var card = document.createElement('div');
      card.className = 'dc-vnode-card' +
        (isSelected ? ' is-selected' : '') +
        (!gateChk.ok ? ' is-gate-locked' : '');

      var head = document.createElement('div');
      head.className = 'dc-vnode-head';
      var title = document.createElement('strong');
      title.textContent = node.name;
      var lvEl = document.createElement('span');
      lvEl.className = 'dc-vnode-subtag';
      if (isKeystone && isSelected && lv > 0) {
        lvEl.textContent = '啟用 Lv.' + lv + '/' + node.maxLevel;
      } else if (isKeystone && isSelected) {
        lvEl.textContent = '預選 Lv.0/' + node.maxLevel;
      } else {
        lvEl.textContent = 'Lv.' + lv + '/' + node.maxLevel;
      }
      head.appendChild(title);
      head.appendChild(lvEl);

      var pips = document.createElement('div');
      pips.className = 'dc-lv-pips';
      for (var pIdx = 0; pIdx < node.maxLevel; pIdx++) {
        var pip = document.createElement('span');
        pip.className = 'dc-lv-pip' + (pIdx < lv ? ' is-filled' : '');
        pips.appendChild(pip);
      }

      var desc = document.createElement('div');
      desc.className = 'dc-vnode-desc';
      desc.textContent = node.weaponLabel ? ('[' + node.weaponLabel + '] ' + node.desc) : node.desc;

      var acts = document.createElement('div');
      acts.className = 'dc-vnode-actions';

      if (isKeystone) {
        var swBtn = document.createElement('button');
        swBtn.type = 'button';
        swBtn.className = 'dc-vnode-btn ' + (isSelected ? 'is-active-tag' : 'is-switch');
        swBtn.textContent = isSelected ? (lv > 0 ? '✓ 啟用中' : '✓ 檢視中') : (lv > 0 ? '直接切換' : '檢視分支');
        swBtn.addEventListener('click', function () {
          unlockAudioOnGesture();
          var r = NS.engine.save && NS.engine.save.selectKeystone(node.id);
          if (r && r.ok) {
            if (NS.engine.audio) NS.engine.audio.playUiClick();
            showToast('已切換分支／流派：' + node.name + '（免重洗第 1 層）');
            renderTalentModal();
          }
        });
        acts.appendChild(swBtn);
      }

      var buyBtn = document.createElement('button');
      buyBtn.type = 'button';
      buyBtn.className = 'dc-vnode-btn is-buy';
      buyBtn.disabled = !chk.ok;
      if (isMax) {
        buyBtn.textContent = '滿級';
      } else if (!gateChk.ok) {
        buyBtn.textContent = '門檻未達';
        buyBtn.title = gateChk.reason;
      } else {
        buyBtn.textContent = (lv === 0 ? '解鎖 ' : '升級 ') + chk.cost + ' ' + metaData.currencies[node.currencyId].shortName;
      }
      buyBtn.addEventListener('click', function () {
        unlockAudioOnGesture();
        var res = NS.engine.save && NS.engine.save.upgradeTalent(node.id);
        if (res && res.ok) {
          if (NS.engine.audio) NS.engine.audio.playLevelUp();
          showToast(node.name + ' 升至 Lv.' + res.newLevel);
          renderTalentModal();
        }
      });
      acts.appendChild(buyBtn);

      card.appendChild(head);
      card.appendChild(pips);
      card.appendChild(desc);
      card.appendChild(acts);
      return card;
    }

    // --- TIER 1 ---
    var sec1 = document.createElement('div');
    sec1.className = 'dc-tier-section is-tier-1';
    var h1 = document.createElement('div');
    h1.className = 'dc-tier-header';
    var t1Lbl = document.createElement('span');
    t1Lbl.className = 'dc-tier-title';
    t1Lbl.textContent = isCommon ? '第 1 層・基礎盤底（無門檻，各 Lv.5）' : '第 1 層・全系共通基礎（同系 3 武器全程生效，各 Lv.5）';
    var t1Gate = document.createElement('span');
    t1Gate.className = 'dc-tier-gate is-met';
    t1Gate.textContent = '已投入 ' + t1Pts + ' 點';
    h1.appendChild(t1Lbl);
    h1.appendChild(t1Gate);
    var row1 = document.createElement('div');
    row1.className = 'dc-tier-row ' + (isCommon ? 'is-cols-4' : 'is-cols-3');
    for (var i1 = 0; i1 < activeTreeObj.nodes.length; i1++) {
      if (activeTreeObj.nodes[i1].tier === 1) {
        row1.appendChild(buildNodeCard(activeTreeObj.nodes[i1], false, false));
      }
    }
    sec1.appendChild(h1);
    sec1.appendChild(row1);
    stack.appendChild(sec1);

    // --- TIER 2 ---
    var sec2 = document.createElement('div');
    sec2.className = 'dc-tier-section is-tier-2';
    var h2 = document.createElement('div');
    h2.className = 'dc-tier-header';
    var t2Lbl = document.createElement('span');
    t2Lbl.className = 'dc-tier-title';
    t2Lbl.textContent = isCommon
      ? '第 2 層・探索機能（各 Lv.3）'
      : '第 2 層・3 選 1 武器分支（獨立解鎖，點擊直接切換免重洗第 1 層）';
    var t2GateMet = isCommon ? (totalPts >= 5) : (t1Pts >= 5);
    var t2Gate = document.createElement('span');
    t2Gate.className = 'dc-tier-gate ' + (t2GateMet ? 'is-met' : 'is-locked');
    t2Gate.textContent = isCommon
      ? ('門檻：本樹 ' + totalPts + '/5 點')
      : ('門檻：第 1 層 ' + t1Pts + '/5 點');
    h2.appendChild(t2Lbl);
    h2.appendChild(t2Gate);
    var row2 = document.createElement('div');
    row2.className = 'dc-tier-row is-cols-3';
    for (var i2 = 0; i2 < activeTreeObj.nodes.length; i2++) {
      var n2 = activeTreeObj.nodes[i2];
      if (n2.tier === 2) {
        row2.appendChild(buildNodeCard(n2, !isCommon, !isCommon && selectedT2Id === n2.id));
      }
    }
    sec2.appendChild(h2);
    sec2.appendChild(row2);
    stack.appendChild(sec2);

    // --- TIER 3 ---
    var sec3 = document.createElement('div');
    sec3.className = 'dc-tier-section is-tier-3';
    var h3 = document.createElement('div');
    h3.className = 'dc-tier-header';
    var t3Lbl = document.createElement('span');
    t3Lbl.className = 'dc-tier-title';
    var selWepName = selectedBranchWep && NS.data.weapons[selectedBranchWep] ? NS.data.weapons[selectedBranchWep].name : '';
    t3Lbl.textContent = isCommon
      ? '第 3 層・2 選 1 終極契印（已解鎖點選即切換）'
      : ('第 3 層・' + selWepName + ' 2 選 1 專精流派（僅裝備對應武器生效，Lv.4 轉職即時激活）');
    var parentT2Lv = selectedT2Id ? ((meta.talents && meta.talents[selectedT2Id]) || 0) : 1;
    var t3GateMet = isCommon ? (totalPts >= 10) : (totalPts >= 9 && parentT2Lv >= 1);
    var t3Gate = document.createElement('span');
    t3Gate.className = 'dc-tier-gate ' + (t3GateMet ? 'is-met' : 'is-locked');
    t3Gate.textContent = isCommon
      ? ('門檻：本樹 ' + totalPts + '/10 點')
      : ('門檻：本樹 ' + totalPts + '/9 點 ＋ 第 2 層 Lv.' + parentT2Lv + '/1');
    h3.appendChild(t3Lbl);
    h3.appendChild(t3Gate);
    var row3 = document.createElement('div');
    row3.className = 'dc-tier-row is-cols-2';
    for (var i3 = 0; i3 < activeTreeObj.nodes.length; i3++) {
      var n3 = activeTreeObj.nodes[i3];
      if (n3.tier !== 3) continue;
      if (!isCommon && n3.weaponId !== selectedBranchWep) continue;
      row3.appendChild(buildNodeCard(n3, true, selectedT3Id === n3.id));
    }
    sec3.appendChild(h3);
    sec3.appendChild(row3);
    stack.appendChild(sec3);

    _els.metaModalBody.appendChild(stack);

    _els.metaModalFooter.textContent = '';
    var resetTreeBtn = document.createElement('button');
    resetTreeBtn.type = 'button';
    resetTreeBtn.id = 'btn-reset-tree';
    resetTreeBtn.className = 'dc-top-btn';
    resetTreeBtn.textContent = '免費重置' + activeTreeObj.shortName + '（100% 退還）';
    resetTreeBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      var r = NS.engine.save && NS.engine.save.resetTalents(activeTreeObj.id);
      if (r && r.ok) {
        if (NS.engine.audio) NS.engine.audio.playUiClick();
        showToast(r.levelsReset > 0 ? ('已 100% 退還 ' + activeTreeObj.currencyName + ' +' + r.refunded[activeTreeObj.currencyId]) : '本樹尚未投入天賦');
        renderTalentModal();
      }
    });

    var resetAllBtn = document.createElement('button');
    resetAllBtn.type = 'button';
    resetAllBtn.className = 'dc-top-btn is-danger';
    resetAllBtn.textContent = '重置全部三樹';
    resetAllBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      var r = NS.engine.save && NS.engine.save.resetTalents(null);
      if (r && r.ok) {
        if (NS.engine.audio) NS.engine.audio.playUiClick();
        showToast(r.levelsReset > 0 ? '已 100% 退還三樹全部貨幣' : '目前尚無可重置天賦');
        renderTalentModal();
      }
    });

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dc-top-btn is-accent';
    closeBtn.textContent = '關閉';
    closeBtn.addEventListener('click', closeMetaModal);

    _els.metaModalFooter.appendChild(resetTreeBtn);
    _els.metaModalFooter.appendChild(resetAllBtn);
    _els.metaModalFooter.appendChild(closeBtn);
  }

  function renderAchSkinModal() {
    var metaData = NS.data && NS.data.meta;
    var meta = NS.state.meta;
    if (!metaData || !meta) return;

    var unlockedAchs = meta.achievements || [];
    var unlockedSkins = (meta.cosmetics && meta.cosmetics.unlockedSkins) || ['skin_default'];
    var unlockedMasteryCount = 0;
    for (var uc = 0; uc < metaData.weaponSkinList.length; uc++) {
      if (unlockedSkins.indexOf(metaData.weaponSkinList[uc]) !== -1) unlockedMasteryCount += 1;
    }

    _els.metaModalTitle.textContent = '成就與 18 套武器專精外觀';
    _els.metaModalSub.textContent = '';
    var statPill = document.createElement('span');
    statPill.className = 'dc-cur-pill is-crystal';
    statPill.textContent = '專精外觀 ' + unlockedMasteryCount + '/18 · 成就 ' + unlockedAchs.length + '/' + metaData.achievements.length;
    _els.metaModalSub.appendChild(statPill);

    _els.metaModalTabs.classList.remove('dc-hidden');
    _els.metaModalTabs.textContent = '';
    var tabDefs = [
      { id: 'skins', label: '18 套武器外觀＋光效（3D 預覽）' },
      { id: 'achievements', label: '實戰成就（' + metaData.achievements.length + ' 項）' }
    ];
    for (var ti = 0; ti < tabDefs.length; ti++) {
      (function (td) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dc-tab-btn' + (_achSkinTab === td.id ? ' is-active' : '');
        btn.textContent = td.label;
        btn.addEventListener('click', function () {
          unlockAudioOnGesture();
          _achSkinTab = td.id;
          if (NS.engine.audio) NS.engine.audio.playUiClick();
          renderAchSkinModal();
        });
        _els.metaModalTabs.appendChild(btn);
      })(tabDefs[ti]);
    }

    _els.metaModalBody.textContent = '';
    if (_achSkinTab === 'skins') {
      // 1. Difficulty III Universal Weapon Aura Banner
      var auraDef = metaData.universalWeaponAura;
      var auraSt = metaData.getWeaponAuraStatus(meta);
      var auraBox = document.createElement('div');
      auraBox.className = 'dc-aura-banner';
      var auraInfo = document.createElement('div');
      auraInfo.className = 'dc-aura-info';
      var auraTitle = document.createElement('strong');
      auraTitle.textContent = '✨ 難度 III 通用武器光效：' + auraDef.name + '（' + auraSt.current + '/' + auraSt.target + ' 章）';
      var auraDesc = document.createElement('span');
      auraDesc.textContent = auraSt.unlocked
        ? '已解鎖！可自由開關套用於全部 6 把武器（零新增幾何）'
        : ('條件：' + auraSt.label + ' — ' + auraDef.desc);
      auraInfo.appendChild(auraTitle);
      auraInfo.appendChild(auraDesc);

      var auraBtn = document.createElement('button');
      auraBtn.type = 'button';
      auraBtn.id = 'btn-toggle-weapon-aura';
      auraBtn.className = 'dc-top-btn ' + (auraSt.enabled ? 'is-launch' : 'is-accent');
      auraBtn.disabled = !auraSt.unlocked;
      auraBtn.textContent = !auraSt.unlocked ? '尚未解鎖' : (auraSt.enabled ? '光效：開啟中' : '開啟通用光效');
      auraBtn.addEventListener('click', function () {
        unlockAudioOnGesture();
        var r = NS.engine.save && NS.engine.save.setWeaponAuraEnabled(!auraSt.enabled);
        if (r && r.ok) {
          if (NS.engine.audio) NS.engine.audio.playPickup();
          showToast(r.enabled ? '已開啟「星輝聖焰流光」全武器光效' : '已關閉通用武器光效');
          renderAchSkinModal();
        }
      });
      auraBox.appendChild(auraInfo);
      auraBox.appendChild(auraBtn);
      _els.metaModalBody.appendChild(auraBox);

      // 2. 6 Weapon Branch Sub-Tabs
      var wepIds = NS.data.weaponList || ['melee_shield', 'melee_greatsword', 'melee_dualblade', 'ranged_longbow', 'ranged_crossbow', 'ranged_magicbow'];
      if (wepIds.indexOf(_skinWeaponTab) === -1) _skinWeaponTab = wepIds[0];
      var subTabRow = document.createElement('div');
      subTabRow.className = 'dc-wep-subtabs';
      for (var wi = 0; wi < wepIds.length; wi++) {
        (function (wid) {
          var wObj = NS.data.weapons[wid];
          var sBtn = document.createElement('button');
          sBtn.type = 'button';
          sBtn.className = 'dc-wep-subtab' + (_skinWeaponTab === wid ? ' is-active' : '');
          sBtn.textContent = wObj ? wObj.name : wid;
          sBtn.addEventListener('click', function () {
            unlockAudioOnGesture();
            _skinWeaponTab = wid;
            if (!NS.state.run.active && NS.engine.combat && NS.engine.combat.switchWeapon) {
              NS.engine.combat.switchWeapon(wid);
            }
            if (NS.engine.audio) NS.engine.audio.playUiClick();
            renderAchSkinModal();
          });
          subTabRow.appendChild(sBtn);
        })(wepIds[wi]);
      }
      _els.metaModalBody.appendChild(subTabRow);

      // 3. Default + 3 Tiers of Mastery Skins for Selected Weapon
      var branchSkins = ['skin_default'].concat((metaData.weaponSkinGroups && metaData.weaponSkinGroups[_skinWeaponTab]) || []);
      var eqForBranch = (NS.engine.save && NS.engine.save.getEquippedSkinForWeapon)
        ? NS.engine.save.getEquippedSkinForWeapon(_skinWeaponTab, meta)
        : 'skin_default';

      var sGrid = document.createElement('div');
      sGrid.className = 'dc-skin-grid';
      for (var si = 0; si < branchSkins.length; si++) {
        (function (skinId) {
          var sk = metaData.skins[skinId];
          if (!sk) return;
          var st = metaData.getSkinUnlockStatus(sk, meta);
          var isUnlocked = st.unlocked;
          var isEquipped = eqForBranch === skinId;

          var card = document.createElement('div');
          card.className = 'dc-skin-card' + (isEquipped ? ' is-equipped' : '') + (!isUnlocked ? ' is-locked' : '');

          var head = document.createElement('div');
          head.className = 'dc-talent-head';
          var swWrap = document.createElement('span');
          swWrap.className = 'dc-skin-swatches';
          var badge = document.createElement('span');
          badge.className = 'dc-skin-badge is-' + skinId.replace(/_/g, '-');
          var title = document.createElement('strong');
          title.textContent = (sk.tier > 0 ? ('第 ' + sk.tier + ' 階 · ') : '') + sk.name;
          swWrap.appendChild(badge);
          swWrap.appendChild(title);

          var tag = document.createElement('span');
          tag.className = 'dc-ach-pill';
          tag.textContent = isEquipped ? '裝備中' : (isUnlocked ? '已解鎖' : (st.current + '/' + st.target));
          head.appendChild(swWrap);
          head.appendChild(tag);

          var desc = document.createElement('div');
          desc.className = 'dc-talent-desc';
          desc.textContent = sk.desc;

          var cond = document.createElement('div');
          cond.className = 'dc-ach-prog-txt';
          cond.textContent = '解鎖條件：' + st.label;

          var actBtn = document.createElement('button');
          actBtn.type = 'button';
          actBtn.className = 'dc-talent-buy';
          actBtn.disabled = !isUnlocked || isEquipped;
          if (isEquipped) {
            actBtn.textContent = '目前裝備中';
          } else if (isUnlocked) {
            actBtn.textContent = '立即穿戴（3D 預覽）';
          } else {
            actBtn.textContent = '尚未解鎖（' + st.current + '/' + st.target + '）';
          }
          actBtn.addEventListener('click', function () {
            unlockAudioOnGesture();
            var r = NS.engine.save && NS.engine.save.equipSkin(skinId, _skinWeaponTab);
            if (r && r.ok) {
              if (!NS.state.run.active && NS.state.player && NS.state.player.weaponId !== _skinWeaponTab && NS.engine.combat) {
                NS.engine.combat.switchWeapon(_skinWeaponTab);
              }
              if (NS.engine.audio) NS.engine.audio.playPickup();
              showToast('已套用 3D 專精外觀：' + sk.name);
              renderAchSkinModal();
            }
          });

          card.appendChild(head);
          card.appendChild(desc);
          card.appendChild(cond);
          card.appendChild(actBtn);
          sGrid.appendChild(card);
        })(branchSkins[si]);
      }
      _els.metaModalBody.appendChild(sGrid);
    } else {
      var aGrid = document.createElement('div');
      aGrid.className = 'dc-ach-grid';
      for (var ai = 0; ai < metaData.achievements.length; ai++) {
        var ach = metaData.achievements[ai];
        var prog = metaData.getAchievementProgress(ach, meta);

        var card = document.createElement('div');
        card.className = 'dc-ach-card' + (prog.unlocked ? ' is-done' : '');

        var head = document.createElement('div');
        head.className = 'dc-ach-head';
        var title = document.createElement('strong');
        title.textContent = ach.name;
        var pill = document.createElement('span');
        pill.className = 'dc-ach-pill';
        pill.textContent = prog.unlocked ? '已達成' : '進行中';
        head.appendChild(title);
        head.appendChild(pill);

        var desc = document.createElement('div');
        desc.className = 'dc-talent-desc';
        desc.textContent = ach.desc;

        var rew = document.createElement('div');
        rew.className = 'dc-ach-reward';
        rew.textContent = '獎勵：' + ach.rewardLabel;

        var bar = document.createElement('div');
        bar.className = 'dc-ach-bar';
        var fill = document.createElement('div');
        fill.className = 'dc-ach-bar-fill';
        fill.style.width = (prog.ratio * 100).toFixed(0) + '%';
        bar.appendChild(fill);

        var pTxt = document.createElement('div');
        pTxt.className = 'dc-ach-prog-txt';
        pTxt.textContent = '進度：' + prog.current + ' / ' + prog.target;

        card.appendChild(head);
        card.appendChild(desc);
        card.appendChild(rew);
        card.appendChild(bar);
        card.appendChild(pTxt);
        aGrid.appendChild(card);
      }
      _els.metaModalBody.appendChild(aGrid);
    }

    _els.metaModalFooter.textContent = '';
    var custBtn = document.createElement('button');
    custBtn.type = 'button';
    custBtn.className = 'dc-top-btn';
    custBtn.textContent = '基礎外觀與 6 武器';
    custBtn.addEventListener('click', function () {
      closeMetaModal();
      setCustomizeOpen(true);
    });

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dc-top-btn is-accent';
    closeBtn.textContent = '關閉';
    closeBtn.addEventListener('click', closeMetaModal);

    _els.metaModalFooter.appendChild(custBtn);
    _els.metaModalFooter.appendChild(closeBtn);
  }

  function buildNicknameEditorBar(idPrefix, onSaved) {
    var curName = (NS.engine.save && NS.engine.save.sanitizeDisplayName)
      ? NS.engine.save.sanitizeDisplayName(NS.state.meta && NS.state.meta.displayName)
      : ((NS.state.meta && NS.state.meta.displayName) || '無名旅人');

    var bar = document.createElement('div');
    bar.className = 'dc-nick-bar';

    var lbl = document.createElement('label');
    lbl.className = 'dc-nick-bar-label';
    lbl.textContent = '遊戲內暱稱（1~12字）';

    var inp = document.createElement('input');
    inp.id = idPrefix + '-nickname-input';
    inp.type = 'text';
    inp.className = 'dc-input dc-nick-input';
    inp.maxLength = 24; // Allow Emoji surrogate pairs in typing; sanitizer strictly enforces 12 codepoints!
    inp.placeholder = '無名旅人（支援中文/符號/Emoji）';
    inp.value = curName;

    var saveBtn = document.createElement('button');
    saveBtn.id = idPrefix + '-nickname-save';
    saveBtn.type = 'button';
    saveBtn.className = 'dc-top-btn is-accent dc-nick-save-btn';
    saveBtn.textContent = '儲存暱稱';
    saveBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!NS.engine.save || !NS.engine.save.setDisplayName) return;
      var res = NS.engine.save.setDisplayName(inp.value);
      inp.value = res.displayName;
      showToast('遊戲內暱稱已更新：' + res.displayName);
      if (typeof onSaved === 'function') onSaved(res.displayName);
    });

    bar.appendChild(lbl);
    bar.appendChild(inp);
    bar.appendChild(saveBtn);
    return bar;
  }

  function renderCoopModal() {
    var net = NS.engine.net;
    var coop = NS.state.coop || {};
    var myNick = (NS.engine.save && NS.engine.save.sanitizeDisplayName)
      ? NS.engine.save.sanitizeDisplayName(NS.state.meta && NS.state.meta.displayName)
      : '無名旅人';

    _els.metaModalTitle.textContent = '雙人即時連線協力（MVP）';
    _els.metaModalSub.textContent = '';
    var pill = document.createElement('span');
    pill.className = 'dc-cur-pill ' + (coop.connected ? 'is-dust' : 'is-coin');
    var slotTag = coop.localSlot || 'P1';
    pill.textContent = (coop.connected || coop.reconnecting)
      ? ((coop.role === 'host' ? '房主 HOST' : '客端 GUEST') + '(' + slotTag + ') · 房號 ' + coop.roomCode + ' · ' + (coop.channelStatus || 'IDLE'))
      : '私密 4 碼房 · 無公開大廳';
    _els.metaModalSub.appendChild(pill);

    _els.metaModalTabs.classList.add('dc-hidden');
    _els.metaModalTabs.textContent = '';
    _els.metaModalBody.textContent = '';

    _els.metaModalBody.appendChild(buildNicknameEditorBar('coop', function () { renderCoopModal(); }));

    // Phase 3B.4 Option A: Live Duo Composition Bar (Archetype Badges + Conflict Warning + Quick-Fix + Role Swap)
    var pActor = NS.state.player;
    var ptActor = NS.state.partner;
    var pWepId = pActor ? pActor.weaponId : 'melee_shield';
    var ptWepId = ptActor ? ptActor.weaponId : 'ranged_longbow';
    var pArch = (NS.data.weapons.getWeaponArchetype && NS.data.weapons.getWeaponArchetype(pWepId)) || 'melee';
    var ptArch = (NS.data.weapons.getWeaponArchetype && NS.data.weapons.getWeaponArchetype(ptWepId)) || 'ranged';
    var pWepObj = NS.data.weapons[pWepId];
    var ptWepObj = NS.data.weapons[ptWepId];
    var duoConnected = !!(coop.connected && coop.peerPresent);
    var duoCompValid = !!(NS.data.weapons.isValidDuoComp && NS.data.weapons.isValidDuoComp(pWepId, ptWepId));
    var duoConflict = duoConnected && !duoCompValid;

    var compBar = document.createElement('div');
    compBar.id = 'coop-comp-bar';
    compBar.className = 'dc-coop-comp-bar' + (duoConflict ? ' is-conflict' : (duoConnected ? ' is-valid' : ''));

    var compInfo = document.createElement('div');
    compInfo.className = 'dc-coop-comp-members';

    function makeRoleChip(nickStr, archKey, wepTitle) {
      var chip = document.createElement('span');
      chip.className = 'dc-comp-chip';
      var b = document.createElement('span');
      b.className = 'dc-role-badge ' + (archKey === 'ranged' ? 'is-ranged' : 'is-melee');
      b.textContent = archKey === 'ranged' ? '遠程' : '近戰';
      var t = document.createElement('span');
      t.className = 'dc-comp-name';
      t.textContent = nickStr + '·' + (wepTitle || '');
      chip.appendChild(b);
      chip.appendChild(t);
      return chip;
    }

    compInfo.appendChild(makeRoleChip(myNick, pArch, pWepObj ? pWepObj.name.slice(0, 2) : ''));
    if (duoConnected) {
      compInfo.appendChild(makeRoleChip(coop.peerHandle || '隊友', ptArch, ptWepObj ? ptWepObj.name.slice(0, 2) : ''));
    } else {
      compInfo.appendChild(makeRoleChip('AI隊友', ptArch, ptWepObj ? ptWepObj.name.slice(0, 2) : ''));
    }

    var compMsg = document.createElement('div');
    compMsg.id = 'coop-comp-warn';
    compMsg.className = 'dc-coop-comp-msg';
    if (duoConflict) {
      compMsg.textContent = '⚠ 須為 1 近戰＋1 遠程才可出戰（大廳可自由試招）';
    } else if (duoConnected && coop.swapPendingIn) {
      compMsg.textContent = coop.swapPendingIn.fromName + ' 申請與你互換近戰／遠程定位';
    } else if (duoConnected) {
      compMsg.textContent = '✓ 陣容合法：1 近戰＋1 遠程（難度 I 以劍盾＋長弓開局）';
    } else {
      compMsg.textContent = '單人模式 AI 自動互補 · 連線後須滿足 1 近戰＋1 遠程才可出戰';
    }

    var compLeft = document.createElement('div');
    compLeft.className = 'dc-coop-comp-left';
    compLeft.appendChild(compInfo);
    compLeft.appendChild(compMsg);
    compBar.appendChild(compLeft);

    if (duoConflict && !NS.state.run.active) {
      var fixBtn = document.createElement('button');
      fixBtn.type = 'button';
      fixBtn.id = 'btn-coop-quickfix';
      fixBtn.className = 'dc-top-btn is-accent dc-comp-action-btn';
      var targetFixWep = pArch === 'melee' ? 'ranged_longbow' : 'melee_shield';
      fixBtn.textContent = pArch === 'melee' ? '改選遠程（長弓）' : '改選近戰（劍盾）';
      fixBtn.addEventListener('click', function () {
        unlockAudioOnGesture();
        NS.engine.combat.switchWeapon(targetFixWep);
        syncHud(NS.state, NS.config.FIXED_DT);
        renderCoopModal();
      });
      compBar.appendChild(fixBtn);
    } else if (duoConnected && duoCompValid && !NS.state.run.active) {
      var swapActs = document.createElement('div');
      swapActs.className = 'dc-coop-swap-acts';
      if (coop.swapPendingIn) {
        var accBtn = document.createElement('button');
        accBtn.type = 'button';
        accBtn.id = 'btn-coop-swap-accept';
        accBtn.className = 'dc-top-btn is-launch dc-comp-action-btn';
        accBtn.textContent = '同意互換';
        accBtn.addEventListener('click', function () {
          unlockAudioOnGesture();
          if (net && net.respondSwapRole) net.respondSwapRole(true);
          syncHud(NS.state, NS.config.FIXED_DT);
          renderCoopModal();
        });
        var decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.id = 'btn-coop-swap-decline';
        decBtn.className = 'dc-top-btn is-danger dc-comp-action-btn';
        decBtn.textContent = '婉拒';
        decBtn.addEventListener('click', function () {
          unlockAudioOnGesture();
          if (net && net.respondSwapRole) net.respondSwapRole(false);
          renderCoopModal();
        });
        swapActs.appendChild(accBtn);
        swapActs.appendChild(decBtn);
      } else {
        var swapBtn = document.createElement('button');
        swapBtn.type = 'button';
        swapBtn.id = 'btn-coop-swap';
        swapBtn.className = 'dc-top-btn is-loadout dc-comp-action-btn';
        swapBtn.textContent = coop.swapPendingOut ? '等待隊友回應…' : '申請與隊友互換定位';
        swapBtn.disabled = !!coop.swapPendingOut;
        swapBtn.addEventListener('click', function () {
          unlockAudioOnGesture();
          if (net && net.sendSwapRoleRequest) net.sendSwapRoleRequest();
          renderCoopModal();
        });
        swapActs.appendChild(swapBtn);
      }
      compBar.appendChild(swapActs);
    }

    _els.metaModalBody.appendChild(compBar);

    // Phase 5.2 Continuous 3-Chapter Expedition: remove chapter selection; strictly enforce difficulty intersection Math.min(hostMax, guestMax)!
    var selState = NS.state.lobbySelection || (NS.state.lobbySelection = { chapterId: 'ch1_mist', difficulty: 1 });
    selState.chapterId = 'ch1_mist';
    var unlockCaps = (net && net.getEffectiveUnlockCaps)
      ? net.getEffectiveUnlockCaps()
      : { maxChapter: 3, maxDifficulty: (NS.state.meta && NS.state.meta.unlockedDifficulty) || 1, isCoopIntersection: false };
    var isLocalDebugUi = !!(NS.config && NS.config.IS_LOCAL_DEV && NS.config.flags && NS.config.flags.debug);
    if (!isLocalDebugUi && selState.difficulty > unlockCaps.maxDifficulty) {
      selState.difficulty = unlockCaps.maxDifficulty;
    }

    var unlockBar = document.createElement('div');
    unlockBar.id = 'coop-unlock-bar';
    unlockBar.className = 'dc-unlock-bar';

    var lockReasons = [];
    var dfRow = document.createElement('div');
    dfRow.className = 'dc-unlock-row';
    var dfLbl = document.createElement('span');
    dfLbl.className = 'dc-unlock-lbl';
    dfLbl.textContent = '挑戰難度';
    dfRow.appendChild(dfLbl);
    var dfDefs = [
      { lv: 1, label: '難度 I · 1.0x' },
      { lv: 2, label: '難度 II · 1.75x' },
      { lv: 3, label: '難度 III · 2.8x' }
    ];
    for (var dfi = 0; dfi < dfDefs.length; dfi++) {
      (function (dd) {
        var chk = (net && net.checkUnlockAllowed)
          ? net.checkUnlockAllowed(1, dd.lv, { allowDebugBypass: isLocalDebugUi })
          : { ok: isLocalDebugUi || dd.lv <= unlockCaps.maxDifficulty };
        if (!chk.ok && chk.reason && lockReasons.indexOf(chk.reason) === -1) lockReasons.push(chk.reason);
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btn-select-diff-' + dd.lv;
        btn.className = 'dc-unlock-chip' + (selState.difficulty === dd.lv ? ' is-active' : '') + (!chk.ok ? ' is-locked' : '');
        btn.disabled = !chk.ok;
        btn.textContent = (!chk.ok ? '🔒 ' : '') + dd.label;
        if (!chk.ok && chk.reason) btn.title = chk.reason;
        btn.addEventListener('click', function () {
          unlockAudioOnGesture();
          selState.difficulty = dd.lv;
          selState.chapterId = 'ch1_mist';
          refreshLobbyStatusUI();
          renderCoopModal();
        });
        dfRow.appendChild(btn);
      })(dfDefs[dfi]);
    }
    unlockBar.appendChild(dfRow);

    var unlockNote = document.createElement('div');
    unlockNote.id = 'coop-unlock-note';
    unlockNote.className = 'dc-unlock-note';
    if (lockReasons.length > 0) {
      unlockNote.textContent = (unlockCaps.isCoopIntersection ? '全三章遠征 · 雙人難度交集上限：難度 ' : '全三章遠征 · 目前解鎖上限：難度 ') +
        unlockCaps.maxDifficulty + ' ｜ ' + lockReasons[0];
    } else {
      unlockNote.textContent = '全三章連貫遠征 · 全部難度已解鎖';
    }
    unlockBar.appendChild(unlockNote);
    _els.metaModalBody.appendChild(unlockBar);

    var grid = document.createElement('div');
    grid.className = 'dc-coop-grid';

    // Left Box: Create Room (HOST)
    var hostBox = document.createElement('div');
    hostBox.className = 'dc-coop-box';
    var hL = document.createElement('h3');
    hL.textContent = '建立房間（房主 HOST）';

    var codeDisplay = document.createElement('div');
    codeDisplay.id = 'coop-room-code-display';
    codeDisplay.className = 'dc-room-code-big';
    codeDisplay.textContent = (coop.connected && coop.roomCode) ? coop.roomCode : '----';

    var inviteUrl = (coop.connected && coop.roomCode && net) ? net.buildInviteUrl(coop.roomCode) : '';
    var inviteArea = document.createElement('textarea');
    inviteArea.className = 'dc-textarea dc-coop-invite-area';
    inviteArea.readOnly = true;
    inviteArea.placeholder = '建立房間後自動產生 ?room=XXXX 邀請連結';
    inviteArea.value = inviteUrl;

    var peerPill = document.createElement('div');
    peerPill.id = 'coop-peer-presence';
    peerPill.className = 'dc-peer-pill' + (coop.peerPresent ? ' is-online' : '');
    if (coop.connected && coop.peerPresent) {
      peerPill.textContent = '成員：' + myNick + ' ＋ ' + (coop.peerHandle || '無名旅人') + '（' + (coop.peerActivity || '大廳待機') + '）';
    } else if (coop.connected) {
      peerPill.textContent = '成員：' + myNick + '（1/2 人）· 等待隊友加入…';
    } else {
      peerPill.textContent = '目前暱稱：' + myNick + ' · 支援 Supabase Realtime 即時同步與 15s AI 接管';
    }

    var hostActs = document.createElement('div');
    hostActs.className = 'dc-cloud-actions';

    var createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.id = 'btn-coop-create';
    createBtn.className = 'dc-top-btn is-accent';
    createBtn.textContent = coop.connected && coop.role === 'host' ? '重新建房' : '建立房間';
    createBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!net) return;
      createBtn.disabled = true;
      _coopStatusMsg = '正在建立 Realtime 私密房...';
      _coopStatusTone = '';
      renderCoopModal();
      net.createRoom().then(function (res) {
        if (res && res.ok) {
          _coopStatusMsg = '房間 ' + res.roomCode + ' 建立成功！可複製邀請連結給隊友';
          _coopStatusTone = 'is-ok';
          showToast('已建立房間：' + res.roomCode);
        } else {
          _coopStatusMsg = (res && res.error) || '建立房間失敗';
          _coopStatusTone = 'is-err';
          showToast(_coopStatusMsg);
        }
        renderCoopModal();
      });
    });

    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.id = 'btn-coop-copy';
    copyBtn.className = 'dc-top-btn is-loadout';
    copyBtn.textContent = '複製邀請連結';
    copyBtn.disabled = !inviteUrl;
    copyBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!inviteUrl) return;
      inviteArea.select();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(inviteUrl).then(function () {
          _coopStatusMsg = '已複製邀請連結：' + inviteUrl;
          _coopStatusTone = 'is-ok';
          showToast('已複製邀請連結');
          renderCoopModal();
        }).catch(function () {
          _coopStatusMsg = '已自動選取邀請連結，請按 Ctrl+C 或長按複製';
          _coopStatusTone = 'is-ok';
          renderCoopModal();
        });
      } else {
        _coopStatusMsg = '已自動選取邀請連結，請按 Ctrl+C 或長按複製';
        _coopStatusTone = 'is-ok';
        renderCoopModal();
      }
    });

    var launchCoopBtn = document.createElement('button');
    launchCoopBtn.type = 'button';
    launchCoopBtn.id = 'btn-coop-launch';
    launchCoopBtn.className = 'dc-top-btn is-launch';
    launchCoopBtn.textContent = '開始雙人出戰';
    launchCoopBtn.disabled = !(coop.connected && coop.role === 'host' && coop.peerPresent && duoCompValid);
    launchCoopBtn.title = duoConflict
      ? '須為 1 近戰＋1 遠程才可出戰'
      : '難度 I 以劍盾＋長弓互補開局';
    launchCoopBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!NS.data.weapons.isValidDuoComp(pActor ? pActor.weaponId : '', ptActor ? ptActor.weaponId : '')) {
        showToast('須為 1 近戰＋1 遠程才可出戰');
        renderCoopModal();
        return;
      }
      var selLaunch = NS.state.lobbySelection || { chapterId: 'ch1_mist', difficulty: 1 };
      var dbgBypassCoop = !!(NS.config && NS.config.IS_LOCAL_DEV && NS.config.flags && NS.config.flags.debug);
      if (NS.engine.combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: selLaunch.difficulty || 1, mode: 'coop', formalEmbark: true, allowDebugBypass: dbgBypassCoop })) {
        closeMetaModal();
      }
    });

    hostActs.appendChild(createBtn);
    hostActs.appendChild(copyBtn);
    hostBox.appendChild(hL);
    hostBox.appendChild(codeDisplay);
    hostBox.appendChild(inviteArea);
    hostBox.appendChild(peerPill);
    hostBox.appendChild(hostActs);

    // Right Box: Join Room (GUEST)
    var joinBox = document.createElement('div');
    joinBox.className = 'dc-coop-box';
    var hR = document.createElement('h3');
    hR.textContent = '加入房間（隊友 GUEST）';

    var hintR = document.createElement('div');
    hintR.className = 'dc-cloud-hint';
    hintR.textContent = '輸入房主提供的 4 碼房號（不含 0/O/1/I），或直接點擊 ?room=XXXX 邀請連結即可免設定進入營火大廳會合。';

    var lblCode = document.createElement('label');
    lblCode.className = 'dc-field-label';
    lblCode.textContent = '4 碼邀請房號';
    var inpCode = document.createElement('input');
    inpCode.id = 'coop-join-input';
    inpCode.type = 'text';
    inpCode.className = 'dc-input dc-room-input';
    inpCode.maxLength = 4;
    inpCode.placeholder = 'K7M9';
    inpCode.value = _coopJoinCodeVal || (NS.config.flags && NS.config.flags.roomCode) || '';
    inpCode.addEventListener('input', function () {
      inpCode.value = inpCode.value.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 4);
      _coopJoinCodeVal = inpCode.value;
    });
    lblCode.appendChild(inpCode);

    var joinActs = document.createElement('div');
    joinActs.className = 'dc-cloud-actions';

    var joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.id = 'btn-coop-join';
    joinBtn.className = 'dc-top-btn is-launch';
    joinBtn.textContent = '加入房間';
    joinBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!net) return;
      var code = inpCode.value.trim().toUpperCase();
      _coopJoinCodeVal = code;
      joinBtn.disabled = true;
      _coopStatusMsg = '正在加入房間 ' + code + '...';
      _coopStatusTone = '';
      renderCoopModal();
      net.joinRoom(code).then(function (res) {
        if (res && res.ok) {
          _coopStatusMsg = '已加入房間 ' + res.roomCode + '！等待房主點擊「開始雙人出戰」';
          _coopStatusTone = 'is-ok';
          showToast('成功加入房間：' + res.roomCode);
        } else {
          _coopStatusMsg = (res && res.error) || '加入失敗';
          _coopStatusTone = 'is-err';
          showToast(_coopStatusMsg);
        }
        renderCoopModal();
      });
    });

    var reconnectBtn = document.createElement('button');
    reconnectBtn.type = 'button';
    reconnectBtn.id = 'btn-coop-reconnect';
    reconnectBtn.className = 'dc-top-btn is-accent';
    reconnectBtn.textContent = '立即重連';
    var savedSess = (net && net.getSavedRoomSession) ? net.getSavedRoomSession() : {};
    reconnectBtn.disabled = !(coop.roomCode || (savedSess && savedSess.roomCode));
    reconnectBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!net || !net.reconnectNow) return;
      reconnectBtn.disabled = true;
      _coopStatusMsg = '正在重新連線通道並同步戰場快照...';
      _coopStatusTone = '';
      renderCoopModal();
      net.reconnectNow().then(function (res) {
        if (res && res.ok) {
          _coopStatusMsg = '重連通道成功（' + res.roomCode + '），正在同步狀態！';
          _coopStatusTone = 'is-ok';
          showToast('重連成功：' + res.roomCode);
        } else {
          _coopStatusMsg = (res && res.error) || '重連失敗，請稍候再試';
          _coopStatusTone = 'is-err';
          showToast(_coopStatusMsg);
        }
        renderCoopModal();
      });
    });

    var leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.id = 'btn-coop-leave';
    leaveBtn.className = 'dc-top-btn is-danger';
    leaveBtn.textContent = '離開房間';
    leaveBtn.disabled = !(coop.connected || coop.reconnecting);
    leaveBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (net) net.leaveRoom('已離開雙人房間');
      _coopStatusMsg = '已切回單人＋AI 隊友模式';
      _coopStatusTone = '';
      renderCoopModal();
    });

    joinActs.appendChild(joinBtn);
    joinActs.appendChild(reconnectBtn);
    joinActs.appendChild(leaveBtn);

    var statusEl = document.createElement('div');
    statusEl.id = 'coop-modal-status';
    statusEl.className = 'dc-cloud-status' + (_coopStatusTone ? (' ' + _coopStatusTone) : '');
    statusEl.textContent = _coopStatusMsg || (coop.connected
      ? ('連線通道：' + coop.transportName + ' · 雙方於營火旁同步中')
      : '小提醒：雙人連線怪物血量 1.15x、戰利品獨立掉落，斷線逾 15s 由 AI 無縫接管。');

    joinBox.appendChild(hR);
    joinBox.appendChild(hintR);
    joinBox.appendChild(lblCode);
    joinBox.appendChild(joinActs);
    joinBox.appendChild(statusEl);

    grid.appendChild(hostBox);
    grid.appendChild(joinBox);
    _els.metaModalBody.appendChild(grid);

    _els.metaModalFooter.textContent = '';
    _els.metaModalFooter.appendChild(launchCoopBtn);
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dc-top-btn is-accent';
    closeBtn.textContent = '關閉';
    closeBtn.addEventListener('click', closeMetaModal);
    _els.metaModalFooter.appendChild(closeBtn);
  }

  function formatSyncTimestamp(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return '尚未同步';
    var d = new Date(isoStr);
    if (!Number.isFinite(d.getTime())) return '已同步';
    function pad2(n) { return n < 10 ? ('0' + n) : String(n); }
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function renderCloudModal() {
    var saveApi = NS.engine.save;
    var info = saveApi ? saveApi.getStatusInfo() : { storageMode: 'localStorage', lastSyncStatus: '未初始化', playerHandle: '', syncState: 'unbound', autoSyncEnabled: false };

    _els.metaModalTitle.textContent = '雲端存檔與自動同步';
    _els.metaModalSub.textContent = '';
    var modePill = document.createElement('span');
    modePill.className = 'dc-cur-pill is-dust';
    modePill.textContent = (info.storageMode === 'memory' ? '隱私記憶體模式' : '本機優先存檔') + ' · v' + NS.VERSION;
    _els.metaModalSub.appendChild(modePill);

    _els.metaModalTabs.classList.add('dc-hidden');
    _els.metaModalTabs.textContent = '';
    _els.metaModalBody.textContent = '';

    _els.metaModalBody.appendChild(buildNicknameEditorBar('cloud', function () { renderCloudModal(); }));

    var grid = document.createElement('div');
    grid.className = 'dc-cloud-grid';

    // Panel A: Automatic Bidirectional Cloud Sync
    var cloudBox = document.createElement('div');
    cloudBox.className = 'dc-cloud-box';
    var hA = document.createElement('h3');
    hA.textContent = '全自動雙向雲端同步';

    var autoBar = document.createElement('div');
    autoBar.id = 'cloud-autosync-bar';
    autoBar.className = 'dc-cloud-autosync-bar';
    var autoPill = document.createElement('span');
    autoPill.id = 'cloud-autosync-pill';
    var stKey = info.syncState || 'unbound';
    autoPill.className = 'dc-cloud-auto-pill' + (info.autoSyncEnabled ? (stKey === 'syncing' ? ' is-syncing' : (stKey === 'offline' ? ' is-offline' : ' is-enabled')) : '');
    autoPill.textContent = info.autoSyncEnabled
      ? (stKey === 'syncing' ? '自動同步：同步中' : (stKey === 'offline' ? '自動同步：離線待重試' : '自動同步：已啟用'))
      : '自動同步：未綁定';
    var timeEl = document.createElement('span');
    timeEl.id = 'cloud-sync-time';
    timeEl.className = 'dc-cloud-sync-time';
    timeEl.textContent = '最後同步：' + formatSyncTimestamp(info.cloudUpdatedAt);
    autoBar.appendChild(autoPill);
    autoBar.appendChild(timeEl);

    var cmpGrid = document.createElement('div');
    cmpGrid.id = 'cloud-compare-grid';
    cmpGrid.className = 'dc-cloud-compare-grid';
    var locSum = info.localSummary || { talentTotal: 0, unlockedDifficulty: 1, crystal: 0 };
    var cldSum = info.cloudSummary || null;
    var romanDiff = ['I', 'II', 'III'];

    function buildSummaryCard(titleTxt, sumObj, isCloudCard) {
      var card = document.createElement('div');
      card.className = 'dc-cloud-compare-card' + (isCloudCard ? ' is-cloud' : '');
      var hd = document.createElement('div');
      hd.className = 'dc-cloud-compare-head';
      hd.textContent = titleTxt;
      card.appendChild(hd);
      var rows = sumObj
        ? [
            ['天賦總階', String(sumObj.talentTotal || 0)],
            ['最高難度', '難度 ' + romanDiff[Math.max(0, Math.min(2, (sumObj.unlockedDifficulty || 1) - 1))]],
            ['契印結晶', String(sumObj.crystal || 0)]
          ]
        : [
            ['天賦總階', '尚無紀錄'],
            ['最高難度', '--'],
            ['契印結晶', '--']
          ];
      for (var ri = 0; ri < rows.length; ri++) {
        var rEl = document.createElement('div');
        rEl.className = 'dc-cloud-compare-row';
        var kEl = document.createElement('span');
        kEl.textContent = rows[ri][0];
        var vEl = document.createElement('strong');
        vEl.textContent = rows[ri][1];
        rEl.appendChild(kEl);
        rEl.appendChild(vEl);
        card.appendChild(rEl);
      }
      return card;
    }
    cmpGrid.appendChild(buildSummaryCard('本機進度', locSum, false));
    cmpGrid.appendChild(buildSummaryCard('雲端進度', cldSum, true));

    var lblHandle = document.createElement('label');
    lblHandle.className = 'dc-field-label';
    lblHandle.textContent = '玩家代號';
    var inpHandle = document.createElement('input');
    inpHandle.type = 'text';
    inpHandle.className = 'dc-input';
    inpHandle.maxLength = 20;
    inpHandle.placeholder = '輸入 2～20 碼代號，例如 DuoHero_01';
    inpHandle.value = info.boundHandle || info.playerHandle || '';
    lblHandle.appendChild(inpHandle);

    var lblPass = document.createElement('label');
    lblPass.className = 'dc-field-label';
    lblPass.textContent = '專屬通行碼';
    var inpPass = document.createElement('input');
    inpPass.type = 'password';
    inpPass.className = 'dc-input';
    inpPass.maxLength = 40;
    inpPass.placeholder = info.autoSyncEnabled ? '已安全綁定雜湊憑證；切換帳號才需重新輸入' : '輸入 4～40 字元通行碼';
    inpPass.value = _cloudPasscodeSession;
    inpPass.addEventListener('input', function () { _cloudPasscodeSession = inpPass.value; });
    lblPass.appendChild(inpPass);

    var statusBox = document.createElement('div');
    statusBox.className = 'dc-cloud-status' + (_cloudStatusTone ? (' ' + _cloudStatusTone) : '');
    statusBox.textContent = _cloudStatusMsg || info.lastSyncStatus || '綁定後開機自動還原，結算與點天賦自動備份';

    var actRowA = document.createElement('div');
    actRowA.className = 'dc-cloud-actions';

    var syncNowBtn = document.createElement('button');
    syncNowBtn.type = 'button';
    syncNowBtn.id = 'btn-cloud-sync-now';
    syncNowBtn.className = 'dc-top-btn is-launch';
    syncNowBtn.textContent = info.autoSyncEnabled ? '立即同步' : '綁定並同步';
    syncNowBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!saveApi) return;
      syncNowBtn.disabled = true;
      altBtn.disabled = true;
      statusBox.className = 'dc-cloud-status';
      statusBox.textContent = '正在執行雙向安全同步...';
      var usePass = inpPass.value && inpPass.value.length > 0;
      var promise = (info.autoSyncEnabled && !usePass && inpHandle.value.trim() === info.boundHandle)
        ? saveApi.syncNowAuto('manual')
        : saveApi.bindAndSyncCloud(inpHandle.value, inpPass.value);
      promise.then(function (res) {
        _cloudStatusMsg = res.ok ? (res.message || '同步完成') : (res.error || '同步失敗');
        _cloudStatusTone = res.ok ? 'is-ok' : 'is-err';
        showToast(_cloudStatusMsg);
        if (res.ok) refreshCustomizeSelection();
        renderCloudModal();
      });
    });

    var altBtn = document.createElement('button');
    altBtn.type = 'button';
    altBtn.id = 'btn-cloud-alt-act';
    altBtn.className = 'dc-top-btn is-loadout';
    altBtn.textContent = info.autoSyncEnabled ? '解除綁定' : '下載還原';
    altBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!saveApi) return;
      if (info.autoSyncEnabled) {
        saveApi.clearCloudBinding();
        _cloudPasscodeSession = '';
        _cloudStatusMsg = '已解除本機自動同步綁定';
        _cloudStatusTone = '';
        showToast(_cloudStatusMsg);
        renderCloudModal();
        return;
      }
      syncNowBtn.disabled = true;
      altBtn.disabled = true;
      statusBox.className = 'dc-cloud-status';
      statusBox.textContent = '正在驗證憑證並下載還原...';
      saveApi.syncDownload(inpHandle.value, inpPass.value).then(function (res) {
        _cloudStatusMsg = res.ok ? res.message : res.error;
        _cloudStatusTone = res.ok ? 'is-ok' : 'is-err';
        showToast(_cloudStatusMsg);
        if (res.ok) refreshCustomizeSelection();
        renderCloudModal();
      });
    });

    actRowA.appendChild(syncNowBtn);
    actRowA.appendChild(altBtn);
    cloudBox.appendChild(hA);
    cloudBox.appendChild(autoBar);
    cloudBox.appendChild(cmpGrid);
    cloudBox.appendChild(lblHandle);
    cloudBox.appendChild(lblPass);
    cloudBox.appendChild(actRowA);
    cloudBox.appendChild(statusBox);

    // Panel B: Base64 Backup Code Export / Import
    var bkBox = document.createElement('div');
    bkBox.className = 'dc-cloud-box';
    var hB = document.createElement('h3');
    hB.textContent = '一鍵備份碼';
    var hintB = document.createElement('div');
    hintB.className = 'dc-cloud-hint';
    hintB.textContent = '隨時匯出完整 Base64 備份碼保存；還原時自動驗證結構並夾制異常數值。';

    var bkArea = document.createElement('textarea');
    bkArea.className = 'dc-textarea';
    bkArea.placeholder = '點擊「產生並複製備份碼」，或貼上既有 DC1:... 備份碼進行還原';
    bkArea.value = saveApi ? saveApi.exportBackupCode() : '';

    var bkStatus = document.createElement('div');
    bkStatus.className = 'dc-cloud-status';
    bkStatus.textContent = '目前備份碼長度：' + bkArea.value.length + ' 字元';

    var actRowB = document.createElement('div');
    actRowB.className = 'dc-cloud-actions';

    var expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'dc-top-btn is-accent';
    expBtn.textContent = '產生並複製';
    expBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!saveApi) return;
      var code = saveApi.exportBackupCode();
      bkArea.value = code;
      bkArea.select();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(code).then(function () {
          bkStatus.className = 'dc-cloud-status is-ok';
          bkStatus.textContent = '已複製備份碼至剪貼簿！';
          showToast('已複製備份碼');
        }).catch(function () {
          bkStatus.className = 'dc-cloud-status is-ok';
          bkStatus.textContent = '已自動選取備份碼，請直接按 Ctrl+C 複製';
        });
      } else {
        bkStatus.className = 'dc-cloud-status is-ok';
        bkStatus.textContent = '已自動選取備份碼，請直接按 Ctrl+C 複製';
      }
    });

    var impBtn = document.createElement('button');
    impBtn.type = 'button';
    impBtn.className = 'dc-top-btn';
    impBtn.textContent = '貼上還原';
    impBtn.addEventListener('click', function () {
      unlockAudioOnGesture();
      if (!saveApi) return;
      var res = saveApi.importBackupCode(bkArea.value);
      if (res && res.ok) {
        bkStatus.className = 'dc-cloud-status is-ok';
        bkStatus.textContent = '備份碼驗證通過並已還原存檔！';
        if (NS.engine.audio) NS.engine.audio.playPickup();
        showToast('備份碼還原成功');
        refreshCustomizeSelection();
      } else {
        bkStatus.className = 'dc-cloud-status is-err';
        bkStatus.textContent = (res && res.error) || '還原失敗';
        showToast(bkStatus.textContent);
      }
    });

    actRowB.appendChild(expBtn);
    actRowB.appendChild(impBtn);
    bkBox.appendChild(hB);
    bkBox.appendChild(hintB);
    bkBox.appendChild(bkArea);
    bkBox.appendChild(actRowB);
    bkBox.appendChild(bkStatus);

    grid.appendChild(cloudBox);
    grid.appendChild(bkBox);
    _els.metaModalBody.appendChild(grid);

    _els.metaModalFooter.textContent = '';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dc-top-btn is-accent';
    closeBtn.textContent = '關閉';
    closeBtn.addEventListener('click', closeMetaModal);
    _els.metaModalFooter.appendChild(closeBtn);
  }

  function refreshLobbyStatusUI() {
    var meta = NS.state && NS.state.meta;
    var coop = (NS.state && NS.state.coop) || {};
    var roman = ['I', 'II', 'III'];

    // 1. Standalone Embark War-Banner dynamic target subtitle (Option B: direct embark at Diff I vs difficulty selector at Diff II+)
    if (_els.embarkTargetSub) {
      var effDiff = getEffectiveDifficultyCap();
      var selRun = NS.state && NS.state.lobbySelection;
      if (selRun) {
        selRun.chapterId = 'ch1_mist';
        if ((selRun.difficulty || 1) > effDiff) selRun.difficulty = effDiff;
      }
      var diffIdx = NS.utils.clamp((selRun && selRun.difficulty) || 1, 1, effDiff);
      _els.embarkTargetSub.textContent = effDiff < 2
        ? '全三章遠征'
        : ('難度 ' + roman[diffIdx - 1] + ' · 全三章遠征');
    }

    // 2. Talent affordable warm-gold pulsing micro-dot
    var hasAffordableTalent = false;
    if (meta && NS.data && NS.data.meta && NS.data.meta.talentIds && NS.data.meta.canUpgradeNode) {
      var ids = NS.data.meta.talentIds;
      for (var ti = 0; ti < ids.length; ti++) {
        if (NS.data.meta.canUpgradeNode(meta, ids[ti]).ok) {
          hasAffordableTalent = true;
          break;
        }
      }
    }
    if (_els.dotMetaTalent) _els.dotMetaTalent.classList.toggle('is-active', hasAffordableTalent);

    // 3. Co-op emerald micro-dot + minimal 1/2 or 2/2 count badge (preserves child spans!)
    var isConn = !!(coop.connected || coop.roomCode);
    if (_els.btnMetaCoop) _els.btnMetaCoop.classList.toggle('is-connected', isConn);
    if (_els.dotMetaCoop) _els.dotMetaCoop.classList.toggle('is-active', isConn);
    if (_els.badgeMetaCoop) {
      _els.badgeMetaCoop.classList.toggle('is-active', isConn);
      _els.badgeMetaCoop.textContent = isConn ? (coop.peerPresent ? '2/2' : '1/2') : '';
    }

    // 4. Cloud live sync status micro-dot (synced emerald / syncing pulse / offline amber)
    var saveSt = (NS.engine.save && NS.engine.save.getStatusInfo) ? NS.engine.save.getStatusInfo() : null;
    var isCloudLinked = !!(saveSt && saveSt.autoSyncEnabled) || !!(meta && meta.playerHandle && meta.cloudUpdatedAt);
    if (_els.dotMetaCloud) {
      var cState = (saveSt && saveSt.syncState) || (isCloudLinked ? 'synced' : 'unbound');
      _els.dotMetaCloud.classList.toggle('is-active', isCloudLinked);
      _els.dotMetaCloud.classList.toggle('is-synced', isCloudLinked && cState === 'synced');
      _els.dotMetaCloud.classList.toggle('is-syncing', isCloudLinked && cState === 'syncing');
      _els.dotMetaCloud.classList.toggle('is-offline', isCloudLinked && cState === 'offline');
    }
  }

  function onModeChanged(mode) {
    var inRun = NS.state.run.active;
    if (_els.btnStartRun) _els.btnStartRun.classList.toggle('dc-hidden', inRun);
    if (_els.btnRetreat) _els.btnRetreat.classList.toggle('dc-hidden', !inRun);
    if (_els.btnCustomize) _els.btnCustomize.classList.toggle('dc-hidden', inRun);
    if (_els.btnBuild) _els.btnBuild.classList.toggle('dc-hidden', !inRun);
    if (_els.lobbyMetaBar) _els.lobbyMetaBar.classList.toggle('is-visible', !inRun);
    if (_els.lobbyVerTag) _els.lobbyVerTag.classList.toggle('is-visible', !inRun);
    if (_els.wavePill) _els.wavePill.classList.toggle('is-visible', inRun);
    if (_els.noncombatBar) _els.noncombatBar.classList.toggle('is-visible', mode === 'noncombat');
    if (_els.stage1Hint && mode !== 'dungeon' && mode !== 'lobby') {
      _els.stage1Hint.classList.remove('is-visible');
      _hintTimer = 0;
    }

    // Always collapse loadout drawer on mode transition (including returning to Lobby!)
    setCustomizeOpen(false);
    if (inRun) {
      closeMetaModal();
    } else {
      hideChapterTransitionBanner();
    }
    if (_buildDrawerOpen) renderBuildDrawer();
    refreshLobbyStatusUI();

    if (mode === 'reward' && NS.state.run.activeDraft) {
      hideSummaryModal();
      hideChapterSummaryModal();
      hideRouteMapModal();
      renderDraftModal(NS.state.run.activeDraft);
    } else if (mode === 'map') {
      hideSummaryModal();
      hideChapterSummaryModal();
      renderMapModal(NS.state.run);
    } else if (mode === 'shop') {
      hideSummaryModal();
      hideChapterSummaryModal();
      hideRouteMapModal();
      renderShopModal(NS.state.run);
    } else if (mode === 'camp') {
      hideSummaryModal();
      hideChapterSummaryModal();
      hideRouteMapModal();
      renderCampModal();
    } else if (mode === 'event') {
      hideSummaryModal();
      hideChapterSummaryModal();
      hideRouteMapModal();
      renderEventModal(NS.state.run);
    } else if (mode === 'chapter_summary' && NS.state.run.chapterSummary) {
      hideRunModal();
      hideSummaryModal();
      hideRouteMapModal();
      renderChapterSummaryModal(NS.state.run.chapterSummary);
    } else if (mode === 'summary' && NS.state.run.summary) {
      hideRunModal();
      hideChapterSummaryModal();
      hideRouteMapModal();
      renderSummaryModal(NS.state.run.summary);
    } else {
      hideRunModal();
      hideSummaryModal();
      hideChapterSummaryModal();
      if (NS.state.run && NS.state.run.active && NS.state.run.routeMapOpen) {
        renderRouteMapModal(NS.state.run);
      } else {
        hideRouteMapModal();
      }
    }
    refreshDebugSceneBar();
    if (NS.engine.combat && NS.engine.combat.syncBgmForGameState) {
      NS.engine.combat.syncBgmForGameState();
    }
    if (NS.engine.net && NS.engine.net.syncLocalProfile) {
      NS.engine.net.syncLocalProfile();
    }
  }

  function refreshDebugSceneBar() {
    if (!_els.debugSceneBar) return;
    var activeId = NS.state.run.active ? (NS.state.run.currentSceneVariant || 'ch1_moss_courtyard') : 'lobby';
    var chips = _els.debugSceneBar.querySelectorAll('.dc-scene-chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('is-active', chips[i].dataset.scene === activeId);
    }
  }

  // ==================== CUSTOMIZE & DEBUG PANELS ====================

  function buildCustomizeDrawerUI() {
    var data = NS.data;
    if (_els.embarkIconSlot) {
      _els.embarkIconSlot.textContent = '';
      _els.embarkIconSlot.appendChild(createSvgIcon('crossed_swords'));
    }
    if (_els.waveIcon) {
      _els.waveIcon.textContent = '';
      _els.waveIcon.appendChild(createSvgIcon('route_map'));
    }
    if (!_els.genderGroup || !_els.hairGroup || !_els.outfitGroup || !_els.weaponMeleeGroup || !_els.weaponRangedGroup) return;

    _els.genderGroup.textContent = '';
    for (var g = 0; g < data.appearance.genders.length; g++) {
      (function (item) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dc-pill-btn';
        btn.dataset.gender = item.id;
        btn.textContent = item.label;
        on(btn, 'click', function () {
          unlockAudioOnGesture();
          NS.engine.combat.updateAppearance({ gender: item.id });
          refreshCustomizeSelection();
          if (NS.engine.audio) NS.engine.audio.playUiClick();
        });
        _els.genderGroup.appendChild(btn);
      })(data.appearance.genders[g]);
    }

    function buildBeadButton(sw, kindLabel, onPick) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dc-swatch';
      btn.dataset.color = sw.hex;
      btn.title = sw.name;
      btn.setAttribute('aria-label', kindLabel + ' ' + sw.name);
      var core = document.createElement('span');
      core.className = 'dc-bead-core';
      core.style.backgroundColor = sw.hex;
      btn.appendChild(core);
      on(btn, 'click', function () {
        unlockAudioOnGesture();
        onPick(sw.hex);
        refreshCustomizeSelection();
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
      return btn;
    }

    _els.hairGroup.textContent = '';
    for (var h = 0; h < data.appearance.hairColors.length; h++) {
      _els.hairGroup.appendChild(buildBeadButton(data.appearance.hairColors[h], '髮色', function (hex) {
        NS.engine.combat.updateAppearance({ hairColor: hex });
      }));
    }

    _els.outfitGroup.textContent = '';
    for (var o = 0; o < data.appearance.outfitColors.length; o++) {
      _els.outfitGroup.appendChild(buildBeadButton(data.appearance.outfitColors[o], '服裝色', function (hex) {
        NS.engine.combat.updateAppearance({ outfitColor: hex });
      }));
    }

    var shortNameMap = {
      melee_shield: '劍盾',
      melee_greatsword: '大劍',
      melee_dualblade: '雙刀',
      ranged_longbow: '長弓',
      ranged_crossbow: '連弩',
      ranged_magicbow: '魔弓'
    };
    _els.weaponMeleeGroup.textContent = '';
    _els.weaponRangedGroup.textContent = '';
    for (var i = 0; i < data.weaponList.length; i++) {
      (function (wId) {
        var w = data.weapons[wId];
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dc-weapon-btn';
        btn.dataset.weaponId = wId;

        var icoWrap = document.createElement('span');
        icoWrap.className = 'dc-wep-ico';
        icoWrap.appendChild(createSvgIcon(wId));

        var title = document.createElement('strong');
        title.textContent = shortNameMap[wId] || w.name;

        var sub = document.createElement('small');
        sub.textContent = w.subtitle;

        btn.appendChild(icoWrap);
        btn.appendChild(title);
        btn.appendChild(sub);

        on(btn, 'click', function () {
          unlockAudioOnGesture();
          NS.engine.combat.switchWeapon(wId);
          refreshCustomizeSelection();
          showToast('切換武器：' + w.name);
        });
        if (w.role === 'melee') _els.weaponMeleeGroup.appendChild(btn);
        else _els.weaponRangedGroup.appendChild(btn);
      })(data.weaponList[i]);
    }

    setCustomizeTab('weapons');
    refreshCustomizeSelection();
  }

  function refreshCustomizeSelection() {
    var p = NS.state.player;
    var cos = NS.state.meta.cosmetics;
    if (!p || !cos) return;

    if (_els.genderGroup) {
      var gBtns = _els.genderGroup.querySelectorAll('.dc-pill-btn');
      for (var i = 0; i < gBtns.length; i++) gBtns[i].classList.toggle('is-active', gBtns[i].dataset.gender === cos.gender);
    }
    if (_els.hairGroup) {
      var hBtns = _els.hairGroup.querySelectorAll('.dc-swatch');
      for (var h = 0; h < hBtns.length; h++) hBtns[h].classList.toggle('is-active', hBtns[h].dataset.color === cos.hairColor);
    }
    if (_els.outfitGroup) {
      var oBtns = _els.outfitGroup.querySelectorAll('.dc-swatch');
      for (var o = 0; o < oBtns.length; o++) oBtns[o].classList.toggle('is-active', oBtns[o].dataset.color === cos.outfitColor);
    }
    var wepContainers = [_els.weaponMeleeGroup, _els.weaponRangedGroup];
    for (var wc = 0; wc < wepContainers.length; wc++) {
      if (!wepContainers[wc]) continue;
      var wBtns = wepContainers[wc].querySelectorAll('.dc-weapon-btn');
      for (var w = 0; w < wBtns.length; w++) wBtns[w].classList.toggle('is-active', wBtns[w].dataset.weaponId === p.weaponId);
    }
  }

  function buildDebugPanelUI() {
    if (!_els.debugPanel) return;
    var allowDebug = !!(NS.config.IS_LOCAL_DEV && NS.state.debug.enabled);
    _els.debugPanel.classList.toggle('is-visible', allowDebug);
    if (document.body) document.body.classList.toggle('is-debug-mode', allowDebug);
    if (!allowDebug) return;

    if (_els.debugSceneBar) {
      var chips = _els.debugSceneBar.querySelectorAll('.dc-scene-chip');
      for (var c = 0; c < chips.length; c++) {
        (function (btn) {
          on(btn, 'click', function () {
            unlockAudioOnGesture();
            var sceneId = btn.dataset.scene;
            NS.engine.combat.debugJumpRoom(sceneId);
            hideRunModal();
            refreshDebugSceneBar();
            showToast('本機快速預覽：' + btn.textContent);
          });
        })(chips[c]);
      }
      refreshDebugSceneBar();
    }

    if (_els.debugWeaponSelect) {
      _els.debugWeaponSelect.textContent = '';
      for (var i = 0; i < NS.data.weaponList.length; i++) {
        var id = NS.data.weaponList[i];
        var opt = document.createElement('option');
        opt.value = id;
        opt.textContent = NS.data.weapons[id].name + ' (' + id + ')';
        _els.debugWeaponSelect.appendChild(opt);
      }
      on(_els.debugWeaponSelect, 'change', function (e) {
        if (NS.state.run.active) NS.engine.combat.promoteActorWeapon(NS.state.player, e.target.value);
        else NS.engine.combat.switchWeapon(e.target.value);
        refreshCustomizeSelection();
      });
    }

    on(_els.debugColliderBtn, 'click', function () {
      NS.engine.combat.setShowColliders(!NS.state.debug.showColliders);
      _els.debugColliderBtn.textContent = NS.state.debug.showColliders ? '碰撞框: 開' : '碰撞框: 關';
    });
    on(_els.debugSpawnMobsBtn, 'click', function () {
      NS.engine.combat.debugSpawnTestMobs();
      hideRunModal();
    });
    on(_els.debugGodBtn, 'click', function () {
      NS.state.debug.godMode = !NS.state.debug.godMode;
      _els.debugGodBtn.textContent = NS.state.debug.godMode ? '無敵: 開' : '無敵: 關';
    });
    on(_els.debugSelfDmgBtn, 'click', function () { NS.engine.combat.applySelfTestDamage(0.3); });
    on(_els.debugResetBtn, 'click', function () { NS.engine.combat.resetLobbyArena(); });
    on(_els.debugLvUpBtn, 'click', function () { NS.engine.combat.forceLevelUp(); });
    on(_els.debugGoldBtn, 'click', function () { NS.engine.combat.debugGrantGoldAndRelic(); });

    if (_els.debugJumpSelect && _els.debugJumpBtn) {
      on(_els.debugJumpBtn, 'click', function () {
        NS.engine.combat.debugJumpRoom(_els.debugJumpSelect.value);
        hideRunModal();
        refreshDebugSceneBar();
      });
    }
  }

  // ==================== INPUT BINDINGS ====================

  function bindInputs() {
    var joyZone = _els.joyZone;
    var joyBase = _els.joyBase;
    var joyKnob = _els.joyKnob;
    var joyArc = _els.joyDirArc;
    var leashDist = _joyMaxRadius * _joyLeashMult; // 1.18x radius tight leash prevents overshoot!

    // Phase 6.1 Safeguard 1 & 2: Global active pointer tracking + window-level pointer/touch zero-finger safety nets!
    on(window, 'pointerdown', function (e) {
      if (e && e.pointerId !== undefined) _activePointerIds[e.pointerId] = nowInputMs();
    }, true);
    on(window, 'pointerup', function (e) {
      if (e && e.pointerId !== undefined) delete _activePointerIds[e.pointerId];
    }, true);
    on(window, 'pointercancel', function (e) {
      if (e && e.pointerId !== undefined) delete _activePointerIds[e.pointerId];
    }, true);

    on(joyZone, 'pointerdown', function (e) {
      unlockAudioOnGesture();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (_joyPointerId !== null && _joyPointerId !== e.pointerId) {
        var joyStale = (!_activePointerIds[_joyPointerId]) || ((nowInputMs() - _joyLastUpdateMs) > 1000) || (e.pointerId !== _atkPointerId);
        if (!joyStale) return;
        forceClearJoystickPointer();
      }
      e.preventDefault();
      _joyPointerId = e.pointerId;
      _joyLastUpdateMs = nowInputMs();
      _activePointerIds[e.pointerId] = _joyLastUpdateMs;
      NS.state.input.activeDevice = e.pointerType === 'touch' ? 'touch' : 'mouse';
      safeSetCapture(joyZone, e.pointerId);

      var rect = joyZone.getBoundingClientRect();
      _joyBaseX = NS.utils.clamp(e.clientX - rect.left, 56, Math.max(56, rect.width - 56));
      _joyBaseY = NS.utils.clamp(e.clientY - rect.top, 56, Math.max(56, rect.height - 56));

      joyBase.classList.add('is-active');
      joyBase.style.left = _joyBaseX + 'px';
      joyBase.style.top = _joyBaseY + 'px';
      joyKnob.style.transform = 'translate(-50%, -50%)';
      if (joyArc) joyArc.classList.remove('is-aiming');
    });

    function moveJoystick(e) {
      if (e.pointerId !== _joyPointerId) return;
      _joyLastUpdateMs = nowInputMs();
      e.preventDefault();
      var rect = joyZone.getBoundingClientRect();
      var px = e.clientX - rect.left;
      var py = e.clientY - rect.top;
      var dx = px - _joyBaseX;
      var dy = py - _joyBaseY;
      var dist = Math.sqrt(dx * dx + dy * dy);

      // Tight Leash: base ONLY follows once finger drags beyond 1.18x radius -> instant reverse turn!
      if (dist > leashDist) {
        var excess = dist - leashDist;
        var nx = dx / dist;
        var ny = dy / dist;
        _joyBaseX = NS.utils.clamp(_joyBaseX + nx * excess, 44, Math.max(44, rect.width - 44));
        _joyBaseY = NS.utils.clamp(_joyBaseY + ny * excess, 44, Math.max(44, rect.height - 44));
        joyBase.style.left = _joyBaseX + 'px';
        joyBase.style.top = _joyBaseY + 'px';
        dx = px - _joyBaseX;
        dy = py - _joyBaseY;
        dist = Math.sqrt(dx * dx + dy * dy);
      }

      var clampedDist = Math.min(dist, _joyMaxRadius);
      var rawMag = clampedDist / _joyMaxRadius;
      var ux = dist > 0.001 ? dx / dist : 0;
      var uz = dist > 0.001 ? dy / dist : 0;

      // Deadzone 10%, Full speed reached at 75% radius deflection!
      var effMag = rawMag <= 0.10 ? 0 : NS.utils.clamp((rawMag - 0.10) / 0.65, 0, 1);

      joyKnob.style.transform = 'translate(calc(-50% + ' + (ux * clampedDist).toFixed(1) + 'px), calc(-50% + ' + (uz * clampedDist).toFixed(1) + 'px))';
      if (joyArc) {
        if (rawMag > 0.10) {
          var deg = (Math.atan2(dy, dx) * (180 / Math.PI)) + 90;
          joyArc.style.transform = 'rotate(' + deg.toFixed(1) + 'deg)';
          joyArc.classList.add('is-aiming');
        } else {
          joyArc.classList.remove('is-aiming');
        }
      }
      NS.state.input.moveX = effMag > 0 ? ux * effMag : 0;
      NS.state.input.moveZ = effMag > 0 ? uz * effMag : 0;
    }

    function endJoystick(e) {
      if (e.pointerId !== _joyPointerId) return;
      forceClearJoystickPointer();
      NS.state.input.moveX = 0;
      NS.state.input.moveZ = 0;
      updateKeyboardMoveVector();
    }
    on(window, 'pointermove', moveJoystick);
    on(window, 'pointerup', endJoystick);
    on(window, 'pointercancel', endJoystick);
    on(joyZone, 'lostpointercapture', endJoystick);

    // Attack / Hold-Drag Charge button (Phase 5.1 + Phase 6.1 iOS Safari 4-Layer Anti-Lock!)
    var atkBtn = _els.btnAttack;
    on(atkBtn, 'pointerdown', function (e) {
      unlockAudioOnGesture();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // Safeguard 1: NEVER drop tap due to stale _atkPointerId! Auto-takeover whenever old pointer is gone, idle >1.0s, or new finger != joystick!
      if (_atkPointerId !== null) {
        var atkNow = nowInputMs();
        var atkStale = (!_activePointerIds[_atkPointerId]) || ((atkNow - _atkLastUpdateMs) > 1000) || (e.pointerId !== _joyPointerId);
        if (!atkStale) return;
        forceClearAttackPointer({ clearCombat: true });
      }
      e.preventDefault();
      e.stopPropagation();
      _atkPointerId = e.pointerId;
      _atkLastUpdateMs = nowInputMs();
      _activePointerIds[e.pointerId] = _atkLastUpdateMs;
      safeSetCapture(atkBtn, e.pointerId);
      var rect = atkBtn.getBoundingClientRect();
      _atkOriginX = (typeof e.clientX === 'number' && e.clientX !== 0) ? e.clientX : (rect.left + rect.width * 0.5);
      _atkOriginY = (typeof e.clientY === 'number' && e.clientY !== 0) ? e.clientY : (rect.top + rect.height * 0.5);
      _atkMode = 'AUTO';
      _atkHistory = [];
      _atkDragAim.active = false;
      NS.state.input.aimMode = 'AUTO';
      NS.state.input.aimDragged = false;
      NS.state.input.aimCancelByDodge = false;
      NS.state.input.aimDist = NS.config.MAGICBOW_DEFAULT_DIST || 5.5;
      NS.state.input.activeDevice = e.pointerType === 'touch' ? 'touch' : 'mouse';
      atkBtn.classList.add('is-pressed');
      NS.engine.combat.onAttackDown();
    });

    function moveAttackBtn(e) {
      if (e.pointerId !== _atkPointerId) return;
      _atkLastUpdateMs = nowInputMs();
      e.preventDefault();
      if (NS.state.input.aimCancelByDodge) return;
      var deadzonePx = (NS.config && NS.config.AIM_MANUAL_DEADZONE_PX) || 18;
      var dx = e.clientX - _atkOriginX;
      var dy = e.clientY - _atkOriginY;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d < deadzonePx && _atkMode !== 'MANUAL') {
        _atkMode = 'AUTO';
        _atkDragAim.active = false;
        NS.state.input.aimMode = 'AUTO';
        NS.state.input.aimDragged = false;
        return;
      }
      if (d >= deadzonePx || _atkMode === 'MANUAL') {
        _atkMode = 'MANUAL';
        var projDir = (NS.engine.camera && NS.engine.camera.screenDragToGroundDir)
          ? NS.engine.camera.screenDragToGroundDir(dx, dy)
          : (d > 0.01 ? { x: dx / d, z: dy / d } : null);
        if (projDir) {
          var tsMs = (typeof e.timeStamp === 'number' && e.timeStamp > 0) ? e.timeStamp : nowInputMs();
          _atkDragAim.x = projDir.x;
          _atkDragAim.z = projDir.z;
          _atkDragAim.active = true;
          _atkHistory.push({ x: projDir.x, z: projDir.z, dist: d, ts: tsMs });
          var maxKeepMs = ((NS.config && NS.config.AIM_RELEASE_BUFFER_MS) || 60) + 60;
          while (_atkHistory.length > 16 || (_atkHistory.length > 2 && (tsMs - _atkHistory[0].ts) > maxKeepMs)) {
            _atkHistory.shift();
          }
          NS.state.input.aimMode = 'MANUAL';
          NS.state.input.aimX = projDir.x;
          NS.state.input.aimZ = projDir.z;
          NS.state.input.aimDragged = true;
          var tDist = NS.utils.clamp((d - deadzonePx) / Math.max(20, 95 - deadzonePx), 0, 1);
          NS.state.input.aimDist = NS.utils.lerp(NS.config.MAGICBOW_MIN_DIST || 2.5, NS.config.MAGICBOW_MAX_DIST || 10.5, tDist);
        }
      }
    }

    function endAttackBtn(e) {
      if (e.pointerId !== _atkPointerId) return;
      if (e.cancelable) e.preventDefault();
      var prevMode = _atkMode;
      var prevHist = _atkHistory.slice();
      var prevDragActive = _atkDragAim.active;
      var prevDragX = _atkDragAim.x;
      var prevDragZ = _atkDragAim.z;
      forceClearAttackPointer({ clearCombat: false });
      if (e.type === 'pointercancel' || e.type === 'lostpointercapture' || NS.state.input.aimCancelByDodge) {
        NS.engine.combat.onAttackRelease(null);
        return;
      }
      var dir = null;
      if (prevMode === 'MANUAL' && prevDragActive) {
        var relTs = (typeof e.timeStamp === 'number' && e.timeStamp > 0) ? e.timeStamp : nowInputMs();
        var stable = resolveStableReleaseAim(prevHist, relTs);
        dir = stable ? { x: stable.x, z: stable.z, manual: true } : { x: prevDragX, z: prevDragZ, manual: true };
      }
      NS.engine.combat.onAttackRelease(dir);
    }
    on(window, 'pointermove', moveAttackBtn);
    on(window, 'pointerup', endAttackBtn);
    on(window, 'pointercancel', endAttackBtn);
    on(atkBtn, 'lostpointercapture', endAttackBtn);

    function bindSkillButton(btn, slot) {
      on(btn, 'pointerdown', function (e) {
        unlockAudioOnGesture();
        if (_skillPointerId !== null) {
          var skStale = (!_activePointerIds[_skillPointerId]) || ((nowInputMs() - _skillLastUpdateMs) > 1000) || (e.pointerId !== _joyPointerId && e.pointerId !== _atkPointerId);
          if (!skStale) return;
          forceClearSkillPointer();
        }
        e.preventDefault();
        e.stopPropagation();
        _skillPointerId = e.pointerId;
        _skillSlotActive = slot;
        _skillLastUpdateMs = nowInputMs();
        _activePointerIds[e.pointerId] = _skillLastUpdateMs;
        safeSetCapture(btn, e.pointerId);
        var rect = btn.getBoundingClientRect();
        _skillOriginX = rect.left + rect.width * 0.5;
        _skillOriginY = rect.top + rect.height * 0.5;
        _skillDragAim.active = false;
        NS.state.input.skillAimActive = true;
        NS.state.input.skillAimSlot = slot;
        NS.state.input.skillAimDragged = false;
        NS.state.input.skillAimDist = NS.config.CROSSBOW_TURRET_TAP_THROW || 1.2;
        btn.classList.add('is-pressed');
      });

      function moveSkill(e) {
        if (e.pointerId !== _skillPointerId || _skillSlotActive !== slot) return;
        _skillLastUpdateMs = nowInputMs();
        e.preventDefault();
        var dx = e.clientX - _skillOriginX;
        var dy = e.clientY - _skillOriginY;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > 14) {
          _skillDragAim.x = dx / d;
          _skillDragAim.z = dy / d;
          _skillDragAim.active = true;
          NS.state.input.skillAimX = _skillDragAim.x;
          NS.state.input.skillAimZ = _skillDragAim.z;
          NS.state.input.skillAimDragged = true;
          var tDist = NS.utils.clamp((d - 14) / 76, 0, 1);
          NS.state.input.skillAimDist = NS.utils.lerp(
            NS.config.CROSSBOW_TURRET_TAP_THROW || 1.2,
            NS.config.CROSSBOW_TURRET_MAX_THROW || 5.0,
            tDist
          );
        }
      }

      function endSkill(e) {
        if (e.pointerId !== _skillPointerId || _skillSlotActive !== slot) return;
        if (e.cancelable) e.preventDefault();
        var dir = _skillDragAim.active
          ? { x: _skillDragAim.x, z: _skillDragAim.z, dragged: true, dist: NS.state.input.skillAimDist }
          : null;
        forceClearSkillPointer();
        NS.state.input.skillAimActive = false;
        NS.state.input.skillAimSlot = 0;
        NS.state.input.skillAimDragged = false;
        if (e.type !== 'pointercancel' && e.type !== 'lostpointercapture') {
          NS.engine.combat.onSkill(slot, dir);
        }
      }
      on(window, 'pointermove', moveSkill);
      on(window, 'pointerup', endSkill);
      on(window, 'pointercancel', endSkill);
      on(btn, 'lostpointercapture', endSkill);
    }
    bindSkillButton(_els.btnSkill1, 1);
    bindSkillButton(_els.btnSkill2, 2);

    // Phase 6.1 Safeguard 2: Passive window touchend / touchcancel zero-finger hard reset!
    function onWindowZeroTouch(e) {
      var remainingTouches = (e && e.touches) ? e.touches.length : 0;
      if (e && e.type !== 'touchcancel' && remainingTouches > 0) return;
      var hasStuckInput = (
        _atkPointerId !== null ||
        _joyPointerId !== null ||
        _skillPointerId !== null ||
        (NS.state.input && NS.state.input.attackHeld) ||
        (NS.state.player && NS.state.player.actionState === 'CHARGE')
      );
      if (hasStuckInput) {
        resetAllCombatInputs({ reason: (e && e.type) || 'touchend' });
      }
    }
    on(window, 'touchend', onWindowZeroTouch, { passive: true });
    on(window, 'touchcancel', onWindowZeroTouch, { passive: true });

    on(_els.btnDodge, 'pointerdown', function (e) {
      unlockAudioOnGesture();
      e.preventDefault();
      e.stopPropagation();
      NS.engine.combat.onDodge();
    });

    on(_els.btnPotion, 'pointerdown', function (e) {
      unlockAudioOnGesture();
      e.preventDefault();
      e.stopPropagation();
      NS.engine.combat.onPotion();
    });

    // AI Mode Toggle (F / button)
    function handleToggleAiMode() {
      unlockAudioOnGesture();
      if (!NS.engine.ai) return;
      NS.engine.ai.toggleMode();
      var lbl = NS.engine.ai.getModeLabel();
      if (_els.aiModeLabel) _els.aiModeLabel.textContent = lbl === '跟隨集火' ? '集火' : '自由';
      showToast('AI 隊友切換為：' + lbl);
    }
    on(_els.btnAiToggle, 'click', handleToggleAiMode);

    // Top bar & Roguelite controls (Phase 5.2 Option B Smart Embark War-Banner)
    on(_els.btnStartRun, 'click', function () {
      unlockAudioOnGesture();
      var p = NS.state.player;
      var partner = NS.state.partner;
      var coop = NS.state.coop || {};
      if (coop.connected && coop.peerPresent) {
        if (coop.role === 'guest') {
          showToast('雙人連線模式由房主啟動出戰');
          return;
        }
        if (!NS.data.weapons.isValidDuoComp(p ? p.weaponId : '', partner ? partner.weaponId : '')) {
          showToast('須為 1 近戰＋1 遠程才可出戰');
          return;
        }
      }
      var effDiff = getEffectiveDifficultyCap();
      if (effDiff >= 2) {
        openDifficultySelectModal();
        return;
      }
      if (p && p.weaponId !== 'melee_shield' && p.weaponId !== 'ranged_longbow') {
        showToast('難度 I 以初始武器開局，Lv.4 可轉職分支並即時激活流派');
      }
      NS.engine.combat.startChapterRun({ chapterId: 'ch1_mist', difficulty: 1, formalEmbark: true });
    });

    on(_els.btnRetreat, 'click', function () {
      unlockAudioOnGesture();
      NS.engine.combat.retreatRun();
    });

    on(_els.btnReady, 'click', function () {
      unlockAudioOnGesture();
      NS.engine.combat.confirmNonCombatReady();
    });

    on(_els.btnChapterSummaryNext, 'click', function () {
      unlockAudioOnGesture();
      if (NS.engine.combat && NS.engine.combat.confirmChapterSummaryNext) {
        NS.engine.combat.confirmChapterSummaryNext();
      }
    });

    on(_els.btnRoomInteract, 'click', function () {
      unlockAudioOnGesture();
      NS.engine.combat.openRoomInteractModal();
    });

    on(_els.btnOpenRelics, 'click', function () {
      unlockAudioOnGesture();
      setBuildDrawerOpen(true);
    });

    on(_els.wavePill, 'click', function () {
      unlockAudioOnGesture();
      var run = NS.state && NS.state.run;
      if (!run || !run.active) return;
      if (run.routeMapOpen && run.routeMapMode === 'readonly') {
        NS.engine.combat.closeRouteMap();
      } else if (!run.routeMapOpen) {
        NS.engine.combat.openRouteMap('readonly');
      }
    });

    on(_els.btnRouteCloseX, 'click', function () {
      unlockAudioOnGesture();
      NS.engine.combat.closeRouteMap();
    });

    on(_els.btnRouteAction, 'click', function () {
      unlockAudioOnGesture();
      var run = NS.state && NS.state.run;
      if (!run || !run.active || !run.routeMapOpen) return;
      if (run.routeMapMode === 'readonly') {
        NS.engine.combat.closeRouteMap();
      } else {
        NS.engine.combat.commitSoloRouteNode(_routePreviewNodeId || run.routeSelectedNodeId);
      }
    });

    on(_els.btnBuild, 'click', function () {
      unlockAudioOnGesture();
      setBuildDrawerOpen(!_buildDrawerOpen);
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });

    on(_els.btnCloseBuild, 'click', function () { setBuildDrawerOpen(false); });
    on(_els.btnCustomize, 'click', function () {
      unlockAudioOnGesture();
      setCustomizeOpen(!_customizeOpen);
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });
    on(_els.btnMetaTalent, 'click', function () {
      unlockAudioOnGesture();
      openMetaModal('talent');
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });
    on(_els.btnMetaAch, 'click', function () {
      unlockAudioOnGesture();
      openMetaModal('ach_skin');
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });
    on(_els.btnMetaCoop, 'click', function () {
      unlockAudioOnGesture();
      openMetaModal('coop');
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });
    on(_els.btnMetaCloud, 'click', function () {
      unlockAudioOnGesture();
      openMetaModal('cloud');
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });
    on(_els.btnCloseCustomize, 'click', function () { setCustomizeOpen(false); });
    if (_els.tabCustWeapons) {
      on(_els.tabCustWeapons, 'click', function () {
        unlockAudioOnGesture();
        setCustomizeTab('weapons');
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    if (_els.tabCustStyle) {
      on(_els.tabCustStyle, 'click', function () {
        unlockAudioOnGesture();
        setCustomizeTab('style');
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    if (_els.btnDrawerAchSkins) {
      on(_els.btnDrawerAchSkins, 'click', function () {
        unlockAudioOnGesture();
        setCustomizeOpen(false);
        openMetaModal('ach_skin', 'skins');
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    on(_els.btnFullscreen, 'click', toggleFullscreen);
    on(_els.btnFpsToggle, 'click', function (e) {
      e.stopPropagation();
      unlockAudioOnGesture();
      setDisplayPopoverOpen(!isDisplayPopoverOpen());
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });
    if (_els.displayPopover) {
      on(_els.displayPopover, 'pointerdown', function (e) { e.stopPropagation(); });
      on(_els.displayPopover, 'click', function (e) { e.stopPropagation(); });
    }
    if (_els.btnGfxUltra) {
      on(_els.btnGfxUltra, 'click', function () {
        unlockAudioOnGesture();
        if (NS.engine.setGraphicsQuality) NS.engine.setGraphicsQuality('ultra');
        refreshFpsToggleUI();
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    if (_els.btnGfxHigh) {
      on(_els.btnGfxHigh, 'click', function () {
        unlockAudioOnGesture();
        if (NS.engine.setGraphicsQuality) NS.engine.setGraphicsQuality('high');
        refreshFpsToggleUI();
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    if (_els.btnGfxStd) {
      on(_els.btnGfxStd, 'click', function () {
        unlockAudioOnGesture();
        if (NS.engine.setGraphicsQuality) NS.engine.setGraphicsQuality('standard');
        refreshFpsToggleUI();
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    if (_els.btnFps60) {
      on(_els.btnFps60, 'click', function () {
        unlockAudioOnGesture();
        if (NS.engine.boot && NS.engine.boot.setTargetFps) NS.engine.boot.setTargetFps(60);
        refreshFpsToggleUI();
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    if (_els.btnFps30) {
      on(_els.btnFps30, 'click', function () {
        unlockAudioOnGesture();
        if (NS.engine.boot && NS.engine.boot.setTargetFps) NS.engine.boot.setTargetFps(30);
        refreshFpsToggleUI();
        if (NS.engine.audio) NS.engine.audio.playUiClick();
      });
    }
    on(_els.btnMute, 'click', function (e) {
      e.stopPropagation();
      unlockAudioOnGesture();
      setAudioPopoverOpen(!isAudioPopoverOpen());
      if (NS.engine.audio) NS.engine.audio.playUiClick();
    });
    if (_els.audioPopover) {
      on(_els.audioPopover, 'pointerdown', function (e) { e.stopPropagation(); });
      on(_els.audioPopover, 'click', function (e) { e.stopPropagation(); });
    }
    if (_els.btnAudioMuteToggle) {
      on(_els.btnAudioMuteToggle, 'click', function () {
        unlockAudioOnGesture();
        if (!NS.engine.audio) return;
        var cur = NS.engine.audio.getState();
        NS.engine.audio.setMuted(!cur.muted);
        refreshAudioPopoverUI();
      });
    }
    if (_els.bgmVolSlider) {
      on(_els.bgmVolSlider, 'input', function (e) {
        unlockAudioOnGesture();
        var pctVal = NS.utils.clamp(Math.round(Number(e.target.value) || 0), 0, 100);
        if (NS.engine.audio) {
          NS.engine.audio.setBgmVolume(pctVal / 100);
          if (pctVal > 0 && NS.engine.audio.getState().muted) {
            NS.engine.audio.setMuted(false);
          }
        }
        refreshAudioPopoverUI();
      });
    }
    if (_els.volSlider) {
      on(_els.volSlider, 'input', function (e) {
        unlockAudioOnGesture();
        var pctVal = NS.utils.clamp(Math.round(Number(e.target.value) || 0), 0, 100);
        if (NS.engine.audio) {
          NS.engine.audio.setSfxVolume(pctVal / 100);
          if (pctVal > 0 && NS.engine.audio.getState().muted) {
            NS.engine.audio.setMuted(false);
          }
        }
        refreshAudioPopoverUI();
      });
    }
    on(document, 'pointerdown', function (e) {
      var t = e.target;
      if (isDisplayPopoverOpen()) {
        var inDisp = (_els.displayPopover && _els.displayPopover.contains(t)) || (_els.btnFpsToggle && _els.btnFpsToggle.contains(t));
        if (!inDisp) setDisplayPopoverOpen(false);
      }
      if (isAudioPopoverOpen()) {
        var inAud = (_els.audioPopover && _els.audioPopover.contains(t)) || (_els.btnMute && _els.btnMute.contains(t));
        if (!inAud) setAudioPopoverOpen(false);
      }
    });
    on(window, 'keydown', function (e) {
      if (e.key === 'Escape') {
        if (isDisplayPopoverOpen()) setDisplayPopoverOpen(false);
        if (isAudioPopoverOpen()) setAudioPopoverOpen(false);
        if (isCustomizeOpen()) setCustomizeOpen(false);
      }
    });
    on(_els.stage1Hint, 'click', function () {
      _els.stage1Hint.classList.remove('is-visible');
      _hintTimer = 0;
    });

    // Desktop Canvas Left-Click
    on(_els.canvasWrap, 'pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      unlockAudioOnGesture();
      NS.state.input.activeDevice = 'keyboard';
      _mouseAimDown = true;
      _lastMouseClient.x = e.clientX;
      _lastMouseClient.y = e.clientY;
      updateMouseAimFromClient(e.clientX, e.clientY);
      NS.engine.combat.onAttackDown();
    });

    on(window, 'pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      _lastMouseClient.x = e.clientX;
      _lastMouseClient.y = e.clientY;
      if (_mouseAimDown) updateMouseAimFromClient(e.clientX, e.clientY);
    });

    on(window, 'pointerup', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !_mouseAimDown) return;
      _mouseAimDown = false;
      var dir = NS.state.input.attackHoldSec >= NS.config.CHARGE_HOLD_SEC
        ? updateMouseAimFromClient(e.clientX, e.clientY)
        : null;
      NS.engine.combat.onAttackRelease(dir);
    });

    // Desktop Keyboard mapping
    on(window, 'keydown', function (e) {
      unlockAudioOnGesture();
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
      _keysDown[e.code] = true;
      NS.state.input.activeDevice = 'keyboard';

      if (e.code === 'Space') {
        e.preventDefault();
        NS.engine.combat.onDodge();
      } else if (e.code === 'KeyQ' && !e.repeat) {
        var qAim = updateMouseAimFromClient(_lastMouseClient.x, _lastMouseClient.y);
        if (qAim && NS.state.input.pointerAimWorld) qAim.worldPos = NS.state.input.pointerAimWorld;
        NS.engine.combat.onSkill(1, qAim);
      } else if (e.code === 'KeyE' && !e.repeat) {
        NS.engine.combat.onSkill(2, updateMouseAimFromClient(_lastMouseClient.x, _lastMouseClient.y));
      } else if (e.code === 'KeyR' && !e.repeat) {
        NS.engine.combat.onPotion();
      } else if (e.code === 'KeyF' && !e.repeat) {
        if (NS.state.run && NS.state.run.activeInteractPrompt && NS.state.mode === 'noncombat') {
          NS.engine.combat.openRoomInteractModal();
        } else {
          handleToggleAiMode();
        }
      } else if (e.code === 'Escape' && !e.repeat) {
        if (NS.state.run && NS.state.run.routeMapOpen && NS.state.run.routeMapMode === 'readonly') {
          NS.engine.combat.closeRouteMap();
        }
      } else if (e.code === 'Tab') {
        e.preventDefault();
        setBuildDrawerOpen(!_buildDrawerOpen);
      } else {
        updateKeyboardMoveVector();
      }
    });

    on(window, 'keyup', function (e) {
      _keysDown[e.code] = false;
      updateKeyboardMoveVector();
    });

    on(window, 'blur', function () {
      resetAllCombatInputs({ clearKeys: true, reason: 'blur' });
    });

    on(document, 'visibilitychange', function () {
      resetAllCombatInputs({ clearKeys: true, reason: 'visibilitychange' });
    });
  }

  function acquireFloatingTextEl(kind, text) {
    var el = null;
    if (_floatPool.length > 0) {
      el = _floatPool.pop();
    } else {
      el = document.createElement('div');
      if (_els.floatingLayer) _els.floatingLayer.appendChild(el);
    }
    el.className = 'dc-float-txt is-' + (kind || 'dmg');
    el.textContent = String(text);
    el.style.opacity = '1';
    return el;
  }

  function releaseFloatingTextEl(el) {
    if (!el) return;
    if (_floatPool.length < _FLOAT_POOL_CAP) {
      el.className = 'dc-float-txt is-pooled-hidden';
      el.textContent = '';
      _floatPool.push(el);
    } else if (el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }

  function spawnFloatingText(worldPos, text, kind) {
    if (!_els.floatingLayer || !NS.engine.camera) return;
    if (kind === 'heal') _healFloatCount += 1;
    if (_floatingTexts.length >= _FLOAT_POOL_CAP) {
      var oldest = _floatingTexts.shift();
      if (oldest && oldest.el) releaseFloatingTextEl(oldest.el);
    }
    var el = acquireFloatingTextEl(kind, text);
    _floatingTexts.push({
      el: el,
      wx: worldPos.x,
      wy: worldPos.y || 2.0,
      wz: worldPos.z,
      age: 0,
      life: kind === 'poise' || kind === 'skill' ? 1.15 : (kind === 'heal' ? 0.92 : 0.78)
    });
  }

  function getHealTextCountForTest() {
    return _healFloatCount;
  }

  function resetHealTextCountForTest() {
    _healFloatCount = 0;
  }

  function updateCooldownBadge(btn, cdEl, cdSec) {
    if (!btn || !cdEl) return;
    if (cdSec > 0.05) {
      btn.classList.add('is-cd');
      cdEl.textContent = cdSec.toFixed(1);
    } else {
      btn.classList.remove('is-cd');
      cdEl.textContent = '';
    }
  }

  function syncHud(state, dt) {
    var stepDt = dt || (1 / 60);
    var p = state.player;
    if (!p) return;
    var w = NS.data.weapons[p.weaponId];

    // Bottom-Center Player Core Status Bar (HP + Shield + Lv + Weapon + Gold + Slim XP)
    if (_els.hpFill) _els.hpFill.style.width = ((p.hp / Math.max(1, p.maxHp)) * 100).toFixed(1) + '%';
    if (_els.shieldFill) _els.shieldFill.style.width = ((Math.min(p.shieldHp, p.maxHp) / Math.max(1, p.maxHp)) * 100).toFixed(1) + '%';
    if (_els.hpText) {
      _els.hpText.textContent = p.downed
        ? ('倒地流血 ' + p.bleedTimer.toFixed(1) + 's')
        : (p.hp + ' / ' + p.maxHp + (p.shieldHp > 0 ? ' (+' + p.shieldHp + ')' : ''));
    }
    if (_els.weaponTitle) _els.weaponTitle.textContent = w.name;
    if (_els.lvText) _els.lvText.textContent = 'Lv.' + (state.run.active ? state.run.sharedLevel : 1);
    if (_els.goldText) _els.goldText.textContent = p.gold + 'G';
    if (_els.xpFill) {
      var xpPct = state.run.active && state.run.nextLevelXp > 0
        ? NS.utils.clamp((state.run.sharedXp / state.run.nextLevelXp) * 100, 0, 100)
        : 0;
      _els.xpFill.style.width = xpPct.toFixed(1) + '%';
    }

    // Top-left Run Layer / Route Map Preview Capsule Button (Phase 5.2: Ch1/Ch2/Ch3 · layer/9)
    if (state.run.active && _els.waveText) {
      var curChNum = Math.max(1, Math.min(3, (state.run.chapterIndex || 0) + 1));
      var curLayer = state.run.currentLayer || 1;
      var totLayers = state.run.totalLayers || 9;
      _els.waveText.textContent = 'Ch' + curChNum + ' · ' + curLayer + '/' + totLayers;
    }

    // Phase 6.2: Live Co-op Ping / Transport HUD Capsule (hidden in solo, color-coded <70ms / 70-120ms / >120ms)
    if (_els.netPingPill) {
      var netApi = NS.engine.net;
      var coopLive = !!(netApi && netApi.isCoopActive && netApi.isCoopActive());
      if (!coopLive) {
        if (!_els.netPingPill.classList.contains('dc-hidden')) {
          _els.netPingPill.className = 'dc-ping-pill dc-hidden';
        }
      } else {
        var pm = netApi.getPingMetrics ? netApi.getPingMetrics() : { emaMs: 0, mode: 'WS', hasSample: false };
        var msVal = pm.hasSample ? Math.round(pm.emaMs) : -1;
        var modeTag = pm.mode || (pm.p2p ? 'P2P' : 'WS');
        var qCls = msVal < 0 ? 'is-good' : (msVal < 70 ? 'is-good' : (msVal <= 120 ? 'is-warn' : 'is-bad'));
        var pingLabel = (msVal >= 0 ? (msVal + 'ms') : '--ms') + ' · ' + modeTag;
        if (_els.netPingPill.textContent !== pingLabel) _els.netPingPill.textContent = pingLabel;
        var targetCls = 'dc-ping-pill ' + qCls;
        if (_els.netPingPill.className !== targetCls) _els.netPingPill.className = targetCls;
      }
    }
    if (state.run && state.run.active && state.run.routeMapOpen) {
      updateRouteMapFooterLive(state.run);
    }
    if (state.run && state.run.active && state.mode === 'event' && state.run.altarConsensusTimer > 0) {
      updateAltarVoteUI();
    }

    // Phase 3B.1 Anti-Misclick 0.8s Lock Countdown & Proximity Room Interaction CTA
    if (_draftLockRemainMs > 0) {
      _draftLockRemainMs = Math.max(0, _draftLockRemainMs - stepDt * 1000);
      if (_draftLockRemainMs <= 0) unlockDraftLock();
    }
    if (_levelupBannerTimer > 0) {
      _levelupBannerTimer = Math.max(0, _levelupBannerTimer - stepDt);
      if (_levelupBannerTimer <= 0 && _els.levelupBanner) {
        _els.levelupBanner.classList.remove('is-visible');
      }
    }
    if (_chTransTimer > 0) {
      _chTransTimer = Math.max(0, _chTransTimer - stepDt);
      if (state.run) state.run.chapterTransitionTimer = _chTransTimer;
      if (_els.chTransBanner) {
        if (_chTransTimer <= 0) {
          hideChapterTransitionBanner();
        } else if (_chTransTimer <= 0.28) {
          _els.chTransBanner.classList.add('is-fading');
        }
      }
    }
    if (_els.btnRoomInteract) {
      var ip = (state.run && state.run.active && state.mode === 'noncombat') ? state.run.activeInteractPrompt : null;
      if (ip) {
        _els.btnRoomInteract.textContent = ip.label || '互動 [F]';
        _els.btnRoomInteract.className = 'dc-interact-btn is-visible is-' + (ip.kind || 'shop');
      } else {
        _els.btnRoomInteract.className = 'dc-interact-btn';
      }
    }

    // Live Co-op Lobby Button Badge, Duo Comp Launch Lock & Status Banner
    var coopState = state.coop || {};
    var partnerForBanner = state.partner;
    var duoLiveLobby = !state.run.active && !!(coopState.connected && coopState.peerPresent);
    var duoCompOkHud = !!(p && partnerForBanner && NS.data.weapons.isValidDuoComp && NS.data.weapons.isValidDuoComp(p.weaponId, partnerForBanner.weaponId));
    if (_els.btnStartRun && !state.run.active) {
      var lockStart = duoLiveLobby && (!duoCompOkHud || coopState.role === 'guest');
      _els.btnStartRun.disabled = lockStart;
      _els.btnStartRun.title = (duoLiveLobby && !duoCompOkHud)
        ? '須為 1 近戰＋1 遠程才可出戰'
        : (duoLiveLobby && coopState.role === 'guest' ? '等待房主啟動雙人出戰' : '出發進入地城');
    }
    if (!state.run.active) {
      refreshLobbyStatusUI();
    }
    if (_els.coopStatusBanner) {
      // Phase 3B.3 Strict Slot Isolation + Phase 3B.4 Lobby Duo Comp Conflict / Swap Alert
      var bText = coopState.statusBanner || '';
      var bTone = coopState.statusTone || '';
      var showBanner = false;
      if (state.run.active && p.spectating) {
        bText = '你已進入觀戰模式（清房後下關殘血復活）';
        bTone = 'is-danger';
        showBanner = true;
      } else if (state.run.active && p.downed) {
        var myRevPct = Math.round(NS.utils.clamp((p.reviveProgress || 0) / Math.max(0.1, NS.config.REVIVE_HOLD_SEC), 0, 1) * 100);
        bText = myRevPct > 0
          ? ('隊友正在救援你… ' + myRevPct + '%')
          : ('你已倒下！等待隊友救援（剩餘 ' + Math.ceil(p.bleedTimer || 0) + 's）');
        bTone = 'is-danger';
        showBanner = true;
      } else if (state.run.active && partnerForBanner && partnerForBanner.downed && !partnerForBanner.spectating) {
        var pRevPct = Math.round(NS.utils.clamp((partnerForBanner.reviveProgress || 0) / Math.max(0.1, NS.config.REVIVE_HOLD_SEC), 0, 1) * 100);
        bText = pRevPct > 0
          ? ('正在施救隊友… ' + pRevPct + '%')
          : ('隊友倒地！靠近光圈施救（剩餘 ' + Math.ceil(partnerForBanner.bleedTimer || 0) + 's）');
        bTone = 'is-warn';
        showBanner = true;
      } else if (duoLiveLobby && !duoCompOkHud) {
        bText = '須為 1 近戰＋1 遠程才可出戰（請開啟「雙人連線」或切換武器）';
        bTone = 'is-warn';
        showBanner = true;
      } else if (duoLiveLobby && coopState.swapPendingIn) {
        bText = coopState.swapPendingIn.fromName + ' 申請互換定位（請開啟「雙人連線」回應）';
        bTone = 'is-ready';
        showBanner = true;
      } else if (bText && (state.run.active || coopState.reconnecting || coopState.awaitingFullSync || coopState.peerDisconnectedSec > 0 || coopState.peerAiTakeover)) {
        showBanner = true;
      }
      _els.coopStatusBanner.className = showBanner
        ? ('is-visible' + (bTone ? (' ' + bTone) : ''))
        : '';
      if (showBanner) _els.coopStatusBanner.textContent = bText;
    }

    // Dual Teammate HP Display: (1) Permanent Top-Left Partner Card + (2) 3D Overhead Mini Bar + (3) Off-Screen Edge Arrow
    var partner = state.partner;
    if (partner) {
      var pWep = NS.data.weapons[partner.weaponId];
      var pHpPct = (partner.hp / Math.max(1, partner.maxHp)) * 100;
      var pShPct = (Math.min(partner.shieldHp || 0, partner.maxHp) / Math.max(1, partner.maxHp)) * 100;
      var aiModeShort = (NS.engine.ai && NS.engine.ai.getMode && NS.engine.ai.getMode() === 'focus') ? '集火' : '自由';
      var isHumanCoopPeer = !!(coopState.connected && coopState.peerPresent && !coopState.peerAiTakeover);
      var isPartnerDown = !!(partner.downed || partner.spectating);

      if (_els.partnerMini) _els.partnerMini.classList.toggle('is-downed', isPartnerDown);
      if (_els.partnerHpFill) _els.partnerHpFill.style.width = pHpPct.toFixed(1) + '%';
      if (_els.partnerShieldFill) _els.partnerShieldFill.style.width = pShPct.toFixed(1) + '%';
      if (_els.partnerMiniText) {
        var ptRoleLabel = (pWep && pWep.role === 'ranged') ? '遠程' : '近戰';
        if (partner.spectating) {
          _els.partnerMiniText.textContent = (isHumanCoopPeer ? (coopState.peerHandle || '隊友') : 'AI') + ' 觀戰中';
        } else if (isHumanCoopPeer) {
          _els.partnerMiniText.textContent = (coopState.peerHandle || '隊友') + ' [' + ptRoleLabel + '] ' + (pWep ? pWep.name.slice(0, 2) : '');
        } else if (coopState.peerAiTakeover) {
          _els.partnerMiniText.textContent = (coopState.peerHandle || '隊友') + ' (AI)';
        } else {
          _els.partnerMiniText.textContent = 'AI [' + ptRoleLabel + '] ' + (pWep ? pWep.name.slice(0, 2) : '隊友');
        }
      }
      if (_els.partnerModeBadge) {
        if (partner.downed && partner.reviveProgress > 0.05) {
          var revPct = Math.round((partner.reviveProgress / NS.config.REVIVE_HOLD_SEC) * 100);
          _els.partnerModeBadge.textContent = '救援 ' + revPct + '%';
        } else if (partner.downed) {
          _els.partnerModeBadge.textContent = '倒地 ' + partner.bleedTimer.toFixed(0) + 's';
        } else if (coopState.peerAiTakeover) {
          _els.partnerModeBadge.textContent = 'AI接管';
        } else if (isHumanCoopPeer) {
          _els.partnerModeBadge.textContent = coopState.peerActivity || '連線中';
        } else {
          _els.partnerModeBadge.textContent = aiModeShort;
        }
      }
      if (_els.partnerHpText) {
        _els.partnerHpText.textContent = partner.spectating
          ? '下關復活'
          : (partner.downed
              ? ('流血 ' + partner.bleedTimer.toFixed(1) + 's')
              : (partner.hp + ' / ' + partner.maxHp + (partner.shieldHp > 0 ? ' (+' + partner.shieldHp + ')' : '')));
      }

      if (NS.engine.camera) {
        var ohProj = NS.engine.camera.worldToScreen({ x: partner.x, y: 2.38, z: partner.z });
        if (_els.partnerOverhead) {
          if (ohProj.visible && !partner.spectating) {
            _els.partnerOverhead.classList.add('is-visible');
            _els.partnerOverhead.classList.toggle('is-downed', !!partner.downed);
            _els.partnerOverhead.style.transform = 'translate(' + ohProj.x.toFixed(1) + 'px, ' + ohProj.y.toFixed(1) + 'px) translate(-50%, -100%)';
            if (_els.partnerOhHpFill) _els.partnerOhHpFill.style.width = pHpPct.toFixed(1) + '%';
            if (_els.partnerOhShieldFill) _els.partnerOhShieldFill.style.width = pShPct.toFixed(1) + '%';
            if (_els.partnerOhStatus) {
              var ohTag = isHumanCoopPeer ? (coopState.peerHandle || '無名旅人') : (coopState.peerAiTakeover ? 'AI接管' : 'AI');
              _els.partnerOhStatus.textContent = partner.downed
                ? (partner.reviveProgress > 0.05 ? ('救援 ' + Math.round((partner.reviveProgress / NS.config.REVIVE_HOLD_SEC) * 100) + '%') : ('倒地 ' + partner.bleedTimer.toFixed(0) + 's'))
                : (ohTag + ' ' + partner.hp);
            }
          } else {
            _els.partnerOverhead.classList.remove('is-visible');
          }
        }

        if (state.run.active && _els.partnerEdge) {
          var edge = NS.engine.camera.computeOffscreenIndicator({ x: partner.x, y: 1.15, z: partner.z }, 56);
          if (!edge.onScreen && !partner.spectating) {
            var vwEdge = state.renderer.width || window.innerWidth || 1280;
            var vhEdge = state.renderer.height || window.innerHeight || 720;
            var distM = Math.max(1, Math.round(NS.utils.dist2D(p.x, p.z, partner.x, partner.z)));
            _els.partnerEdge.classList.add('is-visible');
            _els.partnerEdge.classList.toggle('is-downed', !!partner.downed);
            if (_els.partnerEdgeText) {
              _els.partnerEdgeText.textContent = partner.downed
                ? ('✚ 隊友求救 ' + distM + 'm')
                : ('隊友 ' + distM + 'm');
            }
            // Clamp cleanly inside safe corridor + dynamically avoid top #boss-hud (including #boss-interrupt-wrap) with 10px margin!
            var indHalfW = Math.max(60, (_els.partnerEdge.offsetWidth || 120) * 0.5);
            var indHalfH = Math.max(18, (_els.partnerEdge.offsetHeight || 34) * 0.5);
            var safeX = NS.utils.clamp(edge.x, Math.max(78, indHalfW + 8), Math.max(78, vwEdge - Math.max(78, indHalfW + 8)));
            var safeY = NS.utils.clamp(edge.y, 64, Math.max(64, vhEdge - 78));
            var hasBossActive = !!(document.body && document.body.classList.contains('has-boss-hud'));
            if (!hasBossActive && state.enemies && state.enemies.length) {
              for (var bchk = 0; bchk < state.enemies.length; bchk++) {
                if (state.enemies[bchk] && state.enemies[bchk].isBoss && state.enemies[bchk].hp > 0) { hasBossActive = true; break; }
              }
            }
            if (hasBossActive) {
              var bRect = (_els.bossHud && _els.bossHud.getBoundingClientRect) ? _els.bossHud.getBoundingClientRect() : null;
              var exLeft, exRight, exTop, exBottom;
              if (bRect && bRect.width > 0 && bRect.height > 0) {
                exLeft = bRect.left - 10;
                exRight = bRect.right + 10;
                exTop = bRect.top - 10;
                exBottom = bRect.bottom + 10;
              } else {
                var estHalf = Math.min(240, vwEdge * 0.36);
                var hasInt = !!(document.body && document.body.classList.contains('has-boss-interrupt'));
                exLeft = vwEdge * 0.5 - estHalf - 10;
                exRight = vwEdge * 0.5 + estHalf + 10;
                exTop = 44;
                exBottom = (hasInt ? 160 : 134) + 10;
              }
              var overlapsBoss = (safeX + indHalfW > exLeft) && (safeX - indHalfW < exRight) && (safeY - indHalfH < exBottom) && (safeY + indHalfH > exTop);
              if (overlapsBoss) {
                // Slide cleanly beneath #boss-hud (+10px gap) or into left/right safe flank if vertical space is tight
                var pushedY = exBottom + indHalfH;
                if (pushedY <= vhEdge - 84) {
                  safeY = pushedY;
                } else if (safeX < vwEdge * 0.5 && exLeft - indHalfW >= 68) {
                  safeX = exLeft - indHalfW;
                } else if (exRight + indHalfW <= vwEdge - 68) {
                  safeX = exRight + indHalfW;
                } else {
                  safeY = Math.min(vhEdge - 78, pushedY);
                }
              }
            }
            _els.partnerEdge.style.transform = 'translate(' + safeX.toFixed(1) + 'px, ' + safeY.toFixed(1) + 'px) translate(-50%, -50%)';
            if (_els.partnerEdgeArrow) _els.partnerEdgeArrow.style.transform = 'rotate(' + edge.angleDeg.toFixed(1) + 'deg)';
            if (_els.partnerEdgeHp) {
              var barPct = partner.downed
                ? NS.utils.clamp(((partner.bleedTimer || 0) / Math.max(1, NS.config.DOWNED_BLEED_SEC)) * 100, 0, 100)
                : pHpPct;
              _els.partnerEdgeHp.style.width = barPct.toFixed(1) + '%';
            }
          } else {
            _els.partnerEdge.classList.remove('is-visible', 'is-downed');
          }
        } else if (_els.partnerEdge) {
          _els.partnerEdge.classList.remove('is-visible', 'is-downed');
        }
      }
    }

    // Skill labels & cooldown badges
    if (_els.skill1Label) _els.skill1Label.textContent = w.skill1.shortLabel;
    if (_els.skill2Label) _els.skill2Label.textContent = w.skill2.shortLabel;
    updateCooldownBadge(_els.btnSkill1, _els.skill1Cd, p.cdSkill1);
    updateCooldownBadge(_els.btnSkill2, _els.skill2Cd, p.cdSkill2);
    updateCooldownBadge(_els.btnDodge, _els.dodgeCd, p.cdDodge);

    if (_els.chargeBar) {
      var ratio = p.actionState === 'CHARGE' ? p.chargeRatio : 0;
      _els.chargeBar.style.opacity = ratio > 0 ? '1' : '0';
      _els.chargeBarFill.style.width = (ratio * 100).toFixed(1) + '%';
      _els.chargeBarFill.classList.toggle('is-full', ratio >= 0.92);
    }

    // Ranged magazine curved arc ring around Attack button + compact badge (hidden for Melee!)
    if (_els.ammoWrap || _els.ammoArc) {
      var hasMag = p.maxAmmo > 0;
      if (_els.ammoWrap) _els.ammoWrap.classList.toggle('is-visible', hasMag);
      if (_els.ammoArc) _els.ammoArc.classList.toggle('is-visible', hasMag);
      if (hasMag) {
        var isInf = p.overdriveTimer > 0 && w.skill2 && w.skill2.infiniteAmmo;
        var isRel = !!p.reloading && !isInf;
        if (_els.ammoWrap) _els.ammoWrap.classList.toggle('is-reloading', isRel);
        if (_els.ammoArc) _els.ammoArc.classList.toggle('is-reloading', isRel);
        var ammoPctVal = 100;
        if (isInf) {
          if (_els.ammoText) _els.ammoText.textContent = '無限 ' + p.overdriveTimer.toFixed(1) + 's';
          ammoPctVal = 100;
        } else if (isRel) {
          var relProg = p.reloadDuration > 0 ? (1 - p.reloadTimer / p.reloadDuration) : 1;
          if (_els.ammoText) _els.ammoText.textContent = '裝填 ' + p.reloadTimer.toFixed(1) + 's';
          ammoPctVal = NS.utils.clamp(relProg, 0, 1) * 100;
        } else {
          if (_els.ammoText) _els.ammoText.textContent = p.ammo + '/' + p.maxAmmo;
          ammoPctVal = (p.ammo / Math.max(1, p.maxAmmo)) * 100;
        }
        if (_els.ammoFill) _els.ammoFill.style.width = ammoPctVal.toFixed(1) + '%';
        if (_els.ammoArc) _els.ammoArc.style.setProperty('--ammo-pct', ammoPctVal.toFixed(1) + '%');
      }
    }

    if (_els.potionCount) _els.potionCount.textContent = String(p.potionCharges);
    if (_els.btnPotion) {
      var pct = p.potionCharges >= NS.config.POTION_MAX_CHARGES
        ? 100
        : (p.potionProgress / NS.config.POTION_CHARGE_THRESHOLD) * 100;
      _els.btnPotion.style.setProperty('--poe-pct', pct.toFixed(1) + '%');
      _els.btnPotion.classList.toggle('is-empty', p.potionCharges <= 0);
    }

    // Boss top bar vs Dummy / Elite world-projected bar
    var boss = null;
    var focusEnemy = null;
    for (var ei = 0; ei < state.enemies.length; ei++) {
      var en = state.enemies[ei];
      if (en.hp <= 0) continue;
      if (en.isBoss) boss = en;
      if (!focusEnemy || en.isElite || en.isDummy) focusEnemy = en;
    }

    if (_els.bossHud) {
      if (document.body) document.body.classList.toggle('has-boss-hud', !!boss);
      if (boss) {
        if (_els.stage1Hint) _els.stage1Hint.classList.remove('is-visible');
        var liveTotemCnt = 0;
        var hasFurnaceCore = false;
        var hasVoidCrystal = false;
        for (var lti = 0; lti < state.enemies.length; lti++) {
          if (state.enemies[lti].isTotem && state.enemies[lti].hp > 0) {
            liveTotemCnt += 1;
            if (state.enemies[lti].defId === 'furnace_core') hasFurnaceCore = true;
            if (state.enemies[lti].defId === 'void_crystal') hasVoidCrystal = true;
          }
        }
        _els.bossHud.classList.add('is-visible');
        var isVoidBoss = (boss.defId === 'void_weaver');
        var isTwoBarBoss = !!(boss.hasTwoBarPhase2 || boss.defId === 'molten_colossus' || isVoidBoss);
        var isBossP2 = !!(isTwoBarBoss && (boss.phase || 1) >= 2);
        var isBossTrans = !!(isTwoBarBoss && (boss.phaseTransitionTimer || 0) > 0);
        _els.bossHud.classList.toggle('is-phase2', isBossP2);
        _els.bossHud.classList.toggle('is-void-boss', isVoidBoss);
        _els.bossHud.classList.toggle('is-overheated', !!boss.hammerOverheated);
        if (_els.bossPhasePips) {
          _els.bossPhasePips.classList.toggle('is-visible', isTwoBarBoss);
          var pip1 = _els.bossPhasePips.querySelector('[data-pip="1"]');
          var pip2 = _els.bossPhasePips.querySelector('[data-pip="2"]');
          if (pip1) {
            pip1.classList.toggle('is-active', !isBossP2);
            pip1.classList.toggle('is-spent', isBossP2);
          }
          if (pip2) {
            pip2.classList.toggle('is-active', isBossP2);
            pip2.classList.toggle('is-p2', isBossP2);
          }
        }
        if (_els.bossPhaseTag) {
          _els.bossPhaseTag.classList.toggle('is-visible', isTwoBarBoss);
          _els.bossPhaseTag.classList.toggle('is-p2', isBossP2);
          _els.bossPhaseTag.textContent = isVoidBoss
            ? (isBossP2 ? '階段 II · 織命覺醒' : '階段 I · 星界法師')
            : (isBossP2 ? '階段 II · 熔核覺醒' : '階段 I · 鍛造巨像');
        }
        if (_els.bossOverheatBadge) {
          _els.bossOverheatBadge.classList.toggle('is-visible', !!boss.hammerOverheated);
          _els.bossOverheatBadge.textContent = isVoidBoss ? '✦ 虛空過載' : '🔥 熔核過熱';
        }
        var totemTag = liveTotemCnt > 0
          ? (hasVoidCrystal ? (' · ✦水晶×' + liveTotemCnt) : (hasFurnaceCore ? (' · 🔥爐芯×' + liveTotemCnt) : (' · 🌱圖騰×' + liveTotemCnt)))
          : '';
        _els.bossName.textContent = boss.name + totemTag;
        _els.bossHpVal.textContent = Math.round(boss.hp) + ' / ' + Math.round(boss.maxHp);
        _els.bossHpFill.style.width = ((boss.hp / Math.max(1, boss.maxHp)) * 100).toFixed(1) + '%';
        _els.bossPoiseFill.style.width = ((boss.poise / Math.max(1, boss.maxPoise)) * 100).toFixed(1) + '%';

        if (_els.bossArmorBadge) {
          var showArmor = !!(boss.poiseArmorActive || boss.stunTimer > 0) && !boss.hammerOverheated;
          _els.bossArmorBadge.classList.toggle('is-visible', showArmor);
          _els.bossArmorBadge.classList.toggle('is-broken', boss.stunTimer > 0);
          _els.bossArmorBadge.textContent = boss.stunTimer > 0
            ? '⚡ 破防易傷 +50%'
            : (liveTotemCnt > 0 ? (hasVoidCrystal ? '🛡 水晶過載' : (hasFurnaceCore ? '🛡 爐芯過載' : '🛡 圖騰減傷')) : '🛡 韌性護甲 -35%');
        }

        var isChann = !!(boss.aiState === 'CHANNELING' && boss.channelTimer > 0);
        if (document.body) document.body.classList.toggle('has-boss-interrupt', isChann);
        if (_els.bossInterruptWrap) {
          _els.bossInterruptWrap.classList.toggle('is-visible', isChann);
          if (isChann) {
            var intPct = NS.utils.clamp((boss.interruptPoise / Math.max(1, boss.interruptMaxPoise || 140)) * 100, 0, 100);
            if (_els.bossInterruptFill) _els.bossInterruptFill.style.width = intPct.toFixed(1) + '%';
            if (_els.bossInterruptTimer) _els.bossInterruptTimer.textContent = boss.channelTimer.toFixed(1) + 's';
          }
        }
        if (_els.bossOhInterrupt && NS.engine.camera) {
          if (isChann) {
            var bProj = NS.engine.camera.worldToScreen({ x: boss.x, y: 3.15, z: boss.z });
            if (bProj.visible && bProj.y > 195) {
              _els.bossOhInterrupt.classList.add('is-visible');
              _els.bossOhInterrupt.style.transform = 'translate(' + bProj.x.toFixed(1) + 'px, ' + bProj.y.toFixed(1) + 'px) translate(-50%, -100%)';
              var ohIntPct = NS.utils.clamp((boss.interruptPoise / Math.max(1, boss.interruptMaxPoise || 140)) * 100, 0, 100);
              if (_els.bossOhFill) _els.bossOhFill.style.width = ohIntPct.toFixed(1) + '%';
              if (_els.bossOhTimer) _els.bossOhTimer.textContent = boss.channelTimer.toFixed(1) + 's';
            } else {
              _els.bossOhInterrupt.classList.remove('is-visible');
            }
          } else {
            _els.bossOhInterrupt.classList.remove('is-visible');
          }
        }

        _els.bossStatus.textContent = isBossTrans
          ? (isVoidBoss ? '✦ 織命覺醒中（階段轉換無敵）' : '🔥 熔核覺醒中（階段轉換無敵）')
          : (isChann
              ? ('⚡ 集中削韌打斷！剩餘 ' + Math.round(boss.interruptPoise) + '/' + Math.round(boss.interruptMaxPoise || 140) + ' 韌性')
              : (boss.stunTimer > 0
                  ? ('破防易傷 ' + boss.stunTimer.toFixed(1) + 's (+50% 爆發)')
                  : (boss.shockVulnTimer > 0
                      ? ('雷電易傷 ' + boss.shockVulnTimer.toFixed(1) + 's')
                      : ((boss.hammerOverheated ? (isVoidBoss ? '✦ 虛空過載（三束光輪＋4s虛空侵蝕） · ' : '🔥 巨錘過熱（命中附帶4s熔核燃燒） · ') : (boss.poiseArmorActive ? '🛡 韌性護甲 ' : '韌性 ')) + Math.round(boss.poise) + '/' + boss.maxPoise))));
        _els.bossStatus.classList.toggle('is-stun', isBossTrans || isChann || boss.stunTimer > 0 || boss.shockVulnTimer > 0 || !!boss.hammerOverheated);
      } else {
        if (document.body) document.body.classList.remove('has-boss-interrupt');
        _els.bossHud.classList.remove('is-visible', 'is-phase2', 'is-overheated', 'is-void-boss');
        if (_els.bossPhasePips) _els.bossPhasePips.classList.remove('is-visible');
        if (_els.bossPhaseTag) _els.bossPhaseTag.classList.remove('is-visible');
        if (_els.bossOverheatBadge) _els.bossOverheatBadge.classList.remove('is-visible');
        if (_els.bossInterruptWrap) _els.bossInterruptWrap.classList.remove('is-visible');
        if (_els.bossOhInterrupt) _els.bossOhInterrupt.classList.remove('is-visible');
      }
    }

    if (_els.dummyHud && NS.engine.camera) {
      if (focusEnemy && !focusEnemy.isBoss) {
        var proj = NS.engine.camera.worldToScreen({ x: focusEnemy.x, y: focusEnemy.isElite ? 2.8 : 2.35, z: focusEnemy.z });
        if (proj.visible) {
          _els.dummyHud.classList.add('is-visible');
          _els.dummyHud.style.transform = 'translate(' + proj.x.toFixed(1) + 'px, ' + proj.y.toFixed(1) + 'px) translate(-50%, -100%)';
          _els.dummyName.textContent = focusEnemy.name;
          _els.dummyHpVal.textContent = focusEnemy.hp + '/' + focusEnemy.maxHp;
          _els.dummyHpFill.style.width = ((focusEnemy.hp / Math.max(1, focusEnemy.maxHp)) * 100).toFixed(1) + '%';
          if (focusEnemy.maxPoise > 0) {
            _els.dummyPoiseFill.style.width = ((focusEnemy.poise / focusEnemy.maxPoise) * 100).toFixed(1) + '%';
            _els.dummyStatus.textContent = focusEnemy.stunTimer > 0
              ? ('破防易傷 ' + focusEnemy.stunTimer.toFixed(1) + 's (+50%)')
              : (focusEnemy.shockVulnTimer > 0
                  ? ('雷電易傷 ' + focusEnemy.shockVulnTimer.toFixed(1) + 's')
                  : ((focusEnemy.poiseArmorActive ? '🛡 韌性護甲 -35% · ' : '韌性 ') + Math.round(focusEnemy.poise) + '/' + focusEnemy.maxPoise));
            _els.dummyStatus.classList.toggle('is-stun', focusEnemy.stunTimer > 0 || focusEnemy.shockVulnTimer > 0);
          } else {
            _els.dummyPoiseFill.style.width = '0%';
            _els.dummyStatus.textContent = focusEnemy.shockVulnTimer > 0
              ? ('雷電易傷 ' + focusEnemy.shockVulnTimer.toFixed(1) + 's')
              : '';
          }
        } else {
          _els.dummyHud.classList.remove('is-visible');
        }
      } else {
        _els.dummyHud.classList.remove('is-visible');
      }
    }

    // Floating texts (Phase 6.2: fixed-capacity 32-node DOM pool with translate3d zero-GC recycling)
    for (var i = _floatingTexts.length - 1; i >= 0; i--) {
      var ft = _floatingTexts[i];
      ft.age += stepDt;
      ft.wy += stepDt * 1.15;
      var sp = NS.engine.camera.worldToScreen({ x: ft.wx, y: ft.wy, z: ft.wz });
      ft.el.style.transform = 'translate3d(' + sp.x.toFixed(1) + 'px, ' + sp.y.toFixed(1) + 'px, 0) translate(-50%, -50%)';
      ft.el.style.opacity = String(Math.max(0, 1 - ft.age / ft.life));
      if (ft.age >= ft.life) {
        releaseFloatingTextEl(ft.el);
        _floatingTexts.splice(i, 1);
      }
    }

    if (_toastTimer > 0) {
      _toastTimer = Math.max(0, _toastTimer - stepDt);
      if (_toastTimer <= 0 && _els.toast) _els.toast.classList.remove('is-visible');
    }
    if (_els.stage1Hint && ((_els.noncombatBar && _els.noncombatBar.classList.contains('is-visible')) ||
        (_els.bossHud && _els.bossHud.classList.contains('is-visible')) ||
        (state.mode && state.mode !== 'dungeon' && state.mode !== 'lobby'))) {
      _els.stage1Hint.classList.remove('is-visible');
      _hintTimer = 0;
    }
    if (_hintTimer > 0) {
      _hintTimer = Math.max(0, _hintTimer - stepDt);
      if (_hintTimer <= 0 && _els.stage1Hint) _els.stage1Hint.classList.remove('is-visible');
    }
  }

  function isDisplayPopoverOpen() {
    return !!(_els.displayPopover && _els.displayPopover.classList.contains('is-open'));
  }

  function isAudioPopoverOpen() {
    return !!(_els.audioPopover && _els.audioPopover.classList.contains('is-open'));
  }

  function setDisplayPopoverOpen(open) {
    if (!_els.displayPopover) return;
    var next = !!open;
    if (next && isAudioPopoverOpen()) setAudioPopoverOpen(false);
    _els.displayPopover.classList.toggle('is-open', next);
    if (_els.btnFpsToggle) {
      _els.btnFpsToggle.classList.toggle('is-open', next);
      _els.btnFpsToggle.setAttribute('aria-expanded', next ? 'true' : 'false');
    }
    if (next) refreshFpsToggleUI();
  }

  function setAudioPopoverOpen(open) {
    if (!_els.audioPopover) return;
    var next = !!open;
    if (next && isDisplayPopoverOpen()) setDisplayPopoverOpen(false);
    _els.audioPopover.classList.toggle('is-open', next);
    if (_els.btnMute) {
      _els.btnMute.classList.toggle('is-open', next);
      _els.btnMute.setAttribute('aria-expanded', next ? 'true' : 'false');
    }
    if (next) refreshAudioPopoverUI();
  }

  function refreshAudioPopoverUI() {
    var st = (NS.engine.audio && NS.engine.audio.getState)
      ? NS.engine.audio.getState()
      : { muted: false, bgmVolume: 0.65, sfxVolume: 0.85, masterVolume: 0.85 };
    var bgmPct = Math.round(NS.utils.clamp(st.bgmVolume !== undefined ? st.bgmVolume : 0.65, 0, 1) * 100);
    var sfxPct = Math.round(NS.utils.clamp(st.sfxVolume !== undefined ? st.sfxVolume : (st.masterVolume || 0.85), 0, 1) * 100);
    if (_els.btnMute) {
      _els.btnMute.textContent = st.muted ? '靜音' : '音效';
      _els.btnMute.classList.toggle('is-accent', !!st.muted);
    }
    if (_els.btnAudioMuteToggle) {
      _els.btnAudioMuteToggle.textContent = st.muted ? '已靜音' : '音效：開啟';
      _els.btnAudioMuteToggle.classList.toggle('is-active', !st.muted);
    }
    if (_els.audioBgmPct) {
      _els.audioBgmPct.textContent = (st.muted ? 0 : bgmPct) + '%';
    }
    if (_els.bgmVolSlider) {
      _els.bgmVolSlider.value = String(bgmPct);
      _els.bgmVolSlider.style.setProperty('--vol-pct', (st.muted ? 0 : bgmPct) + '%');
    }
    if (_els.audioVolPct) {
      _els.audioVolPct.textContent = (st.muted ? 0 : sfxPct) + '%';
    }
    if (_els.volSlider) {
      _els.volSlider.value = String(sfxPct);
      _els.volSlider.style.setProperty('--vol-pct', (st.muted ? 0 : sfxPct) + '%');
    }
  }

  function refreshFpsToggleUI() {
    var fps = (NS.state.perf && NS.state.perf.targetFps) || 60;
    var quality = (NS.state.perf && NS.state.perf.graphicsQuality) || 'high';
    var isSaver = fps <= 30;
    var isUltra = quality === 'ultra';
    var isStd = quality === 'standard';
    var isHigh = !isUltra && !isStd;
    var qShort = isUltra ? '極' : (isStd ? '標' : '高');
    var qFull = isUltra ? '極致' : (isStd ? '標準' : '高畫質');
    if (_els.btnFpsToggle) {
      _els.btnFpsToggle.textContent = qShort + '·' + (isSaver ? '30' : '60');
      _els.btnFpsToggle.classList.toggle('is-accent', isSaver || isStd || isUltra);
      _els.btnFpsToggle.title = '畫質：' + qFull + ' · 幀率：' + (isSaver ? '30FPS' : '60FPS');
    }
    if (_els.btnGfxUltra) _els.btnGfxUltra.classList.toggle('is-active', isUltra);
    if (_els.btnGfxHigh) _els.btnGfxHigh.classList.toggle('is-active', isHigh);
    if (_els.btnGfxStd) _els.btnGfxStd.classList.toggle('is-active', isStd);
    if (_els.btnFps60) _els.btnFps60.classList.toggle('is-active', !isSaver);
    if (_els.btnFps30) _els.btnFps30.classList.toggle('is-active', isSaver);
  }

  function updateDebugPanel(info) {
    if (!NS.config.IS_LOCAL_DEV || !NS.state.debug.enabled || !_els.debugStats) return;
    var p = NS.state.player;
    var targetFps = (NS.state.perf && NS.state.perf.targetFps) || 60;
    var sceneName = (NS.state.run && NS.state.run.currentSceneName) || '契印營火營地';
    var obsCount = (NS.state.obstacles && NS.state.obstacles.length) || 0;
    var lines = [
      'FPS: ' + Math.round(info.fps) + '/' + targetFps + ' (' + info.frameMs.toFixed(1) + 'ms) | ' + sceneName,
      'DrawCalls: ' + info.drawCalls + ' | Tick: ' + NS.state.tick + ' | DPR: ' + ((NS.state.perf && NS.state.perf.pixelRatio) || 1).toFixed(2),
      'Pos: (' + (p ? p.x.toFixed(2) : '0') + ', ' + (p ? p.z.toFixed(2) : '0') + ') | Lv.' + NS.state.run.sharedLevel,
      'PRNG: ' + NS.state.prngStep + ' | Enemies: ' + NS.state.enemies.length + ' | Obs: ' + obsCount
    ];
    // Phase 3B.2 Local-Only Real-Time Co-op Network Monitor (strictly IS_LOCAL_DEV && DEBUG_MODE, hidden in production!)
    if (NS.engine.net && NS.engine.net.getDebugMonitorLine) {
      lines.push(NS.engine.net.getDebugMonitorLine());
    }
    _els.debugStats.textContent = lines.join('\n');
    if (_els.debugWeaponSelect && p && _els.debugWeaponSelect.value !== p.weaponId) {
      _els.debugWeaponSelect.value = p.weaponId;
    }
  }

  function showSmokeTestReport(report) {
    if (!_els.smokeOverlay || !_els.smokeBody) return;
    _els.smokeOverlay.classList.add('is-visible');
    _els.smokeStatus.textContent = report.passed ? 'PHASE 6.2 SMOKE TEST PASSED' : 'PHASE 6.2 SMOKE TEST FAILED';
    _els.smokeStatus.className = 'dc-smoke-badge ' + (report.passed ? 'is-pass' : 'is-fail');

    var wa = report.weaponWorldAlign || {};
    var nc = report.noClipCheck || {};
    var sa = report.sceneAudit || {};
    var fc = report.fpsToggleCheck || {};
    var oc = report.obstacleCoverCheck || {};
    var vc = report.vfxStatusCheck || {};
    var v211 = report.vfx211Check || {};
    var m3a = report.metaSaveCheck || {};
    var c3b = report.coopWeakNetCheck || {};
    var p3b1 = report.polish3b1Check || {};
    var s3b2 = report.sync3b2Check || {};
    var p3b3 = report.phase3b3Check || {};
    var c3b4 = report.comp3b4Check || {};
    var p3c = report.phase3cCheck || {};
    var p4a = report.phase4aCheck || {};
    var p4a1 = report.phase4a1Check || {};
    var p4a2 = report.phase4a2Check || {};
    var p4a3 = report.phase4a3Check || {};
    var p4a4 = report.phase4a4Check || {};
    var p4b = report.phase4bCheck || {};
    var p4b1 = report.phase4b1Check || {};
    var p4b2 = report.phase4b2Check || {};
    var p4b3 = report.phase4b3Check || {};
    var p4b4 = report.phase4b4Check || {};
    var p4b5 = report.phase4b5Check || {};
    var p4b6 = report.phase4b6Check || {};
    var p4c = report.phase4cCheck || {};
    var p5 = report.phase5Check || {};
    var p51 = report.phase51Check || {};
    var p52 = report.phase52Check || {};
    var p53 = report.phase53Check || {};
    var p54 = report.phase54Check || {};
    var p6 = report.phase6Check || {};
    var p61 = report.phase61Check || {};
    var p62 = report.phase62Check || {};
    var cr = report.crossRoomMemDelta || { geometries: 0, textures: 0 };
    var cr2 = (p4a && p4a.cross8RoomsCh2) || { geometries: 0, textures: 0 };
    var cr3 = (p4b && p4b.cross8RoomsCh3) || { geometries: 0, textures: 0 };
    var lines = [
      'Frames Simulated : ' + report.frames + ' (dt = 1/60s)',
      'Elapsed Real ms  : ' + report.elapsedMs.toFixed(2) + ' ms',
      'Errors Caught    : ' + report.errors.length,
      'NaN / Inf Check  : ' + (report.nanSafe ? 'PASS (0 NaN)' : 'FAIL'),
      '6-Angle Align    : ' + (report.alignmentOk ? ('PASS (maxErr=' + report.maxAngleErrDeg.toFixed(3) + '°)') : ('FAIL (maxErr=' + report.maxAngleErrDeg.toFixed(2) + '°)')),
      'Weapon WorldAxis : ' + (wa.passed ? 'PASS' : 'FAIL') +
        ' | LB(yaw=' + (wa.lbMaxYaw || 0).toFixed(2) + '°,pit=' + (wa.lbMaxPitch || 0).toFixed(2) + '°,hand=' + (wa.lbHandNockDist || 0).toFixed(2) + 'm)' +
        ' | CB(yaw=' + (wa.cbMaxYaw || 0).toFixed(2) + '°,pit=' + (wa.cbMaxPitch || 0).toFixed(2) + '°,dualOff=' + (wa.cbOffMaxYaw || 0).toFixed(2) + '°)' +
        ' | MB(yaw=' + (wa.mbMaxYaw || 0).toFixed(2) + '°,pit=' + (wa.mbMaxPitch || 0).toFixed(2) + '°,hand=' + (wa.mbHandNockDist || 0).toFixed(2) + 'm)' +
        ' | Melee=' + (wa.meleeSanityOk ? 'OK' : 'FAIL'),
      'No-Clip Clear    : ' + (nc.passed ? 'PASS' : 'FAIL') +
        ' | BowChestGap=' + ((nc.bowClearanceMinZ || 0) * 100).toFixed(1) + 'cm (clips=' + (nc.bowClipCount || 0) + ')' +
        ' | ShieldDot=' + (nc.shieldMinDot || 0).toFixed(2) + ' (overlaps=' + (nc.shieldOverlapCount || 0) + ')',
      '1. Shield Rework : ' + (report.shieldReworkOk ? 'PASS (LineRect 0-cone, Shock Cone, Cross Q-Slam, Hex E-Bastion)' : 'FAIL'),
      '2. Greatsword 3H : ' + (report.greatswordReworkOk ? 'PASS (Lava Line/Q + Rocks + Flame Spiral E Cast + Pillar)' : 'FAIL'),
      '3. Dualblade 5H  : ' + (report.dualbladeReworkOk ? 'PASS (L/R Alt + Shadow Smoke/3D X-Blade + Blood Cyclone/Arcs)' : 'FAIL'),
      '4. Longbow Rig   : ' + (report.longbowReworkOk ? 'PASS (Wind Cone Charge + Q Feathers + E Angled Starfall Arrows)' : 'FAIL'),
      '5. Crossbow Rig  : ' + (report.crossbowReworkOk ? 'PASS (Spark Toss/Gears + Turret Muzzle/Tracers + Dual Overdrive)' : 'FAIL'),
      '6. MagicBow 2.7b : ' + (report.magicBowReworkOk ? 'PASS (Energy Bounce Arc/Shards + 3D Funnel Vortex + Jagged Lightning)' : 'FAIL'),
      'VFX 3D & Status  : ' + (vc.passed ? 'PASS' : 'FAIL') +
        ' (6-Wep 3D VFX=' + (vc.weaponsCovered || 0) + '/6, Burn=' + (vc.burnOk ? 'OK' : 'FAIL') + ', Poison=' + (vc.poisonOk ? 'OK' : 'FAIL') + ', Shock=' + (vc.shockOk ? 'OK' : 'FAIL') + ', Stun=' + (vc.stunOk ? 'OK' : 'FAIL') + ')',
      'VFX 2.11 Quality : ' + (v211.passed ? 'PASS' : 'FAIL') +
        ' (softTex=' + (v211.softTexCount || 0) + '/7, additive=' + (v211.additiveCount || 0) + ', cbLasers=' + (v211.cbLaserCount || 0) + ', starfallDirY<=' + (v211.starfallMaxDirY || 0).toFixed(2) + ' [n=' + (v211.starfallArrowCount || 0) + '], dummyHit=0x' + (v211.dummyHitHex || 0).toString(16) + ')',
      'Meta & Save 3A   : ' + (m3a.passed ? 'PASS' : 'FAIL') +
        ' (trees=3/3, refund=' + (m3a.refundExactOk ? 'OK' : 'FAIL') + ', addAtk=' + (m3a.additiveTalentOk ? 'OK' : 'FAIL') + ', clamp=' + (m3a.antiTamperOk ? 'OK' : 'FAIL') + ', achSkin=' + (m3a.achSkinNoClipOk ? 'OK' : 'FAIL') + ', sha256=' + (m3a.sha256Ok ? 'OK' : 'FAIL') + ', backup=' + (m3a.backupRoundTripOk ? 'OK' : 'FAIL') + ')',
      'Co-op WeakNet 3B : ' + (c3b.passed ? 'PASS' : 'FAIL') +
        ' (ack100%=' + (c3b.ack100Ok ? 'OK' : 'FAIL') + ' retries=' + (c3b.ackRetries || 0) +
        ', hitRTT avg=' + (c3b.avgHitRttMs || 0).toFixed(1) + 'ms/max=' + (c3b.maxHitRttMs || 0).toFixed(1) + 'ms' +
        ', diff=0:' + (c3b.zeroDesyncOk ? 'OK' : 'FAIL') +
        ', 1.15xHP=' + (c3b.coopHp115Ok ? 'OK' : 'FAIL') +
        ', wait=' + (c3b.unlimitedWaitOk ? 'OK' : 'FAIL') +
        ', heal5s=' + (c3b.reconnect5sOk ? 'OK' : 'FAIL') +
        ', aiG15s=' + (c3b.guestTakeoverOk ? 'OK' : 'FAIL') +
        ', hostMig15s=' + (c3b.hostMigrateOk ? 'OK' : 'FAIL') + ')',
      'UX Polish 3B.1   : ' + (p3b1.passed ? 'PASS' : 'FAIL') +
        ' (nick=' + (p3b1.nickSafeOk ? 'OK' : 'FAIL') +
        ', prox3=' + (p3b1.proximityOk ? 'OK' : 'FAIL') +
        ', cardDiff=' + (p3b1.cardDiffOk ? 'OK' : 'FAIL') +
        ', lock800ms=' + (p3b1.lock800MsOk ? 'OK' : 'FAIL') +
        ', boss1.15x=' + (p3b1.coopBossExactOk ? ('OK [' + p3b1.coopBossHp + '/' + p3b1.soloBossHp + ']') : 'FAIL') +
        ', prodMockLock=' + (p3b1.prodMockLockOk ? 'OK' : 'FAIL') + ')',
      'RealSync 3B.2    : ' + (s3b2.passed ? 'PASS' : 'FAIL') +
        ' (dummySync=' + (s3b2.lobbyDummySyncOk ? ('OK [' + s3b2.dummyHostHp + '/' + s3b2.dummyGuestHp + ']') : 'FAIL') +
        ', move2P=' + (s3b2.dungeonMove2pOk ? ('OK [posErr=' + (s3b2.posErrM || 0).toFixed(2) + 'm,yawErr=' + (s3b2.yawErrRad || 0).toFixed(2) + ']') : 'FAIL') +
        ', hit2P=' + (s3b2.dungeonHit2pOk ? ('OK [dmg=' + (s3b2.mobDmgDealt || 0) + ',diff=0]') : 'FAIL') +
        ', staleDrop=' + (s3b2.staleDropOk ? 'OK' : 'FAIL') +
        ', reconReclaim=' + (s3b2.reconnectReclaimOk ? 'OK' : 'FAIL') + ')',
      'Phase 3B.3 Check : ' + (p3b3.passed ? 'PASS' : 'FAIL') +
        ' (reviveVis=' + (p3b3.reviveSyncOk ? 'OK' : 'FAIL') +
        ', distress=' + (p3b3.distressArrowOk ? 'OK' : 'FAIL') +
        ', shSweep=' + (p3b3.shieldSweepDeg || 0).toFixed(0) + '°' +
        ', db5Pose=' + (p3b3.dualbladeOk ? 'OK' : 'FAIL') +
        ', crispSync=' + (p3b3.crispSyncOk ? 'OK' : 'FAIL') + ')',
      'Duo Comp 3B.4    : ' + (c3b4.passed ? 'PASS' : 'FAIL') +
        ' (helpers=' + (c3b4.helpersOk ? 'OK' : 'FAIL') +
        ', solo6=' + (c3b4.soloCompOk ? 'OK' : 'FAIL') +
        ', soloDiff1=' + (c3b4.soloDiff1Ok ? 'OK' : 'FAIL') +
        ', lock=' + (c3b4.coopLockOk ? 'OK' : 'FAIL') +
        ', quickFix=' + (c3b4.quickFixOk ? 'OK' : 'FAIL') +
        ', swap=' + (c3b4.swapRoleOk ? 'OK' : 'FAIL') +
        ', coopDiff1=' + (c3b4.coopDiff1Ok ? 'OK' : 'FAIL') + ')',
      'Phase 3C Meta/Boss: ' + (p3c.passed ? 'PASS' : 'FAIL') +
        ' (v2Mig=' + (p3c.v2MigrateOk ? 'OK' : 'FAIL') +
        ', roleCur=' + (p3c.roleCurrencyOk ? 'OK' : 'FAIL') +
        ', clear45-55=' + (p3c.clearEconOk ? ('OK [' + (p3c.ch1ClearReward || 0) + ']') : 'FAIL') +
        ', vert3T=' + (p3c.vertical3TierOk ? 'OK' : 'FAIL') +
        ', lv4Act=' + (p3c.lv4DynamicActOk ? 'OK' : 'FAIL') +
        ', skins18=' + (p3c.skins18Ok ? 'OK' : 'FAIL') +
        ', unlockMin=' + (p3c.strictUnlockOk ? 'OK' : 'FAIL') +
        ', poise35/1.5=' + (p3c.poiseArmorOk ? 'OK' : 'FAIL') +
        ', bossInt=' + (p3c.bossInterruptOk ? 'OK' : 'FAIL') +
        ', totem=' + (p3c.bossTotemOk ? 'OK' : 'FAIL') + ')',
      'Phase 4A Ch2 Forge: ' + (p4a.passed ? 'PASS' : 'FAIL') +
        ' (unlock=' + (p4a.unlockEconOk ? ('OK [ch2=' + (p4a.ch2ClearReward || 0) + ']') : 'FAIL') +
        ', scenes=' + (p4a.ch2ScenesOk ? ('OK [' + (p4a.ch2ScenesVisited || 0) + ']') : 'FAIL') +
        ', ventPOnly=' + (p4a.lavaVentPlayerOnlyOk ? 'OK' : 'FAIL') +
        ', mobs4=' + (p4a.ch2MobsOk ? 'OK' : 'FAIL') +
        ', relics4=' + (p4a.ch2RelicsOk ? 'OK' : 'FAIL') +
        ', colossus=' + (p4a.colossusBossOk ? 'OK' : 'FAIL') +
        ', ch2Mem=(geo=' + cr2.geometries + ',tex=' + cr2.textures + '))',
      'Phase 4A.1 Art/FX: ' + (p4a1.passed ? 'PASS' : 'FAIL') +
        ' (floors=' + (p4a1.distinctFloorTexCount || 0) + '>=6' +
        ', campSpring=' + (p4a1.coldSpringOk ? 'OK' : 'FAIL') +
        ', ventGrate=' + (p4a1.ventGrateIdleNoRingOk ? 'OK' : 'FAIL') +
        ', mortarArc=' + (p4a1.mortarArcOk ? ('OK [' + (p4a1.mortarPeakY || 0).toFixed(1) + 'm]') : 'FAIL') +
        ', flail7=' + (p4a1.overseerFlailOk ? 'OK' : 'FAIL') +
        ', asymBoss=' + (p4a1.asymmetricBossOk ? 'OK' : 'FAIL') +
        ', downedBanner=' + (p4a1.downedBannerSingleOk ? '1/1(0-ovlp)' : ('FAIL(' + (p4a1.downedTextCount || 0) + ')')) + ')',
      'Phase 4A.2 MetalDC: ' + (p4a2.passed ? 'PASS' : 'FAIL') +
        ' (pmrem=' + (p4a2.pmremEnvOk ? 'OK' : 'FAIL') +
        ', maxDC=' + (p4a2.maxCh2DrawCalls || 0) + '<=220' +
        ', traps6=' + (p4a2.traps6Ok ? 'OK' : 'FAIL') +
        ', cores2=' + (p4a2.dualCoresOk ? 'OK' : 'FAIL') +
        ', ovP2=' + (p4a2.overseerP2Ok ? 'OK' : 'FAIL') +
        ', bossT=' + (p4a2.bossWeaponsOk ? 'OK' : 'FAIL') +
        ', antiJit=' + (p4a2.mortarAntiJitterOk ? ('OK [sw=' + (p4a2.mortarSwitchCount || 0) + ',flip=' + (p4a2.mortarYawFlips || 0) + ']') : 'FAIL') + ')',
      'Phase 4A.3 ShadowP2: ' + (p4a3.passed ? 'PASS' : 'FAIL') +
        ' (ch2Shad=' + (p4a3.ch2ShadowOk ? 'OK' : 'FAIL') +
        ', combatDC=' + (p4a3.maxNormalCombatDC || 0) + '/' + (p4a3.bossCombatDC || 0) +
        ', chains=' + (p4a3.chainsAndFlailOk ? 'OK' : 'FAIL') +
        ', ham90=' + (p4a3.hammer90Ok ? ('OK [maxErr=' + (p4a3.maxHammerErrDeg || 0).toFixed(1) + '°]') : 'FAIL') +
        ', beam4L=' + (p4a3.beam4LayerOk ? 'OK' : 'FAIL') +
        ', boss2Bar=' + (p4a3.boss2BarOk ? ('OK [' + (p4a3.soloP1Hp || 0) + '->' + (p4a3.soloP2Hp || 0) + ']') : 'FAIL') +
        ', coreBurn=' + (p4a3.coreOverheatBurnOk ? 'OK' : 'FAIL') + ')',
      'Phase 4A.4 GateAxe: ' + (p4a4.passed ? 'PASS' : 'FAIL') +
        ' (portcullis=' + (p4a4.ch2PortcullisOk ? ('OK [lift=' + (p4a4.portcullisOpenLift || 0).toFixed(2) + ']') : 'FAIL') +
        ', axe=' + (p4a4.bulwarkAxeOk ? ('OK [err=' + (p4a4.axeAngleErrDeg || 0).toFixed(1) + '°,off=' + (p4a4.axeGripOffset || 0).toFixed(2) + 'm]') : 'FAIL') +
        ', ch1LobShad=' + (p4a4.ch1LobbyShadowOk ? 'OK' : 'FAIL') +
        ', dcLob/Ch1=' + (p4a4.lobbyDC || 0) + '/' + (p4a4.maxCh1CombatDC || 0) + '<=220)',
      'Phase 4B Ch3 Void : ' + (p4b.passed ? 'PASS' : 'FAIL') +
        ' (glory=' + (p4b.unlockAndGloryOk ? ('OK [ch3=' + (p4b.ch3ClearReward || 0) + ']') : 'FAIL') +
        ', scenes=' + (p4b.ch3ScenesOk ? ('OK [flr=' + (p4b.distinctFloorTexCount || 0) + ',DC=' + (p4b.maxCh3NormalDC || 0) + '<=220]') : ('FAIL [flr=' + (p4b.distinctFloorTexCount || 0) + ',DC=' + (p4b.maxCh3NormalDC || 0) + ']')) +
        ', gate=' + (p4b.stargateOk ? 'OK' : 'FAIL') +
        ', trapsPOnly=' + (p4b.ch3TrapsPlayerOnlyOk ? 'OK' : 'FAIL') +
        ', mobs=' + (p4b.ch3MobsOk ? ('OK [halb=' + (p4b.halberdAngleErrDeg || 0).toFixed(1) + '°,flip=' + (p4b.arcanistYawFlips || 0) + ']') : 'FAIL') +
        ', rel4=' + (p4b.ch3RelicsOk ? 'OK' : 'FAIL') +
        ', weaver=' + (p4b.weaverBossOk ? ('OK [' + (p4b.soloP1Hp || 0) + '->' + (p4b.soloP2Hp || 0) + ',coop=' + (p4b.coopP1Hp || 0) + '->' + (p4b.coopP2Hp || 0) + ',scy=' + (p4b.scytheAngleErrDeg || 0).toFixed(1) + '°,DC=' + (p4b.bossP2DC || 0) + '<=260]') : ('FAIL [DC=' + (p4b.bossP2DC || 0) + ']')) + ')',
      'Phase 4B.1 Overhl : ' + (p4b1.passed ? 'PASS' : 'FAIL') +
        ' (octGrates=' + (p4b1.octGrateCount !== undefined ? p4b1.octGrateCount : 99) +
        ', traps6=' + (p4b1.traps6Ok ? 'OK' : 'FAIL') +
        ', mobs4=' + (p4b1.mobs4Ok ? ('OK [lance=' + (p4b1.lanceAngleErrDeg || 0).toFixed(1) + '°,sickle=' + (p4b1.sickleAngleErrDeg || 0).toFixed(1) + '°,wings=' + (p4b1.arbiterWingsCount || 0) + ']') : 'FAIL') +
        ', shipCamp=' + (p4b1.shipAndSanctumOk ? 'OK' : 'FAIL') +
        ', bhCalmQ=' + (p4b1.gravityVfxOk ? 'OK' : 'FAIL') +
        ', arrowSafe=' + (p4b1.arrowAvoidBossOk ? 'OK [0-ovlp]' : 'FAIL') + ')',
      'Phase 4B.2 Polish : ' + (p4b2.passed ? 'PASS' : 'FAIL') +
        ' (diagIsles=' + (p4b2.diagIslandsOk ? '3-ZigZag' : 'FAIL') +
        ', turrets=' + (p4b2.turretsRotateOk ? ('OK [dYaw=' + (p4b2.minTurretDelta || 0).toFixed(2) + ']') : 'FAIL') +
        ', outerCut=' + (p4b2.outerTetherDodgeOk ? ('OK [r>=' + (p4b2.obeliskMinR || 0).toFixed(1) + 'm,len=' + (p4b2.maxTetherLen || 0).toFixed(1) + 'm,iFrame=0dmg]') : 'FAIL') +
        ', arbP2=' + (p4b2.arbiterP2AnimOk ? ('OK [bld=' + (p4b2.bladeErrDeg || 0).toFixed(1) + '°,xDel=' + (p4b2.maxArmCrossDelta || 0).toFixed(2) + ',wing=' + (p4b2.maxWingSpread || 0).toFixed(2) + 'x]') : 'FAIL') +
        ', ch3R1DC=' + (p4b2.ch3Room1CombatDC || 0) + '<=220)',
      'Phase 4B.3 Audit  : ' + (p4b3.passed ? 'PASS' : 'FAIL') +
        ' (obs1to1=' + (p4b3.allChaptersObsOk ? ('OK [' + (p4b3.totalObsTested || 0) + ' obs,maxPen=' + (p4b3.maxPenetration || 0).toFixed(3) + 'm]') : ('FAIL [maxPen=' + (p4b3.maxPenetration || 0).toFixed(3) + 'm,fail=' + (p4b3.failedObsId || '?') + ']')) +
        ', dynCore=' + (p4b3.dynamicBossCoreOk ? 'OK' : 'FAIL') +
        ', steam180=' + (p4b3.ch2SteamAlignOk ? ('OK [dot=' + (p4b3.steamDirDot || 0).toFixed(3) + ',err=' + (p4b3.steamCenterErr || 0).toFixed(3) + 'm]') : 'FAIL') +
        ', islTop=' + (p4b3.ch3IslandTrapTopOk ? ('OK [y=' + (p4b3.ch3FissureY || 0).toFixed(3) + '>' + (p4b3.ch3IslandTopY || 0).toFixed(3) + ']') : 'FAIL') +
        ', clearStop=' + (p4b3.trapClearStopOk ? 'OK [0dmg/3ch]' : 'FAIL') +
        ', mirrorB=' + (p4b3.ch3MirrorStyleBOk ? 'OK' : 'FAIL') +
        ', hud0Ovlp=' + (p4b3.noncombatHudNoOverlapOk ? 'OK' : 'FAIL') +
        ', dc24/25=' + (p4b3.ch24CombatDC || 0) + '/' + (p4b3.ch25CombatDC || 0) + '<=230)',
      'Phase 4B.4 Final  : ' + (p4b4.passed ? 'PASS' : 'FAIL') +
        ' (fwCore=' + (p4b4.ch25FirewallCoreOk ? 'OK' : 'FAIL') +
        ', dc25=' + (p4b4.ch25PeakDC || 0) + '<=240' +
        ', beamOrb=' + (p4b4.ch34BeamOrbitOk ? ('OK [y>=' + (p4b4.minPlanetY || 0).toFixed(1) + 'm,r>=' + (p4b4.minPlanetR || 0).toFixed(1) + 'm]') : 'FAIL') +
        ', mobs4=' + (p4b4.ch3MobsHalberdCoverOk ? ('OK [p1Halb=' + (p4b4.arbiterP1HalberdErrDeg || 0).toFixed(1) + '°]') : 'FAIL') +
        ', dc33=' + (p4b4.ch33PeakDC || 0) + '<=220' +
        ', rings9=' + (p4b4.allRingsTopOk ? 'OK' : 'FAIL') +
        ', ch1Shop=' + (p4b4.ch1ShopUpgradeOk ? 'OK' : 'FAIL') +
        ', prox=' + (p4b4.allProximityOk ? ('OK [min=' + (p4b4.minProxVal || 0).toFixed(2) + ']') : 'FAIL') + ')',
      'Phase 4B.5 Rig    : ' + (p4b5.passed ? 'PASS' : 'FAIL') +
        ' (hero=' + (p4b5.heroSculptOk ? ('OK [cape=' + (p4b5.capeSwingIdle || 0).toFixed(2) + '->' + (p4b5.capeSwingMove || 0).toFixed(2) + '->' + (p4b5.capeSwingDodge || 0).toFixed(2) + ']') : 'FAIL') +
        ', ch1=' + (p4b5.ch1OverhaulOk ? ('OK [bow=' + (p4b5.vineBowErrDeg || 0).toFixed(1) + '°,draw=' + (p4b5.vineBowDrawPeak || 0).toFixed(2) + ',tiers=' + (p4b5.treantTiers || 0) + ']') : 'FAIL') +
        ', ch23=' + (p4b5.ch23PolishOk ? ('OK [tethR=' + (p4b5.tetherCoreR || 0).toFixed(3) + ',dash0=' + (p4b5.tetherDashSafe ? 'OK' : 'FAIL') + ']') : 'FAIL') +
        ', dcLob/1/2/3/B=' + (p4b5.lobbyDC || 0) + '/' + (p4b5.ch1CombatDC || 0) + '/' + (p4b5.ch2CombatDC || 0) + '/' + (p4b5.ch33CombatDC || 0) + '/' + (p4b5.ch1BossDC || 0) + ')',
      'Phase 4B.6 Polish : ' + (p4b6.passed ? 'PASS' : 'FAIL') +
        ' (hood=' + (p4b6.rangedHoodContrastOk ? ('OK [z=' + (p4b6.hoodBrimZ || 0).toFixed(3) + ']') : 'FAIL') +
        ', weaver=' + (p4b6.weaverRobePlasmaOk ? ('OK [panels=' + (p4b6.robePanelCount || 0) + ',coreR=' + (p4b6.laserCoreRadius || 0).toFixed(3) + ',DC=' + (p4b6.weaverP2DC || 0) + '<=260]') : 'FAIL') +
        ', gfx=' + (p4b6.mobileGfxSharpOk ? ('OK [aniso=' + (p4b6.highAnisotropy || 0) + ',dprCap=' + (p4b6.mobileDprCap || 0) + ',leak=' + (p4b6.qualityToggleGeoDelta || 0) + '/' + (p4b6.qualityToggleTexDelta || 0) + ']') : 'FAIL') +
        ', menu=' + (p4b6.displayPopoverOk ? ('OK [' + (p4b6.labelHigh60 || '') + '->' + (p4b6.labelStd30 || '') + ']') : 'FAIL') + ')',
      'Phase 4C LobbyUI  : ' + (p4c.passed ? 'PASS' : 'FAIL') +
        ' (collapsed=' + (p4c.collapsedAndBannerOk ? ('OK [CTA=' + (p4c.bannerW || 0) + 'x' + (p4c.bannerH || 0) + 'px]') : 'FAIL') +
        ', drawer2Tab=' + (p4c.drawerTwoTabsOk ? 'OK [0-ovlp]' : 'FAIL') +
        ', audioPop=' + (p4c.audioPopoverOk ? 'OK [mutex+LS]' : 'FAIL') +
        ', dots=' + (p4c.statusDotsOk ? 'OK' : 'FAIL') + ')',
      'Phase 5 RouteMap  : ' + (p5.passed ? 'PASS' : 'FAIL') +
        ' (dag120=' + (p5.dag120SeedsOk ? ('OK [120/120,combat=' + (p5.minCombatSeen || 0) + '-' + (p5.maxCombatSeen || 0) + ']') : ('FAIL [' + (p5.dagFailReason || '?') + ']')) +
        ', portal=' + (p5.portalFlowOk ? 'OK' : 'FAIL') +
        ', elite=' + (p5.eliteRelicDraftOk ? 'OK' : 'FAIL') +
        ', ro=' + (p5.readonlyPreviewOk ? 'OK' : 'FAIL') +
        ', coopVote=' + (p5.coopConsensusOk ? 'OK' : 'FAIL') + ')',
      'Phase 5.1 AimSave : ' + (p51.passed ? 'PASS' : 'FAIL') +
        ' (auto18px=' + (p51.mobileAutoTrackOk ? 'OK' : 'FAIL') +
        ', manualMag=' + (p51.manualSnapMagOk ? 'OK' : 'FAIL') +
        ', dodgeCan=' + (p51.dodgeCancelOk ? 'OK' : 'FAIL') +
        ', epoch1=' + (p51.saveEpochResetOk ? 'OK' : 'FAIL') +
        ', lossless=' + (p51.losslessMigOk ? 'OK' : 'FAIL') +
        ', cloudGuard=' + (p51.cloudGuardMergeOk ? 'OK' : 'FAIL') + ')',
      'Phase 5.2 Cont3Ch : ' + (p52.passed ? 'PASS' : 'FAIL') +
        ' (optB=' + (p52.embarkOptBOk ? 'OK' : 'FAIL') +
        ', ch123=' + (p52.continuous3ChOk ? 'OK' : 'FAIL') +
        ', leak=' + (p52.crossChapterLeakOk ? ('0/0') : 'FAIL') +
        ', curve=' + (p52.escalatedCurveOk ? 'OK' : 'FAIL') +
        ', cap=' + (p52.cardMaxStacksOk ? 'OK' : 'FAIL') +
        ', shop=' + (p52.shopTierPriceOk ? 'OK' : 'FAIL') +
        ', econ=' + (p52.cumulativeEconOk ? 'OK' : 'FAIL') +
        ', noWipe=' + (p52.saveNoWipeOk ? 'OK' : 'FAIL') + ')',
      'Phase 5.3 SyncGfx : ' + (p53.passed ? 'PASS' : 'FAIL') +
        ' (legacyCld=' + (p53.legacyCloudImmuneOk ? 'OK' : 'FAIL') +
        ', zeroLock=' + (p53.zeroLocalGuardOk ? 'OK' : 'FAIL') +
        ', autoUp=' + (p53.autoUploadNoDupeOk ? 'OK' : 'FAIL') +
        ', multiAcct=' + (p53.multiAccountIsoOk ? 'OK' : 'FAIL') +
        ', ultra3=' + (p53.ultra3TierOk ? 'OK' : 'FAIL') +
        ', tightShd=' + (p53.tightShadowOk ? 'OK' : 'FAIL') +
        ', pbr1024=' + (p53.pbr1024Ok ? 'OK' : 'FAIL') +
        ', qLeak=' + (p53.qualityCycleLeakOk ? '0/0' : 'FAIL') + ')',
      'Phase 5.4 RealCh  : ' + (p54.passed ? 'PASS' : 'FAIL') +
        ' (embark=' + (p54.lobbyEmbarkOk ? 'OK' : 'FAIL') +
        ', ch1Sum=' + (p54.ch1RealKillSummaryOk ? 'OK' : 'FAIL') +
        ', ch2Arr=' + (p54.ch2RealAdvanceOk ? 'OK' : 'FAIL') +
        ', ch2Sum=' + (p54.ch2RealKillSummaryOk ? 'OK' : 'FAIL') +
        ', ch3Arr=' + (p54.ch3RealAdvanceOk ? 'OK' : 'FAIL') +
        ', ch3Final=' + (p54.ch3RealKillFinalOk ? 'OK' : 'FAIL') +
        ', guard=' + (p54.hardGuardBlockedOk ? 'OK' : 'FAIL') +
        ', leak=' + (p54.fullRunLeakOk ? '0/0' : 'FAIL') + ')',
      'Phase 6 AudioBGM  : ' + (p6.passed ? 'PASS' : 'FAIL') +
        ' (mp3=' + (p6.decodedCount || 0) + '/9' +
        ', carry=' + (p6.sameChapterCarryoverOk ? 'OK' : 'FAIL') +
        ', lpf=' + (p6.softenLowpassOk ? 'OK' : 'FAIL') +
        ', switch=' + (p6.trackSwitchOk ? 'OK' : 'FAIL') +
        ', dual=' + (p6.dualSlidersMigOk ? 'OK' : 'FAIL') + ')',
      'Phase 6.1 NetAltar: ' + (p61.passed ? 'PASS' : 'FAIL') +
        ' (noRub=' + (p61.noRubberbandOk ? 'OK' : 'FAIL') +
        ', ghost0=' + (p61.noGhostMeshOk ? 'OK [mesh=0]' : 'FAIL') +
        ', ramRate=' + (p61.mobileRamRateGraceOk ? ('OK [cap=' + (p61.mobileCacheCap || 0) + ',tx=' + (p61.burstSentCount || 0) + '<=15,grc=' + (p61.graceSec || 0) + 's]') : 'FAIL') +
        ', altarIndep=' + (p61.altarLockShopCampIndepOk ? 'OK' : 'FAIL') +
        ', iosAtk=' + (p61.iosAttackAntiLockOk ? 'OK' : 'FAIL') + ')',
      'Phase 6.2 NetTalent: ' + (p62.passed ? 'PASS' : 'FAIL') +
        ' (p2p=' + (p62.webrtcPingHudOk ? ('OK [rtt=' + (p62.webrtcLoopbackRttMs || 0).toFixed(1) + 'ms]') : 'FAIL') +
        ', tgInterp=' + (p62.telegraphInterpOk ? 'OK' : 'FAIL') +
        ', talents=' + (p62.talentsPassedCount || 0) + '/' + (p62.talentsTotalCount || 33) +
        ', peer2p=' + (p62.peerMetaSyncOk ? 'OK' : 'FAIL') +
        ', dbVamp=' + (p62.dualBladesLifestealOk ? ('OK [+' + (p62.soloVampGain || 0) + 'hp,coop=' + (p62.coopVampDiff || 0) + ']') : 'FAIL') + ')',
      'Additive & Curve : ' + (report.additiveAndScalingOk ? 'PASS (Additive pool, Ch1-Ch3 continuous, Lv.5-6 XP)' : 'FAIL'),
      '10-Mob & Promo   : ' + (report.swarmSeparationOk && report.lv4PromoOrderOk ? 'PASS' : 'FAIL'),
      'Boss & Summary   : ' + (report.bossDefeated && report.summaryReturned ? ('PASS (PoiseBreaks=' + report.poiseBreaks + ')') : 'FAIL'),
      '7+1 Scenes Audit : ' + (sa.passed ? 'PASS' : 'FAIL') +
        ' (' + (sa.scenesChecked || 0) + '/8 scenes, maxPL=' + (sa.maxPointLights || 0) + '<=3, minInst=' + (sa.minInstancedMeshes || 0) + ', min3PBR=' + (sa.minTriPbrMats || 0) + ', AmbushRed=' + (sa.ambushCrimsonOk ? 'OK' : 'FAIL') + ')',
      'Obstacle & Cover : ' + (oc.passed ? 'PASS' : 'FAIL') +
        ' (overlaps=' + (oc.overlapCount || 0) + ', slide=' + (oc.slideMoved || 0).toFixed(2) + 'm, tallBlkP=' + (oc.tallBlocksPlayer ? 'OK' : 'FAIL') + ', tallBlkE=' + (oc.tallBlocksEnemy ? 'OK' : 'FAIL') + ', lowPass=' + (oc.lowAllowsArrow ? 'OK' : 'FAIL') + ', mobSteer=' + (oc.mobSteerMoved || 0).toFixed(2) + 'm, spawnClear=' + (oc.spawnClearOk ? 'OK' : 'FAIL') + ')',
      'FPS 30/60 Toggle : ' + (fc.passed ? 'PASS' : 'FAIL') +
        ' (30FPS: ' + (fc.sim30 || 0) + 'sim/' + (fc.rnd30 || 0) + 'rnd, 60FPS: ' + (fc.sim60 || 0) + 'sim/' + (fc.rnd60 || 0) + 'rnd, fixed 1/60s)',
      'Memory Delta     : total(geo=' + report.memDelta.geometries + ', tex=' + report.memDelta.textures + ') | cross8Rooms(geo=' + cr.geometries + ', tex=' + cr.textures + ') | cross8RoomsCh2(geo=' + cr2.geometries + ', tex=' + cr2.textures + ') | cross8RoomsCh3(geo=' + cr3.geometries + ', tex=' + cr3.textures + ')'
    ];
    if (report.errors.length > 0) {
      lines.push('--- Errors ---');
      for (var i = 0; i < report.errors.length; i++) lines.push(report.errors[i]);
    }
    _els.smokeBody.textContent = lines.join('\n');
  }

  function showLayoutAuditReport(report) {
    if (!_els.smokeOverlay || !_els.smokeBody) return;
    _els.smokeOverlay.classList.add('is-visible');
    _els.smokeStatus.textContent = report.passed
      ? ('MOBILE LAYOUT AUDIT PASSED (' + report.viewport + ')')
      : ('MOBILE LAYOUT AUDIT FAILED (' + report.viewport + ')');
    _els.smokeStatus.className = 'dc-smoke-badge ' + (report.passed ? 'is-pass' : 'is-fail');
    _els.smokeBody.textContent = report.lines.join('\n');
  }

  function registerPanelExtension(name, api) {
    if (name && api) _panelExtensions[name] = api;
  }

  function init() {
    _els = {
      canvasWrap: document.getElementById('canvas-wrap'),
      floatingLayer: document.getElementById('floating-layer'),
      toast: document.getElementById('dc-toast'),
      stage1Hint: document.getElementById('stage1-hint'),
      chTransBanner: document.getElementById('chapter-transition-banner'),
      chTransKicker: document.getElementById('ch-trans-kicker'),
      chTransTitle: document.getElementById('ch-trans-title'),
      chTransSub: document.getElementById('ch-trans-sub'),
      hpFill: document.getElementById('hud-hp-fill'),
      shieldFill: document.getElementById('hud-shield-fill'),
      hpText: document.getElementById('hud-hp-text'),
      xpFill: document.getElementById('hud-xp-fill'),
      weaponTitle: document.getElementById('hud-weapon-title'),
      lvText: document.getElementById('hud-lv-text'),
      goldText: document.getElementById('hud-gold-text'),
      wavePill: document.getElementById('hud-wave-pill'),
      waveIcon: document.getElementById('hud-wave-icon'),
      waveText: document.getElementById('hud-wave-text'),
      netPingPill: document.getElementById('net-ping-pill'),
      partnerMini: document.getElementById('partner-mini'),
      partnerMiniText: document.getElementById('partner-mini-text'),
      partnerModeBadge: document.getElementById('partner-mode-badge'),
      partnerHpFill: document.getElementById('partner-hp-fill'),
      partnerShieldFill: document.getElementById('partner-shield-fill'),
      partnerHpText: document.getElementById('partner-hp-text'),
      partnerOverhead: document.getElementById('partner-overhead-hud'),
      partnerOhStatus: document.getElementById('partner-oh-status'),
      partnerOhHpFill: document.getElementById('partner-oh-hp-fill'),
      partnerOhShieldFill: document.getElementById('partner-oh-shield-fill'),
      partnerEdge: document.getElementById('partner-edge'),
      partnerEdgeArrow: document.getElementById('partner-edge-arrow'),
      partnerEdgeHp: document.getElementById('partner-edge-hp'),
      partnerEdgeText: document.getElementById('partner-edge-text'),
      bossHud: document.getElementById('boss-hud'),
      bossPhasePips: document.getElementById('boss-phase-pips'),
      bossName: document.getElementById('boss-name'),
      bossPhaseTag: document.getElementById('boss-phase-tag'),
      bossOverheatBadge: document.getElementById('boss-overheat-badge'),
      bossArmorBadge: document.getElementById('boss-armor-badge'),
      bossHpVal: document.getElementById('boss-hp-val'),
      bossHpFill: document.getElementById('boss-hp-fill'),
      bossPoiseFill: document.getElementById('boss-poise-fill'),
      bossInterruptWrap: document.getElementById('boss-interrupt-wrap'),
      bossInterruptTimer: document.getElementById('boss-interrupt-timer'),
      bossInterruptFill: document.getElementById('boss-interrupt-fill'),
      bossOhInterrupt: document.getElementById('boss-overhead-interrupt'),
      bossOhTimer: document.getElementById('boss-oh-timer'),
      bossOhFill: document.getElementById('boss-oh-fill'),
      bossStatus: document.getElementById('boss-status'),
      noncombatBar: document.getElementById('noncombat-bar'),
      btnReady: document.getElementById('btn-ready'),
      btnOpenRelics: document.getElementById('btn-open-relics'),
      joyZone: document.getElementById('touch-left-zone'),
      joyBase: document.getElementById('joy-base'),
      joyDirArc: document.getElementById('joy-dir-arc'),
      joyKnob: document.getElementById('joy-knob'),
      btnAttack: document.getElementById('btn-attack'),
      chargeBar: document.getElementById('hud-charge-bar'),
      chargeBarFill: document.getElementById('hud-charge-fill'),
      ammoArc: document.getElementById('hud-ammo-arc'),
      ammoWrap: document.getElementById('hud-ammo-wrap'),
      ammoText: document.getElementById('hud-ammo-text'),
      ammoFill: document.getElementById('hud-ammo-fill'),
      btnDodge: document.getElementById('btn-dodge'),
      dodgeCd: document.getElementById('dodge-cd'),
      btnSkill1: document.getElementById('btn-skill1'),
      skill1Label: document.getElementById('skill1-label'),
      skill1Cd: document.getElementById('skill1-cd'),
      btnSkill2: document.getElementById('btn-skill2'),
      skill2Label: document.getElementById('skill2-label'),
      skill2Cd: document.getElementById('skill2-cd'),
      btnPotion: document.getElementById('btn-potion'),
      potionCount: document.getElementById('potion-count'),
      btnAiToggle: document.getElementById('btn-ai-toggle'),
      aiModeLabel: document.getElementById('ai-mode-label'),
      btnStartRun: document.getElementById('btn-start-run'),
      embarkIconSlot: document.getElementById('embark-icon-slot'),
      embarkTargetSub: document.getElementById('embark-target-sub'),
      btnRetreat: document.getElementById('btn-retreat'),
      btnCustomize: document.getElementById('btn-customize'),
      btnCloseCustomize: document.getElementById('btn-close-customize'),
      tabCustWeapons: document.getElementById('tab-cust-weapons'),
      tabCustStyle: document.getElementById('tab-cust-style'),
      paneCustWeapons: document.getElementById('pane-cust-weapons'),
      paneCustStyle: document.getElementById('pane-cust-style'),
      btnDrawerAchSkins: document.getElementById('btn-drawer-ach-skins'),
      btnFpsToggle: document.getElementById('btn-fps-toggle'),
      displayPopover: document.getElementById('display-popover'),
      audioPopover: document.getElementById('audio-popover'),
      btnAudioMuteToggle: document.getElementById('btn-audio-mute-toggle'),
      bgmVolSlider: document.getElementById('bgm-vol-slider'),
      audioBgmPct: document.getElementById('audio-bgm-pct'),
      audioVolPct: document.getElementById('audio-vol-pct'),
      btnGfxUltra: document.getElementById('btn-gfx-ultra'),
      btnGfxHigh: document.getElementById('btn-gfx-high'),
      btnGfxStd: document.getElementById('btn-gfx-std'),
      btnFps60: document.getElementById('btn-fps-60'),
      btnFps30: document.getElementById('btn-fps-30'),
      btnFullscreen: document.getElementById('btn-fullscreen'),
      btnMute: document.getElementById('btn-mute'),
      volSlider: document.getElementById('vol-slider'),
      btnBuild: document.getElementById('btn-build-stub'),
      btnCloseBuild: document.getElementById('btn-close-build'),
      buildDrawer: document.getElementById('build-drawer'),
      buildBody: document.getElementById('build-body'),
      customizeDrawer: document.getElementById('customize-drawer'),
      genderGroup: document.getElementById('gender-group'),
      hairGroup: document.getElementById('hair-group'),
      outfitGroup: document.getElementById('outfit-group'),
      weaponMeleeGroup: document.getElementById('weapon-melee-group'),
      weaponRangedGroup: document.getElementById('weapon-ranged-group'),
      runModal: document.getElementById('run-modal'),
      runModalCard: document.getElementById('run-modal-card'),
      modalTitle: document.getElementById('run-modal-title'),
      runModalSub: document.getElementById('run-modal-sub'),
      runModalLock: document.getElementById('run-modal-lock'),
      runModalLockText: document.getElementById('run-modal-lock-text'),
      modalBody: document.getElementById('run-modal-body'),
      modalFooter: document.getElementById('run-modal-footer'),
      summaryModal: document.getElementById('summary-modal'),
      summaryModalCard: document.getElementById('summary-modal-card'),
      summaryModalTitle: document.getElementById('summary-modal-title'),
      summaryModalSub: document.getElementById('summary-modal-sub'),
      summaryModalBody: document.getElementById('summary-modal-body'),
      summaryModalFooter: document.getElementById('summary-modal-footer'),
      chapterSummaryModal: document.getElementById('chapter-summary-modal'),
      chapterSummaryCard: document.getElementById('chapter-summary-card'),
      chsumBadge: document.getElementById('chsum-badge'),
      chsumCarryTag: document.getElementById('chsum-carry-tag'),
      chsumStatsGrid: document.getElementById('chsum-stats-grid'),
      chsumCurrencyRow: document.getElementById('chsum-currency-row'),
      chsumRelicCount: document.getElementById('chsum-relic-count'),
      chsumRelicsRow: document.getElementById('chsum-relics-row'),
      chsumFooter: document.getElementById('chsum-footer'),
      btnChapterSummaryNext: document.getElementById('btn-chapter-summary-next'),
      routeMapModal: document.getElementById('route-map-modal'),
      routeMapCard: document.getElementById('route-map-card'),
      routeMapChapterTag: document.getElementById('route-map-chapter-tag'),
      routeMapTitle: document.getElementById('route-map-title'),
      routeMapProgress: document.getElementById('route-map-progress'),
      routeMapModePill: document.getElementById('route-map-mode-pill'),
      btnRouteCloseX: document.getElementById('btn-route-close-x'),
      routeMapScroll: document.getElementById('route-map-scroll'),
      routeMapCanvas: document.getElementById('route-map-canvas'),
      routeMapBgLayer: document.getElementById('route-map-bg-layer'),
      routeMapEdgesLayer: document.getElementById('route-map-edges-layer'),
      routeMapLayersAxis: document.getElementById('route-map-layers-axis'),
      routeMapNodesLayer: document.getElementById('route-map-nodes-layer'),
      routeMapFooter: document.getElementById('route-map-footer'),
      routePreviewBadge: document.getElementById('route-preview-badge'),
      routePreviewName: document.getElementById('route-preview-name'),
      routePreviewTier: document.getElementById('route-preview-tier'),
      routePreviewReward: document.getElementById('route-preview-reward'),
      routeMapStatus: document.getElementById('route-map-status'),
      btnRouteAction: document.getElementById('btn-route-action'),
      lobbyMetaBar: document.getElementById('lobby-meta-bar'),
      lobbyVerTag: document.getElementById('lobby-ver-tag'),
      btnMetaTalent: document.getElementById('btn-meta-talent'),
      dotMetaTalent: document.getElementById('dot-meta-talent'),
      btnMetaAch: document.getElementById('btn-meta-ach'),
      btnMetaCoop: document.getElementById('btn-meta-coop'),
      dotMetaCoop: document.getElementById('dot-meta-coop'),
      badgeMetaCoop: document.getElementById('badge-meta-coop'),
      btnMetaCloud: document.getElementById('btn-meta-cloud'),
      dotMetaCloud: document.getElementById('dot-meta-cloud'),
      coopStatusBanner: document.getElementById('coop-status-banner'),
      levelupBanner: document.getElementById('levelup-banner'),
      btnRoomInteract: document.getElementById('btn-room-interact'),
      metaModal: document.getElementById('meta-modal'),
      metaModalTitle: document.getElementById('meta-modal-title'),
      metaModalSub: document.getElementById('meta-modal-sub'),
      metaModalTabs: document.getElementById('meta-modal-tabs'),
      metaModalBody: document.getElementById('meta-modal-body'),
      metaModalFooter: document.getElementById('meta-modal-footer'),
      dummyHud: document.getElementById('dummy-hud'),
      dummyName: document.getElementById('dummy-name'),
      dummyHpFill: document.getElementById('dummy-hp-fill'),
      dummyPoiseFill: document.getElementById('dummy-poise-fill'),
      dummyHpVal: document.getElementById('dummy-hp-val'),
      dummyStatus: document.getElementById('dummy-status'),
      debugPanel: document.getElementById('debug-panel'),
      debugStats: document.getElementById('debug-stats'),
      debugSceneBar: document.getElementById('debug-scene-bar'),
      debugWeaponSelect: document.getElementById('debug-weapon-select'),
      debugColliderBtn: document.getElementById('debug-collider-btn'),
      debugSpawnMobsBtn: document.getElementById('debug-spawnmobs-btn'),
      debugGodBtn: document.getElementById('debug-god-btn'),
      debugSelfDmgBtn: document.getElementById('debug-selfdmg-btn'),
      debugResetBtn: document.getElementById('debug-reset-btn'),
      debugLvUpBtn: document.getElementById('debug-lvup-btn'),
      debugGoldBtn: document.getElementById('debug-gold-btn'),
      debugJumpSelect: document.getElementById('debug-jump-select'),
      debugJumpBtn: document.getElementById('debug-jump-btn'),
      smokeOverlay: document.getElementById('smoke-overlay'),
      smokeStatus: document.getElementById('smoke-status'),
      smokeBody: document.getElementById('smoke-body'),
      smokeCloseBtn: document.getElementById('smoke-close-btn')
    };

    if (_els.smokeCloseBtn) {
      on(_els.smokeCloseBtn, 'click', function () {
        if (_els.smokeOverlay) _els.smokeOverlay.classList.remove('is-visible');
      });
    }

    buildCustomizeDrawerUI();
    buildDebugPanelUI();
    bindInputs();
    refreshFpsToggleUI();
    refreshAudioPopoverUI();
    refreshLobbyStatusUI();
    onModeChanged(NS.state.mode);

    if (NS.engine.net && NS.engine.net.setOnUiUpdate) {
      NS.engine.net.setOnUiUpdate(function () {
        if (_metaModalKind === 'coop') renderCoopModal();
      });
    }
    if (NS.config.flags && NS.config.flags.roomCode && !NS.config.flags.smoketest && !NS.config.flags.layoutaudit && !NS.config.flags.captureScene) {
      _coopJoinCodeVal = NS.config.flags.roomCode;
      openMetaModal('coop');
      showToast('已帶入邀請房號：' + _coopJoinCodeVal + '，點擊「加入房間」即可連線');
    }
  }

  function dispose() {
    for (var i = 0; i < _listeners.length; i++) {
      var l = _listeners[i];
      l.el.removeEventListener(l.type, l.fn, l.opts);
    }
    _listeners = [];
    for (var f = 0; f < _floatingTexts.length; f++) {
      if (_floatingTexts[f].el && _floatingTexts[f].el.parentNode) _floatingTexts[f].el.parentNode.removeChild(_floatingTexts[f].el);
    }
    _floatingTexts = [];
    for (var fp = 0; fp < _floatPool.length; fp++) {
      if (_floatPool[fp] && _floatPool[fp].parentNode) _floatPool[fp].parentNode.removeChild(_floatPool[fp]);
    }
    _floatPool = [];
  }

  NS.engine.ui = {
    init: init,
    bindInputs: bindInputs,
    syncHud: syncHud,
    onModeChanged: onModeChanged,
    spawnFloatingText: spawnFloatingText,
    getHealTextCountForTest: getHealTextCountForTest,
    resetHealTextCountForTest: resetHealTextCountForTest,
    showStage1Hint: showStage1Hint,
    showLevelUpBanner: showLevelUpBanner,
    showChapterTransitionBanner: showChapterTransitionBanner,
    hideChapterTransitionBanner: hideChapterTransitionBanner,
    getEffectiveDifficultyCap: getEffectiveDifficultyCap,
    openDifficultySelectModal: openDifficultySelectModal,
    closeDifficultySelectModal: closeDifficultySelectModal,
    isDraftLocked: isDraftLocked,
    advanceDraftLockForTest: advanceDraftLockForTest,
    setCustomizeOpen: setCustomizeOpen,
    isCustomizeOpen: isCustomizeOpen,
    setCustomizeTab: setCustomizeTab,
    getCustomizeTab: getCustomizeTab,
    setBuildDrawerOpen: setBuildDrawerOpen,
    openMetaModal: openMetaModal,
    closeMetaModal: closeMetaModal,
    hideRunModal: hideRunModal,
    hideSummaryModal: hideSummaryModal,
    hideChapterSummaryModal: hideChapterSummaryModal,
    onChapterSummaryStateChanged: onChapterSummaryStateChanged,
    hideRouteMapModal: hideRouteMapModal,
    onRouteMapStateChanged: onRouteMapStateChanged,
    onAltarVoteStateChanged: onAltarVoteStateChanged,
    refreshCustomizeSelection: refreshCustomizeSelection,
    refreshFpsToggleUI: refreshFpsToggleUI,
    setDisplayPopoverOpen: setDisplayPopoverOpen,
    isDisplayPopoverOpen: isDisplayPopoverOpen,
    setAudioPopoverOpen: setAudioPopoverOpen,
    isAudioPopoverOpen: isAudioPopoverOpen,
    refreshAudioPopoverUI: refreshAudioPopoverUI,
    refreshLobbyStatusUI: refreshLobbyStatusUI,
    updateDebugPanel: updateDebugPanel,
    showSmokeTestReport: showSmokeTestReport,
    showLayoutAuditReport: showLayoutAuditReport,
    showToast: showToast,
    resolveStableReleaseAim: resolveStableReleaseAim,
    resetAllCombatInputs: resetAllCombatInputs,
    getInputDebugState: getInputDebugState,
    registerPanelExtension: registerPanelExtension,
    dispose: dispose
  };
})();
