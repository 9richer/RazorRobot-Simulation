/* ============================================================
 *  ComponentResolver.js — คำนวณ physics จาก Component ที่ประกอบ
 *
 *  รับ: robot assembly (ระบุว่าใช้ component ไหน)
 *       + component definitions (specs ของแต่ละชิ้น)
 *  คืน: resolved config พร้อมใช้ใน sim.js
 *
 *  แต่ละ property มาจาก Component เจ้าของเท่านั้น:
 *    maxSpeed   ← motor + battery + wheel
 *    friction   ← driver (+ driverMode)
 *    inertia    ← motor + battery
 *    sensorSlots ← chassis mounts + sensor config
 * ============================================================ */

const ComponentResolver = (() => {

  /**
   * คำนวณ physics config จาก component ที่ประกอบ
   * @param {object} assembly - robot_assembly JSON
   * @param {object} library  - { motors:{id:def}, drivers:{id:def}, ... }
   * @param {number} cellCm   - cm ต่อ cell ของสนาม (default 30)
   * @returns {object} resolved config สำหรับ sim.setRobotConfig()
   */
  function resolve(assembly, library, cellCm = 30) {
    const chassis = library.chassis?.[assembly.chassis] ?? {};
    const motor   = library.motors?.[assembly.motors?.[0]] ?? {};
    const driver  = library.drivers?.[assembly.driver] ?? {};
    const battery = library.batteries?.[assembly.battery] ?? {};
    const wheel   = library.wheels?.[assembly.wheels?.[0]] ?? {};
    const mode    = assembly.driverMode ?? 'brake';

    // ── ความเร็ว: motor + battery + wheel ──
    const rpmAt12V   = motor.sim?.rpmAt12V ?? 500;
    const voltage    = battery.sim?.voltage ?? battery.specs?.nominalVoltage ?? 7.4;
    const ratedV     = motor.specs?.ratedVoltage ?? 12;
    const rpm        = rpmAt12V * (voltage / ratedV);
    const wheelD     = wheel.sim?.diameter_mm ?? wheel.specs?.diameter_mm ?? 33;
    const wheelCirc  = Math.PI * wheelD / 10;  // cm
    const cmPerSec   = rpm * wheelCirc / 60;
    const maxSpeed   = cmPerSec / cellCm;      // cell/s

    // ── Inertia: motor + battery ──
    const inertiaBase = motor.sim?.inertiaBase ?? 0.04;
    const inertia     = voltage >= ratedV ? inertiaBase : inertiaBase * 1.5;

    // ── Friction: driver + mode ──
    const driverSim    = driver.sim?.[mode + 'Mode'] ?? driver.sim?.brakeMode ?? {};
    const linearFric   = driverSim.linearFriction ?? 0.15;
    const angularFric  = driverSim.angularFriction ?? 0.25;
    const delayJitter  = driver.sim?.delayJitter ?? 0.015;

    // ── Wheelbase: chassis ──
    const wheelbase = chassis.sim?.wheelbase_cell ?? 0.6;
    const robotR    = chassis.sim?.robotRadius_cell ?? 0.38;

    // ── Motor drift ──
    const m0 = library.motors?.[assembly.motors?.[0]]?.sim?.torqueFactor ?? 1.0;
    const m1 = library.motors?.[assembly.motors?.[1]]?.sim?.torqueFactor ?? 1.0;
    const drift = (m0 - m1) / 2;

    // ── Sensor slots: chassis mounts × sensor config ──
    const sensorSlots = [];
    const mounts = chassis.specs?.sensorMounts ?? [];
    const sensorCfg = assembly.sensorConfig ?? [];
    for (const sc of sensorCfg) {
      const mount = mounts.find(m => m.position === sc.mount);
      if (!mount) continue;
      const sensorDef = library.sensors?.[sc.sensor] ?? {};
      sensorSlots.push({
        pin: sc.pin,
        type: sensorDef.sim?.sensorType ?? 'reflectance',
        fwd:  (mount.fwd_mm  ?? 0) / (cellCm * 10),  // mm ÷ (cm/cell × 10mm/cm) = cell
        perp: (mount.perp_mm ?? 0) / (cellCm * 10),
        noise: sensorDef.sim?.noise ?? 0,
        label: mount.position,
      });
    }

    return {
      // physics
      maxSpeed,
      linearInertia: inertia,
      angularInertia: +(inertia * 0.75).toFixed(3),
      linearFriction: linearFric,
      angularFriction: angularFric,
      wheelbase,
      robotR,
      motorBiasL: 1 + drift,
      motorBiasR: 1 - drift,
      delayJitter,
      // sensor
      sensorSlots: sensorSlots.length > 0 ? sensorSlots : undefined,
      // wheel
      wheelDiameter_mm: wheelD,
      cellCm,
      // display
      cmPerSec: Math.round(cmPerSec),
      rpm: Math.round(rpm),
      // source (สำหรับ save/load + UI)
      _assembly: assembly,
      _motorRpm: rpmAt12V,
      _battV: voltage,
    };
  }

  return { resolve };
})();
