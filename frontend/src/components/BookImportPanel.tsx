import { useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Download, FileUp, Loader2, Upload, X } from 'lucide-react';
import { api, download } from '../services/api';
import { fmtNumber } from '../services/format';
import type { ImportRow } from '../types';
import { useToast } from './Toast';
import { Notice } from './ui';
import { TableWrap } from './TableWrap';

interface Preview {
  summary: { total: number; valid: number; invalid: number };
  rows: ImportRow[];
}
interface Result {
  inserted: number;
  skippedCount: number;
  skipped: { barcode: string; name: string; errors: string[] }[];
  message: string;
}

/** Excel ile toplu kitap ekleme: şablon indir → yükle → önizle → onayla → sonuç raporu */
export function BookImportPanel({ onImported }: { onImported: () => void }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<'' | 'preview' | 'confirm'>('');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const reset = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError('');
    setOnlyErrors(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const doPreview = async () => {
    if (!file) return;
    setBusy('preview');
    setError('');
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const p = await api.post<Preview>('/api/books/import/preview', fd);
      setPreview(p);
      setOnlyErrors(p.summary.invalid > 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const doConfirm = async () => {
    if (!preview) return;
    const rows = preview.rows.filter((r) => r.valid).map(({ name, author, barcode, shelfNumber, type }) => ({ name, author, barcode, shelfNumber, type }));
    if (!rows.length) return;
    setBusy('confirm');
    setError('');
    try {
      const r = await api.post<Result>('/api/books/import/confirm', { rows });
      setResult(r);
      setPreview(null);
      toast.success(r.message);
      onImported();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const rows = preview ? (onlyErrors ? preview.rows.filter((r) => !r.valid) : preview.rows) : [];

  return (
    <section className="border border-line rounded mb-6">
      <button className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-subtle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="flex items-center gap-2 font-semibold text-13.5">
          <FileUp size={18} /> Excel ile Toplu Kitap Ekleme
        </span>
        {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </button>
      {open && (
        <div className="px-4 pb-4 pt-1 border-t border-line space-y-4">
          <ol className="text-13 text-muted list-decimal pl-5 space-y-0.5 pt-3">
            <li>
              Örnek Excel şablonunu indirin ve kitapları "Kitap Adı", "Yazar Adı", "Kitap Barkod Kodu", "Tür" ve "Raf Numarası" sütunlarına girin. Bütün
              sütunlar zorunludur; listede olmayan tür ve raflar otomatik eklenir.
            </li>
            <li>Dosyayı seçip "Önizle" butonuna basın. Hatalı satırlar listelenir, kayıt yapılmaz.</li>
            <li>Önizlemeyi kontrol edip "Geçerli Kitapları Ekle" butonuna basın.</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-secondary" onClick={() => download('/api/books/import/template').catch((e) => toast.error(e.message))}>
              <Download size={16} /> Örnek Şablonu İndir
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="file-input"
              onChange={(e) => {
                setFile(e.target.files?.[0] || null);
                setPreview(null);
                setResult(null);
                setError('');
              }}
            />
            <button className="btn-primary" disabled={!file || !!busy} onClick={doPreview}>
              {busy === 'preview' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} Önizle
            </button>
            {(file || preview || result) && (
              <button className="btn-secondary" onClick={reset}>
                <X size={16} /> Temizle
              </button>
            )}
          </div>

          {error && <Notice kind="error">{error}</Notice>}

          {preview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-13.5">
                <span>
                  Toplam satır: <b>{fmtNumber(preview.summary.total)}</b>
                </span>
                <span className="text-success">
                  Geçerli: <b>{fmtNumber(preview.summary.valid)}</b>
                </span>
                <span className={preview.summary.invalid ? 'text-danger' : 'text-muted'}>
                  Hatalı: <b>{fmtNumber(preview.summary.invalid)}</b>
                </span>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" className="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} />
                  Yalnızca hatalı satırları göster
                </label>
                <button className="btn-primary ml-auto" disabled={!preview.summary.valid || !!busy} onClick={doConfirm}>
                  {busy === 'confirm' ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                  Geçerli Kitapları Ekle ({fmtNumber(preview.summary.valid)})
                </button>
              </div>
              <TableWrap className="max-h-[60vh] overflow-y-auto">
                <table className="table">
                  <thead className="sticky top-0">
                    <tr>
                      <th>Excel Satırı</th>
                      <th>Kitap Adı</th>
                      <th>Yazar Adı</th>
                      <th>Barkod</th>
                      <th>Tür</th>
                      <th>Raf Numarası</th>
                      <th>Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={7} className="text-center text-muted py-6">
                          Gösterilecek satır yok.
                        </td>
                      </tr>
                    )}
                    {rows.slice(0, 1000).map((r) => (
                      <tr key={r.rowNumber} className={r.valid ? '' : 'row-error'}>
                        <td className="tabular-nums">{r.rowNumber}</td>
                        <td>{r.name || <span className="text-muted">—</span>}</td>
                        <td>{r.author || <span className="text-muted">—</span>}</td>
                        <td className="font-mono">{r.barcode || <span className="text-muted">—</span>}</td>
                        <td>{r.type || <span className="text-muted">—</span>}</td>
                        <td className="font-mono whitespace-nowrap">{r.shelfNumber || <span className="text-muted">—</span>}</td>
                        <td className={r.valid ? 'text-success' : 'text-danger'}>{r.valid ? 'Geçerli' : r.errors.join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              {rows.length > 1000 && <p className="text-12 text-muted">İlk 1000 satır gösteriliyor.</p>}
            </div>
          )}

          {result && (
            <Notice kind={result.skippedCount ? 'warning' : 'success'}>
              <div className="font-semibold">İşlem tamamlandı.</div>
              <div>
                Eklenen kitap: <b>{fmtNumber(result.inserted)}</b> · Atlanan satır: <b>{fmtNumber(result.skippedCount)}</b>
              </div>
              {result.skipped.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-13">
                  {result.skipped.slice(0, 20).map((s, i) => (
                    <li key={i}>
                      {s.name || '—'} ({s.barcode || 'barkod yok'}): {s.errors.join(', ')}
                    </li>
                  ))}
                </ul>
              )}
            </Notice>
          )}
        </div>
      )}
    </section>
  );
}
