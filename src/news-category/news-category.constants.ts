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

// Danh mục gốc = chính trang tổng của từng loại bài viết trên web (tên, SEO, top/bottom sửa trong CMS).
// Thứ tự khai báo = thứ tự trên menu và trong danh sách CMS. WORKSHOP, NEWS chỉ có trang tổng, chưa có danh mục con
// (không nằm trong NEWS_CATEGORY_TYPES). Nhận diện bằng loại + slug nên các slug này bị khoá.
export const NEWS_CATEGORY_ROOT_SLUGS: Readonly<Record<string, string>> = {
  CONG_THUC_PHA_CHE: 'cam-nang-pha-che',
  WORKSHOP: 'workshop-pha-che',
  NEWS: 'tin-tuc',
};

export const ROOT_SLUGS = Object.values(NEWS_CATEGORY_ROOT_SLUGS);
export const ROOT_TYPES = Object.keys(NEWS_CATEGORY_ROOT_SLUGS);

export const isNewsCategoryRoot = (category: {
  slug: string;
  news_type: string;
}): boolean => NEWS_CATEGORY_ROOT_SLUGS[category.news_type] === category.slug;
