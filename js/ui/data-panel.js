/* ============================================================
 *  data-panel.js — Data panel (Sensors / Motors / Variables)
 *
 *  DataPanel.init(sim)   — เรียกหลัง sim พร้อม
 *  DataPanel.show(tab)   — สลับ tab ('sensors'|'motors'|'variables'|'map')
 *  DataPanel.startPoll() — เริ่ม polling 250ms (เรียกตอน run)
 *  DataPanel.stopPoll()  — หยุด polling
 * ============================================================ */

const DataPanel = (() => {
  let _sim = null;
  let _pollTimer = null;
  let _activeTab = 'sensors';
  let _arcCtxL = null;
  let _arcCtxR = null;

  // ── Init ───────────────────────────────────────────────────
  function init(sim) {
    _sim = sim;
    const cL = document.getElementById('motor-arc-L');
    const cR = document.getElementById('motor-arc-R');
    if (cL) _arcCtxL = cL.getContext('2d');
    if (cR) _arcCtxR = cR.getContext('2d');
    _drawArc(_arcCtxL, 0, '#818cf8');
    _drawArc(_arcCtxR, 0, '#818cf8');
    buildIRCards();   // สร้างการ์ด IR เริ่มต้น (ตามหุ่นปัจจุบัน หรือ default 4)
    // Always-on polling: IR sensor bar แสดงตลอดแม้ไม่ได้รัน
    setInterval(() => { if (_sim) _updateSensors(); }, 120);
  }

  // ── Tab switching ─────────────────────────────────────────
  function show(tab) {
    _activeTab = tab;
    const tabs = ['sensors', 'motors', 'variables', 'map'];
    for (const t of tabs) {
      const btn = document.getElementById('dtab-' + t);
      const content = document.getElementById('data-' + t);
      if (btn)     btn.classList.toggle('active', t === tab);
      if (content) content.classList.toggle('hidden', t !== tab);
    }
    if (tab === 'sensors') _updateSensors();
    if (tab === 'motors')  _updateMotors();
  }

  // ── Polling ───────────────────────────────────────────────
  function startPoll() {
    if (_pollTimer) return;
    _pollTimer = setInterval(_tick, 250);
  }

  function stopPoll() {
    if (_pollTimer) { clearInterval(_pollTimer); _pollTimer = null; }
  }

  function _tick() {
    _updateSensors();
    if (_activeTab === 'motors') _updateMotors();
    if (_activeTab === 'variables') _updateVariables();
  }

  // ── Sensors update ────────────────────────────────────────
  // PIN_MAP A0–A15 (ตรงกับ sim.js)
  const PIN_NUM = {
    A0:14,A1:15,A2:16,A3:17,A4:18,A5:19,A6:20,A7:21,
    A8:22,A9:23,A10:24,A11:25,A12:26,A13:27,A14:28,A15:29,
  };

  /** สร้างการ์ด IR ตามเซนเซอร์แสงของหุ่น — แยกหน้า/หลัง (เรียกตอนเปลี่ยนหุ่น) */
  function buildIRCards(model) {
    const grid = document.getElementById('ir-sensor-grid');
    if (!grid) return;
    const line = model?.sensors?.line || _sim?._currentRobotModel?.sensors?.line || [];
    if (!line.length) { grid.innerHTML = '<div class="ir-empty">— ไม่มีเซนเซอร์แสง —</div>'; return; }
    const front = line.filter(s => (s.yCm ?? 0) >= 0);
    const back  = line.filter(s => (s.yCm ?? 0) < 0);
    const sec = (title, arr) => arr.length ? (
      `<div class="ir-grp-lbl">${title} · ${arr.length} ตัว</div>` +
      `<div class="ir-row" style="grid-template-columns:repeat(${Math.min(8, arr.length)},1fr)">` +
      arr.map(s =>
        `<div class="ir-cell" id="ircell-${s.pin}" title="${s.pin}${s.label ? ' · '+s.label : ''}">
           <span class="ir-pin">${s.pin}</span>
           <div class="ir-bar-wrap"><div class="ir-bar" id="irbar-${s.pin}"></div></div>
           <span class="ir-val" id="irval-${s.pin}">—</span>
         </div>`).join('') + '</div>'
    ) : '';
    grid.innerHTML = sec('🔆 เซนเซอร์หน้า', front) + sec('🔅 เซนเซอร์หลัง', back);
  }

  function _updateSensors() {
    if (!_sim) return;
    const line = _sim._currentRobotModel?.sensors?.line
              || [{pin:'A0'},{pin:'A1'},{pin:'A2'},{pin:'A3'}];
    for (const s of line) {
      const num = PIN_NUM[s.pin]; if (num == null) continue;
      const val    = _sim.analogRead(num);
      const onLine = val < 300;
      // dynamic IR cell (vertical mini-bar)
      const cell = document.getElementById('ircell-' + s.pin);
      const vEl  = document.getElementById('irval-' + s.pin);
      const bar  = document.getElementById('irbar-' + s.pin);
      if (cell) cell.classList.toggle('on-line', onLine);
      if (vEl)  vEl.textContent = val;
      if (bar)  { bar.style.height = Math.round(val/10.23) + '%'; bar.classList.toggle('on-line', onLine); }
      // console mini-chips (sm-A0..A3 ถ้ามี)
      const chip    = document.getElementById('sm-' + s.pin);
      const chipVal = document.getElementById('sm-' + s.pin + '-val');
      if (chip)    chip.classList.toggle('on-line', onLine);
      if (chipVal) chipVal.textContent = val;
    }
    // TOF front — ✅ FIX BUG-B: อ่านจาก SensorHub (sim.sensors) ไม่ใช่ sim._sensors (Float32Array)
    try {
      const tof = _sim.world
        ? (_sim.sensors?.tofFront?.readCm(_sim._state ?? {}, _sim._simMs ?? 0) ?? 200)
        : 200;
      const tofEl = document.getElementById('scard-tof-f-val');
      const tofBar = document.getElementById('sbar-tof-f');
      if (tofEl) tofEl.textContent = Math.round(tof) + ' cm';
      if (tofBar) tofBar.style.width = Math.min(100, Math.round(tof / 2)) + '%';
    } catch(e){}
    // Gyro — ✅ FIX BUG-A: อ่านจาก SensorHub.gyro ไม่ใช่ _state.gyro (ไม่มี field นั้น)
    try {
      const gyro = _sim.sensors?.gyro?.readDeg() ?? 0;
      const gyroEl = document.getElementById('scard-gyro-val');
      const gyroBar = document.getElementById('sbar-gyro');
      if (gyroEl) gyroEl.textContent = gyro.toFixed(1) + '°';
      if (gyroBar) {
        const pct = ((gyro % 360) + 360) % 360 / 360 * 100;
        gyroBar.style.width = Math.round(pct) + '%';
      }
    } catch(e){}
    // Color — ✅ FIX BUG-C: colorRead() ไม่มีใน sim ตรงๆ — ใช้ sensors.color.read()
    try {
      const color = _sim.sensors?.color?.read(_sim._state ?? {}) ?? '—';
      const colorEl = document.getElementById('scard-color-val');
      const colorSwatch = document.getElementById('scard-color-swatch');
      // ครอบคลุมทุกสีที่ VirtualSensors.js คืนได้
      const colorMap = {
        white:'#f5f5f5', black:'#222',
        red:'#ef4444', green:'#4ade80', blue:'#60a5fa', yellow:'#fbbf24',
        start:'#16a34a', finish:'#4ade80', danger:'#ef4444',
        checkpoint:'#a78bfa', bonus:'#c084fc', zone:'#94a3b8',
      };
      if (colorEl) colorEl.textContent = color;
      // ถ้าไม่มีใน map → ลองใช้ zone.color โดยตรง (CSS hex / rgb / rgba)
      const swatch = colorMap[color] ??
        (typeof color === 'string' && (color[0] === '#' || color.startsWith('rgb')) ? color : undefined);
      if (colorSwatch) {
        colorSwatch.style.background = swatch ?? '#444';
        colorSwatch.style.opacity    = swatch ? '1' : '0.3';
      }
    } catch(e){}
  }

  // ── Motors update ─────────────────────────────────────────
  function _updateMotors() {
    if (!_sim) return;
    const m1 = _sim._state?.m1 ?? 0;   // -100 ถึง 100
    const m2 = _sim._state?.m2 ?? 0;

    _drawArc(_arcCtxL, m1, '#4589ff');   /* IBM Blue 50 */
    _drawArc(_arcCtxR, m2, '#4589ff');

    const vL = document.getElementById('motor-val-L');
    const vR = document.getElementById('motor-val-R');
    if (vL) vL.textContent = (m1 >= 0 ? '+' : '') + Math.round(m1) + '%';
    if (vR) vR.textContent = (m2 >= 0 ? '+' : '') + Math.round(m2) + '%';
  }

  // ── Arc canvas drawing ────────────────────────────────────
  // val: -100 ถึง 100 → วาด arc จากล่างขึ้น (ซ้ายหน้า=ถอย, ขวาหน้า=เดิน)
  function _drawArc(ctx, val, color) {
    if (!ctx) return;
    const W = 64, H = 64;
    const cx = W / 2, cy = H / 2;
    const r  = 24, stroke = 6;

    ctx.clearRect(0, 0, W, H);

    // track (วงเต็ม)
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#393939';   /* IBM Gray 80 */
    ctx.lineWidth = stroke;
    ctx.stroke();

    // arc ตามค่า motor
    if (Math.abs(val) > 0.5) {
      const startAngle = -Math.PI / 2;  // 12 นาฬิกา
      const sweep = (Math.abs(val) / 100) * Math.PI * 2;
      const endAngle = val > 0
        ? startAngle + sweep    // เดินหน้า → วนขวา
        : startAngle - sweep;   // ถอยหลัง → วนซ้าย

      ctx.beginPath();
      if (val > 0) {
        ctx.arc(cx, cy, r, startAngle, endAngle, false);
      } else {
        ctx.arc(cx, cy, r, startAngle, endAngle, true);
      }
      ctx.strokeStyle = val > 0 ? color : '#f87171';  // น้ำเงิน=หน้า แดง=หลัง
      ctx.lineWidth = stroke;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // จุดกลาง + ข้อความ %
    const absPct = Math.abs(Math.round(val));
    ctx.font = 'bold 11px "Inter", sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(absPct + '%', cx, cy);
  }

  // ── Map tab info ──────────────────────────────────────────
  function updateMapInfo(mapName) {
    const el = document.getElementById('data-map-info');
    if (el) el.textContent = mapName || '—';
  }

  // ── Variables update ─────────────────────────────────────
  // ✅ FIX BUG-D: window._lastExecEnv ถูก export จาก exec.js._yield() ทุก 300ms
  function _updateVariables() {
    const listEl = document.getElementById('var-list');
    if (!listEl || !_sim) return;
    const env = window._lastExecEnv;
    if (!env || Object.keys(env).length === 0) {
      // ไม่มีข้อมูล — แสดง placeholder
      listEl.innerHTML = '<div class="data-placeholder">รันโปรแกรมเพื่อดูค่าตัวแปร</div>';
      return;
    }
    // กรอง Arduino constants และ internal vars ออก
    const SKIP = new Set(['HIGH','LOW','INPUT','OUTPUT','INPUT_PULLUP',
      'true','false','LED_BUILTIN','PI','TWO_PI','HALF_PI',
      'A0','A1','A2','A3','A4','A5','A6','A7']);
    const rows = Object.entries(env)
      .filter(([k]) => !k.startsWith('_') && !SKIP.has(k))
      .map(([k, v]) => {
        const valStr = typeof v === 'number'
          ? (Number.isInteger(v) ? v : (+v).toFixed(4))
          : String(v ?? '');
        return `<div class="var-row"><span class="var-name">${k}</span><span class="var-val">${valStr}</span></div>`;
      })
      .join('');
    listEl.innerHTML = rows || '<div class="data-placeholder">ไม่มีตัวแปร global</div>';
  }

  return { init, show, startPoll, stopPoll, updateMapInfo, buildIRCards };
})();
