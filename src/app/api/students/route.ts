import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  generateNextStudentCode,
  normalizeStudentNameForMatch,
  normalizeRealPhoneForMatch,
} from "@/lib/data-store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const classId = searchParams.get("classId");
    const coachId = searchParams.get("coachId");

    const where: any = {};
    if (classId) {
      where.classes = { some: { classId } };
    } else if (coachId) {
      where.classes = { some: { classroom: { coachId } } };
    }

    const students = await prisma.student.findMany({
      where,
      include: {
        classes: { select: { classId: true } },
      },
      orderBy: { fullName: "asc" },
    });

    const data = students.map((s) => ({
      id: s.id,
      code: s.code || "",
      fullName: s.fullName,
      birthYear: s.birthYear ?? undefined,
      gender: s.gender || "",
      parentName: s.parentName || "",
      parentPhone: s.parentPhone,
      currentLevel: s.currentLevel,
      notes: s.notes || "",
      classIds: s.classes.map((cs) => cs.classId),
      customFeePerSession: s.customFeePerSession !== null && s.customFeePerSession !== undefined ? s.customFeePerSession : undefined,
      avatar: s.avatar || undefined,
      address: s.address || undefined,
      school: s.school || undefined,
      status: s.status || "ACTIVE",
    }));

    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    console.error("Lỗi GET /api/students:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      id,
      code,
      fullName,
      birthYear,
      parentName,
      parentPhone,
      currentLevel = "Nhập môn",
      notes,
      classIds = [],
      gender,
      avatar,
      address,
      school,
      customFeePerSession,
      status,
    } = body;

    const trimmedName = String(fullName || "").trim();
    if (!trimmedName) {
      return NextResponse.json(
        { success: false, error: "Họ và tên học viên là bắt buộc" },
        { status: 400 }
      );
    }

    const cleanPhone = String(parentPhone || "").trim();
    const parsedBirthYear = birthYear ? parseInt(String(birthYear)) : null;
    const requestedClassIds = Array.isArray(classIds)
      ? Array.from(new Set(classIds.filter(Boolean).map(String)))
      : [];

    // Chống tạo trùng mã HS khi đã tồn tại học viên hoạt động cùng Tên + SĐT thật trong phạm vi cùng HLV
    const normName = normalizeStudentNameForMatch(trimmedName);
    const normRealPhone = normalizeRealPhoneForMatch(cleanPhone);
    if (normName && normRealPhone && requestedClassIds.length > 0) {
      const targetClasses = await prisma.classroom.findMany({
        where: { id: { in: requestedClassIds } },
        select: { id: true, coachId: true },
      });
      const targetCoachIds = Array.from(new Set(targetClasses.map((c) => c.coachId).filter(Boolean)));
      if (targetCoachIds.length > 0) {
        const coachScopedCandidates = await prisma.student.findMany({
          where: {
            NOT: { status: "DELETED" },
            OR: [
              { classes: { some: { classroom: { coachId: { in: targetCoachIds } } } } },
              { attendances: { some: { session: { classroom: { coachId: { in: targetCoachIds } } } } } },
            ],
          },
          include: {
            classes: { select: { classId: true } },
          },
        });

        const existingDup = coachScopedCandidates.find(
          (s) =>
            normalizeStudentNameForMatch(s.fullName) === normName &&
            normalizeRealPhoneForMatch(s.parentPhone) === normRealPhone
        );

        if (existingDup) {
          const existingClassIdSet = new Set(existingDup.classes.map((c) => c.classId));
          for (const cls of targetClasses) {
            if (!existingClassIdSet.has(cls.id)) {
              await prisma.classStudent.create({
                data: { classId: cls.id, studentId: existingDup.id },
              });
              existingClassIdSet.add(cls.id);
            }
          }

          const patchData: any = {};
          if (!existingDup.birthYear && parsedBirthYear) patchData.birthYear = parsedBirthYear;
          if (!existingDup.gender && gender) patchData.gender = String(gender).trim();
          if (!existingDup.school && school) patchData.school = String(school).trim();
          if (!existingDup.address && address) patchData.address = String(address).trim();
          if (
            existingDup.customFeePerSession == null &&
            customFeePerSession !== undefined &&
            customFeePerSession !== null &&
            customFeePerSession !== ""
          ) {
            patchData.customFeePerSession = parseFloat(String(customFeePerSession));
          }
          if (existingDup.status === "TRIAL" && existingClassIdSet.size > 0) {
            patchData.status = "ACTIVE";
          }

          const updatedExisting =
            Object.keys(patchData).length > 0
              ? await prisma.student.update({ where: { id: existingDup.id }, data: patchData })
              : existingDup;

          return NextResponse.json({
            success: true,
            reused: true,
            data: {
              id: updatedExisting.id,
              code: updatedExisting.code,
              fullName: updatedExisting.fullName,
              birthYear: updatedExisting.birthYear ?? undefined,
              gender: updatedExisting.gender || "",
              parentName: updatedExisting.parentName || "",
              parentPhone: updatedExisting.parentPhone || "",
              currentLevel: updatedExisting.currentLevel || "Nhập môn",
              notes: updatedExisting.notes || "",
              classIds: Array.from(existingClassIdSet),
              customFeePerSession: updatedExisting.customFeePerSession ?? undefined,
              avatar: updatedExisting.avatar ?? undefined,
              address: updatedExisting.address ?? undefined,
              school: updatedExisting.school ?? undefined,
              status: updatedExisting.status || "ACTIVE",
            },
          });
        }
      }
    }

    // Luôn bảo đảm mã học viên là duy nhất, không trùng và không dùng mã 2 chữ số theo năm sinh (như HS18)
    const allExistingCodes = await prisma.student.findMany({ select: { code: true } });
    const existingCodeList = allExistingCodes.map((s) => s.code);
    const existingCodeSet = new Set(
      existingCodeList.filter(Boolean).map((c) => String(c).trim().toUpperCase())
    );
    const rawCode = code ? String(code).trim() : "";
    const isLegacyTwoDigitCode = /^HS\d{2}$/i.test(rawCode);
    const computedCode =
      rawCode && !isLegacyTwoDigitCode && !existingCodeSet.has(rawCode.toUpperCase())
        ? rawCode
        : generateNextStudentCode(existingCodeList);

    const newStudent = await prisma.student.create({
      data: {
        ...(id && !id.startsWith("std-") ? { id } : {}),
        code: computedCode,
        fullName: trimmedName,
        birthYear: parsedBirthYear,
        parentName: parentName ? String(parentName).trim() : "",
        parentPhone: cleanPhone,
        currentLevel: currentLevel || "Nhập môn",
        notes: notes ? String(notes).trim() : "",
        gender: gender ? String(gender).trim() : null,
        avatar: avatar || null,
        address: address ? String(address).trim() : null,
        school: school ? String(school).trim() : null,
        customFeePerSession: customFeePerSession !== undefined && customFeePerSession !== null && customFeePerSession !== ""
          ? parseFloat(String(customFeePerSession))
          : null,
        status: status || "ACTIVE",
      },
    });

    // Tạo liên kết với các lớp học
    const linkedClassIds: string[] = [];
    if (Array.isArray(classIds) && classIds.length > 0) {
      for (const cid of classIds) {
        if (!cid) continue;
        const classExists = await prisma.classroom.findUnique({ where: { id: cid } });
        if (classExists) {
          await prisma.classStudent.create({
            data: {
              classId: cid,
              studentId: newStudent.id,
            },
          });
          linkedClassIds.push(cid);
        }
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        id: newStudent.id,
        code: newStudent.code,
        fullName: newStudent.fullName,
        birthYear: newStudent.birthYear ?? undefined,
        gender: newStudent.gender || "",
        parentName: newStudent.parentName || "",
        parentPhone: newStudent.parentPhone || "",
        currentLevel: newStudent.currentLevel || "Nhập môn",
        notes: newStudent.notes || "",
        classIds: linkedClassIds,
        customFeePerSession: newStudent.customFeePerSession ?? undefined,
        avatar: newStudent.avatar ?? undefined,
        address: newStudent.address ?? undefined,
        school: newStudent.school ?? undefined,
        status: newStudent.status || "ACTIVE",
      },
    });
  } catch (error: any) {
    console.error("Lỗi POST /api/students:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const {
      id,
      code,
      fullName,
      birthYear,
      parentName,
      parentPhone,
      currentLevel,
      notes,
      classIds,
      gender,
      avatar,
      address,
      school,
      customFeePerSession,
      status,
    } = body;

    if (!id) {
      return NextResponse.json({ success: false, error: "Thiếu ID học sinh" }, { status: 400 });
    }

    // Kiểm tra học sinh có trong CSDL không
    let targetStudent = await prisma.student.findUnique({ where: { id } });

    // Fallback: chỉ áp dụng nếu id là ID tạm phía client (std-...) và có SĐT thực tế để tránh sửa nhầm học viên trùng tên khác HLV
    if (!targetStudent && String(id).startsWith("std-") && fullName) {
      const realPhone = normalizeRealPhoneForMatch(parentPhone);
      if (realPhone) {
        const candidates = await prisma.student.findMany({
          where: { NOT: { status: "DELETED" } },
        });
        targetStudent =
          candidates.find(
            (s) =>
              normalizeStudentNameForMatch(s.fullName) === normalizeStudentNameForMatch(fullName) &&
              normalizeRealPhoneForMatch(s.parentPhone) === realPhone
          ) || null;
      }
    }

    if (!targetStudent) {
      return NextResponse.json({ success: false, error: "Không tìm thấy học sinh với ID này trong CSDL" }, { status: 404 });
    }

    const realId = targetStudent.id;
    const updateData: any = {};
    if (code !== undefined) updateData.code = code ? String(code).trim() : null;
    if (fullName !== undefined) updateData.fullName = String(fullName).trim();
    if (birthYear !== undefined) updateData.birthYear = birthYear ? parseInt(String(birthYear)) : null;
    if (parentName !== undefined) updateData.parentName = String(parentName).trim();
    if (parentPhone !== undefined) updateData.parentPhone = String(parentPhone).trim();
    if (currentLevel !== undefined) updateData.currentLevel = currentLevel;
    if (notes !== undefined) updateData.notes = String(notes).trim();
    if (gender !== undefined) updateData.gender = gender ? String(gender).trim() : null;
    if (avatar !== undefined) updateData.avatar = avatar;
    if (address !== undefined) updateData.address = address ? String(address).trim() : null;
    if (school !== undefined) updateData.school = school ? String(school).trim() : null;
    if (customFeePerSession !== undefined) {
      updateData.customFeePerSession =
        customFeePerSession !== null && customFeePerSession !== "" && !isNaN(Number(customFeePerSession))
          ? parseFloat(String(customFeePerSession))
          : null;
    }
    if (status !== undefined) updateData.status = status;

    let updated = targetStudent;
    if (Object.keys(updateData).length > 0) {
      updated = await prisma.student.update({
        where: { id: realId },
        data: updateData,
      });
    }

    // Cập nhật lại danh sách lớp nếu có truyền classIds (bảo toàn joinedAt của các lớp cũ)
    let linkedClassIds = undefined;
    if (Array.isArray(classIds)) {
      const existingLinks = await prisma.classStudent.findMany({
        where: { studentId: realId },
        select: { classId: true },
      });
      const existingSet = new Set(existingLinks.map((l) => l.classId));
      const requestedIds = Array.from(new Set(classIds.filter(Boolean).map(String)));

      linkedClassIds = [];
      for (const cid of requestedIds) {
        if (existingSet.has(cid)) {
          linkedClassIds.push(cid);
          continue;
        }
        const classExists = await prisma.classroom.findUnique({ where: { id: cid } });
        if (classExists) {
          await prisma.classStudent.create({
            data: {
              classId: cid,
              studentId: realId,
            },
          });
          linkedClassIds.push(cid);
        }
      }

      const toRemove = existingLinks
        .map((l) => l.classId)
        .filter((cid) => !linkedClassIds!.includes(cid));
      if (toRemove.length > 0) {
        await prisma.classStudent.deleteMany({
          where: {
            studentId: realId,
            classId: { in: toRemove },
          },
        });
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        id: updated.id,
        code: updated.code,
        fullName: updated.fullName,
        birthYear: updated.birthYear ?? undefined,
        gender: updated.gender || "",
        parentName: updated.parentName || "",
        parentPhone: updated.parentPhone || "",
        currentLevel: updated.currentLevel || "Nhập môn",
        notes: updated.notes || "",
        classIds: linkedClassIds !== undefined ? linkedClassIds : undefined,
        customFeePerSession:
          updated.customFeePerSession !== null && updated.customFeePerSession !== undefined
            ? updated.customFeePerSession
            : undefined,
        avatar: updated.avatar ?? undefined,
        address: updated.address ?? undefined,
        school: updated.school ?? undefined,
        status: updated.status || "ACTIVE",
      },
    });
  } catch (error: any) {
    console.error("Lỗi PUT /api/students:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const classId = searchParams.get("classId");

    if (!id) {
      return NextResponse.json({ success: false, error: "Thiếu ID học sinh cần xóa" }, { status: 400 });
    }

    // Nếu chỉ truyền classId -> Xóa học sinh khỏi lớp đó
    if (classId) {
      await prisma.classStudent.deleteMany({
        where: { studentId: id, classId },
      });
      return NextResponse.json({ success: true, message: "Đã xóa học sinh khỏi lớp thành công" });
    }

    // Nếu không truyền classId -> Xóa mềm ở hồ sơ (giữ lại lịch sử điểm danh và học phí các tháng trước)
    await prisma.classStudent.deleteMany({ where: { studentId: id } });
    await prisma.student.update({
      where: { id },
      data: { status: "DELETED" },
    }).catch((err) => {
      console.warn("Học sinh có thể đã bị xóa trước đó:", err);
    });

    return NextResponse.json({ success: true, message: "Đã xóa học sinh khỏi hệ thống (bảo lưu lịch sử)" });
  } catch (error: any) {
    console.error("Lỗi DELETE /api/students:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
