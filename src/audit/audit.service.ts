import { Inject, Injectable } from '@nestjs/common';
import { DbExecutor, DbService } from '../database/db.service';

const SENSITIVE_KEY_RE = /password|otp|secret|token|pin|cvv|credential/i;

function sanitizeForAudit(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(sanitizeForAudit);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForAudit(v);
      }
    }
    return out;
  }
  return value;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async log(
    params: {
      actorId: string | null;
      actorRole?: string | null;
      module?: string;
      action: string;
      targetType: string;
      targetId: string;
      reason?: string;
      previousValues?: Record<string, unknown> | null;
      updatedValues?: Record<string, unknown> | null;
      result?: 'SUCCESS' | 'FAILURE';
      ipAddress?: string | null;
      metadata?: Record<string, unknown>;
    },
    executor?: DbExecutor,
  ) {
    const db = executor ?? this.db;
    const inferredModule = params.module || params.targetType || 'GENERAL';
    await db.query(
      `INSERT INTO audit_logs (
         actor_id, actor_role, module, action, target_type, target_id,
         reason, previous_values, updated_values, result, ip_address, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12::jsonb)`,
      [
        params.actorId,
        params.actorRole ?? null,
        inferredModule,
        params.action,
        params.targetType,
        params.targetId,
        params.reason ?? '',
        params.previousValues ? JSON.stringify(sanitizeForAudit(params.previousValues)) : null,
        params.updatedValues ? JSON.stringify(sanitizeForAudit(params.updatedValues)) : null,
        params.result ?? 'SUCCESS',
        params.ipAddress ?? null,
        JSON.stringify(sanitizeForAudit(params.metadata ?? {})),
      ],
    );
  }
}
