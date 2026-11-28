# 03 · Somador de 4 bits

**Objetivo:** somar dois números binários e usar **módulos** (hierarquia) no Verilog.

## Como testar

- **A** = SW3…SW0 (mostrado no HEX5) e **B** = SW7…SW4 (no HEX4).
- A soma aparece em hexadecimal no HEX1 e HEX0, e em binário nos LEDs (LEDR4 é o vai-um).
- Tente 7 + 8, 15 + 1 e 15 + 15. Quando o vai-um acende?

## O que observar

- O decodificador agora é o módulo `hex7seg`, usado **quatro vezes**. Na aba **Circuito**,
  clique numa instância (por exemplo `mostra_a`) para entrar nela; a trilha no alto volta ao `top`.
- `soma` tem 5 bits: com só 4, o vai-um seria perdido.

## Desafios

1. Com **SW9** ligada, calcule **A − B** em complemento de dois (dica: `a + ~b + 1`).
2. Acenda **LEDR9** quando houver **overflow** na soma de números com sinal.
3. Monte o somador com quatro módulos `somador_completo` (soma de 1 bit com vai-um) em cascata,
   em vez de usar o `+`. Compare os circuitos na aba Circuito.
