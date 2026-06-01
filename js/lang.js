/* ============================================================
 *  lang.js — C++ / Arduino preprocessor + tokenizer + parser
 * ============================================================ */

// ─── Preprocessor ────────────────────────────────────────────
function preprocess(src) {
  const defines = new Map();
  const lines   = src.split('\n');
  const out     = [];

  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('#include')) { out.push(''); continue; }
    if (t.startsWith('#pragma') || t.startsWith('#ifndef') ||
        t.startsWith('#ifdef')  || t.startsWith('#endif')  ||
        t.startsWith('#else'))  { out.push(''); continue; }

    const dm = t.match(/^#define\s+(\w+)(?:\s+(.*))?$/);
    if (dm) {
      let val = (dm[2] ?? '').trim();
      const ci = val.indexOf('//');
      if (ci !== -1) val = val.substring(0, ci).trim();
      defines.set(dm[1], val);
      out.push(''); continue;
    }

    out.push(line);
  }

  let result = out.join('\n');

  // Apply defines — longest name first to avoid partial replacement
  const sorted = [...defines.entries()].sort((a, b) => b[0].length - a[0].length);

  // แทนที่เฉพาะส่วนที่อยู่ "นอก" string/char literal
  // (ป้องกัน #define LEFT 2 ทำให้ "turn LEFT" → "turn 2")
  const applyDefines = (code) => {
    let r = code;
    for (const [name, val] of sorted) {
      r = r.replace(new RegExp(`\\b${name}\\b`, 'g'), val || '0');
    }
    return r;
  };

  // แยกโค้ดออกเป็นชิ้นๆ: ชิ้นที่เป็น literal (""/'') กับชิ้นที่เป็นโค้ดธรรมดา
  // รองรับ escape (\" \') ภายใน literal
  const LITERAL = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
  let result2 = '';
  let lastIdx = 0;
  let m;
  while ((m = LITERAL.exec(result)) !== null) {
    result2 += applyDefines(result.slice(lastIdx, m.index)); // ช่วงโค้ด → แทน define
    result2 += m[0];                                          // ช่วง literal → คงเดิม
    lastIdx = m.index + m[0].length;
  }
  result2 += applyDefines(result.slice(lastIdx));
  return result2;
}

// ─── Token types ─────────────────────────────────────────────
const TT = {
  NUM:'NUM', STR:'STR', IDENT:'IDENT', EOF:'EOF',
  LPAREN:'(', RPAREN:')', LBRACE:'{', RBRACE:'}', LBRACKET:'[', RBRACKET:']',
  SEMI:';', COMMA:',', DOT:'.', COLON:':',
  EQ:'==', NEQ:'!=', LE:'<=', GE:'>=', LT:'<', GT:'>',
  AND:'&&', OR:'||', NOT:'!',
  INC:'++', DEC:'--',
  PLUS_A:'+=', MINUS_A:'-=', STAR_A:'*=', SLASH_A:'/=', MOD_A:'%=',
  ASSIGN:'=', PLUS:'+', MINUS:'-', STAR:'*', SLASH:'/', MOD:'%',
  AMP:'&', PIPE:'|', CARET:'^', TILDE:'~',
  Q:'?',
};

const KEYWORDS = new Set([
  'int','float','void','bool','boolean','char','double','long','byte',
  'uint8_t','uint16_t','uint32_t','int8_t','int16_t','int32_t','size_t',
  'unsigned','String',
  'if','else','while','for','do',
  'return','break','continue',
  'true','false',
  'const','static','volatile',
  'struct','class','new','delete',
  'switch','case','default',
]);

const TYPE_KW = new Set([
  'int','float','void','bool','boolean','char','double','long','byte',
  'uint8_t','uint16_t','uint32_t','int8_t','int16_t','int32_t','size_t',
  'unsigned','String',
]);

class Token {
  constructor(type, value, line) { this.type = type; this.value = value; this.line = line; }
}

// ─── Tokenizer ────────────────────────────────────────────────
class Tokenizer {
  constructor(src) { this.src = src; this.pos = 0; this.line = 1; }

  err(msg) { throw new Error(`บรรทัด ${this.line}: ${msg}`); }
  peek(n = 0) { return this.src[this.pos + n]; }
  adv() { const c = this.src[this.pos++]; if (c === '\n') this.line++; return c; }

  skip() {
    while (this.pos < this.src.length) {
      const c = this.peek();
      if (' \t\r\n'.includes(c)) { this.adv(); continue; }
      if (c === '/' && this.peek(1) === '/') { while (this.pos < this.src.length && this.peek() !== '\n') this.adv(); continue; }
      if (c === '/' && this.peek(1) === '*') {
        this.adv(); this.adv();
        while (this.pos < this.src.length) { if (this.peek() === '*' && this.peek(1) === '/') { this.adv(); this.adv(); break; } this.adv(); }
        continue;
      }
      break;
    }
  }

  readNum() {
    let s = '';
    while (this.pos < this.src.length && /[\d.xX]/.test(this.peek())) s += this.adv();
    // hex suffix or float suffix
    if (/[uUlLfF]/.test(this.peek())) this.adv();
    const val = s.startsWith('0x') || s.startsWith('0X') ? parseInt(s, 16) : parseFloat(s);
    return new Token(TT.NUM, isNaN(val) ? 0 : val, this.line);
  }

  readStr() {
    this.adv();
    let s = '';
    while (this.pos < this.src.length && this.peek() !== '"') {
      const c = this.adv();
      if (c === '\\') { const e = this.adv(); s += e==='n'?'\n':e==='t'?'\t':e==='r'?'\r':e; }
      else s += c;
    }
    if (this.peek() === '"') this.adv();
    return new Token(TT.STR, s, this.line);
  }

  readChar() {
    this.adv(); // opening '
    let val = 0;
    if (this.peek() === '\\') { this.adv(); const e = this.adv(); val = e==='n'?10:e==='t'?9:e==='r'?13:e.charCodeAt(0); }
    else { val = this.adv().charCodeAt(0); }
    if (this.peek() === "'") this.adv();
    return new Token(TT.NUM, val, this.line);
  }

  readIdent() {
    let s = '';
    while (this.pos < this.src.length && /[\w]/.test(this.peek())) s += this.adv();
    const type = KEYWORDS.has(s) ? s : TT.IDENT;
    return new Token(type, s, this.line);
  }

  tokenize() {
    const tokens = [];
    while (true) {
      this.skip();
      if (this.pos >= this.src.length) break;
      const c = this.peek(), ln = this.line;

      if (c === '"') { tokens.push(this.readStr()); continue; }
      if (c === "'") { tokens.push(this.readChar()); continue; }
      if (/\d/.test(c)) { tokens.push(this.readNum()); continue; }
      if (/[a-zA-Z_]/.test(c)) { tokens.push(this.readIdent()); continue; }

      // two-char
      const two = c + this.peek(1);
      const M2 = { '==':TT.EQ,'!=':TT.NEQ,'<=':TT.LE,'>=':TT.GE,'&&':TT.AND,'||':TT.OR,
                   '++':TT.INC,'--':TT.DEC,'+=':TT.PLUS_A,'-=':TT.MINUS_A,'*=':TT.STAR_A,
                   '/=':TT.SLASH_A,'%=':TT.MOD_A };
      if (M2[two]) { this.adv(); this.adv(); tokens.push(new Token(M2[two], two, ln)); continue; }

      const M1 = { '<':TT.LT,'>':TT.GT,'!':TT.NOT,'=':TT.ASSIGN,
                   '+':TT.PLUS,'-':TT.MINUS,'*':TT.STAR,'/':TT.SLASH,'%':TT.MOD,
                   '(':TT.LPAREN,')':TT.RPAREN,'{':TT.LBRACE,'}':TT.RBRACE,
                   '[':TT.LBRACKET,']':TT.RBRACKET,';':TT.SEMI,',':TT.COMMA,
                   '.':TT.DOT,'&':TT.AMP,'|':TT.PIPE,'^':TT.CARET,'~':TT.TILDE,'?':TT.Q,
                   ':':TT.COLON };
      if (M1[c]) { this.adv(); tokens.push(new Token(M1[c], c, ln)); continue; }
      this.adv();
    }
    tokens.push(new Token(TT.EOF, null, this.line));
    return tokens;
  }
}

// ─── Parser ───────────────────────────────────────────────────
class Parser {
  constructor(tokens) { this.tokens = tokens; this.pos = 0; }

  err(msg) { const t = this.cur(); throw new Error(`บรรทัด ${t.line}: ${msg} (พบ "${t.value}")`); }
  cur() { return this.tokens[this.pos]; }
  look(n=1) { return this.tokens[this.pos+n]; }
  adv() { return this.tokens[this.pos++]; }
  at(...types) { return types.includes(this.cur().type); }
  isType() { return TYPE_KW.has(this.cur().type) || this.cur().type === 'const' || this.cur().type === 'static'; }

  eat(type) {
    if (this.cur().type !== type) this.err(`คาดหวัง '${type}'`);
    return this.adv();
  }
  maybe(type) { if (this.cur().type === type) return this.adv(); return null; }

  parseProgram() {
    const body = [];
    while (!this.at(TT.EOF)) {
      try { body.push(this.parseTopDecl()); }
      catch (e) { throw e; }
    }
    return { type: 'Program', body };
  }

  // Consume optional type qualifiers and return the base type
  parseTypeQualifiers() {
    let tp = '';
    while (this.at('const','static','volatile')) { this.adv(); }
    if (this.at('unsigned')) { this.adv(); tp += 'unsigned '; }
    if (TYPE_KW.has(this.cur().type)) tp += this.adv().value;
    return tp.trim() || 'int';
  }

  parseTopDecl() {
    if (this.isType()) {
      const tp = this.parseTypeQualifiers();
      // pointer/reference — ignore
      while (this.at(TT.STAR) || this.at(TT.AMP)) this.adv();
      const name = this.eat(TT.IDENT).value;
      if (this.cur().type === TT.LPAREN) return this.parseFuncDecl(tp, name);
      // global var
      let size = null;
      if (this.maybe(TT.LBRACKET)) { size = this.at(TT.RBRACKET)?null:this.parseExpr(); this.eat(TT.RBRACKET); }
      const init = this.maybe(TT.ASSIGN) ? this.parseExpr() : null;
      this.eat(TT.SEMI);
      return size !== undefined && size !== null || this.tokens[this.pos-2]?.type === TT.RBRACKET
        ? { type:'ArrayDecl', varType:tp, name, size, init }
        : { type:'VarDecl', varType:tp, name, init };
    }
    return this.parseStmt();
  }

  parseFuncDecl(retType, name) {
    this.eat(TT.LPAREN);
    const params = [];
    while (!this.at(TT.RPAREN) && !this.at(TT.EOF)) {
      if (params.length) this.eat(TT.COMMA);
      const pType = this.parseTypeQualifiers();
      while (this.at(TT.STAR)||this.at(TT.AMP)) this.adv();
      const pName = this.eat(TT.IDENT).value;
      let pSize = null;
      if (this.maybe(TT.LBRACKET)) { pSize = true; this.maybe(TT.RBRACKET); }
      params.push({ type: pType, name: pName, isArray: !!pSize });
    }
    this.eat(TT.RPAREN);
    if (this.at(TT.SEMI)) { this.adv(); return { type:'FuncDecl', retType, name, params, body:null }; }
    return { type:'FuncDecl', retType, name, params, body:this.parseBlock() };
  }

  parseBlock() {
    this.eat(TT.LBRACE);
    const body = [];
    while (!this.at(TT.RBRACE) && !this.at(TT.EOF)) body.push(this.parseStmt());
    this.eat(TT.RBRACE);
    return { type:'Block', body };
  }

  parseStmt() {
    const t = this.cur();
    if (t.type === TT.LBRACE) return this.parseBlock();
    if (t.type === TT.SEMI) { this.adv(); return { type:'Block', body:[] }; }

    if (t.type === 'if') {
      this.adv();
      this.eat(TT.LPAREN); const cond = this.parseExpr(); this.eat(TT.RPAREN);
      const then = this.parseStmt();
      const els = this.maybe('else') ? this.parseStmt() : null;
      return { type:'If', cond, then, els };
    }
    if (t.type === 'switch') {
      this.adv();
      this.eat(TT.LPAREN); const val = this.parseExpr(); this.eat(TT.RPAREN);
      this.eat(TT.LBRACE);
      const cases = [];
      while (!this.at(TT.RBRACE) && !this.at(TT.EOF)) {
        if (this.at('case')) {
          this.adv(); const v = this.parseExpr(); this.eat(TT.COLON);
          const body = [];
          while (!this.at('case') && !this.at('default') && !this.at(TT.RBRACE) && !this.at(TT.EOF))
            body.push(this.parseStmt());
          cases.push({ value: v, body });
        } else if (this.at('default')) {
          this.adv(); this.eat(TT.COLON);
          const body = [];
          while (!this.at('case') && !this.at(TT.RBRACE) && !this.at(TT.EOF)) body.push(this.parseStmt());
          cases.push({ value: null, body });
        } else break;
      }
      this.eat(TT.RBRACE);
      return { type:'Switch', val, cases };
    }
    if (t.type === 'while') {
      this.adv();
      this.eat(TT.LPAREN); const cond = this.parseExpr(); this.eat(TT.RPAREN);
      return { type:'While', cond, body:this.parseStmt() };
    }
    if (t.type === 'do') {
      this.adv(); const body = this.parseStmt();
      this.eat('while'); this.eat(TT.LPAREN);
      const cond = this.parseExpr(); this.eat(TT.RPAREN); this.eat(TT.SEMI);
      return { type:'DoWhile', cond, body };
    }
    if (t.type === 'for') {
      this.adv(); this.eat(TT.LPAREN);
      let init = null;
      if (!this.at(TT.SEMI)) {
        if (this.isType()) {
          const vt = this.parseTypeQualifiers(), vn = this.eat(TT.IDENT).value;
          const vi = this.maybe(TT.ASSIGN) ? this.parseExpr() : null;
          init = { type:'VarDecl', varType:vt, name:vn, init:vi };
        } else { init = { type:'ExprStmt', expr:this.parseExpr() }; }
      }
      this.eat(TT.SEMI);
      const cond = this.at(TT.SEMI) ? null : this.parseExpr();
      this.eat(TT.SEMI);
      const upd = this.at(TT.RPAREN) ? null : this.parseExpr();
      this.eat(TT.RPAREN);
      return { type:'For', init, cond, upd, body:this.parseStmt() };
    }
    if (t.type === 'return') { this.adv(); const val = this.at(TT.SEMI)?null:this.parseExpr(); this.eat(TT.SEMI); return { type:'Return', val }; }
    if (t.type === 'break')  { this.adv(); this.eat(TT.SEMI); return { type:'Break' }; }
    if (t.type === 'continue'){ this.adv(); this.eat(TT.SEMI); return { type:'Continue' }; }

    if (this.isType()) {
      const tp = this.parseTypeQualifiers();
      while (this.at(TT.STAR)||this.at(TT.AMP)) this.adv();
      const name = this.eat(TT.IDENT).value;
      if (this.cur().type === TT.LPAREN) return this.parseFuncDecl(tp, name);
      if (this.maybe(TT.LBRACKET)) {
        const size = this.at(TT.RBRACKET)?null:this.parseExpr(); this.eat(TT.RBRACKET);
        let init = null;
        if (this.maybe(TT.ASSIGN)) {
          this.eat(TT.LBRACE);
          const elems = [];
          while (!this.at(TT.RBRACE)){ if (elems.length) this.eat(TT.COMMA); elems.push(this.parseExpr()); }
          this.eat(TT.RBRACE); init = { type:'ArrayLit', elems };
        }
        this.eat(TT.SEMI);
        return { type:'ArrayDecl', varType:tp, name, size, init };
      }
      const init = this.maybe(TT.ASSIGN) ? this.parseExpr() : null;
      this.eat(TT.SEMI);
      return { type:'VarDecl', varType:tp, name, init };
    }

    const expr = this.parseExpr(); this.eat(TT.SEMI);
    return { type:'ExprStmt', expr };
  }

  // ── Expressions ───────────────────────────────────────────
  parseExpr() { return this.parseTernary(); }

  parseTernary() {
    let e = this.parseAssign();
    if (this.at(TT.Q)) {
      this.adv();
      const then = this.parseExpr(); this.eat(TT.COLON);
      const els = this.parseExpr();
      e = { type:'Ternary', cond:e, then, els };
    }
    return e;
  }

  parseAssign() {
    const left = this.parseOr();
    const OPS = { [TT.ASSIGN]:'=',[TT.PLUS_A]:'+=',[TT.MINUS_A]:'-=',[TT.STAR_A]:'*=',[TT.SLASH_A]:'/=',[TT.MOD_A]:'%=' };
    if (OPS[this.cur().type]) {
      const op = OPS[this.adv().type];
      return { type:'Assign', op, target:left, value:this.parseAssign() };
    }
    return left;
  }

  parseOr()  { let l=this.parseAnd(); while(this.at(TT.OR)) { this.adv(); l={type:'BinOp',op:'||',left:l,right:this.parseAnd()}; } return l; }
  parseAnd() { let l=this.parseEq();  while(this.at(TT.AND)){ this.adv(); l={type:'BinOp',op:'&&',left:l,right:this.parseEq()};  } return l; }
  parseEq()  { let l=this.parseRel(); while(this.at(TT.EQ,TT.NEQ)){const op=this.adv().value; l={type:'BinOp',op,left:l,right:this.parseRel()};} return l; }
  parseRel() { let l=this.parseAdd(); while(this.at(TT.LT,TT.GT,TT.LE,TT.GE)){const op=this.adv().value; l={type:'BinOp',op,left:l,right:this.parseAdd()};} return l; }
  parseAdd() { let l=this.parseMul(); while(this.at(TT.PLUS,TT.MINUS)){const op=this.adv().value; l={type:'BinOp',op,left:l,right:this.parseMul()};} return l; }
  parseMul() { let l=this.parseUnary(); while(this.at(TT.STAR,TT.SLASH,TT.MOD)){const op=this.adv().value; l={type:'BinOp',op,left:l,right:this.parseUnary()};} return l; }

  parseUnary() {
    if (this.at(TT.NOT))   { this.adv(); return { type:'Unary', op:'!',    expr:this.parseUnary() }; }
    if (this.at(TT.PLUS))  { this.adv(); return this.parseUnary(); }  // unary + is a no-op
    if (this.at(TT.MINUS)) { this.adv(); return { type:'Unary', op:'neg',  expr:this.parseUnary() }; }
    if (this.at(TT.TILDE)) { this.adv(); return { type:'Unary', op:'~',    expr:this.parseUnary() }; }
    if (this.at(TT.INC))   { this.adv(); return { type:'Unary', op:'++pre',expr:this.parsePostfix() }; }
    if (this.at(TT.DEC))   { this.adv(); return { type:'Unary', op:'--pre',expr:this.parsePostfix() }; }
    // cast: (int)expr
    if (this.at(TT.LPAREN) && TYPE_KW.has(this.look().type)) {
      this.adv(); this.adv(); this.eat(TT.RPAREN);
      return { type:'Unary', op:'cast', expr:this.parseUnary() };
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let e = this.parsePrimary();
    while (true) {
      if (this.at(TT.INC)) { this.adv(); e = { type:'Unary', op:'++post', expr:e }; }
      else if (this.at(TT.DEC)) { this.adv(); e = { type:'Unary', op:'--post', expr:e }; }
      else if (this.at(TT.LBRACKET)) {
        this.adv(); const idx = this.parseExpr(); this.eat(TT.RBRACKET);
        e = { type:'Index', array:e, index:idx };
      }
      else if (this.at(TT.DOT)) {
        this.adv();
        const prop = this.eat(TT.IDENT).value;
        if (this.cur().type === TT.LPAREN) {
          this.adv();
          const args = [];
          while (!this.at(TT.RPAREN)&&!this.at(TT.EOF)) { if (args.length) this.eat(TT.COMMA); args.push(this.parseExpr()); }
          this.eat(TT.RPAREN);
          e = { type:'MethodCall', obj:e, method:prop, args };
        } else {
          e = { type:'Member', obj:e, prop };
        }
      }
      else break;
    }
    return e;
  }

  parsePrimary() {
    const t = this.cur();
    if (t.type === TT.NUM) { this.adv(); return { type:'Num', value:t.value }; }
    if (t.type === TT.STR) { this.adv(); return { type:'Str', value:t.value }; }
    if (t.type === 'true')  { this.adv(); return { type:'Num', value:1 }; }
    if (t.type === 'false') { this.adv(); return { type:'Num', value:0 }; }

    if (t.type === TT.IDENT) {
      this.adv();
      if (this.cur().type === TT.LPAREN) {
        this.adv();
        const args = [];
        while (!this.at(TT.RPAREN)&&!this.at(TT.EOF)) { if (args.length) this.eat(TT.COMMA); args.push(this.parseExpr()); }
        this.eat(TT.RPAREN);
        return { type:'Call', name:t.value, args };
      }
      return { type:'Ident', name:t.value };
    }
    if (t.type === TT.LPAREN) { this.adv(); const e=this.parseExpr(); this.eat(TT.RPAREN); return e; }
    this.err(`ไม่สามารถอ่าน expression ได้`);
  }
}

// ─── Public ───────────────────────────────────────────────────
function parse(src) {
  const processed = preprocess(src);
  const tokens    = new Tokenizer(processed).tokenize();
  return new Parser(tokens).parseProgram();
}
