import type { AppContext } from './context.ts';
import { describeError, IntegrationError, ValidationError } from './errors.ts';
import { sha256Hex } from './crypto.ts';

// A unique fencing token per attempt prevents a resumed stale worker from
// submitting or completing a newer claim, even if the operation UUID is reused.
export async function runCreateMutation(
  ctx: AppContext,
  input: { key: string; resource: string; actor: string; payload: unknown },
  work: (submitted: () => Promise<void>) => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.key ?? '')) {
    throw new ValidationError('Informe uma referência de operação UUID válida.');
  }
  const attempt = crypto.randomUUID();
  const fingerprint = await sha256Hex(JSON.stringify(input.payload));
  const claim = await ctx.db.rpc('gestao_claim_create_v2', {
    p_key: input.key, p_resource: input.resource, p_actor: input.actor,
    p_fingerprint: fingerprint, p_attempt: attempt,
  });
  if (claim.error) throw new IntegrationError('operation_claim_failed', 'Não foi possível verificar a operação. Tente novamente com a mesma chave e os mesmos dados.', 503);
  switch (claim.data?.state) {
    case 'completed': return claim.data.result;
    case 'key_conflict': throw new IntegrationError('operation_key_conflict', 'Esta chave pertence a outro conjunto de dados ou operador. Se corrigiu dados rejeitados antes do envio, use um novo UUID; se o envio anterior é incerto, consulte o Bling antes.', 409);
    case 'processing': throw new IntegrationError('operation_processing', 'Existe um cadastro em processamento. Aguarde e repita somente com a mesma chave e os mesmos dados.', 409);
    case 'review': throw new IntegrationError('operation_review', 'O cadastro anterior pode ter sido enviado ao Bling. Confira o resultado antes de repetir; não crie outro produto.', 409);
    case 'claimed': break;
    default: throw new IntegrationError('operation_claim_failed','Estado de operação desconhecido; nenhum envio realizado.',503);
  }
  let submitted = false;
  const finish = async (status: string, result: Record<string, unknown>) => {
    const response = await ctx.db.rpc('gestao_finish_create_v2', {p_key: input.key,p_attempt: attempt,p_status: status,p_result: result});
    if (response.error || response.data !== true) throw new IntegrationError('operation_result_uncertain','Não foi possível registrar o resultado. Confira o Bling antes de repetir.',409);
  };
  let result: Record<string, unknown>;
  try {
    result = await work(async () => {
      const mark = await ctx.db.rpc('gestao_mark_create_v2',{p_key: input.key,p_attempt: attempt});
      if (mark.error || mark.data !== true) throw new IntegrationError('operation_claim_lost','A tentativa perdeu a reserva. Nenhum envio desta tentativa foi realizado.',409);
      submitted = true;
    });
  } catch (error) {
    const description = describeError(error);
    const remoteStatus = Number(description.details?.blingStatus ?? 0);
    const uncertain = submitted && ![400,401,403,404,422,429].includes(remoteStatus);
    await finish(uncertain ? 'review' : 'failed', {errorCode: description.code});
    throw error;
  }
  await finish('completed', result);
  return result;
}
