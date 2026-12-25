// Danh mục gốc của từng site: là chính trang tổng /nguyen-lieu-pha-che, nên slug của nó đã nằm sẵn
// trong tiền tố URL và KHÔNG được xuất hiện lần nữa trong đường dẫn danh mục con.
// dieptra không có ở đây vì URL của site đó chứa slug gốc (/san-pham/nguyen-lieu-pha-che/...).
export const SITE_ROOT_CATEGORY_SLUG: Readonly<Record<string, string>> = {
  lermao: 'nguyen-lieu-pha-che',
};

export const isSiteRootCategory = (
  category: { slug: string | null; parent_id: bigint | number | null },
  siteCode: string,
): boolean =>
  !category.parent_id &&
  !!category.slug &&
  category.slug === SITE_ROOT_CATEGORY_SLUG[siteCode];
