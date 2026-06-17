/* ============================================================
 *  World.js — Robot World State
 *  ออกแบบให้รองรับ: walls, zones, obstacles, targets, checkpoints
 *
 *  หน่วยทั้งหมดเป็น "grid cell" (1 cell = 30 cm จริง)
 *  เช่น x=1.5, y=2.0 = กึ่งกลางช่องที่ (1,2)
 * ============================================================ */

class World {

  // ── Factory: สร้าง World ว่างๆ ────────────────────────────
  constructor(cols = 8, rows = 4) {
    this.COLS = cols;
    this.ROWS = rows;

    /* walls   : เส้นกำแพง (line segment)
     * [{x1,y1,x2,y2, thickness}]
     * thickness ค่า default = 0.07 cell ≈ 2 cm */
    this.walls = [];

    /* zones   : พื้นที่สีหรือ mission zone (AABB)
     * [{x,y,w,h, color, type, label, id}]
     * type: 'zone'|'start'|'finish'|'danger'|'checkpoint'|'bonus' */
    this.zones = [];

    /* obstacles : สิ่งกีดขวาง ทึบ (AABB rectangle)
     * [{x,y,w,h, color}] */
    this.obstacles = [];

    /* targets  : จุดหมายที่หุ่นต้องไปแตะ (circle)
     * [{x,y, r, id, label, reached}] */
    this.targets = [];

    /* checkpoints : ลำดับ checkpoint (circle)
     * [{x,y, r, order, reached}] */
    this.checkpoints = [];

    /* lineTracks : เส้น line following (path ของเส้นดำ)
     * [{pts:[[x,y],...], closed:bool}]  ← format เดิมจาก sim.js */
    this.lineTracks = [];

    /* จุดเริ่มต้นหุ่น */
    this.startX   = cols / 2;
    this.startY   = rows / 2;
    this.startDir = 0;         // เรเดียน
  }

  // ── Line Tracks ────────────────────────────────────────────
  addLineTrack(pts, closed = false) {
    this.lineTracks.push({ pts: pts.map(p => [...p]), closed });
    return this;
  }

  // ── Walls ──────────────────────────────────────────────────
  addWall(x1, y1, x2, y2, thickness = 0.07) {
    this.walls.push({ x1, y1, x2, y2, thickness });
    return this;
  }

  /** เพิ่มกำแพงเป็น rectangle outline (4 ด้าน) */
  addWallRect(x, y, w, h, thickness = 0.07) {
    this.addWall(x,   y,   x+w, y,   thickness);
    this.addWall(x+w, y,   x+w, y+h, thickness);
    this.addWall(x+w, y+h, x,   y+h, thickness);
    this.addWall(x,   y+h, x,   y,   thickness);
    return this;
  }

  /** เพิ่มกำแพงรอบสนามทั้งหมด */
  addBoundaryWalls(thickness = 0.07) {
    return this.addWallRect(0, 0, this.COLS, this.ROWS, thickness);
  }

  // ── Zones ──────────────────────────────────────────────────
  addZone(x, y, w, h, options = {}) {
    this.zones.push({
      x, y, w, h,
      color : options.color || 'rgba(100,200,100,0.35)',
      type  : options.type  || 'zone',
      label : options.label || '',
      id    : options.id    || ('zone_' + this.zones.length),
    });
    return this;
  }

  addStartZone(x, y, w, h)  { return this.addZone(x, y, w, h, { color:'rgba(100,180,255,0.4)', type:'start',  label:'START' }); }
  addFinishZone(x, y, w, h) { return this.addZone(x, y, w, h, { color:'rgba(100,255,140,0.4)', type:'finish', label:'FINISH'}); }
  addDangerZone(x, y, w, h) { return this.addZone(x, y, w, h, { color:'rgba(255,100,100,0.4)', type:'danger', label:'DANGER'}); }

  // ── Obstacles ──────────────────────────────────────────────
  addObstacle(x, y, w, h, color = '#888') {
    this.obstacles.push({ x, y, w, h, color });
    return this;
  }

  // ── Targets ────────────────────────────────────────────────
  addTarget(x, y, r = 0.25, label = '') {
    this.targets.push({ x, y, r, label, reached: false, id: 'target_' + this.targets.length });
    return this;
  }

  addCheckpoint(x, y, r = 0.3, order = null) {
    const cp = { x, y, r, reached: false, order: order ?? this.checkpoints.length };
    this.checkpoints.push(cp);
    this.checkpoints.sort((a, b) => a.order - b.order);
    return this;
  }

  // ── Queries ────────────────────────────────────────────────
  /** ตรวจว่าจุด (x,y) อยู่ใน zone ประเภทไหน */
  getZoneAt(x, y) {
    for (const z of this.zones) {
      if (x >= z.x && x <= z.x+z.w && y >= z.y && y <= z.y+z.h) return z;
    }
    return null;
  }

  /** ตรวจว่า (x,y) อยู่บน line track ไหม */
  isOnLine(x, y, lineWidth = 0.12) {
    for (const p of this.lineTracks) {
      const pts = p.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        if (World.distToSegment(x, y, pts[i][0], pts[i][1], pts[i+1][0], pts[i+1][1]) < lineWidth)
          return true;
      }
      if (p.closed && pts.length > 1) {
        const last = pts[pts.length-1], first = pts[0];
        if (World.distToSegment(x, y, last[0], last[1], first[0], first[1]) < lineWidth)
          return true;
      }
    }
    return false;
  }

  /** ตรวจ target/checkpoint collisions — คืน list ที่ถูก reach */
  checkReach(x, y) {
    const reached = [];
    for (const t of this.targets) {
      if (!t.reached && Math.hypot(x - t.x, y - t.y) < t.r) {
        t.reached = true;
        reached.push({ type: 'target', item: t });
      }
    }
    // checkpoint ต้องเรียงตามลำดับ
    const nextCp = this.checkpoints.find(c => !c.reached);
    if (nextCp && Math.hypot(x - nextCp.x, y - nextCp.y) < nextCp.r) {
      nextCp.reached = true;
      reached.push({ type: 'checkpoint', item: nextCp });
    }
    return reached;
  }

  /** reset ค่า reached ทั้งหมด */
  resetMission() {
    this.targets.forEach(t => (t.reached = false));
    this.checkpoints.forEach(c => (c.reached = false));
  }

  // ── Import / Export ────────────────────────────────────────
  toJSON() {
    return JSON.stringify({
      cols: this.COLS, rows: this.ROWS,
      walls: this.walls, zones: this.zones,
      obstacles: this.obstacles, targets: this.targets,
      checkpoints: this.checkpoints, lineTracks: this.lineTracks,
      startX: this.startX, startY: this.startY, startDir: this.startDir,
    }, null, 2);
  }

  static fromJSON(json) {
    // deep-clone — กัน kickF/kickB mutate array ใน CUSTOM_TRACKS โดยตรง
    const d = typeof json === 'string' ? JSON.parse(json) : JSON.parse(JSON.stringify(json));
    const w = new World(d.cols ?? 8, d.rows ?? 4);
    Object.assign(w, {
      walls: d.walls || [], zones: d.zones || [],
      obstacles: d.obstacles || [], targets: d.targets || [],
      checkpoints: d.checkpoints || [], lineTracks: d.lineTracks || [],
      startX: d.startX ?? w.COLS/2, startY: d.startY ?? w.ROWS/2,
      startDir: d.startDir ?? 0,
    });
    return w;
  }

  // ── Static helpers ─────────────────────────────────────────
  static distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx-ax, dy = by-ay;
    const len2 = dx*dx + dy*dy;
    if (len2 === 0) return Math.hypot(px-ax, py-ay);
    const t = Math.max(0, Math.min(1, ((px-ax)*dx + (py-ay)*dy) / len2));
    return Math.hypot(px - (ax+t*dx), py - (ay+t*dy));
  }

  /** สร้าง World จาก track format เดิม (compatibility กับ sim.js เก่า) */
  static fromLegacyTrack(track, cols = 8, rows = 4) {
    const w = new World(cols, rows);
    w.startX   = track.startX   ?? cols/2;
    w.startY   = track.startY   ?? rows/2;
    w.startDir = track.startDir ?? 0;

    if (track.paths) {
      for (const p of track.paths) w.lineTracks.push(p);
    } else if (track.pts) {
      w.lineTracks.push({ pts: track.pts, closed: track.closed ?? false });
    }
    return w;
  }
}
