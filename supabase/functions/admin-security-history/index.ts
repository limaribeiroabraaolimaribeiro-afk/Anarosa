import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
const origins=new Set(['https://www.lojaanarosa.com.br','https://lojaanarosa.com.br']);
Deno.serve(async(req)=>{
 const origin=req.headers.get('origin')||'',headers={'Content-Type':'application/json','Cache-Control':'no-store, private','Vary':'Origin','Access-Control-Allow-Origin':origins.has(origin)?origin:'https://www.lojaanarosa.com.br','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info'};
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
 if(origin&&!origins.has(origin))return reply(403,{message:'Origem não autorizada.'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='GET')return reply(405,{message:'Método não permitido.'});
 const token=/^Bearer\s+([^\s]+)$/i.exec(req.headers.get('authorization')||'')?.[1];
 if(!token)return reply(401,{message:'Sessão necessária.'});
 try{
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.auth.getUser(token);
  if(error||!data.user)return reply(401,{message:'Sessão inválida.'});
  const p=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  const claims=JSON.parse(atob(p.padEnd(Math.ceil(p.length/4)*4,'=')));
  if(claims.sub!==data.user.id||typeof claims.session_id!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(claims.session_id))return reply(401,{message:'Sessão inválida.'});
  const check=await db.rpc('gestao_session_check_v3',{p_user:data.user.id,p_session:claims.session_id,p_aal:claims.aal??'aal1',p_endpoint:'admin-security-history',p_method:req.method});
  if(check.error)return reply(503,{message:'Não foi possível validar a sessão.'});
  if(check.data?.ok!==true)return reply(401,{message:'Acesso não autorizado.'});
  const history=await db.rpc('gestao_access_history',{p_user:data.user.id});
  if(history.error)return reply(503,{message:'Histórico indisponível.'});
  return reply(200,{ok:true,events:history.data});
 }catch{return reply(503,{message:'Segurança indisponível.'});}
});