import { Body, Controller, Delete, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { CooperativesService } from './cooperatives.service';

@ApiTags('cooperatives')
@Controller('cooperatives')
export class CooperativesController {
  constructor(@Inject(CooperativesService) private readonly coops: CooperativesService) {}

  @Public()
  @Get()
  async listPublic() {
    return ok(await this.coops.listPublicCooperatives(), 'Cooperatives and bulk lots retrieved');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Get('my')
  async myCooperative(@CurrentUser() user: AuthUser) {
    return ok(await this.coops.getMyCooperative(user), 'Cooperative profile retrieved');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Patch('my')
  async updateMyCooperative(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.coops.updateMyCooperative(user, body), 'Cooperative profile updated');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Post('my/members')
  async addMember(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.coops.addMember(user, body), 'Cooperative member added');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Patch('my/members/:id')
  async updateMember(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.coops.updateMember(user, id, body), 'Cooperative member updated');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Delete('my/members/:id')
  async deleteMember(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.coops.deleteMember(user, id), 'Cooperative member removed');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Post('my/aggregations')
  async createAggregation(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.coops.createAggregation(user, body), 'Bulk produce aggregation recorded');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Patch('my/aggregations/:id')
  async updateAggregation(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.coops.updateAggregation(user, id, body), 'Bulk lot updated');
  }

  @ApiBearerAuth()
  @Roles('COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Delete('my/aggregations/:id')
  async deleteAggregation(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.coops.deleteAggregation(user, id), 'Bulk lot removed');
  }
}
