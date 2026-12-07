import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateNewsCategoryDto } from './create-news-category.dto';

// Không cho đổi news_type sau khi tạo: tránh bài viết đang gắn bị lệch loại.
export class UpdateNewsCategoryDto extends PartialType(
  OmitType(CreateNewsCategoryDto, ['news_type'] as const),
) {}
