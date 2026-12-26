import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { ServicesService } from './services.service';

@ApiTags('supporting-services')
@Controller()
export class ServicesController {
  constructor(@Inject(ServicesService) private readonly services: ServicesService) {}

  @Public()
  @Get('market-prices')
  async marketPrices(@Query('crop') crop?: string, @Query('region') region?: string) {
    return ok(await this.services.getMarketPrices({ crop, region }), 'Market prices retrieved');
  }

  @Public()
  @Get('market-prices/compare')
  async compareMarkets(@Query('crop') crop?: string) {
    return ok(await this.services.compareMarkets(crop), 'Market comparison retrieved');
  }

  @Public()
  @Get('input-products')
  async inputProducts(@Query('category') category?: string, @Query('q') q?: string) {
    return ok(await this.services.listInputProducts({ category, q }), 'Agricultural inputs retrieved');
  }

  @ApiBearerAuth()
  @Roles('INPUT_SUPPLIER', 'SUPPLIER')
  @Get('input-products/my')
  async myInputProducts(@CurrentUser() user: AuthUser) {
    return ok(await this.services.listMyInputProducts(user.id), 'Supplier input catalog retrieved');
  }

  @ApiBearerAuth()
  @Roles('INPUT_SUPPLIER', 'SUPPLIER')
  @Post('input-products')
  async createInputProduct(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.services.createInputProduct(user, body), 'Input product added');
  }

  @ApiBearerAuth()
  @Roles('INPUT_SUPPLIER', 'SUPPLIER', 'ADMIN')
  @Patch('input-products/:id')
  async updateInputProduct(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.updateInputProduct(user, id, body), 'Input product updated');
  }

  @ApiBearerAuth()
  @Roles('INPUT_SUPPLIER', 'SUPPLIER', 'ADMIN')
  @Delete('input-products/:id')
  async archiveInputProduct(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.services.archiveInputProduct(user, id), 'Input product archived');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER')
  @Post('input-orders')
  async createInputOrder(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.services.createInputOrder(user, body), 'Input order placed');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'INPUT_SUPPLIER', 'SUPPLIER', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'ADMIN')
  @Get('input-orders')
  async listInputOrders(@CurrentUser() user: AuthUser) {
    return ok(await this.services.listInputOrders(user), 'Input orders retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'INPUT_SUPPLIER', 'SUPPLIER', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'ADMIN')
  @Patch('input-orders/:id/status')
  async updateInputOrderStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.updateInputOrderStatus(user, id, body), 'Input order updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'INPUT_SUPPLIER', 'SUPPLIER', 'SUPER_ADMIN', 'ADMIN')
  @Delete('input-orders/:id')
  async deleteInputOrder(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.services.deleteInputOrder(user, id), 'Input order removed from history');
  }

  @Public()
  @Get('experts')
  async experts() {
    return ok(await this.services.listExperts(), 'Experts retrieved');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT')
  @Get('consultations/expert-profile')
  async getExpertProfile(@CurrentUser() user: AuthUser) {
    return ok(await this.services.getMyExpertProfile(user), 'Consultant profile retrieved');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT')
  @Put('consultations/expert-profile')
  async updateExpertProfile(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.services.updateMyExpertProfile(user, body), 'Consultant profile updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'CONSULTANT', 'EXPERT', 'CONSULTANT_ADMIN', 'SUPER_ADMIN', 'ADMIN')
  @Get('consultations')
  async consultations(@CurrentUser() user: AuthUser) {
    return ok(await this.services.listConsultations(user), 'Consultations retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Post('consultations')
  async createConsultation(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.services.createConsultation(user, body), 'Consultation requested');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT', 'FARMER', 'ADMIN')
  @Get('consultations/:id/messages')
  async consultationMessages(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.services.listConsultationMessages(user, id), 'Consultation thread retrieved');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT', 'CONSULTANT_ADMIN', 'ADMIN')
  @Patch('consultations/:id/status')
  async updateConsultationStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.updateConsultationStatus(user, id, body), 'Consultation status updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Post('consultations/:id/payment')
  async submitConsultationPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.submitConsultationPayment(user, id, body), 'Consultation payment submitted');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT', 'FINANCE_ADMIN', 'ADMIN')
  @Patch('consultations/:id/payment/verify')
  async verifyConsultationPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.verifyConsultationPayment(user, id, body), 'Consultation payment updated');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT', 'FARMER', 'ADMIN')
  @Post('consultations/:id/messages')
  async postConsultationMessage(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.postConsultationMessage(user, id, body), 'Consultation message sent');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT', 'ADMIN')
  @Patch('consultations/:id')
  async respondConsultation(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.respondToConsultation(user, id, body), 'Consultation updated');
  }

  @Public()
  @Get('weather/forecast')
  async weatherForecast(@Query('region') region?: string) {
    return ok(await this.services.getWeatherForecast(region), 'Weather forecast retrieved');
  }

  @Public()
  @Post('ai/ask')
  async aiAsk(@Body() body: unknown) {
    return ok(await this.services.aiAsk(body), 'Advisory response generated');
  }

  @Public()
  @Post('ai/crop-diagnosis')
  async aiDiagnosis(@CurrentUser() user: AuthUser | undefined, @Body() body: unknown) {
    return ok(await this.services.aiCropDiagnosis(user, body), 'Preliminary crop guidance generated');
  }

  @ApiBearerAuth()
  @Get('notifications')
  async notifications(
    @CurrentUser() user: AuthUser,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return ok(
      await this.services.listNotifications(user.id, {
        unreadOnly: unreadOnly === 'true',
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      }),
      'Notifications retrieved',
    );
  }

  @ApiBearerAuth()
  @Get('notifications/paged')
  async notificationsPaged(
    @CurrentUser() user: AuthUser,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return ok(
      await this.services.listNotificationsPaged(user.id, {
        unreadOnly: unreadOnly === 'true',
        limit: limit ? Number(limit) : 20,
        offset: offset ? Number(offset) : 0,
      }),
      'Notifications retrieved',
    );
  }

  @ApiBearerAuth()
  @Get('notifications/unread-count')
  async unreadCount(@CurrentUser() user: AuthUser) {
    return ok(await this.services.getUnreadNotificationCount(user.id), 'Unread count retrieved');
  }

  @ApiBearerAuth()
  @Patch('notifications/read-all')
  async markAllRead(@CurrentUser() user: AuthUser) {
    return ok(await this.services.markAllNotificationsRead(user.id), 'All notifications marked read');
  }

  @ApiBearerAuth()
  @Delete('notifications/read')
  async clearRead(@CurrentUser() user: AuthUser) {
    return ok(await this.services.clearReadNotifications(user.id), 'Read notifications cleared');
  }

  @ApiBearerAuth()
  @Get('notifications/preferences')
  async notificationPreferences(@CurrentUser() user: AuthUser) {
    return ok(await this.services.getNotificationPreferences(user.id), 'Notification preferences retrieved');
  }

  @ApiBearerAuth()
  @Put('notifications/preferences')
  async updateNotificationPreferences(
    @CurrentUser() user: AuthUser,
    @Body() body: { inApp?: boolean; sms?: boolean; email?: boolean },
  ) {
    return ok(await this.services.updateNotificationPreferences(user.id, body || {}), 'Notification preferences updated');
  }

  @ApiBearerAuth()
  @Patch('notifications/:id/read')
  async markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.services.markNotificationRead(user.id, id), 'Notification marked read');
  }

  @ApiBearerAuth()
  @Delete('notifications/:id')
  async deleteNotification(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.services.deleteNotification(user.id, id), 'Notification removed');
  }

  @Public()
  @Get('locations')
  async listLocations(@Query('level') level?: string, @Query('parentId') parentId?: string) {
    return ok(await this.services.listLocations({ level, parentId }), 'Locations retrieved');
  }

  @ApiBearerAuth()
  @Post('complaints')
  async submitComplaint(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.services.submitComplaint(user, body), 'Complaint recorded');
  }

  @ApiBearerAuth()
  @Get('complaints/me')
  async myComplaints(@CurrentUser() user: AuthUser) {
    return ok(await this.services.listMyComplaints(user.id), 'Complaints retrieved');
  }

  @ApiBearerAuth()
  @Post('complaints/:id/appeal')
  async appealComplaint(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { appealNote?: string },
  ) {
    return ok(await this.services.submitComplaintAppeal(user, id, body), 'Complaint appeal submitted');
  }

  @Public()
  @Get('announcements')
  async announcements() {
    return ok(await this.services.listAnnouncements(), 'Announcements retrieved');
  }

  // Public Agricultural Questions & Consultant Answers (Separate from Private Consultations)
  @Public()
  @Get('qa/questions')
  async listPublicQuestions(
    @Query('category') category?: string,
    @Query('q') q?: string,
    @Query('status') status?: string,
  ) {
    return ok(await this.services.listPublicQuestions({ category, q, status }), 'Agricultural questions retrieved');
  }

  @Public()
  @Get('qa/questions/:id')
  async getPublicQuestion(@Param('id') id: string) {
    return ok(await this.services.getPublicQuestionDetail(id), 'Question thread retrieved');
  }

  @ApiBearerAuth()
  @Post('qa/questions')
  async createPublicQuestion(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.services.createPublicQuestion(user, body), 'Question published');
  }

  @ApiBearerAuth()
  @Post('qa/questions/:id/answers')
  async answerPublicQuestion(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.services.answerPublicQuestion(user, id, body), 'Answer posted');
  }

  @ApiBearerAuth()
  @Post('qa/questions/:id/answers/:answerId/accept')
  async acceptPublicAnswer(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('answerId') answerId: string) {
    return ok(await this.services.acceptPublicAnswer(user, id, answerId), 'Accepted answer recorded');
  }

  // Stakeholder Feedback (Separate from formal Complaints)
  @ApiBearerAuth()
  @Post('feedback')
  async submitFeedback(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.services.submitFeedback(user, body), 'Feedback submitted');
  }

  @ApiBearerAuth()
  @Get('feedback/me')
  async myFeedback(@CurrentUser() user: AuthUser) {
    return ok(await this.services.listMyFeedback(user.id), 'Feedback retrieved');
  }
}
