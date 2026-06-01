/* ============================================================
 *  realism-settings.js — Realism Settings Panel
 *
 *  RealismSettings.init(sim)    — เรียกหลัง sim พร้อม
 *  RealismSettings.open()       — เปิด popup
 *  RealismSettings.close()      — ปิด popup
 *  RealismSettings.reApply()    — re-apply หลัง Physics ถูกสร้างใหม่
 *  RealismSettings.setNoise(l)  — 'none'|'low'|'med'|'high'
 *  RealismSettings.setBiasL(v)  — -10..+10
 *  RealismSettings.setBiasR(v)  — -10..+10
 *  RealismSettings.setBrake(m)  — 'hard'|'soft'|'coast'
 *  RealismSettings.resetBias()  — รีเซ็ตค่า balance
 * ============================================================ */

const RealismSettings = (() => {
  let _sim = null;
  const LS_KEY = 'razorbot_realism_v1';

  // ── Noise level → MOTOR_NOISE value ──────────────────────
  const NOISE_VAL = { none: 0, low: 0.02, med: 0.05, high: 0.10 };

  // ── Brake mode → friction values ─────────────────────────
  const BRAKE_VAL = {
    hard:  { lin: 0.15, ang: 0.25 },  // TB6612 brake: หยุดสนิทเร็ว
    soft:  { lin: 0.45, ang: 0.38 },  // กึ่งกลาง: ไหลนิดๆ
    coast: { lin: 0.72, ang: 0.55 },  // coast: ไหลต่อหลังมอเตอร์ดับ
  };

  // ── Default settings ──────────────────────────────────────
  const DEFAULTS = {
    noiseLevel: 'none',
    biasL:  1,    // % เพิ่มมอเตอร์ซ้าย  (default +1% → ซ้ายเร็วกว่าขวานิด)
    biasR: -1,    // % เพิ่มมอเตอร์ขวา  (default -1% → เบี้ยวขวานิดๆ สมจริง)
    brakeMode: 'hard',
  };

  let _cfg = { ...DEFAULTS };

  // ── Init ──────────────────────────────────────────────────
  function init(sim) {
    _sim = sim;
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (saved) _cfg = { ...DEFAULTS, ...saved };
    } catch(e) {}
    _applyToPhysics();
  }

  // ── Open / Close popup ────────────────────────────────────
  function open() {
    _populate();
    const el = document.getElementById('rl-overlay');
    if (el) el.classList.remove('hidden');
  }

  function close() {
    const el = document.getElementById('rl-overlay');
    if (el) el.classList.add('hidden');
  }

  // ── Populate UI จาก _cfg ──────────────────────────────────
  function _populate() {
    _setNoiseBtns(_cfg.noiseLevel);
    _setBrakeBtns(_cfg.brakeMode);

    const slL = document.getElementById('rl-bias-l');
    const slR = document.getElementById('rl-bias-r');
    if (slL) { slL.value = _cfg.biasL; _biasLabel('l', _cfg.biasL); }
    if (slR) { slR.value = _cfg.biasR; _biasLabel('r', _cfg.biasR); }
  }

  function _setNoiseBtns(level) {
    for (const k of ['none','low','med','high']) {
      document.getElementById('rl-noise-' + k)?.classList.toggle('active', k === level);
    }
  }

  function _setBrakeBtns(mode) {
    for (const k of ['hard','soft','coast']) {
      document.getElementById('rl-brake-' + k)?.classList.toggle('active', k === mode);
    }
  }

  function _biasLabel(side, val) {
    const el = document.getElementById('rl-bias-' + side + '-val');
    if (!el) return;
    const n = +val;
    el.textContent = (n >= 0 ? '+' : '') + n + '%';
    el.style.color = n === 0 ? 'var(--sub)' : (n > 0 ? 'var(--green)' : 'var(--red)');
  }

  // ── Public setters (ถูกเรียกจาก inline onclick) ───────────
  function setNoise(level) {
    _cfg.noiseLevel = level;
    _setNoiseBtns(level);
    _autoApply();
  }

  function setBiasL(val) {
    _cfg.biasL = +val;
    _biasLabel('l', +val);
    _autoApply();
  }

  function setBiasR(val) {
    _cfg.biasR = +val;
    _biasLabel('r', +val);
    _autoApply();
  }

  function setBrake(mode) {
    _cfg.brakeMode = mode;
    _setBrakeBtns(mode);
    _autoApply();
  }

  function resetBias() {
    _cfg.biasL = DEFAULTS.biasL;
    _cfg.biasR = DEFAULTS.biasR;
    const slL = document.getElementById('rl-bias-l');
    const slR = document.getElementById('rl-bias-r');
    if (slL) slL.value = _cfg.biasL;
    if (slR) slR.value = _cfg.biasR;
    _biasLabel('l', _cfg.biasL);
    _biasLabel('r', _cfg.biasR);
    _autoApply();
  }

  // ── Apply ─────────────────────────────────────────────────
  function _autoApply() {
    _applyToPhysics();
    _save();
  }

  function _applyToPhysics() {
    const p = _sim?.physics;
    if (!p) return;
    p.MOTOR_NOISE   = NOISE_VAL[_cfg.noiseLevel] ?? 0;
    p.MOTOR_BIAS_L  = 1 + _cfg.biasL / 100;
    p.MOTOR_BIAS_R  = 1 + _cfg.biasR / 100;
    const b = BRAKE_VAL[_cfg.brakeMode];
    if (b) {
      p.LINEAR_FRICTION  = b.lin;
      p.ANGULAR_FRICTION = b.ang;
    }
  }

  /** เรียกหลัง Physics ถูก new ใหม่ (เช่น changeBoard, loadImageMap) */
  function reApply() {
    if (_sim?.physics) _applyToPhysics();
  }

  function _save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(_cfg)); } catch(e) {}
  }

  return { init, open, close, reApply, setNoise, setBiasL, setBiasR, setBrake, resetBias };
})();
