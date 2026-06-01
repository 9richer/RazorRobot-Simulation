/* ============================================================
 *  serial-panel.js — Serial Monitor + Arduino Upload UI
 * ============================================================ */
const SerialPanel = (() => {
  const serial      = new SerialManager();
  let   _autoScroll = true;
  let   _lineEnding = '\n';   // '\n' | '\r\n' | '\r' | ''

  // ── Init ─────────────────────────────────────────────────
  function init() {
    if (!serial.supported) {
      _setConnChip('ไม่รองรับ (ต้องใช้ Chrome)', 'err');
      const btn = _el('serial-btn-connect');
      if (btn) { btn.disabled = true; btn.textContent = '⛔ ไม่รองรับ'; }
    }
    serial.onData(text => _append(text, ''));
    serial.onConnect(_onConnect);
    serial.onDisconnect(_onDisconnect);

    _el('serial-input')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') sendFromInput();
    });

    // Ping bridge
    _pingBridge();
  }

  async function _pingBridge() {
    const ok = await ArduinoBridge.ping();
    const chip = _el('bridge-status-chip');
    if (!chip) return;
    if (ok) {
      chip.textContent = `Bridge v${ArduinoBridge.version} ✓`;
      chip.className   = 'bridge-chip ok';
    } else {
      chip.textContent = 'Bridge ไม่พร้อม';
      chip.className   = 'bridge-chip err';
    }
  }

  // ── Connect / Disconnect ──────────────────────────────────
  async function toggleConnect() {
    if (serial.connected) {
      await serial.disconnect();
    } else {
      try {
        const baud = parseInt(_el('serial-baud')?.value || '115200');
        await serial.connect(baud);
      } catch (e) {
        _append(`⚠️ ${e.message}\n`, 'err');
      }
    }
  }

  // ── Send ─────────────────────────────────────────────────
  async function sendFromInput() {
    const inp = _el('serial-input');
    if (!inp || !serial.connected || !inp.value) return;
    await serial.send(inp.value + _lineEnding);
    _append(`▶ ${inp.value}\n`, 'sent');
    inp.value = '';
  }

  // ── Upload ───────────────────────────────────────────────
  async function upload() {
    const code  = window._editor?.getValue?.() ?? '';
    const port  = _el('serial-port-select')?.value;
    const board = _el('serial-board-select')?.value;

    _append('─────── Upload ───────\n', 'sep');

    const ok = await ArduinoBridge.ping();
    if (!ok) { _showBridgeHelp(); return; }
    if (!port) { _append('⚠️ กรุณาเลือก COM Port ก่อน\n', 'err'); return; }

    const btn = _el('serial-btn-upload');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ กำลัง Upload...'; }

    try {
      await ArduinoBridge.compileAndUpload(code, port, board, ln => {
        const cls = ln.includes('❌') ? 'err' : ln.includes('✅') ? 'ok' : 'info';
        _append(ln + '\n', cls);
      });
    } catch (e) {
      _append(`❌ ${e.message}\n`, 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📤 Upload'; }
    }
  }

  // ── Refresh port list ────────────────────────────────────
  async function refreshPorts() {
    const sel = _el('serial-port-select');
    if (!sel) return;
    sel.innerHTML = '<option value="">กำลังค้นหา...</option>';
    const ok    = await ArduinoBridge.ping();
    if (!ok) {
      sel.innerHTML = '<option value="">Bridge ไม่พร้อม</option>';
      return;
    }
    const ports = await ArduinoBridge.listPorts();
    if (!ports.length) {
      sel.innerHTML = '<option value="">ไม่พบ Arduino</option>';
      return;
    }
    sel.innerHTML = ports
      .map(p => `<option value="${p.path}">${p.path} — ${p.name}</option>`)
      .join('');
  }

  // ── Output helpers ────────────────────────────────────────
  function _append(text, cls) {
    const out = _el('serial-output');
    if (!out) return;
    const span = document.createElement('span');
    span.textContent = text;
    if (cls) span.className = 'srl-' + cls;
    out.appendChild(span);
    if (_autoScroll) out.scrollTop = out.scrollHeight;
    // trim เมื่อเยอะเกิน 2000 lines
    if (out.children.length > 2000) out.removeChild(out.firstChild);
  }

  function clearOutput() {
    const out = _el('serial-output');
    if (out) out.innerHTML = '';
  }

  // ── State callbacks ───────────────────────────────────────
  function _onConnect() {
    _setConnChip('เชื่อมต่อแล้ว ✓', 'ok');
    const btn = _el('serial-btn-connect');
    if (btn) { btn.textContent = '⏏ ตัดการเชื่อมต่อ'; btn.classList.add('connected'); }
    const inp = _el('serial-input');
    if (inp) inp.disabled = false;
    const snd = _el('serial-btn-send');
    if (snd) snd.disabled = false;
    // dot บน tab
    const dot = _el('serial-conn-dot');
    if (dot) { dot.classList.add('live'); dot.title = 'เชื่อมต่ออยู่'; }
    _append('✅ Serial เชื่อมต่อสำเร็จ\n', 'ok');
  }

  function _onDisconnect() {
    _setConnChip('ไม่ได้เชื่อมต่อ', '');
    const btn = _el('serial-btn-connect');
    if (btn) { btn.textContent = '🔌 เชื่อมต่อ'; btn.classList.remove('connected'); }
    const inp = _el('serial-input');
    if (inp) inp.disabled = true;
    const snd = _el('serial-btn-send');
    if (snd) snd.disabled = true;
    const dot = _el('serial-conn-dot');
    if (dot) { dot.classList.remove('live'); dot.title = ''; }
    _append('⚡ ตัดการเชื่อมต่อ\n', 'info');
  }

  function _setConnChip(text, cls) {
    const chip = _el('serial-status-chip');
    if (!chip) return;
    chip.textContent = text;
    chip.className   = 'serial-status-chip' + (cls ? ' ' + cls : '');
  }

  function _showBridgeHelp() {
    _append(
`⚠️  Arduino Bridge ไม่ได้รัน
──────────────────────────────────
📋  วิธีตั้งค่า (ทำครั้งเดียว):

  1. ติดตั้ง Node.js
     → https://nodejs.org/en/download

  2. ติดตั้ง arduino-cli
     → https://arduino.github.io/arduino-cli/

  3. เปิด Terminal แล้วรัน:
       cd arduino-bridge
       node server.js

  4. กลับมากด Upload อีกครั้ง ✅
──────────────────────────────────\n`, 'info');
  }

  // ── Tab focus ─────────────────────────────────────────────
  function focusTab() {
    if (typeof consoleSwitchTab === 'function') consoleSwitchTab('serial');
  }

  function setLineEnding(v)  { _lineEnding = v; }
  function setAutoScroll(v)  { _autoScroll = v; }
  function _el(id)           { return document.getElementById(id); }

  return {
    init, toggleConnect, upload, refreshPorts,
    clearOutput, focusTab, sendFromInput,
    setLineEnding, setAutoScroll,
  };
})();
