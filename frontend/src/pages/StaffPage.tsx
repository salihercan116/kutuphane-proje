import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Pencil, RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { api } from '../services/api';
import { fmtDate } from '../services/format';
import type { User } from '../types';
import { PERMISSION_OPTIONS, type PermissionMap } from '../utils/permissions';
import { ConfirmDialog, Modal } from '../components/Modal';
import { PasswordInput } from '../components/PasswordInput';
import { EmptyRow, Notice, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';
import { TableWrap } from '../components/TableWrap';

type Staff = User & { createdAt: string };

const NO_PERMISSIONS: PermissionMap = { kitap_verme: false, kitap_alma: false, uye_yonetimi: false, kitap_ekleme: false, kitap_duzenleme: false };

/**
 * PERSONEL YÖNETİMİ (yalnızca yönetici)
 * Görevli hesapları açılır, yetkileri işaretlenir, hesaplar düzenlenir veya silinir.
 */
export default function StaffPage() {
  const [items, setItems] = useState<Staff[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Staff | 'new' | null>(null);
  const [del, setDel] = useState<Staff | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setError('');
    try {
      setItems((await api.get<{ items: Staff[] }>('/api/staff')).items);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const doDelete = async () => {
    if (!del) return;
    setBusy(true);
    try {
      const r = await api.del<{ message: string }>(`/api/staff/${del.id}`);
      toast.success(r.message);
      setDel(null);
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Personel Yönetimi"
        description="Kütüphanede görevli kişilere hesap açın ve hangi işlemleri yapabileceklerini belirleyin."
        actions={
          <>
            <button className="btn-secondary" onClick={load}>
              <RefreshCw size={16} /> Yenile
            </button>
            <button className="btn-primary" onClick={() => setForm('new')}>
              <UserPlus size={16} /> Yeni Personel Hesabı
            </button>
          </>
        }
      />

      {error && <Notice kind="error">{error}</Notice>}
      {!items && !error && <Spinner />}

      {items && (
        <TableWrap>
          <table className="table">
            <thead>
              <tr>
                <th>Kullanıcı Adı</th>
                <th>Yetkiler</th>
                <th>Oluşturulma</th>
                <th className="text-right">İşlemler</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && <EmptyRow colSpan={4} text="Henüz personel hesabı oluşturulmadı." />}
              {items.map((s) => {
                const granted = PERMISSION_OPTIONS.filter((p) => s.permissions[p.key]);
                return (
                  <tr key={s.id}>
                    <td className="font-medium">{s.username}</td>
                    <td>
                      {granted.length ? (
                        <span className="flex flex-wrap gap-1">
                          {granted.map((p) => (
                            <span key={p.key} className="inline-flex rounded-full border border-line bg-subtle px-2 py-0.5 text-12.5 whitespace-nowrap">
                              {p.label}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="text-muted">Yalnızca görüntüleme</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-muted">{fmtDate(s.createdAt)}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <button className="btn-secondary btn-sm" onClick={() => setForm(s)} aria-label={`${s.username} hesabını düzenle`}>
                          <Pencil size={15} /> Düzenle
                        </button>
                        <button className="btn-danger btn-sm" onClick={() => setDel(s)} aria-label={`${s.username} hesabını sil`}>
                          <Trash2 size={15} /> Sil
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}

      <p className="text-13 text-muted mt-4">
        Yetki değişiklikleri hemen geçerli olur. Personelin menüsü, sayfayı yenilediğinde veya yeniden giriş yaptığında güncellenir.
      </p>

      {form && (
        <StaffFormModal
          staff={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            load();
          }}
        />
      )}

      <ConfirmDialog
        open={!!del}
        title="Personel Hesabını Sil"
        danger
        busy={busy}
        confirmText="Hesabı Sil"
        onClose={() => setDel(null)}
        onConfirm={doDelete}
        message={
          del && (
            <>
              <p>
                <b>{del.username}</b> hesabını silmek istediğinize emin misiniz?
              </p>
              <p className="mt-2 text-muted">Bu kişi artık giriş yapamaz, açık oturumu da kapanır. Yaptığı işlemler İşlem Geçmişi'nde kalır.</p>
            </>
          )
        }
      />
    </div>
  );
}

function StaffFormModal({ staff, onClose, onSaved }: { staff: Staff | null; onClose: () => void; onSaved: () => void }) {
  const [username, setUsername] = useState(staff?.username ?? '');
  const [password, setPassword] = useState('');
  const [permissions, setPermissions] = useState<PermissionMap>(staff?.permissions ?? NO_PERMISSIONS);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  // Pencere uzun olduğundan hata hem formun başında hem bildirim olarak gösterilir
  const fail = (message: string) => {
    setError(message);
    toast.error(message);
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setError('');
    if (!username.trim()) return fail('Kullanıcı adı zorunludur.');
    if (!staff && !password) return fail('Şifre zorunludur.');
    setBusy(true);
    try {
      // Düzenlemede boş bırakılan şifre gönderilmez ve değişmez
      const body = { username: username.trim(), permissions, ...(password ? { password } : {}) };
      const r = staff ? await api.patch<{ message: string }>(`/api/staff/${staff.id}`, body) : await api.post<{ message: string }>('/api/staff', body);
      toast.success(r.message);
      onSaved();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={staff ? 'Personel Hesabını Düzenle' : 'Yeni Personel Hesabı'}
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button className="btn-primary" onClick={() => save()} disabled={busy}>
            {busy ? 'Kaydediliyor...' : staff ? 'Değişiklikleri Kaydet' : 'Hesap Oluştur'}
          </button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4">
        {error && <Notice kind="error">{error}</Notice>}
        <div>
          <label className="label" htmlFor="st-user">Kullanıcı Adı</label>
          <input id="st-user" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="st-pass">
            {staff ? 'Yeni Şifre' : 'Şifre'} {staff && <span className="text-muted font-normal">(değişmeyecekse boş bırakın)</span>}
          </label>
          <PasswordInput id="st-pass" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          <p className="text-12 text-muted mt-1">
            En az 8 karakter olmalı, harf ve rakam içermelidir.{staff && ' Yeni şifre kaydedilince bu kişinin açık oturumları kapanır.'}
          </p>
        </div>
        {[false, true].map((extra) => (
          <fieldset key={String(extra)} className="border border-line rounded divide-y divide-line">
            <legend className="label ml-2 px-1">{extra ? 'Ekstra Yetkiler' : 'Yetkiler'}</legend>
            {PERMISSION_OPTIONS.filter((p) => !!p.extra === extra).map((p) => (
              <label key={p.key} className="flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-subtle">
                <input
                  type="checkbox"
                  className="checkbox mt-0.5"
                  checked={permissions[p.key]}
                  onChange={(e) => setPermissions((m) => ({ ...m, [p.key]: e.target.checked }))}
                />
                <span className="text-13.5">
                  <span className="font-medium">{p.label}</span>
                  <span className="block text-13 text-muted">{p.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ))}
        <p className="text-12 text-muted">
          Hiçbir yetki verilmezse personel yalnızca kitapları ve rafları görüntüler; öğrenci bilgilerini göremez. Kitap silme yetkisi personele verilemez, bu işlemi yalnızca yönetici yapar.
        </p>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
