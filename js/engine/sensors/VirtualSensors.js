/* ============================================================
 *  VirtualSensors.js — Virtual Sensor Library
 *
 *  จำลองเซ็นเซอร์จริงที่ใช้ในหุ่นยนต์แข่งขัน:
 *
 *  GyroSensor    — IMU / gyroscope (บอกมุม yaw)
 *  EncoderSensor — wheel encoder (บอก tick / ระยะทาง)
 *  TOFSensor     — Time-of-Flight distance (VL53L0X, HC-SR04)
 *  ColorSensor   — color zone detector (TCS3200, APDS-9960)
 *
 *  ทุก class ใช้ Physics และ Raycaster จาก engine/
 *  เรียกผ่าน exec.js virtual function เช่น gyroRead(), tofFront()
 * ============================================================ */

// ─────────────────────────────────────────────────────────────
//  GyroSensor — จำลอง IMU Gyroscope
//  ให้ค่า yaw angle (องศา หรือ เรเดียน)
//  มี drift และ noise เหมือนของจริง
// ─────────────────────────────────────────────────────────────
class GyroSensor {

  /**
   * @param {Object} opts
   *   drift      : rad/sec  (คลาดเคลื่อนสะสม เหมือน gyro จริง)
   *   noise      : rad/tick (noise random ต่อ step)
   *   updateRate : Hz       (ความถี่อัปเดต เช่น 100 Hz)
   */
  constructor(opts = {}) {
    this.drift      = opts.drift      ?? 0.0008;  // ~2.75°/min (typical MEMS)
    this.noise      = opts.noise      ?? 0.0003;  // noise/tick
    this.updateRate = opts.updateRate ?? 100;     // Hz

    this._angle     = 0;      // rad (สะสมจากเริ่มต้น)
    this._zeroAngle = 0;      // ค่า zero reference
    // drift ทิศทางคงที่ตลอดชีวิต sensor (เหมือน gyro จริง — constant bias ไม่ใช่ random walk)
    this._driftSign = Math.random() > 0.5 ? 1 : -1;
  }

  /** เรียกใน physics step ทุก tick */
  update(angularVelocity, dtSec) {
    const drift = this.drift * dtSec * this._driftSign;  // bias ทิศเดียวสะสม
    const noise = (Math.random() - 0.5) * this.noise;
    this._angle += (angularVelocity + drift) * dtSec + noise;
  }

  /** อ่านมุม yaw (เรเดียน) — ค่าสะสมจาก reset() */
  readRad() {
    return this._angle - this._zeroAngle;
  }

  /** อ่านมุม yaw (องศา) — เหมือน gyroRead() ใน ANT-S2 */
  readDeg() {
    return (this.readRad() * 180 / Math.PI);
  }

  /** รีเซ็ต zero reference (gyroZero() ใน ANT-S2) */
  zero() { this._zeroAngle = this._angle; }

  reset() { this._angle = 0; this._zeroAngle = 0; }
}


// ─────────────────────────────────────────────────────────────
//  EncoderSensor — จำลอง Wheel Encoder
//  นับ tick ตาม motor revolution
//  ใช้คำนวณระยะทาง / odometry
// ─────────────────────────────────────────────────────────────
class EncoderSensor {

  /**
   * @param {Object} opts
   *   ticksPerRev  : encoder ticks ต่อ 1 รอบล้อ (default 360)
   *   wheelRadius  : รัศมีล้อ (cell units) ≈ 3.2cm = 0.107 cell
   *   noise        : จำนวน tick ที่อาจหายได้ต่อ 100 tick (slip)
   */
  constructor(opts = {}) {
    this.ticksPerRev = opts.ticksPerRev ?? 360;
    this.wheelRadius = opts.wheelRadius ?? 0.107;  // ~3.2 cm
    this.slipRate    = opts.slipRate    ?? 0.002;  // 0.2% slip

    this._leftTicks  = 0;
    this._rightTicks = 0;
  }

  /** เรียกใน physics step ทุก tick
   * @param {number} m1, m2 - motor power (-100 to 100)
   * @param {number} maxSpd - MAX_SPD จาก Physics
   * @param {number} dtSec  - time step
   */
  update(m1, m2, maxSpd, dtSec) {
    const circumference = 2 * Math.PI * this.wheelRadius; // cell units/rev
    const vl = (m1 / 100) * maxSpd * dtSec;  // distance traveled (cell)
    const vr = (m2 / 100) * maxSpd * dtSec;

    const slip = () => 1 - this.slipRate * Math.random();
    this._leftTicks  += (vl / circumference) * this.ticksPerRev * slip();
    this._rightTicks += (vr / circumference) * this.ticksPerRev * slip();
  }

  /** อ่าน tick ล้อซ้าย */
  readLeft()  { return Math.round(this._leftTicks);  }

  /** อ่าน tick ล้อขวา */
  readRight() { return Math.round(this._rightTicks); }

  /** ระยะทางที่ล้อซ้ายเดินทาง (cm) */
  distLeftCm()  { return (this._leftTicks  / this.ticksPerRev) * 2 * Math.PI * this.wheelRadius * 30; }

  /** ระยะทางที่ล้อขวาเดินทาง (cm) */
  distRightCm() { return (this._rightTicks / this.ticksPerRev) * 2 * Math.PI * this.wheelRadius * 30; }

  /** ระยะทางเฉลี่ย (cm) */
  distCm() { return (this.distLeftCm() + this.distRightCm()) / 2; }

  reset() { this._leftTicks = 0; this._rightTicks = 0; }
}


// ─────────────────────────────────────────────────────────────
//  TOFSensor — Time-of-Flight Distance Sensor
//  จำลอง VL53L0X / VL53L1X / HC-SR04
//  ใช้ Raycaster ยิง ray หาระยะ
// ─────────────────────────────────────────────────────────────
class TOFSensor {

  /**
   * @param {Raycaster} raycaster
   * @param {Object} opts
   *   angleOffset : มุมออฟเซตจากหัวหุ่น (rad)
   *                 0=หน้า, -PI/2=ซ้าย, PI/2=ขวา, PI=หลัง
   *   maxRange    : cm (default 200 cm)
   *   noise       : cm (standard deviation ของ noise)
   *   delay       : ms (response time เหมือนของจริง)
   */
  constructor(raycaster, opts = {}) {
    this.raycaster   = raycaster;
    this.angleOffset = opts.angleOffset ?? 0;
    this.maxRange    = opts.maxRange    ?? 200;   // cm
    this.noise       = opts.noise       ?? 0.5;   // cm
    this._delay      = opts.delay       ?? 30;    // ms (HC-SR04 ~60ms, VL53L0X ~30ms)

    this._lastReading = this.maxRange;
    this._lastReadMs  = -this._delay;  // ให้ call แรกอ่านค่าจริงทันที (ไม่ return cache)
  }

  /**
   * อ่านค่า distance (cm) — เหมือน sonar.ping_cm() หรือ sensor.readRangeSingleMillimeters()
   * @param {Object} robot   - {x, y, dir}
   * @param {number} nowMs   - เวลาปัจจุบัน (ms) — ใช้จำลอง response delay
   */
  readCm(robot, nowMs = 0) {
    // จำลอง response delay (ให้ค่าเก่าถ้ายังไม่ถึงเวลา)
    if (nowMs - this._lastReadMs < this._delay) return this._lastReading;
    this._lastReadMs = nowMs;

    const angle  = robot.dir + this.angleOffset;
    const result = this.raycaster.cast(robot.x, robot.y, angle);
    const raw    = Math.min(result.distCm, this.maxRange);
    const noisy  = raw + (Math.random() - 0.5) * this.noise * 2;
    this._lastReading = Math.max(0, Math.min(this.maxRange, noisy));
    return Math.round(this._lastReading);
  }

  readMm(robot, nowMs = 0) { return this.readCm(robot, nowMs) * 10; }

  /** รีเซ็ต delay cache (เรียกตอน sim.reset() เพื่อให้ call แรกหลัง reset อ่านค่าใหม่ทันที) */
  reset() {
    this._lastReading = this.maxRange;
    this._lastReadMs  = -this._delay;
  }
}


// ─────────────────────────────────────────────────────────────
//  ColorSensor — Color Zone Detector
//  จำลอง TCS3200 / APDS-9960 / OPT101
//  ตรวจ color zone ใน World.zones
// ─────────────────────────────────────────────────────────────
class ColorSensor {

  /**
   * @param {World} world
   * @param {Object} opts
   *   fwdOffset  : ระยะด้านหน้าหุ่น (cell) — ตำแหน่งเซ็นเซอร์ (default 0.3)
   *   noise      : โอกาสอ่านผิด (0.0 - 1.0)
   */
  constructor(world, opts = {}) {
    this.world     = world;
    this.fwdOffset = opts.fwdOffset ?? 0.30;
    this.noise     = opts.noise     ?? 0.0;
  }

  /**
   * อ่านสี ณ ตำแหน่งเซ็นเซอร์ (ด้านหน้าหุ่น)
   * @returns {string} ชื่อสี: 'white'|'black'|'red'|'green'|'blue'|'yellow'|...
   *   (ตรงกับ zone.color ที่ตั้งไว้ใน World)
   */
  read(robot) {
    if (Math.random() < this.noise) return this._randomColor();

    const sx = robot.x + this.fwdOffset * Math.cos(robot.dir);
    const sy = robot.y + this.fwdOffset * Math.sin(robot.dir);

    // เช็ค zone ก่อน (zone สำคัญกว่าเส้น เพราะนักเรียนต้องตรวจจับ drop zone / checkpoint)
    const zone = this.world.getZoneAt(sx, sy);
    // คืน zone.color ถ้ามี (ตรงกับ readRGBC table) — fallback เป็น zone.type
    if (zone) return zone.color || zone.type;

    // เช็ค line track (สีดำ) ถ้าไม่อยู่ใน zone
    if (this.world.isOnLine(sx, sy)) return 'black';

    return 'white';
  }

  /** อ่านสี RGBC เหมือน TCS34725 — คืน {r,g,b,c} สเกล 0-1000 (สำหรับสนามโซน/เส้น) */
  readRGBC(robot) {
    const color = this.read(robot);
    // ค่าอ้างอิง 0-255 ต่อช่อง แล้ว map เป็น 0-1000
    const table = {
      white:      [255, 255, 255], black:      [0,   0,   0  ],
      red:        [220, 50,  50  ], green:      [50,  200, 50 ],
      blue:       [50,  50,  220 ], yellow:     [230, 200, 0  ],
      start:      [100, 180, 255 ], finish:     [100, 255, 140],
      danger:     [255, 80,  80  ],
      checkpoint: [255, 200, 50  ], // สีเหลืองทอง (checkpoint zone)
      bonus:      [200, 100, 255 ], // สีม่วง (bonus zone)
      zone:       [180, 180, 180 ], // สีเทา (zone ทั่วไป)
    };
    const [r8, g8, b8] = table[color] || [128, 128, 128];
    const M = (v) => Math.round(v / 255 * 1000);   // 0-255 → 0-1000
    const r = M(r8), g = M(g8), b = M(b8);
    // clear = ความสว่างรวม (เฉลี่ยถ่วงน้ำหนักแบบที่ตามนุษย์รับรู้)
    const c = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    return { r, g, b, c };
  }

  _randomColor() {
    return ['white', 'black', 'red', 'green', 'blue'][Math.floor(Math.random() * 5)];
  }
}


// ─────────────────────────────────────────────────────────────
//  SensorHub — รวม Virtual Sensors ทั้งหมดใน 1 object
//  ใช้ใน RobotSim เป็น this.sensors
// ─────────────────────────────────────────────────────────────
class SensorHub {

  constructor(world, raycaster, opts = {}) {
    this.gyro    = new GyroSensor(opts.gyro);
    this.encoder = new EncoderSensor(opts.encoder);
    this.color   = new ColorSensor(world, opts.color);

    // TOF เซ็นเซอร์ 4 ทิศ (สามารถเพิ่ม/ลดได้)
    this.tofFront = new TOFSensor(raycaster, { angleOffset:  0,          ...(opts.tofFront || {}) });
    this.tofLeft  = new TOFSensor(raycaster, { angleOffset: -Math.PI/2,  ...(opts.tofLeft  || {}) });
    this.tofRight = new TOFSensor(raycaster, { angleOffset:  Math.PI/2,  ...(opts.tofRight || {}) });
    this.tofBack  = new TOFSensor(raycaster, { angleOffset:  Math.PI,    ...(opts.tofBack  || {}) });
  }

  /** เรียกทุก physics step เพื่ออัปเดตสถานะเซ็นเซอร์ */
  update(robot, physics, dtSec) {
    this.gyro.update(physics.angularVelocity, dtSec);
    this.encoder.update(robot.m1, robot.m2, physics.MAX_SPD, dtSec);
  }

  reset() {
    this.gyro.reset();
    this.encoder.reset();
    // reset TOF delay cache ด้วย — ป้องกันอ่านค่าเก่าหลัง sim.reset()
    this.tofFront.reset();
    this.tofLeft.reset();
    this.tofRight.reset();
    this.tofBack.reset();
  }

  /** debug snapshot สำหรับ DebugPanel */
  snapshot(robot, nowMs = 0) {
    return {
      gyro_deg    : this.gyro.readDeg().toFixed(1),
      enc_left    : this.encoder.readLeft(),
      enc_right   : this.encoder.readRight(),
      dist_cm     : this.encoder.distCm().toFixed(1),
      tof_front   : this.tofFront.readCm(robot, nowMs),
      tof_left    : this.tofLeft.readCm(robot, nowMs),
      tof_right   : this.tofRight.readCm(robot, nowMs),
      color       : this.color.read(robot),
    };
  }
}
