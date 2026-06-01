/* ============================================================
 *  AST Specification — ข้อตกลงระหว่าง Parser กับ Executor
 *
 *  Parser ของภาษาใดก็ตาม (C++, Python, JS, Blockly)
 *  ต้องคืน AST ตาม format นี้ เพื่อให้ exec.js รันได้
 *
 *  เพิ่มภาษาใหม่ = เขียน parser ใหม่ที่คืน AST ตาม spec นี้
 *  ไม่ต้องแก้ exec.js, sim.js, หรือ builtins เลย
 * ============================================================
 *
 *  Top-level:
 *    { type: 'Program', body: [ ...nodes ] }
 *
 *  ── Declarations ──────────────────────────────────────────
 *
 *  FuncDecl:
 *    { type: 'FuncDecl', name: string, retType: string|null,
 *      params: [{ type: string, name: string, isArray: bool }],
 *      body: Block|null }
 *
 *  VarDecl:
 *    { type: 'VarDecl', varType: string|null, name: string, init: Expr|null }
 *
 *  ArrayDecl:
 *    { type: 'ArrayDecl', varType: string|null, name: string,
 *      size: number|null, init: Expr[]|null }
 *
 *  ── Statements ────────────────────────────────────────────
 *
 *  Block:       { type: 'Block', body: [ ...statements ] }
 *  ExprStmt:    { type: 'ExprStmt', expr: Expr }
 *  If:          { type: 'If', cond: Expr, then: Stmt, els: Stmt|null }
 *  While:       { type: 'While', cond: Expr, body: Stmt }
 *  DoWhile:     { type: 'DoWhile', cond: Expr, body: Stmt }
 *  For:         { type: 'For', init: Stmt|null, cond: Expr|null, upd: Expr|null, body: Stmt }
 *  Switch:      { type: 'Switch', val: Expr, cases: [{ vals: Expr[], body: Stmt[] }] }
 *  Return:      { type: 'Return', val: Expr|null }
 *  Break:       { type: 'Break' }
 *  Continue:    { type: 'Continue' }
 *
 *  ── Expressions ───────────────────────────────────────────
 *
 *  Num:         { type: 'Num', value: number }
 *  Str:         { type: 'Str', value: string }
 *  Ident:       { type: 'Ident', name: string }
 *  BinOp:       { type: 'BinOp', op: string, left: Expr, right: Expr }
 *  Unary:       { type: 'Unary', op: string, arg: Expr, prefix: bool }
 *  Ternary:     { type: 'Ternary', cond: Expr, yes: Expr, no: Expr }
 *  Assign:      { type: 'Assign', target: Expr, op: string, value: Expr }
 *  Call:        { type: 'Call', name: string, args: Expr[] }
 *  MethodCall:  { type: 'MethodCall', obj: string, method: string, args: Expr[] }
 *  Member:      { type: 'Member', obj: Expr, prop: string }
 *  Index:       { type: 'Index', obj: Expr, index: Expr }
 *
 *  ── Execution models ──────────────────────────────────────
 *
 *  exec.js ตรวจ AST แล้วเลือก run model อัตโนมัติ:
 *
 *  1. Arduino: มี FuncDecl 'setup' → เรียก setup() แล้ว loop() วน
 *  2. C-style: มี FuncDecl 'main' → เรียก main() ครั้งเดียว
 *  3. Script:  ไม่มี setup/loop/main → รัน body จากบนลงล่าง
 *
 *  ── Builtins ──────────────────────────────────────────────
 *
 *  Robot builtins (fd, bk, analogRead, ...) ลงทะเบียนใน exec.js
 *  Parser ไม่ต้องรู้จัก builtins — แค่ parse เป็น Call node
 *  exec.js จะ match ชื่อกับ builtin table เอง
 *
 *  Language aliases ที่รองรับแล้ว:
 *    print()  → Serial.println()     (Python)
 *    sleep(s) → delay(s*1000)         (Python, หน่วยวินาที)
 *    wait(ms) → delay(ms)             (JS-style)
 *
 * ============================================================ */
