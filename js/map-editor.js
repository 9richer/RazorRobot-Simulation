/* ============================================================
 *  map-editor.js — Interactive World Map Editor (V2)
 *
 *  Tools:
 *  • select   : เลือก/ย้าย/ขยาย/ลบ object  ← default
 *  • line     : วาดเส้น line following
 *  • wall     : วาดกำแพง (TOF ตรวจได้ / ชนได้)
 *  • zone     : วาดโซนสี (color sensor ตรวจได้)
 *  • obstacle : วาง obstacle ทึบ (ชนได้)
 *  • target   : วาง mission target
 *  • erase    : ลบ object
 *  • start    : กำหนดตำแหน่งเริ่มต้นหุ่น
 * ============================================================ */

const MapEditor = (() => {
  const COLS = 8, ROWS = 4;
  let canvas, ctx, C = 44;
  let world       = null;
  let currentPath = [];
  let tool        = 'select';
  let editingKey  = null;
  let mousePos    = null;
  let dragStart   = null;
  let selectedDir = 0;

  // ── Select-tool state ──────────────────────────────────────
  let selObj    = null;   // { type, index }
  let selHandle = null;   // 'move' | 'nw'|'ne'|'sw'|'se'|'n'|'s'|'e'|'w'
  let selDragRef= null;   // { startWx, startWy, origData }
  let hoverObj  = null;   // { type, index } for hover highlight

  // ── Open / Close ───────────────────────────────────────────
  function open(key = null) {
    editingKey = key;
    document.getElementById('map-editor-overlay').style.display = 'flex';
    setTimeout(() => {
      initCanvas();
      if (key && CUSTOM_TRACKS[key]) {
        loadFromSaved(CUSTOM_TRACKS[key]);
        document.getElementById('map-name-input').value = CUSTOM_TRACKS[key].name || '';
      } else {
        resetState();
      }
      refreshSavedList();
      syncToolOptions();
      draw();
    }, 20);
  }

  function close() {
    document.getElementById('map-editor-overlay').style.display = 'none';
    mousePos  = null;
    dragStart = null;
    selObj = selHandle = selDragRef = hoverObj = null;
    window.removeEventListener('mouseup',   onWindowMouseUp);
    window.removeEventListener('keydown',   onKeyDown);
  }

  // ── Canvas initialisation ──────────────────────────────────
  function initCanvas() {
    canvas = document.getElementById('me-canvas');
    const wrap = document.getElementById('me-canvas-wrap');
    const W = wrap.clientWidth  - 16;
    const H = wrap.clientHeight - 16;
    C = Math.max(28, Math.min(Math.floor(W / COLS), Math.floor(H / ROWS)));
    canvas.width  = COLS * C;
    canvas.height = ROWS * C;
    ctx = canvas.getContext('2d');

    canvas.onclick       = onCanvasClick;
    canvas.oncontextmenu = e => { e.preventDefault(); finishPath(); };
    canvas.onmousemove   = onMouseMove;
    canvas.onmouseleave  = () => { mousePos = null; hoverObj = null; _updateCursorClass(null, null); draw(); };
    canvas.onmousedown   = onMouseDown;
    canvas.onmouseup     = onMouseUp;

    window.removeEventListener('mouseup', onWindowMouseUp);
    window.addEventListener('mouseup', onWindowMouseUp);
    window.removeEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onKeyDown);
  }

  // ── Keyboard handler ───────────────────────────────────────
  function onKeyDown(e) {
    const overlay = document.getElementById('map-editor-overlay');
    if (!overlay || overlay.style.display === 'none') return;
    if (e.key === 'Escape') {
      if (selDragRef) { _cancelDrag(); selHandle = null; selDragRef = null; draw(); }
      else { selObj = null; _syncSelDeleteBtn(); draw(); }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selObj) {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      _deleteSelected();
    }
  }

  // ── State ──────────────────────────────────────────────────
  function resetState() {
    world = new World(COLS, ROWS);
    world.startX = 0.5; world.startY = ROWS / 2; world.startDir = 0;
    currentPath = [];
    dragStart   = null;
    selectedDir = 0;
    tool        = 'select';
    selObj = selHandle = selDragRef = hoverObj = null;
    document.getElementById('map-name-input').value = '';
    updateToolUI();
    syncToolOptions();
    _syncDirButtons();
  }

  function loadFromSaved(saved) {
    world       = saved._isWorld ? World.fromJSON(saved) : World.fromLegacyTrack(saved, COLS, ROWS);
    selectedDir = world.startDir ?? 0;
    currentPath = [];
    dragStart   = null;
    tool        = 'select';
    selObj = selHandle = selDragRef = hoverObj = null;
    updateToolUI();
    syncToolOptions();
    _syncDirButtons();
  }

  function _syncDirButtons() {
    const deg = Math.round((selectedDir * 180 / Math.PI + 360)) % 360;
    document.querySelectorAll('.me-dir-btn').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.dir) === deg);
    });
  }

  // ── Tool selection ─────────────────────────────────────────
  function setTool(t) {
    if ((tool === 'line' || tool === 'wall') && currentPath.length >= 2) finishPath();
    tool      = t;
    dragStart = null;
    selObj = selHandle = selDragRef = hoverObj = null;
    _updateCursorClass(null, null);
    updateToolUI();
    syncToolOptions();
    _syncSelDeleteBtn();
  }

  function updateToolUI() {
    ['select','line','wall','zone','obstacle','target','erase','start'].forEach(t =>
      document.getElementById('me-tool-' + t)?.classList.toggle('active', tool === t)
    );
  }

  function syncToolOptions() {
    const el  = id => document.getElementById(id);
    const show = (id, visible) => { if (el(id)) el(id).style.display = visible ? 'flex' : 'none'; };
    show('me-zone-options',   tool === 'zone');
    show('me-line-actions',   tool === 'line' || tool === 'wall');
    show('me-start-options',  tool === 'start');
    show('me-select-actions', tool === 'select');
  }

  function _syncSelDeleteBtn() {
    const btn = document.getElementById('me-sel-delete');
    if (btn) btn.disabled = !selObj;
  }

  // ── Select-tool helpers ────────────────────────────────────
  function _getObjBounds(type, index) {
    const w = world;
    if (type === 'zone')     { const o=w.zones[index];     return {x:o.x,y:o.y,w:o.w,h:o.h}; }
    if (type === 'obstacle') { const o=w.obstacles[index]; return {x:o.x,y:o.y,w:o.w,h:o.h}; }
    if (type === 'target')   { const o=w.targets[index];   return {x:o.x-o.r,y:o.y-o.r,w:o.r*2,h:o.r*2}; }
    return null;
  }

  // สร้าง handle positions (8 corners+edges) สำหรับ bounding box
  function _getHandles(type, index) {
    const b = _getObjBounds(type, index);
    if (!b) return [];
    const {x,y,w,h} = b;
    return [
      { name:'nw', wx: x,     wy: y       },
      { name:'n',  wx: x+w/2, wy: y       },
      { name:'ne', wx: x+w,   wy: y       },
      { name:'e',  wx: x+w,   wy: y+h/2   },
      { name:'se', wx: x+w,   wy: y+h     },
      { name:'s',  wx: x+w/2, wy: y+h     },
      { name:'sw', wx: x,     wy: y+h     },
      { name:'w',  wx: x,     wy: y+h/2   },
    ];
  }

  // หา handle ที่ cursor อยู่ใกล้ (threshold world units)
  function _findHandle(type, index, wx, wy) {
    const THRESH = 0.3;
    for (const h of _getHandles(type, index)) {
      if (Math.hypot(wx - h.wx, wy - h.wy) < THRESH) return h.name;
    }
    return null;
  }

  // หา object ที่ cursor อยู่ใน bounding box (ลำดับ: targets → obstacles → zones → walls → lines)
  function _findObjAt(wx, wy) {
    const w = world;
    const PAD = 0.12;
    for (let i = w.targets.length-1; i >= 0; i--) {
      const t = w.targets[i];
      if (Math.hypot(wx-t.x, wy-t.y) < t.r + PAD) return { type:'target', index:i };
    }
    for (let i = w.obstacles.length-1; i >= 0; i--) {
      const o = w.obstacles[i];
      if (wx>=o.x-PAD&&wx<=o.x+o.w+PAD&&wy>=o.y-PAD&&wy<=o.y+o.h+PAD) return { type:'obstacle', index:i };
    }
    for (let i = w.zones.length-1; i >= 0; i--) {
      const z = w.zones[i];
      if (wx>=z.x&&wx<=z.x+z.w&&wy>=z.y&&wy<=z.y+z.h) return { type:'zone', index:i };
    }
    for (let i = w.walls.length-1; i >= 0; i--) {
      if (World.distToSegment(wx,wy,w.walls[i].x1,w.walls[i].y1,w.walls[i].x2,w.walls[i].y2) < 0.22)
        return { type:'wall', index:i };
    }
    for (let pi = w.lineTracks.length-1; pi >= 0; pi--) {
      const p = w.lineTracks[pi];
      for (let i = 0; i < p.pts.length-1; i++) {
        if (World.distToSegment(wx,wy,p.pts[i][0],p.pts[i][1],p.pts[i+1][0],p.pts[i+1][1]) < 0.18)
          return { type:'line', index:pi };
      }
    }
    return null;
  }

  // Deep clone ข้อมูล object
  function _cloneObj(type, index) {
    const w = world;
    if (type === 'zone')     return JSON.parse(JSON.stringify(w.zones[index]));
    if (type === 'obstacle') return JSON.parse(JSON.stringify(w.obstacles[index]));
    if (type === 'target')   return JSON.parse(JSON.stringify(w.targets[index]));
    if (type === 'wall')     return JSON.parse(JSON.stringify(w.walls[index]));
    if (type === 'line')     return JSON.parse(JSON.stringify(w.lineTracks[index]));
    return null;
  }

  // Restore object จาก clone
  function _restoreObj(type, index, data) {
    if (type === 'zone')     world.zones[index]      = data;
    if (type === 'obstacle') world.obstacles[index]  = data;
    if (type === 'target')   world.targets[index]    = data;
    if (type === 'wall')     world.walls[index]      = data;
    if (type === 'line')     world.lineTracks[index] = data;
  }

  function _cancelDrag() {
    if (!selDragRef || !selObj) return;
    _restoreObj(selObj.type, selObj.index, selDragRef.origData);
  }

  // ย้าย object (dx, dy ใน world units)
  function _moveObjDelta(type, index, dx, dy) {
    const snap = v => Math.round(v * 2) / 2;
    if (type === 'zone' || type === 'obstacle') {
      const o = type==='zone' ? world.zones[index] : world.obstacles[index];
      o.x = snap(selDragRef.origData.x + dx);
      o.y = snap(selDragRef.origData.y + dy);
    }
    if (type === 'target') {
      world.targets[index].x = snap(selDragRef.origData.x + dx);
      world.targets[index].y = snap(selDragRef.origData.y + dy);
    }
    if (type === 'wall') {
      const o = selDragRef.origData;
      world.walls[index].x1 = snap(o.x1 + dx);
      world.walls[index].y1 = snap(o.y1 + dy);
      world.walls[index].x2 = snap(o.x2 + dx);
      world.walls[index].y2 = snap(o.y2 + dy);
    }
    if (type === 'line') {
      const orig = selDragRef.origData;
      world.lineTracks[index].pts = orig.pts.map(([px, py]) => [
        snap(px + dx), snap(py + dy)
      ]);
    }
  }

  // Resize object ตาม handle (world units)
  function _resizeObjHandle(type, index, handle, currWx, currWy) {
    if (type !== 'zone' && type !== 'obstacle') return;
    const orig = selDragRef.origData;
    const snap = v => Math.round(v * 2) / 2;
    let {x,y,w,h} = {x:orig.x,y:orig.y,w:orig.w,h:orig.h};
    const cx = snap(currWx), cy = snap(currWy);
    const MIN = 0.5;

    if (handle.includes('w')) { const nx=Math.min(cx, x+w-MIN); w=x+w-nx; x=nx; }
    if (handle.includes('e')) { w=Math.max(MIN, cx-x); }
    if (handle.includes('n')) { const ny=Math.min(cy, y+h-MIN); h=y+h-ny; y=ny; }
    if (handle.includes('s')) { h=Math.max(MIN, cy-y); }

    const o = type==='zone' ? world.zones[index] : world.obstacles[index];
    o.x=x; o.y=y; o.w=w; o.h=h;
  }

  function _deleteSelected() {
    if (!selObj) return;
    const {type, index} = selObj;
    if (type === 'zone')     world.zones.splice(index, 1);
    if (type === 'obstacle') world.obstacles.splice(index, 1);
    if (type === 'target')   world.targets.splice(index, 1);
    if (type === 'wall')     world.walls.splice(index, 1);
    if (type === 'line')     world.lineTracks.splice(index, 1);
    selObj = selHandle = selDragRef = null;
    _syncSelDeleteBtn();
    draw();
  }

  // update CSS class ของ canvas สำหรับ cursor
  function _updateCursorClass(wx, wy) {
    if (!canvas) return;
    canvas.className = '';
    if (tool !== 'select') return;
    canvas.classList.add('tool-select');
    if (wx == null) return;

    // ตรวจ handle ก่อน
    if (selObj) {
      const h = _findHandle(selObj.type, selObj.index, wx, wy);
      if (h) { canvas.classList.add('resize-' + h); return; }
    }
    // ตรวจ hover object
    const hit = _findObjAt(wx, wy);
    if (hit) canvas.classList.add('hover');
  }

  // ── Coordinate helpers ─────────────────────────────────────
  function canvasXY(e) {
    const rect = canvas.getBoundingClientRect();
    return [
      (e.clientX - rect.left) / (rect.width  / canvas.width)  / C,
      (e.clientY - rect.top)  / (rect.height / canvas.height) / C,
    ];
  }
  function snapHalf(v) { return Math.round(v * 2) / 2; }
  function clampSnap(x, y) {
    return [
      Math.max(0.5, Math.min(COLS - 0.5, snapHalf(x))),
      Math.max(0.5, Math.min(ROWS - 0.5, snapHalf(y))),
    ];
  }
  function clampGrid(x, y) {
    return [
      Math.max(0, Math.min(COLS, Math.round(x))),
      Math.max(0, Math.min(ROWS, Math.round(y))),
    ];
  }

  // ── Event handlers ─────────────────────────────────────────
  function onMouseMove(e) {
    const [x, y] = canvasXY(e);
    if (tool === 'select') {
      const wx = x, wy = y;
      _updateCursorClass(wx, wy);

      if (selDragRef && selObj) {
        const dx = wx - selDragRef.startWx;
        const dy = wy - selDragRef.startWy;
        if (selHandle === 'move') {
          _moveObjDelta(selObj.type, selObj.index, dx, dy);
        } else {
          _resizeObjHandle(selObj.type, selObj.index, selHandle, wx, wy);
        }
        draw();
        return;
      }
      hoverObj = _findObjAt(wx, wy);
      mousePos = [wx, wy];
      draw();
      return;
    }

    mousePos = (tool === 'zone' || tool === 'obstacle') ? clampGrid(x, y) : clampSnap(x, y);
    draw();
  }

  function onMouseDown(e) {
    if (!mousePos && tool !== 'select') return;
    if (e.button !== 0) return;

    if (tool === 'select') {
      const [wx, wy] = canvasXY(e);

      // ตรวจ handle ก่อน
      if (selObj) {
        const h = _findHandle(selObj.type, selObj.index, wx, wy);
        if (h) {
          selHandle = h;
          selDragRef = { startWx: wx, startWy: wy, origData: _cloneObj(selObj.type, selObj.index) };
          return;
        }
      }

      // ตรวจ object
      const hit = _findObjAt(wx, wy);
      if (hit) {
        selObj = hit;
        selHandle = 'move';
        selDragRef = { startWx: wx, startWy: wy, origData: _cloneObj(hit.type, hit.index) };
        _syncSelDeleteBtn();
        draw();
        return;
      }

      // คลิกพื้นที่ว่าง → deselect
      selObj = null; selHandle = null; selDragRef = null;
      _syncSelDeleteBtn();
      draw();
      return;
    }

    if (tool === 'zone' || tool === 'obstacle') {
      const [x, y] = canvasXY(e);
      dragStart = clampGrid(x, y);
    }
  }

  function onMouseUp(e) {
    if (tool === 'select') {
      selHandle = null;
      selDragRef = null;
      return;
    }
    if (!dragStart || !mousePos) return;
    if (tool === 'zone' || tool === 'obstacle') {
      const [x1, y1] = dragStart, [x2, y2] = mousePos;
      const x = Math.min(x1,x2), y = Math.min(y1,y2);
      const w = Math.abs(x2-x1),  h = Math.abs(y2-y1);
      if (w >= 0.5 && h >= 0.5) {
        if (tool === 'zone') world.addZone(x, y, w, h, _zoneOpts());
        else                 world.addObstacle(x, y, w, h);
      }
      dragStart = null;
      draw();
    }
  }

  function onWindowMouseUp() {
    if (tool === 'select') { selHandle = null; selDragRef = null; return; }
    if (dragStart) { dragStart = null; draw(); }
  }

  function setStartDir(deg) {
    selectedDir = deg * Math.PI / 180;
    world.startDir = selectedDir;
    _syncDirButtons();
    draw();
  }

  function onCanvasClick(e) {
    if (!mousePos) return;
    if (tool === 'select') return; // handled by mousedown
    const [cx, cy] = mousePos;
    if (tool === 'start')  { world.startX=cx; world.startY=cy; world.startDir=selectedDir; draw(); return; }
    if (tool === 'target') { world.addTarget(cx,cy,0.28,'T'+(world.targets.length+1)); draw(); return; }
    if (tool === 'erase')  { _eraseAt(cx, cy); draw(); return; }
    if (tool === 'line' || tool === 'wall') { currentPath.push([cx,cy]); draw(); return; }
  }

  function _zoneOpts() {
    const type = document.getElementById('me-zone-type')?.value || 'zone';
    const COLOR = {
      zone:'rgba(100,200,100,0.35)', start:'rgba(100,180,255,0.40)',
      finish:'rgba(100,255,140,0.40)', danger:'rgba(255,100,100,0.40)',
      checkpoint:'rgba(203,166,247,0.40)', bonus:'rgba(249,226,175,0.40)',
    };
    return { type, color: COLOR[type] || COLOR.zone, label: type.toUpperCase() };
  }

  // ── Path management ────────────────────────────────────────
  function finishPath() {
    if (currentPath.length < 2) { currentPath = []; draw(); return; }
    if (tool === 'wall') {
      for (let i = 0; i < currentPath.length - 1; i++) {
        world.addWall(currentPath[i][0], currentPath[i][1], currentPath[i+1][0], currentPath[i+1][1]);
      }
    } else {
      world.lineTracks.push({ pts: [...currentPath], closed: false });
    }
    currentPath = [];
    draw();
  }

  function closePath() {
    if (tool === 'line' && currentPath.length >= 2) {
      world.lineTracks.push({ pts: [...currentPath], closed: true });
      currentPath = [];
    }
    draw();
  }

  function undoLast() {
    if (currentPath.length > 0)          currentPath.pop();
    else if (world.lineTracks.length > 0) world.lineTracks.pop();
    else if (world.walls.length > 0)      world.walls.pop();
    else if (world.targets.length > 0)    world.targets.pop();
    else if (world.obstacles.length > 0)  world.obstacles.pop();
    else if (world.zones.length > 0)      world.zones.pop();
    draw();
  }

  function clearAll() {
    const n = world.lineTracks.length + world.walls.length + world.zones.length +
              world.obstacles.length + world.targets.length + currentPath.length;
    if (n === 0) return;
    if (confirm('ล้างสนามทั้งหมด?')) {
      world.lineTracks=[]; world.walls=[]; world.zones=[];
      world.obstacles=[]; world.targets=[]; world.checkpoints=[];
      currentPath=[]; selObj=null; draw();
    }
  }

  // ── Erase ──────────────────────────────────────────────────
  function _eraseAt(x, y) {
    const R = 0.4;
    for (let i = world.targets.length-1; i>=0; i--) {
      const t=world.targets[i];
      if (Math.hypot(x-t.x,y-t.y)<R) { world.targets.splice(i,1); return; }
    }
    for (let i = world.walls.length-1; i>=0; i--) {
      const w=world.walls[i];
      if (World.distToSegment(x,y,w.x1,w.y1,w.x2,w.y2)<0.22) { world.walls.splice(i,1); return; }
    }
    for (let i = world.obstacles.length-1; i>=0; i--) {
      const o=world.obstacles[i];
      if (x>=o.x-R&&x<=o.x+o.w+R&&y>=o.y-R&&y<=o.y+o.h+R) { world.obstacles.splice(i,1); return; }
    }
    for (let i = world.zones.length-1; i>=0; i--) {
      const z=world.zones[i];
      if (x>=z.x&&x<=z.x+z.w&&y>=z.y&&y<=z.y+z.h) { world.zones.splice(i,1); return; }
    }
    for (let pi = world.lineTracks.length-1; pi>=0; pi--) {
      const p=world.lineTracks[pi];
      for (let i=0; i<p.pts.length-1; i++) {
        if (World.distToSegment(x,y,p.pts[i][0],p.pts[i][1],p.pts[i+1][0],p.pts[i+1][1])<0.18) {
          world.lineTracks.splice(pi,1); return;
        }
      }
    }
  }

  // ── Rendering ──────────────────────────────────────────────
  function draw() {
    if (!ctx || !world) return;
    const W = COLS*C, H = ROWS*C;

    ctx.fillStyle='#f8f8f0'; ctx.fillRect(0,0,W,H);

    // Grid
    ctx.strokeStyle='#deded4'; ctx.lineWidth=0.5;
    for (let r=0;r<=ROWS;r++){ctx.beginPath();ctx.moveTo(0,r*C);ctx.lineTo(W,r*C);ctx.stroke();}
    for (let c=0;c<=COLS;c++){ctx.beginPath();ctx.moveTo(c*C,0);ctx.lineTo(c*C,H);ctx.stroke();}
    ctx.fillStyle='rgba(80,80,70,0.18)';
    for (let r=0.5;r<ROWS;r+=0.5)
      for (let c=0.5;c<COLS;c+=0.5){ctx.beginPath();ctx.arc(c*C,r*C,1.3,0,Math.PI*2);ctx.fill();}

    // Zones
    for (let i=0; i<world.zones.length; i++) {
      const z = world.zones[i];
      ctx.fillStyle = z.color||'rgba(100,200,100,0.35)';
      ctx.fillRect(z.x*C,z.y*C,z.w*C,z.h*C);
      const isHov = hoverObj && hoverObj.type==='zone' && hoverObj.index===i;
      ctx.strokeStyle = isHov ? '#6699ff' : 'rgba(60,60,60,0.25)';
      ctx.lineWidth = isHov ? 2 : 1;
      ctx.strokeRect(z.x*C,z.y*C,z.w*C,z.h*C);
      if (z.label) {
        ctx.save();
        ctx.fillStyle='rgba(0,0,0,0.45)';
        ctx.font=`bold ${C*0.19}px 'Segoe UI',sans-serif`;
        ctx.textAlign='center'; ctx.textBaseline='middle';
        ctx.fillText(z.label,(z.x+z.w/2)*C,(z.y+z.h/2)*C);
        ctx.restore();
      }
    }

    // Obstacles
    for (let i=0; i<world.obstacles.length; i++) {
      const o = world.obstacles[i];
      const isHov = hoverObj && hoverObj.type==='obstacle' && hoverObj.index===i;
      ctx.fillStyle = isHov ? '#6a6a8a' : '#5a5a78';
      ctx.strokeStyle = '#40405a'; ctx.lineWidth=1.5;
      ctx.fillRect(o.x*C,o.y*C,o.w*C,o.h*C);
      ctx.strokeRect(o.x*C,o.y*C,o.w*C,o.h*C);
      ctx.save(); ctx.strokeStyle='rgba(255,255,255,0.12)'; ctx.lineWidth=1;
      ctx.beginPath();
      ctx.moveTo(o.x*C,o.y*C); ctx.lineTo((o.x+o.w)*C,(o.y+o.h)*C);
      ctx.moveTo((o.x+o.w)*C,o.y*C); ctx.lineTo(o.x*C,(o.y+o.h)*C);
      ctx.stroke(); ctx.restore();
    }

    // Drag preview (zone/obstacle draw)
    if (dragStart && mousePos && (tool==='zone'||tool==='obstacle')) {
      const [x1,y1]=dragStart,[x2,y2]=mousePos;
      const rx=Math.min(x1,x2)*C, ry=Math.min(y1,y2)*C;
      const rw=Math.abs(x2-x1)*C, rh=Math.abs(y2-y1)*C;
      ctx.fillStyle  =tool==='zone'?'rgba(100,200,100,0.18)':'rgba(90,90,180,0.28)';
      ctx.strokeStyle=tool==='zone'?'#5bbb5b':'#8080cc';
      ctx.lineWidth=1.5; ctx.setLineDash([5,3]);
      ctx.fillRect(rx,ry,rw,rh); ctx.strokeRect(rx,ry,rw,rh);
      ctx.setLineDash([]);
      if (rw>C*0.6&&rh>C*0.5) {
        ctx.save();
        ctx.fillStyle='rgba(0,0,0,0.5)';
        ctx.font=`${C*0.16}px monospace`;
        ctx.textAlign='center'; ctx.textBaseline='middle';
        ctx.fillText(`${(Math.abs(x2-x1)*30).toFixed(0)}×${(Math.abs(y2-y1)*30).toFixed(0)} cm`,
          rx+rw/2, ry+rh/2);
        ctx.restore();
      }
    }

    // Walls
    ctx.strokeStyle='#1a0840'; ctx.lineWidth=C*0.08; ctx.lineCap='round';
    for (let i=0; i<world.walls.length; i++) {
      const w = world.walls[i];
      const isHov = hoverObj && hoverObj.type==='wall' && hoverObj.index===i;
      ctx.strokeStyle = isHov ? '#6644cc' : '#1a0840';
      ctx.lineWidth   = isHov ? C*0.12 : C*0.08;
      ctx.beginPath(); ctx.moveTo(w.x1*C,w.y1*C); ctx.lineTo(w.x2*C,w.y2*C); ctx.stroke();
    }

    // Line tracks
    ctx.strokeStyle='#1a1a1a'; ctx.lineWidth=C*0.13; ctx.lineJoin='round'; ctx.lineCap='round';
    for (let i=0; i<world.lineTracks.length; i++) {
      const p = world.lineTracks[i];
      if (!p.pts||p.pts.length<2) continue;
      const isHov = hoverObj && hoverObj.type==='line' && hoverObj.index===i;
      ctx.strokeStyle = isHov ? '#4466ff' : '#1a1a1a';
      ctx.lineWidth   = isHov ? C*0.17 : C*0.13;
      ctx.beginPath(); ctx.moveTo(p.pts[0][0]*C,p.pts[0][1]*C);
      for (let j=1;j<p.pts.length;j++) ctx.lineTo(p.pts[j][0]*C,p.pts[j][1]*C);
      if (p.closed) ctx.closePath(); ctx.stroke();
    }

    // Current path preview (draw tools)
    if (tool==='line'||tool==='wall') {
      const isWall=tool==='wall';
      const clr=isWall?'rgba(255,170,50,0.85)':'rgba(68,136,255,0.85)';
      const preview=(mousePos&&currentPath.length>0)?[...currentPath,mousePos]:currentPath;
      if (preview.length>=1) {
        ctx.strokeStyle=clr; ctx.lineWidth=C*0.13;
        ctx.setLineDash([C*0.18,C*0.09]);
        ctx.beginPath(); ctx.moveTo(preview[0][0]*C,preview[0][1]*C);
        for (let i=1;i<preview.length;i++) ctx.lineTo(preview[i][0]*C,preview[i][1]*C);
        ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.fillStyle=isWall?'#ffaa22':'#4488ff';
      for (const [px,py] of currentPath){ctx.beginPath();ctx.arc(px*C,py*C,4.5,0,Math.PI*2);ctx.fill();}
    }

    // Targets
    for (let i=0; i<world.targets.length; i++) {
      const t = world.targets[i];
      const isHov = hoverObj && hoverObj.type==='target' && hoverObj.index===i;
      ctx.fillStyle=isHov?'rgba(249,226,175,0.75)':'rgba(249,226,175,0.55)';
      ctx.strokeStyle='#f9e2af'; ctx.lineWidth=2;
      ctx.beginPath(); ctx.arc(t.x*C,t.y*C,t.r*C,0,Math.PI*2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle='#f9e2af'; ctx.lineWidth=1;
      ctx.beginPath();
      ctx.moveTo((t.x-t.r*0.55)*C,t.y*C); ctx.lineTo((t.x+t.r*0.55)*C,t.y*C);
      ctx.moveTo(t.x*C,(t.y-t.r*0.55)*C); ctx.lineTo(t.x*C,(t.y+t.r*0.55)*C);
      ctx.stroke();
      if (t.label) {
        ctx.save(); ctx.fillStyle='#f9e2af';
        ctx.font=`bold ${C*0.18}px sans-serif`;
        ctx.textAlign='center'; ctx.textBaseline='top';
        ctx.fillText(t.label,t.x*C,(t.y+t.r+0.05)*C); ctx.restore();
      }
    }

    // Cursor dot (non-select tools)
    if (mousePos && tool !== 'select') {
      const COL={line:'rgba(68,136,255,0.55)',wall:'rgba(255,170,50,0.60)',
        zone:'rgba(100,220,100,0.60)',obstacle:'rgba(130,130,220,0.60)',
        target:'rgba(249,226,175,0.75)',erase:'rgba(243,139,168,0.60)',start:'rgba(243,139,168,0.60)'};
      ctx.fillStyle=COL[tool]||'rgba(120,120,120,0.4)';
      ctx.beginPath(); ctx.arc(mousePos[0]*C,mousePos[1]*C,5.5,0,Math.PI*2); ctx.fill();
    }

    // ── Selection overlay ──────────────────────────────────
    if (selObj) _drawSelectionOverlay();

    // Start arrow
    _drawArrow(world.startX, world.startY, world.startDir, '#f38ba8', 1.0);
    if (mousePos && tool==='start') _drawArrow(mousePos[0],mousePos[1],selectedDir,'#f38ba8',0.38);
  }

  function _drawSelectionOverlay() {
    if (!selObj) return;
    const {type, index} = selObj;

    // dashed border เฉพาะ box types
    const b = _getObjBounds(type, index);
    if (b) {
      ctx.save();
      ctx.strokeStyle = 'rgba(100,149,255,0.9)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(b.x*C - 3, b.y*C - 3, b.w*C + 6, b.h*C + 6);
      ctx.setLineDash([]);

      // size label
      if (b.w > 0.5 && b.h > 0.5) {
        const label = `${(b.w*30).toFixed(0)}×${(b.h*30).toFixed(0)} cm`;
        ctx.fillStyle = 'rgba(100,149,255,0.85)';
        ctx.font = `${C*0.15}px monospace`;
        ctx.textAlign = 'center';
        ctx.fillText(label, (b.x+b.w/2)*C, b.y*C - 7);
      }

      // Resize handles
      const handles = _getHandles(type, index);
      for (const h of handles) {
        const hs = 5;
        ctx.fillStyle   = 'rgba(255,255,255,0.92)';
        ctx.strokeStyle = 'rgba(100,149,255,0.9)';
        ctx.lineWidth   = 1.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.rect(h.wx*C - hs, h.wy*C - hs, hs*2, hs*2);
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    } else if (type === 'target') {
      const t = world.targets[index];
      ctx.save();
      ctx.strokeStyle = 'rgba(100,149,255,0.9)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(t.x*C, t.y*C, (t.r + 0.12)*C, 0, Math.PI*2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    } else if (type === 'wall' || type === 'line') {
      // highlight selected line/wall
      const obj = type==='wall' ? world.walls[index] : null;
      ctx.save();
      ctx.strokeStyle = 'rgba(100,200,255,0.7)';
      ctx.lineWidth   = C * 0.08 + 4;
      ctx.lineCap     = 'round';
      ctx.globalAlpha = 0.3;
      if (type === 'wall') {
        ctx.beginPath();
        ctx.moveTo(obj.x1*C, obj.y1*C);
        ctx.lineTo(obj.x2*C, obj.y2*C);
        ctx.stroke();
      } else {
        const p = world.lineTracks[index];
        if (p && p.pts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(p.pts[0][0]*C, p.pts[0][1]*C);
          for (let i=1; i<p.pts.length; i++) ctx.lineTo(p.pts[i][0]*C, p.pts[i][1]*C);
          if (p.closed) ctx.closePath();
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  function _drawArrow(x,y,dir,color,alpha) {
    ctx.save(); ctx.globalAlpha=alpha; ctx.translate(x*C,y*C); ctx.rotate(dir);
    ctx.fillStyle=color;
    ctx.beginPath(); ctx.moveTo(C*0.32,0); ctx.lineTo(-C*0.14,-C*0.2); ctx.lineTo(-C*0.14,C*0.2);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,0.6)'; ctx.lineWidth=1.5; ctx.stroke();
    ctx.restore();
  }

  // ── Save ───────────────────────────────────────────────────
  function saveMap() {
    if ((tool==='line'||tool==='wall') && currentPath.length>=2) finishPath();
    const n=world.lineTracks.length+world.walls.length+world.zones.length+
            world.obstacles.length+world.targets.length;
    if (n===0) { alert('ยังไม่ได้วาดอะไรเลย — วาดอย่างน้อย 1 อย่างก่อนบันทึก'); return; }

    const rawName=document.getElementById('map-name-input').value.trim();
    const name=rawName||('สนาม '+(Object.keys(CUSTOM_TRACKS).length+1));
    let key=editingKey;
    if (!key) {
      const saved=JSON.parse(localStorage.getItem('razorCustomMaps')||'{}');
      key=Object.entries(saved).find(([,v])=>v.name===name)?.[0]||('custom_'+Date.now());
    }
    world.startDir = selectedDir;
    const saveData={
      _isWorld:true, name, cols:COLS, rows:ROWS,
      walls:JSON.parse(JSON.stringify(world.walls)),
      zones:JSON.parse(JSON.stringify(world.zones)),
      obstacles:JSON.parse(JSON.stringify(world.obstacles)).filter(o => !o._kicked),
      targets:JSON.parse(JSON.stringify(world.targets)),
      checkpoints:JSON.parse(JSON.stringify(world.checkpoints)),
      lineTracks:JSON.parse(JSON.stringify(world.lineTracks)),
      startX:world.startX, startY:world.startY, startDir:world.startDir,
    };
    CUSTOM_TRACKS[key]=saveData;
    const saved=JSON.parse(localStorage.getItem('razorCustomMaps')||'{}');
    saved[key]=saveData;
    localStorage.setItem('razorCustomMaps',JSON.stringify(saved));
    refreshMapSelect();
    document.getElementById('map-select').value=key;
    sim.setMap(key); sim.reset(); sim.draw();
    close();
  }

  // ── Delete map ─────────────────────────────────────────────
  function deleteMap(key) {
    const mapName = CUSTOM_TRACKS[key]?.name || key;
    if (!confirm(`ลบสนาม "${mapName}" ออก?\nไม่สามารถกู้คืนได้`)) return;
    delete CUSTOM_TRACKS[key];
    const saved=JSON.parse(localStorage.getItem('razorCustomMaps')||'{}');
    delete saved[key]; localStorage.setItem('razorCustomMaps',JSON.stringify(saved));
    if (editingKey===key) { editingKey=null; resetState(); }
    const sel=document.getElementById('map-select');
    if (sel.value===key) { sel.value='empty'; sim.setMap('empty'); sim.reset(); sim.draw(); }
    refreshMapSelect(); refreshSavedList();
  }

  // ── Saved-map list ─────────────────────────────────────────
  function refreshSavedList() {
    const list=document.getElementById('me-saved-list');
    if (!list) return; list.innerHTML='';
    const entries=Object.entries(JSON.parse(localStorage.getItem('razorCustomMaps')||'{}'));
    if (entries.length===0) {
      const el=document.createElement('div');
      el.className='me-empty'; el.textContent='ยังไม่มีสนามที่บันทึก';
      list.appendChild(el); return;
    }
    for (const [key,saved] of entries) {
      const row=document.createElement('div');
      row.className='me-saved-row'+(editingKey===key?' editing':'');
      row.title=saved.name||'ไม่มีชื่อ';

      const badge=document.createElement('span');
      badge.className='me-type-badge';
      badge.textContent=saved._isWorld?'W':'L';
      badge.title=saved._isWorld?'World Map (มี walls/zones)':'Line Track';

      const lbl=document.createElement('span');
      lbl.className='me-saved-name'; lbl.textContent=saved.name||'ไม่มีชื่อ';
      lbl.onclick=()=>{
        editingKey=key; loadFromSaved(CUSTOM_TRACKS[key]||saved);
        document.getElementById('map-name-input').value=saved.name||'';
        refreshSavedList(); draw();
      };

      const del=document.createElement('button');
      del.className='me-del-btn'; del.textContent='✕'; del.title='ลบสนามนี้';
      del.onclick=e=>{e.stopPropagation();deleteMap(key);};

      row.appendChild(badge); row.appendChild(lbl); row.appendChild(del);
      list.appendChild(row);
    }
  }

  // ── Export / Import JSON ───────────────────────────────────
  function exportJSON() {
    if (!world) return;
    const name=document.getElementById('map-name-input').value.trim()||'map';
    const data={_isWorld:true,name,cols:COLS,rows:ROWS,
      walls:world.walls,zones:world.zones,obstacles:world.obstacles,
      targets:world.targets,checkpoints:world.checkpoints,lineTracks:world.lineTracks,
      startX:world.startX,startY:world.startY,startDir:world.startDir};
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob); a.download=name+'.json'; a.click();
    URL.revokeObjectURL(a.href);
  }

  function importJSON() {
    const input=document.createElement('input');
    input.type='file'; input.accept='.json';
    input.onchange=async e=>{
      const file=e.target.files[0]; if (!file) return;
      try {
        const data=JSON.parse(await file.text());
        world=World.fromJSON(data);
        selectedDir = world.startDir ?? 0;
        document.getElementById('map-name-input').value=data.name||'';
        currentPath=[]; _syncDirButtons(); refreshSavedList(); draw();
      } catch(err) { alert('ไฟล์ JSON ไม่ถูกต้อง: '+err.message); }
    };
    input.click();
  }

  return {
    open, close, saveMap, setTool, setStartDir,
    finishPath, closePath, undoLast, clearAll,
    deleteSelected: _deleteSelected,
    refreshSavedList, exportJSON, importJSON,
    endPath: finishPath,
  };
})();
