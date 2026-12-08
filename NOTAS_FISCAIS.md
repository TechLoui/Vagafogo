# Notas fiscais da Vagafogo

A aba administrativa `?aba=fiscal` consulta NFS-e no Notas Dev e oferece filtros por situação/competência, paginação e downloads autenticados de PDF/XML. Preparação e emissão continuam no painel do emissor. Não há emissão automática ao receber pagamentos.

O painel tem Visão geral, Histórico e documentos e Configuração fiscal, com consulta de validade do A1 e checklist do emissor. Uma consulta de saldo bem-sucedida confirma a conexão; a presença de variáveis, isoladamente, não é apresentada como conexão verificada.

Refinamento visual: quatro áreas, incluindo Rotina e ajuda; temas claro/escuro integrados às variáveis do Admin; navegação móvel em duas colunas; visão geral com progresso e atalhos de pendências; busca por número/tomador na página atual e exportação CSV das notas exibidas. A exportação protege células que poderiam ser interpretadas como fórmulas. Paginação, filtros de situação e competência, acesso a PDF/XML, rejeições, certificado, recarga, cadastro de produtos e suporte permanecem disponíveis. Notas de produtos, emissão, cancelamento e correção são operados no Notas Dev e identificados como tal na interface.

A prévia foi inspecionada com dados fictícios nos temas claro e escuro, em desktop e larguras de 390 e 320 px. Não houve transbordamento horizontal da página. O teste React cobre navegação, busca, limpeza de filtros, CSV e conteúdo de ajuda, sem fazer emissões.

Em 08/12/2026, a chave restrita à empresa foi instalada nas variáveis privadas de produção do Railway e validada com a API de saldo (produção, zero créditos). O PFX fornecido abriu localmente com a senha informada, contém chave privada e tem validade de 08/12/2026 a 08/12/2027. Isso não equivale a cadastro no emissor: o envio pelo navegador ficou bloqueado pela permissão da extensão para arquivos locais. O código fiscal permanece aguardando a contabilidade.

Atualização após documentos da contabilidade: o usuário anexou o arquivo ao formulário e o Notas Dev confirmou o A1 validado e cadastrado. Foram salvos item LC 116 `09.02`, inscrição municipal `2256` e endereço do cartão CNPJ. Regime exibido pelo emissor: ME/EPP no Simples; motor NFS-e Nacional. Certificado ativo até 08/12/2027.

A NFS-e 21, de 08/12/2026, informa tributação nacional `09.02.02` e NBS `1.1805.32.00`. O cartão CNPJ inclui CNAE secundário de turismo `79.90-2-00`; o CNAE principal é comércio `47.21-1-03` e não deve ser propagado automaticamente para uma nota de visitação. O formulário de nota avulsa foi preparado, sem valor/tomador e sem emissão, com CNAE `7990200`, NBS `118053200` e descrição proposta pelo contador, ainda com marcador de data a substituir. Esses campos são específicos da nota e não equivalem a um padrão persistente da conta.

O contador informou Simples Nacional sem regime especial, emissão pelo Portal Nacional e separação de brunch/produtos da nota de serviço. Permanecem sem resposta a alíquota do Simples, percentuais aproximados dos tributos, orientação de IBS/CBS e regra do momento de emissão para antecipações/cancelamentos. Não inferir percentual zero a partir de traços na nota de exemplo. A consulta de optantes confirma não enquadramento no SIMEI e não opção pelos regimes regulares IBS/CBS.

## Ativação

1. Confirmar com a contabilidade o item da LC 116 e os dados fiscais. O formulário do emissor mostrava 17.06 (publicidade); esse padrão não foi confirmado para a Vagafogo.
2. Validar o certificado A1 no Notas Dev, na empresa Vagafogo. Não copiar o PFX nem sua senha para o repositório.
3. Criar uma chave vinculada somente à Vagafogo e salvar como `NOTAS_DEV_API_KEY` nas variáveis privadas do backend Railway. Usar `NOTAS_DEV_EMPRESA_ID=GMlEjc6pvr4PWY58M0BuqwLm16FX5ydQ`.
4. Publicar backend e frontend. O backend reutiliza a autorização administrativa do CRM (`CRM_ADMIN_EMAILS`/claim admin).
5. Conferir checklist, histórico e saldo na aba. A conta estava sem créditos em 08/12/2026. Compra de créditos é feita no emissor.

Nunca usar `VITE_` para a chave: variáveis com esse prefixo são públicas. Nenhuma rota aceita credenciais ou certificados pelo navegador da Vagafogo. Downloads passam pelo backend; URLs de sessão do emissor não são usadas como arquivos públicos.

## Validação

Backend: `npm run build` e `node --test test/fiscal.test.js`.
Frontend: `npm run build`.
Teste de interface: `node --test test/fiscal.render.cjs` (mesmo fixture React usado pelos testes existentes; configurar `VAGAFOGO_REACT_TEST_RENDERER` em outras máquinas).
Contrato oficial: https://notas.dev/docs e https://notas.dev/openapi.json.

Ainda é necessário validar a integração real com uma chave da empresa e o cadastro fiscal concluído. A compilação e os testes locais não comprovam emissão fiscal nem publicação.
