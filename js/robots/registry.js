/* ============================================================
 *  robots/registry.js — Robot Model Registry
 *
 *  แต่ละ entry = "แบบหุ่นยนต์" ที่กำหนดขนาดจริง (cm)
 *  ผู้พัฒนาเพิ่ม entry ใหม่ใน ROBOT_MODELS ได้เลย
 *  หุ่นจะแสดงผลบน canvas ตามสัดส่วนจริงเทียบกับสนาม
 *
 *  sensors.line — ตำแหน่ง line sensor จากจุดศูนย์กลางหุ่น (cm)
 *    xCm: + = ขวา  − = ซ้าย
 *    yCm: + = หน้า  − = หลัง
 *  sensors.tof  — เปิด/ปิด ToF แต่ละทิศ
 * ============================================================ */

// ── Default sensor layout (cm) — ใช้เมื่อ robot model ไม่ได้กำหนด sensors ────
// ค่าเหล่านี้ตรงกับ DEFAULT_SENSOR_SLOTS ใน sim.js (ที่ 30 cm/cell)
const DEFAULT_SENSOR_LAYOUT = {
  line: [
    { pin:'A0', xCm: -6.0, yCm:  9.6, label:'หน้า-ซ้าย' },
    { pin:'A1', xCm:  6.0, yCm:  9.6, label:'หน้า-ขวา'  },
    { pin:'A2', xCm: -6.0, yCm: -9.6, label:'หลัง-ซ้าย' },
    { pin:'A3', xCm:  6.0, yCm: -9.6, label:'หลัง-ขวา'  },
  ],
  tof: { front:true, back:true, left:true, right:true },
};

const ROBOT_MODELS = {

  /* ─── RazorBot v1 ────────────────────────────────────────── */
  'razor_v1': {
    id:          'razor_v1',
    name:        'RazorBot v1',
    version:     '1.0',
    description: '4WD differential drive · TB6612FNG · 16GA 1000rpm · BNO055 Gyro',
    _builtin:    true,   // ลบ/แก้ชื่อไม่ได้

    // ── ขนาดตัวจริง (cm) ────────────────────────────────────
    widthCm:     16.0,
    heightCm:    17.0,
    wheelbaseCm: 14.0,

    // ── รูปหุ่น (top-view) ───────────────────────────────────
    image: 'assets/robot_sprite.svg',

    // ── ตำแหน่ง sensor ───────────────────────────────────────
    sensors: {
      line: [
        { pin:'A0', xCm: -6.0, yCm:  9.6, label:'หน้า-ซ้าย' },
        { pin:'A1', xCm:  6.0, yCm:  9.6, label:'หน้า-ขวา'  },
        { pin:'A2', xCm: -6.0, yCm: -9.6, label:'หลัง-ซ้าย' },
        { pin:'A3', xCm:  6.0, yCm: -9.6, label:'หลัง-ขวา'  },
      ],
      tof: { front:true, back:true, left:true, right:true },
    },

    // ── เมนูบล็อกของหุ่นตัวนี้ (per-robot toolbox) ──
    toolbox: ['razors3','motion','launcher','advanced','sensors','timing','sound','serial'],
  },

  /* ─── GripperBot — หุ่นคีบกระป๋อง (2WD · 8+8 line PID · Gyro · Gripper) ─── */
  'gripper_v1': {
    id:          'gripper_v1',
    name:        'GripperBot (คีบกระป๋อง)',
    version:     '1.0',
    description: '2WD · เซนเซอร์เส้น 8 หน้า + 8 หลัง (PID) · Gyro · แขนคีบกระป๋อง',
    _builtin:    true,

    widthCm:     18.0,
    heightCm:    20.0,
    wheelbaseCm: 15.0,
    image:       'assets/gripper_sprite.svg?v=2',   // Tiger เหลือง-ดำ (แขนคีบ parallel-jaw วาดด้วยโค้ด)

    sensors: {
      // 8 เซนเซอร์หน้า A0–A7 (เรียงซ้าย→ขวา) · 8 เซนเซอร์หลัง A8–A15
      line: [
        { pin:'A0', xCm:-7, yCm: 9.6, label:'F1' }, { pin:'A1', xCm:-5, yCm: 9.6, label:'F2' },
        { pin:'A2', xCm:-3, yCm: 9.6, label:'F3' }, { pin:'A3', xCm:-1, yCm: 9.6, label:'F4' },
        { pin:'A4', xCm: 1, yCm: 9.6, label:'F5' }, { pin:'A5', xCm: 3, yCm: 9.6, label:'F6' },
        { pin:'A6', xCm: 5, yCm: 9.6, label:'F7' }, { pin:'A7', xCm: 7, yCm: 9.6, label:'F8' },
        { pin:'A8', xCm:-7, yCm:-9.6, label:'B1' }, { pin:'A9', xCm:-5, yCm:-9.6, label:'B2' },
        { pin:'A10',xCm:-3, yCm:-9.6, label:'B3' }, { pin:'A11',xCm:-1, yCm:-9.6, label:'B4' },
        { pin:'A12',xCm: 1, yCm:-9.6, label:'B5' }, { pin:'A13',xCm: 3, yCm:-9.6, label:'B6' },
        { pin:'A14',xCm: 5, yCm:-9.6, label:'B7' }, { pin:'A15',xCm: 7, yCm:-9.6, label:'B8' },
      ],
      tof: { front:true, back:true, left:false, right:false },
    },

    // มีแขนคีบ (sim วาดแขน parallel-jaw + อ้า/หุบตาม gripClose/gripOpen)
    gripper: true,

    // เมนูบล็อก: Gripper + Line PID แทน Launcher · ไม่มี RAZORS3
    toolbox: ['motion','gripper','linepid','advanced','sensors','timing','sound','serial'],
  },

  /* ─── เพิ่ม robot model ใหม่ที่นี่ ─────────────────────────
  'my_robot': {
    id:          'my_robot',
    name:        'My Custom Robot',
    version:     '1.0',
    description: '...',
    widthCm:     20.0,
    heightCm:    22.0,
    wheelbaseCm: 15.0,
    image:       null,
    sensors: {
      line: [
        { pin:'A0', xCm: -5.0, yCm:  9.0, label:'หน้า-ซ้าย' },
        { pin:'A1', xCm:  5.0, yCm:  9.0, label:'หน้า-ขวา'  },
      ],
      tof: { front:true, back:false, left:false, right:false },
    },
  },
  ─────────────────────────────────────────────────────────── */

};

// ── Custom robots (จาก Robot Designer → localStorage) ────────
const LS_CUSTOM = 'razorbot_custom_robots';

function _loadCustomModels() {
  try {
    const raw = localStorage.getItem(LS_CUSTOM);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function _saveCustomModels(map) {
  try { localStorage.setItem(LS_CUSTOM, JSON.stringify(map)); } catch {}
}

// ── Public API ────────────────────────────────────────────────

/** คืน robot ทั้งหมด (builtin + custom) */
function getRobotModels() {
  const custom = Object.values(_loadCustomModels());
  return [...Object.values(ROBOT_MODELS), ...custom];
}

/** คืน robot model จาก id (builtin หรือ custom) */
function getRobotModel(id) {
  return ROBOT_MODELS[id] ?? (_loadCustomModels()[id] ?? null);
}

/** บันทึก custom robot (จาก Designer) */
function saveCustomRobot(model) {
  const map = _loadCustomModels();
  map[model.id] = { ...model, _builtin: false };
  _saveCustomModels(map);
}

/** ลบ custom robot */
function deleteCustomRobot(id) {
  if (ROBOT_MODELS[id]) return false; // ลบ builtin ไม่ได้
  const map = _loadCustomModels();
  delete map[id];
  _saveCustomModels(map);
  return true;
}

/** DEFAULT layout สำหรับ robot ที่ไม่ได้กำหนด sensors */
function getDefaultSensorLayout() { return DEFAULT_SENSOR_LAYOUT; }
