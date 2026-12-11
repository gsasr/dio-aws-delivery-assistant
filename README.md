# Assistente de delivery com AWS Step Functions e Amazon Bedrock

Projeto do desafio da DIO. O assistente consulta um cardápio e acompanha pedidos fictícios. O Step Functions valida a entrada e conduz o fluxo. O Amazon Nova Micro, via Bedrock, redige uma atualização curta para pedidos encontrados.

O fluxo foi verificado localmente com dez cenários. A validação oficial do ASL e a inferência em uma conta AWS ficam para a execução do roteiro de nuvem.

## Fluxo

```mermaid
flowchart TD
    A["Receber e validar entrada"] -->|Cardápio| B["Retornar catálogo"]
    A -->|Pedido válido| C["Consultar pedido"]
    A -->|Entrada inválida| D["Orientar correção"]
    C -->|Encontrado| E["Redigir com Bedrock"]
    C -->|Desconhecido| F["Informar pedido não encontrado"]
    E -->|Resposta completa| G["Retornar texto e dados"]
    E -->|Falha ou resposta incompleta| H["Retornar texto padrão e dados"]
```

O [workflow em Amazon States Language](workflow.asl.json) contém dados de demonstração e usa JSONata para validar a entrada, consultar o pedido e preparar o corpo da chamada ao modelo. Só solicitações de status com um pedido conhecido acionam a integração. O modelo recebe o código e a situação já consultada. O campo estruturado `pedido` preserva os dados de origem e deve ser usado para exibir ou processar o status.

## Entradas e saídas

| Consulta | Entrada | Resultado |
| --- | --- | --- |
| Ver cardápio | `{"acao":"cardapio"}` | Três itens, em BRL e com preços em centavos |
| Consultar pedido | `{"acao":"status_pedido","pedido_id":"PED-102"}` | Pedido estruturado e mensagem com origem `bedrock` ou `resposta_padrao` |
| Consultar código desconhecido | `{"acao":"status_pedido","pedido_id":"PED-999"}` | `pedido_nao_encontrado` |
| Enviar entrada inválida | `{"acao":"status_pedido","pedido_id":102}` | `entrada_invalida` |

Exemplo de saída quando o serviço de inferência falha:

```json
{
  "status": "ok",
  "origem": "resposta_padrao",
  "pedido": {"id": "PED-102", "situacao": "saiu para entrega"},
  "mensagem": "Pedido PED-102: saiu para entrega."
}
```

Os pedidos `PED-101`, `PED-102` e `PED-103` são fictícios. Os preços também são de demonstração. O fluxo consulta dados e gera mensagens. Ele não registra compras, pagamentos ou alterações em pedidos.

## Reproduzir os testes locais

Com Node.js 20 ou superior e npm, execute na raiz do repositório:

```bash
npm install --no-save --no-package-lock jsonata@2.3.3
node verificar.cjs
```

O verificador lê a definição ASL, executa as expressões JSONata e injeta respostas simuladas do Bedrock. Ele confirma que a requisição ao modelo contém apenas o código e a situação recuperados do pedido. Não reproduz o agendamento, as retentativas ou a autorização do Step Functions.

| Grupo | Cenários verificados | Resultado local |
| --- | --- | --- |
| Roteamento | Cardápio, ação ausente, entrada em lista, ID inválido, pedido desconhecido | 5/5 |
| Bedrock simulado | Resposta completa, falha, conteúdo vazio, filtro e limite de tokens | 5/5 |

## Executar no AWS Step Functions

1. Na região **us-east-1**, confirme a disponibilidade do Amazon Nova Micro para sua conta e confira a opção de inferência regional. A definição usa `amazon.nova-micro-v1:0`.
2. Com AWS CLI v2 autenticada, valide a definição antes de criar recursos. Confira se `result` é `OK` e revise os diagnósticos.

   ```bash
   aws stepfunctions validate-state-machine-definition \
     --definition file://workflow.asl.json \
     --type STANDARD --severity WARNING --region us-east-1
   ```

3. Crie uma máquina **Standard** no console do Step Functions e cole a definição na aba de código do Workflow Studio. Use uma função de execução que confie no serviço `states.amazonaws.com` e autorize `bedrock:InvokeModel` apenas no modelo usado pelo fluxo. A política de permissões do modelo é:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": "bedrock:InvokeModel",
       "Resource": "arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-micro-v1:0"
     }]
   }
   ```

4. Inicie uma execução com a entrada de cardápio e confira os itens. Em outra execução, consulte `PED-102`. Verifique o estado `RedigirComBedrock` no histórico e confira `origem` no resultado. Se a origem for `resposta_padrao`, o histórico distingue falha da tarefa de uma geração sem texto completo.
5. Ao encerrar a prática, remova os recursos que tiver criado exclusivamente para o laboratório. O Step Functions Standard pode cobrar por transições e o Bedrock por inferência. Consulte a tabela vigente para a região e o modelo.

## Aprendizados

- Os estados `Choice` e `Pass` resolvem as consultas previsíveis. Isso evita chamadas ao modelo para cardápio, entradas inválidas e pedidos desconhecidos.
- O Bedrock redige a mensagem a partir dos dados recuperados. Preservar esses dados no resultado permite verificar a mensagem e reaproveitar o status sem interpretar texto gerado.
- Retentativas são limitadas e tratam falhas transitórias selecionadas. Se a tarefa falhar ou a resposta chegar vazia, truncada ou filtrada, o cliente ainda recebe o estado conhecido do pedido.

## Referências

- [AWS Step Functions — Integração otimizada com Amazon Bedrock](https://docs.aws.amazon.com/step-functions/latest/dg/connect-bedrock.html)
- [AWS Step Functions — Transformações com JSONata](https://docs.aws.amazon.com/step-functions/latest/dg/transforming-data.html)
- [Amazon Nova — Uso da API Invoke](https://docs.aws.amazon.com/nova/latest/userguide/using-invoke-api.html)
- [AWS — Assistente virtual com Serverless e Amazon Bedrock](https://aws.amazon.com/pt/blogs/aws-brasil/como-criar-um-assistente-virtual-de-baixa-latencia-com-multiplos-modelos-usando-serverless-e-amazon-bedrock/)
- [AWS — Preços do Step Functions](https://aws.amazon.com/pt/step-functions/pricing/) e [preços do Bedrock](https://aws.amazon.com/bedrock/pricing/)
