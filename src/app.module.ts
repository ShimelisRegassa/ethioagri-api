import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AdminController } from './admin/admin.controller';
import { AdminService } from './admin/admin.service';
import { AiController } from './ai/ai.controller';
import { AiService } from './ai/ai.service';
import { CooperativesController } from './cooperatives/cooperatives.controller';
import { CooperativesService } from './cooperatives/cooperatives.service';
import { AuditService } from './audit/audit.service';
import { CmsController } from './cms/cms.controller';
import { CmsService } from './cms/cms.service';
import { AuthController } from './auth/auth.controller';
import { JwtAuthGuard, RolesGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { DbService } from './database/db.service';
import { DeliveryController } from './delivery/delivery.controller';
import { DeliveryService } from './delivery/delivery.service';
import { EcosystemController } from './ecosystem/ecosystem.controller';
import { EcosystemService } from './ecosystem/ecosystem.service';
import { FarmersController } from './farmers/farmers.controller';
import { FarmersService } from './farmers/farmers.service';
import { HealthController } from './health.controller';
import { MarketplaceController } from './marketplace/marketplace.controller';
import { MarketplaceService } from './marketplace/marketplace.service';
import { BankAccountsController, OrdersController, PaymentsController, ReviewsController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { RecruitmentController } from './recruitment/recruitment.controller';
import { RecruitmentService } from './recruitment/recruitment.service';
import { ServicesController } from './services/services.controller';
import { ServicesService } from './services/services.service';
import { UploadsController } from './uploads/uploads.controller';
import { UploadsService } from './uploads/uploads.service';

@Module({
  controllers: [
    HealthController,
    AuthController,
    FarmersController,
    MarketplaceController,
    OrdersController,
    PaymentsController,
    BankAccountsController,
    ReviewsController,
    ServicesController,
    EcosystemController,
    DeliveryController,
    RecruitmentController,
    AdminController,
    AiController,
    UploadsController,
    CooperativesController,
    CmsController,
  ],
  providers: [
    DbService,
    AuditService,
    CmsService,
    AuthService,
    FarmersService,
    MarketplaceService,
    OrdersService,
    ServicesService,
    EcosystemService,
    DeliveryService,
    RecruitmentService,
    AdminService,
    AiService,
    UploadsService,
    CooperativesService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
