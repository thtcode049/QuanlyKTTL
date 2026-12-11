import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { resolveCanonicalCoachId } from "@/lib/data-store";

export const dynamic = "force-dynamic";

async function resolveCoachIdentity(coachId?: string | null, coachEmail?: string | null) {
  const cleanId = String(coachId || "").trim();
  const cleanEmail = String(coachEmail || "").trim().toLowerCase();
  const canonical = resolveCanonicalCoachId(cleanId || cleanEmail);

  const orConditions: any[] = [];
  if (cleanId) orConditions.push({ id: cleanId });
  if (canonical && canonical !== cleanId) orConditions.push({ id: canonical });
  if (cleanEmail) orConditions.push({ email: { equals: cleanEmail, mode: "insensitive" } });

  let user = null;
  if (orConditions.length > 0) {
    user = await prisma.user.findFirst({
      where: { OR: orConditions },
      select: { id: true, email: true, name: true, bankAccount: true, bankName: true, accountHolder: true },
    });
  }

  const resolvedId = user?.id || canonical || cleanId || cleanEmail;
  return { user, resolvedId };
}

function mergeZaloConfig(base: any, override: any) {
  const b = base && typeof base === "object" ? base : {};
  const o = override && typeof override === "object" ? override : {};
  const hasBasePriv = b.privateTemplate && typeof b.privateTemplate === "object";
  const hasOverPriv = o.privateTemplate && typeof o.privateTemplate === "object";

  return {
    ...b,
    ...o,
    ...(hasBasePriv || hasOverPriv
      ? {
          privateTemplate: {
            ...(hasBasePriv ? b.privateTemplate : {}),
            ...(hasOverPriv ? o.privateTemplate : {}),
          },
        }
      : {}),
  };
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const coachId = searchParams.get("coachId");
    const coachEmail = searchParams.get("coachEmail");

    const globalRow = await prisma.appSetting.findUnique({ where: { key: "global_settings" } });
    const globalVal = (globalRow?.value as any) || {};

    let coachVal: any = {};
    let resolvedCoachId = "";
    let updatedAt = globalRow?.updatedAt?.toISOString() || null;

    if (coachId || coachEmail) {
      const { resolvedId } = await resolveCoachIdentity(coachId, coachEmail);
      resolvedCoachId = resolvedId;
      if (resolvedCoachId) {
        const coachRow = await prisma.appSetting.findUnique({
          where: { key: `coach_settings:${resolvedCoachId}` },
        });
        if (coachRow) {
          coachVal = (coachRow.value as any) || {};
          updatedAt = coachRow.updatedAt.toISOString();
        }
      }
    }

    const effectiveZaloConfig = mergeZaloConfig(globalVal.zaloConfig, coachVal.zaloConfig);
    const sendGreeting =
      coachVal.sendGreeting !== undefined
        ? Boolean(coachVal.sendGreeting)
        : globalVal.sendGreeting !== undefined
        ? Boolean(globalVal.sendGreeting)
        : true;

    return NextResponse.json(
      {
        success: true,
        data: {
          resolvedCoachId: resolvedCoachId || undefined,
          bankConfig: globalVal.bankConfig || undefined,
          coachBankConfig: coachVal.bankConfig || undefined,
          zaloConfig: Object.keys(effectiveZaloConfig).length > 0 ? effectiveZaloConfig : undefined,
          sendGreeting,
          updatedAt,
        },
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error: any) {
    console.error("Lỗi GET /api/settings:", error);
    return NextResponse.json(
      { success: false, error: error.message || "Không thể tải cấu hình" },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const {
      scope = "COACH",
      coachId,
      coachEmail,
      bankConfig,
      zaloConfig,
      sendGreeting,
    } = body;

    if (scope === "COACH" && (coachId || coachEmail)) {
      const { user, resolvedId } = await resolveCoachIdentity(coachId, coachEmail);
      if (!resolvedId) {
        return NextResponse.json(
          { success: false, error: "Không xác định được tài khoản HLV" },
          { status: 400 }
        );
      }

      const settingKey = `coach_settings:${resolvedId}`;
      const existingRow = await prisma.appSetting.findUnique({ where: { key: settingKey } });
      const existingVal = (existingRow?.value as any) || {};

      const nextValue: any = {
        ...existingVal,
        ...(bankConfig ? { bankConfig: { ...(existingVal.bankConfig || {}), ...bankConfig } } : {}),
        ...(zaloConfig ? { zaloConfig: mergeZaloConfig(existingVal.zaloConfig, zaloConfig) } : {}),
        ...(sendGreeting !== undefined ? { sendGreeting: Boolean(sendGreeting) } : {}),
      };

      const saved = await prisma.appSetting.upsert({
        where: { key: settingKey },
        create: { key: settingKey, value: nextValue },
        update: { value: nextValue },
      });

      // Đồng bộ thêm thông tin tài khoản ngân hàng vào bảng User để nhất quán toàn hệ thống
      if (bankConfig && user?.id) {
        const userPatch: any = {};
        if (bankConfig.bankAccount !== undefined) userPatch.bankAccount = String(bankConfig.bankAccount || "").trim();
        if (bankConfig.bankName !== undefined) userPatch.bankName = String(bankConfig.bankName || "").trim();
        if (bankConfig.accountHolder !== undefined) {
          userPatch.accountHolder = String(bankConfig.accountHolder || "").trim().toUpperCase();
        }
        if (Object.keys(userPatch).length > 0) {
          await prisma.user.update({ where: { id: user.id }, data: userPatch }).catch(() => {});
        }
      }

      return NextResponse.json({
        success: true,
        data: {
          key: settingKey,
          resolvedCoachId: resolvedId,
          ...nextValue,
          updatedAt: saved.updatedAt.toISOString(),
        },
      });
    }

    // Lưu cấu hình chung toàn CLB (Admin)
    const existingRow = await prisma.appSetting.findUnique({ where: { key: "global_settings" } });
    const existingVal = (existingRow?.value as any) || {};

    const nextValue: any = {
      ...existingVal,
      ...(bankConfig ? { bankConfig: { ...(existingVal.bankConfig || {}), ...bankConfig } } : {}),
      ...(zaloConfig ? { zaloConfig: mergeZaloConfig(existingVal.zaloConfig, zaloConfig) } : {}),
      ...(sendGreeting !== undefined ? { sendGreeting: Boolean(sendGreeting) } : {}),
    };

    const saved = await prisma.appSetting.upsert({
      where: { key: "global_settings" },
      create: { key: "global_settings", value: nextValue },
      update: { value: nextValue },
    });

    return NextResponse.json({
      success: true,
      data: {
        key: "global_settings",
        ...nextValue,
        updatedAt: saved.updatedAt.toISOString(),
      },
    });
  } catch (error: any) {
    console.error("Lỗi PUT /api/settings:", error);
    return NextResponse.json(
      { success: false, error: error.message || "Không thể lưu cấu hình lên máy chủ" },
      { status: 500 }
    );
  }
}
