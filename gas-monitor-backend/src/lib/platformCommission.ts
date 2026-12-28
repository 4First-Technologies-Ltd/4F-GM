/** 4FG's commission on a delivery is the part of the fee the rider is not paid. */
export const riderCommission = (fee: number | null | undefined, riderPay: number | null | undefined) =>
  Math.round(((fee ?? 0) - (riderPay ?? 0)) * 100) / 100;
