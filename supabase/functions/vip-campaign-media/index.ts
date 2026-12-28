import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { requireAdminUser } from '../_shared/vip-admin-auth.ts';
import { corsHeaders,handlePreflight } from '../_shared/cors.ts';
import { MAX_VIDEO_BYTES,readBoundedForm,validateMP4 } from '../vip-group-publisher/media.ts';
import { dispatch,uuid,MEDIA_SHA,reconcileUncertain } from './dispatch.ts';
Deno.serve(async req=>{
 const pre=handlePreflight(req);if(pre)return pre;
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store',...corsHeaders(req)}});
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
 let admin;try{admin=await requireAdminUser(req,db);if(!['owner','legacy_admin'].includes(admin.role))return reply(403,{ok:false});}catch{return reply(401,{ok:false});}
 if(req.method==='GET'){
  await reconcileUncertain(db,Deno.env.get('ANAROSA_EVOLUTION_INSTANCE_KEY')?.trim()||'');
  const {data,error}=await db.rpc('vip_campaign_media_plan');if(error||!data?.ok)return reply(409,{ok:false,status:'roster_changed'});
  return reply(200,{ok:true,items:data.items,mediaSha256:MEDIA_SHA});
 }
 if(req.method!=='POST')return reply(405,{ok:false});
 try{
  if(!req.headers.get('content-type')?.includes('multipart/form-data'))return reply(422,{ok:false,status:'invalid_media'});
  const form=await readBoundedForm(req),id=form.get('memberId'),file=form.get('video');
  if(form.get('confirm')!=='true'||typeof id!=='string'||!uuid.test(id)||!(file instanceof File)||file.type!=='video/mp4'||file.size>MAX_VIDEO_BYTES||!file.name.toLowerCase().endsWith('.mp4'))return reply(422,{ok:false,status:'invalid_input'});
  const video=new Uint8Array(await file.arrayBuffer());if(!validateMP4(video))return reply(422,{ok:false,status:'invalid_media'});
  const result=await dispatch(db,id,admin.id,video,Deno.env.get('ANAROSA_EVOLUTION_INSTANCE_KEY')?.trim()||'');
  return reply(result.state==='sent'?200:409,{ok:result.state==='sent',...result});
 }catch{return reply(409,{ok:false,status:'not_confirmed'});}
});
