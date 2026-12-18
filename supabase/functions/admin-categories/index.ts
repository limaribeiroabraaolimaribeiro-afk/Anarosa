/**
 * GET: lista categorias sincronizadas; refresh=1 consulta o Bling.
 * POST: cria/reutiliza categoria ou subcategoria no Bling, com operação
 * idempotente e confirmação da sincronização. Somente administrador.
 */
import { requireAdminUser } from '../_shared/admin-user-auth.ts';
import { serve } from '../_shared/context.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
import { syncCategories } from '../_shared/sync-service.ts';
import { categoryTree, categoryNameKey, createOrReuseCategory, parseCategoryInput } from '../_shared/category-admin.ts';
import { runAdminMutation } from '../_shared/admin-mutation.ts';
import { DatabaseError, ValidationError } from '../_shared/errors.ts';
import { sha256Hex } from '../_shared/crypto.ts';

serve(async (req, ctx) => {
  if (req.method !== 'GET' && req.method !== 'POST') return methodNotAllowed(req, ['GET','POST']);
  const admin = await requireAdminUser(req, ctx.db);

  if (req.method === 'POST') {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Cadastro inválido.');
    const input = parseCategoryInput(body);
    const { data: allowed, error } = await ctx.db.rpc('rl_check_and_increment', {
      p_bucket: 'categories:create:' + admin.id, p_limit: 6, p_window_seconds: 60,
    });
    if (error || allowed !== true) return json(req, {ok:false,message:'Aguarde antes de cadastrar novamente.'},429);
    const identity = await sha256Hex(JSON.stringify([input.parentBlingId,categoryNameKey(input.name)]));
    const saved = await runAdminMutation(ctx, {
      key:input.operationKey, resource:'category:'+identity, actor:admin.id, payload:input,
    }, submitted => createOrReuseCategory(ctx.client(), rows => ctx.repo.upsertCategories(rows), input, submitted));
    return json(req, saved, saved.syncPending ? 202 : saved.created ? 201 : 200);
  }

  if (new URL(req.url).searchParams.get('refresh') === '1') {
    const { data: allowed, error } = await ctx.db.rpc('rl_check_and_increment', {
      p_bucket: 'categories:refresh', p_limit: 6, p_window_seconds: 60,
    });
    if (error || allowed !== true) return json(req, {ok:false,message:'Aguarde antes de atualizar novamente.'},429);
    await syncCategories({client:ctx.client(),repo:ctx.repo,logger:ctx.logger,tokenStore:ctx.tokenStore});
  }
  const {data,error} = await ctx.db.from('store_categories').select('id, bling_id, name, parent_id').eq('active',true);
  if (error) throw new DatabaseError('list_active_categories_failed',error);
  return json(req, {ok:true,items:categoryTree(data ?? [])},200);
});
