import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type { Category, CategoryList } from '../types';

export const CATEGORY_NONE = '__NONE__';
export const CATEGORY_NONE_LABEL = 'Kategori Belirtilmemiş';

/** Kategorileri türleriyle birlikte getirir (kitap formları ve liste filtreleri için) */
export function useCategories() {
  const [data, setData] = useState<CategoryList | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await api.get<CategoryList>('/api/categories'));
    } catch {
      /* kategori seçilmeden de kitap kaydedilebilir */
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { categories: data?.items ?? [], noCategory: data?.none ?? 0, reload };
}

/** Kitap formlarındaki kategori ve tür seçimi; değerler numara metnidir, boş = belirtilmemiş */
export type CategoryValue = { category: string; type: string };
export const EMPTY_CATEGORY: CategoryValue = { category: '', type: '' };

/** Kitap kaydıyla birlikte sunucuya gönderilen alanlar */
export const categoryBody = (v: CategoryValue) => ({ categoryId: Number(v.category) || null, typeId: Number(v.type) || null });

/**
 * Yan yana kategori ve tür seçimi. Türler seçilen kategoriye göre listelenir;
 * kategori değişince önceki kategoriye ait tür temizlenir.
 */
export function CategorySelect({
  idPrefix,
  value,
  onChange,
  categories,
}: {
  idPrefix: string;
  value: CategoryValue;
  onChange: (v: CategoryValue) => void;
  categories: Category[];
}) {
  const types = categories.find((c) => String(c.id) === value.category)?.types ?? [];
  const optional = <span className="text-muted font-normal">(isteğe bağlı)</span>;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div>
        <label className="label" htmlFor={`${idPrefix}-kategori`}>
          Kategori {optional}
        </label>
        <select
          id={`${idPrefix}-kategori`}
          className="input"
          value={value.category}
          onChange={(e) => onChange({ category: e.target.value, type: '' })}
        >
          <option value="">{categories.length ? CATEGORY_NONE_LABEL : 'Tanımlı kategori yok'}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-tur`}>
          Tür {optional}
        </label>
        <select
          id={`${idPrefix}-tur`}
          className="input"
          value={value.type}
          onChange={(e) => onChange({ ...value, type: e.target.value })}
          disabled={!types.length}
        >
          <option value="">{!value.category ? 'Önce kategori seçin' : types.length ? 'Tür Belirtilmemiş' : 'Bu kategoride tür yok'}</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
