/**
 * Revenda VAMAT - Lateral.gs
 * Painel lateral (sidebar) do assistente de pedidos. A tela fica em AssistenteTela.html.
 * O "cerebro" fica em Assistente.gs / Gemini.gs; aqui so ligamos a tela a ele.
 *
 * Funcoes publicas:
 *   abrirAssistente()      item do menu Revenda > Abrir assistente
 * Chamadas pela tela (google.script.run) - sempre devolvem objeto, nunca excecao crua:
 *   latEnviar(texto)       -> {ok, respostas} | {ok:false, erro}
 *   latBotao(id)           -> {ok, respostas} | {ok:false, erro}
 *   latResumo()            -> {ok, respostas} | {ok:false, erro}
 *   latSalvarChave(chave)  -> {ok} | {ok:false, erro}   (a chave nunca volta para a tela)
 *   latStatus()            -> {ok, temChave, hojeTexto}
 * Respostas: Array<{texto, botoes: [{id, titulo}]}> (no maximo 3 botoes).
 */

var LAT_TITULO = 'Assistente VAMAT';
var LAT_PROP_CHAVE = 'GEMINI_API_KEY';
var LAT_MAX_TEXTO = 4000;
var LAT_MAX_BOTOES = 3;
var LAT_DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/* ============================ Publicas ============================ */

function abrirAssistente() {
  var html = HtmlService.createHtmlOutputFromFile('AssistenteTela').setTitle(LAT_TITULO);
  SpreadsheetApp.getUi().showSidebar(html);
}

function latEnviar(texto) {
  return latSeguro_(function () {
    var t = String(texto === undefined || texto === null ? '' : texto).trim();
    if (!t) return latErro_('Escreva ou cole a mensagem antes de enviar.');
    if (t.length > LAT_MAX_TEXTO) return latErro_('Mensagem muito longa. Cole só o pedido da cliente.');
    return latChamar_('assistenteResponder', [latRemetente_(), { tipo: 'texto', texto: t }]);
  });
}

function latBotao(id) {
  return latSeguro_(function () {
    var i = String(id === undefined || id === null ? '' : id).trim();
    if (!i || i.length > 200) return latErro_('Botão inválido. Escreva o que quer fazer.');
    return latChamar_('assistenteResponder', [latRemetente_(), { tipo: 'botao', id: i }]);
  });
}

function latResumo() {
  return latSeguro_(function () {
    return latChamar_('assistenteResumoDiario', [latRemetente_()]);
  });
}

function latSalvarChave(chave) {
  return latSeguro_(function () {
    var c = String(chave === undefined || chave === null ? '' : chave).replace(/\s+/g, '');
    if (!latChaveValida_(c)) {
      return latErro_('Essa chave não parece certa. Copie de novo a chave inteira no site do Google ' +
        '(começa com "AQ." ou "AIza") e cole aqui.');
    }
    PropertiesService.getScriptProperties().setProperty(LAT_PROP_CHAVE, c);
    return { ok: true };
  });
}

function latStatus() {
  return latSeguro_(function () {
    return { ok: true, temChave: latTemChave_(), hojeTexto: latHojeTexto_(new Date()) };
  });
}

/* ============================ Internas ============================ */

/** Roda fn e transforma qualquer excecao em {ok:false, erro}. */
function latSeguro_(fn) {
  try {
    var r = fn();
    return (r && typeof r === 'object') ? r : latErro_('Resposta vazia. Tente de novo.');
  } catch (err) {
    console.error('Lateral: ' + (err && err.stack || err));
    return latErro_('Deu um problema aqui: ' + latMsgErro_(err) + '. Tente de novo daqui a pouco.');
  }
}

function latErro_(msg) { return { ok: false, erro: String(msg) }; }

function latMsgErro_(err) {
  var m = String(err && err.message || err || 'erro desconhecido');
  m = m.replace(/(AIza|AQ\.)[\w.\-]{10,}/g, '***'); // nunca vaza a chave
  return m.length > 200 ? m.slice(0, 200) + '…' : m;
}

function latRemetente_() {
  var email = '';
  try { email = Session.getActiveUser().getEmail() || ''; } catch (err) { email = ''; }
  return 'planilha:' + email;
}

/** Chama uma funcao do cerebro (Assistente.gs) se existir; normaliza a resposta. */
function latChamar_(nome, args) {
  var fn = latFuncaoGlobal_(nome);
  if (!fn) {
    return latErro_('O assistente ainda não está instalado nesta planilha (falta o arquivo Assistente). ' +
      'Peça para quem instalou atualizar o código.');
  }
  if (!latTemChave_()) return { ok: false, erro: 'Falta configurar a chave do Gemini.', semChave: true };
  return { ok: true, respostas: latNormalizar_(fn.apply(null, args)) };
}

function latFuncaoGlobal_(nome) {
  if (nome === 'assistenteResponder') return typeof assistenteResponder === 'function' ? assistenteResponder : null;
  if (nome === 'assistenteResumoDiario') return typeof assistenteResumoDiario === 'function' ? assistenteResumoDiario : null;
  return null;
}

function latTemChave_() {
  if (typeof assistenteTemChaveGemini === 'function') {
    try { return !!assistenteTemChaveGemini(); } catch (err) { /* cai no teste direto */ }
  }
  var c = PropertiesService.getScriptProperties().getProperty(LAT_PROP_CHAVE);
  return !!(c && String(c).trim());
}

/** Chave do Google AI Studio: formato novo "AQ.…" ou antigo "AIza…" (letras, numeros, _ - .). */
function latChaveValida_(c) {
  return typeof c === 'string' && /^[A-Za-z0-9_.\-]{20,300}$/.test(c);
}

/** Puro: aceita array, objeto unico ou texto; devolve Array<{texto, botoes}>. */
function latNormalizar_(r) {
  if (r === undefined || r === null) return [];
  var lista = Array.isArray(r) ? r : [r];
  var saida = [];
  lista.forEach(function (m) {
    if (m === undefined || m === null) return;
    if (typeof m !== 'object') m = { texto: m };
    var texto = String(m.texto === undefined || m.texto === null ? '' : m.texto);
    var botoes = [];
    (Array.isArray(m.botoes) ? m.botoes : []).forEach(function (b) {
      if (!b || botoes.length >= LAT_MAX_BOTOES) return;
      var id = String(b.id === undefined || b.id === null ? '' : b.id);
      var titulo = String(b.titulo === undefined || b.titulo === null ? '' : b.titulo);
      if (id && titulo) botoes.push({ id: id, titulo: titulo });
    });
    if (texto || botoes.length) saida.push({ texto: texto, botoes: botoes });
  });
  return saida;
}

/** Ex.: "sábado, 19/12" no fuso do negocio. */
function latHojeTexto_(agora) {
  try {
    var s = Utilities.formatDate(agora, NEGOCIO.FUSO, 'yyyy-MM-dd').split('-');
    var d = new Date(Number(s[0]), Number(s[1]) - 1, Number(s[2]));
    return LAT_DIAS[d.getDay()] + ', ' + s[2] + '/' + s[1];
  } catch (err) {
    return '';
  }
}
