/* ============================================================
 *  EditorTabs.js — ระบบแท็บไฟล์ .ino (เหมือน Arduino IDE)
 *
 *  - สลับไฟล์ได้ (main.ino, sensors.ino, motors.ino, ...)
 *  - เพิ่ม/ลบไฟล์ได้
 *  - ตอน compile รวมทุกไฟล์เป็นโค้ดเดียว (เหมือน Arduino IDE)
 *  - บันทึกไว้ใน localStorage
 * ============================================================ */

const EditorTabs = (() => {
  const LS_KEY = 'razorbot_tabs';
  let _editor = null;  // CodeMirror instance
  let _files = {};     // { filename: code }
  let _active = 'main.ino';

  /** เรียกหลัง CodeMirror พร้อม */
  function init(cmEditor) {
    _editor = cmEditor;
    _load();

    // ถ้าครั้งแรก (ยังไม่มี localStorage) → เก็บโค้ดปัจจุบันใน editor เป็น main.ino
    if (!_files['main.ino'] || _files['main.ino'].trim() === '') {
      _files['main.ino'] = _editor.getValue();
    }

    // ตั้ง editor ให้ตรงกับไฟล์ active
    _editor.setValue(_files[_active] || '');
    _editor.clearHistory();
    _render();

    // เซฟเมื่อโค้ดเปลี่ยน
    _editor.on('change', () => {
      _files[_active] = _editor.getValue();
      _save();
    });
  }

  /** สลับไปแท็บ */
  function switchTo(name) {
    if (!_files.hasOwnProperty(name)) return;
    // เซฟไฟล์ปัจจุบันก่อนสลับ
    _files[_active] = _editor.getValue();
    _active = name;
    _editor.setValue(_files[name] || '');
    _editor.clearHistory();
    _render();
    _save();
  }

  /** เพิ่มไฟล์ใหม่ — ใช้ custom modal แทน prompt() เพราะ Electron บล็อก prompt */
  function addFile() {
    const VALID_EXT = ['.ino', '.cpp', '.h', '.hpp'];
    const base = 'file';
    let n = 1;
    while (_files.hasOwnProperty(`${base}${n}.ino`)) n++;

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9999;display:flex;align-items:center;justify-content:center';

    const box = document.createElement('div');
    box.style.cssText = 'background:#1e1e2e;border:1px solid #585b70;border-radius:8px;padding:20px;min-width:320px;box-shadow:0 8px 32px rgba(0,0,0,0.5)';

    const label = document.createElement('div');
    label.textContent = 'ชื่อไฟล์ (.ino / .cpp / .h / .hpp)';
    label.style.cssText = 'color:#cdd6f4;margin-bottom:10px;font-size:13px;font-family:sans-serif';

    const input = document.createElement('input');
    input.type = 'text';
    input.value = `${base}${n}.ino`;
    input.style.cssText = 'width:100%;box-sizing:border-box;background:#313244;border:1px solid #585b70;border-radius:4px;color:#cdd6f4;padding:7px 10px;font-size:14px;font-family:monospace;outline:none';

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:8px;margin-top:14px;justify-content:flex-end';

    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'ยกเลิก';
    cancelBtn.style.cssText = 'background:#313244;border:1px solid #585b70;border-radius:4px;color:#cdd6f4;padding:6px 16px;cursor:pointer;font-size:13px';

    const okBtn = document.createElement('button');
    okBtn.textContent = 'ตกลง';
    okBtn.style.cssText = 'background:#89b4fa;border:none;border-radius:4px;color:#1e1e2e;padding:6px 16px;cursor:pointer;font-weight:bold;font-size:13px';

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(okBtn);
    box.appendChild(label);
    box.appendChild(input);
    box.appendChild(btnRow);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    input.focus();
    input.select();

    function doAdd() {
      const name = input.value.trim();
      document.body.removeChild(overlay);
      if (!name) return;
      const hasExt = VALID_EXT.some(ext => name.endsWith(ext));
      const fname = hasExt ? name : name + '.ino';
      if (_files.hasOwnProperty(fname)) { alert('ชื่อซ้ำ'); return; }
      _files[fname] = `// ${fname}\n`;
      switchTo(fname);
    }
    function doCancel() { document.body.removeChild(overlay); }

    okBtn.onclick = doAdd;
    cancelBtn.onclick = doCancel;
    overlay.onclick = (e) => { if (e.target === overlay) doCancel(); };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doAdd();
      if (e.key === 'Escape') doCancel();
    });
  }

  /** ลบไฟล์ (main.ino ลบไม่ได้) */
  function closeFile(name) {
    if (name === 'main.ino') return;
    if (!confirm(`ลบ ${name}?`)) return;
    delete _files[name];
    if (_active === name) switchTo('main.ino');
    _render();
    _save();
  }

  /** รวมทุกไฟล์เป็นโค้ดเดียว (สำหรับ compile) — main.ino อยู่ท้ายสุด */
  function getAllCode() {
    // เซฟไฟล์ปัจจุบันก่อน
    _files[_active] = _editor.getValue();
    const parts = [];
    for (const [name, code] of Object.entries(_files)) {
      if (name === 'main.ino') continue;
      parts.push(`// ── ${name} ──\n${code}`);
    }
    parts.push(`// ── main.ino ──\n${_files['main.ino'] || ''}`);
    return parts.join('\n\n');
  }

  /** คืนโค้ดเฉพาะไฟล์ active (สำหรับ save เดี่ยว) */
  function getActiveCode() {
    return _editor.getValue();
  }

  /** คืนชื่อไฟล์ active */
  function getActiveFile() { return _active; }

  /** คืนรายชื่อไฟล์ทั้งหมด */
  function listFiles() { return Object.keys(_files); }

  // ── Internal ──

  function _render() {
    const container = document.getElementById('editor-tabs');
    if (!container) return;
    container.innerHTML = '';

    for (const name of Object.keys(_files)) {
      const btn = document.createElement('button');
      btn.className = 'editor-tab' + (name === _active ? ' active' : '');
      btn.textContent = name;
      btn.onclick = () => switchTo(name);

      // ปุ่มลบ (ไม่แสดงสำหรับ main.ino)
      if (name !== 'main.ino') {
        const x = document.createElement('span');
        x.textContent = ' ✕';
        x.style.cssText = 'opacity:0.5;margin-left:4px;font-size:10px;cursor:pointer';
        x.onclick = (e) => { e.stopPropagation(); closeFile(name); };
        btn.appendChild(x);
      }
      container.appendChild(btn);
    }

    // ปุ่ม +
    const addBtn = document.createElement('button');
    addBtn.className = 'editor-tab-add';
    addBtn.textContent = '+';
    addBtn.title = 'เพิ่มไฟล์';
    addBtn.onclick = addFile;
    container.appendChild(addBtn);
  }

  function _save() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ files: _files, active: _active }));
    } catch (e) {}
  }

  function _load() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY));
      if (saved?.files) {
        _files = saved.files;
        _active = saved.active || 'main.ino';
        // ต้องมี main.ino เสมอ
        if (!_files['main.ino']) _files['main.ino'] = '';
        return;
      }
    } catch (e) {}
    // default: main.ino เปล่า
    _files = { 'main.ino': _editor?.getValue() || '' };
    _active = 'main.ino';
  }

  /** เขียนเนื้อหาลงไฟล์ active (ใช้ตอน open file) */
  function setActiveContent(text) {
    _files[_active] = text;
    if (_editor) _editor.setValue(text);
    _save();
  }

  return { init, switchTo, addFile, closeFile, getAllCode, getActiveCode, getActiveFile, listFiles, setActiveContent };
})();
