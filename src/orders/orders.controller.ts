import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { OrdersService } from './orders.service';

@ApiTags('orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Roles('BUYER', 'COOPERATIVE_MANAGER')
  @Post()
  async createOrder(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.orders.createOrder(user, body), 'Order created');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'LOGISTICS_ADMIN', 'ADMIN')
  @Get()
  async listOrders(@CurrentUser() user: AuthUser) {
    return ok(await this.orders.listOrders(user, false), 'Orders retrieved');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'LOGISTICS_ADMIN', 'ADMIN')
  @Get('history')
  async orderHistory(@CurrentUser() user: AuthUser) {
    return ok(await this.orders.listOrders(user, true), 'Order history retrieved');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'TRANSPORT_PROVIDER', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'LOGISTICS_ADMIN', 'ADMIN')
  @Get(':id')
  async getOrder(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.orders.getOrderById(user, id), 'Order retrieved');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'LOGISTICS_ADMIN', 'ADMIN')
  @Patch(':id/status')
  async updateStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.orders.updateOrderStatus(user, id, body), 'Order status updated');
  }

  @Roles('FARMER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'ADMIN')
  @Patch(':id/payment-account')
  async selectPaymentAccount(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.orders.selectPaymentAccount(user, id, body), 'Payment account selected');
  }

  @Roles('BUYER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'ADMIN')
  @Post(':id/payments')
  async submitPayment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.orders.submitPaymentRecord(user, id, body), 'Payment proof recorded (pending confirmation)');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'ADMIN')
  @Get(':id/payments')
  async listPayments(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.orders.listOrderPayments(user, id), 'Order payments retrieved');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER')
  @Post(':id/refunds')
  async requestRefund(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.orders.requestRefund(user, id, body), 'Refund request submitted');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'ADMIN')
  @Get(':id/refunds')
  async listOrderRefunds(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.orders.listOrderRefunds(user, id), 'Order refund requests retrieved');
  }

  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Delete(':id')
  async deleteOrder(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.orders.deleteOrder(user, id), 'Order removed from history');
  }
}

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Get('history/me')
  async myPaymentHistory(@CurrentUser() user: AuthUser) {
    return ok(await this.orders.listMyPaymentHistory(user), 'Payment history retrieved');
  }

  @Roles('FARMER', 'COOPERATIVE_MANAGER', 'FINANCE_ADMIN', 'ADMIN')
  @Patch(':paymentId/confirm')
  async confirmPayment(
    @CurrentUser() user: AuthUser,
    @Param('paymentId') paymentId: string,
    @Body() body: unknown,
  ) {
    return ok(await this.orders.confirmPayment(user, paymentId, body), 'Payment reconciliation updated');
  }
}

@ApiTags('reviews')
@Controller('reviews')
export class ReviewsController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @ApiBearerAuth()
  @Post()
  async createReview(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.orders.createReview(user, body), 'Review submitted');
  }

  @Public()
  @Get()
  async listReviews(@Query('targetType') targetType: string, @Query('targetId') targetId: string) {
    return ok(await this.orders.listReviews(targetType || 'ORDER', targetId || ''), 'Reviews retrieved');
  }
}

@ApiTags('bank-accounts')
@ApiBearerAuth()
@Controller('bank-accounts')
export class BankAccountsController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Get('me')
  async myAccounts(@CurrentUser() user: AuthUser) {
    return ok(await this.orders.listMyBankAccounts(user.id), 'Bank accounts retrieved');
  }

  @Post()
  async addAccount(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.orders.createBankAccount(user, body), 'Bank account added');
  }

  @Patch(':id')
  async updateAccount(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.orders.updateBankAccount(user, id, body), 'Bank account updated');
  }

  @Patch(':id/default')
  async makeDefault(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.orders.setDefaultBankAccount(user, id), 'Default bank account updated');
  }

  @Delete(':id')
  async removeAccount(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.orders.deleteBankAccount(user, id), 'Bank account removed');
  }

  @Get('recipient/:userId')
  async recipientAccounts(
    @CurrentUser() user: AuthUser,
    @Param('userId') userId: string,
    @Query('orderId') orderId?: string,
  ) {
    return ok(await this.orders.listRecipientBankAccounts(user, userId, orderId), 'Recipient payout accounts retrieved');
  }
}
