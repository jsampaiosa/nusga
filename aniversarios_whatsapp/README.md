# Parabéns automáticos pelo WhatsApp do PC 🎉

Todo dia o script verifica quem da sua agenda do Google faz aniversário e manda
uma mensagem de parabéns pelo WhatsApp do seu computador.

O que ele faz:
- Usa o **apelido** do contato, se houver; senão, o **primeiro nome**.
- Sorteia uma mensagem de `mensagens.txt`, para não ficar repetitivo.
- Prefere o **celular** quando o contato tem mais de um número.
- Nunca manda duas vezes para a mesma pessoa no mesmo dia (`enviados.csv`).
- Quem nasceu em 29/02 recebe em 28/02 nos anos que não são bissextos.

## 1. O que você precisa

- **Python 3** instalado ([python.org](https://www.python.org/downloads/) — no
  Windows, marque *"Add Python to PATH"* na instalação).
- **WhatsApp** aberto e logado no PC: o app do WhatsApp para Windows/Mac
  ou o WhatsApp Web no navegador.
- Os **aniversários preenchidos** nos seus contatos do Google.

Instale a única dependência (abra o Prompt de Comando / Terminal):

```
pip install pyautogui
```

## 2. Exporte seus contatos

1. Acesse [contacts.google.com](https://contacts.google.com).
2. No menu da esquerda, clique em **Exportar**.
3. Escolha **Todos os contatos** (ou um marcador) e **CSV do Google**.
4. Salve o arquivo nesta pasta com o nome **`contatos.csv`**.

> Exporte de novo sempre que adicionar contatos ou aniversários.
> O `contatos.csv` fica só no seu PC: ele está no `.gitignore` e nunca vai para o GitHub.

## 3. Teste

Veja quem faz aniversário hoje, sem enviar nada:

```
python parabens.py --teste
```

Simule outro dia para conferir que está achando as pessoas:

```
python parabens.py --teste --data 25/12
```

Na primeira vez, envie no **modo manual**: o script abre a conversa com a
mensagem pronta e **você** aperta Enter no WhatsApp:

```
python parabens.py --manual
```

Funcionou? Agora deixe o script enviar sozinho:

```
python parabens.py
```

> Durante o envio automático, **não mexa no mouse nem no teclado**. Para
> interromper, leve o mouse rapidamente a um dos cantos da tela.

No Windows você também pode simplesmente dar dois cliques em `parabens.bat`.

## 4. Personalize as mensagens

Edite `mensagens.txt`. Cada parágrafo (separado por uma linha em branco) é uma
mensagem, e `{nome}` é trocado pelo nome da pessoa.

## 5. Opções

| Opção | O que faz |
|---|---|
| `--teste` | Só lista os aniversariantes, não abre o WhatsApp |
| `--manual` | Abre a conversa com a mensagem pronta; você aperta Enter |
| `--sim` | Envia sem pedir confirmação (use no agendamento) |
| `--web` | Usa o WhatsApp Web no navegador em vez do app |
| `--grupo Família` | Só envia para quem tem esse marcador no Google Contatos (pode repetir) |
| `--espera 30` | Segundos esperando o WhatsApp abrir antes de enviar (padrão: 20) |
| `--data 25/12` | Simula outra data |
| `--contatos arquivo.csv` | Usa outro arquivo de contatos |

## 6. Agende para rodar todo dia

O PC precisa estar **ligado, com a tela desbloqueada e o WhatsApp logado** no
horário agendado (o script usa o teclado para apertar Enter).

### Windows — Agendador de Tarefas

1. Descubra onde está o Python: no Prompt de Comando, rode `where python`.
2. Abra o **Agendador de Tarefas** → **Criar Tarefa Básica…**
3. Nome: `Parabéns WhatsApp` → Disparador: **Diariamente**, às 09:00.
4. Ação: **Iniciar um programa**
   - Programa/script: o caminho do `python.exe` do passo 1
   - Adicione argumentos: `parabens.py --sim`
   - Iniciar em: o caminho desta pasta (ex.: `C:\Users\voce\aniversarios_whatsapp`)
5. Concluir. Depois, nas **Propriedades** da tarefa → aba **Configurações**,
   marque *"Executar a tarefa assim que possível após uma inicialização agendada
   ser perdida"*, para enviar mesmo se o PC estava desligado às 9h.

### Mac

1. Em **Ajustes do Sistema → Privacidade e Segurança → Acessibilidade**,
   autorize o **Terminal** (necessário para apertar Enter).
2. No Terminal, rode `crontab -e` e adicione a linha (troque o caminho):

```
0 9 * * * cd /Users/voce/aniversarios_whatsapp && /usr/bin/python3 parabens.py --sim >> log.txt 2>&1
```

## Formatos aceitos

- **Aniversário:** `1990-05-23`, `--05-23` (sem ano), `23/05/1990`, `23/05`.
- **Telefone:** `(11) 98765-4321`, `011 98765-4321`, `0 15 11 98765-4321`,
  `+55 11 98765-4321`. Números sem `+` são tratados como brasileiros (DDI 55);
  números estrangeiros precisam do `+` e do código do país.

## Observação

O WhatsApp não tem API oficial para contas pessoais. O script só abre o seu
próprio WhatsApp e aperta Enter por você, uma mensagem por vez. É uso pessoal,
em pouca quantidade. Não use para disparo em massa, que pode levar o WhatsApp a
bloquear o número.
