import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownToLine, Eraser, Library, Loader2, Search } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { fmtDate, fmtDateTime } from '../services/format';
import type { Loan } from '../types';
import { BarcodeInput, type BarcodeInputHandle } from '../components/BarcodeInput';
import { Modal } from '../components/Modal';
import { CONDITION_LABEL, Field, LoanStatusBadge, Notice, SHELF_NONE_LABEL, ShelfText } from '../components/ui';
import { useToast } from '../components/Toast';
import { playSound } from '../services/sound';
import { TableWrap } from '../components/TableWrap';

/**
 * KİTAP İADE ALMA — Kitap Ödünç İşlemleri ekranının bir bölümü. İki aşamalı iade:
 *  1) Barkod yazılır/okutulur, "İade Al" (veya Enter / barkod okuyucu) yalnızca aktif ödünç kaydını bulur
 *     ve "Kitap İade Onayı" penceresini açar. Veritabanında değişiklik yapılmaz.
 *  2) Penceredeki "İade Al" ile gerçek iade yapılır; sunucu kaydı yeniden doğrular.
 */
/** active: bu bölüm ekranda seçili mi (seçili değilken barkod okuyucuyu dinlemez) */
export function ReturnPanel({ active }: { active: boolean }) {
  const [barcode, setBarcode] = useState('');
  const [warning, setWarning] = useState('');
  const [looking, setLooking] = useState(false);
  /** Onay penceresinde gösterilen aktif ödünç kaydı (null: pencere kapalı) */
  const [pending, setPending] = useState<Loan | null>(null);
  const [returning, setReturning] = useState(false);
  const [modalError, setModalError] = useState('');
  const [done, setDone] = useState<Loan[]>([]);
  /** Son iade alınan kitap: hangi rafa yerleştirileceği belirgin gösterilir */
  const [placed, setPlaced] = useState<Loan | null>(null);
  const barcodeRef = useRef<BarcodeInputHandle>(null);
  // State güncellenmeden gelen art arda tıklamalara karşı anlık kilitler
  const lookingRef = useRef(false);
  const returningRef = useRef(false);
  const toast = useToast();

  const focusBarcode = () => setTimeout(() => barcodeRef.current?.focus(), 0);

  // Bölüm açılınca doğrudan barkod okutulabilir
  useEffect(() => {
    if (active) barcodeRef.current?.focus();
  }, [active]);

  /** 1. aşama: aktif ödünç kaydını bul ve onay penceresini aç (iade yapmaz) */
  const lookup = async (raw: string) => {
    const code = raw.trim();
    if (!code) {
      setWarning('Lütfen kitabın barkod kodunu yazın veya okutun.');
      focusBarcode();
      return;
    }
    if (lookingRef.current || pending) return;
    lookingRef.current = true;
    setLooking(true);
    setWarning('');
    try {
      const l = await api.get<Loan>(`/api/loans/barcode/${encodeURIComponent(code)}`);
      setModalError('');
      setPending(l);
    } catch (e) {
      const msg = e instanceof ApiError && e.status === 404 ? e.message || `"${code}" barkodlu kitap bulunamadı.` : (e as Error).message;
      setWarning(msg);
      playSound('error');
      toast.warning(msg);
      focusBarcode();
    } finally {
      lookingRef.current = false;
      setLooking(false);
    }
  };

  /** Vazgeç / X / Escape: hiçbir değişiklik yapılmaz */
  const closeModal = () => {
    if (returningRef.current) return;
    setPending(null);
    setModalError('');
    focusBarcode();
  };

  /** 2. aşama: gerçek iade */
  const confirmReturn = async () => {
    if (!pending || returningRef.current) return;
    returningRef.current = true;
    setReturning(true);
    setModalError('');
    try {
      const r = await api.post<{ loan: Loan; message: string }>('/api/loans/return', { loanId: pending.id, barcode: pending.book.barcode });
      // Başarı sesi onay penceresi açılınca değil, iade veritabanına işlendikten sonra
      playSound('success');
      toast.success(r.message);
      setDone((l) => [r.loan, ...l].slice(0, 20));
      setPlaced(r.loan);
      setPending(null);
      setBarcode('');
      setWarning('');
      focusBarcode();
    } catch (e) {
      // Pencere açık kalır; kullanıcı hatayı görür
      setModalError((e as Error).message);
      toast.error((e as Error).message);
    } finally {
      returningRef.current = false;
      setReturning(false);
    }
  };

  const clear = () => {
    setBarcode('');
    setWarning('');
    setPlaced(null);
    focusBarcode();
  };

  return (
    <div>
      <p className="text-muted text-13.5 mb-5">
        İade edilen kitabın barkodunu yazın veya okutun. Bilgileri onay penceresinde kontrol edip iade işlemini tamamlayın.
      </p>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,calc(720px*var(--genislik)))_1fr] gap-8">
        <div className="space-y-5">
          <Field
            label="Kitap Barkod Kodu"
            htmlFor="rb"
            hint="Barkodu yazıp İade Al butonuna basın veya barkod okuyucuyla okutun. Kitap, onay penceresindeki İade Al butonuna basılmadan iade alınmaz."
          >
            <BarcodeInput
              ref={barcodeRef}
              id="rb"
              value={barcode}
              onChange={(v) => {
                setBarcode(v);
                setWarning('');
              }}
              onScan={lookup}
              placeholder="Barkodu okutun veya yazın"
              globalCapture={active}
              // Onay penceresi açıkken okutulan barkodlar alana yazılmaz ve yeni arama başlatmaz
              disabled={!!pending}
            />
          </Field>

          <div className="flex flex-wrap gap-2">
            <button className="btn-primary min-h-11 px-6" onClick={() => lookup(barcode)} disabled={looking || !!pending}>
              {looking ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />} İade Al
            </button>
            <button className="btn-secondary min-h-11 px-5" onClick={clear} disabled={looking}>
              <Eraser size={18} /> Temizle
            </button>
          </div>

          {warning && <Notice kind="warning">{warning}</Notice>}

          {placed && <ShelfCallout loan={placed} title="İade alındı — kitabı bu rafa yerleştirin" />}
        </div>

        <div>
          <h2 className="section-title mb-3">Bu oturumda iade alınanlar</h2>
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Kitap</th>
                  <th>Öğrenci</th>
                  <th>Raf</th>
                  <th>İade</th>
                  <th>Durum</th>
                </tr>
              </thead>
              <tbody>
                {done.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center text-muted py-8">
                      Henüz iade alınmadı.
                    </td>
                  </tr>
                )}
                {done.map((l) => (
                  <tr key={l.id}>
                    <td>
                      {l.book.name}
                      <div className="text-12 text-muted font-mono">{l.book.barcode}</div>
                    </td>
                    <td>
                      {l.studentFirstName} {l.studentLastName}
                      <div className="text-12 text-muted">{l.studentSchoolNumber}</div>
                    </td>
                    <td className="whitespace-nowrap">
                      <ShelfText shelf={l.book.shelfNumber} />
                    </td>
                    <td className="whitespace-nowrap text-muted">{fmtDateTime(l.returnDate)}</td>
                    <td>
                      <LoanStatusBadge status="RETURNED" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      </div>

      <Modal
        open={active && !!pending}
        title="Kitap İade Onayı"
        onClose={closeModal}
        closeDisabled={returning}
        width="confirm"
        footer={
          <>
            <button className="btn-secondary" onClick={closeModal} disabled={returning}>
              Vazgeç
            </button>
            <button className="btn-primary min-w-[calc(120px*var(--genislik))]" onClick={confirmReturn} disabled={returning}>
              {returning ? <Loader2 size={16} className="animate-spin" /> : <ArrowDownToLine size={16} />}
              {returning ? 'İade alınıyor...' : 'İade Al'}
            </button>
          </>
        }
      >
        {pending && <ReturnDetails loan={pending} error={modalError} />}
      </Modal>
    </div>
  );
}

/** Onay penceresinin içeriği: kitap, öğrenci ve ödünç bilgileri ince çizgilerle ayrılır */
function ReturnDetails({ loan, error }: { loan: Loan; error: string }) {
  const shelf = loan.book.shelfNumber;
  const late = loan.overdueDays > 0;
  return (
    <div className="text-13.5">
      {error && (
        <div className="mb-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      <Section title="Kitap Bilgileri" first>
        <Row label="Kitap Adı">{loan.book.name}</Row>
        <Row label="Yazar Adı">{loan.book.author}</Row>
        <Row label="Kitap Barkod Kodu">
          <span className="font-mono">{loan.book.barcode}</span>
        </Row>
        <div className="mt-2 flex items-center justify-between gap-3 border border-ink rounded px-3 py-2">
          <span className="text-12 font-semibold uppercase tracking-wide text-muted">Raf Numarası</span>
          {shelf ? (
            <span className="text-24 leading-tight font-bold font-mono break-all text-right">{shelf}</span>
          ) : (
            <span className="text-15 font-semibold">{SHELF_NONE_LABEL}</span>
          )}
        </div>
        {loan.book.condition !== 'GOOD' && (
          <p className="text-12 text-muted mt-1.5">
            Bu kitap "{CONDITION_LABEL[loan.book.condition]}" olarak işaretli. İade bu durumu değiştirmez.
          </p>
        )}
      </Section>

      <Section title="Öğrenci Bilgileri">
        <Row label="Öğrenci Adı">{loan.studentFirstName}</Row>
        <Row label="Öğrenci Soyadı">{loan.studentLastName}</Row>
        <Row label="Okul Numarası">{loan.studentSchoolNumber}</Row>
      </Section>

      <Section title="Ödünç Bilgileri">
        <Row label="Verilme Tarihi">{fmtDate(loan.loanDate)}</Row>
        <Row label="Planlanan İade Tarihi">{fmtDate(loan.dueDate)}</Row>
        <Row label="Gecikme Durumu">{late ? <span className="font-semibold text-danger">Gecikmiş</span> : 'Gecikme yok'}</Row>
        {late && (
          <Row label="Gecikme Gün Sayısı">
            <span className="font-semibold text-danger">{loan.overdueDays} gün</span>
          </Row>
        )}
      </Section>
    </div>
  );
}

function Section({ title, first, children }: { title: string; first?: boolean; children: ReactNode }) {
  return (
    <section className={first ? 'pb-3' : 'border-t border-line py-3'}>
      <h3 className="text-12 font-semibold uppercase tracking-wide text-muted mb-1.5">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,calc(150px*var(--genislik)))_minmax(0,1fr)] gap-3 py-0.5">
      <span className="text-muted">{label}</span>
      <span className="break-words">{children}</span>
    </div>
  );
}

/** İade edilen kitabın rafı: büyük ve belirgin */
function ShelfCallout({ loan, title }: { loan: Loan; title: string }) {
  const shelf = loan.book.shelfNumber;
  return (
    <div className="border-2 border-ink rounded p-4 flex items-center gap-4" role="status" aria-live="polite">
      <Library size={36} className="shrink-0" />
      <div className="min-w-0">
        <div className="text-13 font-semibold uppercase tracking-wide text-muted">{title}</div>
        {shelf ? (
          <div className="text-34 leading-tight font-bold font-mono break-all">{shelf}</div>
        ) : (
          <div className="text-22 leading-tight font-semibold">{SHELF_NONE_LABEL}</div>
        )}
        <div className="text-13.5 truncate">
          {loan.book.name} — <span className="font-mono">{loan.book.barcode}</span>
        </div>
        {loan.book.condition !== 'GOOD' && (
          <div className="text-13 mt-1 text-muted">
            Not: Bu kitap "{CONDITION_LABEL[loan.book.condition]}" olarak işaretli. Durumu Kitapları Görüntüle ekranından güncellenebilir.
          </div>
        )}
      </div>
    </div>
  );
}
