-- Thêm cột ghim nổi bật cho bài viết (mọi loại bài), mỗi site tối đa 1 bài ghim.
-- Bài ghim hiện ở khung lớn phần "Sự Kiện Đã Tham Gia", trang /gioi-thieu, site lermao.
-- !!! Chạy TRƯỚC khi deploy backend mới (Prisma sẽ SELECT cột này, thiếu cột thì mọi API bài viết đều lỗi).
-- Backend cũ vẫn chạy bình thường khi có thêm cột.
ALTER TABLE `news`
  ADD COLUMN `is_featured` TINYINT(1) NOT NULL DEFAULT 0;

-- KIỂM TRA: `dang_ghim` phải = 0
SELECT COUNT(*) AS `tong_bai_viet`, SUM(`is_featured`) AS `dang_ghim` FROM `news`;

-- HOÀN TÁC (chạy SAU KHI đã rollback backend; mất thông tin bài đang ghim)
-- ALTER TABLE `news` DROP COLUMN `is_featured`;
