// WhatsApp Business Cloud API client.
// Sends free-form text (allowed only inside a 24-hour customer service
// window) or an approved template (outside it), and reports delivery status.
//
// Nothing here runs until WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID
// are filled in .env with real values from Meta.
const config = require("../../config/whatsapp");
const logger = require("../../lib/logger");
const { metaTemplateName } = require("./templates");
const { buildWhatsAppLink } = require("./link");

const API_BASE = `https://graph.facebook.com/${config.apiVersion}`;

class WhatsAppNotConfiguredError extends Error {
  constructor() {
    super("WhatsApp Cloud API is not configured (missing access token or phone number id)");
    this.code = "WHATSAPP_NOT_CONFIGURED";
    this.status = 503;
  }
}

function assertConfigured() {
  if (!config.isConfigured()) throw new WhatsAppNotConfiguredError();
}

async function callGraph(path, payload) {
  assertConfigured();
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = json?.error?.message || `WhatsApp API returned ${res.status}`;
    const err = new Error(detail);
    err.status = res.status;
    err.code = json?.error?.code || "WHATSAPP_API_ERROR";
    throw err;
  }
  return json;
}

// Free-form text. Only valid inside the 24-hour service window.
async function sendText(toPhone, body) {
  const json = await callGraph(`/${config.phoneNumberId}/messages`, {
    messaging_product: "whatsapp",
    to: toPhone,
    type: "text",
    text: { preview_url: false, body },
  });
  return {
    providerMessageId: json?.messages?.[0]?.id || null,
    status: "SENT",
    channel: "WHATSAPP",
  };
}

// Pre-approved template with ordered variables. Use outside the window.
async function sendTemplate(toPhone, templateKey, vars = {}) {
  const name = metaTemplateName(templateKey);
  if (!name) {
    throw Object.assign(new Error(`No WhatsApp template for key ${templateKey}`), {
      status: 400,
      code: "WHATSAPP_TEMPLATE_UNKNOWN",
    });
  }
  const components = [
    {
      type: "body",
      parameters: buildParameters(templateKey, vars),
    },
  ];
  const json = await callGraph(`/${config.phoneNumberId}/messages`, {
    messaging_product: "whatsapp",
    to: toPhone,
    type: "template",
    template: { name, language: { code: "en" }, components },
  });
  return {
    providerMessageId: json?.messages?.[0]?.id || null,
    status: "SENT",
    channel: "WHATSAPP",
  };
}

function buildParameters(templateKey, vars) {
  const { buildTemplateParams } = require("./templates");
  return (buildTemplateParams(templateKey, vars) || []).map((value) => ({
    type: "text",
    text: value,
  }));
}

// Sends the right thing for the key: template when known, text otherwise.
async function send({ toPhone, templateKey, vars, body }) {
  if (templateKey && metaTemplateName(templateKey)) {
    return sendTemplate(toPhone, templateKey, vars || {});
  }
  return sendText(toPhone, body || "");
}

// Falls back to a wa.me link when the API is not configured or refuses.
async function sendOrLink({ toPhone, templateKey, vars, body }) {
  try {
    return await send({ toPhone, templateKey, vars, body });
  } catch (err) {
    logger.warn("WhatsApp send failed, falling back to wa.me link", {
      code: err.code,
      message: err.message,
    });
    return {
      channel: "WHATSAPP",
      status: "LINK",
      waLink: buildWhatsAppLink(toPhone, body || ""),
      error: err.message,
    };
  }
}

// Sends a document (e.g. the invoice PDF) in two Graph API steps: upload the
// bytes to the phone number's media store, then send a document message that
// references the media id. Works without a public URL for the file.
async function sendDocumentBuffer(toPhone, { buffer, mimeType = "application/pdf", filename = "document.pdf" }) {
  assertConfigured();

  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mimeType }), filename);
  form.append("messaging_product", "whatsapp");
  form.append("type", "document");

  const upRes = await fetch(`${API_BASE}/${config.phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.accessToken}` },
    body: form,
  });
  const upJson = await upRes.json().catch(() => ({}));
  if (!upRes.ok) {
    const detail = upJson?.error?.message || `WhatsApp media upload returned ${upRes.status}`;
    const err = new Error(detail);
    err.status = upRes.status;
    err.code = upJson?.error?.code || "WHATSAPP_MEDIA_ERROR";
    throw err;
  }
  const mediaId = upJson.id;
  if (!mediaId) {
    const err = new Error("WhatsApp media upload returned no media id");
    err.status = 502;
    err.code = "WHATSAPP_MEDIA_ERROR";
    throw err;
  }

  const json = await callGraph(`/${config.phoneNumberId}/messages`, {
    messaging_product: "whatsapp",
    to: toPhone,
    type: "document",
    document: { id: mediaId, filename },
  });
  return {
    providerMessageId: json?.messages?.[0]?.id || null,
    status: "SENT",
    channel: "WHATSAPP",
  };
}

// Delivery/read status and inbound replies, used by the webhook.
// Every inbound type is mapped to something displayable — media without a
// caption becomes a "[type]" placeholder and truly unknown payloads become
// "[unsupported message]", so nothing crashes and nothing is dropped.
function inboundBody(msg) {
  if (msg.text?.body) return { kind: msg.type || "text", body: msg.text.body };
  if (msg.button?.text) return { kind: "button", body: msg.button.text };
  if (msg.interactive?.button_reply?.title) {
    return { kind: "interactive", body: msg.interactive.button_reply.title };
  }
  if (msg.interactive?.list_reply?.title) {
    return { kind: "interactive", body: msg.interactive.list_reply.title };
  }
  if (msg.image) return { kind: "image", body: msg.image.caption || "[image]" };
  if (msg.document) {
    const name = msg.document.filename ? `: ${msg.document.filename}` : "";
    return {
      kind: "document",
      body: msg.document.caption || `[document${name}]`,
    };
  }
  if (msg.location) {
    const loc = msg.location;
    return {
      kind: "location",
      body: [loc.name, loc.address].filter(Boolean).join(", ") || "[location]",
    };
  }
  if (msg.audio) return { kind: "audio", body: "[audio]" };
  if (msg.video) return { kind: "video", body: msg.video.caption || "[video]" };
  if (msg.sticker) return { kind: "sticker", body: "[sticker]" };
  if (msg.reaction) {
    return {
      kind: "reaction",
      body: msg.reaction.emoji
        ? `[reaction: ${msg.reaction.emoji}]`
        : "[reaction]",
    };
  }
  if (msg.contacts) return { kind: "contacts", body: "[contact card]" };
  if (msg.system) return { kind: "system", body: "[system event]" };
  return {
    kind: msg.type || "unknown",
    body: `[${msg.type || "unsupported message"}]`,
  };
}

function parseStatusWebhook(body = {}) {
  const updates = [];
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const status of value.statuses || []) {
        updates.push({
          providerMessageId: status.id,
          status: (status.status || "").toUpperCase(),
          timestamp: status.timestamp ? Number(status.timestamp) : null,
          error: status.errors?.[0]?.title || "",
        });
      }
      for (const msg of value.messages || []) {
        const { kind, body: text } = inboundBody(msg);
        updates.push({
          type: "INBOUND",
          kind,
          providerMessageId: msg.id,
          from: msg.from,
          body: text,
          timestamp: msg.timestamp ? Number(msg.timestamp) : null,
        });
      }
    }
  }
  return updates;
}

module.exports = {
  WhatsAppNotConfiguredError,
  isConfigured: config.isConfigured,
  isEnabled: config.isEnabled,
  send,
  sendText,
  sendTemplate,
  sendOrLink,
  sendDocumentBuffer,
  parseStatusWebhook,
};
