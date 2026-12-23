(function () {
  const ALL_BOOKS = [...(window.ETH_EXCLUSIVE || []), ...(window.ETH_CATALOG_REST || [])].sort((a, b) => a.num - b.num);
  const CONNECTIONS = window.ETH_CONNECTIONS || [];
  const PLAN30 = window.ETH_PLAN30 || [];
  const PDFS = window.ETH_PDFS || [];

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

  function runSearch(q) {
    const nq = normalize(q).trim();
    if (!nq) return [];
    const results = [];
    const orderedBooks = [...ALL_BOOKS].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (b.exclusive ? 1 : 0) - (a.exclusive ? 1 : 0) || a.num - b.num);
    for (const book of orderedBooks) {
      let bookMatched = false;
      for (const ch of book.chapters) {
        for (const [vnum, vtext] of ch.verses) {
          if (normalize(vtext).includes(nq) || normalize(ch.title).includes(nq) || normalize(ch.note).includes(nq)) {
            results.push({
              bookId: book.id,
              bookTitle: book.title,
              bookNum: book.num,
              chapId: ch.id,
              chapTitle: ch.title,
              ref: `${book.title} · ${vnum}`,
              snippet: normalize(vtext).includes(nq) ? vtext : ch.note
            });
            bookMatched = true;
            break;
          }
        }
        if (results.length >= 40) break;
      }
      if (!bookMatched && (normalize(book.title).includes(nq) || normalize(book.summary).includes(nq) || normalize(book.geez).includes(nq))) {
        results.push({
          bookId: book.id,
          bookTitle: book.title,
          bookNum: book.num,
          chapId: book.chapters[0].id,
          chapTitle: book.chapters[0].title,
          ref: `Libro ${book.num} · ${book.geez}`,
          snippet: book.summary
        });
      }
      if (results.length >= 40) break;
    }
    return results;
  }

  function setNavActive(tab) {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab && !state.activeBookId);
    });
  }

  function openBook(bookId, chapId, hlTerm) {
    const book = ALL_BOOKS.find(b => b.id === bookId);
    if (!book) return;
    state.activeBookId = book.id;
    state.activeChapId = chapId || book.chapters[0].id;
    state.highlightTerm = hlTerm || '';
    setNavActive('');
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderSearchResults() {
    const res = runSearch(state.query);
    let html = `
      <div class="search-results-head">
        <div><strong>${res.length} pasajes encontrados</strong> para «${escHtml(state.query)}» en los 88 libros</div>
        <button class="btn-outline" id="btn-clear-res">Volver al catálogo</button>
      </div>
    `;
    if (!res.length) {
      html += `<div class="reading-paper" style="text-align:center;padding:32px;">
        <h3 class="font-display" style="font-size:26px;margin:0 0 8px;">Sin coincidencias exactas</h3>
        <p style="color:var(--ink-soft);">Prueba con palabras como <strong>Vigilantes</strong>, <strong>Nefilim</strong>, <strong>Enoc</strong>, <strong>Emzara</strong>, <strong>Judas</strong>, <strong>Abismo</strong> o <strong>Isaías</strong>.</p>
      </div>`;
    } else {
      for (const r of res) {
        html += `
          <div class="search-result-card" data-open-book="${r.bookId}" data-open-chap="${r.chapId}">
            <div class="sr-meta">Libro #${r.bookNum} · ${escHtml(r.ref)}</div>
            <h4 class="sr-title">${highlightText(r.chapTitle, state.query)}</h4>
            <p class="sr-snippet">${highlightText(r.snippet, state.query)}</p>
          </div>
        `;
      }
    }
    root.innerHTML = html;
    const clr = document.getElementById('btn-clear-res');
    if (clr) clr.onclick = () => {
      state.query = '';
      searchInput.value = '';
      searchClear.classList.remove('show');
      render();
    };
    root.querySelectorAll('[data-open-book]').forEach(el => {
      el.onclick = () => openBook(el.dataset.openBook, el.dataset.openChap, state.query);
    });
  }

  function renderBiblioteca() {
    const counts = {
      todos: ALL_BOOKS.length,
      exclusivos: ALL_BOOKS.filter(b => b.exclusive).length,
      AT: ALL_BOOKS.filter(b => b.group === 'AT').length,
      NT: ALL_BOOKS.filter(b => b.group === 'NT').length,
      TEXTOS: ALL_BOOKS.filter(b => b.group === 'TEXTOS').length
    };

    let filtered = ALL_BOOKS;
    if (state.filter === 'exclusivos') filtered = ALL_BOOKS.filter(b => b.exclusive);
    else if (state.filter === 'AT') filtered = ALL_BOOKS.filter(b => b.group === 'AT');
    else if (state.filter === 'NT') filtered = ALL_BOOKS.filter(b => b.group === 'NT');
    else if (state.filter === 'TEXTOS') filtered = ALL_BOOKS.filter(b => b.group === 'TEXTOS');

    const featuredFirst = state.filter === 'todos'
      ? [...filtered.filter(b => b.featured), ...filtered.filter(b => !b.featured)]
      : filtered;

    let html = `
      <div class="hero-banner">
        <div class="hero-eyebrow">~ ETHIOPICA · CANON DE LOS 88 LIBROS ~</div>
        <h2>Biblioteca Interactiva de la Biblia Etíope Completa</h2>
        <p>Explora los 88 libros del canon etíope en español claro, con lectura estructurada y notas históricas para Enoc, Jubileos, La Ascensión de Isaías, 1–3 Meqabyan, 4 Baruc y los textos antiguos vinculados.</p>
        <div class="hero-stats">
          <div class="hero-stat"><strong>46</strong> Antiguo Testamento</div>
          <div class="hero-stat"><strong>35</strong> Nuevo Testamento</div>
          <div class="hero-stat"><strong>7</strong> Textos Antiguos</div>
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
        <span>Mostrando ${featuredFirst.length} de 88 libros</span>
      </div>

      <div class="books-grid">
    `;

    for (const b of featuredFirst) {
      html += `
        <article class="book-card ${b.featured ? 'featured' : ''}" data-book="${b.id}">
          <div class="book-top">
            <span class="book-num">LIBRO ${String(b.num).padStart(2, '0')}</span>
            <span class="book-badge ${b.exclusive ? 'excl' : ''}">${escHtml(b.badge)}</span>
          </div>
          <h4 class="book-title">${escHtml(b.title)}</h4>
          <div class="book-geez">${escHtml(b.geez)} · ${escHtml(b.era)}</div>
          <p class="book-desc">${escHtml(b.summary)}</p>
          <div class="book-foot">
            <span>${b.chapters.length} ${b.chapters.length === 1 ? 'sección' : 'secciones'} de lectura</span>
            <span>Abrir lectura →</span>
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
    const book = ALL_BOOKS.find(b => b.id === state.activeBookId);
    if (!book) { state.activeBookId = null; render(); return; }
    const chapIdx = Math.max(0, book.chapters.findIndex(c => c.id === state.activeChapId));
    const chap = book.chapters[chapIdx] || book.chapters[0];
    const favKey = `${book.id}::${chap.id}`;
    const existingFav = state.favs.find(f => f.key === favKey);

    let html = `
      <div class="reader-shell">
        <button class="reader-back" id="btn-back-lib">← Volver a la Biblioteca de 88 Libros</button>

        <div class="reader-header">
          <div class="eyebrow">LIBRO ${String(book.num).padStart(2, '0')} · ${escHtml(book.badge)}</div>
          <h2>${escHtml(book.title)}</h2>
          <div class="sub">Nombre tradicional en ge'ez: ${escHtml(book.geez)} · ${escHtml(book.era)}</div>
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

        <div class="chapter-tabs">
          ${book.chapters.map((c, idx) => `
            <button class="chap-pill ${c.id === chap.id ? 'active' : ''}" data-chap="${c.id}">
              ${idx + 1}. ${escHtml(c.title.length > 34 ? c.title.slice(0, 34) + '…' : c.title)}
            </button>
          `).join('')}
        </div>

        <article class="reading-paper">
          <div class="reading-section-label">${escHtml(chap.section)}</div>
          <h3 class="reading-chapter-title">${highlightText(chap.title, state.highlightTerm)}</h3>
          ${chap.verses.map(([vn, vt]) => `
            <p class="verse-p"><span class="verse-num">${escHtml(vn)}</span>${highlightText(vt, state.highlightTerm)}</p>
          `).join('')}

          <div class="hist-note">
            <div class="hist-note-title">✦ Nota Histórica y Contexto Canónico</div>
            <p>${highlightText(chap.note, state.highlightTerm)}</p>
          </div>

          <div class="note-box">
            <div style="font-size:13px;font-weight:700;margin-bottom:6px;">✎ Mis notas personales en este pasaje</div>
            <textarea id="chap-note-input" placeholder="Escribe aquí tus observaciones, versículos relacionados o preguntas de estudio...">${existingFav ? escHtml(existingFav.note || '') : ''}</textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:8px;">
              <span style="font-size:12px;color:var(--ink-soft);">Se guarda automáticamente en este dispositivo</span>
              <button class="btn-gold" id="btn-save-note">Guardar en Favoritos</button>
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;margin-top:20px;gap:10px;">
            ${chapIdx > 0 ? `<button class="btn-outline" id="btn-prev-chap">← Sección anterior</button>` : `<span></span>`}
            ${chapIdx < book.chapters.length - 1 ? `<button class="btn-primary" id="btn-next-chap">Siguiente sección →</button>` : `<button class="btn-outline" id="btn-done-lib">Volver a los 88 Libros</button>`}
          </div>
        </article>
      </div>
    `;
    root.innerHTML = html;

    document.getElementById('btn-back-lib').onclick = () => { state.activeBookId = null; state.highlightTerm = ''; setNavActive(state.tab); render(); };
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

    function saveFavorite(customNote) {
      const idx = state.favs.findIndex(f => f.key === favKey);
      const item = {
        key: favKey,
        bookId: book.id,
        bookTitle: book.title,
        chapId: chap.id,
        chapTitle: chap.title,
        quote: `${chap.verses[0][0]} — ${chap.verses[0][1]}`,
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
        updateBadges();
        render();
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
        <p>Toca cualquier tarjeta para abrir directamente el pasaje original en 1 Enoc, Jubileos o La Ascensión de Isaías con su nota histórica completa.</p>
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
        <p>Descarga la obra principal y los 3 bonos históricos en el tamaño de papel de tu preferencia. Todos incluyen portada en burdeos y oro, grabados editoriales y tipografía cómoda.</p>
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
          <p style="color:var(--ink-soft);margin-bottom:16px;">Abre cualquier libro —por ejemplo <strong>1 Enoc</strong> o <strong>Jubileos</strong>— y toca <em>«☆ Guardar Favorito»</em> para añadir tus pasajes y notas.</p>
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
    if (ge) ge.onclick = () => openBook('1-enoc', 'enoc-1');
    root.querySelectorAll('[data-open-fav-b]').forEach(b => {
      b.onclick = () => openBook(b.dataset.openFavB, b.dataset.openFavC);
    });
    root.querySelectorAll('[data-del-fav]').forEach(b => {
      b.onclick = () => {
        state.favs = state.favs.filter(x => x.key !== b.dataset.delFav);
        localStorage.setItem(STORE_KEYS.favs, JSON.stringify(state.favs));
        updateBadges();
        render();
      };
    });
  }

  function renderPlan() {
    const pct = Math.round((state.planDone.length / 30) * 100);
    let html = `
      <div class="hero-banner">
        <div class="hero-eyebrow">RUTA GUIADA · 10 MINUTOS AL DÍA</div>
        <h2>Plan de Lectura de 30 Días (${state.planDone.length}/30 · ${pct}%)</h2>
        <p>Recorre los textos más fascinantes del canon etíope paso a paso. Marca cada día al terminar y toca «Leer» para abrir directamente el pasaje del día.</p>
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
        updateBadges();
        render();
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
      renderSearchResults();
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
      title: 'Los 88 Libros del Canon Etíope, listos en español',
      body: 'Aquí tienes la biblioteca interactiva completa y los 8 archivos PDF (A4 y Carta) para leer desde el celular, tablet o impresos en casa, sin anuncios y para siempre.'
    },
    {
      eyebrow: 'PASO 2 DE 3 · TU PRIMER DESCUBRIMIENTO EN 30 SEGUNDOS',
      title: 'Busca cualquier palabra o abre las Conexiones Ocultas',
      body: 'Prueba escribir «Vigilantes» en la barra superior o entra en «Conexiones Ocultas» para ver el texto exacto de 1 Enoc 1:9 que citó Judas 1:14 y el relato detrás de Hebreos 11:37.'
    },
    {
      eyebrow: 'PASO 3 DE 3 · LECTURA A TU MEDIDA',
      title: 'Cambia entre Pergamino, Claro y Modo Oscuro',
      body: 'Dentro de cada libro puedes ajustar el tamaño de letra (A− / A+), guardar pasajes en Favoritos con tus notas personales y usar «Soporte Rápido» arriba siempre que necesites ayuda.'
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
    if (jumpToEnoc) openBook('1-enoc', 'enoc-1');
  }

  // Event bindings
  document.getElementById('brand-home').onclick = () => {
    state.activeBookId = null; state.query = ''; searchInput.value = ''; searchClear.classList.remove('show');
    state.tab = 'biblioteca'; render();
  };
  document.getElementById('btn-cycle-theme').onclick = () => {
    const order = ['pergamino', 'claro', 'oscuro'];
    state.theme = order[(order.indexOf(state.theme) + 1) % order.length];
    applyPrefs(); render();
  };
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.onclick = () => {
      state.activeBookId = null; state.query = ''; searchInput.value = ''; searchClear.classList.remove('show');
      state.tab = btn.dataset.tab; render();
    };
  });
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    state.activeBookId = null;
    searchClear.classList.toggle('show', state.query.length > 0);
    render();
  });
  searchClear.onclick = () => {
    state.query = ''; searchInput.value = ''; searchClear.classList.remove('show'); render();
  };
  document.querySelectorAll('.chip[data-q]').forEach(ch => {
    ch.onclick = () => {
      state.query = ch.dataset.q;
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

  // Preview mode hooks for crisp automated captures
  const params = new URLSearchParams(window.location.search);
  const preview = params.get('preview');
  if (preview) {
    localStorage.setItem(STORE_KEYS.onboarded, '1');
    if (preview === 'home') {
      state.theme = 'pergamino'; state.tab = 'biblioteca'; state.filter = 'todos';
    } else if (preview === 'search') {
      state.theme = 'pergamino';
      state.query = params.get('q') || 'Vigilantes';
      searchInput.value = state.query;
      searchClear.classList.add('show');
    } else if (preview === 'enoc') {
      state.theme = 'pergamino'; state.fontSize = 15;
      state.activeBookId = '1-enoc'; state.activeChapId = 'enoc-1';
    } else if (preview === 'oscuro') {
      state.theme = 'oscuro'; state.fontSize = 16;
      state.activeBookId = 'jubileos'; state.activeChapId = 'jub-2';
    } else if (preview === 'conexiones') {
      state.theme = 'pergamino'; state.tab = 'conexiones';
    } else if (preview === 'favoritos') {
      state.theme = 'pergamino'; state.tab = 'favoritos';
      state.favs = [
        {
          key: '1-enoc::enoc-1',
          bookId: '1-enoc',
          bookTitle: '1 Enoc (El Libro de Enoc)',
          chapId: 'enoc-1',
          chapTitle: 'I. Libro de los Vigilantes · Oráculo de Enoc (Caps. 1–5)',
          quote: '1:9 — He aquí que viene el Señor con diez mil de sus santos, para ejecutar juicio sobre todos...',
          note: 'Cita exacta que aparece en Judas 1:14–15. Confirmada en los manuscritos del Mar Muerto.',
          savedAt: '22/12/2026'
        },
        {
          key: 'jubileos::jub-2',
          bookId: 'jubileos',
          bookTitle: 'Libro de los Jubileos',
          chapId: 'jub-2',
          chapTitle: 'Los Nombres de las Esposas: Awan, Azura y Emzara (Cap. 4)',
          quote: '4:33 — Y en el vigésimo quinto jubileo tomó Noé para sí una mujer, cuyo nombre era Emzara, hija de Rakeel...',
          note: 'Dato clave que no aparece en Génesis: Emzara (esposa de Noé), Awan (Caín) y Azura (Set).',
          savedAt: '22/12/2026'
        },
        {
          key: 'ascension-isaias::isa-2',
          bookId: 'ascension-isaias',
          bookTitle: 'La Ascensión de Isaías',
          chapId: 'isa-2',
          chapTitle: 'Acusación de Balkira y el Martirio con la Sierra de Madera (Caps. 3–5)',
          quote: '5:11 — Y lo aserraron con una sierra de madera; y mientras lo aserraban, Isaías no gritó ni lloró...',
          note: 'Responde directamente a la mención de «aserrados» en Hebreos 11:37.',
          savedAt: '22/12/2026'
        }
      ];
    }
  }

  applyPrefs();
  render();
  if (preview === 'enoc') {
    setTimeout(() => { window.scrollTo(0, 465); }, 80);
  }
  if (!preview && !localStorage.getItem(STORE_KEYS.onboarded)) {
    openOnboarding(0);
  }
})();
