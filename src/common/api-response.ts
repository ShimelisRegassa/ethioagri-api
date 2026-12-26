import { HttpException, HttpStatus } from '@nestjs/common';

export interface ErrorDetail {
  field?: string;
  issue: string;
}

export class ApiDomainError extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    public readonly details?: ErrorDetail[],
  ) {
    super({ code, message, details }, status);
  }
}

export function ok<T>(data: T, message = 'OK', meta?: Record<string, unknown>) {
  return meta ? { success: true, message, data, meta } : { success: true, message, data };
}
