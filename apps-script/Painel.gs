/**
 * Revenda VAMAT - Painel.gs
 * Tela "Painel do Dia" (montada inteira pelo script; sem formulas, exceto HYPERLINK do WhatsApp).
 *
 * Funcao publica: montarPainelDoDia()
 *
 * Dois visuais (preferencia em DocumentProperties 'TELAS_MODO'; menu Revenda > Visual):
 *
 * "computador" (PADRAO): uma linha por pedido, cabecalho congelado (~1475 px):
 *   A Bairro | B Cliente | C Produto | D Qtd | E Pagamento | F Endereco | G Ponto de referencia |
 *   H Como recebe | I Deve / alerta | J WhatsApp (HYPERLINK) | K Entregue (caixinha) | L (oculta) ID
 *
 * "celular": 4 colunas visiveis, ~370 px, 2-3 linhas por pedido:
 *   A Cliente (nome / texto mesclado A:D nas linhas de detalhe)
 *   B Gal.    (galoes)
 *   C Zap     (link wa.me, formula HYPERLINK)
 *   D Entregue (caixinha; unica coluna sem protecao)
 *   E (oculta) ID do pedido -> lida por aoEditar(e)
 *
 * Em todos os layouts o ID fica na coluna logo depois da caixinha (id = check + 1); aoEditar
 * e a protecao usam telaLayout_(aba) para saber as colunas.
 * O renderizador (painRenderizar_) e o modelo de linhas tambem sao usados pela aba Fiado.
 */

var PAIN_COL = { NOME: 1, GALOES: 2, LINK: 3, CHECK: 4, ID: 5, TOTAL: 5 };
var PAIN_LARGURAS = [175, 50, 70, 75];   // px de A..D (E fica oculta)

/** Preferencia de visual (DocumentProperties). */
var TELA_PROP_MODO = 'TELAS_MODO';
var TELA_MODO = { COMPUTADOR: 'computador', CELULAR: 'celular' };

var PAIN_PC_CAB = ['Bairro', 'Cliente', 'Produto', 'Qtd', 'Pagamento', 'Endereço', 'Ponto de referência',
  'Como recebe', '⚠ Deve / alerta', 'WhatsApp', 'Entregue'];

/**
 * Layouts por modo e aba. total = colunas da aba; check = coluna da caixinha (unica sem protecao);
 * id = coluna oculta do ID (sempre check + 1); larguras = px das colunas visiveis (1..check);
 * alinh = alinhamento das linhas nao mescladas; negrito = colunas em negrito nas linhas de pedido.
 */
var TELA_LAYOUTS = {
  celular: {
    painel: { modo: 'celular', total: 5, check: 4, id: 5, larguras: PAIN_LARGURAS,
      alinh: ['left', 'center', 'center', 'center', 'left'], negrito: [] },
    fiado: { modo: 'celular', total: 5, check: 4, id: 5, larguras: PAIN_LARGURAS,
      alinh: ['left', 'center', 'center', 'center', 'left'], negrito: [] }
  },
  computador: {
    painel: { modo: 'computador', total: 12, check: 11, id: 12,
      larguras: [110, 170, 140, 45, 175, 205, 150, 110, 210, 85, 75],
      alinh: ['left', 'left', 'left', 'center', 'left', 'left', 'left', 'left', 'left', 'center', 'center', 'left'],
      negrito: [2] },
    fiado: { modo: 'computador', total: 13, check: 12, id: 13,
      larguras: [120, 90, 175, 115, 135, 45, 95, 135, 130, 230, 80, 70],
      alinh: ['center', 'center', 'left', 'left', 'left', 'center', 'right', 'left', 'left', 'left', 'center', 'center', 'left'],
      negrito: [3] }
  }
};
var PAIN_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
var PAIN_MS_DIA = 86400000;

/** Estilos por tipo de linha. */
var PAIN_ESTILO = {
  titulo:     { bg: '#1F5F7A', cor: '#FFFFFF', negrito: true,  tam: 16, merge: true },
  info:       { bg: '#FFFFFF', cor: '#222222', negrito: true,  tam: 14, merge: true },
  infoAlerta: { bg: '#FFF4C2', cor: '#7A4B00', negrito: true,  tam: 14, merge: true },
  infoRuim:   { bg: '#F8D0D0', cor: '#8B0000', negrito: true,  tam: 13, merge: true },
  carimbo:    { bg: '#FFFFFF', cor: '#666666', negrito: false, tam: 10, merge: true },
  cab:        { bg: '#DCE6EC', cor: '#1F5F7A', negrito: true,  tam: 11, merge: false },
  secao:      { bg: '#1F5F7A', cor: '#FFFFFF', negrito: true,  tam: 13, merge: true },
  secaoAtraso:{ bg: '#C62828', cor: '#FFFFFF', negrito: true,  tam: 13, merge: true },
  secaoCinza: { bg: '#9E9E9E', cor: '#FFFFFF', negrito: true,  tam: 12, merge: true },
  grupo:      { bg: '#EEF4F8', cor: '#1F5F7A', negrito: true,  tam: 13, merge: true },
  item:       { bg: '#FFFFFF', cor: '#222222', negrito: true,  tam: 13, merge: false },
  itemAtraso: { bg: '#FDECEC', cor: '#222222', negrito: true,  tam: 13, merge: false },
  detalhe:    { bg: '#FFFFFF', cor: '#444444', negrito: false, tam: 12, merge: true },
  detAtraso:  { bg: '#FDECEC', cor: '#444444', negrito: false, tam: 12, merge: true },
  alerta:     { bg: '#F8D0D0', cor: '#8B0000', negrito: true,  tam: 12, merge: true },
  aviso:      { bg: '#FFF4C2', cor: '#7A4B00', negrito: true,  tam: 12, merge: true },
  feito:      { bg: '#EEEEEE', cor: '#777777', negrito: false, tam: 12, merge: false },
  vazio:      { bg: '#FFFFFF', cor: '#222222', negrito: false, tam: 14, merge: true },
  // usados pela aba Fiado
  itemVermelho: { bg: '#F8D0D0', cor: '#222222', negrito: true, tam: 13, merge: false },
  detVermelho:  { bg: '#F8D0D0', cor: '#444444', negrito: false, tam: 12, merge: true },
  itemAmarelo:  { bg: '#FFF4C2', cor: '#222222', negrito: true, tam: 13, merge: false },
  detAmarelo:   { bg: '#FFF4C2', cor: '#444444', negrito: false, tam: 12, merge: true },
  itemVerde:    { bg: '#D9F2D9', cor: '#555555', negrito: false, tam: 13, merge: false },
  detVerde:     { bg: '#D9F2D9', cor: '#555555', negrito: false, tam: 12, merge: true },
  secaoVermelho:{ bg: '#C62828', cor: '#FFFFFF', negrito: true, tam: 13, merge: true },
  secaoAmarelo: { bg: '#F2C200', cor: '#222222', negrito: true, tam: 13, merge: true },
  secaoVerde:   { bg: '#2E7D32', cor: '#FFFFFF', negrito: true, tam: 13, merge: true },
  // visual "computador" (uma linha por pedido; "...Alt" = listra alternada)
  pcTitulo:       { bg: '#1F5F7A', cor: '#FFFFFF', negrito: true,  tam: 15, merge: true },
  pcInfo:         { bg: '#FFFFFF', cor: '#1F5F7A', negrito: true,  tam: 12, merge: true },
  pcInfoAlerta:   { bg: '#FFF4C2', cor: '#7A4B00', negrito: true,  tam: 12, merge: true },
  pcInfoRuim:     { bg: '#F8D0D0', cor: '#8B0000', negrito: true,  tam: 12, merge: true },
  pcCarimbo:      { bg: '#FFFFFF', cor: '#666666', negrito: false, tam: 10, merge: true },
  pcCab:          { bg: '#1F5F7A', cor: '#FFFFFF', negrito: true,  tam: 11, merge: false },
  pcSecao:        { bg: '#3A7CA0', cor: '#FFFFFF', negrito: true,  tam: 12, merge: true },
  pcSecaoAtraso:  { bg: '#C62828', cor: '#FFFFFF', negrito: true,  tam: 12, merge: true },
  pcSecaoCinza:   { bg: '#9E9E9E', cor: '#FFFFFF', negrito: true,  tam: 12, merge: true },
  pcSecaoVermelho:{ bg: '#C62828', cor: '#FFFFFF', negrito: true,  tam: 12, merge: true },
  pcSecaoAmarelo: { bg: '#F2C200', cor: '#222222', negrito: true,  tam: 12, merge: true },
  pcSecaoVerde:   { bg: '#2E7D32', cor: '#FFFFFF', negrito: true,  tam: 12, merge: true },
  pcGrupo:        { bg: '#DCE6EC', cor: '#1F5F7A', negrito: true,  tam: 11, merge: true },
  pcItem:         { bg: '#FFFFFF', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcItemAlt:      { bg: '#EEF4F8', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcAtraso:       { bg: '#FDECEC', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcAtrasoAlt:    { bg: '#F9DADA', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcFeito:        { bg: '#F4F4F4', cor: '#777777', negrito: false, tam: 11, merge: false },
  pcFeitoAlt:     { bg: '#E9E9E9', cor: '#777777', negrito: false, tam: 11, merge: false },
  pcVermelho:     { bg: '#FDECEC', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcVermelhoAlt:  { bg: '#F8D0D0', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcAmarelo:      { bg: '#FFFBE6', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcAmareloAlt:   { bg: '#FFF4C2', cor: '#222222', negrito: false, tam: 11, merge: false },
  pcVerde:        { bg: '#EEF8EE', cor: '#555555', negrito: false, tam: 11, merge: false },
  pcVerdeAlt:     { bg: '#D9F2D9', cor: '#555555', negrito: false, tam: 11, merge: false },
  pcVazio:        { bg: '#FFFFFF', cor: '#222222', negrito: false, tam: 12, merge: true }
};

/** Destaque de uma celula (coluna "Deve / alerta" do Painel, "Situacao" do Fiado). */
var PAIN_DESTAQUE = {
  deve:     { bg: '#F8D0D0', cor: '#8B0000', negrito: true },
  aviso:    { bg: '#FFF4C2', cor: '#7A4B00', negrito: true },
  vermelho: { bg: '#C62828', cor: '#FFFFFF', negrito: true },
  amarelo:  { bg: '#F2C200', cor: '#222222', negrito: true },
  normal:   { bg: '#DCE6EC', cor: '#1F5F7A', negrito: true },
  verde:    { bg: '#2E7D32', cor: '#FFFFFF', negrito: true }
};

/* ============================ Visual (computador | celular) ============================ */

/** Modo guardado; qualquer coisa diferente de 'celular' (ou erro ao ler) = 'computador'. */
function telaModo_() {
  var v = null;
  try { v = PropertiesService.getDocumentProperties().getProperty(TELA_PROP_MODO); } catch (err) { v = null; }
  return v === TELA_MODO.CELULAR ? TELA_MODO.CELULAR : TELA_MODO.COMPUTADOR;
}

function telaDefinirModo_(modo) {
  PropertiesService.getDocumentProperties().setProperty(TELA_PROP_MODO,
    modo === TELA_MODO.CELULAR ? TELA_MODO.CELULAR : TELA_MODO.COMPUTADOR);
}

function telaProximoModo_(modo) { return modo === TELA_MODO.CELULAR ? TELA_MODO.COMPUTADOR : TELA_MODO.CELULAR; }

/** Layout da aba (ABA.PAINEL | ABA.FIADO) no modo dado (padrao: o guardado). */
function telaLayout_(nomeAba, modo) {
  var m = TELA_LAYOUTS[modo || telaModo_()] || TELA_LAYOUTS.computador;
  return nomeAba === ABA.FIADO ? m.fiado : m.painel;
}

/** 1 -> 'A' ... 26 -> 'Z' (as telas tem no maximo 13 colunas). */
function painColLetra_(n) { return String.fromCharCode(64 + n); }

/* ============================ Publica ============================ */

function montarPainelDoDia() {
  menuGarantirPlanilha_();
  painComTrava_(function () { painMontar_(menuCarregarDados_()); });
}

/** Monta a aba com os dados ja carregados (sem trava; quem chama segura a trava). */
function painMontar_(dados) {
  var sh = menuGarantirAba_(ABA.PAINEL);
  var lay = telaLayout_(ABA.PAINEL);
  var linhas;
  try {
    linhas = dados.erro ? painModeloErro_('🚚 PAINEL DO DIA', dados.erro)
      : (lay.modo === TELA_MODO.CELULAR ? painModelo_(dados) : painModeloPc_(dados));
  } catch (err) {
    console.error('Painel: ' + (err && err.stack || err));
    linhas = painModeloErro_('🚚 PAINEL DO DIA', 'Erro ao montar o painel: ' + (err && err.message || err));
  }
  painRenderizar_(sh, linhas, lay);
}

/* ============================ Logica pura (testada no Node) ============================ */

function painPad2_(n) { return (n < 10 ? '0' : '') + n; }

/** Data (Date, 'dd/MM/yyyy' ou 'yyyy-MM-dd') -> numero do dia (inteiro), ou null. */
function painDiaNum_(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Math.floor(v);
  if (typeof v.getFullYear === 'function') {
    if (isNaN(v.getTime())) return null;
    return Math.round(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()) / PAIN_MS_DIA);
  }
  var s = String(v).trim(), m;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return Math.round(Date.UTC(+m[3], +m[2] - 1, +m[1]) / PAIN_MS_DIA);
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / PAIN_MS_DIA);
  return null;
}

function painDiaSemana_(n) { return new Date(n * PAIN_MS_DIA).getUTCDay(); }
function painDiaDoMes_(n) { return new Date(n * PAIN_MS_DIA).getUTCDate(); }
function painDdMm_(n) {
  if (n === null || n === undefined) return '';
  var u = new Date(n * PAIN_MS_DIA);
  return painPad2_(u.getUTCDate()) + '/' + painPad2_(u.getUTCMonth() + 1);
}
/** "terça, 22/12" */
function painNomeDia_(n) { return PAIN_SEMANA[painDiaSemana_(n)] + ', ' + painDdMm_(n); }

function painBool_(v) {
  if (v === true) return true;
  var s = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
  return s === 'true' || s === 'sim' || s === 'verdadeiro' || s === 'x';
}

function painNum_(v) {
  if (typeof v === 'number' && !isNaN(v)) return v;
  if (v === null || v === undefined || v === '') return null;
  var n = Number(String(v).replace(/[^\d,.-]/g, '').replace(',', '.'));
  return isNaN(n) ? null : n;
}

/** Chave para casar nome do pedido com a aba Clientes. */
function painChave_(nome) {
  return String(nome || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function painGaloes_(n) { return n === 1 ? '1 galão' : n + ' galões'; }

/** 1234.5 -> "R$ 1.234,50" */
function painMoeda_(v) {
  var neg = v < 0, s = Math.abs(v).toFixed(2).split('.');
  s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '-' : '') + 'R$ ' + s[0] + ',' + s[1];
}

/**
 * Numero para wa.me: usa a coluna WHATSAPP_LINK se valida; senao deriva do digitado
 * (8-9 digitos -> assume DDD 24, Barra do Pirai; 10-11 -> prefixa 55). '' se nao der.
 */
function painLinkWhats_(link, digitado) {
  var s = String(link || '').replace(/\D/g, '');
  if (s.length >= 12 && s.length <= 13 && s.indexOf('55') === 0) return s;
  var d = String(digitado || '').replace(/\D/g, '');
  if (d.indexOf('55') === 0 && (d.length === 12 || d.length === 13)) return d;
  d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) return '55' + d;
  if (d.length === 8 || d.length === 9) return '5524' + d;
  return '';
}

/** URL wa.me (texto opcional, URL-encoded). */
function painUrlWhats_(numero, texto) {
  if (!numero) return '';
  return 'https://wa.me/' + numero + (texto ? '?text=' + encodeURIComponent(texto) : '');
}

/** Formula HYPERLINK (sintaxe en-US, exigida por setValues/setFormula). */
function painHyperlink_(url, rotulo) {
  if (!url) return '—';
  return '=HYPERLINK("' + String(url).replace(/"/g, '""') + '","' + String(rotulo).replace(/"/g, '""') + '")';
}

/** Normaliza objetos de lerPedidos() para a logica das telas. */
function painNormalizarPedidos_(lista) {
  var fiadoTxt = painChave_(PAGAMENTO.FIADO);
  return (lista || []).filter(function (p) { return p && String(p.id || '').trim(); }).map(function (p) {
    var g = painNum_(p.galoes);
    return {
      id: String(p.id).trim(),
      cliente: String(p.cliente || '').trim(),
      chave: painChave_(p.cliente),
      galoes: g === null ? 0 : Math.round(g),
      produto: String(p.produto || '').trim(),
      pagamento: String(p.pagamento || ''),
      fiado: painChave_(p.pagamento) === fiadoTxt,
      dia: painDiaNum_(p.diaEntrega),
      venc: painDiaNum_(p.vencimento),
      valor: painNum_(p.valor),
      entregue: painBool_(p.entregue),
      dataEntregue: painDiaNum_(p.dataEntregue),
      pago: painBool_(p.pago),
      dataPago: painDiaNum_(p.dataPago),
      alerta: String(p.alerta || '').replace(/^\s*ATEN[CÇ][AÃ]O:\s*/i, '').trim()
    };
  });
}

/** Proximo dia (>= hoje) cujo dia da semana esta em diasSemana. */
function painProximoDiaEntrega_(hojeN, diasSemana) {
  for (var k = 0; k < 8; k++) {
    if (diasSemana.indexOf(painDiaSemana_(hojeN + k)) >= 0) return hojeN + k;
  }
  return hojeN;
}

/**
 * Escolhe o dia mostrado no painel.
 * Pendentes = nao entregues. Dia = menor data >= hoje com pendencias (hoje, se houver).
 * Atrasados = pendentes de dias anteriores. semDia = pendentes sem data.
 * Retorna {dia|null, ehHoje, atrasados, doDia, semDia, entreguesHoje, depois|null, proximoDiaEntrega}.
 */
function painEscolherDia_(pedidos, hojeN, diasSemana) {
  var pend = pedidos.filter(function (p) { return !p.entregue; });
  var futuros = pend.filter(function (p) { return p.dia !== null && p.dia >= hojeN; });
  var dia = null;
  futuros.forEach(function (p) { if (dia === null || p.dia < dia) dia = p.dia; });
  var depoisDia = null;
  futuros.forEach(function (p) { if (p.dia > dia && (depoisDia === null || p.dia < depoisDia)) depoisDia = p.dia; });
  var depois = null;
  if (depoisDia !== null) {
    var dl = futuros.filter(function (p) { return p.dia === depoisDia; });
    depois = { dia: depoisDia, qtd: dl.length, galoes: painSomaGaloes_(dl) };
  }
  return {
    dia: dia,
    ehHoje: dia === hojeN,
    atrasados: pend.filter(function (p) { return p.dia !== null && p.dia < hojeN; }),
    doDia: dia === null ? [] : futuros.filter(function (p) { return p.dia === dia; }),
    semDia: pend.filter(function (p) { return p.dia === null; }),
    entreguesHoje: pedidos.filter(function (p) { return p.entregue && p.dataEntregue === hojeN; }),
    depois: depois,
    proximoDiaEntrega: painProximoDiaEntrega_(hojeN, diasSemana)
  };
}

function painSomaGaloes_(lista) {
  return lista.reduce(function (s, p) { return s + (p.galoes || 0); }, 0);
}

/** Galoes x capacidade do carro. */
function painResumoCarga_(total, cap) {
  var r = { total: total, cap: cap, excede: total > cap, viagens: Math.max(1, Math.ceil(total / cap)), texto: '' };
  var base = 'Galões: ' + total + '/' + cap;
  if (total === 0) r.texto = base;
  else if (total < cap) r.texto = base + ' — cabem mais ' + (cap - total);
  else if (total === cap) r.texto = base + ' — carro cheio';
  else r.texto = base + ' — passa ' + (total - cap) + ': precisa de ' + r.viagens + ' viagens';
  return r;
}

/**
 * Agrupa por bairro (da aba Clientes). Bairros em ordem alfabetica, "Sem bairro" no fim;
 * dentro do bairro, por cliente. -> [{bairro, galoes, itens}]
 */
function painAgruparPorBairro_(itens, clientes) {
  var SEM = 'Sem bairro', mapa = {}, ordem = [];
  itens.forEach(function (p) {
    var c = clientes[p.chave];
    var b = (c && String(c.bairro || '').trim()) || SEM;
    var k = painChave_(b);
    if (!mapa[k]) { mapa[k] = { bairro: b, galoes: 0, itens: [] }; ordem.push(k); }
    mapa[k].galoes += p.galoes || 0;
    mapa[k].itens.push(p);
  });
  var grupos = ordem.map(function (k) { return mapa[k]; });
  grupos.sort(function (a, b) {
    if (a.bairro === SEM) return 1;
    if (b.bairro === SEM) return -1;
    return a.bairro.localeCompare(b.bairro, 'pt');
  });
  grupos.forEach(function (g) {
    g.itens.sort(function (a, b) { return a.cliente.localeCompare(b.cliente, 'pt') || ((a.dia || 0) - (b.dia || 0)); });
  });
  return grupos;
}

/** Texto do alerta "deve" (d vem de fiaDevePorCliente_). null se nao deve. */
function painTextoDeve_(d, hojeN) {
  if (!d || !d.galoes) return null;
  var quanto = (d.semValor === 0 && d.valor > 0)
    ? 'DEVE ' + painMoeda_(d.valor) + ' (' + painGaloes_(d.galoes) + ')'
    : 'deve ' + painGaloes_(d.galoes);
  var quando = d.vencido ? 'já venceu' : (d.vencMin !== null ? 'no prazo, vence ' + painDdMm_(d.vencMin) : 'no prazo');
  return '⚠ ' + quanto + ' — ' + quando;
}

/** "🚚 HOJE — TERÇA, 22/12" (esc vem de painEscolherDia_). Usado pelos dois visuais. */
function painTituloDia_(esc) {
  var titulo = esc.dia === null ? 'ENTREGAS'
    : (esc.ehHoje ? 'HOJE — ' : 'ENTREGAS DE ') + painNomeDia_(esc.dia).toUpperCase();
  return '🚚 ' + titulo;
}

/** Carga do dia (atrasados + do dia) x carro -> painResumoCarga_ com texto "(inclui N atrasados)". */
function painCargaDoDia_(esc, cap) {
  var galAtras = painSomaGaloes_(esc.atrasados);
  var carga = painResumoCarga_(galAtras + painSomaGaloes_(esc.doDia), cap);
  if (galAtras > 0) carga.texto += ' (inclui ' + painGaloes_(galAtras) + (galAtras === 1 ? ' atrasado)' : ' atrasados)');
  return carga;
}

/** Texto da secao do dia: "Hoje, terça, 22/12 — 20 galões". */
function painTextoSecaoDia_(esc) {
  return (esc.ehHoje ? 'Hoje, ' : 'Entregas de ') + painNomeDia_(esc.dia) + ' — ' + painGaloes_(painSomaGaloes_(esc.doDia));
}

/** "Depois: quinta, 24/12 — 1 pedido, 4 galões." */
function painTextoDepois_(dep) {
  return 'Depois: ' + painNomeDia_(dep.dia) + ' — ' + dep.qtd + (dep.qtd === 1 ? ' pedido, ' : ' pedidos, ') + painGaloes_(dep.galoes) + '.';
}

/**
 * Visual "computador": uma linha por pedido (colunas PAIN_PC_CAB + ID oculto).
 * Ordem: atrasados, dia escolhido, sem dia (cada um agrupado por bairro, com linha-titulo do bairro
 * e subtotal de galoes), ja entregues hoje, "Depois: ...". Listras alternadas dentro de cada bairro.
 */
function painModeloPc_(dados) {
  var hoje = dados.hojeN, cap = NEGOCIO.CAPACIDADE_CARRO;
  var esc = painEscolherDia_(dados.pedidos, hoje, NEGOCIO.DIAS_ENTREGA);
  var deve = fiaDevePorCliente_(dados.pedidos, hoje);
  var L = [];
  L.push({ t: 'pcTitulo', c: [painTituloDia_(esc)] });

  var carga = painCargaDoDia_(esc, cap);
  var nada = !esc.atrasados.length && !esc.doDia.length && !esc.semDia.length;
  if (!nada) {
    var rota = esc.atrasados.concat(esc.doDia);
    var bairros = {};
    rota.forEach(function (p) {
      var c = dados.clientes[p.chave];
      bairros[painChave_((c && c.bairro) || 'Sem bairro')] = 1;
    });
    var partes = [carga.texto];
    if (rota.length) partes.push(rota.length + (rota.length === 1 ? ' pedido' : ' pedidos') + ' em ' +
      Object.keys(bairros).length + (Object.keys(bairros).length === 1 ? ' bairro' : ' bairros'));
    var receber = rota.filter(function (p) { return !p.fiado && p.pagamento === PAGAMENTO.NA_HORA && p.valor !== null && p.valor > 0; })
      .reduce(function (s, p) { return s + p.valor; }, 0);
    if (receber > 0) partes.push('Receber na entrega: ' + painMoeda_(receber));
    var nFiado = rota.filter(function (p) { return p.fiado; }).length;
    if (nFiado) partes.push('Fiado: ' + nFiado + (nFiado === 1 ? ' pedido' : ' pedidos'));
    L.push({ t: carga.excede ? 'pcInfoAlerta' : 'pcInfo', c: [partes.join('   ·   ')] });
  }
  L.push({ t: 'pcCarimbo', c: ['Atualizado em ' + dados.agoraTxt + '. Marque a caixinha "Entregue" (coluna K) ao entregar.'] });

  if (nada) {
    L.push({ t: 'pcVazio', c: ['Nenhuma entrega pendente. 🎉  Próximo dia de entrega: ' + painNomeDia_(esc.proximoDiaEntrega) + '.'] });
    L.push({ t: 'pcCarimbo', c: ['Para anotar um pedido, use o formulário de pedidos ou o assistente.'] });
  } else {
    L.push({ t: 'pcCab', c: PAIN_PC_CAB, congela: true });
    if (esc.atrasados.length) {
      L.push({ t: 'pcSecaoAtraso', c: ['⚠ ATRASADAS — ficaram de dias anteriores — ' + painGaloes_(painSomaGaloes_(esc.atrasados))] });
      painAdicionarGruposPc_(L, esc.atrasados, dados, deve, 'atraso');
    }
    if (esc.doDia.length) {
      L.push({ t: 'pcSecao', c: [painTextoSecaoDia_(esc)] });
      painAdicionarGruposPc_(L, esc.doDia, dados, deve, 'item');
    }
    if (esc.semDia.length) {
      L.push({ t: 'pcSecaoCinza', c: ['SEM DIA MARCADO (não entram na conta do carro)'] });
      painAdicionarGruposPc_(L, esc.semDia, dados, deve, 'item');
    }
  }

  if (esc.entreguesHoje.length) {
    if (nada) L.push({ t: 'pcCab', c: PAIN_PC_CAB, congela: true });
    L.push({ t: 'pcSecaoCinza', c: ['JÁ ENTREGUES HOJE (desmarque se foi engano)'] });
    painAgruparPorBairro_(esc.entreguesHoje, dados.clientes).forEach(function (g) {
      g.itens.forEach(function (p) { L.push(painLinhaPc_(p, g.bairro, dados, deve, 'feito', L.length)); });
    });
  }

  if (esc.depois) L.push({ t: 'pcCarimbo', c: [painTextoDepois_(esc.depois)] });
  return L;
}

/** Grupos por bairro (linha-titulo com subtotal) e uma linha por pedido. */
function painAdicionarGruposPc_(L, itens, dados, deve, tipo) {
  painAgruparPorBairro_(itens, dados.clientes).forEach(function (g) {
    L.push({ t: 'pcGrupo', c: ['📍 ' + g.bairro + ' — ' + painGaloes_(g.galoes) + ' · ' + g.itens.length +
      (g.itens.length === 1 ? ' pedido' : ' pedidos')] });
    g.itens.forEach(function (p, k) { L.push(painLinhaPc_(p, g.bairro, dados, deve, tipo, k)); });
  });
}

/** Uma linha de pedido do visual computador. tipo: 'item' | 'atraso' | 'feito'; k = posicao (listra). */
function painLinhaPc_(p, bairro, dados, deve, tipo, k) {
  var cli = dados.clientes[p.chave] || null;
  var num = cli ? painLinkWhats_(cli.whatsLink, cli.whats) : '';
  var feito = tipo === 'feito';
  var end = cli ? (String(cli.endereco || '').trim() || 'Endereço não cadastrado') : 'Cliente não encontrado na aba Clientes';
  var ref = cli ? String(cli.referencia || '').trim() : '';
  var obs = cli ? String(cli.obs || '').trim() : '';
  if (obs) ref += (ref ? ' · ' : '') + 'Obs.: ' + obs;
  var txtDeve = painTextoDeve_(deve[p.chave], dados.hojeN);
  var alertas = [];
  if (tipo === 'atraso' && p.dia !== null) alertas.push('Era para ' + painNomeDia_(p.dia));
  if (p.alerta) alertas.push('⚠ Atenção: ' + p.alerta);
  if (txtDeve) alertas.push(txtDeve);
  var base = feito ? 'pcFeito' : (tipo === 'atraso' ? 'pcAtraso' : 'pcItem');
  var linha = {
    t: base + (k % 2 ? 'Alt' : ''),
    c: [bairro, (feito ? '✔ ' : '') + (p.cliente || '(sem nome)'), p.produto || 'Galão', p.galoes || '?',
      painTextoPagamento_(p, true), end, ref, cli ? String(cli.comoRecebe || '').trim() : '', alertas.join('\n'),
      feito ? '' : painHyperlink_(painUrlWhats_(num, ''), 'WhatsApp')],
    check: feito, id: p.id
  };
  if (!feito && (txtDeve || p.alerta)) {
    linha.destaques = [{ col: 9, estilo: txtDeve ? 'deve' : 'aviso' }];
  }
  return linha;
}

/** Monta as linhas do Painel do Dia (visual celular). dados = {pedidos (normalizados), clientes, hojeN, agoraTxt} */
function painModelo_(dados) {
  var hoje = dados.hojeN, cap = NEGOCIO.CAPACIDADE_CARRO;
  var esc = painEscolherDia_(dados.pedidos, hoje, NEGOCIO.DIAS_ENTREGA);
  var deve = fiaDevePorCliente_(dados.pedidos, hoje);
  var L = [];

  L.push({ t: 'titulo', c: [painTituloDia_(esc)] });

  var carga = painCargaDoDia_(esc, cap);
  var nada = !esc.atrasados.length && !esc.doDia.length && !esc.semDia.length;
  if (!nada) L.push({ t: carga.excede ? 'infoAlerta' : 'info', c: [carga.texto] });
  L.push({ t: 'carimbo', c: ['Atualizado em ' + dados.agoraTxt + '. Marque a caixinha "Entregue" ao entregar.'] });

  if (nada) {
    L.push({ t: 'vazio', c: ['Nenhuma entrega pendente. 🎉'] });
    L.push({ t: 'vazio', c: ['Próximo dia de entrega: ' + painNomeDia_(esc.proximoDiaEntrega) + '.'] });
    L.push({ t: 'carimbo', c: ['Para anotar um pedido, use o formulário de pedidos.'] });
  } else {
    L.push({ t: 'cab', c: ['Cliente', 'Gal.', 'Zap', 'Entregue'] });
    if (esc.atrasados.length) {
      L.push({ t: 'secaoAtraso', c: ['⚠ ATRASADAS — ficaram de dias anteriores'] });
      painAdicionarGrupos_(L, esc.atrasados, dados, deve, true);
    }
    if (esc.doDia.length) {
      L.push({ t: 'secao', c: [painTextoSecaoDia_(esc)] });
      painAdicionarGrupos_(L, esc.doDia, dados, deve, false);
    }
    if (esc.semDia.length) {
      L.push({ t: 'secaoCinza', c: ['SEM DIA MARCADO (não entram na conta do carro)'] });
      painAdicionarGrupos_(L, esc.semDia, dados, deve, false);
    }
  }

  if (esc.entreguesHoje.length) {
    L.push({ t: 'secaoCinza', c: ['JÁ ENTREGUES HOJE (desmarque se foi engano)'] });
    esc.entreguesHoje.slice().sort(function (a, b) { return a.cliente.localeCompare(b.cliente, 'pt'); })
      .forEach(function (p) {
        L.push({ t: 'feito', c: ['✔ ' + p.cliente, p.galoes, ''], check: true, id: p.id, borda: true });
      });
  }

  if (esc.depois) L.push({ t: 'carimbo', c: [painTextoDepois_(esc.depois)] });
  return L;
}

function painAdicionarGrupos_(L, itens, dados, deve, atrasado) {
  painAgruparPorBairro_(itens, dados.clientes).forEach(function (g) {
    L.push({ t: 'grupo', c: ['📍 ' + g.bairro + ' — ' + painGaloes_(g.galoes)] });
    g.itens.forEach(function (p) {
      var cli = dados.clientes[p.chave] || null;
      var num = cli ? painLinkWhats_(cli.whatsLink, cli.whats) : '';
      L.push({
        t: atrasado ? 'itemAtraso' : 'item',
        c: [p.cliente || '(sem nome)', p.galoes || '?', painHyperlink_(painUrlWhats_(num, ''), 'Zap')],
        check: false, id: p.id
      });
      var txtDeve = painTextoDeve_(deve[p.chave], dados.hojeN);
      var temAlerta = !!(txtDeve || p.alerta);
      L.push({ t: atrasado ? 'detAtraso' : 'detalhe', c: [painTextoDetalhe_(p, cli, atrasado)], borda: !temAlerta });
      if (p.alerta) L.push({ t: 'aviso', c: ['⚠ Atenção: ' + p.alerta], borda: !txtDeve });
      if (txtDeve) L.push({ t: 'alerta', c: [txtDeve], borda: true });
    });
  });
}

/** "2 · água sanitária" (linha de detalhe, mesclada A:D; nao alarga a coluna Gal.). '' sem produto. */
function painTextoProduto_(p) {
  return p && p.produto ? (p.galoes || '?') + ' · ' + p.produto : '';
}

/** Texto (multilinha) com endereco, referencia, como recebe e pagamento. */
function painTextoDetalhe_(p, cli, atrasado) {
  var linhas = [];
  if (atrasado && p.dia !== null) linhas.push('Era para ' + painNomeDia_(p.dia));
  var prod = painTextoProduto_(p);
  if (prod) linhas.push(prod);
  if (!cli) {
    linhas.push('Cliente não encontrado na aba Clientes.');
  } else {
    var end = String(cli.endereco || '').trim();
    var ref = String(cli.referencia || '').trim();
    var lugar = end + (ref ? (end ? ' — ' : '') + 'Ref.: ' + ref : '');
    linhas.push(lugar || 'Endereço não cadastrado');
  }
  var receber = cli && String(cli.comoRecebe || '').trim();
  linhas.push((receber ? receber + ' · ' : '') + painTextoPagamento_(p));
  if (cli && String(cli.obs || '').trim()) linhas.push('Obs.: ' + String(cli.obs).trim());
  return linhas.join('\n');
}

/**
 * "Fiado (não cobrar agora) — vence 10/01 · R$ 30,00" / "Pago na hora — receber na entrega ..." (os dois visuais).
 * curto = rotulos menores para a coluna Pagamento do visual computador (mesmas regras).
 */
function painTextoPagamento_(p, curto) {
  var pag;
  if (p.fiado) pag = (curto ? 'Fiado (não cobrar)' : 'Fiado (não cobrar agora)') + (p.venc !== null ? ' — vence ' + painDdMm_(p.venc) : '');
  else if (p.pagamento === PAGAMENTO.NA_HORA) pag = (p.entregue ? 'Pago na hora ✔'
    : (curto ? 'Na hora — receber na entrega' : 'Pago na hora — receber na entrega (Pix ou dinheiro)'));
  else if (p.pagamento) pag = p.pagamento + (p.pago ? ' ✔' : ' — receber na entrega');
  else pag = 'Pagamento não informado';
  if (p.valor !== null && p.valor > 0) pag += ' · ' + painMoeda_(p.valor);
  return pag;
}

function painModeloErro_(titulo, msg) {
  return [
    { t: 'titulo', c: [titulo] },
    { t: 'infoRuim', c: ['⚠ ' + msg] },
    { t: 'carimbo', c: ['No computador: menu Revenda > Instalar / reinstalar. Se continuar, chame quem montou a planilha.'] }
  ];
}

/** Altura estimada da linha (px) para texto com quebra numa largura dada. */
function painEstimarAltura_(texto, tam, largura) {
  var porLinha = Math.max(8, Math.floor(largura / (tam * 0.58)));
  var n = 0;
  String(texto || '').split('\n').forEach(function (seg) { n += Math.max(1, Math.ceil(seg.length / porLinha)); });
  return Math.max(26, Math.round(n * tam * 1.5 + 8));
}

/**
 * Converte linhas do modelo em matrizes para gravar em lote (puro; testado).
 * lay = layout (telaLayout_); sem lay = celular (compatibilidade).
 * Linha: {t: estilo, c: [valores a partir da coluna A], check?: bool (poe caixinha), id?, borda?,
 *         congela?: congela ate esta linha, destaques?: [{col, estilo: chave de PAIN_DESTAQUE}]}.
 * Linhas com caixinha usam c ate a coluna anterior a ela; as demais podem escrever na coluna da caixinha
 * (ex.: o titulo "Entregue" do cabecalho). A coluna do ID e sempre preenchida com l.id.
 */
function painMatrizes_(linhas, lay) {
  lay = lay || TELA_LAYOUTS.celular.painel;
  var L = lay.total, CK = lay.check, ID = lay.id;
  var larguraTotal = lay.larguras.reduce(function (s, x) { return s + x; }, 0);
  var m = { valores: [], formatos: [], fundos: [], cores: [], pesos: [], tamanhos: [], alinh: [], checks: [],
    merges: [], alturas: [], bordas: [], congelar: 0 };
  var rep = function (v) { var a = []; for (var k = 0; k < L; k++) a.push(v); return a; };
  linhas.forEach(function (l, i) {
    var e = PAIN_ESTILO[l.t] || PAIN_ESTILO.detalhe;
    var temCheck = l.check !== undefined;
    var c = (l.c || []).slice(0, (e.merge ? 1 : (temCheck ? CK - 1 : CK)));
    while (c.length < L) c.push('');
    if (temCheck) c[CK - 1] = !!l.check;
    c[ID - 1] = l.id || '';
    m.valores.push(c);
    // texto puro ('@') para o Planilhas nao converter "10/12" em data nem "R$ 30,00" em numero;
    // formulas (HYPERLINK), numeros e caixinhas ficam no formato automatico.
    m.formatos.push(c.map(function (v) { return (typeof v === 'string' && v.charAt(0) !== '=') ? '@' : 'General'; }));
    var fundos = rep(e.bg), cores = rep(e.cor), pesos = rep(e.negrito ? 'bold' : 'normal');
    if (!e.merge && l.id) (lay.negrito || []).forEach(function (col) { pesos[col - 1] = 'bold'; });
    (l.destaques || []).forEach(function (d) {
      var x = PAIN_DESTAQUE[d.estilo];
      if (!x || d.col < 1 || d.col > L) return;
      fundos[d.col - 1] = x.bg; cores[d.col - 1] = x.cor; if (x.negrito) pesos[d.col - 1] = 'bold';
    });
    m.fundos.push(fundos);
    m.cores.push(cores);
    m.pesos.push(pesos);
    m.tamanhos.push(rep(e.tam));
    m.alinh.push(e.merge ? rep('left') : lay.alinh.slice(0, L));
    m.checks.push(temCheck);
    if (e.merge) m.merges.push(i + 1);
    if (l.borda) m.bordas.push(i + 1);
    if (l.congela) m.congelar = i + 1;
    var alt;
    if (e.merge) alt = painEstimarAltura_(String(c[0]), e.tam, larguraTotal);
    else {
      alt = 0;
      for (var k = 0; k < CK; k++) {
        var v = c[k];
        if (k > 0 && (typeof v !== 'string' || v.charAt(0) === '=')) continue;
        alt = Math.max(alt, painEstimarAltura_(String(v), e.tam, lay.larguras[k]));
      }
    }
    m.alturas.push(alt + (l.t === 'titulo' || l.t === 'pcTitulo' ? 8 : 0));
  });
  return m;
}

/* ============================ Planilha ============================ */

/**
 * Executa fn segurando a trava do SCRIPT - a mesma de Pedidos.gs (pedMarcar_/registrarPedido_).
 * Antes usava getDocumentLock(), que pode vir null em gatilho de Form e cair na do script:
 * dois redesenhos simultaneos (um com cada trava) se atropelavam. Nunca e chamada com
 * a trava ja segura (Pedidos.gs solta a trava antes de as telas serem refeitas).
 */
function painComTrava_(fn) {
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(30000)) throw new Error('Planilha ocupada; tente de novo em instantes.');
  try { return fn(); } finally { trava.releaseLock(); }
}

/**
 * Limpa a aba e ajusta linhas/colunas ao layout. Desfaz TUDO do visual anterior antes de mexer nas
 * colunas: congelamento, mesclas, validacoes (caixinhas), formatos, bordas, regras condicionais,
 * listras automaticas; depois reaplica larguras e mostra/oculta colunas do layout novo.
 */
function painPrepararAba_(sh, n, lay) {
  lay = lay || TELA_LAYOUTS.celular.painel;
  var L = lay.total;
  if (sh.getFrozenRows()) sh.setFrozenRows(0);
  if (sh.getFrozenColumns()) sh.setFrozenColumns(0);
  var tudo = sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns());
  tudo.breakApart();
  tudo.clearDataValidations();
  sh.clear();
  try { sh.clearConditionalFormatRules(); } catch (err) { /* ok */ }
  try { sh.getBandings().forEach(function (b) { b.remove(); }); } catch (err) { /* ok */ }
  var maxC = sh.getMaxColumns();
  if (maxC < L) sh.insertColumnsAfter(maxC, L - maxC);
  else if (maxC > L) sh.deleteColumns(L + 1, maxC - L);
  var alvo = n + 3, maxR = sh.getMaxRows();
  if (maxR < alvo) sh.insertRowsAfter(maxR, alvo - maxR);
  else if (maxR > alvo) sh.deleteRows(alvo + 1, maxR - alvo);
  sh.setRowHeights(1, alvo, 24);
  sh.showColumns(1, L);
  lay.larguras.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  sh.hideColumns(lay.id);
  sh.setHiddenGridlines(true);
}

/** Grava as linhas do modelo na aba, em lote. lay = telaLayout_(aba); sem lay = celular. */
function painRenderizar_(sh, linhas, lay) {
  lay = lay || TELA_LAYOUTS.celular.painel;
  if (!linhas.length) linhas = [{ t: 'vazio', c: [''] }];
  var n = linhas.length, L = lay.total;
  var m = painMatrizes_(linhas, lay);
  painPrepararAba_(sh, n, lay);
  var rg = sh.getRange(1, 1, n, L);
  rg.setNumberFormats(m.formatos);
  rg.setValues(m.valores);
  rg.setBackgrounds(m.fundos);
  rg.setFontColors(m.cores);
  rg.setFontWeights(m.pesos);
  rg.setFontSizes(m.tamanhos);
  rg.setHorizontalAlignments(m.alinh);
  rg.setVerticalAlignment('middle');
  rg.setWrap(true);
  sh.getRange(1, lay.id, n, 1).setFontSize(8).setFontColor('#999999');

  var regra = SpreadsheetApp.newDataValidation().requireCheckbox().setAllowInvalid(false).build();
  sh.getRange(1, lay.check, n, 1).setDataValidations(m.checks.map(function (tem) { return [tem ? regra : null]; }));

  m.merges.forEach(function (r) { sh.getRange(r, 1, 1, lay.check).merge(); });
  if (m.bordas.length) {
    var ult = painColLetra_(lay.check);
    sh.getRangeList(m.bordas.map(function (r) { return 'A' + r + ':' + ult + r; }))
      .setBorder(null, null, true, null, null, null, '#B0BEC5', SpreadsheetApp.BorderStyle.SOLID);
  }
  // alturas: agrupa linhas consecutivas iguais para menos chamadas
  var ini = 0;
  for (var i = 1; i <= n; i++) {
    if (i === n || m.alturas[i] !== m.alturas[ini]) {
      sh.setRowHeights(ini + 1, i - ini, m.alturas[ini]);
      ini = i;
    }
  }
  if (m.congelar) sh.setFrozenRows(m.congelar);
  SpreadsheetApp.flush();
}
