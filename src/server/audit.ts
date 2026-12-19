import type { Request } from 'express';
import { db } from '../db/index.ts';
import { auditLogs } from '../db/schema.ts';

export interface AuditEventInput {
  userId?: string | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
  details?: Record<string, unknown>;
  req?: Request;
}

export function getClientIp(req?: Request): string {
  if (!req) return 'unknown';
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]!.trim().slice(0, 64);
  }
  return (req.socket.remoteAddress ?? 'unknown').slice(0, 64);
}

export function getUserAgent(req?: Request): string {
  if (!req) return 'unknown';
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 255) : 'unknown';
}

export function getDeviceId(req?: Request): string | null {
  if (!req) return null;
  const dev = req.headers['x-device-id'];
  if (typeof dev === 'string' && /^[a-zA-Z0-9._-]{6,80}$/.test(dev.trim())) {
    return dev.trim();
  }
  return null;
}

export async function recordAuditLog(event: AuditEventInput): Promise<void> {
  try {
    const deviceId = getDeviceId(event.req);
    const enrichedDetails =
      deviceId || event.details
        ? {
            ...(event.details ?? {}),
            ...(deviceId ? { deviceId } : {}),
          }
        : null;

    await db.insert(auditLogs).values({
      userId: event.userId ?? null,
      actorLabel: event.actorLabel.slice(0, 160),
      action: event.action.slice(0, 80),
      entityType: event.entityType.slice(0, 80),
      entityId: event.entityId ? event.entityId.slice(0, 128) : null,
      severity: event.severity ?? 'INFO',
      ipAddress: getClientIp(event.req),
      userAgent: getUserAgent(event.req),
      detailsJson: enrichedDetails,
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}
