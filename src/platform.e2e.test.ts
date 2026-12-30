import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AdminService } from './admin/admin.service';
import { AdminController } from './admin/admin.controller';
import { AiController } from './ai/ai.controller';
import { AiService } from './ai/ai.service';
import { AuditService } from './audit/audit.service';
import { CmsController } from './cms/cms.controller';
import { CmsService } from './cms/cms.service';
import { AuthController } from './auth/auth.controller';
import { CooperativesController } from './cooperatives/cooperatives.controller';
import { CooperativesService } from './cooperatives/cooperatives.service';
import { JwtAuthGuard, RolesGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { DbService } from './database/db.service';
import { seedSyntheticData } from './database/seed';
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
import { APP_GUARD } from '@nestjs/core';
import { Module } from '@nestjs/common';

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
    { provide: DbService, useFactory: () => new DbService(process.env.USE_PG_FOR_TEST === 'true' ? undefined : 'memory://') },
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
class TestAppModule {}

describe('Ethiopian Agriculture Platform API — Core Integration & Authorization Tests', () => {
  let app: INestApplication;
  let baseUrl: string;

  async function req(path: string, options: RequestInit = {}, token?: string) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}/api/v1${path}`, { ...options, headers });
    const body = await res.json();
    return { status: res.status, body, headers: res.headers };
  }

  beforeAll(async () => {
    app = await NestFactory.create(TestAppModule, { logger: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    app.use(cookieParser());
    const db = app.get(DbService);
    await db.init();
    await seedSyntheticData(db);
    await app.listen(0);
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('rejects self-registration as ADMIN and enforces password & duplicate rules (US-01, US-03)', async () => {
    const adminAttempt = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Rogue Admin',
        email: 'rogue@example.et',
        password: 'Password123',
        role: 'ADMIN',
      }),
    });
    expect(adminAttempt.status).toBe(403);
    expect(adminAttempt.body.error.code).toBe('FORBIDDEN_ROLE');

    const consultantAttempt = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Self Consultant',
        email: 'self.consult@example.et',
        password: 'Password123',
        role: 'CONSULTANT',
      }),
    });
    expect(consultantAttempt.status).toBe(403);
    expect(consultantAttempt.body.error.code).toBe('FORBIDDEN_ROLE');

    const weakPw = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Weak User',
        email: 'weak@example.et',
        password: 'short',
        role: 'FARMER',
      }),
    });
    expect(weakPw.status).toBe(400);
    expect(weakPw.body.error.code).toBe('VALIDATION_ERROR');

    const okReg = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Chaltu Tadesse',
        phoneNumber: '+251922112233',
        password: 'Password123',
        role: 'FARMER',
        preferredLanguage: 'om',
      }),
    });
    expect(okReg.status).toBe(201);
    expect(okReg.body.data.user.roles).toEqual(['FARMER']);
    expect(okReg.body.data.user.password_hash).toBeUndefined();

    const dup = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Chaltu Duplicate',
        phoneNumber: '+251922112233',
        password: 'Password123',
        role: 'FARMER',
      }),
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_ACCOUNT');
  });

  it('enforces farm ownership, listing lifecycle, offer->order flow, and prevents overselling (US-05..US-10)', async () => {
    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    expect(farmerLogin.status).toBe(201);
    const farmerToken = farmerLogin.body.data.accessToken;

    const buyerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }),
    });
    expect(buyerLogin.status).toBe(201);
    const buyerToken = buyerLogin.body.data.accessToken;

    // Farmer creates a farm
    const farmRes = await req(
      '/farms',
      {
        method: 'POST',
        body: JSON.stringify({
          farmName: 'Bishoftu Plot',
          location: 'Oromia / East Shewa',
          landSizeHectares: 2.25,
          soilType: 'VERTISOL',
          irrigationAvailable: true,
        }),
      },
      farmerToken,
    );
    expect(farmRes.status).toBe(201);
    const farmId = farmRes.body.data.id;

    // Buyer cannot access farmer's private farm
    const forbiddenFarm = await req(`/farms/${farmId}`, { method: 'GET' }, buyerToken);
    expect(forbiddenFarm.status).toBe(403);

    // Farmer publishes listing with 10 quintals
    const cats = await req('/categories');
    const cereals = cats.body.data.find((c: { code: string }) => c.code === 'CEREALS');

    const listingRes = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: cereals.id,
          cropCode: 'WHEAT',
          productName: 'Test Kakaba Wheat',
          description: 'Clean wheat harvest',
          quantity: 10,
          unit: 'quintal',
          pricePerUnit: 6200,
          location: 'Oromia / East Shewa',
          status: 'ACTIVE',
        }),
      },
      farmerToken,
    );
    expect(listingRes.status).toBe(201);
    const listingId = listingRes.body.data.id;

    // Public listing hides private seller phone/email
    const pubDetail = await req(`/listings/${listingId}`);
    expect(pubDetail.status).toBe(200);
    expect(pubDetail.body.data.phone_number).toBeUndefined();
    expect(pubDetail.body.data.email).toBeUndefined();

    // Buyer cannot archive farmer's listing
    const buyerArchiveAttempt = await req(`/listings/${listingId}`, { method: 'DELETE' }, buyerToken);
    expect(buyerArchiveAttempt.status).toBe(403);

    // Buyer submits offer for 6 quintals @ 6000 ETB
    const offerRes = await req(
      `/listings/${listingId}/offers`,
      {
        method: 'POST',
        body: JSON.stringify({
          offeredPrice: 6000,
          quantity: 6,
          message: 'Pickup tomorrow',
        }),
      },
      buyerToken,
    );
    expect(offerRes.status).toBe(201);
    const offerId = offerRes.body.data.id;

    // Farmer accepts offer
    const acceptOffer = await req(
      `/offers/${offerId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ action: 'ACCEPT', note: 'Deal confirmed' }),
      },
      farmerToken,
    );
    expect(acceptOffer.status).toBe(200);
    expect(acceptOffer.body.data.status).toBe('ACCEPTED');

    // Buyer converts accepted offer into order -> server computes total_amount = 36000.00
    const orderRes = await req(
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify({ offerId, deliveryLocation: 'Adama Warehouse' }),
      },
      buyerToken,
    );
    expect(orderRes.status).toBe(201);
    expect(Number(orderRes.body.data.total_amount)).toBe(36000);
    const orderId = orderRes.body.data.id;

    // Available stock should now be 4 quintals; ordering 5 quintals must fail (prevent overselling)
    const oversell = await req(
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify({ listingId, quantity: 5, deliveryLocation: 'Adama' }),
      },
      buyerToken,
    );
    expect(oversell.status).toBe(400);
    expect(oversell.body.error.code).toBe('INSUFFICIENT_STOCK');

    // Buyer cannot mark own order PROCESSING without farmer transition
    const invalidOrderStep = await req(
      `/orders/${orderId}/status`,
      { method: 'PATCH', body: JSON.stringify({ status: 'PROCESSING' }) },
      buyerToken,
    );
    expect(invalidOrderStep.status).toBe(403);
  });

  it('restricts admin endpoints and audits moderation actions (US-12)', async () => {
    const buyerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }),
    });
    const buyerToken = buyerLogin.body.data.accessToken;

    const nonAdmin = await req('/admin/overview', { method: 'GET' }, buyerToken);
    expect(nonAdmin.status).toBe(403);

    const adminLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }),
    });
    expect(adminLogin.status).toBe(201);
    const adminToken = adminLogin.body.data.accessToken;

    const overview = await req('/admin/overview', { method: 'GET' }, adminToken);
    expect(overview.status).toBe(200);
    expect(overview.body.data.totalUsers).toBeGreaterThanOrEqual(5);

    const logs = await req('/admin/audit-logs', { method: 'GET' }, adminToken);
    expect(logs.status).toBe(200);
    expect(Array.isArray(logs.body.data)).toBe(true);
  });

  it('supports recruitment, linking existing farmer account on appointment, multi-role switching, and role-safe termination (AUTH-RBAC-001)', async () => {
    const adminLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }),
    });
    const adminToken = adminLogin.body.data.accessToken;

    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    const farmerToken = farmerLogin.body.data.accessToken;

    // Farmer cannot switch to unassigned role
    const badSwitch = await req(
      '/profiles/me/role-switch',
      { method: 'POST', body: JSON.stringify({ role: 'SUPER_ADMIN' }) },
      farmerToken,
    );
    expect(badSwitch.status).toBe(403);

    // Farmer cannot create vacancies
    const badVac = await req(
      '/admin/vacancies',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Unauthorized Vacancy',
          targetRole: 'CONSULTANT',
          description: 'Should fail authorization check',
          deadline: '2027-01-30',
        }),
      },
      farmerToken,
    );
    expect(badVac.status).toBe(403);

    // Public careers lists seeded published vacancies
    const pubVacs = await req('/careers/vacancies');
    expect(pubVacs.status).toBe(200);
    expect(pubVacs.body.data.length).toBeGreaterThanOrEqual(1);
    const vacancyId = pubVacs.body.data[0].id;

    // Farmer applies to published consultant vacancy
    const applyRes = await req(
      `/careers/vacancies/${vacancyId}/applications`,
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Abebe Kebede',
          phoneNumber: '+251911000001',
          email: 'abebe.farmer@example.et',
          education: 'BSc Plant Science',
          experienceYears: 5,
          cvSummary: 'Experienced highland teff and wheat agronomist.',
        }),
      },
      farmerToken,
    );
    expect(applyRes.status).toBe(201);
    const applicationId = applyRes.body.data.id;

    // Appointing before offer acceptance is blocked
    const prematureAppt = await req(
      '/admin/staff/appointments',
      {
        method: 'POST',
        body: JSON.stringify({
          applicationId,
          fullName: 'Abebe Kebede',
          phoneNumber: '+251911000001',
          email: 'abebe.farmer@example.et',
          roleName: 'CONSULTANT',
          positionTitle: 'Regional Consultant',
        }),
      },
      adminToken,
    );
    expect(prematureAppt.status).toBe(400);

    // Sequential recruitment enforcement: shortlist -> interview -> offer -> accept -> appoint
    const shortlistRes = await req(
      `/admin/applications/${applicationId}/status`,
      { method: 'PATCH', body: JSON.stringify({ status: 'SHORTLISTED', reason: 'Qualified' }) },
      adminToken,
    );
    expect(shortlistRes.status).toBe(200);
    // Cannot shortlist twice
    const doubleShortlist = await req(
      `/admin/applications/${applicationId}/status`,
      { method: 'PATCH', body: JSON.stringify({ status: 'SHORTLISTED', reason: 'Duplicate' }) },
      adminToken,
    );
    expect(doubleShortlist.status).toBe(400);

    const interviewRes = await req(
      `/admin/applications/${applicationId}/interviews`,
      { method: 'POST', body: JSON.stringify({ interviewMode: 'IN_PERSON', score: 88, outcome: 'PASSED' }) },
      adminToken,
    );
    expect(interviewRes.status).toBe(201);

    // Issue formal offer and have applicant accept before appointment
    const offerRes = await req(
      `/admin/applications/${applicationId}/offers`,
      { method: 'POST', body: JSON.stringify({ positionTitle: 'Regional Consultant', salaryEtb: 18000 }) },
      adminToken,
    );
    expect(offerRes.status).toBe(201);
    const acceptOfferRes = await req(
      `/applications/me/${applicationId}/offer-response`,
      { method: 'POST', body: JSON.stringify({ decision: 'ACCEPT' }) },
      farmerToken,
    );
    expect(acceptOfferRes.status).toBe(201);

    // Admin appoints Abebe as CONSULTANT -> links existing account, preserves FARMER role!
    const apptRes = await req(
      '/admin/staff/appointments',
      {
        method: 'POST',
        body: JSON.stringify({
          applicationId,
          fullName: 'Abebe Kebede',
          phoneNumber: '+251911000001',
          email: 'abebe.farmer@example.et',
          roleName: 'CONSULTANT',
          positionTitle: 'Regional Consultant',
        }),
      },
      adminToken,
    );
    expect(apptRes.status).toBe(201);
    expect(apptRes.body.data.linkedExistingAccount).toBe(true);
    const staffProfileId = apptRes.body.data.staffProfileId;

    // Abebe now holds both FARMER and CONSULTANT roles and can switch
    const meAfter = await req('/auth/me', { method: 'GET' }, farmerToken);
    expect(meAfter.body.data.roles).toContain('FARMER');
    expect(meAfter.body.data.roles).toContain('CONSULTANT');

    const switchOk = await req(
      '/profiles/me/role-switch',
      { method: 'POST', body: JSON.stringify({ role: 'CONSULTANT' }) },
      farmerToken,
    );
    expect(switchOk.status).toBe(201);
    expect(switchOk.body.data.activeRole).toBe('CONSULTANT');

    // Admin terminates Abebe's staff appointment -> CONSULTANT revoked, FARMER preserved!
    const termRes = await req(
      `/admin/staff/${staffProfileId}/terminate`,
      { method: 'POST', body: JSON.stringify({ reason: 'Contract ended' }) },
      adminToken,
    );
    expect(termRes.status).toBe(201);

    // Active session token is immediately invalidated upon staff termination (AUTH-RBAC-001 Section 14.3)
    const meRevoked = await req('/auth/me', { method: 'GET' }, farmerToken);
    expect(meRevoked.status).toBe(401);

    // Re-authenticating preserves the FARMER public role without CONSULTANT
    const reLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    expect(reLogin.status).toBe(201);
    expect(reLogin.body.data.user.roles).toContain('FARMER');
    expect(reLogin.body.data.user.roles).not.toContain('CONSULTANT');
  });

  it('supports username login, 4-level verification review, logout-all, and Phase 2 ecosystem services (EAP-MASTER-001)', async () => {
    // Register with username
    const reg = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Biftu Bekele',
        username: 'biftu_farm',
        phoneNumber: '+251933445566',
        password: 'Password123',
        role: 'FARMER',
        preferredLanguage: 'om',
      }),
    });
    expect(reg.status).toBe(201);
    expect(reg.body.data.user.username).toBe('biftu_farm');
    expect(reg.body.data.user.verificationLevel).toBe(1);

    // Login using username
    const uLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'biftu_farm', password: 'Password123' }),
    });
    expect(uLogin.status).toBe(201);
    const token = uLogin.body.data.accessToken;

    // Verify phone (Level 1 -> Level 2) before applying for Level 3
    if (reg.body.data.devPhoneOtp) {
      const vp = await req(
        '/auth/verify-phone',
        { method: 'POST', body: JSON.stringify({ code: reg.body.data.devPhoneOtp }) },
        token,
      );
      expect(vp.status).toBe(201);
      expect(vp.body.data.verificationLevel).toBe(2);
    }

    // Submit Level 3 verification request -> Admin approves
    const vr = await req(
      '/verification/requests',
      {
        method: 'POST',
        body: JSON.stringify({
          targetLevel: 3,
          evidenceSummary: 'Kebele farmer registration ID #4421',
          documentRef: 'KEB-4421',
        }),
      },
      token,
    );
    expect(vr.status).toBe(201);
    const vrId = vr.body.data.id;

    const adminLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'super_admin', password: 'Admin@1234' }),
    });
    expect(adminLogin.status).toBe(201);
    const adminToken = adminLogin.body.data.accessToken;

    const approveVr = await req(
      `/admin/verification/${vrId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED', reviewNotes: 'Verified' }) },
      adminToken,
    );
    expect(approveVr.status).toBe(200);

    const meVerified = await req('/auth/me', { method: 'GET' }, token);
    expect(meVerified.body.data.verificationLevel).toBe(3);
    expect(meVerified.body.data.isVerified).toBe(true);

    // Livestock + Machinery booking + Knowledge Center
    const ls = await req(
      '/livestock',
      { method: 'POST', body: JSON.stringify({ animalType: 'CATTLE', breed: 'Boran', headCount: 4, healthStatus: 'HEALTHY' }) },
      token,
    );
    expect(ls.status).toBe(201);

    const mach = await req('/machinery');
    expect(mach.status).toBe(200);
    expect(mach.body.data.length).toBeGreaterThanOrEqual(1);

    const book = await req(
      `/machinery/${mach.body.data[0].id}/bookings`,
      { method: 'POST', body: JSON.stringify({ startDate: '2026-12-20', daysCount: 2, location: 'Adaa' }) },
      token,
    );
    expect(book.status).toBe(201);

    const know = await req('/knowledge?category=CROP_GUIDE');
    expect(know.status).toBe(200);
    expect(know.body.data.length).toBeGreaterThanOrEqual(1);

    // Logout all devices revokes active sessions (including active access tokens bound to sid)
    const outAll = await req('/auth/logout-all', { method: 'POST' }, token);
    expect(outAll.status).toBe(201);
    expect(outAll.body.data.loggedOutAll).toBe(true);
    const meAfterRevoke = await req('/auth/me', {}, token);
    expect(meAfterRevoke.status).toBe(401);
  });

  it('supports Option A/B/C delivery arrangements, platform transport offers/bookings, pickup/delivery confirmations & disputes (EAP-MASTER-001-ADD-01)', async () => {
    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    const farmerToken = farmerLogin.body.data.accessToken;

    const buyerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }),
    });
    const buyerToken = buyerLogin.body.data.accessToken;

    // Register a Transport Provider
    const tpReg = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Oromia Freight PLC',
        phoneNumber: '+251944556677',
        password: 'Password123',
        role: 'TRANSPORT_PROVIDER',
      }),
    });
    expect(tpReg.status).toBe(201);
    const tpToken = tpReg.body.data.accessToken;

    // Farmer publishes a fresh active listing with 20 quintals
    const cats = await req('/categories');
    const cereals = cats.body.data.find((c: { code: string }) => c.code === 'CEREALS');
    const listingRes = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: cereals.id,
          cropCode: 'TEFF',
          productName: 'Magna Teff Delivery Lot',
          description: 'Fresh harvest ready for freight transport',
          quantity: 20,
          unit: 'quintal',
          pricePerUnit: 8500,
          location: 'Oromia / East Shewa',
          status: 'ACTIVE',
        }),
      },
      farmerToken,
    );
    expect(listingRes.status).toBe(201);
    const listingId = listingRes.body.data.id;

    const orderRes = await req(
      '/orders',
      { method: 'POST', body: JSON.stringify({ listingId, quantity: 5, deliveryLocation: 'Adama Store' }) },
      buyerToken,
    );
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.id;
    const productAmount = Number(orderRes.body.data.total_amount);

    // Farmer proposes Option C (PLATFORM_ASSISTED) with BUYER_PAYS
    const arrRes = await req(
      `/orders/${orderId}/delivery-arrangements`,
      {
        method: 'POST',
        body: JSON.stringify({
          arrangementType: 'PLATFORM_ASSISTED',
          transportationPayer: 'BUYER_PAYS',
          costInclusionType: 'SEPARATE',
          transportCostEtb: 0,
          additionalChargesEtb: 250,
          agreedPickupLocation: 'Adaa Farm Gate',
          agreedDeliveryLocation: 'Adama Store',
        }),
      },
      farmerToken,
    );
    expect(arrRes.status).toBe(201);
    const arrangementId = arrRes.body.data.id;

    // Buyer accepts proposed delivery arrangement
    const acceptArr = await req(
      `/delivery-arrangements/${arrangementId}`,
      { method: 'PATCH', body: JSON.stringify({ action: 'ACCEPT' }) },
      buyerToken,
    );
    expect(acceptArr.status).toBe(200);
    expect(acceptArr.body.data.agreement_status).toBe('ACCEPTED');

    // Buyer requests platform transport providers
    const trReq = await req(
      '/transport/requests',
      {
        method: 'POST',
        body: JSON.stringify({ deliveryArrangementId: arrangementId, cargoSummary: '5q Grain', cargoQuintals: 5 }),
      },
      buyerToken,
    );
    expect(trReq.status).toBe(201);
    const requestId = trReq.body.data.id;

    // Transport provider submits offer (3000 ETB) acknowledging responsibility terms
    const trOffer = await req(
      `/transport/requests/${requestId}/offers`,
      {
        method: 'POST',
        body: JSON.stringify({
          vehicleDescription: 'Isuzu NPR',
          offeredFeeEtb: 3000,
          estimatedDeliveryHours: 8,
          termsAcknowledged: true,
        }),
      },
      tpToken,
    );
    expect(trOffer.status).toBe(201);
    const offerId = trOffer.body.data.id;

    // Buyer selects transport offer -> total_payable updates to product + 250 + 3000
    const bookRes = await req(
      '/transport/order-bookings',
      { method: 'POST', body: JSON.stringify({ transportOfferId: offerId }) },
      buyerToken,
    );
    expect(bookRes.status).toBe(201);
    const bookingId = bookRes.body.data.id;

    // Transport provider confirms booking
    const confBook = await req(
      `/transport/order-bookings/${bookingId}`,
      { method: 'PATCH', body: JSON.stringify({ action: 'CONFIRM' }) },
      tpToken,
    );
    expect(confBook.status).toBe(200);
    expect(confBook.body.data.delivery_status).toBe('BOOKING_CONFIRMED');

    // Pickup & Delivery confirmations
    const pickup = await req(
      `/deliveries/${arrangementId}/pickup-confirmation`,
      { method: 'POST', body: JSON.stringify({ location: 'Adaa Farm Gate', evidenceReference: 'IMG-PICK-01' }) },
      farmerToken,
    );
    expect(pickup.status).toBe(201);
    expect(pickup.body.data.delivery_status).toBe('IN_TRANSIT');

    const deliv = await req(
      `/deliveries/${arrangementId}/delivery-confirmation`,
      { method: 'POST', body: JSON.stringify({ location: 'Adama Store', evidenceReference: 'IMG-DELIV-01' }) },
      buyerToken,
    );
    expect(deliv.status).toBe(201);
    expect(deliv.body.data.delivery_status).toBe('COMPLETED');

    // Verify cost breakdown & complete timeline
    const bundle = await req(`/orders/${orderId}/delivery-arrangements`, { method: 'GET' }, buyerToken);
    expect(bundle.status).toBe(200);
    expect(Number(bundle.body.data.arrangements[0].total_payable_etb)).toBe(productAmount + 250 + 3000);
    expect(bundle.body.data.events.length).toBeGreaterThanOrEqual(5);
  });

  it('prevents RolesGuard @Permissions bypass by delegated admin roles and enforces privileged MFA when enabled (P0-SEC-01/02)', async () => {
    const adminLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }),
    });
    expect(adminLogin.status).toBe(201);
    const superToken = adminLogin.body.data.accessToken;

    // Create a user via public registration and appoint them specifically as MARKETPLACE_ADMIN (no user.manage, no admin.assign_role)
    const regRes = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Market Moderator Bekele',
        phoneNumber: '+251955112233',
        email: 'market.mod@example.et',
        password: 'Password123',
        role: 'BUYER',
      }),
    });
    expect(regRes.status).toBe(201);
    const modUserId = regRes.body.data.user.id;

    const assignRes = await req(
      `/admin/users/${modUserId}/roles`,
      { method: 'POST', body: JSON.stringify({ roleName: 'MARKETPLACE_ADMIN', reason: 'Delegated marketplace moderation' }) },
      superToken,
    );
    expect(assignRes.status).toBe(201);

    const modLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'market.mod@example.et', password: 'Password123' }),
    });
    const modToken = modLogin.body.data.accessToken;

    // Multi-role active-workspace enforcement: while activeRole is BUYER, cannot access admin moderation
    const deniedBeforeSwitch = await req('/admin/listings', { method: 'GET' }, modToken);
    expect(deniedBeforeSwitch.status).toBe(403);

    // Switch active workspace into MARKETPLACE_ADMIN -> now allowed marketplace moderation
    const switchMod = await req(
      '/profiles/me/role-switch',
      { method: 'POST', body: JSON.stringify({ role: 'MARKETPLACE_ADMIN' }) },
      modToken,
    );
    expect(switchMod.status).toBe(201);
    expect(switchMod.body.data.activeRole).toBe('MARKETPLACE_ADMIN');

    // Allowed: marketplace moderation
    const allowedListings = await req('/admin/listings', { method: 'GET' }, modToken);
    expect(allowedListings.status).toBe(200);

    // Denied: user management, role assignment, permission inspection, announcements, audit logs
    const deniedUsers = await req('/admin/users', { method: 'GET' }, modToken);
    expect(deniedUsers.status).toBe(403);

    const deniedRoleAssign = await req(
      `/admin/users/${modUserId}/roles`,
      { method: 'POST', body: JSON.stringify({ roleName: 'SUPER_ADMIN', reason: 'Privilege escalation attempt' }) },
      modToken,
    );
    expect(deniedRoleAssign.status).toBe(403);

    const deniedAudit = await req('/admin/audit-logs', { method: 'GET' }, modToken);
    expect(deniedAudit.status).toBe(403);

    const deniedAnnounce = await req(
      '/admin/announcements',
      { method: 'POST', body: JSON.stringify({ titleEn: 'Spoof', bodyEn: 'Spoof' }) },
      modToken,
    );
    expect(deniedAnnounce.status).toBe(403);

    // Privileged admin MFA enforcement when ENFORCE_MFA=true
    const prevMfa = process.env.ENFORCE_MFA;
    process.env.ENFORCE_MFA = 'true';
    try {
      const challengeRes = await req('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }),
      });
      expect(challengeRes.status).toBe(401);
      expect(challengeRes.body.error.code).toBe('MFA_REQUIRED');
      const devIssue = challengeRes.body.error.details[0].issue as string;
      const mfaCode = devIssue.replace('devMfa:', '');

      const verifiedLogin = await req('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234', mfaCode }),
      });
      expect(verifiedLogin.status).toBe(201);
      expect(verifiedLogin.body.data.accessToken).toBeTruthy();
    } finally {
      if (prevMfa === undefined) {
        delete process.env.ENFORCE_MFA;
      } else {
        process.env.ENFORCE_MFA = prevMfa;
      }
    }
  });

  it('supports recruitment interviews & offers, complaint appeals, dual-approval separation of duties, and regional admin scoping (M3)', async () => {
    const superLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }),
    });
    const superToken = superLogin.body.data.accessToken;

    const buyerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }),
    });
    const buyerToken = buyerLogin.body.data.accessToken;

    // 1. Complaint with reference code -> resolution -> appeal -> appeal decision
    const cmpRes = await req(
      '/complaints',
      {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'ORDER',
          targetId: '00000000-0000-0000-0000-000000000001',
          reason: 'Late grain inspection',
          details: 'Shipment moisture check delayed by 2 days',
        }),
      },
      buyerToken,
    );
    expect(cmpRes.status).toBe(201);
    expect(cmpRes.body.data.reference_code).toMatch(/^CMP-\d{4}-/);
    const cmpId = cmpRes.body.data.id;

    const cmpResolve = await req(
      `/admin/complaints/${cmpId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'DISMISSED', resolutionNote: 'Within tolerance window' }) },
      superToken,
    );
    expect(cmpResolve.status).toBe(200);

    const cmpAppeal = await req(
      `/complaints/${cmpId}/appeal`,
      { method: 'POST', body: JSON.stringify({ appealNote: 'Moisture tolerance exceeded 14% per weighbridge slip' }) },
      buyerToken,
    );
    expect(cmpAppeal.status).toBe(201);
    expect(cmpAppeal.body.data.appeal_status).toBe('SUBMITTED');

    const cmpAppealDecide = await req(
      `/admin/complaints/${cmpId}/appeal`,
      { method: 'PATCH', body: JSON.stringify({ appealStatus: 'UPHELD', appealResolutionNote: 'Reopened for secondary review' }) },
      superToken,
    );
    expect(cmpAppealDecide.status).toBe(200);
    expect(cmpAppealDecide.body.data.appeal_status).toBe('UPHELD');
    expect(cmpAppealDecide.body.data.status).toBe('REVIEWING');

    // 2. Recruitment interviews + employment offer + applicant acceptance
    const vacRes = await req(
      '/admin/vacancies',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Regional Soil Agronomist',
          targetRole: 'CONSULTANT',
          description: 'Manage regional soil labs and fertilizer advisories',
          deadline: '2027-06-30',
          status: 'PUBLISHED',
        }),
      },
      superToken,
    );
    expect(vacRes.status).toBe(201);
    const vacId = vacRes.body.data.id;

    const appRes = await req(
      `/careers/vacancies/${vacId}/applications`,
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Dawit Tulu',
          phoneNumber: '+251966223344',
          email: 'dawit.soil@example.et',
          education: 'MSc Soil Science',
          experienceYears: 5,
          cvSummary: 'Five years conducting highland soil testing in Oromia and Amhara.',
        }),
      },
    );
    expect(appRes.status).toBe(201);
    const appId = appRes.body.data.id;

    // Candidate registers account with matching email
    const candReg = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Dawit Tulu',
        phoneNumber: '+251966223344',
        email: 'dawit.soil@example.et',
        password: 'Password123',
        role: 'FARMER',
      }),
    });
    expect(candReg.status).toBe(201);
    const candToken = candReg.body.data.accessToken;

    // Cannot record interview before shortlisting
    const prematureInt = await req(
      `/admin/applications/${appId}/interviews`,
      { method: 'POST', body: JSON.stringify({ interviewMode: 'IN_PERSON', score: 92, outcome: 'PASSED' }) },
      superToken,
    );
    expect(prematureInt.status).toBe(400);

    const shortRes = await req(
      `/admin/applications/${appId}/status`,
      { method: 'PATCH', body: JSON.stringify({ status: 'SHORTLISTED', reason: 'Strong agronomy CV' }) },
      superToken,
    );
    expect(shortRes.status).toBe(200);

    const intRes = await req(
      `/admin/applications/${appId}/interviews`,
      { method: 'POST', body: JSON.stringify({ interviewMode: 'IN_PERSON', score: 92, outcome: 'PASSED', notes: 'Strong lab background' }) },
      superToken,
    );
    expect(intRes.status).toBe(201);

    const offerRes = await req(
      `/admin/applications/${appId}/offers`,
      { method: 'POST', body: JSON.stringify({ positionTitle: 'Senior Soil Agronomist', salaryEtb: 28500 }) },
      superToken,
    );
    expect(offerRes.status).toBe(201);
    expect(offerRes.body.data.status).toBe('ISSUED');

    const acceptRes = await req(
      `/applications/me/${appId}/offer-response`,
      { method: 'POST', body: JSON.stringify({ decision: 'ACCEPT' }) },
      candToken,
    );
    expect(acceptRes.status).toBe(201);
    expect(acceptRes.body.data.status).toBe('ACCEPTED');

    // 3. Separation-of-duties dual-approval + Regional Admin scope
    // Create second SUPER_ADMIN to test second approver vs self-approval block
    const secAdminAppt = await req(
      '/admin/staff/appointments',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Second Governance Admin',
          phoneNumber: '+251977334455',
          email: 'sec.gov@example.et',
          roleName: 'SUPER_ADMIN',
          positionTitle: 'Governance Co-Lead',
        }),
      },
      superToken,
    );
    expect(secAdminAppt.status).toBe(201);
    const secTempPw = secAdminAppt.body.data.devTempPassword;
    const secLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'sec.gov@example.et', password: secTempPw }),
    });
    const secToken = secLogin.body.data.accessToken;

    const apprReq = await req(
      '/admin/approvals',
      {
        method: 'POST',
        body: JSON.stringify({ actionType: 'EMERGENCY_UNLOCK', targetType: 'USER', targetId: '123', reason: 'Dual sign-off required' }),
      },
      superToken,
    );
    expect(apprReq.status).toBe(201);
    const apprId = apprReq.body.data.id;

    // Self-approval must fail 403
    const selfAppr = await req(
      `/admin/approvals/${apprId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED', decisionNote: 'Self attempt' }) },
      superToken,
    );
    expect(selfAppr.status).toBe(403);

    // Distinct admin succeeds
    const validAppr = await req(
      `/admin/approvals/${apprId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED', decisionNote: 'Verified documentation' }) },
      secToken,
    );
    expect(validAppr.status).toBe(200);
    expect(validAppr.body.data.status).toBe('APPROVED');

    // Regional USER_ADMIN scoped to Amhara cannot review Oromia farmer's verification request
    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    const oromiaFarmerToken = farmerLogin.body.data.accessToken;
    const vrRes = await req(
      '/verification/requests',
      { method: 'POST', body: JSON.stringify({ targetLevel: 3, evidenceSummary: 'Oromia ID check' }) },
      oromiaFarmerToken,
    );
    expect(vrRes.status).toBe(201);
    const vrId = vrRes.body.data.id;

    const amharaAppt = await req(
      '/admin/staff/appointments',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Amhara Regional User Admin',
          phoneNumber: '+251988445566',
          email: 'amhara.admin@example.et',
          roleName: 'USER_ADMIN',
          positionTitle: 'Amhara Verification Officer',
          assignedRegion: 'Amhara',
        }),
      },
      superToken,
    );
    expect(amharaAppt.status).toBe(201);
    const amharaLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'amhara.admin@example.et', password: amharaAppt.body.data.devTempPassword }),
    });
    const amharaToken = amharaLogin.body.data.accessToken;

    const crossRegionReview = await req(
      `/admin/verification/${vrId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED', reviewNotes: 'Cross-region attempt' }) },
      amharaToken,
    );
    expect(crossRegionReview.status).toBe(403);
  });

  it('validates file magic bytes on upload, rejects spoofed payloads, and enforces attachment privacy (P1-OPS-01)', async () => {
    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    const farmerToken = farmerLogin.body.data.accessToken;

    const buyerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }),
    });
    const buyerToken = buyerLogin.body.data.accessToken;

    // 1. Spoofed HTML script renamed to .png must be rejected
    const fakeForm = new FormData();
    fakeForm.append('file', new Blob(['<html><script>alert(1)</script></html>'], { type: 'image/png' }), 'evil.png');
    fakeForm.append('purpose', 'VERIFICATION_DOC');
    const badRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${farmerToken}` },
      body: fakeForm,
    });
    expect(badRes.status).toBe(400);
    const badJson = await badRes.json();
    expect(badJson.error.code).toBe('INVALID_FILE_TYPE');

    // 2. Valid PNG signature succeeds
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
    const okForm = new FormData();
    okForm.append('file', new Blob([validPng], { type: 'image/png' }), 'id-card.png');
    okForm.append('purpose', 'VERIFICATION_DOC');
    const okRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${farmerToken}` },
      body: okForm,
    });
    expect(okRes.status).toBe(201);
    const okJson = await okRes.json();
    const storedName = okJson.data.stored_name;
    expect(storedName).toMatch(/\.png$/);

    // 3. Anonymous & unrelated buyer cannot fetch private VERIFICATION_DOC
    const anonGet = await fetch(`${baseUrl}/api/v1/uploads/${storedName}`);
    expect(anonGet.status).toBe(401);

    const otherGet = await fetch(`${baseUrl}/api/v1/uploads/${storedName}`, {
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    expect(otherGet.status).toBe(403);

    // 4. Owner can retrieve attachment with nosniff header
    const ownerGet = await fetch(`${baseUrl}/api/v1/uploads/${storedName}`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    expect(ownerGet.status).toBe(200);
    expect(ownerGet.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('supports cooperative members, bulk lots, Ethiopian crop calendar, and public listing photo attachment (M5)', async () => {
    // 1. Seeded cooperative & Ethiopian crop calendar are publicly readable
    const [coopsPub, calRes] = await Promise.all([req('/cooperatives'), req('/crops/calendar')]);
    expect(coopsPub.status).toBe(200);
    expect(coopsPub.body.data.cooperatives.length).toBeGreaterThanOrEqual(1);
    expect(calRes.status).toBe(200);
    expect(calRes.body.data.some((c: { cropCode: string }) => c.cropCode === 'TEFF')).toBe(true);

    // 2. Cooperative manager adds a member and publishes a bulk produce aggregation lot
    const coopLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'adaa_coop', password: 'Coop@1234' }),
    });
    expect(coopLogin.status).toBe(201);
    const coopToken = coopLogin.body.data.accessToken;

    const addMem = await req(
      '/cooperatives/my/members',
      {
        method: 'POST',
        body: JSON.stringify({ memberName: 'Hailu Tadesse', woreda: 'Lume', farmSizeHectares: 3.0, primaryCrop: 'TEFF' }),
      },
      coopToken,
    );
    expect(addMem.status).toBe(201);

    const addLot = await req(
      '/cooperatives/my/aggregations',
      {
        method: 'POST',
        body: JSON.stringify({
          cropCode: 'WHEAT',
          totalQuintals: 150,
          targetPriceEtb: 6400,
          collectionLocation: 'Mojo Grain Hub',
        }),
      },
      coopToken,
    );
    expect(addLot.status).toBe(201);

    // 3. Public listing photo upload attaches primary_image_url cleanly
    const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const photoForm = new FormData();
    photoForm.append('file', new Blob([validJpg], { type: 'image/jpeg' }), 'teff-bag.jpg');
    photoForm.append('purpose', 'LISTING_PHOTO');
    const upRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${coopToken}` },
      body: photoForm,
    });
    expect(upRes.status).toBe(201);
    const photoUrl = (await upRes.json()).data.url;

    const cats = await req('/categories');
    const cereals = cats.body.data.find((c: { code: string }) => c.code === 'CEREALS');
    const listCreate = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: cereals.id,
          cropCode: 'WHEAT',
          productName: 'Coop Bulk Wheat Lot',
          quantity: 100,
          unit: 'quintal',
          pricePerUnit: 6400,
          location: 'Oromia / East Shewa',
          images: [photoUrl],
        }),
      },
      coopToken,
    );
    expect(listCreate.status).toBe(201);

    const searchRes = await req('/listings?q=Coop%20Bulk%20Wheat%20Lot');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.items[0].primary_image_url).toBe(photoUrl);
  });

  it('supports buyer procurement requests and non-spoofable payment confirmation ledger (M6)', async () => {
    const buyerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }),
    });
    const buyerToken = buyerLogin.body.data.accessToken;

    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    const farmerToken = farmerLogin.body.data.accessToken;

    const superLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }),
    });
    const superToken = superLogin.body.data.accessToken;

    // 1. Buyer publishes reverse procurement request
    const brRes = await req(
      '/buyer-requests',
      {
        method: 'POST',
        body: JSON.stringify({
          cropCode: 'TEFF',
          productName: 'Grade-A White Teff Needed',
          quantity: 30,
          unit: 'quintal',
          maxPricePerUnit: 8400,
          deliveryRegion: 'Addis Ababa',
        }),
      },
      buyerToken,
    );
    expect(brRes.status).toBe(201);
    const brId = brRes.body.data.id;

    // Farmer cannot close another buyer's request
    const badClose = await req(`/buyer-requests/${brId}/close`, { method: 'PATCH', body: JSON.stringify({ status: 'FULFILLED' }) }, farmerToken);
    expect(badClose.status).toBe(403);

    const goodClose = await req(`/buyer-requests/${brId}/close`, { method: 'PATCH', body: JSON.stringify({ status: 'FULFILLED' }) }, buyerToken);
    expect(goodClose.status).toBe(200);
    expect(goodClose.body.data.status).toBe('FULFILLED');

    // 2. Payment proof stays PENDING until confirmed by seller or FINANCE_ADMIN
    const cats = await req('/categories');
    const cereals = cats.body.data.find((c: { code: string }) => c.code === 'CEREALS');
    const listRes = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: cereals.id,
          cropCode: 'TEFF',
          productName: 'Settlement Test Teff',
          quantity: 10,
          unit: 'quintal',
          pricePerUnit: 8000,
          location: 'Oromia / Adaa',
        }),
      },
      farmerToken,
    );
    expect(listRes.status).toBe(201);

    const ordRes = await req(
      '/orders',
      { method: 'POST', body: JSON.stringify({ listingId: listRes.body.data.id, quantity: 2, deliveryLocation: 'Bole Store' }) },
      buyerToken,
    );
    expect(ordRes.status).toBe(201);
    const orderId = ordRes.body.data.id;

    const payRes = await req(
      `/orders/${orderId}/payments`,
      {
        method: 'POST',
        body: JSON.stringify({ provider: 'BANK_TRANSFER', amount: 16000, providerReference: 'CBE-TXN-889900' }),
      },
      buyerToken,
    );
    expect(payRes.status).toBe(201);
    expect(payRes.body.data.status).toBe('PENDING');
    const paymentId = payRes.body.data.id;

    // Buyer cannot confirm their own payment proof
    const selfConfirm = await req(
      `/payments/${paymentId}/confirm`,
      { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) },
      buyerToken,
    );
    expect(selfConfirm.status).toBe(403);

    // Appoint FINANCE_ADMIN and verify scoped permissions (can reconcile payments, cannot view /admin/users)
    const finAppt = await req(
      '/admin/staff/appointments',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Selam Finance Auditor',
          phoneNumber: '+251999112233',
          email: 'finance.admin@example.et',
          roleName: 'FINANCE_ADMIN',
          positionTitle: 'Payment Reconciliation Lead',
        }),
      },
      superToken,
    );
    expect(finAppt.status).toBe(201);
    const finLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'finance.admin@example.et', password: finAppt.body.data.devTempPassword }),
    });
    const finToken = finLogin.body.data.accessToken;

    const deniedUsers = await req('/admin/users', { method: 'GET' }, finToken);
    expect(deniedUsers.status).toBe(403);

    const confPay = await req(
      `/payments/${paymentId}/confirm`,
      { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED', note: 'Verified on bank statement' }) },
      finToken,
    );
    expect(confPay.status).toBe(200);
    expect(confPay.body.data.status).toBe('VERIFIED');

    const ledgerRes = await req('/admin/payments', { method: 'GET' }, finToken);
    expect(ledgerRes.status).toBe(200);
    expect(ledgerRes.body.data.some((p: { id: string; order_payment_status: string }) => p.id === paymentId && p.order_payment_status === 'PAID')).toBe(true);
  });

  it('enforces multi-role active-workspace separation, department boundaries, ongoing consultations, supplier input orders, and warehouse lot ledger (Restructured Portals)', async () => {
    const adminLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }),
    });
    const superToken = adminLogin.body.data.accessToken;

    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    const farmerToken = farmerLogin.body.data.accessToken;

    const buyerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }),
    });
    const buyerToken = buyerLogin.body.data.accessToken;

    // 1. Appoint HR_ADMIN, CONTENT_ADMIN, TECH_ADMIN, LOGISTICS_ADMIN, CONSULTANT_ADMIN
    const appointRole = async (fullName: string, email: string, phone: string, roleName: string) => {
      const res = await req(
        '/admin/staff/appointments',
        { method: 'POST', body: JSON.stringify({ fullName, email, phoneNumber: phone, roleName, positionTitle: `${roleName} Officer` }) },
        superToken,
      );
      expect(res.status).toBe(201);
      const login = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: email, password: res.body.data.devTempPassword }) });
      expect(login.status).toBe(201);
      return login.body.data.accessToken as string;
    };

    const hrToken = await appointRole('Hanna HR Lead', 'hr.lead@example.et', '+251971001101', 'HR_ADMIN');
    const contentToken = await appointRole('Dawit Content Lead', 'content.lead@example.et', '+251971001102', 'CONTENT_ADMIN');
    const techToken = await appointRole('Roba Tech Ops', 'tech.ops@example.et', '+251971001103', 'TECH_ADMIN');
    const logiToken = await appointRole('Mekdes Logistics', 'logi.ops@example.et', '+251971001104', 'LOGISTICS_ADMIN');
    const consAdminToken = await appointRole('Dr. Consultant Admin', 'cons.admin@example.et', '+251971001105', 'CONSULTANT_ADMIN');

    // Department boundary checks
    expect((await req('/admin/vacancies', { method: 'GET' }, hrToken)).status).toBe(200);
    expect((await req('/admin/payments', { method: 'GET' }, hrToken)).status).toBe(403);
    expect((await req('/admin/users', { method: 'GET' }, hrToken)).status).toBe(403);
    expect((await req('/admin/listings', { method: 'GET' }, hrToken)).status).toBe(403);

    // CONSULTANT_ADMIN cannot appoint ADMIN / FINANCE_ADMIN
    const badEscAppt = await req(
      '/admin/staff/appointments',
      { method: 'POST', body: JSON.stringify({ fullName: 'Rogue Admin', email: 'rogue.admin@example.et', phoneNumber: '+251971009999', roleName: 'ADMIN', positionTitle: 'Rogue' }) },
      consAdminToken,
    );
    expect(badEscAppt.status).toBe(403);

    // CONTENT_ADMIN can publish knowledge & announcements, blocked from users/payments
    const pubKnowledge = await req(
      '/knowledge',
      { method: 'POST', body: JSON.stringify({ category: 'SOIL_FERTILIZER', titleEn: 'Vertisol Drainage Guide', summaryEn: 'Broad-bed furrow summary', bodyEn: 'Detailed agronomic drainage guide for Ethiopian highlands.' }) },
      contentToken,
    );
    expect(pubKnowledge.status).toBe(201);
    expect((await req('/admin/users', { method: 'GET' }, contentToken)).status).toBe(403);

    // TECH_ADMIN can view /admin/technical/health & /admin/audit-logs, blocked from /admin/payments
    const techHealth = await req('/admin/technical/health', { method: 'GET' }, techToken);
    expect(techHealth.status).toBe(200);
    expect(techHealth.body.data.dbMode).toBeDefined();
    expect((await req('/admin/payments', { method: 'GET' }, techToken)).status).toBe(403);

    // LOGISTICS_ADMIN can inspect /admin/logistics/deliveries, blocked from /admin/payments & /admin/users
    expect((await req('/admin/logistics/deliveries', { method: 'GET' }, logiToken)).status).toBe(200);
    expect((await req('/admin/payments', { method: 'GET' }, logiToken)).status).toBe(403);

    // 2. Ongoing two-way Farmer <-> Consultant thread + multi-role activeRole isolation
    // Appoint farmer Abebe as CONSULTANT as well
    const abebeConsAppt = await req(
      '/admin/staff/appointments',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Abebe Kebede',
          email: 'abebe.farmer@example.et',
          phoneNumber: '+251911000001',
          roleName: 'CONSULTANT',
          positionTitle: 'Community Agronomist',
        }),
      },
      consAdminToken,
    );
    expect(abebeConsAppt.status).toBe(201);

    // While activeRole is FARMER, Consultant profile update MUST fail 403
    expect(
      (
        await req(
          '/consultations/expert-profile',
          { method: 'PUT', body: JSON.stringify({ specialization: 'Teff', qualifications: 'BSc', experienceYears: 5 }) },
          farmerToken,
        )
      ).status,
    ).toBe(403);

    // Farmer creates consultation with seeded Dr. Tadesse
    const expertsList = await req('/experts');
    expect(expertsList.status).toBe(200);
    const expertId = expertsList.body.data[0].id;
    const consultRes = await req(
      '/consultations',
      {
        method: 'POST',
        body: JSON.stringify({ expertId, cropOrLivestock: 'Teff', subject: 'Yellowing lower leaves', description: 'Observed pale yellowing on East Shewa teff plot after heavy rain.' }),
      },
      farmerToken,
    );
    expect(consultRes.status).toBe(201);
    const consultId = consultRes.body.data.id;

    // Seeded expert logs in, switches workspace to CONSULTANT if previously switched, and sends RECOMMENDATION + followUpDate
    const expertLogin = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'expert@example.et', password: 'Expert@1234' }) });
    const expertSw = await req('/auth/switch-workspace', { method: 'POST', body: JSON.stringify({ role: 'CONSULTANT' }) }, expertLogin.body.data.accessToken);
    const expertToken = (expertSw.status === 200 ? expertSw.body.data.accessToken : expertLogin.body.data.accessToken) as string;
    const recRes = await req(
      `/consultations/${consultId}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({
          messageType: 'RECOMMENDATION',
          body: 'Drain standing furrow water and apply split urea once soil surface drains.',
          followUpDate: '2027-01-15',
        }),
      },
      expertToken,
    );
    expect(recRes.status).toBe(201);

    // Third-party buyer CANNOT view private farmer-consultant messages (403)
    expect((await req(`/consultations/${consultId}/messages`, { method: 'GET' }, buyerToken)).status).toBe(403);
    const threadRes = await req(`/consultations/${consultId}/messages`, { method: 'GET' }, farmerToken);
    expect(threadRes.status).toBe(200);
    expect(threadRes.body.data.length).toBeGreaterThanOrEqual(2);

    // Farmer switches workspace to CONSULTANT -> can update expert-profile (200), blocked from /farms POST (403)
    expect((await req('/profiles/me/role-switch', { method: 'POST', body: JSON.stringify({ role: 'CONSULTANT' }) }, farmerToken)).status).toBe(201);
    expect(
      (
        await req(
          '/consultations/expert-profile',
          { method: 'PUT', body: JSON.stringify({ specialization: 'Highland Teff Agronomy', qualifications: 'BSc Agronomy', experienceYears: 8 }) },
          farmerToken,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await req(
          '/farms',
          { method: 'POST', body: JSON.stringify({ farmName: 'Blocked Farm', location: 'Adaa', landSizeHectares: 1, soilType: 'VERTISOL' }) },
          farmerToken,
        )
      ).status,
    ).toBe(403);
    // Switch back to FARMER for remaining farmer steps
    await req('/profiles/me/role-switch', { method: 'POST', body: JSON.stringify({ role: 'FARMER' }) }, farmerToken);

    // 3. Supplier Input Order Workflow
    const supLogin = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'supplier@example.et', password: 'Supplier@1234' }) });
    const supToken = supLogin.body.data.accessToken;
    const myInputs = await req('/input-products/my', { method: 'GET' }, supToken);
    expect(myInputs.status).toBe(200);
    const prodId = myInputs.body.data[0].id;

    const inOrd = await req(
      '/input-orders',
      { method: 'POST', body: JSON.stringify({ inputProductId: prodId, quantity: 2, deliveryLocation: 'Adaa Kebele 01' }) },
      farmerToken,
    );
    expect(inOrd.status).toBe(201);
    const inOrdId = inOrd.body.data.id;
    // Farmer cannot self-confirm payment as PAID
    expect((await req(`/input-orders/${inOrdId}/status`, { method: 'PATCH', body: JSON.stringify({ paymentStatus: 'PAID' }) }, farmerToken)).status).toBe(403);
    // Supplier confirms and marks dispatched
    expect((await req(`/input-orders/${inOrdId}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'CONFIRMED', paymentStatus: 'PAID' }) }, supToken)).status).toBe(200);

    // 4. Warehouse Storage Booking Self-Approval Block + Capacity Restore + Inventory Lot Ledger
    const whReg = await req(
      '/auth/register',
      { method: 'POST', body: JSON.stringify({ fullName: 'Bishoftu Silos PLC', email: 'silo.wh@example.et', phoneNumber: '+251971005555', password: 'Password123', role: 'WAREHOUSE_PROVIDER' }) },
    );
    expect(whReg.status).toBe(201);
    const whToken = whReg.body.data.accessToken;

    const whCreate = await req(
      '/warehouses',
      { method: 'POST', body: JSON.stringify({ facilityName: 'Bishoftu Grain Silo', location: 'Bishoftu, Oromia', totalCapacityTons: 100, feePerTonMonthEtb: 150 }) },
      whToken,
    );
    expect(whCreate.status).toBe(201);
    const whId = whCreate.body.data.id;

    const bkCreate = await req(
      `/warehouses/${whId}/bookings`,
      { method: 'POST', body: JSON.stringify({ productName: 'White Teff', quantityTons: 15, monthsCount: 2 }) },
      buyerToken,
    );
    expect(bkCreate.status).toBe(201);
    const bkId = bkCreate.body.data.id;

    // Requester CANNOT self-approve storage booking
    expect((await req(`/warehouses/bookings/${bkId}`, { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED' }) }, buyerToken)).status).toBe(403);
    // Provider approves -> available capacity becomes 85.00
    expect((await req(`/warehouses/bookings/${bkId}`, { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED' }) }, whToken)).status).toBe(200);
    // Provider logs inventory lot & releases booking -> capacity restores to 100.00
    const lotRes = await req(
      `/warehouses/${whId}/lots`,
      { method: 'POST', body: JSON.stringify({ depositorName: 'Tigist Grain Trading', productName: 'White Teff', quantityTons: 15, bookingId: bkId }) },
      whToken,
    );
    expect(lotRes.status).toBe(201);
    expect((await req(`/warehouses/bookings/${bkId}`, { method: 'PATCH', body: JSON.stringify({ status: 'RELEASED' }) }, whToken)).status).toBe(200);
    const myWhAfter = await req('/warehouses/my', { method: 'GET' }, whToken);
    expect(Number(myWhAfter.body.data[0].available_capacity_tons)).toBe(100);
  }, 15000);

  it('applies migration 010 cleanly, validates public DOC/DOCX uploads, fixes delivery evidence reads, and revokes suspended sessions (Phase 2)', async () => {
    const db = app.get(DbService);
    // 1. Verify migration 010 tables and initial seed records exist
    const [slidesRes, locRes] = await Promise.all([
      db.query(`SELECT COUNT(*)::int AS cnt FROM homepage_slides WHERE status = 'PUBLISHED'`),
      db.query(`SELECT COUNT(*)::int AS cnt FROM administrative_locations WHERE level = 'REGION'`),
    ]);
    expect(slidesRes.rows[0].cnt).toBeGreaterThanOrEqual(4);
    expect(locRes.rows[0].cnt).toBeGreaterThanOrEqual(14);

    // 2. Public recruitment application DOC upload succeeds & rejects disallowed purposes
    const docHeader = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00]);
    const pubDocForm = new FormData();
    pubDocForm.append('file', new Blob([docHeader], { type: 'application/msword' }), 'resume.doc');
    pubDocForm.append('purpose', 'APPLICATION_DOC');
    const pubDocRes = await fetch(`${baseUrl}/api/v1/uploads/public-application`, { method: 'POST', body: pubDocForm });
    expect(pubDocRes.status).toBe(201);
    const pubDocJson = await pubDocRes.json();
    expect(pubDocJson.data.stored_name).toMatch(/\.doc$/);

    // Unrelated purpose rejected on public endpoint
    const badPurposeForm = new FormData();
    badPurposeForm.append('file', new Blob([docHeader], { type: 'application/msword' }), 'bad.doc');
    badPurposeForm.append('purpose', 'CAROUSEL_IMAGE');
    expect((await fetch(`${baseUrl}/api/v1/uploads/public-application`, { method: 'POST', body: badPurposeForm })).status).toBe(403);

    // Unauthenticated download of APPLICATION_DOC is blocked (401)
    expect((await fetch(`${baseUrl}/api/v1/uploads/${pubDocJson.data.stored_name}`)).status).toBe(401);

    // 3. Delivery evidence uploaded by farmer is readable by order buyer (using delivery_events SQL fix) & blocked for outsiders
    const [farmerLogin, buyerLogin, supLogin, superLogin] = await Promise.all([
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'supplier@example.et', password: 'Supplier@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }) }),
    ]);
    const farmerToken = farmerLogin.body.data.accessToken;
    const buyerToken = buyerLogin.body.data.accessToken;
    const outsiderToken = supLogin.body.data.accessToken;
    const superToken = superLogin.body.data.accessToken;

    const cats = await req('/categories');
    const cereals = cats.body.data.find((c: { code: string }) => c.code === 'CEREALS');
    const lRes = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: cereals.id,
          cropCode: 'TEFF',
          productName: 'Evidence Check Teff',
          quantity: 10,
          unit: 'quintal',
          pricePerUnit: 8200,
          location: 'Adaa, Oromia',
          status: 'ACTIVE',
        }),
      },
      farmerToken,
    );
    const oRes = await req(
      '/orders',
      { method: 'POST', body: JSON.stringify({ listingId: lRes.body.data.id, quantity: 2, deliveryLocation: 'Bishoftu' }) },
      buyerToken,
    );
    expect(oRes.status).toBe(201);
    const arrRes = await req(
      `/orders/${oRes.body.data.id}/delivery-arrangements`,
      {
        method: 'POST',
        body: JSON.stringify({
          arrangementType: 'FARMER_ARRANGED',
          transportationPayer: 'FARMER_PAYS',
          costInclusionType: 'SEPARATE',
          transportCostEtb: 0,
          additionalChargesEtb: 0,
          agreedPickupLocation: 'Adaa',
          agreedDeliveryLocation: 'Bishoftu',
        }),
      },
      farmerToken,
    );
    expect(arrRes.status).toBe(201);

    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const evForm = new FormData();
    evForm.append('file', new Blob([pngSig], { type: 'image/png' }), 'waybill.png');
    evForm.append('purpose', 'DELIVERY_EVIDENCE');
    const upEv = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${farmerToken}` },
      body: evForm,
    });
    expect(upEv.status).toBe(201);
    const upEvJson = await upEv.json();

    const postEv = await req(
      `/deliveries/${arrRes.body.data.id}/evidence`,
      { method: 'POST', body: JSON.stringify({ description: 'Signed waybill', evidenceReference: upEvJson.data.url }) },
      farmerToken,
    );
    expect(postEv.status).toBe(201);

    // Order buyer CAN read delivery evidence; outsider supplier receives 403
    expect((await fetch(`${baseUrl}/api/v1${upEvJson.data.url.replace('/api/v1', '')}`, { headers: { Authorization: `Bearer ${buyerToken}` } })).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/v1${upEvJson.data.url.replace('/api/v1', '')}`, { headers: { Authorization: `Bearer ${outsiderToken}` } })).status).toBe(403);

    // 4. Suspending a user revokes active sessions immediately
    const tempReg = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Suspend Test User',
        phoneNumber: '+251988771122',
        email: 'suspend.test@example.et',
        password: 'Password123',
        role: 'BUYER',
      }),
    });
    expect(tempReg.status).toBe(201);
    const tempToken = tempReg.body.data.accessToken;
    const tempId = tempReg.body.data.user.id;
    expect((await req('/auth/me', {}, tempToken)).status).toBe(200);

    const susp = await req(
      `/admin/users/${tempId}/status`,
      { method: 'PATCH', body: JSON.stringify({ accountStatus: 'SUSPENDED', reason: 'Phase 2 session revocation test' }) },
      superToken,
    );
    expect(susp.status).toBe(200);
    expect((await req('/auth/me', {}, tempToken)).status).toBe(401);
  });

  it('supports shared profiles, avatar, change-password, masked bank accounts, notification prefs, and configurable locations (Phase 3)', async () => {
    const [buyerLogin, supLogin, superLogin] = await Promise.all([
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'supplier@example.et', password: 'Supplier@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }) }),
    ]);
    const buyerToken = buyerLogin.body.data.accessToken;
    const supToken = supLogin.body.data.accessToken;
    const supUserId = supLogin.body.data.user.id;
    const superToken = superLogin.body.data.accessToken;

    // 1. Upload avatar & update basic + role-specific business profile
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const avForm = new FormData();
    avForm.append('file', new Blob([pngSig], { type: 'image/png' }), 'avatar.png');
    avForm.append('purpose', 'PROFILE_AVATAR');
    const avRes = await fetch(`${baseUrl}/api/v1/uploads`, { method: 'POST', headers: { Authorization: `Bearer ${supToken}` }, body: avForm });
    expect(avRes.status).toBe(201);
    const avJson = await avRes.json();

    const patchProf = await req('/profiles/me', { method: 'PATCH', body: JSON.stringify({ avatarUrl: avJson.data.url }) }, supToken);
    expect(patchProf.status).toBe(200);
    expect(patchProf.body.data.user.avatarUrl).toBe(avJson.data.url);

    const putRoleProf = await req(
      '/profiles/me/role-profile',
      { method: 'PUT', body: JSON.stringify({ businessName: 'Adama Agro Supply', location: 'Adama, Oromia', licenseRef: 'TIN-109283', serviceRegions: 'Oromia, Sidama' }) },
      supToken,
    );
    expect(putRoleProf.status).toBe(200);
    expect(putRoleProf.body.data.supplierProfile.license_ref).toBe('TIN-109283');

    // 2. Bank accounts CRUD (no branch field) & recipient access check
    const addBank = await req(
      '/bank-accounts',
      {
        method: 'POST',
        body: JSON.stringify({
          accountHolderName: 'Adama Agro Supply',
          bankName: 'Commercial Bank of Ethiopia',
          accountNumber: '1000234567890',
          accountType: 'BUSINESS',
          isDefault: true,
        }),
      },
      supToken,
    );
    expect(addBank.status).toBe(201);
    expect(addBank.body.data.masked_account_number).toBe('*********7890');
    expect((addBank.body.data as Record<string, unknown>).branch_name).toBeUndefined();

    // Unrelated buyer without an active order/booking with this supplier must be denied
    const unauthRecBanks = await req(`/bank-accounts/recipient/${supUserId}`, { method: 'GET' }, buyerToken);
    expect(unauthRecBanks.status).toBe(403);

    // 3. Notification preferences & unified activity history
    const prefsRes = await req('/notifications/preferences', { method: 'PUT', body: JSON.stringify({ inApp: true, sms: true, email: false }) }, supToken);
    expect(prefsRes.status).toBe(200);
    expect(prefsRes.body.data.sms).toBe(true);

    const histRes = await req('/profiles/me/history', { method: 'GET' }, supToken);
    expect(histRes.status).toBe(200);
    expect(Array.isArray(histRes.body.data)).toBe(true);

    // 4. Configurable Ethiopian Administrative Locations
    const locPub = await req('/locations?level=REGION');
    expect(locPub.status).toBe(200);
    expect(locPub.body.data.some((r: { name_en: string }) => r.name_en === 'Oromia')).toBe(true);

    const zoneCreate = await req(
      '/admin/locations',
      { method: 'POST', body: JSON.stringify({ level: 'ZONE', code: 'ET-OR-ES', nameEn: 'East Shewa', nameOm: 'Shawaa Bahaa', nameAm: 'ምስራቅ ሸዋ' }) },
      superToken,
    );
    expect(zoneCreate.status).toBe(201);

    // 5. Secure Change Password on a fresh user
    const pwUser = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ fullName: 'Password Check', email: 'pw.check@example.et', password: 'Password123', role: 'BUYER' }),
    });
    const pwToken = pwUser.body.data.accessToken;
    expect((await req('/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: 'Wrong123', newPassword: 'NewPassword456' }) }, pwToken)).status).toBe(401);
    expect((await req('/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: 'Password123', newPassword: 'NewPassword456' }) }, pwToken)).status).toBe(201);
  });

  it('supports Homepage Carousel CMS, Content CMS, Sponsored Ads lifecycle & counters, and Public Careers application tracking/deadlines (Phase 4)', async () => {
    const [superLogin, supLogin] = await Promise.all([
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'supplier@example.et', password: 'Supplier@1234' }) }),
    ]);
    const superToken = superLogin.body.data.accessToken;
    const supToken = supLogin.body.data.accessToken;

    // 1. Carousel CMS: create slide, reorder, verify in homepage bundle
    const slideRes = await req(
      '/admin/cms/slides',
      {
        method: 'POST',
        body: JSON.stringify({
          titleEn: 'Phase 4 Harvest Showcase',
          subtitleEn: 'Managed dynamically via CMS',
          desktopImageUrl: '/images/hero-teff-highlands.jpg',
          ctaLink: '/marketplace',
          sortOrder: 0,
          status: 'PUBLISHED',
        }),
      },
      superToken,
    );
    expect(slideRes.status).toBe(201);
    const slideId = slideRes.body.data.id;

    // Content CMS event item
    const evRes = await req(
      '/admin/cms/content',
      {
        method: 'POST',
        body: JSON.stringify({
          category: 'EVENT',
          title: 'Adama Cooperative Agronomy Field Day',
          body: 'Soil management and teff spacing workshop',
          location: 'Adama, Oromia',
          eventDate: '2026-12-28T09:00:00Z',
          status: 'PUBLISHED',
        }),
      },
      superToken,
    );
    expect(evRes.status).toBe(201);

    // 2. Sponsored Ad lifecycle (Pending -> Published -> Impression/Click counters)
    const adRes = await req(
      '/ads',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Certified NPSB Fertilizer Season Offer',
          description: 'High-grade blended fertilizer ready for regional delivery.',
          category: 'SEEDS_FERTILIZERS',
          advertiserName: 'Oromia Agro Supplies',
          destinationUrl: '/services?tab=inputs',
          expiresAt: '2027-06-01T00:00:00Z',
        }),
      },
      supToken,
    );
    expect(adRes.status).toBe(201);
    expect(adRes.body.data.status).toBe('PENDING_APPROVAL');
    const adId = adRes.body.data.id;

    // Unapproved ad must NOT appear publicly
    const bundleBefore = await req('/homepage/bundle');
    expect(bundleBefore.body.data.advertisements.some((a: { id: string }) => a.id === adId)).toBe(false);

    // Approve & publish ad
    const pubAd = await req(`/admin/ads/${adId}/review`, { method: 'PATCH', body: JSON.stringify({ status: 'PUBLISHED' }) }, superToken);
    expect(pubAd.status).toBe(200);

    const bundleAfter = await req('/homepage/bundle');
    expect(bundleAfter.status).toBe(200);
    expect(bundleAfter.body.data.slides.some((s: { id: string }) => s.id === slideId)).toBe(true);
    expect(bundleAfter.body.data.events.some((e: { id: string }) => e.id === evRes.body.data.id)).toBe(true);
    expect(bundleAfter.body.data.advertisements.some((a: { id: string }) => a.id === adId)).toBe(true);
    expect(typeof bundleAfter.body.data.stats?.activeListingsCount).toBe('number');
    expect(typeof bundleAfter.body.data.stats?.trackedMarketsCount).toBe('number');

    const supContact = await req('/support/contact', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Guest Visitor',
        contact: '+251911001122',
        topic: 'VERIFICATION',
        message: 'Need help reviewing my verification document upload.',
      }),
    });
    expect(supContact.status).toBe(201);
    expect(supContact.body.data.subject).toContain('VERIFICATION');

    expect((await req(`/ads/${adId}/view`, { method: 'POST' })).status).toBe(201);
    expect((await req(`/ads/${adId}/click`, { method: 'POST' })).status).toBe(201);
    const myAds = await req('/ads/my', { method: 'GET' }, supToken);
    expect(myAds.body.data.find((a: { id: string }) => a.id === adId).click_count).toBeGreaterThanOrEqual(1);

    // 3. Public Careers: challenge + unauthenticated apply + duplicate guard + ref tracking + edit/expire close
    const vacCreate = await req(
      '/admin/vacancies',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Regional Agronomist Phase 4',
          targetRole: 'CONSULTANT',
          description: 'Provide regional agronomy advisories and farm extension.',
          deadline: '2027-02-01',
          status: 'PUBLISHED',
        }),
      },
      superToken,
    );
    expect(vacCreate.status).toBe(201);
    const vacId = vacCreate.body.data.id;

    const chRes = await req('/careers/challenge');
    expect(chRes.status).toBe(200);
    const [aStr, , bStr] = String(chRes.body.data.question).split(' ');
    const ans = Number(aStr) + Number(bStr);

    const appSubmit = await req(`/careers/vacancies/${vacId}/applications`, {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Public Applicant Hana',
        phoneNumber: '+251911665544',
        email: 'hana.applicant@example.et',
        location: 'Hawassa, Sidama',
        education: 'MSc Agronomy',
        experienceYears: 4,
        cvSummary: 'Four years field extension in Sidama and Oromia crop systems.',
        documents: [{ kind: 'CV', url: '/api/v1/uploads/demo-cv.pdf', name: 'hana-cv.pdf' }],
        captchaToken: chRes.body.data.token,
        captchaAnswer: ans,
      }),
    });
    expect(appSubmit.status).toBe(201);
    const refCode = appSubmit.body.data.application_ref;
    expect(refCode).toMatch(/^APP-/);

    // Duplicate application blocked with 409
    const dupRes = await req(`/careers/vacancies/${vacId}/applications`, {
      method: 'POST',
      body: JSON.stringify({
        fullName: 'Public Applicant Hana',
        phoneNumber: '+251911665544',
        email: 'hana.applicant@example.et',
        education: 'MSc Agronomy',
        cvSummary: 'Duplicate attempt should be blocked.',
      }),
    });
    expect(dupRes.status).toBe(409);

    // Unauthenticated tracking by ref + matching contact succeeds; wrong contact returns 404
    const trackOk = await req(`/careers/applications/track?ref=${encodeURIComponent(refCode)}&contact=${encodeURIComponent('+251911665544')}`);
    expect(trackOk.status).toBe(200);
    expect(trackOk.body.data.application.status).toBe('SUBMITTED');
    expect((await req(`/careers/applications/track?ref=${encodeURIComponent(refCode)}&contact=wrong@example.et`)).status).toBe(404);

    // Past deadline auto-closes vacancy
    expect((await req(`/admin/vacancies/${vacId}`, { method: 'PATCH', body: JSON.stringify({ deadline: '2020-01-01' }) }, superToken)).status).toBe(200);
    const openAfterClose = await req('/careers/vacancies');
    expect(openAfterClose.body.data.some((v: { id: string }) => v.id === vacId)).toBe(false);
  });

  it('supports Phase 5 stakeholder portals, Public Q&A, Feedback, Refunds, Reviews, Officer Work Queue & Reports CSV', async () => {
    const farmerToken = (await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }) })).body.data.accessToken as string;
    const buyerToken = (await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }) })).body.data.accessToken as string;
    const supplierToken = (await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'supplier@example.et', password: 'Supplier@1234' }) })).body.data.accessToken as string;
    const expertLogin5 = (await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'expert@example.et', password: 'Expert@1234' }) })).body.data.accessToken as string;
    const expertSw5 = await req('/auth/switch-workspace', { method: 'POST', body: JSON.stringify({ role: 'CONSULTANT' }) }, expertLogin5);
    const expertToken = (expertSw5.status === 200 ? expertSw5.body.data.accessToken : expertLogin5) as string;
    const superToken = (await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }) })).body.data.accessToken as string;

    // 1. Public Agricultural Q&A + Verified Consultant Answer + Accepted Answer Isolation
    const qRes = await req(
      '/qa/questions',
      {
        method: 'POST',
        body: JSON.stringify({
          category: 'PESTS_DISEASES',
          title: 'Yellow rust spotting on highland wheat',
          body: 'Noticing orange-yellow stripes across Flag leaves in Arsi Highland plot.',
          region: 'Oromia',
        }),
      },
      farmerToken,
    );
    expect(qRes.status).toBe(201);
    const qId = qRes.body.data.id as string;

    const ansRes = await req(
      `/qa/questions/${qId}/answers`,
      { method: 'POST', body: JSON.stringify({ body: 'Inspect leaf undersides for rust pustules and apply approved triazole fungicide early.' }) },
      expertToken,
    );
    expect(ansRes.status).toBe(201);
    expect(ansRes.body.data.is_consultant).toBe(true);
    const ansId = ansRes.body.data.id as string;

    // Non-author cannot accept answer
    const badAccept = await req(`/qa/questions/${qId}/answers/${ansId}/accept`, { method: 'POST' }, buyerToken);
    expect(badAccept.status).toBe(403);

    // Author accepts consultant answer
    const okAccept = await req(`/qa/questions/${qId}/answers/${ansId}/accept`, { method: 'POST' }, farmerToken);
    expect(okAccept.status).toBe(201);
    const qDetail = await req(`/qa/questions/${qId}`);
    expect(qDetail.status).toBe(200);
    expect(qDetail.body.data.question.accepted_answer_id).toBe(ansId);

    // 2. Listing Edit + Pause + Republish + Sold + Multi-Image Support
    const catsRes = await req('/categories');
    const categoryId = catsRes.body.data[0].id as string;
    const createdList = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          productName: 'Stage-5 Organic Sesame',
          categoryId,
          cropCode: 'SESAME',
          description: 'Humera grade A white sesame',
          quantity: 12,
          unit: 'quintal',
          pricePerUnit: 9200,
          location: 'Humera',
          status: 'ACTIVE',
          images: ['/images/hero-teff-highlands.jpg'],
        }),
      },
      farmerToken,
    );
    expect(createdList.status).toBe(201);
    const lId = createdList.body.data.id as string;

    const pauseRes = await req(`/listings/${lId}`, { method: 'PATCH', body: JSON.stringify({ status: 'PAUSED', pricePerUnit: 9400 }) }, farmerToken);
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.data.status).toBe('PAUSED');

    const repRes = await req(`/listings/${lId}`, { method: 'PATCH', body: JSON.stringify({ status: 'PUBLISHED', images: ['/images/hero-teff-highlands.jpg', '/images/hero-coffee-harvest.jpg'] }) }, farmerToken);
    expect(repRes.status).toBe(200);
    expect(repRes.body.data.status).toBe('PUBLISHED');

    // Sorted & verified-only marketplace discovery
    const sortedMarket = await req('/listings?sortBy=PRICE_DESC&verifiedOnly=true&limit=10');
    expect(sortedMarket.status).toBe(200);

    // Supplier input product Pause & Edit
    const supProd = await req(
      '/input-products',
      { method: 'POST', body: JSON.stringify({ name: 'NPK Blend Seed Booster', category: 'FERTILIZER', description: 'Balanced blend', price: 4100, stockQuantity: 20, unit: 'quintal' }) },
      supplierToken,
    );
    expect(supProd.status).toBe(201);
    const supPause = await req(`/input-products/${supProd.body.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'PAUSED' }) }, supplierToken);
    expect(supPause.status).toBe(200);
    expect(supPause.body.data.status).toBe('PAUSED');

    // 3. Feedback & Private Internal Complaint Notes Isolation
    const fbRes = await req(
      '/feedback',
      { method: 'POST', body: JSON.stringify({ category: 'MARKETPLACE', rating: 5, subject: 'Fast settlement UI', message: 'Clear pricing and easy bank payout verification.' }) },
      buyerToken,
    );
    expect(fbRes.status).toBe(201);
    expect((await req('/admin/feedback', {}, superToken)).status).toBe(200);
    expect((await req(`/admin/feedback/${fbRes.body.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'REVIEWED', staffResponse: 'Thank you!' }) }, superToken)).status).toBe(200);

    const cmpRes = await req(
      '/complaints',
      { method: 'POST', body: JSON.stringify({ targetType: 'ORDER', targetId: lId, reason: 'Late vehicle arrival', details: 'Delayed by 4 hours.' }) },
      buyerToken,
    );
    expect(cmpRes.status).toBe(201);
    await req(
      `/admin/complaints/${cmpRes.body.data.id}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'RESOLVED', resolutionNote: 'Partial transport adjustment agreed.', internalNotes: 'CONFIDENTIAL_STAFF_ONLY_NOTE_XYZ' }) },
      superToken,
    );
    const myCmps = await req('/complaints/me', {}, buyerToken);
    expect(myCmps.status).toBe(200);
    expect(JSON.stringify(myCmps.body.data)).not.toContain('CONFIDENTIAL_STAFF_ONLY_NOTE_XYZ');

    // 4. Refund Request -> Finance Processed & Buyer Review
    const ordRes = await req(
      '/orders',
      { method: 'POST', body: JSON.stringify({ listingId: lId, quantity: 2, deliveryLocation: 'Addis Ababa' }) },
      buyerToken,
    );
    expect(ordRes.status).toBe(201);
    const ordId = ordRes.body.data.id as string;

    const refReq = await req(
      `/orders/${ordId}/refunds`,
      { method: 'POST', body: JSON.stringify({ amount: 500, reason: 'Packaging tear compensation agreed by both parties' }) },
      buyerToken,
    );
    expect(refReq.status).toBe(201);

    // Non-participant/unrelated farmer cannot view or request refund on another order -> 403
    expect((await req(`/orders/${ordId}/refunds`, { method: 'POST', body: JSON.stringify({ amount: 100, reason: 'Unauthorized attempt' }) }, supplierToken)).status).toBe(403);

    const refProcess = await req(
      `/admin/refunds/${refReq.body.data.id}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'PROCESSED', decisionNote: 'Refund settled via bank transfer' }) },
      superToken,
    );
    expect(refProcess.status).toBe(200);
    expect(refProcess.body.data.status).toBe('PROCESSED');

    const revRes = await req(
      '/reviews',
      { method: 'POST', body: JSON.stringify({ targetType: 'ORDER', targetId: ordId, orderId: ordId, rating: 5, comment: 'High quality Humera sesame.' }) },
      buyerToken,
    );
    expect(revRes.status).toBe(201);
    expect((await req(`/reviews?targetType=ORDER&targetId=${ordId}`)).body.data.length).toBeGreaterThanOrEqual(1);

    // 5. Officer Work Queue, Analytics Reports & CSV Export + Transport Assignments endpoint
    const wq = await req('/admin/work-queue', {}, superToken);
    expect(wq.status).toBe(200);
    expect(Array.isArray(wq.body.data.items)).toBe(true);

    const rep = await req('/admin/reports', {}, superToken);
    expect(rep.status).toBe(200);
    expect(Array.isArray(rep.body.data.ordersByStatus)).toBe(true);

    // Farmer must be blocked from reports & CSV export
    expect((await req('/admin/reports', {}, farmerToken)).status).toBe(403);
    expect((await req('/admin/reports/export?section=orders', {}, farmerToken)).status).toBe(403);

    // 6. Edit Profile bio & separated Input Purchase Payment vs Delivery Arrangement
    const bioRes = await req('/profiles/me', { method: 'PATCH', body: JSON.stringify({ bio: 'Teff & pulse producer in East Shewa.' }) }, farmerToken);
    expect(bioRes.status).toBe(200);
    expect(bioRes.body.data.user.bio).toBe('Teff & pulse producer in East Shewa.');

    const pubProd = await req(
      '/input-products',
      { method: 'POST', body: JSON.stringify({ name: 'Urea Certified 50kg', category: 'FERTILIZER', description: 'Granular urea', price: 3200, stockQuantity: 10, unit: 'quintal' }) },
      supplierToken,
    );
    const inpOrd = await req(
      '/input-orders',
      { method: 'POST', body: JSON.stringify({ inputProductId: pubProd.body.data.id, quantity: 2, deliveryLocation: 'Bishoftu' }) },
      farmerToken,
    );
    expect(inpOrd.status).toBe(201);
    const inpOrdId = inpOrd.body.data.id as string;

    // Buyer pays separately & arranges pickup independently; Supplier still confirms payment independently
    const buyerDeliv = await req(
      `/input-orders/${inpOrdId}/status`,
      { method: 'PATCH', body: JSON.stringify({ deliveryArrangementType: 'BUYER_ARRANGED', transportationPayer: 'BUYER_PAYS', transportCostEtb: 450 }) },
      farmerToken,
    );
    expect(buyerDeliv.status).toBe(200);
    expect(buyerDeliv.body.data.delivery_arrangement_type).toBe('BUYER_ARRANGED');
    expect(buyerDeliv.body.data.payment_status).toBe('PENDING');

    const buyerPay = await req(
      `/input-orders/${inpOrdId}/status`,
      { method: 'PATCH', body: JSON.stringify({ paymentReference: 'CBE-INP-9921' }) },
      farmerToken,
    );
    expect(buyerPay.status).toBe(200);
    expect(buyerPay.body.data.payment_status).toBe('SUBMITTED');

    // 7. Separated Transport/Delivery Payment & Deliverer Verification + Input Delivery Proof
    const arrRes = await req(
      `/orders/${ordId}/delivery-arrangements`,
      {
        method: 'POST',
        body: JSON.stringify({
          arrangementType: 'FARMER_ARRANGED',
          transportationPayer: 'BUYER_PAYS',
          costInclusionType: 'SEPARATE',
          transportCostEtb: 850,
          additionalChargesEtb: 0,
          agreedPickupLocation: 'Adaa Farm Gate',
          agreedDeliveryLocation: 'Addis Ababa',
          vehicleInfo: 'Isuzu FSR',
        }),
      },
      farmerToken,
    );
    expect(arrRes.status).toBe(201);
    const arrId = arrRes.body.data.id as string;

    const tpSubmit = await req(
      `/deliveries/${arrId}/transport-payment`,
      { method: 'POST', body: JSON.stringify({ method: 'MOBILE_MONEY_REF', reference: 'TELEBIRR-DELIV-77', receiptUrl: '/api/v1/uploads/demo-deliv.jpg' }) },
      buyerToken,
    );
    expect(tpSubmit.status).toBe(201);
    expect(tpSubmit.body.data.transport_payment_status).toBe('SUBMITTED');

    // Buyer (payer) must NOT self-verify transport payment -> 403
    const selfVerifyTp = await req(
      `/deliveries/${arrId}/transport-payment/verify`,
      { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) },
      buyerToken,
    );
    expect(selfVerifyTp.status).toBe(403);

    // Farmer (deliverer for FARMER_ARRANGED) verifies delivery payment
    const farmerVerifyTp = await req(
      `/deliveries/${arrId}/transport-payment/verify`,
      { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) },
      farmerToken,
    );
    expect(farmerVerifyTp.status).toBe(200);
    expect(farmerVerifyTp.body.data.transport_payment_status).toBe('VERIFIED');

    // Input order delivery proof & transport payment verification
    const inpTp = await req(
      `/input-orders/${inpOrdId}/status`,
      { method: 'PATCH', body: JSON.stringify({ transportPaymentRef: 'INP-DELIV-55', transportReceiptUrl: '/api/v1/uploads/inp-deliv.jpg' }) },
      farmerToken,
    );
    expect(inpTp.status).toBe(200);
    expect(inpTp.body.data.transport_payment_status).toBe('SUBMITTED');

    const supVerifyInpTp = await req(
      `/input-orders/${inpOrdId}/status`,
      { method: 'PATCH', body: JSON.stringify({ transportPaymentStatus: 'VERIFIED', deliveryEvidenceUrl: '/api/v1/uploads/inp-proof.jpg' }) },
      supplierToken,
    );
    expect(supVerifyInpTp.status).toBe(200);
    expect(supVerifyInpTp.body.data.transport_payment_status).toBe('VERIFIED');
    expect(supVerifyInpTp.body.data.delivery_evidence_url).toBe('/api/v1/uploads/inp-proof.jpg');

    // 8. Asset Photos, Machinery Maintenance, Service Payment Verification & Complaint Evidence
    const machToken = (
      await req('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Ethio Tractor Hub',
          phoneNumber: `+251955${String(Date.now()).slice(-6)}`,
          password: 'Machinery@1234',
          role: 'MACHINERY_PROVIDER',
          preferredLanguage: 'en',
        }),
      })
    ).body.data.accessToken as string;

    const eqRes = await req(
      '/machinery',
      {
        method: 'POST',
        body: JSON.stringify({
          equipmentName: 'John Deere 110HP',
          equipmentType: 'TRACTOR',
          specifications: '110 HP 4WD',
          location: 'Adama',
          dailyRateEtb: 4800,
          imageUrl: '/api/v1/uploads/tractor.jpg',
        }),
      },
      machToken,
    );
    expect(eqRes.status).toBe(201);
    expect(eqRes.body.data.image_url).toBe('/api/v1/uploads/tractor.jpg');
    const eqId = eqRes.body.data.id as string;

    const maintRes = await req(
      `/machinery/${eqId}`,
      { method: 'PATCH', body: JSON.stringify({ maintenanceStatus: 'MAINTENANCE', maintenanceNotes: 'Hydraulic oil service', lastMaintenanceDate: '2026-12-10' }) },
      machToken,
    );
    expect(maintRes.status).toBe(200);
    expect(maintRes.body.data.maintenance_status).toBe('MAINTENANCE');

    // Booking while in MAINTENANCE is blocked; return to OPERATIONAL then book
    expect(
      (
        await req(
          `/machinery/${eqId}/bookings`,
          { method: 'POST', body: JSON.stringify({ daysCount: 2, startDate: '2026-12-22', location: 'Adaa' }) },
          farmerToken,
        )
      ).status,
    ).toBe(400);

    await req(
      `/machinery/${eqId}`,
      { method: 'PATCH', body: JSON.stringify({ maintenanceStatus: 'OPERATIONAL' }) },
      machToken,
    );

    const machBookRes = await req(
      `/machinery/${eqId}/bookings`,
      { method: 'POST', body: JSON.stringify({ daysCount: 2, startDate: '2026-12-22', location: 'Adaa' }) },
      farmerToken,
    );
    expect(machBookRes.status).toBe(201);
    const mbId = machBookRes.body.data.id as string;

    const mbConfirm = await req(
      `/machinery/bookings/${mbId}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'CONFIRMED' }) },
      machToken,
    );
    expect(mbConfirm.status).toBe(200);

    const mbPay = await req(
      `/machinery/bookings/${mbId}/payment`,
      { method: 'POST', body: JSON.stringify({ paymentRef: 'MACH-PAY-101', receiptUrl: '/api/v1/uploads/mach-rec.jpg' }) },
      farmerToken,
    );
    expect(mbPay.status).toBe(201);
    expect(mbPay.body.data.payment_status).toBe('SUBMITTED');

    const mbVerify = await req(
      `/machinery/bookings/${mbId}/payment/verify`,
      { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) },
      machToken,
    );
    expect(mbVerify.status).toBe(200);
    expect(mbVerify.body.data.payment_status).toBe('VERIFIED');

    const compEv = await req(
      '/complaints',
      {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'ORDER',
          targetId: ordId,
          reason: 'Sack weight discrepancy',
          details: 'Attached scale photo showing 47kg instead of 50kg.',
          evidenceUrl: '/api/v1/uploads/scale-proof.jpg',
        }),
      },
      buyerToken,
    );
    expect(compEv.status).toBe(201);
    expect(compEv.body.data.evidence_url).toBe('/api/v1/uploads/scale-proof.jpg');
    const admComps = await req('/admin/complaints', {}, superToken);
    expect(admComps.status).toBe(200);
    expect(admComps.body.data.some((c: { id: string; evidence_url?: string }) => c.id === compEv.body.data.id && c.evidence_url === '/api/v1/uploads/scale-proof.jpg')).toBe(true);
  }, 15000);

  it('validates Notifications unread/paged/delete, Dependent Locations, Auth Cookies on Consultation Attachments, Machinery Service CONFIRMED & Warehouse Overbooking Guards (Audit Fixes)', async () => {
    const farmerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }),
    });
    const farmerToken = farmerLogin.body.data.accessToken as string;
    const setCookies =
      typeof farmerLogin.headers.getSetCookie === 'function'
        ? farmerLogin.headers.getSetCookie()
        : [farmerLogin.headers.get('set-cookie') || ''];
    const accessCookie = setCookies.find((c: string) => c.startsWith('access_token=')) || '';
    expect(accessCookie).toContain('access_token=');

    // Upload a consultation attachment as farmer and verify BOTH farmer and expert can read it via access_token cookie!
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
    const formConsult = new FormData();
    formConsult.append('purpose', 'CONSULTATION_ATTACHMENT');
    formConsult.append('file', new Blob([validPng], { type: 'image/png' }), 'leaf-spot.png');
    const upConsultRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${farmerToken}` },
      body: formConsult,
    });
    const upConsultJson = await upConsultRes.json();
    expect(upConsultRes.status).toBe(201);
    const expertsList = await req('/experts');
    expect(expertsList.status).toBe(200);
    const expertId = expertsList.body.data[0].id as string;
    const newConsult = await req(
      '/consultations',
      {
        method: 'POST',
        body: JSON.stringify({
          expertId,
          subject: 'Leaf Spot Inspection',
          description: 'Please check the uploaded leaf spot photo.',
          attachmentUrl: upConsultJson.data.url,
        }),
      },
      farmerToken,
    );
    expect(newConsult.status).toBe(201);
    const expertLogin = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'expert@example.et', password: 'Expert@1234' }) });
    const expertCookie =
      (typeof expertLogin.headers.getSetCookie === 'function' ? expertLogin.headers.getSetCookie() : []).find((c: string) =>
        c.startsWith('access_token='),
      ) || '';
    // Both farmer and assigned consultant can read the attachment using ONLY the browser cookie (simulating <img> / <a> reopen!)
    const fRead = await fetch(`${baseUrl}${upConsultJson.data.url}`, { headers: { Cookie: accessCookie.split(';')[0] } });
    expect(fRead.status).toBe(200);
    const eRead = await fetch(`${baseUrl}${upConsultJson.data.url}`, { headers: { Cookie: expertCookie.split(';')[0] } });
    expect(eRead.status).toBe(200);

    // 1. Notifications unread-count, pagination, mark-read, delete, and 404 isolation
    const uc1 = await req('/notifications/unread-count', {}, farmerToken);
    expect(uc1.status).toBe(200);
    expect(typeof uc1.body.data.unreadCount).toBe('number');

    const paged = await req('/notifications/paged?limit=5&offset=0', {}, farmerToken);
    expect(paged.status).toBe(200);
    expect(Array.isArray(paged.body.data.items)).toBe(true);

    if (paged.body.data.items.length > 0) {
      const firstNotifId = paged.body.data.items[0].id as string;
      const buyerLogin = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }) });
      const buyerToken = buyerLogin.body.data.accessToken as string;
      // Another user cannot mark or delete farmer's notification
      expect((await req(`/notifications/${firstNotifId}/read`, { method: 'PATCH' }, buyerToken)).status).toBe(404);
      expect((await req(`/notifications/${firstNotifId}`, { method: 'DELETE' }, buyerToken)).status).toBe(404);
      // Farmer can mark read and delete
      expect((await req(`/notifications/${firstNotifId}/read`, { method: 'PATCH' }, farmerToken)).status).toBe(200);
      expect((await req(`/notifications/${firstNotifId}`, { method: 'DELETE' }, farmerToken)).status).toBe(200);
    }

    // 2. Dependent Ethiopian Administrative Locations hierarchy (Region -> Zone -> Woreda -> Kebele)
    const regionsRes = await req('/locations?level=REGION');
    expect(regionsRes.status).toBe(200);
    const oromia = regionsRes.body.data.find((r: { code: string }) => r.code === 'ET-OR');
    expect(oromia).toBeTruthy();
    const zonesRes = await req(`/locations?level=ZONE&parentId=${oromia.id}`);
    expect(zonesRes.status).toBe(200);
    expect(zonesRes.body.data.some((z: { name_en: string }) => z.name_en === 'East Shewa')).toBe(true);
    const eastShewa = zonesRes.body.data.find((z: { name_en: string }) => z.name_en === 'East Shewa');
    const woredasRes = await req(`/locations?level=WOREDA&parentId=${eastShewa.id}`);
    expect(woredasRes.status).toBe(200);
    expect(woredasRes.body.data.some((w: { name_en: string }) => w.name_en === "Ada'a" || w.name_en === 'Adaa')).toBe(true);

    // 3. Warehouse overbooking guard (FOR UPDATE transaction) + VEHICLE_IMAGE/WAREHOUSE_IMAGE upload constraint
    const whLogin = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'warehouse@example.et', password: 'Warehouse@1234' }) });
    const whToken = whLogin.body.data.accessToken as string;
    const whCreate = await req(
      '/warehouses',
      {
        method: 'POST',
        body: JSON.stringify({
          facilityName: 'Bishoftu Audit Silo',
          location: 'Oromia / East Shewa / Adaa',
          totalCapacityTons: 10,
          feePerTonMonthEtb: 400,
        }),
      },
      whToken,
    );
    expect(whCreate.status).toBe(201);
    const whId = whCreate.body.data.id as string;
    const b1 = await req(`/warehouses/${whId}/bookings`, { method: 'POST', body: JSON.stringify({ productName: 'Teff', quantityTons: 8, monthsCount: 2 }) }, farmerToken);
    const b2 = await req(`/warehouses/${whId}/bookings`, { method: 'POST', body: JSON.stringify({ productName: 'Wheat', quantityTons: 8, monthsCount: 2 }) }, farmerToken);
    expect(b1.status).toBe(201);
    expect(b2.status).toBe(201);
    expect((await req(`/warehouses/bookings/${b1.body.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED' }) }, whToken)).status).toBe(200);
    // Second 8-ton approval must fail with 409 CAPACITY_EXCEEDED because only 2 tons remain!
    expect((await req(`/warehouses/bookings/${b2.body.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'APPROVED' }) }, whToken)).status).toBe(409);

    // 4. Machinery Service mode + CONFIRMED status transition (previously crashed with 500 CHECK error)
    const machLogin = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'machinery@example.et', password: 'Machinery@1234' }) });
    const machToken = machLogin.body.data.accessToken as string;
    const svcEq = await req(
      '/machinery',
      {
        method: 'POST',
        body: JSON.stringify({
          equipmentName: 'Combine Harvester Service',
          equipmentType: 'HARVESTER',
          serviceMode: 'SERVICE',
          serviceType: 'HARVESTING',
          pricingUnit: 'PER_HECTARE',
          operatorIncluded: true,
          fuelResponsibility: 'PROVIDER',
          serviceAreas: 'East Shewa',
          location: 'Adaa',
          dailyRateEtb: 4200,
        }),
      },
      machToken,
    );
    expect(svcEq.status).toBe(201);
    const svcBook = await req(
      `/machinery/${svcEq.body.data.id}/bookings`,
      { method: 'POST', body: JSON.stringify({ startDate: '2026-12-28', bookingMode: 'SERVICE', landSizeHectares: 3, location: 'Ude Denkaka' }) },
      farmerToken,
    );
    expect(svcBook.status).toBe(201);
    expect(Number(svcBook.body.data.total_estimated_etb)).toBe(12600);
    const confirmSvc = await req(
      `/machinery/bookings/${svcBook.body.data.id}`,
      { method: 'PATCH', body: JSON.stringify({ status: 'CONFIRMED' }) },
      machToken,
    );
    expect(confirmSvc.status).toBe(200);
    expect(confirmSvc.body.data.status).toBe('CONFIRMED');
  }, 15000);

  it('supports Simplified Payment Account Selection, Receipt-Pending Rule, and Direct 3-Choice Transport for Buyer-Farmer & Farmer-Supplier orders', async () => {
    const login = async (identifier: string, password: string) => {
      const r = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
      expect([200, 201]).toContain(r.status);
      return r.body.data.accessToken as string;
    };
    const farmerToken = await login('abebe.farmer@example.et', 'Farmer@1234');
    const buyerToken = await login('tigist.buyer@example.et', 'Buyer@1234');
    const supToken = await login('supplier@example.et', 'Supplier@1234');

    // Fetch existing listings & transport services
    const [catsRes, transportRes] = await Promise.all([
      req('/categories'),
      req('/transport'),
    ]);
    expect(catsRes.status).toBe(200);
    expect(transportRes.status).toBe(200);
    const createdListing = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          productName: 'Magna White Teff (Simplified Test)',
          categoryId: catsRes.body.data[0].id,
          cropCode: 'TEFF',
          description: 'Fresh harvest for simplified payment & transport test',
          quantity: 10,
          unit: 'quintal',
          pricePerUnit: 8200,
          location: 'Oromia / Adaa',
          status: 'ACTIVE',
        }),
      },
      farmerToken,
    );
    expect(createdListing.status).toBe(201);
    const listing = createdListing.body.data;
    const transportSvc = transportRes.body.data[0];

    // 1. Farmer creates a bank account (no branch field)
    const farmerBank = await req(
      '/bank-accounts',
      {
        method: 'POST',
        body: JSON.stringify({
          accountHolderName: 'Abebe Kebede',
          bankName: 'Telebirr',
          accountNumber: '0911000001',
          accountType: 'MOBILE_WALLET',
          isDefault: true,
        }),
      },
      farmerToken,
    );
    expect(farmerBank.status).toBe(201);

    // 2. Buyer creates order -> Farmer accepts
    const orderRes = await req(
      '/orders',
      { method: 'POST', body: JSON.stringify({ listingId: listing.id, quantity: 1, deliveryLocation: 'Adama Market' }) },
      buyerToken,
    );
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.id;

    expect((await req(`/orders/${orderId}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'ACCEPTED' }) }, farmerToken)).status).toBe(200);

    // 3. Farmer selects payout account for this order
    const selAcc = await req(
      `/orders/${orderId}/payment-account`,
      { method: 'PATCH', body: JSON.stringify({ bankAccountId: farmerBank.body.data.id }) },
      farmerToken,
    );
    expect(selAcc.status).toBe(200);
    expect(selAcc.body.data.selected_bank_name).toBe('Telebirr');

    // Buyer sees selected account details (full account number since ACCEPTED)
    const buyerView = await req(`/orders/${orderId}`, {}, buyerToken);
    expect(buyerView.body.data.selected_bank_name).toBe('Telebirr');
    expect(buyerView.body.data.selected_account_number).toBe('0911000001');

    // 4. Buyer uploading receipt MUST NEVER mark order PAID (stays SUBMITTED)
    const paySub = await req(
      `/orders/${orderId}/payments`,
      { method: 'POST', body: JSON.stringify({ provider: 'TELEBIRR', amount: Number(buyerView.body.data.total_amount), providerReference: 'TX-SIMP-001', receiptUrl: '/api/v1/uploads/test-receipt.jpg' }) },
      buyerToken,
    );
    expect(paySub.status).toBe(201);
    const afterSub = await req(`/orders/${orderId}`, {}, buyerToken);
    expect(afterSub.body.data.payment_status).toBe('SUBMITTED');

    // Buyer cannot spoof PAID via PATCH /orders/:id/status
    const spoofPaid = await req(`/orders/${orderId}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'PAID' }) }, buyerToken);
    expect(spoofPaid.status).toBe(403);

    // 5. Farmer verifies payment -> becomes PAID
    const verPay = await req(
      `/payments/${paySub.body.data.id}/confirm`,
      { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED', note: 'Received' }) },
      farmerToken,
    );
    expect(verPay.status).toBe(200);
    expect((await req(`/orders/${orderId}`, {}, buyerToken)).body.data.payment_status).toBe('PAID');

    // 6. All 3 transport choices accept immediately without negotiation loop
    const buyCollect = await req(
      `/orders/${orderId}/delivery-arrangements`,
      { method: 'POST', body: JSON.stringify({ arrangementType: 'BUYER_ARRANGED', agreedDeliveryLocation: 'Adama' }) },
      buyerToken,
    );
    expect(buyCollect.status).toBe(201);
    expect(buyCollect.body.data.agreement_status).toBe('ACCEPTED');
    expect(buyCollect.body.data.delivery_status).toBe('AWAITING_PICKUP');

    const provChoice = await req(
      `/orders/${orderId}/delivery-arrangements`,
      {
        method: 'POST',
        body: JSON.stringify({
          arrangementType: 'PLATFORM_ASSISTED',
          transportationPayer: 'BUYER_PAYS',
          selectedTransportServiceId: transportSvc.id,
        }),
      },
      buyerToken,
    );
    expect(provChoice.status).toBe(201);
    expect(provChoice.body.data.agreement_status).toBe('ACCEPTED');
    expect(provChoice.body.data.delivery_status).toBe('PROVIDER_SELECTED');
    expect(provChoice.body.data.selected_transport_provider_name).toBeTruthy();

    // 7. Farmer-to-Supplier input order: select account + receipt stays SUBMITTED + direct provider pick + verify PAID
    const supBank = await req(
      '/bank-accounts',
      {
        method: 'POST',
        body: JSON.stringify({ accountHolderName: 'GreenInputs PLC', bankName: 'Commercial Bank of Ethiopia (CBE)', accountNumber: '1000998877665', accountType: 'BUSINESS' }),
      },
      supToken,
    );
    expect(supBank.status).toBe(201);

    const inpList = await req('/input-products');
    const inpOrd = await req(
      '/input-orders',
      { method: 'POST', body: JSON.stringify({ inputProductId: inpList.body.data[0].id, quantity: 1, deliveryLocation: 'Bishoftu' }) },
      farmerToken,
    );
    expect(inpOrd.status).toBe(201);
    const ioId = inpOrd.body.data.id;

    expect((await req(`/input-orders/${ioId}/status`, { method: 'PATCH', body: JSON.stringify({ selectedBankAccountId: supBank.body.data.id }) }, supToken)).status).toBe(200);
    const ioReceipt = await req(`/input-orders/${ioId}/status`, { method: 'PATCH', body: JSON.stringify({ paymentReference: 'INP-REC-01' }) }, farmerToken);
    expect(ioReceipt.status).toBe(200);
    expect(ioReceipt.body.data.payment_status).toBe('SUBMITTED');

    const ioProv = await req(
      `/input-orders/${ioId}/status`,
      { method: 'PATCH', body: JSON.stringify({ deliveryArrangementType: 'PLATFORM_ASSISTED', transportServiceId: transportSvc.id, transportationPayer: 'BUYER_PAYS' }) },
      farmerToken,
    );
    expect(ioProv.status).toBe(200);
    expect(ioProv.body.data.transport_provider_name).toBeTruthy();

    const ioVer = await req(`/input-orders/${ioId}/status`, { method: 'PATCH', body: JSON.stringify({ paymentStatus: 'PAID' }) }, supToken);
    expect(ioVer.status).toBe(200);
    expect(ioVer.body.data.payment_status).toBe('PAID');
  }, 15000);

  it('supports Method A Published Route Prices, Method B Unregistered Route Quotations, Capacity Guards & Independent Transport Payments', async () => {
    const login = async (identifier: string, password: string) => {
      const r = await req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
      expect([200, 201]).toContain(r.status);
      return r.body.data.accessToken as string;
    };
    const farmerToken = await login('abebe.farmer@example.et', 'Farmer@1234');
    const buyerToken = await login('tigist.buyer@example.et', 'Buyer@1234');
    const transToken = await login('transport@example.et', 'Transport@1234');

    const [catsRes, myVehRes] = await Promise.all([
      req('/categories'),
      req('/transport/my', {}, transToken),
    ]);
    expect(myVehRes.status).toBe(200);
    const veh = myVehRes.body.data[0];

    // 1. Provider publishes a fixed route price (Method A)
    const rpRes = await req(
      '/transport/route-prices',
      {
        method: 'POST',
        body: JSON.stringify({
          transportServiceId: veh.id,
          pickupArea: 'Adaa',
          destinationArea: 'Hawassa',
          priceEtb: 3200,
        }),
      },
      transToken,
    );
    expect(rpRes.status).toBe(201);
    const rpId = rpRes.body.data.id as string;

    const searchRp = await req('/transport/route-prices?pickup=Adaa&destination=Hawassa&minCapacity=5');
    expect(searchRp.status).toBe(200);
    expect(searchRp.body.data.some((r: { id: string; price_etb: string }) => r.id === rpId && Number(r.price_etb) === 3200)).toBe(true);

    // 2. Farmer creates listing, Buyer orders, Farmer accepts
    const listRes = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          productName: 'Teff Export Lot',
          categoryId: catsRes.body.data[0].id,
          cropCode: 'TEFF',
          description: 'Route pricing test lot',
          quantity: 10,
          unit: 'quintal',
          pricePerUnit: 8000,
          location: 'Adaa',
          status: 'ACTIVE',
        }),
      },
      farmerToken,
    );
    expect(listRes.status).toBe(201);

    const ordRes = await req(
      '/orders',
      { method: 'POST', body: JSON.stringify({ listingId: listRes.body.data.id, quantity: 5, deliveryLocation: 'Hawassa' }) },
      buyerToken,
    );
    expect(ordRes.status).toBe(201);
    const orderId = ordRes.body.data.id as string;
    expect((await req(`/orders/${orderId}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'ACCEPTED' }) }, farmerToken)).status).toBe(200);

    // 3. Capacity check rejects cargo heavier than vehicle capacity
    const overCap = await req(
      `/orders/${orderId}/delivery-arrangements`,
      {
        method: 'POST',
        body: JSON.stringify({
          arrangementType: 'PLATFORM_ASSISTED',
          transportationPayer: 'BUYER_PAYS',
          agreedDeliveryLocation: 'Hawassa',
          cargoWeightQuintals: Number(veh.capacity_quintals) + 500,
          publishedRoutePriceId: rpId,
        }),
      },
      buyerToken,
    );
    expect(overCap.status).toBe(400);

    // 4. Method A selection locks published price (3200 ETB) and assigns provider
    const methodA = await req(
      `/orders/${orderId}/delivery-arrangements`,
      {
        method: 'POST',
        body: JSON.stringify({
          arrangementType: 'PLATFORM_ASSISTED',
          transportationPayer: 'BUYER_PAYS',
          agreedDeliveryLocation: 'Hawassa',
          cargoWeightQuintals: 5,
          handlingNotes: 'Keep dry',
          publishedRoutePriceId: rpId,
        }),
      },
      buyerToken,
    );
    expect(methodA.status).toBe(201);
    expect(Number(methodA.body.data.transport_cost_etb)).toBe(3200);
    expect(methodA.body.data.delivery_status).toBe('BOOKING_CONFIRMED');

    const myAssign = await req('/deliveries/my-assignments', {}, transToken);
    expect(myAssign.status).toBe(200);
    expect(myAssign.body.data.some((a: { arrangement_id: string }) => a.arrangement_id === methodA.body.data.id)).toBe(true);

    // 5. Buyer submits independent transport payment (does NOT change product payment_status)
    const tpSub = await req(
      `/deliveries/${methodA.body.data.id}/transport-payment`,
      { method: 'POST', body: JSON.stringify({ method: 'TELEBIRR', reference: 'TP-METH-A-01' }) },
      buyerToken,
    );
    expect(tpSub.status).toBe(201);
    expect(tpSub.body.data.transport_payment_status).toBe('SUBMITTED');
    expect((await req(`/orders/${orderId}`, {}, buyerToken)).body.data.payment_status).toBe('UNPAID');

    const tpVer = await req(
      `/deliveries/${methodA.body.data.id}/transport-payment/verify`,
      { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) },
      transToken,
    );
    expect(tpVer.status).toBe(200);
    expect(tpVer.body.data.transport_payment_status).toBe('VERIFIED');
  }, 15000);

  it('enforces 10-char feedback validation, structured split-payment auto-advance, farmer handover, and 4-digit delivery OTP (Part 1 & Part 2)', async () => {
    const [buyerLogin, farmerLogin, transLogin] = await Promise.all([
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'tigist.buyer@example.et', password: 'Buyer@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'transport@example.et', password: 'Transport@1234' }) }),
    ]);
    const buyerToken = buyerLogin.body.data.accessToken;
    const farmerToken = farmerLogin.body.data.accessToken;
    const transToken = transLogin.body.data.accessToken;

    // 1. Feedback min 10 chars + SERVICE/UX categories
    const shortFb = await req(
      '/feedback',
      { method: 'POST', body: JSON.stringify({ category: 'UX', rating: 5, subject: 'Short', message: 'too short' }) },
      buyerToken,
    );
    expect(shortFb.status).toBe(400);

    const validFb = await req(
      '/feedback',
      {
        method: 'POST',
        body: JSON.stringify({ category: 'SERVICE', rating: 5, subject: 'Great Split Payment', message: 'Clear Card A and Card B flow works smoothly.' }),
      },
      buyerToken,
    );
    expect(validFb.status).toBe(201);
    expect(validFb.body.data.category).toBe('SERVICE');

    // 2. Create order -> verify 4-digit OTP privacy (Buyer sees it, Farmer does not)
    const cats = await req('/categories');
    const cereals = cats.body.data.find((c: { code: string }) => c.code === 'CEREALS');
    const lRes = await req(
      '/listings',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: cereals.id,
          cropCode: 'TEFF',
          productName: 'Split Fulfillment Teff',
          quantity: 5,
          unit: 'quintal',
          pricePerUnit: 8200,
          location: 'Adama, Oromia',
        }),
      },
      farmerToken,
    );
    expect(lRes.status).toBe(201);

    const ordRes = await req(
      '/orders',
      { method: 'POST', body: JSON.stringify({ listingId: lRes.body.data.id, quantity: 5, deliveryLocation: 'Addis Ababa' }) },
      buyerToken,
    );
    expect(ordRes.status).toBe(201);
    const orderId = ordRes.body.data.id as string;

    const buyerOrd = await req(`/orders/${orderId}`, {}, buyerToken);
    expect(buyerOrd.body.data.delivery_otp_code).toMatch(/^\d{4}$/);
    const otpCode = buyerOrd.body.data.delivery_otp_code as string;

    const farmerOrd = await req(`/orders/${orderId}`, {}, farmerToken);
    expect(farmerOrd.body.data.delivery_otp_code).toBeUndefined();

    // 3. Structured location arrangement + Method B Quote -> Accept Quote
    const arrRes = await req(
      `/orders/${orderId}/delivery-arrangements`,
      {
        method: 'POST',
        body: JSON.stringify({
          arrangementType: 'PLATFORM_ASSISTED',
          transportationPayer: 'BUYER_PAYS',
          pickupTown: 'Adama',
          pickupRoadDistance: 'NEARBY_RURAL',
          pickupLandmark: 'Kebele 04 Mill',
          dropoffTown: 'Addis Ababa',
          dropoffRoadDistance: 'INSIDE_TOWN',
          dropoffLandmark: 'Merkato Grain Store',
          agreedDeliveryLocation: 'Addis Ababa (Merkato Grain Store)',
          cargoWeightQuintals: 5,
        }),
      },
      buyerToken,
    );
    expect(arrRes.status).toBe(201);
    const arrId = arrRes.body.data.id as string;
    expect(arrRes.body.data.pickup_town).toBe('Adama');

    const reqRes = await req(
      '/transport/requests',
      { method: 'POST', body: JSON.stringify({ deliveryArrangementId: arrId, cargoQuintals: 5 }) },
      buyerToken,
    );
    expect(reqRes.status).toBe(201);

    const offerRes = await req(
      `/transport/requests/${reqRes.body.data.id}/offers`,
      {
        method: 'POST',
        body: JSON.stringify({
          vehicleDescription: 'Isuzu FSR',
          offeredFeeEtb: 1200,
          estimatedDeliveryHours: 5,
          pickupWindow: 'Tomorrow 09:00 AM',
          termsAcknowledged: true,
        }),
      },
      transToken,
    );
    expect(offerRes.status).toBe(201);

    const bkRes = await req(
      '/transport/order-bookings',
      { method: 'POST', body: JSON.stringify({ transportOfferId: offerRes.body.data.id }) },
      buyerToken,
    );
    expect(bkRes.status).toBe(201);

    // 4. Card A + Card B split payment -> auto-advances to AWAITING_PICKUP
    const payA = await req(
      `/orders/${orderId}/payments`,
      { method: 'POST', body: JSON.stringify({ provider: 'TELEBIRR', amount: 41000, providerReference: 'TB-CROP-101' }) },
      buyerToken,
    );
    expect(payA.status).toBe(201);
    expect((await req(`/payments/${payA.body.data.id}/confirm`, { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) }, farmerToken)).status).toBe(200);

    const payB = await req(
      `/deliveries/${arrId}/transport-payment`,
      { method: 'POST', body: JSON.stringify({ method: 'BANK_TRANSFER', reference: 'CBE-TR-101' }) },
      buyerToken,
    );
    expect(payB.status).toBe(201);
    const verB = await req(`/deliveries/${arrId}/transport-payment/verify`, { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) }, transToken);
    expect(verB.status).toBe(200);
    expect(verB.body.data.delivery_status).toBe('AWAITING_PICKUP');

    // 5. Farmer Handover -> Transporter Pickup (IN_TRANSIT) -> OTP Validation & Completion
    const hoRes = await req(`/deliveries/${arrId}/farmer-handover`, { method: 'POST', body: JSON.stringify({ conditionNotes: 'Loaded cleanly' }) }, farmerToken);
    expect(hoRes.status).toBe(201);

    const puRes = await req(`/deliveries/${arrId}/pickup-confirmation`, { method: 'POST', body: JSON.stringify({ location: 'Adama' }) }, transToken);
    expect(puRes.status).toBe(201);
    expect(puRes.body.data.delivery_status).toBe('IN_TRANSIT');

    const wrongOtp = otpCode === '0000' ? '1111' : '0000';
    const badDel = await req(`/deliveries/${arrId}/delivery-confirmation`, { method: 'POST', body: JSON.stringify({ location: 'Addis Ababa', otpCode: wrongOtp }) }, transToken);
    expect(badDel.status).toBe(400);

    const goodDel = await req(`/deliveries/${arrId}/delivery-confirmation`, { method: 'POST', body: JSON.stringify({ location: 'Addis Ababa', otpCode }) }, transToken);
    expect(goodDel.status).toBe(201);
    expect(goodDel.body.data.delivery_status).toBe('COMPLETED');
  }, 15000);

  it('verifies searchable audit logs with secret redaction, shared payment history, and complete stakeholder CRUD (Audit Spec)', async () => {
    const [adminLogin, farmerLogin, machLogin, whLogin, transLogin, coopLogin, expLogin] = await Promise.all([
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@ethioagri.example.et', password: 'Admin@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'abebe.farmer@example.et', password: 'Farmer@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'machinery@example.et', password: 'Machinery@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'warehouse@example.et', password: 'Warehouse@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'transport@example.et', password: 'Transport@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'adaa_coop', password: 'Coop@1234' }) }),
      req('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'expert@example.et', password: 'Expert@1234' }) }),
    ]);
    const superToken = adminLogin.body.data.accessToken;
    const farmerToken = farmerLogin.body.data.accessToken;
    const machToken = machLogin.body.data.accessToken;
    const whToken = whLogin.body.data.accessToken;
    const transToken = transLogin.body.data.accessToken;
    const coopToken = coopLogin.body.data.accessToken;
    const expSw = await req('/auth/switch-workspace', { method: 'POST', body: JSON.stringify({ role: 'CONSULTANT' }) }, expLogin.body.data.accessToken);
    const expToken = expSw.status === 200 ? expSw.body.data.accessToken : expLogin.body.data.accessToken;

    // 1. Machinery full CRUD + condition + maintenance log + rental RETURNED + safe archive
    const mCreate = await req(
      '/machinery',
      {
        method: 'POST',
        body: JSON.stringify({
          equipmentName: 'John Deere 5075E',
          equipmentType: 'TRACTOR',
          serviceMode: 'RENTAL',
          pricingUnit: 'PER_DAY',
          location: 'Adama, Oromia',
          dailyRateEtb: 4200,
          condition: 'NEW',
        }),
      },
      machToken,
    );
    expect(mCreate.status).toBe(201);
    const mId = mCreate.body.data.id as string;
    expect(mCreate.body.data.condition).toBe('NEW');

    const mEdit = await req(`/machinery/${mId}`, { method: 'PATCH', body: JSON.stringify({ condition: 'GOOD', dailyRateEtb: 4500 }) }, machToken);
    expect(mEdit.status).toBe(200);
    expect(mEdit.body.data.condition).toBe('GOOD');

    const maintAdd = await req(
      `/machinery/${mId}/maintenance`,
      { method: 'POST', body: JSON.stringify({ maintenanceType: 'ROUTINE', notes: 'Oil and hydraulic filter service', costEtb: 850 }) },
      machToken,
    );
    expect(maintAdd.status).toBe(201);

    const mbCreate = await req(
      `/machinery/${mId}/bookings`,
      { method: 'POST', body: JSON.stringify({ startDate: '2027-02-10', daysCount: 2, location: 'Adaa' }) },
      farmerToken,
    );
    expect(mbCreate.status).toBe(201);
    const mbId = mbCreate.body.data.id as string;
    expect((await req(`/machinery/bookings/${mbId}`, { method: 'PATCH', body: JSON.stringify({ status: 'CONFIRMED' }) }, machToken)).status).toBe(200);
    expect((await req(`/machinery/bookings/${mbId}`, { method: 'PATCH', body: JSON.stringify({ status: 'RETURNED' }) }, machToken)).body.data.status).toBe('RETURNED');
    expect((await req(`/machinery/${mId}`, { method: 'DELETE' }, machToken)).status).toBe(200);

    // 2. Warehouse & Transport safe archive
    const wCreate = await req(
      '/warehouses',
      { method: 'POST', body: JSON.stringify({ facilityName: 'Temp Silo', location: 'Mojo', totalCapacityTons: 50, feePerTonMonthEtb: 120 }) },
      whToken,
    );
    expect(wCreate.status).toBe(201);
    expect((await req(`/warehouses/${wCreate.body.data.id}`, { method: 'DELETE' }, whToken)).status).toBe(200);

    const tCreate = await req(
      '/transport',
      { method: 'POST', body: JSON.stringify({ vehicleTitle: 'Archive Test Truck', vehicleType: 'MEDIUM_TRUCK', capacityQuintals: 50, serviceRegion: 'Oromia', baseRateEtb: 2500 }) },
      transToken,
    );
    expect(tCreate.status).toBe(201);
    expect((await req(`/transport/${tCreate.body.data.id}`, { method: 'DELETE' }, transToken)).status).toBe(200);

    // 3. Cooperative member/lot edit & delete
    const cmRes = await req('/cooperatives/my/members', { method: 'POST', body: JSON.stringify({ memberName: 'Bekele Tola', woreda: 'Adaa', farmSizeHectares: 2, primaryCrop: 'TEFF' }) }, coopToken);
    expect(cmRes.status).toBe(201);
    expect((await req(`/cooperatives/my/members/${cmRes.body.data.id}`, { method: 'PATCH', body: JSON.stringify({ memberName: 'Bekele Tola Updated', membershipStatus: 'ACTIVE' }) }, coopToken)).body.data.member_name).toBe('Bekele Tola Updated');
    expect((await req(`/cooperatives/my/members/${cmRes.body.data.id}`, { method: 'DELETE' }, coopToken)).status).toBe(200);

    // 4. Consultation availability + fee payment + verification
    const profRes = await req(
      '/consultations/expert-profile',
      { method: 'PUT', body: JSON.stringify({ specialization: 'Soil Agronomy', qualifications: 'MSc', experienceYears: 6, isAvailable: true, availabilitySchedule: 'Mon-Fri 09:00-17:00', consultationFeeEtb: 350 }) },
      expToken,
    );
    expect(profRes.status).toBe(200);
    expect(Number(profRes.body.data.consultation_fee_etb)).toBe(350);

    const exps = await req('/experts');
    const targetExp = exps.body.data.find((e: { user_id?: string }) => e.user_id === expLogin.body.data.user.id) || exps.body.data[0];
    const cCreate = await req(
      '/consultations',
      { method: 'POST', body: JSON.stringify({ expertId: targetExp.id, cropOrLivestock: 'Wheat', subject: 'Rust check', description: 'Yellow stripe rust observed on leaves.' }) },
      farmerToken,
    );
    expect(cCreate.status).toBe(201);
    const cId = cCreate.body.data.id as string;
    expect((await req(`/consultations/${cId}/payment`, { method: 'POST', body: JSON.stringify({ paymentRef: 'TB-CONS-77' }) }, farmerToken)).status).toBe(201);
    const cVer = await req(`/consultations/${cId}/payment/verify`, { method: 'PATCH', body: JSON.stringify({ status: 'VERIFIED' }) }, expToken);
    expect(cVer.status).toBe(200);
    expect(cVer.body.data.payment_status).toBe('VERIFIED');
    const cStat = await req(`/consultations/${cId}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'CLOSED' }) }, expToken);
    expect(cStat.status).toBe(200);
    expect(cStat.body.data.status).toBe('CLOSED');

    // 5. Shared Payment History & Searchable Audit Logs + Secret Redaction
    const payHist = await req('/payments/history/me', {}, farmerToken);
    expect(payHist.status).toBe(200);
    expect(Array.isArray(payHist.body.data)).toBe(true);
    expect(payHist.body.data.some((p: { purpose: string }) => p.purpose === 'CONSULTATION')).toBe(true);

    const { AuditService } = await import('./audit/audit.service');
    const auditSvc = app.get(AuditService);
    await auditSvc.log({
      actorId: null,
      actorRole: 'SYSTEM',
      module: 'AUTH',
      action: 'SECURITY_REDACTION_CHECK',
      targetType: 'USER',
      targetId: '00000000-0000-0000-0000-000000000001',
      updatedValues: { password: 'SecretPassword123', otpCode: '9876', safeField: 'ok' },
    });
    const auditFiltered = await req('/admin/audit-logs?module=AUTH&q=SECURITY_REDACTION_CHECK', {}, superToken);
    expect(auditFiltered.status).toBe(200);
    expect(auditFiltered.body.data.length).toBeGreaterThanOrEqual(1);
    expect(auditFiltered.body.data[0].updated_values.password).toBe('[REDACTED]');
    expect(auditFiltered.body.data[0].updated_values.otpCode).toBe('[REDACTED]');
    expect(auditFiltered.body.data[0].updated_values.safeField).toBe('ok');
  }, 15000);
});
