const nodemailer = require("nodemailer");
const logger = require("./logger");
const mail = require("../config/mail");

let transporter = null;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.secure,
      auth: mail.user ? { user: mail.user, pass: mail.pass } : undefined,
    });
  }
  return transporter;
}

/**
 * Send an email, optionally with attachments.
 * When mail is not configured it only logs ("log" mode) and nothing is sent.
 *
 * @param {{to: string, subject: string, text: string,
 *          attachments?: Array<{filename: string, content: Buffer, contentType?: string}>}} msg
 * @returns {Promise<{queued: boolean, mode: "log"|"smtp", messageId?: string}>}
 */
async function sendMail({ to, subject, text, attachments = [] }) {
  if (!mail.enabled || !mail.host) {
    logger.info("Mailer invoked (log mode)", {
      to,
      subject,
      length: text ? text.length : 0,
      attachments: attachments.length,
    });
    return { queued: true, mode: "log" };
  }

  const info = await getTransporter().sendMail({
    from: mail.from,
    to,
    subject,
    text,
    attachments,
  });
  logger.info("Email sent", { to, subject, messageId: info.messageId });
  return { queued: false, mode: "smtp", messageId: info.messageId };
}

module.exports = { sendMail };
