"""
Zalo Bulk Sender - CLB Cờ vua Kiện Tướng Tương Lai (KTTL)
Gửi Thẻ Báo Học Phí (Dạng ảnh VietQR Napas 24/7) và Tin nhắn Zalo tự động.

Công nghệ: Python, Playwright (Sync API), CustomTkinter (đa luồng).
"""

from __future__ import annotations

import base64
import csv
import hashlib
import html
import json
import os
import queue
import random
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from tkinter import filedialog, messagebox

import customtkinter as ctk
from PIL import Image
from playwright.sync_api import Error as PWError
from playwright.sync_api import TimeoutError as PWTimeout
from playwright.sync_api import sync_playwright

# Đường dẫn thư mục làm việc cố định (giúp 1 file exe chạy ở bất kỳ đâu cũng lưu session ổn định)
DATA_DIR = Path.home() / ".kttl_zalo_sender"
DATA_DIR.mkdir(parents=True, exist_ok=True)

PROFILE_DIR = DATA_DIR / "zalo_profile"
CARDS_DIR = DATA_DIR / "cards_output"
LOG_DIR = DATA_DIR / "logs"
CONFIG_FILE = DATA_DIR / "config.json"
SENT_HISTORY_FILE = DATA_DIR / "sent_history.json"
ZALO_URL = "https://chat.zalo.me/"
APP_VERSION = "2.2.4"
DEFAULT_GREETING_TEMPLATE = (
    "CLB Cờ vua Kiện Tướng Tương Lai gửi Quý phụ huynh Thẻ Báo Học Phí tháng {month}/{year} của em {studentName} ({studentCode})."
)


def format_greeting_message(template: str, item: dict) -> str:
    tpl = (template or "").strip() or DEFAULT_GREETING_TEMPLATE
    replacements = {
        "{studentName}": str(item.get("studentName", "")),
        "{studentCode}": str(item.get("studentCode", "")),
        "{month}": str(item.get("month", "")),
        "{year}": str(item.get("year", "")),
        "{totalAmount}": format_money(item.get("totalAmount", 0)),
    }
    for k, v in replacements.items():
        tpl = tpl.replace(k, v)
    return tpl


def load_tool_config() -> dict:
    try:
        if CONFIG_FILE.exists():
            return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def save_tool_config(patch: dict):
    try:
        cfg = load_tool_config()
        cfg.update(patch)
        CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def parse_version(v: str) -> tuple[int, ...]:
    nums = []
    for part in str(v or "0").strip().lstrip("vV").split("."):
        try:
            nums.append(int(re.sub(r"\D", "", part) or "0"))
        except Exception:
            nums.append(0)
    return tuple(nums)


def get_student_history_key(item: dict) -> str:
    m = item.get("month", "")
    y = item.get("year", "")
    sid = str(item.get("studentId") or "").strip()
    if sid:
        return f"{y}-{m}:id:{sid}"
    code = str(item.get("studentCode") or "").strip()
    name = str(item.get("studentName") or "").strip().lower()
    return f"{y}-{m}:name:{code}_{name}"


def load_sent_history() -> dict:
    try:
        if SENT_HISTORY_FILE.exists():
            return json.loads(SENT_HISTORY_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def is_student_sent_in_month(item: dict, history: dict | None = None) -> bool:
    if item.get("zaloSentAt"):
        return True
    hist = history if history is not None else load_sent_history()
    return get_student_history_key(item) in hist


def record_student_sent(item: dict):
    try:
        hist = load_sent_history()
        hist[get_student_history_key(item)] = datetime.now().isoformat()
        SENT_HISTORY_FILE.write_text(json.dumps(hist, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def notify_web_mark_sent(item: dict, log_cb=None):
    server_url = str(load_tool_config().get("serverUrl") or "").strip().rstrip("/")
    sid = str(item.get("studentId") or "").strip()
    if not server_url or not sid:
        return
    try:
        payload = json.dumps({
            "action": "mark_sent",
            "studentId": sid,
            "month": item.get("month"),
            "year": item.get("year"),
        }).encode("utf-8")
        req = urllib.request.Request(
            f"{server_url}/api/coach/send-zalo-parents",
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "KTTL-Zalo-Sender"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            res_data = json.loads(resp.read().decode("utf-8"))
            if res_data.get("success") and log_cb:
                log_cb(f"↳ Đã đồng bộ trạng thái 'Đã gửi' cho {item.get('studentName')} lên Web.", "ok")
    except Exception as e:
        if log_cb:
            log_cb(f"↳ Chưa đồng bộ trạng thái lên Web được ({e}).", "warn")


def notify_web_mark_failed(item: dict, reason: str, log_cb=None):
    server_url = str(load_tool_config().get("serverUrl") or "").strip().rstrip("/")
    sid = str(item.get("studentId") or "").strip()
    if not server_url or not sid:
        return
    try:
        payload = json.dumps({
            "action": "mark_failed",
            "studentId": sid,
            "month": item.get("month"),
            "year": item.get("year"),
            "reason": str(reason or "").strip() or "Tài khoản Zalo không cho phép tìm kiếm / Không tìm thấy SĐT",
        }).encode("utf-8")
        req = urllib.request.Request(
            f"{server_url}/api/coach/send-zalo-parents",
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "KTTL-Zalo-Sender"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            res_data = json.loads(resp.read().decode("utf-8"))
            if res_data.get("success") and log_cb:
                log_cb(f"↳ Đã báo lỗi lên Web cho {item.get('studentName')} để HLV gửi thủ công.", "warn")
    except Exception as e:
        if log_cb:
            log_cb(f"↳ Chưa báo lỗi lên Web được ({e}).", "warn")

SEL_SEARCH = "input#contact-search-input"
SEL_FRIEND = "div[id^='friend-item-']"
SEL_INPUT = "div#richInput"
MAX_CONSECUTIVE_ERRORS = 3

# ----------------------------------------------------------------------------
# Đăng ký Windows Custom URL Protocol (kttl-zalo://)
# ----------------------------------------------------------------------------
def register_windows_protocol():
    """Đăng ký protocol kttl-zalo:// vào Windows Registry để Web có thể mở tool 1-click."""
    if sys.platform != "win32":
        return
    try:
        import winreg

        exe_path = sys.executable if getattr(sys, "frozen", False) else sys.executable
        script_arg = f' "{Path(__file__).resolve()}"' if not getattr(sys, "frozen", False) else ""
        cmd = f'"{exe_path}"{script_arg} "%1"'

        key_path = r"Software\Classes\kttl-zalo"
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as key:
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, "URL:KTTL Zalo Sender Protocol")
            winreg.SetValueEx(key, "URL Protocol", 0, winreg.REG_SZ, "")
            with winreg.CreateKey(key, r"shell\open\command") as cmd_key:
                winreg.SetValueEx(cmd_key, "", 0, winreg.REG_SZ, cmd)
    except Exception:
        pass


def copy_image_to_windows_clipboard(image_path: Path | str) -> bool:
    """Đưa file ảnh vào Windows System Clipboard dưới định dạng CF_DIB (DIB) để paste trực tiếp vào Zalo."""
    if sys.platform != "win32":
        return False
    try:
        import io
        import ctypes
        from PIL import Image

        image = Image.open(str(image_path))
        output = io.BytesIO()
        image.convert("RGB").save(output, "BMP")
        data = output.getvalue()[14:]  # Bỏ 14 byte BMP header để thành định dạng DIB tiêu chuẩn
        output.close()

        kernel32 = ctypes.windll.kernel32
        user32 = ctypes.windll.user32

        kernel32.GlobalAlloc.restype = ctypes.c_void_p
        kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
        kernel32.GlobalLock.restype = ctypes.c_void_p
        kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
        kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
        user32.OpenClipboard.argtypes = [ctypes.c_void_p]
        user32.SetClipboardData.restype = ctypes.c_void_p
        user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]

        if not user32.OpenClipboard(None):
            return False
        try:
            user32.EmptyClipboard()
            hMem = kernel32.GlobalAlloc(0x0042, len(data))  # GMEM_MOVEABLE | GMEM_ZEROINIT
            if not hMem:
                return False
            pMem = kernel32.GlobalLock(hMem)
            if not pMem:
                return False
            ctypes.memmove(pMem, data, len(data))
            kernel32.GlobalUnlock(hMem)
            res = user32.SetClipboardData(8, hMem)  # CF_DIB = 8
            return bool(res)
        finally:
            user32.CloseClipboard()
    except Exception:
        return False


# ----------------------------------------------------------------------------
# Xử lý SĐT & Spintax
# ----------------------------------------------------------------------------
PHONE_FIND_RE = re.compile(r"(?<!\d)(?:\+?84|0084|0)?[ .\-]?[35789](?:[ .\-]?\d){8}(?!\d)")
PHONE_NORMAL_RE = re.compile(r"^(?:84|0084|0)?([35789]\d{8})$")
SPIN_RE = re.compile(r"\{([^{}]*)\}")


def normalize_phone(raw: str) -> str | None:
    if not raw:
        return None
    m = PHONE_NORMAL_RE.match(re.sub(r"\D", "", str(raw)))
    return "0" + m.group(1) if m else None


def has_valid_phone(item: dict) -> bool:
    """Kiểm tra học viên đã có SĐT phụ huynh hợp lệ để gửi tự động chưa."""
    clean = re.sub(r"\D", "", str(item.get("cleanParentPhone") or ""))
    if len(clean) >= 9 and normalize_phone(clean):
        return True
    return normalize_phone(item.get("parentPhone", "")) is not None


def spin(text: str) -> str:
    while True:
        new = SPIN_RE.sub(lambda m: random.choice(m.group(1).split("|")), text)
        if new == text:
            return new
        text = new


def format_money(val: int | float | None) -> str:
    if val is None:
        return "0 đ"
    return f"{int(val):,}".replace(",", ".") + " đ"


def get_card_image_path(item: dict) -> Path:
    """Tạo đường dẫn ảnh thẻ kèm mã hash nội dung để tự động render lại nếu học phí hoặc danh sách lớp thay đổi."""
    code = item.get("studentCode", "HS")
    month = item.get("month", datetime.now().month)
    year = item.get("year", datetime.now().year)
    clean_name = re.sub(r"[^\w\d_-]", "_", item.get("studentName", ""))
    payload_key = json.dumps(
        {
            "c": code,
            "n": item.get("studentName", ""),
            "m": month,
            "y": year,
            "t": item.get("totalAmount", 0),
            "p": item.get("presentCount", 0),
            "d": item.get("presentDates", []),
            "cl": item.get("classList", []),
            "sr": item.get("surcharges", []),
            "co": item.get("customOrganizationName", ""),
            "ct": item.get("customTitle", ""),
            "ci": item.get("customIntro", ""),
            "cf": item.get("customFooterNote", ""),
            "tt": item.get("templateType", ""),
            "tc": item.get("transferContent", ""),
            "qr": item.get("vietQrUrl", ""),
        },
        sort_keys=True,
        ensure_ascii=False,
    )
    digest = hashlib.md5(payload_key.encode("utf-8")).hexdigest()[:8]
    return CARDS_DIR / f"{code}_{clean_name}_T{month}_{year}_{digest}.png"


# ----------------------------------------------------------------------------
# Mẫu HTML Thẻ Báo Học Phí (Chuẩn 100% Hệ Thống KTTL - Hỗ trợ nhiều lớp & phụ phí)
# ----------------------------------------------------------------------------
def build_invoice_html(data: dict) -> str:
    student_name = data.get("studentName", "Học viên")
    student_code = data.get("studentCode", "HS")
    template_type = str(data.get("templateType") or "").upper()
    is_private = bool(data.get("isPrivateClass")) or template_type == "PRIVATE"
    custom_org = str(data.get("customOrganizationName") or "").strip()
    custom_title = str(data.get("customTitle") or "").strip()
    custom_intro = str(data.get("customIntro") or "").strip()
    custom_footer = str(data.get("customFooterNote") or "").strip()
    month = data.get("month", datetime.now().month)
    year = data.get("year", datetime.now().year)

    default_org = "Lớp Cờ vua riêng của HLV" if is_private else "CLB Cờ vua Kiện Tướng Tương Lai"
    org_name = custom_org or default_org
    default_title = (
        f"THÔNG BÁO HỌC PHÍ THÁNG {month}/{year}"
        if is_private
        else f"[KTTL] THÔNG BÁO HỌC PHÍ THÁNG {month}/{year}"
    )
    rendered_title = custom_title or default_title

    # Lọc bỏ hoàn toàn các lớp 0 buổi khỏi phiếu thu
    raw_class_list = data.get("classList") or []
    active_classes = [c for c in raw_class_list if (c.get("presentCount") or 0) > 0]
    has_multiple_classes = len(active_classes) > 1

    if len(active_classes) == 1:
        single_cls = active_classes[0]
        class_name = single_cls.get("className") or data.get("className", "Lớp Cờ vua")
        branch_name = (single_cls.get("branchName") or data.get("branchName") or "CLB Kiện Tướng Tương Lai")
        present_count = single_cls.get("presentCount", data.get("presentCount", 0))
        present_dates = single_cls.get("presentDates") or data.get("presentDates") or []
        fee_per_session_raw = single_cls.get("feePerSession", data.get("feePerSession", 0))
    else:
        class_name = data.get("className", "Lớp Cờ vua")
        branch_name = data.get("branchName", "CLB Kiện Tướng Tương Lai")
        present_count = data.get("presentCount", 0)
        present_dates = data.get("presentDates") or []
        fee_per_session_raw = data.get("feePerSession", 0)

    branch_name = str(branch_name).replace("Lớp riêng của HLV (Dạy kèm / Gia sư / Online)", "Lớp riêng của HLV").strip()
    dates_str = ", ".join(present_dates) if present_dates else "Chưa có buổi học"
    fee_per_session = format_money(fee_per_session_raw)

    surcharges = [s for s in (data.get("surcharges") or []) if (s.get("amount") or 0) > 0]
    surcharge_amount_raw = data.get("surchargeAmount")
    if surcharge_amount_raw is None:
        surcharge_amount_raw = sum(float(s.get("amount") or 0) for s in surcharges)
    tuition_amount_raw = data.get("tuitionAmount")
    if tuition_amount_raw is None:
        tuition_amount_raw = max(0.0, float(data.get("totalAmount") or 0) - float(surcharge_amount_raw or 0))

    total_amount = format_money(data.get("totalAmount", 0))
    tuition_amount = format_money(tuition_amount_raw)
    bank_name = data.get("bankName", "Ngân hàng TMCP Quân Đội (MBBank)")
    bank_account = data.get("bankAccount", "0987654321")
    account_holder = data.get("accountHolder", "CLB CO VUA KIEN TUONG TUONG LAI")
    transfer_content = data.get("transferContent", f"HP {student_code} T{month}")

    viet_qr_url = data.get("vietQrUrl")
    if not viet_qr_url:
        memo = urllib.parse.quote(transfer_content.strip())
        acc_holder = urllib.parse.quote(account_holder.strip())
        viet_qr_url = f"https://img.vietqr.io/image/MB-0987654321-compact2.png?amount={int(data.get('totalAmount', 0))}&addInfo={memo}&accountName={acc_holder}"

    # Render phần chi tiết lớp học (1 lớp vs nhiều lớp)
    if has_multiple_classes:
        class_boxes = []
        for idx, cls_item in enumerate(active_classes, 1):
            c_name = html.escape(str(cls_item.get("className", "Lớp học")))
            b_name = str(cls_item.get("branchName") or "").replace("Lớp riêng của HLV (Dạy kèm / Gia sư / Online)", "Lớp riêng của HLV").strip()
            c_title = f"{idx}. {c_name}" + (f" ({html.escape(b_name)})" if b_name else "")
            c_present = int(cls_item.get("presentCount") or 0)
            c_fee = format_money(cls_item.get("feePerSession", 0))
            c_total = format_money(cls_item.get("totalAmount", 0))
            c_dates = cls_item.get("presentDates") or []
            dates_html = f'<span class="class-dates">Ngày: {html.escape(", ".join(c_dates))}</span>' if c_dates else ""
            class_boxes.append(f"""
            <div class="class-card">
              <div class="class-card-top">
                <span class="class-card-name">{c_title}</span>
                <span class="class-card-amount">{c_total}</span>
              </div>
              <div class="class-card-sub">
                <span>{c_present} buổi &times; {c_fee}/b</span>
                {dates_html}
              </div>
            </div>""")
        total_sessions_sum = sum(int(c.get("presentCount") or 0) for c in active_classes)
        class_details_html = f"""
        <div class="multi-class-section">
          <div class="section-heading">Chi tiết các lớp học ({len(active_classes)} lớp):</div>
          {"".join(class_boxes)}
        </div>
        <div class="row">
          <span class="label">Tổng số buổi học:</span>
          <span class="value">{total_sessions_sum} buổi</span>
        </div>"""
    else:
        class_display = f"{html.escape(str(class_name))} &ndash; {html.escape(branch_name)}" if branch_name else html.escape(str(class_name))
        class_details_html = f"""
        <div class="row">
          <span class="label">Lớp học:</span>
          <span class="value">{class_display}</span>
        </div>
        <div class="row">
          <span class="label">Số buổi thực học:</span>
          <span class="value">{present_count} buổi</span>
        </div>
        <div class="row">
          <span class="label">Các ngày có mặt:</span>
          <span class="value">{html.escape(dates_str)}</span>
        </div>
        <div class="row">
          <span class="label">Đơn giá:</span>
          <span class="value">{fee_per_session}/buổi</span>
        </div>"""

    # Render phần phụ phí (nếu có)
    surcharge_html = ""
    if surcharges:
        surcharge_rows = []
        for sr in surcharges:
            sr_title = html.escape(str(sr.get("title") or "Phụ phí khác"))
            sr_date = str(sr.get("date") or "").strip()
            sr_date_str = ""
            if sr_date:
                try:
                    dt = datetime.fromisoformat(sr_date[:10])
                    sr_date_str = f" ({dt.day}/{dt.month})"
                except Exception:
                    sr_date_str = f" ({html.escape(sr_date)})"
            sr_amt = format_money(sr.get("amount", 0))
            surcharge_rows.append(f"""
            <div class="surcharge-row">
              <span class="surcharge-name">&bull; {sr_title}{sr_date_str}</span>
              <span class="surcharge-amt">+{sr_amt}</span>
            </div>""")
        surcharge_html = f"""
        <div class="row">
          <span class="label">Tiền học phí:</span>
          <span class="value">{tuition_amount}</span>
        </div>
        <div class="surcharge-box">
          <div class="surcharge-title">Chi tiết các khoản phụ phí ({len(surcharges)} khoản):</div>
          {"".join(surcharge_rows)}
        </div>"""

    if custom_intro:
        intro_clean = (
            custom_intro
            .replace("{studentName}", str(student_name))
            .replace("{studentCode}", str(student_code))
            .replace("{month}", str(month))
            .replace("{year}", str(year))
            .replace("{className}", str(class_name))
            .replace("{totalAmount}", str(total_amount))
        )
        intro_html = html.escape(intro_clean).replace("\n", "<br>")
    else:
        intro_html = (
            f"Kính gửi phụ huynh em <strong>{html.escape(str(student_name))}</strong>, "
            f"{html.escape(org_name)} xin gửi bảng tổng kết học phí tháng {month}/{year} "
            f"theo nguyên tắc <em>Thực học - Thực trả</em>."
        )

    extra_footer_html = (
        f'<p class="qr-footer-note" style="margin-top:6px;color:#0f172a;font-weight:600;">{html.escape(custom_footer).replace(chr(10), "<br>")}</p>'
        if custom_footer
        else ""
    )

    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <title>Phiếu Báo Học Phí - {student_name}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f1f5f9;
      display: flex;
      justify-content: center;
      align-items: center;
      padding: 24px;
      color: #1e293b;
      -webkit-font-smoothing: antialiased;
    }}
    .invoice-card {{
      width: 650px;
      background: #ffffff;
      border-radius: 28px;
      box-shadow: 0 12px 40px -5px rgba(0, 0, 0, 0.1), 0 0 0 1px rgba(15, 23, 42, 0.08);
      overflow: hidden;
      position: relative;
    }}
    .brand-stamp {{
      position: absolute;
      top: 26px;
      right: 28px;
      display: flex;
      align-items: center;
    }}
    .brand-logo {{
      width: 44px;
      height: 44px;
      border-radius: 50%;
      background: #059669;
      color: white;
      font-size: 20px;
      font-weight: 900;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 3px 8px rgba(5, 150, 105, 0.35);
    }}
    .card-header {{
      padding: 30px 32px 20px 32px;
      border-bottom: 1px solid #f1f5f9;
    }}
    .badge-month {{
      display: inline-block;
      background: #ecfdf5;
      color: #059669;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.5px;
      padding: 5px 12px;
      border-radius: 10px;
      text-transform: uppercase;
    }}
    .org-subtitle {{
      margin-top: 8px;
      font-size: 13px;
      font-weight: 700;
      color: #059669;
      letter-spacing: 0.2px;
    }}
    .title {{
      margin-top: 10px;
      font-size: 21px;
      font-weight: 800;
      color: #0f172a;
      line-height: 1.35;
    }}
    .intro {{
      margin-top: 10px;
      font-size: 15px;
      color: #475569;
      line-height: 1.6;
    }}
    .details-table {{
      padding: 20px 32px;
    }}
    .row {{
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding: 11px 0;
      border-bottom: 1px solid #f8fafc;
      font-size: 15px;
    }}
    .row:last-child {{ border-bottom: none; }}
    .label {{
      color: #64748b;
      font-weight: 500;
      width: 38%;
      flex-shrink: 0;
    }}
    .value {{
      color: #0f172a;
      font-weight: 700;
      text-align: right;
      width: 62%;
      line-height: 1.45;
    }}
    .row-highlight {{
      background: #ecfdf5;
      border: 1px solid #a7f3d0;
      border-radius: 14px;
      padding: 15px 18px;
      margin: 10px 0;
      align-items: center;
    }}
    .row-highlight .label {{
      color: #047857;
      font-weight: 700;
      font-size: 16px;
    }}
    .row-highlight .value {{
      color: #059669;
      font-size: 24px;
      font-weight: 900;
    }}
    .syntax-highlight {{
      color: #ea580c;
      font-family: monospace;
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 0.5px;
    }}
    .multi-class-section {{
      padding: 10px 0 4px 0;
    }}
    .section-heading {{
      font-size: 14px;
      font-weight: 700;
      color: #334155;
      margin-bottom: 8px;
    }}
    .class-card {{
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 10px 14px;
      margin-bottom: 8px;
    }}
    .class-card-top {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
    }}
    .class-card-name {{
      font-size: 14px;
      font-weight: 700;
      color: #0f172a;
    }}
    .class-card-amount {{
      font-size: 14px;
      font-weight: 800;
      color: #059669;
      flex-shrink: 0;
    }}
    .class-card-sub {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 4px;
      font-size: 12.5px;
      color: #64748b;
    }}
    .class-dates {{
      color: #94a3b8;
    }}
    .surcharge-box {{
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 12px;
      padding: 10px 14px;
      margin: 8px 0;
    }}
    .surcharge-title {{
      font-size: 13px;
      font-weight: 700;
      color: #92400e;
      margin-bottom: 6px;
    }}
    .surcharge-row {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
      padding: 2px 0;
      color: #78350f;
    }}
    .surcharge-amt {{
      font-weight: 700;
      color: #d97706;
    }}
    .qr-container {{
      margin: 10px 32px 24px 32px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 20px;
      padding: 22px;
      text-align: center;
    }}
    .qr-title {{
      font-size: 14.5px;
      font-weight: 700;
      color: #334155;
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }}
    .qr-box {{
      width: 250px;
      height: 250px;
      margin: 0 auto;
      background: #ffffff;
      border-radius: 18px;
      padding: 12px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.06);
      border: 1px solid #cbd5e1;
      display: flex;
      align-items: center;
      justify-content: center;
    }}
    .qr-box img {{
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      border-radius: 10px;
    }}
    .qr-footer-note {{
      margin-top: 12px;
      font-size: 13px;
      color: #64748b;
      font-style: italic;
      line-height: 1.45;
    }}
    .card-footer-cta {{
      margin: 0 32px 32px 32px;
      background: linear-gradient(135deg, #059669 0%, #10b981 100%);
      color: #ffffff;
      font-size: 15px;
      font-weight: 800;
      text-align: center;
      padding: 14px;
      border-radius: 14px;
      box-shadow: 0 4px 14px rgba(16, 185, 129, 0.28);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }}
  </style>
</head>
<body>
  <div class="invoice-card" id="invoiceCard">
    <div class="brand-stamp">
      <div class="brand-logo">♔</div>
    </div>
    <div class="card-header">
      <span class="badge-month">HỌC PHÍ THÁNG {month}/{year}</span>
      <div class="org-subtitle">{html.escape(org_name)}</div>
      <h1 class="title">{html.escape(rendered_title)}</h1>
      <p class="intro">
        {intro_html}
      </p>
    </div>
    <div class="details-table">
      <div class="row">
        <span class="label">Học viên:</span>
        <span class="value">{html.escape(str(student_name))}</span>
      </div>
      {class_details_html}
      {surcharge_html}
      <div class="row row-highlight">
        <span class="label">Tổng tiền phải nộp:</span>
        <span class="value">{total_amount}</span>
      </div>
      <div class="row">
        <span class="label">Ngân hàng:</span>
        <span class="value">{html.escape(str(bank_name))} &ndash; {html.escape(str(bank_account))}</span>
      </div>
      <div class="row">
        <span class="label">Cú pháp CK:</span>
        <span class="value syntax-highlight">{html.escape(str(transfer_content))}</span>
      </div>
    </div>
    <div class="qr-container">
      <div class="qr-title">
        <span>⚡ Mã VietQR thanh toán Napas 247</span>
      </div>
      <div class="qr-box">
        <img src="{viet_qr_url}" alt="VietQR" id="qrImg">
      </div>
      <p class="qr-footer-note">Quét mã QR bằng App Ngân Hàng bất kỳ để chuyển khoản tự động chính xác.</p>
      {extra_footer_html}
    </div>
    <div class="card-footer-cta">
      <span>📱 Quét mã QR bằng App Ngân Hàng để đóng học phí</span>
    </div>
  </div>
</body>
</html>
"""


@dataclass
class SendConfig:
    delay_min: float = 3.0
    delay_max: float = 6.0
    batch_size: int = 35
    batch_pause: float = 30.0
    search_timeout: float = 6.0
    send_greeting_text: bool = True
    greeting_template: str = DEFAULT_GREETING_TEMPLATE


# ----------------------------------------------------------------------------
# Worker Playwright chạy trong thread riêng
# ----------------------------------------------------------------------------
class ZaloWorker(threading.Thread):
    def __init__(self, emit):
        super().__init__(daemon=True)
        self.emit = emit
        self.cmds: queue.Queue = queue.Queue()
        self.stop_event = threading.Event()
        self.pause_event = threading.Event()
        self.pw = None
        self.ctx = None
        self.page = None
        self._ctx_closed = True

    def submit(self, cmd: str, **kw):
        self.cmds.put((cmd, kw))

    def log(self, text: str, level: str = "info"):
        self.emit("log", (level, text))

    def run(self):
        try:
            with sync_playwright() as pw:
                self.pw = pw
                while True:
                    cmd, kw = self.cmds.get()
                    if cmd == "quit":
                        break
                    self.emit("busy", cmd)
                    try:
                        if cmd == "open":
                            self._ensure_logged_in()
                        elif cmd == "render_card":
                            self._render_single_card(**kw)
                        elif cmd == "export_cards":
                            self._export_cards_batch(**kw)
                        elif cmd == "send_cards":
                            self._send_cards_batch(**kw)
                        elif cmd == "send_text":
                            self._send_text_batch(**kw)
                    except Exception as e:
                        self.log(f"Lỗi nghiêm trọng trong tiến trình ({cmd}): {e}", "error")
                        if cmd in ("send_cards", "send_text"):
                            self.emit(
                                "done",
                                {
                                    "counts": {"OK": 0, "NOT_FOUND": 0, "ERROR": 0, "NO_PHONE": 0},
                                    "total": len(kw.get("items") or kw.get("phones") or []),
                                    "processed": 0,
                                    "stopped": False,
                                    "incomplete": True,
                                    "abort_reason": f"Tiến trình bị gián đoạn bất ngờ: {e}",
                                    "failed_list": [],
                                    "unprocessed_list": [],
                                    "log": "",
                                },
                            )
                    finally:
                        self.emit("idle", None)
                self._close()
        except Exception as e:
            self.emit("log", ("error", f"Không khởi động được Playwright: {e}"))

    def _launch(self):
        PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        args = ["--disable-blink-features=AutomationControlled", "--window-size=1280,860"]
        last_err = None
        for channel in ("chrome", "msedge", None):
            try:
                kw = dict(
                    user_data_dir=str(PROFILE_DIR),
                    headless=False,
                    args=args,
                    no_viewport=True,
                    ignore_default_args=["--enable-automation"],
                    permissions=["clipboard-read", "clipboard-write"],
                )
                if channel:
                    kw["channel"] = channel
                ctx = self.pw.chromium.launch_persistent_context(**kw)
                try:
                    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin="https://chat.zalo.me")
                except Exception:
                    pass
                self.log(f"Đã mở trình duyệt: {channel or 'Chromium'}")
                return ctx
            except PWError as e:
                last_err = e
        raise RuntimeError(f"Không mở được trình duyệt: {last_err}")

    def _alive(self) -> bool:
        if self.ctx is None or self._ctx_closed or self.page is None:
            return False
        try:
            return not self.page.is_closed()
        except PWError:
            return False

    def _ensure_page(self):
        if self._alive():
            return
        self._close()
        self.ctx = self._launch()
        self._ctx_closed = False
        self.ctx.on("close", lambda _: self._on_ctx_close())
        self.page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        self.page.goto(ZALO_URL, wait_until="domcontentloaded", timeout=60000)

    def _on_ctx_close(self):
        self._ctx_closed = True
        self.emit("login", False)

    def _close(self):
        if self.ctx is not None and not self._ctx_closed:
            try:
                self.ctx.close()
            except PWError:
                pass
        self.ctx = None
        self.page = None
        self._ctx_closed = True

    def _ensure_logged_in(self, timeout: float = 300) -> bool:
        self._ensure_page()
        page = self.page
        if "chat.zalo.me" not in page.url:
            page.goto(ZALO_URL, wait_until="domcontentloaded", timeout=60000)
        self.emit("status", "Đang kiểm tra đăng nhập Zalo...")
        start = time.time()
        hinted = False
        while time.time() - start < timeout:
            if self.stop_event.is_set():
                return False
            try:
                if page.locator(SEL_SEARCH).first.is_visible():
                    self.emit("login", True)
                    self.emit("status", "Đã đăng nhập Zalo")
                    self.log("Đã kết nối Zalo Web thành công!", "ok")
                    return True
            except PWError:
                pass
            if not hinted and time.time() - start > 4:
                hinted = True
                self.log("Chưa đăng nhập: mở app Zalo trên điện thoại -> Quét mã QR trên trình duyệt.", "warn")
                self.emit("status", "Đang chờ quét mã QR...")
            page.wait_for_timeout(1000)
        self.log("Hết thời gian chờ đăng nhập.", "error")
        self.emit("status", "Chưa đăng nhập")
        return False

    def _checkpoint(self) -> bool:
        while self.pause_event.is_set() and not self.stop_event.is_set():
            self.stop_event.wait(0.2)
        return not self.stop_event.is_set()

    def _sleep(self, seconds: float) -> bool:
        end = time.time() + seconds
        while True:
            if self.stop_event.is_set():
                return False
            if self.pause_event.is_set():
                end += 0.2
            rem = end - time.time()
            if rem <= 0:
                return True
            self.stop_event.wait(min(0.2, rem))

    # --- RENDER ẢNH THẺ HỌC PHÍ ---
    def render_card_image(self, item: dict) -> Path:
        CARDS_DIR.mkdir(parents=True, exist_ok=True)
        out_path = get_card_image_path(item)

        # Nếu đã có ảnh đúng mã hash nội dung và độ phân giải cao (>= 1200px width), tái sử dụng
        if out_path.exists():
            try:
                with Image.open(out_path) as im:
                    if im.width >= 1200:
                        return out_path
            except Exception:
                pass

        html_code = build_invoice_html(item)
        render_ctx = None
        render_page = None
        temp_browser = None
        try:
            # Tạo trang render với device_scale_factor=2 để ảnh sắc nét chuẩn Retina (1300px), không bị vỡ trên điện thoại
            for ch in ("msedge", "chrome", None):
                try:
                    temp_browser = self.pw.chromium.launch(headless=True, channel=ch)
                    render_ctx = temp_browser.new_context(device_scale_factor=2)
                    render_page = render_ctx.new_page()
                    break
                except Exception:
                    continue

            if render_page is None:
                # Fallback dùng context hiện tại nếu không mở được browser phụ
                render_page = self.ctx.new_page()

            render_page.set_viewport_size({"width": 800, "height": 1400})
            render_page.set_content(html_code, wait_until="load", timeout=15000)
            render_page.wait_for_timeout(1200)  # Chờ font Google Fonts và ảnh QR load hoàn tất
            card = render_page.locator("#invoiceCard")
            card.wait_for(state="visible", timeout=8000)
            card.screenshot(path=str(out_path))
        finally:
            if render_page:
                try:
                    render_page.close()
                except Exception:
                    pass
            if render_ctx:
                try:
                    render_ctx.close()
                except Exception:
                    pass
            if temp_browser:
                try:
                    temp_browser.close()
                except Exception:
                    pass
        return out_path

    def _render_single_card(self, item: dict):
        try:
            path = self.render_card_image(item)
            self.emit("card_rendered", {"studentCode": item.get("studentCode"), "path": str(path)})
        except Exception as e:
            self.log(f"Lỗi tạo ảnh cho {item.get('studentName')}: {e}", "error")

    def _export_cards_batch(self, items: list[dict], dest_dir: str):
        dest = Path(dest_dir)
        dest.mkdir(parents=True, exist_ok=True)
        total = len(items)
        saved_paths: list[str] = []
        for idx, item in enumerate(items, 1):
            if self.stop_event.is_set():
                break
            name = item.get("studentName", "HocVien")
            code = item.get("studentCode", "HS")
            month = item.get("month", datetime.now().month)
            year = item.get("year", datetime.now().year)
            self.emit("status", f"[{idx}/{total}] Đang tạo ảnh tải xuống cho {name}...")
            try:
                src_path = self.render_card_image(item)
                clean_name = re.sub(r"[^\w\d_-]", "_", name)
                out_file = dest / f"{code}_{clean_name}_T{month}_{year}.png"
                shutil.copy2(src_path, out_file)
                saved_paths.append(str(out_file))
                self.emit("card_rendered", {"studentCode": code, "path": str(src_path)})
            except Exception as e:
                self.log(f"Lỗi xuất ảnh {name}: {e}", "error")
        self.emit("cards_exported", {"count": len(saved_paths), "dest_dir": str(dest)})

    # --- TÌM KIẾM VÀ MỞ CHAT VỚI SĐT (ĐA TẦNG, AN TOÀN TUYỆT ĐỐI) ---
    def _open_chat_by_phone(self, phone: str, timeout: float = 8.0) -> bool:
        """
        Tìm kiếm và mở khung chat với số điện thoại trên Zalo Web.
        Chỉ mở khi tìm thấy đúng bạn bè / danh bạ liên quan đến SĐT.
        TUYỆT ĐỐI KHÔNG BAO GIỜ fallback vào hội thoại ghim ở sidebar!
        """
        page = self.page
        self._last_open_chat_error = "Không tìm thấy tài khoản Zalo (có thể chặn tìm kiếm SĐT hoặc chưa kết bạn)"
        try:
            # 1. Tìm ô tìm kiếm, xóa sạch kết quả cũ rồi mới điền SĐT mới
            search = page.locator("input#contact-search-input, input[placeholder*='Tìm kiếm']").first
            search.click(timeout=5000)
            search.fill("")
            page.wait_for_timeout(300)
            search.fill(phone)

            # Chờ linh hoạt tối đa `timeout` giây (tối thiểu 4.5s) để tránh bỏ sót khi mạng Zalo phản hồi chậm
            found = False
            deadline = time.time() + max(float(timeout or 6.0), 4.5)
            started_at = time.time()

            while time.time() < deadline:
                if self.stop_event.is_set():
                    return False

                # 2. Kiểm tra kết quả bạn bè / tài khoản Zalo trong dropdown tìm kiếm
                friend_items = page.locator("div[id^='friend-item-']")
                if friend_items.count() > 0 and friend_items.first.is_visible():
                    friend_items.first.click()
                    found = True
                    page.wait_for_timeout(900)
                    break

                phone_items = page.locator(f".search-list div:has-text('{phone}')")
                if phone_items.count() > 0 and phone_items.first.is_visible():
                    phone_items.first.click()
                    found = True
                    page.wait_for_timeout(900)
                    break

                # Sau ít nhất 1.5s, kiểm tra nếu Zalo đã báo rõ không tìm thấy / chặn tìm kiếm thì dừng chờ sớm
                if time.time() - started_at >= 1.5:
                    try:
                        no_res = page.locator(".search-list, #search-result, .global-search-no-result").first
                        if no_res.count() > 0 and no_res.is_visible():
                            search_text = no_res.inner_text(timeout=300).lower()
                            if any(kw in search_text for kw in ("chặn tìm kiếm", "không cho phép tìm kiếm", "không cho phép người lạ")):
                                self._last_open_chat_error = "Tài khoản Zalo chặn tìm kiếm qua SĐT"
                                break
                            if any(kw in search_text for kw in ("chưa đăng ký", "không tồn tại")):
                                self._last_open_chat_error = "SĐT chưa đăng ký tài khoản Zalo"
                                break
                            if any(kw in search_text for kw in ("không tìm thấy kết quả", "không có kết quả")):
                                self._last_open_chat_error = "Không tìm thấy tài khoản Zalo (chặn tìm kiếm SĐT hoặc chưa đăng ký)"
                                break
                    except Exception:
                        pass

                page.wait_for_timeout(300)

            # 3. Nếu KHÔNG tìm thấy bất kỳ kết quả nào cho SĐT này:
            if not found:
                try:
                    search_text = page.locator(".search-list, #search-result, .global-search-no-result").first.inner_text(timeout=500).lower()
                    if any(kw in search_text for kw in ("chặn tìm kiếm", "không cho phép tìm kiếm", "không cho phép người lạ")):
                        self._last_open_chat_error = "Tài khoản Zalo chặn tìm kiếm qua SĐT"
                    elif any(kw in search_text for kw in ("chưa đăng ký", "không tồn tại")):
                        self._last_open_chat_error = "SĐT chưa đăng ký tài khoản Zalo"
                except Exception:
                    pass
                search.fill("")
                page.keyboard.press("Escape")
                page.wait_for_timeout(300)
                return False

            # Đóng popup gợi ý tìm kiếm nếu còn nổi lên
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)

            # Kiểm tra nếu tài khoản chặn nhận tin nhắn từ người lạ
            try:
                chat_text = page.locator("article#chatView, div#chatInput").first.inner_text(timeout=500).lower()
                if any(kw in chat_text for kw in ("chặn tin nhắn từ người lạ", "không nhận tin nhắn từ người lạ", "người dùng đã chặn")):
                    self._last_open_chat_error = "Tài khoản Zalo chặn nhận tin nhắn từ người lạ"
                    return False
            except Exception:
                pass

            # Kiểm tra ô nhập tin nhắn richInput của cuộc trò chuyện vừa mở
            chat_input = page.locator("article#chatView div#richInput, div#chatInput div#richInput, div#richInput").first
            try:
                chat_input.wait_for(state="visible", timeout=3500)
                return True
            except Exception:
                pass

            self._last_open_chat_error = "Không mở được khung chat Zalo (tài khoản hạn chế nhắn tin)"
            return False
        except Exception as e:
            self._last_open_chat_error = f"Lỗi mở khung chat Zalo: {str(e).splitlines()[0]}"
            try:
                page.keyboard.press("Escape")
            except Exception:
                pass
            return False

    def _snapshot_chat_state(self) -> dict:
        """Đọc trạng thái hiện tại của khung chat để xác minh chắc chắn ảnh đã thực sự được gửi đi."""
        try:
            return self.page.evaluate(
                """() => {
                    const view = document.querySelector('article#chatView');
                    const input = document.querySelector('#chatInput') || (view ? view.querySelector('#chatInput') : null);
                    const hasView = Boolean(view);
                    let imgCount = 0;
                    let msgCount = 0;
                    if (view) {
                        const imgs = view.querySelectorAll('img');
                        for (const img of imgs) {
                            if (input && input.contains(img)) continue;
                            const r = img.getBoundingClientRect();
                            if (r.width >= 36 && r.height >= 36) imgCount += 1;
                        }
                        msgCount = view.querySelectorAll('[data-id^="div_SentMsg"], .chat-item, .message-item, [class*="card--picture"]').length;
                    }
                    let hasPendingPreview = false;
                    if (input) {
                        const preImgs = input.querySelectorAll('img, [class*="preview"] img, [class*="thumb"] img');
                        for (const p of preImgs) {
                            const r = p.getBoundingClientRect();
                            if (r.width >= 32 && r.height >= 32) {
                                hasPendingPreview = true;
                                break;
                            }
                        }
                    }
                    let hasModal = false;
                    const modalBtns = document.querySelectorAll('.modal-dialog button, .modal-dialog div[role="button"], .modal button, .modal div[role="button"]');
                    for (const btn of modalBtns) {
                        const txt = (btn.innerText || '').trim();
                        if (txt === 'Gửi' || txt.startsWith('Gửi ')) {
                            const r = btn.getBoundingClientRect();
                            if (r.width > 0 && r.height > 0) {
                                hasModal = true;
                                break;
                            }
                        }
                    }
                    return { hasView, imgCount, msgCount, hasPendingPreview, hasModal };
                }"""
            )
        except Exception:
            return {"hasView": False, "imgCount": 0, "msgCount": 0, "hasPendingPreview": False, "hasModal": False}

    def _detect_chat_block_reason(self) -> str:
        """Kiểm tra thông báo chặn nhắn tin / lỗi gửi từ Zalo Web."""
        try:
            txt = self.page.evaluate(
                """() => {
                    const parts = [];
                    for (const sel of ['article#chatView', 'div#chatInput', '.toast', '.zl-toast', '.notification']) {
                        document.querySelectorAll(sel).forEach(el => {
                            const t = (el.innerText || '').trim();
                            if (t) parts.push(t.slice(-600));
                        });
                    }
                    return parts.join('\\n').toLowerCase();
                }"""
            )
            if any(kw in txt for kw in ("chặn tin nhắn từ người lạ", "không nhận tin nhắn từ người lạ")):
                return "Tài khoản Zalo chặn nhận tin nhắn từ người lạ"
            if any(kw in txt for kw in ("người dùng đã chặn", "bị chặn nhắn tin", "không thể gửi tin nhắn cho người này")):
                return "Tài khoản Zalo chặn nhắn tin"
        except Exception:
            pass
        return ""

    # --- GÕ VÀ GỬI TIN NHẮN VĂN BẢN HOÀN CHỈNH ---
    def _type_and_send_message(self, text: str) -> bool:
        """
        Gõ và gửi tin nhắn hoàn chỉnh vào khung chat Zalo Web của người nhận hiện tại.
        Dùng Clipboard Paste để giữ nguyên 100% định dạng, xuống dòng, emoji.
        TUYỆT ĐỐI KHÔNG click vào bất kỳ selector ngoài khung chat (tránh chạm vào hội thoại ghim).
        """
        page = self.page
        try:
            chat_input = page.locator("article#chatView div#richInput, div#chatInput div#richInput, div#richInput").first
            chat_input.wait_for(state="visible", timeout=7000)
            chat_input.click()
            page.wait_for_timeout(300)

            # Xóa text cũ nếu có
            page.keyboard.press("Control+A")
            page.keyboard.press("Backspace")
            page.wait_for_timeout(200)

            # Đưa text vào clipboard của trình duyệt và paste
            pasted = False
            try:
                page.evaluate("text => navigator.clipboard.writeText(text)", text)
                page.wait_for_timeout(100)
                page.keyboard.press("Control+V")
                page.wait_for_timeout(500)
                pasted = True
            except Exception:
                pass

            # Fallback nếu paste chưa có text
            if not pasted or not chat_input.inner_text().strip():
                lines = text.split("\n")
                for idx, line in enumerate(lines):
                    if idx > 0:
                        page.keyboard.press("Shift+Enter")
                        page.wait_for_timeout(150)
                    if line:
                        page.keyboard.insert_text(line)
                        page.wait_for_timeout(100)

            page.wait_for_timeout(500)

            # 1. Nhấn Enter để gửi
            page.keyboard.press("Enter")
            page.wait_for_timeout(600)

            # 2. Nếu tin nhắn vẫn còn trong richInput (do cấu hình Ctrl+Enter)
            if chat_input.inner_text().strip():
                page.keyboard.press("Control+Enter")
                page.wait_for_timeout(600)

            # 3. Nếu vẫn còn text, click nút Gửi ĐƯỢC GIỚI HẠN CHẶT CHẼ TRONG chatInput
            if chat_input.inner_text().strip():
                try:
                    page.evaluate("""() => {
                        const box = document.querySelector('#chatInput') || document.querySelector('article#chatView');
                        if (box) {
                            const btn = box.querySelector('div[data-id="btn_Send"], div[class*="send-btn"], div[class*="btn-send"]');
                            if (btn) btn.click();
                        }
                    }""")
                except Exception:
                    pass
                page.wait_for_timeout(600)

            return True
        except Exception as e:
            self.log(f"Lỗi gửi tin nhắn: {e}", "warn")
            return False

    # --- GỬI ẢNH THẺ VÀO ZALO ---
    def _send_card_to_phone(self, item: dict, img_path: Path, cfg: SendConfig):
        phone = item.get("cleanParentPhone") or normalize_phone(item.get("parentPhone", ""))
        if not phone:
            return "NO_PHONE", "Thiếu SĐT"

        page = self.page
        try:
            # 1. Tìm và mở cuộc trò chuyện
            if not self._open_chat_by_phone(phone, timeout=cfg.search_timeout):
                reason = getattr(
                    self,
                    "_last_open_chat_error",
                    "Không tìm thấy tài khoản Zalo (có thể chặn tìm kiếm SĐT hoặc chưa kết bạn)",
                )
                return "NOT_FOUND", reason

            # 2. Chờ khung chat của người nhận hiện tại sẵn sàng
            chat_input = page.locator("article#chatView div#richInput, div#chatInput div#richInput, div#richInput").first
            chat_input.wait_for(state="visible", timeout=7000)

            # 3. Gửi lời chào nếu được cấu hình (ưu tiên mẫu lời chào riêng theo lớp KTTL / lớp riêng HLV nếu có)
            if cfg.send_greeting_text:
                custom_greeting = str(item.get("customGreeting") or "").strip()
                greeting = (
                    format_greeting_message(custom_greeting, item)
                    if custom_greeting
                    else format_greeting_message(cfg.greeting_template, item)
                )
                if greeting.strip():
                    self._type_and_send_message(greeting)
                    page.wait_for_timeout(900)

            # Chụp trạng thái khung chat TRƯỚC khi upload ảnh để xác minh ảnh thực sự đã gửi đi
            before_state = self._snapshot_chat_state()

            # 4. Upload ảnh thẻ học phí - 100% TRONG article#chatView
            # TUYỆT ĐỐI KHÔNG CLICK VÀO BẤT KỲ SELECTOR NÀO Ở SIDEBAR
            file_uploaded = False

            # Cách 1 (Chuẩn nhất của Zalo Web): Dùng expect_file_chooser trên nút "Gửi hình ảnh"
            try:
                photo_btn = page.locator("article#chatView div[title='Gửi hình ảnh'], article#chatView div[data-translate-title='STR_SEND_PHOTO'], div#chatInput div[title='Gửi hình ảnh'], div[title='Gửi hình ảnh']").first
                if photo_btn.count() and photo_btn.is_visible():
                    with page.expect_file_chooser(timeout=3500) as fc_info:
                        photo_btn.click()
                    file_chooser = fc_info.value
                    file_chooser.set_files(str(img_path))
                    file_uploaded = True
                    page.wait_for_timeout(1500)
            except Exception:
                pass

            # Cách 2: Paste trực tiếp từ clipboard vào richInput của khung chat hiện tại
            if not file_uploaded:
                try:
                    if copy_image_to_windows_clipboard(img_path):
                        chat_input.click()
                        page.wait_for_timeout(300)
                        page.keyboard.press("Control+V")
                        page.wait_for_timeout(1500)
                        snap = self._snapshot_chat_state()
                        if snap["hasModal"] or snap["hasPendingPreview"] or snap["imgCount"] > before_state["imgCount"]:
                            file_uploaded = True
                except Exception as e:
                    self.log(f"Clipboard paste error: {e}", "warn")

            # Cách 3: Gán file trực tiếp vào input[type='file'] nếu có
            if not file_uploaded:
                try:
                    file_inputs = page.locator("article#chatView input[type='file'], div#chatInput input[type='file']")
                    if file_inputs.count():
                        file_inputs.first.set_input_files(str(img_path))
                        file_uploaded = True
                        page.wait_for_timeout(1500)
                except Exception:
                    pass

            if not file_uploaded:
                return "ERROR", "Không thể tải ảnh phiếu thu lên khung chat Zalo (cần gửi thủ công)"

            page.wait_for_timeout(800)

            # 5. Xác nhận gửi ảnh (hỗ trợ cả modal xem trước và gửi trực tiếp trong khung chat)
            def _trigger_send_image():
                clicked_modal = False
                try:
                    modal_send = page.locator(".modal-dialog button:has-text('Gửi'), .modal-dialog div[role='button']:has-text('Gửi'), .modal button:has-text('Gửi'), .modal div[role='button']:has-text('Gửi')").first
                    if modal_send.count() and modal_send.is_visible():
                        modal_send.click()
                        clicked_modal = True
                        page.wait_for_timeout(1000)
                except Exception:
                    pass

                if not clicked_modal:
                    try:
                        # Ưu tiên click nút Gửi trong #chatInput nếu ảnh đang ở khay đính kèm
                        clicked_btn = page.evaluate(
                            """() => {
                                const box = document.querySelector('#chatInput') || document.querySelector('article#chatView');
                                if (!box) return false;
                                const btn = box.querySelector('div[data-id="btn_Send"], div[class*="send-btn"], div[class*="btn-send"]');
                                if (btn) {
                                    const r = btn.getBoundingClientRect();
                                    if (r.width > 0 && r.height > 0) {
                                        btn.click();
                                        return true;
                                    }
                                }
                                return false;
                            }"""
                        )
                        if not clicked_btn:
                            try:
                                chat_input.click(timeout=1500)
                            except Exception:
                                pass
                            page.keyboard.press("Enter")
                    except Exception:
                        page.keyboard.press("Enter")
                    page.wait_for_timeout(1000)

            _trigger_send_image()

            # 6. Xác minh thực tế ảnh đã gửi đi và xuất hiện trong cuộc trò chuyện (tối đa ~3.2s, thử lại 1 lần nếu còn kẹt)
            confirmed = False
            retried = False
            verify_deadline = time.time() + 3.4
            while time.time() < verify_deadline:
                block_reason = self._detect_chat_block_reason()
                if block_reason:
                    try:
                        page.keyboard.press("Escape")
                    except Exception:
                        pass
                    return "NOT_FOUND", block_reason

                after_state = self._snapshot_chat_state()
                sent_appeared = (
                    (after_state["imgCount"] > before_state["imgCount"])
                    or (after_state["msgCount"] > before_state["msgCount"])
                )
                cleared_composer = (not after_state["hasModal"]) and (not after_state["hasPendingPreview"])

                if cleared_composer and (sent_appeared or not before_state["hasView"]):
                    confirmed = True
                    break

                # Nếu sau ~1.5s vẫn chưa gửi xong, thử nhấn gửi lại 1 lần
                if not retried and (verify_deadline - time.time()) < 1.9:
                    retried = True
                    _trigger_send_image()
                    try:
                        page.keyboard.press("Enter")
                    except Exception:
                        pass

                page.wait_for_timeout(400)

            if not confirmed:
                try:
                    page.keyboard.press("Escape")
                except Exception:
                    pass
                return "ERROR", "Chưa xác nhận được ảnh phiếu thu đã gửi trên Zalo (cần kiểm tra/gửi thủ công)"

            return "OK", ""
        except PWTimeout as e:
            return "ERROR", f"Timeout: {str(e).splitlines()[0]}"
        except PWError as e:
            return "ERROR", str(e).splitlines()[0]


    def _send_cards_batch(self, items: list[dict], cfg: SendConfig):
        total = len(items)
        counts = {"OK": 0, "NOT_FOUND": 0, "ERROR": 0, "NO_PHONE": 0}
        failed_list: list[dict] = []
        unprocessed_list: list[dict] = []
        notify_threads: list[threading.Thread] = []

        if not self._ensure_logged_in():
            for it in items:
                unprocessed_list.append({
                    "code": it.get("studentCode", ""),
                    "name": it.get("studentName", ""),
                    "phone": it.get("cleanParentPhone") or normalize_phone(it.get("parentPhone", "")) or "",
                })
            self.emit(
                "done",
                {
                    "counts": counts,
                    "total": total,
                    "processed": 0,
                    "stopped": self.stop_event.is_set(),
                    "incomplete": total > 0,
                    "abort_reason": "Chưa đăng nhập Zalo Web hoặc bị hủy trước khi gửi",
                    "failed_list": failed_list,
                    "unprocessed_list": unprocessed_list,
                    "log": "",
                },
            )
            return

        LOG_DIR.mkdir(parents=True, exist_ok=True)
        log_path = LOG_DIR / f"zalo_the_hoc_phi_{datetime.now():%Y%m%d_%H%M%S}.csv"
        sent_since_break = 0
        consecutive_err = 0
        processed = 0
        abort_reason = ""

        self.log(f"Bắt đầu gửi {total} Thẻ Báo Học Phí. Nhật ký: {log_path.name}", "info")

        with open(log_path, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(["thoi_gian", "ma_hs", "ten_hs", "sdt", "so_tien", "trang_thai", "chi_tiet"])

            for i, item in enumerate(items, 1):
                if not self._checkpoint():
                    abort_reason = "Người dùng đã bấm Dừng giữa chừng"
                    break
                if not self._alive():
                    self.log("Trình duyệt bị đóng, đang mở lại...", "warn")
                    if not self._ensure_logged_in():
                        abort_reason = "Trình duyệt Zalo bị đóng hoặc mất kết nối giữa chừng"
                        break

                name = item.get("studentName", "")
                code = item.get("studentCode", "")
                phone = item.get("cleanParentPhone") or normalize_phone(item.get("parentPhone", "")) or ""
                amount = item.get("totalAmount", 0)

                self.emit("status", f"[{i}/{total}] Đang tạo thẻ & gửi cho em {name} ({phone})...")

                status = "ERROR"
                detail = ""
                try:
                    # A. Chuẩn bị ảnh
                    img_path = self.render_card_image(item)
                    # B. Gửi Zalo
                    status, detail = self._send_card_to_phone(item, img_path, cfg)
                except Exception as item_err:
                    status = "ERROR"
                    detail = f"Lỗi xử lý/gửi thẻ: {item_err}"

                processed += 1
                counts[status] = counts.get(status, 0) + 1
                w.writerow([datetime.now().strftime("%H:%M:%S"), code, name, phone, amount, status, detail])
                f.flush()
                self.emit("result", {"i": i, "total": total, "phone": phone, "name": name, "status": status, "detail": detail})

                if status == "OK":
                    sent_since_break += 1
                    consecutive_err = 0
                    record_student_sent(item)
                    item["zaloSentAt"] = datetime.now().isoformat()
                    self.emit("student_sent_ok", get_student_history_key(item))
                    t = threading.Thread(
                        target=notify_web_mark_sent,
                        args=(item, self.log),
                        daemon=True,
                    )
                    t.start()
                    notify_threads.append(t)
                else:
                    failed_list.append({
                        "code": code,
                        "name": name,
                        "phone": phone,
                        "status": status,
                        "detail": detail,
                    })
                    # Báo ngược lại hệ thống Web khi gửi thất bại (VD: Zalo chặn tìm kiếm SĐT / không tìm thấy / lỗi gửi)
                    t = threading.Thread(
                        target=notify_web_mark_failed,
                        args=(item, detail, self.log),
                        daemon=True,
                    )
                    t.start()
                    notify_threads.append(t)
                    if status == "ERROR":
                        consecutive_err += 1
                        if consecutive_err >= MAX_CONSECUTIVE_ERRORS:
                            consecutive_err = 0
                            self.pause_event.set()
                            self.emit("paused", True)
                            self.log(f"Lỗi {MAX_CONSECUTIVE_ERRORS} lần liên tiếp -> TẠM DỪNG. Kiểm tra cửa sổ Zalo rồi bấm Tiếp tục.", "error")

                if i == total:
                    break

                # C. Nghỉ chống Captcha
                if cfg.batch_size > 0 and sent_since_break >= cfg.batch_size:
                    sent_since_break = 0
                    self.emit("status", f"Đã gửi {cfg.batch_size} thẻ, nghỉ {cfg.batch_pause:.0f}s chống Captcha...")
                    self.log(f"Nghỉ dài {cfg.batch_pause:.0f}s sau {cfg.batch_size} thẻ.", "warn")
                    if not self._sleep(cfg.batch_pause):
                        abort_reason = "Người dùng đã bấm Dừng trong lúc nghỉ chống Captcha"
                        break
                else:
                    d = random.uniform(cfg.delay_min, cfg.delay_max)
                    self.emit("status", f"[{i}/{total}] Nghỉ {d:.1f}s...")
                    if not self._sleep(d):
                        abort_reason = "Người dùng đã bấm Dừng giữa chừng"
                        break

        # Thu thập danh sách các học viên CHƯA ĐƯỢC XỬ LÝ nếu vòng lặp kết thúc sớm
        if processed < total:
            for rem in items[processed:]:
                unprocessed_list.append({
                    "code": rem.get("studentCode", ""),
                    "name": rem.get("studentName", ""),
                    "phone": rem.get("cleanParentPhone") or normalize_phone(rem.get("parentPhone", "")) or "",
                })
            if not abort_reason:
                abort_reason = f"Tiến trình dừng sớm ở {processed}/{total} học viên"

        # Chờ tối đa 3 giây để các request đồng bộ trạng thái về Web hoàn tất
        for t in notify_threads:
            try:
                t.join(timeout=0.4)
            except Exception:
                pass

        stopped = self.stop_event.is_set()
        self.emit(
            "done",
            {
                "counts": counts,
                "total": total,
                "processed": processed,
                "stopped": stopped,
                "incomplete": processed < total,
                "abort_reason": abort_reason,
                "failed_list": failed_list,
                "unprocessed_list": unprocessed_list,
                "log": str(log_path),
            },
        )

    # --- GỬI TIN NHẮN VĂN BẢN THƯỜNG ---
    def _send_text_batch(self, phones: list[str], template: str, cfg: SendConfig):
        total = len(phones)
        counts = {"OK": 0, "NOT_FOUND": 0, "ERROR": 0}
        if not self._ensure_logged_in():
            self.emit(
                "done",
                {
                    "counts": counts,
                    "total": total,
                    "processed": 0,
                    "stopped": self.stop_event.is_set(),
                    "incomplete": total > 0,
                    "abort_reason": "Chưa đăng nhập Zalo Web hoặc bị hủy trước khi gửi",
                    "failed_list": [],
                    "unprocessed_list": [{"code": "", "name": p, "phone": p} for p in phones],
                    "log": "",
                },
            )
            return
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        log_path = LOG_DIR / f"zalo_send_text_{datetime.now():%Y%m%d_%H%M%S}.csv"
        processed = 0
        failed_list: list[dict] = []
        abort_reason = ""

        with open(log_path, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(["thoi_gian", "sdt", "trang_thai", "noi_dung"])
            for i, phone in enumerate(phones, 1):
                if not self._checkpoint():
                    abort_reason = "Người dùng đã bấm Dừng giữa chừng"
                    break
                if not self._alive():
                    if not self._ensure_logged_in():
                        abort_reason = "Trình duyệt Zalo bị đóng hoặc mất kết nối giữa chừng"
                        break
                self.emit("status", f"[{i}/{total}] Đang gửi {phone}...")
                msg = spin(template)
                detail = ""

                try:
                    if not self._open_chat_by_phone(phone, timeout=cfg.search_timeout):
                        status = "NOT_FOUND"
                        detail = getattr(self, "_last_open_chat_error", "Không tìm thấy tài khoản Zalo")
                    else:
                        sent = self._type_and_send_message(msg)
                        status = "OK" if sent else "ERROR"
                        if not sent:
                            detail = "Không gửi được tin nhắn văn bản"
                except Exception as e:
                    status = "ERROR"
                    detail = str(e)

                processed += 1
                counts[status] += 1
                if status != "OK":
                    failed_list.append({"code": "", "name": phone, "phone": phone, "status": status, "detail": detail})
                w.writerow([datetime.now().strftime("%H:%M:%S"), phone, status, msg])
                f.flush()
                self.emit("result", {"i": i, "total": total, "phone": phone, "name": "", "status": status, "detail": detail})

                if i < total:
                    d = random.uniform(cfg.delay_min, cfg.delay_max)
                    if not self._sleep(d):
                        abort_reason = "Người dùng đã bấm Dừng giữa chừng"
                        break

        unprocessed_list = [{"code": "", "name": p, "phone": p} for p in phones[processed:]] if processed < total else []
        self.emit(
            "done",
            {
                "counts": counts,
                "total": total,
                "processed": processed,
                "stopped": self.stop_event.is_set(),
                "incomplete": processed < total,
                "abort_reason": abort_reason,
                "failed_list": failed_list,
                "unprocessed_list": unprocessed_list,
                "log": str(log_path),
            },
        )


# ----------------------------------------------------------------------------
# Giao diện người dùng CustomTkinter
# ----------------------------------------------------------------------------
C_BG = "#0d1117"
C_CARD = "#161b26"
C_BORDER = "#263043"
C_ACCENT = "#0068ff"
C_ACCENT_H = "#1a7dff"
C_OK = "#22c55e"
C_WARN = "#f59e0b"
C_ERR = "#ef4444"
C_MUTED = "#8b98ad"


class App(ctk.CTk):
    def __init__(self, initial_file: str | None = None):
        super().__init__(fg_color=C_BG)
        ctk.set_appearance_mode("dark")
        ctk.set_default_color_theme("blue")
        self.title("Zalo Bulk Sender • CLB Cờ vua Kiện Tướng Tương Lai")
        self.geometry("1380x860")
        self.minsize(1140, 740)

        register_windows_protocol()

        self.ui_q: queue.Queue = queue.Queue()
        self.worker = ZaloWorker(lambda k, p: self.ui_q.put((k, p)))
        self.worker.start()

        self.busy = False
        self.original_invoice_items: list[dict] = []
        self.all_invoice_items: list[dict] = []
        self.invoice_items: list[dict] = []
        self.sendable_items: list[dict] = []
        self.missing_phone_items: list[dict] = []
        self.selected_item: dict | None = None
        self.preview_image_path: Path | None = None
        self.counts = {"OK": 0, "NOT_FOUND": 0, "ERROR": 0, "NO_PHONE": 0}
        self.var_only_pending = ctk.BooleanVar(value=False)
        saved_cfg = load_tool_config()
        self.var_send_greeting = ctk.BooleanVar(value=bool(saved_cfg.get("sendGreeting", True)))
        self._initial_greeting_tpl = str(saved_cfg.get("greetingTemplate") or DEFAULT_GREETING_TEMPLATE)
        self.available_update: dict | None = None

        self.f_title = ctk.CTkFont("Segoe UI", 20, "bold")
        self.f_h = ctk.CTkFont("Segoe UI", 13, "bold")
        self.f_body = ctk.CTkFont("Segoe UI", 12)
        self.f_mono = ctk.CTkFont("Consolas", 12)

        self._build_ui()
        self.after(100, self._poll)
        self.protocol("WM_DELETE_WINDOW", self._on_close)

        # Nếu mở kèm file tham số
        if initial_file:
            self.after(500, lambda: self._load_file(initial_file))
        else:
            # Tự kiểm tra xem có file tải mới từ Downloads không
            self.after(1000, self._auto_check_downloads_silent)

        # Tự kiểm tra phiên bản mới ở nền
        self.after(1800, lambda: self._check_updates_async(silent=True))

    def _build_ui(self):
        self.grid_columnconfigure(0, weight=1)
        self.grid_rowconfigure(1, weight=1)

        # Header Bar
        head = ctk.CTkFrame(self, fg_color="transparent")
        head.grid(row=0, column=0, sticky="ew", padx=18, pady=(12, 6))
        ctk.CTkLabel(head, text="⚡ Zalo Bulk Sender", font=self.f_title, text_color="#e6edf7").pack(side="left")
        ctk.CTkLabel(head, text=f"v{APP_VERSION} • Gửi Thẻ Báo Học Phí Tự Động", font=self.f_body, text_color=C_MUTED).pack(side="left", padx=8)

        self.lbl_login = ctk.CTkLabel(head, text="● Chưa kết nối Zalo", font=self.f_h, text_color=C_MUTED)
        self.lbl_login.pack(side="right")

        self.b_update = ctk.CTkButton(
            head,
            text="🔄 Kiểm tra cập nhật",
            command=self._on_update_button_click,
            fg_color="#1e293b",
            hover_color="#334155",
            height=28,
            corner_radius=8,
            font=self.f_body,
        )
        self.b_update.pack(side="right", padx=12)

        # Tabview Chính
        self.tabs = ctk.CTkTabview(self, fg_color=C_CARD, corner_radius=14, border_width=1, border_color=C_BORDER)
        self.tabs.grid(row=1, column=0, sticky="nsew", padx=18, pady=6)

        tab_invoices = self.tabs.add("🎓 Gửi Thẻ Báo Học Phí (Thẻ Ảnh + VietQR)")
        tab_text = self.tabs.add("💬 Gửi Tin Nhắn Văn Bản (Spintax)")

        self._build_invoices_tab(tab_invoices)
        self._build_text_tab(tab_text)

        # Thanh điều khiển chung & Tiến trình
        ctl = ctk.CTkFrame(self, fg_color=C_CARD, corner_radius=14, border_width=1, border_color=C_BORDER)
        ctl.grid(row=2, column=0, sticky="ew", padx=18, pady=(4, 8))
        ctl.grid_columnconfigure(5, weight=1)

        self.b_login = ctk.CTkButton(ctl, text="🔐 Mở Zalo / Đăng nhập", command=self._open_zalo,
                                     fg_color="#334155", hover_color="#475569", corner_radius=10, height=36, font=self.f_h)
        self.b_login.grid(row=0, column=0, padx=(12, 6), pady=8)

        self.b_start = ctk.CTkButton(ctl, text="🚀 BẮT ĐẦU GỬI", command=self._start_send,
                                     fg_color=C_ACCENT, hover_color=C_ACCENT_H, corner_radius=10, height=36, font=self.f_h, width=150)
        self.b_start.grid(row=0, column=1, padx=6, pady=8)

        self.b_pause = ctk.CTkButton(ctl, text="⏸ Tạm dừng", command=self._toggle_pause,
                                     fg_color="#b45309", hover_color=C_WARN, corner_radius=10, height=36, font=self.f_h, width=110)
        self.b_pause.grid(row=0, column=2, padx=6, pady=8)

        self.b_stop = ctk.CTkButton(ctl, text="⏹ Dừng", command=self._stop_send,
                                    fg_color="#b91c1c", hover_color=C_ERR, corner_radius=10, height=36, font=self.f_h, width=90)
        self.b_stop.grid(row=0, column=3, padx=6, pady=8)

        self.lbl_stats = ctk.CTkLabel(ctl, text="", font=self.f_h, text_color=C_OK)
        self.lbl_stats.grid(row=0, column=4, padx=12, pady=8)

        # Nút mở thư mục Logs & Thẻ ảnh
        btn_box = ctk.CTkFrame(ctl, fg_color="transparent")
        btn_box.grid(row=0, column=5, sticky="e", padx=12)
        ctk.CTkButton(btn_box, text="📁 Thẻ ảnh", command=lambda: os.startfile(CARDS_DIR) if CARDS_DIR.exists() else None,
                      fg_color="#334155", width=80, height=32, corner_radius=8).pack(side="left", padx=4)
        ctk.CTkButton(btn_box, text="📋 Nhật ký", command=lambda: os.startfile(LOG_DIR) if LOG_DIR.exists() else None,
                      fg_color="#334155", width=80, height=32, corner_radius=8).pack(side="left", padx=4)

        # Progress bar
        self.progress = ctk.CTkProgressBar(ctl, height=8, corner_radius=4, progress_color=C_ACCENT)
        self.progress.grid(row=1, column=0, columnspan=6, sticky="ew", padx=12, pady=(0, 2))
        self.progress.set(0)

        self.lbl_status = ctk.CTkLabel(ctl, text="Sẵn sàng", font=self.f_body, text_color=C_MUTED, anchor="w")
        self.lbl_status.grid(row=2, column=0, columnspan=6, sticky="ew", padx=12, pady=(0, 6))

        # Khung Nhật ký nhanh (Collapsible log)
        log_frame = ctk.CTkFrame(self, fg_color=C_CARD, corner_radius=10, border_width=1, border_color=C_BORDER)
        log_frame.grid(row=3, column=0, sticky="ew", padx=18, pady=(0, 10))
        self.txt_log = ctk.CTkTextbox(log_frame, font=self.f_mono, fg_color=C_BG, height=85, corner_radius=8)
        self.txt_log.pack(fill="both", expand=True, padx=6, pady=6)
        for tag, color in (("info", "#c9d4e5"), ("ok", C_OK), ("warn", C_WARN), ("error", C_ERR)):
            self.txt_log.tag_config(tag, foreground=color)

        self._set_busy(False)

    # ---------- TAB 1: GỬI THẺ BÁO HỌC PHÍ ----------
    def _build_invoices_tab(self, tab):
        tab.grid_columnconfigure(0, weight=4)
        tab.grid_columnconfigure(1, weight=3)
        tab.grid_columnconfigure(2, weight=4)
        tab.grid_rowconfigure(2, weight=1)

        # Thanh công cụ nạp file
        toolbar = ctk.CTkFrame(tab, fg_color="transparent")
        toolbar.grid(row=0, column=0, columnspan=3, sticky="ew", pady=(0, 6))

        ctk.CTkButton(toolbar, text="📂 Mở file dữ liệu học phí (.json / .xlsx)", command=self._open_file_dialog,
                      fg_color="#7c3aed", hover_color="#8b5cf6", height=32, corner_radius=8, font=self.f_h).pack(side="left")

        ctk.CTkButton(toolbar, text="⚡ Nhận file mới từ Downloads", command=self._load_latest_download,
                      fg_color="#0f766e", hover_color="#14b8a6", height=32, corner_radius=8, font=self.f_h).pack(side="left", padx=8)

        self.chk_only_pending = ctk.CTkCheckBox(
            toolbar,
            text="Chỉ chưa đóng",
            variable=self.var_only_pending,
            command=self._apply_student_filters,
            font=self.f_body,
            checkbox_width=18,
            checkbox_height=18,
        )
        self.chk_only_pending.pack(side="left", padx=8)

        self.b_skip_sent = ctk.CTkButton(
            toolbar,
            text="🧹 Bỏ đã gửi",
            command=self._remove_already_sent_in_month,
            fg_color="#334155",
            hover_color="#475569",
            height=30,
            corner_radius=8,
            font=self.f_body,
        )
        self.b_skip_sent.pack(side="left", padx=4)

        self.b_restore_list = ctk.CTkButton(
            toolbar,
            text="↺ Khôi phục",
            command=self._restore_original_items,
            fg_color="#1e293b",
            hover_color="#334155",
            height=30,
            corner_radius=8,
            font=self.f_body,
        )
        self.b_restore_list.pack(side="left", padx=4)

        self.lbl_class_info = ctk.CTkLabel(toolbar, text="Chưa nạp danh sách học sinh nào.", font=self.f_body, text_color=C_MUTED)
        self.lbl_class_info.pack(side="left", padx=8)

        # Thanh tùy chỉnh tin nhắn chào kèm ảnh
        greet_bar = ctk.CTkFrame(tab, fg_color=C_BG, corner_radius=8, border_width=1, border_color=C_BORDER)
        greet_bar.grid(row=1, column=0, columnspan=3, sticky="ew", pady=(0, 8))
        greet_bar.grid_columnconfigure(1, weight=1)

        self.chk_send_greeting = ctk.CTkCheckBox(
            greet_bar,
            text="💬 Tin nhắn chào kèm ảnh:",
            variable=self.var_send_greeting,
            command=self._save_greeting_prefs,
            font=self.f_body,
            checkbox_width=18,
            checkbox_height=18,
        )
        self.chk_send_greeting.grid(row=0, column=0, padx=(10, 6), pady=6)

        self.ent_greeting_tpl = ctk.CTkEntry(
            greet_bar,
            font=self.f_body,
            height=30,
            placeholder_text="Biến: {studentName}, {studentCode}, {month}, {year}, {totalAmount}",
        )
        self.ent_greeting_tpl.insert(0, self._initial_greeting_tpl)
        self.ent_greeting_tpl.grid(row=0, column=1, sticky="ew", padx=4, pady=6)
        self.ent_greeting_tpl.bind("<FocusOut>", lambda _e: self._save_greeting_prefs())

        ctk.CTkButton(
            greet_bar,
            text="↺ Mặc định",
            command=self._reset_greeting_tpl,
            fg_color="#334155",
            hover_color="#475569",
            width=82,
            height=28,
            corner_radius=6,
            font=self.f_body,
        ).grid(row=0, column=2, padx=(4, 10), pady=6)

        # Cột 1: Danh sách học viên có SĐT (gửi tự động)
        left_box = ctk.CTkFrame(tab, fg_color=C_BG, corner_radius=10, border_width=1, border_color=C_BORDER)
        left_box.grid(row=2, column=0, sticky="nsew", padx=(0, 5))
        left_box.grid_columnconfigure(0, weight=1)
        left_box.grid_rowconfigure(1, weight=1)

        self.lbl_sendable_hdr = ctk.CTkLabel(
            left_box, text="📱 Gửi tự động — Có SĐT (0)", font=self.f_h, text_color="#e6edf7"
        )
        self.lbl_sendable_hdr.grid(row=0, column=0, sticky="w", padx=12, pady=(8, 4))

        self.scroll_students = ctk.CTkScrollableFrame(left_box, fg_color="transparent")
        self.scroll_students.grid(row=1, column=0, sticky="nsew", padx=4, pady=4)

        # Cột 2: Học viên thiếu SĐT (tải ảnh để nhắn thủ công)
        mid_box = ctk.CTkFrame(tab, fg_color=C_BG, corner_radius=10, border_width=1, border_color="#78350f")
        mid_box.grid(row=2, column=1, sticky="nsew", padx=5)
        mid_box.grid_columnconfigure(0, weight=1)
        mid_box.grid_rowconfigure(2, weight=1)

        self.lbl_missing_hdr = ctk.CTkLabel(
            mid_box, text="⚠️ Học viên thiếu SĐT (0)", font=self.f_h, text_color=C_WARN
        )
        self.lbl_missing_hdr.grid(row=0, column=0, sticky="w", padx=12, pady=(8, 2))

        self.b_export_missing = ctk.CTkButton(
            mid_box,
            text="💾 Tải tất cả ảnh thiếu SĐT",
            command=self._download_all_missing_phone_cards,
            fg_color="#b45309",
            hover_color=C_WARN,
            height=30,
            corner_radius=8,
            font=self.f_body,
        )
        self.b_export_missing.grid(row=1, column=0, sticky="ew", padx=10, pady=(2, 6))

        self.scroll_missing_phone = ctk.CTkScrollableFrame(mid_box, fg_color="transparent")
        self.scroll_missing_phone.grid(row=2, column=0, sticky="nsew", padx=4, pady=4)

        # Cột 3: Xem trước thẻ ảnh & Lưu ảnh
        right_box = ctk.CTkFrame(tab, fg_color=C_BG, corner_radius=10, border_width=1, border_color=C_BORDER)
        right_box.grid(row=2, column=2, sticky="nsew", padx=(5, 0))
        right_box.grid_columnconfigure(0, weight=1)
        right_box.grid_rowconfigure(1, weight=1)

        ctk.CTkLabel(right_box, text="🖼️ Xem trước Thẻ Báo Học Phí", font=self.f_h, text_color="#e6edf7").grid(
            row=0, column=0, sticky="w", padx=12, pady=8)

        self.lbl_preview_img = ctk.CTkLabel(right_box, text="Chọn một học viên bên trái\nđể xem trước thẻ học phí.",
                                           font=self.f_body, text_color=C_MUTED)
        self.lbl_preview_img.grid(row=1, column=0, sticky="nsew", padx=10, pady=10)

        preview_actions = ctk.CTkFrame(right_box, fg_color="transparent")
        preview_actions.grid(row=2, column=0, sticky="ew", padx=12, pady=(0, 10))
        preview_actions.grid_columnconfigure(0, weight=1)
        preview_actions.grid_columnconfigure(1, weight=1)

        self.b_render_preview = ctk.CTkButton(
            preview_actions, text="🎨 Render xem trước", command=self._render_current_preview,
            fg_color="#334155", hover_color="#475569", height=32, corner_radius=8
        )
        self.b_render_preview.grid(row=0, column=0, sticky="ew", padx=(0, 4))

        self.b_save_preview = ctk.CTkButton(
            preview_actions, text="💾 Tải ảnh về máy", command=self._download_current_preview,
            fg_color="#059669", hover_color="#10b981", height=32, corner_radius=8
        )
        self.b_save_preview.grid(row=0, column=1, sticky="ew", padx=(4, 0))

    # ---------- TAB 2: GỬI TIN NHẮN TEXT (SPINTAX) ----------
    def _build_text_tab(self, tab):
        tab.grid_columnconfigure(0, weight=1)
        tab.grid_columnconfigure(1, weight=1)
        tab.grid_rowconfigure(0, weight=1)

        # Danh sách SĐT
        t_left = ctk.CTkFrame(tab, fg_color=C_BG, corner_radius=10, border_width=1, border_color=C_BORDER)
        t_left.grid(row=0, column=0, sticky="nsew", padx=(0, 6), pady=4)
        t_left.grid_columnconfigure(0, weight=1)
        t_left.grid_rowconfigure(1, weight=1)

        ctk.CTkLabel(t_left, text="📱 Danh sách số điện thoại (1 số / dòng):", font=self.f_h).grid(row=0, column=0, sticky="w", padx=10, pady=6)
        self.txt_text_phones = ctk.CTkTextbox(t_left, font=self.f_mono, fg_color=C_CARD)
        self.txt_text_phones.grid(row=1, column=0, sticky="nsew", padx=10, pady=6)

        # Tin nhắn Spintax
        t_right = ctk.CTkFrame(tab, fg_color=C_BG, corner_radius=10, border_width=1, border_color=C_BORDER)
        t_right.grid(row=0, column=1, sticky="nsew", padx=(6, 0), pady=4)
        t_right.grid_columnconfigure(0, weight=1)
        t_right.grid_rowconfigure(1, weight=1)

        ctk.CTkLabel(t_right, text="💬 Nội dung tin nhắn (Hỗ trợ Spintax {A|B}):", font=self.f_h).grid(row=0, column=0, sticky="w", padx=10, pady=6)
        self.txt_text_msg = ctk.CTkTextbox(t_right, font=self.f_body, fg_color=C_CARD)
        self.txt_text_msg.grid(row=1, column=0, sticky="nsew", padx=10, pady=6)
        self.txt_text_msg.insert("1.0", "{Chào|Xin chào} Quý phụ huynh,\nCLB Cờ vua Kiện Tướng Tương Lai gửi thông báo...")

    # ---------- Xử lý dữ liệu & Nạp file ----------
    def _open_file_dialog(self):
        path = filedialog.askopenfilename(
            title="Chọn file dữ liệu học phí",
            filetypes=[("Dữ liệu học phí KTTL", "*.json *.xlsx"), ("Tất cả", "*.*")])
        if path:
            self._load_file(path)

    def _auto_check_downloads_silent(self):
        downloads_path = Path.home() / "Downloads"
        if not downloads_path.exists():
            return
        # Tìm file KTTL_HocPhi_*.json hoặc KTTL_TheHocPhi_*.json tạo trong 30 phút gần nhất
        now = time.time()
        files = (
            list(downloads_path.glob("KTTL_HocPhi_*.json"))
            + list(downloads_path.glob("KTTL_TheHocPhi_*.json"))
            + list(downloads_path.glob("kttl_invoices_*.json"))
        )
        recent = [f for f in files if (now - f.stat().st_mtime) < 1800]
        if recent:
            recent.sort(key=lambda f: f.stat().st_mtime, reverse=True)
            target = recent[0]
            self.log(f"Phát hiện file học phí mới tải về: {target.name}", "info")
            self._load_file(str(target))

    def _load_latest_download(self):
        downloads_path = Path.home() / "Downloads"
        priority_files = (
            list(downloads_path.glob("KTTL_HocPhi_*.json"))
            + list(downloads_path.glob("KTTL_TheHocPhi_*.json"))
            + list(downloads_path.glob("kttl_invoices_*.json"))
        )
        files = priority_files if priority_files else list(downloads_path.glob("*.json"))
        if not files:
            messagebox.showinfo("Thông báo", "Không tìm thấy file học phí nào trong thư mục Downloads.")
            return
        files.sort(key=lambda f: f.stat().st_mtime, reverse=True)
        self._load_file(str(files[0]))

    def _load_file(self, file_path_str: str):
        # Nếu là URI protocol: kttl-zalo://open?file=... hoặc kttl-zalo://open
        if file_path_str.startswith("kttl-zalo://"):
            parsed = urllib.parse.urlparse(file_path_str)
            params = urllib.parse.parse_qs(parsed.query)
            if "file" in params:
                file_path_str = urllib.parse.unquote(params["file"][0])
            else:
                self._load_latest_download()
                return

        p = Path(file_path_str)
        if not p.exists():
            self.log(f"File không tồn tại: {p}", "error")
            return

        try:
            content = p.read_text(encoding="utf-8")
            data = json.loads(content)
        except Exception as e:
            self.log(f"Lỗi đọc file JSON: {e}", "error")
            return

        students = []
        bundle_class_name = ""
        if isinstance(data, list):
            students = data
        elif isinstance(data, dict):
            students = data.get("students") or data.get("customStudents") or []
            cls_obj = data.get("classroom")
            if isinstance(cls_obj, dict):
                bundle_class_name = cls_obj.get("name", "")
            server_url = str(data.get("serverUrl") or "").strip().rstrip("/")
            if server_url.startswith("http"):
                save_tool_config({"serverUrl": server_url})
                self.after(600, lambda: self._check_updates_async(silent=True))
            greet_cfg = data.get("greetingConfig")
            if isinstance(greet_cfg, dict):
                if "enabled" in greet_cfg:
                    self.var_send_greeting.set(bool(greet_cfg["enabled"]))
                if greet_cfg.get("template"):
                    self.ent_greeting_tpl.delete(0, "end")
                    self.ent_greeting_tpl.insert(0, str(greet_cfg["template"]))
                self._save_greeting_prefs()

        if not students:
            messagebox.showwarning("Dữ liệu rỗng", "File không chứa danh sách học sinh.")
            return

        # Lọc bỏ học sinh 0 buổi / 0 đ và học sinh đã đóng học phí (PAID)
        billable_raw = [s for s in students if (s.get("presentCount") or 0) > 0 or (s.get("totalAmount") or 0) > 0]
        skipped_zero = len(students) - len(billable_raw)
        if skipped_zero > 0:
            self.log(f"Đã tự động bỏ qua {skipped_zero} học viên 0 buổi / 0 đ.", "info")

        billable = [s for s in billable_raw if str(s.get("status") or "").upper() != "PAID"]
        skipped_paid = len(billable_raw) - len(billable)
        if skipped_paid > 0:
            self.log(f"Đã tự động bỏ qua {skipped_paid} học viên đã đóng học phí.", "info")

        self.original_invoice_items = list(billable)
        self.all_invoice_items = list(billable)
        self._loaded_file_name = p.name
        self._loaded_bundle_class = bundle_class_name
        self._apply_student_filters()
        self.log(f"Đã nạp {len(self.invoice_items)}/{len(billable)} học viên từ {p.name}", "ok")

    def _remove_student_item(self, item: dict):
        if self.busy:
            messagebox.showwarning("Đang gửi", "Không thể xóa học viên trong khi tiến trình gửi đang chạy.")
            return
        target_key = get_student_history_key(item)
        removed = False
        next_items = []
        for s in self.all_invoice_items:
            if not removed and s is item:
                removed = True
                continue
            if not removed and get_student_history_key(s) == target_key and s.get("invoiceId") == item.get("invoiceId"):
                removed = True
                continue
            next_items.append(s)
        self.all_invoice_items = next_items
        self.log(f"Đã bỏ học viên {item.get('studentName')} ({item.get('studentCode')}) khỏi danh sách gửi.", "info")
        self._apply_student_filters()

    def _remove_already_sent_in_month(self):
        if self.busy:
            return
        if not self.all_invoice_items:
            return
        hist = load_sent_history()
        kept = [s for s in self.all_invoice_items if not is_student_sent_in_month(s, hist)]
        removed_count = len(self.all_invoice_items) - len(kept)
        if removed_count == 0:
            messagebox.showinfo("Không có học viên trùng", "Chưa có học viên nào trong danh sách này được ghi nhận đã gửi trong tháng.")
            return
        self.all_invoice_items = kept
        self.log(f"Đã tự động loại bỏ {removed_count} học viên đã gửi trước đó trong tháng.", "ok")
        self._apply_student_filters()

    def _restore_original_items(self):
        if self.busy or not self.original_invoice_items:
            return
        self.all_invoice_items = list(self.original_invoice_items)
        self.log(f"Đã khôi phục lại đầy đủ {len(self.all_invoice_items)} học viên từ file vừa nạp.", "info")
        self._apply_student_filters()

    def _apply_student_filters(self):
        only_pending = bool(self.var_only_pending.get())
        if only_pending:
            self.invoice_items = [s for s in self.all_invoice_items if s.get("status", "PENDING") != "PAID"]
        else:
            self.invoice_items = list(self.all_invoice_items)

        self.sendable_items = [s for s in self.invoice_items if has_valid_phone(s)]
        self.missing_phone_items = [s for s in self.invoice_items if not has_valid_phone(s)]

        first = self.invoice_items[0] if self.invoice_items else (self.all_invoice_items[0] if self.all_invoice_items else {})
        cls_name = getattr(self, "_loaded_bundle_class", "") or first.get("className", "")
        if len(cls_name) > 30:
            cls_name = cls_name[:27] + "..."
        m = first.get("month", "")
        y = first.get("year", "")
        total_money = format_money(sum(float(s.get("totalAmount") or 0) for s in self.invoice_items))
        removed_cnt = max(0, len(self.original_invoice_items) - len(self.all_invoice_items))
        removed_note = f" • Đã bỏ {removed_cnt}" if removed_cnt > 0 else ""
        info_str = (
            f"{cls_name + ' • ' if cls_name else ''}Tháng {m}/{y} • "
            f"{len(self.sendable_items)} có SĐT / {len(self.missing_phone_items)} thiếu SĐT ({total_money}){removed_note}"
        )
        self.lbl_class_info.configure(text=info_str, text_color=C_OK if self.invoice_items else C_WARN)
        self.lbl_sendable_hdr.configure(text=f"📱 Gửi tự động — Có SĐT ({len(self.sendable_items)})")
        self.lbl_missing_hdr.configure(text=f"⚠️ Học viên thiếu SĐT ({len(self.missing_phone_items)})")
        self.b_export_missing.configure(
            state="normal" if self.missing_phone_items else "disabled",
            text=f"💾 Tải tất cả ảnh thiếu SĐT ({len(self.missing_phone_items)})",
        )
        self.b_restore_list.configure(state="normal" if removed_cnt > 0 else "disabled")

        self._render_students_list()
        self._render_missing_phone_list()
        if self.sendable_items:
            if not self.selected_item or self.selected_item not in self.invoice_items:
                self._select_student(self.sendable_items[0])
        elif self.missing_phone_items:
            if not self.selected_item or self.selected_item not in self.invoice_items:
                self._select_student(self.missing_phone_items[0])
        else:
            self.selected_item = None
            self.lbl_preview_img.configure(image="", text="Không có học viên nào khớp bộ lọc.")

    def _render_students_list(self):
        for w in self.scroll_students.winfo_children():
            w.destroy()

        if not self.sendable_items:
            ctk.CTkLabel(
                self.scroll_students,
                text="Không có học viên nào có SĐT để gửi tự động.",
                font=self.f_body,
                text_color=C_MUTED,
            ).pack(pady=24)
            return

        hist = load_sent_history()
        for item in self.sendable_items:
            already_sent = is_student_sent_in_month(item, hist)
            f = ctk.CTkFrame(
                self.scroll_students,
                fg_color="#11221b" if already_sent else C_CARD,
                corner_radius=8,
                border_width=1,
                border_color="#166534" if already_sent else C_BORDER,
            )
            f.pack(fill="x", padx=2, pady=3)

            name = item.get("studentName", "")
            code = item.get("studentCode", "")
            phone = item.get("parentPhone", "")
            amount = format_money(item.get("totalAmount", 0))
            count = item.get("presentCount", 0)
            active_classes = [c for c in (item.get("classList") or []) if (c.get("presentCount") or 0) > 0]
            class_tag = f" • {len(active_classes)} lớp" if len(active_classes) > 1 else ""
            is_paid = item.get("status") == "PAID"
            status_tag = " [Đã đóng]" if is_paid else ""
            sent_tag = " [Đã gửi tháng này]" if already_sent else ""

            # Left badge
            badge = ctk.CTkLabel(f, text=code, font=self.f_h, width=54, fg_color="#1e293b", corner_radius=6)
            badge.pack(side="left", padx=8, pady=8)

            # Right remove button
            btn_del = ctk.CTkButton(
                f,
                text="✕",
                width=28,
                height=28,
                corner_radius=6,
                fg_color="#334155",
                hover_color=C_ERR,
                font=self.f_h,
                command=lambda it=item: self._remove_student_item(it),
            )
            btn_del.pack(side="right", padx=(2, 8), pady=8)

            # Center info
            info = ctk.CTkFrame(f, fg_color="transparent")
            info.pack(side="left", fill="x", expand=True, padx=4)
            ctk.CTkLabel(info, text=f"{name}  •  {phone}{status_tag}{sent_tag}", font=self.f_h,
                         text_color=C_OK if (is_paid or already_sent) else "#f8fafc", anchor="w").pack(fill="x")
            ctk.CTkLabel(info, text=f"Thực học: {count} buổi{class_tag}  |  Tổng thu: {amount}",
                         font=self.f_body, text_color=C_MUTED, anchor="w").pack(fill="x")

            # Click handler
            f.bind("<Button-1>", lambda e, it=item: self._select_student(it))
            for child in (badge, info):
                child.bind("<Button-1>", lambda e, it=item: self._select_student(it))

    def _render_missing_phone_list(self):
        for w in self.scroll_missing_phone.winfo_children():
            w.destroy()

        if not self.missing_phone_items:
            ctk.CTkLabel(
                self.scroll_missing_phone,
                text="✅ Tất cả học viên đều đã có SĐT!",
                font=self.f_body,
                text_color=C_OK,
            ).pack(pady=24)
            return

        hist = load_sent_history()
        for item in self.missing_phone_items:
            already_sent = is_student_sent_in_month(item, hist)
            f = ctk.CTkFrame(
                self.scroll_missing_phone,
                fg_color="#1f1a14",
                corner_radius=8,
                border_width=1,
                border_color="#78350f",
            )
            f.pack(fill="x", padx=2, pady=3)

            name = item.get("studentName", "")
            code = item.get("studentCode", "")
            amount = format_money(item.get("totalAmount", 0))
            count = item.get("presentCount", 0)
            raw_phone = str(item.get("parentPhone") or "").strip()
            phone_note = f"SĐT lỗi: {raw_phone}" if raw_phone else "Chưa có SĐT phụ huynh"
            sent_tag = " [Đã gửi]" if already_sent else ""

            btn_del = ctk.CTkButton(
                f,
                text="✕",
                width=26,
                height=28,
                corner_radius=6,
                fg_color="#334155",
                hover_color=C_ERR,
                font=self.f_h,
                command=lambda it=item: self._remove_student_item(it),
            )
            btn_del.pack(side="right", padx=(2, 6), pady=8)

            btn_dl = ctk.CTkButton(
                f,
                text="💾 Tải ảnh",
                width=74,
                height=28,
                corner_radius=6,
                fg_color="#059669",
                hover_color="#10b981",
                font=self.f_body,
                command=lambda it=item: self._download_single_card(it),
            )
            btn_dl.pack(side="right", padx=(4, 2), pady=8)

            info = ctk.CTkFrame(f, fg_color="transparent")
            info.pack(side="left", fill="x", expand=True, padx=8, pady=6)
            ctk.CTkLabel(info, text=f"{name} ({code}){sent_tag}", font=self.f_h, text_color="#fef3c7", anchor="w").pack(fill="x")
            ctk.CTkLabel(info, text=f"{count} buổi • {amount} | {phone_note}",
                         font=self.f_body, text_color="#fbbf24", anchor="w").pack(fill="x")

            f.bind("<Button-1>", lambda e, it=item: self._select_student(it))
            info.bind("<Button-1>", lambda e, it=item: self._select_student(it))

    def _get_missing_export_dir(self, items: list[dict]) -> Path:
        first = items[0] if items else {}
        m = first.get("month", datetime.now().month)
        y = first.get("year", datetime.now().year)
        return Path.home() / "Downloads" / f"KTTL_ThieuSDT_T{m}_{y}"

    def _download_single_card(self, item: dict):
        self._select_student(item)
        dest_dir = self._get_missing_export_dir([item])
        self.log(f"Đang xuất ảnh thẻ cho em {item.get('studentName')}...", "info")
        self.worker.submit("export_cards", items=[item], dest_dir=str(dest_dir))

    def _download_current_preview(self):
        if not self.selected_item:
            messagebox.showinfo("Chưa chọn học viên", "Hãy chọn một học viên để tải ảnh.")
            return
        dest_dir = Path.home() / "Downloads"
        self.log(f"Đang lưu ảnh thẻ em {self.selected_item.get('studentName')} vào Downloads...", "info")
        self.worker.submit("export_cards", items=[self.selected_item], dest_dir=str(dest_dir))

    def _download_all_missing_phone_cards(self):
        if not self.missing_phone_items:
            messagebox.showinfo("Thông báo", "Không có học viên nào thiếu SĐT.")
            return
        dest_dir = self._get_missing_export_dir(self.missing_phone_items)
        self.log(f"Đang xuất {len(self.missing_phone_items)} ảnh thẻ thiếu SĐT vào {dest_dir}...", "info")
        self.worker.submit("export_cards", items=self.missing_phone_items, dest_dir=str(dest_dir))

    def _select_student(self, item: dict):
        self.selected_item = item
        code = item.get("studentCode", "")
        name = item.get("studentName", "")
        expected_path = get_card_image_path(item)

        if expected_path.exists():
            self._display_preview_image(expected_path)
        else:
            self.lbl_preview_img.configure(image="", text=f"Em: {name} ({code})\nChưa tạo ảnh thẻ học phí.\nBấm nút bên dưới để render ảnh xem trước.")

    def _display_preview_image(self, path: Path):
        try:
            pil_img = Image.open(path)
            # Resize hiển thị vừa khung
            w, h = pil_img.size
            ratio = min(360 / w, 520 / h)
            disp_size = (int(w * ratio), int(h * ratio))
            ctk_img = ctk.CTkImage(light_image=pil_img, dark_image=pil_img, size=disp_size)
            self.lbl_preview_img.configure(image=ctk_img, text="")
            self.lbl_preview_img.image = ctk_img
        except Exception as e:
            self.lbl_preview_img.configure(image="", text=f"Lỗi hiển thị ảnh: {e}")

    def _render_current_preview(self):
        if not self.selected_item:
            messagebox.showinfo("Chưa chọn học viên", "Hãy chọn một học sinh bên danh sách trái.")
            return
        self.log(f"Đang render ảnh xem trước: {self.selected_item.get('studentName')}...", "info")
        self.worker.submit("render_card", item=self.selected_item)

    # ---------- Hành động gửi ----------
    def _open_zalo(self):
        self.worker.stop_event.clear()
        self._set_busy(True)
        self.worker.submit("open")

    def _save_greeting_prefs(self):
        tpl = self.ent_greeting_tpl.get().strip() or DEFAULT_GREETING_TEMPLATE
        save_tool_config({
            "sendGreeting": bool(self.var_send_greeting.get()),
            "greetingTemplate": tpl,
        })

    def _reset_greeting_tpl(self):
        self.ent_greeting_tpl.delete(0, "end")
        self.ent_greeting_tpl.insert(0, DEFAULT_GREETING_TEMPLATE)
        self.var_send_greeting.set(True)
        self._save_greeting_prefs()

    def _start_send(self):
        curr_tab = self.tabs.get()
        self._save_greeting_prefs()
        cfg = SendConfig(
            delay_min=3.0,
            delay_max=6.0,
            batch_size=35,
            batch_pause=30.0,
            send_greeting_text=bool(self.var_send_greeting.get()),
            greeting_template=self.ent_greeting_tpl.get().strip() or DEFAULT_GREETING_TEMPLATE,
        )

        if "Gửi Thẻ Báo Học Phí" in curr_tab:
            if not self.invoice_items:
                messagebox.showwarning("Thiếu dữ liệu", "Chưa có danh sách học sinh. Hãy nạp file từ Web hoặc Downloads.")
                return
            if not self.sendable_items:
                messagebox.showwarning(
                    "Không có SĐT hợp lệ",
                    "Tất cả học viên hiện tại đều thiếu SĐT. Hãy dùng cột 'Học viên thiếu SĐT' để tải ảnh xuống và nhắn thủ công.",
                )
                return
            confirm_msg = f"Gửi Thẻ Báo Học Phí tự động cho {len(self.sendable_items)} phụ huynh có SĐT?"
            if self.missing_phone_items:
                confirm_msg += f"\n\n(Lưu ý: {len(self.missing_phone_items)} học viên thiếu SĐT đã được tách riêng sang cột giữa để bạn tải ảnh gửi thủ công.)"
            if not messagebox.askyesno("Xác nhận gửi", confirm_msg):
                return
            self._set_busy(True)
            self.worker.stop_event.clear()
            self.worker.pause_event.clear()
            self.worker.submit("send_cards", items=list(self.sendable_items), cfg=cfg)
        else:
            phones_text = self.txt_text_phones.get("1.0", "end")
            phones, _, _ = parse_phones(phones_text)
            if not phones:
                messagebox.showwarning("Thiếu SĐT", "Chưa nhập số điện thoại hợp lệ nào.")
                return
            tpl = self.txt_text_msg.get("1.0", "end").strip()
            if not tpl:
                messagebox.showwarning("Thiếu nội dung", "Chưa nhập nội dung tin nhắn.")
                return
            if not messagebox.askyesno("Xác nhận gửi", f"Gửi tin nhắn cho {len(phones)} số điện thoại?"):
                return
            self._set_busy(True)
            self.worker.stop_event.clear()
            self.worker.pause_event.clear()
            self.worker.submit("send_text", phones=phones, template=tpl, cfg=cfg)

    def _toggle_pause(self):
        if self.worker.pause_event.is_set():
            self.worker.pause_event.clear()
            self.b_pause.configure(text="⏸ Tạm dừng")
            self.log("Tiếp tục gửi.", "info")
        else:
            self.worker.pause_event.set()
            self.b_pause.configure(text="▶ Tiếp tục")
            self.log("Đã tạm dừng.", "warn")

    def _stop_send(self):
        self.worker.stop_event.set()
        self.worker.pause_event.clear()
        self.lbl_status.configure(text="Đang dừng...")

    def _set_busy(self, busy: bool):
        self.busy = busy
        self.b_start.configure(state="disabled" if busy else "normal")
        self.b_login.configure(state="disabled" if busy else "normal")
        self.b_pause.configure(state="normal" if busy else "disabled", text="⏸ Tạm dừng")
        self.b_stop.configure(state="normal" if busy else "disabled")

    def log(self, text: str, level: str = "info"):
        self.txt_log.configure(state="normal")
        self.txt_log.insert("end", f"[{datetime.now():%H:%M:%S}] {text}\n", level)
        self.txt_log.see("end")
        self.txt_log.configure(state="disabled")

    def _poll(self):
        try:
            while True:
                kind, p = self.ui_q.get_nowait()
                if kind == "log":
                    self.log(p[1], p[0])
                elif kind == "status":
                    self.lbl_status.configure(text=p)
                elif kind == "busy":
                    self._set_busy(True)
                elif kind == "idle":
                    self._set_busy(False)
                elif kind == "paused":
                    self.b_pause.configure(text="▶ Tiếp tục")
                elif kind == "login":
                    self.lbl_login.configure(text="● Đã đăng nhập Zalo" if p else "● Chưa kết nối Zalo",
                                             text_color=C_OK if p else C_MUTED)
                elif kind == "card_rendered":
                    if self.selected_item and self.selected_item.get("studentCode") == p.get("studentCode"):
                        self._display_preview_image(Path(p.get("path")))
                elif kind == "cards_exported":
                    cnt = p.get("count", 0)
                    dest_dir = p.get("dest_dir", "")
                    self.log(f"Đã tải xuống {cnt} ảnh thẻ vào: {dest_dir}", "ok")
                    self.lbl_status.configure(text=f"Đã lưu {cnt} ảnh thẻ vào {dest_dir}")
                    try:
                        if sys.platform == "win32" and dest_dir:
                            os.startfile(dest_dir)
                    except Exception:
                        pass
                elif kind == "student_sent_ok":
                    self._render_students_list()
                elif kind == "result":
                    i, total = p["i"], p["total"]
                    self.progress.set(i / total)
                    st = p["status"]
                    self.log(f"[{i}/{total}] {p['name']} ({p['phone']}): {st} {p['detail']}", "ok" if st == "OK" else "warn")
                elif kind == "done":
                    c = p.get("counts") or {}
                    ok_cnt = int(c.get("OK", 0))
                    fail_cnt = int(c.get("NOT_FOUND", 0)) + int(c.get("ERROR", 0)) + int(c.get("NO_PHONE", 0))
                    total = int(p.get("total", ok_cnt + fail_cnt))
                    processed = int(p.get("processed", ok_cnt + fail_cnt))
                    stopped = bool(p.get("stopped"))
                    failed_list = p.get("failed_list") or []
                    unproc_list = p.get("unprocessed_list") or []
                    unproc_cnt = max(len(unproc_list), max(0, total - processed))
                    abort_reason = str(p.get("abort_reason") or "").strip()

                    if total > 0:
                        self.progress.set(processed / total)

                    if unproc_cnt == 0 and fail_cnt == 0 and not stopped and total > 0:
                        self.log(f"🏁 HOÀN TẤT TOÀN BỘ: Đã gửi thành công {ok_cnt}/{total} phiếu thu!", "ok")
                        self.lbl_status.configure(text=f"🏁 Hoàn tất toàn bộ: {ok_cnt}/{total} thành công.")
                    else:
                        head = "⏹ ĐÃ DỪNG GIỮA CHỪNG" if stopped else "⚠️ CHƯA GỬI HẾT DANH SÁCH"
                        summary_line = (
                            f"{head} ({processed}/{total}): Thành công {ok_cnt} • "
                            f"Lỗi/Không gửi được {fail_cnt} • Chưa xử lý {unproc_cnt}"
                        )
                        self.log(summary_line, "error" if unproc_cnt > 0 else "warn")
                        if abort_reason:
                            self.log(f"   Lý do dừng sớm: {abort_reason}", "error")
                        for fl in failed_list:
                            self.log(
                                f"   ❌ Gửi lỗi: {fl.get('name', '')} ({fl.get('phone', '')}) — {fl.get('detail', fl.get('status', ''))}",
                                "warn",
                            )
                        for up in unproc_list:
                            self.log(
                                f"   ⏭️ Chưa gửi tới: {up.get('name', '')} ({up.get('phone', '')})",
                                "error",
                            )
                        self.lbl_status.configure(
                            text=f"⚠️ Chưa gửi hết: Thành công {ok_cnt}/{total} • Lỗi {fail_cnt} • Chưa gửi {unproc_cnt}"
                        )

                        # Hiện hộp thoại cảnh báo rõ ràng để HLV không bao giờ bị nhầm là đã gửi đủ
                        warn_lines = [
                            f"Tổng danh sách: {total} học viên",
                            f"✅ Đã xác nhận gửi thành công: {ok_cnt}",
                            f"❌ Gửi thất bại / Zalo chặn tìm kiếm: {fail_cnt} (đã báo về Web để gửi thủ công)",
                            f"⏭️ Chưa được xử lý / chưa gửi tới: {unproc_cnt}",
                        ]
                        if abort_reason:
                            warn_lines.append(f"\nLý do dừng sớm: {abort_reason}")
                        if failed_list:
                            warn_lines.append("\n--- Danh sách gửi thất bại ---")
                            for fl in failed_list[:12]:
                                warn_lines.append(f"• {fl.get('name', '')} ({fl.get('phone', '')}): {fl.get('detail', fl.get('status', ''))}")
                            if len(failed_list) > 12:
                                warn_lines.append(f"... và {len(failed_list) - 12} em khác (xem file nhật ký hoặc trang Web).")
                        if unproc_list:
                            warn_lines.append("\n--- Danh sách CHƯA được gửi tới ---")
                            for up in unproc_list[:12]:
                                warn_lines.append(f"• {up.get('name', '')} ({up.get('phone', '')})")
                            if len(unproc_list) > 12:
                                warn_lines.append(f"... và {len(unproc_list) - 12} em khác.")
                        messagebox.showwarning("Chưa gửi hết danh sách phiếu thu", "\n".join(warn_lines))
                    self._render_students_list()
                elif kind == "update_found":
                    self.available_update = p
                    ver = p.get("version", "")
                    self.b_update.configure(
                        text=f"🎉 Cập nhật v{ver}",
                        fg_color="#059669",
                        hover_color="#10b981",
                        state="normal",
                    )
                    self.log(f"Phát hiện phiên bản mới v{ver} (hiện tại v{APP_VERSION}). Bấm nút 'Cập nhật v{ver}' ở góc trên để tự động nâng cấp!", "ok")
                    if not p.get("silent"):
                        self._prompt_and_install_update()
                elif kind == "update_none":
                    self.b_update.configure(text="🔄 Kiểm tra cập nhật", state="normal")
                    if not p.get("silent"):
                        messagebox.showinfo("Đã là bản mới nhất", f"Bạn đang sử dụng phiên bản mới nhất (v{APP_VERSION}).")
                elif kind == "update_error":
                    self.b_update.configure(text="🔄 Kiểm tra cập nhật", state="normal")
                    if not p.get("silent"):
                        messagebox.showwarning("Không kiểm tra được", p.get("error", "Không thể kết nối máy chủ cập nhật."))
                elif kind == "update_progress":
                    pct = float(p.get("pct", 0))
                    self.progress.set(pct)
                    self.lbl_status.configure(text=p.get("msg", "Đang tải bản cập nhật..."))
                elif kind == "update_ready":
                    self._apply_downloaded_update(Path(p["new_exe"]), p["version"])
        except queue.Empty:
            pass
        self.after(100, self._poll)

    # ---------- Tự động kiểm tra & cài đặt cập nhật ----------
    def _check_updates_async(self, silent: bool = True):
        server_url = str(load_tool_config().get("serverUrl") or "").strip().rstrip("/")
        if not server_url:
            if not silent:
                messagebox.showinfo(
                    "Chưa có địa chỉ Web",
                    "Hãy nạp 1 file dữ liệu học phí (.json) tải từ trang web để Tool ghi nhớ địa chỉ máy chủ cập nhật.",
                )
            return

        if not silent:
            self.b_update.configure(text="⏳ Đang kiểm tra...", state="disabled")

        def _worker():
            try:
                url = f"{server_url}/downloads/version.json?t={int(time.time())}"
                req = urllib.request.Request(url, headers={"User-Agent": "KTTL-Zalo-Sender"})
                with urllib.request.urlopen(req, timeout=6) as resp:
                    info = json.loads(resp.read().decode("utf-8"))
                remote_ver = str(info.get("version") or "").strip()
                dl_path = str(info.get("downloadUrl") or "/downloads/Zalo_Bulk_Sender.exe").strip()
                full_dl_url = dl_path if dl_path.startswith("http") else f"{server_url}{dl_path}"
                if remote_ver and parse_version(remote_ver) > parse_version(APP_VERSION):
                    self.ui_q.put(("update_found", {
                        "version": remote_ver,
                        "downloadUrl": full_dl_url,
                        "notes": info.get("notes", ""),
                        "silent": silent,
                    }))
                else:
                    self.ui_q.put(("update_none", {"silent": silent}))
            except Exception as e:
                self.ui_q.put(("update_error", {"silent": silent, "error": f"Lỗi kiểm tra cập nhật: {e}"}))

        threading.Thread(target=_worker, daemon=True).start()

    def _on_update_button_click(self):
        if self.available_update:
            self._prompt_and_install_update()
        else:
            self._check_updates_async(silent=False)

    def _prompt_and_install_update(self):
        if not self.available_update:
            return
        ver = self.available_update.get("version", "")
        notes = self.available_update.get("notes", "")
        msg = f"Đã có phiên bản mới v{ver} (bản hiện tại: v{APP_VERSION})."
        if notes:
            msg += f"\n\nNội dung mới:\n{notes}"
        msg += "\n\nBạn có muốn Tool tự động tải và cập nhật ngay không?"
        if not messagebox.askyesno("Cập nhật phiên bản mới", msg):
            return

        if not getattr(sys, "frozen", False):
            messagebox.showinfo(
                "Đang chạy từ mã nguồn",
                "Bạn đang chạy trực tiếp từ file Python (.py). Bản cập nhật tự động chỉ áp dụng cho file .exe đã đóng gói.",
            )
            return

        dl_url = self.available_update["downloadUrl"]
        self.b_update.configure(text="⏳ Đang tải bản mới...", state="disabled")
        self.log(f"Đang tải bản cập nhật v{ver} từ {dl_url}...", "info")

        def _download_worker():
            try:
                tmp_exe = DATA_DIR / "Zalo_Bulk_Sender.new.exe"
                req = urllib.request.Request(dl_url, headers={"User-Agent": "KTTL-Zalo-Sender"})
                with urllib.request.urlopen(req, timeout=120) as resp:
                    total_size = int(resp.headers.get("Content-Length") or 0)
                    downloaded = 0
                    with open(tmp_exe, "wb") as out_f:
                        while True:
                            chunk = resp.read(262144)
                            if not chunk:
                                break
                            out_f.write(chunk)
                            downloaded += len(chunk)
                            if total_size > 0:
                                pct = min(1.0, downloaded / total_size)
                                mb_now = downloaded / (1024 * 1024)
                                mb_tot = total_size / (1024 * 1024)
                                self.ui_q.put(("update_progress", {
                                    "pct": pct,
                                    "msg": f"Đang tải v{ver}: {mb_now:.1f} / {mb_tot:.1f} MB ({int(pct*100)}%)",
                                }))
                # Kiểm tra file .exe hợp lệ (tối thiểu 5MB và có header PE 'MZ')
                if not tmp_exe.exists() or tmp_exe.stat().st_size < 5 * 1024 * 1024:
                    raise RuntimeError("File tải về không đầy đủ hoặc bị lỗi.")
                with open(tmp_exe, "rb") as f_chk:
                    if f_chk.read(2) != b"MZ":
                        raise RuntimeError("File tải về không phải định dạng .exe hợp lệ.")
                self.ui_q.put(("update_ready", {"new_exe": str(tmp_exe), "version": ver}))
            except Exception as e:
                self.ui_q.put(("update_error", {"silent": False, "error": f"Tải bản cập nhật thất bại: {e}"}))

        threading.Thread(target=_download_worker, daemon=True).start()

    def _apply_downloaded_update(self, new_exe: Path, new_version: str):
        try:
            current_exe = Path(sys.executable).resolve()
            bat_path = DATA_DIR / "apply_update.bat"
            bat_script = (
                "@echo off\r\n"
                "timeout /t 2 /nobreak >nul\r\n"
                ":retry\r\n"
                f'move /Y "{new_exe}" "{current_exe}" >nul 2>&1\r\n'
                "if errorlevel 1 (\r\n"
                "  timeout /t 1 /nobreak >nul\r\n"
                "  goto retry\r\n"
                ")\r\n"
                f'start "" "{current_exe}"\r\n'
                'del "%~f0"\r\n'
            )
            bat_path.write_text(bat_script, encoding="utf-8")
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            subprocess.Popen(
                ["cmd.exe", "/c", str(bat_path)],
                creationflags=creation_flags,
                close_fds=True,
            )
            self.log(f"Đang khởi động lại sang phiên bản v{new_version}...", "ok")
            self.worker.stop_event.set()
            self.worker.submit("quit")
            self.destroy()
        except Exception as e:
            messagebox.showerror("Lỗi cài đặt cập nhật", f"Không thể tự động thay thế file .exe: {e}")

    def _on_close(self):
        if self.busy and not messagebox.askyesno("Thoát", "Đang gửi dữ liệu. Dừng và thoát?"):
            return
        self.worker.stop_event.set()
        self.worker.submit("quit")
        self.destroy()


def parse_phones(text: str) -> tuple[list[str], list[str], int]:
    phones: list[str] = []
    seen: set[str] = set()
    invalid: list[str] = []
    dup = 0
    for line in text.splitlines():
        if not line.strip():
            continue
        found = PHONE_FIND_RE.findall(line)
        for raw in found:
            p = normalize_phone(raw)
            if not p:
                invalid.append(raw)
            elif p in seen:
                dup += 1
            else:
                seen.add(p)
                phones.append(p)
    return phones, invalid, dup


def main():
    initial_file = None
    if len(sys.argv) > 1:
        initial_file = sys.argv[1]
    App(initial_file).mainloop()


if __name__ == "__main__":
    main()
