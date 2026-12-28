export const MAX_VIDEO_BYTES=5*1024*1024;
const MAX_BODY_BYTES=MAX_VIDEO_BYTES+64*1024;
async function readBoundedBytes(req:Request,limit:number):Promise<Uint8Array>{
 const declared=Number(req.headers.get('content-length')||0);
 if(declared>limit||!req.body)throw Error('size');
 const reader=req.body.getReader();let total=0;const chunks:Uint8Array[]=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){await reader.cancel();throw Error('size');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.byteLength;}
 return bytes;
}
export async function readBoundedForm(req:Request):Promise<FormData>{const bytes=await readBoundedBytes(req,MAX_BODY_BYTES);return new Response(new Uint8Array(bytes),{headers:{'content-type':req.headers.get('content-type')||''}}).formData();}
export async function readBoundedJson(req:Request){return JSON.parse(new TextDecoder().decode(await readBoundedBytes(req,8192)));}
export function validateMP4(bytes:Uint8Array):boolean{
 return bytes.byteLength>=12 && bytes.byteLength<=MAX_VIDEO_BYTES && String.fromCharCode(...bytes.slice(4,8))==='ftyp';
}
export async function parsePost(form:FormData):Promise<{ok:true;body:{action:string;confirm:boolean;groupRevision:string;message:string};video:Uint8Array|null;fileName:string|null}|{ok:false;message:string}>{
 const message=form.get('message');const rev=form.get('groupRevision');
 if(form.get('action')!=='post'||form.get('confirm')!=='true'||typeof message!=='string'||!message.trim()||typeof rev!=='string'||!/^[a-f0-9]{64}$/.test(rev))return {ok:false,message:'Confira a mensagem e o grupo antes de publicar.'};
 const file=form.get('video');
 let video:Uint8Array|null=null,fileName:string|null=null;
 if(file!==null&&typeof file!=='string'){
  if(file.size===0)return {ok:false,message:'O vídeo selecionado está vazio.'};
  if(file.type!=='video/mp4'||file.size>MAX_VIDEO_BYTES||!file.name.toLowerCase().endsWith('.mp4'))return {ok:false,message:'Selecione um vídeo MP4 de até 5 MB.'};
  video=new Uint8Array(await file.arrayBuffer());if(!validateMP4(video))return {ok:false,message:'Arquivo MP4 inválido.'};
  fileName='anarosa-'+file.name.replace(/[^a-zA-Z0-9_.-]/g,'_').slice(-90);
 }else if(typeof file==='string'&&file)return {ok:false,message:'Arquivo inválido.'};
 if(message.length>(video?1024:4000))return {ok:false,message:video?'A legenda deve ter até 1024 caracteres.':'A mensagem deve ter até 4000 caracteres.'};
 return {ok:true,body:{action:'post',confirm:true,groupRevision:rev,message},video,fileName};
}
export function buildMediaPayload(group:string,caption:string,video:Uint8Array,fileName:string){
 if(!validateMP4(video))throw Error('invalid_video');
 let raw='';for(let offset=0;offset<video.length;offset+=16384)raw+=String.fromCharCode(...video.subarray(offset,offset+16384));
 return {number:group,mediatype:'video',mimetype:'video/mp4',caption,media:btoa(raw),fileName};
}
export function isVerifiedReceipt(response:any,group:string,video:boolean):boolean{
 const key=response?.key;
 return typeof key?.id==='string'&&key.id.length>0&&key.id.length<=200&&key.remoteJid===group&&key.fromMe===true&&(!video||response?.messageType==='videoMessage'||!!response?.message?.videoMessage);
}