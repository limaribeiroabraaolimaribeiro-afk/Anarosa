import { serve } from '../_shared/context.ts';
import { json,methodNotAllowed } from '../_shared/responses.ts';
import { restockOption } from '../_shared/restock-option.ts';
serve(async(req,ctx)=>{
 if(req.method!=='POST')return methodNotAllowed(req,['POST']);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json(req,{ok:false},415);
 if(Number(req.headers.get('content-length')||0)>4096)return json(req,{ok:false},413);
 const raw=await req.text();if(raw.length>4096)return json(req,{ok:false},413);
 let b;try{b=JSON.parse(raw);}catch{return json(req,{ok:false,message:'Dados inválidos.'},400);}
 const slug=typeof b?.slug==='string'?b.slug:'',key=typeof b?.variant==='string'?b.variant:'',name=typeof b?.name==='string'?b.name.trim():'';
 let phone=typeof b?.phone==='string'?b.phone.replace(/\D/g,''):'';
 if(phone.length===10||phone.length===11)phone='55'+phone;
 if(!/^[a-z0-9-]{1,140}$/.test(slug)||!/^\d{0,80}$/.test(key)||name.length<2||name.length>100||!/^55[1-9][0-9][0-9]{8,9}$/.test(phone)||b.consent!==true||b.version!=='restock-v1'||b.website)return json(req,{ok:false,message:'Confira os dados e a autorização.'},422);
 const allowed=await ctx.db.rpc('rl_check_and_increment',{p_bucket:'restock:'+((req.headers.get('x-forwarded-for')||'unknown').split(',')[0].trim().slice(0,64)),p_limit:8,p_window_seconds:60});
 if(allowed.error||allowed.data===false)return json(req,{ok:false,message:'Tente novamente mais tarde.'},429);
 const product=await ctx.repo.getPublicProductBySlug(slug);
 if(!product||['a93ccd7c-7bd9-4f15-9f3f-090fc91c7f74','b37ce022-22df-4a7a-8267-e3e3e775a765'].includes(product.id))return json(req,{ok:false,message:'Peça indisponível para solicitação.'},422);
 const opt=restockOption(product,key);
 if(!opt?.empty)return json(req,{ok:false,message:'Esta opção não está registrada como esgotada. Atualize a página.'},409);
 const {data,error}=await ctx.db.rpc('restock_request',{p_slug:slug,p_variant:key,p_product:opt.name.slice(0,240),p_option:opt.option.slice(0,240),p_name:name,p_phone:phone});
 if(error)throw Error('restock request failed');
 if(data!=='received')return json(req,{ok:false,message:'Limite temporário de solicitações.'},429);
 return json(req,{ok:true,message:'Solicitação recebida. Confirme pelo WhatsApp.'});
});