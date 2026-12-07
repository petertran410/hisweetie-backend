import { Module } from '@nestjs/common';
import { NewsCategoryService } from './news-category.service';
import { NewsCategoryController } from './news-category.controller';
import { RevalidateService } from '../common/revalidate.service';
import { PrismaModule } from 'src/prisma/prisma.module';
import { AuthModule } from 'src/auth/auth.module';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [NewsCategoryController],
  providers: [NewsCategoryService, RevalidateService],
  exports: [NewsCategoryService],
})
export class NewsCategoryModule {}
