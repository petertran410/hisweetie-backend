import {
  Injectable,
  NotFoundException,
  Logger,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { PrismaClient, Prisma, category } from '@prisma/client';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { KiotVietAuthService } from 'src/auth/kiotviet-auth/auth.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { async, firstValueFrom } from 'rxjs';
import { ProductListItemDto } from './dto/product-list-response.dto';
import { RevalidateService } from '../common/revalidate.service';
import { isSiteRootCategory } from '../category/category.constants';

interface CategoryHierarchyItem {
  id: number;
  name: string;
  name_en: string | null;
  slug: string;
  level: number;
  href: string;
}

interface KiotProduct {
  id: number;
  code: string;
  barCode?: string;
  name: string;
  fullName: string;
  categoryId?: number;
  categoryName?: string;
  tradeMarkId?: number;
  tradeMarkName?: string;
  type?: number;
  title?: string;
  general_description?: string;
  description?: string;
  instruction?: string;
  is_featured?: boolean;
  allowsSale?: boolean;
  hasVariants?: boolean;
  basePrice?: number;
  unit?: string;
  masterProductId?: number;
  masterCode?: string;
  masterUnitId?: number;
  conversionValue?: number;
  weight?: number;
  isLotSerialControl?: boolean;
  isBatchExpireControl?: boolean;
  orderTemplate?: string;
  minQuantity?: number;
  maxQuantity?: number;
  isRewardPoint?: boolean;
  isActive?: boolean;
  retailerId?: number;
  modifiedDate?: string;
  createdDate?: string;

  // Detailed fields from enrichment
  attributes?: Array<{
    productId: number;
    attributeName: string;
    attributeValue: string;
  }>;

  units?: Array<{
    id: number;
    code: string;
    name: string;
    fullName: string;
    unit: string;
    conversionValue: number;
    basePrice: number;
  }>;

  inventories: Array<{
    productId: number;
    productCode?: string;
    productName?: string;
    branchId: number;
    branchName?: string;
    cost: number;
    onHand: number;
    reserved: number;
    lineNumber: number;
    actualReserved?: number;
    minQuantity?: number;
    maxQuantity?: number;
    isActive?: boolean;
    onOrder?: number;
  }>;

  priceBooks?: Array<{
    productId: number;
    priceBookId: number;
    priceBookName: string;
    price: number;
    isActive?: boolean;
    startDate?: string;
    endDate?: string;
  }>;

  images?: Array<{
    image: string;
  }>;

  productSerials?: Array<{
    productId: number;
    serialNumber: string;
    status: number;
    branchId: number;
    quantity?: number;
    createdDate?: string;
    modifiedDate?: string;
  }>;

  productBatchExpires?: Array<{
    productId: number;
    onHand: number;
    batchName: string;
    expireDate?: string;
    fullNameVirgule: string;
    branchId: number;
  }>;

  warranties?: Array<{
    productId: number;
    description?: string;
    numberTime: number;
    timeType: number;
    warrantyType: number;
    createdDate?: string;
    modifiedDate?: string;
  }>;

  productFormulas?: Array<{
    materialId: number;
    materialCode: string;
    materialFullName: string;
    materialName: string;
    quantity: number;
    basePrice: number;
    productId?: number;
  }>;
}

@Injectable()
export class ProductService {
  private readonly logger = new Logger(ProductService.name);
  public readonly prisma = new PrismaClient();
  private readonly baseUrl: string;
  private readonly PAGE_SIZE = 100;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly prismaService: PrismaService,
    private readonly authService: KiotVietAuthService,
    private readonly revalidate: RevalidateService,
  ) {
    const baseUrl = this.configService.get<string>('KIOT_BASE_URL');
    if (!baseUrl) {
      throw new Error('KIOT_BASE_URL environment variable is not configured');
    }
    this.baseUrl = baseUrl;
  }

  async syncAllProducts(): Promise<void> {
    let currentItem = 0;
    let processedCount = 0;
    let totalProducts = 0;
    let consecutiveEmptyPages = 0;
    let consecutiveErrorPages = 0;
    let lastValidTotal = 0;
    let processedProductIds = new Set<number>();

    try {
      const MAX_CONSECUTIVE_EMPTY_PAGES = 5;
      const MAX_CONSECUTIVE_ERROR_PAGES = 3;
      const RETRY_DELAY_MS = 2000;
      const MAX_TOTAL_RETRIES = 10;

      let totalRetries = 0;

      while (true) {
        const currentPage = Math.floor(currentItem / this.PAGE_SIZE) + 1;

        if (totalProducts > 0) {
          if (currentItem >= totalProducts) {
            this.logger.log(
              `✅ Pagination complete. Processed ${processedCount}/${totalProducts} products`,
            );
            break;
          }
        }

        try {
          this.logger.log(
            `📄 Fetching page ${currentPage} (items ${currentItem} - ${currentItem + this.PAGE_SIZE - 1})`,
          );

          const response = await this.fetchProductsListWithRetry({
            currentItem,
            pageSize: this.PAGE_SIZE,
            orderBy: 'createdDate',
            orderDirection: 'DESC',
            includeInventory: true,
            includePricebook: true,
            includeSerials: true,
            includeBatchExpires: true,
            includeWarranties: true,
            includeQuantity: true,
            includeMaterial: true,
            includeCombo: true,
          });

          consecutiveErrorPages = 0;

          const { data: products, total } = response;

          if (total !== undefined && total !== null) {
            if (totalProducts === 0) {
              this.logger.log(
                `📊 Total products detected: ${total}. Starting processing...`,
              );
              totalProducts = total;
            } else if (total !== totalProducts && total !== lastValidTotal) {
              this.logger.warn(
                `⚠️ Total count changed: ${totalProducts} → ${total}. Using latest.`,
              );
              totalProducts = total;
            }
            lastValidTotal = total;
          }

          if (!products || products.length === 0) {
            this.logger.warn(
              `⚠️ Empty page received at position ${currentItem}`,
            );
            consecutiveEmptyPages++;

            if (totalProducts > 0 && currentItem >= totalProducts) {
              this.logger.log('✅ Reached end of data (empty page past total)');
              break;
            }

            if (consecutiveEmptyPages >= MAX_CONSECUTIVE_EMPTY_PAGES) {
              this.logger.log(
                `🔚 Stopping after ${consecutiveEmptyPages} consecutive empty pages`,
              );
              break;
            }

            currentItem += this.PAGE_SIZE;
            continue;
          }

          const newProducts = products.filter((product) => {
            if (processedProductIds.has(product.id)) {
              this.logger.debug(
                `⚠️ Duplicate product ID detected: ${product.id} (${product.code})`,
              );
              return false;
            }
            processedProductIds.add(product.id);
            return true;
          });

          if (newProducts.length !== products.length) {
            this.logger.warn(
              `🔄 Filtered out ${products.length - newProducts.length} duplicate products on page ${currentPage}`,
            );
          }

          if (newProducts.length === 0) {
            this.logger.log(
              `⏭️ Skipping page ${currentPage} - all products already processed`,
            );
            currentItem += this.PAGE_SIZE;
            continue;
          }

          // Process products
          this.logger.log(
            `🔄 Processing ${newProducts.length} products from page ${currentPage}...`,
          );

          const productsWithDetails =
            await this.enrichProductsWithDetails(newProducts);
          const savedProducts =
            await this.saveProductsToDatabase(productsWithDetails);

          processedCount += savedProducts.length;
          currentItem += this.PAGE_SIZE;

          if (totalProducts > 0) {
            const completionPercentage = (processedCount / totalProducts) * 100;
            this.logger.log(
              `📈 Progress: ${processedCount}/${totalProducts} (${completionPercentage.toFixed(1)}%)`,
            );

            if (processedCount >= totalProducts) {
              this.logger.log('🎉 All products processed successfully!');
              break;
            }
          }

          consecutiveEmptyPages = 0;
          await new Promise((resolve) => setTimeout(resolve, 100));
        } catch (error) {
          consecutiveErrorPages++;
          totalRetries++;

          this.logger.error(
            `❌ Page ${currentPage} failed (attempt ${consecutiveErrorPages}/${MAX_CONSECUTIVE_ERROR_PAGES}): ${error.message}`,
          );

          if (
            consecutiveErrorPages >= MAX_CONSECUTIVE_ERROR_PAGES ||
            totalRetries >= MAX_TOTAL_RETRIES
          ) {
            throw new Error(
              `Too many consecutive errors (${consecutiveErrorPages}) or total retries (${totalRetries}). Last error: ${error.message}`,
            );
          }

          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
      }
    } catch (error) {
      throw error;
    }
  }

  async fetchProductsListWithRetry(
    params: {
      currentItem?: number;
      pageSize?: number;
      orderBy?: string;
      orderDirection?: string;
      includeInventory?: boolean;
      includePricebook?: boolean;
      includeSerials?: boolean;
      includeBatchExpires?: boolean;
      includeWarranties?: boolean;
      includeRemoveIds?: boolean;
      includeQuantity?: boolean;
      includeMaterial?: boolean;
      includeCombo?: boolean;
    },
    maxRetries: number = 5,
  ): Promise<any> {
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.fetchProductsList(params);
      } catch (error) {
        lastError = error as Error;

        if (attempt < maxRetries) {
          const delay = 2000 * attempt;
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    throw lastError;
  }

  async fetchProductsList(params: {
    currentItem?: number;
    pageSize?: number;
    orderBy?: string;
    orderDirection?: string;
    includeInventory?: boolean;
    includePricebook?: boolean;
    includeSerials?: boolean;
    includeBatchExpires?: boolean;
    includeWarranties?: boolean;
    includeRemoveIds?: boolean;
    includeQuantity?: boolean;
    includeMaterial?: boolean;
    includeCombo?: boolean;
  }): Promise<any> {
    const headers = await this.authService.getRequestHeaders();

    const queryParams = new URLSearchParams({
      currentItem: (params.currentItem || 0).toString(),
      pageSize: (params.pageSize || this.PAGE_SIZE).toString(),
      orderBy: params.orderBy || 'createdDate',
      orderDirection: params.orderDirection || 'DESC',
      includeInventory: (params.includeInventory || true).toString(),
      includePricebook: (params.includePricebook || true).toString(),
      includeSerials: (params.includeSerials || true).toString(),
      includeBatchExpires: (params.includeBatchExpires || true).toString(),
      includeWarranties: (params.includeWarranties || true).toString(),
      includeRemoveIds: (params.includeRemoveIds || false).toString(),
      includeQuantity: (params.includeQuantity || true).toString(),
      includeMaterial: (params.includeMaterial || true).toString(),
      includeCombo: (params.includeCombo || true).toString(),
    });

    const response = await firstValueFrom(
      this.httpService.get(`${this.baseUrl}/products?${queryParams}`, {
        headers,
        timeout: 45000,
      }),
    );

    return response.data;
  }

  private async enrichProductsWithDetails(products: any[]): Promise<any[]> {
    this.logger.log(`🔍 Enriching ${products.length} products with details...`);

    const enrichedProducts: any[] = [];

    for (const product of products) {
      try {
        const headers = await this.authService.getRequestHeaders();

        const queryParams = new URLSearchParams({
          includeInventory: 'true',
          includePricebook: 'true',
          includeSerials: 'true',
          includeBatchExpires: 'true',
          includeWarranties: 'true',
          includeQuantity: 'true',
          includeMaterial: 'true',
          includeCombo: 'true',
        });

        const response = await firstValueFrom(
          this.httpService.get(
            `${this.baseUrl}/products/${product.id}?${queryParams}`,
            { headers, timeout: 30000 },
          ),
        );

        if (response.data) {
          enrichedProducts.push(response.data);
        } else {
          enrichedProducts.push(product);
        }

        await new Promise((resolve) => setTimeout(resolve, 50));
      } catch (error) {
        this.logger.warn(
          `Failed to enrich product ${product.code}: ${error.message}`,
        );
        enrichedProducts.push(product);
      }
    }

    return enrichedProducts;
  }

  private async saveProductsToDatabase(
    products: KiotProduct[],
  ): Promise<any[]> {
    const savedProducts: any[] = [];

    for (const productData of products) {
      try {
        let priceToUse: number | null = null;

        if (productData.priceBooks && productData.priceBooks.length > 0) {
          const targetPriceBook = productData.priceBooks.find(
            (priceBook) =>
              priceBook.priceBookId === 486878 ||
              priceBook.priceBookName === 'BẢNG GIÁ LẺ HCM',
          );

          if (targetPriceBook && targetPriceBook.isActive !== false) {
            priceToUse = targetPriceBook.price;
          }
        }

        if (priceToUse === null && productData.basePrice) {
          priceToUse = productData.basePrice;
        }

        const existingProduct = await this.prismaService.product.findUnique({
          where: { kiotviet_id: BigInt(productData.id) },
          select: { id: true },
        });

        const product = await this.prismaService.product.upsert({
          where: { kiotviet_id: BigInt(productData.id) },
          update: {
            kiotviet_code: productData.code.trim(),
            kiotviet_name: productData.name.trim(),
            kiotviet_category_id: productData.categoryId,
            kiotviet_category_name: productData.categoryName,
            kiotviet_trademark_id: productData.tradeMarkId,
            kiotviet_type: productData.type ?? 1,
            kiotviet_price: priceToUse ? new Prisma.Decimal(priceToUse) : null,
            kiotviet_description: productData.description?.trim() || null,
            kiotviet_images: productData.images,
            kiotviet_synced_at: new Date(),
          },
          create: {
            kiotviet_id: BigInt(productData.id),
            kiotviet_code: productData.code.trim(),
            kiotviet_name: productData.name.trim(),
            kiotviet_category_id: productData.categoryId,
            kiotviet_category_name: productData.categoryName,
            kiotviet_trademark_id: productData.tradeMarkId,
            kiotviet_type: productData.type ?? 1,
            kiotviet_price: priceToUse ? new Prisma.Decimal(priceToUse) : null,
            kiotviet_description: productData.description?.trim() || null,
            kiotviet_images: productData.images,
            kiotviet_synced_at: new Date(),
          },
        });

        if (!existingProduct) {
          const siteCodes = ['dieptra', 'lermao'];
          // '' -> null để không vi phạm @@unique([site_code, slug]) khi tên rỗng
          const slug = this.convertToSlug(productData.name?.trim() || '') || null;

          for (const siteCode of siteCodes) {
            await this.prismaService.product_site_config.upsert({
              where: {
                product_id_site_code: {
                  product_id: product.id,
                  site_code: siteCode,
                },
              },
              update: {
                updated_date: new Date(),
              },
              create: {
                product_id: product.id,
                site_code: siteCode,
                title: productData.name?.trim() || null,
                slug,
                is_visible: siteCode === 'dieptra' ? true : false,
                is_featured: false,
                price_on: false,
                created_date: new Date(),
                updated_date: new Date(),
              },
            });
          }

          this.logger.debug(
            `Created site configs for product: ${productData.name} (ID: ${product.id})`,
          );
        }

        savedProducts.push(product);
      } catch (error) {
        this.logger.error(
          `❌ Failed to save product ${productData.code}: ${error.message}`,
        );
      }
    }

    this.logger.log(`✅ Saved ${savedProducts.length} products successfully`);
    return savedProducts;
  }

  async search(params: {
    pageSize: number;
    pageNumber: number;
    title?: string;
    title_en?: string;
    type?: number;
    categoryId?: number;
    isFromKiotViet?: boolean;
    includeHidden?: boolean;
  }) {
    try {
      const {
        pageSize,
        pageNumber,
        title,
        title_en,
        type,
        categoryId,
        isFromKiotViet,
        includeHidden = false,
      } = params;

      const skip = pageNumber * pageSize;
      const take = pageSize;

      const where: Prisma.productWhereInput = {};

      if (!includeHidden) {
        where.is_visible = true;
      }

      if (title) {
        where.OR = [
          { title: { contains: title } },
          { pos_name: { contains: title } },
          { kiotviet_name: { contains: title } },
        ];
      }

      if (title_en) {
        where.OR = [
          { title_en: { contains: title_en } },
          { pos_name: { contains: title } },
          { kiotviet_name: { contains: title } },
        ];
      }

      if (type !== undefined) {
        where.kiotviet_type = type;
      }

      if (categoryId) {
        where.category_id = BigInt(categoryId);
      }

      if (isFromKiotViet !== undefined) {
        where.is_from_kiotviet = isFromKiotViet;
      }

      const orderByClause: Prisma.productOrderByWithRelationInput = {
        id: 'desc',
      };

      const [products, total] = await Promise.all([
        this.prisma.product.findMany({
          where,
          skip,
          take,
          orderBy: orderByClause,
          include: {
            category: { select: { id: true, name: true, name_en: true } },
          },
        }),
        this.prisma.product.count({ where }),
      ]);

      const transformedProducts = products.map((product) => {
        const transformed = this.transformProduct(product);

        return {
          ...transformed,
          isVisible: product.is_visible === true,
        };
      });

      let statistics = {};
      if (includeHidden) {
        const [visibleCount, hiddenCount, featuredCount] = await Promise.all([
          this.prisma.product.count({ where: { ...where, is_visible: true } }),
          this.prisma.product.count({ where: { ...where, is_visible: false } }),
          this.prisma.product.count({ where: { ...where, is_featured: true } }),
        ]);

        statistics = {
          total,
          visible: visibleCount,
          hidden: hiddenCount,
          featured: featuredCount,
        };
      }

      return {
        content: transformedProducts,
        totalElements: total,
        totalPages: Math.ceil(total / pageSize),
        pageNumber,
        pageSize,
        ...(includeHidden && { statistics }),
      };
    } catch (error) {
      this.logger.error('Failed to search products:', error.message);
      throw new BadRequestException(
        `Failed to search products: ${error.message}`,
      );
    }
  }

  async findById(id: number) {
    try {
      const product = await this.prisma.product.findUnique({
        where: { id: BigInt(id) },
        include: {
          category: {
            select: { id: true, name: true, description: true, name_en: true },
          },
        },
      });

      if (!product) {
        throw new NotFoundException(`Product with ID ${id} not found`);
      }

      return this.transformProduct(product);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(`Failed to find product ${id}:`, error.message);
      throw new BadRequestException(`Failed to find product: ${error.message}`);
    }
  }

  async getProductsByCategories(params: {
    pageSize: number;
    pageNumber: number;
    categoryId?: number;
    orderBy?: string;
    isDesc?: boolean;
    title?: string;
    title_meta?: string;
    title_en?: string;
    includeHidden?: boolean;
  }) {
    try {
      const {
        pageSize,
        pageNumber,
        categoryId,
        orderBy = 'id',
        isDesc = true,
        title,
        title_meta,
        title_en,
        includeHidden = false,
      } = params;

      const skip = pageNumber * pageSize;
      const take = pageSize;

      const where: Prisma.productWhereInput = {};

      if (!includeHidden) {
        where.is_visible = true;
      }

      if (title) {
        where.OR = [
          { title: { contains: title } },
          { pos_name: { contains: title } },
          { kiotviet_name: { contains: title } },
        ];
      }

      if (title_en) {
        where.OR = [
          { title_en: { contains: title_en } },
          { pos_name: { contains: title } },
          { kiotviet_name: { contains: title } },
        ];
      }

      if (categoryId) {
        where.category_id = BigInt(categoryId);
      }

      const orderByClause: Prisma.productOrderByWithRelationInput = {};
      if (orderBy === 'title') {
        orderByClause.title = isDesc ? 'desc' : 'asc';
      } else if (orderBy === 'price') {
        orderByClause.pos_price = isDesc ? 'desc' : 'asc';
      } else {
        orderByClause[orderBy] = isDesc ? 'desc' : 'asc';
      }

      const [products, total] = await Promise.all([
        this.prisma.product.findMany({
          where,
          skip,
          take,
          orderBy: orderByClause,
          include: {
            category: {
              select: {
                id: true,
                name: true,
                name_en: true,
                description: true,
                parent_id: true,
              },
            },
          },
        }),
        this.prisma.product.count({ where }),
      ]);

      const transformedProducts = products.map((product: any) => {
        return {
          id: Number(product.id),
          title:
            product.title ||
            product.pos_name ||
            product.kiotviet_name ||
            'Untitled Product',
          title_en:
            product.title_en ||
            product.pos_name ||
            product.kiotviet_name ||
            'Untitled Product',
          title_meta: product.title_meta ?? '',
          price: this.getEffectivePrice(product),
          general_description: product.general_description,
          description: product.description,
          instruction: product.instruction,
          rate: product.rate,
          isFeatured: product.is_featured === true,
          isVisible: product.is_visible === true,
          imagesUrl: this.getProductImages(product),

          categoryId: product.category_id ? Number(product.category_id) : null,
          category: product.category
            ? {
                id: Number(product.category.id),
                name: product.category.name,
                name_en: product.name_en,
                description: product.category.description,
                parent_id: product.category.parent_id
                  ? Number(product.category.parent_id)
                  : null,
              }
            : null,
          ofCategories: product.category
            ? [
                {
                  id: Number(product.category.id),
                  name: product.category.name,
                  description: product.category.description,
                },
              ]
            : [],
        };
      });

      return {
        content: transformedProducts,
        totalElements: total,
        totalPages: Math.ceil(total / pageSize),
        pageNumber,
        pageSize,
        filters: {
          includeHidden,
          categoryId,
          totalCount: total,
        },
      };
    } catch (error) {
      this.logger.error('Failed to get products by categories:', error.message);
      throw new BadRequestException(`Failed to get products: ${error.message}`);
    }
  }

  private transformProduct(product: any) {
    const productTitle =
      product.title ||
      product.pos_name ||
      product.kiotviet_name ||
      product.title_meta ||
      product.title_en ||
      'Untitled Product';

    const productPrice = this.getEffectivePrice(product);

    const ofCategories = product.category
      ? [
          {
            id: Number(product.category.id),
            name: product.category.name,
          },
        ]
      : [];

    const categoryInfo = product.category
      ? {
          id: Number(product.category.id),
          name: product.category.name,
          name_en: product.name_en,
          slug: product.category.slug,
          description: product.category.description,
          parent_id: product.category.parent_id
            ? Number(product.category.parent_id)
            : null,
          path: product.category.path,
          level: product.category.level,
          image_url: product.category.image_url,
        }
      : null;

    const imagesUrl = this.getProductImages(product);

    return {
      id: Number(product.id),
      title: productTitle,
      title_en: product.title_en,
      title_meta: product.title_meta,
      slug: this.convertToSlug(productTitle),
      price: productPrice,
      quantity: product.quantity || 0,
      general_description: product.general_description,
      categoryId: product.category_id ? Number(product.category_id) : null,
      category: categoryInfo,
      ofCategories: ofCategories,
      description: product.description,
      instruction: product.instruction,
      embedUrl: product.embed_url,
      rate: product.rate,
      isFeatured: product.is_featured === true,
      isVisible: product.is_visible === true,
      price_on: product.price_on,
      imagesUrl: imagesUrl,
      featuredThumbnail: product.featured_thumbnail,
      recipeThumbnail: product.recipe_thumbnail,
      kiotViet: {
        id: product.kiotviet_id ? Number(product.kiotviet_id) : null,
        code: product.kiotviet_code,
        name: product.kiotviet_name,
        price: product.kiotviet_price ? Number(product.kiotviet_price) : null,
        type: product.kiotviet_type,
        images: product.kiotviet_images,
        kiotviet_description: product.kiotviet_description,
      },
      posCode: product.pos_code,
      posName: product.pos_name,
      posImages: this.getPosImages(product),
      posPrice:
        product.pos_price === null || product.pos_price === undefined
          ? null
          : Number(product.pos_price),
      isFromPos: product.pos_code !== null && product.pos_code !== undefined,
      isFromKiotViet: product.is_from_kiotviet === true,
    };
  }

  private getEffectivePrice(product: any): number | null {
    if (product.pos_price !== null && product.pos_price !== undefined) {
      return Number(product.pos_price);
    }

    if (
      product.kiotviet_price !== null &&
      product.kiotviet_price !== undefined
    ) {
      return Number(product.kiotviet_price);
    }

    return null;
  }

  private getPosImages(product: any): string[] {
    return Array.isArray(product.pos_images)
      ? product.pos_images.filter(
          (image: unknown): image is string => typeof image === 'string',
        )
      : [];
  }

  private getLegacyImages(product: any): string[] {
    return Array.isArray(product.kiotviet_images)
      ? product.kiotviet_images.filter(
          (image: unknown): image is string => typeof image === 'string',
        )
      : [];
  }

  private parseImages(value: unknown): string[] {
    if (!value) {
      return [];
    }

    if (Array.isArray(value)) {
      return value.filter(
        (image: unknown): image is string => typeof image === 'string',
      );
    }

    if (typeof value !== 'string') {
      return [];
    }

    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter(
            (image: unknown): image is string => typeof image === 'string',
          )
        : [];
    } catch {
      return [];
    }
  }

  private getProductImages(product: any): string[] {
    const configuredImages = this.parseImages(product.images_url);
    if (configuredImages.length) {
      return configuredImages;
    }

    const posImages = this.getPosImages(product);
    if (posImages.length) {
      return posImages;
    }

    return this.getLegacyImages(product);
  }

  // Hình bên thứ ba: ưu tiên POS, không có thì dùng hình KiotViet cũ
  private getThirdPartyImages(product: any): string[] {
    const posImages = this.getPosImages(product);
    return posImages.length ? posImages : this.getLegacyImages(product);
  }

  /**
   * Tách hình CMS và hình bên thứ ba cho 1 site.
   * - cmsImages: hình CMS tự upload, đã bỏ URL trùng hình bên thứ ba
   *   (form cũ từng copy URL POS vào images_url mỗi lần lưu).
   * - usePosImages = true  → web hiển thị hình CMS trước, hình bên thứ ba sau.
   * - usePosImages = false → web chỉ hiển thị hình CMS.
   */
  private resolveSiteImages(product: any, sc: any) {
    const thirdPartyImages = this.getThirdPartyImages(product);
    const thirdPartySet = new Set(thirdPartyImages);
    const siteImages = this.parseImages(sc?.images_url);
    const ownImages = siteImages.length
      ? siteImages
      : this.parseImages(product.images_url);
    const cmsImages = ownImages.filter((image) => !thirdPartySet.has(image));
    // Khớp DEFAULT b'0' của DB: chưa có dòng cấu hình site thì không dùng hình POS
    const usePosImages = sc?.use_pos_images ?? false;

    return {
      cmsImages,
      thirdPartyImages,
      usePosImages,
      imagesUrl: usePosImages
        ? [...cmsImages, ...thirdPartyImages]
        : cmsImages,
    };
  }

  async create(
    createProductDto: CreateProductDto,
    siteCode: string = 'dieptra',
  ) {
    try {
      let imagesUrlString: string | null = null;
      if (createProductDto.images_url) {
        if (Array.isArray(createProductDto.images_url)) {
          imagesUrlString = JSON.stringify(createProductDto.images_url);
        } else {
          imagesUrlString = createProductDto.images_url;
        }
      }

      const productData: Prisma.productCreateInput = {
        title: createProductDto.title,
        title_meta: createProductDto.title_meta,
        description: createProductDto.description,
        general_description: createProductDto.general_description,
        instruction: createProductDto.instruction,
        embed_url: createProductDto.embed_url,
        is_featured: createProductDto.is_featured,
        is_visible: createProductDto.is_visible,
        rate: createProductDto.rate,
        featured_thumbnail: createProductDto.featured_thumbnail,
        recipe_thumbnail: createProductDto.recipe_thumbnail,
        images_url: imagesUrlString,
        is_from_kiotviet: false,
        kiotviet_price: createProductDto.kiotviet_price
          ? new Prisma.Decimal(createProductDto.kiotviet_price)
          : null,
        category: createProductDto.category_id
          ? {
              connect: { id: BigInt(createProductDto.category_id) },
            }
          : undefined,
      };

      // Danh mục là theo site → chỉ nhận danh mục của site đang tạo
      let categorySlug: string | null = null;
      if (createProductDto.category_id) {
        const category = await this.prisma.category.findUnique({
          where: { id: BigInt(createProductDto.category_id) },
          select: { slug: true, site_code: true },
        });
        if (!category) {
          throw new BadRequestException('Category not found');
        }
        if (category.site_code !== siteCode) {
          throw new BadRequestException(
            `Category belongs to site "${category.site_code}", not "${siteCode}"`,
          );
        }
        categorySlug = category.slug ?? null;
      }

      const otherSiteCode = siteCode === 'lermao' ? 'dieptra' : 'lermao';

      // Tạo product + config 2 site trong 1 transaction để không sinh product mồ côi
      const product = await this.prisma.$transaction(async (tx) => {
        const created = await tx.product.create({
          data: productData,
          include: {
            category: true,
          },
        });

        let slug = this.convertToSlug(createProductDto.title) || null;
        if (slug) {
          const taken = await tx.product_site_config.findFirst({
            where: { site_code: siteCode, slug },
            select: { id: true },
          });
          if (taken) slug = `${slug}-${created.id}`;
        }

        // Site đang chọn: có nội dung, ẩn cho tới khi editor bật hiển thị
        await tx.product_site_config.create({
          data: {
            product_id: created.id,
            site_code: siteCode,
            slug,
            title: createProductDto.title,
            title_meta: createProductDto.title_meta,
            description: createProductDto.description,
            general_description: createProductDto.general_description,
            instruction: createProductDto.instruction,
            embed_url: createProductDto.embed_url,
            images_url: imagesUrlString,
            featured_thumbnail: createProductDto.featured_thumbnail,
            is_featured: createProductDto.is_featured ?? false,
            price_on: createProductDto.price_on ?? false,
            category_id: createProductDto.category_id
              ? BigInt(createProductDto.category_id)
              : null,
            category_slug: categorySlug,
            is_visible: false,
            created_date: new Date(),
            updated_date: new Date(),
          },
        });

        // Site còn lại: dòng rỗng, ẩn (giống POS sync) — không copy nội dung
        await tx.product_site_config.create({
          data: {
            product_id: created.id,
            site_code: otherSiteCode,
            is_visible: false,
            is_featured: false,
            price_on: false,
            created_date: new Date(),
            updated_date: new Date(),
          },
        });

        return created;
      });

      this.logger.log(
        `Created custom product: ${product.title} (ID: ${product.id}) for site ${siteCode}`,
      );
      this.revalidate.revalidateSite(siteCode);
      return this.transformProduct(product);
    } catch (error) {
      this.logger.error('Failed to create product:', error.message);
      throw new BadRequestException(
        `Failed to create product: ${error.message}`,
      );
    }
  }

  async update(
    id: number,
    updateProductDto: UpdateProductDto,
    siteCode: string = 'dieptra',
  ) {
    try {
      const existingProduct = await this.prisma.product.findUnique({
        where: { id: BigInt(id) },
        select: {
          id: true,
          category_id: true,
          is_from_kiotviet: true,
          title: true,
          title_en: true,
          title_meta: true,
          kiotviet_name: true,
          description_en: true,
          description: true,
          instruction: true,
          instruction_en: true,
        },
      });

      if (!existingProduct) {
        throw new NotFoundException(`Product with ID ${id} not found`);
      }

      let slug: string | undefined = undefined;
      if (
        updateProductDto.title ||
        existingProduct.title ||
        existingProduct.kiotviet_name ||
        existingProduct.title_en
      ) {
        const slugSource =
          updateProductDto.title ||
          existingProduct.title ||
          existingProduct.kiotviet_name ||
          existingProduct.title_en;
        if (slugSource) {
          slug = this.convertToSlug(slugSource);
        }
      }

      const extractedCategoryId: any = this.extractCategoryId(updateProductDto);
      const categorySlug = await this.syncCategorySlug(extractedCategoryId);

      if (
        updateProductDto.categoryIds &&
        updateProductDto.categoryIds.length > 0
      ) {
        updateProductDto.category_id = updateProductDto.categoryIds[0];
      }

      const oldCategoryId = existingProduct.category_id
        ? Number(existingProduct.category_id)
        : null;
      const newCategoryId = updateProductDto.category_id || null;

      let imagesUrlString: string | null | undefined = undefined;
      if (updateProductDto.images_url !== undefined) {
        if (updateProductDto.images_url === null) {
          imagesUrlString = null;
        } else if (Array.isArray(updateProductDto.images_url)) {
          imagesUrlString = JSON.stringify(updateProductDto.images_url);
        } else {
          imagesUrlString = updateProductDto.images_url;
        }
      }

      const updateData: Prisma.productUpdateInput = {
        title: updateProductDto.title,
        title_en: updateProductDto.title_en,
        title_meta: updateProductDto.title_meta,
        slug: slug,
        description: updateProductDto.description,
        description_en: updateProductDto.description_en,
        general_description: updateProductDto.general_description,
        instruction: updateProductDto.instruction,
        instruction_en: updateProductDto.instruction_en,
        embed_url: updateProductDto.embed_url,
        is_featured: updateProductDto.is_featured,
        is_visible: updateProductDto.is_visible,
        price_on: updateProductDto.price_on,
        rate: updateProductDto.rate,
        featured_thumbnail: updateProductDto.featured_thumbnail,
        recipe_thumbnail: updateProductDto.recipe_thumbnail,
        images_url: imagesUrlString,
        kiotviet_price: updateProductDto.kiotviet_price
          ? new Prisma.Decimal(updateProductDto.kiotviet_price)
          : undefined,
        category:
          extractedCategoryId !== undefined
            ? extractedCategoryId
              ? { connect: { id: BigInt(extractedCategoryId) } }
              : { disconnect: true }
            : undefined,
        category_slug: categorySlug,
      };

      Object.keys(updateData).forEach((key) => {
        if (updateData[key] === undefined) {
          delete updateData[key];
        }
      });

      const result = await this.prisma.$transaction(async (tx) => {
        const product = await tx.product.update({
          where: { id: BigInt(id) },
          data: updateData,
          include: { category: true },
        });

        if (oldCategoryId !== newCategoryId) {
          await this.updateCategoryCounts(tx, oldCategoryId, newCategoryId);
        }

        return product;
      });

      this.logger.log(
        `Updated product: ${result.title || result.kiotviet_name} (ID: ${result.id}) - Category: ${oldCategoryId} - Title_en: ${result.title_en} → ${newCategoryId}`,
      );

      this.revalidate.revalidateSite(siteCode);
      return this.transformProduct(result);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(`Failed to update product ${id}:`, error.message);
      throw new BadRequestException(
        `Failed to update product: ${error.message}`,
      );
    }
  }

  private extractCategoryId(
    dto: UpdateProductDto | CreateProductDto,
  ): number | null | undefined {
    if (dto.category_id !== undefined) {
      return dto.category_id;
    }

    if (dto.categoryIds?.length) {
      return dto.categoryIds[0];
    }

    return undefined;
  }

  private async updateCategoryCounts(
    tx: any,
    oldCategoryId: number | null,
    newCategoryId: number | null,
  ): Promise<void> {
    if (oldCategoryId) {
      await tx.category.update({
        where: { id: BigInt(oldCategoryId) },
        data: {
          direct_product_count: { decrement: 1 },
          product_count: { decrement: 1 },
        },
      });

      await this.updateAncestorCounts(tx, oldCategoryId, -1);
    }

    if (newCategoryId) {
      await tx.category.update({
        where: { id: BigInt(newCategoryId) },
        data: {
          direct_product_count: { increment: 1 },
          product_count: { increment: 1 },
        },
      });

      await this.updateAncestorCounts(tx, newCategoryId, 1);
    }
  }

  private async updateAncestorCounts(
    tx: any,
    categoryId: number,
    delta: number,
  ): Promise<void> {
    let currentId = categoryId;

    while (currentId) {
      const category = await tx.category.findUnique({
        where: { id: BigInt(currentId) },
        select: { parent_id: true },
      });

      if (!category?.parent_id) break;

      const parentId = Number(category.parent_id);
      await tx.category.update({
        where: { id: BigInt(parentId) },
        data: { product_count: { increment: delta } },
      });

      currentId = parentId;
    }
  }

  async remove(id: number, siteCode: string = 'dieptra') {
    try {
      const existingProduct = await this.prisma.product.findUnique({
        where: { id: BigInt(id) },
      });

      if (!existingProduct) {
        throw new NotFoundException(`Product with ID ${id} not found`);
      }

      if (existingProduct.is_from_kiotviet) {
        this.logger.warn(
          `Deleting KiotViet product ${id}. It will be re-synced on next sync operation.`,
        );
      }

      await this.prisma.product.delete({
        where: { id: BigInt(id) },
      });

      this.logger.log(
        `Deleted product: ${existingProduct.title || existingProduct.kiotviet_name} (ID: ${id})`,
      );
      this.revalidate.revalidateSite(siteCode);
      return { message: `Product ${id} deleted successfully` };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(`Failed to delete product ${id}:`, error.message);
      throw new BadRequestException(
        `Failed to delete product: ${error.message}`,
      );
    }
  }

  async getStatistics() {
    try {
      const [
        totalProducts,
        kiotVietProducts,
        customProducts,
        visibleProducts,
        featuredProducts,
      ] = await Promise.all([
        this.prisma.product.count(),
        this.prisma.product.count({ where: { is_from_kiotviet: true } }),
        this.prisma.product.count({ where: { is_from_kiotviet: false } }),
        this.prisma.product.count({ where: { is_visible: true } }),
        this.prisma.product.count({ where: { is_featured: true } }),
      ]);

      return {
        total: totalProducts,
        kiotViet: kiotVietProducts,
        custom: customProducts,
        visible: visibleProducts,
        featured: featuredProducts,
      };
    } catch (error) {
      this.logger.error('Failed to get product statistics:', error.message);
      throw new BadRequestException(
        `Failed to get statistics: ${error.message}`,
      );
    }
  }

  async getKiotVietProductsByTrademark(
    trademarkId: number,
    limit: number = 10,
  ) {
    try {
      const products = await this.prisma.product.findMany({
        where: {
          kiotviet_trademark_id: trademarkId,
          is_from_kiotviet: true,
        },
        take: limit,
      });

      return products.map((product) => this.transformProduct(product));
    } catch (error) {
      this.logger.error(
        `Failed to get products by trademark ${trademarkId}:`,
        error.message,
      );
      throw new BadRequestException(
        `Failed to get products by trademark: ${error.message}`,
      );
    }
  }

  async bulkUpdateVisibility(
    productIds: number[],
    isVisible: boolean,
    siteCode: string = 'dieptra',
  ) {
    try {
      const result = await this.prisma.product.updateMany({
        where: {
          id: { in: productIds.map((id) => BigInt(id)) },
        },
        data: {
          is_visible: isVisible,
        },
      });

      this.logger.log(
        `Bulk updated visibility for ${result.count} products to ${isVisible}`,
      );
      this.revalidate.revalidateSite(siteCode);
      return { updated: result.count, isVisible };
    } catch (error) {
      this.logger.error('Failed to bulk update visibility:', error.message);
      throw new BadRequestException(
        `Failed to bulk update visibility: ${error.message}`,
      );
    }
  }

  async toggleVisibility(id: number, siteCode: string = 'dieptra') {
    try {
      const existingProduct = await this.prisma.product.findUnique({
        where: { id: BigInt(id) },
        select: { id: true, title: true, is_visible: true },
      });

      if (!existingProduct) {
        throw new NotFoundException(`Product with ID ${id} not found`);
      }

      const newVisibility = !existingProduct.is_visible;

      const updatedProduct = await this.prisma.product.update({
        where: { id: BigInt(id) },
        data: { is_visible: newVisibility },
        select: {
          id: true,
          title: true,
          is_visible: true,
        },
      });

      this.logger.log(`Product ${id} visibility toggled to: ${newVisibility}`);

      this.revalidate.revalidateSite(siteCode);
      return {
        id: Number(updatedProduct.id),
        title: updatedProduct.title,
        is_visible: updatedProduct.is_visible,
        message: `Sản phẩm "${updatedProduct.title}" đã được ${newVisibility ? 'hiển thị' : 'ẩn'}`,
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(
        `Failed to toggle visibility for product ${id}:`,
        error.message,
      );
      throw new BadRequestException(
        `Failed to toggle visibility: ${error.message}`,
      );
    }
  }

  async bulkToggleVisibility(
    productIds: number[],
    targetVisibility: boolean,
    siteCode: string = 'dieptra',
  ) {
    try {
      const bigIntIds = productIds.map((id) => BigInt(id));

      const existingProducts = await this.prisma.product.findMany({
        where: { id: { in: bigIntIds } },
        select: { id: true, title: true },
      });

      const foundIds = existingProducts.map((p) => Number(p.id));
      const notFoundIds = productIds.filter((id) => !foundIds.includes(id));

      const updateResult = await this.prisma.product.updateMany({
        where: { id: { in: bigIntIds } },
        data: { is_visible: targetVisibility },
      });

      this.logger.log(
        `Bulk updated ${updateResult.count} products visibility to: ${targetVisibility}`,
      );

      this.revalidate.revalidateSite(siteCode);
      return {
        updated: updateResult.count,
        failed: notFoundIds.length,
        notFoundIds: notFoundIds,
        message: `Đã cập nhật ${updateResult.count} sản phẩm ${targetVisibility ? 'hiển thị' : 'ẩn'}${notFoundIds.length > 0 ? `, ${notFoundIds.length} sản phẩm không tìm thấy` : ''}`,
      };
    } catch (error) {
      this.logger.error('Failed to bulk toggle visibility:', error.message);
      throw new BadRequestException(
        `Failed to bulk toggle visibility: ${error.message}`,
      );
    }
  }

  async searchForCMS(params: {
    pageSize: number;
    pageNumber: number;
    title?: string;
    categoryId?: number;
    categoryIds?: number[];
    visibilityFilter?: boolean;
    includeHidden?: boolean;
    orderBy?: string;
    isDesc?: boolean;
    excludeProductId?: number;
    randomize?: boolean;
  }) {
    try {
      const {
        pageSize,
        pageNumber,
        title,
        categoryId,
        categoryIds,
        visibilityFilter,
        includeHidden = true,
        orderBy = 'id',
        isDesc = true,
        excludeProductId,
        randomize = false,
      } = params;

      const skip = pageNumber * pageSize;
      const take = pageSize;
      const where: Prisma.productWhereInput = {};

      if (!includeHidden) {
        where.is_visible = true;
      } else if (visibilityFilter !== undefined) {
        where.is_visible = visibilityFilter;
      }

      if (title) {
        const searchTerm = title.trim();
        where.OR = [
          { title: { equals: searchTerm } },
          { kiotviet_name: { equals: searchTerm } },
          { kiotviet_code: { equals: searchTerm } },
          { title: { startsWith: searchTerm } },
          { kiotviet_name: { startsWith: searchTerm } },
          { kiotviet_code: { startsWith: searchTerm } },
          { title: { contains: searchTerm } },
          { kiotviet_name: { contains: searchTerm } },
          { kiotviet_code: { contains: searchTerm } },
        ];
      }

      if (categoryIds && categoryIds.length > 0) {
        where.category_id = {
          in: categoryIds.map((id) => BigInt(id)),
        };
      } else if (categoryId) {
        where.category_id = BigInt(categoryId);
      }

      if (excludeProductId) {
        where.id = {
          not: BigInt(excludeProductId),
        };
      }

      if (randomize) {
        const allProducts = await this.prisma.product.findMany({
          where,
          include: {
            category: true,
          },
        });

        const shuffled = allProducts.sort(() => Math.random() - 0.5);
        const selectedProducts = shuffled.slice(0, pageSize);

        const transformedProducts = selectedProducts.map((product) =>
          this.transformProductForCMS(product),
        );

        return {
          content: transformedProducts,
          totalElements: allProducts.length,
          totalPages: Math.ceil(allProducts.length / pageSize),
          pageNumber,
          pageSize,
        };
      }

      const orderByClause = this.buildSortClause(orderBy, isDesc);

      const [products, total] = await Promise.all([
        this.prisma.product.findMany({
          where,
          skip,
          take,
          orderBy: orderByClause,
          include: {
            category: true,
          },
        }),
        this.prisma.product.count({ where }),
      ]);

      const transformedProducts = products.map((product) =>
        this.transformProductForCMS(product),
      );

      return {
        content: transformedProducts,
        totalElements: total,
        totalPages: Math.ceil(total / pageSize),
        pageNumber,
        pageSize,
      };
    } catch (error) {
      this.logger.error('Failed to search products for CMS:', error.message);
      throw new BadRequestException(
        `Failed to search products for CMS: ${error.message}`,
      );
    }
  }

  async searchForCMSWithSiteConfig(params: any, siteCode: string = 'dieptra') {
    const {
      pageSize = 10,
      pageNumber = 0,
      title,
      categoryId,
      categoryIds,
      visibilityFilter,
      includeHidden = true,
      orderBy,
      isDesc,
      excludeProductId,
      randomize,
    } = params;

    // Build product_site_config where clause
    const siteConfigWhere: any = { site_code: siteCode };

    if (visibilityFilter !== undefined) {
      siteConfigWhere.is_visible = visibilityFilter;
    }

    if (categoryIds?.length > 0) {
      siteConfigWhere.category_id = { in: categoryIds.map((id) => BigInt(id)) };
    } else if (categoryId) {
      siteConfigWhere.category_id = BigInt(categoryId);
    }

    // Build main product where clause
    const where: any = {
      site_configs: { some: siteConfigWhere },
    };

    if (title) {
      where.OR = [
        { title: { contains: title } },
        { pos_name: { contains: title } },
        { kiotviet_name: { contains: title } },
        { title_en: { contains: title } },
      ];
    }

    if (excludeProductId) {
      where.id = { not: BigInt(excludeProductId) };
    }

    const skip = pageNumber * pageSize;
    const take = pageSize;
    const sortByEffectivePrice = orderBy === 'kiotviet_price';

    const [products, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        ...(sortByEffectivePrice ? {} : { skip, take }),
        orderBy: sortByEffectivePrice
          ? { id: isDesc ? 'desc' : 'asc' }
          : this.buildSortClause(orderBy, isDesc),
        include: {
          site_configs: {
            where: { site_code: siteCode },
            include: {
              category: {
                select: {
                  id: true,
                  name: true,
                  name_en: true,
                  slug: true,
                  description: true,
                  parent_id: true,
                  level: true,
                  path: true,
                  image_url: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    const mergedProducts = products.map((product) =>
      this.mergeProductWithSiteConfig(product, siteCode),
    );
    const content = sortByEffectivePrice
      ? mergedProducts
          .sort((left, right) => {
            const leftPrice = left.price;
            const rightPrice = right.price;

            if (leftPrice === null && rightPrice === null) return 0;
            if (leftPrice === null) return 1;
            if (rightPrice === null) return -1;

            return isDesc ? rightPrice - leftPrice : leftPrice - rightPrice;
          })
          .slice(skip, skip + take)
      : mergedProducts;

    return {
      content,
      totalElements: total,
      totalPages: Math.ceil(total / pageSize),
      pageNumber,
      pageSize,
    };
  }

  private buildSortClause(
    orderBy: string = 'id',
    isDesc: boolean = true,
  ): Prisma.productOrderByWithRelationInput {
    const direction = isDesc ? 'desc' : 'asc';

    switch (orderBy) {
      case 'title':
        return { title: direction };
      case 'kiotviet_price':
        return { pos_price: direction };
      case 'id':
      default:
        return { id: direction };
    }
  }

  private transformProductForCMS(product: any) {
    const imagesUrl = this.getProductImages(product);

    return {
      id: Number(product.id),
      title: product.title,
      title_en: product.title_en,
      title_meta: product.title_meta,
      kiotviet_name: product.kiotviet_name,
      kiotviet_code: product.kiotviet_code,
      kiotviet_price: product.kiotviet_price
        ? Number(product.kiotviet_price)
        : null,
      kiotviet_images: product.kiotviet_images,
      kiotviet_description: product.kiotviet_description,
      posCode: product.pos_code,
      posName: product.pos_name,
      posImages: this.getPosImages(product),
      posPrice:
        product.pos_price === null || product.pos_price === undefined
          ? null
          : Number(product.pos_price),
      isFromPos: product.pos_code !== null && product.pos_code !== undefined,
      price: this.getEffectivePrice(product),

      imagesUrl,

      description: product.description,
      general_description: product.general_description,
      instruction: product.instruction,

      category_slug: product.category_slug,
      slug: product.slug,

      is_visible: product.is_visible,
      is_featured: product.is_featured,
      price_on: product.price_on,
      rate: product.rate,

      category_id: product.category_id ? Number(product.category_id) : null,
      category: product.category
        ? {
            id: Number(product.category.id),
            name: product.category.name,
            name_en: product.category.name_en,
            description: product.category.description,
            parent_id: product.category.parent_id
              ? Number(product.category.parent_id)
              : null,
            path: product.category.path,
            title_meta: product.category.title_meta,
            slug: product.category.slug,
          }
        : null,

      ofCategories: product.category
        ? [
            {
              id: Number(product.category.id),
              name: product.category.name,
              description: product.category.description,
            },
          ]
        : [],

      kiotviet_data: {
        id: product.kiotviet_id ? Number(product.kiotviet_id) : null,
        code: product.kiotviet_code,
        name: product.kiotviet_name,
        price: product.kiotviet_price ? Number(product.kiotviet_price) : null,
        synced_at: product.kiotviet_synced_at,
      },
      pos_data: {
        id: product.pos_product_id,
        code: product.pos_code,
        name: product.pos_name,
        price: this.getEffectivePrice(product),
        synced_at: product.pos_synced_at,
      },
    };
  }

  async getVisibilityStatistics() {
    try {
      const [total, visible, hidden, featured, kiotVietProducts] =
        await Promise.all([
          this.prisma.product.count(),
          this.prisma.product.count({ where: { is_visible: true } }),
          this.prisma.product.count({ where: { is_visible: false } }),
          this.prisma.product.count({ where: { is_featured: true } }),
          this.prisma.product.count({ where: { is_from_kiotviet: true } }),
        ]);

      return {
        total,
        visible,
        hidden,
        featured,
        kiotVietProducts,
        customProducts: total - kiotVietProducts,
        visibilityRate: total > 0 ? ((visible / total) * 100).toFixed(1) : '0',
        hiddenRate: total > 0 ? ((hidden / total) * 100).toFixed(1) : '0',
      };
    } catch (error) {
      this.logger.error('Failed to get visibility statistics:', error.message);
      throw new BadRequestException(
        `Failed to get statistics: ${error.message}`,
      );
    }
  }

  async getAllProductsForClient(): Promise<{
    data: ProductListItemDto[];
    total: number;
    success: boolean;
    message: string;
  }> {
    try {
      const products = await this.prisma.product.findMany({
        select: {
          id: true,
          category_id: true,
          category_slug: true,
          description: true,
          general_description: true,
          instruction: true,
          title: true,
          title_en: true,
          pos_code: true,
          pos_name: true,
          pos_price: true,
          pos_images: true,
          kiotviet_name: true,
          kiotviet_images: true,
          kiotviet_price: true,
          kiotviet_description: true,
        },
        where: {
          is_visible: true,
        },
        orderBy: {
          id: 'desc',
        },
      });

      const formattedProducts: ProductListItemDto[] = products.map(
        (product) => ({
          ...product,
          id: Number(product.id),
          category_id: product.category_id ? Number(product.category_id) : null,
          kiotviet_price: product.kiotviet_price
            ? Number(product.kiotviet_price)
            : null,
          price: this.getEffectivePrice(product),
          posCode: product.pos_code,
          posName: product.pos_name,
          posImages: this.getPosImages(product),
          posPrice:
            product.pos_price === null || product.pos_price === undefined
              ? null
              : Number(product.pos_price),
          isFromPos:
            product.pos_code !== null && product.pos_code !== undefined,
        }),
      );

      return {
        data: formattedProducts,
        total: formattedProducts.length,
        success: true,
        message: 'Products fetched successfully',
      };
    } catch (error) {
      console.error('Error fetching products:', error);
      throw new Error('Failed to fetch products');
    }
  }

  async updateProductCategory(
    productId: number,
    categoryId: number | null,
    siteCode: string = 'dieptra',
  ) {
    let categorySlug: string | null = null;

    if (categoryId) {
      const category = await this.prisma.category.findUnique({
        where: { id: BigInt(categoryId) },
        select: { slug: true },
      });

      if (!category) {
        throw new NotFoundException('Category not found');
      }

      categorySlug = category.slug;
    }

    const updatedProduct = await this.prisma.product.update({
      where: { id: BigInt(productId) },
      data: {
        category_id: categoryId ? BigInt(categoryId) : null,
        category_slug: categorySlug, // Sync slug
      },
      include: { category: true },
    });

    this.revalidate.revalidateSite(siteCode);
    return this.transformProduct(updatedProduct);
  }

  private async syncCategorySlug(
    categoryId: number | null,
  ): Promise<string | null> {
    if (!categoryId) return null;

    const category = await this.prisma.category.findUnique({
      where: { id: BigInt(categoryId) },
      select: { slug: true },
    });

    return category?.slug || null;
  }

  async findIdBySlug(slug: string, categorySlug: string) {
    try {
      const category = await this.prisma.category.findFirst({
        where: { slug: categorySlug },
      });

      if (!category) {
        throw new NotFoundException(
          `Category with slug "${categorySlug}" not found`,
        );
      }

      const products = await this.prisma.product.findMany({
        where: {
          category_id: category.id,
          is_visible: true,
          OR: [{ title: { not: null } }, { kiotviet_name: { not: null } }],
        },
        select: {
          id: true,
          title: true,
          title_en: true,
          kiotviet_name: true,
          category: {
            select: { slug: true, name: true },
          },
        },
        orderBy: { id: 'desc' },
      });

      const foundProduct = products.find((product) => {
        const productTitle = product.title || product.kiotviet_name || '';
        const productSlug = this.convertToSlug(productTitle);
        return productSlug === slug;
      });

      if (!foundProduct) {
        throw new NotFoundException(
          `Product with slug "${slug}" in category "${categorySlug}" not found`,
        );
      }

      return {
        id: Number(foundProduct.id),
        title: foundProduct.title || foundProduct.kiotviet_name,
        title_en: foundProduct.title_en || foundProduct.kiotviet_name,
        slug: this.convertToSlug(
          foundProduct.title || foundProduct.kiotviet_name || '',
        ),
        category: {
          slug: foundProduct.category?.slug,
          name: foundProduct.category?.name,
        },
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Error finding product: ${error.message}`,
      );
    }
  }

  private convertToSlug(title: string): string {
    if (!title) return '';

    return title
      .toLowerCase()
      .trim()
      .replace(/[áàảãạâấầẩẫậăắằẳẵặ]/g, 'a')
      .replace(/[éèẻẽẹêếềểễệ]/g, 'e')
      .replace(/[íìỉĩị]/g, 'i')
      .replace(/[óòỏõọôốồổỗộơớờởỡợ]/g, 'o')
      .replace(/[úùủũụưứừửữự]/g, 'u')
      .replace(/[ýỳỷỹỵ]/g, 'y')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  async generateSlugsForExistingProducts(): Promise<any> {
    try {
      const products = await this.prisma.product.findMany({
        where: { OR: [{ slug: null }, { slug: '' }] },
      });

      let updated = 0;
      let failed = 0;

      for (const product of products) {
        try {
          const slugSource = product.title || product.kiotviet_name;
          if (slugSource) {
            const slug = this.convertToSlug(slugSource);

            await this.prisma.product.update({
              where: { id: product.id },
              data: { slug },
            });
            updated++;
          }
        } catch (error) {
          this.logger.error(
            `Failed to update slug for product ${product.id}: ${error.message}`,
          );
          failed++;
        }
      }

      if (updated > 0) {
        this.revalidate.revalidateSite('dieptra');
        this.revalidate.revalidateSite('lermao');
      }

      return {
        success: true,
        message: `Generated slugs: ${updated} updated, ${failed} failed`,
        statistics: { updated, failed, total: products.length },
      };
    } catch (error) {
      this.logger.error(`Failed to generate slugs: ${error.message}`);
      throw error;
    }
  }

  async findBySlug(slug: string): Promise<any> {
    try {
      const products = await this.prisma.product.findMany({
        where: {
          is_visible: true,
          OR: [{ title: { not: null } }, { kiotviet_name: { not: null } }],
        },
        include: {
          category: {
            select: {
              id: true,
              name: true,
              name_en: true,
              description: true,
              parent_id: true,
            },
          },
        },
      });

      const exactMatch = products.find((product) => {
        const productTitle = product.title || product.kiotviet_name;
        return productTitle && this.convertToSlug(productTitle) === slug;
      });

      if (exactMatch) {
        return this.transformProductWithHierarchy(exactMatch);
      }

      throw new NotFoundException(`Product not found: ${slug}`);
    } catch (error) {
      this.logger.error(`Failed to find product by slug: ${slug}`, error);
      throw error;
    }
  }

  private async transformProductWithHierarchy(product: any) {
    const basicProduct = this.transformProduct(product);

    let categoryHierarchy: any[] = [];

    if (product.category && product.category_id) {
      categoryHierarchy = await this.buildCategoryHierarchyForProduct(
        Number(product.category_id),
      );
    }

    return {
      ...basicProduct,
      categoryHierarchy,
    };
  }

  private async buildCategoryHierarchyForProduct(
    categoryId: number,
  ): Promise<CategoryHierarchyItem[]> {
    try {
      const allCategories = await this.prisma.category.findMany({
        select: {
          id: true,
          name: true,
          name_en: true,
          slug: true,
          parent_id: true,
          level: true,
        },
      });

      const hierarchy: Omit<CategoryHierarchyItem, 'href'>[] = [];
      let currentId: number | null = categoryId;

      while (currentId) {
        const category = allCategories.find(
          (cat) => Number(cat.id) === currentId,
        );

        if (!category) break;

        if (category.name && category.slug && category.level !== null) {
          hierarchy.unshift({
            id: Number(category.id),
            name: category.name,
            name_en: category.name_en,
            slug: category.slug,
            level: category.level,
          });
        }

        currentId = category.parent_id ? Number(category.parent_id) : null;
      }

      return hierarchy.map((cat, index): CategoryHierarchyItem => {
        const slugPath = hierarchy
          .slice(0, index + 1)
          .map((c) => c.slug)
          .join('/');

        return {
          ...cat,
          href: `/san-pham/${slugPath}`,
        };
      });
    } catch (error) {
      this.logger.error('Failed to build category hierarchy:', error);
      return [];
    }
  }

  async getFeaturedProductsByCategories() {
    try {
      const featuredProducts = await this.prisma.product.findMany({
        where: {
          is_featured: true,
          is_visible: true,
          category_id: { not: null },
        },
        include: {
          category: {
            select: {
              id: true,
              name: true,
              name_en: true,
              slug: true,
              description: true,
              image_url: true,
              parent_id: true,
            },
          },
        },
        orderBy: { id: 'desc' },
      });

      const allCategoriesRaw = await this.prisma.category.findMany({
        where: {
          slug: { not: null },
        },
        select: {
          id: true,
          slug: true,
          parent_id: true,
        },
      });

      const allCategories = allCategoriesRaw.filter(
        (cat): cat is { id: bigint; slug: string; parent_id: bigint | null } =>
          cat.slug !== null,
      );

      const groupedByCategory = new Map<string, any>();

      featuredProducts.forEach((product) => {
        const categoryId = product.category_id?.toString();
        if (!categoryId || !product.category || !product.category.slug) return;

        if (!groupedByCategory.has(categoryId)) {
          const slugPath = this.buildCategorySlugPath(
            Number(product.category_id),
            allCategories,
          );

          groupedByCategory.set(categoryId, {
            categoryId: Number(product.category_id),
            categoryName: product.category.name,
            categorySlug: product.category.slug,
            categorySlugPath: slugPath,
            categoryImage: product.category.image_url,
            products: [],
          });
        }

        const transformedProduct = this.transformProduct(product);
        groupedByCategory.get(categoryId).products.push(transformedProduct);
      });

      return Array.from(groupedByCategory.values()).filter(
        (group) => group.products.length > 0,
      );
    } catch (error) {
      this.logger.error(
        'Failed to get featured products by categories:',
        error.message,
      );
      throw new BadRequestException(
        `Failed to get featured products: ${error.message}`,
      );
    }
  }

  private buildCategorySlugPath(
    categoryId: number,
    allCategories: Array<{
      id: bigint;
      slug: string;
      parent_id: bigint | null;
    }>,
  ): string {
    const slugs: string[] = [];
    let currentId: number | null = categoryId;

    while (currentId) {
      const category = allCategories.find(
        (cat) => Number(cat.id) === currentId,
      );

      if (!category) break;

      slugs.unshift(category.slug);
      currentId = category.parent_id ? Number(category.parent_id) : null;
    }

    return slugs.join('/');
  }

  private mergeProductWithSiteConfig(product: any, siteCode: string) {
    const sc = product.site_configs?.[0];

    const productTitle =
      sc?.title ||
      product.title ||
      product.pos_name ||
      product.kiotviet_name ||
      product.title_en ||
      'Untitled';

    const productPrice = this.getEffectivePrice(product);
    const legacyPrice =
      product.kiotviet_price === null ||
      product.kiotviet_price === undefined
        ? null
        : Number(product.kiotviet_price);

    const { imagesUrl, usePosImages } = this.resolveSiteImages(product, sc);

    // embedUrl: nếu product đã có site_config thì tôn trọng giá trị của nó
    // (kể cả null — cho phép clear video). Chỉ fallback về product.embed_url
    // khi product CHƯA có site_config nào (sản phẩm mới tạo trực tiếp).
    const hasAnySiteConfig = product.site_configs?.length > 0;
    const embedUrl = hasAnySiteConfig
      ? (sc?.embed_url ?? null)
      : (product.embed_url ?? null);

    return {
      id: Number(product.id),
      title: productTitle,
      title_en: sc?.title_en ?? product.title_en,
      slug: sc?.slug ?? this.convertToSlug(productTitle),
      imagesUrl,
      rate: sc?.rate ?? product.rate,
      price_on: sc?.price_on ?? product.price_on ?? false,
      price: productPrice,
      title_meta: sc?.title_meta ?? null,
      description: sc?.description ?? null,
      general_description: sc?.general_description ?? null,
      instruction: sc?.instruction ?? null,
      embedUrl,

      isVisible: sc?.is_visible ?? false,
      isFeatured: sc?.is_featured ?? false,
      featuredThumbnail: sc?.featured_thumbnail ?? product.featured_thumbnail,
      recipeThumbnail: sc?.recipe_thumbnail ?? product.recipe_thumbnail,

      category_id: sc?.category_id ? Number(sc.category_id) : null,
      category_slug: sc?.category_slug ?? product.category_slug,
      category: sc?.category
        ? {
            id: Number(sc.category.id),
            name: sc.category.name,
            name_en: sc.category.name_en,
            slug: sc.category.slug,
            description: sc.category.description,
            parent_id: sc.category.parent_id
              ? Number(sc.category.parent_id)
              : null,
            level: sc.category.level,
            path: sc.category.path,
            image_url: sc.category.image_url,
          }
        : null,

      kiotviet_name: product.kiotviet_name,
      kiotviet_code: product.kiotviet_code,
      kiotviet_price: legacyPrice,
      // Tắt hình POS → ẩn luôn các field hình bên thứ ba để web client không fallback
      kiotviet_images: usePosImages ? product.kiotviet_images : null,
      kiotviet_description: product.kiotviet_description,
      posCode: product.pos_code,
      posName: product.pos_name,
      posImages: usePosImages ? this.getPosImages(product) : [],
      posPrice:
        product.pos_price === null || product.pos_price === undefined
          ? null
          : Number(product.pos_price),
      usePosImages,
      isFromPos: product.pos_code !== null && product.pos_code !== undefined,
      isFromKiotViet: product.is_from_kiotviet === true,
      hasSiteConfig: !!sc,
    };
  }

  async upsertProductSiteConfig(
    productId: number,
    siteCode: string = 'dieptra',
    data: {
      category_id?: number | null;
      slug?: string;
      title_meta?: string;
      description?: string;
      general_description?: string;
      instruction?: string;
      description_en?: string;
      instruction_en?: string;
      embed_url?: string | null;
      is_visible?: boolean;
      is_featured?: boolean;
      featured_thumbnail?: string;
      recipe_thumbnail?: string;
      price_on?: boolean;
      title?: string;
      title_en?: string;
      images_url?: string | string[];
      use_pos_images?: boolean;
      rate?: number;
    },
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: BigInt(productId) },
      select: {
        id: true,
        title: true,
        pos_name: true,
        kiotviet_name: true,
      },
    });

    if (!product)
      throw new NotFoundException(`Product with ID ${productId} not found`);

    let categorySlug: string | null = null;
    if (data.category_id) {
      const category = await this.prisma.category.findUnique({
        where: { id: BigInt(data.category_id) },
        select: { slug: true, site_code: true },
      });

      if (category && category.site_code !== siteCode) {
        throw new BadRequestException(
          `Category belongs to site "${category.site_code}", not "${siteCode}"`,
        );
      }
      categorySlug = category?.slug ?? null;
    }

    const existingSiteConfig = await this.prisma.product_site_config.findUnique(
      {
        where: {
          product_id_site_code: {
            product_id: BigInt(productId),
            site_code: siteCode,
          },
        },
        select: { id: true, slug: true },
      },
    );

    const requestedSlug =
      typeof data.slug === 'string' && data.slug.trim()
        ? this.convertToSlug(data.slug.trim())
        : '';
    const titleForSlug =
      data.title ||
      product.title ||
      product.pos_name ||
      product.kiotviet_name ||
      '';
    const slug =
      requestedSlug ||
      existingSiteConfig?.slug ||
      this.convertToSlug(titleForSlug);

    let imagesUrlString: string | null | undefined = undefined;
    if (data.images_url !== undefined) {
      if (data.images_url === null) {
        imagesUrlString = null;
      } else if (Array.isArray(data.images_url)) {
        if (data.images_url.length === 0) {
          imagesUrlString = null;
        } else {
          imagesUrlString = JSON.stringify(data.images_url);
        }
      } else if (data.images_url === '' || data.images_url === '[]') {
        imagesUrlString = null;
      } else {
        imagesUrlString = data.images_url;
      }
    }

    const upsertData: any = {
      category_id:
        data.category_id !== undefined
          ? data.category_id
            ? BigInt(data.category_id)
            : null
          : undefined,
      category_slug: categorySlug !== undefined ? categorySlug : undefined,
      slug,
      title_meta: data.title_meta,
      description: data.description,
      general_description: data.general_description,
      instruction: data.instruction,
      description_en: data.description_en,
      instruction_en: data.instruction_en,
      embed_url: data.embed_url,
      is_visible: data.is_visible,
      is_featured: data.is_featured,
      featured_thumbnail: data.featured_thumbnail,
      recipe_thumbnail: data.recipe_thumbnail,
      price_on: data.price_on,
      title: data.title,
      title_en: data.title_en,
      images_url: imagesUrlString,
      use_pos_images:
        typeof data.use_pos_images === 'boolean'
          ? data.use_pos_images
          : undefined,
      rate: data.rate,
    };

    // Các text/html field được phép lưu null (để clear nội dung)
    // và được phép lưu empty string.
    // Chỉ xóa key khi giá trị là undefined (không truyền vào).
    // Boolean fields (is_visible, is_featured, price_on) vẫn bị
    // loại nếu undefined — tránh ghi đè không mong muốn.
    const TEXT_FIELDS = new Set([
      'description',
      'general_description',
      'instruction',
      'description_en',
      'instruction_en',
      'title_meta',
      'title',
      'title_en',
      'featured_thumbnail',
      'recipe_thumbnail',
      'images_url',
      'embed_url',
    ]);

    Object.keys(upsertData).forEach((key) => {
      if (upsertData[key] === undefined) {
        delete upsertData[key];
        return;
      }
      // Với non-text field: xóa nếu null (vẫn giữ hành vi cũ)
      if (!TEXT_FIELDS.has(key) && upsertData[key] === null) {
        delete upsertData[key];
      }
      // TEXT_FIELDS: giữ lại null và '' để có thể clear nội dung
    });

    if (Object.keys(upsertData).length === 0) {
      throw new BadRequestException('No valid fields to update');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const savedSiteConfig = await tx.product_site_config.upsert({
        where: {
          product_id_site_code: {
            product_id: BigInt(productId),
            site_code: siteCode,
          },
        },
        update: { ...upsertData, updated_date: new Date() },
        create: {
          product_id: BigInt(productId),
          site_code: siteCode,
          ...upsertData,
          created_date: new Date(),
          updated_date: new Date(),
        },
        include: {
          category: { select: { id: true, name: true, slug: true } },
        },
      });

      if (
        existingSiteConfig?.slug &&
        savedSiteConfig.slug &&
        existingSiteConfig.slug !== savedSiteConfig.slug
      ) {
        await this.upsertProductSlugRedirect(
          tx,
          siteCode,
          existingSiteConfig.slug,
          savedSiteConfig.slug,
          productId,
        );
      }

      return savedSiteConfig;
    });

    this.revalidate.revalidateSite(siteCode);

    return {
      success: true,
      data: {
        id: Number(result.id),
        product_id: Number(result.product_id),
        site_code: result.site_code,
        category_id: result.category_id ? Number(result.category_id) : null,
        category: result.category
          ? {
              id: Number(result.category.id),
              name: result.category.name,
              slug: result.category.slug,
            }
          : null,
        slug: result.slug,
        is_visible: result.is_visible,
        is_featured: result.is_featured,
        price_on: result.price_on,
      },
      message: `Product site config updated for "${siteCode}"`,
    };
  }

  // ============================================================
  // SITE CONFIG: TOGGLE VISIBILITY PER SITE
  // ============================================================
  async toggleVisibilityForSite(
    productId: number,
    siteCode: string = 'dieptra',
  ) {
    const existing = await this.prisma.product_site_config.findUnique({
      where: {
        product_id_site_code: {
          product_id: BigInt(productId),
          site_code: siteCode,
        },
      },
    });

    if (!existing) {
      // Create with is_visible = true (first toggle)
      await this.prisma.product_site_config.create({
        data: {
          product_id: BigInt(productId),
          site_code: siteCode,
          is_visible: true,
          created_date: new Date(),
          updated_date: new Date(),
        },
      });

      this.revalidate.revalidateSite(siteCode);
      return {
        id: productId,
        site_code: siteCode,
        is_visible: true,
        message: 'Product is now visible on this site',
      };
    }

    const newVisibility = !existing.is_visible;

    await this.prisma.product_site_config.update({
      where: {
        product_id_site_code: {
          product_id: BigInt(productId),
          site_code: siteCode,
        },
      },
      data: { is_visible: newVisibility, updated_date: new Date() },
    });

    this.revalidate.revalidateSite(siteCode);
    return {
      id: productId,
      site_code: siteCode,
      is_visible: newVisibility,
      message: `Product visibility ${newVisibility ? 'enabled' : 'disabled'} for "${siteCode}"`,
    };
  }

  private buildProductDetailPath(
    siteCode: string,
    slug: string,
  ): string | null {
    if (!slug) return null;

    if (siteCode === 'dieptra') {
      return `/san-pham/diep-tra/${slug}`;
    }
    if (siteCode === 'lermao') {
      return `/nguyen-lieu-pha-che/lermao/${slug}`;
    }
    return null;
  }

  private async upsertProductSlugRedirect(
    tx: any,
    siteCode: string,
    oldSlug: string,
    newSlug: string,
    productId: number,
  ): Promise<void> {
    const sourcePath = this.buildProductDetailPath(siteCode, oldSlug);
    const targetPath = this.buildProductDetailPath(siteCode, newSlug);
    if (!sourcePath || !targetPath || sourcePath === targetPath) return;

    // A -> B then B -> A would create a redirect loop.
    const reverseRedirect = await tx.url_redirect.findUnique({
      where: {
        site_code_source_path: {
          site_code: siteCode,
          source_path: targetPath,
        },
      },
    });
    if (reverseRedirect?.target_path === sourcePath) {
      await tx.url_redirect.delete({
        where: { id: reverseRedirect.id },
      });
    }

    await tx.url_redirect.upsert({
      where: {
        site_code_source_path: {
          site_code: siteCode,
          source_path: sourcePath,
        },
      },
      update: {
        target_path: targetPath,
        status_code: 301,
        match_type: 'exact',
        is_active: true,
        updated_date: new Date(),
      },
      create: {
        source_path: sourcePath,
        target_path: targetPath,
        status_code: 301,
        match_type: 'exact',
        is_active: true,
        site_code: siteCode,
        note: `Tự động chuyển URL khi đổi slug sản phẩm #${productId}`,
      },
    });
  }

  // ============================================================
  // SITE CONFIG: FIND BY SLUG FOR SITE
  // ============================================================
  async findBySlugForSite(slug: string, siteCode: string = 'dieptra') {
    const categorySelect = {
      id: true,
      name: true,
      name_en: true,
      slug: true,
      description: true,
      parent_id: true,
    };

    // ─────────────────────────────────────────────────────────
    // Strategy 1: Tìm chính xác theo (slug, site_code) trong
    //             product_site_config — KHÔNG lọc is_visible
    //             để đảm bảo luôn trả đúng record của đúng site.
    //             is_visible = false sẽ được frontend xử lý
    //             (redirect về list page nếu cần).
    // ─────────────────────────────────────────────────────────
    const siteConfig = await this.prisma.product_site_config.findFirst({
      where: {
        slug,
        site_code: siteCode,
      },
      include: {
        product: true,
        category: { select: categorySelect },
      },
    });

    if (siteConfig) {
      const merged = { ...siteConfig.product, site_configs: [siteConfig] };
      return this.buildProductDetailResponse(merged, siteCode);
    }

    // ─────────────────────────────────────────────────────────
    // Strategy 2: Tìm theo product.slug (field trực tiếp trên
    //             product table), sau đó lấy site_config đúng
    //             site_code — cũng KHÔNG lọc is_visible.
    // ─────────────────────────────────────────────────────────
    const productBySlug = await this.prisma.product.findFirst({
      where: { slug },
      include: {
        site_configs: {
          where: { site_code: siteCode },
          include: { category: { select: categorySelect } },
        },
      },
    });

    if (productBySlug) {
      return this.buildProductDetailResponse(productBySlug, siteCode);
    }

    // ─────────────────────────────────────────────────────────
    // Strategy 3: Fallback — tìm bằng convertToSlug(title)
    //             qua tất cả product có site_config của site đó
    //             (kể cả is_visible = false).
    // ─────────────────────────────────────────────────────────
    const allProductsForSite = await this.prisma.product.findMany({
      where: {
        site_configs: {
          some: { site_code: siteCode },
        },
      },
      include: {
        site_configs: {
          where: { site_code: siteCode },
          include: { category: { select: categorySelect } },
        },
      },
    });

    // Ưu tiên match theo sc.slug trước (để xử lý trường hợp
    // slug trong site_config khác với slug được convert từ title)
    let match = allProductsForSite.find((p) => {
      const sc = p.site_configs?.[0];
      return sc?.slug === slug;
    });

    // Nếu không tìm được theo sc.slug thì fallback theo title
    if (!match) {
      match = allProductsForSite.find((p) => {
        const title =
          p.site_configs?.[0]?.title ||
          p.title ||
          p.pos_name ||
          p.kiotviet_name;
        return title && this.convertToSlug(title) === slug;
      });
    }

    if (!match) {
      throw new NotFoundException(
        `Product with slug "${slug}" not found on site "${siteCode}"`,
      );
    }

    return this.buildProductDetailResponse(match, siteCode);
  }

  // ============================================================
  // SITE CONFIG: BUILD DETAIL RESPONSE (with category hierarchy)
  // ============================================================
  private async buildProductDetailResponse(product: any, siteCode: string) {
    const sc = product.site_configs?.[0];
    const merged = this.mergeProductWithSiteConfig(product, siteCode);

    let categoryHierarchy: any[] = [];
    if (sc?.category_id) {
      categoryHierarchy = await this.buildCategoryHierarchy(
        Number(sc.category_id),
      );
    }

    return {
      ...merged,
      categoryId: sc?.category_id ? Number(sc.category_id) : null,
      categoryHierarchy,
      kiotViet: {
        id: product.kiotviet_id ? Number(product.kiotviet_id) : null,
        code: product.kiotviet_code,
        name: product.kiotviet_name,
        price: product.kiotviet_price ? Number(product.kiotviet_price) : null,
        type: product.kiotviet_type,
        images: merged.usePosImages ? product.kiotviet_images : null,
        kiotviet_description: product.kiotviet_description,
      },
      pos: {
        id: product.pos_product_id,
        code: product.pos_code,
        name: product.pos_name,
        price:
          product.pos_price === null || product.pos_price === undefined
            ? null
            : Number(product.pos_price),
        images: merged.usePosImages ? this.getPosImages(product) : [],
        isActive: product.pos_is_active,
        syncedAt: product.pos_synced_at,
      },
    };
  }

  private async buildCategoryHierarchy(categoryId: number): Promise<any[]> {
    const hierarchy: any[] = [];
    let currentId: number | null = categoryId;

    while (currentId) {
      const cat = await this.prisma.category.findUnique({
        where: { id: BigInt(currentId) },
        select: {
          id: true,
          name: true,
          name_en: true,
          slug: true,
          parent_id: true,
          site_code: true,
        },
      });

      // Danh mục gốc của site đã nằm trong tiền tố URL -> không đưa vào breadcrumb.
      if (!cat || isSiteRootCategory(cat, cat.site_code)) break;
      hierarchy.unshift({
        id: Number(cat.id),
        name: cat.name,
        name_en: cat.name_en,
        slug: cat.slug,
      });
      currentId = cat.parent_id ? Number(cat.parent_id) : null;
    }

    return hierarchy;
  }

  // ============================================================
  // SITE CONFIG: GET BY CATEGORY FOR SITE
  // ============================================================
  async getProductsByCategoryForSite(
    categoryId: number,
    siteCode: string = 'dieptra',
  ) {
    // Get category + all descendants
    const allCategoryIds = await this.getDescendantCategoryIds(
      categoryId,
      siteCode,
    );
    allCategoryIds.push(categoryId);

    const configs = await this.prisma.product_site_config.findMany({
      where: {
        site_code: siteCode,
        is_visible: true,
        category_id: { in: allCategoryIds.map((id) => BigInt(id)) },
      },
      include: {
        product: true,
        category: {
          select: {
            id: true,
            name: true,
            name_en: true,
            slug: true,
            description: true,
          },
        },
      },
      orderBy: { product_id: 'desc' },
    });

    return configs.map((sc) => {
      const p = sc.product;
      const merged = { ...p, site_configs: [sc] };
      return this.mergeProductWithSiteConfig(merged, siteCode);
    });
  }

  private async getDescendantCategoryIds(
    categoryId: number,
    siteCode: string,
  ): Promise<number[]> {
    const children = await this.prisma.category.findMany({
      where: { parent_id: BigInt(categoryId), site_code: siteCode },
      select: { id: true },
    });

    const ids: number[] = [];
    for (const child of children) {
      ids.push(Number(child.id));
      const subIds = await this.getDescendantCategoryIds(
        Number(child.id),
        siteCode,
      );
      ids.push(...subIds);
    }

    return ids;
  }

  // ============================================================
  // SITE CONFIG: FEATURED BY CATEGORIES
  // ============================================================
  async getFeaturedProductsByCategoriesForSite(siteCode: string = 'dieptra') {
    const configs = await this.prisma.product_site_config.findMany({
      where: {
        site_code: siteCode,
        is_visible: true,
        is_featured: true,
      },
      include: {
        product: true,
        category: {
          select: {
            id: true,
            name: true,
            name_en: true,
            slug: true,
            image_url: true,
          },
        },
      },
      orderBy: { product_id: 'desc' },
    });

    const groupedByCategory = new Map<string, any>();

    for (const sc of configs) {
      if (!sc.category_id || !sc.category) continue;

      const categoryKey = sc.category_id.toString();

      if (!groupedByCategory.has(categoryKey)) {
        groupedByCategory.set(categoryKey, {
          categoryId: Number(sc.category_id),
          categoryName: sc.category.name,
          categorySlug: sc.category.slug,
          categoryImage: sc.category.image_url,
          products: [],
        });
      }

      const p = sc.product;
      const merged = { ...p, site_configs: [sc] };
      groupedByCategory
        .get(categoryKey)
        .products.push(this.mergeProductWithSiteConfig(merged, siteCode));
    }

    return Array.from(groupedByCategory.values()).filter(
      (g) => g.products.length > 0,
    );
  }

  async getAllProductsForClientBySite(siteCode: string = 'dieptra') {
    const configs = await this.prisma.product_site_config.findMany({
      where: {
        site_code: siteCode,
        is_visible: true,
      },
      include: {
        product: {
          select: {
            id: true,
            title: true,
            title_en: true,
            pos_code: true,
            pos_name: true,
            pos_price: true,
            pos_images: true,
            kiotviet_name: true,
            kiotviet_price: true,
            kiotviet_images: true,
            images_url: true,
            rate: true,
            price_on: true,
          },
        },
        category: {
          select: { id: true, name: true, name_en: true, slug: true },
        },
      },
      orderBy: { product_id: 'desc' },
    });

    const data = configs.map((sc) => {
      const p = sc.product;
      const productTitle =
        p.title || p.pos_name || p.kiotviet_name || p.title_en || 'Untitled';
      const price = this.getEffectivePrice(p);
      const { imagesUrl, usePosImages } = this.resolveSiteImages(p, sc);

      return {
        id: Number(p.id),
        title: productTitle,
        title_en: sc.title_en || p.title_en,
        slug: sc.slug || this.convertToSlug(productTitle),
        price,
        kiotviet_price:
          p.kiotviet_price === null || p.kiotviet_price === undefined
            ? null
            : Number(p.kiotviet_price),
        kiotviet_images: usePosImages ? p.kiotviet_images : null,
        posCode: p.pos_code,
        posName: p.pos_name,
        posImages: usePosImages ? this.getPosImages(p) : [],
        posPrice:
          p.pos_price === null || p.pos_price === undefined
            ? null
            : Number(p.pos_price),
        isFromPos: p.pos_code !== null && p.pos_code !== undefined,
        imagesUrl,
        rate: sc.rate ?? p.rate,
        price_on: sc.price_on ?? p.price_on ?? false,
        is_featured: sc.is_featured,
        category_id: sc.category_id ? Number(sc.category_id) : null,
        category: sc.category
          ? {
              id: Number(sc.category.id),
              name: sc.category.name,
              slug: sc.category.slug,
            }
          : null,
      };
    });

    return { success: true, data, total: data.length };
  }

  // ============================================================
  // SITE CONFIG: FIND ID BY SLUG
  // ============================================================
  async findIdBySlugForSite(
    slug: string,
    categorySlug: string,
    siteCode: string = 'dieptra',
  ) {
    const where: any = {
      site_code: siteCode,
    };
    if (categorySlug) {
      where.category_slug = categorySlug;
    }

    const configs = await this.prisma.product_site_config.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            title: true,
            pos_name: true,
            kiotviet_name: true,
          },
        },
        category: { select: { slug: true, name: true } },
      },
    });

    // Ưu tiên tìm theo sc.slug đã lưu trước
    let match = configs.find((sc) => sc.slug === slug);

    // Fallback: match bằng convertToSlug(title)
    if (!match) {
      match = configs.find((sc) => {
        const title =
          sc.title ||
          sc.product.title ||
          sc.product.pos_name ||
          sc.product.kiotviet_name;
        return title && this.convertToSlug(title) === slug;
      });
    }

    if (!match) {
      throw new NotFoundException(`Product not found for slug "${slug}"`);
    }

    return {
      id: Number(match.product.id),
      title:
        match.title ||
        match.product.title ||
        match.product.pos_name ||
        match.product.kiotviet_name,
      slug,
      category: match.category
        ? { slug: match.category.slug, name: match.category.name }
        : null,
    };
  }

  // ============================================================
  // SITE CONFIG: FIND ONE WITH SITE CONFIG
  // ============================================================
  async findOneWithSiteConfig(id: number, siteCode: string = 'dieptra') {
    const product = await this.prisma.product.findUnique({
      where: { id: BigInt(id) },
      include: {
        category: true,
        site_configs: {
          where: { site_code: siteCode },
          include: {
            category: {
              select: {
                id: true,
                name: true,
                name_en: true,
                slug: true,
                description: true,
                parent_id: true,
              },
            },
          },
        },
      },
    });

    if (!product)
      throw new NotFoundException(`Product with ID ${id} not found`);

    const detail = await this.buildProductDetailResponse(product, siteCode);
    const { cmsImages, thirdPartyImages } = this.resolveSiteImages(
      product,
      product.site_configs?.[0],
    );

    // Chỉ CMS cần: hình tự upload (sửa/xoá được) tách riêng hình POS (chỉ xem)
    return { ...detail, cmsImagesUrl: cmsImages, thirdPartyImages };
  }
}
