/* ============================================================
 *  RaceRule.js — กติกาตัวอย่างที่ 2: "วิ่งจับเวลาผ่านจุดเช็ค"
 *
 *  ไฟล์นี้คือ "แม่แบบ" สำหรับสร้างกติกาใหม่ — ก๊อปไปแก้ได้เลย
 *  interface เหมือน QBDCampaign ทุกประการ:
 *    apply / clear / reset / tick / drawOverlay / getState / refreshStatus
 *  แล้วลงทะเบียนด้วย RuleRegistry.register() ที่ท้ายไฟล์
 *
 *  กติกา:
 *  - หุ่นต้องวิ่งผ่าน "checkpoint" ให้ครบ ตามลำดับ (1 → 2 → 3 …)
 *  - ถึง finish zone หลังผ่านครบทุก checkpoint = จบเกม
 *  - จับเวลาตั้งแต่หุ่นเริ่มเคลื่อน คะแนนยิ่งเร็วยิ่งมาก
 *
 *  config (ใส่ใน maplist.js → ruleConfig):
 *  {
 *    name: 'Sprint A',
 *    checkpoints: [ {id:'c1', x:1, y:1, r:0.4}, ... ],  // วงกลม (cell)
 *    finish:      { id:'fin', x:3, y:3, w:1, h:0.5 },   // สี่เหลี่ยม (cell)
 *    timeBonus:   [ {sec:15, pts:1000}, {sec:30, pts:500} ],
 *    basePerCheckpoint: 100,
 *  }
 * ============================================================ */

const RaceRule = (() => {
  const DEFAULT_CFG = {
    id: 'race_timetrial',
    name: 'Time Trial',
    checkpoints: [],
    finish: null,
    basePerCheckpoint: 100,
    finishBonus: 300,
    timeBonus: [
      { sec: 15, pts: 1000 },
      { sec: 30, pts: 600 },
      { sec: 45, pts: 300 },
      { sec: 60, pts: 100 },
    ],
  };

  let _sim = null, _cfg = null;
  let _active = false, _completed = false;
  let _passed = new Set();          // id ของ checkpoint ที่ผ่านแล้ว
  let _nextIdx = 0;                 // index ของ checkpoint ถัดไปที่ต้องผ่าน
  let _timerMs = 0, _timerRunning = false, _timerFinalMs = 0;
  let _score = 0;
  let _events = [];

  // ── lifecycle ──────────────────────────────────────────────
  function apply(sim, cfg = {}) {
    _sim = sim;
    _cfg = { ...DEFAULT_CFG, ...cfg };
    _cfg.checkpoints = (_cfg.checkpoints || []).map((c, i) => ({
      id: c.id || `c${i + 1}`, x: +c.x, y: +c.y, r: +(c.r ?? 0.4), order: i,
    }));
    _active = true;
    reset();
    _log(`Time Trial: ${_cfg.checkpoints.length} checkpoints`, 'info');
  }

  function clear() {
    _sim = null; _cfg = null;
    _active = _completed = false;
    _passed = new Set(); _nextIdx = 0;
    _timerMs = _timerFinalMs = _score = 0; _timerRunning = false;
    _events = [];
    const bar = document.getElementById('mission-hud-bar');
    if (bar) bar.style.display = 'none';
  }

  function reset() {
    if (!_sim || !_cfg) return;
    _completed = false;
    _passed = new Set(); _nextIdx = 0;
    _timerMs = _timerFinalMs = _score = 0; _timerRunning = false;
    _events = [];
    _updateStatus();
  }

  // ── ทุก physics step ───────────────────────────────────────
  function tick(sim, dtSec) {
    if (!_active || !_cfg || _completed) return;

    // เริ่มจับเวลาเมื่อหุ่นเริ่มเคลื่อน
    if (!_timerRunning) {
      const moving = Math.abs(sim._state?.m1 ?? 0) > 2 || Math.abs(sim._state?.m2 ?? 0) > 2;
      if (moving) _timerRunning = true;
    }
    if (_timerRunning) _timerMs += dtSec * 1000;

    const st = sim._state;

    // ผ่าน checkpoint ตามลำดับ (ต้องผ่านตัวที่ _nextIdx เท่านั้น)
    const cp = _cfg.checkpoints[_nextIdx];
    if (cp && Math.hypot(st.x - cp.x, st.y - cp.y) <= cp.r) {
      _passed.add(cp.id);
      _nextIdx++;
      _log(`ผ่าน checkpoint ${_nextIdx}/${_cfg.checkpoints.length}`, 'success');
      _updateStatus();
    }

    // ถึงเส้นชัยหลังผ่านครบ
    if (_nextIdx >= _cfg.checkpoints.length && _cfg.finish) {
      const f = _cfg.finish;
      if (st.x >= f.x && st.x <= f.x + f.w && st.y >= f.y && st.y <= f.y + f.h) {
        _completed = true; _timerRunning = false; _timerFinalMs = _timerMs;
        _score = _calcScore();
        sim.hardBrake?.();
        _log(`FINISH! ${_fmtTime(_timerFinalMs)} · ${_score} pts`, 'success');
        _updateStatus();
      }
    }
  }

  // ── overlay บน canvas ──────────────────────────────────────
  function drawOverlay(ctx, cell, sim) {
    if (!_active || !_cfg || !ctx) return;
    ctx.save();

    // checkpoints
    _cfg.checkpoints.forEach((cp, i) => {
      const done = _passed.has(cp.id);
      const next = i === _nextIdx;
      ctx.beginPath();
      ctx.arc(cp.x * cell, cp.y * cell, cp.r * cell, 0, Math.PI * 2);
      ctx.fillStyle   = done ? 'rgba(34,197,94,0.18)'
                      : next ? 'rgba(250,204,21,0.18)' : 'rgba(148,163,184,0.10)';
      ctx.strokeStyle = done ? 'rgba(74,222,128,0.9)'
                      : next ? 'rgba(250,204,21,0.95)' : 'rgba(148,163,184,0.55)';
      ctx.lineWidth = next ? 2.5 : 1.6;
      ctx.setLineDash(done ? [] : [5, 4]);
      ctx.fill(); ctx.stroke(); ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = `bold ${Math.max(10, cell * 0.22)}px 'Segoe UI', sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(done ? '✓' : String(i + 1), cp.x * cell, cp.y * cell);
    });

    // finish
    if (_cfg.finish) {
      const f = _cfg.finish;
      ctx.fillStyle = 'rgba(59,130,246,0.12)';
      ctx.strokeStyle = 'rgba(96,165,250,0.9)';
      ctx.lineWidth = 2;
      ctx.fillRect(f.x * cell, f.y * cell, f.w * cell, f.h * cell);
      ctx.strokeRect(f.x * cell, f.y * cell, f.w * cell, f.h * cell);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = `bold ${Math.max(9, cell * 0.18)}px 'Segoe UI', sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('🏁', (f.x + f.w / 2) * cell, (f.y + f.h / 2) * cell);
    }

    ctx.restore();
    _updateDOMHUD();
  }

  // ── คะแนน ──────────────────────────────────────────────────
  function _calcScore() {
    let s = _passed.size * _cfg.basePerCheckpoint;
    if (_completed) {
      s += _cfg.finishBonus;
      const sec = _timerFinalMs / 1000;
      // หา time bonus ชั้นแรกที่ผ่านเกณฑ์ (เรียงจากเร็วสุด)
      const tier = [..._cfg.timeBonus].sort((a, b) => a.sec - b.sec).find(t => sec <= t.sec);
      if (tier) s += tier.pts;
    }
    return Math.max(0, Math.round(s));
  }

  // ── HUD (ใช้ DOM เดียวกับ QBD ถ้ามี) ───────────────────────
  function _updateDOMHUD() {
    const bar = document.getElementById('mission-hud-bar');
    if (!bar) return;
    bar.style.display = _active ? 'flex' : 'none';

    const zonesEl = document.getElementById('mhud-zones-val');
    if (zonesEl) zonesEl.textContent = `${_passed.size}/${_cfg.checkpoints.length}`;

    const timerEl = document.getElementById('mhud-timer-val');
    if (timerEl) {
      timerEl.textContent = _timerRunning || _completed ? _fmtTime(_completed ? _timerFinalMs : _timerMs) : '–:––';
      timerEl.style.color = _completed ? '#4ade80' : '#c7d2fe';
    }

    const scoreEl = document.getElementById('mhud-score-val');
    if (scoreEl) scoreEl.textContent = _completed ? _score : _calcScore();

    const statusEl = document.getElementById('mhud-status');
    if (statusEl && _completed) { statusEl.className = 'mhud-status clear'; statusEl.textContent = '🏁 FINISH'; }
  }

  function _updateStatus() {
    if (!_active || !_cfg) return;
    const sb = document.getElementById('sb-map');
    if (sb) sb.textContent = _completed
      ? `Race: FINISH ⏱${_fmtTime(_timerFinalMs)} ⭐${_score}`
      : `Race: ${_passed.size}/${_cfg.checkpoints.length}`;
  }

  function getState() {
    return {
      active: _active, completed: _completed,
      passed: _passed.size, total: _cfg?.checkpoints?.length ?? 0,
      timerMs: _completed ? _timerFinalMs : _timerMs,
      score: _completed ? _score : _calcScore(),
    };
  }

  function refreshStatus() { _updateStatus(); }

  // ── helpers ────────────────────────────────────────────────
  function _fmtTime(ms) {
    const s = ms / 1000, m = Math.floor(s / 60), sec = s % 60;
    return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
  }
  function _log(msg, type = 'info') {
    _events.push({ t: Date.now(), type, message: msg });
    if (_events.length > 40) _events.shift();
    if (typeof log === 'function') log(msg, type);
  }

  return {
    meta: { name: 'Time Trial', description: 'วิ่งผ่าน checkpoint ตามลำดับ จับเวลาให้เร็วสุด' },
    apply, clear, reset, tick, drawOverlay, getState, refreshStatus,
  };
})();

// ── ลงทะเบียนเข้า RuleRegistry ──
if (typeof RuleRegistry !== 'undefined') {
  RuleRegistry.register('race_timetrial', RaceRule);
}
