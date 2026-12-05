-- 03_performance.sql: запити порівняння з MongoDB та аналіз планів виконання
-- Запуск (після node compare/benchmark.js):
--   docker exec -it blog_pg psql -U postgres -d blog_compare
--   і виконувати запити по одному

-- 1. Читання поста з автором, категорією, тегами й коментарями
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.*, u.username, c.name AS category,
  (SELECT array_agg(t.name) FROM post_tags pt JOIN tags t ON t.tag_id = pt.tag_id WHERE pt.post_id = p.post_id) AS tags,
  (SELECT json_agg(json_build_object('user', cu.username, 'text', cm.text, 'status', cm.status) ORDER BY cm.created_at)
     FROM comments cm JOIN users cu ON cu.user_id = cm.user_id WHERE cm.post_id = p.post_id) AS comments
FROM posts p
JOIN users u ON u.user_id = p.author_id
JOIN categories c ON c.category_id = p.category_id
WHERE p.post_id = 1234;

-- 2. Стрічка: 20 останніх опублікованих постів з кількістю коментарів
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.post_id, p.title, u.username, c.name AS category, p.created_at, p.views,
  (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.post_id) AS comments_count
FROM posts p
JOIN users u ON u.user_id = p.author_id
JOIN categories c ON c.category_id = p.category_id
WHERE p.status = 'published'
ORDER BY p.created_at DESC
LIMIT 20;

-- 3. Пости за тегом
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.post_id, p.title, u.username, p.created_at
FROM tags t
JOIN post_tags pt ON pt.tag_id = t.tag_id
JOIN posts p ON p.post_id = pt.post_id
JOIN users u ON u.user_id = p.author_id
WHERE t.name = 'docker' AND p.status = 'published'
ORDER BY p.created_at DESC
LIMIT 20;

-- 4. Пости автора
EXPLAIN (ANALYZE, BUFFERS)
SELECT post_id, title, created_at, views
FROM posts
WHERE author_id = 5
ORDER BY created_at DESC
LIMIT 20;

-- 5. Повнотекстовий пошук (GIN-індекс по tsvector)
EXPLAIN (ANALYZE, BUFFERS)
SELECT post_id, title
FROM posts
WHERE search @@ plainto_tsquery('simple', 'шардинг')
LIMIT 20;

-- 6. Топ-10 авторів за кількістю постів
EXPLAIN (ANALYZE, BUFFERS)
SELECT u.username, COUNT(*) AS posts
FROM posts p JOIN users u ON u.user_id = p.author_id
WHERE p.status = 'published'
GROUP BY u.username
ORDER BY posts DESC
LIMIT 10;

-- 7. Статистика за категоріями: пости, коментарі, середні перегляди
EXPLAIN (ANALYZE, BUFFERS)
SELECT c.name, COUNT(*) AS posts, SUM(x.cnt) AS comments, AVG(p.views) AS avg_views
FROM posts p
JOIN categories c ON c.category_id = p.category_id
JOIN LATERAL (SELECT COUNT(*) AS cnt FROM comments cm WHERE cm.post_id = p.post_id) x ON TRUE
WHERE p.status = 'published'
GROUP BY c.name
ORDER BY posts DESC;

-- 8. Розміри таблиць та індексів
SELECT relname AS table_name,
       pg_size_pretty(pg_table_size(relid))   AS table_size,
       pg_size_pretty(pg_indexes_size(relid)) AS indexes_size
FROM pg_catalog.pg_statio_user_tables
ORDER BY pg_total_relation_size(relid) DESC;

-- 9. Використання індексів
SELECT relname AS table_name, indexrelname AS index_name, idx_scan AS scans
FROM pg_stat_user_indexes
ORDER BY idx_scan DESC;