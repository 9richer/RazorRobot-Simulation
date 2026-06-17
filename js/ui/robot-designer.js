/* ============================================================
 *  robot-designer.js — Robot Designer UI (multi-sensor)
 *
 *  เปิด: RobotDesigner.open()           → สร้างหุ่นใหม่
 *        RobotDesigner.open('razor_v1') → copy จาก model
 *        RobotDesigner.open('custom_x', true) → แก้ไข custom
 *
 *  Canvas: เลือกชนิดเซนเซอร์ก่อน → คลิก=วาง | ลาก=ย้าย | คลิกขวา=ลบ
 *  ชนิดเซนเซอร์ (วางอิสระบน canvas ทั้งหมด):
 *    - แสง (line/reflectance) : A0–A15 สูงสุด 16 ตัว (อ่านพื้น ไม่มีทิศ)
 *    - สี  (TCS34725)         : วาง + ตั้งมุมทิศได้
 *    - sonar (TOF/distance)   : วาง + ตั้งมุมทิศได้ (มุม = ทิศยิงระยะ)
 *  ตำแหน่ง sensor ใน cm จากศูนย์กลางหุ่น (+y = หน้า, +x = ขวา)
 *  มุม (angle, องศา): 0 = หน้า, +90 = ขวา, -90 = ซ้าย, 180 = หลัง
 * ============================================================ */

const RobotDesigner = (() => {

  // ── State ──────────────────────────────────────────────────
  let _model      = null;    // model กำลังแก้ไข
  let _editMode   = false;
  let _canvas     = null;
  let _ctx        = null;
  let _scale      = 14;
  let _cx         = 0;
  let _cy         = 0;
  let _drag       = null;    // { kind, idx } หรือ null
  let _robotImg   = null;
  let _activeKind = 'light'; // ชนิดที่จะวางเมื่อคลิก canvas

  const PINS = ['A0','A1','A2','A3','A4','A5','A6','A7','A8','A9','A10','A11','A12','A13','A14','A15'];
  const PIN_COLOR = {
    A0:'#38bdf8', A1:'#34d399', A2:'#fb923c', A3:'#f472b6',
    A4:'#a78bfa', A5:'#facc15', A6:'#22d3ee', A7:'#4ade80',
    A8:'#f87171', A9:'#c084fc', A10:'#fbbf24', A11:'#2dd4bf',
    A12:'#60a5fa', A13:'#fb7185', A14:'#a3e635', A15:'#e879f9',
  };

  // ชนิดเซนเซอร์ — key ตรงกับชื่อ array ใน _model.sensors
  const KINDS = {
    light: { arr:'line',  label:'แสง',     color:'#38bdf8', hasAngle:false, max:16 },
    color: { arr:'color', label:'สี',      color:'#f472b6', hasAngle:true,  max:4  },
    sonar: { arr:'sonar', label:'Sonar',   color:'#22d3ee', hasAngle:true,  max:8  },
  };

  // ── Open ──────────────────────────────────────────────────
  function open(modelId = null, editExisting = false) {
    const overlay = document.getElementById('robot-designer-overlay');
    if (!overlay) return;

    _editMode = false;
    _activeKind = 'light';

    if (modelId && typeof getRobotModel === 'function') {
      const src = getRobotModel(modelId);
      if (src) {
        _model = JSON.parse(JSON.stringify(src));
        if (editExisting && !src._builtin) {
          _editMode = true;
        } else {
          _model.id      = 'custom_' + Date.now();
          _model.name    = src._builtin ? src.name + ' (สำเนา)' : src.name;
          _model._builtin = false;
          _editMode = false;
        }
      }
    } else {
      _model = _makeDefault();
    }

    _ensureSensors(_model);
    _populateForm();
    overlay.style.display = 'flex';

    requestAnimationFrame(() => {
      _initCanvas();
      _renderKindPalette();
      _rerender();
    });
  }

  function close() {
    const el = document.getElementById('robot-designer-overlay');
    if (el) el.style.display = 'none';
    _model = null; _drag = null; _robotImg = null;
  }

  // ── ทำให้ structure เซนเซอร์ครบ + migrate ของเก่า ──────────
  function _ensureSensors(m) {
    if (!m.sensors) m.sensors = {};
    if (!Array.isArray(m.sensors.line))  m.sensors.line  = [];
    if (!Array.isArray(m.sensors.color)) m.sensors.color = [];
    if (!Array.isArray(m.sensors.sonar)) m.sensors.sonar = [];
    // migrate: TOF checkbox แบบเก่า → sonar วางตำแหน่งมาตรฐาน 4 ทิศ
    if (m.sensors.tof && m.sensors.sonar.length === 0) {
      const t = m.sensors.tof, h = (m.heightCm||17)/2, w = (m.widthCm||16)/2;
      if (t.front) m.sensors.sonar.push({ xCm:0,  yCm:h,  angle:0   });
      if (t.back)  m.sensors.sonar.push({ xCm:0,  yCm:-h, angle:180 });
      if (t.left)  m.sensors.sonar.push({ xCm:-w, yCm:0,  angle:-90 });
      if (t.right) m.sensors.sonar.push({ xCm:w,  yCm:0,  angle:90  });
    }
    delete m.sensors.tof;  // เลิกใช้ checkbox — ใช้ sonar วางตำแหน่งแทน
    if (m.wheelCount !== 2 && m.wheelCount !== 4) m.wheelCount = 4;
  }

  // ── Default model ─────────────────────────────────────────
  function _makeDefault() {
    return {
      id:'custom_'+Date.now(), name:'หุ่นใหม่', version:'1.0', description:'',
      widthCm:16, heightCm:17, wheelbaseCm:14, wheelCount:4, image:null, _builtin:false,
      sensors: {
        line: [
          { pin:'A0', xCm:-5, yCm:7, label:'หน้า-ซ้าย' },
          { pin:'A1', xCm: 5, yCm:7, label:'หน้า-ขวา'  },
        ],
        color: [],
        sonar: [ { xCm:0, yCm:8, angle:0 } ],
      },
    };
  }

  // ── Form helpers ──────────────────────────────────────────
  const $  = id => document.getElementById(id);
  const gv = id => $(id)?.value ?? '';
  const sv = (id, v) => { if ($(id)) $(id).value = v ?? ''; };

  function _populateForm() {
    sv('rdes-name',      _model.name);
    sv('rdes-version',   _model.version);
    sv('rdes-desc',      _model.description || '');
    sv('rdes-width',     _model.widthCm);
    sv('rdes-height',    _model.heightCm);
    sv('rdes-wheelbase', _model.wheelbaseCm);
    if ($('rdes-img-name')) $('rdes-img-name').textContent = _model.image ? '(มีรูปแล้ว)' : 'ยังไม่มีรูป';
    _renderWheelToggle();
    _renderSensorList();
  }

  function _readForm() {
    _model.name        = gv('rdes-name') || 'หุ่นไม่มีชื่อ';
    _model.version     = gv('rdes-version') || '1.0';
    _model.description = gv('rdes-desc');
    _model.widthCm     = Math.max(5, parseFloat(gv('rdes-width'))    || 16);
    _model.heightCm    = Math.max(5, parseFloat(gv('rdes-height'))   || 17);
    _model.wheelbaseCm = Math.max(1, parseFloat(gv('rdes-wheelbase'))|| 14);
    // wheelCount + sensors อัปเดต live แล้ว (ผ่าน setWheels / canvas)
  }

  // ── Wheel count toggle ────────────────────────────────────
  function _renderWheelToggle() {
    const el = $('rdes-wheel-toggle');
    if (!el) return;
    el.innerHTML = [2, 4].map(n =>
      `<button class="rdes-wheel-btn${_model.wheelCount===n?' active':''}"
        onclick="RobotDesigner.setWheels(${n})">${n} ล้อ</button>`).join('');
  }
  function setWheels(n) {
    _model.wheelCount = (n === 2 ? 2 : 4);
    _renderWheelToggle();
    _rerender();
  }

  // ── Sensor kind palette ───────────────────────────────────
  function _renderKindPalette() {
    const el = $('rdes-kind-palette');
    if (!el) return;
    el.innerHTML = Object.entries(KINDS).map(([k, m]) =>
      `<button class="rdes-kind-btn${_activeKind===k?' active':''}"
        style="--kc:${m.color}" onclick="RobotDesigner.setKind('${k}')">
        <span class="rdes-kind-dot"></span>${m.label}</button>`).join('');
  }
  function setKind(k) {
    if (KINDS[k]) { _activeKind = k; _renderKindPalette(); }
  }

  // ── Sensor list (sidebar) — 3 sections ────────────────────
  function _renderSensorList() {
    const list = $('rdes-sensor-list');
    if (!list) return;
    let html = '';

    // Light
    const light = _model.sensors.line || [];
    html += `<div class="rdes-sec-lbl" style="--kc:${KINDS.light.color}">แสง · ${light.length}/16</div>`;
    html += light.length ? light.map((s, i) => `
      <div class="rdes-sensor-row">
        <span class="rdes-sensor-dot" style="background:${PIN_COLOR[s.pin]||'#888'}"></span>
        <select class="rdes-pin-sel" onchange="RobotDesigner._chgPin(${i},this.value)">
          ${PINS.map(p => `<option${p===s.pin?' selected':''}>${p}</option>`).join('')}
        </select>
        <span class="rdes-sensor-pos">${_fmtPos(s.xCm,s.yCm)}</span>
        <button class="rdes-sensor-del" onclick="RobotDesigner._delLight(${i})">✕</button>
      </div>`).join('') : `<div class="rdes-no-sensor">— ยังไม่มี —</div>`;

    // Color
    const color = _model.sensors.color || [];
    html += `<div class="rdes-sec-lbl" style="--kc:${KINDS.color.color}">สี (TCS34725) · ${color.length}</div>`;
    html += color.length ? color.map((s, i) => _angleRow('color', i, s)).join('')
                         : `<div class="rdes-no-sensor">— ยังไม่มี —</div>`;

    // Sonar
    const sonar = _model.sensors.sonar || [];
    html += `<div class="rdes-sec-lbl" style="--kc:${KINDS.sonar.color}">Sonar · ${sonar.length}</div>`;
    html += sonar.length ? sonar.map((s, i) => _angleRow('sonar', i, s)).join('')
                         : `<div class="rdes-no-sensor">— ยังไม่มี —</div>`;

    list.innerHTML = html;
  }

  function _angleRow(kind, i, s) {
    const col = KINDS[kind].color;
    return `
      <div class="rdes-sensor-row">
        <span class="rdes-sensor-dot" style="background:${col}"></span>
        <span class="rdes-sensor-pos">${_fmtPos(s.xCm,s.yCm)}</span>
        <span class="rdes-angle-wrap">∠
          <input class="rdes-angle-input" type="number" step="5" value="${Math.round(s.angle||0)}"
            onchange="RobotDesigner._chgAngle('${kind}',${i},this.value)">°</span>
        <button class="rdes-sensor-del" onclick="RobotDesigner._delSensorK('${kind}',${i})">✕</button>
      </div>`;
  }

  function _fmtPos(x, y) {
    return `${x>=0?'+':''}${x.toFixed(1)}, ${y>=0?'+':''}${y.toFixed(1)}`;
  }

  function _chgPin(idx, pin) {
    if (_model.sensors.line[idx]) { _model.sensors.line[idx].pin = pin; _rerender(); _renderSensorList(); }
  }
  function _chgAngle(kind, idx, val) {
    const arr = _model.sensors[KINDS[kind].arr];
    if (arr?.[idx]) {
      let a = ((+val % 360) + 360) % 360; if (a > 180) a -= 360;
      arr[idx].angle = a;
      _rerender(); _renderSensorList();   // sync ช่องกรอกให้ตรงค่าที่ normalize แล้ว
    }
  }
  function _delLight(idx)  { _model.sensors.line.splice(idx, 1); _rerender(); _renderSensorList(); }
  function _delSensorK(kind, idx) {
    const arr = _model.sensors[KINDS[kind].arr];
    if (arr) { arr.splice(idx, 1); _rerender(); _renderSensorList(); }
  }
  // เพิ่มเซนเซอร์ตามชนิด active (ปุ่ม + ใน UI) — วางที่ "หน้า" เยื้องไม่ให้ซ้อน
  function addSensor() {
    const arr = _model.sensors[KINDS[_activeKind].arr] || [];
    const yFront = _model.heightCm / 2 - 1.5;
    const x = ((arr.length % 7) - 3) * 1.8;
    const c = _clampCm(x, yFront);
    if (_addKindAt(_activeKind, c.xCm, c.yCm)) { _rerender(); _renderSensorList(); }
  }
  function _addKindAt(kind, xCm, yCm) {
    const meta = KINDS[kind];
    const arr  = _model.sensors[meta.arr];
    if (arr.length >= meta.max) { alert(`${meta.label}: ใส่ได้สูงสุด ${meta.max} ตัว`); return false; }
    if (kind === 'light') {
      const used = new Set(arr.map(s => s.pin));
      const pin  = PINS.find(p => !used.has(p));
      if (!pin) { alert('ใช้พินครบ A0–A15 แล้ว (สูงสุด 16 ตัว)'); return false; }
      arr.push({ pin, label:pin, xCm, yCm });
    } else {
      arr.push({ xCm, yCm, angle: 0 });
    }
    return true;
  }

  // ── Image upload ──────────────────────────────────────────
  function onImageUpload(input) {
    const file = input.files?.[0];
    if (!file) return;
    new Promise(res => { const r = new FileReader(); r.onload = e => res(e.target.result); r.readAsDataURL(file); })
      .then(data => {
        _model.image = data;
        if ($('rdes-img-name')) $('rdes-img-name').textContent = file.name;
        _loadRobotImg(() => _rerender());
      });
  }

  function onDimChange() {
    _model.widthCm  = Math.max(5, parseFloat(gv('rdes-width'))  || 16);
    _model.heightCm = Math.max(5, parseFloat(gv('rdes-height')) || 17);
    _rerender();
  }

  // ── Canvas ────────────────────────────────────────────────
  function _initCanvas() {
    _canvas = $('rdes-canvas');
    if (!_canvas) return;
    _ctx = _canvas.getContext('2d');
    _calcScale();
    _loadRobotImg();
    _canvas.onmousedown   = _onDown;
    _canvas.onmousemove   = _onMove;
    _canvas.onmouseup     = _onUp;
    _canvas.onmouseleave  = _onUp;
    _canvas.oncontextmenu = _onCtxMenu;
    _canvas.ontouchstart  = e => { e.preventDefault(); _onDown(_touchEvt(e)); };
    _canvas.ontouchmove   = e => { e.preventDefault(); _onMove(_touchEvt(e)); };
    _canvas.ontouchend    = _onUp;
  }

  function _touchEvt(e) {
    const t = e.touches[0] || e.changedTouches[0];
    return { clientX:t.clientX, clientY:t.clientY, preventDefault:()=>{} };
  }

  function _calcScale() {
    if (!_canvas || !_model) return;
    const PAD = 44;
    _scale = Math.min(
      (_canvas.width  - PAD*2) / _model.widthCm,
      (_canvas.height - PAD*2) / _model.heightCm,
    );
    _cx = _canvas.width  / 2;
    _cy = _canvas.height / 2;
  }

  function _loadRobotImg(cb) {
    if (!_model.image) { _robotImg = null; if (cb) cb(); return; }
    const img = new Image();
    img.onload  = () => { _robotImg = img; if (cb) cb(); else _rerender(); };
    img.onerror = () => { _robotImg = null; if (cb) cb(); };
    img.src = _model.image;
  }

  function _toCv(xCm, yCm) { return { px: _cx + xCm*_scale, py: _cy - yCm*_scale }; }
  function _toCm(px, py)   { return { xCm: (px-_cx)/_scale, yCm: (_cy-py)/_scale }; }
  function _snap(v) { return Math.round(v*2)/2; }

  // ── Render ────────────────────────────────────────────────
  function _rerender() {
    if (!_canvas || !_ctx || !_model) return;
    _calcScale();
    const ctx = _ctx, W = _canvas.width, H = _canvas.height;
    ctx.clearRect(0,0,W,H);
    ctx.fillStyle = '#0a1628'; ctx.fillRect(0,0,W,H);
    _drawGrid(ctx);
    _drawBody(ctx);
    _drawAxes(ctx);
    _drawSensors(ctx);
    _drawDimLabel(ctx, W, H);
  }

  function _drawGrid(ctx) {
    ctx.strokeStyle = 'rgba(255,255,255,0.04)'; ctx.lineWidth = 1;
    const step = _scale;
    for (let x = _cx % step; x < _canvas.width; x += step) {
      ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,_canvas.height); ctx.stroke();
    }
    for (let y = _cy % step; y < _canvas.height; y += step) {
      ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(_canvas.width,y); ctx.stroke();
    }
  }

  function _drawBody(ctx) {
    const rW = _model.widthCm*_scale, rH = _model.heightCm*_scale;
    const rx = _cx - rW/2, ry = _cy - rH/2;

    if (_robotImg?.complete && _robotImg.naturalWidth > 0) {
      ctx.save(); ctx.globalAlpha = 0.88;
      ctx.translate(_cx, _cy); ctx.rotate(-Math.PI/2);
      ctx.drawImage(_robotImg, -rH/2, -rW/2, rH, rW);
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
      ctx.fillStyle = 'rgba(56,189,248,0.07)';
      _rrect(ctx, rx, ry, rW, rH, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath(); ctx.moveTo(_cx, ry+8); ctx.lineTo(_cx-7, ry+22); ctx.lineTo(_cx+7, ry+22);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    // ล้อ (2 หรือ 4) — วาดเป็นแถบสองข้าง
    _drawWheels(ctx, rW, rH);

    ctx.fillStyle = 'rgba(56,189,248,0.5)'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('หน้า', _cx, ry-6);
  }

  function _drawWheels(ctx, rW, rH) {
    const ww = Math.max(6, rW*0.10), wh = Math.max(12, rH*0.22);
    const xs = [_cx - rW/2 - ww/2 + 2, _cx + rW/2 + ww/2 - 2];
    const ys = _model.wheelCount === 2 ? [_cy] : [_cy - rH*0.28, _cy + rH*0.28];
    ctx.fillStyle = 'rgba(148,163,184,0.55)';
    for (const x of xs) for (const y of ys) {
      _rrect(ctx, x-ww/2, y-wh/2, ww, wh, 3); ctx.fill();
    }
  }

  function _drawAxes(ctx) {
    const rW = _model.widthCm*_scale, rH = _model.heightCm*_scale;
    ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1; ctx.setLineDash([4,4]);
    ctx.beginPath();
    ctx.moveTo(_cx, _cy-rH/2-4); ctx.lineTo(_cx, _cy+rH/2+4);
    ctx.moveTo(_cx-rW/2-4, _cy); ctx.lineTo(_cx+rW/2+4, _cy);
    ctx.stroke(); ctx.setLineDash([]);
  }

  // คืนรายการเซนเซอร์แบบรวม (สำหรับวาด + hit-test) — { kind, idx, s }
  function _allSensors() {
    const out = [];
    (_model.sensors.line  || []).forEach((s,i) => out.push({ kind:'light', idx:i, s }));
    (_model.sensors.color || []).forEach((s,i) => out.push({ kind:'color', idx:i, s }));
    (_model.sensors.sonar || []).forEach((s,i) => out.push({ kind:'sonar', idx:i, s }));
    return out;
  }

  function _drawSensors(ctx) {
    for (const { kind, idx, s } of _allSensors()) {
      const { px, py } = _toCv(s.xCm, s.yCm);
      const isDrag = _drag && _drag.kind === kind && _drag.idx === idx;
      const col = kind === 'light' ? (PIN_COLOR[s.pin] || '#888') : KINDS[kind].color;

      // ทิศ (สำหรับ color/sonar) — angle: 0=หน้า(บน)
      if (KINDS[kind].hasAngle) {
        const a = ((s.angle || 0) - 90) * Math.PI/180; // canvas: บน = -90°
        const len = (kind === 'sonar' ? 26 : 16);
        ctx.save();
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a)*len, py + Math.sin(a)*len); ctx.stroke();
        // หัวลูกศร
        ctx.beginPath();
        const tx = px + Math.cos(a)*len, ty = py + Math.sin(a)*len;
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - Math.cos(a-0.4)*6, ty - Math.sin(a-0.4)*6);
        ctx.lineTo(tx - Math.cos(a+0.4)*6, ty - Math.sin(a+0.4)*6);
        ctx.closePath(); ctx.fillStyle = col; ctx.fill();
        ctx.restore();
      }

      const r = isDrag ? 12 : 9;
      ctx.save();
      ctx.shadowColor = col; ctx.shadowBlur = isDrag ? 16 : 8;
      if (kind === 'color') {
        // สี่เหลี่ยม = color sensor
        ctx.fillStyle = isDrag ? col : col+'44'; ctx.strokeStyle = col; ctx.lineWidth = 2;
        _rrect(ctx, px-r, py-r, r*2, r*2, 3); ctx.fill(); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI*2);
        ctx.fillStyle = isDrag ? col : col+'44'; ctx.strokeStyle = col; ctx.lineWidth = 2;
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();

      // label
      ctx.fillStyle = '#fff'; ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tag = kind === 'light' ? s.pin : (kind === 'color' ? 'C' : 'S');
      ctx.fillText(tag, px, py);
    }
  }

  function _drawDimLabel(ctx, W, H) {
    ctx.fillStyle = 'rgba(100,116,139,0.7)'; ctx.font = '10px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${_model.widthCm} × ${_model.heightCm} cm · ${_model.wheelCount} ล้อ`, W/2, H-4);
  }

  function _rrect(ctx, x, y, w, h, r) {
    r = Math.min(r, w/2, h/2);
    ctx.beginPath();
    ctx.moveTo(x+r, y);
    ctx.arcTo(x+w, y, x+w, y+h, r);
    ctx.arcTo(x+w, y+h, x, y+h, r);
    ctx.arcTo(x, y+h, x, y, r);
    ctx.arcTo(x, y, x+w, y, r);
    ctx.closePath();
  }

  // ── Hit-test (ทุกชนิด) ────────────────────────────────────
  function _hit(px, py) {
    const all = _allSensors();
    for (let i = all.length - 1; i >= 0; i--) {
      const { kind, idx, s } = all[i];
      const { px:sx, py:sy } = _toCv(s.xCm, s.yCm);
      if (Math.hypot(px-sx, py-sy) <= 13) return { kind, idx };
    }
    return null;
  }

  function _evtPx(e) {
    const r = _canvas.getBoundingClientRect();
    return {
      px: (e.clientX-r.left) * (_canvas.width/r.width),
      py: (e.clientY-r.top)  * (_canvas.height/r.height),
    };
  }

  function _clampCm(xCm, yCm) {
    const hw = _model.widthCm/2 + 2, hh = _model.heightCm/2 + 2;
    return {
      xCm: _snap(Math.max(-hw, Math.min(hw, xCm))),
      yCm: _snap(Math.max(-hh, Math.min(hh, yCm))),
    };
  }

  function _onDown(e) {
    e.preventDefault?.();
    const { px, py } = _evtPx(e);
    const hit = _hit(px, py);
    if (hit) { _drag = hit; return; }
    // วางเซนเซอร์ใหม่ตามชนิด active
    const { xCm, yCm } = _clampCm(..._cmTuple(px, py));
    if (_addKindAt(_activeKind, xCm, yCm)) { _rerender(); _renderSensorList(); }
  }
  function _cmTuple(px, py) { const c = _toCm(px, py); return [c.xCm, c.yCm]; }

  function _onMove(e) {
    if (!_drag) return;
    const { px, py } = _evtPx(e);
    const arr = _model.sensors[KINDS[_drag.kind].arr];
    const s = arr?.[_drag.idx];
    if (!s) return;
    const c = _clampCm(..._cmTuple(px, py));
    s.xCm = c.xCm; s.yCm = c.yCm;
    _rerender();   // วาด canvas ลื่น ๆ — อัปเดต list ตอนปล่อย (ไม่ rebuild ทุกเฟรม)
  }

  function _onUp() { const had = !!_drag; _drag = null; if (had) _renderSensorList(); }

  function _onCtxMenu(e) {
    e.preventDefault();
    const { px, py } = _evtPx(e);
    const hit = _hit(px, py);
    if (hit) _delSensorK(hit.kind, hit.idx);
  }

  // ── Save ─────────────────────────────────────────────────
  function save() {
    _readForm();
    if (!_model.name.trim()) { alert('กรุณาใส่ชื่อหุ่น'); return; }
    if (_model.widthCm <= 0 || _model.heightCm <= 0) { alert('ขนาดหุ่นต้องมากกว่า 0'); return; }

    const savedId   = _model.id;
    const savedName = _model.name;
    if (typeof saveCustomRobot === 'function') saveCustomRobot(_model);
    close();

    if (typeof openRobotSelectorAndSelect === 'function') openRobotSelectorAndSelect(savedId);
    else if (typeof openRobotSelector === 'function') openRobotSelector();
    else if (typeof _renderRobotCards === 'function') _renderRobotCards();

    if (typeof log === 'function') log(`🤖 บันทึกหุ่น "${savedName}" เรียบร้อย`, 'success');
  }

  // ── Export / Import ───────────────────────────────────────
  function exportJSON() {
    _readForm();
    const blob = new Blob([JSON.stringify(_model, null, 2)], { type:'application/json' });
    const url  = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'), { href:url, download:`robot_${_model.id}.json` }).click();
    URL.revokeObjectURL(url);
  }

  function importJSON() { $('rdes-import-input')?.click(); }

  function onImportFile(input) {
    const file = input.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = e => {
      try {
        const data = JSON.parse(e.target.result);
        if (!data.widthCm || !data.heightCm) { alert('ไฟล์ไม่ถูกต้อง'); return; }
        data._builtin = false;
        if (!data.id) data.id = 'custom_'+Date.now();
        _model = data;
        _ensureSensors(_model);
        _populateForm();
        _loadRobotImg(() => _rerender());
      } catch { alert('อ่านไฟล์ไม่ได้'); }
    };
    r.readAsText(file);
    input.value = '';
  }

  function deleteRobot(id) {
    const m = typeof getRobotModel === 'function' ? getRobotModel(id) : null;
    if (!m || m._builtin) return;
    if (!confirm(`ลบหุ่น "${m.name}" ออก?\nไม่สามารถกู้คืนได้`)) return;
    if (typeof deleteCustomRobot === 'function') deleteCustomRobot(id);
    if (typeof _renderRobotCards === 'function') _renderRobotCards();
  }

  // ── Public API (ชื่อที่ HTML เรียก + ของใหม่) ──────────────
  return {
    open, close, save, addSensor, exportJSON, importJSON,
    onImageUpload, onImportFile, onDimChange, deleteRobot,
    setKind, setWheels,
    _chgPin, _chgAngle, _delLight, _delSensorK,
    _delSensor: function (i) { _delLight(i); },   // alias เดิม
  };
})();
