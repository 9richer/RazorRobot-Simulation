/* ============================================================
 *  RuleRegistry.js — ศูนย์กลางลงทะเบียน "กติกาสนาม" (mission rules)
 *
 *  ออกแบบขนานกับ SensorRegistry:
 *    - เพิ่มกติกาใหม่ = เขียน module + เรียก RuleRegistry.register()
 *    - ไม่ต้องแก้ app.js / sim.js อีกต่อไป
 *
 *  RuleRegistry ทำ 2 หน้าที่ในตัวเดียว:
 *    1) ทะเบียน  — register / get / list กติกาทั้งหมด
 *    2) facade   — จำว่ากติกาไหน "กำลังใช้งาน" แล้ว proxy การเรียกไปให้
 *                  (sim.js / app.js เรียกผ่าน RuleRegistry.tick(...) ฯลฯ
 *                   โดยไม่ต้องรู้ว่าเป็นกติกาอะไร)
 *
 *  แต่ละ rule module ต้องมี interface เดียวกับ QBDCampaign:
 *    apply(sim, cfg)            ← เริ่มใช้กติกา (ติดตั้ง object ลงสนาม)
 *    clear()                    ← ถอดกติกาออกจากสนาม
 *    reset()                    ← รีเซ็ตสถานะ (กดปุ่ม Reset/Run ใหม่)
 *    tick(sim, dtSec)           ← เรียกทุก physics step
 *    drawOverlay(ctx, cell, sim)← วาด overlay บน canvas
 *  ออปชัน (มีหรือไม่มีก็ได้):
 *    onCubeSpawn(sim, cube, dir)← เมื่อมี object ถูกยิง/วางใหม่
 *    getState()                 ← คืนสถานะ (สำหรับ HUD/exec)
 *    refreshStatus()            ← รีเฟรชแถบสถานะ
 * ============================================================ */

const RuleRegistry = (() => {
  const _rules = {};      // ruleId → module
  let   _active = null;   // module ที่กำลังใช้งาน
  let   _activeId = null; // id ของกติกาที่ใช้งาน

  // ── ทะเบียน ────────────────────────────────────────────────
  function register(ruleId, module) {
    if (!ruleId || !module) return;
    if (_rules[ruleId]) console.warn(`[RuleRegistry] overwriting '${ruleId}'`);
    _rules[ruleId] = module;
  }

  function get(ruleId)  { return _rules[ruleId] ?? null; }
  function list()       { return Object.keys(_rules); }
  function has(ruleId)  { return !!_rules[ruleId]; }

  /** คืน metadata เบา ๆ สำหรับโชว์ใน UI (เลือกกติกา) */
  function describe() {
    return Object.entries(_rules).map(([id, mod]) => ({
      id,
      name: mod.meta?.name ?? id,
      description: mod.meta?.description ?? '',
    }));
  }

  // ── facade: เปิด/ปิด/รีเซ็ตกติกาที่ใช้งาน ───────────────────

  /**
   * เปิดใช้งานกติกาตาม ruleId — ถ้า id เดิมไม่มีในทะเบียนจะถอดกติกาเก่าทิ้ง
   * @param {string} ruleId   เช่น 'qbd_campaign'
   * @param {object} sim
   * @param {object} cfg       config ของกติกา (จาก maplist)
   */
  function activate(ruleId, sim, cfg = {}) {
    // ถ้าเปลี่ยนกติกา → ถอดของเก่าก่อน
    if (_active && _activeId !== ruleId) deactivate();

    const mod = _rules[ruleId];
    if (!mod) {
      // ไม่มีกติกานี้ในทะเบียน → ทำตัวเป็น "ไม่มีกติกา"
      if (ruleId) console.warn(`[RuleRegistry] unknown rule: '${ruleId}'`);
      deactivate();
      return false;
    }

    _active   = mod;
    _activeId = ruleId;
    try { mod.apply?.(sim, cfg); } catch (e) { console.error('[RuleRegistry] apply failed', e); }
    return true;
  }

  /** ถอดกติกาที่ใช้งานออก (no-op ถ้าไม่มี) */
  function deactivate() {
    if (_active) { try { _active.clear?.(); } catch (e) {} }
    _active = null;
    _activeId = null;
  }

  function active()   { return _active; }
  function activeId() { return _activeId; }

  // ── proxy: เรียกต่อไปยังกติกาที่ใช้งาน (ปลอดภัยเมื่อไม่มีกติกา) ─
  function tick(sim, dtSec)          { _active?.tick?.(sim, dtSec); }
  function drawOverlay(ctx, c, sim)  { _active?.drawOverlay?.(ctx, c, sim); }
  function onCubeSpawn(sim, cube, d) { _active?.onCubeSpawn?.(sim, cube, d); }
  function reset()                   { _active?.reset?.(); }
  function refreshStatus()           { _active?.refreshStatus?.(); }
  function getState()                { return _active?.getState?.() ?? null; }

  return {
    register, get, list, has, describe,
    activate, deactivate, active, activeId,
    tick, drawOverlay, onCubeSpawn, reset, refreshStatus, getState,
  };
})();
