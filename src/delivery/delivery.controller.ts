import { Body, Controller, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { DeliveryService } from './delivery.service';

@ApiTags('delivery-arrangements')
@ApiBearerAuth()
@Controller()
export class DeliveryController {
  constructor(@Inject(DeliveryService) private readonly delivery: DeliveryService) {}

  @Post('orders/:orderId/delivery-arrangements')
  async createArrangement(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string, @Body() body: unknown) {
    return ok(await this.delivery.createArrangement(user, orderId, body), 'Delivery arrangement proposed');
  }

  @Get('orders/:orderId/delivery-arrangements')
  async getOrderDelivery(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return ok(await this.delivery.getOrderDeliveryBundle(user, orderId), 'Delivery arrangements retrieved');
  }

  @Patch('delivery-arrangements/:id')
  async updateArrangement(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.updateArrangement(user, id, body), 'Delivery arrangement updated');
  }

  @Post('transport/requests')
  async createTransportRequest(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.delivery.createTransportRequest(user, body), 'Transport request submitted');
  }

  @Get('transport/requests')
  async listOpenTransportRequests(@CurrentUser() user: AuthUser) {
    return ok(await this.delivery.listOpenTransportRequests(user), 'Transport requests retrieved');
  }

  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'LOGISTICS_ADMIN', 'ADMIN', 'SUPER_ADMIN')
  @Get('deliveries/my-assignments')
  async myAssignments(@CurrentUser() user: AuthUser) {
    return ok(await this.delivery.listMyTransportAssignments(user), 'Transport delivery assignments retrieved');
  }

  @Roles('TRANSPORT_PROVIDER', 'COOPERATIVE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @Post('transport/requests/:id/offers')
  async submitTransportOffer(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.submitTransportOffer(user, id, body), 'Transport offer submitted');
  }

  @Post('transport/order-bookings')
  async selectOfferAndBook(@CurrentUser() user: AuthUser, @Body() body: { transportOfferId: string }) {
    return ok(await this.delivery.selectTransportOfferAndBook(user, body), 'Transport provider selected');
  }

  @Patch('transport/order-bookings/:id')
  async updateBooking(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { action: 'CONFIRM' | 'CANCEL'; reason?: string },
  ) {
    return ok(await this.delivery.updateOrderTransportBooking(user, id, body), 'Transport booking updated');
  }

  @Post('deliveries/:id/transport-payment')
  async submitTransportPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.submitTransportPayment(user, id, body), 'Delivery payment submitted');
  }

  @Patch('deliveries/:id/transport-payment/verify')
  async verifyTransportPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.verifyTransportPayment(user, id, body), 'Delivery payment verification updated');
  }

  @Post('deliveries/:id/farmer-handover')
  async confirmFarmerHandover(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.confirmFarmerHandover(user, id, body), 'Farmer handover confirmed');
  }

  @Post('deliveries/:id/pickup-confirmation')
  async confirmPickup(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.confirmPickup(user, id, body), 'Pickup confirmed');
  }

  @Post('deliveries/:id/delivery-confirmation')
  async confirmDelivery(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.confirmDelivery(user, id, body), 'Delivery confirmed');
  }

  @Post('deliveries/:id/evidence')
  async addEvidence(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.addEvidence(user, id, body), 'Delivery evidence recorded');
  }

  @Post('deliveries/:id/disputes')
  async openDispute(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.delivery.openDispute(user, id, body), 'Delivery dispute opened');
  }

  @Roles('SUPER_ADMIN', 'ADMIN', 'SUPPORT_ADMIN', 'MARKETPLACE_ADMIN', 'LOGISTICS_ADMIN')
  @Patch('deliveries/disputes/:disputeId/resolve')
  async resolveDispute(
    @CurrentUser() user: AuthUser,
    @Param('disputeId') disputeId: string,
    @Body() body: { status: 'RESOLVED' | 'DISMISSED'; resolutionNote: string },
  ) {
    return ok(await this.delivery.resolveDispute(user, disputeId, body), 'Delivery dispute resolved');
  }
}
