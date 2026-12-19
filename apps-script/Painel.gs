/**
 * Revenda VAMAT - Painel.gs
 * Tela "Painel do Dia" (montada inteira pelo script; sem formulas, exceto HYPERLINK do WhatsApp).
 *
 * Funcao publica: montarPainelDoDia()
 *
 * Layout pensado para o app Google Planilhas no celular (4 colunas visiveis, ~370 px):
 *   A Cliente (nome / texto mesclado A:D nas linhas de detalhe)
 *   B Gal.    (galoes)
 *   C Zap     (link wa.me, formula HYPERLINK)
 *   D Entregue (caixinha; unica coluna sem protecao)
 *   E (oculta) ID do pedido -> lida por aoEditar(e)
 * O renderizador (painRenderizar_) e o modelo de linhas tambem sao usados pela aba Fiado.
 */

var PAIN_COL = { NOME: 1, GALOES: 2, LINK: 3, CHECK: 4, ID: 5, TOTAL: 5 };
var PAIN_LARGURAS = [175, 50, 70, 75];   // px de A..D (E fica oculta)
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
  secaoVerde:   { bg: '#2E7D32', cor: '#FFFFFF', negrito: true, tam: 13, merge: true }
};

/* ============================ Publica ============================ */

function montarPainelDoDia() {
  menuGarantirPlanilha_();
  painComTrava_(function () { painMontar_(menuCarregarDados_()); });
}

/** Monta a aba com os dados ja carregados (sem trava; quem chama segura a trava). */
function painMontar_(dados) {
  var sh = menuGarantirAba_(ABA.PAINEL);
  var linhas;
  try {
    linhas = dados.erro ? painModeloErro_('🚚 PAINEL DO DIA', dados.erro) : painModelo_(dados);
  } catch (err) {
    console.error('Painel: ' + (err && err.stack || err));
    linhas = painModeloErro_('🚚 PAINEL DO DIA', 'Erro ao montar o painel: ' + (err && err.message || err));
  }
  painRenderizar_(sh, linhas);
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

/** Monta as linhas do Painel do Dia. dados = {pedidos (normalizados), clientes, hojeN, agoraTxt} */
function painModelo_(dados) {
  var hoje = dados.hojeN, cap = NEGOCIO.CAPACIDADE_CARRO;
  var esc = painEscolherDia_(dados.pedidos, hoje, NEGOCIO.DIAS_ENTREGA);
  var deve = fiaDevePorCliente_(dados.pedidos, hoje);
  var L = [];

  var titulo = esc.dia === null ? 'ENTREGAS'
    : (esc.ehHoje ? 'HOJE — ' : 'ENTREGAS DE ') + painNomeDia_(esc.dia).toUpperCase();
  L.push({ t: 'titulo', c: ['🚚 ' + titulo] });

  var galAtras = painSomaGaloes_(esc.atrasados);
  var carga = painResumoCarga_(galAtras + painSomaGaloes_(esc.doDia), cap);
  var txtCarga = carga.texto;
  if (galAtras > 0) txtCarga += ' (inclui ' + painGaloes_(galAtras) + (galAtras === 1 ? ' atrasado)' : ' atrasados)');
  var nada = !esc.atrasados.length && !esc.doDia.length && !esc.semDia.length;
  if (!nada) L.push({ t: carga.excede ? 'infoAlerta' : 'info', c: [txtCarga] });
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
      L.push({ t: 'secao', c: [(esc.ehHoje ? 'Hoje, ' : 'Entregas de ') + painNomeDia_(esc.dia) + ' — ' + painGaloes_(painSomaGaloes_(esc.doDia))] });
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

  if (esc.depois) {
    L.push({ t: 'carimbo', c: ['Depois: ' + painNomeDia_(esc.depois.dia) + ' — ' + esc.depois.qtd +
      (esc.depois.qtd === 1 ? ' pedido, ' : ' pedidos, ') + painGaloes_(esc.depois.galoes) + '.'] });
  }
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
  var pag;
  if (p.fiado) pag = 'Fiado (não cobrar agora)' + (p.venc !== null ? ' — vence ' + painDdMm_(p.venc) : '');
  else if (p.pagamento === PAGAMENTO.NA_HORA) pag = (p.entregue ? 'Pago na hora ✔' : 'Pago na hora — receber na entrega (Pix ou dinheiro)');
  else if (p.pagamento) pag = p.pagamento + (p.pago ? ' ✔' : ' — receber na entrega');
  else pag = 'Pagamento não informado';
  if (p.valor !== null && p.valor > 0) pag += ' · ' + painMoeda_(p.valor);
  linhas.push((receber ? receber + ' · ' : '') + pag);
  if (cli && String(cli.obs || '').trim()) linhas.push('Obs.: ' + String(cli.obs).trim());
  return linhas.join('\n');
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

/** Converte linhas do modelo em matrizes para gravar em lote (puro; testado). */
function painMatrizes_(linhas) {
  var L = PAIN_COL.TOTAL, larguraTotal = PAIN_LARGURAS.reduce(function (s, x) { return s + x; }, 0);
  var m = { valores: [], fundos: [], cores: [], pesos: [], tamanhos: [], alinh: [], checks: [], merges: [], alturas: [], bordas: [] };
  linhas.forEach(function (l, i) {
    var e = PAIN_ESTILO[l.t] || PAIN_ESTILO.detalhe;
    var c = (l.c || []).slice(0, 3);
    while (c.length < L) c.push('');
    if (l.check !== undefined) c[PAIN_COL.CHECK - 1] = !!l.check;
    c[PAIN_COL.ID - 1] = l.id || '';
    var rep = function (v) { var a = []; for (var k = 0; k < L; k++) a.push(v); return a; };
    m.valores.push(c);
    m.fundos.push(rep(e.bg));
    m.cores.push(rep(e.cor));
    m.pesos.push(rep(e.negrito ? 'bold' : 'normal'));
    m.tamanhos.push(rep(e.tam));
    m.alinh.push(e.merge ? rep('left') : ['left', 'center', 'center', 'center', 'left']);
    m.checks.push(l.check !== undefined);
    if (e.merge) m.merges.push(i + 1);
    if (l.borda) m.bordas.push(i + 1);
    m.alturas.push(painEstimarAltura_(String(c[0]), e.tam, e.merge ? larguraTotal : PAIN_LARGURAS[0]) + (l.t === 'titulo' ? 8 : 0));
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

/** Limpa a aba e ajusta linhas/colunas. */
function painPrepararAba_(sh, n) {
  var L = PAIN_COL.TOTAL;
  var maxC = sh.getMaxColumns();
  if (maxC < L) sh.insertColumnsAfter(maxC, L - maxC);
  else if (maxC > L) sh.deleteColumns(L + 1, maxC - L);
  var tudo = sh.getRange(1, 1, sh.getMaxRows(), L);
  tudo.breakApart();
  tudo.clearDataValidations();
  sh.clear();
  var alvo = n + 3, maxR = sh.getMaxRows();
  if (maxR < alvo) sh.insertRowsAfter(maxR, alvo - maxR);
  else if (maxR > alvo) sh.deleteRows(alvo + 1, maxR - alvo);
  sh.setRowHeights(1, alvo, 24);
  PAIN_LARGURAS.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  sh.showColumns(1, PAIN_COL.CHECK);
  sh.hideColumns(PAIN_COL.ID);
  sh.setHiddenGridlines(true);
  if (sh.getFrozenRows()) sh.setFrozenRows(0);
  if (sh.getFrozenColumns()) sh.setFrozenColumns(0);
}

/** Grava as linhas do modelo na aba, em lote. */
function painRenderizar_(sh, linhas) {
  if (!linhas.length) linhas = [{ t: 'vazio', c: [''] }];
  var n = linhas.length, L = PAIN_COL.TOTAL;
  var m = painMatrizes_(linhas);
  painPrepararAba_(sh, n);
  var rg = sh.getRange(1, 1, n, L);
  rg.setValues(m.valores);
  rg.setBackgrounds(m.fundos);
  rg.setFontColors(m.cores);
  rg.setFontWeights(m.pesos);
  rg.setFontSizes(m.tamanhos);
  rg.setHorizontalAlignments(m.alinh);
  rg.setVerticalAlignment('middle');
  rg.setWrap(true);
  sh.getRange(1, PAIN_COL.ID, n, 1).setFontSize(8).setFontColor('#999999');

  var regra = SpreadsheetApp.newDataValidation().requireCheckbox().setAllowInvalid(false).build();
  sh.getRange(1, PAIN_COL.CHECK, n, 1).setDataValidations(m.checks.map(function (tem) { return [tem ? regra : null]; }));

  m.merges.forEach(function (r) { sh.getRange(r, 1, 1, PAIN_COL.CHECK).merge(); });
  if (m.bordas.length) {
    sh.getRangeList(m.bordas.map(function (r) { return 'A' + r + ':D' + r; }))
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
  SpreadsheetApp.flush();
}
