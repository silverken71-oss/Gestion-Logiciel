import { z } from 'zod';
import { ALERT_SEVERITIES, ALERT_STATUSES, ALERT_TYPES } from '../contracts/enums.js';
import { paged, paginationQuery } from '../contracts/pagination.js';
import { id, isoDateTime } from './common.js';

export const Alert = z.object({
  id,
  type: z.enum(ALERT_TYPES),
  severity: z.enum(ALERT_SEVERITIES),
  status: z.enum(ALERT_STATUSES),
  product: z.object({ id, name: z.string() }).nullable(),
  lot: z.object({ id, lotNumber: z.string(), expiryDate: z.string().nullable() }).nullable(),
  location: z.object({ id, name: z.string() }).nullable(),
  tierDays: z.number().int().nullable(),
  details: z.record(z.string(), z.unknown()),
  firstDetectedAt: isoDateTime,
  lastDetectedAt: isoDateTime,
  lastChangedAt: isoDateTime,
  resolvedAt: isoDateTime.nullable(),
});
export type Alert = z.infer<typeof Alert>;

export const AlertListQuery = z.strictObject({
  status: z.enum(ALERT_STATUSES).optional(),
  type: z.enum(ALERT_TYPES).optional(),
  severity: z.enum(ALERT_SEVERITIES).optional(),
  ...paginationQuery,
});
export const AlertList = paged(Alert);

/** Pastille de navigation (EF-78). */
export const AlertSummary = z.object({
  critical: z.number().int().min(0),
  warning: z.number().int().min(0),
  info: z.number().int().min(0),
  byType: z.partialRecord(z.enum(ALERT_TYPES), z.number().int().min(0)),
});

export const RecomputeResult = z.object({
  created: z.number().int().min(0),
  updated: z.number().int().min(0),
  resolved: z.number().int().min(0),
});
