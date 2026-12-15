// Payments & ledger: record customer money and post manual adjustments or waivers.
import {
  useCallback,
  useEffect,
  useState,
  useMemo,
  type FormEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  FileText,
  Receipt,
  Scale,
  ChevronLeft,
  ChevronRight,
  Eye,
} from "lucide-react";
import { apiRequest } from "../../api/client";
import { formatMK, todayBlantyre } from "../../lib/format";
import { matchesQuery } from "../../utils";
import Topbar from "../../components/layout/Topbar";
import Panel from "../../components/common/Panel";
import StatsCard from "../../components/common/StatsCard";
import DataTable, { type Column } from "../../components/common/DataTable";
import SearchFilterBanner from "../../components/common/SearchFilterBanner";
import InvoiceViewerDialog from "../../components/invoices/InvoiceViewerDialog";
import AmountDueDialog from "../../components/invoices/AmountDueDialog";
import CustomerLedgerDialog from "../../components/invoices/CustomerLedgerDialog"; // NEW IMPORT
import PdfViewerDialog from "../../components/systems/PdfViewerDialog";
import SelectField from "../../components/forms/SelectField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface CustomerOption {
  _id: string;
  code: string;
  name: string;
}

interface PaymentRow {
  _id: string;
  paidDate: string;
  amount: number;
  method: string;
  reference: string;
  status: "CONFIRMED" | "VOID";
  customerId?: CustomerOption | string;
}

interface LedgerRow {
  _id: string;
  date: string;
  dueDate: string;
  type: string;
  amount: number;
  description: string;
  reason: string;
  voidedAt?: string | null;
  customerId?: CustomerOption | string;
}

// Type for grouped ledger rows
interface GroupedLedgerRow extends LedgerRow {
  originalEntries: LedgerRow[];
  isGrouped: boolean;
}

interface BalanceSummary {
  charged: number;
  paid: number;
  balance: number;
}

const METHODS = ["AIRTEL_MONEY", "MPAMBA", "CASH", "BANK", "OTHER"];
const DEFAULT_METHOD = "AIRTEL_MONEY";
const ITEMS_PER_PAGE = 5; // Requirement: 5 entries per page

export default function PaymentsPage() {
  const today = todayBlantyre();
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [invoice, setInvoice] = useState<{
    id: string;
    number: string;
    title: string;
  } | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [receipt, setReceipt] = useState<{
    id: string;
    number: string;
    title: string;
  } | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [amountDueOpen, setAmountDueOpen] = useState(false);

  // Search state
  const [searchParams, setSearchParams] = useSearchParams();
  const searchQ = (searchParams.get("q") ?? "").trim();

  function clearSearchQ() {
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    setSearchParams(next, { replace: true });
  }

  // Form states
  const [payCustomerId, setPayCustomerId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState(DEFAULT_METHOD);
  const [payReference, setPayReference] = useState("");
  const [saving, setSaving] = useState(false);

  const [balance, setBalance] = useState<BalanceSummary | null>(null);
  const [balanceTick, setBalanceTick] = useState(0);

  const [adjCustomerId, setAdjCustomerId] = useState("");
  const [adjAmount, setAdjAmount] = useState("");
  const [adjDirection, setAdjDirection] = useState<"LESS" | "MORE">("LESS");
  const [adjReason, setAdjReason] = useState("");
  const [adjSaving, setAdjSaving] = useState(false);

  // --- NEW: Pagination & Modal State ---
  const [paymentsPage, setPaymentsPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [selectedCustomerLedger, setSelectedCustomerLedger] = useState<{
    name: string;
    entries: LedgerRow[];
  } | null>(null);

  const loadAll = useCallback(async () => {
    setError("");
    try {
      const [custRes, payRes, ledRes] = await Promise.all([
        apiRequest<{ data: CustomerOption[] }>("/customers"),
        apiRequest<{ data: PaymentRow[] }>("/payments"),
        apiRequest<{ data: LedgerRow[] }>("/ledger"),
      ]);
      const custs = custRes.data || [];
      setCustomers(custs);
      setPayments(payRes.data || []);
      setLedger(ledRes.data || []);
      if (custs.length > 0) {
        setPayCustomerId((prev) => prev || custs[0]._id);
        setAdjCustomerId((prev) => prev || custs[0]._id);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load payments and ledger",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!payCustomerId) return;
    let cancelled = false;
    apiRequest<{ data: BalanceSummary }>(`/ledger/balance/${payCustomerId}`)
      .then((res) => {
        if (cancelled) return;
        setBalance(res.data);
        setPayAmount(res.data.balance > 0 ? String(res.data.balance) : "");
      })
      .catch(() => {
        if (cancelled) return;
        setBalance(null);
        setPayAmount("");
      });
    return () => {
      cancelled = true;
    };
  }, [payCustomerId, balanceTick]);

  async function handleRecordPayment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const amount = Number(payAmount);
    setFeedback("");
    setError("");
    setSaving(true);
    setInvoice(null);
    setReceipt(null);
    try {
      const res = await apiRequest<{
        data: unknown;
        invoice: { id: string; number: string; title: string } | null;
        invoiceError: string | null;
        receipt: { id: string; number: string; title: string } | null;
        receiptError: string | null;
      }>("/payments", {
        method: "POST",
        body: {
          customerId: payCustomerId,
          amount,
          paidDate: today,
          method: payMethod,
          reference: payReference.trim(),
        },
      });
      if (res.invoice) {
        setFeedback(
          `Recorded payment of ${formatMK(amount)}. Invoice ${res.invoice.number} generated.${
            res.receipt ? ` Receipt ${res.receipt.number} generated.` : ""
          }`,
        );
        setInvoice(res.invoice);
      } else if (res.invoiceError) {
        setFeedback(
          `Recorded payment of ${formatMK(amount)}. Invoice could not be generated (${res.invoiceError}).`,
        );
      } else {
        setFeedback(`Recorded payment of ${formatMK(amount)}.`);
      }
      if (res.receipt) setReceipt(res.receipt);
      setPayReference("");
      setPayMethod(DEFAULT_METHOD);
      setPayAmount("");
      setBalanceTick((t) => t + 1);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record payment");
    } finally {
      setSaving(false);
    }
  }

  async function handleRecordAdjustment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (adjSaving) return;
    const entered = Math.abs(Number(adjAmount));
    const amount = adjDirection === "LESS" ? -entered : entered;
    setFeedback("");
    setError("");
    setInvoice(null);
    setAdjSaving(true);
    try {
      await apiRequest("/ledger/adjustments", {
        method: "POST",
        body: {
          customerId: adjCustomerId,
          type: "ADJUSTMENT",
          amount,
          date: today,
          dueDate: today,
          reason: adjReason.trim(),
        },
      });
      setFeedback(
        adjDirection === "LESS"
          ? `Reduced the balance by ${formatMK(entered)}.`
          : `Increased the balance by ${formatMK(entered)}.`,
      );
      setAdjAmount("");
      setAdjReason("");
      setBalanceTick((t) => t + 1);
      void loadAll();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to record adjustment",
      );
    } finally {
      setAdjSaving(false);
    }
  }

  function custLabel(c?: CustomerOption | string): string {
    if (!c) return "–";
    if (typeof c === "string") return c;
    return `${c.code} · ${c.name}`;
  }

  // Filtering logic
  const visiblePayments = searchQ
    ? payments.filter((p) =>
        matchesQuery(
          searchQ,
          p.reference,
          p.method,
          p.status,
          p.paidDate,
          String(p.amount),
          custLabel(p.customerId),
        ),
      )
    : payments;

  const visibleLedger = searchQ
    ? ledger.filter((e) =>
        matchesQuery(
          searchQ,
          e.description,
          e.reason,
          e.type,
          e.date,
          String(e.amount),
          custLabel(e.customerId),
        ),
      )
    : ledger;

  // --- NEW: Grouping Logic for Ledger ---
  const groupedLedger = useMemo(() => {
    const groups: Record<string, GroupedLedgerRow> = {};

    visibleLedger.forEach((entry) => {
      const custKey =
        typeof entry.customerId === "object"
          ? entry.customerId._id
          : entry.customerId || "unknown";

      if (!groups[custKey]) {
        groups[custKey] = {
          ...entry, // Use latest entry as base
          amount: entry.amount, // Start with this amount
          originalEntries: [entry],
          isGrouped: true,
        };
      } else {
        groups[custKey].amount += entry.amount; // Sum amounts
        groups[custKey].originalEntries.push(entry); // Track all entries
      }
    });

    return Object.values(groups);
  }, [visibleLedger]);

  // --- NEW: Pagination Logic ---
  const paginatedPayments = useMemo(() => {
    const start = (paymentsPage - 1) * ITEMS_PER_PAGE;
    return visiblePayments.slice(start, start + ITEMS_PER_PAGE);
  }, [visiblePayments, paymentsPage]);

  const paginatedLedger = useMemo(() => {
    const start = (ledgerPage - 1) * ITEMS_PER_PAGE;
    return groupedLedger.slice(start, start + ITEMS_PER_PAGE);
  }, [groupedLedger, ledgerPage]);

  const totalPaymentPages = Math.ceil(visiblePayments.length / ITEMS_PER_PAGE);
  const totalLedgerPages = Math.ceil(groupedLedger.length / ITEMS_PER_PAGE);

  const customerOptions = customers.map((c) => ({
    value: c._id,
    label: `${c.code} — ${c.name}`,
  }));

  const paymentColumns: Column<PaymentRow>[] = [
    {
      key: "paidDate",
      header: "Date",
      render: (d) => (
        <span className="tabular-nums text-slate-600 dark:text-slate-300">
          {d.paidDate}
        </span>
      ),
    },
    {
      key: "customer",
      header: "Customer",
      render: (d) => (
        <span className="font-medium">{custLabel(d.customerId)}</span>
      ),
    },
    {
      key: "method",
      header: "Method",
      render: (d) => (
        <span className="text-slate-600 dark:text-slate-300">{d.method}</span>
      ),
    },
    {
      key: "reference",
      header: "Reference",
      render: (d) => (
        <span className="tabular-nums text-slate-500 dark:text-slate-400">
          {d.reference || "–"}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      align: "right",
      render: (d) => (
        <span className="font-semibold tabular-nums">{formatMK(d.amount)}</span>
      ),
    },
  ];

  // --- UPDATED: Ledger Columns with Action ---
  const ledgerColumns: Column<GroupedLedgerRow>[] = [
    {
      key: "date",
      header: "Date",
      render: (d) => (
        <span className="tabular-nums text-slate-600 dark:text-slate-300">
          {d.date}
        </span>
      ),
    },
    {
      key: "customer",
      header: "Customer",
      render: (d) => (
        <span className="font-medium">{custLabel(d.customerId)}</span>
      ),
    },
    {
      key: "type",
      header: "Type",
      render: (d) => (
        <span className="text-slate-600 dark:text-slate-300">
          {d.originalEntries.length > 1 ? "MULTIPLE" : d.type}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Total Amount",
      align: "right",
      render: (d) => (
        <span
          className={`font-semibold tabular-nums ${d.amount < 0 ? "text-red-600 dark:text-red-400" : ""}`}
        >
          {formatMK(d.amount)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (d) => (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 px-2 text-slate-500 hover:text-slate-900"
          onClick={() =>
            setSelectedCustomerLedger({
              name: custLabel(d.customerId),
              entries: d.originalEntries,
            })
          }
        >
          <Eye className="h-4 w-4 mr-1" />
          View
        </Button>
      ),
    },
  ];

  const todayTotal = payments
    .filter((p) => p.paidDate === today && p.status === "CONFIRMED")
    .reduce((s, p) => s + p.amount, 0);
  const confirmedPayments = payments.filter((p) => p.status === "CONFIRMED");
  const receivedMonth = confirmedPayments
    .filter((p) => p.paidDate.startsWith(today.slice(0, 7)))
    .reduce((s, p) => s + p.amount, 0);
  const totalCharged = ledger
    .filter((e) => !e.voidedAt)
    .reduce((s, e) => s + e.amount, 0);
  const totalPaid = confirmedPayments.reduce((s, p) => s + p.amount, 0);
  const totalOwing = totalCharged - totalPaid;

  const payAmountNumber = Number(payAmount);
  const payValid = Number.isInteger(payAmountNumber) && payAmountNumber > 0;
  const adjAmountNumber = Number(adjAmount);
  const adjValid = Number.isInteger(adjAmountNumber) && adjAmountNumber > 0;

  return (
    <div>
      <Topbar
        title="Payments & ledger"
        subtitle="Record money received and post adjustments or fee waivers"
        rightSlot={
          <span className="text-sm text-slate-500 dark:text-slate-400">
            Today:{" "}
            <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {formatMK(todayTotal)}
            </span>
          </span>
        }
      />

      <div className="space-y-6">
        {feedback && (
          <p
            role="status"
            className="flex flex-wrap items-center gap-3 text-sm text-emerald-700 dark:text-emerald-400"
          >
            <span className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {feedback}
            </span>
            {invoice && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setInvoiceOpen(true)}
              >
                <Receipt aria-hidden />
                Open invoice
              </Button>
            )}
            {receipt && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReceiptOpen(true)}
              >
                <Receipt aria-hidden />
                Open receipt
              </Button>
            )}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 text-sm text-red-600 dark:text-red-400"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Panel
            title="Record payment"
            action={
              <Receipt
                className="h-4 w-4 text-slate-400 dark:text-slate-500"
                aria-hidden
              />
            }
          >
            <form onSubmit={handleRecordPayment} className="space-y-4 p-5">
              <SelectField
                id="payCustomer"
                label="Customer"
                value={payCustomerId}
                onValueChange={(v) => {
                  setPayCustomerId(v);
                  setAmountDueOpen(false);
                }}
                placeholder={
                  customerOptions.length ? undefined : "No customers yet"
                }
                options={customerOptions}
              />

              {balance && (
                <div className="grid grid-cols-3 gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 text-center">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Charged
                    </p>
                    <p className="text-sm font-semibold tabular-nums">
                      {formatMK(balance.charged)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Paid
                    </p>
                    <p className="text-sm font-semibold tabular-nums">
                      {formatMK(balance.paid)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {balance.balance < 0 ? "In credit" : "Owing"}
                    </p>
                    <p
                      className={`text-sm font-semibold tabular-nums ${balance.balance > 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}
                    >
                      {formatMK(Math.abs(balance.balance))}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!payCustomerId}
                  onClick={() => setAmountDueOpen(true)}
                >
                  <FileText aria-hidden />
                  Amount due
                </Button>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Statement of account to send to the customer
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="payAmount">Amount (MK)</Label>
                  <Input
                    id="payAmount"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder={
                      balance && balance.balance <= 0
                        ? "Nothing owing"
                        : undefined
                    }
                  />
                  {balance && balance.balance > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Pre-filled with the amount owing. Edit it for a part
                      payment.
                    </p>
                  )}
                </div>
                <SelectField
                  id="payMethod"
                  label="Method"
                  value={payMethod}
                  onValueChange={setPayMethod}
                  options={METHODS.map((m) => ({ value: m, label: m }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="payRef">Reference / receipt</Label>
                <Input
                  id="payRef"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value)}
                  placeholder="Transaction ID or receipt number"
                />
              </div>
              <Button
                type="submit"
                disabled={!payCustomerId || !payValid || saving}
              >
                {saving ? "Saving…" : "Save payment"}
              </Button>
            </form>
          </Panel>

          <Panel
            title="Adjustment / fee waiver"
            action="Fix a customer's balance without a payment"
          >
            <form onSubmit={handleRecordAdjustment} className="space-y-4 p-5">
              <SelectField
                id="adjCustomer"
                label="Customer"
                value={adjCustomerId}
                onValueChange={setAdjCustomerId}
                placeholder={
                  customerOptions.length ? undefined : "No customers yet"
                }
                options={customerOptions}
              />
              <div className="space-y-2">
                <Label>What do you want to do?</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={adjDirection === "LESS" ? "default" : "outline"}
                    onClick={() => setAdjDirection("LESS")}
                  >
                    Customer owes less
                  </Button>
                  <Button
                    type="button"
                    variant={adjDirection === "MORE" ? "default" : "outline"}
                    onClick={() => setAdjDirection("MORE")}
                  >
                    Customer owes more
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="adjAmount">By how much? (MK)</Label>
                <Input
                  id="adjAmount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  required
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  placeholder="e.g. 2000"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="adjReason">Reason</Label>
                <Input
                  id="adjReason"
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. goodwill late fee waiver"
                />
              </div>
              <Button
                type="submit"
                variant="outline"
                disabled={
                  !adjCustomerId || !adjValid || !adjReason.trim() || adjSaving
                }
              >
                {adjSaving ? "Posting…" : "Post adjustment"}
              </Button>
            </form>
          </Panel>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Loading history…
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <StatsCard
                tone="green"
                icon={Receipt}
                label="Received today"
                value={formatMK(todayTotal)}
                subtext={`Confirmed payments · ${today}`}
              />
              <StatsCard
                tone="blue"
                icon={Banknote}
                label="Received this month"
                value={formatMK(receivedMonth)}
                subtext={`${confirmedPayments.filter((p) => p.paidDate.startsWith(today.slice(0, 7))).length} payment${confirmedPayments.filter((p) => p.paidDate.startsWith(today.slice(0, 7))).length === 1 ? "" : "s"} in ${today.slice(0, 7)}`}
              />
              <StatsCard
                tone={totalOwing > 0 ? "red" : "green"}
                icon={Scale}
                label="Total owing (all customers)"
                value={formatMK(Math.abs(totalOwing))}
                subtext={
                  totalOwing > 0
                    ? "Charges not yet covered by payments"
                    : "Nothing outstanding"
                }
              />
            </div>

            {searchQ && (
              <SearchFilterBanner query={searchQ} onClear={clearSearchQ} />
            )}

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Panel
                title="Recent payments"
                action={`${visiblePayments.length} total`}
              >
                <DataTable
                  caption="Payments recorded"
                  columns={paymentColumns}
                  rows={paginatedPayments}
                  rowKey={(d) => d._id}
                  emptyText={
                    searchQ
                      ? "No payments match this search."
                      : "No payments recorded yet."
                  }
                />
                {/* Pagination Controls for Payments */}
                {totalPaymentPages > 1 && (
                  <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 px-4 py-3">
                    <span className="text-xs text-slate-500">
                      Page {paymentsPage} of {totalPaymentPages}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setPaymentsPage((p) => Math.max(1, p - 1))
                        }
                        disabled={paymentsPage === 1}
                      >
                        <ChevronLeft className="h-4 w-4" /> Prev
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setPaymentsPage((p) =>
                            Math.min(totalPaymentPages, p + 1),
                          )
                        }
                        disabled={paymentsPage === totalPaymentPages}
                      >
                        Next <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </Panel>

              <Panel
                title="Recent ledger entries"
                action={`${groupedLedger.length} customers`}
              >
                <DataTable
                  caption="Manual ledger movements"
                  columns={ledgerColumns}
                  rows={paginatedLedger}
                  rowKey={(d) =>
                    typeof d.customerId === "object"
                      ? d.customerId._id
                      : String(d.customerId)
                  }
                  emptyText={
                    searchQ
                      ? "No ledger entries match this search."
                      : "No manual ledger entries yet."
                  }
                />
                {/* Pagination Controls for Ledger */}
                {totalLedgerPages > 1 && (
                  <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 px-4 py-3">
                    <span className="text-xs text-slate-500">
                      Page {ledgerPage} of {totalLedgerPages}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                        disabled={ledgerPage === 1}
                      >
                        <ChevronLeft className="h-4 w-4" /> Prev
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setLedgerPage((p) =>
                            Math.min(totalLedgerPages, p + 1),
                          )
                        }
                        disabled={ledgerPage === totalLedgerPages}
                      >
                        Next <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </Panel>
            </div>
          </>
        )}
      </div>

      <InvoiceViewerDialog
        docId={invoiceOpen ? (invoice?.id ?? null) : null}
        title={invoice?.title || invoice?.number || "Invoice"}
        autoShare
        onClose={() => setInvoiceOpen(false)}
      />

      <PdfViewerDialog
        open={receiptOpen && !!receipt}
        onOpenChange={(o) => setReceiptOpen(o)}
        contentPath={`/files/${receipt?.id || ""}/content`}
        title={receipt?.title || "Receipt"}
        subtitle="Payment receipt"
        fileName={receipt?.number}
      />

      <AmountDueDialog
        customerId={amountDueOpen ? payCustomerId : null}
        onClose={() => setAmountDueOpen(false)}
      />

      {/* NEW: Modal for viewing specific customer's ledger history */}
      <CustomerLedgerDialog
        open={!!selectedCustomerLedger}
        onClose={() => setSelectedCustomerLedger(null)}
        customerName={selectedCustomerLedger?.name || ""}
        entries={selectedCustomerLedger?.entries || []}
      />
    </div>
  );
}
