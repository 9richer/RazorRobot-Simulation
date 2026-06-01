/* ============================================================
 *  i18n.js — Lightweight internationalization
 *  อ่านภาษาจาก LOCALES object (locales.js) → ใช้ file:// ได้ ไม่ต้อง server
 *  รองรับ template: t('key', { name: 'foo' }) → แทน {name} → 'foo'
 * ============================================================ */

const I18n = (() => {
  let _lang = 'th';
  let _data = {};
  const _listeners = [];

  /** โหลดภาษาจาก LOCALES object (sync ไม่ต้อง fetch) */
  function load(lang) {
    if (typeof LOCALES === 'undefined') {
      console.warn('[i18n] LOCALES not loaded — locales.js missing?');
      return;
    }
    const d = LOCALES[lang];
    if (!d) { console.warn(`[i18n] language '${lang}' not found in LOCALES`); return; }
    _data = d;
    _lang = lang;
    _applyDOM();
    _listeners.forEach(fn => fn(lang));
    console.log(`[i18n] loaded: ${lang}`);
  }

  /** แปลคีย์ → ข้อความ (พร้อม template variables) */
  function t(key, vars) {
    let s = _data[key] ?? key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
      }
    }
    return s;
  }

  /** ภาษาปัจจุบัน */
  function lang() { return _lang; }

  /** ลงทะเบียน callback เมื่อเปลี่ยนภาษา */
  function onChange(fn) { _listeners.push(fn); }

  /** ใส่ข้อความจาก data-i18n / data-i18n-title / data-i18n-placeholder ใน DOM */
  function _applyDOM() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (_data[key]) el.textContent = _data[key];
    });
    document.querySelectorAll('[data-i18n-title]').forEach(el => {
      const key = el.getAttribute('data-i18n-title');
      if (_data[key]) el.title = _data[key];
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (_data[key]) el.placeholder = _data[key];
    });
  }

  return { load, t, lang, onChange };
})();
