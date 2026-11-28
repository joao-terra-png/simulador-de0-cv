# 02 · Decodificador de 7 segmentos

**Objetivo:** entender como um número de 4 bits vira o desenho de um dígito no display.

## Como testar

- As chaves **SW3…SW0** formam um número de 0 a 15, mostrado em hexadecimal no **HEX0**.
- Os LEDs repetem as chaves, para você conferir o valor em binário.

## O que observar

- Na DE0-CV os segmentos são **ativos em 0**: o bit 0 acende o segmento. A ordem dos bits é
  `gfedcba` (bit 6 = segmento g, bit 0 = segmento a).
- O `case` vira uma pequena tabela (uma memória ROM). Veja na aba **Circuito**.

## Desafios

1. Mostre **SW7…SW4** no **HEX1**. Dica: transforme o `case` num módulo `hex7seg` e use duas
   instâncias dele.
2. Com **SW9** ligada, mostre o número em **decimal** nos displays HEX1 e HEX0 (de 00 a 15).
3. Com **SW8** ligada, apague todos os displays.
