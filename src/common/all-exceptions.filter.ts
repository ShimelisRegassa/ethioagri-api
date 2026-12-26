import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { ApiDomainError } from './api-response';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    if (exception instanceof ApiDomainError) {
      return res.status(exception.getStatus()).json({
        success: false,
        message: exception.message,
        error: {
          code: exception.code,
          message: exception.message,
          ...(exception.details ? { details: exception.details } : {}),
        },
      });
    }

    if (
      exception &&
      typeof exception === 'object' &&
      'code' in exception &&
      (exception as { code?: string }).code === 'LIMIT_FILE_SIZE'
    ) {
      return res.status(HttpStatus.BAD_REQUEST).json({
        success: false,
        message: 'File size exceeds 10MB limit',
        error: { code: 'VALIDATION_ERROR', message: 'File size exceeds 10MB limit' },
      });
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as Record<string, unknown> | string;
      const msg =
        typeof body === 'string'
          ? body
          : (body?.message as string) || exception.message || 'Request failed';
      const code =
        status === HttpStatus.UNAUTHORIZED
          ? 'UNAUTHORIZED'
          : status === HttpStatus.FORBIDDEN
            ? 'FORBIDDEN'
            : status === HttpStatus.NOT_FOUND
              ? 'NOT_FOUND'
              : status === HttpStatus.TOO_MANY_REQUESTS
                ? 'RATE_LIMITED'
                : 'BAD_REQUEST';
      return res.status(status).json({
        success: false,
        message: msg,
        error: { code, message: msg },
      });
    }

    console.error('[UnhandledError]', exception);
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      success: false,
      message: 'Internal server error',
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
  }
}
