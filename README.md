# Controle de Carregamentos — PWA

Versão independente, em HTML/CSS/JavaScript puro, sem backend e sem contas. Os dados ficam no IndexedDB do aparelho e o app funciona offline depois da primeira abertura.

## Privacidade e primeira abertura

O código publicado **não contém cadastro de pessoas, cargas ou outros dados operacionais**. Em um aparelho novo, o aplicativo começa vazio.

Para restaurar dados existentes, importe um arquivo privado de backup JSON na aba **Mais**. Não envie backups JSON para o repositório público: eles podem conter nomes, códigos de cargas, pesos e observações.

## Visão inicial e calendário

A página inicial mostra as cargas da data atual do aparelho e também qualquer carga ainda em andamento de outra data. Cargas finalizadas de outros dias ficam fora dessa visão.

O botão de data no topo abre um calendário próprio do app. Dias com cargas registradas recebem um ponto laranja; o dia atual tem contorno e a data selecionada fica destacada. Ao selecionar um dia, a lista mostra somente as cargas daquela data. O botão **Voltar ao início** (ou **Hoje + abertas** dentro do calendário) retorna à visão inicial.

## Arquivos

- `index.html` — tela do aplicativo
- `styles.css` — layout móvel
- `app.js` — interface, IndexedDB, backup, CSV e relatório em imagem
- `core.js` — regras reutilizáveis
- `manifest.webmanifest` — instalação na tela inicial
- `sw.js` — cache offline
- `icons/` — ícones 192×192 e 512×512
- `test-core.mjs` — testes das regras principais, somente com dados fictícios

## Publicar no GitHub Pages

Publique **o conteúdo desta pasta** na raiz do repositório ou na pasta configurada para o GitHub Pages. Todos os caminhos de HTML, CSS, JavaScript, manifest, service worker e ícones são relativos, portanto o app também funciona em uma subpasta de projeto, por exemplo:

```text
https://usuario.github.io/controle-de-carregamentos/
```

Não é necessário servidor, banco de dados ou variáveis de ambiente.

### Atualizações seguras

A versão atual do shell é `v5`. HTML, CSS, JavaScript, manifest e ícone são referenciados com `?v=5`, e o service worker usa network-first quando há internet, com fallback apenas para o cache da mesma versão. Isso evita abrir HTML novo com JavaScript antigo.

Ao publicar uma nova versão, incremente a versão em todos estes lugares ao mesmo tempo: meta `app-version` e referências em `index.html`, import de `core.js` em `app.js`, `APP_VERSION` em `app.js` e `sw.js`, referências do `manifest.webmanifest` e watchdog do `index.html`. Não altere o nome/versão do IndexedDB sem uma migração testada; atualizações do shell não devem apagar pessoas, cargas ou backups.

Para testar localmente:

```bash
python3 -m http.server 8080
```

Depois abra `http://localhost:8080`. Service workers funcionam em `localhost` ou HTTPS; abrir o `index.html` diretamente como arquivo não oferece instalação/offline confiável.

## Instalar no Android

1. Abra o endereço HTTPS da PWA no Chrome do celular.
2. Toque em **Instalar**, se o botão aparecer; ou abra o menu **⋮** do Chrome.
3. Toque em **Instalar app** ou **Adicionar à tela inicial**.
4. Abra pelo novo ícone. O app deve começar vazio em um aparelho novo.
5. Se tiver um backup privado, importe-o na aba **Mais**.
6. Faça um lançamento de teste, feche e reabra o app para confirmar a persistência.
7. Exporte um backup JSON e guarde o arquivo fora do celular, sem publicá-lo no GitHub.

## Backup e troca de aparelho

- **Exportar backup JSON**: baixa pessoas e cargas completas.
- **Importar backup JSON**: substitui os dados locais pelos dados do arquivo, após confirmação. Importar o mesmo arquivo novamente não duplica pessoas nem cargas.
- **CSV**: planilhas separadas de cargas e equipe para abrir no Excel/Google Planilhas.
- **Relatório do dia**: gera/compartilha PNG somente com total de cargas, pesos líquido/bruto totais e lista de cargas com caixas e pesos.

Os dados são locais: apagar dados do navegador, desinstalar o app ou trocar de celular pode apagar o histórico. Mantenha backups JSON periódicos fora do aparelho e fora de repositórios públicos.

## Testes

```bash
node --check app.js
node --check core.js
node --check sw.js
node test-core.mjs
```
