// Poster templates rendered at fixed pixel sizes (1080×1080, 1080×1920 or
// 1240×1754) and exported to PNG with html-to-image. Every template receives
// the same editable content so switching templates keeps the text.
// Types, sizes and brand colours live in ./config; the registry is in
// ./registry — this file only exports components (react-refresh).
import {
  BRAND_COLORS,
  type PosterBrand,
  type PosterContent,
  type PosterTemplateProps,
} from "./config";

function Logo({
  url,
  height = 96,
}: {
  url: string;
  height?: number;
}) {
  return (
    <img
      src={url}
      alt=""
      crossOrigin="anonymous"
      style={{ height, width: "auto", objectFit: "contain", display: "block" }}
    />
  );
}

function ContactBar({
  content,
  brand,
}: {
  content: PosterContent;
  brand: PosterBrand;
}) {
  const c = BRAND_COLORS[brand];
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 24,
        background: c.navy,
        color: "#fff",
        padding: "26px 40px",
        fontSize: 30,
        fontWeight: 700,
        letterSpacing: 0.3,
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <span
          style={{
            width: 44,
            height: 44,
            borderRadius: 999,
            background: c.green,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 24,
          }}
        >
          ☎
        </span>
        {content.phone}
      </span>
      <span style={{ fontSize: 26, fontWeight: 600, opacity: 0.92 }}>
        {content.locations}
      </span>
    </div>
  );
}

function FeatureIcons({
  content,
  brand,
}: {
  content: PosterContent;
  brand: PosterBrand;
}) {
  const c = BRAND_COLORS[brand];
  const glyphs = ["✓", "★", "🤝"];
  return (
    <div style={{ display: "flex", gap: 36 }}>
      {content.features.slice(0, 3).map((f, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 12,
            textAlign: "center",
          }}
        >
          <div
            style={{
              width: 88,
              height: 88,
              borderRadius: 999,
              background: c.blue,
              color: "#fff",
              fontSize: 42,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {glyphs[i]}
          </div>
          <div style={{ fontSize: 28, fontWeight: 800, color: c.navy, lineHeight: 1.2 }}>
            {f.title}
          </div>
          <div style={{ fontSize: 21, color: "#475569", lineHeight: 1.3 }}>
            {f.sub}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1 · Rentals — "Planning a Party or Celebration?"
// ---------------------------------------------------------------------------
export function RentalsPartyTemplate({
  brand,
  content,
  logoUrl,
  backgroundImage,
  presetCss,
  width,
  height,
  style,
}: PosterTemplateProps) {
  const c = BRAND_COLORS[brand];
  const bg = backgroundImage
    ? `url(${backgroundImage})`
    : presetCss ||
      `linear-gradient(135deg, #EFF6FF 0%, #FFFFFF 55%, #ECFDF5 100%)`;
  const isStory = height > width * 1.3;
  return (
    <div
      style={{
        width,
        height,
        display: "flex",
        flexDirection: "column",
        background: "#fff",
        overflow: "hidden",
        position: "relative",
        ...style,
      }}
    >
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: isStory ? "column" : "row",
          background: bg,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        <div
          style={{
            flex: 1,
            padding: isStory ? "56px 56px 32px" : "56px 48px 32px",
            display: "flex",
            flexDirection: "column",
            gap: 28,
            background: backgroundImage
              ? "linear-gradient(90deg, rgba(255,255,255,0.94) 0%, rgba(255,255,255,0.82) 58%, rgba(255,255,255,0.15) 100%)"
              : "transparent",
          }}
        >
          <Logo url={logoUrl} height={110} />
          <div style={{ fontSize: 26, fontWeight: 700, color: c.blue, letterSpacing: 2 }}>
            QUALITY CHAIRS · RELIABLE SERVICE
          </div>
          <div style={{ fontSize: isStory ? 96 : 86, fontWeight: 900, lineHeight: 1.02, color: c.navy }}>
            <div>{content.line1}</div>
            <div style={{ color: c.blue }}>{content.line2}</div>
            <div style={{ color: c.green }}>{content.line3}</div>
          </div>
          <div style={{ fontSize: 38, fontWeight: 700, color: "#334155", lineHeight: 1.25 }}>
            {content.sub}
          </div>
          <div style={{ flex: 1 }} />
          <FeatureIcons content={content} brand={brand} />
        </div>
        {!isStory && backgroundImage && (
          <div
            style={{
              width: "42%",
              background: `url(${backgroundImage}) center/cover no-repeat`,
            }}
          />
        )}
      </div>
      <div
        style={{
          background: c.navy,
          color: "#fff",
          padding: "30px 48px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 20,
        }}
      >
        <div>
          <div style={{ fontSize: 34, fontWeight: 900, color: "#fff" }}>
            ☎ {content.phone}
          </div>
          <div style={{ fontSize: 24, opacity: 0.85 }}>{content.locations}</div>
        </div>
        <div
          style={{
            background: c.green,
            borderRadius: 16,
            padding: "16px 30px",
            fontSize: 30,
            fontWeight: 900,
            textAlign: "center",
            lineHeight: 1.15,
          }}
        >
          {content.cta}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2 · Rentals — product showcase (circle photo, swoosh footer)
// ---------------------------------------------------------------------------
export function RentalsShowcaseTemplate({
  brand,
  content,
  logoUrl,
  backgroundImage,
  presetCss,
  width,
  height,
  style,
}: PosterTemplateProps) {
  const c = BRAND_COLORS[brand];
  const photo = backgroundImage || "";
  return (
    <div
      style={{
        width,
        height,
        display: "flex",
        flexDirection: "column",
        background:
          presetCss || "linear-gradient(180deg, #F8FAFC 0%, #FFFFFF 70%)",
        overflow: "hidden",
        position: "relative",
        ...style,
      }}
    >
      {/* decorative dots */}
      <div
        style={{
          position: "absolute",
          top: 48,
          right: 56,
          display: "grid",
          gridTemplateColumns: "repeat(5, 14px)",
          gap: 12,
        }}
      >
        {Array.from({ length: 15 }).map((_, i) => (
          <div key={i} style={{ width: 14, height: 14, borderRadius: 999, background: c.green, opacity: 0.75 }} />
        ))}
      </div>

      <div style={{ padding: "56px 64px 0", display: "flex", flexDirection: "column", gap: 22 }}>
        <Logo url={logoUrl} height={120} />
        <div
          style={{
            fontSize: 64,
            fontWeight: 900,
            color: c.navy,
            lineHeight: 1.05,
            maxWidth: "82%",
          }}
        >
          {content.line1}{" "}
          <span style={{ color: c.blue }}>{content.line2}</span>{" "}
          <span style={{ color: c.green }}>{content.line3}</span>
        </div>
        <div style={{ fontSize: 32, color: "#475569", fontWeight: 600, maxWidth: "80%" }}>
          {content.sub}
        </div>
      </div>

      <div style={{ flex: 1, position: "relative", minHeight: 0 }}>
        {photo && (
          <div
            style={{
              position: "absolute",
              right: 70,
              top: 20,
              width: Math.min(width * 0.52, height * 0.42),
              height: Math.min(width * 0.52, height * 0.42),
              borderRadius: 999,
              border: `10px solid ${c.green}`,
              background: `url(${photo}) center/cover no-repeat`,
              boxShadow: "0 24px 60px rgba(16,29,41,0.25)",
            }}
          />
        )}
        <div
          style={{
            position: "absolute",
            left: 64,
            bottom: 40,
            display: "flex",
            flexDirection: "column",
            gap: 18,
          }}
        >
          {content.features.slice(0, 3).map((f, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 18,
                background: "#fff",
                border: `2px solid #E2E8F0`,
                borderRadius: 16,
                padding: "16px 28px",
                boxShadow: "0 8px 24px rgba(16,29,41,0.08)",
              }}
            >
              <span
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 999,
                  background: c.blue,
                  color: "#fff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 900,
                  fontSize: 24,
                }}
              >
                {i + 1}
              </span>
              <span style={{ fontSize: 28, fontWeight: 800, color: c.navy }}>
                {f.title}
                <span style={{ display: "block", fontSize: 21, fontWeight: 500, color: "#64748B" }}>
                  {f.sub}
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* swoosh footer */}
      <div style={{ position: "relative" }}>
        <div
          style={{
            height: 26,
            background: `linear-gradient(90deg, ${c.blue} 0%, ${c.blue} 50%, ${c.green} 50%, ${c.green} 100%)`,
          }}
        />
        <ContactBar content={content} brand={brand} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3 · Systems — light corporate ("Smart Systems Stronger Businesses")
// ---------------------------------------------------------------------------
export function SystemsCorporateTemplate({
  brand,
  content,
  logoUrl,
  backgroundImage,
  presetCss,
  width,
  height,
  style,
}: PosterTemplateProps) {
  const c = BRAND_COLORS[brand];
  const isStory = height > width * 1.3;
  return (
    <div
      style={{
        width,
        height,
        display: "flex",
        flexDirection: "column",
        background: presetCss || "#fff",
        overflow: "hidden",
        position: "relative",
        ...style,
      }}
    >
      {backgroundImage && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `url(${backgroundImage}) center/cover no-repeat`,
            opacity: 0.14,
          }}
        />
      )}
      <div
        style={{
          position: "relative",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          padding: "56px 64px 32px",
          gap: 26,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Logo url={logoUrl} height={110} />
          <div
            style={{
              fontSize: 22,
              fontWeight: 700,
              color: c.blue,
              letterSpacing: 1.5,
              textAlign: "right",
            }}
          >
            SMART SOLUTIONS · STRONGER CONNECTIONS
          </div>
        </div>

        <div style={{ fontSize: isStory ? 92 : 84, fontWeight: 900, lineHeight: 1.03, color: c.navy }}>
          <div>{content.line1}</div>
          <div style={{ color: c.green }}>{content.line2}</div>
          <div>{content.line3}</div>
        </div>
        <div style={{ fontSize: 34, color: "#475569", fontWeight: 600, lineHeight: 1.3, maxWidth: "88%" }}>
          {content.sub}
        </div>

        <div style={{ height: 6, width: 220, background: `linear-gradient(90deg, ${c.blue}, ${c.green})`, borderRadius: 999 }} />

        <FeatureIcons content={content} brand={brand} />

        <div style={{ flex: 1 }} />

        <div
          style={{
            background: `linear-gradient(90deg, ${c.navy} 0%, ${c.navy} 62%, ${c.blue} 100%)`,
            borderRadius: 20,
            padding: "34px 44px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 24,
            color: "#fff",
          }}
        >
          <div>
            <div style={{ fontSize: 40, fontWeight: 900 }}>{content.cta}</div>
            <div style={{ fontSize: 26, opacity: 0.88 }}>{content.tagline}</div>
          </div>
          <div
            style={{
              background: c.green,
              borderRadius: 999,
              padding: "18px 36px",
              fontSize: 30,
              fontWeight: 900,
              whiteSpace: "nowrap",
            }}
          >
            ☎ {content.phone}
          </div>
        </div>
        <div style={{ fontSize: 24, color: "#64748B", textAlign: "center" }}>
          {content.locations}
          {content.cta ? "" : ""}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4 · Systems — dark tech
// ---------------------------------------------------------------------------
export function SystemsDarkTemplate({
  content,
  logoUrl,
  backgroundImage,
  presetCss,
  width,
  height,
  style,
}: PosterTemplateProps) {
  return (
    <div
      style={{
        width,
        height,
        display: "flex",
        flexDirection: "column",
        background:
          presetCss ||
          `linear-gradient(160deg, #0B1B2B 0%, #0F2737 55%, #0B1B2B 100%)`,
        overflow: "hidden",
        position: "relative",
        ...style,
      }}
    >
      {backgroundImage && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `url(${backgroundImage}) center/cover no-repeat`,
            opacity: 0.28,
          }}
        />
      )}
      <div
        style={{
          position: "relative",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          padding: "52px 60px 32px",
          gap: 26,
        }}
      >
        <div style={{ background: "#fff", borderRadius: 16, padding: "18px 28px", alignSelf: "flex-start" }}>
          <Logo url={logoUrl} height={86} />
        </div>

        <div style={{ fontSize: 88, fontWeight: 900, lineHeight: 1.04, color: "#fff" }}>
          <div>{content.line1}</div>
          <div style={{ color: "#2DD4BF" }}>{content.line2}</div>
          <div>{content.line3}</div>
        </div>
        <div style={{ fontSize: 32, color: "#94A3B8", fontWeight: 600, lineHeight: 1.35, maxWidth: "90%" }}>
          {content.sub}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 8 }}>
          {content.features.slice(0, 3).map((f, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 20 }}>
              <span
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 14,
                  background: "#2DD4BF",
                  color: "#0B1B2B",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 900,
                  fontSize: 26,
                  flexShrink: 0,
                }}
              >
                {i + 1}
              </span>
              <span style={{ fontSize: 30, fontWeight: 800, color: "#E2E8F0" }}>
                {f.title}
                <span style={{ display: "block", fontSize: 22, fontWeight: 500, color: "#94A3B8" }}>
                  {f.sub}
                </span>
              </span>
            </div>
          ))}
        </div>

        <div style={{ flex: 1 }} />

        <div
          style={{
            border: "2px solid rgba(45,212,191,0.5)",
            borderRadius: 18,
            padding: "30px 40px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 20,
          }}
        >
          <div style={{ fontSize: 36, fontWeight: 900, color: "#2DD4BF" }}>
            {content.cta}
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 34, fontWeight: 900, color: "#fff" }}>
              ☎ {content.phone}
            </div>
            <div style={{ fontSize: 22, color: "#94A3B8" }}>{content.locations}</div>
          </div>
        </div>
        <div style={{ fontSize: 24, color: "#64748B", textAlign: "center", letterSpacing: 1 }}>
          {content.tagline}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5 · Blank — simple brand gradient, everything editable
// ---------------------------------------------------------------------------
export function BlankTemplate({
  brand,
  content,
  logoUrl,
  backgroundImage,
  presetCss,
  width,
  height,
  style,
}: PosterTemplateProps) {
  const c = BRAND_COLORS[brand];
  return (
    <div
      style={{
        width,
        height,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        position: "relative",
        background: backgroundImage
          ? `url(${backgroundImage}) center/cover no-repeat`
          : presetCss ||
            `linear-gradient(150deg, ${c.blue} 0%, ${c.navy} 60%, ${c.green} 140%)`,
        ...style,
      }}
    >
      <div
        style={{
          position: "relative",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          padding: "64px 64px 40px",
          gap: 30,
          color: "#fff",
          background: backgroundImage
            ? "linear-gradient(180deg, rgba(11,27,43,0.72) 0%, rgba(11,27,43,0.45) 100%)"
            : "transparent",
        }}
      >
        <Logo url={logoUrl} height={120} />
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 26 }}>
          <div style={{ fontSize: 92, fontWeight: 900, lineHeight: 1.05 }}>
            <div>{content.line1}</div>
            <div style={{ color: "#86EFAC" }}>{content.line2}</div>
            <div>{content.line3}</div>
          </div>
          <div style={{ fontSize: 34, fontWeight: 600, color: "rgba(255,255,255,0.88)", maxWidth: "88%" }}>
            {content.sub}
          </div>
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
            {content.features.slice(0, 3).map((f, i) => (
              <div
                key={i}
                style={{
                  border: "2px solid rgba(255,255,255,0.4)",
                  borderRadius: 14,
                  padding: "14px 24px",
                  fontSize: 24,
                  fontWeight: 700,
                }}
              >
                {f.title}
                <span style={{ display: "block", fontSize: 19, fontWeight: 500, opacity: 0.8 }}>
                  {f.sub}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 20,
            borderTop: "2px solid rgba(255,255,255,0.25)",
            paddingTop: 28,
          }}
        >
          <div>
            <div style={{ fontSize: 44, fontWeight: 900 }}>☎ {content.phone}</div>
            <div style={{ fontSize: 26, opacity: 0.85 }}>{content.locations}</div>
          </div>
          <div
            style={{
              background: c.green,
              borderRadius: 16,
              padding: "18px 34px",
              fontSize: 30,
              fontWeight: 900,
              textAlign: "center",
            }}
          >
            {content.cta}
          </div>
        </div>
      </div>
    </div>
  );
}
