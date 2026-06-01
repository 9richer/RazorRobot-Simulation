/* ============================================================
 *  robot-placement.js — ลาก/วางหุ่นบน canvas + ควบคุมทิศองศา
 *
 *  ใช้งาน:
 *    const rp = initRobotPlacement(sim);
 *    rp.sync();   // อัปเดต input จาก sim._state.dir
 * ============================================================ */

function initRobotPlacement(sim) {

  const cv  = document.getElementById('sim-canvas');
  const inp = document.getElementById('inp-dir');
  let dragging = false;

  // ── นิยามองศา ──────────────────────────────────────────────
  //   0°  = หน้าขึ้น (เหนือ)   ← default สนาม
  //  90°  = หน้าขวา
  // 180°  = หน้าลง
  // 270°  = หน้าซ้าย

  function radToUser(rad) {
    return Math.round(((rad * 180 / Math.PI + 90) % 360 + 360) % 360);
  }
  function userToRad(deg) {
    return (((deg % 360) + 360) % 360 - 90) * Math.PI / 180;
  }

  // ── sync: sim → input ─────────────────────────────────────
  function sync() {
    inp.value = radToUser(sim._state.dir);
  }

  // ── sync: input → sim ─────────────────────────────────────
  function applyDeg(deg) {
    const d = ((deg % 360) + 360) % 360;
    inp.value = d;
    sim._state.dir = userToRad(d);
    if (sim.physics) sim.physics.reset();
    sim.draw();
  }

  // ── canvas: world coords ──────────────────────────────────
  function toWorld(clientX, clientY) {
    const r = cv.getBoundingClientRect();
    return {
      x: (clientX - r.left) / r.width  * sim.COLS,
      y: (clientY - r.top)  / r.height * sim.ROWS,
    };
  }

  // ── hit test: อยู่บนตัวหุ่นไหม? ─────────────────────────
  function onRobot(wx, wy) {
    const R = (sim.physics?.ROBOT_R ?? 0.38) * 1.8;  // grab area กว้างกว่า visual นิดหน่อย
    return Math.hypot(wx - sim._state.x, wy - sim._state.y) < R;
  }

  // ── cursor ────────────────────────────────────────────────
  function updateCursor(e) {
    if (dragging) { cv.style.cursor = 'grabbing'; return; }
    const w = toWorld(e.clientX, e.clientY);
    cv.style.cursor = onRobot(w.x, w.y) ? 'grab' : 'default';
  }

  // ── Mouse ─────────────────────────────────────────────────
  cv.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const w = toWorld(e.clientX, e.clientY);
    if (!onRobot(w.x, w.y)) return;
    dragging = true;
    cv.style.cursor = 'grabbing';
    e.preventDefault();
  });

  window.addEventListener('mousemove', e => {
    if (!dragging) { updateCursor(e); return; }
    const w = toWorld(e.clientX, e.clientY);
    sim._state.x = w.x;
    sim._state.y = w.y;
    if (sim.physics) sim.physics.reset();
    sim.draw();
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    cv.style.cursor = 'default';
    sync();
  });

  cv.addEventListener('mouseleave', () => {
    if (!dragging) cv.style.cursor = 'default';
  });

  // ── Touch ─────────────────────────────────────────────────
  cv.addEventListener('touchstart', e => {
    const t = e.touches[0];
    const w = toWorld(t.clientX, t.clientY);
    if (!onRobot(w.x, w.y)) return;
    dragging = true;
    e.preventDefault();
  }, { passive: false });

  cv.addEventListener('touchmove', e => {
    if (!dragging) return;
    const t = e.touches[0];
    const w = toWorld(t.clientX, t.clientY);
    sim._state.x = w.x;
    sim._state.y = w.y;
    if (sim.physics) sim.physics.reset();
    sim.draw();
    e.preventDefault();
  }, { passive: false });

  cv.addEventListener('touchend', () => {
    if (!dragging) return;
    dragging = false;
    sync();
  });

  // ── ปุ่มหมุน ◄ ► ─────────────────────────────────────────
  document.getElementById('btn-dir-ccw').addEventListener('click', () => {
    applyDeg(radToUser(sim._state.dir) - 45);
  });
  document.getElementById('btn-dir-cw').addEventListener('click', () => {
    applyDeg(radToUser(sim._state.dir) + 45);
  });

  // ── input ─────────────────────────────────────────────────
  inp.addEventListener('change', () => applyDeg(+inp.value));
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowUp')   { e.preventDefault(); applyDeg(radToUser(sim._state.dir) - 15); }
    if (e.key === 'ArrowDown') { e.preventDefault(); applyDeg(radToUser(sim._state.dir) + 15); }
    if (e.key === 'Enter')     { applyDeg(+inp.value); inp.blur(); }
  });

  // init
  sync();

  return { sync };
}
