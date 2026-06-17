/* ============================================================
 *  exec.js — Arduino-style async interpreter
 *  Execution model: setup() once → loop() forever
 * ============================================================ */

const BREAK_SIG    = Symbol('break');
const CONTINUE_SIG = Symbol('continue');
class ReturnSig { constructor(v) { this.v = v; } }

// ─── Scoped environment ──────────────────────────────────────
class Env {
  constructor(parent = null) { this.vars = new Map(); this.parent = parent; }
  get(name) {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name);
    throw new Error(`ตัวแปร '${name}' ยังไม่ได้ประกาศ`);
  }
  set(name, val) {
    let e = this;
    while (e) { if (e.vars.has(name)) { e.vars.set(name, val); return; } e = e.parent; }
    this.vars.set(name, val);
  }
  define(name, val) { this.vars.set(name, val); }
  has(name)  { return this.vars.has(name) || (this.parent ? this.parent.has(name) : false); }
  child()    { return new Env(this); }
}

// ─── Arduino constants pre-loaded into global env ────────────
const ARDUINO_GLOBALS = {
  HIGH: 1, LOW: 0, INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2,
  true: 1, false: 0,
  LED_BUILTIN: 13,
  PI: Math.PI, TWO_PI: Math.PI * 2, HALF_PI: Math.PI / 2,
  // Analog pins (Uno numbering)
  A0: 14, A1: 15, A2: 16, A3: 17, A4: 18, A5: 19, A6: 20, A7: 21,
};

// ─── Executor ────────────────────────────────────────────────
class Executor {
  constructor(sim, onLog) {
    this.sim     = sim;
    this.onLog   = onLog;
    this.funcs   = {};
    this.global  = new Env();
    this.stopped = false;
    this._iter   = 0;
    this._lastAdvMs  = 0;   // เวลา sim ครั้งล่าสุดที่ _yield เห็น (กันเดินซ้ำกับ delay)
    this._lastTickMs = 0;   // นาฬิกาจริงครั้งล่าสุดที่ _yield เดินเวลา
    this._pendingSim = 0;   // เวลา sim ที่ยังต้องเดินเป็น sub-step (วินาที)
    this._startMs = 0;
  }

  stop() { this.stopped = true; this.sim._stopped = true; }

  async _yield() {
    if (this.stopped) throw new Error('Stopped');

    // ── ปล่อย event loop ทุกครั้ง เพื่อให้ performance.now() อัปเดตจริง ──
    // ถ้าไม่ await เลย → JS วน sync → now() คืนค่าเดิม → realElapsed=0 ตลอด → หุ่นไม่ขยับ
    await new Promise(r => setTimeout(r, 0));

    // ── Export vars snapshot → DataPanel Variables tab (throttled ทุก 300ms real-time) ──
    // FIX BUG-D: ทำให้ Variables tab แสดงค่าตัวแปลจริงขณะรัน
    {
      const _envNow = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (_envNow - (this._lastEnvExport ?? 0) > 300) {
        this._lastEnvExport = _envNow;
        const snap = {};
        this.global.vars.forEach((v, k) => {
          snap[k] = typeof v === 'number' ? v : String(v ?? '');
        });
        window._lastExecEnv = snap;
      }
    }

    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());

    // ถ้า delay/sleep เพิ่งเดินเวลา sim → resync เพื่อไม่เดินซ้ำ
    if (this.sim._simMs !== this._lastAdvMs) {
      this._lastAdvMs  = this.sim._simMs;
      this._lastTickMs = now;
      this._pendingSim = 0;
      return;
    }

    // สะสมเวลา sim จากเวลาจริงที่ผ่านไป
    const realElapsed = now - this._lastTickMs;
    if (realElapsed >= 1) {  // ≥1ms (ไม่ใช่ 16ms — เพราะ setTimeout(0) กิน ~4ms อยู่แล้ว)
      this._pendingSim += realElapsed * this.sim.speedFactor / 1000;
      this._lastTickMs = now;
    }

    // เดิน 1 sub-step จากคิว
    if (this._pendingSim > 0.0001) {
      const MAX_STEP_CELL = 0.05;
      const maxSpd = this.sim.physics?.MAX_SPD ?? 4.5;
      const spdNow = Math.max(Math.abs(this.sim._state.m1), Math.abs(this.sim._state.m2)) / 100 * maxSpd;
      const dt = spdNow > 0.001
        ? Math.min(this._pendingSim, MAX_STEP_CELL / spdNow, 0.016)
        : Math.min(this._pendingSim, 0.016);
      this.sim._advance(dt);
      this._pendingSim -= dt;
      this._lastAdvMs = this.sim._simMs;

      // วาดภาพเมื่อหมด sub-step ในคิว
      if (this._pendingSim < 0.001) {
        this.sim.draw();
      }
    }
  }

  // ── Entry point ───────────────────────────────────────────
  async run(ast) {
    this.stopped      = false;
    this.sim._stopped = false;
    this._iter        = 0;
    this._lastAdvMs   = 0;
    this._pendingSim  = 0;
    this._lastTickMs  = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._startMs     = Date.now();
    this.funcs        = {};
    this.global       = new Env();

    // Calibrate gyro = ยึดทิศตอนวางหุ่นยนต์ เป็น 0° reference สำหรับ razorMove
    if (this.sim.gyroZero) this.sim.gyroZero();

    // Sim-to-Real: รีเซ็ตแบตเต็ม + reseed RNG ทุกครั้งที่ Run → noise/แบต เกิดซ้ำได้ (deterministic)
    if (typeof RealismModel !== 'undefined') RealismModel.resetRun();

    // หุ่นคีบ: คายมือ + คืนกระป๋องกลับตำแหน่งเริ่มต้น ทุกครั้งที่ Run (เริ่มจากสถานะมาตรฐาน)
    if (this.sim.resetGripper) this.sim.resetGripper();
    else if (this.sim.resetCans) this.sim.resetCans();

    // เดินตามเส้น PID: ล้าง integral/prevErr ทุกครั้งที่ Run (กัน windup ค้างจากรอบก่อน)
    this._lineI = 0;
    this._linePrevErr = 0;

    // Load Arduino constants
    for (const [k, v] of Object.entries(ARDUINO_GLOBALS)) this.global.define(k, v);

    // Collect all function declarations first
    for (const node of ast.body) {
      if (node.type === 'FuncDecl' && node.body) this.funcs[node.name] = node;
    }

    // Run global variable declarations
    for (const node of ast.body) {
      if (node.type === 'VarDecl') {
        this.global.define(node.name, node.init ? await this._expr(node.init, this.global) : 0);
      } else if (node.type === 'ArrayDecl') {
        await this._execStmt(node, this.global);
      }
    }

    // ── Execution model (รองรับหลายภาษา) ──────────────────
    //   Arduino: setup() ครั้งเดียว → loop() วนไม่จบ
    //   C-style: main() ครั้งเดียว
    //   Script (Python/JS): รันจากบนลงล่าง ไม่ต้องมีฟังก์ชันหลัก
    if (this.funcs['setup']) await this._call('setup', [], this.global);

    if (this.funcs['loop']) {
      while (!this.stopped) {
        await this._yield();
        await this._call('loop', [], this.global);
      }
    } else if (this.funcs['main']) {
      await this._call('main', [], this.global);
    } else if (!this.funcs['setup']) {
      // Script mode: ไม่มี setup/loop/main → รัน global statements จากบนลงล่าง
      for (const node of ast.body) {
        if (this.stopped) break;
        if (node.type === 'FuncDecl' || node.type === 'VarDecl' || node.type === 'ArrayDecl') continue;
        await this._execStmt(node, this.global);
      }
    }
  }

  // ── Function call ─────────────────────────────────────────
  async _call(name, args, env) {
    const bi = this._builtins[name];
    if (bi) return await bi.call(this, args);

    const fn = this.funcs[name];
    if (!fn) throw new Error(`ไม่พบฟังก์ชัน ${name}()`);

    const local = env.child();
    fn.params.forEach((p, i) => local.define(p.name, args[i] ?? 0));
    const r = await this._block(fn.body, local);
    return r instanceof ReturnSig ? r.v : 0;
  }

  // ── Block / Statement ─────────────────────────────────────
  async _block(node, env) {
    const local = env.child();
    for (const s of node.body) {
      const r = await this._execStmt(s, local);
      if (r === BREAK_SIG || r === CONTINUE_SIG || r instanceof ReturnSig) return r;
    }
  }

  async _execStmt(node, env) {
    await this._yield();
    switch (node.type) {
      case 'Block':    return this._block(node, env);
      case 'FuncDecl': if (node.body) this.funcs[node.name] = node; return;

      case 'VarDecl': {
        const v = node.init ? await this._expr(node.init, env) : 0;
        env.define(node.name, v); return;
      }
      case 'ArrayDecl': {
        let arr;
        if (node.init) { arr = []; for (const el of node.init.elems) arr.push(await this._expr(el, env)); }
        else { const sz = node.size ? Math.max(0, await this._expr(node.size, env)|0) : 0; arr = new Array(sz).fill(0); }
        env.define(node.name, arr); return;
      }

      case 'ExprStmt': await this._expr(node.expr, env); return;

      case 'If': {
        const cond = await this._expr(node.cond, env);
        if (cond) return this._execStmt(node.then, env);
        if (node.els) return this._execStmt(node.els, env);
        return;
      }

      case 'Switch': {
        const val = await this._expr(node.val, env);
        let matched = false;
        for (const c of node.cases) {
          if (!matched && c.value !== null) {
            const cv = await this._expr(c.value, env);
            if (cv == val) matched = true;
          }
          if (matched || c.value === null) {
            matched = true;
            for (const s of c.body) {
              const r = await this._execStmt(s, env);
              if (r === BREAK_SIG) return;
              if (r === CONTINUE_SIG || r instanceof ReturnSig) return r;
            }
          }
        }
        return;
      }

      case 'While': {
        while (true) {
          await this._yield();
          if (!await this._expr(node.cond, env)) break;
          const r = await this._execStmt(node.body, env);
          if (r === BREAK_SIG) break;
          if (r === CONTINUE_SIG) continue;
          if (r instanceof ReturnSig) return r;
        }
        return;
      }

      case 'DoWhile': {
        do {
          await this._yield();
          const r = await this._execStmt(node.body, env);
          if (r === BREAK_SIG) break;
          if (r === CONTINUE_SIG) continue;
          if (r instanceof ReturnSig) return r;
          if (!await this._expr(node.cond, env)) break;
        } while (true);
        return;
      }

      case 'For': {
        const fe = env.child();
        if (node.init) await this._execStmt(node.init, fe);
        while (true) {
          await this._yield();
          if (node.cond && !await this._expr(node.cond, fe)) break;
          const r = await this._execStmt(node.body, fe);
          if (r === BREAK_SIG) break;
          if (r instanceof ReturnSig) return r;
          if (node.upd) await this._expr(node.upd, fe);
        }
        return;
      }

      case 'Return': return new ReturnSig(node.val ? await this._expr(node.val, env) : 0);
      case 'Break':    return BREAK_SIG;
      case 'Continue': return CONTINUE_SIG;

      default: throw new Error(`Unknown stmt: ${node.type}`);
    }
  }

  // ── Expressions ───────────────────────────────────────────
  async _expr(node, env) {
    switch (node.type) {
      case 'Num':   return node.value;
      case 'Str':   return node.value;
      case 'Ident': return env.get(node.name);

      case 'Index': {
        const arr = await this._expr(node.array, env);
        const idx = await this._expr(node.index, env);
        return Array.isArray(arr) ? (arr[idx|0] ?? 0) : 0;
      }

      case 'BinOp': {
        const l = await this._expr(node.left, env);
        const r = await this._expr(node.right, env);
        return this._binop(node.op, l, r);
      }

      case 'Unary': return this._unary(node, env);

      case 'Ternary': {
        const c = await this._expr(node.cond, env);
        return c ? this._expr(node.then, env) : this._expr(node.els, env);
      }

      case 'Assign': {
        const val = await this._evalAssign(node, env);
        await this._assignTo(node.target, val, env);
        return val;
      }

      case 'Call': {
        const args = [];
        for (const a of node.args) args.push(await this._expr(a, env));
        return this._call(node.name, args, env);
      }

      case 'MethodCall': {
        const args = [];
        for (const a of node.args) args.push(await this._expr(a, env));
        return this._methodCall(node.obj, node.method, args, env);
      }

      case 'Member': {
        // e.g., Serial (just return object ref as string)
        const obj = await this._expr(node.obj, env);
        return obj?.[node.prop] ?? 0;
      }

      default: throw new Error(`Unknown expr: ${node.type}`);
    }
  }

  async _methodCall(objNode, method, args, env) {
    // Determine object name for built-in objects
    const objName = objNode.type === 'Ident' ? objNode.name : null;

    if (objName === 'Serial') {
      const str = args.map(a => typeof a === 'number'
        ? (Number.isInteger(a) ? String(a) : a.toFixed(4))
        : String(a ?? '')).join('');
      if (method === 'println') this.onLog(str);
      else if (method === 'print') this.onLog(str);
      else if (method === 'begin') {} // ignore baud rate
      return 0;
    }

    // String methods on actual string values
    const obj = await this._expr(objNode, env);
    if (typeof obj === 'string') {
      if (method === 'length')    return obj.length;
      if (method === 'charAt')    return obj.charCodeAt(args[0]|0);
      if (method === 'indexOf')   return obj.indexOf(String(args[0]??''));
      if (method === 'substring') return obj.substring(args[0]|0, args[1]|0);
      if (method === 'toInt')     return parseInt(obj) || 0;
      if (method === 'toFloat')   return parseFloat(obj) || 0;
    }
    return 0;
  }

  _binop(op, l, r) {
    switch (op) {
      case '+': return typeof l === 'string' || typeof r === 'string' ? String(l)+String(r) : l+r;
      case '-': return l-r; case '*': return l*r;
      case '/': return r!==0 ? l/r : 0;
      case '%': return r!==0 ? l%r : 0;
      case '==': return +(l==r); case '!=': return +(l!=r);
      case '<':  return +(l<r);  case '>':  return +(l>r);
      case '<=': return +(l<=r); case '>=': return +(l>=r);
      case '&&': return +(l&&r); case '||': return +(l||r);
      default: return 0;
    }
  }

  async _unary(node, env) {
    if (node.op === '!')   return +(!(await this._expr(node.expr, env)));
    if (node.op === 'neg') return -(await this._expr(node.expr, env));
    if (node.op === 'cast')return +(await this._expr(node.expr, env));
    if (node.op === '~')   return ~(await this._expr(node.expr, env));
    const cur = await this._expr(node.expr, env);
    if (node.op === '++pre')  { await this._assignTo(node.expr, cur+1, env); return cur+1; }
    if (node.op === '--pre')  { await this._assignTo(node.expr, cur-1, env); return cur-1; }
    if (node.op === '++post') { await this._assignTo(node.expr, cur+1, env); return cur; }
    if (node.op === '--post') { await this._assignTo(node.expr, cur-1, env); return cur; }
  }

  async _evalAssign(node, env) {
    if (node.op === '=') return this._expr(node.value, env);
    const cur = await this._expr(node.target, env);
    const rhs = await this._expr(node.value, env);
    return { '+=':cur+rhs, '-=':cur-rhs, '*=':cur*rhs, '/=':rhs?cur/rhs:0, '%=':cur%rhs }[node.op] ?? cur;
  }

  async _assignTo(target, val, env) {
    if (target.type === 'Ident')  { env.set(target.name, val); return; }
    if (target.type === 'Index')  {
      const arr = await this._expr(target.array, env);
      if (Array.isArray(arr)) arr[await this._expr(target.index, env)|0] = val;
      return;
    }
  }

  // ── Built-in Arduino / robot functions ────────────────────
  get _builtins() {
    const sim  = this.sim;
    const self = this;

    const fmtLog = (args) => {
      if (!args.length) return '';
      if (typeof args[0] === 'string') {
        // printf-style substitution
        let i = 1;
        return args[0].replace(/%[-+]?\d*\.?\d*[diouxXeEfFgGscp%]/g, (m) => {
          if (m === '%%') return '%';
          const v = args[i++];
          if (m.includes('d')||m.includes('i')) return String(Math.trunc(+v||0));
          if (m.includes('f')||m.includes('F')) return (+v||0).toFixed(2);
          if (m.includes('s')) return String(v??'');
          return String(v??'');
        });
      }
      return args.map(a => typeof a==='number' ? (Number.isInteger(a)?a:+a.toFixed(4)) : String(a??'')).join(' ');
    };

    const builtins = {
      // ── Arduino I/O ──
      async pinMode([pin, mode]) { sim.pinMode(pin|0, mode|0); },
      async digitalWrite([pin, val]) { sim.digitalWrite(pin|0, val|0); },
      digitalRead([pin])  { return sim.digitalRead(pin|0); },
      analogRead([pin])   { return sim.analogRead(pin|0); },
      async analogWrite([pin, val]) { sim.analogWrite(pin|0, Math.max(0,Math.min(255, val|0))); },

      // ── Timing ──
      async delay([ms=0]) { await sim.sleep(Math.max(0, ms)); },
      async delayMicroseconds([us=0]) { await sim.sleep(Math.max(0, us/1000)); },
      // ใช้เวลา simulation (_simMs) ให้ตรงกับ delay() — ไม่เพี้ยนเมื่อปรับ speed slider
      millis()  { return Math.floor(sim._simMs); },
      micros()  { return Math.floor(sim._simMs * 1000); },

      // ── Serial ──
      // (handled by _methodCall for Serial.print/println)

      // ── Output / legacy ──
      async lcd(args) { self.onLog(fmtLog(args)); },
      async printf(args) { self.onLog(fmtLog(args)); },
      async Serial_println(args) { self.onLog(fmtLog(args)); },

      // ── Audio ──
      async beep([freq=1000, dur=200]) { sim.playBeep(freq, dur); await sim.sleep(dur); },

      // ── Launcher ───────────────────────────────────────────
      async kickF() { if(sim.kickF) sim.kickF(); await sim.sleep(300); },
      async kickB() { if(sim.kickB) sim.kickB(); await sim.sleep(300); },

      // ── Gripper (หุ่นคีบกระป๋อง) ─────────────────────────────
      async gripClose() { sim.gripClose?.(); await sim.sleep(300); },
      async gripOpen()  { sim.gripOpen?.();  await sim.sleep(300); },

      // ── Line array 8-ch + PID (เดินตามเส้น) ──────────────────
      linePos()  { return self._linePos([14,15,16,17,18,19,20,21]); },   // A0–A7 หน้า
      linePosB() { return self._linePos([22,23,24,25,26,27,28,29]); },   // A8–A15 หลัง
      onLine()   { return [14,15,16,17,18,19,20,21].some(p => sim.analogRead(p) < 400) ? 1 : 0; },
      /** เดินตามเส้น PID เต็ม (P+I+D) แบบ razorS3 — 1 สเต็ป ใช้ในลูป forever */
      async lineFollow([speed=60, kp=0.6, ki=0, kd=0.1]) {
        const sp  = +speed || 60;
        const err = self._linePos([14,15,16,17,18,19,20,21]);   // -100..100 (0=กลาง)
        // PID แบบ razorS3: integral สะสม (clamp กัน windup) + derivative + state ต่อเนื่องระหว่าง loop
        self._lineI = Math.max(-100, Math.min(100, (self._lineI || 0) + err * 0.01));
        const deriv = (err - (self._linePrevErr || 0)) / 0.01;
        self._linePrevErr = err;
        const corr = ((+kp || 0.6) * err + (+ki || 0) * self._lineI + (+kd || 0) * deriv) / 100 * sp;
        sim.setMotors(
          Math.max(-100, Math.min(100, sp + corr)),
          Math.max(-100, Math.min(100, sp - corr))
        );
        await sim.sleep(8);
      },
      // ── ตามเส้น + ไจโร (เดิน 1 ช่วงเวลา) — รวม PID เส้น + heading-hold ไจโร ──
      //   args: (dir, ทิศ, ความเร็วต้น, speed, time, KPเส้น, KDเส้น, KPไจโร, KDไจโร, เร่ง, ชะลอ)
      async lineGyroDir([dir=1,angle=0,startSpeed=30,spd=50,timeMs=1000,kpL=0.5,kdL=2,kpG=0.8,kdG=0.1,rampUp=0,rampDown=0]) {
        await self._lineGyroMove(+dir,+angle,+spd,+timeMs,+kpL,+kdL,+kpG,+kdG,+rampUp,+rampDown,+startSpeed);
      },
      async lineGyroVal([dir=1,angle=0,startSpeed=30,spd=50,timeMs=1000,kpL=0.5,kdL=2,kpG=0.8,kdG=0.1,rampUp=0,rampDown=0]) {
        await self._lineGyroMove(+dir,+angle,+spd,+timeMs,+kpL,+kdL,+kpG,+kdG,+rampUp,+rampDown,+startSpeed);
      },
      async tone([pin, freq, dur=200]) { sim.playBeep(freq, dur); if (dur) await sim.sleep(dur); },
      noTone() {},

      // ── ANT-S2 Robot Library ──────────────────────────────
      motorL([v=0])          { sim._state.m1 = Math.max(-100, Math.min(100, +v||0)); },
      motorR([v=0])          { sim._state.m2 = Math.max(-100, Math.min(100, +v||0)); },
      fd([p=50])             { const s=Math.min(100,Math.abs(+p||0)); sim.setMotors(s, s); },
      fd2([l=0,r=0])         { sim.setMotors(Math.max(-100,Math.min(100,+l||0)), Math.max(-100,Math.min(100,+r||0))); },
      bk([p=50])             { const s=Math.min(100,Math.abs(+p||0)); sim.setMotors(-s, -s); },
      bk2([l=0,r=0])         { const a=Math.min(100,Math.abs(+l||0)),b=Math.min(100,Math.abs(+r||0)); sim.setMotors(-a,-b); },
      ao()                   { sim.hardBrake(); },
      // ── Spin / Turn ───────────────────────────────────────
      sr([p=50])             { const s=Math.min(100,Math.abs(+p||0)); sim.setMotors( s,-s); },
      sl([p=50])             { const s=Math.min(100,Math.abs(+p||0)); sim.setMotors(-s, s); },
      tr([p=50])             { const s=Math.min(100,Math.abs(+p||0)); sim.setMotors( s, 0); },
      tl([p=50])             { const s=Math.min(100,Math.abs(+p||0)); sim.setMotors( 0, s); },
      stop_motor()           { sim.hardBrake(); },
      // ── Buzzer ────────────────────────────────────────────
      async Beep([freq=1000,dur=200]) { sim.playBeep(+freq||1000,+dur||200); await sim.sleep(+dur||200); },
      async sleep([ms=1000]) { await sim.sleep(ms); },

      // ── Math ──
      abs([x=0])           { return Math.abs(x); },
      sqrt([x=0])          { return Math.sqrt(Math.max(0,x)); },
      pow([x=0,y=0])       { return Math.pow(x,y); },
      sq([x=0])            { return x*x; },
      sin([x=0])           { return Math.sin(x); },
      cos([x=0])           { return Math.cos(x); },
      tan([x=0])           { return Math.tan(x); },
      floor([x=0])         { return Math.floor(x); },
      ceil([x=0])          { return Math.ceil(x); },
      round([x=0])         { return Math.round(x); },
      min([a=0,b=0])       { return Math.min(a,b); },
      max([a=0,b=0])       { return Math.max(a,b); },
      map([v,a,b,c,d])     { return b===a ? c : Math.trunc((v-a)*(d-c)/(b-a)+c); },
      constrain([v,lo,hi]) { return Math.max(lo,Math.min(hi,v)); },
      random([lo,hi])      { return hi==null ? Math.floor(Math.random()*lo) : lo+Math.floor(Math.random()*(hi-lo)); },
      randomSeed()         {},
      isnan([x])           { return +isNaN(x); },

      // ── Virtual Sensors (engine/sensors/VirtualSensors.js) ─
      // ── Gyroscope ─────────────────────────────────────────
      /** อ่านมุม yaw (องศา) — สะสมจาก gyroZero() */
      gyroRead()           { return sim.gyroRead(); },
      /** รีเซ็ต gyro เป็น 0° */
      gyroZero()           { sim.gyroZero(); },

      // ── Gyro-assisted Movement (RazorRobot High-Level) ────
      /**
       * เดินหน้าตรง X เซนติเมตร โดยใช้ Gyro แก้ทิศ (ป้องกันเบี้ยว)
       * @param {number} speed  0-100 (default 60)
       * @param {number} cm     ระยะทาง cm (default 30)
       */
      async gyroDrive([speed=60, cm=30]) {
        sim.gyroZero(); sim.encoderReset();
        const KP = sim._robotConfig?.gyroDriveKP ?? 1.2;
        const targetCm = Math.abs(+cm || 0);
        const spd = Math.min(100, Math.abs(+speed || 60));
        while (sim.distCm() < targetCm) {
          const err = sim.gyroRead();
          const corr = err * KP;
          sim.setMotors(
            Math.max(10, Math.min(100, spd - corr)),
            Math.max(10, Math.min(100, spd + corr))
          );
          await sim.sleep(10);
        }
        sim.setMotors(0, 0);
        await sim.sleep(sim._robotConfig?.gyroDriveBrakeMs ?? 80);
      },

      /**
       * เลี้ยวแม่นยำด้วย Gyro
       * @param {number} deg    องศา: + = ขวา, - = ซ้าย (default 90)
       * @param {number} speed  0-100 (default 50)
       */
      async gyroTurn([deg=90, speed=50]) {
        sim.gyroZero();
        const d   = (+deg || 0) >= 0 ? 1 : -1;
        const target = Math.abs(+deg || 90);
        const spd = Math.min(100, Math.abs(+speed || 50));
        const threshold = sim._robotConfig?.gyroTurnThreshold ?? 2.0;
        const slowRatio = sim._robotConfig?.gyroTurnSlowRatio ?? 0.55;
        while (Math.abs(sim.gyroRead()) < target - threshold) {
          const rem = target - Math.abs(sim.gyroRead());
          const s   = rem < 20 ? Math.max(25, spd * slowRatio) : spd;
          sim.setMotors(d * s, -(d * s));
          await sim.sleep(10);
        }
        sim.setMotors(0, 0);
        await sim.sleep(sim._robotConfig?.gyroTurnBrakeMs ?? 120);
      },

      // ── RAZORS3: PID Move (gyro auto-zero ตอนกด Run) ─────────
      //   args: dir, angle, spd, timeMs, kp, ki, kd, rampUp, rampDown, startSpeed
      //   rampUp/rampDown = soft start–stop (ms) | rampUp=rampDown=0 → ความเร็วคงที่
      /** แบบแรก: ทิศจาก dropdown (0°/90°/180°/270°/45°/135°/225°/315°) */
      async razorMoveDir([dir=1,angle=0,spd=60,timeMs=1000,kp=1.2,ki=0,kd=0.1,rampUp=0,rampDown=0,startSpeed=30]) {
        await self._razorMoveSimple(+dir,+angle,+spd,+timeMs,+kp,+ki,+kd,+rampUp,+rampDown,+startSpeed);
      },
      /** แบบ lv': ทิศเป็นค่าตัวเลขพิมพ์/เสียบได้ */
      async razorMoveVal([dir=1,angle=0,spd=60,timeMs=1000,kp=1.2,ki=0,kd=0.1,rampUp=0,rampDown=0,startSpeed=30]) {
        await self._razorMoveSimple(+dir,+angle,+spd,+timeMs,+kp,+ki,+kd,+rampUp,+rampDown,+startSpeed);
      },

      // ── RAZORS3: หมุน — spin in place, NO PID ─────────────────
      async razorTurnDir([dir=1,angle=0,maxSpd=80,minSpd=30,stopAt=3,timeMs=2000]) {
        await self._razorTurn(+dir,+angle,+maxSpd,+minSpd,+stopAt,+timeMs);
      },
      async razorTurnVal([dir=1,angle=0,maxSpd=80,minSpd=30,stopAt=3,timeMs=2000]) {
        await self._razorTurn(+dir,+angle,+maxSpd,+minSpd,+stopAt,+timeMs);
      },

      // ── RAZORS3: ดิฟ — Differential Drive ────────────────────
      async razorDiffDir([dir=1,angle=0,maxSpd=80,minSpd=0,stopAt=3,timeMs=2000]) {
        await self._razorDiff(+dir,+angle,+maxSpd,+minSpd,+stopAt,+timeMs);
      },
      async razorDiffVal([dir=1,angle=0,maxSpd=80,minSpd=0,stopAt=3,timeMs=2000]) {
        await self._razorDiff(+dir,+angle,+maxSpd,+minSpd,+stopAt,+timeMs);
      },

      // ── TOF / Ultrasonic Distance Sensors ─────────────────
      /** ระยะหน้า (cm) */
      tofFront()           { return sim.tofFront(); },
      /** ระยะซ้าย (cm) */
      tofLeft()            { return sim.tofLeft();  },
      /** ระยะขวา (cm) */
      tofRight()           { return sim.tofRight(); },
      /** ระยะหลัง (cm) */
      tofBack()            { return sim.tofBack();  },
      /** alias สำหรับ sonar sensor */
      getDistance([angle=0])  {
        if (!sim.raycaster) return 200;
        return sim.raycaster.cast(sim._state.x, sim._state.y, sim._state.dir + angle*Math.PI/180).distCm;
      },
      /** อ่าน sonar ตัวที่ i ที่วางไว้ใน Robot Designer (cm) */
      sonar([i=0])         { return sim.sonarRead ? sim.sonarRead(i|0) : 200; },
      /** จำนวน sonar ที่ติดตั้ง */
      sonarCount()         { return sim.sonarCount ? sim.sonarCount() : 0; },

      // ── Encoder ───────────────────────────────────────────
      /** tick ล้อซ้าย (สะสมจาก encoderReset()) */
      encoderLeft()        { return sim.encoderLeft();  },
      /** tick ล้อขวา */
      encoderRight()       { return sim.encoderRight(); },
      /** รีเซ็ต encoder */
      encoderReset()       { sim.encoderReset(); },
      /** ระยะทางรวม (cm) */
      distCm()             { return sim.distCm(); },

      // ── Color Sensor ──────────────────────────────────────
      /** อ่านสีพื้น: 'white'|'black'|'start'|'finish'|'danger' */
      colorRead()          { return sim.colorRead(); },

      // เซ็นเซอร์สี TCS34725 — อ่าน 4 ช่องพร้อมกัน คืนค่า 0-1000
      /** ความเข้มแดง (0-1000) */
      colorR()             { return sim.colorR(); },
      /** ความเข้มเขียว (0-1000) */
      colorG()             { return sim.colorG(); },
      /** ความเข้มน้ำเงิน (0-1000) */
      colorB()             { return sim.colorB(); },
      /** clear / ความสว่างรวม (0-1000) */
      colorC()             { return sim.colorC(); },

      // ── Language aliases (รองรับหลายภาษาในอนาคต) ──────────
      //   Python: print() = Serial.println()
      //   Python: input() = อ่านจาก Serial (stub)
      //   NOTE: sleep ไม่มี alias ที่นี่ — ใช้ sleep([ms]) ของ ANT-S2 ด้านบน (ms)
      //         เพื่อหลีกเลี่ยง conflict หน่วย ms vs วินาที
      async print(args)     { self.onLog(fmtLog(args)); },
      async wait([ms=0])    { await sim.sleep(Math.max(0, ms)); },
    };

    // ── เชื่อม SensorRegistry: เพิ่ม builtins จากเซ็นเซอร์ที่ลงทะเบียนไว้ ──
    //   เซ็นเซอร์ใหม่ที่ register ผ่าน SensorRegistry จะได้ builtins อัตโนมัติ
    //   ไม่ต้องแก้ไฟล์นี้
    if (typeof SensorRegistry !== 'undefined') {
      for (const typeName of SensorRegistry.list()) {
        const desc = SensorRegistry.get(typeName);
        if (!desc?.builtins) continue;
        // สร้าง mock instance เพื่อดึง builtin names (จริงๆ builtins เรียก sim.xxx ตรง)
        // ถ้า builtin ชื่อซ้ำกับที่มีอยู่แล้ว → ข้าม (ของเดิม priority สูงกว่า)
        try {
          const _deps = { world: sim?.world, raycaster: sim?.raycaster, sim };
          const mockInst = desc.create?.(_deps, {}) ?? {};
          // ส่ง deps เพื่อให้ builtins เข้าถึง sim._state / sim._simMs ได้
          const bi = desc.builtins(mockInst, _deps);
          for (const [name, fn] of Object.entries(bi)) {
            if (!builtins[name]) builtins[name] = fn;
          }
        } catch (e) {}  // ข้ามถ้า create ล้มเหลว (เช่น ต้องการ raycaster จริง)
      }
    }

    return builtins;
  }

  // ── Line array → ตำแหน่งเส้น (weighted, -100..100) ─────────
  //   ดำ (มีเส้น) = ค่า analog ต่ำ → 1023-v สูง → ถ่วงน้ำหนักตามตำแหน่งเซนเซอร์
  _linePos(pins) {
    let num = 0, den = 0;
    pins.forEach((p, i) => {
      const dark = 1023 - this.sim.analogRead(p);   // มีเส้น = สูง
      const w = Math.max(0, dark - 500);            // เฉพาะที่เข้มพอ
      num += w * (i - 3.5);                          // center ระหว่างเซนเซอร์ 4-5
      den += w;
    });
    return den < 1 ? 0 : (num / den) / 3.5 * 100;   // -100(ซ้าย)..+100(ขวา)
  }

  // ── RAZORS3 PID Move helper ────────────────────────────────
  // dir:         +1=เดินหน้า, -1=ถอยหลัง
  // targetAngle: มุมที่ต้อง lock (องศา) อิงจาก gyroZero ตอน Run
  // spd:         ความเร็ว 0-100
  // timeMs:      เวลารวม (ms)
  // kp/ki/kd:    PID gain
  async _razorMoveSimple(dir, targetAngle, spd, timeMs, kp, ki, kd,
                         rampUp = 0, rampDown = 0, startSpeed = 30) {
    const sim = this.sim;
    const startMs = sim._simMs;
    let integral = 0, prevErr = 0;
    // wrap error ให้อยู่ช่วง ±180 (มุมสั้นสุด) — gyro เป็นค่าสะสม และ targetAngle
    // อาจอยู่คนละฝั่งของ 0°/360° ถ้าลบตรงๆ จน |err|>180 หุ่นจะหมุนวนทางยาว (ผิดทาง)
    const norm = a => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };

    while ((sim._simMs - startMs) < timeMs) {
      const elapsed = sim._simMs - startMs;
      const remain  = timeMs - elapsed;

      // ── PID correction (wrap มุมสั้นสุด เหมือน LINE_MOVE / เลี้ยว) ──
      const err   = norm(sim.gyroRead() - targetAngle);
      integral    = Math.max(-50, Math.min(50, integral + err * 0.01));
      const deriv = (err - prevErr) / 0.01;
      const corr  = kp * err + ki * integral + kd * deriv;
      prevErr = err;

      // ── base speed + soft start/stop (พอร์ตจากเฟิร์มแวร์ MOVE) ──
      //   เร่ง : startSpeed → spd ภายใน rampUp ms แรก
      //   ชะลอ : spd → 10 ภายใน rampDown ms สุดท้าย
      //   rampUp=rampDown=0 → base=spd ตลอด (เหมือนเดิมเป๊ะ)
      let base = spd;
      if (rampUp > 0 && elapsed < rampUp) {
        base = startSpeed + (spd - startSpeed) * (elapsed / rampUp);
      }
      if (rampDown > 0 && remain < rampDown && remain > 0) {
        const rd = Math.max(0, Math.min(1, remain / rampDown));
        base = 10 + (spd - 10) * rd;
      }

      // M1=ซ้าย, M2=ขวา
      // err>0 = เบี้ยวขวา → corr>0 → ซ้ายช้า, ขวาเร็ว → แก้กลับซ้าย
      sim.setMotors(
        Math.max(-100, Math.min(100, dir * base - corr)),
        Math.max(-100, Math.min(100, dir * base + corr))
      );
      await sim.sleep(10);
    }
    sim.setMotors(0, 0);
  }

  // ── ตามเส้น + ไจโร (line PID + heading-hold ไจโร + เร่ง/ชะลอ) ──
  //   เดินตามเส้นด้วย PID เส้น (kpL/kdL) พร้อมยึดทิศด้วยไจโร (kpG/kdG):
  //     เส้นอยู่ → line นำ (error เส้นใหญ่) · เส้นหาย → linePos≈0 → ไจโรพาตรงตาม targetAngle
  //   dir +1=หน้า(เซนเซอร์หน้า) -1=หลัง(เซนเซอร์หลัง) · soft start/stop เหมือน MOVE
  async _lineGyroMove(dir, targetAngle, spd, timeMs, kpL, kdL, kpG, kdG,
                      rampUp = 0, rampDown = 0, startSpeed = 30) {
    const sim = this.sim;
    const startMs = sim._simMs;
    const norm = a => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };
    const pins = dir >= 0 ? [14,15,16,17,18,19,20,21] : [22,23,24,25,26,27,28,29];
    // init prev = ค่าอ่านแรก → derivative เฟรมแรก = 0 (กันกระชากตอนเริ่ม)
    let prevLine = this._linePos(pins);
    let prevGyro = norm(sim.gyroRead() - targetAngle);

    while ((sim._simMs - startMs) < timeMs) {
      const elapsed = sim._simMs - startMs;
      const remain  = timeMs - elapsed;

      // PID เส้น: ตำแหน่ง -100(ซ้าย)..+100(ขวา) · +err → เลี้ยวขวา (ซ้ายเร็ว)
      const lineErr   = this._linePos(pins);
      const lineDeriv = (lineErr - prevLine) / 0.01;  prevLine = lineErr;
      const lineCorr  = (kpL * lineErr + kdL * lineDeriv) / 100 * spd;

      // PID ไจโร: err = ทิศปัจจุบัน − ทิศเป้า · err>0 (เบี้ยวขวา) → เลี้ยวซ้าย
      const gyroErr   = norm(sim.gyroRead() - targetAngle);
      const gyroDeriv = (gyroErr - prevGyro) / 0.01;  prevGyro = gyroErr;
      const gyroCorr  = kpG * gyroErr + kdG * gyroDeriv;

      // base speed + soft start/stop (เหมือน MOVE)
      let base = spd;
      if (rampUp > 0 && elapsed < rampUp) base = startSpeed + (spd - startSpeed) * (elapsed / rampUp);
      if (rampDown > 0 && remain < rampDown && remain > 0) {
        const rd = Math.max(0, Math.min(1, remain / rampDown));
        base = 10 + (spd - 10) * rd;
      }

      // M1=ซ้าย, M2=ขวา · line (+ซ้าย) ต่างเครื่องหมายกับ gyro (−ซ้าย)
      sim.setMotors(
        Math.max(-100, Math.min(100, dir * base + lineCorr - gyroCorr)),
        Math.max(-100, Math.min(100, dir * base - lineCorr + gyroCorr))
      );
      await sim.sleep(10);
    }
    sim.setMotors(0, 0);
  }

  /**
   * หมุนในที่ (spin in place) ไปทิศเป้าหมาย — ไม่มี PID
   * พอร์ตจากบอร์ดจริง razor_s4: spinTo_F / spinTo_B
   *
   * ล้อสองข้างหมุนสวนกัน ±speed (pivot อยู่กับที่)
   * ความเร็วชะลอแบบ Proportional Remaining Angle:
   *   ratio = |err| / startErr → speed = minSpd + (maxSpd-minSpd)*ratio
   *   ยิ่งใกล้เป้า → ยิ่งช้า → ถึง stopAt แล้วหยุดทันที (ไม่มี loop แก้กลับ)
   * dir≥0: หน้าชี้เป้า | dir<0: หลังชี้เป้า (shift target +180°)
   * ถ้าเริ่มต้นอยู่ในกรอบ stopAt อยู่แล้ว → ไม่ขยับ
   */
  async _razorTurn(dir, targetAngle, maxSpd, minSpd, stopAt, timeoutMs) {
    const sim = this.sim;
    const norm = a => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };
    const target = (dir >= 0) ? targetAngle : targetAngle + 180;

    const startErr = Math.abs(norm(sim.gyroRead() - target));
    if (startErr < stopAt) { sim.setMotors(0, 0); return; }

    const startMs = sim._simMs;

    while ((sim._simMs - startMs) < timeoutMs) {
      const err = norm(sim.gyroRead() - target);
      if (Math.abs(err) < stopAt) break;

      // ความเร็วแปรผันตามสัดส่วนมุมที่เหลือ (อิง startErr เหมือนเฟิร์มแวร์)
      const ratio = Math.min(Math.abs(err) / Math.max(startErr, 1), 1);
      let spd = Math.round(minSpd + (maxSpd - minSpd) * ratio);
      spd = Math.max(minSpd, Math.min(maxSpd, spd));

      if (err > 0) {
        // gyro สูงเกิน → หมุนซ้าย (counterclockwise): M1 ถอย M2 หน้า
        sim.setMotors(-spd, spd);
      } else {
        // gyro ต่ำเกิน → หมุนขวา (clockwise): M1 หน้า M2 ถอย
        sim.setMotors(spd, -spd);
      }
      await sim.sleep(10);
    }
    sim.setMotors(0, 0);
  }

  /**
   * ดิฟ — Differential pivot ล็อคทิศ (ไม่มี PID)
   * พอร์ตจากบอร์ดจริง razor_s4: TurnF_S (ดิฟหน้า) / TurnB_S (ดิฟหลัง)
   *
   * ความเร็วชะลอแบบ Proportional Remaining Angle:
   *   ratio = |err| / startErr  → speed = minSpd + (maxSpd-minSpd)*ratio
   *   ยิ่งใกล้เป้า → ยิ่งช้า → ถึง stopAt แล้วหยุดทันที (ไม่มี loop แก้กลับ)
   * ล้อนำดัน = speed, ล้อใน "แตะ" ±10 เพื่อ pivot:
   *   dir≥0 (หน้า): ล้อนำเดินหน้า  ล้อในถอยเบา -10
   *   dir<0 (หลัง): ล้อนำถอย      ล้อในเดินหน้าเบา +10
   * ถ้าเริ่มต้นอยู่ในกรอบ stopAt อยู่แล้ว → ไม่ขยับ
   */
  async _razorDiff(dir, targetAngle, maxSpd, minSpd, stopAt, timeoutMs) {
    const sim = this.sim;
    const norm = a => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };

    // มุมที่ต้องหมุนทั้งหมดตอนเริ่ม (ใช้เป็นตัวหารของ ratio)
    const startErr = Math.abs(norm(sim.gyroRead() - targetAngle));
    if (startErr < stopAt) { sim.setMotors(0, 0); return; }

    const startMs = sim._simMs;
    const fwd = (dir >= 0);   // true = ดิฟหน้า(F) | false = ดิฟหลัง(B)

    while ((sim._simMs - startMs) < timeoutMs) {
      const err       = norm(sim.gyroRead() - targetAngle);
      const remaining = Math.abs(err);
      if (remaining < stopAt) break;

      // ความเร็วแปรผันตามสัดส่วนมุมที่เหลือ (อิง startErr เหมือนเฟิร์มแวร์)
      const ratio = Math.min(remaining / Math.max(startErr, 1), 1);
      let speed = Math.round(minSpd + (maxSpd - minSpd) * ratio);
      speed = Math.max(minSpd, Math.min(maxSpd, speed));

      // err<0 → gyro ต่ำกว่าเป้า → ต้องเพิ่มมุม (หมุนแบบ setMotors(+L,−R))
      const needInc = (err < 0);

      let mL, mR;
      if (fwd) {                              // ดิฟหน้า: ล้อนำเดินหน้า, ล้อในแตะถอย -10
        if (needInc) { mL = speed; mR = -10;   }
        else         { mL = -10;   mR = speed; }
      } else {                                // ดิฟหลัง: ล้อนำถอย, ล้อในแตะหน้า +10
        if (needInc) { mL = 10;     mR = -speed; }
        else         { mL = -speed; mR = 10;     }
      }

      sim.setMotors(
        Math.max(-100, Math.min(100, mL)),
        Math.max(-100, Math.min(100, mR))
      );
      await sim.sleep(10);
    }
    sim.setMotors(0, 0);
  }
}
