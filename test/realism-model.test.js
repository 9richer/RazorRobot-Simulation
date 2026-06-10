/* ============================================================
 *  realism-model.test.js — unit tests for RealismModel
 *
 *  Zero-dependency: รันด้วย `node test/realism-model.test.js`
 *  (ไม่ต้อง npm install — ใช้ assert ของ Node ในตัว)
 * ============================================================ */

const assert = require('assert');
const RM = require('../js/engine/RealismModel.js');

let pass = 0, fail = 0;
const fails = [];
function test(name, fn) {
  try { fn(); pass++; }
  catch (e) { fail++; fails.push(`${name}: ${e.message}`); }
}
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (±${tol})`);

// ── RNG ─────────────────────────────────────────────────────
test('makeRng is deterministic for same seed', () => {
  const a = RM.makeRng(42), b = RM.makeRng(42);
  for (let i = 0; i < 20; i++) assert.strictEqual(a(), b());
});

test('makeRng differs for different seeds', () => {
  const a = RM.makeRng(1), b = RM.makeRng(2);
  let same = true;
  for (let i = 0; i < 10; i++) if (a() !== b()) same = false;
  assert.ok(!same, 'sequences should differ');
});

test('rng output in [0,1)', () => {
  const r = RM.makeRng(7);
  for (let i = 0; i < 1000; i++) { const v = r(); assert.ok(v >= 0 && v < 1); }
});

test('gaussian mean ≈ 0 over many samples', () => {
  const r = RM.makeRng(123);
  let s = 0; const N = 20000;
  for (let i = 0; i < N; i++) s += RM.gaussian(r);
  near(s / N, 0, 0.05);
});

// ── noisyIr ─────────────────────────────────────────────────
test('noisyIr ideal (no params) returns rounded raw', () => {
  const p = RM.PRESETS.ideal;
  const r = RM.makeRng(1);
  assert.strictEqual(RM.noisyIr(500, p, r), 500);
  assert.strictEqual(RM.noisyIr(25, p, r), 25);
});

test('noisyIr clamps to [0,1023]', () => {
  const p = { irNoiseSd: 0, irDropout: 0, adcStep: 1 };
  assert.strictEqual(RM.noisyIr(-50, p, RM.makeRng(1)), 0);
  assert.strictEqual(RM.noisyIr(5000, p, RM.makeRng(1)), 1023);
});

test('noisyIr quantizes to adcStep', () => {
  const p = { irNoiseSd: 0, irDropout: 0, adcStep: 4 };
  const v = RM.noisyIr(503, p, RM.makeRng(1));
  assert.strictEqual(v % 4, 0, `quantized value ${v} should be multiple of 4`);
});

test('noisyIr is deterministic with seeded rng', () => {
  const p = RM.PRESETS.realistic;
  const v1 = RM.noisyIr(400, p, RM.makeRng(99));
  const v2 = RM.noisyIr(400, p, RM.makeRng(99));
  assert.strictEqual(v1, v2);
});

test('noisyIr dropout pushes dark reading bright', () => {
  const p = { irNoiseSd: 0, irDropout: 1, adcStep: 1 };  // always dropout
  const v = RM.noisyIr(25, p, RM.makeRng(3));            // dark line
  assert.ok(v > 700, `dropout should read bright, got ${v}`);
});

test('noisyIr noise stays near raw (within a few sigma)', () => {
  const p = { irNoiseSd: 9, irDropout: 0, adcStep: 1 };
  const r = RM.makeRng(5);
  let maxDev = 0;
  for (let i = 0; i < 500; i++) maxDev = Math.max(maxDev, Math.abs(RM.noisyIr(500, p, r) - 500));
  assert.ok(maxDev < 9 * 6, `deviation ${maxDev} should be < 6σ`);
});

// ── applyDeadband ───────────────────────────────────────────
test('applyDeadband db=0 is identity', () => {
  assert.strictEqual(RM.applyDeadband(37, 0), 37);
  assert.strictEqual(RM.applyDeadband(-80, 0), -80);
});

test('applyDeadband zeros below threshold', () => {
  assert.strictEqual(RM.applyDeadband(5, 10), 0);
  assert.strictEqual(RM.applyDeadband(-8, 10), 0);
  assert.strictEqual(RM.applyDeadband(10, 10), 0);
});

test('applyDeadband full at 100', () => {
  near(RM.applyDeadband(100, 10), 100, 1e-9);
  near(RM.applyDeadband(-100, 10), -100, 1e-9);
});

test('applyDeadband rescales linearly + keeps sign', () => {
  // (55-10)/(100-10)*100 = 50
  near(RM.applyDeadband(55, 10), 50, 1e-9);
  near(RM.applyDeadband(-55, 10), -50, 1e-9);
});

// ── Battery ─────────────────────────────────────────────────
test('Battery resets to full', () => {
  const b = new RM.Battery({ nominalV: 7.4 });
  b.drain(1, 100); b.reset();
  assert.strictEqual(b.charge, 1);
  near(b.voltage, 7.4, 1e-9);
  near(b.factor(), 1, 1e-9);
});

test('Battery drains and voltage drops under load', () => {
  const b = new RM.Battery({ nominalV: 7.4, sagK: 0.10 });
  const v0 = b.voltage;
  for (let i = 0; i < 600; i++) b.drain(1, 0.1);  // 60s sim @ full load
  assert.ok(b.charge < 1, 'charge should drop');
  assert.ok(b.voltage < v0, 'voltage should drop');
  assert.ok(b.factor() < 1, 'factor should drop');
});

test('Battery voltage never below floor', () => {
  const b = new RM.Battery({ nominalV: 7.4, floorRatio: 0.6 });
  for (let i = 0; i < 100000; i++) b.drain(1, 1);
  assert.ok(b.voltage >= 7.4 * 0.6 - 1e-9, `voltage ${b.voltage} below floor`);
});

test('Battery no load → no drain', () => {
  const b = new RM.Battery();
  for (let i = 0; i < 100; i++) b.drain(0, 1);
  assert.strictEqual(b.charge, 1);
});

// ── calibrateDrive ──────────────────────────────────────────
test('calibrateDrive recovers Vmax & deadband from clean data', () => {
  // ground truth: deadband=10, top speed @100% = 90 cm/s
  // model speed = (pwm-10)/(100-10)*90
  const model = pwm => ((pwm - 10) / 90) * 90;
  const runs = [40, 70, 100].map(pwm => ({ pwm, speedCmS: model(pwm) }));
  const fit = RM.calibrateDrive(runs);
  assert.ok(fit, 'fit should not be null');
  near(fit.VmaxCmS, 90, 0.5);
  near(fit.deadbandPct, 10, 0.5);
  near(fit.confidence, 100, 0.5);
});

test('calibrateDrive lower confidence on noisy data', () => {
  const runs = [
    { pwm: 40, speedCmS: 30 },
    { pwm: 70, speedCmS: 75 },   // off the line
    { pwm: 100, speedCmS: 88 },
  ];
  const fit = RM.calibrateDrive(runs);
  assert.ok(fit.confidence < 100, `confidence ${fit.confidence} should be < 100`);
});

test('calibrateDrive needs ≥2 points', () => {
  assert.strictEqual(RM.calibrateDrive([{ pwm: 50, speedCmS: 40 }]), null);
  assert.strictEqual(RM.calibrateDrive([]), null);
});

test('calibrated params reproduce in applyDeadband chain', () => {
  const model = pwm => ((pwm - 10) / 90) * 90;
  const runs = [40, 70, 100].map(pwm => ({ pwm, speedCmS: model(pwm) }));
  const fit = RM.calibrateDrive(runs);
  // Physics: effectivePwm = applyDeadband(pwm, db); speed = effectivePwm/100 * Vmax
  const predict = pwm => (RM.applyDeadband(pwm, fit.deadbandPct) / 100) * fit.VmaxCmS;
  near(predict(100), model(100), 0.5);
  near(predict(70), model(70), 0.5);
  near(predict(40), model(40), 0.5);
});

// ── calibrateWheelbase ──────────────────────────────────────
test('calibrateWheelbase recovers wheelbase', () => {
  // WB=0.6 cell, Vcell=3 cell/s; spin setMotors(p,-p)
  // angular = 2*(p/100)*Vcell/WB ; deg/s = angular*180/pi
  const WB = 0.6, Vcell = 3;
  const turns = [60, 80].map(pwm => {
    const ang = (2 * (pwm / 100) * Vcell) / WB;
    return { pwm, spinDegPerSec: ang * 180 / Math.PI };
  });
  const fit = RM.calibrateWheelbase(turns, Vcell);
  assert.ok(fit, 'fit should not be null');
  near(fit.wheelbaseCell, 0.6, 0.01);
  assert.ok(fit.confidence > 95, `confidence ${fit.confidence} should be high`);
});

// ── setLevel / facade ───────────────────────────────────────
test('setLevel switches active params', () => {
  RM.setLevel('realistic');
  assert.strictEqual(RM.active.deadband, RM.PRESETS.realistic.deadband);
  RM.setLevel('ideal');
  assert.strictEqual(RM.active.deadband, 0);
});

test('noisyIrActive ideal is identity (rounded)', () => {
  RM.setLevel('ideal');
  RM.reseed(1);
  assert.strictEqual(RM.noisyIrActive(512), 512);
});

test('resetRun makes noise repeatable across runs', () => {
  RM.setLevel('realistic');
  RM.reseed(2024);
  RM.resetRun();
  const a = [RM.noisyIrActive(300), RM.noisyIrActive(300), RM.noisyIrActive(300)];
  RM.resetRun();
  const b = [RM.noisyIrActive(300), RM.noisyIrActive(300), RM.noisyIrActive(300)];
  assert.deepStrictEqual(a, b);
  RM.setLevel('ideal');  // restore default
});

// ── report ──────────────────────────────────────────────────
console.log(`\nRealismModel tests: ${pass} passed, ${fail} failed`);
if (fail) {
  console.log('\nFailures:');
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('✓ all green\n');
