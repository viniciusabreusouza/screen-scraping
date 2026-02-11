# POC: Login no GitHub com Browserbase + Stagehand

Projeto Node.js + TypeScript que automatiza o login no GitHub usando uma sessão remota no [Browserbase](https://browserbase.com) e o framework [Stagehand](https://stagehand.dev) para controle do navegador.

## Requisitos

- **Node.js 20+**
- Conta no [Browserbase](https://browserbase.com) (API Key e Project ID)
- Chave da API OpenAI (usada pelo Stagehand para `act`/`extract`)
- Conta GitHub (para testes; recomendado conta sem 2FA na POC)

## Setup

### 1. Instalar dependências

```bash
npm install
```

### 2. Configurar variáveis de ambiente

Copie o arquivo de exemplo e preencha com seus valores:

```bash
cp .env.example .env
```

Edite o `.env` e defina:

| Variável | Obrigatório | Descrição |
|----------|-------------|-----------|
| `BROWSERBASE_API_KEY` | Sim | API Key do Browserbase |
| `BROWSERBASE_PROJECT_ID` | Sim | ID do projeto Browserbase |
| `OPENAI_API_KEY` | Sim | Chave OpenAI (Stagehand usa para IA) |
| `GITHUB_USERNAME` | Sim | Usuário ou e-mail do GitHub |
| `GITHUB_PASSWORD` | Sim | Senha do GitHub |
| `GITHUB_OTP` | Não | Código 2FA GitHub; se não informado, o script pede via terminal |
| `COINBASE_EMAIL` | Para Coinbase | E-mail da conta Coinbase |
| `COINBASE_PASSWORD` | Para Coinbase | Senha da conta Coinbase |
| `COINBASE_OTP` | Não | Código 2FA Coinbase; se não informado, o script pede via terminal |
| `STAGEHAND_MODEL` | Não | Modelo LLM (padrão: `openai/gpt-4o`) |

**Importante:** não comite o arquivo `.env`. Ele já está no `.gitignore`.

## Execução

### GitHub

**Modo desenvolvimento (tsx, sem build):**

```bash
npm run dev
```

**Build e execução (produção):**

```bash
npm run build
npm start
```

### Coinbase

**Modo desenvolvimento:**

```bash
npm run dev:coinbase
```

**Build e execução (produção):**

```bash
npm run build
npm run start:coinbase
```

### Verificação de tipos (lint)

```bash
npm run lint
```

## Fluxo do script

1. Abre `https://github.com/login` na sessão Browserbase.
2. Preenche **username/email** e **senha** (seletores determinísticos; fallback com `act()` se falhar).
3. Clica em **Sign in**.
4. Verifica se houve **sucesso** (avatar, menu do usuário ou URL diferente de `/login`) via `extract` com Zod.
5. **2FA/OTP:** se a tela de verificação aparecer:
   - Se `GITHUB_OTP` estiver definido no `.env`, usa esse valor.
   - Caso contrário, pede o código via **stdin** no terminal.
6. **Erros:** em caso de captcha, checkpoint ou erro de credenciais, o script imprime uma mensagem clara e encerra com **exit code 1**.
7. **Exit code:** `0` em sucesso, `1` em falha.

## OTP: env vs stdin

- **Por variável de ambiente:** defina `GITHUB_OTP=123456` no `.env` ou exporte antes de rodar (`export GITHUB_OTP=123456`). Útil para CI ou quando você já tem o código.
- **Por stdin:** não defina `GITHUB_OTP`; quando a tela de 2FA for detectada, o script pede no terminal:  
  `Código 2FA/OTP (digite e pressione Enter):`

## Dicas

- **POC sem 2FA:** use uma conta GitHub sem autenticação em duas etapas para testar o fluxo principal sem precisar de OTP.
- **Token em vez de senha:** para automações reais, considere [Personal Access Tokens](https://github.com/settings/tokens) ou fluxos OAuth em vez de login com senha.
- **Captcha/checkpoint:** se o GitHub exibir captcha ou checkpoint, o script detecta, loga e encerra com erro; não tenta resolver automaticamente.
- **Coinbase + reCAPTCHA/puzzle:** o login da Coinbase usa `solveCaptchas: true`. Se a Coinbase exibir um puzzle anti-bot, o script tenta resolver com `act()`; se falhar, exibe o link da sessão Browserbase.
- **Coinbase + verificação de dispositivo:** se a Coinbase enviar email para "verificar seu dispositivo" (dispositivo não reconhecido), o script detecta a tela, mostra instruções no console e **espera** você abrir o email, clicar no botão no mesmo navegador e pressionar Enter antes de continuar.

## Estrutura do projeto

```
├── package.json
├── tsconfig.json
├── .env.example
├── .gitignore
├── README.md
└── src/
    ├── index.ts         # Entrypoint GitHub: valida env, chama login e define exit code
    ├── runCoinbase.ts   # Entrypoint Coinbase: valida env e chama login Coinbase
    ├── githubLogin.ts   # Lógica de automação GitHub (Stagehand, act, extract, 2FA)
    ├── coinbaseLogin.ts # Lógica de automação Coinbase (Stagehand, act, extract, 2FA)
    ├── logger.ts        # Logs dos passos
    └── types.ts         # Tipos (credenciais, resultado, schemas)
```

## Licença

MIT.
