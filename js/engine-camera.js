(function () {
  'use strict';

  var NS = window.__DUOCRYPT__;
  if (!NS || !NS.engine) {
    throw new Error('config.js must load before engine-camera.js');
  }

  var _camera = null;
  var _currentLookAt = null;
  var _currentPos = null;
  var _offset = { x: 0, y: 13.8, z: 11.2 };
  var _shakeIntensity = 0;
  var _shakeTimer = 0;
  var _shakeDuration = 0.001;
  var _occluders = [];
  var _raycaster = null;
  var _groundPlane = null;
  var _ndcVec = null;
  var _hitVec = null;
  var _projVec = null;

  function init(scene, aspect) {
    var THREE = window.THREE;
    if (!THREE) {
      throw new Error('THREE must be loaded before camera.init');
    }
    _camera = new THREE.PerspectiveCamera(42, aspect || (16 / 9), 0.5, 95);
    _currentLookAt = new THREE.Vector3(0, 0.7, 0);
    _currentPos = new THREE.Vector3(_offset.x, _offset.y, _offset.z);
    _camera.position.copy(_currentPos);
    _camera.lookAt(_currentLookAt);

    _raycaster = new THREE.Raycaster();
    _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    _ndcVec = new THREE.Vector2();
    _hitVec = new THREE.Vector3();
    _projVec = new THREE.Vector3();

    NS.state.renderer.camera = _camera;
    return _camera;
  }

  function resize(width, height) {
    if (!_camera) return;
    var w = Math.max(1, width || 1);
    var h = Math.max(1, height || 1);
    _camera.aspect = w / h;
    _camera.updateProjectionMatrix();
  }

  function addShake(intensity, durationSec) {
    _shakeIntensity = Math.max(_shakeIntensity, intensity || 0.16);
    _shakeDuration = Math.max(0.05, durationSec || 0.16);
    _shakeTimer = Math.max(_shakeTimer, _shakeDuration);
  }

  function update(dt, targetPos, aimOffset) {
    if (!_camera || !targetPos) return;
    var stepDt = Math.min(dt || (1 / 60), 0.05);
    var alpha = 1 - Math.exp(-8.5 * stepDt);

    var leadX = aimOffset ? NS.utils.clamp(aimOffset.x, -1.6, 1.6) : 0;
    var leadZ = aimOffset ? NS.utils.clamp(aimOffset.z, -1.6, 1.6) : 0;

    var desiredLookX = targetPos.x + leadX;
    var desiredLookY = 0.75;
    var desiredLookZ = targetPos.z + leadZ;

    _currentLookAt.x = NS.utils.lerp(_currentLookAt.x, desiredLookX, alpha);
    _currentLookAt.y = NS.utils.lerp(_currentLookAt.y, desiredLookY, alpha);
    _currentLookAt.z = NS.utils.lerp(_currentLookAt.z, desiredLookZ, alpha);

    var desiredPosX = _currentLookAt.x + _offset.x;
    var desiredPosY = _offset.y;
    var desiredPosZ = _currentLookAt.z + _offset.z;

    _currentPos.x = NS.utils.lerp(_currentPos.x, desiredPosX, alpha);
    _currentPos.y = NS.utils.lerp(_currentPos.y, desiredPosY, alpha);
    _currentPos.z = NS.utils.lerp(_currentPos.z, desiredPosZ, alpha);

    var shakeX = 0;
    var shakeY = 0;
    if (_shakeTimer > 0) {
      _shakeTimer = Math.max(0, _shakeTimer - stepDt);
      var decay = _shakeTimer / _shakeDuration;
      var mag = _shakeIntensity * decay;
      shakeX = (NS.utils.prng() * 2 - 1) * mag;
      shakeY = (NS.utils.prng() * 2 - 1) * mag;
      if (_shakeTimer <= 0) {
        _shakeIntensity = 0;
      }
    }

    _camera.position.set(_currentPos.x + shakeX, _currentPos.y + shakeY, _currentPos.z);
    _camera.lookAt(_currentLookAt.x, _currentLookAt.y, _currentLookAt.z);
  }

  function worldToScreen(worldPos) {
    if (!_camera || !worldPos) {
      return { x: 0, y: 0, visible: false, behind: false };
    }
    _projVec.set(worldPos.x, worldPos.y, worldPos.z);
    _projVec.project(_camera);
    var w = NS.state.renderer.width || window.innerWidth || 1280;
    var h = NS.state.renderer.height || window.innerHeight || 720;
    var behind = _projVec.z > 1;
    var sx = (_projVec.x * 0.5 + 0.5) * w;
    var sy = (-_projVec.y * 0.5 + 0.5) * h;
    var visible = !behind && sx >= 0 && sx <= w && sy >= 0 && sy <= h && _projVec.z >= -1;
    return { x: sx, y: sy, visible: visible, behind: behind };
  }

  // Computes clamped viewport edge position and arrow angle when teammate is off-screen
  function computeOffscreenIndicator(worldPos, marginPx) {
    var w = NS.state.renderer.width || window.innerWidth || 1280;
    var h = NS.state.renderer.height || window.innerHeight || 720;
    var margin = marginPx || 44;
    var proj = worldToScreen(worldPos);
    if (proj.visible) {
      return { onScreen: true, x: proj.x, y: proj.y, angleDeg: 0 };
    }
    var cx = w * 0.5;
    var cy = h * 0.5;
    var dx = proj.x - cx;
    var dy = proj.y - cy;
    if (proj.behind) {
      dx = -dx;
      dy = -dy;
    }
    if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
      dx = 1;
    }
    var halfW = Math.max(20, cx - margin);
    var halfH = Math.max(20, cy - margin);
    var scale = Math.min(
      Math.abs(dx) > 0.001 ? halfW / Math.abs(dx) : Infinity,
      Math.abs(dy) > 0.001 ? halfH / Math.abs(dy) : Infinity
    );
    var clampedX = cx + dx * scale;
    var clampedY = cy + dy * scale;
    var angleDeg = Math.atan2(dy, dx) * (180 / Math.PI);
    return {
      onScreen: false,
      x: clampedX,
      y: clampedY,
      angleDeg: angleDeg
    };
  }

  function screenToGroundPoint(clientX, clientY, domEl) {
    if (!_camera || !_raycaster) return null;
    var rect = domEl ? domEl.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth || 1, height: window.innerHeight || 1 };
    if (rect.width <= 0 || rect.height <= 0) return null;
    _ndcVec.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndcVec.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndcVec, _camera);
    var hit = _raycaster.ray.intersectPlane(_groundPlane, _hitVec);
    if (!hit) return null;
    return { x: _hitVec.x, z: _hitVec.z };
  }

  // Phase 5.1: Project screen 2D touch drag (dx right, dy down) onto ground XZ plane using live camera basis
  function screenDragToGroundDir(dx, dy) {
    var mag = Math.sqrt(dx * dx + dy * dy);
    if (mag < 0.0001) return null;
    var nx = dx / mag;
    var ny = dy / mag;
    var rx = 1, rz = 0, fx = 0, fz = -1;
    if (_camera && window.THREE) {
      _camera.updateMatrixWorld();
      var m = _camera.matrixWorld.elements;
      // Camera local +X (screen right) projected onto XZ plane
      var crx = m[0], crz = m[2];
      var crLen = Math.hypot(crx, crz);
      if (crLen > 0.001) {
        rx = crx / crLen;
        rz = crz / crLen;
      }
      // Camera local -Z (look forward / screen up) projected onto XZ plane
      var cfx = -m[8], cfz = -m[10];
      var cfLen = Math.hypot(cfx, cfz);
      if (cfLen > 0.001) {
        fx = cfx / cfLen;
        fz = cfz / cfLen;
      }
    }
    // Screen +dx -> +right; screen -dy (up) -> +forward (so +dy down -> -forward)
    var gx = rx * nx - fx * ny;
    var gz = rz * nx - fz * ny;
    var gLen = Math.hypot(gx, gz);
    if (gLen < 0.0001) return { x: nx, z: ny };
    return { x: gx / gLen, z: gz / gLen };
  }

  function registerOccluders(meshes) {
    _occluders = Array.isArray(meshes) ? meshes.slice() : [];
  }

  function getOccluders() {
    return _occluders;
  }

  NS.engine.camera = {
    init: init,
    resize: resize,
    update: update,
    addShake: addShake,
    worldToScreen: worldToScreen,
    computeOffscreenIndicator: computeOffscreenIndicator,
    screenToGroundPoint: screenToGroundPoint,
    screenDragToGroundDir: screenDragToGroundDir,
    registerOccluders: registerOccluders,
    getOccluders: getOccluders
  };
})();
