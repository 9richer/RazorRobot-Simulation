/* ============================================================
 *  map-editor-pro.js — Field Editor Pro (เขียนใหม่ทั้งตัว)
 *
 *  เฟส 1 — รากฐานที่ถูกต้อง:
 *    • Viewport  : พิกัด screen↔world แม่นยำ, DPR คมชัด, ซูม/แพน, fit-to-view
 *    • Undo/Redo : snapshot stack จริง (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z)
 *    • Tools     : select · line · wall · zone · obstacle · checkpoint · erase · start
 *    • Snap ปรับได้ (ปิด / 0.25 / 0.5 ช่อง) · กำหนดขนาดสนามได้ (cm) · เลือกสีเส้น
 *    • Pointer Events + pointer capture (ลากไม่หลุด) — เลิกใช้ event model พังๆ ของเดิม
 *
 *  ของเดิม (map-editor.js / MapEditor) ไม่ถูกแตะ — rollback ได้ทันที
 *  Pen freehand · ellipse zone · ภาพอ้างอิง · properties เชิงลึก = เฟส 2–3
 * ============================================================ */

const MapEditorPro = (() => {
  'use strict';

  const CM_PER_CELL = 30;

  // ── Field / model ──────────────────────────────────────────
  let cols = 8, rows = 4;
  let world = null;
  let editingKey = null;

  // ── DOM refs ───────────────────────────────────────────────
  let overlay, canvas, ctx, wrap;
  let _inited = false;
  let _ro = null;   // ResizeObserver

  // ── Viewport (world cell → CSS px) ─────────────────────────
  //   screen = pan + world * scale     |   world = (screen - pan) / scale
  const vp = { scale: 60, panX: 0, panY: 0, dpr: 1, cssW: 0, cssH: 0 };

  // ── Tool + drawing state ───────────────────────────────────
  let tool      = 'select';
  let snapStep  = 0.5;          // 0 = ปิด
  let showGrid  = true;
  let lineColor = '#111111';
  let lineWidth = 0.07;
  let zoneType  = 'zone';
  let zoneColor = 'rgba(100,200,100,0.35)';  // สีโซนสำหรับวาดใหม่ (เลือกได้จาก toolbar)
  let startDir  = 0;

  let curPath   = null;         // { pts:[[x,y]...], kind:'line'|'wall', color, width }
  let penning   = false;        // กำลังลากวาด Pen อยู่
  let curStroke = null;         // { pts:[[x,y]...], color, width } — เส้นมือเปล่าระหว่างวาด
  let smoothing = 0.08;         // RDP epsilon (cell) — มาก = เรียบ/จุดน้อย
  let lineSmooth = true;        // วาดเส้นโค้งเนียน (Catmull-Rom) แทนเส้นตรง
  let drag      = null;         // { mode, ... }  (zone/obstacle rubber-rect, move, resize)
  let pan       = null;         // { sx, sy, panX, panY }
  let spaceDown = false;
  let cursorW   = null;         // [wx,wy] ตำแหน่งเมาส์ (world) สำหรับ preview
  let hover     = null;
  let sel       = null;         // { type, index }
  let selHandle = null;

  // ── Phase 3: reference image (tracing aid) + layers ────────
  let refImg = null;            // { el:Image, x,y,w,h (cell), opacity, locked } — ไม่บันทึกลง map
  let layers = { line:true, wall:true, zone:true, target:true, ref:true };

  // ── Undo / Redo ────────────────────────────────────────────
  let undoStack = [], redoStack = [];

  const ZONE_COLORS = {
    zone:'rgba(100,200,100,0.35)', start:'rgba(100,180,255,0.40)',
    finish:'rgba(100,255,140,0.40)', danger:'rgba(255,100,100,0.40)',
    checkpoint:'rgba(203,166,247,0.40)', bonus:'rgba(249,226,175,0.40)',
  };

  // ════════════════════════════════════════════════════════════
  //  Open / Close / Init
  // ════════════════════════════════════════════════════════════
  function open(key = null) {
    overlay = document.getElementById('mep-overlay');
    if (!overlay) { console.warn('[MapEditorPro] no #mep-overlay'); return; }
    overlay.style.display = 'flex';
    editingKey = key;

    // init แบบ synchronous (อ่าน getBoundingClientRect บังคับ layout ให้ขนาดถูก)
    initCanvas();
    if (key && typeof CUSTOM_TRACKS !== 'undefined' && CUSTOM_TRACKS[key]) {
      loadFromSaved(CUSTOM_TRACKS[key], key);
    } else {
      resetWorld();
    }
    fitToView();
    _syncAllUI();
    refreshSavedList();
    draw();
    // refine อีกครั้งหลัง layout นิ่ง (กัน BCR ยังไม่ครบตอนเพิ่งเปิด modal)
    requestAnimationFrame(() => { resizeBacking(); fitToView(); draw(); });
  }

  function close() {
    if (overlay) overlay.style.display = 'none';
    if (_ro && wrap) { _ro.disconnect(); }
    window.removeEventListener('keydown', onKeyDown);
    drag = pan = curPath = null;
    sel = selHandle = hover = null;
  }

  function initCanvas() {
    canvas = document.getElementById('mep-canvas');
    wrap   = document.getElementById('mep-canvas-wrap');
    if (!canvas || !wrap) return;
    ctx = canvas.getContext('2d');

    if (!_inited) {
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup',   onPointerUp);
      canvas.addEventListener('pointerleave',() => { cursorW = null; hover = null; draw(); });
      canvas.addEventListener('wheel',        onWheel, { passive:false });
      canvas.addEventListener('contextmenu',  e => { e.preventDefault(); if (curPath) finishPath(); });
      canvas.addEventListener('dblclick',     () => { if (curPath) finishPath(); });
      _ro = new ResizeObserver(() => resizeBacking());
      _inited = true;
    }
    _ro.observe(wrap);
    window.addEventListener('keydown', onKeyDown);
    resizeBacking();
  }

  /** ปรับ backing store ให้ตรง CSS size × dpr (คมชัด HiDPI) */
  function resizeBacking() {
    if (!canvas || !wrap) return;
    const r = wrap.getBoundingClientRect();
    vp.dpr  = window.devicePixelRatio || 1;
    vp.cssW = Math.max(50, Math.floor(r.width));
    vp.cssH = Math.max(50, Math.floor(r.height));
    canvas.width  = Math.round(vp.cssW * vp.dpr);
    canvas.height = Math.round(vp.cssH * vp.dpr);
    canvas.style.width  = vp.cssW + 'px';
    canvas.style.height = vp.cssH + 'px';
    draw();
  }

  // ════════════════════════════════════════════════════════════
  //  Model lifecycle
  // ════════════════════════════════════════════════════════════
  function resetWorld() {
    world = new World(cols, rows);
    world.startX = 0.5; world.startY = rows / 2; world.startDir = 0;
    startDir = 0;
    undoStack = []; redoStack = [];
    sel = null; curPath = null; refImg = null;
    layers = { line:true, wall:true, zone:true, target:true, ref:true };
    const nm = document.getElementById('mep-name'); if (nm) nm.value = '';
  }

  function loadFromSaved(saved, key) {
    // deep-clone ผ่าน JSON → ไม่แตะ object ที่เก็บใน CUSTOM_TRACKS (แก้บัค shared-ref)
    const clone = JSON.parse(JSON.stringify(saved));
    world = saved._isWorld ? World.fromJSON(clone) : World.fromLegacyTrack(clone, cols, rows);
    cols = world.COLS; rows = world.ROWS;
    startDir = world.startDir ?? 0;
    editingKey = key;
    undoStack = []; redoStack = [];
    sel = null; curPath = null;
    const nm = document.getElementById('mep-name'); if (nm) nm.value = saved.name || '';
  }

  // ════════════════════════════════════════════════════════════
  //  Viewport math
  // ════════════════════════════════════════════════════════════
  function w2s(wx, wy) { return [vp.panX + wx * vp.scale, vp.panY + wy * vp.scale]; }
  function s2w(sx, sy) { return [(sx - vp.panX) / vp.scale, (sy - vp.panY) / vp.scale]; }
  function evScreen(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function evWorld(e)  { const [sx, sy] = evScreen(e); return s2w(sx, sy); }

  function fitToView() {
    const pad = 28;
    const sx = (vp.cssW - pad * 2) / cols;
    const sy = (vp.cssH - pad * 2) / rows;
    vp.scale = Math.max(8, Math.min(sx, sy));
    vp.panX = (vp.cssW - cols * vp.scale) / 2;
    vp.panY = (vp.cssH - rows * vp.scale) / 2;
    _syncZoomUI();
  }

  function zoomBy(factor, cx, cy) {
    // ซูมโดยตรึงจุด world ใต้ cursor (cx,cy = CSS px). ไม่ส่ง → ซูมกลางจอ
    if (cx == null) { cx = vp.cssW / 2; cy = vp.cssH / 2; }
    const [wx, wy] = s2w(cx, cy);
    vp.scale = Math.max(8, Math.min(400, vp.scale * factor));
    vp.panX = cx - wx * vp.scale;
    vp.panY = cy - wy * vp.scale;
    _syncZoomUI(); draw();
  }
  function zoomIn()  { zoomBy(1.2); }
  function zoomOut() { zoomBy(1 / 1.2); }

  function onWheel(e) {
    e.preventDefault();
    const [sx, sy] = evScreen(e);
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, sx, sy);
  }

  // ════════════════════════════════════════════════════════════
  //  Snap
  // ════════════════════════════════════════════════════════════
  function snapV(v) { return snapStep > 0 ? Math.round(v / snapStep) * snapStep : v; }
  function snapXY(wx, wy) {
    return [
      Math.max(0, Math.min(cols, snapV(wx))),
      Math.max(0, Math.min(rows, snapV(wy))),
    ];
  }

  // ════════════════════════════════════════════════════════════
  //  Undo / Redo
  // ════════════════════════════════════════════════════════════
  function pushUndo() {
    undoStack.push(world.toJSON());
    if (undoStack.length > 120) undoStack.shift();
    redoStack.length = 0;
    _syncUndoUI();
  }
  function _restore(json) {
    world = World.fromJSON(json);
    cols = world.COLS; rows = world.ROWS;
    startDir = world.startDir ?? 0;
    sel = null; curPath = null; hover = null; selHandle = null;
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(world.toJSON());
    _restore(undoStack.pop());
    _syncUndoUI(); _syncFieldUI(); draw();
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(world.toJSON());
    _restore(redoStack.pop());
    _syncUndoUI(); _syncFieldUI(); draw();
  }

  // ════════════════════════════════════════════════════════════
  //  Tool selection
  // ════════════════════════════════════════════════════════════
  function setTool(t) {
    if (curPath) finishPath();
    tool = t;
    drag = null; sel = null; selHandle = null;
    penning = false; curStroke = null;
    _syncToolUI();
    _updZoneAnalog();   // โชว์ค่า analog เริ่มต้นเมื่อเข้าเครื่องมือ zone/ellipse
    draw();
  }
  function setSmoothing(v) { smoothing = +v; }
  function setSnap(v)        { snapStep = +v; _syncStatus(); }
  function toggleGrid()      { showGrid = !showGrid; _syncToolbarToggles(); draw(); }
  function setZoneType(v)    {
    zoneType = v;
    zoneColor = ZONE_COLORS[v] || zoneColor;        // เปลี่ยนประเภท → ตั้งสีดีฟอลต์ของประเภทนั้น
    const ci = document.getElementById('mep-zone-color'); if (ci) ci.value = _hexOf(zoneColor);
    _updZoneAnalog();
    if (sel?.type === 'zone') { pushUndo(); world.zones[sel.index].type = v; world.zones[sel.index].color = zoneColor; draw(); _syncProps(); }
  }
  // เลือกสีโซนเอง (override สีตามประเภท) — เก็บเป็น rgba คง alpha ให้โปร่งเหมือนเดิม
  function setZoneColor(v)   {
    zoneColor = _hex2rgba(v, 0.4);
    const ci = document.getElementById('mep-zone-color'); if (ci) ci.value = _hexOf(zoneColor);
    _updZoneAnalog();
    if (sel?.type === 'zone') { pushUndo(); world.zones[sel.index].color = zoneColor; draw(); _syncProps(); }
  }
  function setLineColor(v)   { lineColor = v; if (sel?.type === 'line') { pushUndo(); world.lineTracks[sel.index].color = v; draw(); } }
  function setLineWidth(v)   { lineWidth = +v; }
  function setStartDir(deg)  { startDir = deg * Math.PI / 180; if (world) { world.startDir = startDir; } _syncDirUI(); draw(); }

  // ════════════════════════════════════════════════════════════
  //  Pointer handlers
  // ════════════════════════════════════════════════════════════
  function onPointerDown(e) {
    if (e.button === 1 || spaceDown) {           // pan (กลางเมาส์ / Space+ลาก)
      pan = { sx: e.clientX, sy: e.clientY, panX: vp.panX, panY: vp.panY };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const [wx, wy] = evWorld(e);

    if (tool === 'select')                 { _selDown(wx, wy); return; }
    if (tool === 'pen') {                  // วาดอิสระ (freehand) — เก็บจุดดิบ ไม่ snap
      penning = true;
      curStroke = { pts: [[wx, wy]], color: lineColor, width: lineWidth };
      return;
    }
    if (tool === 'zone' || tool === 'obstacle' || tool === 'ellipse') {
      const [sx, sy] = snapXY(wx, wy);
      drag = { mode: 'rect', shape: tool === 'ellipse' ? 'ellipse' : 'rect', x0: sx, y0: sy, x1: sx, y1: sy };
      return;
    }
    if (tool === 'line' || tool === 'wall') {
      const [sx, sy] = snapXY(wx, wy);
      if (!curPath) curPath = { pts: [], kind: tool, color: lineColor, width: lineWidth };
      curPath.pts.push([sx, sy]);
      draw(); return;
    }
    if (tool === 'checkpoint') { pushUndo(); const [sx,sy]=snapXY(wx,wy); world.addTarget(sx, sy, 0.3, 'CP' + (world.targets.length + 1)); draw(); return; }
    if (tool === 'start')      { const [sx,sy]=snapXY(wx,wy); pushUndo(); world.startX = sx; world.startY = sy; world.startDir = startDir; draw(); return; }
    if (tool === 'erase')      { _eraseAt(wx, wy); return; }
  }

  function onPointerMove(e) {
    if (pan) {
      vp.panX = pan.panX + (e.clientX - pan.sx);
      vp.panY = pan.panY + (e.clientY - pan.sy);
      draw(); return;
    }
    const [wx, wy] = evWorld(e);
    cursorW = [wx, wy];
    _syncStatus(wx, wy);

    if (penning && curStroke) {
      const last = curStroke.pts[curStroke.pts.length - 1];
      if (Math.hypot(wx - last[0], wy - last[1]) > 3 / vp.scale) curStroke.pts.push([wx, wy]);
      draw(); return;
    }
    if (tool === 'select' && drag) { _selMove(wx, wy); return; }
    if (drag && drag.mode === 'rect') { [drag.x1, drag.y1] = snapXY(wx, wy); draw(); return; }
    if (tool === 'select') { hover = _hitTest(wx, wy); _syncCursor(wx, wy); }
    draw();
  }

  function onPointerUp(e) {
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    if (pan) { pan = null; return; }

    if (penning) {                          // จบเส้นมือเปล่า → simplify แล้ว commit
      penning = false;
      if (curStroke && curStroke.pts.length >= 2) {
        const pts = _rdp(curStroke.pts, smoothing);
        if (pts.length >= 2) {
          pushUndo();
          world.lineTracks.push(_makeLine(pts, false, curStroke.color, curStroke.width));
        }
      }
      curStroke = null; draw(); return;
    }

    if (tool === 'select' && drag) { drag = null; selHandle = null; return; }

    if (drag && drag.mode === 'rect') {
      const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
      let w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
      // คลิกเดียว (ไม่ลาก) → วางขนาด default 1×1 ช่อง (แก้บัค "คลิกเล็กหาย")
      if (w < 0.25 && h < 0.25) { w = h = 1; }
      pushUndo();
      if (drag.shape === 'ellipse') {
        world.addZone(x, y, w, h, { type: zoneType, color: zoneColor, label: zoneType.toUpperCase() });
        world.zones[world.zones.length - 1].shape = 'ellipse';
      } else if (tool === 'zone') {
        world.addZone(x, y, w, h, { type: zoneType, color: zoneColor, label: zoneType.toUpperCase() });
      } else {
        world.addObstacle(x, y, w, h);
      }
      drag = null; draw();
    }
  }

  // Ramer–Douglas–Peucker — ลดจุดเส้นมือเปล่าให้เรียบ (epsilon ใน cell)
  function _rdp(pts, eps) {
    if (pts.length < 3) return pts.map(p => [...p]);
    let dmax = 0, idx = 0;
    const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
    for (let i = 1; i < pts.length - 1; i++) {
      const d = World.distToSegment(pts[i][0], pts[i][1], ax, ay, bx, by);
      if (d > dmax) { dmax = d; idx = i; }
    }
    if (dmax > eps) {
      const left  = _rdp(pts.slice(0, idx + 1), eps);
      const right = _rdp(pts.slice(idx), eps);
      return left.slice(0, -1).concat(right);
    }
    return [[ax, ay], [bx, by]];
  }

  // ── Catmull-Rom spline — เปลี่ยน control points เป็นเส้นโค้งจุดถี่ ──
  //   tessellate เพื่อให้ sim (isOnLine) เดินตามโค้งจริง ไม่ลัดเป็นเส้นตรง
  function _catmull(p0, p1, p2, p3, t) {
    const t2 = t*t, t3 = t2*t;
    const f = (a,b,c,d) => 0.5 * ((2*b) + (-a+c)*t + (2*a-5*b+4*c-d)*t2 + (-a+3*b-3*c+d)*t3);
    return [ f(p0[0],p1[0],p2[0],p3[0]), f(p0[1],p1[1],p2[1],p3[1]) ];
  }
  function _smoothPts(ctrl, closed, seg = 14) {
    const n = ctrl.length;
    if (n < 3) return ctrl.map(p => [...p]);
    const get = i => closed ? ctrl[((i % n) + n) % n] : ctrl[Math.max(0, Math.min(n - 1, i))];
    const out = [];
    const spans = closed ? n : n - 1;
    for (let i = 0; i < spans; i++) {
      const p0 = get(i-1), p1 = get(i), p2 = get(i+1), p3 = get(i+2);
      for (let s = 0; s < seg; s++) out.push(_catmull(p0, p1, p2, p3, s / seg));
    }
    out.push(closed ? [...out[0]] : [...ctrl[n - 1]]);
    return out;
  }

  // สร้าง object เส้นจาก control points — โค้ง (เก็บ ctrl + pts ถี่) หรือ ตรง
  function _makeLine(ctrl, closed, color, width) {
    const c = ctrl.map(p => [...p]);
    if (lineSmooth && c.length >= 3) return { pts: _smoothPts(c, closed), closed, color, width, smooth: true, ctrl: c };
    return { pts: c, closed, color, width, smooth: false };
  }
  // anchors ที่ใช้แก้ไข (โค้ง=ctrl, ตรง=pts)
  function _lineAnchors(o) { return (o.smooth && o.ctrl) ? o.ctrl : o.pts; }
  function _regenLine(o) { if (o.smooth && o.ctrl) o.pts = _smoothPts(o.ctrl, o.closed); }

  // ── Select-tool interactions ───────────────────────────────
  function _selDown(wx, wy) {
    // 1) handle ของวัตถุที่เลือก (resize)
    if (sel) {
      const h = _handleAt(sel, wx, wy);
      if (h) { drag = { mode: 'resize', handle: h, orig: _cloneSel() }; selHandle = h; return; }
    }
    // 2) handle ของภาพอ้างอิง (ขยาย) — เฉพาะปลดล็อก
    const refUsable = refImg && layers.ref && !refImg.locked;
    if (refUsable) {
      const rh = _refHandleAt(wx, wy);
      if (rh) { drag = { mode: 'refscale', handle: rh, orig: { ...refImg } }; sel = null; _syncProps(); draw(); return; }
    }
    // 3) วัตถุในสนาม
    const hit = _hitTest(wx, wy);
    if (hit) {
      sel = hit;
      drag = { mode: 'move', startWx: wx, startWy: wy, orig: _cloneSel() };
      _syncProps(); draw(); return;
    }
    // 4) ตัวภาพอ้างอิง (ย้าย) เมื่อไม่โดนวัตถุ
    if (refUsable && wx >= refImg.x && wx <= refImg.x + refImg.w && wy >= refImg.y && wy <= refImg.y + refImg.h) {
      drag = { mode: 'refmove', startWx: wx, startWy: wy, orig: { ...refImg } }; sel = null; _syncProps(); draw(); return;
    }
    // 5) ว่าง → ยกเลิกเลือก
    sel = null; _syncProps(); draw();
  }

  function _selMove(wx, wy) {
    if (!drag) return;
    if (drag.mode === 'refmove')  { refImg.x = drag.orig.x + (wx - drag.startWx); refImg.y = drag.orig.y + (wy - drag.startWy); draw(); return; }
    if (drag.mode === 'refscale') { _scaleRef(drag.orig, drag.handle, wx, wy); draw(); return; }
    if (!sel) return;
    if (!drag.pushed) { pushUndo(); drag.pushed = true; }   // เก็บ undo ตอนเริ่มขยับจริงเท่านั้น
    if (drag.mode === 'move') {
      const dx = wx - drag.startWx, dy = wy - drag.startWy;
      _moveSel(drag.orig, dx, dy);
    } else if (drag.mode === 'resize') {
      _resizeSel(drag.orig, drag.handle, wx, wy);
    }
    _syncProps(); draw();
  }

  // ── Reference image handles / scale ────────────────────────
  function _refHandleAt(wx, wy) {
    if (!refImg) return null;
    const th = 9 / vp.scale;
    const corners = [['nw', refImg.x, refImg.y], ['ne', refImg.x + refImg.w, refImg.y],
                     ['sw', refImg.x, refImg.y + refImg.h], ['se', refImg.x + refImg.w, refImg.y + refImg.h]];
    for (const [n, hx, hy] of corners) if (Math.hypot(wx - hx, wy - hy) < th) return n;
    return null;
  }
  function _scaleRef(orig, handle, wx, wy) {
    let { x, y, w, h } = orig; const MIN = 0.5;
    if (handle.includes('w')) { const nx = Math.min(wx, x + w - MIN); w = x + w - nx; x = nx; }
    if (handle.includes('e')) { w = Math.max(MIN, wx - x); }
    if (handle.includes('n')) { const ny = Math.min(wy, y + h - MIN); h = y + h - ny; y = ny; }
    if (handle.includes('s')) { h = Math.max(MIN, wy - y); }
    refImg.x = x; refImg.y = y; refImg.w = w; refImg.h = h;
  }

  function _cloneSel() {
    const a = _arrOf(sel.type);
    return JSON.parse(JSON.stringify(a[sel.index]));
  }
  function _arrOf(type) {
    return { zone: world.zones, obstacle: world.obstacles, target: world.targets,
             wall: world.walls, line: world.lineTracks }[type];
  }

  function _moveSel(orig, dx, dy) {
    const o = _arrOf(sel.type)[sel.index];
    if (sel.type === 'zone' || sel.type === 'obstacle') {
      o.x = snapV(orig.x + dx); o.y = snapV(orig.y + dy);
    } else if (sel.type === 'target') {
      o.x = snapV(orig.x + dx); o.y = snapV(orig.y + dy);
    } else if (sel.type === 'wall') {
      o.x1 = snapV(orig.x1 + dx); o.y1 = snapV(orig.y1 + dy);
      o.x2 = snapV(orig.x2 + dx); o.y2 = snapV(orig.y2 + dy);
    } else if (sel.type === 'line') {
      if (o.smooth && orig.ctrl) { o.ctrl = orig.ctrl.map(([px, py]) => [snapV(px + dx), snapV(py + dy)]); _regenLine(o); }
      else o.pts = orig.pts.map(([px, py]) => [snapV(px + dx), snapV(py + dy)]);
    }
  }

  function _resizeSel(orig, handle, wx, wy) {
    const o = _arrOf(sel.type)[sel.index];
    if (sel.type === 'line' && handle[0] === 'v') {   // ลากจุดบนเส้นทีละจุด (โค้ง=แก้ ctrl + regen)
      _lineAnchors(o)[+handle.slice(1)] = snapXY(wx, wy); _regenLine(o); return;
    }
    if (sel.type === 'wall') {                          // ลากปลายกำแพง (ของใหม่)
      const [sx, sy] = snapXY(wx, wy);
      if (handle === 'a') { o.x1 = sx; o.y1 = sy; } else { o.x2 = sx; o.y2 = sy; }
      return;
    }
    if (sel.type === 'target') {           // ลากปรับรัศมีเป้า (ของใหม่)
      o.r = Math.max(0.1, snapV(Math.hypot(wx - o.x, wy - o.y)));
      return;
    }
    if (sel.type !== 'zone' && sel.type !== 'obstacle') return;
    const MIN = 0.25;
    let { x, y, w, h } = orig;
    const cx = snapV(wx), cy = snapV(wy);
    if (handle.includes('w')) { const nx = Math.min(cx, x + w - MIN); w = x + w - nx; x = nx; }
    if (handle.includes('e')) { w = Math.max(MIN, cx - x); }
    if (handle.includes('n')) { const ny = Math.min(cy, y + h - MIN); h = y + h - ny; y = ny; }
    if (handle.includes('s')) { h = Math.max(MIN, cy - y); }
    o.x = x; o.y = y; o.w = w; o.h = h;
  }

  function deleteSelected() {
    if (!sel) return;
    pushUndo();
    _arrOf(sel.type).splice(sel.index, 1);
    sel = null; selHandle = null; hover = null;   // เคลียร์ hover กัน index ค้างชี้ object ที่ลบไป
    _syncProps(); draw();
  }

  function _eraseAt(wx, wy) {
    const hit = _hitTest(wx, wy);
    if (!hit) return;
    pushUndo();
    _arrOf(hit.type).splice(hit.index, 1);
    sel = selHandle = hover = null;   // index เลื่อนหลัง splice → เคลียร์ทั้งหมด
    _syncProps(); draw();
  }

  // ── Hit-testing (world units) ──────────────────────────────
  function _bounds(type, i) {
    const a = _arrOf(type)[i];
    if (!a) return null;
    if (type === 'zone' || type === 'obstacle') return { x: a.x, y: a.y, w: a.w, h: a.h };
    if (type === 'target') return { x: a.x - a.r, y: a.y - a.r, w: a.r * 2, h: a.r * 2 };
    return null;
  }
  function _handles(type, i) {
    if (!_arrOf(type)[i]) return [];
    const b = _bounds(type, i);
    if (type === 'target') return [{ name: 'r', wx: world.targets[i].x + world.targets[i].r, wy: world.targets[i].y }];
    if (type === 'line') { const o = world.lineTracks[i]; return _lineAnchors(o).map((p, k) => ({ name: 'v' + k, wx: p[0], wy: p[1] })); }
    if (type === 'wall') { const o = world.walls[i]; return [{ name:'a', wx:o.x1, wy:o.y1 }, { name:'b', wx:o.x2, wy:o.y2 }]; }
    if (!b) return [];
    const { x, y, w, h } = b;
    return [
      { name:'nw',wx:x,wy:y },{ name:'n',wx:x+w/2,wy:y },{ name:'ne',wx:x+w,wy:y },
      { name:'e',wx:x+w,wy:y+h/2 },{ name:'se',wx:x+w,wy:y+h },{ name:'s',wx:x+w/2,wy:y+h },
      { name:'sw',wx:x,wy:y+h },{ name:'w',wx:x,wy:y+h/2 },
    ];
  }
  function _handleAt(s, wx, wy) {
    const th = 8 / vp.scale;   // 8px ในหน่วย world
    for (const h of _handles(s.type, s.index)) if (Math.hypot(wx - h.wx, wy - h.wy) < th) return h.name;
    return null;
  }
  function _hitTest(wx, wy) {
    const w = world, PAD = 6 / vp.scale;
    if (layers.target) for (let i = w.targets.length - 1; i >= 0; i--) { const t = w.targets[i]; if (Math.hypot(wx - t.x, wy - t.y) < t.r + PAD) return { type:'target', index:i }; }
    if (layers.zone) for (let i = w.obstacles.length - 1; i >= 0; i--){ const o = w.obstacles[i]; if (wx>=o.x-PAD&&wx<=o.x+o.w+PAD&&wy>=o.y-PAD&&wy<=o.y+o.h+PAD) return { type:'obstacle', index:i }; }
    if (layers.zone) for (let i = w.zones.length - 1; i >= 0; i--)    { const z = w.zones[i]; if (wx>=z.x&&wx<=z.x+z.w&&wy>=z.y&&wy<=z.y+z.h) return { type:'zone', index:i }; }
    if (layers.wall) for (let i = w.walls.length - 1; i >= 0; i--)    { const ww = w.walls[i]; if (World.distToSegment(wx,wy,ww.x1,ww.y1,ww.x2,ww.y2) < 0.25) return { type:'wall', index:i }; }
    if (layers.line) for (let pi = w.lineTracks.length - 1; pi >= 0; pi--) { const p = w.lineTracks[pi]; for (let i=0;i<p.pts.length-1;i++) if (World.distToSegment(wx,wy,p.pts[i][0],p.pts[i][1],p.pts[i+1][0],p.pts[i+1][1]) < 0.2) return { type:'line', index:pi }; }
    return null;
  }

  // ── Path (line/wall) commit ────────────────────────────────
  function finishPath() {
    if (!curPath) return;
    if (curPath.pts.length >= 2) {
      pushUndo();
      if (curPath.kind === 'wall') {
        for (let i = 0; i < curPath.pts.length - 1; i++)
          world.addWall(curPath.pts[i][0], curPath.pts[i][1], curPath.pts[i+1][0], curPath.pts[i+1][1]);
      } else {
        world.lineTracks.push(_makeLine(curPath.pts, false, curPath.color, curPath.width));
      }
    }
    curPath = null; draw();
  }
  function closePath() {
    if (curPath && curPath.kind === 'line' && curPath.pts.length >= 3) {
      pushUndo();
      world.lineTracks.push(_makeLine(curPath.pts, true, curPath.color, curPath.width));
      curPath = null; draw();
    }
  }
  function setLineSmooth(on) { lineSmooth = !!on; }

  // ════════════════════════════════════════════════════════════
  //  Keyboard
  // ════════════════════════════════════════════════════════════
  function onKeyDown(e) {
    if (!overlay || overlay.style.display === 'none') return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.key === ' ') { spaceDown = true; canvas.style.cursor = 'grab'; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'Escape')  { if (penning) { penning = false; curStroke = null; draw(); } else if (curPath) { curPath = null; draw(); } else if (sel) { sel = null; _syncProps(); draw(); } }
    if (e.key === 'Enter' && curPath) finishPath();
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); deleteSelected(); }
    // keyboard tool shortcuts
    const sc = { v:'select', b:'pen', p:'pen', l:'line', w:'wall', z:'zone', i:'ellipse', o:'obstacle', c:'checkpoint', e:'erase', s:'start' };
    if (!e.ctrlKey && !e.metaKey && sc[e.key.toLowerCase()]) setTool(sc[e.key.toLowerCase()]);
  }
  window.addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; if (canvas) canvas.style.cursor = ''; } });

  // ════════════════════════════════════════════════════════════
  //  Render
  // ════════════════════════════════════════════════════════════
  function draw() {
    if (!ctx || !world) return;
    ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
    ctx.clearRect(0, 0, vp.cssW, vp.cssH);

    // field background
    const [ox, oy] = w2s(0, 0);
    const fw = cols * vp.scale, fh = rows * vp.scale;
    ctx.fillStyle = '#f4f4ec';
    ctx.fillRect(ox, oy, fw, fh);

    // reference image (ใต้ทุกอย่าง — วาดทับได้)
    if (refImg && refImg.el && layers.ref) {
      ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, refImg.opacity));
      const [rx, ry] = w2s(refImg.x, refImg.y);
      ctx.drawImage(refImg.el, rx, ry, refImg.w * vp.scale, refImg.h * vp.scale);
      ctx.restore();
    }

    if (showGrid) _drawGrid(ox, oy, fw, fh);

    // walls
    if (layers.wall) for (const wl of world.walls) {
      const [x1,y1] = w2s(wl.x1, wl.y1), [x2,y2] = w2s(wl.x2, wl.y2);
      ctx.strokeStyle = '#5b6472'; ctx.lineWidth = Math.max(3, (wl.thickness||0.14) * vp.scale * 2);
      ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke();
    }
    // zones (rect หรือ ellipse)
    if (layers.zone) for (const z of world.zones) {
      const [x,y] = w2s(z.x, z.y), zw = z.w*vp.scale, zh = z.h*vp.scale;
      ctx.fillStyle = z.color || ZONE_COLORS.zone; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.2;
      if (z.shape === 'ellipse') {
        ctx.beginPath(); ctx.ellipse(x+zw/2, y+zh/2, zw/2, zh/2, 0, 0, 7); ctx.fill(); ctx.stroke();
      } else {
        ctx.fillRect(x, y, zw, zh); ctx.strokeRect(x, y, zw, zh);
      }
      if (z.label) { ctx.fillStyle = 'rgba(30,40,30,0.85)'; ctx.font = `600 ${Math.max(9,vp.scale*0.2)}px 'Segoe UI',sans-serif`; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText(z.label, x+zw/2, y+zh/2); }
    }
    // obstacles
    if (layers.zone) for (const o of world.obstacles) {
      const [x,y] = w2s(o.x, o.y);
      ctx.fillStyle = o.color || '#888'; ctx.fillRect(x, y, o.w*vp.scale, o.h*vp.scale);
    }
    // line tracks
    if (layers.line) for (const p of world.lineTracks) _drawPath(p.pts, p.closed, p.color || '#111', p.width || 0.07);
    // live freehand stroke (Pen)
    if (curStroke && curStroke.pts.length) _drawPath(curStroke.pts, false, curStroke.color, curStroke.width, true);
    // current path (live)
    if (curPath) {
      _drawPath(curPath.pts, false, curPath.kind === 'wall' ? '#5b6472' : curPath.color, curPath.width, true);
      for (const pt of curPath.pts) { const [sx,sy]=w2s(pt[0],pt[1]); ctx.fillStyle='#0f62fe'; ctx.beginPath(); ctx.arc(sx,sy,3.5,0,7); ctx.fill(); }
      if (cursorW && curPath.pts.length) {
        const last = curPath.pts[curPath.pts.length-1];
        const [lx,ly]=w2s(last[0],last[1]); const [cx,cy]=w2s(...snapXY(cursorW[0],cursorW[1]));
        ctx.strokeStyle='rgba(120,169,255,0.8)'; ctx.lineWidth=1.5; ctx.setLineDash([5,4]);
        ctx.beginPath(); ctx.moveTo(lx,ly); ctx.lineTo(cx,cy); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    // targets / checkpoints
    if (layers.target) world.targets.forEach((t,i) => {
      const [x,y] = w2s(t.x, t.y), r = t.r*vp.scale;
      ctx.strokeStyle = '#f1c21b'; ctx.fillStyle='rgba(241,194,27,0.16)'; ctx.lineWidth=2; ctx.setLineDash([5,4]);
      ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      ctx.strokeStyle='#bb9112'; ctx.lineWidth=1.4; ctx.beginPath(); ctx.moveTo(x-r*0.5,y); ctx.lineTo(x+r*0.5,y); ctx.moveTo(x,y-r*0.5); ctx.lineTo(x,y+r*0.5); ctx.stroke();
      if (t.label) { ctx.fillStyle='#7a5e0a'; ctx.font=`600 ${Math.max(9,vp.scale*0.16)}px 'Segoe UI',sans-serif`; ctx.textAlign='center'; ctx.fillText(t.label, x, y - r - 4); }
    });
    // robot start
    _drawStart();
    // hover + selection
    if (hover && tool === 'select' && !(sel && hover.type===sel.type && hover.index===sel.index)) _outline(hover, 'rgba(120,169,255,0.5)', 1.5);
    if (sel) { _outline(sel, '#0f62fe', 2); _drawHandles(sel); }

    // reference image selection (ปลดล็อก → ลาก/ขยายได้)
    if (refImg && layers.ref && !refImg.locked) {
      const [rx, ry] = w2s(refImg.x, refImg.y);
      ctx.strokeStyle = 'rgba(120,169,255,0.85)'; ctx.lineWidth = 1.4; ctx.setLineDash([6, 4]);
      ctx.strokeRect(rx, ry, refImg.w * vp.scale, refImg.h * vp.scale); ctx.setLineDash([]);
      ctx.fillStyle = '#0f62fe'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.4;
      for (const [hx, hy] of [[refImg.x,refImg.y],[refImg.x+refImg.w,refImg.y],[refImg.x,refImg.y+refImg.h],[refImg.x+refImg.w,refImg.y+refImg.h]]) {
        const [sx, sy] = w2s(hx, hy); ctx.beginPath(); ctx.rect(sx-4, sy-4, 8, 8); ctx.fill(); ctx.stroke();
      }
    }

    // field border
    ctx.strokeStyle = 'rgba(120,169,255,0.5)'; ctx.lineWidth = 1.5; ctx.strokeRect(ox, oy, fw, fh);
  }

  function _drawGrid(ox, oy, fw, fh) {
    ctx.strokeStyle = 'rgba(0,0,0,0.10)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= cols; c++) { const x = ox + c*vp.scale; ctx.moveTo(x, oy); ctx.lineTo(x, oy+fh); }
    for (let r = 0; r <= rows; r++) { const y = oy + r*vp.scale; ctx.moveTo(ox, y); ctx.lineTo(ox+fw, y); }
    ctx.stroke();
  }

  function _drawPath(pts, closed, color, width, live) {
    if (!pts || pts.length < (live ? 1 : 2)) return;
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(2, (width||0.07) * vp.scale * 2);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p,i) => { const [sx,sy]=w2s(p[0],p[1]); i ? ctx.lineTo(sx,sy) : ctx.moveTo(sx,sy); });
    if (closed) ctx.closePath();
    ctx.stroke();
  }

  function _drawStart() {
    if (world.startX == null) return;
    const [x,y] = w2s(world.startX, world.startY);
    ctx.save(); ctx.translate(x,y); ctx.rotate(world.startDir || 0);
    const s = Math.max(10, vp.scale*0.34);
    ctx.fillStyle = '#0f62fe';
    ctx.beginPath(); ctx.arc(0,0,s*0.62,0,7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(s*0.55,0); ctx.lineTo(-s*0.25,-s*0.32); ctx.lineTo(-s*0.25,s*0.32); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function _outline(s, color, lw) {
    if (!s || !_arrOf(s.type) || !_arrOf(s.type)[s.index]) return;   // กัน index ค้าง
    const b = _bounds(s.type, s.index);
    ctx.strokeStyle = color; ctx.lineWidth = lw;
    if (b) { const [x,y]=w2s(b.x,b.y); ctx.strokeRect(x-2,y-2,b.w*vp.scale+4,b.h*vp.scale+4); return; }
    if (s.type === 'wall') { const o=world.walls[s.index]; const [x1,y1]=w2s(o.x1,o.y1),[x2,y2]=w2s(o.x2,o.y2); ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke(); }
    if (s.type === 'line') { const o=world.lineTracks[s.index]; ctx.beginPath(); o.pts.forEach((p,i)=>{const[sx,sy]=w2s(p[0],p[1]); i?ctx.lineTo(sx,sy):ctx.moveTo(sx,sy);}); ctx.stroke(); }
  }
  function _drawHandles(s) {
    ctx.fillStyle = '#0f62fe'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
    for (const h of _handles(s.type, s.index)) { const [x,y]=w2s(h.wx,h.wy); ctx.beginPath(); ctx.rect(x-4,y-4,8,8); ctx.fill(); ctx.stroke(); }
  }

  function _syncCursor(wx, wy) {
    if (!canvas) return;
    if (sel && _handleAt(sel, wx, wy)) { canvas.style.cursor = 'nwse-resize'; return; }
    canvas.style.cursor = _hitTest(wx, wy) ? 'move' : '';
  }

  // ════════════════════════════════════════════════════════════
  //  Field size (cm)
  // ════════════════════════════════════════════════════════════
  function applyFieldSize() {
    const wIn = document.getElementById('mep-field-w'), hIn = document.getElementById('mep-field-h');
    if (!wIn || !hIn) return;
    const wCm = Math.max(30, Math.min(3000, parseInt(wIn.value) || 240));
    const hCm = Math.max(30, Math.min(3000, parseInt(hIn.value) || 120));
    const nc = Math.max(2, Math.round(wCm / CM_PER_CELL));
    const nr = Math.max(2, Math.round(hCm / CM_PER_CELL));
    if (nc === cols && nr === rows) return;
    pushUndo();
    cols = world.COLS = nc; rows = world.ROWS = nr;
    fitToView(); _syncFieldUI(); draw();
  }

  // ════════════════════════════════════════════════════════════
  //  Save / Load / Export
  // ════════════════════════════════════════════════════════════
  function save() {
    if (curPath) finishPath();
    const n = world.lineTracks.length + world.walls.length + world.zones.length + world.obstacles.length + world.targets.length;
    if (n === 0) { alert('ยังไม่ได้วาดอะไรเลย — วาดอย่างน้อย 1 อย่างก่อนบันทึก'); return; }

    const rawName = document.getElementById('mep-name')?.value.trim();
    const name = rawName || ('สนาม ' + (Object.keys(CUSTOM_TRACKS || {}).length + 1));
    let key = editingKey || ('custom_' + Date.now());
    world.startDir = startDir;

    const data = JSON.parse(world.toJSON());
    data._isWorld = true; data.name = name; data.cols = cols; data.rows = rows;
    // อย่าบันทึกลูกบาศก์ที่ปล่อยระหว่างทดสอบโค้ดเข้าไปในสนาม
    data.obstacles = (data.obstacles || []).filter(o => !o._kicked);

    if (typeof CUSTOM_TRACKS !== 'undefined') CUSTOM_TRACKS[key] = data;
    try {
      const saved = JSON.parse(localStorage.getItem('razorCustomMaps') || '{}');
      saved[key] = data; localStorage.setItem('razorCustomMaps', JSON.stringify(saved));
    } catch (_) {}
    editingKey = key;

    if (typeof refreshMapSelect === 'function') refreshMapSelect();
    if (typeof sim !== 'undefined' && sim) {
      const ms = document.getElementById('map-select'); if (ms) ms.value = key;
      try { sim.setMap(key); sim.reset?.(); sim.draw?.(); } catch (_) {}
    }
    refreshSavedList();
    close();
  }

  function exportJSON() {
    if (!world) return;
    const name = document.getElementById('mep-name')?.value.trim() || 'map';
    const data = JSON.parse(world.toJSON());
    data._isWorld = true; data.name = name;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name + '.json'; a.click();
    URL.revokeObjectURL(a.href);
  }

  function importJSON() {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json';
    input.onchange = async e => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        pushUndo();
        world = World.fromJSON(data);
        cols = world.COLS; rows = world.ROWS; startDir = world.startDir ?? 0;
        const nm = document.getElementById('mep-name'); if (nm) nm.value = data.name || '';
        fitToView(); _syncFieldUI(); draw();
      } catch (err) { alert('ไฟล์ JSON ไม่ถูกต้อง: ' + err.message); }
    };
    input.click();
  }

  function newMap() { editingKey = null; resetWorld(); fitToView(); _syncFieldUI(); refreshSavedList(); draw(); }

  // ── Track presets — เทมเพลตเส้นโค้งสำเร็จรูป (สนามหุ่นเร็ว) ──
  function addPreset(name) {
    if (!world) return;
    pushUndo();
    const W = cols, H = rows;
    const mx = Math.max(0.5, W * 0.12), my = Math.max(0.5, H * 0.16);
    const cx = W / 2, cy = H / 2, rx = W / 2 - mx, ry = H / 2 - my;
    let ctrl = [], closed = true;
    if (name === 'oval') {
      const N = 10; for (let i = 0; i < N; i++) { const a = i / N * 2 * Math.PI; ctrl.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
    } else if (name === 'fig8') {                       // Gerono lemniscate (เลข 8)
      const N = 12; for (let i = 0; i < N; i++) { const t = i / N * 2 * Math.PI; ctrl.push([cx + rx * Math.cos(t), cy + ry * 2 * Math.sin(t) * Math.cos(t)]); }
    } else if (name === 's') {                           // slalom ตัว S
      closed = false; ctrl = [[mx, H - my], [W * 0.35, my], [W * 0.65, H - my], [W - mx, my]];
    } else if (name === 'zig') {                         // ซิกแซก
      closed = false; const N = 5; for (let i = 0; i <= N; i++) ctrl.push([mx + (W - 2 * mx) * i / N, (i % 2) ? H - my : my]);
    } else return;
    ctrl = ctrl.map(([x, y]) => [Math.max(0.3, Math.min(W - 0.3, x)), Math.max(0.3, Math.min(H - 0.3, y))]);
    const prev = lineSmooth; lineSmooth = true;          // เทมเพลตเป็นเส้นโค้งเสมอ
    world.lineTracks.push(_makeLine(ctrl, closed, lineColor, lineWidth));
    lineSmooth = prev;
    draw();
  }

  function refreshSavedList() {
    const list = document.getElementById('mep-saved'); if (!list) return;
    list.innerHTML = '';
    let entries = [];
    try { entries = Object.entries(JSON.parse(localStorage.getItem('razorCustomMaps') || '{}')); } catch (_) {}
    if (!entries.length) { list.innerHTML = '<div class="mep-empty">ยังไม่มีสนามที่บันทึก</div>'; return; }
    for (const [key, saved] of entries) {
      const row = document.createElement('div');
      row.className = 'mep-saved-row' + (editingKey === key ? ' editing' : '');
      const lbl = document.createElement('span'); lbl.className = 'mep-saved-name'; lbl.textContent = saved.name || key;
      lbl.onclick = () => { loadFromSaved(CUSTOM_TRACKS[key] || saved, key); fitToView(); _syncFieldUI(); refreshSavedList(); draw(); };
      const del = document.createElement('button'); del.className = 'mep-saved-del'; del.textContent = '✕';
      del.onclick = ev => { ev.stopPropagation(); _deleteSaved(key); };
      row.appendChild(lbl); row.appendChild(del); list.appendChild(row);
    }
  }
  function _deleteSaved(key) {
    if (!confirm(`ลบสนาม "${(CUSTOM_TRACKS||{})[key]?.name || key}"?`)) return;
    if (typeof CUSTOM_TRACKS !== 'undefined') delete CUSTOM_TRACKS[key];
    try { const s = JSON.parse(localStorage.getItem('razorCustomMaps') || '{}'); delete s[key]; localStorage.setItem('razorCustomMaps', JSON.stringify(s)); } catch (_) {}
    if (editingKey === key) newMap();
    if (typeof refreshMapSelect === 'function') refreshMapSelect();
    refreshSavedList();
  }

  // ════════════════════════════════════════════════════════════
  //  UI sync
  // ════════════════════════════════════════════════════════════
  // ── Phase 3: reference image + layers (public) ─────────────
  function loadRefImage() {
    const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*';
    input.onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = ev => { const im = new Image(); im.onload = () => {
        refImg = { el: im, x: 0, y: 0, w: cols, h: rows, opacity: 0.45, locked: false };
        layers.ref = true; _syncRefUI(); _syncLayersUI(); draw();
      }; im.src = ev.target.result; };
      r.readAsDataURL(f);
    };
    input.click();
  }
  function setRefOpacity(v) { if (refImg) { refImg.opacity = +v; draw(); } }
  function toggleRefLock()  { if (refImg) { refImg.locked = !refImg.locked; _syncRefUI(); draw(); } }
  function fitRef()         { if (refImg) { refImg.x = 0; refImg.y = 0; refImg.w = cols; refImg.h = rows; draw(); } }
  function removeRef()      { refImg = null; _syncRefUI(); _syncLayersUI(); draw(); }

  function toggleLayer(name) {
    if (!(name in layers)) return;
    layers[name] = !layers[name];
    if (!layers[name] && sel && (sel.type === name || (name === 'zone' && sel.type === 'obstacle'))) { sel = null; _syncProps(); }
    _syncLayersUI(); draw();
  }

  function _syncRefUI() {
    const has = !!refImg;
    const box = document.getElementById('mep-ref-controls'); if (box) box.style.display = has ? '' : 'none';
    const empty = document.getElementById('mep-ref-empty'); if (empty) empty.style.display = has ? 'none' : '';
    const op = document.getElementById('mep-ref-opacity'); if (op && has) op.value = refImg.opacity;
    const lk = document.getElementById('mep-ref-lock'); if (lk && has) lk.checked = refImg.locked;
  }
  function _syncLayersUI() {
    for (const k of ['line','wall','zone','target','ref']) {
      const el = document.getElementById('mep-layer-' + k);
      if (el) el.classList.toggle('off', !layers[k]);
      const ic = document.getElementById('mep-layer-ic-' + k);
      if (ic) ic.textContent = layers[k] ? '👁' : '🚫';
    }
    const refRow = document.getElementById('mep-layer-ref'); if (refRow) refRow.style.display = refImg ? 'flex' : 'none';
  }

  function _syncAllUI() { _syncToolUI(); _syncFieldUI(); _syncZoomUI(); _syncUndoUI(); _syncToolbarToggles(); _syncDirUI(); _syncProps(); _syncRefUI(); _syncLayersUI(); _syncStatus(); }
  function _syncToolUI() {
    document.querySelectorAll('.mep-tool').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
    document.querySelectorAll('[data-toolopt]').forEach(el => { el.style.display = el.dataset.toolopt.split(',').includes(tool) ? '' : 'none'; });
  }
  function _syncFieldUI() {
    const w = document.getElementById('mep-field-w'), h = document.getElementById('mep-field-h');
    if (w) w.value = Math.round(cols * CM_PER_CELL);
    if (h) h.value = Math.round(rows * CM_PER_CELL);
  }
  function _fitScale() { const pad=28; return Math.max(8, Math.min((vp.cssW-pad*2)/cols, (vp.cssH-pad*2)/rows)); }
  function _syncZoomUI() { const el = document.getElementById('mep-zoom-val'); if (el) el.textContent = Math.round(vp.scale / _fitScale() * 100) + '%'; }
  function _syncUndoUI() {
    const u = document.getElementById('mep-undo'), r = document.getElementById('mep-redo');
    if (u) u.disabled = !undoStack.length; if (r) r.disabled = !redoStack.length;
  }
  function _syncToolbarToggles() { document.getElementById('mep-grid-toggle')?.classList.toggle('on', showGrid); }
  function _syncDirUI() {
    const deg = ((Math.round(startDir * 180/Math.PI) % 360) + 360) % 360;
    document.querySelectorAll('.mep-dir-btn').forEach(b => b.classList.toggle('on', parseInt(b.dataset.dir) === deg));
  }
  function _hexOf(color) {
    if (typeof color !== 'string') return '#888888';
    if (color[0] === '#') return color.length >= 7 ? color.slice(0,7) : '#888888';
    const m = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (!m) return '#888888';
    const h = n => Math.max(0, Math.min(255, Math.round(+n))).toString(16).padStart(2,'0');
    return '#' + h(m[1]) + h(m[2]) + h(m[3]);
  }
  function _hex2rgba(hex, a) {
    const m = hex.replace('#',''); const p = i => parseInt(m.slice(i,i+2),16) || 0;
    return `rgba(${p(0)},${p(2)},${p(4)},${a})`;
  }
  // ค่าที่เซนเซอร์แสงจะอ่านจากสีโซน (0–1023) — สูตรเดียวกับ sim (อิง RGB ไม่สน alpha)
  // ดำ≈0 · เขียวดีฟอลต์≈637 · เหลือง≈906 · ขาว≈1023  → ตรงสเกล RAZOR-S3 (MCP3008)
  function _zoneAnalog(color) {
    let r, g, b;
    const m = String(color).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (m) { r = +m[1]; g = +m[2]; b = +m[3]; }
    else if (color[0] === '#') {
      const h = color.slice(1);
      if (h.length >= 6)      { r = parseInt(h.slice(0,2),16); g = parseInt(h.slice(2,4),16); b = parseInt(h.slice(4,6),16); }
      else if (h.length === 3){ r = parseInt(h[0]+h[0],16);    g = parseInt(h[1]+h[1],16);    b = parseInt(h[2]+h[2],16); }
      else return null;
    } else return null;
    if ([r,g,b].some(Number.isNaN)) return null;
    return Math.round((0.299*r + 0.587*g + 0.114*b) / 255 * 1023);
  }
  // อัปเดตป้ายค่า analog สดข้าง color picker ของเครื่องมือ zone
  function _updZoneAnalog() {
    const el = document.getElementById('mep-zone-analog');
    if (el) { const v = _zoneAnalog(zoneColor); el.textContent = (v == null ? '—' : v); }
  }

  /** แก้คุณสมบัติวัตถุที่เลือกจาก Properties panel (มี undo) */
  function prop(field, value) {
    if (!sel) return;
    const o = _arrOf(sel.type)[sel.index];
    pushUndo();
    switch (field) {
      case 'wcm':       o.w = Math.max(0.25, (+value) / CM_PER_CELL); break;
      case 'hcm':       o.h = Math.max(0.25, (+value) / CM_PER_CELL); break;
      case 'rcm':       o.r = Math.max(0.1,  (+value) / CM_PER_CELL); break;
      case 'color':     o.color = (sel.type === 'zone') ? _hex2rgba(value, 0.4) : value; break;
      case 'label':     o.label = value; break;
      case 'type':      o.type = value; o.color = ZONE_COLORS[value] || o.color; break;
      case 'lwidth':    o.width = +value; break;
      case 'thickness': o.thickness = +value; break;
      case 'closed':    o.closed = !o.closed; if (sel.type === 'line') _regenLine(o); break;
      case 'smooth':
        o.smooth = !o.smooth;
        if (o.smooth) { if (!o.ctrl) o.ctrl = o.pts.map(p => [...p]); o.pts = _smoothPts(o.ctrl, o.closed); }
        else { o.pts = o.ctrl ? o.ctrl.map(p => [...p]) : o.pts; }
        break;
    }
    _syncProps(); draw();
  }

  function _syncProps() {
    const el = document.getElementById('mep-props'); if (!el) return;
    if (!sel) { el.innerHTML = '<div class="mep-props-empty">เลือกวัตถุเพื่อแก้ไข</div>'; return; }
    const o = _arrOf(sel.type)[sel.index];
    const TH = { zone:'โซน', obstacle:'สิ่งกีดขวาง', target:'จุดเช็คพอยต์', wall:'กำแพง', line:'เส้น' };
    const esc = s => String(s ?? '').replace(/"/g, '&quot;');
    const P = (f) => `MapEditorPro.prop('${f}',this.value)`;
    let h = `<div class="mep-props-title">${TH[sel.type] || sel.type}</div>`;

    if (sel.type === 'zone') {
      h += `<div class="mep-props-row">ประเภท <select onchange="${P('type')}">` +
        ['zone','start','finish','danger','checkpoint','bonus'].map(t => `<option value="${t}" ${o.type===t?'selected':''}>${t}</option>`).join('') + `</select></div>`;
      h += `<div class="mep-props-row">สี <input type="color" value="${_hexOf(o.color)}" onchange="${P('color')}"></div>`;
      h += `<div class="mep-props-row mep-analog-readout" title="ค่าที่เซนเซอร์แสงอ่านจากโซนนี้ (RAZOR-S3 · 0–1023)">💡 เซนเซอร์อ่าน ≈ <b>${_zoneAnalog(o.color) ?? '—'}</b> /1023</div>`;
      h += `<div class="mep-props-row">ป้าย <input type="text" value="${esc(o.label)}" onchange="${P('label')}" style="flex:1;min-width:0"></div>`;
    }
    if (sel.type === 'zone' || sel.type === 'obstacle') {
      h += `<div class="mep-props-row">กว้าง <input type="number" value="${(o.w*CM_PER_CELL).toFixed(0)}" min="8" step="5" onchange="${P('wcm')}" style="width:60px"> cm</div>`;
      h += `<div class="mep-props-row">สูง <input type="number" value="${(o.h*CM_PER_CELL).toFixed(0)}" min="8" step="5" onchange="${P('hcm')}" style="width:60px"> cm</div>`;
    }
    if (sel.type === 'obstacle') h += `<div class="mep-props-row">สี <input type="color" value="${_hexOf(o.color)}" onchange="${P('color')}"></div>`;
    if (sel.type === 'target') {
      h += `<div class="mep-props-row">รัศมี <input type="number" value="${(o.r*CM_PER_CELL).toFixed(0)}" min="3" step="3" onchange="${P('rcm')}" style="width:60px"> cm</div>`;
      h += `<div class="mep-props-row">ป้าย <input type="text" value="${esc(o.label)}" onchange="${P('label')}" style="flex:1;min-width:0"></div>`;
    }
    if (sel.type === 'line') {
      h += `<div class="mep-props-row">${_lineAnchors(o).length} จุด${o.smooth ? ' · โค้ง' : ''}</div>`;
      h += `<div class="mep-props-row">สี <input type="color" value="${_hexOf(o.color || '#111111')}" onchange="${P('color')}"></div>`;
      h += `<div class="mep-props-row">หนา <input type="range" min="0.03" max="0.3" step="0.01" value="${o.width || 0.07}" onchange="${P('lwidth')}" style="flex:1"></div>`;
      h += `<div class="mep-props-row"><label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" ${o.smooth?'checked':''} onchange="MapEditorPro.prop('smooth')"> เส้นโค้ง</label></div>`;
      h += `<div class="mep-props-row"><label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" ${o.closed?'checked':''} onchange="MapEditorPro.prop('closed')"> ปิดเป็นวง</label></div>`;
    }
    if (sel.type === 'wall') {
      h += `<div class="mep-props-row">หนา <input type="range" min="0.05" max="0.5" step="0.01" value="${o.thickness || 0.07}" onchange="${P('thickness')}" style="flex:1"></div>`;
    }
    h += `<button class="mep-props-del" onclick="MapEditorPro.deleteSelected()">🗑 ลบวัตถุนี้</button>`;
    el.innerHTML = h;
  }
  function _syncStatus(wx, wy) {
    const c = document.getElementById('mep-status-coord');
    if (c && wx != null) c.textContent = `x ${(wx*CM_PER_CELL).toFixed(0)} · y ${(wy*CM_PER_CELL).toFixed(0)} cm`;
    const cell = document.getElementById('mep-status-cell'); if (cell && wx != null) cell.textContent = `ช่อง ${wx.toFixed(1)}, ${wy.toFixed(1)}`;
    const sn = document.getElementById('mep-status-snap'); if (sn) sn.textContent = 'snap: ' + (snapStep === 0 ? 'ปิด' : snapStep + ' ช่อง');
    _syncZoomUI();
  }

  return {
    open, close, setTool, setSnap, toggleGrid, zoomIn, zoomOut, zoomFit: fitToView,
    undo, redo, save, exportJSON, importJSON, newMap, applyFieldSize,
    setZoneType, setZoneColor, setLineColor, setLineWidth, setStartDir, setSmoothing, setLineSmooth,
    prop, finishPath, closePath, deleteSelected, refreshSavedList,
    loadRefImage, setRefOpacity, toggleRefLock, fitRef, removeRef, toggleLayer, addPreset,
    // debug/inspection (ใช้ตอนทดสอบ — ไม่กระทบผู้ใช้)
    _state: () => ({
      cols, rows, tool, scale: vp.scale, panX: vp.panX, panY: vp.panY, cssW: vp.cssW, cssH: vp.cssH,
      zones: world?.zones?.length || 0, obstacles: world?.obstacles?.length || 0,
      targets: world?.targets?.length || 0, walls: world?.walls?.length || 0, lines: world?.lineTracks?.length || 0,
      undo: undoStack.length, redo: redoStack.length,
      lastLinePts: world?.lineTracks?.[world.lineTracks.length-1]?.pts?.length || 0,
      ref: refImg ? { x:+refImg.x.toFixed(2), y:+refImg.y.toFixed(2), w:+refImg.w.toFixed(2), h:+refImg.h.toFixed(2), opacity:refImg.opacity, locked:refImg.locked } : null,
      layers: { ...layers },
      last: { zone: world?.zones?.[world.zones.length-1], target: world?.targets?.[world.targets.length-1] },
    }),
    _setRef: (el) => { refImg = { el, x:0, y:0, w:cols, h:rows, opacity:0.45, locked:false }; layers.ref = true; _syncRefUI(); _syncLayersUI(); draw(); },
  };
})();
