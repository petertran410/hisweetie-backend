import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { UserModule } from './user/user.module';
import { AdminModule } from './admin/admin.module';
import { CategoryModule } from './category/category.module';
import { ProductModule } from './product/product.module';
import { NewsModule } from './news/news.module';
import { NewsCategoryModule } from './news-category/news-category.module';
import { JobpostModule } from './jobpost/jobpost.module';
import { FileModule } from './file/file.module';
import { PagesModule } from './pages/pages.module';
import { PrismaModule } from './prisma/prisma.module';
import { PaymentModule } from './payment/payment.module';
import { ClientUserModule } from './client_user/client_user.module';
import { ClientAuthModule } from './auth/client-auth/client-auth.module';
import { KiotVietModule } from './kiotviet/kiotviet.module';
import { CartModule } from './cart/cart.module';
import { ReviewModule } from './review/review.module';
import { ContactModule } from './contact/contact.module';
import { RedirectModule } from './redirect/redirect.module';
import { SiteConfigModule } from './site-config/site-config.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    PrismaModule,
    AuthModule,
    UserModule,
    AdminModule,
    CategoryModule,
    ProductModule,
    NewsModule,
    NewsCategoryModule,
    JobpostModule,
    FileModule,
    PagesModule,
    PaymentModule,
    ClientUserModule,
    ClientAuthModule,
    KiotVietModule,
    CartModule,
    ReviewModule,
    ContactModule,
    RedirectModule,
    SiteConfigModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
