/**
 * Precos.gs: carrega a "Tabela Sugestiva de Valores" VAMAT 2026 (galao de 5 litros)
 * na aba Listas (Produto na coluna E, Preco na F, a partir da linha 3).
 *
 * Rodar uma vez pelo editor: carregarPrecos5L().
 * - Produto que ja esta na lista (mesmo nome, sem diferenciar acento/maiuscula): atualiza o preco.
 * - Produto que nao esta: acrescenta no fim.
 * - Produtos digitados a mao que nao estao na tabela: ficam como estao.
 * Fonte: tabela VAMAT 2026, coluna "5 LITROS" (kits e itens unitarios ficaram de fora).
 */
var PRECOS_VAMAT_5L = [
  ['Detergente Neutro', 35.00],
  ['Detergente Maçã', 35.00],
  ['Detergente Limão', 35.00],
  ['Desinfetante Eucalipto', 25.00],
  ['Desinfetante Pinho', 25.00],
  ['Desinfetante Floral', 25.00],
  ['Desinfetante Lavanda', 25.00],
  ['Desinfetante Síntese (Talco)', 25.00],
  ['Limpador Multiuso', 39.00],
  ['Detergente Gelatinoso (Sabão Geleia)', 49.00],
  ['Amaciante de Roupas Tradição', 25.00],
  ['Detergente Automotivo', 35.00],
  ['Detergente de Coco (Sabão Líquido)', 35.00],
  ['Lava Roupas Primer', 45.00],
  ['Detergente Suave Perolado', 45.00],
  ['Detergente Líquido para Roupas', 35.00],
  ['Água Sanitária', 22.00],
  ['Hipoclorito de Sódio (Cloro Líquido)', 33.00],
  ['Odorizador de Ambiente', 35.00]
];

function carregarPrecos5L() {
  garantirPlanilha_();
  if (typeof configurarPedidos === 'function') configurarPedidos(); // garante rotulos E2/F2
  var t = TABELA_PRODUTOS;
  var sh = aba_(t.aba);
  if (!sh) throw new Error('Aba ' + t.aba + ' nao encontrada. Rode instalar() primeiro.');

  var ultima = Math.max(sh.getLastRow(), t.linhaIni);
  var atual = sh.getRange(t.linhaIni, t.colNome, ultima - t.linhaIni + 1, 2).getValues();
  var norm = function (s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  };

  var indice = {};
  var fim = 0; // quantidade de linhas ocupadas (ate o ultimo nome preenchido)
  atual.forEach(function (lin, i) {
    if (String(lin[0]).trim() !== '') { indice[norm(lin[0])] = i; fim = i + 1; }
  });

  var linhas = atual.slice(0, fim);
  var atualizados = 0, novos = 0;
  PRECOS_VAMAT_5L.forEach(function (p) {
    var k = norm(p[0]);
    if (k in indice) { linhas[indice[k]][1] = p[1]; atualizados++; }
    else { linhas.push([p[0], p[1]]); indice[k] = linhas.length - 1; novos++; }
  });

  var rng = sh.getRange(t.linhaIni, t.colNome, linhas.length, 2);
  rng.setValues(linhas);
  sh.getRange(t.linhaIni, t.colPreco, linhas.length, 1).setNumberFormat('"R$" #,##0.00');
  sh.autoResizeColumn(t.colNome);

  var msg = 'Tabela 5 L carregada: ' + novos + ' produtos novos, ' + atualizados + ' precos atualizados.';
  console.log(msg);
  return msg;
}
