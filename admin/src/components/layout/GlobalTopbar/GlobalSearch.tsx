import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Banknote,
  CalendarDays,
  Clock,
  CornerDownLeft,
  FileText,
  Package,
  Receipt,
  Search,
  Users,
  X,
} from "lucide-react";
import { apiRequest } from "../../../api/client";

export interface SearchItem {
  id: string;
  title: string;
  subtitle: string;
  meta: string;
  route: string;
}

export interface SearchGroup {
  key: string;
  label: string;
  items: SearchItem[];
}

interface SearchPayload {
  query: string;
  total: number;
  groups: SearchGroup[];
}

const GROUP_ICONS: Record<string, typeof Users> = {
  customers: Users,
  bookings: CalendarDays,
  payments: Banknote,
  ledger: Receipt,
  stock: Package,
  promises: Clock,
};

const DEBOUNCE_MS = 300;
const MIN_CHARS = 2;

// Top-bar global search: debounced query across every collection, keyboard
// navigation through the grouped dropdown, one Enter to jump to the record.
export default function GlobalSearch() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [payload, setPayload] = useState<SearchPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // Bumped on every keystroke so a slow earlier response can never overwrite
  // a newer one.
  const sequenceRef = useRef(0);

  const trimmed = query.trim();
  const flatItems = useMemo(
    () => payload?.groups.flatMap((group) => group.items) ?? [],
    [payload],
  );

  useEffect(() => {
    const term = query.trim();
    if (term.length < MIN_CHARS) {
      sequenceRef.current += 1;
      setPayload(null);
      setLoading(false);
      return;
    }

    const timer = setTimeout(async () => {
      const sequence = ++sequenceRef.current;
      setLoading(true);
      try {
        const res = await apiRequest<{ data: SearchPayload }>(
          `/search?q=${encodeURIComponent(term)}`,
        );
        if (sequence !== sequenceRef.current) return;
        setPayload(res.data);
        setActiveIndex(0);
      } catch {
        if (sequence !== sequenceRef.current) return;
        setPayload(null);
      } finally {
        if (sequence === sequenceRef.current) setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [query]);

  // Close when clicking anywhere outside the search box.
  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  // "/" or Ctrl/Cmd+K focuses the search from anywhere (unless typing).
  useEffect(() => {
    const onFocusShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const isK = event.key.toLowerCase() === "k";
      const triggered =
        event.key === "/" || ((event.metaKey || event.ctrlKey) && isK);
      if (!triggered || typing) return;
      event.preventDefault();
      inputRef.current?.focus();
      setOpen(true);
    };
    document.addEventListener("keydown", onFocusShortcut);
    return () => document.removeEventListener("keydown", onFocusShortcut);
  }, []);

  // Keep the keyboard-highlighted row visible while arrowing through results.
  useEffect(() => {
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function goTo(item: SearchItem) {
    setOpen(false);
    setQuery("");
    setPayload(null);
    inputRef.current?.blur();
    navigate(item.route);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      setActiveIndex((index) =>
        flatItems.length ? Math.min(index + 1, flatItems.length - 1) : 0,
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
      return;
    }
    if (event.key === "Enter") {
      const item = flatItems[activeIndex];
      if (open && item) {
        event.preventDefault();
        goTo(item);
      }
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
      } else if (query) {
        setQuery("");
      }
    }
  }

  const showPanel = open && trimmed.length > 0;

  return (
    <div ref={wrapRef} className="relative hidden w-full max-w-md md:block">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls="global-search-results"
        aria-autocomplete="list"
        aria-label="Search customers, bookings, payments and more"
        placeholder="Search anything…  ( / )"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 pl-10 pr-9 text-sm text-slate-700 outline-none placeholder:text-slate-400 focus:border-primary/40 focus:ring-2 focus:ring-primary/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:placeholder:text-slate-500 dark:focus:border-blue-800"
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            setPayload(null);
            inputRef.current?.focus();
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      )}

      {showPanel && (
        <div
          id="global-search-results"
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[28rem] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          {trimmed.length < MIN_CHARS ? (
            <p className="px-4 py-3 text-sm text-slate-500 dark:text-slate-400">
              Type at least {MIN_CHARS} characters to search.
            </p>
          ) : loading && !payload ? (
            <p
              role="status"
              className="px-4 py-3 text-sm text-slate-500 dark:text-slate-400"
            >
              Searching…
            </p>
          ) : payload && payload.groups.length === 0 ? (
            <p className="px-4 py-3 text-sm text-slate-500 dark:text-slate-400">
              No matches for “{payload.query}”.
            </p>
          ) : (
            payload?.groups.map((group) => {
              const Icon = GROUP_ICONS[group.key] ?? FileText;
              const groupOffset = payload.groups
                .slice(0, payload.groups.indexOf(group))
                .reduce((sum, g) => sum + g.items.length, 0);

              return (
                <div key={group.key}>
                  <p className="sticky top-0 border-b border-slate-100 bg-white px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500">
                    {group.label}
                  </p>
                  {group.items.map((item, index) => {
                    const flatIndex = groupOffset + index;
                    const active = flatIndex === activeIndex;
                    return (
                      <button
                        key={`${group.key}-${item.id}`}
                        ref={(el) => {
                          itemRefs.current[flatIndex] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => goTo(item)}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        className={`flex w-full items-start gap-3 px-3 py-2 text-left ${
                          active
                            ? "bg-blue-50 dark:bg-blue-950"
                            : "hover:bg-slate-50 dark:hover:bg-slate-800"
                        }`}
                      >
                        <Icon
                          className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500"
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-brand-navy dark:text-slate-100">
                            {item.title}
                          </span>
                          {item.subtitle && (
                            <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                              {item.subtitle}
                            </span>
                          )}
                        </span>
                        {item.meta && (
                          <span className="shrink-0 rounded border border-slate-200 px-1.5 py-0.5 text-[11px] capitalize text-slate-500 dark:border-slate-700 dark:text-slate-400">
                            {item.meta}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}

          {payload && payload.groups.length > 0 && (
            <div className="flex items-center gap-3 border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
              <span className="flex items-center gap-1">
                <ArrowUp className="h-3 w-3" aria-hidden />
                <ArrowDown className="h-3 w-3" aria-hidden /> navigate
              </span>
              <span className="flex items-center gap-1">
                <CornerDownLeft className="h-3 w-3" aria-hidden /> open
              </span>
              <span>Esc to close</span>
              <span className="ml-auto">{payload.total} result(s)</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
