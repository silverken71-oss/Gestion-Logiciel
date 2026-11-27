import { z } from 'zod';
import { ADMIN_EXPORT_REPORTS, EXPORT_FORMATS, EXPORT_REPORTS } from '../contracts/enums.js';
import { idParam, isoDate } from './common.js';

/**
 * `:report` ∈ stock, orders, expiry, movements, audit, inventory-{id}, kit-check-{id}.
 * `movements` et `audit` sont réservés à l'admin (contrôlé par register-route, cf. `adminWhen`).
 */
export const REPORT_PARAM_RE = new RegExp(
  `^(${EXPORT_REPORTS.join('|')}|inventory-[1-9]\\d{0,15}|kit-check-[1-9]\\d{0,15})$`,
);
export const ExportParams = z.strictObject({ report: z.string().max(40).regex(REPORT_PARAM_RE) });

const adminReports = new Set<string>(ADMIN_EXPORT_REPORTS);
export function isAdminReport(report: string): boolean {
  return adminReports.has(report);
}

/** Filtres communs ; chaque rapport n'utilise que ceux qui le concernent. */
export const ExportQuery = z.strictObject({
  format: z.enum(EXPORT_FORMATS),
  locationId: idParam.optional(),
  categoryId: idParam.optional(),
  productId: idParam.optional(),
  userId: idParam.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
