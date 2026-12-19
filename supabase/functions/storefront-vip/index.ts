import { getServiceClient } from '../_shared/supabase.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
import { handlePreflight, resolveAllowedOrigin } from '../_shared/cors.ts';
Deno.serve(async(req:Request)=>{
 const pre=handlePreflight(req);if(pre)return pre;
 if(req.headers.get('origin')&&!resolveAllowedOrigin(req.headers.get('origin')))return json(req,{ok:false},403);
 try{
 const db=getServiceClient();
 if(req.method==='GET'){
 const {data,error}=await db.from('vip_settings').select('enrollment_enabled,group_url').eq('id',1).single();if(error)throw error;
 return json(req,{ok:true,enabled:data.enrollment_enabled,mode:!data.enrollment_enabled?'closed':data.group_url?'club':'waitlist'});
 }
 if(req.method!=='POST')return methodNotAllowed(req,['GET','POST']);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json(req,{ok:false,message:'Formato inválido.'},415);
 if(Number(req.headers.get('content-length')||0)>4096)return json(req,{ok:false},413);
 const reader=req.body?.getReader();if(!reader)return json(req,{ok:false},400);let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return json(req,{ok:false},413);}chunks.push(value);}const raw=new Uint8Array(size);let offset=0;for(const v of chunks){raw.set(v,offset);offset+=v.length;}let b;try{b=JSON.parse(new TextDecoder().decode(raw));}catch{return json(req,{ok:false,message:'Dados inválidos.'},400);}
 if(b?.action==='confirm_whatsapp'){
  if(typeof b.token!=='string'||!(/^[0-9a-f]{64}$/).test(b.token))return json(req,{ok:false,message:'Link inválido.'},422);
  const {data:confirmed,error:confirmError}=await db.rpc('vip_whatsapp_confirm',{p_token:b.token});
  if(confirmError)throw confirmError;
  if(confirmed!==true)return json(req,{ok:false,message:'Link inválido, já usado ou expirado. Fale com a ANAROSA.'},409,{'Cache-Control':'no-store'});
  return json(req,{ok:true,message:'Participação confirmada! Você receberá o convite pelo WhatsApp.'},200,{'Cache-Control':'no-store'});
 }
 const name=typeof b?.name==='string'?b.name.trim():'',city=typeof b?.city==='string'?b.city.trim():'';
 let phone=typeof b?.phone==='string'?b.phone.replace(/\D/g,''):'';
 if(phone.length===10||phone.length===11)phone='55'+phone;
 if(b?.consent!==true||b?.version!=='vip-v1'||name.length<2||name.length>100||city.length<2||city.length>80||!/^55[1-9][0-9][0-9]{8,9}$/.test(phone)||b?.website)return json(req,{ok:false,message:'Confira os dados e a autorização.'},422);
 const source=['site','instagram','balcao','whatsapp','indicacao','outro'].includes(b.source)?b.source:'site';
 const {data,error}=await db.rpc('vip_request_membership',{p_name:name,p_phone:phone,p_city:city,p_source:source});if(error)throw error;
 if(data==='disabled')return json(req,{ok:false,message:'Inscrições ainda não abertas.'},409);
 if(data==='busy')return json(req,{ok:false,message:'Limite temporário de cadastros. Tente mais tarde.'},429);
 if(data!=='received')throw Error('Unexpected result');
 // Share the current invitation only after an accepted registration. Do not expose it in GET.
 const {data:settings,error:settingsError}=await db.from('vip_settings').select('enrollment_enabled,group_url').eq('id',1).single();
 if(settingsError)throw settingsError;
 const inviteUrl=settings.enrollment_enabled&&typeof settings.group_url==='string'&&/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{12,100}$/.test(settings.group_url)?settings.group_url:null;
 return json(req,{ok:true,mode:inviteUrl?'club':'waitlist',inviteUrl,message:inviteUrl?'Cadastro recebido. Solicite entrada no grupo.':'Cadastro recebido. Aguarde o lançamento.'},200,{'Cache-Control':'no-store'});
 }catch{return json(req,{ok:false,message:'Serviço temporariamente indisponível.'},503);}
});