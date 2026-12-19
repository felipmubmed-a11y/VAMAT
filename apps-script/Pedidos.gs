/**
 * Revenda VAMAT - Pedidos.gs
 * Aba Pedidos (oculta). So o script escreve nela.
 *
 * Funcoes publicas (contrato de Config.gs):
 *   configurarPedidos()
 *   lerPedidos()                 -> Array<Pedido>
 *   marcarEntregue(id, valor)    -> true se achou o ID
 *   marcarPago(id, valor)        -> true se achou o ID
 * Internas usadas pelo Formulario.gs / Assistente.gs:
 *   registrarPedido_(dados)      -> {id, linha, criadoEm}
 *   pedAnularPedido_(id, opcoes) -> {ok, motivo?, pedido?}  apaga a linha (so pedidos do assistente, 24 h)
 *   pedLerProdutos_()            -> Array<{nome, preco|null}> da aba Listas (E/F)
 *
 * Objeto Pedido devolvido por lerPedidos() (nomes EXATOS das chaves):
 *   id           String   ex. 'P-20261219-0001'            (coluna A)
 *   criadoEm     Date|null data/hora do registro             (B)
 *   cliente      String   nome como na aba Clientes          (C)
 *   galoes       Number|null inteiro >= 1                    (D)
 *   pagamento    String   'Pago na hora' | 'Fiado'           (E)  -> compare com PAGAMENTO.NA_HORA / PAGAMENTO.FIADO
 *   diaEntrega   Date|null data sem hora                     (F)
 *   vencimento   Date|null so Fiado; dia 10 do mes seguinte  (G)
 *   valor        Number|null galoes * preco no registro      (H)
 *   entregue     Boolean                                     (I)
 *   dataEntregue Date|null                                   (J)
 *   pago         Boolean                                     (K)
 *   dataPago     Date|null                                   (L)
 *   origem       String   ORIGEM.* ('Formulario'|'Manual'|'WhatsApp') (M)
 *   produto      String   nome do produto; '' nos pedidos do Form (N) - acrescentado em lerPedidos()
 *   linha        Number   linha 1-based na aba Pedidos
 *   alerta       String   EXTRA (opcional): texto da nota da celula ID, gravada quando o
 *                         pedido entrou com problema (ex. cliente sem fiado escolheu Fiado).
 *                         '' quando nao ha problema.
 */

var PED_FORMATO_DATA_ = 'dd/MM/yyyy';
var PED_FORMATO_DATAHORA_ = 'dd/MM/yyyy HH:mm';
var PED_FORMATO_VALOR_ = '"R$" #,##0.00';
var PED_ROTULO_PRECO_ = 'Preço do galão (R$)';
var PED_ESPERA_LOCK_MS_ = 30000;

/* ===================== Logica pura (testada no Node) ===================== */

/** Vencimento do Fiado: dia NEGOCIO.DIA_VENCIMENTO do mes seguinte ao dia de entrega. null se nao for Fiado. */
function pedCalcularVencimento_(diaEntrega, pagamento) {
  if (pagamento !== PAGAMENTO.FIADO) return null;
  if (!(diaEntrega instanceof Date) || isNaN(diaEntrega.getTime())) return null;
  // new Date(ano, 12, 10) vira 10/jan do ano seguinte (dezembro -> janeiro)
  return new Date(diaEntrega.getFullYear(), diaEntrega.getMonth() + 1, NEGOCIO.DIA_VENCIMENTO);
}

/** 'P-yyyyMMdd-NNNN' */
function pedFormatarId_(data, numero) {
  var d = pedDoisDig_(data.getMonth() + 1) + pedDoisDig_(data.getDate());
  var n = String(numero);
  while (n.length < 4) n = '0' + n;
  return 'P-' + data.getFullYear() + d + '-' + n;
}

/** Proximo ID livre do dia, dado o conjunto de IDs ja existentes. */
function pedProximoId_(data, idsExistentes) {
  var prefixo = pedFormatarId_(data, 0).slice(0, 11); // 'P-yyyyMMdd-'
  var maior = 0;
  (idsExistentes || []).forEach(function (id) {
    id = String(id || '');
    if (id.indexOf(prefixo) === 0) {
      var n = parseInt(id.slice(prefixo.length), 10);
      if (!isNaN(n) && n > maior) maior = n;
    }
  });
  return pedFormatarId_(data, maior + 1);
}

/** Interpreta true/false vindo de checkbox, texto ou numero. */
function pedBool_(v) {
  if (v === true) return true;
  if (typeof v === 'string') return ['true', 'sim', 'verdadeiro', '1', 'x'].indexOf(v.trim().toLowerCase()) >= 0;
  if (typeof v === 'number') return v !== 0;
  return false;
}

function pedDoisDig_(n) { return (n < 10 ? '0' : '') + n; }

function pedDataOuNull_(v) { return (v instanceof Date && !isNaN(v.getTime())) ? v : null; }

function pedNumeroOuNull_(v) { return (typeof v === 'number' && !isNaN(v)) ? v : null; }

/** Produto da linha (coluna N); '' se a aba ainda tem 13 colunas. */
function pedProdutoDaLinha_(r) { return String(r[COL_PEDIDOS.PRODUTO - 1] == null ? '' : r[COL_PEDIDOS.PRODUTO - 1]).trim(); }

/** Preco unitario: o do produto (tabela da aba Listas) se tiver; senao o padrao (C3); senao null. */
function pedPrecoUnitario_(produto, tabela, precoPadrao) {
  var chave = formNormalizarNome_(produto);
  if (chave) {
    for (var i = 0; i < (tabela || []).length; i++) {
      if (formNormalizarNome_(tabela[i].nome) === chave && tabela[i].preco !== null) return tabela[i].preco;
    }
  }
  return precoPadrao === undefined ? null : precoPadrao;
}

var PED_JANELA_ANULAR_MS_ = 24 * 3600 * 1000;

/**
 * Por que este pedido NAO pode ser apagado pelo assistente ('' = pode).
 * carimboSeg (opcional): segundos de criadoEm vistos quando o botao foi criado; se nao bater,
 * e outro pedido que reaproveitou o mesmo ID -> 'nao_encontrado'.
 */
function pedMotivoNaoAnular_(p, carimboSeg, agora) {
  if (!p) return 'nao_encontrado';
  if (carimboSeg !== undefined && carimboSeg !== null) {
    if (!p.criadoEm || Math.abs(Math.floor(p.criadoEm.getTime() / 1000) - carimboSeg) > 2) return 'nao_encontrado';
  }
  if (p.origem !== ORIGEM.WHATSAPP && p.origem !== ORIGEM.ASSISTENTE) return 'origem';
  if (!p.criadoEm || (agora.getTime() - p.criadoEm.getTime()) > PED_JANELA_ANULAR_MS_) return 'prazo';
  if (p.entregue) return 'entregue';
  if (p.pagamento === PAGAMENTO.FIADO && p.pago) return 'pago';
  return '';
}

/** Converte uma linha (array 0-based de 13 valores) em objeto Pedido. */
function pedLinhaParaObjeto_(r, linha, nota) {
  var c = COL_PEDIDOS;
  return {
    id: String(r[c.ID - 1] || ''),
    criadoEm: pedDataOuNull_(r[c.CRIADO_EM - 1]),
    cliente: String(r[c.CLIENTE - 1] || ''),
    galoes: pedNumeroOuNull_(r[c.GALOES - 1]),
    pagamento: String(r[c.PAGAMENTO - 1] || ''),
    diaEntrega: pedDataOuNull_(r[c.DIA_ENTREGA - 1]),
    vencimento: pedDataOuNull_(r[c.VENCIMENTO - 1]),
    valor: pedNumeroOuNull_(r[c.VALOR - 1]),
    entregue: pedBool_(r[c.ENTREGUE - 1]),
    dataEntregue: pedDataOuNull_(r[c.DATA_ENTREGUE - 1]),
    pago: pedBool_(r[c.PAGO - 1]),
    dataPago: pedDataOuNull_(r[c.DATA_PAGO - 1]),
    origem: String(r[c.ORIGEM - 1] || ''),
    linha: linha,
    alerta: String(nota || '')
  };
}

/* ===================== Planilha ===================== */

function pedAba_() { return aba_(ABA.PEDIDOS); }

/** Cria/ajusta a aba Pedidos (oculta) e o rotulo do preco na aba Listas. Idempotente. */
function configurarPedidos() {
  var ss = planilha_();
  var sh = ss.getSheetByName(ABA.PEDIDOS);
  if (!sh) {
    sh = ss.insertSheet(ABA.PEDIDOS);
    console.log('Aba "' + ABA.PEDIDOS + '" criada.');
  }
  var nCol = CABECALHO_PEDIDOS.length;
  if (sh.getMaxColumns() < nCol) sh.insertColumnsAfter(sh.getMaxColumns(), nCol - sh.getMaxColumns());

  sh.getRange(1, 1, 1, nCol).setValues([CABECALHO_PEDIDOS])
    .setBackground(COR.CABECALHO_FUNDO).setFontColor(COR.CABECALHO_TEXTO).setFontWeight('bold');
  sh.setFrozenRows(1);

  var linhas = Math.max(sh.getMaxRows() - 1, 1);
  var c = COL_PEDIDOS;
  sh.getRange(2, c.ID, linhas, 1).setNumberFormat('@');
  sh.getRange(2, c.CRIADO_EM, linhas, 1).setNumberFormat(PED_FORMATO_DATAHORA_);
  sh.getRange(2, c.GALOES, linhas, 1).setNumberFormat('0');
  [c.DIA_ENTREGA, c.VENCIMENTO, c.DATA_ENTREGUE, c.DATA_PAGO].forEach(function (col) {
    sh.getRange(2, col, linhas, 1).setNumberFormat(PED_FORMATO_DATA_);
  });
  sh.getRange(2, c.VALOR, linhas, 1).setNumberFormat(PED_FORMATO_VALOR_);
  sh.getRange(2, c.PRODUTO, linhas, 1).setNumberFormat('@');

  // Checkboxes so nas linhas com dados: caixas vazias em linhas novas contariam como
  // conteudo para getLastRow(). Linhas novas recebem a caixa em registrarPedido_.
  var ultima = sh.getLastRow();
  if (ultima >= 2) pedAplicarCheckboxes_(sh, 2, ultima - 1);

  pedGarantirRotuloPreco_(ss);
  pedGarantirTabelaProdutos_(ss);

  try {
    if (!sh.isSheetHidden()) sh.hideSheet();
  } catch (err) {
    console.warn('Nao consegui ocultar a aba Pedidos (talvez seja a unica visivel): ' + err);
  }
  return sh;
}

function pedAplicarCheckboxes_(sh, linhaIni, qtd) {
  var regra = SpreadsheetApp.newDataValidation().requireCheckbox().build();
  sh.getRange(linhaIni, COL_PEDIDOS.ENTREGUE, qtd, 1).setDataValidation(regra);
  sh.getRange(linhaIni, COL_PEDIDOS.PAGO, qtd, 1).setDataValidation(regra);
}

/** Rotulo em Listas!C2; nao mexe em um preco ja digitado em C3. */
function pedGarantirRotuloPreco_(ss) {
  var sh = ss.getSheetByName(CELULA_PRECO.aba);
  if (!sh) {
    sh = ss.insertSheet(CELULA_PRECO.aba);
    console.log('Aba "' + CELULA_PRECO.aba + '" criada para guardar o preco do galao.');
  }
  sh.getRange(CELULA_PRECO.rotuloA1).setValue(PED_ROTULO_PRECO_).setFontWeight('bold');
  var preco = sh.getRange(CELULA_PRECO.a1);
  preco.setNumberFormat(PED_FORMATO_VALOR_);
  if (preco.getValue() === '') preco.setNote('Digite aqui o preco de 1 galao. Ex.: 25');
}

/** Rotulos da tabela de produtos (Listas E2/F2). Nao cria produtos. */
function pedGarantirTabelaProdutos_(ss) {
  var T = TABELA_PRODUTOS;
  var sh = ss.getSheetByName(T.aba) || ss.insertSheet(T.aba);
  var rot = sh.getRange(T.linhaRotulo, T.colNome, 1, 2);
  var atuais = rot.getValues()[0];
  if (atuais[0] === '' || atuais[1] === '') rot.setValues([[atuais[0] || T.rotulos[0], atuais[1] || T.rotulos[1]]]);
  rot.setFontWeight('bold');
  var linhas = Math.max(sh.getMaxRows() - T.linhaIni + 1, 1);
  sh.getRange(T.linhaIni, T.colPreco, linhas, 1).setNumberFormat(PED_FORMATO_VALOR_);
  var primeiro = sh.getRange(T.linhaIni, T.colNome);
  if (primeiro.getValue() === '') sh.getRange(T.linhaRotulo, T.colNome).setNote('Escreva os produtos daqui para baixo (ex.: Água sanitária) e o preço ao lado. Sem preço, vale o preço do galão (C3).');
}

/** Produtos da aba Listas (E/F): [{nome, preco|null}], sem vazios nem repetidos. */
function pedLerProdutos_() {
  var T = TABELA_PRODUTOS;
  var sh = aba_(T.aba);
  if (!sh) return [];
  var ultima = sh.getLastRow();
  if (ultima < T.linhaIni || sh.getMaxColumns() < T.colPreco) return [];
  var vals = sh.getRange(T.linhaIni, T.colNome, ultima - T.linhaIni + 1, 2).getValues();
  var vistos = {}, lista = [];
  vals.forEach(function (r) {
    var nome = String(r[0] == null ? '' : r[0]).replace(/\s+/g, ' ').trim();
    var k = formNormalizarNome_(nome);
    if (!k || vistos[k]) return;
    vistos[k] = true;
    lista.push({ nome: nome, preco: precoDeValor_(r[1]) });
  });
  return lista;
}

/** Le todas as linhas da aba Pedidos. Ver chaves no topo do arquivo. */
function lerPedidos() {
  var sh = pedAba_();
  if (!sh) return [];
  var ultima = sh.getLastRow();
  if (ultima < 2) return [];
  // aba instalada antes da coluna Produto pode ter so 13 colunas
  var largura = Math.min(CABECALHO_PEDIDOS.length, sh.getMaxColumns());
  var rng = sh.getRange(2, 1, ultima - 1, largura);
  var valores = rng.getValues();
  var notas = sh.getRange(2, COL_PEDIDOS.ID, ultima - 1, 1).getNotes();
  var lista = [];
  for (var i = 0; i < valores.length; i++) {
    var r = valores[i];
    if (r[COL_PEDIDOS.ID - 1] === '' && r[COL_PEDIDOS.CLIENTE - 1] === '') continue;
    var p = pedLinhaParaObjeto_(r, i + 2, notas[i][0]);
    p.produto = pedProdutoDaLinha_(r);
    lista.push(p);
  }
  return lista;
}

/**
 * Apaga a linha do pedido (Desfazer do assistente), com a trava do script.
 * opcoes = {carimboSeg?, simular?}. Regras em pedMotivoNaoAnular_: so origem WhatsApp/Assistente,
 * criado ha no maximo 24 h, nao entregue e (se fiado) nao pago.
 * -> {ok:true, pedido} | {ok:false, motivo: 'nao_encontrado'|'origem'|'prazo'|'entregue'|'pago'}
 */
function pedAnularPedido_(id, opcoes) {
  opcoes = opcoes || {};
  id = String(id || '').trim();
  if (!id) return { ok: false, motivo: 'nao_encontrado' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(PED_ESPERA_LOCK_MS_)) throw new Error('Planilha ocupada; nao foi possivel desfazer o pedido ' + id + '.');
  try {
    var sh = pedAba_();
    if (!sh || sh.getLastRow() < 2) return { ok: false, motivo: 'nao_encontrado' };
    var linha = pedAcharLinha_(sh, id);
    if (!linha) return { ok: false, motivo: 'nao_encontrado' };
    var largura = Math.min(CABECALHO_PEDIDOS.length, sh.getMaxColumns());
    var r = sh.getRange(linha, 1, 1, largura).getValues()[0];
    var p = pedLinhaParaObjeto_(r, linha, sh.getRange(linha, COL_PEDIDOS.ID).getNote());
    p.produto = pedProdutoDaLinha_(r);
    var motivo = pedMotivoNaoAnular_(p, opcoes.carimboSeg, new Date());
    if (motivo) return { ok: false, motivo: motivo, pedido: p };
    if (!opcoes.simular) {
      // nao da para apagar a ultima linha nao congelada: garante uma sobrando
      if (sh.getMaxRows() <= Math.max(sh.getFrozenRows(), 1) + 1) sh.insertRowsAfter(sh.getMaxRows(), 1);
      sh.deleteRow(linha);
      SpreadsheetApp.flush();
      console.log('Pedido ' + id + ' desfeito (linha ' + linha + ' apagada): ' + p.cliente + ', ' + p.galoes + ' ' + (p.produto || 'galoes'));
    }
    return { ok: true, pedido: p };
  } finally {
    lock.releaseLock();
  }
}

function marcarEntregue(id, valor) {
  return pedMarcar_(id, valor, COL_PEDIDOS.ENTREGUE, COL_PEDIDOS.DATA_ENTREGUE);
}

function marcarPago(id, valor) {
  return pedMarcar_(id, valor, COL_PEDIDOS.PAGO, COL_PEDIDOS.DATA_PAGO);
}

/**
 * Grava o booleano e a data (hoje_()) ou limpa a data se false.
 * Se ja estava true com data, mantem a data original (evita reescrever em edicoes repetidas).
 */
function pedMarcar_(id, valor, colBool, colData) {
  id = String(id || '').trim();
  if (!id) return false;
  var marcar = pedBool_(valor);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(PED_ESPERA_LOCK_MS_)) {
    throw new Error('Planilha ocupada; nao foi possivel marcar o pedido ' + id + '. Tente de novo.');
  }
  try {
    var sh = pedAba_();
    if (!sh || sh.getLastRow() < 2) return false;
    var linha = pedAcharLinha_(sh, id);
    if (!linha) {
      console.warn('Pedido ' + id + ' nao encontrado na aba Pedidos.');
      return false;
    }
    var celBool = sh.getRange(linha, colBool);
    var celData = sh.getRange(linha, colData);
    if (marcar) {
      var jaEstava = pedBool_(celBool.getValue()) && celData.getValue() instanceof Date;
      celBool.setValue(true);
      if (!jaEstava) celData.setValue(hoje_());
    } else {
      celBool.setValue(false);
      celData.clearContent();
    }
    SpreadsheetApp.flush();
    return true;
  } finally {
    lock.releaseLock();
  }
}

function pedAcharLinha_(sh, id) {
  var ids = sh.getRange(2, COL_PEDIDOS.ID, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === id) return i + 2;
  }
  return 0;
}

/**
 * Registra um pedido. dados = {cliente, galoes, pagamento, diaEntrega (Date), origem?, produto?, alertas? (Array<String>)}
 * Gera ID, calcula vencimento e valor (galoes x preco do produto; sem preco do produto, preco do galao C3),
 * Pago na hora ja nasce pago (com data). Alertas viram nota na celula ID (lida por lerPedidos() em .alerta).
 * Retorna {id, linha, criadoEm}.
 */
function registrarPedido_(dados) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(PED_ESPERA_LOCK_MS_)) {
    throw new Error('Planilha ocupada por mais de 30 s; pedido NAO gravado: ' + JSON.stringify(dados) +
      '. A resposta continua guardada no Formulario.');
  }
  try {
    var sh = pedAba_();
    if (!sh || sh.getLastColumn() < CABECALHO_PEDIDOS.length) sh = configurarPedidos();

    var hoje = hoje_();
    var ultima = sh.getLastRow();
    var ids = ultima >= 2 ? sh.getRange(2, COL_PEDIDOS.ID, ultima - 1, 1).getValues().map(function (r) { return r[0]; }) : [];
    var id = pedProximoId_(hoje, ids);

    var galoes = (typeof dados.galoes === 'number' && dados.galoes >= 1) ? dados.galoes : '';
    var produto = String(dados.produto || '').trim();
    var preco = pedPrecoUnitario_(produto, produto ? pedLerProdutos_() : [], precoGalao_());
    var valor = (galoes !== '' && preco !== null) ? Math.round(galoes * preco * 100) / 100 : '';
    var diaEntrega = pedDataOuNull_(dados.diaEntrega);
    var venc = pedCalcularVencimento_(diaEntrega, dados.pagamento);
    var naHora = dados.pagamento === PAGAMENTO.NA_HORA;

    var linhaValores = new Array(CABECALHO_PEDIDOS.length);
    for (var i = 0; i < linhaValores.length; i++) linhaValores[i] = '';
    var c = COL_PEDIDOS;
    linhaValores[c.ID - 1] = id;
    var criadoEm = new Date();
    linhaValores[c.CRIADO_EM - 1] = criadoEm;
    linhaValores[c.CLIENTE - 1] = dados.cliente || '';
    linhaValores[c.GALOES - 1] = galoes;
    linhaValores[c.PAGAMENTO - 1] = dados.pagamento || '';
    linhaValores[c.DIA_ENTREGA - 1] = diaEntrega || '';
    linhaValores[c.VENCIMENTO - 1] = venc || '';
    linhaValores[c.VALOR - 1] = valor;
    linhaValores[c.ENTREGUE - 1] = false;
    linhaValores[c.DATA_ENTREGUE - 1] = '';
    linhaValores[c.PAGO - 1] = naHora;
    linhaValores[c.DATA_PAGO - 1] = naHora ? hoje : '';
    linhaValores[c.ORIGEM - 1] = dados.origem || ORIGEM.FORMULARIO;
    linhaValores[c.PRODUTO - 1] = produto;

    var linha = ultima + 1;
    if (linha > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 50);
    sh.getRange(linha, 1, 1, linhaValores.length).setValues([linhaValores]);
    pedAplicarCheckboxes_(sh, linha, 1);
    if (preco === null) console.warn('Preco vazio (produto e ' + CELULA_PRECO.aba + '!' + CELULA_PRECO.a1 + '); valor do pedido ' + id + ' ficou em branco.');

    var alertas = (dados.alertas || []).filter(function (a) { return a; });
    if (alertas.length) {
      sh.getRange(linha, c.ID).setNote('ATENCAO: ' + alertas.join(' | ')).setBackground(COR.AMARELO);
    }
    SpreadsheetApp.flush();
    console.log('Pedido ' + id + ' gravado na linha ' + linha + ' (' + linhaValores[c.CLIENTE - 1] + ', ' +
      galoes + ' galoes, ' + linhaValores[c.PAGAMENTO - 1] + ')' + (alertas.length ? ' COM ALERTA: ' + alertas.join(' | ') : ''));
    return { id: id, linha: linha, criadoEm: criadoEm };
  } finally {
    lock.releaseLock();
  }
}
