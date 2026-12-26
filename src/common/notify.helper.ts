import { DbExecutor } from '../database/db.service';

export interface NotificationPayload {
  userId: string;
  type: string;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, unknown>;
  linkPath?: string;
  dedupeKey?: string | null;
}

/**
 * Dispatches an in-app notification honoring the recipient's notification preferences
 * and preventing duplicates when a deterministic dedupeKey is provided.
 */
export async function emitNotification(db: DbExecutor, payload: NotificationPayload): Promise<boolean> {
  if (!payload.userId) return false;
  const prefRes = await db.query<{ in_app: boolean }>(
    `SELECT in_app FROM notification_preferences WHERE user_id = $1`,
    [payload.userId],
  );
  if (prefRes.rowCount > 0 && prefRes.rows[0].in_app === false) {
    return false;
  }

  const paramsJson = JSON.stringify(payload.params ?? {});
  const linkPath = payload.linkPath || '/dashboard';

  if (payload.dedupeKey) {
    const res = await db.query(
      `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path, dedupe_key)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [payload.userId, payload.type, payload.titleKey, payload.bodyKey, paramsJson, linkPath, payload.dedupeKey],
    );
    return res.rowCount > 0;
  }

  const res = await db.query(
    `INSERT INTO notifications (user_id, type, title_key, body_key, params_json, link_path)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [payload.userId, payload.type, payload.titleKey, payload.bodyKey, paramsJson, linkPath],
  );
  return res.rowCount > 0;
}

/**
 * Dispatches an in-app notification to all active platform administrators.
 */
export async function emitAdminNotification(
  db: DbExecutor,
  payload: Omit<NotificationPayload, 'userId'>,
): Promise<void> {
  const admins = await db.query<{ id: string }>(
    `SELECT DISTINCT u.id
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE r.name IN ('ADMIN', 'SUPER_ADMIN')
       AND u.account_status = 'ACTIVE'`,
  );
  for (const admin of admins.rows) {
    await emitNotification(db, {
      ...payload,
      userId: admin.id,
      dedupeKey: payload.dedupeKey ? `${payload.dedupeKey}-${admin.id}` : null,
    });
  }
}
