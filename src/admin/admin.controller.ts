import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser, Permissions, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { AdminService } from './admin.service';

@ApiTags('admin')
@ApiBearerAuth()
@Roles(
  'SUPER_ADMIN',
  'ADMIN',
  'USER_ADMIN',
  'CONSULTANT_ADMIN',
  'MARKETPLACE_ADMIN',
  'CONTENT_ADMIN',
  'FINANCE_ADMIN',
  'SUPPORT_ADMIN',
  'HR_ADMIN',
  'LOGISTICS_ADMIN',
  'TECH_ADMIN',
  'AGRICULTURAL_COORDINATOR',
)
@Controller('admin')
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Permissions(
    'audit.view_all',
    'user.manage',
    'verification.review',
    'listing.moderate',
    'finance.view',
    'vacancy.manage',
    'complaint.manage',
    'dispute.resolve',
    'logistics.manage',
    'content.manage',
    'support.manage',
    'technical.monitor',
    'regional.coordinate',
  )
  @Get('overview')
  async overview(@CurrentUser() user: AuthUser) {
    return ok(await this.admin.getOverview(user), 'Admin overview retrieved');
  }

  @Permissions('user.manage')
  @Get('users')
  async users(@CurrentUser() user: AuthUser) {
    return ok(await this.admin.listUsers(user), 'Users retrieved');
  }

  @Permissions('user.manage')
  @Patch('users/:id/status')
  async updateUserStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.admin.updateUserStatus(user, id, body), 'User status updated');
  }

  @Permissions('listing.moderate')
  @Get('listings')
  async listings() {
    return ok(await this.admin.listAllListings(), 'All listings retrieved');
  }

  @Permissions('listing.moderate')
  @Patch('listings/:id/moderate')
  async moderateListing(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.admin.moderateListing(user, id, body), 'Listing moderated');
  }

  @Permissions('listing.moderate', 'complaint.manage', 'support.manage')
  @Get('complaints')
  async complaints(@CurrentUser() user: AuthUser) {
    return ok(await this.admin.listComplaints(user), 'Complaints retrieved');
  }

  @Permissions('listing.moderate', 'complaint.manage', 'support.manage')
  @Patch('complaints/:id')
  async resolveComplaint(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.admin.resolveComplaint(user, id, body), 'Complaint updated');
  }

  @Permissions('listing.moderate', 'complaint.manage', 'support.manage')
  @Patch('complaints/:id/appeal')
  async resolveAppeal(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { appealStatus: 'UPHELD' | 'DENIED'; appealResolutionNote: string },
  ) {
    return ok(await this.admin.resolveComplaintAppeal(user, id, body), 'Complaint appeal decided');
  }

  @Permissions('platform.settings.manage', 'content.manage')
  @Get('announcements')
  async listAnnouncements() {
    return ok(await this.admin.listAnnouncements(), 'Announcements retrieved');
  }

  @Permissions('platform.settings.manage', 'content.manage')
  @Post('announcements')
  async publishAnnouncement(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.admin.createAnnouncement(user, body), 'Announcement published');
  }

  @Permissions('platform.settings.manage', 'content.manage')
  @Delete('announcements/:id')
  async deleteAnnouncement(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.admin.deleteAnnouncement(user, id), 'Announcement deleted');
  }

  @Permissions('audit.view_all', 'technical.monitor')
  @Get('audit-logs')
  async auditLogs(
    @Query('q') q?: string,
    @Query('actorRole') actorRole?: string,
    @Query('action') action?: string,
    @Query('module') mod?: string,
    @Query('result') result?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return ok(
      await this.admin.listAuditLogs({ q, actorRole, action, module: mod, result, dateFrom, dateTo }),
      'Audit logs retrieved',
    );
  }

  @Permissions('user.manage', 'verification.review', 'consultant.verify')
  @Get('verification')
  async verificationRequests(@CurrentUser() user: AuthUser) {
    return ok(await this.admin.listVerificationRequests(user), 'Verification requests retrieved');
  }

  @Permissions('user.manage', 'verification.review', 'consultant.verify')
  @Patch('verification/:id')
  async reviewVerification(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      status:
        | 'UNDER_REVIEW'
        | 'ADDITIONAL_INFORMATION_REQUIRED'
        | 'APPROVED'
        | 'REJECTED'
        | 'RESUBMISSION_REQUIRED';
      reviewNotes?: string;
    },
  ) {
    return ok(await this.admin.reviewVerificationRequest(user, id, body), 'Verification reviewed');
  }

  // Section 17.6: Role and Permission Management
  @Permissions('admin.assign_role')
  @Get('roles')
  async roles() {
    return ok(await this.admin.listRoles(), 'Roles retrieved');
  }

  @Permissions('admin.manage_permissions')
  @Get('permissions')
  async permissions() {
    return ok(await this.admin.listPermissions(), 'Permissions retrieved');
  }

  @Permissions('admin.assign_role')
  @Post('users/:id/roles')
  async assignRole(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { roleId?: string; roleName?: string; reason?: string },
  ) {
    return ok(await this.admin.assignRoleToUser(user, id, body), 'Role assigned');
  }

  @Permissions('admin.assign_role')
  @Delete('users/:id/roles/:roleId')
  async revokeRole(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('roleId') roleId: string) {
    return ok(await this.admin.revokeRoleFromUser(user, id, roleId), 'Role revoked');
  }

  @Permissions('admin.manage_permissions')
  @Get('users/:id/permissions')
  async userPermissions(@Param('id') id: string) {
    return ok(await this.admin.getUserPermissions(id), 'User permissions retrieved');
  }

  @Permissions('admin.manage_permissions')
  @Post('users/:id/permissions')
  async grantPermission(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { permissionId: string; reason?: string },
  ) {
    return ok(await this.admin.grantUserPermission(user, id, body.permissionId, body.reason), 'Permission granted');
  }

  @Permissions('admin.manage_permissions')
  @Delete('users/:id/permissions/:permissionId')
  async revokePermission(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('permissionId') permissionId: string,
  ) {
    return ok(await this.admin.revokeUserPermission(user, id, permissionId), 'Permission revoked');
  }

  @Permissions('platform.settings.manage')
  @Get('approvals')
  async approvals() {
    return ok(await this.admin.listApprovalRequests(), 'Approval requests retrieved');
  }

  @Permissions('platform.settings.manage')
  @Post('approvals')
  async createApproval(
    @CurrentUser() user: AuthUser,
    @Body() body: { actionType: string; targetType: string; targetId: string; reason: string },
  ) {
    return ok(await this.admin.createApprovalRequest(user, body), 'Approval request submitted');
  }

  @Permissions('platform.settings.manage')
  @Patch('approvals/:id')
  async decideApproval(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { status: 'APPROVED' | 'REJECTED'; decisionNote?: string },
  ) {
    return ok(await this.admin.decideApprovalRequest(user, id, body), 'Approval request decided');
  }

  @Permissions('finance.view')
  @Get('payments')
  async allPayments(
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return ok(await this.admin.listAllPayments({ status, q, dateFrom, dateTo }), 'Payment reconciliation records retrieved');
  }

  @Permissions('logistics.manage', 'dispute.resolve')
  @Get('logistics/deliveries')
  async logisticsDeliveries() {
    return ok(await this.admin.listLogisticsOverview(), 'Logistics coordination overview retrieved');
  }

  @Permissions('technical.monitor')
  @Get('technical/health')
  async technicalHealth() {
    return ok(await this.admin.getTechnicalHealth(), 'Technical operations diagnostics retrieved');
  }

  @Permissions('finance.reconcile')
  @Patch('bank-accounts/:id/verify')
  async verifyBankAccount(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { status: 'VERIFIED' | 'REJECTED' }) {
    return ok(await this.admin.verifyBankAccount(user, id, body), 'Bank account verification updated');
  }

  @Permissions('platform.settings.manage')
  @Get('locations')
  async adminLocations() {
    return ok(await this.admin.listAllLocations(), 'Administrative locations retrieved');
  }

  @Permissions('platform.settings.manage')
  @Post('locations')
  async createLocation(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.admin.createLocation(user, body), 'Administrative location saved');
  }

  @Permissions('platform.settings.manage')
  @Patch('locations/:id')
  async toggleLocation(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { isActive: boolean }) {
    return ok(await this.admin.toggleLocation(user, id, body?.isActive), 'Administrative location updated');
  }

  @Permissions('finance.reconcile', 'refund.manage', 'finance.view')
  @Get('refunds')
  async listRefunds() {
    return ok(await this.admin.listAllRefunds(), 'Refund requests retrieved');
  }

  @Permissions('finance.reconcile', 'refund.manage')
  @Patch('refunds/:id')
  async reviewRefund(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { status: string; decisionNote?: string }) {
    return ok(await this.admin.reviewRefund(user, id, body), 'Refund status updated');
  }

  @Permissions('feedback.manage', 'support.manage')
  @Get('feedback')
  async listFeedback() {
    return ok(await this.admin.listAllFeedback(), 'Feedback entries retrieved');
  }

  @Permissions('feedback.manage', 'support.manage')
  @Patch('feedback/:id')
  async respondFeedback(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { status?: string; staffResponse?: string }) {
    return ok(await this.admin.respondFeedback(user, id, body), 'Feedback updated');
  }

  @Permissions(
    'queue.view',
    'user.manage',
    'verification.review',
    'finance.view',
    'finance.reconcile',
    'vacancy.manage',
    'application.review',
    'complaint.manage',
    'support.manage',
    'listing.moderate',
    'cms.manage',
    'ads.manage',
    'feedback.manage',
  )
  @Get('work-queue')
  async workQueue(@CurrentUser() user: AuthUser) {
    return ok(await this.admin.getOfficerWorkQueue(user), 'Officer work queue retrieved');
  }

  @Permissions('reports.view', 'audit.view_all', 'finance.view', 'user.manage', 'vacancy.manage', 'complaint.manage', 'ads.manage')
  @Get('reports')
  async reports(@CurrentUser() user: AuthUser) {
    return ok(await this.admin.getReportsSummary(user), 'Platform analytics report retrieved');
  }

  @Permissions('reports.view', 'audit.view_all', 'finance.view', 'user.manage', 'vacancy.manage', 'complaint.manage', 'ads.manage')
  @Get('reports/export')
  async exportCsv(@CurrentUser() user: AuthUser, @Query('section') section: string, @Res() res: Response) {
    const out = await this.admin.exportReportCsv(user, section || 'orders');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    return res.send(out.csv);
  }
}
