// TranpTech Systems clients: search, add (name/phone/location), balance
// rollups and a detail dialog listing each client's jobs.
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Plus, Search } from "lucide-react";
import {
  systemsApi,
  type SystemClient,
  type SystemJob,
} from "../../api/systems";
import { formatMK } from "../../lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Topbar from "../../components/layout/Topbar";
import Panel from "../../components/common/Panel";
import DataTable, { type Column } from "../../components/common/DataTable";
import FormDialog from "../../components/common/FormDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const TYPE_OPTIONS = [
  { value: "BUSINESS", label: "Business" },
  { value: "INDIVIDUAL", label: "Individual" },
  { value: "SCHOOL", label: "School" },
  { value: "CHURCH", label: "Church" },
  { value: "NGO", label: "NGO" },
  { value: "OTHER", label: "Other" },
];

const JOB_STATUS_LABEL: Record<string, string> = {
  QUOTED: "Quoted",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  BILLED: "Billed",
  CANCELLED: "Cancelled",
};

function BalanceCell({ charged, paid, remaining }: { charged: number; paid: number; remaining: number }) {
  return (
    <div className="text-right tabular-nums">
      <p className="text-sm font-medium text-brand-navy dark:text-slate-100">
        {formatMK(remaining)} <span className="text-xs font-normal text-slate-500">due</span>
      </p>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {formatMK(paid)} / {formatMK(charged)}
      </p>
    </div>
  );
}

export default function SystemsClientsPage() {
  const [clients, setClients] = useState<SystemClient[]>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  const [newOpen, setNewOpen] = useState(false);
  const [detail, setDetail] = useState<
    (SystemClient & { jobs: SystemJob[] }) | null
  >(null);

  // New-client form state (kept in the page so the dialog stays simple).
  const [form, setForm] = useState({
    name: "",
    phone: "",
    location: "",
    email: "",
    type: "BUSINESS",
    notes: "",
  });

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await systemsApi.listClients(search);
      setClients(res.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load clients");
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    load();
  }, [load]);

  async function createClient() {
    if (form.name.trim().length < 2) throw new Error("Enter the client's name.");
    if (form.phone.trim().length < 7) throw new Error("Enter a valid phone number.");
    const res = await systemsApi.createClient({
      name: form.name.trim(),
      phone: form.phone.trim(),
      location: form.location.trim(),
      email: form.email.trim(),
      type: form.type,
      notes: form.notes.trim(),
    });
    setFeedback(`Added client ${res.data.code} · ${res.data.name}.`);
    setForm({ name: "", phone: "", location: "", email: "", type: "BUSINESS", notes: "" });
    void load();
  }

  async function openDetail(id: string) {
    try {
      const res = await systemsApi.getClient(id);
      setDetail(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load client");
    }
  }

  async function archive(client: SystemClient) {
    try {
      const next = client.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE";
      await systemsApi.archiveClient(client._id, next);
      setFeedback(
        next === "ARCHIVED"
          ? `${client.name} archived.`
          : `${client.name} restored.`,
      );
      void load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update client status",
      );
    }
  }

  const columns: Column<SystemClient>[] = [
    {
      key: "code",
      header: "Code",
      render: (c) => <span className="font-medium tabular-nums">{c.code}</span>,
    },
    {
      key: "name",
      header: "Client",
      render: (c) => (
        <div>
          <button
            type="button"
            onClick={() => openDetail(c._id)}
            className="text-left font-medium hover:text-primary hover:underline"
          >
            {c.name}
          </button>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {c.location || "No location"}
          </p>
        </div>
      ),
    },
    {
      key: "phone",
      header: "Phone",
      render: (c) => <span className="tabular-nums">{c.phone}</span>,
    },
    {
      key: "balance",
      header: "Charged / Paid / Remaining",
      align: "right",
      render: (c) =>
        c.balance ? (
          <BalanceCell
            charged={c.balance.charged}
            paid={c.balance.paid}
            remaining={c.balance.remaining}
          />
        ) : (
          <span className="text-slate-400">–</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (c) => (
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
            c.status === "ACTIVE"
              ? "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-400"
              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
          }`}
        >
          {c.status === "ACTIVE" ? "Active" : "Archived"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (c) => (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => openDetail(c._id)}>
            Jobs
          </Button>
          <Button size="sm" variant="ghost" onClick={() => archive(c)}>
            {c.status === "ACTIVE" ? "Archive" : "Restore"}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <Topbar
        title="Systems Clients"
        subtitle="TranpTech Systems customers — name, phone, location and balances."
        rightSlot={
          <>
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                aria-hidden
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, phone or code"
                aria-label="Search systems clients"
                className="pl-9"
              />
            </div>
            <Button
              onClick={() => {
                setFeedback("");
                setNewOpen(true);
              }}
            >
              <Plus aria-hidden />
              New client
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

        <Panel>
          {loading && clients.length === 0 ? (
            <p
              role="status"
              className="py-8 text-center text-sm text-slate-500 dark:text-slate-400"
            >
              Loading clients…
            </p>
          ) : (
            <DataTable
              caption="Systems clients"
              columns={columns}
              rows={clients}
              rowKey={(c) => c._id}
              emptyText={
                search
                  ? `No clients match “${search}”.`
                  : "No systems clients yet. Add your first client."
              }
            />
          )}
        </Panel>
      </div>

      {/* New client */}
      <FormDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        title="New Systems client"
        description="Name, phone and location are the essentials — everything else is optional."
        submitLabel="Add client"
        onSubmit={createClient}
      >
        <div className="space-y-2">
          <Label htmlFor="sc-name">Name *</Label>
          <Input
            id="sc-name"
            value={form.name}
            placeholder="e.g. Sunrise Investments"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="sc-phone">Phone *</Label>
            <Input
              id="sc-phone"
              value={form.phone}
              placeholder="+265 991 234 567"
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sc-location">Location</Label>
            <Input
              id="sc-location"
              value={form.location}
              placeholder="e.g. Blantyre, Ndirande"
              onChange={(e) => setForm({ ...form, location: e.target.value })}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="sc-email">Email</Label>
            <Input
              id="sc-email"
              type="email"
              value={form.email}
              placeholder="Optional"
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sc-type">Type</Label>
            <select
              id="sc-type"
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-600 dark:bg-slate-900"
            >
              {TYPE_OPTIONS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="sc-notes">Notes</Label>
          <Input
            id="sc-notes"
            value={form.notes}
            placeholder="Anything worth remembering"
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </div>
      </FormDialog>

      {/* Client detail: jobs + balance */}
      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {detail.code} · {detail.name}
                </DialogTitle>
                <DialogDescription>
                  {detail.phone}
                  {detail.location ? ` · ${detail.location}` : ""}
                  {detail.email ? ` · ${detail.email}` : ""}
                </DialogDescription>
              </DialogHeader>

              {detail.balance && (
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-lg border border-slate-200 p-3 text-center dark:border-slate-700">
                    <p className="text-xs text-slate-500">Charged</p>
                    <p className="text-lg font-semibold tabular-nums">
                      {formatMK(detail.balance.charged)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 text-center dark:border-slate-700">
                    <p className="text-xs text-slate-500">Paid</p>
                    <p className="text-lg font-semibold tabular-nums text-green-700 dark:text-green-400">
                      {formatMK(detail.balance.paid)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 text-center dark:border-slate-700">
                    <p className="text-xs text-slate-500">Remaining</p>
                    <p className="text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMK(detail.balance.remaining)}
                    </p>
                  </div>
                </div>
              )}

              {detail.balance?.appreciation && (
                <div
                  className={`rounded-lg p-3 text-sm ${
                    detail.balance.appreciation.tier === "SETTLED"
                      ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300"
                      : "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                  }`}
                >
                  <strong>{detail.balance.appreciation.headline}</strong>{" "}
                  {detail.balance.appreciation.message}
                </div>
              )}

              <div>
                <h3 className="mb-2 text-sm font-semibold">Jobs</h3>
                {detail.jobs.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No jobs yet for this client.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {detail.jobs.map((j) => (
                      <li
                        key={j._id}
                        className="flex items-center justify-between gap-3 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {j.code} · {j.title}
                          </p>
                          <p className="text-xs text-slate-500">
                            {JOB_STATUS_LABEL[j.status] || j.status}
                            {j.invoiceNo ? ` · ${j.invoiceNo}` : ""}
                            {j.quotationNo ? ` · ${j.quotationNo}` : ""}
                          </p>
                        </div>
                        <span className="shrink-0 tabular-nums font-medium">
                          {formatMK(j.quotedAmount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
