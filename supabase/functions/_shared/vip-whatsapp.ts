export const EVOLUTION_BASE = 'https://evolution.daylanches.com.br';
export const EVOLUTION_INSTANCE = 'anarosa';
export const validGroup = (s: unknown): s is string =>
  typeof s === 'string' && /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{12,100}$/.test(s);
export const validPhone = (s: unknown): s is string =>
  typeof s === 'string' && /^55[1-9][0-9][0-9]{8,9}$/.test(s);
export type Job = { member_id: string; kind: 'confirmation'|'invite'; phone: string; display_name: string; group_url: string|null; token: string|null };
export function buildMessage(job: Job, currentGroup: string|null): string {
  if (!validPhone(job.phone)) throw Error('invalid_phone');
  const name = job.display_name.replace(/[\r\n\u0000-\u001f]/g, ' ').trim().split(/\s+/)[0].slice(0, 40);
  const greeting = 'Olá, ' + name + '! 🤎 Aqui é a ANAROSA.';
  if (job.kind === 'confirmation' && job.token && /^[0-9a-f]{64}$/.test(job.token)) {
    return greeting + '\n\nRecebemos seu cadastro no Clube VIP! Para confirmar que deseja participar, toque no link abaixo e confirme sua autorização:\nhttps://www.lojaanarosa.com.br/vip/#confirmar=' + job.token + '\n\nSe não realizou o cadastro ou não deseja participar, ignore esta mensagem. A participação é gratuita.';
  }
  if (job.kind === 'invite' && validGroup(currentGroup)) {
    return greeting + '\n\nSua participação no Clube VIP ANAROSA foi confirmada! ✨\n\nAcesse o grupo e solicite sua entrada:\n' + currentGroup + '\n\nVocê pode sair quando desejar. Seu telefone poderá ficar visível aos participantes do grupo.';
  }
  throw Error('invalid_job');
}
export async function digest(s: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))), b=>b.toString(16).padStart(2,'0')).join('');
}
export function equalHash(a: string,b: string): boolean {
  if (a.length !== 64 || b.length !== 64) return false;
  let n=0; for(let i=0;i<64;i++) n|=a.charCodeAt(i)^b.charCodeAt(i);
  return n===0;
}
export function resultState(status: number, body: unknown): { state: 'sent'|'failed'|'uncertain'; provider_id?: string; error_code?: string } {
  if(status>=200&&status<300){
    const key=(body as {key?:{id?:unknown}}|null)?.key;
    if(typeof key?.id==='string' && key.id.length>0 && key.id.length<=200) return {state:'sent',provider_id:key.id};
    return {state:'uncertain',error_code:'provider_missing_message_id'};
  }
  // No automatic retries: even an HTTP/network error can follow an accepted send.
  return {state:status>=400&&status<500?'failed':'uncertain',error_code:'provider_http_'+status};
}
