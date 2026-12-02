// Zonal Hub Membership — accessible tabs + searchable multi-select + client validation.
// Server is the source of truth; this mirrors it for UX.

const COUNTRIES = ['Ghana', 'Liberia', 'Sierra Leone'];
const PHONE_CODES = { Ghana: '233', Liberia: '231', 'Sierra Leone': '232' };
const SKILLS = ['Video Editing', 'Audio Editing', 'Graphic Designing', 'On-Air Presentation', 'Social Media Management'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DIGIT = /[0-9]/;

const form = document.getElementById('membership');
const tablist = form.querySelector('[role="tablist"]');
const tabs = [...tablist.querySelectorAll('[role="tab"]')];
const panels = [...form.querySelectorAll('[role="tabpanel"]')];
const statusEl = document.getElementById('form-status');
const successPanel = document.getElementById('success-panel');
const submitBtn = document.getElementById('submit-btn');
const btnLabel = submitBtn.querySelector('.btn-label');

let activeType = 'media';

/* ---------- Tabs ---------- */
function selectTab(tab, { focus = true } = {}) {
  activeType = tab.dataset.type;
  const index = tabs.indexOf(tab);
  tablist.setAttribute('data-active', String(index));
  for (const t of tabs) {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
  }
  for (const p of panels) {
    p.hidden = p.dataset.type !== activeType;
  }
  if (focus) tab.focus();
  clearStatus();
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(tab);
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = tabs[(i + 1) % tabs.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else if (e.key === 'End') next = tabs[tabs.length - 1];
    if (next) { e.preventDefault(); selectTab(next); }
  });
});

/* ---------- Status ---------- */
function clearStatus() {
  statusEl.textContent = '';
  statusEl.dataset.kind = '';
  successPanel.hidden = true;
  successPanel.textContent = '';
}
function showStatus(kind, msg) {
  statusEl.dataset.kind = kind;
  statusEl.textContent = msg;
}

/* ---------- Validation (mirrors server) ---------- */
function activePanel() { return panels.find((p) => p.dataset.type === activeType); }

function fieldEl(panel, name) { return panel.querySelector(`[name="${name}"]`); }

function errEl(panel, name) {
  return panel.querySelector(`[data-error-for="${name}"]`);
}

function setError(panel, name, msg) {
  const input = fieldEl(panel, name) || panel.querySelector(`[data-field="${name}"]`);
  const err = errEl(panel, name);
  if (err) err.textContent = msg || '';
  if (input && input.setAttribute) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  if (name === 'languages') {
    const combo = panel.querySelector('#lang-combo');
    if (combo) combo.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
}

function canonicalPhone(raw) {
  let body = String(raw || '').trim();
  if (body.startsWith('+')) body = body.slice(1);
  body = body.replace(/[\s().-]/g, '');
  return body;
}

function canonicalPhoneForSubmit(raw) {
  return `+${canonicalPhone(raw)}`;
}

function validatePanel(panel) {
  const errors = {};
  const get = (n) => (fieldEl(panel, n)?.value ?? '').trim();

  const name = get('name');
  if (!name) errors.name = 'Name is required.';
  else if (name.length > 160 || !/\p{L}/u.test(name)) errors.name = 'Name must contain letters.';

  const country = get('country');
  if (!COUNTRIES.includes(country)) errors.country = 'Select your country.';

  const region = get('region');
  if (!region) errors.region = 'Region / County / Province is required.';

  const city = get('city');
  if (!city) errors.city = 'City is required.';

  const phoneRaw = fieldEl(panel, 'phone')?.value ?? '';
  const phone = canonicalPhone(phoneRaw);
  const expectedCode = PHONE_CODES[country];
  if (!phoneRaw.trim().startsWith('+')) {
    errors.phone = expectedCode
      ? `Phone number must start with +${expectedCode} (${country}).`
      : 'Phone number must start with + and your country code.';
  } else if (!phone || ![...phone].every((c) => DIGIT.test(c))) {
    errors.phone = 'Phone number must contain digits only after the + country code.';
  } else if (expectedCode && !phone.startsWith(expectedCode)) {
    errors.phone = `Phone number must start with +${expectedCode} for ${country}.`;
  } else if (phone.length < 8 || phone.length > 15) {
    errors.phone = 'Phone number must have 8-15 digits including the country code.';
  }

  const email = get('email').toLowerCase();
  if (!email) errors.email = 'Email address is required.';
  else if (email.length > 254 || !EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';

  if (activeType === 'media') {
    const checked = [...panel.querySelectorAll('input[name="skills"]:checked')].map((c) => c.value);
    if (checked.length === 0) errors.skills = 'Select at least one skill.';
  } else {
    if (langState.selected.length === 0) errors.languages = 'Select at least one language.';
  }
  return errors;
}

function applyErrors(panel, errors) {
  const names = ['name', 'country', 'region', 'city', 'phone', 'email', 'skills', 'languages'];
  for (const n of names) setError(panel, n, errors[n] || '');
}

/* ---------- Languages combobox ---------- */
const langState = { selected: [], options: [], activeIndex: -1, filtered: [] };
const combo = document.getElementById('lang-combo');
const comboControl = document.getElementById('lang-control');
const langInput = document.getElementById('lang-input');
const listbox = document.getElementById('lang-listbox');
const chipsWrap = document.getElementById('lang-chips');
const langCount = document.getElementById('lang-count');

async function loadLanguages() {
  try {
    const res = await fetch('/api/languages');
    const data = await res.json();
    const always = (data.always || ['English', 'French']).map((n) => ({ name: n, country: '—' }));
    const local = (data.languages || []).map((l) => ({ name: l.name, country: l.country }));
    langState.options = [...always, ...local];
  } catch {
    langState.options = [{ name: 'English', country: '—' }, { name: 'French', country: '—' }];
  }
  renderList();
}

function renderChips() {
  chipsWrap.replaceChildren();
  for (const name of langState.selected) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const label = document.createElement('span');
    label.className = 'chip-label';
    label.textContent = name;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'chip-remove';
    rm.setAttribute('aria-label', `Remove ${name}`);
    rm.textContent = '×';
    rm.addEventListener('click', () => { removeLang(name); langInput.focus(); });
    chip.append(label, rm);
    chipsWrap.append(chip);
  }
  langCount.textContent = `${langState.selected.length} selected`;
}

function isSelected(name) {
  return langState.selected.some((s) => s.toLowerCase() === name.toLowerCase());
}

function renderList() {
  const q = langInput.value.trim().toLowerCase();
  const filtered = langState.options.filter((o) => o.name.toLowerCase().includes(q) && !isSelected(o.name));
  langState.filtered = filtered;

  listbox.replaceChildren();

  if (filtered.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'option-empty';
    empty.setAttribute('role', 'presentation');
    if (q) {
      // offer custom add
      const add = document.createElement('li');
      add.className = 'option option-add';
      add.setAttribute('role', 'option');
      add.id = 'lang-opt-add';
      add.textContent = `Add “${langInput.value.trim()}”`;
      add.addEventListener('mousedown', (e) => { e.preventDefault(); addLang(langInput.value.trim()); });
      listbox.append(add);
      langState.filtered = [{ name: langInput.value.trim(), country: 'custom', __add: true }];
    } else {
      empty.textContent = 'No matches';
      listbox.append(empty);
    }
  } else {
    filtered.forEach((o, i) => {
      const li = document.createElement('li');
      li.className = 'option' + (isSelected(o.name) ? ' is-selected' : '') + (i === langState.activeIndex ? ' active' : '');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(isSelected(o.name)));
      li.id = `lang-opt-${i}`;
      const name = document.createElement('span');
      name.textContent = o.name;
      const tag = document.createElement('span');
      tag.className = 'country-tag';
      tag.textContent = o.country || '';
      li.append(name, tag);
      li.addEventListener('mousedown', (e) => { e.preventDefault(); toggleLang(o.name); });
      listbox.append(li);
    });
  }
  updateActiveDescendant();
}

function updateActiveDescendant() {
  const id = langState.activeIndex >= 0 ? `lang-opt-${langState.activeIndex}` : '';
  langInput.setAttribute('aria-activedescendant', id);
  [...listbox.children].forEach((c, i) => c.classList.toggle('active', i === langState.activeIndex));
}

function openList() { listbox.hidden = false; langInput.setAttribute('aria-expanded', 'true'); renderList(); }
function closeList() { listbox.hidden = true; langInput.setAttribute('aria-expanded', 'false'); langState.activeIndex = -1; updateActiveDescendant(); }

function addLang(name) {
  const clean = String(name || '').trim();
  if (!clean || clean.length > 60) return;
  if (!isSelected(clean)) langState.selected.push(clean);
  langInput.value = '';
  renderChips(); renderList();
  setError(activePanel(), 'languages', '');
}

function removeLang(name) {
  langState.selected = langState.selected.filter((s) => s.toLowerCase() !== name.toLowerCase());
  renderChips(); renderList();
}

function toggleLang(name) {
  if (isSelected(name)) removeLang(name); else addLang(name);
}

langInput.addEventListener('focus', openList);
langInput.addEventListener('click', openList);
langInput.addEventListener('input', () => { langState.activeIndex = -1; openList(); });
langInput.addEventListener('keydown', (e) => {
  const items = langState.filtered;
  if (e.key === 'ArrowDown') { e.preventDefault(); openList(); langState.activeIndex = Math.min(langState.activeIndex + 1, items.length - 1); updateActiveDescendant(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); langState.activeIndex = Math.max(langState.activeIndex - 1, -1); updateActiveDescendant(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    if (langState.activeIndex >= 0 && items[langState.activeIndex]) {
      const it = items[langState.activeIndex];
      if (it.__add) addLang(it.name); else toggleLang(it.name);
    } else if (items.length && items[0]) {
      // no explicit highlight: pick best match, or the "Add …" custom row
      const it = items[0];
      if (it.__add) addLang(it.name); else toggleLang(it.name);
    } else if (langInput.value.trim()) {
      addLang(langInput.value.trim());
    }
  } else if (e.key === 'Escape') { closeList(); }
  else if (e.key === 'Backspace' && langInput.value === '' && langState.selected.length) {
    removeLang(langState.selected[langState.selected.length - 1]);
  } else if (e.key === ',' ) { e.preventDefault(); if (langInput.value.trim()) addLang(langInput.value.trim()); }
});
comboControl.addEventListener('click', () => langInput.focus());
document.addEventListener('click', (e) => { if (!combo.contains(e.target)) closeList(); });

/* ---------- Phone: allow separators while typing; canonicalize on submit ---------- */
form.querySelectorAll('input[name="phone"]').forEach((inp) => {
  inp.addEventListener('input', () => { /* keep +, spaces and dashes visible until submit */ });
});

/* ---------- Submit ---------- */
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearStatus();
  const panel = activePanel();

  const errors = validatePanel(panel);
  applyErrors(panel, errors);
  if (Object.keys(errors).length) {
    showStatus('error', 'Please correct the highlighted fields.');
    const first = Object.keys(errors)[0];
    const focusTarget = panel.querySelector(`[name="${first}"]`) || panel.querySelector(`[data-field="${first}"]`);
    if (first === 'languages') langInput.focus();
    else if (focusTarget && focusTarget.focus) focusTarget.focus();
    return;
  }

  const get = (n) => (fieldEl(panel, n)?.value ?? '').trim();
  const payload = {
    member_type: activeType,
    name: get('name'),
    country: get('country'),
    region: get('region'),
    city: get('city'),
    phone: canonicalPhoneForSubmit(fieldEl(panel, 'phone')?.value ?? ''),
    email: get('email').toLowerCase(),
  };
  if (activeType === 'media') {
    payload.skills = [...panel.querySelectorAll('input[name="skills"]:checked')].map((c) => c.value);
  } else {
    payload.languages = [...langState.selected];
  }

  submitBtn.disabled = true;
  submitBtn.dataset.loading = 'true';
  const originalLabel = btnLabel.textContent;
  btnLabel.textContent = 'Submitting…';

  try {
    const res = await fetch('/api/members', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));

    if (res.ok && data.ok) {
      // silent success + clear message
      suppressResetClear = true;
      form.reset();
      langState.selected = [];
      renderChips(); renderList();
      applyErrors(panel, {});
      successPanel.hidden = false;
      successPanel.textContent = `Thank you — your ${activeType === 'media' ? 'Media' : 'Interpreters'} membership was received.`;
      showStatus('success', 'Submission received.');
      successPanel.focus?.();
    } else if (res.status === 422 && data.errors) {
      const serverErrs = {};
      for (const [k, v] of Object.entries(data.errors)) serverErrs[k] = Array.isArray(v) ? v[0] : String(v);
      applyErrors(panel, serverErrs);
      showStatus('error', 'Please correct the highlighted fields.');
    } else if (res.status === 409) {
      showStatus('error', data.message || 'This name, email and contact number are already registered.');
    } else {
      showStatus('error', 'Something went wrong. Please try again.');
    }
  } catch {
    showStatus('error', 'Network error. Please check your connection and try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.dataset.loading = 'false';
    btnLabel.textContent = originalLabel;
  }
});

let suppressResetClear = false;
form.addEventListener('reset', () => {
  setTimeout(() => {
    if (!suppressResetClear) clearStatus();
    langState.selected = [];
    renderChips(); renderList();
    applyErrors(activePanel(), {});
    suppressResetClear = false;
  }, 0);
});

/* ---------- Init ---------- */
selectTab(tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0], { focus: false });
loadLanguages();

// Draw the vendored Lucide icons once the DOM is ready. Decorative only:
// if the bundle fails to load, every label still reads correctly.
if (window.lucide && typeof window.lucide.createIcons === 'function') {
  window.lucide.createIcons();
}
