/** Routes d'export (EF-80 à EF-84) : `GET /exports/:report?format=csv|xlsx|pdf`. */
import type { FastifyInstance } from 'fastify';
import { routes, type ExportFormat } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { AppError } from '../../errors.js';
import { toCsv } from '../../export/csv.js';
import { toPdf, PDF_CONTENT_TYPE } from '../../export/pdf.js';
import { buildReport, localToday } from '../../export/report-definitions.js';
import { toXlsx, XLSX_CONTENT_TYPE } from '../../export/xlsx.js';

const CONTENT_TYPES: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: XLSX_CONTENT_TYPE,
  pdf: PDF_CONTENT_TYPE,
};

export function registerExportsRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerRoute(app, routes.exportReport, async ({ actor, params, query, ip, reply }) => {
    const now = deps.clock.now();
    // Lecture + audit dans la même transaction (pas d'export sans trace).
    const { doc, timezone } = deps.withTx((tx) => {
      const user = tx.get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', [
        actor.userId,
      ]);
      const built = buildReport(
        tx,
        params.report,
        {
          locationId: query.locationId,
          categoryId: query.categoryId,
          productId: query.productId,
          userId: query.userId,
          from: query.from,
          to: query.to,
        },
        { now, generatedBy: user?.display_name ?? `Utilisateur ${actor.userId}` },
      );
      deps.audit.record(tx, actor, {
        action: 'EXPORT_DONE',
        entityType: 'export',
        entityId: params.report,
        ip,
        data: { report: params.report, format: query.format, rows: built.rows.length },
      });
      const tz = tx.get<{ value_json: string }>(
        "SELECT value_json FROM settings WHERE key = 'timezone'",
      );
      return { doc: built, timezone: tz ? (JSON.parse(tz.value_json) as string) : 'Europe/Paris' };
    });

    let data: Uint8Array;
    if (query.format === 'csv') data = toCsv(doc);
    else if (query.format === 'xlsx') data = toXlsx(doc, now);
    else data = await toPdf(doc);
    if (data.length === 0) throw AppError.of('INTERNAL_ERROR');

    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    return {
      contentType: CONTENT_TYPES[query.format],
      filename: `${doc.id}-${localToday(now, timezone)}.${query.format}`,
      data: new Uint8Array(data),
    };
  });
}
