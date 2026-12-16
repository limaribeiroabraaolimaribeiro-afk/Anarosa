import type { AppContext } from './context.ts';
import { ValidationError, IntegrationError } from './errors.ts';
import { json } from './responses.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function costCents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
    Math.round(value*100)>2147483647 || Math.abs(value*100-Math.round(value*100))>1e-7) {
    throw new ValidationError('Informe um custo unitário em reais, não negativo, com até duas casas decimais.');
  }
  return Math.round(value*100);
}
export function costId(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value)) throw new ValidationError('ID de produto inválido.');
  return value;
}
export async function readUnitCost(ctx: AppContext, id: string, expectedSku?: string) {
  costId(id);
  const [p,v,c] = await Promise.all([
    ctx.db.from('store_products').select('sku').eq('bling_id',id).maybeSingle(),
    ctx.db.from('store_product_variants').select('sku').eq('bling_id',id).maybeSingle(),
    ctx.db.from('gestao_product_costs').select('sku,cost_cents,revision,updated_at').eq('bling_id',id).maybeSingle(),
  ]);
  if(p.error||v.error||c.error) throw new IntegrationError('cost_read_failed','Não foi possível consultar custo na Gestão.',503);
  const skus=[p.data?.sku,v.data?.sku].filter(s=>typeof s==='string'&&s.length>0);
  const sku=skus[0]??expectedSku;
  if(!sku||skus.some(s=>s!==sku)||(expectedSku!==undefined&&expectedSku!==sku)) throw new ValidationError('SKU não confirmado no catálogo sincronizado.');
  if(c.data&&c.data.sku!==sku) throw new ValidationError('O SKU mudou; revise o vínculo de custo antes de continuar.');
  return {ok:true,blingId:id,sku,precoCusto:c.data?Number(c.data.cost_cents)/100:null,revision:c.data?.revision??null,updatedAt:c.data?.updated_at??null,source:'gestao'};
}
export async function saveUnitCost(req: Request,ctx:AppContext,body:Record<string,unknown>,actor:string) {
  const id=costId(body.blingId);
  const cents=costCents(body.precoCusto);
  if(typeof body.sku!=='string'||!body.sku.trim()||body.sku.length>160) throw new ValidationError('SKU obrigatório.');
  if(typeof body.operationKey!=='string'||!UUID.test(body.operationKey)) throw new ValidationError('UUID de operação obrigatório.');
  if(body.revision!==null&&(typeof body.revision!=='string'||!UUID.test(body.revision))) throw new ValidationError('Informe a revisão de custo consultada (null para primeiro cadastro).');
  if(Object.keys(body).some(k=>!['action','blingId','sku','precoCusto','revision','operationKey'].includes(k))) throw new ValidationError('A gravação de custo não aceita alterações comerciais.');
  const rate=await ctx.db.rpc('rl_check_and_increment',{p_bucket:'unit-cost:'+actor,p_limit:60,p_window_seconds:60});
  if(rate.error||rate.data!==true) throw new ValidationError('Aguarde antes de salvar novamente.');
  const r=await ctx.db.rpc('gestao_set_unit_cost',{p_id:id,p_sku:body.sku,p_cents:cents,p_expected:body.revision,p_operation:body.operationKey,p_actor:actor});
  if(r.error) throw new IntegrationError('cost_write_failed','Gravação não confirmada. Consulte o custo antes de repetir.',503);
  if(r.data?.ok!==true) throw new ValidationError('Custo não alterado. Consulte o SKU e a revisão atual na Gestão.',{reason:r.data?.error??'unknown'});
  const saved=await readUnitCost(ctx,id,body.sku);
  if(saved.precoCusto!==cents/100||saved.revision!==r.data.revision) throw new IntegrationError('cost_not_verified','Custo não confirmado na releitura. Consulte novamente.',409);
  return json(req,{...saved,costVerified:true,message:'Custo registrado e confirmado na Gestão Anarosa. Bling e Mercado Livre não foram alterados.'});
}
