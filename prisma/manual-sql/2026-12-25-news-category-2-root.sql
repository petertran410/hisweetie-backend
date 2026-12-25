-- BƯỚC 2/2: tạo danh mục gốc = trang tổng /cam-nang-pha-che (nội dung giống đang viết cứng, SEO không đổi).
-- is_active = 0 là CỐ Ý: backend cũ chỉ trả danh mục đang hiện nên không đưa dòng này vào menu -> chạy trước hay sau khi
-- deploy backend đều được. Backend mới luôn dùng dòng gốc, không xét is_active.
-- KHÔNG đổi slug: backend nhận diện gốc bằng slug (src/news-category/news-category.constants.ts). Chạy lại không tạo trùng.
SET NAMES utf8mb4;

INSERT INTO `news_category` (`name`, `slug`, `news_type`, `meta_title`, `meta_description`, `priority`, `is_active`, `site_code`)
SELECT
  'Cẩm Nang Pha Chế',
  'cam-nang-pha-che',
  'CONG_THUC_PHA_CHE',
  'Cẩm Nang Pha Chế: Kiến Thức & Công Thức Cho Quán',
  'Cẩm nang pha chế tổng hợp công thức trà trái cây, trà sữa, cách ủ trà và kiến thức nguyên liệu chuyên sâu, giúp chủ quán tối ưu menu và vận hành hiệu quả.',
  0, 0, 'lermao'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM (SELECT `id` FROM `news_category`
    WHERE `site_code` = 'lermao' AND `news_type` = 'CONG_THUC_PHA_CHE' AND `slug` = 'cam-nang-pha-che') AS `existing`
);

-- KIỂM TRA: phải ra đúng 1 dòng
SELECT `id`, `name`, `slug`, `meta_title` FROM `news_category` WHERE `site_code` = 'lermao' AND `slug` = 'cam-nang-pha-che';

-- HOÀN TÁC (chạy TRƯỚC khi rollback backend)
-- DELETE FROM `news_category` WHERE `site_code` = 'lermao' AND `news_type` = 'CONG_THUC_PHA_CHE' AND `slug` = 'cam-nang-pha-che';
