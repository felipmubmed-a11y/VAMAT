/**
 * Revenda VAMAT - Fiado.gs
 * Tela "Fiado" (montada inteira pelo script; usa o renderizador do Painel.gs).
 *
 * Funcao publica: montarFiado()
 *
 * Colunas (celular): A Cliente | B Gal. | C Cobrar (link wa.me com mensagem pronta) | D Pago (caixinha)
 *                    E (oculta) ID do pedido
 * Cores: vermelho = vencido; amarelo = vence nos proximos 7 dias; branco = no prazo;
 *        verde = pago nos ultimos 7 dias (desmarcar desfaz).
 * Regua (NEGOCIO.REGUA = [8, 10, 15], vencimento dia 10):
 *   antes do vencimento -> lembrete gentil; no dia -> "vence hoje";
 *   1 a 4 dias depois -> "venceu"; 5+ dias depois (dia 15 em diante) -> segundo aviso.
 */

var FIA_JANELA_DIAS = 7;

/* ============================ Publica ============================ */

function montarFiado() {
  menuGarantirPlanilha_();
  painComTrava_(function () { fiaMontar_(menuCarregarDados_()); });
}

function fiaMontar_(dados) {
  var sh = menuGarantirAba_(ABA.FIADO);
  var linhas;
  try {
    linhas = dados.erro ? painModeloErro_('💰 FIADO', dados.erro) : fiaModelo_(dados);
  } catch (err) {
    console.error('Fiado: ' + (err && err.stack || err));
    linhas = painModeloErro_('💰 FIADO', 'Erro ao montar o fiado: ' + (err && err.message || err));
  }
  painRenderizar_(sh, linhas);
}

/* ============================ Logica pura (testada no Node) ============================ */

/**
 * Fiado em aberto por cliente (so pedidos fiado, nao pagos e JA ENTREGUES).
 * -> { chave: {galoes, valor, semValor, pedidos, vencido, vencMin} }
 */
function fiaDevePorCliente_(pedidos, hojeN) {
  var r = {};
  pedidos.forEach(function (p) {
    if (!p.fiado || p.pago || !p.entregue) return;
    var d = r[p.chave] || (r[p.chave] = { galoes: 0, valor: 0, semValor: 0, pedidos: 0, vencido: false, vencMin: null });
    d.galoes += p.galoes || 0;
    if (p.valor !== null && p.valor > 0) d.valor += p.valor; else d.semValor++;
    d.pedidos++;
    if (p.venc !== null) {
      if (p.venc < hojeN) d.vencido = true;
      if (d.vencMin === null || p.venc < d.vencMin) d.vencMin = p.venc;
    }
  });
  return r;
}

/**
 * Situacao do pedido fiado: 'verde' (pago nos ultimos 7 dias), 'vermelho' (vencido),
 * 'amarelo' (vence em ate 7 dias, inclusive hoje), 'normal' (no prazo ou sem vencimento),
 * null (fora da tela: nao e fiado, ou pago ha mais de 7 dias).
 */
function fiaClassificar_(p, hojeN) {
  if (!p.fiado) return null;
  if (p.pago) return (p.dataPago !== null && hojeN - p.dataPago <= FIA_JANELA_DIAS && hojeN - p.dataPago >= 0) ? 'verde' : null;
  if (p.venc === null) return 'normal';
  if (p.venc < hojeN) return 'vermelho';
  if (p.venc - hojeN <= FIA_JANELA_DIAS) return 'amarelo';
  return 'normal';
}

/** Etapa da regua: 'lembrete' | 'hoje' | 'venceu' | 'segundo'. */
function fiaEtapaRegua_(vencN, hojeN) {
  if (vencN === null || vencN === undefined) return 'lembrete';
  var d = hojeN - vencN;
  var segundo = NEGOCIO.REGUA[2] - NEGOCIO.DIA_VENCIMENTO; // 15 - 10 = 5 dias depois
  if (d < 0) return 'lembrete';
  if (d === 0) return 'hoje';
  if (d < segundo) return 'venceu';
  return 'segundo';
}

/** "3 galões, R$ 45,00" (ou so galoes se faltar valor) */
function fiaTextoQuanto_(t) {
  var s = painGaloes_(t.galoes);
  if (t.semValor === 0 && t.valor > 0) s += ', ' + painMoeda_(t.valor);
  return s;
}

/** Mensagem pronta (tom carinhoso, assinatura neutra, sem nome da revendedora). */
function fiaMensagem_(etapa, nome, quanto, vencN) {
  var oi = 'Oi' + (nome ? ', ' + nome : '') + '! Tudo bem? 😊\n';
  var dt = vencN !== null && vencN !== undefined ? painDdMm_(vencN) : '';
  var fim = '\nQualquer dúvida é só chamar. Agradeço muito a preferência! 💙';
  switch (etapa) {
    case 'hoje':
      return oi + 'Passando para lembrar que hoje' + (dt ? ' (' + dt + ')' : '') +
        ' é o dia do acerto dos produtos de limpeza (' + quanto + ').\n' +
        'Pode ser por Pix ou em dinheiro, como ficar melhor para você.' + fim;
    case 'venceu':
      return oi + 'Passando só para lembrar, com carinho, do acerto dos produtos de limpeza (' + quanto + ')' +
        (dt ? ', que venceu dia ' + dt : '') + '.\n' +
        'Quando puder, pode ser por Pix ou em dinheiro. Se já acertou, pode desconsiderar.' + fim;
    case 'segundo':
      return oi + 'Desculpe incomodar de novo 🙏 Ainda ficou em aberto o acerto dos produtos de limpeza (' + quanto + ')' +
        (dt ? ', do dia ' + dt : '') + '.\n' +
        'Sem problema nenhum: me conta qual dia fica bom para você, por Pix ou em dinheiro. ' +
        'Se já pagou, me avisa que eu dou baixa aqui.' + fim;
    default:
      return oi + 'Só um lembrete carinhoso: o acerto dos produtos de limpeza (' + quanto + ')' +
        (dt ? ' vence no dia ' + dt : '') + '.\n' +
        'Pode ser por Pix ou em dinheiro. Se já estiver tudo certo, pode desconsiderar.' + fim;
  }
}

/** URL wa.me com a mensagem da etapa, ou '' se nao houver numero. */
function fiaLinkCobrar_(numero, etapa, nome, quanto, vencN) {
  return painUrlWhats_(numero, fiaMensagem_(etapa, nome, quanto, vencN));
}

/** Aviso do dia conforme a regua (dia 8 / 10 / 15), ou null. */
function fiaAvisoDoDia_(hojeN) {
  var dm = painDiaDoMes_(hojeN), R = NEGOCIO.REGUA;
  if (dm === R[0]) return 'Hoje é dia ' + R[0] + ': dia do lembrete gentil para quem vence dia ' + NEGOCIO.DIA_VENCIMENTO + '. Toque em "Cobrar".';
  if (dm === R[1]) return 'Hoje é dia ' + R[1] + ': dia do vencimento. Toque em "Cobrar" para lembrar.';
  if (dm === R[2]) return 'Hoje é dia ' + R[2] + ': dia do segundo aviso para quem ainda não acertou.';
  return null;
}

/** Soma {galoes, valor, semValor} */
function fiaTotais_(lista) {
  var t = { galoes: 0, valor: 0, semValor: 0, qtd: lista.length };
  lista.forEach(function (p) {
    t.galoes += p.galoes || 0;
    if (p.valor !== null && p.valor > 0) t.valor += p.valor; else t.semValor++;
  });
  return t;
}

/** "R$ 120,00 (8 galões)" | "8 galões" | "R$ 90,00 + 2 galões sem valor" */
function fiaTextoTotal_(lista) {
  var t = fiaTotais_(lista);
  if (!t.qtd) return 'nada';
  if (t.semValor === 0) return painMoeda_(t.valor) + ' (' + painGaloes_(t.galoes) + ')';
  if (t.valor === 0) return painGaloes_(t.galoes);
  var semGal = lista.filter(function (p) { return !(p.valor !== null && p.valor > 0); })
    .reduce(function (s, p) { return s + (p.galoes || 0); }, 0);
  return painMoeda_(t.valor) + ' + ' + painGaloes_(semGal) + ' sem valor (' + painGaloes_(t.galoes) + ' no total)';
}

function fiaSituacao_(p, hojeN) {
  if (p.venc === null) return 'sem vencimento';
  var d = hojeN - p.venc;
  if (d > 0) return 'venceu há ' + d + (d === 1 ? ' dia' : ' dias');
  if (d === 0) return 'vence hoje';
  return 'faltam ' + (-d) + (d === -1 ? ' dia' : ' dias');
}

var FIA_SECOES = [
  { cls: 'vermelho', titulo: '⚠ VENCIDOS', secao: 'secaoVermelho', item: 'itemVermelho', det: 'detVermelho' },
  { cls: 'amarelo', titulo: 'VENCEM NOS PRÓXIMOS 7 DIAS', secao: 'secaoAmarelo', item: 'itemAmarelo', det: 'detAmarelo' },
  { cls: 'normal', titulo: 'NO PRAZO', secao: 'secao', item: 'item', det: 'detalhe' },
  { cls: 'verde', titulo: '✔ PAGOS NOS ÚLTIMOS 7 DIAS (desmarque se foi engano)', secao: 'secaoVerde', item: 'itemVerde', det: 'detVerde' }
];

/** Monta as linhas da aba Fiado. */
function fiaModelo_(dados) {
  var hoje = dados.hojeN, L = [];
  var itens = [];
  dados.pedidos.forEach(function (p) {
    var cls = fiaClassificar_(p, hoje);
    if (cls) itens.push({ p: p, cls: cls });
  });
  var abertos = itens.filter(function (x) { return x.cls !== 'verde'; }).map(function (x) { return x.p; });
  var vencidos = itens.filter(function (x) { return x.cls === 'vermelho'; }).map(function (x) { return x.p; });

  // totais por (cliente, vencimento) para a mensagem
  var porCobranca = {};
  abertos.forEach(function (p) {
    var k = p.chave + '|' + p.venc;
    (porCobranca[k] = porCobranca[k] || []).push(p);
  });

  L.push({ t: 'titulo', c: ['💰 FIADO EM ABERTO'] });
  L.push({ t: 'info', c: ['Total em aberto: ' + (abertos.length ? fiaTextoTotal_(abertos) : 'nada')] });
  if (vencidos.length) L.push({ t: 'infoRuim', c: ['Já venceu: ' + fiaTextoTotal_(vencidos)] });
  var aviso = abertos.length ? fiaAvisoDoDia_(hoje) : null;
  if (aviso) L.push({ t: 'infoAlerta', c: [aviso] });
  L.push({ t: 'carimbo', c: ['Atualizado em ' + dados.agoraTxt + '. Marque "Pago" quando receber.'] });

  if (!itens.length) {
    L.push({ t: 'vazio', c: ['Ninguém devendo. 🎉'] });
    return L;
  }
  L.push({ t: 'cab', c: ['Cliente', 'Gal.', 'Cobrar', 'Pago'] });

  FIA_SECOES.forEach(function (s) {
    var lista = itens.filter(function (x) { return x.cls === s.cls; }).map(function (x) { return x.p; });
    if (!lista.length) return;
    lista.sort(function (a, b) {
      var va = a.venc === null ? Infinity : a.venc, vb = b.venc === null ? Infinity : b.venc;
      if (s.cls === 'verde') { va = -(a.dataPago || 0); vb = -(b.dataPago || 0); }
      return (va - vb) || a.cliente.localeCompare(b.cliente, 'pt') || ((a.dia || 0) - (b.dia || 0));
    });
    L.push({ t: s.secao, c: [s.titulo + ' — ' + fiaTextoTotal_(lista)] });
    lista.forEach(function (p) {
      var cli = dados.clientes[p.chave] || null;
      var link = '';
      if (s.cls !== 'verde') {
        var num = cli ? painLinkWhats_(cli.whatsLink, cli.whats) : '';
        var grupo = porCobranca[p.chave + '|' + p.venc] || [p];
        var url = fiaLinkCobrar_(num, fiaEtapaRegua_(p.venc, hoje), p.cliente, fiaTextoQuanto_(fiaTotais_(grupo)), p.venc);
        link = painHyperlink_(url, 'Cobrar');
      }
      L.push({ t: s.item, c: [p.cliente || '(sem nome)', p.galoes || '?', link], check: !!p.pago, id: p.id });
      var det = [];
      if (s.cls === 'verde') {
        det.push('Pago em ' + painDdMm_(p.dataPago) + (p.venc !== null ? ' · vencia ' + painDdMm_(p.venc) : ''));
      } else {
        det.push((p.venc !== null ? 'Vence ' + painDdMm_(p.venc) + ' (' + fiaSituacao_(p, hoje) + ')' : 'Sem vencimento'));
      }
      var extra = [];
      if (p.produto) extra.push(painTextoProduto_(p));
      if (p.valor !== null && p.valor > 0) extra.push(painMoeda_(p.valor));
      if (p.entregue) extra.push('entregue ' + (p.dataEntregue !== null ? painDdMm_(p.dataEntregue) : ''));
      else extra.push('ainda não entregue' + (p.dia !== null ? ' (entrega ' + painDdMm_(p.dia) + ')' : ''));
      det.push(extra.join(' · ').trim());
      if (s.cls !== 'verde' && !(cli && painLinkWhats_(cli.whatsLink, cli.whats))) det.push('Sem WhatsApp cadastrado na aba Clientes.');
      L.push({ t: s.det, c: [det.join('\n')], borda: !p.alerta });
      if (p.alerta) L.push({ t: 'aviso', c: ['⚠ Atenção: ' + p.alerta], borda: true });
    });
  });
  return L;
}
