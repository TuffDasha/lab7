// 02_seed.js: наповнення блог-системи реалістичними даними
// (20 користувачів, 10 категорій, 50 постів, 200+ коментарів)
const bs = db.getSiblingDB("blog_system");

// ---------- детермінований генератор: результат однаковий при кожному запуску ----------
let seed = 20250101;
function rnd() {                                   // mulberry32
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int  = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
function weighted(items, weights) {
  const sum = weights.reduce((s, w) => s + w, 0);
  let r = rnd() * sum;
  for (let i = 0; i < items.length; i++) { r -= weights[i]; if (r < 0) return items[i]; }
  return items[items.length - 1];
}
const DAY = 24 * 3600 * 1000;
const now = Date.now();

// ---------- очищення (унікальні індекси зберігаються) ----------
bs.users.deleteMany({});
bs.categories.deleteMany({});
bs.posts.deleteMany({});

// ---------- 1. Користувачі ----------
const HASH = "$2b$10$" + "a".repeat(53);            // імітація bcrypt-хешу довжиною 60 символів
const userDefs = [
  ["oksana_admin",  "Оксана Мельник",     "admin"],
  ["andriy_admin",  "Андрій Шевчук",      "admin"],
  ["ivan_dev",      "Іван Коваленко",     "author"],
  ["maria_code",    "Марія Бондаренко",   "author"],
  ["oleksandr_ops", "Олександр Ткаченко", "author"],
  ["natalia_data",  "Наталія Кравчук",    "author"],
  ["dmytro_sec",    "Дмитро Олійник",     "author"],
  ["sofia_ux",      "Софія Лисенко",      "author"],
  ["vasyl_arch",    "Василь Петренко",    "author"],
  ["tetiana_qa",    "Тетяна Гриценко",    "author"],
  ["bohdan_mobile", "Богдан Савчук",      "author"],
  ["yulia_cloud",   "Юлія Мороз",         "author"],
  ["anna_reader",   "Анна Поліщук",       "reader"],
  ["taras_reader",  "Тарас Кучер",        "reader"],
  ["olena_reader",  "Олена Лебедєва",     "reader"],
  ["mykola_reader", "Микола Мазур",       "reader"],
  ["iryna_reader",  "Ірина Бойко",        "reader"],
  ["pavlo_reader",  "Павло Тимошенко",    "reader"],
  ["kateryna_reader","Катерина Романюк",  "reader"],
  ["serhiy_reader", "Сергій Іваненко",    "reader"]
];
const bios = { admin: "Адміністратор платформи, відповідає за модерацію.",
               author: "Автор технічних статей про розробку та інфраструктуру.",
               reader: "Читач, цікавиться програмуванням." };
bs.users.insertMany(userDefs.map(([username, full_name, role], i) => ({
  username, email: username + "@blog.ua", password_hash: HASH, role,
  profile: { full_name, bio: bios[role],
             avatar_url: "https://api.dicebear.com/9.x/avataaars/svg?seed=" + username,
             website: i % 3 === 0 ? "https://" + username.replace(/_/g, "-") + ".dev" : null },
  statistics: { posts_count: 0, comments_count: 0 },
  created_at: new Date(now - int(200, 400) * DAY),
  last_login: new Date(now - int(0, 10) * DAY),
  status: "active"
})));
const users   = bs.users.find().toArray();
const authors = users.filter(u => u.role === "author");

// ---------- 2. Категорії (з темами постів) ----------
const catDefs = [
  { name: "Веброзробка", slug: "web-development", description: "Статті про сучасну веброзробку",
    tags: ["javascript", "react", "css", "nodejs"],
    titles: ["Як налаштувати Vite для React-проєкту", "Адаптивна верстка без медіазапитів: Grid і clamp()",
             "Асинхронний JavaScript: від колбеків до async/await", "Express.js: структура середнього застосунку",
             "Доступність вебсторінок: десять практичних порад"],
    text: ["Сучасна веброзробка починається з вибору інструментів, які не заважатимуть команді працювати швидко.",
           "У прикладах використано чистий JavaScript, щоб кожен крок залишався зрозумілим без додаткових бібліотек.",
           "Перед публікацією варто перевірити сторінку на повільному з'єднанні та на екрані смартфона."] },
  { name: "Бази даних", slug: "databases", description: "NoSQL та SQL бази даних",
    tags: ["mongodb", "postgresql", "indexing", "sql"],
    titles: ["MongoDB чи PostgreSQL: як обрати базу для проєкту", "Індекси в MongoDB: складені, часткові й текстові",
             "Агрегаційний pipeline: від $match до $facet", "Нормалізація проти денормалізації на практиці",
             "Резервне копіювання баз даних: стратегії та помилки"],
    text: ["Модель даних слід проєктувати під запити, які застосунок виконуватиме найчастіше.",
           "Без вимірювань важко зрозуміти, чи справді індекс прискорив запит, тому порівнюйте плани виконання.",
           "Резервна копія, відновлення з якої жодного разу не перевіряли, не гарантує нічого."] },
  { name: "Мобільні додатки", slug: "mobile-apps", description: "Розробка мобільних додатків",
    tags: ["android", "ios", "flutter", "kotlin"],
    titles: ["Flutter чи React Native: порівняння для невеликої команди", "Офлайн-режим у мобільному застосунку: синхронізація даних",
             "Push-сповіщення: як не дратувати користувачів", "Оптимізація запуску Android-застосунку",
             "Публікація застосунку в магазинах: чекліст"],
    text: ["Мобільний користувач очікує, що застосунок відкриється за секунду й працюватиме навіть без мережі.",
           "Кожна додаткова залежність збільшує розмір збірки та ускладнює підтримку проєкту.",
           "Тестування на реальних пристроях виявляє проблеми, яких не видно в емуляторі."] },
  { name: "DevOps", slug: "devops", description: "Автоматизація та CI/CD",
    tags: ["docker", "kubernetes", "cicd", "linux"],
    titles: ["Docker для початківців: перший контейнер за десять хвилин", "CI/CD з GitHub Actions: збірка, тести, розгортання",
             "Kubernetes: Pod, Deployment і Service простими словами", "Моніторинг сервісів: метрики, логи та сповіщення",
             "Інфраструктура як код: чому Terraform варто спробувати"],
    text: ["Автоматизація рутинних операцій звільняє команду для роботи, яка справді потребує людей.",
           "Контейнери роблять середовище однаковим на ноутбуці розробника й на робочому сервері.",
           "Кожен крок розгортання має бути відтворюваним, інакше помилки повертатимуться."] },
  { name: "Штучний інтелект", slug: "ai", description: "ML та AI технології",
    tags: ["machine-learning", "python", "neural-networks", "data"],
    titles: ["Як працюють нейронні мережі: інтуїтивне пояснення", "Підготовка даних для машинного навчання",
             "Великі мовні моделі: можливості та обмеження", "Оцінка якості моделей: precision, recall, F1",
             "Етика штучного інтелекту: упередженість у даних"],
    text: ["Якість моделі майже завжди залежить від якості даних, на яких її навчали.",
           "Метрики потрібно обирати до початку експерименту, а не підбирати під отриманий результат.",
           "Навіть найпотужніша модель може помилятися, тому важливо перевіряти її відповіді."] },
  { name: "Хмарні технології", slug: "cloud", description: "AWS, Azure, Google Cloud",
    tags: ["aws", "azure", "serverless", "storage"],
    titles: ["Serverless-архітектура: коли функцій достатньо", "AWS S3: зберігання файлів і керування доступом",
             "Оптимізація витрат у хмарі: п'ять простих кроків", "Мультихмарна стратегія: переваги та ризики",
             "Міграція застосунку в хмару без простою"],
    text: ["Хмара дозволяє платити лише за використані ресурси, але потребує постійного контролю витрат.",
           "Перед міграцією варто описати залежності застосунку й визначити допустимий час простою.",
           "Права доступу слід видавати за принципом мінімально необхідних привілеїв."] },
  { name: "Безпека", slug: "security", description: "Кібербезпека та захист даних",
    tags: ["cybersecurity", "owasp", "encryption", "authentication"],
    titles: ["OWASP Top 10: головні вразливості вебзастосунків", "Безпечне зберігання паролів: bcrypt і сіль",
             "Двофакторна автентифікація: що обрати", "Захист від SQL-ін'єкцій і XSS на практиці",
             "Шифрування даних: у спокої та під час передавання"],
    text: ["Безпека не є окремою функцією, її потрібно враховувати на кожному етапі розробки.",
           "Дані користувача слід вважати недовіреними, доки вони не пройшли перевірку та екранування.",
           "Паролі ніколи не зберігають у відкритому вигляді, лише у вигляді надійного хешу."] },
  { name: "UX/UI", slug: "ux-ui", description: "Дизайн інтерфейсів",
    tags: ["design", "figma", "usability", "accessibility"],
    titles: ["Принципи зручного інтерфейсу: десять евристик Нільсена", "Дизайн-система: навіщо вона потрібна команді",
             "Кольори в інтерфейсі: контраст і доступність", "Юзабіліті-тестування з п'ятьма респондентами",
             "Мікроанімації: де вони допомагають, а де заважають"],
    text: ["Добрий інтерфейс не потребує інструкції, користувач одразу розуміє, що робити далі.",
           "Єдина дизайн-система економить час команди та робить продукт цілісним.",
           "Перевіряйте дизайн на реальних людях, адже власні враження часто вводять в оману."] },
  { name: "Архітектура ПЗ", slug: "architecture", description: "Патерни та найкращі практики",
    tags: ["patterns", "microservices", "clean-code", "api"],
    titles: ["Мікросервіси чи моноліт: коли розділяти застосунок", "REST API: проєктування ресурсів і кодів відповіді",
             "Патерн «Репозиторій» та шар доступу до даних", "Чиста архітектура: залежності спрямовані досередини",
             "Кешування: стратегії інвалідації та типові пастки"],
    text: ["Архітектура є набором рішень, які дорого змінювати, тому їх варто приймати свідомо.",
           "Починати з простого моноліту часто розумніше, ніж одразу ділити систему на десятки сервісів.",
           "Чіткі межі між модулями спрощують тестування та подальший розвиток проєкту."] },
  { name: "Тестування", slug: "testing", description: "Методології тестування",
    tags: ["unit-tests", "jest", "automation", "qa"],
    titles: ["Піраміда тестування: скільки яких тестів потрібно", "Модульні тести на Jest: перші кроки",
             "Автоматизація UI-тестів: Playwright чи Cypress", "Тестування API: Postman і автоматичні сценарії",
             "Покриття коду: чому 100 % не означає якість"],
    text: ["Тести потрібні не заради звітності, а щоб безпечно змінювати код у майбутньому.",
           "Нестабільні тести підривають довіру команди, тому їх слід виправляти першими.",
           "Покриття коду показує, що виконувалось, але не доводить, що поведінка правильна."] }
];
bs.categories.insertMany(catDefs.map(c => ({
  name: c.name, slug: c.slug, description: c.description, parent_id: null,
  statistics: { posts_count: 0 }, created_at: new Date(now - 400 * DAY)
})));
const cats = bs.categories.find().toArray();

// ---------- 3. Пости з вбудованими коментарями ----------
const commentTexts = [
  "Дуже корисна стаття, дякую за приклади!", "Додав у закладки, буду повертатися до цього матеріалу.",
  "Чи можна детальніше про продуктивність у великих проєктах?", "Не погоджуюсь щодо останнього пункту, у нашому досвіді було інакше.",
  "Чудове пояснення, нарешті стало зрозуміло.", "А які є альтернативи цьому підходу?",
  "Було б добре побачити більше прикладів коду.", "Поділився статтею з командою, всім сподобалось.",
  "Цікавий погляд, але хотілось би більше цифр і порівнянь.", "Дякую! Саме це шукав для свого проєкту.",
  "Є невелика неточність у третьому абзаці, перевірте, будь ласка.", "Написано просто й зрозуміло, так тримати.",
  "Чи плануєте продовження на цю тему?", "На практиці стикався з такою самою проблемою, ваша порада допомогла.",
  "Корисно, особливо частина про типові помилки.", "Підкажіть, як це працює в старіших версіях?"
];
const authorWeights = [10, 8, 7, 6, 5, 4, 3, 3, 2, 2];       // нерівномірний розподіл постів
const userPosts = {}, userComments = {}, catPosts = {};
const posts = [];
let n = 0;

catDefs.forEach((cd, ci) => {
  const cat = cats.find(c => c.slug === cd.slug);
  cd.titles.forEach(title => {
    const author = weighted(authors, authorWeights);
    const status = (n === 12 || n === 37) ? "draft" : (n === 19 || n === 44 || n === 3 || n === 28) ? "archived" : "published";
    const created = new Date(now - int(3, 170) * DAY);
    const tags = [...new Set([pick(cd.tags), pick(cd.tags), pick(cd.tags)])];
    const rotated = cd.text.slice(n % 3).concat(cd.text.slice(0, n % 3));
    const content = "У цій статті розглянуто тему «" + title + "». " + rotated.join(" ");

    const comments = [];
    if (status !== "draft") {
      const cnt = int(5, 9);
      for (let k = 0; k < cnt; k++) {
        const cu = pick(users);
        const maxShift = Math.min(60 * DAY, now - created.getTime());
        comments.push({
          comment_id: new ObjectId(), parent_id: null,
          author: { user_id: cu._id, username: cu.username },
          text: pick(commentTexts),
          status: weighted(["approved", "pending", "rejected"], [80, 12, 8]),
          likes: int(0, 15),
          created_at: new Date(created.getTime() + Math.floor(rnd() * maxShift))
        });
        userComments[cu._id] = (userComments[cu._id] || 0) + 1;
      }
    }
    const post = {
      title, slug: cd.slug + "-" + (n % 5 + 1), content, excerpt: rotated[0],
      author: { user_id: author._id, username: author.username, avatar_url: author.profile.avatar_url },
      category: { category_id: cat._id, name: cat.name },
      tags, featured_image: "https://picsum.photos/seed/post" + (n + 1) + "/800/400",
      status, comments,
      statistics: { views: int(50, 2500), likes: int(0, 200), dislikes: int(0, 20),
                    comments_count: comments.filter(c => c.status === "approved").length },
      version: 1, created_at: created, updated_at: created
    };
    if (status !== "draft") post.published_at = created;
    posts.push(post);
    userPosts[author._id] = (userPosts[author._id] || 0) + 1;
    catPosts[cat._id] = (catPosts[cat._id] || 0) + 1;
    n++;
  });
});
bs.posts.insertMany(posts);

// ---------- 4. Лічильники в users і categories ----------
users.forEach(u => bs.users.updateOne({ _id: u._id },
  { $set: { "statistics.posts_count": userPosts[u._id] || 0, "statistics.comments_count": userComments[u._id] || 0 } }));
cats.forEach(c => bs.categories.updateOne({ _id: c._id },
  { $set: { "statistics.posts_count": catPosts[c._id] || 0 } }));

// ---------- 5. Підсумок ----------
const totalComments = bs.posts.aggregate([{ $group: { _id: null, c: { $sum: { $size: "$comments" } } } }]).toArray()[0].c;
print("\n=== Підсумок ===");
console.table([
  { колекція: "users",      документів: bs.users.countDocuments() },
  { колекція: "categories", документів: bs.categories.countDocuments() },
  { колекція: "posts",      документів: bs.posts.countDocuments() },
  { колекція: "коментарів (вбудованих у posts)", документів: totalComments }
]);
print("\nКористувачі за ролями:");
console.table(bs.users.aggregate([{ $group: { _id: "$role", кількість: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray());
print("Пости за статусами:");
console.table(bs.posts.aggregate([{ $group: { _id: "$status", кількість: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray());
print("Коментарі за статусами модерації:");
console.table(bs.posts.aggregate([{ $unwind: "$comments" },
  { $group: { _id: "$comments.status", кількість: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray());