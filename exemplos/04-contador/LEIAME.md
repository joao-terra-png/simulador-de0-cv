# 04 · Contador

**Objetivo:** usar **registradores** (`always_ff`) e dividir o clock de 50 MHz.

## Como testar

- Ligue **SW0** para contar. O valor aparece nos LEDs (binário) e em HEX3…HEX0 (hexadecimal).
- Com **SW1** ligada, o contador soma 10 em vez de 1.
- Segure **KEY0** (tecla `R`) para zerar.

## O que observar

- Na placa real o contador muda cerca de 3 vezes por segundo. Na simulação, o `` `ifdef SIM ``
  usa um divisor menor (cerca de 1000 passos por segundo) para você ver a contagem correr.
- No painel **Sinais internos**, marque **Gravar forma de onda** e observe `div` e `cnt`.
  Use **Passo: 1 ciclo** para ver o divisor avançar ciclo a ciclo.

## Desafios

1. Com **SW2** ligada, conte para **baixo**.
2. Faça um contador **decimal** (BCD): cada display vai de 0 a 9.
3. Faça um **relógio** mm:ss nos displays HEX3…HEX0 (lembre de tirar o `` `ifdef SIM ``
   para ter segundos de verdade).
