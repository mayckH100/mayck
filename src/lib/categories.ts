/** Categorias das contas (opcionais) — usadas no limite de gastos por categoria. Iguais às do leitor de comprovantes no servidor. */
export const CATEGORIES = ['Moradia', 'Mercado', 'Alimentação', 'Contas da casa', 'Transporte', 'Saúde', 'Educação', 'Cartão', 'Lazer', 'Outros'] as const;

/** 2.11.0 — categorias extras sugeridas na importação do extrato (só no aparelho; o servidor não precisa conhecê-las). */
export const EXTRATO_CATEGORIES = ['Combustível', 'Assinaturas', 'Transferências', 'Impostos', 'Tarifas bancárias', 'Saque'] as const;

/** Todas as categorias de despesa (cadastro de conta, limites e revisão do extrato). "Outros" fica por último. */
export const EXPENSE_CATEGORIES: readonly string[] = [...CATEGORIES.filter((c) => c !== 'Outros'), ...EXTRATO_CATEGORIES, 'Outros'];

/** Pix/transferência entre contas do próprio titular: não é gasto nem receita. */
export const CAT_PROPRIA = 'Transferência entre contas próprias';
/** Entrada que devolve um gasto (Pix devolvido, estorno, reembolso). */
export const CAT_ESTORNO = 'Estorno/devolução';
/** Entrada comum (receita). */
export const CAT_RECEITA = 'Receita';
