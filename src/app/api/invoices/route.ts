import { NextResponse } from "next/server";
import { dataStore, getPreviousMonthYear } from "@/lib/data-store";
import prisma from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const classId = searchParams.get("classId");
  const { month: defaultMonth, year: defaultYear } = getPreviousMonthYear();
  const month = Number(searchParams.get("month")) || defaultMonth;
  const year = Number(searchParams.get("year")) || defaultYear;

  dataStore.recalculateAllInvoices(month, year);

  let result = dataStore.invoices.filter((i) => i.month === month && i.year === year);
  if (classId) {
    result = result.filter((i) => i.classId === classId);
  }

  return NextResponse.json(
    {
      success: true,
      data: result,
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const {
      invoiceId,
      classId,
      studentId,
      month,
      year,
      status,
      presentCount,
      feePerSession,
      tuitionAmount,
      surchargeAmount,
      surcharges,
      totalAmount,
    } = body;

    if (status !== "PAID" && status !== "PENDING") {
      return NextResponse.json(
        { success: false, error: "Trạng thái thanh toán không hợp lệ" },
        { status: 400 }
      );
    }

    // 1. Cập nhật trong in-memory dataStore
    let inv = dataStore.invoices.find((i) => i.id === invoiceId);
    if (!inv && classId && studentId && month && year) {
      inv = dataStore.invoices.find(
        (i) => i.classId === classId && i.studentId === studentId && i.month === Number(month) && i.year === Number(year)
      );
    }

    if (inv) {
      dataStore.updateInvoiceStatus(inv.id, status);
    } else if (invoiceId) {
      dataStore.updateInvoiceStatus(invoiceId, status);
    }

    // 2. Lưu bền vững vào CSDL PostgreSQL (Prisma)
    let dbSaved = false;
    let dbError: string | undefined;
    try {
      const cId = classId || inv?.classId;
      const sId = studentId || inv?.studentId;
      const { month: defM, year: defY } = getPreviousMonthYear();
      const m = Number(month || inv?.month || defM);
      const y = Number(year || inv?.year || defY);

      if (cId && sId) {
        const [clsExists, stdExists] = await Promise.all([
          prisma.classroom.findUnique({ where: { id: cId } }),
          prisma.student.findUnique({ where: { id: sId } }),
        ]);

        if (clsExists && stdExists) {
          const existingList = await prisma.monthlyInvoice.findMany({
            where: {
              classId: cId,
              studentId: sId,
              month: m,
              year: y,
            },
          });

          const resolvedPresentCount =
            typeof presentCount === "number" ? presentCount : (inv?.presentCount ?? undefined);
          const resolvedFeePerSession =
            typeof feePerSession === "number" ? feePerSession : (inv?.feePerSession ?? clsExists.feePerSession);
          const resolvedTuition =
            typeof tuitionAmount === "number" ? tuitionAmount : (inv?.tuitionAmount ?? undefined);
          const resolvedSurcharge =
            typeof surchargeAmount === "number" ? surchargeAmount : (inv?.surchargeAmount ?? undefined);
          const resolvedSurchargesDetail =
            surcharges !== undefined ? surcharges : inv?.surcharges;
          const resolvedTotal =
            typeof totalAmount === "number" ? totalAmount : (inv?.totalAmount ?? undefined);

          if (existingList.length > 0) {
            await prisma.monthlyInvoice.updateMany({
              where: {
                classId: cId,
                studentId: sId,
                month: m,
                year: y,
              },
              data: {
                status: status as any,
                ...(resolvedPresentCount !== undefined ? { presentCount: resolvedPresentCount } : {}),
                ...(resolvedTuition !== undefined ? { tuitionAmount: resolvedTuition } : {}),
                ...(resolvedSurcharge !== undefined ? { surchargeAmount: resolvedSurcharge } : {}),
                ...(resolvedSurchargesDetail !== undefined ? { surchargesDetail: resolvedSurchargesDetail as any } : {}),
                ...(resolvedTotal !== undefined ? { totalAmount: resolvedTotal } : {}),
              },
            });
            dbSaved = true;
          } else {
            const paddedMonth = m.toString().padStart(2, "0");
            const cleanCode = (stdExists.code || sId.slice(0, 4)).replace(/[^a-zA-Z0-9_-]/g, "");
            // Luôn gắn hậu tố theo studentId + classId để không bao giờ bị trùng unique invoiceCode
            const baseInvoiceCode = `HP-${y}${paddedMonth}-${cleanCode}-${sId.slice(0, 6)}-${cId.slice(0, 6)}`;
            const createData = {
              classId: cId,
              studentId: sId,
              month: m,
              year: y,
              presentCount: resolvedPresentCount ?? 0,
              feePerSession: resolvedFeePerSession,
              tuitionAmount: resolvedTuition ?? 0,
              surchargeAmount: resolvedSurcharge ?? 0,
              surchargesDetail: resolvedSurchargesDetail ? (resolvedSurchargesDetail as any) : undefined,
              totalAmount: resolvedTotal ?? 0,
              status: status as any,
            };

            try {
              await prisma.monthlyInvoice.create({
                data: {
                  ...createData,
                  invoiceCode: baseInvoiceCode,
                },
              });
              dbSaved = true;
            } catch (createErr: any) {
              // Xử lý race-condition (bấm nhanh 2 lần liên tiếp trên điện thoại hoặc trùng mã hiếm gặp)
              if (createErr?.code === "P2002") {
                const updated = await prisma.monthlyInvoice.updateMany({
                  where: { classId: cId, studentId: sId, month: m, year: y },
                  data: { status: status as any },
                });
                if (updated.count > 0) {
                  dbSaved = true;
                } else {
                  await prisma.monthlyInvoice.create({
                    data: {
                      ...createData,
                      invoiceCode: `${baseInvoiceCode}-${Date.now().toString(36)}`,
                    },
                  });
                  dbSaved = true;
                }
              } else {
                throw createErr;
              }
            }
          }
        }
      }
    } catch (err: any) {
      dbError = err?.message || String(err);
      console.error("Lỗi lưu hóa đơn vào Prisma DB:", err);
    }

    return NextResponse.json({
      success: true,
      dbSaved,
      ...(dbError ? { dbError } : {}),
      data: inv || { id: invoiceId, status },
    });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
