/* ============================================================
 *  RobotMesh3D.js  v3 — 4WD Robot with Real Launcher Assemblies
 *
 *  ใช้ LauncherMesh3D สำหรับ kickF/kickB mechanism จริง
 *  Palette:
 *    Chassis  #1e40af  deep blue anodized
 *    PCB      #15803d  PCB green
 *    Wheel    #111827  rubber black + grey hub
 *    Launcher #f5f5f0  PLA white (3D printed)
 *    Cube     orange/red/green/blue
 * ============================================================ */

class RobotMesh3D {

  static build(THREE, model = null) {
    // หุ่นคีบ → builder เฉพาะ (Tiger เหลือง-ดำ 2WD + 8+8 เซนเซอร์ + แขนคีบ) ให้ตรงกับ 2D
    if (model && model.gripper) return RobotMesh3D._buildGripper(THREE, model);

    const G = new THREE.Group();

    const std = (color, rough=0.65, metal=0.15) =>
      new THREE.MeshStandardMaterial({ color, roughness:rough, metalness:metal });
    const emit = (color, emissive, intensity=1.0) =>
      new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity:intensity,
        roughness:0.4, metalness:0.1 });

    const PAL = {
      chassis  : std(0x1e40af, 0.55, 0.30),
      chassisDk: std(0x172f7a, 0.65, 0.25),
      pcb      : std(0x15803d, 0.80, 0.05),
      wheel    : std(0x111827, 0.92, 0.02),
      hub      : std(0x6b7280, 0.22, 0.78),
      screw    : std(0x9ca3af, 0.18, 0.88),
      motorBlk : std(0x1f2937, 0.80, 0.25),
      ic       : std(0x0f172a, 0.75, 0.10),
      cap      : std(0x7c3aed, 0.60, 0.05),
      batt     : std(0x15803d, 0.75, 0.05),
      oled     : emit(0x001433, 0x003366, 0.3),
      inductor : emit(0xdc2626, 0x991b1b, 0.4),
      ledG     : emit(0x4ade80, 0x16a34a, 1.2),
      ledR     : emit(0xf87171, 0xdc2626, 0.9),
      irLed    : emit(0xff2222, 0xcc0000, 1.0),
      wire_r   : std(0xdc2626, 0.70),
      wire_y   : std(0xca8a04, 0.70),
      wire_k   : std(0x1f2937, 0.80),
      sensorBlk: std(0x0d0d0d, 0.90, 0.05),
    };

    const add = (geo, mat, x=0,y=0,z=0, rx=0,ry=0,rz=0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x,y,z); m.rotation.set(rx,ry,rz);
      m.castShadow = m.receiveShadow = true;
      G.add(m); return m;
    };
    const BOX = (w,h,d) => new THREE.BoxGeometry(w,h,d);
    const CYL = (rt,rb,h,s=16) => new THREE.CylinderGeometry(rt,rb,h,s);

    // ════════════════════════════════════════════════════
    //  1.  CHASSIS
    // ════════════════════════════════════════════════════
    add(BOX(0.60, 0.050, 0.55), PAL.chassis, 0, 0.025, 0);
    add(BOX(0.64, 0.038, 0.060), PAL.chassis,  0, 0.044,  0.270);
    add(BOX(0.64, 0.038, 0.060), PAL.chassis,  0, 0.044, -0.270);
    add(BOX(0.060,0.038, 0.55), PAL.chassisDk,-0.28, 0.044, 0);
    add(BOX(0.060,0.038, 0.55), PAL.chassisDk, 0.28, 0.044, 0);
    for (const [cx,cz] of [[-0.28,0.27],[0.28,0.27],[-0.28,-0.27],[0.28,-0.27]]) {
      add(BOX(0.055,0.055,0.055), PAL.chassis, cx, 0.052, cz);
      add(CYL(0.007,0.007,0.010,8), PAL.screw, cx, 0.082, cz);
    }

    // ════════════════════════════════════════════════════
    //  2.  MOTORS
    // ════════════════════════════════════════════════════
    for (const side of [-1,1]) {
      const mx = side * 0.27;
      for (const mz of [0.12, -0.12]) {
        add(CYL(0.034,0.034,0.10,12), PAL.motorBlk, mx, 0.068, mz, 0,0,Math.PI/2);
        add(CYL(0.006,0.006,0.025,8), PAL.hub, mx+side*0.055, 0.068, mz, 0,0,Math.PI/2);
      }
    }

    // ════════════════════════════════════════════════════
    //  3.  WHEELS — 4 ตัว
    // ════════════════════════════════════════════════════
    const wheelsL = [], wheelsR = [];

    const buildWheel = (cx, cy, cz) => {
      const wg = new THREE.Group();
      wg.position.set(cx, cy, cz);
      // Tyre torus
      const tyreGeo = new THREE.TorusGeometry(0.080, 0.025, 10, 26);
      const tyre = new THREE.Mesh(tyreGeo, PAL.wheel);
      tyre.rotation.y = Math.PI/2; tyre.castShadow = true; wg.add(tyre);
      // tread (slight outer ring)
      const treadGeo = new THREE.TorusGeometry(0.080, 0.027, 4, 26);
      const tread = new THREE.Mesh(treadGeo,
        new THREE.MeshStandardMaterial({ color:0x1a2030, roughness:0.95 }));
      tread.rotation.y = Math.PI/2; wg.add(tread);
      // Rim
      const rimGeo = CYL(0.062,0.062,0.036,20);
      const rim = new THREE.Mesh(rimGeo, PAL.hub);
      rim.rotation.z = Math.PI/2; rim.castShadow = true; wg.add(rim);
      // Hub cap
      const hub = new THREE.Mesh(CYL(0.017,0.017,0.040,10), PAL.screw);
      hub.rotation.z = Math.PI/2;
      wg.add(hub);
      // 5 spokes
      for (let i=0; i<5; i++) {
        const ang = (i/5)*Math.PI*2;
        const sp = new THREE.Mesh(BOX(0.034,0.007,0.009), PAL.hub);
        sp.rotation.x = ang;
        sp.position.set(0, Math.sin(ang)*0.038, Math.cos(ang)*0.038);
        wg.add(sp);
      }
      G.add(wg); return wg;
    };

    wheelsL.push(buildWheel(-0.335, 0.070,  0.19));
    wheelsL.push(buildWheel(-0.335, 0.070, -0.19));
    wheelsR.push(buildWheel( 0.335, 0.070,  0.19));
    wheelsR.push(buildWheel( 0.335, 0.070, -0.19));

    // ════════════════════════════════════════════════════
    //  4.  PCB
    // ════════════════════════════════════════════════════
    add(BOX(0.50,0.010,0.46), PAL.pcb, 0, 0.072, 0);
    // Inductor
    add(new THREE.TorusGeometry(0.024,0.007,8,16), PAL.inductor,
      -0.05, 0.084, -0.04, Math.PI/2);
    add(new THREE.TorusGeometry(0.015,0.005,6,12), PAL.inductor,
      -0.05, 0.081, -0.04, Math.PI/2);
    add(CYL(0.005,0.005,0.004,8), PAL.inductor, -0.05, 0.089, -0.04);
    // ICs
    for (const [ix,iz,w,d] of [
      [0.08,-0.10,0.044,0.038],[0.10,0.02,0.038,0.033],
      [-0.12,0.08,0.052,0.052],[-0.13,-0.06,0.028,0.028],
      [0.04,0.14,0.038,0.028]])
      add(BOX(w,0.006,d), PAL.ic, ix, 0.085, iz);
    // Caps
    for (const [ix,iz] of [[-0.18,0.16],[-0.06,0.18],[0.16,-0.14],[0.18,0.08],[0.02,0.18]])
      add(CYL(0.008,0.008,0.018,8), PAL.cap, ix, 0.092, iz);
    // Battery
    add(BOX(0.17,0.028,0.11), PAL.batt, -0.06, 0.072, 0.01);
    add(BOX(0.17,0.028,0.11), PAL.batt, -0.06, 0.099, 0.01);
    // OLED
    add(BOX(0.046,0.004,0.032), PAL.ic, 0.16, 0.081, 0.02);
    add(BOX(0.040,0.003,0.027), PAL.oled, 0.16, 0.087, 0.02);
    // LEDs
    const ledG = add(CYL(0.004,0.004,0.006,8), PAL.ledG, 0.18, 0.093, -0.04);
    const ledR = add(CYL(0.004,0.004,0.006,8), PAL.ledR, 0.20, 0.093, -0.04);
    // Wires PCB
    const wire = (pts, mat, r=0.0032) => {
      const curve = new THREE.CatmullRomCurve3(pts.map(p=>new THREE.Vector3(...p)));
      G.add(new THREE.Mesh(new THREE.TubeGeometry(curve,pts.length*4,r,5), mat));
    };
    wire([[-0.27,0.09,0.12],[-0.18,0.12,0.05],[-0.06,0.12,0.01],[0.04,0.10,-0.01]],PAL.wire_r);
    wire([[-0.27,0.10,0.12],[-0.16,0.13,0.06],[-0.04,0.13,0.02],[0.03,0.10,0.00]],PAL.wire_y);
    wire([[ 0.27,0.09,0.12],[0.18,0.12,0.05],[0.08,0.12,0.01],[0.04,0.10,-0.01]],PAL.wire_r);
    wire([[ 0.27,0.10,0.12],[0.16,0.13,0.06],[0.06,0.13,0.02],[0.03,0.10,0.00]],PAL.wire_y);

    // ════════════════════════════════════════════════════
    //  5.  IR + TOF SENSORS
    // ════════════════════════════════════════════════════
    add(BOX(0.24,0.020,0.018), PAL.sensorBlk, 0, 0.057, 0.270);
    const irDots = [];
    for (const ix of [-0.08,-0.027,0.027,0.08]) {
      irDots.push(add(CYL(0.005,0.005,0.008,8), PAL.irLed.clone(), ix, 0.057, 0.280));
    }
    add(BOX(0.018,0.014,0.011), PAL.sensorBlk, 0, 0.064, 0.308);
    add(CYL(0.003,0.003,0.004,8), PAL.oled, 0, 0.064, 0.313, Math.PI/2);
    add(BOX(0.018,0.014,0.011), PAL.sensorBlk, 0, 0.064,-0.308);
    add(CYL(0.003,0.003,0.004,8), PAL.oled, 0, 0.064,-0.313, Math.PI/2);

    // ════════════════════════════════════════════════════
    //  6.  LAUNCHERS — ใช้ LauncherMesh3D จริง
    // ════════════════════════════════════════════════════
    const launcherFront = LauncherMesh3D.build(THREE, 4);
    const launcherBack  = LauncherMesh3D.build(THREE, 4);

    launcherFront.group.position.set(0, 0, 0.300);
    launcherFront.group.rotation.y = 0;        // หันหน้า +Z
    G.add(launcherFront.group);
    launcherBack.group.position.set(0, 0, -0.300);
    launcherBack.group.rotation.y = Math.PI;   // หันหลัง -Z
    G.add(launcherBack.group);

    // ════════════════════════════════════════════════════
    //  7.  UPDATE FUNCTION
    // ════════════════════════════════════════════════════
    return {
      group: G,
      wheelsL, wheelsR,
      statusLed: ledG,
      irDots,
      launcherFront, launcherBack,
      nominal: { w: 0.60, l: 0.55 },   // ขนาด chassis (units) → Renderer3D สเกลให้พอดีสนาม

      update(m1, m2, running, kickFtrig, kickBtrig) {
        // wheels spin
        const sL = (m1/100)*0.16, sR = (m2/100)*0.16;
        for (const w of wheelsL) w.rotation.x += sL;
        for (const w of wheelsR) w.rotation.x += sR;

        // LEDs
        ledG.material.emissiveIntensity = running
          ? 0.7 + 0.5*Math.sin(performance.now()/110) : 0.08;
        for (const ir of irDots)
          ir.material.emissiveIntensity = running
            ? 0.8 + 0.3*Math.sin(performance.now()/70) : 0.05;

        // kick triggers + launcher animations
        if (kickFtrig) launcherFront.triggerKick();
        if (kickBtrig) launcherBack.triggerKick();
        launcherFront.update();
        launcherBack.update();
      },

      triggerKickF() { launcherFront.triggerKick(); },
      triggerKickB() { launcherBack.triggerKick(); },
      reset() {
        launcherFront.reset();
        launcherBack.reset();
      },
    };
  }

  // ════════════════════════════════════════════════════════
  //  GRIPPER ROBOT — Tiger เหลือง-ดำ 2WD ให้ตรงกับสปไรต์ 2D
  //    (chassis เหลือง + hazard stripe ดำ · 2 ล้อข้าง · แผงดำกลาง
  //     · แบต LiPo · MCU เขียว · IR 8 หน้า + 8 หลัง · แขนคีบ parallel-jaw)
  //    +Z = หน้า, +X = ขวา
  // ════════════════════════════════════════════════════════
  static _buildGripper(THREE, model) {
    const G = new THREE.Group();
    const std = (color, rough=0.65, metal=0.15) =>
      new THREE.MeshStandardMaterial({ color, roughness:rough, metalness:metal });
    const emit = (color, emissive, intensity=1.0) =>
      new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity:intensity,
        roughness:0.4, metalness:0.1 });
    const BOX = (w,h,d) => new THREE.BoxGeometry(w,h,d);
    const CYL = (rt,rb,h,s=16) => new THREE.CylinderGeometry(rt,rb,h,s);
    const add = (geo, mat, x=0,y=0,z=0, rx=0,ry=0,rz=0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x,y,z); m.rotation.set(rx,ry,rz);
      m.castShadow = m.receiveShadow = true; G.add(m); return m;
    };

    const PAL = {
      body   : std(0xfacc15, 0.55, 0.12),   // ตัวถังเหลือง (Tiger)
      black  : std(0x1c1917, 0.80, 0.10),   // ดำ (stripe / deck / มอเตอร์)
      deck   : std(0x0a0a0a, 0.85, 0.05),
      mcu    : std(0x0c2a12, 0.75, 0.10),   // บอร์ดเขียวเข้ม
      batt   : std(0x161616, 0.70, 0.10),
      wheel  : std(0x111827, 0.92, 0.02),
      hub    : std(0x6b7280, 0.22, 0.78),
      screw  : std(0xfde047, 0.30, 0.40),   // รู mount เหลือง
      jaw    : std(0xf97316, 0.50, 0.20),   // นิ้วคีบส้ม
      pad    : std(0x1f2937, 0.85, 0.05),
      wrist  : std(0x3f4a5a, 0.60, 0.30),
      irLed  : emit(0xff5252, 0xcc0000, 1.0),
      ledG   : emit(0x4ade80, 0x16a34a, 1.2),
      marker : emit(0x22d3ee, 0x0e7490, 0.8),
    };

    // มิติ (cell→3D units): กว้าง(X)=0.52, ยาว(Z)=0.58  (≈ 18×20 cm)
    const HW = 0.26, HL = 0.29;

    // ── 1. CHASSIS เหลือง + hazard stripe ดำ หน้า/หลัง ──
    add(BOX(HW*2, 0.055, HL*2), PAL.body, 0, 0.045, 0);
    add(BOX(HW*2+0.01, 0.058, 0.05), PAL.black, 0, 0.047,  HL-0.045);   // stripe หน้า
    add(BOX(HW*2+0.01, 0.058, 0.05), PAL.black, 0, 0.047, -(HL-0.045)); // stripe หลัง
    // รู mount เหลืองมุม
    for (const sx of [-1,1]) for (const sz of [-1,1])
      add(CYL(0.014,0.014,0.012,10), PAL.screw, sx*(HW-0.04), 0.076, sz*(HL-0.06));

    // ── 2. แผงอิเล็กทรอนิกส์ดำกลาง + MCU เขียว + แบต ──
    add(BOX(HW*1.5, 0.022, HL*1.55), PAL.deck, 0, 0.078, 0);
    add(BOX(0.16, 0.018, 0.18), PAL.mcu,  0.02, 0.092, 0);      // MCU
    add(BOX(0.10, 0.030, 0.20), PAL.batt, -0.13, 0.095, 0);     // LiPo
    const ledG = add(CYL(0.008,0.008,0.008,8), PAL.ledG, 0.08, 0.104, -0.05);

    // ── 3. มอเตอร์ดำ + 2 ล้อข้าง (2WD) ──
    const wheelsL = [], wheelsR = [];
    const buildWheel = (cx) => {
      const wg = new THREE.Group(); wg.position.set(cx, 0.072, 0);
      const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.072,0.026,10,24), PAL.wheel);
      tyre.rotation.y = Math.PI/2; tyre.castShadow = true; wg.add(tyre);
      const rim = new THREE.Mesh(CYL(0.05,0.05,0.034,18), PAL.hub);
      rim.rotation.z = Math.PI/2; wg.add(rim);
      const hub = new THREE.Mesh(CYL(0.014,0.014,0.04,8), PAL.screw);
      hub.rotation.z = Math.PI/2; wg.add(hub);
      G.add(wg); return wg;
    };
    for (const side of [-1,1]) add(BOX(0.05,0.05,0.16), PAL.black, side*(HW-0.02), 0.07, 0);
    wheelsL.push(buildWheel(-(HW+0.03)));
    wheelsR.push(buildWheel(+(HW+0.03)));

    // ── 4. IR sensor bars 8 หน้า + 8 หลัง (แถบดำ + จุดแดง) ──
    const irDots = [];
    const irBar = (zEdge) => {
      add(BOX(HW*1.7, 0.016, 0.045), PAL.black, 0, 0.040, zEdge);  // แถบดำ
      for (let i = 0; i < 8; i++) {
        const x = (i - 3.5) / 3.5 * (HW*0.8);
        irDots.push(add(CYL(0.0075,0.0075,0.006,8), PAL.irLed.clone(), x, 0.038, zEdge+0.001));
      }
    };
    irBar(+(HL+0.005));   // หน้า
    irBar(-(HL+0.005));   // หลัง

    // direction marker (ลูกศรหน้า) — top-view สามเหลี่ยม
    add(new THREE.ConeGeometry(0.045, 0.07, 3), PAL.marker, 0, 0.085, HL+0.05, Math.PI/2, Math.PI, 0);

    // ── 5. แขนคีบ parallel-jaw หน้า (+Z) — อ้า/หุบจริง ──
    const arm = new THREE.Group();
    const wrist = new THREE.Mesh(BOX(0.12, 0.05, 0.05), PAL.wrist);
    wrist.position.set(0, 0.066, HL+0.01); wrist.castShadow = true; arm.add(wrist);
    const mkFinger = () => {
      const fg = new THREE.Group();
      const bar = new THREE.Mesh(BOX(0.035, 0.045, 0.17), PAL.jaw);
      bar.position.set(0, 0.066, HL+0.12); bar.castShadow = true; fg.add(bar);
      const pad = new THREE.Mesh(BOX(0.045, 0.05, 0.035), PAL.pad);
      pad.position.set(0, 0.066, HL+0.205); fg.add(pad);
      return fg;
    };
    const fL = mkFinger(), fR = mkFinger();
    arm.add(fL); arm.add(fR); G.add(arm);

    const OPEN = 0.34, CLOSE = 0.11, HOLD = 0.20;
    let gripAnim = 1;
    const applyGrip = (gap) => { fL.position.x = -gap/2; fR.position.x = +gap/2; };
    applyGrip(OPEN);
    const gripper = {
      group: arm,
      setState(closed, hasCan) {
        const target = closed ? 0 : 1;
        gripAnim += (target - gripAnim) * 0.3;
        const lo = hasCan ? HOLD : CLOSE;
        applyGrip(lo + (OPEN - lo) * gripAnim);
      },
    };

    return {
      group: G,
      wheelsL, wheelsR,
      statusLed: ledG,
      irDots,
      launcherFront: null, launcherBack: null,
      gripper,
      nominal: { w: HW*2, l: HL*2 },   // ขนาด chassis (units) → Renderer3D สเกลให้พอดีสนาม

      update(m1, m2, running, kickFtrig, kickBtrig, gripClosed, hasCan) {
        const sL = (m1/100)*0.16, sR = (m2/100)*0.16;
        for (const w of wheelsL) w.rotation.x += sL;
        for (const w of wheelsR) w.rotation.x += sR;
        ledG.material.emissiveIntensity = running
          ? 0.7 + 0.5*Math.sin(performance.now()/110) : 0.08;
        for (const ir of irDots)
          ir.material.emissiveIntensity = running
            ? 0.8 + 0.3*Math.sin(performance.now()/70) : 0.05;
        gripper.setState(gripClosed, hasCan);
      },

      triggerKickF() {}, triggerKickB() {}, reset() {},
    };
  }
}
