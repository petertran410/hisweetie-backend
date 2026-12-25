-- BƯỚC 1/2: thêm cột top/bottom content cho danh mục bài viết (Cẩm nang pha chế, site lermao).
-- !!! Chạy TRƯỚC khi deploy backend mới (Prisma sẽ SELECT 2 cột này). Backend cũ vẫn chạy bình thường khi có thêm cột.
ALTER TABLE `news_category`
  ADD COLUMN `top_text` LONGTEXT NULL AFTER `meta_description`,
  ADD COLUMN `bottom_content` LONGTEXT NULL AFTER `top_text`;

-- HOÀN TÁC (chạy SAU KHI đã rollback backend; mất nội dung top/bottom đã nhập)
-- ALTER TABLE `news_category` DROP COLUMN `top_text`, DROP COLUMN `bottom_content`;
