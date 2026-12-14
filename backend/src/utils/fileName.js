// Download-filename helpers. HTTP header values only accept latin1, so file
// names are folded to ASCII: accents are stripped ("Béatrice" → "Beatrice")
// and every unsafe run becomes a single underscore ("Moreen Chistonga" →
// "Moreen_Chistonga"). Hyphens are kept so codes and dates survive intact
// ("C-0002", "2026-12-14").

/** ASCII-safe file-name fragment, or "" when nothing usable is left. */
function safeFileNamePart(value, maxLength = 60) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9-]+/g, "_")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, maxLength)
    .replace(/[-_]+$/g, "");
}

/** "AmountDue_Moreen_Chistonga_C-0002_2026-12-14.pdf" */
function amountDueFileName(customer, asOf) {
  const parts = [
    "AmountDue",
    safeFileNamePart(customer?.name),
    safeFileNamePart(customer?.code),
    safeFileNamePart(asOf),
  ].filter(Boolean);
  return `${parts.join("_")}.pdf`;
}

module.exports = { safeFileNamePart, amountDueFileName };
