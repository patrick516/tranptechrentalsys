import { Search, X } from "lucide-react";

interface SearchFilterBannerProps {
  query: string;
  onClear: () => void;
}

// Shown on list pages when ?q= arrived from the global search: the table
// below is filtered to matches, and this explains why.
export default function SearchFilterBanner({
  query,
  onClear,
}: SearchFilterBannerProps) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200"
    >
      <Search className="h-4 w-4 shrink-0" aria-hidden />
      <span className="truncate">
        Showing matches for{" "}
        <span className="font-semibold">“{query}”</span>
      </span>
      <button
        type="button"
        onClick={onClear}
        aria-label="Clear search filter"
        className="ml-auto shrink-0 rounded p-1 hover:bg-blue-100 dark:hover:bg-blue-900"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </p>
  );
}
