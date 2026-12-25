import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, TransformFnParams, Type } from 'class-transformer';
import { NEWS_CATEGORY_TYPES } from '../news-category.constants';

const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateNewsCategoryDto {
  @ApiProperty({ description: 'Tên danh mục', example: 'Trà sữa' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tên danh mục' })
  @MaxLength(255)
  name: string;

  @ApiProperty({
    description: 'Slug trên URL. Để trống = tự tạo từ tên',
    required: false,
    example: 'tra-sua',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  slug?: string;

  @ApiProperty({
    description: 'Loại bài viết của danh mục',
    enum: NEWS_CATEGORY_TYPES,
    example: 'CONG_THUC_PHA_CHE',
  })
  @IsIn([...NEWS_CATEGORY_TYPES], {
    message: `news_type chỉ nhận: ${NEWS_CATEGORY_TYPES.join(', ')}`,
  })
  news_type: string;

  @ApiProperty({ description: 'Mô tả', required: false })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: 'SEO title', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  meta_title?: string;

  @ApiProperty({ description: 'SEO description', required: false })
  @IsOptional()
  @IsString()
  meta_description?: string;

  @ApiProperty({
    description: 'HTML hiển thị phía trên danh sách bài viết',
    required: false,
  })
  @IsOptional()
  @IsString()
  top_text?: string;

  @ApiProperty({
    description: 'HTML hiển thị phía dưới danh sách bài viết',
    required: false,
  })
  @IsOptional()
  @IsString()
  bottom_content?: string;

  @ApiProperty({
    description: 'Thứ tự (nhỏ đứng trước)',
    required: false,
    example: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  priority?: number;

  @ApiProperty({
    description: 'Bật/tắt hiển thị',
    required: false,
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }: TransformFnParams): unknown => {
    if (value === 'true' || value === true || value === 1) return true;
    if (value === 'false' || value === false || value === 0) return false;
    return value;
  })
  is_active?: boolean;
}
