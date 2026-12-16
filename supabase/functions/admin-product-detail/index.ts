import { serve } from '../_shared/context.ts';
import { canWriteProductImages } from '../_shared/product-image-permission.ts';
import { requireAdminUser } from '../_shared/admin-user-auth.ts';
import { productEditorView, productRevision } from '../_shared/product-editor.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
import { ValidationError } from '../_shared/errors.ts';
import { readUnitCost } from '../_shared/unit-cost.ts';
serve(async (req, ctx) => {
  if (req.method !== 'GET') return methodNotAllowed(req, ['GET']);
  await requireAdminUser(req, ctx.db);
  const url = new URL(req.url);
  if (url.searchParams.get('costOnly') === '1') return json(req, await readUnitCost(ctx,url.searchParams.get('id')||''));
  const imagesEnabled = await canWriteProductImages(ctx.tokenStore);
  const capabilities = {
    images: imagesEnabled,
    binaryUpload: imagesEnabled,
    videoUpload: true,
  };
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!id) return json(req, { ok: true, product: {}, revision: null, capabilities });
  if (!/^[1-9]\d{0,15}$/.test(id)) throw new ValidationError('Produto inválido.');
  const { data } = await ctx.client().getProductById(id);
  const merchandising = await ctx.repo.getMerchandisingByBlingId(id);
  const cost = data.codigo ? await readUnitCost(ctx,id,String(data.codigo)) : {precoCusto:null,revision:null};
  return json(req, {
    ok: true,
    product: { ...productEditorView(data), precoCustoBling: productEditorView(data).precoCusto, precoCusto: cost.precoCusto, custoRevision: cost.revision, custoSource: 'gestao', merchandising: merchandising ?? {
      tags: [], colecao: '', segmento: '', precoPromocional: null, videos: [],
    } },
    revision: await productRevision(data),
    capabilities,
  });
});
