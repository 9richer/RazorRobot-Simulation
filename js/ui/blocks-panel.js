/* ============================================================
 *  blocks-panel.js — Blocks sidebar (click-to-insert code)
 *
 *  BlocksPanel.init(editor) — เรียกหลัง CodeMirror พร้อม
 *  BlocksPanel.filter(query) — filter จาก search box
 * ============================================================ */

const BlocksPanel = (() => {
  let _editor = null;

  // ── Block definitions ──────────────────────────────────────
  const BLOCKS = [
    // ── Launcher ──
    { cat:'launcher', label:'kickF() — ปล่อยหน้า', tip:'ปล่อยลูกบาศก์จากหน้าหุ่นยนต์',
      code:'kickF();' },
    { cat:'launcher', label:'kickB() — ปล่อยหลัง', tip:'ปล่อยลูกบาศก์จากหลังหุ่นยนต์',
      code:'kickB();' },
    // ── Control ──
    { cat:'control', label:'if',          tip:'เงื่อนไข',
      code:'if (condition) {\n  \n}' },
    { cat:'control', label:'if / else',   tip:'เงื่อนไขสองทาง',
      code:'if (condition) {\n  \n} else {\n  \n}' },
    { cat:'control', label:'for loop',    tip:'วนซ้ำ N ครั้ง',
      code:'for (int i = 0; i < 10; i++) {\n  \n}' },
    { cat:'control', label:'while',       tip:'วนขณะเงื่อนไขจริง',
      code:'while (condition) {\n  \n}' },
    { cat:'control', label:'delay',       tip:'หน่วงเวลา (ms)',
      code:'delay(500);' },
    { cat:'control', label:'beep(freq,dur)', tip:'ส่งเสียง Hz ระยะ ms',
      code:'beep(1000, 200);' },
    { cat:'control', label:'return',      tip:'คืนค่าจากฟังก์ชัน',
      code:'return value;' },
    { cat:'control', label:'break',       tip:'หยุด loop',
      code:'break;' },

    // ── Motion ──
    { cat:'motion',  label:'fd (เดินหน้า)', tip:'เดินหน้า 0-100',
      code:'fd(70);' },
    { cat:'motion',  label:'bk (ถอยหลัง)', tip:'ถอยหลัง 0-100',
      code:'bk(60);' },
    { cat:'motion',  label:'sr (หมุนขวา)', tip:'หมุนขวาในที่',
      code:'sr(60);' },
    { cat:'motion',  label:'sl (หมุนซ้าย)', tip:'หมุนซ้ายในที่',
      code:'sl(60);' },
    { cat:'motion',  label:'tr (เลี้ยวขวา)', tip:'ล้อซ้ายหมุน ล้อขวาหยุด',
      code:'tr(60);' },
    { cat:'motion',  label:'tl (เลี้ยวซ้าย)', tip:'ล้อขวาหมุน ล้อซ้ายหยุด',
      code:'tl(60);' },
    { cat:'motion',  label:'fd2 (แยกล้อ)', tip:'ควบคุมแยกล้อซ้าย-ขวา',
      code:'fd2(60, 60);' },
    { cat:'motion',  label:'ao (หยุด)',     tip:'หยุดมอเตอร์ทันที',
      code:'ao();' },
    { cat:'motion',  label:'gyroDrive',    tip:'เดินตรง X cm ด้วย Gyro',
      code:'gyroDrive(60, 30);' },
    { cat:'motion',  label:'gyroTurn',     tip:'เลี้ยว X องศา (+ขวา/-ซ้าย)',
      code:'gyroTurn(90, 50);' },

    // ── Sensors ──
    { cat:'sensor',  label:'analogRead',   tip:'อ่านเซ็นเซอร์ (0-1023)',
      code:'int val = analogRead(A0);' },
    { cat:'sensor',  label:'tofFront',     tip:'ระยะหน้า (cm)',
      code:'int fr = tofFront();' },
    { cat:'sensor',  label:'tofLeft',      tip:'ระยะซ้าย (cm)',
      code:'int le = tofLeft();' },
    { cat:'sensor',  label:'tofRight',     tip:'ระยะขวา (cm)',
      code:'int ri = tofRight();' },
    { cat:'sensor',  label:'gyroRead',     tip:'อ่านมุม Gyro (องศา)',
      code:'float angle = gyroRead();' },
    { cat:'sensor',  label:'gyroZero',     tip:'รีเซ็ต Gyro เป็น 0°',
      code:'gyroZero();' },
    { cat:'sensor',  label:'tofBack()',      tip:'ระยะหลัง (cm)',
      code:'tofBack()' },
    { cat:'sensor',  label:'encoderLeft()',  tip:'ค่า encoder ล้อซ้าย',
      code:'encoderLeft()' },
    { cat:'sensor',  label:'encoderRight()', tip:'ค่า encoder ล้อขวา',
      code:'encoderRight()' },
    { cat:'sensor',  label:'distCm()',       tip:'ระยะทาง encoder (cm)',
      code:'distCm()' },
    { cat:'sensor',  label:'colorRead()',    tip:"สีพื้น: 'white'/'black'/'start'/'finish'/'danger'",
      code:"colorRead()" },
    { cat:'sensor',  label:'millis()',       tip:'เวลา (ms) นับจากเริ่มรัน',
      code:'millis()' },
    { cat:'sensor',  label:'distCm',       tip:'ระยะทางจาก Encoder (cm)',
      code:'float d = distCm();' },
    { cat:'sensor',  label:'encoderReset', tip:'รีเซ็ต Encoder',
      code:'encoderReset();' },

    // ── Variables ──
    { cat:'variable', label:'int',         tip:'ตัวแปรจำนวนเต็ม',
      code:'int myVar = 0;' },
    { cat:'variable', label:'float',       tip:'ตัวแปรทศนิยม',
      code:'float myVar = 0.0;' },
    { cat:'variable', label:'bool',        tip:'ตัวแปร true/false',
      code:'bool myFlag = false;' },
    { cat:'variable', label:'const int',   tip:'ค่าคงที่จำนวนเต็ม',
      code:'const int VALUE = 100;' },
    { cat:'variable', label:'#define',     tip:'ค่าคงที่ (preprocessor)',
      code:'#define VALUE 100' },
    { cat:'variable', label:'Serial.println', tip:'พิมพ์ค่าลง Console',
      code:'Serial.println(value);' },
    { cat:'variable', label:'Serial.print',   tip:'พิมพ์ไม่ขึ้นบรรทัดใหม่',
      code:'Serial.print(value);' },
  ];

  const CAT_LABELS = {
    control:  'Control',
    motion:   'Motion',
    sensor:   'Sensors',
    variable: 'Variables',
  };

  // ── Init ───────────────────────────────────────────────────
  function init(cmEditor) {
    _editor = cmEditor;
    _render(BLOCKS);
  }

  // ── Filter ─────────────────────────────────────────────────
  function filter(query) {
    const q = (query || '').toLowerCase().trim();
    const filtered = q ? BLOCKS.filter(b =>
      b.label.toLowerCase().includes(q) ||
      b.tip.toLowerCase().includes(q) ||
      b.cat.includes(q)
    ) : BLOCKS;
    _render(filtered);
  }

  // ── Render blocks into #blk-list ──────────────────────────
  function _render(blocks) {
    const list = document.getElementById('blk-list');
    if (!list) return;
    list.innerHTML = '';

    // กลุ่มตาม category
    const cats = ['control', 'motion', 'sensor', 'variable'];
    for (const cat of cats) {
      const group = blocks.filter(b => b.cat === cat);
      if (!group.length) continue;

      const hdr = document.createElement('div');
      hdr.className = `blk-cat-hdr blk-${cat}`;
      hdr.textContent = CAT_LABELS[cat];
      list.appendChild(hdr);

      for (const blk of group) {
        const item = document.createElement('button');
        item.className = `blk-item blk-${blk.cat}`;
        item.title = blk.tip;
        item.textContent = blk.label;
        item.onclick = () => _insertCode(blk.code);
        list.appendChild(item);
      }
    }
  }

  // ── Insert code at cursor ──────────────────────────────────
  function _insertCode(code) {
    if (!_editor) return;
    const cursor = _editor.getCursor();
    const lineContent = _editor.getLine(cursor.line) || '';
    const indent = lineContent.match(/^(\s*)/)?.[1] || '';

    // เพิ่ม indent ให้ทุกบรรทัดใน snippet
    const indented = code.split('\n').map((ln, i) => i === 0 ? ln : indent + ln).join('\n');
    _editor.replaceRange(indented + '\n', cursor);
    _editor.focus();
  }

  return { init, filter };
})();
