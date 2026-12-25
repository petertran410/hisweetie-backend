// Danh mục bài viết hiện CHỈ dùng cho "Công thức pha chế" của site lermao.
// Mở rộng sau này: thêm type/site vào mảng tương ứng.
export const NEWS_CATEGORY_TYPES = ['CONG_THUC_PHA_CHE'] as const;
export const NEWS_CATEGORY_SITES = ['lermao'] as const;

// Type guard: sau khi true, TS hiểu type/siteCode là string (không còn null/undefined).
export const isNewsCategoryType = (type?: string | null): type is string =>
  !!type && (NEWS_CATEGORY_TYPES as readonly string[]).includes(type);

export const isNewsCategorySite = (
  siteCode?: string | null,
): siteCode is string =>
  !!siteCode && (NEWS_CATEGORY_SITES as readonly string[]).includes(siteCode);

// Danh mục gốc = chính trang tổng /cam-nang-pha-che (tên, SEO, top/bottom sửa trong CMS).
// Nhận diện bằng slug nên slug này bị khoá và không danh mục nào khác được dùng.
export const NEWS_CATEGORY_ROOT_SLUG = 'cam-nang-pha-che';

export const isNewsCategoryRoot = (category: { slug: string }): boolean =>
  category.slug === NEWS_CATEGORY_ROOT_SLUG;
