DROP TABLE IF EXISTS comments, post_tags, posts, tags, categories, users CASCADE;

CREATE TABLE users (
    user_id  INT PRIMARY KEY,
    username VARCHAR(30) UNIQUE NOT NULL,
    role     VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'author', 'reader'))
);

CREATE TABLE categories (
    category_id INT PRIMARY KEY,
    name        VARCHAR(50) UNIQUE NOT NULL,
    slug        VARCHAR(50) UNIQUE NOT NULL
);

CREATE TABLE tags (
    tag_id INT PRIMARY KEY,
    name   VARCHAR(30) UNIQUE NOT NULL
);

CREATE TABLE posts (
    post_id     INT PRIMARY KEY,
    title       VARCHAR(200) NOT NULL,
    slug        VARCHAR(200) UNIQUE NOT NULL,
    content     TEXT NOT NULL,
    excerpt     TEXT,
    author_id   INT NOT NULL REFERENCES users(user_id),
    category_id INT NOT NULL REFERENCES categories(category_id),
    status      VARCHAR(20) NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
    views       INT NOT NULL DEFAULT 0,
    likes       INT NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL,
    search      TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', title || ' ' || content)) STORED
);

CREATE TABLE post_tags (
    post_id INT NOT NULL REFERENCES posts(post_id) ON DELETE CASCADE,
    tag_id  INT NOT NULL REFERENCES tags(tag_id),
    PRIMARY KEY (post_id, tag_id)
);

CREATE TABLE comments (
    comment_id INT PRIMARY KEY,
    post_id    INT NOT NULL REFERENCES posts(post_id) ON DELETE CASCADE,
    user_id    INT NOT NULL REFERENCES users(user_id),
    text       TEXT NOT NULL,
    status     VARCHAR(20) NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TIMESTAMPTZ NOT NULL
);