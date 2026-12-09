/**
 * GET /admin-dashboard-summary  (painel /gestao/ — sessão Supabase Auth)
 * Resumo do Dashboard numa única chamada (ver admin_dashboard_summary()
 * na migration). Nenhum segredo, nenhum dado de outro cliente.
 */
import { requireAdminUser } from '../_shared/admin-user-auth.ts';
import { serve } from '../_shared/context.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';

serve(async (req, ctx) => {
  if (req.method !== 'GET') return methodNotAllowed(req, ['GET']);
  const admin = await requireAdminUser(req, ctx.db);

  const summary = await ctx.adminRepo.getDashboardSummary();
  ctx.logger.info('admin.dashboard', 'resumo consultado', { entityId: admin.id });

  const visible = admin.role==='employee' ? { ...summary, revenueToday:null, revenueMonth:null, pendingPayments:null, paidToday:null, blingSyncFailed:null, blingConnected:null, lastSyncAt:null, lastWebhookAt:null } : summary;
  return json(req, { ok: true, summary:visible, security:{role:admin.role,mfaVerified:admin.mfaVerified,mfaRequired:admin.mfaRequired,sessionLimits:admin.sessionLimits} });
});
