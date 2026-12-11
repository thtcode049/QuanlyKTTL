/**
 * In-memory / persistent Mock Data Store cho CLB Cờ vua Kiện Tướng Tương Lai
 * Tự động cung cấp dữ liệu tức thì cho giao diện và API khi chưa gắn Supabase URL,
 * đồng thời giữ trạng thái điểm danh, tạo lớp, gửi học phí trong phiên làm việc.
 */

import { resolveBank } from "./vietqr";

/**
 * Lấy tháng (1-12) và năm hiện tại theo giờ địa phương.
 */
export function getCurrentMonthYear(): { month: number; year: number } {
  const now = new Date();
  return {
    month: now.getMonth() + 1,
    year: now.getFullYear(),
  };
}

/**
 * Lấy tháng (1-12) và năm của tháng trước theo giờ địa phương (tự động lùi năm khi đang ở tháng 1).
 */
export function getPreviousMonthYear(): { month: number; year: number } {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return {
    month: prev.getMonth() + 1,
    year: prev.getFullYear(),
  };
}

/**
 * Danh sách các năm hiển thị trong bộ lọc thống kê (luôn bao gồm năm hiện tại, năm đang chọn và ít nhất từ 2025).
 */
export function getSelectableYears(selectedYear?: number): number[] {
  const currentYear = new Date().getFullYear();
  const minYear = Math.min(2025, currentYear - 1, selectedYear ?? currentYear);
  const maxYear = Math.max(currentYear + 1, selectedYear ?? currentYear);
  const years: number[] = [];
  for (let y = maxYear; y >= minYear; y--) {
    years.push(y);
  }
  return years;
}

/**
 * Kiểm tra chuỗi ngày (YYYY-MM-DD hoặc ISO) có thuộc tháng/năm chỉ định hay không, tránh lệch múi giờ.
 */
export function matchesMonthYear(
  dateStr: string | undefined | null,
  month: number,
  year: number
): boolean {
  if (!dateStr) return false;
  const trimmed = String(dateStr).trim();
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymdMatch) {
    return Number(ymdMatch[1]) === year && Number(ymdMatch[2]) === month;
  }
  const d = new Date(trimmed);
  if (isNaN(d.getTime())) return false;
  return d.getMonth() + 1 === month && d.getFullYear() === year;
}

/**
 * Tìm số thứ tự mã học viên chuẩn (HS001, HS002, ...) lớn nhất hiện có.
 * Bỏ qua các mã 2 chữ số cũ theo năm sinh (VD: HS18, HS19).
 */
export function getNextStudentCodeNumber(
  existingCodes: Iterable<string | null | undefined>
): number {
  let maxNum = 0;
  for (const raw of existingCodes) {
    if (!raw) continue;
    const trimmed = String(raw).trim();
    const m = trimmed.match(/^HS(\d{3,})$/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

/**
 * Sinh mã học viên mới duy nhất dạng HS001, HS002, ... không bao giờ trùng với danh sách hiện có.
 */
export function generateNextStudentCode(
  existingCodes: Iterable<string | null | undefined>
): string {
  const used = new Set<string>();
  for (const raw of existingCodes) {
    if (raw) used.add(String(raw).trim().toUpperCase());
  }
  let nextNum = getNextStudentCodeNumber(used);
  let candidate = `HS${String(nextNum).padStart(3, "0")}`;
  while (used.has(candidate)) {
    nextNum += 1;
    candidate = `HS${String(nextNum).padStart(3, "0")}`;
  }
  return candidate;
}

// Danh mục các đầu sách tiêu chuẩn của CLB KTTL và đơn giá mặc định
export const STANDARD_BOOKS = [
  { title: "Từng bước Từng bước tập 1", price: 60000 },
  { title: "Từng bước Từng bước tập 2", price: 60000 },
  { title: "Từng bước Từng bước tập 3", price: 60000 },
  { title: "Chiếu hết 1 nước", price: 70000 },
  { title: "Chiếu hết 2 nước", price: 70000 },
  { title: "Chiếu hết 3 nước", price: 70000 },
];

export const DEFAULT_LUNCH_FEE = 50000;

export interface BookItem {
  title: string;
  price: number;
}

const MULTI_BOOKS_PREFIX = "__BOOKS__:";

/**
 * Parse danh sách sách từ một AttendanceRecord (hỗ trợ cả 1 sách truyền thống và nhiều sách JSON).
 */
export function parseRecordBooks(rec?: { bookTitle?: string | null; bookPrice?: number | null }): BookItem[] {
  if (!rec) return [];
  const rawTitle = rec.bookTitle?.trim() || "";
  if (rawTitle.startsWith(MULTI_BOOKS_PREFIX)) {
    try {
      const parsed = JSON.parse(rawTitle.slice(MULTI_BOOKS_PREFIX.length));
      if (Array.isArray(parsed)) {
        return parsed
          .map((b: any) => ({
            title: String(b?.title || "").trim() || "Sách Cờ Vua Bài Tập",
            price: Number(b?.price) || 0,
          }))
          .filter((b) => b.price > 0 || b.title);
      }
    } catch {
      // fallback to single-book format below
    }
  }
  if (rec.bookPrice && rec.bookPrice > 0) {
    return [{ title: rawTitle || "Sách Cờ Vua Bài Tập", price: Number(rec.bookPrice) }];
  }
  return [];
}

/**
 * Serialize danh sách sách thành cặp (bookTitle, bookPrice) tương thích DB hiện tại.
 * 1 sách giữ nguyên dạng phẳng; 2+ sách dùng prefix JSON và bookPrice = tổng tiền sách.
 */
export function serializeBooksToRecord(books: BookItem[]): { bookTitle?: string; bookPrice?: number } {
  const valid = books
    .map((b) => ({
      title: (b.title || "").trim() || "Sách Cờ Vua Bài Tập",
      price: Number(b.price) || 0,
    }))
    .filter((b) => b.price > 0);
  if (valid.length === 0) {
    return { bookTitle: undefined, bookPrice: undefined };
  }
  if (valid.length === 1) {
    return { bookTitle: valid[0].title, bookPrice: valid[0].price };
  }
  return {
    bookTitle: MULTI_BOOKS_PREFIX + JSON.stringify(valid),
    bookPrice: valid.reduce((sum, b) => sum + b.price, 0),
  };
}

export interface BranchData {
  id: string;
  name: string;
  address: string;
  phone: string;
}

export interface UserData {
  id: string;
  name: string;
  email: string;
  phone: string;
  password?: string;
  role: 'ADMIN' | 'COACH';
  systemRole?: 'CHUNHIEM' | 'PHOCHUNHIEM' | 'CHUCOSO' | 'COACH'; // Phân quyền: Chủ nhiệm, Phó chủ nhiệm, Chủ từng cơ sở, HLV
  branchId?: string;
  branchIds?: string[]; // Danh sách các cơ sở HLV dạy (1 HLV có thể dạy tại nhiều cơ sở)
  managedBranchIds?: string[]; // Danh sách các cơ sở HLV làm Chủ nhiệm (1 HLV có thể chủ nhiệm nhiều cơ sở)
  baseRate: number; // 200.000đ/ca
  tuitionRatePercent?: number; // % học phí nhận được (mặc định 50%)
  bookRatePercent?: number; // % tiền sách nhận được (mặc định 30%)
  title?: string;
  experience?: string; // Số năm kinh nghiệm / Thành tích
  bio?: string; // Giới thiệu / triết lý dạy
  bankAccount?: string; // STK nhận thù lao
  bankName?: string; // Tên ngân hàng
  bankId?: string; // Mã ngân hàng (VCB, MB, ...)
  accountHolder?: string; // Chủ tài khoản
  elo?: number; // Hệ số Elo cờ vua của HLV
  fideId?: string; // FIDE ID
  avatar?: string; // Ảnh chân dung
  createdAt?: string;
  hasAdminAccess?: boolean; // Cho phép HLV truy cập trang Quản trị (Admin) khi được Admin cấp quyền
}

export interface ClassroomData {
  id: string;
  name: string;
  level: string; // Nhập môn, Cơ bản, Nâng cao, Đội tuyển, hoặc Tùy chỉnh
  feePerSession: number;
  schedule: string;
  branchId: string;
  customBranchName?: string; // Tên cơ sở/địa điểm riêng của HLV nếu là lớp riêng hoặc tùy chọn
  coachId: string;
  isActive: boolean;
  shareWithAdmin?: boolean; // false = Lớp riêng của HLV (không chia sẻ quyền quản lý & xem với admin)
}

export interface StudentData {
  id: string;
  code: string; // VD: HS001
  fullName: string;
  birthYear?: number;
  gender?: 'Nam' | 'Nữ';
  parentName?: string; // Đã loại bỏ khỏi UI/hệ thống, giữ optional để tương thích ngược
  parentPhone: string;
  currentLevel?: string; // Trình độ học viên đã loại bỏ (chỉ dùng trình độ lớp), giữ optional tương thích
  eloRating?: number; // Đã loại bỏ khỏi UI/hệ thống đánh giá
  notes?: string;
  classIds: string[];
  classJoinedDates?: Record<string, string>; // Ngày học viên tham gia từng lớp (YYYY-MM-DD)
  customFeePerSession?: number | null; // Đơn giá học phí riêng theo từng học viên (ưu đãi, học bổng hoặc kèm riêng)
  avatar?: string; // Ảnh profile học viên (base64 hoặc URL)
  address?: string; // Địa chỉ nhà
  school?: string; // Trường học
  joinDate?: string; // Ngày nhập học (YYYY-MM-DD)
  status?: 'ACTIVE' | 'PAUSED' | 'DROPPED' | 'DELETED' | 'TRIAL'; // Trạng thái học tập (TRIAL = học thử, DELETED = đã xóa ở hồ sơ, giữ lịch sử)
  createdByCoachId?: string; // ID HLV tạo học viên (giúp giữ phạm vi riêng khi học viên chưa xếp lớp)
}

export const TRIAL_NOTE_TAG = "[Học thử]";
export const MAKEUP_NOTE_TAG = "[Học bù]";

/**
 * Chuẩn hóa tên học viên để so khớp trùng lặp (bỏ khoảng trắng thừa, không phân biệt hoa thường)
 */
export function normalizeStudentNameForMatch(name?: string | null): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Chuẩn hóa số điện thoại thực tế để so khớp trùng lặp.
 * Trả về chuỗi rỗng nếu thiếu số (< 8 chữ số) hoặc là số giả lặp 1 chữ số (VD: 1111111111, 0000000000).
 */
export function normalizeRealPhoneForMatch(phone?: string | null): string {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 8) return "";
  if (/^(\d)\1+$/.test(digits)) return "";
  return digits;
}

/**
 * Tìm học viên đã tồn tại trong danh sách trùng CẢ Họ Tên VÀ Số Điện Thoại thực tế.
 */
export function findDuplicateStudentByNameAndPhone<
  T extends { fullName?: string | null; parentPhone?: string | null; status?: string | null }
>(students: T[], fullName?: string | null, parentPhone?: string | null): T | undefined {
  const normName = normalizeStudentNameForMatch(fullName);
  const normPhone = normalizeRealPhoneForMatch(parentPhone);
  if (!normName || !normPhone) return undefined;
  return students.find(
    (s) =>
      s.status !== "DELETED" &&
      normalizeStudentNameForMatch(s.fullName) === normName &&
      normalizeRealPhoneForMatch(s.parentPhone) === normPhone
  );
}

/**
 * Kiểm tra bản ghi điểm danh có phải buổi học thử miễn phí hay không
 */
export function isTrialRecord(rec?: { isTrial?: boolean; coachNote?: string | null }): boolean {
  if (!rec) return false;
  if (rec.isTrial === true) return true;
  const note = (rec.coachNote || "").toLowerCase();
  return note.includes("[học thử]");
}

/**
 * Kiểm tra bản ghi điểm danh có phải buổi học bù thực sự hay không (chỉ khi được gắn nhãn [Học bù]).
 * Học viên cũ từng học chính thức của lớp rồi mới rời/xóa khỏi lớp sau đó sẽ KHÔNG bị coi là học bù.
 */
export function isMakeupRecord(rec?: { isMakeup?: boolean; coachNote?: string | null }): boolean {
  if (!rec) return false;
  if (rec.isMakeup === true) return true;
  const note = (rec.coachNote || "").toLowerCase();
  return note.includes("[học bù]");
}

/**
 * Kiểm tra bản ghi điểm danh có tính học phí hay không (Có mặt và không phải buổi học thử)
 */
export function isPaidPresentRecord(rec?: { status?: string; isTrial?: boolean; coachNote?: string | null }): boolean {
  if (!rec) return false;
  return rec.status === "PRESENT" && !isTrialRecord(rec);
}

/**
 * Kiểm tra học viên đã từng tham gia buổi học thử miễn phí (Có mặt) trước đó chưa
 */
export function hasUsedFreeTrial(studentId: string): { used: boolean; date?: string; className?: string } {
  for (const sess of dataStore.sessions) {
    const rec = sess.records.find((r) => r.studentId === studentId);
    if (rec && rec.status === "PRESENT" && isTrialRecord(rec)) {
      const cls = dataStore.classes.find((c) => c.id === sess.classId);
      return { used: true, date: sess.date, className: cls?.name };
    }
  }
  return { used: false };
}

export interface AttendanceRecordData {
  id: string;
  sessionId: string;
  studentId: string;
  status: 'PRESENT' | 'ABSENT';
  isTrial?: boolean;
  coachNote?: string;
  // Phụ phí phát sách
  bookTitle?: string; // Tên sách được phát cho học viên
  bookPrice?: number; // Giá bìa sách (VNĐ)
  // Phụ phí ăn trưa
  lunchFee?: number; // Tiền ăn trưa (VNĐ)
  // Phụ phí tùy chọn khác
  otherFeeTitle?: string; // Tên phụ phí tùy chọn (Đồng phục, Phí thi đấu,...)
  otherFeePrice?: number; // Tiền phụ phí tùy chọn (VNĐ)
}

export interface AttendanceSessionData {
  id: string;
  classId: string;
  date: string; // YYYY-MM-DD
  topic: string;
  records: AttendanceRecordData[];
}

export interface InvoiceSurchargeItem {
  type: 'BOOK' | 'LUNCH' | 'OTHER';
  title: string;
  amount: number;
  date?: string;
  sessionId?: string;
}

export interface MonthlyInvoiceData {
  id: string;
  invoiceCode: string;
  classId: string;
  studentId: string;
  month: number;
  year: number;
  presentCount: number;
  feePerSession: number;
  tuitionAmount?: number; // presentCount * feePerSession (học phí theo số buổi học)
  surchargeAmount?: number; // Tổng phụ phí (sách + ăn trưa + khác)
  surcharges?: InvoiceSurchargeItem[]; // Danh sách chi tiết các khoản phụ phí
  totalAmount: number; // tuitionAmount + surchargeAmount
  status: 'PENDING' | 'PAID';
  zaloSentAt?: string;
  zaloFailedAt?: string;
  zaloFailReason?: string;
  vietQrUrl?: string;
  createdAt: string;
}

export interface BookDistributionData {
  id: string;
  coachId: string;
  coachName?: string;
  bookTitle: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  takenDate?: string; // YYYY-MM-DD (có thể để trống)
  classId?: string; // có thể để trống
  className?: string; // có thể để trống
  note?: string; // Ghi chú / nơi phát
  source: 'DIRECT_PURCHASE' | 'CLASS_ATTENDANCE'; // HLV mua/lấy ngoài hoặc Tự động tổng hợp từ điểm danh
  createdAt: string;
}

export interface StudentEvaluationData {
  id: string;
  studentId: string;
  month: number;
  year: number;
  opening: number; // 1 - 5 sao
  tactics: number;
  calculation: number;
  endgame: number;
  generalNote?: string;
}

export interface BankConfig {
  bankId: string;
  bankAccount: string;
  bankName: string;
  accountHolder: string;
  qrTemplate?: 'compact2' | 'compact' | 'qr_only' | 'print';
  customQrImage?: string; // Ảnh mã QR tùy chỉnh tải lên (Base64)
  useCustomQr?: boolean; // Tùy chọn ưu tiên ảnh QR tải lên
}

export type ReceiptTemplateType = 'CLUB' | 'PRIVATE';

export interface ReceiptTemplateConfig {
  organizationName: string;
  greetingTemplate: string;
  titleTemplate: string;
  bodyTemplate: string;
  footerNote: string;
}

export interface ZaloConfig {
  organizationName?: string;
  greetingTemplate?: string;
  titleTemplate: string;
  bodyTemplate: string;
  footerNote: string;
  privateTemplate?: ReceiptTemplateConfig;
  appId?: string;
  secretKey?: string;
  oaId?: string;
}

export type TaskCategory = 'CHUYEN_MON' | 'GIAO_AN' | 'TUYEN_SINH' | 'SU_KIEN' | 'CO_SO' | 'KHAC';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type TaskStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED_PENDING_REVIEW' | 'APPROVED' | 'REJECTED';

export interface TaskData {
  id: string;
  title: string;
  description: string;
  category: TaskCategory;
  priority: TaskPriority;
  status: TaskStatus;
  kpiPoints: number; // 5 - 100
  dueDate: string; // YYYY-MM-DD
  branchId?: string;
  assigneeId: string; // ID HLV
  creatorId?: string; // ID Quản lý giao việc
  creatorName?: string;
  reportNote?: string; // Báo cáo kết quả của HLV
  reportAttachments?: string; // Link/chứng minh kết quả
  submittedAt?: string;
  reviewedAt?: string;
  reviewerId?: string;
  reviewFeedback?: string;
  isCompletedOnTime?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type NotificationType =
  | 'TASK_ASSIGNED'
  | 'TASK_SUBMITTED'
  | 'TASK_APPROVED'
  | 'TASK_REJECTED'
  | 'SYSTEM'
  | 'PAYROLL';

export interface NotificationData {
  id: string;
  userId: string; // ID người nhận, hoặc "ALL_ADMIN", "ALL_COACH"
  title: string;
  message: string;
  type: NotificationType;
  link?: string;
  taskId?: string;
  isRead: boolean;
  createdAt: string;
}


// Khởi tạo cơ sở dữ liệu mẫu ban đầu theo đúng chuẩn web kientuongtuonglai.com
export const initialBranches: BranchData[] = [
  {
    id: "branch-1",
    name: "Cơ sở Bạch Mai",
    address: "Số 257 Bạch Mai, Phường Bạch Mai, TP Hà Nội (Ngã tư Bạch Mai – Lê Thanh Nghị – Thanh Nhàn)",
    phone: "0968.543.141",
  },
  {
    id: "branch-2",
    name: "Cơ sở Thái Hà",
    address: "Số 111 ngõ 98 Thái Hà, Phường Trung Liệt, Quận Đống Đa, TP Hà Nội",
    phone: "0968.543.141",
  },
  {
    id: "branch-3",
    name: "Cơ sở Cầu Giấy",
    address: "Số 1 ngách 42, ngõ 106 Hoàng Quốc Việt, Quận Cầu Giấy, TP Hà Nội",
    phone: "0983.585.499",
  },
  {
    id: "branch-4",
    name: "Cơ sở Trương Định",
    address: "Tầng 2, Tòa CT2B (lối lên sảnh văn phòng dịch vụ), KĐT Nam Đô, 609 Trương Định, Hoàng Mai, Hà Nội",
    phone: "0916.611.258",
  },
  {
    id: "branch-5",
    name: "Cơ sở Láng Hạ",
    address: "Nhà 101B ngõ 111 Láng Hạ, Phường Láng Hạ, Quận Đống Đa, TP Hà Nội",
    phone: "0342.666.688",
  },
  {
    id: "branch-6",
    name: "Cơ sở Hà Đông",
    address: "Liền kề 07 Lô 4, KĐT Nam La Khê, 368B Quang Trung, Quận Hà Đông, TP Hà Nội",
    phone: "0968.543.141",
  },
  {
    id: "branch-7",
    name: "Cơ sở Gamuda Gardens",
    address: "Tầng 4, Số 10 đường 2.2, Gamuda Gardens, Phường Trần Phú, Quận Hoàng Mai, TP Hà Nội",
    phone: "0869.310.200",
  },
  {
    id: "branch-8",
    name: "Cơ sở Nguyễn Tuân",
    address: "Liền kề 03-32 KĐT số 90 Nguyễn Tuân, Phường Thanh Xuân Trung, Quận Thanh Xuân, TP Hà Nội",
    phone: "0968.543.141",
  },
  {
    id: "branch-private",
    name: "Lớp riêng của HLV (Dạy kèm / Gia sư / Online)",
    address: "Tại nhà học viên / Online / Địa điểm riêng",
    phone: "",
  },
];

// Hàm làm sạch tên cơ sở để đảm bảo không chứa tiền tố "Cơ sở 1-8"
export function cleanBranchName(name?: string): string {
  if (!name) return "";
  let cleaned = name.trim();
  cleaned = cleaned
    .replace(/^Cơ sở\s*[1-8]\s*[–-]\s*(Phố\s*|KĐT\s*)?/i, "Cơ sở ")
    .replace(/^Cơ sở\s*[1-8]\s*:\s*/i, "Cơ sở ");

  if (cleaned.includes("Bạch Mai")) return "Cơ sở Bạch Mai";
  if (cleaned.includes("Thái Hà")) return "Cơ sở Thái Hà";
  if (cleaned.includes("Hoàng Quốc Việt") || cleaned.includes("Cầu Giấy")) return "Cơ sở Cầu Giấy";
  if (cleaned.includes("Trương Định")) return "Cơ sở Trương Định";
  if (cleaned.includes("Láng Hạ")) return "Cơ sở Láng Hạ";
  if (cleaned.includes("Quang Trung") || cleaned.includes("Hà Đông")) return "Cơ sở Hà Đông";
  if (cleaned.toLowerCase().includes("gamuda")) return "Cơ sở Gamuda Gardens";
  if (cleaned.includes("Nguyễn Tuân") || cleaned.includes("Thanh Xuân")) return "Cơ sở Nguyễn Tuân";
  if (cleaned.includes("Lớp riêng của HLV")) return "Lớp riêng của HLV";

  return cleaned;
}

export const initialUsers: UserData[] = [
  {
    id: "2054bdb5-6e30-4d7b-b6f5-b041ccc6cb77",
    name: "Ban Chủ Nhiệm CLB",
    email: "admin@kttll.vn",
    phone: "0904.555.666",
    role: "ADMIN",
    systemRole: "CHUNHIEM",
    baseRate: 0,
    tuitionRatePercent: 50,
    bookRatePercent: 30,
    title: "Chủ nhiệm CLB",
    hasAdminAccess: true,
  },
  {
    id: "user-coach-1",
    name: "GM Bùi Vinh",
    email: "hlv1@kttll.vn",
    phone: "0912.345.678",
    role: "COACH",
    systemRole: "PHOCHUNHIEM",
    branchId: "branch-1",
    baseRate: 250000,
    tuitionRatePercent: 55,
    bookRatePercent: 35,
    title: "Đại Kiện Tướng Quốc Tế",
    hasAdminAccess: true,
  },
  {
    id: "00477341-c15a-430a-8d1f-a64e39c03a9c",
    name: "HLV Trần Huyền Trang",
    email: "trantrang66c@gmail.com",
    phone: "0833.599.495",
    role: "COACH",
    systemRole: "CHUCOSO",
    branchId: "branch-3",
    baseRate: 200000,
    tuitionRatePercent: 50,
    bookRatePercent: 30,
    title: "HLV Quốc gia • Quản lý CS Hoàng Quốc Việt",
    hasAdminAccess: true,
  },
];

export const initialClasses: ClassroomData[] = [];

export const initialStudents: StudentData[] = [];

export const initialSessions: AttendanceSessionData[] = [];

export const initialEvaluations: StudentEvaluationData[] = [];

export const initialBankConfig: BankConfig = {
  bankId: "MB",
  bankAccount: "04092004369",
  bankName: "Ngân hàng TMCP Quân Đội (MBBank)",
  accountHolder: "TRAN HUYEN TRANG",
  qrTemplate: "compact2",
};

export const DEFAULT_CLUB_RECEIPT_TEMPLATE: ReceiptTemplateConfig = {
  organizationName: "CLB Cờ Vua Kiện Tướng Tương Lai (KTTL)",
  greetingTemplate:
    "CLB Cờ vua Kiện Tướng Tương Lai gửi Quý phụ huynh Thẻ Báo Học Phí tháng {month}/{year} của em {studentName} ({studentCode}).",
  titleTemplate: "[KTTL] THÔNG BÁO HỌC PHÍ THÁNG {month}/{year}",
  bodyTemplate:
    "Kính gửi phụ huynh em {studentName}, CLB Cờ vua Kiện Tướng Tương Lai xin gửi bảng tổng kết học phí tháng {month}/{year}.",
  footerNote:
    "Lưu ý: Quý phụ huynh vui lòng thanh toán đúng cú pháp để hệ thống đối soát tự động. Mọi thắc mắc xin liên hệ Hotline CLB: 0904.555.666.",
};

export const DEFAULT_PRIVATE_RECEIPT_TEMPLATE: ReceiptTemplateConfig = {
  organizationName: "Lớp Cờ Vua Kèm Riêng HLV",
  greetingTemplate:
    "Gửi Quý phụ huynh Thẻ Báo Học Phí tháng {month}/{year} của em {studentName} ({studentCode}).",
  titleTemplate: "THÔNG BÁO HỌC PHÍ THÁNG {month}/{year}",
  bodyTemplate:
    "Kính gửi phụ huynh em {studentName}, thầy/cô xin gửi bảng tổng kết học phí tháng {month}/{year}.",
  footerNote:
    "Quý phụ huynh vui lòng kiểm tra số buổi học và chuyển khoản theo thông tin trên phiếu. Xin chân thành cảm ơn!",
};

export const initialZaloConfig: ZaloConfig = {
  organizationName: DEFAULT_CLUB_RECEIPT_TEMPLATE.organizationName,
  greetingTemplate: DEFAULT_CLUB_RECEIPT_TEMPLATE.greetingTemplate,
  titleTemplate: DEFAULT_CLUB_RECEIPT_TEMPLATE.titleTemplate,
  bodyTemplate: DEFAULT_CLUB_RECEIPT_TEMPLATE.bodyTemplate,
  footerNote: DEFAULT_CLUB_RECEIPT_TEMPLATE.footerNote,
  privateTemplate: { ...DEFAULT_PRIVATE_RECEIPT_TEMPLATE },
};

export const initialTasks: TaskData[] = [];

export const initialNotifications: NotificationData[] = [];

export const initialBookDistributions: BookDistributionData[] = [];

/**
 * Singleton DataStore State Manager
 */
class InMemoryDataStore {
  public branches: BranchData[] = [...initialBranches];
  public users: UserData[] = [...initialUsers];
  public deletedCoachIds: string[] = [];
  public classes: ClassroomData[] = [...initialClasses];
  public students: StudentData[] = [...initialStudents];
  public sessions: AttendanceSessionData[] = [...initialSessions];
  public bookDistributions: BookDistributionData[] = [...initialBookDistributions];
  public evaluations: StudentEvaluationData[] = [...initialEvaluations];
  public bankConfig: BankConfig = { ...initialBankConfig };
  public coachBankConfigs: Record<string, BankConfig> = {};
  public zaloConfig: ZaloConfig = { ...initialZaloConfig };
  public tasks: TaskData[] = [...initialTasks];
  public notifications: NotificationData[] = [...initialNotifications];
  public invoices: MonthlyInvoiceData[] = [];
  public cachedInvoiceStatuses: Record<string, "PENDING" | "PAID"> = {};
  public cachedZaloSentAt: Record<string, string> = {};
  public cachedZaloFailed: Record<string, { failedAt: string; reason: string }> = {};
  private lastCalculatedMonth: number = getPreviousMonthYear().month;
  private lastCalculatedYear: number = getPreviousMonthYear().year;

  constructor() {
    const { month, year } = getPreviousMonthYear();
    this.lastCalculatedMonth = month;
    this.lastCalculatedYear = year;
    this.normalizeCoachData();
    this.loadCachedInvoiceStatuses();
    this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
    this.loadFromLocalStorage();
    // Đảm bảo không tồn tại dữ liệu demo / test nào
    this.bookDistributions = this.bookDistributions.filter((d) => !d.id.startsWith("dist-demo"));
    this.tasks = this.tasks.filter((t) => !t.id.startsWith("task-demo") && !t.id.startsWith("task-test") && !t.title.toLowerCase().includes("test"));
    this.notifications = this.notifications.filter((n) => !n.id.startsWith("notif-demo") && !n.id.startsWith("notif-test") && !n.title.toLowerCase().includes("test"));
  }

  // Tự động lưu dữ liệu vào localStorage trên trình duyệt để không bị mất khi F5
  public saveToLocalStorage() {
    if (typeof window === "undefined") return;
    try {
      const zaloSentMap: Record<string, string> = { ...this.cachedZaloSentAt };
      const zaloFailedMap: Record<string, { failedAt: string; reason: string }> = { ...this.cachedZaloFailed };
      const invoiceStatusMap: Record<string, "PENDING" | "PAID"> = { ...this.cachedInvoiceStatuses };
      this.invoices.forEach((inv) => {
        if (inv.zaloSentAt) {
          zaloSentMap[inv.id] = inv.zaloSentAt;
          zaloSentMap[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`] = inv.zaloSentAt;
          delete zaloFailedMap[inv.id];
          delete zaloFailedMap[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`];
        } else if (inv.zaloFailedAt) {
          const failEntry = {
            failedAt: inv.zaloFailedAt,
            reason: inv.zaloFailReason || "Không tìm thấy / Zalo không cho phép tìm kiếm qua SĐT",
          };
          zaloFailedMap[inv.id] = failEntry;
          zaloFailedMap[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`] = failEntry;
        }
        if (inv.status) {
          invoiceStatusMap[inv.id] = inv.status;
          invoiceStatusMap[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`] = inv.status;
          invoiceStatusMap[`${inv.studentId}_${inv.month}_${inv.year}`] = inv.status;
          this.cachedInvoiceStatuses[inv.id] = inv.status;
          this.cachedInvoiceStatuses[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`] = inv.status;
          this.cachedInvoiceStatuses[`${inv.studentId}_${inv.month}_${inv.year}`] = inv.status;
        }
      });

      const payload = {
        users: this.users,
        deletedCoachIds: this.deletedCoachIds,
        classes: this.classes,
        students: this.students,
        branches: this.branches,
        sessions: this.sessions,
        bookDistributions: this.bookDistributions,
        tasks: this.tasks,
        notifications: this.notifications,
        bankConfig: this.bankConfig,
        coachBankConfigs: this.coachBankConfigs,
        zaloConfig: this.zaloConfig,
        zaloSentMap,
        zaloFailedMap,
        invoiceStatusMap,
      };
      localStorage.setItem("kttll_datastore", JSON.stringify(payload));
      localStorage.setItem("kttll_invoice_statuses", JSON.stringify(invoiceStatusMap));
      localStorage.setItem("kttll_deleted_coaches", JSON.stringify(this.deletedCoachIds));
    } catch (e) {
      console.warn("Không thể lưu kttll_datastore vào localStorage", e);
    }
  }

  // Tải trước cache trạng thái đóng học phí từ localStorage
  public loadCachedInvoiceStatuses() {
    if (typeof window === "undefined") return;
    try {
      const rawStatuses = localStorage.getItem("kttll_invoice_statuses");
      if (rawStatuses) {
        this.cachedInvoiceStatuses = { ...this.cachedInvoiceStatuses, ...JSON.parse(rawStatuses) };
      }
      const rawStore = localStorage.getItem("kttll_datastore");
      if (rawStore) {
        const parsed = JSON.parse(rawStore);
        if (parsed.invoiceStatusMap && typeof parsed.invoiceStatusMap === "object") {
          this.cachedInvoiceStatuses = { ...this.cachedInvoiceStatuses, ...parsed.invoiceStatusMap };
        }
      }
    } catch (e) {
      console.warn("Lỗi đọc kttll_invoice_statuses từ localStorage:", e);
    }
  }

  // Tự động nạp dữ liệu từ localStorage
  public loadFromLocalStorage() {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem("kttll_datastore");
      if (!raw) return;
      const data = JSON.parse(raw);
      // Tải danh sách HLV đã bị xóa để đảm bảo không bị khôi phục lại khi load/sync
      const rawDeleted = localStorage.getItem("kttll_deleted_coaches");
      if (rawDeleted) {
        try {
          this.deletedCoachIds = JSON.parse(rawDeleted);
        } catch (e) {}
      }
      if (data.deletedCoachIds && Array.isArray(data.deletedCoachIds)) {
        this.deletedCoachIds = Array.from(new Set([...this.deletedCoachIds, ...data.deletedCoachIds]));
      }

      if (data.users && Array.isArray(data.users)) {
        data.users.forEach((u: UserData) => {
          if (this.deletedCoachIds.includes(u.id) || (u.email && this.deletedCoachIds.includes(u.email))) {
            return;
          }
          const idx = this.users.findIndex((x) => x.id === u.id || x.email === u.email);
          if (idx >= 0) this.users[idx] = { ...this.users[idx], ...u };
          else this.users.push(u);
        });
      }

      // Lọc bỏ triệt để các user trong deletedCoachIds
      if (this.deletedCoachIds.length > 0) {
        this.users = this.users.filter(
          (u) => !this.deletedCoachIds.includes(u.id) && !this.deletedCoachIds.includes(u.email)
        );
      }
      if (data.students && Array.isArray(data.students)) {
        data.students.forEach((s: StudentData) => {
          const idx = this.students.findIndex((x) => x.id === s.id);
          if (idx >= 0) this.students[idx] = { ...this.students[idx], ...s };
          else this.students.push(s);
        });
      }
      if (data.classes && Array.isArray(data.classes)) {
        const demoClassIds = ["class-2", "class-3", "class-4", "class-7"];
        data.classes.forEach((c: ClassroomData) => {
          if (demoClassIds.includes(c.id)) return;
          const idx = this.classes.findIndex((x) => x.id === c.id);
          if (idx >= 0) this.classes[idx] = { ...this.classes[idx], ...c };
          else this.classes.push(c);
        });
      }
      if (data.sessions && Array.isArray(data.sessions)) {
        data.sessions.forEach((sess: AttendanceSessionData) => {
          const idx = this.sessions.findIndex((s) => s.id === sess.id || (s.classId === sess.classId && s.date === sess.date));
          if (idx >= 0) this.sessions[idx] = { ...this.sessions[idx], ...sess };
          else this.sessions.push(sess);
        });
      }
      if (data.bookDistributions && Array.isArray(data.bookDistributions)) {
        this.bookDistributions = data.bookDistributions.filter(
          (d: BookDistributionData) => !d.id.startsWith("dist-demo")
        );
      }
      if (data.tasks && Array.isArray(data.tasks)) {
        this.tasks = data.tasks.filter(
          (t: TaskData) => !t.id.startsWith("task-demo") && !t.id.startsWith("task-test") && !t.title.toLowerCase().includes("test")
        );
      }
      if (data.notifications && Array.isArray(data.notifications)) {
        this.notifications = data.notifications.filter(
          (n: NotificationData) => !n.id.startsWith("notif-demo") && !n.id.startsWith("notif-test") && !n.title.toLowerCase().includes("test")
        );
      }
      if (data.bankConfig) {
        this.bankConfig = { ...this.bankConfig, ...data.bankConfig };
      }
      if (data.coachBankConfigs && typeof data.coachBankConfigs === "object") {
        this.coachBankConfigs = { ...this.coachBankConfigs, ...data.coachBankConfigs };
      }
      if (data.zaloConfig) {
        this.zaloConfig = { ...this.zaloConfig, ...data.zaloConfig };
      }
      this.loadCachedInvoiceStatuses();
      this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);

      // Phục hồi trạng thái đã gửi Zalo
      if (data.zaloSentMap && typeof data.zaloSentMap === "object") {
        this.cachedZaloSentAt = { ...this.cachedZaloSentAt, ...data.zaloSentMap };
        this.invoices.forEach((inv) => {
          const direct = data.zaloSentMap[inv.id];
          const composite = data.zaloSentMap[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`];
          if (direct) inv.zaloSentAt = direct;
          else if (composite) inv.zaloSentAt = composite;
        });
      }

      // Phục hồi trạng thái gửi Zalo thất bại (cần gửi thủ công)
      if (data.zaloFailedMap && typeof data.zaloFailedMap === "object") {
        this.cachedZaloFailed = { ...this.cachedZaloFailed, ...data.zaloFailedMap };
        this.invoices.forEach((inv) => {
          if (inv.zaloSentAt) return;
          const direct = data.zaloFailedMap[inv.id];
          const composite = data.zaloFailedMap[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`];
          const studentMonth = data.zaloFailedMap[`${inv.studentId}_${inv.month}_${inv.year}`];
          const found = direct || composite || studentMonth;
          if (found?.failedAt) {
            inv.zaloFailedAt = found.failedAt;
            inv.zaloFailReason = found.reason;
          }
        });
      }

      // Phục hồi trạng thái thanh toán học phí (đã đóng / chờ đóng)
      if (data.invoiceStatusMap && typeof data.invoiceStatusMap === "object") {
        this.cachedInvoiceStatuses = { ...this.cachedInvoiceStatuses, ...data.invoiceStatusMap };
        this.invoices.forEach((inv) => {
          const direct = data.invoiceStatusMap[inv.id];
          const composite = data.invoiceStatusMap[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`];
          const studentMonth = data.invoiceStatusMap[`${inv.studentId}_${inv.month}_${inv.year}`];
          const s = direct || composite || studentMonth;
          if (s) inv.status = s;
        });
      }
    } catch (e) {
      console.warn("Không thể đọc kttll_datastore từ localStorage", e);
    }
  }

  // Chuẩn hóa dữ liệu HLV mẫu và danh sách cơ sở
  public normalizeCoachData() {
    for (const u of this.users) {
      const canonical = resolveCanonicalCoachId(u.id || u.email);
      if (canonical === "user-coach-2") {
        u.name = "HLV Trần Huyền Trang";
        u.title = "HLV Quốc gia";
        u.hasAdminAccess = true;
      } else if (canonical === "user-coach-1") {
        u.name = "GM Bùi Vinh";
        u.title = "Đại Kiện Tướng Quốc Tế";
        u.hasAdminAccess = true;
      } else if (canonical === "user-admin") {
        u.hasAdminAccess = true;
      }
      if (u.name && u.name.includes("ĐKT")) {
        u.name = u.name.replace(/ĐKT/g, "GM");
      }
    }

    // Chuẩn hóa tên toàn bộ 8 cơ sở, tuyệt đối không để tiền tố "Cơ sở 1-8"
    initialBranches.forEach((ib) => {
      const existing = this.branches.find((b) => b.id === ib.id);
      if (existing) {
        existing.name = ib.name;
        existing.address = ib.address;
        existing.phone = ib.phone;
      } else {
        this.branches.push(ib);
      }
    });

    for (const b of this.branches) {
      b.name = cleanBranchName(b.name);
    }

    // Chuẩn hóa loại bỏ trình độ Vỡ Lòng, chuyển sang Nhập môn hoặc Cơ bản và gán shareWithAdmin
    for (const c of this.classes) {
      if (c.level === "Vỡ lòng") {
        c.level = "Nhập môn";
      }
      if (c.name.includes("Vỡ Lòng")) {
        c.name = c.name.replace(/Vỡ Lòng/g, "Nhập Môn");
      }
      if (c.shareWithAdmin === undefined) {
        c.shareWithAdmin = c.id === "class-7" ? false : true;
      }
    }
    for (const s of this.students) {
      if (s.currentLevel === "Vỡ lòng") {
        s.currentLevel = "Nhập môn";
      }
    }
  }

  // Cập nhật thông tin toàn diện của Huấn luyện viên
  public updateCoach(coachId: string, data: Partial<UserData>) {
    const coach = this.users.find((u) => u.id === coachId);
    if (coach) {
      Object.assign(coach, data);
      if (data.bankName || data.bankAccount || data.accountHolder || data.bankId) {
        const resolved = resolveBank(data.bankId || coach.bankId, data.bankName || coach.bankName);
        coach.bankId = resolved.id;
        this.coachBankConfigs[coachId] = {
          bankId: resolved.id,
          bankAccount: coach.bankAccount || this.bankConfig.bankAccount,
          bankName: coach.bankName || resolved.name,
          accountHolder: (coach.accountHolder || coach.name || "").trim().toUpperCase(),
          qrTemplate: this.bankConfig.qrTemplate || "compact2",
          customQrImage: this.coachBankConfigs[coachId]?.customQrImage,
          useCustomQr: this.coachBankConfigs[coachId]?.useCustomQr,
        };
      }
      this.saveToLocalStorage();
      return coach;
    }
    return null;
  }

  // Cấp hoặc thu hồi quyền truy cập Admin cho Huấn luyện viên
  public setCoachAdminAccess(coachId: string, hasAccess: boolean) {
    const coach = this.users.find((u) => u.id === coachId);
    if (coach) {
      coach.hasAdminAccess = hasAccess;
      this.saveToLocalStorage();
      return coach;
    }
    return null;
  }

  // Đăng ký Huấn luyện viên mới (Hoàn toàn sạch dữ liệu mẫu, không tạo lớp hoặc học sinh ảo)
  public registerCoach(data: Omit<UserData, "id" | "role"> & { password?: string }) {
    const coachId = `user-coach-${Date.now()}`;
    const newCoach: UserData = {
      ...data,
      id: coachId,
      role: "COACH",
      baseRate: data.baseRate || 200000,
      title: data.title || "HLV Quốc gia",
      createdAt: new Date().toISOString(),
    };
    this.users.push(newCoach);

    // Không tự động tạo lớp học mẫu hay học viên mẫu để tài khoản người dùng mới đăng ký hoàn toàn sạch sẽ.
    this.saveToLocalStorage();
    return newCoach;
  }

  // Dọn dẹp toàn bộ dữ liệu mẫu (các lớp học, học sinh, điểm danh, hóa đơn mẫu)
  public cleanDemoData() {
    const demoClassIds = ["class-1", "class-2", "class-3", "class-4"];
    const demoStudentIds = initialStudents.map((s) => s.id);
    const demoSessionIds = initialSessions.map((s) => s.id);

    this.classes = this.classes.filter(
      (c) => !demoClassIds.includes(c.id) && !c.id.startsWith("class-demo")
    );
    this.students = this.students.filter((s) => !demoStudentIds.includes(s.id));
    this.sessions = this.sessions.filter(
      (sess) => !demoSessionIds.includes(sess.id) && !demoClassIds.includes(sess.classId)
    );
    this.evaluations = this.evaluations.filter((ev) => !demoStudentIds.includes(ev.studentId));
    this.invoices = this.invoices.filter(
      (inv) => !demoClassIds.includes(inv.classId) && !demoStudentIds.includes(inv.studentId)
    );
    this.bookDistributions = this.bookDistributions.filter(
      (d) => !d.id.startsWith("dist-demo")
    );
    this.tasks = this.tasks.filter(
      (t) => !t.id.startsWith("task-demo") && !t.id.startsWith("task-test") && !t.title.toLowerCase().includes("test")
    );
    this.notifications = this.notifications.filter(
      (n) => !n.id.startsWith("notif-demo") && !n.id.startsWith("notif-test") && !n.title.toLowerCase().includes("test")
    );

    this.saveToLocalStorage();
  }

  // Khôi phục lại dữ liệu mẫu cho mục đích demo
  public restoreDemoData() {
    initialClasses.forEach((ic) => {
      if (!this.classes.some((c) => c.id === ic.id)) this.classes.push(ic);
    });
    initialStudents.forEach((is) => {
      if (!this.students.some((s) => s.id === is.id)) this.students.push(is);
    });
    initialSessions.forEach((isess) => {
      if (!this.sessions.some((s) => s.id === isess.id)) this.sessions.push(isess);
    });
    initialEvaluations.forEach((iev) => {
      if (!this.evaluations.some((e) => e.id === iev.id)) this.evaluations.push(iev);
    });
    this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
    this.saveToLocalStorage();
  }

  // Đồng bộ toàn diện dữ liệu trực tiếp từ Supabase PostgreSQL
  public async syncWithDatabase(): Promise<boolean> {
    try {
      if (typeof window === "undefined") return false;
      let syncUrl = "/api/sync";
      try {
        const storedUser = localStorage.getItem("kttll_user");
        const pathname = window.location?.pathname || "";
        if (storedUser) {
          const u = JSON.parse(storedUser);
          const isCoachRoute = pathname.startsWith("/coach");
          const isCoachOnly = u.role === "COACH" && !u.hasAdminAccess;
          if ((isCoachRoute || isCoachOnly) && (u.id || u.email)) {
            const params = new URLSearchParams();
            if (u.id) params.set("coachId", String(u.id));
            if (u.email) params.set("coachEmail", String(u.email));
            syncUrl = `/api/sync?${params.toString()}`;
          }
        }
      } catch (e) {}

      const res = await fetch(syncUrl, { cache: "no-store" });
      if (!res.ok) return false;
      const json = await res.json();
      if (json.success && json.data) {
        const { branches, users, classes, students, sessions } = json.data;
        if (Array.isArray(branches) && branches.length > 0) {
          this.branches = branches.map((b) => ({
            ...b,
            name: cleanBranchName(b.name),
          }));
          if (!this.branches.some((b) => b.id === "branch-private")) {
            this.branches.push({
              id: "branch-private",
              name: "Lớp riêng của HLV (Dạy kèm / Gia sư / Online)",
              address: "Tại nhà học viên / Online / Địa điểm riêng",
              phone: "",
            });
          }
        }
        if (Array.isArray(users) && users.length > 0) {
          // Lọc bỏ bất kỳ user nào nằm trong danh sách HLV đã xóa
          this.users = users.filter(
            (u) => !this.deletedCoachIds.includes(u.id) && !this.deletedCoachIds.includes(u.email)
          );
        }
        if (Array.isArray(classes)) {
          const dbClassIds = new Set(classes.map((c: any) => c.id));
          const demoClassIds = ["class-1", "class-2", "class-3", "class-4", "class-7"];
          const pendingClasses = this.classes.filter(
            (c) => c.id.startsWith("class-") && !dbClassIds.has(c.id) && !demoClassIds.includes(c.id)
          );
          this.classes = [...classes, ...pendingClasses];
        }
        if (Array.isArray(students)) {
          const dbStudentIds = new Set(students.map((s: any) => s.id));
          const pendingStudents = this.students.filter(
            (s) => s.id.startsWith("std-") && !dbStudentIds.has(s.id)
          );
          this.students = [...students, ...pendingStudents];
        }
        if (Array.isArray(sessions)) this.sessions = sessions;
        if (Array.isArray(json.data.invoices)) {
          json.data.invoices.forEach((inv: any) => {
            const composite = `${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`;
            const studentMonth = `${inv.studentId}_${inv.month}_${inv.year}`;
            const localMatch = this.invoices.find(
              (localInv) =>
                localInv.classId === inv.classId &&
                localInv.studentId === inv.studentId &&
                localInv.month === inv.month &&
                localInv.year === inv.year
            );
            if (inv.status) {
              this.cachedInvoiceStatuses[composite] = inv.status;
              this.cachedInvoiceStatuses[inv.id] = inv.status;
              if (localMatch) {
                localMatch.status = inv.status;
                this.cachedInvoiceStatuses[localMatch.id] = inv.status;
              }
              if (!this.cachedInvoiceStatuses[studentMonth]) {
                this.cachedInvoiceStatuses[studentMonth] = inv.status;
              }
            }
            if (inv.zaloSentAt) {
              const isoSent =
                typeof inv.zaloSentAt === "string"
                  ? inv.zaloSentAt
                  : new Date(inv.zaloSentAt).toISOString();
              this.cachedZaloSentAt[composite] = isoSent;
              this.cachedZaloSentAt[inv.id] = isoSent;
              delete this.cachedZaloFailed[composite];
              delete this.cachedZaloFailed[inv.id];
              delete this.cachedZaloFailed[studentMonth];
              if (localMatch) {
                localMatch.zaloSentAt = isoSent;
                delete localMatch.zaloFailedAt;
                delete localMatch.zaloFailReason;
                this.cachedZaloSentAt[localMatch.id] = isoSent;
                delete this.cachedZaloFailed[localMatch.id];
              }
              this.cachedZaloSentAt[studentMonth] = isoSent;
            } else if (inv.zaloFailedAt) {
              const isoFailed =
                typeof inv.zaloFailedAt === "string"
                  ? inv.zaloFailedAt
                  : new Date(inv.zaloFailedAt).toISOString();
              const failEntry = {
                failedAt: isoFailed,
                reason: inv.zaloFailReason || "Tài khoản Zalo không cho phép tìm kiếm / Không tìm thấy SĐT",
              };
              this.cachedZaloFailed[composite] = failEntry;
              this.cachedZaloFailed[inv.id] = failEntry;
              this.cachedZaloFailed[studentMonth] = failEntry;
              if (localMatch && !localMatch.zaloSentAt) {
                localMatch.zaloFailedAt = failEntry.failedAt;
                localMatch.zaloFailReason = failEntry.reason;
                this.cachedZaloFailed[localMatch.id] = failEntry;
              }
            } else {
              delete this.cachedZaloFailed[composite];
              delete this.cachedZaloFailed[inv.id];
              if (localMatch) {
                delete localMatch.zaloFailedAt;
                delete localMatch.zaloFailReason;
                delete this.cachedZaloFailed[localMatch.id];
              }
            }
          });
        }
        if (json.data.settings && typeof json.data.settings === "object") {
          const srvSettings = json.data.settings;
          if (srvSettings.bankConfig && typeof srvSettings.bankConfig === "object") {
            const resolved = resolveBank(
              srvSettings.bankConfig.bankId || this.bankConfig.bankId,
              srvSettings.bankConfig.bankName || this.bankConfig.bankName
            );
            this.bankConfig = {
              ...this.bankConfig,
              ...srvSettings.bankConfig,
              bankId: resolved.id,
              bankName: srvSettings.bankConfig.bankName || resolved.name,
            };
          }
          if (srvSettings.coachBankConfigs && typeof srvSettings.coachBankConfigs === "object") {
            for (const [cid, cfg] of Object.entries(srvSettings.coachBankConfigs)) {
              if (!cfg || typeof cfg !== "object") continue;
              const typedCfg = cfg as Partial<BankConfig>;
              const resolved = resolveBank(typedCfg.bankId, typedCfg.bankName);
              this.coachBankConfigs[cid] = {
                ...this.getCoachBankConfig(cid),
                ...typedCfg,
                bankId: resolved.id,
                bankName: typedCfg.bankName || resolved.name,
              };
            }
          }
          if (srvSettings.zaloConfig && typeof srvSettings.zaloConfig === "object") {
            const z = srvSettings.zaloConfig as Partial<ZaloConfig>;
            const { privateTemplate, ...restZ } = z;
            this.zaloConfig = {
              ...initialZaloConfig,
              ...restZ,
              privateTemplate: {
                ...DEFAULT_PRIVATE_RECEIPT_TEMPLATE,
                ...(privateTemplate || {}),
              },
            };
            try {
              if (this.zaloConfig.greetingTemplate) {
                localStorage.setItem("kttl_zalo_greeting_template", this.zaloConfig.greetingTemplate);
              }
            } catch (e) {}
          }
          if (srvSettings.sendGreeting !== undefined) {
            try {
              localStorage.setItem("kttl_zalo_send_greeting", String(Boolean(srvSettings.sendGreeting)));
            } catch (e) {}
          }
        }
        this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
        this.saveToLocalStorage();
        return true;
      }
    } catch (err) {
      console.warn("Lỗi đồng bộ dữ liệu từ Supabase:", err);
    }
    return false;
  }

  // Thêm lớp học mới (đồng bộ Supabase DB)
  public async addClass(cls: ClassroomData): Promise<ClassroomData> {
    const existingIdx = this.classes.findIndex((c) => c.id === cls.id);
    if (existingIdx >= 0) {
      this.classes[existingIdx] = cls;
    } else {
      this.classes.push(cls);
    }
    this.saveToLocalStorage();

    // Đồng bộ lên Supabase Database
    try {
      if (typeof window !== "undefined") {
        const res = await fetch("/api/classes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(cls),
        });
        const json = await res.json();
        if (json.success && json.data) {
          const created = json.data;
          const oldId = cls.id;
          const newId = created.id;

          const idx = this.classes.findIndex((c) => c.id === oldId || c.id === newId);
          if (idx >= 0) {
            this.classes[idx] = {
              ...this.classes[idx],
              ...created,
              id: newId,
            };
          }
          cls.id = newId;

          // Cập nhật lại classId ở các học viên trỏ tới oldId
          this.students.forEach((s) => {
            const cIdx = s.classIds.indexOf(oldId);
            if (cIdx >= 0) {
              s.classIds[cIdx] = newId;
            }
          });

          this.saveToLocalStorage();
        }
      }
    } catch (e) {
      console.warn("Lỗi lưu lớp học lên DB:", e);
    }

    return cls;
  }

  // Cập nhật thông tin toàn diện của Lớp học (đồng bộ Supabase DB)
  public async updateClass(classId: string, data: Partial<ClassroomData>): Promise<ClassroomData | null> {
    const cls = this.classes.find((c) => c.id === classId);
    if (cls) {
      Object.assign(cls, data);
      if (data.feePerSession !== undefined) {
        this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
      }
      this.saveToLocalStorage();

      // Đồng bộ lên Supabase Database
      try {
        if (typeof window !== "undefined") {
          await fetch("/api/classes", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: classId, ...data }),
          });
        }
      } catch (e) {
        console.warn("Lỗi cập nhật lớp học lên DB:", e);
      }

      return cls;
    }
    return null;
  }

  // Cập nhật thông tin cơ sở
  public updateBranch(branchId: string, data: Partial<BranchData>) {
    const branch = this.branches.find((b) => b.id === branchId);
    if (branch) {
      Object.assign(branch, data);
      this.saveToLocalStorage();
      return branch;
    }
    return null;
  }

  // Xóa cơ sở đào tạo
  public deleteBranch(branchId: string) {
    this.branches = this.branches.filter((b) => b.id !== branchId);
    this.saveToLocalStorage();
    return true;
  }

  // Xóa lớp học (đồng bộ Supabase DB)
  public async deleteClass(classId: string): Promise<boolean> {
    this.classes = this.classes.filter((c) => c.id !== classId);
    // Gỡ lớp khỏi danh sách học viên
    this.students.forEach((s) => {
      s.classIds = s.classIds.filter((cid) => cid !== classId);
    });
    this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
    this.saveToLocalStorage();

    // Đồng bộ xóa trên Supabase Database
    try {
      if (typeof window !== "undefined") {
        await fetch(`/api/classes?id=${encodeURIComponent(classId)}`, {
          method: "DELETE",
        });
      }
    } catch (e) {
      console.warn("Lỗi xóa lớp học trên DB:", e);
    }

    return true;
  }

  // Xóa huấn luyện viên vĩnh viễn (Đồng bộ Supabase DB và lưu vết localStorage)
  public async deleteCoach(coachId: string): Promise<boolean> {
    const target = this.users.find((u) => u.id === coachId || u.email === coachId);
    if (!this.deletedCoachIds.includes(coachId)) {
      this.deletedCoachIds.push(coachId);
    }
    if (target?.email && !this.deletedCoachIds.includes(target.email)) {
      this.deletedCoachIds.push(target.email);
    }
    const canonical = resolveCanonicalCoachId(coachId);
    if (canonical && !this.deletedCoachIds.includes(canonical)) {
      this.deletedCoachIds.push(canonical);
    }

    this.users = this.users.filter(
      (u) => u.id !== coachId && u.email !== coachId && u.id !== canonical
    );
    this.saveToLocalStorage();

    // Đồng bộ xóa trên Supabase DB qua API
    if (typeof window !== "undefined") {
      try {
        await fetch(`/api/auth/users?id=${encodeURIComponent(coachId)}`, {
          method: "DELETE",
        });
      } catch (e) {
        console.warn("Lỗi gọi API xóa coach:", e);
      }
    }

    return true;
  }

  // Thêm học viên mới (đồng bộ Supabase DB)
  public async addStudent(student: StudentData): Promise<StudentData> {
    const todayStr = new Date().toISOString().split("T")[0];
    const joinedDates: Record<string, string> = { ...(student.classJoinedDates || {}) };
    (student.classIds || []).forEach((cid) => {
      if (!joinedDates[cid]) joinedDates[cid] = todayStr;
    });
    student.classJoinedDates = joinedDates;

    const existingIdx = this.students.findIndex((s) => s.id === student.id);
    if (existingIdx >= 0) {
      this.students[existingIdx] = student;
    } else {
      this.students.push(student);
    }
    this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
    this.saveToLocalStorage();

    // Đồng bộ lên Supabase Database
    try {
      if (typeof window !== "undefined") {
        const res = await fetch("/api/students", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(student),
        });
        const json = await res.json();
        if (json.success && json.data) {
          const created = json.data;
          const oldId = student.id;
          const newId = created.id;

          // Cập nhật ID & mã học viên chuẩn từ database (đồng thời loại bỏ bản tạm nếu server gộp vào hồ sơ cũ)
          const existingRealIdx = this.students.findIndex((s) => s.id === newId);
          if (existingRealIdx >= 0) {
            this.students[existingRealIdx] = {
              ...this.students[existingRealIdx],
              ...created,
              id: newId,
              classIds: created.classIds || this.students[existingRealIdx].classIds,
            };
            if (oldId !== newId) {
              this.students = this.students.filter((s) => s.id !== oldId);
            }
          } else {
            const tempIdx = this.students.findIndex((s) => s.id === oldId);
            if (tempIdx >= 0) {
              this.students[tempIdx] = {
                ...this.students[tempIdx],
                ...created,
                id: newId,
                classIds: created.classIds || student.classIds,
              };
            }
          }
          student.id = newId;
          if (created.code) student.code = created.code;

          // Cập nhật mã học sinh trong các bảng điểm danh session nếu có
          this.sessions.forEach((sess) => {
            sess.records.forEach((r) => {
              if (r.studentId === oldId) {
                r.studentId = newId;
              }
            });
          });

          this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
          this.saveToLocalStorage();
        } else {
          console.error("Lỗi API lưu học sinh:", json.error);
        }
      }
    } catch (e) {
      console.warn("Lỗi lưu học sinh lên DB:", e);
    }

    return student;
  }

  // Thêm hàng loạt học viên từ Sheet / Excel (đồng bộ Supabase DB)
  public async addStudentsBatch(
    newStudents: StudentData[],
    defaultClassId?: string
  ): Promise<{ success: boolean; count: number }> {
    for (const student of newStudents) {
      const existingIdx = this.students.findIndex((s) => s.id === student.id);
      if (existingIdx >= 0) {
        this.students[existingIdx] = student;
      } else {
        this.students.push(student);
      }
    }
    this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
    this.saveToLocalStorage();

    // Đồng bộ lên Supabase Database
    try {
      if (typeof window !== "undefined") {
        const res = await fetch("/api/students/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ students: newStudents, defaultClassId }),
        });
        const data = await res.json();
        if (data.success && Array.isArray(data.created)) {
          data.created.forEach((createdStd: any) => {
            const tempStd = this.students.find(
              (s) =>
                s.id.startsWith("std-bulk-") &&
                normalizeStudentNameForMatch(s.fullName) === normalizeStudentNameForMatch(createdStd.fullName) &&
                s.parentPhone === createdStd.parentPhone
            );
            const existingReal = this.students.find((s) => s.id === createdStd.id);
            if (existingReal) {
              existingReal.classIds = createdStd.classIds || existingReal.classIds;
              if (createdStd.code) existingReal.code = createdStd.code;
              if (tempStd && tempStd.id !== existingReal.id) {
                this.students = this.students.filter((s) => s.id !== tempStd.id);
              }
            } else if (tempStd) {
              tempStd.id = createdStd.id;
              if (createdStd.code) tempStd.code = createdStd.code;
              if (createdStd.classIds) tempStd.classIds = createdStd.classIds;
            }
          });
          this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
          this.saveToLocalStorage();
        }
        return { success: true, count: data.count || newStudents.length };
      }
    } catch (e) {
      console.warn("Lỗi lưu hàng loạt học sinh lên DB:", e);
    }

    return { success: true, count: newStudents.length };
  }

  // Cập nhật thông tin học viên (đồng bộ Supabase DB)
  public async updateStudent(studentId: string, data: Partial<StudentData>): Promise<StudentData | null> {
    const student = this.students.find((s) => s.id === studentId);
    if (student) {
      if (data.classIds) {
        const todayStr = new Date().toISOString().split("T")[0];
        const nextJoined = { ...(student.classJoinedDates || {}), ...(data.classJoinedDates || {}) };
        data.classIds.forEach((cid) => {
          if (!nextJoined[cid]) nextJoined[cid] = todayStr;
        });
        student.classJoinedDates = nextJoined;
      }
      Object.assign(student, data);
      if (data.customFeePerSession !== undefined) {
        this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
      }
      this.saveToLocalStorage();

      // Đồng bộ lên Supabase Database
      try {
        if (typeof window !== "undefined") {
          const res = await fetch("/api/students", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: studentId, ...data }),
          });
          const json = await res.json();
          if (!json.success) {
            console.error("Lỗi cập nhật học sinh lên DB:", json.error);
          } else if (json.data && json.data.id && json.data.id !== studentId) {
            student.id = json.data.id;
            this.saveToLocalStorage();
          }
        }
      } catch (e) {
        console.warn("Lỗi cập nhật học sinh lên DB:", e);
      }

      return student;
    }
    return null;
  }

  // Xóa học viên (đồng bộ Supabase DB)
  public async deleteStudent(studentId: string, classId?: string): Promise<boolean> {
    if (classId) {
      // Bỏ khỏi lớp: Chỉ gỡ liên kết lớp, giữ nguyên hồ sơ học viên
      const s = this.students.find((st) => st.id === studentId);
      if (s) {
        s.classIds = s.classIds.filter((cid) => cid !== classId);
      }
    } else {
      // Xóa ở hồ sơ: Đánh dấu DELETED & gỡ khỏi mọi lớp, vẫn giữ bản ghi để xem lại lịch sử tháng cũ
      const s = this.students.find((st) => st.id === studentId);
      if (s) {
        s.status = "DELETED";
        s.classIds = [];
      }
    }
    this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
    this.saveToLocalStorage();

    // Đồng bộ xóa trên Supabase Database
    try {
      if (typeof window !== "undefined") {
        const url = classId
          ? `/api/students?id=${encodeURIComponent(studentId)}&classId=${encodeURIComponent(classId)}`
          : `/api/students?id=${encodeURIComponent(studentId)}`;
        await fetch(url, {
          method: "DELETE",
        });
      }
    } catch (e) {
      console.warn("Lỗi xóa học sinh trên DB:", e);
    }

    return true;
  }

  // Tính toán danh sách hóa đơn học phí cho một tháng/năm bất kỳ (không ghi đè this.invoices)
  public calculateInvoicesForMonth(month: number, year: number): MonthlyInvoiceData[] {
    const newInvoices: MonthlyInvoiceData[] = [];

    for (const cls of this.classes) {
      // Lấy tất cả các buổi học của lớp trong tháng/năm đó
      const classSessions = this.sessions.filter(
        (sess) => sess.classId === cls.id && matchesMonthYear(sess.date, month, year)
      );

      // Lấy học sinh chính thức đang hoạt động của lớp (bỏ qua học viên đã xóa ở hồ sơ)
      const regularStudents = this.students.filter(
        (s) => s.status !== "DELETED" && s.classIds.includes(cls.id)
      );

      // Lấy thêm những học sinh học bù / học thử hoặc học viên đã xóa hồ sơ nhưng vẫn có dữ liệu điểm danh/phụ phí trong tháng này
      const extraStudentIds = new Set<string>();
      classSessions.forEach((sess) => {
        sess.records.forEach((r) => {
          if (!regularStudents.some((s) => s.id === r.studentId)) {
            const st = this.students.find((s) => s.id === r.studentId);
            const hasPaidSession = isPaidPresentRecord(r);
            const hasSurcharge =
              (r.bookPrice && r.bookPrice > 0) ||
              (r.lunchFee && r.lunchFee > 0) ||
              (r.otherFeePrice && r.otherFeePrice > 0);
            // Học viên ngoài lớp (học bù, học thử, hoặc đã xóa) chỉ tạo hóa đơn nếu có buổi học tính phí hoặc phụ phí phát sinh
            if (st && (hasPaidSession || hasSurcharge)) {
              extraStudentIds.add(r.studentId);
            }
          }
        });
      });
      const extraStudents = this.students.filter((s) => extraStudentIds.has(s.id));
      const classStudents = [...regularStudents, ...extraStudents];

      for (const student of classStudents) {
        // Đếm số buổi có mặt tính phí (loại trừ buổi học thử) & thu thập các khoản phụ phí phát sinh trong tháng
        let presentCount = 0;
        const surcharges: InvoiceSurchargeItem[] = [];

        for (const sess of classSessions) {
          const record = sess.records.find((r) => r.studentId === student.id);
          if (record) {
            if (isPaidPresentRecord(record)) {
              presentCount += 1;
            }
            // 1. Phụ phí phát sách (hỗ trợ 1 hoặc nhiều cuốn sách trong 1 buổi)
            const recordBooks = parseRecordBooks(record);
            for (const b of recordBooks) {
              if (b.price > 0) {
                surcharges.push({
                  type: "BOOK",
                  title: b.title,
                  amount: b.price,
                  date: sess.date,
                  sessionId: sess.id,
                });
              }
            }
            // 2. Phụ phí ăn trưa
            if (record.lunchFee && record.lunchFee > 0) {
              surcharges.push({
                type: "LUNCH",
                title: "Ăn trưa",
                amount: record.lunchFee,
                date: sess.date,
                sessionId: sess.id,
              });
            }
            // 3. Phụ phí tùy chọn khác
            if (record.otherFeePrice && record.otherFeePrice > 0) {
              surcharges.push({
                type: "OTHER",
                title: record.otherFeeTitle || "Phụ phí khác",
                amount: record.otherFeePrice,
                date: sess.date,
                sessionId: sess.id,
              });
            }
          }
        }

        // Ưu tiên đơn giá riêng của từng học viên (nếu có), nếu không áp dụng đơn giá chung của lớp
        const feePerSession = (student.customFeePerSession !== undefined && student.customFeePerSession !== null)
          ? student.customFeePerSession
          : cls.feePerSession;
        
        // Học phí theo số buổi học
        const tuitionAmount = presentCount * feePerSession;
        // Tổng các khoản phụ phí (sách + ăn trưa + tùy chọn khác)
        const surchargeAmount = surcharges.reduce((sum, s) => sum + s.amount, 0);

        // Bỏ qua học viên không có buổi học tính phí VÀ không có phụ phí trong tháng
        // (tránh hiện học viên mới thêm ở tháng sau hoặc dòng 0 buổi / 0đ ở trạng thái Chờ đóng khi xem tháng cũ)
        if (presentCount === 0 && surchargeAmount === 0) {
          continue;
        }

        // Tổng số tiền phụ huynh cần thanh toán: Học phí + Phụ phí
        const totalAmount = tuitionAmount + surchargeAmount;

        // Sinh mã hóa đơn: HP-[YEAR][MONTH]-[CODE]
        const paddedMonth = month.toString().padStart(2, "0");
        const invoiceCode = `HP-${year}${paddedMonth}-${student.code}`;

        // Kiểm tra xem đã có hóa đơn cũ hoặc trạng thái đã đồng bộ từ DB/cache để giữ trạng thái thanh toán mới nhất
        const existing = this.invoices.find(
          (inv) => inv.classId === cls.id && inv.studentId === student.id && inv.month === month && inv.year === year
        );
        const compositeKey = `${cls.id}_${student.id}_${month}_${year}`;
        const studentMonthKey = `${student.id}_${month}_${year}`;
        const savedStatus =
          this.cachedInvoiceStatuses[compositeKey] ||
          (existing?.id ? this.cachedInvoiceStatuses[existing.id] : undefined) ||
          existing?.status ||
          this.cachedInvoiceStatuses[studentMonthKey];

        // Mặc định ban đầu là "PENDING" (nếu học bổng 100% tổng 0đ thì mặc định "PAID")
        const status: "PENDING" | "PAID" = savedStatus || (totalAmount === 0 ? "PAID" : "PENDING");
        const savedSentAt =
          this.cachedZaloSentAt[compositeKey] ||
          (existing?.id ? this.cachedZaloSentAt[existing.id] : undefined) ||
          existing?.zaloSentAt ||
          this.cachedZaloSentAt[studentMonthKey];
        const savedFailed = !savedSentAt
          ? (this.cachedZaloFailed[compositeKey] ||
              (existing?.id ? this.cachedZaloFailed[existing.id] : undefined) ||
              (existing?.zaloFailedAt
                ? { failedAt: existing.zaloFailedAt, reason: existing.zaloFailReason || "" }
                : undefined) ||
              this.cachedZaloFailed[studentMonthKey])
          : undefined;

        newInvoices.push({
          id: existing?.id || `inv-${cls.id}-${student.id}-${month}-${year}`,
          invoiceCode,
          classId: cls.id,
          studentId: student.id,
          month,
          year,
          presentCount,
          feePerSession,
          tuitionAmount,
          surchargeAmount,
          surcharges,
          totalAmount,
          status,
          zaloSentAt: savedSentAt,
          zaloFailedAt: savedFailed?.failedAt,
          zaloFailReason: savedFailed?.reason,
          vietQrUrl: existing?.vietQrUrl,
          createdAt: existing?.createdAt || new Date().toISOString(),
        });
      }
    }

    return newInvoices;
  }

  // Tự động tính toán và cập nhật danh sách hóa đơn học phí đang hiển thị theo tháng/năm
  public recalculateAllInvoices(month: number, year: number): MonthlyInvoiceData[] {
    this.lastCalculatedMonth = month;
    this.lastCalculatedYear = year;
    const newInvoices = this.calculateInvoicesForMonth(month, year);
    this.invoices = newInvoices;
    return newInvoices;
  }

  // Cập nhật trạng thái đóng học phí (đã đóng / chưa đóng) và lưu bền vững vào localStorage
  public updateInvoiceStatus(invoiceId: string, status: "PENDING" | "PAID") {
    const inv = this.invoices.find((i) => i.id === invoiceId);
    if (inv) {
      inv.status = status;
      const key = `${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`;
      const studentMonthKey = `${inv.studentId}_${inv.month}_${inv.year}`;
      this.cachedInvoiceStatuses[key] = status;
      this.cachedInvoiceStatuses[inv.id] = status;
      this.cachedInvoiceStatuses[studentMonthKey] = status;
      this.saveToLocalStorage();
    }
  }

  // Cập nhật trạng thái đóng học phí cho nhiều hóa đơn (học viên học nhiều lớp)
  public updateInvoicesStatus(invoiceIds: string[], status: "PENDING" | "PAID") {
    invoiceIds.forEach((id) => {
      const inv = this.invoices.find((i) => i.id === id);
      if (inv) {
        inv.status = status;
        const key = `${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`;
        const studentMonthKey = `${inv.studentId}_${inv.month}_${inv.year}`;
        this.cachedInvoiceStatuses[key] = status;
        this.cachedInvoiceStatuses[inv.id] = status;
        this.cachedInvoiceStatuses[studentMonthKey] = status;
      }
    });
    this.saveToLocalStorage();
  }

  // Đánh dấu hóa đơn đã gửi Zalo thành công (đồng thời xóa trạng thái lỗi gửi nếu có)
  public markInvoiceZaloSent(invoiceId: string, sentAt?: string) {
    const inv = this.invoices.find((i) => i.id === invoiceId);
    if (inv) {
      const iso = sentAt || new Date().toISOString();
      inv.zaloSentAt = iso;
      delete inv.zaloFailedAt;
      delete inv.zaloFailReason;
      this.cachedZaloSentAt[inv.id] = iso;
      this.cachedZaloSentAt[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`] = iso;
      this.cachedZaloSentAt[`${inv.studentId}_${inv.month}_${inv.year}`] = iso;
      delete this.cachedZaloFailed[inv.id];
      delete this.cachedZaloFailed[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`];
      delete this.cachedZaloFailed[`${inv.studentId}_${inv.month}_${inv.year}`];
      this.saveToLocalStorage();
    }
  }

  // Đánh dấu hóa đơn đã gửi Zalo theo lớp, học viên, tháng, năm
  public markInvoiceZaloSentByStudent(
    classId: string,
    studentId: string,
    month: number,
    year: number,
    sentAt?: string
  ) {
    const inv = this.invoices.find(
      (i) => i.classId === classId && i.studentId === studentId && i.month === month && i.year === year
    );
    const iso = sentAt || new Date().toISOString();
    this.cachedZaloSentAt[`${classId}_${studentId}_${month}_${year}`] = iso;
    this.cachedZaloSentAt[`${studentId}_${month}_${year}`] = iso;
    delete this.cachedZaloFailed[`${classId}_${studentId}_${month}_${year}`];
    delete this.cachedZaloFailed[`${studentId}_${month}_${year}`];
    if (inv) {
      inv.zaloSentAt = iso;
      delete inv.zaloFailedAt;
      delete inv.zaloFailReason;
      this.cachedZaloSentAt[inv.id] = iso;
      delete this.cachedZaloFailed[inv.id];
    }
    this.saveToLocalStorage();
  }

  // Ghi nhận học viên gửi bằng Tool Zalo thất bại (không cho phép tìm kiếm / không tìm thấy SĐT) để HLV gửi thủ công
  public markInvoiceZaloFailedByStudent(
    studentId: string,
    month: number,
    year: number,
    reason: string,
    failedAt?: string
  ) {
    const iso = failedAt || new Date().toISOString();
    const failEntry = {
      failedAt: iso,
      reason: reason || "Tài khoản Zalo không cho phép tìm kiếm / Không tìm thấy SĐT",
    };
    this.cachedZaloFailed[`${studentId}_${month}_${year}`] = failEntry;
    this.invoices.forEach((inv) => {
      if (inv.studentId === studentId && inv.month === month && inv.year === year && !inv.zaloSentAt) {
        inv.zaloFailedAt = failEntry.failedAt;
        inv.zaloFailReason = failEntry.reason;
        this.cachedZaloFailed[inv.id] = failEntry;
        this.cachedZaloFailed[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`] = failEntry;
      }
    });
    this.saveToLocalStorage();
  }

  // Tính thù lao HLV: Số ca dạy thực tế * Đơn giá ca dạy (Hỗ trợ lọc theo danh sách cơ sở targetBranchIds)
  public getCoachPayroll(
    month: number,
    year: number,
    onlySharedWithAdmin: boolean = false,
    targetBranchIds?: string[]
  ) {
    const monthInvoices = this.calculateInvoicesForMonth(month, year);
    return this.users
      .filter((u) => u.role === "COACH")
      .map((coach) => {
        // Các lớp mà HLV này phụ trách (nếu Admin xem thì loại trừ các lớp riêng HLV không share)
        // Nếu có lọc theo cơ sở (Chủ nhiệm cơ sở chỉ quản lý các lớp dạy tại cơ sở của mình)
        const coachClasses = this.classes.filter((c) => {
          if (onlySharedWithAdmin && c.shareWithAdmin === false) return false;
          if (targetBranchIds && targetBranchIds.length > 0 && !targetBranchIds.includes(c.branchId)) {
            return false;
          }
          return (
            c.coachId === coach.id ||
            resolveCanonicalCoachId(c.coachId) === resolveCanonicalCoachId(coach.id) ||
            (coach.email && resolveCanonicalCoachId(c.coachId) === resolveCanonicalCoachId(coach.email))
          );
        });
        const classIds = coachClasses.map((c) => c.id);

        // Các ca dạy thực tế đã hoàn thành trong tháng
        const sessionsInMonth = this.sessions.filter(
          (sess) => classIds.includes(sess.classId) && matchesMonthYear(sess.date, month, year)
        );

        // Tổng học phí từ các lớp mà HLV phụ trách trong tháng
        const coachInvoices = monthInvoices.filter((inv) => classIds.includes(inv.classId));
        const totalTuition = coachInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0);

        // Mức % học phí & % tiền sách tùy chỉnh theo từng HLV (mặc định 50% & 30%)
        const tuitionRate = coach.tuitionRatePercent !== undefined ? coach.tuitionRatePercent : 50;
        const bookRate = coach.bookRatePercent !== undefined ? coach.bookRatePercent : 30;

        // Tính hoa hồng học phí theo từng lớp:
        // - Lớp riêng của HLV (không thuộc cơ sở CLB: branchId === "branch-private" hoặc shareWithAdmin === false): HLV hưởng trọn 100% học phí!
        // - Lớp thuộc cơ sở CLB: HLV hưởng theo tỷ lệ % quy định (mặc định 50%)
        let totalClubTuition = 0;
        let totalPrivateTuition = 0;
        let tuitionCommission = 0;

        coachInvoices.forEach((inv) => {
          const cls = coachClasses.find((c) => c.id === inv.classId);
          const isPriv = isPrivateClass(cls);
          if (isPriv) {
            totalPrivateTuition += inv.totalAmount;
            tuitionCommission += inv.totalAmount; // Nhận đủ 100% học phí lớp riêng
          } else {
            totalClubTuition += inv.totalAmount;
            tuitionCommission += Math.round(inv.totalAmount * (tuitionRate / 100)); // Theo % thoả thuận
          }
        });

        // 1. Tiền sách phát cho học viên trong các buổi dạy của HLV trong tháng
        let totalClassBooksCount = 0;
        let totalClassBookRevenue = 0;
        sessionsInMonth.forEach((sess) => {
          sess.records.forEach((rec) => {
            const recordBooks = parseRecordBooks(rec);
            recordBooks.forEach((b) => {
              if (b.price > 0) {
                totalClassBooksCount += 1;
                totalClassBookRevenue += b.price;
              }
            });
          });
        });

        // 2. Sách HLV mua / lấy phát ngoài lớp trong tháng
        let totalOutsideBooksCount = 0;
        let totalOutsideBookRevenue = 0;
        const coachOutsideBooks = this.bookDistributions.filter((b) => {
          if (b.source === "CLASS_ATTENDANCE") return false;
          const canonical = resolveCanonicalCoachId(coach.id);
          if (b.coachId !== coach.id && resolveCanonicalCoachId(b.coachId) !== canonical) {
            return false;
          }
          const dateStr = b.takenDate || b.createdAt;
          if (!dateStr) return true;
          return matchesMonthYear(dateStr, month, year);
        });

        coachOutsideBooks.forEach((b) => {
          totalOutsideBooksCount += Number(b.quantity) || 1;
          totalOutsideBookRevenue += Number(b.totalPrice) || ((Number(b.quantity) || 1) * (Number(b.unitPrice) || 60000));
        });

        // Tổng hợp toàn bộ sách trong tháng (sách tại lớp + sách HLV lấy ngoài)
        const totalBooksCount = totalClassBooksCount + totalOutsideBooksCount;
        const totalBookRevenue = totalClassBookRevenue + totalOutsideBookRevenue;
        const bookCommission = Math.round(totalBookRevenue * (bookRate / 100));

        // Công thức: Thu nhập HLV = Tổng hoa hồng học phí + Hoa hồng sách (sách lớp + sách ngoài)
        const totalSessions = sessionsInMonth.length;
        const totalIncome = tuitionCommission + bookCommission;

        return {
          coachId: coach.id,
          coachName: coach.name,
          coachPhone: coach.phone,
          branchName: this.branches.find((b) => b.id === coach.branchId)?.name || "Chưa gán",
          totalSessions,
          totalTuition,
          totalClubTuition,
          totalPrivateTuition,
          tuitionRatePercent: tuitionRate,
          tuitionCommission,
          totalBooksCount,
          totalBookRevenue,
          totalClassBooksCount,
          totalClassBookRevenue,
          totalOutsideBooksCount,
          totalOutsideBookRevenue,
          bookRatePercent: bookRate,
          bookCommission,
          totalIncome,
          totalSalary: totalIncome, // compatibility alias
          month,
          year,
          classesCount: coachClasses.length,
          sessionsList: sessionsInMonth,
        };
      })
      .filter((p) => !targetBranchIds || targetBranchIds.length === 0 || p.classesCount > 0);
  }

  // Quản lý sách phân phối ngoài lớp (HLV mua/lấy sách)
  public addBookDistribution(item: Omit<BookDistributionData, 'id' | 'createdAt'>): BookDistributionData {
    const newDist: BookDistributionData = {
      ...item,
      id: `book-dist-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString(),
    };
    this.bookDistributions.unshift(newDist);
    this.saveToLocalStorage();
    return newDist;
  }

  public updateBookDistribution(id: string, updates: Partial<BookDistributionData>): BookDistributionData | null {
    const idx = this.bookDistributions.findIndex((b) => b.id === id);
    if (idx < 0) return null;
    this.bookDistributions[idx] = { ...this.bookDistributions[idx], ...updates };
    this.saveToLocalStorage();
    return this.bookDistributions[idx];
  }

  public deleteBookDistribution(id: string): boolean {
    const idx = this.bookDistributions.findIndex((b) => b.id === id);
    if (idx < 0) return false;
    this.bookDistributions.splice(idx, 1);
    this.saveToLocalStorage();
    return true;
  }

  // Tự động tổng hợp sách từ cả 2 nguồn: sách HLV lấy ngoài VÀ sách phát qua điểm danh các lớp
  public getAllBookDistributions(coachId?: string, month?: number, year?: number): BookDistributionData[] {
    const canonical = coachId ? resolveCanonicalCoachId(coachId) : undefined;

    // 1. Sách HLV lấy/mua phát ngoài (DIRECT_PURCHASE)
    let outside = this.bookDistributions.filter((b) => b.source === "DIRECT_PURCHASE" || !b.source);
    if (coachId) {
      outside = outside.filter(
        (b) => b.coachId === coachId || (canonical && resolveCanonicalCoachId(b.coachId) === canonical)
      );
    }
    if (month && year) {
      outside = outside.filter((b) => {
        const dateStr = b.takenDate || b.createdAt;
        if (!dateStr) return true;
        return matchesMonthYear(dateStr, month, year);
      });
    }

    // 2. Tự động trích xuất các sách phát tại các lớp từ attendance records (CLASS_ATTENDANCE)
    const inClassBooks: BookDistributionData[] = [];
    const coachClasses = coachId ? getCoachClasses(coachId) : this.classes;
    const coachClassIds = new Set(coachClasses.map((c) => c.id));

    this.sessions.forEach((sess) => {
      if (!coachClassIds.has(sess.classId)) return;
      if (month && year) {
        if (!matchesMonthYear(sess.date, month, year)) return;
      }
      const cls = this.classes.find((c) => c.id === sess.classId);
      const coach = this.users.find((u) => u.id === cls?.coachId);

      sess.records.forEach((rec) => {
        const recordBooks = parseRecordBooks(rec);
        recordBooks.forEach((b, bIdx) => {
          if (b.price > 0) {
            const std = this.students.find((s) => s.id === rec.studentId);
            inClassBooks.push({
              id: `class-book-${rec.id || sess.id + '-' + rec.studentId}-${bIdx}`,
              coachId: cls?.coachId || coachId || "",
              coachName: coach?.name || "HLV",
              bookTitle: b.title,
              quantity: 1,
              unitPrice: b.price,
              totalPrice: b.price,
              takenDate: sess.date,
              classId: sess.classId,
              className: cls?.name,
              note: `Học viên: ${std?.fullName || rec.studentId}${rec.coachNote ? ` • ${rec.coachNote}` : ""}`,
              source: 'CLASS_ATTENDANCE',
              createdAt: sess.date,
            });
          }
        });
      });
    });

    return [...outside, ...inClassBooks].sort((a, b) => {
      const dateA = a.takenDate || a.createdAt;
      const dateB = b.takenDate || b.createdAt;
      return new Date(dateB).getTime() - new Date(dateA).getTime();
    });
  }

  // Cập nhật mức % học phí và % tiền sách cho Huấn luyện viên
  public updateCoachSalaryRates(coachId: string, tuitionRatePercent: number, bookRatePercent: number) {
    const canonical = resolveCanonicalCoachId(coachId);
    const coach = this.users.find(
      (u) => u.id === coachId || resolveCanonicalCoachId(u.id) === canonical || (u.email && resolveCanonicalCoachId(u.email) === canonical)
    );
    if (coach) {
      coach.tuitionRatePercent = Number(tuitionRatePercent);
      coach.bookRatePercent = Number(bookRatePercent);
      this.saveToLocalStorage();
      return coach;
    }
    return null;
  }

  // Cập nhật phân quyền người dùng: Chủ nhiệm, Phó chủ nhiệm, Chủ cơ sở, HLV
  public updateUserRole(
    userId: string,
    systemRole: 'CHUNHIEM' | 'PHOCHUNHIEM' | 'CHUCOSO' | 'COACH',
    branchId?: string,
    hasAdminAccess?: boolean
  ) {
    const canonical = resolveCanonicalCoachId(userId);
    const user = this.users.find(
      (u) => u.id === userId || resolveCanonicalCoachId(u.id) === canonical || (u.email && resolveCanonicalCoachId(u.email) === canonical)
    );
    if (user) {
      user.systemRole = systemRole;
      if (systemRole === 'CHUNHIEM' || systemRole === 'PHOCHUNHIEM') {
        user.hasAdminAccess = true;
        user.role = 'ADMIN';
        if (systemRole === 'CHUNHIEM') user.title = user.title || "Chủ nhiệm CLB";
        if (systemRole === 'PHOCHUNHIEM') user.title = user.title || "Phó chủ nhiệm CLB";
      } else if (systemRole === 'CHUCOSO') {
        user.hasAdminAccess = true;
        if (branchId) user.branchId = branchId;
        const br = this.branches.find((b) => b.id === user.branchId);
        user.title = `${user.title?.split('•')[0].trim() || 'HLV Quốc gia'} • Quản lý ${br ? br.name.split('–')[0].trim() : 'Cơ sở'}`;
      } else {
        user.role = 'COACH';
        user.hasAdminAccess = hasAdminAccess ?? false;
      }
      this.saveToLocalStorage();
      return user;
    }
    return null;
  }

  // Quản lý Nhiệm vụ (Task Assignment)
  public createTask(data: Omit<TaskData, 'id' | 'createdAt'>): TaskData {
    const id = `task-${Date.now()}`;
    const newTask: TaskData = {
      ...data,
      id,
      createdAt: new Date().toISOString(),
    };
    this.tasks.unshift(newTask);

    // Tự động gửi thông báo cho HLV được giao
    this.createNotification({
      userId: data.assigneeId,
      title: "Nhiệm vụ mới được giao",
      message: `Ban Quản Lý vừa giao nhiệm vụ: "${data.title}". Hạn hoàn thành: ${data.dueDate}.`,
      type: "TASK_ASSIGNED",
      link: "/coach/tasks",
      taskId: id,
      isRead: false,
    });

    this.saveToLocalStorage();
    return newTask;
  }

  public updateTask(id: string, data: Partial<TaskData>): TaskData | null {
    const task = this.tasks.find((t) => t.id === id);
    if (task) {
      Object.assign(task, data);
      task.updatedAt = new Date().toISOString();
      this.saveToLocalStorage();
      return task;
    }
    return null;
  }

  public submitTaskReport(taskId: string, reportNote: string, reportAttachments?: string): TaskData | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    task.status = 'COMPLETED_PENDING_REVIEW';
    task.reportNote = reportNote;
    task.reportAttachments = reportAttachments;
    task.submittedAt = new Date().toISOString();

    const due = new Date(task.dueDate + "T23:59:59");
    task.isCompletedOnTime = new Date() <= due;

    const coach = this.users.find(
      (u) => u.id === task.assigneeId || resolveCanonicalCoachId(u.id) === resolveCanonicalCoachId(task.assigneeId)
    );

    // Gửi thông báo đến Admin / Quản lý
    this.createNotification({
      userId: task.creatorId || "user-admin",
      title: "HLV đã nộp báo cáo hoàn thành",
      message: `HLV ${coach?.name || 'Huấn luyện viên'} đã gửi báo cáo kết quả cho nhiệm vụ: "${task.title}". Vui lòng duyệt kết quả & KPI.`,
      type: "TASK_SUBMITTED",
      link: "/admin/tasks",
      taskId: task.id,
      isRead: false,
    });

    this.saveToLocalStorage();
    return task;
  }

  public reviewTask(
    taskId: string,
    approved: boolean,
    feedback?: string,
    reviewerId?: string
  ): TaskData | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    task.reviewedAt = new Date().toISOString();
    task.reviewerId = reviewerId || "user-admin";
    task.reviewFeedback = feedback;

    if (approved) {
      task.status = 'APPROVED';
      this.createNotification({
        userId: task.assigneeId,
        title: `Nhiệm vụ đã được duyệt (+${task.kpiPoints} KPI)`,
        message: `Nhiệm vụ "${task.title}" của bạn đã được duyệt thành công! Bạn được cộng +${task.kpiPoints} điểm KPI.${feedback ? ` Nhận xét: "${feedback}"` : ''}`,
        type: "TASK_APPROVED",
        link: "/coach/tasks",
        taskId: task.id,
        isRead: false,
      });
    } else {
      task.status = 'REJECTED';
      this.createNotification({
        userId: task.assigneeId,
        title: "Yêu cầu chỉnh sửa / Bổ sung nhiệm vụ",
        message: `Nhiệm vụ "${task.title}" chưa đạt yêu cầu. Nhận xét của Quản lý: "${feedback || 'Cần bổ sung thêm thông tin'}". Vui lòng cập nhật lại.`,
        type: "TASK_REJECTED",
        link: "/coach/tasks",
        taskId: task.id,
        isRead: false,
      });
    }

    this.saveToLocalStorage();
    return task;
  }

  public deleteTask(taskId: string): boolean {
    const prevLen = this.tasks.length;
    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    if (this.tasks.length !== prevLen) {
      this.saveToLocalStorage();
      return true;
    }
    return false;
  }

  public getCoachTasks(coachId?: string, coachEmail?: string): TaskData[] {
    if (!coachId && !coachEmail) return [];
    const canonical = resolveCanonicalCoachId(coachId || coachEmail);
    return this.tasks.filter((t) => {
      if (coachId && t.assigneeId === coachId) return true;
      if (canonical && resolveCanonicalCoachId(t.assigneeId) === canonical) return true;
      return false;
    });
  }

  // Thống kê KPI Đội ngũ HLV
  public getKpiStats(branchId?: string) {
    const filteredTasks = this.tasks.filter((t) => {
      if (!branchId || branchId === 'ALL') return true;
      return t.branchId === branchId;
    });

    const coaches = this.users.filter((u) => u.role === 'COACH');

    const coachStats = coaches.map((coach) => {
      const canonical = resolveCanonicalCoachId(coach.id || coach.email);
      const coachTasks = filteredTasks.filter((t) => {
        return t.assigneeId === coach.id || resolveCanonicalCoachId(t.assigneeId) === canonical;
      });

      const totalTasks = coachTasks.length;
      const approvedTasks = coachTasks.filter((t) => t.status === 'APPROVED').length;
      const pendingReviewTasks = coachTasks.filter((t) => t.status === 'COMPLETED_PENDING_REVIEW').length;
      const inProgressTasks = coachTasks.filter((t) => t.status === 'IN_PROGRESS' || t.status === 'PENDING').length;
      const onTimeTasks = coachTasks.filter((t) => t.status === 'APPROVED' && t.isCompletedOnTime !== false).length;
      const kpiPoints = coachTasks
        .filter((t) => t.status === 'APPROVED')
        .reduce((sum, t) => sum + (t.kpiPoints || 0), 0);

      const completionRate = totalTasks > 0 ? Math.round((approvedTasks / totalTasks) * 100) : 0;
      let rating = "Chưa có đánh giá";
      if (totalTasks > 0) {
        if (completionRate >= 90) rating = "Xuất sắc";
        else if (completionRate >= 75) rating = "Tốt";
        else if (completionRate >= 50) rating = "Khá";
        else rating = "Cần cải thiện";
      }

      return {
        coachId: coach.id,
        coachName: coach.name,
        coachPhone: coach.phone,
        title: coach.title || "HLV Quốc gia",
        branchName: this.branches.find((b) => b.id === coach.branchId)?.name || "Chưa gán",
        totalTasks,
        approvedTasks,
        pendingReviewTasks,
        inProgressTasks,
        onTimeTasks,
        kpiPoints,
        completionRate,
        rating,
        tasks: coachTasks,
      };
    });

    const totalAllTasks = filteredTasks.length;
    const totalApproved = filteredTasks.filter((t) => t.status === 'APPROVED').length;
    const totalPendingReview = filteredTasks.filter((t) => t.status === 'COMPLETED_PENDING_REVIEW').length;
    const totalInProgress = filteredTasks.filter((t) => t.status === 'IN_PROGRESS' || t.status === 'PENDING').length;
    const totalKpiPoints = filteredTasks
      .filter((t) => t.status === 'APPROVED')
      .reduce((sum, t) => sum + (t.kpiPoints || 0), 0);
    const avgRate = totalAllTasks > 0 ? Math.round((totalApproved / totalAllTasks) * 100) : 0;

    return {
      coachStats,
      overall: {
        totalTasks: totalAllTasks,
        approvedTasks: totalApproved,
        pendingReviewTasks: totalPendingReview,
        inProgressTasks: totalInProgress,
        totalKpiPoints,
        avgRate,
      },
    };
  }

  // Quản lý Thông báo (Notification Center)
  public createNotification(data: Omit<NotificationData, 'id' | 'createdAt'>): NotificationData {
    const id = `notif-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
    const newNotif: NotificationData = {
      ...data,
      id,
      createdAt: new Date().toISOString(),
    };
    this.notifications.unshift(newNotif);
    this.saveToLocalStorage();
    return newNotif;
  }

  public getUserNotifications(userId?: string): NotificationData[] {
    if (!userId || !userId.trim()) return [];
    const canonical = resolveCanonicalCoachId(userId);
    return this.notifications.filter((n) => {
      if (n.userId === userId) return true;
      if (canonical && resolveCanonicalCoachId(n.userId) === canonical) return true;
      if (n.userId === "ALL_ADMIN" && (userId === "user-admin" || canonical === "user-admin")) return true;
      if (n.userId === "ALL_COACH") return true;
      return false;
    });
  }

  public getUnreadNotificationCount(userId?: string): number {
    if (!userId || !userId.trim()) return 0;
    return this.getUserNotifications(userId).filter((n) => !n.isRead).length;
  }

  public markNotificationAsRead(id: string): boolean {
    const notif = this.notifications.find((n) => n.id === id);
    if (notif) {
      notif.isRead = true;
      this.saveToLocalStorage();
      return true;
    }
    return false;
  }

  public markAllNotificationsAsRead(userId?: string): void {
    const userNotifs = this.getUserNotifications(userId);
    userNotifs.forEach((n) => {
      n.isRead = true;
    });
    this.saveToLocalStorage();
  }

  // Cập nhật đơn giá học phí riêng theo từng học viên (học bổng, ưu đãi hoặc thỏa thuận riêng)
  public async updateStudentFee(studentId: string, customFeePerSession: number | null) {
    const student = this.students.find((s) => s.id === studentId);
    if (student) {
      if (customFeePerSession === null || isNaN(customFeePerSession) || customFeePerSession < 0) {
        student.customFeePerSession = null;
        delete (student as any).customFeePerSession;
      } else {
        student.customFeePerSession = customFeePerSession;
      }
      this.recalculateAllInvoices(this.lastCalculatedMonth, this.lastCalculatedYear);
      this.saveToLocalStorage();

      // Đồng bộ lên Supabase Database
      try {
        if (typeof window !== "undefined") {
          const res = await fetch("/api/students", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: studentId,
              fullName: student.fullName,
              parentPhone: student.parentPhone,
              customFeePerSession:
                customFeePerSession !== null && !isNaN(customFeePerSession) && customFeePerSession >= 0
                  ? customFeePerSession
                  : null,
            }),
          });
          if (res.ok) {
            const resJson = await res.json();
            if (resJson.success && resJson.data && resJson.data.id && resJson.data.id !== student.id) {
              student.id = resJson.data.id;
              this.saveToLocalStorage();
            }
          }
        }
      } catch (e) {
        console.warn("Lỗi cập nhật học phí riêng lên DB:", e);
      }
    }
  }

  // Cập nhật thông tin phát sách cho học viên trong buổi điểm danh
  public updateRecordBook(sessionId: string, studentId: string, bookTitle?: string, bookPrice?: number) {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (session) {
      const rec = session.records.find((r) => r.studentId === studentId);
      if (rec) {
        if (!bookTitle || !bookPrice || bookPrice <= 0) {
          delete rec.bookTitle;
          delete rec.bookPrice;
        } else {
          rec.bookTitle = bookTitle;
          rec.bookPrice = bookPrice;
        }
        this.saveToLocalStorage();
      }
    }
  }

  // Cập nhật cấu hình ngân hàng thụ hưởng & mã VietQR chung
  public updateBankConfig(data: Partial<BankConfig>) {
    const resolved = resolveBank(data.bankId || this.bankConfig.bankId, data.bankName || this.bankConfig.bankName);
    Object.assign(this.bankConfig, {
      ...data,
      bankId: resolved.id,
      bankName: data.bankName || resolved.name,
    });
    this.saveToLocalStorage();
    return this.bankConfig;
  }

  // Lấy cấu hình tài khoản ngân hàng của HLV cụ thể hoặc fallback về bankConfig chung
  public getCoachBankConfig(coachId?: string): BankConfig {
    let cfg: BankConfig | undefined;
    if (coachId && this.coachBankConfigs[coachId]) {
      cfg = { ...this.coachBankConfigs[coachId] };
    }
    if (!cfg && coachId) {
      const canonical = resolveCanonicalCoachId(coachId);
      if (canonical && this.coachBankConfigs[canonical]) {
        cfg = { ...this.coachBankConfigs[canonical] };
      }
    }
    if (!cfg && coachId) {
      const u = this.users.find((user) => user.id === coachId || user.email === coachId);
      if (u && this.coachBankConfigs[u.id]) {
        cfg = { ...this.coachBankConfigs[u.id] };
      } else if (u && (u.bankAccount || u.accountHolder || u.bankName)) {
        const b = resolveBank(u.bankId, u.bankName);
        cfg = {
          bankId: b.id,
          bankAccount: u.bankAccount || this.bankConfig.bankAccount,
          bankName: u.bankName || b.name,
          accountHolder: (u.accountHolder || u.name || "").trim().toUpperCase(),
          qrTemplate: this.bankConfig.qrTemplate || "compact2",
          customQrImage: this.bankConfig.customQrImage,
          useCustomQr: this.bankConfig.useCustomQr,
        };
      }
    }
    if (!cfg) {
      cfg = { ...this.bankConfig };
    }
    // Luôn bảo đảm bankId đồng bộ chính xác với bankName (tránh trường hợp bankName là Vietcombank nhưng bankId là MB)
    const resolved = resolveBank(cfg.bankId, cfg.bankName);
    cfg.bankId = resolved.id;
    return cfg;
  }

  // Cập nhật cấu hình ngân hàng riêng cho 1 HLV
  public updateCoachBankConfig(coachId: string, data: Partial<BankConfig>) {
    if (!coachId) return this.updateBankConfig(data);
    const existing = this.getCoachBankConfig(coachId);
    const resolved = resolveBank(data.bankId || existing.bankId, data.bankName || existing.bankName);
    this.coachBankConfigs[coachId] = {
      ...existing,
      ...data,
      bankId: resolved.id,
      bankName: data.bankName || existing.bankName || resolved.name,
    };
    // Đồng bộ vào thông tin user để hiển thị nhất quán trong danh sách HLV
    const uIdx = this.users.findIndex((u) => u.id === coachId || u.email === coachId);
    if (uIdx >= 0) {
      if (data.bankAccount) this.users[uIdx].bankAccount = data.bankAccount;
      if (data.bankName) this.users[uIdx].bankName = data.bankName;
      if (data.accountHolder) this.users[uIdx].accountHolder = data.accountHolder;
      this.users[uIdx].bankId = resolved.id;
    }
    this.saveToLocalStorage();
    return this.coachBankConfigs[coachId];
  }

  // Lấy mẫu phiếu thu & tin nhắn Zalo theo loại lớp (Lớp cơ sở CLB KTTL hoặc Lớp riêng của HLV)
  public getReceiptTemplate(type: ReceiptTemplateType = "CLUB"): ReceiptTemplateConfig {
    if (type === "PRIVATE") {
      const priv = this.zaloConfig.privateTemplate;
      return {
        organizationName: priv?.organizationName || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.organizationName,
        greetingTemplate: priv?.greetingTemplate || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.greetingTemplate,
        titleTemplate: priv?.titleTemplate || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.titleTemplate,
        bodyTemplate: priv?.bodyTemplate || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.bodyTemplate,
        footerNote: priv?.footerNote || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.footerNote,
      };
    }
    return {
      organizationName: this.zaloConfig.organizationName || DEFAULT_CLUB_RECEIPT_TEMPLATE.organizationName,
      greetingTemplate: this.zaloConfig.greetingTemplate || DEFAULT_CLUB_RECEIPT_TEMPLATE.greetingTemplate,
      titleTemplate: this.zaloConfig.titleTemplate || DEFAULT_CLUB_RECEIPT_TEMPLATE.titleTemplate,
      bodyTemplate: this.zaloConfig.bodyTemplate || DEFAULT_CLUB_RECEIPT_TEMPLATE.bodyTemplate,
      footerNote: this.zaloConfig.footerNote || DEFAULT_CLUB_RECEIPT_TEMPLATE.footerNote,
    };
  }

  // Cập nhật mẫu tin nhắn Zalo & mẫu phiếu thu gửi phụ huynh
  public updateZaloConfig(data: Partial<ZaloConfig>) {
    if (data.privateTemplate) {
      this.zaloConfig.privateTemplate = {
        ...this.getReceiptTemplate("PRIVATE"),
        ...data.privateTemplate,
      };
    }
    const { privateTemplate: _ignored, ...rest } = data;
    Object.assign(this.zaloConfig, rest);
    this.saveToLocalStorage();
    return this.zaloConfig;
  }

  // Lưu bền vững cấu hình VietQR & mẫu phiếu thu lên Supabase PostgreSQL để đồng bộ mọi thiết bị
  public async saveSettingsToDatabase(payload: {
    scope: "COACH" | "GLOBAL";
    coachId?: string;
    coachEmail?: string;
    bankConfig?: BankConfig;
    zaloConfig?: Partial<ZaloConfig>;
    sendGreeting?: boolean;
  }): Promise<{ success: boolean; error?: string }> {
    if (typeof window === "undefined") return { success: false, error: "SSR" };
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        return { success: false, error: json?.error || "Không thể lưu cấu hình lên máy chủ" };
      }
      return { success: true };
    } catch (e: any) {
      console.warn("Lỗi lưu cấu hình lên DB:", e);
      return { success: false, error: e?.message || "Lỗi kết nối máy chủ" };
    }
  }

  // Lấy danh sách lớp mà Quản trị viên (Admin) được phép xem và quản lý
  public getAdminClasses(): ClassroomData[] {
    return this.classes.filter((c) => c.shareWithAdmin !== false);
  }

  // Lấy tên hiển thị cơ sở/địa điểm của lớp học
  public getClassBranchName(clsOrId?: ClassroomData | string | null): string {
    return getClassBranchName(clsOrId);
  }
}

// Global singleton instance
const globalStore = globalThis as unknown as { __kttllStore: InMemoryDataStore | undefined };

if (!globalStore.__kttllStore) {
  globalStore.__kttllStore = new InMemoryDataStore();
}

export const dataStore = globalStore.__kttllStore;

/**
 * Chuẩn hóa và map ID / Email / Name của HLV về UUID thực tế trong Supabase
 */
export function resolveCanonicalCoachId(coachIdOrEmail?: string): string {
  if (!coachIdOrEmail) return "";
  const str = String(coachIdOrEmail).toLowerCase().trim();

  // GM Bùi Vinh (HLV 1)
  if (
    str === "user-coach-1" ||
    str === "c5d28630-d676-4746-adf3-481504084b3a" ||
    str === "hlv1@kttll.vn"
  ) {
    return "c5d28630-d676-4746-adf3-481504084b3a";
  }

  // HLV Trần Huyền Trang (HLV 2)
  if (
    str === "user-coach-2" ||
    str === "102dedb3-2dbe-4f91-a9dd-80ff4e31caa0" ||
    str === "00477341-c15a-430a-8d1f-a64e39c03a9c" ||
    str === "fc5ecc9d-e553-4e36-bf88-82705d032da0" ||
    str === "hlv2@kttll.vn" ||
    str === "trantrang66c@gmail.com" ||
    str === "trantrang.cv.chess@gmail.com"
  ) {
    return "00477341-c15a-430a-8d1f-a64e39c03a9c";
  }

  // Ban Chủ Nhiệm (Admin)
  if (
    str === "user-admin" ||
    str === "2054bdb5-6e30-4d7b-b6f5-b041ccc6cb77" ||
    str === "admin@kttll.vn"
  ) {
    return "2054bdb5-6e30-4d7b-b6f5-b041ccc6cb77";
  }

  return coachIdOrEmail;
}

/**
 * Kiểm tra xem lớp học có thuộc về HLV này hay không (hỗ trợ cả UUID, email và danh sách user Supabase)
 */
export function isClassOwnedByCoach(cls: ClassroomData, coachId?: string, coachEmail?: string): boolean {
  if (!cls) return false;
  if (!coachId && !coachEmail) return false;

  // 1. Khớp trực tiếp ID (UUID của Supabase)
  if (coachId && cls.coachId === coachId) return true;

  // 2. Khớp trực tiếp Email
  if (coachEmail && (cls.coachId === coachEmail || (cls as any).coachEmail === coachEmail)) return true;

  // 3. Khớp qua danh sách người dùng trong hệ thống (Supabase users)
  if (dataStore && dataStore.users) {
    const coachUser = dataStore.users.find(
      (u) => (coachId && u.id === coachId) || (coachEmail && u.email?.toLowerCase() === coachEmail.toLowerCase())
    );
    if (coachUser) {
      if (cls.coachId === coachUser.id || cls.coachId === coachUser.email) return true;
    }
    const classCoach = dataStore.users.find(
      (u) => u.id === cls.coachId || (u.email && u.email.toLowerCase() === cls.coachId?.toLowerCase())
    );
    if (classCoach) {
      if (coachEmail && classCoach.email?.toLowerCase() === coachEmail.toLowerCase()) return true;
      if (coachId && classCoach.id === coachId) return true;
    }
  }

  // 4. Khớp fallback cho ID demo/lịch sử
  const classCanonical = resolveCanonicalCoachId(cls.coachId);
  const userCanonical = resolveCanonicalCoachId(coachId || coachEmail);
  if (classCanonical && userCanonical && classCanonical === userCanonical) return true;

  return false;
}

/**
 * Kiểm tra xem tài khoản có phải là tài khoản mẫu/demo của hệ thống hay không
 */
export function isDemoCoach(coachId?: string): boolean {
  if (!coachId) return false;
  const canonical = resolveCanonicalCoachId(coachId);
  return canonical === "user-coach-1" || canonical === "user-coach-2" || canonical === "user-admin";
}

/**
 * Lấy danh sách lớp học của riêng Huấn luyện viên
 * Hỗ trợ nhận diện chính xác theo cả ID cơ sở dữ liệu Supabase, Email và Canonical Mock ID
 */
export function getCoachClasses(coachId?: string, coachEmail?: string): ClassroomData[] {
  if (!coachId && !coachEmail) return [];
  return dataStore.classes.filter((c) => isClassOwnedByCoach(c, coachId, coachEmail));
}

/**
 * Kiểm tra học viên còn hoạt động trong hệ thống (chưa bị xóa vĩnh viễn ở hồ sơ)
 */
export function isActiveStudent(student: StudentData): boolean {
  return student.status !== "DELETED";
}

/**
 * Lấy danh sách học viên của riêng Huấn luyện viên (cách ly hoàn toàn với HLV khác).
 * Bao gồm:
 * - Học viên đang học trong các lớp của HLV
 * - Học viên chưa xếp lớp (classIds rỗng, VD: học thử/học bù/vừa rời lớp) nhưng CÓ lịch sử trong lớp của chính HLV này hoặc vừa được chính HLV này tạo
 * Loại trừ hoàn toàn học viên đã xóa ở hồ sơ (status === "DELETED") và học viên thuộc HLV khác.
 */
export function getCoachStudents(coachId?: string, coachEmail?: string): StudentData[] {
  if (!coachId && !coachEmail) return [];
  const coachClasses = getCoachClasses(coachId, coachEmail);
  const classIds = new Set(coachClasses.map((c) => c.id));
  const myCanonical = resolveCanonicalCoachId(coachId || coachEmail);

  const studentsWithHistoryInMyClasses = new Set<string>();

  for (const sess of dataStore.sessions) {
    if (!classIds.has(sess.classId)) continue;
    for (const r of sess.records) {
      studentsWithHistoryInMyClasses.add(r.studentId);
    }
  }
  for (const inv of dataStore.invoices) {
    if (classIds.has(inv.classId)) {
      studentsWithHistoryInMyClasses.add(inv.studentId);
    }
  }

  return dataStore.students.filter((s) => {
    if (s.status === "DELETED") return false;
    // 1. Đang ghi danh ở ít nhất 1 lớp của HLV này
    if (s.classIds.some((cid) => classIds.has(cid))) return true;
    // 2. Chưa xếp lớp (classIds rỗng): CHỈ hiển thị nếu có lịch sử tại lớp của chính HLV này hoặc do chính HLV này tạo
    if (s.classIds.length === 0) {
      if (studentsWithHistoryInMyClasses.has(s.id)) return true;
      if (s.createdByCoachId) {
        const creatorCanonical = resolveCanonicalCoachId(s.createdByCoachId);
        if (
          s.createdByCoachId === coachId ||
          (coachEmail && s.createdByCoachId.toLowerCase() === coachEmail.toLowerCase()) ||
          (myCanonical && creatorCanonical && myCanonical === creatorCanonical)
        ) {
          return true;
        }
      }
    }
    return false;
  });
}

/**
 * Lấy danh sách lớp học mà Admin được phép xem và quản trị (loại trừ các lớp riêng HLV không chia sẻ)
 */
export function getAdminClasses(): ClassroomData[] {
  return dataStore.classes.filter((c) => c.shareWithAdmin !== false);
}

/**
 * Kiểm tra xem một lớp học có phải là "Lớp riêng của HLV không thuộc cơ sở nào của CLB" hay không.
 * Các lớp này:
 * - Có branchId === "branch-private" HOẶC shareWithAdmin === false
 * - HLV nhận đủ 100% học phí, không bị trừ/chia % với CLB
 */
export function isPrivateClass(clsOrId?: ClassroomData | string | null): boolean {
  if (!clsOrId) return false;
  const cls =
    typeof clsOrId === "string"
      ? dataStore.classes.find((c) => c.id === clsOrId)
      : clsOrId;
  if (!cls) return false;
  return cls.branchId === "branch-private" || cls.shareWithAdmin === false;
}

/**
 * Lấy tên hiển thị cơ sở/địa điểm của lớp học:
 * 1. Ưu tiên tên cơ sở tùy chọn của HLV (customBranchName), VD: "Gia sư", "Dạy kèm tại nhà",...
 * 2. Nếu là lớp riêng mà không có tên riêng thì trả về "Lớp riêng của HLV"
 * 3. Ngược lại lấy theo tên cơ sở trong hệ thống
 */
export function getClassBranchName(clsOrId?: ClassroomData | string | null): string {
  if (!clsOrId) return "";
  const cls =
    typeof clsOrId === "string"
      ? dataStore.classes.find((c) => c.id === clsOrId)
      : clsOrId;
  if (!cls) return "";
  if (cls.customBranchName && cls.customBranchName.trim()) {
    return cls.customBranchName.trim();
  }
  if (cls.branchId === "branch-private") {
    return "Lớp riêng của HLV";
  }
  const br = dataStore.branches.find((b) => b.id === cls.branchId);
  return br?.name ? cleanBranchName(br.name) : "";
}

