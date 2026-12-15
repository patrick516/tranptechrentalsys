// shadcn date picker: Popover + Calendar (react-day-picker/date-fns) that
// speaks the same "YYYY-MM-DD" string API as the native <input type="date">
// it replaces, so existing state and API payloads stay untouched.
import { useState } from "react";
import { CalendarIcon, X } from "lucide-react";
import { format, isValid, parseISO } from "date-fns";
import { cn } from "@/lib/utils";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface DatePickerProps {
  id?: string;
  /** "" or YYYY-MM-DD — same contract as the native date input. */
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  /** Inclusive bounds, YYYY-MM-DD. */
  min?: string;
  max?: string;
}

export function DatePicker({
  id,
  value,
  onChange,
  placeholder = "Pick a date",
  disabled = false,
  required = false,
  className,
  min,
  max,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const parsed = value ? parseISO(value) : undefined;
  const selected = parsed && isValid(parsed) ? parsed : undefined;
  const display = selected ? format(selected, "dd MMM yyyy") : "";
  const clearable = Boolean(value) && !required && !disabled;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn("relative", className)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            aria-label={placeholder}
            aria-required={required || undefined}
            className={cn(
              "flex h-10 w-full items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-left text-sm transition-colors focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:focus-visible:border-blue-400",
              !display && "text-slate-400 dark:text-slate-500",
            )}
          >
            <CalendarIcon className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
            <span className="flex-1 truncate">{display || placeholder}</span>
          </button>
        </PopoverTrigger>
        {clearable && (
          <button
            type="button"
            aria-label="Clear date"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
            onClick={() => onChange("")}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
        <PopoverContent align="start" className="w-auto p-0">
          <Calendar
            mode="single"
            selected={selected}
            onSelect={(day) => {
              if (day) {
                onChange(format(day, "yyyy-MM-dd"));
                setOpen(false);
              }
            }}
            startMonth={min ? parseISO(min) : undefined}
            endMonth={max ? parseISO(max) : undefined}
            disabled={(day) => {
              const iso = format(day, "yyyy-MM-dd");
              if (min && iso < min) return true;
              if (max && iso > max) return true;
              return false;
            }}
          />
        </PopoverContent>
      </div>
    </Popover>
  );
}

export default DatePicker;
