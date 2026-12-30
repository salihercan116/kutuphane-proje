import type { SchoolYearReport } from '../types';
import { fmtNumber } from '../services/format';
import { TableWrap } from './TableWrap';

/**
 * Kütüphane Faaliyet Raporu görünümü (ekran ve yazdırma ortak).
 * Grafikler sade, tek renkli (yazı rengi) ve animasyonsuzdur; yazdırmada siyah-beyaz basılır.
 */

const shortMonth = (label: string) => label.replace(/^(\S{3})\S*\s(\d{2})(\d{2})$/, '$1 $3');

/** Dikey çubuk grafik */
export function BarChart({ title, labels, values }: { title: string; labels: string[]; values: number[] }) {
  const W = 640;
  const H = 210;
  const left = 34;
  const bottom = 34;
  const top = 14;
  const chartW = W - left - 6;
  const chartH = H - bottom - top;
  const max = Math.max(1, ...values);
  const step = Math.max(1, Math.ceil(max / 4));
  const scaleTop = step * 4;
  const slot = chartW / Math.max(1, values.length);
  const bw = Math.min(30, slot * 0.6);
  return (
    <figure className="sy-chart">
      <figcaption className="font-semibold text-13 mb-1">{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="w-full h-auto" style={{ maxHeight: 'calc(260px * var(--genislik))' }}>
        {[0, 1, 2, 3, 4].map((i) => {
          const y = top + chartH - (chartH * i) / 4;
          return (
            <g key={i}>
              <line x1={left} x2={W - 6} y1={y} y2={y} stroke="currentColor" strokeOpacity={i === 0 ? 1 : 0.25} strokeWidth={i === 0 ? 1 : 0.6} />
              <text x={left - 5} y={y + 3.5} textAnchor="end" fontSize="10" fill="currentColor">
                {step * i}
              </text>
            </g>
          );
        })}
        {values.map((v, i) => {
          const h = (v / scaleTop) * chartH;
          const x = left + slot * i + (slot - bw) / 2;
          return (
            <g key={i}>
              {h > 0 && <rect x={x} y={top + chartH - h} width={bw} height={h} fill="currentColor" />}
              {v > 0 && (
                <text x={x + bw / 2} y={top + chartH - h - 3} textAnchor="middle" fontSize="10" fill="currentColor">
                  {v}
                </text>
              )}
              <text x={left + slot * i + slot / 2} y={H - bottom + 14} textAnchor="middle" fontSize={values.length > 14 ? 7.5 : 9.5} fill="currentColor">
                {shortMonth(labels[i])}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

/** Yatay çubuk grafik (en çok ödünç alınan kitaplar) */
export function HBarChart({ title, labels, values }: { title: string; labels: string[]; values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <figure className="sy-chart">
      <figcaption className="font-semibold text-13 mb-2">{title}</figcaption>
      {values.length === 0 ? (
        <p className="text-13 opacity-70">Bu dönemde ödünç işlemi yapılmadı.</p>
      ) : (
        <div className="space-y-1.5">
          {values.map((v, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,42%)_1fr] gap-2 items-center text-12">
              <div className="truncate" title={labels[i]}>
                {labels[i]}
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="h-3 sy-bar" style={{ width: `${Math.max(1, (v / max) * 85)}%`, background: 'currentColor' }} />
                <span className="tabular-nums">{v}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </figure>
  );
}

export function summaryItems(r: SchoolYearReport): [string, number | null, string][] {
  const s = r.summary!;
  return [
    ['Toplam Kitap', s.totalBooks, `${r.period.referenceText} itibarıyla`],
    ['Toplam Üye (Öğrenci)', s.totalMembers, 'En az bir kez kitap alan'],
    ['Eklenen Kitap', s.addedBooks, 'Dönem içinde sisteme kaydedilen'],
    ['Ödünç Verilen', s.loans, 'Ödünç verme işlemi'],
    ['İade Alınan', s.returns, 'İade alma işlemi'],
    [r.period.ongoing ? 'Bugün Öğrencide' : 'Yıl Sonunda Öğrencide', s.inHandsAtEnd, `${r.period.referenceText} itibarıyla iade edilmemiş`],
    ['Geciken', s.overdue, 'Geç iade edilen / süresi geçen'],
    ['Farklı Öğrenci', s.distinctStudents, 'Okul numarasına göre'],
    ['Kitap Sayımı', s.inventoryCounts, s.completedCounts == null ? '' : `${s.completedCounts} tamamlandı`],
    ['Hasarlı İşaretlenen', s.damagedMarked, 'Dönem içinde'],
    ['Kayıp İşaretlenen', s.lostMarked, 'Dönem içinde'],
  ];
}

/** Rapor gövdesi: özet, grafikler ve tablolar */
export function SchoolYearBody({ r, print }: { r: SchoolYearReport; print?: boolean }) {
  const tableCls = print ? 'print-table' : 'table';
  const wrap = (t: JSX.Element) => (print ? t : <TableWrap>{t}</TableWrap>);
  if (!r.available) {
    return <p className={print ? '' : 'text-13.5'}>{r.unavailableReason}</p>;
  }
  return (
    <div className="space-y-6">
      <section>
        <h3 className={print ? 'sy-h' : 'section-title mb-3'}>Genel Değerlendirme</h3>
        <div className={print ? 'grid gap-2 grid-cols-3' : 'flex flex-wrap gap-2'}>
          {summaryItems(r).map(([k, v, d]) => (
            <div key={k} className={print ? 'sy-box' : 'grow basis-[calc(9.5rem*var(--genislik))] border border-line rounded p-3 bg-card'} data-gosterge={k}>
              <div className={print ? 'text-[9pt]' : 'text-12 text-muted'}>{k}</div>
              <div className={print ? 'text-[15pt] font-bold' : 'text-22 font-semibold tabular-nums'}>{v == null ? 'Hesaplanamadı' : fmtNumber(v)}</div>
              {d && <div className={print ? 'text-[8pt]' : 'text-11.5 text-muted'}>{d}</div>}
            </div>
          ))}
        </div>
        {r.busiestMonths.length > 0 && (
          <p className={print ? 'mt-2 text-[9.5pt]' : 'mt-3 text-13.5'}>
            <b>En yoğun aylar:</b> {r.busiestMonths.map((m) => `${m.label} (${m.loans} ödünç)`).join(', ')}
          </p>
        )}
      </section>

      <section className={`grid gap-6 ${print ? 'grid-cols-1' : 'grid-cols-1 xl:grid-cols-2'}`}>
        <BarChart title="Aylık Ödünç Verilen Kitap Sayısı" labels={r.monthly.map((m) => m.label)} values={r.monthly.map((m) => m.loans)} />
        <BarChart title="Aylık İade Alınan Kitap Sayısı" labels={r.monthly.map((m) => m.label)} values={r.monthly.map((m) => m.returns)} />
        <HBarChart title="En Çok Ödünç Alınan 10 Kitap" labels={r.topBooks.map((b) => `${b.rank}. ${b.name}`)} values={r.topBooks.map((b) => b.count)} />
        <HBarChart title="Türlere Göre Ödünç Dağılımı" labels={r.types.map((t) => t.name)} values={r.types.map((t) => t.count)} />
        <BarChart title="Aylık Eklenen Kitap Sayısı" labels={r.monthly.map((m) => m.label)} values={r.monthly.map((m) => m.added)} />
      </section>

      <section>
        <h3 className={print ? 'sy-h' : 'section-title mb-3'}>Aylık Dağılım</h3>
        {wrap(
          <table className={tableCls}>
            <thead>
              <tr>
                <th>Ay</th>
                <th className="text-right">Ödünç Verilen</th>
                <th className="text-right">İade Alınan</th>
                <th className="text-right">Eklenen Kitap</th>
              </tr>
            </thead>
            <tbody>
              {r.monthly.map((m) => (
                <tr key={m.key}>
                  <td>{m.label}</td>
                  <td className="text-right tabular-nums">{m.loans}</td>
                  <td className="text-right tabular-nums">{m.returns}</td>
                  <td className="text-right tabular-nums">{m.added}</td>
                </tr>
              ))}
            </tbody>
          </table>,
        )}
      </section>

      <section>
        <h3 className={print ? 'sy-h' : 'section-title mb-3'}>En Çok Ödünç Alınan 10 Kitap</h3>
        {wrap(
          <table className={tableCls}>
            <thead>
              <tr>
                <th>Sıra</th>
                <th>Kitap Adı</th>
                <th>Yazar Adı</th>
                <th className="text-right">Ödünç Sayısı</th>
              </tr>
            </thead>
            <tbody>
              {r.topBooks.length === 0 && (
                <tr>
                  <td colSpan={4} className="text-center">
                    Bu dönemde ödünç işlemi yapılmadı.
                  </td>
                </tr>
              )}
              {r.topBooks.map((b) => (
                <tr key={b.rank}>
                  <td className="tabular-nums">{b.rank}</td>
                  <td>{b.name}</td>
                  <td>{b.author}</td>
                  <td className="text-right tabular-nums">{b.count}</td>
                </tr>
              ))}
            </tbody>
          </table>,
        )}
      </section>

      {r.topReaders.length > 0 && (
        <section>
          <h3 className={print ? 'sy-h' : 'section-title mb-3'}>En Aktif 10 Okuyucu</h3>
          {wrap(
            <table className={tableCls}>
              <thead>
                <tr>
                  <th>Sıra</th>
                  <th>Öğrenci</th>
                  <th>Okul No</th>
                  <th className="text-right">Ödünç Sayısı</th>
                </tr>
              </thead>
              <tbody>
                {r.topReaders.map((x) => (
                  <tr key={x.rank}>
                    <td className="tabular-nums">{x.rank}</td>
                    <td>{x.name}</td>
                    <td className="tabular-nums">{x.schoolNo}</td>
                    <td className="text-right tabular-nums">{x.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>,
          )}
        </section>
      )}

      {r.summary?.inventoryCounts != null && (
        <section>
          <h3 className={print ? 'sy-h' : 'section-title mb-3'}>Kitap Sayımları</h3>
          {wrap(
            <table className={tableCls}>
              <thead>
                <tr>
                  <th>Tarih</th>
                  <th>Kapsam</th>
                  <th>Durum</th>
                  <th className="text-right">Beklenen</th>
                  <th className="text-right">Bulunan</th>
                  <th className="text-right">Bulunamayan</th>
                </tr>
              </thead>
              <tbody>
                {r.counts.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center">
                      Bu dönemde kitap sayımı yapılmadı.
                    </td>
                  </tr>
                )}
                {r.counts.map((c, i) => (
                  <tr key={i}>
                    <td>{c.date}</td>
                    <td>{c.scope}</td>
                    <td>{c.status}</td>
                    <td className="text-right tabular-nums">{c.expected}</td>
                    <td className="text-right tabular-nums">{c.found ?? '—'}</td>
                    <td className="text-right tabular-nums">{c.missing ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>,
          )}
        </section>
      )}
    </div>
  );
}

/** Dönem parametreleri (adres çubuğu ve API için) */
export function periodParams(p: { year?: number | null; from?: string; to?: string }): Record<string, string> {
  return p.year ? { year: String(p.year) } : { from: p.from || '', to: p.to || '' };
}
