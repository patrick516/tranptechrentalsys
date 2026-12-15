// Amount-due statement dialog: a snapshot of everything a customer owes as of
// today (charges, credits, payments received) with the generated PDF and
// prefilled WhatsApp / email texts. Staff can fix the bill from here: every
// ledger charge can be waived (visible credit) or voided (removed), partial
// payments are recorded inline, and the DAMAGE & REPAIRS rows (broken /
// cracked / lost chairs — qty, repair cost or replacement price, and whether
// the client pays repair, pays replacement, replaces the chairs or we waive
// it) save straight to the ledger so every total recalculates. Staff can also
// edit the text, send it automatically, or copy it and send from their own
// WhatsApp / mail app.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  Save,
  Send,
  X,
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
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import SelectField from "../forms/SelectField";
import { useAuth } from "../../hooks/useAuth";

interface OpenBooking {
  code: string;
  startDate: string;
  endDate: string;
  status: string;
  qty: number;
  venue: string;
}

type DamageKind = "BROKEN" | "CRACKED" | "LOST";
// PAYS only ever arrives from a server that predates the four-way
// settlement — toRow() resolves it before the row hits a select.
type Settlement =
  | "PAYS_REPAIR"
  | "PAYS_REPLACE"
  | "REPLACES"
  | "WAIVED"
  | "PAYS";

interface DamageLine {
  id: string;
  bookingId: string;
  bookingCode: string;
  kind: DamageKind;
  qty: number;
  unitPrice: number;
  settlement: Settlement;
  amount: number;
  charge: number;
  note: string;
}

interface DamageSummary {
  lines: DamageLine[];
  charge: number;
  total: number;
  qtyByKind: Record<string, number>;
  replaceQty: number;
  waivedQty: number;
  rowCount: number;
}

/** One live ledger line — the waive/void list under the stat strip. */
interface ChargeLine {
  _id: string;
  bookingId: string | null;
  type: string;
  date: string;
  amount: number;
  description: string;
  /** Damage-row entries: edited through the damage rows, never voided here. */
  managed: boolean;
}

interface PaymentItem {
  paidDate: string;
  method: string;
  amount: number;
  reference: string;
}

interface AssessableBooking {
  _id: string;
  code: string;
  status: string;
  qty: number;
  startDate: string;
  endDate: string;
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
  damage: DamageSummary;
  withoutDamage: number;
  total: number;
  charges: number;
  credits: number;
  chargeLines: ChargeLine[];
  payments: number;
  paymentList: PaymentItem[];
  openBookings: OpenBooking[];
  assessableBookings: AssessableBooking[];
  damageDefaults: { brokenPrice: number; repairCost: number };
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

const KIND_OPTIONS: { value: DamageKind; label: string }[] = [
  { value: "BROKEN", label: "Broken" },
  { value: "CRACKED", label: "Cracked" },
  { value: "LOST", label: "Lost / unreturned" },
];

const SETTLEMENT_OPTIONS: { value: Settlement; label: string }[] = [
  { value: "PAYS_REPAIR", label: "Client pays repair" },
  { value: "PAYS_REPLACE", label: "Client pays replacement" },
  { value: "REPLACES", label: "Client replaces — no charge" },
  { value: "WAIVED", label: "Waived — we absorb it" },
];

const PAY_METHOD_OPTIONS = [
  { value: "CASH", label: "Cash" },
  { value: "AIRTEL_MONEY", label: "Airtel Money" },
  { value: "MPAMBA", label: "Mpamba" },
  { value: "BANK", label: "Bank transfer" },
  { value: "OTHER", label: "Other" },
];

const LEDGER_TYPE_LABELS: Record<string, string> = {
  HIRE: "Hire charges",
  LATE_FEE: "Late fee",
  DAMAGE_FEE: "Damage fee",
  LOSS_FEE: "Loss fee",
  DEPOSIT: "Deposit",
  ADJUSTMENT: "Adjustment",
};

/** Settlements that put money on the bill. */
function isChargedSettlement(settlement: Settlement): boolean {
  return settlement === "PAYS_REPAIR" || settlement === "PAYS_REPLACE" || settlement === "PAYS";
}

/** Legacy PAYS → the matching current value so the select always has a hit. */
function resolveSettlement(
  settlement: string,
  kind: DamageKind,
): Settlement {
  if (
    settlement === "PAYS_REPAIR" ||
    settlement === "PAYS_REPLACE" ||
    settlement === "REPLACES" ||
    settlement === "WAIVED"
  ) {
    return settlement;
  }
  return kind === "CRACKED" ? "PAYS_REPAIR" : "PAYS_REPLACE";
}

function bookingLine(b: OpenBooking): string {
  const days =
    b.startDate && b.endDate ? `${b.startDate} – ${b.endDate}` : b.startDate;
  const venue = b.venue ? ` · ${b.venue}` : "";
  return `${b.code} (${days}, ${b.qty} chairs${venue})`;
}

/** Editable row state — qty/price stay strings so typing works naturally. */
interface DamageRow {
  id?: string;
  kind: DamageKind;
  qty: string;
  unitPrice: string;
  settlement: Settlement;
}

function toRow(line: DamageLine): DamageRow {
  return {
    id: line.id || undefined,
    kind: line.kind,
    qty: String(line.qty),
    unitPrice: String(line.unitPrice),
    settlement: resolveSettlement(line.settlement, line.kind),
  };
}

function defaultRow(kind: DamageKind, defaults: { brokenPrice: number; repairCost: number }): DamageRow {
  return {
    kind,
    qty: "1",
    unitPrice: String(kind === "CRACKED" ? defaults.repairCost : defaults.brokenPrice),
    settlement: kind === "CRACKED" ? "PAYS_REPAIR" : "PAYS_REPLACE",
  };
}

function rowInvalid(row: DamageRow): boolean {
  const qty = Number(row.qty);
  const price = Number(row.unitPrice);
  if (!Number.isInteger(qty) || qty < 1) return true;
  if (row.unitPrice.trim() === "" || !Number.isFinite(price) || price < 0) return true;
  return false;
}

// ASCII-safe file-name fragment — mirrors backend utils/fileName.js so the
// local fallback matches the server's Content-Disposition exactly.
function filePart(value: string): string {
  return (value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9-]+/g, "_")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 60)
    .replace(/[-_]+$/g, "");
}

// Used only if the server header is missing — otherwise the dialog shows and
// downloads the exact name the backend sent (customer name included).
function fallbackPdfName(data: AmountDueData | null): string {
  const parts = [
    "AmountDue",
    filePart(data?.customer.name || ""),
    filePart(data?.customer.code || ""),
    filePart(data?.asOf || ""),
  ].filter(Boolean);
  return `${parts.join("_")}.pdf`;
}

export default function AmountDueDialog({
  customerId,
  onClose,
}: AmountDueDialogProps) {
  const { user } = useAuth();
  const canEditMoney = user?.role === "ADMIN" || user?.role === "STAFF";
  const canVoid = user?.role === "ADMIN";

  const [data, setData] = useState<AmountDueData | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  // Download name from the PDF response's Content-Disposition.
  const [fileName, setFileName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // Bumped after a damage save so the summary + PDF reload together.
  const [reloadKey, setReloadKey] = useState(0);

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

  // Damage & repairs editor: draft rows override the server rows until the
  // draft is discarded (booking switch / successful save / reload).
  const [damageBookingId, setDamageBookingId] = useState("");
  const [draftRows, setDraftRows] = useState<DamageRow[] | null>(null);
  const [savingDamage, setSavingDamage] = useState(false);
  const [damageStatus, setDamageStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Charge fixer: waive (visible credit) or void (remove) one ledger line.
  const [chargeAction, setChargeAction] = useState<{
    id: string;
    mode: "waive" | "void";
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionStatus, setActionStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Record a partial payment without leaving the statement.
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("CASH");
  const [payDate, setPayDate] = useState("");
  const [payReference, setPayReference] = useState("");
  const [paying, setPaying] = useState(false);
  const [payStatus, setPayStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const editedRef = useRef({
    message: false,
    emailSubject: false,
    emailBody: false,
  });

  // Memoised so its identity is stable across renders — serverRows,
  // damageBookings and the booking-selection effect all depend on it.
  const damageLines = useMemo(() => data?.damage?.lines ?? [], [data]);
  const serverRows = useMemo(
    () =>
      damageLines
        .filter((l) => l.bookingId === damageBookingId)
        .map(toRow),
    [damageLines, damageBookingId],
  );
  const rows = draftRows ?? serverRows;
  const rowsDirty = draftRows !== null;
  const rowsInvalid = rows.some(rowInvalid);
  const canSaveDamage =
    Boolean(damageBookingId) && !rowsInvalid && !savingDamage;

  // Bookings that can carry damage rows: open + returned ones, plus any
  // booking that already has rows (even if it fell out of the recent window).
  const damageBookings = useMemo(() => {
    const list = [...(data?.assessableBookings ?? [])];
    const seen = new Set(list.map((b) => b._id));
    for (const line of damageLines) {
      if (line.bookingId && !seen.has(line.bookingId)) {
        seen.add(line.bookingId);
        list.push({
          _id: line.bookingId,
          code: line.bookingCode || "?",
          status: "",
          qty: 0,
          startDate: "",
          endDate: "",
        });
      }
    }
    return list;
  }, [data, damageLines]);

  // Pick a sensible booking for the editor: keep the selection when it is
  // still valid, otherwise a booking that already has rows, otherwise the
  // most recent assessable booking.
  useEffect(() => {
    if (!data) return;
    const ids = new Set(damageBookings.map((b) => b._id));
    if (damageBookingId && ids.has(damageBookingId)) return;
    const withRows = damageLines[0]?.bookingId || "";
    setDamageBookingId(withRows || damageBookings[0]?._id || "");
    setDraftRows(null);
  }, [data, damageBookings, damageLines, damageBookingId]);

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
  }, [customerId, phoneInput, message, emailSubject, emailBody, data]);

  // Reset everything when a different customer is opened.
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
    setDamageBookingId("");
    setDraftRows(null);
    setDamageStatus(null);
    setChargeAction(null);
    setActionReason("");
    setActionStatus(null);
    setPayAmount("");
    setPayMethod("CASH");
    setPayDate("");
    setPayReference("");
    setPayStatus(null);
    setReloadKey(0);
    if (!customerId) {
      setData(null);
      setUrl(null);
      setBlob(null);
      setFileName("");
      setMessage("");
      setEmailSubject("");
      setEmailBody("");
      setLoading(false);
    }
  }, [customerId]);

  // Load the summary + PDF; re-runs when the customer changes or after a
  // damage save (reloadKey) so the statement always matches the rows.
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
            `/invoices/amount-due/${customerId}`,
          ),
          apiBlob(`/invoices/amount-due/${customerId}/pdf`),
        ]);
        if (cancelled) return;
        setData(summary.data);
        // Default the payment date once; a date the staff already picked
        // survives reloads (damage save, recorded payment, …).
        setPayDate((d) => d || summary.data.asOf);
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
        setFileName(pdf.fileName || "");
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
  }, [customerId, reloadKey]);

  function updateRow(index: number, patch: Partial<DamageRow>) {
    setDraftRows((prev) => {
      const base = prev ?? serverRows;
      return base.map((row, i) => {
        if (i !== index) return row;
        const next = { ...row, ...patch };
        // Switching kind re-points the price at that kind's default — but
        // only while the price is still untouched (0 / empty).
        if (
          patch.kind &&
          patch.kind !== row.kind &&
          (row.unitPrice.trim() === "" || Number(row.unitPrice) === 0)
        ) {
          const defaults = data?.damageDefaults;
          if (defaults) {
            next.unitPrice = String(
              patch.kind === "CRACKED" ? defaults.repairCost : defaults.brokenPrice,
            );
          }
        }
        // …and the paying settlement follows the kind unless staff picked a
        // free one (client replaces / waived) on purpose.
        if (patch.kind && patch.kind !== row.kind) {
          if (row.settlement === "PAYS_REPAIR" || row.settlement === "PAYS_REPLACE" || row.settlement === "PAYS") {
            next.settlement =
              patch.kind === "CRACKED" ? "PAYS_REPAIR" : "PAYS_REPLACE";
          }
        }
        return next;
      });
    });
    setDamageStatus(null);
  }

  function addRow() {
    const defaults = data?.damageDefaults ?? { brokenPrice: 0, repairCost: 0 };
    setDraftRows((prev) => [...(prev ?? serverRows), defaultRow("BROKEN", defaults)]);
    setDamageStatus(null);
  }

  function removeRow(index: number) {
    setDraftRows((prev) =>
      (prev ?? serverRows).filter((_, i) => i !== index),
    );
    setDamageStatus(null);
  }

  // Persist the rows: the backend mirrors them into the ledger, then the
  // summary + PDF reload with the recalculated totals.
  async function saveDamage() {
    if (!damageBookingId || rowsInvalid || savingDamage) return;
    setSavingDamage(true);
    setDamageStatus(null);
    try {
      const items = rows.map((row) => ({
        ...(row.id ? { _id: row.id } : {}),
        kind: row.kind,
        qty: Number(row.qty),
        unitPrice: Math.round(Number(row.unitPrice)),
        settlement: row.settlement,
        note: "",
      }));
      await apiRequest(`/bookings/${damageBookingId}/damage`, {
        method: "PUT",
        body: { items },
      });
      setDraftRows(null);
      setDamageStatus({
        ok: true,
        text: "Saved — the statement, balances and PDF were recalculated.",
      });
      setReloadKey((k) => k + 1);
    } catch (err) {
      setDamageStatus({
        ok: false,
        text: err instanceof Error ? err.message : "Could not save the rows",
      });
    } finally {
      setSavingDamage(false);
    }
  }

  // Waive (post a matching credit so the charge stays visible) or void
  // (remove a charge that should never have been posted) one ledger line.
  async function submitChargeAction(line: ChargeLine) {
    if (!customerId || !chargeAction || actionBusy) return;
    const reason = actionReason.trim();
    if (!reason) return;
    setActionBusy(true);
    setActionStatus(null);
    try {
      if (chargeAction.mode === "waive") {
        await apiRequest("/ledger/adjustments", {
          method: "POST",
          body: {
            customerId,
            bookingId: line.bookingId ?? undefined,
            type: "ADJUSTMENT",
            amount: -Math.abs(line.amount),
            reason,
          },
        });
        setActionStatus({
          ok: true,
          text: `Waived ${formatMK(Math.abs(line.amount))} — every total was recalculated.`,
        });
      } else {
        await apiRequest(`/ledger/${line._id}/void`, {
          method: "POST",
          body: { reason },
        });
        setActionStatus({
          ok: true,
          text: "Charge voided — every total was recalculated.",
        });
      }
      setChargeAction(null);
      setActionReason("");
      setReloadKey((k) => k + 1);
    } catch (err) {
      setActionStatus({
        ok: false,
        text: err instanceof Error ? err.message : "Could not update this charge",
      });
    } finally {
      setActionBusy(false);
    }
  }

  // Record money received against this customer — the amount due follows.
  async function recordPayment() {
    if (!customerId || paying) return;
    const amount = Math.round(Number(payAmount));
    if (!Number.isFinite(amount) || amount <= 0) {
      setPayStatus({
        ok: false,
        text: "Enter a positive amount in whole Kwacha.",
      });
      return;
    }
    setPaying(true);
    setPayStatus(null);
    try {
      await apiRequest("/payments", {
        method: "POST",
        body: {
          customerId,
          amount,
          method: payMethod,
          paidDate: payDate || data?.asOf || undefined,
          reference: payReference.trim(),
        },
      });
      setPayStatus({
        ok: true,
        text: `Recorded ${formatMK(amount)} — payments received and amount due updated.`,
      });
      setPayAmount("");
      setPayReference("");
      setReloadKey((k) => k + 1);
    } catch (err) {
      setPayStatus({
        ok: false,
        text: err instanceof Error ? err.message : "Could not record the payment",
      });
    } finally {
      setPaying(false);
    }
  }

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
      a.download = fileName || fallbackPdfName(data);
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
  const damageCharge = data?.damage?.charge ?? 0;
  const damageRowCount = data?.damage?.rowCount ?? 0;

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
                    Paid so far
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {formatMK(data.payments)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {owing || damageRowCount > 0 ? "Amount due" : "Balance"}
                  </p>
                  <p
                    className={`text-sm font-bold tabular-nums ${
                      owing || damageRowCount > 0
                        ? "text-red-600 dark:text-red-400"
                        : "text-emerald-700 dark:text-emerald-400"
                    }`}
                  >
                    {owing || damageRowCount > 0
                      ? formatMK(data.total)
                      : "Nothing owing"}
                  </p>
                  {damageCharge > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      incl. damage &amp; repairs {formatMK(damageCharge)}
                    </p>
                  )}
                </div>
              </div>

              {data.openBookings.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Open bookings:{" "}
                  {data.openBookings.map(bookingLine).join(" · ")}
                </p>
              )}

              {/* Charges on the bill — waive the ones the customer should not
                  pay, void the ones that were never valid. Both recalculate
                  the statement, the balance and the PDF. */}
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">Charges &amp; adjustments</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {formatMK(data.charges)} charged
                    {data.credits !== 0
                      ? ` · ${formatMK(data.credits)} adjustments`
                      : ""}
                  </p>
                </div>

                {data.chargeLines.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    No charges yet — money appears here as bookings, fees and
                    damage rows are posted.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                    {data.chargeLines.map((line) => {
                      const positive = line.amount > 0;
                      const acting = chargeAction?.id === line._id;
                      const mode = acting ? chargeAction?.mode : null;
                      return (
                        <li key={line._id} className="py-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                                {line.date}
                              </span>
                              <span className="truncate text-slate-700 dark:text-slate-200">
                                {line.description ||
                                  LEDGER_TYPE_LABELS[line.type] ||
                                  line.type}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={`font-semibold tabular-nums ${
                                  positive
                                    ? "text-slate-800 dark:text-slate-100"
                                    : "text-emerald-700 dark:text-emerald-400"
                                }`}
                              >
                                {positive
                                  ? formatMK(line.amount)
                                  : `− ${formatMK(Math.abs(line.amount))}`}
                              </span>
                              {positive && canEditMoney && !line.managed && (
                                <>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 px-2 text-[11px]"
                                    disabled={actionBusy}
                                    onClick={() => {
                                      setChargeAction(
                                        acting && mode === "waive"
                                          ? null
                                          : { id: line._id, mode: "waive" },
                                      );
                                      setActionReason("");
                                      setActionStatus(null);
                                    }}
                                  >
                                    Waive
                                  </Button>
                                  {canVoid && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="h-6 px-2 text-[11px]"
                                      disabled={actionBusy}
                                      onClick={() => {
                                        setChargeAction(
                                          acting && mode === "void"
                                            ? null
                                            : { id: line._id, mode: "void" },
                                        );
                                        setActionReason("");
                                        setActionStatus(null);
                                      }}
                                    >
                                      Void
                                    </Button>
                                  )}
                                </>
                              )}
                              {positive && line.managed && (
                                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                  edit below
                                </span>
                              )}
                            </span>
                          </div>

                          {acting && (
                            <div className="mt-2 flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2 dark:bg-slate-800">
                              <div className="min-w-52 flex-1 space-y-1">
                                <Label htmlFor={`charge-reason-${line._id}`}>
                                  {mode === "waive"
                                    ? "Reason for the waiver"
                                    : "Reason for voiding"}
                                </Label>
                                <Input
                                  id={`charge-reason-${line._id}`}
                                  value={actionReason}
                                  disabled={actionBusy}
                                  autoFocus
                                  placeholder={
                                    mode === "waive"
                                      ? "e.g. Agreed with the customer"
                                      : "e.g. Posted by mistake"
                                  }
                                  onChange={(e) =>
                                    setActionReason(e.target.value)
                                  }
                                />
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                disabled={actionBusy || !actionReason.trim()}
                                onClick={() => void submitChargeAction(line)}
                              >
                                {actionBusy ? (
                                  <Loader2
                                    className="h-4 w-4 animate-spin"
                                    aria-hidden
                                  />
                                ) : mode === "waive" ? (
                                  <CheckCircle2 aria-hidden />
                                ) : (
                                  <Ban aria-hidden />
                                )}
                                {mode === "waive"
                                  ? `Waive ${formatMK(Math.abs(line.amount))}`
                                  : "Void entry"}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={actionBusy}
                                onClick={() => {
                                  setChargeAction(null);
                                  setActionReason("");
                                }}
                              >
                                Cancel
                              </Button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {actionStatus && (
                  <p
                    role="status"
                    className={`mt-2 text-xs ${
                      actionStatus.ok
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                    }`}
                  >
                    {actionStatus.text}
                  </p>
                )}
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Waiving keeps the charge visible and posts a matching credit;
                  voiding removes a charge that should never have been posted.
                  Damage charges are edited through the rows below.
                </p>
              </div>

              {/* Damage & repairs: persisted rows per booking — saving them
                  recalculates the statement, ledger and PDF automatically. */}
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">Damage &amp; repairs</p>
                  <p
                    className={
                      rowsDirty
                        ? "text-xs font-medium text-amber-600 dark:text-amber-400"
                        : "text-xs text-slate-500 dark:text-slate-400"
                    }
                  >
                    {rowsDirty
                      ? "Unsaved edits"
                      : damageRowCount > 0
                        ? `${formatMK(damageCharge)} charged · ${damageRowCount} row${damageRowCount === 1 ? "" : "s"}`
                        : "No chairs assessed yet"}
                  </p>
                </div>

                {damageBookings.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    No bookings for this customer yet — record a booking (and
                    its return) first, then assess broken or cracked chairs
                    here.
                  </p>
                ) : (
                  <>
                    <div className="mt-3 max-w-md">
                      <SelectField
                        id="damage-booking"
                        label="Booking"
                        value={damageBookingId}
                        disabled={savingDamage}
                        onValueChange={(v) => {
                          setDamageBookingId(v);
                          setDraftRows(null);
                          setDamageStatus(null);
                        }}
                        options={damageBookings.map((b) => ({
                          value: b._id,
                          label: b.code + (b.status ? ` · ${b.status}` : ""),
                        }))}
                      />
                    </div>

                    <div className="mt-3 space-y-2">
                      {rows.length === 0 && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          No rows for this booking — add how many chairs are
                          broken or cracked and what each one costs.
                        </p>
                      )}
                      {rows.map((row, i) => {
                        const invalid = rowInvalid(row);
                        const charged = isChargedSettlement(row.settlement);
                        const amount =
                          charged &&
                          !invalid &&
                          Number(row.qty) * Math.round(Number(row.unitPrice));
                        return (
                          <div
                            key={row.id ?? `new-${i}`}
                            className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 p-2 dark:border-slate-700 sm:grid-cols-[1.6fr_0.6fr_0.9fr_1fr_auto_auto] sm:items-end"
                          >
                            <div className="space-y-1">
                              <Label className="text-xs">Type</Label>
                              <SelectField
                                id={`damage-kind-${row.id ?? i}`}
                                value={row.kind}
                                disabled={savingDamage}
                                onValueChange={(v) =>
                                  updateRow(i, { kind: v as DamageKind })
                                }
                                options={KIND_OPTIONS}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Qty</Label>
                              <Input
                                type="number"
                                min={1}
                                step={1}
                                inputMode="numeric"
                                value={row.qty}
                                disabled={savingDamage}
                                onChange={(e) =>
                                  updateRow(i, { qty: e.target.value })
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">
                                {row.settlement === "PAYS_REPAIR"
                                  ? "Repair cost each"
                                  : "Price each"}
                              </Label>
                              <Input
                                type="number"
                                min={0}
                                step={1}
                                inputMode="numeric"
                                value={row.unitPrice}
                                disabled={savingDamage}
                                onChange={(e) =>
                                  updateRow(i, { unitPrice: e.target.value })
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Settlement</Label>
                              <SelectField
                                id={`damage-settlement-${row.id ?? i}`}
                                value={row.settlement}
                                disabled={savingDamage}
                                onValueChange={(v) =>
                                  updateRow(i, {
                                    settlement: v as Settlement,
                                  })
                                }
                                options={SETTLEMENT_OPTIONS}
                              />
                            </div>
                            <div className="space-y-1 text-right">
                              <Label className="text-xs">Line total</Label>
                              <p
                                className={`h-9 leading-9 text-sm font-semibold tabular-nums ${
                                  invalid
                                    ? "text-red-600 dark:text-red-400"
                                    : "text-slate-700 dark:text-slate-200"
                                }`}
                              >
                                {invalid
                                  ? "check qty/price"
                                  : charged
                                    ? formatMK(amount || 0)
                                    : row.settlement === "WAIVED"
                                      ? "waived"
                                      : "not charged"}
                              </p>
                            </div>
                            <div className="flex items-end">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-label="Remove row"
                                disabled={savingDamage}
                                onClick={() => removeRow(i)}
                              >
                                <X className="h-4 w-4" aria-hidden />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={addRow}
                        disabled={savingDamage}
                      >
                        <Plus aria-hidden />
                        Add row
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void saveDamage()}
                        disabled={!canSaveDamage}
                      >
                        {savingDamage ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <Save aria-hidden />
                        )}
                        {savingDamage ? "Saving…" : "Save & update totals"}
                      </Button>
                      {rowsDirty && !savingDamage && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDraftRows(null);
                            setDamageStatus(null);
                          }}
                        >
                          Discard edits
                        </Button>
                      )}
                      {damageStatus && (
                        <p
                          role="status"
                          className={`text-xs ${
                            damageStatus.ok
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-red-600 dark:text-red-400"
                          }`}
                        >
                          {damageStatus.text}
                        </p>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      {damageCharge > 0
                        ? `Charged rows are already inside the amount due (${formatMK(
                            damageCharge,
                          )}). Change a qty, price or settlement, save, and every figure follows.`
                        : "Repair / replacement rows add to the bill; client-replaces and waived rows are shown but never charged. Prices come from Settings and can be overridden per row."}
                    </p>
                  </>
                )}
              </div>

              {/* Payments received so far — partial payments are normal, and
                  staff can record one right here without leaving the bill. */}
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">Payments received</p>
                  <p className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                    {formatMK(data.payments)} so far
                  </p>
                </div>
                {data.paymentList.length > 0 && (
                  <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                    {data.paymentList.map((p, i) => (
                      <li
                        key={`${p.paidDate}-${i}`}
                        className="flex items-center justify-between py-1.5 text-xs"
                      >
                        <span className="text-slate-600 dark:text-slate-300">
                          {p.paidDate}
                          {p.method ? ` · ${p.method}` : ""}
                          {p.reference ? ` · ${p.reference}` : ""}
                        </span>
                        <span className="font-semibold tabular-nums">
                          {formatMK(p.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {canEditMoney && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Record a payment (deducted from the amount due
                      immediately)
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto] sm:items-end">
                      <div className="space-y-1">
                        <Label htmlFor="ad-pay-amount" className="text-xs">
                          Amount
                        </Label>
                        <Input
                          id="ad-pay-amount"
                          type="number"
                          min={1}
                          step={1}
                          inputMode="numeric"
                          value={payAmount}
                          disabled={paying}
                          placeholder="0"
                          onChange={(e) => setPayAmount(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Method</Label>
                        <SelectField
                          id="ad-pay-method"
                          value={payMethod}
                          disabled={paying}
                          onValueChange={setPayMethod}
                          options={PAY_METHOD_OPTIONS}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="ad-pay-date" className="text-xs">
                          Date
                        </Label>
                        <DatePicker
                          id="ad-pay-date"
                          value={payDate}
                          disabled={paying}
                          onChange={setPayDate}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="ad-pay-ref" className="text-xs">
                          Reference
                        </Label>
                        <Input
                          id="ad-pay-ref"
                          value={payReference}
                          disabled={paying}
                          placeholder="e.g. MP12345"
                          onChange={(e) => setPayReference(e.target.value)}
                        />
                      </div>
                      <div className="flex items-end">
                        <Button
                          type="button"
                          size="sm"
                          disabled={paying || !payAmount.trim()}
                          onClick={() => void recordPayment()}
                        >
                          {paying ? (
                            <Loader2
                              className="h-4 w-4 animate-spin"
                              aria-hidden
                            />
                          ) : (
                            <Plus aria-hidden />
                          )}
                          {paying ? "Recording…" : "Record payment"}
                        </Button>
                      </div>
                    </div>
                    {payStatus && (
                      <p
                        role="status"
                        className={`text-xs ${
                          payStatus.ok
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-red-600 dark:text-red-400"
                        }`}
                      >
                        {payStatus.text}
                      </p>
                    )}
                  </div>
                )}

                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Outstanding: {formatMK(data.total)}
                </p>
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
                {fileName || fallbackPdfName(data)} ·{" "}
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
