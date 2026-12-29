import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpFromLine, Eraser, Loader2, X } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { fmtDate } from '../services/format';
import type { BookDetail, Loan, Settings } from '../types';
import { BarcodeInput, type BarcodeInputHandle } from '../components/BarcodeInput';
import { BookStatusBadge, CONDITION_LABEL, Field, InfoGridInline, Notice, ShelfText } from '../components/ui';
import { InfoGrid, Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { playSound } from '../services/sound';
import { TableWrap } from '../components/TableWrap';

/** Tek işlemde verilebilecek en fazla kitap (sunucudaki sınırla aynı) */
const MAX_BOOKS = 30;

/** Enter tuşu formu göndermek yerine sonraki alana geçer */
const enterTo = (fn: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    fn();
  }
};

type LastBatch = { student: string; schoolNumber: string; loans: Loan[] };

/**
 * KİTAP ÖDÜNÇ VERME (tek veya çoklu) — Kitap Ödünç İşlemleri ekranının bir bölümü
 * Öğrenci bilgileri bir kez girilir; kitaplar art arda okutularak listeye eklenir.
 * "Kitapları Ver" onay penceresini açar; ödünç kayıtları yalnızca son onaydan sonra, tek işlemde oluşturulur.
 */
/** active: bu bölüm ekranda seçili mi (seçili değilken barkod okuyucuyu dinlemez) */
export function LoanCreatePanel({ active }: { active: boolean }) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [schoolNumber, setSchoolNumber] = useState('');
  const [barcode, setBarcode] = useState('');
  const [items, setItems] = useState<BookDetail[]>([]);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'warning' | 'error'; text: string } | null>(null);
  const [blocked, setBlocked] = useState<BookDetail | null>(null);
  const [error, setError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loanDays, setLoanDays] = useState<number | null>(null);
  const [last, setLast] = useState<LastBatch | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  const lastRef = useRef<HTMLInputElement>(null);
  const snRef = useRef<HTMLInputElement>(null);
  const barcodeRef = useRef<BarcodeInputHandle>(null);
  // Okutma sırasında güncel liste (art arda hızlı okutmalarda çift ekleme olmaması için)
  const itemsRef = useRef<BookDetail[]>([]);
  itemsRef.current = items;
  const pending = useRef(new Set<string>());
  const toast = useToast();

  useEffect(() => {
    api.get<Settings>('/api/settings').then((s) => setLoanDays(s.defaultLoanDays)).catch(() => undefined);
  }, []);

  // Bölüm açılınca yazmaya kalınan yerden devam edilir
  useEffect(() => {
    if (!active) return;
    if (firstRef.current?.value) barcodeRef.current?.focus();
    else firstRef.current?.focus();
  }, [active]);

  const dueText = (() => {
    if (!loanDays) return '—';
    const d = new Date();
    d.setDate(d.getDate() + loanDays);
    return fmtDate(d.toISOString());
  })();
  const todayText = fmtDate(new Date().toISOString());

  const warn = (text: string, kind: 'warning' | 'error' = 'warning') => {
    setNotice({ kind, text });
    playSound('error');
    toast.warning(text);
  };

  /** Barkod okutulunca kitabı bulur, denetler ve verilecek kitaplar listesine ekler (ödünç kaydı oluşturmaz) */
  const scan = async (raw: string) => {
    const code = raw.trim();
    setBarcode('');
    setError('');
    setBlocked(null);
    if (!code) return;
    if (itemsRef.current.some((b) => b.barcode === code) || pending.current.has(code)) {
      warn(`"${code}" barkodlu kitap listede zaten var. Aynı kitap iki kez eklenemez.`);
      return;
    }
    if (itemsRef.current.length >= MAX_BOOKS) {
      warn(`Tek işlemde en fazla ${MAX_BOOKS} kitap verilebilir.`);
      return;
    }
    pending.current.add(code);
    setLookupBusy(true);
    try {
      const b = await api.get<BookDetail>(`/api/books/barcode/${encodeURIComponent(code)}`);
      if (b.condition !== 'GOOD') {
        setBlocked(b);
        warn(`"${b.name}" kitabı ${CONDITION_LABEL[b.condition].toLocaleLowerCase('tr-TR')} olarak işaretlenmiş; ödünç verilemez.`, 'error');
        return;
      }
      if (b.status !== 'AVAILABLE') {
        setBlocked(b);
        warn(`"${b.name}" kitabı şu anda başka bir öğrencide; listeye eklenemez.`, 'error');
        return;
      }
      if (itemsRef.current.some((x) => x.id === b.id)) {
        warn(`"${b.name}" kitabı listede zaten var.`);
        return;
      }
      setNotice(null);
      setItems((l) => [...l, b]);
    } catch (e) {
      // Sunucunun açıklaması gösterilir (bulunamadı / Geri Dönüşüm Kutusunda)
      const msg = e instanceof ApiError && e.status === 404 ? e.message || `"${code}" barkodlu kitap bulunamadı.` : (e as Error).message;
      warn(msg);
    } finally {
      pending.current.delete(code);
      setLookupBusy(false);
      barcodeRef.current?.focus();
    }
  };

  const remove = (id: number) => {
    setItems((l) => l.filter((b) => b.id !== id));
    barcodeRef.current?.focus();
  };

  const clear = () => {
    setFirstName('');
    setLastName('');
    setSchoolNumber('');
    setBarcode('');
    setItems([]);
    setNotice(null);
    setBlocked(null);
    setError('');
    setConfirmError('');
    setTimeout(() => firstRef.current?.focus(), 0);
  };

  const openConfirm = () => {
    setError('');
    if (!firstName.trim() || !lastName.trim() || !schoolNumber.trim()) {
      setError('Öğrenci adı, soyadı ve okul numarası zorunludur.');
      if (!firstName.trim()) firstRef.current?.focus();
      else if (!lastName.trim()) lastRef.current?.focus();
      else snRef.current?.focus();
      return;
    }
    if (!items.length) {
      setError('Lütfen verilecek en az bir kitabın barkodunu okutun.');
      barcodeRef.current?.focus();
      return;
    }
    setConfirmError('');
    setConfirmOpen(true);
  };

  /** Son onay: sunucu tüm kitapları yeniden denetler ve kayıtları tek işlemde oluşturur */
  const confirm = async () => {
    setBusy(true);
    setConfirmError('');
    try {
      const r = await api.post<{ loans: Loan[]; message: string }>('/api/loans/bulk', {
        studentFirstName: firstName,
        studentLastName: lastName,
        studentSchoolNumber: schoolNumber,
        barcodes: items.map((b) => b.barcode),
      });
      playSound('success');
      toast.success(`${r.message} İade tarihi: ${fmtDate(r.loans[0]?.dueDate)}`);
      setLast({ student: `${firstName.trim()} ${lastName.trim()}`, schoolNumber: schoolNumber.trim(), loans: r.loans });
      setConfirmOpen(false);
      clear();
    } catch (err) {
      // Hiçbir kayıt oluşturulmadı; liste korunur, sorunlu kitap çıkarılıp tekrar denenebilir
      setConfirmError(`${(err as Error).message} Hiçbir kitap verilmedi.`);
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const student = `${firstName.trim()} ${lastName.trim()}`.trim();

  return (
    <div>
      <p className="text-muted text-13.5 mb-5">
        Öğrenci bilgilerini bir kez yazın, verilecek kitapların barkodlarını art arda okutun.{loanDays ? ` İade süresi: ${loanDays} gün.` : ''}
      </p>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_calc(340px*var(--genislik))] gap-8">
        <div className="space-y-5 min-w-0">
          <section className="space-y-4">
            <h2 className="section-title">Öğrenci Bilgileri</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Öğrenci Adı" htmlFor="fn">
                <input ref={firstRef} id="fn" className="input" onKeyDown={enterTo(() => lastRef.current?.focus())} value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={100} autoComplete="off" />
              </Field>
              <Field label="Öğrenci Soyadı" htmlFor="ln">
                <input ref={lastRef} id="ln" className="input" onKeyDown={enterTo(() => snRef.current?.focus())} value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={100} autoComplete="off" />
              </Field>
              <Field label="Okul Numarası" htmlFor="sn">
                <input ref={snRef} id="sn" className="input" onKeyDown={enterTo(() => barcodeRef.current?.focus())} value={schoolNumber} onChange={(e) => setSchoolNumber(e.target.value)} maxLength={30} autoComplete="off" />
              </Field>
            </div>
          </section>

          <section className="space-y-3">
            <Field
              label="Kitap Barkod Kodu"
              htmlFor="bc"
              hint="Her okutmada kitap listeye eklenir ve alan temizlenir. Barkodu elle yazıp Enter tuşuna da basabilirsiniz."
            >
              <BarcodeInput ref={barcodeRef} id="bc" value={barcode} onChange={setBarcode} onScan={scan} globalCapture={active} placeholder="Kitap barkodunu okutun (art arda okutabilirsiniz)" />
            </Field>
            {lookupBusy && (
              <div className="flex items-center gap-2 text-13 text-muted">
                <Loader2 size={15} className="animate-spin" /> Kitap aranıyor...
              </div>
            )}
            {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}
            {blocked && blocked.status !== 'AVAILABLE' && blocked.activeLoan && blocked.condition === 'GOOD' && (
              <Notice kind="info">
                Bu kitap şu anda <b>{blocked.activeLoan.studentFirstName} {blocked.activeLoan.studentLastName}</b> ({blocked.activeLoan.studentSchoolNumber}) adlı
                öğrencide. Planlanan iade: {fmtDate(blocked.activeLoan.dueDate)}.
              </Notice>
            )}
          </section>

          <section>
            <div className="flex flex-wrap items-end justify-between gap-2 mb-2">
              <h2 className="section-title">Verilecek Kitaplar</h2>
              <span className="text-13 text-muted">
                En fazla {MAX_BOOKS} kitap · {items.length} kitap eklendi
              </span>
            </div>
            <TableWrap>
              <table className="table" id="verilecek-kitaplar">
                <thead>
                  <tr>
                    <th>Sıra No</th>
                    <th>Kitap Adı</th>
                    <th>Yazar Adı</th>
                    <th>Barkod Kodu</th>
                    <th>Raf Numarası</th>
                    <th>Kitap Durumu</th>
                    <th className="text-right">İşlemler</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center text-muted py-8">
                        Henüz kitap eklenmedi. Verilecek kitapların barkodlarını okutun.
                      </td>
                    </tr>
                  )}
                  {items.map((b, i) => (
                    <tr key={b.id}>
                      <td className="tabular-nums text-muted">{i + 1}</td>
                      <td className="font-medium">{b.name}</td>
                      <td>{b.author}</td>
                      <td className="font-mono">{b.barcode}</td>
                      <td className="whitespace-nowrap">
                        <ShelfText shelf={b.shelfNumber} />
                      </td>
                      <td>
                        <BookStatusBadge status={b.status} condition={b.condition} />
                      </td>
                      <td className="text-right">
                        <button type="button" className="btn-secondary btn-sm" onClick={() => remove(b.id)} title="Listeden çıkar" aria-label={`${b.name} kitabını listeden çıkar`}>
                          <X size={15} /> Çıkar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </section>

          <section className="border border-line rounded p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-13.5" aria-label="İşlem özeti">
            <div className="min-w-0">
              <div className="text-12 text-muted">Öğrenci</div>
              <div className="font-semibold break-words">{student || '—'}</div>
            </div>
            <div className="min-w-0">
              <div className="text-12 text-muted">Okul Numarası</div>
              <div className="font-semibold break-words">{schoolNumber.trim() || '—'}</div>
            </div>
            <div>
              <div className="text-12 text-muted">Verilecek Kitap Sayısı</div>
              <div className="font-semibold tabular-nums" data-testid="kitap-sayisi">
                {items.length}
              </div>
            </div>
          </section>

          {error && <Notice kind="error">{error}</Notice>}

          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary min-h-11 px-6" onClick={openConfirm} disabled={busy || lookupBusy}>
              <ArrowUpFromLine size={18} /> Kitapları Ver
            </button>
            <button type="button" className="btn-secondary min-h-11 px-5" onClick={clear}>
              <Eraser size={18} /> Formu Temizle
            </button>
          </div>
        </div>

        <div className="min-w-0">
          <h2 className="section-title mb-3">Son yapılan işlem</h2>
          {last ? (
            <div className="space-y-3">
              <InfoGridInline
                rows={[
                  ['Öğrenci', last.student],
                  ['Okul Numarası', last.schoolNumber],
                  ['Verilen Kitap', `${last.loans.length} kitap`],
                  ['Verilme Tarihi', fmtDate(last.loans[0]?.loanDate)],
                  ['Planlanan İade', fmtDate(last.loans[0]?.dueDate)],
                ]}
              />
              <ul className="border border-line rounded divide-y divide-line text-13">
                {last.loans.map((l) => (
                  <li key={l.id} className="px-3 py-2 flex flex-wrap gap-x-2">
                    <span className="font-medium break-words min-w-0">{l.book.name}</span>
                    <span className="font-mono text-muted">{l.book.barcode}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-muted text-13.5">Bu oturumda henüz kitap verilmedi.</p>
          )}
        </div>
      </div>

      <Modal
        open={confirmOpen}
        title="Kitap Verme Onayı"
        width="lg"
        closeDisabled={busy}
        onClose={() => setConfirmOpen(false)}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Vazgeç
            </button>
            <button className="btn-primary" onClick={confirm} disabled={busy} autoFocus>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowUpFromLine size={16} />} Kitapları Ver
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <InfoGrid
            rows={[
              ['Öğrenci Adı Soyadı', student],
              ['Okul Numarası', schoolNumber.trim()],
              ['Toplam Kitap', `${items.length} kitap`],
              ['Verilme Tarihi', todayText],
              ['Planlanan İade Tarihi', dueText],
            ]}
          />
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Sıra No</th>
                  <th>Kitap Adı</th>
                  <th>Yazar Adı</th>
                  <th>Barkod Kodu</th>
                  <th>Raf</th>
                </tr>
              </thead>
              <tbody>
                {items.map((b, i) => (
                  <tr key={b.id}>
                    <td className="tabular-nums text-muted">{i + 1}</td>
                    <td className="font-medium">{b.name}</td>
                    <td>{b.author}</td>
                    <td className="font-mono">{b.barcode}</td>
                    <td className="whitespace-nowrap">
                      <ShelfText shelf={b.shelfNumber} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <p className="text-13 text-muted">
            Onayladığınızda kitapların durumu sunucuda yeniden denetlenir. Kitaplardan biri verilemezse işlem tamamen iptal edilir ve hiçbir kayıt oluşturulmaz.
          </p>
          {confirmError && <Notice kind="error">{confirmError}</Notice>}
        </div>
      </Modal>
    </div>
  );
}
