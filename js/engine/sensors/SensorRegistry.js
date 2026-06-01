/* ============================================================
 *  SensorRegistry.js — ศูนย์กลางลงทะเบียนเซ็นเซอร์
 *
 *  เพิ่มเซ็นเซอร์ใหม่ = สร้าง class + เรียก SensorRegistry.register()
 *  ไม่ต้องแก้ exec.js, sim.js, SensorHub หรือ DebugPanel
 *
 *  แต่ละ sensor type ต้องมี:
 *    - typeName: string           ← ชื่อ type (เช่น 'gyro', 'tof', 'ir_array')
 *    - create(deps, opts): object ← สร้าง instance (deps = { world, raycaster, sim })
 *    - builtins(instance): object ← คืน { name: fn } ที่ exec.js เพิ่มเป็น builtin
 *    - snapshot(instance, robot, nowMs): object ← ค่าสำหรับ DebugPanel
 *    - update?(instance, robot, physics, dtSec) ← เรียกทุก physics step (optional)
 *    - reset?(instance) ← เรียกตอน reset (optional)
 * ============================================================ */

const SensorRegistry = (() => {
  const _types = {};

  /**
   * ลงทะเบียน sensor type
   * @param {string} typeName
   * @param {object} descriptor  { create, builtins, snapshot, update?, reset? }
   */
  function register(typeName, descriptor) {
    if (_types[typeName]) console.warn(`[SensorRegistry] overwriting '${typeName}'`);
    _types[typeName] = descriptor;
  }

  /** คืน descriptor ของ type (หรือ null) */
  function get(typeName) { return _types[typeName] ?? null; }

  /** คืน type names ทั้งหมดที่ลงทะเบียนแล้ว */
  function list() { return Object.keys(_types); }

  /**
   * สร้าง sensor instances ตาม builtinSensors list จาก Robot Profile
   * @param {string[]} sensorList  เช่น ['gyro','encoder','tof_front','color_tcs34725']
   * @param {object} deps          { world, raycaster, sim }
   * @param {object} opts           config เพิ่มเติมต่อ sensor (key = typeName)
   * @returns {{ instances: Map, builtins: object, snapshot: fn, update: fn, reset: fn }}
   */
  function createHub(sensorList, deps, opts = {}) {
    const instances = new Map();
    const allBuiltins = {};

    for (const typeName of sensorList) {
      const desc = _types[typeName];
      if (!desc) { console.warn(`[SensorRegistry] unknown sensor type: '${typeName}'`); continue; }
      const inst = desc.create(deps, opts[typeName] || {});
      instances.set(typeName, inst);

      // รวม builtins — ส่ง deps เพื่อให้ builtins เข้าถึง sim._state / sim._simMs ได้
      const bi = desc.builtins ? desc.builtins(inst, deps) : {};
      Object.assign(allBuiltins, bi);
    }

    return {
      instances,
      builtins: allBuiltins,

      update(robot, physics, dtSec) {
        for (const [tn, inst] of instances) {
          const desc = _types[tn];
          if (desc.update) desc.update(inst, robot, physics, dtSec);
        }
      },

      reset() {
        for (const [tn, inst] of instances) {
          const desc = _types[tn];
          if (desc.reset) desc.reset(inst);
        }
      },

      snapshot(robot, nowMs) {
        const snap = {};
        for (const [tn, inst] of instances) {
          const desc = _types[tn];
          if (desc.snapshot) Object.assign(snap, desc.snapshot(inst, robot, nowMs));
        }
        return snap;
      }
    };
  }

  return { register, get, list, createHub };
})();


// ════════════════════════════════════════════════════════════════
//  ลงทะเบียนเซ็นเซอร์มาตรฐาน (ย้ายมาจาก VirtualSensors.js)
// ════════════════════════════════════════════════════════════════

SensorRegistry.register('gyro', {
  create(deps, opts) { return new GyroSensor(opts); },
  builtins(inst) {
    return {
      gyroRead()  { return inst.readDeg(); },
      gyroZero()  { inst.zero(); },
    };
  },
  snapshot(inst) {
    return { gyro_deg: inst.readDeg().toFixed(1) };
  },
  update(inst, robot, physics, dt) { inst.update(physics.angularVelocity, dt); },
  reset(inst) { inst.reset(); },
});

SensorRegistry.register('encoder', {
  create(deps, opts) { return new EncoderSensor(opts); },
  builtins(inst) {
    return {
      encoderLeft()  { return inst.readLeft(); },
      encoderRight() { return inst.readRight(); },
      encoderReset() { inst.reset(); },
      distCm()       { return inst.distCm(); },
    };
  },
  snapshot(inst) {
    return {
      enc_left: inst.readLeft(), enc_right: inst.readRight(),
      dist_cm: inst.distCm().toFixed(1),
    };
  },
  update(inst, robot, physics, dt) { inst.update(robot.m1, robot.m2, physics.MAX_SPD, dt); },
  reset(inst) { inst.reset(); },
});

SensorRegistry.register('tof_front', {
  create(deps, opts) { return new TOFSensor(deps.raycaster, { angleOffset: 0, ...opts }); },
  builtins(inst, deps) {
    return { tofFront() { return inst.readCm(deps.sim?._state ?? {}, deps.sim?._simMs ?? 0); } };
  },
  snapshot(inst, robot, nowMs) { return { tof_front: inst.readCm(robot, nowMs) }; },
  reset(inst) { inst.reset(); },
});

SensorRegistry.register('tof_left', {
  create(deps, opts) { return new TOFSensor(deps.raycaster, { angleOffset: -Math.PI/2, ...opts }); },
  builtins(inst, deps) {
    return { tofLeft() { return inst.readCm(deps.sim?._state ?? {}, deps.sim?._simMs ?? 0); } };
  },
  snapshot(inst, robot, nowMs) { return { tof_left: inst.readCm(robot, nowMs) }; },
  reset(inst) { inst.reset(); },
});

SensorRegistry.register('tof_right', {
  create(deps, opts) { return new TOFSensor(deps.raycaster, { angleOffset: Math.PI/2, ...opts }); },
  builtins(inst, deps) {
    return { tofRight() { return inst.readCm(deps.sim?._state ?? {}, deps.sim?._simMs ?? 0); } };
  },
  snapshot(inst, robot, nowMs) { return { tof_right: inst.readCm(robot, nowMs) }; },
  reset(inst) { inst.reset(); },
});

SensorRegistry.register('tof_back', {
  create(deps, opts) { return new TOFSensor(deps.raycaster, { angleOffset: Math.PI, ...opts }); },
  builtins(inst, deps) {
    return { tofBack() { return inst.readCm(deps.sim?._state ?? {}, deps.sim?._simMs ?? 0); } };
  },
  snapshot(inst, robot, nowMs) { return { tof_back: inst.readCm(robot, nowMs) }; },
  reset(inst) { inst.reset(); },
});

SensorRegistry.register('color_tcs34725', {
  create(deps, opts) { return new ColorSensor(deps.world, opts); },
  builtins(inst, deps) {
    return {
      colorRead()  { return inst.read(deps.sim?._state ?? {}); },
      colorRGBC()  { return inst.readRGBC(deps.sim?._state ?? {}); },
    };
  },
  snapshot(inst, robot) { return { color: inst.read(robot) }; },
});

// ════════════════════════════════════════════════════════════════
//  IR Array (QTR-8 style) — 8 เซ็นเซอร์เดินตามเส้น
//  อ่านค่าผ่าน analogRead ปกติ (ผ่าน sensorSlots ไม่ต้อง builtin พิเศษ)
//  ลงทะเบียนไว้เพื่อให้ Robot Profile อ้างอิงได้
// ════════════════════════════════════════════════════════════════

SensorRegistry.register('ir_array_8', {
  create(deps, opts) {
    // IR Array ใช้ sensorSlots ใน sim.js อ่านค่า (ไม่ต้อง instance แยก)
    // แค่ลงทะเบียนว่า "มีเซ็นเซอร์ชนิดนี้" เพื่อให้ Robot Profile อ้างอิง
    return { type: 'ir_array_8', count: opts.count ?? 8 };
  },
  builtins(inst) { return {}; },  // ใช้ analogRead ปกติ
  snapshot(inst, robot) { return {}; },
});
