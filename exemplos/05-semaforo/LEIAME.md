# 05 · Semáforo (máquina de estados)

**Objetivo:** projetar uma **máquina de estados** com temporização.

## Como testar

- O semáforo fica 5 s no **verde** (LEDR2…0), 2 s no **amarelo** (LEDR5) e 5 s no
  **vermelho** (LEDR9…7). O HEX0 conta os segundos dentro de cada estado.
- Segure **KEY0** (tecla `R`) para reiniciar.
- Deixe a velocidade em **Tempo real**: o simulador roda a 50 MHz, então 1 s é 1 s de verdade.

## O que observar

- Os estados são um `enum` (`VERDE`, `AMARELO`, `VERMELHO`). No painel **Sinais internos**,
  observe `estado` e `segundos`.
- O "tique" de 1 segundo é um contador que conta 50 milhões de ciclos do `CLOCK_50`.

## Desafios

1. Botão de pedestre: ao apertar **KEY1** no verde, passe para o amarelo no próximo segundo.
2. Modo noturno: com **SW9** ligada, o amarelo pisca (1 s aceso, 1 s apagado) e os outros
   ficam apagados.
3. Mostre em **HEX1** a letra do estado (`G`, `A` ou `r`).
