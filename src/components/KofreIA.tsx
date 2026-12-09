import { useEffect, useRef, useState } from 'react';
import { carregarEstado, perguntar, registrarTroca, salvarEstado, type EstadoIA } from '../lib/ia/conversa';
import { comAtrasoMinimo } from '../lib/ia/atraso';

/**
 * 2.10.0 — MCK Kofre IA: botão flutuante (canto inferior direito, acima da barra de navegação) que abre o chat de
 * consulta das despesas. Minimizar, expandir e fechar sem sair da página. Somente consulta.
 * 2.10.1 — a resposta aparece só 10 s depois do envio (atraso no app, ver lib/ia/atraso.ts), com "digitando…";
 * dá para minimizar/fechar durante a espera e não se envia outra pergunta até a resposta chegar.
 */
type Modo = 'fechado' | 'aberto' | 'expandido' | 'minimizado';
const SUGESTOES = ['Quanto gastei este mês?', 'Gastos por categoria', 'Qual foi minha maior despesa?', 'Compare com o mês passado', 'Contas pendentes'];

const Icone = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

export function KofreIA({ userId }: { userId: string }) {
  const [modo, setModo] = useState<Modo>('fechado');
  const [estado, setEstado] = useState<EstadoIA>(() => carregarEstado(userId));
  const [texto, setTexto] = useState('');
  const [pensando, setPensando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const aguardando = useRef(false);
  const montado = useRef(true);
  useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);

  useEffect(() => { setEstado(carregarEstado(userId)); }, [userId]);
  useEffect(() => { salvarEstado(userId, estado); }, [userId, estado]);
  useEffect(() => { if (modo === 'aberto' || modo === 'expandido') { fim.current?.scrollIntoView({ block: 'end' }); campo.current?.focus(); } }, [modo, estado.mensagens.length, pensando]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && modo !== 'fechado') setModo('minimizado'); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [modo]);

  const enviar = async (q: string) => {
    const pergunta = q.trim().slice(0, 300);
    if (!pergunta || pensando || aguardando.current) return;
    aguardando.current = true;
    const inicio = Date.now();
    setTexto('');
    setPensando(true);
    const atual = estado;
    setEstado({ ...atual, mensagens: [...atual.mensagens, { de: 'voce', texto: pergunta }] });
    try {
      const { resposta, bruta } = await comAtrasoMinimo(perguntar(atual, pergunta), undefined, inicio);
      if (montado.current) setEstado(registrarTroca(atual, pergunta, resposta, bruta));
    } finally {
      aguardando.current = false;
      if (montado.current) setPensando(false);
    }
  };

  if (modo === 'fechado') {
    return (
      <button className="kia-fab" onClick={() => setModo('aberto')} aria-label="Abrir MCK Kofre IA" title="MCK Kofre IA">
        <Icone d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12zM8.5 12h.01M12 12h.01M15.5 12h.01" />
        <span>IA</span>
      </button>
    );
  }

  return (
    <section className={`kia-janela kia-${modo}`} role="dialog" aria-label="MCK Kofre IA">
      <header className="kia-topo" onClick={() => modo === 'minimizado' && setModo('aberto')}>
        <span className="kia-titulo"><b>MCK</b> Kofre IA</span>
        <span className="kia-acoes">
          {modo !== 'minimizado' && <button onClick={(e) => { e.stopPropagation(); setModo('minimizado'); }} aria-label="Minimizar" title="Minimizar"><Icone d="M5 12h14" /></button>}
          {modo === 'minimizado' && <button onClick={(e) => { e.stopPropagation(); setModo('aberto'); }} aria-label="Abrir" title="Abrir"><Icone d="M6 15l6-6 6 6" /></button>}
          {modo !== 'minimizado' && (
            <button onClick={(e) => { e.stopPropagation(); setModo(modo === 'expandido' ? 'aberto' : 'expandido'); }} aria-label={modo === 'expandido' ? 'Reduzir' : 'Expandir'} title={modo === 'expandido' ? 'Reduzir' : 'Expandir'}>
              <Icone d={modo === 'expandido' ? 'M9 4v5H4M15 20v-5h5M20 9h-5V4M4 15h5v5' : 'M4 9V4h5M20 15v5h-5M15 4h5v5M9 20H4v-5'} />
            </button>
          )}
          <button onClick={(e) => { e.stopPropagation(); setModo('fechado'); }} aria-label="Fechar" title="Fechar"><Icone d="M6 6l12 12M18 6L6 18" /></button>
        </span>
      </header>
      {modo !== 'minimizado' && (
        <>
          <div className="kia-msgs" aria-live="polite">
            {!estado.mensagens.length && (
              <div className="kia-boas-vindas">
                <p>Pergunte sobre as suas despesas. Eu calculo com os seus lançamentos e só consulto: não altero nada.</p>
                <div className="kia-sugestoes">{SUGESTOES.map((s) => <button key={s} onClick={() => enviar(s)} disabled={pensando}>{s}</button>)}</div>
              </div>
            )}
            {estado.mensagens.map((m, i) => <div key={i} className={`kia-msg kia-${m.de}${m.erro ? ' kia-erro' : ''}`}>{m.texto}</div>)}
            {pensando && <div className="kia-msg kia-ia kia-pensando" role="status">MCK Kofre IA está digitando<span className="kia-pontos" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></div>}
            <div ref={fim} />
          </div>
          <form className="kia-entrada" onSubmit={(e) => { e.preventDefault(); void enviar(texto); }}>
            <input ref={campo} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300} placeholder={pensando ? 'Aguarde a resposta…' : 'Ex.: quanto gastei em novembro?'} aria-label="Sua pergunta" disabled={pensando} />
            <button type="submit" disabled={pensando || !texto.trim()} aria-label="Enviar"><Icone d="M4 12l16-8-6 16-2-7z" /></button>
          </form>
        </>
      )}
    </section>
  );
}
