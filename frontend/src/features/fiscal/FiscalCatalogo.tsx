import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { FaPlus, FaSearch } from 'react-icons/fa';
import type { Catalogo } from './FiscalBalcao';

const normalizar = (texto: string) => texto.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

export function FiscalCatalogo({ itens, trilha, limite, onAdd }: {
  itens: Catalogo[]; trilha: boolean; limite: boolean; onAdd: (item: Catalogo) => void;
}) {
  const id = useId();
  const listaId = `${id}-resultados`;
  const [busca, setBusca] = useState('');
  const [codigo, setCodigo] = useState('');
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(-1);
  const campo = useRef<HTMLInputElement>(null);
  const opcaoAtiva = useRef<HTMLLIElement>(null);
  const selecionado = itens.find(item => item.codigo === codigo);
  const termos = selecionado || !busca.trim() ? [] : normalizar(busca.trim()).split(/\s+/);
  const resultados = itens.filter(item => {
    const texto = normalizar(`${item.codigo} ${item.descricao}`);
    return termos.every(termo => texto.includes(termo));
  });

  useEffect(() => {
    if (aberto) opcaoAtiva.current?.scrollIntoView({ block: 'nearest' });
  }, [aberto, ativo]);

  function selecionar(item: Catalogo) {
    setCodigo(item.codigo);
    setBusca(item.descricao);
    setAberto(false);
    setAtivo(-1);
  }

  function navegar(evento: KeyboardEvent<HTMLInputElement>) {
    if (evento.nativeEvent.isComposing) return;
    if (evento.key === 'Escape' && aberto) {
      evento.preventDefault();
      setAberto(false);
      setAtivo(-1);
    } else if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault();
      setAberto(true);
      if (resultados.length) {
        setAtivo(indice => evento.key === 'ArrowDown'
          ? Math.min(resultados.length - 1, indice + 1)
          : indice < 0 ? resultados.length - 1 : Math.max(0, indice - 1));
      }
    } else if (evento.key === 'Enter') {
      evento.preventDefault();
      if (aberto && resultados[ativo]) selecionar(resultados[ativo]);
      else setAberto(true);
    }
  }

  return <div className="fiscal-catalog fiscal-catalog-search">
    <div className="fiscal-catalog-field" onBlur={evento => {
      if (!evento.currentTarget.contains(evento.relatedTarget)) { setAberto(false); setAtivo(-1); }
    }}>
      <label htmlFor={id}>Item do catálogo</label>
      <div className="fiscal-catalog-input">
        <FaSearch aria-hidden="true" />
        <input id={id} ref={campo} type="text" role="combobox" aria-autocomplete="list" aria-expanded={aberto}
          aria-controls={aberto ? listaId : undefined} aria-activedescendant={aberto && resultados[ativo] ? `${listaId}-${ativo}` : undefined}
          placeholder="Digite o nome ou código" autoComplete="off" value={busca}
          onFocus={evento => { setAberto(true); if (selecionado) evento.currentTarget.select(); }}
          onClick={() => { if (!aberto && selecionado) campo.current?.select(); setAberto(true); }}
          onChange={evento => { setBusca(evento.target.value); setCodigo(''); setAberto(true); setAtivo(0); }}
          onKeyDown={navegar} />
      </div>
      {aberto && <div className="fiscal-catalog-popup">
        <ul id={listaId} className="fiscal-catalog-options" role="listbox" aria-label="Itens encontrados no catálogo">
          {resultados.map((item, indice) => <li key={item.codigo} id={`${listaId}-${indice}`} role="option"
            ref={indice === ativo ? opcaoAtiva : undefined} aria-selected={indice === ativo || (ativo === -1 && item.codigo === codigo)}
            onMouseDown={evento => evento.preventDefault()} onClick={() => selecionar(item)}>
            <span>{item.descricao}</span><small>{item.codigo}</small>
          </li>)}
        </ul>
        {!resultados.length && <p role="status">Nenhum item encontrado.</p>}
      </div>}
    </div>
    <button type="button" disabled={!selecionado || limite} onClick={() => {
      if (!selecionado) return;
      onAdd(selecionado);
      setBusca(''); setCodigo(''); setAberto(false); setAtivo(-1);
    }}><FaPlus aria-hidden="true" /> {trilha ? 'Usar item' : 'Adicionar item'}</button>
  </div>;
}
