import { ValidationError } from './errors.ts';
type Obj = Record<string, unknown>;
const keys = ['ANAROSA_FREE_SHIPPING','ANAROSA_LOGISTIC_TYPE','ANAROSA_LISTING_TYPE','ANAROSA_MAX_SALE_FEE'] as const;
export function listingCommercialOptions(body: Obj, attributes: Obj, previous: Obj = {}): Obj {
  const out: Obj = {...attributes};
  for (const key of keys) if (out[key] === undefined && previous[key] !== undefined) out[key] = previous[key];
  const raw = body.shipping;
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) throw new ValidationError('Configuração de envio inválida.');
  const shipping = (raw ?? {}) as Obj;
  if (Object.keys(shipping).some(k=>!['mode','logistic_type','free_shipping'].includes(k))) throw new ValidationError('Campo de envio não suportado.');
  if (shipping.mode !== undefined && body.shippingMode !== undefined && shipping.mode !== body.shippingMode) throw new ValidationError('Modalidades de envio divergentes.');
  const map = (key: string, value: unknown, nested: unknown, valid: (v: unknown)=>boolean) => {
    if (value !== undefined && nested !== undefined && value !== nested) throw new ValidationError('Configurações comerciais divergentes: '+key);
    const explicit = value !== undefined ? value : nested;
    if (explicit !== undefined && attributes[key] !== undefined && explicit !== attributes[key]) throw new ValidationError('Configurações comerciais divergentes: '+key);
    if (explicit !== undefined) out[key] = explicit;
    if (out[key] !== undefined && !valid(out[key])) throw new ValidationError('Configuração comercial inválida: '+key);
  };
  // Legacy string booleans remain accepted only in stored attributes.
  if (out.ANAROSA_FREE_SHIPPING === 'true') out.ANAROSA_FREE_SHIPPING = true;
  if (out.ANAROSA_FREE_SHIPPING === 'false') out.ANAROSA_FREE_SHIPPING = false;
  for (const value of [body.freeShipping,shipping.free_shipping]) if (value !== undefined && typeof value !== 'boolean') throw new ValidationError('Frete grátis deve ser verdadeiro ou falso.');
  map('ANAROSA_FREE_SHIPPING',body.freeShipping,shipping.free_shipping,v=>typeof v==='boolean');
  map('ANAROSA_LOGISTIC_TYPE',body.logisticType,shipping.logistic_type,v=>['drop_off','cross_docking','xd_drop_off'].includes(String(v)));
  map('ANAROSA_LISTING_TYPE',body.saleListingType,undefined,v=>['gold_special','gold_pro'].includes(String(v)));
  map('ANAROSA_MAX_SALE_FEE',body.maxSaleFee,undefined,v=>typeof v==='number'&&Number.isFinite(v)&&v>=0);
  return out;
}
export function listingShippingMode(body: Obj, previous = ''): string {
  const shipping = body.shipping as Obj | undefined;
  const mode = body.shippingMode ?? shipping?.mode ?? previous;
  if (typeof mode !== 'string' || (mode && mode !== 'me2')) throw new ValidationError('Use Mercado Envios ME2.');
  return mode;
}
export function savedCommercialOptions(row: Obj) {
  const a = (row.attributes ?? {}) as Obj;
  return {shippingMode:row.shipping_mode,freeShipping:a.ANAROSA_FREE_SHIPPING===true||a.ANAROSA_FREE_SHIPPING==='true',
    logisticType:a.ANAROSA_LOGISTIC_TYPE??null,saleListingType:a.ANAROSA_LISTING_TYPE??'gold_special',maxSaleFee:a.ANAROSA_MAX_SALE_FEE??null};
}
