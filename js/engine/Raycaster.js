/* ============================================================
 *  Raycaster.js — Ray vs World Intersection
 *
 *  ใช้จำลองเซ็นเซอร์ระยะทาง:
 *  • Ultrasonic (HC-SR04)
 *  • Time-of-Flight (VL53L0X)
 *  • LiDAR (360° scan)
 *
 *  ทุก method คืนค่าเป็น cell units
 *  แปลง → cm: dist * 30
 *  แปลง → mm: dist * 300
 * ============================================================ */

class Raycaster {

  /**
   * @param {World} world
   * @param {number} maxDist - ระยะสูงสุด (cell units, default 10 = 3 m)
   */
  constructor(world, maxDist = 10) {
    this.world   = world;
    this.maxDist = maxDist;
  }

  // ── Primary: cast ray from point at angle ──────────────────
  /**
   * ยิง ray จาก (ox,oy) ในทิศ angle (rad)
   * @returns {Object} { dist, hitType, hitWall, hitObs }
   *   dist: ระยะถึง hit ครั้งแรก (cell units), ถ้าไม่ hit = maxDist
   *   hitType: 'wall'|'obstacle'|'boundary'|null
   */
  cast(ox, oy, angle) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let minDist = this.maxDist;
    let hitType = null;
    let hitWall = null;
    let hitObs  = null;

    // ── ตรวจ wall segments ─────────────────────────────────
    for (const wall of this.world.walls) {
      const d = Raycaster._raySegmentDist(ox, oy, dx, dy, wall.x1, wall.y1, wall.x2, wall.y2);
      if (d !== null && d < minDist) {
        minDist = d; hitType = 'wall'; hitWall = wall;
      }
    }

    // ── ตรวจ obstacles (AABB → 4 edges) ───────────────────
    for (const obs of this.world.obstacles) {
      const edges = [
        [obs.x,       obs.y,       obs.x+obs.w, obs.y      ],
        [obs.x+obs.w, obs.y,       obs.x+obs.w, obs.y+obs.h],
        [obs.x+obs.w, obs.y+obs.h, obs.x,       obs.y+obs.h],
        [obs.x,       obs.y+obs.h, obs.x,       obs.y      ],
      ];
      for (const [x1, y1, x2, y2] of edges) {
        const d = Raycaster._raySegmentDist(ox, oy, dx, dy, x1, y1, x2, y2);
        if (d !== null && d < minDist) {
          minDist = d; hitType = 'obstacle'; hitObs = obs;
        }
      }
    }

    // ── ตรวจ boundary ──────────────────────────────────────
    const bDist = this._boundaryDist(ox, oy, dx, dy);
    if (bDist < minDist) {
      minDist = bDist; hitType = 'boundary';
    }

    return {
      dist    : minDist,
      distCm  : minDist * 30,
      distMm  : minDist * 300,
      hitType,
      hitWall,
      hitObs,
      endX    : ox + dx * minDist,
      endY    : oy + dy * minDist,
    };
  }

  // ── Multi-angle scan (LiDAR / sonar sweep) ────────────────
  /**
   * สแกน 360° (หรือช่วงที่กำหนด)
   * @param {number} ox, oy   - ตำแหน่งหุ่น
   * @param {number} baseDir  - ทิศหุ่น (rad)
   * @param {Object} opts     - {startAngle, endAngle, steps}
   * @returns {Array} [{angle, dist, distCm, hitType, endX, endY}]
   */
  scan(ox, oy, baseDir, opts = {}) {
    const start = opts.startAngle ?? -Math.PI;
    const end   = opts.endAngle   ??  Math.PI;
    const steps = opts.steps      ?? 72;          // 72 → 5° ต่อ step

    const results = [];
    for (let i = 0; i < steps; i++) {
      const a = start + (end - start) * (i / steps);
      const hit = this.cast(ox, oy, baseDir + a);
      results.push({ angle: a, ...hit });
    }
    return results;
  }

  // ── Single direction sensors ───────────────────────────────
  /** ระยะหน้า (TOF front) */
  front(ox, oy, dir)  { return this.cast(ox, oy, dir); }
  /** ระยะซ้าย (TOF left, offset -90°) */
  left(ox, oy, dir)   { return this.cast(ox, oy, dir - Math.PI/2); }
  /** ระยะขวา (TOF right, offset +90°) */
  right(ox, oy, dir)  { return this.cast(ox, oy, dir + Math.PI/2); }
  /** ระยะหลัง */
  back(ox, oy, dir)   { return this.cast(ox, oy, dir + Math.PI); }

  // ── Helpers ────────────────────────────────────────────────
  _boundaryDist(ox, oy, dx, dy) {
    const { COLS, ROWS } = this.world;
    const hits = [];

    // ตรวจ boundary ทั้ง 4 ด้าน
    const edges = [
      [0, 0, COLS, 0],        // top
      [COLS, 0, COLS, ROWS],  // right
      [COLS, ROWS, 0, ROWS],  // bottom
      [0, ROWS, 0, 0],        // left
    ];
    for (const [x1, y1, x2, y2] of edges) {
      const d = Raycaster._raySegmentDist(ox, oy, dx, dy, x1, y1, x2, y2);
      if (d !== null) hits.push(d);
    }
    return hits.length > 0 ? Math.min(...hits) : this.maxDist;
  }

  // ── Math: ray vs line segment ──────────────────────────────
  /**
   * คืนระยะที่ ray ชน segment (หรือ null ถ้าไม่ชน)
   * Ray: P = O + t*(dx,dy),  t >= 0
   * Seg: Q = A + s*(B-A),    0 <= s <= 1
   */
  static _raySegmentDist(ox, oy, dx, dy, x1, y1, x2, y2) {
    const ex = x2-x1, ey = y2-y1;
    const cross = dx*ey - dy*ex;
    if (Math.abs(cross) < 1e-10) return null; // parallel / collinear
    const t = ((x1-ox)*ey - (y1-oy)*ex) / cross;
    const s = ((x1-ox)*dy - (y1-oy)*dx) / cross;
    if (t >= 0.001 && s >= 0 && s <= 1) return t;
    return null;
  }

  /** ทดสอบ intersection สำหรับ circle vs segment (ใช้ debug) */
  static circleIntersectsSegment(cx, cy, r, x1, y1, x2, y2) {
    const dx = x2-x1, dy = y2-y1;
    const len2 = dx*dx + dy*dy;
    if (len2 === 0) return Math.hypot(cx-x1, cy-y1) < r;
    const t = Math.max(0, Math.min(1, ((cx-x1)*dx + (cy-y1)*dy) / len2));
    return Math.hypot(cx - (x1+t*dx), cy - (y1+t*dy)) < r;
  }
}
