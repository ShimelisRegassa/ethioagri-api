import { Body, Controller, Delete, Get, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Permissions, Public } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { CmsService } from './cms.service';

@ApiTags('homepage-cms-and-ads')
@Controller()
export class CmsController {
  constructor(@Inject(CmsService) private readonly cms: CmsService) {}

  @Public()
  @Get('homepage/bundle')
  async homepageBundle() {
    return ok(await this.cms.getHomepageBundle(), 'Homepage content bundle retrieved');
  }

  @Public()
  @Post('ads/:id/view')
  async trackView(@Param('id') id: string) {
    return ok(await this.cms.recordAdView(id), 'Advertisement impression tracked');
  }

  @Public()
  @Post('ads/:id/click')
  async trackClick(@Param('id') id: string) {
    return ok(await this.cms.recordAdClick(id), 'Advertisement click tracked');
  }

  @ApiBearerAuth()
  @Post('ads')
  async submitAd(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.cms.submitAd(user, body), 'Advertisement submitted for officer review');
  }

  @ApiBearerAuth()
  @Get('ads/my')
  async myAds(@CurrentUser() user: AuthUser) {
    return ok(await this.cms.listMyAds(user.id), 'My advertisements retrieved');
  }

  // Platform Officer Carousel & Content CMS
  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Get('admin/cms/slides')
  async listSlides() {
    return ok(await this.cms.listAllSlides(), 'Carousel slides retrieved');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Post('admin/cms/slides')
  async createSlide(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.cms.createSlide(user, body), 'Carousel slide saved');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Patch('admin/cms/slides/reorder')
  async reorderSlides(@CurrentUser() user: AuthUser, @Body() body: { orderedIds: string[] }) {
    return ok(await this.cms.reorderSlides(user, body?.orderedIds || []), 'Carousel slides reordered');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Patch('admin/cms/slides/:id')
  async updateSlide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.cms.updateSlide(user, id, body), 'Carousel slide updated');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Delete('admin/cms/slides/:id')
  async deleteSlide(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.cms.deleteSlide(user, id), 'Carousel slide removed');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Get('admin/cms/content')
  async listContent() {
    return ok(await this.cms.listAllContent(), 'CMS content items retrieved');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Post('admin/cms/content')
  async createContent(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.cms.createContentItem(user, body), 'Content item saved');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Patch('admin/cms/content/:id')
  async updateContent(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.cms.updateContentItem(user, id, body), 'Content item updated');
  }

  @ApiBearerAuth()
  @Permissions('cms.manage', 'content.manage')
  @Patch('admin/featured')
  async toggleFeatured(
    @CurrentUser() user: AuthUser,
    @Body() body: { kind: 'CONSULTANT' | 'COOPERATIVE'; id: string; isFeatured: boolean },
  ) {
    return ok(await this.cms.toggleFeaturedProvider(user, body), 'Featured status updated');
  }

  @ApiBearerAuth()
  @Permissions('ads.manage', 'listing.moderate', 'content.manage')
  @Get('admin/ads')
  async allAds() {
    return ok(await this.cms.listAllAds(), 'Advertisements retrieved');
  }

  @ApiBearerAuth()
  @Permissions('ads.manage', 'listing.moderate', 'content.manage')
  @Patch('admin/ads/:id/review')
  async reviewAd(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    return ok(await this.cms.reviewAd(user, id, body), 'Advertisement review recorded');
  }
}
