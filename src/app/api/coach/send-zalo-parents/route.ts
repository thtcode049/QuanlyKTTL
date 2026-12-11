import { NextRequest, NextResponse } from "next/server";
import { dataStore, isPaidPresentRecord, isPrivateClass, getPreviousMonthYear, ReceiptTemplateType } from "@/lib/data-store";
import { generateVietQrUrl, formatTuitionTransferContent, formatCurrencyVND } from "@/lib/vietqr";
import prisma from "@/lib/prisma";

function resolveServerReceiptFields(params: {
  isPrivate: boolean;
  studentName: string;
  studentCode: string;
  className: string;
  month: number;
  year: number;
  presentCount: number;
  totalAmount: number;
  transferContent: string;
}) {
  const templateType: ReceiptTemplateType = params.isPrivate ? "PRIVATE" : "CLUB";
  const tpl = dataStore.getReceiptTemplate(templateType);
  const fill = (raw: string) =>
    raw
      .replace(/\{studentName\}/g, params.studentName || "")
      .replace(/\{studentCode\}/g, params.studentCode || "")
      .replace(/\{className\}/g, params.className || "")
      .replace(/\{month\}/g, String(params.month))
      .replace(/\{year\}/g, String(params.year))
      .replace(/\{presentCount\}/g, String(params.presentCount))
      .replace(/\{totalAmount\}/g, formatCurrencyVND(params.totalAmount))
      .replace(/\{transferContent\}/g, params.transferContent || "");
  return {
    isPrivateClass: params.isPrivate,
    templateType,
    customOrganizationName: fill(tpl.organizationName),
    customTitle: fill(tpl.titleTemplate),
    customIntro: fill(tpl.bodyTemplate),
    customFooterNote: fill(tpl.footerNote),
    customGreeting: fill(tpl.greetingTemplate),
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const classId = searchParams.get("classId");
  const { month: defaultMonth, year: defaultYear } = getPreviousMonthYear();
  const month = parseInt(searchParams.get("month") || String(defaultMonth), 10);
  const year = parseInt(searchParams.get("year") || String(defaultYear), 10);

  // Nạp cấu hình mẫu phiếu thu & VietQR mới nhất từ DB để đồng bộ mọi thiết bị
  try {
    const appSettings = await prisma.appSetting.findMany();
    const globalRow = appSettings.find((s) => s.key === "global_settings");
    if (globalRow?.value && typeof globalRow.value === "object") {
      const gv = globalRow.value as any;
      if (gv.bankConfig) dataStore.updateBankConfig(gv.bankConfig);
      if (gv.zaloConfig) dataStore.updateZaloConfig(gv.zaloConfig);
    }
    const targetCls = classId && classId !== "all" ? dataStore.classes.find((c) => c.id === classId) : undefined;
    for (const s of appSettings) {
      if (!s.key.startsWith("coach_settings:") || !s.value || typeof s.value !== "object") continue;
      const cid = s.key.slice("coach_settings:".length);
      const cv = s.value as any;
      if (cv.bankConfig) dataStore.updateCoachBankConfig(cid, cv.bankConfig);
      if (cv.zaloConfig && (!targetCls || targetCls.coachId === cid)) {
        dataStore.updateZaloConfig(cv.zaloConfig);
      }
    }
  } catch (e) {}

  // Tính toán lại học phí
  dataStore.recalculateAllInvoices(month, year);

  const action = searchParams.get("action");
  const studentCode = searchParams.get("studentCode");

  if (action === "open_tool") {
    try {
      const fs = await import("fs");
      const path = await import("path");
      const os = await import("os");
      const { spawn } = await import("child_process");

      const home = os.homedir();
      const candidatePaths = [
        path.join(home, "Desktop", "Zalo_Bulk_Sender.exe"),
        path.join(home, "Downloads", "Zalo_Bulk_Sender.exe"),
        path.join(home, "Downloads", "Zalo_Bulk_Sender", "Zalo_Bulk_Sender.exe"),
        path.join(process.cwd(), "Zalo_Bulk_Sender.exe"),
        path.join(process.cwd(), "public", "downloads", "Zalo_Bulk_Sender.exe"),
        path.join(process.cwd(), "tools", "zalo-sender", "dist", "Zalo_Bulk_Sender.exe"),
        path.join(process.cwd(), "tools", "zalo-sender", "dist", "Zalo_Bulk_Sender", "Zalo_Bulk_Sender.exe"),
        path.join(home, ".kttl_zalo_sender", "Zalo_Bulk_Sender.exe"),
      ];

      let foundExe = "";
      for (const exePath of candidatePaths) {
        if (fs.existsSync(exePath)) {
          foundExe = exePath;
          break;
        }
      }

      if (!foundExe) {
        return NextResponse.json({
          success: false,
          message: "Không tìm thấy file Zalo_Bulk_Sender.exe trên máy. Vui lòng bấm nút 'Tải Tool (.exe)' để tải về!",
        });
      }

      const workDir = path.dirname(foundExe);
      const args: string[] = [];

      // Nếu có classId, tự động kết xuất dữ liệu hóa đơn và truyền đường dẫn vào tool
      if (classId) {
        try {
          const isAll = classId === "all";
          const targetClass = isAll
            ? ({ id: "all", name: "Toàn bộ các lớp" } as any)
            : dataStore.classes.find((c) => c.id === classId);
          const branch = isAll
            ? ({ id: "all", name: "Tất cả cơ sở" } as any)
            : dataStore.branches.find((b) => b.id === targetClass?.branchId);
          const invoices = dataStore.invoices.filter(
            (inv) =>
              (isAll || inv.classId === classId) &&
              inv.month === month &&
              inv.year === year &&
              inv.status !== "PAID"
          );

          let studentsList: any[] = [];
          if (isAll) {
            // Gom nhóm theo học sinh khi xuất toàn bộ các lớp
            const studentMap = new Map<string, any>();
            invoices.forEach((inv) => {
              const student = dataStore.students.find((s) => s.id === inv.studentId);
              if (!student) return;
              const cls = dataStore.classes.find((c) => c.id === inv.classId);
              const br = dataStore.branches.find((b) => b.id === cls?.branchId);

              const classSessions = dataStore.sessions.filter(
                (s) => s.classId === inv.classId && new Date(s.date).getMonth() + 1 === month && new Date(s.date).getFullYear() === year
              );
              const presentDates: string[] = [];
              classSessions.forEach((sess) => {
                const rec = sess.records.find((r) => r.studentId === student.id);
                if (isPaidPresentRecord(rec)) {
                  const d = new Date(sess.date);
                  presentDates.push(`${d.getDate()}/${d.getMonth() + 1}`);
                }
              });

              // Bỏ qua lớp học 0 buổi trong chi tiết phiếu thu
              if (inv.presentCount <= 0 && inv.totalAmount <= 0) return;

              const classItem = {
                classId: inv.classId,
                className: cls?.name || "Lớp học",
                branchName: cls?.customBranchName?.trim() || (cls?.branchId === "branch-private" ? "Lớp riêng của HLV" : br?.name) || "",
                presentCount: inv.presentCount,
                presentDates,
                feePerSession: inv.feePerSession,
                totalAmount: inv.totalAmount,
                status: inv.status,
              };

              if (!studentMap.has(student.id)) {
                studentMap.set(student.id, {
                  invoiceId: inv.id,
                  studentId: student.id,
                  studentCode: student.code || "HS",
                  studentName: student.fullName,
                  parentName: student.parentName,
                  parentPhone: student.parentPhone,
                  cleanParentPhone: (student.parentPhone || "").replace(/[^0-9]/g, ""),
                  className: cls?.name || "",
                  branchName: cls?.customBranchName?.trim() || (cls?.branchId === "branch-private" ? "Lớp riêng của HLV" : br?.name) || "",
                  month,
                  year,
                  presentCount: inv.presentCount,
                  presentDates,
                  feePerSession: inv.feePerSession,
                  totalAmount: inv.totalAmount,
                  status: inv.status,
                  classList: inv.presentCount > 0 ? [classItem] : [],
                });
              } else {
                const existing = studentMap.get(student.id)!;
                if (inv.presentCount > 0) {
                  existing.classList.push(classItem);
                }
                existing.presentCount += inv.presentCount;
                existing.totalAmount += inv.totalAmount;
                existing.presentDates = [...existing.presentDates, ...presentDates];
                if (inv.status === "PENDING") existing.status = "PENDING";
                if (existing.classList.length === 1) {
                  existing.className = existing.classList[0].className;
                  existing.feePerSession = existing.classList[0].feePerSession;
                } else if (existing.classList.length > 1) {
                  existing.className = `Tổng hợp ${existing.classList.length} lớp (${existing.classList.map((c: any) => c.className).join(", ")})`;
                }
              }
            });

            studentsList = Array.from(studentMap.values()).map((st) => {
              const transferContent = formatTuitionTransferContent(st.studentName, month);
              const primaryClass = st.classList[0];
              const targetCls = dataStore.classes.find((c) => c.name === primaryClass?.className);
              const coachBank = dataStore.getCoachBankConfig(targetCls?.coachId);
              const vietQrUrl =
                coachBank.useCustomQr && coachBank.customQrImage
                  ? coachBank.customQrImage
                  : generateVietQrUrl({
                      bankId: coachBank.bankId,
                      bankName: coachBank.bankName,
                      accountNo: coachBank.bankAccount,
                      accountName: coachBank.accountHolder,
                      template: "compact2",
                      amount: st.totalAmount,
                      description: transferContent,
                    });
              const isPriv =
                st.classList.length > 0 &&
                st.classList.every((c: any) => {
                  const cl = dataStore.classes.find((x) => x.id === c.classId || x.name === c.className);
                  return isPrivateClass(cl);
                });
              const tplFields = resolveServerReceiptFields({
                isPrivate: isPriv,
                studentName: st.studentName,
                studentCode: st.studentCode,
                className: st.className,
                month,
                year,
                presentCount: st.presentCount,
                totalAmount: st.totalAmount,
                transferContent,
              });
              return {
                ...st,
                ...tplFields,
                transferContent,
                vietQrUrl,
                bankName: coachBank.bankName,
                bankAccount: coachBank.bankAccount,
                accountHolder: coachBank.accountHolder,
                zaloChatUrl: `https://zalo.me/${st.cleanParentPhone}`,
              };
            });
          } else {
            const sessions = dataStore.sessions.filter((s) => {
              if (s.classId !== classId) return false;
              const d = new Date(s.date);
              return d.getMonth() + 1 === month && d.getFullYear() === year;
            });

            const coachBank = dataStore.getCoachBankConfig(targetClass?.coachId);

            studentsList = invoices.map((inv) => {
              const student = dataStore.students.find((s) => s.id === inv.studentId);
              const presentDates: string[] = [];
              sessions.forEach((sess) => {
                const rec = sess.records.find((r) => r.studentId === student?.id);
                if (isPaidPresentRecord(rec)) {
                  const d = new Date(sess.date);
                  presentDates.push(`${d.getDate()}/${d.getMonth() + 1}`);
                }
              });

              const transferContent = formatTuitionTransferContent(student?.fullName, month);
              const vietQrUrl =
                coachBank.useCustomQr && coachBank.customQrImage
                  ? coachBank.customQrImage
                  : generateVietQrUrl({
                      bankId: coachBank.bankId,
                      bankName: coachBank.bankName,
                      accountNo: coachBank.bankAccount,
                      accountName: coachBank.accountHolder,
                      template: "compact2",
                      amount: inv.totalAmount,
                      description: transferContent,
                    });

              const cleanPhone = (student?.parentPhone || "").replace(/[^0-9]/g, "");
              const tplFields = resolveServerReceiptFields({
                isPrivate: isPrivateClass(targetClass),
                studentName: student?.fullName || "",
                studentCode: student?.code || "",
                className: targetClass?.name || "",
                month,
                year,
                presentCount: inv.presentCount,
                totalAmount: inv.totalAmount,
                transferContent,
              });

              return {
                invoiceId: inv.id,
                studentId: student?.id,
                studentCode: student?.code,
                studentName: student?.fullName,
                parentName: student?.parentName,
                parentPhone: student?.parentPhone,
                cleanParentPhone: cleanPhone,
                className: targetClass?.name,
                branchName: targetClass?.customBranchName?.trim() || (targetClass?.branchId === "branch-private" ? "Lớp riêng của HLV" : branch?.name) || "",
                month,
                year,
                presentCount: inv.presentCount,
                presentDates,
                feePerSession: inv.feePerSession,
                totalAmount: inv.totalAmount,
                status: inv.status,
                ...tplFields,
                transferContent,
                vietQrUrl,
                bankName: coachBank.bankName,
                bankAccount: coachBank.bankAccount,
                accountHolder: coachBank.accountHolder,
              };
            });
          }

          const sendGreetingParam = searchParams.get("sendGreeting");
          const greetingTemplateParam = searchParams.get("greetingTemplate");

          const exportBundle = {
            exportTime: new Date().toISOString(),
            ...(greetingTemplateParam !== null || sendGreetingParam !== null
              ? {
                  greetingConfig: {
                    enabled: sendGreetingParam !== "false",
                    template: greetingTemplateParam || "",
                  },
                }
              : {}),
            classInfo: {
              classId,
              className: targetClass?.name,
              branchName: targetClass?.customBranchName?.trim() || (targetClass?.branchId === "branch-private" ? "Lớp riêng của HLV" : branch?.name) || "",
              month,
              year,
              totalSessions: isAll ? invoices.length : dataStore.sessions.filter((s) => s.classId === classId).length,
            },
            bankConfig: {
              bankName: dataStore.bankConfig.bankName,
              bankAccount: dataStore.bankConfig.bankAccount,
              accountHolder: dataStore.bankConfig.accountHolder,
            },
            totalStudents: studentsList.length,
            totalAmount: studentsList.reduce((sum, s) => sum + s.totalAmount, 0),
            students: studentsList,
          };

          const kttlDir = path.join(os.homedir(), ".kttl_zalo_sender");
          if (!fs.existsSync(kttlDir)) {
            fs.mkdirSync(kttlDir, { recursive: true });
          }
          const jsonTempPath = path.join(kttlDir, "invoices_auto_launch.json");
          fs.writeFileSync(jsonTempPath, JSON.stringify(exportBundle, null, 2), "utf-8");
          args.push(jsonTempPath);
        } catch (jsonErr) {
          console.warn("Không thể chuẩn bị file JSON tự động:", jsonErr);
        }
      }

      // Khởi động trực tiếp EXE qua spawn với start trên Windows để hiển thị cửa sổ GUI trên Desktop
      if (process.platform === "win32") {
        const cmdArgs = ["/c", "start", '""', foundExe];
        if (args.length > 0) {
          cmdArgs.push(...args);
        }
        const child = spawn("cmd.exe", cmdArgs, {
          cwd: workDir,
          detached: true,
          stdio: "ignore",
          windowsVerbatimArguments: true,
        });
        child.unref();
      } else {
        const child = spawn(foundExe, args, {
          cwd: workDir,
          detached: true,
          stdio: "ignore",
        });
        child.unref();
      }

      return NextResponse.json({
        success: true,
        message: "Đã khởi động Tool Zalo Bulk Sender trên máy tính thành công!",
      });
    } catch (e: any) {
      console.error("Lỗi khởi động tool Zalo:", e);
      return NextResponse.json({ success: false, error: e.message || String(e) });
    }
  }

  if (action === "open_folder") {
    try {
      const path = await import("path");
      const { exec } = await import("child_process");
      const folderPath = process.cwd();
      exec(`explorer "${folderPath}"`);
      return NextResponse.json({ success: true, message: "Đã mở thư mục chứa Tool Zalo." });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message || String(e) });
    }
  }

  if (action === "download" && studentCode) {
    try {
      const fs = await import("fs");
      const path = await import("path");
      const outDir = path.join(process.cwd(), "invoices_output", `Thang_${month}_${year}`);
      if (fs.existsSync(outDir)) {
        const classDirs = fs.readdirSync(outDir);
        for (const cd of classDirs) {
          const fullDir = path.join(outDir, cd);
          if (fs.statSync(fullDir).isDirectory()) {
            const files = fs.readdirSync(fullDir);
            const matched = files.find((f) => f.startsWith(`${studentCode}_`) && f.endsWith(".png"));
            if (matched) {
              const fileBuffer = fs.readFileSync(path.join(fullDir, matched));
              return new NextResponse(fileBuffer, {
                headers: {
                  "Content-Type": "image/png",
                  "Content-Disposition": `attachment; filename="${matched}"`,
                },
              });
            }
          }
        }
      }
    } catch (e) {}
  }

  const bank = dataStore.bankConfig;
  const isAll = classId === "all";
  const targetClass = isAll
    ? ({ id: "all", name: "Toàn bộ các lớp" } as any)
    : dataStore.classes.find((c) => c.id === classId);
  const branch = isAll
    ? ({ id: "all", name: "Tất cả cơ sở" } as any)
    : dataStore.branches.find((b) => b.id === targetClass?.branchId);

  const invoices = dataStore.invoices.filter(
    (inv) =>
      (isAll || inv.classId === classId) &&
      inv.month === month &&
      inv.year === year &&
      inv.status !== "PAID"
  );

  let studentsList: any[] = [];
  if (isAll) {
    const studentMap = new Map<string, any>();
    invoices.forEach((inv) => {
      const student = dataStore.students.find((s) => s.id === inv.studentId);
      if (!student) return;
      const cls = dataStore.classes.find((c) => c.id === inv.classId);
      const br = dataStore.branches.find((b) => b.id === cls?.branchId);

      const classSessions = dataStore.sessions.filter(
        (s) => s.classId === inv.classId && new Date(s.date).getMonth() + 1 === month && new Date(s.date).getFullYear() === year
      );
      const presentDates: string[] = [];
      classSessions.forEach((sess) => {
        const rec = sess.records.find((r) => r.studentId === student.id);
        if (isPaidPresentRecord(rec)) {
          const d = new Date(sess.date);
          presentDates.push(`${d.getDate()}/${d.getMonth() + 1}`);
        }
      });

      // Bỏ qua lớp học 0 buổi trong chi tiết phiếu thu
      if (inv.presentCount <= 0 && inv.totalAmount <= 0) return;

      const classItem = {
        classId: inv.classId,
        className: cls?.name || "Lớp học",
        branchName: cls?.customBranchName?.trim() || (cls?.branchId === "branch-private" ? "Lớp riêng của HLV" : br?.name) || "",
        presentCount: inv.presentCount,
        presentDates,
        feePerSession: inv.feePerSession,
        totalAmount: inv.totalAmount,
        status: inv.status,
      };

      if (!studentMap.has(student.id)) {
        studentMap.set(student.id, {
          invoiceId: inv.id,
          studentId: student.id,
          studentCode: student.code || "HS",
          studentName: student.fullName,
          parentName: student.parentName,
          parentPhone: student.parentPhone,
          cleanParentPhone: (student.parentPhone || "").replace(/[^0-9]/g, ""),
          className: cls?.name || "",
          branchName: cls?.customBranchName?.trim() || (cls?.branchId === "branch-private" ? "Lớp riêng của HLV" : br?.name) || "",
          month,
          year,
          presentCount: inv.presentCount,
          presentDates,
          feePerSession: inv.feePerSession,
          totalAmount: inv.totalAmount,
          status: inv.status,
          classList: inv.presentCount > 0 ? [classItem] : [],
        });
      } else {
        const existing = studentMap.get(student.id)!;
        if (inv.presentCount > 0) {
          existing.classList.push(classItem);
        }
        existing.presentCount += inv.presentCount;
        existing.totalAmount += inv.totalAmount;
        existing.presentDates = [...existing.presentDates, ...presentDates];
        if (inv.status === "PENDING") existing.status = "PENDING";
        if (existing.classList.length === 1) {
          existing.className = existing.classList[0].className;
          existing.feePerSession = existing.classList[0].feePerSession;
        } else if (existing.classList.length > 1) {
          existing.className = `Tổng hợp ${existing.classList.length} lớp (${existing.classList.map((c: any) => c.className).join(", ")})`;
        }
      }
    });

    studentsList = Array.from(studentMap.values()).map((st) => {
      const transferContent = formatTuitionTransferContent(st.studentName, month);
      const primaryClass = st.classList[0];
      const targetCls = dataStore.classes.find((c) => c.name === primaryClass?.className);
      const coachBank = dataStore.getCoachBankConfig(targetCls?.coachId);
      const vietQrUrl =
        coachBank.useCustomQr && coachBank.customQrImage
          ? coachBank.customQrImage
          : generateVietQrUrl({
              bankId: coachBank.bankId,
              bankName: coachBank.bankName,
              accountNo: coachBank.bankAccount,
              accountName: coachBank.accountHolder,
              template: "compact2",
              amount: st.totalAmount,
              description: transferContent,
            });
      return {
        ...st,
        transferContent,
        vietQrUrl,
        bankName: coachBank.bankName,
        bankAccount: coachBank.bankAccount,
        accountHolder: coachBank.accountHolder,
        zaloChatUrl: `https://zalo.me/${st.cleanParentPhone}`,
      };
    });
  } else {
    const sessions = dataStore.sessions.filter((s) => {
      if (s.classId !== classId) return false;
      const d = new Date(s.date);
      return d.getMonth() + 1 === month && d.getFullYear() === year;
    });

    const coachBank = dataStore.getCoachBankConfig(targetClass?.coachId);

    studentsList = invoices.map((inv) => {
      const student = dataStore.students.find((s) => s.id === inv.studentId);
      const presentDates: string[] = [];
      sessions.forEach((sess) => {
        const rec = sess.records.find((r) => r.studentId === student?.id);
        if (isPaidPresentRecord(rec)) {
          const d = new Date(sess.date);
          presentDates.push(`${d.getDate()}/${d.getMonth() + 1}`);
        }
      });

      const transferContent = formatTuitionTransferContent(student?.fullName, month);
      const vietQrUrl = coachBank.useCustomQr && coachBank.customQrImage
        ? coachBank.customQrImage
        : generateVietQrUrl({
            bankId: coachBank.bankId,
            bankName: coachBank.bankName,
            accountNo: coachBank.bankAccount,
            accountName: coachBank.accountHolder,
            template: "compact2",
            amount: inv.totalAmount,
            description: transferContent,
          });

      const cleanPhone = (student?.parentPhone || "").replace(/[^0-9]/g, "");

      return {
        invoiceId: inv.id,
        studentId: student?.id,
        studentCode: student?.code,
        studentName: student?.fullName,
        parentName: student?.parentName,
        parentPhone: student?.parentPhone,
        cleanParentPhone: cleanPhone,
        className: targetClass?.name,
        branchName: targetClass?.customBranchName?.trim() || (targetClass?.branchId === "branch-private" ? "Lớp riêng của HLV" : branch?.name) || "",
        month,
        year,
        presentCount: inv.presentCount,
        presentDates,
        feePerSession: inv.feePerSession,
        totalAmount: inv.totalAmount,
        status: inv.status,
        transferContent,
        vietQrUrl,
        bankName: coachBank.bankName,
        bankAccount: coachBank.bankAccount,
        accountHolder: coachBank.accountHolder,
        zaloChatUrl: `https://zalo.me/${cleanPhone}`,
      };
    });
  }

  return NextResponse.json({
    success: true,
    class: targetClass,
    branch,
    month,
    year,
    totalStudents: studentsList.length,
    totalAmount: studentsList.reduce((sum, s) => sum + s.totalAmount, 0),
    students: studentsList,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, studentId, studentIds, month, year, reason } = body;

    // Đánh dấu học viên đã gửi thẻ học phí qua Tool Zalo hoặc thủ công (lưu cả RAM & PostgreSQL)
    if (action === "mark_sent") {
      const nowDate = new Date();
      const now = nowDate.toISOString();
      const targetIds: string[] = [];
      if (studentId) targetIds.push(String(studentId));
      if (Array.isArray(studentIds)) {
        studentIds.forEach((id: any) => {
          if (id && !targetIds.includes(String(id))) targetIds.push(String(id));
        });
      }

      const numMonth = month ? Number(month) : undefined;
      const numYear = year ? Number(year) : undefined;

      dataStore.invoices.forEach((inv) => {
        if (
          targetIds.includes(inv.studentId) &&
          (!numMonth || inv.month === numMonth) &&
          (!numYear || inv.year === numYear)
        ) {
          inv.zaloSentAt = now;
          delete inv.zaloFailedAt;
          delete inv.zaloFailReason;
          dataStore.cachedZaloSentAt[inv.id] = now;
          dataStore.cachedZaloSentAt[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`] = now;
          dataStore.cachedZaloSentAt[`${inv.studentId}_${inv.month}_${inv.year}`] = now;
          delete dataStore.cachedZaloFailed[inv.id];
          delete dataStore.cachedZaloFailed[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`];
          delete dataStore.cachedZaloFailed[`${inv.studentId}_${inv.month}_${inv.year}`];
        }
      });
      dataStore.saveToLocalStorage();

      // Đồng bộ xuống CSDL PostgreSQL để Web & mọi thiết bị tự nhận trạng thái đã gửi
      if (targetIds.length > 0) {
        try {
          await prisma.monthlyInvoice.updateMany({
            where: {
              studentId: { in: targetIds },
              ...(numMonth ? { month: numMonth } : {}),
              ...(numYear ? { year: numYear } : {}),
            },
            data: { zaloSentAt: nowDate, zaloFailedAt: null, zaloFailReason: null },
          });

          // Nếu học viên chưa có dòng MonthlyInvoice trong DB cho tháng/năm này -> tự tạo từ lớp đang học hoặc điểm danh trong tháng
          if (numMonth && numYear) {
            const monthStart = new Date(Date.UTC(numYear, numMonth - 1, 1));
            const monthEnd = new Date(Date.UTC(numYear, numMonth, 1));
            for (const sid of targetIds) {
              const studentDb = await prisma.student.findUnique({
                where: { id: sid },
                include: { classes: { include: { classroom: true } } },
              });
              if (!studentDb) continue;

              const existingMonthInvs = await prisma.monthlyInvoice.findMany({
                where: { studentId: sid, month: numMonth, year: numYear },
                select: { classId: true },
              });
              const existingClassSet = new Set(existingMonthInvs.map((e) => e.classId));

              // Thu thập các lớp liên quan (đang học hoặc có điểm danh trong tháng)
              const candidateClassMap = new Map<string, number>();
              studentDb.classes.forEach((cs) => {
                candidateClassMap.set(cs.classId, cs.classroom.feePerSession);
              });

              const monthAttendance = await prisma.attendanceRecord.findMany({
                where: {
                  studentId: sid,
                  session: { date: { gte: monthStart, lt: monthEnd } },
                },
                include: { session: { include: { classroom: true } } },
              });
              monthAttendance.forEach((rec) => {
                candidateClassMap.set(rec.session.classId, rec.session.classroom.feePerSession);
              });

              for (const [cid, clsFee] of candidateClassMap.entries()) {
                if (existingClassSet.has(cid)) continue;
                const presentCnt = monthAttendance.filter(
                  (r) => r.session.classId === cid && r.status === "PRESENT"
                ).length;
                const fee = studentDb.customFeePerSession ?? clsFee;
                const tuition = presentCnt * fee;
                const paddedM = numMonth.toString().padStart(2, "0");
                const cleanCode = (studentDb.code || sid.slice(0, 4)).replace(/[^a-zA-Z0-9_-]/g, "");
                const uniqueCode = `HP-${numYear}${paddedM}-${cleanCode}-${sid.slice(0, 6)}-${cid.slice(0, 6)}`;
                await prisma.monthlyInvoice
                  .create({
                    data: {
                      invoiceCode: uniqueCode,
                      classId: cid,
                      studentId: sid,
                      month: numMonth,
                      year: numYear,
                      presentCount: presentCnt,
                      feePerSession: fee,
                      tuitionAmount: tuition,
                      surchargeAmount: 0,
                      totalAmount: tuition,
                      status: "PENDING",
                      zaloSentAt: nowDate,
                      zaloFailedAt: null,
                      zaloFailReason: null,
                    },
                  })
                  .catch(() => {});
              }
            }
          }
        } catch (dbErr) {
          console.warn("Lỗi lưu zaloSentAt xuống PostgreSQL:", dbErr);
        }
      }

      return NextResponse.json({ success: true, message: "Đã cập nhật trạng thái gửi thẻ học phí qua Tool Zalo!" });
    }

    // Báo lỗi gửi từ Tool Zalo (VD: tài khoản Zalo chặn tìm kiếm SĐT / không tìm thấy) để HLV nắm và gửi thủ công
    if (action === "mark_failed") {
      const nowDate = new Date();
      const now = nowDate.toISOString();
      const cleanReason =
        String(reason || "").trim() ||
        "Tài khoản Zalo không cho phép tìm kiếm / Không tìm thấy SĐT";
      const targetIds: string[] = [];
      if (studentId) targetIds.push(String(studentId));
      if (Array.isArray(studentIds)) {
        studentIds.forEach((id: any) => {
          if (id && !targetIds.includes(String(id))) targetIds.push(String(id));
        });
      }

      const numMonth = month ? Number(month) : undefined;
      const numYear = year ? Number(year) : undefined;

      if (numMonth && numYear) {
        targetIds.forEach((sid) => {
          dataStore.markInvoiceZaloFailedByStudent(sid, numMonth, numYear, cleanReason, now);
        });
      }

      if (targetIds.length > 0) {
        try {
          await prisma.monthlyInvoice.updateMany({
            where: {
              studentId: { in: targetIds },
              ...(numMonth ? { month: numMonth } : {}),
              ...(numYear ? { year: numYear } : {}),
            },
            data: {
              zaloFailedAt: nowDate,
              zaloFailReason: cleanReason,
            },
          });

          // Nếu học viên chưa có dòng MonthlyInvoice trong DB cho tháng/năm này -> tự tạo để lưu vết lỗi
          if (numMonth && numYear) {
            const monthStart = new Date(Date.UTC(numYear, numMonth - 1, 1));
            const monthEnd = new Date(Date.UTC(numYear, numMonth, 1));
            for (const sid of targetIds) {
              const studentDb = await prisma.student.findUnique({
                where: { id: sid },
                include: { classes: { include: { classroom: true } } },
              });
              if (!studentDb) continue;

              const existingMonthInvs = await prisma.monthlyInvoice.findMany({
                where: { studentId: sid, month: numMonth, year: numYear },
                select: { classId: true },
              });
              const existingClassSet = new Set(existingMonthInvs.map((e) => e.classId));

              const candidateClassMap = new Map<string, number>();
              studentDb.classes.forEach((cs) => {
                candidateClassMap.set(cs.classId, cs.classroom.feePerSession);
              });

              const monthAttendance = await prisma.attendanceRecord.findMany({
                where: {
                  studentId: sid,
                  session: { date: { gte: monthStart, lt: monthEnd } },
                },
                include: { session: { include: { classroom: true } } },
              });
              monthAttendance.forEach((rec) => {
                candidateClassMap.set(rec.session.classId, rec.session.classroom.feePerSession);
              });

              for (const [cid, clsFee] of candidateClassMap.entries()) {
                if (existingClassSet.has(cid)) continue;
                const presentCnt = monthAttendance.filter(
                  (r) => r.session.classId === cid && r.status === "PRESENT"
                ).length;
                const fee = studentDb.customFeePerSession ?? clsFee;
                const tuition = presentCnt * fee;
                const paddedM = numMonth.toString().padStart(2, "0");
                const cleanCode = (studentDb.code || sid.slice(0, 4)).replace(/[^a-zA-Z0-9_-]/g, "");
                const uniqueCode = `HP-${numYear}${paddedM}-${cleanCode}-${sid.slice(0, 6)}-${cid.slice(0, 6)}`;
                await prisma.monthlyInvoice
                  .create({
                    data: {
                      invoiceCode: uniqueCode,
                      classId: cid,
                      studentId: sid,
                      month: numMonth,
                      year: numYear,
                      presentCount: presentCnt,
                      feePerSession: fee,
                      tuitionAmount: tuition,
                      surchargeAmount: 0,
                      totalAmount: tuition,
                      status: "PENDING",
                      zaloFailedAt: nowDate,
                      zaloFailReason: cleanReason,
                    },
                  })
                  .catch(() => {});
              }
            }
          }
        } catch (dbErr) {
          console.warn("Lỗi lưu zaloFailedAt xuống PostgreSQL:", dbErr);
        }
      }

      return NextResponse.json({
        success: true,
        message: "Đã ghi nhận lỗi gửi Zalo để HLV gửi thủ công!",
      });
    }

    // Hủy đánh dấu đã gửi Zalo (đồng bộ DB)
    if (action === "unmark_sent") {
      const targetIds: string[] = [];
      if (studentId) targetIds.push(String(studentId));
      if (Array.isArray(studentIds)) {
        studentIds.forEach((id: any) => {
          if (id && !targetIds.includes(String(id))) targetIds.push(String(id));
        });
      }
      const numMonth = month ? Number(month) : undefined;
      const numYear = year ? Number(year) : undefined;

      dataStore.invoices.forEach((inv) => {
        if (
          targetIds.includes(inv.studentId) &&
          (!numMonth || inv.month === numMonth) &&
          (!numYear || inv.year === numYear)
        ) {
          delete inv.zaloSentAt;
          delete dataStore.cachedZaloSentAt[inv.id];
          delete dataStore.cachedZaloSentAt[`${inv.classId}_${inv.studentId}_${inv.month}_${inv.year}`];
          delete dataStore.cachedZaloSentAt[`${inv.studentId}_${inv.month}_${inv.year}`];
        }
      });
      dataStore.saveToLocalStorage();

      if (targetIds.length > 0) {
        try {
          await prisma.monthlyInvoice.updateMany({
            where: {
              studentId: { in: targetIds },
              ...(numMonth ? { month: numMonth } : {}),
              ...(numYear ? { year: numYear } : {}),
            },
            data: { zaloSentAt: null },
          });
        } catch (dbErr) {
          console.warn("Lỗi hủy zaloSentAt trên PostgreSQL:", dbErr);
        }
      }

      return NextResponse.json({ success: true, message: "Đã hủy đánh dấu đã gửi Zalo!" });
    }

    return NextResponse.json({
      success: true,
      message: "Phương thức gửi thẻ học phí tiêu chuẩn hiện tại là Tool Zalo Bulk Sender (EXE).",
    });
  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error.message || String(error),
    }, { status: 500 });
  }
}
