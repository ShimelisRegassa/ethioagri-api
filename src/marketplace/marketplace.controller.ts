import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { MarketplaceService } from './marketplace.service';

@ApiTags('marketplace')
@Controller()
export class MarketplaceController {
  constructor(@Inject(MarketplaceService) private readonly marketplace: MarketplaceService) {}

  @Public()
  @Get('categories')
  async categories() {
    return ok(await this.marketplace.listCategories(), 'Product categories retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'COOPERATIVE_MANAGER')
  @Post('listings')
  async createListing(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.marketplace.createListing(user, body), 'Listing created');
  }

  @Public()
  @Get('listings')
  async browseListings(
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('location') location?: string,
    @Query('unit') unit?: string,
    @Query('verifiedOnly') verifiedOnly?: string,
    @Query('sortBy') sortBy?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return ok(
      await this.marketplace.browseListings({ q, category, location, unit, verifiedOnly, sortBy, page, limit }),
      'Listings retrieved',
    );
  }

  @Public()
  @Get('listings/search')
  async searchListings(
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('location') location?: string,
    @Query('unit') unit?: string,
    @Query('verifiedOnly') verifiedOnly?: string,
    @Query('sortBy') sortBy?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return ok(
      await this.marketplace.browseListings({ q, category, location, unit, verifiedOnly, sortBy, page, limit }),
      'Listings search results',
    );
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'COOPERATIVE_MANAGER')
  @Get('listings/my')
  async myListings(@CurrentUser() user: AuthUser) {
    return ok(await this.marketplace.listMyListings(user), 'My listings retrieved');
  }

  @Public()
  @Get('listings/:id')
  async getListing(@Param('id') id: string, @CurrentUser() user?: AuthUser) {
    return ok(await this.marketplace.getListingById(id, user), 'Product retrieved successfully');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Patch('listings/:id')
  async updateListing(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.marketplace.updateListing(user, id, body), 'Listing updated');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'COOPERATIVE_MANAGER', 'ADMIN')
  @Delete('listings/:id')
  async archiveListing(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.marketplace.archiveListing(user, id), 'Listing archived');
  }

  @ApiBearerAuth()
  @Roles('BUYER', 'COOPERATIVE_MANAGER')
  @Post('listings/:id/offers')
  async submitOffer(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.marketplace.submitOffer(user, id, body), 'Offer submitted');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'MARKETPLACE_ADMIN', 'ADMIN')
  @Get('offers')
  async listOffers(@CurrentUser() user: AuthUser) {
    return ok(await this.marketplace.listOffersForUser(user), 'Offers retrieved');
  }

  @ApiBearerAuth()
  @Roles('FARMER', 'BUYER', 'COOPERATIVE_MANAGER', 'MARKETPLACE_ADMIN', 'ADMIN')
  @Patch('offers/:id')
  async respondToOffer(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.marketplace.respondToOffer(user, id, body), 'Offer updated');
  }

  @Public()
  @Get('buyer-requests')
  async listBuyerRequests(@CurrentUser() user?: AuthUser) {
    return ok(await this.marketplace.listBuyerRequests(user), 'Buyer requests retrieved');
  }

  @ApiBearerAuth()
  @Roles('BUYER', 'COOPERATIVE_MANAGER')
  @Post('buyer-requests')
  async createBuyerRequest(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.marketplace.createBuyerRequest(user, body), 'Buyer procurement request created');
  }

  @ApiBearerAuth()
  @Roles('BUYER', 'COOPERATIVE_MANAGER', 'MARKETPLACE_ADMIN', 'ADMIN')
  @Patch('buyer-requests/:id/close')
  async closeBuyerRequest(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { status?: 'FULFILLED' | 'CANCELLED' },
  ) {
    return ok(await this.marketplace.closeBuyerRequest(user, id, body?.status || 'FULFILLED'), 'Buyer request closed');
  }
}
