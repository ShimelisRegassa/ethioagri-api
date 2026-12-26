import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Permissions, Public } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { RecruitmentService } from './recruitment.service';

@ApiTags('recruitment-and-staff')
@Controller()
export class RecruitmentController {
  constructor(@Inject(RecruitmentService) private readonly recruitment: RecruitmentService) {}

  // Section 17.3: Public Careers & Applicant Tracking
  @Public()
  @Get('careers/vacancies')
  async publicVacancies(
    @Query('q') q?: string,
    @Query('employmentType') employmentType?: string,
    @Query('location') location?: string,
  ) {
    return ok(await this.recruitment.listPublishedVacancies({ q, employmentType, location }), 'Published vacancies retrieved');
  }

  @Public()
  @Get('careers/challenge')
  async applicationChallenge() {
    return ok(this.recruitment.getApplicationChallenge(), 'Verification challenge ready');
  }

  @Public()
  @Get('careers/applications/track')
  async trackPublicApplication(@Query('ref') ref?: string, @Query('contact') contact?: string) {
    return ok(await this.recruitment.trackApplicationByRef(ref || '', contact || ''), 'Application status retrieved');
  }

  @Public()
  @Post('careers/applications/track/offer-response')
  async respondToPublicOffer(
    @Body() body: { ref?: string; contact?: string; decision: 'ACCEPT' | 'DECLINE' },
  ) {
    return ok(
      await this.recruitment.respondToPublicOffer(body.ref || '', body.contact || '', body.decision),
      'Offer response recorded',
    );
  }

  @Public()
  @Get('careers/vacancies/:id')
  async publicVacancyDetail(@Param('id') id: string) {
    return ok(await this.recruitment.getPublishedVacancy(id), 'Vacancy retrieved');
  }

  @Public()
  @Post('careers/vacancies/:id/applications')
  async apply(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user?: AuthUser) {
    return ok(await this.recruitment.applyToVacancy(id, body, user), 'Application submitted');
  }

  @ApiBearerAuth()
  @Get('applications/me')
  async myApplications(@CurrentUser() user: AuthUser) {
    return ok(await this.recruitment.listMyApplications(user), 'My applications retrieved');
  }

  @ApiBearerAuth()
  @Post('applications/me/:id/offer-response')
  async respondToOffer(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { decision: 'ACCEPT' | 'DECLINE' },
  ) {
    return ok(await this.recruitment.respondToOffer(user, id, body.decision), 'Offer response recorded');
  }

  // Section 17.4 & 17.5: Recruitment & Staff Administration
  @ApiBearerAuth()
  @Permissions('vacancy.manage', 'staff.manage')
  @Get('admin/departments')
  async departments() {
    return ok(await this.recruitment.listDepartments(), 'Departments retrieved');
  }

  @ApiBearerAuth()
  @Permissions('vacancy.manage')
  @Get('admin/vacancies')
  async adminVacancies() {
    return ok(await this.recruitment.listAllVacancies(), 'Vacancies retrieved');
  }

  @ApiBearerAuth()
  @Permissions('vacancy.manage')
  @Post('admin/vacancies')
  async createVacancy(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.recruitment.createVacancy(user, body), 'Vacancy created');
  }

  @ApiBearerAuth()
  @Permissions('vacancy.manage')
  @Post('admin/vacancies/:id/publish')
  async publishVacancy(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.recruitment.publishVacancy(user, id), 'Vacancy published');
  }

  @ApiBearerAuth()
  @Permissions('vacancy.manage')
  @Delete('admin/vacancies/:id')
  async deleteVacancy(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.recruitment.deleteVacancy(user, id), 'Vacancy deleted');
  }

  @ApiBearerAuth()
  @Permissions('vacancy.manage')
  @Patch('admin/vacancies/:id')
  async updateVacancy(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.recruitment.updateVacancy(user, id, body), 'Vacancy updated');
  }

  @ApiBearerAuth()
  @Permissions('application.review')
  @Get('admin/applications')
  async adminApplications() {
    return ok(await this.recruitment.listAllApplications(), 'Applications retrieved');
  }

  @ApiBearerAuth()
  @Permissions('application.review')
  @Patch('admin/applications/:id/status')
  async updateApplicationStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.recruitment.updateApplicationStatus(user, id, body), 'Application status updated');
  }

  @ApiBearerAuth()
  @Permissions('application.review')
  @Post('admin/applications/:id/interviews')
  async recordInterview(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      interviewMode?: 'IN_PERSON' | 'VIDEO' | 'PHONE' | 'ASSESSMENT';
      score?: number;
      outcome?: 'PENDING' | 'PASSED' | 'FAILED' | 'RESCHEDULED';
      notes?: string;
      scheduledAt?: string;
    },
  ) {
    return ok(await this.recruitment.recordInterview(user, id, body), 'Interview recorded');
  }

  @ApiBearerAuth()
  @Permissions('application.review')
  @Get('admin/applications/:id/interviews')
  async listInterviews(@Param('id') id: string) {
    return ok(await this.recruitment.listInterviews(id), 'Interviews retrieved');
  }

  @ApiBearerAuth()
  @Permissions('application.review')
  @Post('admin/applications/:id/offers')
  async issueOffer(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { positionTitle?: string; employmentType?: string; salaryEtb?: number; notes?: string },
  ) {
    return ok(await this.recruitment.issueEmploymentOffer(user, id, body), 'Employment offer issued');
  }

  @ApiBearerAuth()
  @Permissions('staff.appoint')
  @Post('admin/staff/appointments')
  async appointStaff(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.recruitment.appointStaff(user, body), 'Staff member appointed');
  }

  @ApiBearerAuth()
  @Permissions('staff.manage')
  @Get('admin/staff')
  async listStaff() {
    return ok(await this.recruitment.listStaff(), 'Staff records retrieved');
  }

  @ApiBearerAuth()
  @Permissions('staff.manage')
  @Post('admin/staff/:id/transfer')
  async transferStaff(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.recruitment.transferStaff(user, id, body), 'Staff transferred');
  }

  @ApiBearerAuth()
  @Permissions('staff.manage')
  @Post('admin/staff/:id/terminate')
  async terminateStaff(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.recruitment.terminateStaff(user, id, body), 'Staff appointment terminated');
  }
}
