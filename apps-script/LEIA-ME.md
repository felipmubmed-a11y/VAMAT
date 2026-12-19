# Como instalar a planilha Revenda VAMAT

Este guia é para quem vai instalar, **no computador**. Leva uns 20 minutos e só precisa ser feito uma vez.
Faça tudo **logado na conta Google dela**: a planilha, o formulário e os gatilhos ficam nessa conta.

## 1. Subir a planilha para o Google Drive

1. Abra <https://drive.google.com>.
2. Arraste o arquivo `Revenda VAMAT - Clientes.xlsx` para dentro do Drive.
3. Dê dois cliques no arquivo e vá em **Arquivo > Salvar como Planilhas Google**.
4. Uma cópia nova se abre. **Use só essa cópia** (o `.xlsx` original pode ser apagado do Drive depois).
5. Confira se a coluna J da aba Clientes ("WhatsApp link", oculta) continua com a fórmula. Ela vem junto na conversão.

## 2. Colar o código

1. Na planilha nova, vá em **Extensões > Apps Script**. Uma aba nova se abre.
2. Para cada arquivo desta pasta (`Config.gs`, `Pedidos.gs`, `Formulario.gs`, `Painel.gs`, `Fiado.gs`, `Menu.gs`):
   - clique no **+** ao lado de "Arquivos" e escolha **Script**;
   - digite o nome **sem o `.gs`** (ex.: `Config`). O editor completa a extensão;
   - apague o que vier escrito e cole o conteúdo inteiro do arquivo.
3. Apague o arquivo `Código.gs` que já vem criado. Se preferir, cole nele o `Config.gs` e depois renomeie.
4. Clique no disquete (**Salvar**).

## 3. Ajustar o fuso horário

1. No Apps Script, clique na engrenagem **Configurações do projeto**.
2. Marque **"Mostrar arquivo de manifesto appsscript.json no editor"**.
3. Volte em **Editor** (`< >`), abra `appsscript.json` e troque o conteúdo pelo arquivo `appsscript.json` desta pasta. Salve.
   (Isso deixa o fuso em `America/Sao_Paulo`. Se o fuso estiver errado, as datas saem trocadas.)

## 4. Rodar a instalação

1. No topo do editor, escolha a função **`instalar`** na lista e clique em **Executar**.
2. O Google pede autorização: **Revisar permissões**, escolha a conta dela.
3. Vai aparecer **"O Google não verificou este app"**. Isso é normal: o "app" é o script que você mesmo colou.
   Clique em **Avançado > Acessar (nome do projeto) (não seguro)** e depois em **Permitir**.
4. Espere terminar (até 1 minuto). Em **Execuções** aparece o link do formulário, ou abra a planilha e use o
   menu **Revenda > Abrir formulário de pedido**.
5. A instalação também acerta o fuso e o idioma (Brasil) da planilha, cria as abas Painel do Dia, Fiado e
   Pedidos (oculta) e cria os gatilhos: edição, envio do formulário e a rotina das 5h.

## 5. Preencher o básico

- Aba **Listas**, célula **C3**: o preço de 1 galão (ex.: `25`). Sem preço, os pedidos ficam sem valor em R$.
- Aba **Listas**, coluna A (da linha 3 para baixo): os bairros, um por linha.
- Aba **Clientes**: os clientes. O formulário recebe a lista nova cerca de 1 minuto depois da edição.

## 6. Celular dela

1. Abra o link do formulário no celular dela (mande por WhatsApp para ela mesma).
2. No Chrome: menu **⋮ > Adicionar à tela inicial**. No iPhone (Safari): **Compartilhar > Adicionar à Tela de Início**.
   Dê o nome "Anotar pedido".
3. Instale o app **Google Planilhas** e abra a planilha. Ela vai usar as abas **Painel do Dia** (caixinha
   "Entregue") e **Fiado** (botão "Cobrar" e caixinha "Pago").
   O menu "Revenda" só aparece no computador. No celular as telas se atualizam sozinhas.
4. **Visual das telas**: o padrão é o de **computador** (uma linha por pedido, colunas largas). Para usar o
   Painel e o Fiado no celular, no computador use **Revenda > Visual: computador ⇄ celular** (cada clique
   alterna e refaz as duas telas; vale para todos que abrem a planilha).

## 7. Compartilhar com o marido

- Na planilha: **Compartilhar** e digite o e-mail dele.
- **Leitor**: ele só vê as telas e **não consegue marcar caixinhas**.
- **Editor**: ele consegue marcar "Entregue" e "Pago", e também consegue apagar coisas sem querer. Combine com
  ele que só toca nas caixinhas. As telas avisam antes de uma edição fora delas.
- Se ele for só olhar, use Leitor.

## 8. Se algo der errado

- No Apps Script, menu lateral **Execuções**: mostra cada execução e a mensagem de erro.
- Na planilha, no computador: **Revenda > Instalar / reinstalar** (ou rode `instalar` de novo no editor).
  Isso não apaga pedidos nem clientes, só recria os gatilhos e refaz as telas.
- Se um pedido não aparecer, as respostas continuam guardadas no próprio formulário
  (abra o formulário > aba **Respostas**). Anote de novo pelo formulário.
- Não renomeie as abas nem mude a ordem das colunas da aba Clientes.
- Se precisar mudar o nome de um cliente, os pedidos antigos dele deixam de mostrar endereço e bairro.

## 9. Assistente (painel lateral)

Um painel ao lado da planilha onde ela cola a mensagem da cliente e o assistente lança o pedido sozinho.
Funciona no computador (bom com o WhatsApp Web aberto ao lado).

- **Código**: além dos arquivos acima, cole `Lateral.gs`, `Assistente.gs` e `Gemini.gs` (tipo **Script**) e
  `AssistenteTela.html` (no **+** escolha **HTML**, nome `AssistenteTela`).
- **Abrir**: menu **Revenda > Abrir assistente**.
- **Chave do Gemini (uma vez só)**: na primeira vez o painel mostra o passo a passo. Abra
  <https://aistudio.google.com/apikey>, clique em **Criar chave de API**, copie e cole no painel, **Salvar chave**.
  A chave fica guardada no script (propriedade `GEMINI_API_KEY`) e não aparece mais na tela. Para trocar: link
  **trocar chave** embaixo do painel.
- **Como usar**: cole ou escreva e aperte **Enter** (Shift+Enter pula linha). Exemplos:
  - `oi, me vê 2 de água sanitária pra quinta`
  - `maria agua sanitaria`
  - `joana pagou`
  - `quem me deve?`
  O assistente responde o que lançou, com botões **Desfazer** e **Corrigir**. Os botões do topo
  (**Entregas de hoje**, **Quem deve**, **Resumo**) fazem as consultas prontas.
- **Privacidade**: no nível grátis do Gemini, o Google pode usar o que é enviado para melhorar os produtos dele.
  O assistente envia só a frase digitada e os nomes de clientes e produtos (não envia endereço, telefone nem
  valores). Se isso incomodar, ative o faturamento na conta do AI Studio (nível pago não usa os dados).

## 10. Depois de atualizar o código (planilha que já estava instalada)

Faça logo depois do `clasp push` (ou de colar os arquivos novos), **antes** de ela usar o formulário:

1. **Reautorizar**: o código novo usa duas permissões novas (falar com o Gemini pela internet e mostrar o
   painel lateral). Enquanto ninguém autorizar, os gatilhos (formulário, caixinhas, rotina das 5h) podem falhar.
   No Apps Script, escolha **`instalar`** e clique em **Executar**; aceite as permissões como na seção 4.
2. Rodar `instalar` de novo é seguro: não apaga pedidos nem clientes, reaproveita o mesmo formulário (o link
   não muda), recria os gatilhos (sem duplicar) e as telas. Ele também cria a coluna **Produto** na aba Pedidos
   e os rótulos **Produto / Preço (R$)** em **Listas E2/F2**. (Se esquecer, o primeiro pedido gravado cria a
   coluna sozinho, mas a permissão do passo 1 continua faltando.)
3. **Recarregar a planilha** (F5) para aparecer **Revenda > Abrir assistente**.
4. **Produtos**: aba **Listas**, coluna **E** a partir da linha 3, um produto por linha (ex.: `Água sanitária`);
   coluna **F** o preço de 1 unidade. Sem preço, vale o do galão (C3). Com a lista vazia, o assistente lança
   sem produto (preço da C3).
5. **Chave do Gemini**: abra o assistente e cole a chave (seção 9).
6. Pedidos lançados pelo painel ficam com Origem **Assistente**; os do formulário, **Formulario**. Só os do
   assistente podem ser desfeitos por ele (até 24 h, se ainda não foram entregues/pagos).
7. Se aparecer "limite grátis do Gemini acabou", espere alguns minutos ou use o formulário: nada é gravado
   quando o Gemini falha.

---
Alternativa para quem já usa terminal: `npm i -g @google/clasp`, `clasp login`, `clasp clone <scriptId>`,
copiar os arquivos para a pasta e rodar `clasp push`.
