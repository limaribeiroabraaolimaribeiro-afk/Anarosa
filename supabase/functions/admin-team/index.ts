import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
const origins=new Set(['https://www.lojaanarosa.com.br','https://lojaanarosa.com.br']);
const validRole=(v:unknown)=>v==='manager'||v==='employee';
Deno.serve(async(req)=>{
 const origin=req.headers.get('origin')||'',headers={'Content-Type':'application/json','Cache-Control':'no-store, private','Vary':'Origin','Access-Control-Allow-Origin':origins.has(origin)?origin:'https://www.lojaanarosa.com.br','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info'};
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
 if(origin&&!origins.has(origin))return reply(403,{message:'Origem não autorizada.'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(!['GET','POST'].includes(req.method))return reply(405,{message:'Método não permitido.'});
 const token=/^Bearer\s+([^\s]+)$/i.exec(req.headers.get('authorization')||'')?.[1];
 if(!token)return reply(401,{message:'Sessão necessária.'});
 try{
  const url=Deno.env.get('SUPABASE_URL')!;
  const db=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.auth.getUser(token);
  if(error||!data.user)return reply(401,{message:'Sessão inválida.'});
  const p=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  const claims=JSON.parse(atob(p.padEnd(Math.ceil(p.length/4)*4,'=')));
  if(claims.sub!==data.user.id||typeof claims.session_id!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(claims.session_id))return reply(401,{message:'Sessão inválida.'});
  const check=await db.rpc('gestao_session_check_v3',{p_user:data.user.id,p_session:claims.session_id,p_aal:claims.aal??'aal1',p_endpoint:'admin-team',p_method:req.method});
  if(check.error)return reply(503,{message:'Não foi possível validar a sessão.'});
  if(check.data?.ok!==true)return reply(check.data?.reason==='forbidden'?403:401,{message:'Acesso não autorizado.'});
  const role=check.data.role,canManage=role==='owner'||role==='legacy_admin';
  if(req.method==='GET'){
   if(!canManage)return reply(200,{ok:true,role,canManage:false});
   const result=await db.from('store_admins').select('user_id,email,name,active,access_role').order('created_at');
   if(result.error)return reply(503,{message:'Equipe indisponível.'});
   return reply(200,{ok:true,role,canManage:true,users:result.data.map(u=>({id:u.user_id,email:u.email,name:u.name,active:u.active,role:u.access_role}))});
  }
  if(!canManage)return reply(403,{message:'Somente administradores podem gerenciar usuários.'});
  const body=await req.json();
  if(!body||typeof body!=='object'||!['invite','authorize','update'].includes(body.action))return reply(400,{message:'Operação inválida.'});
  if(typeof body.password!=='string'||body.password.length<1||body.password.length>1024||!data.user.email)return reply(400,{message:'Confirme sua senha atual.'});
  // Reauthentication in a separate session, never log password or tokens.
  const anon=Deno.env.get('SUPABASE_ANON_KEY');
  if(!anon)return reply(503,{message:'Reautenticação indisponível.'});
  const auth=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
  try{
   const verified=await auth.auth.signInWithPassword({email:data.user.email,password:body.password});
   if(verified.error||verified.data.user?.id!==data.user.id)return reply(403,{message:'Senha atual incorreta ou reautenticação indisponível.'});
  }finally{try{await auth.auth.signOut({scope:'local'});}catch{/* no persisted session */}}
  const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(body.action!=='update'&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254))return reply(400,{message:'E-mail inválido.'});
  if(body.action==='invite'){
   const existing=await db.rpc('gestao_find_team_user',{p_actor:data.user.id,p_email:email});
   if(existing.error)return reply(503,{message:'Não foi possível verificar o e-mail.'});
   if(existing.data)return reply(409,{message:'Este e-mail já possui conta confirmada. Use Autorizar conta.'});
   const invite=await db.auth.admin.inviteUserByEmail(email,{redirectTo:'https://www.lojaanarosa.com.br/gestao/'});
   if(invite.error)return reply(400,{message:'Convite não enviado. Verifique o e-mail e as configurações de envio do Supabase.'});
   return reply(200,{ok:true,message:'Convite enviado. Autorize a conta depois da confirmação do e-mail.'});
  }
  if(!validRole(body.role)||typeof body.active!=='boolean')return reply(400,{message:'Cargo ou status inválido.'});
  const name=typeof body.name==='string'?body.name.trim().slice(0,120):null;
  let target=body.id;
  if(body.action==='authorize'){
   const found=await db.rpc('gestao_find_team_user',{p_actor:data.user.id,p_email:email});
   if(found.error)return reply(503,{message:'Não foi possível consultar a conta.'});
   target=found.data;
   if(!target)return reply(404,{message:'Conta não encontrada ou e-mail ainda não confirmado.'});
  }
  if(typeof target!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(target))return reply(400,{message:'Usuário inválido.'});
  const change=await db.rpc('gestao_team_change',{p_actor:data.user.id,p_target:target,p_role:body.role,p_active:body.active,p_name:name});
  if(change.error)return reply(503,{message:'Não foi possível salvar o usuário.'});
  if(change.data!==true)return reply(403,{message:'Conta protegida ou alteração não autorizada.'});
  return reply(200,{ok:true,message:'Permissões atualizadas.'});
 }catch{return reply(503,{message:'Não foi possível concluir a operação.'});}
});