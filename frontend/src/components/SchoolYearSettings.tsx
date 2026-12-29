import { useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from './Toast';
import { Notice } from './ui';

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function MonthDayPicker({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const [m, d] = value.split('-').map(Number);
  const set = (month: number, day: number) => onChange(`${String(month).padStart(2, '0')}-${String(Math.min(day, DAYS_IN_MONTH[month - 1])).padStart(2, '0')}`);
  return (
    <fieldset className="min-w-0">
      <legend className="label">{label}</legend>
      <div className="flex gap-2 min-w-0">
        <select id={`${id}-gun`} className="input !w-[calc(4.75rem*var(--genislik))] shrink-0" value={d} onChange={(e) => set(m, Number(e.target.value))} aria-label={`${label} günü`}>
          {Array.from({ length: DAYS_IN_MONTH[m - 1] }, (_, i) => i + 1).map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        <select id={`${id}-ay`} className="input min-w-0 flex-1 sm:max-w-[calc(10rem*var(--genislik))]" value={m} onChange={(e) => set(Number(e.target.value), d)} aria-label={`${label} ayı`}>
          {MONTHS.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}

/** Eğitim öğretim yılı başlangıç ve bitiş günü (yıl raporlarında kullanılır) */
export function SchoolYearSettings({ initialStart, initialEnd }: { initialStart: string; initialEnd: string }) {
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [saved, setSaved] = useState({ start: initialStart, end: initialEnd });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const spans = Number(end.replace('-', '')) <= Number(start.replace('-', ''));
  const y = new Date().getFullYear();
  const text = (s: string) => {
    const [m, d] = s.split('-').map(Number);
    return `${d} ${MONTHS[m - 1]}`;
  };

  const save = async () => {
    setError('');
    if (start === end) {
      setError('Başlangıç ve bitiş günü aynı olamaz.');
      return;
    }
    setBusy(true);
    try {
      const r = await api.put<{ message: string; schoolYearStart: string; schoolYearEnd: string }>('/api/settings/school-year', {
        schoolYearStart: start,
        schoolYearEnd: end,
      });
      setSaved({ start: r.schoolYearStart, end: r.schoolYearEnd });
      toast.success(r.message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
        <MonthDayPicker id="sy-start" label="Başlangıç" value={start} onChange={setStart} />
        <MonthDayPicker id="sy-end" label="Bitiş" value={end} onChange={setEnd} />
      </div>
      <p className="text-13 text-muted">
        Örnek: {spans ? `${y}-${y + 1}` : y} eğitim öğretim yılı {text(start)} {y} – {text(end)} {spans ? y + 1 : y} tarihleri arasını kapsar.
      </p>
      {error && <Notice kind="error">{error}</Notice>}
      <button className="btn-primary" onClick={save} disabled={busy || (start === saved.start && end === saved.end)}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Tarihleri Kaydet
      </button>
    </div>
  );
}
