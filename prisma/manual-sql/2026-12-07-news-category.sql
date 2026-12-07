-- Danh mục bài viết "Công thức pha chế" — CHỈ dùng cho site lermao.
-- Mỗi bài viết (news) thuộc tối đa 1 danh mục (news.news_category_id, có thể NULL).
-- Chạy file này TRƯỚC khi deploy backend mới (Prisma sẽ SELECT cột news.news_category_id).
-- Chỉ THÊM bảng/cột, không đổi dữ liệu cũ: mọi bài viết hiện có news_category_id = NULL.

-- 0. (Khuyến nghị) Xem engine/collation của bảng news để bảng mới khớp:
--    SHOW CREATE TABLE `news`;
--    Nếu COLLATE của news khác utf8mb4_unicode_ci thì sửa dòng ENGINE bên dưới cho giống.
--    (FK dùng cột BIGINT nên collation lệch cũng KHÔNG làm lỗi FK — chỉ để đồng bộ.)

CREATE TABLE `news_category` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `slug` VARCHAR(255) NOT NULL,
  `news_type` VARCHAR(50) NOT NULL,
  `description` TEXT NULL,
  `meta_title` VARCHAR(255) NULL,
  `meta_description` TEXT NULL,
  `priority` INT NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `site_code` VARCHAR(20) NOT NULL DEFAULT 'lermao',
  `created_date` DATETIME(6) NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_date` DATETIME(6) NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `news_category_site_code_news_type_slug_key` (`site_code`, `news_type`, `slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `news`
  ADD COLUMN `news_category_id` BIGINT NULL,
  ADD KEY `news_news_category_id_idx` (`news_category_id`),
  ADD CONSTRAINT `news_news_category_id_fkey` FOREIGN KEY (`news_category_id`)
    REFERENCES `news_category` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- KIỂM TRA
-- 1. Phải ra 0
SELECT COUNT(*) AS `so_danh_muc` FROM `news_category`;

-- 2. `co_danh_muc` phải = 0
SELECT COUNT(*) AS `tong_bai_viet`, SUM(`news_category_id` IS NOT NULL) AS `co_danh_muc` FROM `news`;

-- 3. Phải ra 1 dòng, DELETE_RULE = SET NULL
SELECT `CONSTRAINT_NAME`, `DELETE_RULE`, `UPDATE_RULE`, `REFERENCED_TABLE_NAME`
FROM information_schema.REFERENTIAL_CONSTRAINTS
WHERE `CONSTRAINT_SCHEMA` = DATABASE() AND `CONSTRAINT_NAME` = 'news_news_category_id_fkey';

-- HOÀN TÁC (chỉ chạy SAU KHI đã rollback backend về bản cũ)
-- ALTER TABLE `news` DROP FOREIGN KEY `news_news_category_id_fkey`;
-- ALTER TABLE `news` DROP COLUMN `news_category_id`;   -- tự xoá luôn index news_news_category_id_idx
-- DROP TABLE `news_category`;
