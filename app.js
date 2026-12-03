'use strict';
// Витрина каталога aceramics.com.ua: данные из data/*.json собирает scripts/update.mjs раз в сутки.

const PAGE = 96;
const DEFAULTS = { q: '', group: '', format: '', type: '', surface: '', room: '', thick: '', colors: [], pmax: '', unit: '', sort: 'coll', sale: false, stock: false, nw: false, gone: false, coll: '' };
let S = { ...DEFAULTS, colors: [] };
let ALL = [], META = {}, CHANGES = [], shown = PAGE, lastList = [];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => v == null ? '—' : v.toLocaleString('ru-RU', { maximumFractionDigits: v < 100 ? 2 : 0 });
const ddmm = d => d ? d.slice(8, 10) + '.' + d.slice(5, 7) : '';
const ddmmyyyy = d => d ? ddmm(d) + '.' + d.slice(0, 4) : '';
const daysSince = d => (Date.now() - new Date(d + 'T12:00:00').getTime()) / 864e5;
const isTracked = p => META.initial && p.first > META.initial && daysSince(p.first) <= 30; // появился у нас за 30 дней
const isNew = p => isTracked(p) || p.label === 'new'; // или сайт сам пометил «новинка»
const isStock = a => /^Залишки/i.test(a);
const colorsOf = p => (p.color || '').split(/\s*[,;/]\s*/).filter(Boolean);

const SWATCH = {
  'Білий': '#ffffff', 'Бежевий': '#e3d3b8', 'Кремовий': '#f1e6cf', 'Сірий': '#9b9b9b', 'Чорний': '#1f1f1f', 'Графіт': '#4a4a4a', 'Графітовий': '#4a4a4a', 'Антрацит': '#3a3d40',
  'Коричневий': '#7a5034', 'Теракотовий': '#b8653d', 'Блакитний': '#9cc8e6', 'Синій': '#2f5ea8', 'Бірюзовий': '#3fb2a8', 'Зелений': '#5c9a5c', 'Оливковий': '#8a8f4a',
  'Жовтий': '#efd35a', 'Помаранчевий': '#ee8f3b', 'Червоний': '#c0392b', 'Бордовий': '#7b1f2a', 'Рожевий': '#efa8bf', 'Фіолетовий': '#8d5bb4', 'Бузковий': '#b9a2d6',
  'Золотий': '#d1ad3a', 'Срібний': '#c9ccd0', 'Кораловий': '#f07f6e', 'Пісочний': '#d9c39a', 'Темно-сірий': '#5f5f5f', 'Світло-сірий': '#c8c8c8',
};
const swatch = c => SWATCH[c] || (/мікс|різноб|кольор|нестандарт/i.test(c) ? 'conic-gradient(#c0392b,#efd35a,#5c9a5c,#2f5ea8,#8d5bb4,#c0392b)' : '#bbb');

const FACETS = {
  group: p => p.groups,
  format: p => p.format ? [p.format] : [],
  type: p => p.type ? [p.type] : [],
  surface: p => p.surface ? [p.surface] : [],
  room: p => p.rooms,
  thick: p => p.thick ? [p.thick] : [],
  color: colorsOf,
};
const fmtKey = v => { const m = String(v).match(/(\d+)\D+(\d+)/); return m ? +m[1] * 1e5 + +m[2] : 9e12; };
const SORT_VALUES = { format: (a, b) => fmtKey(a) - fmtKey(b) || a.localeCompare(b), thick: (a, b) => parseFloat(a.replace(',', '.')) - parseFloat(b.replace(',', '.')) };

// На сайте в латинских названиях местами кириллические буквы («Сalacatta», «Моса»): для поиска и сортировки сводим их к латинице
const LOOK = { 'а': 'a', 'в': 'b', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x', 'і': 'i' };
const fold = s => String(s ?? '').toLowerCase().replace(/[авекмнорстухі]/g, c => LOOK[c]);
function hay(p) { return p._hay || (p._hay = fold([p.name, p.art, ...p.colls, p.type, p.color, p.format, p.size, p.surface].join(' '))); }

function match(p, except) {
  if (!S.gone && p.gone) return false;
  if (S.coll && !p.colls.includes(S.coll)) return false;
  if (S.q) { const h = hay(p); for (const t of fold(S.q).split(/\s+/)) if (t && !h.includes(t)) return false; }
  for (const f of ['group', 'format', 'type', 'surface', 'room', 'thick']) if (f !== except && S[f] && !FACETS[f](p).includes(S[f])) return false;
  if (except !== 'color' && S.colors.length && !colorsOf(p).some(c => S.colors.includes(c))) return false;
  if (S.unit && p.unit !== S.unit) return false;
  if (S.pmax !== '' && (p.price == null || p.price > +S.pmax)) return false;
  if (S.sale && !(p.old || p.acts.some(a => !isStock(a)))) return false;
  if (S.stock && !p.acts.some(isStock)) return false;
  if (S.nw && !isNew(p)) return false;
  return true;
}

function counts(f) {
  const c = new Map();
  for (const p of ALL) if (match(p, f)) for (const v of FACETS[f](p)) c.set(v, (c.get(v) || 0) + 1);
  return c;
}

function fillSelect(sel) {
  const f = sel.dataset.f, c = counts(f);
  const all = new Set(ALL.filter(p => S.gone || !p.gone).flatMap(FACETS[f]));
  if (S[f]) all.add(S[f]);
  const vals = [...all].sort(SORT_VALUES[f] || ((a, b) => (c.get(b) || 0) - (c.get(a) || 0) || a.localeCompare(b)));
  const total = ALL.filter(p => match(p, f)).length;
  sel.innerHTML = `<option value="">все (${total})</option>` + vals.map(v => `<option value="${esc(v)}"${v === S[f] ? ' selected' : ''}${c.get(v) ? '' : ' disabled'}>${esc(v)} (${c.get(v) || 0})</option>`).join('');
}

function fillColors() {
  const c = counts('color');
  const all = [...new Set(ALL.filter(p => S.gone || !p.gone).flatMap(colorsOf))].sort((a, b) => (c.get(b) || 0) - (c.get(a) || 0) || a.localeCompare(b));
  $('colors').innerHTML = '<span class="n" style="align-self:center">Цвет:</span>' + all.map(v => {
    const on = S.colors.includes(v), n = c.get(v) || 0;
    return `<button type="button" data-color="${esc(v)}" aria-pressed="${on}"${!n && !on ? ' disabled' : ''}><span class="sw" style="background:${swatch(v)}"></span>${esc(v)} <span class="n">${n}</span></button>`;
  }).join('');
}

function sortList(list) {
  const byPrice = dir => (a, b) => (a.price == null) - (b.price == null) || dir * ((a.price ?? 0) - (b.price ?? 0));
  const s = {
    coll: (a, b) => a._i - b._i,
    price: byPrice(1), '-price': byPrice(-1),
    new: (a, b) => b.first.localeCompare(a.first) || a._i - b._i,
    name: (a, b) => fold(a.name).localeCompare(fold(b.name)),
  }[S.sort] || ((a, b) => a._i - b._i);
  return list.sort(s);
}

function card(p) {
  const badges = [];
  if (p.gone) badges.push(`<span class="b gone">нет на сайте с ${ddmm(p.gone)}</span>`);
  if (isTracked(p)) badges.push(`<span class="b new">новое с ${ddmm(p.first)}</span>`);
  else if (p.label === 'new') badges.push('<span class="b new">новинка</span>');
  if (p.old && p.price) badges.push(`<span class="b sale">−${Math.round((1 - p.price / p.old) * 100)}%</span>`);
  for (const a of p.acts) badges.push(`<span class="b">${esc(isStock(a) ? a.replace(/^Залишки\s+/i, '') : a)}</span>`);
  const spec = [p.size || p.format, p.thick && p.thick + ' мм', p.surface, p.color].filter(Boolean).map(esc).join(' · ');
  let trend = '';
  if (p.hist && p.hist.length > 1) {
    const prev = p.hist[p.hist.length - 2][1], when = p.hist[p.hist.length - 1][0];
    if (prev != null && p.price != null && prev !== p.price) trend = `<span class="trend ${p.price < prev ? 'down' : 'up'}">${p.price < prev ? '▼' : '▲'} было ${money(prev)} ₴ до ${ddmm(when)}</span>`;
  }
  const pack = p.unit === 'м²' && p.pack && p.qty ? `<span class="pack">упаковка ${String(p.qty).replace('.', ',')} м² — ${money(p.pack)} ₴</span>` : '';
  const img = p.img ? `<img src="img/${encodeURIComponent(p.img)}" alt="${esc(p.name)}" loading="lazy" decoding="async">` : '<span class="noimg">нет фото</span>';
  const colls = p.colls.map(c => `<button type="button" data-coll="${esc(c)}">${esc(c)}</button>`).join(', ');
  return `<article class="card${p.gone ? ' gone' : ''}">
    <a class="pic" href="${esc(p.full || p.url)}" target="_blank" rel="noopener" title="Открыть фото крупно">${img}<span class="badges">${badges.join('')}</span></a>
    <div class="body">
      <div class="name">${esc(p.name)}</div>
      <div class="coll">${colls}${p.art ? ` · арт. ${esc(p.art)}` : ''}</div>
      <div class="spec">${spec}</div>
      ${p.type ? `<div class="spec">${esc(p.type)}</div>` : ''}
      <div class="priceline"><span class="pr">${money(p.price)} ₴<small>/${esc(p.unit || '')}</small></span>${p.old ? `<span class="old">${money(p.old)} ₴</span>` : ''}</div>
      ${pack}${trend}
      <div class="links"><a href="${esc(p.url)}" target="_blank" rel="noopener">на сайте магазина ↗</a></div>
    </div>
  </article>`;
}

function activeCount() {
  return ['group', 'format', 'type', 'surface', 'room', 'thick', 'pmax', 'unit', 'coll'].filter(k => S[k] !== '').length + S.colors.length + ['sale', 'stock', 'nw', 'gone'].filter(k => S[k]).length;
}

function chips() {
  const out = [];
  const add = (label, key, val) => out.push(`<span class="chip">${esc(label)}<button type="button" data-clear="${key}"${val != null ? ` data-val="${esc(val)}"` : ''} aria-label="Убрать">×</button></span>`);
  if (S.coll) add('Коллекция: ' + S.coll, 'coll');
  for (const f of ['group', 'format', 'type', 'surface', 'room']) if (S[f]) add(S[f], f);
  if (S.thick) add(S.thick + ' мм', 'thick');
  for (const c of S.colors) add(c, 'colors', c);
  if (S.pmax !== '') add(`до ${S.pmax} ₴${S.unit ? '/' + S.unit : ''}`, 'pmax');
  else if (S.unit) add('цена за ' + S.unit, 'unit');
  if (S.sale) add('скидка или акция', 'sale');
  if (S.stock) add('Залишки склад', 'stock');
  if (S.nw) add('новинки', 'nw');
  if (S.gone) add('с исчезнувшими', 'gone');
  return out.join(' ');
}

function render(keepShown) {
  if (!keepShown) shown = PAGE;
  document.querySelectorAll('select[data-f]').forEach(fillSelect);
  fillColors();
  lastList = sortList(ALL.filter(p => match(p)));
  const colls = new Set(lastList.flatMap(p => p.colls)).size;
  const n = lastList.length;
  $('found').textContent = `${n.toLocaleString('ru-RU')} ${plural(n, 'товар', 'товара', 'товаров')} в ${colls} ${plural(colls, 'коллекции', 'коллекциях', 'коллекциях')}`;
  $('chips').innerHTML = chips();
  const ac = activeCount(); $('fcount').textContent = ac ? ac : '';
  $('grid').innerHTML = lastList.slice(0, shown).map(card).join('');
  $('more').hidden = n <= shown;
  $('more').textContent = `Показать ещё (осталось ${n - shown})`;
  $('empty').hidden = n > 0;
  writeHash();
}
function plural(n, one, few, many) { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many; }

function showMore() {
  if (shown >= lastList.length) return;
  const from = shown; shown += PAGE;
  $('grid').insertAdjacentHTML('beforeend', lastList.slice(from, shown).map(card).join(''));
  $('more').hidden = lastList.length <= shown;
  $('more').textContent = `Показать ещё (осталось ${lastList.length - shown})`;
}

// ---- состояние в адресе страницы, чтобы фильтры можно было сохранить закладкой ----
function writeHash() {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(S)) {
    if (k === 'colors') { if (v.length) u.set('color', v.join('|')); }
    else if (v !== DEFAULTS[k]) u.set(k, v === true ? '1' : v);
  }
  const h = u.toString();
  if (h !== location.hash.slice(1)) history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
}
function readHash() {
  const u = new URLSearchParams(location.hash.slice(1));
  S = { ...DEFAULTS, colors: [] };
  for (const [k, v] of u) {
    if (k === 'color') S.colors = v.split('|').filter(Boolean);
    else if (k in DEFAULTS) S[k] = typeof DEFAULTS[k] === 'boolean' ? v === '1' : v;
  }
}
function syncInputs() {
  $('q').value = S.q; $('pmax').value = S.pmax; $('unit').value = S.unit; $('sort').value = S.sort;
  $('fSale').checked = S.sale; $('fStock').checked = S.stock; $('fNew').checked = S.nw; $('fGone').checked = S.gone;
}

// ---- изменения ----
function renderChanges() {
  const box = $('changes');
  const recent = CHANGES.filter(c => daysSince(c.d) <= 60).reverse().slice(0, 400);
  const kind = c => c.t === 'new' ? ['new', 'новинка'] : c.t === 'gone' ? ['gone', 'исчез'] : c.t === 'back' ? ['back', 'вернулся'] : (c.to < c.from ? ['down', 'дешевле'] : ['up', 'дороже']);
  const what = c => c.t === 'price' ? `${money(c.from)} → ${money(c.to)} ₴/${esc(c.unit || '')}` : c.to != null ? `${money(c.to)} ₴/${esc(c.unit || '')}` : '';
  box.innerHTML = `<h2>Изменения за 60 дней</h2>` + (recent.length
    ? `<ul>${recent.map(c => { const [cls, lbl] = kind(c); return `<li><span class="d">${ddmm(c.d)}</span><span class="k ${cls}">${lbl}</span><span><button type="button" data-find="${esc(c.name)}">${esc(c.name)}</button> ${what(c)}</span></li>`; }).join('')}</ul>`
    : `<p>Пока изменений нет. Слежение за каталогом идёт с ${ddmmyyyy(META.initial)}: новинки, исчезнувшие товары и смена цен будут появляться здесь.</p>`);
}

// ---- события ----
function bind() {
  let t;
  $('q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { S.q = e.target.value.trim(); render(); }, 150); });
  document.querySelectorAll('select[data-f]').forEach(sel => sel.addEventListener('change', () => { S[sel.dataset.f] = sel.value; render(); }));
  $('pmax').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { S.pmax = e.target.value === '' ? '' : String(Math.max(0, +e.target.value)); render(); }, 250); });
  $('unit').addEventListener('change', e => { S.unit = e.target.value; render(); });
  $('sort').addEventListener('change', e => { S.sort = e.target.value; render(); });
  for (const [id, k] of [['fSale', 'sale'], ['fStock', 'stock'], ['fNew', 'nw'], ['fGone', 'gone']]) $(id).addEventListener('change', e => { S[k] = e.target.checked; render(); });
  $('colors').addEventListener('click', e => {
    const b = e.target.closest('button[data-color]'); if (!b) return;
    const c = b.dataset.color; S.colors = S.colors.includes(c) ? S.colors.filter(x => x !== c) : [...S.colors, c]; render();
  });
  $('grid').addEventListener('click', e => {
    const b = e.target.closest('button[data-coll]'); if (!b) return;
    S.coll = b.dataset.coll; render(); window.scrollTo({ top: $('filters').offsetTop - 70, behavior: 'smooth' });
  });
  $('chips').addEventListener('click', e => {
    const b = e.target.closest('button[data-clear]'); if (!b) return;
    const k = b.dataset.clear;
    if (k === 'colors') S.colors = S.colors.filter(x => x !== b.dataset.val);
    else if (k === 'pmax') { S.pmax = ''; S.unit = ''; }
    else S[k] = DEFAULTS[k];
    syncInputs(); render();
  });
  $('reset').addEventListener('click', () => { S = { ...DEFAULTS, colors: [] }; syncInputs(); render(); });
  $('more').addEventListener('click', showMore);
  if ('IntersectionObserver' in window) new IntersectionObserver(es => es.forEach(x => x.isIntersecting && showMore()), { rootMargin: '600px' }).observe($('more'));
  $('filtersToggle').addEventListener('click', () => { const o = $('filters').classList.toggle('open'); $('filtersToggle').setAttribute('aria-expanded', o); });
  $('changesBtn').addEventListener('click', () => { const box = $('changes'); box.hidden = !box.hidden; $('changesBtn').setAttribute('aria-expanded', !box.hidden); });
  $('changes').addEventListener('click', e => {
    const b = e.target.closest('button[data-find]'); if (!b) return;
    S = { ...DEFAULTS, colors: [], q: b.dataset.find, gone: true }; syncInputs(); render(); $('grid').scrollIntoView({ behavior: 'smooth' });
  });
  window.addEventListener('hashchange', () => { readHash(); syncInputs(); render(); });
}

async function load() {
  const j = f => fetch(f, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(f + ': ' + r.status); return r.json(); });
  try {
    [META, ALL, CHANGES] = await Promise.all([j('data/meta.json'), j('data/products.json'), j('data/changes.json').catch(() => [])]);
  } catch (e) {
    $('sub').textContent = 'Не удалось загрузить каталог: ' + e.message; return;
  }
  // порядок «по коллекциям»: группы как в меню магазина (коллекционная плитка … клей), внутри — коллекция и название
  const gi = g => { const i = (META.groups || []).indexOf(g); return i < 0 ? 99 : i; };
  ALL.sort((a, b) => gi(a.groups[0]) - gi(b.groups[0]) || fold(a.colls[0]).localeCompare(fold(b.colls[0])) || fold(a.name).localeCompare(fold(b.name)));
  ALL.forEach((p, i) => { p._i = i; });
  const upd = new Date(META.updated);
  const updTxt = upd.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Kyiv' });
  $('sub').textContent = `каталог Ателье Керамики · ${META.active.toLocaleString('ru-RU')} ${plural(META.active, 'товар', 'товара', 'товаров')} · обновлено ${updTxt}`;
  const recent = CHANGES.filter(c => daysSince(c.d) <= 7).length;
  $('changesBtn').textContent = recent ? `Изменения (${recent} за неделю)` : 'Изменения';
  $('foot').textContent = `Каталог собирается автоматически раз в сутки ночью. Последний обход: ${updTxt}, ${META.pages} ${plural(META.pages, 'страница', 'страницы', 'страниц')}, ${META.collections} ${plural(META.collections, 'коллекция', 'коллекции', 'коллекций')}. Слежение за новинками и ценами с ${ddmmyyyy(META.initial)}.`;
  renderChanges();
  readHash(); syncInputs(); bind(); render();
}
load();
