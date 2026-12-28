import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, news_category } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RevalidateService } from '../common/revalidate.service';
import { convertToSlug } from '../utils/helper';
import { convertToSlug as toArticleSlug } from '../news/news.service';
import { CreateNewsCategoryDto } from './dto/create-news-category.dto';
import { UpdateNewsCategoryDto } from './dto/update-news-category.dto';
import {
  NEWS_CATEGORY_ROOT_SLUGS,
  ROOT_SLUGS,
  ROOT_TYPES,
  isNewsCategoryRoot,
  isNewsCategorySite,
  isNewsCategoryType,
} from './news-category.constants';

type NewsCategoryWithCount = news_category & { _count?: { news: number } };

const ORDER_BY: Prisma.news_categoryOrderByWithRelationInput[] = [
  { priority: 'asc' },
  { name: 'asc' },
];

const CLIENT_SELECT = {
  id: true,
  name: true,
  slug: true,
  news_type: true,
  description: true,
  priority: true,
};

// Danh mục con: mọi danh mục trừ gốc.
const NOT_ROOT = { slug: { notIn: ROOT_SLUGS } };

const CLIENT_DETAIL_SELECT = {
  ...CLIENT_SELECT,
  meta_title: true,
  meta_description: true,
  top_text: true,
  bottom_content: true,
};

// Trường đủ cho thẻ bài viết ở trang tổng (không lấy html_content để payload nhẹ).
const SECTION_ARTICLE_SELECT = Prisma.validator<Prisma.newsSelect>()({
  id: true,
  title: true,
  description: true,
  images_url: true,
  created_date: true,
  updated_date: true,
  type: true,
});

type SectionArticleRow = Prisma.newsGetPayload<{
  select: typeof SECTION_ARTICLE_SELECT;
}>;
type SectionCategoryRef = { id: number; name: string; slug: string } | null;

const SECTION_LIMIT_MAX = 12;

@Injectable()
export class NewsCategoryService {
  private readonly logger = new Logger(NewsCategoryService.name);

  constructor(
    private prisma: PrismaService,
    private readonly revalidate: RevalidateService,
  ) {}

  // BigInt -> Number tại đây (app chưa đăng ký BigIntInterceptor).
  private serialize(c: NewsCategoryWithCount) {
    return {
      id: Number(c.id),
      name: c.name,
      slug: c.slug,
      news_type: c.news_type,
      description: c.description,
      meta_title: c.meta_title,
      meta_description: c.meta_description,
      top_text: c.top_text,
      bottom_content: c.bottom_content,
      is_root: isNewsCategoryRoot(c),
      priority: c.priority,
      is_active: c.is_active,
      site_code: c.site_code,
      created_date: c.created_date,
      updated_date: c.updated_date,
      ...(c._count && { article_count: c._count.news ?? 0 }),
    };
  }

  private assertSiteAllowed(siteCode: string) {
    if (!isNewsCategorySite(siteCode)) {
      throw new BadRequestException(
        'Danh mục công thức chỉ áp dụng cho site lermao',
      );
    }
  }

  private buildSlug(raw: string): string {
    const slug = convertToSlug(raw);
    if (!slug) {
      throw new BadRequestException(
        'Không tạo được slug hợp lệ từ tên/slug đã nhập',
      );
    }
    return slug;
  }

  private async assertSlugAvailable(
    siteCode: string,
    newsType: string,
    slug: string,
    excludeId?: bigint,
  ) {
    if (ROOT_SLUGS.includes(slug)) {
      throw new BadRequestException(
        `Slug "${slug}" dành riêng cho trang tổng. Vui lòng đặt slug khác.`,
      );
    }

    const dup = await this.prisma.news_category.findFirst({
      where: {
        site_code: siteCode,
        news_type: newsType,
        slug,
        ...(excludeId !== undefined && { NOT: { id: excludeId } }),
      },
      select: { id: true },
    });
    if (dup) throw new BadRequestException(`Slug "${slug}" đã tồn tại`);
  }

  // lermao dùng chung /cam-nang-pha-che/[slug] cho danh mục và bài viết: slug danh mục trùng slug
  // một bài viết cùng loại thì bài viết đó sẽ bị che. Quét tiêu đề giống cách findIdBySlug tra bài viết.
  private async assertSlugNotUsedByArticle(
    siteCode: string,
    newsType: string,
    slug: string,
  ) {
    const articles = await this.prisma.news.findMany({
      where: { site_code: siteCode, type: newsType },
      select: { title: true },
    });
    const clash = articles.find((a) => toArticleSlug(a.title || '') === slug);
    if (clash) {
      throw new BadRequestException(
        `Slug "${slug}" trùng đường dẫn bài viết "${clash.title}". Vui lòng đặt slug khác.`,
      );
    }
  }

  private async getOwned(id: number, siteCode: string) {
    const current = await this.prisma.news_category.findUnique({
      where: { id: BigInt(id) },
    });
    if (!current) {
      throw new NotFoundException(`Danh mục với ID ${id} không tồn tại`);
    }
    if (current.site_code !== siteCode) {
      throw new BadRequestException('Danh mục không thuộc site này');
    }
    return current;
  }

  // Lỗi unique (P2002) khi 2 request cùng slug chạy song song -> 400 thay vì 500.
  // Lỗi HTTP (400/404) đã chủ động ném -> trả thẳng, không log.
  private rethrow(error: unknown, action: string): never {
    if (error instanceof HttpException) throw error;
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new BadRequestException('Slug đã tồn tại');
    }
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error(`Error ${action} news category: ${message}`);
    throw error;
  }

  // ===== Client (public) =====

  async getClientList(siteCode: string, type?: string) {
    if (!isNewsCategorySite(siteCode)) return [];

    const list = await this.prisma.news_category.findMany({
      where: {
        site_code: siteCode,
        is_active: true,
        ...NOT_ROOT,
        ...(type && { news_type: type }),
      },
      select: CLIENT_SELECT,
      orderBy: ORDER_BY,
    });

    return list.map((c) => ({ ...c, id: Number(c.id) }));
  }

  // Trang tổng. root = null khi chưa tạo -> client dùng nội dung mặc định.
  async getClientRoot(siteCode: string, type: string) {
    const slug = NEWS_CATEGORY_ROOT_SLUGS[type];
    if (!isNewsCategorySite(siteCode) || !slug) return { root: null };

    const root = await this.prisma.news_category.findFirst({
      where: {
        site_code: siteCode,
        news_type: type,
        slug,
      },
      select: CLIENT_DETAIL_SELECT,
    });

    return { root: root ? { ...root, id: Number(root.id) } : null };
  }

  // Tên các trang tổng cho menu / footer, gọn 1 request: { CONG_THUC_PHA_CHE: '...', WORKSHOP: '...', NEWS: '...' }.
  async getClientRootNames(siteCode: string): Promise<Record<string, string>> {
    if (!isNewsCategorySite(siteCode)) return {};

    const list = await this.prisma.news_category.findMany({
      where: { site_code: siteCode, slug: { in: ROOT_SLUGS } },
      select: { name: true, slug: true, news_type: true },
    });

    return Object.fromEntries(
      list.filter(isNewsCategoryRoot).map((c) => [c.news_type, c.name]),
    );
  }

  async findBySlugForClient(slug: string, siteCode: string, type?: string) {
    const category =
      isNewsCategorySite(siteCode) && slug && !ROOT_SLUGS.includes(slug)
        ? await this.prisma.news_category.findFirst({
            where: {
              site_code: siteCode,
              slug,
              is_active: true,
              ...(type && { news_type: type }),
            },
            select: CLIENT_DETAIL_SELECT,
          })
        : null;

    if (!category) {
      throw new NotFoundException(`Không tìm thấy danh mục "${slug}"`);
    }

    return { ...category, id: Number(category.id) };
  }

  // Cùng format với formatNewsForResponse ở các field thẻ bài viết dùng; newsCategory để client dựng URL lồng.
  private serializeSectionArticle(
    a: SectionArticleRow,
    newsCategory: SectionCategoryRef,
  ) {
    let imagesUrl: unknown = [];
    try {
      imagesUrl = a.images_url ? JSON.parse(a.images_url) : [];
    } catch {
      imagesUrl = [];
    }

    return {
      id: Number(a.id),
      title: a.title || '',
      description: a.description || '',
      imagesUrl: Array.isArray(imagesUrl) ? imagesUrl : [],
      createdDate: a.created_date ? a.created_date.toISOString() : null,
      updatedDate: a.updated_date ? a.updated_date.toISOString() : null,
      type: a.type,
      newsCategory,
    };
  }

  // Trang tổng /cam-nang-pha-che: mỗi danh mục đang hiện kèm `limit` bài mới nhất (danh mục rỗng bị bỏ),
  // cộng nhóm "chưa có danh mục". Bài thuộc danh mục đang ẩn có URL phẳng nên cũng xếp vào nhóm đó.
  async getClientSections(siteCode: string, type: string, limit: number) {
    if (!isNewsCategorySite(siteCode) || !isNewsCategoryType(type)) {
      return { sections: [], uncategorized: [] };
    }

    const take = Math.min(Math.max(limit || 3, 1), SECTION_LIMIT_MAX);

    const categories = await this.prisma.news_category.findMany({
      where: {
        site_code: siteCode,
        news_type: type,
        is_active: true,
        ...NOT_ROOT,
      },
      select: { id: true, name: true, slug: true, description: true },
      orderBy: ORDER_BY,
    });

    const findArticles = (where: Prisma.newsWhereInput) =>
      this.prisma.news.findMany({
        where: { site_code: siteCode, type, is_visible: true, ...where },
        select: SECTION_ARTICLE_SELECT,
        orderBy: { created_date: 'desc' },
        take,
      });

    // Mỗi danh mục 1 query `take` riêng, chạy song song (dùng index news_category_id). Số danh mục ít nên
    // đơn giản và rẻ hơn 1 query window function; Prisma 4.8 cũng không có take theo nhóm.
    const [uncategorizedRows, ...rowsByCategory] = await Promise.all([
      findArticles({
        OR: [
          { news_category_id: null },
          { news_category: { is: { is_active: false } } },
        ],
      }),
      ...categories.map((c) => findArticles({ news_category_id: c.id })),
    ]);

    const sections = categories
      .map((c, i) => {
        const ref = { id: Number(c.id), name: c.name, slug: c.slug };
        return {
          ...ref,
          description: c.description,
          articles: rowsByCategory[i].map((a) =>
            this.serializeSectionArticle(a, ref),
          ),
        };
      })
      .filter((s) => s.articles.length > 0);

    return {
      sections,
      uncategorized: uncategorizedRows.map((a) =>
        this.serializeSectionArticle(a, null),
      ),
    };
  }

  // ===== CMS =====

  async findAll(siteCode: string, type?: string) {
    this.assertSiteAllowed(siteCode);

    const list = await this.prisma.news_category.findMany({
      where: { site_code: siteCode, ...(type && { news_type: type }) },
      include: { _count: { select: { news: true } } },
      orderBy: ORDER_BY,
    });

    // Nhóm theo loại (thứ tự menu), trong nhóm gốc luôn đứng đầu; sort ổn định nên danh mục con giữ ORDER_BY.
    return list
      .map((c) => this.serialize(c))
      .sort(
        (a, b) =>
          ROOT_TYPES.indexOf(a.news_type) - ROOT_TYPES.indexOf(b.news_type) ||
          Number(b.is_root) - Number(a.is_root),
      );
  }

  async findOne(id: number, siteCode: string) {
    this.assertSiteAllowed(siteCode);
    const category = await this.getOwned(id, siteCode);
    return { success: true, data: this.serialize(category) };
  }

  async create(dto: CreateNewsCategoryDto, siteCode: string) {
    this.assertSiteAllowed(siteCode);

    try {
      const slug = this.buildSlug(dto.slug || dto.name);
      await this.assertSlugAvailable(siteCode, dto.news_type, slug);
      await this.assertSlugNotUsedByArticle(siteCode, dto.news_type, slug);

      const category = await this.prisma.news_category.create({
        data: {
          name: dto.name,
          slug,
          news_type: dto.news_type,
          description: dto.description || null,
          meta_title: dto.meta_title || null,
          meta_description: dto.meta_description || null,
          top_text: dto.top_text || null,
          bottom_content: dto.bottom_content || null,
          priority: dto.priority ?? 0,
          is_active: dto.is_active ?? true,
          site_code: siteCode,
        },
      });

      this.revalidate.revalidateSite(siteCode);

      return {
        success: true,
        data: this.serialize(category),
        message: 'Tạo danh mục thành công',
      };
    } catch (error) {
      this.rethrow(error, 'creating');
    }
  }

  async update(id: number, dto: UpdateNewsCategoryDto, siteCode: string) {
    this.assertSiteAllowed(siteCode);

    try {
      const current = await this.getOwned(id, siteCode);
      const data: Prisma.news_categoryUpdateInput = {
        updated_date: new Date(),
      };

      if (dto.name !== undefined) data.name = dto.name;

      // Đổi tên KHÔNG đổi slug (giữ URL). Chỉ đổi khi client gửi slug. Gốc: slug luôn cố định.
      const isRoot = isNewsCategoryRoot(current);
      if (dto.slug !== undefined && !isRoot) {
        const slug = this.buildSlug(dto.slug || dto.name || current.name);
        if (slug !== current.slug) {
          await this.assertSlugAvailable(
            siteCode,
            current.news_type,
            slug,
            current.id,
          );
          await this.assertSlugNotUsedByArticle(
            siteCode,
            current.news_type,
            slug,
          );
          data.slug = slug;
        }
      }

      if (dto.description !== undefined)
        data.description = dto.description || null;
      if (dto.meta_title !== undefined)
        data.meta_title = dto.meta_title || null;
      if (dto.meta_description !== undefined)
        data.meta_description = dto.meta_description || null;
      if (dto.top_text !== undefined) data.top_text = dto.top_text || null;
      if (dto.bottom_content !== undefined)
        data.bottom_content = dto.bottom_content || null;
      if (dto.priority !== undefined) data.priority = dto.priority;
      // Trang tổng luôn tồn tại nên gốc không có trạng thái ẩn.
      if (dto.is_active !== undefined && !isRoot)
        data.is_active = dto.is_active;

      const category = await this.prisma.news_category.update({
        where: { id: current.id },
        data,
      });

      this.revalidate.revalidateSite(siteCode);

      return {
        success: true,
        data: this.serialize(category),
        message: 'Cập nhật danh mục thành công',
      };
    } catch (error) {
      this.rethrow(error, 'updating');
    }
  }

  // FK ON DELETE SET NULL: bài viết đang gắn tự về "chưa có danh mục".
  async remove(id: number, siteCode: string) {
    this.assertSiteAllowed(siteCode);
    const current = await this.getOwned(id, siteCode);
    if (isNewsCategoryRoot(current)) {
      throw new BadRequestException('Không thể xoá danh mục gốc (trang tổng)');
    }

    const detached = await this.prisma.news.count({
      where: { news_category_id: current.id },
    });

    await this.prisma.news_category.delete({ where: { id: current.id } });

    this.revalidate.revalidateSite(siteCode);

    return {
      success: true,
      message: 'Xoá danh mục thành công',
      detached_articles: detached,
    };
  }
}
