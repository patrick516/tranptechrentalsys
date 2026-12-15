// Appreciation wording based on how much of a Systems job has been paid.
//   balance 0            → full thanks for having business with us
//   paid >= half charged → short thank-you + remaining balance
//   paid < half          → standard receipt with balance due
const { formatKwacha: mk } = require("../../utils/money");

/**
 * @param {object} p
 * @param {number} p.charged  total quoted/charged for the job
 * @param {number} p.paid     confirmed payments so far (including this one)
 * @returns {{tier: "SETTLED"|"MAJORITY"|"PARTIAL", paidRatio: number,
 *            balance: number, headline: string, message: string}}
 */
function appreciationFor({ charged, paid }) {
  const total = Number(charged) || 0;
  const paidTotal = Number(paid) || 0;
  const balance = Math.max(0, total - paidTotal);
  const paidRatio = total > 0 ? paidTotal / total : 0;

  if (balance === 0 && total > 0) {
    return {
      tier: "SETTLED",
      paidRatio: 1,
      balance: 0,
      headline: "Fully settled — thank you!",
      message:
        "Thank you for having business with us! It was a pleasure working with you.",
    };
  }

  if (paidRatio >= 0.5) {
    return {
      tier: "MAJORITY",
      paidRatio,
      balance,
      headline: "Thank you for your payment!",
      message: `Thank you for your payment of ${mk(paidTotal)}. A balance of ${mk(balance)} remains — we appreciate your business.`,
    };
  }

  return {
    tier: "PARTIAL",
    paidRatio,
    balance,
    headline: "Payment received",
    message: `We received ${mk(paidTotal)} of ${mk(total)}. Balance due: ${mk(balance)}.`,
  };
}

module.exports = { appreciationFor };
