import { z } from 'zod';
import { AUDIT_ACTIONS } from '../contracts/enums.js';
import { paged, paginationQuery } from '../contracts/pagination.js';
import { confirmTrue, id, idParam, isoDate, isoDateTime, text } from './common.js';

export const AuditEntry = z.object({
  id,
  ts: isoDateTime,
  userId: id.nullable(),
  userDisplayName: z.string().nullable(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  ip: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
  hmac: z.string(),
});

export const AuditListQuery = z.strictObject({
  userId: idParam.optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  entityType: text(1, 32).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  ...paginationQuery,
});
export const AuditList = paged(AuditEntry);

export const AuditVerifyResult = z.object({
  ok: z.boolean(),
  checked: z.number().int().min(0),
  firstBrokenId: id.optional(),
  lastHmac: z.string().optional(),
});

export const AuditPurgeInput = z.strictObject({ confirm: confirmTrue });
export const AuditPurgeResult = z.object({
  purged: z.number().int().min(0),
  upToId: id.nullable(),
});
