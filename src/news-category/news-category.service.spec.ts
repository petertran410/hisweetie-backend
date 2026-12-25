import { NewsCategoryService } from './news-category.service';

const TYPE = 'CONG_THUC_PHA_CHE';

describe('NewsCategoryService root category', () => {
  const rows = [
    { id: BigInt(3), slug: 'tra-sua', name: 'Trà Sữa', priority: 0 },
    { id: BigInt(9), slug: 'cam-nang-pha-che', name: 'Cẩm Nang', priority: 5 },
  ].map((r) => ({ ...r, news_type: TYPE, site_code: 'lermao', is_active: true }));

  const setup = () => {
    const update = jest.fn((args: { where: { id: bigint }; data: object }) =>
      Promise.resolve({
        ...rows.find((r) => r.id === args.where.id),
        ...args.data,
      }),
    );
    const prisma = {
      news_category: {
        findMany: jest.fn().mockResolvedValue(rows),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn((args: { where: { id: bigint } }) =>
          Promise.resolve(rows.find((r) => r.id === args.where.id) ?? null),
        ),
        update,
        create: jest.fn(),
        delete: jest.fn(),
      },
      news: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new NewsCategoryService(
      prisma as never,
      { revalidateSite: jest.fn() } as never,
    );
    return { service, prisma, update };
  };

  it('lists the root first and flags it for the CMS', async () => {
    const list = await setup().service.findAll('lermao', TYPE);
    expect(list.map((c) => [c.id, c.is_root])).toEqual([
      [9, true],
      [3, false],
    ]);
  });

  it('renames the root but never changes its slug or visibility', async () => {
    const { service, update } = setup();
    await service.update(
      9,
      { name: 'Tên khác', slug: 'x', is_active: false, top_text: '<p>a</p>' },
      'lermao',
    );
    const { data } = update.mock.calls[0][0];
    expect(data).toMatchObject({ name: 'Tên khác', top_text: '<p>a</p>' });
    expect(data).not.toHaveProperty('slug');
    expect(data).not.toHaveProperty('is_active');
  });

  it('refuses to delete the root or reuse its slug', async () => {
    const { service, prisma } = setup();
    await expect(service.remove(9, 'lermao')).rejects.toThrow('danh mục gốc');
    await expect(
      service.create({ name: 'Cẩm Nang Pha Chế', news_type: TYPE }, 'lermao'),
    ).rejects.toThrow('dành riêng');
    await expect(
      service.update(3, { slug: 'cam-nang-pha-che' }, 'lermao'),
    ).rejects.toThrow('dành riêng');
    expect(prisma.news_category.create).not.toHaveBeenCalled();
    expect(prisma.news_category.delete).not.toHaveBeenCalled();
  });

  it('does not resolve the root as a child page', async () => {
    const { service, prisma } = setup();
    await expect(
      service.findBySlugForClient('cam-nang-pha-che', 'lermao', TYPE),
    ).rejects.toThrow('Không tìm thấy');
    expect(prisma.news_category.findFirst).not.toHaveBeenCalled();
  });
});
