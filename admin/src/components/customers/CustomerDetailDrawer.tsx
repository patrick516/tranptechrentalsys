// Side panel with one customer's balance, contacts, bookings, payments,
// ledger and interaction history. Built on the shadcn Sheet.
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { apiRequest } from "../../api/client";
import { customersApi } from "../../api/customers";
import { interactionsApi } from "../../api/interactions";
import { useAuth } from "../../context/AuthContext";
import { formatMK } from "../../lib/format";
import type { CustomerDetail, InteractionItem } from "../../types/customer";
import CustomerStatus from "./CustomerStatus";
import LogInteractionDialog, {
  type LogInteractionPayload,
} from "./LogInteractionDialog";
import { typeLabel } from "./customerOptions";
import {
  BookingsSection,
  ContactsSection,
  InteractionsSection,
  LedgerSection,
  PaymentsSection,
} from "./CustomerDetailSections";

interface CustomerDetailDrawerProps {
  customerId: string | null;
  onClose: () => void;
}

export default function CustomerDetailDrawer({
  customerId,
  onClose,
}: CustomerDetailDrawerProps) {
  const { user } = useAuth();
  const canEdit = user?.role === "ADMIN" || user?.role === "STAFF";

  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [interactions, setInteractions] = useState<InteractionItem[]>([]);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [loading, setLoading] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  // New key each time the log dialog opens, so its form starts empty. It never
  // changes while the dialog is closing, which can freeze the page.
  const [logKey, setLogKey] = useState(0);
  const [pricingSaving, setPricingSaving] = useState(false);
  const [pricingError, setPricingError] = useState("");
  const latest = useRef(0); // ignores answers that arrive after a newer request

  const load = useCallback(async (id: string) => {
    const ticket = ++latest.current;
    setLoading(true);
    try {
      const [detailRes, interactionsRes] = await Promise.all([
        customersApi.get(id),
        interactionsApi.list(id),
      ]);
      if (ticket !== latest.current) return;
      setError("");
      setDetail(detailRes.data);
      setInteractions(interactionsRes.data || []);
    } catch (err) {
      if (ticket === latest.current)
        setError(
          err instanceof Error ? err.message : "Failed to load the customer",
        );
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, []);

  // The parent remounts the drawer for each customer, so the state above is
  // already empty when this runs.
  useEffect(() => {
    if (!customerId) return;
    load(customerId);
  }, [customerId, load]);

  function openLog() {
    setLogKey((k) => k + 1);
    setLogOpen(true);
  }

  async function logInteraction(payload: LogInteractionPayload) {
    if (!customerId) return;
    await interactionsApi.create({ customerId, ...payload });
    setFeedback("Interaction saved.");
    void load(customerId);
  }

  // Switches member pricing (flat price per day) on or off for this customer.
  async function changeFlatPricing(next: boolean) {
    if (!customerId || pricingSaving) return;
    setPricingSaving(true);
    setPricingError("");
    setFeedback("");
    try {
      await apiRequest(`/customers/${customerId}`, {
        method: "PATCH",
        body: { flatPricing: next },
      });
      setFeedback(
        next
          ? "Member pricing is on. New bookings ask for a flat price per day."
          : "Member pricing is off. New bookings use the standard rate.",
      );
      await load(customerId);
    } catch (err) {
      setPricingError(
        err instanceof Error ? err.message : "Could not change member pricing",
      );
    } finally {
      setPricingSaving(false);
    }
  }

  const customer = detail?.customer;
  const flatPricing = Boolean(
    (customer as unknown as { flatPricing?: boolean } | undefined)?.flatPricing,
  );

  return (
    <Sheet
      open={customerId !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader className="pr-8">
          <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {customer?.code ?? "\u00a0"}
          </p>
          <SheetTitle>{customer?.name ?? "Customer"}</SheetTitle>
          <SheetDescription>
            {customer
              ? `${typeLabel(customer.type)} · ${customer.area || "No area"}`
              : "Loading…"}
          </SheetDescription>
        </SheetHeader>

        {!detail ? (
          error ? (
            <p
              role="alert"
              className="mt-6 flex flex-wrap items-start gap-x-2 text-sm text-red-600 dark:text-red-400"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{error}</span>
              {customerId && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setError("");
                    void load(customerId);
                  }}
                  className="font-medium underline underline-offset-2 disabled:opacity-60"
                >
                  {loading ? "Retrying…" : "Try again"}
                </button>
              )}
            </p>
          ) : (
            <p
              role="status"
              className="mt-6 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Loading customer…
            </p>
          )
        ) : (
          <div className="mt-6 space-y-8">
            {feedback && (
              <p
                role="status"
                className="flex items-start gap-2 text-sm text-green-700 dark:text-green-400"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {feedback}
              </p>
            )}

            <div className="flex items-end justify-between gap-4 border-y border-slate-200 dark:border-slate-700 py-4">
              <div>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Current balance
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {formatMK(detail.balance)}
                </p>
              </div>
              <CustomerStatus status={detail.customer.status} />
            </div>

            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-[#005098]"
                  checked={flatPricing}
                  disabled={!canEdit || pricingSaving}
                  onChange={(e) => void changeFlatPricing(e.target.checked)}
                />
                <span>
                  <span className="block text-sm font-medium">
                    Member pricing (flat price per day)
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
                    When on, each booking for this customer is charged a flat
                    price that you type on the booking, instead of chairs ×
                    rate. Use it for arrangements such as a church&apos;s Sunday
                    price.
                  </span>
                </span>
              </label>
              {pricingSaving && (
                <p
                  role="status"
                  className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  Saving…
                </p>
              )}
              {pricingError && (
                <p
                  role="alert"
                  className="mt-2 flex items-start gap-2 text-xs text-red-600 dark:text-red-400"
                >
                  <AlertCircle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    aria-hidden
                  />
                  {pricingError}
                </p>
              )}
            </div>

            <ContactsSection contacts={detail.customer.contacts ?? []} />
            <BookingsSection bookings={detail.bookings ?? []} />
            <PaymentsSection payments={detail.payments ?? []} />
            <LedgerSection entries={detail.ledgerEntries ?? []} />
            <InteractionsSection items={interactions} onLog={openLog} />
          </div>
        )}

        <LogInteractionDialog
          key={`log-${logKey}`}
          open={logOpen}
          onOpenChange={setLogOpen}
          customerName={customer?.name ?? "this customer"}
          onLog={logInteraction}
        />
      </SheetContent>
    </Sheet>
  );
}
