// server.js: Express-сервер блогу (рівні 1-3): REST API, версіонування, вкладені коментарі,
// сповіщення, геопошук, аналітика та кешування
const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');

const app = express();
const client = new MongoClient(process.env.MONGO_URL || 'mongodb://localhost:27017');   // один клієнт: пул з'єднань
let db;

// ---------- допоміжні функції ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(err => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  if (err.code === 121) return res.status(400).json({ error: 'Дані не пройшли валідацію схеми MongoDB' });
  if (err.code === 11000) return res.status(409).json({ error: 'Такий запис уже існує' });
  res.status(500).json({ error: 'Внутрішня помилка сервера' });
});
const col = (name) => db.collection(name);
const toId = (value, message) => {
  if (!ObjectId.isValid(value)) throw new HttpError(400, message || 'Некоректний ідентифікатор');
  return new ObjectId(value);
};
const bodyOf = (req) => (req.body && typeof req.body === 'object') ? req.body : {};
// користувач визначається заголовком X-User-Id (або полем user_id): спрощена імітація автентифікації
const uidOf = (req) => req.get('X-User-Id') || bodyOf(req).user_id || req.query.user_id;

async function getUser(id, roles) {
  if (!ObjectId.isValid(id || '')) throw new HttpError(401, 'Потрібна автентифікація: вкажіть заголовок X-User-Id');
  const user = await col('users').findOne({ _id: new ObjectId(id), status: 'active' });
  if (!user) throw new HttpError(401, 'Користувача не знайдено');
  if (roles && !roles.includes(user.role)) {
    throw new HttpError(403, 'Недостатньо прав: потрібна роль «' + roles.join('» або «') + '», у вас «' + user.role + '»');
  }
  return user;
}
async function optionalUser(req) {
  const id = uidOf(req);
  if (!ObjectId.isValid(id || '')) return null;
  return col('users').findOne({ _id: new ObjectId(id), status: 'active' });
}

const TR = { 'а':'a','б':'b','в':'v','г':'h','ґ':'g','д':'d','е':'e','є':'ie','ж':'zh','з':'z','и':'y','і':'i',
  'ї':'i','й':'i','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f',
  'х':'kh','ц':'ts','ч':'ch','ш':'sh','щ':'shch','ь':'','ю':'iu','я':'ia',"'":'','’':'','ʼ':'' };
const slugify = (s) => s.toLowerCase().split('').map(ch => (TR[ch] !== undefined ? TR[ch] : ch)).join('')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

const parseTags = (raw) => {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(',');
  const tags = [...new Set(list.map(t => String(t).trim().toLowerCase()).filter(Boolean))];
  if (tags.length > 10) throw new HttpError(400, 'Не більше 10 тегів');
  if (tags.some(t => t.length > 30)) throw new HttpError(400, 'Тег має містити не більше 30 символів');
  return tags;
};

// ---------- кеш у пам'яті: TTL + LRU ----------
class TtlCache {
  constructor(max) { this.map = new Map(); this.max = max; this.hits = 0; this.misses = 0; this.evictions = 0; this.invalidated = 0; }
  get(key) {
    const e = this.map.get(key);
    if (!e) { this.misses++; return undefined; }
    if (e.exp < Date.now()) { this.map.delete(key); this.misses++; return undefined; }
    this.map.delete(key); this.map.set(key, e);            // LRU: щойно використаний запис переходить в кінець
    this.hits++;
    return e.value;
  }
  set(key, value, ttlSec) {
    this.map.delete(key);
    if (this.map.size >= this.max) { this.map.delete(this.map.keys().next().value); this.evictions++; }
    this.map.set(key, { value, exp: Date.now() + ttlSec * 1000 });
  }
  clear(prefix) {
    let n = 0;
    for (const k of [...this.map.keys()]) if (!prefix || k.startsWith(prefix)) { this.map.delete(k); n++; }
    this.invalidated += n;
    return n;
  }
  stats() {
    const total = this.hits + this.misses;
    return { entries: this.map.size, max_entries: this.max, hits: this.hits, misses: this.misses,
      hit_rate_percent: total ? Math.round(this.hits / total * 1000) / 10 : 0,
      evictions: this.evictions, invalidated_entries: this.invalidated,
      keys: [...this.map.entries()].slice(-20).map(([k, e]) => ({ key: k,
        expires_in_sec: Math.max(0, Math.round((e.exp - Date.now()) / 1000)) })) };
  }
}
const cache = new TtlCache(200);
const invalidate = (...tags) => { if (!tags.length) cache.clear(); else tags.forEach(t => cache.clear(t + '|')); };

// middleware: кешує успішні відповіді GET; ?nocache=1 обходить кеш
const cached = (ttlSec, tag) => (req, res, next) => {
  if (req.query.nocache !== undefined) { res.set('X-Cache', 'BYPASS'); return next(); }
  const key = tag + '|' + req.originalUrl;
  const hit = cache.get(key);
  if (hit !== undefined) { res.set('X-Cache', 'HIT'); return res.json(hit); }
  res.set('X-Cache', 'MISS');
  const send = res.json.bind(res);
  res.json = (data) => { if (res.statusCode === 200) cache.set(key, data, ttlSec); return send(data); };
  next();
};

// ---------- загальні middleware ----------
app.use((req, res, next) => {                                  // CORS: API доступне іншим системам
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-User-Id',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use((req, res, next) => {                                  // журнал запитів
  const t = Date.now();
  res.on('finish', () => {
    if (req.originalUrl.startsWith('/api')) {
      console.log(req.method + ' ' + req.originalUrl + ' -> ' + res.statusCode + ' (' + (Date.now() - t) + ' мс)' +
                  (res.get('X-Cache') ? ' [' + res.get('X-Cache') + ']' : ''));
    }
  });
  next();
});
app.use(express.json());
app.use(express.static('public'));

// ---------- опис API ----------
const ANY = 'будь-хто', AUTH = 'авторизований', AUTHOR = 'автор або адмін', OWNER = 'автор поста або адмін', ADMIN = 'адмін';
const API_DOC = [
  ['GET', '/api', 'Опис API', ANY],
  ['GET', '/api/users', 'Список користувачів', ANY],
  ['GET', '/api/categories', 'Категорії (кешується)', ANY],
  ['GET', '/api/tags', 'Популярні теги (кешується)', ANY],
  ['GET', '/api/posts', 'Пости: ?q= пошук, ?tags=a,b&mode=all|any, ?category=, ?page=, ?perPage= (кешується)', ANY],
  ['GET', '/api/posts/nearby', 'Пости поруч: ?lat=&lon=&radius=км&limit=', ANY],
  ['GET', '/api/posts/geo', 'Усі пости з координатами (кешується)', ANY],
  ['GET', '/api/posts/:id', 'Один пост (збільшує лічильник переглядів)', ANY],
  ['POST', '/api/posts', 'Створити пост (можна lat, lon, place)', AUTHOR],
  ['PUT', '/api/posts/:id', 'Редагувати пост (створює нову версію), expected_version для захисту від конфліктів', OWNER],
  ['DELETE', '/api/posts/:id', 'Архівувати пост; ?hard=true видаляє остаточно', OWNER + ' (hard: адмін)'],
  ['GET', '/api/posts/:id/history', 'Історія редагувань', OWNER],
  ['GET', '/api/posts/:id/versions/:v', 'Стан поста у версії v', OWNER],
  ['POST', '/api/posts/:id/rollback', 'Відкат до версії {version}', OWNER],
  ['POST', '/api/posts/:id/vote', 'Лайк або дизлайк {type}', AUTH],
  ['GET', '/api/posts/:id/comments', 'Дерево коментарів (?all=true: усі статуси)', ANY],
  ['POST', '/api/posts/:id/comments', 'Додати коментар {text, parent_id} (потрапляє на модерацію)', AUTH],
  ['GET', '/api/moderation/comments', 'Черга модерації ?status=pending|approved|rejected', ADMIN],
  ['POST', '/api/moderation/comments', 'Змінити статус коментаря {post_id, comment_id, status}', ADMIN],
  ['GET', '/api/notifications', 'Мої сповіщення ?unread=true', AUTH],
  ['POST', '/api/notifications/read', 'Позначити прочитаними {ids?}', AUTH],
  ['GET', '/api/stats/dashboard', 'Статистика для аналітичної панелі (кешується 60 с)', ANY],
  ['GET', '/api/cache/stats', 'Статистика кешу', ANY],
  ['DELETE', '/api/cache', 'Очистити кеш', ADMIN]
];
app.get('/api', (req, res) => res.json({
  name: 'Blog API', auth: 'заголовок X-User-Id (_id користувача з GET /api/users)',
  endpoints: API_DOC.map(([method, path, description, access]) => ({ method, path, description, access }))
}));

// ---------- довідники ----------
app.get('/api/users', wrap(async (req, res) => {
  res.json(await col('users').find({ status: 'active' }, { projection: { username: 1, role: 1 } })
    .sort({ role: 1, username: 1 }).toArray());
}));

app.get('/api/categories', cached(60, 'dict'), wrap(async (req, res) => {
  res.json(await col('categories').find({}, { projection: { name: 1, slug: 1, 'statistics.posts_count': 1 } })
    .sort({ name: 1 }).toArray());
}));

app.get('/api/tags', cached(60, 'dict'), wrap(async (req, res) => {
  res.json(await col('posts').aggregate([
    { $match: { status: 'published' } }, { $unwind: '$tags' },
    { $group: { _id: '$tags', posts: { $sum: 1 } } }, { $sort: { posts: -1, _id: 1 } }, { $limit: 30 },
    { $project: { _id: 0, tag: '$_id', posts: 1 } }
  ]).toArray());
}));

// ---------- список постів: пошук, теги, категорія, пагінація через $facet ----------
app.get('/api/posts', cached(30, 'posts'), wrap(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const perPage = Math.min(50, Math.max(1, parseInt(req.query.perPage) || 9));
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const tags = String(req.query.tags || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
  const mode = req.query.mode === 'any' ? 'any' : 'all';

  const match = { status: 'published' };
  if (category) match['category.name'] = category;
  if (tags.length) match.tags = mode === 'any' ? { $in: tags } : { $all: tags };

  const stages = [];
  if (q) {
    match.$text = { $search: q };
    stages.push({ $match: match }, { $addFields: { score: { $meta: 'textScore' } } }, { $sort: { score: -1, _id: -1 } });
  } else {
    stages.push({ $match: match }, { $sort: { published_at: -1, _id: -1 } });
  }
  stages.push({ $facet: {
    items: [{ $skip: (page - 1) * perPage }, { $limit: perPage }, { $project: { content: 0, comments: 0 } }],
    total: [{ $count: 'count' }]
  } });
  const [r] = await col('posts').aggregate(stages).toArray();
  const total = r.total.length ? r.total[0].count : 0;
  res.json({ items: r.items, total, page, perPage, pages: Math.ceil(total / perPage) });
}));

// ---------- геопошук (маршрути стоять ДО /api/posts/:id) ----------
app.get('/api/posts/nearby', wrap(async (req, res) => {
  const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
  const radius = req.query.radius === undefined ? 300 : parseFloat(req.query.radius);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 20));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new HttpError(400, 'Вкажіть коректні координати: lat від -90 до 90, lon від -180 до 180');
  }
  if (!Number.isFinite(radius) || radius <= 0 || radius > 20000) throw new HttpError(400, 'Радіус у км: від 1 до 20000');
  const items = await col('posts').aggregate([
    { $geoNear: { near: { type: 'Point', coordinates: [lon, lat] }, distanceField: 'distance_km',
                  distanceMultiplier: 0.001, maxDistance: radius * 1000, spherical: true, query: { status: 'published' } } },
    { $limit: limit },
    { $project: { content: 0, comments: 0 } },
    { $addFields: { distance_km: { $round: ['$distance_km', 1] } } }
  ]).toArray();
  res.json({ center: { lat, lon }, radius_km: radius, count: items.length, items });
}));

app.get('/api/posts/geo', cached(60, 'geo'), wrap(async (req, res) => {
  res.json(await col('posts').aggregate([
    { $match: { status: 'published', location: { $exists: true } } },
    { $project: { _id: 1, title: 1, author: '$author.username', category: '$category.name',
                  place: '$location.place', lon: { $arrayElemAt: ['$location.coordinates', 0] },
                  lat: { $arrayElemAt: ['$location.coordinates', 1] } } }
  ]).toArray());
}));

// ---------- один пост: збільшує лічильники переглядів, віддає лише схвалені коментарі ----------
app.get('/api/posts/:id', wrap(async (req, res) => {
  const _id = toId(req.params.id, 'Некоректний ідентифікатор поста');
  const upd = await col('posts').updateOne({ _id, status: 'published' }, { $inc: { 'statistics.views': 1 } });
  if (!upd.matchedCount) throw new HttpError(404, 'Пост не знайдено');
  const today = new Date().toISOString().slice(0, 10);
  await col('post_views_daily').updateOne({ post_id: _id, day: today }, { $inc: { count: 1 } }, { upsert: true });
  invalidate('posts');                                    // списки показують лічильник переглядів

  const post = await col('posts').findOne({ _id });
  post.comments = (post.comments || []).filter(c => c.status === 'approved');
  post.my_vote = null;
  const uid = uidOf(req);
  if (ObjectId.isValid(uid || '')) {
    const v = await col('post_votes').findOne({ post_id: _id, user_id: new ObjectId(uid) });
    post.my_vote = v ? v.type : null;
  }
  res.json(post);
}));

// ---------- створення поста ----------
app.post('/api/posts', wrap(async (req, res) => {
  const b = bodyOf(req);
  const user = await getUser(uidOf(req), ['author', 'admin']);
  const title = String(b.title || '').trim();
  const content = String(b.content || '').trim();
  if (title.length < 3 || title.length > 200) throw new HttpError(400, 'Назва поста: від 3 до 200 символів');
  if (content.length < 100) throw new HttpError(400, 'Текст поста має містити щонайменше 100 символів (зараз ' + content.length + ')');
  const category = await col('categories').findOne({ _id: toId(b.category_id, 'Оберіть категорію') });
  if (!category) throw new HttpError(400, 'Категорію не знайдено');
  const tags = parseTags(b.tags);
  const status = ['draft', 'published'].includes(b.status) ? b.status : 'published';
  const now = new Date();
  const slug = (slugify(title) || 'post') + '-' + Date.now().toString(36);
  const post = {
    title, slug, content, excerpt: String(b.excerpt || '').trim() || content.slice(0, 150),
    author: { user_id: user._id, username: user.username, avatar_url: (user.profile || {}).avatar_url || '' },
    category: { category_id: category._id, name: category.name },
    tags, featured_image: String(b.featured_image || '').trim() || 'https://picsum.photos/seed/' + slug + '/800/400',
    status, comments: [], statistics: { views: 0, likes: 0, dislikes: 0, comments_count: 0 },
    version: 1, created_at: now, updated_at: now
  };
  if (status === 'published') post.published_at = now;
  if (b.lat !== undefined && b.lat !== '' && b.lon !== undefined && b.lon !== '') {
    const lat = Number(b.lat), lon = Number(b.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new HttpError(400, 'Некоректні координати');
    }
    post.location = { type: 'Point', coordinates: [lon, lat] };
    if (String(b.place || '').trim()) post.location.place = String(b.place).trim().slice(0, 60);
  }
  const r = await col('posts').insertOne(post);
  await col('users').updateOne({ _id: user._id }, { $inc: { 'statistics.posts_count': 1 } });
  await col('categories').updateOne({ _id: category._id }, { $inc: { 'statistics.posts_count': 1 } });
  invalidate();
  res.status(201).json({ _id: r.insertedId, slug, status, version: 1 });
}));

// ---------- версіонування: редагування, історія, відкат ----------
const TRACKED = ['title', 'excerpt', 'content', 'tags', 'category', 'status', 'featured_image'];

// Рядок історії з версією v зберігає стан поста ДО зміни (тобто стан версії v)
async function applyEdit(cur, changes, username, note) {
  const changed = Object.keys(changes).filter(k => JSON.stringify(cur[k]) !== JSON.stringify(changes[k]));
  if (!changed.length) return { version: cur.version, changed: [] };
  const snapshot = {};
  TRACKED.forEach(k => { if (cur[k] !== undefined) snapshot[k] = cur[k]; });
  const h = await col('posts_history').insertOne({ post_id: cur._id, version: cur.version, snapshot,
    changed_fields: changed, changed_by: username, note: note || null, changed_at: new Date() });
  try {
    const set = Object.assign({}, changes, { updated_at: new Date() });
    if (changes.status === 'published' && !cur.published_at) set.published_at = new Date();
    // version у фільтрі: оптимістичне блокування від паралельних змін
    const r = await col('posts').updateOne({ _id: cur._id, version: cur.version }, { $set: set, $inc: { version: 1 } });
    if (r.modifiedCount !== 1) {
      await col('posts_history').deleteOne({ _id: h.insertedId });
      throw new HttpError(409, 'Конфлікт версій: пост уже змінено, оновіть сторінку');
    }
  } catch (e) {
    if (!(e instanceof HttpError)) await col('posts_history').deleteOne({ _id: h.insertedId });   // схема відхилила зміну
    throw e;
  }
  return { version: cur.version + 1, changed };
}
async function moveCategoryCount(oldCat, newCat) {
  if (!newCat || oldCat.category_id.equals(newCat.category_id)) return;
  await col('categories').updateOne({ _id: oldCat.category_id }, { $inc: { 'statistics.posts_count': -1 } });
  await col('categories').updateOne({ _id: newCat.category_id }, { $inc: { 'statistics.posts_count': 1 } });
}
async function loadEditablePost(req, projection) {
  const user = await getUser(uidOf(req), ['author', 'admin']);
  const _id = toId(req.params.id, 'Некоректний ідентифікатор поста');
  const post = await col('posts').findOne({ _id }, projection ? { projection } : undefined);
  if (!post) throw new HttpError(404, 'Пост не знайдено');
  if (user.role !== 'admin' && !post.author.user_id.equals(user._id)) {
    throw new HttpError(403, 'Цю дію може виконати лише автор поста або адміністратор');
  }
  return { user, post, _id };
}

app.put('/api/posts/:id', wrap(async (req, res) => {
  const { user, post, _id } = await loadEditablePost(req);
  const b = bodyOf(req);
  if (b.expected_version !== undefined && Number(b.expected_version) !== post.version) {
    throw new HttpError(409, 'Конфлікт версій: ви редагуєте версію ' + b.expected_version + ', а поточна ' + post.version);
  }
  const changes = {};
  if (b.title !== undefined) {
    const t = String(b.title).trim();
    if (t.length < 3 || t.length > 200) throw new HttpError(400, 'Назва поста: від 3 до 200 символів');
    changes.title = t;
  }
  if (b.excerpt !== undefined) changes.excerpt = String(b.excerpt).trim();
  if (b.content !== undefined) {
    const c = String(b.content).trim();
    if (c.length < 100) throw new HttpError(400, 'Текст поста має містити щонайменше 100 символів (зараз ' + c.length + ')');
    changes.content = c;
  }
  if (b.tags !== undefined) changes.tags = parseTags(b.tags);
  if (b.featured_image !== undefined) changes.featured_image = String(b.featured_image).trim();
  if (b.status !== undefined) {
    if (!['draft', 'published', 'archived'].includes(b.status)) throw new HttpError(400, 'Статус: draft, published або archived');
    changes.status = b.status;
  }
  let newCat = null;
  if (b.category_id !== undefined) {
    const c = await col('categories').findOne({ _id: toId(b.category_id, 'Некоректна категорія') });
    if (!c) throw new HttpError(400, 'Категорію не знайдено');
    newCat = { category_id: c._id, name: c.name };
    changes.category = newCat;
  }
  if (!Object.keys(changes).length) throw new HttpError(400, 'Не вказано жодного поля для зміни');
  const r = await applyEdit(post, changes, user.username, b.note);
  await moveCategoryCount(post.category, newCat);
  invalidate();
  res.json({ _id, version: r.version, changed_fields: r.changed });
}));

app.delete('/api/posts/:id', wrap(async (req, res) => {
  const { user, post, _id } = await loadEditablePost(req);
  if (req.query.hard === 'true') {
    if (user.role !== 'admin') throw new HttpError(403, 'Остаточно видалити пост може лише адміністратор');
    await col('posts').deleteOne({ _id });
    await Promise.all(['posts_history', 'post_votes', 'post_views_daily', 'notifications']
      .map(c => col(c).deleteMany({ post_id: _id })));
    await col('users').updateOne({ _id: post.author.user_id }, { $inc: { 'statistics.posts_count': -1 } });
    await col('categories').updateOne({ _id: post.category.category_id }, { $inc: { 'statistics.posts_count': -1 } });
    invalidate();
    return res.json({ deleted: true });
  }
  const r = await applyEdit(post, { status: 'archived' }, user.username, 'архівовано');
  invalidate();
  res.json({ archived: true, version: r.version });
}));

app.get('/api/posts/:id/history', wrap(async (req, res) => {
  const { post, _id } = await loadEditablePost(req, { version: 1, title: 1, author: 1 });
  const rows = await col('posts_history').find({ post_id: _id }).sort({ version: -1 }).toArray();
  res.json({ post_id: _id, current_version: post.version,
    items: rows.map(h => ({ version: h.version, changed_by: h.changed_by, changed_fields: h.changed_fields,
                            note: h.note, changed_at: h.changed_at })) });
}));

app.get('/api/posts/:id/versions/:v', wrap(async (req, res) => {
  const { post, _id } = await loadEditablePost(req);
  const v = parseInt(req.params.v);
  if (!Number.isInteger(v) || v < 1) throw new HttpError(400, 'Номер версії має бути натуральним числом');
  if (v === post.version) {
    const snapshot = {};
    TRACKED.forEach(k => { if (post[k] !== undefined) snapshot[k] = post[k]; });
    return res.json({ version: v, current: true, snapshot });
  }
  const h = await col('posts_history').findOne({ post_id: _id, version: v });
  if (!h) throw new HttpError(404, 'Версії ' + v + ' немає в історії');
  res.json({ version: v, current: false, changed_by: h.changed_by, changed_at: h.changed_at, snapshot: h.snapshot });
}));

app.post('/api/posts/:id/rollback', wrap(async (req, res) => {
  const { user, post, _id } = await loadEditablePost(req);
  const v = parseInt(bodyOf(req).version);
  if (!Number.isInteger(v) || v < 1 || v >= post.version) throw new HttpError(400, 'Вкажіть version: попередня версія від 1 до ' + (post.version - 1));
  const h = await col('posts_history').findOne({ post_id: _id, version: v });
  if (!h) throw new HttpError(404, 'Версії ' + v + ' немає в історії');
  const r = await applyEdit(post, h.snapshot, user.username, 'відкат до версії ' + v);   // відкат створює нову версію
  await moveCategoryCount(post.category, h.snapshot.category);
  invalidate();
  res.json({ _id, restored_from: v, version: r.version, changed_fields: r.changed });
}));

// ---------- рейтинг: лайк / дизлайк ----------
app.post('/api/posts/:id/vote', wrap(async (req, res) => {
  const user = await getUser(uidOf(req));
  const type = bodyOf(req).type;
  if (!['like', 'dislike'].includes(type)) throw new HttpError(400, 'Тип голосу: like або dislike');
  const postId = toId(req.params.id, 'Некоректний ідентифікатор поста');
  if (!await col('posts').findOne({ _id: postId, status: 'published' }, { projection: { _id: 1 } })) {
    throw new HttpError(404, 'Пост не знайдено');
  }
  const votes = col('post_votes');
  const prev = await votes.findOne({ post_id: postId, user_id: user._id });
  const key = (t) => (t === 'like' ? 'statistics.likes' : 'statistics.dislikes');
  const inc = { 'statistics.likes': 0, 'statistics.dislikes': 0 };
  let myVote = null;
  if (!prev) {
    await votes.insertOne({ post_id: postId, user_id: user._id, type, created_at: new Date() });
    inc[key(type)] += 1; myVote = type;
  } else if (prev.type === type) {
    await votes.deleteOne({ _id: prev._id });
    inc[key(type)] -= 1;
  } else {
    await votes.updateOne({ _id: prev._id }, { $set: { type, created_at: new Date() } });
    inc[key(prev.type)] -= 1; inc[key(type)] += 1; myVote = type;
  }
  await col('posts').updateOne({ _id: postId }, { $inc: inc });
  invalidate('posts');
  const s = (await col('posts').findOne({ _id: postId }, { projection: { statistics: 1 } })).statistics;
  res.json({ likes: s.likes, dislikes: s.dislikes, rating: s.likes - s.dislikes, my_vote: myVote });
}));

// ---------- коментарі: дерево та додавання (до 5 рівнів вкладеності) ----------
const MAX_DEPTH = 5;
function buildTree(comments, includeAll) {
  const byParent = {};
  comments.forEach(c => { const k = c.parent_id ? c.parent_id.toString() : 'root'; (byParent[k] = byParent[k] || []).push(c); });
  const build = (key) => (byParent[key] || [])
    .filter(c => includeAll || c.status === 'approved')          // гілка під неприхваленим коментарем не потрапляє в дерево
    .sort((a, b) => a.created_at - b.created_at)
    .map(c => ({ comment_id: c.comment_id, parent_id: c.parent_id || null, depth: c.depth || 0,
                 author: c.author.username, text: c.text, status: c.status, likes: c.likes || 0,
                 created_at: c.created_at, replies: build(c.comment_id.toString()) }));
  return build('root');
}
const countTree = (nodes) => nodes.reduce((s, n) => s + 1 + countTree(n.replies), 0);

app.get('/api/posts/:id/comments', wrap(async (req, res) => {
  const _id = toId(req.params.id, 'Некоректний ідентифікатор поста');
  const post = await col('posts').findOne({ _id }, { projection: { comments: 1, status: 1, author: 1 } });
  if (!post) throw new HttpError(404, 'Пост не знайдено');
  let all = false;
  if (req.query.all === 'true') {
    const user = await getUser(uidOf(req));
    if (user.role !== 'admin' && !post.author.user_id.equals(user._id)) throw new HttpError(403, 'Усі коментарі бачить лише автор поста або адміністратор');
    all = true;
  } else if (post.status !== 'published') throw new HttpError(404, 'Пост не знайдено');
  const tree = buildTree(post.comments || [], all);
  res.json({ post_id: _id, total: countTree(tree), comments: tree });
}));

app.post('/api/posts/:id/comments', wrap(async (req, res) => {
  const user = await getUser(uidOf(req));
  const b = bodyOf(req);
  const text = String(b.text || '').trim();
  if (!text || text.length > 2000) throw new HttpError(400, 'Текст коментаря: від 1 до 2000 символів');
  const postId = toId(req.params.id, 'Некоректний ідентифікатор поста');
  const post = await col('posts').findOne({ _id: postId, status: 'published' }, { projection: { comments: 1 } });
  if (!post) throw new HttpError(404, 'Пост не знайдено');

  let parentId = null, depth = 0, path = [];
  if (b.parent_id) {
    parentId = toId(b.parent_id, 'Некоректний parent_id');
    const parent = (post.comments || []).find(c => c.comment_id.equals(parentId));
    if (!parent) throw new HttpError(404, 'Батьківський коментар не знайдено в цьому пості');
    if (parent.status !== 'approved') throw new HttpError(400, 'Відповідати можна лише на схвалені коментарі');
    depth = (parent.depth || 0) + 1;
    if (depth > MAX_DEPTH) throw new HttpError(400, 'Максимальна глибина вкладеності: ' + MAX_DEPTH);
    path = (parent.path || []).concat(parent.comment_id);        // шлях предків для швидкого пошуку гілки
  }
  const comment = { comment_id: new ObjectId(), parent_id: parentId, path, depth,
    author: { user_id: user._id, username: user.username }, text, status: 'pending', likes: 0, created_at: new Date() };
  await col('posts').updateOne({ _id: postId }, { $push: { comments: comment } });
  await col('users').updateOne({ _id: user._id }, { $inc: { 'statistics.comments_count': 1 } });
  res.status(201).json({ comment_id: comment.comment_id, depth, status: 'pending',
                         message: 'Коментар надіслано на модерацію' });
}));

// ---------- модерація коментарів (лише адміністратор) + сповіщення ----------
const MOD_STATUSES = ['pending', 'approved', 'rejected'];

async function notifyForComment(post, c) {
  const targets = new Map();
  if (!post.author.user_id.equals(c.author.user_id)) {
    targets.set(post.author.user_id.toString(), { id: post.author.user_id, type: 'new_comment' });
  }
  if (c.parent_id) {
    const parent = (post.comments || []).find(x => x.comment_id.equals(c.parent_id));
    if (parent && !parent.author.user_id.equals(c.author.user_id)) {
      targets.set(parent.author.user_id.toString(), { id: parent.author.user_id, type: 'reply' });
    }
  }
  for (const t of targets.values()) {
    await col('notifications').insertOne({ user_id: t.id, type: t.type, post_id: post._id, post_title: post.title,
      comment_id: c.comment_id, from_username: c.author.username, text: c.text.slice(0, 100),
      read: false, created_at: new Date() });
  }
}

app.get('/api/moderation/comments', wrap(async (req, res) => {
  await getUser(uidOf(req), ['admin']);
  const status = MOD_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
  const items = await col('posts').aggregate([
    { $unwind: '$comments' }, { $match: { 'comments.status': status } },
    { $sort: { 'comments.created_at': -1 } }, { $limit: 100 },
    { $project: { _id: 0, post_id: '$_id', post_title: '$title', comment_id: '$comments.comment_id',
                  author: '$comments.author.username', text: '$comments.text', depth: '$comments.depth',
                  status: '$comments.status', created_at: '$comments.created_at' } }
  ]).toArray();
  const counts = { pending: 0, approved: 0, rejected: 0 };
  (await col('posts').aggregate([{ $unwind: '$comments' },
    { $group: { _id: '$comments.status', n: { $sum: 1 } } }]).toArray()).forEach(r => { counts[r._id] = r.n; });
  res.json({ counts, items });
}));

app.post('/api/moderation/comments', wrap(async (req, res) => {
  const b = bodyOf(req);
  const moderator = await getUser(uidOf(req), ['admin']);
  if (!MOD_STATUSES.includes(b.status)) throw new HttpError(400, 'Статус: pending, approved або rejected');
  const postId = toId(b.post_id, 'Некоректний ідентифікатор поста');
  const commentId = toId(b.comment_id, 'Некоректний ідентифікатор коментаря');
  const post = await col('posts').findOne({ _id: postId, 'comments.comment_id': commentId });
  if (!post) throw new HttpError(404, 'Коментар не знайдено');
  const comment = post.comments.find(c => c.comment_id.equals(commentId));
  const old = comment.status;
  let delta = 0;                                             // лічильник враховує лише схвалені коментарі
  if (old !== 'approved' && b.status === 'approved') delta = 1;
  if (old === 'approved' && b.status !== 'approved') delta = -1;
  await col('posts').updateOne({ _id: postId, 'comments.comment_id': commentId }, {
    $set: { 'comments.$.status': b.status, 'comments.$.moderated_by': moderator.username,
            'comments.$.moderated_at': new Date() },
    $inc: { 'statistics.comments_count': delta }
  });
  if (old !== 'approved' && b.status === 'approved') await notifyForComment(post, comment);   // сповіщення лише після схвалення
  invalidate();
  res.json({ old, status: b.status });
}));

// ---------- сповіщення ----------
app.get('/api/notifications', wrap(async (req, res) => {
  const user = await getUser(uidOf(req));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 30));
  const filter = { user_id: user._id };
  if (req.query.unread === 'true') filter.read = false;
  const [items, unread] = await Promise.all([
    col('notifications').find(filter).sort({ created_at: -1, _id: -1 }).limit(limit).toArray(),
    col('notifications').countDocuments({ user_id: user._id, read: false })
  ]);
  res.json({ unread, items });
}));

app.post('/api/notifications/read', wrap(async (req, res) => {
  const user = await getUser(uidOf(req));
  const ids = bodyOf(req).ids;
  const filter = { user_id: user._id, read: false };
  if (Array.isArray(ids) && ids.length) filter._id = { $in: ids.filter(i => ObjectId.isValid(i)).map(i => new ObjectId(i)) };
  const r = await col('notifications').updateMany(filter, { $set: { read: true, read_at: new Date() } });
  res.json({ updated: r.modifiedCount });
}));

// ---------- аналітика для панелі (кешується на 60 секунд) ----------
app.get('/api/stats/dashboard', cached(60, 'stats'), wrap(async (req, res) => {
  const P = col('posts');
  const pub = { $match: { status: 'published' } };
  const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const [ov, users, topAuthors, categories, months, commentStatuses, tags, viewsByDay, cities, topPosts] = await Promise.all([
    P.aggregate([{ $group: { _id: null, posts: { $sum: 1 },
      published: { $sum: { $cond: [{ $eq: ['$status', 'published'] }, 1, 0] } },
      views: { $sum: '$statistics.views' }, likes: { $sum: '$statistics.likes' }, dislikes: { $sum: '$statistics.dislikes' },
      comments: { $sum: { $size: { $ifNull: ['$comments', []] } } } } }]).toArray(),
    col('users').countDocuments({ status: 'active' }),
    P.aggregate([pub, { $group: { _id: '$author.user_id', username: { $first: '$author.username' }, posts: { $sum: 1 },
      views: { $sum: '$statistics.views' }, likes: { $sum: '$statistics.likes' } } },
      { $sort: { posts: -1, views: -1, username: 1 } }, { $limit: 10 },
      { $project: { _id: 0, username: 1, posts: 1, views: 1, likes: 1 } }]).toArray(),
    P.aggregate([pub, { $group: { _id: '$category.name', posts: { $sum: 1 }, views: { $sum: '$statistics.views' } } },
      { $sort: { posts: -1, _id: 1 } }, { $project: { _id: 0, category: '$_id', posts: 1, views: 1 } }]).toArray(),
    P.aggregate([pub, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$published_at' } },
      posts: { $sum: 1 }, views: { $sum: '$statistics.views' } } }, { $sort: { _id: 1 } },
      { $project: { _id: 0, month: '$_id', posts: 1, views: 1 } }]).toArray(),
    P.aggregate([{ $unwind: '$comments' }, { $group: { _id: '$comments.status', count: { $sum: 1 } } },
      { $sort: { _id: 1 } }, { $project: { _id: 0, status: '$_id', count: 1 } }]).toArray(),
    P.aggregate([pub, { $unwind: '$tags' }, { $group: { _id: '$tags', posts: { $sum: 1 } } },
      { $sort: { posts: -1, _id: 1 } }, { $limit: 10 }, { $project: { _id: 0, tag: '$_id', posts: 1 } }]).toArray(),
    col('post_views_daily').aggregate([{ $match: { day: { $gte: since } } },
      { $group: { _id: '$day', views: { $sum: '$count' } } }, { $sort: { _id: 1 } },
      { $project: { _id: 0, day: '$_id', views: 1 } }]).toArray(),
    P.aggregate([pub, { $match: { 'location.place': { $exists: true } } },
      { $group: { _id: '$location.place', posts: { $sum: 1 } } }, { $sort: { posts: -1, _id: 1 } },
      { $project: { _id: 0, city: '$_id', posts: 1 } }]).toArray(),
    P.aggregate([pub, { $sort: { 'statistics.views': -1 } }, { $limit: 5 },
      { $project: { _id: 0, title: 1, views: '$statistics.views', likes: '$statistics.likes' } }]).toArray()
  ]);
  const overview = Object.assign({ users }, ov[0] || {});
  delete overview._id;
  res.json({ generated_at: new Date(), overview, topAuthors, categories, months, commentStatuses, tags, viewsByDay, cities, topPosts });
}));

// ---------- кеш: статистика та очищення ----------
app.get('/api/cache/stats', (req, res) => res.json(cache.stats()));
app.delete('/api/cache', wrap(async (req, res) => {
  await getUser(uidOf(req), ['admin']);
  res.json({ cleared: cache.clear() });
}));

// ---------- помилки ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Маршрут не знайдено: ' + req.method + ' ' + req.originalUrl }));
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некоректний JSON у тілі запиту' });
  console.error(err);
  res.status(500).json({ error: 'Внутрішня помилка сервера' });
});

// ---------- запуск ----------
async function ensure(coll, keys, opts) {
  try { await col(coll).createIndex(keys, opts || {}); }
  catch (e) { console.warn('Індекс ' + coll + ' ' + JSON.stringify(keys) + ': ' + e.message); }
}
client.connect().then(async () => {
  db = client.db('blog_system');
  await ensure('posts', { title: 'text', excerpt: 'text', content: 'text' },
    { name: 'posts_text', default_language: 'none', weights: { title: 10, excerpt: 5, content: 1 } });
  await ensure('posts', { location: '2dsphere' });
  await ensure('posts_history', { post_id: 1, version: -1 }, { unique: true });
  await ensure('post_votes', { post_id: 1, user_id: 1 }, { unique: true });
  await ensure('post_views_daily', { post_id: 1, day: 1 }, { unique: true });
  await ensure('notifications', { user_id: 1, read: 1, created_at: -1 });
  app.listen(3000, () => console.log('Сервер працює: http://localhost:3000  (опис API: http://localhost:3000/api)'));
}).catch(err => {
  console.error('Не вдалося підключитися до MongoDB:', err.message);
  process.exit(1);
});