/* ==========================================================================
   Perfect Library · Editorial Bilingual Reader Runtime (reader.js)
   - Compositor-driven reading progress bar
   - Auto-generated sticky TOC with IntersectionObserver scrollspy
   - Origin-aware Aa Typography Popover
   - Bookmark & Read tracking
   - AES-256-GCM Encrypted Private Content inline unlock
   - Eager image decode A4 Print / PDF
   ========================================================================== */
(() => {
  const $ = (q) => document.querySelector(q);
  const articleKey = document.body.dataset.articleKey || '';
  const currentLang = document.body.dataset.langMode || '';

  // Persist current language preference if user navigated to a specific mode
  if (currentLang && ['zh', 'en', 'parallel'].includes(currentLang)) {
    window.PerfectLibrary?.prefs.set('mode', currentLang);
  }

  // --- Reading Progress Bar (GPU transform: scaleX) ---
  const progressBar = $('#reading-progress');
  let rafPending = false;
  const updateProgress = () => {
    rafPending = false;
    if (!progressBar) return;
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    const ratio = max > 40 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
  };
  window.addEventListener(
    'scroll',
    () => {
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(updateProgress);
      }
    },
    { passive: true }
  );

  // --- Auto-Generate Interactive TOC & Scrollspy ---
  let tocObserver = null;
  const buildTOC = () => {
    const container = $('#article-content');
    const tocBox = $('#reader-toc-box');
    const tocList = $('#reader-toc-list');
    if (!container || !tocBox || !tocList) return;

    if (tocObserver) {
      tocObserver.disconnect();
      tocObserver = null;
    }

    // In parallel mode, prefer headings from the Chinese column (or fallback to English) to avoid duplicates
    let headings = [];
    if (document.body.classList.contains('is-parallel')) {
      const pairs = [...container.querySelectorAll('.parallel-pair')];
      if (pairs.length) {
        pairs.forEach((pair) => {
          const zhH = pair.querySelector('.parallel-zh h2, .parallel-zh h3, [lang="zh-CN"] h2, [lang="zh-CN"] h3');
          const enH = pair.querySelector('.parallel-en h2, .parallel-en h3, [lang="en"] h2, [lang="en"] h3');
          const target = zhH || enH;
          if (target) headings.push(target);
        });
      }
    }
    if (!headings.length) {
      headings = [...container.querySelectorAll('.reading-body h2, .reading-body h3')];
    }

    if (headings.length < 2) {
      tocBox.hidden = true;
      return;
    }

    const esc = (s) =>
      String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    tocList.innerHTML = headings
      .map((h, idx) => {
        if (!h.id) h.id = `sec-${idx + 1}`;
        const cls = h.tagName === 'H3' ? 'toc-h3' : 'toc-h2';
        return `<li><a class="${cls}" href="#${esc(h.id)}" data-toc-target="${esc(h.id)}">${esc(h.textContent.trim())}</a></li>`;
      })
      .join('');
    tocBox.hidden = false;

    const linksById = new Map();
    tocList.querySelectorAll('a[data-toc-target]').forEach((a) => {
      linksById.set(a.dataset.tocTarget, a);
    });

    const setActive = (id) => {
      linksById.forEach((a, key) => {
        a.classList.toggle('is-active', key === id);
      });
    };
    setActive(headings[0].id);

    tocObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length) {
          setActive(visible[0].target.id);
        }
      },
      { rootMargin: '-72px 0px -68% 0px', threshold: 0 }
    );
    headings.forEach((h) => tocObserver.observe(h));
  };

  // --- Bookmark Toggle ---
  const initBookmark = () => {
    const btn = $('#bookmark-btn');
    if (!btn || !articleKey) return;
    const sync = () => {
      const starred = window.PerfectLibrary?.bookmarks.has(articleKey);
      btn.textContent = starred ? '★ 已收藏' : '☆ 收藏';
      btn.setAttribute('aria-pressed', String(Boolean(starred)));
    };
    sync();
    btn.addEventListener('click', () => {
      window.PerfectLibrary?.bookmarks.toggle(articleKey);
      sync();
    });
  };

  // --- Aa Typography Popover ---
  const initAaPopover = () => {
    const trigger = $('#aa-trigger');
    const pop = $('#aa-popover');
    if (!trigger || !pop) return;
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
    });
    pop.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => {
      pop.hidden = true;
    });
  };

  // --- Print / Save PDF ---
  const initPrint = () => {
    const printBtn = $('#print-btn');
    if (!printBtn) return;
    printBtn.addEventListener('click', async () => {
      if ($('#encrypted-payload') && !$('#article-content')?.dataset.decrypted) {
        alert('请先输入阅读口令解锁正文，再打印或存为 PDF。');
        return;
      }
      const orig = printBtn.textContent;
      printBtn.disabled = true;
      printBtn.textContent = '准备排版…';
      try {
        const imgs = [...document.querySelectorAll('.reading-body img')];
        imgs.forEach((img) => { img.loading = 'eager'; });
        await Promise.all(imgs.map((img) => img.decode?.().catch(() => {}) ?? Promise.resolve()));
        if (document.fonts?.ready) await document.fonts.ready;
        window.print();
      } finally {
        printBtn.disabled = false;
        printBtn.textContent = orig;
      }
    });
  };

  // --- AES-256-GCM Encrypted Paid Article Handling ---
  const initEncryptedContent = async () => {
    const payloadEl = $('#encrypted-payload');
    const contentEl = $('#article-content');
    const gateEl = $('#vault-gate');
    if (!payloadEl || !contentEl) {
      // Public article: mark read and build TOC immediately
      if (articleKey) window.PerfectLibrary?.historyRead.mark(articleKey);
      buildTOC();
      updateProgress();
      return;
    }

    let payload = null;
    try {
      payload = JSON.parse(payloadEl.textContent);
    } catch {
      contentEl.innerHTML = '<p class="vault-error">加密数据解析异常。</p>';
      return;
    }

    const renderDecrypted = async () => {
      try {
        const html = await window.PerfectLibrary?.vault.decrypt(payload);
        if (html) {
          contentEl.innerHTML = html;
          contentEl.dataset.decrypted = 'true';
          if (gateEl) gateEl.hidden = true;
          if (articleKey) window.PerfectLibrary?.historyRead.mark(articleKey);
          buildTOC();
          updateProgress();
          return true;
        }
      } catch {}
      contentEl.innerHTML = '';
      delete contentEl.dataset.decrypted;
      if (gateEl) gateEl.hidden = false;
      if ($('#reader-toc-box')) $('#reader-toc-box').hidden = true;
      return false;
    };

    const ok = await renderDecrypted();
    if (!ok && gateEl) {
      gateEl.hidden = false;
    }

    const inlineForm = $('#inline-vault-form');
    inlineForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = $('#inline-vault-input');
      const rem = $('#inline-vault-rem')?.checked ?? true;
      const err = $('#inline-vault-err');
      const btn = $('#inline-vault-btn');
      if (err) err.hidden = true;
      if (btn) {
        btn.disabled = true;
        btn.textContent = '正在解锁…';
      }
      try {
        await window.PerfectLibrary?.vault.unlock(inp.value, rem ? 30 : 0);
        inp.value = '';
        await renderDecrypted();
      } catch (ex) {
        if (err) {
          err.textContent = ex.message || '口令错误，请重试';
          err.hidden = false;
        }
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = '解锁全文';
        }
      }
    });

    window.addEventListener('pl:vault-changed', () => {
      renderDecrypted();
    });
  };

  document.addEventListener('DOMContentLoaded', () => {
    initBookmark();
    initAaPopover();
    initPrint();
    initEncryptedContent();
  });
})();
