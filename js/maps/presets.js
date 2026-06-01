/* ============================================================
 *  maps/presets.js — ไม่มีสนาม preset แล้ว
 *  ใช้สนามภาพจากโฟลเดอร์ maps/ แทน (ดู maplist.js)
 * ============================================================ */

const PRESET_WORLDS = {};

function loadPresetWorlds() {
  // ไม่มี preset — เว้นว่างไว้เพื่อไม่ให้ app.js error
  for (const [key, world] of Object.entries(PRESET_WORLDS)) {
    CUSTOM_TRACKS[key] = world;
  }
}
