/**
 * Revenda VAMAT - Migracao.gs
 * Leva uma planilha criada a partir do .xlsx ANTIGO para o layout NOVO (v2).
 *
 * Funcao publica:
 *   atualizarPlanilhaV2()  rode uma vez pelo editor do Apps Script (Executar). Idempotente.
 *
 * O que faz:
 *   1. Le o cabecalho da aba Clientes e detecta o layout (novo / antigo-ou-outra-ordem / vazio).
 *      Se nao for o novo, duplica a aba como "Clientes (backup AAAA-MM-DD HHmm)" (oculta) ANTES de mexer.
 *   2. Remapeia TODAS as linhas com dados por nome de cabecalho para a ordem de COL_CLIENTES.
 *      Coluna desconhecida com dados nao se perde: vai para K, L, ... com o cabecalho original.
 *      Se ja for o layout novo, os dados nao sao tocados: so reaplica formatacao/validacoes.
 *   3. Reescreve a aba "Comece aqui" (so orientacao) e garante A1/A2 da aba Listas.
 *   4. Atualiza o Form e as telas (se existirem) e reaplica a protecao das telas.
 */

var MIG_LINHAS_MIN_ = 500;         // formatacao/validacao/formula ate esta linha (ou mais, se houver mais dados)
var MIG_DESC_PROTECAO_ = 'Revenda VAMAT (v2): ';
var MIG_BORDA_ = '#C9D6DF';

/** Cabecalhos do layout novo, na ordem de COL_CLIENTES (A..J). */
var MIG_CABECALHOS_ = ['Nome (sem repetir)', 'Bairro (escolha da lista)', 'WhatsApp (com DDD)',
  'Pode comprar fiado?', 'Como recebe', 'Endereço (rua e número)', 'Ponto de referência', 'Tipo',
  'Observações', 'WhatsApp link'];

/** Larguras (unidades do Excel, como no .xlsx) A..J. */
var MIG_LARGURAS_ = [18, 16, 17, 13, 16, 30, 28, 12, 32, 16];

/** Notas dos cabecalhos (A1, B1, C1, E1). */
var MIG_NOTAS_ = {
  1: 'Cada nome só uma vez. Duas Marias? Escreva "Maria (Centro)" e "Maria (Vila)". Nome repetido fica vermelho.',
  2: 'Toque na setinha e escolha. Bairro novo? Escreva ele na aba "Listas".',
  3: 'Com DDD. Ex.: (24) 99999-1234',
  5: 'Cliente nova: ponto de encontro. Cliente conhecida: em casa.'
};

/** Cabecalho normalizado -> chave de COL_CLIENTES (aceita os nomes antigos e os novos). */
var MIG_SINONIMOS_ = {
  'nome': 'NOME', 'nome do cliente': 'NOME', 'cliente': 'NOME',
  'bairro': 'BAIRRO',
  'whatsapp': 'WHATSAPP', 'whats': 'WHATSAPP', 'zap': 'WHATSAPP', 'telefone': 'WHATSAPP', 'celular': 'WHATSAPP',
  'pode comprar fiado': 'PODE_FIADO', 'fiado': 'PODE_FIADO',
  'como recebe': 'COMO_RECEBE',
  'endereco': 'ENDERECO',
  'ponto de referencia': 'REFERENCIA', 'referencia': 'REFERENCIA',
  'tipo': 'TIPO',
  'observacoes': 'OBS', 'observacao': 'OBS', 'obs': 'OBS',
  'whatsapp link': 'WHATSAPP_LINK'
};

/* ============================ Publica ============================ */

function atualizarPlanilhaV2() {
  garantirPlanilha_();
  var ss = planilha_();
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(30000)) throw new Error('Planilha ocupada; tente de novo em instantes.');
  var r;
  try {
    r = migExecutar_(ss);
  } finally {
    trava.releaseLock(); // solta antes de Form/telas (atualizarTelas pega a mesma trava)
  }

  var avisos = [];
  if (typeof atualizarListaClientesNoForm === 'function') {
    try { atualizarListaClientesNoForm(); } catch (err) { avisos.push('Form: ' + err); }
  }
  if (typeof atualizarTelas === 'function') {
    try { atualizarTelas(); } catch (err) { avisos.push('Telas: ' + err); }
  }
  if (typeof menuProtegerTelas_ === 'function') {
    try { menuProtegerTelas_(); } catch (err) { avisos.push('Proteção das telas: ' + err); }
  }

  var resumo = 'Layout encontrado: ' + r.layout + '; Clientes migrados: ' + r.clientes +
    '; backup: ' + (r.backup || 'não precisou (já estava no layout novo)') +
    (r.extras.length ? '; colunas extras preservadas: ' + r.extras.join(', ') : '') +
    (r.listas.length ? '; Listas: ' + r.listas.join(' ') : '') +
    (avisos.length ? '; AVISOS: ' + avisos.join(' | ') : '');
  console.log(resumo);
  try { ss.toast(resumo, 'Revenda - atualização v2', 10); } catch (err) { /* sem UI */ }
  return resumo;
}

/* ============================ Orquestracao ============================ */

/** Faz todo o trabalho na planilha (com a trava segura). -> {layout, clientes, backup, extras, listas} */
function migExecutar_(ss) {
  var sh = ss.getSheetByName(ABA.CLIENTES);
  var lido = sh ? migLerClientes_(sh) : { cabecalho: [], linhas: [] };
  var det = migDetectarLayout_(lido.cabecalho, lido.linhas.length);
  if (det.layout === 'desconhecido') {
    throw new Error('Não reconheci o cabeçalho da aba Clientes (não achei a coluna "Nome"). Nada foi alterado. ' +
      'Cabeçalho lido: ' + lido.cabecalho.join(' | '));
  }

  var backup = '';
  if (sh && det.layout !== 'novo' && (sh.getLastRow() > 0 || sh.getLastColumn() > 0)) {
    backup = migFazerBackup_(ss, sh);
  }
  if (!sh) sh = ss.insertSheet(ABA.CLIENTES);

  var listas = migGarantirListas_(ss);

  var clientes, extras = [];
  if (det.layout === 'novo') {
    clientes = lido.linhas.filter(function (l) { return String(l[COL_CLIENTES.NOME - 1] || '').trim() !== ''; }).length;
    migFormatarClientes_(ss, sh, Math.max(MIG_LINHAS_MIN_, sh.getLastRow()), 0);
  } else {
    var m = migRemapear_(lido.cabecalho, lido.linhas, det.mapa);
    extras = m.extrasCabecalho;
    migReescreverClientes_(ss, sh, m);
    clientes = m.linhas.filter(function (l) { return String(l[COL_CLIENTES.NOME - 1] || '').trim() !== ''; }).length;
    migConferir_(sh, lido.linhas, m);
  }

  var comece = ss.getSheetByName(ABA.COMECE) || ss.insertSheet(ABA.COMECE);
  migReescreverComece_(comece);
  SpreadsheetApp.flush();
  return { layout: det.layout, clientes: clientes, backup: backup, extras: extras, listas: listas };
}

/* ============================ Leitura / deteccao (puras quando possivel) ============================ */

/** -> {cabecalho: [texto], linhas: [[valor]]} so linhas com algum dado (ordem preservada). */
function migLerClientes_(sh) {
  var nl = sh.getLastRow(), nc = sh.getLastColumn();
  if (nl < 1 || nc < 1) return { cabecalho: [], linhas: [] };
  var vals = sh.getRange(1, 1, nl, nc).getValues();
  var cab = vals[0].map(function (v) { return String(v === null || v === undefined ? '' : v).trim(); });
  var linhas = vals.slice(1).filter(migLinhaTemDado_);
  return { cabecalho: cab, linhas: linhas };
}

function migLinhaTemDado_(l) {
  for (var i = 0; i < l.length; i++) if (!migVazio_(l[i])) return true;
  return false;
}

function migVazio_(v) { return v === null || v === undefined || String(v).trim() === ''; }

/** "Endereço (rua e número)" -> "endereco"; "Pode comprar fiado?" -> "pode comprar fiado". */
function migNormalizarCab_(s) {
  return String(s || '')
    .replace(/\([^)]*\)/g, ' ')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Puro. -> {layout: 'novo'|'antigo'|'vazio'|'desconhecido', mapa: [chave COL_CLIENTES | null por coluna]}
 * 'novo' = A..I exatamente na ordem nova. 'antigo' = qualquer outra ordem com coluna Nome reconhecida.
 */
function migDetectarLayout_(cabecalho, nLinhasDados) {
  var norm = cabecalho.map(migNormalizarCab_);
  var esperado = MIG_CABECALHOS_.slice(0, 9).map(migNormalizarCab_);
  var ehNovo = esperado.every(function (e, i) { return norm[i] === e; });
  var usados = {};
  var mapa = norm.map(function (n) {
    var k = MIG_SINONIMOS_[n] || null;
    if (k && usados[k]) k = null; // cabecalho repetido: a segunda vira coluna extra
    if (k) usados[k] = true;
    return k;
  });
  if (ehNovo) return { layout: 'novo', mapa: mapa };
  var temCab = norm.some(function (n) { return n !== ''; });
  if (!temCab && !nLinhasDados) return { layout: 'vazio', mapa: mapa };
  if (!usados.NOME) return { layout: 'desconhecido', mapa: mapa };
  return { layout: 'antigo', mapa: mapa };
}

/**
 * Puro. Remapeia as linhas para A..I da ordem nova; colunas sem destino e com dado viram extras (K, L, ...).
 * A coluna "WhatsApp link" antiga e descartada (e derivada; a formula nova recalcula).
 * -> {linhas: [[9 + extras]], extrasCabecalho: [texto], descartadas: [indice de coluna]}
 */
function migRemapear_(cabecalho, linhas, mapa) {
  var nc = Math.max(cabecalho.length, linhas.reduce(function (m, l) { return Math.max(m, l.length); }, 0));
  var extrasIdx = [], extrasCab = [], descartadas = [];
  for (var c = 0; c < nc; c++) {
    var k = mapa[c] || null;
    if (k === 'WHATSAPP_LINK') { descartadas.push(c); continue; }
    if (k) continue;
    var temDado = linhas.some(function (l) { return !migVazio_(l[c]); });
    if (!temDado) continue;
    extrasIdx.push(c);
    extrasCab.push(cabecalho[c] ? cabecalho[c] + ' (antiga)' : 'Coluna ' + migLetra_(c + 1) + ' (antiga)');
  }
  var saida = linhas.map(function (l) {
    var nova = [];
    for (var i = 0; i < 9; i++) nova.push('');
    for (var c2 = 0; c2 < nc; c2++) {
      var key = mapa[c2];
      if (!key || key === 'WHATSAPP_LINK') continue;
      var v = l[c2];
      if (v === null || v === undefined) v = '';
      if (key === 'WHATSAPP' && typeof v === 'number') v = String(v); // coluna C e texto
      nova[COL_CLIENTES[key] - 1] = v;
    }
    extrasIdx.forEach(function (c3) { var v2 = l[c3]; nova.push(v2 === null || v2 === undefined ? '' : v2); });
    return nova;
  }).filter(migLinhaTemDado_); // linha que so tinha o link antigo nao vira linha vazia
  return { linhas: saida, extrasCabecalho: extrasCab, descartadas: descartadas };
}

function migLetra_(n) {
  var s = '';
  while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/* ============================ Backup ============================ */

function migNomeBackup_(ss) {
  var base = ABA.CLIENTES + ' (backup ' + Utilities.formatDate(new Date(), NEGOCIO.FUSO, 'yyyy-MM-dd HHmm') + ')';
  var nome = base, i = 2;
  while (ss.getSheetByName(nome)) nome = base + ' ' + (i++);
  return nome;
}

function migFazerBackup_(ss, sh) {
  var nome = migNomeBackup_(ss);
  var copia = sh.copyTo(ss);
  copia.setName(nome);
  copia.hideSheet();
  return nome;
}

/* ============================ Aba Clientes ============================ */

/** Limpa tudo (dados ja lidos e com backup) e grava no layout novo. */
function migReescreverClientes_(ss, sh, m) {
  var nDados = m.linhas.length;
  var nExtras = m.extrasCabecalho.length;
  var n = Math.max(MIG_LINHAS_MIN_, nDados + 1);
  migGarantirTamanho_(sh, n, 10 + nExtras);
  migLimparAba_(sh);
  // coluna C como texto ANTES de gravar (senao "24999991234" vira numero)
  sh.getRange(2, COL_CLIENTES.WHATSAPP, n - 1, 1).setNumberFormat('@');
  if (nDados) {
    var base = m.linhas.map(function (l) { return l.slice(0, 9); });
    sh.getRange(2, 1, nDados, 9).setValues(base);
    if (nExtras) {
      sh.getRange(2, 11, nDados, nExtras).setValues(m.linhas.map(function (l) { return l.slice(9); }));
    }
  }
  if (nExtras) {
    sh.getRange(1, 11, 1, nExtras).setValues([m.extrasCabecalho])
      .setFontFamily('Arial').setFontWeight('bold').setWrap(true);
    for (var e = 0; e < nExtras; e++) sh.setColumnWidth(11 + e, migPx_(20));
  }
  migFormatarClientes_(ss, sh, n, nExtras);
}

/** Desfaz o visual anterior: conteudo/formatos, notas, validacoes, regras condicionais, filtro, listras, mesclas. */
function migLimparAba_(sh) {
  var tudo = sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns());
  var f = sh.getFilter();
  if (f) f.remove();
  tudo.breakApart();
  tudo.clearDataValidations();
  tudo.clearNote();
  sh.clearConditionalFormatRules();
  sh.getBandings().forEach(function (b) { b.remove(); });
  sh.clear();
  sh.showColumns(1, sh.getMaxColumns());
  if (sh.getFrozenRows()) sh.setFrozenRows(0);
  if (sh.getFrozenColumns()) sh.setFrozenColumns(0);
}

function migGarantirTamanho_(sh, linhas, colunas) {
  if (sh.getMaxRows() < linhas) sh.insertRowsAfter(sh.getMaxRows(), linhas - sh.getMaxRows());
  if (sh.getMaxColumns() < colunas) sh.insertColumnsAfter(sh.getMaxColumns(), colunas - sh.getMaxColumns());
}

/** Excel (largura em caracteres) -> pixels do Sheets. */
function migPx_(w) { return Math.round(w * 7 + 5); }

/** Pontos -> pixels. */
function migPt_(pt) { return Math.round(pt * 4 / 3); }

/**
 * Cabecalho, estilos, larguras, congelamento, filtro, validacoes, regras condicionais, coluna J e notas.
 * NAO altera valores de A..I da linha 2 em diante. n = ultima linha formatada.
 */
function migFormatarClientes_(ss, sh, n, nExtras) {
  migGarantirTamanho_(sh, n, 10);
  var dados = n - 1;
  var solid = SpreadsheetApp.BorderStyle.SOLID;

  // limpa o que e "visual" (validacoes, regras, filtro, listras, notas) sem tocar nos valores
  var f = sh.getFilter();
  if (f) f.remove();
  sh.getRange(1, 1, sh.getMaxRows(), 10).clearDataValidations();
  sh.getRange(1, 1, 1, 10).clearNote();
  sh.clearConditionalFormatRules();
  sh.getBandings().forEach(function (b) { b.remove(); });

  // cabecalho
  var cab = sh.getRange(1, 1, 1, 10);
  cab.setValues([MIG_CABECALHOS_])
    .setFontFamily('Arial').setFontSize(12).setFontWeight('bold')
    .setFontColor(COR.CABECALHO_TEXTO).setBackground(COR.CABECALHO_FUNDO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, true, true, MIG_BORDA_, solid);
  sh.setRowHeight(1, migPt_(48));
  var notas = [];
  for (var c = 1; c <= 10; c++) notas.push(MIG_NOTAS_[c] || '');
  cab.setNotes([notas]);

  // corpo A..I
  var corpo = sh.getRange(2, 1, dados, 9);
  corpo.setFontFamily('Arial').setFontSize(12).setFontWeight('normal').setFontColor(COR.TEXTO)
    .setBackground('#FFFFFF').setVerticalAlignment('middle').setHorizontalAlignment('left').setWrap(false)
    .setBorder(true, true, true, true, true, true, MIG_BORDA_, solid);
  [COL_CLIENTES.ENDERECO, COL_CLIENTES.REFERENCIA, COL_CLIENTES.OBS].forEach(function (col) {
    sh.getRange(2, col, dados, 1).setWrap(true);
  });
  sh.getRange(2, COL_CLIENTES.WHATSAPP, dados, 1).setNumberFormat('@');

  MIG_LARGURAS_.forEach(function (w, i) { sh.setColumnWidth(i + 1, migPx_(w)); });
  sh.setFrozenRows(1);
  sh.setFrozenColumns(1);
  sh.setTabColor(COR.CABECALHO_FUNDO);
  sh.setHiddenGridlines(true);

  migValidacoes_(ss, sh, dados);
  migRegrasCondicionais_(ss, sh, n);
  migColunaLink_(sh, n);

  sh.getRange(1, 1, n, 9).createFilter();
  migProtegerClientes_(sh, n);
}

function migValidacoes_(ss, sh, dados) {
  var C = COL_CLIENTES;
  var listas = ss.getSheetByName(ABA.LISTAS);
  var nova = function () { return SpreadsheetApp.newDataValidation(); };
  var lista = function (col, opcoes, texto) {
    sh.getRange(2, col, dados, 1).setDataValidation(
      nova().requireValueInList(opcoes, true).setAllowInvalid(false).setHelpText(texto).build());
  };
  if (listas) {
    sh.getRange(2, C.BAIRRO, dados, 1).setDataValidation(
      nova().requireValueInRange(listas.getRange('A3:A102'), true).setAllowInvalid(true)
        .setHelpText('Toque na setinha e escolha o bairro. Esse bairro não está na aba "Listas"? ' +
          'Se for bairro novo, pode continuar e depois escreva ele lá.').build());
  }
  sh.getRange(2, C.WHATSAPP, dados, 1).setDataValidation(
    nova().requireFormulaSatisfied(migLocal_(ss, migFormulaWhatsValida_(2))).setAllowInvalid(true)
      .setHelpText('Com DDD. Ex.: (24) 99999-1234. O número precisa ter DDD + número (10 ou 11 números).').build());
  lista(C.PODE_FIADO, ['Sim', 'Não'], 'Toque na setinha e escolha: Sim ou Não.');
  lista(C.COMO_RECEBE, ['Em casa', 'Ponto de encontro'], 'Toque na setinha e escolha: Em casa ou Ponto de encontro.');
  lista(C.TIPO, ['Casa', 'Comércio'], 'Toque na setinha e escolha: Casa ou Comércio.');
}

/**
 * Formulas de validacao e de formatacao condicional sao lidas no idioma da planilha:
 * em pt_BR (e outros com virgula decimal) o separador de argumentos e ";".
 * Troca as virgulas que estao FORA de aspas. (setFormula/setFormulas aceitam sempre ",").
 */
function migLocal_(ss, f) {
  var loc = '';
  try { loc = String(ss.getSpreadsheetLocale() || ''); } catch (err) { loc = ''; }
  if (/^(en|ja|zh|ko|th|he|iw|hi)/i.test(loc) || loc === '') return f;
  var out = '', aspas = false;
  for (var i = 0; i < f.length; i++) {
    var ch = f.charAt(i);
    if (ch === '"') aspas = !aspas;
    out += (ch === ',' && !aspas) ? ';' : ch;
  }
  return out;
}

/** Digitos do WhatsApp (tira espaco, parenteses, hifen e ponto) da celula Cn. */
function migDigitos_(lin) { return 'REGEXREPLACE(C' + lin + '&"","[\\s().-]","")'; }

function migFormulaWhatsValida_(lin) {
  return '=OR(C' + lin + '="",REGEXMATCH(' + migDigitos_(lin) + ',"^[0-9]{10,11}$"))';
}

/** J: "55"+digitos se C tiver 10 ou 11 digitos; senao vazio. */
function migFormulaLink_(lin) {
  return '=IF(C' + lin + '="","",IF(REGEXMATCH(' + migDigitos_(lin) + ',"^[0-9]{10,11}$"),"55"&' +
    migDigitos_(lin) + ',""))';
}

function migRegrasCondicionais_(ss, sh, n) {
  var nova = function () { return SpreadsheetApp.newConditionalFormatRule(); };
  var colA = sh.getRange(2, 1, n - 1, 1);
  var linhas = sh.getRange(2, 1, n - 1, 9);
  sh.setConditionalFormatRules([
    nova().whenFormulaSatisfied(migLocal_(ss, '=AND($A2<>"",COUNTIF($A$2:$A$' + n + ',$A2)>1)'))
      .setBackground('#FFC7CE').setFontColor('#9C0006').setBold(true).setRanges([colA]).build(),
    nova().whenFormulaSatisfied(migLocal_(ss, '=AND($A2<>"",OR($B2="",$C2=""))'))
      .setBackground('#FFEB9C').setRanges([linhas]).build(),
    nova().whenFormulaSatisfied(migLocal_(ss, '=MOD(ROW(),2)=1'))
      .setBackground(COR.LISTRA).setRanges([linhas]).build()
  ]);
}

function migColunaLink_(sh, n) {
  var col = COL_CLIENTES.WHATSAPP_LINK;
  var formulas = [];
  for (var lin = 2; lin <= n; lin++) formulas.push([migFormulaLink_(lin)]);
  sh.getRange(2, col, n - 1, 1).setFormulas(formulas)
    .setFontFamily('Arial').setFontSize(10).setFontColor('#666666').setBackground(null).setNumberFormat('@');
  sh.setColumnWidth(col, migPx_(MIG_LARGURAS_[col - 1]));
  sh.hideColumns(col);
}

/** Cabecalho e coluna J com protecao em modo aviso (o resto fica livre para digitar). */
function migProtegerClientes_(sh, n) {
  migRemoverProtecoes_(sh);
  [sh.getRange(1, 1, 1, 10), sh.getRange(2, COL_CLIENTES.WHATSAPP_LINK, n - 1, 1)].forEach(function (r) {
    r.protect().setDescription(MIG_DESC_PROTECAO_ + 'título/coluna automática de Clientes').setWarningOnly(true);
  });
}

/** Remove so as protecoes criadas por esta migracao (idempotencia). */
function migRemoverProtecoes_(sh) {
  [SpreadsheetApp.ProtectionType.RANGE, SpreadsheetApp.ProtectionType.SHEET].forEach(function (tipo) {
    sh.getProtections(tipo).forEach(function (p) {
      if (String(p.getDescription() || '').indexOf(MIG_DESC_PROTECAO_) === 0 && p.canEdit()) p.remove();
    });
  });
}

/**
 * Confere que nenhum dado se perdeu: celulas preenchidas antes (menos a antiga coluna "WhatsApp link",
 * descartada de proposito) = celulas preenchidas gravadas (A..I + extras; J e formula). Lanca erro se divergir.
 */
function migConferir_(sh, linhasAntes, m) {
  var nExtras = m.extrasCabecalho.length;
  var antes = 0;
  linhasAntes.forEach(function (l) {
    l.forEach(function (v, c) { if (m.descartadas.indexOf(c) < 0 && !migVazio_(v)) antes++; });
  });
  var esperado = migContarPreenchidas_(m.linhas);
  var gravado = 0;
  if (m.linhas.length) {
    gravado = migContarPreenchidas_(sh.getRange(2, 1, m.linhas.length, 10 + nExtras).getValues().map(function (l) {
      return l.slice(0, 9).concat(l.slice(10)); // pula a coluna J
    }));
  }
  if (antes !== esperado || esperado !== gravado) {
    throw new Error('Conferência falhou (antes ' + antes + ', esperado ' + esperado + ', gravado ' + gravado +
      ' células preenchidas). A aba de backup guarda os dados originais.');
  }
}

function migContarPreenchidas_(linhas) {
  var n = 0;
  linhas.forEach(function (l) { l.forEach(function (v) { if (!migVazio_(v)) n++; }); });
  return n;
}

/* ============================ Aba Listas ============================ */

/** A1 instrucao, A2 "Bairros". Nao apaga A3+ nem toca em C/E/F. -> [avisos] */
function migGarantirListas_(ss) {
  var sh = ss.getSheetByName(ABA.LISTAS) || ss.insertSheet(ABA.LISTAS);
  var avisos = [];
  var instrucao = 'Escreva aqui os bairros, um por linha';
  var a12 = sh.getRange('A1:A2').getValues();
  var a1 = String(a12[0][0] || '').trim(), a2 = String(a12[1][0] || '').trim();
  if (a1 && migNormalizarCab_(a1) !== migNormalizarCab_(instrucao)) {
    avisos.push('texto antigo de A1 substituído ("' + a1 + '").');
  }
  if (a2 && migNormalizarCab_(a2) !== 'bairros' && migNormalizarCab_(a2) !== migNormalizarCab_(instrucao)) {
    // A2 tinha um bairro digitado: guarda na lista em vez de apagar
    var lista = sh.getRange('A3:A102').getValues();
    var ja = lista.some(function (r) { return migNormalizarCab_(r[0]) === migNormalizarCab_(a2); });
    if (!ja) {
      var livre = -1;
      for (var i = 0; i < lista.length; i++) if (migVazio_(lista[i][0])) { livre = i; break; }
      if (livre < 0) throw new Error('Listas!A2 tem "' + a2 + '" e não há linha livre em A3:A102. Nada foi alterado.');
      sh.getRange(3 + livre, 1).setValue(a12[1][0]);
      avisos.push('"' + a2 + '" de A2 foi para A' + (3 + livre) + '.');
    }
  }
  sh.getRange('A1').setValue(instrucao).setFontFamily('Arial').setFontSize(12).setFontWeight('normal')
    .setFontColor('#666666').setWrap(true).setVerticalAlignment('middle');
  sh.getRange('A2').setValue('Bairros').setFontFamily('Arial').setFontSize(12).setFontWeight('bold')
    .setFontColor(COR.CABECALHO_TEXTO).setBackground(COR.CABECALHO_FUNDO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, null, null, MIG_BORDA_, SpreadsheetApp.BorderStyle.SOLID);
  sh.setColumnWidth(1, migPx_(34));
  sh.setRowHeight(1, migPt_(36));
  sh.setRowHeight(2, migPt_(28));
  sh.setFrozenRows(2);
  sh.setTabColor('#8FB3C4');
  return avisos;
}

/* ============================ Aba Comece aqui ============================ */

/** [linha, texto, estilo]. Estilos: titulo, sub, secao, texto, nota. Todos mesclados em B:C. */
var MIG_COMECE_TEXTOS_ = [
  [2, 'Minha Revenda VAMAT', 'titulo', 76],
  [3, 'Cadastro de clientes – passo a passo', 'sub', 46],
  [5, 'Como usar', 'secao', 29],
  [6, '1. Toque na aba "Clientes", lá embaixo.', 'texto', 46],
  [7, '2. Uma linha para cada cliente.', 'texto', 46],
  [8, '3. Digite nas linhas brancas ou azul-clarinhas, abaixo do título azul-escuro.', 'texto', 65],
  [9, '4. Coluna com setinha (Bairro, Pode comprar fiado?, Como recebe, Tipo): toque e escolha.', 'texto', 84],
  [10, 'Nome não pode repetir. Duas Marias? Escreva "Maria (Centro)" e "Maria (Vila)".', 'texto', 65],
  [11, 'Cores: nome vermelho = nome repetido. Linha amarela = falta WhatsApp ou bairro.', 'texto', 65],
  [13, 'O que pode e o que não pode mexer', 'secao', 50],
  [14, 'Pode digitar: as linhas da aba Clientes, a partir da linha 2.', 'texto', 65],
  [15, 'Não mexa: o título azul-escuro (primeira linha da aba Clientes).', 'texto', 65],
  [16, 'Exemplo de cliente preenchida (só exemplo, não precisa copiar):', 'nota', 56],
  [20, 'Dica importante sobre o Bairro', 'secao', 50],
  [21, 'Escreva os bairros na aba "Listas", um por linha. Na aba Clientes, é só escolher.', 'texto', 84],
  [22, 'Escreva sempre do mesmo jeito: "Centro", nunca "centro" ou "Cento". O bairro vai servir para as rotas.', 'texto', 84],
  [23, 'Bairro novo fora da lista? Pode usar, a planilha só avisa.', 'nota', 40],
  [24, 'Clientes cadastrados:', 'contador', 40],
  [25, '(Conta sozinho cada nome digitado na aba Clientes.)', 'nota', 40],
  [27, 'Mais dicas', 'secao', 29],
  [28, 'Como recebe: cliente nova = Ponto de encontro. Cliente conhecida = Em casa.', 'texto', 65],
  [29, 'WhatsApp sempre com DDD. Ex.: (24) 99999-1234.', 'texto', 46]
];

var MIG_COMECE_ESTILOS_ = {
  titulo: { tam: 26, negrito: true, cor: '#1F5F7A' },
  sub: { tam: 14, negrito: false, cor: '#666666' },
  secao: { tam: 16, negrito: true, cor: '#1F5F7A' },
  texto: { tam: 14, negrito: false, cor: '#333333' },
  nota: { tam: 12, negrito: false, cor: '#666666' },
  contador: { tam: 18, negrito: true, cor: '#1F5F7A' }
};

var MIG_COMECE_EXEMPLO_ = ['Maria (Centro)', 'Centro', '(24) 99999-1234', 'Sim', 'Em casa',
  'Rua das Flores, 120', 'Casa amarela ao lado da padaria', 'Casa', 'Prefere entrega de manhã'];

var MIG_COMECE_LARGURAS_ = [4, 18, 16, 17, 13, 16, 30, 28, 12, 32]; // A..J

function migReescreverComece_(sh) {
  var solid = SpreadsheetApp.BorderStyle.SOLID;
  migGarantirTamanho_(sh, 30, 10);
  migLimparAba_(sh);
  migRemoverProtecoes_(sh);
  MIG_COMECE_LARGURAS_.forEach(function (w, i) { sh.setColumnWidth(i + 1, migPx_(w)); });
  for (var lin = 1; lin <= 30; lin++) sh.setRowHeight(lin, migPt_(lin === 1 ? 18 : 15.75));
  sh.setRowHeight(17, migPt_(48));
  sh.setRowHeight(18, migPt_(36));

  MIG_COMECE_TEXTOS_.forEach(function (t) {
    var est = MIG_COMECE_ESTILOS_[t[2]];
    sh.getRange(t[0], 2).setValue(t[1]); // so em B (setValue num intervalo grava em todas as celulas)
    var r = sh.getRange(t[0], 2, 1, 2).merge();
    r.setFontFamily('Arial').setFontSize(est.tam).setFontWeight(est.negrito ? 'bold' : 'normal')
      .setFontColor(est.cor).setWrap(true).setVerticalAlignment('middle').setHorizontalAlignment('left');
    sh.setRowHeight(t[0], migPt_(t[3]));
  });

  // exemplo: cabecalho (linha 17) e cliente (linha 18), B..J
  sh.getRange(17, 2, 1, 9).setValues([MIG_CABECALHOS_.slice(0, 9)])
    .setFontFamily('Arial').setFontSize(12).setFontWeight('bold')
    .setFontColor(COR.CABECALHO_TEXTO).setBackground(COR.CABECALHO_FUNDO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, true, true, MIG_BORDA_, solid);
  sh.getRange(18, 2, 1, 9).setNumberFormat('@').setValues([MIG_COMECE_EXEMPLO_])
    .setFontFamily('Arial').setFontSize(12).setFontWeight('normal').setFontColor('#333333')
    .setBackground('#FFF8E1').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, true, true, MIG_BORDA_, solid);

  // contador
  sh.getRange('D24').setFormula('=COUNTA(Clientes!A2:A)')
    .setFontFamily('Arial').setFontSize(22).setFontWeight('bold').setFontColor('#1F5F7A')
    .setBackground(COR.LISTRA).setHorizontalAlignment('center').setVerticalAlignment('middle')
    .setNumberFormat('0').setBorder(true, true, true, true, null, null, MIG_BORDA_, solid);

  sh.setTabColor('#F2A900');
  sh.setHiddenGridlines(true);
  sh.protect().setDescription(MIG_DESC_PROTECAO_ + 'aba só de orientação').setWarningOnly(true);
}
