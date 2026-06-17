/* ============================================================
 *  sim.js — Pin-based 2D Robot Simulator
 *  Motor control via pins 2-5 (dir+PWM), sensors via A0-A4
 * ============================================================ */

// ─── Custom track registry (populated by map-editor / app.js) ─
const CUSTOM_TRACKS = {};

// ─── Track geometry helpers ──────────────────────────────────
// Rounded rect helper ใช้ใน HUD drawing
function _rrectCtx(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.arcTo(x+w, y,   x+w, y+h, r);
  ctx.arcTo(x+w, y+h, x,   y+h, r);
  ctx.arcTo(x,   y+h, x,   y,   r);
  ctx.arcTo(x,   y,   x+w, y,   r);
  ctx.closePath();
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx-ax, dy = by-ay;
  const len2 = dx*dx + dy*dy;
  if (len2 === 0) return Math.hypot(px-ax, py-ay);
  const t = Math.max(0, Math.min(1, ((px-ax)*dx + (py-ay)*dy) / len2));
  return Math.hypot(px - (ax+t*dx), py - (ay+t*dy));
}

// ─── Track definitions ───────────────────────────────────────
// สนามทั้งหมดโหลดจากไฟล์ใน js/maps/ (CUSTOM_TRACKS)
function buildTrack(name) {
  if (CUSTOM_TRACKS[name]) return CUSTOM_TRACKS[name];
  return null; // ไม่มีสนาม inline อีกต่อไป — ใช้ preset จาก presets.js
}

// ─── RobotSim class ──────────────────────────────────────────
class RobotSim {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx    = canvas.getContext('2d');
    this.COLS   = 8;   // 240 cm ÷ 30 cm/ช่อง
    this.ROWS   = 4;   // 120 cm ÷ 30 cm/ช่อง
    this.CELL   = 144; // px/ช่อง (render resolution) — เดิม 72, เพิ่มเป็น 2 เท่าเพื่อความคมชัด
                       // หมายเหตุ: CELL เป็นสเกลการวาดภาพล้วน ๆ ไม่กระทบฟิสิกส์/เซนเซอร์
                       // (Physics/Raycaster/World ทำงานในหน่วย cell, เซนเซอร์อ่านจากภาพต้นฉบับ)
    this.speedFactor = 5;
    this.mapName     = 'mapimg_qbd';
    this._track      = null;
    this.showTrail   = false;
    this._ammo       = { front: 4, back: 4 };  // จำนวนกระสุนคงเหลือ
    this._kickAnims  = [];                      // flash animations เมื่อ kick

    // ── Real-world dimensions ─────────────────────────────────
    this._realWidthCm    = 240;  // ค่า default สนาม 240×120 cm
    this._realHeightCm   = 120;
    this._useRealSizeGrid = false; // true = ให้ COLS/ROWS ยึด realSize แทน preset
    this._cmPerCell         = 30;   // cm ต่อ 1 cell ใช้ปรับ MAX_SPD ให้สอดคล้องกับสนามจริง
    this._currentRobotModel = null; // Robot model ที่เลือกจาก registry.js
    this._cans     = [];     // กระป๋องในสนาม (หุ่นคีบได้) { x,y,r,held }
    this._cansHome = [];     // ตำแหน่งเริ่มต้น (สำหรับ reset)
    this._heldCan  = null;   // กระป๋องที่กำลังคีบอยู่

    this.canvas.width  = this.COLS * this.CELL;
    this.canvas.height = this.ROWS * this.CELL;

    this._pins     = new Map();  // pin# → value (0/1 or 0-255)
    this._pinModes = new Map();  // pin# → mode
    this._state    = null;
    this._stopped  = false;
    this._simMs    = 0;          // เวลา simulation (ms) ใช้โดย TOF delay
    this._robotConfig = {};      // คุณสมบัติหุ่น (จาก RobotConfig popup)
    this._audioCtx    = null;   // shared AudioContext (สร้างครั้งเดียว ป้องกัน leak)

    // ── Engine modules (สร้างใน _buildTrack) ──────────────
    this.world     = null;  // World.js
    this.physics   = null;  // Physics.js
    this.raycaster = null;  // Raycaster.js
    this.sensors   = null;  // SensorHub (VirtualSensors.js)

    this.reset();
    this.draw();
  }

  reset() {
    this._pins.clear();
    this._pinModes.clear();
    this._sensors = new Float32Array(9).fill(512);
    this.trail    = [];
    this._stopped = false;
    this._simMs   = 0;
    this._ammo       = { front: 4, back: 4 };
    this._kickAnims  = [];
    this._buildTrack(this.mapName);
    const t = this._track;
    // world.startX/Y มีความสำคัญกว่า (World format ใหม่จาก Map Editor V2)
    // clamp ให้จุดเกิดอยู่ในสนามเสมอ (กันค่า startX/Y ที่เกินขอบกริด)
    const _sp = this._clampSpawn(
      this.world?.startX  ?? t?.startX  ?? 1.5,
      this.world?.startY  ?? t?.startY  ?? this.ROWS / 2,
    );
    this._state = {
      x:   _sp.x,
      y:   _sp.y,
      dir: this.world?.startDir ?? t?.startDir ?? 0,
      m1: 0, m2: 0
    };
    // Reset engine modules
    if (this.physics) this.physics.reset();
    if (this.sensors) this.sensors.reset();
    this._clearRuntimeObstacles();
    // หุ่นคีบ: คายมือ + คืนกระป๋องกลับที่เดิม
    this.resetGripper();
  }

  /** ลบลูกบาศก์ที่ปล่อยระหว่างรัน (kickF/kickB) — ทั้งใน sim และ CUSTOM_TRACKS */
  _clearRuntimeObstacles() {
    if (this.world) {
      this.world.obstacles = (this.world.obstacles || []).filter(o => !o._kicked);
      this.world.resetMission();
    }
    const track = CUSTOM_TRACKS[this.mapName];
    if (track?.obstacles) {
      track.obstacles = track.obstacles.filter(o => !o._kicked);
    }
  }

  /** clamp พิกัดให้อยู่ในขอบสนามเสมอ (เผื่อรัศมีหุ่น) — ใช้ตอน reset/โหลดสนาม */
  _clampSpawn(x, y) {
    const m = 0.5; // margin (cell) ≈ รัศมีหุ่น กันตัวถังพ้นขอบ
    const cols = this.COLS || 4, rows = this.ROWS || 4;
    return {
      x: Math.max(m, Math.min(cols - m, Number.isFinite(x) ? x : cols / 2)),
      y: Math.max(m, Math.min(rows - m, Number.isFinite(y) ? y : rows / 2)),
    };
  }

  _buildTrack(name) {
    this.mapName = name;
    this._track  = buildTrack(name);

    // ── สร้าง World จาก track ──────────────────────────────
    if (this._track?._isWorld) {
      // World format ใหม่จาก Map Editor V2 (มี walls, zones, obstacles ฯลฯ)
      this.world = World.fromJSON(this._track);
      // Resize canvas ให้ตรงกับ world dimensions
      if (this.world.COLS !== this.COLS || this.world.ROWS !== this.ROWS) {
        this.COLS = this.world.COLS;
        this.ROWS = this.world.ROWS;
        this.canvas.width  = this.COLS * this.CELL;
        this.canvas.height = this.ROWS * this.CELL;
        if (typeof fitCanvas === 'function') fitCanvas();
      }
    } else if (this._track) {
      // Legacy format (line paths เท่านั้น)
      // ถ้า _useRealSizeGrid = true (image map) → ไม่ reset COLS/ROWS
      if (!this._useRealSizeGrid && (this.COLS !== 8 || this.ROWS !== 4)) {
        this.COLS = 8; this.ROWS = 4;
        this.canvas.width  = this.COLS * this.CELL;
        this.canvas.height = this.ROWS * this.CELL;
        if (typeof fitCanvas === 'function') fitCanvas();
      }
      this.world = World.fromLegacyTrack(this._track, this.COLS, this.ROWS);
    } else {
      // empty map
      if (!this._useRealSizeGrid && (this.COLS !== 8 || this.ROWS !== 4)) {
        this.COLS = 8; this.ROWS = 4;
        this.canvas.width  = this.COLS * this.CELL;
        this.canvas.height = this.ROWS * this.CELL;
        if (typeof fitCanvas === 'function') fitCanvas();
      }
      this.world = new World(this.COLS, this.ROWS);
    }

    // Physics: ใช้ค่าจาก _robotConfig (ตั้งได้จาก Robot Config popup)
    const _rc = this._robotConfig || {};
    this.physics   = new Physics(this.world, {
      linearInertia:   _rc.linearInertia   ?? 0.08,
      angularInertia:  _rc.angularInertia  ?? 0.06,
      angularFriction: _rc.angularFriction ?? 0.35,
      linearFriction:  _rc.linearFriction  ?? 0.15,  // default = TB6612FNG brake
      maxSpeed:        _rc.maxSpeed        ?? 4.5,
      wheelbase:       _rc.wheelbase       ?? 0.6,
      robotR:          _rc.robotR          ?? 0.38,
      motorBiasL:      _rc.motorBiasL      ?? 1.01,  // default: ซ้ายเร็วกว่า 2% → เบี้ยวขวานิดๆ
      motorBiasR:      _rc.motorBiasR      ?? 0.99,
      cmPerCell:       this._cmPerCell     ?? 30,    // สำหรับ speedCmPerSec
    });
    if (window.RealismSettings) RealismSettings.reApply();  // re-apply realism หลัง Physics ใหม่
    this.raycaster = new Raycaster(this.world);
    this.sensors   = new SensorHub(this.world, this.raycaster);

    // ── Re-apply physical scale ทุกครั้งที่ Physics ถูกสร้างใหม่ ──
    // ถ้า track มี realWidthCm → ใช้ขนาดสนามจริงนั้น (เช่น preset_qbd = 120cm)
    // ไม่งั้น → ใช้ค่า _cmPerCell ที่เก็บไว้ (user ตั้งผ่าน popup)
    if (this._track?.realWidthCm && this.COLS > 0) {
      this._realWidthCm  = this._track.realWidthCm;
      this._realHeightCm = this._track.realHeightCm ?? this._track.realWidthCm;
      this.applyPhysicsScale(this._track.realWidthCm / this.COLS);
    } else {
      this.applyPhysicsScale(this._cmPerCell ?? 30);
    }
  }

  // ── Pin I/O (Arduino API) ─────────────────────────────────
  pinMode(pin, mode) { this._pinModes.set(pin, mode); }

  digitalWrite(pin, val) {
    this._pins.set(pin, val ? 1 : 0);
    this._inferMotors();
  }

  digitalRead(pin) { return this._pins.get(pin) ?? 0; }

  analogWrite(pin, val) {
    this._pins.set(pin, Math.max(0, Math.min(255, val)));
    this._inferMotors();
  }

  analogRead(pin) {
    // ค้นหา pin จาก sensorSlots (รองรับจำนวน/ตำแหน่ง pin ที่ต่างกันตามหุ่น)
    // รองรับ A0–A15 (สูงสุด 16 เซนเซอร์แสง — แบบ Arduino Mega)
    const PIN_MAP = {
      A0:14, A1:15, A2:16, A3:17, A4:18, A5:19, A6:20, A7:21,
      A8:22, A9:23, A10:24, A11:25, A12:26, A13:27, A14:28, A15:29,
    };
    const slots = this.sensorSlots;
    for (let i = 0; i < slots.length; i++) {
      const slotPin = typeof slots[i].pin === 'string' ? (PIN_MAP[slots[i].pin] ?? -1) : slots[i].pin;
      if (slotPin === pin) return this._irNoise(this._readSensor(i));
    }
    return 512;  // pin ที่ไม่ได้ผูกกับเซ็นเซอร์ → ค่ากลาง
  }

  /** Sim-to-Real: เพิ่ม noise/dropout ให้ค่าอ่าน IR ตามระดับ fidelity — no-op เมื่อ 'ideal' */
  _irNoise(v) {
    return (typeof RealismModel !== 'undefined') ? RealismModel.noisyIrActive(v) : v;
  }

  // ── Motor inference from pins ─────────────────────────────
  /*  Classic wiring (pins 2-5):
   *    Pin 2 = Left dir (HIGH=fwd), Pin 3 = Left PWM
   *    Pin 4 = Right dir,           Pin 5 = Right PWM
   *
   *  ANT-S2 / TB6612FNG wiring (detected when pins 6-8 used):
   *    Pin 2=STBY  Pin 3=PWMA  Pin 4=AIN1  Pin 5=AIN2
   *    Pin 6=PWMB  Pin 7=BIN1  Pin 8=BIN2
   */
  _inferMotors() {
    // ถ้า Robot Profile กำหนด motorWiring → ใช้ตาม config (ไม่ auto-detect)
    const wiring = this._robotConfig?.motorWiring;
    if (wiring === 'none') return;  // ใช้ fd/bk/motorL/motorR ตรงๆ ไม่ infer จาก pin

    if (wiring === 'tb6612' || (!wiring && (this._pins.has(6) || this._pins.has(7) || this._pins.has(8)))) {
      // TB6612FNG (ANT-S2)
      const stby = this._pins.get(2) ?? 1;
      const ain1 = this._pins.get(4) ?? 0;
      const ain2 = this._pins.get(5) ?? 0;
      const pwmA = this._pins.get(3) ?? 0;
      const bin1 = this._pins.get(7) ?? 0;
      const bin2 = this._pins.get(8) ?? 0;
      const pwmB = this._pins.get(6) ?? 0;
      if (!stby) { this._state.m1 = this._state.m2 = 0; return; }
      const dA = (ain1 && !ain2) ? 1 : (!ain1 && ain2) ? -1 : 0;
      const dB = (bin1 && !bin2) ? 1 : (!bin1 && bin2) ? -1 : 0;
      this._state.m1 = dA * (pwmA / 255 * 100);
      this._state.m2 = dB * (pwmB / 255 * 100);
    } else {
      // Classic DIR+PWM
      const lDir = this._pins.get(2) ?? 1;
      const lPWM = this._pins.get(3) ?? 0;
      const rDir = this._pins.get(4) ?? 1;
      const rPWM = this._pins.get(5) ?? 0;
      this._state.m1 = (lDir ? 1 : -1) * (lPWM / 255 * 100);
      this._state.m2 = (rDir ? 1 : -1) * (rPWM / 255 * 100);
    }
  }

  // Convenience for legacy c_robot commands
  setMotors(left, right) {
    this._state.m1 = Math.max(-100, Math.min(100, left));
    this._state.m2 = Math.max(-100, Math.min(100, right));
  }

  /**
   * Hard brake — หยุดมอเตอร์ทันที โดย zero velocity ใน physics ด้วย
   * จำลอง TB6612FNG brake mode: short ขาล้อ → หยุดเกือบทันที
   * ต่างจาก setMotors(0,0) ที่ต้อง wait friction หลาย frame
   */
  hardBrake() {
    this._state.m1 = 0;
    this._state.m2 = 0;
    if (this.physics) {
      this.physics._vLinear  = 0;
      this.physics._vAngular = 0;
    }
  }

  // ── Gripper (หุ่นคีบกระป๋อง) ──────────────────────────────
  /** พิกัดปลายแขนคีบ (world cell) — อยู่หน้าหุ่นตามทิศ */
  _gripperTip() {
    const s = this._state;
    const reach = (this._robotConfig?.robotR ?? 0.4) + 0.16;
    return [ s.x + Math.cos(s.dir) * reach, s.y + Math.sin(s.dir) * reach ];
  }

  /** รัศมีหุ่น (cell) — ใช้ร่วมกันทั้งคีบ/ผลัก/วาด ให้ตรงกับ physics */
  _robotRadius() { return this.physics?.ROBOT_R ?? this._robotConfig?.robotR ?? 0.3; }

  /**
   * คีบ — หุบแขน + หยิบกระป๋อง "ที่อยู่หน้าปากแขน" เท่านั้น (เล็งทิศ)
   * แปลงพิกัดกระป๋องเข้าเฟรมหุ่น (fwd=หน้า, lat=ข้าง) แล้วเช็คว่าตกในช่องปาก:
   *   - fwd อยู่ในช่วงลึกของปาก (ไม่ใช่หลัง/ไกลเกินเอื้อม)
   *   - |lat| ไม่เกินครึ่งช่องอ้า → ต้องเล็งให้ตรง ไม่ใช่แค่ใกล้
   */
  gripClose() {
    this._gripper = true;
    if (this._heldCan) return;
    const s = this._state;
    const robotR  = this._robotRadius();
    const reach   = robotR + 0.16;          // ปลายปากแขนยื่นจากกึ่งกลางหุ่น
    const jawHalf = robotR * 0.70;          // ครึ่งช่องอ้าแขน (ด้านข้าง)
    const cos = Math.cos(s.dir), sin = Math.sin(s.dir);
    let best = null, bestScore = Infinity;
    for (const can of this._cans) {
      if (can.held) continue;
      const dx = can.x - s.x, dy = can.y - s.y;
      const fwd =  dx * cos + dy * sin;     // + = หน้าหุ่น
      const lat = -dx * sin + dy * cos;     // + = ขวาหุ่น
      if (fwd < robotR * 0.5) continue;                    // อยู่ข้าง/หลังหุ่น
      if (fwd > reach + can.r + 0.18) continue;            // ไกลเกินปลายแขน
      if (Math.abs(lat) > jawHalf + can.r) continue;       // หลุดออกข้างปาก
      const score = Math.abs(fwd - reach) + Math.abs(lat) * 0.6;  // ตรงปากที่สุด = ดีสุด
      if (score < bestScore) { bestScore = score; best = can; }
    }
    if (best) { best.held = true; best.vx = 0; best.vy = 0; this._heldCan = best; }
  }

  /** ปล่อย — อ้าแขน + วางกระป๋องที่ปลายแขน (วางนิ่ง ไม่มีความเร็วค้าง) */
  gripOpen() {
    this._gripper = false;
    if (this._heldCan) {
      const [gx, gy] = this._gripperTip();
      this._heldCan.x = gx; this._heldCan.y = gy;
      this._heldCan.vx = 0; this._heldCan.vy = 0;
      this._heldCan.held = false;
      this._heldCan = null;
    }
  }

  /** วางกระป๋อง 1 ใบ (world cell) */
  addCan(x, y, r = 0.11) { this._cans.push({ x, y, r, vx: 0, vy: 0, held: false }); }

  /** ล้างกระป๋องทั้งหมด */
  clearCans() { this._cans = []; this._cansHome = []; this._heldCan = null; }

  /** วางกระป๋องตัวอย่างให้ทดลองคีบ (กระจายในสนาม) */
  spawnDemoCans() {
    this._cans = []; this._heldCan = null;
    const cols = this.COLS || 8, rows = this.ROWS || 4;
    const pts = [
      [cols * 0.45, rows * 0.30], [cols * 0.62, rows * 0.62],
      [cols * 0.30, rows * 0.70], [cols * 0.78, rows * 0.38],
    ];
    for (const [x, y] of pts) this.addCan(x, y);
    this._cansHome = this._cans.map(c => ({ x: c.x, y: c.y, r: c.r, held: false }));
  }

  /** คืนกระป๋องกลับตำแหน่งเริ่มต้น + ปล่อยที่คีบอยู่ (เรียกตอน Run/Reset) */
  resetCans() {
    if (!this._cansHome.length) return;
    this._cans = this._cansHome.map(c => ({ x: c.x, y: c.y, r: c.r, vx: 0, vy: 0, held: false }));
    this._heldCan = null;
  }

  /** คายมือ (อ้าแขน) + ปล่อยกระป๋อง + คืนกระป๋องกลับที่เดิม — เรียกตอน Reset/Run */
  resetGripper() {
    this._gripper  = false;   // อ้าแขน (คายมือ)
    this._gripAnim = 1;       // อ้าสุดทันที — กัน 2D วาดเฟรมเดียวแล้วค้างครึ่งทาง
    this._heldCan  = null;
    this.resetCans();         // คืนกระป๋อง + เคลียร์ที่คีบ
  }

  /** ให้กระป๋องที่คีบอยู่ตามปลายแขน (เรียกทุก physics step) */
  _updateHeldCan() {
    if (!this._heldCan) return;
    const [gx, gy] = this._gripperTip();
    this._heldCan.x = gx; this._heldCan.y = gy;
  }

  // ── Virtual Sensor API (ใช้ใน Arduino code ผ่าน exec.js) ──
  // เรียกด้วย gyroRead(), tofFront(), encoderLeft() ฯลฯ

  /** อ่านมุม yaw จาก gyroscope (องศา) */
  gyroRead()    { return this.sensors?.gyro.readDeg() ?? 0; }
  /** รีเซ็ต gyro เป็น 0° */
  gyroZero()    { this.sensors?.gyro.zero(); }

  /** ระยะหน้า (cm) — TOF / Ultrasonic */
  tofFront()    { return this.sensors?.tofFront.readCm(this._state, this._simMs) ?? 200; }
  /** ระยะซ้าย (cm) */
  tofLeft()     { return this.sensors?.tofLeft.readCm(this._state, this._simMs) ?? 200; }
  /** ระยะขวา (cm) */
  tofRight()    { return this.sensors?.tofRight.readCm(this._state, this._simMs) ?? 200; }
  /** ระยะหลัง (cm) */
  tofBack()     { return this.sensors?.tofBack.readCm(this._state, this._simMs) ?? 200; }

  /** อ่าน sonar ตัวที่ i ที่วางไว้ใน Robot Designer (ตามตำแหน่ง+มุมจริง) → ระยะ cm */
  sonarRead(i = 0) {
    const arr = this._currentRobotModel?.sensors?.sonar || [];
    const s = arr[i | 0];
    if (!s || !this.raycaster) return 200;
    const cm  = this._cmPerCell || 30;
    const st  = this._state;
    const fwd = (s.yCm || 0) / cm, perp = (s.xCm || 0) / cm;  // yCm=หน้า, xCm=ขวา
    const ox  = st.x + fwd * Math.cos(st.dir) + perp * Math.cos(st.dir + Math.PI/2);
    const oy  = st.y + fwd * Math.sin(st.dir) + perp * Math.sin(st.dir + Math.PI/2);
    const ang = st.dir + (s.angle || 0) * Math.PI / 180;
    return Math.round(this.raycaster.cast(ox, oy, ang).distCm);
  }
  /** จำนวน sonar ที่วางไว้ */
  sonarCount() { return (this._currentRobotModel?.sensors?.sonar || []).length; }

  /** จำนวน encoder tick ล้อซ้าย */
  encoderLeft()  { return this.sensors?.encoder.readLeft()  ?? 0; }
  /** จำนวน encoder tick ล้อขวา */
  encoderRight() { return this.sensors?.encoder.readRight() ?? 0; }
  /** รีเซ็ต encoder เป็น 0 */
  encoderReset() { this.sensors?.encoder.reset(); }

  /** ระยะทางรวม (cm) จาก encoder */
  distCm()       { return this.sensors?.encoder.distCm() ?? 0; }

  /** อ่านสีพื้น: 'white'|'black'|'start'|'finish'|'danger'|... */
  colorRead()    { return this.sensors?.color.read(this._state) ?? 'white'; }

  /**
   * อ่านค่า RGBC เหมือน TCS34725 — คืน {r,g,b,c} สเกล 0-1000
   *   - สนามภาพ: อ่านสี R/G/B ดิบจากพิกเซล ณ ตำแหน่งเซ็นเซอร์สี (ด้านหน้าหุ่น)
   *   - สนามโซน/เส้น: ใช้ table สีผ่าน ColorSensor
   */
  colorRGBC() {
    const s = this._state;
    const fwd = this.sensors?.color.fwdOffset ?? 0.30;
    const sx = s.x + fwd * Math.cos(s.dir);
    const sy = s.y + fwd * Math.sin(s.dir);

    if (this._bgPixels) {
      // อ่าน R/G/B ดิบจากภาพ แล้ว map 0-255 → 0-1000
      const px = Math.max(0, Math.min(this._bgImgW - 1, Math.round(sx / this.COLS * this._bgImgW)));
      const py = Math.max(0, Math.min(this._bgImgH - 1, Math.round(sy / this.ROWS * this._bgImgH)));
      const i  = (py * this._bgImgW + px) * 4;
      const d  = this._bgPixels.data;
      const M  = (v) => Math.round(v / 255 * 1000);
      const r = M(d[i]), g = M(d[i + 1]), b = M(d[i + 2]);
      const c = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      return { r, g, b, c };
    }
    // สนามโซน/เส้น → table สี
    return this.sensors?.color.readRGBC(s) ?? { r: 0, g: 0, b: 0, c: 0 };
  }

  colorR() { return this.colorRGBC().r; }
  colorG() { return this.colorRGBC().g; }
  colorB() { return this.colorRGBC().b; }
  colorC() { return this.colorRGBC().c; }

  /** Scan รอบทิศ (LiDAR) — คืน array {angle, distCm} */
  lidarScan(steps = 36) {
    if (!this.raycaster) return [];
    return this.raycaster.scan(this._state.x, this._state.y, this._state.dir, { steps });
  }

  // ── Sensor simulation ─────────────────────────────────────
  //
  //  sensorSlots — array ของ { pin, fwd, perp, label }
  //    fwd  : ระยะไปข้างหน้า (cell units)  + = หน้า
  //    perp : ระยะไปด้านข้าง (cell units)  + = ขวา
  //
  //  ลำดับความสำคัญ:
  //    1. _robotConfig.sensorSlots  (ตั้งค่าจาก Robot Config UI — manual override)
  //    2. _currentRobotModel.sensors.line  (จาก registry / Robot Designer — cm → cells)
  //    3. DEFAULT_SENSOR_SLOTS  (fallback 4-sensor layout)

  static DEFAULT_SENSOR_SLOTS = [
    { pin: 'A0', fwd:  0.32, perp: -0.20, label: 'หน้า-ซ้าย' },
    { pin: 'A1', fwd:  0.32, perp: +0.20, label: 'หน้า-ขวา'  },
    { pin: 'A2', fwd: -0.32, perp: -0.20, label: 'หลัง-ซ้าย' },
    { pin: 'A3', fwd: -0.32, perp: +0.20, label: 'หลัง-ขวา'  },
  ];

  /** แปลง sensors.line (cm) จาก robot model → sensorSlots (cell units) */
  _sensorSlotsFromModel() {
    const lineSensors = this._currentRobotModel?.sensors?.line;
    if (!lineSensors?.length) return null;
    const cm = this._cmPerCell || 30;
    return lineSensors.map(s => ({
      pin:   s.pin,
      fwd:   s.yCm / cm,   // yCm+ = หน้า = fwd+
      perp:  s.xCm / cm,   // xCm+ = ขวา  = perp+
      label: s.label || s.pin,
    }));
  }

  /** คืน sensor slots — ใช้ที่เดียวทั้ง read + draw */
  get sensorSlots() {
    return this._robotConfig?.sensorSlots    // 1. manual override
        ?? this._sensorSlotsFromModel()      // 2. จาก robot model (cm)
        ?? RobotSim.DEFAULT_SENSOR_SLOTS;    // 3. fallback
  }

  _readSensor(idx) {
    if (!this._track && !this.world) return 512;
    const s = this._state;
    const perpAngle = s.dir + Math.PI / 2;
    const slots = this.sensorSlots;

    if (idx < 0 || idx >= slots.length) return 512;
    const { fwd, perp } = slots[idx];
    const sx = s.x + fwd * Math.cos(s.dir) + perp * Math.cos(perpAngle);
    const sy = s.y + fwd * Math.sin(s.dir) + perp * Math.sin(perpAngle);

    // ถ้ามีภาพ background → อ่านสีจากภาพ (แทน line track)
    if (this._bgPixels) return this._readImagePixel(sx, sy);

    // เซ็นเซอร์อ่าน "ความจริงของพื้น" ตามลำดับความเข้ม (ใช้ได้ทุกสนาม/กติกา):
    //   เส้นดำ = ค่าต่ำสุด (~25)  →  โซนสี = ค่าตามความสว่างของสี  →  พื้นขาว = ค่าสูง (~960)
    if (this._isOnTrack(sx, sy, 0.15)) return 25;           // เส้นดำ
    if (this.world) {
      const zone = this.world.getZoneAt(sx, sy);
      if (zone && zone.color) {
        const b = RobotSim._rgbaBrightness(zone.color);     // 0..1
        if (b !== null) return Math.round(b * 1023);         // สี → ค่า analog ตามความสว่าง
      }
    }
    return 960;                                              // พื้นขาว
  }

  /** อัปโหลดภาพสนาม — analogRead จะอ่านสีจากภาพแทน line track */
  setBackgroundImage(imgEl) {
    this._bgImage = imgEl;
    // Pre-cache pixel data for fast sensor reads
    const ic = document.createElement('canvas');
    ic.width  = imgEl.naturalWidth  || imgEl.width;
    ic.height = imgEl.naturalHeight || imgEl.height;
    const ictx = ic.getContext('2d');
    ictx.drawImage(imgEl, 0, 0);
    try {
      this._bgPixels = ictx.getImageData(0, 0, ic.width, ic.height);
    } catch(e) {
      // Canvas tainted (เปิดผ่าน file:// โดยตรง)
      // เซ็นเซอร์จะไม่อ่านสีจากภาพได้ — ใช้ HTTP server เพื่อฟีเจอร์เต็ม
      this._bgPixels = null;
      console.warn('[Sim] getImageData failed — open via HTTP server for full sensor support');
    }
    this._bgImgW   = ic.width;
    this._bgImgH   = ic.height;
    this.draw();
  }

  clearBackgroundImage() {
    this._bgImage  = null;
    this._bgPixels = null;
    this.draw();
  }

  /** อ่านค่าสีภาพ ณ ตำแหน่ง world coords → 0 (ดำ/เส้น) ถึง 1023 (ขาว) */
  _readImagePixel(wx, wy) {
    if (!this._bgPixels) return 512;
    const px = Math.max(0, Math.min(this._bgImgW-1, Math.round(wx / this.COLS * this._bgImgW)));
    const py = Math.max(0, Math.min(this._bgImgH-1, Math.round(wy / this.ROWS * this._bgImgH)));
    const i  = (py * this._bgImgW + px) * 4;
    const d  = this._bgPixels.data;
    const brightness = (d[i] + d[i+1] + d[i+2]) / 3;
    return Math.round((brightness / 255) * 1023);
  }

  /**
   * แปลงสี string ('rgba(r,g,b,a)' หรือ '#rrggbb') → ความสว่าง 0..1
   * ใช้สูตรถ่วงน้ำหนักแบบที่ตามนุษย์รับรู้ (เขียวสว่างกว่าน้ำเงินในค่าเท่ากัน)
   * คืน null ถ้าแปลงไม่ได้
   */
  static _rgbaBrightness(color) {
    if (typeof color !== 'string') return null;
    let r, g, b;
    const m = color.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    if (m) {
      r = +m[1]; g = +m[2]; b = +m[3];
    } else if (color[0] === '#') {
      const h = color.slice(1);
      if (h.length === 3) { r = parseInt(h[0]+h[0],16); g = parseInt(h[1]+h[1],16); b = parseInt(h[2]+h[2],16); }
      else if (h.length >= 6) { r = parseInt(h.slice(0,2),16); g = parseInt(h.slice(2,4),16); b = parseInt(h.slice(4,6),16); }
      else return null;
    } else return null;
    if ([r,g,b].some(v => Number.isNaN(v))) return null;
    return (0.299*r + 0.587*g + 0.114*b) / 255;
  }

  _isOnTrack(x, y, lineWidth = 0.12) {
    // ใช้ World.isOnLine() เมื่อมี world object (รองรับทั้ง World format และ legacy)
    if (this.world) return this.world.isOnLine(x, y, lineWidth);
    if (!this._track) return false;
    const LINE_W = lineWidth; // เส้น 2 cm → 0.067 ช่อง + tolerance
    const paths = this._track.paths
      ? this._track.paths
      : [{ pts: this._track.pts, closed: this._track.closed }];

    for (const p of paths) {
      const pts = p.pts;
      if (!pts) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        if (distToSegment(x, y, pts[i][0], pts[i][1], pts[i+1][0], pts[i+1][1]) < LINE_W) return true;
      }
      if (p.closed && pts.length > 1) {
        const last = pts[pts.length-1], first = pts[0];
        if (distToSegment(x, y, last[0], last[1], first[0], first[1]) < LINE_W) return true;
      }
    }
    return false;
  }

  // ── Audio ─────────────────────────────────────────────────
  /** คืน shared AudioContext (สร้างครั้งเดียว ป้องกัน browser limit + memory leak) */
  _getAudioCtx() {
    if (!this._audioCtx || this._audioCtx.state === 'closed') {
      this._audioCtx = new AudioContext();
    }
    // resume ถ้า suspended (browser policy ก่อน user gesture)
    if (this._audioCtx.state === 'suspended') this._audioCtx.resume();
    return this._audioCtx;
  }

  playBeep(freq=1000, dur=200) {
    try {
      const ac = this._getAudioCtx();
      const osc = ac.createOscillator(), g = ac.createGain();
      osc.connect(g); g.connect(ac.destination);
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.15, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime+dur/1000);
      osc.start(); osc.stop(ac.currentTime+dur/1000);
    } catch(_) {}
  }

  // ── Physics simulation ────────────────────────────────────
  _advance(dtSec) {
    const s = this._state;

    // ── Sim-to-Real: battery sag → ปรับ batteryFactor ก่อนคำนวณการเคลื่อนที่ ──
    if (this.physics) {
      if (typeof RealismModel !== 'undefined' && RealismModel.active.battery) {
        const load = (Math.abs(s.m1) + Math.abs(s.m2)) / 200;  // 0..1
        RealismModel.battery.drain(load, dtSec);
        this.physics.batteryFactor = RealismModel.battery.factor();
      } else {
        this.physics.batteryFactor = 1;
      }
    }

    // ใช้ Physics engine ใหม่ (inertia + collision)
    if (this.physics) {
      this.physics.advance(s, dtSec);
    } else {
      // fallback: kinematic เดิม (ถ้า engine ยังไม่โหลด)
      const WHEELBASE = 0.6, MAX_SPD = 4.5;
      const v1 = (s.m1/100)*MAX_SPD, v2 = (s.m2/100)*MAX_SPD;
      s.dir += ((v1-v2)/WHEELBASE) * dtSec;
      s.x   += ((v1+v2)/2) * Math.cos(s.dir) * dtSec;
      s.y   += ((v1+v2)/2) * Math.sin(s.dir) * dtSec;
      s.x    = Math.max(0.4, Math.min(this.COLS-0.4, s.x));
      s.y    = Math.max(0.4, Math.min(this.ROWS-0.4, s.y));
    }

    // อัปเดต virtual sensors (gyro, encoder)
    if (this.sensors && this.physics) {
      this.sensors.update(s, this.physics, dtSec);
    }
    this._simMs += dtSec * 1000;

    // ตรวจ mission reach (targets/checkpoints)
    if (this.world) this.world.checkReach(s.x, s.y);

    // Campaign rules (QBD, future game modes)
    if (typeof RuleRegistry !== 'undefined') RuleRegistry.tick(this, dtSec);

    // บันทึก trail
    const last = this.trail[this.trail.length-1];
    if (!last || Math.hypot(s.x-last[0], s.y-last[1]) > 0.07) {
      this.trail.push([s.x, s.y]);
      if (this.trail.length > 1000) this.trail.shift();
    }

    // ── Cube physics (kicked obstacles) ──────────────────────
    if (this.world?.obstacles) {
      const CUBE_DECEL  = 9.0;    // cells/s² ≈ μ0.28×g = 274 cm/s² (พื้นแข่งขันจริง)
      const cols = this.COLS, rows = this.ROWS;

      // pre-filter ครั้งเดียวเพื่อใช้ใน cube-to-cube loop
      const kicked = this.world.obstacles.filter(o => o._kicked);

      for (const obs of kicked) {
        const spd = Math.hypot(obs.vx ?? 0, obs.vy ?? 0);
        if (spd < 0.02) { obs.vx = 0; obs.vy = 0; continue; }

        // Decelerate (friction)
        const decel = Math.min(CUBE_DECEL * dtSec, spd);
        obs.vx -= (obs.vx / spd) * decel;
        obs.vy -= (obs.vy / spd) * decel;

        // Try new position
        let nx = obs.x + obs.vx * dtSec;
        let ny = obs.y + obs.vy * dtSec;

        // ── Dynamic bounce: สมจริง — cube ช้า=แทบไม่เด้ง, เร็ว=เด้งนิดหน่อย ──
        // เด้งสูงสุด 12% เท่านั้น (ไม่ว่าจะเร็วแค่ไหน)
        const impactSpd  = Math.hypot(obs.vx, obs.vy);
        const wallBounce = Math.min(impactSpd * 0.05, 0.12);

        // ── World boundary ────────────────────────────────────
        if (nx < 0)            { nx = 0;            obs.vx =  Math.abs(obs.vx) * wallBounce; }
        if (ny < 0)            { ny = 0;            obs.vy =  Math.abs(obs.vy) * wallBounce; }
        if (nx + obs.w > cols) { nx = cols - obs.w; obs.vx = -Math.abs(obs.vx) * wallBounce; }
        if (ny + obs.h > rows) { ny = rows - obs.h; obs.vy = -Math.abs(obs.vy) * wallBounce; }

        // ── Interior wall collision (line segments) ───────────
        const cubeCx0 = nx + obs.w * 0.5;
        const cubeCy0 = ny + obs.h * 0.5;
        const cubeR   = Math.max(obs.w, obs.h) * 0.5;
        for (const wall of (this.world.walls || [])) {
          const halfT = (wall.thickness ?? 0.07) * 0.5 + cubeR;
          const [px, py] = Physics._closestPointOnSegment(
            cubeCx0, cubeCy0, wall.x1, wall.y1, wall.x2, wall.y2);
          const d = Math.hypot(cubeCx0 - px, cubeCy0 - py);
          if (d < halfT && d > 1e-6) {
            const wnx = (cubeCx0 - px) / d;
            const wny = (cubeCy0 - py) / d;
            const pen = halfT - d;
            nx += wnx * pen;
            ny += wny * pen;
            // reflect velocity ตาม normal กำแพง
            const dot = obs.vx * wnx + obs.vy * wny;
            if (dot < 0) {
              obs.vx -= (1 + wallBounce) * dot * wnx;
              obs.vy -= (1 + wallBounce) * dot * wny;
            }
          }
        }

        // ── Static obstacle collision (non-kicked) ────────────
        let blocked = false;
        for (const other of this.world.obstacles) {
          if (other === obs || other._kicked) continue;
          if (nx < other.x + other.w && nx + obs.w > other.x &&
              ny < other.y + other.h && ny + obs.h > other.y) {
            obs.vx = 0; obs.vy = 0; blocked = true; break;
          }
        }

        // ── Cube-to-cube elastic collision ────────────────────
        if (!blocked) {
          for (const other of kicked) {
            if (other === obs) continue;
            if (nx < other.x + other.w && nx + obs.w > other.x &&
                ny < other.y + other.h && ny + obs.h > other.y) {
              // แลกความเร็ว (elastic) พร้อม energy loss เล็กน้อย
              const tvx = obs.vx, tvy = obs.vy;
              obs.vx = other.vx * 0.85;
              obs.vy = other.vy * 0.85;
              other.vx = tvx * 0.85;
              other.vy = tvy * 0.85;
              blocked = true;
              break;
            }
          }
        }

        if (!blocked) { obs.x = nx; obs.y = ny; }

        // ตรวจ mission target จาก cube center
        const cubeCx = obs.x + obs.w * 0.5;
        const cubeCy = obs.y + obs.h * 0.5;
        this.world.checkReach(cubeCx, cubeCy);
      }
    }

    // ── Can physics (หุ่นคีบ — หุ่นดัน/กระป๋องกลิ้ง/ชนกำแพง/ชนกันเอง) ──
    if (this._cans.length) this._advanceCans(dtSec);
  }

  // ── Can physics (กระป๋องที่หุ่นคีบยังไม่ได้จับ) ──────────────
  //   หุ่นขับชน → กระป๋องถูกผลักตามความเร็วจริง (รวม inertia) แล้วกลิ้งต่อ
  //   มี friction หยุดเอง · เด้งขอบสนาม/กำแพง/obstacle · ชนกันเองแบบ elastic
  _advanceCans(dtSec) {
    const CAN_DECEL = 6.5;                 // cells/s² — กระป๋องเบา กลิ้งแล้วหยุดเร็วกว่า cube
    const bounce    = 0.12;
    const cols = this.COLS, rows = this.ROWS;
    const s = this._state;
    const robotR = this._robotRadius();
    const rv  = this.physics?.linearVelocity ?? 0;     // ความเร็วหุ่นจริง (รวม inertia)
    const rvx = rv * Math.cos(s.dir), rvy = rv * Math.sin(s.dir);
    const walls     = this.world?.walls     || [];
    const obstacles = this.world?.obstacles || [];

    for (const can of this._cans) {
      if (can.held) continue;
      can.vx = can.vx || 0; can.vy = can.vy || 0;

      // ── หุ่นดันกระป๋อง (circle-circle) ──
      const dx = can.x - s.x, dy = can.y - s.y;
      const dist = Math.hypot(dx, dy), minD = robotR + can.r;
      if (dist < minD && dist > 1e-6) {
        const nx = dx / dist, ny = dy / dist;
        can.x += nx * (minD - dist);                   // แยกไม่ให้ทับตัวหุ่น
        can.y += ny * (minD - dist);
        const along = rvx * nx + rvy * ny;             // ความเร็วหุ่นในทิศดันออก
        if (along > 0) { can.vx = nx * along * 1.15; can.vy = ny * along * 1.15; }
      } else if (dist <= 1e-6) {
        can.x += robotR; can.vx = Math.abs(rv) + 0.5;  // ทับกึ่งกลางพอดี → ดันออกขวา
      }

      // ── friction ──
      const spd = Math.hypot(can.vx, can.vy);
      if (spd < 0.02) { can.vx = 0; can.vy = 0; continue; }
      const decel = Math.min(CAN_DECEL * dtSec, spd);
      can.vx -= (can.vx / spd) * decel;
      can.vy -= (can.vy / spd) * decel;

      let nx = can.x + can.vx * dtSec;
      let ny = can.y + can.vy * dtSec;

      // ── ขอบสนาม (เด้งเบา ๆ) ──
      if (nx < can.r)        { nx = can.r;        can.vx =  Math.abs(can.vx) * bounce; }
      if (ny < can.r)        { ny = can.r;        can.vy =  Math.abs(can.vy) * bounce; }
      if (nx > cols - can.r) { nx = cols - can.r; can.vx = -Math.abs(can.vx) * bounce; }
      if (ny > rows - can.r) { ny = rows - can.r; can.vy = -Math.abs(can.vy) * bounce; }

      // ── กำแพง (line segment vs circle) ──
      for (const wall of walls) {
        const halfT = (wall.thickness ?? 0.07) * 0.5 + can.r;
        const [px, py] = Physics._closestPointOnSegment(nx, ny, wall.x1, wall.y1, wall.x2, wall.y2);
        const d = Math.hypot(nx - px, ny - py);
        if (d < halfT && d > 1e-6) {
          const wnx = (nx - px) / d, wny = (ny - py) / d;
          nx += wnx * (halfT - d); ny += wny * (halfT - d);
          const dot = can.vx * wnx + can.vy * wny;
          if (dot < 0) { can.vx -= (1 + bounce) * dot * wnx; can.vy -= (1 + bounce) * dot * wny; }
        }
      }

      // ── obstacle (AABB vs circle) ──
      for (const o of obstacles) {
        const cx = Math.max(o.x, Math.min(o.x + o.w, nx));
        const cy = Math.max(o.y, Math.min(o.y + o.h, ny));
        const d  = Math.hypot(nx - cx, ny - cy);
        if (d < can.r && d > 1e-6) {
          const onx = (nx - cx) / d, ony = (ny - cy) / d;
          nx += onx * (can.r - d); ny += ony * (can.r - d);
          const dot = can.vx * onx + can.vy * ony;
          if (dot < 0) { can.vx -= (1 + bounce) * dot * onx; can.vy -= (1 + bounce) * dot * ony; }
        }
      }

      can.x = nx; can.y = ny;
    }

    // ── can-to-can (ชนกันเอง — แยกออก + แลกความเร็วตามแนวชน) ──
    const cans = this._cans;
    for (let i = 0; i < cans.length; i++) {
      const a = cans[i]; if (a.held) continue;
      for (let j = i + 1; j < cans.length; j++) {
        const b = cans[j]; if (b.held) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.hypot(dx, dy), minD = a.r + b.r;
        if (dist < minD && dist > 1e-6) {
          const nx = dx / dist, ny = dy / dist, pen = (minD - dist) * 0.5;
          a.x -= nx * pen; a.y -= ny * pen;
          b.x += nx * pen; b.y += ny * pen;
          const va = a.vx * nx + a.vy * ny, vb = b.vx * nx + b.vy * ny;
          const t = (vb - va) * 0.85;                  // elastic + energy loss
          a.vx += nx * t; a.vy += ny * t;
          b.vx -= nx * t; b.vy -= ny * t;
        }
      }
    }
  }

  async sleep(ms) {
    if (ms <= 0) return;
    // ── Timing jitter: จำลองความไม่แน่นอนของ delay จริง (±jitter %) ──
    const jitter = this._robotConfig?.delayJitter ?? 0.015;
    if (jitter > 0) ms *= 1 + (Math.random() * 2 - 1) * jitter;
    const realMs    = ms / this.speedFactor;
    const FRAME_MS  = 16;     // target ~60 fps real time
    const MAX_DT    = 0.016;  // max 16 ms sim-time per physics sub-step

    // ── Distance-based cap: ไม่ให้หุ่นขยับเกิน MAX_STEP_CELL ต่อ sub-step ──
    //   กันหุ่นกระโดดข้ามเส้น/โซนบางๆ ตอนวิ่งเร็ว → เซ็นเซอร์อ่านโดนทุกจุดที่ผ่าน
    const MAX_STEP_CELL = 0.05;                       // ≈ 1/3 ของความกว้างเส้น (0.15)
    const maxSpd  = this.physics?.MAX_SPD ?? 4.5;     // cell/s ที่ 100%
    const spdNow  = Math.max(Math.abs(this._state.m1), Math.abs(this._state.m2)) / 100 * maxSpd;
    // dt ที่ทำให้ขยับ = MAX_STEP_CELL พอดี (ถ้าหุ่นนิ่งก็ไม่ต้อง cap)
    const distDt  = spdNow > 0.001 ? MAX_STEP_CELL / spdNow : MAX_DT;
    const stepCap = Math.min(MAX_DT, distDt);          // เลือกอันที่เล็กกว่า

    // จำนวน render frames (อย่างน้อย 1 เสมอ)
    const frames    = Math.max(1, Math.ceil(realMs / FRAME_MS));
    // จำนวน physics sub-steps รวม: ต้องพอให้ dt ไม่เกินทั้ง time-cap และ distance-cap
    const totalSubs = Math.max(frames, Math.ceil((ms / 1000) / stepCap));
    const dtEach    = (ms / 1000) / totalSubs;
    const waitEach  = realMs / frames;

    let done = 0;
    for (let f = 0; f < frames; f++) {
      if (this._stopped) throw new Error('Stopped');
      // แบ่ง sub-steps ให้สม่ำเสมอในแต่ละ frame
      const batchEnd = Math.round(totalSubs * (f + 1) / frames);
      for (; done < batchEnd; done++) this._advance(dtEach);
      this.draw();
      await new Promise(r => setTimeout(r, waitEach));
    }
  }

  /** อัปเดตคุณสมบัติหุ่นยนต์ (จาก RobotConfig popup) — มีผลทันทีและถาวรผ่าน reset */
  setRobotConfig(cfg) {
    Object.assign(this._robotConfig, cfg);
    // ป้องกัน component config ทับ physical dimensions ของ robot model
    // (chassis.wheelbase_cell และ chassis.robotRadius_cell น้อยกว่า model จริง)
    if (this._currentRobotModel) {
      const cm = this._cmPerCell ?? 30;
      this._robotConfig.robotR    = Math.max(0.05, Math.min(1.5, (this._currentRobotModel.widthCm / 2) / cm));
      this._robotConfig.wheelbase = Math.max(0.05, this._currentRobotModel.wheelbaseCm / cm);
    }
    if (!this.physics) return;
    if (cfg.linearFriction  !== undefined) this.physics.LINEAR_FRICTION  = cfg.linearFriction;
    if (cfg.angularFriction !== undefined) this.physics.ANGULAR_FRICTION = cfg.angularFriction;
    if (cfg.linearInertia   !== undefined) this.physics.LINEAR_INERTIA   = cfg.linearInertia;
    if (cfg.angularInertia  !== undefined) this.physics.ANGULAR_INERTIA  = cfg.angularInertia;
    if (cfg.maxSpeed        !== undefined) {
      // ปรับ MAX_SPD ตาม cmPerCell ปัจจุบัน: ถ้า cell ใหญ่กว่า 30cm → หุ่นช้าลง (เพื่อรักษา cm/s คงที่)
      this.physics.MAX_SPD = Math.max(0.5, Math.min(12,
        cfg.maxSpeed * (30 / (this._cmPerCell ?? 30))
      ));
    }
    // wheelbase/robotR: ข้ามถ้า robot model เป็นผู้กำหนด (model มีค่าจริงที่ถูกต้องกว่า chassis spec)
    if (cfg.wheelbase !== undefined && !this._currentRobotModel) this.physics.WHEELBASE = cfg.wheelbase;
    if (cfg.robotR    !== undefined && !this._currentRobotModel) this.physics.ROBOT_R   = cfg.robotR;
    if (cfg.motorBiasL !== undefined) this.physics.MOTOR_BIAS_L = cfg.motorBiasL;
    if (cfg.motorBiasR !== undefined) this.physics.MOTOR_BIAS_R = cfg.motorBiasR;
    // โหลดรูปหุ่น (ถ้ากำหนดไว้ใน Robot Profile)
    if (cfg.robotImage && cfg.robotImage !== this._robotImageSrc) {
      this._robotImageSrc = cfg.robotImage;
      const img = new Image();
      img.onload = () => { this._robotImage = img; this.draw(); };
      img.onerror = () => { this._robotImage = null; };
      img.src = cfg.robotImage;
    }
  }

  /** ยิงกระสุนออกด้านหน้า
   *  @param {number} power  แรงเตะ 0–100 (ดีฟอลต์ = 80)
   *                         0 = แทบไม่กลิ้ง  100 = แรงสุด */
  kickF(power = 80) {
    if (window._renderer3d?._robotMesh?.triggerKickF) window._renderer3d._robotMesh.triggerKickF();
    return this._spawnCube('front', power);   // return ให้ caller รู้ว่า spawn ได้หรือ ammo=0
  }
  /** ยิงกระสุนออกด้านหลัง
   *  @param {number} power  แรงเตะ 0–100 (ดีฟอลต์ = 80) */
  kickB(power = 80) {
    if (window._renderer3d?._robotMesh?.triggerKickB) window._renderer3d._robotMesh.triggerKickB();
    return this._spawnCube('back', power);    // return ให้ caller รู้ว่า spawn ได้หรือ ammo=0
  }

  _spawnCube(dir, power = 80) {
    const ammoKey = dir === 'front' ? 'front' : 'back';

    // ตรวจ ammo
    if (this._ammo[ammoKey] <= 0) {
      if (typeof log === 'function')
        log(`⚠️ กระสุน${dir === 'front' ? 'หน้า' : 'หลัง'} หมดแล้ว (0/${dir === 'front' ? 4 : 4})`, 'warn');
      return false;
    }

    const s      = this._state;
    const cm     = this._cmPerCell || 30;
    const half   = (2 / 2) / cm;          // 2 cm cube → half-size in cells
    const side   = half * 2;              // full side length in cells

    // ── Velocity proportional to robot speed + kick power ─────
    // linearVelocity (cells/sec) : บวก=วิ่งหน้า, ลบ=วิ่งหลัง
    const MAX_SPD      = this.physics?.MAX_SPD ?? 4.5;
    const robotLinVel  = this.physics?.linearVelocity
                         ?? ((s.m1 + s.m2) / 200) * MAX_SPD;
    // component ในทิศ kick: หน้า → ตรงกับ linearVel, หลัง → กลับทิศ
    const velAlongKick = dir === 'front' ? robotLinVel : -robotLinVel;
    // ── แรงเตะสมจริง ──────────────────────────────────────────
    //  BASE_KICK = แรงขั้นต่ำจาก servo-mechanism (หุ่นนิ่งก็ยังเตะได้นิดหน่อย)
    //  BOOST     = สัดส่วน momentum หุ่นที่ถ่ายให้ cube (ยิ่งวิ่งเร็ว cube ไปไกลกว่า)
    //  ผลลัพธ์: หุ่นนิ่ง+p80 → ~1cm | หุ่นวิ่งครึ่ง+p80 → ~3.8cm | วิ่งเต็ม+p100 → ~13cm
    const BASE_KICK      = 1.0;   // cells/s ≈ 30 cm/s (SG90 tip speed จริง)
    const BOOST          = 0.4;   // momentum transfer: cube รับ 40% ของความเร็วหุ่น
    const MAX_INIT_SPEED = 4.0;   // cap กันกระเด็นออกสนาม (cells/s)
    const pwr          = Math.max(0, Math.min(100, power)) / 100;
    const INIT_SPEED   = Math.min(
      BASE_KICK * pwr + Math.max(0, velAlongKick) * BOOST * pwr,
      MAX_INIT_SPEED
    );
    // ──────────────────────────────────────────────────────────

    const angle  = dir === 'front' ? s.dir : s.dir + Math.PI;
    // spawn ขอบหน้าหุ่น + ช่องว่างเล็กน้อย
    const robotR = this._robotConfig?.robotR ?? 0.27;
    const dist   = robotR + half + 0.10;   // เดิม +0.04 → +0.10 ห่างจากตัวหุ่นชัดขึ้น
    const cx     = s.x + Math.cos(angle) * dist;
    const cy     = s.y + Math.sin(angle) * dist;

    this._ammo[ammoKey]--;

    if (this.world) {
      this.world.obstacles.push({
        x: cx - half, y: cy - half,
        w: side,      h: side,
        vx: Math.cos(angle) * INIT_SPEED,
        vy: Math.sin(angle) * INIT_SPEED,
        color: '#ea580c',
        _kicked: true,
        _kickDir: dir,
      });
      const cube = this.world.obstacles[this.world.obstacles.length - 1];
      if (typeof RuleRegistry !== 'undefined') RuleRegistry.onCubeSpawn(this, cube, dir);
    }

    // Flash animation
    this._kickAnims.push({ x: cx, y: cy, t0: performance.now() });

    this.draw();
    return true;
  }

  /** คืนจำนวน ammo คงเหลือ { front, back } */
  getAmmo() { return { ...this._ammo }; }

  /** teleport หุ่นไปตำแหน่ง (x, y) ทันที — ใช้โดย 3D drag
   *  @param {number} x  ตำแหน่งแนวนอน (cell units)
   *  @param {number} y  ตำแหน่งแนวตั้ง  (cell units) */
  teleport(x, y) {
    // ใช้ physics.ROBOT_R ถ้ามี (ตรงกับ collision engine จริง) fallback 0.38
    const r = this.physics?.ROBOT_R ?? this._robotConfig?.robotR ?? 0.38;
    this._state.x = Math.max(r, Math.min(this.COLS - r, x));
    this._state.y = Math.max(r, Math.min(this.ROWS - r, y));
    if (this.physics) this.physics.reset();   // หยุด momentum ทันที
    this.draw();
  }
  setMap(name) {
    // imgmap_ / mapimg_ keys ถูกจัดการโดย applyImageMap() ใน app.js → ไม่รับที่นี่
    if (typeof name === 'string' &&
        (name.startsWith('imgmap_') || name.startsWith('mapimg_'))) return;
    // เปลี่ยน map → ล้าง image bg และ real-size mode
    this._bgImage  = null;
    this._bgPixels = null;
    this._useRealSizeGrid = false;
    this._buildTrack(name);
    // รีเซ็ตตำแหน่งหุ่นให้ตรงกับ startX/Y — ใช้ world ก่อน (Map Editor V2)
    const t = this._track;
    this._state = {
      x:   this.world?.startX  ?? t?.startX  ?? 1.5,
      y:   this.world?.startY  ?? t?.startY  ?? this.ROWS / 2,
      dir: this.world?.startDir ?? t?.startDir ?? 0,
      m1: 0, m2: 0
    };
    this.trail = [];
    this._ammo      = { front: 4, back: 4 };
    this._kickAnims = [];
    if (this.physics) this.physics.reset();
    if (this.sensors) this.sensors.reset();
    this._clearRuntimeObstacles();
    this.draw();
  }

  /** กำหนดขนาดสนามจริง (cm) และปรับ COLS/ROWS ตามสัดส่วน
   *  applyToGrid=true → เปลี่ยน canvas/world ให้ตรงสัดส่วน (image maps เท่านั้น)
   *  applyToGrid=false → เก็บ metadata ไว้อ้างอิง ไม่เปลี่ยน grid */
  setRealSize(wCm, hCm, applyToGrid = false) {
    this._realWidthCm  = Math.max(30, wCm  || 240);
    this._realHeightCm = Math.max(30, hCm  || 120);
    this._useRealSizeGrid = applyToGrid;
    if (!applyToGrid) return;
    const CM = 30;   // cm ต่อ 1 cell (fixed reference grid)
    const nc = Math.max(2, Math.min(24, Math.round(this._realWidthCm  / CM)));
    const nr = Math.max(2, Math.min(16, Math.round(this._realHeightCm / CM)));
    if (nc === this.COLS && nr === this.ROWS) return;
    this.COLS = nc; this.ROWS = nr;
    this.canvas.width  = this.COLS * this.CELL;
    this.canvas.height = this.ROWS * this.CELL;
    this.world = new World(this.COLS, this.ROWS);
    if (this._state) {
      this._state.x = Math.max(0.5, Math.min(this.COLS - 0.5, this._state.x));
      this._state.y = Math.max(0.5, Math.min(this.ROWS - 0.5, this._state.y));
    }
    if (typeof fitCanvas === 'function') fitCanvas();
  }

  /** ปรับ physics ทั้งหมดให้สอดคล้องกับ cmPerCell ปัจจุบัน
   *
   *  MAX_SPD : baseSpd × (30 cm_ref / cmPerCell)  → ความเร็ว cm/s คงที่
   *  ROBOT_R : widthCm/2 / cmPerCell             → ขนาดหุ่นบน canvas ตรงตามจริง
   *  WHEELBASE: wheelbaseCm / cmPerCell            → torque/turning ถูกต้อง
   *
   *  ตัวอย่าง (baseSpd=4.5, robot 17.5×17.0 cm):
   *    สนาม 240×120 cm, 8col → cm=30 → MAX_SPD=4.5, R=0.292, WB=0.417
   *    สนาม 480×240 cm, 8col → cm=60 → MAX_SPD=2.25, R=0.146, WB=0.208
   *    สนาม 120×120 cm, 4col → cm=30 → MAX_SPD=4.5, R=0.292, WB=0.417 */
  applyPhysicsScale(cmPerCell) {
    const cm = Math.max(5, cmPerCell || 30);
    this._cmPerCell = cm;
    if (!this.physics) return;

    // MAX_SPD + sync cmPerCell ให้ physics เพื่อให้ speedCmPerSec ถูกต้อง
    const baseSpd = this._robotConfig?.maxSpeed ?? 4.5;
    this.physics.MAX_SPD    = Math.max(0.5, Math.min(12, baseSpd * (30 / cm)));
    this.physics._cmPerCell = cm;

    // ROBOT_R + WHEELBASE จาก robot model (ถ้ามี)
    // บันทึกลง _robotConfig ด้วยเพื่อให้ _buildTrack() ใช้ค่าที่ถูกต้องหลัง reset()
    const m = this._currentRobotModel;
    if (m) {
      const robotR    = Math.max(0.05, Math.min(1.5, (m.widthCm / 2) / cm));
      const wheelbase = Math.max(0.05, m.wheelbaseCm / cm);
      this.physics.ROBOT_R    = robotR;
      this.physics.WHEELBASE  = wheelbase;
      this._robotConfig.robotR    = robotR;
      this._robotConfig.wheelbase = wheelbase;
    }
  }

  /** เลือก robot model → อัปเดตขนาดจริง + โหลดรูป + apply physics
   *  บันทึกค่าลง _robotConfig ด้วย เพื่อให้ _buildTrack() ใช้ค่าที่ถูกต้องหลัง reset() */
  applyRobotModel(model) {
    this._currentRobotModel = model;
    if (model) {
      const cm = this._cmPerCell ?? 30;
      const robotR   = Math.max(0.05, Math.min(1.5, (model.widthCm   / 2) / cm));
      const wheelbase = Math.max(0.05, model.wheelbaseCm / cm);

      // บันทึกลง _robotConfig → persist ผ่าน _buildTrack() / reset()
      this._robotConfig.robotR    = robotR;
      this._robotConfig.wheelbase = wheelbase;

      // Apply ลง physics object ปัจจุบันทันที
      if (this.physics) {
        this.physics.ROBOT_R   = robotR;
        this.physics.WHEELBASE = wheelbase;
      }

      // Load top-view image
      if (model.image && model.image !== this._robotImageSrc) {
        this._robotImageSrc = model.image;
        const img = new Image();
        img.onload  = () => { this._robotImage = img; this.draw(); };
        img.onerror = () => { this._robotImage = null; this.draw(); };
        img.src = model.image;
      } else if (!model.image) {
        this._robotImageSrc = null;
        this._robotImage    = null;
      }
    }
    this.draw();
  }

  // ── Rendering ─────────────────────────────────────────────
  draw() {
    const { ctx, CELL:C, COLS, ROWS } = this;
    const W = COLS*C, H = ROWS*C;

    // ── คุณภาพการย่อ/ขยายภาพ — ตั้งทุกเฟรมเพราะการแก้ canvas.width รีเซ็ต ctx state ──
    // ภาพสนามต้นฉบับความละเอียดสูง (เช่น 2362px) ถูกย่อลง canvas → high quality = คมขึ้น
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Background
    ctx.fillStyle = '#f8f8f0';   // white "floor"
    ctx.fillRect(0,0,W,H);

    if (this._bgImage) {
      // ── ใช้ภาพอัปโหลด: วาดภาพเต็ม, ซ่อน grid และ zone overlay ──
      ctx.drawImage(this._bgImage, 0, 0, W, H);
      // วาดเฉพาะ obstacles บนภาพ
      if (this.world) {
        for (const obs of this.world.obstacles) {
          ctx.fillStyle   = obs.color || '#5a5a78';
          ctx.strokeStyle = 'rgba(0,0,0,0.5)';
          ctx.lineWidth   = 1;
          ctx.fillRect(obs.x*C, obs.y*C, obs.w*C, obs.h*C);
          ctx.strokeRect(obs.x*C, obs.y*C, obs.w*C, obs.h*C);
        }
      }
    } else {
      // ── สนาม digital: grid + zones + track ──
      ctx.strokeStyle = '#e8e8e0'; ctx.lineWidth = 0.5;
      for (let r=0;r<=ROWS;r++){ctx.beginPath();ctx.moveTo(0,r*C);ctx.lineTo(W,r*C);ctx.stroke();}
      for (let c=0;c<=COLS;c++){ctx.beginPath();ctx.moveTo(c*C,0);ctx.lineTo(c*C,H);ctx.stroke();}
      this._drawWorld(ctx, C);
      this._drawTrack(ctx, C);
    }

    // Trail
    if (this.showTrail && this.trail.length > 1) {
      ctx.beginPath();
      ctx.moveTo(this.trail[0][0]*C, this.trail[0][1]*C);
      for (let i=1;i<this.trail.length;i++) ctx.lineTo(this.trail[i][0]*C, this.trail[i][1]*C);
      ctx.strokeStyle = 'rgba(100,140,240,0.3)';
      ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    }

    // Robot
    this._updateHeldCan();
    this._drawCans(ctx, C);
    this._drawRobot(ctx, C);
    this._drawHeldCan(ctx, C);   // กระป๋องที่คีบ → วาดทับแขน (ดูเหมือนถูกจับ)

    // Sensor overlay (line sensors)
    this._drawSensors(ctx, C);

    // Campaign overlay
    if (typeof RuleRegistry !== 'undefined') RuleRegistry.drawOverlay(ctx, C, this);

    // Debug overlay (DebugPanel raycast viz)
    if (typeof debugPanel !== 'undefined') debugPanel.drawOverlay(ctx, C);

    // ── Kick flash animations ─────────────────────────────────
    const now = performance.now();
    this._kickAnims = this._kickAnims.filter(a => {
      const t = (now - a.t0) / 180;   // 180 ms duration
      if (t >= 1) return false;
      const r = 0.38 * Math.sqrt(t);
      ctx.beginPath();
      ctx.arc(a.x * C, a.y * C, r * C, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(234,88,12,${(1 - t) * 0.75})`;
      ctx.lineWidth   = Math.max(1, 3 * (1 - t));
      ctx.stroke();
      return true;
    });

  }

  // ── World elements rendering ──────────────────────────────
  _drawWorld(ctx, C) {
    if (!this.world) return;

    // Zones (colored floor areas)
    for (const z of this.world.zones) {
      ctx.fillStyle = z.color || 'rgba(100,200,100,0.3)';
      ctx.fillRect(z.x*C, z.y*C, z.w*C, z.h*C);
      if (z.label) {
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.font = `bold ${C*0.20}px 'Segoe UI',sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(z.label, (z.x + z.w/2)*C, (z.y + z.h/2)*C);
        ctx.restore();
      }
    }

    // Obstacles (solid blocks)
    for (const obs of this.world.obstacles) {
      ctx.fillStyle   = obs.color || '#5a5a78';
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth   = 1;
      ctx.fillRect(obs.x*C, obs.y*C, obs.w*C, obs.h*C);
      ctx.strokeRect(obs.x*C, obs.y*C, obs.w*C, obs.h*C);
    }

    // Walls (thick lines)
    if (this.world.walls.length > 0) {
      ctx.strokeStyle = '#2a2040';
      ctx.lineCap     = 'round';
      for (const wall of this.world.walls) {
        ctx.lineWidth = (wall.thickness ?? 0.07) * C * 1.4;
        ctx.beginPath();
        ctx.moveTo(wall.x1*C, wall.y1*C);
        ctx.lineTo(wall.x2*C, wall.y2*C);
        ctx.stroke();
      }
    }

    // Targets
    for (const t of this.world.targets) {
      const done = t.reached;
      ctx.fillStyle   = done ? 'rgba(166,227,161,0.55)' : 'rgba(249,226,175,0.6)';
      ctx.strokeStyle = done ? '#a6e3a1' : '#f9e2af';
      ctx.lineWidth   = 2;
      ctx.beginPath(); ctx.arc(t.x*C, t.y*C, t.r*C, 0, Math.PI*2);
      ctx.fill(); ctx.stroke();
      if (t.label) {
        ctx.fillStyle = done ? '#a6e3a1' : '#f9e2af';
        ctx.font = `bold ${C*0.20}px sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(t.label, t.x*C, t.y*C);
      }
    }

    // Checkpoints (dashed circles with order number)
    this.world.checkpoints.forEach((cp, i) => {
      const done = cp.reached;
      ctx.fillStyle   = done ? 'rgba(137,180,250,0.35)' : 'rgba(203,166,247,0.35)';
      ctx.strokeStyle = done ? '#89b4fa' : '#cba6f7';
      ctx.lineWidth   = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.arc(cp.x*C, cp.y*C, cp.r*C, 0, Math.PI*2);
      ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = done ? '#89b4fa' : '#cba6f7';
      ctx.font = `bold ${C*0.22}px sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i+1), cp.x*C, cp.y*C);
    });

    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; // reset

    // Line Tracks (เส้นดำ — เหมือนเทปบนสนามจริง)
    if (this.world.lineTracks && this.world.lineTracks.length > 0) {
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth   = C * 0.13;   // ≈ 2 cm จริง
      ctx.lineJoin    = 'round';
      ctx.lineCap     = 'round';
      for (const lt of this.world.lineTracks) {
        const pts = lt.pts;
        if (!pts || pts.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0][0]*C, pts[0][1]*C);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0]*C, pts[i][1]*C);
        if (lt.closed) ctx.closePath();
        ctx.stroke();
      }
    }
  }

  _drawTrack(ctx, C) {
    if (!this._track) return;
    const paths = this._track.paths
      ? this._track.paths
      : [{ pts: this._track.pts, closed: this._track.closed }];

    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth   = C * 0.13; // ≈ 3.9 cm จริง (เส้นกำแพง 2 cm + margin)
    ctx.lineJoin    = 'round'; ctx.lineCap = 'round';

    for (const p of paths) {
      const pts = p.pts;
      if (!pts || pts.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0][0]*C, pts[0][1]*C);
      for (let i=1;i<pts.length;i++) ctx.lineTo(pts[i][0]*C, pts[i][1]*C);
      if (p.closed) ctx.closePath();
      ctx.stroke();
    }

    // Draw intersection dots for grid maps
    if (this._track._gridXs && this._track._gridYs) {
      ctx.fillStyle = '#f8f8f0';
      for (const x of this._track._gridXs) {
        for (const y of this._track._gridYs) {
          ctx.beginPath();
          ctx.arc(x*C, y*C, C*0.12, 0, Math.PI*2);
          ctx.fill();
        }
      }
    }
  }

  _drawRobot(ctx, C) {
    const { x, y, dir, m1, m2 } = this._state;

    // ── ขนาดหุ่นเป็น pixel: ใช้มิติจริง (cm) ถ้ามี model ──────
    // หลังจาก ctx.rotate(dir): แกน X = ทิศเดินหน้า, แกน Y = ซ้าย-ขวา
    //   fwdPx = heightCm → ขนาดตามแกน X (หน้า-หลัง, ทิศเดินหน้า)
    //   sidPx = widthCm  → ขนาดตามแกน Y (ซ้าย-ขวา)
    const model  = this._currentRobotModel;
    const cmPer  = this._cmPerCell ?? 30;
    const fwdPx  = model ? Math.max(4, model.heightCm / cmPer * C) : C * 0.76;
    const sidPx  = model ? Math.max(4, model.widthCm  / cmPer * C) : C * 0.76;
    const sz     = Math.max(fwdPx, sidPx);  // reference ขนาดใหญ่สุด

    ctx.save();
    ctx.translate(x*C, y*C);
    ctx.rotate(dir);

    // ── ถ้ามีรูปหุ่น top-view → วาดรูปตามสัดส่วนจริง ─────────
    if (this._robotImage) {
      // fwdPx = ความยาวหน้า-หลัง (แกน X local), sidPx = ความกว้างซ้าย-ขวา (แกน Y local)
      ctx.drawImage(this._robotImage, -fwdPx/2, -sidPx/2, fwdPx, sidPx);
      this._drawWheel(ctx, fwdPx, -sidPx*0.5, m1);
      this._drawWheel(ctx, fwdPx,  sidPx*0.5, m2);
      if (model?.gripper) this._drawGripper(ctx, fwdPx, sidPx);
      this._drawFrontMarker(ctx, fwdPx, sidPx);
      ctx.restore();
      return;
    }

    // ── PCB Top-View Style ───────────────────────────────────────
    const R = sz * 0.12;  // corner radius

    // Drop shadow
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(2, 5, fwdPx*0.44, sidPx*0.28, 0, 0, Math.PI*2);
    ctx.fill();

    // ── PCB Body (สีเขียว FR4) ──
    const pcbGr = ctx.createLinearGradient(-fwdPx/2, -sidPx/2, fwdPx/2, sidPx/2);
    pcbGr.addColorStop(0, '#1e5535');
    pcbGr.addColorStop(0.5, '#164a2a');
    pcbGr.addColorStop(1, '#0f3520');
    ctx.fillStyle = pcbGr;
    this._roundRect(ctx, -fwdPx/2, -sidPx/2, fwdPx, sidPx, R);
    ctx.fill();

    // PCB edge highlight (silk-screen border)
    ctx.strokeStyle = '#2d7a4a';
    ctx.lineWidth = 1.2;
    this._roundRect(ctx, -fwdPx/2, -sidPx/2, fwdPx, sidPx, R);
    ctx.stroke();

    // Inner silk-screen frame (เส้นขอบใน)
    ctx.strokeStyle = 'rgba(45,122,74,0.4)';
    ctx.lineWidth = 0.6;
    this._roundRect(ctx, -fwdPx/2+3, -sidPx/2+3, fwdPx-6, sidPx-6, R*0.6);
    ctx.stroke();

    // ── Mounting holes มุม ──
    const holeR = sz * 0.055;
    const hx = fwdPx/2 - sz*0.12,  hy = sidPx/2 - sz*0.12;
    for (const [ex, ey] of [[hx,hy],[hx,-hy],[-hx,hy],[-hx,-hy]]) {
      ctx.beginPath(); ctx.arc(ex, ey, holeR*1.7, 0, Math.PI*2);
      ctx.fillStyle = '#c8943a'; ctx.fill();
      ctx.beginPath(); ctx.arc(ex, ey, holeR, 0, Math.PI*2);
      ctx.fillStyle = '#082010'; ctx.fill();
      ctx.strokeStyle = 'rgba(200,148,58,0.5)'; ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    // ── TB6612FNG Driver chip ──
    const chipW = sidPx * 0.52, chipH = fwdPx * 0.38;
    const chipX = -chipW/2, chipY = fwdPx*0.04 - chipH/2;
    ctx.fillStyle = '#0a0a0a';
    this._roundRect(ctx, chipX, chipY, chipW, chipH, 2);
    ctx.fill();
    ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 0.8;
    this._roundRect(ctx, chipX, chipY, chipW, chipH, 2);
    ctx.stroke();
    ctx.fillStyle = '#b8a060';
    const pinW = chipH*0.12, pinH = chipH*0.09, pinCount = 5;
    for (let p = 0; p < pinCount; p++) {
      const py = chipY + chipH*0.15 + p * (chipH*0.7/(pinCount-1));
      ctx.fillRect(chipX - pinW - 0.5, py, pinW, pinH);
      ctx.fillRect(chipX + chipW + 0.5, py, pinW, pinH);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = `bold ${Math.max(4, sz*0.13)}px monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('TB6612', 0, chipY + chipH*0.38);
    ctx.font = `${Math.max(3.5, sz*0.10)}px monospace`;
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillText('FNG', 0, chipY + chipH*0.72);

    // ── LiPo Battery ──
    const batW = sidPx * 0.55, batH = fwdPx * 0.28;
    const batX = -batW/2, batY = -fwdPx/2 + sz*0.12;
    const batGr = ctx.createLinearGradient(batX, batY, batX+batW, batY+batH);
    batGr.addColorStop(0, '#1a2060');
    batGr.addColorStop(1, '#2a308a');
    ctx.fillStyle = batGr;
    this._roundRect(ctx, batX, batY, batW, batH, 2.5);
    ctx.fill();
    ctx.strokeStyle = '#4455bb'; ctx.lineWidth = 0.8;
    this._roundRect(ctx, batX, batY, batW, batH, 2.5);
    ctx.stroke();
    ctx.fillStyle = '#e04444';
    ctx.fillRect(batX + batW*0.18, batY - 2.5, batW*0.18, 2.5);
    ctx.fillStyle = '#444';
    ctx.fillRect(batX + batW*0.54, batY - 2.5, batW*0.18, 2.5);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.font = `${Math.max(3, sz*0.09)}px monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('LiPo 2S', 0, batY + batH*0.45);

    // ── Motor blocks ──
    const mW = fwdPx * 0.20, mH = sidPx * 0.28;
    const mY_top = -sidPx*0.5 + mH*0.1,  mY_bot = sidPx*0.5 - mH*1.1;
    const mX = fwdPx/2 - mW - sz*0.08;
    for (const my of [mY_top, mY_bot]) {
      ctx.fillStyle = '#1a0f05';
      this._roundRect(ctx, mX, my, mW, mH, 1.5); ctx.fill();
      ctx.strokeStyle = '#8b4a1a'; ctx.lineWidth = 0.7;
      this._roundRect(ctx, mX, my, mW, mH, 1.5); ctx.stroke();
      ctx.beginPath(); ctx.arc(mX + mW*0.55, my + mH/2, sz*0.04, 0, Math.PI*2);
      ctx.fillStyle = '#555'; ctx.fill();
    }

    // ── BNO055 Gyro ──
    const gSize = sz * 0.14;
    const gX = fwdPx/2 - gSize - sz*0.08, gY = -sz*0.08 - gSize/2;
    ctx.fillStyle = '#1a1030';
    this._roundRect(ctx, gX, gY, gSize, gSize, 1); ctx.fill();
    ctx.strokeStyle = '#5533aa'; ctx.lineWidth = 0.6;
    this._roundRect(ctx, gX, gY, gSize, gSize, 1); ctx.stroke();
    ctx.fillStyle = 'rgba(170,120,255,0.5)';
    ctx.font = `${Math.max(3, sz*0.08)}px monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('IMU', gX + gSize/2, gY + gSize/2);

    // ── Sensor bar ──
    const sbW = sidPx * 0.72, sbH = sz * 0.09;
    const sbX = fwdPx/2 - sbH - sz*0.04, sbY = -sbW/2;
    ctx.fillStyle = '#0a1a0f';
    ctx.fillRect(sbX, sbY, sbH, sbW);
    ctx.strokeStyle = 'rgba(45,122,74,0.6)'; ctx.lineWidth = 0.6;
    ctx.strokeRect(sbX, sbY, sbH, sbW);

    // ── Wheels ──
    this._drawWheel(ctx, fwdPx, -sidPx*0.5, m1);
    this._drawWheel(ctx, fwdPx,  sidPx*0.5, m2);

    this._drawFrontMarker(ctx, fwdPx, sidPx);

    ctx.restore();
  }

  /**
   * แขนคีบ parallel-jaw (วาดในเฟรม robot-local, +X = หน้า) — อ้า/หุบจริง
   * _gripper = true → หุบ (คีบ) · false/undefined → อ้า (ปล่อย)
   * lerp _gripAnim ทุกเฟรมเพื่อให้ขยับนุ่มนวล
   */
  _drawGripper(ctx, fwdPx, sidPx) {
    const target = this._gripper ? 0 : 1;          // 1 = อ้า, 0 = หุบ
    if (this._gripAnim == null) this._gripAnim = target;
    this._gripAnim += (target - this._gripAnim) * 0.3;
    const a = this._gripAnim;

    // หุบสุด = closeGap · แต่ถ้ากำลังหนีบกระป๋อง → หุบแค่พอดีเส้นผ่านศูนย์กลางกระป๋อง
    //   (เผื่อยางปลายนิ้วนิดหน่อย) ให้ดูเหมือนกำลัง "จับ" ไม่ใช่บีบทะลุ
    const openGap  = sidPx * 0.66, closeGap = sidPx * 0.26;
    let gripGap = closeGap;
    const model = this._currentRobotModel;
    if (this._heldCan && model) {
      const canDiaPx = (this._heldCan.r * 2) * (this._cmPerCell ?? 30) / model.widthCm * sidPx;
      gripGap = Math.max(closeGap, Math.min(openGap, canDiaPx + 4));
    }
    const gap   = gripGap + (openGap - gripGap) * a;
    const baseX = fwdPx * 0.5 - 2;
    const len   = Math.max(8, fwdPx * 0.36);
    const w     = Math.max(3, sidPx * 0.13);

    ctx.save();
    // ก้านเชื่อมสองนิ้ว
    ctx.fillStyle = '#3f4a5a';
    this._roundRect(ctx, baseX - 4, -gap/2 - w/2, 6, gap + w, 2); ctx.fill();
    // สองนิ้ว parallel-jaw (สีส้ม) + ยางปลายนิ้ว
    for (const s of [-1, 1]) {
      const jy = s * gap / 2;
      ctx.fillStyle = '#f97316'; ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 1.4;
      this._roundRect(ctx, baseX, jy - w/2, len, w, 2.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1f2937'; ctx.fillRect(baseX + len - 4, jy - w/2, 4, w);
    }
    ctx.restore();
  }

  // ── กระป๋อง (top-view) สำหรับหุ่นคีบ ──────────────────────
  _drawCan(ctx, can, C) {
    const x = can.x * C, y = can.y * C, r = (can.r || 0.11) * C;
    // ถูกคีบ = ยกลอยขึ้น → เงาเหลื่อมไกล+จาง · กระป๋องใหญ่ขึ้นนิด (perspective)
    const lift = can.held ? 1 : 0;
    const shOff = 2 + lift * 5, shA = lift ? 0.12 : 0.18;
    const rr   = r * (1 + lift * 0.10);
    ctx.fillStyle = `rgba(0,0,0,${shA})`;
    ctx.beginPath(); ctx.ellipse(x + shOff*0.7, y + shOff, r, r * 0.9, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#9ca3af';                       // ตัวกระป๋องเงิน
    ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill();
    ctx.strokeStyle = '#6b7280'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.strokeStyle = '#ef4444'; ctx.lineWidth = Math.max(2, rr * 0.5);  // ฉลากแดง
    ctx.beginPath(); ctx.arc(x, y, rr * 0.56, 0, 7); ctx.stroke();
    ctx.fillStyle = '#e5e7eb';                       // ฝา
    ctx.beginPath(); ctx.arc(x, y, rr * 0.32, 0, 7); ctx.fill();
    if (can.held) {                                  // ไฮไลต์ตอนถูกคีบ
      ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]);
      ctx.beginPath(); ctx.arc(x, y, rr + 3, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    }
  }
  _drawCans(ctx, C)    { for (const can of this._cans) if (!can.held) this._drawCan(ctx, can, C); }
  _drawHeldCan(ctx, C) { if (this._heldCan) this._drawCan(ctx, this._heldCan, C); }

  /** ลูกศรบอก "ด้านหน้า" — วาดในเฟรมที่หมุนตาม dir แล้ว (+X = หน้า) */
  _drawFrontMarker(ctx, fwdPx, sidPx) {
    const tip  = fwdPx/2 + Math.max(5, fwdPx*0.18);  // ปลายลูกศรพ้นขอบหน้า
    const base = fwdPx/2 - 1;
    const half = Math.min(sidPx*0.30, fwdPx*0.22);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tip, 0);
    ctx.lineTo(base, -half);
    ctx.lineTo(base,  half);
    ctx.closePath();
    ctx.fillStyle   = '#22d3ee';            // cyan = หน้า
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur  = 7;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth   = 1;
    ctx.stroke();
    ctx.restore();
  }

  _drawSensors(ctx, C) {
    const s = this._state;
    const perpAngle = s.dir + Math.PI / 2;
    const slots = this.sensorSlots;   // ← อ้างจาก config กลาง (ที่เดียวกับ _readSensor)

    for (let i = 0; i < slots.length; i++) {
      const { fwd, perp } = slots[i];
      const sx = (s.x + fwd * Math.cos(s.dir) + perp * Math.cos(perpAngle)) * C;
      const sy = (s.y + fwd * Math.sin(s.dir) + perp * Math.sin(perpAngle)) * C;
      const onLine = this._readSensor(i) < 200;

      ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fillStyle   = onLine ? '#f38ba8' : '#a6e3a1';
      ctx.strokeStyle = onLine ? '#c0304f' : '#3a9a5a';
      ctx.lineWidth   = 1.5;
      ctx.fill(); ctx.stroke();
    }
  }

  _drawWheel(ctx, sz, sy, power) {
    // ล้อยาง: ความกว้าง=sz*0.52, หนา=sz*0.13
    const h = sz * 0.52, w = sz * 0.13, x = -h/2;
    const sign = sy < 0 ? -1 : 1;   // ล้อซ้าย(sign=-1) หรือ ขวา(sign=1)
    const wy = sy - sign * w/2;

    // tire body (ยางดำ)
    const tireGr = ctx.createLinearGradient(x, wy, x, wy + sign*w);
    tireGr.addColorStop(0, '#1a1a1a');
    tireGr.addColorStop(0.4, '#3a3a3a');
    tireGr.addColorStop(1, '#111');
    ctx.fillStyle = tireGr;
    ctx.fillRect(x, wy, h, sign * w);

    // ดอกยาง
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    for (let tx = x + 3; tx < x + h - 5; tx += 6) {
      ctx.fillRect(tx, wy + sign*1, 3.5, sign * (w - 2));
    }

    // power glow ที่ขอบล้อ
    if (power && Math.abs(power) > 2) {
      const glowColor = power > 0 ? 'rgba(166,227,161,0.55)' : 'rgba(243,139,168,0.55)';
      ctx.fillStyle = glowColor;
      const fillLen = Math.abs(power) / 100 * h;
      ctx.fillRect(x + h/2, wy, power > 0 ? fillLen : -fillLen, sign * (w*0.35));
    }

    // rim สีขาวบาง (ขอบนอก)
    ctx.strokeStyle = 'rgba(90,90,90,0.7)';
    ctx.lineWidth = 0.6;
    ctx.strokeRect(x, wy, h, sign * w);
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x+r,y);
    ctx.lineTo(x+w-r,y); ctx.arcTo(x+w,y,   x+w,y+r,   r);
    ctx.lineTo(x+w,y+h-r); ctx.arcTo(x+w,y+h, x+w-r,y+h, r);
    ctx.lineTo(x+r,y+h); ctx.arcTo(x,y+h,   x,y+h-r,   r);
    ctx.lineTo(x,y+r);   ctx.arcTo(x,y,     x+r,y,     r);
    ctx.closePath();
  }
}
