/* ============================================================
 *  Renderer3D.js — Three.js 3D Renderer  (v4 — zero first-click lag)
 *
 *  กลยุทธ์ preload:
 *  1. โหลด three.min.js ทันทีที่ script tag ถูก parse (ไม่รอกด 3D)
 *  2. new Renderer3D() ถูกสร้างตอน DOMContentLoaded (ตาม app.js)
 *  3. _setup() → Three.js context + lighting + robot mesh พร้อมทันที
 *  4. _warmup() → render 1 frame แบบ hidden เพื่อ compile shaders
 *  5. _buildWorld() แบ่งเป็น micro-tasks (setTimeout 0) กันบล็อก UI
 *  6. show() เมื่อ user กด → ทุกอย่างพร้อมแล้ว ไม่มี stutter
 * ============================================================ */

class Renderer3D {
  constructor(sim, container) {
    this.sim          = sim;
    this.container    = container;
    this.active       = false;
    this._raf         = null;
    this._ready       = false;
    this._warmDone    = false;
    this._buildPending= false;
    this._meshGroups  = [];
    this._worldHash   = 0;
    this._bgImageRef  = null;   // track object identity ของ bgImage
    this._bgImageVer  = 0;      // version counter — เพิ่มทุกครั้งที่ bgImage เปลี่ยน

    // Camera — default: free (มุมมองอิสระ ไม่วิ่งตามหุ่น)
    this.cameraMode   = 'free';
    this._camYaw      = -0.5;   // หมุน ~28° ให้เห็นสนามแบบ diagonal
    this._camPitch    = 0.62;   // ความสูงกล้อง ~35° จากแนวนอน
    this._camDist     = 8.5;    // ห่างพอเห็นสนามทั้งหมด
    this._orbitActive = false;
    this._orbitStart  = null;
    this._freeTarget  = null;
    this._freeCamPos  = null;
    this._robotDrag   = false;   // กำลังลาก robot อยู่
    this._raycaster   = null;    // lazy init (THREE.Raycaster)
    this._groundPlane = null;    // lazy init (THREE.Plane y=0)

    // Pan state (right-click drag / two-finger drag)
    this._panActive   = false;
    this._panStart    = null;
    this._panOffset   = null;   // Vector3 — allocated after THREE loads

    // Trail circular buffer
    this._trailBuf    = null;
    this._trailHead   = 0;
    this._trailCount  = 0;
    this._trailMax    = 800;
    this._trailLastX  = -999;
    this._trailLastZ  = -999;

    // Smooth robot state
    this._robotPosX   = 0;
    this._robotPosZ   = 0;
    this._robotDir    = 0;
    this._lastTime    = 0;

    // Reusable vectors (allocated after THREE loads)
    this._v3a = this._v3b = this._camTarget = this._camDesired = null;

    // Dynamic kicked-cube meshes (obs → { mesh })
    this._cubeMeshes = new Map();

    this._ro = null;

    // เริ่ม preload ทันที
    this._preload();
  }

  // ─────────────────────────────────────────────────────────
  // Step 1: Preload Three.js (ไม่รอ user action)
  // ─────────────────────────────────────────────────────────
  _preload() {
    if (window.THREE) {
      this._setup();
      return;
    }
    // inject script tag แบบ async=false เพื่อให้ parser preload ทันที
    const s = document.createElement('script');
    s.src     = 'vendor/three/three.min.js';
    s.async   = false;           // sync load เพื่อ warm-up ได้ทันที
    s.onload  = () => this._setup();
    s.onerror = () => console.warn('[R3D] Three.js load failed — ตรวจสอบไฟล์ vendor/three/three.min.js');
    document.head.appendChild(s);
  }

  // ─────────────────────────────────────────────────────────
  // Step 2: Setup WebGL context + scene (background, ไม่แสดง)
  // ─────────────────────────────────────────────────────────
  _setup() {
    const THREE = window.THREE;
    const w = this.container.clientWidth  || 576;
    const h = this.container.clientHeight || 288;

    // Renderer — powerPreference high-performance บอก driver ใช้ dGPU
    this.renderer = new THREE.WebGLRenderer({
      antialias        : true,
      powerPreference  : 'high-performance',
      logarithmicDepthBuffer: false,
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type    = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x18181f, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    // ซ่อนไว้ก่อน
    this.renderer.domElement.style.cssText =
      'position:absolute;top:0;left:0;width:100%;height:100%;display:none;border-radius:4px;';
    this.container.appendChild(this.renderer.domElement);

    // Scene + fog
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x18181f, 0.04);

    // Camera
    this.camera = new THREE.PerspectiveCamera(52, w / h, 0.05, 80);

    // Lighting
    this.scene.add(new THREE.AmbientLight(0xfff4ec, 0.75));
    this.sunLight = new THREE.DirectionalLight(0xfff8e8, 1.8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);   // ลด shadow map → เร็วขึ้น
    this.sunLight.shadow.camera.near   = 0.5;
    this.sunLight.shadow.camera.far    = 50;
    this.sunLight.shadow.camera.left   = -14;
    this.sunLight.shadow.camera.right  =  14;
    this.sunLight.shadow.camera.top    =  14;
    this.sunLight.shadow.camera.bottom = -14;
    this.sunLight.shadow.bias          = -0.001;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    // Hemisphere light — sky/ground bounce
    const hemi = new THREE.HemisphereLight(0xc8e0ff, 0x8a7050, 0.5);
    this.scene.add(hemi);
    const rim = new THREE.DirectionalLight(0xaaccff, 0.4);
    rim.position.set(-5, 4, -4);
    this.scene.add(rim);

    // Reusable vectors
    this._v3a        = new THREE.Vector3();
    this._v3b        = new THREE.Vector3();
    // init ด้วยค่า placeholder — จะถูก update ใน _updateCamera ทันที
    this._camTarget  = new THREE.Vector3(4, 0.1, 2);
    this._camDesired = new THREE.Vector3(4, 5, 6);
    this._panOffset  = new THREE.Vector3();   // pan accumulator (right-drag / two-finger)

    // Trail buffer
    this._trailBuf = new Float32Array(this._trailMax * 3);

    // Build robot + minimal scene
    this._buildRobotMesh();
    this._setupControls();

    // ResizeObserver
    this._ro = new ResizeObserver(() => this._onResize());
    this._ro.observe(this.container);

    this._ready = true;

    // Step 3: build world ทันที (async chunks) แล้ว warmup
    this._buildWorldAsync(() => this._warmup());
  }

  // ─────────────────────────────────────────────────────────
  // Step 3: Build world แบ่ง micro-tasks กัน block UI
  // ─────────────────────────────────────────────────────────
  _buildWorldAsync(onDone) {
    if (!this._ready || !this.sim.world) {
      // world ยังไม่พร้อม รอ 200ms แล้วลองใหม่
      setTimeout(() => this._buildWorldAsync(onDone), 200);
      return;
    }
    this._buildPending = true;
    const tasks = this._createBuildTasks();
    let i = 0;
    const run = () => {
      if (i >= tasks.length) {
        this._buildPending = false;
        this._worldHash = this._worldHashVal(this.sim.world);
        onDone?.();
        return;
      }
      tasks[i++]();
      setTimeout(run, 0);   // ปล่อย event loop ระหว่าง task
    };
    setTimeout(run, 0);
  }

  _createBuildTasks() {
    const THREE = window.THREE;
    const world = this.sim.world;
    const COLS  = world.COLS || 8;
    const ROWS  = world.ROWS || 4;
    const WALL_H = 0.48;

    // Dispose เก่าก่อน
    const tasks = [
      () => {
        for (const g of this._meshGroups) this._disposeGroup(g);
        this._meshGroups = [];
        this._clearCubeMeshes();   // clear dynamic cubes ก่อน rebuild
        if (this._floorMesh) {
          this.scene.remove(this._floorMesh);
          this._floorMesh.geometry.dispose();
          this._floorMesh.material.map?.dispose();  // dispose floor texture ก่อน rebuild
          this._floorMesh.material.dispose();
          this._floorMesh = null;
        }
        if (this._trailMesh) this.scene.remove(this._trailMesh);
      },

      // Floor + grid
      // ─── ถ้ามีภาพสนาม (image map) → ใช้เป็น texture พื้น แทนสีแบน ───
      () => {
        const geo = new THREE.PlaneGeometry(COLS, ROWS);
        let mat;
        const bgImg = this.sim._bgImage;
        if (bgImg) {
          // ใช้ภาพสนาม 2D เป็น texture พื้น 3D
          // Z=y coord: local top(V=1)→Z=0=2D top, local bottom(V=0)→Z=ROWS=2D bottom
          // flipY=true: V=1→image top(zone 8)→Z=0=2D top ✓
          // flipY=false(ผิด): V=1→image bottom→2D top แสดงภาพกลับหัว
          const tex = new THREE.Texture(bgImg);
          tex.flipY       = true;
          tex.needsUpdate = true;
          mat = new THREE.MeshLambertMaterial({ map: tex });
          this._floorTex = tex;
        } else {
          mat = new THREE.MeshLambertMaterial({ color: 0xeeeae2 });
          this._floorTex = null;
        }
        this._lastBgImage = bgImg;  // ติดตาม bgImage เพื่อ detect change ใน update()

        this._floorMesh = new THREE.Mesh(geo, mat);
        this._floorMesh.rotation.x = -Math.PI / 2;
        this._floorMesh.position.set(COLS / 2, 0, ROWS / 2);
        this._floorMesh.receiveShadow = true;
        this.scene.add(this._floorMesh);

        // Grid — ซ่อนบางๆ เมื่อมีภาพ ให้ยังเห็น cell boundary ได้
        const gridOpacity = bgImg ? 0.12 : 0.30;
        const pts = [];
        for (let c = 0; c <= COLS; c++) pts.push(c,0.002,0, c,0.002,ROWS);
        for (let r = 0; r <= ROWS; r++) pts.push(0,0.002,r, COLS,0.002,r);
        const gg = new THREE.BufferGeometry();
        gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
        const gl = new THREE.LineSegments(gg,
          new THREE.LineBasicMaterial({ color: 0x888888, transparent: true, opacity: gridOpacity }));
        this.scene.add(gl);
        this._meshGroups.push([gl]);
      },

      // Zones
      () => {
        const cols = { start:0x1a7a2a, finish:0x33cc66, danger:0xdd3333,
                       checkpoint:0x9955ee, bonus:0xddaa00, zone:0x66aa55 };
        const meshes = [];
        for (const z of (world.zones || [])) {
          const col = cols[z.type] || 0x77cc77;
          const geo = new THREE.PlaneGeometry(z.w, z.h);
          const mat = new THREE.MeshLambertMaterial({
            color: col, transparent: true, opacity: 0.82,
            depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1
          });
          const m = new THREE.Mesh(geo, mat);
          m.rotation.x = -Math.PI / 2;
          m.position.set(z.x + z.w/2, 0.002, z.y + z.h/2);
          this.scene.add(m);
          meshes.push(m);
          if (z.label) {
            const spr = this._makeTextSprite(z.label, col);
            spr.position.set(z.x + z.w/2, 0.18, z.y + z.h/2);
            this.scene.add(spr);
            meshes.push(spr);
          }
        }
        this._meshGroups.push(meshes);
      },

      // Obstacles (static only — kicked cubes handled dynamically by _updateCubes)
      () => {
        const meshes = [];
        for (const obs of (world.obstacles || [])) {
          if (obs._kicked) continue;   // ข้าม kicked cubes
          const oh  = obs.height ?? 0.5;
          const geo = new THREE.BoxGeometry(obs.w, oh, obs.h);
          const mat = new THREE.MeshLambertMaterial({ color: this._cssToHex(obs.color, 0x4a4a6a) });
          const m   = new THREE.Mesh(geo, mat);
          m.position.set(obs.x + obs.w/2, oh/2, obs.y + obs.h/2);
          m.castShadow = m.receiveShadow = true;
          this.scene.add(m);
          meshes.push(m);
        }
        this._meshGroups.push(meshes);
      },

      // Walls
      () => {
        const meshes = [];
        const mat    = new THREE.MeshLambertMaterial({ color: 0xdd3333 });
        for (const wall of (world.walls || [])) {
          const th  = Math.max((wall.thickness ?? 0.08) * 2.2, 0.07);
          const dx  = wall.x2 - wall.x1, dz = wall.y2 - wall.y1;
          const len = Math.hypot(dx, dz);
          if (len < 0.001) continue;
          const geo = new THREE.BoxGeometry(len, WALL_H, th);
          const m   = new THREE.Mesh(geo, mat);
          m.position.set((wall.x1+wall.x2)/2, WALL_H/2, (wall.y1+wall.y2)/2);
          m.rotation.y = Math.atan2(-dz, dx);  // Z=y: 3D_dZ=+dz → atan2(-dz,dx)
          m.castShadow = m.receiveShadow = true;
          this.scene.add(m);
          meshes.push(m);
        }
        this._meshGroups.push(meshes);
      },

      // Line tracks
      () => {
        const meshes = [];
        const mat    = new THREE.MeshLambertMaterial({ color: 0x111111 });
        for (const lt of (world.lineTracks || [])) {
          const pts = lt.pts;
          if (!pts || pts.length < 2) continue;
          const n = lt.closed ? pts.length : pts.length - 1;
          for (let i = 0; i < n; i++) {
            const [x1,z1] = pts[i];
            const [x2,z2] = pts[(i+1) % pts.length];
            const len = Math.hypot(x2-x1, z2-z1);
            if (len < 0.001) continue;
            const geo = new THREE.BoxGeometry(len, 0.007, 0.13);
            const m   = new THREE.Mesh(geo, mat);
            m.position.set((x1+x2)/2, 0.0035, (z1+z2)/2);
            m.rotation.y = Math.atan2(-(z2-z1), x2-x1);  // Z=y: 3D_dZ=+(z2-z1) → atan2(-(z2-z1),dx)
            m.receiveShadow = true;
            this.scene.add(m);
            meshes.push(m);
          }
        }
        this._meshGroups.push(meshes);
      },

      // Targets + checkpoints + trail
      () => {
        this._targetMeshMap = new Map();
        const meshes = [];
        for (const t of (world.targets || [])) {
          const geo = new THREE.CylinderGeometry(t.r*.95, t.r*.95, 0.018, 22);
          const mat = new THREE.MeshLambertMaterial({ color:0xf9e2af, transparent:true, opacity:0.9 });
          const m   = new THREE.Mesh(geo, mat);
          m.position.set(t.x, 0.009, t.y);
          m.receiveShadow = true;
          this.scene.add(m);
          meshes.push(m);
          this._targetMeshMap.set(t, m);
          if (t.label) {
            const spr = this._makeTextSprite(t.label, 0xf9e2af);
            spr.position.set(t.x, 0.28, t.y);
            this.scene.add(spr);
            meshes.push(spr);
          }
        }
        for (const cp of (world.checkpoints || [])) {
          const geo = new THREE.CylinderGeometry(cp.r*.95, cp.r*.95, 0.018, 22);
          const mat = new THREE.MeshLambertMaterial({ color:0xbb88ff, transparent:true, opacity:0.85 });
          const m   = new THREE.Mesh(geo, mat);
          m.position.set(cp.x, 0.009, cp.y);
          m.receiveShadow = true;
          this.scene.add(m);
          meshes.push(m);
        }
        this._meshGroups.push(meshes);

        // Trail
        this._trailCount = 0;
        this._trailHead  = 0;
        this._buildTrailMesh();

        // Sun position
        this.sunLight.position.set(COLS*.7, 11, ROWS*.7);
        this.sunLight.target.position.set(COLS/2, 0, ROWS/2);
        const sc = this.sunLight.shadow.camera;
        const ext = Math.max(COLS, ROWS) * 0.75;
        sc.left = sc.bottom = -ext;
        sc.right = sc.top = ext;
        sc.updateProjectionMatrix();

        // init robot pos
        if (this.sim._state) {
          this._robotPosX = this.sim._state.x;
          this._robotPosZ = this.sim._state.y;
          this._robotDir  = this.sim._state.dir;
        }
      },
    ];
    return tasks;
  }

  // ─────────────────────────────────────────────────────────
  // Step 4: Warm-up — render 2 hidden frames เพื่อ compile shaders
  // ─────────────────────────────────────────────────────────
  _warmup() {
    if (!this._ready || this._warmDone) return;
    // วาง camera มุมมอง topdown overview
    const world = this.sim.world;
    const cx = (world?.COLS ?? 8) / 2;
    const cz = (world?.ROWS ?? 4) / 2;
    this.camera.position.set(cx, 7, cz + 4);
    this.camera.lookAt(cx, 0, cz);
    // render 2 frames (ทำให้ WebGL driver compile/cache shaders ล่วงหน้า)
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(() => {
      this.renderer.render(this.scene, this.camera);
      this._warmDone = true;
    });
  }

  // ─────────────────────────────────────────────────────────
  // Robot mesh
  // ─────────────────────────────────────────────────────────
  _buildRobotMesh(model) {
    // ใช้ RobotMesh3D — mesh ที่ตรงกับหุ่นจริง (launcher หรือ gripper ตาม model)
    const m = model ?? this.sim?._currentRobotModel ?? null;
    const robot = RobotMesh3D.build(window.THREE, m);
    this.robotGroup  = robot.group;
    this._wheelsL    = robot.wheelsL;
    this._wheelsR    = robot.wheelsR;
    this._statusLed  = robot.statusLed;
    this._irDots     = robot.irDots;
    this._robotUpdate = robot.update.bind(robot);
    this._robotMesh  = robot;
    this._builtModelId = m?.id ?? null;

    // ── สเกลหุ่นให้ "พอดีสนาม": ขนาดจริง(cm) ÷ cmPerCell = ขนาดเป็น cell-units ──
    //   (mesh สร้างขนาดตายตัว → สเกล X/Z ตาม footprint จริง, Y ตาม geomean ให้ดูสมส่วน)
    const cm  = this.sim?._cmPerCell || 30;
    const nom = robot.nominal || { w: 0.60, l: 0.55 };
    if (m && nom.w > 0 && nom.l > 0) {
      const sX = (m.widthCm  / cm) / nom.w;   // กว้าง (ซ้าย-ขวา) → X
      const sZ = (m.heightCm / cm) / nom.l;   // ยาว  (หน้า-หลัง) → Z
      const sY = Math.sqrt(sX * sZ);          // สูง: geomean ให้สัดส่วนดูธรรมชาติ
      this.robotGroup.scale.set(sX, sY, sZ);
    }
    // วัดจุดล่างสุด (หลังสเกล) → ใช้ยกหุ่นให้ล้อแตะพื้นพอดี (แทนค่าคงที่ 0.035 เดิม)
    const THREE = window.THREE;
    const box = new THREE.Box3().setFromObject(this.robotGroup);
    this._robotGroundY = Number.isFinite(box.min.y) ? -box.min.y : 0.035;

    this.scene.add(this.robotGroup);
  }

  /** สลับ mesh หุ่น 3D ให้ตรงกับ model ที่เลือก (เรียกตอนเปลี่ยนหุ่น / เปิด 3D) */
  rebuildRobot(model) {
    if (!this._ready || !window.THREE) return;
    const m = model ?? this.sim?._currentRobotModel ?? null;
    if ((m?.id ?? null) === this._builtModelId && this.robotGroup) return;  // ไม่เปลี่ยน → ข้าม
    if (this.robotGroup) {
      this.scene.remove(this.robotGroup);
      this.robotGroup.traverse(o => {
        if (o.geometry) o.geometry.dispose?.();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(mat => mat.dispose?.());
      });
    }
    this._buildRobotMesh(m);
  }

  _buildTrailMesh() {
    const THREE = window.THREE;
    if (this._trailMesh) this.scene.remove(this._trailMesh);
    const geo = new THREE.BufferGeometry();
    const buf = new THREE.BufferAttribute(new Float32Array(this._trailMax * 3), 3);
    buf.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', buf);
    geo.setDrawRange(0, 0);
    this._trailMesh = new THREE.Line(geo,
      new THREE.LineBasicMaterial({ color:0x4488ff, transparent:true, opacity:0.55 }));
    this._trailMesh.frustumCulled = false;
    this.scene.add(this._trailMesh);
  }

  _makeTextSprite(text, color) {
    const THREE = window.THREE;
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 56;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath(); ctx.roundRect(4,4,152,48,8); ctx.fill();
    ctx.fillStyle = '#' + (color>>>0).toString(16).padStart(6,'0');
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 80, 28);
    const tex = new THREE.CanvasTexture(canvas);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map:tex, transparent:true, depthTest:false }));
    spr.scale.set(0.70,0.24,1);
    return spr;
  }

  // ─────────────────────────────────────────────────────────
  // Per-frame updates
  // ─────────────────────────────────────────────────────────
  _updateRobot(dt) {
    const s = this.sim._state;
    if (!s || !this.robotGroup) return;
    const a = Math.min(1, dt * 18);
    this._robotPosX += (s.x - this._robotPosX) * a;
    const _targetZ = s.y;
    this._robotPosZ += (_targetZ - this._robotPosZ) * a;
    let dDir = s.dir - this._robotDir;
    while (dDir >  Math.PI) dDir -= Math.PI * 2;
    while (dDir < -Math.PI) dDir += Math.PI * 2;
    this._robotDir += dDir * Math.min(1, dt * 22);
    // ยกหุ่นให้ล้อแตะพื้นพอดี — ใช้จุดล่างสุดที่วัดไว้ (รองรับการสเกลตามสนาม)
    this.robotGroup.position.set(this._robotPosX, this._robotGroundY ?? 0.035, this._robotPosZ);
    this.robotGroup.rotation.y = Math.PI / 2 - this._robotDir;  // Z=y: forward=(cos,0,+sin) → rot=PI/2-dir
    const running = Math.abs(s.m1) > 2 || Math.abs(s.m2) > 2;
    const kickF = this.sim._pendingKickF; if (kickF) this.sim._pendingKickF = false;
    const kickB = this.sim._pendingKickB; if (kickB) this.sim._pendingKickB = false;
    if (this._robotUpdate) {
      this._robotUpdate(s.m1, s.m2, running, kickF, kickB, !!this.sim._gripper, !!this.sim._heldCan);
    } else {
      // fallback
      const spdL = (s.m1 / 100) * 0.14;
      const spdR = (s.m2 / 100) * 0.14;
      for (const w of (this._wheelsL||[])) w.rotation.x += spdL;
      for (const w of (this._wheelsR||[])) w.rotation.x += spdR;
    }
  }

  _updateTrail() {
    const s = this.sim._state;
    if (!s || !this._trailMesh) return;
    const dx = s.x - this._trailLastX, dz = s.y - this._trailLastZ;
    if (dx*dx + dz*dz < 0.004) return;
    this._trailLastX = s.x; this._trailLastZ = s.y;
    const idx = (this._trailHead % this._trailMax) * 3;
    this._trailBuf[idx] = s.x; this._trailBuf[idx+1] = 0.016; this._trailBuf[idx+2] = s.y;
    this._trailHead++;
    this._trailCount = Math.min(this._trailCount + 1, this._trailMax);
    const geo = this._trailMesh.geometry;
    const arr = geo.attributes.position.array;
    const n   = this._trailCount;
    const st  = this._trailHead - n;
    for (let i = 0; i < n; i++) {
      const src = ((st + i) % this._trailMax + this._trailMax) % this._trailMax * 3;
      arr[i*3] = this._trailBuf[src]; arr[i*3+1] = this._trailBuf[src+1]; arr[i*3+2] = this._trailBuf[src+2];
    }
    geo.setDrawRange(0, n);
    geo.attributes.position.needsUpdate = true;
  }

  _updateTargetColors() {
    if (!this._targetMeshMap) return;
    for (const [t, mesh] of this._targetMeshMap)
      mesh.material.color.setHex(t.reached ? 0x88ee88 : 0xf9e2af);
  }

  // ─────────────────────────────────────────────────────────
  // Dynamic kicked-cube meshes (sync กับ 2D physics ทุก frame)
  // ─────────────────────────────────────────────────────────
  _updateCubes(dt) {
    const THREE = window.THREE;
    if (!THREE || !this.sim.world) return;

    const kickedObs = (this.sim.world.obstacles || []).filter(o => o._kicked);
    const kickedSet = new Set(kickedObs);

    // ── ลบ mesh ของ cube ที่ไม่อยู่ใน world แล้ว (safe: collect ก่อน delete) ──
    const toRemove = [];
    for (const [obs] of this._cubeMeshes) {
      if (!kickedSet.has(obs)) toRemove.push(obs);
    }
    for (const obs of toRemove) {
      const entry = this._cubeMeshes.get(obs);
      this.scene.remove(entry.mesh);
      entry.mesh.geometry?.dispose();
      if (Array.isArray(entry.mesh.material))
        entry.mesh.material.forEach(m => m.dispose());
      else
        entry.mesh.material?.dispose();
      this._cubeMeshes.delete(obs);
    }

    for (const obs of kickedObs) {
      // ── Visual size: ใหญ่กว่า physics เพื่อมองเห็นชัด (physics ยังคงเป็น 2cm)
      // 0.18 cells = 5.4cm — สมส่วนกับหุ่น (wheel diameter ~6.3cm) ✅
      const VSIZ = 0.18;

      // ── สร้าง mesh ใหม่ถ้ายังไม่มี ─────────────────────────
      if (!this._cubeMeshes.has(obs)) {
        const geo = new THREE.BoxGeometry(VSIZ, VSIZ, VSIZ);

        // MeshPhongMaterial → มี specular highlight เห็นเหลี่ยมชัด + สีสด
        const mat = new THREE.MeshPhongMaterial({
          color    : this._cssToHex(obs.color, 0xea580c),
          shininess: 90,
          specular : 0x552211,
        });
        const mesh = new THREE.Mesh(geo, mat);

        // ── Edge lines — เน้นเหลี่ยมมุมให้ดูเป็น 3D ──────────
        const edgeGeo = new THREE.EdgesGeometry(geo);
        const edgeMat = new THREE.LineBasicMaterial({
          color: 0x1a0a00, transparent: true, opacity: 0.55,
        });
        mesh.add(new THREE.LineSegments(edgeGeo, edgeMat));

        mesh.castShadow    = true;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
        this._cubeMeshes.set(obs, { mesh });
      }

      const { mesh } = this._cubeMeshes.get(obs);

      // ── อัปเดตตำแหน่ง: วางก้นลูกบาศก์บนพื้นพอดี ────────────
      mesh.position.set(
        obs.x + obs.w * 0.5,
        VSIZ * 0.5 + 0.002,
        obs.y + obs.h * 0.5,
      );

      // ── Rolling rotation ─────────────────────────────────────
      const vx  = obs.vx ?? 0;
      const vy  = obs.vy ?? 0;
      const spd = Math.hypot(vx, vy);
      if (spd > 0.01) {
        const r = VSIZ * 0.5;
        // cap ที่ 18 rad/s ให้เห็นการหมุนชัด (ไม่เป็น blur ที่ความเร็วสูง)
        const angSpd = Math.min(spd / r, 18);
        // แกนหมุน ⊥ ทิศเคลื่อนที่ บนพื้น XZ
        this._v3a.set(-vy / spd, 0, vx / spd);
        mesh.rotateOnWorldAxis(this._v3a, angSpd * dt);
      }
    }
  }

  _clearCubeMeshes() {
    for (const [, entry] of this._cubeMeshes) {
      this.scene.remove(entry.mesh);
      entry.mesh.geometry?.dispose();
      entry.mesh.material?.dispose();
    }
    this._cubeMeshes.clear();
  }

  _updateCamera(dt) {
    const world = this.sim.world;
    const COLS = world?.COLS || 8, ROWS = world?.ROWS || 4;
    const k = Math.min(1, dt * 7);

    if (this.cameraMode === 'topdown') {
      const tcx = COLS/2 + (this._panOffset?.x ?? 0);
      const tcz = ROWS/2 + (this._panOffset?.z ?? 0);
      this._camDesired.set(tcx, 9.5, tcz);
      this.camera.position.lerp(this._camDesired, k);
      this.camera.lookAt(this._camTarget.set(tcx, 0, tcz));
      return;
    }
    if (this.cameraMode === 'free') {
      if (!this._freeTarget) {
        // Professional standard: orbit รอบกึ่งกลางสนาม ไม่ใช่ตำแหน่งหุ่น
        this._freeTarget = new THREE.Vector3(COLS / 2, 0, ROWS / 2);
      }
      const {_camYaw:yaw, _camPitch:pitch, _camDist:dist} = this;
      const cx = this._freeTarget.x + Math.cos(yaw)*Math.cos(pitch)*dist;
      const cy = this._freeTarget.y + Math.sin(pitch)*dist;
      const cz = this._freeTarget.z + Math.sin(yaw)*Math.cos(pitch)*dist;
      if (!this._freeCamPos) this._freeCamPos = this._v3a.clone().set(cx,cy,cz);
      this._freeCamPos.lerp(this._v3a.set(cx,cy,cz), k*1.5);
      this.camera.position.copy(this._freeCamPos);
      this.camera.lookAt(this._freeTarget);
      return;
    }
    // follow — Z=y: forward_3d = (cos(dir), 0, +sin(dir))
    const rx = this._robotPosX, rz = this._robotPosZ, dir = this._robotDir;
    // camera อยู่ด้านหลังหุ่น: ออกไปทิศ -forward + camYaw offset
    const camAngle = dir + Math.PI + this._camYaw;
    const {_camPitch:pitch, _camDist:dist} = this;
    // pan offset: right-drag ขณะ follow → strafe ทั้ง camera + target ไปด้วยกัน
    const pox = this._panOffset?.x ?? 0, poz = this._panOffset?.z ?? 0;
    this._camDesired.set(
      rx + Math.cos(camAngle) * Math.cos(pitch) * dist + pox,
      Math.sin(pitch) * dist + 0.3,
      rz + Math.sin(camAngle) * Math.cos(pitch) * dist + poz
    );
    this.camera.position.lerp(this._camDesired, k);
    // look-ahead ไปหน้าหุ่นนิดนึง (+ pan offset)
    this._camTarget.lerp(
      this._v3b.set(
        rx + Math.cos(dir) * 0.5 + pox,
        0.15,
        rz + Math.sin(dir) * 0.5 + poz
      ), k * 1.2
    );
    this.camera.lookAt(this._camTarget);
  }

  // ─────────────────────────────────────────────────────────
  // Main loop
  // ─────────────────────────────────────────────────────────
  update() {
    if (!this.active || !this._ready || this._buildPending) return;
    const world = this.sim.world;
    if (world) {
      // ติดตาม object identity ของ bgImage — เพื่อ detect image swap (truthy→truthy)
      if (this.sim._bgImage !== this._bgImageRef) {
        this._bgImageRef = this.sim._bgImage;
        this._bgImageVer = (this._bgImageVer + 1) & 0xFFFFF;
      }
      const h = this._worldHashVal(world);
      if (h !== this._worldHash && !this._buildPending) {
        this._worldHash = h;   // อัปเดต hash ทันทีป้องกัน rebuild ซ้ำ
        this._buildWorldAsync(() => {});
      }
    }
    const now = performance.now();
    const dt  = Math.min((now - this._lastTime) / 1000, 0.05);
    this._lastTime = now;
    this._updateRobot(dt);
    this._updateTrail();
    this._updateTargetColors();
    this._updateCubes(dt);
    this._updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
  }

  startLoop() {
    this._lastTime = performance.now();
    const loop = () => { if (!this.active) return; this.update(); this._raf = requestAnimationFrame(loop); };
    this._raf = requestAnimationFrame(loop);
  }

  stopLoop() { if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; } }

  // ─────────────────────────────────────────────────────────
  // Show / Hide
  // ─────────────────────────────────────────────────────────
  show() {
    this.active = true;
    if (!this._ready) {
      // Three.js ยังโหลดไม่เสร็จ → รอ แล้วลองใหม่
      const wait = () => { if (this._ready) this.show(); else setTimeout(wait, 50); };
      setTimeout(wait, 50);
      return;
    }
    this.renderer.domElement.style.display = 'block';
    // หุ่นเปลี่ยนตั้งแต่ build ล่าสุด? → สร้าง mesh ใหม่ให้ตรง (launcher ↔ gripper)
    if ((this.sim?._currentRobotModel?.id ?? null) !== this._builtModelId) {
      this.rebuildRobot(this.sim?._currentRobotModel ?? null);
    }
    // reset trail
    this._trailCount = 0; this._trailHead = 0;
    this._trailLastX = -999; this._trailLastZ = -999;
    if (this.sim._state) {
      this._robotPosX = this.sim._state.x;
      this._robotPosZ = this.sim._state.y;
      this._robotDir  = this.sim._state.dir;
    }
    // Reset camera ให้อยู่กลางสนามเสมอ
    const _w = this.sim.world;
    const _cx = (_w?.COLS ?? 8) / 2;
    const _cz = (_w?.ROWS ?? 4) / 2;
    if (this._camTarget) this._camTarget.set(_cx, 0.1, _cz);
    if (this.cameraMode === 'topdown') {
      this.camera?.position.set(_cx, 9.5, _cz);
    } else {
      this.camera?.position.set(_cx, 3.5, _cz + 3.5);
      this.camera?.lookAt(_cx, 0, _cz);
    }

    if (!this._warmDone || this._buildPending) {
      this._buildWorldAsync(() => { this._warmup(); this._onResize(); this.startLoop(); });
    } else {
      this._onResize();
      this.startLoop();
    }
  }

  hide() {
    this.active = false;
    this.stopLoop();
    if (this.renderer) this.renderer.domElement.style.display = 'none';
  }

  setCameraMode(mode) {
    this.cameraMode = mode; this._camYaw = 0;
    this._freeTarget = null; this._freeCamPos = null;
    this._panOffset?.set(0, 0, 0);   // reset pan ทุกครั้งที่เปลี่ยน mode
    if (mode === 'follow') { this._camPitch = 0.52; this._camDist = 3.2; }
    else if (mode === 'topdown') { this._camPitch = 1.45; }
    else {
      // free mode — reset กลับมุมมาตรฐาน side-isometric
      this._camYaw   = -0.5;
      this._camPitch = 0.62;
      this._camDist  = 8.5;
      if (this._ready) {
        const w = this.sim.world;
        this._freeTarget  = new THREE.Vector3((w?.COLS||8)/2, 0, (w?.ROWS||4)/2);
        this._freeCamPos  = null;   // null → _updateCamera จะ init ตำแหน่งใหม่ทันที
      }
    }
  }

  // ─────────────────────────────────────────────────────────
  // Controls
  // ─────────────────────────────────────────────────────────
  _setupControls() {
    const el = this.renderer.domElement;

    // ── cursor feedback ───────────────────────────────────────
    el.style.cursor = 'grab';

    // ── ปิด context menu บน canvas ───────────────────────────
    el.addEventListener('contextmenu', e => e.preventDefault());

    // ── Mouse down: robot drag > orbit > pan ─────────────────
    el.addEventListener('mousedown', e => {
      e.preventDefault();
      if (e.button === 0) {
        // ตรวจก่อนว่าคลิกโดนหุ่นไหม → ถ้าใช่ = drag robot
        const gpt = this._raycastGround(e.clientX, e.clientY);
        if (gpt && this._isNearRobot(gpt)) {
          this._robotDrag = true;
          el.style.cursor = 'move';
        } else {
          // คลิกพื้นที่ว่าง → orbit กล้อง
          this._orbitActive = true;
          this._orbitStart  = { x:e.clientX, y:e.clientY, yaw:this._camYaw, pitch:this._camPitch };
          el.style.cursor   = 'grabbing';
        }
      } else if (e.button === 2) {
        // Right click → pan (EasyEDA style)
        this._panActive = true;
        this._panStart  = {
          x: e.clientX, y: e.clientY,
          offset:     this._panOffset.clone(),
          freeTarget: this._freeTarget?.clone() ?? null,
        };
        el.style.cursor = 'move';
      }
    });

    // ── Mouse move ────────────────────────────────────────────
    el.addEventListener('mousemove', e => {
      // Robot drag — ต้องตรวจก่อน orbit/pan
      if (this._robotDrag) {
        const gpt = this._raycastGround(e.clientX, e.clientY);
        if (gpt) {
          this.sim.teleport(gpt.x, gpt.z);
          // snap 3D position ทันทีเพื่อกัน lag
          this._robotPosX = this.sim._state.x;
          this._robotPosZ = this.sim._state.y;
        }
        return;   // ไม่ทำ orbit/pan ขณะลากหุ่น
      }
      if (this._orbitActive && this._orbitStart) {
        const s = 0.006;
        this._camYaw   = this._orbitStart.yaw   + (e.clientX - this._orbitStart.x) * s;
        this._camPitch = Math.max(0.12, Math.min(1.45,
          this._orbitStart.pitch - (e.clientY - this._orbitStart.y) * s));
      }
      if (this._panActive && this._panStart) {
        this._doPan(e.clientX - this._panStart.x, e.clientY - this._panStart.y,
                    this._panStart.offset, this._panStart.freeTarget);
      }
    });

    // ── Mouse up / leave ──────────────────────────────────────
    const _endDrag = () => {
      this._orbitActive = false;
      this._panActive   = false;
      this._robotDrag   = false;
      el.style.cursor   = 'grab';
    };
    el.addEventListener('mouseup',    _endDrag);
    el.addEventListener('mouseleave', _endDrag);

    // ── Wheel zoom ────────────────────────────────────────────
    el.addEventListener('wheel', e => {
      e.preventDefault();
      this._camDist = Math.max(0.8, Math.min(14, this._camDist + e.deltaY * 0.008));
    }, { passive: false });

    // ── Touch: 1 finger orbit, 2 fingers pinch-zoom + pan ────
    let pinchDist     = null;
    let twoFingerPan  = null;

    el.addEventListener('touchstart', e => {
      e.preventDefault();
      if (e.touches.length === 1) {
        this._orbitActive = true;
        this._orbitStart  = { x:e.touches[0].clientX, y:e.touches[0].clientY,
                              yaw:this._camYaw, pitch:this._camPitch };
      } else if (e.touches.length === 2) {
        this._orbitActive = false;
        pinchDist = Math.hypot(e.touches[0].clientX-e.touches[1].clientX,
                               e.touches[0].clientY-e.touches[1].clientY);
        twoFingerPan = {
          cx: (e.touches[0].clientX + e.touches[1].clientX) / 2,
          cy: (e.touches[0].clientY + e.touches[1].clientY) / 2,
          offset:     this._panOffset.clone(),
          freeTarget: this._freeTarget?.clone() ?? null,
        };
      }
    }, { passive:false });

    el.addEventListener('touchmove', e => {
      e.preventDefault();
      if (e.touches.length === 1 && this._orbitActive && this._orbitStart) {
        const s = 0.008;
        this._camYaw   = this._orbitStart.yaw   + (e.touches[0].clientX - this._orbitStart.x) * s;
        this._camPitch = Math.max(0.12, Math.min(1.45,
          this._orbitStart.pitch - (e.touches[0].clientY - this._orbitStart.y) * s));
      } else if (e.touches.length === 2) {
        // Pinch zoom
        if (pinchDist !== null) {
          const d = Math.hypot(e.touches[0].clientX-e.touches[1].clientX,
                               e.touches[0].clientY-e.touches[1].clientY);
          this._camDist = Math.max(0.8, Math.min(14, this._camDist * (pinchDist/d)));
          pinchDist = d;
        }
        // Two-finger pan
        if (twoFingerPan) {
          const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
          const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
          this._doPan(cx - twoFingerPan.cx, cy - twoFingerPan.cy,
                      twoFingerPan.offset, twoFingerPan.freeTarget);
        }
      }
    }, { passive:false });

    el.addEventListener('touchend', () => {
      this._orbitActive = false;
      pinchDist = null; twoFingerPan = null;
    });
  }

  // ── Robot drag helpers ────────────────────────────────────────

  /** Raycast mouse → พื้นสนาม (y=0 plane) — คืน THREE.Vector3 หรือ null */
  _raycastGround(clientX, clientY) {
    const THREE = window.THREE;
    if (!THREE || !this.camera) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx =  ((clientX - rect.left) / rect.width)  * 2 - 1;
    const ny = -((clientY - rect.top)  / rect.height)  * 2 + 1;
    if (!this._raycaster)   this._raycaster   = new THREE.Raycaster();
    if (!this._groundPlane) this._groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const pt = new THREE.Vector3();
    const hit = this._raycaster.ray.intersectPlane(this._groundPlane, pt);
    return hit ? pt : null;
  }

  /** ตรวจว่า ground point อยู่ในระยะ pick ของหุ่น (ใหญ่กว่า radius จริงนิดนึงเพื่อ UX) */
  _isNearRobot(gpt) {
    const R = (this.sim.physics?.ROBOT_R ?? 0.38) * 2.0;   // pickup zone = 2× robot radius
    return Math.hypot(gpt.x - this._robotPosX, gpt.z - this._robotPosZ) < R;
  }

  // ── Pan helper — แปลง screen delta → world-space offset ──────
  // ใช้ camera forward direction ที่ project บน ground plane (XZ)
  // ผลลัพธ์เหมือน EasyEDA: drag ขวา = content เลื่อนขวา
  _doPan(dx, dy, baseOffset, baseFreeTarget) {
    const THREE = window.THREE;
    if (!THREE || !this._panOffset) return;

    // ความเร็ว pan proportional กับ camDist (zoom-aware)
    const speed = this._camDist * 0.0012;  // เดิม 0.003 → ช้าลง ~2.5×

    // Camera forward projected บน ground plane
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);  // topdown edge case
    fwd.normalize();

    // Right vector (XZ plane)
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();

    // Pan delta — drag direction = content moves in that direction
    const pd = new THREE.Vector3()
      .addScaledVector(right, -dx * speed)
      .addScaledVector(fwd,    dy * speed);

    // อัปเดต pan offset (ใช้ใน topdown + follow)
    this._panOffset.copy(baseOffset).add(pd);

    // อัปเดต free camera orbit center โดยตรง
    if (this.cameraMode === 'free' && this._freeTarget && baseFreeTarget) {
      this._freeTarget.copy(baseFreeTarget).add(pd);
    }
  }

  // ─────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────
  _worldHashVal(w) {
    // ใช้ _bgImageVer (version counter) แทน boolean — detect image swap ได้แม้ truthy→truthy
    const bgFlag    = this._bgImageVer & 0xFFFFF;
    const staticObs = (w.obstacles||[]).filter(o => !o._kicked).length;
    return (w.walls?.length??0)*100003 ^ (w.zones?.length??0)*10007 ^
           staticObs*1009 ^ (w.lineTracks?.length??0)*101 ^
           (w.COLS??8)*7 ^ (w.ROWS??4)*3 ^ bgFlag;
  }

  _disposeGroup(arr) {
    for (const o of arr) {
      this.scene.remove(o);
      o.geometry?.dispose();
      if (o.material) { o.material.map?.dispose(); o.material.dispose(); }
    }
  }

  _cssToHex(color, fallback = 0x888888) {
    if (!color) return fallback;
    if (color[0] === '#') return parseInt(color.slice(1), 16) || fallback;
    const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m) return (parseInt(m[1])<<16)|(parseInt(m[2])<<8)|parseInt(m[3]);
    return fallback;
  }

  _onResize() {
    if (!this.renderer) return;
    const w = this.container.clientWidth  || 576;
    const h = this.container.clientHeight || 288;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.hide();
    if (this._ro) this._ro.disconnect();
    this._clearCubeMeshes();
    for (const g of this._meshGroups) this._disposeGroup(g);
    if (this._floorMesh) {
      this._floorMesh.geometry.dispose();
      this._floorMesh.material.map?.dispose();   // dispose floor texture ถ้ามี (image map)
      this._floorMesh.material.dispose();
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.parentNode?.removeChild(this.renderer.domElement);
    }
  }
}
