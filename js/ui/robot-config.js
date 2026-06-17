/* ============================================================
 *  robot-config.js — Robot Assembly UI (Component-based)
 *
 *  อ่าน Component จาก COMPONENT_LIB
 *  คำนวณ physics ด้วย ComponentResolver
 *  แต่ละ property มาจาก Component เจ้าของเท่านั้น
 * ============================================================ */

// Sensor layout presets (ใช้จนกว่าจะมี drag-and-drop editor)
const SENSOR_LAYOUTS = {
  4: [
    { pin:'A0', type:'reflectance', fwd:0.32, perp:-0.20 },
    { pin:'A1', type:'reflectance', fwd:0.32, perp:+0.20 },
    { pin:'A2', type:'reflectance', fwd:-0.32, perp:-0.20 },
    { pin:'A3', type:'reflectance', fwd:-0.32, perp:+0.20 },
  ],
  6: [
    // fwd=0.30 = 9.0 cm จากกึ่งกลาง = 0.5cm ยื่นเกินขอบหน้า (หุ่น 17cm → half=8.5cm)
    { pin:'A0', type:'reflectance', fwd:0.30, perp:-0.25 },
    { pin:'A1', type:'reflectance', fwd:0.30, perp:-0.08 },
    { pin:'A2', type:'reflectance', fwd:0.30, perp:+0.08 },
    { pin:'A3', type:'reflectance', fwd:0.30, perp:+0.25 },
    { pin:'A4', type:'reflectance', fwd:-0.30, perp:-0.20 },
    { pin:'A5', type:'reflectance', fwd:-0.30, perp:+0.20 },
  ],
  8: [
    // fwd=0.30 = 9.0 cm, perp ±0.25 = ±7.5 cm (ภายในหุ่น 16cm → half=8.0cm)
    { pin:'A0', type:'reflectance', fwd:0.30, perp:-0.25 },
    { pin:'A1', type:'reflectance', fwd:0.30, perp:-0.17 },
    { pin:'A2', type:'reflectance', fwd:0.30, perp:-0.10 },
    { pin:'A3', type:'reflectance', fwd:0.30, perp:-0.03 },
    { pin:'A4', type:'reflectance', fwd:0.30, perp:+0.03 },
    { pin:'A5', type:'reflectance', fwd:0.30, perp:+0.10 },
    { pin:'A6', type:'reflectance', fwd:0.30, perp:+0.17 },
    { pin:'A7', type:'reflectance', fwd:0.30, perp:+0.25 },
  ],
};

const RobotConfig = (() => {
  let _sim = null;
  const LS_KEY = 'razorbot_rc_assembly';

  // ── Default assembly ──
  const DEFAULT_ASSEMBLY = {
    chassis:      'razor-s3-frame',
    motors:       ['16ga-1000rpm', '16ga-1000rpm'],  // 16GA 1000RPM @ 7.4V
    driver:       'tb6612fng',
    driverMode:   'brake',                           // เบรกสั้น ✓
    battery:      'lipo-2s-7400',                    // LiPo 2S 7.4V
    wheels:       ['rubber-33mm'],                   // ล้อ 33×20mm
    sensorLayout: '4',
    showTrail:    false,                             // แสดงเส้นทาง
  };

  let _assembly = { ...DEFAULT_ASSEMBLY };

  // ── Init ──
  function init(sim) {
    _sim = sim;
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (saved) _assembly = { ...DEFAULT_ASSEMBLY, ...saved };
    } catch (e) {}
    _apply();
  }

  // ── Populate dropdowns จาก ComponentLibrary ──
  function _populateDropdowns() {
    const lib = typeof COMPONENT_LIB !== 'undefined' ? COMPONENT_LIB : {};

    _fillSelect('rc-chassis', lib.chassis, _assembly.chassis);
    _fillSelect('rc-motor',   lib.motors,  _assembly.motors?.[0]);
    _fillSelect('rc-driver',  lib.drivers, _assembly.driver);
    _fillSelect('rc-batt',    lib.batteries, _assembly.battery);
    _fillSelect('rc-wheel',   lib.wheels,  _assembly.wheels?.[0]);

    // driver mode
    const modeEl = document.getElementById('rc-driver-mode');
    if (modeEl) modeEl.value = _assembly.driverMode || 'brake';

    // sensor layout
    const slEl = document.getElementById('rc-sensor-layout');
    if (slEl) slEl.value = _assembly.sensorLayout || '4';

    // trail toggle
    const trailEl = document.getElementById('rc-show-trail');
    if (trailEl) trailEl.checked = _assembly.showTrail !== false;
  }

  function _fillSelect(id, items, selected) {
    const el = document.getElementById(id);
    if (!el || !items) return;
    el.innerHTML = '';
    for (const [key, def] of Object.entries(items)) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = (def.icon ? def.icon + ' ' : '') + def.name;
      if (key === selected) opt.selected = true;
      el.appendChild(opt);
    }
  }

  // ── Read dropdowns → assembly ──
  function _readUI() {
    const v = (id) => document.getElementById(id)?.value;
    _assembly.chassis     = v('rc-chassis') || _assembly.chassis;
    _assembly.motors      = [v('rc-motor') || _assembly.motors[0], v('rc-motor') || _assembly.motors[0]];
    _assembly.driver      = v('rc-driver') || _assembly.driver;
    _assembly.driverMode  = v('rc-driver-mode') || _assembly.driverMode;
    _assembly.battery     = v('rc-batt') || _assembly.battery;
    _assembly.wheels      = [v('rc-wheel') || _assembly.wheels[0]];
    _assembly.sensorLayout = v('rc-sensor-layout') || _assembly.sensorLayout;
    const trailEl = document.getElementById('rc-show-trail');
    if (trailEl) _assembly.showTrail = trailEl.checked;
  }

  // ── Resolve + Apply ──
  function _apply() {
    if (!_sim) return;
    const lib = typeof COMPONENT_LIB !== 'undefined' ? COMPONENT_LIB : {};
    const cfg = typeof ComponentResolver !== 'undefined'
      ? ComponentResolver.resolve(_assembly, lib, 30)   // cellCm=30 (QBD 4×4, 120cm/4)
      : _fallbackResolve();

    // เซนเซอร์แสง: ถ้าหุ่นกำหนดเอง (model จาก registry/Designer เช่น GripperBot 8+8 = 16 ตัว)
    //   → ใช้เซนเซอร์ของหุ่น (ไม่ทับด้วย preset) · มิฉะนั้นใช้ preset 4/6/8
    cfg.sensorSlots = (_sim._currentRobotModel?.sensors?.line?.length)
      ? null
      : (SENSOR_LAYOUTS[_assembly.sensorLayout] || SENSOR_LAYOUTS[4]);

    _sim.setRobotConfig(cfg);
    _sim.showTrail = _assembly.showTrail !== false;
    _sim.draw();
    _updateResult(cfg);
    _save();
  }

  // fallback ถ้า ComponentResolver ไม่โหลด (ไม่ควรเกิด แต่กันไว้)
  function _fallbackResolve() {
    return {
      maxSpeed: 3.55, linearInertia: 0.06, angularInertia: 0.045,
      linearFriction: 0.15, angularFriction: 0.25,
      wheelbase: 0.6, delayJitter: 0.015,
      cmPerSec: 53, rpm: 308,
    };
  }

  // ── Update result display ──
  function _updateResult(cfg) {
    // ── Metric cards (new pro layout) ──────────────────────
    const setVal = (id, v) => { const el=document.getElementById(id); if(el) el.textContent = v??'—'; };
    setVal('rcm-speed', cfg.cmPerSec || '—');
    setVal('rcm-rpm',   cfg.rpm      || '—');
    setVal('rcm-volt',  cfg.battVolt || '—');

    // Wheelbase from chassis component
    const lib = typeof COMPONENT_LIB !== 'undefined' ? COMPONENT_LIB : {};
    const chassis = Object.values(lib.chassis||{}).find(c => c.id === _assembly.chassis);
    setVal('rcm-wb', chassis?.wheelbase_mm || '—');

    // Tags
    const mLbl = document.getElementById('rc-motor-lbl');
    if (mLbl) mLbl.textContent = cfg.rpm ? `${cfg.rpm} rpm` : '';
    const bLbl = document.getElementById('rc-batt-lbl');
    if (bLbl) bLbl.textContent = cfg.battVolt ? `${cfg.battVolt} V` : '';

    // Sensor diagram
    _drawSensorDiagram(parseInt(_assembly.sensorLayout)||4);

    // Fallback: rc-result ยังมีอยู่ใน DOM เก่า
    const el = document.getElementById('rc-result');
    if (el) el.textContent = '';
  }

  // ── Draw sensor layout diagram ──────────────────────────
  function _drawSensorDiagram(count) {
    const canvas = document.getElementById('rc-sensor-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0,0,W,H);
    // polyfill roundRect
    if (!ctx.roundRect) {
      ctx.roundRect = function(x,y,w,h,r) {
        this.beginPath();
        this.moveTo(x+r,y);
        this.lineTo(x+w-r,y); this.quadraticCurveTo(x+w,y,x+w,y+r);
        this.lineTo(x+w,y+h-r); this.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
        this.lineTo(x+r,y+h); this.quadraticCurveTo(x,y+h,x,y+h-r);
        this.lineTo(x,y+r); this.quadraticCurveTo(x,y,x+r,y);
        this.closePath();
      };
    }

    // Body
    const bx=W*0.25,by=H*0.1,bw=W*0.5,bh=H*0.8;
    ctx.fillStyle='#1a3060'; ctx.strokeStyle='#4589ff'; ctx.lineWidth=1.5;
    ctx.roundRect(bx,by,bw,bh,5); ctx.fill(); ctx.stroke();

    // Arrow (direction)
    ctx.fillStyle='rgba(120,169,255,0.45)';
    ctx.beginPath();
    ctx.moveTo(W/2,by+6); ctx.lineTo(W/2-7,by+18); ctx.lineTo(W/2+7,by+18);
    ctx.closePath(); ctx.fill();

    // Wheels
    ctx.fillStyle='#1e1e1e'; ctx.strokeStyle='#4b5563'; ctx.lineWidth=1;
    for(const[wx,wy,ww,wh] of [
      [bx-10,by+6,10,22],[bx+bw,by+6,10,22],
      [bx-10,by+bh-28,10,22],[bx+bw,by+bh-28,10,22]
    ]){ctx.roundRect(wx,wy,ww,wh,3);ctx.fill();ctx.stroke();}

    // Sensor dots
    const sensors = (typeof SENSOR_LAYOUTS!=='undefined'?SENSOR_LAYOUTS:{})[count]
      || [{pin:'A0',fwd:0.32,perp:-0.2},{pin:'A1',fwd:0.32,perp:0.2},
          {pin:'A2',fwd:-0.32,perp:-0.2},{pin:'A3',fwd:-0.32,perp:0.2}];
    const cx=W/2, cy=H/2;
    const sc=Math.min(bw,bh)*1.35;

    for(const s of sensors){
      const sx=cx+s.perp*sc, sy=cy-s.fwd*sc;
      ctx.beginPath(); ctx.arc(sx,sy,5,0,Math.PI*2);
      ctx.fillStyle='rgba(69,137,255,0.15)'; ctx.fill();
      ctx.beginPath(); ctx.arc(sx,sy,3,0,Math.PI*2);
      ctx.fillStyle='#4589ff'; ctx.fill();
      ctx.fillStyle='#8a8a8a'; ctx.font='7px monospace';
      ctx.textAlign='center'; ctx.fillText(s.pin,sx,sy-6);
    }
  }

  // ── Event: dropdown changed ──
  function onChange() {
    _readUI();
    _apply();
  }

  // ── Open / Close ──
  function open() {
    _populateDropdowns();
    _apply(); // refresh result
    document.getElementById('robot-config-overlay').style.display = 'flex';
  }
  function close() {
    document.getElementById('robot-config-overlay').style.display = 'none';
  }

  // ── Save / Load ──
  function _save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(_assembly)); } catch (e) {}
  }

  // ── Public API ──
  return { init, open, close, onChange };
})();
