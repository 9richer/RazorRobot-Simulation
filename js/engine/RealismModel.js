/* ============================================================
 *  RealismModel.js — Sim-to-Real Fidelity Model
 *
 *  หัวใจของ "ฝาแฝดดิจิทัล" — ทำให้ผลในซิมตรงกับหุ่นจริงพอจะซ้อมแข่งได้
 *
 *  รวมโมเดลทางกายภาพที่ของเดิมยังขาด:
 *    • IR sensor noise / dropout / ADC quantization  (เซนเซอร์เดินตามเส้น)
 *    • Motor deadband                                (PWM ต่ำ ๆ มอเตอร์ไม่หมุน)
 *    • Battery sag                                   (แรงดันตก → หุ่นช้าลงตามเวลา/โหลด)
 *  พร้อม:
 *    • Seedable RNG  — noise เกิดซ้ำได้เป๊ะ (ปูทางสู่ replay / การให้คะแนน)
 *    • Calibration   — fit ค่าฟิสิกส์จากการวัดหุ่นจริง + คำนวณ "Confidence %"
 *
 *  ออกแบบให้:
 *    - บริสุทธิ์/ทดสอบได้ (pure functions แยกจาก stateful facade)
 *    - ทำงานทั้งใน browser (global RealismModel) และ Node (module.exports → unit test)
 *    - ค่า default = ระดับ 'ideal' → ไม่มี noise/deadband/battery
 *      เปิดมาพฤติกรรมเหมือนเดิมเป๊ะ (opt-in เท่านั้น ไม่ทำของเก่าพัง)
 * ============================================================ */

(function (root, factory) {
  const mod = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = mod; // Node
  root.RealismModel = mod;                                                   // Browser
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ══════════════════════════════════════════════════════════
  //  PURE: Seedable RNG (mulberry32) — deterministic noise
  // ══════════════════════════════════════════════════════════
  /** สร้าง RNG ที่กำหนด seed ได้ → ลำดับสุ่มเดิมทุกครั้ง (จำเป็นต่อ replay/grading) */
  function makeRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return function rng() {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Gaussian (Box–Muller) จาก uniform rng — คืนค่า ~N(0,1) */
  function gaussian(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();   // กัน log(0)
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ══════════════════════════════════════════════════════════
  //  Fidelity presets — ชุดพารามิเตอร์ความสมจริง
  // ══════════════════════════════════════════════════════════
  //  irNoiseSd : ส่วนเบี่ยงเบนมาตรฐานของ noise IR (สเกล analog 0-1023)
  //  irDropout : โอกาสที่เซนเซอร์ "มองไม่เห็นเส้น" ต่อการอ่าน (0..1)
  //  adcStep   : ขั้น quantization (จำลอง ADC + สัญญาณรบกวนเป็นขั้น)
  //  deadband  : PWM% ต่ำกว่านี้มอเตอร์ไม่หมุน (แรงเสียดทานสถิต)
  //  battery   : เปิดโมเดลแบตหรือไม่
  //  batterySagK : ความลึกของ sag เมื่อแบตหมดประจุ (0..1)
  const PRESETS = {
    ideal: {
      label: 'Ideal', desc: 'ไร้ความรบกวน — เหมาะกับการเรียน logic',
      irNoiseSd: 0, irDropout: 0, adcStep: 1,
      deadband: 0, battery: false, batterySagK: 0,
    },
    competition: {
      label: 'Competition', desc: 'สนามแข่งคุณภาพดี — รบกวนน้อย',
      irNoiseSd: 4, irDropout: 0.001, adcStep: 2,
      deadband: 4, battery: true, batterySagK: 0.05,
    },
    realistic: {
      label: 'Realistic', desc: 'เหมือนหุ่นจริงในห้องเรียน',
      irNoiseSd: 9, irDropout: 0.004, adcStep: 4,
      deadband: 7, battery: true, batterySagK: 0.10,
    },
  };

  // ══════════════════════════════════════════════════════════
  //  PURE: IR sensor noise
  // ══════════════════════════════════════════════════════════
  /**
   * เพิ่ม noise ให้ค่าอ่าน IR ดิบ (0-1023)
   * @param {number} raw    ค่าอ่านในอุดมคติ 0-1023 (ต่ำ=ดำ/เส้น, สูง=ขาว)
   * @param {object} p      พารามิเตอร์ fidelity ({irNoiseSd, irDropout, adcStep})
   * @param {function} rng  ฟังก์ชันสุ่ม 0..1 (ใส่เพื่อ determinism)
   * @returns {number}      ค่าอ่านมี noise 0-1023 (จำนวนเต็ม)
   */
  function noisyIr(raw, p, rng) {
    raw = Math.max(0, Math.min(1023, raw));
    if (!p) return Math.round(raw);
    const r = rng || Math.random;
    let v = raw;

    // dropout — เซนเซอร์พลาด มองไม่เห็นเส้นชั่วขณะ (ดีดไปทางพื้นสว่าง)
    if (p.irDropout > 0 && r() < p.irDropout) {
      v = Math.max(raw, 850 + (r() - 0.5) * 120);
    } else if (p.irNoiseSd > 0) {
      v = raw + gaussian(r) * p.irNoiseSd;
    }

    // ADC quantization (จำลองสัญญาณเป็นขั้น)
    if (p.adcStep > 1) v = Math.round(v / p.adcStep) * p.adcStep;

    return Math.max(0, Math.min(1023, Math.round(v)));
  }

  // ══════════════════════════════════════════════════════════
  //  PURE: Motor deadband
  // ══════════════════════════════════════════════════════════
  /**
   * จำลองแรงเสียดทานสถิต: PWM ต่ำกว่า deadband → ไม่หมุน
   * เหนือ deadband → rescale ช่วง [db..100] เป็น [0..100] แบบต่อเนื่อง
   * (db→0, 100→100) เหมือนการ map ของมอเตอร์จริง
   * @param {number} pwm  -100..100
   * @param {number} db   deadband % (0 = ปิด)
   */
  function applyDeadband(pwm, db) {
    if (!db || db <= 0) return pwm;
    const a = Math.abs(pwm);
    if (a <= db) return 0;
    const scaled = ((a - db) / (100 - db)) * 100;
    return (pwm < 0 ? -1 : 1) * scaled;
  }

  // ══════════════════════════════════════════════════════════
  //  Battery model — แรงดันตกตามประจุ + โหลด
  // ══════════════════════════════════════════════════════════
  class Battery {
    /**
     * @param {object} o  { nominalV, capacity_mAh, sagK, drainK, internalRk, floorRatio }
     */
    constructor(o = {}) {
      this.nominalV     = o.nominalV     ?? 7.4;
      this.capacity_mAh = o.capacity_mAh ?? 1300;
      this.sagK         = o.sagK         ?? 0.10;  // ลึกของ sag เมื่อ charge→0
      this.drainK       = o.drainK       ?? 1.0;   // ตัวคูณอัตรา drain
      this.internalRk   = o.internalRk   ?? 0.04;  // แรงดันตกใต้โหลด (สัดส่วน)
      this.floorRatio   = o.floorRatio   ?? 0.60;  // แรงดันต่ำสุด = nominalV × ratio
      this.reset();
    }

    reset() {
      this.charge   = 1;               // 0..1
      this._voltage = this.nominalV;
    }

    /**
     * เดินโมเดล 1 step
     * @param {number} load   โหลดมอเตอร์รวม 0..1 (เช่น (|m1|+|m2|)/200)
     * @param {number} dtSec  sim-time step (วินาที)
     */
    drain(load, dtSec) {
      load = Math.max(0, Math.min(1, load));
      // เวลาให้ประจุหมดเมื่อวิ่งเต็มโหลดต่อเนื่อง (สเกลตามความจุ)
      const fullDrainSec = (this.capacity_mAh / 1300) * 600 / Math.max(1e-3, this.drainK);
      this.charge = Math.max(0, this.charge - (load * dtSec) / fullDrainSec);

      // open-circuit voltage ลดตามประจุ (เส้นโค้งเชิงเส้นแบบง่าย)
      const ocv = this.nominalV * (1 - this.sagK * (1 - this.charge));
      // sag ใต้โหลด (internal resistance) — ฟลอร์มอเตอร์ทั้งคู่ = แรงดันตกชั่วขณะ
      const loadSag = this.nominalV * this.internalRk * load;
      this._voltage = Math.max(this.nominalV * this.floorRatio, ocv - loadSag);
    }

    /** ตัวคูณความเร็ว 0..1 (แรงดันปัจจุบัน ÷ แรงดันปกติ) */
    factor() { return this._voltage / this.nominalV; }

    get voltage() { return this._voltage; }
  }

  // ══════════════════════════════════════════════════════════
  //  PURE: Calibration — fit ค่าฟิสิกส์จากการวัดหุ่นจริง
  // ══════════════════════════════════════════════════════════
  /**
   * Fit ความเร็วสูงสุด (ที่ 100%) + deadband จากการวิ่งตรงหลายความเร็ว
   *   fit เชิงเส้น: speed = a·pwm + b
   *     • VmaxCmS    = speed ที่ pwm=100 = a·100 + b   (ความเร็วสูงสุดจริง)
   *     • deadbandPct = จุดตัดศูนย์ = -b/a              (PWM ที่ล้อเริ่มหมุน)
   *   ค่านี้สอดคล้องกับ Physics.applyDeadband (rescale db..100 → 0..100):
   *     speed(100)=Vmax, speed(db)=0 → ตรงกับเส้น fit เป๊ะ
   *   confidence = R² ของการ fit (ความสอดคล้องของข้อมูล)
   *
   * @param {Array<{pwm:number, speedCmS:number}>} runs
   *        แต่ละรายการ: pwm (%) และความเร็ววัดได้ (cm/s = ระยะ/เวลา)
   * @returns {null | {VmaxCmS, slopeCmSPerPct, deadbandPct, confidence, r2, points}}
   */
  function calibrateDrive(runs) {
    const pts = (runs || []).filter(r => r && r.speedCmS > 1e-3 && r.pwm > 0);
    if (pts.length < 2) return null;

    const n = pts.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const r of pts) { sx += r.pwm; sy += r.speedCmS; sxx += r.pwm * r.pwm; sxy += r.pwm * r.speedCmS; }
    const denom = n * sxx - sx * sx;
    const a = denom !== 0 ? (n * sxy - sx * sy) / denom : 0;
    const b = (sy - a * sx) / n;

    const VmaxCmS     = a * 100 + b;                              // ความเร็วที่ 100%
    const deadbandPct = a > 1e-6 ? Math.max(0, Math.min(100, -b / a)) : 0;

    // R² → confidence
    const meanY = sy / n;
    let ssRes = 0, ssTot = 0;
    for (const r of pts) {
      const pred = a * r.pwm + b;
      ssRes += (r.speedCmS - pred) ** 2;
      ssTot += (r.speedCmS - meanY) ** 2;
    }
    const r2 = ssTot > 1e-9 ? 1 - ssRes / ssTot : 1;
    return {
      VmaxCmS, slopeCmSPerPct: a, deadbandPct,
      confidence: Math.max(0, Math.min(100, r2 * 100)),
      r2, points: n,
    };
  }

  /**
   * Fit wheelbase จากการหมุนอยู่กับที่ setMotors(p, -p)
   *   angular = 2·(pwm/100)·Vcell / WB   (rad/s)  →  WB = 2·v / angular
   *   confidence จากความสม่ำเสมอ (1 - CV)
   *
   * @param {Array<{pwm:number, spinDegPerSec:number}>} turns
   * @param {number} VmaxCellS  Vmax ในหน่วย cell/s (= VmaxCmS / cmPerCell)
   * @returns {null | {wheelbaseCell, confidence, points}}
   */
  function calibrateWheelbase(turns, VmaxCellS) {
    const est = (turns || [])
      .filter(t => t && t.spinDegPerSec > 1e-2 && t.pwm > 0)
      .map(t => {
        const v       = (t.pwm / 100) * VmaxCellS;       // cell/s ต่อล้อ
        const angRadS = (t.spinDegPerSec * Math.PI) / 180;
        return (2 * v) / angRadS;                         // wheelbase (cell)
      })
      .filter(w => Number.isFinite(w) && w > 0);
    if (!est.length) return null;

    const mean = est.reduce((p, c) => p + c, 0) / est.length;
    const sd   = Math.sqrt(est.reduce((p, c) => p + (c - mean) ** 2, 0) / est.length);
    const cv   = mean > 0 ? sd / mean : 1;
    return {
      wheelbaseCell: mean,
      confidence: Math.max(0, Math.min(100, (1 - cv) * 100)),
      points: est.length,
    };
  }

  // ══════════════════════════════════════════════════════════
  //  STATEFUL FACADE — ตัวที่ sim/Physics เรียกใช้
  // ══════════════════════════════════════════════════════════
  let _levelName = 'ideal';
  let _active    = { ...PRESETS.ideal };
  let _seed      = 12345;
  let _rng       = makeRng(_seed);
  let _battery   = new Battery();

  /** เปลี่ยนระดับ fidelity — คืน params ที่ active */
  function setLevel(name) {
    if (!PRESETS[name]) name = 'ideal';
    _levelName = name;
    _active = { ...PRESETS[name] };
    _battery.sagK = _active.batterySagK;
    return _active;
  }

  /** override บางพารามิเตอร์ (เช่น ผลจาก calibration) */
  function setParams(partial) {
    Object.assign(_active, partial || {});
    if (partial && partial.batterySagK != null) _battery.sagK = partial.batterySagK;
    return _active;
  }

  /** ตั้งค่าสเปกแบต (จาก ComponentLibrary / robot model) */
  function configureBattery(specs) {
    if (!specs) return;
    if (specs.nominalV     != null) _battery.nominalV     = specs.nominalV;
    if (specs.capacity_mAh != null) _battery.capacity_mAh = specs.capacity_mAh;
    _battery.reset();
  }

  /** ตั้ง seed ของ RNG (เรียกก่อนเริ่ม run เพื่อให้ noise ซ้ำได้) */
  function reseed(seed) {
    _seed = (seed != null) ? (seed >>> 0) : _seed;
    _rng  = makeRng(_seed);
  }

  /** รีเซ็ตสำหรับ run ใหม่: แบตเต็ม + RNG กลับ seed เดิม (deterministic) */
  function resetRun() {
    _battery.reset();
    _rng = makeRng(_seed);
  }

  /** facade: เพิ่ม noise IR ตามระดับที่ active */
  function noisyIrActive(raw) { return noisyIr(raw, _active, _rng); }

  return {
    // metadata / presets
    PRESETS,
    get level()   { return _levelName; },
    get active()  { return _active; },
    get battery() { return _battery; },
    get rng()     { return _rng; },

    // control
    setLevel, setParams, configureBattery, reseed, resetRun,

    // pure helpers (ทดสอบได้ตรง ๆ)
    makeRng, gaussian, noisyIr, applyDeadband,
    calibrateDrive, calibrateWheelbase, Battery,

    // stateful facade ที่ sim ใช้
    noisyIrActive,
  };
});
