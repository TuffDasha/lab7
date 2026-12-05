// 05_level2.js: теги, повнотекстовий пошук, рейтинги, пагінація, перегляди, модерація
const bs = db.getSiblingDB("blog_system");
const table = (t, data) => { print("\n=== " + t + " ==="); console.table(data); };
const day = (d) => new Date(d).toISOString().slice(0, 10);
const DAY = 24 * 3600 * 1000;

// Резервна копія постів: усі демонстраційні зміни відкотимо в кінці
bs.posts_backup.drop();
bs.posts.aggregate([{ $match: {} }, { $out: "posts_backup" }]).toArray();
print("Резервна копія posts: " + bs.posts_backup.countDocuments() + " документів (відновимо в кінці)");

// =====================================================================
print("\n########## 1. ТЕГИ ##########");
table("Хмара тегів (топ-10)", bs.posts.aggregate([
  { $match: { status: "published" } }, { $unwind: "$tags" },
  { $group: { _id: "$tags", posts: { $sum: 1 } } }, { $sort: { posts: -1, _id: 1 } }, { $limit: 10 },
  { $project: { _id: 0, tag: "$_id", posts: 1 } }]).toArray());

bs.posts.createIndex({ tags: 1 });
const sample = bs.posts.findOne({ status: "published", "tags.1": { $exists: true } });
const t1 = sample.tags[0], t2 = sample.tags[1];
print("\nДля прикладу беремо два теги: «" + t1 + "» і «" + t2 + "»");
const brief = (arr) => arr.map(p => ({ title: p.title, tags: p.tags.join(", ") }));
const proj = { title: 1, tags: 1, _id: 0 };
table("Пости, що мають УСІ теги ($all)",
  brief(bs.posts.find({ status: "published", tags: { $all: [t1, t2] } }, proj).toArray()));
table("Пости, що мають ХОЧА Б ОДИН із тегів ($in)",
  brief(bs.posts.find({ status: "published", tags: { $in: [t1, t2] } }, proj).toArray()));
table("Пости з тегом «" + t1 + "», але БЕЗ «" + t2 + "»",
  brief(bs.posts.find({ status: "published", tags: { $in: [t1], $nin: [t2] } }, proj).toArray()));

// керування тегами: $addToSet не створює дублікатів, $pull видаляє
const tagsOf = () => bs.posts.findOne({ _id: sample._id }).tags.join(", ");
print("\nТеги поста до змін:        " + tagsOf());
bs.posts.updateOne({ _id: sample._id }, { $addToSet: { tags: "новий-тег" } });
bs.posts.updateOne({ _id: sample._id }, { $addToSet: { tags: "новий-тег" } });   // повтор: дубліката не буде
print("Після двох $addToSet:      " + tagsOf());
bs.posts.updateOne({ _id: sample._id }, { $pull: { tags: "новий-тег" } });
print("Після $pull:               " + tagsOf());

// =====================================================================
print("\n########## 2. ПОВНОТЕКСТОВИЙ ПОШУК ##########");
try { bs.posts.dropIndex("posts_text"); } catch (e) {}
print(bs.posts.createIndex({ title: "text", excerpt: "text", content: "text" },
  { name: "posts_text", default_language: "none", weights: { title: 10, excerpt: 5, content: 1 } }));
const search = (q) => bs.posts.find({ status: "published", $text: { $search: q } },
    { _id: 0, title: 1, score: { $meta: "textScore" } })
  .sort({ score: { $meta: "textScore" } }).limit(5).toArray()
  .map(p => ({ title: p.title, score: Math.round(p.score * 100) / 100 }));
table("Пошук: MongoDB", search("MongoDB"));
table("Пошук: Docker Kubernetes (хоча б одне слово)", search("Docker Kubernetes"));
table("Точна фраза: \"Docker для початківців\"", search("\"Docker для початківців\""));
table("Виключення слова: MongoDB -PostgreSQL", search("MongoDB -PostgreSQL"));

// =====================================================================
print("\n########## 3. РЕЙТИНГИ: ЛАЙКИ ТА ДИЗЛАЙКИ ##########");
bs.post_votes.drop();
bs.createCollection("post_votes", { validator: { $jsonSchema: {
  bsonType: "object", required: ["post_id", "user_id", "type", "created_at"],
  properties: { post_id: { bsonType: "objectId" }, user_id: { bsonType: "objectId" },
                type: { enum: ["like", "dislike"] }, created_at: { bsonType: "date" } } } } });
bs.post_votes.createIndex({ post_id: 1, user_id: 1 }, { unique: true });   // один голос користувача за пост

function vote(postId, userId, type) {
  const prev = bs.post_votes.findOne({ post_id: postId, user_id: userId });
  const key = (t) => t === "like" ? "statistics.likes" : "statistics.dislikes";
  const inc = { "statistics.likes": 0, "statistics.dislikes": 0 };
  let action;
  if (!prev) {
    bs.post_votes.insertOne({ post_id: postId, user_id: userId, type, created_at: new Date() });
    inc[key(type)] += 1; action = "новий голос";
  } else if (prev.type === type) {
    bs.post_votes.deleteOne({ _id: prev._id });
    inc[key(type)] -= 1; action = "голос скасовано";
  } else {
    bs.post_votes.updateOne({ _id: prev._id }, { $set: { type, created_at: new Date() } });
    inc[key(prev.type)] -= 1; inc[key(type)] += 1; action = "голос змінено";
  }
  bs.posts.updateOne({ _id: postId }, { $inc: inc });
  const s = bs.posts.findOne({ _id: postId }, { statistics: 1 }).statistics;
  return { дія: action + " (" + type + ")", likes: s.likes, dislikes: s.dislikes, рейтинг: s.likes - s.dislikes };
}
const votePost = bs.posts.findOne({ status: "published" }, { title: 1 });
const [u1, u2] = bs.users.find({ role: "reader" }).limit(2).toArray();
print("Пост: " + votePost.title + "\nГолосують: " + u1.username + " і " + u2.username);
const s0 = bs.posts.findOne({ _id: votePost._id }).statistics;
const steps = [{ дія: "початковий стан", likes: s0.likes, dislikes: s0.dislikes, рейтинг: s0.likes - s0.dislikes }];
steps.push(vote(votePost._id, u1._id, "like"));
steps.push(vote(votePost._id, u2._id, "like"));
steps.push(vote(votePost._id, u1._id, "like"));      // повторний клік: голос скасовується
steps.push(vote(votePost._id, u1._id, "dislike"));
steps.push(vote(votePost._id, u1._id, "like"));      // зміна з дизлайка на лайк
table("Послідовність голосів", steps);
try {
  bs.post_votes.insertOne({ post_id: votePost._id, user_id: u2._id, type: "like", created_at: new Date() });
} catch (e) { print("Дубль голосу відхилено унікальним індексом (код " + e.code + ")"); }

table("Топ-5 постів за рейтингом (лайки мінус дизлайки)", bs.posts.aggregate([
  { $match: { status: "published" } },
  { $project: { _id: 0, title: 1, likes: "$statistics.likes", dislikes: "$statistics.dislikes",
                rating: { $subtract: ["$statistics.likes", "$statistics.dislikes"] } } },
  { $sort: { rating: -1, title: 1 } }, { $limit: 5 }]).toArray());

// =====================================================================
print("\n########## 4. ПАГІНАЦІЯ ЧЕРЕЗ AGGREGATION PIPELINE ##########");
function page(n, perPage, filter) {
  const r = bs.posts.aggregate([
    { $match: Object.assign({ status: "published" }, filter || {}) },
    { $sort: { published_at: -1, _id: -1 } },
    { $facet: {
        items: [{ $skip: (n - 1) * perPage }, { $limit: perPage },
                { $project: { _id: 0, title: 1, author: "$author.username", published_at: 1 } }],
        total: [{ $count: "count" }] } }
  ]).toArray()[0];
  const total = r.total.length ? r.total[0].count : 0;
  return { page: n, perPage, total, pages: Math.ceil(total / perPage),
           items: r.items.map(p => ({ title: p.title, author: p.author, date: day(p.published_at) })) };
}
const showPage = (p) => { print("\nСторінка " + p.page + " з " + p.pages + " (на сторінці " + p.perPage +
                              ", усього постів: " + p.total + ")"); console.table(p.items); };
const p1 = page(1, 10);
showPage(p1); showPage(page(2, 10)); showPage(page(p1.pages, 10));
const cat = bs.categories.findOne({ slug: "devops" });
print("\nПагінація з фільтром за категорією «" + cat.name + "», по 3 пости:");
showPage(page(1, 3, { "category.category_id": cat._id }));

// =====================================================================
print("\n########## 5. СТАТИСТИКА ПЕРЕГЛЯДІВ ##########");
bs.post_views_daily.drop();
bs.post_views_daily.createIndex({ post_id: 1, day: 1 }, { unique: true });
function registerView(postId, dayStr) {
  bs.posts.updateOne({ _id: postId }, { $inc: { "statistics.views": 1 } });                // атомарний лічильник
  bs.post_views_daily.updateOne({ post_id: postId, day: dayStr }, { $inc: { count: 1 } }, { upsert: true });
}
const viewPost = bs.posts.findOne({ status: "published" }, { title: 1, statistics: 1 });
const viewsBefore = viewPost.statistics.views;
for (let i = 0; i < 5; i++) registerView(viewPost._id, day(Date.now()));
for (let i = 0; i < 3; i++) registerView(viewPost._id, day(Date.now() - DAY));
for (let i = 0; i < 2; i++) registerView(viewPost._id, day(Date.now() - 2 * DAY));
print("Пост: " + viewPost.title);
print("Переглядів до: " + viewsBefore + ", після 10 переглядів: " +
      bs.posts.findOne({ _id: viewPost._id }).statistics.views);
table("Перегляди за днями", bs.post_views_daily.find({ post_id: viewPost._id }, { _id: 0, day: 1, count: 1 })
  .sort({ day: -1 }).toArray());
table("Топ-5 постів за переглядами", bs.posts.aggregate([
  { $match: { status: "published" } },
  { $project: { _id: 0, title: 1, views: "$statistics.views" } },
  { $sort: { views: -1 } }, { $limit: 5 }]).toArray());

// =====================================================================
print("\n########## 6. МОДЕРАЦІЯ КОМЕНТАРІВ ##########");
const byStatus = () => bs.posts.aggregate([{ $unwind: "$comments" },
  { $group: { _id: "$comments.status", comments: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray();
table("Коментарі за статусами ДО модерації", byStatus());

const pending = () => bs.posts.aggregate([
  { $unwind: "$comments" }, { $match: { "comments.status": "pending" } },
  { $project: { _id: 0, post_id: "$_id", post: "$title", comment_id: "$comments.comment_id",
                author: "$comments.author.username", text: "$comments.text" } },
  { $limit: 5 }]).toArray();
const queue = pending();
table("Черга модерації (перші 5 коментарів «очікує перевірки»)",
  queue.map(c => ({ post: c.post.slice(0, 40), author: c.author, text: c.text.slice(0, 45) })));

function moderate(postId, commentId, newStatus, by) {
  const post = bs.posts.findOne({ _id: postId });
  const old = post.comments.find(c => c.comment_id.equals(commentId)).status;
  let delta = 0;
  if (old !== "approved" && newStatus === "approved") delta = 1;
  if (old === "approved" && newStatus !== "approved") delta = -1;
  bs.posts.updateOne({ _id: postId, "comments.comment_id": commentId },
    { $set: { "comments.$.status": newStatus, "comments.$.moderated_by": by, "comments.$.moderated_at": new Date() },
      $inc: { "statistics.comments_count": delta } });
  return { коментар: commentId.toString().slice(-6), було: old, стало: newStatus,
           "схвалених у пості": bs.posts.findOne({ _id: postId }).statistics.comments_count };
}
table("Рішення модератора", [
  moderate(queue[0].post_id, queue[0].comment_id, "approved", "oksana_admin"),
  moderate(queue[1].post_id, queue[1].comment_id, "rejected", "oksana_admin"),
  moderate(queue[0].post_id, queue[0].comment_id, "rejected", "andriy_admin")     // схвалений пізніше відхилено
]);

// новий коментар завжди потрапляє на модерацію
const target = bs.posts.findOne({ status: "published" });
const reader = bs.users.findOne({ role: "reader" });
const approvedNow = (id) => bs.posts.findOne({ _id: id }).comments.filter(c => c.status === "approved").length;
const before = approvedNow(target._id);
bs.posts.updateOne({ _id: target._id }, { $push: { comments: {
  comment_id: new ObjectId(), parent_id: null, author: { user_id: reader._id, username: reader.username },
  text: "Новий коментар, що чекає на перевірку.", status: "pending", likes: 0, created_at: new Date() } } });
print("\nДодано новий коментар. Схвалених коментарів (бачать читачі) до: " + before +
      ", після: " + approvedNow(target._id) + " (новий має статус pending)");
table("Коментарі за статусами ПІСЛЯ модерації", byStatus());

// =====================================================================
// Відновлення даних: посилання на пости лишаються тими самими
bs.posts.deleteMany({});
bs.posts.insertMany(bs.posts_backup.find().toArray());
bs.posts_backup.drop();
bs.post_votes.deleteMany({});
bs.post_views_daily.deleteMany({});
print("\nДемонстраційні зміни скасовано. Постів: " + bs.posts.countDocuments());