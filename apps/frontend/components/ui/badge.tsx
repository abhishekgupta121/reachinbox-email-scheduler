import { cn } from "@/lib/utils";

const tones: Record<string, string> = {
  SCHEDULED: "bg-sky-50 text-sky-700 ring-sky-100",
  PROCESSING: "bg-amber-50 text-amber-700 ring-amber-100",
  SENT: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  FAILED: "bg-rose-50 text-rose-700 ring-rose-100",
  IN_PROGRESS: "bg-indigo-50 text-indigo-700 ring-indigo-100",
  COMPLETED: "bg-emerald-50 text-emerald-700 ring-emerald-100",
};

export function Badge({ value }: { value: string }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", tones[value] ?? "bg-slate-100 text-slate-600 ring-slate-200")}>
      {value.toLowerCase().replaceAll("_", " ")}
    </span>
  );
}
