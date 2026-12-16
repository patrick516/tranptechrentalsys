// TranpTech Systems jobs: KPIs, list, new-job form and the job detail dialog
// (status flow, charged/paid/remaining with appreciation, quotation/invoice
// generation, payments with auto receipts).
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Plus,
  Receipt,
  Search,
  Sparkles,
} from "lucide-react";
import {
  systemsApi,
  type SystemClient,
  type SystemJob,
  type SystemJobStatus,
  type SystemPayment,
  type JobDetail,
} from "../../api/systems";
import { apiBlob } from "../../api/client";
import { formatMK, todayBlantyre } from "../../lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import Topbar from "../../components/layout/Topbar";
import Panel from "../../components/common/Panel";
import DataTable, { type Column } from "../../components/common/DataTable";
import FormDialog from "../../components/common/FormDialog";
import PdfViewerDialog from "../../components/systems/PdfViewerDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSettings } from "../../hooks/useSettings";

const STATUS_LABEL: Record<SystemJobStatus, string> = {
  QUOTED: "Quoted",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  BILLED: "Billed",
  CANCELLED: "Cancelled",
};

const STATUS_BADGE: Record<SystemJobStatus, string> = {
  QUOTED: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  IN_PROGRESS: "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  COMPLETED: "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300",
  BILLED: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
  CANCELLED: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
};

const NEXT_STATUSES: Record<SystemJobStatus, SystemJobStatus[]> = {
  QUOTED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: ["BILLED", "IN_PROGRESS", "CANCELLED"],
  BILLED: ["COMPLETED"],
  CANCELLED: ["QUOTED"],
};

// One-click advance shown in the jobs table (BILLED has none — billing is
// done from the detail dialog on purpose).
const QUICK_ACTION: Record<
  SystemJobStatus,
  { status: SystemJobStatus; label: string } | null
> = {
  QUOTED: { status: "IN_PROGRESS", label: "Start" },
  IN_PROGRESS: { status: "COMPLETED", label: "Complete" },
  COMPLETED: { status: "BILLED", label: "Bill" },
  BILLED: null,
  CANCELLED: { status: "QUOTED", label: "Re-open" },
};

const METHOD_OPTIONS = [
  { value: "AIRTEL_MONEY", label: "Airtel Money" },
  { value: "MPAMBA", label: "Mpamba" },
  { value: "CASH", label: "Cash" },
  { value: "BANK", label: "Bank transfer" },
  { value: "OTHER", label: "Other" },
];

export default function SystemsJobsPage() {
  const { contact } = useSettings();
  const [jobs, setJobs] = useState<SystemJob[]>([]);
  const [clients, setClients] = useState<SystemClient[]>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [kpis, setKpis] = useState<{
    charged: number;
    collected: number;
    outstanding: number;
    jobs: number;
    clients: number;
  } | null>(null);

  const [newOpen, setNewOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [regenerating, setRegenerating] = useState<string | null>(null);

  // Record-payment form
  const [payOpen, setPayOpen] = useState(false);
  const [pay, setPay] = useState({
    amount: "",
    paidDate: todayBlantyre(),
    method: "CASH",
    reference: "",
    payerName: "",
    payerPhone: "",
  });

  // New-job form
  const [jobForm, setJobForm] = useState({
    clientId: "",
    title: "",
    description: "",
    quotedAmount: "",
    startDate: "",
    dueDate: "",
    notes: "",
  });

  // Document viewer
  const [doc, setDoc] = useState<{
    path: string;
    title: string;
    subtitle?: string;
    shareText?: string;
  } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    setError("");
    try {
      const [jobsRes, dashRes, clientsRes] = await Promise.all([
        systemsApi.listJobs({ q: search, status: statusFilter }),
        systemsApi.dashboard(),
        systemsApi.listClients(),
      ]);
      setJobs(jobsRes.data || []);
      setKpis(dashRes.data);
      setClients(clientsRes.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load jobs");
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await systemsApi.getJob(id);
      setDetail(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load job");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (detailId) loadDetail(detailId);
    else setDetail(null);
  }, [detailId, loadDetail]);

  const clientName = useCallback(
    (job: SystemJob) =>
      typeof job.clientId === "object" ? job.clientId.name : "–",
    [],
  );

  async function createJob() {
    if (!jobForm.clientId) throw new Error("Choose a client.");
    if (jobForm.title.trim().length < 2) throw new Error("Enter a job title.");
    const amount = Number(jobForm.quotedAmount);
    if (!Number.isInteger(amount) || amount < 0) {
      throw new Error("Enter the amount charged (whole kwacha).");
    }
    const res = await systemsApi.createJob({
      clientId: jobForm.clientId,
      title: jobForm.title.trim(),
      description: jobForm.description.trim(),
      quotedAmount: amount,
      startDate: jobForm.startDate || undefined,
      dueDate: jobForm.dueDate || undefined,
      notes: jobForm.notes.trim(),
    });
    setFeedback(`Created job ${res.data.code} · ${res.data.title}.`);
    setJobForm({
      clientId: "",
      title: "",
      description: "",
      quotedAmount: "",
      startDate: "",
      dueDate: "",
      notes: "",
    });
    void load();
  }

  async function moveStatus(job: SystemJob, status: SystemJobStatus) {
    try {
      await systemsApi.setJobStatus(job._id, status);
      setFeedback(`${job.code} is now ${STATUS_LABEL[status].toLowerCase()}.`);
      void load();
      if (detailId === job._id) void loadDetail(job._id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status");
    }
  }

  async function generateQuotation() {
    if (!detail) return;
    try {
      const res = await systemsApi.generateQuotation(detail._id);
      setFeedback(`Quotation ${res.data.number} generated.`);
      void loadDetail(detail._id);
      void load();
      setDoc({
        path: `/systems/documents/${res.data.id}/content`,
        title: `Quotation ${res.data.number}`,
        subtitle: res.data.title,
        shareText: `Hello, please find our quotation ${res.data.number} for ${detail.title}. Amount: ${formatMK(detail.quotedAmount)}. — TranpTech Systems`,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not generate quotation",
      );
    }
  }

  async function generateInvoice() {
    if (!detail) return;
    try {
      const res = await systemsApi.generateInvoice(detail._id);
      setFeedback(`Invoice ${res.data.number} generated.`);
      void loadDetail(detail._id);
      void load();
      // Download name = invoice id + client name, e.g.
      // "Invoice INV-S-0010 - Moreen Chistonga.pdf".
      const who = clientName(detail);
      setDoc({
        path: `/systems/documents/${res.data.id}/content`,
        title: `Invoice ${res.data.number}${who && who !== "–" ? ` - ${who}` : ""}`,
        subtitle: res.data.title,
        shareText: `Hello, please find invoice ${res.data.number} for ${detail.title}. Balance: ${formatMK(res.data.balance)}. — TranpTech Systems`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate invoice");
    }
  }

  async function recordPayment() {
    if (!detail) return;
    const amount = Number(pay.amount);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new Error("Enter a positive whole-kwacha amount.");
    }
    const res = await systemsApi.recordPayment(detail._id, {
      amount,
      paidDate: pay.paidDate || undefined,
      method: pay.method,
      reference: pay.reference.trim(),
      payerName: pay.payerName.trim(),
      payerPhone: pay.payerPhone.trim(),
    });
    const receiptNo = res.receipt?.number || "";
    setFeedback(
      receiptNo
        ? `Payment recorded — receipt ${receiptNo} generated.`
        : `Payment recorded.${res.receiptError ? ` Receipt failed: ${res.receiptError}` : ""}`,
    );
    setPay({
      amount: "",
      paidDate: todayBlantyre(),
      method: "CASH",
      reference: "",
      payerName: "",
      payerPhone: "",
    });
    void loadDetail(detail._id);
    void load();
    if (res.receipt) {
      setDoc({
        path: `/systems/documents/${res.receipt.id}/content`,
        title: `Receipt ${res.receipt.number}`,
        subtitle: res.receipt.title,
        shareText: `Hello, we have received ${formatMK(amount)} for ${detail.title}. Receipt ${receiptNo}. Balance: ${formatMK(res.balance.remaining)}. ${res.balance.appreciation?.message || ""} — TranpTech Systems`,
      });
    }
  }

  // Payments whose receipt PDF failed on first attempt (or was deleted)
  // can recover it here — regenerates the PDF, files it and opens it.
  async function regenerateReceipt(p: SystemPayment) {
    if (!detail) return;
    setRegenerating(p._id);
    try {
      const res = await systemsApi.regenerateReceipt(p._id);
      setFeedback(
        res.receipt
          ? `Receipt ${res.receipt.number} generated.`
          : "Receipt generated.",
      );
      await loadDetail(detail._id);
      if (res.receipt) {
        setDoc({
          path: `/systems/documents/${res.receipt.id}/content`,
          title: `Receipt ${res.receipt.number}`,
          subtitle: res.receipt.title,
          shareText: `Hello, please find receipt ${res.receipt.number} for your payment of ${formatMK(p.amount)}. — TranpTech Systems`,
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not generate receipt",
      );
    } finally {
      setRegenerating(null);
    }
  }

  function downloadDoc(path: string, name: string) {
    apiBlob(path)
      .then(({ blob }) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${name.replace(/[^a-zA-Z0-9._ -]/g, "_")}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Download failed"),
      );
  }

  const columns: Column<SystemJob>[] = useMemo(
    () => [
      {
        key: "code",
        header: "Job",
        render: (j) => (
          <div>
            <button
              type="button"
              onClick={() => setDetailId(j._id)}
              className="text-left font-medium hover:text-primary hover:underline"
            >
              {j.code} · {j.title}
            </button>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {clientName(j)}
              {j.invoiceNo ? ` · ${j.invoiceNo}` : ""}
              {j.quotationNo ? ` · ${j.quotationNo}` : ""}
            </p>
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        render: (j) => (
          <span
            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[j.status]}`}
          >
            {STATUS_LABEL[j.status]}
          </span>
        ),
      },
      {
        key: "money",
        header: "Charged / Paid / Remaining",
        align: "right",
        render: (j) => (
          <div className="tabular-nums">
            <p className="text-sm font-medium">
              {formatMK(j.remaining ?? 0)}{" "}
              <span className="text-xs font-normal text-slate-500">due</span>
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatMK(j.paid ?? 0)} / {formatMK(j.quotedAmount)}
            </p>
          </div>
        ),
      },
      {
        key: "actions",
        header: "Actions",
        align: "right",
        render: (j) => {
          const quick = QUICK_ACTION[j.status];
          return (
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDetailId(j._id)}
              >
                Open
              </Button>
              {quick && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => moveStatus(j, quick.status)}
                >
                  {quick.label}
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clientName, jobs],
  );

  const detailClient =
    detail && typeof detail.clientId === "object" ? detail.clientId : null;
  const waNumber = (detailClient?.phone || contact.whatsapp || "").replace(
    /\D/g,
    "",
  );

  return (
    <div>
      <Topbar
        title="Systems Jobs"
        subtitle="Quote, build, bill and collect — every payment issues a receipt."
        rightSlot={
          <>
            <div className="relative w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                aria-hidden
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search jobs"
                aria-label="Search jobs"
                className="pl-9"
              />
            </div>
            <Select
              value={statusFilter || "ALL"}
              onValueChange={(v) => setStatusFilter(v === "ALL" ? "" : v)}
            >
              <SelectTrigger
                className="h-10 w-40"
                aria-label="Filter by status"
              >
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                {(
                  Object.keys(STATUS_LABEL) as SystemJobStatus[]
                ).map((s) => (
                  <SelectItem key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              onClick={() => {
                setFeedback("");
                setNewOpen(true);
              }}
            >
              <Plus aria-hidden />
              New job
            </Button>
          </>
        }
      />

      <div className="space-y-4">
        {feedback && (
          <p
            role="status"
            className="flex items-start gap-2 text-sm text-green-700 dark:text-green-400"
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

        {/* KPI cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Total charged" value={formatMK(kpis?.charged ?? 0)} />
          <Kpi
            label="Collected"
            value={formatMK(kpis?.collected ?? 0)}
            tone="green"
          />
          <Kpi
            label="Outstanding"
            value={formatMK(kpis?.outstanding ?? 0)}
            tone="amber"
          />
          <Kpi
            label="Jobs · Clients"
            value={`${kpis?.jobs ?? 0} · ${kpis?.clients ?? 0}`}
          />
        </div>

        <Panel>
          {loading && jobs.length === 0 ? (
            <p
              role="status"
              className="py-8 text-center text-sm text-slate-500 dark:text-slate-400"
            >
              Loading jobs…
            </p>
          ) : (
            <DataTable
              caption="Systems jobs"
              columns={columns}
              rows={jobs}
              rowKey={(j) => j._id}
              emptyText={
                search || statusFilter
                  ? "No jobs match the current filters."
                  : "No jobs yet. Create your first job."
              }
            />
          )}
        </Panel>
      </div>

      {/* New job */}
      <FormDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        title="New Systems job"
        description="Pick the client, name the work and enter what you charged."
        submitLabel="Create job"
        onSubmit={createJob}
      >
        <div className="space-y-2">
          <Label htmlFor="sj-client">Client *</Label>
          <Select
            value={jobForm.clientId}
            onValueChange={(v) => setJobForm({ ...jobForm, clientId: v })}
          >
            <SelectTrigger id="sj-client">
              <SelectValue placeholder="Choose a client" />
            </SelectTrigger>
            <SelectContent>
              {clients.map((c) => (
                <SelectItem key={c._id} value={c._id}>
                  {c.code} · {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {clients.length === 0 && (
            <p className="text-xs text-amber-600">
              No clients yet — add one under Systems Clients first.
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="sj-title">Job title *</Label>
          <Input
            id="sj-title"
            value={jobForm.title}
            placeholder="e.g. Inventory system for Sunrise Shop"
            onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sj-desc">Description</Label>
          <Input
            id="sj-desc"
            value={jobForm.description}
            placeholder="Scope / deliverables"
            onChange={(e) =>
              setJobForm({ ...jobForm, description: e.target.value })
            }
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="sj-amount">Amount charged (MK) *</Label>
            <Input
              id="sj-amount"
              type="number"
              min={0}
              step={1}
              value={jobForm.quotedAmount}
              placeholder="e.g. 450000"
              onChange={(e) =>
                setJobForm({ ...jobForm, quotedAmount: e.target.value })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sj-start">Start date</Label>
            <DatePicker
              id="sj-start"
              value={jobForm.startDate}
              onChange={(v) => setJobForm({ ...jobForm, startDate: v })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sj-due">Due date</Label>
            <DatePicker
              id="sj-due"
              value={jobForm.dueDate}
              onChange={(v) => setJobForm({ ...jobForm, dueDate: v })}
            />
          </div>
        </div>
      </FormDialog>

      {/* Job detail */}
      <Dialog
        open={!!detailId}
        onOpenChange={(o) => !o && setDetailId(null)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          {detailLoading && !detail && (
            <p className="py-8 text-center text-sm text-slate-500">
              Loading job…
            </p>
          )}
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {detail.code} · {detail.title}
                </DialogTitle>
                <DialogDescription>
                  {detailClient
                    ? `${detailClient.name} · ${detailClient.phone}${
                        detailClient.location ? ` · ${detailClient.location}` : ""
                      }`
                    : ""}
                </DialogDescription>
              </DialogHeader>

              {/* Status stepper */}
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_BADGE[detail.status]}`}
                >
                  {STATUS_LABEL[detail.status]}
                </span>
                {NEXT_STATUSES[detail.status].map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={s === "CANCELLED" ? "ghost" : "outline"}
                    onClick={() => moveStatus(detail, s)}
                  >
                    {s === "IN_PROGRESS" && "Start work"}
                    {s === "COMPLETED" && "Mark completed"}
                    {s === "BILLED" && "Mark billed"}
                    {s === "CANCELLED" && "Cancel"}
                    {s === "QUOTED" && "Re-open"}
                  </Button>
                ))}
              </div>

              {/* Money + appreciation */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg border border-slate-200 p-3 text-center dark:border-slate-700">
                  <p className="text-xs text-slate-500">Charged</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {formatMK(detail.quotedAmount)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 text-center dark:border-slate-700">
                  <p className="text-xs text-slate-500">Paid</p>
                  <p className="text-lg font-semibold tabular-nums text-green-700 dark:text-green-400">
                    {formatMK(detail.paid)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 text-center dark:border-slate-700">
                  <p className="text-xs text-slate-500">Remaining</p>
                  <p className="text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                    {formatMK(detail.remaining)}
                  </p>
                </div>
              </div>

              {detail.balance?.appreciation && (
                <div
                  className={`flex items-start gap-2 rounded-lg p-3 text-sm ${
                    detail.balance.appreciation.tier === "SETTLED"
                      ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300"
                      : detail.balance.appreciation.tier === "MAJORITY"
                        ? "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                        : "bg-slate-50 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>
                    <strong>{detail.balance.appreciation.headline}</strong>{" "}
                    {detail.balance.appreciation.message}
                  </span>
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={generateQuotation}>
                  <FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  {detail.quotationNo ? "Regenerate quotation" : "Generate quotation"}
                </Button>
                <Button size="sm" variant="outline" onClick={generateInvoice}>
                  <FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  {detail.invoiceNo ? "Regenerate invoice" : "Generate invoice"}
                </Button>
                <Button size="sm" onClick={() => setPayOpen(true)}>
                  <Receipt className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  Record payment
                </Button>
              </div>

              {/* Payments */}
              <div>
                <h3 className="mb-2 text-sm font-semibold">Payments</h3>
                {detail.payments.filter((p) => p.status === "CONFIRMED").length ===
                0 ? (
                  <p className="text-sm text-slate-500">No payments yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {detail.payments
                      .filter((p) => p.status === "CONFIRMED")
                      .map((p) => {
                        // Receipt documents are titled "RCT-0001 · MK … · date".
                        const receiptDoc = p.receiptNo
                          ? detail.documents.find(
                              (d) =>
                                d.kind === "RECEIPT" &&
                                d.title.includes(p.receiptNo as string),
                            )
                          : undefined;
                        return (
                          <li
                            key={p._id}
                            className="flex items-center justify-between gap-3 py-2 text-sm"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium tabular-nums">
                                {formatMK(p.amount)} ·{" "}
                                {METHOD_OPTIONS.find((m) => m.value === p.method)
                                  ?.label || p.method}
                              </p>
                              <p className="text-xs text-slate-500">
                                {p.paidDate}
                                {p.receiptNo ? ` · ${p.receiptNo}` : ""}
                                {p.reference ? ` · ${p.reference}` : ""}
                              </p>
                            </div>
                            {receiptDoc ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setDoc({
                                    path: `/systems/documents/${receiptDoc._id}/content`,
                                    title: `Receipt ${p.receiptNo}`,
                                    subtitle: p.paidDate,
                                    shareText: `Hello, please find receipt ${p.receiptNo} for your payment of ${formatMK(p.amount)}. — TranpTech Systems`,
                                  })
                                }
                              >
                                View receipt
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={regenerating === p._id}
                                onClick={() => void regenerateReceipt(p)}
                              >
                                {regenerating === p._id
                                  ? "Generating…"
                                  : "Generate receipt"}
                              </Button>
                            )}
                          </li>
                        );
                      })}
                  </ul>
                )}
              </div>

              {/* Documents */}
              <div>
                <h3 className="mb-2 text-sm font-semibold">Documents</h3>
                {detail.documents.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No documents yet — generate a quotation or invoice.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {detail.documents.map((d) => (
                      <li
                        key={d._id}
                        className="flex items-center justify-between gap-3 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">{d.title}</p>
                          <p className="text-xs text-slate-500">
                            {d.kind} · {new Date(d.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setDoc({
                                path: `/systems/documents/${d._id}/content`,
                                title: d.title,
                                subtitle: d.kind,
                                shareText: `Hello, please find ${d.kind.toLowerCase()} ${d.title} from TranpTech Systems.`,
                              })
                            }
                          >
                            View
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => downloadDoc(`/systems/documents/${d._id}/content`, d.title)}
                          >
                            Save
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Record payment */}
      <FormDialog
        open={payOpen}
        onOpenChange={setPayOpen}
        title="Record payment"
        description={
          detail
            ? `${detail.code} · ${detail.title} — a receipt is generated automatically.`
            : ""
        }
        submitLabel="Record payment"
        onSubmit={recordPayment}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pay-amount">Amount (MK) *</Label>
            <Input
              id="pay-amount"
              type="number"
              min={1}
              step={1}
              value={pay.amount}
              onChange={(e) => setPay({ ...pay, amount: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-date">Date</Label>
            <DatePicker
              id="pay-date"
              value={pay.paidDate}
              onChange={(v) => setPay({ ...pay, paidDate: v })}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pay-method">Method</Label>
            <Select
              value={pay.method}
              onValueChange={(v) => setPay({ ...pay, method: v })}
            >
              <SelectTrigger id="pay-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {METHOD_OPTIONS.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-ref">Reference</Label>
            <Input
              id="pay-ref"
              value={pay.reference}
              placeholder="e.g. transaction ID"
              onChange={(e) => setPay({ ...pay, reference: e.target.value })}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pay-payer">Payer name</Label>
            <Input
              id="pay-payer"
              value={pay.payerName}
              onChange={(e) => setPay({ ...pay, payerName: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-phone">Payer phone</Label>
            <Input
              id="pay-phone"
              value={pay.payerPhone}
              onChange={(e) => setPay({ ...pay, payerPhone: e.target.value })}
            />
          </div>
        </div>
      </FormDialog>

      {/* Document viewer */}
      <PdfViewerDialog
        open={!!doc}
        onOpenChange={(o) => !o && setDoc(null)}
        contentPath={doc?.path || ""}
        title={doc?.title || ""}
        subtitle={doc?.subtitle}
        fileName={doc?.title}
        shareText={doc?.shareText}
        sharePhone={waNumber}
      />
    </div>
  );
}

function Kpi({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "green" | "amber";
}) {
  const toneClass =
    tone === "green"
      ? "text-green-700 dark:text-green-400"
      : tone === "amber"
        ? "text-amber-700 dark:text-amber-400"
        : "text-brand-navy dark:text-slate-100";
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-1 text-lg font-semibold tabular-nums ${toneClass}`}>
        {value}
      </p>
    </div>
  );
}
