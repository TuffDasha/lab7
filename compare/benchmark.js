// benchmark.js: порівняння MongoDB та PostgreSQL на однакових даних та операціях
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const { Client } = require('pg');

const N = parseInt(process.env.POSTS) || 20000;                 // кількість постів
const MONGO_URL = process.env.MONGO_URL || 'mongodb://localhost:27017';
const PG = { host: 'localhost', port: 5433, user: 'postgres', password: 'password', database: 'blog_compare' };
const SQL_DIR = path.join(__dirname, '..', 'sql');

// ---------- детермінований генератор: однакові дані для обох баз ----------
let seed = 424242;
function rnd() {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const DAY = 24 * 3600 * 1000, NOW = Date.now();

const userNames = ['oksana_admin', 'andriy_admin', 'ivan_dev', 'maria_code', 'oleksandr_ops', 'natalia_data',
  'dmytro_sec', 'sofia_ux', 'vasyl_arch', 'tetiana_qa', 'bohdan_mobile', 'yulia_cloud',
  'anna_reader', 'taras_reader', 'olena_reader', 'mykola_reader', 'iryna_reader', 'pavlo_reader',
  'kateryna_reader', 'serhiy_reader'];
const catNames = ['Веброзробка', 'Бази даних', 'Мобільні додатки', 'DevOps', 'Штучний інтелект',
  'Хмарні технології', 'Безпека', 'UX/UI', 'Архітектура ПЗ', 'Тестування'];
const tagNames = ['javascript', 'python', 'mongodb', 'postgresql', 'react', 'nodejs', 'docker', 'kubernetes',
  'aws', 'typescript', 'vue', 'linux', 'git', 'api', 'security', 'testing', 'devops', 'cloud', 'ai', 'sql'];
const vocab = ('розробка система база даних запит індекс сервер клієнт застосунок код тест модуль мережа файл ' +
  'пам\'ять процес потік черга пакет проєкт команда версія реліз помилка рішення метод клас функція змінна ' +
  'інтерфейс структура алгоритм продуктивність безпека доступ користувач сторінка компонент сервіс контейнер ' +
  'розгортання моніторинг журнал конфігурація залежність бібліотека фреймворк документ колекція запис значення ' +
  'ключ поле схема модель шаблон').split(' ');
const rare = ['шардинг', 'реплікація', 'кластер', 'брокер', 'індексація'];
const words = (n) => Array.from({ length: n }, () => pick(vocab));
const iso = (d) => new Date(d).toISOString();

function generate() {
  const users = userNames.map((username, i) => ({ id: i + 1, username, role: i < 2 ? 'admin' : i < 12 ? 'author' : 'reader' }));
  const cats = catNames.map((name, i) => ({ id: i + 1, name, slug: 'cat-' + (i + 1) }));
  const tags = tagNames.map((name, i) => ({ id: i + 1, name }));
  const posts = [], comments = [], postTags = [];
  let cid = 0;
  for (let id = 1; id <= N; id++) {
    const author = users[int(0, 11)], cat = pick(cats);
    const r = rnd(), status = r < 0.9 ? 'published' : r < 0.95 ? 'draft' : 'archived';
    const created = new Date(NOW - Math.floor(rnd() * 365 * DAY));
    const tg = new Set(); const tn = int(1, 3);
    while (tg.size < tn) tg.add(pick(tags));
    const cw = words(45);
    if (rnd() < 0.03) cw.splice(int(0, cw.length), 0, pick(rare));
    const content = cw.join(' ');
    const t = words(5).join(' ');
    const p = { id, title: t[0].toUpperCase() + t.slice(1), slug: 'post-' + id, content, excerpt: content.slice(0, 100),
      author, cat, status, views: int(0, 3000), likes: int(0, 200), created, tags: [...tg], comments: [] };
    const cn = int(4, 12);
    for (let k = 0; k < cn; k++) {
      const q = rnd(), cu = pick(users);
      const c = { id: ++cid, post_id: id, user: cu, text: words(8).join(' '),
        status: q < 0.8 ? 'approved' : q < 0.92 ? 'pending' : 'rejected',
        created: new Date(created.getTime() + int(0, 30 * DAY)) };
      p.comments.push(c); comments.push(c);
    }
    tg.forEach(x => postTags.push([id, x.id]));
    posts.push(p);
  }
  return { users, cats, tags, posts, comments, postTags };
}

// ---------- вимірювання ----------
async function measure(fn, reps, warm) {
  for (let k = 0; k < (warm === undefined ? 3 : warm); k++) await fn(reps + k);    // прогрів
  const times = [];
  for (let i = 0; i < reps; i++) {
    const t = process.hrtime.bigint();
    await fn(i);
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  const s = [...times].sort((a, b) => a - b);
  const r2 = (x) => Math.round(x * 100) / 100;
  return { avg: r2(times.reduce((a, b) => a + b, 0) / times.length), median: r2(s[Math.floor(s.length / 2)]),
           p95: r2(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]) };
}
const timed = async (fn) => { const t = Date.now(); const r = await fn(); return [r, Date.now() - t]; };

async function connectPg() {
  for (let i = 1; i <= 15; i++) {
    const c = new Client(PG);
    try { await c.connect(); return c; }
    catch (e) { if (i === 15) throw new Error('PostgreSQL недоступний: ' + e.message); await new Promise(r => setTimeout(r, 2000)); }
  }
}
async function bulk(pg, table, cols, types, rows, batch) {
  for (let i = 0; i < rows.length; i += (batch || 5000)) {
    const chunk = rows.slice(i, i + (batch || 5000));
    const arrays = cols.map((_, c) => chunk.map(r => r[c]));
    const un = types.map((t, c) => '$' + (c + 1) + '::' + t + '[]').join(', ');
    await pg.query('INSERT INTO ' + table + ' (' + cols.join(', ') + ') SELECT * FROM unnest(' + un + ')', arrays);
  }
}
const mb = (bytes) => Math.round(bytes / 1048576 * 10) / 10;

(async () => {
  console.log('Параметри: постів ' + N + ', MongoDB ' + MONGO_URL + ', PostgreSQL localhost:' + PG.port);
  const pg = await connectPg();
  const mc = new MongoClient(MONGO_URL);
  await mc.connect();
  const mdb = mc.db('blog_compare');
  const P = mdb.collection('posts');

  const [data, tGen] = await timed(async () => generate());
  console.log('Дані згенеровано за ' + tGen + ' мс: постів ' + data.posts.length + ', коментарів ' + data.comments.length);
  const tagId = Object.fromEntries(data.tags.map(t => [t.name, t.id]));

  // ---------- завантаження MongoDB ----------
  await mdb.dropDatabase();
  const [, tMongoLoad] = await timed(async () => {
    for (let i = 0; i < data.posts.length; i += 2000) {
      await P.insertMany(data.posts.slice(i, i + 2000).map(p => ({
        _id: p.id, title: p.title, slug: p.slug, content: p.content, excerpt: p.excerpt,
        author: { user_id: p.author.id, username: p.author.username },
        category: { category_id: p.cat.id, name: p.cat.name },
        tags: p.tags.map(t => t.name), status: p.status, views: p.views, likes: p.likes, created_at: p.created,
        comments: p.comments.map(c => ({ comment_id: c.id, user_id: c.user.id, username: c.user.username,
                                         text: c.text, status: c.status, created_at: c.created }))
      })));
    }
  });
  const [, tMongoIdx] = await timed(async () => {
    await P.createIndex({ status: 1, created_at: -1 });
    await P.createIndex({ 'author.user_id': 1, created_at: -1 });
    await P.createIndex({ 'category.category_id': 1, status: 1 });
    await P.createIndex({ tags: 1, status: 1, created_at: -1 });
    await P.createIndex({ title: 'text', content: 'text' }, { default_language: 'none' });
  });

  // ---------- завантаження PostgreSQL ----------
  await pg.query(fs.readFileSync(path.join(SQL_DIR, '01_schema.sql'), 'utf8'));
  const [, tPgLoad] = await timed(async () => {
    await bulk(pg, 'users', ['user_id', 'username', 'role'], ['int', 'text', 'text'], data.users.map(u => [u.id, u.username, u.role]));
    await bulk(pg, 'categories', ['category_id', 'name', 'slug'], ['int', 'text', 'text'], data.cats.map(c => [c.id, c.name, c.slug]));
    await bulk(pg, 'tags', ['tag_id', 'name'], ['int', 'text'], data.tags.map(t => [t.id, t.name]));
    await bulk(pg, 'posts', ['post_id', 'title', 'slug', 'content', 'excerpt', 'author_id', 'category_id', 'status', 'views', 'likes', 'created_at'],
      ['int', 'text', 'text', 'text', 'text', 'int', 'int', 'text', 'int', 'int', 'timestamptz'],
      data.posts.map(p => [p.id, p.title, p.slug, p.content, p.excerpt, p.author.id, p.cat.id, p.status, p.views, p.likes, iso(p.created)]));
    await bulk(pg, 'post_tags', ['post_id', 'tag_id'], ['int', 'int'], data.postTags);
    await bulk(pg, 'comments', ['comment_id', 'post_id', 'user_id', 'text', 'status', 'created_at'],
      ['int', 'int', 'int', 'text', 'text', 'timestamptz'],
      data.comments.map(c => [c.id, c.post_id, c.user.id, c.text, c.status, iso(c.created)]));
  });
  const [, tPgIdx] = await timed(async () => {
    await pg.query(fs.readFileSync(path.join(SQL_DIR, '02_indexes.sql'), 'utf8'));
    await pg.query('ANALYZE');
  });

  console.log('\n=== Завантаження даних і створення індексів ===');
  console.table([
    { СУБД: 'MongoDB', 'завантаження, мс': tMongoLoad, 'індекси, мс': tMongoIdx },
    { СУБД: 'PostgreSQL', 'завантаження, мс': tPgLoad, 'індекси, мс': tPgIdx }
  ]);

  // ---------- перевірка еквівалентності даних ----------
  const q1 = async (sql, args) => (await pg.query(sql, args)).rows[0].c;
  const checks = [
    ['постів', await P.countDocuments(), await q1('SELECT COUNT(*)::int AS c FROM posts')],
    ['коментарів', (await P.aggregate([{ $group: { _id: null, c: { $sum: { $size: '$comments' } } } }]).toArray())[0].c,
                   await q1('SELECT COUNT(*)::int AS c FROM comments')],
    ['опублікованих постів з тегом docker', await P.countDocuments({ status: 'published', tags: 'docker' }),
      await q1("SELECT COUNT(*)::int AS c FROM tags t JOIN post_tags pt ON pt.tag_id = t.tag_id JOIN posts p ON p.post_id = pt.post_id WHERE t.name = 'docker' AND p.status = 'published'")],
    ['постів зі словом «шардинг»', await P.countDocuments({ $text: { $search: 'шардинг' } }),
      await q1("SELECT COUNT(*)::int AS c FROM posts WHERE search @@ plainto_tsquery('simple', 'шардинг')")]
  ];
  console.log('\n=== Перевірка еквівалентності даних ===');
  console.table(checks.map(([name, m, p]) => ({ перевірка: name, MongoDB: m, PostgreSQL: p, збігається: m === p ? 'так' : 'НІ' })));

  // ---------- операції ----------
  const pid = (i) => ((i * 7919) % N) + 1;
  const aid = (i) => (i % 12) + 1;
  let nextPost = N + 1, nextComment = data.comments.length + 1;
  const cmt = (i) => ({ user: data.users[i % data.users.length], text: words(8).join(' ') });

  const ops = [
    { name: 'Читання поста з коментарями, автором і тегами', reps: 300,
      mongo: (i) => P.findOne({ _id: pid(i) }),
      pg: (i) => pg.query(
        `SELECT p.*, u.username, c.name AS category,
           (SELECT array_agg(t.name) FROM post_tags pt JOIN tags t ON t.tag_id = pt.tag_id WHERE pt.post_id = p.post_id) AS tags,
           (SELECT json_agg(json_build_object('user', cu.username, 'text', cm.text, 'status', cm.status, 'created_at', cm.created_at) ORDER BY cm.created_at)
              FROM comments cm JOIN users cu ON cu.user_id = cm.user_id WHERE cm.post_id = p.post_id) AS comments
         FROM posts p JOIN users u ON u.user_id = p.author_id JOIN categories c ON c.category_id = p.category_id
         WHERE p.post_id = $1`, [pid(i)]) },
    { name: 'Стрічка: 20 останніх постів з кількістю коментарів', reps: 300,
      mongo: () => P.aggregate([{ $match: { status: 'published' } }, { $sort: { created_at: -1 } }, { $limit: 20 },
        { $project: { title: 1, 'author.username': 1, 'category.name': 1, created_at: 1, views: 1, comments_count: { $size: '$comments' } } }]).toArray(),
      pg: () => pg.query(
        `SELECT p.post_id, p.title, u.username, c.name AS category, p.created_at, p.views,
           (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.post_id) AS comments_count
         FROM posts p JOIN users u ON u.user_id = p.author_id JOIN categories c ON c.category_id = p.category_id
         WHERE p.status = 'published' ORDER BY p.created_at DESC LIMIT 20`) },
    { name: 'Пости за тегом: 20 найновіших', reps: 300,
      mongo: () => P.find({ status: 'published', tags: 'docker' }, { projection: { title: 1, 'author.username': 1, created_at: 1 } })
                     .sort({ created_at: -1 }).limit(20).toArray(),
      pg: () => pg.query(
        `SELECT p.post_id, p.title, u.username, p.created_at
         FROM tags t JOIN post_tags pt ON pt.tag_id = t.tag_id JOIN posts p ON p.post_id = pt.post_id
         JOIN users u ON u.user_id = p.author_id
         WHERE t.name = 'docker' AND p.status = 'published' ORDER BY p.created_at DESC LIMIT 20`) },
    { name: 'Пости автора: 20 найновіших', reps: 300,
      mongo: (i) => P.find({ 'author.user_id': aid(i) }, { projection: { title: 1, created_at: 1, views: 1 } })
                     .sort({ created_at: -1 }).limit(20).toArray(),
      pg: (i) => pg.query('SELECT post_id, title, created_at, views FROM posts WHERE author_id = $1 ORDER BY created_at DESC LIMIT 20', [aid(i)]) },
    { name: 'Повнотекстовий пошук (20 результатів)', reps: 100,
      mongo: () => P.find({ $text: { $search: 'шардинг' } }, { projection: { title: 1 } }).limit(20).toArray(),
      pg: () => pg.query("SELECT post_id, title FROM posts WHERE search @@ plainto_tsquery('simple', $1) LIMIT 20", ['шардинг']) },
    { name: 'Топ-10 авторів за кількістю постів (агрегація)', reps: 15,
      mongo: () => P.aggregate([{ $match: { status: 'published' } }, { $group: { _id: '$author.username', posts: { $sum: 1 } } },
                                { $sort: { posts: -1 } }, { $limit: 10 }]).toArray(),
      pg: () => pg.query(`SELECT u.username, COUNT(*) AS posts FROM posts p JOIN users u ON u.user_id = p.author_id
                          WHERE p.status = 'published' GROUP BY u.username ORDER BY posts DESC LIMIT 10`) },
    { name: 'Статистика за категоріями: пости, коментарі, перегляди', reps: 10,
      mongo: () => P.aggregate([{ $match: { status: 'published' } },
        { $group: { _id: '$category.name', posts: { $sum: 1 }, comments: { $sum: { $size: '$comments' } }, avg_views: { $avg: '$views' } } },
        { $sort: { posts: -1 } }]).toArray(),
      pg: () => pg.query(`SELECT c.name, COUNT(*) AS posts, SUM(x.cnt) AS comments, AVG(p.views) AS avg_views
        FROM posts p JOIN categories c ON c.category_id = p.category_id
        JOIN LATERAL (SELECT COUNT(*) AS cnt FROM comments cm WHERE cm.post_id = p.post_id) x ON TRUE
        WHERE p.status = 'published' GROUP BY c.name ORDER BY posts DESC`) },
    { name: 'Створення поста з 5 коментарями', reps: 100, write: true,
      mongo: async () => {
        const id = nextPost++, author = data.users[2], cat = data.cats[3];
        await P.insertOne({ _id: id, title: 'Новий пост ' + id, slug: 'new-' + id, content: words(45).join(' '), excerpt: 'Короткий опис',
          author: { user_id: author.id, username: author.username }, category: { category_id: cat.id, name: cat.name },
          tags: ['docker', 'aws'], status: 'published', views: 0, likes: 0, created_at: new Date(),
          comments: Array.from({ length: 5 }, () => { const c = cmt(id); return { comment_id: nextComment++, user_id: c.user.id,
            username: c.user.username, text: c.text, status: 'pending', created_at: new Date() }; }) });
      },
      pg: async () => {
        const id = nextPost++, c5 = Array.from({ length: 5 }, () => cmt(id));
        await pg.query('BEGIN');
        await pg.query(`INSERT INTO posts (post_id, title, slug, content, excerpt, author_id, category_id, status, views, likes, created_at)
                        VALUES ($1, $2, $3, $4, 'Короткий опис', 3, 4, 'published', 0, 0, now())`,
                       [id, 'Новий пост ' + id, 'new-' + id, words(45).join(' ')]);
        await pg.query('INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2), ($1, $3)', [id, tagId.docker, tagId.aws]);
        await pg.query(`INSERT INTO comments (comment_id, post_id, user_id, text, status, created_at)
                        SELECT * FROM unnest($1::int[], $2::int[], $3::int[], $4::text[], $5::text[], $6::timestamptz[])`,
          [c5.map(() => nextComment++), c5.map(() => id), c5.map(c => c.user.id), c5.map(c => c.text),
           c5.map(() => 'pending'), c5.map(() => iso(Date.now()))]);
        await pg.query('COMMIT');
      } },
    { name: 'Додавання коментаря до поста', reps: 200, write: true,
      mongo: (i) => { const c = cmt(i); return P.updateOne({ _id: pid(i) }, { $push: { comments: { comment_id: nextComment++,
        user_id: c.user.id, username: c.user.username, text: c.text, status: 'pending', created_at: new Date() } } }); },
      pg: (i) => { const c = cmt(i); return pg.query(`INSERT INTO comments (comment_id, post_id, user_id, text, status, created_at)
        VALUES ($1, $2, $3, $4, 'pending', now())`, [nextComment++, pid(i), c.user.id, c.text]); } },
    { name: 'Зміна імені користувача (денормалізація)', reps: 5, warm: 1, write: true,
      mongo: async (i) => { const u = (i % 12) + 1, nn = 'renamed_' + u + '_' + i;
        await P.updateMany({ 'author.user_id': u }, { $set: { 'author.username': nn } });
        await P.updateMany({ 'comments.user_id': u }, { $set: { 'comments.$[c].username': nn } }, { arrayFilters: [{ 'c.user_id': u }] }); },
      pg: (i) => { const u = (i % 12) + 1; return pg.query('UPDATE users SET username = $1 WHERE user_id = $2', ['renamed_' + u + '_' + i, u]); } }
  ];

  const results = [];
  for (const op of ops) {
    process.stdout.write('Вимірюється: ' + op.name + ' ... ');
    const m = await measure(op.mongo, op.reps, op.warm);
    const p = await measure(op.pg, op.reps, op.warm);
    const faster = m.avg < p.avg ? 'MongoDB ×' + (p.avg / m.avg).toFixed(1) : 'PostgreSQL ×' + (m.avg / p.avg).toFixed(1);
    results.push({ write: !!op.write, операція: op.name, повторів: op.reps, 'MongoDB, сер. мс': m.avg, 'PostgreSQL, сер. мс': p.avg,
                   'MongoDB, p95': m.p95, 'PostgreSQL, p95': p.p95, швидше: faster });
    console.log('готово');
  }
  const strip = (r) => { const { write, ...rest } = r; return rest; };
  console.log('\n=== Читання та агрегації (мс на операцію) ===');
  console.table(results.filter(r => !r.write).map(strip));
  console.log('\n=== Записи та зміни (мс на операцію) ===');
  console.table(results.filter(r => r.write).map(strip));

  // ---------- розміри даних ----------
  const ms = (await P.aggregate([{ $collStats: { storageStats: {} } }]).toArray())[0].storageStats;
  const ps = (await pg.query(`SELECT
      pg_table_size('posts') + pg_table_size('comments') + pg_table_size('post_tags') AS tbl,
      pg_indexes_size('posts') + pg_indexes_size('comments') + pg_indexes_size('post_tags') AS idx`)).rows[0];
  console.log('\n=== Розмір даних на диску, МБ ===');
  console.table([
    { СУБД: 'MongoDB (колекція posts з вбудованими коментарями)', дані: mb(ms.storageSize), індекси: mb(ms.totalIndexSize), разом: mb(ms.storageSize + ms.totalIndexSize) },
    { СУБД: 'PostgreSQL (posts, comments, post_tags)', дані: mb(Number(ps.tbl)), індекси: mb(Number(ps.idx)), разом: mb(Number(ps.tbl) + Number(ps.idx)) }
  ]);

  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify({ posts: N, comments: data.comments.length, results,
    load: { mongo: { load_ms: tMongoLoad, index_ms: tMongoIdx }, postgres: { load_ms: tPgLoad, index_ms: tPgIdx } },
    size_mb: { mongo: mb(ms.storageSize + ms.totalIndexSize), postgres: mb(Number(ps.tbl) + Number(ps.idx)) } }, null, 2));
  console.log('\nРезультати збережено в compare/results.json');

  await pg.end();
  await mc.close();
})().catch(e => { console.error('\nПомилка:', e.message); process.exit(1); });