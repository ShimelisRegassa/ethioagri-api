import { Body, Controller, Get, Inject, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { ok } from '../common/api-response';
import { CurrentUser, Public } from './auth.decorators';
import { AuthService } from './auth.service';
import { AuthUser, SupportedLang } from './auth.types';

@ApiTags('auth-and-profiles')
@Controller()
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  private getCookieOptions() {
    const secure =
      process.env.COOKIE_SECURE !== undefined
        ? process.env.COOKIE_SECURE === 'true'
        : process.env.NODE_ENV === 'production';
    const sameSite: 'lax' | 'none' =
      process.env.COOKIE_SAMESITE === 'lax' || process.env.COOKIE_SAMESITE === 'none'
        ? process.env.COOKIE_SAMESITE
        : secure
          ? 'none'
          : 'lax';
    return { secure, sameSite };
  }

  private setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
    const { secure, sameSite } = this.getCookieOptions();
    res.cookie('access_token', accessToken, {
      httpOnly: true,
      sameSite,
      path: '/api/v1',
      secure,
      maxAge: 60 * 60 * 1000,
    });
    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      sameSite,
      secure,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private clearAuthCookies(res: Response) {
    const { secure, sameSite } = this.getCookieOptions();
    res.clearCookie('access_token', { path: '/api/v1', secure, sameSite });
    res.clearCookie('refresh_token', { secure, sameSite });
  }

  @Public()
  @Post('auth/register')
  async register(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.register(body);
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return ok(
      { user: result.user, accessToken: result.accessToken, ...(result.devPhoneOtp ? { devPhoneOtp: result.devPhoneOtp } : {}) },
      'Registered successfully',
    );
  }

  @Public()
  @Post('auth/login')
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(body);
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return ok({ user: result.user, accessToken: result.accessToken }, 'Signed in successfully');
  }

  @Public()
  @Post('auth/refresh')
  async refresh(@Req() req: Request, @Body() body: { refreshToken?: string }, @Res({ passthrough: true }) res: Response) {
    const token = body?.refreshToken || (req.cookies?.refresh_token as string | undefined) || '';
    const result = await this.authService.refresh(token);
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return ok({ user: result.user, accessToken: result.accessToken }, 'Session refreshed');
  }

  @Public()
  @Post('auth/logout')
  async logout(@Req() req: Request, @Body() body: { refreshToken?: string }, @Res({ passthrough: true }) res: Response) {
    const token = body?.refreshToken || (req.cookies?.refresh_token as string | undefined);
    await this.authService.logout(token);
    this.clearAuthCookies(res);
    return ok({ loggedOut: true }, 'Signed out');
  }

  @ApiBearerAuth()
  @Post('auth/logout-all')
  async logoutAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    const out = await this.authService.logoutAllDevices(user.id);
    this.clearAuthCookies(res);
    return ok(out, 'Signed out from all devices');
  }

  @ApiBearerAuth()
  @Post('auth/verify-phone')
  async verifyPhone(@CurrentUser() user: AuthUser, @Body() body: { code?: string }) {
    return ok(await this.authService.verifyPhone(user.id, body?.code || ''), 'Phone verified');
  }

  @ApiBearerAuth()
  @Post('auth/mfa/enable')
  async enableMfa(@CurrentUser() user: AuthUser) {
    return ok(await this.authService.enableMfa(user.id), 'MFA enabled');
  }

  @Public()
  @Post('auth/forgot-password')
  async forgotPassword(@Body() body: { identifier?: string }) {
    return ok(await this.authService.forgotPassword(body?.identifier || ''), 'Password recovery processed');
  }

  @Public()
  @Post('auth/reset-password')
  async resetPassword(@Body() body: { token?: string; newPassword?: string }) {
    return ok(await this.authService.resetPassword(body?.token || '', body?.newPassword || ''), 'Password reset successful');
  }

  @ApiBearerAuth()
  @Get('auth/me')
  async me(@CurrentUser() user: AuthUser) {
    return ok(user, 'Current user retrieved');
  }

  @ApiBearerAuth()
  @Patch('auth/me/language')
  async updateLanguage(@CurrentUser() user: AuthUser, @Body() body: { preferredLanguage: SupportedLang }) {
    return ok(await this.authService.updatePreferredLanguage(user.id, body?.preferredLanguage), 'Preferred language updated');
  }

  @ApiBearerAuth()
  @Post('auth/change-password')
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() body: { currentPassword?: string; newPassword?: string },
  ) {
    return ok(await this.authService.changePassword(user.id, body || {}), 'Password changed');
  }

  @ApiBearerAuth()
  @Get('profiles/me')
  async getMyProfile(@CurrentUser() user: AuthUser) {
    return ok(await this.authService.getFullProfile(user.id), 'Profile retrieved');
  }

  @ApiBearerAuth()
  @Patch('profiles/me')
  async updateMyProfile(
    @CurrentUser() user: AuthUser,
    @Body() body: { fullName?: string; email?: string | null; bio?: string; preferredLanguage?: SupportedLang; avatarUrl?: string | null },
  ) {
    return ok(await this.authService.updateBasicProfile(user.id, body || {}), 'Profile updated');
  }

  @ApiBearerAuth()
  @Get('profiles/me/role-profile')
  async getRoleProfile(@CurrentUser() user: AuthUser) {
    return ok(await this.authService.getFullProfile(user.id), 'Role profile retrieved');
  }

  @ApiBearerAuth()
  @Put('profiles/me/role-profile')
  async updateRoleProfile(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>) {
    return ok(await this.authService.updateRoleSpecificProfile(user, body || {}), 'Stakeholder profile updated');
  }

  @ApiBearerAuth()
  @Get('profiles/me/roles')
  async getMyRoles(@CurrentUser() user: AuthUser) {
    return ok({ roles: user.roles, activeRole: user.activeRole, permissions: user.permissions }, 'Roles retrieved');
  }

  @ApiBearerAuth()
  @Post('profiles/me/role-switch')
  async switchRole(@CurrentUser() user: AuthUser, @Body() body: { role?: string }) {
    return ok(await this.authService.switchActiveRole(user.id, body?.role || ''), 'Active role updated');
  }

  @ApiBearerAuth()
  @Get('profiles/me/activity')
  async myActivity(@CurrentUser() user: AuthUser) {
    return ok(await this.authService.getLoginActivity(user.id), 'Login activity retrieved');
  }

  @ApiBearerAuth()
  @Get('profiles/me/history')
  async myHistory(@CurrentUser() user: AuthUser) {
    return ok(await this.authService.getUnifiedActivityHistory(user.id), 'Activity history retrieved');
  }

  @ApiBearerAuth()
  @Get('verification/me')
  async myVerification(@CurrentUser() user: AuthUser) {
    return ok(await this.authService.getMyVerification(user.id), 'Verification status retrieved');
  }

  @ApiBearerAuth()
  @Post('verification/requests')
  async submitVerification(
    @CurrentUser() user: AuthUser,
    @Body() body: { requestType?: string; targetLevel?: number; evidenceSummary?: string; documentRef?: string },
  ) {
    return ok(await this.authService.submitVerificationRequest(user.id, body || {}), 'Verification request submitted');
  }

  @ApiBearerAuth()
  @Post('verification/requests/:id/appeal')
  async appealVerification(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return ok(await this.authService.appealVerificationRequest(user.id, id, body?.reason || ''), 'Verification appeal submitted');
  }
}
