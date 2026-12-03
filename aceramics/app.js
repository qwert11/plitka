'use strict';
// Витрина каталога aceramics.com.ua: данные из data/*.json собирает scripts/aceramics.mjs раз в сутки.

const PAGE = 96;
// Фильтры-списки с галочками: внутри одного списка — «любое из отмеченного», между списками — «и».
const LISTS = ['group', 'format', 'type', 'surface', 'room', 'color'];
const DEFAULTS = { q: '', group: [], format: [], type: [], surface: [], room: [], color: [], pmin: '', pmax: '', unit: '', tmin: '', tmax: '', sort: 'coll', sale: false, stock: false, nw: false, gone: false, coll: '' };
const fresh = () => JSON.parse(JSON.stringify(DEFAULTS));
let S = fresh();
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
  color: colorsOf,
};
const fmtKey = v => { const m = String(v).match(/(\d+)\D+(\d+)/); return m ? +m[1] * 1e5 + +m[2] : 9e12; };
const SORT_VALUES = { format: (a, b) => fmtKey(a) - fmtKey(b) || a.localeCompare(b) };
const thickNum = p => p.thick ? parseFloat(p.thick.replace(',', '.')) : null;
const comma = v => String(v).replace('.', ',');
// Диапазон «от–до»: пустая граница — без ограничения; если перепутали местами, меняем сами.
// Товар без значения (нет толщины или цены) при заданном диапазоне не показываем.
function inRange(v, lo, hi) {
  if (lo === '' && hi === '') return true;
  if (v == null || isNaN(v)) return false;
  let a = lo === '' ? -Infinity : +lo, b = hi === '' ? Infinity : +hi;
  if (a > b) [a, b] = [b, a];
  return v >= a && v <= b;
}

// На сайте в латинских названиях местами кириллические буквы («Сalacatta», «Моса»): для поиска и сортировки сводим их к латинице
const LOOK = { 'а': 'a', 'в': 'b', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x', 'і': 'i' };
const fold = s => String(s ?? '').toLowerCase().replace(/[авекмнорстухі]/g, c => LOOK[c]);
function hay(p) { return p._hay || (p._hay = fold([p.name, p.art, ...p.colls, p.type, p.color, p.format, p.size, p.surface].join(' '))); }

function match(p, except) {
  if (!S.gone && p.gone) return false;
  if (S.coll && !p.colls.includes(S.coll)) return false;
  if (S.q) { const h = hay(p); for (const t of fold(S.q).split(/\s+/)) if (t && !h.includes(t)) return false; }
  for (const f of LISTS) if (f !== except && S[f].length && !FACETS[f](p).some(v => S[f].includes(v))) return false;
  if (S.unit && p.unit !== S.unit) return false;
  if (except !== 'price' && !inRange(p.price, S.pmin, S.pmax)) return false;
  if (except !== 'thick' && !inRange(thickNum(p), S.tmin, S.tmax)) return false;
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

// Выпадающий список с галочками. Перерисовывается при каждом изменении, поэтому
// сохраняем прокрутку и фокус, чтобы открытый список не прыгал под курсором.
function fillMulti(d) {
  const f = d.dataset.f, c = counts(f), sel = S[f];
  const all = new Set(ALL.filter(p => S.gone || !p.gone).flatMap(FACETS[f]));
  sel.forEach(v => all.add(v));
  const off = v => !c.get(v) && !sel.includes(v); // пустые пункты — в конец списка
  const byVal = SORT_VALUES[f] || ((a, b) => (c.get(b) || 0) - (c.get(a) || 0) || a.localeCompare(b));
  const vals = [...all].sort((a, b) => off(a) - off(b) || byVal(a, b));
  const sum = d.querySelector('summary'), label = d.closest('.fld').querySelector('.lbl').textContent;
  sum.innerHTML = sel.length
    ? `<span class="v">${esc(sel[0])}</span>${sel.length > 1 ? `<span class="plus">+${sel.length - 1}</span>` : ''}`
    : '<span class="v any">все</span>';
  sum.title = sel.join(', ');
  sum.setAttribute('aria-label', `${label}: ${sel.length ? sel.join(', ') : 'все'}`);
  d.classList.toggle('on', sel.length > 0);
  const box = d.querySelector('.ms-list'), top = box.scrollTop;
  const focused = box.contains(document.activeElement) && document.activeElement.type === 'checkbox' ? document.activeElement.value : null;
  box.innerHTML = `<button type="button" class="ms-clear"${sel.length ? '' : ' disabled'}>снять выбор</button>` + vals.map(v => {
    const n = c.get(v) || 0, on = sel.includes(v), off = !n && !on;
    return `<label class="opt${off ? ' off' : ''}"><input type="checkbox" value="${esc(v)}"${on ? ' checked' : ''}${off ? ' disabled' : ''}><span class="t">${esc(v)}</span><span class="n">${n}</span></label>`;
  }).join('');
  box.scrollTop = top;
  if (focused != null) [...box.querySelectorAll('input')].find(i => i.value === focused)?.focus();
}

// Подсказка в пустых полях «от–до»: какие значения есть среди товаров под остальными фильтрами.
function spanOf(except, val) {
  let lo = Infinity, hi = -Infinity;
  for (const p of ALL) if (match(p, except)) { const v = val(p); if (v != null && !isNaN(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  return lo <= hi ? [lo, hi] : null;
}
function fillRanges() {
  const pr = spanOf('price', p => p.price), th = spanOf('thick', thickNum);
  $('pmin').placeholder = pr ? 'от ' + Math.floor(pr[0]).toLocaleString('ru-RU') : 'от';
  $('pmax').placeholder = pr ? 'до ' + Math.ceil(pr[1]).toLocaleString('ru-RU') : 'до';
  $('tmin').placeholder = th ? 'от ' + comma(th[0]) : 'от';
  $('tmax').placeholder = th ? 'до ' + comma(th[1]) : 'до';
}

function fillColors() {
  const c = counts('color');
  const all = [...new Set(ALL.filter(p => S.gone || !p.gone).flatMap(colorsOf))].sort((a, b) => (c.get(b) || 0) - (c.get(a) || 0) || a.localeCompare(b));
  $('colors').innerHTML = '<span class="n" style="align-self:center">Цвет:</span>' + all.map(v => {
    const on = S.color.includes(v), n = c.get(v) || 0;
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

const hasPrice = () => S.pmin !== '' || S.pmax !== '';
const hasThick = () => S.tmin !== '' || S.tmax !== '';
const rangeText = (a, b) => a !== '' && b !== '' ? (a === b ? comma(a) : `${comma(a)}–${comma(b)}`) : a !== '' ? `от ${comma(a)}` : `до ${comma(b)}`;

function activeCount() {
  return LISTS.reduce((n, f) => n + S[f].length, 0) + (S.coll ? 1 : 0) + (hasPrice() || S.unit ? 1 : 0) + (hasThick() ? 1 : 0) + ['sale', 'stock', 'nw', 'gone'].filter(k => S[k]).length;
}

function chips() {
  const out = [];
  const add = (label, key, val) => out.push(`<span class="chip">${esc(label)}<button type="button" data-clear="${key}"${val != null ? ` data-val="${esc(val)}"` : ''} aria-label="Убрать">×</button></span>`);
  if (S.coll) add('Коллекция: ' + S.coll, 'coll');
  for (const f of LISTS) for (const v of S[f]) add(v, f, v);
  if (hasThick()) add(`толщина ${rangeText(S.tmin, S.tmax)} мм`, 'thick');
  if (hasPrice()) add(`${rangeText(S.pmin, S.pmax)} ₴${S.unit ? '/' + S.unit : ''}`, 'price');
  else if (S.unit) add('цена за ' + S.unit, 'unit');
  if (S.sale) add('скидка или акция', 'sale');
  if (S.stock) add('Залишки склад', 'stock');
  if (S.nw) add('новинки', 'nw');
  if (S.gone) add('с исчезнувшими', 'gone');
  return out.join(' ');
}

function render(keepShown) {
  if (!keepShown) shown = PAGE;
  document.querySelectorAll('details.ms').forEach(fillMulti);
  fillColors();
  fillRanges();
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
    if (Array.isArray(v)) { if (v.length) u.set(k, v.join('|')); }
    else if (v !== DEFAULTS[k]) u.set(k, v === true ? '1' : v);
  }
  const h = u.toString();
  if (h !== location.hash.slice(1)) history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
}
const numParam = v => v === '' || isNaN(+v.replace(',', '.')) ? '' : String(Math.max(0, +v.replace(',', '.')));
function readHash() {
  const u = new URLSearchParams(location.hash.slice(1));
  S = fresh();
  for (const [k, v] of u) {
    if (k === 'thick') S.tmin = S.tmax = numParam(v); // старые ссылки: одна толщина
    else if (Array.isArray(DEFAULTS[k])) S[k] = v.split('|').filter(Boolean);
    else if (['pmin', 'pmax', 'tmin', 'tmax'].includes(k)) S[k] = numParam(v);
    else if (k in DEFAULTS) S[k] = typeof DEFAULTS[k] === 'boolean' ? v === '1' : v;
  }
}
function syncInputs() {
  $('q').value = S.q; $('unit').value = S.unit; $('sort').value = S.sort;
  for (const k of ['pmin', 'pmax', 'tmin', 'tmax']) $(k).value = S[k];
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
  // галочки в выпадающих списках
  $('filters').addEventListener('change', e => {
    const d = e.target.closest('details.ms'); if (!d || e.target.type !== 'checkbox') return;
    const f = d.dataset.f, v = e.target.value;
    S[f] = e.target.checked ? [...S[f], v] : S[f].filter(x => x !== v); render();
  });
  $('filters').addEventListener('click', e => {
    const b = e.target.closest('.ms-clear'); if (!b) return;
    S[b.closest('details.ms').dataset.f] = []; render();
  });
  // открыт только один список; закрывается кликом мимо и по Esc
  document.querySelectorAll('details.ms').forEach(d => d.addEventListener('toggle', () => {
    if (!d.open) return;
    document.querySelectorAll('details.ms[open]').forEach(o => { if (o !== d) o.open = false; });
    const l = d.querySelector('.ms-list'); l.style.left = l.style.right = '';
    if (getComputedStyle(l).position === 'absolute' && l.getBoundingClientRect().right > document.documentElement.clientWidth - 8) { l.style.left = 'auto'; l.style.right = '0'; }
  }));
  // composedPath, а не contains: после перерисовки цель клика уже вынута из документа
  document.addEventListener('click', e => { const path = e.composedPath(); document.querySelectorAll('details.ms[open]').forEach(d => { if (!path.includes(d)) d.open = false; }); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const d = document.querySelector('details.ms[open]'); if (d) { d.open = false; d.querySelector('summary').focus(); }
  });
  // поля «от–до»
  for (const k of ['pmin', 'pmax', 'tmin', 'tmax']) {
    let tk;
    $(k).addEventListener('input', e => { clearTimeout(tk); tk = setTimeout(() => { S[k] = numParam(e.target.value); render(); }, 300); });
  }
  $('unit').addEventListener('change', e => { S.unit = e.target.value; render(); });
  $('sort').addEventListener('change', e => { S.sort = e.target.value; render(); });
  for (const [id, k] of [['fSale', 'sale'], ['fStock', 'stock'], ['fNew', 'nw'], ['fGone', 'gone']]) $(id).addEventListener('change', e => { S[k] = e.target.checked; render(); });
  $('colors').addEventListener('click', e => {
    const b = e.target.closest('button[data-color]'); if (!b) return;
    const c = b.dataset.color; S.color = S.color.includes(c) ? S.color.filter(x => x !== c) : [...S.color, c]; render();
  });
  $('grid').addEventListener('click', e => {
    const b = e.target.closest('button[data-coll]'); if (!b) return;
    S.coll = b.dataset.coll; render(); window.scrollTo({ top: $('filters').offsetTop - 70, behavior: 'smooth' });
  });
  $('chips').addEventListener('click', e => {
    const b = e.target.closest('button[data-clear]'); if (!b) return;
    const k = b.dataset.clear;
    if (LISTS.includes(k)) S[k] = S[k].filter(x => x !== b.dataset.val);
    else if (k === 'price') { S.pmin = S.pmax = S.unit = ''; }
    else if (k === 'thick') { S.tmin = S.tmax = ''; }
    else S[k] = DEFAULTS[k];
    syncInputs(); render();
  });
  $('reset').addEventListener('click', () => { S = fresh(); syncInputs(); render(); });
  $('more').addEventListener('click', showMore);
  if ('IntersectionObserver' in window) new IntersectionObserver(es => es.forEach(x => x.isIntersecting && showMore()), { rootMargin: '600px' }).observe($('more'));
  $('filtersToggle').addEventListener('click', () => { const o = $('filters').classList.toggle('open'); $('filtersToggle').setAttribute('aria-expanded', o); });
  $('changesBtn').addEventListener('click', () => { const box = $('changes'); box.hidden = !box.hidden; $('changesBtn').setAttribute('aria-expanded', !box.hidden); });
  $('changes').addEventListener('click', e => {
    const b = e.target.closest('button[data-find]'); if (!b) return;
    S = { ...fresh(), q: b.dataset.find, gone: true }; syncInputs(); render(); $('grid').scrollIntoView({ behavior: 'smooth' });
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
