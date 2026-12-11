"use client";

import React, { useState, useEffect, useMemo, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  FileSpreadsheet,
  Download,
  Send,
  QrCode,
  DollarSign,
  Calendar,
  CheckCircle2,
  Clock,
  AlertCircle,
  Eye,
  Check,
  Search,
  Edit3,
  X,
  GraduationCap,
  Settings,
  FileImage,
  FolderArchive,
  Layers,
  ReceiptText,
  Filter,
  RotateCcw,
  Receipt,
  Plus,
} from "lucide-react";
import QuickSurchargeModal from "@/components/quick-surcharge-modal";
import { ExcelColumnFilter, ColumnFilterState } from "@/components/excel-column-filter";
import {
  dataStore,
  MonthlyInvoiceData,
  ClassroomData,
  StudentData,
  resolveCanonicalCoachId,
  getCoachClasses,
  getClassBranchName,
  isPrivateClass,
  isPaidPresentRecord,
  getPreviousMonthYear,
  getSelectableYears,
  ReceiptTemplateType,
} from "@/lib/data-store";
import { formatCurrencyVND, generateVietQrUrl, formatTuitionTransferContent } from "@/lib/vietqr";
import { exportInvoicesToExcel, InvoiceExportRow } from "@/lib/excel";
import VietQrModal from "@/components/vietqr-modal";
import InvoiceReceiptModal from "@/components/invoice-receipt-modal";
import ZaloParentSenderModal, { StudentParentInvoiceItem } from "@/components/zalo-parent-sender-modal";
import BatchCardExportModal from "@/components/batch-card-export-modal";
import {
  downloadInvoiceCardPng,
  copyInvoiceCardToClipboard,
  InvoiceCardData,
  InvoiceClassItem,
  resolveInvoiceOrganization,
  resolveInvoiceTitle,
  resolveInvoiceIntro,
  resolveInvoiceFooterNote,
  resolveInvoiceGreeting,
} from "@/lib/invoice-card-generator";

export interface AggregatedStudentInvoice {
  studentId: string;
  student: StudentData;
  studentCode: string;
  studentName: string;
  parentPhone: string;
  classItems: Array<{
    invoiceId: string;
    classId: string;
    className: string;
    branchName: string;
    presentCount: number;
    presentDates: string[];
    feePerSession: number;
    totalAmount: number;
    status: "PENDING" | "PAID";
    zaloSentAt?: string;
  }>;
  totalPresentCount: number;
  totalAmount: number;
  status: "PENDING" | "PAID";
  invoiceIds: string[];
  zaloSentAt?: string;
  zaloFailedAt?: string;
  zaloFailReason?: string;
  vietQrUrl: string;
  transferContent: string;
}

function InvoicesContent() {
  const searchParams = useSearchParams();

  const [currentCoachId, setCurrentCoachId] = useState<string>("");
  const [classes, setClasses] = useState<ClassroomData[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [selectedMonth, setSelectedMonth] = useState<number>(() => getPreviousMonthYear().month);
  const [selectedYear, setSelectedYear] = useState<number>(() => getPreviousMonthYear().year);
  const [invoices, setInvoices] = useState<MonthlyInvoiceData[]>([]);
  const [searchTerm, setSearchTerm] = useState("");

  // Bộ lọc nhanh trạng thái đóng học phí (Tất cả / Đã đóng / Chờ đóng)
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<"ALL" | "PAID" | "PENDING">("ALL");

  // Bộ lọc Excel đa cột & Sắp xếp
  const [columnFilters, setColumnFilters] = useState<Record<string, ColumnFilterState>>({});
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");

  const statusColumnFilter = useMemo<ColumnFilterState | undefined>(
    () => (paymentStatusFilter === "ALL" ? undefined : { selectedValues: [paymentStatusFilter] }),
    [paymentStatusFilter]
  );

  const handleFilterChange = (columnKey: string, filter: ColumnFilterState | null) => {
    if (columnKey === "status") {
      if (!filter || filter.selectedValues.length !== 1) {
        setPaymentStatusFilter("ALL");
      } else if (filter.selectedValues[0] === "PAID" || filter.selectedValues[0] === "PENDING") {
        setPaymentStatusFilter(filter.selectedValues[0]);
      } else {
        setPaymentStatusFilter("ALL");
      }
      setColumnFilters((prev) => {
        if (!prev.status) return prev;
        const next = { ...prev };
        delete next.status;
        return next;
      });
      return;
    }

    setColumnFilters((prev) => {
      const next = { ...prev };
      if (!filter) {
        delete next[columnKey];
      } else {
        next[columnKey] = filter;
      }
      return next;
    });
  };

  const handleSortChange = (columnKey: string, direction: "asc" | "desc" | null) => {
    if (!direction) {
      setSortColumn(null);
    } else {
      setSortColumn(columnKey);
      setSortDirection(direction);
    }
  };

  const handleClearAllFilters = () => {
    setColumnFilters({});
    setPaymentStatusFilter("ALL");
    setSortColumn(null);
    setSearchTerm("");
  };

  // Reset bộ lọc khi thay đổi lớp học hoặc tháng/năm
  useEffect(() => {
    setColumnFilters({});
    setSortColumn(null);
  }, [selectedClassId, selectedMonth, selectedYear]);

  // Tải lớp học của riêng HLV hiện tại
  useEffect(() => {
    let coachId = "";
    let coachEmail = "";
    const stored = localStorage.getItem("kttll_user");
    if (stored) {
      try {
        const u = JSON.parse(stored);
        if (u.id) coachId = u.id;
        if (u.email) coachEmail = u.email;
      } catch (e) {}
    }
    setCurrentCoachId(coachId);

    const updateDisplay = () => {
      // Ở giao diện HLV, chỉ hiển thị hóa đơn các lớp của chính HLV phụ trách
      const myClasses = getCoachClasses(coachId, coachEmail);
      setClasses(myClasses);
      const paramClassId = searchParams.get("classId");
      if (paramClassId && (paramClassId === "all" || myClasses.some((c) => c.id === paramClassId))) {
        setSelectedClassId(paramClassId);
      } else {
        setSelectedClassId((prev) => (prev === "all" || myClasses.some((c) => c.id === prev) ? prev : "all"));
      }
    };

    updateDisplay();
    dataStore.syncWithDatabase().then(() => updateDisplay());
  }, [searchParams]);

  // Modal VietQR State
  const [vietQrModalOpen, setVietQrModalOpen] = useState(false);
  const [activeQrData, setActiveQrData] = useState<{
    studentName: string;
    studentCode: string;
    amount: number;
    month: number;
    year: number;
    qrUrl: string;
    transferContent: string;
    bankName?: string;
    bankAccount?: string;
    accountHolder?: string;
  } | null>(null);

  // Modal Xem & In Phiếu Thu Học Phí Mới
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [activeReceiptData, setActiveReceiptData] = useState<InvoiceCardData | null>(null);

  const handleOpenReceipt = (cardData: InvoiceCardData) => {
    setActiveReceiptData(cardData);
    setReceiptModalOpen(true);
  };

  // Chế độ mẫu phiếu thu: Tự động theo loại lớp (Cơ sở KTTL / Lớp riêng HLV), hoặc ép chọn 1 mẫu
  const [receiptTemplateMode, setReceiptTemplateMode] = useState<"AUTO" | ReceiptTemplateType>("AUTO");

  const resolveEffectiveTemplateType = (isPriv: boolean): ReceiptTemplateType => {
    if (receiptTemplateMode === "AUTO") return isPriv ? "PRIVATE" : "CLUB";
    return receiptTemplateMode;
  };

  // Modal HLV Gửi Thẻ Học Phí Bằng Tool Zalo EXE
  const [zaloParentModalOpen, setZaloParentModalOpen] = useState(false);
  const [selectedStudentForParentModal, setSelectedStudentForParentModal] = useState<string | undefined>(undefined);
  const [zaloModalInitialTab, setZaloModalInitialTab] = useState<"ALL" | "UNSENT" | "FAILED" | "SENT">("ALL");

  // Modal Xuất Hàng Loạt Ảnh Thẻ Học Phí (PNG / ZIP)
  const [batchExportModalOpen, setBatchExportModalOpen] = useState(false);

  // Modal Thêm / Quản Lý Phụ Phí Nhanh Cho Học Sinh
  const [surchargeModalTarget, setSurchargeModalTarget] = useState<{
    student: StudentData;
    availableClasses: ClassroomData[];
    initialClassId?: string;
  } | null>(null);

  const handleOpenQuickSurcharge = (student: StudentData, preferredClassId?: string) => {
    const studentClasses = classes.filter(
      (c) =>
        student.classIds.includes(c.id) ||
        invoices.some((i) => i.studentId === student.id && i.classId === c.id)
    );
    const available = studentClasses.length > 0 ? studentClasses : classes;
    setSurchargeModalTarget({
      student,
      availableClasses: available,
      initialClassId: preferredClassId || available[0]?.id,
    });
  };

  // Tùy chọn gộp phiếu thu cho học viên học nhiều lớp khi đang xem từng lớp riêng
  const [preferConsolidatedCards, setPreferConsolidatedCards] = useState<boolean>(true);

  // Helper tạo dữ liệu thẻ học phí cho từng dòng hóa đơn
  const buildInvoiceCardData = (
    inv: MonthlyInvoiceData,
    student: StudentData,
    includeOtherClasses: boolean = preferConsolidatedCards
  ): InvoiceCardData => {
    const targetClass =
      classes.find((c) => c.id === inv.classId) ||
      dataStore.classes.find((c) => c.id === inv.classId) ||
      selectedClass;
    const targetBranchName = getClassBranchName(targetClass);
    const classCoachId = targetClass?.coachId || currentCoachId;
    const bank = dataStore.getCoachBankConfig(classCoachId);
    const transferContent = formatTuitionTransferContent(student.fullName, selectedMonth);

    // Nếu yêu cầu gộp các lớp khác (CHỈ gộp trong các lớp của chính HLV này) và học viên có nhiều hơn 1 lớp trong tháng
    const myClassIdSet = new Set(classes.map((c) => c.id));
    const studentInvsInMonth = dataStore.invoices.filter(
      (i) =>
        myClassIdSet.has(i.classId) &&
        i.studentId === student.id &&
        i.month === selectedMonth &&
        i.year === selectedYear
    );

    if (includeOtherClasses && studentInvsInMonth.length > 1) {
      const classList: InvoiceClassItem[] = studentInvsInMonth
        .filter((otherInv) => otherInv.presentCount > 0)
        .map((otherInv) => {
          const cls =
            classes.find((c) => c.id === otherInv.classId) ||
            dataStore.classes.find((c) => c.id === otherInv.classId);
          return {
            className: cls?.name || "Lớp học",
            branchName: getClassBranchName(cls),
            presentCount: otherInv.presentCount,
            presentDates: getPresentDatesForStudent(student.id, otherInv.classId),
            feePerSession: otherInv.feePerSession,
            totalAmount: otherInv.totalAmount,
          };
        });
      const totalAmount = studentInvsInMonth.reduce((s, i) => s + i.totalAmount, 0);
      const totalPresent = studentInvsInMonth.reduce((s, i) => s + i.presentCount, 0);
      const totalTuition = studentInvsInMonth.reduce((s, i) => s + (i.tuitionAmount ?? (i.presentCount * i.feePerSession)), 0);
      const totalSurcharges = studentInvsInMonth.reduce((s, i) => s + (i.surchargeAmount || 0), 0);
      const allSurcharges = studentInvsInMonth.flatMap((i) => i.surcharges || []);
      const allDates = classList.flatMap((c) => c.presentDates);
      const classNames = classList.map((c) => c.className).join(", ");
      const displayClassName =
        classList.length === 1
          ? classList[0].className
          : classList.length > 1
            ? `Tổng hợp ${classList.length} lớp (${classNames})`
            : targetClass?.name || "";
      const displayFeePerSession = classList.length === 1 ? classList[0].feePerSession : 0;

      const vietQrUrl =
        bank.useCustomQr && bank.customQrImage
          ? bank.customQrImage
          : generateVietQrUrl({
              bankId: bank.bankId,
              bankName: bank.bankName,
              accountNo: bank.bankAccount,
              accountName: bank.accountHolder,
              template: bank.qrTemplate || "compact2",
              amount: totalAmount,
              description: transferContent,
            });

      const allPrivate = studentInvsInMonth.every((i) => {
        const cls = classes.find((c) => c.id === i.classId) || dataStore.classes.find((c) => c.id === i.classId);
        return isPrivateClass(cls);
      });
      const tplType = resolveEffectiveTemplateType(allPrivate);

      const consolidatedCard: InvoiceCardData = {
        studentCode: student.code,
        studentName: student.fullName,
        className: displayClassName,
        branchName: classList.length === 1 ? (classList[0].branchName || targetBranchName) : targetBranchName,
        month: selectedMonth,
        year: selectedYear,
        presentCount: totalPresent,
        presentDates: allDates,
        feePerSession: displayFeePerSession,
        tuitionAmount: totalTuition,
        surchargeAmount: totalSurcharges,
        surcharges: allSurcharges,
        totalAmount,
        bankName: bank.bankName,
        bankAccount: bank.bankAccount,
        accountHolder: bank.accountHolder,
        transferContent,
        vietQrUrl,
        classList,
        isPrivateClass: allPrivate,
        templateType: tplType,
      };
      return {
        ...consolidatedCard,
        customOrganizationName: resolveInvoiceOrganization(consolidatedCard),
        customTitle: resolveInvoiceTitle(consolidatedCard),
        customIntro: resolveInvoiceIntro(consolidatedCard),
        customFooterNote: resolveInvoiceFooterNote(consolidatedCard),
        customGreeting: resolveInvoiceGreeting(consolidatedCard),
      };
    }

    const vietQrUrl =
      bank.useCustomQr && bank.customQrImage
        ? bank.customQrImage
        : generateVietQrUrl({
            bankId: bank.bankId,
            bankName: bank.bankName,
            accountNo: bank.bankAccount,
            accountName: bank.accountHolder,
            template: bank.qrTemplate || "compact2",
            amount: inv.totalAmount,
            description: transferContent,
          });

    const isPrivSingle = isPrivateClass(targetClass);
    const singleTplType = resolveEffectiveTemplateType(isPrivSingle);
    const singleCard: InvoiceCardData = {
      studentCode: student.code,
      studentName: student.fullName,
      className: targetClass?.name || "",
      branchName: targetBranchName,
      month: selectedMonth,
      year: selectedYear,
      presentCount: inv.presentCount,
      presentDates: getPresentDatesForStudent(student.id, inv.classId),
      feePerSession: inv.feePerSession,
      tuitionAmount: inv.tuitionAmount ?? (inv.presentCount * inv.feePerSession),
      surchargeAmount: inv.surchargeAmount || 0,
      surcharges: inv.surcharges || [],
      totalAmount: inv.totalAmount,
      bankName: bank.bankName,
      bankAccount: bank.bankAccount,
      accountHolder: bank.accountHolder,
      transferContent,
      vietQrUrl,
      isPrivateClass: isPrivSingle,
      templateType: singleTplType,
    };
    return {
      ...singleCard,
      customOrganizationName: resolveInvoiceOrganization(singleCard),
      customTitle: resolveInvoiceTitle(singleCard),
      customIntro: resolveInvoiceIntro(singleCard),
      customFooterNote: resolveInvoiceFooterNote(singleCard),
      customGreeting: resolveInvoiceGreeting(singleCard),
    };
  };

  // Helper tạo dữ liệu thẻ học phí gộp cho học sinh học nhiều lớp
  const buildAggregatedInvoiceCardData = (agg: AggregatedStudentInvoice): InvoiceCardData => {
    const activeClassItems = agg.classItems.filter((c) => c.presentCount > 0);
    const primaryClass = activeClassItems[0] || agg.classItems[0];
    const targetCls =
      classes.find((c) => c.id === primaryClass?.classId) ||
      dataStore.classes.find((c) => c.id === primaryClass?.classId);
    const classCoachId = targetCls?.coachId || currentCoachId;
    const bank = dataStore.getCoachBankConfig(classCoachId);
    const classNames = activeClassItems.map((c) => c.className).join(", ");
    const allDates = activeClassItems.flatMap((c) => c.presentDates);

    // Lấy các hóa đơn thành phần trong các lớp của HLV để tính phụ phí gộp
    const myClassIdSet = new Set(classes.map((c) => c.id));
    const studentInvs = dataStore.invoices.filter(
      (i) =>
        myClassIdSet.has(i.classId) &&
        i.studentId === agg.student.id &&
        i.month === selectedMonth &&
        i.year === selectedYear
    );
    const totalTuition = studentInvs.reduce((s, i) => s + (i.tuitionAmount ?? (i.presentCount * i.feePerSession)), 0);
    const totalSurcharges = studentInvs.reduce((s, i) => s + (i.surchargeAmount || 0), 0);
    const allSurcharges = studentInvs.flatMap((i) => i.surcharges || []);
    const allPrivate = (activeClassItems.length > 0 ? activeClassItems : agg.classItems).every((c) => {
      const cls = classes.find((x) => x.id === c.classId) || dataStore.classes.find((x) => x.id === c.classId);
      return isPrivateClass(cls);
    });
    const aggTplType = resolveEffectiveTemplateType(allPrivate);

    const aggCard: InvoiceCardData = {
      studentCode: agg.studentCode,
      studentName: agg.studentName,
      className:
        activeClassItems.length <= 1
          ? primaryClass?.className || "Lớp học"
          : `Tổng hợp ${activeClassItems.length} lớp (${classNames})`,
      branchName: getClassBranchName(targetCls) || primaryClass?.branchName || "",
      month: selectedMonth,
      year: selectedYear,
      presentCount: agg.totalPresentCount,
      presentDates: allDates,
      feePerSession: activeClassItems.length <= 1 ? (primaryClass?.feePerSession || 0) : 0,
      tuitionAmount: totalTuition,
      surchargeAmount: totalSurcharges,
      surcharges: allSurcharges,
      totalAmount: agg.totalAmount,
      bankName: bank.bankName,
      bankAccount: bank.bankAccount,
      accountHolder: bank.accountHolder,
      transferContent: agg.transferContent,
      vietQrUrl:
        agg.vietQrUrl ||
        (bank.useCustomQr && bank.customQrImage
          ? bank.customQrImage
          : generateVietQrUrl({
              bankId: bank.bankId,
              bankName: bank.bankName,
              accountNo: bank.bankAccount,
              accountName: bank.accountHolder,
              template: bank.qrTemplate || "compact2",
              amount: agg.totalAmount,
              description: agg.transferContent,
            })),
      classList: activeClassItems.map((c) => ({
        className: c.className,
        branchName: c.branchName,
        presentCount: c.presentCount,
        presentDates: c.presentDates,
        feePerSession: c.feePerSession,
        totalAmount: c.totalAmount,
      })),
      isPrivateClass: allPrivate,
      templateType: aggTplType,
    };
    return {
      ...aggCard,
      customOrganizationName: resolveInvoiceOrganization(aggCard),
      customTitle: resolveInvoiceTitle(aggCard),
      customIntro: resolveInvoiceIntro(aggCard),
      customFooterNote: resolveInvoiceFooterNote(aggCard),
      customGreeting: resolveInvoiceGreeting(aggCard),
    };
  };

  // Modal Chỉnh Sửa Học Phí Riêng Cho Học Viên
  const [editingStudentFee, setEditingStudentFee] = useState<{
    student: StudentData;
    currentFee: number;
  } | null>(null);
  const [customFeeInput, setCustomFeeInput] = useState<string>("");

  const handleOpenEditFee = (student: StudentData, currentFee: number) => {
    setEditingStudentFee({ student, currentFee });
    setCustomFeeInput(
      student.customFeePerSession !== undefined && student.customFeePerSession !== null
        ? String(student.customFeePerSession)
        : String(currentFee)
    );
  };

  const handleSaveCustomFee = async (resetToDefault = false) => {
    if (!editingStudentFee) return;
    if (resetToDefault || customFeeInput.trim() === "") {
      await dataStore.updateStudentFee(editingStudentFee.student.id, null);
    } else {
      const fee = Number(customFeeInput.trim());
      if (!isNaN(fee) && fee >= 0) {
        await dataStore.updateStudentFee(editingStudentFee.student.id, fee);
      }
    }
    reloadInvoices();
    setEditingStudentFee(null);
  };

  const isAllClasses = selectedClassId === "all";
  const selectedClass = isAllClasses ? null : (classes.find((c) => c.id === selectedClassId) || classes[0]);
  const branchInfo = selectedClass ? dataStore.branches.find((b) => b.id === selectedClass?.branchId) : null;

  // Load và tính toán hóa đơn
  const reloadInvoices = () => {
    dataStore.recalculateAllInvoices(selectedMonth, selectedYear);
    const coachClassIds = classes.map((c) => c.id);
    if (coachClassIds.length === 0) {
      setInvoices([]);
      return;
    }

    if (selectedClassId === "all") {
      const filtered = dataStore.invoices.filter(
        (inv) => coachClassIds.includes(inv.classId) && inv.month === selectedMonth && inv.year === selectedYear
      );
      setInvoices(filtered);
    } else {
      const targetId = selectedClassId || classes[0]?.id;
      const filtered = dataStore.invoices.filter(
        (inv) => inv.classId === targetId && inv.month === selectedMonth && inv.year === selectedYear
      );
      setInvoices(filtered);
    }
  };

  useEffect(() => {
    reloadInvoices();
  }, [selectedClassId, selectedMonth, selectedYear, classes]);

  // Tự động đồng bộ trạng thái đã gửi Zalo từ DB khi quay lại tab trình duyệt
  useEffect(() => {
    let lastSyncAt = 0;
    const handleFocusSync = () => {
      const now = Date.now();
      if (now - lastSyncAt < 4000) return;
      lastSyncAt = now;
      dataStore.syncWithDatabase().then(() => {
        reloadInvoices();
      });
    };
    window.addEventListener("focus", handleFocusSync);
    return () => window.removeEventListener("focus", handleFocusSync);
  }, [selectedClassId, selectedMonth, selectedYear, classes]);

  // Tìm các buổi học của lớp trong tháng để lấy danh sách ngày có mặt
  const classSessions = dataStore.sessions.filter((sess) => {
    if (!isAllClasses && sess.classId !== selectedClass?.id) return false;
    if (isAllClasses && !classes.some((c) => c.id === sess.classId)) return false;
    const d = new Date(sess.date);
    return d.getMonth() + 1 === selectedMonth && d.getFullYear() === selectedYear;
  });

  const getPresentDatesForStudent = (studentId: string, specificClassId?: string): string[] => {
    const dates: string[] = [];
    const targetClassId = specificClassId || selectedClass?.id;
    const sessions = dataStore.sessions.filter((sess) => {
      if (targetClassId && sess.classId !== targetClassId) return false;
      const d = new Date(sess.date);
      return d.getMonth() + 1 === selectedMonth && d.getFullYear() === selectedYear;
    });

    sessions.forEach((sess) => {
      const rec = sess.records.find((r) => r.studentId === studentId);
      if (isPaidPresentRecord(rec)) {
        const d = new Date(sess.date);
        dates.push(`${d.getDate()}/${d.getMonth() + 1}`);
      }
    });
    return dates;
  };

  // Toggle trạng thái Đã thanh toán / Chờ thanh toán cho 1 hóa đơn lẻ
  const togglePaymentStatus = async (invoiceId: string) => {
    const inv = dataStore.invoices.find((i) => i.id === invoiceId);
    if (inv) {
      const nextStatus = inv.status === "PAID" ? "PENDING" : "PAID";
      const payload = {
        invoiceId: inv.id,
        classId: inv.classId,
        studentId: inv.studentId,
        month: inv.month,
        year: inv.year,
        status: nextStatus,
        presentCount: inv.presentCount,
        feePerSession: inv.feePerSession,
        tuitionAmount: inv.tuitionAmount,
        surchargeAmount: inv.surchargeAmount,
        surcharges: inv.surcharges,
        totalAmount: inv.totalAmount,
      };
      dataStore.updateInvoiceStatus(invoiceId, nextStatus);
      reloadInvoices();
      try {
        const res = await fetch("/api/invoices", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.dbSaved === false) {
          console.warn("Cảnh báo lưu trạng thái thanh toán lên DB:", json);
        }
      } catch (err) {
        console.warn("Lỗi lưu trạng thái thanh toán:", err);
      }
    }
  };

  // Toggle trạng thái Đã thanh toán cho toàn bộ hóa đơn của học sinh gộp
  const toggleAggregatedPaymentStatus = async (agg: AggregatedStudentInvoice) => {
    const nextStatus = agg.status === "PAID" ? "PENDING" : "PAID";
    const payloads = agg.invoiceIds
      .map((id) => dataStore.invoices.find((i) => i.id === id))
      .filter((inv): inv is MonthlyInvoiceData => Boolean(inv))
      .map((inv) => ({
        invoiceId: inv.id,
        classId: inv.classId,
        studentId: inv.studentId,
        month: inv.month,
        year: inv.year,
        status: nextStatus,
        presentCount: inv.presentCount,
        feePerSession: inv.feePerSession,
        tuitionAmount: inv.tuitionAmount,
        surchargeAmount: inv.surchargeAmount,
        surcharges: inv.surcharges,
        totalAmount: inv.totalAmount,
      }));
    dataStore.updateInvoicesStatus(agg.invoiceIds, nextStatus);
    reloadInvoices();
    try {
      await Promise.all(
        payloads.map(async (payload) => {
          const res = await fetch("/api/invoices", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok || json?.dbSaved === false) {
            console.warn("Cảnh báo lưu trạng thái thanh toán gộp lên DB:", json);
          }
        })
      );
    } catch (err) {
      console.warn("Lỗi lưu trạng thái thanh toán gộp:", err);
    }
  };

  // Mở VietQR Modal cho hóa đơn đơn lẻ
  const handleOpenVietQr = (inv: MonthlyInvoiceData, student: StudentData) => {
    const cardData = buildInvoiceCardData(inv, student, preferConsolidatedCards);
    setActiveQrData({
      studentName: student.fullName,
      studentCode: student.code,
      amount: cardData.totalAmount,
      month: selectedMonth,
      year: selectedYear,
      qrUrl: cardData.vietQrUrl,
      transferContent: cardData.transferContent,
      bankName: cardData.bankName,
      bankAccount: cardData.bankAccount,
      accountHolder: cardData.accountHolder,
    });
    setVietQrModalOpen(true);
  };

  // Mở VietQR Modal cho học viên gộp nhiều lớp
  const handleOpenAggregatedVietQr = (agg: AggregatedStudentInvoice) => {
    const cardData = buildAggregatedInvoiceCardData(agg);
    setActiveQrData({
      studentName: agg.studentName,
      studentCode: agg.studentCode,
      amount: agg.totalAmount,
      month: selectedMonth,
      year: selectedYear,
      qrUrl: cardData.vietQrUrl,
      transferContent: agg.transferContent,
      bankName: cardData.bankName,
      bankAccount: cardData.bankAccount,
      accountHolder: cardData.accountHolder,
    });
    setVietQrModalOpen(true);
  };

  // Danh sách học viên gộp nhiều lớp khi xem Toàn bộ các lớp
  const aggregatedInvoices: AggregatedStudentInvoice[] = useMemo(() => {
    if (!isAllClasses) return [];
    const bank = dataStore.bankConfig;
    const studentMap = new Map<string, AggregatedStudentInvoice>();

    invoices.forEach((inv) => {
      const student = dataStore.students.find((s) => s.id === inv.studentId);
      if (!student) return;

      const targetClass =
        classes.find((c) => c.id === inv.classId) ||
        dataStore.classes.find((c) => c.id === inv.classId);
      const presentDates = getPresentDatesForStudent(student.id, inv.classId);

      const classItem = {
        invoiceId: inv.id,
        classId: inv.classId,
        className: targetClass?.name || "Lớp học",
        branchName: getClassBranchName(targetClass),
        presentCount: inv.presentCount,
        presentDates,
        feePerSession: inv.feePerSession,
        totalAmount: inv.totalAmount,
        status: inv.status,
        zaloSentAt: inv.zaloSentAt,
      };

      if (!studentMap.has(student.id)) {
        studentMap.set(student.id, {
          studentId: student.id,
          student,
          studentCode: student.code || "HS",
          studentName: student.fullName,
          parentPhone: student.parentPhone || "",
          classItems: [classItem],
          totalPresentCount: inv.presentCount,
          totalAmount: inv.totalAmount,
          status: inv.status,
          invoiceIds: [inv.id],
          zaloSentAt: inv.zaloSentAt,
          zaloFailedAt: inv.zaloFailedAt,
          zaloFailReason: inv.zaloFailReason,
          vietQrUrl: "",
          transferContent: formatTuitionTransferContent(student.fullName, selectedMonth),
        });
      } else {
        const existing = studentMap.get(student.id)!;
        existing.classItems.push(classItem);
        existing.totalPresentCount += inv.presentCount;
        existing.totalAmount += inv.totalAmount;
        existing.invoiceIds.push(inv.id);
        if (inv.status === "PENDING") {
          existing.status = "PENDING";
        }
        if (inv.zaloSentAt && (!existing.zaloSentAt || inv.zaloSentAt > existing.zaloSentAt)) {
          existing.zaloSentAt = inv.zaloSentAt;
          delete existing.zaloFailedAt;
          delete existing.zaloFailReason;
        } else if (!existing.zaloSentAt && inv.zaloFailedAt && (!existing.zaloFailedAt || inv.zaloFailedAt > existing.zaloFailedAt)) {
          existing.zaloFailedAt = inv.zaloFailedAt;
          existing.zaloFailReason = inv.zaloFailReason;
        }
      }
    });

    const result = Array.from(studentMap.values());
    result.forEach((item) => {
      const primaryItem = item.classItems[0];
      const cls = classes.find((c) => c.id === primaryItem?.classId);
      const coachBank = dataStore.getCoachBankConfig(cls?.coachId || currentCoachId);
      item.vietQrUrl =
        coachBank.useCustomQr && coachBank.customQrImage
          ? coachBank.customQrImage
          : generateVietQrUrl({
              bankId: coachBank.bankId,
              bankName: coachBank.bankName,
              accountNo: coachBank.bankAccount,
              accountName: coachBank.accountHolder,
              template: coachBank.qrTemplate || "compact2",
              amount: item.totalAmount,
              description: item.transferContent,
            });
    });

    return result;
  }, [isAllClasses, invoices, classes, selectedMonth, selectedYear]);

  // Tính danh sách distinct values cho bộ lọc Excel ở chế độ Tất cả các lớp
  const aggregatedDistinctValues = useMemo(() => {
    const codeMap = new Map<string, number>();
    const nameMap = new Map<string, number>();
    const classMap = new Map<string, number>();
    const phoneMap = new Map<string, number>();
    const presentMap = new Map<string, number>();
    const feeMap = new Map<string, number>();
    const totalMap = new Map<string, number>();
    const statusMap = new Map<string, number>();

    aggregatedInvoices.forEach((agg) => {
      // Mã HV
      codeMap.set(agg.studentCode, (codeMap.get(agg.studentCode) || 0) + 1);
      // Tên
      nameMap.set(agg.studentName, (nameMap.get(agg.studentName) || 0) + 1);
      // Từng lớp học
      agg.classItems.forEach((c) => {
        classMap.set(c.className, (classMap.get(c.className) || 0) + 1);
      });
      // SĐT
      const phone = agg.parentPhone ? agg.parentPhone.trim() : "(Trống)";
      phoneMap.set(phone, (phoneMap.get(phone) || 0) + 1);
      // Tổng buổi
      const presStr = `${agg.totalPresentCount} buổi`;
      presentMap.set(presStr, (presentMap.get(presStr) || 0) + 1);
      // Đơn giá
      const feeStr =
        agg.classItems.length === 1
          ? formatCurrencyVND(agg.classItems[0].feePerSession)
          : "Nhiều mức giá";
      feeMap.set(feeStr, (feeMap.get(feeStr) || 0) + 1);
      // Tổng tiền
      const totStr = formatCurrencyVND(agg.totalAmount);
      totalMap.set(totStr, (totalMap.get(totStr) || 0) + 1);
      // Trạng thái
      statusMap.set(agg.status, (statusMap.get(agg.status) || 0) + 1);
    });

    const toList = (map: Map<string, number>) =>
      Array.from(map.entries())
        .map(([value, count]) => ({
          value,
          label: value,
          count,
        }))
        .sort((a, b) => a.label.localeCompare(b.label, "vi", { numeric: true }));

    return {
      studentCode: toList(codeMap),
      studentName: toList(nameMap),
      classes: toList(classMap),
      parentPhone: toList(phoneMap),
      totalPresentCount: Array.from(presentMap.entries())
        .map(([value, count]) => ({
          value,
          label: value,
          count,
        }))
        .sort((a, b) => parseInt(a.value) - parseInt(b.value)),
      feePerSession: toList(feeMap),
      totalAmount: Array.from(totalMap.entries())
        .map(([value, count]) => ({
          value,
          label: value,
          count,
        }))
        .sort((a, b) => {
          const numA = parseInt(a.value.replace(/\D/g, "")) || 0;
          const numB = parseInt(b.value.replace(/\D/g, "")) || 0;
          return numA - numB;
        }),
      status: [
        { value: "PAID", label: "Đã đóng", count: statusMap.get("PAID") || 0 },
        { value: "PENDING", label: "Chờ đóng", count: statusMap.get("PENDING") || 0 },
      ],
    };
  }, [aggregatedInvoices]);

  // Tính danh sách distinct values cho bộ lọc Excel ở chế độ xem 1 lớp
  const singleClassDistinctValues = useMemo(() => {
    const codeMap = new Map<string, number>();
    const nameMap = new Map<string, number>();
    const phoneMap = new Map<string, number>();
    const presentMap = new Map<string, number>();
    const feeMap = new Map<string, number>();
    const totalMap = new Map<string, number>();
    const statusMap = new Map<string, number>();

    invoices.forEach((inv) => {
      const s = dataStore.students.find((st) => st.id === inv.studentId);
      if (!s) return;
      const code = s.code || "HS";
      codeMap.set(code, (codeMap.get(code) || 0) + 1);
      nameMap.set(s.fullName, (nameMap.get(s.fullName) || 0) + 1);
      const phone = s.parentPhone ? s.parentPhone.trim() : "(Trống)";
      phoneMap.set(phone, (phoneMap.get(phone) || 0) + 1);
      const presStr = `${inv.presentCount} buổi`;
      presentMap.set(presStr, (presentMap.get(presStr) || 0) + 1);
      const feeStr = formatCurrencyVND(inv.feePerSession);
      feeMap.set(feeStr, (feeMap.get(feeStr) || 0) + 1);
      const totStr = formatCurrencyVND(inv.totalAmount);
      totalMap.set(totStr, (totalMap.get(totStr) || 0) + 1);
      statusMap.set(inv.status, (statusMap.get(inv.status) || 0) + 1);
    });

    const toList = (map: Map<string, number>) =>
      Array.from(map.entries())
        .map(([value, count]) => ({
          value,
          label: value,
          count,
        }))
        .sort((a, b) => a.label.localeCompare(b.label, "vi", { numeric: true }));

    return {
      studentCode: toList(codeMap),
      studentName: toList(nameMap),
      parentPhone: toList(phoneMap),
      presentCount: Array.from(presentMap.entries())
        .map(([value, count]) => ({
          value,
          label: value,
          count,
        }))
        .sort((a, b) => parseInt(a.value) - parseInt(b.value)),
      feePerSession: toList(feeMap),
      totalAmount: Array.from(totalMap.entries())
        .map(([value, count]) => ({
          value,
          label: value,
          count,
        }))
        .sort((a, b) => {
          const numA = parseInt(a.value.replace(/\D/g, "")) || 0;
          const numB = parseInt(b.value.replace(/\D/g, "")) || 0;
          return numA - numB;
        }),
      status: [
        { value: "PAID", label: "Đã đóng", count: statusMap.get("PAID") || 0 },
        { value: "PENDING", label: "Chờ đóng", count: statusMap.get("PENDING") || 0 },
      ],
    };
  }, [invoices]);

  // Danh sách gộp sau khi lọc tìm kiếm, bộ lọc Excel theo cột và sắp xếp
  const filteredAggregatedInvoices = useMemo(() => {
    if (!isAllClasses) return [];
    let list = [...aggregatedInvoices];

    // 1. Text search
    const term = searchTerm.toLowerCase().trim();
    if (term) {
      list = list.filter((agg) => {
        return (
          agg.studentName.toLowerCase().includes(term) ||
          agg.studentCode.toLowerCase().includes(term) ||
          agg.parentPhone.includes(term) ||
          agg.classItems.some((c) => c.className.toLowerCase().includes(term))
        );
      });
    }

    // 1.5. Lọc nhanh theo trạng thái đóng học phí
    if (paymentStatusFilter !== "ALL") {
      list = list.filter((agg) => agg.status === paymentStatusFilter);
    }

    // 2. Bộ lọc cột Excel
    for (const [colKey, filterState] of Object.entries(columnFilters)) {
      if (!filterState || !filterState.selectedValues || filterState.selectedValues.length === 0) continue;
      const selected = new Set(filterState.selectedValues);

      list = list.filter((agg) => {
        switch (colKey) {
          case "studentCode":
            return selected.has(agg.studentCode);
          case "studentName":
            return selected.has(agg.studentName);
          case "classes":
            return agg.classItems.some((c) => selected.has(c.className));
          case "parentPhone":
            return selected.has(agg.parentPhone ? agg.parentPhone.trim() : "(Trống)");
          case "totalPresentCount":
            return selected.has(`${agg.totalPresentCount} buổi`);
          case "feePerSession": {
            const val =
              agg.classItems.length === 1
                ? formatCurrencyVND(agg.classItems[0].feePerSession)
                : "Nhiều mức giá";
            return selected.has(val);
          }
          case "totalAmount":
            return selected.has(formatCurrencyVND(agg.totalAmount));
          case "status":
            return selected.has(agg.status);
          default:
            return true;
        }
      });
    }

    // 3. Sắp xếp cột Excel
    if (sortColumn) {
      list.sort((a, b) => {
        let cmp = 0;
        switch (sortColumn) {
          case "studentCode":
            cmp = a.studentCode.localeCompare(b.studentCode, "vi", { numeric: true });
            break;
          case "studentName":
            cmp = a.studentName.localeCompare(b.studentName, "vi");
            break;
          case "classes": {
            const aClass = a.classItems.map((c) => c.className).join(", ");
            const bClass = b.classItems.map((c) => c.className).join(", ");
            cmp = aClass.localeCompare(bClass, "vi");
            break;
          }
          case "parentPhone":
            cmp = (a.parentPhone || "").localeCompare(b.parentPhone || "");
            break;
          case "totalPresentCount":
            cmp = a.totalPresentCount - b.totalPresentCount;
            break;
          case "feePerSession": {
            const aFee = a.classItems[0]?.feePerSession || 0;
            const bFee = b.classItems[0]?.feePerSession || 0;
            cmp = aFee - bFee;
            break;
          }
          case "totalAmount":
            cmp = a.totalAmount - b.totalAmount;
            break;
          case "status":
            cmp = a.status.localeCompare(b.status);
            break;
        }
        return sortDirection === "desc" ? -cmp : cmp;
      });
    }

    return list;
  }, [isAllClasses, aggregatedInvoices, searchTerm, paymentStatusFilter, columnFilters, sortColumn, sortDirection]);

  // Danh sách hóa đơn đơn lẻ sau khi lọc tìm kiếm, bộ lọc Excel theo cột và sắp xếp
  const filteredInvoices = useMemo(() => {
    if (isAllClasses) return [];
    let list = invoices
      .map((inv) => ({
        inv,
        student: dataStore.students.find((s) => s.id === inv.studentId),
      }))
      .filter((item): item is { inv: MonthlyInvoiceData; student: StudentData } => !!item.student);

    // 1. Text search
    const term = searchTerm.toLowerCase().trim();
    if (term) {
      list = list.filter(({ inv, student }) => {
        return (
          student.fullName.toLowerCase().includes(term) ||
          student.code.toLowerCase().includes(term) ||
          student.parentPhone.includes(term)
        );
      });
    }

    // 1.5. Lọc nhanh theo trạng thái đóng học phí
    if (paymentStatusFilter !== "ALL") {
      list = list.filter(({ inv }) => inv.status === paymentStatusFilter);
    }

    // 2. Bộ lọc cột Excel
    for (const [colKey, filterState] of Object.entries(columnFilters)) {
      if (!filterState || !filterState.selectedValues || filterState.selectedValues.length === 0) continue;
      const selected = new Set(filterState.selectedValues);

      list = list.filter(({ inv, student }) => {
        switch (colKey) {
          case "studentCode":
            return selected.has(student.code);
          case "studentName":
            return selected.has(student.fullName);
          case "parentPhone":
            return selected.has(student.parentPhone ? student.parentPhone.trim() : "(Trống)");
          case "presentCount":
            return selected.has(`${inv.presentCount} buổi`);
          case "feePerSession":
            return selected.has(formatCurrencyVND(inv.feePerSession));
          case "totalAmount":
            return selected.has(formatCurrencyVND(inv.totalAmount));
          case "status":
            return selected.has(inv.status);
          default:
            return true;
        }
      });
    }

    // 3. Sắp xếp cột Excel
    if (sortColumn) {
      list.sort((a, b) => {
        let cmp = 0;
        switch (sortColumn) {
          case "studentCode":
            cmp = a.student.code.localeCompare(b.student.code, "vi", { numeric: true });
            break;
          case "studentName":
            cmp = a.student.fullName.localeCompare(b.student.fullName, "vi");
            break;
          case "parentPhone":
            cmp = (a.student.parentPhone || "").localeCompare(b.student.parentPhone || "");
            break;
          case "presentCount":
            cmp = a.inv.presentCount - b.inv.presentCount;
            break;
          case "feePerSession":
            cmp = a.inv.feePerSession - b.inv.feePerSession;
            break;
          case "totalAmount":
            cmp = a.inv.totalAmount - b.inv.totalAmount;
            break;
          case "status":
            cmp = a.inv.status.localeCompare(b.inv.status);
            break;
        }
        return sortDirection === "desc" ? -cmp : cmp;
      });
    }

    return list.map((item) => item.inv);
  }, [isAllClasses, invoices, searchTerm, paymentStatusFilter, columnFilters, sortColumn, sortDirection]);

  // Xuất file Excel (thông minh: xuất theo danh sách đang hiển thị/đã lọc)
  const handleExportExcel = () => {
    if (isAllClasses) {
      const myClassIdSet = new Set(classes.map((c) => c.id));
      const rows: InvoiceExportRow[] = filteredAggregatedInvoices.map((agg, idx) => {
        const studentInvs = dataStore.invoices.filter(
          (i) =>
            myClassIdSet.has(i.classId) &&
            i.studentId === agg.student.id &&
            i.month === selectedMonth &&
            i.year === selectedYear
        );
        const tuition = studentInvs.reduce((s, i) => s + (i.tuitionAmount ?? (i.presentCount * i.feePerSession)), 0);
        const surcharge = studentInvs.reduce((s, i) => s + (i.surchargeAmount || 0), 0);

        return {
          stt: idx + 1,
          studentCode: agg.studentCode,
          fullName: `${agg.studentName} [${agg.classItems.map((c) => `${c.className} (${c.presentCount}b)`).join(" + ")}]`,
          birthYear: agg.student?.birthYear || 0,
          parentPhone: agg.parentPhone,
          presentCount: agg.totalPresentCount,
          feePerSession: agg.classItems.length === 1 ? agg.classItems[0].feePerSession : 0,
          tuitionAmount: tuition,
          surchargeAmount: surcharge,
          totalAmount: agg.totalAmount,
          statusText: agg.status === "PAID" ? "Đã thanh toán" : "Chờ thanh toán",
        };
      });

      exportInvoicesToExcel(
        rows,
        `Tat_Ca_${classes.length}_Lop_Tong_Hop`,
        selectedMonth,
        selectedYear
      );
      return;
    }

    const rows: InvoiceExportRow[] = filteredInvoices.map((inv, idx) => {
      const student = dataStore.students.find((s) => s.id === inv.studentId);
      return {
        stt: idx + 1,
        studentCode: student?.code || "",
        fullName: student?.fullName || "",
        birthYear: student?.birthYear || 0,
        parentPhone: student?.parentPhone || "",
        presentCount: inv.presentCount,
        feePerSession: inv.feePerSession,
        tuitionAmount: inv.tuitionAmount ?? (inv.presentCount * inv.feePerSession),
        surchargeAmount: inv.surchargeAmount || 0,
        totalAmount: inv.totalAmount,
        statusText: inv.status === "PAID" ? "Đã thanh toán" : "Chờ thanh toán",
      };
    });

    exportInvoicesToExcel(
      rows,
      selectedClass?.name || "Lop_Co_Vua",
      selectedMonth,
      selectedYear
    );
  };

  // Tính tổng
  const totalDue = isAllClasses
    ? aggregatedInvoices.reduce((sum, agg) => sum + agg.totalAmount, 0)
    : invoices.reduce((sum, inv) => sum + inv.totalAmount, 0);

  const totalPaid = isAllClasses
    ? aggregatedInvoices.filter((i) => i.status === "PAID").reduce((sum, agg) => sum + agg.totalAmount, 0)
    : invoices.filter((i) => i.status === "PAID").reduce((sum, inv) => sum + inv.totalAmount, 0);

  const totalPending = totalDue - totalPaid;

  const totalStudentCount = isAllClasses ? aggregatedInvoices.length : invoices.length;
  const paidStudentCount = isAllClasses
    ? aggregatedInvoices.filter((i) => i.status === "PAID").length
    : invoices.filter((i) => i.status === "PAID").length;
  const pendingStudentCount = isAllClasses
    ? aggregatedInvoices.filter((i) => i.status === "PENDING").length
    : invoices.filter((i) => i.status === "PENDING").length;

  const filteredDisplayedCount = isAllClasses ? filteredAggregatedInvoices.length : filteredInvoices.length;
  const filteredDisplayedAmount = isAllClasses
    ? filteredAggregatedInvoices.reduce((sum, agg) => sum + agg.totalAmount, 0)
    : filteredInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0);

  const activeFilterCount =
    Object.keys(columnFilters).length +
    (paymentStatusFilter !== "ALL" ? 1 : 0) +
    (sortColumn ? 1 : 0);

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-black text-slate-900 sm:text-3xl">
            Tổng Kết Học Phí
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Học phí = (Số buổi Có mặt) × (Đơn giá/buổi). Tự động sinh mã VietQR và xuất ảnh thẻ PNG gửi phụ huynh.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Nút Cài Đặt QR & Zalo cho HLV */}
          <Link
            href="/coach/settings"
            className="flex items-center gap-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-xs transition-colors"
            title="Cài đặt tài khoản ngân hàng nhận học phí VietQR và mẫu tin nhắn Zalo"
          >
            <Settings className="h-4 w-4 text-emerald-600" />
            <span>Cài Đặt QR & Zalo</span>
          </Link>

          {/* Nút Xuất Hàng Loạt Ảnh Thẻ PNG */}
          <button
            onClick={() => setBatchExportModalOpen(true)}
            className="flex items-center gap-1.5 rounded border border-emerald-500/50 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-800 shadow-xs transition-colors active:scale-95"
            title="Xuất hàng loạt ảnh thẻ học phí định dạng PNG thành file nén .ZIP hoặc từng ảnh"
          >
            <FileImage className="h-4 w-4 text-emerald-600" />
            <span>Xuất Ảnh Thẻ (PNG)</span>
          </button>

          {/* Nút tải trực tiếp Tool EXE & ZIP */}
          <div className="inline-flex rounded shadow-xs">
            <a
              href="/downloads/Zalo_Bulk_Sender.exe"
              download="Zalo_Bulk_Sender.exe"
              className="flex items-center gap-1.5 rounded-l border border-amber-400/60 bg-amber-500 hover:bg-amber-600 px-3 py-1.5 text-xs font-semibold text-slate-950 active:scale-95 transition-colors"
              title="Tải trực tiếp phần mềm Zalo_Bulk_Sender.exe"
            >
              <Download className="h-4 w-4" />
              <span>Tải Tool (.exe)</span>
            </a>
            <a
              href="/downloads/Zalo_Bulk_Sender.zip"
              download="Zalo_Bulk_Sender.zip"
              className="flex items-center rounded-r border-y border-r border-amber-400/60 bg-amber-600 hover:bg-amber-500 px-2 py-1.5 text-[11px] font-semibold text-slate-950 active:scale-95 transition-colors"
              title="Tải bản nén (.zip) dự phòng nếu máy tính chặn tải file .exe"
            >
              <span>.ZIP</span>
            </a>
          </div>

          {/* Nút Mở Tool Gửi Thẻ Học Phí */}
          <button
            onClick={() => {
              setSelectedStudentForParentModal(undefined);
              setZaloModalInitialTab("ALL");
              setZaloParentModalOpen(true);
            }}
            className="flex items-center gap-2 rounded bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors active:scale-95"
            title="Mở hướng dẫn & nạp dữ liệu vào phần mềm Zalo Bulk Sender"
          >
            <Send className="h-4 w-4" />
            <span>Gửi Bằng Tool Zalo (EXE)</span>
          </button>

          <button
            onClick={handleExportExcel}
            className="flex items-center gap-2 rounded bg-brand-secondary px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-secondary-hover transition-colors"
          >
            <Download className="h-4 w-4" />
            <span>Xuất Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {classes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-white p-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded bg-emerald-50 text-brand-primary">
            <DollarSign className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-base font-bold text-slate-900">
            Bạn chưa có lớp học nào để tổng kết học phí
          </h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
            Hệ thống không hiển thị hóa đơn học phí mẫu đối với tài khoản thật của bạn. Vui lòng tạo lớp học và điểm danh học sinh để sinh hóa đơn học phí.
          </p>
          <a
            href="/coach/classes"
            className="mt-5 flex items-center gap-2 rounded bg-brand-primary px-4 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover active:scale-95 transition-colors"
          >
            <GraduationCap className="h-4 w-4" />
            <span>Đến Quản Lý Lớp Học</span>
          </a>
        </div>
      ) : (
        <>
          {/* Filter and Class selector */}
          <div className="grid grid-cols-1 gap-3.5 rounded bg-white p-3.5 border border-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:grid-cols-4">
            {/* Lớp */}
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-slate-700">Lớp học</label>
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="mt-1 w-full rounded border border-slate-200 bg-white p-2 text-xs font-medium text-slate-900 focus:border-brand-primary focus:outline-none cursor-pointer"
              >
                <option value="all">
                  🌟 Tất cả các lớp ({classes.length} lớp học)
                </option>
                {classes.map((cls) => {
                  const isPriv = cls.branchId === "branch-private" || cls.shareWithAdmin === false;
                  return (
                    <option key={cls.id} value={cls.id}>
                      {cls.name} ({cls.level}){isPriv ? " • 🔒 Lớp riêng" : ""} — {cls.schedule}
                    </option>
                  );
                })}
              </select>
        </div>

        {/* Tháng */}
        <div>
          <label className="text-xs font-semibold text-slate-700">Tháng tổng kết</label>
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(Number(e.target.value))}
            className="mt-1 w-full rounded border border-slate-200 bg-white p-2 text-xs font-medium text-slate-900 focus:border-brand-primary focus:outline-none cursor-pointer"
          >
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => (
              <option key={m} value={m}>
                Tháng {m}
              </option>
            ))}
          </select>
        </div>

        {/* Năm */}
        <div>
          <label className="text-xs font-semibold text-slate-700">Năm</label>
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="mt-1 w-full rounded border border-slate-200 bg-white p-2 text-xs font-medium text-slate-900 focus:border-brand-primary focus:outline-none cursor-pointer"
          >
            {getSelectableYears(selectedYear).map((y) => (
              <option key={y} value={y}>
                Năm {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Bộ chọn Mẫu Phiếu Thu: Tự động theo loại lớp (Cơ sở KTTL / Lớp riêng HLV) hoặc chọn riêng */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded bg-white border border-slate-200/80 p-2.5 sm:px-3.5 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        <div className="flex items-center gap-2">
          <ReceiptText className="h-4 w-4 text-brand-primary shrink-0" />
          <div>
            <span className="text-slate-900 font-semibold">Mẫu phiếu thu & lời nhắn:</span>{" "}
            <span className="text-slate-500 text-[11.5px]">
              {receiptTemplateMode === "AUTO"
                ? "Tự động dùng Mẫu CLB KTTL cho lớp cơ sở và Mẫu Lớp Riêng cho lớp kèm riêng HLV."
                : receiptTemplateMode === "CLUB"
                ? "Đang áp dụng Mẫu Cơ Sở CLB KTTL cho tất cả phiếu thu."
                : "Đang áp dụng Mẫu Lớp Riêng Của HLV cho tất cả phiếu thu."}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-center">
          <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded border border-slate-200">
            <button
              type="button"
              onClick={() => setReceiptTemplateMode("AUTO")}
              className={`px-2 py-1 rounded font-semibold text-[11px] transition-colors cursor-pointer ${
                receiptTemplateMode === "AUTO"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Tự động
            </button>
            <button
              type="button"
              onClick={() => setReceiptTemplateMode("CLUB")}
              className={`px-2 py-1 rounded font-semibold text-[11px] transition-colors cursor-pointer ${
                receiptTemplateMode === "CLUB"
                  ? "bg-brand-primary text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              🏢 Mẫu KTTL
            </button>
            <button
              type="button"
              onClick={() => setReceiptTemplateMode("PRIVATE")}
              className={`px-2 py-1 rounded font-semibold text-[11px] transition-colors cursor-pointer ${
                receiptTemplateMode === "PRIVATE"
                  ? "bg-amber-600 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              🔒 Mẫu Lớp Riêng
            </button>
          </div>
          <Link
            href="/coach/settings"
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-brand-primary hover:bg-emerald-50 transition-colors"
            title="Sửa nội dung chi tiết 2 mẫu phiếu thu trong Cài đặt"
          >
            <Settings className="h-3 w-3" />
            <span>Sửa mẫu</span>
          </Link>
        </div>
      </div>

      {/* Tùy chọn gộp phiếu thu cho học viên học nhiều lớp khi xem riêng từng lớp */}
      {!isAllClasses && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded bg-emerald-50/60 border border-emerald-100 p-2.5 sm:px-3 text-xs">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-emerald-700 shrink-0" />
            <div>
              <span className="text-slate-900 font-semibold">
                Học viên học nhiều lớp:
              </span>{" "}
              <span className="text-slate-600 text-[11.5px]">
                {preferConsolidatedCards
                  ? "Đang bật chế độ Gộp đủ các lớp (Thẻ học phí & VietQR tổng hợp 1 lần đóng cho phụ huynh)."
                  : "Đang bật chế độ Tách riêng từng lớp (Thẻ học phí & VietQR chỉ tính riêng buổi của lớp này)."}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1 bg-white p-0.5 rounded border border-emerald-200 self-start sm:self-center">
            <button
              type="button"
              onClick={() => setPreferConsolidatedCards(true)}
              className={`px-2.5 py-0.5 rounded font-semibold text-xs transition-colors ${
                preferConsolidatedCards
                  ? "bg-emerald-600 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
              title="Khi bấm tải ảnh hoặc xem QR, tự động gộp cả các lớp khác của học sinh đó"
            >
              ✓ Gộp đủ các lớp
            </button>
            <button
              type="button"
              onClick={() => setPreferConsolidatedCards(false)}
              className={`px-2.5 py-0.5 rounded font-semibold text-xs transition-colors ${
                !preferConsolidatedCards
                  ? "bg-slate-700 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
              title="Chỉ xuất phiếu thu riêng của lớp này"
            >
              Tách riêng lớp này
            </button>
          </div>
        </div>
      )}

      {/* Summary KPI Cards — bấm trực tiếp vào từng thẻ để lọc nhanh Tất cả / Đã đóng / Chờ đóng */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => setPaymentStatusFilter("ALL")}
          className={`text-left rounded p-4 border shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all cursor-pointer ${
            paymentStatusFilter === "ALL"
              ? "bg-white border-slate-300 ring-2 ring-slate-200/80"
              : "bg-white border-slate-100 hover:border-slate-300 hover:bg-slate-50/50"
          }`}
          title="Bấm để xem tất cả học viên"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Tổng Học Phí Phải Thu</p>
            {paymentStatusFilter === "ALL" ? (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                Đang xem tất cả
              </span>
            ) : (
              <span className="text-[10px] font-medium text-slate-400">Xem tất cả</span>
            )}
          </div>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 tracking-tight">
            {formatCurrencyVND(totalDue)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {isAllClasses
              ? `Toàn bộ ${classes.length} lớp học • ${aggregatedInvoices.length} học viên (${invoices.length} lượt học viên)`
              : `Tính trên ${invoices.length} học viên • Đơn giá ${formatCurrencyVND(selectedClass?.feePerSession || 0)}/b`}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setPaymentStatusFilter((prev) => (prev === "PAID" ? "ALL" : "PAID"))}
          className={`text-left rounded p-4 border shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all cursor-pointer ${
            paymentStatusFilter === "PAID"
              ? "bg-emerald-50/40 border-emerald-400 ring-2 ring-emerald-500/20"
              : "bg-white border-slate-100 hover:border-emerald-300 hover:bg-emerald-50/20"
          }`}
          title="Bấm để lọc danh sách học viên đã đóng học phí"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Đã Thanh Toán</p>
            {paymentStatusFilter === "PAID" ? (
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                Đang lọc
              </span>
            ) : (
              <span className="text-[10px] font-medium text-emerald-600">Bấm để lọc</span>
            )}
          </div>
          <p className="mt-1.5 text-2xl font-bold text-brand-primary tracking-tight">
            {formatCurrencyVND(totalPaid)}
          </p>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-600 font-semibold">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>
              {paidStudentCount} / {totalStudentCount} học viên đã hoàn tất
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setPaymentStatusFilter((prev) => (prev === "PENDING" ? "ALL" : "PENDING"))}
          className={`text-left rounded p-4 border shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all cursor-pointer ${
            paymentStatusFilter === "PENDING"
              ? "bg-amber-50/40 border-amber-400 ring-2 ring-amber-500/20"
              : "bg-white border-slate-100 hover:border-amber-300 hover:bg-amber-50/20"
          }`}
          title="Bấm để lọc danh sách học viên chờ đóng học phí"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Chưa Thanh Toán (Còn nợ)</p>
            {paymentStatusFilter === "PENDING" ? (
              <span className="rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white">
                Đang lọc
              </span>
            ) : (
              <span className="text-[10px] font-medium text-amber-600">Bấm để lọc</span>
            )}
          </div>
          <p className="mt-1.5 text-2xl font-bold text-brand-secondary tracking-tight">
            {formatCurrencyVND(totalPending)}
          </p>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-600 font-semibold">
            <Clock className="h-3.5 w-3.5" />
            <span>
              {pendingStudentCount} học viên chờ thanh toán
            </span>
          </div>
        </button>
      </div>

      {/* Cảnh báo các học viên Tool Zalo gửi không thành công (cần HLV gửi thủ công) */}
      {(() => {
        const failedItems = isAllClasses
          ? aggregatedInvoices
              .filter((agg) => agg.status !== "PAID" && !agg.zaloSentAt && !!agg.zaloFailedAt)
              .map((agg) => ({
                studentId: agg.studentId,
                studentName: agg.studentName,
                parentPhone: agg.parentPhone,
                reason: agg.zaloFailReason || "Không cho phép tìm kiếm / Không tìm thấy Zalo",
              }))
          : invoices
              .filter((inv) => inv.status !== "PAID" && !inv.zaloSentAt && !!inv.zaloFailedAt)
              .map((inv) => {
                const st = dataStore.students.find((s) => s.id === inv.studentId);
                return {
                  studentId: inv.studentId,
                  studentName: st?.fullName || "Học viên",
                  parentPhone: st?.parentPhone || "",
                  reason: inv.zaloFailReason || "Không cho phép tìm kiếm / Không tìm thấy Zalo",
                };
              });

        if (failedItems.length === 0) return null;

        return (
          <div className="rounded border border-rose-300 bg-rose-50/90 p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-rose-900">
                    Tool Zalo gửi không thành công cho {failedItems.length} học viên — Cần gửi thủ công
                  </p>
                  <p className="mt-0.5 text-[11px] text-rose-800/90 leading-relaxed">
                    Một số tài khoản Zalo chặn tìm kiếm qua SĐT hoặc chưa kết bạn:{" "}
                    <strong>
                      {failedItems
                        .slice(0, 5)
                        .map((item) => item.studentName)
                        .join(", ")}
                      {failedItems.length > 5 ? ` và ${failedItems.length - 5} em khác` : ""}
                    </strong>
                    .
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedStudentForParentModal(failedItems[0]?.studentId);
                  setZaloModalInitialTab("FAILED");
                  setZaloParentModalOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-rose-700 active:scale-95 transition-all shrink-0 cursor-pointer"
              >
                <AlertCircle className="h-3.5 w-3.5" />
                <span>Xem & Gửi thủ công ({failedItems.length})</span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Invoices Table */}
      <div className="rounded bg-white border border-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Bảng Kê Chi Tiết Học Phí Tháng {selectedMonth}/{selectedYear}
            </h3>
            <p className="text-xs text-slate-500">
              {isAllClasses
                ? `Toàn bộ ${classes.length} lớp học của Huấn luyện viên • Chỉ hiển thị học viên có phát sinh buổi học hoặc phụ phí trong tháng`
                : `${selectedClass?.name} (${getClassBranchName(selectedClass) || "Cơ sở"}) • Chỉ hiển thị học viên có phát sinh buổi học hoặc phụ phí trong tháng`}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm theo tên học viên, SĐT..."
                className="w-full rounded border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-brand-primary focus:outline-none"
              />
            </div>
            {activeFilterCount > 0 && (
              <button
                onClick={handleClearAllFilters}
                className="flex items-center gap-1.5 whitespace-nowrap rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 active:scale-95 transition-all cursor-pointer"
                title="Xóa tất cả bộ lọc và sắp xếp"
              >
                <RotateCcw className="h-3.5 w-3.5 text-emerald-700" />
                <span>Bỏ lọc ({activeFilterCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Bộ lọc nhanh trạng thái Đã đóng / Chờ đóng (hiển thị rõ trên cả Mobile & Desktop) */}
        <div className="flex flex-col gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 mr-1 hidden sm:inline">
              Trạng thái học phí:
            </span>
            <button
              type="button"
              onClick={() => setPaymentStatusFilter("ALL")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                paymentStatusFilter === "ALL"
                  ? "bg-slate-900 text-white shadow-xs"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <span>Tất cả</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-extrabold ${
                  paymentStatusFilter === "ALL"
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {totalStudentCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setPaymentStatusFilter("PENDING")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                paymentStatusFilter === "PENDING"
                  ? "bg-amber-600 text-white shadow-xs"
                  : "bg-white text-amber-800 border border-amber-200 hover:bg-amber-50"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Chờ đóng</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-extrabold ${
                  paymentStatusFilter === "PENDING"
                    ? "bg-white/20 text-white"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {pendingStudentCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setPaymentStatusFilter("PAID")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                paymentStatusFilter === "PAID"
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "bg-white text-emerald-800 border border-emerald-200 hover:bg-emerald-50"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Đã đóng</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-extrabold ${
                  paymentStatusFilter === "PAID"
                    ? "bg-white/20 text-white"
                    : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {paidStudentCount}
              </span>
            </button>
          </div>

          <div className="text-[11.5px] font-semibold text-slate-600">
            Hiển thị <strong className="text-slate-900">{filteredDisplayedCount}</strong> / {totalStudentCount} học viên
            {" • "}
            <span
              className={
                paymentStatusFilter === "PAID"
                  ? "text-emerald-700 font-bold"
                  : paymentStatusFilter === "PENDING"
                  ? "text-amber-700 font-bold"
                  : "text-slate-900 font-bold"
              }
            >
              {formatCurrencyVND(filteredDisplayedAmount)}
            </span>
          </div>
        </div>

        {/* Thanh trạng thái bộ lọc đang áp dụng */}
        {activeFilterCount > 0 && (
          <div className="flex items-center justify-between bg-emerald-50/70 border-b border-emerald-100 px-4 py-2 text-xs text-emerald-950 flex-wrap gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold flex items-center gap-1 text-emerald-900">
                <Filter className="h-3.5 w-3.5 text-emerald-700" />
                Đang lọc:
              </span>
              {paymentStatusFilter !== "ALL" && (
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold border shadow-2xs ${
                    paymentStatusFilter === "PAID"
                      ? "bg-emerald-100/80 text-emerald-900 border-emerald-300"
                      : "bg-amber-100/80 text-amber-900 border-amber-300"
                  }`}
                >
                  Trạng thái: {paymentStatusFilter === "PAID" ? "Đã đóng" : "Chờ đóng"}
                  <button
                    type="button"
                    onClick={() => setPaymentStatusFilter("ALL")}
                    className="hover:text-rose-600 ml-0.5 font-bold cursor-pointer"
                    title="Bỏ lọc trạng thái"
                  >
                    ×
                  </button>
                </span>
              )}
              {Object.entries(columnFilters).map(([k, v]) => (
                <span
                  key={k}
                  className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 border border-emerald-200 shadow-2xs"
                >
                  {k === "studentCode" && "Mã HV"}
                  {k === "studentName" && "Họ và Tên"}
                  {k === "classes" && "Lớp học"}
                  {k === "parentPhone" && "SĐT"}
                  {k === "totalPresentCount" && "Buổi học"}
                  {k === "presentCount" && "Buổi học"}
                  {k === "feePerSession" && "Đơn giá"}
                  {k === "totalAmount" && "Tổng tiền"}
                  {k === "status" && "Trạng thái"}
                  <button
                    onClick={() => handleFilterChange(k, null)}
                    className="hover:text-rose-600 ml-0.5 font-bold cursor-pointer"
                    title="Bỏ lọc cột này"
                  >
                    ×
                  </button>
                </span>
              ))}
              {sortColumn && (
                <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 border border-slate-200 shadow-2xs">
                  Sắp xếp:{" "}
                  {sortColumn === "studentCode"
                    ? "Mã HV"
                    : sortColumn === "studentName"
                    ? "Họ và Tên"
                    : sortColumn === "classes"
                    ? "Lớp học"
                    : sortColumn === "parentPhone"
                    ? "SĐT"
                    : sortColumn === "totalPresentCount" || sortColumn === "presentCount"
                    ? "Buổi học"
                    : sortColumn === "feePerSession"
                    ? "Đơn giá"
                    : sortColumn === "totalAmount"
                    ? "Tổng tiền"
                    : sortColumn === "status"
                    ? "Trạng thái"
                    : sortColumn}{" "}
                  ({sortDirection === "asc" ? "Tăng dần" : "Giảm dần"})
                  <button
                    onClick={() => setSortColumn(null)}
                    className="hover:text-rose-600 ml-0.5 font-bold cursor-pointer"
                    title="Bỏ sắp xếp"
                  >
                    ×
                  </button>
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11.5px] font-semibold text-emerald-800">
                Hiển thị {isAllClasses ? filteredAggregatedInvoices.length : filteredInvoices.length} dòng
              </span>
              <button
                onClick={handleClearAllFilters}
                className="font-bold text-emerald-700 hover:text-emerald-900 underline text-xs cursor-pointer"
              >
                Xóa tất cả
              </button>
            </div>
          </div>
        )}

        {/* Mobile Invoice Cards (< sm) */}
        <div className="block sm:hidden divide-y divide-slate-100">
          {isAllClasses ? (
            // Mobile: Chế độ Toàn Bộ Các Lớp (Gộp theo học viên)
            filteredAggregatedInvoices.map((agg) => {
              const isPaid = agg.status === "PAID";
              return (
                <div key={agg.studentId} className="p-3.5 bg-white hover:bg-slate-50 transition-colors">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[10px] font-bold text-slate-400">
                          {agg.studentCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleOpenQuickSurcharge(agg.student, agg.classItems[0]?.classId)}
                          className="text-left text-xs font-bold text-slate-900 hover:text-brand-primary hover:underline transition-colors"
                          title="Bấm vào học sinh để thêm phụ phí"
                        >
                          {agg.studentName}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenQuickSurcharge(agg.student, agg.classItems[0]?.classId)}
                          className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800 border border-amber-200 hover:bg-amber-100"
                          title="Thêm phụ phí cho học sinh này"
                        >
                          <Plus className="h-2.5 w-2.5" />
                          <span>Phụ phí</span>
                        </button>
                        {agg.classItems.length > 1 && (
                          <span className="rounded bg-teal-100 text-teal-800 px-1.5 py-0.2 text-[9.5px] font-extrabold border border-teal-200">
                            Học {agg.classItems.length} lớp
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {agg.classItems.map((c) => (
                          <span key={c.classId} className="rounded bg-emerald-50 text-emerald-800 px-1.5 py-0.2 text-[9.5px] font-bold border border-emerald-200">
                            {c.className} ({c.presentCount}b)
                          </span>
                        ))}
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 mt-1">
                        SĐT: {agg.parentPhone}
                      </p>
                    </div>

                    <button
                      onClick={() => toggleAggregatedPaymentStatus(agg)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition-all shadow-sm ${
                        isPaid
                          ? "bg-emerald-100 text-brand-primary active:bg-emerald-200"
                          : "bg-amber-100 text-amber-800 active:bg-amber-200"
                      }`}
                    >
                      {isPaid ? <Check className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                      <span>{isPaid ? "Đã đóng" : "Chờ đóng"}</span>
                    </button>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-50 pt-2">
                    <div>
                      <span className="text-[10px] text-slate-400">Tổng buổi học: </span>
                      <span className="text-xs font-bold text-slate-700">
                        {agg.totalPresentCount} buổi
                      </span>
                      {agg.classItems.length > 1 && (
                        <span className="text-[10px] text-slate-400 ml-1">
                          ({agg.classItems.map((c) => `${c.presentCount}b`).join(" + ")})
                        </span>
                      )}
                    </div>
                    <span className="text-sm font-black text-brand-primary">
                      {formatCurrencyVND(agg.totalAmount)}
                    </span>
                  </div>

                  {/* Quick Action Buttons on Mobile */}
                  <div className="mt-2.5 grid grid-cols-4 gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      onClick={() => handleOpenReceipt(buildAggregatedInvoiceCardData(agg))}
                      className="flex items-center justify-center gap-1 rounded bg-emerald-600 py-1.5 text-[11px] font-bold text-white shadow-xs active:bg-emerald-700"
                      title="Xem & In Phiếu thu học phí"
                    >
                      <ReceiptText className="h-3.5 w-3.5" />
                      <span>Phiếu Thu</span>
                    </button>
                    <button
                      onClick={() => handleOpenAggregatedVietQr(agg)}
                      className="flex items-center justify-center gap-1 rounded bg-emerald-50 py-1.5 text-[11px] font-semibold text-brand-primary border border-emerald-200 active:bg-emerald-100"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>Mã QR</span>
                    </button>
                    <button
                      onClick={() => downloadInvoiceCardPng(buildAggregatedInvoiceCardData(agg))}
                      className="flex items-center justify-center gap-1 rounded bg-slate-100 py-1.5 text-[11px] font-semibold text-slate-700 border border-slate-200 active:bg-slate-200"
                      title="Tải ảnh PNG thẻ học phí gộp"
                    >
                      <FileImage className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Ảnh PNG</span>
                    </button>
                    <button
                      onClick={() => {
                        setSelectedStudentForParentModal(agg.studentId);
                        setZaloModalInitialTab(!agg.zaloSentAt && agg.zaloFailedAt ? "FAILED" : "ALL");
                        setZaloParentModalOpen(true);
                      }}
                      className={`flex items-center justify-center gap-1 rounded py-1.5 text-[11px] font-semibold border ${
                        !agg.zaloSentAt && agg.zaloFailedAt
                          ? "bg-rose-50 text-rose-700 border-rose-300 active:bg-rose-100"
                          : "bg-emerald-50 text-emerald-800 border-emerald-200 active:bg-emerald-100"
                      }`}
                      title={!agg.zaloSentAt && agg.zaloFailedAt ? (agg.zaloFailReason || "Gửi lỗi — Cần gửi thủ công") : "Mở Tool Zalo"}
                    >
                      {!agg.zaloSentAt && agg.zaloFailedAt ? (
                        <>
                          <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                          <span>Gửi lỗi</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-3.5 w-3.5 text-emerald-600" />
                          <span>{agg.zaloSentAt ? "Đã gửi" : "Tool Zalo"}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            // Mobile: Chế độ Lớp Đơn lẻ
            filteredInvoices.map((inv) => {
              const student = dataStore.students.find((s) => s.id === inv.studentId);
              const isPaid = inv.status === "PAID";
              const otherInvs = student
                ? dataStore.invoices.filter(
                    (o) =>
                      classes.some((c) => c.id === o.classId) &&
                      o.studentId === student.id &&
                      o.classId !== inv.classId &&
                      o.month === selectedMonth &&
                      o.year === selectedYear
                  )
                : [];

              return (
                <div key={inv.id} className="p-3.5 bg-white hover:bg-slate-50 transition-colors">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[10px] font-bold text-slate-400">
                          {student?.code}
                        </span>
                        <button
                          type="button"
                          onClick={() => student && handleOpenQuickSurcharge(student, inv.classId)}
                          className="text-left text-xs font-bold text-slate-900 hover:text-brand-primary hover:underline transition-colors"
                          title="Bấm vào học sinh để thêm phụ phí"
                        >
                          {student?.fullName}
                        </button>
                        {student && (
                          <button
                            type="button"
                            onClick={() => handleOpenQuickSurcharge(student, inv.classId)}
                            className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800 border border-amber-200 hover:bg-amber-100"
                            title="Thêm phụ phí cho học sinh này"
                          >
                            <Plus className="h-2.5 w-2.5" />
                            <span>Phụ phí</span>
                          </button>
                        )}
                        {otherInvs.length > 0 && (
                          <span className="rounded bg-teal-100 text-teal-800 px-1.5 py-0.2 text-[9.5px] font-extrabold border border-teal-200">
                            Học {1 + otherInvs.length} lớp
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                        SĐT: {student?.parentPhone}
                      </p>
                    </div>

                    <button
                      onClick={() => togglePaymentStatus(inv.id)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition-all shadow-sm ${
                        isPaid
                          ? "bg-emerald-100 text-brand-primary active:bg-emerald-200"
                          : "bg-amber-100 text-amber-800 active:bg-amber-200"
                      }`}
                    >
                      {isPaid ? <Check className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                      <span>{isPaid ? "Đã đóng" : "Chờ đóng"}</span>
                    </button>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-50 pt-2">
                    <div>
                      <span className="text-[10px] text-slate-400">Đã học: </span>
                      <span className="text-xs font-bold text-slate-700">
                        {inv.presentCount} / {classSessions.length} buổi
                      </span>
                      <span className="text-[10px] text-slate-400 ml-1">
                        ({formatCurrencyVND(inv.feePerSession)}/b)
                      </span>
                    </div>
                    <span className="text-sm font-black text-brand-primary">
                      {formatCurrencyVND(inv.totalAmount)}
                    </span>
                  </div>

                  {/* Quick Action Buttons on Mobile */}
                  <div className="mt-2.5 grid grid-cols-4 gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      onClick={() => student && handleOpenReceipt(buildInvoiceCardData(inv, student, preferConsolidatedCards))}
                      className="flex items-center justify-center gap-1 rounded bg-emerald-600 py-1.5 text-[11px] font-bold text-white shadow-xs active:bg-emerald-700"
                      title="Xem & In Phiếu thu học phí"
                    >
                      <ReceiptText className="h-3.5 w-3.5" />
                      <span>Phiếu Thu</span>
                    </button>
                    <button
                      onClick={() => student && handleOpenVietQr(inv, student)}
                      className="flex items-center justify-center gap-1 rounded bg-emerald-50 py-1.5 text-[11px] font-semibold text-brand-primary border border-emerald-200 active:bg-emerald-100"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>Mã QR</span>
                    </button>
                    <button
                      onClick={() => student && downloadInvoiceCardPng(buildInvoiceCardData(inv, student, preferConsolidatedCards))}
                      className="flex items-center justify-center gap-1 rounded bg-slate-100 py-1.5 text-[11px] font-semibold text-slate-700 border border-slate-200 active:bg-slate-200"
                      title="Tải ảnh PNG thẻ học phí"
                    >
                      <FileImage className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Ảnh PNG</span>
                    </button>
                    <button
                      onClick={() => {
                        if (student) {
                          setSelectedStudentForParentModal(student.id);
                          setZaloModalInitialTab(!inv.zaloSentAt && inv.zaloFailedAt ? "FAILED" : "ALL");
                          setZaloParentModalOpen(true);
                        }
                      }}
                      className={`flex items-center justify-center gap-1 rounded py-1.5 text-[11px] font-semibold border ${
                        !inv.zaloSentAt && inv.zaloFailedAt
                          ? "bg-rose-50 text-rose-700 border-rose-300 active:bg-rose-100"
                          : "bg-emerald-50 text-emerald-800 border-emerald-200 active:bg-emerald-100"
                      }`}
                      title={!inv.zaloSentAt && inv.zaloFailedAt ? (inv.zaloFailReason || "Gửi lỗi — Cần gửi thủ công") : "Mở Tool Zalo"}
                    >
                      {!inv.zaloSentAt && inv.zaloFailedAt ? (
                        <>
                          <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                          <span>Gửi lỗi</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-3.5 w-3.5 text-emerald-600" />
                          <span>{inv.zaloSentAt ? "Đã gửi" : "Tool Zalo"}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {((isAllClasses && filteredAggregatedInvoices.length === 0) ||
            (!isAllClasses && filteredInvoices.length === 0)) && (
            <div className="p-8 text-center text-slate-400 text-xs space-y-2">
              <p>
                {totalStudentCount > 0
                  ? paymentStatusFilter === "PENDING" && Object.keys(columnFilters).length === 0 && !searchTerm.trim()
                    ? `Tất cả học viên đã hoàn tất đóng học phí tháng ${selectedMonth}/${selectedYear}.`
                    : paymentStatusFilter === "PAID" && Object.keys(columnFilters).length === 0 && !searchTerm.trim()
                    ? `Chưa có học viên nào đóng học phí tháng ${selectedMonth}/${selectedYear}.`
                    : "Không tìm thấy học viên nào phù hợp với bộ lọc hiện tại."
                  : "Chưa có dữ liệu học phí cho lớp này."}
              </p>
              {totalStudentCount > 0 && (activeFilterCount > 0 || searchTerm.trim()) && (
                <button
                  type="button"
                  onClick={handleClearAllFilters}
                  className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Xem tất cả học viên</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop Table (sm and up) */}
        <div className="hidden sm:block overflow-x-auto min-h-[420px]">
          {isAllClasses ? (
            // Bảng Desktop: Chế độ Toàn Bộ Các Lớp (Gộp học sinh 1 dòng duy nhất)
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="sticky left-0 z-20 bg-slate-50 px-2 py-2.5 w-[65px] min-w-[65px]">
                    <ExcelColumnFilter
                      title="Mã HV"
                      columnKey="studentCode"
                      distinctValues={aggregatedDistinctValues.studentCode}
                      currentFilter={columnFilters.studentCode}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="sticky left-[65px] z-20 bg-slate-50 px-2.5 py-2.5 min-w-[135px] shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                    <ExcelColumnFilter
                      title="Họ và Tên"
                      columnKey="studentName"
                      distinctValues={aggregatedDistinctValues.studentName}
                      currentFilter={columnFilters.studentName}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 max-w-[130px]">
                    <ExcelColumnFilter
                      title="Lớp"
                      columnKey="classes"
                      distinctValues={aggregatedDistinctValues.classes}
                      currentFilter={columnFilters.classes}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5">
                    <ExcelColumnFilter
                      title="SĐT"
                      columnKey="parentPhone"
                      distinctValues={aggregatedDistinctValues.parentPhone}
                      currentFilter={columnFilters.parentPhone}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 text-center">
                    <ExcelColumnFilter
                      title="Buổi Học"
                      columnKey="totalPresentCount"
                      align="center"
                      isNumericOrDate
                      distinctValues={aggregatedDistinctValues.totalPresentCount}
                      currentFilter={columnFilters.totalPresentCount}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 max-w-[125px]">Chi Tiết Ngày</th>
                  <th className="px-2 py-2.5 text-right">
                    <ExcelColumnFilter
                      title="Đơn Giá"
                      columnKey="feePerSession"
                      align="right"
                      isNumericOrDate
                      distinctValues={aggregatedDistinctValues.feePerSession}
                      currentFilter={columnFilters.feePerSession}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2.5 py-2.5 text-right">
                    <ExcelColumnFilter
                      title="Tổng Học Phí"
                      columnKey="totalAmount"
                      align="right"
                      isNumericOrDate
                      distinctValues={aggregatedDistinctValues.totalAmount}
                      currentFilter={columnFilters.totalAmount}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 text-center">
                    <ExcelColumnFilter
                      title="Trạng Thái"
                      columnKey="status"
                      align="center"
                      distinctValues={aggregatedDistinctValues.status}
                      currentFilter={statusColumnFilter}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 text-center">Hành Động</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAggregatedInvoices.map((agg) => {
                  return (
                    <tr key={agg.studentId} className="group hover:bg-slate-50/80 transition-colors">
                      <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 px-2 py-2 font-mono font-bold text-slate-700 whitespace-nowrap">
                        {agg.studentCode}
                      </td>
                      <td className="sticky left-[65px] z-10 bg-white group-hover:bg-slate-50 px-2.5 py-2 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handleOpenQuickSurcharge(agg.student, agg.classItems[0]?.classId)}
                            className="font-bold text-slate-900 hover:text-brand-primary hover:underline whitespace-nowrap text-left transition-colors"
                            title="Bấm vào học sinh để thêm phụ phí"
                          >
                            {agg.studentName}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenQuickSurcharge(agg.student, agg.classItems[0]?.classId)}
                            className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1 py-0.2 text-[9px] font-bold text-amber-800 border border-amber-200 hover:bg-amber-100 opacity-80 group-hover:opacity-100 transition-opacity"
                            title="Thêm phụ phí cho học sinh này"
                          >
                            <Plus className="h-2.5 w-2.5" />
                            <span>Phụ phí</span>
                          </button>
                          {agg.classItems.length > 1 && (
                            <span className="rounded bg-teal-100 text-teal-800 px-1 py-0.2 text-[9px] font-extrabold border border-teal-200">
                              {agg.classItems.length} lớp
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2 max-w-[130px]">
                        <div className="flex flex-wrap gap-1">
                          {agg.classItems.map((c) => (
                            <span
                              key={c.classId}
                              className="inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-primary border border-emerald-200 truncate max-w-[120px]"
                              title={`${c.className} (${c.presentCount} buổi)`}
                            >
                              {c.className} ({c.presentCount}b)
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <span className="font-mono text-xs font-bold text-slate-800">
                          {agg.parentPhone}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-extrabold text-brand-primary border border-emerald-200 text-[11px]">
                          {agg.totalPresentCount} buổi
                        </span>
                        {agg.classItems.length > 1 && (
                          <p className="text-[9.5px] text-slate-400 font-mono">
                            ({agg.classItems.map((c) => `${c.presentCount}b`).join("+")})
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-2 text-[11px] text-slate-600 max-w-[125px]">
                        <div className="space-y-0.5">
                          {agg.classItems.map((c) => (
                            <div key={c.classId} className="truncate" title={`${c.className}: ${c.presentDates.length > 0 ? c.presentDates.join(", ") : "Chưa có"}`}>
                              <strong className="text-slate-800 text-[10.5px]">{c.className}:</strong>{" "}
                              <span className="font-mono text-[10px] text-slate-600">
                                {c.presentDates.length > 0 ? c.presentDates.join(", ") : "0b"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        {agg.classItems.length === 1 ? (
                          <div className="flex items-center justify-end gap-1">
                            <span className="font-bold text-slate-800 text-[11.5px]">
                              {formatCurrencyVND(agg.classItems[0].feePerSession)}
                            </span>
                            <button
                              onClick={() => handleOpenEditFee(agg.student, agg.classItems[0].feePerSession)}
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-brand-primary transition-colors"
                              title="Sửa đơn giá học phí"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-0.5 text-[10px]">
                            {agg.classItems.map((c) => (
                              <div key={c.classId} className="text-slate-600 font-medium truncate">
                                {formatCurrencyVND(c.feePerSession)}/b
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <p className="font-black text-slate-900 text-[13px]">
                          {formatCurrencyVND(agg.totalAmount)}
                        </p>
                        {(() => {
                          const studentInvs = dataStore.invoices.filter(
                            (i) =>
                              classes.some((c) => c.id === i.classId) &&
                              i.studentId === agg.student.id &&
                              i.month === selectedMonth &&
                              i.year === selectedYear
                          );
                          const totalSurcharge = studentInvs.reduce((sum, i) => sum + (i.surchargeAmount || 0), 0);
                          if (totalSurcharge <= 0) return null;
                          return (
                            <span className="inline-flex items-center rounded bg-amber-50 border border-amber-200 px-1 py-0.2 text-[9.5px] font-bold text-amber-800">
                              +{formatCurrencyVND(totalSurcharge)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <button
                          onClick={() => toggleAggregatedPaymentStatus(agg)}
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold transition-all ${
                            agg.status === "PAID"
                              ? "bg-emerald-100 text-brand-primary hover:bg-emerald-200"
                              : "bg-amber-100 text-amber-800 hover:bg-amber-200"
                          }`}
                          title="Bấm để đổi trạng thái tất cả các lớp của học sinh này"
                        >
                          {agg.status === "PAID" ? (
                            <>
                              <Check className="h-3 w-3" />
                              <span>Đã đóng</span>
                            </>
                          ) : (
                            <>
                              <Clock className="h-3 w-3" />
                              <span>Chờ đóng</span>
                            </>
                          )}
                        </button>
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          {/* Nút Xem & In Phiếu Thu */}
                          <button
                            onClick={() => handleOpenReceipt(buildAggregatedInvoiceCardData(agg))}
                            className="flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-1 text-[10.5px] font-bold text-emerald-800 border border-emerald-200 transition-colors hover:bg-emerald-100 shadow-2xs active:scale-95"
                            title="Xem & In phiếu thu học phí có mã VietQR động của học sinh này"
                          >
                            <ReceiptText className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Phiếu Thu</span>
                          </button>

                          {/* Nút VietQR Gộp */}
                          <button
                            onClick={() => handleOpenAggregatedVietQr(agg)}
                            className="flex h-6 w-6 items-center justify-center rounded bg-emerald-50 text-brand-primary transition-colors hover:bg-emerald-100"
                            title="Xem mã VietQR tổng hợp đủ các lớp của học viên này"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                          </button>

                          {/* Nút Tải Ảnh Thẻ Gộp */}
                          <button
                            onClick={() => downloadInvoiceCardPng(buildAggregatedInvoiceCardData(agg))}
                            className="flex h-6 w-6 items-center justify-center rounded bg-slate-100 text-slate-700 transition-colors hover:bg-emerald-50 hover:text-emerald-700"
                            title="Tải 1 ảnh PNG thẻ học phí tổng hợp đủ các lớp của em này"
                          >
                            <FileImage className="h-3.5 w-3.5 text-emerald-600" />
                          </button>

                          {/* Nút Gửi Qua Tool Zalo */}
                          <button
                            onClick={() => {
                              setSelectedStudentForParentModal(agg.studentId);
                              setZaloModalInitialTab(!agg.zaloSentAt && agg.zaloFailedAt ? "FAILED" : "ALL");
                              setZaloParentModalOpen(true);
                            }}
                            className={`flex items-center gap-1 rounded px-2 py-1 text-[10.5px] font-bold shadow-xs transition-all active:scale-95 ${
                              agg.zaloSentAt
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100"
                                : agg.zaloFailedAt
                                ? "bg-rose-50 text-rose-700 border border-rose-300 hover:bg-rose-100"
                                : "bg-emerald-600 text-white hover:bg-emerald-700"
                            }`}
                            title={
                              agg.zaloSentAt
                                ? `Đã gửi qua Tool lúc ${new Date(agg.zaloSentAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}. Bấm để xem.`
                                : agg.zaloFailedAt
                                ? `Tool Zalo gửi lỗi: ${agg.zaloFailReason || "Không tìm thấy / chặn tìm kiếm SĐT"}. Bấm để gửi thủ công.`
                                : "Mở Tool Zalo để gửi thẻ học phí tổng hợp cho phụ huynh em này"
                            }
                          >
                            {agg.zaloSentAt ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" />
                                <span>Đã gửi</span>
                              </>
                            ) : agg.zaloFailedAt ? (
                              <>
                                <AlertCircle className="h-3 w-3 text-rose-600" />
                                <span>Gửi lỗi</span>
                              </>
                            ) : (
                              <>
                                <Send className="h-3 w-3" />
                                <span>Tool Zalo</span>
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {filteredAggregatedInvoices.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400">
                      <p>
                        {totalStudentCount > 0
                          ? paymentStatusFilter === "PENDING" && Object.keys(columnFilters).length === 0 && !searchTerm.trim()
                            ? `Tất cả học viên đã hoàn tất đóng học phí tháng ${selectedMonth}/${selectedYear}.`
                            : paymentStatusFilter === "PAID" && Object.keys(columnFilters).length === 0 && !searchTerm.trim()
                            ? `Chưa có học viên nào đóng học phí tháng ${selectedMonth}/${selectedYear}.`
                            : "Không tìm thấy học viên nào phù hợp với bộ lọc hiện tại."
                          : `Chưa có dữ liệu học phí trong tháng ${selectedMonth}/${selectedYear}.`}
                      </p>
                      {totalStudentCount > 0 && (activeFilterCount > 0 || searchTerm.trim()) && (
                        <button
                          type="button"
                          onClick={handleClearAllFilters}
                          className="mt-2.5 inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Xem tất cả học viên</span>
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            // Bảng Desktop: Chế độ Lớp Đơn lẻ
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="sticky left-0 z-20 bg-slate-50 px-2 py-2.5 w-[65px] min-w-[65px]">
                    <ExcelColumnFilter
                      title="Mã HV"
                      columnKey="studentCode"
                      distinctValues={singleClassDistinctValues.studentCode}
                      currentFilter={columnFilters.studentCode}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="sticky left-[65px] z-20 bg-slate-50 px-2.5 py-2.5 min-w-[135px] shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                    <ExcelColumnFilter
                      title="Họ và Tên"
                      columnKey="studentName"
                      distinctValues={singleClassDistinctValues.studentName}
                      currentFilter={columnFilters.studentName}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5">
                    <ExcelColumnFilter
                      title="SĐT"
                      columnKey="parentPhone"
                      distinctValues={singleClassDistinctValues.parentPhone}
                      currentFilter={columnFilters.parentPhone}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 text-center">
                    <ExcelColumnFilter
                      title="Buổi Có Mặt"
                      columnKey="presentCount"
                      align="center"
                      isNumericOrDate
                      distinctValues={singleClassDistinctValues.presentCount}
                      currentFilter={columnFilters.presentCount}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 max-w-[130px]">Ngày Đi Học</th>
                  <th className="px-2 py-2.5 text-right">
                    <ExcelColumnFilter
                      title="Đơn Giá"
                      columnKey="feePerSession"
                      align="right"
                      isNumericOrDate
                      distinctValues={singleClassDistinctValues.feePerSession}
                      currentFilter={columnFilters.feePerSession}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2.5 py-2.5 text-right">
                    <ExcelColumnFilter
                      title="Tổng Học Phí"
                      columnKey="totalAmount"
                      align="right"
                      isNumericOrDate
                      distinctValues={singleClassDistinctValues.totalAmount}
                      currentFilter={columnFilters.totalAmount}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 text-center">
                    <ExcelColumnFilter
                      title="Trạng Thái"
                      columnKey="status"
                      align="center"
                      distinctValues={singleClassDistinctValues.status}
                      currentFilter={statusColumnFilter}
                      onFilterChange={handleFilterChange}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="px-2 py-2.5 text-center">Hành Động</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((inv) => {
                  const student = dataStore.students.find((s) => s.id === inv.studentId);
                  const presentDates = student ? getPresentDatesForStudent(student.id, inv.classId) : [];
                  const otherInvs = student
                    ? dataStore.invoices.filter(
                        (o) =>
                          classes.some((c) => c.id === o.classId) &&
                          o.studentId === student.id &&
                          o.classId !== inv.classId &&
                          o.month === selectedMonth &&
                          o.year === selectedYear
                      )
                    : [];

                  return (
                    <tr key={inv.id} className="group hover:bg-slate-50/80 transition-colors">
                      <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 px-2 py-2 font-mono font-bold text-slate-700 whitespace-nowrap">
                        {student?.code}
                      </td>
                      <td className="sticky left-[65px] z-10 bg-white group-hover:bg-slate-50 px-2.5 py-2 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => student && handleOpenQuickSurcharge(student, inv.classId)}
                            className="font-bold text-slate-900 hover:text-brand-primary hover:underline whitespace-nowrap text-left transition-colors"
                            title="Bấm vào học sinh để thêm phụ phí"
                          >
                            {student?.fullName}
                          </button>
                          {student && (
                            <button
                              type="button"
                              onClick={() => handleOpenQuickSurcharge(student, inv.classId)}
                              className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1 py-0.2 text-[9px] font-bold text-amber-800 border border-amber-200 hover:bg-amber-100 opacity-80 group-hover:opacity-100 transition-opacity"
                              title="Thêm phụ phí cho học sinh này"
                            >
                              <Plus className="h-2.5 w-2.5" />
                              <span>Phụ phí</span>
                            </button>
                          )}
                          {otherInvs.length > 0 && (
                            <span
                              className="rounded bg-teal-50 text-teal-700 px-1 py-0.2 text-[9px] font-extrabold border border-teal-200"
                              title={`Học sinh này còn tham gia ${otherInvs.length} lớp khác trong tháng`}
                            >
                              +{otherInvs.length} lớp
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <span className="font-mono text-xs font-bold text-slate-800">{student?.parentPhone}</span>
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-extrabold text-brand-primary border border-emerald-200 text-[11px]">
                          {inv.presentCount} / {classSessions.length} buổi
                        </span>
                      </td>
                      <td className="px-2 py-2 text-[11px] text-slate-600 max-w-[130px] truncate" title={presentDates.join(", ")}>
                        <span className="font-mono text-[10.5px] text-slate-700">
                          {presentDates.length > 0 ? presentDates.join(", ") : "Chưa có"}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <div className="text-right">
                            <p className="font-bold text-slate-800 text-[11.5px]">{formatCurrencyVND(inv.feePerSession)}</p>
                            {student?.customFeePerSession !== undefined && student?.customFeePerSession !== null ? (
                              student.customFeePerSession === 0 ? (
                                <span className="inline-block rounded bg-emerald-50 px-1 py-0.2 text-[9px] font-bold text-emerald-700 border border-emerald-200">
                                  Học bổng
                                </span>
                              ) : (
                                <span className="inline-block rounded bg-amber-50 px-1 py-0.2 text-[9px] font-bold text-amber-700 border border-amber-200">
                                  Giá riêng
                                </span>
                              )
                            ) : null}
                          </div>
                          <button
                            onClick={() => student && handleOpenEditFee(student, inv.feePerSession)}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-brand-primary transition-colors"
                            title="Sửa đơn giá học phí cho học viên này"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <p className="font-black text-slate-900 text-[13px]">
                          {formatCurrencyVND(inv.totalAmount)}
                        </p>
                        {inv.surchargeAmount && inv.surchargeAmount > 0 ? (
                          <span
                            className="inline-flex items-center gap-1 rounded bg-amber-50 border border-amber-200 px-1 py-0.2 text-[9.5px] font-bold text-amber-800"
                            title={inv.surcharges?.map((s) => `${s.title}: ${formatCurrencyVND(s.amount)}`).join(", ")}
                          >
                            +{formatCurrencyVND(inv.surchargeAmount)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <button
                          onClick={() => togglePaymentStatus(inv.id)}
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold transition-all ${
                            inv.status === "PAID"
                              ? "bg-emerald-100 text-brand-primary hover:bg-emerald-200"
                              : "bg-amber-100 text-amber-800 hover:bg-amber-200"
                          }`}
                          title="Bấm để đổi trạng thái"
                        >
                          {inv.status === "PAID" ? (
                            <>
                              <Check className="h-3 w-3" />
                              <span>Đã đóng</span>
                            </>
                          ) : (
                            <>
                              <Clock className="h-3 w-3" />
                              <span>Chờ đóng</span>
                            </>
                          )}
                        </button>
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          {/* Nút Xem & In Phiếu Thu */}
                          <button
                            onClick={() => student && handleOpenReceipt(buildInvoiceCardData(inv, student, preferConsolidatedCards))}
                            className="flex items-center gap-1 rounded-lg bg-emerald-50 px-1.5 py-1 text-[10.5px] font-bold text-emerald-800 border border-emerald-200 transition-colors hover:bg-emerald-100 shadow-2xs active:scale-95"
                            title="Xem & In phiếu thu học phí có mã VietQR động của học sinh này"
                          >
                            <ReceiptText className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Phiếu Thu</span>
                          </button>

                          {/* Nút VietQR */}
                          <button
                            onClick={() => student && handleOpenVietQr(inv, student)}
                            className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-50 text-brand-primary transition-colors hover:bg-emerald-100"
                            title={
                              otherInvs.length > 0 && preferConsolidatedCards
                                ? "Xem mã VietQR tổng hợp đủ các lớp của em này"
                                : "Xem mã VietQR riêng lớp này"
                            }
                          >
                            <QrCode className="h-4 w-4" />
                          </button>

                          {/* Nút Tải Ảnh Thẻ Học Phí PNG */}
                          <button
                            onClick={() => student && downloadInvoiceCardPng(buildInvoiceCardData(inv, student, preferConsolidatedCards))}
                            className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-100 text-slate-700 transition-colors hover:bg-emerald-50 hover:text-emerald-700"
                            title={
                              otherInvs.length > 0 && preferConsolidatedCards
                                ? "Tải ảnh thẻ PNG tổng hợp đủ các lớp của em này"
                                : "Tải ảnh thẻ PNG riêng lớp này"
                            }
                          >
                            <FileImage className="h-3.5 w-3.5 text-emerald-600" />
                          </button>

                          {/* Nút Gửi Qua Tool Zalo */}
                          <button
                            onClick={() => {
                              if (student) {
                                setSelectedStudentForParentModal(student.id);
                                setZaloModalInitialTab(!inv.zaloSentAt && inv.zaloFailedAt ? "FAILED" : "ALL");
                                setZaloParentModalOpen(true);
                              }
                            }}
                            className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-[10.5px] font-bold shadow-xs transition-all active:scale-95 ${
                              inv.zaloSentAt
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100"
                                : inv.zaloFailedAt
                                ? "bg-rose-50 text-rose-700 border border-rose-300 hover:bg-rose-100"
                                : "bg-emerald-600 text-white hover:bg-emerald-700"
                            }`}
                            title={
                              inv.zaloSentAt
                                ? `Đã gửi qua Tool lúc ${new Date(inv.zaloSentAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}. Bấm để xem.`
                                : inv.zaloFailedAt
                                ? `Tool Zalo gửi lỗi: ${inv.zaloFailReason || "Không tìm thấy / chặn tìm kiếm SĐT"}. Bấm để gửi thủ công.`
                                : "Mở Tool Zalo để gửi thẻ học phí cho phụ huynh em này"
                            }
                          >
                            {inv.zaloSentAt ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" />
                                <span>Đã gửi Tool</span>
                              </>
                            ) : inv.zaloFailedAt ? (
                              <>
                                <AlertCircle className="h-3 w-3 text-rose-600" />
                                <span>Gửi lỗi</span>
                              </>
                            ) : (
                              <>
                                <Send className="h-3 w-3" />
                                <span>Tool Zalo</span>
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {filteredInvoices.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      <p>
                        {totalStudentCount > 0
                          ? paymentStatusFilter === "PENDING" && Object.keys(columnFilters).length === 0 && !searchTerm.trim()
                            ? `Tất cả học viên của lớp này đã hoàn tất đóng học phí tháng ${selectedMonth}/${selectedYear}.`
                            : paymentStatusFilter === "PAID" && Object.keys(columnFilters).length === 0 && !searchTerm.trim()
                            ? `Chưa có học viên nào của lớp này đóng học phí tháng ${selectedMonth}/${selectedYear}.`
                            : "Không tìm thấy học viên nào phù hợp với bộ lọc hiện tại."
                          : `Chưa có dữ liệu học phí cho lớp này trong tháng ${selectedMonth}/${selectedYear}. Khi HLV thực hiện điểm danh học viên, hệ thống sẽ tự động tính học phí.`}
                      </p>
                      {totalStudentCount > 0 && (activeFilterCount > 0 || searchTerm.trim()) && (
                        <button
                          type="button"
                          onClick={handleClearAllFilters}
                          className="mt-2.5 inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Xem tất cả học viên</span>
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  )}

      {/* Modal Điều Chỉnh Học Phí Riêng Học Viên */}
      {editingStudentFee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-transparent animate-fade-in">
          <div className="w-full max-w-md rounded-lg bg-white p-5 border border-slate-100 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded bg-emerald-50 text-brand-primary">
                  <DollarSign className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-900">
                  Điều Chỉnh Học Phí Học Viên
                </h3>
              </div>
              <button
                onClick={() => setEditingStudentFee(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3.5 space-y-3 text-xs">
              <div className="rounded bg-slate-50 p-2.5 border border-slate-100">
                <p className="font-semibold text-slate-900 text-sm">
                  {editingStudentFee.student.fullName} ({editingStudentFee.student.code})
                </p>
                <p className="mt-0.5 text-slate-500">
                  Lớp: <strong className="text-slate-800">{selectedClass?.name}</strong> • Đơn giá chuẩn của lớp: <strong className="text-brand-primary">{formatCurrencyVND(selectedClass?.feePerSession || 150000)}/buổi</strong>
                </p>
              </div>

              <div>
                <label className="font-semibold text-slate-700">
                  Đơn giá học phí áp dụng cho học viên này (VNĐ / buổi)
                </label>
                <div className="relative mt-1">
                  <input
                    type="number"
                    min="0"
                    step="5000"
                    placeholder="0"
                    value={customFeeInput}
                    onChange={(e) => setCustomFeeInput(e.target.value)}
                    className="w-full rounded border border-slate-200 p-2 pr-7 text-sm font-bold text-slate-900 focus:border-brand-primary focus:outline-none"
                  />
                  <span className="pointer-events-none absolute right-2.5 top-2 font-bold text-slate-400">
                    đ
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Áp dụng cho học viên học bổng (0đ), miễn phí, ưu đãi anh/chị em, hoặc đơn giá kèm riêng.
                </p>
              </div>

              <div className="mt-4 flex flex-col gap-2 pt-1 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleSaveCustomFee(false)}
                  className="w-full rounded bg-brand-primary py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover transition-colors"
                >
                  Lưu Đơn Giá Riêng Cho Học Viên
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveCustomFee(true)}
                  className="w-full rounded border border-slate-200 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
                >
                  Đặt Lại Theo Giá Chung Của Lớp ({formatCurrencyVND(selectedClass?.feePerSession || 150000)})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {/* Modal Xem & In Phiếu Thu Học Phí */}
      <InvoiceReceiptModal
        isOpen={receiptModalOpen}
        onClose={() => setReceiptModalOpen(false)}
        data={activeReceiptData}
        onOpenZaloTool={() => {
          if (activeReceiptData) {
            const st = dataStore.students.find((s) => s.code === activeReceiptData.studentCode);
            setSelectedStudentForParentModal(st?.id);
          }
          setZaloModalInitialTab("ALL");
          setZaloParentModalOpen(true);
        }}
      />

      {activeQrData && (
        <VietQrModal
          isOpen={vietQrModalOpen}
          onClose={() => setVietQrModalOpen(false)}
          studentName={activeQrData.studentName}
          studentCode={activeQrData.studentCode}
          amount={activeQrData.amount}
          month={activeQrData.month}
          year={activeQrData.year}
          qrUrl={activeQrData.qrUrl}
          transferContent={activeQrData.transferContent}
          bankName={activeQrData.bankName}
          bankAccount={activeQrData.bankAccount}
          accountHolder={activeQrData.accountHolder}
        />
      )}

      {/* Modal HLV Gửi Thẻ Học Phí Bằng Tool Zalo EXE */}
      <ZaloParentSenderModal
        isOpen={zaloParentModalOpen}
        onClose={() => setZaloParentModalOpen(false)}
        classroom={
          selectedClass || {
            id: "all",
            name: "Toàn bộ các lớp",
            level: "Tất cả",
            feePerSession: 0,
            schedule: "",
            branchId: "",
            coachId: currentCoachId,
            isActive: true,
            shareWithAdmin: true,
          }
        }
        branch={
          selectedClass
            ? {
                id: selectedClass.branchId || "",
                name: getClassBranchName(selectedClass) || branchInfo?.name || "Cơ sở",
                address: branchInfo?.address || "",
                phone: branchInfo?.phone || null,
              }
            : branchInfo || null
        }
        month={selectedMonth}
        year={selectedYear}
        initialStudentId={selectedStudentForParentModal}
        initialFilterTab={zaloModalInitialTab}
        onSentSuccess={reloadInvoices}
        students={
          isAllClasses
            ? aggregatedInvoices
                .filter((agg) => agg.status !== "PAID")
                .map((agg) => {
                  const cardData = buildAggregatedInvoiceCardData(agg);
                  return {
                    invoiceId: agg.invoiceIds[0] || "",
                    studentId: agg.studentId,
                    studentCode: agg.studentCode,
                    studentName: agg.studentName,
                    parentName: agg.student?.parentName || "",
                    parentPhone: agg.parentPhone,
                    cleanParentPhone: agg.parentPhone.replace(/[^0-9]/g, ""),
                    className: cardData.className,
                    branchName: cardData.branchName,
                    month: selectedMonth,
                    year: selectedYear,
                    presentCount: cardData.presentCount,
                    presentDates: cardData.presentDates,
                    feePerSession: cardData.feePerSession,
                    tuitionAmount: cardData.tuitionAmount,
                    surchargeAmount: cardData.surchargeAmount,
                    surcharges: cardData.surcharges,
                    totalAmount: cardData.totalAmount,
                    status: agg.status,
                    zaloSentAt: agg.zaloSentAt,
                    zaloFailedAt: agg.zaloFailedAt,
                    zaloFailReason: agg.zaloFailReason,
                    transferContent: cardData.transferContent,
                    vietQrUrl: cardData.vietQrUrl,
                    bankName: cardData.bankName,
                    bankAccount: cardData.bankAccount,
                    accountHolder: cardData.accountHolder,
                    isPrivateClass: cardData.isPrivateClass,
                    templateType: cardData.templateType,
                    customOrganizationName: cardData.customOrganizationName,
                    customTitle: cardData.customTitle,
                    customIntro: cardData.customIntro,
                    customFooterNote: cardData.customFooterNote,
                    customGreeting: cardData.customGreeting,
                    classList: cardData.classList,
                  };
                })
            : invoices
                .filter((inv) => inv.status !== "PAID" && (inv.presentCount > 0 || inv.totalAmount > 0))
                .map((inv) => {
                  const student = dataStore.students.find((s) => s.id === inv.studentId);
                  const cardData = student
                    ? buildInvoiceCardData(inv, student, preferConsolidatedCards)
                    : null;

                  return {
                    invoiceId: inv.id,
                    studentId: student?.id || "",
                    studentCode: student?.code || "HS",
                    studentName: student?.fullName || "Học viên",
                    parentName: student?.parentName || "",
                    parentPhone: student?.parentPhone || "",
                    cleanParentPhone: (student?.parentPhone || "").replace(/[^0-9]/g, ""),
                    className: cardData?.className || selectedClass?.name || "",
                    branchName: cardData?.branchName || getClassBranchName(selectedClass) || "",
                    month: selectedMonth,
                    year: selectedYear,
                    presentCount: cardData?.presentCount ?? inv.presentCount,
                    presentDates: cardData?.presentDates || getPresentDatesForStudent(student?.id || ""),
                    feePerSession: cardData?.feePerSession ?? inv.feePerSession,
                    tuitionAmount: cardData?.tuitionAmount ?? (inv.tuitionAmount ?? inv.presentCount * inv.feePerSession),
                    surchargeAmount: cardData?.surchargeAmount ?? (inv.surchargeAmount || 0),
                    surcharges: cardData?.surcharges ?? (inv.surcharges || []),
                    totalAmount: cardData?.totalAmount ?? inv.totalAmount,
                    status: inv.status,
                    zaloSentAt: inv.zaloSentAt,
                    zaloFailedAt: inv.zaloFailedAt,
                    zaloFailReason: inv.zaloFailReason,
                    transferContent: cardData?.transferContent || formatTuitionTransferContent(student?.fullName, selectedMonth),
                    vietQrUrl: cardData?.vietQrUrl || "",
                    bankName: cardData?.bankName || dataStore.bankConfig.bankName,
                    bankAccount: cardData?.bankAccount || dataStore.bankConfig.bankAccount,
                    accountHolder: cardData?.accountHolder || dataStore.bankConfig.accountHolder,
                    isPrivateClass: cardData?.isPrivateClass,
                    templateType: cardData?.templateType,
                    customOrganizationName: cardData?.customOrganizationName,
                    customTitle: cardData?.customTitle,
                    customIntro: cardData?.customIntro,
                    customFooterNote: cardData?.customFooterNote,
                    customGreeting: cardData?.customGreeting,
                    classList: cardData?.classList,
                  };
                })
        }
      />

      {/* Modal Thêm / Quản Lý Phụ Phí Nhanh Cho Học Sinh */}
      <QuickSurchargeModal
        isOpen={!!surchargeModalTarget}
        onClose={() => setSurchargeModalTarget(null)}
        student={surchargeModalTarget?.student || null}
        month={selectedMonth}
        year={selectedYear}
        availableClasses={surchargeModalTarget?.availableClasses || []}
        initialClassId={surchargeModalTarget?.initialClassId}
        onSuccess={reloadInvoices}
      />

      {/* Modal Xuất Hàng Loạt Ảnh Thẻ Học Phí PNG / ZIP */}
      <BatchCardExportModal
        isOpen={batchExportModalOpen}
        onClose={() => setBatchExportModalOpen(false)}
        className={isAllClasses ? `Toàn_Bộ_${classes.length}_Lớp` : (selectedClass?.name || "Lớp học")}
        month={selectedMonth}
        year={selectedYear}
        students={
          isAllClasses
            ? aggregatedInvoices.map((agg) => buildAggregatedInvoiceCardData(agg))
            : (invoices
                .filter((inv) => inv.presentCount > 0 || inv.totalAmount > 0)
                .map((inv) => {
                  const st = dataStore.students.find((s) => s.id === inv.studentId);
                  return st ? buildInvoiceCardData(inv, st, preferConsolidatedCards) : null;
                })
                .filter(Boolean) as InvoiceCardData[])
        }
      />
    </div>
  );
}

export default function CoachInvoicesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500">Đang tải dữ liệu học phí...</div>}>
      <InvoicesContent />
    </Suspense>
  );
}

