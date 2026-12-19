/**
 * Revenda VAMAT - Gemini.gs
 * Cliente minimo da Gemini API (REST v1beta generateContent) para o assistente (Assistente.gs).
 * A IA so EXTRAI o que a pessoa disse (intencao + campos como texto) ou REESCREVE um texto
 * ja montado pelo codigo. Nada que a IA devolve e gravado sem validacao do Assistente.gs.
 * Dados enviados: so a frase/audio e as listas de NOMES de clientes e de produtos
 * (sem telefone, endereco ou valores). No nivel gratuito o Google pode usar esses dados.
 *
 * Propriedades de script:
 *   GEMINI_API_KEY  (obrigatoria) chave do Google AI Studio
 *   GEMINI_MODELO   (opcional)    nome do modelo; padrao GEM_MODELO_PADRAO
 *
 * Fontes (consultadas em 19/12/2026):
 *   Modelos:  https://aistudio.google.com/docs/models   (antigo ai.google.dev/gemini-api/docs/models)
 *   Precos / nivel gratuito: https://aistudio.google.com/docs/pricing
 *   Saida estruturada (generateContent): https://aistudio.google.com/docs/structured-output?generate-content=true
 *   Referencia REST: https://aistudio.google.com/api-reference/generate-content
 *   Audio: https://aistudio.google.com/docs/audio (audio/ogg aceito; inline ate 20 MB por pedido)
 * 'gemini-3.5-flash-lite' e estavel, tem nivel gratuito (inclusive audio) e saida estruturada.
 * Formato da saida JSON: a pagina de generateContent documenta generationConfig.responseFormat.text
 * {mimeType:'APPLICATION_JSON', schema}; a referencia ainda lista responseMimeType/responseJsonSchema.
 * Por isso: tenta o formato documentado; se der HTTP 400, tenta o antigo; se der 400 de novo,
 * pede JSON so no texto. Em todos os casos o JSON e extraido do texto com tolerancia (```json etc.).
 * O formato que funcionou fica guardado no cache por 6 h.
 *
 * Funcoes (internas, usadas pelo Assistente.gs):
 *   gemExtrair_(entrada, nomesClientes, nomesProdutos, hoje, contexto) -> {ok, dados?, erro?}
 *   gemReescrever_(texto) -> String | null
 */

var GEM_MODELO_PADRAO = 'gemini-3.5-flash-lite';
var GEM_PROP = { CHAVE: 'GEMINI_API_KEY', MODELO: 'GEMINI_MODELO' };
var GEM_URL_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
var GEM_TEMPERATURA = 0.1;
var GEM_MAX_AUDIO_B64 = 18 * 1024 * 1024; // pedido inline tem limite de 20 MB no total
var GEM_MAX_NOMES = 400;
var GEM_MAX_ITENS = 10;
var GEM_CACHE_FORMATO = 'gemFormatoJson';
var GEM_FORMATOS = ['responseFormat', 'responseJsonSchema', 'texto'];

var GEM_INTENCOES = ['novo_pedido', 'corrigir', 'marcar_entregue', 'marcar_pago', 'quem_deve',
  'quanto_deve', 'entregas_do_dia', 'galoes_semana', 'ajuda', 'outro'];
var GEM_PAGAMENTOS = ['fiado', 'pago_na_hora', 'nao_disse'];

/* ============================ Logica pura (testada no Node) ============================ */

function gemSchemaExtracao_() {
  return {
    type: 'object',
    properties: {
      intencao: { type: 'string', enum: GEM_INTENCOES },
      itens: {
        type: 'array',
        description: 'Um item por pedido. Para consultas e marcar entregue/pago, um item so com cliente/dia. Vazio se nada.',
        items: {
          type: 'object',
          properties: {
            cliente: { type: 'string', description: 'Nome do cliente como a pessoa falou. Vazio se nao disse.' },
            produto: { type: 'string', description: 'Produto como a pessoa falou. Vazio se nao disse.' },
            quantidade: { type: 'integer', description: 'Quantidade. 0 se nao disse.' },
            pagamento: { type: 'string', enum: GEM_PAGAMENTOS },
            diaEntrega: { type: 'string', description: 'Dia como a pessoa falou: hoje, amanha, quinta, 24/12. Vazio se nao disse.' }
          },
          required: ['cliente', 'produto', 'quantidade', 'pagamento', 'diaEntrega']
        }
      },
      transcricao: { type: 'string', description: 'Se for audio, o que a pessoa disse. Se for texto, vazio.' }
    },
    required: ['intencao', 'itens', 'transcricao']
  };
}

function gemInstrucaoExtracao_(nomes, produtos, hojeTxt, contexto) {
  var lista = (nomes || []).slice(0, GEM_MAX_NOMES).join('; ');
  var prods = (produtos || []).slice(0, GEM_MAX_NOMES).join('; ');
  return [
    'Voce ajuda uma revendedora de produtos de limpeza (galoes) a anotar pedidos pelo WhatsApp.',
    'As mensagens sao curtas e cruas, ou mensagens de clientes encaminhadas. Devolva SO o JSON pedido.',
    'Nao invente nada que nao esteja na mensagem. Hoje e ' + hojeTxt + '. Entregas: terca, quinta e sexta.',
    'Intencoes:',
    '- novo_pedido: "maria agua sanitaria", "joana 2 detergente pago", "vendi 2 pra Dona Maria fiado quinta",',
    '  ou cliente encaminhada "oi, me ve 2 de agua sanitaria pra quinta" (sem nome: cliente vazio).',
    '  Varios pedidos na mesma mensagem ("maria 2 agua sanitaria, joana 1 detergente") = varios itens.',
    '- corrigir: corrige o pedido que acabou de lancar ("nao, sao 3", "e pra sexta", "era detergente").',
    '- marcar_entregue: "maria entregue", "entreguei a Maria".',
    '- marcar_pago: "joana pagou", "recebi da Joana" (sem produto). Com produto e "pago" e pedido novo pago na hora.',
    '- quem_deve: "quem ta me devendo?".  - quanto_deve: "quanto a Maria deve?".',
    '- entregas_do_dia: "o que entrego amanha/hoje/quinta?".  - galoes_semana: "quantos galoes essa semana?".',
    '- ajuda: oi, ajuda, menu.  - outro: qualquer outra coisa.',
    'cliente e produto: copie como foi escrito/falado (ex.: "Dona Maria", "agua sanitaria"). Nao troque por',
    'outro nome das listas; use as listas so para acertar a grafia de palavras que realmente apareceram.',
    'quantidade: inteiro (dois -> 2); 0 se nao disse.',
    'pagamento: fiado (fiado, pendura, paga depois); pago_na_hora (pago, pagou, pix, dinheiro, na hora); senao nao_disse.',
    'diaEntrega: o dia como foi dito ("quinta", "amanha", "24/12"); vazio se nao disse. Nao calcule datas.',
    'transcricao: se veio audio, escreva o que foi dito; se veio texto, deixe vazio.',
    contexto ? 'Contexto: ' + contexto : '',
    'Clientes cadastrados (so nomes): ' + (lista || '(nenhum)'),
    'Produtos cadastrados: ' + (prods || '(nenhum)')
  ].filter(function (l) { return l; }).join('\n');
}

/** Valida/saneia o JSON devolvido pela IA. -> objeto limpo ou null. Pagamento ja vira PAGAMENTO.* ou ''. */
function gemValidarExtracao_(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.intencao !== 'string') return null;
  var intencao = GEM_INTENCOES.indexOf(o.intencao) >= 0 ? o.intencao : 'outro';
  var limpa = function (v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); };
  var brutos = Array.isArray(o.itens) ? o.itens : [];
  var itens = [];
  brutos.slice(0, GEM_MAX_ITENS).forEach(function (it) {
    if (!it || typeof it !== 'object') return;
    var q = formParseGaloes_(it.quantidade);
    if (q !== null && q > 999) q = null;
    var pag = '';
    if (it.pagamento === 'fiado') pag = PAGAMENTO.FIADO;
    else if (it.pagamento === 'pago_na_hora') pag = PAGAMENTO.NA_HORA;
    var item = { cliente: limpa(it.cliente, 80), produto: limpa(it.produto, 60), quantidade: q,
      pagamento: pag, diaEntrega: limpa(it.diaEntrega, 40) };
    if (item.cliente || item.produto || item.quantidade || item.pagamento || item.diaEntrega) itens.push(item);
  });
  return { intencao: intencao, itens: itens, transcricao: limpa(o.transcricao, 500) };
}

/** Texto da 1a resposta (ignora partes de "pensamento"). null se bloqueada/vazia. */
function gemTextoDaResposta_(corpo) {
  var j;
  try { j = JSON.parse(corpo); } catch (err) { return null; }
  var c = j && j.candidates && j.candidates[0];
  if (!c || !c.content || !c.content.parts) return null;
  var t = c.content.parts.filter(function (p) { return typeof p.text === 'string' && !p.thought; })
    .map(function (p) { return p.text; }).join('');
  return t ? t : null;
}

/** JSON do texto: puro, com cerca ```json, ou o primeiro {...} do texto. null se nao achar. */
function gemJsonDoTexto_(t) {
  var s = String(t == null ? '' : t).trim();
  try { return JSON.parse(s); } catch (e1) { /* segue */ }
  var m = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (m) { try { return JSON.parse(m[1]); } catch (e2) { /* segue */ } }
  var i = s.indexOf('{'), f = s.lastIndexOf('}');
  if (i >= 0 && f > i) { try { return JSON.parse(s.slice(i, f + 1)); } catch (e3) { /* segue */ } }
  return null;
}

/** generationConfig para cada formato de saida JSON. */
function gemConfigJson_(formato, schema) {
  var g = { temperature: GEM_TEMPERATURA };
  if (formato === 'responseFormat') g.responseFormat = { text: { mimeType: 'APPLICATION_JSON', schema: schema } };
  else if (formato === 'responseJsonSchema') { g.responseMimeType = 'application/json'; g.responseJsonSchema = schema; }
  return g;
}

/** true se todo numero do original aparece no reescrito (a IA nao pode mudar valores). */
function gemMesmosNumeros_(original, novo) {
  var nums = String(original).match(/\d+(?:[.,]\d+)*/g) || [];
  var n2 = String(novo).match(/\d+(?:[.,]\d+)*/g) || [];
  var resto = n2.slice();
  for (var i = 0; i < nums.length; i++) {
    var k = resto.indexOf(nums[i]);
    if (k < 0) return false;
    resto.splice(k, 1);
  }
  return resto.length === 0; // nem numero novo
}

/** 'audio/ogg; codecs=opus' -> 'audio/ogg' */
function gemMimeLimpo_(m) {
  var s = String(m || '').split(';')[0].trim().toLowerCase();
  return /^audio\/[a-z0-9.+-]+$/.test(s) ? s : 'audio/ogg';
}

/* ============================ Chamada HTTP ============================ */

function gemModelo_() {
  var p = PropertiesService.getScriptProperties().getProperty(GEM_PROP.MODELO);
  return (p && String(p).trim()) || GEM_MODELO_PADRAO;
}

/**
 * POST generateContent. Nunca lanca. -> {ok:true, texto} | {ok:false, erro, codigo?}
 * Nao registra o corpo enviado (tem nomes de clientes) nem a chave.
 */
function gemChamar_(contents, sistema, geracao) {
  var chave = String(PropertiesService.getScriptProperties().getProperty(GEM_PROP.CHAVE) || "").trim();
  if (!chave) {
    console.error('Gemini: propriedade de script ' + GEM_PROP.CHAVE + ' nao configurada.');
    return { ok: false, erro: 'sem_chave' };
  }
  var modelo = gemModelo_();
  var url = GEM_URL_BASE + encodeURIComponent(modelo) + ':generateContent';
  var corpo = { contents: contents, generationConfig: geracao };
  if (sistema) corpo.systemInstruction = { parts: [{ text: sistema }] };
  var opcoes = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': chave },
    payload: JSON.stringify(corpo),
    muteHttpExceptions: true
  };
  for (var tentativa = 1; tentativa <= 2; tentativa++) {
    var resp;
    try {
      resp = UrlFetchApp.fetch(url, opcoes);
    } catch (err) {
      console.error('Gemini (' + modelo + '): falha de rede/tempo esgotado: ' + err);
      if (tentativa === 2) return { ok: false, erro: 'rede' };
      Utilities.sleep(1000);
      continue;
    }
    var cod = resp.getResponseCode();
    var txt = resp.getContentText();
    if (cod === 200) {
      var t = gemTextoDaResposta_(txt);
      if (t === null) {
        console.error('Gemini (' + modelo + '): resposta vazia ou bloqueada: ' + String(txt).slice(0, 300));
        return { ok: false, erro: 'vazio' };
      }
      return { ok: true, texto: t };
    }
    if (cod === 429) {
      console.warn('Gemini (' + modelo + '): 429, cota/limite do nivel gratuito atingido.');
      return { ok: false, erro: 'cota', codigo: 429 };
    }
    if ((cod === 400 || cod === 403) && /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/.test(String(txt))) {
      console.error('Gemini (' + modelo + '): HTTP ' + cod + ': chave recusada (invalida, revogada ou sem permissao).');
      return { ok: false, erro: 'chave', codigo: cod };
    }
    if (cod >= 500 && tentativa === 1) {
      console.warn('Gemini (' + modelo + '): HTTP ' + cod + ', tentando de novo.');
      Utilities.sleep(1000);
      continue;
    }
    console.error('Gemini (' + modelo + '): HTTP ' + cod + ': ' + String(txt).slice(0, 300));
    return { ok: false, erro: 'http', codigo: cod };
  }
  return { ok: false, erro: 'http' };
}

/** Chama pedindo JSON, com a escada de formatos (ver topo). -> {ok, json} | {ok:false, erro} */
function gemChamarJson_(contents, sistema, schema) {
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (err) { cache = null; }
  var salvo = cache ? cache.get(GEM_CACHE_FORMATO) : null;
  var inicio = Math.max(0, GEM_FORMATOS.indexOf(salvo));
  for (var i = inicio; i < GEM_FORMATOS.length; i++) {
    var formato = GEM_FORMATOS[i];
    var sis = formato === 'texto'
      ? sistema + '\nResponda SO com um objeto JSON (sem texto antes ou depois) neste JSON Schema: ' + JSON.stringify(schema)
      : sistema;
    var r = gemChamar_(contents, sis, gemConfigJson_(formato, schema));
    if (!r.ok && r.erro === 'http' && r.codigo === 400 && i < GEM_FORMATOS.length - 1) {
      console.warn('Gemini: formato ' + formato + ' recusado (400); tentando o proximo.');
      continue;
    }
    if (!r.ok) return r;
    if (cache && formato !== salvo) { try { cache.put(GEM_CACHE_FORMATO, formato, 21600); } catch (err) { /* ok */ } }
    var obj = gemJsonDoTexto_(r.texto);
    if (obj === null) {
      console.error('Gemini: resposta sem JSON valido: ' + String(r.texto).slice(0, 200));
      return { ok: false, erro: 'json' };
    }
    return { ok: true, json: obj };
  }
  return { ok: false, erro: 'http' };
}

/**
 * Extrai intencao + itens. entrada = {tipo:'texto', texto} | {tipo:'audio', mimeType, base64}.
 */
function gemExtrair_(entrada, nomesClientes, nomesProdutos, hoje, contexto) {
  var partes = [];
  if (entrada.tipo === 'audio') {
    var b64 = String(entrada.base64 || '');
    if (!b64) return { ok: false, erro: 'sem_audio' };
    if (b64.length > GEM_MAX_AUDIO_B64) return { ok: false, erro: 'audio_grande' };
    partes.push({ inlineData: { mimeType: gemMimeLimpo_(entrada.mimeType), data: b64 } });
    partes.push({ text: 'Transcreva o audio acima e extraia os campos.' });
  } else {
    partes.push({ text: 'Mensagem: ' + String(entrada.texto || '').slice(0, 1000) });
  }
  var hojeTxt = formRotuloData_(hoje) + '/' + hoje.getFullYear();
  var r = gemChamarJson_([{ role: 'user', parts: partes }],
    gemInstrucaoExtracao_(nomesClientes, nomesProdutos, hojeTxt, contexto), gemSchemaExtracao_());
  if (!r.ok) return r;
  var dados = gemValidarExtracao_(r.json);
  if (!dados) {
    console.error('Gemini: JSON fora do formato: ' + JSON.stringify(r.json).slice(0, 200));
    return { ok: false, erro: 'formato' };
  }
  return { ok: true, dados: dados };
}

/** Reescreve em linguagem simples. null se falhar ou se mudar qualquer numero. */
function gemReescrever_(texto) {
  var sistema = 'Reescreva a mensagem abaixo em portugues do Brasil simples e carinhoso, para WhatsApp no celular. ' +
    'Mantenha TODOS os numeros, datas, valores e nomes exatamente iguais. Nao acrescente informacao. ' +
    'Sem tabelas. Pode manter os emojis. Responda so com a mensagem.';
  var r = gemChamar_([{ role: 'user', parts: [{ text: texto }] }], sistema, { temperature: GEM_TEMPERATURA });
  if (!r.ok) return null;
  var novo = String(r.texto).trim();
  if (!novo || novo.length > texto.length * 1.6 + 40 || !gemMesmosNumeros_(texto, novo)) {
    console.warn('Gemini: reescrita descartada (numeros diferentes ou texto longo demais).');
    return null;
  }
  return novo;
}
