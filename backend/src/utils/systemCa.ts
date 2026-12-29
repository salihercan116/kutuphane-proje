import tls from 'tls';

type CaApi = { getCACertificates?: (kind: 'default' | 'system') => string[]; setDefaultCACertificates?: (certs: string[]) => void };

let done = false;

/**
 * Windows'ta yüklü kök sertifikalara da güvenilmesini sağlar. Okul ağlarındaki güvenlik duvarları HTTPS trafiğini
 * kendi sertifikalarıyla denetleyebilir; bu sertifika Windows'ta yüklüdür, ancak Node.js varsayılan olarak ona bakmaz.
 * İnternete çıkan işlemlerden (e-posta, güncelleme) önce bir kez çalışır.
 */
export function trustSystemCertificates(): void {
  if (done) return;
  done = true;
  const api = tls as unknown as CaApi;
  try {
    if (!api.getCACertificates || !api.setDefaultCACertificates) return;
    api.setDefaultCACertificates([...new Set([...api.getCACertificates('default'), ...api.getCACertificates('system')])]);
  } catch {
    /* Windows sertifikaları okunamazsa Node.js'in kendi listesi kullanılır */
  }
}
