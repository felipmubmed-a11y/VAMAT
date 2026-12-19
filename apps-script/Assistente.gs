/**
 * Revenda VAMAT - Assistente.gs
 * "Cerebro" do assistente de conversa, independente do canal (o canal WhatsApp chama estas funcoes).
 *
 * Interface publica para o canal:
 *   assistenteResponder(remetente, entrada) -> Array<Resposta>
 *     remetente: telefone E.164 so digitos (ex. '5524999991234'), ou 'planilha:<email>' (painel lateral
 *                da planilha: autorizado sem consultar ASSISTENTE_NUMEROS, pois so editor abre o painel)
 *     entrada:   {tipo:'texto', texto} | {tipo:'botao', id} | {tipo:'audio', mimeType, base64}
 *                + opcional idMensagem (id da mensagem no canal): repetida = ignorada (devolve []).
 *     Resposta:  {texto, botoes?: [{id, titulo (<= 20 caracteres)}] (max. 3)}
 *   assistenteResumoDiario(remetente) -> Array<Resposta>   (resumo das 7h)
 *   assistenteNumerosAutorizados()    -> Array<String>     (para o canal mandar o resumo)
 *   assistenteTemChaveGemini()        -> Boolean           (GEMINI_API_KEY gravada nas propriedades de script)
 *
 * Propriedades de script:
 *   ASSISTENTE_NUMEROS     CSV de telefones autorizados (ex. '5524999991234,5524988887777').
 *                          Outros numeros recebem [] e ficam no log. Vazio = ninguem.
 *   ASSISTENTE_REESCREVER  'sim' para o Gemini reescrever as consultas (opcional; padrao nao).
 *   GEMINI_API_KEY / GEMINI_MODELO -> ver Gemini.gs
 *
 * Regras: a IA so extrai texto; o CODIGO casa cliente/produto com as listas da planilha,
 * resolve datas (ter/qui/sex), aplica padroes (1 unidade, proxima entrega, fiado so se
 * "Pode comprar fiado? = Sim") e grava com registrarPedido_ (origem WhatsApp; 'Assistente' no painel lateral).
 * Fluxo rapido: cliente e produto claros -> grava direto e responde com [Desfazer] [Corrigir].
 * So pergunta (botoes) em ambiguidade, fiado para cliente "Nao" ou dia passando de 30 galoes.
 * Estado da conversa: CacheService por remetente (30 min). Botao velho -> "expirou", nunca grava.
 */

var ASST_PROP = { NUMEROS: 'ASSISTENTE_NUMEROS', REESCREVER: 'ASSISTENTE_REESCREVER' };
var ASST_TTL_ESTADO_S = 1800;
var ASST_TTL_USADO_S = 21600; // maximo do CacheService (6 h)
var ASST_MAX_TITULO = 20;
var ASST_MAX_CORPO_BOTOES = 1000; // corpo de mensagem com botoes (WhatsApp: 1024)
var ASST_MAX_LISTA = 10;
var ASST_ALERTA_FIADO_NAO = 'FIADO para cliente marcado "Pode comprar fiado? = Nao"'; // mesmo texto do Formulario.gs
var ASST_IGNORAR = ['dona', 'dna', 'd', 'seu', 'sr', 'sra', 'senhor', 'senhora', 'tia', 'tio', 'o', 'a', 'os', 'as',
  'da', 'do', 'de', 'dos', 'das', 'pra', 'pro', 'para', 'e', 'vo', 'vovo', 'na', 'no', 'em'];
var ASST_DIAS_SEMANA = [['domingo', 'dom'], ['segunda', 'seg'], ['terca', 'ter'], ['quarta', 'qua'],
  ['quinta', 'qui'], ['sexta', 'sex'], ['sabado', 'sab']];
var ASST_RE_SIM = /^(sim|s|ok|okay|pode|confirma|confirmo|isso|beleza|blz|certo|lanca|lancar|pode lancar|manda)\b/;
var ASST_RE_CANCELA = /^(cancela|cancelar|cancele|deixa|esquece|nao|n)\b/;

var ASST_MSG = {
  FALHA_IA: 'Não consegui entender agora 😕 Tente de novo daqui a pouco ou use o formulário de pedido.',
  ERRO: 'Ops, deu um erro aqui 😕 Tente de novo ou use o formulário de pedido.',
  EXPIROU: 'Esse pedido expirou ⏱️ Mande de novo, por favor.',
  JA_FEITO: 'Isso já foi feito ✅',
  OCUPADA: 'A planilha está ocupada agora 😕 Mande de novo daqui a pouco.'
};

/* ============================ Publicas ============================ */

function assistenteResponder(remetente, entrada) {
  var rem = asstRemetente_(remetente);
  asstOrigem_ = rem.indexOf(ASST_PREFIXO_PLANILHA) === 0 ? ORIGEM.ASSISTENTE : ORIGEM.WHATSAPP;
  if (!asstAutorizado_(rem)) {
    console.warn('Assistente: mensagem de numero NAO autorizado ...' + rem.slice(-4) + ' ignorada.');
    return [];
  }
  entrada = entrada || {};
  try {
    if (entrada.idMensagem && !asstConsumir_('asstMsg_' + entrada.idMensagem)) {
      console.log('Assistente: mensagem repetida ' + entrada.idMensagem + ' ignorada.');
      return [];
    }
    garantirPlanilha_();
    return asstNormalizarRespostas_(asstProcessar_(rem, entrada));
  } catch (err) {
    console.error('Assistente: ' + (err && err.stack || err));
    return [asstResp_(ASST_MSG.ERRO)];
  }
}

function assistenteResumoDiario(remetente) {
  var rem = asstRemetente_(remetente);
  if (!asstAutorizado_(rem)) {
    console.warn('Assistente: resumo pedido para numero NAO autorizado ...' + rem.slice(-4) + '.');
    return [];
  }
  try {
    garantirPlanilha_();
    return asstNormalizarRespostas_([asstResumo_(asstContexto_())]);
  } catch (err) {
    console.error('Assistente/resumo: ' + (err && err.stack || err));
    return [asstResp_(ASST_MSG.ERRO)];
  }
}

function assistenteTemChaveGemini() {
  return !!String(PropertiesService.getScriptProperties().getProperty(GEM_PROP.CHAVE) || '').trim();
}

function assistenteNumerosAutorizados() {
  return asstListaNumeros_(PropertiesService.getScriptProperties().getProperty(ASST_PROP.NUMEROS));
}

/* ============================ Autorizacao ============================ */

function asstDigitos_(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }

var ASST_PREFIXO_PLANILHA = 'planilha:';
/** Origem gravada nos pedidos desta execucao (cada chamada do painel/canal e uma execucao propria). */
var asstOrigem_ = 'WhatsApp';

/** 'planilha:<email>' fica como esta (email em minusculas); telefone vira so digitos. */
function asstRemetente_(r) {
  var s = String(r == null ? '' : r).trim();
  if (s.toLowerCase().indexOf(ASST_PREFIXO_PLANILHA) === 0) return ASST_PREFIXO_PLANILHA + s.slice(ASST_PREFIXO_PLANILHA.length).trim().toLowerCase();
  return asstDigitos_(s);
}

function asstListaNumeros_(csv) {
  return String(csv || '').split(/[,;\s]+/).map(asstDigitos_).filter(function (n) { return n.length >= 10; });
}

/** Celular BR com e sem o 9 extra (o WhatsApp as vezes manda 55 + DDD + 8 digitos). */
function asstVariantesNumero_(d) {
  var v = [d];
  if (/^55\d{2}9\d{8}$/.test(d)) v.push(d.slice(0, 4) + d.slice(5));
  else if (/^55\d{2}\d{8}$/.test(d)) v.push(d.slice(0, 4) + '9' + d.slice(4));
  return v;
}

function asstAutorizado_(rem) {
  if (!rem) return false;
  if (rem.indexOf(ASST_PREFIXO_PLANILHA) === 0) return true; // painel lateral: quem abre ja e editor
  if (!/^\d+$/.test(rem)) return false;
  var lista = assistenteNumerosAutorizados();
  var vs = asstVariantesNumero_(rem);
  return lista.some(function (n) { return vs.indexOf(n) >= 0; });
}

/* ============================ Respostas ============================ */

function asstCortar_(s, max) {
  var a = Array.from(String(s == null ? '' : s));
  return a.length <= max ? a.join('') : a.slice(0, max - 1).join('') + '…';
}

function asstResp_(texto, botoes) {
  var r = { texto: String(texto == null ? '' : texto) };
  if (botoes && botoes.length) {
    r.botoes = botoes.slice(0, 3).map(function (b) { return { id: String(b.id), titulo: asstCortar_(b.titulo, ASST_MAX_TITULO) }; });
  }
  return r;
}

/** Tira vazias; corpo grande com botoes vira 2 mensagens (texto + botoes). */
function asstNormalizarRespostas_(lista) {
  var out = [];
  (lista || []).forEach(function (r) {
    if (!r || (!r.texto && !(r.botoes && r.botoes.length))) return;
    if (r.botoes && r.botoes.length && r.texto.length > ASST_MAX_CORPO_BOTOES) {
      out.push({ texto: r.texto });
      out.push({ texto: 'Escolha:', botoes: r.botoes });
    } else out.push(r);
  });
  return out;
}

function asstComPrefixo_(lista, prefixo) {
  if (!prefixo || !lista.length) return lista;
  lista[0].texto = prefixo + '\n\n' + lista[0].texto;
  return lista;
}

function asstAjuda_(primeira) {
  return asstResp_((primeira ? primeira + '\n\n' : 'Oi! 👋 ') +
    'Me mande o pedido do jeito que vier, que eu lanço:\n' +
    '• "maria água sanitária"\n• "joana 2 detergente pago quinta"\n' +
    '• ou encaminhe a mensagem da cliente\n\n' +
    'Também entendo:\n• "maria entregue" / "joana pagou"\n• "o que entrego amanhã?"\n' +
    '• "quem tá me devendo?" / "quanto a Maria deve?"\n• "quantos galões essa semana?"\n\nPode mandar áudio 🎤',
    [{ id: 'menu:novo', titulo: '📝 Novo pedido' }, { id: 'menu:entregas', titulo: '🚚 Entregas' }, { id: 'menu:deve', titulo: '💰 Quem deve' }]);
}

/* ============================ Estado (CacheService) ============================ */

function asstCache_() { return CacheService.getScriptCache(); }
function asstChaveEstado_(rem) { return 'asstEstado_' + rem; }

function asstLerEstado_(rem) {
  var s = asstCache_().get(asstChaveEstado_(rem));
  if (!s) return null;
  try { return JSON.parse(s); } catch (err) { return null; }
}

function asstSalvarEstado_(rem, e) { asstCache_().put(asstChaveEstado_(rem), JSON.stringify(e), ASST_TTL_ESTADO_S); }
function asstLimparEstado_(rem) { asstCache_().remove(asstChaveEstado_(rem)); }
function asstNovoToken_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }

/** Marca a chave como usada (atomico, com a trava do script). false se ja estava usada. */
function asstConsumir_(chave) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Trava ocupada ao consumir ' + chave);
  try {
    var c = asstCache_();
    if (c.get(chave)) return false;
    c.put(chave, '1', ASST_TTL_USADO_S);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function asstTokenUsado_(tok) { return !!asstCache_().get('asstTok_' + tok); }
function asstConsumirToken_(tok) { return asstConsumir_('asstTok_' + tok); }

/* ============================ Dados ============================ */

/** Le pedidos, clientes e produtos uma vez por mensagem. */
function asstContexto_() {
  var d = menuCarregarDados_();
  var clientes = [];
  Object.keys(d.clientes || {}).forEach(function (k) {
    var c = d.clientes[k];
    var pf = formNormalizarNome_(c.podeFiado);
    clientes.push({ nome: c.nome, chave: k, bairro: c.bairro, bloqueado: pf === 'nao', padraoFiado: pf === 'sim' });
  });
  var produtos = [];
  try { produtos = pedLerProdutos_(); } catch (err) { console.warn('Assistente: produtos: ' + err); }
  return { erro: d.erro, pedidos: d.pedidos || [], mapa: d.clientes || {}, clientes: clientes, produtos: produtos,
    hoje: hoje_(), hojeN: d.hojeN, lancados: {} };
}

function asstCliente_(ctx, nome) {
  var k = formNormalizarNome_(nome);
  for (var i = 0; i < ctx.clientes.length; i++) if (formNormalizarNome_(ctx.clientes[i].nome) === k) return ctx.clientes[i];
  return null;
}

function asstNomeDe_(ctx, chave, padrao) { return (ctx.mapa[chave] && ctx.mapa[chave].nome) || padrao; }

/* ============================ Logica pura: nomes ============================ */

function asstPalavras_(s) {
  return formNormalizarNome_(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
    .filter(function (w) { return w && ASST_IGNORAR.indexOf(w) < 0; });
}

function asstLev_(a, b) {
  if (a === b) return 0;
  var m = a.length, n = b.length, ant = [], cur, i, j;
  for (j = 0; j <= n; j++) ant[j] = j;
  for (i = 1; i <= m; i++) {
    cur = [i];
    for (j = 1; j <= n; j++) cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = cur;
  }
  return ant[n];
}

function asstSimilar_(a, b) {
  var max = Math.max(a.length, b.length);
  return max ? 1 - asstLev_(a, b) / max : 0;
}

/** 2 = palavra igual; 1 = comeco da palavra (>= 3 letras); 0 = nao (erro de digitacao cai em "parecido" e pergunta). */
function asstPalavraCasa_(w, x) {
  if (w === x) return 2;
  if (w.length >= 3 && x.indexOf(w) === 0) return 1;
  return 0;
}

/**
 * Casa o termo dito com a lista de nomes (sem acento/maiusculas; ignora "Dona", "Seu"...).
 * "Dona Maria" casa "Maria (Centro)". -> {tipo:'unico'|'ambiguo'|'nenhum', nome?, opcoes (ate 3), total}
 */
function asstCasar_(termo, nomes) {
  var vazio = { tipo: 'nenhum', opcoes: [], total: 0 };
  var q = formNormalizarNome_(termo);
  if (!q) return vazio;
  var exatos = nomes.filter(function (n) { return formNormalizarNome_(n) === q; });
  if (exatos.length) return { tipo: 'unico', nome: exatos[0], opcoes: [exatos[0]], total: 1 };
  var qt = asstPalavras_(termo);
  if (!qt.length) return vazio;
  var qj = qt.join(' ');
  var iguais = [], comeco = [], parecidos = [];
  nomes.forEach(function (n) {
    var nt = asstPalavras_(n);
    if (!nt.length) return;
    var notas = qt.map(function (w) { return Math.max.apply(null, nt.map(function (x) { return asstPalavraCasa_(w, x); })); });
    var base = asstPalavras_(String(n).replace(/\([^)]*\)/g, ' ')).join(' ');
    var info = { nome: n, base: base === qj, extra: nt.length - qt.length, s: 0 };
    if (notas.every(function (v) { return v === 2; })) iguais.push(info);
    else if (notas.every(function (v) { return v >= 1; })) comeco.push(info);
    else {
      info.s = Math.max(asstSimilar_(qj, base || nt.join(' ')), asstSimilar_(qj, nt.join(' ')));
      if (info.s >= 0.75) parecidos.push(info);
    }
  });
  var grupo = iguais.length ? iguais : comeco;
  var ordenar = function (a, b) {
    return (b.s - a.s) || ((b.base ? 1 : 0) - (a.base ? 1 : 0)) || (a.extra - b.extra) || a.nome.localeCompare(b.nome, 'pt');
  };
  if (grupo.length === 1) return { tipo: 'unico', nome: grupo[0].nome, opcoes: [grupo[0].nome], total: 1 };
  if (!grupo.length) grupo = parecidos; // parecido nunca e aceito sozinho: sempre pergunta
  if (!grupo.length) return vazio;
  grupo.sort(ordenar);
  return { tipo: 'ambiguo', opcoes: grupo.slice(0, 3).map(function (x) { return x.nome; }), total: grupo.length };
}

/* ============================ Logica pura: datas ============================ */

function asstYmd_(d) {
  return d.getFullYear() + '-' + painPad2_(d.getMonth() + 1) + '-' + painPad2_(d.getDate());
}

function asstData_(ymd) {
  var m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function asstDiaSemanaDoTexto_(t) {
  for (var i = 0; i < ASST_DIAS_SEMANA.length; i++) {
    var re = new RegExp('(^|[^a-z])(' + ASST_DIAS_SEMANA[i][0] + '|' + ASST_DIAS_SEMANA[i][1] + ')([^a-z]|$)');
    if (re.test(t)) return i;
  }
  return null;
}

/** Pedaco do texto que fala de dia ('' se nao tem). t ja normalizado. */
function asstExtrairDiaTexto_(t) {
  var m = String(t || '').match(/(depois de amanha|amanha|hoje|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|domingo|segunda|terca|quarta|quinta|sexta|sabado)(-feira)?( que vem)?/);
  return m ? m[0] : '';
}

/**
 * "quinta" | "amanhã" | "hoje" | "24/12" | '' -> proxima data valida de entrega (ter/qui/sex).
 * -> {data: Date|null, nota: '' | 'Segunda não tem entrega; ficou para Ter 22/12.', erro: ''}
 */
function asstResolverDia_(texto, hoje) {
  var t = formNormalizarNome_(texto).replace(/-feira/g, '');
  var base = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  var mais = function (n) { return new Date(base.getFullYear(), base.getMonth(), base.getDate() + n); };
  var alvo = null, padrao = false;
  if (!t) { alvo = base; padrao = true; }
  else if (/\d{1,2}\/\d{1,2}/.test(t)) {
    alvo = formParseRotuloData_(t, base);
    if (!alvo) return { data: null, nota: '', erro: 'Não entendi a data "' + texto + '".' };
    if (alvo < base) return { data: null, nota: '', erro: 'A data ' + formRotuloData_(alvo) + ' já passou.' };
    if (alvo - base > 90 * PAIN_MS_DIA) return { data: null, nota: '', erro: 'A data ' + formRotuloData_(alvo) + ' está longe demais.' };
  } else if (/depois de amanha/.test(t)) alvo = mais(2);
  else if (/amanha/.test(t)) alvo = mais(1);
  else if (/(^|[^a-z])hoje([^a-z]|$)/.test(t)) alvo = base;
  else {
    var dow = asstDiaSemanaDoTexto_(t);
    if (dow === null) return { data: null, nota: '', erro: 'Não entendi o dia "' + texto + '".' };
    var dif = (dow - base.getDay() + 7) % 7;
    if (dif === 0 && /que vem|proxim/.test(t)) dif = 7;
    alvo = mais(dif);
  }
  var entrega = formProximasDatasEntrega_(alvo, 7)[0];
  var nota = '';
  if (!padrao && asstYmd_(entrega) !== asstYmd_(alvo)) {
    var nome = PAIN_SEMANA[alvo.getDay()];
    nota = nome.charAt(0).toUpperCase() + nome.slice(1) + ' não tem entrega; ficou para ' + formRotuloData_(entrega) + '.';
  }
  return { data: entrega, nota: nota, erro: '' };
}

/** 'Qui 24/12' a partir do numero do dia (painDiaNum_). */
function asstRotuloN_(n) { return n === null || n === undefined ? 'sem dia' : FORM_SEMANA_[painDiaSemana_(n)] + ' ' + painDdMm_(n); }

/* ============================ Logica pura: textos ============================ */

function asstQtdProduto_(q, produto) { return produto ? q + ' ' + produto : painGaloes_(q); }

/** "Maria (Centro) · 1 água sanitária · Fiado · Qui 24/12" */
function asstLinhaPedido_(cliente, q, produto, pagamento, data) {
  return cliente + ' · ' + asstQtdProduto_(q, produto) + ' · ' + pagamento + ' · ' + formRotuloData_(data);
}

/** Pedido normalizado (painNormalizarPedidos_) -> "Qui 24/12 · 2 água sanitária" */
function asstRotuloPedido_(p) {
  return asstRotuloN_(p.dia).replace(/^sem dia$/, 'Sem dia') + ' · ' + (p.produto ? (p.galoes || '?') + ' ' + p.produto : painGaloes_(p.galoes || 0));
}

function asstPrimeiroNome_(nome) { return String(nome || '').split(/[\s(]/)[0]; }

/* ============================ Processamento ============================ */

function asstProcessar_(rem, entrada) {
  var estado = asstLerEstado_(rem);
  if (entrada.tipo === 'botao') return asstTratarBotao_(rem, String(entrada.id || ''), estado);
  if (entrada.tipo === 'audio') return asstTratarAudio_(rem, entrada, estado);
  if (entrada.tipo === 'texto') return asstTratarTexto_(rem, String(entrada.texto || ''), estado);
  return [asstAjuda_()];
}

function asstTratarTexto_(rem, texto, estado) {
  var t = formNormalizarNome_(texto).replace(/[!?.,;]+$/, '').trim();
  if (!t) return [asstAjuda_()];
  var ctx = null;
  var pegaCtx = function () { return ctx || (ctx = asstContexto_()); };
  if (estado) {
    var curta = asstRespostaCurta_(rem, t, texto, estado, pegaCtx);
    if (curta) return curta;
  }
  var local = asstIntencaoLocal_(t);
  if (local) return asstExecutar_(rem, local, estado, pegaCtx());
  var c = pegaCtx();
  if (c.erro) return [asstResp_('⚠ ' + c.erro)];
  var ext = gemExtrair_({ tipo: 'texto', texto: texto }, asstNomes_(c.clientes), asstNomes_(c.produtos), c.hoje, asstContextoIA_(estado));
  if (!ext.ok) return [asstResp_(asstMsgFalhaIA_(ext))];
  return asstExecutar_(rem, ext.dados, estado, c);
}

function asstTratarAudio_(rem, entrada, estado) {
  if (!entrada.base64) return [asstResp_('Não recebi o áudio direito 😕 Mande de novo.')];
  var c = asstContexto_();
  if (c.erro) return [asstResp_('⚠ ' + c.erro)];
  var ext = gemExtrair_({ tipo: 'audio', mimeType: entrada.mimeType, base64: entrada.base64 },
    asstNomes_(c.clientes), asstNomes_(c.produtos), c.hoje, asstContextoIA_(estado));
  if (!ext.ok) {
    if (ext.erro === 'audio_grande') return [asstResp_('Esse áudio é muito grande 😕 Mande um mais curto ou escreva.')];
    return [asstResp_(asstMsgFalhaIA_(ext))];
  }
  var tr = ext.dados.transcricao;
  return asstComPrefixo_(asstExecutar_(rem, ext.dados, estado, c), '🎤 Entendi: "' + (tr || '(áudio)') + '"');
}

/** Mensagem para falha do Gemini: cota, chave e modelo tem conserto diferente. */
function asstMsgFalhaIA_(ext) {
  var e = ext || {};
  if (e.erro === 'cota') return 'O limite grátis do Gemini acabou por agora ⏳ Tente daqui a alguns minutos (ou amanhã) ou use o formulário de pedido.';
  if (e.erro === 'chave' || e.erro === 'sem_chave') return 'A chave do Gemini foi recusada 🔑 Use "trocar chave" embaixo do painel e cole uma chave nova.';
  if (e.erro === 'http' && e.codigo === 404) return 'O modelo do Gemini não foi encontrado. Quem instalou precisa ajustar a propriedade GEMINI_MODELO.';
  return ASST_MSG.FALHA_IA;
}

function asstNomes_(lista) { return (lista || []).map(function (x) { return x.nome; }); }

function asstContextoIA_(estado) {
  if (estado && (estado.etapa === 'corrigindo' || estado.etapa === 'lancado') && estado.linha) {
    return 'ela acabou de lancar este pedido e pode estar corrigindo: ' + estado.linha;
  }
  return '';
}

/** Intencoes obvias sem gastar IA. t normalizado. -> extracao | null */
function asstIntencaoLocal_(t) {
  var x = function (intencao, cliente, dia) {
    return { intencao: intencao, itens: (cliente || dia) ? [{ cliente: cliente || '', produto: '', quantidade: null, pagamento: '', diaEntrega: dia || '' }] : [], transcricao: '' };
  };
  var m;
  if (/^(oi+|ola|ajuda|menu|help|opa|e ai|bom dia|boa tarde|boa noite)$/.test(t)) return x('ajuda');
  if (/quem (que )?(ta|esta|tá)? ?(me )?devendo|quem (me )?deve/.test(t)) return x('quem_deve');
  if ((m = t.match(/^quanto (a |o )?(.+?) (me )?(deve|ta devendo|esta devendo)$/))) return x('quanto_deve', m[2]);
  if (/galoes? .*semana|semana .*galoes?/.test(t)) return x('galoes_semana');
  if (/^(o que|oque|que|quais|qual|quem) .*entreg(o|ar|as)\b/.test(t) && !/entreguei/.test(t)) return x('entregas_do_dia', '', asstExtrairDiaTexto_(t));
  if (/^entregas?( de| pra)? ?(hoje|amanha)?$/.test(t)) return x('entregas_do_dia', '', asstExtrairDiaTexto_(t));
  if ((m = t.match(/^entreguei (a |o |pra |pro |na |no )?(.+)$/))) return x('marcar_entregue', m[2]);
  if ((m = t.match(/^(.+?) (ta |esta |foi )?entregue$/))) return x('marcar_entregue', m[1]);
  if ((m = t.match(/^recebi (da |do |de )(.+)$/))) return x('marcar_pago', m[2]);
  if ((m = t.match(/^(a |o )?(.+?) (ja )?(pagou|acertou)$/))) return x('marcar_pago', m[2]);
  return null;
}

/** Respostas curtas ligadas a pergunta pendente. null = nao era resposta curta. */
function asstRespostaCurta_(rem, t, texto, estado, pegaCtx) {
  var e = estado.etapa;
  var curto = t.split(' ').length <= 5;
  if (ASST_RE_CANCELA.test(t) && curto && e !== 'lancado') {
    asstLimparEstado_(rem);
    return [asstResp_('Ok, cancelei. 👍')];
  }
  var n = /^[1-3]$/.test(t) ? Number(t) - 1 : -1;
  var it = estado.item;
  var seguir = function () { asstLimparEstado_(rem); return asstProcessarItens_(rem, [it].concat(estado.fila || []), pegaCtx()); };
  switch (e) {
    case 'cliente':
      if (!curto || /\d/.test(t)) return null;
      it.termoCliente = texto.trim(); it.cliente = null;
      return seguir();
    case 'escolherCliente':
      if (n >= 0 && n < estado.opcoes.length) { it.cliente = estado.opcoes[n]; return seguir(); }
      if (!curto || /\d/.test(t)) return null;
      it.termoCliente = texto.trim(); it.cliente = null;
      return seguir();
    case 'escolherProduto':
      if (n >= 0 && n < estado.opcoes.length) { it.produto = estado.opcoes[n]; it.produtoOk = true; return seguir(); }
      if (!curto || /\d/.test(t)) return null;
      it.termoProduto = texto.trim(); it.produtoOk = false;
      return seguir();
    case 'dia':
      var dt = asstExtrairDiaTexto_(t);
      if (!dt || !curto) return null;
      it.diaTexto = dt; it.dia = null;
      return seguir();
    case 'fiadoNao':
      if (ASST_RE_SIM.test(t) || /^fiado/.test(t)) { it.fiadoOk = true; return seguir(); }
      if (/na hora|pago|pix|dinheiro/.test(t)) { it.pagamento = PAGAMENTO.NA_HORA; return seguir(); }
      return null;
    case 'capacidade':
      if (ASST_RE_SIM.test(t)) { it.capOk = true; return seguir(); }
      return null;
    case 'marcaConfirmar':
      if (ASST_RE_SIM.test(t)) return asstExecutarMarca_(rem, estado, [0]);
      return null;
    case 'marcaEscolher':
      if (/^tod(o|a)s?$/.test(t)) return asstExecutarMarca_(rem, estado, estado.ids.map(function (x, i) { return i; }));
      if (n >= 0 && n < estado.ids.length) return asstExecutarMarca_(rem, estado, [n]);
      return null;
    case 'marcaCliente':
      if (!curto || /\d/.test(t)) return null;
      asstLimparEstado_(rem);
      return asstIniciarMarca_(rem, estado.tipoMarca, texto.trim(), pegaCtx());
    default:
      return null;
  }
}

function asstExecutar_(rem, d, estado, ctx) {
  if (ctx.erro) return [asstResp_('⚠ ' + ctx.erro)];
  var itens = d.itens || [];
  var it0 = itens[0] || {};
  var corrigivel = estado && estado.base && (estado.etapa === 'corrigindo' || estado.etapa === 'lancado');
  if (corrigivel && itens.length && (d.intencao === 'corrigir' ||
      (estado.etapa === 'corrigindo' && (d.intencao === 'novo_pedido' || d.intencao === 'outro')))) {
    return asstAplicarCorrecao_(rem, estado, itens, ctx);
  }
  switch (d.intencao) {
    case 'novo_pedido':
      if (!itens.length) return [asstResp_('Não entendi o pedido 🤔 Ex.: "maria 2 água sanitária quinta"')];
      return asstProcessarItens_(rem, itens.map(asstItemDeExtracao_), ctx);
    case 'corrigir':
      return [asstResp_('Pra corrigir, toque em ✏️ Corrigir na mensagem do pedido (ou em ↩️ Desfazer e mande de novo).')];
    case 'marcar_entregue':
      return asstIniciarMarca_(rem, 'entregue', it0.cliente, ctx);
    case 'marcar_pago':
      return asstIniciarMarca_(rem, 'pago', it0.cliente, ctx);
    case 'quem_deve':
      return [asstFinalConsulta_(asstConsultaQuemDeve_(ctx))];
    case 'quanto_deve':
      return asstConsultaQuantoDeve_(rem, it0.cliente, ctx);
    case 'entregas_do_dia':
      return [asstFinalConsulta_(asstConsultaEntregas_(it0.diaEntrega, ctx))];
    case 'galoes_semana':
      return [asstFinalConsulta_(asstConsultaSemana_(ctx))];
    case 'ajuda':
      return [asstAjuda_()];
    default:
      if (itens.length && itens.every(function (i) { return i.cliente; }) && itens.some(function (i) { return i.produto || i.quantidade; })) {
        return asstProcessarItens_(rem, itens.map(asstItemDeExtracao_), ctx);
      }
      return [asstAjuda_('Não entendi 🤔')];
  }
}

/* ============================ Pedidos ============================ */

function asstItemDeExtracao_(x) {
  return {
    termoCliente: x.cliente || '', cliente: null,
    termoProduto: x.produto || '', produto: '', produtoOk: false, foraLista: false,
    quantidade: x.quantidade || null, pagamento: x.pagamento || '',
    diaTexto: x.diaEntrega || '', dia: null, notaDia: '',
    fiadoOk: false, capOk: false, substitui: null
  };
}

function asstGaloesDoDia_(ctx, n) {
  var soma = ctx.pedidos.filter(function (p) { return !p.entregue && p.dia === n; })
    .reduce(function (s, p) { return s + (p.galoes || 0); }, 0);
  return soma + (ctx.lancados[n] || 0);
}

/**
 * Resolve um item (muda o objeto). -> {tipo:'pronto'} | {tipo:'erro', texto} |
 * {tipo:'pergunta', etapa, texto, opcoes?, botoes: [{acao, arg, titulo}]}
 */
function asstResolverItem_(it, ctx) {
  var desc = it.termoProduto ? ' (' + (it.quantidade ? it.quantidade + ' ' : '') + it.termoProduto + ')' : '';
  // 1. cliente
  if (!it.cliente) {
    if (!it.termoCliente) {
      return { tipo: 'pergunta', etapa: 'cliente', texto: '🙋 Pra qual cliente é esse pedido' + desc + '? Escreva o nome como está na planilha.',
        botoes: [{ acao: 'x', arg: '', titulo: '❌ Cancelar' }] };
    }
    var m = asstCasar_(it.termoCliente, asstNomes_(ctx.clientes));
    if (m.tipo === 'nenhum') {
      return { tipo: 'erro', texto: '❌ Não lancei' + desc + ': não achei "' + it.termoCliente + '" na aba Clientes. Confira o nome ou cadastre a cliente primeiro.' };
    }
    if (m.tipo === 'ambiguo') {
      return { tipo: 'pergunta', etapa: 'escolherCliente', opcoes: m.opcoes,
        texto: '🤔 Qual cliente é "' + it.termoCliente + '"' + desc + '?' + (m.total > 3 ? '\n(Tem mais nomes parecidos; se não for nenhum, escreva o nome completo.)' : ''),
        botoes: m.opcoes.map(function (o, i) { return { acao: 'cl', arg: String(i), titulo: o }; }) };
    }
    it.cliente = m.nome;
  }
  var cli = asstCliente_(ctx, it.cliente);
  if (!cli) return { tipo: 'erro', texto: '❌ Não lancei: "' + it.cliente + '" não está mais na aba Clientes.' };
  // 2. produto
  if (!it.produtoOk) {
    var nomesP = asstNomes_(ctx.produtos);
    if (it.termoProduto) {
      var mp = nomesP.length ? asstCasar_(it.termoProduto, nomesP) : { tipo: 'nenhum' };
      if (mp.tipo === 'ambiguo') {
        return { tipo: 'pergunta', etapa: 'escolherProduto', opcoes: mp.opcoes,
          texto: '🤔 Qual produto é "' + it.termoProduto + '" pra ' + cli.nome + '?',
          botoes: mp.opcoes.map(function (o, i) { return { acao: 'pr', arg: String(i), titulo: o }; }) };
      }
      if (mp.tipo === 'unico') it.produto = mp.nome;
      else { it.produto = it.termoProduto; it.foraLista = true; }
    } else if (nomesP.length === 1) {
      it.produto = nomesP[0];
    } else if (nomesP.length > 1) {
      var ops = nomesP.slice(0, 3);
      return { tipo: 'pergunta', etapa: 'escolherProduto', opcoes: ops,
        texto: '🧴 Qual produto pra ' + cli.nome + '?' + (nomesP.length > 3 ? ' (ou escreva o nome)' : ''),
        botoes: ops.map(function (o, i) { return { acao: 'pr', arg: String(i), titulo: o }; }) };
    } else {
      it.produto = ''; // sem tabela de produtos: "galao" generico, preco da C3
    }
    it.produtoOk = true;
  }
  // 3. quantidade
  if (!it.quantidade) it.quantidade = 1;
  // 4. dia
  if (!it.dia) {
    var r = asstResolverDia_(it.diaTexto, ctx.hoje);
    if (r.erro) {
      it.diaTexto = '';
      var datas = formProximasDatasEntrega_(ctx.hoje, 7).slice(0, 3);
      return { tipo: 'pergunta', etapa: 'dia', texto: '📅 ' + r.erro + ' Pra qual dia é o pedido de ' + cli.nome + '?',
        botoes: datas.map(function (d) { return { acao: 'dt', arg: asstYmd_(d), titulo: formRotuloData_(d) }; }) };
    }
    it.dia = asstYmd_(r.data);
    it.notaDia = r.nota;
  }
  // 5. pagamento (padrao: fiado so se "Pode comprar fiado? = Sim")
  if (!it.pagamento) it.pagamento = cli.padraoFiado ? PAGAMENTO.FIADO : PAGAMENTO.NA_HORA;
  var data = asstData_(it.dia);
  var linha = asstLinhaPedido_(cli.nome, it.quantidade, it.produto, it.pagamento, data);
  // 6. fiado para cliente "Nao"
  if (it.pagamento === PAGAMENTO.FIADO && cli.bloqueado && !it.fiadoOk) {
    return { tipo: 'pergunta', etapa: 'fiadoNao',
      texto: '⚠ ' + cli.nome + ' está marcada como "não pode comprar fiado".\n' + linha + '\nLanço fiado mesmo assim?',
      botoes: [{ acao: 'fn', arg: 's', titulo: '✅ Lançar fiado' }, { acao: 'fn', arg: 'h', titulo: '💵 Pago na hora' }, { acao: 'x', arg: '', titulo: '❌ Cancelar' }] };
  }
  // 7. carro (30 galoes)
  var n = painDiaNum_(data), cap = NEGOCIO.CAPACIDADE_CARRO;
  var total = asstGaloesDoDia_(ctx, n) + it.quantidade;
  if (total > cap && !it.capOk) {
    var prox = formProximasDatasEntrega_(new Date(data.getFullYear(), data.getMonth(), data.getDate() + 1), 7)[0];
    return { tipo: 'pergunta', etapa: 'capacidade',
      texto: '⚠ Com este pedido, ' + formRotuloData_(data) + ' fica com ' + total + ' galões (o carro leva ' + cap + ').\n' + linha + '\nLanço assim mesmo?',
      botoes: [{ acao: 'cp', arg: 's', titulo: '✅ Lançar assim' }, { acao: 'cp', arg: asstYmd_(prox), titulo: '📅 Para ' + formRotuloData_(prox) }, { acao: 'x', arg: '', titulo: '❌ Cancelar' }] };
  }
  return { tipo: 'pronto' };
}

/** Grava o item ja resolvido. Revalida tudo (nunca confia na IA). -> {id, s, linha, notas, cliente} | {erro} */
function asstGravarItem_(it, ctx) {
  var cli = asstCliente_(ctx, it.cliente);
  var data = asstData_(it.dia);
  var q = it.quantidade;
  if (!cli || typeof q !== 'number' || q < 1 || Math.floor(q) !== q ||
      [PAGAMENTO.NA_HORA, PAGAMENTO.FIADO].indexOf(it.pagamento) < 0 || !data ||
      NEGOCIO.DIAS_ENTREGA.indexOf(data.getDay()) < 0 || painDiaNum_(data) < ctx.hojeN) {
    console.error('Assistente: item invalido nao gravado: ' + JSON.stringify(it));
    return { erro: '❌ Não lancei o pedido de ' + (it.cliente || it.termoCliente || '?') + ': faltou informação. Mande de novo.' };
  }
  var alertas = [];
  if (it.fiadoOk && it.pagamento === PAGAMENTO.FIADO) alertas.push(ASST_ALERTA_FIADO_NAO);
  if (it.foraLista) alertas.push('produto fora da lista: "' + it.produto + '"');
  var res;
  try {
    res = registrarPedido_({ cliente: cli.nome, galoes: q, pagamento: it.pagamento, diaEntrega: data,
      origem: asstOrigem_, produto: it.produto, alertas: alertas });
  } catch (err) {
    console.error('Assistente: registrarPedido_ falhou: ' + err);
    return { erro: '❌ Não consegui lançar o pedido de ' + cli.nome + ' agora (planilha ocupada). Mande de novo.' };
  }
  var n = painDiaNum_(data);
  ctx.lancados[n] = (ctx.lancados[n] || 0) + q;
  var notas = [];
  if (it.notaDia) notas.push('📅 ' + it.notaDia);
  var venc = pedCalcularVencimento_(data, it.pagamento);
  if (venc) notas.push('💰 Fiado: vence ' + formatarData_(venc));
  if (it.foraLista) notas.push('⚠ "' + it.produto + '" não está na lista de produtos (aba Listas); lancei assim mesmo.');
  if (it.fiadoOk && it.pagamento === PAGAMENTO.FIADO) notas.push('⚠ Fiado liberado por você (cliente marcada "Não").');
  if (it.capOk) notas.push('⚠ Passa de ' + NEGOCIO.CAPACIDADE_CARRO + ' galões nesse dia.');
  if (it.substitui) {
    var a;
    try { a = pedAnularPedido_(it.substitui.id, { carimboSeg: parseInt(it.substitui.s, 36) }); } catch (err) { a = { ok: false, motivo: 'ocupada' }; }
    notas.push(a.ok ? '✏️ Troquei o pedido anterior.' : '⚠ O pedido anterior NÃO foi apagado (' + asstMotivoTexto_(a.motivo) + ').');
  }
  var s = Math.floor((res.criadoEm || new Date()).getTime() / 1000).toString(36);
  return { id: res.id, s: s, cliente: cli.nome, notas: notas,
    linha: asstLinhaPedido_(cli.nome, q, it.produto, it.pagamento, data),
    base: { cliente: cli.nome, produto: it.produto, quantidade: q, pagamento: it.pagamento, dia: it.dia } };
}

/**
 * Lanca os itens prontos, junta os erros e deixa o 1o item com duvida como pergunta pendente
 * (os outros com duvida ficam na fila). Responde numa mensagem so (+ a pergunta, se houver).
 */
function asstProcessarItens_(rem, itens, ctx) {
  var lancados = [], erros = [], pendentes = [], pergunta = null;
  itens.forEach(function (it) {
    var r = asstResolverItem_(it, ctx);
    if (r.tipo === 'erro') { erros.push(r.texto); return; }
    if (r.tipo === 'pergunta') { if (!pergunta) pergunta = r; pendentes.push(it); return; }
    var g = asstGravarItem_(it, ctx);
    if (g.erro) erros.push(g.erro); else lancados.push(g);
  });
  if (lancados.length) {
    try { atualizarTelas(); } catch (err) { console.error('Assistente: pedido gravado, mas atualizarTelas falhou: ' + err); }
  }
  var out = [];
  if (lancados.length || erros.length) {
    var linhas = [];
    lancados.forEach(function (g) {
      linhas.push('✅ Lancei: ' + g.linha);
      g.notas.forEach(function (n) { linhas.push('   ' + n); });
    });
    erros.forEach(function (e) { linhas.push(e); });
    out.push(asstResp_(linhas.join('\n'), asstBotoesLancados_(lancados)));
  }
  if (pergunta) {
    var tok = asstNovoToken_();
    asstSalvarEstado_(rem, { etapa: pergunta.etapa, token: tok, item: pendentes[0], fila: pendentes.slice(1), opcoes: pergunta.opcoes || [] });
    var txt = pergunta.texto + (pendentes.length > 1 ? '\n(Depois eu pergunto dos outros ' + (pendentes.length - 1) + '.)' : '');
    out.push(asstResp_(txt, pergunta.botoes.map(function (b) { return { id: b.acao + ':' + tok + ':' + b.arg, titulo: b.titulo }; })));
  } else if (lancados.length === 1) {
    // permite "nao, sao 3" logo depois, sem tocar em Corrigir
    var g1 = lancados[0];
    asstSalvarEstado_(rem, { etapa: 'lancado', token: asstNovoToken_(), substitui: { id: g1.id, s: g1.s }, base: g1.base, linha: g1.linha });
  } else {
    asstLimparEstado_(rem);
  }
  return out;
}

/** 1 pedido: [Desfazer][Corrigir]; 2-3: um Desfazer por pedido; 4+: Desfazer tudo. */
function asstBotoesLancados_(lancados) {
  if (!lancados.length) return null;
  if (lancados.length === 1) {
    var g = lancados[0];
    return [{ id: 'ud:' + g.id + ':' + g.s, titulo: '↩️ Desfazer' }, { id: 'co:' + g.id + ':' + g.s, titulo: '✏️ Corrigir' }];
  }
  if (lancados.length <= 3) {
    return lancados.map(function (x) { return { id: 'ud:' + x.id + ':' + x.s, titulo: '↩️ Desfazer ' + asstPrimeiroNome_(x.cliente) }; });
  }
  var lista = lancados.map(function (x) { return x.id + '~' + x.s; }).join(',');
  var id = 'ua:' + lista;
  if (id.length > 250) {
    var tok = asstNovoToken_();
    asstCache_().put('asstLote_' + tok, lista, ASST_TTL_USADO_S);
    id = 'ua:@' + tok;
  }
  return [{ id: id, titulo: '↩️ Desfazer tudo' }];
}

function asstMotivoTexto_(m) {
  return {
    nao_encontrado: 'já tinha sido desfeito',
    prazo: 'passou de 24 h; ajuste na planilha',
    entregue: 'já foi entregue; se foi engano, desmarque no Painel primeiro',
    pago: 'já está pago',
    origem: 'não foi lançado por aqui',
    ocupada: 'planilha ocupada; tente de novo'
  }[m] || String(m);
}

/** Desfaz pares [{id, s}]. Repetir e seguro: o 2o toque responde "ja tinha sido desfeito". */
function asstDesfazer_(rem, pares) {
  var linhas = [], algum = false;
  pares.forEach(function (x) {
    var a;
    try { a = pedAnularPedido_(x.id, { carimboSeg: parseInt(x.s, 36) }); } catch (err) { a = { ok: false, motivo: 'ocupada' }; }
    if (a.ok) {
      algum = true;
      var p = a.pedido;
      linhas.push('↩️ Desfeito: ' + p.cliente + ' · ' + asstQtdProduto_(p.galoes, p.produto) + (p.diaEntrega ? ' · ' + formRotuloData_(p.diaEntrega) : ''));
    } else {
      linhas.push(a.motivo === 'nao_encontrado' ? 'Esse pedido já tinha sido desfeito 👍' : 'Não desfiz: ' + asstMotivoTexto_(a.motivo) + '.');
    }
  });
  if (algum) {
    try { atualizarTelas(); } catch (err) { console.error('Assistente: desfeito, mas atualizarTelas falhou: ' + err); }
    var e = asstLerEstado_(rem);
    if (e && e.substitui && pares.some(function (x) { return x.id === e.substitui.id; })) asstLimparEstado_(rem);
  }
  return [asstResp_(linhas.join('\n'))];
}

function asstIniciarCorrecao_(rem, id, s) {
  var a;
  try { a = pedAnularPedido_(id, { carimboSeg: parseInt(s, 36), simular: true }); } catch (err) { return [asstResp_(ASST_MSG.OCUPADA)]; }
  if (!a.ok) {
    return [asstResp_(a.motivo === 'nao_encontrado' ? 'Esse pedido não existe mais (já foi desfeito). Mande o pedido de novo 🙂'
      : 'Não dá pra corrigir por aqui: ' + asstMotivoTexto_(a.motivo) + '.')];
  }
  var p = a.pedido;
  var base = { cliente: p.cliente, produto: p.produto, quantidade: p.galoes, pagamento: p.pagamento, dia: p.diaEntrega ? asstYmd_(p.diaEntrega) : null };
  var linha = asstLinhaPedido_(p.cliente, p.galoes, p.produto, p.pagamento, p.diaEntrega || hoje_());
  var tok = asstNovoToken_();
  asstSalvarEstado_(rem, { etapa: 'corrigindo', token: tok, substitui: { id: id, s: s }, base: base, linha: linha });
  return [asstResp_('✏️ Mande o pedido certo que eu troco:\n' + linha +
    '\n\nPode mandar só o que muda (ex.: "são 3", "sexta", "pago", "é detergente") ou o pedido inteiro.',
    [{ id: 'x:' + tok + ':', titulo: '❌ Deixa como está' }])];
}

/** Junta a correcao com o pedido anterior e lanca no lugar dele (o anterior so sai se o novo gravar). */
function asstAplicarCorrecao_(rem, estado, itens, ctx) {
  var b = estado.base, x = itens[0];
  var trocouCliente = !!x.cliente && formNormalizarNome_(x.cliente) !== formNormalizarNome_(b.cliente);
  var it = asstItemDeExtracao_(x);
  if (!x.cliente) it.cliente = b.cliente;
  if (!x.produto) { it.produto = b.produto; it.produtoOk = true; }
  if (!x.quantidade) it.quantidade = b.quantidade;
  if (!x.pagamento && !trocouCliente) it.pagamento = b.pagamento;
  if (!x.diaEntrega && b.dia && painDiaNum_(asstData_(b.dia)) >= ctx.hojeN) it.dia = b.dia;
  it.substitui = estado.substitui;
  // o pedido antigo ainda conta no dia: tira da conta do carro
  var antigo = ctx.pedidos.filter(function (p) { return p.id === estado.substitui.id; })[0];
  if (antigo && antigo.dia !== null) ctx.lancados[antigo.dia] = (ctx.lancados[antigo.dia] || 0) - (antigo.galoes || 0);
  asstLimparEstado_(rem);
  var resto = itens.slice(1).map(asstItemDeExtracao_);
  return asstProcessarItens_(rem, [it].concat(resto), ctx);
}

/* ============================ Botoes ============================ */

function asstTratarBotao_(rem, id, estado) {
  var p = id.split(':');
  var acao = p[0], a1 = p[1] || '', a2 = p.slice(2).join(':');
  if (acao === 'menu') {
    if (a1 === 'novo') return [asstResp_('📝 Me mande o pedido do jeito que vier:\n"maria água sanitária"\n"joana 2 detergente pago quinta"\nou encaminhe a mensagem da cliente. Pode ser áudio 🎤')];
    var ctx0 = asstContexto_();
    if (ctx0.erro) return [asstResp_('⚠ ' + ctx0.erro)];
    if (a1 === 'entregas') return [asstFinalConsulta_(asstConsultaEntregas_('', ctx0))];
    if (a1 === 'deve') return [asstFinalConsulta_(asstConsultaQuemDeve_(ctx0))];
    return [asstAjuda_()];
  }
  // Desfazer / Corrigir: nao dependem do estado (valem 24 h; regras em pedAnularPedido_)
  if (acao === 'ud') return asstDesfazer_(rem, [{ id: a1, s: a2 }]);
  if (acao === 'ua') {
    var lista = a1.charAt(0) === '@' ? asstCache_().get('asstLote_' + a1.slice(1)) : p.slice(1).join(':');
    if (!lista) return [asstResp_('Não dá mais pra desfazer esse lote por aqui; use ↩️ Desfazer em cada pedido ou ajuste na planilha.')];
    return asstDesfazer_(rem, lista.split(',').map(function (x) { var y = x.split('~'); return { id: y[0], s: y[1] }; }));
  }
  if (acao === 'co') return asstIniciarCorrecao_(rem, a1, a2);

  // demais: ligados a uma pergunta pendente (token)
  var tok = a1;
  if (asstTokenUsado_(tok)) return [asstResp_(ASST_MSG.JA_FEITO)];
  if (!estado || estado.token !== tok) return [asstResp_(ASST_MSG.EXPIROU)];
  if (!asstConsumirToken_(tok)) return [asstResp_(ASST_MSG.JA_FEITO)];
  var ctx = asstContexto_();
  if (ctx.erro) return [asstResp_('⚠ ' + ctx.erro)];
  var it = estado.item;
  var seguir = function () { asstLimparEstado_(rem); return asstProcessarItens_(rem, [it].concat(estado.fila || []), ctx); };
  var idx = Number(a2);
  switch (acao) {
    case 'x':
      asstLimparEstado_(rem);
      if (estado.fila && estado.fila.length) return asstComPrefixo_(asstProcessarItens_(rem, estado.fila, ctx), 'Ok, esse eu não lancei.');
      return [asstResp_(it ? 'Ok, esse eu não lancei. 👍' : 'Ok, deixei como estava. 👍')];
    case 'cl':
      if (!it || !estado.opcoes[idx]) return [asstResp_(ASST_MSG.EXPIROU)];
      it.cliente = estado.opcoes[idx];
      return seguir();
    case 'pr':
      if (!it || !estado.opcoes[idx]) return [asstResp_(ASST_MSG.EXPIROU)];
      it.produto = estado.opcoes[idx]; it.produtoOk = true;
      return seguir();
    case 'dt':
    case 'cp':
      if (!it) return [asstResp_(ASST_MSG.EXPIROU)];
      if (acao === 'cp' && a2 === 's') { it.capOk = true; return seguir(); }
      var d = asstData_(a2);
      if (!d || NEGOCIO.DIAS_ENTREGA.indexOf(d.getDay()) < 0 || painDiaNum_(d) < ctx.hojeN) return [asstResp_(ASST_MSG.EXPIROU)];
      it.dia = a2; it.notaDia = ''; it.capOk = false;
      return seguir();
    case 'fn':
      if (!it) return [asstResp_(ASST_MSG.EXPIROU)];
      if (a2 === 's') it.fiadoOk = true; else it.pagamento = PAGAMENTO.NA_HORA;
      return seguir();
    case 'mc':
      if (!estado.opcoes[idx]) return [asstResp_(ASST_MSG.EXPIROU)];
      asstLimparEstado_(rem);
      return asstMarcaPara_(rem, estado.tipoMarca, estado.opcoes[idx], ctx);
    case 'qc':
      if (!estado.opcoes[idx]) return [asstResp_(ASST_MSG.EXPIROU)];
      asstLimparEstado_(rem);
      return [asstFinalConsulta_(asstTextoQuantoDeve_(estado.opcoes[idx], ctx))];
    case 'mk':
      if (!estado.ids) return [asstResp_(ASST_MSG.EXPIROU)];
      var idxs = a2 === 'all' ? estado.ids.map(function (x, i) { return i; }) : [idx];
      return asstExecutarMarca_(rem, estado, idxs, true);
    default:
      return [asstAjuda_()];
  }
}

/* ============================ Marcar entregue / pago ============================ */

function asstIniciarMarca_(rem, tipo, termo, ctx) {
  if (ctx.erro) return [asstResp_('⚠ ' + ctx.erro)];
  var verbo = tipo === 'entregue' ? 'entregue' : 'pago';
  if (!termo) {
    var tok0 = asstNovoToken_();
    asstSalvarEstado_(rem, { etapa: 'marcaCliente', token: tok0, tipoMarca: tipo });
    return [asstResp_('De qual cliente? (marcar como ' + verbo + ')', [{ id: 'x:' + tok0 + ':', titulo: '❌ Cancelar' }])];
  }
  var m = asstCasar_(termo, asstNomes_(ctx.clientes));
  if (m.tipo === 'nenhum') return [asstResp_('Não achei "' + termo + '" na aba Clientes 🤔')];
  if (m.tipo === 'ambiguo') {
    var tok = asstNovoToken_();
    asstSalvarEstado_(rem, { etapa: 'marcaEscolherCliente', token: tok, tipoMarca: tipo, opcoes: m.opcoes });
    return [asstResp_('🤔 Qual cliente? (marcar como ' + verbo + ')', m.opcoes.map(function (o, i) { return { id: 'mc:' + tok + ':' + i, titulo: o }; }))];
  }
  return asstMarcaPara_(rem, tipo, m.nome, ctx);
}

function asstMarcaPara_(rem, tipo, nome, ctx) {
  var chave = painChave_(nome);
  var abertos = ctx.pedidos.filter(function (p) {
    return p.chave === chave && (tipo === 'entregue' ? !p.entregue : !p.pago);
  }).sort(function (a, b) { return (a.dia === null ? Infinity : a.dia) - (b.dia === null ? Infinity : b.dia); });
  var verbo = tipo === 'entregue' ? 'entregue' : 'pago';
  if (!abertos.length) {
    return [asstResp_(tipo === 'entregue' ? 'Não achei entrega pendente de ' + nome + ' 👍' : nome + ' não tem nada em aberto pra pagar 👍')];
  }
  var tok = asstNovoToken_();
  var ids = abertos.map(function (p) { return p.id; });
  var rot = abertos.map(asstRotuloPedido_);
  if (abertos.length === 1) {
    asstSalvarEstado_(rem, { etapa: 'marcaConfirmar', token: tok, tipoMarca: tipo, ids: ids, nome: nome, rotulos: rot });
    return [asstResp_('Marcar como *' + verbo + '*: ' + nome + ' · ' + rot[0] + '?',
      [{ id: 'mk:' + tok + ':0', titulo: '✅ Confirmar' }, { id: 'x:' + tok + ':', titulo: '❌ Cancelar' }])];
  }
  asstSalvarEstado_(rem, { etapa: 'marcaEscolher', token: tok, tipoMarca: tipo, ids: ids, nome: nome, rotulos: rot });
  var lista = rot.slice(0, 6).map(function (r, i) { return (i + 1) + ') ' + r; }).join('\n') +
    (rot.length > 6 ? '\n… e mais ' + (rot.length - 6) : '');
  var botoes = abertos.length === 2
    ? [{ id: 'mk:' + tok + ':0', titulo: rot[0] }, { id: 'mk:' + tok + ':1', titulo: rot[1] }, { id: 'mk:' + tok + ':all', titulo: '✅ Todos (2)' }]
    : rot.slice(0, 3).map(function (r, i) { return { id: 'mk:' + tok + ':' + i, titulo: r }; });
  return [asstResp_(nome + ' tem ' + abertos.length + ' pedidos em aberto. Qual marco como *' + verbo + '*?\n' + lista +
    (abertos.length > 2 ? '\n\nOu responda *todos*.' : ''), botoes)];
}

/** Marca os pedidos MOSTRADOS (ids guardados no estado). jaConsumido: token ja gasto pelo botao. */
function asstExecutarMarca_(rem, estado, idxs, jaConsumido) {
  if (!jaConsumido && !asstConsumirToken_(estado.token)) return [asstResp_(ASST_MSG.JA_FEITO)];
  asstLimparEstado_(rem);
  var ids = idxs.map(function (i) { return estado.ids[i]; }).filter(function (x) { return x; });
  if (!ids.length) return [asstResp_(ASST_MSG.EXPIROU)];
  var fn = estado.tipoMarca === 'entregue' ? marcarEntregue : marcarPago;
  var ok = 0;
  try {
    ids.forEach(function (id) { if (fn(id, true)) ok++; });
  } catch (err) {
    console.error('Assistente: marcar falhou: ' + err);
    return [asstResp_(ASST_MSG.OCUPADA)];
  }
  try { atualizarTelas(); } catch (err) { console.error('Assistente: marcado, mas atualizarTelas falhou: ' + err); }
  var verbo = estado.tipoMarca === 'entregue' ? (ok === 1 ? 'entregue' : 'entregues') : (ok === 1 ? 'pago' : 'pagos');
  var txt = 'Pronto ✅ ' + (ok === 1 ? 'Marquei como ' + verbo + ': ' + estado.nome + ' · ' + estado.rotulos[idxs[0]]
    : 'Marquei ' + ok + ' pedidos de ' + estado.nome + ' como ' + verbo + '.');
  if (ok < ids.length) txt += '\n⚠ ' + (ids.length - ok) + ' não foram encontrados (a planilha mudou?).';
  if (estado.tipoMarca === 'pago') {
    try {
      var c = asstContexto_();
      var d = fiaDevePorCliente_(c.pedidos, c.hojeN)[painChave_(estado.nome)];
      txt += d && d.galoes ? '\n💰 Ainda deve: ' + fiaTextoQuanto_(d) : '\nNão deve mais nada 🎉';
    } catch (err) { /* so o extra */ }
  }
  return [asstResp_(txt)];
}

/* ============================ Consultas ============================ */

/** Reescrita opcional pelo Gemini (ASSISTENTE_REESCREVER=sim); se falhar, fica o texto do codigo. */
function asstFinalConsulta_(r) {
  try {
    if (String(PropertiesService.getScriptProperties().getProperty(ASST_PROP.REESCREVER) || '').toLowerCase() === 'sim') {
      var novo = gemReescrever_(r.texto);
      if (novo) r.texto = novo;
    }
  } catch (err) { console.warn('Assistente: reescrita falhou: ' + err); }
  return r;
}

function asstConsultaQuemDeve_(ctx) {
  var deve = fiaDevePorCliente_(ctx.pedidos, ctx.hojeN);
  var chaves = Object.keys(deve).filter(function (k) { return deve[k].galoes > 0; });
  if (!chaves.length) return asstResp_('💰 Ninguém te devendo agora 🎉');
  chaves.sort(function (a, b) {
    var x = deve[a], y = deve[b];
    return ((y.vencido ? 1 : 0) - (x.vencido ? 1 : 0)) || ((x.vencMin === null ? Infinity : x.vencMin) - (y.vencMin === null ? Infinity : y.vencMin)) || a.localeCompare(b);
  });
  var nomeDe = function (k) {
    var p = ctx.pedidos.filter(function (q) { return q.chave === k; })[0];
    return asstNomeDe_(ctx, k, p ? p.cliente : k);
  };
  var linhas = chaves.slice(0, ASST_MAX_LISTA).map(function (k) {
    var d = deve[k];
    return '• ' + nomeDe(k) + ': ' + fiaTextoQuanto_(d) + (d.vencido ? ' ⚠ já venceu' : (d.vencMin !== null ? ' — vence ' + painDdMm_(d.vencMin) : ''));
  });
  if (chaves.length > ASST_MAX_LISTA) linhas.push('… e mais ' + (chaves.length - ASST_MAX_LISTA) + ' (veja a aba Fiado)');
  var abertos = ctx.pedidos.filter(function (p) { return p.fiado && !p.pago && p.entregue; });
  return asstResp_('💰 *Quem te deve* (' + chaves.length + (chaves.length === 1 ? ' cliente' : ' clientes') + ')\n' +
    linhas.join('\n') + '\n\nTotal: ' + fiaTextoTotal_(abertos));
}

function asstConsultaQuantoDeve_(rem, termo, ctx) {
  if (!termo) return [asstResp_('De qual cliente? Ex.: "quanto a Maria deve?"')];
  var m = asstCasar_(termo, asstNomes_(ctx.clientes));
  if (m.tipo === 'nenhum') return [asstResp_('Não achei "' + termo + '" na aba Clientes 🤔')];
  if (m.tipo === 'ambiguo') {
    var tok = asstNovoToken_();
    asstSalvarEstado_(rem, { etapa: 'consultaCliente', token: tok, opcoes: m.opcoes });
    return [asstResp_('🤔 Qual cliente?', m.opcoes.map(function (o, i) { return { id: 'qc:' + tok + ':' + i, titulo: o }; }))];
  }
  return [asstFinalConsulta_(asstTextoQuantoDeve_(m.nome, ctx))];
}

function asstTextoQuantoDeve_(nome, ctx) {
  var k = painChave_(nome);
  var d = fiaDevePorCliente_(ctx.pedidos, ctx.hojeN)[k];
  var txt = d && d.galoes
    ? '💰 ' + nome + ' deve ' + fiaTextoQuanto_(d) + (d.vencido ? ' — ⚠ já venceu' + (d.vencMin !== null ? ' (' + painDdMm_(d.vencMin) + ')' : '')
      : (d.vencMin !== null ? ' — vence ' + painDdMm_(d.vencMin) : ''))
    : '💰 ' + nome + ' não deve nada 🎉';
  var futuros = ctx.pedidos.filter(function (p) { return p.chave === k && p.fiado && !p.pago && !p.entregue; });
  if (futuros.length) {
    var g = futuros.reduce(function (s, p) { return s + (p.galoes || 0); }, 0);
    txt += '\n(+ ' + painGaloes_(g) + ' fiado ainda não ' + (futuros.length === 1 ? 'entregue' : 'entregues') + ')';
  }
  return asstResp_(txt);
}

function asstLinhasPorBairro_(lista, ctx, deve) {
  var linhas = [];
  painAgruparPorBairro_(lista, ctx.mapa).forEach(function (g) {
    linhas.push('📍 ' + g.bairro + ' — ' + painGaloes_(g.galoes));
    g.itens.forEach(function (p) {
      var d = deve && deve[p.chave];
      linhas.push('• ' + (p.cliente || '?') + ': ' + (p.produto ? painTextoProduto_(p) : painGaloes_(p.galoes)) +
        (p.fiado ? ' (fiado)' : '') + (d && d.galoes ? ' ⚠ deve' : ''));
    });
  });
  return linhas;
}

function asstConsultaEntregas_(diaTexto, ctx) {
  var r = asstResolverDia_(diaTexto, ctx.hoje);
  if (r.erro) return asstResp_('📅 ' + r.erro + ' Ex.: "o que entrego quinta?"');
  var n = painDiaNum_(r.data);
  var lista = ctx.pedidos.filter(function (p) { return !p.entregue && p.dia === n; });
  var cab = '🚚 *Entregas de ' + formRotuloData_(r.data) + '*' + (r.nota ? '\n(' + r.nota + ')' : '');
  var atras = ctx.pedidos.filter(function (p) { return !p.entregue && p.dia !== null && p.dia < ctx.hojeN; });
  var primeiro = n === painProximoDiaEntrega_(ctx.hojeN, NEGOCIO.DIAS_ENTREGA);
  var txtAtras = (primeiro && atras.length) ? '\n⚠ Tem ' + atras.length + ' atrasada(s) de dias anteriores (' + painGaloes_(painSomaGaloes_(atras)) + ').' : '';
  if (!lista.length) {
    var esc = painEscolherDia_(ctx.pedidos.filter(function (p) { return p.dia === null || p.dia > n; }), n + 1, NEGOCIO.DIAS_ENTREGA);
    var dep = esc.dia !== null ? '\nPróxima com pedido: ' + asstRotuloN_(esc.dia) + ' (' + esc.doDia.length + ' pedido(s), ' + painGaloes_(painSomaGaloes_(esc.doDia)) + ').' : '';
    return asstResp_(cab + '\nNenhuma entrega marcada. 🙂' + dep + txtAtras);
  }
  var deve = fiaDevePorCliente_(ctx.pedidos, ctx.hojeN);
  var carga = painResumoCarga_(painSomaGaloes_(lista), NEGOCIO.CAPACIDADE_CARRO);
  return asstResp_(cab + '\n' + (carga.excede ? '⚠ ' : '') + carga.texto + '\n\n' + asstLinhasPorBairro_(lista, ctx, deve).join('\n') + txtAtras);
}

function asstConsultaSemana_(ctx) {
  var h = ctx.hojeN, dow = painDiaSemana_(h);
  var seg = h - ((dow + 6) % 7), dom = seg + 6;
  var lista = ctx.pedidos.filter(function (p) { return p.dia !== null && p.dia >= seg && p.dia <= dom; });
  var cab = '📦 *Esta semana* (' + painDdMm_(seg) + ' a ' + painDdMm_(dom) + ')';
  if (!lista.length) return asstResp_(cab + '\nNenhum pedido ainda.');
  var ent = painSomaGaloes_(lista.filter(function (p) { return p.entregue; }));
  var total = painSomaGaloes_(lista);
  var porDia = {};
  lista.forEach(function (p) { porDia[p.dia] = (porDia[p.dia] || 0) + (p.galoes || 0); });
  var dias = Object.keys(porDia).map(Number).sort(function (a, b) { return a - b; });
  return asstResp_(cab + ': ' + painGaloes_(total) + ' em ' + lista.length + (lista.length === 1 ? ' pedido' : ' pedidos') +
    '\n✅ Entregues: ' + ent + ' · 🚚 A entregar: ' + (total - ent) + '\n' +
    dias.map(function (d) { return '• ' + asstRotuloN_(d) + ': ' + painGaloes_(porDia[d]); }).join('\n'));
}

/* ============================ Resumo das 7h ============================ */

function asstResumo_(ctx) {
  if (ctx.erro) return asstResp_('⚠ ' + ctx.erro);
  var h = ctx.hojeN, cap = NEGOCIO.CAPACIDADE_CARRO;
  var hojeTxt = asstRotuloN_(h);
  var doDia = ctx.pedidos.filter(function (p) { return !p.entregue && p.dia === h; });
  var atras = ctx.pedidos.filter(function (p) { return !p.entregue && p.dia !== null && p.dia < h; });
  var deve = fiaDevePorCliente_(ctx.pedidos, h);
  var venc = [], vencendo = [];
  ctx.pedidos.forEach(function (p) {
    var c = fiaClassificar_(p, h);
    if (c === 'vermelho') venc.push(p); else if (c === 'amarelo') vencendo.push(p);
  });
  var linhasFiado = [];
  var nClientes = function (l) { var o = {}; l.forEach(function (p) { o[p.chave] = 1; }); return Object.keys(o).length; };
  if (venc.length) linhasFiado.push('💰 Fiado vencido: ' + fiaTextoTotal_(venc) + ' (' + nClientes(venc) + ' cliente(s))');
  if (vencendo.length) linhasFiado.push('💰 Vence nos próximos 7 dias: ' + fiaTextoTotal_(vencendo));
  var rodape = '\n\nResponda *ajuda* para ver o que posso fazer.';

  if (!doDia.length && !atras.length) {
    var esc = painEscolherDia_(ctx.pedidos, h, NEGOCIO.DIAS_ENTREGA);
    var prox = esc.dia !== null ? '\nPróxima: ' + asstRotuloN_(esc.dia) + ' — ' + esc.doDia.length + (esc.doDia.length === 1 ? ' pedido, ' : ' pedidos, ') + painGaloes_(painSomaGaloes_(esc.doDia)) + '.' : '';
    return asstResp_('☀️ Bom dia! Hoje (' + hojeTxt + ') não tem entrega.' + prox + (linhasFiado.length ? '\n' + linhasFiado.join('\n') : '') + rodape);
  }
  var todos = atras.concat(doDia);
  var carga = painResumoCarga_(painSomaGaloes_(todos), cap);
  var L = ['☀️ Bom dia! *Entregas de hoje, ' + hojeTxt + '*', (carga.excede ? '⚠ ' : '') + carga.texto, ''];
  if (doDia.length) L = L.concat(asstLinhasPorBairro_(doDia, ctx, deve));
  if (atras.length) {
    L.push('');
    L.push('⚠ *Atrasadas* (' + painGaloes_(painSomaGaloes_(atras)) + '):');
    L = L.concat(asstLinhasPorBairro_(atras, ctx, deve));
  }
  var devedores = {};
  todos.forEach(function (p) { if (deve[p.chave] && deve[p.chave].galoes) devedores[p.chave] = p.cliente; });
  var kd = Object.keys(devedores);
  if (kd.length) {
    L.push('');
    L.push('⚠ *Recebem hoje e estão devendo:*');
    kd.forEach(function (k) { L.push('• ' + devedores[k] + ': ' + fiaTextoQuanto_(deve[k]) + (deve[k].vencido ? ' (já venceu)' : '')); });
  }
  if (linhasFiado.length) { L.push(''); L = L.concat(linhasFiado); }
  return asstResp_(L.join('\n') + rodape);
}
