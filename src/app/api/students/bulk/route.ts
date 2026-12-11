import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  generateNextStudentCode,
  normalizeStudentNameForMatch,
  normalizeRealPhoneForMatch,
} from "@/lib/data-store";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { students = [], defaultClassId } = body;

    if (!Array.isArray(students) || students.length === 0) {
      return NextResponse.json(
        { success: false, error: "Danh sách học viên rỗng" },
        { status: 400 }
      );
    }

    const createdStudents: any[] = [];
    const errors: any[] = [];

    // Lấy danh sách lớp (kèm coachId) và học viên hiện có để bảo đảm mã mới duy nhất & chống tạo trùng Tên + SĐT cùng HLV
    const [existingClasses, existingStudents] = await Promise.all([
      prisma.classroom.findMany({ select: { id: true, coachId: true } }),
      prisma.student.findMany({
        select: {
          id: true,
          code: true,
          fullName: true,
          parentPhone: true,
          status: true,
          birthYear: true,
          gender: true,
          school: true,
          address: true,
          customFeePerSession: true,
          classes: { select: { classId: true, classroom: { select: { coachId: true } } } },
        },
      }),
    ]);
    const validClassIds = new Set(existingClasses.map((c) => c.id));
    const classCoachMap = new Map(existingClasses.map((c) => [c.id, c.coachId]));
    const usedCodes = new Set(
      existingStudents
        .map((s) => s.code)
        .filter(Boolean)
        .map((c) => String(c).trim().toUpperCase())
    );

    // Map các học viên đang hoạt động theo khóa (coachId::normName::normRealPhone) để tự động gộp nếu trùng trong cùng HLV
    const coachStudentDedupMap = new Map<
      string,
      { id: string; code: string | null; classIds: Set<string>; student: any }
    >();
    for (const st of existingStudents) {
      if (st.status === "DELETED") continue;
      const nName = normalizeStudentNameForMatch(st.fullName);
      const nPhone = normalizeRealPhoneForMatch(st.parentPhone);
      if (!nName || !nPhone) continue;
      const stClassIds = new Set(st.classes.map((c) => c.classId));
      const stCoachIds = Array.from(new Set(st.classes.map((c) => c.classroom.coachId).filter(Boolean)));
      for (const cid of stCoachIds) {
        const key = `${cid}::${nName}::${nPhone}`;
        if (!coachStudentDedupMap.has(key)) {
          coachStudentDedupMap.set(key, { id: st.id, code: st.code, classIds: stClassIds, student: st });
        }
      }
    }

    for (let i = 0; i < students.length; i++) {
      const s = students[i];
      try {
        const fullName = String(s.fullName || "").trim();
        const parentPhone = String(s.parentPhone || "").trim();

        if (!fullName) {
          errors.push({
            index: i + 1,
            name: "Không tên",
            error: "Thiếu Họ và tên học viên",
          });
          continue;
        }

        const birthYear = s.birthYear ? parseInt(s.birthYear) : null;
        const parentName = String(s.parentName || "").trim();
        const currentLevel = String(s.currentLevel || "");
        const gender = s.gender ? String(s.gender).trim() : null;
        const rawCode = s.code ? String(s.code).trim() : "";
        const notes = s.notes ? String(s.notes).trim() : "";
        const school = s.school ? String(s.school).trim() : null;
        const address = s.address ? String(s.address).trim() : null;
        const customFee = s.customFeePerSession ? parseFloat(s.customFeePerSession) : null;

        // Xác định danh sách classId cần liên kết
        let targetClassIds: string[] = [];
        if (Array.isArray(s.classIds) && s.classIds.length > 0) {
          targetClassIds = s.classIds;
        } else if (s.matchedClassId) {
          targetClassIds = [s.matchedClassId];
        } else if (defaultClassId && defaultClassId !== "NONE" && defaultClassId !== "AUTO") {
          targetClassIds = [defaultClassId];
        }

        // Lọc chỉ giữ các classId thực sự tồn tại trong DB
        const verifiedClassIds = Array.from(new Set(targetClassIds.filter((cid) => validClassIds.has(cid))));

        // Kiểm tra trùng Tên + SĐT thật trong phạm vi cùng HLV (bao gồm cả dòng đã tạo trước đó trong cùng lô import)
        const nName = normalizeStudentNameForMatch(fullName);
        const nPhone = normalizeRealPhoneForMatch(parentPhone);
        const rowCoachIds = Array.from(
          new Set(verifiedClassIds.map((cid) => classCoachMap.get(cid)).filter(Boolean) as string[])
        );

        let matchedEntry: { id: string; code: string | null; classIds: Set<string>; student: any } | undefined;
        if (nName && nPhone && rowCoachIds.length > 0) {
          for (const coachId of rowCoachIds) {
            const found = coachStudentDedupMap.get(`${coachId}::${nName}::${nPhone}`);
            if (found) {
              matchedEntry = found;
              break;
            }
          }
        }

        if (matchedEntry) {
          for (const cid of verifiedClassIds) {
            if (!matchedEntry.classIds.has(cid)) {
              await prisma.classStudent.create({
                data: { classId: cid, studentId: matchedEntry.id },
              });
              matchedEntry.classIds.add(cid);
            }
          }
          createdStudents.push({
            ...matchedEntry.student,
            id: matchedEntry.id,
            code: matchedEntry.code,
            classIds: Array.from(matchedEntry.classIds),
            reused: true,
          });
          continue;
        }

        // Chỉ cấp mã HS mới khi thực sự tạo mới
        const isLegacyTwoDigit = /^HS\d{2}$/i.test(rawCode);
        const code =
          rawCode && !isLegacyTwoDigit && !usedCodes.has(rawCode.toUpperCase())
            ? rawCode
            : generateNextStudentCode(usedCodes);
        usedCodes.add(code.toUpperCase());

        // Tạo học viên mới trong DB
        const newStudent = await prisma.student.create({
          data: {
            fullName,
            birthYear,
            gender,
            parentName,
            parentPhone,
            currentLevel,
            notes,
            code,
            school,
            address,
            customFeePerSession: customFee,
            status: "ACTIVE",
          },
        });

        // Ghi danh vào các lớp học
        for (const cid of verifiedClassIds) {
          await prisma.classStudent.create({
            data: {
              classId: cid,
              studentId: newStudent.id,
            },
          });
        }

        if (nName && nPhone && rowCoachIds.length > 0) {
          const entry = {
            id: newStudent.id,
            code: newStudent.code,
            classIds: new Set(verifiedClassIds),
            student: newStudent,
          };
          for (const coachId of rowCoachIds) {
            coachStudentDedupMap.set(`${coachId}::${nName}::${nPhone}`, entry);
          }
        }

        createdStudents.push({
          ...newStudent,
          classIds: verifiedClassIds,
        });
      } catch (rowError: any) {
        console.error(`Lỗi khi tạo học viên dòng ${i + 1}:`, rowError);
        errors.push({
          index: i + 1,
          name: s.fullName,
          error: rowError.message || "Lỗi lưu vào cơ sở dữ liệu",
        });
      }
    }

    return NextResponse.json({
      success: true,
      totalReceived: students.length,
      count: createdStudents.length,
      created: createdStudents,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error: any) {
    console.error("Lỗi POST /api/students/bulk:", error);
    return NextResponse.json(
      { success: false, error: error.message || "Lỗi máy chủ nội bộ" },
      { status: 500 }
    );
  }
}
