/**
 * Revenda VAMAT - motor da planilha (Apps Script)
 * Config.gs: constantes e contrato compartilhado entre os arquivos.
 * Todos os .gs do projeto compartilham o mesmo escopo global.
 * NAO redeclare estas constantes em outros arquivos.
 *
 * Divisao de arquivos:
 *   Config.gs              -> este arquivo (constantes, utilitarios basicos)
 *   Pedidos.gs, Formulario.gs -> aba Pedidos (oculta) + Google Forms de pedido
 *   Painel.gs, Fiado.gs, Menu.gs -> telas Painel do Dia e Fiado, menu, gatilhos, instalar()
 *   Assistente.gs, Gemini.gs -> assistente de conversa (WhatsApp): assistenteResponder(), assistenteResumoDiario()
 *
 * Contrato entre os arquivos (funcoes publicas):
 *   Pedidos.gs / Formulario.gs expoem:
 *     configurarPedidos()            cria/ajusta a aba Pedidos (oculta), idempotente
 *     configurarFormulario()         cria o Form (ou reaproveita o ID salvo), liga a planilha, idempotente
 *     atualizarListaClientesNoForm() regrava as opcoes de cliente e de dia de entrega no Form
 *     aoEnviarFormulario(e)          handler do gatilho onFormSubmit (instalavel)
 *     lerPedidos()                   -> Array<Pedido> (objeto com as chaves de COL_PEDIDOS + linha)
 *     marcarEntregue(id, valor)      valor true/false; grava Entregue? e Data entregue
 *     marcarPago(id, valor)          valor true/false; grava Pago? e Data pagamento
 *   Painel.gs / Fiado.gs / Menu.gs expoem:
 *     montarPainelDoDia(), montarFiado(), atualizarTelas()
 *     onOpen(), aoEditar(e) (gatilho onEdit instalavel), rotinaDiaria()
 *     instalar()  -> chama configurarPedidos, configurarFormulario, monta telas e cria gatilhos
 */

var ABA = {
  COMECE: 'Comece aqui',
  CLIENTES: 'Clientes',
  LISTAS: 'Listas',
  PEDIDOS: 'Pedidos',
  PAINEL: 'Painel do Dia',
  FIADO: 'Fiado'
};

/** Aba Clientes (linha 1 = cabecalho, dados a partir da linha 2). Indices 1-based. */
var COL_CLIENTES = {
  NOME: 1,          // A  Nome (sem repetir)  -> chave unica do cliente
  BAIRRO: 2,        // B
  WHATSAPP: 3,      // C  como digitado
  PODE_FIADO: 4,    // D  Sim/Nao
  COMO_RECEBE: 5,   // E  Em casa / Ponto de encontro
  ENDERECO: 6,      // F
  REFERENCIA: 7,    // G
  TIPO: 8,          // H  Casa / Comercio
  OBS: 9,           // I
  WHATSAPP_LINK: 10 // J  oculta, "55"+digitos (pode estar vazio)
};

/** Aba Pedidos (oculta; linha 1 = cabecalho). Indices 1-based. Nomes de chave usados em lerPedidos(). */
var COL_PEDIDOS = {
  ID: 1,              // A  texto unico, ex. P-20261219-0001
  CRIADO_EM: 2,       // B  data/hora do registro
  CLIENTE: 3,         // C  Nome exatamente como na aba Clientes
  GALOES: 4,          // D  inteiro >= 1
  PAGAMENTO: 5,       // E  'Pago na hora' | 'Fiado'
  DIA_ENTREGA: 6,     // F  data (sem hora)
  VENCIMENTO: 7,      // G  data; so para Fiado: dia 10 do mes seguinte ao DIA_ENTREGA
  VALOR: 8,           // H  numero (galoes * preco vigente no registro); vazio se preco nao configurado
  ENTREGUE: 9,        // I  boolean
  DATA_ENTREGUE: 10,  // J  data
  PAGO: 11,           // K  boolean (Pago na hora ja nasce true)
  DATA_PAGO: 12,      // L  data
  ORIGEM: 13,         // M  ORIGEM.* ('Formulario' | 'Manual' | 'WhatsApp' | 'Assistente')
  PRODUTO: 14         // N  nome do produto (aba Listas, coluna E); vazio nos pedidos do Form
};

var CABECALHO_PEDIDOS = ['ID', 'Criado em', 'Cliente', 'Galoes', 'Pagamento', 'Dia da entrega',
  'Vencimento', 'Valor (R$)', 'Entregue?', 'Data entregue', 'Pago?', 'Data pagamento', 'Origem', 'Produto'];

/** Valores da coluna Origem. So pedidos 'WhatsApp'/'Assistente' (painel lateral) podem ser desfeitos pelo assistente. */
var ORIGEM = { FORMULARIO: 'Formulario', MANUAL: 'Manual', WHATSAPP: 'WhatsApp', ASSISTENTE: 'Assistente' };

var PAGAMENTO = { NA_HORA: 'Pago na hora', FIADO: 'Fiado' };

/** Preco do galao: aba Listas, celula C3 (rotulo em C2). Vazio = valor nao calculado. */
var CELULA_PRECO = { aba: 'Listas', a1: 'C3', rotuloA1: 'C2' };

/**
 * Tabela de produtos na aba Listas: E = Produto, F = Preco (R$); rotulos na linha 2, dados da linha 3.
 * Produto sem preco usa o preco do galao (C3). O script cria so os rotulos; nunca inventa produtos.
 */
var TABELA_PRODUTOS = { aba: 'Listas', colNome: 5, colPreco: 6, linhaRotulo: 2, linhaIni: 3,
  rotulos: ['Produto', 'Preço (R$)'] };

var NEGOCIO = {
  CAPACIDADE_CARRO: 30,        // galoes por viagem
  DIAS_ENTREGA: [2, 4, 5],     // getDay(): terca, quinta, sexta
  DIA_VENCIMENTO: 10,
  REGUA: [8, 10, 15],          // dias do mes: lembrete, vencimento, segundo aviso
  FUSO: 'America/Sao_Paulo'
};

/** Chaves em PropertiesService.getScriptProperties() */
var PROP = {
  FORM_ID: 'FORM_ID',
  PLANILHA_ID: 'PLANILHA_ID' // gravado por configurarFormulario()/instalar(); usado em gatilhos sem planilha ativa
};

/** Cores (mesma identidade da aba Clientes). */
var COR = {
  CABECALHO_FUNDO: '#1F5F7A',
  CABECALHO_TEXTO: '#FFFFFF',
  LISTRA: '#EEF4F8',
  TEXTO: '#222222',
  VERDE: '#D9F2D9',
  AMARELO: '#FFF4C2',
  VERMELHO: '#F8D0D0'
};

function planilha_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function aba_(nome) { return planilha_().getSheetByName(nome); }

/** Em gatilho de Form/tempo pode nao haver planilha ativa: abre pelo ID salvo em PROP.PLANILHA_ID. */
function garantirPlanilha_() {
  var ativa = null;
  try { ativa = SpreadsheetApp.getActiveSpreadsheet(); } catch (err) { ativa = null; }
  if (ativa) return;
  var id = PropertiesService.getScriptProperties().getProperty(PROP.PLANILHA_ID);
  if (!id) throw new Error('Sem planilha ativa e sem ' + PROP.PLANILHA_ID + ' salvo; rode instalar() pela planilha.');
  SpreadsheetApp.setActiveSpreadsheet(SpreadsheetApp.openById(id));
}

/** Data sem hora, no fuso do negocio. */
function hoje_() {
  var s = Utilities.formatDate(new Date(), NEGOCIO.FUSO, 'yyyy-MM-dd').split('-');
  return new Date(Number(s[0]), Number(s[1]) - 1, Number(s[2]));
}

function formatarData_(d) { return d ? Utilities.formatDate(d, NEGOCIO.FUSO, 'dd/MM') : ''; }

/** Preco vigente do galao, ou null se nao configurado. */
function precoGalao_() {
  var sh = aba_(CELULA_PRECO.aba);
  if (!sh) return null;
  return precoDeValor_(sh.getRange(CELULA_PRECO.a1).getValue());
}

/** Valor de celula -> preco > 0 ou null. Tolera texto ("25,00", "R$ 25") se a planilha nao estiver em pt-BR. */
function precoDeValor_(v) {
  if (typeof v === 'string') v = Number(v.replace(/[^\d,.]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return (typeof v === 'number' && !isNaN(v) && v > 0) ? v : null;
}
