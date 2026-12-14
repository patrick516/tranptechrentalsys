// Invoice viewer: shows the generated PDF and shares it with the customer on
// WhatsApp. Opening from Payments auto-shares to the number used for the
// payment; when WhatsApp cannot deliver, copy-PDF and wa.me chat fallbacks
// are offered so the invoice still reaches the customer. Prefilled WhatsApp
// and email texts are displayed for editing and manual copy either way.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  MessageCircle,
  Send,
} from "lucide-react";
import { apiBlob, apiRequest } from "../../api/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface ShareResult {
  delivered: boolean;
  reason: string;
  phone: string;
  error: string;
  waLink: string;
  alreadyShared: boolean;
  sharedAt: string | null;
  message: string;
  emailSubject: string;
  emailBody: string;
  emailLink: string;
  emailTo: string;
}

interface InvoiceViewerDialogProps {
  docId: string | null;
  title: string;
  /** Send to the payment/primary number as soon as the dialog opens. */
  autoShare?: boolean;
  onClose: () => void;
}

const REASON_LABELS: Record<string, string> = {
  WHATSAPP_DISABLED: "WhatsApp sending is turned off on this server.",
  LINK_MODE: "WhatsApp runs in link mode — open the chat to send it manually.",
  WHATSAPP_NOT_CONFIGURED:
    "The WhatsApp API is not configured on this server.",
  SEND_FAILED:
    "WhatsApp could not take the file — the number may not be on WhatsApp.",
  WHATSAPP_OPT_OUT: "This contact has opted out of WhatsApp messages.",
  SMS_OPT_OUT: "This contact has opted out of messages.",
  NO_CONTACT: "No matching contact found for this customer.",
  NO_PHONE: "No phone number is available for this invoice.",
  UNKNOWN_CHANNEL: "This contact cannot receive WhatsApp messages.",
  REQUEST_FAILED: "The share request failed.",
};

function shareDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Title looks like "INV-0001 · MK 20,000 · 2026-11-30" — derive sensible
// prefilled texts before the first share response arrives.
function textsFromTitle(title: string): {
  message: string;
  emailSubject: string;
  emailBody: string;
} {
  const parts = title.split("·").map((s) => s.trim());
  const number = parts[0] || "Invoice";
  const amount = parts[1] || "";
  const date = parts[2] || "";
  const forAmount = amount ? ` for ${amount}` : "";
  const onDate = date ? ` dated ${date}` : "";
  return {
    message: `Hello! Here is your invoice ${number}${forAmount}${onDate}. Please find the PDF attached. Thank you!`,
    emailSubject: `Invoice ${number}${amount ? ` - ${amount}` : ""}`,
    emailBody: `Hello,\n\nPlease find invoice ${number}${forAmount}${onDate} attached.\n\nThank you,\nTranpTech Chair Rentals`,
  };
}

// "INV-0042 · MK 20,000 · 2026-12-02" → "INV-0042.pdf" — the download name
// when the server's Content-Disposition can't be read (or is missing).
function nameFromTitle(title: string): string {
  const first = title.split("·")[0].trim() || "invoice";
  return `${first.replace(/[\\/:*?"<>|]+/g, "_")}.pdf`;
}

export default function InvoiceViewerDialog({
  docId,
  title,
  autoShare = false,
  onClose,
}: InvoiceViewerDialogProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [fileName, setFileName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [share, setShare] = useState<ShareResult | null>(null);
  const [sharing, setSharing] = useState(false);
  const [phoneInput, setPhoneInput] = useState("");
  const [copyState, setCopyState] = useState<"" | "copied" | "downloaded">(
    "",
  );
  const [message, setMessage] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [textCopy, setTextCopy] = useState<"" | "msg" | "email">("");
  // Staff edits win over later server defaults for that field only.
  const editedRef = useRef({ message: false, emailSubject: false, emailBody: false });
  const autoSharedRef = useRef("");

  const doShare = useCallback(
    async (force: boolean) => {
      if (!docId) return;
      setSharing(true);
      setCopyState("");
      try {
        const res = await apiRequest<{ data: ShareResult }>(
          `/invoices/${docId}/share`,
          {
            method: "POST",
            body: {
              phone: phoneInput.trim(),
              force,
              message: message.trim(),
            },
          },
        );
        setShare(res.data);
        if (!editedRef.current.message && res.data.message) {
          setMessage(res.data.message);
        }
        if (!editedRef.current.emailSubject && res.data.emailSubject) {
          setEmailSubject(res.data.emailSubject);
        }
        if (!editedRef.current.emailBody && res.data.emailBody) {
          setEmailBody(res.data.emailBody);
        }
      } catch (err) {
        const fallback = textsFromTitle(title);
        setShare({
          delivered: false,
          reason: "REQUEST_FAILED",
          phone: "",
          error: err instanceof Error ? err.message : "Share request failed",
          waLink: "",
          alreadyShared: false,
          sharedAt: null,
          message: fallback.message,
          emailSubject: fallback.emailSubject,
          emailBody: fallback.emailBody,
          emailLink: "",
          emailTo: "",
        });
      } finally {
        setSharing(false);
      }
    },
    [docId, phoneInput, message, title],
  );

  // Load the PDF whenever a new invoice is opened.
  useEffect(() => {
    let objectUrl: string | null = null;
    if (!docId) {
      autoSharedRef.current = "";
      setUrl(null);
      setBlob(null);
      setShare(null);
      setPhoneInput("");
      setCopyState("");
      setTextCopy("");
      setMessage("");
      setEmailSubject("");
      setEmailBody("");
      setError("");
      editedRef.current = { message: false, emailSubject: false, emailBody: false };
      return;
    }

    setLoading(true);
    setError("");
    setShare(null);
    setCopyState("");
    setPhoneInput("");
    setTextCopy("");
    editedRef.current = { message: false, emailSubject: false, emailBody: false };
    const seeded = textsFromTitle(title);
    setMessage(seeded.message);
    setEmailSubject(seeded.emailSubject);
    setEmailBody(seeded.emailBody);

    (async () => {
      try {
        const { blob: pdf, fileName: name } = await apiBlob(
          `/files/${docId}/content`,
        );
        objectUrl = URL.createObjectURL(pdf);
        setUrl(objectUrl);
        setBlob(pdf);
        setFileName(name || nameFromTitle(title));
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not open this invoice",
        );
      } finally {
        setLoading(false);
      }
    })();

    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [docId, title]);

  // Auto-share once per invoice when opened from Payments.
  useEffect(() => {
    if (!docId || !autoShare) return;
    if (autoSharedRef.current === docId) return;
    autoSharedRef.current = docId;
    void doShare(false);
  }, [docId, autoShare, doShare]);

  async function handleCopy() {
    if (!blob) return;
    const type =
      blob.type === "application/pdf" ? "application/pdf" : blob.type;
    try {
      const pdfBlob =
        type === "application/pdf"
          ? blob
          : new Blob([blob], { type: "application/pdf" });
      await navigator.clipboard.write([
        new ClipboardItem({ "application/pdf": pdfBlob }),
      ]);
      setCopyState("copied");
    } catch {
      // Clipboard blocked (insecure context / permission): save instead.
      const fallback = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = fallback;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(fallback);
      setCopyState("downloaded");
    }
  }

  const statusText = share
    ? share.delivered
      ? `Sent to ${share.phone} on WhatsApp`
      : share.alreadyShared
        ? `Already sent to ${share.phone}${
            share.sharedAt ? ` · ${shareDate(share.sharedAt)}` : ""
          }`
        : REASON_LABELS[share.reason] ||
          share.error ||
          "Could not send the invoice automatically."
    : "";

  const showFallbacks = Boolean(share && !share.delivered && share.waLink);
  const canSend = Boolean(docId) && !sharing;
  const sendLabel = share && (share.alreadyShared || !share.delivered)
    ? "Send again"
    : "Send on WhatsApp";

  const waDigits = (share?.phone || "").replace(/\D/g, "");
  const liveWaLink = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`
    : (share?.waLink || "");
  const emailTo = share?.emailTo || "";
  const liveMailLink = `mailto:${emailTo ? encodeURIComponent(emailTo) : ""}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`;

  async function copyText(text: string, which: "msg" | "email") {
    try {
      await navigator.clipboard.writeText(text);
      setTextCopy(which);
      window.setTimeout(() => setTextCopy(""), 2000);
    } catch {
      /* clipboard unavailable — the textarea can be selected manually */
    }
  }

  return (
    <Dialog open={Boolean(docId)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="pr-8">{title}</DialogTitle>
          <DialogDescription>
            Filed under the customer&apos;s invoices folder.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-44 flex-1 space-y-1.5">
              <Label htmlFor="invoice-phone">WhatsApp number</Label>
              <Input
                id="invoice-phone"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Auto — payment or primary contact"
                inputMode="tel"
              />
            </div>
            <Button
              size="sm"
              onClick={() => void doShare(Boolean(share))}
              disabled={!canSend}
            >
              {sharing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Send aria-hidden />
              )}
              {sharing ? "Sending…" : sendLabel}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleCopy()}
              disabled={!blob}
            >
              <Copy aria-hidden />
              {copyState === "copied"
                ? "Copied"
                : copyState === "downloaded"
                  ? "Saved"
                  : "Copy invoice PDF"}
            </Button>
            {showFallbacks && (
              <Button variant="outline" size="sm" asChild>
                <a
                  href={share?.waLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <MessageCircle aria-hidden />
                  Open WhatsApp chat
                </a>
              </Button>
            )}
          </div>

          {statusText && (
            <p
              role="status"
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                share?.delivered
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
                  : share?.alreadyShared
                    ? "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
              }`}
            >
              {share?.delivered ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              ) : share?.alreadyShared ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              ) : (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              )}
              <span>{statusText}</span>
              {share && !share.delivered && !share.alreadyShared && share.waLink && (
                <span className="ml-1 underline decoration-dotted">
                  Save the PDF below, then attach it in the chat.
                </span>
              )}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="inv-wa-msg">
                WhatsApp message (prefilled — edit if needed)
              </Label>
              <Textarea
                id="inv-wa-msg"
                rows={4}
                value={message}
                onChange={(e) => {
                  editedRef.current.message = true;
                  setMessage(e.target.value);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void copyText(message, "msg")}
                  disabled={!message}
                >
                  <Copy aria-hidden />
                  {textCopy === "msg" ? "Copied" : "Copy message"}
                </Button>
                {waDigits && (
                  <Button variant="outline" size="sm" asChild>
                    <a
                      href={liveWaLink}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <MessageCircle aria-hidden />
                      Open chat
                    </a>
                  </Button>
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-email-subj">Email subject</Label>
              <Input
                id="inv-email-subj"
                value={emailSubject}
                onChange={(e) => {
                  editedRef.current.emailSubject = true;
                  setEmailSubject(e.target.value);
                }}
              />
              <Label htmlFor="inv-email-body">Email body</Label>
              <Textarea
                id="inv-email-body"
                rows={4}
                value={emailBody}
                onChange={(e) => {
                  editedRef.current.emailBody = true;
                  setEmailBody(e.target.value);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void copyText(emailBody, "email")}
                  disabled={!emailBody}
                >
                  <Copy aria-hidden />
                  {textCopy === "email" ? "Copied" : "Copy email"}
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <a href={liveMailLink}>
                    <Mail aria-hidden />
                    Open email
                  </a>
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="max-h-[42vh] overflow-auto rounded-md border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Opening invoice…
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="flex items-start gap-2 p-6 text-sm text-red-600 dark:text-red-400"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {error}
            </p>
          )}

          {!loading && !error && url && (
            <iframe
              src={url}
              title={title}
              className="h-[42vh] w-full bg-white dark:bg-slate-800"
            />
          )}
        </div>

        {blob && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {fileName} · {Math.max(1, Math.round(blob.size / 1024))} KB
            </span>
            {url && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.open(url, "_blank", "noopener")}
              >
                <ExternalLink aria-hidden />
                Open in a new tab
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
