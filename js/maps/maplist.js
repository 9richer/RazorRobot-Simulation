/* ============================================================
 *  maps/maplist.js — สนามภาพจากโฟลเดอร์ maps/
 *
 *  เพิ่มสนามใหม่โดยใส่รายการใน FOLDER_MAPS แล้ว
 *  วางไฟล์ภาพไว้ที่  maps/<filename>
 * ============================================================ */

/** รายการสนามภาพจากโฟลเดอร์ maps/ */
const FOLDER_MAPS = [
  {
    key:      'mapimg_qbd',
    name:     'QBD Challenge',
    path:     'maps/qbd_field.jpg',
    realW:    120,          // ความกว้างสนามจริง (cm)
    realH:    120,          // ความสูงสนามจริง (cm)
    // grid 4×4 (30 cm/cell) — zone 1 center = x=15cm, y=105cm (row 3, col 0)
    // → x=15/30=0.5, y=105/30=3.5
    startX:   0.5,          // ตำแหน่งเริ่มต้น X (เซลล์) — กึ่งกลางโซน 1 แนวนอน
    startY:   3.5,          // ตำแหน่งเริ่มต้น Y (เซลล์) — กึ่งกลางโซน 1 แนวตั้ง
    startDir: -Math.PI / 2, // 0° ในระบบ user = หน้าขึ้น (เหนือ) = -π/2 radians
    rule:     'qbd_campaign',
    qbdCampaign: {
      name: 'QBD Campaign',
      cubeCm: 2,
      frontAmmo: 4,
      backAmmo: 4,
      dropZones: [
        { id:'z1', label:'1', x:0, y:3.50, w:1, h:0.50 },
        { id:'z2', label:'2', x:1, y:3.50, w:1, h:0.50 },
        { id:'z3', label:'3', x:2, y:3.50, w:1, h:0.50 },
        { id:'z4', label:'4', x:3, y:3.50, w:1, h:0.50 },
        { id:'z8', label:'8', x:0, y:0.00, w:1, h:0.50 },
        { id:'z7', label:'7', x:1, y:0.00, w:1, h:0.50 },
        { id:'z6', label:'6', x:2, y:0.00, w:1, h:0.50 },
        { id:'z5', label:'5', x:3, y:0.00, w:1, h:0.50 },
      ],
      // ลูกบาศก์ 2x2 cm วางเป็น hazard บนเส้นดำตามภาพสนาม QBD
      hazardCubes: [
        { id:'h1', x:1.00, y:0.82 },
        { id:'h2', x:2.00, y:0.82 },
        { id:'h3', x:3.00, y:0.82 },
        { id:'h4', x:0.55, y:2.00 },
        { id:'h5', x:2.55, y:2.00 },
        { id:'h6', x:1.00, y:3.12 },
        { id:'h7', x:2.00, y:2.72 },
        { id:'h8', x:3.00, y:3.12 },
      ],
    },
  },
];

/** ค้นหาด้วย key เร็ว (ใช้ภายใน app.js) */
const FOLDER_MAP_ENTRIES = {};

function loadFolderMaps() {
  for (const m of FOLDER_MAPS) {
    FOLDER_MAP_ENTRIES[m.key] = m;
  }
}

// auto-init เพื่อให้ FOLDER_MAP_ENTRIES พร้อมใช้ทันที (ไม่ต้องเรียก loadFolderMaps() แยก)
loadFolderMaps();
