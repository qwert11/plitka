// Ежедневный обход каталога aceramics.com.ua -> aceramics/data/products.json, changes.json, meta.json, aceramics/img/
// Без зависимостей, Node 20+. Запуск: node scripts/aceramics.mjs
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Папка сайта этого магазина (в ней data/ и img/); PLITKA_ROOT — чтобы прогнать обход в другую папку.
const ROOT = process.env.PLITKA_ROOT ? path.resolve(process.env.PLITKA_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'aceramics');
const DATA = path.join(ROOT, 'data');
const IMG = path.join(ROOT, 'img');
const HOST = 'aceramics.com.ua';
const BASE = 'http://' + HOST;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const WORKERS = 2, PAUSE = 250, IMG_WORKERS = 2, IMG_PAUSE = 150;
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' }).format(new Date()); // YYYY-MM-DD

const sleep = ms => new Promise(r => setTimeout(r, ms));
const decodeHtml = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const clean = s => decodeHtml(String(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const num = s => { if (s == null) return null; const v = parseFloat(String(s).replace(/[\s ]/g, '').replace(',', '.')); return Number.isFinite(v) ? v : null; };
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // по кодам символов: одинаково на Windows и на сервере GitHub (localeCompare зависит от языка системы)
const dims = v => v ? v.replace(/(\d)\s*[xхХX*×]\s*(\d)/g, '$1×$2') : null; // 300х300 (кириллица) и 300x600 -> 300×600
const norm = href => { try { return decodeURI(href.replace(BASE, '')); } catch { return href.replace(BASE, ''); } };

// Адрес кодируем так же, как браузер (%XX): коллекции с кириллицей в адресе открываются только так.
// Несколько ссылок меню битые на самом сайте (например, 65×250) — они отвечают 500, это не сбой обхода.
const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
const encPath = p => { let d = p; try { d = decodeURI(p); } catch {} return encodeURI(d); };
function request(urlPath, post = false) {
  return new Promise((resolve, reject) => {
    const body = post ? 'limit=1000' : null;
    const req = http.request({
      host: HOST, port: 80, method: post ? 'POST' : 'GET', agent, timeout: 90000,
      path: encPath(urlPath),
      headers: { 'User-Agent': UA, Accept: '*/*', ...(post ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': body.length } : {}) },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', buf: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

let bytes = 0, requests = 0;
async function get(u, post = false) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      requests++;
      const r = await request(u, post);
      bytes += r.buf.length;
      if (r.status >= 500 && i === 0) { await sleep(3000); continue; } // одна повторная попытка на случай случайной 500
      return { status: r.status, h: r.status === 200 ? r.buf.toString('utf8') : '' };
    } catch (e) { last = e; await sleep(5000 * (i + 1)); }
  }
  return { status: 0, h: '', err: String(last && last.message || last) };
}

// ---------- разбор страниц ----------
function parseTree(h) {
  // боковое меню #catalog_tree: группа -> формат -> коллекция
  const start = h.indexOf('id="catalog_tree"');
  if (start < 0) throw new Error('catalog_tree не найден');
  const re = /<(\/?)ul\b[^>]*>|<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  re.lastIndex = h.indexOf('>', start) + 1;
  let depth = 1, m; const stack = []; const nodes = [];
  while (depth > 0 && (m = re.exec(h))) {
    if (m[0].startsWith('<ul')) depth++;
    else if (m[0].startsWith('</ul')) depth--;
    else { const name = clean(m[3]); stack[depth] = name; nodes.push({ url: norm(m[2]), name, level: depth, path: stack.slice(1, depth) }); }
  }
  nodes.forEach((n, i) => { n.leaf = !(nodes[i + 1] && nodes[i + 1].level > n.level); });
  return nodes;
}
function parseCrumbs(h) {
  // «Каталог товарів → Колекційна плитка → 300×600 → Cuba»: берём ссылки после первой
  const i = h.indexOf('class="breadcrumbs pathway"');
  if (i < 0) return [];
  const ends = [h.indexOf('class="breadcrumbs pathway"', i + 10), h.indexOf('</div>', i)].filter(x => x > 0);
  const part = h.slice(i, Math.min(...ends));
  return [...part.matchAll(/class="breadcrumb_link"[^>]*>([^<]+)<\/a>/g)].map(x => clean(x[1])).slice(1);
}
function parseRooms(h) {
  const i = h.indexOf('<h4>Продукція за призначенням</h4>');
  const j = h.indexOf('<h4>', i + 10);
  if (i < 0) return [];
  return [...h.slice(i, j).matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(m => ({ url: norm(m[1]), name: clean(m[2]) }));
}
const catLinks = h => [...new Set([...h.matchAll(/class *= *"category_link" href *= *"([^"]+)"/g)].map(m => norm(m[1])))];

function parseProducts(h) {
  const i = h.indexOf('class="shop_list_product"');
  if (i < 0) return [];
  const blocks = h.slice(i).split(/<table class *= *"product">/).slice(1);
  const out = [];
  for (const b0 of blocks) {
    const b = b0.split(/<div class="footer|<div class *= *"shop_list_product_end/)[0];
    const nm = b.match(/<div class="name">\s*<a href="([^"]+)">([\s\S]*?)<\/a>/);
    if (!nm) continue;
    const g = re => (b.match(re) || [])[1];
    const fields = {};
    for (const f of b.matchAll(/<div>([^<:]+):\s*<strong>([\s\S]*?)<\/strong><\/div>/g)) fields[clean(f[1])] = clean(f[2]);
    const priceM = b.match(/class *= *"shop_price">\s*([\d\s., ]+)\s*грн\.?\s*<span>\s*\/\s*([^<]+)<\/span>/);
    const thumb = g(/class="shop_img" src="([^"]+)"/);
    const url = norm(nm[1]);
    out.push({
      pid: g(/name *= *"product_id" +value *= *"(\d+)"/) || null,
      alias: url.split('/').pop().replace(/\.html$/, ''),
      url,
      name: clean(nm[2]),
      art: clean(g(/\(Арт\.:\s*([^)]*)\)/) || '') || null,
      maker: clean(g(/Производитель:\s*([^<]+)/) || '') || null,
      price: priceM ? num(priceM[1]) : null,
      unit: priceM ? clean(priceM[2]).replace(/^м\.кв\.?$/, 'м²').replace(/^шт\.?$/, 'шт').replace(/\.$/, '') || null : null,
      old: num(g(/class="old_price">\s*([\d\s., ]+)/)),
      pack: num(g(/Цена за упаковку:\s*([\d\s., ]+)/)),
      qty: num(g(/re.alculationQttyProductList\(\d+,\s*([\d.]+)\)/)),
      acts: [...b.matchAll(/class="products_actions_name">([^<]+)</g)].map(m => clean(m[1])),
      label: g(/img_labels\/([^"' >]+?)\.(?:png|gif|jpg)/) || null,
      type: fields['Тип продукції'] || null,
      surface: fields['Тип покриття'] || null,
      format: dims(fields['Формат (мм)']),
      color: fields['Колір'] || null,
      thick: fields['Товщина (мм)'] ? fields['Товщина (мм)'].replace('.', ',') : null,
      size: dims(fields['Размер (мм.)']),
      thumb: thumb || null,
      full: g(/class="zoom_full" href="([^"]+)"/) || null,
    });
  }
  return out;
}

// ---------- обход ----------
async function crawl() {
  const home = await get('/product-catalog.html');
  if (home.status !== 200) throw new Error('каталог не открылся: ' + (home.err || home.status));
  const tree = parseTree(home.h);
  const rooms = parseRooms(home.h);
  if (tree.length < 100 || rooms.length < 5) throw new Error(`странное меню: ${tree.length} узлов, ${rooms.length} помещений`);

  const pathOf = {}; // url коллекции -> [[группа, формат?]]
  // у раздела без подразделов (например, «Клей для плитки») группа — он сам
  for (const n of tree) if (n.leaf) (pathOf[n.url] = pathOf[n.url] || []).push(n.level === 1 ? [n.name] : n.path);

  // помещения: какие коллекции перечислены на странице помещения
  const roomOf = {};
  for (const r of rooms) {
    const p = await get(r.url);
    for (const c of catLinks(p.h)) (roomOf[c] = roomOf[c] || new Set()).add(r.name);
    await sleep(PAUSE);
  }

  // очередь: листья меню + все коллекции с главной страницы каталога и со страниц помещений
  const queue = [...new Set([...Object.keys(pathOf), ...catLinks(home.h), ...Object.keys(roomOf)])];
  const seen = new Set(queue);
  const pages = {}; const broken = []; let failed = 0, notFound = 0;
  async function worker() {
    while (queue.length) {
      const u = queue.shift();
      const p = await get(u, true);
      if (p.status && p.status !== 200) { notFound++; broken.push(p.status + ' ' + u); continue; } // битая ссылка на самом сайте
      if (p.status !== 200) { failed++; console.warn('СБОЙ', u, p.err); continue; }
      const title = clean((p.h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '').replace(/\(\d+\s*колекц\S*\)/, '').trim();
      pages[u] = { title, crumbs: parseCrumbs(p.h), prods: parseProducts(p.h) };
      for (const c of catLinks(p.h)) if (!seen.has(c)) { seen.add(c); queue.push(c); }
      await sleep(PAUSE);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, worker));
  if (broken.length) console.log('битые страницы сайта:', broken.join(', '));
  return { tree, rooms, pathOf, roomOf, pages, failed, notFound, fetched: Object.keys(pages).length };
}

// ---------- сведение ----------
function collect({ pathOf, roomOf, pages }) {
  const byId = new Map();
  // одно и то же имя коллекции бывает в разных форматах (Calacatta 300×600, 600×600…): тогда дописываем формат
  const nameCount = {};
  for (const pg of Object.values(pages)) if (pg.prods.length) nameCount[pg.title] = (nameCount[pg.title] || 0) + 1;
  const collLabel = (u, pg) => {
    const base = pg.title || u;
    if (nameCount[pg.title] < 2) return base;
    const fmt = (pathOf[u] || []).map(p => p[1]).find(Boolean) || pg.prods.map(p => p.format).find(Boolean);
    return fmt && !base.includes(fmt) ? `${base} ${fmt.replace(/(\d)\s*[xх*]\s*(\d)/i, '$1×$2')}` : base;
  };
  // страницы обходятся в два потока, порядок их готовности случаен — сводим в порядке адресов, чтобы результат не скакал
  for (const [u, pg] of Object.entries(pages).sort(([a], [b]) => cmp(a, b))) {
    const collName = collLabel(u, pg);
    const paths = pathOf[u] || (pg.crumbs.length ? [pg.crumbs] : []);
    for (const p of pg.prods) {
      const id = p.pid ? 'p' + p.pid : 'a:' + p.alias;
      let r = byId.get(id);
      if (!r) { r = { id, ...p, colls: [], groups: [], formats: [], rooms: [] }; byId.set(id, r); }
      if (!r.colls.includes(collName)) r.colls.push(collName);
      for (const pth of paths) {
        if (pth[0] && !r.groups.includes(pth[0])) r.groups.push(pth[0]);
        if (pth.length > 1 && !r.formats.includes(pth[1])) r.formats.push(pth[1]);
      }
      for (const room of roomOf[u] || []) if (!r.rooms.includes(room)) r.rooms.push(room);
      // «родная» коллекция товара — та, чей адрес стоит в адресе карточки: её адрес, имя и группу ставим первыми
      if (u.replace(/\.html$/, '') === p.url.split('/').slice(0, -1).join('/')) { r.url = p.url; r.native = collName; r.nativeGroups = paths.map(x => x[0]); }
    }
  }
  for (const r of byId.values()) {
    const first = (arr, pref) => arr.sort((a, b) => (pref.includes(b) - pref.includes(a)) || cmp(a, b));
    first(r.colls, r.native ? [r.native] : []);
    first(r.groups, r.nativeGroups || []);
    r.formats.sort(cmp); r.rooms.sort(cmp);
  }
  return byId;
}

async function readJson(f, dflt) { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return dflt; } }

async function downloadImages(list) {
  await fs.mkdir(IMG, { recursive: true });
  const todo = list.filter(p => p.imgSrc && !existsSync(path.join(IMG, p.img)));
  let ok = 0, bad = 0, streak = 0; const errs = [];
  async function one(p) {
    // средняя картинка (~250×500), если её нет — миниатюра; при сетевой ошибке ждём и пробуем ещё
    for (let attempt = 0; attempt < 3; attempt++) {
      let netErr = false;
      for (const src of [p.imgSrc, p.thumb]) {
        if (!src) continue;
        try {
          const r = await request(src.replace(BASE, ''));
          if (r.status === 200 && r.type.startsWith('image/') && r.buf.length > 200) { await fs.writeFile(path.join(IMG, p.img), r.buf); ok++; streak = 0; return; }
        } catch (e) { netErr = true; if (errs.length < 5) errs.push(e.message + ' ' + src); }
      }
      if (!netErr) break;
      await sleep(10000 * (attempt + 1));
    }
    bad++; streak++; p.img = null; // завтра попробуем снова: img пересчитается из imgSrc
  }
  const q = [...todo];
  await Promise.all(Array.from({ length: IMG_WORKERS }, async () => {
    while (q.length) {
      if (streak >= 30) { bad += q.length; q.splice(0).forEach(p => { p.img = null; }); break; } // сайт перестал отдавать картинки — не долбим
      await one(q.shift()); await sleep(IMG_PAUSE);
    }
  }));
  if (errs.length) console.warn('ошибки картинок:', errs.join(' | '));
  return { ok, bad, todo: todo.length };
}

async function main() {
  const t0 = Date.now();
  const prev = await readJson(path.join(DATA, 'products.json'), []);
  const prevMeta = await readJson(path.join(DATA, 'meta.json'), {});
  const changes = await readJson(path.join(DATA, 'changes.json'), []);
  const c = await crawl();
  const found = collect(c);
  const prevActive = prev.filter(p => !p.gone).length;
  console.log(`страниц ${c.fetched}, битых: ${c.notFound}, сбоев ${c.failed}, товаров ${found.size} (было ${prevActive}), ${(bytes / 1e6).toFixed(1)} МБ, ${requests} запросов`);

  // защита: при сбоях сайта ничего не перезаписываем, чтобы не пометить весь каталог «исчезнувшим»
  if (c.failed > Math.max(5, c.fetched * 0.03)) throw new Error(`слишком много сбоев: ${c.failed}`);
  if (found.size < 200 || (prevActive && found.size < prevActive * 0.8)) throw new Error(`подозрительно мало товаров: ${found.size} при ${prevActive} раньше`);

  const initial = !prev.length;
  const old = new Map(prev.map(p => [p.id, p]));
  const log = [];
  const out = [];
  for (const [id, n] of found) {
    const o = old.get(id);
    const imgSrc = n.thumb ? n.thumb.replace('/thumb_', '/') : null;
    const rec = {
      id, pid: n.pid, name: n.name, art: n.art, maker: n.maker,
      price: n.price, unit: n.unit, old: n.old, pack: n.pack, qty: n.qty,
      type: n.type, surface: n.surface, format: n.format, size: n.size, color: n.color, thick: n.thick,
      acts: n.acts, label: n.label, colls: n.colls, groups: n.groups, formats: n.formats, rooms: n.rooms,
      url: BASE + n.url, full: n.full, imgSrc, thumb: n.thumb,
      img: imgSrc ? imgSrc.split('/').pop() : null,
      first: o ? o.first : today, last: today, gone: null,
      hist: o ? o.hist : [[today, n.price]],
    };
    if (!o) { if (!initial) log.push({ d: today, t: 'new', id, name: n.name, to: n.price, unit: n.unit }); }
    else {
      if (o.gone) log.push({ d: today, t: 'back', id, name: n.name, to: n.price, unit: n.unit });
      if (o.price !== n.price) { rec.hist = [...o.hist, [today, n.price]]; log.push({ d: today, t: 'price', id, name: n.name, from: o.price, to: n.price, unit: n.unit }); }
    }
    out.push(rec);
  }
  for (const o of prev) {
    if (found.has(o.id)) continue;
    if (!o.gone) log.push({ d: today, t: 'gone', id: o.id, name: o.name, from: o.price, unit: o.unit });
    out.push({ ...o, gone: o.gone || today });
  }

  const img = await downloadImages(out.filter(p => !p.gone));
  // удаляем картинки, на которые больше никто не ссылается
  const used = new Set(out.map(p => p.img).filter(Boolean));
  let pruned = 0;
  for (const f of await fs.readdir(IMG)) if (!used.has(f) && f !== '.gitkeep') { await fs.unlink(path.join(IMG, f)); pruned++; }

  out.sort((a, b) => cmp(a.colls[0] || '', b.colls[0] || '') || cmp(a.name, b.name) || cmp(a.id, b.id));
  const cutoff = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const allChanges = [...changes, ...log].filter(x => x.d >= cutoff);
  const meta = {
    updated: new Date().toISOString(), date: today, initial: prevMeta.initial || today,
    active: out.filter(p => !p.gone).length, gone: out.filter(p => p.gone).length,
    collections: new Set(out.filter(p => !p.gone).flatMap(p => p.colls)).size,
    pages: c.fetched, notFound: c.notFound, failed: c.failed, mb: +(bytes / 1e6).toFixed(1),
    seconds: Math.round((Date.now() - t0) / 1000),
    rooms: c.rooms.map(r => r.name),
    groups: [...new Set(c.tree.filter(n => n.level === 1).map(n => n.name))],
    todayChanges: log.length,
  };
  await fs.mkdir(DATA, { recursive: true });
  await fs.writeFile(path.join(DATA, 'products.json'), JSON.stringify(out, null, 0).replace(/\},\{"id"/g, '},\n{"id"'));
  await fs.writeFile(path.join(DATA, 'changes.json'), JSON.stringify(allChanges, null, 0).replace(/\},\{/g, '},\n{'));
  await fs.writeFile(path.join(DATA, 'meta.json'), JSON.stringify(meta, null, 1));
  console.log(`картинки: новых ${img.ok}/${img.todo}, не скачались ${img.bad}, удалено ${pruned}; изменений сегодня ${log.length}; ${meta.seconds} с`);
}

export { parseTree, parseRooms, parseProducts, parseCrumbs, catLinks };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(e => { console.error('ОШИБКА:', e.message); process.exit(1); });
