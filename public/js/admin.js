// Admin login + dashboard. All data is rendered with textContent, never innerHTML.
(() => {
  const page = document.body.dataset.page;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function icons() {
    try { window.lucide?.createIcons?.(); } catch { /* optional enhancement */ }
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const method = String(options.method || 'GET').toUpperCase();
    if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') headers['x-requested-with'] = 'XMLHttpRequest';
    const response = await fetch(path, { credentials: 'same-origin', ...options, headers });
    const type = response.headers.get('content-type') || '';
    let data = null;
    if (type.includes('application/json')) {
      data = await response.json().catch(() => null);
    }
    if (!response.ok) {
      const error = new Error((data && data.error) || `http_${response.status}`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function setText(target, value) {
    const element = typeof target === 'string' ? document.getElementById(target) : target;
    if (element) element.textContent = value === null || value === undefined || value === '' ? '0' : String(value);
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function todayKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function emptyMessage(container, text) {
    container.replaceChildren();
    const p = document.createElement('p');
    p.className = 'empty-state';
    p.textContent = text;
    container.append(p);
  }

  function cell(text, className = '') {
    const element = document.createElement('td');
    element.textContent = text === null || text === undefined || text === '' ? '—' : String(text);
    if (className) element.className = className;
    return element;
  }

  function tableEmpty(tbody, columns, message) {
    const row = document.createElement('tr');
    row.className = 'empty-row';
    const td = document.createElement('td');
    td.colSpan = columns;
    td.textContent = message;
    row.append(td);
    tbody.replaceChildren(row);
  }

  function trackName(value) {
    return value === 'interpreters' ? 'Interpreters' : 'Media';
  }

  /* ------------------------------------------------------------------ */
  /* Login                                                              */
  /* ------------------------------------------------------------------ */

  function initLogin() {
    const form = $('#admin-login-form');
    if (!form) return;
    const button = $('#admin-login-btn');
    const errorBox = $('#admin-login-error');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.hidden = true;
      errorBox.textContent = '';
      button.disabled = true;
      try {
        await api('/admin/api/login', {
          method: 'POST',
          body: JSON.stringify({
            username: $('#admin-user').value.trim(),
            password: $('#admin-password').value,
          }),
        });
        window.location.assign('/admin');
      } catch (error) {
        if (error.status === 401) errorBox.textContent = 'Invalid username or password.';
        else if (error.status === 429) errorBox.textContent = 'Too many attempts. Try again later.';
        else if (error.status === 503) errorBox.textContent = 'Admin credentials are not configured on this server.';
        else errorBox.textContent = 'Sign in failed. Please try again.';
        errorBox.hidden = false;
        button.disabled = false;
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard                                                          */
  /* ------------------------------------------------------------------ */

  function initDashboard() {
    const tablist = $('[role="tablist"]');
    if (!tablist) return;
    const tabs = $$('[role="tab"]', tablist);
    const panels = $$('[role="tabpanel"]');
    const state = {
      media: { page: 1, total: 0, filters: new URLSearchParams() },
      interpreters: { page: 1, total: 0, filters: new URLSearchParams() },
    };

    function panelFor(name) {
      return panels.find((panel) => panel.dataset.panel === name);
    }

    function showPanel(name) {
      for (const panel of panels) panel.hidden = panel.dataset.panel !== name;
      for (const tab of tabs) {
        const active = tab.dataset.tab === name;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      }
      void loadTab(name);
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => showPanel(tab.dataset.tab));
      tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
      tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const offset = event.key === 'ArrowRight' ? 1 : -1;
        const next = tabs[(index + offset + tabs.length) % tabs.length];
        next.focus();
        showPanel(next.dataset.tab);
      });
    });

    function renderChart(id, series) {
      const chart = document.getElementById(id);
      if (!chart) return;
      chart.replaceChildren();
      const days = Array.isArray(series) ? series : [];
      if (days.length === 0) {
        emptyMessage(chart, 'No submissions yet.');
        return;
      }
      const max = Math.max(1, ...days.map((day) => Number(day.count) || 0));
      const today = todayKey();
      for (const day of days) {
        const count = Number(day.count) || 0;
        const bar = document.createElement('div');
        bar.className = 'chart-bar';
        if (day.date === today) bar.classList.add('is-today');
        bar.title = `${day.date}: ${count}`;
        bar.setAttribute('aria-label', `${day.date}: ${count} submission${count === 1 ? '' : 's'}`);
        const fill = document.createElement('span');
        fill.style.height = count === 0 ? '2px' : `${Math.max(10, Math.round((count / max) * 100))}%`;
        bar.append(fill);
        chart.append(bar);
      }
    }

    function renderBars(id, items, labelKey, emptyText) {
      const container = document.getElementById(id);
      if (!container) return;
      container.replaceChildren();
      const rows = Array.isArray(items) ? items.filter(Boolean) : [];
      if (rows.length === 0) {
        emptyMessage(container, emptyText);
        return;
      }
      const max = Math.max(1, ...rows.map((item) => Number(item.count) || 0));
      for (const item of rows) {
        const label = item[labelKey] || item.name || item.country || item.region || item.city || 'Unknown';
        const count = Number(item.count) || 0;
        const row = document.createElement('div');
        row.className = 'bar-row';
        const head = document.createElement('div');
        head.className = 'bar-row-head';
        const name = document.createElement('span');
        name.textContent = String(label);
        const value = document.createElement('span');
        value.textContent = String(count);
        head.append(name, value);
        const track = document.createElement('div');
        track.className = 'bar-track';
        const fill = document.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = `${Math.max(3, Math.round((count / max) * 100))}%`;
        track.append(fill);
        row.append(head, track);
        container.append(row);
      }
    }

    function renderOverview(data) {
      const totals = data.totals || {};
      setText('kpi-all', totals.all);
      setText('kpi-media', totals.media);
      setText('kpi-interpreters', totals.interpreters);
      setText('kpi-week', totals.last7);
      setText('kpi-month', totals.last30);
      setText('kpi-duplicates', totals.duplicates);
      setText('kpi-countries', totals.countries);
      renderChart('overview-chart', data.series);
      renderBars('overview-countries', data.countries, 'country', 'No countries represented yet.');

      const recent = $('#overview-recent');
      if (recent) {
        recent.replaceChildren();
        const rows = Array.isArray(data.recent) ? data.recent : [];
        if (rows.length === 0) tableEmpty(recent, 5, 'No submissions yet.');
        for (const row of rows) {
          const tr = document.createElement('tr');
          tr.append(
            cell(row.name, 'cell-strong'), cell(trackName(row.member_type)),
            cell(row.country), cell(row.city), cell(formatDate(row.created_at)),
          );
          recent.append(tr);
        }
      }

      const duplicates = $('#overview-duplicates');
      if (duplicates) {
        duplicates.replaceChildren();
        const rows = Array.isArray(data.duplicateAttempts) ? data.duplicateAttempts : [];
        if (rows.length === 0) tableEmpty(duplicates, 3, 'No duplicate attempts blocked.');
        for (const row of rows) {
          const tr = document.createElement('tr');
          tr.append(cell(trackName(row.member_type)), cell(row.country), cell(formatDate(row.created_at)));
          duplicates.append(tr);
        }
      }
    }

    function renderBreakdown(type, data) {
      const totals = data.totals || {};
      setText(`${type}-total`, totals.all);
      setText(`${type}-week`, totals.last7);
      setText(`${type}-month`, totals.last30);
      renderChart(`${type}-chart`, data.series);
      renderBars(`${type}-countries`, data.countries, 'country', 'No countries represented yet.');
      renderBars(`${type}-regions`, data.regions, 'region', 'No regions recorded yet.');
      renderBars(`${type}-cities`, data.cities, 'city', 'No cities recorded yet.');
      if (type === 'media') renderBars('media-skills', data.skills, 'name', 'No skills recorded yet.');
      else renderBars('interpreters-languages', data.languages, 'name', 'No languages recorded yet.');
    }

    function renderSubmissions(type, data) {
      const tbody = document.getElementById(`${type}-table`);
      const meta = document.getElementById(`${type}-meta`);
      const pageLabel = document.getElementById(`${type}-page`);
      if (!tbody) return;
      tbody.replaceChildren();
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const columns = 9;
      if (rows.length === 0) {
        tableEmpty(tbody, columns, 'No matching submissions.');
      } else {
        for (const row of rows) {
          const list = type === 'media' ? row.skills : row.languages;
          const tr = document.createElement('tr');
          const actions = document.createElement('td');
          actions.className = 'actions';
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'admin-danger';
          remove.textContent = 'Delete';
          remove.setAttribute('aria-label', `Delete ${row.name || 'this entry'}`);
          remove.addEventListener('click', async () => {
            if (!window.confirm(`Delete ${row.name || 'this entry'}? This cannot be undone.`)) return;
            remove.disabled = true;
            try {
              await api(`/admin/api/submissions/${encodeURIComponent(type)}/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
              await loadTab(type);
            } catch {
              remove.disabled = false;
              if (meta) meta.textContent = 'Could not delete entry. Check server logs.';
            }
          });
          actions.append(remove);
          tr.append(
            cell(row.name, 'cell-strong'), cell(row.country), cell(row.region), cell(row.city),
            cell(row.phone), cell(row.email), cell(Array.isArray(list) ? list.join(', ') : ''),
            cell(formatDate(row.created_at)), actions,
          );
          tbody.append(tr);
        }
      }
      icons();
      const total = Number(data.total) || 0;
      const page = Number(data.page) || 1;
      const pageSize = Number(data.pageSize) || 25;
      state[type].page = page;
      state[type].total = total;
      if (meta) {
        if (total === 0) meta.textContent = '0 submissions';
        else meta.textContent = `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`;
      }
      if (pageLabel) pageLabel.textContent = `Page ${page}`;
      const prev = document.getElementById(`${type}-prev`);
      const next = document.getElementById(`${type}-next`);
      if (prev) prev.disabled = page <= 1;
      if (next) next.disabled = page * pageSize >= total;

      const exportLink = document.getElementById(`${type}-export`);
      if (exportLink) {
        const query = state[type].filters.toString();
        exportLink.href = `/admin/api/export/${type}.csv${query ? `?${query}` : ''}`;
      }
    }

    async function loadSubmissions(type) {
      try {
        const params = new URLSearchParams(state[type].filters);
        params.set('page', String(state[type].page));
        params.set('pageSize', '25');
        const data = await api(`/admin/api/submissions/${type}?${params.toString()}`);
        renderSubmissions(type, data);
      } catch {
        renderSubmissions(type, { rows: [], total: 0, page: 1, pageSize: 25 });
        const meta = document.getElementById(`${type}-meta`);
        if (meta) meta.textContent = 'Could not load submissions. Try refreshing.';
      }
    }

    function wireFilters(type) {
      const form = document.getElementById(`${type}-filter`);
      if (form) {
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          const values = new URLSearchParams();
          for (const [key, value] of new FormData(form).entries()) {
            const text = String(value).trim();
            if (text) values.set(key, text);
          }
          state[type].filters = values;
          state[type].page = 1;
          void loadSubmissions(type);
        });
      }
      const prev = document.getElementById(`${type}-prev`);
      const next = document.getElementById(`${type}-next`);
      prev?.addEventListener('click', () => {
        if (state[type].page <= 1) return;
        state[type].page -= 1;
        void loadSubmissions(type);
      });
      next?.addEventListener('click', () => {
        const pageSize = 25;
        if (state[type].page * pageSize >= state[type].total) return;
        state[type].page += 1;
        void loadSubmissions(type);
      });
    }

    function renderBackups(data) {
      const tbody = $('#backups-table');
      const status = $('#backups-status');
      if (!tbody) return;
      tbody.replaceChildren();
      const files = Array.isArray(data.backups) ? data.backups : [];
      if (status) status.textContent = files.length === 0 ? 'No backups yet. Create one now.' : `${files.length} backup${files.length === 1 ? '' : 's'} available.`;
      if (files.length === 0) {
        tableEmpty(tbody, 4, 'No backup files found.');
        return;
      }
      for (const file of files) {
        const tr = document.createElement('tr');
        const name = document.createElement('td');
        name.textContent = file.name;
        name.className = 'cell-strong';
        const link = document.createElement('a');
        link.href = `/admin/api/backups/${encodeURIComponent(file.name)}`;
        link.textContent = 'Download';
        const action = document.createElement('td');
        action.append(link);
        tr.append(name, cell(formatSize(file.size)), cell(formatDate(file.createdAt)), action);
        tbody.append(tr);
      }
    }

    async function loadBackups() {
      const status = $('#backups-status');
      try {
        const data = await api('/admin/api/backups');
        renderBackups(data);
      } catch {
        if (status) status.textContent = 'Could not load backups. Try refreshing.';
        const tbody = $('#backups-table');
        if (tbody) tableEmpty(tbody, 4, 'Backups unavailable.');
      }
    }

    async function loadTab(name) {
      try {
        if (name === 'overview') {
          renderOverview(await api('/admin/api/overview'));
        } else if (name === 'media' || name === 'interpreters') {
          renderBreakdown(name, await api(`/admin/api/breakdown/${name}`));
          await loadSubmissions(name);
        } else if (name === 'backups') {
          await loadBackups();
        }
      } catch {
        const panel = panelFor(name);
        if (!panel) return;
        for (const chart of $$('.chart', panel)) emptyMessage(chart, 'Could not load data.');
      }
    }

    wireFilters('media');
    wireFilters('interpreters');

    const backupButton = $('#backup-now');
    backupButton?.addEventListener('click', async () => {
      const status = $('#backups-status');
      backupButton.disabled = true;
      if (status) status.textContent = 'Creating backup…';
      try {
        await api('/admin/api/backups', {
          method: 'POST',
          headers: { 'x-requested-with': 'XMLHttpRequest' },
        });
        await loadBackups();
        if (status) {
          const text = status.textContent;
          status.textContent = text.startsWith('No backups') ? 'Backup created.' : text;
        }
      } catch {
        if (status) status.textContent = 'Backup failed. Check server logs.';
      } finally {
        backupButton.disabled = false;
      }
    });

    $('#admin-logout-btn')?.addEventListener('click', async (event) => {
      event.currentTarget.disabled = true;
      try {
        await api('/admin/api/logout', {
          method: 'POST',
          headers: { 'x-requested-with': 'XMLHttpRequest' },
        });
      } catch { /* clear the browser view anyway */ }
      window.location.replace('/admin/login');
    });

    (async () => {
      try {
        const session = await api('/admin/api/session');
        setText('admin-user-label', session.user);
        const active = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || tabs[0];
        if (active) showPanel(active.dataset.tab);
      } catch (error) {
        if (error.status === 401) {
          window.location.replace('/admin/login');
          return;
        }
        const panel = panelFor('overview');
        if (panel) {
          for (const chart of $$('.chart', panel)) emptyMessage(chart, 'Could not load data.');
        }
      }
    })();
  }

  if (page === 'login') initLogin();
  else if (page === 'dashboard') initDashboard();
  icons();
})();
