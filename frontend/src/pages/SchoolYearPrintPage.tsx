import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileDown, Printer, X } from 'lucide-react';
import { api, download, qs } from '../services/api';
import type { SchoolYearReport } from '../types';
import { useToast } from '../components/Toast';
import { Notice, Spinner } from '../components/ui';
import { SchoolYearBody } from '../components/SchoolYearView';

/**
 * KÜTÜPHANE FAALİYET RAPORU – YAZDIRMA ÖNİZLEMESİ (yeni sekmede açılır)
 * A4 dikey; koyu temada da beyaz zemin üzerine siyah yazı. Yıl raporunda en aktif okuyucular yer alır.
 */
export default function SchoolYearPrintPage() {
  const [params] = useSearchParams();
  const [data, setData] = useState<SchoolYearReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const query = useMemo(() => {
    const o: Record<string, string> = {};
    for (const k of ['year', 'from', 'to']) {
      const v = params.get(k);
      if (v) o[k] = v;
    }
    return o;
  }, [params]);

  useEffect(() => {
    api
      .get<SchoolYearReport>(`/api/reports/school-year${qs(query)}`)
      .then((d) => {
        setData(d);
        document.title = `Kütüphane Faaliyet Raporu – ${d.period.label}`;
      })
      .catch((e) => setError((e as Error).message));
  }, [query]);

  useEffect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-print-page', '');
    style.textContent = `@page { size: A4 portrait; margin: 12mm 12mm 14mm 12mm; @bottom-right { content: "Sayfa " counter(page) " / " counter(pages); font-size: 8pt; color: #000; } @bottom-left { content: "Kütüphane Faaliyet Raporu"; font-size: 8pt; color: #000; } }`;
    document.head.appendChild(style);
    return () => style.remove();
  }, []);

  const pdf = async () => {
    setBusy(true);
    try {
      toast.success(`${await download(`/api/reports/school-year.pdf${qs(query)}`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="print-root min-h-full">
      <div className="no-print sticky top-0 z-10 bg-page border-b border-line px-4 py-3 flex flex-wrap items-center gap-3">
        <div className="font-semibold text-15 mr-auto">Faaliyet Raporu – Yazdırma Önizlemesi</div>
        <button className="btn-primary" onClick={() => window.print()} disabled={!data}>
          <Printer size={16} /> Yazdır
        </button>
        <button className="btn-secondary" onClick={pdf} disabled={!data || busy}>
          <FileDown size={16} /> {busy ? 'Hazırlanıyor...' : 'PDF İndir'}
        </button>
        <button className="btn-secondary" onClick={() => window.close()}>
          <X size={16} /> Kapat
        </button>
      </div>
      <div className="no-print px-4 pt-4">{error && <Notice kind="error">{error}</Notice>}</div>
      {!data && !error && <Spinner label="Rapor hazırlanıyor..." />}

      {data && (
        <div className="print-sheet">
          <div className="print-doc sy-doc">
            <header className="print-head">
              <img src="/logo.png" alt="MEB logosu" className="print-logo" />
              <div className="print-head-text">
                <div className="print-school">{(data.schoolName || '').toLocaleUpperCase('tr-TR')}</div>
                {data.libraryName && <div className="print-library">{data.libraryName}</div>}
                <div className="print-title">Kütüphane Faaliyet Raporu</div>
                <div className="print-title" style={{ fontSize: '11pt' }}>
                  {data.period.custom ? data.period.title : `${data.period.label} Eğitim Öğretim Yılı`}
                </div>
              </div>
              <div className="print-logo-space" />
            </header>
            <div className="print-meta">
              <div>
                <b>Dönem:</b> {data.period.fromText} – {data.period.toText}
              </div>
              <div>
                <b>Rapor Tarihi:</b> {data.generatedAt}
              </div>
            </div>
            <SchoolYearBody r={data} print />
            {data.notes.length > 0 && (
              <div className="mt-4">
                <div className="sy-h">Notlar</div>
                <ul className="list-disc pl-5 text-[9pt]">
                  {data.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
