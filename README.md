<p align="center"><img src="assets/Olho-v2-256.png" width="120" alt="Olho ASCII"></p>

# Слой · Sloy

Salve páginas e arquivos para consulta offline, com retomada automática, interface para Windows e linha de comando.

## Instalação

Use Node.js 24 ou superior com npm. Na pasta do projeto, execute `npm ci`. Para usar só o terminal, rode `node clonador.mjs --help`.

Para gerar o aplicativo no Windows x64, instale o .NET Framework 4.8, o WebView2 Runtime e o NuGet CLI disponível no PATH. Abra o PowerShell na pasta do projeto.

```powershell
.\build-web.ps1
.\Sloy.exe
```

O script restaura as bibliotecas ausentes com NuGet. Mantenha Sloy.exe.config, WebView2Loader.dll, lib, node_modules e clonador.mjs junto do executável. Use `npm test` para executar os testes de retomada, renderização e integração local.

## Aplicativo Windows

O Discord Rich Presence fica ativo enquanto o Слой está aberto. Em Configurações, desmarque Discord Rich Presence e aplique para desligar. Mantenha DiscordRPC.dll e Newtonsoft.Json.dll junto do executável. A atividade mostra somente textos fixos e tempo de uso.

Abra Sloy.exe nesta pasta, com Node.js no PATH, clonador.mjs e node_modules instalados. A janela usa o modo espelho. Selecione a pasta que contém o espelho, sem selecionar a própria subpasta do site. A linha inferior mostra o destino final. Clique em Iniciar ou retomar. Para interromper, clique em Parar e salvar e aguarde a confirmação. Evite duas execuções no mesmo destino.

O aplicativo guarda o domínio, a pasta e os limites em %LOCALAPPDATA%\Clonador.config.txt. O relatório mantém os erros originais mesmo quando uma imagem alternativa é usada. Para imagens high.png do TCGdex com 404, o programa tenta low.png. Referências diretas a imagens comuns com HTTP 403, 404 ou 410 podem exibir uma ilustração de indisponibilidade. O conteúdo criado dinamicamente por scripts pode continuar ausente.

A interface está em `desktop/`, o olho ASCII em `assets/`, os testes em `tests/` e o conversor de tema em `tools/`. O tema público usa fontes do sistema.

## Sites grandes

Na pasta do projeto, use por exemplo:

    node clonador.mjs https://exemplo.com -m -d 2 -c 64 --pages 10

O modo automático usa o navegador na entrada. Nas páginas internas ele tenta HTTP e abre o navegador se detectar uma página com scripts e pouco conteúdo. A detecção pode perder elementos gerados por JavaScript. Use --render-all para renderizar todas as páginas ou --sem-navegador para trabalhar apenas com HTTP.

- --pages 10 controla os leitores simultâneos, com até quatro abas abertas pelos leitores.
- --max-pages 100 limita a descoberta a 100 páginas, contando a entrada.
- --refresh-pages busca HTML atualizado e reaproveita os assets. --fresh ignora também o registro dos assets. Nenhuma opção remove arquivos antigos da pasta.
- .falhas.json contém os endereços com problemas. Mantenha os arquivos laterais e o cache privados. Não use dois processos na mesma pasta.
- A estimativa de tempo cobre os assets conhecidos. A descoberta de páginas e a atualização final de links têm contadores próprios.
- Com --login o cache de HTML fica desativado. Separe contas e projetos em pastas diferentes.

## Uso rápido

```bash
node clonador.mjs https://exemplo.com -s
```

Isso gera `exemplo.com-single/index.html`: **um arquivo único** com CSS, imagens e
fontes embutidos (base64). Basta dar duplo clique e a interface aparece igual.

### Modo espelho (padrão)

O HTML inicial e os arquivos são salvos durante o download. Durante a coleta de assets, pressione Ctrl+C uma vez e aguarde a mensagem de resultado parcial. Os links são atualizados para os arquivos já salvos. Repita o comando com a mesma pasta para retomar. As páginas originais desta versão ficam compactadas na pasta lateral .paginas. O clonador as relê do disco para descobrir links e atualizar caminhos. A primeira execução após a atualização ainda precisa buscar as páginas antigas. Os assets registrados são reutilizados. Preserve o arquivo .clonador.jsonl ao lado da pasta. Ele contém URLs e CSS e pode incluir dados privados. A retomada não verifica mudanças no servidor. Use --fresh para baixar novamente se o conteúdo mudou. Use uma pasta nova com -o para preservar cópias anteriores.

O terminal informa o progresso a cada três segundos. O total e o tempo restante estimado mudam à medida que o clonador encontra páginas e CSS. Os downloads começam durante a leitura das páginas. A concorrência começa em até 16, aumenta até o teto de -c e diminui com erros de rede, HTTP 429 ou 503. Se o servidor limitar as requisições, reduza a concorrência com -c 4 e use --delay 100. O modo -s mantém os assets em memória até montar o HTML.

```bash
node clonador.mjs https://exemplo.com -m
```

Gera uma pasta com a estrutura de arquivos preservada (`_next/`, `assets/`, ...):
melhor para editar o HTML/CSS depois, versionar no git ou servir localmente.

### Clonar várias páginas

```bash
node clonador.mjs https://exemplo.com -m -d 2
```

`-d 2` segue os links internos até 2 níveis e clona cada página encontrada.
No modo single cada página vira um `.html` autocontido.

### Servir localmente

```bash
node clonador.mjs https://exemplo.com -m --serve
```

Sobe `http://127.0.0.1:8123` servindo o clone. Use isso quando o site usa
ES modules / `fetch` — esses recursos são bloqueados quando você abre o arquivo
direto via `file://`.

## Opções

| Opção | Descrição | Padrão |
|---|---|---|
| `-o, --out <dir>` | pasta de saída | `./<host>-<modo>` |
| `-m, --mirror` | modo espelho (arquivos separados) | sim |
| `-s, --single` | arquivo único com tudo embutido | — |
| `-d, --depth <n>` | segue links internos até n níveis | `0` |
| `-c, --concurrency <n>` | teto de downloads simultâneos de assets | `64` |
| `-t, --timeout <ms>` | timeout por requisição | `20000` |
| `--delay <ms>` | pausa entre requisições (educação com o servidor) | `0` |
| `--serve` | sobe servidor local no fim | — |
| `--port <n>` | porta do servidor | `8123` |
| `--no-payload` | não baixa imagens citadas em JSON/payload de SPA | — |
| `--max-images <n>` | limite de imagens do payload (proteção) | `200` |
| `--mobile` | user-agent de celular (clona a versão mobile) | — |
| `-q, --quiet` | sem logs | — |

## O que ele faz

1. Baixa o HTML e segue redirecionamentos (deduplica páginas que caem no mesmo destino).
2. Extrai e baixa todos os assets, incluindo os que só aparecem dentro do CSS
   (`url(...)` de fontes e imagens de fundo, `@import` encadeado).
3. Reescreve as referências:
   - `src`, `srcset`, `poster`, `style="...url()..."`, `<style>`, `<link>`, `<script>`
   - `srcset` com descritores (`2x`, `480w`) preservados
   - links `<a>` entre páginas clonadas viram caminhos locais (com `#âncora`);
     links para fora viram a URL absoluta original, para abrirem o site de verdade
4. Remove `integrity`/`crossorigin` (SRI quebraria após a reescrita) e a tag `<base>`.
5. No modo single, embute tudo em `data:` URIs e transforma CSS/JS externos em
   `<style>`/`<script>` inline.
6. Baixa também as imagens que só existem dentro do payload JSON de sites SPA
   (Next/Nuxt) — capa, produtos, avatares — que nunca aparecem em um `<img>`.
7. Descarta respostas de fallback: se pediu imagem/CSS/JS e o servidor devolveu o
   HTML da própria página (rota inexistente em SPA), a URL original é mantida em
   vez de embutir a página no lugar do asset.

## Limitações (leia antes de reclamar)

- Sites dinâmicos podem exigir --render-all e ainda depender de serviços externos.
- Requisições feitas em runtime pelo JS (`fetch`, `XHR`, API) não são interceptadas.
- Se um asset falhar (404, domínio bloqueado), a referência original é mantida —
  a página continua funcionando online.
- `@font-face` com fontes de outro domínio é embutido normalmente no modo single;
  no modo espelho o arquivo é baixado para a pasta local.
- Não executa robots.txt: use `--delay` e `-d` com moderação.

## Uso responsável

Use em sites seus, com permissão, domínio público, ou para estudo pessoal do
layout. Clonar e republicar conteúdo de terceiros (textos, imagens, marcas) viola
direitos autorais e os termos de uso da maioria dos sites.

## Puppeteer

O navegador só é iniciado quando necessário. O conteúdo carregado depois de interações, APIs protegidas e o funcionamento do servidor não são necessariamente copiados.

### Login manual

Execute `node clonador.mjs https://exemplo.com --login -m` em um terminal interativo. Entre na conta na aba aberta, navegue ate a pagina desejada, mantenha a aba aberta e pressione Enter no terminal. O navegador usa uma sessao temporaria, encerrada ao final. Paginas adicionais visitadas usam essa sessao; alguns arquivos protegidos podem nao ser baixados porque os assets usam requisicoes separadas. O login nao copia APIs nem garante que o site funcione offline.
