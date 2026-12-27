import { Body, Controller, Get, Inject, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import * as fs from 'node:fs/promises';
import { CurrentUser, Public } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ok } from '../common/api-response';
import { UploadedFilePayload, UploadsService } from './uploads.service';

@ApiTags('uploads')
@Controller('uploads')
export class UploadsController {
  constructor(@Inject(UploadsService) private readonly uploads: UploadsService) {}

  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async uploadFile(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedFilePayload | undefined,
    @Body('purpose') purpose?: string,
  ) {
    return ok(await this.uploads.saveValidatedUpload(user, file, purpose), 'File uploaded safely');
  }

  @Public()
  @ApiConsumes('multipart/form-data')
  @Post('public-application')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async uploadPublicApplicationFile(
    @UploadedFile() file: UploadedFilePayload | undefined,
    @Body('purpose') purpose?: string,
  ) {
    return ok(await this.uploads.savePublicApplicationUpload(file, purpose), 'Application document uploaded safely');
  }

  @Public()
  @Get(':storedName')
  async downloadFile(
    @Param('storedName') storedName: string,
    @CurrentUser() user: AuthUser | undefined,
    @Res() res: Response,
  ) {
    const file = await this.uploads.resolveAttachmentForRead(storedName, user);
    let bytes: Buffer;
    if (file.storageUrl) {
      const cloudBytes = await this.uploads.fetchCloudBytes(file.storageUrl, file.purpose, file.storedName);
      if (!cloudBytes) {
        return res.status(404).json({ success: false, message: 'Cloud attachment not found' });
      }
      bytes = cloudBytes;
    } else {
      bytes = await fs.readFile(file.fullPath);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${file.isAttachmentDownload ? 'attachment' : 'inline'}; filename="${file.originalName}"`,
    );
    return res.send(bytes);
  }
}
