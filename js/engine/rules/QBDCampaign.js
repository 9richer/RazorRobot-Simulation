/* ============================================================
 *  QBDCampaign.js — Quick Box Drop campaign rule
 *
 *  Rule summary:
 *  - 2x2 cm hazard cubes sit on black guide lines.
 *  - Robot must not touch hazard cubes while running.
 *  - Robot carries 4 front cubes + 4 rear cubes.
 *  - Drop exactly one launched cube into each green mission zone.
 * ============================================================ */

const QBDCampaign = (() => {
  const DEFAULT_CFG = {
    id: 'qbd_campaign',
    name: 'QBD Campaign',
    cubeCm: 2,
    frontAmmo: 4,
    backAmmo: 4,
    dropZones: [],
    hazardCubes: [],
  };

  let _sim = null;
  let _cfg = null;
  let _active = false;
  let _completed = false;
  let _failed = false;
  let _delivered = new Map();
  let _events = [];

  function apply(sim, cfg = {}) {
    _sim = sim;
    _cfg = _normalizeConfig(cfg);
    _active = true;
    reset();
    _log(`QBD Campaign: พร้อมส่งภารกิจ ${_cfg.dropZones.length} จุด`, 'info');
  }

  function clear() {
    _removeWorldObjects(_sim);
    _sim = null;
    _cfg = null;
    _active = false;
    _completed = false;
    _failed = false;
    _delivered = new Map();
    _events = [];
  }

  function reset() {
    if (!_sim || !_cfg) return;
    _completed = false;
    _failed = false;
    _delivered = new Map();
    _events = [];
    _sim._ammo = { front: _cfg.frontAmmo, back: _cfg.backAmmo };
    _installWorldObjects(_sim, _cfg);
    _updateStatus();
  }

  function tick(sim, dtSec) {
    if (!_active || !_cfg || _failed) return;
    _checkRobotHazards(sim);
    _checkDroppedCubes(sim);
    if (!_completed && _delivered.size >= _cfg.dropZones.length && _cfg.dropZones.length > 0) {
      _completed = true;
      sim.hardBrake?.();
      _log('QBD CLEAR: ส่งลูกบาศก์ครบทุกพื้นเขียวแล้ว', 'success');
      _updateStatus();
    }
  }

  function onCubeSpawn(sim, cube, dir) {
    if (!_active || !cube) return;
    cube._qbdMissionCube = true;
    cube._qbdDropDir = dir;
    cube._qbdDelivered = null;
    _updateStatus();
  }

  function drawOverlay(ctx, cell, sim) {
    if (!_active || !_cfg || !ctx || !cell) return;

    ctx.save();
    for (const z of _cfg.dropZones) {
      const done = _delivered.has(z.id);
      ctx.fillStyle = done ? 'rgba(22,163,74,0.16)' : 'rgba(34,197,94,0.08)';
      ctx.strokeStyle = done ? '#16a34a' : 'rgba(34,197,94,0.85)';
      ctx.lineWidth = done ? 3 : 2;
      ctx.setLineDash(done ? [] : [5, 4]);
      ctx.fillRect(z.x * cell, z.y * cell, z.w * cell, z.h * cell);
      ctx.strokeRect(z.x * cell, z.y * cell, z.w * cell, z.h * cell);
      ctx.setLineDash([]);
      ctx.fillStyle = done ? '#ffffff' : 'rgba(255,255,255,0.92)';
      ctx.font = `bold ${Math.max(10, cell * 0.18)}px 'Segoe UI', sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(done ? '✓' : z.label, (z.x + z.w / 2) * cell, (z.y + z.h / 2) * cell);
    }

    const status = _completed
      ? 'QBD CLEAR'
      : _failed
        ? 'QBD FAIL'
        : `QBD ${_delivered.size}/${_cfg.dropZones.length}  F${sim._ammo?.front ?? 0} B${sim._ammo?.back ?? 0}`;
    ctx.font = `600 ${Math.max(10, cell * 0.13)}px 'Segoe UI', sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const pad = 8;
    const metrics = ctx.measureText(status);
    const bw = metrics.width + pad * 2;
    const bh = Math.max(22, cell * 0.26);
    ctx.fillStyle = _failed ? 'rgba(127,29,29,0.82)' : 'rgba(15,23,42,0.76)';
    _roundRect(ctx, 8, 8, bw, bh, 6);
    ctx.fill();
    ctx.fillStyle = _completed ? '#86efac' : _failed ? '#fecaca' : '#e5e7eb';
    ctx.fillText(status, 8 + pad, 8 + (bh - 14) / 2);
    ctx.restore();
  }

  function getState() {
    return {
      active: _active,
      completed: _completed,
      failed: _failed,
      delivered: _delivered.size,
      total: _cfg?.dropZones?.length ?? 0,
      events: [..._events],
    };
  }

  function refreshStatus() {
    _updateStatus();
  }

  function _normalizeConfig(cfg) {
    const merged = { ...DEFAULT_CFG, ...cfg };
    merged.dropZones = (merged.dropZones || []).map((z, i) => ({
      id: z.id || `zone_${i + 1}`,
      label: z.label || String(i + 1),
      x: +z.x, y: +z.y, w: +z.w, h: +z.h,
    }));
    merged.hazardCubes = (merged.hazardCubes || []).map((c, i) => ({
      id: c.id || `hazard_${i + 1}`,
      label: c.label || '',
      x: +c.x, y: +c.y,
    }));
    return merged;
  }

  function _installWorldObjects(sim, cfg) {
    if (!sim.world) return;
    const side = _cubeSide(sim, cfg);
    _removeWorldObjects(sim);

    for (const z of cfg.dropZones) {
      sim.world.zones.push({
        ...z,
        type: 'qbd_drop',
        color: 'rgba(34,197,94,0.25)',
        _qbdZone: true,
      });
    }

    for (const h of cfg.hazardCubes) {
      sim.world.obstacles.push({
        x: h.x - side / 2,
        y: h.y - side / 2,
        w: side,
        h: side,
        color: '#dc2626',
        _qbdHazard: true,
        _qbdId: h.id,
      });
    }
  }

  function _removeWorldObjects(sim) {
    if (!sim?.world) return;
    sim.world.zones = (sim.world.zones || []).filter(z => !z._qbdZone);
    sim.world.obstacles = (sim.world.obstacles || []).filter(o => !o._qbdHazard && !o._qbdMissionCube);
  }

  function _checkRobotHazards(sim) {
    const state = sim._state;
    const robotR = sim.physics?.ROBOT_R ?? sim._robotConfig?.robotR ?? 0.38;
    for (const obs of sim.world?.obstacles || []) {
      if (!obs._qbdHazard) continue;
      const cx = Math.max(obs.x, Math.min(obs.x + obs.w, state.x));
      const cy = Math.max(obs.y, Math.min(obs.y + obs.h, state.y));
      if (Math.hypot(state.x - cx, state.y - cy) <= robotR) {
        _fail(sim, 'ชนลูกบาศก์บนเส้น');
      }
    }
  }

  function _checkDroppedCubes(sim) {
    for (const cube of sim.world?.obstacles || []) {
      if (!cube._qbdMissionCube || cube._qbdDelivered) continue;
      const cx = cube.x + cube.w / 2;
      const cy = cube.y + cube.h / 2;
      const zone = _cfg.dropZones.find(z =>
        cx >= z.x && cx <= z.x + z.w && cy >= z.y && cy <= z.y + z.h
      );
      if (!zone) continue;

      if (_delivered.has(zone.id)) {
        _fail(sim, `พื้นเขียว ${zone.label} มีลูกบาศก์แล้ว`);
      }

      cube._qbdDelivered = zone.id;
      cube.vx = 0;
      cube.vy = 0;
      cube.color = '#22c55e';
      _delivered.set(zone.id, cube);
      _log(`ส่งสำเร็จ: พื้นเขียว ${zone.label} (${_delivered.size}/${_cfg.dropZones.length})`, 'success');
      _updateStatus();
    }
  }

  function _fail(sim, reason) {
    if (_failed) return;
    _failed = true;
    sim.hardBrake?.();
    _log(`QBD FAIL: ${reason}`, 'error');
    _updateStatus();
    throw new Error(`QBD FAIL: ${reason}`);
  }

  function _cubeSide(sim, cfg) {
    const cmPerCell = sim._cmPerCell || 30;
    return Math.max(0.02, (cfg.cubeCm || 2) / cmPerCell);
  }

  function _updateStatus() {
    if (!_active || !_cfg) return;
    const text = _completed
      ? 'QBD CLEAR'
      : _failed
        ? 'QBD FAIL'
        : `QBD ${_delivered.size}/${_cfg.dropZones.length}`;
    const sb = document.getElementById('sb-map');
    if (sb) sb.textContent = `${_cfg.name}: ${text}`;
  }

  function _log(message, type = 'info') {
    _events.push({ t: Date.now(), type, message });
    if (_events.length > 40) _events.shift();
    if (typeof log === 'function') log(message, type);
  }

  function _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  return { apply, clear, reset, tick, onCubeSpawn, drawOverlay, getState, refreshStatus };
})();
