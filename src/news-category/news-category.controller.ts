import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { NewsCategoryService } from './news-category.service';
import { CreateNewsCategoryDto } from './dto/create-news-category.dto';
import { UpdateNewsCategoryDto } from './dto/update-news-category.dto';
import { CurrentSiteCode } from '../common/decorators/site-code.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@ApiTags('news-category')
@Controller('news-category')
export class NewsCategoryController {
  constructor(private readonly newsCategoryService: NewsCategoryService) {}

  // ===== Public (client lermao). Đặt trước ':id' để không bị param nuốt. =====

  @Get('client/list')
  @ApiOperation({ summary: 'Danh mục đang bật cho client (mảng trần)' })
  getClientList(
    @Query('type') type: string,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.getClientList(siteCode, type);
  }

  @Get('client/root')
  @ApiOperation({ summary: 'Danh mục gốc (nội dung trang tổng) cho client' })
  getClientRoot(
    @Query('type') type: string,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.getClientRoot(siteCode, type);
  }

  @Get('client/root-names')
  @ApiOperation({ summary: 'Tên các trang tổng theo loại bài viết (menu)' })
  getClientRootNames(@CurrentSiteCode() siteCode: string) {
    return this.newsCategoryService.getClientRootNames(siteCode);
  }

  @Get('client/find-by-slug/:slug')
  @ApiOperation({ summary: 'Chi tiết danh mục theo slug cho client' })
  findBySlugForClient(
    @Param('slug') slug: string,
    @Query('type') type: string,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.findBySlugForClient(slug, siteCode, type);
  }

  @Get('client/sections')
  @ApiOperation({
    summary:
      'Trang tổng: mỗi danh mục kèm vài bài mới nhất + nhóm bài chưa có danh mục',
  })
  getClientSections(
    @Query('type') type: string,
    @Query('limit', new DefaultValuePipe(3), ParseIntPipe) limit: number,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.getClientSections(siteCode, type, limit);
  }

  // ===== CMS =====

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Danh sách danh mục (CMS, kèm số bài viết)' })
  findAll(@Query('type') type: string, @CurrentSiteCode() siteCode: string) {
    return this.newsCategoryService.findAll(siteCode, type);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Chi tiết danh mục (CMS)' })
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.findOne(id, siteCode);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @UsePipes(new ValidationPipe({ transform: true }))
  @ApiOperation({ summary: 'Tạo danh mục' })
  create(
    @Body() dto: CreateNewsCategoryDto,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.create(dto, siteCode);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  @UsePipes(new ValidationPipe({ transform: true }))
  @ApiOperation({ summary: 'Cập nhật danh mục' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateNewsCategoryDto,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.update(id, dto, siteCode);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Xoá danh mục (bài viết đang gắn về NULL)' })
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentSiteCode() siteCode: string,
  ) {
    return this.newsCategoryService.remove(id, siteCode);
  }
}
