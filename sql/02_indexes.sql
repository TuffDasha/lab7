CREATE INDEX idx_posts_status_created ON posts (status, created_at DESC);
CREATE INDEX idx_posts_author_created ON posts (author_id, created_at DESC);
CREATE INDEX idx_posts_category       ON posts (category_id, status);
CREATE INDEX idx_post_tags_tag        ON post_tags (tag_id, post_id);
CREATE INDEX idx_comments_post        ON comments (post_id);
CREATE INDEX idx_posts_search         ON posts USING GIN (search);