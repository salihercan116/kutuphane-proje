import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Kayıtların yarısından çoğu bu kadar satıra bölünüyorsa tablo sığsa bile okunaksız daralmış sayılır */
const MAX_LINES = 6;

/**
 * Tablo çerçevesi. Yatay kaydırma çıkmaması için sırayla denenir (görünüm: index.css):
 *   1. normal tablo
 *   2. data-dar: sıkı tablo (dar boşluk, yalnız simgeli düğmeler, alt satıra geçen etiketler)
 *   3. data-kart: her satır "Başlık: değer" çiftlerinden oluşan bir kutu
 * Karar sabit bir ekran genişliğine değil ölçüme dayanır; yazı ölçeği değişse de çalışır.
 */
export function TableWrap({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const wrap = ref.current;
    if (!wrap) return;
    let width = 0;

    const update = () => {
      const table = wrap.querySelector('table');
      // Gizli sekmede genişlik 0'dır; sıfırlanır ki sekme yeniden açılınca tablo baştan ölçülsün
      width = wrap.clientWidth;
      if (!table || !width) return;
      const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
      for (const row of table.tBodies[0]?.rows ?? []) {
        [...row.cells].forEach((cell, i) => {
          // Düğme sütunu ve birleşik hücreler başlıksız gösterilir
          if (cell.colSpan === 1 && heads[i] && !cell.querySelector('button, a.btn, input')) cell.dataset.baslik = heads[i];
          else delete cell.dataset.baslik;
        });
      }
      const records = [...(table.tBodies[0]?.rows ?? [])].filter((r) => r.cells.length > 1);
      const limit = parseFloat(getComputedStyle(table).fontSize) * 1.5 * MAX_LINES;
      const fits = () => table.scrollWidth <= wrap.clientWidth + 1 && records.filter((r) => r.offsetHeight > limit).length <= records.length / 2;

      delete wrap.dataset.kart;
      delete wrap.dataset.dar;
      if (fits()) return;
      wrap.dataset.dar = '';
      if (fits()) return;
      delete wrap.dataset.dar;
      wrap.dataset.kart = '';
    };

    update();
    const rows = new MutationObserver(update);
    rows.observe(wrap, { childList: true, characterData: true, subtree: true });
    const size = new ResizeObserver(() => wrap.clientWidth !== width && update());
    size.observe(wrap);
    return () => {
      rows.disconnect();
      size.disconnect();
    };
  }, []);

  return (
    <div ref={ref} className={`table-wrap ${className}`}>
      {children}
    </div>
  );
}
