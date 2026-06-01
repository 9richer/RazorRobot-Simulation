/* ============================================================
 *  robot-designer.js — Robot Designer UI
 *
 *  เปิด: RobotDesigner.open()           → สร้างหุ่นใหม่
 *        RobotDesigner.open('razor_v1') → copy จาก model
 *        RobotDesigner.open('custom_x', true) → แก้ไข custom
 *
 *  Canvas: คลิก = เพิ่ม sensor | ลาก = ย้าย | คลิกขวา = ลบ
 *  ตำแหน่ง sensor ใน cm จากศูนย์กลางหุ่น (+y = หน้า, +x = ขวา)
 * ============================================================ */

const RobotDesigner = (() => {

  // ── State ──────────────────────────────────────────────────
  let _model    = null;   // model กำลังแก้ไข
  let _editMode = false;  // true = แก้ไข custom, false = สร้างใหม่
  let _canvas   = null;
  let _ctx      = null;
  let _scale    = 14;     // px per cm
  let _cx       = 0;      // canvas center X
  let _cy       = 0;      // canvas center Y
  let _drag     = null;   // { idx } หรือ null
  let _robotImg = null;   // Image สำหรับ top-view

  const PINS = ['A0','A1','A2','A3','A4','A5'];
  const PIN_COLOR = {
    A0:'#38bdf8', A1:'#34d399', A2:'#fb923c',
    A3:'#f472b6', A4:'#a78bfa', A5:'#facc15',
  };

  // ── Open ──────────────────────────────────────────────────
  function open(modelId = null, editExisting = false) {
    const overlay = document.getElementById('robot-designer-overlay');
    if (!overlay) return;

    _editMode = false;

    if (modelId && typeof getRobotModel === 'function') {
      const src = getRobotModel(modelId);
      if (src) {
        _model = JSON.parse(JSON.stringify(src));
        if (editExisting && !src._builtin) {
          _editMode = true;  // แก้ไข custom ได้เลย
        } else {
          // builtin หรือ copy → สร้าง id ใหม่
          _model.id      = 'custom_' + Date.now();
          _model.name    = src._builtin ? src.name + ' (สำเนา)' : src.name;
          _model._builtin = false;
          _editMode = false;
        }
      }
    } else {
      _model = _makeDefault();
    }

    // ให้แน่ใจว่า sensors ครบ
    if (!_model.sensors)           _model.sensors = {};
    if (!_model.sensors.line)      _model.sensors.line = [];
    if (!_model.sensors.tof)       _model.sensors.tof  = { front:false, back:false, left:false, right:false };

    _populateForm();
    overlay.style.display = 'flex';

    requestAnimationFrame(() => {
      _initCanvas();
      _rerender();
    });
  }

  function close() {
    const el = document.getElementById('robot-designer-overlay');
    if (el) el.style.display = 'none';
    _model = null; _drag = null; _robotImg = null;
  }

  // ── Default model ─────────────────────────────────────────
  function _makeDefault() {
    return {
      id:          'custom_' + Date.now(),
      name:        'หุ่นใหม่',
      version:     '1.0',
      description: '',
      widthCm:     16,
      heightCm:    17,
      wheelbaseCm: 14,
      image:       null,
      _builtin:    false,
      sensors: {
        line: [
          { pin:'A0', xCm:-5, yCm: 7, label:'หน้า-ซ้าย' },
          { pin:'A1', xCm: 5, yCm: 7, label:'หน้า-ขวา'  },
        ],
        tof: { front:true, back:false, left:false, right:false },
      },
    };
  }

  // ── Form helpers ──────────────────────────────────────────
  const $  = id => document.getElementById(id);
  const gv = id => $( id)?.value ?? '';
  const sv = (id, v) => { if ($(id)) $(id).value = v ?? ''; };
  const gc = id => !!$(id)?.checked;
  const sc = (id, v) => { if ($(id)) $(id).checked = !!v; };

  function _populateForm() {
    sv('rdes-name',      _model.name);
    sv('rdes-version',   _model.version);
    sv('rdes-desc',      _model.description || '');
    sv('rdes-width',     _model.widthCm);
    sv('rdes-height',    _model.heightCm);
    sv('rdes-wheelbase', _model.wheelbaseCm);
    if ($('rdes-img-name')) $('rdes-img-name').textContent = _model.image ? '(มีรูปแล้ว)' : 'ยังไม่มีรูป';
    const tof = _model.sensors.tof;
    sc('rdes-tof-front', tof.front); sc('rdes-tof-back',  tof.back);
    sc('rdes-tof-left',  tof.left);  sc('rdes-tof-right', tof.right);
    _renderSensorList();
  }

  function _readForm() {
    _model.name        = gv('rdes-name') || 'หุ่นไม่มีชื่อ';
    _model.version     = gv('rdes-version') || '1.0';
    _model.description = gv('rdes-desc');
    _model.widthCm     = Math.max(5,  parseFloat(gv('rdes-width'))    || 16);
    _model.heightCm    = Math.max(5,  parseFloat(gv('rdes-height'))   || 17);
    _model.wheelbaseCm = Math.max(1,  parseFloat(gv('rdes-wheelbase'))|| 14);
    _model.sensors.tof = {
      front: gc('rdes-tof-front'), back:  gc('rdes-tof-back'),
      left:  gc('rdes-tof-left'),  right: gc('rdes-tof-right'),
    };
  }

  // ── Sensor list (sidebar) ─────────────────────────────────
  function _renderSensorList() {
    const list = $('rdes-sensor-list');
    if (!list) return;
    const sensors = _model.sensors?.line || [];
    if (!sensors.length) {
      list.innerHTML = '<div class="rdes-no-sensor">ยังไม่มี sensor<br>คลิกบน canvas เพื่อเพิ่ม</div>';
      return;
    }
    list.innerHTML = sensors.map((s, i) => `
      <div class="rdes-sensor-row">
        <span class="rdes-sensor-dot" style="background:${PIN_COLOR[s.pin]||'#888'}"></span>
        <select class="rdes-pin-sel" onchange="RobotDesigner._chgPin(${i},this.value)">
          ${PINS.map(p => `<option${p===s.pin?' selected':''}>${p}</option>`).join('')}
        </select>
        <span class="rdes-sensor-pos">${s.xCm>=0?'+':''}${s.xCm.toFixed(1)}, ${s.yCm>=0?'+':''}${s.yCm.toFixed(1)} cm</span>
        <button class="rdes-sensor-del" onclick="RobotDesigner._delSensor(${i})">✕</button>
      </div>`).join('');
  }

  function _chgPin(idx, pin) {
    if (_model.sensors.line[idx]) { _model.sensors.line[idx].pin = pin; _rerender(); _renderSensorList(); }
  }
  function _delSensor(idx) {
    _model.sensors.line.splice(idx, 1);
    _rerender(); _renderSensorList();
  }
  function addSensor() {
    const used = new Set(_model.sensors.line.map(s => s.pin));
    const pin  = PINS.find(p => !used.has(p));
    if (!pin) { alert('ใช้ครบ A0–A5 แล้ว'); return; }
    _model.sensors.line.push({ pin, xCm:0, yCm:0, label:pin });
    _rerender(); _renderSensorList();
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

  // ── Dimension change ─────────────────────────────────────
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
    _canvas.onmousedown    = _onDown;
    _canvas.onmousemove    = _onMove;
    _canvas.onmouseup      = () => _drag = null;
    _canvas.onmouseleave   = () => _drag = null;
    _canvas.oncontextmenu  = _onCtxMenu;
    // Touch support
    _canvas.ontouchstart   = e => { e.preventDefault(); _onDown(_touchEvt(e)); };
    _canvas.ontouchmove    = e => { e.preventDefault(); _onMove(_touchEvt(e)); };
    _canvas.ontouchend     = () => _drag = null;
  }

  function _touchEvt(e) {
    const t = e.touches[0] || e.changedTouches[0];
    return { clientX: t.clientX, clientY: t.clientY, preventDefault:()=>{} };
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

  // cm → canvas px
  function _toCv(xCm, yCm) {
    return { px: _cx + xCm * _scale, py: _cy - yCm * _scale };
  }
  // canvas px → cm
  function _toCm(px, py) {
    return { xCm: (px - _cx) / _scale, yCm: (_cy - py) / _scale };
  }
  function _snap(v) { return Math.round(v * 2) / 2; }  // snap 0.5 cm

  // ── Render ────────────────────────────────────────────────
  function _rerender() {
    if (!_canvas || !_ctx || !_model) return;
    _calcScale();
    const ctx = _ctx;
    const W = _canvas.width, H = _canvas.height;

    ctx.clearRect(0, 0, W, H);

    // bg
    ctx.fillStyle = '#0a1628';
    ctx.fillRect(0, 0, W, H);

    _drawGrid(ctx);
    _drawBody(ctx);
    _drawAxes(ctx);
    _drawSensors(ctx);
    _drawDimLabel(ctx, W, H);
  }

  function _drawGrid(ctx) {
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth   = 1;
    const stepPx = _scale; // 1 cm per line
    // vertical
    for (let x = 0; x < _canvas.width; x += stepPx) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, _canvas.height); ctx.stroke();
    }
    for (let x = 0; x > -_canvas.width; x -= stepPx) {
      const px = _cx + x;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, _canvas.height); ctx.stroke();
    }
    // horizontal
    for (let y = 0; y < _canvas.height; y += stepPx) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(_canvas.width, y); ctx.stroke();
    }
  }

  function _drawBody(ctx) {
    const rW = _model.widthCm  * _scale;
    const rH = _model.heightCm * _scale;
    const rx = _cx - rW/2, ry = _cy - rH/2;

    if (_robotImg?.complete && _robotImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = 0.88;
      // รูปหุ่นหัวอยู่ขวา (dir=0) แต่ canvas ด้านบน = หน้า → rotate -90°
      ctx.translate(_cx, _cy);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(_robotImg, -rH/2, -rW/2, rH, rW);
      ctx.restore();
    } else {
      // Fallback: draw outlined rect
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth   = 2;
      ctx.fillStyle   = 'rgba(56,189,248,0.07)';
      _rrect(ctx, rx, ry, rW, rH, 7);
      ctx.fill(); ctx.stroke();
      // Arrow (ทิศหน้า = ด้านบน)
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(_cx, ry + 8);
      ctx.lineTo(_cx - 7, ry + 22);
      ctx.lineTo(_cx + 7, ry + 22);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    // Front label
    ctx.fillStyle = 'rgba(56,189,248,0.5)';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('หน้า', _cx, ry - 6);
  }

  function _drawAxes(ctx) {
    const rW = _model.widthCm  * _scale;
    const rH = _model.heightCm * _scale;
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth   = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(_cx, _cy - rH/2 - 4); ctx.lineTo(_cx, _cy + rH/2 + 4);
    ctx.moveTo(_cx - rW/2 - 4, _cy); ctx.lineTo(_cx + rW/2 + 4, _cy);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function _drawSensors(ctx) {
    (_model.sensors?.line || []).forEach((s, i) => {
      const { px, py } = _toCv(s.xCm, s.yCm);
      const col    = PIN_COLOR[s.pin] || '#888';
      const isDrag = _drag?.idx === i;
      const r      = isDrag ? 13 : 10;

      // Shadow
      ctx.save();
      ctx.shadowColor = col; ctx.shadowBlur = isDrag ? 16 : 8;
      ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI*2);
      ctx.fillStyle   = isDrag ? col : col + '44';
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.fill(); ctx.stroke();
      ctx.restore();

      // Pin label
      ctx.fillStyle    = isDrag ? '#000' : '#fff';
      ctx.font         = `bold 9px monospace`;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.pin, px, py);
    });
  }

  function _drawDimLabel(ctx, W, H) {
    ctx.fillStyle    = 'rgba(100,116,139,0.7)';
    ctx.font         = '10px sans-serif';
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${_model.widthCm} × ${_model.heightCm} cm  |  ล้อ ${_model.wheelbaseCm} cm`, W/2, H - 4);
  }

  function _rrect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x+r, y);
    ctx.arcTo(x+w, y,   x+w, y+h, r);
    ctx.arcTo(x+w, y+h, x,   y+h, r);
    ctx.arcTo(x,   y+h, x,   y,   r);
    ctx.arcTo(x,   y,   x+w, y,   r);
    ctx.closePath();
  }

  // ── Hit-test ─────────────────────────────────────────────
  function _hit(px, py) {
    const list = _model.sensors?.line || [];
    for (let i = list.length - 1; i >= 0; i--) {
      const { px:sx, py:sy } = _toCv(list[i].xCm, list[i].yCm);
      if (Math.hypot(px-sx, py-sy) <= 14) return i;
    }
    return -1;
  }

  // ── Mouse / Touch ─────────────────────────────────────────
  function _evtPx(e) {
    const r = _canvas.getBoundingClientRect();
    return {
      px: (e.clientX - r.left) * (_canvas.width  / r.width),
      py: (e.clientY - r.top)  * (_canvas.height / r.height),
    };
  }

  function _onDown(e) {
    e.preventDefault?.();
    const { px, py } = _evtPx(e);
    const idx = _hit(px, py);
    if (idx >= 0) { _drag = { idx }; return; }
    // เพิ่ม sensor ใหม่
    const used = new Set(_model.sensors.line.map(s => s.pin));
    const pin  = PINS.find(p => !used.has(p));
    if (!pin) return;
    const { xCm, yCm } = _toCm(px, py);
    const hw = _model.widthCm  / 2 + 2;
    const hh = _model.heightCm / 2 + 2;
    _model.sensors.line.push({
      pin, label: pin,
      xCm: _snap(Math.max(-hw, Math.min(hw, xCm))),
      yCm: _snap(Math.max(-hh, Math.min(hh, yCm))),
    });
    _rerender(); _renderSensorList();
  }

  function _onMove(e) {
    if (!_drag) return;
    const { px, py } = _evtPx(e);
    const s  = _model.sensors.line[_drag.idx];
    if (!s) return;
    const { xCm, yCm } = _toCm(px, py);
    const hw = _model.widthCm  / 2 + 2;
    const hh = _model.heightCm / 2 + 2;
    s.xCm = _snap(Math.max(-hw, Math.min(hw, xCm)));
    s.yCm = _snap(Math.max(-hh, Math.min(hh, yCm)));
    _rerender(); _renderSensorList();
  }

  function _onCtxMenu(e) {
    e.preventDefault();
    const { px, py } = _evtPx(e);
    const idx = _hit(px, py);
    if (idx >= 0) _delSensor(idx);
  }

  // ── Save ─────────────────────────────────────────────────
  function save() {
    _readForm();
    if (!_model.name.trim())            { alert('กรุณาใส่ชื่อหุ่น'); return; }
    if (_model.widthCm <= 0 || _model.heightCm <= 0) { alert('ขนาดหุ่นต้องมากกว่า 0'); return; }

    const savedId = _model.id;
    if (typeof saveCustomRobot === 'function') saveCustomRobot(_model);
    close();

    // เปิด Robot Selector กลับมา พร้อม pre-select หุ่นที่เพิ่งสร้าง
    if (typeof openRobotSelectorAndSelect === 'function') {
      openRobotSelectorAndSelect(savedId);
    } else if (typeof openRobotSelector === 'function') {
      openRobotSelector();
    } else if (typeof _renderRobotCards === 'function') {
      _renderRobotCards();
    }

    if (typeof log === 'function') log(`🤖 บันทึกหุ่น "${_model.name}" เรียบร้อย`, 'success');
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
        if (!data.id) data.id = 'custom_' + Date.now();
        _model = data;
        if (!_model.sensors)      _model.sensors = {};
        if (!_model.sensors.line) _model.sensors.line = [];
        if (!_model.sensors.tof)  _model.sensors.tof  = { front:false, back:false, left:false, right:false };
        _populateForm();
        _loadRobotImg(() => _rerender());
      } catch { alert('อ่านไฟล์ไม่ได้'); }
    };
    r.readAsText(file);
    input.value = '';
  }

  // ── Delete custom robot ───────────────────────────────────
  function deleteRobot(id) {
    const m = typeof getRobotModel === 'function' ? getRobotModel(id) : null;
    if (!m || m._builtin) return;
    if (!confirm(`ลบหุ่น "${m.name}" ออก?\nไม่สามารถกู้คืนได้`)) return;
    if (typeof deleteCustomRobot === 'function') deleteCustomRobot(id);
    if (typeof _renderRobotCards === 'function') _renderRobotCards();
  }

  // ── Public API ────────────────────────────────────────────
  return {
    open, close, save, addSensor, exportJSON, importJSON,
    onImageUpload, onImportFile, onDimChange, deleteRobot,
    _chgPin, _delSensor,  // referenced from HTML
  };
})();
