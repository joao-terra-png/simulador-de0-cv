# 01 · Portas lógicas

**Objetivo:** ver as portas lógicas básicas funcionando e montar a tabela-verdade de cada uma.

## Como testar

- **SW0** é a entrada **A** e **SW1** é a entrada **B** (teclas `0` e `1`).
- Os LEDs mostram: **LEDR0** = A E B, **LEDR1** = A OU B, **LEDR2** = A XOR B,
  **LEDR3** = NÃO A, **LEDR4** = NÃO (A E B).
- Passe pelas 4 combinações de A e B e anote a tabela-verdade de cada porta.

## O que observar

- Este circuito não tem `CLOCK_50`: é **combinacional**. A saída muda assim que a entrada muda.
- Na aba **Circuito**, veja as portas desenhadas e os fios mudando de cor (verde = 1, azul = 0).

## Desafios

1. Acenda **LEDR5** com A NOU B (NOR) e **LEDR6** com A XNOR B.
2. Faça um **meio-somador**: a soma de A e B em **LEDR7** e o "vai-um" em **LEDR8**.
3. Use **SW2** como uma terceira entrada C e acenda **LEDR9** quando a **maioria** das três
   entradas estiver ligada.
