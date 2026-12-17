// Egate Shopping link forms.
// The hero form on the shopping page asks the quote function for the landed price and fills the quote card.
// If the function is unreachable, or the link needs a person (no price or weight found), the form falls back
// to WhatsApp with the link in the message, as before. Compact forms on other pages open the shopping page
// with ?link=, where the price is calculated on arrival.
(() => {
  const AR = document.documentElement.lang === 'ar';
  const T = AR
    ? { calc: 'نحسب السعر الواصل…', steps: ['نقرأ صفحة المنتج في المتجر…', 'نبحث عن الوزن والأبعاد…', 'نبحث عن المنتج نفسه في متاجر أخرى…', 'نحسب الشحن والجمارك…', 'لحظات ونعرض السعر…'], src: { confirmed: 'وزن مقاس في مستودعنا', store: 'الوزن من صفحة المتجر', other_store: 'الوزن من متجر آخر يبيع المنتج نفسه', category: 'تقدير حسب فئة المنتج', ai: 'تقدير حسب نوع المنتج', cache: 'وزن محفوظ لهذا الرابط', suspect: 'تقدير: بيانات المتجر غير مؤكدة' }, done: 'هذا السعر الواصل لرابطك بالدولار الأمريكي.', doneMax: 'نزن الطرد في مستودعنا الأمريكي قبل الشحن: إن كان أخف نعيد لك الفرق، وإن تجاوز هذا الحد نخبرك أولًا، ولك أن تدفع الفرق أو تسترد مالك.', doneEstimate: 'سعر تقديري يُعدَّل حسب الوزن الفعلي في مستودعنا، لأن هذا النوع من المنتجات لا يُرجع عادة.', upTo: 'متوقع حتى', expected: 'المتوقع', free: 'مجاني', freeOver: 'مجاني من', listing: 'حسب الإعلان', estimate: 'تقديري', review: 'يحتاج هذا الرابط مراجعة من فريقنا. أرسله عبر واتساب ونرد عليك بالسعر.', busy: 'طلبات كثيرة في وقت قصير. حاول بعد دقائق.', lb: 'رطل', est: 'تقدير' }
    : { calc: 'Calculating the landed price…', steps: ['Reading the product page…', 'Looking for the weight and size…', 'Checking other stores for the same product…', 'Working out freight and customs…', 'Almost there…'], src: { confirmed: 'Weighed at our warehouse', store: 'Weight from the store page', other_store: 'Weight from another store selling the same product', category: 'Estimate by product category', ai: 'Estimate by product type', cache: 'Saved weight for this link', suspect: 'Estimate: store figures look doubtful' }, done: 'This is the landed price for your link, in US dollars.', doneMax: 'We weigh the parcel at our US warehouse before it flies: if it is lighter we refund the difference; if it goes over this figure we tell you first, and you choose to pay the difference or get your money back.', doneEstimate: 'An estimate, adjusted to the actual weight at our warehouse, because items like this usually cannot be returned.', upTo: 'Expected up to', expected: 'Expected', free: 'Free', freeOver: 'free from', listing: 'from the listing', estimate: 'estimate', review: 'This link needs a check by our team. Send it on WhatsApp and we reply with the price.', busy: 'Too many requests in a short time. Try again in a few minutes.', lb: 'lb', est: 'estimate' };
  const SOON = AR
    ? { note: 'التوصيل إلى هذه الدولة يبدأ قريبًا. السعر المعروض تقديري، وسجّل اهتمامك عبر واتساب لنبلغك عند البدء.', order: 'سجّل اهتمامك عبر واتساب', msg: 'مرحبًا، أريد الطلب عند بدء التوصيل إلى بلدي.\n' }
    : { note: 'Delivery to this country starts soon. The price shown is an estimate; register your interest on WhatsApp and we will tell you when we start.', order: 'Register your interest on WhatsApp', msg: 'Hello, I would like to order when delivery to my country starts.\n' };
  const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const localMoney = (n, c) => Number(n).toLocaleString('en-US', { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals })
    + ' ' + (AR ? c.ar : c.en);
  // the price in the visitor's currency first, US dollars beside it
  const both = (usd, local, c) => c ? `${localMoney(local, c)} · ${money(usd)}` : money(usd);
  // a link as people paste it: inside shared text, without https, or with a trailing dot or bracket
  const normalize = raw => {
    let v = String(raw || '').trim();
    const inText = v.match(/https?:\/\/[^\s<>"']+/i);
    if (inText) v = inText[0];
    else {
      const bare = v.match(/(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>"']*)?/i);
      if (bare && /\.[a-z]{2,}(?:[/:?#]|$)/i.test(bare[0])) v = 'https://' + bare[0];
    }
    return v.replace(/[).,،؛!]+$/, '');
  };
  const valid = v => /^https?:\/\/[^\s/]+\.[^\s]+/i.test(v);
  const soonCountry = form => {
    const sel = form.querySelector('[data-q-country]');
    return !!(sel && sel.selectedIndex >= 0 && sel.options[sel.selectedIndex].hasAttribute('data-soon'));
  };

  function showError(form, input, error) {
    input.setAttribute('aria-invalid', 'true');
    error.hidden = false;
    input.focus();
  }

  // a link the visitor taps: a window opened after a network wait is blocked by most browsers
  function offerWhatsApp(order, message) {
    const target = new URL(order.href.split('?')[0]);
    target.searchParams.set('text', message);
    order.href = target.href;
    order.hidden = false;
  }

  function fill(card, q) {
    const set = (key, text) => {
      const el = card.querySelector(`[data-q="${key}"]`);
      if (!el) return;
      const span = document.createElement('span');
      span.className = 'q__value';
      span.dataset.q = key;
      span.textContent = text;
      el.replaceWith(span);
    };
    if (q.title) set('title', q.title);
    const badge = card.querySelector('[data-q-badge]');
    if (badge) badge.textContent = q.weight.suspect ? T.src.suspect : (T.src[q.weight.source] || badge.textContent);
    const logo = card.querySelector('[data-q="logo"]');
    if (logo) logo.hidden = true;
    set('weight', `${q.weight.actual_lb} ${T.lb}`);
    set('chargeable', `${q.weight.chargeable_lb} ${T.lb}${q.weight.estimated ? ` · ${T.est}` : ''}`);
    set('product', money(q.lines.product_usd));
    // US shipping from the store to our warehouse, with where the figure comes from
    if (q.lines.domestic_usd !== undefined) {
      set('domestic', q.lines.domestic_usd > 0 ? money(q.lines.domestic_usd) : T.free);
      const label = card.querySelector('[data-q="domestic"]')?.parentElement?.querySelector('span');
      const d = q.domestic || {};
      const note = d.source === 'listing' ? T.listing
        : d.free_over_usd ? `${T.freeOver} ${money(d.free_over_usd)}`
        : d.source === 'default' ? T.estimate : '';
      if (label) {
        label.querySelector('small')?.remove();
        if (note) { const sm = document.createElement('small'); sm.className = 'q__sub'; sm.textContent = note; label.append(sm); }
      }
    }
    set('shipping', money(q.lines.shipping_usd));
    set('customs', money(q.lines.customs_usd));
    set('fee', money(q.lines.fee_usd));
    // a ceiling only where a return is possible; otherwise an honest estimate
    const capped = q.returnable !== false && q.max_total_usd && q.max_total_usd > q.total_usd;
    card.dataset.estimate = q.returnable === false && q.weight.estimated ? 'true' : 'false';
    // US dollars until the visitor's country and currency are chosen
    set('total', capped
      ? `${T.upTo} ${both(q.max_total_usd, q.max_total_local, q.currency)}`
      : both(q.total_usd, q.total_local, q.currency));
    card.dataset.capped = capped ? 'true' : 'false';
    card.classList.add('is-live');
    card.removeAttribute('role');
    card.removeAttribute('aria-label');
  }

  // A bar that creeps toward 90% while we wait and fills when the answer arrives.
  // The step lines name what the server does, in the order it does it.
  const countryName = form => {
    const sel = form.querySelector('[data-q-country]');
    return sel && sel.value ? sel.options[sel.selectedIndex].text : '';
  };

  // Destination: the visitor's saved choice, else their location from Cloudflare, else "another country"
  async function initCountry(form) {
    const sel = form.querySelector('[data-q-country]');
    if (!sel) return;
    const has = code => [...sel.options].some(o => o.value === code);
    let saved = null;
    try { saved = localStorage.getItem('egate.country'); } catch { /* storage can be off */ }
    if (saved !== null && (saved === '' || has(saved))) { sel.value = saved; }
    else {
      sel.value = '';
      try {
        const trace = await (await fetch('/cdn-cgi/trace', { cache: 'no-store' })).text();
        const loc = (trace.match(/^loc=([A-Z]{2})$/m) || [])[1];
        if (loc && has(loc)) sel.value = loc;
      } catch { /* not on Cloudflare: keep "another country" */ }
    }
    sel.addEventListener('change', () => { try { localStorage.setItem('egate.country', sel.value); } catch { /* ignore */ } });
  }

  function startProgress(form, status) {
    const bar = form.querySelector('[data-q-progress]');
    const fill = bar && bar.querySelector('.q-progress__fill');
    let p = 0, step = 0, ticks = 0;
    const set = v => {
      p = v;
      if (fill) fill.style.transform = `scaleX(${v})`;
      if (bar) bar.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    };
    if (bar) { bar.hidden = false; bar.classList.remove('is-done'); }
    set(0.04);
    status.textContent = T.steps[0];
    const timer = setInterval(() => {
      ticks += 1;
      set(p + (0.9 - p) * 0.06);
      if (ticks % 12 === 0 && step < T.steps.length - 1) { step += 1; status.textContent = T.steps[step]; }
    }, 250);
    return () => {
      clearInterval(timer);
      set(1);
      if (bar) {
        bar.classList.add('is-done');
        setTimeout(() => { bar.hidden = true; set(0); }, 450);
      }
    };
  }

  async function quote(form, value) {
    const status = form.querySelector('[data-q-status]');
    const order = form.querySelector('[data-q-order]');
    if (!order.dataset.label) order.dataset.label = order.textContent;
    const card = document.querySelector('[data-quote]');
    const button = form.querySelector('button[type="submit"]');
    order.hidden = true;
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    if (card) {
      card.classList.add('is-loading');
      // a new link starts from a clean card: no figures from the previous product
      card.querySelectorAll('.q__value').forEach(el => { el.textContent = '—'; });
    }
    const stop = startProgress(form, status);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 40000);
    try {
      const res = await fetch(form.dataset.quoteEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: value, quantity: 1, country: form.querySelector('[data-q-country]')?.value || null }),
        signal: abort.signal,
      });
      if (res.status === 429) { status.textContent = T.busy; return; }
      const q = await res.json();
      if (!res.ok || q.needs_review || !q.lines) throw new Error('review');
      if (card) fill(card, q);
      status.textContent = card && card.dataset.capped === 'true'
        ? `${T.doneMax} ${T.expected}: ${both(q.total_usd, q.total_local, q.currency)}.`
        : card && card.dataset.estimate === 'true' ? T.doneEstimate : T.done;
      const msg = form.dataset.orderMessage.replace('{url}', value).replace('{qty}', '1')
        .replace('{total}', q.returnable !== false && q.max_total_usd > q.total_usd
          ? `${T.upTo} ${both(q.max_total_usd, q.max_total_local, q.currency)}`
          : both(q.total_usd, q.total_local, q.currency))
        .replace('{country}', countryName(form)).replace('{id}', q.quote_id || '');
      if (soonCountry(form)) {
        status.textContent = SOON.note;
        offerWhatsApp(order, SOON.msg + msg);
        order.textContent = SOON.order;
      } else {
        offerWhatsApp(order, msg);
        order.textContent = order.dataset.label || order.textContent;
      }
    } catch {
      status.textContent = T.review;
      offerWhatsApp(order, form.dataset.message.replace('{url}', value));
    } finally {
      clearTimeout(timer);
      stop();
      // a refresh after this shows a fresh page, not the same link again
      if (location.search.includes('link=')) history.replaceState(null, '', location.pathname + location.hash);
      if (card) card.classList.remove('is-loading');
      form.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }

  document.querySelectorAll('[data-link-form]').forEach(form => {
    const input = form.querySelector('input[type="url"]');
    const error = form.querySelector('.field__error');
    const clear = () => { input.removeAttribute('aria-invalid'); error.hidden = true; };
    input.addEventListener('input', () => { if (input.getAttribute('aria-invalid')) clear(); });

    form.addEventListener('submit', event => {
      const value = normalize(input.value);
      if (!valid(value)) { event.preventDefault(); showError(form, input, error); return; }
      input.value = value;
      clear();
      if (form.dataset.quoteEndpoint) {
        event.preventDefault();
        quote(form, value);
      }
      // a compact form goes to the shopping page natively, with ?link=
    });

    // arriving from a compact form: price the link at once; otherwise start empty
    // (browsers refill fields after a refresh, which made an old link look current)
    if (form.dataset.quoteEndpoint) {
      const link = new URLSearchParams(location.search).get('link');
      initCountry(form).finally(() => {
        const l = normalize(link);
        if (link && valid(l)) { input.value = l; quote(form, l); }
      });
      if (!(link && valid(normalize(link)))) input.value = '';
    }
  });
})();

// Dark mode: the button flips it and remembers the choice; without a choice the page follows the phone.
(() => {
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const sync = () => {
    const dark = root.getAttribute('data-theme') === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach(b => b.setAttribute('aria-pressed', String(dark)));
    if (meta) meta.setAttribute('content', dark ? '#0e1526' : '#ffffff');
  };
  document.querySelectorAll('[data-theme-toggle]').forEach(b => b.addEventListener('click', () => {
    const dark = root.getAttribute('data-theme') !== 'dark';
    if (dark) root.setAttribute('data-theme', 'dark'); else root.removeAttribute('data-theme');
    try { localStorage.setItem('egate.theme', dark ? 'dark' : 'light'); } catch { /* storage can be off */ }
    sync();
  }));
  sync();
})();
