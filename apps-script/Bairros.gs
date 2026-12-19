/**
 * Bairros.gs: carrega os bairros de Barra do Piraí (RJ) na aba Listas, coluna A, a partir da linha 3
 * (A1 = instrucao, A2 = "Bairros"; o script nao mexe nessas duas celulas).
 *
 * Rodar uma vez pelo editor: carregarBairros(). Pode rodar de novo sem duplicar.
 * - Bairros ja digitados ficam (nada e apagado); so acrescenta os que faltam.
 * - Comparacao sem acento, maiuscula, apostrofo e espacos extras ("caixa dagua velha" = "Caixa D'Água Velha").
 *   Para localidades de distrito ("Vila Pegas (Ipiabas)"), "Vila Pegas" digitado a mao tambem conta como ja existente.
 * - Regrava a coluna inteira em ordem alfabetica (sem diferenciar acento); linhas vazias no meio somem.
 * - Se a lista passar de 100 nomes, a validacao do Bairro em Clientes (Listas!A3:A102) e ampliada.
 *
 * Fontes (dez/2026): bases de CEP dos Correios (cepbrasil.org, cepsbrasil.com.br, qualocep.com),
 * IBGE (divisao territorial e Censos) para os distritos. Detalhes no relatorio do levantamento.
 */
var BAIRROS_BARRA_DO_PIRAI = [
  // sede
  'Areal', 'Arthur Cataldi', 'Belvedere da Taquara', 'Boa Sorte', 'Boca do Mato', 'Caieira São Pedro',
  'Caieira Velha', "Caixa D'Água Velha", 'Campo Bom', 'Cantão', 'Carlos Queiroz', 'Carvão', 'Centro',
  'Chácara Farani', 'Chalet', 'Coimbra', 'Doutor Mesquita', 'Grota Funda', 'Lago Azul', 'Maracanã',
  'Matadouro', 'Metalúrgica', 'Minuano', 'Morro do Gama', 'Morro do Paraíso', 'Muqueca',
  'Nossa Senhora de Santana', 'Novo México', 'Oficinas Velhas', 'Parque Almirante', 'Parque Santana',
  'Parque São Joaquim', 'Parque São José', 'Ponte do Andrade', 'Ponte Preta', 'Ponte Vermelha', 'Química',
  'Represa', 'Roseira', 'Santana da Barra', 'Santo Antônio', 'Santo Cristo', 'São João', 'São Luís',
  'Vale do Ipiranga', 'Vargem Grande', 'Vila Helena', 'Vila Suíça',
  // distritos / localidades
  'Califórnia da Barra', 'Dorândia', 'Ipiabas', 'São José do Turvo', 'Vargem Alegre',
  // bairros de Califórnia da Barra
  'Bairro de Fátima (Califórnia da Barra)', 'Boa Vista da Barra (Califórnia da Barra)',
  'Cerâmica União (Califórnia da Barra)', 'Morada do Vale (Califórnia da Barra)',
  'Recanto Feliz (Califórnia da Barra)', 'Santa Terezinha (Califórnia da Barra)',
  'São Francisco (Califórnia da Barra)', 'São Luiz da Barra (Califórnia da Barra)',
  // bairros de Ipiabas
  'São Luiz de Ipiabas (Ipiabas)', 'Vila Pegas (Ipiabas)'
];

/** Linha onde comeca a lista, limite atual da validacao (A3:A102) e faixa nova quando passar dele. */
var BAI_LINHA_INI_ = 3;
var BAI_LIMITE_ATUAL_ = 100;
var BAI_FAIXA_MIN_FIM_ = 300;

function carregarBairros() {
  garantirPlanilha_();
  var ss = planilha_();
  var sh = ss.getSheetByName(ABA.LISTAS);
  if (!sh) throw new Error('Aba ' + ABA.LISTAS + ' nao encontrada. Rode instalar() / atualizarPlanilhaV2() primeiro.');

  var ini = BAI_LINHA_INI_;
  var ultima = Math.max(sh.getLastRow(), ini);
  var atual = sh.getRange(ini, 1, ultima - ini + 1, 1).getValues();
  var fimA = 0; // ultima linha (relativa) com algo na coluna A
  var existentes = [];
  atual.forEach(function (lin, i) {
    if (String(lin[0] === null || lin[0] === undefined ? '' : lin[0]).trim() !== '') { existentes.push(lin[0]); fimA = i + 1; }
  });

  var chaves = {};
  existentes.forEach(function (v) { chaves[baiChave_(v)] = true; });

  var novos = [];
  BAIRROS_BARRA_DO_PIRAI.forEach(function (nome) {
    var k = baiChave_(nome), base = baiChave_(baiSemDistrito_(nome));
    if (chaves[k] || chaves[base]) return;
    chaves[k] = true;
    novos.push(nome);
  });
  var jaExistiam = BAIRROS_BARRA_DO_PIRAI.length - novos.length;

  var todos = existentes.concat(novos).sort(baiComparar_);
  if (todos.length) {
    sh.getRange(ini, 1, todos.length, 1).setValues(todos.map(function (v) { return [v]; }))
      .setFontFamily('Arial').setFontSize(12).setFontWeight('normal').setFontColor(COR.TEXTO);
  }
  if (fimA > todos.length) sh.getRange(ini + todos.length, 1, fimA - todos.length, 1).clearContent(); // so com linhas vazias no meio

  var faixa = '';
  if (todos.length > BAI_LIMITE_ATUAL_) faixa = baiAmpliarValidacao_(ss, sh, todos.length);

  var msg = 'Bairros: ' + novos.length + ' novos, ' + jaExistiam + ' já existiam' +
    (faixa ? ' (validação do Bairro ampliada para Listas!' + faixa + ')' : '') + '.';
  console.log(msg);
  return msg;
}

/** Reaplica a validacao da coluna Bairro (Clientes) apontando para uma faixa maior. -> 'A3:A300' */
function baiAmpliarValidacao_(ss, listas, total) {
  var fim = Math.max(BAI_FAIXA_MIN_FIM_, BAI_LINHA_INI_ + total - 1 + 50);
  var a1 = 'A' + BAI_LINHA_INI_ + ':A' + fim;
  var cli = ss.getSheetByName(ABA.CLIENTES);
  if (!cli) return a1;
  var n = baiUltimaLinhaFormatada_(cli);
  cli.getRange(2, COL_CLIENTES.BAIRRO, n - 1, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(listas.getRange(a1), true).setAllowInvalid(true)
      .setHelpText('Toque na setinha e escolha o bairro. Esse bairro não está na aba "Listas"? ' +
        'Se for bairro novo, pode continuar e depois escreva ele lá.').build());
  return a1;
}

/** Ultima linha da coluna Bairro com validacao (area formatada pela migracao); no minimo a ultima com dado. */
function baiUltimaLinhaFormatada_(cli) {
  var max = cli.getMaxRows();
  var n = Math.max(cli.getLastRow(), 2);
  if (max >= 2) {
    var dvs = cli.getRange(2, COL_CLIENTES.BAIRRO, max - 1, 1).getDataValidations();
    for (var i = dvs.length - 1; i >= 0; i--) if (dvs[i][0]) { n = Math.max(n, i + 2); break; }
  }
  return n;
}

/** Chave de comparacao: sem acento, minuscula, sem pontuacao, espacos simples. */
function baiChave_(s) {
  return String(s === null || s === undefined ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/['’`´]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** "Vila Pegas (Ipiabas)" -> "Vila Pegas" */
function baiSemDistrito_(s) { return String(s).replace(/\s*\([^)]*\)\s*$/, ''); }

function baiComparar_(a, b) {
  var ka = baiChave_(a), kb = baiChave_(b);
  if (ka < kb) return -1;
  if (ka > kb) return 1;
  var sa = String(a), sb = String(b);
  return sa < sb ? -1 : (sa > sb ? 1 : 0);
}
