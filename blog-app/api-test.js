// api-test.js: автоматична перевірка REST API (потрібен запущений server.js та Node.js 18+)
const BASE = process.env.BASE || 'http://localhost:3000';
const rows = [];
let postId = null;

async function call(method, path, { user, body } = {}) {
  const t = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, user ? { 'X-User-Id': user._id } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* без тіла */ }
  return { status: res.status, data, cache: res.headers.get('x-cache'), ms: Date.now() - t };
}

async function test(title, method, path, opts, expected, verify) {
  const r = await call(method, path, opts);
  let ok = r.status === expected, note = '';
  if (ok && verify) {
    const v = verify(r.data, r);
    if (v === false) { ok = false; note = 'неочікувана відповідь'; } else if (typeof v === 'string') note = v;
  }
  if (!ok && !note && r.data && r.data.error) note = r.data.error.slice(0, 50);
  rows.push({ '№': rows.length + 1, перевірка: title, запит: method + ' ' + path.slice(0, 42),
              очікувалось: expected, отримано: r.status, мс: r.ms, результат: ok ? 'OK' : 'ПОМИЛКА', примітка: note });
  return r;
}

(async () => {
  let admin;
  try {
    // ---------- підготовка ----------
    const users = (await call('GET', '/api/users')).data;
    const U = (n) => users.find(u => u.username === n);
    admin = U('oksana_admin');
    const author = U('ivan_dev'), other = U('maria_code'), reader = U('anna_reader');
    if (!admin || !author || !other || !reader) throw new Error('Тестових користувачів не знайдено: запустіть scripts/02_seed.js');
    const cat = (await call('GET', '/api/categories')).data[0];
    const longText = 'Тестовий пост, створений автоматично через REST API для перевірки версіонування. '.repeat(3);
    const title0 = 'REST API: перевірка версіонування';

    // ---------- загальні ----------
    await test('Опис API', 'GET', '/api', {}, 200, d => d.endpoints.length + ' маршрутів');
    await test('Список постів (перший запит)', 'GET', '/api/posts?page=1&perPage=3', {}, 200, (d, r) => 'X-Cache: ' + r.cache + ', знайдено ' + d.total);
    await test('Той самий запит ще раз', 'GET', '/api/posts?page=1&perPage=3', {}, 200, (d, r) => r.cache === 'HIT' ? 'X-Cache: HIT' : false);
    await test('Повнотекстовий пошук', 'GET', '/api/posts?q=MongoDB', {}, 200, d => 'знайдено ' + d.total);
    await test('Фільтр за кількома тегами', 'GET', '/api/posts?tags=docker,aws&mode=any', {}, 200, d => 'знайдено ' + d.total);
    await test('Некоректний ідентифікатор', 'GET', '/api/posts/abc', {}, 400);
    await test('Невідомий маршрут', 'GET', '/api/unknown', {}, 404);
    await test('Голос без автентифікації', 'POST', '/api/posts/000000000000000000000000/vote', { body: { type: 'like' } }, 401);

    // ---------- створення поста та права ----------
    const base = { title: title0, category_id: cat._id, content: longText, tags: 'rest, api, тест', lat: 50.45, lon: 30.52, place: 'Київ' };
    await test('Читач не може створити пост', 'POST', '/api/posts', { user: reader, body: base }, 403);
    await test('Занадто короткий текст', 'POST', '/api/posts', { user: author, body: Object.assign({}, base, { content: 'Коротко' }) }, 400);
    const created = await test('Автор створює пост', 'POST', '/api/posts', { user: author, body: base }, 201, d => 'версія ' + d.version);
    postId = created.data._id;
    await test('Читання поста', 'GET', '/api/posts/' + postId, {}, 200, d => 'переглядів: ' + d.statistics.views);

    // ---------- версіонування ----------
    await test('Інший автор не може редагувати', 'PUT', '/api/posts/' + postId, { user: other, body: { title: 'Чужа правка' } }, 403);
    await test('Автор редагує назву', 'PUT', '/api/posts/' + postId, { user: author, body: { title: title0 + ' (оновлено)', note: 'уточнено назву' } }, 200, d => d.version === 2 ? 'версія 2' : false);
    await test('Редагування за застарілою версією', 'PUT', '/api/posts/' + postId, { user: author, body: { title: 'Конфлікт', expected_version: 1 } }, 409);
    await test('Некоректне редагування (короткий текст)', 'PUT', '/api/posts/' + postId, { user: author, body: { content: 'Коротко' } }, 400);
    await test('Редагування без полів', 'PUT', '/api/posts/' + postId, { user: author, body: {} }, 400);
    await test('Адмін змінює теги', 'PUT', '/api/posts/' + postId, { user: admin, body: { tags: ['rest', 'api', 'версії'] } }, 200, d => d.version === 3 ? 'версія 3' : false);
    await test('Історія редагувань', 'GET', '/api/posts/' + postId + '/history', { user: author }, 200, d => d.items.length === 2 ? 'записів: 2, поточна версія ' + d.current_version : false);
    await test('Історія недоступна читачу', 'GET', '/api/posts/' + postId + '/history', { user: reader }, 403);
    await test('Стан поста у версії 1', 'GET', '/api/posts/' + postId + '/versions/1', { user: author }, 200, d => d.snapshot.title === title0 ? 'назва початкова' : false);
    await test('Відкат до версії 1', 'POST', '/api/posts/' + postId + '/rollback', { user: author, body: { version: 1 } }, 200, d => d.version === 4 ? 'нова версія 4' : false);
    await test('Відкат до неіснуючої версії', 'POST', '/api/posts/' + postId + '/rollback', { user: author, body: { version: 99 } }, 400);
    await test('Після відкату назва початкова', 'GET', '/api/posts/' + postId, {}, 200, d => d.title === title0 ? 'назва відновлена' : false);

    // ---------- вкладені коментарі, модерація та сповіщення ----------
    const c1 = await test('Читач додає коментар', 'POST', '/api/posts/' + postId + '/comments', { user: reader, body: { text: 'Корисний пост, дякую!' } }, 201, d => d.status);
    const id1 = c1.data.comment_id;
    await test('Відповідь на неперевірений коментар', 'POST', '/api/posts/' + postId + '/comments', { user: author, body: { text: 'Дякую!', parent_id: id1 } }, 400);
    await test('Дерево коментарів до модерації', 'GET', '/api/posts/' + postId + '/comments', {}, 200, d => d.total === 0 ? 'схвалених: 0' : false);
    await test('Читач не модерує', 'POST', '/api/moderation/comments', { user: reader, body: { post_id: postId, comment_id: id1, status: 'approved' } }, 403);
    await test('Адмін схвалює коментар', 'POST', '/api/moderation/comments', { user: admin, body: { post_id: postId, comment_id: id1, status: 'approved' } }, 200, d => d.old + ' → ' + d.status);
    const c2 = await test('Автор відповідає (рівень 1)', 'POST', '/api/posts/' + postId + '/comments', { user: author, body: { text: 'Радий, що стаття корисна.', parent_id: id1 } }, 201, d => 'depth ' + d.depth);
    await test('Адмін схвалює відповідь', 'POST', '/api/moderation/comments', { user: admin, body: { post_id: postId, comment_id: c2.data.comment_id, status: 'approved' } }, 200);
    await test('Дерево коментарів після модерації', 'GET', '/api/posts/' + postId + '/comments', {}, 200, d => d.total === 2 && d.comments[0].replies.length === 1 ? 'корінь 1, відповідь 1' : false);
    await test('Сповіщення автора поста', 'GET', '/api/notifications?unread=true', { user: author }, 200, d => d.items.some(n => n.post_id === postId && n.type === 'new_comment') ? 'новий коментар, непрочитаних ' + d.unread : false);
    await test('Сповіщення автора коментаря', 'GET', '/api/notifications?unread=true', { user: reader }, 200, d => d.items.some(n => n.post_id === postId && n.type === 'reply') ? 'відповідь на коментар' : false);
    await test('Позначити сповіщення прочитаними', 'POST', '/api/notifications/read', { user: author, body: {} }, 200, d => 'позначено: ' + d.updated);
    await test('Після цього непрочитаних немає', 'GET', '/api/notifications?unread=true', { user: author }, 200, d => d.items.some(n => n.post_id === postId) ? false : 'для цього поста: 0');
    await test('Сповіщення без автентифікації', 'GET', '/api/notifications', {}, 401);

    // ---------- геолокація ----------
    await test('Пости поруч із Києвом', 'GET', '/api/posts/nearby?lat=50.45&lon=30.52&radius=30', {}, 200, d => d.items.some(p => p._id === postId) ? 'знайдено ' + d.count + ', є тестовий пост' : false);
    await test('Некоректні координати', 'GET', '/api/posts/nearby?lat=999&lon=30', {}, 400);
    await test('Усі точки для карти', 'GET', '/api/posts/geo', {}, 200, d => d.length + ' точок');

    // ---------- аналітика та кеш ----------
    await test('Очищення кешу (адмін)', 'DELETE', '/api/cache', { user: admin }, 200, d => 'видалено записів: ' + d.cleared);
    await test('Очищення кешу (читач)', 'DELETE', '/api/cache', { user: reader }, 403);
    await test('Дашборд: перший запит', 'GET', '/api/stats/dashboard', {}, 200, (d, r) => r.cache === 'MISS' ? 'X-Cache: MISS, постів ' + d.overview.published : false);
    await test('Дашборд: з кешу', 'GET', '/api/stats/dashboard', {}, 200, (d, r) => r.cache === 'HIT' ? 'X-Cache: HIT' : false);
    await test('Дашборд без кешу', 'GET', '/api/stats/dashboard?nocache=1', {}, 200, (d, r) => 'X-Cache: ' + r.cache);
    await test('Статистика кешу', 'GET', '/api/cache/stats', {}, 200, d => 'записів ' + d.entries + ', влучань ' + d.hit_rate_percent + '%');

    // ---------- архівація та видалення ----------
    await test('Інший автор не може архівувати', 'DELETE', '/api/posts/' + postId, { user: other }, 403);
    await test('Автор архівує пост', 'DELETE', '/api/posts/' + postId, { user: author }, 200, d => d.archived ? 'версія ' + d.version : false);
    await test('Архівований пост недоступний', 'GET', '/api/posts/' + postId, {}, 404);
    await test('Автор не видаляє остаточно', 'DELETE', '/api/posts/' + postId + '?hard=true', { user: author }, 403);
    await test('Адмін видаляє остаточно', 'DELETE', '/api/posts/' + postId + '?hard=true', { user: admin }, 200);
    postId = null;
  } catch (e) {
    console.error('\nТест перервано:', e.message);
  } finally {
    if (postId && admin) await call('DELETE', '/api/posts/' + postId + '?hard=true', { user: admin });   // прибирання
  }
  const half = Math.ceil(rows.length / 2);
  console.log('\n=== Тести REST API (частина 1) ===');
  console.table(rows.slice(0, half));
  console.log('\n=== Тести REST API (частина 2) ===');
  console.table(rows.slice(half));
  const ok = rows.filter(r => r.результат === 'OK').length;
  console.log('\nУспішно: ' + ok + ' з ' + rows.length + (ok === rows.length ? '. Усі перевірки пройдено.' : '. Є помилки, дивіться таблицю.'));
})();