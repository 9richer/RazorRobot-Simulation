/* ============================================================
 *  DebugPanel.js — Real-time Debug Overlay
 *
 *  แสดง:
 *  • FPS counter
 *  • Robot state (x, y, dir, speed)
 *  • Virtual sensor values (gyro, encoder, TOF, color)
 *  • Raycast visualization (TOF beams)
 *  • Path trail visualization
 *
 *  เปิด/ปิดด้วย: DebugPanel.toggle()
 * ============================================================ */

class DebugPanel {

  constructor(sim) {
    this.sim     = sim;
    this.enabled = false;
    this.showRaycasts = false;
    this.showSensorDots = true;

    // FPS tracking
    this._fps      = 0;
    this._frames   = 0;
    this._lastFpsMs = performance.now();

    // สร้าง panel DOM
    this._panel = this._createPanel();
    document.body.appendChild(this._panel);
  }

  // ── UI ───────────────────────────────────────────────────
  _createPanel() {
    const el = document.createElement('div');
    el.id = 'debug-panel';
    el.innerHTML = `
      <div class="dbg-header">
        🔧 Debug
        <button onclick="debugPanel?.toggle()" class="dbg-close">✕</button>
      </div>
      <div id="dbg-fps"     class="dbg-row"></div>
      <div class="dbg-sep">Robot State</div>
      <div id="dbg-pos"     class="dbg-row"></div>
      <div id="dbg-dir"     class="dbg-row"></div>
      <div id="dbg-speed"   class="dbg-row"></div>
      <div id="dbg-motors"  class="dbg-row"></div>
      <div class="dbg-sep">Virtual Sensors</div>
      <div id="dbg-gyro"    class="dbg-row"></div>
      <div id="dbg-encoder" class="dbg-row"></div>
      <div id="dbg-tof"     class="dbg-row"></div>
      <div id="dbg-color"   class="dbg-row"></div>
      <div class="dbg-sep">Options</div>
      <label class="dbg-row dbg-check">
        <input type="checkbox" id="dbg-show-rays" onchange="debugPanel?._onToggleRays(this)">
        แสดง TOF beams
      </label>
      <label class="dbg-row dbg-check">
        <input type="checkbox" id="dbg-show-trail" onchange="debugPanel?._onToggleTrail(this)" checked>
        แสดง trail
      </label>
    `;
    return el;
  }

  toggle() {
    this.enabled = !this.enabled;
    this._panel.style.display = this.enabled ? 'flex' : 'none';
  }

  _onToggleRays(el)  { this.showRaycasts   = el.checked; }
  _onToggleTrail(el) { this.sim.showTrail  = el.checked; }

  // ── Update data ───────────────────────────────────────────
  update(nowMs = performance.now()) {
    if (!this.enabled) return;

    // FPS
    this._frames++;
    if (nowMs - this._lastFpsMs >= 500) {
      this._fps = Math.round(this._frames * 1000 / (nowMs - this._lastFpsMs));
      this._frames = 0;
      this._lastFpsMs = nowMs;
    }

    const s = this.sim._state;
    const ph = this.sim.physics;
    const hub = this.sim.sensors;
    const snap = hub ? hub.snapshot(s, nowMs) : null;

    this._set('dbg-fps',     `FPS: ${this._fps}`);
    this._set('dbg-pos',     `X: ${s.x.toFixed(2)}  Y: ${s.y.toFixed(2)}`);
    this._set('dbg-dir',     `Dir: ${(s.dir * 180 / Math.PI).toFixed(1)}°`);
    this._set('dbg-speed',   `Speed: ${ph ? ph.speedCmPerSec.toFixed(1) : '—'} cm/s`);
    this._set('dbg-motors',  `L: ${s.m1.toFixed(0)}%  R: ${s.m2.toFixed(0)}%`);

    // แสดงเซ็นเซอร์แบบ dynamic — รองรับเซ็นเซอร์ที่เพิ่มในอนาคตโดยไม่ต้องแก้ที่นี่
    if (snap) {
      // เซ็นเซอร์หลัก (ถ้ามี)
      if (snap.gyro_deg !== undefined)  this._set('dbg-gyro',    `Gyro: ${snap.gyro_deg}°`);
      if (snap.enc_left !== undefined)  this._set('dbg-encoder', `Enc L:${snap.enc_left} R:${snap.enc_right} (${snap.dist_cm}cm)`);
      if (snap.tof_front !== undefined) this._set('dbg-tof',     `TOF F:${snap.tof_front} L:${snap.tof_left} R:${snap.tof_right} cm`);
      if (snap.color !== undefined)     this._set('dbg-color',   `Color: ${snap.color}`);

      // เซ็นเซอร์เพิ่มเติม (แสดงอัตโนมัติใน dbg-extra ถ้ามี)
      const knownKeys = new Set(['gyro_deg','enc_left','enc_right','dist_cm','tof_front','tof_left','tof_right','color']);
      const extra = Object.entries(snap).filter(([k]) => !knownKeys.has(k));
      if (extra.length > 0) {
        this._set('dbg-extra', extra.map(([k,v]) => `${k}: ${v}`).join('  '));
      }
    }
  }

  _set(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  // ── Canvas overlay rendering ──────────────────────────────
  /**
   * เรียกหลัง sim.draw() เพื่อวาด overlay
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} C - cell size (px)
   */
  drawOverlay(ctx, C) {
    if (!this.enabled) return;

    const s = this.sim._state;
    const nowMs = performance.now();

    // วาด raycast beams (TOF visualization)
    if (this.showRaycasts && this.sim.raycaster) {
      this._drawRaycasts(ctx, C, s, nowMs);
    }

    // วาด robot heading indicator (extended)
    this._drawHeadingLine(ctx, C, s);

    // วาด sensor positions (TOF sensor locations)
    this._drawTOFPositions(ctx, C, s);
  }

  _drawRaycasts(ctx, C, s, nowMs) {
    const hub = this.sim.sensors;
    if (!hub) return;

    const configs = [
      { sensor: hub.tofFront, color: 'rgba(255,200,50,0.7)',  angleOff:  0          },
      { sensor: hub.tofLeft,  color: 'rgba(100,200,255,0.7)', angleOff: -Math.PI/2  },
      { sensor: hub.tofRight, color: 'rgba(100,255,160,0.7)', angleOff:  Math.PI/2  },
      { sensor: hub.tofBack,  color: 'rgba(255,100,100,0.7)', angleOff:  Math.PI    },
    ];

    for (const { sensor, color, angleOff } of configs) {
      const angle = s.dir + angleOff;
      const result = this.sim.raycaster.cast(s.x, s.y, angle);

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth   = 1.5;
      ctx.setLineDash([C * 0.05, C * 0.05]);
      ctx.beginPath();
      ctx.moveTo(s.x * C, s.y * C);
      ctx.lineTo(result.endX * C, result.endY * C);
      ctx.stroke();
      ctx.setLineDash([]);

      // วาด hit point
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(result.endX * C, result.endY * C, 4, 0, Math.PI * 2);
      ctx.fill();

      // แสดงระยะ (cm)
      ctx.fillStyle = 'white';
      ctx.font = '10px monospace';
      ctx.fillText(
        result.distCm.toFixed(0) + 'cm',
        result.endX * C + 6,
        result.endY * C + 4
      );
      ctx.restore();
    }
  }

  _drawHeadingLine(ctx, C, s) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth   = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(s.x * C, s.y * C);
    ctx.lineTo(
      (s.x + Math.cos(s.dir) * 0.8) * C,
      (s.y + Math.sin(s.dir) * 0.8) * C
    );
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawTOFPositions(ctx, C, s) {
    const configs = [
      { a:  0,         color: 'rgba(255,200,50,0.9)'  },
      { a: -Math.PI/2, color: 'rgba(100,200,255,0.9)' },
      { a:  Math.PI/2, color: 'rgba(100,255,160,0.9)' },
    ];
    for (const { a, color } of configs) {
      const sx = s.x + 0.38 * Math.cos(s.dir + a);
      const sy = s.y + 0.38 * Math.sin(s.dir + a);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(sx * C, sy * C, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
