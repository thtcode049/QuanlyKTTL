export interface TimeRange {
  start: string;
  end: string;
}

export interface ScheduleInfo {
  days: number[];
  timeRange: TimeRange | null;
  dayTimeMap: Record<number, TimeRange | null>;
}

/**
 * Định dạng ngày local YYYY-MM-DD (tránh lệch ngày do UTC trước 7h sáng tại Việt Nam)
 */
export function formatLocalDate(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseTimeToMinutes(timeStr: string): number | null {
  const parts = timeStr.split(":").map(Number);
  if (parts.length !== 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    return null;
  }
  const [h, m] = parts;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Phân tích chuỗi schedule để lấy mảng thứ trong tuần (0: CN, 1: T2, 2: T3...)
 * và khoảng thời gian { start: "18:00", end: "19:30" } (hỗ trợ cả giờ riêng theo từng thứ).
 */
export function parseScheduleInfo(schedule: string): ScheduleInfo {
  const raw = schedule || "";
  const lower = raw.toLowerCase();

  const dayPatterns: Array<{ day: number; regex: RegExp }> = [
    { day: 1, regex: /\b(?:thứ\s*2|t2)\b/gi },
    { day: 2, regex: /\b(?:thứ\s*3|t3)\b/gi },
    { day: 3, regex: /\b(?:thứ\s*4|t4)\b/gi },
    { day: 4, regex: /\b(?:thứ\s*5|t5)\b/gi },
    { day: 5, regex: /\b(?:thứ\s*6|t6)\b/gi },
    { day: 6, regex: /\b(?:thứ\s*7|t7)\b/gi },
    { day: 0, regex: /(?:chủ\s*nhật|\bcn\b)/gi },
  ];

  const dayMatches: Array<{ day: number; index: number }> = [];
  for (const { day, regex } of dayPatterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(lower)) !== null) {
      dayMatches.push({ day, index: match.index });
    }
  }
  dayMatches.sort((a, b) => a.index - b.index);

  const days = Array.from(new Set(dayMatches.map((d) => d.day)));

  const timeMatches: Array<{ range: TimeRange; index: number }> = [];
  const timeRegex = /(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/g;
  let tMatch: RegExpExecArray | null;
  while ((tMatch = timeRegex.exec(raw)) !== null) {
    timeMatches.push({
      range: { start: tMatch[1], end: tMatch[2] },
      index: tMatch.index,
    });
  }

  const timeRange = timeMatches[0]?.range || null;
  const dayTimeMap: Record<number, TimeRange | null> = {};

  for (const dm of dayMatches) {
    const nextRange = timeMatches.find((tm) => tm.index > dm.index);
    dayTimeMap[dm.day] = nextRange ? nextRange.range : timeRange;
  }

  return { days, timeRange, dayTimeMap };
}

/**
 * Tự động tìm ngày buổi học chuẩn theo lịch của lớp:
 * - Nếu hôm nay là ngày học của lớp -> Trả về hôm nay.
 * - Nếu hôm nay không phải ngày học -> Tìm ngày học có thứ trùng gần nhất trong 7 ngày qua.
 */
export function getSmartSessionDate(schedule: string, targetDate: Date = new Date()): string {
  const { days } = parseScheduleInfo(schedule);
  if (days.length === 0) {
    return formatLocalDate(targetDate);
  }

  const currentDay = targetDate.getDay();
  if (days.includes(currentDay)) {
    return formatLocalDate(targetDate);
  }

  for (let diff = 1; diff <= 7; diff++) {
    const past = new Date(targetDate);
    past.setDate(past.getDate() - diff);
    if (days.includes(past.getDay())) {
      return formatLocalDate(past);
    }
  }

  return formatLocalDate(targetDate);
}

/**
 * Kiểm tra trạng thái giờ học hôm nay của một lớp
 */
export function getTodayScheduleStatus(schedule: string, now: Date = new Date()) {
  const { days, timeRange, dayTimeMap } = parseScheduleInfo(schedule);
  const todayDay = now.getDay();

  if (!days.includes(todayDay)) {
    return { status: "NOT_TODAY" as const, message: "Hôm nay không có lịch học của lớp này" };
  }

  const todayRange = dayTimeMap[todayDay] || timeRange;
  if (!todayRange) {
    return { status: "HAPPENING" as const, message: "Hôm nay có lịch học của lớp" };
  }

  const startMinutes = parseTimeToMinutes(todayRange.start);
  const endMinutes = parseTimeToMinutes(todayRange.end);
  if (startMinutes === null || endMinutes === null) {
    return { status: "HAPPENING" as const, message: "Hôm nay có lịch học của lớp" };
  }

  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  if (currentMinutes >= startMinutes && currentMinutes <= endMinutes) {
    return {
      status: "HAPPENING" as const,
      message: `Đang trong giờ học (${todayRange.start} - ${todayRange.end})`,
    };
  }
  if (currentMinutes < startMinutes) {
    return {
      status: "UPCOMING" as const,
      message: `Ca học hôm nay sắp diễn ra (${todayRange.start} - ${todayRange.end})`,
    };
  }
  return {
    status: "PAST" as const,
    message: `Ca học hôm nay (${todayRange.start} - ${todayRange.end}) đã kết thúc`,
  };
}

/**
 * Sinh danh sách tất cả các ngày học trong tháng rơi đúng vào lịch của lớp
 */
export function getMonthlyClassDates(
  schedule: string,
  targetDate: Date = new Date(),
  now: Date = new Date()
) {
  const { days } = parseScheduleInfo(schedule);
  if (days.length === 0) return [];

  const year = targetDate.getFullYear();
  const month = targetDate.getMonth();
  const totalDays = new Date(year, month + 1, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const todayStr = formatLocalDate(now);

  const dayNames = ["CN", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
  const list: { dateStr: string; label: string; isToday: boolean }[] = [];

  for (let d = 1; d <= totalDays; d++) {
    const cur = new Date(year, month, d);
    if (days.includes(cur.getDay())) {
      const dateStr = `${year}-${pad(month + 1)}-${pad(d)}`;
      list.push({
        dateStr,
        label: `${dayNames[cur.getDay()]} (${pad(d)}/${pad(month + 1)})`,
        isToday: dateStr === todayStr,
      });
    }
  }

  return list;
}

export type SmartClassReason = "HAPPENING" | "RECENTLY_ENDED" | "UPCOMING" | "FALLBACK";

/**
 * Tự động chọn lớp phù hợp nhất tại thời điểm hiện tại:
 * 1. Lớp đang diễn ra trong khung giờ hiện tại (HAPPENING)
 * 2. Lớp có ca học vừa kết thúc gần nhất trước đó trong vòng 7 ngày (RECENTLY_ENDED)
 * 3. Lớp sắp diễn ra trong ngày hôm nay (UPCOMING)
 * 4. Lớp đầu tiên trong danh sách (FALLBACK)
 */
export function pickSmartClass<T extends { id: string; schedule: string; isActive?: boolean }>(
  classes: T[],
  now: Date = new Date()
): { targetClass: T | undefined; reason: SmartClassReason } {
  if (!classes || classes.length === 0) {
    return { targetClass: undefined, reason: "FALLBACK" };
  }

  const activeClasses = classes.filter((c) => c.isActive !== false);
  const candidates = activeClasses.length > 0 ? activeClasses : classes;

  const todayDay = now.getDay();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const nowMs = now.getTime();

  // 1. Lớp đang diễn ra ngay lúc này (có khung giờ khớp)
  const happeningTimed: Array<{ cls: T; startMinutes: number }> = [];
  const happeningUntimed: T[] = [];

  for (const cls of candidates) {
    const info = parseScheduleInfo(cls.schedule);
    if (!info.days.includes(todayDay)) continue;

    const range = info.dayTimeMap[todayDay] || info.timeRange;
    if (!range) {
      happeningUntimed.push(cls);
      continue;
    }

    const startMin = parseTimeToMinutes(range.start);
    const endMin = parseTimeToMinutes(range.end);
    if (startMin !== null && endMin !== null && nowMinutes >= startMin && nowMinutes <= endMin) {
      happeningTimed.push({ cls, startMinutes: startMin });
    }
  }

  if (happeningTimed.length > 0) {
    happeningTimed.sort((a, b) => b.startMinutes - a.startMinutes);
    return { targetClass: happeningTimed[0].cls, reason: "HAPPENING" };
  }

  // 2. Lớp có ca học vừa kết thúc gần nhất trước đó (tính trong 7 ngày qua, gồm cả sớm hơn hôm nay)
  let bestEnded: { cls: T; endMs: number } | null = null;

  for (const cls of candidates) {
    const info = parseScheduleInfo(cls.schedule);
    if (info.days.length === 0) continue;

    for (let diff = 0; diff <= 7; diff++) {
      const checkDate = new Date(now);
      checkDate.setDate(checkDate.getDate() - diff);
      const dayOfWeek = checkDate.getDay();

      if (!info.days.includes(dayOfWeek)) continue;

      const range = info.dayTimeMap[dayOfWeek] || info.timeRange;
      if (diff === 0) {
        if (!range) continue;
        const endMin = parseTimeToMinutes(range.end);
        if (endMin === null || endMin >= nowMinutes) continue;

        const endDate = new Date(
          checkDate.getFullYear(),
          checkDate.getMonth(),
          checkDate.getDate(),
          Math.floor(endMin / 60),
          endMin % 60,
          0,
          0
        );
        const endMs = endDate.getTime();
        if (endMs <= nowMs && (!bestEnded || endMs > bestEnded.endMs)) {
          bestEnded = { cls, endMs };
        }
        break;
      } else {
        const endMin = range ? parseTimeToMinutes(range.end) : null;
        const endHour = endMin !== null ? Math.floor(endMin / 60) : 23;
        const endMinute = endMin !== null ? endMin % 60 : 59;
        const endDate = new Date(
          checkDate.getFullYear(),
          checkDate.getMonth(),
          checkDate.getDate(),
          endHour,
          endMinute,
          0,
          0
        );
        const endMs = endDate.getTime();
        if (!bestEnded || endMs > bestEnded.endMs) {
          bestEnded = { cls, endMs };
        }
        break;
      }
    }
  }

  if (bestEnded) {
    return { targetClass: bestEnded.cls, reason: "RECENTLY_ENDED" };
  }

  if (happeningUntimed.length > 0) {
    return { targetClass: happeningUntimed[0], reason: "HAPPENING" };
  }

  // 3. Lớp sắp diễn ra sớm nhất trong hôm nay
  const upcomingToday: Array<{ cls: T; startMinutes: number }> = [];
  for (const cls of candidates) {
    const info = parseScheduleInfo(cls.schedule);
    if (!info.days.includes(todayDay)) continue;
    const range = info.dayTimeMap[todayDay] || info.timeRange;
    if (!range) continue;
    const startMin = parseTimeToMinutes(range.start);
    if (startMin !== null && startMin > nowMinutes) {
      upcomingToday.push({ cls, startMinutes: startMin });
    }
  }
  if (upcomingToday.length > 0) {
    upcomingToday.sort((a, b) => a.startMinutes - b.startMinutes);
    return { targetClass: upcomingToday[0].cls, reason: "UPCOMING" };
  }

  return { targetClass: candidates[0], reason: "FALLBACK" };
}
