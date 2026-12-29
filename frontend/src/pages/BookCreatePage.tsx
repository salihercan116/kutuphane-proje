import { useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eraser, Loader2, Save } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { fmtDateTime } from '../services/format';
import type { Book, BookDetail } from '../types';
import { BarcodeInput, type BarcodeInputHandle } from '../components/BarcodeInput';
import { categoryBody, CategorySelect, EMPTY_CATEGORY, useCategories } from '../components/CategorySelect';
import { BookStatusBadge, CategoryText, Field, Notice, PageHeader, ShelfText } from '../components/ui';
import { normalizeShelfInput, ShelfInput, useShelves } from '../components/ShelfInput';
import { useToast } from '../components/Toast';
import { playSound } from '../services/sound';
import { TableWrap } from '../components/TableWrap';

type Check = { kind: 'exists'; book: BookDetail } | { kind: 'free'; barcode: string } | null;

export default function BookCreatePage() {
  // Raf Yönetimi > "Bu Rafa Kitap Ekle": raf numarası önceden doldurulur (?raf=A1)
  const [searchParams] = useSearchParams();
  const presetShelf = normalizeShelfInput((searchParams.get('raf') || '').slice(0, 30));
  const [name, setName] = useState('');
  const [author, setAuthor] = useState('');
  const [barcode, setBarcode] = useState('');
  const [shelf, setShelf] = useState(presetShelf);
  const [category, setCategory] = useState(EMPTY_CATEGORY);
  const [series, setSeries] = useState(false);
  const [keepShelf, setKeepShelf] = useState(true);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<Check>(null);
  const [error, setError] = useState('');
  const [added, setAdded] = useState<Book[]>([]);
  const nameRef = useRef<HTMLInputElement>(null);
  const barcodeRef = useRef<BarcodeInputHandle>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const { shelves, reload: reloadShelves } = useShelves();
  const { categories } = useCategories();

  const clear = (keepBook = false, keepShelfValue = false) => {
    if (!keepBook) {
      setName('');
      setAuthor('');
      setCategory(EMPTY_CATEGORY);
    }
    if (!keepShelfValue) setShelf('');
    setBarcode('');
    setCheck(null);
    setError('');
    setTimeout(() => (keepBook ? barcodeRef.current?.focus() : nameRef.current?.focus()), 0);
  };

  /** Barkod okutulunca: sistemde kayıtlı mı kontrol et */
  const onScan = async (code: string) => {
    setError('');
    try {
      const book = await api.get<BookDetail>(`/api/books/barcode/${encodeURIComponent(code)}`);
      setCheck({ kind: 'exists', book });
      playSound('error');
      toast.warning(`"${code}" barkodu zaten kayıtlı: ${book.name}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setCheck({ kind: 'free', barcode: code });
        if (name.trim() && author.trim()) saveRef.current?.focus();
        else if (!name.trim()) nameRef.current?.focus();
      } else {
        toast.error((e as Error).message);
      }
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim() || !author.trim() || !barcode.trim()) {
      setError('Kitap adı, yazar adı ve kitap barkod kodu alanlarının tamamı zorunludur.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<{ book: Book; message: string }>('/api/books', {
        name,
        author,
        barcode: barcode.trim(),
        shelfNumber: shelf.trim() || null,
        ...categoryBody(category),
      });
      // Başarı sesi yalnızca kayıt veritabanına yazıldıktan sonra
      playSound('success');
      toast.success(`${res.message} (${res.book.name} – ${res.book.barcode})`);
      setAdded((l) => [res.book, ...l].slice(0, 20));
      if (res.book.shelfNumber && !shelves.some((s) => s.shelf === res.book.shelfNumber)) reloadShelves();
      clear(series, keepShelf);
    } catch (err) {
      setError((err as Error).message);
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="Kitap Gir" description="Kütüphaneye yeni kitap kaydedin. Barkod okuyucu ile okutabilir veya elle yazabilirsiniz." />
      {presetShelf && (
        <div className="mb-5 max-w-[calc(720px*var(--genislik))]">
          <Notice kind="info">
            Kitaplar <b className="font-mono">{presetShelf}</b> rafına eklenecek. "Son raf numarasını koru" seçeneği açık olduğu sürece raf numarası her kayıttan sonra korunur.
          </Notice>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,calc(720px*var(--genislik)))_1fr] gap-8">
        <form onSubmit={submit} className="space-y-5" noValidate>
          <Field label="Kitap Adı" htmlFor="name">
            <input ref={nameRef} id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={300} />
          </Field>
          <Field label="Yazar Adı" htmlFor="author">
            <input id="author" className="input" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={200} />
          </Field>
          <CategorySelect idPrefix="k" value={category} onChange={setCategory} categories={categories} />
          <Field
            label="Raf Numarası"
            htmlFor="shelf"
            optional
            hint={'Harf ve rakam kullanılabilir (ör. 1, A1, B-05, RAF-12). Boş bırakılırsa kitap "Raf Belirtilmemiş" olarak kaydedilir.'}
          >
            <ShelfInput id="shelf" value={shelf} onChange={setShelf} shelves={shelves} />
          </Field>
          <Field label="Kitap Barkod Kodu" htmlFor="barcode" hint="Barkod okutulduğunda sistemde kayıtlı olup olmadığı otomatik kontrol edilir.">
            <BarcodeInput
              ref={barcodeRef}
              id="barcode"
              value={barcode}
              onChange={(v) => {
                setBarcode(v);
                setCheck(null);
              }}
              onScan={onScan}
              globalCapture={false}
            />
          </Field>

          {check?.kind === 'exists' && (
            <Notice kind="warning">
              <div className="font-semibold mb-1">Bu barkod zaten kayıtlı. Aynı barkodla ikinci kitap kaydedilemez.</div>
              <div>
                {check.book.name} — {check.book.author} · <span className="font-mono">{check.book.barcode}</span>
                {check.book.isArchived ? ' · Arşivlenmiş kayıt' : ''}
              </div>
              {!check.book.isArchived && (
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <BookStatusBadge status={check.book.status} condition={check.book.condition} />
                  <span>
                    Raf: <ShelfText shelf={check.book.shelfNumber} />
                  </span>
                </div>
              )}
            </Notice>
          )}
          {check?.kind === 'free' && <Notice kind="success">"{check.barcode}" barkodu kullanılabilir. Kaydetmek için "Kitabı Kaydet" butonuna basın.</Notice>}
          {error && <Notice kind="error">{error}</Notice>}

          <label className="flex items-start gap-2.5 text-13.5 cursor-pointer select-none">
            <input type="checkbox" className="checkbox mt-0.5" checked={series} onChange={(e) => setSeries(e.target.checked)} />
            <span>
              <b>Seri kayıt</b> — Kaydettikten sonra kitap adı, yazar adı, kategori ve tür korunur, yalnızca barkod temizlenir. Aynı kitabın birden fazla nüshasını
              hızlıca kaydetmek için kullanın.
            </span>
          </label>
          <label className="flex items-start gap-2.5 text-13.5 cursor-pointer select-none">
            <input type="checkbox" className="checkbox mt-0.5" checked={keepShelf} onChange={(e) => setKeepShelf(e.target.checked)} />
            <span>
              <b>Son raf numarasını koru</b> — Kaydettikten sonra raf numarası temizlenmez. Aynı rafa ait kitapları art arda kaydederken kullanın.
            </span>
          </label>

          <div className="flex flex-wrap gap-2 pt-2">
            <button ref={saveRef} type="submit" className="btn-primary min-h-11 px-6" disabled={busy}>
              {busy ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} Kitabı Kaydet
            </button>
            <button type="button" className="btn-secondary min-h-11 px-5" onClick={() => clear(false)}>
              <Eraser size={18} /> Formu Temizle
            </button>
          </div>
        </form>

        <div>
          <h2 className="section-title mb-3">Bu oturumda kaydedilen kitaplar</h2>
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Kitap Adı</th>
                  <th>Yazar</th>
                  <th>Kategori / Tür</th>
                  <th>Barkod</th>
                  <th>Raf</th>
                  <th>Kayıt</th>
                </tr>
              </thead>
              <tbody>
                {added.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted py-8">
                      Henüz kitap kaydedilmedi.
                    </td>
                  </tr>
                )}
                {added.map((b) => (
                  <tr key={b.id}>
                    <td>{b.name}</td>
                    <td>{b.author}</td>
                    <td>
                      <CategoryText book={b} />
                    </td>
                    <td className="font-mono">{b.barcode}</td>
                    <td className="whitespace-nowrap">
                      <ShelfText shelf={b.shelfNumber} />
                    </td>
                    <td className="text-muted whitespace-nowrap">{fmtDateTime(b.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      </div>
    </div>
  );
}
