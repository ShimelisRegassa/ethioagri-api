import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, Public } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.types';
import { ApiDomainError, ok } from '../common/api-response';
import { AiService } from './ai.service';

@ApiTags('ai')
@Controller('ai')
export class AiController {
  constructor(@Inject(AiService) private readonly ai: AiService) {}

  private async handleStreamOrJson<T>(
    body: unknown,
    res: Response,
    successMsg: string,
    executor: (onDelta?: (chunk: string) => void) => Promise<T>,
  ) {
    const wantsStream =
      typeof body === 'object' &&
      body !== null &&
      (body as { stream?: unknown }).stream === true;

    if (!wantsStream) {
      const data = await executor(undefined);
      return res.status(HttpStatus.OK).json(ok(data, successMsg));
    }

    res.status(HttpStatus.OK);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const data = await executor((chunk) => {
        writeEvent({ type: 'delta', text: chunk });
      });
      writeEvent({ type: 'done', data });
    } catch (err) {
      const errorPayload =
        err instanceof ApiDomainError
          ? { code: err.code, message: err.message, status: err.getStatus() }
          : { code: 'INTERNAL_ERROR', message: 'Unexpected AI failure', status: 500 };
      writeEvent({ type: 'error', error: errorPayload });
    } finally {
      res.end();
    }
    return undefined;
  }

  @Public()
  @Get('status')
  status() {
    return ok(this.ai.getPublicStatus(), 'AI service status');
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('ask')
  async ask(
    @CurrentUser() user: AuthUser | undefined,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    return this.handleStreamOrJson(body, res, 'Advisory response generated', (onDelta) =>
      this.ai.aiAsk(user, body, onDelta),
    );
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('crop-diagnosis')
  async cropDiagnosis(@CurrentUser() user: AuthUser | undefined, @Body() body: unknown) {
    return ok(await this.ai.aiCropDiagnosis(user, body), 'Preliminary crop guidance generated');
  }

  @ApiBearerAuth()
  @Get('conversations')
  async listConversations(@CurrentUser() user: AuthUser) {
    return ok(await this.ai.listConversations(user), 'Conversations retrieved');
  }

  @ApiBearerAuth()
  @Post('conversations')
  async createConversation(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return ok(await this.ai.createConversation(user, body), 'Conversation created');
  }

  @ApiBearerAuth()
  @Get('conversations/:id')
  async getConversation(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.ai.getConversation(user, id), 'Conversation retrieved');
  }

  @ApiBearerAuth()
  @Patch('conversations/:id')
  async updateConversation(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return ok(await this.ai.updateConversation(user, id, body), 'Conversation updated');
  }

  @ApiBearerAuth()
  @Delete('conversations/:id')
  async deleteConversation(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return ok(await this.ai.deleteConversation(user, id), 'Conversation deleted');
  }

  @ApiBearerAuth()
  @Post('conversations/:id/messages')
  async sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    return this.handleStreamOrJson(body, res, 'Assistant response generated', (onDelta) =>
      this.ai.sendMessage(user, id, body, onDelta),
    );
  }

  @ApiBearerAuth()
  @Post('conversations/:id/regenerate')
  async regenerateLast(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    return this.handleStreamOrJson(body, res, 'Response regenerated', (onDelta) =>
      this.ai.regenerateLastResponse(user, id, body, onDelta),
    );
  }
}
