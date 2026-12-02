// Amount-due statement dialog: a snapshot of everything a customer owes as of
// today (charges, credits, payments) with the generated PDF and prefilled
// WhatsApp / email texts. Staff can edit the text, send it automatically, or
// copy it and send from their own WhatsApp / mail app.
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
import { formatMK } from "../../lib/format";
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

interface OpenBooking {
  code: string;
  startDate: string;
  endDate: string;
  status: string;
  qty: number;
  venue: string;
}

interface BrokenChairs {
  qty: number;
  pricePerChair: number;
  settlement: "PAYS" | "REPLACES";
  amount: number;
  charge: number;
}

interface AmountDueData {
  customer: {
    _id: string;
    code: string;
    name: string;
    area: string;
    email: string;
  };
  asOf: string;
  amountDue: number;
  broken: BrokenChairs | null;
  total: number;
  charges: number;
  credits: number;
  payments: number;
  openBookings: OpenBooking[];
  businessName: string;
  phone: string;
  waLink: string;
  message: string;
  emailSubject: string;
  emailBody: string;
  emailLink: string;
}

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

interface AmountDueDialogProps {
  customerId: string | null;
  onClose: () => void;
}

const REASON_LABELS: Record<string, string> = {
  WHATSAPP_DISABLED: "WhatsApp sending is turned off on this server.",
  LINK_MODE: "WhatsApp runs in link mode — open the chat to send it manually.",
  WHATSAPP_NOT_CONFIGURED: "The WhatsApp API is not configured on this server.",
  SEND_FAILED:
    "WhatsApp could not take the file — the number may not be on WhatsApp.",
  WHATSAPP_OPT_OUT: "This contact has opted out of WhatsApp messages.",
  SMS_OPT_OUT: "This contact has opted out of messages.",
  NO_CONTACT: "No matching contact found for this customer.",
  NO_PHONE: "No phone number is available for this customer.",
  UNKNOWN_CHANNEL: "This contact cannot receive WhatsApp messages.",
  REQUEST_FAILED: "The share request failed.",
};

function bookingLine(b: OpenBooking): string {
  const days =
    b.startDate && b.endDate ? `${b.startDate} – ${b.endDate}` : b.startDate;
  const venue = b.venue ? ` · ${b.venue}` : "";
  return `${b.code} (${days}, ${b.qty} chairs${venue})`;
}

// Read the broken-chairs form: only a complete, valid pair (qty ≥ 1 and a
// price ≥ 0) counts — otherwise the statement stays a plain amount due.
function parseBroken(
  on: boolean,
  qtyStr: string,
  priceStr: string,
): { qty: number; price: number } | null {
  if (!on) return null;
  if (qtyStr.trim() === "" || priceStr.trim() === "") return null;
  const qty = Number(qtyStr);
  const price = Number(priceStr);
  if (!Number.isInteger(qty) || qty < 1) return null;
  if (!Number.isFinite(price) || price < 0) return null;
  return { qty, price: Math.round(price) };
}

export default function AmountDueDialog({
  customerId,
  onClose,
}: AmountDueDialogProps) {
  const [data, setData] = useState<AmountDueData | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [share, setShare] = useState<ShareResult | null>(null);
  const [sharing, setSharing] = useState(false);
  const [phoneInput, setPhoneInput] = useState("");
  const [message, setMessage] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [textCopy, setTextCopy] = useState<"" | "msg" | "email">("");
  const [pdfCopy, setPdfCopy] = useState<"" | "copied" | "downloaded">("");
  const [emailInput, setEmailInput] = useState("");
  const [emailSending, setEmailSending] = useState(false);
  const [emailStatus, setEmailStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [brokenOn, setBrokenOn] = useState(false);
  const [brokenQty, setBrokenQty] = useState("");
  const [brokenPrice, setBrokenPrice] = useState("");
  const [settlement, setSettlement] = useState<"PAYS" | "REPLACES">("PAYS");

  const editedRef = useRef({
    message: false,
    emailSubject: false,
    emailBody: false,
  });

  const brokenNow = parseBroken(brokenOn, brokenQty, brokenPrice);
  const brokenCharge = brokenNow
    ? settlement === "PAYS"
      ? brokenNow.qty * brokenNow.price
      : 0
    : 0;
  const totalNow = (data?.amountDue ?? 0) + brokenCharge;

  const doShare = useCallback(async () => {
    if (!customerId) return;
    setSharing(true);
    try {
      const res = await apiRequest<{ data: ShareResult }>(
        `/invoices/amount-due/${customerId}/share`,
        {
          method: "POST",
          body: {
            phone: phoneInput.trim(),
            message: message.trim(),
            ...(brokenNow
              ? {
                  brokenQty: brokenNow.qty,
                  brokenPrice: brokenNow.price,
                  settlement,
                }
              : {}),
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
      setShare({
        delivered: false,
        reason: "REQUEST_FAILED",
        phone: "",
        error: err instanceof Error ? err.message : "Share request failed",
        waLink: "",
        alreadyShared: false,
        sharedAt: null,
        message,
        emailSubject,
        emailBody,
        emailLink: "",
        emailTo: data?.customer.email || "",
      });
    } finally {
      setSharing(false);
    }
  }, [
    customerId,
    phoneInput,
    message,
    emailSubject,
    emailBody,
    data,
    brokenNow,
    settlement,
  ]);

  // Debounced query string for the broken-chairs block: the summary, PDF and
  // prefilled texts all follow the form once typing pauses. "" = plain
  // amount due (the section disappears from the document entirely).
  const brokenQsTarget = brokenNow
    ? `?brokenQty=${brokenNow.qty}&brokenPrice=${brokenNow.price}&settlement=${settlement}`
    : "";
  const [brokenQs, setBrokenQs] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setBrokenQs(brokenQsTarget), 350);
    return () => window.clearTimeout(timer);
  }, [brokenQsTarget]);

  // Reset everything when a different customer is opened (independent of the
  // broken-chairs query, which changes far more often).
  useEffect(() => {
    editedRef.current = {
      message: false,
      emailSubject: false,
      emailBody: false,
    };
    setShare(null);
    setPhoneInput("");
    setTextCopy("");
    setPdfCopy("");
    setEmailInput("");
    setEmailStatus(null);
    setError("");
    setBrokenOn(false);
    setBrokenQty("");
    setBrokenPrice("");
    setSettlement("PAYS");
    setBrokenQs("");
    if (!customerId) {
      setData(null);
      setUrl(null);
      setBlob(null);
      setMessage("");
      setEmailSubject("");
      setEmailBody("");
      setLoading(false);
    }
  }, [customerId]);

  // Load the summary + PDF; re-runs when the debounced broken-chairs query
  // changes so the statement always matches what the form shows.
  useEffect(() => {
    if (!customerId) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setLoading(true);
    setError("");

    (async () => {
      try {
        const [summary, pdf] = await Promise.all([
          apiRequest<{ data: AmountDueData }>(
            `/invoices/amount-due/${customerId}${brokenQs}`,
          ),
          apiBlob(`/invoices/amount-due/${customerId}/pdf${brokenQs}`),
        ]);
        if (cancelled) return;
        setData(summary.data);
        if (!editedRef.current.message && summary.data.message) {
          setMessage(summary.data.message);
        }
        if (!editedRef.current.emailSubject && summary.data.emailSubject) {
          setEmailSubject(summary.data.emailSubject);
        }
        if (!editedRef.current.emailBody && summary.data.emailBody) {
          setEmailBody(summary.data.emailBody);
        }
        objectUrl = URL.createObjectURL(pdf.blob);
        setUrl(objectUrl);
        setBlob(pdf.blob);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not load this amount due",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [customerId, brokenQs]);

  async function copyPdf() {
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
      setPdfCopy("copied");
    } catch {
      // Clipboard blocked (insecure context / permission): save instead.
      const fallback = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = fallback;
      a.download = `AmountDue_${data?.customer.code || "customer"}_${data?.asOf || ""}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(fallback);
      setPdfCopy("downloaded");
    }
  }
  async function sendEmailWithPdf() {
    if (!customerId) return;
    setEmailSending(true);
    setEmailStatus(null);
    try {
      const res = await apiRequest<{
        data: { delivered: boolean; mode: string; to: string };
      }>(`/invoices/amount-due/${customerId}/email`, {
        method: "POST",
        body: {
          to: emailInput.trim(),
          subject: emailSubject.trim(),
          body: emailBody.trim(),
          ...(brokenNow
            ? {
                brokenQty: brokenNow.qty,
                brokenPrice: brokenNow.price,
                settlement,
              }
            : {}),
        },
      });
      setEmailStatus(
        res.data.delivered
          ? {
              ok: true,
              text: `Email with the PDF attached was sent to ${res.data.to}`,
            }
          : {
              ok: false,
              text: "Email is not set up on the server yet (log mode) — nothing was sent.",
            },
      );
    } catch (err) {
      setEmailStatus({
        ok: false,
        text: err instanceof Error ? err.message : "Could not send the email",
      });
    } finally {
      setEmailSending(false);
    }
  }

  async function copyText(text: string, which: "msg" | "email") {
    try {
      await navigator.clipboard.writeText(text);
      setTextCopy(which);
      window.setTimeout(() => setTextCopy(""), 2000);
    } catch {
      /* clipboard unavailable — the textarea can be selected manually */
    }
  }

  const waDigits = (share?.phone || data?.phone || "").replace(/\D/g, "");
  const liveWaLink = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`
    : share?.waLink || data?.waLink || "";
  const emailTo = share?.emailTo || data?.customer.email || "";
  const liveMailLink = `mailto:${emailTo ? encodeURIComponent(emailTo) : ""}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`;

  const statusText = share
    ? share.delivered
      ? `Sent to ${share.phone} on WhatsApp`
      : REASON_LABELS[share.reason] ||
        share.error ||
        "Could not send automatically."
    : "";

  const canSend = Boolean(customerId) && !sharing;
  const owing = (data?.amountDue ?? 0) > 0;

  return (
    <Dialog
      open={Boolean(customerId)}
      onOpenChange={(next) => !next && onClose()}
    >
      <DialogContent className="max-h-[92vh] overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="pr-8">
            Amount due{data ? ` · ${data.customer.name}` : ""}
          </DialogTitle>
          <DialogDescription>
            Statement of account
            {data ? ` as of ${data.asOf}` : ""} — everything owed right now.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[calc(92vh-8rem)] space-y-3 overflow-y-auto pr-1">
          {data && (
            <>
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-center dark:border-slate-700 dark:bg-slate-800 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Charged
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {formatMK(data.charges)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Adjustments
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {formatMK(data.credits)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Paid
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {formatMK(data.payments)}
                  </p>
                </div>
                {brokenNow && settlement === "PAYS" ? (
                  <div className="space-y-0.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Without broken chairs
                    </p>
                    <p className="text-sm font-semibold tabular-nums">
                      {formatMK(data.amountDue)}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      With broken chairs
                    </p>
                    <p className="text-sm font-bold tabular-nums text-red-600 dark:text-red-400">
                      {formatMK(totalNow)}
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {brokenNow
                        ? "Total due"
                        : owing
                          ? "Amount due"
                          : "Balance"}
                    </p>
                    <p
                      className={`text-sm font-bold tabular-nums ${
                        (brokenNow ? totalNow : owing ? data.amountDue : 0) > 0
                          ? "text-red-600 dark:text-red-400"
                          : "text-emerald-700 dark:text-emerald-400"
                      }`}
                    >
                      {brokenNow
                        ? formatMK(totalNow)
                        : owing
                          ? formatMK(data.amountDue)
                          : "Nothing owing"}
                    </p>
                  </div>
                )}
              </div>

              {data.openBookings.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Open bookings:{" "}
                  {data.openBookings.map(bookingLine).join(" · ")}
                </p>
              )}

              {/* Broken chairs: manual qty × price, only when the client
                  actually broke chairs — hidden entirely otherwise. */}
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={brokenOn}
                    onChange={(e) => setBrokenOn(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-600"
                  />
                  Include broken chairs
                </label>
                {brokenOn && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="broken-qty">Chairs broken</Label>
                      <Input
                        id="broken-qty"
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={brokenQty}
                        onChange={(e) => setBrokenQty(e.target.value)}
                        placeholder="e.g. 3"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="broken-price">Price per chair (MK)</Label>
                      <Input
                        id="broken-price"
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        value={brokenPrice}
                        onChange={(e) => setBrokenPrice(e.target.value)}
                        placeholder="e.g. 4000"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Settlement</Label>
                      <div className="flex flex-col gap-1.5 pt-1 text-sm">
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="radio"
                            name="broken-settlement"
                            checked={settlement === "PAYS"}
                            onChange={() => setSettlement("PAYS")}
                            className="h-4 w-4 accent-blue-600"
                          />
                          Client will pay for the chairs
                        </label>
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="radio"
                            name="broken-settlement"
                            checked={settlement === "REPLACES"}
                            onChange={() => setSettlement("REPLACES")}
                            className="h-4 w-4 accent-blue-600"
                          />
                          Client will buy chairs on his own
                        </label>
                      </div>
                    </div>
                  </div>
                )}
                {brokenOn && (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    {brokenNow
                      ? settlement === "PAYS"
                        ? `Without broken chairs ${formatMK(data.amountDue)} · with ${brokenNow.qty} broken chair${brokenNow.qty === 1 ? "" : "s"} ${formatMK(totalNow)}. The PDF shows both.`
                        : `Broken chairs not charged (the client replaces them) — total due ${formatMK(totalNow)}.`
                      : "Enter the quantity and price to include broken chairs in the total."}
                  </p>
                )}
              </div>
            </>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-44 flex-1 space-y-1.5">
              <Label htmlFor="amount-due-phone">WhatsApp number</Label>
              <Input
                id="amount-due-phone"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="Auto — primary contact"
                inputMode="tel"
              />
            </div>
            <Button
              size="sm"
              onClick={() => void doShare()}
              disabled={!canSend}
            >
              {sharing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Send aria-hidden />
              )}
              {sharing ? "Sending…" : "Send on WhatsApp"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyPdf()}
              disabled={!blob}
            >
              <Copy aria-hidden />
              {pdfCopy === "copied"
                ? "Copied"
                : pdfCopy === "downloaded"
                  ? "Saved"
                  : "Copy PDF"}
            </Button>
            {liveWaLink && (
              <Button variant="outline" size="sm" asChild>
                <a href={liveWaLink} target="_blank" rel="noopener noreferrer">
                  <MessageCircle aria-hidden />
                  Open chat
                </a>
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <a href={liveMailLink}>
                <Mail aria-hidden />
                Email
              </a>
            </Button>
          </div>

          {statusText && (
            <p
              role="status"
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                share?.delivered
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
                  : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
              }`}
            >
              {share?.delivered ? (
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden
                />
              ) : (
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden
                />
              )}
              <span>{statusText}</span>
              {share && !share.delivered && share.waLink && (
                <span className="ml-1 underline decoration-dotted">
                  Save the PDF below, then attach it in the chat.
                </span>
              )}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="amount-due-msg">
                WhatsApp message (prefilled — edit if needed)
              </Label>
              <Textarea
                id="amount-due-msg"
                rows={5}
                value={message}
                onChange={(e) => {
                  editedRef.current.message = true;
                  setMessage(e.target.value);
                }}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => void copyText(message, "msg")}
                disabled={!message}
              >
                <Copy aria-hidden />
                {textCopy === "msg" ? "Copied" : "Copy message"}
              </Button>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="amount-due-email-to">Email address</Label>
              <Input
                id="amount-due-email-to"
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder={
                  data?.customer.email ||
                  "Customer has no email on file — type one"
                }
              />
              <Label htmlFor="amount-due-email-subj">Email subject</Label>
              <Input
                id="amount-due-email-subj"
                value={emailSubject}
                onChange={(e) => {
                  editedRef.current.emailSubject = true;
                  setEmailSubject(e.target.value);
                }}
              />
              <Label htmlFor="amount-due-email-body">Email body</Label>
              <Textarea
                id="amount-due-email-body"
                rows={4}
                value={emailBody}
                onChange={(e) => {
                  editedRef.current.emailBody = true;
                  setEmailBody(e.target.value);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => void sendEmailWithPdf()}
                  disabled={!customerId || emailSending}
                >
                  {emailSending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <Send aria-hidden />
                  )}
                  {emailSending ? "Sending…" : "Send email with PDF"}
                </Button>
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
                    Open in mail app (no PDF)
                  </a>
                </Button>
              </div>
              {emailStatus && (
                <p
                  role="status"
                  className={`rounded-md border px-3 py-2 text-xs ${
                    emailStatus.ok
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
                      : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
                  }`}
                >
                  {emailStatus.text}
                </p>
              )}
            </div>
          </div>

          <div className="overflow-auto rounded-md border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
            {loading && (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading amount due…
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="flex items-start gap-2 p-6 text-sm text-red-600 dark:text-red-400"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden
                />
                {error}
              </p>
            )}

            {!loading && !error && url && (
              <iframe
                src={url}
                title="Amount due"
                className="h-[42vh] w-full bg-white dark:bg-slate-800"
              />
            )}
          </div>

          {blob && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                AmountDue_{data?.customer.code || ""}_{data?.asOf || ""}.pdf ·{" "}
                {Math.max(1, Math.round(blob.size / 1024))} KB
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
        </div>
      </DialogContent>
    </Dialog>
  );
}
