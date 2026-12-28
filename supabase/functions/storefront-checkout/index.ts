/**
 * POST /storefront-checkout  (PÚBLICO — chamado pelo navegador do cliente)
 *
 * Registra a intenção de compra. NÃO cria pedido no Bling (nem quando
 * BLING_ORDER_SYNC_ENABLED=true — este endpoint, deliberadamente, nunca
 * chama o Bling; isso é uma decisão explícita, não um esquecimento:
 * ligar a criação real a partir do storefront é uma próxima etapa que
 * exige revisão do mapeamento e aprovação do fluxo operacional).
 *
 * Fonte de verdade = BACKEND, sempre:
 *   1. o corpo da requisição NUNCA contém preço — só slug + variação +
 *      quantidade; `CatalogRepository.resolveOrderItems()` busca o
 *      preço/estoque/situação ATUAIS no cache (store_products/
 *      store_product_variants/store_inventory);
 *   2. produto inativo, variação inexistente/inativa ou estoque
 *      insuficiente → 400 com o motivo exato, nada é criado;
 *   3. idempotência (mesma chave → mesmo pedido) via
 *      order-mapper.ts:buildIdempotencyKey + unique constraint em
 *      store_orders.idempotency_key — clique duplo/retry HTTP nunca
 *      duplica.
 *
 * Este endpoint é público (sem x-integration-admin-secret) porque
 * precisa ser chamado por qualquer visitante da loja — por isso a
 * validação acima é a única linha de defesa; nenhum dado sensível é
 * lido ou exposto (não usa bling_connections, não chama o Bling).
 */
import { serve } from '../_shared/context.ts';
import { ValidationError } from '../_shared/errors.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
import { validateOrderInput } from '../_shared/order-mapper.ts';
import { sha256Hex } from '../_shared/crypto.ts';
import type { OrderItemRequest } from '../_shared/catalog-repo.ts';

const MAX_ITEMS = 50;
const MAX_QUANTITY_PER_ITEM = 20;
const MAX_BODY_BYTES = 20_000;
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_SECONDS = 60;

function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim().slice(0, 64);
  return req.headers.get('x-real-ip')?.trim().slice(0, 64) || 'unknown';
}

function parseItemRequests(raw: unknown): OrderItemRequest[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ValidationError('items vazio.');
  }
  if (raw.length > MAX_ITEMS) {
    throw new ValidationError(`Máximo de ${MAX_ITEMS} itens por pedido.`);
  }
  const errors: string[] = [];
  const items: OrderItemRequest[] = raw.map((it, idx) => {
    const o = (it ?? {}) as Record<string, unknown>;
    const slug = typeof o.slug === 'string' ? o.slug.trim() : '';
    const quantity = Number(o.quantity);
    if (!slug) errors.push(`items[${idx}].slug obrigatório`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY_PER_ITEM) {
      errors.push(`items[${idx}].quantity deve ser um inteiro entre 1 e ${MAX_QUANTITY_PER_ITEM}`);
    }
    return {
      slug,
      variantBlingId: typeof o.variantBlingId === 'string' && o.variantBlingId.trim() ? o.variantBlingId.trim() : null,
      quantity: Number.isInteger(quantity) ? quantity : 0,
    };
  });
  if (errors.length) throw new ValidationError('Itens inválidos.', { errors });
  return items;
}

serve(async (req, ctx) => {
  if (req.method !== 'POST') return methodNotAllowed(req, ['POST']);

  const allowed = await ctx.db.rpc('rl_check_and_increment', {
    p_bucket: `checkout:${clientIp(req)}`,
    p_limit: RATE_LIMIT_MAX,
    p_window_seconds: RATE_LIMIT_WINDOW_SECONDS,
  });
  if (allowed.data === false) {
    throw new ValidationError('Muitas tentativas. Aguarde um instante e tente novamente.');
  }

  const rawText = await req.text();
  if (rawText.length > MAX_BODY_BYTES) throw new ValidationError('Payload muito grande.');
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new ValidationError('Body JSON inválido.');
  }
  const body = (raw ?? {}) as Record<string, unknown>;

  const headerKey = req.headers.get('x-idempotency-key');
  if (headerKey && !body.idempotencyKey) body.idempotencyKey = headerKey;

  // 1) resolve cada item contra o catálogo REAL — preço/estoque/situação
  //    vêm sempre do backend; qualquer "price" enviado pelo cliente é
  //    ignorado (nem é lido aqui).
  const itemRequests = parseItemRequests(body.items);
  const resolved = await ctx.repo.resolveOrderItems(itemRequests);
  const code = typeof body.couponCode==='string'?body.couponCode.trim().toUpperCase():'';
  if((body.couponCode!=null&&body.couponCode!==''&&!code)||(code&&!/^[A-Z0-9_-]{3,24}$/.test(code)))throw new ValidationError('Código de cupom inválido.');
  const vipToken=typeof body.vipToken==='string'&&/^[0-9a-f]{64}$/.test(body.vipToken)?body.vipToken:null;
  if(body.quoteCoupon===true){
    if(!code)throw new ValidationError('Informe o cupom.');
    const subtotal=Math.round(resolved.reduce((n,r)=>n+r.unitPrice*r.quantity,0)*100);
    const {data,error}=await ctx.db.rpc('coupon_quote_scoped',{p_code:code,p_items:resolved,p_phone:typeof body.phone==='string'?body.phone.slice(0,40):'',p_vip_token:vipToken});
    if(error)throw new Error('coupon_quote_failed');
    if(!data?.ok)return json(req,{ok:false,message:data?.vip_required?'Cupom VIP: informe sua chave pessoal recebida no WhatsApp cadastrado.':data?.minimum?'Os produtos elegíveis não atingiram o valor mínimo do cupom.':'Cupom indisponível, vencido ou sem utilizações restantes.'},422);
    return json(req,{ok:true,couponCode:code,subtotalCents:subtotal,eligibleCents:data.eligible,discountCents:data.discount,totalCents:data.total});
  }

  // 2) valida/normaliza customer/shipping/payment e calcula totais a
  //    partir dos preços resolvidos no passo 1 (nunca do cliente).
  // IMPORTANTE: discount NUNCA é lido do body. Cupons são calculados
  // e reservados na transação do banco, a partir dos preços reais.
  const order = await validateOrderInput({
    idempotencyKey: body.idempotencyKey,
    customer: body.customer,
    shipping: body.shipping,
    payment: body.payment,
    notes: body.notes,
    items: resolved.map((r) => ({
      blingProductId: r.blingProductId,
      variantBlingId: r.variantBlingId,
      sku: r.sku,
      name: r.name,
      quantity: r.quantity,
      unitPrice: r.unitPrice,
    })),
  });

  // Coupons have an independent atomic transaction and a random retry key.
  // The browser only supplies the expected quote, never the actual discount.
  if(code){
    const key=typeof body.idempotencyKey==='string'?body.idempotencyKey:'';
    if(!/^coupon-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)||!Number.isSafeInteger(body.expectedSubtotalCents)||!Number.isSafeInteger(body.expectedDiscountCents))throw new ValidationError('Aplique o cupom novamente antes de confirmar.');
    if(!['infinitepay','whatsapp'].includes(order.payment.method??'')||!['pickup','delivery'].includes(order.shipping.method??'')||order.shippingCost!==0)throw new ValidationError('Revise os dados de entrega e pagamento.');
    const fingerprint=await sha256Hex(JSON.stringify({code,...(vipToken?{vipProofHash:await sha256Hex(vipToken)}:{}),customer:order.customer,shipping:order.shipping,payment:order.payment,items:order.items,notes:order.notes}));
    const {data,error}=await ctx.db.rpc('coupon_create_order_scoped',{p_key:key,p_fingerprint:fingerprint,p_code:code,p_customer:order.customer,p_shipping:order.shipping,p_payment:order.payment,p_items:order.items,p_notes:order.notes,p_expected_subtotal:body.expectedSubtotalCents,p_expected_discount:body.expectedDiscountCents,p_vip_token:vipToken});
    if(error)throw new Error('coupon_order_transaction_failed');
    if(!data?.ok)return json(req,{ok:false,message:data?.reason==='changed'?'O preço ou desconto mudou. Revise e aplique o cupom novamente.':data?.reason==='conflict'?'Esta tentativa corresponde a outro pedido. Revise o cupom.':'Cupom indisponível ou pedido inválido. Aplique novamente.'},409);
    return json(req,data,data.duplicate?200:201);
  }
  if(typeof body.idempotencyKey==='string'&&body.idempotencyKey.startsWith('coupon-'))throw new ValidationError('Chave reservada para cupom.');

  // 3) idempotência local (mesma chave → mesmo pedido; nunca duplica)
  const { data: existing, error: lookupErr } = await ctx.db
    .from('store_orders')
    .select('id, status, bling_sync_status, total, public_token')
    .eq('idempotency_key', order.idempotencyKey)
    .maybeSingle();
  if (lookupErr) throw new Error(`checkout_order_lookup_failed: ${lookupErr.message}`);

  if (existing) {
    return json(req, {
      ok: true,
      duplicate: true,
      orderId: existing.id,
      publicToken: existing.public_token,
      status: existing.status,
      total: existing.total,
      message: 'Este pedido já havia sido registrado.',
    }, 200);
  }

  const { data: inserted, error: insertErr } = await ctx.db
    .from('store_orders')
    .insert({
      idempotency_key: order.idempotencyKey,
      status: 'pending',
      customer_data: order.customer,
      shipping_data: order.shipping,
      payment_data: order.payment,
      subtotal: order.subtotal,
      discount: order.discount,
      shipping: order.shippingCost,
      total: order.total,
      // Deliberadamente SEMPRE 'disabled' neste endpoint público — ver
      // comentário no topo do arquivo. Não depende de
      // BLING_ORDER_SYNC_ENABLED.
      bling_sync_status: 'disabled',
      metadata: { notes: order.notes, source: 'storefront-checkout' },
    })
    .select('id, status, total, public_token')
    .single();

  if (insertErr) {
    if (insertErr.code === '23505') {
      const { data: again } = await ctx.db
        .from('store_orders')
        .select('id, status, bling_sync_status, total, public_token')
        .eq('idempotency_key', order.idempotencyKey)
        .maybeSingle();
      if (again) {
        return json(req, { ok: true, duplicate: true, orderId: again.id, publicToken: again.public_token, status: again.status, total: again.total }, 200);
      }
    }
    throw new Error(`checkout_order_insert_failed: ${insertErr.message}`);
  }

  const items = order.items.map((it) => ({
    order_id: inserted.id,
    bling_product_id: it.variantBlingId ?? it.blingProductId,
    sku: it.sku,
    name: it.name,
    quantity: it.quantity,
    unit_price: it.unitPrice,
    total: it.total,
    metadata: { parentBlingId: it.variantBlingId ? it.blingProductId : null },
  }));
  const { error: itemsErr } = await ctx.db.from('store_order_items').insert(items);
  if (itemsErr) throw new Error(`checkout_order_items_insert_failed: ${itemsErr.message}`);

  ctx.logger.info('checkout.create', 'pedido registrado localmente (Bling não é chamado por este endpoint)', {
    entityType: 'order',
    entityId: inserted.id,
    itemCount: items.length,
  });

  return json(req, {
    ok: true,
    orderId: inserted.id,
    publicToken: inserted.public_token,
    status: inserted.status,
    total: inserted.total,
    message: 'Pedido registrado! Nossa equipe vai confirmar os detalhes com você.',
  }, 201);
});
