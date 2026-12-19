import { FaFileAlt, FaPrint, FaShieldAlt } from 'react-icons/fa';
import { LuBookOpen, LuCircleHelp, LuFileCheck2, LuWorkflow } from 'react-icons/lu';
import { useRef } from 'react';
import { FiscalHeading } from './FiscalHeading';

const steps = [
  ['Identifique a venda', 'Em Emissão manual, digite o nome ou código no campo Item do catálogo. Selecione o resultado e clique em Adicionar item. Brunch, bebidas e outros produtos podem ficar na mesma nota. Ajuste as quantidades e os valores cobrados.'],
  ['Preencha os dados fiscais', 'Informe a referência da venda e preencha a identificação do cliente conforme o modelo. Na NFS-e de trilha, selecione Sem identificação quando a operação permitir. Para pagamentos eletrônicos, use a instituição e a autorização do comprovante.'],
  ['Revise e confirme', 'Confira o tipo de nota, o ambiente, os itens e o total. Em produção, quem tem perfil de administrador fiscal pode confirmar a emissão oficial.'],
  ['Acompanhe e baixe', 'O retorno da emissão informa se a nota foi autorizada, está em processamento ou precisa de correção. Baixe o PDF e o XML no próprio retorno ou nas abas NFC-e, NF-e e NFS-e de Acompanhamento. Em Histórico de serviços, use o ZIP para baixar juntos os documentos disponíveis das NFS-e exibidas.'],
];
const faq = [
  ['Qual documento escolher?', 'Trilha usa NFS-e. Brunch e produtos de balcão usam NFC-e ou NF-e conforme a operação. A contabilidade deve confirmar a classificação e a regra aplicada a cada venda.'],
  ['Como salvar e retomar uma venda?', 'Use Salvar rascunho e depois Rascunhos → Retomar. A equipe fiscal pode abrir o mesmo rascunho. Os itens e valores ficam salvos. Preencha os dados do cliente e do comprovante ao concluir.'],
  ['Como emitir brunch e trilha na mesma venda?', 'Faça uma emissão para o brunch e outra para a trilha, cada uma com o valor da sua parte e uma referência de venda distinta.'],
  ['O que fazer com uma nota rejeitada?', 'Leia o motivo em Acompanhamento. Corrija a causa e, se a nota foi rejeitada, use a mesma referência ao preparar a correção. Se o envio estiver pendente ou incerto, consulte a operação antes de reenviar.'],
  ['Onde atualizar o catálogo e as regras?', 'Em Configuração fiscal, confira o cadastro do emissor, as regras do brunch e da trilha e a importação CPlug. Revise a classificação e valide uma prévia antes de confirmar a emissão.'],
  ['Onde ficam as reservas pagas pelo Asaas?', 'Abra Notas das reservas para acompanhar a cobrança e os documentos. A fila inicia quando o Asaas confirma o pagamento. Nos combos, os valores da trilha e do brunch são calculados automaticamente conforme as categorias registradas na reserva. Se houver uma pendência, o painel indica o dado necessário para emitir.'],
];

export function FiscalManual() {
  const manual = useRef<HTMLDivElement>(null);
  function print() {
    const closed = Array.from(manual.current?.querySelectorAll('details:not([open])') ?? []);
    closed.forEach(item => item.setAttribute('open', ''));
    try { window.print(); }
    finally { closed.forEach(item => item.removeAttribute('open')); }
  }
  return <div className="fiscal-manual" ref={manual}>
    <section className="fiscal-box">
      <FiscalHeading icon={LuBookOpen} tone="sand" title="Guia para a equipe e a contabilidade"
        detail="Consulte o passo a passo durante o atendimento ou salve uma cópia para usar no balcão."
        actions={<button type="button" onClick={print}><FaPrint aria-hidden="true" /> Imprimir ou salvar em PDF</button>} />
    </section>
    <div className="fiscal-help-layout">
      <article className="fiscal-box"><FiscalHeading icon={LuWorkflow} title="Da venda ao documento fiscal" /><ol className="fiscal-steps">{steps.map(([title, detail], i) => <li key={title}><span aria-hidden="true">{i + 1}</span><div><strong>{title}</strong><p>{detail}</p></div></li>)}</ol></article>
      <article className="fiscal-box fiscal-manual-roles"><FiscalHeading icon={LuFileCheck2} tone="blue" title="Quem faz o quê" />
        <div><FaFileAlt aria-hidden="true" /><div><h3>Contador</h3><p>Consulta notas e documentos, atualiza o cadastro fiscal e prepara rascunhos para revisão.</p></div></div>
        <div><FaShieldAlt aria-hidden="true" /><div><h3>Administrador fiscal</h3><p>Organiza a equipe fiscal, revisa rascunhos e confirma a emissão de notas oficiais.</p></div></div>
        <p className="fiscal-notice">Use homologação para treinar. Os testes ficam separados da emissão oficial.</p>
      </article>
    </div>
    <section className="fiscal-box fiscal-manual-faq" aria-label="Dúvidas frequentes">
      <FiscalHeading icon={LuCircleHelp} title="Dúvidas frequentes" />
      {faq.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
      <a href="https://notas.dev/app/suporte" target="_blank" rel="noopener noreferrer">Suporte do Notas Dev ↗</a>
    </section>
  </div>;
}
