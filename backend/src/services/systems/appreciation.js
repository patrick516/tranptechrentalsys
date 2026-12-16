// Appreciation wording based on how much of a Systems job has been paid.
//   balance 0            → full thanks for having business with us
//   paid >= half charged → short thank-you + remaining balance
//   paid < half          → standard receipt with balance due
//
// Receipts pass thisAmount (the one payment the receipt proves) so the
// thank-you only ever names that amount — never a sum of other receipts.
// Invoices omit it and get the combined total.
const { formatKwacha: mk } = require("../../utils/money");

/**
 * @param {object} p
 * @param {number} p.charged     total quoted/charged for the job
 * @param {number} p.paid        confirmed payments so far (including this one)
 * @param {number|null} [p.thisAmount] the single payment this document proves
 * @returns {{tier: "SETTLED"|"MAJORITY"|"PARTIAL", paidRatio: number,
 *            balance: number, headline: string, message: string}}
 */
function appreciationFor({ charged, paid, thisAmount = null }) {
  const total = Number(charged) || 0;
  const paidTotal = Number(paid) || 0;
  const balance = Math.max(0, total - paidTotal);
  const paidRatio = total > 0 ? paidTotal / total : 0;
  const forOne = thisAmount != null;
  const amount = forOne ? Number(thisAmount) : paidTotal;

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
      message: `Thank you for your payment of ${mk(amount)}. A balance of ${mk(balance)} remains — we appreciate your business.`,
    };
  }

  return {
    tier: "PARTIAL",
    paidRatio,
    balance,
    headline: "Payment received",
    message: forOne
      ? `We received ${mk(amount)} towards this job. Balance due: ${mk(balance)}.`
      : `We received ${mk(paidTotal)} of ${mk(total)}. Balance due: ${mk(balance)}.`,
  };
}

module.exports = { appreciationFor };
