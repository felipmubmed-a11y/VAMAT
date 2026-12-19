/**
 * Revenda VAMAT - Formulario.gs
 * Google Form de pedido (4 perguntas). As respostas NAO vao para uma aba de respostas:
 * o gatilho de envio chama aoEnviarFormulario(e), que grava direto na aba Pedidos (oculta).
 *
 * Funcoes publicas (contrato de Config.gs):
 *   configurarFormulario()          -> URL de preenchimento (publishedUrl)
 *   atualizarListaClientesNoForm()  regrava opcoes de Cliente e Dia da entrega
 *   aoEnviarFormulario(e)           handler do envio
 *
 * GATILHO que o Menu.gs deve criar (gatilho do FORMULARIO, nao da planilha):
 *   ScriptApp.newTrigger('aoEnviarFormulario')
 *     .forForm(PropertiesService.getScriptProperties().getProperty(PROP.FORM_ID))
 *     .onFormSubmit().create();
 *   O evento traz e.response (FormResponse) e e.source (Form).
 *   (Tambem aceita, por tolerancia, o evento de planilha com e.namedValues.)
 *   Recomenda-se que rotinaDiaria() chame atualizarListaClientesNoForm() para
 *   "andar" as datas de entrega todo dia.
 */

var FORM_TITULO_ = 'Novo pedido - Revenda VAMAT';
var FORM_PERGUNTA_ = {
  CLIENTE: 'Cliente',
  GALOES: 'Quantos galões?',
  PAGAMENTO: 'Pagamento',
  DIA: 'Dia da entrega'
};
var FORM_PLACEHOLDER_CLIENTE_ = '(Nenhum cliente cadastrado - cadastre na aba Clientes)';
var FORM_DIAS_A_FRENTE_ = 14;
var FORM_SEMANA_ = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/* ===================== Logica pura (testada no Node) ===================== */

/** Datas de entrega (ter/qui/sex) de 'base' (inclusive) ate base + dias. Datas sem hora. */
function formProximasDatasEntrega_(base, dias) {
  dias = dias || FORM_DIAS_A_FRENTE_;
  var inicio = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  var lista = [];
  for (var i = 0; i <= dias; i++) {
    var d = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + i);
    if (NEGOCIO.DIAS_ENTREGA.indexOf(d.getDay()) >= 0) lista.push(d);
  }
  return lista;
}

/** 'Ter 22/12' */
function formRotuloData_(d) {
  var dd = (d.getDate() < 10 ? '0' : '') + d.getDate();
  var mm = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  return FORM_SEMANA_[d.getDay()] + ' ' + dd + '/' + mm;
}

/**
 * Converte 'Ter 22/12' (ou '22/12', '22/12/2026') em Date.
 * Sem ano: escolhe entre ano-1, ano e ano+1 de 'referencia' o mais proximo dela
 * (resolve a virada de ano: 'Ter 05/01' respondido em 30/12 -> janeiro do ano seguinte).
 * Retorna null se nao reconhecer.
 */
function formParseRotuloData_(texto, referencia) {
  var m = String(texto || '').match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return null;
  var dia = Number(m[1]), mes = Number(m[2]) - 1;
  if (mes < 0 || mes > 11 || dia < 1 || dia > 31) return null;
  var ref = referencia || new Date();
  var refDia = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  var anos;
  if (m[3]) {
    var a = Number(m[3]);
    anos = [a < 100 ? 2000 + a : a];
  } else {
    anos = [refDia.getFullYear() - 1, refDia.getFullYear(), refDia.getFullYear() + 1];
  }
  var melhor = null;
  anos.forEach(function (ano) {
    var d = new Date(ano, mes, dia);
    if (d.getMonth() !== mes || d.getDate() !== dia) return; // ex. 31/02 ou 29/02 em ano nao bissexto
    if (!melhor || Math.abs(d - refDia) < Math.abs(melhor - refDia)) melhor = d;
  });
  return melhor;
}

/** Chave de comparacao: sem acento, minusculas, espacos simples. */
function formNormalizarNome_(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Remove vazios e duplicados (mantem a 1a grafia), ordena sem diferenciar maiusculas/acentos. */
function formOrdenarNomes_(nomes) {
  var vistos = {};
  var lista = [];
  (nomes || []).forEach(function (n) {
    var limpo = String(n == null ? '' : n).replace(/\s+/g, ' ').trim();
    var chave = formNormalizarNome_(limpo);
    if (!chave || vistos[chave]) return;
    vistos[chave] = true;
    lista.push({ nome: limpo, chave: chave });
  });
  lista.sort(function (a, b) {
    if (a.chave < b.chave) return -1;
    if (a.chave > b.chave) return 1;
    return 0;
  });
  return lista.map(function (x) { return x.nome; });
}

/** Quantidade de galoes: inteiro >= 1, ou null. Aceita ' 3 ', '3,0'. */
function formParseGaloes_(v) {
  if (typeof v === 'number') return (v >= 1 && Math.floor(v) === v) ? v : null;
  var s = String(v == null ? '' : v).trim().replace(',', '.');
  if (!/^\d+(\.0+)?$/.test(s)) return null;
  var n = Number(s);
  return n >= 1 ? n : null;
}

/** Regex aceita pelo Forms: inteiro de 1 ate max (1 <= max <= 99). Ex. 30 -> ^\\s*([1-9]|[1-2][0-9]|3[0-0])\\s*$ */
function formRegexGaloes_(max) {
  if (max < 10) return '^\\s*([1-' + max + '])\\s*$';
  var dez = Math.floor(max / 10), uni = max % 10;
  var partes = ['[1-9]'];
  if (dez >= 2) partes.push('[1-' + (dez - 1) + '][0-9]');
  partes.push(dez + '[0-' + uni + ']');
  return '^\\s*(' + partes.join('|') + ')\\s*$';
}

/* ===================== Form ===================== */

function formAbrirSalvo_() {
  var id = PropertiesService.getScriptProperties().getProperty(PROP.FORM_ID);
  if (!id) return null;
  try {
    return FormApp.openById(id);
  } catch (err) {
    console.warn('Formulario salvo (' + id + ') nao abriu; vou criar outro. Erro: ' + err);
    return null;
  }
}

/** Cria o Form (ou reaproveita o salvo), garante as 4 perguntas e preenche as opcoes. Retorna a URL. */
function configurarFormulario() {
  var props = PropertiesService.getScriptProperties();
  try { props.setProperty(PROP.PLANILHA_ID, planilha_().getId()); } catch (err) { /* sem planilha ativa */ }

  var form = formAbrirSalvo_();
  if (!form) {
    form = FormApp.create(FORM_TITULO_);
    props.setProperty(PROP.FORM_ID, form.getId());
    console.log('Formulario criado: ' + form.getId());
  }
  form.setTitle(FORM_TITULO_)
    .setDescription('Anote aqui cada pedido. São só 4 perguntas.')
    .setCollectEmail(false)
    .setAllowResponseEdits(false)
    .setShowLinkToRespondAgain(true)
    .setConfirmationMessage('Pedido anotado! Para anotar outro, toque em "Enviar outra resposta".');
  form.setAcceptingResponses(true);
  // Forms novos podem nascer "nao publicados" (mudanca do Google em 2025/26): garante publicado.
  try {
    if (typeof form.isPublished === 'function' && !form.isPublished()) form.setPublished(true);
  } catch (err) { console.warn('Nao consegui publicar o formulario automaticamente: ' + err); }
  formGarantirPerguntas_(form);
  formPreencherOpcoes_(form);

  var url = form.getPublishedUrl();
  console.log('Link para anotar pedidos (salve na tela inicial do celular): ' + url);
  Logger.log('Link do formulario de pedidos: ' + url);
  return url;
}

function formAcharItem_(form, titulo, tipo) {
  var itens = form.getItems(tipo);
  for (var i = 0; i < itens.length; i++) if (itens[i].getTitle() === titulo) return itens[i];
  return null;
}

/** Garante as 4 perguntas na ordem; nao duplica se ja existirem. */
function formGarantirPerguntas_(form) {
  var T = FormApp.ItemType;
  var item;

  item = formAcharItem_(form, FORM_PERGUNTA_.CLIENTE, T.LIST);
  var cliente = item ? item.asListItem()
    : form.addListItem().setTitle(FORM_PERGUNTA_.CLIENTE).setChoiceValues([FORM_PLACEHOLDER_CLIENTE_]);
  cliente.setHelpText('Escolha o nome na lista.').setRequired(true);

  item = formAcharItem_(form, FORM_PERGUNTA_.GALOES, T.TEXT);
  var galoes = item ? item.asTextItem() : form.addTextItem().setTitle(FORM_PERGUNTA_.GALOES);
  var max = NEGOCIO.CAPACIDADE_CARRO;
  var validacao = FormApp.createTextValidation()
    .setHelpText('Digite só o número, de 1 a ' + max + '. Mais que isso: faça 2 pedidos.')
    .requireTextMatchesPattern(formRegexGaloes_(max))
    .build();
  galoes.setHelpText('Só o número. Ex.: 3').setRequired(true).setValidation(validacao);

  item = formAcharItem_(form, FORM_PERGUNTA_.PAGAMENTO, T.MULTIPLE_CHOICE);
  var pag = item ? item.asMultipleChoiceItem() : form.addMultipleChoiceItem().setTitle(FORM_PERGUNTA_.PAGAMENTO);
  pag.setChoiceValues([PAGAMENTO.NA_HORA, PAGAMENTO.FIADO]).setRequired(true);

  item = formAcharItem_(form, FORM_PERGUNTA_.DIA, T.LIST);
  var dia = item ? item.asListItem()
    : form.addListItem().setTitle(FORM_PERGUNTA_.DIA).setChoiceValues([formRotuloData_(hoje_())]);
  dia.setHelpText('Entregas: terça, quinta e sexta.').setRequired(true);
}

/** Nomes da aba Clientes (coluna NOME), limpos e ordenados. */
function formNomesClientes_() {
  var sh = aba_(ABA.CLIENTES);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, COL_CLIENTES.NOME, sh.getLastRow() - 1, 1).getValues();
  return formOrdenarNomes_(vals.map(function (r) { return r[0]; }));
}

function formPreencherOpcoes_(form) {
  var T = FormApp.ItemType;
  var nomes = formNomesClientes_();
  var itemCliente = formAcharItem_(form, FORM_PERGUNTA_.CLIENTE, T.LIST);
  var itemDia = formAcharItem_(form, FORM_PERGUNTA_.DIA, T.LIST);
  if (!itemCliente || !itemDia) {
    formGarantirPerguntas_(form);
    itemCliente = formAcharItem_(form, FORM_PERGUNTA_.CLIENTE, T.LIST);
    itemDia = formAcharItem_(form, FORM_PERGUNTA_.DIA, T.LIST);
  }
  itemCliente.asListItem().setChoiceValues(nomes.length ? nomes : [FORM_PLACEHOLDER_CLIENTE_]);
  var datas = formProximasDatasEntrega_(hoje_(), FORM_DIAS_A_FRENTE_).map(formRotuloData_);
  itemDia.asListItem().setChoiceValues(datas);
  console.log('Formulario atualizado: ' + nomes.length + ' clientes; datas: ' + datas.join(', '));
  return { clientes: nomes.length, datas: datas };
}

/** Regrava as opcoes de Cliente e Dia da entrega. Cria o Form se ainda nao existir. */
function atualizarListaClientesNoForm() {
  var form = formAbrirSalvo_();
  if (!form) {
    console.warn('Formulario ainda nao existe; criando agora.');
    configurarFormulario();
    return;
  }
  formPreencherOpcoes_(form);
}

/* ===================== Envio ===================== */

/** Extrai {cliente, galoes, pagamento, dia, quando} do evento (gatilho do Form ou da planilha). */
function formRespostasDoEvento_(e) {
  var r = { cliente: '', galoes: '', pagamento: '', dia: '', quando: new Date() };
  if (e && e.response) {
    r.quando = e.response.getTimestamp() || r.quando;
    e.response.getItemResponses().forEach(function (ir) {
      var t = ir.getItem().getTitle();
      var v = ir.getResponse();
      if (t === FORM_PERGUNTA_.CLIENTE) r.cliente = v;
      else if (t === FORM_PERGUNTA_.GALOES) r.galoes = v;
      else if (t === FORM_PERGUNTA_.PAGAMENTO) r.pagamento = v;
      else if (t === FORM_PERGUNTA_.DIA) r.dia = v;
    });
  } else if (e && e.namedValues) {
    var nv = e.namedValues;
    var pega = function (t) { return nv[t] ? String(nv[t][0]) : ''; };
    r.cliente = pega(FORM_PERGUNTA_.CLIENTE);
    r.galoes = pega(FORM_PERGUNTA_.GALOES);
    r.pagamento = pega(FORM_PERGUNTA_.PAGAMENTO);
    r.dia = pega(FORM_PERGUNTA_.DIA);
  } else {
    throw new Error('aoEnviarFormulario: evento sem e.response nem e.namedValues (rode pelo gatilho, nao pelo editor).');
  }
  return r;
}

/** Mapa chaveNormalizada -> {nome, podeFiado} da aba Clientes. */
function formMapaClientes_() {
  var mapa = {};
  var sh = aba_(ABA.CLIENTES);
  if (!sh || sh.getLastRow() < 2) return mapa;
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, COL_CLIENTES.PODE_FIADO).getValues();
  vals.forEach(function (row) {
    var nome = String(row[COL_CLIENTES.NOME - 1] || '').replace(/\s+/g, ' ').trim();
    var chave = formNormalizarNome_(nome);
    if (!chave || mapa[chave]) return;
    mapa[chave] = { nome: nome, podeFiado: formNormalizarNome_(row[COL_CLIENTES.PODE_FIADO - 1]) !== 'nao' };
  });
  return mapa;
}

/**
 * Valida as respostas e monta os dados do pedido. Nunca lanca: problemas viram 'alertas'
 * e o pedido e gravado mesmo assim.
 */
function formMontarPedido_(r, mapaClientes) {
  var alertas = [];
  var dados = { cliente: '', galoes: null, pagamento: '', diaEntrega: null, origem: 'Formulario', alertas: alertas };

  var chave = formNormalizarNome_(r.cliente);
  var cli = mapaClientes[chave];
  if (cli) {
    dados.cliente = cli.nome;
  } else {
    dados.cliente = String(r.cliente || '').trim() || '(sem cliente)';
    alertas.push('Cliente "' + dados.cliente + '" nao esta na aba Clientes');
  }

  dados.galoes = formParseGaloes_(r.galoes);
  if (dados.galoes === null) alertas.push('Quantidade de galoes invalida: "' + r.galoes + '"');

  if (r.pagamento === PAGAMENTO.NA_HORA || r.pagamento === PAGAMENTO.FIADO) {
    dados.pagamento = r.pagamento;
  } else {
    dados.pagamento = String(r.pagamento || '');
    alertas.push('Pagamento nao reconhecido: "' + r.pagamento + '"');
  }
  if (cli && !cli.podeFiado && dados.pagamento === PAGAMENTO.FIADO) {
    alertas.push('FIADO para cliente marcado "Pode comprar fiado? = Nao"');
  }

  dados.diaEntrega = formParseRotuloData_(r.dia, r.quando);
  if (!dados.diaEntrega || NEGOCIO.DIAS_ENTREGA.indexOf(dados.diaEntrega.getDay()) < 0) {
    var proxima = formProximasDatasEntrega_(r.quando, 7)[0] || null;
    alertas.push('Dia da entrega "' + r.dia + '" nao reconhecido' +
      (dados.diaEntrega ? ' (nao e ter/qui/sex)' : '') +
      (proxima && !dados.diaEntrega ? '; usei a proxima entrega ' + formRotuloData_(proxima) : ''));
    if (!dados.diaEntrega) dados.diaEntrega = proxima;
  }
  return dados;
}

/** Handler do gatilho onFormSubmit do FORM (ver topo do arquivo). */
function aoEnviarFormulario(e) {
  formGarantirPlanilhaAtiva_();
  var r;
  try {
    r = formRespostasDoEvento_(e);
  } catch (err) {
    console.error('Nao consegui ler a resposta do formulario: ' + err + ' | evento: ' + JSON.stringify(e && e.namedValues));
    throw err; // a resposta continua guardada no Form; o Google avisa a falha por e-mail
  }

  var dados;
  try {
    dados = formMontarPedido_(r, formMapaClientes_());
  } catch (err) {
    // validacao quebrou: grava o que veio, cru, para nao perder o pedido
    console.error('Validacao falhou, gravando dados crus: ' + err);
    dados = {
      cliente: String(r.cliente || '(sem cliente)'), galoes: formParseGaloes_(r.galoes),
      pagamento: String(r.pagamento || ''), diaEntrega: formParseRotuloData_(r.dia, r.quando),
      origem: 'Formulario', alertas: ['Erro na validacao: ' + err]
    };
  }
  if (dados.alertas.length) console.warn('Pedido com alerta: ' + dados.alertas.join(' | '));

  var res;
  try {
    res = registrarPedido_(dados);
  } catch (err) {
    console.error('PEDIDO NAO GRAVADO: ' + err + ' | respostas: ' + JSON.stringify(r));
    throw err;
  }

  if (typeof atualizarTelas === 'function') {
    try { atualizarTelas(); } catch (err) { console.error('Pedido ' + res.id + ' gravado, mas atualizarTelas falhou: ' + err); }
  }
  return res;
}

/** Em gatilho de Form, garante que planilha_() aponte para a planilha do negocio. */
function formGarantirPlanilhaAtiva_() { garantirPlanilha_(); }
