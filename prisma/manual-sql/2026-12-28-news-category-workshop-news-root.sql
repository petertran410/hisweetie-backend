-- Thêm 2 trang tổng Workshop Pha Chế (/workshop-pha-che) và Tin Tức (/tin-tuc) vào Danh mục bài viết của site lermao.
-- Nội dung giống đang viết cứng trên web nên SEO không đổi. Chỉ THÊM 2 dòng, chạy lại không tạo trùng.
-- is_active = 0 là CỐ Ý: trang tổng luôn hiện, backend không xét is_active của dòng gốc; để 0 thì dòng này không bao giờ
-- lọt vào danh sách danh mục con. Chạy trước hay sau khi deploy đều được.
-- KHÔNG đổi slug: backend nhận diện gốc bằng loại + slug (src/news-category/news-category.constants.ts).
SET NAMES utf8mb4;

INSERT INTO `news_category` (`name`, `slug`, `news_type`, `meta_title`, `meta_description`, `priority`, `is_active`, `site_code`)
SELECT
  'Workshop Pha Chế', 'workshop-pha-che', 'WORKSHOP',
  'Workshop Pha Chế | Gấu Lermao',
  'Thông tin workshop pha chế đồ uống từ Gấu Lermao. Các buổi workshop thực hành, đào tạo pha chế chuyên nghiệp trên toàn quốc.',
  0, 0, 'lermao'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM (SELECT `id` FROM `news_category`
    WHERE `site_code` = 'lermao' AND `news_type` = 'WORKSHOP' AND `slug` = 'workshop-pha-che') AS `existing`
);

INSERT INTO `news_category` (`name`, `slug`, `news_type`, `meta_title`, `meta_description`, `priority`, `is_active`, `site_code`)
SELECT 'Tin Tức', 'tin-tuc', 'NEWS', 'Tin tức | Gấu Lermao', NULL, 0, 0, 'lermao'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM (SELECT `id` FROM `news_category`
    WHERE `site_code` = 'lermao' AND `news_type` = 'NEWS' AND `slug` = 'tin-tuc') AS `existing`
);

-- KIỂM TRA: phải ra đúng 2 dòng
SELECT `id`, `name`, `slug`, `news_type`, `meta_title` FROM `news_category`
WHERE `site_code` = 'lermao' AND `news_type` IN ('WORKSHOP', 'NEWS');

-- HOÀN TÁC
-- DELETE FROM `news_category` WHERE `site_code` = 'lermao'
--   AND ((`news_type` = 'WORKSHOP' AND `slug` = 'workshop-pha-che') OR (`news_type` = 'NEWS' AND `slug` = 'tin-tuc'));
