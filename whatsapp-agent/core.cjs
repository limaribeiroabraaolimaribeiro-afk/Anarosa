'use strict';
module.exports=(function makeCore(){
 const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
 const excluded=new Set(['a93ccd7c-7bd9-4f15-9f3f-090fc91c7f74','b37ce022-22df-4a7a-8267-e3e3e775a765']);
 const visible=p=>p&&/^[a-z0-9-]{1,140}$/.test(p.slug||'')&&!excluded.has(String(p.id))&&p.available!==false&&(p.stock==null||Number(p.stock)>0);
 const price=p=>p.promotionalPrice!=null&&Number(p.promotionalPrice)>0&&Number(p.promotionalPrice)<Number(p.price)?p.promotionalPrice:p.price;
 const money=n=>n!=null&&Number.isFinite(Number(n))&&Number(n)>0?'R$ '+Number(n).toFixed(2).replace('.',','):'sob consulta';
 const text=t=>({text:t});
 const menu='Olá! Seja bem-vindo(a) à ANAROSA! 🌷\n\n1 - Ver produtos\n2 - Ofertas e novidades\n3 - Consultar pedido\n4 - Loja virtual\n5 - Falar com atendente\n6 - Horário de atendimento\n\nDigite uma opção ou o nome do produto que procura.';
 function image(p,hosts){for(const i of p.images||[]){const u=typeof i==='string'?i:i?.url; if(typeof u!=='string'||/[\s\\]/.test(u))continue;const m=u.match(/^https:\/\/([a-z0-9.-]+)(\/[^#]*)?$/i);if(m&&hosts.includes(m[1].toLowerCase())&&!/placeholder|\.svg(?:[?#]|$)/i.test(u))return u;}return null;}
 function card(p,cfg){const variants=(p.variants||[]).filter(v=>v.available!==false&&(v.stock==null||Number(v.stock)>0));const lines=variants.slice(0,12).map(v=>[v.size,v.color].filter(Boolean).join(' / ')+(v.price!=null?' — '+money(price(v)):'')+(v.stock==null?' (a confirmar)':'')).filter(Boolean);
 return {image:image(p,cfg.imageHosts),text:'*'+String(p.name||'Produto').slice(0,140)+'*\nPreço: '+money(price(p))+'\n'+(p.stock==null?'Disponibilidade a confirmar':'Disponível no catálogo')+(lines.length?'\nVariações:\n'+lines.join('\n'):'')+(variants.length>12?'\nVeja outras variações na loja.':'')+'\n'+cfg.shopUrl+'/produto.html?slug='+encodeURIComponent(p.slug)};}
 function extract(payload,instance,now=Date.now()){if(payload?.instance!==instance||norm(payload.event).replace(/[._]/g,'')!=='messagesupsert')return [];
 return (Array.isArray(payload.data)?payload.data:[payload.data]).flatMap(d=>{const k=d?.key||{};if(!/^\d{8,15}@s\.whatsapp\.net$|^\d+@lid$/.test(k.remoteJid||'')||k.fromMe!==false||!/^[a-zA-Z0-9_.:-]{1,200}$/.test(k.id||''))return [];
 const jid=[k.remoteJid,k.remoteJidAlt].find(j=>/^\d{8,15}@s\.whatsapp\.net$/.test(j||''));if(!jid)return [];
 const t=d.messageTimestamp;let stamp=Number(typeof t==='object'&&t?t.seconds??t.low:t);if(stamp<1e12)stamp*=1000;if(!Number.isFinite(stamp)||stamp<now-900000||stamp>now+300000)return [];
 let m=d.message||{};m=m.ephemeralMessage?.message||m.viewOnceMessage?.message||m.viewOnceMessageV2?.message||m;const body=m.conversation||m.extendedTextMessage?.text||m.imageMessage?.caption||m.buttonsResponseMessage?.selectedButtonId||m.listResponseMessage?.singleSelectReply?.selectedRowId||'';if(typeof body!=='string'||!body.trim())return [];
 return [{jid,number:jid.split('@')[0],id:jid+':'+k.id,body:body.slice(0,300)}];});}
 async function reply(session,body,catalog,cfg,now=Date.now()){
 const s=session&&session.expires>now?{...session}:{stage:'menu'};const result=(messages,patch={})=>({messages,session:{...s,...patch,expires:now+12*3600000}});const q=norm(body);
 if(s.pauseUntil>now&&!['voltar ao robo','reativar robo'].includes(q))return {messages:[],session:s};
 if(['voltar ao robo','reativar robo','menu','inicio','0','oi','ola','bom dia','boa tarde','boa noite'].includes(q))return result([text(menu)],{stage:'menu',pauseUntil:0});
 const human=()=>result([text('Seu atendimento foi reservado para nossa equipe. Aguarde uma resposta por aqui. Para voltar ao atendimento automático, digite VOLTAR AO ROBÔ.')],{stage:'menu',pauseUntil:now+4*3600000});
 if(/^(atendente|humano|falar com atendente|falar com uma pessoa)$/.test(q)||(s.stage==='menu'&&['3','5','pedido','consultar pedido','rastreio'].includes(q)))return human();
 if(s.stage==='menu'&&['4','loja','site'].includes(q))return result([text('Conheça nossa loja virtual: '+cfg.shopUrl+'\nDigite MENU para voltar.')]);
 if(s.stage==='menu'&&['6','horario','horarios','funcionamento'].includes(q))return result([text((cfg.hours||'Nosso horário de atendimento humano pode ser confirmado com a equipe.')+'\nO catálogo automático está disponível 24 horas.\nDigite MENU para voltar.')]);
 try{const products=async()=>(await catalog()).filter(visible);
 if((s.stage==='menu'&&q==='1')||['catalogo','produtos','ver produtos'].includes(q)){const all=await products(),cats=[...new Map(all.filter(p=>p.category?.slug&&p.category?.name).map(p=>[p.category.slug,p.category.name])).entries()].slice(0,30);return result([text(cats.length?'Escolha uma categoria:\n'+cats.map((c,i)=>(i+1)+' - '+c[1]).join('\n')+'\nOu digite o nome da peça. MENU para voltar.':'Digite o nome da peça ou MENU para voltar.')],{stage:cats.length?'categories':'search',cats});}
 let list,label;
 if(s.stage==='menu'&&['2','ofertas','promocoes','novidades'].includes(q)){list=(await products()).filter(p=>price(p)!==p.price||(p.tags||[]).some(t=>['oferta','novo','novidade'].includes(norm(t))));label='Ofertas e novidades';}
 else if(s.stage==='categories'&&/^\d+$/.test(q)&&s.cats?.[Number(q)-1]){const c=s.cats[Number(q)-1];list=(await products()).filter(p=>p.category?.slug===c[0]);label=c[1];}
 else if(s.stage==='results'&&q==='mais'){const map=new Map((await products()).map(p=>[p.slug,p]));list=(s.remaining||[]).map(slug=>map.get(slug)).filter(Boolean);label=s.label;}
 else if(s.stage==='results'&&/^\d+$/.test(q)&&s.shown?.[Number(q)-1]){const p=(await products()).find(p=>p.slug===s.shown[Number(q)-1]);return result(p?[card(p,cfg),text('Digite MAIS para outras opções ou MENU para voltar.')]:[text('Produto indisponível. Digite MENU para consultar novamente.')]);}
 else{if(q.length<2||/^\d{1,2}$/.test(q))return result([text('Opção inválida. Digite MENU ou o nome de um produto.')]);const terms=q.replace(/^(quero ver|estou procurando|procuro|voces tem|tem|quanto custa|qual o preco d[oa]|quero|busco)\s+/,'').replace(/[?!.,]/g,'').split(' ').filter(t=>t&&!['de','da','do','um','uma','o','a','por','favor','e','em'].includes(t));if(!terms.length)return result([text('Digite o nome da peça ou MENU.')],{stage:'search'});
 list=(await products()).filter(p=>{const hay=norm([p.name,p.sku,p.brand,p.category?.name,p.segment,...(p.variants||[]).flatMap(v=>[v.size,v.color])].filter(Boolean).join(' '));return terms.every(t=>hay.includes(t)||(t.length>3&&t.endsWith('s')&&hay.includes(t.slice(0,-1))));});label='Resultados da busca';}
 if(!list.length)return result([text('Não encontrei mais produtos disponíveis para essa consulta. Tente outro nome, MENU ou ATENDENTE.')],{stage:'search'});
 const shown=list.slice(0,3);return result([text(label+':\n'+shown.map((p,i)=>(i+1)+' - '+p.name+' — '+money(price(p))).join('\n')),...shown.map(p=>card(p,cfg)),text((list.length>3?'Digite MAIS para ver outras opções. ':'')+'Digite o número do produto para detalhes, MENU ou ATENDENTE.')],{stage:'results',shown:shown.map(p=>p.slug),remaining:list.slice(3).map(p=>p.slug),label});
 }catch{return result([text('O catálogo está temporariamente indisponível. Tente novamente ou digite ATENDENTE.')]);}}
 return {norm,visible,price,money,image,card,extract,reply};
})();
