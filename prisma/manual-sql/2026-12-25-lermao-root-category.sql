-- Danh mục gốc "Nguyên Liệu Pha Chế" cho site lermao (giống dieptra), sửa được nội dung trang /nguyen-lieu-pha-che trong CMS.
-- !!! Chạy file này SAU khi đã deploy backend mới. Backend cũ không biết "gốc" -> menu và URL của lermao sẽ sai.
-- !!! Backup bảng category trước khi chạy. Không đụng dữ liệu dieptra. Chạy lại lần 2 không tạo thêm / không đổi gì.
-- KHÔNG đổi slug: backend nhận diện gốc bằng slug 'nguyen-lieu-pha-che' (src/category/category.constants.ts).

SET NAMES utf8mb4;
START TRANSACTION;

-- 1. Tạo gốc (nội dung = nội dung đang viết cứng trên web, để SEO không đổi)
INSERT INTO `category` (`name`, `slug`, `title_meta`, `description`, `parent_id`, `priority`, `level`, `is_active`, `is_featured`, `site_code`)
SELECT
  'Nguyên Liệu Pha Chế',
  'nguyen-lieu-pha-che',
  'Nguyên Liệu Pha Chế LerMao | Nguồn Hàng Giá Tốt',
  'Bạn đang tìm nguyên liệu pha chế chất lượng? Gấu LerMao là nguồn hàng uy tín, chuyên cung cấp: Topping xu hướng, mứt trái cây, hạt nổ, bột pha chế... Nguồn ổn định, giá cạnh tranh. Khám phá ngay!',
  NULL, 0, 0, 1, 0, 'lermao'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM (SELECT `id` FROM `category`
    WHERE `site_code` = 'lermao' AND `slug` = 'nguyen-lieu-pha-che' AND `parent_id` IS NULL) AS `existing`
);

SET @root := (SELECT MIN(`id`) FROM `category`
  WHERE `site_code` = 'lermao' AND `slug` = 'nguyen-lieu-pha-che' AND `parent_id` IS NULL);

-- 2. Đẩy level/path của mọi danh mục lermao xuống 1 cấp (bỏ qua danh mục đã nằm dưới gốc)
UPDATE `category`
SET `level` = `level` + 1, `path` = CONCAT(@root, '/', COALESCE(`path`, `id`))
WHERE `site_code` = 'lermao' AND `id` <> @root
  AND (`path` IS NULL OR CAST(SUBSTRING_INDEX(`path`, '/', 1) AS UNSIGNED) <> @root);

-- 3. Đưa các danh mục cấp cao nhất hiện tại vào dưới gốc
UPDATE `category` SET `parent_id` = @root
WHERE `site_code` = 'lermao' AND `parent_id` IS NULL AND `id` <> @root;

-- 4. Số đếm của gốc
UPDATE `category` AS `r`
JOIN (
  SELECT SUM(`parent_id` = @root) AS `children`, SUM(`direct_product_count`) AS `products`
  FROM `category` WHERE `site_code` = 'lermao'
) AS `s`
SET `r`.`path` = CAST(@root AS CHAR), `r`.`child_count` = COALESCE(`s`.`children`, 0), `r`.`product_count` = COALESCE(`s`.`products`, 0)
WHERE `r`.`id` = @root;

COMMIT;

-- KIỂM TRA: chỉ 1 dòng parent_id NULL (gốc); các danh mục cấp cao nhất cũ có parent_id = id của gốc, level = 1
SELECT `id`, `parent_id`, `level`, `path`, `name`, `slug`, `child_count`, `product_count`
FROM `category` WHERE `site_code` = 'lermao' ORDER BY `level`, `priority`, `name`;

-- HOÀN TÁC (chạy TRƯỚC khi rollback backend về bản cũ).
-- parent_id là ON DELETE CASCADE: BẮT BUỘC gỡ con ra trước rồi mới xoá gốc, nếu không sẽ mất toàn bộ danh mục lermao.
-- START TRANSACTION;
-- SET @root := (SELECT MIN(`id`) FROM `category` WHERE `site_code` = 'lermao' AND `slug` = 'nguyen-lieu-pha-che' AND `parent_id` IS NULL);
-- UPDATE `category` SET `parent_id` = NULL WHERE `site_code` = 'lermao' AND `parent_id` = @root;
-- UPDATE `category` SET `level` = `level` - 1, `path` = SUBSTRING(`path`, CHAR_LENGTH(@root) + 2)
--   WHERE `site_code` = 'lermao' AND `id` <> @root AND CAST(SUBSTRING_INDEX(`path`, '/', 1) AS UNSIGNED) = @root;
-- DELETE FROM `category` WHERE `id` = @root
--   AND NOT EXISTS (SELECT 1 FROM (SELECT `id` FROM `category` WHERE `parent_id` = @root) AS `c`);
-- COMMIT;
