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

  // ── state ──────────────────────────────────────────────────
  let _sim       = null;
  let _cfg       = null;
  let _active    = false;
  let _completed = false;
  let _failed    = false;
  let _delivered = new Map();
  let _events    = [];

  // ── timer & score ──────────────────────────────────────────
  let _timerMs      = 0;
  let _timerRunning = false;
  let _timerFinalMs = 0;   // จับเวลาเมื่อ complete/fail
  let _score        = 0;
  let _penalties    = 0;

  // ── zone flash animations ─────────────────────────────────
  let _zoneFlashes  = new Map();  // zoneId → { t: ms elapsed, color }

  // ─────────────────────────────────────────────────────────
  function apply(sim, cfg = {}) {
    _sim = sim;
    _cfg = _normalizeConfig(cfg);
    _active = true;
    reset();
    _log(`QBD Campaign: พร้อมส่งภารกิจ ${_cfg.dropZones.length} จุด`, 'info');
  }

  function clear() {
    _removeWorldObjects(_sim);
    _sim = null; _cfg = null;
    _active = _completed = _failed = false;
    _delivered = new Map();
    _events = [];
    _timerMs = _timerFinalMs = _score = _penalties = 0;
    _timerRunning = false;
    _zoneFlashes = new Map();
    const bar = document.getElementById('mission-hud-bar');
    if (bar) bar.style.display = 'none';
  }

  function reset() {
    if (!_sim || !_cfg) return;
    _completed = _failed = false;
    _delivered = new Map();
    _events    = [];
    _timerMs   = _timerFinalMs = _score = _penalties = 0;
    _timerRunning = false;
    _zoneFlashes  = new Map();
    _sim._ammo = { front: _cfg.frontAmmo, back: _cfg.backAmmo };
    _installWorldObjects(_sim, _cfg);
    _updateStatus();
  }

  function tick(sim, dtSec) {
    if (!_active || !_cfg || _failed) return;

    // เริ่ม timer เมื่อหุ่นเคลื่อน
    if (!_timerRunning && !_completed) {
      const moving = Math.abs(sim._state?.m1 ?? 0) > 2 || Math.abs(sim._state?.m2 ?? 0) > 2;
      if (moving) _timerRunning = true;
    }
    if (_timerRunning && !_completed && !_failed) {
      _timerMs += dtSec * 1000;
    }

    // tic zone flashes
    for (const [id, fl] of _zoneFlashes) {
      fl.t += dtSec * 1000;
      if (fl.t > 600) _zoneFlashes.delete(id);
    }

    _checkRobotHazards(sim);
    _checkDroppedCubes(sim);

    if (!_completed && _delivered.size >= _cfg.dropZones.length && _cfg.dropZones.length > 0) {
      _completed    = true;
      _timerRunning = false;
      _timerFinalMs = _timerMs;
      _score        = _calcScore();
      sim.hardBrake?.();
      _log(`QBD CLEAR! เวลา ${_fmtTime(_timerFinalMs)} คะแนน ${_score}`, 'success');
      _updateStatus();
    }
  }

  function onCubeSpawn(sim, cube, dir) {
    if (!_active || !cube) return;
    cube._qbdMissionCube = true;
    cube._qbdDropDir     = dir;
    cube._qbdDelivered   = null;
    _updateStatus();
  }

  // ─── Canvas Overlay (zone highlights เท่านั้น) ──────────
  function drawOverlay(ctx, cell, sim) {
    if (!_active || !_cfg || !ctx || !cell) return;
    ctx.save();
    _drawZones(ctx, cell);
    ctx.restore();
    _updateDOMHUD(sim);  // HUD อยู่นอก canvas
  }

  function _drawZones(ctx, cell) {
    for (const z of _cfg.dropZones) {
      const done  = _delivered.has(z.id);
      const flash = _zoneFlashes.get(z.id);
      const ft    = flash ? Math.min(1, flash.t / 600) : 0;

      if (done) {
        const glow = `rgba(22,163,74,${0.28 + 0.12 * (1 - ft)})`;
        ctx.fillStyle   = glow;
        ctx.strokeStyle = `rgba(74,222,128,${0.9 + 0.1 * (1 - ft)})`;
        ctx.lineWidth   = 2.5;
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle   = 'rgba(34,197,94,0.07)';
        ctx.strokeStyle = 'rgba(34,197,94,0.75)';
        ctx.lineWidth   = 1.8;
        ctx.setLineDash([6, 5]);
      }

      const px = z.x * cell, py = z.y * cell, pw = z.w * cell, ph = z.h * cell;
      _rrect(ctx, px, py, pw, ph, 5);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      // label
      const fs = Math.max(9, cell * 0.20);
      ctx.font          = `bold ${fs}px 'Segoe UI', sans-serif`;
      ctx.textAlign     = 'center';
      ctx.textBaseline  = 'middle';
      const cx = px + pw / 2, cy = py + ph / 2;
      if (done) {
        ctx.fillStyle = '#4ade80';
        ctx.fillText('✓', cx, cy);
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillText(z.label, cx, cy);
      }
    }
  }

  // ─── DOM HUD update (นอก canvas) ─────────────────────────
  function _updateDOMHUD(sim) {
    const bar = document.getElementById('mission-hud-bar');
    if (!bar) return;

    // แสดง HUD เฉพาะตอน active
    bar.style.display = _active ? 'flex' : 'none';
    if (!_active) return;

    const ammo  = sim?._ammo ?? { front: 0, back: 0 };
    const done  = _delivered.size;
    const total = _cfg?.dropZones?.length ?? 0;
    const score = _completed ? _score : _calcScore();
    const t     = _completed ? _timerFinalMs : _timerMs;

    // Timer
    const timerEl = document.getElementById('mhud-timer-val');
    if (timerEl) {
      timerEl.textContent = _timerRunning || _completed || _failed ? _fmtTime(t) : '–:––';
      timerEl.style.color = _completed ? '#4ade80' : _failed ? '#f87171' : '#c7d2fe';
    }

    // Zones
    const zonesEl = document.getElementById('mhud-zones-val');
    if (zonesEl) {
      zonesEl.textContent = `${done}/${total}`;
      zonesEl.style.color = done === total && total > 0 ? '#4ade80'
        : done > 0 ? '#fbbf24' : '#c7d2fe';
    }

    // Ammo dots
    _renderDots('mhud-dots-f', 4, ammo.front, 'on-f');
    _renderDots('mhud-dots-b', 4, ammo.back,  'on-b');

    // Score
    const scoreEl = document.getElementById('mhud-score-val');
    if (scoreEl) scoreEl.textContent = score;

    // Status chip
    const statusEl = document.getElementById('mhud-status');
    if (statusEl) {
      statusEl.className = 'mhud-status';
      if (_completed) { statusEl.classList.add('clear'); statusEl.textContent = '🏆 CLEAR'; }
      else if (_failed) { statusEl.classList.add('fail'); statusEl.textContent = '💥 FAIL'; }
    }
  }

  function _renderDots(elId, total, active, onClass) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (el.children.length !== total) {
      el.innerHTML = '';
      for (let i = 0; i < total; i++) {
        const d = document.createElement('span');
        d.className = 'mhud-dot';
        el.appendChild(d);
      }
    }
    Array.from(el.children).forEach((d, i) => {
      d.className = 'mhud-dot ' + (i < active ? onClass : 'off');
    });
  }

  // ─── Score calculation ────────────────────────────────────
  function _calcScore() {
    if (!_cfg) return 0;
    let s = _delivered.size * 100;

    if (_completed) {
      s += 500; // completion bonus

      const sec = _timerFinalMs / 1000;
      if      (sec <= 20) s += 1500;
      else if (sec <= 30) s += 1000;
      else if (sec <= 45) s += 700;
      else if (sec <= 60) s += 400;
      else if (sec <= 90) s += 200;
      else if (sec <= 120) s += 100;

      // unused ammo bonus
      const ammo = _sim?._ammo ?? { front: 0, back: 0 };
      s += (ammo.front + ammo.back) * 25;
    }

    s -= _penalties;
    return Math.max(0, s);
  }

  // ─── Helpers ──────────────────────────────────────────────
  function _fmtTime(ms) {
    const s   = ms / 1000;
    const m   = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
  }

  function _rrect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y,     x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x,     y + h, r);
    ctx.arcTo(x,     y + h, x,     y,     r);
    ctx.arcTo(x,     y,     x + w, y,     r);
    ctx.closePath();
  }

  // ─── Internal logic ───────────────────────────────────────
  function getState() {
    return {
      active: _active, completed: _completed, failed: _failed,
      delivered: _delivered.size,
      total: _cfg?.dropZones?.length ?? 0,
      timerMs: _timerMs,
      score: _completed ? _score : _calcScore(),
      events: [..._events],
    };
  }

  function refreshStatus() { _updateStatus(); }

  function _normalizeConfig(cfg) {
    const merged = { ...DEFAULT_CFG, ...cfg };
    merged.dropZones = (merged.dropZones || []).map((z, i) => ({
      id: z.id || `zone_${i + 1}`, label: z.label || String(i + 1),
      x: +z.x, y: +z.y, w: +z.w, h: +z.h,
    }));
    merged.hazardCubes = (merged.hazardCubes || []).map((c, i) => ({
      id: c.id || `hazard_${i + 1}`, label: c.label || '',
      x: +c.x, y: +c.y,
    }));
    return merged;
  }

  function _installWorldObjects(sim, cfg) {
    if (!sim.world) return;
    const side = _cubeSide(sim, cfg);
    _removeWorldObjects(sim);
    for (const z of cfg.dropZones) {
      sim.world.zones.push({ ...z, type:'qbd_drop', color:'rgba(34,197,94,0.25)', _qbdZone:true });
    }
    for (const h of cfg.hazardCubes) {
      sim.world.obstacles.push({
        x: h.x - side / 2, y: h.y - side / 2, w: side, h: side,
        color: '#dc2626', _qbdHazard: true, _qbdId: h.id,
      });
    }
  }

  function _removeWorldObjects(sim) {
    if (!sim?.world) return;
    sim.world.zones     = (sim.world.zones     || []).filter(z => !z._qbdZone);
    sim.world.obstacles = (sim.world.obstacles || []).filter(o => !o._qbdHazard && !o._qbdMissionCube);
  }

  function _checkRobotHazards(sim) {
    const state  = sim._state;
    const robotR = sim.physics?.ROBOT_R ?? sim._robotConfig?.robotR ?? 0.38;
    for (const obs of sim.world?.obstacles || []) {
      if (!obs._qbdHazard) continue;
      const cx = Math.max(obs.x, Math.min(obs.x + obs.w, state.x));
      const cy = Math.max(obs.y, Math.min(obs.y + obs.h, state.y));
      if (Math.hypot(state.x - cx, state.y - cy) <= robotR) {
        _penalties += 200;
        _fail(sim, 'ชนลูกบาศก์บนเส้น');
      }
    }
  }

  function _checkDroppedCubes(sim) {
    for (const cube of sim.world?.obstacles || []) {
      if (!cube._qbdMissionCube || cube._qbdDelivered) continue;
      const cx = cube.x + cube.w / 2, cy = cube.y + cube.h / 2;
      const zone = _cfg.dropZones.find(z =>
        cx >= z.x && cx <= z.x + z.w && cy >= z.y && cy <= z.y + z.h
      );
      if (!zone) continue;
      if (_delivered.has(zone.id)) { _fail(sim, `พื้นเขียว ${zone.label} มีลูกบาศก์แล้ว`); }

      cube._qbdDelivered = zone.id;
      cube.vx = cube.vy = 0;
      cube.color = '#22c55e';
      _delivered.set(zone.id, cube);
      _zoneFlashes.set(zone.id, { t: 0 });
      _log(`ส่งสำเร็จ: พื้นเขียว ${zone.label} (${_delivered.size}/${_cfg.dropZones.length})`, 'success');
      _updateStatus();
    }
  }

  function _fail(sim, reason) {
    if (_failed) return;
    _failed       = true;
    _timerRunning = false;
    _timerFinalMs = _timerMs;
    sim.hardBrake?.();
    _log(`QBD FAIL: ${reason}`, 'error');
    _updateStatus();
    throw new Error(`QBD FAIL: ${reason}`);
  }

  function _cubeSide(sim, cfg) {
    return Math.max(0.02, (cfg.cubeCm || 2) / (sim._cmPerCell || 30));
  }

  function _updateStatus() {
    if (!_active || !_cfg) return;
    const text = _completed
      ? `CLEAR  ⏱${_fmtTime(_timerFinalMs)}  ⭐${_score}`
      : _failed ? 'FAIL'
      : `${_delivered.size}/${_cfg.dropZones.length}`;
    const sb = document.getElementById('sb-map');
    if (sb) sb.textContent = `QBD: ${text}`;
  }

  function _log(message, type = 'info') {
    _events.push({ t: Date.now(), type, message });
    if (_events.length > 40) _events.shift();
    if (typeof log === 'function') log(message, type);
  }

  // ─────────────────────────────────────────────────────────
  return {
    meta: { name: 'QBD Campaign', description: 'Quick Box Drop — ส่งลูกบาศก์ลงพื้นเขียวให้ครบ' },
    apply, clear, reset, tick, onCubeSpawn, drawOverlay, getState, refreshStatus,
  };
})();

// ── ลงทะเบียนเข้า RuleRegistry (ขนานกับ SensorRegistry pattern) ──
if (typeof RuleRegistry !== 'undefined') {
  RuleRegistry.register('qbd_campaign', QBDCampaign);
}
