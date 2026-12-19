/**
 * Revenda VAMAT - Menu.gs
 * Menu (so aparece no computador), gatilhos e instalacao.
 *
 * Funcoes publicas:
 *   atualizarTelas()       monta Painel do Dia e Fiado
 *   onOpen()               menu "Revenda" (gatilho simples)
 *   aoEditar(e)            handler do gatilho onEdit INSTALAVEL (caixinhas Entregue/Pago; aba Clientes)
 *   rotinaDiaria()         gatilho diario ~5h: lista de clientes/datas do Form + telas
 *   instalar()             configura tudo e (re)cria os gatilhos
 *   menuAbrirFormulario()  item do menu (mostra o link do formulario)
 *   menuAplicarClientes()  gatilho de uso unico, ~1 min depois de editar a aba Clientes
 * (Itens de menu e gatilhos nao podem chamar funcoes terminadas em "_", por isso estes nomes.)
 */

var MENU_CACHE_CLIENTES = 'menuClientesPendente';
var MENU_ATRASO_CLIENTES_MS = 60 * 1000;

/* ============================ Publicas ============================ */

function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('Revenda')
      .addItem('Abrir assistente', 'abrirAssistente')
      .addItem('Atualizar telas', 'atualizarTelas')
      .addItem('Abrir formulário de pedido', 'menuAbrirFormulario')
      .addSeparator()
      .addItem('Instalar / reinstalar', 'instalar')
      .addToUi();
  } catch (err) {
    console.warn('onOpen: ' + err); // sem UI (ex.: celular) - ignora
  }
}

function atualizarTelas() {
  menuGarantirPlanilha_();
  painComTrava_(menuAtualizarInterno_);
}

/** Handler do gatilho onEdit instalavel. */
function aoEditar(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  var nome = sh.getName();
  if (nome === ABA.PAINEL || nome === ABA.FIADO) {
    menuTratarCaixinha_(e, sh, nome);
  } else if (nome === ABA.CLIENTES) {
    menuAgendarClientes_();
  }
}

function rotinaDiaria() {
  menuGarantirPlanilha_();
  if (typeof atualizarListaClientesNoForm === 'function') {
    try { atualizarListaClientesNoForm(); } catch (err) { console.error('rotinaDiaria/form: ' + err); }
  }
  atualizarTelas();
}

/** Gatilho de uso unico criado ao editar a aba Clientes (debounce). */
function menuAplicarClientes() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'menuAplicarClientes') ScriptApp.deleteTrigger(t);
  });
  try { CacheService.getScriptCache().remove(MENU_CACHE_CLIENTES); } catch (err) { /* ok */ }
  menuGarantirPlanilha_();
  if (typeof atualizarListaClientesNoForm === 'function') {
    try { atualizarListaClientesNoForm(); } catch (err) { console.error('menuAplicarClientes/form: ' + err); }
  }
  atualizarTelas();
}

function menuAbrirFormulario() {
  var ui = SpreadsheetApp.getUi();
  var url = menuUrlFormulario_();
  if (!url) {
    ui.alert('O formulário ainda não foi criado. Use o menu Revenda > Instalar / reinstalar.');
    return;
  }
  var html = HtmlService.createHtmlOutput(
    '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">' +
    '<p><a href="' + url + '" target="_blank" style="font-size:18px">Abrir o formulário de pedido</a></p>' +
    '<p>Link para mandar ao celular / salvar na tela inicial:</p>' +
    '<input style="width:100%;font-size:13px" readonly value="' + url + '" onclick="this.select()">' +
    '</div>').setWidth(460).setHeight(190);
  ui.showModalDialog(html, 'Formulário de pedido');
}

function instalar() {
  var ss = planilha_();
  var faltam = [];
  if (typeof configurarPedidos !== 'function') faltam.push('configurarPedidos');
  if (typeof configurarFormulario !== 'function') faltam.push('configurarFormulario');
  if (typeof atualizarListaClientesNoForm !== 'function') faltam.push('atualizarListaClientesNoForm');
  if (typeof aoEnviarFormulario !== 'function') faltam.push('aoEnviarFormulario');
  if (typeof lerPedidos !== 'function') faltam.push('lerPedidos');
  if (typeof marcarEntregue !== 'function') faltam.push('marcarEntregue');
  if (typeof marcarPago !== 'function') faltam.push('marcarPago');
  if (faltam.length) {
    menuAvisar_('Faltam arquivos do motor (Pedidos.gs / Formulario.gs): ' + faltam.join(', '));
    return;
  }

  configurarPedidos();
  var url = configurarFormulario();
  atualizarListaClientesNoForm();
  var formId = PropertiesService.getScriptProperties().getProperty(PROP.FORM_ID);
  try { PropertiesService.getScriptProperties().setProperty(PROP.PLANILHA_ID, ss.getId()); } catch (err) { /* ok */ }
  // Fuso e idioma da planilha: o .xlsx importado herda o da conta. Datas gravadas pelo script
  // (meia-noite em America/Sao_Paulo) apareceriam no dia anterior se o fuso da planilha fosse outro.
  try {
    if (ss.getSpreadsheetTimeZone() !== NEGOCIO.FUSO) ss.setSpreadsheetTimeZone(NEGOCIO.FUSO);
    if (ss.getSpreadsheetLocale() !== 'pt_BR') ss.setSpreadsheetLocale('pt_BR');
  } catch (err) { console.warn('Fuso/idioma da planilha: ' + err); }

  menuGarantirAba_(ABA.PAINEL);
  menuGarantirAba_(ABA.FIADO);

  // gatilhos: apaga todos os do projeto e recria
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('aoEditar').forSpreadsheet(ss).onEdit().create();
  if (formId) ScriptApp.newTrigger('aoEnviarFormulario').forForm(formId).onFormSubmit().create();
  ScriptApp.newTrigger('rotinaDiaria').timeBased().everyDays(1).atHour(5).inTimezone(NEGOCIO.FUSO).create();

  painComTrava_(menuAtualizarInterno_);
  menuProtegerTelas_();
  menuOrdenarAbas_(ss);

  menuAvisar_('Pronto! Gatilhos criados (edição, formulário e rotina das 5h).\n\n' +
    'Link do formulário de pedido (salve na tela inicial do celular):\n' + (url || '(não encontrado)'));
}

/* ============================ Internas ============================ */

/** Em gatilho de Form/tempo pode nao haver planilha ativa: abre pelo ID salvo. */
function menuGarantirPlanilha_() { garantirPlanilha_(); }

function menuAtualizarInterno_() {
  var dados = menuCarregarDados_();
  var erros = [];
  try { painMontar_(dados); } catch (err) { erros.push('Painel: ' + err); }
  try { fiaMontar_(dados); } catch (err) { erros.push('Fiado: ' + err); }
  if (erros.length) throw new Error(erros.join(' | '));
}

/** Le pedidos e clientes uma vez para as duas telas. */
function menuCarregarDados_() {
  var d = { erro: null, pedidos: [], clientes: {}, hojeN: painDiaNum_(hoje_()), agoraTxt: '' };
  try { d.agoraTxt = Utilities.formatDate(new Date(), NEGOCIO.FUSO, "dd/MM 'às' HH:mm"); } catch (err) { d.agoraTxt = ''; }
  if (typeof lerPedidos !== 'function') {
    d.erro = 'O motor de pedidos (Pedidos.gs) ainda não está instalado.';
    return d;
  }
  try {
    d.pedidos = painNormalizarPedidos_(lerPedidos() || []);
  } catch (err) {
    d.erro = 'Não consegui ler os pedidos: ' + (err && err.message || err);
    return d;
  }
  try { d.clientes = menuLerClientes_(); } catch (err) { console.warn('Clientes: ' + err); d.clientes = {}; }
  return d;
}

/** Aba Clientes -> { chave: {nome, bairro, whats, whatsLink, podeFiado, comoRecebe, endereco, referencia, tipo, obs} } */
function menuLerClientes_() {
  var sh = aba_(ABA.CLIENTES);
  var mapa = {};
  if (!sh || sh.getLastRow() < 2) return mapa;
  var largura = Math.min(sh.getLastColumn(), COL_CLIENTES.WHATSAPP_LINK);
  if (largura < 1) return mapa;
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, largura).getValues();
  var C = COL_CLIENTES;
  var pega = function (r, col) { return col <= r.length ? r[col - 1] : ''; };
  vals.forEach(function (r) {
    var nome = String(pega(r, C.NOME) || '').trim();
    if (!nome) return;
    var k = painChave_(nome);
    if (mapa[k]) return; // primeiro vence
    mapa[k] = {
      nome: nome, bairro: pega(r, C.BAIRRO), whats: pega(r, C.WHATSAPP), whatsLink: pega(r, C.WHATSAPP_LINK),
      podeFiado: pega(r, C.PODE_FIADO), comoRecebe: pega(r, C.COMO_RECEBE), endereco: pega(r, C.ENDERECO),
      referencia: pega(r, C.REFERENCIA), tipo: pega(r, C.TIPO), obs: pega(r, C.OBS)
    };
  });
  return mapa;
}

/**
 * Caixinha Entregue (Painel) / Pago (Fiado). So edicao de 1 celula na coluna D.
 * Seguranca contra corrida: se a tela foi reconstruida entre o toque e este gatilho,
 * a celula ja mostra o estado real do pedido que esta nela; so agimos se o valor atual
 * bate com o que foi tocado (e.value) - nesse caso marcar e no maximo um no-op.
 */
function menuTratarCaixinha_(e, sh, nome) {
  var r = e.range;
  if (r.getNumRows() !== 1 || r.getNumColumns() !== 1 || r.getColumn() !== PAIN_COL.CHECK) return;
  var acao = menuAcaoCaixinha_(nome, sh.getRange(r.getRow(), PAIN_COL.CHECK, 1, 2).getValues()[0], e.value);
  if (!acao) return;
  var fn = acao.tipo === 'entregue'
    ? (typeof marcarEntregue === 'function' ? marcarEntregue : null)
    : (typeof marcarPago === 'function' ? marcarPago : null);
  if (!fn) return;
  try {
    fn(acao.id, acao.valor); // fora da nossa trava (Pedidos.gs usa a trava do script)
  } catch (err) {
    console.error('aoEditar: ' + err);
    try { planilha_().toast('Não deu para gravar agora. Toque de novo.', 'Revenda', 5); } catch (e2) { /* ok */ }
    return;
  }
  try {
    painComTrava_(menuAtualizarInterno_);
  } catch (err) {
    // o pedido ja foi gravado; so a tela nao foi refeita agora
    console.error('aoEditar/telas: ' + err);
    try { planilha_().toast('Anotado. A tela atualiza daqui a pouco.', 'Revenda', 5); } catch (e3) { /* ok */ }
  }
}

/** Puro: decide a acao. linhaDE = [valor da coluna D, ID da coluna E]. -> {tipo, id, valor} | null */
function menuAcaoCaixinha_(nomeAba, linhaDE, eValor) {
  var atual = linhaDE[0], id = String(linhaDE[1] || '').trim();
  if (!id || typeof atual !== 'boolean') return null;
  if (eValor !== undefined && eValor !== null && String(eValor).toUpperCase() !== String(atual).toUpperCase()) return null;
  if (nomeAba === ABA.PAINEL) return { tipo: 'entregue', id: id, valor: atual };
  if (nomeAba === ABA.FIADO) return { tipo: 'pago', id: id, valor: atual };
  return null;
}

/**
 * Edicao na aba Clientes: agenda UMA atualizacao ~1 min depois (debounce),
 * para nao reconstruir a cada celula digitada.
 */
function menuAgendarClientes_() {
  var cache = CacheService.getScriptCache();
  if (cache.get(MENU_CACHE_CLIENTES)) return;
  cache.put(MENU_CACHE_CLIENTES, '1', 300);
  ScriptApp.newTrigger('menuAplicarClientes').timeBased().after(MENU_ATRASO_CLIENTES_MS).create();
}

function menuGarantirAba_(nome) {
  var ss = planilha_();
  return ss.getSheetByName(nome) || ss.insertSheet(nome);
}

function menuUrlFormulario_() {
  var id = PropertiesService.getScriptProperties().getProperty(PROP.FORM_ID);
  if (!id) return '';
  try { return FormApp.openById(id).getPublishedUrl(); } catch (err) { return ''; }
}

/** Protecao em modo aviso na aba toda, menos a coluna D (caixinhas). */
function menuProtegerTelas_() {
  [ABA.PAINEL, ABA.FIADO].forEach(function (nome) {
    var sh = aba_(nome);
    if (!sh) return;
    sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) {
      if (p.canEdit()) p.remove();
    });
    var prot = sh.protect().setDescription('Tela montada pelo script - não edite (só as caixinhas)');
    prot.setWarningOnly(true);
    prot.setUnprotectedRanges([sh.getRange('D:D')]);
  });
}

/** Painel, Fiado, Clientes, Comece aqui, Listas; Pedidos oculta no fim. */
function menuOrdenarAbas_(ss) {
  var ordem = [ABA.PAINEL, ABA.FIADO, ABA.CLIENTES, ABA.COMECE, ABA.LISTAS];
  var pos = 1;
  ordem.forEach(function (nome) {
    var sh = ss.getSheetByName(nome);
    if (!sh) return;
    ss.setActiveSheet(sh);
    ss.moveActiveSheet(pos++);
  });
  var ped = ss.getSheetByName(ABA.PEDIDOS);
  if (ped) {
    if (ped.isSheetHidden()) ped.showSheet();
    ss.setActiveSheet(ped);
    ss.moveActiveSheet(ss.getSheets().length);
    var painel = ss.getSheetByName(ABA.PAINEL);
    if (painel) ss.setActiveSheet(painel);
    ped.hideSheet();
  }
  var p = ss.getSheetByName(ABA.PAINEL);
  if (p) ss.setActiveSheet(p);
}

function menuAvisar_(msg) {
  try { SpreadsheetApp.getUi().alert(msg); } catch (err) { console.log(msg); }
}
