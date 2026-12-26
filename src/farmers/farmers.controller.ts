import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { FarmersService } from './farmers.service';

@ApiTags('farmers-and-farms')
@Controller()
export class FarmersController {
  constructor(@Inject(FarmersService) private readonly farmers: FarmersService) {}

  @Public()
  @Get('crops')
  async cropsCatalog() {
    return ok(await this.farmers.listCropsCatalog(), 'Crops catalog retrieved');
  }

  @Public()
  @Get('crops/calendar')
  async cropCalendar() {
    return ok(await this.farmers.getEthiopianCropCalendar(), 'Ethiopian agricultural crop calendar retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'ADMIN')
  @Get('farmers/profile')
  async getProfile(@CurrentUser() user: AuthUser) {
    return ok(await this.farmers.getProfile(user.id), 'Farmer profile retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'ADMIN')
  @Put('farmers/profile')
  async updateProfile(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.farmers.updateProfile(user.id, body), 'Farmer profile updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Post('farms')
  async createFarm(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.farmers.createFarm(user.id, body), 'Farm registered');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Get('farms')
  async listFarms(@CurrentUser() user: AuthUser) {
    return ok(await this.farmers.listFarms(user.id), 'Farms retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Get('farms/:id')
  async getFarm(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.farmers.getFarmOwned(user.id, id), 'Farm retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Patch('farms/:id')
  async updateFarm(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.farmers.updateFarm(user.id, id, body), 'Farm updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Delete('farms/:id')
  async deleteFarm(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.farmers.archiveFarm(user.id, id), 'Farm archived');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Post('farms/:id/crops')
  async addCrop(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.farmers.addCropToFarm(user.id, id, body), 'Crop added to farm');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Get('farms/:id/crops')
  async listFarmCrops(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.farmers.listFarmCrops(user.id, id), 'Farm crops retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Patch('farms/crops/:cropRecordId')
  async updateFarmCrop(@CurrentUser() user: AuthUser, @Param('cropRecordId') cropRecordId: string, @Body() body: unknown) {
    return ok(await this.farmers.updateFarmCrop(user.id, cropRecordId, body), 'Crop record updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Delete('farms/crops/:cropRecordId')
  async deleteFarmCrop(@CurrentUser() user: AuthUser, @Param('cropRecordId') cropRecordId: string) {
    return ok(await this.farmers.deleteFarmCrop(user.id, cropRecordId), 'Crop record removed');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Post('farms/:id/expenses')
  async addExpense(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.farmers.addExpense(user.id, id, body), 'Expense recorded');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Get('farms/:id/expenses')
  async listExpenses(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.farmers.listExpenses(user.id, id), 'Expenses retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Delete('farms/expenses/:expenseId')
  async deleteExpense(@CurrentUser() user: AuthUser, @Param('expenseId') expenseId: string) {
    return ok(await this.farmers.deleteExpense(user.id, expenseId), 'Expense deleted');
  }
}
