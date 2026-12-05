// 03_aggregations.js: агрегаційні запити зі статистикою блогу
const bs = db.getSiblingDB("blog_system");
const table = (title, cursor) => { print("\n=== " + title + " ==="); console.table(cursor.toArray()); };

// ---------- 1. Топ-10 авторів за кількістю постів ----------
table("1. Топ-10 авторів за кількістю опублікованих постів",
  bs.posts.aggregate([
    { $match: { status: "published" } },
    { $group: { _id: "$author.user_id", username: { $first: "$author.username" },
                posts_count: { $sum: 1 },
                total_views: { $sum: "$statistics.views" },
                total_likes: { $sum: "$statistics.likes" } } },
    { $sort: { posts_count: -1, total_views: -1, username: 1 } },
    { $limit: 10 },
    { $project: { _id: 0, username: 1, posts_count: 1, total_views: 1, total_likes: 1,
                  avg_views_per_post: { $round: [{ $divide: ["$total_views", "$posts_count"] }, 0] } } }
  ]));

// ---------- 2. Популярні категорії ----------
table("2. Популярні категорії за кількістю постів",
  bs.posts.aggregate([
    { $match: { status: "published" } },
    { $group: { _id: "$category.category_id", category_name: { $first: "$category.name" },
                posts_count: { $sum: 1 },
                total_views: { $sum: "$statistics.views" },
                avg_likes: { $avg: "$statistics.likes" } } },
    { $sort: { posts_count: -1, total_views: -1, category_name: 1 } },
    { $project: { _id: 0, category_name: 1, posts_count: 1, total_views: 1,
                  avg_likes: { $round: ["$avg_likes", 1] } } }
  ]));

// ---------- 3. Статистика коментарів ----------
table("3. Статистика коментарів (загальна та середня на пост)",
  bs.posts.aggregate([
    { $match: { status: "published" } },
    { $project: {
        total: { $size: "$comments" },
        approved: { $size: { $filter: { input: "$comments", cond: { $eq: ["$$this.status", "approved"] } } } } } },
    { $group: { _id: null, total_posts: { $sum: 1 },
                total_comments: { $sum: "$total" },
                approved_comments: { $sum: "$approved" },
                avg_comments_per_post: { $avg: "$total" },
                max_comments_on_post: { $max: "$total" } } },
    { $project: { _id: 0, total_posts: 1, total_comments: 1, approved_comments: 1,
                  avg_comments_per_post: { $round: ["$avg_comments_per_post", 2] }, max_comments_on_post: 1 } }
  ]));

table("3а. Коментарі за статусами модерації",
  bs.posts.aggregate([
    { $unwind: "$comments" },
    { $group: { _id: "$comments.status", comments: { $sum: 1 } } },
    { $sort: { comments: -1 } }
  ]));

table("3б. П'ять найбільш коментованих постів",
  bs.posts.aggregate([
    { $project: { _id: 0, title: 1, author: "$author.username", comments: { $size: "$comments" } } },
    { $sort: { comments: -1, title: 1 } },
    { $limit: 5 }
  ]));

// ---------- 4. Додаткова статистика ----------
table("4. Топ-10 тегів",
  bs.posts.aggregate([
    { $match: { status: "published" } },
    { $unwind: "$tags" },
    { $group: { _id: "$tags", posts_count: { $sum: 1 }, avg_views: { $avg: "$statistics.views" } } },
    { $sort: { posts_count: -1, _id: 1 } },
    { $limit: 10 },
    { $project: { _id: 0, tag: "$_id", posts_count: 1, avg_views: { $round: ["$avg_views", 0] } } }
  ]));

table("5. Публікації за місяцями",
  bs.posts.aggregate([
    { $match: { status: "published" } },
    { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$published_at" } },
                posts: { $sum: 1 }, views: { $sum: "$statistics.views" } } },
    { $sort: { _id: 1 } },
    { $project: { _id: 0, month: "$_id", posts: 1, views: 1 } }
  ]));