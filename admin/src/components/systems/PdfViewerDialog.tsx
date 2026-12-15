// Lightweight PDF/document viewer: streams the bytes through apiBlob and
// shows them in an iframe, with download + WhatsApp share actions.
import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, MessageCircle } from "lucide-react";
import { apiBlob } from "../../api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface PdfViewerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Path under /api/v1, e.g. /systems/documents/<id>/content */
  contentPath: string;
  title: string;
  subtitle?: string;
  fileName?: string;
  /** Optional wa.me share text (pre-filled in WhatsApp). */
  shareText?: string;
  /** WhatsApp number to open (digits only, with country code). */
  sharePhone?: string;
}

export default function PdfViewerDialog({
  open,
  onOpenChange,
  contentPath,
  title,
  subtitle,
  fileName,
  shareText,
  sharePhone,
}: PdfViewerDialogProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!open || !contentPath) return;
    setLoading(true);
    setError("");
    try {
      const res = await apiBlob(contentPath);
      setBlob(res.blob);
      setObjectUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(res.blob);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the document");
    } finally {
      setLoading(false);
    }
  }, [open, contentPath]);

  useEffect(() => {
    load();
    return () => {
      setObjectUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      setBlob(null);
    };
  }, [load]);

  const safeName = (fileName || title || "document").replace(
    /[^a-zA-Z0-9._ -]/g,
    "_",
  );

  function download() {
    if (!objectUrl) return;
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = `${safeName}.pdf`;
    a.click();
  }

  const waHref =
    sharePhone && shareText
      ? `https://wa.me/${sharePhone.replace(/\D/g, "")}?text=${encodeURIComponent(shareText)}`
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {subtitle && <DialogDescription>{subtitle}</DialogDescription>}
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          {objectUrl && (
            <Button type="button" variant="outline" size="sm" onClick={download}>
              <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              Download
            </Button>
          )}
          {waHref && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => window.open(waHref, "_blank", "noopener")}
            >
              <MessageCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              Share on WhatsApp
            </Button>
          )}
          {blob && (
            <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">
              {Math.max(1, Math.round(blob.size / 1024))} KB
            </span>
          )}
        </div>

        {loading && (
          <p className="flex items-center gap-2 py-10 text-center text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading document…
          </p>
        )}
        {error && (
          <p className="py-6 text-center text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        {!loading && !error && objectUrl && (
          <iframe
            title={title}
            src={objectUrl}
            className="h-[55vh] w-full rounded-md border border-slate-200 dark:border-slate-700"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
