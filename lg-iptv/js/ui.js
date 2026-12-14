const UI = (() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  // Only allow http(s) image URLs (playlists are untrusted input).
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }

  // stable hue from a name, so art-less tiles get their own colour
  function hueOf(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }

  function markNoArt(card, name) {
    const h = hueOf(name || '');
    card.classList.add('noart');
    card.style.backgroundImage = 'linear-gradient(135deg, hsl(' + h + ',30%,26%), hsl(' + h + ',36%,13%))';
  }

  function firstFocus(name) {
    const sel = { login: '.tab.active', home: '.navbtn.active', player: '#btn-play' }[name];
    const el = sel && $(sel);
    if (el) el.focus();
  }

  function showScreen(name) {
    $$('.screen').forEach(s => s.classList.add('hidden'));
    $('#' + name).classList.remove('hidden');
    // The grain layer is an opacity overlay. On webOS that covers the video plane, so the picture stays black.
    document.body.classList.toggle('playback', name === 'player');
    firstFocus(name);
  }

  // kind: 'empty' | 'loading' | 'error'. keep: add the note under what is already on screen.
  // action (optional, in place of kind): { label, run, focus } adds one button under the text, e.g. "Try again".
  // With focus, the button takes the cursor (the card that had it is gone).
  function setMessage(container, text, kind, keep) {
    let action = null;
    if (kind && typeof kind === 'object') { action = kind; kind = action.kind || 'error'; keep = false; }
    if (!keep) container.innerHTML = '';
    const k = kind || 'empty';
    const d = document.createElement('div');
    d.className = 'empty empty-' + k;
    d.dir = 'auto';
    d.setAttribute('role', k === 'error' ? 'alert' : 'status');
    const mark = document.createElement('span');
    mark.className = 'empty-mark';
    mark.setAttribute('aria-hidden', 'true');
    const p = document.createElement('p');
    p.className = 'empty-text';
    p.textContent = text;
    d.appendChild(mark);
    d.appendChild(p);
    if (!action) { container.appendChild(d); return null; }
    d.classList.add('has-action');
    const b = document.createElement('button');
    b.className = 'btn primary empty-action';
    b.textContent = action.label;
    b.addEventListener('click', () => action.run());
    d.appendChild(b);
    container.appendChild(d);
    if (action.focus) { try { b.focus({ preventScroll: true }); } catch (e) { b.focus(); } }
    return b;
  }

  // handlers: { pick(item, kind, rowItems), fav(item, kind) -> bool|null, isFav(item, kind) -> bool, progress(item, kind) -> 0..1 }
  // append = add these rows under the ones already shown (shelves that arrived later), keeping focus and scroll
  function renderRows(container, categories, itemsByCat, kind, handlers, append) {
    if (!append) {
      container.innerHTML = '';
      container.scrollTop = 0;
    }
    let count = 0;
    (categories || []).forEach(cat => {
      const rk = cat.kind || kind; // a row may carry its own kind (search results)
      const all = itemsByCat[cat.category_id] || [];
      const total = all.total || all.length; // a long list may be cut short before it gets here
      const items = all.slice(0, cat.limit || 40);
      if (!items.length) return;
      count++;
      const row = document.createElement('div');
      row.className = 'row';
      row.dataset.cat = String(cat.category_id || '');
      const h3 = document.createElement('h3');
      const nm = document.createElement('span');
      nm.dir = 'auto'; // Arabic reads right-to-left, the heading stays on the left gutter
      nm.textContent = cat.category_name || tr('Category');
      h3.appendChild(nm);
      let countEl = null;
      if (total > 1 && !cat.grid) {
        countEl = document.createElement('span');
        countEl.className = 'count';
        countEl.textContent = total;
        h3.appendChild(countEl);
      }
      // pointer click on a category's title opens all of it as a grid
      if (!cat.grid && handlers.head && cat.category_id && String(cat.category_id).indexOf('__') !== 0) {
        h3.classList.add('head-link');
        h3.addEventListener('click', () => handlers.head(cat, rk));
      }
      const itemsEl = document.createElement('div');
      itemsEl.className = 'row-items' + (cat.grid ? ' grid' : '');
      itemsEl.setAttribute('role', 'group'); // audio guidance names the row before its first card
      itemsEl.setAttribute('aria-label', nm.textContent);
      // all = the whole list (not only the cards drawn), so channel up/down in the player covers the full category
      const ctx = { items, all, rk, total, countEl, handlers, built: 0, make: null };
      itemsEl._ctx = ctx;
      wireRow(itemsEl, ctx);
      const makeCard = (it, idx) => {
        const card = document.createElement('div');
        card.className = 'card' + (it.cat ? ' chip' : '') + (!it.cat && (rk === 'movies' || rk === 'series') ? ' poster' : '');
        card.tabIndex = 0;
        card._item = it; // kept so a later refresh can redraw the star and progress bar in place
        card._rk = rk;
        card.setAttribute('role', 'button');
        const name = it.name || it.title || '';
        const src = safeUrl(it.icon || it.stream_icon || it.cover);
        if (src) {
          // The picture loads only when the card is near the screen (see lazyImages):
          // hundreds of eager downloads used to stall the rows on the TV.
          const img = document.createElement('img');
          img.onerror = () => {
            // the copy kept on the TV failed: try the picture's own address once before giving up
            if (img._fb) { const fb = img._fb; img._fb = null; img.src = fb; return; }
            releaseSlot(img);
            if (img.parentNode) img.parentNode.removeChild(img);
            markNoArt(card, name);
          };
          img.onload = () => releaseSlot(img);
          img.setAttribute('data-src', src);
          card.appendChild(img);
        } else {
          markNoArt(card, name);
        }
        const title = document.createElement('div');
        title.className = 'title';
        title.dir = 'auto';
        const label = document.createElement('span');
        label.textContent = it.name || it.title || '';
        title.appendChild(label);
        if (it.sub) {
          const sub = document.createElement('span');
          sub.className = 'sub';
          sub.textContent = it.sub;
          title.appendChild(sub);
        }
        card.appendChild(title);
        const star = document.createElement('div');
        star.className = 'star';
        star.textContent = '★';
        star.setAttribute('aria-hidden', 'true'); // said in the card's label instead
        star.style.display = handlers.isFav && handlers.isFav(it, rk) ? 'block' : 'none';
        card.appendChild(star);
        if (it._qualities && it._qualities.length > 1) {
          const q = document.createElement('div');
          q.className = 'qual';
          q.textContent = it._qualities.join(' \u00b7 ');
          card.appendChild(q);
        }
        if (it._job && it._job.status === 'done') {
          const b = document.createElement('div');
          b.className = 'dl-badge';
          b.textContent = tr('Saved');
          card.appendChild(b);
        } else if (it._dlAction === 'season') {
          const b = document.createElement('div');
          b.className = 'dl-badge';
          b.textContent = tr('Save');
          card.appendChild(b);
        }
        const pct = handlers.progress ? handlers.progress(it, rk) : 0;
        if (pct > 0) {
          const bar = document.createElement('div');
          bar.className = 'prog';
          const fill = document.createElement('i');
          fill.style.width = Math.min(100, Math.round(pct * 100)) + '%';
          bar.appendChild(fill);
          card.appendChild(bar);
        }

        const pos = idx + 1;
        // what audio guidance reads on focus: name, second line, favourite, progress, place in the row
        // also kept on the card, so refreshCards() and the yellow key can say the new favourite / progress
        const labelCard = (fav, p) => {
          const pc = p === undefined ? pct : p;
          const parts = [name];
          if (it.sub) parts.push(it.sub);
          if (fav) parts.push(tr('Favorited'));
          if (pc > 0) parts.push(tr('{n}% watched', { n: Math.min(100, Math.round(pc * 100)) }));
          if (total > 1) parts.push(tr('{i} of {n}', { i: pos, n: total }));
          card.setAttribute('aria-label', parts.join(', '));
        };
        labelCard(star.style.display === 'block');
        card._label = labelCard;
        card._i = idx; // focus, pointer, click and keys are handled once per row (wireRow)
        return card;
      };
      ctx.make = makeCard;
      // a sideways row builds its first cards now and the rest when the cursor gets near them or the TV is idle
      const first = cat.grid ? items.length : Math.min(items.length, FIRST_CARDS);
      for (let i = 0; i < first; i++) itemsEl.appendChild(makeCard(items[i], i));
      ctx.built = first;
      if (first < items.length) pendingFill.push(itemsEl);
      row.appendChild(h3);
      row.appendChild(itemsEl);
      container.appendChild(row);
    });
    if (!count && !append) setMessage(container, tr('Nothing here yet.'), 'empty');
    lazyImages(container);
    scheduleFill(container);
  }

  // ---- fewer cards up front ----
  // A card costs ~1 ms to build and lay out on the TV, and the home screen had ~360 of them (a 1000-chip
  // "All categories" row alone took ~1 s). Sideways rows now build their first FIRST_CARDS cards at once; the rest are
  // added when the cursor comes within MORE_AT cards of the end, and otherwise in idle time, so the final page is the same.
  const FIRST_CARDS = 14;
  const MORE_AT = 6;
  const pendingFill = [];
  let fillQueued = false;

  function moreCards(itemsEl, upTo) {
    const ctx = itemsEl._ctx;
    if (!ctx || ctx.built >= ctx.items.length) return false;
    const end = Math.min(upTo, ctx.items.length);
    const frag = document.createDocumentFragment();
    for (let i = ctx.built; i < end; i++) frag.appendChild(ctx.make(ctx.items[i], i));
    ctx.built = end;
    itemsEl.appendChild(frag);
    return true;
  }

  // build every card still waiting in the rows of a container (to find a card that is not drawn yet)
  function fillAll(container) {
    const els = container.querySelectorAll('.row-items');
    let added = false;
    for (let i = 0; i < els.length; i++) { const ctx = els[i]._ctx; if (ctx && moreCards(els[i], ctx.items.length)) added = true; }
    if (added) lazyImages(container);
  }

  function scheduleFill(container) {
    if (fillQueued || !pendingFill.length) return;
    fillQueued = true;
    const ric = window.requestIdleCallback
      ? (cb) => window.requestIdleCallback(cb, { timeout: 1500 })
      : (cb) => setTimeout(() => cb({ timeRemaining: () => 8, didTimeout: false }), 40);
    const run = (deadline) => {
      fillQueued = false;
      let added = null;
      while (pendingFill.length) {
        const el = pendingFill[0];
        const ctx = el._ctx;
        if (!ctx || ctx.built >= ctx.items.length || !document.documentElement.contains(el)) { pendingFill.shift(); continue; } // done, or the screen was replaced
        if (deadline.timeRemaining() < 4 && !deadline.didTimeout) break;
        if (moreCards(el, ctx.built + 8)) added = (el.closest && el.closest('#rows')) || container;
        if (deadline.didTimeout) break; // a busy TV: a little at a time
      }
      if (added) lazyImages(added);
      if (pendingFill.length) { fillQueued = true; ric(run); }
    };
    ric(run);
  }

  // One set of listeners per row instead of four per card. The card is found from the event target.
  function wireRow(itemsEl, ctx) {
    const cardOf = (t) => {
      while (t && t !== itemsEl) { if (t.classList && t.classList.contains('card')) return t; t = t.parentNode; }
      return null;
    };
    itemsEl.addEventListener('focusin', (e) => {
      const card = cardOf(e.target);
      if (!card) return;
      const i = card._i;
      if (ctx.countEl) ctx.countEl.textContent = (i + 1) + ' / ' + ctx.total; // where am I in this row
      if (ctx.built - i <= MORE_AT && moreCards(itemsEl, ctx.built + FIRST_CARDS)) lazyImages((itemsEl.closest && itemsEl.closest('#rows')) || itemsEl);
      if (ctx.handlers.focus) ctx.handlers.focus(ctx.items[i], ctx.rk);
    });
    itemsEl.addEventListener('focusout', (e) => { if (cardOf(e.target) && ctx.countEl) ctx.countEl.textContent = ctx.total; });
    // Magic Remote pointer: hovering a card focuses it, so the hero and spotlight follow
    itemsEl.addEventListener('mouseover', (e) => {
      const card = cardOf(e.target);
      if (!card || (e.relatedTarget && card.contains(e.relatedTarget))) return; // still on the same card
      if (window.pointerAiming && !window.pointerAiming()) return; // remote movement scrolls tiles under a resting cursor
      if (document.activeElement !== card) { try { card.focus({ preventScroll: true }); } catch (err) { card.focus(); } }
    });
    itemsEl.addEventListener('click', (e) => {
      const card = cardOf(e.target);
      if (card) ctx.handlers.pick(ctx.items[card._i], ctx.rk, ctx.all || ctx.items);
    });
    itemsEl.addEventListener('keydown', (e) => {
      const card = cardOf(e.target);
      if (!card) return;
      const it = ctx.items[card._i];
      if (e.keyCode === KEYS.ENTER) { e.preventDefault(); ctx.handlers.pick(it, ctx.rk, ctx.all || ctx.items); }
      else if (e.keyCode === KEYS.YELLOW) {
        e.preventDefault();
        const r = ctx.handlers.fav ? ctx.handlers.fav(it, ctx.rk) : null;
        const star = card.querySelector('.star');
        if (star && (r === true || r === false)) { star.style.display = r ? 'block' : 'none'; if (card._label) card._label(r); }
      }
    });
  }

  // Redraw the favourite star and the progress bar of every card already on screen,
  // without rebuilding the rows (after the player closes, for example).
  function refreshCards(container, handlers) {
    const cards = container.querySelectorAll('.card');
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i], it = card._item, rk = card._rk;
      if (!it) continue;
      const star = card.querySelector('.star');
      if (star && handlers.isFav) star.style.display = handlers.isFav(it, rk) ? 'block' : 'none';
      const pct = handlers.progress ? handlers.progress(it, rk) : 0;
      let bar = card.querySelector('.prog');
      if (pct > 0) {
        if (!bar) {
          bar = document.createElement('div');
          bar.className = 'prog';
          bar.appendChild(document.createElement('i'));
          card.appendChild(bar);
        }
        bar.firstChild.style.width = Math.min(100, Math.round(pct * 100)) + '%';
      } else if (bar) {
        card.removeChild(bar);
      }
      if (card._label) card._label(!!star && star.style.display === 'block', pct);
    }
  }

  // Pictures start loading only when their card is near the screen, and only a few at a time:
  // dozens of big pictures decoded at once starve the scrolling on the TV.
  // Runs after every render and on scroll (see app.js).
  const MAX_LOADS = 6;
  const SLOT_MS = 6000;      // a picture that neither loads nor fails in this time gives its place back (a slow host held one for 12 s)
  const HELPER_WAIT = 300;   // the first pictures wait this long at most for the TV helper (see API.imgReady)
  let gate = 0;              // 0 = not asked yet, 1 = waiting for the helper, 2 = open
  let loading = 0;
  const waiting = [];        // pictures that are near the screen and wait for a free place
  let lazyQueued = false;

  function releaseSlot(img) {
    if (!img._slot) return;
    img._slot = false;
    clearTimeout(img._slotTimer);
    loading--;
    pumpImages();
  }

  function startImage(img) {
    const raw = img.getAttribute('data-src');
    if (!raw) return;
    img.removeAttribute('data-src');
    const u = window.API && API.imgUrl ? API.imgUrl(raw, 342) : raw;
    img._fb = u !== raw ? raw : null;
    img._slot = true;
    loading++;
    img._slotTimer = setTimeout(() => releaseSlot(img), SLOT_MS);
    img.src = u;
  }

  function pumpImages() {
    if (gate !== 2) {
      if (gate === 0) {
        gate = 1;
        const open = () => { if (gate === 2) return; gate = 2; pumpImages(); };
        if (window.API && API.imgReady) API.imgReady(HELPER_WAIT).then(open, open);
        else open();
      }
      return;
    }
    while (loading < MAX_LOADS && waiting.length) {
      const img = waiting.shift();
      img._queued = false;
      if (document.documentElement.contains(img)) startImage(img); // a screen that was replaced is skipped
    }
  }

  function lazyImages(container) {
    if (lazyQueued || !container) return;
    lazyQueued = true;
    const run = () => {
      lazyQueued = false;
      const vh = window.innerHeight || 1080;
      const vw = window.innerWidth || 1920;
      const bufY = vh * 0.8, bufX = vw * 0.6;
      const imgs = container.querySelectorAll('img[data-src]');
      for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i];
        if (img._queued) continue;
        const r = img.getBoundingClientRect();
        if (r.bottom > -bufY && r.top < vh + bufY && r.right > -bufX && r.left < vw + bufX) {
          img._queued = true;
          waiting.push(img);
        }
      }
      pumpImages();
    };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  function clearHero(el) {
    el.innerHTML = '';
  }

  const KICKERS = { live: tr('Live TV'), movies: tr('Movie'), series: tr('Series'), episode: tr('Series'), fav: tr('Favorite'), recent: tr('Resume') };

  // "2023 · Drama / Thriller · ★ 7.4 · 1h 52m" from whatever fields the provider sends
  function metaOf(it) {
    const parts = [];
    const y = String(it.releaseDate || it.release_date || it.releasedate || it.year || '').match(/\d{4}/);
    if (y) parts.push(y[0]);
    if (it.genre) parts.push(String(it.genre).split(/[,/]/).slice(0, 2).map(x => x.trim()).filter(Boolean).join(' / '));
    const r = parseFloat(it.rating);
    if (r > 0) parts.push('\u2605 ' + r.toFixed(1));
    const d = String(it.duration || '').match(/^(\d+):(\d+)/);
    if (d) parts.push((+d[1] ? tr('{h}h', { h: +d[1] }) + ' ' : '') + tr('{m}m', { m: +d[2] }));
    return parts.filter(Boolean).join('   \u00b7   ');
  }

  // fill in details that arrive after the hero is shown (movie info, TV guide), if it still shows that item
  function enrichHero(el, item, extra) {
    const live = Array.from(el.querySelectorAll('.hero-slide')).filter(x => !x.classList.contains('leaving'));
    const slide = live[live.length - 1];
    if (!slide || slide._item !== item) return;
    const box = slide.querySelector('.hero-content');
    const p = box.querySelector('p');
    const text = extra.metaText || metaOf(Object.assign({}, item, extra));
    if (text) {
      let meta = box.querySelector('.hero-meta');
      if (!meta) { meta = document.createElement('div'); meta.className = 'hero-meta'; box.insertBefore(meta, p); }
      meta.textContent = text;
    }
    if (extra.plot && p) { p.textContent = extra.plot; p.dir = 'auto'; }
  }

  // the hero becomes a big search field
  // recent (optional): earlier searches, shown as chips under the field; onRecent(q) runs one
  function showSearch(el, recent, onRecent) {
    clearHero(el);
    const slide = document.createElement('div');
    slide.className = 'hero-slide';
    const box = document.createElement('div');
    box.className = 'hero-content';
    const k = document.createElement('div');
    k.className = 'hero-kicker';
    k.textContent = tr('Search');
    // A <form> makes the on-screen keyboard's Search / Go / Enter key submit on every platform
    // (iOS, Android IME, webOS); app.js listens for submit as well as the Enter key.
    const form = document.createElement('form');
    form.id = 'search-form';
    form.className = 'search-form';
    form.setAttribute('action', '#');
    form.setAttribute('role', 'search');
    form.noValidate = true;
    const input = document.createElement('input');
    input.id = 'search-input';
    input.className = 'search-input';
    input.type = 'search';
    input.name = 'q';
    input.placeholder = tr('Channels, movies, series');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('enterkeyhint', 'search');
    input.setAttribute('inputmode', 'search');
    input.setAttribute('aria-label', tr('Search'));
    input.dir = 'auto';
    form.appendChild(input);
    const p = document.createElement('p');
    p.textContent = tr('Type, then press OK or Enter to search. Press Down for results.');
    p.dir = 'auto';
    box.appendChild(k);
    box.appendChild(form);
    if (recent && recent.length) {
      const wrap = document.createElement('div');
      wrap.id = 'search-recent';
      wrap.className = 'search-recent';
      wrap.setAttribute('role', 'group');
      wrap.setAttribute('aria-label', tr('Recent searches'));
      recent.forEach(q => {
        const b = document.createElement('button');
        b.className = 'qchip';
        b.type = 'button';
        b.dir = 'auto';
        b.textContent = q;
        b.setAttribute('aria-label', tr('Recent searches') + ': ' + q);
        b.addEventListener('click', () => { if (onRecent) onRecent(q); });
        wrap.appendChild(b);
      });
      box.appendChild(wrap);
    }
    box.appendChild(p);
    slide.appendChild(box);
    el.appendChild(slide);
    return input;
  }

  // opts (slideshow only): { count, index, ms } draws one progress segment per slide
  function setHero(el, item, kind, opts) {
    // The slideshow crossfades: the old slide fades out underneath the new one, then is removed.
    // A slide that follows the focus swaps at once. Two blurred layers fading together
    // cost a frame each on the TV, and that happens on every card the cursor rests on.
    const fade = !!(opts && opts.ms);
    Array.from(el.querySelectorAll('.hero-slide')).forEach(old => {
      if (old.classList.contains('leaving')) return;
      if (!fade) { if (old.parentNode) old.parentNode.removeChild(old); return; }
      old.classList.add('leaving');
      setTimeout(() => { if (old.parentNode) old.parentNode.removeChild(old); }, 700);
    });
    if (!item) return;
    const slide = document.createElement('div');
    slide.className = 'hero-slide' + (fade ? '' : ' instant');
    const src = safeUrl(item.icon || item.stream_icon || item.cover);
    if (src) {
      // the same copy as the card (w=342): a separate small copy for the blurred background was a second download
      const bgSrc = window.API && API.imgUrl ? API.imgUrl(src, 342) : src;
      const bg = document.createElement('div');
      bg.className = 'hero-bg';
      bg.style.backgroundImage = 'url(' + JSON.stringify(bgSrc) + ')';
      if (opts && opts.ms) bg.style.animationDuration = '0.8s, ' + (opts.ms + 1500) + 'ms';
      slide.appendChild(bg);
      const art = document.createElement('img');
      art.className = 'hero-art';
      const artSrc = window.API && API.imgUrl ? API.imgUrl(src, 342) : src;
      art.onerror = () => {
        if (art.src !== src && artSrc !== src && !art._retried) { art._retried = true; art.src = src; return; }
        if (art.parentNode) art.parentNode.removeChild(art);
      };
      art.src = artSrc;
      slide.appendChild(art);
    }
    const box = document.createElement('div');
    box.className = 'hero-content';
    const k = document.createElement('div');
    k.className = 'hero-kicker';
    k.textContent = KICKERS[kind] || tr('Featured');
    const h2 = document.createElement('h2');
    h2.dir = 'auto';
    const h2text = document.createElement('span');
    h2text.textContent = item.name || item.title || '';
    h2.appendChild(h2text);
    // long or mixed Arabic/Latin titles step down in size so they never run off the screen
    const tlen = h2text.textContent.length;
    if (tlen > 26) h2.classList.add('t-xl'); else if (tlen > 16) h2.classList.add('t-l');
    const p = document.createElement('p');
    p.textContent = item.plot || item.description || tr('Press OK to play. Press the yellow button to add it to your favorites.');
    p.dir = 'auto';
    box.appendChild(k);
    box.appendChild(h2);
    const metaText = metaOf(item);
    if (metaText) {
      const meta = document.createElement('div');
      meta.className = 'hero-meta';
      meta.textContent = metaText;
      box.appendChild(meta);
    }
    box.appendChild(p);
    if (opts && opts.count > 1) {
      const dots = document.createElement('div');
      dots.className = 'hero-dots';
      for (let i = 0; i < opts.count; i++) {
        const seg = document.createElement('span');
        if (i < opts.index) seg.className = 'done';
        if (i === opts.index) {
          const fill = document.createElement('i');
          fill.style.animationDuration = opts.ms + 'ms';
          seg.appendChild(fill);
        }
        dots.appendChild(seg);
      }
      box.appendChild(dots);
    }
    slide.appendChild(box);
    slide._item = item;
    el.appendChild(slide);
    if (window.Settings && Settings.syncFrost) Settings.syncFrost();
  }

  return { showScreen, renderRows, refreshCards, fillAll, lazyImages, setHero, enrichHero, showSearch, clearHero, setMessage, safeUrl, $, $$ };
})();
window.UI = UI;
