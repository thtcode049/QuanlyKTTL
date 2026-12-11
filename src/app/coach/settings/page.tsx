"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Settings,
  CreditCard,
  QrCode,
  Send,
  Save,
  Check,
  ShieldCheck,
  Smartphone,
  Eye,
  Upload,
  RotateCcw,
  Sparkles,
  ImageIcon,
  Trash2,
  FileSpreadsheet,
  ArrowRight,
} from "lucide-react";
import {
  dataStore,
  DEFAULT_CLUB_RECEIPT_TEMPLATE,
  DEFAULT_PRIVATE_RECEIPT_TEMPLATE,
  ReceiptTemplateConfig,
  ReceiptTemplateType,
} from "@/lib/data-store";
import { generateVietQrUrl, SUPPORTED_BANKS, resolveBank, formatCurrencyVND, formatTuitionTransferContent } from "@/lib/vietqr";
import confetti from "canvas-confetti";

export default function CoachSettingsPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Coach identity
  const [currentCoachId, setCurrentCoachId] = useState<string>("");
  const [currentCoachEmail, setCurrentCoachEmail] = useState<string>("");
  const [currentCoachName, setCurrentCoachName] = useState<string>("");

  // Bank config state
  const [bankId, setBankId] = useState("MB");
  const [bankAccount, setBankAccount] = useState("04092004369");
  const [bankName, setBankName] = useState("Ngân hàng TMCP Quân Đội (MBBank)");
  const [accountHolder, setAccountHolder] = useState("TRAN HUYEN TRANG");
  const [qrTemplate, setQrTemplate] = useState<"compact2" | "compact" | "qr_only" | "print">("compact2");
  const [customQrImage, setCustomQrImage] = useState<string>("");
  const [useCustomQr, setUseCustomQr] = useState<boolean>(false);

  // Mẫu phiếu thu & tin nhắn Zalo tách riêng: Lớp cơ sở CLB KTTL vs Lớp riêng HLV
  const [activeTemplateTab, setActiveTemplateTab] = useState<ReceiptTemplateType>("CLUB");
  const [sendGreeting, setSendGreeting] = useState<boolean>(true);
  const [clubTemplate, setClubTemplate] = useState<ReceiptTemplateConfig>(() =>
    dataStore.getReceiptTemplate("CLUB")
  );
  const [privateTemplate, setPrivateTemplate] = useState<ReceiptTemplateConfig>(() =>
    dataStore.getReceiptTemplate("PRIVATE")
  );

  const activeTemplate = activeTemplateTab === "PRIVATE" ? privateTemplate : clubTemplate;
  const updateActiveTemplate = (patch: Partial<ReceiptTemplateConfig>) => {
    if (activeTemplateTab === "PRIVATE") {
      setPrivateTemplate((prev) => ({ ...prev, ...patch }));
    } else {
      setClubTemplate((prev) => ({ ...prev, ...patch }));
    }
  };

  const [savedSuccess, setSavedSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Nạp dữ liệu cấu hình từ dataStore + đồng bộ trực tiếp từ Supabase DB để nhất quán giữa điện thoại và máy tính
  useEffect(() => {
    let coachId = "";
    let coachEmail = "";
    let coachName = "";
    const stored = localStorage.getItem("kttll_user");
    if (stored) {
      try {
        const u = JSON.parse(stored);
        if (u.id) coachId = u.id;
        if (u.email) coachEmail = u.email;
        if (u.name) coachName = u.name;
      } catch (e) {}
    }
    setCurrentCoachId(coachId);
    setCurrentCoachEmail(coachEmail);
    setCurrentCoachName(coachName);

    const hydrateFromStore = () => {
      const cfg = dataStore.getCoachBankConfig(coachId);
      const resolved = resolveBank(cfg.bankId, cfg.bankName);
      setBankId(resolved.id);
      setBankName(cfg.bankName || `${resolved.name} (${resolved.shortName})`);
      if (cfg.bankAccount) setBankAccount(cfg.bankAccount);
      if (cfg.accountHolder) setAccountHolder(cfg.accountHolder);
      else if (coachName) setAccountHolder(coachName.toUpperCase());
      if (cfg.qrTemplate) setQrTemplate(cfg.qrTemplate);
      setCustomQrImage(cfg.customQrImage || "");
      setUseCustomQr(Boolean(cfg.useCustomQr));

      const clubTpl = dataStore.getReceiptTemplate("CLUB");
      const privTpl = dataStore.getReceiptTemplate("PRIVATE");
      try {
        const savedSendGreeting = localStorage.getItem("kttl_zalo_send_greeting");
        if (savedSendGreeting !== null) setSendGreeting(savedSendGreeting === "true");
        const savedGreetingTpl = localStorage.getItem("kttl_zalo_greeting_template");
        if (savedGreetingTpl !== null && !dataStore.zaloConfig.greetingTemplate) {
          clubTpl.greetingTemplate = savedGreetingTpl;
        }
      } catch (e) {}

      setClubTemplate(clubTpl);
      setPrivateTemplate(privTpl);
    };

    hydrateFromStore();

    // Tải cấu hình mới nhất từ máy chủ DB (đồng bộ nếu vừa sửa trên thiết bị khác)
    dataStore.syncWithDatabase().then((ok) => {
      if (ok) hydrateFromStore();
    });
  }, []);

  const handleBankSelect = (selectedId: string) => {
    setBankId(selectedId);
    const found = SUPPORTED_BANKS.find((b) => b.id === selectedId);
    if (found) {
      setBankName(`${found.name} (${found.shortName})`);
    }
  };

  const handleQrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      alert("Vui lòng chọn ảnh dung lượng dưới 5MB");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const base64 = reader.result as string;
      setCustomQrImage(base64);
      setUseCustomQr(true);
    };
    reader.readAsDataURL(file);
  };

  const handleResetZaloTemplate = () => {
    if (activeTemplateTab === "PRIVATE") {
      setPrivateTemplate({ ...DEFAULT_PRIVATE_RECEIPT_TEMPLATE });
    } else {
      setSendGreeting(true);
      setClubTemplate({ ...DEFAULT_CLUB_RECEIPT_TEMPLATE });
    }
  };

  const handleInsertTag = (tag: string) => {
    updateActiveTemplate({ bodyTemplate: `${activeTemplate.bodyTemplate} ${tag}` });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveError(null);

    const nextBankConfig = dataStore.updateCoachBankConfig(currentCoachId, {
      bankId,
      bankAccount,
      bankName,
      accountHolder: accountHolder.trim().toUpperCase(),
      qrTemplate,
      customQrImage,
      useCustomQr,
    });

    const nextZaloConfig = {
      organizationName: clubTemplate.organizationName.trim() || DEFAULT_CLUB_RECEIPT_TEMPLATE.organizationName,
      greetingTemplate: clubTemplate.greetingTemplate.trim() || DEFAULT_CLUB_RECEIPT_TEMPLATE.greetingTemplate,
      titleTemplate: clubTemplate.titleTemplate.trim() || DEFAULT_CLUB_RECEIPT_TEMPLATE.titleTemplate,
      bodyTemplate: clubTemplate.bodyTemplate.trim() || DEFAULT_CLUB_RECEIPT_TEMPLATE.bodyTemplate,
      footerNote: clubTemplate.footerNote.trim() || DEFAULT_CLUB_RECEIPT_TEMPLATE.footerNote,
      privateTemplate: {
        organizationName: privateTemplate.organizationName.trim() || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.organizationName,
        greetingTemplate: privateTemplate.greetingTemplate.trim() || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.greetingTemplate,
        titleTemplate: privateTemplate.titleTemplate.trim() || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.titleTemplate,
        bodyTemplate: privateTemplate.bodyTemplate.trim() || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.bodyTemplate,
        footerNote: privateTemplate.footerNote.trim() || DEFAULT_PRIVATE_RECEIPT_TEMPLATE.footerNote,
      },
    };

    dataStore.updateZaloConfig(nextZaloConfig);

    try {
      localStorage.setItem("kttl_zalo_send_greeting", String(sendGreeting));
      localStorage.setItem(
        "kttl_zalo_greeting_template",
        nextZaloConfig.greetingTemplate
      );
    } catch (err) {}

    // Lưu đồng bộ lên Supabase PostgreSQL để điện thoại & máy tính luôn dùng chung 1 cấu hình
    const res = await dataStore.saveSettingsToDatabase({
      scope: "COACH",
      coachId: currentCoachId,
      coachEmail: currentCoachEmail,
      bankConfig: nextBankConfig,
      zaloConfig: nextZaloConfig,
      sendGreeting,
    });

    setIsSaving(false);

    if (!res.success) {
      setSaveError(
        `Đã lưu trên thiết bị này nhưng chưa đồng bộ được lên máy chủ (${res.error || "lỗi kết nối"}). Vui lòng bấm Lưu lại.`
      );
      return;
    }

    setSavedSuccess(true);
    try {
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.7 },
        colors: ["#00B18A", "#E67E22", "#0068FF"],
      });
    } catch (e) {}

    setTimeout(() => setSavedSuccess(false), 3500);
  };

  const sampleStudentName = "Nguyễn Minh Khang";
  const sampleTransferContent = formatTuitionTransferContent(sampleStudentName, 10);

  const sampleQrUrl =
    useCustomQr && customQrImage
      ? customQrImage
      : generateVietQrUrl({
          bankId,
          accountNo: bankAccount,
          accountName: accountHolder,
          amount: 600000,
          description: sampleTransferContent,
          template: qrTemplate as any,
        });

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-slate-900 sm:text-3xl">
              Cài Đặt VietQR & Mẫu Tin Nhắn Zalo
            </h1>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-brand-primary">
              Quyền HLV
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Tùy chỉnh thông tin tài khoản ngân hàng thụ hưởng nhận học phí và mẫu tin nhắn gửi đến phụ huynh. Toàn bộ mã QR và file xuất sẽ tự động cập nhật theo cấu hình này.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/coach/invoices"
            className="flex items-center gap-2 rounded bg-slate-100 hover:bg-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            <span>Đến Trang Học Phí</span>
          </Link>

          <button
            onClick={handleSaveSettings}
            disabled={isSaving}
            className="flex items-center gap-2 rounded bg-brand-primary px-4 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover active:scale-95 transition-colors disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{isSaving ? "Đang Lưu..." : savedSuccess ? "Đã Lưu & Đồng Bộ!" : "Lưu Cấu Hình"}</span>
          </button>
        </div>
      </div>

      {/* Error Notification Alert */}
      {saveError && (
        <div className="flex items-center gap-2.5 rounded bg-rose-50 border border-rose-200 p-3 text-xs font-semibold text-rose-700 animate-fade-in shadow-xs">
          <span>⚠️ {saveError}</span>
        </div>
      )}

      {/* Success Notification Alert */}
      {savedSuccess && (
        <div className="flex items-center gap-2.5 rounded bg-emerald-50 border border-emerald-200 p-3 text-xs font-semibold text-brand-primary animate-fade-in shadow-xs">
          <Check className="h-4 w-4 flex-shrink-0" />
          <span>
            Đã lưu và đồng bộ cấu hình ngân hàng VietQR & mẫu phiếu thu lên máy chủ! Điện thoại và máy tính sẽ tự động hiển thị cùng nội dung.
          </span>
        </div>
      )}

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* SECTION 1: CẤU HÌNH NGÂN HÀNG & MÃ VIETQR */}
        <div className="rounded bg-white p-5 border border-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
            <div className="flex h-8 w-8 items-center justify-center rounded bg-emerald-50 text-brand-primary">
              <QrCode className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                1. Tài Khoản Ngân Hàng Thụ Hưởng & Mã VietQR
              </h3>
              <p className="text-xs text-slate-500">
                Thông tin nhận học phí của Huấn luyện viên khi phụ huynh quét mã thanh toán.
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Form Fields (7 cols) */}
            <div className="lg:col-span-7 space-y-4 text-xs">
              {/* Lựa chọn loại QR */}
              <div>
                <label className="font-semibold text-slate-700 block mb-1.5">
                  Hình thức mã QR nhận học phí
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setUseCustomQr(false)}
                    className={`flex items-center justify-center gap-2 rounded p-2.5 border font-semibold transition-colors ${
                      !useCustomQr
                        ? "border-brand-primary bg-emerald-50/50 text-brand-primary"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <QrCode className="h-4 w-4" />
                    <span>VietQR Tự Động (Khuyên dùng)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setUseCustomQr(true)}
                    className={`flex items-center justify-center gap-2 rounded p-2.5 border font-semibold transition-colors ${
                      useCustomQr
                        ? "border-brand-primary bg-emerald-50/50 text-brand-primary"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <Upload className="h-4 w-4" />
                    <span>Tải Lên Ảnh QR Riêng</span>
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  VietQR tự động sẽ tự điền chính xác số tiền học phí và cú pháp học viên khi phụ huynh quét.
                </p>
              </div>

              {!useCustomQr ? (
                <>
                  {/* Chọn Ngân Hàng */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Ngân hàng thụ hưởng
                    </label>
                    <select
                      value={bankId}
                      onChange={(e) => handleBankSelect(e.target.value)}
                      className="w-full rounded border border-slate-200 bg-white p-2 text-xs font-medium text-slate-900 focus:border-brand-primary focus:outline-none cursor-pointer"
                    >
                      {SUPPORTED_BANKS.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.shortName})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Số Tài Khoản */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Số tài khoản thụ hưởng
                    </label>
                    <input
                      type="text"
                      value={bankAccount}
                      onChange={(e) => setBankAccount(e.target.value)}
                      placeholder="VD: 04092004369"
                      className="w-full rounded border border-slate-200 bg-white p-2 font-mono text-sm font-bold text-slate-900 focus:border-brand-primary focus:outline-none"
                      required
                    />
                  </div>

                  {/* Tên Chủ Tài Khoản */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Tên chủ tài khoản (In hoa không dấu)
                    </label>
                    <input
                      type="text"
                      value={accountHolder}
                      onChange={(e) => setAccountHolder(e.target.value.toUpperCase())}
                      placeholder="VD: TRAN HUYEN TRANG"
                      className="w-full rounded border border-slate-200 bg-white p-2 font-bold uppercase text-slate-900 focus:border-brand-primary focus:outline-none"
                      required
                    />
                  </div>

                  {/* Kiểu Dáng VietQR */}
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Kiểu dáng hiển thị mã VietQR
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        { id: "compact2", name: "Chuẩn Napas" },
                        { id: "compact", name: "Gọn gàng" },
                        { id: "qr_only", name: "Chỉ mã QR" },
                        { id: "print", name: "Bản in" },
                      ].map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setQrTemplate(t.id as any)}
                          className={`rounded border py-1.5 px-2 text-center font-semibold text-xs transition-colors ${
                            qrTemplate === t.id
                              ? "border-brand-primary bg-emerald-50 text-brand-primary"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {t.name}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                /* Tải lên ảnh QR riêng */
                <div className="space-y-3">
                  <div className="rounded border-2 border-dashed border-slate-200 p-5 text-center hover:border-brand-primary transition-colors bg-slate-50/50">
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handleQrUpload}
                      accept="image/*"
                      className="hidden"
                    />
                    <div className="mx-auto flex h-10 w-10 items-center justify-center rounded bg-emerald-50 text-brand-primary">
                      <ImageIcon className="h-5 w-5" />
                    </div>
                    <p className="mt-2 text-xs font-semibold text-slate-800">
                      Bấm vào đây để chọn ảnh mã QR từ máy tính của bạn
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Hỗ trợ định dạng PNG, JPG, JPEG (Dung lượng tối đa 5MB)
                    </p>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-3 rounded bg-brand-primary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-primary-hover transition-colors"
                    >
                      Chọn Ảnh QR
                    </button>
                  </div>

                  {customQrImage && (
                    <div className="flex items-center justify-between rounded bg-slate-50 p-2.5 border border-slate-100">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={customQrImage}
                          alt="QR riêng"
                          className="h-10 w-10 rounded object-contain border border-slate-200 bg-white"
                        />
                        <div>
                          <p className="font-semibold text-slate-800 text-xs">
                            Đã tải lên ảnh mã QR riêng thành công
                          </p>
                          <p className="text-[10px] text-emerald-600">Đang được chọn làm mã QR ưu tiên</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomQrImage("");
                          setUseCustomQr(false);
                        }}
                        className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                        title="Xóa ảnh QR này và dùng VietQR tự động"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Live QR Preview Box (5 cols) */}
            <div className="lg:col-span-5 flex flex-col items-center justify-center rounded bg-slate-50/70 p-5 border border-slate-100 text-center">
              <span className="text-[10px] font-bold uppercase text-slate-500 tracking-wider mb-2">
                Bản Xem Trước Mã VietQR Thực Tế
              </span>

              <div className="mt-1 flex h-60 w-60 items-center justify-center rounded bg-white p-2.5 border border-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <img
                  src={sampleQrUrl}
                  alt="VietQR Preview"
                  className="h-full w-full object-contain rounded"
                />
              </div>

              <div className="mt-3 space-y-0.5 text-xs">
                <p className="font-semibold text-slate-900">{accountHolder || "TÊN CHỦ TÀI KHOẢN"}</p>
                <p className="font-mono text-slate-600 text-[11px]">
                  STK: <strong>{bankAccount || "0000000000"}</strong> ({bankId})
                </p>
                <p className="text-[10px] text-emerald-700 font-medium mt-1">
                  ✓ Quét thử được ngay bằng ứng dụng ngân hàng bất kỳ
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: CẤU HÌNH MẪU TIN NHẮN ZALO GỬI PHỤ HUYNH */}
        <div className="rounded bg-white p-5 border border-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded bg-emerald-50 text-brand-primary">
                <Send className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  2. Mẫu Phiếu Thu & Tin Nhắn Zalo (Tách Riêng Lớp Cơ Sở KTTL / Lớp Riêng HLV)
                </h3>
                <p className="text-xs text-slate-500">
                  Tùy chỉnh riêng nội dung phiếu thu, lời chào và ghi chú cho lớp tại cơ sở CLB KTTL và lớp riêng của HLV. Hệ thống tự động áp dụng đúng mẫu theo từng lớp.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetZaloTemplate}
              className="flex items-center gap-1.5 rounded border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors shrink-0"
              title="Khôi phục mẫu mặc định cho tab đang chọn"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Khôi Phục Mẫu</span>
            </button>
          </div>

          {/* Tabs chọn chỉnh sửa Mẫu CLB KTTL hoặc Mẫu Lớp Riêng HLV */}
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-slate-100/80 p-1.5 w-fit border border-slate-200/80">
            <button
              type="button"
              onClick={() => setActiveTemplateTab("CLUB")}
              className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                activeTemplateTab === "CLUB"
                  ? "bg-brand-primary text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
              }`}
            >
              <span>🏢 Mẫu Lớp Cơ Sở CLB KTTL</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTemplateTab("PRIVATE")}
              className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                activeTemplateTab === "PRIVATE"
                  ? "bg-amber-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
              }`}
            >
              <span>🔒 Mẫu Lớp Riêng Của HLV</span>
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Template Inputs (7 cols) */}
            <div className="lg:col-span-7 space-y-3.5 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Tên đơn vị / Tiêu đề đầu phiếu thu ({activeTemplateTab === "PRIVATE" ? "Lớp riêng HLV" : "Cơ sở CLB KTTL"})
                </label>
                <input
                  type="text"
                  value={activeTemplate.organizationName}
                  onChange={(e) => updateActiveTemplate({ organizationName: e.target.value })}
                  placeholder={
                    activeTemplateTab === "PRIVATE"
                      ? DEFAULT_PRIVATE_RECEIPT_TEMPLATE.organizationName
                      : DEFAULT_CLUB_RECEIPT_TEMPLATE.organizationName
                  }
                  className="w-full rounded border border-slate-200 bg-white p-2 font-bold text-slate-900 focus:border-brand-primary focus:outline-none"
                />
              </div>

              {/* Tin nhắn chào gửi kèm ảnh thẻ qua Zalo Bulk Sender */}
              <div
                className={`rounded border p-3 space-y-2 ${
                  activeTemplateTab === "PRIVATE"
                    ? "border-amber-200 bg-amber-50/50"
                    : "border-emerald-200 bg-emerald-50/50"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-bold text-slate-900 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sendGreeting}
                      onChange={(e) => {
                        const val = e.target.checked;
                        setSendGreeting(val);
                        try {
                          localStorage.setItem("kttl_zalo_send_greeting", String(val));
                        } catch (err) {}
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>💬 Tin nhắn chào gửi kèm ảnh thẻ (Zalo Bulk Sender)</span>
                  </label>
                </div>

                {sendGreeting && (
                  <>
                    <div className="flex flex-wrap gap-1">
                      {[
                        { tag: "{studentName}", label: "Tên học viên" },
                        { tag: "{studentCode}", label: "Mã HV" },
                        { tag: "{className}", label: "Lớp học" },
                        { tag: "{month}", label: "Tháng" },
                        { tag: "{year}", label: "Năm" },
                        { tag: "{totalAmount}", label: "Tổng học phí" },
                      ].map((t) => (
                        <button
                          key={t.tag}
                          type="button"
                          onClick={() => {
                            const next = `${activeTemplate.greetingTemplate} ${t.tag}`;
                            updateActiveTemplate({ greetingTemplate: next });
                          }}
                          className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-brand-primary border border-emerald-200 hover:bg-emerald-100 transition-colors"
                        >
                          + {t.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      value={activeTemplate.greetingTemplate}
                      onChange={(e) => updateActiveTemplate({ greetingTemplate: e.target.value })}
                      placeholder={
                        activeTemplateTab === "PRIVATE"
                          ? DEFAULT_PRIVATE_RECEIPT_TEMPLATE.greetingTemplate
                          : DEFAULT_CLUB_RECEIPT_TEMPLATE.greetingTemplate
                      }
                      className="w-full rounded border border-emerald-200 bg-white p-2 text-xs text-slate-900 focus:border-brand-primary focus:outline-none"
                    />
                  </>
                )}
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Tiêu đề phiếu thu
                </label>
                <input
                  type="text"
                  value={activeTemplate.titleTemplate}
                  onChange={(e) => updateActiveTemplate({ titleTemplate: e.target.value })}
                  className="w-full rounded border border-slate-200 bg-white p-2 font-bold text-slate-900 focus:border-brand-primary focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-700">
                    Nội dung thông báo trên phiếu thu
                  </label>
                  <span className="text-[11px] text-slate-400">
                    Bấm các thẻ bên dưới để chèn nhanh thông tin học viên
                  </span>
                </div>

                {/* Các thẻ Tag chèn nhanh */}
                <div className="mb-2 flex flex-wrap gap-1">
                  {[
                    { tag: "{studentName}", label: "Tên học viên" },
                    { tag: "{studentCode}", label: "Mã HV" },
                    { tag: "{className}", label: "Lớp học" },
                    { tag: "{month}", label: "Tháng" },
                    { tag: "{year}", label: "Năm" },
                    { tag: "{presentCount}", label: "Số buổi học" },
                    { tag: "{totalAmount}", label: "Tổng học phí" },
                    { tag: "{transferContent}", label: "Cú pháp CK" },
                  ].map((t) => (
                    <button
                      key={t.tag}
                      type="button"
                      onClick={() => handleInsertTag(t.tag)}
                      className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-brand-primary border border-emerald-100 hover:bg-emerald-100 transition-colors"
                    >
                      + {t.label}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={4}
                  value={activeTemplate.bodyTemplate}
                  onChange={(e) => updateActiveTemplate({ bodyTemplate: e.target.value })}
                  className="w-full rounded border border-slate-200 bg-white p-2.5 text-xs leading-relaxed text-slate-900 focus:border-brand-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Ghi chú chân trang / Liên hệ hỗ trợ
                </label>
                <textarea
                  rows={2}
                  value={activeTemplate.footerNote}
                  onChange={(e) => updateActiveTemplate({ footerNote: e.target.value })}
                  className="w-full rounded border border-slate-200 bg-white p-2 text-xs text-slate-700 focus:border-brand-primary focus:outline-none"
                />
              </div>
            </div>

            {/* Live Zalo Preview (5 cols) */}
            <div className="lg:col-span-5">
              <span className="text-[10px] font-bold uppercase text-slate-500 tracking-wider mb-2 block text-center">
                Mô Phỏng Phiếu Thu ({activeTemplateTab === "PRIVATE" ? "Mẫu Lớp Riêng HLV" : "Mẫu Lớp Cơ Sở CLB KTTL"})
              </span>

              <div className="mt-1 rounded border border-slate-100 bg-slate-50/70 p-3.5">
                {/* Zalo Chat Bubble */}
                <div className="rounded bg-white p-3.5 border border-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-2 text-xs">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                    <div
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-white font-bold text-[10px] ${
                        activeTemplateTab === "PRIVATE" ? "bg-amber-600" : "bg-blue-600"
                      }`}
                    >
                      ♔
                    </div>
                    <div>
                      <p className="font-semibold text-slate-900 text-xs">{activeTemplate.organizationName}</p>
                      <p className="text-[10px] text-slate-400">
                        {activeTemplateTab === "PRIVATE" ? "Lớp riêng của HLV" : "Cơ sở CLB KTTL"}
                      </p>
                    </div>
                  </div>

                  {sendGreeting && (
                    <div className="rounded bg-blue-50/70 border border-blue-100 px-2.5 py-2 text-[11px] text-slate-800 leading-relaxed">
                      {activeTemplate.greetingTemplate
                        .replace(/\{studentName\}/g, "Nguyễn Minh Khang")
                        .replace(/\{studentCode\}/g, "HS001")
                        .replace(/\{className\}/g, activeTemplateTab === "PRIVATE" ? "1:1 Minh Khang" : "Cờ vua Nhập Môn - K01")
                        .replace(/\{month\}/g, "11")
                        .replace(/\{year\}/g, "2026")
                        .replace(/\{totalAmount\}/g, "600.000 đ")}
                    </div>
                  )}

                  <h4 className="font-bold text-blue-800 text-xs">
                    {activeTemplate.titleTemplate.replace(/\{month\}/g, "11").replace(/\{year\}/g, "2026")}
                  </h4>

                  <p className="text-slate-700 leading-relaxed text-[11px]">
                    {activeTemplate.bodyTemplate
                      .replace(/\{studentName\}/g, "Nguyễn Minh Khang")
                      .replace(/\{studentCode\}/g, "HS001")
                      .replace(/\{className\}/g, activeTemplateTab === "PRIVATE" ? "1:1 Minh Khang" : "Cờ vua Nhập Môn - K01")
                      .replace(/\{month\}/g, "11")
                      .replace(/\{year\}/g, "2026")
                      .replace(/\{presentCount\}/g, "4")
                      .replace(/\{totalAmount\}/g, "600.000 đ")
                      .replace(/\{transferContent\}/g, "Nguyễn Minh Khang gửi HP T11")}
                  </p>

                  <div className="rounded bg-blue-50/50 p-2 border border-blue-100 space-y-1 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Số buổi học:</span>
                      <strong className="text-slate-800">4 / 4 buổi</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Tổng học phí:</span>
                      <strong className="text-emerald-700">600.000 VNĐ</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Cú pháp CK:</span>
                      <strong className="font-mono text-orange-600">Nguyễn Minh Khang gửi HP T11</strong>
                    </div>
                  </div>

                  <p className="text-[10px] italic text-slate-500">{activeTemplate.footerNote}</p>

                  <div className="pt-1 text-center">
                    <span className="inline-block rounded bg-emerald-50 text-emerald-800 border border-emerald-100 px-2 py-0.5 text-[10px] font-semibold">
                      [Ảnh thẻ học phí VietQR sẽ được đính kèm tự động]
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Save Bar Button Bottom */}
        <div className="flex items-center justify-between rounded bg-white p-3.5 border border-slate-100 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-brand-primary" />
            <span>Thông tin được lưu trữ bảo mật và đồng bộ tức thì trên tài khoản của bạn.</span>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="flex items-center gap-2 rounded bg-brand-primary px-5 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover active:scale-95 transition-colors disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{isSaving ? "Đang Lưu..." : savedSuccess ? "Đã Lưu & Đồng Bộ!" : "Lưu Toàn Bộ Cấu Hình"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
