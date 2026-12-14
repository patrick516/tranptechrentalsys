// Settings: shown as a read-only table; an edit icon unlocks the form to save.
import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, AlertCircle, Pencil, Plus, X } from "lucide-react";
import { apiRequest } from "../../api/client";
import Topbar from "../../components/layout/Topbar";
import Panel from "../../components/common/Panel";
import DataTable, { type Column } from "../../components/common/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import SelectField from "../../components/forms/SelectField";
import { formatMK } from "../../lib/format";

interface MoneyMethod {
  enabled: boolean;
  number: string;
  accountName: string;
}

interface BankRow {
  bankName: string;
  accountName: string;
  accountNumber: string;
}

interface PaymentMethods {
  airtelMoney: MoneyMethod;
  mpamba: MoneyMethod;
  cash: { enabled: boolean };
  banks: BankRow[];
}

interface SettingsData {
  businessName: string;
  ratePerChairPerDay: number;
  lateFeePerDay: number;
  graceDays: number;
  brokenChairPriceDefault: number;
  repairCostPerChairDefault: number;
  smsDailyCap: number;
  smsMode: "live" | "log";
  paymentMethods: PaymentMethods;
  paymentNote: string;
}

const DEFAULT_MONEY: MoneyMethod = { enabled: true, number: "", accountName: "" };

const DEFAULTS: SettingsData = {
  businessName: "TranpTech Chair Rentals",
  ratePerChairPerDay: 400,
  lateFeePerDay: 2000,
  graceDays: 0,
  brokenChairPriceDefault: 0,
  repairCostPerChairDefault: 0,
  smsDailyCap: 100,
  smsMode: "log",
  paymentMethods: {
    airtelMoney: { ...DEFAULT_MONEY },
    mpamba: { ...DEFAULT_MONEY },
    cash: { enabled: true },
    banks: [],
  },
  paymentNote: "payment is required before chair pickup.",
};

const SMS_MODE_LABEL: Record<SettingsData["smsMode"], string> = {
  live: "live — send for real",
  log: "log — record only, do not send",
};

function methodValue(m: MoneyMethod): string {
  if (!m.enabled) return "Disabled";
  const detail = [m.number, m.accountName].filter(Boolean).join(" — ");
  return detail || "Enabled — no number yet";
}

function mergeSettings(raw: Partial<SettingsData>): SettingsData {
  const pm = (raw.paymentMethods || {}) as Partial<PaymentMethods>;
  return {
    ...DEFAULTS,
    ...raw,
    paymentMethods: {
      airtelMoney: { ...DEFAULT_MONEY, ...(pm.airtelMoney || {}) },
      mpamba: { ...DEFAULT_MONEY, ...(pm.mpamba || {}) },
      cash: { ...DEFAULTS.paymentMethods.cash, ...(pm.cash || {}) },
      banks: pm.banks || [],
    },
    paymentNote:
      raw.paymentNote !== undefined ? raw.paymentNote : DEFAULTS.paymentNote,
  };
}

interface SettingRow {
  key: string;
  group: string;
  label: string;
  value: string;
}

function toRows(s: SettingsData): SettingRow[] {
  const pm = s.paymentMethods;
  const banks = pm.banks.filter(
    (b) => b.bankName.trim() || b.accountNumber.trim(),
  );
  return [
    { key: "businessName", group: "Business", label: "Business name", value: s.businessName },
    {
      key: "airtel",
      group: "Payments",
      label: "Airtel Money",
      value: methodValue(pm.airtelMoney),
    },
    {
      key: "mpamba",
      group: "Payments",
      label: "Mpamba",
      value: methodValue(pm.mpamba),
    },
    {
      key: "cash",
      group: "Payments",
      label: "Cash",
      value: pm.cash.enabled ? "Accepted" : "Not accepted",
    },
    {
      key: "banks",
      group: "Payments",
      label: "Bank accounts",
      value:
        banks.length > 0
          ? banks
              .map((b) =>
                [b.bankName, b.accountNumber].filter(Boolean).join(" "),
              )
              .join("  ·  ")
          : "None",
    },
    {
      key: "paymentNote",
      group: "Payments",
      label: "Pickup-payment note",
      value: s.paymentNote.trim() || "Hidden",
    },
    {
      key: "rate",
      group: "Pricing",
      label: "Hire rate / day",
      value: `${formatMK(s.ratePerChairPerDay)} per chair`,
    },
    { key: "lateFee", group: "Pricing", label: "Late fee / day", value: formatMK(s.lateFeePerDay) },
    {
      key: "grace",
      group: "Pricing",
      label: "Grace days",
      value: `${s.graceDays} ${s.graceDays === 1 ? "day" : "days"}`,
    },
    {
      key: "brokenPrice",
      group: "Pricing",
      label: "Broken chair price (default)",
      value: s.brokenChairPriceDefault > 0 ? formatMK(s.brokenChairPriceDefault) : "Not set — type per assessment",
    },
    {
      key: "repairCost",
      group: "Pricing",
      label: "Repair cost / cracked chair",
      value: s.repairCostPerChairDefault > 0 ? formatMK(s.repairCostPerChairDefault) : "Not set — type per assessment",
    },
    {
      key: "smsCap",
      group: "Messaging",
      label: "Daily SMS cap",
      value: `${s.smsDailyCap} messages / day`,
    },
    { key: "smsMode", group: "Messaging", label: "SMS mode", value: SMS_MODE_LABEL[s.smsMode] },
  ];
}

export default function SettingsPage() {
  const [saved, setSaved] = useState<SettingsData>(DEFAULTS);
  const [form, setForm] = useState<SettingsData>(DEFAULTS);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    apiRequest<{ data: Partial<SettingsData> }>("/settings")
      .then((res) => {
        if (res.data) {
          const next = mergeSettings(res.data);
          setSaved(next);
          setForm(next);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load settings"))
      .finally(() => setLoading(false));
  }, []);

  function startEdit() {
    setForm(saved);
    setError("");
    setFeedback("");
    setEditing(true);
  }

  function cancelEdit() {
    setForm(saved);
    setError("");
    setEditing(false);
  }

  function setMoney(key: "airtelMoney" | "mpamba", patch: Partial<MoneyMethod>) {
    setForm((f) => ({
      ...f,
      paymentMethods: {
        ...f.paymentMethods,
        [key]: { ...f.paymentMethods[key], ...patch },
      },
    }));
  }

  function setCash(enabled: boolean) {
    setForm((f) => ({
      ...f,
      paymentMethods: { ...f.paymentMethods, cash: { enabled } },
    }));
  }

  function updateBank(index: number, patch: Partial<BankRow>) {
    setForm((f) => ({
      ...f,
      paymentMethods: {
        ...f.paymentMethods,
        banks: f.paymentMethods.banks.map((b, i) =>
          i === index ? { ...b, ...patch } : b,
        ),
      },
    }));
  }

  function addBank() {
    setForm((f) => ({
      ...f,
      paymentMethods: {
        ...f.paymentMethods,
        banks: [
          ...f.paymentMethods.banks,
          { bankName: "", accountName: "", accountNumber: "" },
        ],
      },
    }));
  }

  function removeBank(index: number) {
    setForm((f) => ({
      ...f,
      paymentMethods: {
        ...f.paymentMethods,
        banks: f.paymentMethods.banks.filter((_, i) => i !== index),
      },
    }));
  }

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setFeedback("");
    setError("");
    try {
      const cleanMoney = (m: MoneyMethod): MoneyMethod => ({
        enabled: m.enabled,
        number: m.number.trim(),
        accountName: m.accountName.trim(),
      });
      const payload: SettingsData = {
        ...form,
        businessName: form.businessName,
        ratePerChairPerDay: Number(form.ratePerChairPerDay),
        lateFeePerDay: Number(form.lateFeePerDay),
        graceDays: Number(form.graceDays),
        brokenChairPriceDefault: Number(form.brokenChairPriceDefault),
        repairCostPerChairDefault: Number(form.repairCostPerChairDefault),
        smsDailyCap: Number(form.smsDailyCap),
        smsMode: form.smsMode,
        paymentMethods: {
          airtelMoney: cleanMoney(form.paymentMethods.airtelMoney),
          mpamba: cleanMoney(form.paymentMethods.mpamba),
          cash: { enabled: form.paymentMethods.cash.enabled },
          banks: form.paymentMethods.banks
            .map((b) => ({
              bankName: b.bankName.trim(),
              accountName: b.accountName.trim(),
              accountNumber: b.accountNumber.trim(),
            }))
            .filter((b) => b.bankName || b.accountNumber),
        },
        paymentNote: form.paymentNote.trim(),
      };
      await apiRequest("/settings", { method: "PUT", body: payload });
      setSaved(payload);
      setForm(payload);
      setEditing(false);
      setFeedback("Settings saved. New bookings use these values; existing bookings keep the terms they were created with.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  const rows = toRows(saved);
  const shown: SettingRow[] = rows.map((row, i) => ({
    ...row,
    group: i > 0 && rows[i - 1].group === row.group ? "" : row.group,
  }));

  const tableColumns: Column<SettingRow>[] = [
    { key: "group", header: "Section", render: (row) => <span className="text-slate-500 dark:text-slate-400">{row.group}</span> },
    { key: "label", header: "Setting", render: (row) => <span className="font-medium text-brand-navy dark:text-slate-100">{row.label}</span> },
    { key: "value", header: "Value", render: (row) => <span className="tabular-nums text-slate-700 dark:text-slate-300">{row.value}</span> },
  ];

  return (
    <div>
      <Topbar title="Settings" subtitle="Business, payments, rates and messaging limits" />

      <div className="max-w-3xl space-y-6">
        {feedback && !editing && (
          <p role="status" className="flex items-start gap-2 text-sm text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {feedback}
          </p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-red-600 dark:text-red-400">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        )}

        {loading ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading settings…</p>
        ) : !editing ? (
          <Panel
            title="Settings"
            action={
              <Button variant="outline" size="sm" onClick={startEdit}>
                <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                Edit
              </Button>
            }
          >
            <DataTable
              columns={tableColumns}
              rows={shown}
              rowKey={(row) => row.key}
              caption="Current business settings"
            />
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              Each booking snapshots these values at creation time. Press Edit to change them.
            </p>
          </Panel>
        ) : (
          <form onSubmit={handleSave} className="space-y-6">
            <Panel title="Business">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="businessName">Business name</Label>
                  <Input
                    id="businessName"
                    value={form.businessName}
                    disabled={saving}
                    onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                  />
                </div>
              </div>
            </Panel>

            <Panel
              title="Payments"
              action="Printed on statements, invoices and share texts"
            >
              <div className="space-y-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-brand-navy dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={form.paymentMethods.airtelMoney.enabled}
                        disabled={saving}
                        onChange={(e) => setMoney("airtelMoney", { enabled: e.target.checked })}
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-600"
                      />
                      Airtel Money
                    </label>
                    <div className="space-y-2">
                      <Label htmlFor="airtel-number">Number</Label>
                      <Input
                        id="airtel-number"
                        value={form.paymentMethods.airtelMoney.number}
                        placeholder="e.g. 0991 234 567"
                        disabled={saving || !form.paymentMethods.airtelMoney.enabled}
                        onChange={(e) => setMoney("airtelMoney", { number: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="airtel-name">Account name</Label>
                      <Input
                        id="airtel-name"
                        value={form.paymentMethods.airtelMoney.accountName}
                        placeholder="e.g. TranpTech Chair Rentals"
                        disabled={saving || !form.paymentMethods.airtelMoney.enabled}
                        onChange={(e) => setMoney("airtelMoney", { accountName: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-brand-navy dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={form.paymentMethods.mpamba.enabled}
                        disabled={saving}
                        onChange={(e) => setMoney("mpamba", { enabled: e.target.checked })}
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-600"
                      />
                      Mpamba
                    </label>
                    <div className="space-y-2">
                      <Label htmlFor="mpamba-number">Number</Label>
                      <Input
                        id="mpamba-number"
                        value={form.paymentMethods.mpamba.number}
                        placeholder="e.g. 0881 234 567"
                        disabled={saving || !form.paymentMethods.mpamba.enabled}
                        onChange={(e) => setMoney("mpamba", { number: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="mpamba-name">Account name</Label>
                      <Input
                        id="mpamba-name"
                        value={form.paymentMethods.mpamba.accountName}
                        placeholder="e.g. TranpTech Chair Rentals"
                        disabled={saving || !form.paymentMethods.mpamba.enabled}
                        onChange={(e) => setMoney("mpamba", { accountName: e.target.value })}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-brand-navy dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={form.paymentMethods.cash.enabled}
                        disabled={saving}
                        onChange={(e) => setCash(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-600"
                      />
                      Cash
                    </label>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Listed as an accepted method when checked.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="payment-note">Pickup-payment note</Label>
                    <Input
                      id="payment-note"
                      value={form.paymentNote}
                      placeholder="payment is required before chair pickup."
                      disabled={saving}
                      onChange={(e) => setForm({ ...form, paymentNote: e.target.value })}
                    />
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Shown on statements and invoices while money is outstanding.
                      Clear the field to hide it (e.g. chairs already collected).
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Bank accounts</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={addBank}
                      disabled={saving}
                    >
                      <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                      Add bank
                    </Button>
                  </div>
                  {form.paymentMethods.banks.length === 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No banks yet — bank transfer will not be listed on documents.
                    </p>
                  )}
                  {form.paymentMethods.banks.map((bank, i) => (
                    <div
                      key={i}
                      className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-[1fr_1fr_1fr_auto]"
                    >
                      <div className="space-y-1.5">
                        <Label htmlFor={`bank-name-${i}`}>Bank name</Label>
                        <Input
                          id={`bank-name-${i}`}
                          value={bank.bankName}
                          placeholder="e.g. NBS Bank"
                          disabled={saving}
                          onChange={(e) => updateBank(i, { bankName: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`bank-number-${i}`}>Account number</Label>
                        <Input
                          id={`bank-number-${i}`}
                          value={bank.accountNumber}
                          placeholder="e.g. 1004567890"
                          disabled={saving}
                          onChange={(e) => updateBank(i, { accountNumber: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`bank-accname-${i}`}>Account name</Label>
                        <Input
                          id={`bank-accname-${i}`}
                          value={bank.accountName}
                          placeholder="e.g. TranpTech Chair Rentals"
                          disabled={saving}
                          onChange={(e) => updateBank(i, { accountName: e.target.value })}
                        />
                      </div>
                      <div className="flex items-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removeBank(i)}
                          disabled={saving}
                          aria-label="Remove bank"
                        >
                          <X className="h-4 w-4" aria-hidden />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Panel>

            <Panel title="Pricing" action="Whole Kwacha, per chair per day">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="rate">Hire rate / day</Label>
                  <Input
                    id="rate"
                    type="number"
                    min={0}
                    step={1}
                    value={form.ratePerChairPerDay}
                    disabled={saving}
                    onChange={(e) => setForm({ ...form, ratePerChairPerDay: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="lateFee">Late fee / day</Label>
                  <Input
                    id="lateFee"
                    type="number"
                    min={0}
                    step={1}
                    value={form.lateFeePerDay}
                    disabled={saving}
                    onChange={(e) => setForm({ ...form, lateFeePerDay: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="grace">Grace days</Label>
                  <Input
                    id="grace"
                    type="number"
                    min={0}
                    step={1}
                    value={form.graceDays}
                    disabled={saving}
                    onChange={(e) => setForm({ ...form, graceDays: Number(e.target.value) })}
                  />
                </div>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="brokenPrice">Broken chair price (default)</Label>
                  <Input
                    id="brokenPrice"
                    type="number"
                    min={0}
                    step={1}
                    value={form.brokenChairPriceDefault}
                    disabled={saving}
                    onChange={(e) => setForm({ ...form, brokenChairPriceDefault: Number(e.target.value) })}
                  />
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Prefills damage-assessment rows — override per booking.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="repairCost">Repair cost / cracked chair</Label>
                  <Input
                    id="repairCost"
                    type="number"
                    min={0}
                    step={1}
                    value={form.repairCostPerChairDefault}
                    disabled={saving}
                    onChange={(e) => setForm({ ...form, repairCostPerChairDefault: Number(e.target.value) })}
                  />
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    What a cracked chair costs to repair.
                  </p>
                </div>
              </div>
            </Panel>

            <Panel title="Messaging" action="WhatsApp sends from .env; SMS cap applies here">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="smsCap">Daily SMS cap</Label>
                  <Input
                    id="smsCap"
                    type="number"
                    min={0}
                    step={1}
                    value={form.smsDailyCap}
                    disabled={saving}
                    onChange={(e) => setForm({ ...form, smsDailyCap: Number(e.target.value) })}
                  />
                </div>
                <SelectField
                  id="smsMode"
                  label="SMS mode"
                  value={form.smsMode}
                  disabled={saving}
                  onValueChange={(v) => setForm({ ...form, smsMode: v as SettingsData["smsMode"] })}
                  options={[
                    { value: "log", label: "log — record only, do not send" },
                    { value: "live", label: "live — send for real" },
                  ]}
                />
              </div>
            </Panel>

            <div className="flex items-center gap-3">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save settings"}
              </Button>
              <Button type="button" variant="ghost" onClick={cancelEdit} disabled={saving}>
                Cancel
              </Button>
              <p className="text-sm text-slate-500 dark:text-slate-400">Values become read-only again after saving.</p>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
