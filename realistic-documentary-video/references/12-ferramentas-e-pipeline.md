# 12 — Ferramentas e pipeline (Modo B)

## Sumário
1. Princípio: a skill é independente de ferramenta
2. Mapa de etapas → tipos de ferramenta
3. Se o ambiente tiver o MCP do vidIQ
4. Outras skills que podem existir no ambiente
5. Política de créditos e autorização
6. Estrutura de pastas e nomes de arquivo
7. Receitas de ffmpeg (testadas)

---

## 1. Princípio: a skill é independente de ferramenta

Ferramentas mudam de nome, preço e capacidade com frequência. O método desta skill (pesquisa, procedência, roteiro, rótulos, QA) vale para qualquer uma. Antes de usar uma ferramenta:
1. verifique se ela está realmente disponível no ambiente (não presuma);
2. leia a descrição atual dela (modelos, durações, preços, limites);
3. escolha pela adequação ao plano, não pela novidade.

Se nenhuma ferramenta de geração ou edição estiver disponível, trabalhe no Modo A (dossiê) e diga isso ao usuário.

---

## 2. Mapa de etapas → tipos de ferramenta

| Etapa | Tipo de ferramenta | Observações |
|---|---|---|
| Pesquisa | Busca na web, leitura de páginas, bases acadêmicas | Abra as fontes; não confie em resumos |
| Estudo de referências | Transcrição de vídeos, busca de vídeos e canais | Para medir método (ppm, estrutura), não para copiar |
| Imagens reais | Acervos institucionais, bancos de imagens, buscadores de b-roll | Licença conferida no item |
| Quadros-chave | Geração de imagem | Aprovar composição antes de gerar vídeo |
| Reconstruções em vídeo | Geração de vídeo (texto para vídeo, imagem para vídeo, quadro inicial e final) | Clipes curtos; uma ação por clipe |
| Narração | Síntese de voz (TTS) ou gravação | Mesma voz e configurações em todo o vídeo |
| Música | Biblioteca licenciada, compositor ou geração de música com direitos comerciais | Guardar licença |
| Efeitos sonoros | Bibliotecas ou geração de efeitos | Foley honesto |
| Montagem | Editor (DaVinci Resolve, Premiere, CapCut, Descript), ferramentas de composição ou ffmpeg | Projeto editável arquivado |
| Legendas | Transcrição automática + revisão humana | Revisar nomes e números |
| Thumbnail | Design (Canva, editores) ou geração de imagem + edição | Honesta e legível no celular |
| Publicação e análise | Painel da plataforma ou ferramentas conectadas | Só com autorização |

---

## 3. Se o ambiente tiver o MCP do vidIQ

Alguns ambientes têm ferramentas do vidIQ conectadas. Quando estiverem disponíveis (confira a lista de ferramentas do ambiente e a descrição atual de cada uma), elas cobrem boa parte do pipeline:

| Necessidade | Ferramenta (nome típico) | Uso nesta skill |
|---|---|---|
| Estudar vídeos de referência | `vidiq_video_transcript`, `vidiq_youtube_search`, `vidiq_channel_videos`, `vidiq_outliers` | Medir ppm, estrutura e ganchos de referências; achar temas com demanda |
| Buscar b-roll real | `vidiq_find_broll` | Primeira opção antes de gerar (P1/P2); conferir licença e espécie |
| Gerar quadros-chave | `vidiq_image_generate` | Aprovar composição de reconstruções P5/P6 |
| Gerar clipes de vídeo | `vidiq_generate_video` (vários modelos) | Só para lacunas P5/P6; prompts em camadas; pedir orçamento antes (`quoteOnly`) |
| Narração | `vidiq_voiceover_list_voices`, `vidiq_voiceover_generate` | Testar vozes; gerar por blocos |
| Música | `vidiq_generate_music` | Conferir direitos de uso |
| Efeitos sonoros | `vidiq_sound_effect_search`, `vidiq_sound_effect_generate` | Foley honesto |
| Montagem | `vidiq_compose`, `vidiq_edit_media` | Montar cenas, voz, música e legendas |
| Títulos e thumbnails | `vidiq_generate_titles`, `vidiq_score_title`, `vidiq_generate_thumbnail`, `vidiq_score_thumbnail` | Gerar opções e depois aplicar o teste de honestidade da promessa |
| Capítulos | `vidiq_generate_video_chapters` | Conferir contra o vídeo final |
| Análise pós-publicação | `vidiq_video_stats`, `vidiq_channel_analytics` | Relatório pós-publicação |
| Publicação | `vidiq_video_upload`, `vidiq_update_video` | **Somente com autorização explícita** |

Cuidados específicos:
- Ferramentas de geração consomem créditos: use o modo de orçamento quando existir, apresente o custo e espere o "sim" do usuário.
- Sempre aplique o bloco de estilo, a ficha de precisão e o checklist de artefatos aos clipes gerados, qualquer que seja o modelo.
- Ferramentas de geração de vídeo com múltiplas cenas podem planejar cenas e narração automaticamente; revise o plano contra o fact log e o storyboard antes de aprovar.

---

## 4. Outras skills que podem existir no ambiente

Se estiverem instaladas, podem complementar etapas específicas (use-as subordinadas às regras desta skill):
- skills de modelos de vídeo específicos (Veo, Kling, Runway, Luma) para detalhes de prompt de cada modelo;
- skills de voz e música com IA;
- skills de roteiro curto, thumbnail, publicação no YouTube e metadados;
- skills de edição (CapCut, Descript) e de cortes para Shorts.

As regras de procedência, rotulagem e checagem desta skill continuam valendo sobre qualquer outra.

---

## 5. Política de créditos e autorização

1. **Orçar antes de gerar:** liste os planos a gerar, o modelo, a duração e o custo estimado de cada um, e o total.
2. **Pedir autorização explícita** antes do primeiro gasto e sempre que o orçamento aprovado for ultrapassar.
3. **Limitar tentativas:** de 2 a 4 por plano; se falhar, mude a estratégia em vez de insistir.
4. **Registrar custos** em cada cartão de prompt e somar no dossiê.
5. **Nunca comprar ativos, assinar serviços ou publicar** sem autorização explícita.
6. **Relatar com honestidade:** o que foi gerado, o que falhou, quanto custou.

---

## 6. Estrutura de pastas e nomes de arquivo

```
[id]_[tema]/
├── 01_briefing.md
├── 02_pesquisa/
│   ├── fact-log.csv
│   └── fontes/                    (PDFs e capturas das fontes, quando permitido)
├── 03_roteiro/
│   ├── roteiro-av_v01.md
│   └── guia-pronuncia.md
├── 04_storyboard/
│   ├── storyboard_v01.csv
│   └── prompt-cards/
├── 05_assets/
│   ├── P1_P2_real/
│   ├── P3_cientifico/
│   ├── P4_graficos/
│   ├── P5_P6_reconstrucoes/
│   └── licencas.csv
├── 06_audio/
│   ├── vo/  mx/  sfx/  amb/
│   └── mix/
├── 07_projeto/                     (projeto editável do editor)
├── 08_exports/
├── 09_thumbnail/
├── 10_publicacao/
│   ├── descricao.md
│   └── legendas/
└── 11_pos-publicacao/
```

Nomes: `[id]_[tema]_[tipo]_v[nn]_[aaaa-mm-dd].[ext]`, por exemplo `017_polvo_roteiro-av_v03_2026-12-06.md`. Nunca sobrescreva versões aprovadas.

---

## 7. Receitas de ffmpeg (testadas)

Testadas com ffmpeg 6.1. Ajuste caminhos de arquivo e fonte. No Windows e no macOS, troque o caminho da fonte por uma fonte instalada no sistema.

### 7.1 Abaixar a música sob a narração e normalizar o loudness
```bash
ffmpeg -i narracao.wav -i musica.wav -filter_complex \
"[0:a]aformat=channel_layouts=stereo,asplit=2[vo][sc];\
[1:a]volume=0.5[mx];\
[mx][sc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=400[duck];\
[vo][duck]amix=inputs=2:duration=first:normalize=0,\
loudnorm=I=-14:TP=-1.5:LRA=11[out]" \
-map "[out]" -ar 48000 mix.wav
```
`threshold` mais baixo e `ratio` mais alto = música abaixa mais quando a voz entra. `release` controla quanto tempo a música demora para voltar.

### 7.2 Medir loudness e pico real
```bash
ffmpeg -nostats -i mix.wav -af ebur128=peak=true -f null -
```
Leia `I:` (loudness integrado) e `Peak:` no resumo final.

### 7.3 Rótulo "Reconstrução artística" nos primeiros 3 segundos
```bash
ffmpeg -i reconstrucao.mp4 -vf "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:\
text='Reconstrução artística':fontsize=h*0.032:fontcolor=white@0.9:\
x=w*0.04:y=h*0.90:box=1:boxcolor=black@0.35:boxborderw=10:\
enable='between(t,0,3)'" -c:v libx264 -crf 18 -pix_fmt yuv420p -c:a copy reconstrucao_rotulada.mp4
```
No vertical (9:16), suba o rótulo para fora da zona de interface (por exemplo, `y=h*0.72`).

### 7.4 Movimento lento em foto (efeito Ken Burns)
```bash
ffmpeg -loop 1 -i foto.jpg -vf "scale=3840:-2,\
zoompan=z='min(zoom+0.0008,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':\
d=150:s=1920x1080:fps=30,format=yuv420p" -t 5 -c:v libx264 -crf 18 foto_movimento.mp4
```
Escalar a foto antes (`scale=3840`) evita tremulação no zoom. `d` = número de quadros (150 = 5 s a 30 fps).

### 7.5 Horizontal → vertical com fundo desfocado do próprio plano
```bash
ffmpeg -i plano_16x9.mp4 -filter_complex \
"[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2[bg];\
[0:v]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p" \
-c:v libx264 -crf 20 -c:a copy plano_9x16.mp4
```
Use só quando não for possível recompor o enquadramento.

### 7.6 Queimar legendas (Shorts)
```bash
ffmpeg -i video_9x16.mp4 -vf "subtitles=legendas.srt:\
force_style='FontName=DejaVu Sans,FontSize=16,Outline=2,Shadow=0,MarginV=420'" \
-c:v libx264 -crf 20 -c:a copy video_9x16_legendado.mp4
```
`MarginV` alto mantém a legenda acima da zona de interface inferior.

### 7.7 Juntar clipes (reencodando para uniformizar)
```bash
printf "file '%s'\n" clipe01.mp4 clipe02.mp4 clipe03.mp4 > lista.txt
ffmpeg -f concat -safe 0 -i lista.txt -c:v libx264 -crf 18 -pix_fmt yuv420p -r 30 montagem.mp4
```

### 7.8 Juntar imagem final e mix de áudio
```bash
ffmpeg -i montagem.mp4 -i mix.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 320k -ar 48000 -shortest final.mp4
```

### 7.9 Extrair quadros para QA (teste do print e artefatos)
```bash
mkdir -p qa
ffmpeg -i final.mp4 -vf fps=1 qa/q_%04d.jpg                                   # 1 quadro por segundo
ffmpeg -i final.mp4 -vf "select='gt(scene,0.3)'" -fps_mode vfr qa/corte_%03d.jpg   # 1 quadro por corte
```
Revise os quadros de reconstruções procurando os itens do checklist de artefatos.

### 7.10 Exportação de entrega (YouTube 1080p)
```bash
ffmpeg -i master.mov -c:v libx264 -preset slow -crf 17 -profile:v high -pix_fmt yuv420p \
-c:a aac -b:a 320k -ar 48000 -movflags +faststart entrega_youtube_1080p.mp4
```
