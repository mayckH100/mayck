import { db, type IncomeType } from './db';

/** Nome do tipo padrão que recebe as rendas de um tipo excluído. */
export const FALLBACK_TYPE = 'Outro';

export class IncomeTypeError extends Error {}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ');

/** Quantas rendas usam cada tipo (id → quantidade). */
export async function incomeTypeUsage(): Promise<Record<number, number>> {
  const out: Record<number, number> = {};
  for (const i of await db.incomes.toArray()) out[i.typeId] = (out[i.typeId] ?? 0) + 1;
  return out;
}

async function getEditable(id: number): Promise<IncomeType> {
  const t = await db.incomeTypes.get(id);
  if (!t) throw new IncomeTypeError('Tipo não encontrado.');
  if (t.builtin) throw new IncomeTypeError('Os tipos padrão não podem ser alterados.');
  return t;
}

/** Cria um tipo (ou devolve o id de um com o mesmo nome). */
export async function addIncomeType(name: string): Promise<number> {
  const n = norm(name);
  if (!n) throw new IncomeTypeError('Informe o nome do tipo.');
  const existing = (await db.incomeTypes.toArray()).find((t) => t.name.toLowerCase() === n.toLowerCase());
  return existing?.id ?? db.incomeTypes.add({ name: n });
}

/** Renomeia um tipo criado pelo usuário. As rendas continuam ligadas pelo id, então já aparecem com o nome novo. */
export async function renameIncomeType(id: number, name: string): Promise<void> {
  await getEditable(id);
  const n = norm(name);
  if (!n) throw new IncomeTypeError('Informe o novo nome.');
  if (n.length > 40) throw new IncomeTypeError('Use até 40 caracteres.');
  const dup = (await db.incomeTypes.toArray()).find((t) => t.id !== id && t.name.toLowerCase() === n.toLowerCase());
  if (dup) throw new IncomeTypeError(`Já existe o tipo “${dup.name}”.`);
  await db.incomeTypes.update(id, { name: n });
}

/**
 * Exclui um tipo criado pelo usuário. Se houver rendas nele, só exclui com `moveToFallback`,
 * passando essas rendas para "Outro". Retorna quantas rendas foram movidas.
 */
export async function deleteIncomeType(id: number, opts: { moveToFallback?: boolean } = {}): Promise<number> {
  await getEditable(id);
  return db.transaction('rw', db.incomeTypes, db.incomes, async () => {
    const used = await db.incomes.where('typeId').equals(id).toArray();
    if (used.length && !opts.moveToFallback) throw new IncomeTypeError(`Este tipo está em ${used.length} renda(s).`);
    if (used.length) {
      const all = await db.incomeTypes.toArray();
      let fallback = all.find((t) => t.builtin && t.name === FALLBACK_TYPE) ?? all.find((t) => t.name === FALLBACK_TYPE);
      const fid = fallback?.id ?? (await db.incomeTypes.add({ name: FALLBACK_TYPE, builtin: true }));
      await db.incomes.where('typeId').equals(id).modify({ typeId: fid });
    }
    await db.incomeTypes.delete(id);
    return used.length;
  });
}
