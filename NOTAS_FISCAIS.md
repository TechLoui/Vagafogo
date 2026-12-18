# Notas fiscais de balcão da Vagafogo

Emissão manual em **Admin → Notas fiscais → Nova nota de balcão** (`/admin?aba=fiscal`). As vendas do Asaas mantêm a emissão de lá. O painel fiscal não recebe o webhook do Asaas, não cobra nem captura pagamento e não importa vendas do CPlug.

- **Trilha:** NFS-e para visitação, com descrição, valor, tomador e competência. O modelo parte da nota 21: serviço nacional `09.02.02`, CNAE `7990200` e NBS `118053200`. A configuração de ISS, retenções e demais tributos vem da combinação fiscal no Notas Dev. Confirme essa configuração com a contabilidade.
- **Brunch e produtos de balcão:** NFC-e (65) para venda presencial a consumidor e NF-e (55) quando for necessário o documento completo, incluindo para compradores com CNPJ. A integração cobre operações internas de Goiás no Simples (CRT 1) e os grupos tributários previstos no formulário. Operações fora desse escopo vão para o emissor/contabilidade.
- **Catálogo:** importe o CSV do CPlug em Configuração fiscal. O arquivo fornecido tem 136 itens ativos; apenas os dados usados no preenchimento ficam no armazenamento privado. O catálogo não valida os tributos nem atualiza preços de venda. Para brunch, confirme com a contabilidade qual classificação usar; só a regra aprovada pode ir para produção. A trilha continua sendo serviço, mesmo com cadastro de produto no CPlug.
- **Roteiro do caixa:** escolha venda, cliente e pagamento, confira a revisão e confirme explicitamente a emissão. Pix e cartão exigem os dados fiscais do comprovante. Não inserir número de cartão, validade, CVV ou token. A referência da venda bloqueia outro envio se houver nota autorizada ou resultado incerto. Se houver rejeição definitiva, faça nova revisão com a mesma referência depois de corrigir os dados.
- **Acompanhamento:** situação da emissão, retorno, PDF/XML de notas autorizadas e consulta de produtos. O histórico anterior de NFS-e, filtros e CSV continuam disponíveis. Cancelamentos, CC-e, contingência e operações especiais ficam no emissor.

## Cadastro confirmado e pendências

A1 ativo no Notas Dev até 08/12/2027. Cadastro de serviços no Portal Nacional, IM `2256`. A inscrição estadual foi localizada no [cadastro de contribuintes de Goiás](https://goias.gov.br/economia/consultas-e-servicos/) e gravada no [emitente do Notas Dev](https://notas.dev/app/emitente), com CRT 1 (Simples Nacional). A chave da empresa respondeu a consultas de saldo, certificado e emitente. Uma NF-e fictícia foi pré-validada no XSD pelo endpoint `/v1/nfe/validar`, sem transmissão à SEFAZ.

Pendências observadas no Notas Dev: saldo zero, CSC de NFC-e ausente em produção e homologação, nenhuma série de produção explícita de NF-e/NFC-e. Defina com a contabilidade uma série/numeração por modelo que não conflite com o CPlug, cadastre o CSC diretamente no Notas Dev e recarregue os créditos. A validação fiscal de brunch e a conferência de tributos da trilha continuam necessárias antes de produção.

## Publicação e verificação

1. Publique o backend no Railway mantendo as variáveis privadas `NOTAS_DEV_API_KEY` e `NOTAS_DEV_EMPRESA_ID` da Vagafogo. O acesso usa a política administrativa já existente do CRM. Nunca coloque a chave ou o certificado em variável `VITE_*`, pacote de publicação ou repositório.
2. Publique o painel no Hostinger depois do backend. Use o ZIP do painel sobre `public_html`, mantendo as outras páginas e os arquivos antigos. O ZIP do backend é fonte para atualização do serviço; não é para o Hostinger.
3. Entre no painel administrativo, importe o CSV em Configuração fiscal e abra Emissão manual. Confirme a operação em Homologação usando dados fictícios. Para NFC-e de homologação, cadastre também o CSC desse ambiente.
4. Depois de liberar cadastro, séries, tributos e saldo, use Produção para vendas reais de balcão que ainda não receberam nota.

No backend, execute `npm run build` e `node --test test/fiscal.test.js test/payment.idempotency.test.js`. No frontend, execute `npm run build` e `node --test test/fiscal.render.cjs` (configure `VAGAFOGO_REACT_TEST_RENDERER` se necessário).

O contrato é o da [API Notas Dev](https://notas.dev/docs). O backend envia apenas o conteúdo fiscal revisado. Rascunhos expiram em 20 minutos, as operações usam idempotência também no emissor, e o painel não oferece compra de créditos nem expõe chaves e CSC.
