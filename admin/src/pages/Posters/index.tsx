// Poster / advert designer: pick a brand and template, edit the text,
// choose a preset background or upload a photo, preview live at full pixel
// size (scaled to fit) and download a PNG — logos come from Settings.
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Image as ImageIcon, Loader2 } from "lucide-react";
import { toPng } from "html-to-image";
import Topbar from "../../components/layout/Topbar";
import Panel from "../../components/common/Panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  SIZES,
  type PosterBrand,
  type PosterContent,
  type PosterSize,
} from "../../components/posters/config";
import { TEMPLATES } from "../../components/posters/registry";
import { useSettings, rentalsLogo, systemsLogo } from "../../hooks/useSettings";

const DEFAULT_CONTENT: PosterContent = {
  line1: "Planning a",
  line2: "Party or",
  line3: "Celebration?",
  sub: "We've got your seating covered!",
  features: [
    { title: "Smart & Clean Chairs", sub: "Well-kept, ready to use" },
    { title: "Affordable Rates", sub: "Fair daily pricing" },
    { title: "Reliable Service", sub: "Delivered on time" },
  ],
  cta: "Book Early!",
  phone: "+265 995 049 331",
  locations: "Blantyre – Machinjiri – Madulira",
  tagline: "Your Event, Our Chairs!",
};

const SYSTEMS_CONTENT: PosterContent = {
  line1: "SMART SYSTEMS",
  line2: "STRONGER",
  line3: "BUSINESSES",
  sub: "We build powerful digital solutions that drive real growth.",
  features: [
    { title: "Custom Solutions", sub: "Built for your business" },
    { title: "Modern Technology", sub: "Latest tools, done right" },
    { title: "Measurable Results", sub: "Growth you can see" },
  ],
  cta: "Let's Build Your Future",
  phone: "+265 995 049 331",
  locations: "Blantyre · Malawi",
  tagline: "Powering Digital Transformation",
};

const PRESETS = [
  { value: "", label: "Template default" },
  { value: "linear-gradient(135deg,#005098,#0EA5E9)", label: "Blue gradient" },
  { value: "linear-gradient(135deg,#289030,#86EFAC)", label: "Green gradient" },
  { value: "linear-gradient(135deg,#101D29,#334155)", label: "Navy" },
  { value: "linear-gradient(135deg,#0B1B2B,#0E7C86)", label: "Teal dark" },
  { value: "#FFFFFF", label: "Plain white" },
];

export default function PostersPage() {
  const { branding, contact } = useSettings();

  const [templateId, setTemplateId] = useState(TEMPLATES[0].id);
  const [size, setSize] = useState<PosterSize>("square");
  const [presetCss, setPresetCss] = useState("");
  const [photo, setPhoto] = useState(""); // dataURL
  const [exporting, setExporting] = useState(false);
  const [previewScale, setPreviewScale] = useState(0.4);
  const previewWrap = useRef<HTMLDivElement>(null);
  const posterRef = useRef<HTMLDivElement>(null);

  const template = useMemo(
    () => TEMPLATES.find((t) => t.id === templateId) || TEMPLATES[0],
    [templateId],
  );
  const brand: PosterBrand = template.brand;
  const dims = SIZES[size];

  const [content, setContent] = useState<PosterContent>(DEFAULT_CONTENT);

  // Switching brand swaps sensible default copy once (keeps user edits while
  // they stay on the same brand). templateId already points at a template of
  // the new brand whenever `brand` changes, so the selection is left alone.
  const lastBrandRef = useRef<PosterBrand>(brand);
  useEffect(() => {
    if (lastBrandRef.current !== brand) {
      lastBrandRef.current = brand;
      setContent(brand === "systems" ? SYSTEMS_CONTENT : DEFAULT_CONTENT);
    }
  }, [brand]);

  // Pre-fill phone / locations / tagline from Settings once loaded.
  const prefillRef = useRef(false);
  useEffect(() => {
    if (prefillRef.current || !contact.phone) return;
    prefillRef.current = true;
    setContent((c) => ({
      ...c,
      phone: contact.phone || c.phone,
      locations: contact.locations || c.locations,
      tagline:
        (brand === "systems" ? contact.systemsTagline : contact.rentalsTagline) ||
        c.tagline,
    }));
  }, [contact, brand]);

  const logoUrl =
    brand === "systems" ? systemsLogo(branding) : rentalsLogo(branding);

  // Scale the full-size poster down to the available preview area.
  useEffect(() => {
    const el = previewWrap.current;
    if (!el) return;
    const update = () => {
      const pad = 24;
      const availW = el.clientWidth - pad;
      const availH = Math.max(360, window.innerHeight * 0.72) - pad;
      setPreviewScale(Math.min(1, availW / dims.w, availH / dims.h));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [dims.w, dims.h]);

  function onPickPhoto(file: File | undefined) {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      alert("Image must be 6 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setPhoto(String(reader.result || ""));
    reader.readAsDataURL(file);
  }

  async function downloadPng() {
    const node = posterRef.current;
    if (!node) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(node, {
        width: dims.w,
        height: dims.h,
        pixelRatio: 1,
        backgroundColor: "#ffffff",
        cacheBust: true,
        // The poster is already at exact pixel size — skip scaling math.
        style: { transform: "none", margin: "0" },
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `tranptech-${brand}-${template.id}-${size}.png`;
      a.click();
    } catch (err) {
      console.error(err);
      alert(
        "Could not export the image. If you used a custom photo, try a different one.",
      );
    } finally {
      setExporting(false);
    }
  }

  const Template = template.component;

  return (
    <div>
      <Topbar
        title="Poster Designer"
        subtitle="Design adverts for Rentals or Systems — logos from Settings, download as PNG."
        rightSlot={
          <Button onClick={downloadPng} disabled={exporting}>
            {exporting ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Download className="mr-1.5 h-4 w-4" aria-hidden />
            )}
            {exporting ? "Exporting…" : "Download PNG"}
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_1fr]">
        {/* ---------- Controls ---------- */}
        <div className="space-y-4">
          <Panel title="Brand">
            <div className="grid grid-cols-2 gap-2">
              {(["rentals", "systems"] as PosterBrand[]).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    // Only jump templates when the brand actually changes —
                    // re-clicking the active brand keeps the chosen template.
                    if (brand === b) return;
                    const t = TEMPLATES.find((x) => x.brand === b);
                    if (t) setTemplateId(t.id);
                  }}
                  className={`rounded-md border px-3 py-2.5 text-sm font-medium ${
                    brand === b
                      ? "border-primary bg-primary text-white"
                      : "border-slate-200 bg-white text-brand-navy hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  }`}
                >
                  {b === "rentals" ? "TranpTech Rentals" : "TranpTech Systems"}
                </button>
              ))}
            </div>
          </Panel>

          <Panel title="Template">
            <div className="space-y-2">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTemplateId(t.id)}
                  className={`w-full rounded-md border px-3 py-2 text-left text-sm ${
                    t.id === templateId
                      ? "border-primary bg-primary/5 font-medium text-primary"
                      : "border-slate-200 bg-white text-brand-navy hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </Panel>

          <Panel title="Size">
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(SIZES) as PosterSize[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSize(s)}
                  className={`rounded-md border px-2 py-2 text-xs font-medium ${
                    size === s
                      ? "border-primary bg-primary text-white"
                      : "border-slate-200 bg-white text-brand-navy dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  }`}
                >
                  {SIZES[s].label.split(" ")[0]}
                  <span className="block text-[10px] font-normal opacity-75">
                    {SIZES[s].w}×{SIZES[s].h}
                  </span>
                </button>
              ))}
            </div>
          </Panel>

          <Panel title="Background">
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="bg-preset">Preset</Label>
                {/* Radix Select rejects empty-string values, so the
                    "template default" entry uses a sentinel. */}
                <Select
                  value={presetCss || "TEMPLATE_DEFAULT"}
                  onValueChange={(v) =>
                    setPresetCss(v === "TEMPLATE_DEFAULT" ? "" : v)
                  }
                >
                  <SelectTrigger id="bg-preset" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRESETS.map((p) => (
                      <SelectItem
                        key={p.label}
                        value={p.value || "TEMPLATE_DEFAULT"}
                      >
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bg-photo">Custom photo (optional)</Label>
                <input
                  id="bg-photo"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => onPickPhoto(e.target.files?.[0])}
                  className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-brand-navy hover:file:bg-slate-50 dark:file:border-slate-600 dark:file:bg-slate-800 dark:file:text-slate-100"
                />
                {photo && (
                  <div className="flex items-center gap-2">
                    <img
                      src={photo}
                      alt="Background preview"
                      className="h-12 w-12 rounded-md object-cover"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setPhoto("")}
                    >
                      Remove photo
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="Text">
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="p-l1">Headline line 1</Label>
                <Input
                  id="p-l1"
                  value={content.line1}
                  onChange={(e) => setContent({ ...content, line1: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-l2">Headline line 2</Label>
                <Input
                  id="p-l2"
                  value={content.line2}
                  onChange={(e) => setContent({ ...content, line2: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-l3">Headline line 3</Label>
                <Input
                  id="p-l3"
                  value={content.line3}
                  onChange={(e) => setContent({ ...content, line3: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-sub">Sub-headline</Label>
                <Input
                  id="p-sub"
                  value={content.sub}
                  onChange={(e) => setContent({ ...content, sub: e.target.value })}
                />
              </div>

              {content.features.map((f, i) => (
                <div key={i} className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor={`p-f${i}`}>Feature {i + 1}</Label>
                    <Input
                      id={`p-f${i}`}
                      value={f.title}
                      onChange={(e) => {
                        const features = content.features.map((x, j) =>
                          j === i ? { ...x, title: e.target.value } : x,
                        );
                        setContent({ ...content, features });
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`p-fs${i}`}>Detail</Label>
                    <Input
                      id={`p-fs${i}`}
                      value={f.sub}
                      onChange={(e) => {
                        const features = content.features.map((x, j) =>
                          j === i ? { ...x, sub: e.target.value } : x,
                        );
                        setContent({ ...content, features });
                      }}
                    />
                  </div>
                </div>
              ))}

              <div className="space-y-2">
                <Label htmlFor="p-cta">Call to action</Label>
                <Input
                  id="p-cta"
                  value={content.cta}
                  onChange={(e) => setContent({ ...content, cta: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="p-phone">Phone</Label>
                  <Input
                    id="p-phone"
                    value={content.phone}
                    onChange={(e) =>
                      setContent({ ...content, phone: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-loc">Locations</Label>
                  <Input
                    id="p-loc"
                    value={content.locations}
                    onChange={(e) =>
                      setContent({ ...content, locations: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-tag">Tagline</Label>
                <Input
                  id="p-tag"
                  value={content.tagline}
                  onChange={(e) =>
                    setContent({ ...content, tagline: e.target.value })
                  }
                />
              </div>
            </div>
          </Panel>
        </div>

        {/* ---------- Preview ---------- */}
        <div
          ref={previewWrap}
          className="flex min-h-[480px] items-start justify-center overflow-auto rounded-lg border border-slate-200 bg-slate-100 p-3 dark:border-slate-800 dark:bg-slate-950"
        >
          <div
            style={{
              width: dims.w * previewScale,
              height: dims.h * previewScale,
              position: "relative",
              boxShadow: "0 18px 50px rgba(16,29,41,0.30)",
              borderRadius: 4,
              overflow: "hidden",
              background: "#fff",
            }}
          >
            <div
              style={{
                transform: `scale(${previewScale})`,
                transformOrigin: "top left",
                position: "absolute",
                top: 0,
                left: 0,
              }}
            >
              <div ref={posterRef} style={{ width: dims.w, height: dims.h }}>
                <Template
                  brand={brand}
                  content={content}
                  logoUrl={logoUrl}
                  backgroundImage={photo}
                  presetCss={presetCss}
                  width={dims.w}
                  height={dims.h}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <p className="mt-4 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <ImageIcon className="h-3.5 w-3.5" aria-hidden />
        Logos come from Settings → Branding. Phone and locations pre-fill from
        Settings → Contact. Download exports a full-resolution PNG.
      </p>
    </div>
  );
}
