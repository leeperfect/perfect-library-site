/* ==========================================================================
   Perfect Library · Shared Runtime (app.js)
   - Theme, Font Size, Font Family & Measure preferences
   - WebCrypto PBKDF2-SHA256 + AES-256-GCM Private Vault (30-day local cache)
   - Bookmarks & Read Progress tracking
   - Instant Global Command Search (⌘K / /)
   ========================================================================== */
(() => {
  const STORAGE_KEYS = {
    theme: 'pl_theme',
    size: 'pl_size',
    font: 'pl_font',
    width: 'pl_width',
    mode: 'pl_lang_mode',
    vault: 'pl_vault_session_v1',
    bookmarks: 'pl_bookmarks_v1',
    read: 'pl_read_v1',
  };

  const root = document.documentElement;
  const siteRoot = document.body?.dataset?.root || './';

  const joinRoot = (rel) => {
    const base = siteRoot.endsWith('/') ? siteRoot : siteRoot + '/';
    return base + rel.replace(/^\//, '');
  };

  // --- Preferences ---
  const prefs = {
    get(k, fallback) {
      try { return localStorage.getItem(STORAGE_KEYS[k]) || fallback; } catch { return fallback; }
    },
    set(k, val) {
      try { localStorage.setItem(STORAGE_KEYS[k], val); } catch {}
      this.apply();
    },
    apply() {
      root.dataset.theme = this.get('theme', 'paper');
      root.dataset.size = this.get('size', 'md');
      root.dataset.font = this.get('font', 'serif');
      root.dataset.width = this.get('width', 'normal');
      document.querySelectorAll('[data-pref-key]').forEach((btn) => {
        const k = btn.dataset.prefKey;
        const v = btn.dataset.prefVal;
        btn.setAttribute('aria-pressed', String(this.get(k, '') === v));
      });
    },
  };
  prefs.apply();

  // --- Bookmarks & Read State ---
  const readSet = (storageKey) => {
    try { return new Set(JSON.parse(localStorage.getItem(storageKey) || '[]')); }
    catch { return new Set(); }
  };
  const writeSet = (storageKey, s) => {
    try { localStorage.setItem(storageKey, JSON.stringify([...s])); } catch {}
  };

  const bookmarks = {
    has(id) { return readSet(STORAGE_KEYS.bookmarks).has(String(id)); },
    toggle(id) {
      const s = readSet(STORAGE_KEYS.bookmarks);
      const k = String(id);
      if (s.has(k)) s.delete(k); else s.add(k);
      writeSet(STORAGE_KEYS.bookmarks, s);
      return s.has(k);
    },
    all() { return readSet(STORAGE_KEYS.bookmarks); },
  };

  const historyRead = {
    has(id) { return readSet(STORAGE_KEYS.read).has(String(id)); },
    mark(id) {
      if (!id) return;
      const s = readSet(STORAGE_KEYS.read);
      s.add(String(id));
      writeSet(STORAGE_KEYS.read, s);
    },
    all() { return readSet(STORAGE_KEYS.read); },
  };

  // --- WebCrypto AES-256-GCM Vault ---
  const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bytesToB64 = (bytes) => {
    let bin = '';
    const arr = new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  };

  let cachedCryptoKey = null;
  let vaultMetaPromise = null;

  const getVaultMeta = () => {
    vaultMetaPromise ??= fetch(joinRoot('assets/vault-meta.json')).then((r) => {
      if (!r.ok) throw new Error('无法读取加密元数据');
      return r.json();
    });
    return vaultMetaPromise;
  };

  const importRawAesKey = (rawBytes) =>
    crypto.subtle.importKey('raw', rawBytes, { name: 'AES-GCM' }, true, ['decrypt']);

  const decryptPayloadWithKey = async (key, payload) => {
    const iv = b64ToBytes(payload.iv);
    const ct = b64ToBytes(payload.ct);
    const params = { name: 'AES-GCM', iv };
    if (payload.aad) {
      params.additionalData = new TextEncoder().encode(payload.aad);
    }
    const plainBuf = await crypto.subtle.decrypt(params, key, ct);
    return new TextDecoder().decode(plainBuf);
  };

  const vault = {
    isUnlockedSync() {
      if (cachedCryptoKey) return true;
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.vault) || 'null');
        return Boolean(raw && raw.key && raw.exp > Date.now());
      } catch {
        return false;
      }
    },

    async getKey() {
      if (cachedCryptoKey) return cachedCryptoKey;
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.vault) || 'null');
        if (!raw || !raw.key || raw.exp <= Date.now()) {
          localStorage.removeItem(STORAGE_KEYS.vault);
          return null;
        }
        const meta = await getVaultMeta();
        if (raw.salt !== meta.salt) {
          localStorage.removeItem(STORAGE_KEYS.vault);
          return null;
        }
        const key = await importRawAesKey(b64ToBytes(raw.key));
        await decryptPayloadWithKey(key, meta.verifier);
        cachedCryptoKey = key;
        return key;
      } catch {
        try { localStorage.removeItem(STORAGE_KEYS.vault); } catch {}
        cachedCryptoKey = null;
        return null;
      }
    },

    async unlock(passphrase, rememberDays = 30) {
      const clean = String(passphrase || '').trim();
      if (!clean) throw new Error('请输入阅读口令');
      const meta = await getVaultMeta();
      const baseKey = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(clean),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const bits = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: b64ToBytes(meta.salt),
          iterations: meta.iterations || 210000,
          hash: 'SHA-256',
        },
        baseKey,
        256
      );
      const key = await importRawAesKey(bits);
      // Verify against known verifier tag
      try {
        const check = JSON.parse(await decryptPayloadWithKey(key, meta.verifier));
        if (!check?.ok) throw new Error('invalid');
      } catch {
        throw new Error('口令不正确，请核对后重试');
      }
      cachedCryptoKey = key;
      if (rememberDays > 0) {
        try {
          localStorage.setItem(
            STORAGE_KEYS.vault,
            JSON.stringify({
              key: bytesToB64(bits),
              salt: meta.salt,
              exp: Date.now() + rememberDays * 86400 * 1000,
            })
          );
        } catch {}
      }
      this.syncBadges();
      window.dispatchEvent(new CustomEvent('pl:vault-changed', { detail: { unlocked: true } }));
      return key;
    },

    lock() {
      cachedCryptoKey = null;
      try { localStorage.removeItem(STORAGE_KEYS.vault); } catch {}
      this.syncBadges();
      window.dispatchEvent(new CustomEvent('pl:vault-changed', { detail: { unlocked: false } }));
    },

    async decrypt(payload) {
      const key = await this.getKey();
      if (!key) return null;
      return decryptPayloadWithKey(key, payload);
    },

    syncBadges() {
      const unlocked = this.isUnlockedSync();
      document.querySelectorAll('[data-vault-trigger]').forEach((btn) => {
        btn.dataset.vault = unlocked ? 'unlocked' : 'locked';
        btn.innerHTML = unlocked ? '🔓 私密已解锁' : '🔒 解锁私密馆藏';
        btn.title = unlocked ? '点击可锁定并清除本机口令缓存' : '输入阅读口令解锁付费与私密馆藏';
      });
    },
  };

  // --- Global Vault Modal ---
  const openVaultModal = () => {
    if (vault.isUnlockedSync()) {
      if (confirm('当前浏览器已解锁私密馆藏。是否立即锁定并清除本机缓存？')) {
        vault.lock();
      }
      return;
    }
    let modal = document.querySelector('#pl-vault-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'pl-vault-modal';
      modal.className = 'modal-backdrop';
      modal.innerHTML = `
        <div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="vault-modal-title" style="max-width:460px;padding:28px">
          <p class="folio-eyebrow" style="margin-bottom:8px">PRIVATE VAULT · 私密馆藏</p>
          <h2 id="vault-modal-title" style="font-family:var(--font-serif);margin:0 0 10px;font-size:22px">解锁付费专刊与私密笔记</h2>
          <p style="font-size:14px;line-height:1.65;color:var(--ink-secondary);margin:0 0 18px">公开文章可直接免费阅读；19 篇付费订阅全文与 31 份随文课件经 AES-256-GCM 加密保护，请输入个人阅读口令解锁。</p>
          <form id="vault-modal-form" class="vault-form">
            <input id="vault-modal-input" class="vault-input" type="password" autocomplete="current-password" placeholder="输入阅读口令…" required>
            <label class="vault-remember"><input id="vault-modal-rem" type="checkbox" checked> 在当前浏览器记住 30 天</label>
            <p id="vault-modal-err" class="vault-error" hidden></p>
            <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:6px">
              <button type="button" class="btn btn-ghost" data-close-vault>取消</button>
              <button type="submit" class="btn btn-accent" id="vault-modal-submit">验证并解锁</button>
            </div>
          </form>
        </div>`;
      document.body.appendChild(modal);
      modal.addEventListener('click', (e) => {
        if (e.target === modal || e.target.closest('[data-close-vault]')) modal.hidden = true;
      });
      modal.querySelector('#vault-modal-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = modal.querySelector('#vault-modal-input');
        const err = modal.querySelector('#vault-modal-err');
        const btn = modal.querySelector('#vault-modal-submit');
        const rem = modal.querySelector('#vault-modal-rem').checked;
        err.hidden = true;
        btn.disabled = true;
        btn.textContent = '正在派生密钥…';
        try {
          await vault.unlock(input.value, rem ? 30 : 0);
          input.value = '';
          modal.hidden = true;
        } catch (ex) {
          err.textContent = ex.message || '口令验证失败';
          err.hidden = false;
        } finally {
          btn.disabled = false;
          btn.textContent = '验证并解锁';
        }
      });
    }
    modal.hidden = false;
    setTimeout(() => modal.querySelector('#vault-modal-input')?.focus(), 10);
  };

  // --- Instant Command Palette Search (⌘K) ---
  let globalCatalogPromise = null;
  const openCommandSearch = async () => {
    let modal = document.querySelector('#pl-cmd-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'pl-cmd-modal';
      modal.className = 'modal-backdrop';
      modal.innerHTML = `
        <div class="modal-panel" role="dialog" aria-modal="true" aria-label="全局检索">
          <div class="cmd-input-wrap">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4.5 4.5"/></svg>
            <input id="pl-cmd-input" type="search" placeholder="跨专题检索全部文章、中文译名、英文原题与读书笔记…">
            <button type="button" class="kbd-hint" data-close-cmd>ESC</button>
          </div>
          <div id="pl-cmd-results" class="cmd-results"></div>
        </div>`;
      document.body.appendChild(modal);
      modal.addEventListener('click', (e) => {
        if (e.target === modal || e.target.closest('[data-close-cmd]')) modal.hidden = true;
      });
    }
    modal.hidden = false;
    const input = modal.querySelector('#pl-cmd-input');
    const resultsEl = modal.querySelector('#pl-cmd-results');
    input.focus();

    globalCatalogPromise ??= fetch(joinRoot('assets/catalog-all.json')).then((r) => r.json());
    let items = [];
    try {
      const data = await globalCatalogPromise;
      items = data.items || [];
    } catch {
      resultsEl.innerHTML = '<p style="padding:16px;color:var(--ink-muted);font-size:13px">索引加载失败，请稍后重试。</p>';
      return;
    }

    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const unlocked = vault.isUnlockedSync();
    const prefMode = prefs.get('mode', 'zh');

    const renderList = () => {
      const q = input.value.trim().toLowerCase();
      const terms = q.split(/\s+/).filter(Boolean);
      const matched = (terms.length
        ? items.filter((it) => terms.every((t) => `${it.title_zh || ''} ${it.title || ''} ${it.topic || ''} ${it.collection_title || ''}`.toLowerCase().includes(t)))
        : items.slice(0, 20)
      ).slice(0, 40);

      if (!matched.length) {
        resultsEl.innerHTML = '<p style="padding:22px;text-align:center;color:var(--ink-muted);font-size:14px">未找到匹配篇目</p>';
        return;
      }
      resultsEl.innerHTML = matched
        .map((it) => {
          const href = joinRoot((it.paths && it.paths[prefMode]) || it.path);
          const lockIcon = it.locked ? (unlocked ? '🔓 ' : '🔒 ') : '';
          return `<a class="cmd-item" href="${esc(href)}">
            <div style="min-width:0">
              <div class="cmd-item-title">${lockIcon}${esc(it.title_zh || it.title)}</div>
              ${it.title && it.title_zh ? `<span class="cmd-item-sub">${esc(it.title)}</span>` : ''}
            </div>
            <span class="cmd-item-tag">${esc(it.collection_title)} · ${esc(it.date || '')}</span>
          </a>`;
        })
        .join('');
    };

    input.oninput = renderList;
    renderList();
  };

  // --- Wire Global Listeners ---
  document.addEventListener('DOMContentLoaded', () => {
    prefs.apply();
    vault.syncBadges();
    // Async verify cached key
    vault.getKey().then(() => vault.syncBadges());

    document.querySelectorAll('[data-vault-trigger]').forEach((btn) =>
      btn.addEventListener('click', openVaultModal)
    );
    document.querySelectorAll('[data-search-trigger]').forEach((btn) =>
      btn.addEventListener('click', openCommandSearch)
    );
    document.querySelectorAll('[data-theme-cycle]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const order = ['paper', 'sepia', 'dark'];
        const cur = prefs.get('theme', 'paper');
        const next = order[(order.indexOf(cur) + 1) % order.length];
        prefs.set('theme', next);
        const labels = { paper: '☀ 暖纸', sepia: '◐ 羊皮', dark: '☾ 夜读' };
        btn.textContent = labels[next];
      })
    );
    const themeBtn = document.querySelector('[data-theme-cycle]');
    if (themeBtn) {
      const labels = { paper: '☀ 暖纸', sepia: '◐ 羊皮', dark: '☾ 夜读' };
      themeBtn.textContent = labels[prefs.get('theme', 'paper')] || '☀ 暖纸';
    }

    document.querySelectorAll('[data-pref-key]').forEach((btn) =>
      btn.addEventListener('click', () => prefs.set(btn.dataset.prefKey, btn.dataset.prefVal))
    );
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCommandSearch();
    } else if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop, .aa-popover').forEach((el) => {
        el.hidden = true;
      });
    }
  });

  window.PerfectLibrary = {
    prefs,
    vault,
    bookmarks,
    historyRead,
    joinRoot,
    openVaultModal,
    openCommandSearch,
  };
})();
