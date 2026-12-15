// Stock: how many chairs exist, what is free day-by-day, and every movement
// that changed the fleet. Adding chairs and recording movements happen in
// modal dialogs opened from the icon buttons at the top.
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  Loader2,
  PackagePlus,
} from "lucide-react";
import { apiRequest } from "../../api/client";
import { formatMK, todayBlantyre } from "../../lib/format";
import { matchesQuery } from "../../utils";
import Topbar from "../../components/layout/Topbar";
import Panel from "../../components/common/Panel";
import DataTable, { type Column } from "../../components/common/DataTable";
import SearchFilterBanner from "../../components/common/SearchFilterBanner";
import FormDialog from "../../components/common/FormDialog";
import FormField from "../../components/forms/FormField";
import SelectField from "../../components/forms/SelectField";
import StatsCard from "../../components/common/StatsCard";
import { BarsChart } from "../../components/charts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";

interface AvailabilityDay {
  date: string;
  totalOwned: number;
  reservedOrOut: number;
  available: number;
}

interface AvailabilityReport {
  totalOwned: number;
  totalCost: number;
  purchasedQty: number;
  minAvailable: number;
  days: AvailabilityDay[];
}

type MovementType =
  | "PURCHASE"
  | "LOST"
  | "DAMAGED"
  | "REPAIRED"
  | "FOUND"
  | "WRITE_OFF";

interface MovementRow {
  _id: string;
  date: string;
  type: MovementType;
  qty: number;
  costPerChair?: number;
  note: string;
}

interface MovementPayload {
  type: MovementType;
  qty: number;
  costPerChair?: number;
  date: string;
  note: string;
}

type DialogKind = "add" | "movement";

// Purchases go through the "Add chairs" dialog, which asks for the price, so
// they are not offered here.
const MOVEMENT_OPTIONS: { value: MovementType; label: string }[] = [
  { value: "FOUND", label: "FOUND (+)" },
  { value: "REPAIRED", label: "REPAIRED (+)" },
  { value: "LOST", label: "LOST (−)" },
  { value: "DAMAGED", label: "DAMAGED (−)" },
  { value: "WRITE_OFF", label: "WRITE_OFF (−)" },
];

function wholeNumber(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

// ---------------------------------------------------------------------------
// Dialog: add chairs (records a PURCHASE movement with its cost)
// ---------------------------------------------------------------------------
function AddChairsDialog({
  open,
  onOpenChange,
  today,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  today: string;
  onSave: (payload: MovementPayload) => Promise<void>;
}) {
  const [qty, setQty] = useState("50");
  const [cost, setCost] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");

  const chairs = wholeNumber(qty);
  // The price is required: it feeds the "Total chair cost" figure.
  const costPerChair = cost === "" ? NaN : Number(cost);
  const validCost = Number.isInteger(costPerChair) && costPerChair > 0;
  const totalCost = chairs !== null && validCost ? chairs * costPerChair : null;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add chairs to inventory"
      description="Records a PURCHASE movement and what you paid."
      submitLabel="Add chairs"
      submittingLabel="Adding…"
      submitDisabled={chairs === null || !validCost || !date}
      onSubmit={() =>
        onSave({
          type: "PURCHASE",
          qty: chairs ?? 0,
          costPerChair,
          date,
          note: note.trim() || "Added chairs to inventory",
        })
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField
          label="Quantity"
          htmlFor="add-qty"
          error={
            chairs === null ? "Enter a whole number, 1 or more." : undefined
          }
        >
          <Input
            id="add-qty"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            required
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </FormField>
        <FormField
          label="Cost per chair (MK)"
          htmlFor="add-cost"
          hint="Whole Kwacha."
          error={
            cost !== "" && !validCost
              ? "Enter a whole number above 0."
              : undefined
          }
        >
          <Input
            id="add-cost"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            required
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            placeholder="e.g. 3500"
          />
        </FormField>
        <FormField label="Date" htmlFor="add-date">
          <DatePicker
            id="add-date"
            required
            value={date}
            onChange={setDate}
          />
        </FormField>
      </div>
      <p
        role="status"
        className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-700 dark:text-slate-200"
      >
        {totalCost !== null ? (
          <>
            Total cost:{" "}
            <strong className="tabular-nums">{formatMK(totalCost)}</strong>{" "}
            <span className="text-slate-500 dark:text-slate-400">
              ({chairs} × {formatMK(costPerChair)})
            </span>
          </>
        ) : (
          <span className="text-slate-500 dark:text-slate-400">
            Enter a cost per chair to see the total (quantity × price).
          </span>
        )}
      </p>
      <FormField
        label="Supplier / batch note"
        htmlFor="add-note"
        hint="Optional."
      >
        <Input
          id="add-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. bought 50 plastic chairs in Limbe"
        />
      </FormField>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Dialog: record any other stock movement (lost, damaged, repaired, found...)
// ---------------------------------------------------------------------------
function MovementDialog({
  open,
  onOpenChange,
  today,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  today: string;
  onSave: (payload: MovementPayload) => Promise<void>;
}) {
  const [type, setType] = useState<MovementType>("DAMAGED");
  const [qty, setQty] = useState("1");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");

  const chairs = wholeNumber(qty);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record a stock movement"
      description="Negative types reduce the fleet. To buy new chairs, use Add chairs."
      submitLabel="Record"
      submittingLabel="Saving…"
      submitDisabled={chairs === null || !date}
      onSubmit={() =>
        onSave({ type, qty: chairs ?? 0, date, note: note.trim() })
      }
    >
      <SelectField
        id="mov-type"
        label="Type"
        value={type}
        onValueChange={(v) => setType(v as MovementType)}
        options={MOVEMENT_OPTIONS}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Quantity"
          htmlFor="mov-qty"
          error={
            chairs === null ? "Enter a whole number, 1 or more." : undefined
          }
        >
          <Input
            id="mov-qty"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            required
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </FormField>
        <FormField label="Date" htmlFor="mov-date">
          <DatePicker
            id="mov-date"
            required
            value={date}
            onChange={setDate}
          />
        </FormField>
      </div>
      <FormField
        label="Note"
        htmlFor="mov-note"
        hint="Optional reason for the movement."
      >
        <Input
          id="mov-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Reason for the movement"
        />
      </FormField>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function StockPage() {
  const today = todayBlantyre();
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [report, setReport] = useState<AvailabilityReport | null>(null);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [openDialog, setOpenDialog] = useState<DialogKind | null>(null);
  const [dialogKey, setDialogKey] = useState(0); // new key per open, so forms start clean

  // Global search hands off /stock?q=<term> — filter the movement ledger.
  const [searchParams, setSearchParams] = useSearchParams();
  const searchQ = (searchParams.get("q") ?? "").trim();

  function clearSearchQ() {
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    setSearchParams(next, { replace: true });
  }

  const loadStock = useCallback(async () => {
    setLoading(true);
    try {
      const [availRes, movRes] = await Promise.all([
        apiRequest<{ data: AvailabilityReport }>(
          `/stock/availability?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`,
        ),
        apiRequest<{ data: MovementRow[] }>("/stock/movements"),
      ]);
      setReport(availRes.data);
      setMovements(movRes.data || []);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stock");
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    loadStock();
  }, [loadStock]);

  function openFor(kind: DialogKind) {
    setFeedback("");
    setDialogKey((k) => k + 1);
    setOpenDialog(kind);
  }

  // The handlers throw on failure: the dialog shows the message itself.
  async function addChairs(payload: MovementPayload) {
    await apiRequest("/stock/movements", { method: "POST", body: payload });
    const spent =
      payload.costPerChair && payload.costPerChair > 0
        ? ` for ${formatMK(payload.qty * payload.costPerChair)}`
        : "";
    setFeedback(`Added ${payload.qty} chairs${spent} to stock.`);
    void loadStock(); // refresh in the background so the dialog closes right away
  }

  async function recordMovement(payload: MovementPayload) {
    await apiRequest("/stock/movements", { method: "POST", body: payload });
    setFeedback(`Recorded ${payload.type} movement of ${payload.qty} chairs.`);
    void loadStock();
  }

  const days = report?.days || [];
  const chartData = days.slice(-31).map((d) => ({
    label: d.date.slice(5),
    value: d.available,
  }));

  // Purchases made before cost tracking have no price, so the total is understated.
  const purchasesWithoutCost = movements.filter(
    (m) => m.type === "PURCHASE" && !(m.costPerChair && m.costPerChair > 0),
  ).length;

  const costSubtext =
    purchasesWithoutCost > 0
      ? `${purchasesWithoutCost} purchase${purchasesWithoutCost === 1 ? "" : "s"} have no cost recorded`
      : report?.purchasedQty
        ? `${report.purchasedQty} chairs purchased`
        : "no purchases recorded yet";

  const availabilityColumns: Column<AvailabilityDay>[] = [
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
      key: "total",
      header: "Owned",
      align: "right",
      render: (d) => (
        <span className="tabular-nums text-slate-600 dark:text-slate-300">
          {d.totalOwned}
        </span>
      ),
    },
    {
      key: "out",
      header: "Reserved / out",
      align: "right",
      render: (d) => <span className="tabular-nums">{d.reservedOrOut}</span>,
    },
    {
      key: "available",
      header: "Available",
      align: "right",
      render: (d) => (
        <span
          className={`font-semibold tabular-nums ${d.available === 0 ? "text-red-600 dark:text-red-400" : ""}`}
        >
          {d.available}
        </span>
      ),
    },
  ];

  const movementColumns: Column<MovementRow>[] = [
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
      key: "type",
      header: "Type",
      render: (d) => (
        <span
          className={`text-slate-700 dark:text-slate-300 ${d.type === "LOST" || d.type === "DAMAGED" || d.type === "WRITE_OFF" ? "text-red-600 dark:text-red-400" : ""}`}
        >
          {d.type}
        </span>
      ),
    },
    {
      key: "qty",
      header: "Qty",
      align: "right",
      render: (d) => (
        <span className="font-semibold tabular-nums">{d.qty}</span>
      ),
    },
    {
      key: "cost",
      header: "Cost",
      align: "right",
      render: (d) =>
        d.type === "PURCHASE" && (d.costPerChair ?? 0) > 0 ? (
          <span className="tabular-nums">
            <span className="font-semibold">
              {formatMK(d.qty * (d.costPerChair ?? 0))}
            </span>
            <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">
              ({formatMK(d.costPerChair)}/chair)
            </span>
          </span>
        ) : (
          <span className="text-slate-400 dark:text-slate-500">–</span>
        ),
    },
    {
      key: "note",
      header: "Note",
      render: (d) => (
        <span className="text-slate-500 dark:text-slate-400">
          {d.note || "–"}
        </span>
      ),
    },
  ];

  const visibleMovements = searchQ
    ? movements.filter((m) =>
        matchesQuery(
          searchQ,
          m.type,
          m.date,
          m.note,
          String(m.qty),
          m.costPerChair != null ? String(m.costPerChair) : "",
        ),
      )
    : movements;

  return (
    <div>
      <Topbar
        title="Chair stock"
        subtitle="Inventory, day-by-day availability and movement ledger"
        rightSlot={
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <Label
                htmlFor="stockFrom"
                className="mb-1.5 block text-xs text-slate-500 dark:text-slate-400"
              >
                From
              </Label>
              <DatePicker
                id="stockFrom"
                className="w-44"
                value={fromDate}
                onChange={setFromDate}
                max={toDate}
              />
            </div>
            <div>
              <Label
                htmlFor="stockTo"
                className="mb-1.5 block text-xs text-slate-500 dark:text-slate-400"
              >
                To
              </Label>
              <DatePicker
                id="stockTo"
                className="w-44"
                value={toDate}
                onChange={setToDate}
                min={fromDate}
              />
            </div>
            <Button
              type="button"
              size="icon"
              className="h-10 w-10"
              title="Add chairs to inventory"
              aria-label="Add chairs to inventory"
              onClick={() => openFor("add")}
            >
              <PackagePlus aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="h-10 w-10"
              title="Record a stock movement"
              aria-label="Record a stock movement"
              onClick={() => openFor("movement")}
            >
              <ArrowLeftRight aria-hidden />
            </Button>
          </div>
        }
      />

      <div className="space-y-6">
        {feedback && (
          <p
            role="status"
            className="flex items-start gap-2 text-sm text-emerald-700 dark:text-emerald-400"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {feedback}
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatsCard label="Chairs owned" value={report?.totalOwned ?? 0} />
          <StatsCard
            label="Total chair cost"
            value={formatMK(report?.totalCost ?? 0)}
            subtext={costSubtext}
          />
          <StatsCard
            label="Free at the worst moment in range"
            value={report?.minAvailable ?? 0}
            subtext={fromDate === toDate ? fromDate : `${fromDate} → ${toDate}`}
          />
          <StatsCard
            label="Movements recorded"
            value={movements.length}
            subtext="lifetime stock ledger"
          />
        </div>

        <Panel
          title="Availability by day"
          action={days.length ? `${fromDate} → ${toDate}` : undefined}
        >
          {loading && !report ? (
            <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Loading stock…
            </div>
          ) : (
            <>
              <div className="p-5">
                <BarsChart
                  data={chartData}
                  height={280}
                  yLegend="chairs free"
                  formatValue={(v) => String(v)}
                />
              </div>
              <div className="border-t border-slate-100 dark:border-slate-800">
                <DataTable
                  caption="Daily availability"
                  columns={availabilityColumns}
                  rows={days}
                  rowKey={(d) => d.date}
                  emptyText="No availability data for this range."
                />
              </div>
            </>
          )}
        </Panel>

        {searchQ && (
          <SearchFilterBanner query={searchQ} onClear={clearSearchQ} />
        )}

        <Panel
          title="Recent stock movements"
          action={`${visibleMovements.length} total`}
        >
          <DataTable
            caption="Stock movement ledger"
            columns={movementColumns}
            rows={visibleMovements.slice(0, 25)}
            rowKey={(d) => d._id}
            emptyText={
              searchQ
                ? "No stock movements match this search."
                : "No stock movements yet."
            }
          />
        </Panel>
      </div>

      <AddChairsDialog
        key={`add-${dialogKey}`}
        open={openDialog === "add"}
        onOpenChange={(o) => !o && setOpenDialog(null)}
        today={today}
        onSave={addChairs}
      />
      <MovementDialog
        key={`mov-${dialogKey}`}
        open={openDialog === "movement"}
        onOpenChange={(o) => !o && setOpenDialog(null)}
        today={today}
        onSave={recordMovement}
      />
    </div>
  );
}
