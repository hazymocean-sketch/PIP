/** 24-hour time picker in 15-minute steps (browser time inputs follow the device's AM/PM setting). */
export function TimeSelect({ name, value, label, onChange, id, blank = "–", max = 23 * 60 + 45, controlled }: { name: string; value?: string; label: string; onChange?: (v: string) => void; id?: string; blank?: string; max?: number; controlled?: boolean }) {
  const list = Array.from({ length: Math.floor(max / 15) + 1 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);
  if (value && !list.includes(value)) { list.push(value); list.sort(); }
  return (
    <select id={id} name={name} aria-label={label} className="time" {...(controlled ? { value: value ?? "" } : { defaultValue: value ?? "" })} onChange={onChange ? (e) => onChange(e.target.value) : undefined}>
      <option value="">{blank}</option>{list.map((t) => <option key={t} value={t}>{t}</option>)}
    </select>
  );
}
