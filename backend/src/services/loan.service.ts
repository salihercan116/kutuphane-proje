import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { badRequest, conflict, notFound } from '../utils/errors';
import { normalizeSearch, searchTokens, studentSearchKey } from '../utils/text';
import { computeDueDate, endOfDay, formatDate, overdueDays, startOfDay } from '../utils/dates';
import { diff, logActivity } from './activity.service';
import { getSettings } from './settings.service';
import { findActiveByBarcode, isBarcodeInRecycleBin } from './book.service';

const bookInfo = {
  select: { id: true, name: true, author: true, barcode: true, shelfNumber: true, status: true, condition: true, isArchived: true },
} as const;

type LoanWithBook = Prisma.LoanGetPayload<{ include: { book: typeof bookInfo } }>;

/** Görüntü durumu: ACTIVE | OVERDUE | RETURNED */
export function decorateLoan(l: LoanWithBook, now = new Date()) {
  const delay = l.status === 'ACTIVE' ? overdueDays(l.dueDate, now) : l.returnDate ? overdueDays(l.dueDate, l.returnDate) : 0;
  const displayStatus = l.status === 'RETURNED' ? 'RETURNED' : delay > 0 ? 'OVERDUE' : 'ACTIVE';
  const { studentSearchKey: _s, ...rest } = l as LoanWithBook & { studentSearchKey?: string };
  return { ...rest, overdueDays: delay, displayStatus };
}

export type LoanSearchField = 'all' | 'firstName' | 'lastName' | 'schoolNumber' | 'bookName' | 'author' | 'barcode' | 'shelf';

export type LoanListQuery = {
  q?: string;
  field?: LoanSearchField;
  filter: 'all' | 'active' | 'overdue' | 'returned';
  page: number;
  pageSize: number;
};

/**
 * Ödünç araması: her kelime öğrenci adı/soyadı/okul numarasında veya kitap adı/yazar/barkod/rafta aranır
 * (Türkçe karakter ve büyük-küçük harf duyarsız; kelimenin bir bölümü yeterli).
 */
export function buildLoanWhere(filter: LoanListQuery['filter'], q?: string): Prisma.LoanWhereInput {
  const now = new Date();
  const and: Prisma.LoanWhereInput[] = [];
  if (filter === 'active') and.push({ status: 'ACTIVE' });
  if (filter === 'overdue') and.push({ status: 'ACTIVE', dueDate: { lt: now } });
  if (filter === 'returned') and.push({ status: 'RETURNED' });
  for (const t of searchTokens(q)) {
    and.push({ OR: [{ studentSearchKey: { contains: t } }, { book: { searchKey: { contains: t } } }] });
  }
  return and.length ? { AND: and } : {};
}

/** Belirli alanda arama: alanın kendi değerinde (Türkçe duyarsız) tüm kelimeler geçmeli */
function fieldValue(l: LoanWithBook, field: Exclude<LoanSearchField, 'all'>): string {
  switch (field) {
    case 'firstName':
      return l.studentFirstName;
    case 'lastName':
      return l.studentLastName;
    case 'schoolNumber':
      return l.studentSchoolNumber;
    case 'bookName':
      return l.book.name;
    case 'author':
      return l.book.author;
    case 'barcode':
      return l.book.barcode;
    case 'shelf':
      return l.book.shelfNumber || '';
  }
}

export async function listLoans(query: LoanListQuery) {
  const where = buildLoanWhere(query.filter, query.q);
  const orderBy: Prisma.LoanOrderByWithRelationInput[] = [{ loanDate: 'desc' }, { id: 'desc' }];
  const tokens = searchTokens(query.q);
  let total: number;
  let page: number;
  let rows: LoanWithBook[];
  if (query.field && query.field !== 'all' && tokens.length) {
    const field = query.field;
    const all = await prisma.loan.findMany({ where, include: { book: bookInfo }, orderBy });
    const matched = all.filter((l) => {
      const v = normalizeSearch(fieldValue(l, field));
      return tokens.every((t) => v.includes(t));
    });
    total = matched.length;
    page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
    rows = matched.slice((page - 1) * query.pageSize, page * query.pageSize);
  } else {
    total = await prisma.loan.count({ where });
    page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
    rows = await prisma.loan.findMany({
      where,
      include: { book: bookInfo },
      orderBy,
      skip: (page - 1) * query.pageSize,
      take: query.pageSize,
    });
  }
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const now = new Date();
  const start = (page - 1) * query.pageSize;
  const [active, overdue, returned] = await Promise.all([
    prisma.loan.count({ where: { status: 'ACTIVE' } }),
    prisma.loan.count({ where: { status: 'ACTIVE', dueDate: { lt: now } } }),
    prisma.loan.count({ where: { status: 'RETURNED' } }),
  ]);
  return {
    items: rows.map((r, i) => ({ ...decorateLoan(r, now), rowNo: start + i + 1 })),
    total,
    page,
    pageSize: query.pageSize,
    totalPages,
    summary: { active, overdue, returned, all: active + returned },
  };
}

export async function listOverdue() {
  const rows = await prisma.loan.findMany({
    where: { status: 'ACTIVE', dueDate: { lt: new Date() } },
    include: { book: bookInfo },
    orderBy: { dueDate: 'asc' },
  });
  return rows.map((r) => decorateLoan(r));
}

export async function getLoan(id: number) {
  const loan = await prisma.loan.findUnique({ where: { id }, include: { book: bookInfo } });
  if (!loan) throw notFound('Ödünç kaydı bulunamadı.');
  return { ...decorateLoan(loan), extensions: await loanExtensions(id) };
}

/** Barkoda göre aktif ödünç kaydı (iade ekranı için) */
export async function getActiveLoanByBarcode(barcode: string) {
  const book = await findActiveByBarcode(barcode);
  if (!book) {
    if (await isBarcodeInRecycleBin(barcode)) throw notFound(`"${barcode}" barkodlu kitap Geri Dönüşüm Kutusunda. Aktif ödünç kaydı bulunmuyor.`);
    throw notFound(`"${barcode}" barkodlu kitap bulunamadı.`);
  }
  const loan = await prisma.loan.findFirst({ where: { bookId: book.id, status: 'ACTIVE' }, include: { book: bookInfo } });
  if (!loan) {
    throw conflict(`"${book.name}" kitabı şu anda kütüphanede. Bu kitap için aktif bir ödünç kaydı bulunmuyor.`, {
      book: { id: book.id, name: book.name, author: book.author, barcode: book.barcode, shelfNumber: book.shelfNumber, status: book.status, condition: book.condition },
    });
  }
  return decorateLoan(loan);
}

export async function createLoan(
  input: { studentFirstName: string; studentLastName: string; studentSchoolNumber: string; barcode: string },
  userId: number,
) {
  const settings = await getSettings();
  try {
    const loan = await prisma.$transaction(async (tx) => {
      const book = await findActiveByBarcode(input.barcode, tx);
      if (!book) {
        if (await isBarcodeInRecycleBin(input.barcode, tx)) {
          throw notFound(`"${input.barcode}" barkodlu kitap Geri Dönüşüm Kutusunda olduğu için ödünç verilemez.`);
        }
        throw notFound(`"${input.barcode}" barkodlu kitap bulunamadı.`);
      }
      if (book.condition === 'LOST') throw conflict(`"${book.name}" kitabı kayıp olarak işaretlenmiş. Kayıp kitaplar ödünç verilemez.`);
      if (book.condition === 'DAMAGED') {
        throw conflict(`"${book.name}" kitabı hasarlı olarak işaretlenmiş. Onarılıp durumu güncellenene kadar ödünç verilemez.`);
      }
      if (book.status !== 'AVAILABLE') {
        throw conflict(`"${book.name}" kitabı şu anda başka bir öğrencide. Önce iade alınmalıdır.`);
      }
      // Koşullu güncelleme: eş zamanlı isteklerde yalnızca biri başarılı olur
      const upd = await tx.book.updateMany({ where: { id: book.id, status: 'AVAILABLE', condition: 'GOOD' }, data: { status: 'LOANED' } });
      if (upd.count !== 1) throw conflict(`"${book.name}" kitabı şu anda başka bir öğrencide.`);
      const loanDate = new Date();
      const created = await tx.loan.create({
        data: {
          bookId: book.id,
          studentFirstName: input.studentFirstName,
          studentLastName: input.studentLastName,
          studentSchoolNumber: input.studentSchoolNumber,
          studentSearchKey: studentSearchKey(input),
          loanDate,
          dueDate: computeDueDate(loanDate, settings.defaultLoanDays),
          status: 'ACTIVE',
        },
        include: { book: bookInfo },
      });
      // Öğrenci kişisel bilgileri işlem geçmişine yazılmaz
      await logActivity(userId, 'LOAN_CREATE', `${book.name} kitabı öğrenciye ödünç verildi.`, tx, {
        book: { id: book.id, name: book.name, barcode: book.barcode },
        details: [
          { field: 'Ödünç İşlem No', before: '—', after: String(created.id) },
          { field: 'Planlanan İade Tarihi', before: '—', after: formatDate(created.dueDate) },
        ],
      });
      return created;
    });
    return decorateLoan(loan);
  } catch (e) {
    // Kısmi unique index (bir kitap için tek aktif ödünç) ihlali
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict('Bu kitap için zaten aktif bir ödünç kaydı bulunuyor.');
    }
    throw e;
  }
}

/** Toplu verme için en fazla kitap sayısı */
export const MAX_BULK_LOAN = 30;

type StudentInput = { studentFirstName: string; studentLastName: string; studentSchoolNumber: string };

/** Kitabın ödünç verilebilirliğini işlem içinde denetler; verilemiyorsa açıklamalı hata fırlatır */
async function lendableBook(barcode: string, tx: Prisma.TransactionClient) {
  const book = await findActiveByBarcode(barcode, tx);
  if (!book) {
    if (await isBarcodeInRecycleBin(barcode, tx)) {
      throw notFound(`"${barcode}" barkodlu kitap Geri Dönüşüm Kutusunda olduğu için ödünç verilemez.`);
    }
    throw notFound(`"${barcode}" barkodlu kitap bulunamadı.`);
  }
  if (book.condition === 'LOST') throw conflict(`"${book.name}" (${book.barcode}) kitabı kayıp olarak işaretlenmiş. Kayıp kitaplar ödünç verilemez.`);
  if (book.condition === 'DAMAGED') {
    throw conflict(`"${book.name}" (${book.barcode}) kitabı hasarlı olarak işaretlenmiş. Onarılıp durumu güncellenene kadar ödünç verilemez.`);
  }
  if (book.status !== 'AVAILABLE') throw conflict(`"${book.name}" (${book.barcode}) kitabı şu anda başka bir öğrencide. Önce iade alınmalıdır.`);
  return book;
}

/**
 * ÇOKLU KİTAP VERME
 * Aynı öğrenciye birden fazla kitap tek işlemde verilir. Her kitap için ayrı ödünç kaydı oluşturulur
 * (öğrenci bilgileri her kayıtta tutulur; iade kitap bazında yapılır).
 * Tüm kitaplar işlem anında yeniden denetlenir; biri bile verilemezse HİÇBİR kayıt oluşturulmaz (tek transaction).
 */
export async function createBulkLoan(input: StudentInput & { barcodes: string[] }, userId: number) {
  const seen = new Set<string>();
  for (const b of input.barcodes) {
    if (seen.has(b)) throw badRequest(`"${b}" barkodlu kitap listeye birden fazla kez eklenmiş. Aynı kitap iki kez verilemez.`);
    seen.add(b);
  }
  if (!input.barcodes.length) throw badRequest('Lütfen en az bir kitap ekleyin.');
  if (input.barcodes.length > MAX_BULK_LOAN) throw badRequest(`Tek işlemde en fazla ${MAX_BULK_LOAN} kitap verilebilir.`);
  const settings = await getSettings();
  const total = input.barcodes.length;
  try {
    const loans = await prisma.$transaction(
      async (tx) => {
        const loanDate = new Date();
        const dueDate = computeDueDate(loanDate, settings.defaultLoanDays);
        const created: LoanWithBook[] = [];
        for (const barcode of input.barcodes) {
          const book = await lendableBook(barcode, tx);
          // Koşullu güncelleme: eş zamanlı isteklerde yalnızca biri başarılı olur
          const upd = await tx.book.updateMany({ where: { id: book.id, status: 'AVAILABLE', condition: 'GOOD', isArchived: false }, data: { status: 'LOANED' } });
          if (upd.count !== 1) throw conflict(`"${book.name}" (${book.barcode}) kitabı şu anda başka bir öğrencide.`);
          const loan = await tx.loan.create({
            data: {
              bookId: book.id,
              studentFirstName: input.studentFirstName,
              studentLastName: input.studentLastName,
              studentSchoolNumber: input.studentSchoolNumber,
              studentSearchKey: studentSearchKey(input),
              loanDate,
              dueDate,
              status: 'ACTIVE',
            },
            include: { book: bookInfo },
          });
          created.push(loan);
          // Öğrenci kişisel bilgileri işlem geçmişine yazılmaz
          await logActivity(
            userId,
            'LOAN_CREATE',
            total > 1 ? `${book.name} kitabı öğrenciye ödünç verildi (toplu verme: ${total} kitap).` : `${book.name} kitabı öğrenciye ödünç verildi.`,
            tx,
            {
              book: { id: book.id, name: book.name, barcode: book.barcode },
              details: [
                { field: 'Ödünç İşlem No', before: '—', after: String(loan.id) },
                { field: 'Planlanan İade Tarihi', before: '—', after: formatDate(dueDate) },
                ...(total > 1 ? [{ field: 'Aynı İşlemde Verilen Kitap', before: '—', after: String(total) }] : []),
              ],
            },
          );
        }
        return created;
      },
      { timeout: 60000 },
    );
    const now = new Date();
    return loans.map((l) => decorateLoan(l, now));
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflict('Listedeki kitaplardan biri için zaten aktif bir ödünç kaydı bulunuyor. Hiçbir kitap verilmedi.');
    }
    throw e;
  }
}

/**
 * İADE SÜRESİ UZATMA
 * Yalnızca aktif ödünç kayıtlarında. Ödünç kaydı kapatılmaz, yeni kayıt açılmaz, kitap durumu değişmez.
 * Eski tarih LoanExtensions tablosunda ve ilk tarih originalDueDate alanında korunur.
 * days: mevcut iade tarihinden (süresi geçmişse bugünden) itibaren eklenir. dueDate: özel tarih (YYYY-AA-GG).
 */
export async function extendLoan(
  id: number,
  input: { days?: number; dueDate?: string; note?: string | null },
  user: { id: number; username: string },
) {
  const loan = await prisma.loan.findUnique({ where: { id }, include: { book: bookInfo } });
  if (!loan) throw notFound('Ödünç kaydı bulunamadı.');
  if (loan.status !== 'ACTIVE') throw conflict('Bu kitap iade edilmiş. İade edilmiş ödünç kaydının süresi uzatılamaz.');
  const today = startOfDay(new Date());
  let newDue: Date;
  if (input.dueDate) {
    const [y, m, d] = input.dueDate.split('-').map(Number);
    newDue = endOfDay(new Date(y, m - 1, d));
    if (Number.isNaN(newDue.getTime()) || newDue.getMonth() !== m - 1) throw badRequest('Yeni iade tarihi geçersiz.');
  } else {
    const base = loan.dueDate.getTime() < today.getTime() ? today : loan.dueDate;
    newDue = computeDueDate(base, input.days!);
  }
  if (startOfDay(newDue).getTime() <= startOfDay(loan.dueDate).getTime()) {
    throw badRequest(`Yeni iade tarihi, mevcut iade tarihinden (${formatDate(loan.dueDate)}) sonra olmalıdır.`);
  }
  if (newDue.getTime() < today.getTime()) throw badRequest('Yeni iade tarihi bugünden önce olamaz.');
  const max = computeDueDate(new Date(), 365);
  if (newDue.getTime() > max.getTime()) throw badRequest('İade süresi bugünden itibaren en fazla 365 gün sonrasına uzatılabilir.');

  const updated = await prisma.$transaction(async (tx) => {
    // Eş zamanlı iade/uzatma kontrolü: kayıt hâlâ aktif ve tarih değişmemiş olmalı
    const upd = await tx.loan.updateMany({
      where: { id, status: 'ACTIVE', dueDate: loan.dueDate },
      data: {
        dueDate: newDue,
        originalDueDate: loan.originalDueDate ?? loan.dueDate,
        extensionCount: { increment: 1 },
        lastExtendedAt: new Date(),
      },
    });
    if (upd.count !== 1) throw conflict('Ödünç kaydı bu sırada değişti (iade alınmış veya süresi uzatılmış olabilir). Lütfen listeyi yenileyin.');
    await tx.loanExtension.create({
      data: {
        loanId: id,
        previousDueDate: loan.dueDate,
        newDueDate: newDue,
        days: input.dueDate ? null : input.days ?? null,
        note: input.note || null,
        userId: user.id,
        username: user.username,
      },
    });
    const after = await tx.loan.findUniqueOrThrow({ where: { id }, include: { book: bookInfo } });
    // Öğrenci bilgileri ve serbest açıklama metni işlem geçmişine yazılmaz
    await logActivity(user.id, 'LOAN_EXTEND', `${loan.book.name} kitabının iade süresi uzatıldı (işlem no ${id}).`, tx, {
      username: user.username,
      book: { id: loan.book.id, name: loan.book.name, barcode: loan.book.barcode },
      details: [
        { field: 'Planlanan İade Tarihi', before: formatDate(loan.dueDate), after: formatDate(newDue) },
        { field: 'Uzatma Sayısı', before: String(loan.extensionCount), after: String(after.extensionCount) },
        { field: 'Uzatma Şekli', before: '—', after: input.dueDate ? 'Özel tarih' : `${input.days} gün` },
      ],
    });
    return after;
  });
  return decorateLoan(updated);
}

/** Ödünç kaydının süre uzatma geçmişi */
export async function loanExtensions(loanId: number) {
  return prisma.loanExtension.findMany({
    where: { loanId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, previousDueDate: true, newDueDate: true, days: true, note: true, username: true, createdAt: true },
  });
}

export async function returnLoan(input: { barcode?: string; loanId?: number }, userId: number) {
  const loan = await prisma.$transaction(async (tx) => {
    let active;
    if (input.loanId) {
      active = await tx.loan.findUnique({ where: { id: input.loanId }, include: { book: bookInfo } });
      if (!active) throw notFound('Ödünç kaydı bulunamadı.');
      if (active.status !== 'ACTIVE') throw conflict('Bu kitap daha önce iade alınmış.');
      // Onay penceresindeki kayıt ile okutulan barkod aynı kitaba ait olmalı
      if (input.barcode && active.book.barcode !== input.barcode) {
        throw conflict('Ödünç kaydı bu barkoda ait değil. Lütfen kitabın barkodunu yeniden okutun.');
      }
    } else {
      const book = await findActiveByBarcode(input.barcode!, tx);
      if (!book) throw notFound(`"${input.barcode}" barkodlu kitap bulunamadı.`);
      active = await tx.loan.findFirst({ where: { bookId: book.id, status: 'ACTIVE' }, include: { book: bookInfo } });
      if (!active) throw conflict(`"${book.name}" kitabı zaten kütüphanede. Aktif ödünç kaydı bulunmuyor.`);
    }
    const returnDate = new Date();
    const upd = await tx.loan.updateMany({ where: { id: active.id, status: 'ACTIVE' }, data: { status: 'RETURNED', returnDate } });
    if (upd.count !== 1) throw conflict('Bu kitap daha önce iade alınmış.');
    await tx.book.update({ where: { id: active.bookId }, data: { status: 'AVAILABLE' } });
    await logActivity(userId, 'LOAN_RETURN', `${active.book.name} kitabı başarıyla iade alındı.`, tx, {
      book: { id: active.book.id, name: active.book.name, barcode: active.book.barcode },
      details: [
        { field: 'Ödünç İşlem No', before: '—', after: String(active.id) },
        { field: 'Ödünç Durumu', before: 'Öğrencide', after: 'İade Edildi' },
        { field: 'İade Tarihi', before: '—', after: formatDate(returnDate) },
      ],
    });
    return tx.loan.findUniqueOrThrow({ where: { id: active.id }, include: { book: bookInfo } });
  });
  return decorateLoan(loan);
}

export async function updateLoan(
  id: number,
  input: { studentFirstName?: string; studentLastName?: string; studentSchoolNumber?: string; dueDate?: string },
  userId: number,
) {
  const loan = await prisma.loan.findUnique({ where: { id } });
  if (!loan) throw notFound('Ödünç kaydı bulunamadı.');
  const next = {
    studentFirstName: input.studentFirstName ?? loan.studentFirstName,
    studentLastName: input.studentLastName ?? loan.studentLastName,
    studentSchoolNumber: input.studentSchoolNumber ?? loan.studentSchoolNumber,
  };
  let dueDate: Date | undefined;
  if (input.dueDate) {
    if (loan.status !== 'ACTIVE') throw badRequest('İade edilmiş kaydın iade tarihi değiştirilemez.');
    const [y, m, d] = input.dueDate.split('-').map(Number);
    dueDate = endOfDay(new Date(y, m - 1, d));
    if (Number.isNaN(dueDate.getTime())) throw badRequest('Planlanan iade tarihi geçersiz.');
    if (dueDate.getTime() < startOfDay(loan.loanDate).getTime()) {
      throw badRequest('Planlanan iade tarihi, verilme tarihinden önce olamaz.');
    }
  }
  const updated = await prisma.loan.update({
    where: { id },
    data: { ...next, studentSearchKey: studentSearchKey(next), ...(dueDate ? { dueDate } : {}) },
    include: { book: bookInfo },
  });
  // Öğrenci bilgilerinin değerleri yazılmaz; yalnızca değiştirildiği belirtilir
  const hidden = (label: string, before: string, after: string) =>
    before !== after ? [{ field: label, before: '(gizli)', after: '(değiştirildi)' }] : [];
  const details = [
    ...hidden('Öğrenci Adı', loan.studentFirstName, next.studentFirstName),
    ...hidden('Öğrenci Soyadı', loan.studentLastName, next.studentLastName),
    ...hidden('Okul Numarası', loan.studentSchoolNumber, next.studentSchoolNumber),
    ...diff([['Planlanan İade Tarihi', formatDate(loan.dueDate), formatDate(updated.dueDate)]]),
  ];
  await logActivity(userId, 'LOAN_UPDATE', `${updated.book.name} kitabının ödünç bilgileri düzenlendi (işlem no ${id}).`, prisma, {
    book: { id: updated.book.id, name: updated.book.name, barcode: updated.book.barcode },
    details,
  });
  return decorateLoan(updated);
}
