/* ============================================================
 *  LauncherMesh3D.js — Cube Launcher Assembly (from real photo)
 *
 *  โครงสร้างตามรูปถ่ายจริง:
 *   - Frame สีขาว 3D print รูปตัว U
 *   - ช่องตรงกลาง (slot) บรรจุลูกบาศก์ 4 ชั้นซ้อนกัน
 *   - Servo SG90 ด้านล่าง พร้อม horn/arm หมุนดัน
 *   - ฐานยึดติดกับแชสซีส์ หน้า/หลัง
 *
 *  scale: 1 unit ≈ 30 cm (cell unit ของ simulator)
 *  launcher จริง ≈ 4×8×3 cm → ≈ 0.133×0.267×0.100 cell units
 * ============================================================ */

class LauncherMesh3D {

  /**
   * สร้าง launcher group พร้อม animation state
   * @param {THREE} THREE
   * @param {number} cubeCount  จำนวนลูกบาศก์ในช่อง (default 4)
   * @returns {{ group, servoArm, cubes, triggerKick, update }}
   */
  static build(THREE, cubeCount = 4) {

    // ── Materials ─────────────────────────────────────────
    const std = (color, rough=0.65, metal=0.1) =>
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

    const MAT = {
      frame   : std(0xf5f5f0, 0.55, 0.05),   // PLA สีขาว
      frameEdge: std(0xddddd8, 0.60, 0.05),  // ขอบ frame นิดเข้มกว่า
      servo   : std(0x1a1a1a, 0.75, 0.10),   // servo body ดำ
      servoCase: std(0x111111, 0.80, 0.10),
      servoTop: std(0x2a2a2a, 0.50, 0.30),
      horn    : std(0xcccccc, 0.30, 0.60),   // horn สีเงิน
      screw   : std(0xaaaaaa, 0.20, 0.85),
      rail    : std(0xe8e8e0, 0.60, 0.05),
      cube    : (i) => std(
        [0xea580c, 0xdc2626, 0x16a34a, 0x2563eb][i % 4],  // ส้ม/แดง/เขียว/น้ำเงิน
        0.45, 0.05
      ),
      cubeEdge: std(0x000000, 0.80, 0.0),
      wire_r  : std(0xdc2626, 0.70),
      wire_y  : std(0xca8a04, 0.70),
      wire_k  : std(0x111111, 0.80),
    };

    // ── Geometry helpers ──────────────────────────────────
    const BOX = (w,h,d) => new THREE.BoxGeometry(w,h,d);
    const CYL = (rt,rb,h,s=16) => new THREE.CylinderGeometry(rt,rb,h,s);

    const G = new THREE.Group();

    const mesh = (geo, mat, x=0,y=0,z=0, rx=0,ry=0,rz=0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x,y,z);
      m.rotation.set(rx,ry,rz);
      m.castShadow = m.receiveShadow = true;
      G.add(m); return m;
    };

    // ── Scale ─────────────────────────────────────────────
    // launcher จริง: กว้าง ~4cm, สูง ~8cm, ลึก ~3cm
    // 1 cell = 30cm → scale = 1/30
    const W  = 0.140;   // กว้าง frame ทั้งหมด
    const H  = 0.270;   // สูง frame ทั้งหมด
    const D  = 0.100;   // ลึก frame
    const TH = 0.016;   // ความหนาผนัง frame
    const SW = 0.060;   // กว้าง slot ตรงกลาง
    const SH = 0.170;   // สูง slot

    // ════════════════════════════════════════════════════
    //  1.  FRAME (โครง 3D print สีขาว)
    // ════════════════════════════════════════════════════
    // แผ่นหลัง (back wall)
    mesh(BOX(W, H, TH), MAT.frame, 0, H/2, -D/2);

    // ผนังซ้าย
    mesh(BOX(TH, H, D), MAT.frame, -W/2+TH/2, H/2, 0);
    // ผนังขวา
    mesh(BOX(TH, H, D), MAT.frame,  W/2-TH/2, H/2, 0);

    // ยอดบน (top cap)
    mesh(BOX(W, TH*1.5, D), MAT.frameEdge, 0, H-TH*0.75, 0);
    // รูรับมือ (thumb slot) บนฝา
    // ทำเป็น cut-out ด้วยการวาง void geometry — ใช้ gap ทิ้งไว้แทน

    // ฐานล่าง (base plate)
    mesh(BOX(W, TH*1.5, D*1.2), MAT.frameEdge, 0, TH*0.75, 0);

    // แผ่นหน้า (front wall) — 2 ชิ้น เว้นช่องตรงกลาง slot
    const frontTopH = (H - SH) / 2 - TH;
    const frontBotH = (H - SH) / 2;
    // บนช่อง
    mesh(BOX(W, frontTopH, TH), MAT.frame,
      0, H - TH*0.75 - frontTopH/2, D/2);
    // ล่างช่อง (มีขอบเล็กน้อย)
    mesh(BOX(W, frontBotH + TH, TH), MAT.frame,
      0, frontBotH/2, D/2);

    // ขอบช่อง slot (2 แนวตั้ง ซ้าย/ขวา)
    const slotSideW = (W - SW) / 2;
    mesh(BOX(slotSideW, SH, TH), MAT.frame,
      -(SW/2 + slotSideW/2), H/2, D/2);
    mesh(BOX(slotSideW, SH, TH), MAT.frame,
       (SW/2 + slotSideW/2), H/2, D/2);

    // คาน cross ตรงกลาง (ค้ำ slot ด้านบน)
    mesh(BOX(W, TH, D), MAT.frameEdge, 0, H - frontTopH - TH*1.5, 0);

    // ════════════════════════════════════════════════════
    //  2.  GUIDE RAILS ด้านใน slot
    // ════════════════════════════════════════════════════
    for (const rx of [-SW/2+TH/2, SW/2-TH/2]) {
      mesh(BOX(TH*0.6, SH, TH*0.5), MAT.rail, rx, H/2, 0);
    }

    // ════════════════════════════════════════════════════
    //  3.  CUBES (4 ลูก ซ้อนกันในช่อง)
    // ════════════════════════════════════════════════════
    const CUBE_SIZE = 0.044;   // ~1.32cm ใน scale นี้ (จริง ≈ 2cm)
    const CUBE_GAP  = 0.004;
    const cubes = [];

    for (let i = 0; i < cubeCount; i++) {
      const cy = frontBotH + TH + CUBE_SIZE/2 + i*(CUBE_SIZE + CUBE_GAP);
      const cubeG = new THREE.Group();

      // ลูกบาศก์หลัก
      const body = new THREE.Mesh(BOX(CUBE_SIZE*0.94, CUBE_SIZE*0.94, CUBE_SIZE*0.94),
        MAT.cube(i));
      body.castShadow = true;
      cubeG.add(body);

      // ขอบสีดำ (wireframe ขอบ)
      const edgeGeo = new THREE.EdgesGeometry(BOX(CUBE_SIZE*0.94, CUBE_SIZE*0.94, CUBE_SIZE*0.94));
      const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, linewidth: 1 });
      cubeG.add(new THREE.LineSegments(edgeGeo, edgeMat));

      cubeG.position.set(0, cy, 0);
      G.add(cubeG);
      cubes.push(cubeG);
    }

    // ════════════════════════════════════════════════════
    //  4.  SERVO MOTOR (SG90 — ด้านล่าง frame)
    // ════════════════════════════════════════════════════
    // Servo body (กว้าง 2.3cm, สูง 1.25cm, ลึก 1.15cm → scale)
    const SBW = 0.077, SBH = 0.042, SBD = 0.038;
    const servoY = -SBH/2 - TH;
    const servoZ =  D/2 - SBD/2 - 0.005;

    mesh(BOX(SBW, SBH, SBD), MAT.servo, 0, servoY, servoZ);

    // servo label plate (สีเขียวมะกอก — ป้าย SG90)
    mesh(BOX(SBW*0.85, SBH*0.55, 0.002),
      std(0x4a5a20, 0.8, 0),
      0, servoY + SBH*0.08, servoZ + SBD/2 + 0.001);

    // servo mounting ears
    for (const ex of [-SBW/2-0.008, SBW/2+0.008]) {
      mesh(BOX(0.016, SBH*0.7, 0.010), MAT.servoCase,
        ex, servoY, servoZ);
      // screw hole
      mesh(CYL(0.003,0.003,0.012,8), MAT.screw,
        ex, servoY, servoZ, Math.PI/2, 0, 0);
    }

    // Gear box (ล่างสุดของ servo)
    mesh(BOX(SBW*0.6, SBH*0.35, SBD*0.7), MAT.servoTop,
      0, servoY - SBH*0.5 - SBH*0.175, servoZ);

    // Output shaft
    const shaft = mesh(CYL(0.006, 0.006, 0.010, 10),
      MAT.screw,
      0, servoY - SBH*0.5 - SBH*0.35 - 0.005, servoZ);
    shaft.rotation.x = Math.PI/2;

    // ════════════════════════════════════════════════════
    //  5.  SERVO HORN / ARM (หมุนดันลูกบาศก์)
    // ════════════════════════════════════════════════════
    const hornG = new THREE.Group();
    hornG.position.set(0, servoY - SBH*0.85 - 0.005, servoZ);

    // แขน horn (แบบ single arm ยาว)
    const hornArmGeo = BOX(0.060, 0.008, 0.012);
    const hornArm = new THREE.Mesh(hornArmGeo, MAT.horn);
    hornArm.position.x = 0.018;   // offset จากจุดหมุน
    hornG.add(hornArm);

    // hub horn (วงกลมกลาง)
    const hornHub = new THREE.Mesh(CYL(0.010, 0.010, 0.014, 10), MAT.horn);
    hornHub.rotation.x = Math.PI/2;
    hornG.add(hornHub);

    // screw กลาง horn
    const hornScrew = new THREE.Mesh(CYL(0.003,0.003,0.016,6), MAT.screw);
    hornScrew.rotation.x = Math.PI/2;
    hornG.add(hornScrew);

    G.add(hornG);

    // ════════════════════════════════════════════════════
    //  6.  SERVO BRACKET (ฐานยึด servo กับ frame)
    // ════════════════════════════════════════════════════
    mesh(BOX(W, TH, D*1.3), MAT.frameEdge,
      0, servoY - TH/2 - TH, servoZ - 0.010);

    // screws ยึด servo กับ bracket
    for (const sx of [-0.020, 0.020]) {
      mesh(CYL(0.003,0.003,0.020,6), MAT.screw,
        sx, servoY - SBH*0.5, servoZ, Math.PI/2, 0, 0);
    }

    // ════════════════════════════════════════════════════
    //  7.  WIRES (สาย servo: แดง/เหลือง/ดำ)
    // ════════════════════════════════════════════════════
    const wirePts_base = [
      [0, servoY, servoZ - SBD/2],
      [0, servoY - 0.04, servoZ - SBD/2 - 0.02],
      [0.01, servoY - 0.08, servoZ - 0.04],
    ];
    const wireColors = [MAT.wire_r, MAT.wire_y, MAT.wire_k];
    for (let wi = 0; wi < 3; wi++) {
      const offset = (wi-1) * 0.006;
      const pts = wirePts_base.map(([x,y,z]) =>
        new THREE.Vector3(x + offset, y, z));
      const curve = new THREE.CatmullRomCurve3(pts);
      const wGeo  = new THREE.TubeGeometry(curve, 12, 0.003, 5, false);
      const w = new THREE.Mesh(wGeo, wireColors[wi]);
      G.add(w);
    }

    // ════════════════════════════════════════════════════
    //  8.  ANIMATION STATE
    // ════════════════════════════════════════════════════
    let _kickTimer    = 0;
    let _kickDuration = 25;    // frames สำหรับ 1 kick cycle
    let _cubeCount    = cubeCount;
    let _hornAngle    = 0;     // current rotation (radians)

    const triggerKick = () => {
      if (_kickTimer > 0 || _cubeCount <= 0) return;
      _kickTimer = _kickDuration;
    };

    const update = () => {
      if (_kickTimer <= 0) {
        // idle — horn กลับตำแหน่ง ready (0°)
        _hornAngle += (0 - _hornAngle) * 0.15;
        hornG.rotation.z = _hornAngle;
        return;
      }

      _kickTimer--;
      const t = 1 - _kickTimer / _kickDuration;

      // Horn sweep: 0° → 110° → กลับ 0°
      const targetAngle = t < 0.5
        ? (t / 0.5) * (110 * Math.PI / 180)   // ไป
        : ((1-t) / 0.5) * (110 * Math.PI / 180);  // กลับ

      _hornAngle = targetAngle;
      hornG.rotation.z = _hornAngle;

      // เมื่อ horn ถึง peak → ลูกล่างสุดถูกดีด ออกจากช่อง
      if (_kickTimer === Math.floor(_kickDuration * 0.45) && _cubeCount > 0) {
        // ลูกล่างสุดที่ยังมองเห็น = index ล่างสุดใน array
        let lowestIdx = -1;
        for (let i = 0; i < cubes.length; i++) {
          if (cubes[i] && cubes[i].visible) { lowestIdx = i; break; }
        }
        if (lowestIdx >= 0) {
          cubes[lowestIdx].visible = false;
          _cubeCount--;
          // เลื่อนลูกที่เหลือลงมา 1 ช่อง
          for (let i = lowestIdx + 1; i < cubes.length; i++) {
            if (cubes[i] && cubes[i].visible) {
              cubes[i].position.y -= CUBE_SIZE + CUBE_GAP;
            }
          }
        }
      }
    };

    const reset = () => {
      _kickTimer  = 0;
      _hornAngle  = 0;
      _cubeCount  = cubeCount;
      hornG.rotation.z = 0;
      cubes.forEach((c, i) => {
        c.visible = true;
        const cy = frontBotH + TH + CUBE_SIZE/2 + i*(CUBE_SIZE + CUBE_GAP);
        c.position.set(0, cy, 0);
      });
    };

    return { group: G, hornG, cubes, triggerKick, update, reset,
             get cubesLeft() { return _cubeCount; } };
  }
}
