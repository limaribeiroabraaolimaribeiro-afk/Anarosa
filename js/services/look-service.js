/** Curadoria editorial determinística, sem inventar produtos ou estoques. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AnarosaLooks=api;})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const has=(s,pattern)=>pattern.test(s);
  function classify(p){
    const category=norm([p?.category,p?.categoryName].filter(Boolean).join(' '));
    const name=norm(p?.name);
    const s=name+' '+category;
    let audience='unknown';
    if(has(s,/\b(bebe|bebes|recem nascido)\b/))audience='baby';
    else if(has(s,/\b(infantil|juvenil|menino|menina|kids|crianca)\b/))audience=has(s,/\b(menina|feminino|feminina)\b/)?'girl':has(s,/\b(menino|masculino|masculina)\b/)?'boy':'child';
    else if(has(s,/\b(plus size|plus)\b/))audience=has(s,/\b(masculino|masculina|homem)\b/)?'plus-male':has(s,/\b(feminino|feminina|mulher)\b/)?'plus-female':'plus';
    else if(has(s,/\b(masculino|masculina|homem|masc)\b/))audience='male';
    else if(has(s,/\b(feminino|feminina|mulher|fem)\b/))audience='female';
    else if(has(s,/\bunissex\b/))audience='unisex';
    let type='unknown';
    // Full look and accessories precede generic garment names.
    if(has(name,/\b(vestido|macacao|macaquinho|conjunto|jardineira)\b/))type='full';
    else if(has(name,/\b(tenis|sapato|sandalia|chinelo|sapatilha|bota|calcado|rasteira|mocassim)\b/))type='shoe';
    else if(has(name,/\b(bolsa|cinto|bone|chapeu|carteira|lenco)\b/))type='accessory';
    else if(has(name,/\b(jaqueta|casaco|cardigan|blazer|colete|moletom)\b/))type='layer';
    else if(has(name,/\b(calca|bermuda|short|shorts|saia|jeans|legging)\b/)&&!has(name,/\b(camisa|camiseta|blusa)\b/))type='bottom';
    else if(has(name,/\b(camiseta|camisa|polo|blusa|regata|cropped|top|body)\b/))type='top';
    return {audience,type};
  }
  function sameAudience(a,b){
    if(a==='unknown'||b==='unknown')return false;
    if(a===b)return true;
    if(a==='unisex'||b==='unisex')return ['male','female','unisex'].includes(a)&&['male','female','unisex'].includes(b);
    if(a==='child'||b==='child')return ['child','girl','boy'].includes(a)&&['child','girl','boy'].includes(b);
    return false;
  }
  const order={top:['bottom','shoe','layer','accessory'],bottom:['top','shoe','layer','accessory'],full:['shoe','layer','accessory'],shoe:['full','bottom','top'],layer:['top','bottom','full','shoe'],accessory:['full','top','bottom','shoe']};
  const labels={top:'Parte de cima',bottom:'Parte de baixo',full:'Peça principal',shoe:'Calçado',layer:'Terceira peça',accessory:'Acessório'};
  function options(p){return (p?.variants?.items||[]).filter(v=>v&&v.available!==false&&(v.stock==null||Number(v.stock)>0));}
  function sellable(p){if(!p||!p.slug||p.active===false||p.available===false)return false;const variants=p.variants?.items||[];return variants.length?options(p).length>0:p.stock==null||Number(p.stock)>0;}
  function recommend(current,candidates,limit=3){
    const base=classify(current),priority=order[base.type]||[];
    if(base.audience==='unknown'||!priority.length||!sellable(current))return [];
    const pool=(Array.isArray(candidates)?candidates:[]).filter(p=>p&&p.slug!==current.slug&&sellable(p)).map(p=>({product:p,...classify(p)})).filter(p=>sameAudience(base.audience,p.audience)&&priority.includes(p.type));
    pool.sort((a,b)=>priority.indexOf(a.type)-priority.indexOf(b.type)||Number(b.product.featured===true)-Number(a.product.featured===true)||String(a.product.slug).localeCompare(String(b.product.slug)));
    const result=[],seen=new Set(),usedTypes=new Set();
    // Prefer different complementary categories, then fill remaining positions.
    for(const diversity of [true,false])for(const p of pool){const key=String(p.product.blingId||p.product.slug);if(result.length>=limit)break;if(seen.has(key)||(diversity&&usedTypes.has(p.type)))continue;seen.add(key);usedTypes.add(p.type);result.push({...p,label:labels[p.type]});}
    return result;
  }
  function price(p,v){const value=Number(v?.promotionalPrice??v?.price??p?.promotionalPrice??p?.price);return Number.isFinite(value)&&value>=0?Math.round(value*100):null;}
  function displayPrice(p,v){if(v)return {cents:price(p,v),from:false};const variants=p?.variants?.items||[];if(!variants.length)return {cents:price(p,null),from:false};const prices=options(p).map(x=>price(p,x)).filter(x=>x!==null);return {cents:prices.length?Math.min(...prices):null,from:prices.length>0};}
  return {classify,recommend,sellable,options,displayPrice,price};
});
