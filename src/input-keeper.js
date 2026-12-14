// Keeps what the user is typing alive across full re-renders (`app.innerHTML = ...`).
// Two independent pieces, both free of app state so they can be tested with a fake DOM:
//  - snapshotActiveInput / restoreActiveInput: value, selection and focus of the focused control (by id, else name).
//  - createDraftStore: values of the controls of a few forms, recorded on `input`/`change` and re-applied after render.

const TEXT_TYPES = new Set(['text', 'search', 'email', 'tel', 'url', 'number', 'password', 'textarea']);
const isTextControl = el => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && TEXT_TYPES.has(String(el.type || 'text').toLowerCase())));
const isFocusable = el => el && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(el.tagName);
const escapeAttr = value => String(value).replace(/["\\]/g, '\\$&');

/** Captures the focused control inside `root`, or null when focus is elsewhere (body, outside the app). */
export function snapshotActiveInput(doc, root) {
  const el = doc?.activeElement;
  if (!isFocusable(el) || !root?.contains?.(el) || !(el.id || el.name)) return null;
  const snap = { id: el.id || '', name: el.name || '', tag: el.tagName };
  if (isTextControl(el)) {
    snap.value = el.value;
    try { snap.start = el.selectionStart; snap.end = el.selectionEnd; snap.direction = el.selectionDirection; } catch { /* types without selection */ }
    snap.scrollTop = el.scrollTop;
  }
  return snap;
}

function findControl(doc, root, snap) {
  if (snap.id) {
    const byId = doc.getElementById?.(snap.id);
    if (byId && root.contains(byId) && byId.tagName === snap.tag) return byId;
    return null;
  }
  const byName = root.querySelector?.(`${snap.tag.toLowerCase()}[name="${escapeAttr(snap.name)}"]`);
  return byName && byName.type !== 'radio' && byName.type !== 'checkbox' ? byName : null;
}

/**
 * Puts focus (and, for text controls, value and selection) back on the control that has the same id/name in the
 * freshly rendered DOM. `keepValue` false restores only focus and selection (the render intentionally changed the value).
 * Returns true when something was restored.
 */
export function restoreActiveInput(doc, root, snap, { keepValue = true } = {}) {
  if (!snap || !root) return false;
  const el = findControl(doc, root, snap);
  if (!el || el.disabled) return false;
  if (isTextControl(el) && keepValue && snap.value !== undefined && el.value !== snap.value) el.value = snap.value;
  try { el.focus({ preventScroll: true }); } catch { el.focus?.(); }
  if (isTextControl(el) && typeof snap.start === 'number') {
    try { el.setSelectionRange(snap.start, snap.end ?? snap.start, snap.direction || 'none'); } catch { /* e.g. type=number */ }
    if (typeof snap.scrollTop === 'number') el.scrollTop = snap.scrollTop;
  }
  return true;
}

/**
 * Drafts for whole forms. `formIds` limits which forms are recorded; password/file/hidden/radio/checkbox and
 * read-only controls are never stored. Values are keyed by control id.
 */
export function createDraftStore(formIds) {
  const forms = new Set(formIds);
  let drafts = new Map(); // control id -> { form, value }
  const recordable = el => el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && el.id && !el.readOnly
    && !['password', 'file', 'hidden', 'radio', 'checkbox', 'submit', 'button'].includes(String(el.type || '').toLowerCase());
  return {
    /** Call from `input` and `change` listeners. */
    record(el) {
      if (!recordable(el)) return;
      const form = el.closest?.('form')?.id;
      if (form && forms.has(form)) drafts = new Map(drafts).set(el.id, { form, value: el.value });
    },
    /** Forgets the drafts of one form, or all of them. */
    clear(formId) {
      if (formId === undefined) { drafts = new Map(); return; }
      drafts = new Map([...drafts].filter(([, draft]) => draft.form !== formId));
    },
    /** Re-applies drafts to the freshly rendered DOM. */
    apply(doc, root) {
      for (const [id, { form, value }] of drafts) {
        const el = doc.getElementById?.(id);
        if (!el || !root.contains(el) || el.closest?.('form')?.id !== form || el.value === value) continue;
        if (el.tagName === 'SELECT' && ![...(el.options || [])].some(option => option.value === value)) continue;
        el.value = value;
      }
    },
    get size() { return drafts.size; },
  };
}
