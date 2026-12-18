import { IntegrationError, ValidationError } from './errors.ts';
import { mapBlingCategory, toId, type StoreCategoryRow } from './product-mapper.ts';

export function parseCategoryInput(body: Record<string, unknown>) {
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ValidationError('Informe um nome de categoria entre 2 e 120 caracteres.');
  }
  const parent = body.parentBlingId == null || body.parentBlingId === '' ? null : body.parentBlingId;
  if (parent !== null && (typeof parent !== 'string' || !/^[1-9]\d{0,15}$/.test(parent) || !Number.isSafeInteger(Number(parent)))) {
    throw new ValidationError('Categoria principal inválida.');
  }
  const key = body.operationKey;
  if (typeof key !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
    throw new ValidationError('Referência de operação inválida.');
  }
  return { name, parentBlingId: parent as string | null, operationKey: key };
}

export const categoryNameKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');

function mappedCategories(raw: Record<string, unknown>[]): StoreCategoryRow[] {
  return raw.map(mapBlingCategory).filter((r): r is StoreCategoryRow => r !== null)
    .map(r => ({ ...r, parent_bling_id: r.parent_bling_id === '0' ? null : r.parent_bling_id }));
}

export function categoryTree(rows: Array<{id: string; bling_id: string; name: string; parent_id: string | null}>) {
  const byId = new Map(rows.map(row => [row.id, row]));
  return rows.map(row => {
    const names = [row.name];
    const seen = new Set([row.id]);
    let parent = row.parent_id;
    while (parent && !seen.has(parent)) {
      const node = byId.get(parent);
      if (!node) break;
      seen.add(parent);
      names.unshift(node.name);
      parent = node.parent_id;
    }
    return { blingId: String(row.bling_id), name: row.name,
      parentBlingId: row.parent_id ? byId.get(row.parent_id)?.bling_id ?? null : null, path: names.join(' → ') };
  }).sort((a,b) => a.path.localeCompare(b.path, 'pt-BR'));
}

type CategoryClient = {
  getCategories(): Promise<Record<string, unknown>[]>;
  createCategory(payload: { descricao: string; categoriaPai?: { id: number } }): Promise<{data: Record<string, unknown>}>;
};

// Bling is authoritative. Check for an existing sibling before any write.
export async function createOrReuseCategory(
  client: CategoryClient,
  sync: (rows: StoreCategoryRow[]) => Promise<Map<string,string>>,
  input: ReturnType<typeof parseCategoryInput>,
  submitted: () => Promise<void>,
) {
  let rows = mappedCategories(await client.getCategories());
  if (input.parentBlingId && !rows.some(r => r.bling_id === input.parentBlingId)) {
    throw new ValidationError('Categoria principal não encontrada no Bling. Atualize a lista.');
  }
  const match = (r: StoreCategoryRow) => categoryNameKey(r.name) === categoryNameKey(input.name) &&
    r.parent_bling_id === input.parentBlingId;
  const matches = rows.filter(match);
  if (matches.length > 1) throw new ValidationError('Há categorias duplicadas no Bling. Selecione uma existente.');
  let id: string | undefined = matches[0]?.bling_id;
  const created = !id;
  if (!id) {
    await submitted();
    const result = await client.createCategory({ descricao: input.name, ...(input.parentBlingId ? { categoriaPai: { id: Number(input.parentBlingId) } } : {}) });
    id = toId(result?.data?.id) ?? undefined;
    if (!id || !/^[1-9]\d*$/.test(id)) {
      throw new IntegrationError('category_not_verified','Não foi possível confirmar o ID no Bling. Confira antes de repetir.',409);
    }
  }
  try {
    if (created) rows = mappedCategories(await client.getCategories());
    if (!rows.some(r => r.bling_id === id && match(r))) throw new Error('category_not_verified');
    const synced = await sync(rows);
    if (!synced.has(id)) throw new Error('category_not_synced');
  } catch {
    return { ok:true, blingId:id, created, syncPending:true,
      message:'Categoria identificada no Bling, mas a sincronização está pendente. Atualize a lista antes de usá-la; não cadastre novamente.' };
  }
  return {ok:true, blingId:id, created, syncPending:false,
    message:created ? 'Categoria cadastrada no Bling e sincronizada.' : 'Categoria já existente, sincronizada sem duplicar.'};
}
