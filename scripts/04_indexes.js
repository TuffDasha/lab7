// 04_indexes.js: індекси для пошуку постів за автором, категорією й датою + порівняння швидкості
const bs = db.getSiblingDB("blog_system");

// ---------- 1. Індекси основної колекції ----------
bs.users.createIndex({ created_at: -1 });
bs.posts.createIndex({ "author.user_id": 1, created_at: -1 });                         // за автором і датою
bs.posts.createIndex({ "category.category_id": 1, status: 1, published_at: -1 });      // за категорією
bs.posts.createIndex({ status: 1, published_at: -1 });                                 // стрічка опублікованих
bs.posts.createIndex({ tags: 1 });                                                     // за тегами
bs.posts.createIndex({ created_at: -1 });                                              // за датою
print("Індекси posts:");
console.table(bs.posts.getIndexes().map(i => ({ name: i.name, key: JSON.stringify(i.key), unique: !!i.unique })));

// ---------- 2. Тестова колекція на 200 000 постів ----------
bs.posts_perf.drop();
const DAY = 24 * 3600 * 1000, nowMs = Date.now();
const authorsList = bs.users.find({ role: "author" }).toArray();
const catsList = bs.categories.find().toArray();
const tagsPool = ["javascript", "mongodb", "docker", "react", "python", "aws", "security", "testing"];
const statuses = ["published", "published", "published", "published", "published", "published",
                  "published", "published", "draft", "archived"];
const N = 200000;
let batch = [];
for (let i = 0; i < N; i++) {
  const a = authorsList[i % authorsList.length];
  const c = catsList[(i * 7) % catsList.length];
  const created = new Date(nowMs - Math.floor(Math.random() * 365 * DAY));
  batch.push({
    title: "Стаття " + i, slug: "perf-" + i,
    author: { user_id: a._id, username: a.username },
    category: { category_id: c._id, name: c.name },
    tags: [tagsPool[i % tagsPool.length], tagsPool[(i + 3) % tagsPool.length]],
    status: statuses[i % statuses.length],
    statistics: { views: i % 3000, likes: i % 200 },
    created_at: created, published_at: created
  });
  if (batch.length === 10000) { bs.posts_perf.insertMany(batch); batch = []; }
}
print("\nposts_perf: " + bs.posts_perf.countDocuments() + " документів");

// ---------- 3. Три запити ----------
const authorId = authorsList[0]._id, catId = catsList[0]._id;
const from = new Date(nowMs - 30 * DAY), to = new Date(nowMs - 27 * DAY);
const queries = [
  { name: "Q1: пости автора, найновіші 20",
    run: () => bs.posts_perf.find({ "author.user_id": authorId }).sort({ created_at: -1 }).limit(20) },
  { name: "Q2: опубліковані пости категорії, найновіші 20",
    run: () => bs.posts_perf.find({ "category.category_id": catId, status: "published" })
                            .sort({ published_at: -1 }).limit(20) },
  { name: "Q3: пости за 3 дні (діапазон дат)",
    run: () => bs.posts_perf.find({ created_at: { $gte: from, $lt: to } }) }
];
function measure() {
  return queries.map(q => {
    q.run().explain("executionStats");                               // прогрів
    const e = q.run().explain("executionStats");
    return { query: q.name,
             stage: JSON.stringify(e.queryPlanner.winningPlan).includes("IXSCAN") ? "IXSCAN" : "COLLSCAN",
             docsExamined: e.executionStats.totalDocsExamined,
             returned: e.executionStats.nReturned,
             ms: e.executionStats.executionTimeMillis };
  });
}

// ---------- 4. ДО індексів ----------
bs.posts_perf.dropIndexes();
print("\n=== ДО створення індексів ===");
const before = measure();
console.table(before);

// ---------- 5. Створення індексів ----------
print("\n=== Створення індексів ===");
print(bs.posts_perf.createIndex({ "author.user_id": 1, created_at: -1 }));
print(bs.posts_perf.createIndex({ "category.category_id": 1, status: 1, published_at: -1 }));
print(bs.posts_perf.createIndex({ created_at: -1 }));

// ---------- 6. ПІСЛЯ індексів ----------
print("\n=== ПІСЛЯ створення індексів ===");
const after = measure();
console.table(after);

print("\n=== Порівняння ===");
console.table(before.map((b, i) => ({
  query: b.query,
  before_ms: b.ms, after_ms: after[i].ms,
  before_docs: b.docsExamined, after_docs: after[i].docsExamined,
  stage_before: b.stage, stage_after: after[i].stage
})));