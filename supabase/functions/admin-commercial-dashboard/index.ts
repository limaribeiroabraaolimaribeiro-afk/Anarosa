import { serve } from '../_shared/context.ts';
import { json,methodNotAllowed } from '../_shared/responses.ts';
import { requireAdminUser } from '../_shared/commercial-admin-auth.ts';
serve(async(req,ctx)=>{
 if(req.method!=='GET')return methodNotAllowed(req,['GET']);
 let admin;try{admin=await requireAdminUser(req,ctx.db);}catch{return json(req,{ok:false,message:'Sessão inválida.'},401);}
 if(!['owner','legacy_admin'].includes(admin.role))return json(req,{ok:false,message:'Acesso reservado à administração.'},403);
 const days=Number(new URL(req.url).searchParams.get('days')||30);
 if(![7,30,90].includes(days))return json(req,{ok:false,message:'Período inválido.'},422);
 const {data,error}=await ctx.db.rpc('commercial_dashboard',{p_days:days});
 if(error)throw Error('commercial dashboard failed');
 return json(req,{ok:true,dashboard:data},200,{'Cache-Control':'no-store'});
});