export type BookStatus = 'AVAILABLE' | 'LOANED';
/** Fiziksel durum (ödünç durumundan ayrı alan) */
export type BookCondition = 'GOOD' | 'DAMAGED' | 'LOST';
export type LoanDisplayStatus = 'ACTIVE' | 'OVERDUE' | 'RETURNED';

export type { SessionUser as User } from '../utils/permissions';

export interface PublicInfo {
  needsSetup: boolean;
  schoolName: string;
  libraryName: string;
  schoolLogo: string | null;
}

export interface CategoryType {
  id: number;
  name: string;
  bookCount: number;
}

/** Kitap kategorisi ve türleri (Edebiyat → Roman, Hikâye, Şiir) */
export interface Category extends CategoryType {
  types: CategoryType[];
}

export interface CategoryList {
  items: Category[];
  /** Kategorisi belirtilmemiş kitap sayısı */
  none: number;
}

export interface Book {
  id: number;
  name: string;
  author: string;
  barcode: string;
  shelfNumber: string | null;
  category: { id: number; name: string } | null;
  type: { id: number; name: string } | null;
  status: BookStatus;
  condition: BookCondition;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  rowNo?: number;
}

export interface BookRef {
  id: number;
  name: string;
  author: string;
  barcode: string;
  shelfNumber: string | null;
  status: BookStatus;
  condition: BookCondition;
  isArchived: boolean;
}

export interface Loan {
  id: number;
  bookId: number;
  book: BookRef;
  studentFirstName: string;
  studentLastName: string;
  studentSchoolNumber: string;
  loanDate: string;
  dueDate: string;
  returnDate: string | null;
  status: 'ACTIVE' | 'RETURNED';
  displayStatus: LoanDisplayStatus;
  overdueDays: number;
  /** İlk planlanan iade tarihi (süre uzatıldıysa) */
  originalDueDate: string | null;
  extensionCount: number;
  lastExtendedAt: string | null;
  createdAt: string;
  updatedAt: string;
  rowNo?: number;
}

export interface LoanExtension {
  id: number;
  previousDueDate: string;
  newDueDate: string;
  days: number | null;
  note: string | null;
  username: string;
  createdAt: string;
}

export interface BookDetail extends Book {
  activeLoan: (Omit<Loan, 'book' | 'displayStatus'> & { isOverdue: boolean }) | null;
  loanCount?: number;
  conditionLogs?: ConditionLog[];
}

export interface ConditionLog {
  id: number;
  fromCondition: BookCondition;
  toCondition: BookCondition;
  note: string | null;
  username: string;
  source: 'MANUAL' | 'INVENTORY';
  createdAt: string;
}

export interface ShelfList {
  shelves: { shelf: string; count: number }[];
  noShelf: number;
}

export interface ShelfCounts {
  total: number;
  available: number;
  loaned: number;
  damaged: number;
  lost: number;
}

export interface ShelfCard extends ShelfCounts {
  id: number;
  number: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShelfDetail {
  shelf: { id: number; number: string; description: string | null; createdAt: string; updatedAt: string } | null;
  counts: ShelfCounts;
  archivedCount: number;
  openCount: { id: number; scope: 'ALL' | 'SHELF'; shelfNumber: string | null; status: string } | null;
  books: Book[];
}

export interface Paged<T, S = Record<string, number>> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: S;
}

export interface Settings {
  id: number;
  schoolName: string;
  schoolLogo: string | null;
  libraryName: string;
  defaultLoanDays: number;
  username: string;
  soundEnabled: boolean;
  soundVolume: number;
  schoolYearStart: string;
  schoolYearEnd: string;
}

export interface BackupStatus {
  enabled: boolean;
  frequencyDays: number;
  keepCount: number;
  location: string | null;
  defaultLocation: string;
  effectiveLocation: string;
  locationError: string | null;
  lastAutoBackupAt: string | null;
  lastAutoBackupFile: string | null;
  nextDueAt: string | null;
  due: boolean;
  lastBackupError: string | null;
  lastBackupErrorAt: string | null;
  running: boolean;
  autoCount: number;
  autoSize: number;
  totalCount: number;
  totalSize: number;
  lastSuccessfulBackupAt: string | null;
  lastSuccessfulBackupKind: string | null;
}

/** E-postaya yedekleme ayarları ve son gönderim; şifre sunucudan hiçbir zaman gelmez */
export interface MailBackupStatus {
  host: string;
  port: number;
  security: 'starttls' | 'tls';
  username: string;
  fromAddress: string;
  toAddress: string;
  /** Otomatik gönderim: 0 = kapalı, 1 = her gün, 7 = haftada bir, 30 = ayda bir */
  frequencyDays: number;
  autoTime: string;
  nextAutoAt: string | null;
  lastAutoSentAt: string | null;
  /** Son otomatik deneme başarısızsa kısa nedeni */
  autoError: string | null;
  lastSentAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  hasPassword: boolean;
  passwordLost: boolean;
  configured: boolean;
  sending: boolean;
}

export interface UpdateStatus {
  current: string;
  /** Güncelleme deposu tanımlı mı */
  configured: boolean;
  repo: string;
  checkedAt: string | null;
  error: string | null;
  available: boolean;
  /** Kurulum dosyasıyla kurulmuş uygulama (otomatik güncellenebilir) */
  installed: boolean;
  release: { version: string; notes: string; publishedAt: string | null; pageUrl: string; package: { name: string; size: number } | null } | null;
  job: { phase: 'idle' | 'downloading' | 'backup' | 'installing' | 'error'; percent: number; error: string | null };
}

export interface BackupFile {
  name: string;
  loc: 'default' | 'custom';
  size: number;
  createdAt: string;
  kind: 'auto' | 'manual' | 'safety' | 'migration' | 'legacy' | 'other';
  kindLabel: string;
}

export interface RecycledBook extends Book {
  archivedAt: string | null;
  archivedBy: string | null;
  history: { loans: number; counts: number; conditions: number };
  purgeBlockedReason: string | null;
  barcodeConflict: boolean;
}

export interface ChangeDetail {
  field: string;
  before: string;
  after: string;
}

export interface ActivityRow {
  id: number;
  rowNo: number;
  action: string;
  actionLabel: string;
  description: string;
  username: string;
  bookId: number | null;
  bookName: string | null;
  barcode: string | null;
  details: ChangeDetail[];
  createdAt: string;
}

export type PrintKind = 'all' | 'shelf' | 'available' | 'loaned' | 'damaged' | 'lost' | 'meb' | 'filtered';

export interface PrintData {
  title: string;
  subtitle: string;
  schoolName: string;
  libraryName: string;
  generatedAt: string;
  date: string;
  total: number;
  filters: string[];
  columns: { key: string; header: string; weight: number; align?: 'left' | 'center' }[];
  groups: { title: string | null; rows: { rowNo: number; name: string; author: string; barcode: string; shelf: string; status: string }[] }[];
  logo: string | null;
}

export interface ImportRow {
  rowNumber: number;
  name: string;
  author: string;
  barcode: string;
  shelfNumber: string;
  valid: boolean;
  errors: string[];
}

export interface DashboardData {
  stats: {
    totalBooks: number;
    availableBooks: number;
    loanedBooks: number;
    overdueBooks: number;
    loanedToday: number;
    returnedToday: number;
    damagedBooks: number;
    lostBooks: number;
  };
  recent: {
    type: 'BOOK_CREATE' | 'LOAN' | 'RETURN';
    date: string;
    bookName: string;
    author: string;
    barcode: string;
    student: string | null;
    schoolNumber: string | null;
  }[];
}

export interface SchoolYearOptions {
  start: string;
  end: string;
  current: number;
  years: {
    startYear: number;
    label: string;
    from: string;
    to: string;
    /** Yıl sürüyor mu */
    ongoing: boolean;
    /** Yıl bitti ve raporu arşivde kesinleşti; değiştirilemez */
    locked: boolean;
    savedAt: string | null;
    mailedAt: string | null;
  }[];
  firstDataAt: string | null;
}

export interface SchoolYearReport {
  period: {
    label: string;
    title: string;
    custom: boolean;
    startYear: number | null;
    from: string;
    to: string;
    fromText: string;
    toText: string;
    ongoing: boolean;
    referenceText: string;
  };
  schoolName: string;
  libraryName: string;
  generatedAt: string;
  available: boolean;
  unavailableReason: string | null;
  notes: string[];
  summary: {
    totalBooks: number;
    totalMembers: number;
    addedBooks: number;
    loans: number;
    returns: number;
    inHandsAtEnd: number;
    overdue: number;
    distinctStudents: number;
    inventoryCounts: number | null;
    completedCounts: number | null;
    damagedMarked: number | null;
    lostMarked: number | null;
  } | null;
  monthly: { key: string; label: string; loans: number; returns: number; added: number }[];
  busiestMonths: { label: string; loans: number }[];
  topBooks: { rank: number; name: string; author: string; count: number }[];
  types: { name: string; count: number }[];
  /** Yalnızca yıl raporunda dolu; özel tarih aralığında boş */
  topReaders: { rank: number; name: string; schoolNo: string; count: number }[];
  counts: { date: string; scope: string; status: string; expected: number; found: number | null; missing: number | null }[];
}

export interface SystemInfo {
  version: string;
  os: string;
  node: string;
  backend: string;
  port: number;
  networkAccess: string;
  startedAt: string;
  uptimeSeconds: number;
  uptimeText: string;
  databaseType: string;
  databaseSize: number;
  databaseSizeText: string;
  totalBooks: number;
  recycledBooks: number;
  totalLoans: number;
  activeLoans: number;
  lastBackupAt: string | null;
  lastBackupName: string | null;
  lastBackupKind: string | null;
  lastAutoBackupAt: string | null;
  nextBackupAt: string | null;
  autoBackupEnabled: boolean;
  lastUpdateAt: string | null;
  freeDisk: number | null;
  freeDiskText: string;
  totalDisk: number | null;
  dataDir: string;
  backupDir: string;
}

export type HealthStatus = 'ok' | 'warning' | 'error';

export interface HealthCheckDef {
  id: string;
  title: string;
  category: 'system' | 'data';
}

export interface HealthResult extends HealthCheckDef {
  status: HealthStatus;
  description: string;
  affected: number | null;
  solution: string | null;
  link: { to: string; label: string } | null;
  details: string[];
  checkedAt: string;
  durationMs: number;
}

export interface ReportType {
  type: string;
  title: string;
  description: string;
  containsStudentData: boolean;
}

export type InventoryResult = 'FOUND' | 'MISPLACED' | 'MISSING' | 'LOANED' | 'DAMAGED' | 'LOST';

export interface InventoryCount {
  id: number;
  scope: 'ALL' | 'SHELF';
  shelfNumber: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  startedAt: string;
  pausedAt: string | null;
  completedAt: string | null;
  username: string;
  completedBy: string | null;
  expectedCount: number;
  foundCount: number;
  missingCount: number;
  misplacedCount: number;
  loanedCount: number;
  damagedCount: number;
  lostCount: number;
  scopeLabel: string;
}

export interface InventoryStats {
  expected: number;
  counted: number;
  found: number;
  misplaced: number;
  pending: number;
  loaned: number;
  damaged: number;
  lost: number;
  extra: number;
  completion: number;
}

export interface InventoryItem {
  id: number;
  bookId: number | null;
  name: string;
  author: string;
  barcode: string;
  expectedShelf: string | null;
  currentShelf: string | null;
  scannedShelf: string | null;
  scannedAt: string | null;
  misplaced: boolean;
  inScope: boolean;
  category: InventoryResult;
  currentCondition: BookCondition | null;
  currentStatus: BookStatus | null;
  bookExists: boolean;
  markedLostAt: string | null;
  rowNo?: number;
}

export interface InventoryDetail {
  count: InventoryCount;
  stats: InventoryStats;
  recent: InventoryItem[];
}

export interface InventoryHistoryRow extends InventoryCount {
  counted: number;
  missing: number;
}

export interface ScanResult {
  outcome: 'COUNTED' | 'MISPLACED' | 'DUPLICATE';
  book: { id: number; name: string; author: string; barcode: string; shelfNumber: string | null; status: BookStatus; condition: BookCondition };
  physicalShelf: string | null;
  misplaced: boolean;
  inScope: boolean;
  scannedAt: string;
  warnings: string[];
  stats: InventoryStats;
  recent: InventoryItem[];
}