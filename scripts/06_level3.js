// 06_level3.js: геолокація, версіонування постів, вкладені коментарі, сповіщення авторів
const bs = db.getSiblingDB("blog_system");
const table = (t, data) => { print("\n=== " + t + " ==="); console.table(data); };
const when = (d) => new Date(d).toISOString().replace("T", " ").slice(0, 19);
const cut = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

// =====================================================================
print("\n########## 1. ГЕОЛОКАЦІЯ ПОСТІВ ##########");
// Дані зберігаються в базі й надалі використовуються вебзастосунком (рядок GeoJSON: [довгота, широта])
const cities = [
  ["Київ", 30.52, 50.45], ["Львів", 24.03, 49.84], ["Харків", 36.23, 49.99], ["Одеса", 30.73, 46.48],
  ["Дніпро", 35.04, 48.46], ["Запоріжжя", 35.14, 47.84], ["Вінниця", 28.47, 49.23],
  ["Івано-Франківськ", 24.71, 48.92], ["Чернівці", 25.94, 48.29], ["Полтава", 34.55, 49.59],
  ["Ужгород", 22.30, 48.62], ["Луцьк", 25.33, 50.75]
];
bs.posts.find({}, { slug: 1 }).sort({ slug: 1 }).toArray().forEach((p, i) => {
  const [place, lon, lat] = cities[i % cities.length];
  const jitter = ((i * 37) % 21 - 10) / 100;                    // зсув до 0.1°, щоб точки не збігалися
  bs.posts.updateOne({ _id: p._id }, { $set: { location: { type: "Point", place,
    coordinates: [Math.round((lon + jitter) * 1000) / 1000, Math.round((lat - jitter / 2) * 1000) / 1000] } } });
});
print("Індекс: " + bs.posts.createIndex({ location: "2dsphere" }));

table("Пости за містами", bs.posts.aggregate([
  { $group: { _id: "$location.place", posts: { $sum: 1 } } }, { $sort: { posts: -1, _id: 1 } },
  { $project: { _id: 0, city: "$_id", posts: 1 } }]).toArray());

const kyiv = { type: "Point", coordinates: [30.52, 50.45] };
const lviv = { type: "Point", coordinates: [24.03, 49.84] };
const odesa = { type: "Point", coordinates: [30.73, 46.48] };

table("1. $near: опубліковані пости в радіусі 350 км від Києва (від найближчих)",
  bs.posts.find({ status: "published", location: { $near: { $geometry: kyiv, $maxDistance: 350000 } } },
                { _id: 0, title: 1, "location.place": 1 }).limit(8).toArray()
    .map(p => ({ title: cut(p.title, 55), place: p.location.place })));

table("2. $geoNear: відстань від Львова до постів, км (8 найближчих)",
  bs.posts.aggregate([
    { $geoNear: { near: lviv, distanceField: "dist_km", distanceMultiplier: 0.001, spherical: true,
                  query: { status: "published" } } },
    { $limit: 8 },
    { $project: { _id: 0, title: { $substrCP: ["$title", 0, 50] }, place: "$location.place",
                  km: { $round: ["$dist_km", 0] } } }
  ]).toArray());

table("3. $geoWithin + $centerSphere: пости в радіусі 300 км від Одеси",
  bs.posts.find({ status: "published", location: { $geoWithin: { $centerSphere: [odesa.coordinates, 300 / 6378.1] } } },
                { _id: 0, title: 1, "location.place": 1 }).limit(8).toArray()
    .map(p => ({ title: cut(p.title, 55), place: p.location.place })));

const west = { type: "Polygon", coordinates: [[[22, 47.5], [26.5, 47.5], [26.5, 51.5], [22, 51.5], [22, 47.5]]] };
table("4. $geoWithin + Polygon: пости Західної України",
  bs.posts.aggregate([
    { $match: { status: "published", location: { $geoWithin: { $geometry: west } } } },
    { $group: { _id: "$location.place", posts: { $sum: 1 } } }, { $sort: { posts: -1, _id: 1 } },
    { $project: { _id: 0, city: "$_id", posts: 1 } }]).toArray());

const ex = bs.posts.find({ location: { $near: { $geometry: kyiv, $maxDistance: 350000 } } }).explain("executionStats");
print("\nПлан запиту $near: " +
  (JSON.stringify(ex.queryPlanner.winningPlan).includes("GEO_NEAR_2DSPHERE") ? "GEO_NEAR_2DSPHERE (індекс 2dsphere)" : "інший") +
  "; переглянуто ключів: " + ex.executionStats.totalKeysExamined + ", документів: " + ex.executionStats.totalDocsExamined +
  ", повернуто: " + ex.executionStats.nReturned);

// =====================================================================
// Далі демонстрація змінює пости: робимо резервну копію й відновимо її в кінці
bs.posts_backup.drop();
bs.posts.aggregate([{ $match: {} }, { $out: "posts_backup" }]).toArray();
print("\nРезервна копія posts: " + bs.posts_backup.countDocuments() + " документів (відновимо наприкінці)");

// =====================================================================
print("\n########## 2. ВЕРСІОНУВАННЯ ПОСТІВ ##########");
const TRACKED = ["title", "excerpt", "content", "tags", "category", "status", "featured_image"];
bs.posts_history.drop();
bs.posts_history.createIndex({ post_id: 1, version: -1 }, { unique: true });

const snapshotOf = (p) => { const s = {}; TRACKED.forEach(k => { if (p[k] !== undefined) s[k] = p[k]; }); return s; };

// Рядок історії з версією v зберігає стан поста ДО зміни (тобто стан версії v)
function editPost(postId, changes, user, note) {
  const cur = bs.posts.findOne({ _id: postId });
  const changed = Object.keys(changes).filter(k => JSON.stringify(cur[k]) !== JSON.stringify(changes[k]));
  if (!changed.length) return "без змін";
  const h = bs.posts_history.insertOne({ post_id: postId, version: cur.version, snapshot: snapshotOf(cur),
    changed_fields: changed, changed_by: user, note: note || null, changed_at: new Date() });
  try {
    // version у фільтрі: оптимістичне блокування, зміна за застарілою версією не виконається
    const r = bs.posts.updateOne({ _id: postId, version: cur.version },
      { $set: Object.assign({}, changes, { updated_at: new Date() }), $inc: { version: 1 } });
    if (r.modifiedCount !== 1) { bs.posts_history.deleteOne({ _id: h.insertedId }); return "конфлікт версій"; }
    return "версія " + cur.version + " → " + (cur.version + 1);
  } catch (e) {                                              // схема відхилила зміну: запис історії не потрібен
    bs.posts_history.deleteOne({ _id: h.insertedId });
    return "ВІДХИЛЕНО схемою (код " + e.code + ")";
  }
}
function rollbackTo(postId, toVersion, user) {               // відкат теж створює нову версію, нічого не губиться
  const h = bs.posts_history.findOne({ post_id: postId, version: toVersion });
  if (!h) return "версії " + toVersion + " немає в історії";
  return editPost(postId, h.snapshot, user, "відкат до версії " + toVersion);
}
function stateAt(postId, v) {
  const h = bs.posts_history.findOne({ post_id: postId, version: v });
  if (h) return h.snapshot;
  const cur = bs.posts.findOne({ _id: postId });
  return cur.version === v ? snapshotOf(cur) : null;
}
const showField = (k, s) => k === "content" ? s[k].length + " символів" : cut(JSON.stringify(s[k]), 45);
function diff(postId, a, b) {
  const A = stateAt(postId, a), B = stateAt(postId, b);
  return TRACKED.filter(k => JSON.stringify(A[k]) !== JSON.stringify(B[k]))
    .map(k => ({ поле: k, ["версія " + a]: showField(k, A), ["версія " + b]: showField(k, B) }));
}

const vp = bs.posts.findOne({ slug: "databases-1" });
const vid = vp._id;
const state = () => { const p = bs.posts.findOne({ _id: vid }); return { версія: p.version, назва: cut(p.title, 55),
  теги: p.tags.join(", "), "довжина тексту": p.content.length }; };
print("Пост: " + vp.title + " (автор " + vp.author.username + ")");
table("Початковий стан", [state()]);

table("Результат редагувань", [
  { редагування: "1. нова назва", результат: editPost(vid, { title: vp.title + " (оновлено)" }, vp.author.username, "уточнено назву") },
  { редагування: "2. доповнено текст і теги", результат: editPost(vid,
      { content: vp.content + " Додатково розглянуто типові помилки та способи їх уникнути.",
        tags: vp.tags.concat("редагування") }, vp.author.username) },
  { редагування: "3. новий короткий опис", результат: editPost(vid, { excerpt: "Оновлений короткий опис статті" }, "oksana_admin", "правка модератора") }
]);
table("Стан після трьох редагувань", [state()]);

const histRows = () => bs.posts_history.find({ post_id: vid }).sort({ version: 1 }).toArray().map(h => ({
  версія: h.version, змінив: h.changed_by, "змінені поля": h.changed_fields.join(", "),
  примітка: h.note || "", коли: when(h.changed_at) }));
table("Історія змін поста (кожен рядок це стан до наступної зміни)", histRows());
table("Порівняння версії 1 з поточною (4)", diff(vid, 1, 4));
table("Стан поста у версії 2 (з історії)", [{ назва: cut(stateAt(vid, 2).title, 55),
  теги: stateAt(vid, 2).tags.join(", "), "довжина тексту": stateAt(vid, 2).content.length }]);

const stale = bs.posts.updateOne({ _id: vid, version: 1 }, { $set: { title: "Конфлікт" }, $inc: { version: 1 } });
print("\nСпроба змінити за застарілою версією 1: matchedCount = " + stale.matchedCount +
      " (0 означає, що зміну відхилено, бо хтось уже оновив пост)");
const hBefore = bs.posts_history.countDocuments({ post_id: vid });
table("Некоректні редагування (схема їх відхиляє, історія не засмічується)", [
  { редагування: "текст коротший за 100 символів", результат: editPost(vid, { content: "Коротко" }, "oksana_admin") },
  { редагування: "назва з двох символів", результат: editPost(vid, { title: "ab" }, "oksana_admin") }
]);
print("Записів історії до: " + hBefore + ", після: " + bs.posts_history.countDocuments({ post_id: vid }));

print("\nВідкат до версії 1: " + rollbackTo(vid, 1, "oksana_admin"));
table("Стан після відкату (вміст як на початку, але версія збільшилась)", [state()]);
table("Історія після відкату", histRows());

// =====================================================================
print("\n########## 3. СПОВІЩЕННЯ ТА ВКЛАДЕНІ КОМЕНТАРІ ##########");
bs.notifications.drop();
bs.createCollection("notifications", { validator: { $jsonSchema: {
  bsonType: "object", required: ["user_id", "type", "post_id", "read", "created_at"],
  properties: { user_id: { bsonType: "objectId" }, type: { enum: ["new_comment", "reply"] },
                post_id: { bsonType: "objectId" }, read: { bsonType: "bool" }, created_at: { bsonType: "date" } } } } });
bs.notifications.createIndex({ user_id: 1, read: 1, created_at: -1 });
bs.notifications.createIndex({ created_at: 1 }, { name: "notifications_ttl", expireAfterSeconds: 90 * 24 * 3600 });

const MAX_DEPTH = 5;
function addComment(postId, user, text, parentId) {
  const post = bs.posts.findOne({ _id: postId }, { comments: 1 });
  let path = [], depth = 0;
  if (parentId) {
    const parent = post.comments.find(c => c.comment_id.equals(parentId));
    if (!parent) throw new Error("Батьківський коментар не знайдено в цьому пості");
    depth = (parent.depth || 0) + 1;
    if (depth > MAX_DEPTH) throw new Error("Максимальна глибина вкладеності: " + MAX_DEPTH);
    path = (parent.path || []).concat(parent.comment_id);        // «матеріалізований шлях» предків
  }
  const c = { comment_id: new ObjectId(), parent_id: parentId || null, path, depth,
              author: { user_id: user._id, username: user.username }, text, status: "pending",
              likes: 0, created_at: new Date() };
  bs.posts.updateOne({ _id: postId }, { $push: { comments: c } });
  return c;
}
function notifyForComment(post, c) {
  const rec = {};
  if (!post.author.user_id.equals(c.author.user_id)) rec[post.author.user_id.toString()] = { id: post.author.user_id, type: "new_comment" };
  if (c.parent_id) {
    const parent = post.comments.find(x => x.comment_id.equals(c.parent_id));
    if (parent && !parent.author.user_id.equals(c.author.user_id)) rec[parent.author.user_id.toString()] = { id: parent.author.user_id, type: "reply" };
  }
  Object.values(rec).forEach(r => bs.notifications.insertOne({ user_id: r.id, type: r.type, post_id: post._id,
    post_title: post.title, comment_id: c.comment_id, from_username: c.author.username,
    text: cut(c.text, 100), read: false, created_at: new Date() }));
}
function moderate(postId, commentId, newStatus, by) {
  const post = bs.posts.findOne({ _id: postId });
  const c = post.comments.find(x => x.comment_id.equals(commentId));
  const old = c.status;
  if (old === newStatus) return;
  let delta = 0;
  if (old !== "approved" && newStatus === "approved") delta = 1;
  if (old === "approved" && newStatus !== "approved") delta = -1;
  bs.posts.updateOne({ _id: postId, "comments.comment_id": commentId },
    { $set: { "comments.$.status": newStatus, "comments.$.moderated_by": by, "comments.$.moderated_at": new Date() },
      $inc: { "statistics.comments_count": delta } });
  if (old !== "approved" && newStatus === "approved") notifyForComment(post, c);   // сповіщення лише після схвалення
}
function buildTree(comments, onlyApproved) {                       // рекурсивна побудова дерева за parent_id
  const byParent = {};
  comments.forEach(c => { const k = c.parent_id ? c.parent_id.toString() : "root"; (byParent[k] = byParent[k] || []).push(c); });
  const build = (key) => (byParent[key] || [])
    .filter(c => !onlyApproved || c.status === "approved")           // гілка під відхиленим коментарем не потрапляє в дерево
    .map(c => ({ comment: c, children: build(c.comment_id.toString()) }));
  return build("root");
}
function printTree(nodes, indent) {
  if (!nodes.length) { print(indent + "(порожньо)"); return; }
  nodes.forEach(n => { print(indent + "└─ [" + n.comment.status + "] " + n.comment.author.username + ": " + cut(n.comment.text, 60));
                       printTree2(n.children, indent + "    "); });
}
function printTree2(nodes, indent) {
  nodes.forEach(n => { print(indent + "└─ [" + n.comment.status + "] " + n.comment.author.username + ": " + cut(n.comment.text, 60));
                       printTree2(n.children, indent + "    "); });
}

// Демонстраційний пост: чисте обговорення
const cpost = bs.posts.findOne({ slug: "devops-1" });
const cid = cpost._id;
bs.posts.updateOne({ _id: cid }, { $set: { comments: [], "statistics.comments_count": 0 } });
const author = bs.users.findOne({ _id: cpost.author.user_id });
const [r1, r2, r3] = bs.users.find({ role: "reader" }).sort({ username: 1 }).limit(3).toArray();
print("Пост: " + cpost.title + "\nАвтор поста: " + author.username + "; читачі: " + [r1, r2, r3].map(u => u.username).join(", "));

const c1 = addComment(cid, r1, "Чудова стаття! Особливо корисний розділ про налаштування.", null);
const c2 = addComment(cid, author, "Дякую! Радий, що стаття допомогла.", c1.comment_id);
const c3 = addComment(cid, r1, "А чи є приклад для великих проєктів?", c2.comment_id);
const c4 = addComment(cid, r2, "Підтримую питання, цікаво також про продуктивність.", c1.comment_id);
const c5 = addComment(cid, r3, "Не погоджуюсь із третім пунктом статті.", null);
const c6 = addComment(cid, r2, "Спробуйте подивитися на це з іншого боку.", c5.comment_id);
const allComments = () => bs.posts.findOne({ _id: cid }).comments;

print("\n=== Дерево коментарів, яке бачить модератор (усі статуси) ===");
printTree2(buildTree(allComments(), false), "");
print("\n=== Що бачить читач (лише схвалені): усі коментарі ще на модерації ===");
printTree(buildTree(allComments(), true), "");
print("\nСповіщень до схвалення: " + bs.notifications.countDocuments());

[c1, c2, c3, c4, c5].forEach(c => moderate(cid, c.comment_id, "approved", "oksana_admin"));
moderate(cid, c6.comment_id, "rejected", "oksana_admin");
print("\n=== Читач після модерації (схвалено 5, відповідь на третій коментар відхилено) ===");
printTree(buildTree(allComments(), true), "");
moderate(cid, c5.comment_id, "rejected", "andriy_admin");
print("\n=== Після відхилення коментаря " + r3.username + ": зникла вся його гілка ===");
printTree(buildTree(allComments(), true), "");
print("\nСхвалених коментарів у пості (statistics.comments_count): " +
      bs.posts.findOne({ _id: cid }).statistics.comments_count);

let last = c3;                                                     // перевірка обмеження глибини
for (let i = 0; i < 3; i++) last = addComment(cid, r1, "Відповідь рівня " + (last.depth + 1), last.comment_id);
try { addComment(cid, r1, "Занадто глибока відповідь", last.comment_id); }
catch (e) { print("\nСпроба глибшої відповіді: " + e.message); }
table("Вкладеність коментарів (глибина → кількість)", bs.posts.aggregate([
  { $match: { _id: cid } }, { $unwind: "$comments" },
  { $group: { _id: "$comments.depth", comments: { $sum: 1 } } }, { $sort: { _id: 1 } },
  { $project: { _id: 0, depth: "$_id", comments: 1 } }]).toArray());
table("Кількість відповідей на коментарі", bs.posts.aggregate([
  { $match: { _id: cid } }, { $unwind: "$comments" }, { $match: { "comments.parent_id": { $ne: null } } },
  { $group: { _id: "$comments.parent_id", replies: { $sum: 1 } } }, { $sort: { replies: -1 } }]).toArray()
  .map(r => { const p = allComments().find(c => c.comment_id.equals(r._id));
              return { "коментар": p.author.username + ": " + cut(p.text, 40), "відповідей": r.replies }; }));

// ---------- сповіщення ----------
const names = {}; bs.users.find({}, { username: 1 }).forEach(u => { names[u._id.toString()] = u.username; });
const TYPE_UA = { new_comment: "новий коментар до вашого поста", reply: "відповідь на ваш коментар" };
const unread = () => bs.notifications.aggregate([{ $match: { read: false } },
  { $group: { _id: "$user_id", unread: { $sum: 1 } } }, { $sort: { unread: -1, _id: 1 } }]).toArray()
  .map(r => ({ користувач: names[r._id.toString()], "непрочитаних сповіщень": r.unread }));
table("Непрочитані сповіщення за користувачами", unread());
table("Сповіщення автора поста " + author.username, bs.notifications.find({ user_id: author._id })
  .sort({ created_at: 1, _id: 1 }).toArray().map(n => ({ тип: TYPE_UA[n.type], від: n.from_username,
    текст: cut(n.text, 45), прочитане: n.read })));
table("Сповіщення читача " + r1.username, bs.notifications.find({ user_id: r1._id })
  .sort({ created_at: 1, _id: 1 }).toArray().map(n => ({ тип: TYPE_UA[n.type], від: n.from_username,
    текст: cut(n.text, 45), прочитане: n.read })));
const mr = bs.notifications.updateMany({ user_id: author._id, read: false }, { $set: { read: true, read_at: new Date() } });
print("\n" + author.username + " відкрив сповіщення: позначено прочитаними " + mr.modifiedCount);
table("Непрочитані сповіщення після прочитання", unread());

// =====================================================================
// Відновлення даних: геолокація залишається, решта демонстраційних змін скасовується
bs.posts.deleteMany({});
bs.posts.insertMany(bs.posts_backup.find().toArray());
bs.posts_backup.drop();
bs.posts_history.deleteMany({});
bs.notifications.deleteMany({});
print("\nДемонстраційні зміни скасовано. Постів: " + bs.posts.countDocuments() +
      ", із геолокацією: " + bs.posts.countDocuments({ location: { $exists: true } }));