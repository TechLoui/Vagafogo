# Correção de participantes em PIX pendente

`POST /internal/agente/ferramentas/corrigir-pix` exige a autenticação interna
do agente. O equivalente administrativo é
`POST /crm/agente/reservas/:id/corrigir-pix`.

A operação exige o código da reserva, o telefone vinculado, as quantidades e
idades completas e `confirmouResumo: true`. O servidor recalcula preços, valida
idades e disponibilidade. Nesta versão, oferta, data, horário e titular são
preservados. Não aceita cartão, pagamento confirmado ou estorno.

O Asaas recebe um PUT na cobrança PIX existente. O código da reserva e o ID da
cobrança permanecem os mesmos; nenhum novo recebível é criado. O QR dinâmico
pode manter o mesmo conteúdo. O valor efetivo é conferido no provedor depois
da atualização, e o QR/copia e cola são recuperados novamente.

Um registro durável em `_agent_pix_corrections` controla concorrência e
retentativas. Enquanto a alteração estiver em andamento, links e rascunhos
não disponibilizam o PIX anterior. Os caches de idempotência, checkout e
rascunhos são sincronizados antes de liberar o resultado. Uma resposta HTTP
202 significa conciliação pendente: não deve ser apresentada como conclusão
nem provocar criação de outra cobrança.

Webhooks de reservas corrigidas consultam o estado e valor atuais no provedor
e respeitam a atualização em andamento antes de enviar a confirmação.
Atribuição comercial, comissão, origem e regras financeiras são preservadas.

Validação local, com Firestore e Asaas simulados:

```sh
npm run build
node --test test/agentPixCorrection.test.js test/agentPixCorrectionContexts.test.js test/botPaymentFlow.test.js
```

A IA deve coletar a mudança, revalidar as informações e pedir confirmação do
novo resumo antes de chamar `corrigir_reserva_pix`. Mudanças no serviço de IA
podem ser publicadas separadamente do gateway WhatsApp; não reiniciar ou
desvincular o gateway para aplicar esta funcionalidade.
