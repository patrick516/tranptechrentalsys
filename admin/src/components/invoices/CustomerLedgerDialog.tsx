import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { formatMK } from "../../lib/format";

interface LedgerRow {
  _id: string;
  date: string;
  type: string;
  amount: number;
  description: string;
  reason: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  customerName: string;
  entries: LedgerRow[];
}

export default function CustomerLedgerDialog({
  open,
  onClose,
  customerName,
  entries,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ledger History: {customerName}</DialogTitle>
          <DialogDescription>
            Detailed breakdown of recent charges and adjustments.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 max-h-[60vh] overflow-y-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 text-xs uppercase sticky top-0">
              <tr>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Reason</th>
                <th className="px-4 py-3 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {entries.map((entry) => (
                <tr
                  key={entry._id}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/30"
                >
                  <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
                    {entry.date}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {entry.type}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {entry.description || entry.reason || "–"}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-semibold tabular-nums ${
                      entry.amount < 0 ? "text-red-600 dark:text-red-400" : ""
                    }`}
                  >
                    {formatMK(entry.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
