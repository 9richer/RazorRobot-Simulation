/* ============================================================
 *  ComponentLibrary.js — คลัง Component ในตัว
 *
 *  อนาคต: โหลดจาก marketplace server + local downloads
 *  ตอนนี้: ฝังไว้ใน JS (ใช้ file:// ได้)
 *
 *  เพิ่ม Component ใหม่ = เพิ่ม entry ใน COMPONENT_LIB
 * ============================================================ */

const COMPONENT_LIB = {

  // ════════════════════════════════════════════════════════════
  //  MOTORS
  // ════════════════════════════════════════════════════════════
  motors: {
    '16ga-1000rpm': {
      _type: 'motor', id: '16ga-1000rpm',
      name: '16GA 1000 rpm (7.4V)', vendor: 'Generic',
      specs: { ratedVoltage: 7.4, noLoadRpm: 1000, gearRatio: '1:?', weight_g: 35 },
      // rpmAt12V ตั้งให้ rpm@7.4V = 1000  (formula: rpmAt12V × voltage/ratedV)
      sim:   { rpmAt12V: 1000, torqueFactor: 0.88, inertiaBase: 0.022, responseMs: 18 },
    },
    'jga25-500rpm': {
      _type: 'motor', id: 'jga25-500rpm',
      name: 'JGA25-370 (500 rpm)', vendor: 'Generic',
      specs: { ratedVoltage: 12, noLoadRpm: 500, gearRatio: '1:20', weight_g: 85 },
      sim:   { rpmAt12V: 500, torqueFactor: 1.0, inertiaBase: 0.03, responseMs: 30 },
    },
    'jga25-1000rpm': {
      _type: 'motor', id: 'jga25-1000rpm',
      name: 'JGA25-370 (1000 rpm)', vendor: 'Generic',
      specs: { ratedVoltage: 12, noLoadRpm: 1000, gearRatio: '1:10', weight_g: 80 },
      sim:   { rpmAt12V: 1000, torqueFactor: 0.7, inertiaBase: 0.025, responseMs: 20 },
    },
    'tt-motor-200rpm': {
      _type: 'motor', id: 'tt-motor-200rpm',
      name: 'TT Motor (200 rpm)', vendor: 'Generic',
      specs: { ratedVoltage: 6, noLoadRpm: 200, gearRatio: '1:48', weight_g: 30 },
      // rpmAt12V ตั้งให้ rpm@6V = 200 (formula: rpmAt12V × voltage/ratedV → 200 × 6/6 = 200)
      sim:   { rpmAt12V: 200, torqueFactor: 1.2, inertiaBase: 0.05, responseMs: 50 },
    },
    'jga25-600rpm': {
      _type: 'motor', id: 'jga25-600rpm',
      name: 'JGA25-370 (600 rpm)', vendor: 'Generic',
      specs: { ratedVoltage: 12, noLoadRpm: 600, gearRatio: '1:17', weight_g: 85 },
      sim:   { rpmAt12V: 600, torqueFactor: 0.9, inertiaBase: 0.03, responseMs: 25 },
    },
  },

  // ════════════════════════════════════════════════════════════
  //  DRIVERS
  // ════════════════════════════════════════════════════════════
  drivers: {
    'tb6612fng': {
      _type: 'driver', id: 'tb6612fng',
      name: 'TB6612FNG', vendor: 'Toshiba', icon: '⚡',
      specs: { maxVoltage: 15, maxCurrent_mA: 1200, channels: 2, hasBrake: true, hasCoast: true },
      sim: {
        brakeMode:  { linearFriction: 0.15, angularFriction: 0.25, responseMs: 5 },
        coastMode:  { linearFriction: 0.72, angularFriction: 0.35, responseMs: 15 },
        delayJitter: 0.015, deadZone: 0.02,
      },
    },
    'l298n': {
      _type: 'driver', id: 'l298n',
      name: 'L298N', vendor: 'ST', icon: '🔋',
      specs: { maxVoltage: 35, maxCurrent_mA: 2000, channels: 2, hasBrake: false, hasCoast: true },
      sim: {
        brakeMode:  { linearFriction: 0.50, angularFriction: 0.40, responseMs: 20 },
        coastMode:  { linearFriction: 0.88, angularFriction: 0.60, responseMs: 30 },
        delayJitter: 0.025, deadZone: 0.05,
      },
    },
    'bts7960': {
      _type: 'driver', id: 'bts7960',
      name: 'BTS7960', vendor: 'Infineon', icon: '🔥',
      specs: { maxVoltage: 27, maxCurrent_mA: 43000, channels: 1, hasBrake: true },
      sim: {
        brakeMode:  { linearFriction: 0.10, angularFriction: 0.15, responseMs: 3 },
        coastMode:  { linearFriction: 0.20, angularFriction: 0.25, responseMs: 8 },
        delayJitter: 0.008, deadZone: 0.01,
      },
    },
  },

  // ════════════════════════════════════════════════════════════
  //  BATTERIES
  // ════════════════════════════════════════════════════════════
  batteries: {
    'lipo-2s-7400': {
      _type: 'battery', id: 'lipo-2s-7400',
      name: 'LiPo 2S 7.4V', vendor: 'Generic',
      specs: { nominalVoltage: 7.4, capacity_mAh: 1300, weight_g: 78 },
      sim:   { voltage: 7.4 },
    },
    'lipo-3s-11100': {
      _type: 'battery', id: 'lipo-3s-11100',
      name: 'LiPo 3S 11.1V', vendor: 'Generic',
      specs: { nominalVoltage: 11.1, capacity_mAh: 1500, weight_g: 115 },
      sim:   { voltage: 11.1 },
    },
    'lipo-3s-12000': {
      _type: 'battery', id: 'lipo-3s-12000',
      name: 'LiPo 3S 12V', vendor: 'Generic',
      specs: { nominalVoltage: 12, capacity_mAh: 2200, weight_g: 150 },
      sim:   { voltage: 12 },
    },
  },

  // ════════════════════════════════════════════════════════════
  //  WHEELS
  // ════════════════════════════════════════════════════════════
  wheels: {
    'rubber-33mm': {
      _type: 'wheel', id: 'rubber-33mm',
      name: 'Rubber 33×20mm', specs: { diameter_mm: 33, width_mm: 20, material: 'rubber' },
      sim: { diameter_mm: 33, frictionCoeff: 0.85 },
    },
    'rubber-65mm': {
      _type: 'wheel', id: 'rubber-65mm',
      name: 'Rubber 65×26mm', specs: { diameter_mm: 65, width_mm: 26, material: 'rubber' },
      sim: { diameter_mm: 65, frictionCoeff: 0.80 },
    },
    'omni-48mm': {
      _type: 'wheel', id: 'omni-48mm',
      name: 'Omni Wheel 48mm', specs: { diameter_mm: 48, width_mm: 30, material: 'plastic+rubber' },
      sim: { diameter_mm: 48, frictionCoeff: 0.60 },
    },
  },

  // ════════════════════════════════════════════════════════════
  //  CHASSIS
  // ════════════════════════════════════════════════════════════
  chassis: {
    'razor-s3-frame': {
      _type: 'chassis', id: 'razor-s3-frame',
      name: 'RAZOR-S3 Frame',
      // ขนาดจริงจาก CAD: โครง 160×156 mm  รวมล้อ (33mm) ≈ 192×156 mm
      // รองรับ BNO055 (I2C gyro) onboard
      specs: {
        width_mm: 192, length_mm: 156, height_mm: 55, weight_g: 320,
        wheelbase_mm: 140, driveType: 'differential', wheelCount: 4, motorSlots: 2,
        gyro: 'BNO055',
        sensorMounts: [
          { position: 'front-left',   fwd_mm:  68, perp_mm: -40, types: ['reflectance','tof'] },
          { position: 'front-right',  fwd_mm:  68, perp_mm:  40, types: ['reflectance','tof'] },
          { position: 'front-center', fwd_mm:  72, perp_mm:   0, types: ['tof','ultrasonic','color'] },
          { position: 'back-left',    fwd_mm: -68, perp_mm: -40, types: ['reflectance'] },
          { position: 'back-right',   fwd_mm: -68, perp_mm:  40, types: ['reflectance'] },
        ],
      },
      sim: { robotRadius_cell: 0.32, wheelbase_cell: 0.467, mass_kg: 0.48 },
    },
    '4wd-tank-frame': {
      _type: 'chassis', id: '4wd-tank-frame',
      name: '4WD Tank Frame',
      specs: {
        width_mm: 200, length_mm: 240, height_mm: 100, weight_g: 450,
        wheelbase_mm: 210, driveType: 'differential', wheelCount: 4, motorSlots: 2,
        sensorMounts: [
          { position: 'ir-1', fwd_mm: 126, perp_mm: -105, types: ['reflectance'] },
          { position: 'ir-2', fwd_mm: 126, perp_mm:  -75, types: ['reflectance'] },
          { position: 'ir-3', fwd_mm: 126, perp_mm:  -45, types: ['reflectance'] },
          { position: 'ir-4', fwd_mm: 126, perp_mm:  -15, types: ['reflectance'] },
          { position: 'ir-5', fwd_mm: 126, perp_mm:   15, types: ['reflectance'] },
          { position: 'ir-6', fwd_mm: 126, perp_mm:   45, types: ['reflectance'] },
          { position: 'ir-7', fwd_mm: 126, perp_mm:   75, types: ['reflectance'] },
          { position: 'ir-8', fwd_mm: 126, perp_mm:  105, types: ['reflectance'] },
          { position: 'front-tof', fwd_mm: 120, perp_mm: 0, types: ['tof','ultrasonic'] },
        ],
      },
      sim: { robotRadius_cell: 0.45, wheelbase_cell: 0.7, mass_kg: 0.8 },
    },
  },

  // ════════════════════════════════════════════════════════════
  //  SENSORS
  // ════════════════════════════════════════════════════════════
  sensors: {
    'tcrt5000-reflectance': {
      _type: 'sensor', id: 'tcrt5000-reflectance',
      name: 'TCRT5000 IR Reflectance', vendor: 'Vishay',
      sim: { sensorType: 'reflectance', outputRange: [0, 1023], noise: 0.02 },
    },
    'tcs34725-color': {
      _type: 'sensor', id: 'tcs34725-color',
      name: 'TCS34725 RGB Color', vendor: 'ams',
      sim: { sensorType: 'color_tcs34725', outputRange: [0, 1000], noise: 0.01 },
    },
    'hc-sr04-ultrasonic': {
      _type: 'sensor', id: 'hc-sr04-ultrasonic',
      name: 'HC-SR04 Ultrasonic', vendor: 'Generic',
      sim: { sensorType: 'tof', outputRange: [2, 400], noise: 0.03 },
    },
  },
};
