import { prisma } from '../db';
import { startOfDay } from '../utils/dates';
import { statusWhere } from '../utils/bookStatus';

export async function getDashboard() {
  const now = new Date();
  const today = startOfDay(now);
  const [totalBooks, availableBooks, loanedBooks, overdueBooks, loanedToday, returnedToday, damagedBooks, lostBooks] = await Promise.all([
    prisma.book.count({ where: { isArchived: false } }),
    prisma.book.count({ where: { isArchived: false, ...statusWhere('AVAILABLE') } }),
    prisma.loan.count({ where: { status: 'ACTIVE' } }),
    prisma.loan.count({ where: { status: 'ACTIVE', dueDate: { lt: now } } }),
    prisma.loan.count({ where: { loanDate: { gte: today } } }),
    prisma.loan.count({ where: { returnDate: { gte: today } } }),
    prisma.book.count({ where: { isArchived: false, ...statusWhere('DAMAGED') } }),
    prisma.book.count({ where: { isArchived: false, ...statusWhere('LOST') } }),
  ]);

  const book = { select: { name: true, author: true, barcode: true } } as const;
  const [recentBooks, recentLoans, recentReturns] = await Promise.all([
    prisma.book.findMany({ orderBy: { createdAt: 'desc' }, take: 15, select: { id: true, name: true, author: true, barcode: true, createdAt: true } }),
    prisma.loan.findMany({ orderBy: { loanDate: 'desc' }, take: 15, include: { book } }),
    prisma.loan.findMany({ where: { returnDate: { not: null } }, orderBy: { returnDate: 'desc' }, take: 15, include: { book } }),
  ]);

  type Item = { type: 'BOOK_CREATE' | 'LOAN' | 'RETURN'; date: Date; bookName: string; author: string; barcode: string; student: string | null; schoolNumber: string | null };
  const items: Item[] = [
    ...recentBooks.map((b) => ({ type: 'BOOK_CREATE' as const, date: b.createdAt, bookName: b.name, author: b.author, barcode: b.barcode, student: null, schoolNumber: null })),
    ...recentLoans.map((l) => ({ type: 'LOAN' as const, date: l.loanDate, bookName: l.book.name, author: l.book.author, barcode: l.book.barcode, student: `${l.studentFirstName} ${l.studentLastName}`, schoolNumber: l.studentSchoolNumber })),
    ...recentReturns.map((l) => ({ type: 'RETURN' as const, date: l.returnDate!, bookName: l.book.name, author: l.book.author, barcode: l.book.barcode, student: `${l.studentFirstName} ${l.studentLastName}`, schoolNumber: l.studentSchoolNumber })),
  ];
  items.sort((a, b) => b.date.getTime() - a.date.getTime());

  return {
    stats: { totalBooks, availableBooks, loanedBooks, overdueBooks, loanedToday, returnedToday, damagedBooks, lostBooks },
    recent: items.slice(0, 15),
  };
}
