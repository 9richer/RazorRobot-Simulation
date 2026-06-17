/* ============================================================
 *  block-editor.js — Visual Block Editor (Blockly)
 *
 *  BlockEditor.init(cmEditor) — เรียกหลัง sim+editor พร้อม
 *  BlockEditor.open()         — เปิด Blockly workspace
 *  BlockEditor.close()        — กลับ Code Editor
 *  BlockEditor.generateCode() — แปลง Blocks → C++ → CodeMirror
 *  BlockEditor.clear()        — ล้าง workspace
 * ============================================================ */

const BlockEditor = (() => {
  let _editor      = null;   // CodeMirror instance
  let _workspace   = null;   // Blockly workspace
  let _gen         = null;   // custom Arduino generator
  let _ready       = false;  // lazy-init flag
  let _saveTimer   = null;   // debounce timer สำหรับ auto-save

  const STORAGE_KEY = 'razorrobot_blockly_ws_v3';  // v3 = setup/loop มี dummy+statement

  // ── Variable type registry ─────────────────────────────────────
  const _varTypes = new Map();  // rawName → type string
  const _VAR_TYPES = [
    { v:'int',    label:'int',    desc:'จำนวนเต็ม'      },
    { v:'float',  label:'float',  desc:'ทศนิยม'         },
    { v:'bool',   label:'bool',   desc:'true / false'  },
    { v:'String', label:'String', desc:'ข้อความ'        },
    { v:'long',   label:'long',   desc:'จำนวนเต็มใหญ่' },
    { v:'byte',   label:'byte',   desc:'0 – 255'       },
  ];
  const _VAR_INIT = {
    int:'0', float:'0.0', bool:'false', String:'""', long:'0', byte:'0',
  };

  // Migration: ล้าง key เก่า
  (() => {
    try {
      localStorage.removeItem('razorrobot_blockly_ws');
      localStorage.removeItem('razorrobot_blockly_ws_v2');
    } catch(e) {}
  })();

  // ── Custom dialog: สร้าง/เปลี่ยนชื่อตัวแปร + เลือกชนิด ─────────
  function _showVarDialog(message, defaultValue, callback) {
    const oldName    = defaultValue || '';
    const existType  = _varTypes.get(oldName) || 'int';

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(0,0,0,.65);' +
      'display:flex;align-items:center;justify-content:center;z-index:99999;font-family:sans-serif';

    const box = document.createElement('div');
    box.style.cssText =
      'background:#1c1c1c;border:1px solid #393939;border-radius:8px;' +
      'padding:20px 24px;min-width:310px;color:#f4f4f4;box-shadow:0 8px 32px rgba(0,0,0,.6)';

    box.innerHTML =
      `<div style="font-size:13px;color:#a8a8a8;margin-bottom:10px">${message}</div>` +
      `<input id="_vd_name" type="text" value="${oldName}"` +
      ` placeholder="ชื่อตัวแปร"` +
      ` style="width:100%;box-sizing:border-box;background:#262626;border:1px solid #525252;` +
      `color:#f4f4f4;padding:8px 10px;border-radius:4px;font-size:14px;margin-bottom:10px;outline:none">` +
      `<select id="_vd_type"` +
      ` style="width:100%;background:#262626;border:1px solid #525252;color:#f4f4f4;` +
      `padding:8px 10px;border-radius:4px;font-size:13px;margin-bottom:16px;outline:none">` +
      _VAR_TYPES.map(t =>
        `<option value="${t.v}"${t.v===existType?' selected':''}>${t.label} — ${t.desc}</option>`
      ).join('') +
      `</select>` +
      `<div style="display:flex;justify-content:flex-end;gap:8px">` +
      `<button id="_vd_cancel" style="padding:7px 18px;background:#393939;border:none;` +
      `color:#f4f4f4;border-radius:4px;cursor:pointer;font-size:13px">ยกเลิก</button>` +
      `<button id="_vd_ok" style="padding:7px 18px;background:#0f62fe;border:none;` +
      `color:#fff;border-radius:4px;cursor:pointer;font-size:13px">ตกลง</button>` +
      `</div>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const nameInput  = box.querySelector('#_vd_name');
    const typeSelect = box.querySelector('#_vd_type');
    nameInput.focus();
    nameInput.select();

    const confirm = () => {
      const name = nameInput.value.trim();
      const type = typeSelect.value;
      document.body.removeChild(overlay);
      if (name) {
        if (oldName && oldName !== name) _varTypes.delete(oldName);
        _varTypes.set(name, type);
      }
      callback(name || null);
    };
    const cancel = () => { document.body.removeChild(overlay); callback(null); };

    box.querySelector('#_vd_ok').onclick     = confirm;
    box.querySelector('#_vd_cancel').onclick = cancel;
    nameInput.onkeydown = e => { if (e.key==='Enter') confirm(); if (e.key==='Escape') cancel(); };
    overlay.onclick = e => { if (e.target===overlay) cancel(); };
  }

  // ── Auto-save to localStorage (debounced 600ms) ─────────────
  function _saveToStorage() {
    if (!_workspace) return;
    try {
      const json = Blockly.serialization.workspaces.save(_workspace);
      json._varTypes = Object.fromEntries(_varTypes);   // บันทึก type ไปพร้อมกัน
      localStorage.setItem(STORAGE_KEY, JSON.stringify(json));
    } catch (e) {
      console.warn('[BlockEditor] auto-save failed:', e);
    }
  }

  function _schedSave() {
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(_saveToStorage, 600);
  }

  // ── Load from localStorage ───────────────────────────────────
  function _loadFromStorage() {
    if (!_workspace) return false;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const json = JSON.parse(raw);
      const blocks = json?.blocks?.blocks ?? [];
      if (blocks.length === 0) return false;
      // ตรวจว่ามี rz_setup และ rz_loop ครบ
      const hasSetup = blocks.some(b => b.type === 'rz_setup');
      const hasLoop  = blocks.some(b => b.type === 'rz_loop');
      if (!hasSetup || !hasLoop) {
        // storage เก่าไม่มี setup/loop → ล้างแล้วใช้ starter
        localStorage.removeItem(STORAGE_KEY);
        return false;
      }
      Blockly.Events.disable();
      try {
        Blockly.serialization.workspaces.load(json, _workspace);
      } finally {
        Blockly.Events.enable();
      }
      // Restore variable types
      if (json._varTypes && typeof json._varTypes === 'object') {
        _varTypes.clear();
        for (const [k, v] of Object.entries(json._varTypes)) _varTypes.set(k, v);
      }
      // ensure ลบไม่ได้
      _lockSetupLoop();
      console.log(`[BlockEditor] restored ${blocks.length} blocks`);
      return true;
    } catch (e) {
      Blockly.Events.enable();
      console.warn('[BlockEditor] restore failed:', e);
      localStorage.removeItem(STORAGE_KEY);
      return false;
    }
  }

  // ── ล็อก setup+loop ให้ลบ/แยกไม่ได้ ─────────────────────────
  function _lockSetupLoop() {
    if (!_workspace) return;
    // รอให้ render เสร็จก่อน
    setTimeout(() => {
      _workspace.getTopBlocks(false).forEach(b => {
        if (b.type === 'rz_setup' || b.type === 'rz_loop') {
          b.setDeletable(false);
          b.setMovable(true);
          b.setShadow(false);
        }
      });
    }, 50);
  }

  // ══════════════════════════════════════════════════════════
  //  BLOCK DEFINITIONS (JSON array for Blockly.defineBlocksWithJsonArray)
  // ══════════════════════════════════════════════════════════
  const BLOCK_DEFS = [
    // ── Motion ──────────────────────────────────────────────
    { type:'robot_fd',
      message0:'▶ เดินหน้า ความเร็ว %1',
      args0:[{type:'input_value',name:'SPEED',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'fd(speed)  ความเร็ว 0–100' },

    { type:'robot_bk',
      message0:'◀ ถอยหลัง ความเร็ว %1',
      args0:[{type:'input_value',name:'SPEED',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'bk(speed)' },

    { type:'robot_sr',
      message0:'↻ หมุนขวา ความเร็ว %1',
      args0:[{type:'input_value',name:'SPEED',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'sr(speed) — หมุนในที่' },

    { type:'robot_sl',
      message0:'↺ หมุนซ้าย ความเร็ว %1',
      args0:[{type:'input_value',name:'SPEED',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'sl(speed)' },

    { type:'robot_tr',
      message0:'↗ เลี้ยวขวา ความเร็ว %1',
      args0:[{type:'input_value',name:'SPEED',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'tr(speed) — ล้อซ้ายหมุน ล้อขวาหยุด' },

    { type:'robot_tl',
      message0:'↖ เลี้ยวซ้าย ความเร็ว %1',
      args0:[{type:'input_value',name:'SPEED',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'tl(speed) — ล้อขวาหมุน ล้อซ้ายหยุด' },

    { type:'robot_fd2',
      message0:'⟷ ขับแยกล้อ  ซ้าย %1  ขวา %2',
      args0:[{type:'input_value',name:'LEFT',check:'Number'},
             {type:'input_value',name:'RIGHT',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'fd2(left, right)  ค่า -100 ถึง 100' },

    { type:'robot_ao',
      message0:'⏹ หยุดมอเตอร์',
      previousStatement:null,nextStatement:null,
      colour:'#db2777',tooltip:'ao() — หยุดทันที' },

    // ── Gripper (หุ่นคีบกระป๋อง) ──────────────────────────────
    { type:'robot_grip_close',
      message0:'🦾 คีบกระป๋อง',
      previousStatement:null,nextStatement:null,
      colour:'#ea580c',tooltip:'gripClose() — หุบแขนจับกระป๋อง' },

    { type:'robot_grip_open',
      message0:'✋ ปล่อยกระป๋อง',
      previousStatement:null,nextStatement:null,
      colour:'#ea580c',tooltip:'gripOpen() — คลายแขนปล่อยกระป๋อง' },

    // ── Line 8-ch + PID (เดินตามเส้น) ─────────────────────────
    { type:'robot_line_follow',
      message0:'🛤 เดินตามเส้น ความเร็ว %1 · PID  Kp %2  Ki %3  Kd %4',
      args0:[{type:'input_value',name:'SPEED',check:'Number'},
             {type:'input_value',name:'KP',check:'Number'},
             {type:'input_value',name:'KI',check:'Number'},
             {type:'input_value',name:'KD',check:'Number'}],
      inputsInline:true,
      previousStatement:null,nextStatement:null,
      colour:'#0891b2',tooltip:'lineFollow(speed, kp, ki, kd) — PID เต็มแบบ razorS3 · 1 สเต็ป ใช้ในลูป forever\nKp=ความไว · Ki=แก้เอียงสะสม · Kd=หน่วงไม่ให้แกว่ง' },

    // ── ตามเส้น + ไจโร (เดิน 1 ช่วงเวลา) ──────────────────────
    //  รวม PID เส้น (KP/KD เส้น) เข้ากับ heading-hold ด้วยไจโร (KP/KD ไจโร)
    //  เส้นหาย → ไจโรพาตรงต่อ · เร่ง/ชะลอ = soft start–stop · ไจโร auto-zero ตอน Run
    //  แบบ dir: ทิศจาก dropdown (↑→↓← ↗↘↙↖) ยึดตอนวางหุ่น
    { type:'line_gyro_dir',
      message0:'🛤 ตามเส้น+ไจโร %1 ทิศ %2 ความเร็วต้น %3 speed %4 time %5 ms ' +
               'KP เส้น %6 KD เส้น %7 KP ไจโร %8 KD ไจโร %9 เร่ง %10 ms ชะลอ %11 ms',
      args0:[
        { type:'field_dropdown', name:'DIR', options:[['เดินหน้า','1'],['ถอยหลัง','-1']] },
        { type:'field_dropdown', name:'ANGLE', options:[
            ['↑','0'],['→','90'],['↓','180'],['←','270'],
            ['↗','45'],['↘','135'],['↙','225'],['↖','315'] ] },
        { type:'input_value', name:'STARTSPD', check:'Number' },
        { type:'input_value', name:'SPD',      check:'Number' },
        { type:'input_value', name:'TIME',     check:'Number' },
        { type:'input_value', name:'KPL',      check:'Number' },
        { type:'input_value', name:'KDL',      check:'Number' },
        { type:'input_value', name:'KPG',      check:'Number' },
        { type:'input_value', name:'KDG',      check:'Number' },
        { type:'input_value', name:'RAMPUP',   check:'Number' },
        { type:'input_value', name:'RAMPDOWN', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#d97706',
      tooltip:'lineGyroDir(...) — เดินตามเส้น (PID เส้น) + ยึดทิศด้วยไจโร (PID ไจโร)\n' +
              'เส้นหาย → ไจโรพาตรงต่อ · ความเร็วต้น/เร่ง/ชะลอ = soft start–stop' },

    // แบบ val: ทิศเป็นค่าองศา (พิมพ์/เสียบได้)
    { type:'line_gyro_val',
      message0:'🛤 ตามเส้น+ไจโร %1 ทิศ %2 ° ความเร็วต้น %3 speed %4 time %5 ms ' +
               'KP เส้น %6 KD เส้น %7 KP ไจโร %8 KD ไจโร %9 เร่ง %10 ms ชะลอ %11 ms',
      args0:[
        { type:'field_dropdown', name:'DIR', options:[['เดินหน้า','1'],['ถอยหลัง','-1']] },
        { type:'input_value', name:'ANGLE',    check:'Number' },
        { type:'input_value', name:'STARTSPD', check:'Number' },
        { type:'input_value', name:'SPD',      check:'Number' },
        { type:'input_value', name:'TIME',     check:'Number' },
        { type:'input_value', name:'KPL',      check:'Number' },
        { type:'input_value', name:'KDL',      check:'Number' },
        { type:'input_value', name:'KPG',      check:'Number' },
        { type:'input_value', name:'KDG',      check:'Number' },
        { type:'input_value', name:'RAMPUP',   check:'Number' },
        { type:'input_value', name:'RAMPDOWN', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#d97706',
      tooltip:'lineGyroVal(...) — เหมือน ตามเส้น+ไจโร แต่กำหนดทิศเป็นองศา' },

    { type:'robot_line_pos',
      message0:'📏 ตำแหน่งเส้นหน้า',
      output:'Number',
      colour:'#0891b2',tooltip:'linePos() — -100(ซ้าย)..0(กลาง)..+100(ขวา) จากเซนเซอร์หน้า 8 ตัว' },

    { type:'robot_line_pos_b',
      message0:'📏 ตำแหน่งเส้นหลัง',
      output:'Number',
      colour:'#0891b2',tooltip:'linePosB() — ตำแหน่งเส้นจากเซนเซอร์หลัง 8 ตัว' },

    { type:'robot_on_line',
      message0:'มีเส้นใต้หุ่น?',
      output:'Boolean',
      colour:'#0891b2',tooltip:'onLine() — true ถ้ามีเส้นใต้เซนเซอร์หน้า' },

    { type:'robot_sonar',
      message0:'📡 sonar ตัวที่ %1',
      args0:[{type:'input_value',name:'IDX',check:'Number'}],
      output:'Number',
      colour:'#059669',tooltip:'sonar(i) — ระยะ cm จาก sonar ที่วางใน Robot Designer (ตัวที่ i เริ่ม 0)' },

    // ── Advanced Motion ──────────────────────────────────────
    { type:'robot_gyro_drive',
      message0:'→ gyroDrive  ความเร็ว %1  ระยะ %2 cm',
      args0:[{type:'input_value',name:'SPEED',check:'Number'},
             {type:'input_value',name:'CM',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#7c3aed',tooltip:'gyroDrive(speed, cm) — เดินตรงแม่นยำ' },

    { type:'robot_gyro_turn',
      message0:'⟳ gyroTurn  %1 องศา  ความเร็ว %2',
      args0:[{type:'input_value',name:'DEG',check:'Number'},
             {type:'input_value',name:'SPEED',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#7c3aed',tooltip:'gyroTurn(deg, speed)  +ขวา / -ซ้าย' },

    // ── RAZORS3 MOVE blocks ──────────────────────────────────────
    //  เดินหน้า/ถอยหลัง + PID lock ทิศ (พอร์ตจากบอร์ดจริง razor_s4 → MOVE)
    //  ความเร็วต้น = ออกตัวที่ความเร็วนี้  | เร่ง = เวลาเร่งจนถึง speed (ms)
    //  ชะลอ = เวลาชะลอก่อนหยุด (ms)         | เร่ง=ชะลอ=0 → ความเร็วคงที่
    //  แบบแรก: ทิศจาก dropdown (↑↓←→ ↗↘↙↖) ยึดตอนวางหุ่นยนต์
    { type:'razors3_move_dir',
      message0:'🚀 MOVE %1 ทิศ %2 ความเร็วต้น %3 speed %4 time %5 ms ' +
               'KP %6 KI %7 KD %8 เร่ง %9 ms ชะลอ %10 ms',
      args0:[
        { type:'field_dropdown', name:'DIR',
          options:[['เดินหน้า','1'],['ถอยหลัง','-1']] },
        { type:'field_dropdown', name:'ANGLE',
          options:[
            ['↑','0'],['→','90'],['↓','180'],['←','270'],
            ['↗','45'],['↘','135'],['↙','225'],['↖','315'],
          ]
        },
        { type:'input_value', name:'STARTSPD', check:'Number' },
        { type:'input_value', name:'SPD',      check:'Number' },
        { type:'input_value', name:'TIME',     check:'Number' },
        { type:'input_value', name:'KP',       check:'Number' },
        { type:'input_value', name:'KI',       check:'Number' },
        { type:'input_value', name:'KD',       check:'Number' },
        { type:'input_value', name:'RAMPUP',   check:'Number' },
        { type:'input_value', name:'RAMPDOWN', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#d97706',
      tooltip:'เดิน + PID lock ทิศ (dropdown) — gyro auto-zero เมื่อกด Run ' +
              'ความเร็วต้น/เร่ง/ชะลอ = soft start–stop (พอร์ตจาก MOVE)' },

    // แบบ lv': ทิศเป็นค่าตัวเลขพิมพ์/เสียบได้ ยึดตอนวางหุ่นยนต์
    { type:'razors3_move_val',
      message0:'🚀 MOVE %1 ทิศ %2 ° ความเร็วต้น %3 speed %4 time %5 ms ' +
               'KP %6 KI %7 KD %8 เร่ง %9 ms ชะลอ %10 ms',
      args0:[
        { type:'field_dropdown', name:'DIR',
          options:[['เดินหน้า','1'],['ถอยหลัง','-1']] },
        { type:'input_value', name:'ANGLE',    check:'Number' },
        { type:'input_value', name:'STARTSPD', check:'Number' },
        { type:'input_value', name:'SPD',      check:'Number' },
        { type:'input_value', name:'TIME',     check:'Number' },
        { type:'input_value', name:'KP',       check:'Number' },
        { type:'input_value', name:'KI',       check:'Number' },
        { type:'input_value', name:'KD',       check:'Number' },
        { type:'input_value', name:'RAMPUP',   check:'Number' },
        { type:'input_value', name:'RAMPDOWN', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#d97706',
      tooltip:'เดิน + PID lock ทิศ (ค่าองศา) — gyro auto-zero เมื่อกด Run ' +
              'ความเร็วต้น/เร่ง/ชะลอ = soft start–stop (พอร์ตจาก MOVE)' },

    // ── RAZORS3 ดิฟ (Differential pivot) blocks ─────────────────
    //  พอร์ตจากบอร์ดจริง razor_s4 → TurnF_S / TurnB_S
    //  ไม่มี PID: ความเร็วชะลอตามมุมที่เหลือ (ratio = เหลือ/เริ่มต้น)
    //  ล้อนำดัน = speed, ล้อใน "แตะ" ±10 → pivot หน้า(F)/หลัง(B)
    //  แบบแรก: ทิศจาก dropdown (↑↓←→ ↗↘↙↖)
    { type:'razors3_diff_dir',
      message0:'↩↪ ดิฟ %1 ทิศ %2 เร็วสุด %3 ช้าสุด %4 หยุดที่ %5 °  timeout %6 ms',
      args0:[
        { type:'field_dropdown', name:'DIR',
          options:[['หน้า','1'],['หลัง','-1']] },
        { type:'field_dropdown', name:'YAW',
          options:[
            ['↑','0'],['→','90'],['↓','180'],['←','270'],
            ['↗','45'],['↘','135'],['↙','225'],['↖','315'],
          ]
        },
        { type:'input_value', name:'SMAX',    check:'Number' },
        { type:'input_value', name:'SMIN',    check:'Number' },
        { type:'input_value', name:'THR',     check:'Number' },
        { type:'input_value', name:'TIMEOUT', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#0d9488',
      tooltip:'ดิฟ (ไม่มี PID) — เลือก หน้า/หลัง และทิศด้วยลูกศร ' +
              'ความเร็วชะลอตามมุมที่เหลือ ล้อในแตะเบา (พอร์ตจาก TurnF_S/TurnB_S)' },

    // แบบ lv': ทิศเป็นค่าตัวเลขพิมพ์/เสียบได้
    { type:'razors3_diff_val',
      message0:'↩↪ ดิฟ %1 ทิศ %2 ° เร็วสุด %3 ช้าสุด %4 หยุดที่ %5 °  timeout %6 ms',
      args0:[
        { type:'field_dropdown', name:'DIR',
          options:[['หน้า','1'],['หลัง','-1']] },
        { type:'input_value', name:'YAW',     check:'Number' },
        { type:'input_value', name:'SMAX',    check:'Number' },
        { type:'input_value', name:'SMIN',    check:'Number' },
        { type:'input_value', name:'THR',     check:'Number' },
        { type:'input_value', name:'TIMEOUT', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#0f766e',
      tooltip:'ดิฟ (ไม่มี PID) — พิมพ์องศาเอง เลือก หน้า/หลัง (พอร์ตจาก TurnF_S/TurnB_S)' },

    // ── RAZORS3 หมุน (Spin in place) blocks ─────────────────────
    //  พอร์ตจากบอร์ดจริง razor_s4 → spinTo_F / spinTo_B
    //  หมุนอยู่กับที่ ไม่มี PID: ล้อสองข้างหมุนสวนกัน ±speed
    //  ความเร็วชะลอตามมุมที่เหลือ (ratio = เหลือ/เริ่มต้น)
    //  หน้า = หน้าชี้เป้า | หลัง = หลังชี้เป้า (เป้า +180°)
    //  แบบแรก: ทิศจาก dropdown (↑↓←→ ↗↘↙↖)
    { type:'razors3_turn_dir',
      message0:'🔄 หมุน %1 ทิศ %2 เร็วสุด %3 ช้าสุด %4 หยุดที่ %5 °  timeout %6 ms',
      args0:[
        { type:'field_dropdown', name:'DIR',
          options:[['หน้า','1'],['หลัง','-1']] },
        { type:'field_dropdown', name:'YAW',
          options:[
            ['↑','0'],['→','90'],['↓','180'],['←','270'],
            ['↗','45'],['↘','135'],['↙','225'],['↖','315'],
          ]
        },
        { type:'input_value', name:'SMAX',    check:'Number' },
        { type:'input_value', name:'SMIN',    check:'Number' },
        { type:'input_value', name:'THR',     check:'Number' },
        { type:'input_value', name:'TIMEOUT', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#0891b2',
      tooltip:'หมุนในที่ (ไม่มี PID) — เลือก หน้า/หลัง และทิศด้วยลูกศร ' +
              'ความเร็วชะลอตามมุมที่เหลือ (พอร์ตจาก spinTo_F/spinTo_B)' },

    // แบบ lv': ทิศเป็นค่าตัวเลขพิมพ์/เสียบได้
    { type:'razors3_turn_val',
      message0:'🔄 หมุน %1 ทิศ %2 ° เร็วสุด %3 ช้าสุด %4 หยุดที่ %5 °  timeout %6 ms',
      args0:[
        { type:'field_dropdown', name:'DIR',
          options:[['หน้า','1'],['หลัง','-1']] },
        { type:'input_value', name:'YAW',     check:'Number' },
        { type:'input_value', name:'SMAX',    check:'Number' },
        { type:'input_value', name:'SMIN',    check:'Number' },
        { type:'input_value', name:'THR',     check:'Number' },
        { type:'input_value', name:'TIMEOUT', check:'Number' },
      ],
      inputsInline:true, previousStatement:null, nextStatement:null,
      colour:'#0e7490',
      tooltip:'หมุนในที่ (ไม่มี PID) — พิมพ์องศาเอง เลือก หน้า/หลัง (พอร์ตจาก spinTo_F/spinTo_B)' },

    // ── Timing ───────────────────────────────────────────────
    { type:'robot_delay',
      message0:'⏱ หน่วง %1 ms',
      args0:[{type:'input_value',name:'MS',check:'Number'}],
      previousStatement:null,nextStatement:null,
      colour:'#0369a1',tooltip:'delay(ms)' },

    // ── Sensors (value blocks) ───────────────────────────────
    { type:'robot_analog_read',
      message0:'📡 analogRead %1',
      args0:[{type:'field_dropdown',name:'PIN',
              options:[['A0','A0'],['A1','A1'],['A2','A2'],['A3','A3']]}],
      output:'Number',colour:'#059669',
      tooltip:'อ่านเซ็นเซอร์ 0–1023  (<300 = บนเส้น)' },

    { type:'robot_tof_front',
      message0:'📏 ระยะหน้า (cm)',
      output:'Number',colour:'#059669',tooltip:'tofFront()' },

    { type:'robot_tof_left',
      message0:'📏 ระยะซ้าย (cm)',
      output:'Number',colour:'#059669',tooltip:'tofLeft()' },

    { type:'robot_tof_right',
      message0:'📏 ระยะขวา (cm)',
      output:'Number',colour:'#059669',tooltip:'tofRight()' },

    { type:'robot_gyro_read',
      message0:'🧭 อ่าน Gyro (°)',
      output:'Number',colour:'#059669',tooltip:'gyroRead()' },

    { type:'robot_gyro_zero',
      message0:'🔄 รีเซ็ต Gyro',
      previousStatement:null,nextStatement:null,
      colour:'#059669',tooltip:'gyroZero()' },

    { type:'robot_dist_cm',
      message0:'📐 ระยะ Encoder (cm)',
      output:'Number',colour:'#059669',tooltip:'distCm()' },

    { type:'robot_encoder_reset',
      message0:'⏮ รีเซ็ต Encoder',
      previousStatement:null,nextStatement:null,
      colour:'#059669',tooltip:'encoderReset()' },

    // ── Serial ───────────────────────────────────────────────
    { type:'robot_println',
      message0:'🖨 Serial.println %1',
      args0:[{type:'input_value',name:'VAL'}],
      previousStatement:null,nextStatement:null,
      colour:'#0f766e',tooltip:'พิมพ์ค่าลง Console (ขึ้นบรรทัดใหม่)' },

    { type:'robot_print',
      message0:'🖨 Serial.print %1',
      args0:[{type:'input_value',name:'VAL'}],
      previousStatement:null,nextStatement:null,
      colour:'#0f766e',tooltip:'พิมพ์ค่าลง Console (ไม่ขึ้นบรรทัด)' },
  ];

  // ══════════════════════════════════════════════════════════
  // ── Extra sensor/utility blocks ───────────────────────────────
  Blockly.Blocks['robot_tof_back'] = {
    init() {
      this.appendDummyInput().appendField('📏 tofBack  (cm)');
      this.setOutput(true,'Number'); this.setColour('#059669');
    }
  };
  Blockly.Blocks['robot_color_read'] = {
    init() {
      this.appendDummyInput().appendField('🎨 colorRead()');
      this.setOutput(true,'String'); this.setColour('#0891b2');
      this.setTooltip("คืน 'white','black','start','finish','danger'");
    }
  };
  Blockly.Blocks['robot_color_is'] = {
    init() {
      this.appendDummyInput()
        .appendField('🎨 สี =')
        .appendField(new Blockly.FieldDropdown([
          ['ขาว','white'],['ดำ','black'],['เขียว (start)','start'],
          ['เขียวสด (finish)','finish'],['แดง (danger)','danger']
        ]),'COLOR');
      this.setOutput(true,'Boolean'); this.setColour('#0891b2');
    }
  };
  Blockly.Blocks['robot_beep'] = {
    init() {
      this.appendDummyInput()
        .appendField('🔊 beep')
        .appendField(new Blockly.FieldNumber(1000,20,20000),'FREQ')
        .appendField('Hz')
        .appendField(new Blockly.FieldNumber(200,10),'DUR')
        .appendField('ms');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#7c3aed');
    }
  };
  Blockly.Blocks['robot_enc_left'] = {
    init() {
      this.appendDummyInput().appendField('📐 encoderLeft()');
      this.setOutput(true,'Number'); this.setColour('#7c3aed');
    }
  };
  Blockly.Blocks['robot_enc_right'] = {
    init() {
      this.appendDummyInput().appendField('📐 encoderRight()');
      this.setOutput(true,'Number'); this.setColour('#7c3aed');
    }
  };
  Blockly.Blocks['robot_millis'] = {
    init() {
      this.appendDummyInput().appendField('⏱ millis()');
      this.setOutput(true,'Number'); this.setColour('#0369a1');
      this.setTooltip('เวลา simulation (ms)');
    }
  };
  Blockly.Blocks['robot_abs'] = {
    init() {
      this.appendValueInput('NUM').setCheck('Number').appendField('|x|  abs(');
      this.appendDummyInput().appendField(')');
      this.setInputsInline(true);
      this.setOutput(true,'Number'); this.setColour('#1d4ed8');
    }
  };
  Blockly.Blocks['robot_constrain'] = {
    init() {
      this.appendValueInput('VAL').setCheck('Number').appendField('constrain(');
      this.appendValueInput('LOW').setCheck('Number').appendField(',');
      this.appendValueInput('HIGH').setCheck('Number').appendField(',');
      this.appendDummyInput().appendField(')');
      this.setInputsInline(true);
      this.setOutput(true,'Number'); this.setColour('#1d4ed8');
    }
  };
  Blockly.Blocks['robot_map_val'] = {
    init() {
      this.appendValueInput('VAL').setCheck('Number').appendField('map(');
      this.appendDummyInput()
        .appendField(',')
        .appendField(new Blockly.FieldNumber(0),'A')
        .appendField(',')
        .appendField(new Blockly.FieldNumber(1023),'B')
        .appendField(',')
        .appendField(new Blockly.FieldNumber(0),'C')
        .appendField(',')
        .appendField(new Blockly.FieldNumber(100),'D')
        .appendField(')');
      this.setInputsInline(true);
      this.setOutput(true,'Number'); this.setColour('#1d4ed8');
    }
  };
  Blockly.Blocks['robot_wait_color'] = {
    init() {
      this.appendDummyInput()
        .appendField('⏳ รอจนสี =')
        .appendField(new Blockly.FieldDropdown([
          ['ขาว','white'],['ดำ','black'],['เขียว','start'],
          ['เขียวสด','finish'],['แดง','danger']
        ]),'COLOR');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#0369a1');
    }
  };

  // ── Control / Logic extra blocks ─────────────────────────────

  // forever loop
  Blockly.Blocks['rz_forever'] = {
    init() {
      this.appendStatementInput('BODY').appendField('🔁 forever — วนไม่หยุด');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#4338ca');
      this.setTooltip('while(true) — วนซ้ำไม่มีที่สิ้นสุด ใช้ break เพื่อหยุด');
    }
  };

  // wait until <condition>
  Blockly.Blocks['rz_wait_until'] = {
    init() {
      this.appendValueInput('COND').setCheck('Boolean')
        .appendField('⏳ รอจนกว่า');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#4338ca');
      this.setTooltip('รอ loop จนเงื่อนไขเป็น true');
    }
  };

  // while sensor on/off line
  Blockly.Blocks['rz_while_on_line'] = {
    init() {
      this.appendDummyInput()
        .appendField('🔁 วนขณะ')
        .appendField(new Blockly.FieldDropdown([
          ['A0','A0'],['A1','A1'],['A2','A2'],['A3','A3']
        ]),'PIN')
        .appendField('อยู่บนเส้น');
      this.appendStatementInput('BODY');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#4338ca');
    }
  };
  Blockly.Blocks['rz_while_off_line'] = {
    init() {
      this.appendDummyInput()
        .appendField('🔁 วนขณะ')
        .appendField(new Blockly.FieldDropdown([
          ['A0','A0'],['A1','A1'],['A2','A2'],['A3','A3']
        ]),'PIN')
        .appendField('ไม่อยู่บนเส้น');
      this.appendStatementInput('BODY');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#4338ca');
    }
  };

  // wait TOF < N cm
  Blockly.Blocks['rz_wait_tof_lt'] = {
    init() {
      this.appendDummyInput()
        .appendField('⏳ รอจนระยะ')
        .appendField(new Blockly.FieldDropdown([
          ['หน้า','tofFront()'],['ซ้าย','tofLeft()'],
          ['ขวา','tofRight()'],['หลัง','tofBack()']
        ]),'DIR')
        .appendField('<')
        .appendField(new Blockly.FieldNumber(20,1,500),'CM')
        .appendField('cm');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#4338ca');
    }
  };
  Blockly.Blocks['rz_wait_tof_gt'] = {
    init() {
      this.appendDummyInput()
        .appendField('⏳ รอจนระยะ')
        .appendField(new Blockly.FieldDropdown([
          ['หน้า','tofFront()'],['ซ้าย','tofLeft()'],
          ['ขวา','tofRight()'],['หลัง','tofBack()']
        ]),'DIR')
        .appendField('>')
        .appendField(new Blockly.FieldNumber(20,1,500),'CM')
        .appendField('cm');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#4338ca');
    }
  };

  // boolean: sensor on line / off line
  Blockly.Blocks['rz_on_line'] = {
    init() {
      this.appendDummyInput()
        .appendField('📡')
        .appendField(new Blockly.FieldDropdown([
          ['A0','A0'],['A1','A1'],['A2','A2'],['A3','A3']
        ]),'PIN')
        .appendField('บนเส้น?');
      this.setOutput(true,'Boolean'); this.setColour('#059669');
      this.setTooltip('true เมื่อเซ็นเซอร์อยู่บนเส้นดำ (< 300)');
    }
  };
  Blockly.Blocks['rz_off_line'] = {
    init() {
      this.appendDummyInput()
        .appendField('📡')
        .appendField(new Blockly.FieldDropdown([
          ['A0','A0'],['A1','A1'],['A2','A2'],['A3','A3']
        ]),'PIN')
        .appendField('นอกเส้น?');
      this.setOutput(true,'Boolean'); this.setColour('#059669');
    }
  };

  // boolean: TOF < N / > N
  Blockly.Blocks['rz_tof_lt'] = {
    init() {
      this.appendDummyInput()
        .appendField('📏')
        .appendField(new Blockly.FieldDropdown([
          ['หน้า','tofFront()'],['ซ้าย','tofLeft()'],
          ['ขวา','tofRight()'],['หลัง','tofBack()']
        ]),'DIR')
        .appendField('<')
        .appendField(new Blockly.FieldNumber(20,1,500),'CM')
        .appendField('cm');
      this.setOutput(true,'Boolean'); this.setColour('#059669');
    }
  };
  Blockly.Blocks['rz_tof_gt'] = {
    init() {
      this.appendDummyInput()
        .appendField('📏')
        .appendField(new Blockly.FieldDropdown([
          ['หน้า','tofFront()'],['ซ้าย','tofLeft()'],
          ['ขวา','tofRight()'],['หลัง','tofBack()']
        ]),'DIR')
        .appendField('>')
        .appendField(new Blockly.FieldNumber(20,1,500),'CM')
        .appendField('cm');
      this.setOutput(true,'Boolean'); this.setColour('#059669');
    }
  };

  // ── Launcher blocks ──────────────────────────────────────────
  Blockly.Blocks['robot_kick_f'] = {
    init() {
      this.appendDummyInput().appendField('📦 kickF() — ปล่อยหน้า');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#dc2626'); this.setTooltip('kickF() — ปล่อยลูกบาศก์จากหน้าหุ่นยนต์');
    }
  };
  Blockly.Blocks['robot_kick_b'] = {
    init() {
      this.appendDummyInput().appendField('📦 kickB() — ปล่อยหลัง');
      this.setPreviousStatement(true,null); this.setNextStatement(true,null);
      this.setColour('#dc2626'); this.setTooltip('kickB() — ปล่อยลูกบาศก์จากหลังหุ่นยนต์');
    }
  };

  // ── helpers (ต้อง define ก่อน TOOLBOX ด้านล่าง) ─────────────
  function _blk(type, nums, noShadow) {
    const entry = { kind:'block', type };
    if (nums && !noShadow) {
      entry.inputs = {};
      for (const [k, v] of Object.entries(nums)) {
        entry.inputs[k] = { shadow:{ type:'math_number', fields:{ NUM:v } } };
      }
    }
    return entry;
  }
  function _blk_shadow(type, inputs) {
    return { kind:'block', type, inputs:Object.fromEntries(
      Object.entries(inputs).map(([k,v]) => [k,{shadow:v}])
    )};
  }

  //  TOOLBOX (JSON format for Blockly 10+)
  // ══════════════════════════════════════════════════════════
  const TOOLBOX = { kind:'categoryToolbox', contents:[
    { kind:'category', name:'🤖 RAZORS3', colour:'#d97706', _key:'razors3', contents:[
        _blk('razors3_move_dir', {STARTSPD:30, SPD:50, TIME:500, KP:1, KI:0, KD:0.1, RAMPUP:0, RAMPDOWN:0}),
        _blk('razors3_move_val', {ANGLE:0, STARTSPD:30, SPD:50, TIME:500, KP:1, KI:0, KD:0.1, RAMPUP:0, RAMPDOWN:0}),
        _blk('razors3_diff_dir', {SMAX:80, SMIN:20, THR:3, TIMEOUT:2000}),
        _blk('razors3_diff_val', {YAW:90, SMAX:80, SMIN:20, THR:3, TIMEOUT:2000}),
        _blk('razors3_turn_dir', {SMAX:80, SMIN:30, THR:3, TIMEOUT:2000}),
        _blk('razors3_turn_val', {YAW:90, SMAX:80, SMIN:30, THR:3, TIMEOUT:2000}),
    ]},
    { kind:'sep' },
    { kind:'category', name:'🚀 Motion', colour:'#db2777', _key:'motion', contents:[
        _blk('robot_fd',   {SPEED: 70}),
        _blk('robot_bk',   {SPEED: 60}),
        _blk('robot_sr',   {SPEED: 60}),
        _blk('robot_sl',   {SPEED: 60}),
        _blk('robot_tr',   {SPEED: 60}),
        _blk('robot_tl',   {SPEED: 60}),
        _blk('robot_fd2',  {LEFT:60, RIGHT:60}),
        { kind:'block', type:'robot_ao' },
    ]},
    { kind:'category', name:'📦 Launcher', colour:'#dc2626', _key:'launcher', contents:[
        { kind:'block', type:'robot_kick_f' },
        { kind:'block', type:'robot_kick_b' },
    ]},
    { kind:'category', name:'🦾 Gripper', colour:'#ea580c', _key:'gripper', contents:[
        { kind:'block', type:'robot_grip_close' },
        { kind:'block', type:'robot_grip_open' },
    ]},
    { kind:'category', name:'🛤 Line PID', colour:'#0891b2', _key:'linepid', contents:[
        _blk('line_gyro_dir', {STARTSPD:30, SPD:50, TIME:1000, KPL:0.5, KDL:2, KPG:0.8, KDG:0.1, RAMPUP:0, RAMPDOWN:0}),
        _blk('line_gyro_val', {ANGLE:0, STARTSPD:30, SPD:50, TIME:1000, KPL:0.5, KDL:2, KPG:0.8, KDG:0.1, RAMPUP:0, RAMPDOWN:0}),
        _blk('robot_line_follow', {SPEED:60, KP:0.6, KI:0, KD:0.1}),
        { kind:'block', type:'robot_line_pos' },
        { kind:'block', type:'robot_line_pos_b' },
        { kind:'block', type:'robot_on_line' },
    ]},
    { kind:'category', name:'🎯 Advanced', colour:'#7c3aed', _key:'advanced', contents:[
        _blk('robot_gyro_drive', {SPEED:60, CM:30}),
        _blk('robot_gyro_turn',  {DEG:90,  SPEED:50}),
    ]},
    { kind:'category', name:'📡 Sensors', colour:'#059669', _key:'sensors', contents:[
        { kind:'label', text:'── IR Line ──' },
        { kind:'block', type:'robot_analog_read' },
        { kind:'label', text:'── TOF Distance ──' },
        { kind:'block', type:'robot_tof_front' },
        { kind:'block', type:'robot_tof_left' },
        { kind:'block', type:'robot_tof_right' },
        { kind:'block', type:'robot_tof_back' },
        { kind:'label', text:'── Sonar (วางใน Designer) ──' },
        _blk('robot_sonar', {IDX:0}),
        { kind:'label', text:'── Color ──' },
        { kind:'block', type:'robot_color_read' },
        { kind:'block', type:'robot_color_is' },
        { kind:'label', text:'── Encoder / Dist ──' },
        { kind:'block', type:'robot_dist_cm' },
        { kind:'block', type:'robot_enc_left' },
        { kind:'block', type:'robot_enc_right' },
        { kind:'block', type:'robot_encoder_reset' },
        { kind:'label', text:'── Gyro ──' },
        { kind:'block', type:'robot_gyro_read' },
        { kind:'block', type:'robot_gyro_zero' },
    ]},
    { kind:'category', name:'⏱ Timing', colour:'#0369a1', _key:'timing', contents:[
        _blk('robot_delay', {MS:500}),
        { kind:'block', type:'robot_millis' },
        { kind:'block', type:'robot_wait_color' },
    ]},
    { kind:'category', name:'🔊 Sound', colour:'#7c3aed', _key:'sound', contents:[
        { kind:'block', type:'robot_beep' },
    ]},
    { kind:'category', name:'🖨 Serial', colour:'#0f766e', _key:'serial', contents:[
        _blk('robot_println', null, true),
        _blk('robot_print',   null, true),
    ]},
    { kind:'sep' },
    { kind:'category', name:'🔀 Control', colour:'#4338ca', contents:[

      { kind:'label', text:'── เงื่อนไข ──' },
      { kind:'block', type:'controls_if' },
      { kind:'block', type:'controls_if',
        extraState:{ hasElseIf:1 } },
      { kind:'block', type:'controls_if',
        extraState:{ hasElse:true } },
      { kind:'block', type:'controls_if',
        extraState:{ hasElseIf:1, hasElse:true } },

      { kind:'label', text:'── วนซ้ำ ──' },
      { kind:'block', type:'rz_forever' },
      { kind:'block', type:'controls_whileUntil',
        fields:{ MODE:'WHILE' } },
      { kind:'block', type:'controls_whileUntil',
        fields:{ MODE:'UNTIL' } },
      { kind:'block', type:'controls_repeat_ext',
        inputs:{ TIMES:{shadow:{type:'math_number',fields:{NUM:5}}} }},
      { kind:'block', type:'controls_for',
        inputs:{ FROM:{shadow:{type:'math_number',fields:{NUM:0}}},
                 TO:  {shadow:{type:'math_number',fields:{NUM:9}}},
                 BY:  {shadow:{type:'math_number',fields:{NUM:1}}} }},

      { kind:'label', text:'── รอเงื่อนไข ──' },
      { kind:'block', type:'rz_wait_until' },
      { kind:'block', type:'rz_while_on_line' },
      { kind:'block', type:'rz_while_off_line' },
      { kind:'block', type:'rz_wait_tof_lt' },
      { kind:'block', type:'rz_wait_tof_gt' },
      { kind:'block', type:'robot_wait_color' },

      { kind:'label', text:'── หยุด/ข้าม ──' },
      { kind:'block', type:'controls_flow_statements', fields:{ FLOW:'BREAK' } },
      { kind:'block', type:'controls_flow_statements', fields:{ FLOW:'CONTINUE' } },
    ]},

    { kind:'category', name:'⚖️ Logic', colour:'#4f46e5', contents:[
      { kind:'label', text:'── เปรียบเทียบ ──' },
      { kind:'block', type:'logic_compare' },
      { kind:'label', text:'── and / or / not ──' },
      { kind:'block', type:'logic_operation', fields:{ OP:'AND' } },
      { kind:'block', type:'logic_operation', fields:{ OP:'OR' } },
      { kind:'block', type:'logic_negate' },
      { kind:'label', text:'── ค่าจริง/เท็จ ──' },
      { kind:'block', type:'logic_boolean', fields:{ BOOL:'TRUE' } },
      { kind:'block', type:'logic_boolean', fields:{ BOOL:'FALSE' } },
      { kind:'label', text:'── เซ็นเซอร์บนเส้น ──' },
      { kind:'block', type:'rz_on_line' },
      { kind:'block', type:'rz_off_line' },
      { kind:'label', text:'── เปรียบเทียบ TOF ──' },
      { kind:'block', type:'rz_tof_lt' },
      { kind:'block', type:'rz_tof_gt' },
    ]},

    { kind:'category', name:'🔢 Math', colour:'#1d4ed8', contents:[
      { kind:'block', type:'math_number' },
      { kind:'block', type:'math_arithmetic' },
      { kind:'block', type:'math_single' },
      { kind:'block', type:'math_random_int',
        inputs:{ FROM:{shadow:{type:'math_number',fields:{NUM:0}}},
                 TO:  {shadow:{type:'math_number',fields:{NUM:100}}} }},
      { kind:'sep' },
      { kind:'block', type:'robot_abs' },
      { kind:'block', type:'robot_constrain' },
      { kind:'block', type:'robot_map_val' },
    ]},

    { kind:'category', name:'📦 Variables', colour:'#9a3412', custom:'VARIABLE' },
    { kind:'category', name:'🔧 Functions', colour:'#374151', custom:'PROCEDURE' },
  ]};

  // ══════════════════════════════════════════════════════════
  //  ARDUINO C++ GENERATOR
  // ══════════════════════════════════════════════════════════

  /** แปลงชื่อฟังก์ชัน/ตัวแปรให้เป็น valid C++ identifier
   *  - แทนช่องว่างและอักขระผิดกฎด้วย _
   *  - ถ้าเริ่มด้วยตัวเลข → เติม _ นำหน้า
   *  - ถ้าชื่อซ้ำกับ C++ keyword → เติม fn_ นำหน้า
   */
  const _CPP_KEYWORDS = new Set([
    'int','float','void','bool','boolean','char','double','long','byte',
    'unsigned','if','else','while','for','do','return','break','continue',
    'true','false','const','static','volatile','struct','class','new',
    'delete','switch','case','default','inline','typedef','enum',
    'uint8_t','uint16_t','uint32_t','int8_t','int16_t','int32_t','size_t',
  ]);
  function _toIdent(raw) {
    if (!raw) return 'myFunc';
    // แทนอักขระที่ไม่ใช่ [a-zA-Z0-9_] ด้วย _
    let s = raw.replace(/[^a-zA-Z0-9_]/g, '_');
    // ถ้าขึ้นต้นด้วยตัวเลข
    if (/^\d/.test(s)) s = '_' + s;
    // ถ้าเป็น keyword หรือว่าง
    if (!s || _CPP_KEYWORDS.has(s)) s = 'fn_' + s;
    return s;
  }

  function _buildGenerator() {
    const gen = new Blockly.Generator('Arduino');

    // Order constants (เหมือน JS)
    gen.ORDER_ATOMIC         = 0;
    gen.ORDER_FUNCTION_CALL  = 1;
    gen.ORDER_UNARY          = 3;
    gen.ORDER_MULTIPLICATIVE = 5;
    gen.ORDER_ADDITIVE       = 6;
    gen.ORDER_RELATIONAL     = 11;
    gen.ORDER_EQUALITY       = 12;
    gen.ORDER_LOGICAL_AND    = 13;
    gen.ORDER_LOGICAL_OR     = 14;
    gen.ORDER_ASSIGNMENT     = 15;
    gen.ORDER_NONE           = 99;

    gen.INDENT = '  ';

    // helper: Blockly 10 คืน UUID จาก getFieldValue('VAR') → ต้องแปลงเป็นชื่อ + sanitize
    const _varName = (b, field = 'VAR') => {
      const id   = b.getFieldValue(field);
      const name = b.workspace?.getVariableById(id)?.name || id;
      return _toIdent(name);
    };

    // scrub_ — เชื่อมบรรทัดต่อเนื่อง
    gen.scrub_ = function(block, code, opt_thisOnly) {
      const next = block.nextConnection && block.nextConnection.targetBlock();
      if (next && !opt_thisOnly) return code + gen.blockToCode(next);
      return code;
    };

    // ── Robot Motion ────────────────────────────────────────
    gen.forBlock['robot_fd'] = (b,g) =>
      `fd(${g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60'});\n`;
    gen.forBlock['robot_bk'] = (b,g) =>
      `bk(${g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60'});\n`;
    gen.forBlock['robot_sr'] = (b,g) =>
      `sr(${g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60'});\n`;
    gen.forBlock['robot_sl'] = (b,g) =>
      `sl(${g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60'});\n`;
    gen.forBlock['robot_tr'] = (b,g) =>
      `tr(${g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60'});\n`;
    gen.forBlock['robot_tl'] = (b,g) =>
      `tl(${g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60'});\n`;
    gen.forBlock['robot_fd2'] = (b,g) => {
      const l = g.valueToCode(b,'LEFT', g.ORDER_NONE)||'60';
      const r = g.valueToCode(b,'RIGHT',g.ORDER_NONE)||'60';
      return `fd2(${l}, ${r});\n`;
    };
    gen.forBlock['robot_ao'] = () => 'ao();\n';
    gen.forBlock['robot_grip_close'] = () => 'gripClose();\n';
    gen.forBlock['robot_grip_open']  = () => 'gripOpen();\n';
    gen.forBlock['robot_line_follow'] = (b,g) => `lineFollow(${g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60'}, ${g.valueToCode(b,'KP',g.ORDER_NONE)||'0.6'}, ${g.valueToCode(b,'KI',g.ORDER_NONE)||'0'}, ${g.valueToCode(b,'KD',g.ORDER_NONE)||'0.1'});\n`;
    gen.forBlock['robot_line_pos']    = (_b,g) => ['linePos()',  g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_line_pos_b']  = (_b,g) => ['linePosB()', g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_on_line']     = (_b,g) => ['onLine()',   g.ORDER_FUNCTION_CALL];
    // ตามเส้น+ไจโร: lineGyroX(dir, ทิศ, ความเร็วต้น, speed, time, KPเส้น, KDเส้น, KPไจโร, KDไจโร, เร่ง, ชะลอ)
    const _lineGyroArgs = (b,g,angle) =>
      `${b.getFieldValue('DIR')},${angle},` +
      `${g.valueToCode(b,'STARTSPD',g.ORDER_NONE)||'30'},${g.valueToCode(b,'SPD',g.ORDER_NONE)||'50'},` +
      `${g.valueToCode(b,'TIME',g.ORDER_NONE)||'1000'},${g.valueToCode(b,'KPL',g.ORDER_NONE)||'0.5'},` +
      `${g.valueToCode(b,'KDL',g.ORDER_NONE)||'2'},${g.valueToCode(b,'KPG',g.ORDER_NONE)||'0.8'},` +
      `${g.valueToCode(b,'KDG',g.ORDER_NONE)||'0.1'},${g.valueToCode(b,'RAMPUP',g.ORDER_NONE)||'0'},` +
      `${g.valueToCode(b,'RAMPDOWN',g.ORDER_NONE)||'0'}`;
    gen.forBlock['line_gyro_dir'] = (b,g) => `lineGyroDir(${_lineGyroArgs(b,g,b.getFieldValue('ANGLE'))});\n`;
    gen.forBlock['line_gyro_val'] = (b,g) => `lineGyroVal(${_lineGyroArgs(b,g,g.valueToCode(b,'ANGLE',g.ORDER_NONE)||'0')});\n`;
    gen.forBlock['robot_sonar']       = (b,g)  => ['sonar(' + (g.valueToCode(b,'IDX',g.ORDER_NONE)||'0') + ')', g.ORDER_FUNCTION_CALL];

    // Advanced
    gen.forBlock['robot_gyro_drive'] = (b,g) => {
      const s  = g.valueToCode(b,'SPEED',g.ORDER_NONE)||'60';
      const cm = g.valueToCode(b,'CM',   g.ORDER_NONE)||'30';
      return `gyroDrive(${s}, ${cm});\n`;
    };
    gen.forBlock['robot_gyro_turn'] = (b,g) => {
      const d = g.valueToCode(b,'DEG',  g.ORDER_NONE)||'90';
      const s = g.valueToCode(b,'SPEED',g.ORDER_NONE)||'50';
      return `gyroTurn(${d}, ${s});\n`;
    };

    // ── RAZORS3 generators ─────────────────────────────────────
    //  args: razorMoveDir(dir, ทิศ, speed, time, kp, ki, kd, เร่ง, ชะลอ, ความเร็วต้น)
    gen.forBlock['razors3_move_dir'] = (b,g) => {
      const dir     = b.getFieldValue('DIR');
      const angle   = b.getFieldValue('ANGLE');   // ค่าจาก dropdown เช่น '0','90','270'
      const startsp = g.valueToCode(b,'STARTSPD',g.ORDER_NONE)||'30';
      const spd     = g.valueToCode(b,'SPD',     g.ORDER_NONE)||'50';
      const time    = g.valueToCode(b,'TIME',    g.ORDER_NONE)||'500';
      const kp      = g.valueToCode(b,'KP',      g.ORDER_NONE)||'1';
      const ki      = g.valueToCode(b,'KI',      g.ORDER_NONE)||'0';
      const kd      = g.valueToCode(b,'KD',      g.ORDER_NONE)||'0.1';
      const rampup  = g.valueToCode(b,'RAMPUP',  g.ORDER_NONE)||'0';
      const rampdn  = g.valueToCode(b,'RAMPDOWN',g.ORDER_NONE)||'0';
      return `razorMoveDir(${dir},${angle},${spd},${time},${kp},${ki},${kd},${rampup},${rampdn},${startsp});\n`;
    };
    gen.forBlock['razors3_move_val'] = (b,g) => {
      const dir     = b.getFieldValue('DIR');
      const angle   = g.valueToCode(b,'ANGLE',   g.ORDER_NONE)||'0';
      const startsp = g.valueToCode(b,'STARTSPD',g.ORDER_NONE)||'30';
      const spd     = g.valueToCode(b,'SPD',     g.ORDER_NONE)||'50';
      const time    = g.valueToCode(b,'TIME',    g.ORDER_NONE)||'500';
      const kp      = g.valueToCode(b,'KP',      g.ORDER_NONE)||'1';
      const ki      = g.valueToCode(b,'KI',      g.ORDER_NONE)||'0';
      const kd      = g.valueToCode(b,'KD',      g.ORDER_NONE)||'0.1';
      const rampup  = g.valueToCode(b,'RAMPUP',  g.ORDER_NONE)||'0';
      const rampdn  = g.valueToCode(b,'RAMPDOWN',g.ORDER_NONE)||'0';
      return `razorMoveVal(${dir},${angle},${spd},${time},${kp},${ki},${kd},${rampup},${rampdn},${startsp});\n`;
    };

    // ดิฟ — Differential pivot (พอร์ตจาก TurnF_S/TurnB_S)
    //  args: razorDiffDir(dir, yaw, maxSpd, minSpd, stopAt, timeoutMs)
    gen.forBlock['razors3_diff_dir'] = (b,g) => {
      const dir  = b.getFieldValue('DIR');        // '1'=หน้า | '-1'=หลัง
      const yaw  = b.getFieldValue('YAW');        // ค่าจาก dropdown '0','90',...
      const smax = g.valueToCode(b,'SMAX',   g.ORDER_NONE)||'80';
      const smin = g.valueToCode(b,'SMIN',   g.ORDER_NONE)||'20';
      const thr  = g.valueToCode(b,'THR',    g.ORDER_NONE)||'3';
      const tout = g.valueToCode(b,'TIMEOUT',g.ORDER_NONE)||'2000';
      return `razorDiffDir(${dir},${yaw},${smax},${smin},${thr},${tout});\n`;
    };
    gen.forBlock['razors3_diff_val'] = (b,g) => {
      const dir  = b.getFieldValue('DIR');
      const yaw  = g.valueToCode(b,'YAW',    g.ORDER_NONE)||'90';
      const smax = g.valueToCode(b,'SMAX',   g.ORDER_NONE)||'80';
      const smin = g.valueToCode(b,'SMIN',   g.ORDER_NONE)||'20';
      const thr  = g.valueToCode(b,'THR',    g.ORDER_NONE)||'3';
      const tout = g.valueToCode(b,'TIMEOUT',g.ORDER_NONE)||'2000';
      return `razorDiffVal(${dir},${yaw},${smax},${smin},${thr},${tout});\n`;
    };

    // หมุน — Spin in place (พอร์ตจาก spinTo_F/spinTo_B)
    //  args: razorTurnDir(dir, yaw, maxSpd, minSpd, stopAt, timeoutMs)
    gen.forBlock['razors3_turn_dir'] = (b,g) => {
      const dir  = b.getFieldValue('DIR');        // '1'=หน้า | '-1'=หลัง
      const yaw  = b.getFieldValue('YAW');        // ค่าจาก dropdown '0','90',...
      const smax = g.valueToCode(b,'SMAX',   g.ORDER_NONE)||'80';
      const smin = g.valueToCode(b,'SMIN',   g.ORDER_NONE)||'30';
      const thr  = g.valueToCode(b,'THR',    g.ORDER_NONE)||'3';
      const tout = g.valueToCode(b,'TIMEOUT',g.ORDER_NONE)||'2000';
      return `razorTurnDir(${dir},${yaw},${smax},${smin},${thr},${tout});\n`;
    };
    gen.forBlock['razors3_turn_val'] = (b,g) => {
      const dir  = b.getFieldValue('DIR');
      const yaw  = g.valueToCode(b,'YAW',    g.ORDER_NONE)||'90';
      const smax = g.valueToCode(b,'SMAX',   g.ORDER_NONE)||'80';
      const smin = g.valueToCode(b,'SMIN',   g.ORDER_NONE)||'30';
      const thr  = g.valueToCode(b,'THR',    g.ORDER_NONE)||'3';
      const tout = g.valueToCode(b,'TIMEOUT',g.ORDER_NONE)||'2000';
      return `razorTurnVal(${dir},${yaw},${smax},${smin},${thr},${tout});\n`;
    };

    // Timing
    gen.forBlock['robot_delay'] = (b,g) =>
      `delay(${g.valueToCode(b,'MS',g.ORDER_NONE)||'500'});\n`;

    // Sensors
    gen.forBlock['robot_analog_read'] = (b,g) =>
      [`analogRead(${b.getFieldValue('PIN')||'A0'})`, g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_tof_back']    = (_b,g) => ['tofBack()',     g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_tof_right']   = (_b,g) => ['tofRight()',    g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_tr'] = (b,g) => {
      const s = g.valueToCode(b,'SPEED',g.ORDER_NONE)||'50';
      return `tr(${s});\n`;
    };
    gen.forBlock['robot_color_read']  = (_b,g) => ['colorRead()',   g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_color_is']    = (b,g)  => [`(colorRead()=="${b.getFieldValue('COLOR')}")`, g.ORDER_EQUALITY];
    gen.forBlock['robot_beep']        = (b)    => `beep(${b.getFieldValue('FREQ')}, ${b.getFieldValue('DUR')});\n`;
    gen.forBlock['robot_enc_left']    = (_b,g) => ['encoderLeft()',  g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_enc_right']   = (_b,g) => ['encoderRight()', g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_millis']      = (_b,g) => ['millis()',       g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_abs']         = (b,g)  => {
      const v = g.valueToCode(b,'NUM',g.ORDER_FUNCTION_CALL)||'0';
      return [`abs(${v})`, g.ORDER_FUNCTION_CALL];
    };
    gen.forBlock['robot_constrain']   = (b,g)  => {
      const v  = g.valueToCode(b,'VAL',g.ORDER_NONE)||'0';
      const lo = g.valueToCode(b,'LOW',g.ORDER_NONE)||'0';
      const hi = g.valueToCode(b,'HIGH',g.ORDER_NONE)||'100';
      return [`constrain(${v},${lo},${hi})`, g.ORDER_FUNCTION_CALL];
    };
    gen.forBlock['robot_map_val']     = (b,g)  => {
      const v = g.valueToCode(b,'VAL',g.ORDER_NONE)||'0';
      return [`map(${v},${b.getFieldValue('A')},${b.getFieldValue('B')},${b.getFieldValue('C')},${b.getFieldValue('D')})`, g.ORDER_FUNCTION_CALL];
    };
    gen.forBlock['robot_wait_color']  = (b) => `while(colorRead()!="${b.getFieldValue('COLOR')}"){delay(10);}\n`;
    // ── Control/Logic extra generators ────────────────────────
    gen.forBlock['rz_forever'] = (b,g) => {
      const body = g.statementToCode(b,'BODY');
      return `while (true) {\n${body}}\n`;
    };
    gen.forBlock['rz_wait_until'] = (b,g) => {
      const cond = g.valueToCode(b,'COND',g.ORDER_NONE)||'false';
      return `while (!(${cond})) { delay(10); }\n`;
    };
    gen.forBlock['rz_while_on_line'] = (b,g) => {
      const pin  = b.getFieldValue('PIN');
      const body = g.statementToCode(b,'BODY');
      return `while (analogRead(${pin}) < 300) {\n${body}}\n`;
    };
    gen.forBlock['rz_while_off_line'] = (b,g) => {
      const pin  = b.getFieldValue('PIN');
      const body = g.statementToCode(b,'BODY');
      return `while (analogRead(${pin}) >= 300) {\n${body}}\n`;
    };
    gen.forBlock['rz_wait_tof_lt'] = (b) => {
      const dir = b.getFieldValue('DIR');
      const cm  = b.getFieldValue('CM');
      return `while (${dir} >= ${cm}) { delay(10); }\n`;
    };
    gen.forBlock['rz_wait_tof_gt'] = (b) => {
      const dir = b.getFieldValue('DIR');
      const cm  = b.getFieldValue('CM');
      return `while (${dir} <= ${cm}) { delay(10); }\n`;
    };
    gen.forBlock['rz_on_line']  = (b,g) =>
      [`(analogRead(${b.getFieldValue('PIN')}) < 300)`,  g.ORDER_RELATIONAL];
    gen.forBlock['rz_off_line'] = (b,g) =>
      [`(analogRead(${b.getFieldValue('PIN')}) >= 300)`, g.ORDER_RELATIONAL];
    gen.forBlock['rz_tof_lt']   = (b,g) =>
      [`(${b.getFieldValue('DIR')} < ${b.getFieldValue('CM')})`,  g.ORDER_RELATIONAL];
    gen.forBlock['rz_tof_gt']   = (b,g) =>
      [`(${b.getFieldValue('DIR')} > ${b.getFieldValue('CM')})`,  g.ORDER_RELATIONAL];

    // setup / loop containers
    gen.forBlock['rz_setup'] = (b, g) => {
      const body = g.statementToCode(b, 'BODY');
      return `void setup() {\n${body}}\n`;
    };
    gen.forBlock['rz_loop'] = (b, g) => {
      const body = g.statementToCode(b, 'BODY');
      return `void loop() {\n${body}}\n`;
    };
    gen.forBlock['robot_kick_f'] = () => 'kickF();\n';
    gen.forBlock['robot_kick_b'] = () => 'kickB();\n';
    gen.forBlock['robot_tof_front']   = () => ['tofFront()',   gen.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_tof_left']    = (_b,g) => ['tofLeft()',    g.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_gyro_read']   = () => ['gyroRead()',   gen.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_gyro_zero']   = () => 'gyroZero();\n';
    gen.forBlock['robot_dist_cm']     = () => ['distCm()',     gen.ORDER_FUNCTION_CALL];
    gen.forBlock['robot_encoder_reset'] = () => 'encoderReset();\n';

    // Serial
    gen.forBlock['robot_println'] = (b,g) =>
      `Serial.println(${g.valueToCode(b,'VAL',g.ORDER_NONE)||'0'});\n`;
    gen.forBlock['robot_print'] = (b,g) =>
      `Serial.print(${g.valueToCode(b,'VAL',g.ORDER_NONE)||'0'});\n`;

    // ── Standard Blockly blocks → Arduino C++ ──────────────

    // Literals
    gen.forBlock['math_number'] = (b) =>
      [String(b.getFieldValue('NUM')||'0'), gen.ORDER_ATOMIC];
    gen.forBlock['text'] = (b) =>
      [`"${b.getFieldValue('TEXT')||''}"`, gen.ORDER_ATOMIC];
    gen.forBlock['logic_boolean'] = (b) =>
      [b.getFieldValue('BOOL')==='TRUE' ? 'true' : 'false', gen.ORDER_ATOMIC];

    // Math
    gen.forBlock['math_arithmetic'] = (b,g) => {
      const opKey = b.getFieldValue('OP');
      // POWER ใช้ pow() ไม่ใช่ operator
      if (opKey === 'POWER') {
        const a  = g.valueToCode(b,'A',g.ORDER_FUNCTION_CALL)||'0';
        const aa = g.valueToCode(b,'B',g.ORDER_FUNCTION_CALL)||'0';
        return [`pow(${a}, ${aa})`, g.ORDER_FUNCTION_CALL];
      }
      const OPS = {ADD:'+', MINUS:'-', MULTIPLY:'*', DIVIDE:'/'};
      const op  = OPS[opKey] || '+';
      const ord = (op==='+'||op==='-') ? g.ORDER_ADDITIVE : g.ORDER_MULTIPLICATIVE;
      const a   = g.valueToCode(b,'A',ord)||'0';
      const aa  = g.valueToCode(b,'B',ord)||'0';
      return [`${a} ${op} ${aa}`, ord];
    };
    gen.forBlock['math_single'] = (b,g) => {
      const FN = {ABS:'abs',ROOT:'sqrt',LN:'log',LOG10:'log10',
                  EXP:'exp',POW10:'pow',ROUND:'round',
                  ROUNDUP:'ceil',ROUNDDOWN:'floor',SIN:'sin',COS:'cos',TAN:'tan'};
      const fn  = FN[b.getFieldValue('OP')]||'abs';
      const arg = g.valueToCode(b,'NUM',g.ORDER_FUNCTION_CALL)||'0';
      return [`${fn}(${arg})`, g.ORDER_FUNCTION_CALL];
    };
    gen.forBlock['math_constrain'] = (b,g) => {
      const v  = g.valueToCode(b,'VALUE',g.ORDER_NONE)||'0';
      const lo = g.valueToCode(b,'LOW',  g.ORDER_NONE)||'0';
      const hi = g.valueToCode(b,'HIGH', g.ORDER_NONE)||'100';
      return [`constrain(${v}, ${lo}, ${hi})`, g.ORDER_FUNCTION_CALL];
    };
    gen.forBlock['math_random_int'] = (b,g) => {
      const lo = g.valueToCode(b,'FROM',g.ORDER_NONE)||'0';
      const hi = g.valueToCode(b,'TO',  g.ORDER_NONE)||'100';
      return [`random(${lo}, ${hi}+1)`, g.ORDER_FUNCTION_CALL];
    };
    gen.forBlock['math_modulo'] = (b,g) => {
      const a = g.valueToCode(b,'DIVIDEND',g.ORDER_MULTIPLICATIVE)||'0';
      const m = g.valueToCode(b,'DIVISOR', g.ORDER_MULTIPLICATIVE)||'1';
      return [`${a} % ${m}`, g.ORDER_MULTIPLICATIVE];
    };

    // Logic
    gen.forBlock['logic_compare'] = (b,g) => {
      const OPS = {EQ:'==',NEQ:'!=',LT:'<',LTE:'<=',GT:'>',GTE:'>='};
      const op  = OPS[b.getFieldValue('OP')]||'==';
      const a   = g.valueToCode(b,'A',g.ORDER_RELATIONAL)||'0';
      const bb  = g.valueToCode(b,'B',g.ORDER_RELATIONAL)||'0';
      return [`${a} ${op} ${bb}`, g.ORDER_RELATIONAL];
    };
    gen.forBlock['logic_operation'] = (b,g) => {
      const op  = b.getFieldValue('OP')==='AND' ? '&&' : '||';
      const ord = op==='&&' ? g.ORDER_LOGICAL_AND : g.ORDER_LOGICAL_OR;
      const a   = g.valueToCode(b,'A',ord)||'false';
      const bb  = g.valueToCode(b,'B',ord)||'false';
      return [`${a} ${op} ${bb}`, ord];
    };
    gen.forBlock['logic_negate'] = (b,g) => {
      const v = g.valueToCode(b,'BOOL',g.ORDER_UNARY)||'false';
      return [`!${v}`, g.ORDER_UNARY];
    };

    // Control
    gen.forBlock['controls_if'] = (b,g) => {
      let code = '';
      for (let i = 0; i <= (b.elseifCount_||0); i++) {
        const cond = g.valueToCode(b,'IF'+i, g.ORDER_NONE)||'false';
        const body = g.statementToCode(b,'DO'+i);
        code += (i===0 ? 'if' : ' else if') + ` (${cond}) {\n${body}}`;
      }
      if (b.elseCount_) {
        const els = g.statementToCode(b,'ELSE');
        code += ` else {\n${els}}`;
      }
      return code + '\n';
    };
    gen.forBlock['controls_whileUntil'] = (b,g) => {
      const until = b.getFieldValue('MODE')==='UNTIL';
      let cond = g.valueToCode(b,'BOOL',g.ORDER_NONE)||'false';
      if (until) cond = `!(${cond})`;
      const body = g.statementToCode(b,'DO');
      return `while (${cond}) {\n${body}}\n`;
    };
    gen.forBlock['controls_for'] = (b,g) => {
      const v    = _varName(b)||'i';   // UUID → ชื่อ
      const fr   = g.valueToCode(b,'FROM',g.ORDER_ASSIGNMENT)||'0';
      const to   = g.valueToCode(b,'TO',  g.ORDER_ASSIGNMENT)||'0';
      const by   = g.valueToCode(b,'BY',  g.ORDER_ASSIGNMENT)||'1';
      const body = g.statementToCode(b,'DO');
      const inc  = by === '1' ? `${v}++` : `${v} += ${by}`;
      return `for (int ${v} = ${fr}; ${v} <= ${to}; ${inc}) {\n${body}}\n`;
    };
    gen.forBlock['controls_repeat_ext'] = (b,g) => {
      const times = g.valueToCode(b,'TIMES',g.ORDER_ASSIGNMENT)||'0';
      const body  = g.statementToCode(b,'DO');
      return `for (int _i = 0; _i < ${times}; _i++) {\n${body}}\n`;
    };
    gen.forBlock['controls_flow_statements'] = (b) =>
      b.getFieldValue('FLOW')==='BREAK' ? 'break;\n' : 'continue;\n';

    // Variables  (getFieldValue('VAR') คืน UUID ใน Blockly 10 → ต้องแปลงชื่อ)
    gen.forBlock['variables_get'] = (b) =>
      [_varName(b)||'x', gen.ORDER_ATOMIC];
    gen.forBlock['variables_set'] = (b,g) => {
      const name  = _varName(b)||'x';
      const value = g.valueToCode(b,'VALUE',g.ORDER_ASSIGNMENT)||'0';
      return `${name} = ${value};\n`;
    };
    gen.forBlock['math_change'] = (b,g) => {
      const name  = _varName(b)||'x';
      const delta = g.valueToCode(b,'DELTA',g.ORDER_ASSIGNMENT)||'1';
      return `${name} += ${delta};\n`;
    };

    // Procedures (functions)
    gen.forBlock['procedures_defnoreturn'] = (b,g) => {
      const name   = _toIdent(b.getFieldValue('NAME'));
      const params = (b.arguments_ || []).map(_toIdent);
      const paramStr = params.map(p => `int ${p}`).join(', ');
      const body   = g.statementToCode(b,'STACK');
      g.definitions_[name] = `void ${name}(${paramStr}) {\n${body}}\n`;
      return '';
    };
    gen.forBlock['procedures_callnoreturn'] = (b,g) => {
      const name   = _toIdent(b.getFieldValue('NAME'));
      const args   = (b.arguments_ || []).map((_,i) =>
        g.valueToCode(b,'ARG'+i,g.ORDER_NONE)||'0'
      ).join(', ');
      return `${name}(${args});\n`;
    };
    gen.forBlock['procedures_defreturn'] = (b,g) => {
      const name   = _toIdent(b.getFieldValue('NAME'));
      const params = (b.arguments_ || []).map(_toIdent);
      const paramStr = params.map(p => `int ${p}`).join(', ');
      const body   = g.statementToCode(b,'STACK');
      const ret    = g.valueToCode(b,'RETURN',g.ORDER_NONE)||'0';
      g.definitions_[name] = `int ${name}(${paramStr}) {\n${body}  return ${ret};\n}\n`;
      return '';
    };
    gen.forBlock['procedures_callreturn'] = (b,g) => {
      const name = _toIdent(b.getFieldValue('NAME'));
      const args = (b.arguments_ || []).map((_,i) =>
        g.valueToCode(b,'ARG'+i,g.ORDER_NONE)||'0'
      ).join(', ');
      return [`${name}(${args})`, gen.ORDER_FUNCTION_CALL];
    };
    gen.forBlock['procedures_ifreturn'] = (b,g) => {
      const cond = g.valueToCode(b,'CONDITION',g.ORDER_NONE)||'false';
      const val  = b.hasReturnValue_
        ? ` ${g.valueToCode(b,'VALUE',g.ORDER_NONE)||'0'}` : '';
      return `if (${cond}) return${val};\n`;
    };

    // ── Override finish() ────────────────────────────────────────────────
    // Blockly 10 base finish() resets definitions_ to {} without including them
    // in the output — so user-defined functions get silently dropped.
    // We collect them first, then let the base reset happen.
    gen.finish = function(code) {
      const defs = Object.values(this.definitions_ || {}).join('\n');
      this.definitions_    = Object.create(null);
      this.functionNames_  = Object.create(null);
      return defs ? defs + '\n\n' + code : code;
    };

    return gen;
  }

  // ══════════════════════════════════════════════════════════
  //  DARK THEME
  // ══════════════════════════════════════════════════════════
  function _buildTheme() {
    try {
      return Blockly.Theme.defineTheme('razorDark', {
        base: Blockly.Themes.Classic,
        componentStyles: {
          workspaceBackgroundColour: '#161616',   /* IBM Gray 100 */
          toolboxBackgroundColour:   '#1c1c1c',
          toolboxForegroundColour:   '#a8a8a8',
          flyoutBackgroundColour:    '#262626',   /* IBM Gray 90 */
          flyoutForegroundColour:    '#f4f4f4',
          flyoutOpacity:             1,
          scrollbarColour:           '#393939',
          scrollbarOpacity:          0.6,
          insertionMarkerColour:     '#0f62fe',   /* IBM Blue 60 */
          insertionMarkerOpacity:    0.6,
          cursorColour:              '#0f62fe',
        },
        blockStyles: {
          logic_blocks:    { colourPrimary:'#4589ff', colourSecondary:'#0f62fe', colourTertiary:'#002d9c' },
          loop_blocks:     { colourPrimary:'#24a148', colourSecondary:'#198038', colourTertiary:'#0e6027' },
          math_blocks:     { colourPrimary:'#0043ce', colourSecondary:'#0f62fe', colourTertiary:'#001d6c' },
          text_blocks:     { colourPrimary:'#007d79', colourSecondary:'#005d5d', colourTertiary:'#004144' },
          variable_blocks: { colourPrimary:'#a56eff', colourSecondary:'#8a3ffc', colourTertiary:'#6929c4' },
          procedure_blocks:{ colourPrimary:'#6f6f6f', colourSecondary:'#525252', colourTertiary:'#393939' },
        },
        categoryStyles: {
          logic_category:    { colour:'#4589ff' },
          loop_category:     { colour:'#24a148' },
          math_category:     { colour:'#0f62fe' },
          variable_category: { colour:'#a56eff' },
          procedure_category:{ colour:'#6f6f6f' },
        },
      });
    } catch (e) {
      return Blockly.Themes.Classic;
    }
  }

  // ══════════════════════════════════════════════════════════
  //  LAZY INIT — เรียกครั้งแรกตอนเปิด
  // ══════════════════════════════════════════════════════════
  // ── Starter workspace (setup + loop blocks) ──────────────────
  const STARTER_JSON = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'rz_setup',
          id:   'block_setup',
          x: 30, y: 30
        },
        {
          type: 'rz_loop',
          id:   'block_loop',
          x: 30, y: 160,
          inputs: {
            BODY: {
              block: {
                type: 'robot_fd',
                id:   'starter_fd',
                inputs: {
                  SPEED: { shadow: { type:'math_number', fields:{ NUM:70 } } }
                },
                next: {
                  block: {
                    type: 'robot_delay',
                    id:   'starter_delay',
                    inputs: {
                      MS: { shadow: { type:'math_number', fields:{ NUM:1000 } } }
                    },
                    next: {
                      block: { type:'robot_ao', id:'starter_ao' }
                    }
                  }
                }
              }
            }
          }
        }
      ]
    }
  };

  function _lazyInit() {
    if (_ready) return;
    if (typeof Blockly === 'undefined') {
      alert('Blockly ยังโหลดไม่เสร็จ — กรุณาเปิดผ่าน HTTP server ไม่ใช่ file://');
      return;
    }
    _ready = true;

    // ลงทะเบียน block shapes
    Blockly.defineBlocksWithJsonArray(BLOCK_DEFS);

    // ── Setup / Loop container blocks ─────────────────────────
    // NOTE: ไม่มี previousStatement/nextStatement/setOutput
    // → เป็น "hat block" (top-level เท่านั้น) Blockly จะ generate ได้ถูกต้อง
    Blockly.Blocks['rz_setup'] = {
      init() {
        this.appendDummyInput()
          .appendField('⚡  void setup()');
        this.appendStatementInput('BODY')
          .setCheck(null);
        this.setColour('#0f62fe');
        this.setDeletable(false);
        this.setMovable(true);
        this.setTooltip('รันครั้งเดียวตอนเริ่มโปรแกรม');
        // Hat block — ไม่มี connection บนหรือล่าง = standalone top-level
      }
    };
    Blockly.Blocks['rz_loop'] = {
      init() {
        this.appendDummyInput()
          .appendField('🔄  void loop()');
        this.appendStatementInput('BODY')
          .setCheck(null);
        this.setColour('#0f62fe');
        this.setDeletable(false);
        this.setMovable(true);
        this.setTooltip('รันซ้ำตลอด');
        // Hat block — standalone top-level
      }
    };

    // สร้าง generator
    _gen = _buildGenerator();

    // Inject workspace
    _workspace = Blockly.inject('blocklyDiv', {
      toolbox:    TOOLBOX,
      theme:      _buildTheme(),
      scrollbars: true,
      trashcan:   true,
      zoom: { controls:true, wheel:true, startScale:1.0, maxScale:2, minScale:0.5 },
      grid: { spacing:24, length:4, colour:'#1a2744', snap:true },
    });

    // ── Override Blockly variable dialog → แสดง name + type selector ──
    try { Blockly.dialog.setPrompt(_showVarDialog); } catch(e) {}

    // ── Auto-save: ฟังทุก event ที่เปลี่ยน workspace state ─────
    _workspace.addChangeListener((e) => {
      if (e.isUiEvent) return;  // ข้าม scroll, zoom, click ธรรมดา
      // ลบ type เมื่อตัวแปรถูกลบ
      if (e.type === 'var_delete' && e.varName) _varTypes.delete(e.varName);
      _schedSave();
    });

    // ── Restore: โหลด blocks จาก localStorage หรือ starter ────────
    const hasStored = _loadFromStorage();
    if (!hasStored) {
      // โหลด starter workspace (setup + loop พร้อม example)
      try {
        Blockly.serialization.workspaces.load(STARTER_JSON, _workspace);
        _lockSetupLoop();
      } catch(e) {
        console.warn('[BlockEditor] starter load error:', e);
        // fallback: สร้าง blocks โดยตรง
        _injectSetupLoopBlocks();
      }
    } else {
      // มี stored แล้ว → ตรวจล็อคอีกรอบ (เผื่อ Blockly reset flag)
      _lockSetupLoop();
    }

    // เติม default ให้บล็อก MOVE เก่าที่โหลดมาแบบช่อง startSpeed/rampUp/rampDown ว่าง
    _patchMoveDefaults();
  }

  // ── Fallback: inject setup+loop โดยตรง ──────────────────────
  function _injectSetupLoopBlocks() {
    if (!_workspace) return;
    try {
      // ใช้ JSON minimal แทน newBlock API
      const fallback = {
        blocks: {
          languageVersion: 0,
          blocks: [
            { type:'rz_setup', id:'block_setup', x:30,  y:30 },
            { type:'rz_loop',  id:'block_loop',  x:30, y:160 }
          ]
        }
      };
      Blockly.serialization.workspaces.load(fallback, _workspace);
      _lockSetupLoop();
    } catch(e) {
      console.warn('[BlockEditor] _injectSetupLoopBlocks failed:', e);
    }
  }

  // ── Migration: เติม shadow default ให้บล็อก MOVE เก่า ───────
  //  บล็อก MOVE รุ่นเก่า (ก่อนเพิ่ม startSpeed/rampUp/rampDown) ที่เซฟไว้
  //  จะโหลดมาโดยช่อง STARTSPD/RAMPUP/RAMPDOWN ว่าง → เติม default ให้
  //  (เฉพาะช่องที่ยังว่าง — ไม่ทับค่าที่ผู้ใช้ใส่ไว้)
  function _patchMoveDefaults() {
    if (!_workspace) return;
    const DEFS = { STARTSPD: 30, RAMPUP: 0, RAMPDOWN: 0 };
    try {
      _workspace.getAllBlocks(false).forEach(b => {
        if (b.type !== 'razors3_move_dir' && b.type !== 'razors3_move_val') return;
        for (const [name, val] of Object.entries(DEFS)) {
          const inp = b.getInput(name);
          if (!inp || !inp.connection || inp.connection.targetBlock()) continue;  // มีค่าแล้ว → ข้าม
          const sh = _workspace.newBlock('math_number');
          sh.setShadow(true);
          sh.setFieldValue(String(val), 'NUM');
          if (sh.initSvg) sh.initSvg();
          if (sh.render)  sh.render();
          inp.connection.connect(sh.outputConnection);
        }
      });
    } catch (e) { console.warn('[BlockEditor] _patchMoveDefaults failed:', e); }
  }

  // ══════════════════════════════════════════════════════════
  //  PUBLIC API
  // ══════════════════════════════════════════════════════════

  /** เรียกหลัง CodeMirror พร้อม */
  function init(cmEditor) {
    _editor = cmEditor;
  }

  /** เปิด block editor — ซ่อน code editor */
  function open() {
    document.getElementById('pane-editor-inner').style.display = 'none';
    document.getElementById('block-editor-wrap').style.display = 'flex';
    window._editorMode = 'blocks';  // sync state

    _lazyInit();
    if (_workspace) setTimeout(() => Blockly.svgResize(_workspace), 80);
  }

  /** ปิด block editor — กลับ code editor */
  function close() {
    document.getElementById('pane-editor-inner').style.display = 'flex';
    document.getElementById('block-editor-wrap').style.display = 'none';
    window._editorMode = 'code';  // sync state
  }

  /** แปลง blocks → C++ และใส่ใน CodeMirror */
  function generateCode() {
    if (!_workspace || !_gen) { close(); return; }

    // เตรียม definitions_ สำหรับ procedure blocks
    _gen.definitions_ = Object.create(null);

    let bodyCode = '';
    try {
      bodyCode = _gen.workspaceToCode(_workspace);
    } catch (e) {
      console.error('[BlockEditor] generateCode error:', e);
      bodyCode = `// Error: ${e.message}\n`;
    }

    // Variable declarations (ใช้ type จาก _varTypes)
    const vars = _workspace.getAllVariables();
    const varDecl = vars.length
      ? vars.map(v => {
          const safeName = _toIdent(v.name);
          const type     = _varTypes.get(v.name) || 'int';
          const init     = _VAR_INIT[type] ?? '0';
          return `${type} ${safeName} = ${init};`;
        }).join('\n') + '\n'
      : '';

    // Function definitions (จาก procedures blocks)
    const funcDefs = Object.values(_gen.definitions_ || {}).join('\n');

    // setup/loop blocks generate code เองแล้ว → ไม่ต้อง wrap อีก
    const out = [
      '// ── Generated by Block Editor ──',
      varDecl,
      funcDefs,
      bodyCode,
    ].filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n');

    if (_editor) _editor.setValue(out.trim() + '\n');

    // กลับ code view
    close();
    if (typeof actSwitch === 'function') actSwitch('code');
  }

  /** สร้างเวิร์กสเปซใหม่ — ล้างทั้งหมด แล้วโหลด setup+loop เปล่า พร้อมเริ่มใหม่ */
  function newWorkspace() {
    if (!_workspace) return;
    if (!confirm('สร้างเวิร์กสเปซใหม่?\nblock ปัจจุบันทั้งหมดจะถูกล้าง')) return;
    _workspace.clear();
    _varTypes.clear();
    clearTimeout(_saveTimer);
    _saveTimer = null;
    localStorage.removeItem(STORAGE_KEY);
    _injectSetupLoopBlocks();   // setup + loop เปล่า (ไม่มี example) พร้อมเขียนใหม่
    _saveToStorage();           // บันทึกสถานะใหม่ทันที
  }

  /** ล้าง block ทั้งหมด — แต่คง setup + loop ไว้เสมอ */
  function clear() {
    if (_workspace && confirm('ล้าง block ทั้งหมด?\n(setup / loop จะยังอยู่)')) {
      _workspace.clear();
      _varTypes.clear();
      clearTimeout(_saveTimer);          // ยกเลิก pending auto-save ที่ BLOCK_DELETE trigger ไว้
      _saveTimer = null;
      localStorage.removeItem(STORAGE_KEY);
      _injectSetupLoopBlocks();          // คง setup + loop ไว้ (ไม่ให้หาย)
      _saveToStorage();
    }
  }

  /** resize เมื่อ window เปลี่ยน */
  function resize() {
    if (_workspace && document.getElementById('block-editor-wrap')?.style.display === 'flex') {
      Blockly.svgResize(_workspace);
    }
  }

  /** คืน C++ string จาก workspace (ใช้โดย compileAndRun) */
  function getCode() {
    if (!_workspace || !_gen) return null;
    _gen.definitions_ = Object.create(null);
    let generated = '';
    try {
      generated = _gen.workspaceToCode(_workspace);
      console.log('[BlockEditor] generated code:\n' + generated);
    } catch(e) {
      console.error('[BlockEditor] getCode error:', e);
      return null;
    }
    const vars = _workspace.getAllVariables();
    const varDecl = vars.length
      ? vars.map(v => {
          const safeName = _toIdent(v.name);
          const type     = _varTypes.get(v.name) || 'int';
          const init     = _VAR_INIT[type] ?? '0';
          return `${type} ${safeName} = ${init};`;
        }).join('\n') + '\n\n'
      : '';
    const funcDefs = Object.values(_gen.definitions_ || {}).join('\n');

    // rz_setup + rz_loop generate void setup()/loop() เองแล้ว
    // ถ้า generated ไม่มี → blocks ไม่สมบูรณ์ → ใส่ shell ว่างให้
    const hasSetup = generated.includes('void setup()');
    const hasLoop  = generated.includes('void loop()');

    let out;
    if (hasSetup || hasLoop) {
      // ปกติ: ใช้ generated ตรงๆ (funcDefs ถูกรวมไว้ใน generated แล้วโดย finish())
      out = [varDecl, funcDefs, generated].filter(Boolean).join('\n');
    } else if (generated.trim()) {
      // มีโค้ดแต่ไม่มี setup/loop
      // generated อาจมีแค่ function definitions (จาก finish() prepend) → ต่อท้าย shell
      // ไม่ wrap ด้วย loop เพราะ function defs ในรูป void f(){} ไม่สามารถอยู่ใน loop ได้
      out = [varDecl, funcDefs, generated,
        'void setup() {}\n',
        'void loop() {}\n'
      ].filter(Boolean).join('\n');
    } else {
      // ว่างเปล่า — ให้ shell เปล่า (ไม่ error)
      out = (varDecl || '') + 'void setup() {}\nvoid loop() {}\n';
    }
    return out.replace(/\n{3,}/g,'\n\n').trim() + '\n';
  }

  /** true ถ้า block editor เป็น mode ที่ active อยู่ */
  function isActive() {
    // ตรวจ state variable ก่อน (เชื่อถือได้กว่า DOM)
    if (typeof window._editorMode !== 'undefined') {
      return window._editorMode === 'blocks';
    }
    // fallback: ตรวจ DOM
    return document.getElementById('block-editor-wrap')?.style.display === 'flex';
  }

  // ── เมนูบล็อกต่อหุ่น (per-robot toolbox) ────────────────────
  //   robot.toolbox = array ของ category _key ที่หุ่นนั้นมี (ไม่ระบุ = ทุกหมวด)
  //   หมวดมาตรฐาน (Control/Logic/Math/Variables/Functions) ไม่มี _key → แสดงเสมอ
  function _toolboxFor(robot) {
    const keys = robot && Array.isArray(robot.toolbox) ? new Set(robot.toolbox) : null;
    const contents = TOOLBOX.contents.filter(c => {
      if (c.kind !== 'category') return true;   // sep / อื่นๆ คงไว้
      if (!c._key) return true;                 // หมวดมาตรฐาน แสดงเสมอ
      return !keys || keys.has(c._key);         // หมวดเฉพาะหุ่น: แสดงถ้าอยู่ในรายการ
    });
    return { kind:'categoryToolbox', contents };
  }

  /** สลับเมนูบล็อกให้ตรงกับหุ่นที่เลือก (เรียกตอนเปลี่ยนหุ่น) */
  function rebuildToolbox(robot) {
    if (!_workspace) return;
    try { _workspace.updateToolbox(_toolboxFor(robot)); }
    catch (e) { console.warn('[BlockEditor] updateToolbox failed:', e); }
  }

  return { init, open, close, generateCode, getCode, isActive, newWorkspace, clear, resize, save: _saveToStorage, rebuildToolbox };
})();
