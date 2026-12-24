'use client';

// Billing cycle (YYYY-MM) picker of the owner's billing and meter-record pages (31 f7). `max` is the latest cycle the
// server allows (maxAllowedCycle); an empty pick is ignored.
export default function CyclePicker({ value, max, onChange, label = 'รอบบิล:' }: {
  value: string;
  max?: string;
  onChange: (cycle: string) => void;
  label?: string;
}) {
  return (
    <label className="flex items-center gap-2 bg-white border border-slate-300 rounded-md px-3 py-1.5 text-xs font-bold text-slate-700">
      <span>{label}</span>
      <input
        type="month"
        aria-label="เลือกรอบบิล"
        value={value}
        max={max || undefined}
        onChange={(e) => { if (e.target.value) onChange(e.target.value); }}
        className="bg-transparent font-mono text-slate-900 focus:outline-none cursor-pointer"
      />
    </label>
  );
}
