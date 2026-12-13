/**
 * v1.62.0 — MCK ROTAS: tipos e peças comuns das telas (Painel, Veículos, Motoristas, Locais, Rotas).
 * As regras (placa, km, status) vêm de server/rotas/rotasRegras.ts e a folha de server/lib/folha.ts (lógica pura).
 */
import { NOME_STATUS_ROTA, NOME_TIPO_VEICULO, placaFormatada } from '../../../server/rotas/rotasRegras';

export interface Veiculo {
  id: string; placa: string; marca: string; modelo: string; ano: number | null; tipo: keyof typeof NOME_TIPO_VEICULO; capacidade: string;
  combustivel: string; hodometro: number; status: 'ATIVO' | 'MANUTENCAO' | 'INATIVO'; licenciamentoVence: string | null; seguroVence: string | null; observacao: string;
}
export interface Pagamento { dia: number; valorCents: number; tipo: 'SALARIO' | 'ADIANTAMENTO' | 'SALDO' }
export interface Motorista {
  id: string; nome: string; telefone: string; email: string; cnhNumero: string; cnhCategoria: string; cnhVence: string | null;
  userId: string | null; veiculoId: string | null; status: 'ATIVO' | 'INATIVO'; observacao: string;
  salarioCents: number | null; dependentes: number; outrosDescontosCents: number; pagamentoDia: number | null; adiantamentoDia: number | null; adiantamentoPct: number;
  pagamentos?: Pagamento[];
}
export interface MembroEquipe { userId: string; nome: string; email: string; papel: string }
export interface Local {
  id: string; nome: string; papel: 'ORIGEM' | 'DESTINO' | 'AMBOS'; cnpj: string; endereco: string; cidade: string; uf: string; cep: string;
  contato: string; telefone: string; instrucoes: string;
  /** v1.63.0 */ lat: number | null; lng: number | null; recebeInicio: string; recebeFim: string; recebeDias: string; recebeObs: string;
}
export type StatusParada = 'PENDENTE' | 'FEITA' | 'PARCIAL' | 'RECUSADA' | 'FECHADO' | 'AVARIA';
export interface Parada {
  id: string; seq: number; tipo: 'COLETA' | 'ENTREGA' | 'PARADA'; localId: string | null; nome: string; endereco: string; quantidade: number | null;
  unidade: string; notaFiscal: string; status: StatusParada; quantidadeFeita: number | null; recebedor: string; ocorrencia: string; feitaEm: string | null; hodometro: number | null;
  /** v1.63.0: coordenadas, dados da NF e do canhoto (fotos vêm à parte) */
  lat: number | null; lng: number | null;
  nfNumero: string; nfSerie: string; nfChave: string; nfEmitenteCnpj: string; nfEmitenteNome: string; nfDestinatarioCnpj: string; nfDestinatarioNome: string;
  nfValorCents: number | null; nfVolumes: number | null; nfPesoKg: number | null;
  canhotoRecebedor: string; canhotoDocumento: string; canhotoDataHora: string; canhotoAssinado: boolean | null;
  /** v1.63.0: janela de recebimento e CNPJ do Local (só na rota aberta) */
  janela?: JanelaLocal | null; localCnpj?: string;
  /** v1.63.1: cidade, UF, CEP e observação da parada */
  cidade?: string; uf?: string; cep?: string; observacao?: string;
}
export interface JanelaLocal { recebeInicio: string; recebeFim: string; recebeDias: string; recebeObs: string }
export type StatusRota = keyof typeof NOME_STATUS_ROTA;
export interface Rota {
  id: string; numero: number; data: string; horaPrevista: string; veiculoId: string | null; motoristaId: string | null; contratante: string;
  status: StatusRota; kmPrevisto: number | null; kmLimite: number | null; hodometroInicial: number | null; hodometroFinal: number | null;
  freteCents: number; inicioEm: string | null; fimEm: string | null; observacao: string; paradas: Parada[]; kmReal: number | null; alerta: string | null;
  /** v1.66.0: custos da rota e o lucro (frete − custos) */
  combustivelCents?: number; pedagioCents?: number; outrosCustosCents?: number; outrosCustosDescricao?: string; custosCents?: number; lucroCents?: number;
}

export const NOME_PAPEL_LOCAL: Record<Local['papel'], string> = { ORIGEM: 'Coleta (origem)', DESTINO: 'Entrega (destino)', AMBOS: 'Coleta e entrega' };
export const NOME_TIPO_PARADA: Record<Parada['tipo'], string> = { COLETA: 'Coleta', ENTREGA: 'Entrega', PARADA: 'Parada' };
export const NOME_STATUS_PARADA: Record<StatusParada, string> = { PENDENTE: 'Pendente', FEITA: 'Feita', PARCIAL: 'Parcial', RECUSADA: 'Recusada', FECHADO: 'Local fechado', AVARIA: 'Avaria' };
export const NOME_STATUS_VEICULO: Record<Veiculo['status'], string> = { ATIVO: 'Ativo', MANUTENCAO: 'Em manutenção', INATIVO: 'Inativo' };
export const NOME_COMBUSTIVEL: Record<string, string> = { GASOLINA: 'Gasolina', ETANOL: 'Etanol', FLEX: 'Flex', DIESEL: 'Diesel', GNV: 'GNV', ELETRICO: 'Elétrico', OUTRO: 'Outro' };

const COR_STATUS: Record<StatusRota, string> = {
  RASCUNHO: '', PLANEJADA: '', ATRIBUIDA: 'blue', EM_ANDAMENTO: 'amber', PAUSADA: 'amber', CONCLUIDA: 'green', CANCELADA: 'red', OCORRENCIA: 'red',
};
export const BadgeRota = ({ status }: { status: StatusRota }) => <span className={`badge ${COR_STATUS[status] ?? ''}`}>{NOME_STATUS_ROTA[status] ?? status}</span>;
const COR_PARADA: Record<StatusParada, string> = { PENDENTE: '', FEITA: 'green', PARCIAL: 'amber', RECUSADA: 'red', FECHADO: 'amber', AVARIA: 'red' };
export const BadgeParada = ({ status }: { status: StatusParada }) => <span className={`badge ${COR_PARADA[status] ?? ''}`}>{NOME_STATUS_PARADA[status] ?? status}</span>;

/** "2026-11-30" → "30/11/2026". */
export const dataBr = (iso?: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
export const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const km = (n?: number | null) => (n == null ? '—' : `${n.toLocaleString('pt-BR')} km`);
export const nomeVeiculo = (v?: Veiculo | null) => (v ? [placaFormatada(v.placa), [v.marca, v.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · ') : '—');
/** Texto de número inteiro opcional ("" → null). */
export const intOuNull = (s: string) => { const t = s.replace(/\D/g, ''); return t ? Number(t) : null; };

/**
 * Próxima data em que cai o dia `dia` do mês, a partir de `hoje` (o próprio dia conta).
 * Dia que não existe no mês (31 em novembro) vira o último dia do mês.
 */
export function proximaData(dia: number, hoje = new Date()): Date {
  const ajuste = (a: number, m: number) => new Date(a, m, Math.min(dia, new Date(a, m + 1, 0).getDate()));
  const h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const neste = ajuste(h.getFullYear(), h.getMonth());
  return neste >= h ? neste : ajuste(h.getFullYear(), h.getMonth() + 1);
}
export const dataCurta = (d: Date) => d.toLocaleDateString('pt-BR');
