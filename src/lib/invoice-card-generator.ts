import JSZip from "jszip";
import { formatCurrencyVND, generateVietQrDataUrl, resolveBank } from "./vietqr";
import { dataStore, ReceiptTemplateType } from "./data-store";

export interface InvoiceClassItem {
  className: string;
  branchName?: string;
  presentCount: number;
  presentDates: string[];
  feePerSession: number;
  totalAmount: number;
}

export interface InvoiceCardData {
  studentCode: string;
  studentName: string;
  className: string;
  branchName: string;
  month: number;
  year: number;
  presentCount: number;
  presentDates: string[];
  feePerSession: number;
  tuitionAmount?: number;
  surchargeAmount?: number;
  surcharges?: Array<{ type: 'BOOK' | 'LUNCH' | 'OTHER'; title: string; amount: number; date?: string }>;
  totalAmount: number;
  bankName: string;
  bankAccount: string;
  accountHolder: string;
  transferContent: string;
  vietQrUrl: string;
  classList?: InvoiceClassItem[];
  isPrivateClass?: boolean;
  templateType?: ReceiptTemplateType;
  customOrganizationName?: string;
  customTitle?: string;
  customIntro?: string;
  customFooterNote?: string;
  customGreeting?: string;
}

function applyZaloPlaceholders(template: string, data: InvoiceCardData): string {
  return template
    .replace(/\{studentName\}/g, data.studentName || "")
    .replace(/\{studentCode\}/g, data.studentCode || "")
    .replace(/\{className\}/g, data.className || "")
    .replace(/\{month\}/g, String(data.month))
    .replace(/\{year\}/g, String(data.year))
    .replace(/\{presentCount\}/g, String(data.presentCount))
    .replace(/\{totalAmount\}/g, formatCurrencyVND(data.totalAmount))
    .replace(/\{transferContent\}/g, data.transferContent || "");
}

export function resolveReceiptTemplateType(data: InvoiceCardData): ReceiptTemplateType {
  if (data.templateType) return data.templateType;
  return data.isPrivateClass ? "PRIVATE" : "CLUB";
}

export function resolveInvoiceOrganization(data: InvoiceCardData): string {
  if (data.customOrganizationName) return data.customOrganizationName;
  const tpl = dataStore.getReceiptTemplate(resolveReceiptTemplateType(data));
  return applyZaloPlaceholders(tpl.organizationName, data);
}

export function resolveInvoiceTitle(data: InvoiceCardData): string {
  if (data.customTitle) return data.customTitle;
  const tpl = dataStore.getReceiptTemplate(resolveReceiptTemplateType(data));
  return applyZaloPlaceholders(tpl.titleTemplate, data);
}

export function resolveInvoiceIntro(data: InvoiceCardData): string {
  if (data.customIntro) return data.customIntro;
  const tpl = dataStore.getReceiptTemplate(resolveReceiptTemplateType(data));
  return applyZaloPlaceholders(tpl.bodyTemplate, data);
}

export function resolveInvoiceFooterNote(data: InvoiceCardData): string {
  if (data.customFooterNote) return data.customFooterNote;
  const tpl = dataStore.getReceiptTemplate(resolveReceiptTemplateType(data));
  return applyZaloPlaceholders(tpl.footerNote, data);
}

export function resolveInvoiceGreeting(data: InvoiceCardData): string {
  if (data.customGreeting) return data.customGreeting;
  const tpl = dataStore.getReceiptTemplate(resolveReceiptTemplateType(data));
  return applyZaloPlaceholders(tpl.greetingTemplate, data);
}

/**
 * Tải ảnh QR hoặc tài nguyên ảnh an toàn không bao giờ bị CORS / Tainted Canvas:
 * Bóc tách trực tiếp base64 PNG từ SVG của img.vietqr.io hoặc thông qua proxy nội bộ
 */
async function loadQrImage(src: string): Promise<HTMLImageElement> {
  if (!src) throw new Error("URL ảnh rỗng");
  if (src.startsWith("data:")) {
    return loadRawImage(src);
  }

  try {
    let fetchRes = await fetch(src).catch(() => null);
    if (!fetchRes || !fetchRes.ok) {
      // Fallback qua API proxy nội bộ của hệ thống
      const proxyUrl = `/api/vietqr-proxy?url=${encodeURIComponent(src)}`;
      fetchRes = await fetch(proxyUrl).catch(() => null);
    }

    if (fetchRes && fetchRes.ok) {
      const contentType = fetchRes.headers.get("content-type") || "";

      // Nếu là ảnh trực tiếp (PNG/JPEG)
      if (
        contentType.includes("image/png") ||
        contentType.includes("image/jpeg") ||
        contentType.includes("image/webp")
      ) {
        const blob = await fetchRes.blob();
        const reader = new FileReader();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        return await loadRawImage(dataUrl);
      }

      // Nếu là SVG từ img.vietqr.io, giữ nguyên vẹn 100% toàn bộ SVG (bao gồm khung nền, mã QR, logo VietQR và số tiền)
      const text = await fetchRes.text();
      const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
      return await loadRawImage(svgDataUrl);
    }
  } catch (err) {
    console.warn("Lỗi fetch VietQR:", err);
  }

  // Fallback load raw qua Image element với proxy
  try {
    const proxyUrl = `/api/vietqr-proxy?url=${encodeURIComponent(src)}`;
    return await loadRawImage(proxyUrl);
  } catch (e2) {
    return await loadRawImage(src);
  }
}

/**
 * Tải ảnh cơ bản từ URL/DataURL vào HTMLImageElement
 */
function loadRawImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
    setTimeout(() => {
      if (!img.complete) {
        reject(new Error("Timeout tải ảnh QR"));
      }
    }, 6000);
  });
}

/**
 * Vẽ hình chữ nhật bo góc (Rounded Rectangle)
 */
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  if (w < 2 * r) r = w / 2;
  if (h < 2 * r) r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Cắt ngắn chuỗi văn bản nếu vượt quá chiều rộng cho phép
 */
function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let str = text;
  while (str.length > 0 && ctx.measureText(str + "...").width > maxWidth) {
    str = str.slice(0, -1);
  }
  return str + "...";
}

/**
 * Chia chuỗi văn bản thành nhiều dòng theo chiều rộng tối đa (không cắt mất chữ bằng ...)
 */
function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  if (!text) return [""];
  if (ctx.measureText(text).width <= maxWidth) return [text];

  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [text];
}

/**
 * Sinh canvas vẽ thẻ báo học phí sắc nét chuẩn Retina (2x scale)
 */
export async function generateInvoiceCardCanvas(
  data: InvoiceCardData
): Promise<HTMLCanvasElement> {
  const scale = 2;
  const width = 560;
  const cardW = width - 40;
  const activeClassList = (data.classList || []).filter((c) => c.presentCount > 0);
  const hasMultipleClasses = activeClassList.length > 1;

  // Đo trước số dòng của "Lời chào" & "Các ngày có mặt" để tính chiều cao thẻ chính xác
  const rawTitle = resolveInvoiceTitle(data);
  const rawIntro = resolveInvoiceIntro(data);

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  let extraDatesHeight = 0;
  let extraIntroHeight = 0;
  let introLines: string[] = [rawIntro];
  const multiClassDateLines: string[][] = [];

  if (measureCtx) {
    measureCtx.font = "500 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    introLines = wrapTextLines(measureCtx, rawIntro, cardW - 48);
    if (introLines.length > 2) {
      extraIntroHeight = (introLines.length - 2) * 19;
    }

    if (hasMultipleClasses) {
      measureCtx.font = "500 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      activeClassList.forEach((clsItem) => {
        const hasDates = clsItem.presentDates && clsItem.presentDates.length > 0;
        if (hasDates) {
          const lines = wrapTextLines(measureCtx, `Ngày: ${clsItem.presentDates.join(", ")}`, cardW - 200);
          multiClassDateLines.push(lines);
          if (lines.length > 1) {
            extraDatesHeight += (lines.length - 1) * 16;
          }
        } else {
          multiClassDateLines.push([]);
        }
      });
    } else {
      measureCtx.font = "600 14.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      const datesStr =
        data.presentDates && data.presentDates.length > 0
          ? data.presentDates.join(", ")
          : "Chưa có buổi học";
      const lines = wrapTextLines(measureCtx, datesStr, cardW - 170);
      if (lines.length > 1) {
        extraDatesHeight += (lines.length - 1) * 20;
      }
    }
  }

  const extraHeight = hasMultipleClasses
    ? (activeClassList.length * 62) + extraDatesHeight + extraIntroHeight
    : extraDatesHeight + extraIntroHeight;
  const surchargeRowsCount = data.surcharges && data.surcharges.length > 0 ? (data.surcharges.length + 1) : 0;
  const surchargeHeight = surchargeRowsCount * 30;
  const baseHeight = 890 + (data.branchName ? 34 : 0);
  const height = baseHeight + extraHeight + surchargeHeight;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Không thể khởi tạo Canvas 2D context");

  ctx.scale(scale, scale);

  // 1. Nền canvas tổng thể
  ctx.fillStyle = "#F1F5F9";
  ctx.fillRect(0, 0, width, height);

  // 2. Thẻ Card chính ở giữa
  const cardX = 20;
  const cardY = 20;
  const cardH = height - 40;

  // Đổ bóng cho card
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.08)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  roundRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.restore();

  // Viền mỏng card
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 1;
  roundRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.stroke();

  // 3. Logo Vương Miện KTTL ở góc trên phải
  const crownSize = 34;
  const crownX = cardX + cardW - crownSize - 20;
  const crownY = cardY + 20;

  ctx.beginPath();
  ctx.arc(crownX + crownSize / 2, crownY + crownSize / 2, crownSize / 2, 0, Math.PI * 2);
  ctx.fillStyle = "#059669";
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 16px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("♔", crownX + crownSize / 2, crownY + crownSize / 2 + 1);

  // 4. Header Badge: HỌC PHÍ THÁNG M/YYYY
  const padLeft = cardX + 24;
  let curY = cardY + 24;

  const badgeText = `HỌC PHÍ THÁNG ${data.month}/${data.year}`;
  ctx.font = "800 12.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const badgeMetrics = ctx.measureText(badgeText);
  const badgeW = badgeMetrics.width + 18;
  const badgeH = 24;

  ctx.fillStyle = "#ECFDF5";
  roundRect(ctx, padLeft, curY, badgeW, badgeH, 6);
  ctx.fill();
  ctx.strokeStyle = "#A7F3D0";
  ctx.lineWidth = 1;
  roundRect(ctx, padLeft, curY, badgeW, badgeH, 6);
  ctx.stroke();

  ctx.fillStyle = "#059669";
  ctx.fillText(badgeText, padLeft + 9, curY + 5);

  // 5. Tiêu đề chính (lấy từ customTitle hoặc Cài đặt Mẫu Tin Nhắn Zalo)
  curY += 32;
  ctx.font = "800 18.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.fillStyle = "#0F172A";
  ctx.fillText(truncateText(ctx, rawTitle, cardW - 48), padLeft, curY);

  // 6. Lời chào (lấy từ customIntro hoặc Cài đặt Mẫu Tin Nhắn Zalo, tự động xuống dòng)
  curY += 25;
  ctx.font = "500 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.fillStyle = "#475569";
  const drawnIntroLines = introLines.length > 0 ? introLines : wrapTextLines(ctx, rawIntro, cardW - 48);
  drawnIntroLines.forEach((line, lIdx) => {
    ctx.fillText(line, padLeft, curY + lIdx * 19);
  });
  curY += Math.max(1, drawnIntroLines.length - 1) * 19;

  // Đường kẻ phân cách
  curY += 20;
  ctx.strokeStyle = "#F1F5F9";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cardX + 20, curY);
  ctx.lineTo(cardX + cardW - 20, curY);
  ctx.stroke();

  // 7. Chi tiết học phí (Cỡ chữ to hơn, rõ ràng, dễ nhìn)
  curY += 12;
  const rowH = 34;
  const colValX = cardX + cardW - 24;

  const renderRow = (
    label: string,
    value: string,
    isBoldVal: boolean = false,
    valColor: string = "#0F172A",
    valFontSize: number = 15.5,
    wrapLines: boolean = false
  ) => {
    // 1. Nhãn căn lề trái (to hơn, sắc nét)
    ctx.font = "600 14.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.fillStyle = "#64748B";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, padLeft, curY + rowH / 2);

    // 2. Giá trị căn lề phải (to hơn, nổi bật)
    ctx.font = `${isBoldVal ? "800" : "600"} ${valFontSize}px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;
    ctx.fillStyle = valColor;
    ctx.textAlign = "right";
    const maxValW = cardW - 170;

    if (wrapLines) {
      const lines = wrapTextLines(ctx, value, maxValW);
      const lineStep = 20;
      lines.forEach((line, lIdx) => {
        ctx.fillText(line, colValX, curY + rowH / 2 + lIdx * lineStep);
      });
      curY += rowH + Math.max(0, lines.length - 1) * lineStep;
    } else {
      ctx.fillText(truncateText(ctx, value, maxValW), colValX, curY + rowH / 2);
      curY += rowH;
    }
  };

  // Hiển thị tên học sinh (không kèm mã số HS theo yêu cầu)
  renderRow("Học viên:", data.studentName, true, "#0F172A", 16.5);

  if (hasMultipleClasses) {
    ctx.font = "700 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.fillStyle = "#334155";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(`Chi tiết các lớp học (${activeClassList.length} lớp):`, padLeft, curY + 12);
    curY += 24;

    const boxRightX = padLeft + (cardW - 48);
    activeClassList.forEach((clsItem, idx) => {
      const hasDates = clsItem.presentDates && clsItem.presentDates.length > 0;
      const dLines = multiClassDateLines[idx] && multiClassDateLines[idx].length > 0
        ? multiClassDateLines[idx]
        : (hasDates ? [`Ngày: ${clsItem.presentDates.join(", ")}`] : []);
      const extraLineH = dLines.length > 1 ? (dLines.length - 1) * 16 : 0;
      const boxH = (hasDates ? 48 : 38) + extraLineH;
      ctx.fillStyle = "#F8FAFC";
      roundRect(ctx, padLeft, curY, cardW - 48, boxH, 8);
      ctx.fill();
      ctx.strokeStyle = "#E2E8F0";
      ctx.lineWidth = 1;
      roundRect(ctx, padLeft, curY, cardW - 48, boxH, 8);
      ctx.stroke();

      // Dòng 1: Tên lớp & Thành tiền của lớp đó
      ctx.font = "700 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.fillStyle = "#0F172A";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      const bName = clsItem.branchName?.replace("Lớp riêng của HLV (Dạy kèm / Gia sư / Online)", "Lớp riêng của HLV")?.trim();
      const titleText = `${idx + 1}. ${clsItem.className}${bName ? ` (${bName})` : ""}`;
      ctx.fillText(truncateText(ctx, titleText, cardW - 170), padLeft + 8, curY + 6);

      ctx.font = "800 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.fillStyle = "#059669";
      ctx.textAlign = "right";
      ctx.fillText(formatCurrencyVND(clsItem.totalAmount), boxRightX - 8, curY + 6);

      // Dòng 2: Số buổi & Đơn giá
      ctx.font = "500 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.fillStyle = "#64748B";
      ctx.textAlign = "left";
      const subDesc = `${clsItem.presentCount} buổi × ${formatCurrencyVND(clsItem.feePerSession)}/b`;
      ctx.fillText(subDesc, padLeft + 8, curY + 24);

      if (hasDates) {
        ctx.textAlign = "right";
        ctx.fillStyle = "#94A3B8";
        const linesToDraw = dLines.length > 0
          ? dLines
          : wrapTextLines(ctx, `Ngày: ${clsItem.presentDates.join(", ")}`, cardW - 200);
        linesToDraw.forEach((line, lIdx) => {
          ctx.fillText(line, boxRightX - 8, curY + 24 + lIdx * 16);
        });
      }

      curY += boxH + 6;
    });

    renderRow("Tổng số buổi học:", `${data.presentCount} buổi`, true, "#047857", 16);
  } else {
    const displayBranch = data.branchName?.replace("Lớp riêng của HLV (Dạy kèm / Gia sư / Online)", "Lớp riêng của HLV")?.trim();
    const classDisplay = displayBranch ? `${data.className} – ${displayBranch}` : data.className;
    renderRow("Lớp học:", classDisplay, false, "#1E293B", 15);
    renderRow("Số buổi học:", `${data.presentCount} buổi`, true, "#047857", 16.5);

    const datesStr =
      data.presentDates && data.presentDates.length > 0
        ? data.presentDates.join(", ")
        : "Chưa có buổi học";
    renderRow("Các ngày có mặt:", datesStr, false, "#334155", 14.5, true);
    renderRow("Đơn giá:", `${formatCurrencyVND(data.feePerSession)}/buổi`, false, "#1E293B", 15);
  }

  // Hiển thị chi tiết Phụ phí (nếu có: Sách, Ăn trưa, Tùy chọn khác)
  if (data.surcharges && data.surcharges.length > 0) {
    if (data.tuitionAmount !== undefined) {
      renderRow("Tiền học phí:", formatCurrencyVND(data.tuitionAmount), false, "#1E293B", 15);
    }
    const surchargeTitle = `Phụ phí (${data.surcharges.length} khoản):`;
    renderRow(surchargeTitle, `+${formatCurrencyVND(data.surchargeAmount || 0)}`, true, "#D97706", 15);
    data.surcharges.forEach((sc) => {
      const typeIcon = sc.type === "BOOK" ? "📚 Sách" : sc.type === "LUNCH" ? "🍱 Ăn trưa" : "🏷️ Khác";
      renderRow(`   • ${typeIcon}: ${sc.title}`, formatCurrencyVND(sc.amount), false, "#64748B", 13.5);
    });
  }

  // Hộp nổi bật TỔNG HỌC PHÍ (to hơn, sắc nét)
  curY += 6;
  const totalBoxH = 54;
  ctx.fillStyle = "#ECFDF5";
  roundRect(ctx, padLeft, curY, cardW - 48, totalBoxH, 12);
  ctx.fill();
  ctx.strokeStyle = "#A7F3D0";
  ctx.lineWidth = 1;
  roundRect(ctx, padLeft, curY, cardW - 48, totalBoxH, 12);
  ctx.stroke();

  ctx.font = "800 15.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.fillStyle = "#047857";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("Tổng tiền phải nộp:", padLeft + 16, curY + totalBoxH / 2);

  ctx.font = "900 23px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.fillStyle = "#059669";
  ctx.textAlign = "right";
  ctx.fillText(
    formatCurrencyVND(data.totalAmount),
    padLeft + (cardW - 48) - 16,
    curY + totalBoxH / 2
  );

  curY += totalBoxH + 12;
  renderRow("Ngân hàng:", `${data.bankName} – ${data.bankAccount}`, false, "#1E293B", 15);
  renderRow("Cú pháp CK:", data.transferContent, true, "#EA580C", 16.5);

  // 8. Khung Mã VietQR (chuẩn tỷ lệ Napas 24/7 của VietQR compact2)
  curY += 8;
  const qrBoxH = 315;
  const qrBoxY = curY;
  ctx.fillStyle = "#F8FAFC";
  roundRect(ctx, padLeft, qrBoxY, cardW - 48, qrBoxH, 16);
  ctx.fill();
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 1;
  roundRect(ctx, padLeft, qrBoxY, cardW - 48, qrBoxH, 16);
  ctx.stroke();

  // Tiêu đề khung QR
  ctx.font = "700 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.fillStyle = "#334155";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("⚡ Mã VietQR thanh toán Napas 247", cardX + cardW / 2, qrBoxY + 12);

  // Vùng chứa ảnh VietQR trắng (kích thước chữ nhật 210x248 tương thích hoàn hảo tỉ lệ chuẩn VietQR)
  const qrImgW = 210;
  const qrImgH = 248;
  const qrImgX = cardX + (cardW - qrImgW) / 2;
  const qrImgY = qrBoxY + 32;

  ctx.fillStyle = "#FFFFFF";
  roundRect(ctx, qrImgX, qrImgY, qrImgW, qrImgH, 12);
  ctx.fill();
  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 1;
  roundRect(ctx, qrImgX, qrImgY, qrImgW, qrImgH, 12);
  ctx.stroke();

  // Tải và vẽ ảnh VietQR lên Canvas (Ưu tiên VietQR chuẩn template hoặc qua proxy server)
  try {
    const qrImg = await loadQrImage(data.vietQrUrl);
    const imgW = qrImg.naturalWidth || 540;
    const imgH = qrImg.naturalHeight || 640;
    const imgRatio = imgW / imgH;
    let drawW = qrImgW - 8;
    let drawH = drawW / imgRatio;
    if (drawH > qrImgH - 8) {
      drawH = qrImgH - 8;
      drawW = drawH * imgRatio;
    }
    const drawX = qrImgX + (qrImgW - drawW) / 2;
    const drawY = qrImgY + (qrImgH - drawH) / 2;
    ctx.drawImage(qrImg, drawX, drawY, drawW, drawH);
  } catch (err) {
    console.warn("Không thể tải ảnh vietQrUrl trực tiếp, thử sinh VietQR nội bộ:", err);
    try {
      const localDataUrl = await generateVietQrDataUrl({
        bankName: data.bankName,
        accountNo: data.bankAccount,
        accountName: data.accountHolder,
        amount: data.totalAmount,
        description: data.transferContent,
      });
      const localImg = await loadQrImage(localDataUrl);
      const imgW = localImg.naturalWidth || 400;
      const imgH = localImg.naturalHeight || 400;
      const imgRatio = imgW / imgH;
      let drawW = qrImgW - 8;
      let drawH = drawW / imgRatio;
      if (drawH > qrImgH - 8) {
        drawH = qrImgH - 8;
        drawW = drawH * imgRatio;
      }
      const drawX = qrImgX + (qrImgW - drawW) / 2;
      const drawY = qrImgY + (qrImgH - drawH) / 2;
      ctx.drawImage(localImg, drawX, drawY, drawW, drawH);
    } catch (e2) {
      console.error("Lỗi vẽ VietQR lên Canvas:", e2);
      ctx.fillStyle = "#64748B";
      ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Mã VietQR Chuyển Khoản", qrImgX + qrImgW / 2, qrImgY + qrImgH / 2 - 10);
      ctx.fillText(data.transferContent, qrImgX + qrImgW / 2, qrImgY + qrImgH / 2 + 10);
    }
  }

  // Ghi chú dưới QR
  ctx.font = "italic 11.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.fillStyle = "#64748B";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const noteStr = "Quét mã QR bằng App Ngân Hàng bất kỳ để chuyển khoản tự động chính xác.";
  ctx.fillText(noteStr, cardX + cardW / 2, qrImgY + qrImgH + 11);

  // 9. Nút Call to Action dưới cùng
  curY = qrBoxY + qrBoxH + 14;
  const ctaH = 42;
  ctx.fillStyle = "#059669";
  roundRect(ctx, padLeft, curY, cardW - 48, ctaH, 12);
  ctx.fill();

  ctx.font = "700 13.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(
    "📱 Quét mã QR bằng App Ngân Hàng để đóng học phí",
    cardX + cardW / 2,
    curY + ctaH / 2
  );

  return canvas;
}

/**
 * Xuất 1 thẻ báo học phí thành PNG Blob
 */
export async function generateInvoiceCardBlob(
  data: InvoiceCardData
): Promise<Blob> {
  const canvas = await generateInvoiceCardCanvas(data);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Không thể xuất ảnh PNG từ canvas"));
    }, "image/png", 1.0);
  });
}

/**
 * Tải trực tiếp 1 file PNG thẻ học phí về máy tính
 */
export async function downloadInvoiceCardPng(
  data: InvoiceCardData,
  customFileName?: string
): Promise<void> {
  const blob = await generateInvoiceCardBlob(data);
  const safeName = data.studentName.replace(/[^a-zA-Z0-9\u00C0-\u024F\u1EA0-\u1EF9]/g, "_");
  const fileName =
    customFileName || `${data.studentCode}_${safeName}_T${data.month}_${data.year}.png`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Sao chép ảnh thẻ PNG trực tiếp vào Clipboard để HLV dán thẳng vào chat Zalo (Ctrl+V)
 */
export async function copyInvoiceCardToClipboard(
  data: InvoiceCardData
): Promise<boolean> {
  try {
    const blob = await generateInvoiceCardBlob(data);
    if (!navigator.clipboard || !window.ClipboardItem) {
      throw new Error("Trình duyệt không hỗ trợ sao chép ảnh vào Clipboard");
    }
    await navigator.clipboard.write([
      new window.ClipboardItem({
        "image/png": blob,
      }),
    ]);
    return true;
  } catch (err) {
    console.error("Lỗi copy ảnh vào clipboard:", err);
    return false;
  }
}

/**
 * Xuất hàng loạt thẻ học phí của cả lớp thành file nén .ZIP chứa toàn bộ ảnh PNG
 */
export async function batchExportInvoiceCardsAsZip(
  students: InvoiceCardData[],
  zipFileName: string,
  onProgress?: (current: number, total: number, studentName: string) => void
): Promise<{ zipBlob: Blob; count: number }> {
  const zip = new JSZip();
  const folder = zip.folder("The_Hoc_Phi_PNG") || zip;

  const total = students.length;
  for (let i = 0; i < total; i++) {
    const st = students[i];
    if (onProgress) {
      onProgress(i + 1, total, st.studentName);
    }

    try {
      const blob = await generateInvoiceCardBlob(st);
      const safeName = st.studentName.replace(/[^a-zA-Z0-9\u00C0-\u024F\u1EA0-\u1EF9]/g, "_");
      const fileName = `${st.studentCode}_${safeName}_T${st.month}_${st.year}.png`;
      folder.file(fileName, blob);
    } catch (err) {
      console.warn(`Lỗi tạo ảnh cho học viên ${st.studentName}:`, err);
    }
  }

  const zipBlob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  // Tự động kích hoạt tải file .ZIP về máy
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = zipFileName.endsWith(".zip") ? zipFileName : `${zipFileName}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { zipBlob, count: total };
}
