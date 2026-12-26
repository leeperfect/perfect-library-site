/* ==========================================================================
   Perfect Library · Collection Catalog Runtime (collection.js)
   ========================================================================== */
(() => {
  const $ = (q) => document.querySelector(q);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const KIND_LABELS = {
    all: '全部馆藏',
    free: '公开文章',
    paid: '付费专刊',
    attachments: '提示词与课件',
    notes: '笔记与卡片',
    bookmarks: '我的收藏',
  };

  let records = [];
  let publicSearch = null;
  let paidSearch = null;
  let paidEncryptedRaw = null;
  let searchLoading = false;
  let kind = 'all';
  let timer = null;

  const params = new URLSearchParams(location.search);
  if (params.get('type') && KIND_LABELS[params.get('type')]) {
    kind = params.get('type');
  } else if (document.body.dataset.defaultKind) {
    kind = document.body.dataset.defaultKind;
  }

  const getLangMode = () => window.PerfectLibrary?.prefs.get('mode', 'zh') || 'zh';

  const filterByShelf = (list) => {
    if (kind === 'all') return list;
    if (kind === 'bookmarks') {
      const bset = window.PerfectLibrary?.bookmarks.all() || new Set();
      return list.filter((r) => bset.has(String(r.key)));
    }
    return list.filter((r) => r.kind === kind);
  };

  const syncModeButtons = () => {
    const mode = getLangMode();
    document.querySelectorAll('[data-set-mode]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.setMode === mode));
    });
  };

  const updateFilterOptions = () => {
    const rows = filterByShelf(records);
    const topicEl = $('#filter-topic');
    const yearEl = $('#filter-year');
    if (topicEl) {
      const prev = topicEl.value;
      const topics = [...new Set(rows.map((p) => p.topic).filter(Boolean))].sort();
      topicEl.innerHTML =
        '<option value="">全部主题</option>' +
        topics.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
      if (topics.includes(prev)) topicEl.value = prev;
    }
    if (yearEl) {
      const prev = yearEl.value;
      const years = [...new Set(rows.map((p) => (p.date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
      yearEl.innerHTML =
        '<option value="">全部年份</option>' +
        years.map((y) => `<option value="${esc(y)}">${esc(y)} 年</option>`).join('');
      if (years.includes(prev)) yearEl.value = prev;
    }

    const titleEl = $('#catalog-title');
    if (titleEl) {
      titleEl.innerHTML = `${esc(KIND_LABELS[kind] || '全部馆藏')}<span class="catalog-count-badge">${rows.length}</span>`;
    }
    document.querySelectorAll('[data-shelf-kind]').forEach((b) => {
      if (b.dataset.shelfKind === kind) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });

    const bmCountEl = $('#count-bookmarks');
    if (bmCountEl) {
      const bset = window.PerfectLibrary?.bookmarks.all() || new Set();
      bmCountEl.textContent = records.filter((r) => bset.has(String(r.key))).length;
    }
  };

  const tryDecryptPaidSearch = async () => {
    if (paidSearch || !paidEncryptedRaw) return;
    try {
      const txt = await window.PerfectLibrary?.vault.decrypt(paidEncryptedRaw);
      if (txt) paidSearch = JSON.parse(txt);
    } catch {}
  };

  const ensureFulltextLoaded = async () => {
    if (searchLoading) return;
    searchLoading = true;
    try {
      const tasks = [];
      if (!publicSearch && document.body.dataset.hasSearch === 'true') {
        tasks.push(
          fetch('./search-public.json')
            .then((r) => (r.ok ? r.json() : {}))
            .then((d) => { publicSearch = d; })
            .catch(() => {})
        );
      }
      if (!paidEncryptedRaw && document.body.dataset.hasPaidSearch === 'true') {
        tasks.push(
          fetch('./search-paid.enc.json')
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { paidEncryptedRaw = d; })
            .catch(() => {})
        );
      }
      await Promise.all(tasks);
      await tryDecryptPaidSearch();
    } finally {
      searchLoading = false;
    }
  };

  const render = () => {
    const q = ($('#catalog-search')?.value || '').trim().toLowerCase();
    const terms = q.split(/\s+/).filter(Boolean);
    const topic = $('#filter-topic')?.value || '';
    const year = $('#filter-year')?.value || '';
    const sort = $('#filter-sort')?.value || 'new';
    const mode = getLangMode();
    const unlocked = window.PerfectLibrary?.vault.isUnlockedSync() || false;
    const bset = window.PerfectLibrary?.bookmarks.all() || new Set();
    const rset = window.PerfectLibrary?.historyRead.all() || new Set();

    const shelfRows = filterByShelf(records);
    const rows = shelfRows
      .filter((p) => {
        if (topic && p.topic !== topic) return false;
        if (year && !(p.date || '').startsWith(year)) return false;
        if (!terms.length) return true;
        const ft = (publicSearch && publicSearch[p.key]) || (paidSearch && paidSearch[p.key]) || '';
        const hay = `${p.title || ''} ${p.title_zh || ''} ${p.topic || ''} ${ft}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .sort((a, b) => {
        if (sort === 'short') return (a.words || 0) - (b.words || 0);
        if (sort === 'long') return (b.words || 0) - (a.words || 0);
        const cmp = (a.date || '').localeCompare(b.date || '');
        return sort === 'new' ? -cmp : cmp;
      });

    const statusEl = $('#result-status');
    if (statusEl) {
      let msg = `共 ${rows.length} 篇${q ? '匹配结果' : '馆藏'}`;
      if (rows.length !== shelfRows.length) msg += `（筛选自 ${shelfRows.length} 篇）`;
      if (q && searchLoading) msg += ' · 正在载入全文索引…';
      else if (q && !unlocked && document.body.dataset.hasPaidSearch === 'true') {
        msg += ' · 付费专刊全文需解锁后参与正文检索（标题可直接检索）';
      }
      statusEl.textContent = msg;
    }

    const emptyEl = $('#catalog-empty');
    if (emptyEl) emptyEl.hidden = rows.length > 0;

    const listEl = $('#catalog-results');
    if (!listEl) return;

    listEl.innerHTML = rows
      .map((p, i) => {
        const paths = p.paths || {};
        const primaryHref = paths[mode] || p.html_path;
        const isStarred = bset.has(String(p.key));
        const isRead = rset.has(String(p.key));
        const lockBadge = p.locked
          ? unlocked
            ? '<span class="badge" style="background:var(--ok-bg);color:var(--ok-ink)">🔓 已解锁</span>'
            : '<span class="badge badge-vault">🔒 私密馆藏</span>'
          : '';
        const modeChips =
          paths.zh && paths.en && paths.parallel
            ? `<div class="row-right">
                <a class="mini-mode-link" href="${esc(paths.zh)}">中文</a>
                <a class="mini-mode-link" href="${esc(paths.parallel)}">对照</a>
                <a class="mini-mode-link" href="${esc(paths.en)}">EN</a>
               </div>`
            : `<div class="row-right"><a class="mini-mode-link" href="${esc(primaryHref)}">阅读 →</a></div>`;

        return `<article class="index-row">
          <div class="row-idx">${String(i + 1).padStart(3, '0')}</div>
          <div style="min-width:0">
            <div class="row-meta-line">
              ${isRead ? '<span class="read-dot" title="已阅读"></span>' : ''}
              ${isStarred ? '<span class="star-indicator" title="已收藏">★</span>' : ''}
              <span class="row-topic-pill">${esc(p.topic || '未分类')}</span>
              ${p.date ? `<time datetime="${esc(p.date)}">${esc(p.date.replaceAll('-', '.'))}</time>` : ''}
              ${p.minutes ? `<span>约 ${p.minutes} 分钟</span>` : ''}
              ${lockBadge}
            </div>
            <h2 class="row-title-zh"><a href="${esc(primaryHref)}">${esc(p.title_zh || p.title)}</a></h2>
            ${p.title && p.title_zh && p.title !== p.title_zh ? `<p class="row-title-en">${esc(p.title)}</p>` : ''}
            ${
              p.attachment_count || p.video_count
                ? `<div class="row-flags">
                    ${p.attachment_count ? `<span>📎 含 ${p.attachment_count} 份随文附件</span>` : ''}
                    ${p.video_count ? `<span>🎬 含 ${p.video_count} 段原站视频入口</span>` : ''}
                   </div>`
                : ''
            }
          </div>
          ${modeChips}
        </article>`;
      })
      .join('');
  };

  const onSearchInput = async () => {
    render();
    const val = ($('#catalog-search')?.value || '').trim();
    if (!val) return;
    await ensureFulltextLoaded();
    render();
  };

  document.addEventListener('DOMContentLoaded', () => {
    syncModeButtons();

    document.querySelectorAll('[data-shelf-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        kind = btn.dataset.shelfKind;
        const url = new URL(location.href);
        if (kind === 'all') url.searchParams.delete('type');
        else url.searchParams.set('type', kind);
        history.replaceState(null, '', url);
        updateFilterOptions();
        render();
      });
    });

    document.querySelectorAll('[data-set-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.PerfectLibrary?.prefs.set('mode', btn.dataset.setMode);
        syncModeButtons();
        render();
      });
    });

    $('#catalog-search')?.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(onSearchInput, 140);
    });

    ['filter-topic', 'filter-year', 'filter-sort'].forEach((id) => {
      $('#' + id)?.addEventListener('change', render);
    });

    $('#reset-filters')?.addEventListener('click', () => {
      if ($('#catalog-search')) $('#catalog-search').value = '';
      if ($('#filter-topic')) $('#filter-topic').value = '';
      if ($('#filter-year')) $('#filter-year').value = '';
      updateFilterOptions();
      render();
      $('#catalog-search')?.focus();
    });

    window.addEventListener('pl:vault-changed', async () => {
      if (window.PerfectLibrary?.vault.isUnlockedSync()) {
        await tryDecryptPaidSearch();
      } else {
        paidSearch = null;
      }
      render();
    });

    fetch('./library.json')
      .then((r) => {
        if (!r.ok) throw new Error('load failed');
        return r.json();
      })
      .then((data) => {
        records = data;
        updateFilterOptions();
        render();
      })
      .catch(() => {
        if ($('#result-status')) $('#result-status').textContent = '目录载入失败，请刷新重试。';
      });
  });
})();
