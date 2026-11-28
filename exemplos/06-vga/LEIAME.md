# 06 · Vídeo VGA

**Objetivo:** gerar o sinal de vídeo VGA 640x480 a 60 Hz: sincronismos e cores.

## Como testar

- **SW1** e **SW0** escolhem o padrão: barras coloridas, xadrez, degradê ou um quadrado que quica.
- O monitor mostra "Sem sinal" se os sincronismos pararem: experimente quebrar o `VGA_HS`.
- **KEY0** reinicia; os LEDs mostram o número do quadro.

## O que observar

- `h` e `v` contam pixels e linhas. A imagem visível são os primeiros 640 × 480; o resto é
  pórtico e sincronismo (total de 800 × 525).
- O clock de pixel `vga_clk` (25 MHz) é o `CLOCK_50` dividido por 2.
- Use **Passo: 1 quadro VGA** para avançar exatamente uma imagem.

## Desafios

1. Faça um xadrez com casas de 64 pixels em vez de 32.
2. Mova o quadrado com os botões **KEY3…KEY1** em vez de deixá-lo quicar.
3. Desenhe uma borda branca de 4 pixels em volta da tela.
