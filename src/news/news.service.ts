import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { CreateNewsDto } from './dto/create-news.dto';
import { UpdateNewsDto } from './dto/update-news.dto';
import { ClientNewsSearchDto } from './dto/client-news-search.dto';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  ROOT_SLUGS,
  isNewsCategorySite,
  isNewsCategoryType,
} from '../news-category/news-category.constants';

// Kèm danh mục cho API client (get-all, :id) để formatNewsForResponse trả newsCategory.
const NEWS_CATEGORY_INCLUDE = Prisma.validator<Prisma.newsInclude>()({
  news_category: { select: { name: true, slug: true, is_active: true } },
});

// Slug URL bài viết (findIdBySlug dùng hàm này). Export để news-category chặn slug danh mục trùng slug bài viết,
// vì lermao dùng chung đường dẫn /cam-nang-pha-che/[slug] cho cả danh mục và bài viết.
export const convertToSlug = (str: string): string => {
  if (!str) return '';

  return str
    .toLowerCase()
    .replace(/tri ân/g, 'tri-an')
    .replace(/à|á|ạ|ả|ã|â|ầ|ấ|ậ|ẩ|ẫ|ă|ằ|ắ|ặ|ẳ|ẵ/g, 'a')
    .replace(/è|é|ẹ|ẻ|ẽ|ê|ề|ế|ệ|ể|ễ/g, 'e')
    .replace(/ì|í|ị|ỉ|ĩ/g, 'i')
    .replace(/ò|ó|ọ|ỏ|õ|ô|ồ|ố|ộ|ổ|ỗ|ơ|ờ|ớ|ợ|ở|ỡ/g, 'o')
    .replace(/ù|ú|ụ|ủ|ũ|ư|ừ|ứ|ự|ử|ữ/g, 'u')
    .replace(/ỳ|ý|ỵ|ỷ|ỹ/g, 'y')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
};

@Injectable()
export class NewsService {
  prisma = new PrismaClient();

  async findIdBySlug(slug: string, type: string, siteCode: string = 'dieptra') {
    try {
      const articles = await this.prisma.news.findMany({
        where: { type, site_code: siteCode },
        select: { id: true, title: true },
        orderBy: { created_date: 'desc' },
      });

      const foundArticle = articles.find((article) => {
        const title = article.title || '';
        return convertToSlug(title) === slug;
      });

      if (!foundArticle) {
        throw new NotFoundException(
          `Không tìm thấy bài viết với slug "${slug}" và type "${type}"`,
        );
      }

      return {
        id: Number(foundArticle.id),
        title: foundArticle.title,
        slug: convertToSlug(foundArticle.title || ''),
      };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new InternalServerErrorException(
        `Lỗi khi tìm bài viết: ${error.message}`,
      );
    }
  }

  async getArticleSections(siteCode: string = 'dieptra') {
    try {
      const articleTypes = [
        'KIEN_THUC_NGUYEN_LIEU',
        'KIEN_THUC_TRA',
        'TREND_PHA_CHE',
        'REVIEW_SAN_PHAM',
        'CONG_THUC_PHA_CHE',
        'NEWS',
        'WORKSHOP',
      ];

      const sections = await Promise.all(
        articleTypes.map(async (type) => {
          const articles = await this.prisma.news.findMany({
            where: {
              type,
              is_visible: true,
              site_code: siteCode,
            },
            select: {
              id: true,
              title: true,
              title_en: true,
              title_meta: true,
              description: true,
              images_url: true,
              created_date: true,
              type: true,
            },
            orderBy: { created_date: 'desc' },
            take: 3,
          });

          const formattedArticles = articles.map((article) => ({
            id: Number(article.id),
            title: article.title,
            title_en: article.title_en,
            title_meta: article.title_meta,
            description: article.description,
            imagesUrl: article.images_url ? JSON.parse(article.images_url) : [],
            createdDate: article.created_date,
            type: article.type,
          }));

          return { type, articles: formattedArticles };
        }),
      );

      return sections;
    } catch (error) {
      throw new InternalServerErrorException(
        `Lỗi khi lấy sections: ${error.message}`,
      );
    }
  }

  private formatNewsForResponse = (news: any) => {
    const parseImages = (imagesUrl: any) => {
      if (!imagesUrl) return [];
      if (typeof imagesUrl === 'string') {
        try {
          return JSON.parse(imagesUrl);
        } catch {
          return [];
        }
      }
      return imagesUrl;
    };

    return {
      id: Number(news.id),
      title: news.title || '',
      title_en: news.title_en || '',
      titleMeta: news.title_meta || null,
      description: news.description || '',
      htmlContent: news.html_content || '',
      imagesUrl: parseImages(news.images_url),
      embedUrl: news.embed_url || null,
      createdDate: news.created_date
        ? new Date(news.created_date).toISOString()
        : null,
      updatedDate: news.updated_date
        ? new Date(news.updated_date).toISOString()
        : null,
      viewCount: news.view ? Number(news.view) : 0,
      type: news.type || 'NEWS',
      is_visible: news.is_visible !== undefined ? news.is_visible : true,
      is_featured: news.is_featured === true,
      newsCategoryId:
        news.news_category_id != null ? Number(news.news_category_id) : null,
      // Chỉ có khi query include NEWS_CATEGORY_INCLUDE (API client) và danh mục đang hiện.
      // lermao dùng slug để dựng URL /cam-nang-pha-che/<danh-mục>/<bài>; null -> URL phẳng /cam-nang-pha-che/<bài>.
      newsCategory: news.news_category?.is_active
        ? {
            id: Number(news.news_category_id),
            name: news.news_category.name,
            slug: news.news_category.slug,
          }
        : null,
    };
  };

  // Danh mục chỉ áp dụng cho site lermao + type có danh mục; ngoài ra luôn null.
  // Danh mục phải tồn tại, cùng site và đúng loại bài viết (cho phép danh mục đang ẩn).
  private async resolveNewsCategoryId(
    id: number | null | undefined,
    type: string | null | undefined,
    siteCode: string,
  ): Promise<bigint | null> {
    if (
      id === undefined ||
      id === null ||
      !isNewsCategorySite(siteCode) ||
      !isNewsCategoryType(type)
    ) {
      return null;
    }

    const category = await this.prisma.news_category.findFirst({
      where: {
        id: BigInt(id),
        site_code: siteCode,
        news_type: type,
        slug: { notIn: ROOT_SLUGS }, // gốc là trang tổng, không chứa bài
      },
      select: { id: true },
    });

    if (!category) {
      throw new BadRequestException(
        'Danh mục không tồn tại, khác site hoặc không đúng loại bài viết',
      );
    }

    return category.id;
  }

  // lermao dùng chung /cam-nang-pha-che/[slug] cho danh mục và bài viết (trang tìm danh mục trước):
  // tiêu đề sinh slug trùng slug danh mục thì bài viết sẽ bị che -> chặn ngay khi lưu.
  private async assertTitleNotCategorySlug(
    title: string | null | undefined,
    type: string | null | undefined,
    siteCode: string,
  ) {
    if (!isNewsCategorySite(siteCode) || !isNewsCategoryType(type)) return;

    const slug = convertToSlug(title || '');
    // Slug gốc không chiếm URL /cam-nang-pha-che/<slug> nên không che bài viết.
    if (!slug || ROOT_SLUGS.includes(slug)) return;

    const category = await this.prisma.news_category.findFirst({
      where: { site_code: siteCode, news_type: type, slug },
      select: { name: true },
    });

    if (category) {
      throw new BadRequestException(
        `Tiêu đề tạo ra đường dẫn "${slug}" trùng với danh mục "${category.name}". Vui lòng đổi tiêu đề.`,
      );
    }
  }

  async findAllForClient(
    searchDto: ClientNewsSearchDto,
    siteCode: string = 'dieptra',
  ) {
    const {
      pageSize = 10,
      pageNumber = 0,
      title,
      type,
      featured,
      categoryId,
    } = searchDto;

    const where: any = {
      is_visible: true,
      site_code: siteCode,
    };

    if (title) where.title = { contains: title };
    if (type) where.type = type;
    if (featured === true) where.is_featured = true;
    if (categoryId) where.news_category_id = BigInt(categoryId);

    const totalElements = await this.prisma.news.count({ where });

    const news = await this.prisma.news.findMany({
      where,
      skip: pageNumber * pageSize,
      take: pageSize,
      orderBy: [{ created_date: 'desc' }],
      include: NEWS_CATEGORY_INCLUDE,
    });

    const content = news.map(this.formatNewsForResponse);

    return {
      content,
      totalElements,
      totalPages: Math.ceil(totalElements / pageSize),
      number: pageNumber,
      size: pageSize,
      pageable: { pageNumber, pageSize },
    };
  }

  async toggleVisibility(id: number, siteCode: string = 'dieptra') {
    try {
      const existingNews = await this.prisma.news.findUnique({
        where: { id: BigInt(id) },
        select: { id: true, title: true, is_visible: true, site_code: true },
      });

      if (!existingNews)
        throw new NotFoundException(`News with ID ${id} not found`);

      if (existingNews.site_code !== siteCode) {
        throw new BadRequestException(
          `News belongs to site "${existingNews.site_code}"`,
        );
      }

      const newVisibility = !existingNews.is_visible;

      const updatedNews = await this.prisma.news.update({
        where: { id: BigInt(id) },
        data: { is_visible: newVisibility },
        select: { id: true, title: true, is_visible: true },
      });

      return {
        id: Number(updatedNews.id),
        title: updatedNews.title,
        is_visible: updatedNews.is_visible,
        message: `Bài viết "${updatedNews.title}" đã được ${newVisibility ? 'hiển thị' : 'ẩn'}`,
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      )
        throw error;
      throw new BadRequestException(
        `Failed to toggle visibility: ${error.message}`,
      );
    }
  }

  // Ghim / bỏ ghim bài nổi bật. Loại bài nào cũng ghim được, nhưng cả site chỉ 1 bài:
  // ghim bài mới thì bỏ ghim bài cũ (bất kể loại) trong cùng transaction.
  async toggleFeatured(id: number, siteCode: string = 'dieptra') {
    const news = await this.prisma.news.findUnique({
      where: { id: BigInt(id) },
      select: {
        title: true,
        site_code: true,
        is_visible: true,
        is_featured: true,
      },
    });

    if (!news) throw new NotFoundException(`News with ID ${id} not found`);

    if (news.site_code !== siteCode) {
      throw new BadRequestException(`News belongs to site "${news.site_code}"`);
    }

    const isFeatured = !news.is_featured;

    // Chỉ chặn khi ghim; bỏ ghim luôn được phép.
    if (isFeatured && news.is_visible === false) {
      throw new BadRequestException(
        'Bài viết đang ẩn, hãy hiển thị bài trước khi ghim',
      );
    }

    await this.prisma.$transaction([
      ...(isFeatured
        ? [
            this.prisma.news.updateMany({
              where: { site_code: siteCode, is_featured: true },
              data: { is_featured: false },
            }),
          ]
        : []),
      this.prisma.news.update({
        where: { id: BigInt(id) },
        data: { is_featured: isFeatured },
        select: { id: true },
      }),
    ]);

    return {
      id,
      title: news.title,
      is_featured: isFeatured,
      message: `Bài viết "${news.title}" đã được ${isFeatured ? 'ghim nổi bật' : 'bỏ ghim'}`,
    };
  }

  // Ngày tạo do CMS chọn: bỏ trống -> undefined; sai định dạng hoặc ở tương lai -> 400.
  // Cho lệch 5 phút để tránh lỗi do đồng hồ máy CMS và server lệch nhau.
  private parseCreatedDate(value?: string | null): Date | undefined {
    if (value === undefined || value === null || value === '') return undefined;

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Ngày tạo không hợp lệ');
    }
    if (date.getTime() > Date.now() + 5 * 60 * 1000) {
      throw new BadRequestException('Ngày tạo không được ở tương lai');
    }
    return date;
  }

  async create(createNewsDto: CreateNewsDto, siteCode: string = 'dieptra') {
    try {
      const {
        title,
        title_en,
        description,
        description_en,
        htmlContent,
        html_content_en,
        imagesUrl,
        type,
        embedUrl,
        titleMeta,
        createdDate,
      } = createNewsDto;

      const newsData: any = {
        title,
        title_en,
        title_meta: titleMeta,
        description,
        description_en,
        html_content: htmlContent,
        html_content_en: html_content_en,
        images_url: imagesUrl ? JSON.stringify(imagesUrl) : null,
        type: type || 'NEWS',
        embed_url: embedUrl,
        created_date: this.parseCreatedDate(createdDate) ?? new Date(),
        updated_date: new Date(),
        is_visible: true,
        site_code: siteCode,
      };

      const newsCategoryId = await this.resolveNewsCategoryId(
        createNewsDto.newsCategoryId,
        newsData.type,
        siteCode,
      );
      if (newsCategoryId !== null) newsData.news_category_id = newsCategoryId;

      await this.assertTitleNotCategorySlug(
        newsData.title,
        newsData.type,
        siteCode,
      );

      const news = await this.prisma.news.create({ data: newsData });

      return this.formatNewsForResponse(news);
    } catch (error) {
      throw new BadRequestException(`Failed to create news: ${error.message}`);
    }
  }

  async findAll(
    searchDto: {
      pageSize?: number;
      pageNumber?: number;
      title?: string;
      type?: string;
    },
    siteCode: string = 'dieptra',
  ) {
    const { pageSize = 10, pageNumber = 0, title, type } = searchDto;

    const where: any = { site_code: siteCode };
    if (title) where.title = { contains: title };
    if (type) where.type = type;

    const totalElements = await this.prisma.news.count({ where });

    const news = await this.prisma.news.findMany({
      where,
      skip: pageNumber * pageSize,
      take: pageSize,
      orderBy: [{ created_date: 'desc' }],
    });

    const content = news.map(this.formatNewsForResponse);

    return {
      content,
      totalElements,
      totalPages: Math.ceil(totalElements / pageSize),
      number: pageNumber,
      size: pageSize,
    };
  }

  async findOne(id: number) {
    const news = await this.prisma.news.findUnique({
      where: { id: BigInt(id) },
      include: NEWS_CATEGORY_INCLUDE,
    });

    if (!news) throw new NotFoundException(`News with ID ${id} not found`);

    return this.formatNewsForResponse(news);
  }

  async findOneForClient(id: number) {
    const news = await this.prisma.news.findFirst({
      where: {
        id: BigInt(id),
        is_visible: true,
      },
      select: {
        id: true,
        title: true,
        title_en: true,
        title_meta: true,
        description: true,
        html_content: true,
        images_url: true,
        embed_url: true,
        created_date: true,
        updated_date: true,
        view: true,
        type: true,
      },
    });

    if (!news) {
      throw new NotFoundException(`News with ID ${id} not found`);
    }

    return this.formatNewsForResponse(news);
  }

  async incrementViewCount(id: number) {
    const existingNews = await this.prisma.news.findUnique({
      where: { id: BigInt(id) },
      select: { id: true, view: true, title: true },
    });

    if (!existingNews) {
      throw new NotFoundException(`News with ID ${id} not found`);
    }

    const currentView = existingNews.view ?? 0;
    const newView = currentView + 1;

    const updatedNews = await this.prisma.news.update({
      where: { id: BigInt(id) },
      data: { view: newView },
      select: { id: true, view: true, title: true },
    });

    console.log(
      `✅ Article "${updatedNews.title}" - View: ${currentView} → ${updatedNews.view}`,
    );

    return {
      message: 'View count incremented successfully',
      oldView: currentView,
      newView: Number(updatedNews.view),
      articleId: Number(updatedNews.id),
    };
  }

  async update(
    id: number,
    updateNewsDto: UpdateNewsDto,
    siteCode: string = 'dieptra',
  ) {
    const existingNews = await this.prisma.news.findUnique({
      where: { id: BigInt(id) },
    });

    if (!existingNews)
      throw new NotFoundException(`News with ID ${id} not found`);

    if (existingNews.site_code !== siteCode) {
      throw new BadRequestException(
        `News belongs to site "${existingNews.site_code}"`,
      );
    }

    const updateData: any = { updated_date: new Date() };

    const createdDate = this.parseCreatedDate(updateNewsDto.createdDate);
    if (createdDate) updateData.created_date = createdDate;

    if (updateNewsDto.title !== undefined)
      updateData.title = updateNewsDto.title;
    if (updateNewsDto.title_en !== undefined)
      updateData.title_en = updateNewsDto.title_en;
    if (updateNewsDto.titleMeta !== undefined)
      updateData.title_meta = updateNewsDto.titleMeta;
    if (updateNewsDto.description !== undefined)
      updateData.description = updateNewsDto.description;
    if (updateNewsDto.description_en !== undefined)
      updateData.description_en = updateNewsDto.description_en;
    if (updateNewsDto.htmlContent !== undefined)
      updateData.html_content = updateNewsDto.htmlContent;
    if (updateNewsDto.html_content_en !== undefined)
      updateData.html_content_en = updateNewsDto.html_content_en;
    if (updateNewsDto.type !== undefined) updateData.type = updateNewsDto.type;

    // Danh mục: site/type không hỗ trợ -> gỡ (nếu đang gắn); null -> gỡ; undefined -> giữ nguyên.
    const nextType = updateNewsDto.type ?? existingNews.type;
    if (!isNewsCategorySite(siteCode) || !isNewsCategoryType(nextType)) {
      if (existingNews.news_category_id !== null)
        updateData.news_category_id = null;
    } else if (updateNewsDto.newsCategoryId !== undefined) {
      updateData.news_category_id = await this.resolveNewsCategoryId(
        updateNewsDto.newsCategoryId,
        nextType,
        siteCode,
      );
    }

    if (updateNewsDto.title !== undefined || updateNewsDto.type !== undefined) {
      await this.assertTitleNotCategorySlug(
        updateNewsDto.title ?? existingNews.title,
        nextType,
        siteCode,
      );
    }

    if (updateNewsDto.embedUrl !== undefined)
      updateData.embed_url = updateNewsDto.embedUrl;
    if (updateNewsDto.imagesUrl !== undefined) {
      updateData.images_url = updateNewsDto.imagesUrl
        ? JSON.stringify(updateNewsDto.imagesUrl)
        : null;
    }

    const updatedNews = await this.prisma.news.update({
      where: { id: BigInt(id) },
      data: updateData,
    });

    return this.formatNewsForResponse(updatedNews);
  }

  async remove(id: number, siteCode: string = 'dieptra') {
    const news = await this.prisma.news.findUnique({
      where: { id: BigInt(id) },
    });

    if (!news) throw new NotFoundException(`News with ID ${id} not found`);

    if (news.site_code !== siteCode) {
      throw new BadRequestException(`News belongs to site "${news.site_code}"`);
    }

    await this.prisma.news.delete({ where: { id: BigInt(id) } });
    return { message: 'News deleted successfully' };
  }

  async getFeaturedNews(
    limit: number = 5,
    type?: string,
    siteCode: string = 'dieptra',
  ) {
    const where: any = {
      is_featured: true,
      is_visible: true,
      site_code: siteCode,
    };
    if (type) where.type = type;

    const news = await this.prisma.news.findMany({
      where,
      take: limit,
      include: NEWS_CATEGORY_INCLUDE, // client cần slug danh mục để dựng link bài
      orderBy: { created_date: 'desc' },
    });

    return news.map(this.formatNewsForResponse);
  }

  async getRelatedNews(
    currentId: number,
    limit: number = 4,
    siteCode: string = 'dieptra',
  ) {
    const currentNews = await this.prisma.news.findUnique({
      where: { id: BigInt(currentId) },
      select: { type: true, site_code: true },
    });

    if (!currentNews) return [];

    const relatedNews = await this.prisma.news.findMany({
      where: {
        type: currentNews.type,
        id: { not: BigInt(currentId) },
        is_visible: true,
        site_code: siteCode,
      },
      take: limit,
      orderBy: { created_date: 'desc' },
    });

    return relatedNews.map(this.formatNewsForResponse);
  }
}
