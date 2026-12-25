/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */

import { CategoryService } from './category.service';

// Cây: cha(1) → cu(2); moi(3) là danh mục gốc
const categoriesOf = (siteCode: string) => [
  { id: BigInt(1), slug: 'tra', parent_id: null, site_code: siteCode, name: 'Trà' },
  { id: BigInt(2), slug: 'tra-cu', parent_id: BigInt(1), site_code: siteCode, name: 'Trà cũ' },
  { id: BigInt(3), slug: 'tra-moi', parent_id: null, site_code: siteCode, name: 'Trà mới' },
];

const createService = (siteCodeOfData: string) => {
  const categories = categoriesOf(siteCodeOfData);
  const tx = {
    product: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    product_site_config: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    category: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn().mockResolvedValue({}),
    },
    url_redirect: { upsert: jest.fn().mockResolvedValue({ id: BigInt(99) }) },
  };
  const prisma = {
    category: {
      findUnique: jest.fn(({ where }) =>
        Promise.resolve(categories.find((c) => c.id === where.id) ?? null),
      ),
      findMany: jest.fn().mockResolvedValue(categories),
    },
    $transaction: jest.fn((callback: any) => callback(tx)),
  };
  const revalidate = { revalidateSite: jest.fn() };

  const service = new CategoryService(prisma as never, revalidate as never);
  jest
    .spyOn(service as any, 'recalculateHierarchy')
    .mockResolvedValue(undefined);

  return { service, tx, revalidate };
};

describe('CategoryService.mergeCategory redirect path per site', () => {
  it('builds lermao category URLs under /nguyen-lieu-pha-che', async () => {
    const { service, tx, revalidate } = createService('lermao');

    const result = await service.mergeCategory(2, 3, 'lermao');

    expect(result.data.sourcePath).toBe('/nguyen-lieu-pha-che/tra/tra-cu');
    expect(result.data.targetPath).toBe('/nguyen-lieu-pha-che/tra-moi');
    expect(tx.url_redirect.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          site_code_source_path: {
            site_code: 'lermao',
            source_path: '/nguyen-lieu-pha-che/tra/tra-cu',
          },
        },
        create: expect.objectContaining({ site_code: 'lermao' }),
      }),
    );
    expect(revalidate.revalidateSite).toHaveBeenCalledWith('lermao');
  });

  it('keeps dieptra category URLs under /san-pham', async () => {
    const { service, tx } = createService('dieptra');

    const result = await service.mergeCategory(2, 3, 'dieptra');

    expect(result.data.sourcePath).toBe('/san-pham/tra/tra-cu');
    expect(result.data.targetPath).toBe('/san-pham/tra-moi');
    expect(tx.url_redirect.upsert.mock.calls[0][0].create.site_code).toBe(
      'dieptra',
    );
  });

  it('refuses to merge categories that belong to the other site', async () => {
    const { service, tx } = createService('dieptra');

    await expect(service.mergeCategory(2, 3, 'lermao')).rejects.toThrow(
      'Danh mục không thuộc site này',
    );
    expect(tx.url_redirect.upsert).not.toHaveBeenCalled();
  });
});

describe('CategoryService site root category (lermao)', () => {
  const ROOT_SLUG = 'nguyen-lieu-pha-che';

  // gốc(10) → tra(1) → tra-cu(2); gốc(10) → moi(3)
  const rowsOf = (siteCode: string, rootActive = true) =>
    [
      { id: 10, slug: ROOT_SLUG, name: 'Gốc', parent_id: null, level: 0, path: '10', is_active: rootActive },
      { id: 1, slug: 'tra', name: 'Trà', parent_id: 10, level: 1, path: '10/1', is_active: true },
      { id: 3, slug: 'tra-moi', name: 'Trà mới', parent_id: 10, level: 1, path: '10/3', is_active: true },
      { id: 2, slug: 'tra-cu', name: 'Trà cũ', parent_id: 1, level: 2, path: '10/1/2', is_active: true },
    ].map((c) => ({
      ...c,
      id: BigInt(c.id),
      parent_id: c.parent_id ? BigInt(c.parent_id) : null,
      site_code: siteCode,
      parent: c.parent_id ? { name: 'cha' } : null,
      children: [],
      product: [],
    }));

  const setup = (siteCode: string, rootActive = true) => {
    const rows = rowsOf(siteCode, rootActive);
    const upsert = jest.fn().mockResolvedValue({ id: BigInt(99) });
    const none = jest.fn().mockResolvedValue({ count: 0 });
    const tx = {
      product: { updateMany: none },
      product_site_config: { updateMany: none },
      category: { updateMany: none, update: none },
      url_redirect: { upsert },
    };
    const update = jest.fn(({ where, data }) =>
      Promise.resolve({ ...rows.find((r) => r.id === where.id), ...data }),
    );
    const create = jest.fn(({ data }) =>
      Promise.resolve({ id: BigInt(50), ...data }),
    );
    const prisma = {
      category: {
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(rows.find((r) => r.id === where.id) ?? null),
        ),
        findFirst: jest.fn(({ where }) =>
          Promise.resolve(
            rows.find(
              (r) =>
                r.slug === where.slug &&
                r.parent_id === where.parent_id &&
                r.id !== where.NOT?.id,
            ) ?? null,
          ),
        ),
        findMany: jest.fn(({ where }) =>
          Promise.resolve(rows.filter((r) => !where.is_active || r.is_active)),
        ),
        update,
        create,
      },
      $transaction: jest.fn((callback: any) => callback(tx)),
    };
    const service = new CategoryService(
      prisma as never,
      { revalidateSite: jest.fn() } as never,
    );
    jest
      .spyOn(service as any, 'recalculateHierarchy')
      .mockResolvedValue(undefined);
    return { service, update, create, upsert, prisma };
  };

  const tree = (data: any[]) =>
    data.map((c) => [c.id, c.parent_id, c.level, c.path]);

  it('lifts children to top level and returns the root separately', async () => {
    const { service } = setup('lermao');
    const res: any = await service.getActiveCategoriesForClient('lermao');

    expect(tree(res.data)).toEqual([
      [1, null, 0, '1'],
      [3, null, 0, '3'],
      [2, 1, 1, '1/2'],
    ]);
    expect(res.data[2].displayName).toBe('— Trà cũ');
    expect(res.total).toBe(3);
    expect(res.root.id).toBe(10);
  });

  it('still lifts children when the root is hidden', async () => {
    const { service } = setup('lermao', false);
    const res: any = await service.getActiveCategoriesForClient('lermao');

    expect(res.root).toBeNull();
    expect(res.data[0].parent_id).toBeNull();
  });

  it('leaves dieptra untouched even with the same slug', async () => {
    const { service } = setup('dieptra');
    const res: any = await service.getActiveCategoriesForClient('dieptra');

    expect(res).not.toHaveProperty('root');
    expect(tree(res.data)).toEqual([
      [10, null, 0, '10'],
      [1, 10, 1, '10/1'],
      [3, 10, 1, '10/3'],
      [2, 1, 2, '10/1/2'],
    ]);
  });

  it('omits the root slug from merge redirects', async () => {
    const { service } = setup('lermao');
    const res = await service.mergeCategory(2, 3, 'lermao');
    expect(res.data.sourcePath).toBe('/nguyen-lieu-pha-che/tra/tra-cu');
    expect(res.data.targetPath).toBe('/nguyen-lieu-pha-che/tra-moi');

    const intoRoot = await service.mergeCategory(1, 10, 'lermao');
    expect(intoRoot.data.targetPath).toBe('/nguyen-lieu-pha-che');
  });

  it('keeps the root slug on rename but still re-slugs other categories', async () => {
    const { service, update } = setup('lermao');
    await service.update(10, { name: 'Tên khác', parent_id: null } as any, 'lermao');
    expect(update.mock.calls[0][0].data).toEqual({
      name: 'Tên khác',
      parent_id: null,
    });

    await service.update(1, { name: 'Trà Xanh' } as any, 'lermao');
    expect(update.mock.calls[1][0].data.slug).toBe('tra-xanh');
  });

  it('refuses to delete, merge, nest or duplicate the root', async () => {
    const { service, create } = setup('lermao');
    await expect(service.remove(10, 'lermao')).rejects.toThrow('Không thể xóa danh mục gốc');
    await expect(service.mergeCategory(10, 3, 'lermao')).rejects.toThrow('Không thể gộp danh mục gốc');
    await expect(
      service.update(10, { parent_id: 1 } as any, 'lermao'),
    ).rejects.toThrow('không thể nằm trong danh mục khác');
    await expect(
      service.create({ name: 'Nguyên Liệu Pha Chế' }, 'lermao'),
    ).rejects.toThrow('đã tồn tại');
    expect(create).not.toHaveBeenCalled();
  });
});
