import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileDown, Printer, X } from 'lucide-react';
import { api, download, qs } from '../services/api';
import { fmtNumber } from '../services/format';
import type { PrintData } from '../types';
import { useToast } from '../components/Toast';
import { Notice, Spinner } from '../components/ui';

/**
 * YAZDIRMA ÖNİZLEMESİ (yeni sekmede açılır)
 * - A4, dikey/yatay; tablo başlığı her sayfada tekrarlanır; sayfa numarası basılır.
 * - Belge her temada beyaz zemin üzerine siyah yazıyla gösterilir ve yazdırılır.
 * - Araç çubuğu ve düğmeler yazdırılmaz.
 */
export default function PrintPage() {
  const [params] = useSearchParams();
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(params.get('orientation') === 'landscape' ? 'landscape' : 'portrait');
  const [data, setData] = useState<PrintData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  // Liste parametreleri (yön hariç) adres çubuğundan alınır
  const query = useMemo(() => {
    const o: Record<string, string> = {};
    params.forEach((v, k) => {
      if (k !== 'orientation') o[k] = v;
    });
    return o;
  }, [params]);

  useEffect(() => {
    setError('');
    api
      .get<PrintData>(`/api/print/books${qs(query)}`)
      .then((d) => {
        setData(d);
        document.title = `${d.title} – ${d.date}`;
      })
      .catch((e) => setError((e as Error).message));
  }, [query]);

  // Sayfa yönü yazdırma ayarına uygulanır
  useEffect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-print-page', '');
    style.textContent = `@page { size: A4 ${orientation}; margin: 12mm 10mm 14mm 10mm; @bottom-right { content: "Sayfa " counter(page) " / " counter(pages); font-size: 8pt; color: #000; } @bottom-left { content: "${(data?.schoolName || '').replace(/["\\]/g, '')}"; font-size: 8pt; color: #000; } }`;
    document.head.appendChild(style);
    return () => style.remove();
  }, [orientation, data?.schoolName]);

  const totalWeight = data ? data.columns.reduce((s, c) => s + c.weight, 0) : 1;

  const pdf = async () => {
    setBusy(true);
    try {
      toast.success(`${await download(`/api/print/books.pdf${qs({ ...query, orientation })}`)} indirildi.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="print-root min-h-full">
      <div className="no-print sticky top-0 z-10 bg-page border-b border-line px-4 py-3 flex flex-wrap items-center gap-3">
        <div className="font-semibold text-[15px] mr-auto">Yazdırma Önizlemesi</div>
        <label className="text-[13px] flex items-center gap-2">
          Sayfa yönü
          <select className="input h-9 w-36" value={orientation} onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}>
            <option value="portrait">Dikey (A4)</option>
            <option value="landscape">Yatay (A4)</option>
          </select>
        </label>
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
      {!data && !error && <Spinner label="Liste hazırlanıyor..." />}

      {data && (
        <div className={`print-sheet ${orientation === 'landscape' ? 'print-sheet-landscape' : ''}`}>
          <div className="print-doc">
            <header className="print-head">
              {data.logo && <img src={data.logo} alt="Logo" className="print-logo" />}
              <div className="print-head-text">
                <div className="print-school">{(data.schoolName || '').toLocaleUpperCase('tr-TR')}</div>
                {data.libraryName && <div className="print-library">{data.libraryName}</div>}
                <div className="print-title">{data.title}</div>
              </div>
              {data.logo && <div className="print-logo-space" />}
            </header>
            <div className="print-meta">
              <div>
                <b>Tarih:</b> {data.generatedAt}
              </div>
              <div>
                <b>Toplam Kitap:</b> {fmtNumber(data.total)}
              </div>
              <div className="print-filters">
                <b>Uygulanan Filtreler:</b> {data.filters.length ? data.filters.join(' · ') : 'Yok'}
              </div>
            </div>
            <table className="print-table">
              <colgroup>
                {data.columns.map((c) => (
                  <col key={c.key} style={{ width: `${(c.weight / totalWeight) * 100}%` }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  {data.columns.map((c) => (
                    <th key={c.key}>{c.header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.groups.map((g, gi) => (
                  <GroupRows key={gi} group={g} columns={data.columns} />
                ))}
                {data.total === 0 && (
                  <tr>
                    <td colSpan={data.columns.length} className="text-center">
                      Seçilen ölçütlere uyan kitap bulunamadı.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function GroupRows({ group, columns }: { group: PrintData['groups'][number]; columns: PrintData['columns'] }) {
  return (
    <>
      {group.title && (
        <tr className="print-group">
          <td colSpan={columns.length}>{group.title}</td>
        </tr>
      )}
      {group.rows.map((r) => (
        <tr key={r.rowNo}>
          {columns.map((c) => (
            <td key={c.key} className={c.align === 'center' ? 'text-center' : ''}>
              {String((r as Record<string, unknown>)[c.key] ?? '')}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
