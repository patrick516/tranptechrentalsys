module.exports = {
  enabled: process.env.MAIL_ENABLED === "true",
  from: process.env.MAIL_FROM || "no-reply@tranptech.mw",
  host: process.env.SMTP_HOST || "",
  port: Number(process.env.SMTP_PORT || 587),
  // true only for port 465; port 587 uses STARTTLS (secure: false).
  secure: process.env.SMTP_SECURE === "true",
  user: process.env.SMTP_USER || "",
  pass: process.env.SMTP_PASS || "",
};
