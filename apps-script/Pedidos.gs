/**
 * Revenda VAMAT - Pedidos.gs
 * Aba Pedidos (oculta). So o script escreve nela.
 *
 * Funcoes publicas (contrato de Config.gs):
 *   configurarPedidos()
 *   lerPedidos()                 -> Array<Pedido>
 *   marcarEntregue(id, valor)    -> true se achou o ID
 *   marcarPago(id, valor)        -> true se achou o ID
 * Interna usada pelo Formulario.gs:
 *   registrarPedido_(dados)      -> {id, linha}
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
 *   origem       String   'Formulario' | 'Manual'            (M)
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

  // Checkboxes so nas linhas com dados: caixas vazias em linhas novas contariam como
  // conteudo para getLastRow(). Linhas novas recebem a caixa em registrarPedido_.
  var ultima = sh.getLastRow();
  if (ultima >= 2) pedAplicarCheckboxes_(sh, 2, ultima - 1);

  pedGarantirRotuloPreco_(ss);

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

/** Le todas as linhas da aba Pedidos. Ver chaves no topo do arquivo. */
function lerPedidos() {
  var sh = pedAba_();
  if (!sh) return [];
  var ultima = sh.getLastRow();
  if (ultima < 2) return [];
  var rng = sh.getRange(2, 1, ultima - 1, CABECALHO_PEDIDOS.length);
  var valores = rng.getValues();
  var notas = sh.getRange(2, COL_PEDIDOS.ID, ultima - 1, 1).getNotes();
  var lista = [];
  for (var i = 0; i < valores.length; i++) {
    var r = valores[i];
    if (r[COL_PEDIDOS.ID - 1] === '' && r[COL_PEDIDOS.CLIENTE - 1] === '') continue;
    lista.push(pedLinhaParaObjeto_(r, i + 2, notas[i][0]));
  }
  return lista;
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
 * Registra um pedido. dados = {cliente, galoes, pagamento, diaEntrega (Date), origem?, alertas? (Array<String>)}
 * Gera ID, calcula vencimento e valor, Pago na hora ja nasce pago (com data).
 * Alertas viram nota na celula ID (lida por lerPedidos() em .alerta).
 * Retorna {id, linha}.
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
    var preco = precoGalao_();
    var valor = (galoes !== '' && preco !== null) ? Math.round(galoes * preco * 100) / 100 : '';
    var diaEntrega = pedDataOuNull_(dados.diaEntrega);
    var venc = pedCalcularVencimento_(diaEntrega, dados.pagamento);
    var naHora = dados.pagamento === PAGAMENTO.NA_HORA;

    var linhaValores = new Array(CABECALHO_PEDIDOS.length);
    for (var i = 0; i < linhaValores.length; i++) linhaValores[i] = '';
    var c = COL_PEDIDOS;
    linhaValores[c.ID - 1] = id;
    linhaValores[c.CRIADO_EM - 1] = new Date();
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
    linhaValores[c.ORIGEM - 1] = dados.origem || 'Formulario';

    var linha = ultima + 1;
    if (linha > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 50);
    sh.getRange(linha, 1, 1, linhaValores.length).setValues([linhaValores]);
    pedAplicarCheckboxes_(sh, linha, 1);
    if (preco === null) console.warn('Preco do galao vazio em ' + CELULA_PRECO.aba + '!' + CELULA_PRECO.a1 + '; valor do pedido ' + id + ' ficou em branco.');

    var alertas = (dados.alertas || []).filter(function (a) { return a; });
    if (alertas.length) {
      sh.getRange(linha, c.ID).setNote('ATENCAO: ' + alertas.join(' | ')).setBackground(COR.AMARELO);
    }
    SpreadsheetApp.flush();
    console.log('Pedido ' + id + ' gravado na linha ' + linha + ' (' + linhaValores[c.CLIENTE - 1] + ', ' +
      galoes + ' galoes, ' + linhaValores[c.PAGAMENTO - 1] + ')' + (alertas.length ? ' COM ALERTA: ' + alertas.join(' | ') : ''));
    return { id: id, linha: linha };
  } finally {
    lock.releaseLock();
  }
}
