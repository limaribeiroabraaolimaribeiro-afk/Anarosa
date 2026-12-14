import { serve } from '../_shared/context.ts';
import { json,methodNotAllowed } from '../_shared/responses.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
serve(async(req,ctx)=>{
 if(req.method!=='POST')return methodNotAllowed(req,['POST']);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json(req,{ok:false},415);
 if(Number(req.headers.get('content-length')||0)>16000)return json(req,{ok:false},413);
 const raw=await req.text();if(raw.length>16000)return json(req,{ok:false},413);
 let b;try{b=JSON.parse(raw);}catch{return json(req,{ok:false},400);}
 if(!uuid.test(String(b?.key)))return json(req,{ok:false},422);
 const allowed=await ctx.db.rpc('rl_check_and_increment',{p_bucket:'cart-recovery:'+((req.headers.get('x-forwarded-for')||'unknown').split(',')[0].trim().slice(0,64)),p_limit:12,p_window_seconds:60});
 if(allowed.error||allowed.data===false)return json(req,{ok:false,message:'Tente mais tarde.'},429);
 if(b.action==='cancel'||b.action==='close'){
  const {error}=await ctx.db.from('cart_recovery').update({status:b.action==='cancel'?'cancelled':'closed'}).eq('session_key',b.key).in('status',['pending','confirmed','sent']);
  if(error)throw Error('recovery close failed');return json(req,{ok:true});
 }
 if(b.action!=='save'||b.consent!==true||b.version!=='cart-v1')return json(req,{ok:false},422);
 const name=typeof b.name==='string'?b.name.trim():'';
 let phone=typeof b.phone==='string'?b.phone.replace(/\D/g,''):'';
 if(phone.length===10||phone.length===11)phone='55'+phone;
 if(name.length<2||name.length>100||!/^55[1-9][0-9][0-9]{8,9}$/.test(phone)||!Array.isArray(b.items)||!b.items.length||b.items.length>50)return json(req,{ok:false,message:'Confira o nome, WhatsApp e carrinho.'},422);
 const items=b.items.map((i:any)=>({slug:typeof i?.slug==='string'?i.slug:'',variantBlingId:typeof i?.variantBlingId==='string'?i.variantBlingId:null,quantity:i?.quantity}));
 if(items.some((i:any)=>!/^[a-z0-9-]{1,140}$/.test(i.slug)||(i.variantBlingId!==null&&!/^\d{1,80}$/.test(i.variantBlingId))||!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>20))return json(req,{ok:false},422);
 const resolved=await ctx.repo.resolveOrderItems(items);
 const subtotal=Math.round(resolved.reduce((n,r)=>n+r.quantity*r.unitPrice,0)*100);
 if(!Number.isSafeInteger(subtotal)||subtotal<0||subtotal>10000000)return json(req,{ok:false},422);
 const snapshot=resolved.map((r,i)=>({slug:items[i].slug,variantBlingId:items[i].variantBlingId,name:String(r.name).slice(0,240),quantity:r.quantity}));
 const {data,error}=await ctx.db.rpc('cart_recovery_save',{p_key:b.key,p_name:name,p_phone:phone,p_items:snapshot,p_subtotal:subtotal});
 if(error)throw Error('recovery save failed');
 if(data!=='received')return json(req,{ok:false,message:'Lembrete não registrado. Você pode continuar a compra normalmente.'},409);
 return json(req,{ok:true});
});