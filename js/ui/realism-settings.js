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
    fidelity: 'ideal',  // Sim-to-Real fidelity: 'ideal'|'competition'|'realistic'
  };

  let _cfg = { ...DEFAULTS };
  let _battTimer = null;  // interval อัปเดต battery readout ตอนเปิด popup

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
    // อัปเดต battery readout เรียลไทม์ขณะเปิด (แบตสะกดตอนหุ่นวิ่ง)
    _updateBatteryReadout();
    if (_battTimer) clearInterval(_battTimer);
    _battTimer = setInterval(_updateBatteryReadout, 250);
  }

  function close() {
    const el = document.getElementById('rl-overlay');
    if (el) el.classList.add('hidden');
    if (_battTimer) { clearInterval(_battTimer); _battTimer = null; }
  }

  // ── Populate UI จาก _cfg ──────────────────────────────────
  function _populate() {
    _setNoiseBtns(_cfg.noiseLevel);
    _setBrakeBtns(_cfg.brakeMode);
    _setFidBtns(_cfg.fidelity);
    _updateFidDesc();

    const slL = document.getElementById('rl-bias-l');
    const slR = document.getElementById('rl-bias-r');
    if (slL) { slL.value = _cfg.biasL; _biasLabel('l', _cfg.biasL); }
    if (slR) { slR.value = _cfg.biasR; _biasLabel('r', _cfg.biasR); }
  }

  function _setFidBtns(level) {
    for (const k of ['ideal', 'competition', 'realistic']) {
      document.getElementById('rl-fid-' + k)?.classList.toggle('active', k === level);
    }
  }

  function _updateFidDesc() {
    const el = document.getElementById('rl-fid-desc');
    if (el && typeof RealismModel !== 'undefined') {
      el.textContent = RealismModel.PRESETS[_cfg.fidelity]?.desc || '';
    }
  }

  function _updateBatteryReadout() {
    if (typeof RealismModel === 'undefined') return;
    const bt  = RealismModel.battery;
    const pct = Math.max(0, Math.min(1, bt.charge)) * 100;
    const bar = document.getElementById('rl-batt-bar');
    const val = document.getElementById('rl-batt-val');
    if (bar) {
      bar.style.width = pct.toFixed(0) + '%';
      bar.style.background = pct > 50 ? 'var(--green)' : pct > 20 ? 'var(--yellow,#eab308)' : 'var(--red,#ef4444)';
    }
    if (val) val.textContent = bt.voltage.toFixed(1) + 'V';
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

  /** เลือกระดับ Sim-to-Real fidelity ('ideal'|'competition'|'realistic') */
  function setFidelity(level) {
    if (typeof RealismModel !== 'undefined' && !RealismModel.PRESETS[level]) return;
    _cfg.fidelity = level;
    _setFidBtns(level);
    _updateFidDesc();
    _autoApply();
    _updateBatteryReadout();
  }

  /**
   * Calibration: รับระยะที่หุ่นจริงเดินตรงใน 2.0 วินาที ที่ 40/70/100%
   * → fit Vmax + deadband ด้วย least-squares แล้วใช้กับ Physics + แสดง Confidence %
   */
  function runCalibration() {
    const resEl = document.getElementById('rl-cal-result');
    const setRes = (html, color) => {
      if (!resEl) return;
      resEl.innerHTML = html;
      resEl.style.color = color || 'var(--sub)';
    };
    if (typeof RealismModel === 'undefined') { setRes('RealismModel ไม่พร้อม', 'var(--red,#ef4444)'); return; }

    const T    = 2.0;  // วินาที (มาตรฐานการวัด)
    const read = id => parseFloat(document.getElementById(id)?.value);
    const runs = [
      { pwm: 40,  cm: read('rl-cal-40')  },
      { pwm: 70,  cm: read('rl-cal-70')  },
      { pwm: 100, cm: read('rl-cal-100') },
    ].filter(r => Number.isFinite(r.cm) && r.cm > 0)
     .map(r => ({ pwm: r.pwm, speedCmS: r.cm / T }));

    const fit = RealismModel.calibrateDrive(runs);
    if (!fit) { setRes('⚠️ ต้องกรอกระยะอย่างน้อย 2 ความเร็ว', 'var(--red,#ef4444)'); return; }

    // ใช้ค่ากับ physics instance ปัจจุบัน
    const p = _sim?.physics;
    const cmPerCell = _sim?._cmPerCell || 30;
    if (p) {
      p.MAX_SPD        = Math.max(0.5, fit.VmaxCmS / cmPerCell);
      p.MOTOR_DEADBAND = Math.max(0, fit.deadbandPct);
    }
    RealismModel.setParams({ deadband: Math.max(0, fit.deadbandPct) });

    const c = fit.confidence;
    const cColor = c >= 85 ? 'var(--green)' : c >= 60 ? 'var(--yellow,#eab308)' : 'var(--red,#ef4444)';
    setRes(
      `✓ Vmax <b>${fit.VmaxCmS.toFixed(0)}</b> cm/s · deadband <b>${fit.deadbandPct.toFixed(0)}%</b> · ` +
      `<b style="color:${cColor}">Confidence ${c.toFixed(0)}%</b>`
    );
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
    // ── Sim-to-Real fidelity (RealismModel: IR noise + deadband + battery) ──
    if (typeof RealismModel !== 'undefined') {
      const fm = RealismModel.setLevel(_cfg.fidelity);
      p.MOTOR_DEADBAND = fm.deadband || 0;
      if (!fm.battery) p.batteryFactor = 1;   // ปิดแบต → ความเร็วเต็มเสมอ
    }
  }

  /** เรียกหลัง Physics ถูก new ใหม่ (เช่น changeBoard, loadImageMap) */
  function reApply() {
    if (_sim?.physics) _applyToPhysics();
  }

  function _save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(_cfg)); } catch(e) {}
  }

  return {
    init, open, close, reApply,
    setNoise, setBiasL, setBiasR, setBrake, resetBias,
    setFidelity, runCalibration,
  };
})();
