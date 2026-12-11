import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { resolveCanonicalCoachId } from "@/lib/data-store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const coachId = searchParams.get("coachId")?.trim() || "";
    const coachEmail = searchParams.get("coachEmail")?.trim() || "";
    const isCoachScoped = Boolean(coachId || coachEmail);

    const [branches, users, classes, students, sessions, invoices, appSettings] = await Promise.all([
      prisma.branch.findMany({ orderBy: { createdAt: "asc" } }),
      prisma.user.findMany({
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          systemRole: true,
          title: true,
          branchId: true,
          branchIds: true,
          managedBranchIds: true,
          baseRate: true,
          tuitionRatePercent: true,
          bookRatePercent: true,
          hasAdminAccess: true,
          bankAccount: true,
          bankName: true,
          accountHolder: true,
          bio: true,
          experience: true,
          elo: true,
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.classroom.findMany({
        include: {
          students: { select: { studentId: true } },
        },
        orderBy: { name: "asc" },
      }),
      prisma.student.findMany({
        include: {
          classes: { select: { classId: true, joinedAt: true } },
        },
        orderBy: { fullName: "asc" },
      }),
      prisma.attendanceSession.findMany({
        include: {
          records: true,
        },
        orderBy: { date: "desc" },
      }),
      prisma.monthlyInvoice.findMany({
        select: {
          id: true,
          classId: true,
          studentId: true,
          month: true,
          year: true,
          status: true,
          zaloSentAt: true,
          zaloFailedAt: true,
          zaloFailReason: true,
        },
      }),
      prisma.appSetting.findMany().catch(() => []),
    ]);

    // Nếu đang đồng bộ ở giao diện HLV, chỉ trả về lớp học, buổi học, hóa đơn và học viên thuộc HLV đó
    let scopedClasses = classes;
    let scopedSessions = sessions;
    let scopedInvoices = invoices;
    let scopedStudents = students;

    if (isCoachScoped) {
      const targetUser = users.find(
        (u) =>
          (coachId && u.id === coachId) ||
          (coachEmail && u.email?.toLowerCase() === coachEmail.toLowerCase())
      );
      const userCanonical = resolveCanonicalCoachId(coachId || coachEmail);

      scopedClasses = classes.filter((c) => {
        if (coachId && c.coachId === coachId) return true;
        if (coachEmail && c.coachId.toLowerCase() === coachEmail.toLowerCase()) return true;
        if (targetUser && (c.coachId === targetUser.id || c.coachId.toLowerCase() === targetUser.email.toLowerCase())) {
          return true;
        }
        const classCoach = users.find(
          (u) => u.id === c.coachId || u.email?.toLowerCase() === c.coachId.toLowerCase()
        );
        if (classCoach) {
          if (coachId && classCoach.id === coachId) return true;
          if (coachEmail && classCoach.email?.toLowerCase() === coachEmail.toLowerCase()) return true;
        }
        const classCanonical = resolveCanonicalCoachId(c.coachId);
        return Boolean(classCanonical && userCanonical && classCanonical === userCanonical);
      });

      const coachClassIdSet = new Set(scopedClasses.map((c) => c.id));
      scopedSessions = sessions.filter((sess) => coachClassIdSet.has(sess.classId));
      scopedInvoices = invoices.filter((inv) => coachClassIdSet.has(inv.classId));

      const allowedStudentIds = new Set<string>();
      scopedClasses.forEach((c) => {
        c.students.forEach((cs) => allowedStudentIds.add(cs.studentId));
      });
      scopedSessions.forEach((sess) => {
        sess.records.forEach((r) => allowedStudentIds.add(r.studentId));
      });
      scopedInvoices.forEach((inv) => allowedStudentIds.add(inv.studentId));

      scopedStudents = students.filter((s) => allowedStudentIds.has(s.id));
    }

    const formattedClasses = scopedClasses.map((c) => ({
      id: c.id,
      name: c.name,
      level: c.level,
      feePerSession: c.feePerSession,
      schedule: c.schedule,
      branchId: c.branchId,
      customBranchName: c.customBranchName,
      coachId: c.coachId,
      isActive: c.isActive,
      shareWithAdmin: c.shareWithAdmin,
      studentIds: c.students.map((cs) => cs.studentId),
    }));

    const formattedStudents = scopedStudents.map((s) => ({
      id: s.id,
      code: s.code || "",
      fullName: s.fullName,
      birthYear: s.birthYear,
      gender: (s.gender as any) || "Nam",
      parentName: s.parentName || "",
      parentPhone: s.parentPhone || "",
      currentLevel: s.currentLevel || "Nhập môn",
      notes: s.notes || "",
      classIds: s.classes.map((cs) => cs.classId),
      classJoinedDates: Object.fromEntries(
        s.classes.map((cs) => [cs.classId, cs.joinedAt.toISOString().split("T")[0]])
      ),
      customFeePerSession: s.customFeePerSession !== null && s.customFeePerSession !== undefined ? s.customFeePerSession : undefined,
      avatar: s.avatar || undefined,
      address: s.address || undefined,
      school: s.school || undefined,
      status: (s.status as any) || "ACTIVE",
    }));

    const formattedSessions = scopedSessions.map((sess) => ({
      id: sess.id,
      classId: sess.classId,
      date: typeof sess.date === "string" ? sess.date : sess.date.toISOString().split("T")[0],
      topic: sess.topic || "",
      records: sess.records.map((r) => ({
        id: r.id,
        sessionId: r.sessionId,
        studentId: r.studentId,
        status: r.status as "PRESENT" | "ABSENT",
        isTrial: (r.coachNote || "").toLowerCase().includes("[học thử]"),
        coachNote: r.coachNote || "",
        bookTitle: r.bookTitle || undefined,
        bookPrice: r.bookPrice || undefined,
        lunchFee: r.lunchFee || undefined,
        otherFeeTitle: r.otherFeeTitle || undefined,
        otherFeePrice: r.otherFeePrice || undefined,
      })),
    }));

    // Tổng hợp cấu hình mẫu phiếu thu & tài khoản VietQR đã lưu trên DB để đồng bộ giữa mọi thiết bị
    const settingsMap = new Map<string, any>(appSettings.map((s) => [s.key, s.value]));
    const globalSettings = (settingsMap.get("global_settings") as any) || {};
    const coachBankConfigs: Record<string, any> = {};
    let resolvedZaloConfig: any = globalSettings.zaloConfig || undefined;
    let resolvedSendGreeting: boolean | undefined =
      globalSettings.sendGreeting !== undefined ? Boolean(globalSettings.sendGreeting) : undefined;

    if (isCoachScoped) {
      const targetUser = users.find(
        (u) =>
          (coachId && u.id === coachId) ||
          (coachEmail && u.email?.toLowerCase() === coachEmail.toLowerCase())
      );
      const userCanonical = resolveCanonicalCoachId(coachId || coachEmail);
      const candidateKeys = Array.from(
        new Set(
          [targetUser?.id, coachId, userCanonical, coachEmail]
            .filter(Boolean)
            .map((k) => `coach_settings:${k}`)
        )
      );
      let coachSettings: any = null;
      for (const key of candidateKeys) {
        if (settingsMap.has(key)) {
          coachSettings = settingsMap.get(key);
          break;
        }
      }

      if (coachSettings && typeof coachSettings === "object") {
        if (coachSettings.bankConfig) {
          if (targetUser?.id) coachBankConfigs[targetUser.id] = coachSettings.bankConfig;
          if (coachId) coachBankConfigs[coachId] = coachSettings.bankConfig;
          if (userCanonical) coachBankConfigs[userCanonical] = coachSettings.bankConfig;
        }
        if (coachSettings.zaloConfig) {
          const baseZ = globalSettings.zaloConfig || {};
          const overZ = coachSettings.zaloConfig || {};
          resolvedZaloConfig = {
            ...baseZ,
            ...overZ,
            ...(baseZ.privateTemplate || overZ.privateTemplate
              ? {
                  privateTemplate: {
                    ...(baseZ.privateTemplate || {}),
                    ...(overZ.privateTemplate || {}),
                  },
                }
              : {}),
          };
        }
        if (coachSettings.sendGreeting !== undefined) {
          resolvedSendGreeting = Boolean(coachSettings.sendGreeting);
        }
      }
    } else {
      for (const [k, val] of settingsMap.entries()) {
        if (k.startsWith("coach_settings:") && val && typeof val === "object" && (val as any).bankConfig) {
          const cid = k.slice("coach_settings:".length);
          coachBankConfigs[cid] = (val as any).bankConfig;
        }
      }
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          branches,
          users,
          classes: formattedClasses,
          students: formattedStudents,
          sessions: formattedSessions,
          invoices: scopedInvoices,
          settings: {
            bankConfig: globalSettings.bankConfig || undefined,
            coachBankConfigs,
            zaloConfig: resolvedZaloConfig,
            sendGreeting: resolvedSendGreeting,
          },
        },
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error: any) {
    console.error("Lỗi lấy dữ liệu đồng bộ từ Supabase:", error);
    return NextResponse.json(
      { success: false, error: "Lỗi đồng bộ: " + (error.message || error) },
      { status: 500 }
    );
  }
}
