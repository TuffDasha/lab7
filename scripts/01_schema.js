// 01_schema.js: колекції блог-системи з валідацією схеми та унікальними індексами
const bs = db.getSiblingDB("blog_system");
bs.dropDatabase();

const opts = { validationLevel: "strict", validationAction: "error" };

// ---------- users ----------
bs.createCollection("users", Object.assign({ validator: { $jsonSchema: {
  bsonType: "object",
  required: ["username", "email", "password_hash", "role", "created_at"],
  properties: {
    username: { bsonType: "string", minLength: 3, maxLength: 30 },
    email: { bsonType: "string", pattern: "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$" },
    password_hash: { bsonType: "string", minLength: 60 },
    role: { enum: ["admin", "author", "reader"] },
    status: { enum: ["active", "suspended", "deleted"] },
    profile: { bsonType: "object", properties: {
      full_name: { bsonType: "string" }, bio: { bsonType: "string" },
      avatar_url: { bsonType: "string" }, website: { bsonType: ["string", "null"] } } },
    statistics: { bsonType: "object", properties: {
      posts_count: { bsonType: "number", minimum: 0 }, comments_count: { bsonType: "number", minimum: 0 } } },
    created_at: { bsonType: "date" },
    last_login: { bsonType: "date" }
  }
} } }, opts));

// ---------- categories ----------
bs.createCollection("categories", Object.assign({ validator: { $jsonSchema: {
  bsonType: "object",
  required: ["name", "slug", "created_at"],
  properties: {
    name: { bsonType: "string", minLength: 2, maxLength: 50 },
    slug: { bsonType: "string", pattern: "^[a-z0-9-]+$" },
    description: { bsonType: "string" },
    parent_id: { bsonType: ["objectId", "null"] },
    statistics: { bsonType: "object", properties: { posts_count: { bsonType: "number", minimum: 0 } } },
    created_at: { bsonType: "date" }
  }
} } }, opts));

// ---------- posts ----------
bs.createCollection("posts", Object.assign({ validator: { $jsonSchema: {
  bsonType: "object",
  required: ["title", "slug", "content", "author", "category", "status", "created_at"],
  properties: {
    title: { bsonType: "string", minLength: 3, maxLength: 200 },
    slug: { bsonType: "string", pattern: "^[a-z0-9-]+$" },
    content: { bsonType: "string", minLength: 100 },
    excerpt: { bsonType: "string" },
    author: { bsonType: "object", required: ["user_id", "username"], properties: {
      user_id: { bsonType: "objectId" }, username: { bsonType: "string" }, avatar_url: { bsonType: "string" } } },
    category: { bsonType: "object", required: ["category_id", "name"], properties: {
      category_id: { bsonType: "objectId" }, name: { bsonType: "string" } } },
    tags: { bsonType: "array", maxItems: 10, uniqueItems: true, items: { bsonType: "string", minLength: 1 } },
    featured_image: { bsonType: "string" },
    status: { enum: ["draft", "published", "archived"] },
    comments: { bsonType: "array", items: { bsonType: "object",
      required: ["comment_id", "author", "text", "created_at"],
      properties: {
        comment_id: { bsonType: "objectId" },
        parent_id: { bsonType: ["objectId", "null"] },
        author: { bsonType: "object", required: ["user_id", "username"], properties: {
          user_id: { bsonType: "objectId" }, username: { bsonType: "string" } } },
        text: { bsonType: "string", minLength: 1, maxLength: 2000 },
        status: { enum: ["pending", "approved", "rejected"] },
        likes: { bsonType: "number", minimum: 0 },
        created_at: { bsonType: "date" }
      } } },
    statistics: { bsonType: "object", properties: {
      views: { bsonType: "number", minimum: 0 }, likes: { bsonType: "number", minimum: 0 },
      dislikes: { bsonType: "number", minimum: 0 }, comments_count: { bsonType: "number", minimum: 0 } } },
    location: { bsonType: "object", required: ["type", "coordinates"], properties: {
      type: { enum: ["Point"] },
      coordinates: { bsonType: "array", minItems: 2, maxItems: 2, items: { bsonType: "number" } } } },
    version: { bsonType: "number", minimum: 1 },
    created_at: { bsonType: "date" },
    updated_at: { bsonType: "date" },
    published_at: { bsonType: "date" }
  }
} } }, opts));

print("Колекції: " + bs.getCollectionNames().join(", "));

// ---------- унікальні індекси ----------
bs.users.createIndex({ username: 1 }, { unique: true });
bs.users.createIndex({ email: 1 }, { unique: true });
bs.posts.createIndex({ slug: 1 }, { unique: true });
bs.categories.createIndex({ slug: 1 }, { unique: true });
bs.categories.createIndex({ name: 1 }, { unique: true });
["users", "posts", "categories"].forEach(c =>
  print("Унікальні індекси " + c + ": " +
    bs[c].getIndexes().filter(i => i.unique).map(i => i.name).join(", ")));

// ---------- тести валідації ----------
function tryInsert(col, title, doc) {
  print("\n--- " + title + " ---");
  try { print("ВСТАВЛЕНО: " + bs[col].insertOne(doc).insertedId); }
  catch (e) { print("ВІДХИЛЕНО: " + (e.code === 121 ? "DocumentValidationFailure" : e.message) + " (код " + e.code + ")"); }
}
const goodUser = () => ({ username: "tester", email: "tester@blog.com", password_hash: "x".repeat(60),
                          role: "reader", created_at: new Date() });
const goodPost = () => ({ title: "Тестова стаття", slug: "test-post", content: "Т".repeat(120),
                          author: { user_id: new ObjectId(), username: "tester" },
                          category: { category_id: new ObjectId(), name: "Тест" },
                          tags: ["test"], status: "draft", created_at: new Date() });

print("\n########## ТЕСТИ КОРИСТУВАЧІВ ##########");
tryInsert("users", "1. Некоректний email", Object.assign(goodUser(), { email: "bad-email" }));
tryInsert("users", "2. Невідома роль «moderator»", Object.assign(goodUser(), { role: "moderator" }));
tryInsert("users", "3. Занадто коротке ім'я", Object.assign(goodUser(), { username: "ab" }));
tryInsert("users", "4. Короткий хеш пароля", Object.assign(goodUser(), { password_hash: "short" }));

print("\n########## ТЕСТИ ПОСТІВ ##########");
tryInsert("posts", "5. Занадто коротка назва", Object.assign(goodPost(), { title: "ab" }));
tryInsert("posts", "6. Некоректний slug", Object.assign(goodPost(), { slug: "Bad Slug!" }));
tryInsert("posts", "7. Контент коротший за 100 символів", Object.assign(goodPost(), { content: "Дуже коротко" }));
tryInsert("posts", "8. Невідомий статус", Object.assign(goodPost(), { status: "published_now" }));
const noAuthor = goodPost(); delete noAuthor.author;
tryInsert("posts", "9. Немає обов'язкового поля author", noAuthor);
tryInsert("posts", "10. Коментар зі статусом «spam»", Object.assign(goodPost(), { comments: [ {
  comment_id: new ObjectId(), author: { user_id: new ObjectId(), username: "x" },
  text: "Коментар", status: "spam", created_at: new Date() } ] }));

print("\n########## ТЕСТИ КАТЕГОРІЙ ##########");
tryInsert("categories", "11. Некоректний slug", { name: "Тест", slug: "Bad Slug", created_at: new Date() });

print("\n########## КОРЕКТНІ ДОКУМЕНТИ ##########");
tryInsert("users", "12. Коректний користувач", goodUser());
tryInsert("posts", "13. Коректний пост", goodPost());
tryInsert("categories", "14. Коректна категорія", { name: "Тест", slug: "test", created_at: new Date() });

bs.users.deleteMany({ username: "tester" });
bs.posts.deleteMany({ slug: "test-post" });
bs.categories.deleteMany({ slug: "test" });
print("\nПісля прибирання: users " + bs.users.countDocuments() + ", posts " + bs.posts.countDocuments() +
      ", categories " + bs.categories.countDocuments());