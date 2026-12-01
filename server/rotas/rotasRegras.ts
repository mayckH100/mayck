/** v1.62.0 — MCK ROTAS: regras puras (placa, km, alertas de km, vencimentos). Usadas no servidor, na tela e nos testes. */
export const TIPOS_VEICULO = ['CARRO', 'MOTO', 'VAN', 'UTILITARIO', 'CAMINHAO', 'OUTRO'] as const;
export const COMBUSTIVEIS = ['GASOLINA', 'ETANOL', 'FLEX', 'DIESEL', 'GNV', 'ELETRICO', 'OUTRO'] as const;
export const STATUS_ROTA = ['RASCUNHO', 'PLANEJADA', 'ATRIBUIDA', 'EM_ANDAMENTO', 'PAUSADA', 'CONCLUIDA', 'CANCELADA', 'OCORRENCIA'] as const;
export const NOME_STATUS_ROTA: Record<(typeof STATUS_ROTA)[number], string> = {
  RASCUNHO: 'Rascunho', PLANEJADA: 'Planejada', ATRIBUIDA: 'Atribuída', EM_ANDAMENTO: 'Em andamento', PAUSADA: 'Pausada',
  CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada', OCORRENCIA: 'Com ocorrência',
};
export const NOME_TIPO_VEICULO: Record<(typeof TIPOS_VEICULO)[number], string> = { CARRO: 'Carro', MOTO: 'Moto', VAN: 'Van', UTILITARIO: 'Utilitário', CAMINHAO: 'Caminhão', OUTRO: 'Outro' };

export const normalizarPlaca = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Placa antiga (ABC1234) ou Mercosul (ABC1D23). */
export const placaValida = (p: string) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p);
export const placaFormatada = (p: string) => (/^[A-Z]{3}\d{4}$/.test(p) ? `${p.slice(0, 3)}-${p.slice(3)}` : p);
/** Final da placa (último dígito), usado no rodízio (fase 7). */
export const finalDaPlaca = (p: string) => Number(p.slice(-1));

export const kmReal = (ini: number | null | undefined, fim: number | null | undefined) => (ini != null && fim != null && fim >= ini ? fim - ini : null);

/** Alerta de km (documento, 3.11): só com hodômetro real; limite = kmLimite (ou kmPrevisto quando não há limite). */
export function alertaKm(r: { kmPrevisto?: number | null; kmLimite?: number | null; hodometroInicial?: number | null; hodometroFinal?: number | null }): string | null {
  const real = kmReal(r.hodometroInicial, r.hodometroFinal);
  const limite = r.kmLimite ?? r.kmPrevisto ?? null;
  if (real == null || limite == null) return null;
  return real > limite ? `Rodou ${real} km pelo hodômetro, acima do limite de ${limite} km (+${real - limite} km)` : null;
}

const DIA = 86_400_000;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const diasAte = (iso: string, hoje: string) => Math.round((utc(iso) - utc(hoje)) / DIA);

/** Licenciamento, seguro e CNH vencidos ou vencendo em até `janela` dias, do mais urgente ao menos. */
export function vencimentosFrota(
  veiculos: { placa: string; licenciamentoVence: string | null; seguroVence: string | null; status?: string }[],
  motoristas: { nome: string; cnhVence: string | null; status?: string }[],
  hoje: string, janela = 30,
) {
  const out: { quem: string; o: string; vencimento: string; dias: number }[] = [];
  for (const v of veiculos) {
    if (v.status === 'INATIVO') continue;
    if (v.licenciamentoVence) out.push({ quem: placaFormatada(v.placa), o: 'Licenciamento', vencimento: v.licenciamentoVence, dias: diasAte(v.licenciamentoVence, hoje) });
    if (v.seguroVence) out.push({ quem: placaFormatada(v.placa), o: 'Seguro', vencimento: v.seguroVence, dias: diasAte(v.seguroVence, hoje) });
  }
  for (const m of motoristas) if (m.cnhVence && m.status !== 'INATIVO') out.push({ quem: m.nome, o: 'CNH', vencimento: m.cnhVence, dias: diasAte(m.cnhVence, hoje) });
  return out.filter((x) => x.dias <= janela).sort((a, b) => a.dias - b.dias);
}
