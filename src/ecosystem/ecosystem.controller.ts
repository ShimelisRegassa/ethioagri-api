import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { EcosystemService } from './ecosystem.service';

@ApiTags('phase2-ecosystem')
@Controller()
export class EcosystemController {
  constructor(@Inject(EcosystemService) private readonly eco: EcosystemService) {}

  // Livestock
  @ApiBearerAuth()
  @Roles('FARMER')
  @Get('livestock')
  async listLivestock(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listLivestock(user.id), 'Livestock records retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Post('livestock')
  async addLivestock(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.eco.addLivestock(user.id, body), 'Livestock record added');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Patch('livestock/:id')
  async updateLivestock(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { healthStatus?: string; headCount?: number },
  ) {
    return ok(await this.eco.updateLivestock(user.id, id, body), 'Livestock record updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER')
  @Delete('livestock/:id')
  async deleteLivestock(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.deleteLivestock(user.id, id), 'Livestock record removed');
  }

  // Machinery
  @Public()
  @Get('machinery')
  async listMachinery() {
    return ok(await this.eco.listMachinery(), 'Machinery catalog retrieved');
  }

  @ApiBearerAuth()
  @Roles('MACHINERY_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Get('machinery/my')
  async listMyMachinery(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listMyMachinery(user.id), 'My equipment retrieved');
  }

  @ApiBearerAuth()
  @Roles('MACHINERY_PROVIDER', 'INPUT_SUPPLIER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Post('machinery')
  async createMachinery(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.eco.createMachinery(user, body), 'Equipment registered');
  }

  @ApiBearerAuth()
  @Roles('MACHINERY_PROVIDER', 'INPUT_SUPPLIER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Patch('machinery/:id')
  async updateMachinery(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.updateMachinery(user, id, body), 'Equipment updated');
  }

  @ApiBearerAuth()
  @Roles('MACHINERY_PROVIDER', 'INPUT_SUPPLIER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Delete('machinery/:id')
  async archiveMachinery(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.archiveMachinery(user, id), 'Equipment archived');
  }

  @ApiBearerAuth()
  @Roles('MACHINERY_PROVIDER', 'ADMIN')
  @Get('machinery/:id/maintenance')
  async listMachineryMaintenance(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.listMaintenanceLogs(user, id), 'Maintenance logs retrieved');
  }

  @ApiBearerAuth()
  @Roles('MACHINERY_PROVIDER', 'ADMIN')
  @Post('machinery/:id/maintenance')
  async addMachineryMaintenance(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.addMaintenanceLog(user, id, body), 'Maintenance log recorded');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'MACHINERY_PROVIDER', 'ADMIN')
  @Get('machinery/bookings')
  async listMachineryBookings(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listMachineryBookings(user), 'Machinery bookings retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'COOPERATIVE_MANAGER', 'BUYER')
  @Post('machinery/:id/bookings')
  async bookMachinery(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.bookMachinery(user, id, body), 'Machinery booking submitted');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'COOPERATIVE_MANAGER', 'BUYER', 'MACHINERY_PROVIDER', 'ADMIN')
  @Patch('machinery/bookings/:id')
  async updateMachineryBooking(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { status: string; quotedAmountEtb?: number; quoteNotes?: string },
  ) {
    return ok(
      await this.eco.updateMachineryBooking(user, id, body?.status || '', {
        quotedAmountEtb: body?.quotedAmountEtb,
        quoteNotes: body?.quoteNotes,
      }),
      'Machinery booking updated',
    );
  }

  @ApiBearerAuth()
  @Post('machinery/bookings/:id/payment')
  async submitMachineryPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.submitServiceBookingPayment(user, 'MACHINERY', id, body), 'Machinery rental payment submitted');
  }

  @ApiBearerAuth()
  @Patch('machinery/bookings/:id/payment/verify')
  async verifyMachineryPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.verifyServiceBookingPayment(user, 'MACHINERY', id, body), 'Machinery payment verification updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'COOPERATIVE_MANAGER', 'BUYER', 'MACHINERY_PROVIDER', 'ADMIN')
  @Delete('machinery/bookings/:id')
  async deleteMachineryBooking(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.deleteServiceBooking(user, 'MACHINERY', id), 'Machinery booking removed from history');
  }

  // Transport
  @Public()
  @Get('transport')
  async listTransport() {
    return ok(await this.eco.listTransport(), 'Transport services retrieved');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Get('transport/my')
  async listMyTransport(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listMyTransport(user.id), 'My transport vehicles retrieved');
  }

  // Transport Route Pricing (Method A: Published Fixed Route Prices)
  @Public()
  @Get('transport/route-prices')
  async listRoutePrices(
    @Query('pickup') pickup?: string,
    @Query('destination') destination?: string,
    @Query('minCapacity') minCapacity?: string,
  ) {
    return ok(await this.eco.listPublishedRoutePrices(pickup, destination, minCapacity), 'Published route prices retrieved');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Get('transport/route-prices/my')
  async listMyRoutePrices(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listMyRoutePrices(user.id), 'My route prices retrieved');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Post('transport/route-prices')
  async createRoutePrice(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.eco.createRoutePrice(user, body), 'Route price published');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Patch('transport/route-prices/:id')
  async updateRoutePrice(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.updateRoutePrice(user, id, body), 'Route price updated');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Delete('transport/route-prices/:id')
  async deleteRoutePrice(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.deleteRoutePrice(user, id), 'Route price removed');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'INPUT_SUPPLIER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Post('transport')
  async createTransport(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.eco.createTransport(user, body), 'Transport service registered');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Patch('transport/:id')
  async updateTransport(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.updateTransport(user, id, body), 'Transport service updated');
  }

  @ApiBearerAuth()
  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Delete('transport/:id')
  async archiveTransport(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.archiveTransport(user, id), 'Transport vehicle archived');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'TRANSPORT_PROVIDER', 'LOGISTICS_ADMIN', 'ADMIN')
  @Get('transport/bookings')
  async listTransportBookings(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listTransportBookings(user), 'Transport bookings retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER')
  @Post('transport/:id/bookings')
  async bookTransport(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.bookTransport(user, id, body), 'Transport request submitted');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'TRANSPORT_PROVIDER', 'LOGISTICS_ADMIN', 'ADMIN')
  @Patch('transport/bookings/:id')
  async updateTransportBooking(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { status: string; deliveryEvidenceUrl?: string },
  ) {
    return ok(await this.eco.updateTransportBooking(user, id, body.status, body.deliveryEvidenceUrl), 'Transport booking updated');
  }

  @ApiBearerAuth()
  @Post('transport/bookings/:id/payment')
  async submitDirectTransportPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.submitServiceBookingPayment(user, 'TRANSPORT', id, body), 'Transport payment submitted');
  }

  @ApiBearerAuth()
  @Patch('transport/bookings/:id/payment/verify')
  async verifyDirectTransportPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.verifyServiceBookingPayment(user, 'TRANSPORT', id, body), 'Transport payment verification updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'TRANSPORT_PROVIDER', 'LOGISTICS_ADMIN', 'ADMIN')
  @Delete('transport/bookings/:id')
  async deleteTransportBooking(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.deleteServiceBooking(user, 'TRANSPORT', id), 'Transport booking removed from history');
  }

  // Warehouses
  @Public()
  @Get('warehouses')
  async listWarehouses() {
    return ok(await this.eco.listWarehouses(), 'Warehouses retrieved');
  }

  @ApiBearerAuth()
  @Roles('WAREHOUSE_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Get('warehouses/my')
  async listMyWarehouses(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listMyWarehouses(user.id), 'My warehouses retrieved');
  }

  @ApiBearerAuth()
  @Roles('WAREHOUSE_PROVIDER', 'INPUT_SUPPLIER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Post('warehouses')
  async createWarehouse(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.eco.createWarehouse(user, body), 'Warehouse registered');
  }

  @ApiBearerAuth()
  @Roles('WAREHOUSE_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Patch('warehouses/:id')
  async updateWarehouse(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.updateWarehouse(user, id, body), 'Warehouse updated');
  }

  @ApiBearerAuth()
  @Roles('WAREHOUSE_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Delete('warehouses/:id')
  async archiveWarehouse(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.archiveWarehouse(user, id), 'Warehouse archived');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'WAREHOUSE_PROVIDER', 'ADMIN')
  @Get('warehouses/bookings')
  async listWarehouseBookings(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listWarehouseBookings(user), 'Storage bookings retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER')
  @Post('warehouses/:id/bookings')
  async bookWarehouse(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.bookWarehouse(user, id, body), 'Storage booking submitted');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'WAREHOUSE_PROVIDER', 'ADMIN')
  @Patch('warehouses/bookings/:id')
  async updateWarehouseBooking(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { status: string }) {
    return ok(await this.eco.updateWarehouseBooking(user, id, body.status), 'Storage booking updated');
  }

  @ApiBearerAuth()
  @Post('warehouses/bookings/:id/payment')
  async submitWarehousePayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.submitServiceBookingPayment(user, 'WAREHOUSE', id, body), 'Storage payment submitted');
  }

  @ApiBearerAuth()
  @Patch('warehouses/bookings/:id/payment/verify')
  async verifyWarehousePayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.verifyServiceBookingPayment(user, 'WAREHOUSE', id, body), 'Storage payment verification updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'WAREHOUSE_PROVIDER', 'ADMIN')
  @Delete('warehouses/bookings/:id')
  async deleteWarehouseBooking(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.eco.deleteServiceBooking(user, 'WAREHOUSE', id), 'Storage booking removed from history');
  }

  @ApiBearerAuth()
  @Roles('WAREHOUSE_PROVIDER', 'ADMIN')
  @Get('warehouses/lots')
  async listWarehouseLots(@CurrentUser() user: AuthUser) {
    return ok(await this.eco.listWarehouseLots(user), 'Warehouse inventory lots retrieved');
  }

  @ApiBearerAuth()
  @Roles('WAREHOUSE_PROVIDER', 'ADMIN')
  @Post('warehouses/:id/lots')
  async createWarehouseLot(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.eco.createWarehouseLot(user, id, body), 'Inventory lot recorded');
  }

  @ApiBearerAuth()
  @Roles('WAREHOUSE_PROVIDER', 'ADMIN')
  @Patch('warehouses/lots/:lotId')
  async updateWarehouseLot(
    @CurrentUser() user: AuthUser,
    @Param('lotId') lotId: string,
    @Body() body: { status: 'STORED' | 'INSPECTED' | 'RELEASED'; conditionNotes?: string },
  ) {
    return ok(await this.eco.updateWarehouseLot(user, lotId, body), 'Inventory lot updated');
  }

  // Knowledge Center
  @Public()
  @Get('knowledge')
  async listKnowledge(@Query('category') category?: string, @Query('q') q?: string) {
    return ok(await this.eco.listKnowledge({ category, q }), 'Knowledge articles retrieved');
  }

  @ApiBearerAuth()
  @Roles('CONSULTANT', 'EXPERT', 'CONTENT_ADMIN', 'SUPER_ADMIN', 'ADMIN')
  @Post('knowledge')
  async createKnowledge(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.eco.createKnowledge(user, body), 'Knowledge article published');
  }
}
