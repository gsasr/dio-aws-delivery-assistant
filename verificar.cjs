const assert = require('node:assert/strict');
const jsonata = require('jsonata');
const workflow = require('./workflow.asl.json');

async function resolver(valor, estados) {
  if (typeof valor === 'string' && valor.startsWith('{%') && valor.endsWith('%}')) {
    return jsonata(valor.slice(2, -2)).evaluate({}, { states: estados });
  }
  if (Array.isArray(valor)) {
    return Promise.all(valor.map(item => resolver(item, estados)));
  }
  if (valor && typeof valor === 'object') {
    const pares = await Promise.all(
      Object.entries(valor).map(async ([chave, item]) => [chave, await resolver(item, estados)]),
    );
    return Object.fromEntries(pares);
  }
  return valor;
}

// Executa o subconjunto de ASL usado no laboratório e injeta a resposta da tarefa.
async function executar(entrada, invocar) {
  let estado = workflow.StartAt;
  let dados = entrada;
  const visitados = new Set();

  while (estado) {
    assert.ok(!visitados.has(estado), `Ciclo inesperado em ${estado}`);
    visitados.add(estado);
    const passo = workflow.States[estado];
    assert.ok(passo, `Estado indefinido: ${estado}`);
    const contexto = { input: dados };

    if (passo.Type === 'Choice') {
      let proximo = passo.Default;
      for (const escolha of passo.Choices) {
        const condicao = await resolver(escolha.Condition, contexto);
        assert.equal(typeof condicao, 'boolean');
        if (condicao) {
          proximo = escolha.Next;
          break;
        }
      }
      estado = proximo;
      continue;
    }

    if (passo.Type === 'Task') {
      assert.equal(passo.Resource, 'arn:aws:states:::bedrock:invokeModel');
      const argumentos = await resolver(passo.Arguments, contexto);
      try {
        contexto.result = await invocar(argumentos);
      } catch (erro) {
        const captura = passo.Catch.find(item => item.ErrorEquals.includes('States.ALL'));
        if (!captura) throw erro;
        dados = await resolver(captura.Output, contexto);
        estado = captura.Next;
        continue;
      }
    } else {
      assert.equal(passo.Type, 'Pass');
    }

    dados = await resolver(passo.Output, contexto);
    if (passo.End) return dados;
    estado = passo.Next;
  }
  throw new Error('O fluxo terminou sem um estado de saída.');
}

function respostaModelo(texto, motivo = 'end_turn') {
  return {
    Body: {
      stopReason: motivo,
      output: { message: { content: [{ text: texto }] } },
    },
  };
}

async function main() {
  const consulta = { acao: 'status_pedido', pedido_id: 'PED-102' };
  const pedido = { id: 'PED-102', situacao: 'saiu para entrega' };
  const mensagemPadrao = 'Pedido PED-102: saiu para entrega.';
  const casos = [
    { nome: 'Cardápio', entrada: { acao: 'cardapio' }, status: 'ok', origem: 'catalogo_demo' },
    { nome: 'Ação ausente', entrada: {}, status: 'entrada_invalida' },
    { nome: 'Entrada em lista', entrada: [consulta], status: 'entrada_invalida' },
    { nome: 'ID inválido', entrada: { ...consulta, pedido_id: 102 }, status: 'entrada_invalida' },
    { nome: 'Pedido desconhecido', entrada: { ...consulta, pedido_id: 'PED-999' }, status: 'pedido_nao_encontrado' },
    { nome: 'Bedrock respondeu', resultado: respostaModelo('Seu pedido PED-102 saiu para entrega.'), origem: 'bedrock' },
    { nome: 'Bedrock falhou', falha: true, origem: 'resposta_padrao' },
    { nome: 'Resposta vazia', resultado: respostaModelo('   '), origem: 'resposta_padrao' },
    { nome: 'Resposta filtrada', resultado: respostaModelo('Trecho parcial', 'content_filtered'), origem: 'resposta_padrao' },
    { nome: 'Resposta truncada', resultado: respostaModelo('Trecho parcial', 'max_tokens'), origem: 'resposta_padrao' },
  ];

  for (const caso of casos) {
    let chamadas = 0;
    const resultado = await executar(caso.entrada ?? consulta, async argumentos => {
      chamadas++;
      assert.equal(argumentos.ModelId, 'amazon.nova-micro-v1:0');
      assert.equal(argumentos.Body.schemaVersion, 'messages-v1');
      const texto = argumentos.Body.messages[0].content[0].text;
      assert.deepEqual(JSON.parse(texto.slice(texto.indexOf('{'))), pedido);
      if (caso.falha) throw new Error('Falha de serviço simulada');
      return caso.resultado;
    });
    assert.equal(chamadas, caso.entrada ? 0 : 1, caso.nome);
    assert.equal(resultado.status, caso.status ?? 'ok', caso.nome);
    assert.equal(resultado.origem, caso.origem, caso.nome);
    if (caso.origem === 'catalogo_demo') assert.equal(resultado.itens.length, 3);
    if (!caso.entrada) assert.deepEqual({ ...resultado.pedido }, pedido);
    if (caso.origem === 'bedrock') assert.equal(resultado.mensagem, 'Seu pedido PED-102 saiu para entrega.');
    if (caso.origem === 'resposta_padrao') assert.equal(resultado.mensagem, mensagemPadrao);
    console.log(`${caso.nome}: ${resultado.status}${resultado.origem ? ' / ' + resultado.origem : ''}`);
  }
  console.log(`${casos.length}/${casos.length} cenários passaram.`);
}

main().catch(erro => {
  console.error(erro);
  process.exitCode = 1;
});
