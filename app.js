(function () {
  const CATALOG = (window.ETH_CATALOG || []).slice().sort((a, b) => a.num - b.num);
  const STATS = window.ETH_STATS || { total_books: 88, full_text_books: 72, synoptic_books: 16, total_chapters: 1524, total_verses: 37849, total_words: 889668 };
  const CONNECTIONS = window.ETH_CONNECTIONS || [];
  const PLAN30 = window.ETH_PLAN30 || [];
  const PDFS = window.ETH_PDFS || [];

  const bookCache = {};
  let searchIndexCache = null;
  let searchIndexPromise = null;
  let deepScanAbort = 0;

  const STORE_KEYS = {
    theme: 'eth88_theme',
    size: 'eth88_size',
    lh: 'eth88_lh',
    favs: 'eth88_favs',
    plan: 'eth88_plan',
    onboarded: 'eth88_onboarded'
  };

  const state = {
    tab: 'biblioteca',
    filter: 'todos',
    query: '',
    activeBookId: null,
    activeChapId: null,
    highlightTerm: '',
    inBookQuery: '',
    loadingBook: false,
    deepResults: null,
    deepScanning: false,
    deepProgress: 0,
    theme: localStorage.getItem(STORE_KEYS.theme) || 'pergamino',
    fontSize: parseInt(localStorage.getItem(STORE_KEYS.size) || '18', 10),
    lineHeight: parseFloat(localStorage.getItem(STORE_KEYS.lh) || '1.78'),
    favs: JSON.parse(localStorage.getItem(STORE_KEYS.favs) || '[]'),
    planDone: JSON.parse(localStorage.getItem(STORE_KEYS.plan) || '[]'),
    obStep: 0
  };

  const root = document.getElementById('app-root');
  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('search-clear');

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('es-ES');
  }

  function applyPrefs() {
    document.documentElement.setAttribute('data-theme', state.theme);
    document.documentElement.style.setProperty('--reader-size', state.fontSize + 'px');
    document.documentElement.style.setProperty('--reader-lh', String(state.lineHeight));
    const labels = { pergamino: ['☀', 'Pergamino'], claro: ['◐', 'Claro'], oscuro: ['☾', 'Oscuro'] };
    const [ic, lb] = labels[state.theme] || labels.pergamino;
    const icEl = document.getElementById('theme-icon');
    const lbEl = document.getElementById('theme-label');
    if (icEl) icEl.textContent = ic;
    if (lbEl) lbEl.textContent = lb;
    localStorage.setItem(STORE_KEYS.theme, state.theme);
    localStorage.setItem(STORE_KEYS.size, String(state.fontSize));
    localStorage.setItem(STORE_KEYS.lh, String(state.lineHeight));
  }

  function updateBadges() {
    const fb = document.getElementById('fav-count-badge');
    const pb = document.getElementById('plan-count-badge');
    if (fb) fb.textContent = String(state.favs.length);
    if (pb) pb.textContent = `${state.planDone.length}/30`;
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function highlightText(text, term) {
    const safe = escHtml(text);
    if (!term || term.trim().length < 2) return safe;
    const escaped = term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(${escaped})`, 'gi');
    return safe.replace(rx, '<mark class="hl">$1</mark>');
  }

  function normalize(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  async function loadBook(bookId) {
    if (bookCache[bookId]) return bookCache[bookId];
    const resp = await fetch(`books/${encodeURIComponent(bookId)}.json`);
    if (!resp.ok) throw new Error('No se pudo cargar el libro');
    const data = await resp.json();
    bookCache[bookId] = data;
    return data;
  }

  async function loadSearchIndex() {
    if (searchIndexCache) return searchIndexCache;
    if (!searchIndexPromise) {
      searchIndexPromise = fetch('search-index.json')
        .then(r => r.ok ? r.json() : {})
        .then(d => { searchIndexCache = d; return d; })
        .catch(() => ({}));
    }
    return searchIndexPromise;
  }

  async function runInstantSearch(q) {
    const nq = normalize(q).trim();
    if (!nq) return [];
    const idx = await loadSearchIndex();
    const results = [];
    const seen = new Set();

    // 1. Exact or prefix/substring match against pre-built inverted index of all 88 books
    const keys = Object.keys(idx);
    const matchingKeys = keys.filter(k => k === nq || k.startsWith(nq) || nq.includes(k));
    // Prefer exact key first
    matchingKeys.sort((a, b) => (a === nq ? -1 : b === nq ? 1 : a.length - b.length));
    for (const k of matchingKeys) {
      for (const hit of idx[k]) {
        const [bnum, bid, btitle, cid, ctitle, vn, snip] = hit;
        const uniq = `${bid}::${cid}`;
        if (seen.has(uniq)) continue;
        // If multi-word or exact filter, prefer snippet containing full nq when exact match exists
        if (matchingKeys[0] !== nq && !normalize(snip).includes(nq) && !normalize(btitle).includes(nq)) continue;
        seen.add(uniq);
        results.push({
          bookId: bid, bookTitle: btitle, bookNum: bnum,
          chapId: cid, chapTitle: ctitle,
          ref: `${btitle} · v. ${vn}`, snippet: snip
        });
        if (results.length >= 40) break;
      }
      if (results.length >= 40) break;
    }

    // 2. Match any already-cached books' full chapters in memory
    for (const bid of Object.keys(bookCache)) {
      const bk = bookCache[bid];
      for (const ch of bk.chapters) {
        const uniq = `${bid}::${ch.id}`;
        if (seen.has(uniq)) continue;
        const hitV = ch.verses.find(([, vt]) => normalize(vt).includes(nq));
        if (hitV) {
          seen.add(uniq);
          results.push({
            bookId: bid, bookTitle: bk.title, bookNum: bk.num,
            chapId: ch.id, chapTitle: ch.title,
            ref: `${bk.title} · v. ${hitV[0]}`,
            snippet: hitV[1].length > 210 ? hitV[1].slice(0, 207) + '…' : hitV[1]
          });
          if (results.length >= 45) break;
        }
      }
    }

    // 3. Match catalog metadata (book titles, ge'ez names, summaries)
    const orderedCat = [...CATALOG].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || a.num - b.num);
    for (const b of orderedCat) {
      if (normalize(b.title).includes(nq) || normalize(b.summary).includes(nq) || normalize(b.geez).includes(nq)) {
        const uniq = `${b.id}::c1`;
        if (!seen.has(uniq)) {
          seen.add(uniq);
          results.push({
            bookId: b.id, bookTitle: b.title, bookNum: b.num,
            chapId: 'c1', chapTitle: `${b.title} (${b.chapterCount} caps.)`,
            ref: `Libro #${b.num} · ${b.geez}`, snippet: b.summary
          });
        }
      }
    }
    return results;
  }

  async function runDeepScanAll88(q) {
    const nq = normalize(q).trim();
    if (!nq || nq.length < 2) return;
    const scanId = ++deepScanAbort;
    state.deepScanning = true;
    state.deepProgress = 0;
    state.deepResults = [];
    render();

    const ordered = [...CATALOG].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (b.exclusive ? 1 : 0) - (a.exclusive ? 1 : 0) || a.num - b.num);
    const hits = [];
    const batchSize = 10;
    for (let i = 0; i < ordered.length; i += batchSize) {
      if (scanId !== deepScanAbort) return;
      const slice = ordered.slice(i, i + batchSize);
      await Promise.all(slice.map(async (meta) => {
        try {
          const bk = await loadBook(meta.id);
          for (const ch of bk.chapters) {
            const hitV = ch.verses.find(([, vt]) => normalize(vt).includes(nq));
            if (hitV) {
              hits.push({
                bookId: bk.id, bookTitle: bk.title, bookNum: bk.num,
                chapId: ch.id, chapTitle: ch.title,
                ref: `${bk.title} · v. ${hitV[0]}`,
                snippet: hitV[1].length > 220 ? hitV[1].slice(0, 217) + '…' : hitV[1]
              });
              if (hits.length >= 80) break;
            }
          }
        } catch (_) {}
      }));
      state.deepProgress = Math.min(ordered.length, i + batchSize);
      state.deepResults = hits.slice(0, 60);
      if (scanId === deepScanAbort) render();
      if (hits.length >= 60) break;
    }
    if (scanId === deepScanAbort) {
      state.deepScanning = false;
      state.deepProgress = ordered.length;
      render();
    }
  }

  function setNavActive(tab) {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab && !state.activeBookId);
    });
  }

  async function openBook(bookId, chapId, hlTerm) {
    const meta = CATALOG.find(b => b.id === bookId);
    if (!meta) return;
    state.activeBookId = meta.id;
    state.activeChapId = chapId || null;
    state.highlightTerm = hlTerm || '';
    state.inBookQuery = '';
    setNavActive('');
    if (!bookCache[bookId]) {
      state.loadingBook = true;
      render();
      try {
        await loadBook(bookId);
      } catch (err) {
        state.loadingBook = false;
        root.innerHTML = `<div class="reading-paper" style="text-align:center;padding:32px;">
          <h3 class="font-display">No pudimos cargar el libro</h3>
          <p style="color:var(--ink-soft);">Comprueba tu conexión a internet e inténtalo de nuevo.</p>
          <button class="btn-primary" id="btn-retry-bk">Reintentar</button>
        </div>`;
        document.getElementById('btn-retry-bk').onclick = () => openBook(bookId, chapId, hlTerm);
        return;
      }
      state.loadingBook = false;
    }
    const bk = bookCache[bookId];
    if (!state.activeChapId || !bk.chapters.some(c => c.id === state.activeChapId)) {
      state.activeChapId = bk.chapters[0].id;
    }
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function renderSearchView() {
    const q = state.query.trim();
    const res = state.deepResults !== null ? state.deepResults : await runInstantSearch(q);
    if (state.query.trim() !== q) return; // stale async
    let html = `
      <div class="search-results-head" style="flex-wrap:wrap;gap:8px;">
        <div>
          <strong>${res.length} pasajes encontrados</strong> para «${escHtml(q)}»
          ${state.deepScanning ? `<span style="margin-left:8px;color:var(--burgundy);font-weight:700;">Buscando en ${state.deepProgress}/88 libros...</span>` : ''}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${!state.deepScanning && state.deepResults === null ? `<button class="btn-gold" style="padding:6px 12px;font-size:13px;" id="btn-deep-scan">⌕ Buscar en los ${fmtNum(STATS.total_verses)} versículos</button>` : ''}
          <button class="btn-outline" style="padding:6px 12px;font-size:13px;" id="btn-clear-res">Volver al catálogo</button>
        </div>
      </div>
    `;
    if (!res.length && !state.deepScanning) {
      html += `<div class="reading-paper" style="text-align:center;padding:30px;">
        <h3 class="font-display" style="font-size:26px;margin:0 0 8px;">¿Palabra poco común?</h3>
        <p style="color:var(--ink-soft);margin-bottom:14px;">Pulsa el botón para explorar en tiempo real los <strong>${fmtNum(STATS.total_verses)} versículos</strong> completos de los 88 libros.</p>
        <button class="btn-gold" id="btn-deep-scan-empty">⌕ Explorar los 88 libros completos por «${escHtml(q)}»</button>
      </div>`;
    } else {
      for (const r of res) {
        html += `
          <div class="search-result-card" data-open-book="${r.bookId}" data-open-chap="${r.chapId}">
            <div class="sr-meta">Libro #${r.bookNum} · ${escHtml(r.ref)}</div>
            <h4 class="sr-title">${highlightText(r.chapTitle, q)}</h4>
            <p class="sr-snippet">${highlightText(r.snippet, q)}</p>
          </div>
        `;
      }
    }
    root.innerHTML = html;
    const clr = document.getElementById('btn-clear-res');
    if (clr) clr.onclick = () => {
      deepScanAbort++;
      state.query = ''; state.deepResults = null; state.deepScanning = false;
      searchInput.value = ''; searchClear.classList.remove('show');
      render();
    };
    const ds1 = document.getElementById('btn-deep-scan');
    if (ds1) ds1.onclick = () => runDeepScanAll88(q);
    const ds2 = document.getElementById('btn-deep-scan-empty');
    if (ds2) ds2.onclick = () => runDeepScanAll88(q);
    root.querySelectorAll('[data-open-book]').forEach(el => {
      el.onclick = () => openBook(el.dataset.openBook, el.dataset.openChap, q);
    });
  }

  function renderBiblioteca() {
    const counts = {
      todos: CATALOG.length,
      exclusivos: CATALOG.filter(b => b.exclusive).length,
      AT: CATALOG.filter(b => b.group === 'AT').length,
      NT: CATALOG.filter(b => b.group === 'NT').length,
      TEXTOS: CATALOG.filter(b => b.group === 'TEXTOS').length
    };

    let filtered = CATALOG;
    if (state.filter === 'exclusivos') filtered = CATALOG.filter(b => b.exclusive);
    else if (state.filter === 'AT') filtered = CATALOG.filter(b => b.group === 'AT');
    else if (state.filter === 'NT') filtered = CATALOG.filter(b => b.group === 'NT');
    else if (state.filter === 'TEXTOS') filtered = CATALOG.filter(b => b.group === 'TEXTOS');

    const ordered = state.filter === 'todos'
      ? [...filtered.filter(b => b.featured), ...filtered.filter(b => !b.featured)]
      : filtered;

    let html = `
      <div class="hero-banner">
        <div class="hero-eyebrow">~ ETHIOPICA · CANON DE LOS 88 LIBROS EN ESPAÑOL ~</div>
        <h2>Biblioteca Interactiva Completa · ${fmtNum(STATS.total_chapters)} Capítulos</h2>
        <p>Lee y busca en español sobre <strong>${fmtNum(STATS.total_verses)} versículos</strong> (más de ${fmtNum(STATS.total_words)} palabras): <strong>${STATS.full_text_books} libros con texto íntegro</strong> capítulo por capítulo (los 66 canónicos, deuterocanónicos completos, <strong>1 Enoc · 108 caps.</strong>, <strong>Jubileos · 50 caps.</strong>, 4 Baruc, 4 Esdras, Salmo 151 y Manasés) y <strong>${STATS.synoptic_books || (88 - STATS.full_text_books)} obras antiguas en edición comentada y sinóptica</strong> (incluyendo La Ascensión de Isaías, 1–3 Meqabyan y textos apostólicos en ge'ez).</p>
        <div class="hero-stats">
          <div class="hero-stat"><strong>${STATS.full_text_books}</strong> Libros íntegros</div>
          <div class="hero-stat"><strong>${STATS.synoptic_books || (88 - STATS.full_text_books)}</strong> Comentados / sinópticos</div>
          <div class="hero-stat"><strong>${fmtNum(STATS.total_chapters)}</strong> Capítulos</div>
          <div class="hero-stat"><strong>${fmtNum(STATS.total_verses)}</strong> Versículos</div>
          <div class="hero-stat"><strong>8 PDFs</strong> A4 y Carta</div>
        </div>
      </div>

      <div class="filter-row">
        <button class="filter-pill ${state.filter === 'todos' ? 'active' : ''}" data-filter="todos">Todos los Libros (${counts.todos})</button>
        <button class="filter-pill ${state.filter === 'exclusivos' ? 'active' : ''}" data-filter="exclusivos">★ Exclusivos Etíopes (${counts.exclusivos})</button>
        <button class="filter-pill ${state.filter === 'AT' ? 'active' : ''}" data-filter="AT">Antiguo Testamento (${counts.AT})</button>
        <button class="filter-pill ${state.filter === 'NT' ? 'active' : ''}" data-filter="NT">Nuevo Testamento (${counts.NT})</button>
        <button class="filter-pill ${state.filter === 'TEXTOS' ? 'active' : ''}" data-filter="TEXTOS">Textos Antiguos (${counts.TEXTOS})</button>
      </div>

      <div class="section-head">
        <h3>${state.filter === 'todos' ? 'Libros Exclusivos Destacados y Catálogo Completo' : 'Libros en esta sección'}</h3>
        <span>Mostrando ${ordered.length} de 88 libros</span>
      </div>

      <div class="books-grid">
    `;

    for (const b of ordered) {
      html += `
        <article class="book-card ${b.featured ? 'featured' : ''}" data-book="${b.id}">
          <div class="book-top">
            <span class="book-num">LIBRO ${String(b.num).padStart(2, '0')}</span>
            <span class="book-badge ${b.exclusive ? 'excl' : ''}">${escHtml(b.badge)}</span>
          </div>
          <h4 class="book-title">${escHtml(b.title)}</h4>
          <div class="book-geez">${escHtml(b.geez)} · ${fmtNum(b.verseCount)} versículos</div>
          <p class="book-desc">${escHtml(b.summary)}</p>
          <div class="book-foot">
            <span>${b.chapterCount} ${b.chapterCount === 1 ? 'capítulo' : 'capítulos'} · ${b.fullText ? 'Texto íntegro' : 'Edición comentada'}</span>
            <span>Leer libro →</span>
          </div>
        </article>
      `;
    }
    html += `</div>`;
    root.innerHTML = html;

    root.querySelectorAll('[data-filter]').forEach(btn => {
      btn.onclick = () => { state.filter = btn.dataset.filter; render(); };
    });
    root.querySelectorAll('[data-book]').forEach(card => {
      card.onclick = () => openBook(card.dataset.book);
    });
  }

  function renderReader() {
    if (state.loadingBook) {
      root.innerHTML = `<div class="reader-shell"><div class="reading-paper" style="text-align:center;padding:44px;">
        <div style="font-size:13px;letter-spacing:1.4px;text-transform:uppercase;color:var(--gold);font-weight:700;">CARGANDO MANUSCRITO...</div>
        <h3 class="font-display" style="font-size:28px;margin:8px 0;">Abriendo texto completo capítulo por capítulo</h3>
      </div></div>`;
      return;
    }
    const book = bookCache[state.activeBookId];
    if (!book) { state.activeBookId = null; render(); return; }
    const chapIdx = Math.max(0, book.chapters.findIndex(c => c.id === state.activeChapId));
    const chap = book.chapters[chapIdx] || book.chapters[0];
    const favKey = `${book.id}::${chap.id}`;
    const existingFav = state.favs.find(f => f.key === favKey);

    // Optional in-book instant search results
    let inBookMatchesHtml = '';
    const ibq = normalize(state.inBookQuery).trim();
    if (ibq.length >= 2) {
      const mList = [];
      for (const c of book.chapters) {
        for (const [vn, vt] of c.verses) {
          if (normalize(vt).includes(ibq)) {
            mList.push({ cid: c.id, ctitle: c.title, vn, vt });
            if (mList.length >= 25) break;
          }
        }
        if (mList.length >= 25) break;
      }
      inBookMatchesHtml = `
        <div class="note-box" style="margin:0 0 12px;border-color:var(--gold);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:13px;">${mList.length} resultados en ${escHtml(book.title)} para «${escHtml(state.inBookQuery)}»</strong>
            <button class="btn-outline" style="padding:3px 9px;font-size:12px;" id="btn-clear-ibq">Cerrar</button>
          </div>
          ${mList.length ? mList.map(m => `
            <div style="padding:7px 9px;border-bottom:1px solid var(--border);cursor:pointer;font-size:13.5px;" data-jump-ib="${m.cid}">
              <strong style="color:var(--gold);">${escHtml(m.ctitle)} · v.${escHtml(m.vn)}:</strong> ${highlightText(m.vt.length > 165 ? m.vt.slice(0, 162) + '…' : m.vt, state.inBookQuery)}
            </div>
          `).join('') : '<div style="font-size:13.5px;color:var(--ink-soft);">Sin coincidencias en este libro.</div>'}
        </div>
      `;
    }

    // Build chapter selector (compact pills for <=10 chapters, grouped select + prev/next for >10 chapters)
    let chapNavHtml = '';
    if (book.chapters.length <= 10) {
      chapNavHtml = `
        <div class="chapter-tabs">
          ${book.chapters.map((c, idx) => `
            <button class="chap-pill ${c.id === chap.id ? 'active' : ''}" data-chap="${c.id}">
              ${escHtml(c.label || ('Cap. ' + (idx + 1)))}
            </button>
          `).join('')}
        </div>
      `;
    } else {
      chapNavHtml = `
        <div class="chap-nav-bar">
          <button class="ctrl-btn" id="btn-top-prev" ${chapIdx === 0 ? 'disabled style="opacity:0.45;"' : ''}>← Ant.</button>
          <select class="chap-select" id="chap-select" aria-label="Elegir capítulo">
            ${book.chapters.map(c => `<option value="${c.id}" ${c.id === chap.id ? 'selected' : ''}>${escHtml(c.title)} (${c.verses.length} vv.)</option>`).join('')}
          </select>
          <button class="ctrl-btn" id="btn-top-next" ${chapIdx >= book.chapters.length - 1 ? 'disabled style="opacity:0.45;"' : ''}>Sig. →</button>
        </div>
      `;
    }

    const activeHL = state.inBookQuery.trim().length >= 2 ? state.inBookQuery : state.highlightTerm;

    let html = `
      <div class="reader-shell">
        <button class="reader-back" id="btn-back-lib">← Volver a la Biblioteca de 88 Libros</button>

        <div class="reader-header">
          <div class="eyebrow">LIBRO ${String(book.num).padStart(2, '0')} · ${book.chapterCount} CAPÍTULOS · ${fmtNum(book.verseCount)} VERSÍCULOS</div>
          <h2>${escHtml(book.title)}</h2>
          <div class="sub">Nombre tradicional en ge'ez: ${escHtml(book.geez)} · ${escHtml(book.era)}</div>
          <div class="source-pill">✦ ${escHtml(book.source)}</div>
        </div>

        <div class="reader-toolbar">
          <div class="ctrl-group" aria-label="Tema">
            <button class="ctrl-btn ${state.theme === 'pergamino' ? 'active' : ''}" data-set-theme="pergamino">Pergamino</button>
            <button class="ctrl-btn ${state.theme === 'claro' ? 'active' : ''}" data-set-theme="claro">Claro</button>
            <button class="ctrl-btn ${state.theme === 'oscuro' ? 'active' : ''}" data-set-theme="oscuro">Oscuro</button>
          </div>
          <div class="ctrl-group" aria-label="Tipografía">
            <button class="ctrl-btn" id="btn-font-dec" title="Reducir letra">A−</button>
            <span style="font-size:12px;font-weight:700;min-width:34px;text-align:center;">${state.fontSize}px</span>
            <button class="ctrl-btn" id="btn-font-inc" title="Aumentar letra">A+</button>
            <button class="ctrl-btn" id="btn-lh" title="Interlineado">≡</button>
          </div>
          <div class="ctrl-group">
            <button class="ctrl-btn ${existingFav ? 'fav-active' : ''}" id="btn-toggle-fav">
              ${existingFav ? '★ En Favoritos' : '☆ Guardar Favorito'}
            </button>
          </div>
        </div>

        <div class="inbook-search">
          <input id="inbook-input" type="search" value="${escHtml(state.inBookQuery)}" placeholder="Buscar cualquier palabra dentro de ${escHtml(book.title)} (${book.chapterCount} caps.)..." />
          <button class="btn-outline" id="btn-inbook-go" style="padding:7px 12px;font-size:13px;">Buscar</button>
        </div>
        ${inBookMatchesHtml}

        ${chapNavHtml}

        <article class="reading-paper">
          <div class="reading-section-label">${escHtml(chap.section)}</div>
          <h3 class="reading-chapter-title">${highlightText(chap.title, activeHL)}</h3>
          ${chap.verses.map(([vn, vt]) => `
            <p class="verse-p"><span class="verse-num">${escHtml(vn)}</span>${highlightText(vt, activeHL)}</p>
          `).join('')}

          <div class="hist-note">
            <div class="hist-note-title">✦ Nota Histórica y Contexto Canónico</div>
            <p>${highlightText(chap.note, activeHL)}</p>
          </div>

          <div class="note-box">
            <div style="font-size:13px;font-weight:700;margin-bottom:6px;">✎ Mis notas personales en este capítulo</div>
            <textarea id="chap-note-input" placeholder="Escribe aquí tus observaciones, versículos relacionados o preguntas de estudio...">${existingFav ? escHtml(existingFav.note || '') : ''}</textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:8px;">
              <span style="font-size:12px;color:var(--ink-soft);">Se guarda automáticamente en este dispositivo</span>
              <button class="btn-gold" id="btn-save-note">Guardar en Favoritos</button>
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;margin-top:20px;gap:10px;">
            ${chapIdx > 0 ? `<button class="btn-outline" id="btn-prev-chap">← Capítulo anterior</button>` : `<span></span>`}
            ${chapIdx < book.chapters.length - 1 ? `<button class="btn-primary" id="btn-next-chap">Siguiente capítulo →</button>` : `<button class="btn-outline" id="btn-done-lib">Volver a los 88 Libros</button>`}
          </div>
        </article>
      </div>
    `;
    root.innerHTML = html;

    document.getElementById('btn-back-lib').onclick = () => { state.activeBookId = null; state.highlightTerm = ''; state.inBookQuery = ''; setNavActive(state.tab); render(); };
    root.querySelectorAll('[data-set-theme]').forEach(b => {
      b.onclick = () => { state.theme = b.dataset.setTheme; applyPrefs(); render(); };
    });
    document.getElementById('btn-font-dec').onclick = () => { state.fontSize = Math.max(14, state.fontSize - 2); applyPrefs(); render(); };
    document.getElementById('btn-font-inc').onclick = () => { state.fontSize = Math.min(26, state.fontSize + 2); applyPrefs(); render(); };
    document.getElementById('btn-lh').onclick = () => {
      const steps = [1.55, 1.78, 2.05];
      const next = steps[(steps.findIndex(v => Math.abs(v - state.lineHeight) < 0.08) + 1) % steps.length];
      state.lineHeight = next; applyPrefs(); render();
    };
    root.querySelectorAll('[data-chap]').forEach(b => {
      b.onclick = () => { state.activeChapId = b.dataset.chap; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    });

    const sel = document.getElementById('chap-select');
    if (sel) sel.onchange = () => { state.activeChapId = sel.value; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    const tPrev = document.getElementById('btn-top-prev');
    if (tPrev && chapIdx > 0) tPrev.onclick = () => { state.activeChapId = book.chapters[chapIdx - 1].id; render(); };
    const tNext = document.getElementById('btn-top-next');
    if (tNext && chapIdx < book.chapters.length - 1) tNext.onclick = () => { state.activeChapId = book.chapters[chapIdx + 1].id; render(); };

    const ibInput = document.getElementById('inbook-input');
    const ibGo = document.getElementById('btn-inbook-go');
    if (ibGo) ibGo.onclick = () => { state.inBookQuery = ibInput.value; render(); };
    if (ibInput) ibInput.onkeydown = (ev) => { if (ev.key === 'Enter') { state.inBookQuery = ibInput.value; render(); } };
    const ibClr = document.getElementById('btn-clear-ibq');
    if (ibClr) ibClr.onclick = () => { state.inBookQuery = ''; render(); };
    root.querySelectorAll('[data-jump-ib]').forEach(el => {
      el.onclick = () => { state.activeChapId = el.dataset.jumpIb; state.highlightTerm = state.inBookQuery; state.inBookQuery = ''; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    });

    function saveFavorite(customNote) {
      const idx = state.favs.findIndex(f => f.key === favKey);
      const item = {
        key: favKey,
        bookId: book.id,
        bookTitle: book.title,
        chapId: chap.id,
        chapTitle: chap.title,
        quote: `${chap.verses[0][0]} — ${chap.verses[0][1].slice(0, 180)}`,
        note: customNote,
        savedAt: new Date().toLocaleDateString('es-ES')
      };
      if (idx >= 0) state.favs[idx] = item;
      else state.favs.unshift(item);
      localStorage.setItem(STORE_KEYS.favs, JSON.stringify(state.favs));
      updateBadges();
      render();
    }

    document.getElementById('btn-toggle-fav').onclick = () => {
      if (existingFav) {
        state.favs = state.favs.filter(f => f.key !== favKey);
        localStorage.setItem(STORE_KEYS.favs, JSON.stringify(state.favs));
        updateBadges(); render();
      } else {
        saveFavorite(document.getElementById('chap-note-input').value.trim());
      }
    };
    document.getElementById('btn-save-note').onclick = () => {
      saveFavorite(document.getElementById('chap-note-input').value.trim());
    };

    const prevB = document.getElementById('btn-prev-chap');
    if (prevB) prevB.onclick = () => { state.activeChapId = book.chapters[chapIdx - 1].id; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    const nextB = document.getElementById('btn-next-chap');
    if (nextB) nextB.onclick = () => { state.activeChapId = book.chapters[chapIdx + 1].id; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    const doneB = document.getElementById('btn-done-lib');
    if (doneB) doneB.onclick = () => { state.activeBookId = null; setNavActive(state.tab); render(); };
  }

  function renderConexiones() {
    let html = `
      <div class="hero-banner">
        <div class="hero-eyebrow">MAPA DE CONEXIONES OCULTAS</div>
        <h2>Pasajes de tu Biblia que señalan a los Libros Etíopes</h2>
        <p>Toca cualquier tarjeta para abrir directamente el capítulo completo en 1 Enoc, Jubileos o La Ascensión de Isaías con su nota histórica.</p>
      </div>
      <div class="conn-grid">
        ${CONNECTIONS.map(c => `
          <article class="conn-card">
            <span class="conn-ref">${escHtml(c.ref)}</span>
            <h3>${escHtml(c.title)}</h3>
            <blockquote class="conn-quote">${escHtml(c.quote)}</blockquote>
            <p class="conn-exp">${escHtml(c.explanation)}</p>
            <div style="margin-top:auto;padding-top:6px;">
              <button class="btn-gold" data-jump-book="${c.targetBook}" data-jump-chap="${c.targetChapter}">${escHtml(c.targetLabel)} →</button>
            </div>
          </article>
        `).join('')}
      </div>
    `;
    root.innerHTML = html;
    root.querySelectorAll('[data-jump-book]').forEach(btn => {
      btn.onclick = () => openBook(btn.dataset.jumpBook, btn.dataset.jumpChap);
    });
  }

  function renderPDFs() {
    let html = `
      <div class="hero-banner">
        <div class="hero-eyebrow">ESTACIÓN DE DESCARGA · SIN CONEXIÓN</div>
        <h2>8 PDFs Editoriales Listos para Leer o Imprimir (A4 y Carta)</h2>
        <p>Descarga la edición ampliada con <strong>1 Enoc completo (108 capítulos)</strong>, textos exclusivos comentados y los 3 bonos históricos en A4 o Carta.</p>
      </div>
      ${PDFS.map(p => `
        <div class="pdf-card">
          <div class="pdf-tag">${escHtml(p.tag)} · ${escHtml(p.pages)}</div>
          <h3>${escHtml(p.title)}</h3>
          <p style="margin:0;font-size:14.5px;line-height:1.55;color:var(--ink-soft);">${escHtml(p.desc)}</p>
          <div class="pdf-actions">
            <a class="btn-primary" href="${p.a4}" target="_blank" download>↓ Descargar PDF · Tamaño A4</a>
            <a class="btn-gold" href="${p.carta}" target="_blank" download>↓ Descargar PDF · Tamaño Carta (US Letter)</a>
          </div>
        </div>
      `).join('')}
    `;
    root.innerHTML = html;
  }

  function renderFavoritos() {
    let html = `
      <div class="hero-banner">
        <div class="hero-eyebrow">TU CUADERNO DE ESTUDIO PERSONAL</div>
        <h2>Pasajes Guardados y Notas (${state.favs.length})</h2>
        <p>Tus pasajes favoritos y reflexiones quedan guardados en este dispositivo para volver a ellos siempre que quieras.</p>
      </div>
    `;
    if (!state.favs.length) {
      html += `
        <div class="reading-paper" style="text-align:center;padding:34px;">
          <h3 class="font-display" style="font-size:26px;margin:0 0 8px;">Aún no has guardado pasajes</h3>
          <p style="color:var(--ink-soft);margin-bottom:16px;">Abre cualquier libro —por ejemplo <strong>1 Enoc (108 caps.)</strong> o <strong>Jubileos (50 caps.)</strong>— y toca <em>«☆ Guardar Favorito»</em>.</p>
          <button class="btn-gold" id="btn-go-enoc">Abrir 1 Enoc ahora →</button>
        </div>
      `;
    } else {
      for (const f of state.favs) {
        html += `
          <div class="fav-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="color:var(--gold);font-size:12.5px;letter-spacing:0.6px;text-transform:uppercase;">★ ${escHtml(f.bookTitle)} · Guardado el ${escHtml(f.savedAt)}</strong>
              <button class="btn-outline" style="padding:4px 10px;font-size:12px;" data-del-fav="${escHtml(f.key)}">Quitar</button>
            </div>
            <h3 class="font-display" style="margin:6px 0 4px;font-size:22px;">${escHtml(f.chapTitle)}</h3>
            <div class="fav-quote">${escHtml(f.quote)}</div>
            ${f.note ? `<div class="fav-note"><strong>Mi nota:</strong> ${escHtml(f.note)}</div>` : ''}
            <button class="btn-primary" style="margin-top:6px;" data-open-fav-b="${f.bookId}" data-open-fav-c="${f.chapId}">Abrir en el lector →</button>
          </div>
        `;
      }
    }
    root.innerHTML = html;
    const ge = document.getElementById('btn-go-enoc');
    if (ge) ge.onclick = () => openBook('1-enoc', 'c1');
    root.querySelectorAll('[data-open-fav-b]').forEach(b => {
      b.onclick = () => openBook(b.dataset.openFavB, b.dataset.openFavC);
    });
    root.querySelectorAll('[data-del-fav]').forEach(b => {
      b.onclick = () => {
        state.favs = state.favs.filter(x => x.key !== b.dataset.delFav);
        localStorage.setItem(STORE_KEYS.favs, JSON.stringify(state.favs));
        updateBadges(); render();
      };
    });
  }

  function renderPlan() {
    const pct = Math.round((state.planDone.length / 30) * 100);
    let html = `
      <div class="hero-banner">
        <div class="hero-eyebrow">RUTA GUIADA · 10 MINUTOS AL DÍA</div>
        <h2>Plan de Lectura de 30 Días (${state.planDone.length}/30 · ${pct}%)</h2>
        <p>Recorre los textos más fascinantes del canon etíope paso a paso. Marca cada día al terminar y toca «Leer» para abrir directamente el capítulo completo del día.</p>
      </div>
      ${PLAN30.map(([day, title, ref, bid, cid, tip]) => {
        const done = state.planDone.includes(day);
        return `
          <div class="plan-row ${done ? 'done' : ''}">
            <div class="plan-left">
              <input type="checkbox" class="plan-check" data-day="${day}" ${done ? 'checked' : ''} aria-label="Marcar día ${day}" />
              <div>
                <div style="font-size:12px;font-weight:700;color:var(--gold);">DÍA ${String(day).padStart(2, '0')} · ${escHtml(ref)}</div>
                <div style="font-family:'Cormorant Garamond',serif;font-size:20px;font-weight:700;">${escHtml(title)}</div>
                <div style="font-size:13.2px;color:var(--ink-soft);">${escHtml(tip)}</div>
              </div>
            </div>
            <button class="btn-outline" data-plan-b="${bid}" data-plan-c="${cid}">Leer →</button>
          </div>
        `;
      }).join('')}
    `;
    root.innerHTML = html;
    root.querySelectorAll('[data-day]').forEach(chk => {
      chk.onchange = () => {
        const d = parseInt(chk.dataset.day, 10);
        if (chk.checked && !state.planDone.includes(d)) state.planDone.push(d);
        if (!chk.checked) state.planDone = state.planDone.filter(x => x !== d);
        localStorage.setItem(STORE_KEYS.plan, JSON.stringify(state.planDone));
        updateBadges(); render();
      };
    });
    root.querySelectorAll('[data-plan-b]').forEach(btn => {
      btn.onclick = () => openBook(btn.dataset.planB, btn.dataset.planC);
    });
  }

  function render() {
    updateBadges();
    const searchBand = document.querySelector('.search-band');
    if (searchBand) searchBand.style.display = state.activeBookId ? 'none' : '';
    if (state.activeBookId) {
      renderReader();
      return;
    }
    if (state.query.trim().length >= 2) {
      renderSearchView();
      return;
    }
    setNavActive(state.tab);
    if (state.tab === 'biblioteca') renderBiblioteca();
    else if (state.tab === 'conexiones') renderConexiones();
    else if (state.tab === 'pdfs') renderPDFs();
    else if (state.tab === 'favoritos') renderFavoritos();
    else if (state.tab === 'plan') renderPlan();
  }

  // Onboarding 3 pasos
  const OB_STEPS = [
    {
      eyebrow: 'PASO 1 DE 3 · BIENVENIDO A TU BIBLIOTECA',
      title: `88 Libros y ${fmtNum(STATS.total_chapters)} Capítulos completos en español`,
      body: `Tienes acceso inmediato a 88 libros (${STATS.full_text_books} libros íntegros y ${STATS.synoptic_books || (88 - STATS.full_text_books)} comentados/sinópticos) con más de ${fmtNum(STATS.total_verses)} versículos —incluyendo 1 Enoc completo (108 capítulos), Jubileos (50 capítulos), los 66 libros bíblicos íntegros, deuterocanónicos completos y 8 PDFs listos para descargar.`
    },
    {
      eyebrow: 'PASO 2 DE 3 · TU PRIMER DESCUBRIMIENTO EN 30 SEGUNDOS',
      title: 'Busca cualquier palabra o abre las Conexiones Ocultas',
      body: 'Escribe «Vigilantes» o «Emzara» en la barra superior para buscar en toda la biblioteca, o abre «Conexiones Ocultas» para ver el texto íntegro de 1 Enoc 1:9 (citado en Judas 1:14) y el martirio detrás de Hebreos 11:37.'
    },
    {
      eyebrow: 'PASO 3 DE 3 · LECTURA A TU MEDIDA',
      title: 'Cambia entre Pergamino, Claro y Modo Oscuro',
      body: 'Dentro de cada libro puedes navegar capítulo por capítulo, ajustar el tamaño de letra (A− / A+), guardar Favoritos con tus notas personales y usar «Soporte Rápido» arriba siempre que necesites ayuda.'
    }
  ];

  function openOnboarding(step) {
    state.obStep = step || 0;
    const modal = document.getElementById('onboarding-modal');
    const dots = document.querySelectorAll('#ob-dots .step-dot');
    dots.forEach((d, i) => d.classList.toggle('active', i <= state.obStep));
    const s = OB_STEPS[state.obStep];
    document.getElementById('ob-content').innerHTML = `
      <div style="font-size:12px;font-weight:700;letter-spacing:1.3px;color:var(--gold);">${s.eyebrow}</div>
      <h3>${s.title}</h3>
      <p style="font-size:15px;line-height:1.58;color:var(--ink-soft);margin:0;">${s.body}</p>
    `;
    document.getElementById('ob-prev').style.display = state.obStep > 0 ? 'inline-flex' : 'none';
    document.getElementById('ob-next').textContent = state.obStep < 2 ? 'Siguiente →' : 'Abrir 1 Enoc ahora →';
    modal.classList.add('open');
  }

  function closeOnboarding(jumpToEnoc) {
    localStorage.setItem(STORE_KEYS.onboarded, '1');
    document.getElementById('onboarding-modal').classList.remove('open');
    if (jumpToEnoc) openBook('1-enoc', 'c1');
  }

  // Event bindings
  document.getElementById('brand-home').onclick = () => {
    deepScanAbort++;
    state.activeBookId = null; state.query = ''; state.deepResults = null; state.deepScanning = false;
    searchInput.value = ''; searchClear.classList.remove('show');
    state.tab = 'biblioteca'; render();
  };
  document.getElementById('btn-cycle-theme').onclick = () => {
    const order = ['pergamino', 'claro', 'oscuro'];
    state.theme = order[(order.indexOf(state.theme) + 1) % order.length];
    applyPrefs(); render();
  };
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.onclick = () => {
      deepScanAbort++;
      state.activeBookId = null; state.query = ''; state.deepResults = null; state.deepScanning = false;
      searchInput.value = ''; searchClear.classList.remove('show');
      state.tab = btn.dataset.tab; render();
    };
  });
  searchInput.addEventListener('input', () => {
    deepScanAbort++;
    state.query = searchInput.value;
    state.deepResults = null; state.deepScanning = false;
    state.activeBookId = null;
    searchClear.classList.toggle('show', state.query.length > 0);
    render();
  });
  searchClear.onclick = () => {
    deepScanAbort++;
    state.query = ''; state.deepResults = null; state.deepScanning = false;
    searchInput.value = ''; searchClear.classList.remove('show'); render();
  };
  document.querySelectorAll('.chip[data-q]').forEach(ch => {
    ch.onclick = () => {
      deepScanAbort++;
      state.query = ch.dataset.q;
      state.deepResults = null; state.deepScanning = false;
      searchInput.value = ch.dataset.q;
      state.activeBookId = null;
      searchClear.classList.add('show');
      render();
    };
  });

  document.getElementById('ob-skip').onclick = () => closeOnboarding(false);
  document.getElementById('ob-prev').onclick = () => openOnboarding(Math.max(0, state.obStep - 1));
  document.getElementById('ob-next').onclick = () => {
    if (state.obStep < 2) openOnboarding(state.obStep + 1);
    else closeOnboarding(true);
  };

  const supModal = document.getElementById('support-modal');
  document.getElementById('btn-open-support').onclick = () => supModal.classList.add('open');
  document.getElementById('btn-footer-support').onclick = () => supModal.classList.add('open');
  document.getElementById('btn-close-support').onclick = () => supModal.classList.remove('open');
  document.getElementById('btn-footer-tour').onclick = () => openOnboarding(0);
  supModal.onclick = (e) => { if (e.target === supModal) supModal.classList.remove('open'); };

  applyPrefs();
  render();
  if (!localStorage.getItem(STORE_KEYS.onboarded)) {
    openOnboarding(0);
  }
})();
