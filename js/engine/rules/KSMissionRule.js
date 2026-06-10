/* ============================================================
 *  KSMissionRule.js — KS Robot Arena Competition Rule
 *
 *  Scoring:
 *    4 green zones : drop cube → +15 pts each   (max 60)
 *    2 checkpoints : pass through → +15 pts each (max 30)
 *    Finish zone   : enter → +10 pts             (max 10)
 *  Max total: 100 pts | Timer: 3 minutes
 *
 *  Setup mode (before robot moves):
 *    - Green zones can be dragged on the canvas
 *    - 🎲 button in HUD re-randomizes all 4 zones
 * ============================================================ */

const KSMissionRule = (() => {
  const COLS       = 8;
  const ROWS       = 4;
  const ZW_SHORT   = 0.5;        // 15 cm = 0.5 cells
  const ZW_LONG    = 28 / 30;    // 28 cm ≈ 0.933 cells
  const TIME_LIMIT = 3 * 60;     // 180 seconds

  const DEFAULT_CFG = {
    frontAmmo : 4, backAmmo : 4, cubeCm : 2,
    checkpoints: [
      { id: 'cp1', x: 2.7, y: 0.40, r: 0.35 },
      { id: 'cp2', x: 5.1, y: 2.00, r: 0.35 },
    ],
    finishZone: { x: 7.0, y: 3.5, w: 1.0, h: 0.5 },
  };

  // ตำแหน่ง default ของโซนสีเขียว (ไม่สุ่ม — ใช้จนกว่าจะกดปุ่ม 🎲)
  // กระจาย 4 มุม หลีกเลี่ยง START (ซ้ายล่าง) และ FINISH (ขวาล่าง)
  const M = (1 - ZW_LONG) / 2;  // offset จัดโซนกึ่งกลาง slot
  const DEFAULT_ZONES = [
    { x: 1 + M,          y: 0,              w: ZW_LONG, h: ZW_SHORT },  // บน col 1
    { x: 5 + M,          y: 0,              w: ZW_LONG, h: ZW_SHORT },  // บน col 5
    { x: 0,              y: 1 + M,          w: ZW_SHORT, h: ZW_LONG },  // ซ้าย row 1
    { x: COLS - ZW_SHORT, y: 2 + M,         w: ZW_SHORT, h: ZW_LONG },  // ขวา row 2
  ];

  // ── state ──────────────────────────────────────────────────
  let _sim       = null;
  let _cfg       = null;
  let _active    = false;
  let _phase     = 'setup'; // 'setup' | 'running' | 'done'
  let _zones     = [];      // 4 green zone objects
  let _cpHit     = new Set();
  let _finishHit = false;
  let _cubeScores= new Map();  // cube._ksUid → zoneId
  let _events    = [];
  let _score     = 0;
  let _timerMs   = 0;
  let _timeLeft  = TIME_LIMIT * 1000;
  let _zoneFlashes = new Map();

  // drag state (setup mode) — type: 'zone' | 'cp'
  let _drag      = null;   // { type, index, offX, offY }
  let _simCanvas = null;
  let _cubeUid   = 0;

  // flag: ตำแหน่งโซน + checkpoint ถูกตั้งค่าแล้ว (ห้าม reset ทับตอนกด Run)
  let _positionsLocked = false;

  // ── Zone randomization ─────────────────────────────────────
  function _allEdgePositions() {
    const pos = [];
    const margin = (1 - ZW_LONG) / 2; // center zone within a 1-cell slot

    // Top edge — all 8 columns
    for (let c = 0; c < COLS; c++)
      pos.push({ x: c + margin, y: 0,              w: ZW_LONG, h: ZW_SHORT, edge: 't' });

    // Bottom edge — skip column 0 (near start) and columns 6-7 (near finish)
    for (let c = 1; c <= 5; c++)
      pos.push({ x: c + margin, y: ROWS - ZW_SHORT, w: ZW_LONG, h: ZW_SHORT, edge: 'b' });

    // Left edge — all 4 rows
    for (let r = 0; r < ROWS; r++)
      pos.push({ x: 0,              y: r + margin, w: ZW_SHORT, h: ZW_LONG, edge: 'l' });

    // Right edge — skip bottom row (near finish)
    for (let r = 0; r < ROWS - 1; r++)
      pos.push({ x: COLS - ZW_SHORT, y: r + margin, w: ZW_SHORT, h: ZW_LONG, edge: 'r' });

    return pos;
  }

  function _randomizeZones() {
    const pool = _allEdgePositions();
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    // Pick 4 non-overlapping
    const chosen = [];
    for (const p of pool) {
      if (chosen.length >= 4) break;
      const ok = chosen.every(c =>
        p.x + p.w <= c.x || c.x + c.w <= p.x ||
        p.y + p.h <= c.y || c.y + c.h <= p.y
      );
      if (ok) chosen.push({ ...p });
    }
    _zones = chosen.map((z, i) => ({
      ...z, id: `gz${i + 1}`, label: `${i + 1}`, delivered: false,
    }));
    _syncWorldZones();
    _sim?.draw?.();
  }

  // วางโซนที่ตำแหน่ง default ตายตัว (ไม่สุ่ม)
  function _setDefaultZones() {
    _zones = DEFAULT_ZONES.map((z, i) => ({
      ...z, id: `gz${i + 1}`, label: `${i + 1}`, delivered: false,
    }));
    _syncWorldZones();
    _sim?.draw?.();
  }

  // ── World sync ─────────────────────────────────────────────
  function _syncWorldZones() {
    if (!_sim?.world) return;
    _sim.world.zones = (_sim.world.zones || []).filter(z => !z._ksZone);
    for (const z of _zones) {
      _sim.world.zones.push({
        x: z.x, y: z.y, w: z.w, h: z.h,
        color: 'rgb(0,100,20)',   // dark green → IR sensor reads ~120 (ต่ำ)
        sensorColor: 'green',     // color sensor คืนค่า 'green' ตรง
        irValue: 80,              // explicit ต่ำ เหมือนเส้นดำ
        _ksZone: true, _ksId: z.id,
      });
    }
  }

  // ── Lifecycle ──────────────────────────────────────────────
  function apply(sim, cfg = {}) {
    _sim    = sim;
    _cfg    = { ...DEFAULT_CFG };
    if (cfg.checkpoints) _cfg.checkpoints = cfg.checkpoints.map(cp => ({...cp}));
    if (cfg.finishZone)  _cfg.finishZone  = cfg.finishZone;
    if (cfg.frontAmmo != null) _cfg.frontAmmo = cfg.frontAmmo;
    if (cfg.backAmmo  != null) _cfg.backAmmo  = cfg.backAmmo;
    if (cfg.cubeCm    != null) _cfg.cubeCm    = cfg.cubeCm;
    _active = true;
    _positionsLocked = false;  // map เปลี่ยน → reset positions ด้วย
    reset();
    _log('KS Mission: พร้อม — ลากโซนสีเขียว หรือกด 🎲 สุ่มตำแหน่ง', 'info');
  }

  function clear() {
    _detachCanvasEvents();
    if (_sim?.world) {
      _sim.world.zones = (_sim.world.zones || []).filter(z => !z._ksZone);
    }
    _sim = null; _cfg = null; _active = false;
    _phase = 'setup'; _zones = []; _cpHit = new Set();
    _finishHit = false; _cubeScores = new Map(); _events = [];
    _score = 0; _timerMs = 0; _timeLeft = TIME_LIMIT * 1000;
    _drag = null; _zoneFlashes = new Map();
    _positionsLocked = false;
    const bar = document.getElementById('ks-hud-bar');
    if (bar) bar.style.display = 'none';
  }

  function reset() {
    if (!_sim || !_cfg) return;
    // ── reset เฉพาะ game state (คะแนน / เวลา / phase) ──────────
    _phase = 'setup';
    _cpHit = new Set(); _finishHit = false;
    _cubeScores = new Map(); _events = []; _score = 0;
    _timerMs = 0; _timeLeft = TIME_LIMIT * 1000;
    _zoneFlashes = new Map();
    _sim._ammo = { front: _cfg.frontAmmo, back: _cfg.backAmmo };

    if (!_positionsLocked) {
      // ครั้งแรกหลัง apply (หรือหลัง clear) → ตั้งค่า default positions
      _setDefaultZones();
      _positionsLocked = true;   // ล็อคแล้ว — Run/Reset ต่อไปไม่ขยับโซน
    } else {
      // โซนถูกลากหรือสุ่มไว้แล้ว → sync world เท่านั้น
      // ต้องรีเซ็ต delivered ก่อนรอบใหม่
      _zones.forEach(z => { z.delivered = false; });
      _syncWorldZones();
    }

    _detachCanvasEvents();
    _attachCanvasEvents();
    _updateHUD();
  }

  // ── Tick ───────────────────────────────────────────────────
  function tick(sim, dtSec) {
    if (!_active || !_cfg || _phase === 'done') return;

    // lazy-sync: ถ้า world.zones ถูก clear (เช่น หลัง sim.reset()) ให้ sync ใหม่
    if (_zones.length > 0 && sim.world) {
      const hasKs = (sim.world.zones || []).some(z => z._ksZone);
      if (!hasKs) _syncWorldZones();
    }

    // setup → running เมื่อหุ่นเริ่มเคลื่อน
    if (_phase === 'setup') {
      const moving = Math.abs(sim._state?.m1 ?? 0) > 2 || Math.abs(sim._state?.m2 ?? 0) > 2;
      if (moving) {
        _phase = 'running';
        _detachCanvasEvents();
      }
    }

    if (_phase === 'running') {
      _timerMs  += dtSec * 1000;
      _timeLeft  = Math.max(0, TIME_LIMIT * 1000 - _timerMs);
      if (_timeLeft <= 0) {
        _phase = 'done';
        _score = _calcScore();
        sim.hardBrake?.();
        _log(`หมดเวลา! คะแนน ${_score} / 100`, 'error');
        _updateHUD();
        return;
      }
    }

    // zone flash decay
    for (const [id, fl] of _zoneFlashes) {
      fl.t += dtSec * 1000;
      if (fl.t > 600) _zoneFlashes.delete(id);
    }

    _checkCheckpoints(sim);
    _checkDroppedCubes(sim);
    _checkFinish(sim);
    _updateHUD();
  }

  // ── Scoring checks ─────────────────────────────────────────
  function _checkCheckpoints(sim) {
    if (_phase !== 'running') return;          // ตรวจเฉพาะขณะวิ่งจริง
    const { x, y } = sim._state ?? {};
    if (x == null) return;
    for (const cp of _cfg.checkpoints) {
      if (_cpHit.has(cp.id)) continue;
      if (Math.hypot(x - cp.x, y - cp.y) <= cp.r) {
        _cpHit.add(cp.id);
        _log(`ผ่าน Checkpoint ${cp.id}! +15 คะแนน`, 'success');
        _updateHUD();
      }
    }
  }

  function _checkDroppedCubes(sim) {
    for (const cube of sim.world?.obstacles ?? []) {
      if (!cube._ksCube || _cubeScores.has(cube._ksUid)) continue;
      // ลูกหยุดแล้ว (velocity ต่ำมาก)
      if (Math.hypot(cube.vx ?? 0, cube.vy ?? 0) > 0.02) continue;
      const cx = cube.x + cube.w / 2;
      const cy = cube.y + cube.h / 2;
      for (const z of _zones) {
        if (z.delivered) continue;
        if (cx >= z.x && cx <= z.x + z.w && cy >= z.y && cy <= z.y + z.h) {
          z.delivered = true;
          _cubeScores.set(cube._ksUid, z.id);
          cube.color = '#22c55e';
          _zoneFlashes.set(z.id, { t: 0 });
          _syncWorldZones();
          _log(`ลูกลงโซน ${z.label}! +15 คะแนน`, 'success');
          _updateHUD();
          break;
        }
      }
    }
  }

  function _checkFinish(sim) {
    if (_finishHit || _phase !== 'running') return;
    const { x, y } = sim._state ?? {};
    if (x == null) return;
    const fz = _cfg.finishZone;
    if (x >= fz.x && x <= fz.x + fz.w && y >= fz.y && y <= fz.y + fz.h) {
      _finishHit = true;
      _phase     = 'done';
      _score     = _calcScore();
      sim.hardBrake?.();
      _log(`ถึง FINISH! คะแนนรวม ${_score} / 100`, 'success');
      _updateHUD();
    }
  }

  function _calcScore() {
    let s = _zones.filter(z => z.delivered).length * 15;
    s += _cpHit.size * 15;
    if (_finishHit) s += 10;
    return Math.min(s, 100);
  }

  // ── onCubeSpawn ────────────────────────────────────────────
  function onCubeSpawn(sim, cube) {
    if (!_active || !cube) return;
    cube._ksCube = true;
    cube._ksUid  = `ksc${++_cubeUid}`;
  }

  // ── Canvas drag (setup mode only) ─────────────────────────
  // mousedown → canvas เท่านั้น
  // mousemove + mouseup → document (ลากออกนอก canvas ได้ไม่ขาด)
  function _attachCanvasEvents() {
    _simCanvas = document.getElementById('sim-canvas');
    if (!_simCanvas) return;
    _simCanvas.addEventListener('mousedown', _onMD);
  }

  function _detachCanvasEvents() {
    if (_simCanvas) {
      _simCanvas.removeEventListener('mousedown', _onMD);
      _simCanvas = null;
    }
    document.removeEventListener('mousemove', _onMM);
    document.removeEventListener('mouseup',   _onMU);
  }

  function _toWorld(clientX, clientY) {
    const canvas = document.getElementById('sim-canvas');
    if (!canvas) return [0, 0];
    const rect = canvas.getBoundingClientRect();
    const C    = canvas.width / COLS;
    return [
      (clientX - rect.left) / (rect.width  / canvas.width)  / C,
      (clientY - rect.top)  / (rect.height / canvas.height) / C,
    ];
  }

  function _onMD(e) {
    if (_phase !== 'setup' || e.button !== 0) return;
    const [wx, wy] = _toWorld(e.clientX, e.clientY);

    // ตรวจโซนสีเขียวก่อน
    for (let i = 0; i < _zones.length; i++) {
      const z = _zones[i];
      if (wx >= z.x && wx <= z.x + z.w && wy >= z.y && wy <= z.y + z.h) {
        _drag = { type: 'zone', index: i, offX: wx - z.x, offY: wy - z.y };
        e.preventDefault();
        document.addEventListener('mousemove', _onMM);
        document.addEventListener('mouseup',   _onMU);
        return;
      }
    }

    // ตรวจ checkpoint (วงกลม) — ลากได้ในโหมด setup
    const cps = _cfg?.checkpoints || [];
    for (let i = 0; i < cps.length; i++) {
      const cp = cps[i];
      const PAD = cp.r + 0.15;  // พื้นที่คลิกกว้างกว่า radius นิดหน่อย
      if (Math.hypot(wx - cp.x, wy - cp.y) <= PAD) {
        _drag = { type: 'cp', index: i, offX: wx - cp.x, offY: wy - cp.y };
        e.preventDefault();
        document.addEventListener('mousemove', _onMM);
        document.addEventListener('mouseup',   _onMU);
        return;
      }
    }
  }

  function _onMM(e) {
    if (!_drag || _phase !== 'setup') { _onMU(); return; }
    const [wx, wy] = _toWorld(e.clientX, e.clientY);
    const snap = v => Math.round(v * 4) / 4;  // snap 0.25 cell

    if (_drag.type === 'zone') {
      const z = _zones[_drag.index];
      z.x = Math.max(0, Math.min(COLS - z.w, snap(wx - _drag.offX)));
      z.y = Math.max(0, Math.min(ROWS - z.h, snap(wy - _drag.offY)));
      _syncWorldZones();
    } else if (_drag.type === 'cp') {
      const cp = _cfg.checkpoints[_drag.index];
      cp.x = Math.max(cp.r, Math.min(COLS - cp.r, snap(wx - _drag.offX)));
      cp.y = Math.max(cp.r, Math.min(ROWS - cp.r, snap(wy - _drag.offY)));
    }

    _sim?.draw?.();
    e.preventDefault();
  }

  function _onMU() {
    _drag = null;
    document.removeEventListener('mousemove', _onMM);
    document.removeEventListener('mouseup',   _onMU);
  }

  // ── Draw overlay ───────────────────────────────────────────
  function drawOverlay(ctx, C, sim) {
    if (!_active || !_cfg || !ctx) return;
    ctx.save();
    _drawZones(ctx, C);
    _drawCheckpoints(ctx, C);
    _drawFinishOverlay(ctx, C);
    if (_phase === 'setup') _drawSetupHint(ctx, C);
    ctx.restore();
    _updateHUD();
  }

  function _drawZones(ctx, C) {
    for (const z of _zones) {
      const done  = z.delivered;
      const flash = _zoneFlashes.get(z.id);
      const ft    = flash ? Math.min(1, flash.t / 600) : 0;
      const drag  = _drag?.type === 'zone' && _drag.index === _zones.indexOf(z);

      // สีเขียวเข้ม — เซนเซอร์ IR อ่านได้ต่ำ / ตาเห็นชัด
      if (done) {
        ctx.fillStyle   = `rgba(0,120,30,${0.88 + 0.12 * (1 - ft)})`;
        ctx.strokeStyle = `rgba(74,222,128,0.95)`;
        ctx.lineWidth   = 2.5; ctx.setLineDash([]);
      } else if (_phase === 'setup') {
        ctx.fillStyle   = drag ? 'rgba(0,140,40,0.92)' : 'rgba(0,120,30,0.85)';
        ctx.strokeStyle = drag ? '#00ff88' : 'rgba(0,255,100,0.90)';
        ctx.lineWidth   = drag ? 2.5 : 2.0; ctx.setLineDash([]);
      } else {
        ctx.fillStyle   = 'rgba(0,110,25,0.80)';
        ctx.strokeStyle = 'rgba(0,200,70,0.80)';
        ctx.lineWidth   = 1.5; ctx.setLineDash([]);
      }

      _rrect(ctx, z.x * C, z.y * C, z.w * C, z.h * C, 4);
      ctx.fill(); ctx.stroke(); ctx.setLineDash([]);

      // label / checkmark
      const fs = Math.max(8, C * 0.17);
      ctx.font = `bold ${fs}px 'Segoe UI',sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const cx = (z.x + z.w / 2) * C, cy = (z.y + z.h / 2) * C;
      if (done) {
        ctx.fillStyle = '#4ade80';
        ctx.fillText('✓', cx, cy);
      } else {
        ctx.fillStyle = _phase === 'setup' ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.6)';
        ctx.fillText(z.label, cx, cy);
      }

      // drag grip dots (setup mode)
      if (_phase === 'setup' && !done) {
        ctx.fillStyle = 'rgba(74,222,128,0.70)';
        const gx = cx, gy = cy + fs * 1.2;
        for (let d = -3; d <= 3; d += 3) {
          ctx.beginPath(); ctx.arc(gx + d, gy, 1.5, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
  }

  function _drawCheckpoints(ctx, C) {
    for (let i = 0; i < _cfg.checkpoints.length; i++) {
      const cp   = _cfg.checkpoints[i];
      const hit  = _cpHit.has(cp.id);
      const drag = _drag?.type === 'cp' && _drag.index === i;

      ctx.fillStyle   = drag ? 'rgba(250,204,21,0.30)' :
                        hit  ? 'rgba(250,204,21,0.32)' : 'rgba(250,204,21,0.14)';
      ctx.strokeStyle = drag ? '#ffe500' :
                        hit  ? 'rgba(250,204,21,0.95)' : 'rgba(250,204,21,0.55)';
      ctx.lineWidth   = drag ? 2.5 : hit ? 2.5 : 1.8;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cp.x * C, cp.y * C, cp.r * C, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();

      // กากบาท
      const r2 = cp.r * C * 0.55;
      ctx.strokeStyle = hit || drag ? 'rgba(250,204,21,0.85)' : 'rgba(250,204,21,0.45)';
      ctx.lineWidth   = 1.5;
      ctx.beginPath();
      ctx.moveTo(cp.x * C - r2, cp.y * C); ctx.lineTo(cp.x * C + r2, cp.y * C);
      ctx.moveTo(cp.x * C, cp.y * C - r2); ctx.lineTo(cp.x * C, cp.y * C + r2);
      ctx.stroke();

      if (hit) {
        ctx.fillStyle = '#fde047';
        ctx.font = `bold ${Math.max(8, cp.r * C * 0.85)}px 'Segoe UI',sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('+15', cp.x * C, cp.y * C);
      }

      // drag grip (setup mode ที่ยังไม่ถูกชน)
      if (_phase === 'setup' && !hit) {
        ctx.fillStyle = 'rgba(250,204,21,0.70)';
        const gy = cp.y * C + cp.r * C + 5;
        for (let d = -3; d <= 3; d += 3) {
          ctx.beginPath(); ctx.arc(cp.x * C + d, gy, 1.5, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
  }

  function _drawFinishOverlay(ctx, C) {
    const fz  = _cfg.finishZone;
    const hit = _finishHit;
    ctx.fillStyle   = hit ? 'rgba(239,68,68,0.38)' : 'rgba(239,68,68,0.12)';
    ctx.strokeStyle = 'rgba(239,68,68,0.65)';
    ctx.lineWidth   = hit ? 2.5 : 1.5;
    _rrect(ctx, fz.x * C, fz.y * C, fz.w * C, fz.h * C, 3);
    ctx.fill(); ctx.stroke();

    ctx.fillStyle = hit ? '#f87171' : 'rgba(248,113,113,0.65)';
    ctx.font = `bold ${Math.max(7, C * 0.12)}px 'Segoe UI',sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('FINISH', (fz.x + fz.w / 2) * C, (fz.y + fz.h / 2) * C);
  }

  function _drawSetupHint(ctx, C) {
    const W = COLS * C;
    ctx.fillStyle = 'rgba(34,197,94,0.80)';
    ctx.font = `bold ${Math.max(9, C * 0.14)}px 'Segoe UI',sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText('⚙ Setup — ลากโซนสีเขียวเพื่อย้ายตำแหน่ง', W / 2, 3);
  }

  // ── DOM HUD ────────────────────────────────────────────────
  function _updateHUD() {
    const bar = document.getElementById('ks-hud-bar');
    if (!bar) return;
    bar.style.display = _active ? 'flex' : 'none';
    if (!_active) return;

    // timer countdown
    const sec = Math.ceil(_timeLeft / 1000);
    const m   = Math.floor(sec / 60);
    const s   = sec % 60;
    const tEl = document.getElementById('ks-hud-timer-val');
    if (tEl) {
      tEl.textContent = `${m}:${s < 10 ? '0' : ''}${s}`;
      tEl.style.color = sec <= 30 ? '#f87171' : sec <= 60 ? '#fbbf24' : '#c7d2fe';
    }

    const cpEl = document.getElementById('ks-hud-cp-val');
    if (cpEl) {
      cpEl.textContent = `${_cpHit.size}/${_cfg.checkpoints.length}`;
      cpEl.style.color = _cpHit.size === _cfg.checkpoints.length ? '#fde047' : '#c7d2fe';
    }

    const done = _zones.filter(z => z.delivered).length;
    const zEl  = document.getElementById('ks-hud-zones-val');
    if (zEl) {
      zEl.textContent = `${done}/4`;
      zEl.style.color = done === 4 ? '#4ade80' : done > 0 ? '#fbbf24' : '#c7d2fe';
    }

    const ammo = _sim?._ammo ?? { front: _cfg.frontAmmo, back: _cfg.backAmmo };
    _renderDots('ks-hud-dots-f', _cfg.frontAmmo, ammo.front, 'on-f');
    _renderDots('ks-hud-dots-b', _cfg.backAmmo,  ammo.back,  'on-b');

    const score = _phase === 'done' ? _score : _calcScore();
    const scEl  = document.getElementById('ks-hud-score-val');
    if (scEl) scEl.textContent = `${score}/100`;

    const phEl = document.getElementById('ks-hud-phase');
    if (phEl) {
      if      (_phase === 'setup')   { phEl.textContent = '⚙ Setup';   phEl.style.color = '#4ade80'; }
      else if (_phase === 'running') { phEl.textContent = '▶ กำลังวิ่ง'; phEl.style.color = '#c7d2fe'; }
      else                           { phEl.textContent = '■ จบแล้ว';  phEl.style.color = '#f87171'; }
    }

    const rdBtn = document.getElementById('ks-hud-randomize');
    if (rdBtn) rdBtn.disabled = (_phase !== 'setup');

    const stEl = document.getElementById('ks-hud-status');
    if (stEl) {
      stEl.className = 'mhud-status';
      if (_finishHit)          { stEl.classList.add('clear'); stEl.textContent = '🏆 FINISH'; }
      else if (_phase === 'done') { stEl.classList.add('fail'); stEl.textContent = '⏱ หมดเวลา'; }
    }
  }

  function _renderDots(elId, total, active, onClass) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (el.children.length !== total) {
      el.innerHTML = '';
      for (let i = 0; i < total; i++) {
        const d = document.createElement('span');
        d.className = 'mhud-dot'; el.appendChild(d);
      }
    }
    Array.from(el.children).forEach((d, i) => {
      d.className = 'mhud-dot ' + (i < active ? onClass : 'off');
    });
  }

  // ── Helpers ────────────────────────────────────────────────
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

  function _log(message, type = 'info') {
    _events.push({ t: Date.now(), type, message });
    if (_events.length > 40) _events.shift();
    if (typeof log === 'function') log(message, type);
  }

  // ── Public API ─────────────────────────────────────────────
  function getState() {
    return {
      active: _active, phase: _phase,
      score: _phase === 'done' ? _score : _calcScore(),
      timeLeft: _timeLeft, zonesDone: _zones.filter(z => z.delivered).length,
      cpHit: _cpHit.size, finishHit: _finishHit,
    };
  }

  function refreshStatus() { _updateHUD(); }

  /** สุ่มตำแหน่งโซนใหม่ (เรียกได้เฉพาะ setup phase) */
  function randomize() {
    if (_phase !== 'setup') return;
    _randomizeZones();
    _positionsLocked = true;  // สุ่มแล้ว → ล็อค ไม่ reset ตอน Run
    _updateHUD();
  }

  /** force reset ตำแหน่งโซนกลับ default (เรียกจากปุ่ม ⟳ Reset จริงๆ) */
  function resetPositions() {
    _positionsLocked = false;
    _setDefaultZones();
    _positionsLocked = true;
    _updateHUD();
  }

  return {
    meta: {
      name: 'KS Mission',
      description: 'KS Robot Arena — ส่งลูกบาศก์ลงโซนสีเขียว ผ่านด่านเหลือง วิ่งถึง FINISH (max 100 pts)',
    },
    apply, clear, reset, tick, onCubeSpawn, drawOverlay,
    getState, refreshStatus, randomize,
  };
})();

if (typeof RuleRegistry !== 'undefined') {
  RuleRegistry.register('ks_mission', KSMissionRule);
}
