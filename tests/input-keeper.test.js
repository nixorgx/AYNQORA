import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotActiveInput, restoreActiveInput, createDraftStore } from '../src/input-keeper.js';

// Minimal DOM: a root with controls, each with the fields the keeper reads and writes.
function control(tagName, props = {}) {
  const el = {
    tagName, type: tagName === 'TEXTAREA' ? 'textarea' : 'text', id: '', name: '', value: '', disabled: false, readOnly: false,
    selectionStart: 0, selectionEnd: 0, selectionDirection: 'none', scrollTop: 0, form: null,
    focus() { el.doc.activeElement = el; },
    setSelectionRange(start, end, direction) { el.selectionStart = start; el.selectionEnd = end; el.selectionDirection = direction; },
    closest(selector) { return selector === 'form' ? el.form : null; },
    ...props,
  };
  return el;
}
function makeDom(controls) {
  const doc = { activeElement: { tagName: 'BODY' } };
  const root = {
    contains: el => controls.includes(el),
    querySelector: selector => {
      const match = /^(\w+)\[name="(.*)"\]$/.exec(selector);
      return match ? controls.find(c => c.tagName === match[1].toUpperCase() && c.name === match[2]) || null : null;
    },
  };
  doc.getElementById = id => controls.find(c => c.id === id) || null;
  for (const c of controls) c.doc = doc;
  return { doc, root };
}

test('snapshot ignores focus on the body, on buttons without id and outside the root', () => {
  const outside = control('INPUT', { id: 'out' });
  const button = control('BUTTON', { type: 'button' });
  const { doc, root } = makeDom([button]);
  assert.equal(snapshotActiveInput(doc, root), null);
  doc.activeElement = button;
  assert.equal(snapshotActiveInput(doc, root), null);
  doc.activeElement = outside;
  assert.equal(snapshotActiveInput(doc, root), null);
});

test('the focused textarea keeps value, selection and focus after its node is replaced', () => {
  const before = control('TEXTAREA', { id: 'reason', name: 'reason', value: 'El pedido no llegó', selectionStart: 3, selectionEnd: 8, selectionDirection: 'forward' });
  const old = makeDom([before]);
  old.doc.activeElement = before;
  const snap = snapshotActiveInput(old.doc, old.root);

  const after = control('TEXTAREA', { id: 'reason', name: 'reason', value: '' });
  const fresh = makeDom([after]);
  assert.equal(restoreActiveInput(fresh.doc, fresh.root, snap), true);
  assert.equal(after.value, 'El pedido no llegó');
  assert.equal(fresh.doc.activeElement, after);
  assert.deepEqual([after.selectionStart, after.selectionEnd, after.selectionDirection], [3, 8, 'forward']);
});

test('keepValue=false restores focus but not a value the render intentionally changed', () => {
  const before = control('INPUT', { id: 'amount', value: '12' });
  const old = makeDom([before]);
  old.doc.activeElement = before;
  const snap = snapshotActiveInput(old.doc, old.root);
  const after = control('INPUT', { id: 'amount', value: '' });
  const fresh = makeDom([after]);
  restoreActiveInput(fresh.doc, fresh.root, snap, { keepValue: false });
  assert.equal(after.value, '');
  assert.equal(fresh.doc.activeElement, after);
});

test('controls without id are found by name; a missing, disabled or null target is not restored', () => {
  const named = control('INPUT', { name: 'email', value: 'a@b.co' });
  const old = makeDom([named]);
  old.doc.activeElement = named;
  const snap = snapshotActiveInput(old.doc, old.root);
  const after = control('INPUT', { name: 'email' });
  const fresh = makeDom([after]);
  assert.equal(restoreActiveInput(fresh.doc, fresh.root, snap), true);
  assert.equal(after.value, 'a@b.co');

  const gone = makeDom([control('INPUT', { name: 'other' })]);
  assert.equal(restoreActiveInput(gone.doc, gone.root, snap), false);
  const off = makeDom([control('INPUT', { name: 'email', disabled: true })]);
  assert.equal(restoreActiveInput(off.doc, off.root, snap), false);
  assert.equal(restoreActiveInput(off.doc, off.root, null), false);
});

test('a selection API that throws (type=number) does not break the restore', () => {
  const before = control('INPUT', { id: 'n', type: 'number', value: '5' });
  Object.defineProperty(before, 'selectionStart', { get() { throw new Error('InvalidStateError'); } });
  const old = makeDom([before]);
  old.doc.activeElement = before;
  const snap = snapshotActiveInput(old.doc, old.root);
  assert.equal(snap.value, '5');
  const after = control('INPUT', { id: 'n', type: 'number', value: '', setSelectionRange() { throw new Error('x'); } });
  const fresh = makeDom([after]);
  assert.equal(restoreActiveInput(fresh.doc, fresh.root, snap), true);
  assert.equal(after.value, '5');
});

test('drafts record only the listed forms and skip passwords, read-only fields and radios', () => {
  const form = { id: 'create-form' };
  const other = { id: 'login-form' };
  const amount = control('INPUT', { id: 'request-amount', value: '25.5', form });
  const concept = control('INPUT', { id: 'request-concept', value: 'Pedido', form });
  const readonly = control('INPUT', { id: 'receive-address', value: 'GABC', form, readOnly: true });
  const radio = control('INPUT', { id: 'kind-escrow', type: 'radio', value: 'escrow', form });
  const password = control('INPUT', { id: 'auth-password', type: 'password', value: 'secret', form: other });
  const email = control('INPUT', { id: 'auth-email', value: 'a@b.co', form: other });
  const store = createDraftStore(['create-form']);
  [amount, concept, readonly, radio, password, email, { tagName: 'DIV' }, null].forEach(el => store.record(el));
  assert.equal(store.size, 2);
});

test('drafts are re-applied to the new DOM, and clear() forgets one form or all', () => {
  const form = { id: 'create-form' };
  const store = createDraftStore(['create-form', 'business-form']);
  [control('INPUT', { id: 'request-amount', value: '25.5', form }), control('TEXTAREA', { id: 'request-concept', value: 'Pedido de hoy', form })]
    .forEach(el => store.record(el));
  const fresh = [control('INPUT', { id: 'request-amount', form }), control('TEXTAREA', { id: 'request-concept', form })];
  const dom = makeDom(fresh);
  store.apply(dom.doc, dom.root);
  assert.deepEqual(fresh.map(el => el.value), ['25.5', 'Pedido de hoy']);

  store.clear('create-form');
  const blank = [control('INPUT', { id: 'request-amount', form }), control('TEXTAREA', { id: 'request-concept', form })];
  const dom2 = makeDom(blank);
  store.apply(dom2.doc, dom2.root);
  assert.deepEqual(blank.map(el => el.value), ['', '']);
});

test('a draft is not applied to a control that moved to another form or whose select lost the option', () => {
  const store = createDraftStore(['create-form']);
  const form = { id: 'create-form' };
  store.record(control('INPUT', { id: 'request-amount', value: '9', form }));
  store.record(control('SELECT', { id: 'request-currency', value: 'BOB', form }));
  const moved = control('INPUT', { id: 'request-amount', form: { id: 'send-form' } });
  const select = control('SELECT', { id: 'request-currency', value: '', form, options: [{ value: '' }, { value: 'USD' }] });
  const dom = makeDom([moved, select]);
  store.apply(dom.doc, dom.root);
  assert.equal(moved.value, '');
  assert.equal(select.value, '');
  store.clear();
  assert.equal(store.size, 0);
});
