// Formatação de preço em reais.
//
// - Faixa de referência (valores inteiros do catálogo): sem centavos,
//   "R$ 190 a R$ 290".
// - Preço de oferta verificada: sempre duas casas decimais — R$ 31,9
//   exibido assim (relato de 31/12/2026) parecia erro; o certo é
//   R$ 31,90. Valor fracionário também ganha as duas casas mesmo fora
//   de oferta, para nunca sair "R$ 31,9".
export function brl(v: number, alwaysCents = false): string {
  const fractionDigits = alwaysCents || v % 1 ? 2 : 0;
  return (
    "R$ " +
    v.toLocaleString("pt-BR", {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    })
  );
}
