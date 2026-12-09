// QR da instância ANAROSA. Nunca devolve credenciais nem dados brutos da Evolution.
const origin = 'https://www.lojaanarosa.com.br';
const authUrl = 'https://gpmbkptimjipqsayrvce.supabase.co/functions/v1/admin-integration-status';
const evolution = 'https://evolution.daylanches.com.br';
Deno.serve(async (req: Request) => {
  const headers = {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Cache-Control':'no-store, private','Content-Type':'application/json','Vary':'Origin'};
  const reply = (status:number, body:unknown) => new Response(JSON.stringify(body),{status,headers});
  if(req.headers.get('origin') && req.headers.get('origin')!==origin) return reply(403,{message:'Origem não autorizada.'});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(!['GET','POST'].includes(req.method))return reply(405,{message:'Método inválido.'});
  const authorization=req.headers.get('authorization')||'';
  if(!/^Bearer [^\s]+$/i.test(authorization))return reply(401,{message:'Sessão administrativa necessária.'});
  try{
    // Endpoint existente valida a sessão e a allowlist de administradores ativos.
    const auth=await fetch(authUrl,{headers:{authorization,apikey:'sb_publishable_l4oAXfH8gV_3gU3hIUHtBA_wDlm5SDv'},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!auth.ok)return reply(auth.status===401||auth.status===403?403:503,{message:'Não foi possível autorizar o administrador.'});
    const identity=await auth.json();
    if(identity.ok!==true)return reply(403,{message:'Acesso não autorizado.'});
    const key=Deno.env.get('ANAROSA_EVOLUTION_INSTANCE_KEY')?.trim();
    if(!key)return reply(503,{message:'Conexão WhatsApp ainda não configurada no servidor.'});
    const call=async(path:string)=>{
      let r: Response;
      try {
        r=await fetch(evolution+path,{headers:{apikey:key,Accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(15000)});
      } catch (e) {
        const kind=e instanceof Error && ['TimeoutError','AbortError'].includes(e.name)?'timeout':'network';
        console.warn('ANAROSA Evolution: '+kind);
        throw Error('EVOLUTION_'+kind);
      }
      if(!r.ok){console.warn('ANAROSA Evolution HTTP '+r.status);throw Error('EVOLUTION_HTTP_'+r.status);}
      try { return await r.json(); } catch { throw Error('EVOLUTION_INVALID_JSON'); }
    };
    const status=await call('/instance/connectionState/anarosa');
    const raw=status.instance?.state??status.state;
    const state=['open','close','connecting'].includes(raw)?raw:'unknown';
    if(req.method==='GET'||state==='open')return reply(200,{ok:true,state});
    if(state==='unknown')return reply(503,{message:'Estado da conexão indisponível.'});
    const qr=await call('/instance/connect/anarosa');
    const code=qr.base64??qr.qrcode?.base64;
    const image=typeof code==='string'&&code.length<300000&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(code)?code:null;
    return reply(200,{ok:true,state:'connecting',qr:image});
  }catch(e){
    const code=e instanceof Error?e.message:'';
    const match=/^EVOLUTION_HTTP_(\d{3})$/.exec(code);
    if(match)return reply(503,{message:'Evolution API respondeu HTTP '+match[1]+'. '+(['401','403'].includes(match[1])?'Verifique a credencial exclusiva ou bloqueio de acesso.':'Verifique o serviço da instância ANAROSA.'),code});
    if(code==='EVOLUTION_timeout')return reply(503,{message:'Evolution API não respondeu no tempo limite.',code});
    if(code==='EVOLUTION_network')return reply(503,{message:'Falha de rede entre Supabase e Evolution API.',code});
    if(code==='EVOLUTION_INVALID_JSON')return reply(503,{message:'Evolution API devolveu resposta inválida.',code});
    return reply(503,{message:'Não foi possível consultar o WhatsApp. Tente novamente.'});
  }
});
