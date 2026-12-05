# Звіт з лабораторної роботи №7

## Загальна інформація
- ПІБ студента: Матяш Дарія Сергіївна
- Група: ІПЗ-31
- Тема: Повний цикл розробки NoSQL застосунку з інтеграцією
- Предметна область: блог-система (база `blog_system`, колекції `users`, `posts`, `categories`)
- Рівень виконання: 3
- Репозиторій: https://github.com/TuffDasha/lab7.git

## Структура проєкту

| Файл або папка | Зміст | Рівень |
|---|---|---|
| `scripts/01_schema.js` | колекції, валідація схеми, унікальні індекси | 1 |
| `scripts/02_seed.js` | наповнення даними (20 користувачів, 10 категорій, 50 постів, понад 200 коментарів) | 1 |
| `scripts/03_aggregations.js` | агрегації для статистики | 1 |
| `scripts/04_indexes.js` | індекси, порівняння швидкості | 1 |
| `blog-app/` | сервер Express та HTML-інтерфейс | 1-3 |
| `scripts/05_level2.js` | теги, пошук, рейтинги, пагінація, перегляди, модерація | 2 |
| `scripts/06_level3.js` | геолокація, версіонування, вкладені коментарі, сповіщення | 3 |
| `blog-app/api-test.js`, `blog-app/benchmark.js` | перевірка REST API, тест кешування | 3 |
| `compare/`, `sql/` | порівняння з PostgreSQL | 3 |

---

## 1. Середовище

MongoDB Community Server 9.0.8, MongoDB Shell, MongoDB Compass, Node.js (LTS) із npm, пакети `express` та `mongodb`. Для порівняльного аналізу використано PostgreSQL 17 у Docker.

![Версії встановлених програм](screenshots/lab07_01_versions.png)
![Підключення до MongoDB](screenshots/lab07_02_connect.png)

---

## 2. Проєктування схеми документів (рівень 1)

Модель **гібридна**: дані, які завжди читаються разом, вбудовані в один документ, а сутності з власним життєвим циклом винесені в окремі колекції.

| Рішення | Обґрунтування |
|---|---|
| Коментарі вбудовані в пост (`posts.comments`) | завжди читаються разом із постом, тому один запит замість `JOIN` |
| Автор і категорія вбудовані частково (`author.username`, `category.name`) разом із посиланням (`user_id`, `category_id`) | швидке відображення списку без `$lookup`, повні дані в окремих колекціях |
| Теги як масив рядків | пошук за кількома тегами оператором `$all` / `$in`, індекс по масиву (multikey) |
| Лічильники в `statistics` (перегляди, лайки, кількість коментарів) | патерн Computed: не потрібно рахувати щоразу |
| Історія версій, голоси, сповіщення, перегляди за днями в окремих колекціях | ростуть незалежно від постів, читаються окремо |

### Колекція `users`
`username` (унікальний, 3-30 символів), `email` (унікальний, перевіряється шаблоном), `password_hash` (не менше 60 символів, імітація bcrypt), `role` (`admin`, `author`, `reader`), `profile` (вкладений документ), `statistics` (`posts_count`, `comments_count`), `status`, `created_at`, `last_login`.

### Колекція `posts`
`title` (3-200 символів), `slug` (унікальний, `a-z`, `0-9`, дефіс), `content` (не менше 100 символів), `excerpt`, `author`, `category`, `tags[]`, `featured_image`, `status` (`draft`, `published`, `archived`), `comments[]` (`comment_id`, `parent_id`, `depth`, `path`, `author`, `text`, `status`, `likes`, `created_at`), `statistics` (`views`, `likes`, `dislikes`, `comments_count`), `location` (GeoJSON-точка), `version`, `created_at`, `updated_at`, `published_at`.

### Колекція `categories`
`name` (унікальне), `slug` (унікальний), `description`, `parent_id`, `statistics.posts_count`, `created_at`.

### Допоміжні колекції (рівні 2 і 3)
`post_votes` (голоси, унікальний індекс `post_id + user_id`), `post_views_daily` (перегляди за днями), `posts_history` (історія редагувань), `notifications` (сповіщення, TTL 90 днів).

---

## 3. Створення колекцій із валідацією схеми (рівень 1)

Скрипт `01_schema.js` створює колекції `users`, `categories`, `posts` із правилами `$jsonSchema` (`validationLevel: strict`, `validationAction: error`), унікальні індекси на `username`, `email`, `slug`, `name`, а потім перевіряє валідацію 14 тестовими вставками.

```javascript
bs.createCollection("posts", { validator: { $jsonSchema: {
  bsonType: "object",
  required: ["title", "slug", "content", "author", "category", "status", "created_at"],
  properties: {
    title:  { bsonType: "string", minLength: 3, maxLength: 200 },
    slug:   { bsonType: "string", pattern: "^[a-z0-9-]+$" },
    content: { bsonType: "string", minLength: 100 },
    status: { enum: ["draft", "published", "archived"] },
    tags:   { bsonType: "array", maxItems: 10, uniqueItems: true, items: { bsonType: "string" } }
    /* ... */
  } } }, validationLevel: "strict", validationAction: "error" });
```

Результати тестів: 11 некоректних документів відхилено (`DocumentValidationFailure`, код 121): некоректний email, невідома роль, коротке ім'я, короткий хеш пароля, коротка назва, некоректний slug, занадто короткий текст, невідомий статус, відсутність обов'язкового поля `author`, коментар зі статусом `spam`, некоректний slug категорії. 3 коректні документи вставлено.

![Створення колекцій та індексів](screenshots/lab07_03_schema_1.png)
![Тести валідації, частина 1](screenshots/lab07_04_validation_1.png)
![Тести валідації, частина 2](screenshots/lab07_04_validation_2.png)
![Схема валідації в Compass](screenshots/lab07_05_validation_compass.png)

---

## 4. Наповнення бази даними (рівень 1)

Скрипт `02_seed.js` генерує реалістичні дані детермінованим генератором, тому результат однаковий при кожному запуску:

| Колекція | Кількість |
|---|---|
| `users` | 20 (2 адміністратори, 10 авторів, 8 читачів) |
| `categories` | 10 |
| `posts` | 50 (44 опубліковані, 4 в архіві, 2 чернетки) |
| коментарі (вбудовані в `posts`) | понад 200, від 5 до 9 на пост, різні статуси модерації |

Пости мають осмислені українські заголовки за тематикою категорії, різну кількість постів у авторів (щоб рейтинг був змістовним), теги, перегляди, лайки та дати публікації за останні 170 днів.

![Виконання скрипта наповнення та підсумок](screenshots/lab07_06_seed_1.png)
![Приклад документа поста, частина 1](screenshots/lab07_07_post_example_1.png)
![Приклад документа поста, частина 2](screenshots/lab07_07_post_example_2.png)
![Приклад користувача](screenshots/lab07_08_user_example.png)
![Кількість документів у колекціях](screenshots/lab07_09_counts.png)
![Колекція posts у Compass](screenshots/lab07_10_compass_posts.png)
![Колекції бази blog_system у Compass](screenshots/lab07_11_compass_collections.png)

---

## 5. Агрегаційні запити (рівень 1)

Скрипт `03_aggregations.js`:

1. **Топ-10 авторів за кількістю постів** (`$match`, `$group`, `$sort`, `$limit`, `$project`).
2. **Популярні категорії** за кількістю постів, переглядами й середніми лайками.
3. **Статистика коментарів:** загальна кількість, середня на пост, максимальна (`$size`, `$filter`), розподіл за статусами модерації, п'ять найбільш коментованих постів.
4. Додатково: топ-10 тегів (`$unwind`), публікації за місяцями (`$dateToString`).

```javascript
db.posts.aggregate([
  { $match: { status: "published" } },
  { $group: { _id: "$author.user_id", username: { $first: "$author.username" },
              posts_count: { $sum: 1 }, total_views: { $sum: "$statistics.views" } } },
  { $sort: { posts_count: -1, total_views: -1 } },
  { $limit: 10 }
]);
```

![Топ авторів](screenshots/lab07_12_agg_top_authors.png)
![Популярні категорії](screenshots/lab07_13_agg_categories.png)
![Статистика коментарів](screenshots/lab07_14_agg_comments.png)
![Теги та публікації за місяцями](screenshots/lab07_15_agg_tags_months.png)

---

## 6. Індекси та порівняння швидкості (рівень 1)

Для запитів за автором, категорією та датою створено складені індекси, які враховують порядок полів (спочатку рівність, потім сортування):

```javascript
db.posts.createIndex({ "author.user_id": 1, created_at: -1 });                      // за автором і датою
db.posts.createIndex({ "category.category_id": 1, status: 1, published_at: -1 });   // за категорією
db.posts.createIndex({ status: 1, published_at: -1 });                              // стрічка опублікованих
db.posts.createIndex({ tags: 1 });                                                  // за тегами
db.posts.createIndex({ created_at: -1 });                                           // за датою
```

На 50 постах різниця непомітна, тому для вимірювання створено колекцію `posts_perf` із 200 000 документів. Запити виконувалися з `explain("executionStats")` до та після створення індексів.

| Запит | Індекс | До | Після | Переглянуто документів |
|---|---|---|---|---|
| Q1: пости автора, 20 найновіших | `author.user_id + created_at` | 760 мс, `COLLSCAN` | 0 мс, `IXSCAN` | 200 000 → 20 |
| Q2: опубліковані пости категорії, 20 найновіших | `category_id + status + published_at` | 692 мс, `COLLSCAN` | 0 мс, `IXSCAN` | 200 000 → 20 |
| Q3: пости за 3 дні | `created_at` | 790 мс, `COLLSCAN` | 3 мс, `IXSCAN` | 200 000 → 1 702 |

![Список індексів колекції posts](screenshots/lab07_16_index_posts_list.png)
![Запити до створення індексів](screenshots/lab07_17_perf_before.png)
![Створення індексів](screenshots/lab07_18_index_create.png)
![Запити після створення індексів](screenshots/lab07_19_perf_after.png)
![Порівняльна таблиця](screenshots/lab07_20_perf_compare.png)
![Індекси в Compass](screenshots/lab07_21_compass_indexes.png)

**Висновок.** Без індексу MongoDB переглядає всю колекцію (`COLLSCAN`), з індексом читає лише потрібний діапазон (`IXSCAN`). Складений індекс одразу віддає документи в порядку сортування, тому окремий етап `SORT` не потрібен.

---

## 7. Вебінтерфейс: список постів і деталі (рівень 1)

Браузер не може звертатися до MongoDB напряму, тому створено сервер на Express (`blog-app/server.js`), який віддає дані у форматі JSON, а сторінка завантажує їх через `fetch`. Один `MongoClient` створюється під час запуску: він має власний пул з'єднань.

```javascript
const client = new MongoClient('mongodb://localhost:27017');
app.get('/api/posts/:id', async (req, res) => {
  const post = await db.collection('posts').findOne({ _id: new ObjectId(req.params.id), status: 'published' });
  post.comments = post.comments.filter(c => c.status === 'approved');   // читачі бачать лише схвалені
  res.json(post);
});
```

У списку використовується projection (без полів `content` і `comments`), повний текст і коментарі завантажуються окремим запитом. Увесь текст екранується функцією `esc()` перед вставкою в HTML (захист від XSS).

![Встановлення залежностей](screenshots/lab07_22_npm_install.png)
![Сервер запущено](screenshots/lab07_23_server_running.png)
![JSON зі списком постів](screenshots/lab07_24_api_posts.png)
![Список постів](screenshots/lab07_25_web_list.png)
![Деталі поста](screenshots/lab07_26_web_details.png)
![Фільтрація списку](screenshots/lab07_27_web_filter.png)

---

## 8. Рівень 2

Логіку спочатку перевірено в `mongosh` (`05_level2.js`, наприкінці демонстраційні зміни скасовуються), потім вона підключена до вебзастосунку.

### 8.1. Система тегів і пошук за кількома тегами

Теги зберігаються масивом, пошук за кількома тегами має два режими: `$all` (усі теги) і `$in` (хоча б один). Керування тегами: `$addToSet` додає тег без дублікатів, `$pull` видаляє. У картках теги клікабельні: клік додає тег до фільтра.

```javascript
db.posts.find({ status: "published", tags: { $all: ["docker", "aws"] } });
db.posts.find({ status: "published", tags: { $in:  ["docker", "aws"] } });
db.posts.updateOne({ _id }, { $addToSet: { tags: "новий-тег" } });
```

![Теги в mongosh](screenshots/lab07_28_tags_1.png)
![Фільтр: усі теги](screenshots/lab07_37_web_tags_all.png)
![Фільтр: будь-який тег](screenshots/lab07_38_web_tags_any.png)

### 8.2. Повнотекстовий пошук

Текстовий індекс по `title`, `excerpt`, `content` із вагами 10, 5 і 1 та `default_language: "none"` (української мови серед мов текстового індексу немає). Підтримуються кілька слів, точна фраза в лапках, виключення слова через мінус, сортування за релевантністю (`textScore`).

```javascript
db.posts.createIndex({ title: "text", excerpt: "text", content: "text" },
  { name: "posts_text", default_language: "none", weights: { title: 10, excerpt: 5, content: 1 } });
db.posts.find({ $text: { $search: "MongoDB -PostgreSQL" } }, { score: { $meta: "textScore" } })
        .sort({ score: { $meta: "textScore" } });
```

![Повнотекстовий пошук в mongosh](screenshots/lab07_29_text_search_1.png)
![Пошук у вебінтерфейсі](screenshots/lab07_36_web_search.png)

### 8.3. Рейтинги: лайки та дизлайки

Окрема колекція `post_votes` з унікальним індексом `(post_id, user_id)` гарантує один голос користувача за пост. Повторний клік скасовує голос, голос протилежного типу змінює його. Лічильники в пості змінюються атомарно через `$inc`.

![Голосування в mongosh](screenshots/lab07_30_ratings_1.png)
![Лайк на сторінці](screenshots/lab07_42_web_vote_like.png)
![Зміна голосу](screenshots/lab07_43_web_vote_change.png)

### 8.4. Пагінація через aggregation pipeline

Один запит `$facet` повертає і сторінку (`$skip`, `$limit`), і загальну кількість (`$count`). У сортуванні додано `_id`, щоб порядок був стабільним для постів з однаковою датою.

```javascript
db.posts.aggregate([
  { $match: { status: "published" } },
  { $sort: { published_at: -1, _id: -1 } },
  { $facet: { items: [{ $skip: (page - 1) * perPage }, { $limit: perPage }],
              total: [{ $count: "count" }] } }
]);
```

![Пагінація в mongosh](screenshots/lab07_31_pagination_1.png)
![Пагінація у вебінтерфейсі, частина 1](screenshots/lab07_39_web_pagination_1.png)
![Пагінація у вебінтерфейсі, частина 2](screenshots/lab07_39_web_pagination_2.png)
![Пагінація в API](screenshots/lab07_55_api_pagination.png)

### 8.5. Статистика переглядів з інкрементацією

При відкритті поста сервер атомарно збільшує лічильник `statistics.views` (`$inc`) та лічильник за поточний день у `post_views_daily` (`upsert`).

```javascript
db.posts.updateOne({ _id }, { $inc: { "statistics.views": 1 } });
db.post_views_daily.updateOne({ post_id: _id, day }, { $inc: { count: 1 } }, { upsert: true });
```

![Перегляди в mongosh](screenshots/lab07_32_views_1.png)
![Картка до відкриття поста](screenshots/lab07_40_web_views_before.png)
![Картка після відкриття поста](screenshots/lab07_41_web_views_after.png)
![Колекції голосів і переглядів у Compass](screenshots/lab07_54_compass_votes_views.png)

### 8.6. Модерація коментарів

Новий коментар завжди створюється зі статусом `pending` і не видно читачам. Адміністратор переглядає чергу й змінює статус на `approved` або `rejected`. Оператор `comments.$` змінює знайдений елемент масиву, а лічильник `comments_count` коригується лише при переході в статус «схвалено» й з нього. Права перевіряє сервер: модерувати може лише адміністратор.

```javascript
db.posts.updateOne({ _id: postId, "comments.comment_id": commentId },
  { $set: { "comments.$.status": "approved" }, $inc: { "statistics.comments_count": 1 } });
```

![Модерація в mongosh](screenshots/lab07_33_moderation_1.png)
![Коментар надіслано, частина 1](screenshots/lab07_44_web_comment_pending_1.png)
![Коментар надіслано, частина 2](screenshots/lab07_44_web_comment_pending_2.png)
![Черга модерації](screenshots/lab07_50_web_moderation_queue.png)
![Результат модерації](screenshots/lab07_51_web_moderation_result.png)
![Схвалений коментар у пості](screenshots/lab07_52_web_comment_approved.png)
![Відмова в доступі для читача](screenshots/lab07_53_web_moderation_denied.png)

### 8.7. Вебформа додавання постів

Форма доступна авторам і адміністраторам. Валідація виконується у три шари: у браузері (довжина назви й тексту), на сервері (ролі, категорія, теги, slug створюється транслітерацією назви) та у схемі MongoDB.

![Заповнена форма](screenshots/lab07_45_web_add_post_form.png)
![Пост створено](screenshots/lab07_46_web_add_post_ok.png)
![Новий пост у стрічці](screenshots/lab07_47_web_new_post_in_list.png)
![Помилка валідації форми](screenshots/lab07_48_web_add_post_validation.png)
![Читач не може додавати пости](screenshots/lab07_49_web_role_reader.png)

Меню та головна сторінка оновленого вебзастосунку, перезапуск сервера:

![Перезапуск сервера (рівень 2)](screenshots/lab07_35_server_restart.png)

---

## 9. Рівень 3

### 9.1. Версіонування постів

Перед кожним редагуванням знімок попереднього стану зберігається в колекції `posts_history`, а в пості збільшується поле `version`. Рядок історії з версією v зберігає стан поста до наступної зміни.

- **Оптимістичне блокування:** поле `version` входить у фільтр оновлення, тому зміна за застарілою версією не виконується (`matchedCount = 0`, на сервері код 409).
- **Відкат** до будь-якої версії створює нову версію зі старим вмістом і не стирає історію.
- Некоректну зміну відхиляє схема, запис історії при цьому видаляється (компенсація).
- Порівняння версій показує змінені поля.

```javascript
const h = db.posts_history.insertOne({ post_id, version: cur.version, snapshot, changed_fields, changed_by });
db.posts.updateOne({ _id: post_id, version: cur.version },
                   { $set: changes, $inc: { version: 1 } });
```

![Версіонування в mongosh, частина 1](screenshots/lab07_57_versioning_1.png)
![Версіонування в mongosh, частина 2](screenshots/lab07_57_versioning_2.png)
![Редагування, версія 2](screenshots/lab07_81_web_edit_v2.png)
![Історія версій](screenshots/lab07_82_web_history.png)
![Порівняння версій](screenshots/lab07_83_web_version_diff.png)
![Відкат до версії](screenshots/lab07_84_web_rollback.png)
![Конфлікт версій](screenshots/lab07_85_web_version_conflict.png)
![Читач не бачить інструментів редагування](screenshots/lab07_86_web_no_owner_tools.png)

### 9.2. Вкладені коментарі з рекурсивною структурою

Відповідь зберігає `parent_id`, `depth` (глибину) і `path` (список предків). Дерево будується рекурсивно за `parent_id`, глибина обмежена п'ятьма рівнями, відповідати можна лише на схвалені коментарі. Читачі бачать лише схвалені, тому відхилення батьківського коментаря приховує всю його гілку.

```javascript
function buildTree(comments, onlyApproved) {
  const byParent = {};
  comments.forEach(c => { const k = c.parent_id ? c.parent_id.toString() : "root"; (byParent[k] = byParent[k] || []).push(c); });
  const build = (key) => (byParent[key] || [])
    .filter(c => !onlyApproved || c.status === "approved")
    .map(c => ({ comment: c, children: build(c.comment_id.toString()) }));
  return build("root");
}
```

![Дерево коментарів у mongosh](screenshots/lab07_58_nested_comments_1.png)
![Форма відповіді](screenshots/lab07_77_web_reply_form.png)
![Дерево коментарів на сторінці](screenshots/lab07_79_web_comment_tree.png)
![Коментарі всіх статусів (для автора та адміністратора)](screenshots/lab07_80_web_comments_all_statuses.png)

### 9.3. Система сповіщень для авторів

Сповіщення створюються у момент схвалення коментаря модератором (щоб автор не бачив коментарів, які ще не пройшли перевірку): автору поста про новий коментар, автору коментаря про відповідь на нього. Індекс `(user_id, read, created_at)` прискорює запит «мої непрочитані», TTL-індекс видаляє сповіщення старші за 90 днів. У меню показується лічильник непрочитаних.

![Сповіщення в mongosh](screenshots/lab07_59_notifications_1.png)
![Сповіщення автора поста, частина 1](screenshots/lab07_76_web_notifications_author_1.png)
![Сповіщення автора поста, частина 2](screenshots/lab07_76_web_notifications_author_2.png)
![Сповіщення про відповідь](screenshots/lab07_78_web_notifications_reply.png)
![Надсилання коментаря](screenshots/lab07_74_web_comment_sent.png)
![Схвалення коментаря модератором](screenshots/lab07_75_web_moderation_approve.png)

### 9.4. Геолокація постів

Кожен пост має поле `location` у форматі GeoJSON (`[довгота, широта]`) та назву міста, на поле створено індекс `2dsphere`.

```javascript
db.posts.createIndex({ location: "2dsphere" });
db.posts.find({ status: "published", location: { $near: { $geometry: kyiv, $maxDistance: 350000 } } });
db.posts.aggregate([{ $geoNear: { near: lviv, distanceField: "dist_km", distanceMultiplier: 0.001, spherical: true } }]);
db.posts.find({ location: { $geoWithin: { $centerSphere: [odesa.coordinates, 300 / 6378.1] } } });
db.posts.find({ location: { $geoWithin: { $geometry: westUkrainePolygon } } });
```

У вебінтерфейсі сторінка «Поруч» дозволяє обрати місто або клікнути по мапі, задати радіус і побачити знайдені пости з відстанями в кілометрах. Форма нового поста приймає координати.

![Геозапити в mongosh, частина 1](screenshots/lab07_56_geo_1.png)
![Геозапити в mongosh, частина 2](screenshots/lab07_56_geo_2.png)
![Геоіндекс у Compass](screenshots/lab07_60_compass_geo_index.png)
![Поле location у документі](screenshots/lab07_61_compass_location.png)
![Пост із геолокацією](screenshots/lab07_87_web_add_post_geo.png)
![Пости поруч із Києвом](screenshots/lab07_88_web_nearby_kyiv.png)
![Пости поруч зі Львовом](screenshots/lab07_89_web_nearby_lviv.png)
![Пошук за кліком по мапі](screenshots/lab07_90_web_nearby_click.png)

### 9.5. Аналітична панель із візуалізацією

Сторінка «Аналітика» отримує всю статистику одним запитом `GET /api/stats/dashboard`, який паралельно виконує кілька агрегацій (`$group`, `$unwind`, `$dateToString`). Графіки намальовано на SVG без зовнішніх бібліотек: горизонтальні й вертикальні стовпчики (топ авторів, категорії, теги, публікації за місяцями), лінійні графіки (перегляди за місяцями й за останні 14 днів), кільцева діаграма (коментарі за статусами модерації), схематична мапа розподілу постів за містами, таблиця найпопулярніших постів, стан кешу.

![Аналітична панель, частина 1](screenshots/lab07_91_web_analytics_1.png)
![Аналітична панель, частина 2](screenshots/lab07_92_web_analytics_2.png)
![Аналітична панель, частина 3](screenshots/lab07_93_web_analytics_3.png)
![Аналітична панель: стан кешу](screenshots/lab07_94_web_analytics_cache.png)

### 9.6. RESTful API

Усі функції доступні через HTTP-запити, відповіді у форматі JSON, помилки повертаються кодами 400, 401, 403, 404, 409. Увімкнено CORS, опис API доступний за адресою `GET /api`. Користувач ідентифікується заголовком `X-User-Id`, роль перевіряє сервер (спрощення замість повної автентифікації).

| Метод і адреса | Призначення | Доступ |
|---|---|---|
| `GET /api/posts` | список із пошуком, тегами, категорією, пагінацією | всі |
| `GET /api/posts/nearby` | пости поруч із точкою | всі |
| `GET /api/posts/:id` | пост (збільшує перегляди) | всі |
| `POST /api/posts` | створити пост | автор, адмін |
| `PUT /api/posts/:id` | редагувати (нова версія) | автор поста, адмін |
| `DELETE /api/posts/:id` | архівувати; `?hard=true` видаляє остаточно | автор поста, адмін (hard: адмін) |
| `GET /api/posts/:id/history` | історія версій | автор поста, адмін |
| `POST /api/posts/:id/rollback` | відкат до версії | автор поста, адмін |
| `POST /api/posts/:id/vote` | лайк / дизлайк | авторизований |
| `GET`, `POST /api/posts/:id/comments` | дерево коментарів, новий коментар | всі / авторизований |
| `GET`, `POST /api/moderation/comments` | черга та рішення модератора | адмін |
| `GET /api/notifications`, `POST /api/notifications/read` | сповіщення | авторизований |
| `GET /api/stats/dashboard` | статистика для панелі | всі |
| `GET /api/cache/stats`, `DELETE /api/cache` | стан кешу, очищення | всі / адмін |

Автоматична перевірка `api-test.js` виконує запити до REST API (читання, створення, права, версіонування, відкат, дерево коментарів, модерація, сповіщення, геопошук, кеш, архівація та видалення) і порівнює коди відповідей. Результат: 51 із 51 перевірок пройдено.

![Перезапуск сервера (рівень 3)](screenshots/lab07_62_server_restart.png)
![Опис API](screenshots/lab07_63_api_index.png)
![Тести API, частина 1](screenshots/lab07_64_api_tests_1.png)
![Тести API, частина 2](screenshots/lab07_65_api_tests_2.png)
![Журнал запитів сервера](screenshots/lab07_66_server_log.png)
![Запит curl: список постів](screenshots/lab07_69_curl_posts.png)
![Запит curl: заголовки відповіді](screenshots/lab07_70_curl_headers.png)
![Запит curl: пости поруч](screenshots/lab07_71_curl_nearby.png)
![Меню вебзастосунку](screenshots/lab07_72_web_feed_menu.png)
![Сторінка поста](screenshots/lab07_73_web_post_page.png)

### 9.7. Кешування популярних запитів

Реалізовано кеш у пам'яті сервера з обмеженим часом життя (TTL 30-60 секунд) та витісненням найдавніше використаних записів (LRU, максимум 200 записів). Кешуються довідники, список постів із пошуком, геоточки та статистика панелі. Заголовок `X-Cache` показує `HIT` (з кешу), `MISS` (обчислено) або `BYPASS` (кеш обійдено параметром `?nocache`). Записи (лайки, коментарі, редагування, модерація) скидають кеш, тому дані не застарівають.

Скрипт `blog-app/benchmark.js` виконує по 100 послідовних запитів кожного маршруту в двох режимах:

| Запит | Без кешу, сер. мс | З кешем, сер. мс | Прискорення |
|---|---|---|---|
| Дашборд статистики | 10.75 | 2.93 | ×3.7 |
| Список постів (сторінка 1) | 7.97 | 2.03 | ×3.9 |
| Пошук «MongoDB» | 5.92 | 2.07 | ×2.9 |
| Популярні теги | 5.89 | 1.99 | ×3.0 |

![Результат тесту кешування](screenshots/lab07_67_cache_benchmark.png)
![Статистика кешу](screenshots/lab07_68_cache_stats.png)
![Порівняння на панелі: з кешем і без нього](screenshots/lab07_95_web_cache_compare.png)
![Нові колекції в Compass](screenshots/lab07_96_compass_collections.png)

---

## 10. Порівняльний аналіз з реляційною схемою (рівень 3)

### 10.1. Реляційна схема (PostgreSQL)

Нормалізована схема в 3НФ: `users`, `categories`, `tags`, `posts`, `post_tags` (зв'язок «багато до багатьох») і `comments`. Повнотекстовий пошук реалізовано колонкою `tsvector` із GIN-індексом (конфігурація `simple`, без стемінгу, щоб порівняння було чесним). Скрипти: `sql/01_schema.sql`, `sql/02_indexes.sql`, запити для аналізу: `sql/03_performance.sql`.

```sql
CREATE TABLE posts (
    post_id INT PRIMARY KEY, title VARCHAR(200) NOT NULL, slug VARCHAR(200) UNIQUE NOT NULL,
    content TEXT NOT NULL, author_id INT NOT NULL REFERENCES users(user_id),
    category_id INT NOT NULL REFERENCES categories(category_id),
    status VARCHAR(20) NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
    views INT NOT NULL DEFAULT 0, likes INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL,
    search TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', title || ' ' || content)) STORED
);
CREATE TABLE post_tags (post_id INT REFERENCES posts ON DELETE CASCADE, tag_id INT REFERENCES tags,
                        PRIMARY KEY (post_id, tag_id));
CREATE TABLE comments (comment_id INT PRIMARY KEY, post_id INT REFERENCES posts ON DELETE CASCADE,
                       user_id INT REFERENCES users, text TEXT NOT NULL, status VARCHAR(20) NOT NULL,
                       created_at TIMESTAMPTZ NOT NULL);
```

### 10.2. Методика тестів

Скрипт `compare/benchmark.js` генерує **однакові дані** (детермінованим генератором) і завантажує їх в обидві бази: 20 000 постів та близько 160 000 коментарів. В обох базах створено еквівалентні індекси (за статусом і датою, за автором, за категорією, за тегом, повнотекстовий). Перед вимірюваннями виконується перевірка еквівалентності даних (кількість постів, коментарів, постів за тегом і за словом), потім кожна операція виконується багаторазово після прогріву, фіксується середній час і p95.

![PostgreSQL запущено в Docker](screenshots/lab07_97_pg_up.png)
![Завантаження даних та перевірка еквівалентності](screenshots/lab07_98_benchmark_load.png)

### 10.3. Результати

**Читання та агрегації** (мс на операцію):

| Операція | MongoDB, сер. | PostgreSQL, сер. | Швидше |
|---|---|---|---|
| Читання поста з коментарями, автором і тегами | 4.61 | 7.74 | MongoDB ×1.7 |
| Стрічка: 20 останніх постів з кількістю коментарів | 6.93 | 7.68 | MongoDB ×1.1 |
| Пости за тегом: 20 найновіших | 8.99 | 11.07 | MongoDB ×1.2 |
| Пости автора: 20 найновіших | 8.70 | 4.66 | PostgreSQL ×1.9 |
| Повнотекстовий пошук | 5.19 | 4.88 | PostgreSQL ×1.1 |
| Топ-10 авторів (агрегація) | 364.86 | 53.33 | PostgreSQL ×6.8 |
| Статистика за категоріями | 938.13 | 143.99 | PostgreSQL ×6.5 |

**Записи та зміни** (мс на операцію):

| Операція | MongoDB, сер. | PostgreSQL, сер. | Швидше |
|---|---|---|---|
| Створення поста з 5 коментарями | 37.05 | 26.60 | PostgreSQL ×1.4 |
| Додавання коментаря до поста | 7.04 | 8.78 | MongoDB ×1.2 |
| Зміна імені користувача (денормалізовані дані) | 1 787.23 | 7.04 | PostgreSQL ×253.9 |

**Розмір даних на диску** (МБ): MongoDB 52.3 (дані + індекси), PostgreSQL 80.3.
**Завантаження даних / створення індексів**: MongoDB 1 492 / 9 151 мс, PostgreSQL 23 964 / 1 587 мс.

![Читання та агрегації](screenshots/lab07_99_benchmark_reads.png)
![Записи та розміри даних](screenshots/lab07_100_benchmark_writes.png)
![Таблиці в PostgreSQL](screenshots/lab07_101_pg_tables.png)
![План запиту в PostgreSQL](screenshots/lab07_102_pg_explain.png)
![План запиту в MongoDB](screenshots/lab07_103_mongo_explain.png)
![Колекція у Compass](screenshots/lab07_104_compass_compare.png)

### 10.4. Загальне порівняння

| Критерій | PostgreSQL | MongoDB |
|---|---|---|
| Кількість таблиць і колекцій | 6 таблиць | 3 основні колекції, коментарі й теги вбудовані |
| Читання поста з пов'язаними даними | `JOIN` або підзапити по кількох таблицях | один документ, один запит |
| Додавання поста з коментарями | транзакція з кількох вставок | одна атомарна вставка документа |
| Зміна даних, що дублюються (ім'я автора) | один рядок у `users` | оновлення всіх копій у постах і коментарях |
| Агрегації за кількома сутностями | сильна сторона: оптимізатор `JOIN`, віконні функції | зручно за вбудованими даними, зв'язки через `$lookup` |
| Гнучкість схеми | міграції (`ALTER TABLE`), для гнучких полів `JSONB` | гнучка, за потреби обмежується `$jsonSchema` |
| Цілісність посилань | `FOREIGN KEY` на рівні СУБД | перевіряє застосунок, зовнішніх ключів немає |
| Транзакції | ACID для будь-яких таблиць | ACID для одного документа, багатодокументні лише на наборі реплік |
| Повнотекстовий пошук | `tsvector` + GIN, словники для багатьох мов | текстовий індекс, української мови немає |
| Геопошук | розширення PostGIS | вбудовані індекси `2dsphere` |
| Масштабування | переважно вертикальне, реплікація для читання | вбудований шардинг і набори реплік |

### 10.5. Висновки та рекомендації

- Для блог-системи документна модель природна: пост із коментарями, тегами й автором читається одним запитом. Виграш найбільший там, де дані завжди використовуються разом.
- Ціна денормалізації: дублювання `author.username` і `category.name` означає, що їх зміна зачіпає багато документів. У MongoDB дублюють стабільні дані, а мінливі зберігають за посиланням.
- Багатосутнісна аналітика та зміна спільних даних зручніші й надійніші в реляційній моделі.
- Тест виконано на одному комп'ютері, послідовними запитами, дані перебувають у кеші операційної системи. Він показує порядок величин, але не замінює навантажувального тестування. Результат залежить від моделі даних: якби коментарі читали окремо від постів, перевага документної моделі була б меншою.
- Рекомендація: коментарі, що рідко перевищують сотні записів, вбудовувати в пост. Для потенційно необмеженої кількості коментарів (з великим обговоренням) виносити їх в окрему колекцію, адже розмір документа в MongoDB обмежений 16 МБ.

---

## 11. Висновки

У роботі спроєктовано й реалізовано повноцінну блог-систему на MongoDB: колекції з валідацією JSON Schema, понад 50 постів, 20 користувачів, 10 категорій і понад 200 коментарів, агрегаційну статистику, складені індекси з вимірюванням швидкості, REST API на Express та вебінтерфейс.

**Рівень 1:** схема з валідацією, реалістичні дані, агрегації (топ авторів, категорії, коментарі), індекси за автором, категорією та датою, інтерфейс зі списком і деталями постів.

**Рівень 2:** система тегів, повнотекстовий пошук, рейтинги з унікальним голосом, пагінація через `$facet`, лічильники переглядів з `$inc`, модерація коментарів зі статусами, форма додавання постів із валідацією на трьох рівнях.

**Рівень 3:** версіонування з відкатом і оптимістичним блокуванням, вкладені коментарі (дерево до п'яти рівнів), сповіщення авторів, геолокація з індексом `2dsphere` і пошуком за координатами, аналітична панель із графіками, REST API з розмежуванням прав, кешування (TTL і LRU), порівняння з реляційною моделлю на однакових даних.

**Труднощі.**
- Текстовий індекс MongoDB не підтримує українську мову, тому застосовано `default_language: "none"` (пошук чутливий до словоформ).
- Багатодокументні транзакції потребують набору реплік, тому при помилці схеми запис історії версій видаляється вручну (компенсація).
- Аутентифікація спрощена: користувач ідентифікується заголовком `X-User-Id`, а роль перевіряє сервер. Для реального застосунку потрібні паролі з bcrypt і сесії або токени.
- Кеш у пам'яті процесу не підходить для кількох серверів, для цього потрібен спільний кеш (наприклад, Redis).
