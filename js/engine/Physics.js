/* ============================================================
 *  Physics.js — Differential Drive Robot Physics
 *
 *  ปรับปรุงจาก sim.js _advance() เดิม โดยเพิ่ม:
 *  • Inertia / momentum (velocity smoothing)
 *  • Wall collision (line segment vs circle)
 *  • Obstacle collision (AABB vs circle)
 *  • Angular inertia
 *  • Velocity damping / friction
 * ============================================================ */

class Physics {

  /**
   * @param {World} world  - world object (walls, obstacles)
   * @param {Object} opts  - physics parameters (optional)
   */
  constructor(world, opts = {}) {
    this.world = world;

    // ── Robot physical constants ───────────────────────────
    this.WHEELBASE  = opts.wheelbase  ?? 0.6;   // ระยะห่างล้อ (cell units) ≈ 18 cm
    this.MAX_SPD    = opts.maxSpeed   ?? 4.5;   // max speed (cells/sec) ที่ 100%
    this.ROBOT_R    = opts.robotR     ?? 0.38;  // radius หุ่น (cell units) ≈ 11.4 cm

    // ── Motor asymmetry (จำลองรอบตกซ้าย/ขวาของมอเตอร์จริง) ──
    this.MOTOR_BIAS_L = opts.motorBiasL ?? 1.0;  // ตัวคูณมอเตอร์ซ้าย (1.0 = ปกติ)
    this.MOTOR_BIAS_R = opts.motorBiasR ?? 1.0;  // ตัวคูณมอเตอร์ขวา

    // ── Motor jitter / noise (จำลองรอบสวิง) ─────────────────
    // 0=ไม่มี  0.02=น้อย  0.05=ปานกลาง  0.10=มาก
    this.MOTOR_NOISE  = opts.motorNoise  ?? 0;
    this._noiseL = 0;   // smoothed running noise left  [-1..1]
    this._noiseR = 0;   // smoothed running noise right [-1..1]

    // ── Sim-to-Real fidelity hooks (ตั้งโดย RealismModel/RealismSettings) ──
    //   default = 0 / 1 → ไม่เปลี่ยนพฤติกรรมเดิม (opt-in เท่านั้น)
    this.MOTOR_DEADBAND = opts.motorDeadband ?? 0;  // PWM% ต่ำกว่านี้ล้อไม่หมุน (แรงเสียดทานสถิต)
    this.batteryFactor  = 1;                         // 0..1 ตัวคูณความเร็วจากแรงดันแบต

    // ── Inertia parameters ─────────────────────────────────
    // 0 = ไม่มี lag, 1 = lag สูงสุด (ไม่เคลื่อน)
    this.LINEAR_INERTIA  = opts.linearInertia  ?? 0.04;  // ความเฉื่อยเชิงเส้น (ต่ำ=ตอบไว ระยะตรงเวลา)
    this.ANGULAR_INERTIA = opts.angularInertia ?? 0.03;  // ความเฉื่อยเชิงมุม

    // ── Friction / damping ─────────────────────────────────
    // ค่า velocity ลดลงเมื่อมอเตอร์หยุด (0.0=หยุดทันที, 1.0=ไม่มีแรงเสียดทาน)
    this.LINEAR_FRICTION  = opts.linearFriction  ?? 0.88;
    this.ANGULAR_FRICTION = opts.angularFriction  ?? 0.82;

    // ── Collision response ─────────────────────────────────
    this.WALL_BOUNCE    = opts.wallBounce    ?? 0.15;  // ความเด้งเมื่อชนกำแพง (0=ดูด, 1=เด้งสมบูรณ์)
    this.COLLISION_DAMP = opts.collisionDamp ?? 0.35;  // velocity damping หลังชน
    this._cmPerCell     = opts.cmPerCell     ?? 30;    // cm ต่อ cell (สำหรับ speedCmPerSec)

    // ── Internal velocity state (smoothed) ─────────────────
    this._vLinear  = 0;  // cells/sec
    this._vAngular = 0;  // rad/sec
  }

  // ── Main advance step ──────────────────────────────────────
  /**
   * อัปเดต robot state ไป 1 step
   * @param {Object} robot  - {x, y, dir, m1, m2} (แก้ in-place)
   * @param {number} dtSec  - time step (seconds)
   */
  advance(robot, dtSec) {

    // 1. คำนวณ velocity เป้าหมายจากมอเตอร์ (+ smoothed noise)
    if (this.MOTOR_NOISE > 0) {
      // random walk ที่ decay เพื่อให้รอบสวิงค่อยๆ เปลี่ยน ไม่กระตุกทุก frame
      this._noiseL = Math.max(-1, Math.min(1, this._noiseL * 0.78 + (Math.random() - 0.5) * 0.44));
      this._noiseR = Math.max(-1, Math.min(1, this._noiseR * 0.78 + (Math.random() - 0.5) * 0.44));
    } else {
      this._noiseL = this._noiseR = 0;
    }
    // deadband: PWM ต่ำกว่าเกณฑ์ → ล้อไม่หมุน (ใช้ RealismModel ถ้ามี, ไม่งั้น identity)
    const _db = this.MOTOR_DEADBAND;
    const _m1 = (_db > 0 && typeof RealismModel !== 'undefined') ? RealismModel.applyDeadband(robot.m1, _db) : robot.m1;
    const _m2 = (_db > 0 && typeof RealismModel !== 'undefined') ? RealismModel.applyDeadband(robot.m2, _db) : robot.m2;
    const _bf = this.batteryFactor;  // ตัวคูณความเร็วจากแบต (1 = เต็ม)
    const v1 = (_m1 / 100) * this.MAX_SPD * _bf * this.MOTOR_BIAS_L * (1 + this.MOTOR_NOISE * this._noiseL);
    const v2 = (_m2 / 100) * this.MAX_SPD * _bf * this.MOTOR_BIAS_R * (1 + this.MOTOR_NOISE * this._noiseR);
    const targetLinear  = (v1 + v2) / 2;
    const targetAngular = (v1 - v2) / this.WHEELBASE; // ซ้ายเร็ว → หมุนขวา

    // 2. Smooth velocity ด้วย inertia (dt-aware: สเกล friction / lerp ตาม dtSec)
    //    ป้องกัน physics drift เมื่อ speedFactor สูง (dtSec ใหญ่)
    //    อ้างอิง: decay_per_step = FRICTION^(dtSec*60), lerp_factor = 1 - INERTIA^(dtSec*60)
    const _linFric = Math.pow(this.LINEAR_FRICTION,  dtSec * 60);
    const _angFric = Math.pow(this.ANGULAR_FRICTION, dtSec * 60);
    const _linLerp = 1 - Math.pow(this.LINEAR_INERTIA,  dtSec * 60);
    const _angLerp = 1 - Math.pow(this.ANGULAR_INERTIA, dtSec * 60);

    if (Math.abs(targetLinear) < 0.001) {
      // มอเตอร์หยุด → friction (dt-aware)
      this._vLinear *= _linFric;
    } else {
      this._vLinear = Physics._lerp(this._vLinear, targetLinear, _linLerp);
    }

    if (Math.abs(targetAngular) < 0.001) {
      this._vAngular *= _angFric;
    } else {
      this._vAngular = Physics._lerp(this._vAngular, targetAngular, _angLerp);
    }

    // ปัดค่าเล็กมากให้เป็น 0 (ป้องกัน drift ไม่สิ้นสุด)
    if (Math.abs(this._vLinear)  < 0.001) this._vLinear  = 0;
    if (Math.abs(this._vAngular) < 0.001) this._vAngular = 0;

    // 3. อัปเดต heading (ก่อน position เพื่อให้เลี้ยวถูกทิศ)
    robot.dir += this._vAngular * dtSec;

    // 4. คำนวณ position ใหม่
    const nx = robot.x + this._vLinear * Math.cos(robot.dir) * dtSec;
    const ny = robot.y + this._vLinear * Math.sin(robot.dir) * dtSec;

    // 5. Collision detection & resolution
    const [rx, ry] = this._resolveCollisions(robot.x, robot.y, nx, ny);
    robot.x = rx;
    robot.y = ry;
  }

  // ── Collision Resolution ───────────────────────────────────
  _resolveCollisions(ox, oy, nx, ny) {
    let rx = nx, ry = ny;
    const R = this.ROBOT_R;

    // 5a. World boundary (clamp — หยุดที่ขอบ ไม่กระดอน)
    const { COLS, ROWS } = this.world;
    if (rx < R)       { rx = R;       this._vLinear = 0; this._vAngular *= 0.5; }
    if (rx > COLS-R)  { rx = COLS-R;  this._vLinear = 0; this._vAngular *= 0.5; }
    if (ry < R)       { ry = R;       this._vLinear = 0; this._vAngular *= 0.5; }
    if (ry > ROWS-R)  { ry = ROWS-R;  this._vLinear = 0; this._vAngular *= 0.5; }

    // 5b. Wall collisions (line segment vs circle)
    for (const wall of this.world.walls) {
      const halfT = (wall.thickness ?? 0.07) / 2 + R;
      const [px, py] = Physics._closestPointOnSegment(
        rx, ry, wall.x1, wall.y1, wall.x2, wall.y2
      );
      const dist = Math.hypot(rx - px, ry - py);
      if (dist < halfT && dist > 1e-6) {
        const pushX = (rx - px) / dist;
        const pushY = (ry - py) / dist;
        const pen   = halfT - dist;
        rx += pushX * pen;
        ry += pushY * pen;
        this._vLinear  *= this.COLLISION_DAMP;
        this._vAngular *= this.COLLISION_DAMP;
      }
    }

    // 5c. Obstacle collisions (AABB vs circle)
    for (const obs of this.world.obstacles) {
      const clampX = Math.max(obs.x, Math.min(obs.x + obs.w, rx));
      const clampY = Math.max(obs.y, Math.min(obs.y + obs.h, ry));
      const dist   = Math.hypot(rx - clampX, ry - clampY);
      if (dist < R && dist > 1e-6) {
        const pushX = (rx - clampX) / dist;
        const pushY = (ry - clampY) / dist;
        rx += pushX * (R - dist);
        ry += pushY * (R - dist);
        this._vLinear  *= this.COLLISION_DAMP;
        this._vAngular *= this.COLLISION_DAMP;
      } else if (dist < 1e-6) {
        // หุ่นอยู่กึ่งกลาง obstacle → ดันออกทางขวา
        rx += R;
        this._vLinear = 0;
      }
    }

    return [rx, ry];
  }

  // ── State accessors ────────────────────────────────────────
  get linearVelocity()  { return this._vLinear;  }   // cells/sec
  get angularVelocity() { return this._vAngular; }   // rad/sec

  /** Speed ในหน่วย cm/s */
  get speedCmPerSec() { return Math.abs(this._vLinear) * this._cmPerCell; }

  reset() {
    this._vLinear  = 0;
    this._vAngular = 0;
  }

  // ── Physics presets ────────────────────────────────────────
  /** ตั้งค่าสำหรับหุ่นที่ตอบสนองไว (เหมาะกับ line following) */
  static presetResponsive(world) {
    return new Physics(world, {
      linearInertia: 0.05, angularInertia: 0.05,
      linearFriction: 0.75, angularFriction: 0.70,
    });
  }

  /** ตั้งค่าสำหรับหุ่นที่มี momentum มาก (สมจริงกว่า) */
  static presetRealistic(world) {
    return new Physics(world, {
      linearInertia: 0.25, angularInertia: 0.20,
      linearFriction: 0.92, angularFriction: 0.88,
      wallBounce: 0.08,
    });
  }

  // ── Static math helpers ────────────────────────────────────
  static _lerp(a, b, t) { return a + (b - a) * t; }

  static _closestPointOnSegment(px, py, ax, ay, bx, by) {
    const dx = bx-ax, dy = by-ay;
    const len2 = dx*dx + dy*dy;
    if (len2 === 0) return [ax, ay];
    const t = Math.max(0, Math.min(1, ((px-ax)*dx + (py-ay)*dy) / len2));
    return [ax + t*dx, ay + t*dy];
  }
}
